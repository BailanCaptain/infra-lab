"""Compare repeated attention-start intervals in one rank's kernel_details.csv.

The outer file boundaries are not trusted as complete forward times. Distinct
events and their union are both retained. AI_CPU activity can overlap both
computation and collectives and must not be added to the elapsed time.
"""
import argparse
import csv
import json
import math
import statistics
from collections import Counter, defaultdict
from decimal import InvalidOperation
from pathlib import Path

from build_profile import INVENTORY, REV, ROOT, load, read_csv
from operator_audit import nanos, union


TARGET = ROOT / "src/sim/pareto/a3/forwardWindows.json"
ANCHORS = ("FusedInferAttentionScore", "SparseFlashAttention")
EXPECTED = {
    "dsv3_dc_1tok": (61, "DeepSeek-V3", "decode", 1),
    "dsv3_pf_4099tok": (61, "DeepSeek-V3", "prefill", 4099),
    "glm5-5.1_dc_1tok_ctx2500": (80, "GLM-5.1", "decode", 1),
    "qwen3-32b_dc_16tok": (64, "Qwen3-32B", "decode", 16),
    "qwen3-32b_pf_4112tok": (64, "Qwen3-32B", "prefill", 4112),
}


def event(row):
    try:
        start = nanos(row["Start Time(us)"])
        duration = nanos(row["Duration(us)"])
    except (KeyError, AttributeError, InvalidOperation) as e:
        raise ValueError("Missing or invalid event time") from e
    if start < 0:
        raise ValueError("Expected non-negative timestamp")
    if duration <= 0:
        raise ValueError("Expected positive duration")
    core = (row.get("Accelerator Core") or "").strip()
    if not core or not (row.get("Type") or "").strip():
        raise ValueError("Missing operator or accelerator core")
    group = {"COMMUNICATION": "comm", "AI_CPU": "aicpu"}.get(core, "other")
    return start, start + duration, group, row


def qwen_group(row, m):
    name = row["Type"]
    if name in ("MatMulV2", "MatMulV3", "MatMulCommon"):
        # Check both operands. Some first invocations have a different name.
        widths = {(5120, 768): "qkv", (512, 5120): "out",
                  (5120, 3200): "gateUp", (1600, 5120): "down"}
        for (k, n), key in widths.items():
            if (row["Input Shapes"].strip('"') == f"{m},{k};{n},{k}"
                    and row["Output Shapes"].strip('"') == f"{m},{n}"
                    and row["Input Data Types"] == "DT_BF16;DT_BF16"
                    and row["Output Data Types"] == "DT_BF16"):
                return key
        raise ValueError(f"Unexpected Qwen3-32B projection at M={m}")
    if name == ANCHORS[0]:
        if not row["Input Shapes"].strip('"').startswith(f"{m},4,128;"):
            raise ValueError("Unexpected query tensor")
        return "attention"
    if name.startswith("split_qkv_rmsnorm_rope_kernel"):
        return "rope"
    if name in ("ReshapeAndCacheNdKernel", "reshape_and_cache_200000000"):
        return "cache"
    if name == "AddRmsNormBias":
        norm_rows = 257 if m == 4112 else m
        if row["Input Shapes"].strip('"') != f"{norm_rows},5120;{norm_rows},5120;5120;":
            raise ValueError("Unexpected Qwen3 normalization shape")
        return "norm"
    if name == "SwiGlu":
        if row["Input Shapes"].strip('"') != f"{m},3200":
            raise ValueError("Unexpected Qwen3 activation shape")
        return "activation"
    if row["Accelerator Core"] == "COMMUNICATION":
        return {"hcom_allReduce_": "allReduce", "hcom_allGather_": "allGather",
                "hcom_reduceScatter_": "reduceScatter"}.get(name, "unknownCollective")
    return "other"


def window(events, left, right, qwen_rows=None):
    """Clip the union of half-open events to [left, right), including carry-in."""
    if right <= left:
        raise ValueError("Expected a non-empty interval")
    groups, costs = defaultdict(list), defaultdict(list)
    counts, typed = Counter(), defaultdict(list)
    comm_ids = set()
    for start, end, group, row in events:
        a, b = max(left, start), min(right, end)
        if a >= b:
            continue
        groups[group].append((a, b))
        if group != "aicpu":
            typed[row["Type"]].append((a, b))
        if group == "comm":
            comm_ids.add((row["Type"], start, end))
        if qwen_rows and group != "aicpu":
            key = qwen_group(row, qwen_rows)
            costs[key].append((a, b))
            if start >= left:
                counts[key] += 1
    comm, other, cpu = (groups[k] for k in ("comm", "other", "aicpu"))
    device = comm + other
    busy = union(device)
    combined = union(device + cpu)
    span = right - left
    per_type = {k: union(v) for k, v in typed.items()}
    leaders = sorted(per_type.items(), key=lambda p: (-p[1], p[0]))[:3]
    return dict(
        leaders=[dict(op=op, ns=ns) for op, ns in leaders],
        special={k: v for k, v in per_type.items() if k in
                 {"ApplyTopKTopPCustom", "ArgMaxV2", "sample_recovered_tokens_kernel",
                  "rejection_random_sample_kernel"}},
        spanNs=span, commRows=len(comm), distinctComm=len(comm_ids),
        rawCommNs=sum(b - a for a, b in comm), commNs=union(comm),
        nonCommNs=union(other), overlapNs=union(comm) + union(other) - busy,
        uncoveredNs=span - busy, aiCpuNs=union(cpu),
        aiCpuOnlyNs=combined - busy, blankNs=span - combined,
        **(dict(counts=dict(counts), groupsNs={key: union(val) for key, val in costs.items()})
           if qwen_rows else {}),
    )


def check_qwen(interval, m):
    expected = {"attention": 1, "rope": 1, "cache": 1, "norm": 2, "activation": 1,
                "qkv": 1, "out": 1, "gateUp": 1, "down": 1}
    # Decode has two copies of each all-reduce entry in this published trace.
    collective = {"allReduce": 4} if m == 16 else {"allGather": 2, "reduceScatter": 2}
    for name, n in {**expected, **collective}.items():
        if interval["counts"].get(name) != n:
            raise ValueError("Unexpected invocation count for " + name)
    if interval["distinctComm"] != (2 if m == 16 else 4) or interval["commRows"] != 4:
        raise ValueError("Unexpected Qwen3 collective intervals")


def slices(events, starts, qwen_rows):
    pending, i = [], 0
    for a, b in zip(starts, starts[1:]):
        pending = [e for e in pending if e[1] > a]
        while i < len(events) and events[i][0] < b:
            if events[i][1] > a:
                pending.append(events[i])
            i += 1
        stats = window(pending, a, b, qwen_rows)
        if qwen_rows:
            check_qwen(stats, qwen_rows)
        yield stats


def analyze(rows, anchor, expected=None, qwen_rows=None):
    devices, starts, events = set(), [], []
    for row in rows:
        devices.add((row.get("Device_id") or "").strip())
        e = event(row)
        if row["Type"] == anchor:
            starts.append(e[0])
        events.append(e)
    if len(devices) != 1 or "" in devices:
        raise ValueError("Expected exactly one device in the selected window")
    if len(starts) < 2 or (expected and len(starts) != expected):
        raise ValueError(f"Unexpected number of {anchor} calls: {len(starts)}")
    if any(a >= b for a, b in zip(starts, starts[1:])):
        raise ValueError("Repeated or reversed attention anchors")
    if any(a[0] > b[0] for a, b in zip(events, events[1:])):
        raise ValueError("Select a monotone forward interval")
    left, right = starts[0], starts[-1]
    spans = [b - a for a, b in zip(starts, starts[1:])]
    totals = window(events, left, right, qwen_rows)
    intervals = list(slices(events, starts, qwen_rows))
    totals["leaders"] = [t["leaders"] for t in intervals]
    totals["special"] = {str(i): t["special"] for i, t in enumerate(intervals) if t["special"]}
    breakdown = {key: [t[key] for t in intervals] for key in
                 ("commNs", "overlapNs", "aiCpuOnlyNs", "blankNs")}
    if any(sum(vals) != totals[key] for key, vals in breakdown.items()):
        raise ValueError("Layer timing does not reconcile with the complete interval")
    return dict(anchor=anchor, marks=len(starts), layerNs=spans, breakdown=breakdown,
                beforeNs=left - min(e[0] for e in events), afterNs=max(e[1] for e in events) - right,
                **totals)


MATCH_OPS = {"attention": "FusedInferAttentionScore", "rope": "split_qkv_rmsnorm_rope_kernel",
             "norm": "AddRmsNormBias", "cache": "ReshapeAndCacheNdKernel"}
SHAPES = ("Input Shapes", "Input Data Types", "Input Formats",
          "Output Shapes", "Output Data Types", "Output Formats")
TABLE = "vllm0.18.0"


def tensor_signature(row):
    return tuple(row[field] for field in SHAPES)


def micro_match(samples, signature):
    # Never fall back to a profiling mean. It could contain the target trace.
    candidates = [x for x in samples if tensor_signature(x) == signature]
    if len(candidates) != 1:
        return None
    x, = candidates
    us = float(x["Average Duration(us)"] or 0)
    if not math.isfinite(us) or us <= 0:
        return None
    return dict(us=us, input=signature[0].strip('"'),
                **{k: x[src] for k, src in (("seqEnds", "Runtime actual_seq_lengths_values"),
                                             ("kvEnds", "Runtime actual_seq_lengths_kv_values"))
                   if x.get(src)})


def match_tables(folder, rows):
    starts = [i for i, row in enumerate(rows) if row["Type"] == ANCHORS[0]]
    body = rows[starts[0]:starts[-1]]
    hits = {}
    for name, op in MATCH_OPS.items():
        keys = {tensor_signature(row) for row in body if row["Type"] == op}
        if len(keys) != 1:
            continue
        hit = micro_match(load(folder, TABLE, op), next(iter(keys)))
        if hit:
            hits[name] = dict(operator=op, version=TABLE, **hit)
    return hits


def evidence(folder):
    entries = [r for r in read_csv(INVENTORY.read_bytes())
               if r["revision"] == REV and "/forward_pass_traces/" in r["relative_path"]]
    if sorted(Path(r["relative_path"]).stem for r in entries) != sorted(EXPECTED):
        raise ValueError("Unexpected forward trace manifest")
    result = []
    for r in entries:
        key = Path(r["relative_path"]).stem
        count, model, phase, tokens = EXPECTED[key]
        rows = list(load(folder, "forward_pass_traces", key))
        detail = analyze(rows, ANCHORS[int(model == "GLM-5.1")], count,
                         tokens if model == "Qwen3-32B" else None)
        if model == "Qwen3-32B":
            detail["micro"] = match_tables(folder, rows)
        result.append(dict(model=model, phase=phase, tokens=tokens, file=key + ".csv",
                           sha256=r["sha256"], **detail))
    return dict(revision=REV, traces=result)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="msModeling checkout or a one-device monotone CSV slice")
    parser.add_argument("--anchor", choices=ANCHORS, default=ANCHORS[0])
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--write", action="store_true", help="Regenerate pinned public data only")
    args = parser.parse_args()
    if args.input.is_file():
        if args.write:
            parser.error("Local slices cannot overwrite the public measurements")
        with args.input.open(encoding="utf-8-sig", newline="") as f:
            report = dict(traces=[dict(model="local", phase="unknown",
                                       **analyze(csv.DictReader(f), args.anchor))])
    else:
        report = evidence(args.input)
        catalog = [{"model": t["model"], "phase": t["phase"]} for t in report["traces"]]
        for dest, value in [(TARGET, report), (TARGET.with_name("forwardCatalog.json"), catalog)]:
            if args.write:
                dest.write_bytes((json.dumps(value, indent=2, allow_nan=False) + "\n").encode("utf-8"))
            elif json.loads(dest.read_text(encoding="utf-8")) != value:
                raise ValueError(f"Generated trace metrics changed: {dest.name}")
    if args.json:
        print(json.dumps(report, indent=2, allow_nan=False))
    else:
        for t in report["traces"]:
            med = statistics.median(t["layerNs"]) / 1000
            print(t["model"], t["phase"], len(t["layerNs"]), f"median {med:.3f} us",
                  f"interval {t['spanNs']/1e6:.3f} ms", f"comm {t['commNs']/1e6:.3f} ms",
                  f"intersection {t['overlapNs']/1e6:.3f} ms")
