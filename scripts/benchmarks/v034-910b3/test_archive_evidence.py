#!/usr/bin/env python3
"""Local dry-run unit tests for collect_env.py, bench_client.py, and archive_evidence.py."""

from __future__ import annotations

import json
import sys
import tempfile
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


def _make_bench(case_id: str, c1_ttft: float, c1_tpot: float, c16_tok_s: float) -> dict:
    return {
        "schema": "infra-lab.ascend-910b3.serve-bench.v1",
        "case_id": case_id,
        "concurrencies": {
            "c=1": {"concurrency": 1, "completed": 5, "failed": 0, "mean_ttft_ms": c1_ttft, "mean_tpot_ms": c1_tpot, "output_tok_per_s": round(1000.0 / c1_tpot, 2)},
            "c=16": {"concurrency": 16, "completed": 16, "failed": 0, "mean_ttft_ms": c1_ttft * 2.1, "mean_tpot_ms": c1_tpot * 1.04, "output_tok_per_s": c16_tok_s},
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
        {"mode_label": "eager_u075", "aclnn_contiguous_slice_kernel_count": 144, "aclnn_contiguous_slice_total_us": 92310.6, "aclnn_contiguous_slice_ratio_pct": 62.22, "fia_op_total_us": 2355.6, "whole_pool_kv_slice_detected": True},
    )
    _write_json(
        r1 / "04_full_graph_kv_slice" / "full_u075" / "kv_slice_summary.json",
        {"mode_label": "full_u075", "aclnn_contiguous_slice_kernel_count": 0, "aclnn_contiguous_slice_total_us": 0.0, "aclnn_contiguous_slice_ratio_pct": 0.0, "fia_op_total_us": 2410.0, "whole_pool_kv_slice_detected": False},
    )

    # --- 8-card synthetic artifacts ---
    r8 = root / "8card"
    _write_json(r8 / "00_env" / "env_fingerprint.json", _make_env_fp("8card", 8, 192, 8, v_sha, a_sha))
    _write_json(r8 / "01_tp4_hccl_allreduce" / "rank0" / "communication.json", {"step": {"collective": {"hcom_allReduce_": {"Elapse Time(ms)": 0.52}}}})
    for tp, tpot, tps in (("tp1_info", 75.0, 204.0), ("tp2_info", 64.0, 238.0), ("tp4_info", 55.0, 275.0), ("tp8_info", 49.0, 305.0)):
        _write_json(r8 / "02_qwen3_8b_tp_scaling" / tp / "summary.json", _make_bench(tp, 120.0, tpot, tps))
    for topo, tpot, tps in (("tp4_ep4_u088", 74.0, 192.0), ("dp2_tp4_ep8_u088", 88.0, 210.0)):
        _write_json(r8 / "03_qwen3_30b_colocated" / topo / "summary.json", _make_bench(topo, 310.0, tpot, tps))
    for arm, ttft, tpot, tps in (
        ("arm_a_colocated_graph", 320.0, 76.0, 185.0),
        ("arm_b_colocated_eager", 410.0, 245.0, 58.0),
        ("arm_c_4p4d_graph_v1", 520.0, 81.0, 174.0),
        ("arm_d_4p4d_eager_v1", 720.0, 298.0, 47.0),
        ("arm_e_4p4d_graph_layerwise", 435.0, 79.5, 179.0),
    ):
        arm_dir = r8 / "04_pd_4p4d_controlled_ab" / arm
        _write_json(arm_dir / "summary.json", _make_bench(arm, ttft, tpot, tps))
        if "4p4d" in arm:
            _write_json(arm_dir / "pd_transfer_stats.json", {"transfer_samples": 20, "transfer_median_ms": 14.2, "dest_buffer_fallback_warnings": 0})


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


if __name__ == "__main__":
    unittest.main()
