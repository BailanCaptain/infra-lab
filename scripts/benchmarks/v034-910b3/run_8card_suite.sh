#!/usr/bin/env bash
# Deterministic 8-card Ascend 910B3 v0.34.0 re-benchmarking suite.
# Covers:
#   00_env                   : 8-card TaishanV110 192-vCPU / 8-NUMA / HCCN / v0.34.0 SHA probe
#   01_tp4_hccl_allreduce    : 4-card TP=4 MatMulV3 -> hcom_allReduce_ -> AddRmsNorm profiler trace
#   02_qwen3_8b_tp_scaling   : Qwen3-8B TP=1,2,4,8 (u=0.85, INFO clean) + TP=8 DEBUG overhead check
#   03_qwen3_30b_colocated   : Qwen3-30B-A3B TP4+EP4 (u=0.88 & u=0.85) vs DP2+TP4+EP8 (u=0.88)
#   04_pd_4p4d_controlled_ab : Controlled single-variable A/B resolving v0.30.0 [I] confounder #2:
#                              (A) 4-card Colocated Graph vs (B) 4-card Colocated Eager vs
#                              (C) 4P4D Graph (MooncakeConnectorV1) vs (D) 4P4D Eager (V1) vs
#                              (E) 4P4D Graph (MooncakeLayerwiseConnector + D-first proxy)
#                              with KV transfer timing & fallback warning extraction.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=common.sh
source "${SCRIPT_DIR}/common.sh"

OUTPUT_DIR=""
MODELS_ROOT="${DEFAULT_MODELS_ROOT}"
MODEL_8B="${MODEL_8B:-}"
MODEL_30B="${MODEL_30B:-}"
EXPECTED_REF="${EXPECTED_REF:-releases/v0.34.0}"
CASE_FILTER="${CASE_FILTER:-all}"
VLLM_REPO="${VLLM_REPO:-}"
VLLM_ASCEND_REPO="${VLLM_ASCEND_REPO:-}"
HOST_IFNAME="${HOST_IFNAME:-eth0}"
HOST_IP="${HOST_IP:-}"
PORT_MAIN="${PORT_MAIN:-18000}"
PORT_P="${PORT_P:-18100}"
PORT_D="${PORT_D:-18200}"
PORT_PROXY="${PORT_PROXY:-18080}"
KV_PORT_P="${KV_PORT_P:-30000}"
KV_PORT_D="${KV_PORT_D:-30100}"

ACTIVE_PIDS=()

cleanup() {
  local had_pids=0
  local pid
  for pid in "${ACTIVE_PIDS[@]:-}"; do
    if [[ -n "${pid}" ]]; then
      had_pids=1
      stop_pid_gracefully "${pid}"
    fi
  done
  ACTIVE_PIDS=()
  if [[ "${had_pids}" == "1" ]]; then
    wait_for_npu_hbm_release "0,1,2,3,4,5,6,7"
  fi
}
trap 'cleanup || true' EXIT INT TERM

usage() {
  cat <<'EOF'
Usage: run_8card_suite.sh [OPTIONS]
  --output-dir <dir>         Root output directory for 8-card artifacts
  --models-root <dir>        Root directory containing Qwen3 weights (default: /mnt/workspace/models/models)
  --model-8b <path>          Explicit path to Qwen3-8B weights
  --model-30b <path>         Explicit path to Qwen3-30B-A3B weights
  --expected-ref <ref>       Baseline ref for SHA check (default: releases/v0.34.0)
  --cases <csv>              Comma-separated case ids or 'all' (00_env,01_tp4_hccl_allreduce,02_qwen3_8b_tp_scaling,03_qwen3_30b_colocated,04_pd_4p4d_controlled_ab)
  --host-ip <ip>             Host IP for HCCL_IF_IP / Mooncake handshake (auto-detected if omitted)
  --ifname <iface>           Network interface for GLOO/TP_SOCKET_IFNAME (default: eth0)
  --vllm-repo <path>         Optional local git checkout path for vllm
  --vllm-ascend-repo <path>  Optional local git checkout path for vllm-ascend (used to locate PD proxy examples)
  --dry-run                  Print exact commands without launching NPU workloads
  -h, --help                 Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --output-dir) OUTPUT_DIR="$2"; shift 2 ;;
    --models-root) MODELS_ROOT="$2"; shift 2 ;;
    --model-8b) MODEL_8B="$2"; shift 2 ;;
    --model-30b) MODEL_30B="$2"; shift 2 ;;
    --expected-ref) EXPECTED_REF="$2"; shift 2 ;;
    --cases) CASE_FILTER="$2"; shift 2 ;;
    --host-ip) HOST_IP="$2"; shift 2 ;;
    --ifname) HOST_IFNAME="$2"; shift 2 ;;
    --vllm-repo) VLLM_REPO="$2"; shift 2 ;;
    --vllm-ascend-repo) VLLM_ASCEND_REPO="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) log_err "Unknown argument: $1"; usage; exit 2 ;;
  esac
done

if [[ -z "${OUTPUT_DIR}" ]]; then
  OUTPUT_DIR="$(pwd)/v034_910b3_8card_$(date -u +%Y%m%dT%H%M%SZ)"
fi
if [[ -z "${HOST_IP}" ]]; then
  HOST_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  HOST_IP="${HOST_IP:-127.0.0.1}"
fi

MODEL_8B_PATH="$(resolve_model_path "${MODEL_8B}" "Qwen3-8B" "${MODELS_ROOT}")"
MODEL_30B_PATH="$(resolve_model_path "${MODEL_30B}" "Qwen3-30B-A3B" "${MODELS_ROOT}")"
PY_BIN="$(resolve_python_bin)"

resolve_proxy_script() {
  local script_name="$1"
  local candidates=(
    "${VLLM_ASCEND_REPO}/examples/disaggregated_prefill_v1/${script_name}"
    "/mnt/workspace/vllm-ascend/examples/disaggregated_prefill_v1/${script_name}"
    "/workspace/vllm-ascend/examples/disaggregated_prefill_v1/${script_name}"
  )
  local c
  for c in "${candidates[@]}"; do
    if [[ -f "${c}" ]]; then
      printf '%s\n' "${c}"
      return 0
    fi
  done
  printf '%s\n' "${candidates[0]}"
}

PROXY_V1_SCRIPT="$(resolve_proxy_script "load_balance_proxy_server_example.py")"
PROXY_LW_SCRIPT="$(resolve_proxy_script "load_balance_proxy_layerwise_server_example.py")"

export TASK_QUEUE_ENABLE=1
export VLLM_LOGGING_LEVEL=INFO
export HCCL_IF_IP="${HOST_IP}"
export GLOO_SOCKET_IFNAME="${HOST_IFNAME}"
export TP_SOCKET_IFNAME="${HOST_IFNAME}"

log_info "=== Ascend 910B3 8-Card Suite (ref=${EXPECTED_REF}, host_ip=${HOST_IP}, dry_run=${DRY_RUN}) ==="
log_info "Output dir     : ${OUTPUT_DIR}"
log_info "Qwen3-8B       : ${MODEL_8B_PATH}"
log_info "Qwen3-30B-A3B  : ${MODEL_30B_PATH}"

activate_ascend_env
configure_loopback_no_proxy "${HOST_IP}"
unset ASCEND_VISIBLE_DEVICES || true
export ASCEND_RT_VISIBLE_DEVICES="${ASCEND_RT_VISIBLE_DEVICES:-0,1,2,3,4,5,6,7}"
if [[ "${DRY_RUN}" != "1" ]]; then
  mkdir -p "${OUTPUT_DIR}"
fi

run_colocated_case() {
  local case_dir="$1"
  local case_id="$2"
  local visible_devs="$3"
  local model_path="$4"
  local served_name="$5"
  local extra_env="$6"
  local concurrencies="$7"
  shift 7
  local serve_args=("$@")

  local log_file="${case_dir}/server.log"
  local reconcile_file="${case_dir}/startup_reconcile.log"
  local status_file="${case_dir}/startup_status.json"
  local bench_extra_args=()
  if [[ "${BENCH_UNIQUE_PREFIX:-0}" == "1" ]]; then
    bench_extra_args+=(--unique-prefix)
  fi

  log_info "Running 8-card colocated case: ${case_id} (devs=${visible_devs})"
  if [[ "${DRY_RUN}" == "1" ]]; then
    printf '[dry-run] setsid env ASCEND_RT_VISIBLE_DEVICES=%s %s vllm serve %q --port %s --served-model-name %q %s\n' \
      "${visible_devs}" "${extra_env}" "${model_path}" "${PORT_MAIN}" "${served_name}" "${serve_args[*]}"
    printf '[dry-run] %q %q serve-bench --case-id %q --port %s --model %q --prompt-tokens 262 --output-tokens 128 --concurrencies %s%s --output-dir %q\n' \
      "${PY_BIN}" "${SCRIPT_DIR}/bench_client.py" "${case_id}" "${PORT_MAIN}" "${served_name}" "${concurrencies}" \
      "${bench_extra_args[*]:+ ${bench_extra_args[*]}}" "${case_dir}"
    return 0
  fi

  mkdir -p "${case_dir}"
  rm -f "${log_file}" "${reconcile_file}" "${status_file}" "${case_dir}/summary.json" "${case_dir}/requests.jsonl"
  wait_for_npu_hbm_release "${visible_devs}"

  # shellcheck disable=SC2086
  setsid env ASCEND_RT_VISIBLE_DEVICES="${visible_devs}" ${extra_env} vllm serve "${model_path}" \
    --host 127.0.0.1 \
    --port "${PORT_MAIN}" \
    --served-model-name "${served_name}" \
    --dtype bfloat16 \
    "${serve_args[@]}" > "${log_file}" 2>&1 &
  ACTIVE_PIDS+=("$!")

  local ready_rc=0
  wait_for_server_ready "127.0.0.1" "${PORT_MAIN}" "${ACTIVE_PIDS[-1]}" 900 "${log_file}" || ready_rc=$?
  extract_startup_reconcile "${log_file}" "${reconcile_file}"
  if [[ "${ready_rc}" -ne 0 ]]; then
    printf '{"case_id":"%s","startup_ok":false,"oom_detected":false}\n' "${case_id}" > "${status_file}"
    cleanup
    log_err "Colocated server startup failed for ${case_id} (ready_rc=${ready_rc})"
    return "${ready_rc}"
  fi

  printf '{"case_id":"%s","startup_ok":true,"oom_detected":false}\n' "${case_id}" > "${status_file}"
  local bench_rc=0
  "${PY_BIN}" "${SCRIPT_DIR}/bench_client.py" serve-bench \
    --case-id "${case_id}" \
    --host 127.0.0.1 \
    --port "${PORT_MAIN}" \
    --model "${served_name}" \
    --endpoint completions \
    --prompt-tokens 262 \
    --output-tokens 128 \
    --concurrencies "${concurrencies}" \
    --num-prompts-min 4 \
    --warmup 1 \
    "${bench_extra_args[@]}" \
    --output-dir "${case_dir}" || bench_rc=$?
  cleanup
  if [[ "${bench_rc}" -ne 0 ]]; then
    log_err "Colocated benchmark failed for ${case_id} (rc=${bench_rc})"
    return "${bench_rc}"
  fi
}

write_targeted_kv_transfer_logging() {
  local arm_dir="$1"
  local cfg_path="${arm_dir}/kv_transfer_logging.json"
  local hook_dir="${arm_dir}/py_hooks"
  mkdir -p "${hook_dir}"

  cat > "${cfg_path}" <<'JSONEOF'
{
  "version": 1,
  "disable_existing_loggers": false,
  "formatters": {
    "vllm_kv": {
      "class": "logging.Formatter",
      "format": "%(levelname)s %(asctime)s [%(name)s:%(filename)s:%(lineno)d] %(message)s",
      "datefmt": "%m-%d %H:%M:%S"
    }
  },
  "handlers": {
    "console": {
      "class": "logging.StreamHandler",
      "formatter": "vllm_kv",
      "level": "DEBUG",
      "stream": "ext://sys.stderr"
    }
  },
  "loggers": {
    "vllm": {
      "handlers": ["console"],
      "level": "INFO",
      "propagate": false
    },
    "vllm_ascend": {
      "handlers": ["console"],
      "level": "INFO",
      "propagate": false
    },
    "vllm_ascend.distributed.kv_transfer": {
      "handlers": ["console"],
      "level": "DEBUG",
      "propagate": false
    }
  },
  "root": {
    "handlers": ["console"],
    "level": "WARNING"
  }
}
JSONEOF

  cat > "${hook_dir}/sitecustomize.py" <<'PYEOF'
import importlib.abc
import logging
import sys

TARGET = "vllm_ascend.distributed.kv_transfer.kv_p2p.mooncake_layerwise_connector"
PARENT = "vllm_ascend.distributed.kv_transfer"
LOGGER_MOD = "vllm_ascend.logger"


def _force_kv_debug() -> None:
    for name in ("vllm_ascend", PARENT, TARGET):
        lg = logging.getLogger(name)
        if name in (PARENT, TARGET):
            lg.setLevel(logging.DEBUG)
        for h in lg.handlers:
            if h.level > logging.DEBUG:
                h.setLevel(logging.DEBUG)


class _KvTransferLoggerHook(importlib.abc.MetaPathFinder):
    def __init__(self) -> None:
        self._active = set()

    def find_spec(self, fullname, path, target=None):
        if fullname not in (TARGET, LOGGER_MOD) or fullname in self._active:
            return None
        self._active.add(fullname)
        try:
            for finder in sys.meta_path:
                if finder is self or not hasattr(finder, "find_spec"):
                    continue
                spec = finder.find_spec(fullname, path, target)
                if spec is not None and spec.loader is not None:
                    orig_exec = spec.loader.exec_module
                    if fullname == TARGET:
                        def _exec_target(module, _orig=orig_exec):
                            _orig(module)
                            lg = logging.getLogger(TARGET)
                            lg.setLevel(logging.DEBUG)
                            module.logger = lg
                            _force_kv_debug()

                        spec.loader.exec_module = _exec_target
                    else:
                        def _exec_logger(module, _orig=orig_exec):
                            _orig(module)
                            orig_apply = getattr(module, "apply_ascend_log_level", None)
                            if callable(orig_apply):
                                def _wrapped_apply(
                                    level="INFO",
                                    debug_modules=None,
                                    module_levels=None,
                                    _fn=orig_apply,
                                ):
                                    dbg = list(debug_modules or ())
                                    if TARGET not in dbg:
                                        dbg.append(TARGET)
                                    res = _fn(
                                        level=level,
                                        debug_modules=dbg,
                                        module_levels=module_levels,
                                    )
                                    _force_kv_debug()
                                    return res

                                module.apply_ascend_log_level = _wrapped_apply

                        spec.loader.exec_module = _exec_logger
                    return spec
            return None
        finally:
            self._active.discard(fullname)


sys.meta_path.insert(0, _KvTransferLoggerHook())
PYEOF
}

extract_pd_transfer_stats() {
  local d_log="$1"
  local p_log="$2"
  local out_json="$3"
  local connector_name="${4:-}"
  if [[ "${DRY_RUN}" == "1" ]]; then
    return 0
  fi
  local extra_args=()
  if [[ -n "${connector_name}" ]]; then
    extra_args+=(--connector "${connector_name}")
  fi
  # Parse MooncakeConnectorV1 (`KV cache transfer for request ...`) or
  # MooncakeLayerwiseConnector (`Layer\d+ KV cache transfer task .* took ([0-9.]+) ms`) logs.
  "${PY_BIN}" "${SCRIPT_DIR}/bench_client.py" parse-pd-logs \
    --d-log "${d_log}" \
    --p-log "${p_log}" \
    "${extra_args[@]}" \
    --output "${out_json}"
}


run_pd_4p4d_arm() {
  local arm_dir="$1"
  local arm_id="$2"
  local connector_name="$3"
  local proxy_script="$4"
  local graph_flag_mode="$5"  # "graph" or "eager"
  local prompt_tokens="${6:-262}"

  local p_log="${arm_dir}/p_server.log"
  local d_log="${arm_dir}/d_server.log"
  local proxy_log="${arm_dir}/proxy.log"
  local status_file="${arm_dir}/startup_status.json"

  local mode_args=()
  if [[ "${graph_flag_mode}" == "eager" ]]; then
    mode_args=(--enforce-eager)
  else
    mode_args=(--compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}')
  fi

  local kv_cfg_p="{\"kv_connector\":\"${connector_name}\",\"kv_role\":\"kv_producer\",\"kv_port\":\"${KV_PORT_P}\",\"kv_connector_extra_config\":{\"prefill\":{\"dp_size\":1,\"tp_size\":4},\"decode\":{\"dp_size\":1,\"tp_size\":4}}}"
  local kv_cfg_d="{\"kv_connector\":\"${connector_name}\",\"kv_role\":\"kv_consumer\",\"kv_port\":\"${KV_PORT_D}\",\"kv_connector_extra_config\":{\"prefill\":{\"dp_size\":1,\"tp_size\":4},\"decode\":{\"dp_size\":1,\"tp_size\":4}}}"

  local pd_env_args=("VLLM_LOGGING_LEVEL=INFO")
  if [[ "${connector_name}" == "MooncakeLayerwiseConnector" ]]; then
    pd_env_args+=(
      "VLLM_CONFIGURE_LOGGING=1"
      "VLLM_LOGGING_CONFIG_PATH=${arm_dir}/kv_transfer_logging.json"
      "PYTHONPATH=${arm_dir}/py_hooks${PYTHONPATH:+:${PYTHONPATH}}"
    )
  fi

  log_info "Running 4P4D arm: ${arm_id} (connector=${connector_name}, mode=${graph_flag_mode}, prompt=${prompt_tokens})"
  if [[ "${DRY_RUN}" == "1" ]]; then
    printf '[dry-run] P-instance (NPUs 0,1,2,3 port %s): setsid env %s vllm serve %q --tensor-parallel-size 4 --enable-expert-parallel --max-model-len 16384 --no-enable-prefix-caching --gpu-memory-utilization 0.85 %s --kv-transfer-config %q\n' \
      "${PORT_P}" "${pd_env_args[*]}" "${MODEL_30B_PATH}" "${mode_args[*]}" "${kv_cfg_p}"
    printf '[dry-run] D-instance (NPUs 4,5,6,7 port %s): setsid env %s vllm serve %q --tensor-parallel-size 4 --enable-expert-parallel --max-model-len 16384 --no-enable-prefix-caching --gpu-memory-utilization 0.85 %s --kv-transfer-config %q\n' \
      "${PORT_D}" "${pd_env_args[*]}" "${MODEL_30B_PATH}" "${mode_args[*]}" "${kv_cfg_d}"
    printf '[dry-run] Proxy (port %s): setsid %q %q --host 127.0.0.1 --port %s --prefiller-hosts 127.0.0.1 --prefiller-ports %s --decoder-hosts 127.0.0.1 --decoder-ports %s\n' \
      "${PORT_PROXY}" "${PY_BIN}" "${proxy_script}" "${PORT_PROXY}" "${PORT_P}" "${PORT_D}"
    printf '[dry-run] %q %q serve-bench --case-id %q --port %s --model Qwen3-30B-A3B --prompt-tokens %s --output-tokens 128 --concurrencies 1,4,16 --unique-prefix --output-dir %q\n' \
      "${PY_BIN}" "${SCRIPT_DIR}/bench_client.py" "${arm_id}" "${PORT_PROXY}" "${prompt_tokens}" "${arm_dir}"
    return 0
  fi

  mkdir -p "${arm_dir}"
  rm -f "${p_log}" "${d_log}" "${proxy_log}" "${status_file}" \
    "${arm_dir}/summary.json" "${arm_dir}/requests.jsonl" "${arm_dir}/pd_transfer_stats.json" \
    "${arm_dir}/p_startup_reconcile.log" "${arm_dir}/d_startup_reconcile.log"
  if [[ ! -f "${proxy_script}" ]]; then
    log_err "Proxy script not found: ${proxy_script}. Pass --vllm-ascend-repo <path>."
    return 1
  fi
  if [[ "${connector_name}" == "MooncakeLayerwiseConnector" ]]; then
    write_targeted_kv_transfer_logging "${arm_dir}"
  fi
  wait_for_npu_hbm_release "0,1,2,3,4,5,6,7"

  # Launch Prefill instance (NPUs 0,1,2,3) in dedicated process group
  setsid env ASCEND_RT_VISIBLE_DEVICES=0,1,2,3 "${pd_env_args[@]}" \
    vllm serve "${MODEL_30B_PATH}" \
    --host 127.0.0.1 --port "${PORT_P}" \
    --served-model-name "Qwen3-30B-A3B" \
    --dtype bfloat16 \
    --tensor-parallel-size 4 --enable-expert-parallel \
    --max-model-len 16384 --no-enable-prefix-caching \
    --gpu-memory-utilization 0.85 \
    "${mode_args[@]}" \
    --kv-transfer-config "${kv_cfg_p}" > "${p_log}" 2>&1 &
  local p_pid=$!
  ACTIVE_PIDS+=("${p_pid}")

  # Launch Decode instance (NPUs 4,5,6,7) in dedicated process group
  setsid env ASCEND_RT_VISIBLE_DEVICES=4,5,6,7 "${pd_env_args[@]}" \
    vllm serve "${MODEL_30B_PATH}" \
    --host 127.0.0.1 --port "${PORT_D}" \
    --served-model-name "Qwen3-30B-A3B" \
    --dtype bfloat16 \
    --tensor-parallel-size 4 --enable-expert-parallel \
    --max-model-len 16384 --no-enable-prefix-caching \
    --gpu-memory-utilization 0.85 \
    "${mode_args[@]}" \
    --kv-transfer-config "${kv_cfg_d}" > "${d_log}" 2>&1 &
  local d_pid=$!
  ACTIVE_PIDS+=("${d_pid}")

  local startup_rc=0
  wait_for_server_ready "127.0.0.1" "${PORT_P}" "${p_pid}" 900 "${p_log}" || startup_rc=$?
  if [[ "${startup_rc}" -eq 0 ]]; then
    wait_for_server_ready "127.0.0.1" "${PORT_D}" "${d_pid}" 900 "${d_log}" || startup_rc=$?
  fi
  if [[ "${startup_rc}" -ne 0 ]]; then
    extract_startup_reconcile "${p_log}" "${arm_dir}/p_startup_reconcile.log"
    extract_startup_reconcile "${d_log}" "${arm_dir}/d_startup_reconcile.log"
    printf '{"case_id":"%s","startup_ok":false,"oom_detected":false}\n' "${arm_id}" > "${status_file}"
    cleanup
    log_err "4P4D P/D server startup failed for ${arm_id} (rc=${startup_rc})"
    return "${startup_rc}"
  fi

  # Launch matching P-first (V1) or D-first (Layerwise) proxy in dedicated process group & poll /healthcheck
  setsid "${PY_BIN}" "${proxy_script}" \
    --host 127.0.0.1 \
    --port "${PORT_PROXY}" \
    --prefiller-hosts 127.0.0.1 \
    --prefiller-ports "${PORT_P}" \
    --decoder-hosts 127.0.0.1 \
    --decoder-ports "${PORT_D}" > "${proxy_log}" 2>&1 &
  local proxy_pid=$!
  ACTIVE_PIDS+=("${proxy_pid}")

  local proxy_rc=0
  wait_for_server_ready "127.0.0.1" "${PORT_PROXY}" "${proxy_pid}" 120 "${proxy_log}" "/healthcheck" || proxy_rc=$?
  if [[ "${proxy_rc}" -ne 0 ]]; then
    extract_startup_reconcile "${p_log}" "${arm_dir}/p_startup_reconcile.log"
    extract_startup_reconcile "${d_log}" "${arm_dir}/d_startup_reconcile.log"
    printf '{"case_id":"%s","startup_ok":false,"oom_detected":false}\n' "${arm_id}" > "${status_file}"
    cleanup
    log_err "4P4D proxy failed readiness check for ${arm_id} (rc=${proxy_rc})"
    return "${proxy_rc}"
  fi

  printf '{"case_id":"%s","startup_ok":true,"oom_detected":false}\n' "${arm_id}" > "${status_file}"
  local bench_rc=0
  "${PY_BIN}" "${SCRIPT_DIR}/bench_client.py" serve-bench \
    --case-id "${arm_id}" \
    --host 127.0.0.1 \
    --port "${PORT_PROXY}" \
    --model "Qwen3-30B-A3B" \
    --endpoint completions \
    --prompt-tokens "${prompt_tokens}" \
    --output-tokens 128 \
    --concurrencies 1,4,16 \
    --num-prompts-min 4 \
    --warmup 1 \
    --unique-prefix \
    --output-dir "${arm_dir}" || bench_rc=$?

  extract_startup_reconcile "${p_log}" "${arm_dir}/p_startup_reconcile.log"
  extract_startup_reconcile "${d_log}" "${arm_dir}/d_startup_reconcile.log"
  local stats_rc=0
  extract_pd_transfer_stats "${d_log}" "${p_log}" "${arm_dir}/pd_transfer_stats.json" "${connector_name}" || stats_rc=$?
  cleanup
  if [[ "${bench_rc}" -ne 0 ]]; then
    log_err "4P4D benchmark returned non-zero (${bench_rc}) for ${arm_id}"
    return "${bench_rc}"
  fi
  if [[ "${stats_rc}" -ne 0 ]]; then
    log_err "4P4D KV transfer log extraction failed (${stats_rc}) for ${arm_id}"
    return "${stats_rc}"
  fi
}

# 00: 8-card environment probe
if should_run_case "00_env"; then
  PROBE_ARGS=(--output-dir "${OUTPUT_DIR}/00_env" --expected-ref "${EXPECTED_REF}" --topology 8card)
  [[ -n "${VLLM_REPO}" ]] && PROBE_ARGS+=(--vllm-repo "${VLLM_REPO}")
  [[ -n "${VLLM_ASCEND_REPO}" ]] && PROBE_ARGS+=(--vllm-ascend-repo "${VLLM_ASCEND_REPO}")
  [[ "${DRY_RUN}" == "1" ]] && PROBE_ARGS+=(--dry-run)
  bash "${SCRIPT_DIR}/env_probe.sh" "${PROBE_ARGS[@]}"
fi

# 01: TP=4 HCCL AllReduce microbenchmark
if should_run_case "01_tp4_hccl_allreduce"; then
  log_info "Case 01: TP=4 HCCL AllReduce profiling (MatMulV3 -> hcom_allReduce_ 16 MiB -> AddRmsNorm)"
  run_or_echo env ASCEND_RT_VISIBLE_DEVICES=0,1,2,3 \
    torchrun --standalone --nproc_per_node=4 \
    "${SCRIPT_DIR}/bench_client.py" micro-tp4-hccl \
    --m 2048 --k 4096 --n 4096 \
    --output-dir "${OUTPUT_DIR}/01_tp4_hccl_allreduce"
fi

# 02: Qwen3-8B TP=1,2,4,8 scaling (u=0.85, max_model_len=32768, INFO clean + TP=8 DEBUG check)
if should_run_case "02_qwen3_8b_tp_scaling"; then
  log_info "Case 02: Qwen3-8B TP=1,2,4,8 scaling matrix (u=0.85, INFO clean)"
  run_colocated_case "${OUTPUT_DIR}/02_qwen3_8b_tp_scaling/tp1_info" "qwen3_8b_tp1_info" \
    "0" "${MODEL_8B_PATH}" "Qwen3-8B" "VLLM_LOGGING_LEVEL=INFO" "1,4,16" \
    --tensor-parallel-size 1 --max-model-len 32768 --max-num-batched-tokens 2048 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_AND_PIECEWISE"}'

  run_colocated_case "${OUTPUT_DIR}/02_qwen3_8b_tp_scaling/tp2_info" "qwen3_8b_tp2_info" \
    "0,1" "${MODEL_8B_PATH}" "Qwen3-8B" "VLLM_LOGGING_LEVEL=INFO" "1,4,16" \
    --tensor-parallel-size 2 --max-model-len 32768 --max-num-batched-tokens 2048 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_AND_PIECEWISE"}'

  run_colocated_case "${OUTPUT_DIR}/02_qwen3_8b_tp_scaling/tp4_info" "qwen3_8b_tp4_info" \
    "0,1,2,3" "${MODEL_8B_PATH}" "Qwen3-8B" "VLLM_LOGGING_LEVEL=INFO" "1,4,16" \
    --tensor-parallel-size 4 --max-model-len 32768 --max-num-batched-tokens 2048 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_AND_PIECEWISE"}'

  run_colocated_case "${OUTPUT_DIR}/02_qwen3_8b_tp_scaling/tp8_info" "qwen3_8b_tp8_info" \
    "0,1,2,3,4,5,6,7" "${MODEL_8B_PATH}" "Qwen3-8B" "VLLM_LOGGING_LEVEL=INFO" "1,4,16" \
    --tensor-parallel-size 8 --max-model-len 32768 --max-num-batched-tokens 2048 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_AND_PIECEWISE"}'

  run_colocated_case "${OUTPUT_DIR}/02_qwen3_8b_tp_scaling/tp8_debug" "qwen3_8b_tp8_debug" \
    "0,1,2,3,4,5,6,7" "${MODEL_8B_PATH}" "Qwen3-8B" "VLLM_LOGGING_LEVEL=DEBUG" "1,4,16" \
    --tensor-parallel-size 8 --max-model-len 32768 --max-num-batched-tokens 2048 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_AND_PIECEWISE"}'
fi

# 03: Qwen3-30B-A3B colocated MoE (TP4+EP4 vs DP2+TP4+EP8)
if should_run_case "03_qwen3_30b_colocated"; then
  log_info "Case 03: Qwen3-30B-A3B colocated MoE (TP4+EP4 vs DP2+TP4+EP8)"
  run_colocated_case "${OUTPUT_DIR}/03_qwen3_30b_colocated/tp4_ep4_u088" "qwen3_30b_tp4_ep4_u088" \
    "0,1,2,3" "${MODEL_30B_PATH}" "Qwen3-30B-A3B" "VLLM_LOGGING_LEVEL=INFO" "1,4,16" \
    --tensor-parallel-size 4 --enable-expert-parallel \
    --max-model-len 32768 --gpu-memory-utilization 0.88 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'

  run_colocated_case "${OUTPUT_DIR}/03_qwen3_30b_colocated/dp2_tp4_ep8_u088" "qwen3_30b_dp2_tp4_ep8_u088" \
    "0,1,2,3,4,5,6,7" "${MODEL_30B_PATH}" "Qwen3-30B-A3B" "VLLM_LOGGING_LEVEL=INFO" "1,4,16,32" \
    --data-parallel-size 2 --tensor-parallel-size 4 --enable-expert-parallel \
    --max-model-len 32768 --gpu-memory-utilization 0.88 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'
fi

VALID_PD_4P4D_ARMS=(
  "arm_a_colocated_graph"
  "arm_b_colocated_eager"
  "arm_c_4p4d_graph_v1"
  "arm_d_4p4d_eager_v1"
  "arm_e_4p4d_graph_layerwise"
)
NORMALIZED_PD_4P4D_ARMS=""

validate_pd_4p4d_arms() {
  if [[ -z "${PD_4P4D_ARMS:-}" ]]; then
    return 0
  fi
  local raw_items=()
  local item trimmed valid matched=0
  IFS=',' read -r -a raw_items <<< "${PD_4P4D_ARMS}"
  for item in "${raw_items[@]}"; do
    trimmed="${item#"${item%%[![:space:]]*}"}"
    trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"
    if [[ -z "${trimmed}" ]]; then
      continue
    fi
    local is_known=0
    for valid in "${VALID_PD_4P4D_ARMS[@]}"; do
      if [[ "${trimmed}" == "${valid}" ]]; then
        is_known=1
        break
      fi
    done
    if [[ "${is_known}" -ne 1 ]]; then
      echo "ERROR: Unknown PD_4P4D_ARMS entry '${trimmed}'. Allowed values: ${VALID_PD_4P4D_ARMS[*]}" >&2
      exit 2
    fi
    NORMALIZED_PD_4P4D_ARMS+="${NORMALIZED_PD_4P4D_ARMS:+,}${trimmed}"
    matched=$((matched + 1))
  done
  if [[ "${matched}" -eq 0 ]]; then
    echo "ERROR: PD_4P4D_ARMS was set but contained zero valid arm IDs." >&2
    exit 2
  fi
}

should_run_pd_arm() {
  local arm="$1"
  if [[ -z "${NORMALIZED_PD_4P4D_ARMS}" ]]; then
    return 0
  fi
  [[ ",${NORMALIZED_PD_4P4D_ARMS}," == *",${arm},"* ]]
}

# 04: Controlled 4P4D Graph vs Eager A/B + Mooncake V1 vs Layerwise (resolves v0.30.0 [I] confounder #2!)
if should_run_case "04_pd_4p4d_controlled_ab"; then
  validate_pd_4p4d_arms
  log_info "Case 04: Controlled 4P4D Graph vs Eager A/B (u=0.85, max_model_len=16384, no-prefix-cache across ALL 5 arms)"

  # Arm A: 4-card Colocated Graph baseline (same u=0.85, max_model_len=16384, no-prefix-cache, unique-prefix)
  if should_run_pd_arm "arm_a_colocated_graph"; then
    BENCH_UNIQUE_PREFIX=1 run_colocated_case "${OUTPUT_DIR}/04_pd_4p4d_controlled_ab/arm_a_colocated_graph" "arm_a_colocated_graph" \
      "0,1,2,3" "${MODEL_30B_PATH}" "Qwen3-30B-A3B" "VLLM_LOGGING_LEVEL=INFO" "1,4,16" \
      --tensor-parallel-size 4 --enable-expert-parallel \
      --max-model-len 16384 --no-enable-prefix-caching --gpu-memory-utilization 0.85 \
      --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'
  fi

  # Arm B: 4-card Colocated Eager (isolates PURE Eager penalty on 48-layer MoE, same unique-prefix)
  if should_run_pd_arm "arm_b_colocated_eager"; then
    BENCH_UNIQUE_PREFIX=1 run_colocated_case "${OUTPUT_DIR}/04_pd_4p4d_controlled_ab/arm_b_colocated_eager" "arm_b_colocated_eager" \
      "0,1,2,3" "${MODEL_30B_PATH}" "Qwen3-30B-A3B" "VLLM_LOGGING_LEVEL=INFO" "1,4,16" \
      --tensor-parallel-size 4 --enable-expert-parallel \
      --max-model-len 16384 --no-enable-prefix-caching --gpu-memory-utilization 0.85 \
      --enforce-eager
  fi

  # Arm C: 4P4D PURE Graph-mode with MooncakeConnectorV1 (isolates PURE PD penalty in Graph mode!)
  if should_run_pd_arm "arm_c_4p4d_graph_v1"; then
    run_pd_4p4d_arm "${OUTPUT_DIR}/04_pd_4p4d_controlled_ab/arm_c_4p4d_graph_v1" \
      "arm_c_4p4d_graph_v1" "MooncakeConnectorV1" "${PROXY_V1_SCRIPT}" "graph" 262
  fi

  # Arm D: 4P4D Eager-mode with MooncakeConnectorV1 (direct v0.30.0 replication arm)
  if should_run_pd_arm "arm_d_4p4d_eager_v1"; then
    run_pd_4p4d_arm "${OUTPUT_DIR}/04_pd_4p4d_controlled_ab/arm_d_4p4d_eager_v1" \
      "arm_d_4p4d_eager_v1" "MooncakeConnectorV1" "${PROXY_V1_SCRIPT}" "eager" 262
  fi

  # Arm E: 4P4D Graph-mode with MooncakeLayerwiseConnector + D-first layerwise proxy (KV transfer overlap A/B)
  if should_run_pd_arm "arm_e_4p4d_graph_layerwise"; then
    run_pd_4p4d_arm "${OUTPUT_DIR}/04_pd_4p4d_controlled_ab/arm_e_4p4d_graph_layerwise" \
      "arm_e_4p4d_graph_layerwise" "MooncakeLayerwiseConnector" "${PROXY_LW_SCRIPT}" "graph" 262
  fi
fi

log_info "=== 8-Card Suite Complete -> ${OUTPUT_DIR} ==="
