#!/usr/bin/env bash
# Turnkey environment probe for GitCode CANNLab Ascend 910B3 (1-card or 8-card).
# Captures raw hardware/OS/CANN/NPU outputs and calls collect_env.py to emit
# structured env_fingerprint.json with releases/v0.34.0 git SHA verification.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=common.sh
source "${SCRIPT_DIR}/common.sh"

OUTPUT_DIR=""
EXPECTED_REF="${EXPECTED_REF:-releases/v0.34.0}"
TOPOLOGY_HINT="${TOPOLOGY_HINT:-auto}"
VLLM_REPO="${VLLM_REPO:-}"
VLLM_ASCEND_REPO="${VLLM_ASCEND_REPO:-}"
STRICT_SHA="${STRICT_SHA:-0}"

usage() {
  cat <<'EOF'
Usage: env_probe.sh [OPTIONS]
  --output-dir <dir>         Directory to store raw probe logs and env_fingerprint.json
  --expected-ref <ref>       Target baseline ref: releases/v0.34.0 (default) or main
  --topology <auto|1card|8card>
                             Expected card topology hint (default: auto)
  --vllm-repo <path>         Optional local git checkout path for vllm
  --vllm-ascend-repo <path>  Optional local git checkout path for vllm-ascend
  --strict-sha               Exit non-zero if vllm / vllm-ascend SHA does not match expected ref
  --dry-run                  Print probe commands without touching NPU/system
  -h, --help                 Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --output-dir) OUTPUT_DIR="$2"; shift 2 ;;
    --expected-ref) EXPECTED_REF="$2"; shift 2 ;;
    --topology) TOPOLOGY_HINT="$2"; shift 2 ;;
    --vllm-repo) VLLM_REPO="$2"; shift 2 ;;
    --vllm-ascend-repo) VLLM_ASCEND_REPO="$2"; shift 2 ;;
    --strict-sha) STRICT_SHA=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) log_err "Unknown argument: $1"; usage; exit 2 ;;
  esac
done

if [[ -z "${OUTPUT_DIR}" ]]; then
  OUTPUT_DIR="$(pwd)/cannlab_env_$(date -u +%Y%m%dT%H%M%SZ)"
fi

RAW_DIR="${OUTPUT_DIR}/raw_env"
log_info "Starting Ascend 910B3 environment probe -> ${OUTPUT_DIR} (expected_ref=${EXPECTED_REF})"

if [[ "${DRY_RUN}" == "1" ]]; then
  printf '[dry-run] mkdir -p %q\n' "${RAW_DIR}"
  printf '[dry-run] Capture uname, /etc/os-release, ldd, lscpu, numactl, free, df, npu-smi, hccn_tool, CANN version info\n'
  printf '[dry-run] python3 %q --raw-dir %q --output %q --expected-ref %q --topology %q\n' \
    "${SCRIPT_DIR}/collect_env.py" "${RAW_DIR}" "${OUTPUT_DIR}/env_fingerprint.json" "${EXPECTED_REF}" "${TOPOLOGY_HINT}"
  exit 0
fi

activate_ascend_env
mkdir -p "${RAW_DIR}"

# 1. Host OS, kernel, CPU, NUMA, memory, filesystem
{
  echo "=== UTC TIMESTAMP ==="
  date -u +%Y-%m-%dT%H:%M:%SZ
  echo "=== UNAME ==="
  uname -a
  echo "=== OS-RELEASE ==="
  cat /etc/os-release 2>/dev/null || true
  echo "=== LDD ==="
  ldd --version 2>/dev/null | head -n 2 || true
} > "${RAW_DIR}/host_os.txt"

lscpu > "${RAW_DIR}/lscpu.txt" 2>&1 || true
numactl --hardware > "${RAW_DIR}/numactl.txt" 2>&1 || true
free -h > "${RAW_DIR}/free.txt" 2>&1 || true
df -h > "${RAW_DIR}/df.txt" 2>&1 || true
df -Pk /dev/shm > "${RAW_DIR}/dev_shm_df.txt" 2>&1 || true
cat /proc/meminfo > "${RAW_DIR}/meminfo.txt" 2>&1 || true

# 2. CANN toolkit version metadata (prioritizing active $ASCEND_TOOLKIT_HOME)
{
  echo "ACTIVE_ASCEND_TOOLKIT_HOME=${ASCEND_TOOLKIT_HOME:-}"
  if [[ -n "${ASCEND_TOOLKIT_HOME:-}" && -d "${ASCEND_TOOLKIT_HOME}" ]]; then
    find -L "${ASCEND_TOOLKIT_HOME}" -maxdepth 3 \( -name 'ascend_toolkit_install.info' -o -name 'version.cfg' \) 2>/dev/null | while read -r af; do
      echo "=== ACTIVE_TOOLKIT: ${af} ==="
      cat "${af}"
    done
  fi
  for info_file in \
    "/usr/local/Ascend/cann/aarch64-linux/ascend_toolkit_install.info" \
    "/usr/local/Ascend/cann/version.cfg" \
    "/usr/local/Ascend/ascend-toolkit/latest/aarch64-linux/ascend_toolkit_install.info" \
    "/usr/local/Ascend/ascend-toolkit/latest/version.cfg" \
    "${DEFAULT_CANN_HOME}/ascend-toolkit/latest/aarch64-linux/ascend_toolkit_install.info" \
    "${DEFAULT_CANN_HOME}/ascend-toolkit/latest/version.cfg"; do
    if [[ -f "${info_file}" ]]; then
      echo "=== ${info_file} ==="
      cat "${info_file}"
    fi
  done
  local_cann_roots=("${DEFAULT_CANN_HOME}" /home/developer/Ascend /usr/local/Ascend)
  while IFS= read -r ws_cann; do
    [[ -n "${ws_cann}" ]] && local_cann_roots+=("${ws_cann}")
  done < <(
    compgen -G "/mnt/workspace/cann*" 2>/dev/null || true
    compgen -G "/mnt/workspace/Ascend*" 2>/dev/null || true
  )
  for search_root in "${local_cann_roots[@]}"; do
    [[ -d "${search_root}" ]] || continue
    find -L "${search_root}" -maxdepth 4 \( -name 'ascend_toolkit_install.info' -o -name 'version.cfg' \) 2>/dev/null | sort -V -r | while read -r f; do
      echo "=== DISCOVERED: ${f} ==="
      cat "${f}"
    done
  done
} > "${RAW_DIR}/cann_version.txt" 2>&1 || true

# 3. NPU-SMI inventory & board info
npu-smi info > "${RAW_DIR}/npu_smi_info.txt" 2>&1 || true
npu-smi info -l > "${RAW_DIR}/npu_smi_list.txt" 2>&1 || true
npu-smi info -t board -i 0 > "${RAW_DIR}/npu_smi_board0.txt" 2>&1 || true

# 4. HCCN RoCE/HCCS network status (for 8-card / multi-card hosts)
if command -v hccn_tool >/dev/null 2>&1; then
  {
    for card_id in 0 1 2 3 4 5 6 7; do
      echo "--- Card ${card_id} ---"
      hccn_tool -i "${card_id}" -ip -g 2>/dev/null || true
      hccn_tool -i "${card_id}" -link -g 2>/dev/null || true
      hccn_tool -i "${card_id}" -net_health -g 2>/dev/null || true
    done
  } > "${RAW_DIR}/hccn_network.txt" 2>&1 || true
fi

# 5. Active Ascend / vLLM environment variables (redacting KEY/TOKEN/SECRET/PASSWORD/PASSWD/AUTH/CREDENTIAL)
PY_BIN="$(resolve_python_bin)"
{
  env | grep -E '^(ASCEND_|BENCH_INITIAL_ASCEND_|HCCL_|VLLM_|TORCH_|TASK_QUEUE_|CPU_AFFINITY|OMP_|GLOO_|TP_SOCKET_|MOONCAKE_|RAY_|PYTORCH_|TMPDIR|NO_PROXY|no_proxy)' | sort || true
} | "${PY_BIN}" -c 'import sys; sys.path.insert(0, sys.argv[1]); import collect_env as ce; sys.stdout.write(ce.redact_env_vars_text(sys.stdin.read())[0])' "${SCRIPT_DIR}" > "${RAW_DIR}/env_vars.txt"

# 6. Structured Python runtime + git SHA + acl.rt.get_mem_info probe
COLLECT_ARGS=(
  "${SCRIPT_DIR}/collect_env.py"
  --raw-dir "${RAW_DIR}"
  --output "${OUTPUT_DIR}/env_fingerprint.json"
  --expected-ref "${EXPECTED_REF}"
  --topology "${TOPOLOGY_HINT}"
)
if [[ -n "${VLLM_REPO}" ]]; then
  COLLECT_ARGS+=(--vllm-repo "${VLLM_REPO}")
fi
if [[ -n "${VLLM_ASCEND_REPO}" ]]; then
  COLLECT_ARGS+=(--vllm-ascend-repo "${VLLM_ASCEND_REPO}")
fi
if [[ "${STRICT_SHA}" == "1" ]]; then
  COLLECT_ARGS+=(--strict-sha)
fi

"${PY_BIN}" "${COLLECT_ARGS[@]}" | tee "${OUTPUT_DIR}/env_probe_summary.txt"
log_info "Environment probe complete -> ${OUTPUT_DIR}/env_fingerprint.json"
