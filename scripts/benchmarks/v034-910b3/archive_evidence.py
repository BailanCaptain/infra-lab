#!/usr/bin/env python3
"""Bundle, SHA-256 manifest, validate, and summarize Ascend 910B3 v0.34.0 re-benchmarking artifacts.

Features (Python 3.9+ stdlib only):
  - Walks a run directory (1-card, 8-card, or combined) and computes a deterministic
    manifest.sha256.json over every raw artifact file (sorted POSIX paths + root digest).
  - Validates required fields against the wiki/sources/ascend-910b3-measured-baseline.md schema
    and checks v0.34.0 git SHA pins from wiki/versions.json.
  - Explicitly evaluates resolution of the two v0.30.0 [I] confounders:
      1. FULL ACLGraph KV Slice (aclnnContiguous_SliceAiCore_Slice) device timeline capture
      2. Pure Graph-mode 4P4D vs Eager 4P4D controlled A/B + Mooncake V1/Layerwise timing
  - Emits validation_report.json, ready-to-ingest evidence_summary.md, and optional
    deterministic .tar.gz archive for download from CANNLab.
  - Provides --verify mode to re-hash and detect missing, extra, or tampered files.
"""

from __future__ import annotations

import argparse
import datetime
import gzip
import hashlib
import io
import json
import math
import re
import sys
import tarfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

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


def _is_sensitive_env_name(name: str) -> bool:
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
            if _is_sensitive_env_name(var_name):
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


def _find_symlinks(bundle_dir: Path) -> List[str]:
    if not bundle_dir.exists():
        return []
    bad: List[str] = []
    for path in sorted(bundle_dir.rglob("*")):
        if path.is_symlink():
            bad.append(path.relative_to(bundle_dir).as_posix())
    return bad


def sanitize_bundle_env_files(bundle_dir: Path) -> List[str]:
    """Redact any unredacted credentials in regular env_vars*.txt files inside bundle_dir."""
    if not bundle_dir.exists():
        return []
    hits: List[str] = []
    for path in sorted(bundle_dir.rglob("*")):
        if path.is_symlink() or not path.is_file():
            continue
        if not (path.name.startswith("env_vars") and path.name.endswith(".txt")):
            continue
        raw = path.read_text(encoding="utf-8", errors="replace")
        cleaned, redacted = redact_env_vars_text(raw)
        if cleaned != raw:
            path.write_text(cleaned, encoding="utf-8")
        if redacted:
            rel = path.relative_to(bundle_dir).as_posix()
            hits.extend(f"{rel}:{v}" for v in redacted)
    return hits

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

GENERATED_OUTPUT_FILES = {
    "manifest.sha256.json",
    "validation_report.json",
    "evidence_summary.md",
}

REQUIRED_ACLGRAPH_MODES = (
    "eager",
    "piecewise",
    "full",
    "full_and_piecewise_npugraph_ex_on",
    "breakable_aclgraph",
)

REQUIRED_4P4D_ARMS = (
    "arm_a_colocated_graph",
    "arm_b_colocated_eager",
    "arm_c_4p4d_graph_v1",
    "arm_d_4p4d_eager_v1",
    "arm_e_4p4d_graph_layerwise",
)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(1 << 20)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def compute_bundle_root_sha256(entries: List[Dict[str, Any]]) -> str:
    """Deterministic Merkle-like digest over sorted (path, size, sha256) manifest entries."""
    h = hashlib.sha256()
    for item in sorted(entries, key=lambda x: x["path"]):
        line = f"{item['sha256']}  {item['size_bytes']}  {item['path']}\n"
        h.update(line.encode("utf-8"))
    return h.hexdigest()


def build_manifest(
    bundle_dir: Path,
    timestamp_utc: Optional[str] = None,
) -> Dict[str, Any]:
    """Scan all raw files under bundle_dir and build deterministic manifest.sha256.json."""
    entries: List[Dict[str, Any]] = []
    for path in sorted(bundle_dir.rglob("*")):
        if path.is_symlink() or not path.is_file():
            continue
        rel = path.relative_to(bundle_dir).as_posix()
        if rel in GENERATED_OUTPUT_FILES or rel.endswith(".tar.gz"):
            continue
        stat = path.stat()
        entries.append(
            {
                "path": rel,
                "size_bytes": int(stat.st_size),
                "sha256": sha256_file(path),
            }
        )
    entries.sort(key=lambda x: x["path"])
    root_digest = compute_bundle_root_sha256(entries)
    ts = timestamp_utc or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {
        "schema": "infra-lab.ascend-910b3.sha256-manifest.v1",
        "generated_at_utc": ts,
        "file_count": len(entries),
        "total_bytes": sum(e["size_bytes"] for e in entries),
        "bundle_root_sha256": root_digest,
        "files": entries,
    }


def verify_manifest(bundle_dir: Path, manifest_path: Optional[Path] = None) -> Tuple[bool, Dict[str, Any]]:
    """Re-hash every file in manifest.sha256.json and report missing/extra/mismatched files."""
    mpath = manifest_path or (bundle_dir / "manifest.sha256.json")
    if not mpath.exists():
        return False, {"ok": False, "error": f"Manifest not found: {mpath}"}

    manifest = json.loads(mpath.read_text(encoding="utf-8"))
    expected_entries: List[Dict[str, Any]] = manifest.get("files", [])
    expected_map = {e["path"]: e for e in expected_entries}

    missing: List[str] = []
    mismatched: List[Dict[str, Any]] = []
    verified_count = 0

    for rel, entry in sorted(expected_map.items()):
        target = bundle_dir / Path(rel)
        if target.is_symlink() or not target.is_file():
            missing.append(rel)
            continue
        actual_sha = sha256_file(target)
        actual_size = int(target.stat().st_size)
        if actual_sha != entry["sha256"] or actual_size != int(entry["size_bytes"]):
            mismatched.append(
                {
                    "path": rel,
                    "expected_sha256": entry["sha256"],
                    "actual_sha256": actual_sha,
                    "expected_size_bytes": int(entry["size_bytes"]),
                    "actual_size_bytes": actual_size,
                }
            )
        else:
            verified_count += 1

    actual_paths = set()
    for p in bundle_dir.rglob("*"):
        if not p.is_file():
            continue
        rel = p.relative_to(bundle_dir).as_posix()
        if rel in GENERATED_OUTPUT_FILES or rel.endswith(".tar.gz"):
            continue
        actual_paths.add(rel)

    extra = sorted(actual_paths - set(expected_map.keys()))
    recomputed_root = compute_bundle_root_sha256(expected_entries)
    root_ok = recomputed_root == manifest.get("bundle_root_sha256")
    ok = (not missing) and (not mismatched) and (not extra) and root_ok

    return ok, {
        "ok": ok,
        "verified_files": verified_count,
        "expected_files": len(expected_entries),
        "bundle_root_sha256_ok": root_ok,
        "missing_files": missing,
        "mismatched_files": mismatched,
        "extra_files": extra,
    }


def _load_json_if_exists(path: Path) -> Optional[Dict[str, Any]]:
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def _find_suite_root(bundle_dir: Path, suite_name: str, marker_dir: str) -> Optional[Path]:
    """Locate 1-card or 8-card root whether nested under suite_name/ or directly at bundle_dir."""
    nested = bundle_dir / suite_name
    if (nested / marker_dir).exists() or (nested / "00_env").exists():
        return nested
    if (bundle_dir / marker_dir).exists():
        return bundle_dir
    return None


def _validate_env_fingerprint(
    fp: Optional[Dict[str, Any]], label: str, expected_ref: str
) -> Tuple[List[str], List[str], Dict[str, Any]]:
    errors: List[str] = []
    warnings: List[str] = []
    summary: Dict[str, Any] = {"present": fp is not None}
    if fp is None:
        errors.append(f"{label}: missing 00_env/env_fingerprint.json")
        return errors, warnings, summary

    cann_ver = (fp.get("cann") or {}).get("version")
    if not cann_ver:
        errors.append(f"{label}: env_fingerprint missing cann.version")

    npu_smi = fp.get("npu_smi") or {}
    if not npu_smi.get("hdk_version"):
        errors.append(f"{label}: env_fingerprint missing npu_smi.hdk_version")
    card_count = int(npu_smi.get("card_count") or 0)
    expected_cards = 8 if label == "8card" else 1
    if card_count < expected_cards:
        errors.append(f"{label}: expected >= {expected_cards} NPUs in npu_smi, found {card_count}")

    hbm = fp.get("hbm_accounting") or {}
    visible_gib = hbm.get("os_visible_gib")
    if visible_gib is None:
        errors.append(f"{label}: env_fingerprint missing hbm_accounting.os_visible_gib (acl.rt.get_mem_info)")
    elif not (58.0 <= float(visible_gib) <= 64.0):
        warnings.append(f"{label}: unexpected os_visible_gib={visible_gib} (910B3 baseline is 60.96 GiB)")

    cpu = (fp.get("host") or {}).get("cpu") or {}
    if not cpu.get("vcpus") or not cpu.get("numa_nodes"):
        errors.append(f"{label}: env_fingerprint missing host.cpu.vcpus or numa_nodes")

    pkgs = fp.get("packages") or {}
    for req_pkg in ("torch", "torch_npu", "triton_ascend", "vllm", "vllm_ascend"):
        pkg_obj = pkgs.get(req_pkg) or {}
        if not pkg_obj.get("version"):
            errors.append(f"{label}: env_fingerprint missing packages.{req_pkg}.version")
        if pkg_obj.get("provenance_conflict"):
            errors.append(f"{label}: {req_pkg} provenance_conflict ({pkg_obj.get('provenance_warning')})")
        elif pkg_obj.get("provenance_warning"):
            warnings.append(f"{label}: {pkg_obj['provenance_warning']}")

    if expected_ref not in EXPECTED_REFS:
        errors.append(
            f"{label}: unknown expected_ref '{expected_ref}' (must be one of {sorted(EXPECTED_REFS.keys())})"
        )
    expected_pins = EXPECTED_REFS.get(expected_ref, {})
    for pkg_key, repo_key in (("vllm", "vllm"), ("vllm_ascend", "vllm-ascend")):
        actual_sha = ((pkgs.get(pkg_key) or {}).get("git_sha") or "").strip().lower()
        target_sha = (expected_pins.get(repo_key) or "").strip().lower()
        if not actual_sha:
            errors.append(f"{label}: missing git_sha for {pkg_key}")
        elif not re.fullmatch(r"[0-9a-f]{40}", actual_sha):
            errors.append(f"{label}: {pkg_key} git_sha='{actual_sha}' must be a full 40-char lowercase hex SHA")
        elif target_sha and actual_sha != target_sha:
            errors.append(
                f"{label}: {pkg_key} git_sha={actual_sha[:8]} does not match {expected_ref} pin {target_sha[:8]}"
            )

    traps = fp.get("env_trap_audit") or []
    for trap in traps:
        if trap.get("severity") == "error":
            warnings.append(f"{label}: env trap {trap.get('var')}={trap.get('value')} ({trap.get('reason')})")

    host_info = fp.get("host") or {}
    summary.update(
        {
            "cann_version": cann_ver,
            "hdk_version": npu_smi.get("hdk_version"),
            "card_count": card_count,
            "os_visible_gib": visible_gib,
            "vcpus": cpu.get("vcpus"),
            "numa_nodes": cpu.get("numa_nodes"),
            "dev_shm_kib": host_info.get("dev_shm_kib"),
            "vllm_sha": (pkgs.get("vllm") or {}).get("git_sha_short"),
            "vllm_ascend_sha": (pkgs.get("vllm_ascend") or {}).get("git_sha_short"),
        }
    )
    return errors, warnings, summary


def _validate_bench_summary(
    path: Path, label: str, required_cs: Tuple[str, ...] = ("c=1", "c=4", "c=16")
) -> Tuple[List[str], Optional[Dict[str, Any]]]:
    errs: List[str] = []
    status_path = path.parent / "startup_status.json"
    if status_path.is_file():
        st = _load_json_if_exists(status_path)
        if st is None:
            errs.append(f"{label}: malformed startup_status.json")
        elif st.get("startup_ok") is False:
            errs.append(f"{label}: startup_status.json reports startup_ok=false (stale summary rejected)")

    data = _load_json_if_exists(path)
    if data is None:
        errs.append(f"{label}: missing {path.name}")
        return errs, None

    concs = data.get("concurrencies")
    if not isinstance(concs, dict) or not concs:
        errs.append(f"{label}: missing or empty concurrencies object")
        return errs, None

    for req_c in required_cs:
        if not isinstance(concs.get(req_c), dict):
            errs.append(f"{label}: missing concurrency {req_c}")

    for c_key, entry in sorted(concs.items()):
        if not isinstance(entry, dict):
            errs.append(f"{label}: invalid concurrency entry {c_key}")
            continue
        failed_val = entry.get("failed")
        if isinstance(failed_val, bool) or not isinstance(failed_val, int):
            errs.append(f"{label} {c_key}: missing or non-integer failed={failed_val}")
        elif failed_val != 0:
            errs.append(f"{label} {c_key}: has {failed_val} failed requests")
        completed_val = entry.get("completed")
        if isinstance(completed_val, bool) or not isinstance(completed_val, int) or completed_val <= 0:
            errs.append(f"{label} {c_key}: completed must be a positive integer (got {completed_val})")
        for metric in ("mean_ttft_ms", "mean_tpot_ms", "output_tok_per_s"):
            val = entry.get(metric)
            if (
                isinstance(val, bool)
                or not isinstance(val, (int, float))
                or not math.isfinite(float(val))
                or val <= 0
            ):
                errs.append(f"{label} {c_key}: invalid {metric}={val}")
    return errs, data


def _validate_kv_slice_summary(
    case_dir: Path, mode_name: str
) -> Tuple[List[str], Optional[Dict[str, Any]]]:
    label = f"1card/04_full_graph_kv_slice/{mode_name}"
    errs: List[str] = []
    status_path = case_dir / "startup_status.json"
    if status_path.is_file():
        st = _load_json_if_exists(status_path)
        if st is None:
            errs.append(f"{label}: malformed startup_status.json")
        elif st.get("startup_ok") is False:
            errs.append(f"{label}: startup_status.json reports startup_ok=false")

    item = _load_json_if_exists(case_dir / "kv_slice_summary.json")
    if item is None:
        errs.append(f"1card: missing 04_full_graph_kv_slice/{mode_name}/kv_slice_summary.json")
        return errs, None

    if item.get("mode_label") != mode_name:
        errs.append(f"{label}: mode_label={item.get('mode_label')} does not match {mode_name}")

    captured = item.get("captured_request")
    if not isinstance(captured, dict) or captured.get("ok") is not True:
        errs.append(f"{label}: captured_request.ok must be True")

    op_files = item.get("op_statistic_files")
    if not isinstance(op_files, list) or len(op_files) == 0:
        errs.append(f"{label}: op_statistic_files must be non-empty")

    kernel_files = item.get("kernel_details_files")
    if not isinstance(kernel_files, list) or len(kernel_files) == 0:
        errs.append(f"{label}: kernel_details_files must be non-empty")

    for row_key in ("op_statistic_row_count", "kernel_details_row_count"):
        row_cnt = item.get(row_key)
        if isinstance(row_cnt, bool) or not isinstance(row_cnt, int) or row_cnt <= 0:
            errs.append(f"{label}: {row_key} must be a positive integer (got {row_cnt})")

    prof_dir = case_dir / "torch_profiler"
    if prof_dir.exists() and isinstance(op_files, list) and isinstance(kernel_files, list):
        for rel_csv in [*op_files, *kernel_files]:
            csv_path = prof_dir / Path(str(rel_csv))
            if not csv_path.is_file() or csv_path.stat().st_size == 0:
                errs.append(f"{label}: referenced profiler CSV missing or empty ({rel_csv})")

    fia_cnt = item.get("fia_op_count")
    if isinstance(fia_cnt, bool) or not isinstance(fia_cnt, (int, float)) or fia_cnt <= 0:
        errs.append(f"{label}: fia_op_count must be > 0 (got {fia_cnt})")

    if not isinstance(item.get("whole_pool_kv_slice_detected"), bool):
        errs.append(f"{label}: missing boolean whole_pool_kv_slice_detected")
    if isinstance(item.get("aclnn_contiguous_slice_kernel_count"), bool) or not isinstance(
        item.get("aclnn_contiguous_slice_kernel_count"), int
    ):
        errs.append(f"{label}: missing integer aclnn_contiguous_slice_kernel_count")

    return errs, item


def validate_bundle(
    bundle_dir: Path,
    expected_ref: str = "releases/v0.34.0",
    suite_mode: str = "auto",
) -> Dict[str, Any]:
    """Validate 1-card and/or 8-card evidence against ascend-910b3-measured-baseline.md schema."""
    root_1c = _find_suite_root(bundle_dir, "1card", "03_aclgraph_matrix")
    root_8c = _find_suite_root(bundle_dir, "8card", "04_pd_4p4d_controlled_ab")

    check_1c = suite_mode in ("1card", "both") or (suite_mode == "auto" and root_1c is not None)
    check_8c = suite_mode in ("8card", "both") or (suite_mode == "auto" and root_8c is not None)

    errors: List[str] = []
    warnings: List[str] = []
    extracted: Dict[str, Any] = {
        "env": {},
        "1card": {},
        "8card": {},
        "confounders": {
            "full_graph_kv_slice_resolved": False,
            "pd_4p4d_graph_vs_eager_resolved": False,
        },
    }

    if expected_ref not in EXPECTED_REFS:
        errors.append(
            f"Unknown expected_ref '{expected_ref}' (must be one of {sorted(EXPECTED_REFS.keys())})"
        )

    if bundle_dir.exists():
        symlinks = _find_symlinks(bundle_dir)
        if symlinks:
            errors.append(f"security: symlinked files are forbidden inside evidence bundle: {symlinks}")
        for env_file in sorted(bundle_dir.rglob("*")):
            if env_file.is_symlink() or not env_file.is_file():
                continue
            if env_file.name.startswith("env_vars") and env_file.name.endswith(".txt"):
                _, unredacted = redact_env_vars_text(env_file.read_text(encoding="utf-8", errors="replace"))
                if unredacted:
                    rel_env = env_file.relative_to(bundle_dir).as_posix()
                    errors.append(
                        f"security: unredacted credential variable(s) {sorted(set(unredacted))} in {rel_env}"
                    )

    if not check_1c and not check_8c:
        errors.append("No 1-card or 8-card suite artifacts discovered in bundle directory")

    # --- 1-Card validation ---
    if check_1c:
        if root_1c is None:
            errors.append("1card: suite directory missing")
        else:
            e_env, w_env, s_env = _validate_env_fingerprint(
                _load_json_if_exists(root_1c / "00_env" / "env_fingerprint.json"), "1card", expected_ref
            )
            errors.extend(e_env)
            warnings.extend(w_env)
            extracted["env"]["1card"] = s_env

            # 01 AI Core microbench
            aicore_dir = root_1c / "01_aicore_ops"
            bf16_csvs = list((aicore_dir / "bf16_addrmsnorm_matmulv3").rglob("op_statistic.csv")) if aicore_dir.exists() else []
            w8a8_csvs = list((aicore_dir / "w8a8_dynamic_quant_matmul").rglob("op_statistic.csv")) if aicore_dir.exists() else []
            if not bf16_csvs:
                errors.append("1card: missing 01_aicore_ops/bf16_addrmsnorm_matmulv3/**/op_statistic.csv")
            if not w8a8_csvs:
                errors.append("1card: missing 01_aicore_ops/w8a8_dynamic_quant_matmul/**/op_statistic.csv")

            # 02 Memory cliff
            cliff_dir = root_1c / "02_mem_oom_cliff"
            cliff_results: Dict[str, Any] = {}
            for probe in ("qwen3_06b_u0.90_full_and_piecewise", "qwen3_8b_u0.85_full_and_piecewise"):
                st = _load_json_if_exists(cliff_dir / probe / "startup_status.json")
                if st is None:
                    errors.append(f"1card: missing 02_mem_oom_cliff/{probe}/startup_status.json")
                else:
                    if not isinstance(st.get("startup_ok"), bool):
                        errors.append(f"1card/02_mem_oom_cliff/{probe}: missing boolean startup_ok")
                    elif st.get("startup_ok") is False and st.get("oom_detected") is not True:
                        errors.append(
                            f"1card/02_mem_oom_cliff/{probe}: startup failed without oom_detected=true (non-OOM failure)"
                        )
                    cliff_results[probe] = st
            extracted["1card"]["oom_cliff"] = cliff_results

            # 03 ACLGraph matrix
            acl_matrix: Dict[str, Any] = {}
            for mode in REQUIRED_ACLGRAPH_MODES:
                errs, data = _validate_bench_summary(
                    root_1c / "03_aclgraph_matrix" / mode / "summary.json",
                    f"1card/03_aclgraph_matrix/{mode}",
                )
                errors.extend(errs)
                if data:
                    acl_matrix[mode] = data["concurrencies"]
            extracted["1card"]["aclgraph_matrix"] = acl_matrix

            # 04 Confounder #1: FULL graph KV slice device timeline
            e_eager_s, eager_slice = _validate_kv_slice_summary(
                root_1c / "04_full_graph_kv_slice" / "eager_u075", "eager_u075"
            )
            e_full_s, full_slice = _validate_kv_slice_summary(
                root_1c / "04_full_graph_kv_slice" / "full_u075", "full_u075"
            )
            errors.extend(e_eager_s)
            errors.extend(e_full_s)
            u085_dir = root_1c / "04_full_graph_kv_slice" / "full_and_piecewise_u085"
            e_u085_s: List[str] = []
            u085_slice: Optional[Dict[str, Any]] = None
            if u085_dir.exists():
                e_u085_s, u085_slice = _validate_kv_slice_summary(u085_dir, "full_and_piecewise_u085")
                errors.extend(e_u085_s)
            if eager_slice is not None and full_slice is not None:
                kv_ab_map: Dict[str, Any] = {"eager_u075": eager_slice, "full_u075": full_slice}
                if u085_slice is not None:
                    kv_ab_map["full_and_piecewise_u085"] = u085_slice
                extracted["1card"]["kv_slice_ab"] = kv_ab_map
                if not e_eager_s and not e_full_s and not e_u085_s:
                    extracted["confounders"]["full_graph_kv_slice_resolved"] = True

    # --- 8-Card validation ---
    if check_8c:
        if root_8c is None:
            errors.append("8card: suite directory missing")
        else:
            e_env, w_env, s_env = _validate_env_fingerprint(
                _load_json_if_exists(root_8c / "00_env" / "env_fingerprint.json"), "8card", expected_ref
            )
            errors.extend(e_env)
            warnings.extend(w_env)
            extracted["env"]["8card"] = s_env

            # 01 TP=4 HCCL AllReduce
            hccl_dir = root_8c / "01_tp4_hccl_allreduce"
            comm_jsons = list(hccl_dir.rglob("communication.json")) if hccl_dir.exists() else []
            if not comm_jsons:
                errors.append("8card: missing 01_tp4_hccl_allreduce/**/communication.json")

            # 02 Qwen3-8B TP scaling (including tp8_debug VLLM_LOGGING_LEVEL=DEBUG overhead probe)
            tp_scaling: Dict[str, Any] = {}
            for tp in ("tp1_info", "tp2_info", "tp4_info", "tp8_info", "tp8_debug"):
                errs, data = _validate_bench_summary(
                    root_8c / "02_qwen3_8b_tp_scaling" / tp / "summary.json",
                    f"8card/02_qwen3_8b_tp_scaling/{tp}",
                )
                errors.extend(errs)
                if data:
                    tp_scaling[tp] = data["concurrencies"]
            extracted["8card"]["tp_scaling"] = tp_scaling

            # 03 Qwen3-30B-A3B colocated
            moe_coloc: Dict[str, Any] = {}
            for topo, req_cs in (
                ("tp4_ep4_u088", ("c=1", "c=4", "c=16")),
                ("dp2_tp4_ep8_u088", ("c=1", "c=4", "c=16", "c=32")),
            ):
                errs, data = _validate_bench_summary(
                    root_8c / "03_qwen3_30b_colocated" / topo / "summary.json",
                    f"8card/03_qwen3_30b_colocated/{topo}",
                    required_cs=req_cs,
                )
                errors.extend(errs)
                if data:
                    moe_coloc[topo] = data["concurrencies"]
            extracted["8card"]["moe_colocated"] = moe_coloc

            # 04 Confounder #2: Controlled 4P4D Graph vs Eager A/B + Mooncake V1/Layerwise
            pd_arms: Dict[str, Any] = {}
            arms_ok = True
            for arm in REQUIRED_4P4D_ARMS:
                arm_dir = root_8c / "04_pd_4p4d_controlled_ab" / arm
                errs, data = _validate_bench_summary(arm_dir / "summary.json", f"8card/04_pd_4p4d_controlled_ab/{arm}")
                errors.extend(errs)
                if errs or data is None:
                    arms_ok = False
                    continue
                if data.get("unique_prefix") is not True:
                    errors.append(
                        f"8card/04_pd_4p4d_controlled_ab/{arm}: unique_prefix must be boolean True across all 5 controlled arms"
                    )
                    arms_ok = False
                arm_entry: Dict[str, Any] = {"concurrencies": data["concurrencies"]}
                if "4p4d" in arm:
                    tstats = _load_json_if_exists(arm_dir / "pd_transfer_stats.json")
                    if tstats is None:
                        errors.append(f"8card/04_pd_4p4d_controlled_ab/{arm}: missing pd_transfer_stats.json")
                        arms_ok = False
                    else:
                        arm_entry["pd_transfer_stats"] = tstats
                        t_samples = tstats.get("transfer_samples")
                        t_median = tstats.get("transfer_median_ms")
                        expected_kind = "layerwise" if "layerwise" in arm else "v1"
                        actual_kind = tstats.get("connector_log_kind")
                        if actual_kind != expected_kind:
                            errors.append(
                                f"8card/04_pd_4p4d_controlled_ab/{arm}: expected connector_log_kind='{expected_kind}', got '{actual_kind}'"
                            )
                            arms_ok = False
                        if (
                            isinstance(t_samples, bool)
                            or not isinstance(t_samples, int)
                            or t_samples <= 0
                            or isinstance(t_median, bool)
                            or not isinstance(t_median, (int, float))
                            or not math.isfinite(float(t_median))
                            or t_median <= 0
                        ):
                            errors.append(
                                f"8card/04_pd_4p4d_controlled_ab/{arm}: pd_transfer_stats requires transfer_samples > 0 "
                                f"and positive transfer_median_ms (got samples={t_samples}, median={t_median})"
                            )
                            arms_ok = False
                pd_arms[arm] = arm_entry
            extracted["8card"]["pd_4p4d_ab"] = pd_arms
            if arms_ok and len(pd_arms) == len(REQUIRED_4P4D_ARMS):
                extracted["confounders"]["pd_4p4d_graph_vs_eager_resolved"] = True

    return {
        "schema": "infra-lab.ascend-910b3.validation-report.v1",
        "expected_ref": expected_ref,
        "suite_mode": suite_mode,
        "passed": len(errors) == 0,
        "error_count": len(errors),
        "warning_count": len(warnings),
        "errors": errors,
        "warnings": warnings,
        "confounders": extracted["confounders"],
        "extracted": extracted,
    }


def render_evidence_summary_md(manifest: Dict[str, Any], report: Dict[str, Any]) -> str:
    """Render ready-to-ingest Markdown summary matching ascend-910b3-measured-baseline.md."""
    ex = report["extracted"]
    conf = report["confounders"]
    lines: List[str] = [
        f"# Ascend 910B3 Measured Evidence Summary ({report['expected_ref']})",
        "",
        f"- **Bundle Root SHA-256**: `{manifest['bundle_root_sha256']}` (`{manifest['file_count']}` files, `{manifest['total_bytes']}` bytes)",
        f"- **Validation Status**: `{'PASS' if report['passed'] else 'FAIL'}` ({report['error_count']} errors, {report['warning_count']} warnings)",
        f"- **Confounder #1 (`FULL` Graph KV Slice Device Timeline)**: `{'RESOLVED [M]' if conf['full_graph_kv_slice_resolved'] else 'PENDING [I]'}`",
        f"- **Confounder #2 (`4P4D` Pure Graph vs Eager Controlled A/B)**: `{'RESOLVED [M]' if conf['pd_4p4d_graph_vs_eager_resolved'] else 'PENDING [I]'}`",
        "",
        "## 1. Environment Fingerprints",
        "",
        "| Suite | CANN | HDK | NPUs | OS Visible HBM (GiB) | Host CPU / NUMA | `vllm` SHA | `vllm-ascend` SHA |",
        "|---|---|---|---:|---:|---|---|---|",
    ]
    for suite_key in ("1card", "8card"):
        env = ex["env"].get(suite_key)
        if env and env.get("present"):
            lines.append(
                f"| `{suite_key}` | `{env.get('cann_version')}` | `{env.get('hdk_version')}` | "
                f"{env.get('card_count')} | {env.get('os_visible_gib')} | "
                f"{env.get('vcpus')} vCPUs / {env.get('numa_nodes')} NUMA | "
                f"`{env.get('vllm_sha')}` | `{env.get('vllm_ascend_sha')}` |"
            )

    acl = ex.get("1card", {}).get("aclgraph_matrix") or {}
    if acl:
        first_mode_c1 = next(iter(acl.values()), {}).get("c=1") or {}
        measured_prompt_tok = first_mode_c1.get("mean_prompt_tokens") or 262
        lines.extend(
            [
                "",
                f"## 2. 1-Card ACLGraph Matrix (`Qwen3-8B`, `u=0.85`, `{measured_prompt_tok} -> 128` tok)",
                "",
                "| Mode | `c=1` TTFT / TPOT (ms) | `c=16` TTFT / TPOT (ms) | `c=16` Output Throughput (tok/s) |",
                "|---|---:|---:|---:|",
            ]
        )
        for mode, concs in acl.items():
            c1 = concs.get("c=1") or {}
            c16 = concs.get("c=16") or {}
            lines.append(
                f"| `{mode}` | {c1.get('mean_ttft_ms', '—')} / {c1.get('mean_tpot_ms', '—')} | "
                f"{c16.get('mean_ttft_ms', '—')} / {c16.get('mean_tpot_ms', '—')} | {c16.get('output_tok_per_s', '—')} |"
            )

    kv_ab = ex.get("1card", {}).get("kv_slice_ab") or {}
    if kv_ab:
        lines.extend(
            [
                "",
                "## 3. Confounder #1 Resolution: `FULL` Graph KV Slice Device Timeline",
                "",
                "| Mode | `aclnnContiguous_Slice` Count | Slice Total (µs) | Device Ratio (%) | FIA Total (µs) | Whole-Pool Slice Detected |",
                "|---|---:|---:|---:|---:|---|",
            ]
        )
        for label, item in kv_ab.items():
            lines.append(
                f"| `{label}` | {item.get('aclnn_contiguous_slice_kernel_count')} | "
                f"{item.get('aclnn_contiguous_slice_total_us')} | {item.get('aclnn_contiguous_slice_ratio_pct')}% | "
                f"{item.get('fia_op_total_us')} | `{item.get('whole_pool_kv_slice_detected')}` |"
            )

    pd_ab = ex.get("8card", {}).get("pd_4p4d_ab") or {}
    if pd_ab:
        lines.extend(
            [
                "",
                "## 4. Confounder #2 Resolution: Controlled `4P4D` Graph vs Eager & Mooncake Connector A/B",
                "",
                "| Arm | `c=1` TTFT / TPOT (ms) | `c=16` TTFT / TPOT (ms) | `c=16` Output (tok/s) | KV Transfer Median & Granularity | Fallback Warnings |",
                "|---|---:|---:|---:|---:|---:|",
            ]
        )
        for arm, item in pd_ab.items():
            c1 = (item.get("concurrencies") or {}).get("c=1") or {}
            c16 = (item.get("concurrencies") or {}).get("c=16") or {}
            ts = item.get("pd_transfer_stats") or {}
            t_med = ts.get("transfer_median_ms")
            t_unit = ts.get("transfer_unit") or ("per_layer_task_ms" if "layerwise" in arm else "per_request_ms")
            t_disp = (
                f"{t_med} ms ({'layer-task' if t_unit == 'per_layer_task_ms' else 'req'})"
                if t_med is not None
                else "—"
            )
            lines.append(
                f"| `{arm}` | {c1.get('mean_ttft_ms', '—')} / {c1.get('mean_tpot_ms', '—')} | "
                f"{c16.get('mean_ttft_ms', '—')} / {c16.get('mean_tpot_ms', '—')} | "
                f"{c16.get('output_tok_per_s', '—')} | {t_disp} | "
                f"{ts.get('dest_buffer_fallback_warnings', '—')} |"
            )

    lines.append("")
    return "\n".join(lines)


def write_deterministic_tarball(bundle_dir: Path, tarball_path: Path) -> str:
    """Create a deterministic gzipped tarball (sorted order, mtime=0, uid/gid=0) and return its SHA-256."""
    tarball_path.parent.mkdir(parents=True, exist_ok=True)
    buf = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=buf, mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w") as tar:
            for path in sorted(bundle_dir.rglob("*")):
                if path.is_symlink() or not path.is_file():
                    continue
                rel = path.relative_to(bundle_dir).as_posix()
                if rel.endswith(".tar.gz"):
                    continue
                info = tar.gettarinfo(str(path), arcname=rel)
                info.uid = 0
                info.gid = 0
                info.uname = "root"
                info.gname = "root"
                info.mtime = 0
                with path.open("rb") as f:
                    tar.addfile(info, f)
    raw = buf.getvalue()
    tarball_path.write_bytes(raw)
    return hashlib.sha256(raw).hexdigest()


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle_dir", type=Path, help="Run directory containing 1-card and/or 8-card artifacts")
    parser.add_argument("--expected-ref", default="releases/v0.34.0", help="Target ref pin (releases/v0.34.0 or main)")
    parser.add_argument("--suite", choices=("auto", "1card", "8card", "both"), default="auto")
    parser.add_argument("--verify", action="store_true", help="Verify existing manifest.sha256.json instead of creating one")
    parser.add_argument("--tarball", type=Path, default=None, help="Optional output path for deterministic .tar.gz archive")
    parser.add_argument("--deterministic-timestamp", default=None, help="Fixed UTC timestamp for reproducible builds/tests")
    args = parser.parse_args(argv)

    if args.verify:
        ok, res = verify_manifest(args.bundle_dir)
        print(json.dumps(res, indent=2, ensure_ascii=False))
        return 0 if ok else 1

    sanitize_bundle_env_files(args.bundle_dir)
    manifest = build_manifest(args.bundle_dir, timestamp_utc=args.deterministic_timestamp)
    report = validate_bundle(args.bundle_dir, expected_ref=args.expected_ref, suite_mode=args.suite)
    summary_md = render_evidence_summary_md(manifest, report)

    (args.bundle_dir / "manifest.sha256.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    (args.bundle_dir / "validation_report.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    (args.bundle_dir / "evidence_summary.md").write_text(summary_md, encoding="utf-8")

    tar_sha = None
    if args.tarball is not None:
        tar_sha = write_deterministic_tarball(args.bundle_dir, args.tarball)

    out = {
        "bundle_root_sha256": manifest["bundle_root_sha256"],
        "file_count": manifest["file_count"],
        "validation_passed": report["passed"],
        "error_count": report["error_count"],
        "confounders": report["confounders"],
        "tarball_sha256": tar_sha,
    }
    print(json.dumps(out, indent=2, ensure_ascii=False))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
