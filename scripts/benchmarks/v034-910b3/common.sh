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

# Source CANN toolkit environment and activate Python venv if present.
activate_ascend_env() {
  if [[ "${DRY_RUN}" == "1" ]]; then
    log_info "[dry-run] Skipping live CANN / venv activation"
    return 0
  fi

  local set_env_candidates=(
    "${CANN_SET_ENV:-}"
    "${DEFAULT_CANN_HOME}/ascend-toolkit/set_env.sh"
    "${DEFAULT_CANN_HOME}/cann-9.1.0/set_env.sh"
    "/usr/local/Ascend/ascend-toolkit/set_env.sh"
  )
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

  if [[ -f "${DEFAULT_VENV_DIR}/bin/activate" ]]; then
    log_info "Activating virtualenv: ${DEFAULT_VENV_DIR}"
    set +u
    # shellcheck disable=SC1091
    source "${DEFAULT_VENV_DIR}/bin/activate"
    set -u
  fi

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

  if [[ "${DRY_RUN}" == "1" ]]; then
    log_info "[dry-run] Would wait up to ${timeout_s}s for http://${host}:${port}/health"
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
    if curl -sf "http://${host}:${port}/health" >/dev/null 2>&1; then
      local elapsed=$(( $(date +%s) - start_ts ))
      log_info "Server http://${host}:${port} ready after ${elapsed}s"
      return 0
    fi
    if (( $(date +%s) - start_ts >= timeout_s )); then
      log_err "Timed out waiting for http://${host}:${port}/health after ${timeout_s}s"
      tail -n 40 "${log_file}" >&2 || true
      return 1
    fi
    sleep 2
  done
}

stop_pid_gracefully() {
  local pid="${1:-}"
  if [[ -z "${pid}" || "${DRY_RUN}" == "1" ]]; then
    return 0
  fi
  if kill -0 "${pid}" 2>/dev/null; then
    kill -TERM "${pid}" 2>/dev/null || true
    local i
    for i in $(seq 1 20); do
      if ! kill -0 "${pid}" 2>/dev/null; then
        return 0
      fi
      sleep 1
    done
    kill -KILL "${pid}" 2>/dev/null || true
    wait "${pid}" 2>/dev/null || true
  fi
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
