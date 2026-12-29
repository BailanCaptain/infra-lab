#!/usr/bin/env bash
# Deterministic 1-card Ascend 910B3 v0.34.0 re-benchmarking suite.
# Covers:
#   00_env                : CANN / torch_npu / triton-ascend / vllm & vllm-ascend SHA probe
#   01_aicore_ops         : BF16 AddRmsNorm+MatMulV3 & W8A8 DynamicQuant+QuantBatchMatmulV3
#   02_mem_oom_cliff      : Qwen3-0.6B u=0.82/0.85/0.90/0.92 & Qwen3-8B u=0.85/0.90 cliff probe
#   03_aclgraph_matrix    : EAGER vs PIECEWISE vs FULL vs FULL_DECODE_ONLY vs FULL_AND_PIECEWISE
#                           + enable_npugraph_ex (true/false) + Breakable ACLGraph
#   04_full_graph_kv_slice: EAGER vs FULL/FULL_DECODE_ONLY device timeline capture resolving
#                           the v0.30.0 [I] confounder (aclnnContiguous_SliceAiCore_Slice)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=common.sh
source "${SCRIPT_DIR}/common.sh"

OUTPUT_DIR=""
MODELS_ROOT="${DEFAULT_MODELS_ROOT}"
MODEL_06B="${MODEL_06B:-}"
MODEL_8B="${MODEL_8B:-}"
EXPECTED_REF="${EXPECTED_REF:-releases/v0.34.0}"
DEVICE_ID="${DEVICE_ID:-0}"
PORT="${PORT:-18000}"
CASE_FILTER="${CASE_FILTER:-all}"
VLLM_REPO="${VLLM_REPO:-}"
VLLM_ASCEND_REPO="${VLLM_ASCEND_REPO:-}"
ACTIVE_SERVER_PID=""

cleanup() {
  if [[ -n "${ACTIVE_SERVER_PID}" ]]; then
    stop_pid_gracefully "${ACTIVE_SERVER_PID}"
    ACTIVE_SERVER_PID=""
    wait_for_npu_hbm_release "${DEVICE_ID}"
  fi
}
trap 'cleanup || true' EXIT INT TERM

usage() {
  cat <<'EOF'
Usage: run_1card_suite.sh [OPTIONS]
  --output-dir <dir>         Root output directory for 1-card artifacts
  --models-root <dir>        Root directory containing Qwen3 weights (default: /mnt/workspace/models/models)
  --model-06b <path>         Explicit path to Qwen3-0.6B weights
  --model-8b <path>          Explicit path to Qwen3-8B weights
  --expected-ref <ref>       Baseline ref for SHA check (default: releases/v0.34.0)
  --device-id <id>           Physical NPU id to bind via ASCEND_RT_VISIBLE_DEVICES (default: 0)
  --port <port>              Local API port for vllm serve (default: 18000)
  --cases <csv>              Comma-separated case ids or 'all' (00_env,01_aicore_ops,02_mem_oom_cliff,03_aclgraph_matrix,04_full_graph_kv_slice)
  --vllm-repo <path>         Optional local git checkout path for vllm
  --vllm-ascend-repo <path>  Optional local git checkout path for vllm-ascend
  --dry-run                  Print exact commands without launching NPU workloads
  -h, --help                 Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --output-dir) OUTPUT_DIR="$2"; shift 2 ;;
    --models-root) MODELS_ROOT="$2"; shift 2 ;;
    --model-06b) MODEL_06B="$2"; shift 2 ;;
    --model-8b) MODEL_8B="$2"; shift 2 ;;
    --expected-ref) EXPECTED_REF="$2"; shift 2 ;;
    --device-id) DEVICE_ID="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --cases) CASE_FILTER="$2"; shift 2 ;;
    --vllm-repo) VLLM_REPO="$2"; shift 2 ;;
    --vllm-ascend-repo) VLLM_ASCEND_REPO="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) log_err "Unknown argument: $1"; usage; exit 2 ;;
  esac
done

if [[ -z "${OUTPUT_DIR}" ]]; then
  OUTPUT_DIR="$(pwd)/v034_910b3_1card_$(date -u +%Y%m%dT%H%M%SZ)"
fi

MODEL_06B_PATH="$(resolve_model_path "${MODEL_06B}" "Qwen3-0.6B" "${MODELS_ROOT}")"
MODEL_8B_PATH="$(resolve_model_path "${MODEL_8B}" "Qwen3-8B" "${MODELS_ROOT}")"
PY_BIN="$(resolve_python_bin)"

export ASCEND_RT_VISIBLE_DEVICES="${DEVICE_ID}"
export TASK_QUEUE_ENABLE=1
export VLLM_LOGGING_LEVEL=INFO

log_info "=== Ascend 910B3 1-Card Suite (ref=${EXPECTED_REF}, dry_run=${DRY_RUN}) ==="
log_info "Output dir   : ${OUTPUT_DIR}"
log_info "Qwen3-0.6B   : ${MODEL_06B_PATH}"
log_info "Qwen3-8B     : ${MODEL_8B_PATH}"

activate_ascend_env
unset ASCEND_VISIBLE_DEVICES || true
export ASCEND_RT_VISIBLE_DEVICES="${DEVICE_ID}"
if [[ "${DRY_RUN}" != "1" ]]; then
  mkdir -p "${OUTPUT_DIR}"
fi

# Helper: start vllm serve in its own process group, verify startup (or capture OOM), run benchmark, and clean up.
run_serve_case() {
  local case_dir="$1"
  local case_id="$2"
  local model_path="$3"
  local served_name="$4"
  local extra_env="$5"
  shift 5
  local serve_args=("$@")

  local log_file="${case_dir}/server.log"
  local reconcile_file="${case_dir}/startup_reconcile.log"
  local status_file="${case_dir}/startup_status.json"

  log_info "Running 1-card case: ${case_id} -> ${case_dir}"
  if [[ "${DRY_RUN}" == "1" ]]; then
    printf '[dry-run] mkdir -p %q\n' "${case_dir}"
    printf '[dry-run] setsid env %s vllm serve %q --host 127.0.0.1 --port %s --served-model-name %q %s\n' \
      "${extra_env}" "${model_path}" "${PORT}" "${served_name}" "${serve_args[*]}"
    if [[ "${BENCH_SKIP:-0}" != "1" ]]; then
      printf '[dry-run] %q %q serve-bench --case-id %q --port %s --model %q --prompt-tokens 262 --output-tokens 128 --concurrencies 1,4,16 --output-dir %q\n' \
        "${PY_BIN}" "${SCRIPT_DIR}/bench_client.py" "${case_id}" "${PORT}" "${served_name}" "${case_dir}"
    fi
    return 0
  fi

  mkdir -p "${case_dir}"
  rm -f "${log_file}" "${reconcile_file}" "${status_file}" "${case_dir}/summary.json" "${case_dir}/requests.jsonl"
  wait_for_npu_hbm_release "${DEVICE_ID}"

  # shellcheck disable=SC2086
  setsid env ${extra_env} vllm serve "${model_path}" \
    --host 127.0.0.1 \
    --port "${PORT}" \
    --served-model-name "${served_name}" \
    --dtype bfloat16 \
    "${serve_args[@]}" > "${log_file}" 2>&1 &
  ACTIVE_SERVER_PID=$!

  local ready_rc=0
  wait_for_server_ready "127.0.0.1" "${PORT}" "${ACTIVE_SERVER_PID}" 600 "${log_file}" || ready_rc=$?
  extract_startup_reconcile "${log_file}" "${reconcile_file}"

  if [[ "${ready_rc}" -ne 0 ]]; then
    local oom_hit="false"
    if grep -qiE 'NPU out of memory|OutOfMemoryError|HBM.*out of memory' "${log_file}"; then
      oom_hit="true"
    fi
    printf '{"case_id":"%s","startup_ok":false,"oom_detected":%s}\n' "${case_id}" "${oom_hit}" > "${status_file}"
    cleanup
    if [[ "${ALLOW_OOM_PROBE:-0}" == "1" && "${oom_hit}" == "true" ]]; then
      return 0
    fi
    log_err "Server startup failed for ${case_id} (ready_rc=${ready_rc}, oom_detected=${oom_hit})"
    return "${ready_rc}"
  fi

  printf '{"case_id":"%s","startup_ok":true,"oom_detected":false}\n' "${case_id}" > "${status_file}"
  local bench_rc=0
  if [[ "${BENCH_SKIP:-0}" != "1" ]]; then
    "${PY_BIN}" "${SCRIPT_DIR}/bench_client.py" serve-bench \
      --case-id "${case_id}" \
      --host 127.0.0.1 \
      --port "${PORT}" \
      --model "${served_name}" \
      --endpoint completions \
      --prompt-tokens 262 \
      --output-tokens 128 \
      --concurrencies 1,4,16 \
      --num-prompts-min 5 \
      --warmup 1 \
      --output-dir "${case_dir}" || bench_rc=$?
  fi
  cleanup
  if [[ "${bench_rc}" -ne 0 ]]; then
    log_err "Benchmark returned non-zero (${bench_rc}) for ${case_id}"
    return "${bench_rc}"
  fi
}

# 00: Environment probe
if should_run_case "00_env"; then
  PROBE_ARGS=(--output-dir "${OUTPUT_DIR}/00_env" --expected-ref "${EXPECTED_REF}" --topology 1card)
  [[ -n "${VLLM_REPO}" ]] && PROBE_ARGS+=(--vllm-repo "${VLLM_REPO}")
  [[ -n "${VLLM_ASCEND_REPO}" ]] && PROBE_ARGS+=(--vllm-ascend-repo "${VLLM_ASCEND_REPO}")
  [[ "${DRY_RUN}" == "1" ]] && PROBE_ARGS+=(--dry-run)
  bash "${SCRIPT_DIR}/env_probe.sh" "${PROBE_ARGS[@]}"
fi

# 01: AI Core BF16 & W8A8 microbenchmarks
if should_run_case "01_aicore_ops"; then
  log_info "Case 01: AI Core BF16 & W8A8 PipeUtilization microbenchmark"
  run_or_echo "${PY_BIN}" "${SCRIPT_DIR}/bench_client.py" micro-aicore \
    --m 2048 --k 4096 --n 4096 \
    --output-dir "${OUTPUT_DIR}/01_aicore_ops"
fi

# 02: Memory profile + u=0.90 / u=0.92 OOM cliff (Qwen3-0.6B & Qwen3-8B)
if should_run_case "02_mem_oom_cliff"; then
  log_info "Case 02: Memory profile & OOM cliff sweep (Qwen3-0.6B u=0.82/0.85/0.90/0.92 + Qwen3-8B u=0.85/0.90)"
  for util in 0.82 0.85 0.90 0.92; do
    ALLOW_OOM_PROBE=1 BENCH_SKIP=1 run_serve_case \
      "${OUTPUT_DIR}/02_mem_oom_cliff/qwen3_06b_u${util}_full_and_piecewise" \
      "qwen3_06b_u${util}_full_and_piecewise" \
      "${MODEL_06B_PATH}" "Qwen3-0.6B" "VLLM_LOGGING_LEVEL=INFO" \
      --max-model-len 32768 --max-num-batched-tokens 2048 \
      --gpu-memory-utilization "${util}" \
      --compilation-config '{"cudagraph_mode":"FULL_AND_PIECEWISE"}'

    ALLOW_OOM_PROBE=1 BENCH_SKIP=1 run_serve_case \
      "${OUTPUT_DIR}/02_mem_oom_cliff/qwen3_06b_u${util}_full_decode_only" \
      "qwen3_06b_u${util}_full_decode_only" \
      "${MODEL_06B_PATH}" "Qwen3-0.6B" "VLLM_LOGGING_LEVEL=INFO" \
      --max-model-len 32768 --max-num-batched-tokens 2048 \
      --gpu-memory-utilization "${util}" \
      --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'
  done

  for util in 0.85 0.90; do
    ALLOW_OOM_PROBE=1 BENCH_SKIP=1 run_serve_case \
      "${OUTPUT_DIR}/02_mem_oom_cliff/qwen3_8b_u${util}_full_and_piecewise" \
      "qwen3_8b_u${util}_full_and_piecewise" \
      "${MODEL_8B_PATH}" "Qwen3-8B" "VLLM_LOGGING_LEVEL=INFO" \
      --max-model-len 32768 --max-num-batched-tokens 2048 \
      --gpu-memory-utilization "${util}" \
      --compilation-config '{"cudagraph_mode":"FULL_AND_PIECEWISE"}'
  done
fi

# 03: ACLGraph mode & compiler matrix on Qwen3-8B (u=0.85, INFO clean latency)
if should_run_case "03_aclgraph_matrix"; then
  log_info "Case 03: ACLGraph mode matrix (EAGER / PIECEWISE / FULL / FULL_DECODE_ONLY / FULL_AND_PIECEWISE / npugraph_ex / Breakable)"

  run_serve_case "${OUTPUT_DIR}/03_aclgraph_matrix/eager" "qwen3_8b_eager" \
    "${MODEL_8B_PATH}" "Qwen3-8B" "VLLM_LOGGING_LEVEL=INFO" \
    --max-model-len 32768 --max-num-batched-tokens 2048 \
    --gpu-memory-utilization 0.85 --enforce-eager

  run_serve_case "${OUTPUT_DIR}/03_aclgraph_matrix/piecewise" "qwen3_8b_piecewise" \
    "${MODEL_8B_PATH}" "Qwen3-8B" "VLLM_LOGGING_LEVEL=INFO" \
    --max-model-len 32768 --max-num-batched-tokens 2048 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"PIECEWISE"}'

  run_serve_case "${OUTPUT_DIR}/03_aclgraph_matrix/full" "qwen3_8b_full" \
    "${MODEL_8B_PATH}" "Qwen3-8B" "VLLM_LOGGING_LEVEL=INFO" \
    --max-model-len 32768 --max-num-batched-tokens 2048 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL"}'

  run_serve_case "${OUTPUT_DIR}/03_aclgraph_matrix/full_decode_only" "qwen3_8b_full_decode_only" \
    "${MODEL_8B_PATH}" "Qwen3-8B" "VLLM_LOGGING_LEVEL=INFO" \
    --max-model-len 32768 --max-num-batched-tokens 2048 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'

  run_serve_case "${OUTPUT_DIR}/03_aclgraph_matrix/full_and_piecewise_npugraph_ex_on" "qwen3_8b_full_and_piecewise_npugraph_ex_on" \
    "${MODEL_8B_PATH}" "Qwen3-8B" "VLLM_LOGGING_LEVEL=INFO" \
    --max-model-len 32768 --max-num-batched-tokens 2048 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_AND_PIECEWISE"}' \
    --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":true}}'

  run_serve_case "${OUTPUT_DIR}/03_aclgraph_matrix/full_and_piecewise_npugraph_ex_off" "qwen3_8b_full_and_piecewise_npugraph_ex_off" \
    "${MODEL_8B_PATH}" "Qwen3-8B" "VLLM_LOGGING_LEVEL=INFO" \
    --max-model-len 32768 --max-num-batched-tokens 2048 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_AND_PIECEWISE"}' \
    --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":false}}'

  # Breakable ACLGraph (opt-in in v0.34.0: skips FX compile and disables enable_npugraph_ex)
  run_serve_case "${OUTPUT_DIR}/03_aclgraph_matrix/breakable_aclgraph" "qwen3_8b_breakable_aclgraph" \
    "${MODEL_8B_PATH}" "Qwen3-8B" "VLLM_LOGGING_LEVEL=INFO VLLM_USE_BREAKABLE_CUDAGRAPH=1" \
    --max-model-len 32768 --max-num-batched-tokens 2048 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_AND_PIECEWISE"}'
fi

# 04: FULL graph KV slice device timeline capture (resolves v0.30.0 [I] confounder #1!)
if should_run_case "04_full_graph_kv_slice"; then
  log_info "Case 04: EAGER vs FULL graph KV Slice (aclnnContiguous_SliceAiCore_Slice) device timeline capture"

  run_kv_slice_profile() {
    local label="$1"
    local util="$2"
    shift 2
    local extra_args=("$@")
    local case_dir="${OUTPUT_DIR}/04_full_graph_kv_slice/${label}"
    local prof_dir="${case_dir}/torch_profiler"
    local log_file="${case_dir}/server.log"
    local status_file="${case_dir}/startup_status.json"
    local prof_cfg="{\"profiler\":\"torch\",\"torch_profiler_dir\":\"${prof_dir}\",\"torch_profiler_with_stack\":false}"

    if [[ "${DRY_RUN}" == "1" ]]; then
      printf '[dry-run] setsid vllm serve %q --gpu-memory-utilization %s --profiler-config %q %s\n' \
        "${MODEL_8B_PATH}" "${util}" "${prof_cfg}" "${extra_args[*]}"
      printf '[dry-run] %q %q profile-server --mode-label %q --port %s --model Qwen3-8B --prof-dir %q --output %q\n' \
        "${PY_BIN}" "${SCRIPT_DIR}/bench_client.py" "${label}" "${PORT}" "${prof_dir}" "${case_dir}/kv_slice_summary.json"
      return 0
    fi

    rm -rf "${prof_dir}" "${log_file}" "${case_dir}/startup_reconcile.log" "${status_file}" "${case_dir}/kv_slice_summary.json"
    mkdir -p "${prof_dir}"
    wait_for_npu_hbm_release "${DEVICE_ID}"

    setsid env VLLM_LOGGING_LEVEL=INFO \
      vllm serve "${MODEL_8B_PATH}" \
      --host 127.0.0.1 \
      --port "${PORT}" \
      --served-model-name "Qwen3-8B" \
      --dtype bfloat16 \
      --max-model-len 32768 \
      --max-num-batched-tokens 2048 \
      --gpu-memory-utilization "${util}" \
      --profiler-config "${prof_cfg}" \
      "${extra_args[@]}" > "${log_file}" 2>&1 &
    ACTIVE_SERVER_PID=$!

    local ready_rc=0
    wait_for_server_ready "127.0.0.1" "${PORT}" "${ACTIVE_SERVER_PID}" 600 "${log_file}" || ready_rc=$?
    extract_startup_reconcile "${log_file}" "${case_dir}/startup_reconcile.log"
    if [[ "${ready_rc}" -ne 0 ]]; then
      printf '{"case_id":"%s","startup_ok":false,"oom_detected":false}\n' "${label}" > "${status_file}"
      cleanup
      log_err "Server startup failed for KV slice profile ${label} (ready_rc=${ready_rc})"
      return "${ready_rc}"
    fi

    printf '{"case_id":"%s","startup_ok":true,"oom_detected":false}\n' "${label}" > "${status_file}"
    local prof_rc=0
    "${PY_BIN}" "${SCRIPT_DIR}/bench_client.py" profile-server \
      --mode-label "${label}" \
      --host 127.0.0.1 \
      --port "${PORT}" \
      --model "Qwen3-8B" \
      --prompt-tokens 262 \
      --decode-steps 4 \
      --prof-dir "${prof_dir}" \
      --output "${case_dir}/kv_slice_summary.json" || prof_rc=$?
    cleanup
    if [[ "${prof_rc}" -ne 0 ]]; then
      log_err "Profile capture failed for ${label} (rc=${prof_rc})"
      return "${prof_rc}"
    fi
  }

  # Control: EAGER at u=0.75 (apples-to-apples with v0.30.0 trace)
  run_kv_slice_profile "eager_u075" "0.75" --enforce-eager
  # Treatment A: FULL graph at u=0.75 (isolates graph replay vs eager under identical KV pool size)
  run_kv_slice_profile "full_u075" "0.75" --compilation-config '{"cudagraph_mode":"FULL"}'
  # Treatment B: FULL_AND_PIECEWISE at u=0.85 (production online serving setting)
  run_kv_slice_profile "full_and_piecewise_u085" "0.85" --compilation-config '{"cudagraph_mode":"FULL_AND_PIECEWISE"}'
fi

log_info "=== 1-Card Suite Complete -> ${OUTPUT_DIR} ==="
