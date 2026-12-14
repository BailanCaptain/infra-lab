"""Compile A3 microbenchmarks into a dimension-indexed, offline lookup table.

Use with an LFS-resolved msmodeling checkout at build_profile.REV. No service
labels, endpoint times or interpolation enter the table. Keep the MC2
profiling priors in a separate section, never in the microbench curves.
"""
import argparse
import json
import math
import statistics
from collections import defaultdict
from pathlib import Path

from build_profile import REV, TARGET, load, shape

BANK = TARGET.with_name("kernels.json")
MATMUL = ["MatMulV2", "MatMulV3", "QuantBatchMatmulV3"]
EXPERT = ["GroupedMatmul", "GroupedMatmulSwigluQuant"]
VECTORS = ["DynamicQuant", "RmsNorm", "SwiGlu"]
KDA = ["ChunkKdaFwd", "RecurrentKda", "CausalConv1d"]
MHC = ["HcPre", "HcPost"]
SPARSE = ["SparseFlashAttention", "LightningIndexer"]
VERSIONS = {
    "vllm0.27.1": MATMUL + ["GroupedMatmul"] + KDA,
    "vllm0.23.0rc1": MATMUL + ["GroupedMatmulSwigluQuant"] + SPARSE + MHC + ["MoeTokenPermute", "MoeTokenUnpermute"],
    "vllm0.18.0": MATMUL + EXPERT + VECTORS + SPARSE + ["MoeGatingTopK", "MoeTokenPermute", "MoeTokenUnpermute"],
    "hccl/v9.0.1": ["hcom_allReduce_", "hcom_alltoallv_", "hcom_allGather_", "hcom_reduceScatter_"],
}
BF = "DT_BF16"


def key_for(row, op):
    """Return (operator family and fixed dimensions, variable axis)."""
    if op.startswith("hcom_"):
        if row["dtype"] == BF:
            return (op[5:-1], int(row["num_devices"])), int(row["message_bytes"])
        return
    args = row["Input Shapes"].strip('"').split(";")
    types = row["Input Data Types"].split(";")
    fmt = row["Input Formats"].split(";")
    out = row["Output Data Types"].split(";")[0]
    dims = shape(args[0])
    if op in MHC:
        # Check all axes. The post replay stores an extra batch dimension.
        outs = [shape(x) for x in row["Output Shapes"].strip('"').split(";")]
        if op == "HcPre":
            if len(dims) != 3 or types != [BF, "FLOAT", "FLOAT", "FLOAT"] or out != BF:
                return
            m, streams, hidden = dims
            coeff = streams * (streams + 2)
            if ([shape(x) for x in args[1:]] == [[coeff, streams * hidden], [3], [coeff]]
                    and outs == [[m, hidden], [m, streams], [m, streams, streams]]):
                return ("hcPre", streams, hidden), m
        elif len(dims) == 3 and len(args) == 4 and types == [BF, BF, "FLOAT", "FLOAT"] and out == BF:
            batch, m, hidden = dims
            streams = shape(args[2])[-1]
            residual = [batch, m, streams, hidden]
            if ([shape(x) for x in args[1:]] == [residual, [batch, m, streams], [batch, m, streams, streams]]
                    and outs == [residual]):
                return ("hcPost", streams, hidden), batch * m
        return
    if op == "MoeGatingTopK":
        if len(dims) == 2 and types[0] == out == BF:
            return ("topK", dims[1], shape(row["Output Shapes"])[1]), dims[0]
        return
    if op in ("MoeTokenPermute", "MoeTokenUnpermute"):
        # The first permutation duplicates each token k times. Its reverse
        # combines k destinations with BF16 probabilities. Neither has the
        # dimensions or traffic of an intra-expert 1:1 permutation.
        if len(dims) != 2 or len(args) < 2 or not args[1]:
            return
        m, width = dims
        indices = shape(args[1])
        results = row["Output Shapes"].strip('"').split(";")
        if (op == "MoeTokenPermute" and len(args) == 2 and len(indices) == 2
                and types == [BF, "INT32"] and fmt == ["ND", "ND"]
                and row["Output Data Types"].split(";") == [BF, "INT32"]):
            tokens, choices = indices
            expanded = tokens * choices
            if (tokens == m and choices > 1 and list(map(shape, results)) ==
                    [[expanded, width], [expanded]]):
                return ("duplicate", width, choices), tokens
            return
        if (op == "MoeTokenUnpermute" and len(args) == 3 and args[2]
                and types == [BF, "INT32", BF] and fmt == ["ND", "ND", "ND"]
                and row["Output Data Types"] == BF):
            weights = shape(args[2])
            if len(weights) == 2:
                tokens, choices = weights
                if (choices > 1 and m == tokens * choices and indices == [m]
                        and list(map(shape, results)) == [[tokens, width]]):
                    return ("combine", width, choices), tokens
            return
        if indices != [m] or shape(row["Output Shapes"]) != dims or any(args[2:]):
            return
        if op == "MoeTokenPermute" and types == ["INT8", "INT32"] and out == "INT8":
            return ("permute8", width), m
        if op == "MoeTokenUnpermute" and types == [BF, "INT32", "DT_UNDEFINED"] and out == BF:
            return ("unpermute", width), m
        return
    if op in SPARSE:
        # No active KV lengths in the CSV. These are proxy distributions,
        # not exact hits. Separate a one-prompt chunk from one-token decode.
        sparse = op == "SparseFlashAttention"
        if len(dims) != 3 or types[:2] != [BF, BF]:
            return
        m, heads, width = dims
        batch = shape(args[5 if sparse else 3])[0]
        top_k = shape(args[3] if sparse else row["Output Shapes"])[-1]
        if batch not in (m, 1):
            # TND only records the total and sequence count, never the
            # individual Q/K lengths. Keep divisible, prefill-sized shapes
            # in a separate proxy bank. Reject verification-sized batches
            # and require both length tensors and the paged RoPE layout.
            if (not sparse or batch < 2 or m < batch * 128 or m % batch
                    or len(args) != 9 or out != BF or shape(row["Output Shapes"]) != dims
                    or types != [BF, BF, BF, "INT32", "INT32", "INT32", "INT32", BF, BF]):
                return
            k, v, indices, pages, qlens, klens, qr, kr = map(shape, args[1:])
            if (len(k) == 4 and k == v and k[1:] == [128, 1, width]
                    and indices == [m, 1, top_k] and len(pages) == 2 and pages[0] == batch
                    and qlens == klens == [batch] and qr == [m, heads, 64]
                    and kr == [*k[:3], 64] and min(k[0], pages[1]) > 0):
                return ("sparseBatch", heads, width, top_k, batch), m
            return
        mode = "Decode" if batch == m else "Prefill"
        return (("sparse" if sparse else "index") + mode, heads, width, top_k), m
    if op in KDA:
        if types[0] != BF:
            return
        # cu_seqlens has one more entry than the number of sequences.
        if op == "CausalConv1d":
            m, width = dims
            return ("conv", width, shape(args[1])[0], shape(args[4])[0] - 1), m
        batch, m, heads, width = dims
        if batch != 1:
            return
        sequences = shape(args[6 if op == "RecurrentKda" else 8])[0] - 1
        if op == "RecurrentKda":
            # A verification pass can contain several tokens per sequence.
            # Only use one-token decode samples in the autoregressive clock.
            if sequences == m:
                return ("recurrent", heads, width), m
            return
        return ("chunk", heads, width, sequences), m
    k = dims[-1]
    m = math.prod(dims[:-1])
    n = shape(row["Output Shapes"])[-1]
    if op in VECTORS:
        if types[0] == BF:
            return (op, k), m
        return
    if len(dims) != 2 or k * n < 65536:
        return
    if op in EXPERT:
        groups = shape(args[1])[0]
        if types[0] != "INT8" or fmt[1] != "FRACTAL_NZ":
            return
        if op == "GroupedMatmulSwigluQuant" and out == types[1] == "INT8":
            return ("swiglu8", k, n, groups), m
        if op == "GroupedMatmul" and out == BF and types[1] in ("INT8", "DT_INT4"):
            return ("group8" if types[1] == "INT8" else "group4", k, n, groups), m
    elif op == "QuantBatchMatmulV3":
        if types[0] == types[1] == "INT8" and out == BF and fmt[1] == "FRACTAL_NZ":
            return ("mm8", k, n), m
    elif types[0] == types[1] == out == BF and fmt[1] == "ND" and shape(args[1]) == [n, k]:
        return ("mm16", k, n), m


def curves(rows, op):
    points = defaultdict(lambda: defaultdict(list))
    for row in rows:
        us = float(row.get("Duration(us)" if op.startswith("hcom_") else "Average Duration(us)") or 0)
        if not math.isfinite(us) or us <= 0:
            continue
        if op in MHC:
            # Only three timings per shape. Some HcPost means are dominated
            # by an outlier. Reject them rather than smoothing the spike.
            std = float(row.get("Microbench Std Duration(us)") or "nan")
            if not 0 <= std < us:
                continue
        result = key_for(row, op)
        if result is None:
            continue
        dims, m = result
        if min(*dims[1:], m) <= 0:
            continue
        points[":".join(map(str, dims))][m].append(us)
    for key, group in sorted(points.items()):
        xs = sorted(group)
        yield key, xs, [round(statistics.median(group[m]), 6) for m in xs]


def mc2_priors(folder, sources):
    """One-token MC2 profile rows, paired by allocated output capacity.
    Use the token counter and local expert tensor to infer EP size. Do not
    mix in the older 0.18 offline rows with unknown masks / buffer size."""
    version = "vllm0.23.0rc1"
    priors = {}
    for op, field in [("MoeDistributeDispatchV2", "dispatch"), ("MoeDistributeCombineV2", "combine")]:
        source = len(sources)
        n = 0
        for row in load(folder, version, op):
            inputs = row["Input Shapes"].strip('"').split(";")
            outputs = row["Output Shapes"].strip('"').split(";")
            us = float(row["Profiling Average Duration(us)"])
            if (not math.isfinite(us) or us <= 0 or shape(inputs[1]) != [1, 8] or
                    row["Input Data Types"].split(";")[0] != BF):
                continue
            if field == "dispatch":
                if shape(inputs[0]) != [1, 6144] or row["Output Data Types"].split(";")[0] != "INT8":
                    continue
                slots, width = shape(outputs[0])
                local, experts = shape(outputs[3])[0], shape(outputs[4])[0]
                if width != 6144 or experts != 256 or slots * local != 8 * experts:
                    raise ValueError("Unrecognized dispatch layout")
                world = experts // local
            else:
                if shape(outputs[0]) != [1, 6144] or shape(inputs[3]) != [256]:
                    continue
                world, rem = divmod(shape(inputs[0])[0], 8)
                if rem:
                    raise ValueError("Unrecognized combine layout")
            pair = priors.setdefault(world, {})
            if field in pair:
                raise ValueError("Duplicate MC2 profile")
            pair[field] = {"source": source, "us": us}
            n += 1
        sources.append(dict(version=version, operator=op, points=n, profilingOnly=True))
    if set(priors) != {8, 16} or not all(set(v) == {"combine", "dispatch"} for v in priors.values()):
        raise ValueError("Incomplete MC2 profiles")
    return priors


def build(folder):
    sources = []
    groups = defaultdict(list)
    for version, ops in VERSIONS.items():
        for op in ops:
            source_id = len(sources)
            count = 0
            for key, xs, ys in curves(load(folder, version, op), op):
                if not all(y > 0 for y in ys):
                    raise ValueError(f"Unexpected zero timing for {key}")
                count += len(xs)
                groups[key].append([source_id, xs, ys])
            if not count:
                raise ValueError(f"No usable measurements for {version} {op}")
            sources.append(dict(version=version, operator=op, points=count))
    mc2 = mc2_priors(folder, sources)
    return dict(schema=2, revision=REV, sources=sources, mc2=mc2, curves=dict(sorted(groups.items())))


def dump(bank):
    # Keep each curve on its own line for version comparison.
    header = json.dumps({k: v for k, v in bank.items() if k != "curves"}, indent=2)
    rows = [f'    "{k}": ' + json.dumps(v, separators=(",", ":")) for k, v in bank["curves"].items()]
    return (header[:-2] + ',\n  "curves": {\n' + ",\n".join(rows) + '\n  }\n}\n').encode()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    bank = build(args.folder)
    data = dump(bank)
    if args.write:
        BANK.write_bytes(data)
    elif BANK.read_bytes().replace(b"\r\n", b"\n") != data:
        raise SystemExit("A3 table needs regeneration with --write")
    print(len(bank["sources"]), "tables", len(bank["curves"]), "keys",
          sum(s["points"] for s in bank["sources"]), "points", len(data), "bytes")
