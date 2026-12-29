#!/usr/bin/env bash
# Shared runtime helpers for Ascend 910B3 v0.34.0 turnkey re-benchmarking suites.
# Sourced by env_probe.sh, run_1card_suite.sh, and run_8card_suite.sh.

set -euo pipefail

BENCH_KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_MODELS_ROOT="${MODELS_ROOT:-/mnt/workspace/models/models}"
DEFAULT_VENV_DIR="${VENV_DIR:-/mnt/workspace/venv}"
DEFAULT_CANN_HOME="${CANN_HOME:-/home/developer/Ascend}"
DRY_RUN="${DRY_RUN:-0}"

log_info() {
  printf '[%s] [INFO] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

log_warn() {
  printf '[%s] [WARN] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2
}

log_err() {
  printf '[%s] [ERROR] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2
}

configure_loopback_no_proxy() {
  local extra_host="${1:-${HOST_IP:-}}"
  local raw="127.0.0.1,localhost,::1${extra_host:+,${extra_host}}${NO_PROXY:+,${NO_PROXY}}${no_proxy:+,${no_proxy}}"
  local dedup=""
  local items=()
  IFS=',' read -r -a items <<<"${raw}"
  local item
  for item in "${items[@]}"; do
    [[ -z "${item}" ]] && continue
    case ",${dedup}," in
      *",${item},"*) ;;
      *) dedup="${dedup:+${dedup},}${item}" ;;
    esac
  done
  export NO_PROXY="${dedup}"
  export no_proxy="${dedup}"
}

guard_dev_shm_and_tmpdir() {
  local shm_kib=""
  shm_kib="$(df -Pk /dev/shm 2>/dev/null | awk 'NR==2 {print $2}' || true)"
  if [[ "${shm_kib}" =~ ^[0-9]+$ ]]; then
    export BENCH_DEV_SHM_KIB="${shm_kib}"
    if (( shm_kib < 1048576 )); then
      local safe_tmp=""
      if [[ -d "/mnt/workspace" && -w "/mnt/workspace" ]]; then
        safe_tmp="/mnt/workspace/.tmp"
      elif [[ -d "/etc/devenv" && -w "/etc/devenv" ]]; then
        safe_tmp="/etc/devenv/.tmp"
      else
        safe_tmp="${OUTPUT_DIR:-$(pwd)}/.tmp"
      fi
      mkdir -p "${safe_tmp}"
      chmod 1777 "${safe_tmp}" 2>/dev/null || true
      export TMPDIR="${safe_tmp}"
      export TMP="${safe_tmp}"
      export TEMP="${safe_tmp}"
      log_warn "Detected constrained /dev/shm (${shm_kib} KiB < 1048576 KiB); redirected TMPDIR=${TMPDIR}"
    fi
  fi
}

sanitize_ascend_device_env() {
  if [[ -n "${ASCEND_VISIBLE_DEVICES:-}" ]]; then
    export BENCH_INITIAL_ASCEND_VISIBLE_DEVICES="${ASCEND_VISIBLE_DEVICES}"
    log_info "Clearing inherited container ASCEND_VISIBLE_DEVICES=${ASCEND_VISIBLE_DEVICES} in favor of deterministic ASCEND_RT_VISIBLE_DEVICES"
    unset ASCEND_VISIBLE_DEVICES
  fi
}

append_mooncake_ld_library_path() {
  local py_bin
  py_bin="$(resolve_python_bin)"
  [[ -z "${py_bin}" ]] && return 0
  local mc_dirs=""
  mc_dirs="$("${py_bin}" - <<'PYEOF' 2>/dev/null || true
import site, sys
from pathlib import Path

roots = []
for p in sys.path:
    if p and ("site-packages" in p or "dist-packages" in p):
        roots.append(p)
if getattr(site, "ENABLE_USER_SITE", False) and callable(getattr(site, "getusersitepackages", None)):
    u = site.getusersitepackages()
    if isinstance(u, str) and u not in roots:
        roots.append(u)

found = []
seen = set()
for r in roots:
    rp = Path(r)
    if not rp.is_dir():
        continue
    for sub in ("mooncake", "mooncake.libs", "mooncake_transfer_engine_npu.libs", "mooncake_transfer_engine.libs"):
        cand = rp / sub
        if cand.is_dir():
            s = str(cand.resolve())
            if s not in seen and any(cand.rglob("*.so*")):
                seen.add(s)
                found.append(s)
print(":".join(found))
PYEOF
)"
  if [[ -n "${mc_dirs}" ]]; then
    local merged=""
    local d
    local IFS=':'
    for d in ${mc_dirs} ${LD_LIBRARY_PATH:-}; do
      [[ -z "${d}" ]] && continue
      case ":${merged}:" in
        *":${d}:"*) ;;
        *) merged="${merged:+${merged}:}${d}" ;;
      esac
    done
    export LD_LIBRARY_PATH="${merged}"
    log_info "Added Mooncake library path(s) to LD_LIBRARY_PATH: ${mc_dirs}"
  fi
}

# Source CANN toolkit environment and activate Python venv if present.
activate_ascend_env() {
  configure_loopback_no_proxy "${HOST_IP:-}"
  if [[ "${DRY_RUN}" == "1" ]]; then
    sanitize_ascend_device_env
    log_info "[dry-run] Skipping live CANN / venv activation"
    return 0
  fi

  local set_env_candidates=(
    "${CANN_SET_ENV:-}"
    "${ASCEND_TOOLKIT_HOME:+${ASCEND_TOOLKIT_HOME}/set_env.sh}"
    "${ASCEND_TOOLKIT_HOME:+$(dirname "${ASCEND_TOOLKIT_HOME}")/set_env.sh}"
    "/usr/local/Ascend/cann/set_env.sh"
    "/usr/local/Ascend/ascend-toolkit/set_env.sh"
    "/usr/local/Ascend/ascend-toolkit/latest/set_env.sh"
    "${DEFAULT_CANN_HOME}/cann/set_env.sh"
    "${DEFAULT_CANN_HOME}/ascend-toolkit/set_env.sh"
  )
  local glob_matches=()
  while IFS= read -r discovered_env; do
    [[ -n "${discovered_env}" ]] && glob_matches+=("${discovered_env}")
  done < <(
    compgen -G "/home/developer/Ascend/cann-*/set_env.sh" 2>/dev/null || true
    compgen -G "${DEFAULT_CANN_HOME}/cann-*/set_env.sh" 2>/dev/null || true
    compgen -G "/mnt/workspace/cann*/set_env.sh" 2>/dev/null || true
    compgen -G "/mnt/workspace/Ascend/cann*/set_env.sh" 2>/dev/null || true
    compgen -G "/usr/local/Ascend/cann-*/set_env.sh" 2>/dev/null || true
  )
  if (( ${#glob_matches[@]} > 0 )); then
    while IFS= read -r sorted_env; do
      [[ -n "${sorted_env}" ]] && set_env_candidates+=("${sorted_env}")
    done < <(
      printf '%s\n' "${glob_matches[@]}" \
        | awk '!seen[$0]++ {
            ver = "0";
            if (match($0, /cann-[0-9A-Za-z._-]+/)) {
              ver = substr($0, RSTART + 5, RLENGTH - 5);
            }
            printf "%s\t%s\n", ver, $0;
          }' \
        | sort -t $'\t' -k1,1Vr \
        | cut -f2-
    )
  fi

  local candidate
  for candidate in "${set_env_candidates[@]}"; do
    if [[ -n "${candidate}" && -f "${candidate}" ]]; then
      log_info "Sourcing CANN environment: ${candidate}"
      # CANN set_env.sh may reference unset vars; relax nounset temporarily.
      set +u
      # shellcheck disable=SC1090
      source "${candidate}"
      set -u
      break
    fi
  done

  local atb_candidates=(
    "${ATB_SET_ENV:-}"
    "${ASCEND_TOOLKIT_HOME:+$(dirname "${ASCEND_TOOLKIT_HOME}")/nnal/atb/set_env.sh}"
    "/usr/local/Ascend/nnal/atb/set_env.sh"
    "${DEFAULT_CANN_HOME}/nnal/atb/set_env.sh"
    "/home/developer/Ascend/nnal/atb/set_env.sh"
    "/mnt/workspace/nnal/atb/set_env.sh"
  )
  for candidate in "${atb_candidates[@]}"; do
    if [[ -n "${candidate}" && -f "${candidate}" ]]; then
      log_info "Sourcing Ascend ATB environment: ${candidate}"
      set +u
      # shellcheck disable=SC1090
      source "${candidate}"
      set -u
      break
    fi
  done

  if [[ -f "${DEFAULT_VENV_DIR}/bin/activate" ]]; then
    log_info "Activating virtualenv: ${DEFAULT_VENV_DIR}"
    set +u
    # shellcheck disable=SC1091
    source "${DEFAULT_VENV_DIR}/bin/activate"
    set -u
  fi

  append_mooncake_ld_library_path
  guard_dev_shm_and_tmpdir
  sanitize_ascend_device_env

  # Sanitize deprecated/hazardous v0.30.0 env vars that break or distort v0.34.0 runs.
  unset VLLM_USE_V2_MODEL_RUNNER || true
  if [[ "${VLLM_ASCEND_ENABLE_FLASHCOMM1:-}" == "1" || "${VLLM_ASCEND_ENABLE_FLASHCOMM1:-}" == "true" ]]; then
    log_warn "Unsetting inherited VLLM_ASCEND_ENABLE_FLASHCOMM1=${VLLM_ASCEND_ENABLE_FLASHCOMM1} (v0.34.0 OR-merge trap)"
    unset VLLM_ASCEND_ENABLE_FLASHCOMM1
  fi
  if [[ "${TASK_QUEUE_ENABLE:-1}" == "2" ]]; then
    log_warn "Overriding TASK_QUEUE_ENABLE=2 -> 1 (ACLGraph capture rejects level 2)"
    export TASK_QUEUE_ENABLE=1
  fi
}

resolve_python_bin() {
  if [[ -n "${PYTHON_BIN:-}" ]]; then
    printf '%s\n' "${PYTHON_BIN}"
    return 0
  fi
  if [[ -x "${DEFAULT_VENV_DIR}/bin/python" ]]; then
    printf '%s\n' "${DEFAULT_VENV_DIR}/bin/python"
    return 0
  fi
  if command -v python3 >/dev/null 2>&1; then
    command -v python3
    return 0
  fi
  command -v python
}

# Resolve model directory across common CANNLab ModelScope / HF layouts.
resolve_model_path() {
  local explicit_override="$1"
  local model_slug="$2"
  local models_root="${3:-${DEFAULT_MODELS_ROOT}}"

  if [[ -n "${explicit_override}" ]]; then
    printf '%s\n' "${explicit_override}"
    return 0
  fi

  local candidates=(
    "${models_root}/Qwen--${model_slug}/snapshots/master"
    "${models_root}/Qwen--${model_slug}"
    "${models_root}/Qwen/${model_slug}"
    "${models_root}/${model_slug}"
  )
  local c
  for c in "${candidates[@]}"; do
    if [[ -d "${c}" ]]; then
      printf '%s\n' "${c}"
      return 0
    fi
  done

  # Return canonical CANNLab path even if absent (dry-run or pre-download notice).
  printf '%s\n' "${candidates[0]}"
}

should_run_case() {
  local case_id="$1"
  local filter_csv="${CASE_FILTER:-all}"
  if [[ "${filter_csv}" == "all" || -z "${filter_csv}" ]]; then
    return 0
  fi
  case ",${filter_csv}," in
    *",${case_id},"*) return 0 ;;
    *) return 1 ;;
  esac
}

run_or_echo() {
  if [[ "${DRY_RUN}" == "1" ]]; then
    printf '[dry-run] %s\n' "$*"
    return 0
  fi
  "$@"
}

wait_for_server_ready() {
  local host="$1"
  local port="$2"
  local server_pid="$3"
  local timeout_s="${4:-600}"
  local log_file="$5"
  local health_path="${6:-/health}"

  if [[ "${DRY_RUN}" == "1" ]]; then
    log_info "[dry-run] Would wait up to ${timeout_s}s for http://${host}:${port}${health_path}"
    return 0
  fi

  local start_ts
  start_ts="$(date +%s)"
  while true; do
    if ! kill -0 "${server_pid}" 2>/dev/null; then
      log_err "Server PID ${server_pid} exited prematurely! Tail of ${log_file}:"
      tail -n 40 "${log_file}" >&2 || true
      return 1
    fi
    if curl --noproxy '*' --max-time 3 -sf "http://${host}:${port}${health_path}" >/dev/null 2>&1; then
      local elapsed=$(( $(date +%s) - start_ts ))
      log_info "Server http://${host}:${port}${health_path} ready after ${elapsed}s"
      return 0
    fi
    if (( $(date +%s) - start_ts >= timeout_s )); then
      log_err "Timed out waiting for http://${host}:${port}${health_path} after ${timeout_s}s"
      tail -n 40 "${log_file}" >&2 || true
      return 1
    fi
    sleep 2
  done
}

stop_pid_gracefully() {
  local pgid="${1:-}"
  if [[ -z "${pgid}" || "${DRY_RUN}" == "1" ]]; then
    return 0
  fi
  local self_pgid=""
  self_pgid="$(ps -o pgid= -p $$ 2>/dev/null | tr -d ' ' || true)"
  if [[ -n "${self_pgid}" && "${pgid}" != "${self_pgid}" ]]; then
    # Signal the entire dedicated process group (-pgid) even if the leader PID already exited after OOM.
    if kill -0 -- "-${pgid}" 2>/dev/null || kill -0 "${pgid}" 2>/dev/null; then
      kill -TERM -- "-${pgid}" 2>/dev/null || kill -TERM "${pgid}" 2>/dev/null || true
      local i
      for i in $(seq 1 20); do
        if ! kill -0 -- "-${pgid}" 2>/dev/null && ! kill -0 "${pgid}" 2>/dev/null; then
          wait "${pgid}" 2>/dev/null || true
          return 0
        fi
        sleep 1
      done
      kill -KILL -- "-${pgid}" 2>/dev/null || kill -KILL "${pgid}" 2>/dev/null || true
      wait "${pgid}" 2>/dev/null || true
    fi
  elif kill -0 "${pgid}" 2>/dev/null; then
    kill -TERM "${pgid}" 2>/dev/null || true
    local i
    for i in $(seq 1 20); do
      if ! kill -0 "${pgid}" 2>/dev/null; then
        return 0
      fi
      sleep 1
    done
    kill -KILL "${pgid}" 2>/dev/null || true
    wait "${pgid}" 2>/dev/null || true
  fi
}

wait_for_npu_hbm_release() {
  local target_devs="${1:-}"
  local max_idle_mb="${2:-${NPU_IDLE_HBM_MAX_MB:-8192}}"
  local timeout_s="${3:-${NPU_HBM_RELEASE_TIMEOUT_S:-60}}"

  if [[ "${DRY_RUN}" == "1" ]] || ! command -v npu-smi >/dev/null 2>&1; then
    return 0
  fi

  local py_bin
  py_bin="$(resolve_python_bin)"
  local py_prog='
import sys
sys.path.insert(0, sys.argv[1])
import collect_env as ce

target_raw = sys.argv[2].strip()
max_mb = int(sys.argv[3])
raw_text = sys.stdin.read()
if not raw_text.strip():
    print("npu-smi returned empty output")
    sys.exit(1)
smi = ce.parse_npu_smi_info(raw_text)
cards = smi.get("cards") or []
if not cards:
    print("npu-smi output contained 0 parseable NPU cards")
    sys.exit(1)

if target_raw and len(cards) > 1:
    wanted = {int(x) for x in target_raw.split(",") if x.strip().isdigit()}
    matched = [c for c in cards if c["npu_id"] in wanted]
    selected = matched if matched else cards
else:
    selected = cards

busy = ["npu%d=%dMB" % (int(c["npu_id"]), int(c["hbm_used_mb"])) for c in selected if int(c["hbm_used_mb"]) > max_mb]
if busy:
    print(", ".join(busy))
    sys.exit(1)
sys.exit(0)
'
  local start_ts
  start_ts="$(date +%s)"
  while true; do
    local smi_out=""
    local smi_rc=0
    smi_out="$(npu-smi info 2>/dev/null)" || smi_rc=$?
    local check_out=""
    if [[ "${smi_rc}" -eq 0 && -n "${smi_out}" ]] && check_out="$("${py_bin}" -c "${py_prog}" "${BENCH_KIT_DIR}" "${target_devs}" "${max_idle_mb}" <<<"${smi_out}")"; then
      return 0
    fi
    if [[ -z "${check_out}" && "${smi_rc}" -ne 0 ]]; then
      check_out="npu-smi exited with ${smi_rc}"
    fi
    if (( $(date +%s) - start_ts >= timeout_s )); then
      log_err "Timed out after ${timeout_s}s waiting for NPU HBM release (<= ${max_idle_mb} MB): ${check_out}"
      return 1
    fi
    sleep 2
  done
}

# Extract key memory reconciliation lines from a vLLM server log for quick audit.
extract_startup_reconcile() {
  local log_file="$1"
  local out_file="$2"
  if [[ "${DRY_RUN}" == "1" || ! -f "${log_file}" ]]; then
    return 0
  fi
  grep -nE \
    'non-default args|Resolved architecture|Loading model weights took|Memory profiling takes|Available KV cache memory|NPU KV cache size|Graph capturing finished|Free memory on device|init engine|AscendConfig|cudagraph_mode|non-contiguous-kv-cache|NPU out of memory|OutOfMemoryError|Dest buffer device_id|KV cache transfer for request|global-slice|CPU binding' \
    "${log_file}" > "${out_file}" || true
}
