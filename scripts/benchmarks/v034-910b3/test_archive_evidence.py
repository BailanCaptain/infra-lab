#!/usr/bin/env python3
"""Local dry-run unit tests for collect_env.py, bench_client.py, and archive_evidence.py."""

from __future__ import annotations

import gzip
import http.server
import io
import json
import os
import sys
import tarfile
import tempfile
import threading
import unittest
from pathlib import Path

SUITE_DIR = Path(__file__).resolve().parent
if str(SUITE_DIR) not in sys.path:
    sys.path.insert(0, str(SUITE_DIR))

import archive_evidence as ae  # noqa: E402
import bench_client as bc  # noqa: E402
import collect_env as ce  # noqa: E402

SAMPLE_CANN_INFO = """\
package_name=Ascend-cann-toolkit
version=9.1.0
innerversion=V100R001C11SPC001B243
arch=aarch64
os=linux
path=/home/developer/Ascend/cann-9.1.0
"""

SAMPLE_LSCPU_8CARD = """\
Architecture:                         aarch64
CPU(s):                               192
Core(s) per socket:                   24
Socket(s):                            8
NUMA node(s):                         8
Vendor ID:                            0x48
Frequency boost:                      disabled
CPU max MHz:                          2400.0000
CPU min MHz:                          2400.0000
NUMA node0 CPU(s):                    0-23
NUMA node7 CPU(s):                    168-191
"""


def _make_npu_smi(card_count: int) -> str:
    header = [
        "+------------------------------------------------------------------------------------------------+",
        "| npu-smi 25.5.0                   Version: 25.5.0                                               |",
        "+---------------------------+---------------+----------------------------------------------------+",
    ]
    for i in range(card_count):
        header.append(f"| {i}     910B3               | OK            | 88.0        33                0    / 0             |")
        header.append(f"| 0                         | 0000:0{i:X}:00.0  | 0           0    / 0          3427 / 65536         |")
        header.append("+===========================+===============+====================================================+")
    return "\n".join(header) + "\n"


def _make_env_fp(topology: str, card_count: int, vcpus: int, numa: int, vllm_sha: str, ascend_sha: str) -> dict:
    return {
        "schema": "infra-lab.ascend-910b3.env-fingerprint.v1",
        "collected_at_utc": "2026-12-29T00:00:00Z",
        "topology": topology,
        "python": {"version": "3.11.4", "executable": "/mnt/workspace/venv/bin/python"},
        "host": {"platform": "Linux-aarch64", "cpu": {"vcpus": vcpus, "numa_nodes": numa}, "ram_total_gib": 1433.6},
        "cann": {"package_name": "Ascend-cann-toolkit", "version": "9.1.0", "innerversion": "V100R001C11SPC001B243"},
        "npu_smi": {"hdk_version": "25.5.0", "card_count": card_count, "cards": []},
        "hbm_accounting": {"board_nominal_mb": 65536, "os_visible_gib": 60.96, "driver_reserved_delta_gib": 3.04},
        "packages": {
            "torch": {"package": "torch", "version": "2.10.0"},
            "torch_npu": {"package": "torch-npu", "version": "2.10.0.post7"},
            "triton_ascend": {"package": "triton-ascend", "version": "3.2.0"},
            "vllm": {"package": "vllm", "version": "0.34.0", "git_sha": vllm_sha, "git_sha_short": vllm_sha[:8]},
            "vllm_ascend": {
                "package": "vllm-ascend",
                "version": "0.34.0",
                "git_sha": ascend_sha,
                "git_sha_short": ascend_sha[:8],
            },
        },
        "env_trap_audit": [],
    }


def _make_bench(
    case_id: str,
    c1_ttft: float,
    c1_tpot: float,
    c16_tok_s: float,
    unique_prefix: bool = False,
    include_c32: bool = False,
) -> dict:
    concs = {
        "c=1": {
            "concurrency": 1,
            "completed": 5,
            "failed": 0,
            "mean_ttft_ms": c1_ttft,
            "mean_tpot_ms": c1_tpot,
            "output_tok_per_s": round(1000.0 / c1_tpot, 2),
        },
        "c=4": {
            "concurrency": 4,
            "completed": 5,
            "failed": 0,
            "mean_ttft_ms": round(c1_ttft * 1.35, 2),
            "mean_tpot_ms": round(c1_tpot * 1.02, 2),
            "output_tok_per_s": round(c16_tok_s * 0.42, 2),
        },
        "c=16": {
            "concurrency": 16,
            "completed": 16,
            "failed": 0,
            "mean_ttft_ms": round(c1_ttft * 2.1, 2),
            "mean_tpot_ms": round(c1_tpot * 1.04, 2),
            "output_tok_per_s": c16_tok_s,
        },
    }
    if include_c32:
        concs["c=32"] = {
            "concurrency": 32,
            "completed": 32,
            "failed": 0,
            "mean_ttft_ms": round(c1_ttft * 3.0, 2),
            "mean_tpot_ms": round(c1_tpot * 1.15, 2),
            "output_tok_per_s": round(c16_tok_s * 1.35, 2),
        }
    return {
        "schema": "infra-lab.ascend-910b3.serve-bench.v1",
        "case_id": case_id,
        "unique_prefix": unique_prefix,
        "concurrencies": concs,
    }


def _make_kv_slice_summary(mode_label: str, slice_count: int, slice_us: float, slice_pct: float, whole_pool: bool) -> dict:
    return {
        "schema": "infra-lab.ascend-910b3.kv-slice-profile.v1",
        "mode_label": mode_label,
        "op_statistic_files": ["worker0_ascend_pt/ASCEND_PROFILER_OUTPUT/op_statistic.csv"],
        "kernel_details_files": ["worker0_ascend_pt/ASCEND_PROFILER_OUTPUT/kernel_details.csv"],
        "op_statistic_row_count": 12,
        "kernel_details_row_count": 260,
        "aclnn_contiguous_slice_kernel_count": slice_count,
        "aclnn_contiguous_slice_total_us": slice_us,
        "aclnn_contiguous_slice_ratio_pct": slice_pct,
        "fia_op_count": 108,
        "fia_op_total_us": 2355.6 if whole_pool else 2410.0,
        "whole_pool_kv_slice_detected": whole_pool,
        "captured_request": {
            "req_id": 0,
            "ok": True,
            "error": None,
            "prompt_tokens": 262,
            "completion_tokens": 4,
        },
    }


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def build_synthetic_bundle(root: Path, vllm_sha: str | None = None, ascend_sha: str | None = None) -> None:
    v_sha = vllm_sha or ae.EXPECTED_REFS["releases/v0.34.0"]["vllm"]
    a_sha = ascend_sha or ae.EXPECTED_REFS["releases/v0.34.0"]["vllm-ascend"]

    # --- 1-card synthetic artifacts ---
    r1 = root / "1card"
    _write_json(r1 / "00_env" / "env_fingerprint.json", _make_env_fp("1card", 1, 16, 2, v_sha, a_sha))
    for sub in ("bf16_addrmsnorm_matmulv3", "w8a8_dynamic_quant_matmul"):
        csv_p = r1 / "01_aicore_ops" / sub / "op_statistic.csv"
        csv_p.parent.mkdir(parents=True, exist_ok=True)
        csv_p.write_text("Device_id,OP Type,Core Type,Count,Total Time(us),Min Time(us),Avg Time(us),Max Time(us),Ratio(%)\n0,MatMulV3,AI_CORE,3,769.8,256.1,256.6,257.1,80.1\n", encoding="utf-8")

    _write_json(r1 / "02_mem_oom_cliff" / "qwen3_06b_u0.90_full_and_piecewise" / "startup_status.json", {"case_id": "qwen3_06b_u0.90", "startup_ok": False, "oom_detected": True})
    _write_json(r1 / "02_mem_oom_cliff" / "qwen3_8b_u0.85_full_and_piecewise" / "startup_status.json", {"case_id": "qwen3_8b_u0.85", "startup_ok": True, "oom_detected": False})

    for mode, tpot, tps in (
        ("eager", 96.2, 162.4),
        ("piecewise", 82.1, 188.0),
        ("full", 74.5, 208.1),
        ("full_and_piecewise_npugraph_ex_on", 73.2, 211.4),
        ("breakable_aclgraph", 77.8, 198.2),
    ):
        _write_json(r1 / "03_aclgraph_matrix" / mode / "summary.json", _make_bench(mode, 72.0, tpot, tps))

    _write_json(
        r1 / "04_full_graph_kv_slice" / "eager_u075" / "kv_slice_summary.json",
        _make_kv_slice_summary("eager_u075", 144, 92310.6, 62.22, True),
    )
    _write_json(
        r1 / "04_full_graph_kv_slice" / "full_u075" / "kv_slice_summary.json",
        _make_kv_slice_summary("full_u075", 0, 0.0, 0.0, False),
    )

    # --- 8-card synthetic artifacts ---
    r8 = root / "8card"
    _write_json(r8 / "00_env" / "env_fingerprint.json", _make_env_fp("8card", 8, 192, 8, v_sha, a_sha))
    _write_json(r8 / "01_tp4_hccl_allreduce" / "rank0" / "communication.json", {"step": {"collective": {"hcom_allReduce_": {"Elapse Time(ms)": 0.52}}}})
    for tp, tpot, tps in (
        ("tp1_info", 75.0, 204.0),
        ("tp2_info", 64.0, 238.0),
        ("tp4_info", 55.0, 275.0),
        ("tp8_info", 49.0, 305.0),
        ("tp8_debug", 54.5, 274.0),
    ):
        _write_json(r8 / "02_qwen3_8b_tp_scaling" / tp / "summary.json", _make_bench(tp, 120.0, tpot, tps))
    for topo, tpot, tps in (("tp4_ep4_u088", 74.0, 192.0), ("dp2_tp4_ep8_u088", 88.0, 210.0)):
        _write_json(
            r8 / "03_qwen3_30b_colocated" / topo / "summary.json",
            _make_bench(topo, 310.0, tpot, tps, include_c32=(topo == "dp2_tp4_ep8_u088")),
        )
    for arm, ttft, tpot, tps in (
        ("arm_a_colocated_graph", 320.0, 76.0, 185.0),
        ("arm_b_colocated_eager", 410.0, 245.0, 58.0),
        ("arm_c_4p4d_graph_v1", 520.0, 81.0, 174.0),
        ("arm_d_4p4d_eager_v1", 720.0, 298.0, 47.0),
        ("arm_e_4p4d_graph_layerwise", 435.0, 79.5, 179.0),
    ):
        arm_dir = r8 / "04_pd_4p4d_controlled_ab" / arm
        _write_json(arm_dir / "summary.json", _make_bench(arm, ttft, tpot, tps, unique_prefix=True))
        if "4p4d" in arm:
            is_lw = "layerwise" in arm
            _write_json(
                arm_dir / "pd_transfer_stats.json",
                {
                    "connector_log_kind": "layerwise" if is_lw else "v1",
                    "transfer_unit": "per_layer_task_ms" if is_lw else "per_request_ms",
                    "transfer_samples": 960 if is_lw else 20,
                    "transfer_median_ms": 0.48 if is_lw else 14.2,
                    "dest_buffer_fallback_warnings": 0,
                },
            )


class TestBenchKit(unittest.TestCase):
    def test_collect_env_parsers_and_traps(self) -> None:
        cann = ce.parse_cann_version(SAMPLE_CANN_INFO)
        self.assertEqual(cann["version"], "9.1.0")
        self.assertEqual(cann["innerversion"], "V100R001C11SPC001B243")

        smi = ce.parse_npu_smi_info(_make_npu_smi(8))
        self.assertEqual(smi["hdk_version"], "25.5.0")
        self.assertEqual(smi["card_count"], 8)
        self.assertEqual(smi["cards"][0]["hbm_total_mb"], 65536)

        cpu = ce.parse_lscpu(SAMPLE_LSCPU_8CARD)
        self.assertEqual(cpu["vcpus"], 192)
        self.assertEqual(cpu["numa_nodes"], 8)
        self.assertEqual(cpu["frequency_boost"], "disabled")

        traps = ce.audit_v034_env_traps({"VLLM_USE_V2_MODEL_RUNNER": "0", "TASK_QUEUE_ENABLE": "2", "VLLM_ASCEND_ENABLE_FLASHCOMM1": "1"})
        self.assertEqual(len(traps), 3)
        self.assertTrue(all(t["severity"] == "error" for t in traps))

        sha_ok = ce.verify_sha_against_ref("62d4bc3c7e33b1b6c906e233e6af2d3506c482ca", "4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6", "releases/v0.34.0")
        self.assertTrue(sha_ok["all_matched"])

    def test_parse_slice_profiler_dir(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            pdir = Path(tmp)
            (pdir / "op_statistic.csv").write_text(
                "Device_id,OP Type,Core Type,Count,Total Time(us),Min Time(us),Avg Time(us),Max Time(us),Ratio(%)\n"
                "0,Slice,AI_VECTOR_CORE,290,92670.74,1.84,319.55,691.48,62.463\n"
                "0,FusedInferAttentionScore,MIX_AIC,108,2355.64,19.82,21.81,24.74,1.588\n",
                encoding="utf-8",
            )
            (pdir / "kernel_details.csv").write_text(
                "Name,Duration(us),Input Shapes,Output Shapes,aiv_mte2_ratio\n"
                "aclnnContiguous_SliceAiCore_Slice,600.5,\"1678,256,1024\",\"1678,128,1024\",0.99\n",
                encoding="utf-8",
            )
            res = bc.parse_slice_profiler_dir(pdir)
            self.assertTrue(res["whole_pool_kv_slice_detected"])
            self.assertEqual(res["aclnn_contiguous_slice_kernel_count"], 1)
            self.assertAlmostEqual(res["fia_op_total_us"], 2355.64, places=2)

    def test_archive_evidence_manifest_verify_tamper_and_schema(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp) / "run_bundle"
            build_synthetic_bundle(bundle)
            tar_a = Path(tmp) / "out_a.tar.gz"
            tar_b = Path(tmp) / "out_b.tar.gz"

            rc = ae.main([str(bundle), "--suite", "both", "--deterministic-timestamp", "2026-12-29T00:00:00Z", "--tarball", str(tar_a)])
            self.assertEqual(rc, 0)

            manifest_1 = (bundle / "manifest.sha256.json").read_text(encoding="utf-8")
            report = json.loads((bundle / "validation_report.json").read_text(encoding="utf-8"))
            summary_md = (bundle / "evidence_summary.md").read_text(encoding="utf-8")

            self.assertTrue(report["passed"], report["errors"])
            self.assertTrue(report["confounders"]["full_graph_kv_slice_resolved"])
            self.assertTrue(report["confounders"]["pd_4p4d_graph_vs_eager_resolved"])
            self.assertIn("RESOLVED [M]", summary_md)

            # Re-run deterministically: manifest & tarball must be bit-for-bit identical.
            rc2 = ae.main([str(bundle), "--suite", "both", "--deterministic-timestamp", "2026-12-29T00:00:00Z", "--tarball", str(tar_b)])
            self.assertEqual(rc2, 0)
            self.assertEqual(manifest_1, (bundle / "manifest.sha256.json").read_text(encoding="utf-8"))
            self.assertEqual(ae.sha256_file(tar_a), ae.sha256_file(tar_b))

            # Verify passes cleanly.
            ok, vres = ae.verify_manifest(bundle)
            self.assertTrue(ok, vres)

            # Tamper with a single file -> verify must fail.
            target = bundle / "1card" / "03_aclgraph_matrix" / "full" / "summary.json"
            target.write_text(target.read_text(encoding="utf-8") + " ", encoding="utf-8")
            ok_tamper, vres_tamper = ae.verify_manifest(bundle)
            self.assertFalse(ok_tamper)
            self.assertEqual(len(vres_tamper["mismatched_files"]), 1)

    def test_archive_evidence_rejects_wrong_sha_and_missing_fields(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp) / "bad_bundle"
            build_synthetic_bundle(bundle, vllm_sha="ced6857afa0ea7b2e3f0846a62e1394e90f15607")
            (bundle / "1card" / "04_full_graph_kv_slice" / "full_u075" / "kv_slice_summary.json").unlink()

            report = ae.validate_bundle(bundle, expected_ref="releases/v0.34.0", suite_mode="both")
            self.assertFalse(report["passed"])
            self.assertFalse(report["confounders"]["full_graph_kv_slice_resolved"])
            self.assertTrue(any("does not match releases/v0.34.0" in e for e in report["errors"]))
            self.assertTrue(any("full_u075/kv_slice_summary.json" in e for e in report["errors"]))

    def test_strict_expected_refs_and_40char_sha_guards(self) -> None:
        v_valid = ae.EXPECTED_REFS["releases/v0.34.0"]["vllm"]
        a_valid = ae.EXPECTED_REFS["releases/v0.34.0"]["vllm-ascend"]

        # Unknown ref must NOT return all_matched=True (P3-01).
        unknown = ce.verify_sha_against_ref(v_valid, a_valid, "v0.34.0")
        self.assertFalse(unknown["all_matched"])
        self.assertEqual(unknown["vllm_status"], "unknown_expected_ref")

        # Fabricated 40-char SHA sharing 8-char prefix must fail.
        spoof_40 = v_valid[:8] + ("0" * 32)
        self.assertFalse(ce.verify_sha_against_ref(spoof_40, a_valid, "releases/v0.34.0")["all_matched"])
        # Short prefix SHA must fail strict 40-char check.
        self.assertFalse(ce.verify_sha_against_ref(v_valid[:8], a_valid, "releases/v0.34.0")["all_matched"])

        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp) / "ref_bundle"
            build_synthetic_bundle(bundle, vllm_sha=v_valid[:8])
            rep_short = ae.validate_bundle(bundle, expected_ref="releases/v0.34.0", suite_mode="both")
            self.assertFalse(rep_short["passed"])
            self.assertTrue(any("full 40-char lowercase hex SHA" in e for e in rep_short["errors"]))

            build_synthetic_bundle(bundle)
            rep_unknown = ae.validate_bundle(bundle, expected_ref="bogus/ref", suite_mode="both")
            self.assertFalse(rep_unknown["passed"])
            self.assertTrue(any("Unknown expected_ref" in e for e in rep_unknown["errors"]))

    def test_cann_toolkit_home_priority_and_cannlab_shm_device_traps(self) -> None:
        multi_cann = (
            "ACTIVE_ASCEND_TOOLKIT_HOME=/home/developer/Ascend/cann-9.3.0\n"
            "=== /home/developer/Ascend/cann-9.1.0/aarch64-linux/ascend_toolkit_install.info ===\n"
            "package_name=Ascend-cann-toolkit\nversion=9.1.0\ninnerversion=V100R001C11\n"
            "path=/home/developer/Ascend/cann-9.1.0\n"
            "=== /home/developer/Ascend/cann-9.3.0/aarch64-linux/ascend_toolkit_install.info ===\n"
            "package_name=Ascend-cann-toolkit\nversion=9.3.0\ninnerversion=V100R001C20\n"
            "path=/home/developer/Ascend/cann-9.3.0\n"
        )
        parsed_93 = ce.parse_cann_version(multi_cann)
        self.assertEqual(parsed_93["version"], "9.3.0")
        # Explicit $ASCEND_TOOLKIT_HOME override takes precedence over version ordering.
        parsed_91 = ce.parse_cann_version(multi_cann, ascend_toolkit_home="/home/developer/Ascend/cann-9.1.0")
        self.assertEqual(parsed_91["version"], "9.1.0")

        df_shm_64m = (
            "Filesystem     1024-blocks  Used Available Capacity Mounted on\n"
            "shm                  65536     4     65532       1% /dev/shm\n"
        )
        shm_kib = ce.parse_dev_shm_kib(df_shm_64m)
        self.assertEqual(shm_kib, 65536)
        traps = ce.audit_v034_env_traps(
            {"ASCEND_VISIBLE_DEVICES": "2,3,4,5,6,7,0,1", "VLLM_TORCH_PROFILER_DIR": "/tmp/p"},
            dev_shm_kib=shm_kib,
            packages={"vllm": {"git_sha_short": "62d4bc3c", "provenance_warning": "repo/dist mismatch"}},
        )
        trap_vars = {t["var"] for t in traps}
        self.assertIn("/dev/shm", trap_vars)
        self.assertIn("ASCEND_VISIBLE_DEVICES", trap_vars)
        self.assertIn("VLLM_TORCH_PROFILER_DIR", trap_vars)
        self.assertIn("provenance:vllm", trap_vars)

    def test_confounder_negative_guards_and_shape_volume_filter(self) -> None:
        # P3-04: Small tensor slice with anomalous >= 100 us duration must NOT trigger whole_pool_kv_slice_detected.
        with tempfile.TemporaryDirectory() as tmp:
            pdir = Path(tmp) / "small_slice_prof"
            pdir.mkdir(parents=True)
            (pdir / "op_statistic.csv").write_text(
                "Device_id,OP Type,Core Type,Count,Total Time(us),Ratio(%)\n"
                "0,Slice,AI_VECTOR_CORE,2,250.0,10.0\n"
                "0,FusedInferAttentionScore,MIX_AIC,48,2250.0,90.0\n",
                encoding="utf-8",
            )
            (pdir / "kernel_details.csv").write_text(
                "Name,Duration(us),Input Shapes,Output Shapes,aiv_mte2_ratio\n"
                "aclnnContiguous_SliceAiCore_Slice,250.0,\"16,8;2;2\",\"8,8\",0.12\n",
                encoding="utf-8",
            )
            small_res = bc.parse_slice_profiler_dir(pdir)
            self.assertEqual(small_res["aclnn_contiguous_slice_kernel_count"], 1)
            self.assertFalse(small_res["whole_pool_kv_slice_detected"])

        # P1-03 Confounder #1: empty profiler files, captured_request.ok=False, or fia_op_count=0 must fail.
        for mutate_fn in (
            lambda d: d.update({"op_statistic_files": [], "kernel_details_files": []}),
            lambda d: d.update({"captured_request": {"ok": False, "error": "HTTP 404 /start_profile"}}),
            lambda d: d.update({"fia_op_count": 0}),
        ):
            with tempfile.TemporaryDirectory() as tmp:
                bundle = Path(tmp) / "c1_bad"
                build_synthetic_bundle(bundle)
                p = bundle / "1card" / "04_full_graph_kv_slice" / "full_u075" / "kv_slice_summary.json"
                payload = json.loads(p.read_text(encoding="utf-8"))
                mutate_fn(payload)
                _write_json(p, payload)
                rep = ae.validate_bundle(bundle, suite_mode="both")
                self.assertFalse(rep["passed"])
                self.assertFalse(rep["confounders"]["full_graph_kv_slice_resolved"])

        # P1-03 Confounder #2: 0 transfer samples or null transfer_median_ms on Arm E must fail.
        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp) / "c2_bad"
            build_synthetic_bundle(bundle)
            _write_json(
                bundle / "8card" / "04_pd_4p4d_controlled_ab" / "arm_e_4p4d_graph_layerwise" / "pd_transfer_stats.json",
                {"transfer_samples": 0, "transfer_median_ms": None, "dest_buffer_fallback_warnings": 0},
            )
            rep = ae.validate_bundle(bundle, suite_mode="both")
            self.assertFalse(rep["passed"])
            self.assertFalse(rep["confounders"]["pd_4p4d_graph_vs_eager_resolved"])

        # P1-03 Arm E MooncakeLayerwiseConnector log parser & connector mismatch rejection.
        lw_stats = bc.parse_pd_transfer_logs(
            "",
            "DEBUG 12-29 12:00:01 [mooncake_layerwise_connector.py:570] "
            "Layer0 KV cache transfer task 128KB to remote_session_id [127.0.0.1:30100] took 0.420 ms.\n"
            "DEBUG 12-29 12:00:01 [mooncake_layerwise_connector.py:570] "
            "Layer47 KV cache transfer task 128KB to remote_session_id [127.0.0.1:30100] took 0.580 ms.\n",
            expected_connector="MooncakeLayerwiseConnector",
        )
        self.assertEqual(lw_stats["connector_log_kind"], "layerwise")
        self.assertEqual(lw_stats["transfer_unit"], "per_layer_task_ms")
        self.assertEqual(lw_stats["transfer_samples"], 2)
        self.assertAlmostEqual(lw_stats["transfer_median_ms"], 0.5, places=3)

        # V1 logs fed to expected MooncakeLayerwiseConnector must yield 0 samples.
        wrong_conn = bc.parse_pd_transfer_logs(
            "KV cache transfer for request cmpl-1 took 14.2 ms\n",
            "",
            expected_connector="MooncakeLayerwiseConnector",
        )
        self.assertEqual(wrong_conn["transfer_samples"], 0)
        self.assertEqual(wrong_conn["connector_log_kind"], "none")

        # Arm E with connector_log_kind='v1' must be rejected during archival.
        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp) / "c2_wrong_kind"
            build_synthetic_bundle(bundle)
            _write_json(
                bundle / "8card" / "04_pd_4p4d_controlled_ab" / "arm_e_4p4d_graph_layerwise" / "pd_transfer_stats.json",
                {"connector_log_kind": "v1", "transfer_samples": 10, "transfer_median_ms": 15.0},
            )
            rep_wk = ae.validate_bundle(bundle, suite_mode="both")
            self.assertFalse(rep_wk["passed"])
            self.assertFalse(rep_wk["confounders"]["pd_4p4d_graph_vs_eager_resolved"])

    def test_stale_summary_c4_failure_tp8_debug_unique_prefix_and_secret_redaction(self) -> None:
        # P2-06: startup_ok=false rejects stale summary.json; intermediate c=4 failure rejects bundle.
        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp) / "stale_bundle"
            build_synthetic_bundle(bundle)
            _write_json(
                bundle / "1card" / "03_aclgraph_matrix" / "full" / "startup_status.json",
                {"case_id": "qwen3_8b_full", "startup_ok": False, "oom_detected": True},
            )
            rep_stale = ae.validate_bundle(bundle, suite_mode="both")
            self.assertFalse(rep_stale["passed"])
            self.assertTrue(any("startup_ok=false" in e for e in rep_stale["errors"]))

        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp) / "c4_fail_bundle"
            build_synthetic_bundle(bundle)
            s_path = bundle / "8card" / "02_qwen3_8b_tp_scaling" / "tp8_debug" / "summary.json"
            s_data = json.loads(s_path.read_text(encoding="utf-8"))
            s_data["concurrencies"]["c=4"]["failed"] = 2
            _write_json(s_path, s_data)
            rep_c4 = ae.validate_bundle(bundle, suite_mode="both")
            self.assertFalse(rep_c4["passed"])
            self.assertTrue(any("tp8_debug c=4: has 2 failed requests" in e for e in rep_c4["errors"]))

        # P3-03: inconsistent unique_prefix across 4P4D controlled arms must fail.
        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp) / "prefix_mismatch"
            build_synthetic_bundle(bundle)
            a_path = bundle / "8card" / "04_pd_4p4d_controlled_ab" / "arm_a_colocated_graph" / "summary.json"
            a_data = json.loads(a_path.read_text(encoding="utf-8"))
            a_data["unique_prefix"] = False
            _write_json(a_path, a_data)
            rep_up = ae.validate_bundle(bundle, suite_mode="both")
            self.assertFalse(rep_up["passed"])
            self.assertFalse(rep_up["confounders"]["pd_4p4d_graph_vs_eager_resolved"])

        # P2-04: unredacted credentials fail direct validate_bundle and are scrubbed before tarball creation in main().
        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp) / "secret_bundle"
            build_synthetic_bundle(bundle)
            env_file = bundle / "1card" / "00_env" / "raw_env" / "env_vars.txt"
            env_file.parent.mkdir(parents=True, exist_ok=True)
            env_file.write_text(
                "ASCEND_RT_VISIBLE_DEVICES=0\n"
                "VLLM_API_KEY=sk-live-top-secret-12345\n"
                "RAY_REDIS_PASSWORD=super-secret-redis-pw\n"
                "RAY_ADDRESS=redis://:embedded-url-pass@10.0.0.1:6379\n"
                "VLLM_HEADERS=Authorization: Bearer sk-bearer-tok-999\n"
                "VLLM_MAX_TOKENS=4096\n"
                "TOKENIZERS_PARALLELISM=false\n",
                encoding="utf-8",
            )
            direct_rep = ae.validate_bundle(bundle, suite_mode="both")
            self.assertFalse(direct_rep["passed"])
            self.assertTrue(any("unredacted credential" in e for e in direct_rep["errors"]))

            tar_out = Path(tmp) / "clean.tar.gz"
            rc = ae.main([str(bundle), "--suite", "both", "--tarball", str(tar_out)])
            self.assertEqual(rc, 0)
            # Re-running validate_bundle on already-redacted Bearer & URL userinfo must pass idempotently!
            second_rep = ae.validate_bundle(bundle, suite_mode="both")
            self.assertTrue(second_rep["passed"], second_rep["errors"])
            scrubbed = env_file.read_text(encoding="utf-8")
            self.assertIn("VLLM_API_KEY=<REDACTED>", scrubbed)
            self.assertIn("RAY_REDIS_PASSWORD=<REDACTED>", scrubbed)
            self.assertIn("RAY_ADDRESS=redis://:<REDACTED>@10.0.0.1:6379", scrubbed)
            self.assertIn("Bearer <REDACTED>", scrubbed)
            self.assertIn("VLLM_MAX_TOKENS=4096", scrubbed)
            self.assertIn("TOKENIZERS_PARALLELISM=false", scrubbed)
            with gzip.open(tar_out, "rb") as gz, tarfile.open(fileobj=io.BytesIO(gz.read()), mode="r:") as tf:
                archived_env = tf.extractfile("1card/00_env/raw_env/env_vars.txt").read().decode("utf-8")  # type: ignore[union-attr]
            self.assertNotIn("sk-live-top-secret-12345", archived_env)
            self.assertNotIn("super-secret-redis-pw", archived_env)
            self.assertNotIn("embedded-url-pass", archived_env)
            self.assertNotIn("sk-bearer-tok-999", archived_env)

    def test_bench_client_sse_error_truncation_done_and_proxy_bypass(self) -> None:
        class _MockSseHandler(http.server.BaseHTTPRequestHandler):
            mode = "ok"

            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                return

            def do_POST(self) -> None:  # noqa: N802
                _ = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                if self.mode == "ok":
                    for tok in ("A", "B", "C", "D"):
                        self.wfile.write(f'data: {{"choices":[{{"text":"{tok}"}}]}}\n\n'.encode("utf-8"))
                    self.wfile.write(b'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":4}}\n\n')
                    self.wfile.write(b"data: [DONE]\n\n")
                elif self.mode == "mid_error":
                    self.wfile.write(b'data: {"choices":[{"text":"A"}]}\n\n')
                    self.wfile.write(b'data: {"error":{"message":"backend EngineCore crashed"}}\n\n')
                    self.wfile.write(b"data: [DONE]\n\n")
                elif self.mode == "no_done":
                    for tok in ("A", "B", "C", "D"):
                        self.wfile.write(f'data: {{"choices":[{{"text":"{tok}"}}]}}\n\n'.encode("utf-8"))
                elif self.mode == "truncated":
                    self.wfile.write(b'data: {"choices":[{"text":"A"}]}\n\n')
                    self.wfile.write(b'data: {"choices":[{"text":"B"}],"usage":{"prompt_tokens":12,"completion_tokens":2}}\n\n')
                    self.wfile.write(b"data: [DONE]\n\n")
                elif self.mode == "usage_only_no_content":
                    self.wfile.write(b'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":4}}\n\n')
                    self.wfile.write(b"data: [DONE]\n\n")

        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _MockSseHandler)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        old_http_proxy = os.environ.get("HTTP_PROXY")
        os.environ["HTTP_PROXY"] = "http://127.0.0.1:1"
        try:
            url = f"http://127.0.0.1:{port}/v1/completions"
            _MockSseHandler.mode = "ok"
            r_ok = bc._send_single_streaming_request(url, "Qwen3-8B", "hi", 4, 1, "completions", 5.0)
            self.assertTrue(r_ok["ok"], r_ok)

            _MockSseHandler.mode = "mid_error"
            r_err = bc._send_single_streaming_request(url, "Qwen3-8B", "hi", 4, 2, "completions", 5.0)
            self.assertFalse(r_err["ok"])
            self.assertIn("backend EngineCore crashed", r_err["error"] or "")

            _MockSseHandler.mode = "no_done"
            r_nodone = bc._send_single_streaming_request(url, "Qwen3-8B", "hi", 4, 3, "completions", 5.0)
            self.assertFalse(r_nodone["ok"])
            self.assertIn("[DONE]", r_nodone["error"] or "")

            _MockSseHandler.mode = "truncated"
            r_trunc = bc._send_single_streaming_request(url, "Qwen3-8B", "hi", 4, 4, "completions", 5.0)
            self.assertFalse(r_trunc["ok"])
            self.assertIn("Truncated completion", r_trunc["error"] or "")

            _MockSseHandler.mode = "usage_only_no_content"
            r_nocontent = bc._send_single_streaming_request(url, "Qwen3-8B", "hi", 4, 5, "completions", 5.0)
            self.assertFalse(r_nocontent["ok"])
            self.assertIn("without any observed token content", r_nocontent["error"] or "")
        finally:
            if old_http_proxy is None:
                os.environ.pop("HTTP_PROXY", None)
            else:
                os.environ["HTTP_PROXY"] = old_http_proxy
            srv.shutdown()
            srv.server_close()

    def test_targeted_kv_transfer_logging_hook_survives_apply_ascend_log_level(self) -> None:
        import subprocess

        sh_path = Path(__file__).resolve().parent / "run_8card_suite.sh"
        sh_text = sh_path.read_text(encoding="utf-8")
        json_block = sh_text.split("<<'JSONEOF'\n", 1)[1].split("\nJSONEOF", 1)[0]
        sc_block = sh_text.split("<<'PYEOF'\n", 1)[1].split("\nPYEOF", 1)[0]

        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            hook_dir = td / "py_hooks"
            pkg_dir = td / "fake_pkgs"
            mlc_dir = pkg_dir / "vllm_ascend" / "distributed" / "kv_transfer" / "kv_p2p"
            hook_dir.mkdir(parents=True)
            mlc_dir.mkdir(parents=True)

            for p in (
                pkg_dir / "vllm_ascend",
                pkg_dir / "vllm_ascend" / "distributed",
                pkg_dir / "vllm_ascend" / "distributed" / "kv_transfer",
                mlc_dir,
            ):
                (p / "__init__.py").write_text("", encoding="utf-8")

            (pkg_dir / "vllm_ascend" / "logger.py").write_text(
                "import logging\n"
                "def apply_ascend_log_level(level='INFO', debug_modules=None, module_levels=None):\n"
                "    lvl = getattr(logging, level.upper(), logging.INFO)\n"
                "    logging.root.setLevel(lvl)\n"
                "    root_lg = logging.getLogger('vllm_ascend')\n"
                "    root_lg.setLevel(lvl)\n"
                "    vllm_lg = logging.getLogger('vllm')\n"
                "    vllm_lg.setLevel(lvl)\n"
                "    for name in list(logging.Logger.manager.loggerDict):\n"
                "        if name.startswith('vllm_ascend.') or name.startswith('vllm.'):\n"
                "            logging.getLogger(name).setLevel(lvl)\n"
                "    overrides = {m: 'DEBUG' for m in (debug_modules or ())}\n"
                "    for k, v in (module_levels or {}).items():\n"
                "        overrides[k] = v\n"
                "    for prefix, lv_name in overrides.items():\n"
                "        lv = getattr(logging, str(lv_name).upper(), logging.INFO)\n"
                "        logging.getLogger(prefix).setLevel(lv)\n"
                "        for name in list(logging.Logger.manager.loggerDict):\n"
                "            if name.startswith(prefix + '.'):\n"
                "                logging.getLogger(name).setLevel(lv)\n",
                encoding="utf-8",
            )
            (mlc_dir / "mooncake_layerwise_connector.py").write_text(
                "import logging\n"
                "logger = logging.getLogger('vllm')\n",
                encoding="utf-8",
            )
            (td / "kv_transfer_logging.json").write_text(json_block + "\n", encoding="utf-8")
            (hook_dir / "sitecustomize.py").write_text(sc_block + "\n", encoding="utf-8")
            driver = td / "driver.py"
            driver.write_text(
                "import json, logging, logging.config, os\n"
                "with open(os.environ['VLLM_LOGGING_CONFIG_PATH'], encoding='utf-8') as f:\n"
                "    logging.config.dictConfig(json.load(f))\n"
                "from vllm_ascend.logger import apply_ascend_log_level\n"
                "import vllm_ascend.distributed.kv_transfer.kv_p2p.mooncake_layerwise_connector as mlc\n"
                "apply_ascend_log_level('INFO', [], {})\n"
                "apply_ascend_log_level('INFO', [], {})\n"
                "mlc.logger.debug('Layer%d KV cache transfer task %dKB to remote_session_id [%s] took %.3f ms.', 7, 256, '127.0.0.1:15277', 0.412)\n"
                "logging.getLogger('vllm_ascend.worker').debug('SHOULD_NOT_LEAK_WORKER_DEBUG')\n",
                encoding="utf-8",
            )
            env = dict(os.environ)
            env["VLLM_LOGGING_CONFIG_PATH"] = str(td / "kv_transfer_logging.json")
            env["PYTHONPATH"] = os.pathsep.join([str(hook_dir), str(pkg_dir)])
            proc = subprocess.run(
                [sys.executable, str(driver)],
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            combined = (proc.stdout or "") + "\n" + (proc.stderr or "")
            self.assertEqual(proc.returncode, 0, combined)
            self.assertIn(
                "Layer7 KV cache transfer task 256KB to remote_session_id [127.0.0.1:15277] took 0.412 ms.",
                combined,
            )
            self.assertNotIn("SHOULD_NOT_LEAK_WORKER_DEBUG", combined)

    def test_pd_4p4d_arms_filter_rejects_typos_and_trims_whitespace(self) -> None:
        import shutil
        import subprocess

        candidates = [
            r"C:\Program Files\Git\bin\bash.exe",
            r"C:\Program Files\Git\usr\bin\bash.exe",
            shutil.which("bash"),
        ]
        bash_bin = None
        for cand in candidates:
            if not cand or not Path(cand).exists():
                continue
            if os.name == "nt" and "system32" in str(cand).lower():
                continue
            probe = subprocess.run(
                [cand, "-c", "echo ok"],
                capture_output=True,
                encoding="utf-8",
                errors="replace",
                check=False,
            )
            if probe.returncode == 0 and "ok" in (probe.stdout or ""):
                bash_bin = cand
                break
        if not bash_bin:
            self.skipTest("POSIX bash not available")
        sh_path = Path(__file__).resolve().parent / "run_8card_suite.sh"
        sh_arg = sh_path.as_posix()

        with tempfile.TemporaryDirectory() as tmp:
            base_cmd = [
                bash_bin,
                sh_arg,
                "--dry-run",
                "--cases",
                "04_pd_4p4d_controlled_ab",
                "--output-dir",
                (Path(tmp) / "out").as_posix(),
            ]

            bad_env = dict(os.environ, PD_4P4D_ARMS="arm_e_typo")
            bad = subprocess.run(
                base_cmd,
                env=bad_env,
                capture_output=True,
                encoding="utf-8",
                errors="replace",
                check=False,
            )
            self.assertNotEqual(bad.returncode, 0)
            self.assertIn("Unknown PD_4P4D_ARMS entry 'arm_e_typo'", bad.stderr or "")

            spaced_env = dict(
                os.environ,
                PD_4P4D_ARMS=" arm_c_4p4d_graph_v1 , arm_e_4p4d_graph_layerwise ",
            )
            ok = subprocess.run(
                base_cmd,
                env=spaced_env,
                capture_output=True,
                encoding="utf-8",
                errors="replace",
                check=False,
            )
            out = (ok.stdout or "") + "\n" + (ok.stderr or "")
            self.assertEqual(ok.returncode, 0, out)
            self.assertIn("arm_c_4p4d_graph_v1", out)
            self.assertIn("arm_e_4p4d_graph_layerwise", out)
            self.assertNotIn("--case-id arm_a_colocated_graph", out)


if __name__ == "__main__":
    unittest.main()
