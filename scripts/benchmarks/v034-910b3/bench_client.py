#!/usr/bin/env python3
"""Deterministic HTTP benchmark client, profiler driver, and microbenchmark harness for Ascend 910B3 v0.34.0.

Subcommands:
  serve-bench       Run deterministic streaming /v1/completions (or /v1/chat/completions)
                    load tests at c=1,4,16,... and emit requests.jsonl + summary.json.
  profile-server    Trigger /start_profile -> decode steps -> /stop_profile on a live vLLM
                    server and summarize aclnnContiguous_SliceAiCore_Slice vs FIA kernels.
  micro-aicore      Run 1-card BF16 & W8A8 M=2048,K=4096,N=4096 AI Core microbenchmark with
                    torch_npu.profiler (PipeUtilization).
  micro-tp4-hccl    Run 4-card TP=4 MatMulV3 -> hcom_allReduce_ -> AddRmsNorm microbenchmark
                    under torchrun --nproc_per_node=4 with torch_npu.profiler.
  parse-slice-csv   Offline parser for Ascend profiler op_statistic.csv / kernel_details.csv
                    emitting kv_slice_summary.json (testable locally without NPU).
"""

from __future__ import annotations

import argparse
import concurrent.futures
import csv
import ipaddress
import json
import math
import re
import statistics
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

MIN_WHOLE_POOL_SLICE_ELEMENTS = 65536
_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _should_bypass_proxy(url: str) -> bool:
    """Bypass ambient HTTP_PROXY/HTTPS_PROXY for loopback and RFC1918 local benchmark endpoints."""
    host = (urllib.parse.urlparse(url).hostname or "").strip().lower()
    if not host or host in ("localhost", "127.0.0.1", "::1", "0.0.0.0"):
        return True
    try:
        ip = ipaddress.ip_address(host)
        return bool(ip.is_loopback or ip.is_private or ip.is_link_local)
    except ValueError:
        return False


def _urlopen(req: urllib.request.Request, timeout_s: float) -> Any:
    if _should_bypass_proxy(req.full_url):
        return _NO_PROXY_OPENER.open(req, timeout=timeout_s)
    return urllib.request.urlopen(req, timeout=timeout_s)

# Deterministic ~262-token synthetic prompt matching the v0.30.0 8-card benchmark input distribution.
# Repeated structured sentences avoid tokenizer edge cases while hitting ~262 tokens on Qwen3.
DEFAULT_PROMPT_UNIT = (
    "Explain how Ascend 910B3 paged KV cache blocks interact with ACLGraph capture and replay "
    "during steady-state autoregressive decoding in vLLM-Ascend. "
)


def build_deterministic_prompt(target_tokens: int) -> str:
    """Build a deterministic prompt of approximately target_tokens words/tokens (~262 default)."""
    # ~24 tokens per unit on Qwen3 tokenizer; 11 repeats ≈ 262 tokens.
    repeats = max(1, round(target_tokens / 24.0))
    return (DEFAULT_PROMPT_UNIT * repeats).strip()


def _percentile(values: List[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    k = (len(ordered) - 1) * (pct / 100.0)
    lo = int(k)
    hi = min(lo + 1, len(ordered) - 1)
    frac = k - lo
    return ordered[lo] * (1.0 - frac) + ordered[hi] * frac


def _send_single_streaming_request(
    url: str,
    model: str,
    prompt: str,
    max_tokens: int,
    req_id: int,
    endpoint_mode: str,
    timeout_s: float,
) -> Dict[str, Any]:
    """Issue a single SSE streaming completion request and measure exact TTFT/TPOT/ITL."""
    if endpoint_mode == "chat":
        payload = {
            "model": model,
            "messages": [{"role": "user", "content": prompt}],
            "max_tokens": max_tokens,
            "min_tokens": max_tokens,
            "temperature": 0.0,
            "ignore_eos": True,
            "stream": True,
            "stream_options": {"include_usage": True},
        }
    else:
        payload = {
            "model": model,
            "prompt": prompt,
            "max_tokens": max_tokens,
            "min_tokens": max_tokens,
            "temperature": 0.0,
            "ignore_eos": True,
            "stream": True,
            "stream_options": {"include_usage": True},
        }

    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json", "Accept": "text/event-stream"},
        method="POST",
    )

    t0 = time.perf_counter()
    first_token_ts: Optional[float] = None
    last_token_ts: Optional[float] = None
    itl_ms: List[float] = []
    chunks = 0
    prompt_tokens = 0
    usage_completion_tokens: Optional[int] = None
    sample_text_parts: List[str] = []
    error_msg: Optional[str] = None
    saw_done = False

    try:
        with _urlopen(req, timeout_s=timeout_s) as resp:
            for raw_line in resp:
                line = raw_line.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                if line.startswith("data:"):
                    body = line[len("data:") :].strip()
                elif line.startswith("{"):
                    body = line
                else:
                    continue
                if body == "[DONE]":
                    saw_done = True
                    break
                obj = json.loads(body)
                err_obj = obj.get("error")
                if err_obj is not None and err_obj != "" and err_obj is not False:
                    if isinstance(err_obj, dict):
                        error_msg = str(err_obj.get("message") or json.dumps(err_obj, ensure_ascii=False))
                    else:
                        error_msg = str(err_obj)
                    break
                usage = obj.get("usage")
                if isinstance(usage, dict):
                    if usage.get("prompt_tokens") is not None:
                        prompt_tokens = int(usage["prompt_tokens"])
                    if usage.get("completion_tokens") is not None:
                        usage_completion_tokens = int(usage["completion_tokens"])
                choices = obj.get("choices") or []
                if choices:
                    c0 = choices[0]
                    finish_reason = c0.get("finish_reason")
                    if finish_reason in ("error", "abort"):
                        error_msg = f"SSE stream aborted with finish_reason={finish_reason}"
                        break
                    piece = (c0.get("delta") or {}).get("content") if endpoint_mode == "chat" else c0.get("text")
                    if piece:
                        now = time.perf_counter()
                        if first_token_ts is None:
                            first_token_ts = now
                        else:
                            itl_ms.append((now - last_token_ts) * 1000.0)  # type: ignore[operator]
                        last_token_ts = now
                        chunks += 1
                        if len(sample_text_parts) < 16:
                            sample_text_parts.append(piece)
    except Exception as exc:
        error_msg = str(exc)

    t_end = time.perf_counter()
    effective_out = usage_completion_tokens if usage_completion_tokens is not None else chunks
    if error_msg is None and not saw_done:
        error_msg = "SSE stream ended without [DONE] sentinel"
    if error_msg is None and (chunks <= 0 or first_token_ts is None):
        error_msg = "SSE stream completed without any observed token content chunks"
    if error_msg is None and effective_out < max_tokens:
        error_msg = f"Truncated completion: received {effective_out} tokens, expected >= {max_tokens}"

    ttft_ms = ((first_token_ts - t0) * 1000.0) if first_token_ts is not None else 0.0
    e2e_ms = (t_end - t0) * 1000.0
    tpot_ms = (
        ((t_end - first_token_ts) * 1000.0 / max(1, effective_out - 1))
        if (first_token_ts is not None and effective_out > 1)
        else 0.0
    )

    return {
        "req_id": req_id,
        "ok": error_msg is None and saw_done and chunks > 0 and first_token_ts is not None and effective_out >= max_tokens,
        "error": error_msg,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": effective_out,
        "ttft_ms": round(ttft_ms, 3),
        "tpot_ms": round(tpot_ms, 3),
        "e2e_ms": round(e2e_ms, 3),
        "itl_p95_ms": round(_percentile(itl_ms, 95.0), 3) if itl_ms else 0.0,
        "sample_output": "".join(sample_text_parts)[:96],
    }


def cmd_serve_bench(args: argparse.Namespace) -> int:
    """Run closed-loop concurrency sweep and save requests.jsonl + summary.json."""
    endpoint = "/v1/chat/completions" if args.endpoint == "chat" else "/v1/completions"
    url = f"http://{args.host}:{args.port}{endpoint}"
    base_prompt = build_deterministic_prompt(args.prompt_tokens)
    concurrencies = [int(x.strip()) for x in args.concurrencies.split(",") if x.strip()]

    # Optional warmup request excluded from stats.
    if args.warmup > 0:
        for i in range(args.warmup):
            _send_single_streaming_request(
                url, args.model, base_prompt, min(16, args.output_tokens), -1 - i, args.endpoint, args.timeout
            )

    args.output_dir.mkdir(parents=True, exist_ok=True)
    all_summaries: Dict[str, Any] = {
        "schema": "infra-lab.ascend-910b3.serve-bench.v1",
        "case_id": args.case_id,
        "model": args.model,
        "endpoint": endpoint,
        "prompt_target_tokens": args.prompt_tokens,
        "output_tokens": args.output_tokens,
        "unique_prefix": bool(args.unique_prefix),
        "concurrencies": {},
    }

    jsonl_path = args.output_dir / "requests.jsonl"
    with jsonl_path.open("w", encoding="utf-8") as jf:
        for c in concurrencies:
            n_reqs = max(c, args.num_prompts_min)
            t_wall0 = time.perf_counter()
            records: List[Dict[str, Any]] = []
            with concurrent.futures.ThreadPoolExecutor(max_workers=c) as pool:
                futs = [
                    pool.submit(
                        _send_single_streaming_request,
                        url,
                        args.model,
                        f"[req-{c}-{i}] {base_prompt}" if args.unique_prefix else base_prompt,
                        args.output_tokens,
                        i,
                        args.endpoint,
                        args.timeout,
                    )
                    for i in range(n_reqs)
                ]
                for fut in concurrent.futures.as_completed(futs):
                    rec = fut.result()
                    rec["concurrency"] = c
                    records.append(rec)
            wall_s = time.perf_counter() - t_wall0

            records.sort(key=lambda r: r["req_id"])
            for rec in records:
                jf.write(json.dumps(rec, ensure_ascii=False) + "\n")

            ok_recs = [r for r in records if r["ok"]]
            ttfts = [r["ttft_ms"] for r in ok_recs]
            tpots = [r["tpot_ms"] for r in ok_recs]
            total_out = sum(r["completion_tokens"] for r in ok_recs)
            mean_prompt = round(statistics.mean([r["prompt_tokens"] for r in ok_recs]), 1) if ok_recs else 0.0

            all_summaries["concurrencies"][f"c={c}"] = {
                "concurrency": c,
                "num_requests": n_reqs,
                "completed": len(ok_recs),
                "failed": len(records) - len(ok_recs),
                "wall_s": round(wall_s, 4),
                "mean_prompt_tokens": mean_prompt,
                "total_output_tokens": total_out,
                "output_tok_per_s": round(total_out / wall_s, 2) if wall_s > 0 else 0.0,
                "mean_ttft_ms": round(statistics.mean(ttfts), 2) if ttfts else 0.0,
                "median_ttft_ms": round(statistics.median(ttfts), 2) if ttfts else 0.0,
                "p95_ttft_ms": round(_percentile(ttfts, 95.0), 2) if ttfts else 0.0,
                "mean_tpot_ms": round(statistics.mean(tpots), 2) if tpots else 0.0,
                "median_tpot_ms": round(statistics.median(tpots), 2) if tpots else 0.0,
                "p95_tpot_ms": round(_percentile(tpots, 95.0), 2) if tpots else 0.0,
                "sample_output": ok_recs[0]["sample_output"] if ok_recs else "",
            }

    summary_path = args.output_dir / "summary.json"
    summary_path.write_text(json.dumps(all_summaries, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(all_summaries, indent=2, ensure_ascii=False))
    failed_total = sum(v["failed"] for v in all_summaries["concurrencies"].values())
    return 1 if failed_total > 0 else 0


def _parse_primary_input_elements(input_shapes: str) -> Optional[int]:
    """Compute element volume of the primary (first) input tensor from Ascend `Input Shapes`."""
    cleaned = (input_shapes or "").strip().strip('"').strip("'")
    if not cleaned or cleaned.upper() in ("N/A", "NONE", "-"):
        return None
    primary = cleaned.split(";", 1)[0].strip()
    dims = [int(d) for d in re.findall(r"\d+", primary)]
    if not dims:
        return None
    return int(math.prod(dims))


def parse_slice_profiler_dir(prof_dir: Path) -> Dict[str, Any]:
    """Parse Ascend profiler op_statistic.csv & kernel_details.csv for KV Slice vs FIA evidence."""
    op_stats_files = sorted(prof_dir.rglob("op_statistic.csv"))
    kernel_files = sorted(prof_dir.rglob("kernel_details.csv"))

    slice_op_count = 0
    slice_op_total_us = 0.0
    slice_op_ratio_pct = 0.0
    fia_op_count = 0
    fia_op_total_us = 0.0
    fia_op_ratio_pct = 0.0
    total_device_us = 0.0

    op_stat_row_count = 0
    for op_csv in op_stats_files:
        with op_csv.open("r", encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                op_stat_row_count += 1
                op_type = (row.get("OP Type") or row.get("Op Type") or "").strip()
                dur = float(row.get("Total Time(us)") or 0.0)
                cnt = int(float(row.get("Count") or 0))
                ratio = float(row.get("Ratio(%)") or 0.0)
                total_device_us += dur
                if op_type == "Slice":
                    slice_op_count += cnt
                    slice_op_total_us += dur
                    slice_op_ratio_pct = max(slice_op_ratio_pct, ratio)
                elif "FusedInferAttentionScore" in op_type:
                    fia_op_count += cnt
                    fia_op_total_us += dur
                    fia_op_ratio_pct = max(fia_op_ratio_pct, ratio)

    kernel_row_count = 0
    big_slice_kernels: List[Dict[str, Any]] = []
    for k_csv in kernel_files:
        with k_csv.open("r", encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                kernel_row_count += 1
                name = (row.get("Name") or "").strip()
                if "aclnnContiguous_Slice" in name or name == "aclnnContiguous_SliceAiCore_Slice":
                    dur = float(row.get("Duration(us)") or 0.0)
                    in_shapes = (row.get("Input Shapes") or "").strip()
                    in_elems = _parse_primary_input_elements(in_shapes)
                    is_whole_pool = dur >= 100.0 and (
                        in_elems is None or in_elems >= MIN_WHOLE_POOL_SLICE_ELEMENTS
                    )
                    big_slice_kernels.append(
                        {
                            "name": name,
                            "duration_us": dur,
                            "input_shapes": in_shapes,
                            "input_elements": in_elems,
                            "output_shapes": (row.get("Output Shapes") or "").strip(),
                            "aiv_mte2_ratio": float(row.get("aiv_mte2_ratio") or 0.0),
                            "whole_pool_candidate": is_whole_pool,
                        }
                    )

    big_slice_total_us = sum(k["duration_us"] for k in big_slice_kernels)
    big_slice_pct = (big_slice_total_us / total_device_us * 100.0) if total_device_us > 0 else 0.0
    whole_pool_detected = any(bool(k["whole_pool_candidate"]) for k in big_slice_kernels)

    return {
        "schema": "infra-lab.ascend-910b3.kv-slice-profile.v1",
        "profiler_dir": str(prof_dir),
        "op_statistic_files": [p.relative_to(prof_dir).as_posix() for p in op_stats_files],
        "kernel_details_files": [p.relative_to(prof_dir).as_posix() for p in kernel_files],
        "op_statistic_row_count": op_stat_row_count,
        "kernel_details_row_count": kernel_row_count,
        "total_device_time_us": round(total_device_us, 3),
        "slice_op_count": slice_op_count,
        "slice_op_total_us": round(slice_op_total_us, 3),
        "slice_op_ratio_pct": round(slice_op_ratio_pct, 3),
        "aclnn_contiguous_slice_kernel_count": len(big_slice_kernels),
        "aclnn_contiguous_slice_total_us": round(big_slice_total_us, 3),
        "aclnn_contiguous_slice_ratio_pct": round(big_slice_pct, 3),
        "fia_op_count": fia_op_count,
        "fia_op_total_us": round(fia_op_total_us, 3),
        "fia_op_ratio_pct": round(fia_op_ratio_pct, 3),
        "whole_pool_kv_slice_detected": whole_pool_detected,
        "sample_slice_kernels": big_slice_kernels[:6],
    }


def parse_pd_transfer_logs(
    d_text: str,
    p_text: str,
    expected_connector: Optional[str] = None,
) -> Dict[str, Any]:
    """Extract MooncakeConnectorV1 or MooncakeLayerwiseConnector KV transfer timings (ms)."""
    combined = d_text + "\n" + p_text
    v1_matches = [
        float(m)
        for m in re.findall(r"KV cache transfer for request [^ ]+ took ([0-9.]+) ms", combined)
    ]
    lw_matches = [
        float(m)
        for m in re.findall(r"Layer\d+ KV cache transfer task .* took ([0-9.]+) ms", combined)
    ]
    if expected_connector == "MooncakeConnectorV1":
        all_ms = v1_matches
        connector_kind = "v1" if v1_matches else "none"
        transfer_unit: Optional[str] = "per_request_ms"
    elif expected_connector == "MooncakeLayerwiseConnector":
        all_ms = lw_matches
        connector_kind = "layerwise" if lw_matches else "none"
        transfer_unit = "per_layer_task_ms"
    elif v1_matches and not lw_matches:
        all_ms = v1_matches
        connector_kind = "v1"
        transfer_unit = "per_request_ms"
    elif lw_matches and not v1_matches:
        all_ms = lw_matches
        connector_kind = "layerwise"
        transfer_unit = "per_layer_task_ms"
    elif v1_matches and lw_matches:
        all_ms = []
        connector_kind = "ambiguous_mixed"
        transfer_unit = None
    else:
        all_ms = []
        connector_kind = "none"
        transfer_unit = None

    fallback_warnings = len(re.findall(r"Dest buffer device_id", combined))
    p_running_samples = [int(x) for x in re.findall(r"Running:\s*(\d+)\s*reqs", p_text)]

    return {
        "expected_connector": expected_connector,
        "connector_log_kind": connector_kind,
        "transfer_unit": transfer_unit,
        "transfer_samples": len(all_ms),
        "transfer_median_ms": round(statistics.median(all_ms), 3) if all_ms else None,
        "transfer_mean_ms": round(statistics.mean(all_ms), 3) if all_ms else None,
        "transfer_max_ms": round(max(all_ms), 3) if all_ms else None,
        "dest_buffer_fallback_warnings": fallback_warnings,
        "p_pool_running_samples": len(p_running_samples),
        "p_pool_zero_running_samples": sum(1 for x in p_running_samples if x == 0),
    }


def _http_post_empty(url: str, timeout_s: float = 60.0) -> int:
    req = urllib.request.Request(url, data=b"{}", headers={"Content-Type": "application/json"}, method="POST")
    with _urlopen(req, timeout_s=timeout_s) as resp:
        return int(resp.status)


def cmd_profile_server(args: argparse.Namespace) -> int:
    """Capture device timeline on a live vLLM server via /start_profile -> decode -> /stop_profile."""
    base_url = f"http://{args.host}:{args.port}"
    prompt = build_deterministic_prompt(args.prompt_tokens)
    # Warmup first so graph replay / caches are steady-state.
    warmup_rec = _send_single_streaming_request(
        f"{base_url}/v1/completions", args.model, prompt, 8, -1, "completions", args.timeout
    )
    if not warmup_rec["ok"]:
        print(f"ERROR: Profiler warmup request failed: {warmup_rec['error']}", file=sys.stderr)
        return 1

    _http_post_empty(f"{base_url}/start_profile", timeout_s=args.timeout)
    try:
        rec = _send_single_streaming_request(
            f"{base_url}/v1/completions", args.model, prompt, args.decode_steps, 0, "completions", args.timeout
        )
    finally:
        _http_post_empty(f"{base_url}/stop_profile", timeout_s=args.timeout)

    # Poll until profiler export flushes complete, non-empty op_statistic.csv & kernel_details.csv data rows.
    deadline = time.monotonic() + max(float(args.flush_wait_s), 15.0)
    time.sleep(min(float(args.flush_wait_s), 1.0))
    summary = parse_slice_profiler_dir(args.prof_dir)
    while time.monotonic() < deadline:
        if summary["op_statistic_row_count"] > 0 and summary["kernel_details_row_count"] > 0:
            break
        time.sleep(0.5)
        summary = parse_slice_profiler_dir(args.prof_dir)

    summary["mode_label"] = args.mode_label
    summary["captured_request"] = rec
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    has_artifacts = (
        bool(rec.get("ok"))
        and len(summary["op_statistic_files"]) > 0
        and len(summary["kernel_details_files"]) > 0
        and int(summary["op_statistic_row_count"]) > 0
        and int(summary["kernel_details_row_count"]) > 0
        and int(summary["fia_op_count"]) > 0
    )
    return 0 if has_artifacts else 1


def cmd_parse_pd_logs(args: argparse.Namespace) -> int:
    d_text = args.d_log.read_text(encoding="utf-8", errors="replace") if args.d_log.is_file() else ""
    p_text = args.p_log.read_text(encoding="utf-8", errors="replace") if args.p_log.is_file() else ""
    summary = parse_pd_transfer_logs(d_text, p_text, expected_connector=args.connector)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return 0 if int(summary["transfer_samples"]) > 0 else 1


def cmd_parse_slice_csv(args: argparse.Namespace) -> int:
    summary = parse_slice_profiler_dir(args.prof_dir)
    summary["mode_label"] = args.mode_label
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return 0


def cmd_micro_aicore(args: argparse.Namespace) -> int:
    """1-card BF16 & W8A8 M=2048,K=4096,N=4096 AI Core PipeUtilization microbenchmark."""
    import torch  # type: ignore
    import torch_npu  # type: ignore

    device = torch.device("npu:0")
    torch.npu.set_device(device)
    m, k, n = args.m, args.k, args.n
    args.output_dir.mkdir(parents=True, exist_ok=True)

    exp_cfg = torch_npu.profiler._ExperimentalConfig(
        aic_metrics=torch_npu.profiler.AiCMetrics.PipeUtilization,
        profiler_level=torch_npu.profiler.ProfilerLevel.Level1,
    )

    def _run_case(name: str, fn: Any) -> None:
        trace_dir = args.output_dir / name
        trace_dir.mkdir(parents=True, exist_ok=True)
        with torch_npu.profiler.profile(
            activities=[
                torch_npu.profiler.ProfilerActivity.CPU,
                torch_npu.profiler.ProfilerActivity.NPU,
            ],
            schedule=torch_npu.profiler.schedule(wait=1, warmup=1, active=3, repeat=1),
            on_trace_ready=torch_npu.profiler.tensorboard_trace_handler(str(trace_dir)),
            record_shapes=True,
            experimental_config=exp_cfg,
        ) as prof:
            for _ in range(5):
                fn()
                torch.npu.synchronize()
                prof.step()

    x = torch.randn((m, k), dtype=torch.bfloat16, device=device)
    residual = torch.randn((m, k), dtype=torch.bfloat16, device=device)
    gamma = torch.ones((k,), dtype=torch.bfloat16, device=device)
    w_bf16 = torch.randn((n, k), dtype=torch.bfloat16, device=device)

    def _bf16_step() -> None:
        norm_out, _, _ = torch_npu.npu_add_rms_norm(x, residual, gamma, 1e-6)
        _ = torch.matmul(norm_out, w_bf16.t())

    _run_case("bf16_addrmsnorm_matmulv3", _bf16_step)

    w_int8 = torch.randint(-127, 127, (k, n), dtype=torch.int8, device=device)
    scale = torch.ones((n,), dtype=torch.float32, device=device)

    def _w8a8_step() -> None:
        norm_out, _, _ = torch_npu.npu_add_rms_norm(x, residual, gamma, 1e-6)
        q_x, pertoken_scale = torch_npu.npu_dynamic_quant(norm_out)
        _ = torch_npu.npu_quant_matmul(
            q_x, w_int8, scale, pertoken_scale=pertoken_scale, output_dtype=torch.bfloat16
        )

    _run_case("w8a8_dynamic_quant_matmul", _w8a8_step)
    print(f"Completed AI Core microbenchmarks in {args.output_dir}")
    return 0


def cmd_micro_tp4_hccl(args: argparse.Namespace) -> int:
    """4-card TP=4 MatMulV3([2048,1024]x[4096,1024]^T) -> hcom_allReduce_ -> AddRmsNorm."""
    import os
    import torch  # type: ignore
    import torch.distributed as dist  # type: ignore
    import torch_npu  # type: ignore

    local_rank = int(os.environ.get("LOCAL_RANK", "0"))
    world_size = int(os.environ.get("WORLD_SIZE", "4"))
    torch.npu.set_device(local_rank)
    dist.init_process_group(backend="hccl")
    device = torch.device(f"npu:{local_rank}")

    m, k_shard, n = args.m, args.k // world_size, args.n
    x = torch.randn((m, k_shard), dtype=torch.bfloat16, device=device)
    w = torch.randn((n, k_shard), dtype=torch.bfloat16, device=device)
    residual = torch.randn((m, n), dtype=torch.bfloat16, device=device)
    gamma = torch.ones((n,), dtype=torch.bfloat16, device=device)

    trace_dir = args.output_dir / f"rank{local_rank}"
    trace_dir.mkdir(parents=True, exist_ok=True)
    exp_cfg = torch_npu.profiler._ExperimentalConfig(
        aic_metrics=torch_npu.profiler.AiCMetrics.PipeUtilization,
        profiler_level=torch_npu.profiler.ProfilerLevel.Level2,
    )

    with torch_npu.profiler.profile(
        activities=[
            torch_npu.profiler.ProfilerActivity.CPU,
            torch_npu.profiler.ProfilerActivity.NPU,
        ],
        schedule=torch_npu.profiler.schedule(wait=1, warmup=1, active=2, repeat=1),
        on_trace_ready=torch_npu.profiler.tensorboard_trace_handler(str(trace_dir)),
        record_shapes=True,
        experimental_config=exp_cfg,
    ) as prof:
        for _ in range(4):
            y = torch.matmul(x, w.t())
            dist.all_reduce(y, op=dist.ReduceOp.SUM)
            _ = torch_npu.npu_add_rms_norm(y, residual, gamma, 1e-6)
            torch.npu.synchronize()
            prof.step()

    dist.destroy_process_group()
    if local_rank == 0:
        print(f"Completed TP=4 HCCL AllReduce microbenchmark in {args.output_dir}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_bench = sub.add_parser("serve-bench")
    p_bench.add_argument("--case-id", required=True)
    p_bench.add_argument("--host", default="127.0.0.1")
    p_bench.add_argument("--port", type=int, default=18000)
    p_bench.add_argument("--model", required=True)
    p_bench.add_argument("--endpoint", choices=("completions", "chat"), default="completions")
    p_bench.add_argument("--prompt-tokens", type=int, default=262)
    p_bench.add_argument("--output-tokens", type=int, default=128)
    p_bench.add_argument("--concurrencies", default="1,4,16")
    p_bench.add_argument("--num-prompts-min", type=int, default=1)
    p_bench.add_argument("--warmup", type=int, default=1)
    p_bench.add_argument("--unique-prefix", action="store_true")
    p_bench.add_argument("--timeout", type=float, default=300.0)
    p_bench.add_argument("--output-dir", type=Path, required=True)
    p_bench.set_defaults(func=cmd_serve_bench)

    p_prof = sub.add_parser("profile-server")
    p_prof.add_argument("--mode-label", required=True)
    p_prof.add_argument("--host", default="127.0.0.1")
    p_prof.add_argument("--port", type=int, default=18000)
    p_prof.add_argument("--model", required=True)
    p_prof.add_argument("--prompt-tokens", type=int, default=262)
    p_prof.add_argument("--decode-steps", type=int, default=4)
    p_prof.add_argument("--prof-dir", type=Path, required=True)
    p_prof.add_argument("--output", type=Path, required=True)
    p_prof.add_argument("--flush-wait-s", type=float, default=3.0)
    p_prof.add_argument("--timeout", type=float, default=300.0)
    p_prof.set_defaults(func=cmd_profile_server)

    p_parse = sub.add_parser("parse-slice-csv")
    p_parse.add_argument("--mode-label", required=True)
    p_parse.add_argument("--prof-dir", type=Path, required=True)
    p_parse.add_argument("--output", type=Path, required=True)
    p_parse.set_defaults(func=cmd_parse_slice_csv)

    p_pd = sub.add_parser("parse-pd-logs")
    p_pd.add_argument("--d-log", type=Path, required=True)
    p_pd.add_argument("--p-log", type=Path, required=True)
    p_pd.add_argument("--connector", default=None)
    p_pd.add_argument("--output", type=Path, required=True)
    p_pd.set_defaults(func=cmd_parse_pd_logs)

    p_ai = sub.add_parser("micro-aicore")
    p_ai.add_argument("--m", type=int, default=2048)
    p_ai.add_argument("--k", type=int, default=4096)
    p_ai.add_argument("--n", type=int, default=4096)
    p_ai.add_argument("--output-dir", type=Path, required=True)
    p_ai.set_defaults(func=cmd_micro_aicore)

    p_hccl = sub.add_parser("micro-tp4-hccl")
    p_hccl.add_argument("--m", type=int, default=2048)
    p_hccl.add_argument("--k", type=int, default=4096)
    p_hccl.add_argument("--n", type=int, default=4096)
    p_hccl.add_argument("--output-dir", type=Path, required=True)
    p_hccl.set_defaults(func=cmd_micro_tp4_hccl)

    return parser


def main(argv: Optional[List[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
