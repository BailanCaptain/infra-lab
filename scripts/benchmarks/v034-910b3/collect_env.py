#!/usr/bin/env python3
"""Collect and validate Ascend 910B3 hardware, CANN, PyTorch/NPU, Triton, and vLLM/vllm-ascend SHAs.

Compatible with Python 3.9+ (stdlib only when running offline/mock; imports torch/torch_npu
dynamically on live NPU hosts). Outputs env_fingerprint.json aligned with
wiki/sources/ascend-910b3-measured-baseline.md and wiki/versions.json.
"""

from __future__ import annotations

import argparse
import datetime
import importlib.metadata as importlib_metadata
import json
import os
import platform
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

# Canonical release pins from wiki/versions.json (schemaVersion 1).
EXPECTED_REFS: Dict[str, Dict[str, str]] = {
    "releases/v0.34.0": {
        "vllm-ascend": "4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6",
        "vllm": "62d4bc3c7e33b1b6c906e233e6af2d3506c482ca",
    },
    "main": {
        "vllm-ascend": "d99459164dddfb6115d7ec6b07fe476a77706a92",
        "vllm": "65ada0c40e18d1100deee9c3deb351326a309e82",
    },
}

EXPECTED_VISIBLE_HBM_GIB = 60.96
EXPECTED_BOARD_HBM_MB = 65536
MIN_RECOMMENDED_DEV_SHM_KIB = 1048576

SENSITIVE_ENV_NAME_RE = re.compile(
    r"(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|AUTH|CREDENTIAL)",
    re.IGNORECASE,
)
NON_SECRET_TOKEN_ENV_RE = re.compile(
    r"^(?:TOKENIZERS_PARALLELISM|.*_(?:MAX|MIN|NUM|PROMPT|OUTPUT|BATCHED)_TOKENS)$",
    re.IGNORECASE,
)
BEARER_VALUE_RE = re.compile(r"(?i)\b(Bearer\s+)(?!<REDACTED>(?:$|[\s\"',;]))(?![\s\"'])[^\s\"']+")
URL_USERINFO_RE = re.compile(r"([A-Za-z][A-Za-z0-9+.-]*://[^/\s:@\"']*:)(?!<REDACTED>@)([^@\s/\"']+)(@)")


def is_sensitive_env_name(name: str) -> bool:
    clean = name.strip()
    if not clean or NON_SECRET_TOKEN_ENV_RE.fullmatch(clean):
        return False
    return bool(SENSITIVE_ENV_NAME_RE.search(clean))


def _redact_inline_credentials(value: str) -> Tuple[str, int]:
    cleaned, n1 = BEARER_VALUE_RE.subn(r"\1<REDACTED>", value)
    cleaned, n2 = URL_USERINFO_RE.subn(r"\1<REDACTED>\3", cleaned)
    return cleaned, (n1 + n2)


def redact_env_vars_text(text: str) -> Tuple[str, List[str]]:
    """Redact sensitive KEY=VALUE lines, URL userinfo passwords, and Bearer tokens idempotently."""
    redacted_vars: List[str] = []
    out_lines: List[str] = []
    had_trailing_nl = text.endswith("\n")
    for raw_line in text.splitlines():
        m = re.match(r"^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)=(.*)$", raw_line)
        if m:
            prefix, var_name, raw_val = m.group(1), m.group(2), m.group(3)
            if is_sensitive_env_name(var_name):
                if raw_val.strip() not in ("", "<REDACTED>"):
                    redacted_vars.append(var_name)
                out_lines.append(f"{prefix}{var_name}=<REDACTED>")
                continue
            cleaned_val, n_sub = _redact_inline_credentials(raw_val)
            if n_sub > 0:
                redacted_vars.append(var_name)
            out_lines.append(f"{prefix}{var_name}={cleaned_val}")
        else:
            cleaned_line, n_sub = _redact_inline_credentials(raw_line)
            if n_sub > 0:
                redacted_vars.append("INLINE_CREDENTIAL")
            out_lines.append(cleaned_line)
    joined = "\n".join(out_lines)
    if had_trailing_nl and joined:
        joined += "\n"
    return joined, redacted_vars


def _parse_single_cann_block(block: str, header_path: Optional[str] = None) -> Dict[str, Optional[str]]:
    version_match = re.search(r"^\s*version\s*=\s*([^\r\n]+)", block, re.MULTILINE)
    inner_match = re.search(r"^\s*innerversion\s*=\s*([^\r\n]+)", block, re.MULTILINE)
    pkg_match = re.search(r"^\s*package_name\s*=\s*([^\r\n]+)", block, re.MULTILINE)
    path_match = re.search(r"^\s*path\s*=\s*([^\r\n]+)", block, re.MULTILINE)
    if not version_match:
        version_match = re.search(
            r"(?:runtime_running_version|compiler_running_version|toolkit_running_version)\s*=\s*\[?([0-9]+\.[0-9]+(?:\.[0-9A-Za-z._-]+)?)",
            block,
            re.IGNORECASE,
        )
    if not version_match:
        version_match = re.search(r"CANN[_ -]?(\d+\.\d+(?:\.\d+)?[^\s\]]*)", block, re.IGNORECASE)
    resolved_path = path_match.group(1).strip() if path_match else header_path
    return {
        "package_name": pkg_match.group(1).strip() if pkg_match else None,
        "version": version_match.group(1).strip() if version_match else None,
        "innerversion": inner_match.group(1).strip() if inner_match else None,
        "path": resolved_path,
    }


def _version_sort_key(ver: Optional[str]) -> Tuple[int, ...]:
    if not ver:
        return ()
    return tuple(int(part) for part in re.findall(r"\d+", ver))


def parse_cann_version(
    text: str,
    ascend_toolkit_home: Optional[str] = None,
) -> Dict[str, Optional[str]]:
    """Parse CANN toolkit version & innerversion, prioritizing active $ASCEND_TOOLKIT_HOME."""
    active_home = (ascend_toolkit_home or "").strip()
    if not active_home:
        m_home = re.search(r"^ACTIVE_ASCEND_TOOLKIT_HOME=(.+)$", text, re.MULTILINE)
        if m_home:
            active_home = m_home.group(1).strip()

    section_headers = list(re.finditer(r"^===\s*(.*?)\s*===\s*$", text, re.MULTILINE))
    if not section_headers:
        return _parse_single_cann_block(text)

    candidates: List[Tuple[bool, bool, Tuple[int, ...], int, Dict[str, Optional[str]]]] = []
    norm_home = active_home.rstrip("/") if active_home else ""

    for idx, match in enumerate(section_headers):
        label = match.group(1).strip()
        start = match.end()
        end = section_headers[idx + 1].start() if idx + 1 < len(section_headers) else len(text)
        body = text[start:end]
        is_active_tag = label.startswith("ACTIVE_TOOLKIT:")
        header_file = re.sub(r"^(?:ACTIVE_TOOLKIT|DISCOVERED):\s*", "", label).strip()
        parsed = _parse_single_cann_block(body, header_path=header_file or None)
        if not parsed.get("version"):
            continue
        is_recognizable_cann = bool(
            is_active_tag
            or re.search(r"ascend|cann|toolkit", (parsed.get("package_name") or ""), re.IGNORECASE)
            or re.search(r"ascend|cann|toolkit", (parsed.get("path") or ""), re.IGNORECASE)
            or re.search(r"ascend|cann|toolkit", header_file, re.IGNORECASE)
            or re.search(r"runtime_running_version|compiler_running_version|ascend_toolkit", body, re.IGNORECASE)
        )
        if not is_recognizable_cann:
            continue
        cand_path = (parsed.get("path") or "").rstrip("/")
        matches_home = False
        if norm_home:
            if (
                header_file.startswith(norm_home + "/")
                or header_file == norm_home
                or cand_path == norm_home
                or cand_path.startswith(norm_home + "/")
                or norm_home.startswith(cand_path + "/")
            ):
                matches_home = True
        candidates.append((matches_home, is_active_tag, _version_sort_key(parsed["version"]), -idx, parsed))

    if not candidates:
        return _parse_single_cann_block(text)

    candidates.sort(key=lambda item: (item[0], item[1], item[2], item[3]), reverse=True)
    return candidates[0][4]


def parse_npu_smi_info(text: str) -> Dict[str, Any]:
    """Parse `npu-smi info` output into driver/HDK version and per-card entries."""
    ver_match = re.search(r"npu-smi\s+([0-9.]+)\s+Version:\s*([0-9.]+)", text)
    hdk_version = ver_match.group(2) if ver_match else None

    cards: List[Dict[str, Any]] = []
    lines = text.splitlines()
    idx = 0
    while idx < len(lines):
        m_top = re.match(
            r"^\|\s*(\d+)\s+([0-9A-Za-z_-]+)\s*\|\s*(\S+)\s*\|\s*([0-9.]+)\s+(\d+)\s+",
            lines[idx],
        )
        if m_top and idx + 1 < len(lines):
            m_bot = re.match(
                r"^\|\s*(\d+)\s*\|\s*([0-9A-Fa-f:.]+)\s*\|\s*(\d+)\s+\d+\s*/\s*\d+\s+(\d+)\s*/\s*(\d+)",
                lines[idx + 1],
            )
            if m_bot:
                cards.append(
                    {
                        "npu_id": int(m_top.group(1)),
                        "name": m_top.group(2),
                        "health": m_top.group(3),
                        "power_w": float(m_top.group(4)),
                        "temp_c": int(m_top.group(5)),
                        "chip_id": int(m_bot.group(1)),
                        "bus_id": m_bot.group(2),
                        "aicore_pct": int(m_bot.group(3)),
                        "hbm_used_mb": int(m_bot.group(4)),
                        "hbm_total_mb": int(m_bot.group(5)),
                    }
                )
                idx += 2
                continue
        idx += 1

    return {
        "hdk_version": hdk_version,
        "card_count": len(cards),
        "cards": cards,
    }


def parse_lscpu(text: str) -> Dict[str, Any]:
    """Parse `lscpu` output for CPU architecture, cores, sockets, NUMA nodes, and boost state."""
    kv: Dict[str, str] = {}
    for line in text.splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            kv[k.strip()] = v.strip()

    def as_int(key: str) -> Optional[int]:
        raw = kv.get(key)
        if raw is None:
            return None
        m = re.search(r"\d+", raw)
        return int(m.group(0)) if m else None

    def as_float(key: str) -> Optional[float]:
        raw = kv.get(key)
        if raw is None:
            return None
        try:
            return float(raw)
        except ValueError:
            return None

    numa_cpus = {
        k: v for k, v in kv.items() if k.startswith("NUMA node") and k.endswith("CPU(s)")
    }
    vendor_id = kv.get("Vendor ID")
    model_name = kv.get("Model name")
    if not model_name and vendor_id == "0x48" and kv.get("Architecture") == "aarch64":
        model_name = "HiSilicon TaishanV110 (inferred from Vendor ID 0x48 aarch64)"

    return {
        "architecture": kv.get("Architecture"),
        "vendor_id": vendor_id,
        "model_name": model_name,
        "vcpus": as_int("CPU(s)"),
        "sockets": as_int("Socket(s)"),
        "cores_per_socket": as_int("Core(s) per socket"),
        "numa_nodes": as_int("NUMA node(s)"),
        "cpu_max_mhz": as_float("CPU max MHz"),
        "cpu_min_mhz": as_float("CPU min MHz"),
        "frequency_boost": kv.get("Frequency boost"),
        "numa_node_cpus": numa_cpus,
    }


def parse_meminfo_gib(text: str) -> Optional[float]:
    """Return total host RAM in GiB from /proc/meminfo."""
    m = re.search(r"^MemTotal:\s+(\d+)\s+kB", text, re.MULTILINE)
    if not m:
        return None
    return round(int(m.group(1)) / (1024.0 * 1024.0), 2)


def parse_dev_shm_kib(dev_shm_df_text: str, df_h_text: str = "") -> Optional[int]:
    """Parse /dev/shm total capacity in KiB from `df -Pk /dev/shm` (or `df -h` fallback)."""
    for line in dev_shm_df_text.splitlines():
        parts = line.split()
        if len(parts) >= 6 and parts[-1] == "/dev/shm" and parts[1].isdigit():
            return int(parts[1])
    for line in df_h_text.splitlines():
        parts = line.split()
        if len(parts) >= 6 and parts[-1] == "/dev/shm":
            m = re.match(r"^([0-9.]+)([KMGTP]?)(?:i?B)?$", parts[1].strip(), re.IGNORECASE)
            if m:
                val = float(m.group(1))
                unit = m.group(2).upper()
                mult = {"": 1, "K": 1, "M": 1024, "G": 1024**2, "T": 1024**3, "P": 1024**4}.get(unit, 1)
                return int(round(val * mult))
    return None


def probe_live_dev_shm_kib() -> Optional[int]:
    """Query /dev/shm total size in KiB on Linux via os.statvfs when available."""
    statvfs_fn = getattr(os, "statvfs", None)
    if not callable(statvfs_fn) or not Path("/dev/shm").exists():
        return None
    try:
        st = statvfs_fn("/dev/shm")
        return int((st.f_blocks * st.f_frsize) // 1024)
    except OSError:
        return None


def get_git_sha(repo_path: Optional[Path]) -> Optional[str]:
    """Return full 40-char git HEAD SHA for a directory if inside a git worktree."""
    if not repo_path or not repo_path.exists():
        return None
    try:
        out = subprocess.check_output(
            ["git", "-C", str(repo_path), "rev-parse", "HEAD"],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=5,
        ).strip()
        return out if re.fullmatch(r"[0-9a-f]{40}", out) else None
    except (OSError, subprocess.SubprocessError):
        return None


def inspect_python_package(pkg_names: List[str], explicit_repo: Optional[Path] = None) -> Dict[str, Any]:
    """Inspect installed package version, location, direct_url commit_id, and git SHA."""
    version: Optional[str] = None
    matched_name: Optional[str] = None
    direct_commit: Optional[str] = None
    pkg_dir: Optional[Path] = None

    for name in pkg_names:
        try:
            dist = importlib_metadata.distribution(name)
            version = dist.version
            matched_name = name
            direct_url_raw = dist.read_text("direct_url.json")
            if direct_url_raw:
                direct_url = json.loads(direct_url_raw)
                vcs_info = direct_url.get("vcs_info") or {}
                direct_commit = vcs_info.get("commit_id")
                url = direct_url.get("url", "")
                if url.startswith("file://"):
                    pkg_dir = Path(url[len("file://") :])
            if pkg_dir is None:
                located = dist.locate_file("")
                if located:
                    pkg_dir = Path(str(located))
            break
        except importlib_metadata.PackageNotFoundError:
            continue

    repo_sha = get_git_sha(explicit_repo)
    dist_sha = direct_commit or get_git_sha(pkg_dir)
    provenance_conflict = False
    provenance_warning: Optional[str] = None
    if explicit_repo is not None and repo_sha and dist_sha and repo_sha.lower() != dist_sha.lower():
        provenance_conflict = True
        provenance_warning = (
            f"Explicit repo {explicit_repo} HEAD ({repo_sha[:8]}) contradicts installed package "
            f"{matched_name or pkg_names[0]} commit ({dist_sha[:8]})."
        )
    elif explicit_repo is not None and repo_sha and pkg_dir is not None:
        try:
            exp_resolved = explicit_repo.resolve()
            pkg_resolved = pkg_dir.resolve()
            if exp_resolved != pkg_resolved and exp_resolved not in pkg_resolved.parents:
                if version and re.match(r"^0\.(?:30|31|32|33)\b", version):
                    provenance_conflict = True
                    provenance_warning = (
                        f"Explicit repo {explicit_repo} ({repo_sha[:8]}) differs from installed "
                        f"{matched_name or pkg_names[0]} version {version} at {pkg_dir}."
                    )
        except OSError:
            pass

    # Prefer verified installed-package commit when it disagrees with an unrelated --*-repo path.
    sha = dist_sha if (provenance_conflict and dist_sha) else (repo_sha or dist_sha)
    result: Dict[str, Any] = {
        "package": matched_name or pkg_names[0],
        "version": version,
        "git_sha": sha,
        "git_sha_short": sha[:8] if sha else None,
        "source_path": str(explicit_repo or pkg_dir) if (explicit_repo or pkg_dir) else None,
    }
    if dist_sha and repo_sha and dist_sha.lower() != repo_sha.lower():
        result["installed_git_sha"] = dist_sha
        result["explicit_repo_git_sha"] = repo_sha
    if provenance_conflict:
        result["provenance_conflict"] = True
    if provenance_warning:
        result["provenance_warning"] = provenance_warning
    return result


def probe_npu_runtime_memory() -> List[Dict[str, Any]]:
    """Query acl.rt.get_mem_info / torch.npu.mem_get_info on visible Ascend devices."""
    results: List[Dict[str, Any]] = []
    try:
        import torch  # type: ignore
        import torch_npu  # type: ignore  # noqa: F401
    except Exception:
        return results

    try:
        count = int(torch.npu.device_count())
    except Exception:
        return results

    for idx in range(count):
        try:
            torch.npu.set_device(idx)
            free_bytes, total_bytes = torch.npu.mem_get_info(idx)
            name = None
            try:
                name = torch.npu.get_device_name(idx)
            except Exception:
                name = None
            results.append(
                {
                    "device_index": idx,
                    "device_name": name,
                    "free_bytes": int(free_bytes),
                    "total_bytes": int(total_bytes),
                    "free_gib": round(free_bytes / (1024**3), 2),
                    "total_gib": round(total_bytes / (1024**3), 2),
                }
            )
        except Exception as exc:
            results.append({"device_index": idx, "error": str(exc)})
    return results


def audit_v034_env_traps(
    env_map: Dict[str, str],
    dev_shm_kib: Optional[int] = None,
    packages: Optional[Dict[str, Dict[str, Any]]] = None,
) -> List[Dict[str, str]]:
    """Flag hazardous environment variables and container constraints known to distort v0.34.0 runs."""
    findings: List[Dict[str, str]] = []
    if "VLLM_USE_V2_MODEL_RUNNER" in env_map:
        val = env_map["VLLM_USE_V2_MODEL_RUNNER"]
        severity = "error" if val != "1" else "warning"
        findings.append(
            {
                "severity": severity,
                "var": "VLLM_USE_V2_MODEL_RUNNER",
                "value": val,
                "reason": "MRV1 was removed in v0.34.0; non-1 raises ValueError and 1 emits deprecation warning.",
            }
        )
    if env_map.get("VLLM_ASCEND_ENABLE_FLASHCOMM1", "").lower() in ("1", "true"):
        findings.append(
            {
                "severity": "error",
                "var": "VLLM_ASCEND_ENABLE_FLASHCOMM1",
                "value": env_map["VLLM_ASCEND_ENABLE_FLASHCOMM1"],
                "reason": "OR-merged with additional_config; cannot be disabled via JSON alone.",
            }
        )
    if env_map.get("TASK_QUEUE_ENABLE") == "2":
        findings.append(
            {
                "severity": "error",
                "var": "TASK_QUEUE_ENABLE",
                "value": "2",
                "reason": "ACLGraph capture fails with RuntimeError under TASK_QUEUE_ENABLE=2; use 1 or 0.",
            }
        )
    if env_map.get("VLLM_LOGGING_LEVEL", "").upper() == "DEBUG":
        findings.append(
            {
                "severity": "warning",
                "var": "VLLM_LOGGING_LEVEL",
                "value": "DEBUG",
                "reason": "Adds per-step memory_reserved() + ACLGraph data_ptr() overhead; use INFO for clean latency.",
            }
        )
    if "ASCEND_VISIBLE_DEVICES" in env_map and env_map["ASCEND_VISIBLE_DEVICES"].strip():
        findings.append(
            {
                "severity": "warning",
                "var": "ASCEND_VISIBLE_DEVICES",
                "value": env_map["ASCEND_VISIBLE_DEVICES"],
                "reason": "Container host-device rotation var can conflict with runtime selection; clear and bind deterministic ASCEND_RT_VISIBLE_DEVICES.",
            }
        )
    for retired in (
        "VLLM_TORCH_PROFILER_DIR",
        "VLLM_ASCEND_ENABLE_NZ",
        "VLLM_ASCEND_ENABLE_MLAPO",
        "VLLM_ASCEND_ENABLE_FUSED_MC2",
        "MSMONITOR_USE_DAEMON",
    ):
        if retired in env_map:
            findings.append(
                {
                    "severity": "warning",
                    "var": retired,
                    "value": env_map[retired],
                    "reason": "Removed/migrated in v0.34.0 (use --profiler-config / --additional-config).",
                }
            )
    if dev_shm_kib is not None and dev_shm_kib < MIN_RECOMMENDED_DEV_SHM_KIB:
        findings.append(
            {
                "severity": "warning",
                "var": "/dev/shm",
                "value": f"{dev_shm_kib} KiB",
                "reason": "Constrained container /dev/shm (< 1 GiB); redirect TMPDIR to /mnt/workspace/.tmp and monitor HCCL/IPC shm.",
            }
        )
    if packages:
        for pkg_key, pkg_info in packages.items():
            warn = (pkg_info or {}).get("provenance_warning")
            if warn:
                findings.append(
                    {
                        "severity": "warning",
                        "var": f"provenance:{pkg_key}",
                        "value": str((pkg_info or {}).get("git_sha_short") or ""),
                        "reason": str(warn),
                    }
                )
    return findings


def verify_sha_against_ref(
    vllm_sha: Optional[str], vllm_ascend_sha: Optional[str], expected_ref: str
) -> Dict[str, Any]:
    """Compare observed 40-char git SHAs against expected wiki/versions.json baseline pins."""
    if expected_ref not in EXPECTED_REFS:
        return {
            "expected_ref": expected_ref,
            "expected_vllm_sha": None,
            "expected_vllm_ascend_sha": None,
            "vllm_status": "unknown_expected_ref",
            "vllm_ascend_status": "unknown_expected_ref",
            "all_matched": False,
        }
    expected = EXPECTED_REFS[expected_ref]

    def _check(actual: Optional[str], target: Optional[str]) -> Tuple[str, bool]:
        if not target:
            return ("unknown_expected_ref", False)
        if not actual:
            return ("missing_sha", False)
        norm = actual.lower().strip()
        if not re.fullmatch(r"[0-9a-f]{40}", norm):
            return ("invalid_sha_format", False)
        if norm == target.lower():
            return ("match", True)
        return ("mismatch", False)

    vllm_status, vllm_ok = _check(vllm_sha, expected.get("vllm"))
    ascend_status, ascend_ok = _check(vllm_ascend_sha, expected.get("vllm-ascend"))
    return {
        "expected_ref": expected_ref,
        "expected_vllm_sha": expected.get("vllm"),
        "expected_vllm_ascend_sha": expected.get("vllm-ascend"),
        "vllm_status": vllm_status,
        "vllm_ascend_status": ascend_status,
        "all_matched": bool(vllm_ok and ascend_ok),
    }


def _read_optional(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace") if path.exists() else ""


def collect_fingerprint(
    raw_dir: Optional[Path],
    expected_ref: str = "releases/v0.34.0",
    topology_hint: str = "auto",
    vllm_repo: Optional[Path] = None,
    vllm_ascend_repo: Optional[Path] = None,
    probe_npu: bool = True,
    override_packages: Optional[Dict[str, Dict[str, Any]]] = None,
    override_npu_mem: Optional[List[Dict[str, Any]]] = None,
    override_env: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """Assemble full structured Ascend 910B3 environment fingerprint."""
    cann_raw = _read_optional(raw_dir / "cann_version.txt") if raw_dir else ""
    npu_raw = _read_optional(raw_dir / "npu_smi_info.txt") if raw_dir else ""
    lscpu_raw = _read_optional(raw_dir / "lscpu.txt") if raw_dir else ""
    meminfo_raw = _read_optional(raw_dir / "meminfo.txt") if raw_dir else ""
    dev_shm_raw = _read_optional(raw_dir / "dev_shm_df.txt") if raw_dir else ""
    df_raw = _read_optional(raw_dir / "df.txt") if raw_dir else ""

    env_map = override_env if override_env is not None else dict(os.environ)
    cann = parse_cann_version(cann_raw, ascend_toolkit_home=env_map.get("ASCEND_TOOLKIT_HOME"))
    npu_smi = parse_npu_smi_info(npu_raw)
    cpu = parse_lscpu(lscpu_raw)
    host_ram_gib = parse_meminfo_gib(meminfo_raw)
    dev_shm_kib = parse_dev_shm_kib(dev_shm_raw, df_raw)
    if dev_shm_kib is None and env_map.get("BENCH_DEV_SHM_KIB", "").isdigit():
        dev_shm_kib = int(env_map["BENCH_DEV_SHM_KIB"])
    if dev_shm_kib is None and probe_npu:
        dev_shm_kib = probe_live_dev_shm_kib()

    if override_packages is not None:
        packages = override_packages
    else:
        packages = {
            "torch": inspect_python_package(["torch"]),
            "torch_npu": inspect_python_package(["torch-npu", "torch_npu"]),
            "triton_ascend": inspect_python_package(["triton-ascend", "triton_ascend", "triton"]),
            "vllm": inspect_python_package(["vllm"], explicit_repo=vllm_repo),
            "vllm_ascend": inspect_python_package(["vllm-ascend", "vllm_ascend"], explicit_repo=vllm_ascend_repo),
            "mooncake": inspect_python_package(["mooncake-transfer-engine-npu", "mooncake-transfer-engine", "mooncake"]),
        }

    npu_mem = override_npu_mem if override_npu_mem is not None else (probe_npu_runtime_memory() if probe_npu else [])

    visible_hbm_gib = npu_mem[0].get("total_gib") if npu_mem and "total_gib" in npu_mem[0] else None
    board_hbm_mb = npu_smi["cards"][0]["hbm_total_mb"] if npu_smi["cards"] else None

    inferred_topology = topology_hint
    if inferred_topology == "auto":
        if npu_smi["card_count"] >= 8:
            inferred_topology = "8card"
        elif npu_smi["card_count"] >= 1:
            inferred_topology = "1card"
        else:
            inferred_topology = "unknown"

    sha_verification = verify_sha_against_ref(
        packages.get("vllm", {}).get("git_sha"),
        packages.get("vllm_ascend", {}).get("git_sha"),
        expected_ref,
    )

    hbm_delta_gib = (
        round((board_hbm_mb / 1024.0) - visible_hbm_gib, 2)
        if (board_hbm_mb is not None and visible_hbm_gib is not None)
        else None
    )

    return {
        "schema": "infra-lab.ascend-910b3.env-fingerprint.v1",
        "collected_at_utc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "topology": inferred_topology,
        "python": {
            "version": platform.python_version(),
            "executable": sys.executable,
        },
        "host": {
            "platform": platform.platform(),
            "cpu": cpu,
            "ram_total_gib": host_ram_gib,
            "dev_shm_kib": dev_shm_kib,
            "dev_shm_gib": round(dev_shm_kib / (1024.0 * 1024.0), 3) if dev_shm_kib is not None else None,
            "dev_shm_constrained": bool(dev_shm_kib is not None and dev_shm_kib < MIN_RECOMMENDED_DEV_SHM_KIB),
        },
        "cann": cann,
        "npu_smi": npu_smi,
        "npu_runtime_memory": npu_mem,
        "hbm_accounting": {
            "board_nominal_mb": board_hbm_mb,
            "os_visible_gib": visible_hbm_gib,
            "expected_os_visible_gib": EXPECTED_VISIBLE_HBM_GIB,
            "expected_board_nominal_mb": EXPECTED_BOARD_HBM_MB,
            "driver_reserved_delta_gib": hbm_delta_gib,
        },
        "packages": packages,
        "sha_verification": sha_verification,
        "env_trap_audit": audit_v034_env_traps(env_map, dev_shm_kib=dev_shm_kib, packages=packages),
    }


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--raw-dir", type=Path, default=None, help="Directory with raw command outputs from env_probe.sh")
    parser.add_argument("--output", type=Path, required=True, help="Output path for env_fingerprint.json")
    parser.add_argument("--expected-ref", default="releases/v0.34.0", help="Target baseline ref (releases/v0.34.0 or main)")
    parser.add_argument("--topology", choices=("auto", "1card", "8card"), default="auto")
    parser.add_argument("--vllm-repo", type=Path, default=None)
    parser.add_argument("--vllm-ascend-repo", type=Path, default=None)
    parser.add_argument("--no-npu", action="store_true", help="Skip live torch_npu probe (offline/local mode)")
    parser.add_argument("--strict-sha", action="store_true", help="Exit non-zero if git SHAs do not match --expected-ref")
    args = parser.parse_args(argv)

    fp = collect_fingerprint(
        raw_dir=args.raw_dir,
        expected_ref=args.expected_ref,
        topology_hint=args.topology,
        vllm_repo=args.vllm_repo,
        vllm_ascend_repo=args.vllm_ascend_repo,
        probe_npu=not args.no_npu,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(fp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    sha_ver = fp["sha_verification"]
    print(f"Topology       : {fp['topology']} ({fp['npu_smi']['card_count']} NPUs)")
    print(f"CANN           : {fp['cann']['version']} ({fp['cann']['innerversion']})")
    print(f"HDK / npu-smi  : {fp['npu_smi']['hdk_version']}")
    print(f"Host CPU       : {fp['host']['cpu']['vcpus']} vCPUs / {fp['host']['cpu']['numa_nodes']} NUMA / boost={fp['host']['cpu']['frequency_boost']}")
    print(f"HBM Visible    : {fp['hbm_accounting']['os_visible_gib']} GiB (nominal {fp['hbm_accounting']['board_nominal_mb']} MB)")
    print(f"vllm           : {fp['packages']['vllm']['version']} @ {fp['packages']['vllm']['git_sha_short']} [{sha_ver['vllm_status']}]")
    print(f"vllm-ascend    : {fp['packages']['vllm_ascend']['version']} @ {fp['packages']['vllm_ascend']['git_sha_short']} [{sha_ver['vllm_ascend_status']}]")
    print(f"Env traps      : {len(fp['env_trap_audit'])} finding(s)")

    if args.strict_sha and not sha_ver["all_matched"]:
        print(f"ERROR: Git SHA mismatch against expected ref '{args.expected_ref}'", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
