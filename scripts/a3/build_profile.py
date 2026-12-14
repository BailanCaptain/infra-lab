"""Build the small A3 cost profile from SHA-verified msModeling CSV files."""

import csv
import hashlib
import io
import json
import math
import statistics
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INVENTORY = ROOT / "docs/benchmarks/2026-12-12-ascend-data-inventory.csv"
TARGET = ROOT / "src/sim/pareto/a3/profile.json"
REV = "8ef0e96bd2fec57490a4c2d2044b44aac9dadbad"


def read_csv(data):
    return csv.DictReader(io.StringIO(data.decode("utf-8-sig").lstrip("\r\n")))


def load(folder, version, op):
    entry, = [r for r in read_csv(INVENTORY.read_bytes())
              if r["revision"] == REV and version in r["relative_path"]
              and r["relative_path"].endswith("/" + op + ".csv")]
    path = entry["relative_path"]
    file = folder / path
    if not file.exists():
        file = folder / ("data-" + path.replace("/", "_"))
    raw = file.read_bytes()
    if hashlib.sha256(raw).hexdigest() != entry["sha256"]:
        raise ValueError(f"Expected full LFS object at {REV}: {file}")
    return read_csv(raw)


def shape(field):
    return [int(x) for x in field.strip('"').split(";")[0].split(",")]


def samples(rows, op):
    vector_bytes = {"RmsNorm": 4, "DynamicQuant": 3, "SwiGlu": 3}
    grouped = op.startswith("Grouped")
    bf16 = op == "MatMulV2"
    for r in rows:
        us = float(r["Average Duration(us)"] or 0)
        if not (math.isfinite(us) and us > 0):
            continue
        dtype = "DT_BF16" if bf16 or op in vector_bytes else "INT8"
        if r["Input Data Types"].split(";")[0] != dtype:
            continue
        *batch, k = shape(r["Input Shapes"])
        m = math.prod(batch)
        n = shape(r["Output Shapes"])[-1]
        profiled = float(r.get("Profiling Median Duration(us)") or 0)
        if op in vector_bytes:
            size = vector_bytes[op] * m * k
            yield us, profiled, size, 0, size >= 2**20, False, (k,), m
        else:
            if min(k, n) < 256 or k * n < 2**20:
                continue
            groups = shape(r["Input Shapes"].split(";")[1])[0] if grouped else 1
            fused = op == "GroupedMatmulSwigluQuant"
            weights = k * n * (2 if fused else 1)
            size = (groups * weights + m * k) * (2 if bf16 else 1) + m * n * (1 if fused else 2)
            # Very sparse GMM batches may not read all expert weights.
            yield (us, profiled, size, 2*m*weights, (16 if grouped else 1) <= m/groups < 64,
                   m/groups >= 1024, (k, n, groups), m)


def profile(rows, op):
    # Estimate each roof separately. Units: bytes/us and operations/us.
    times, memory, compute = [], [], []
    for us, _, size, ops, mem_bound, compute_bound, _shape, _m in samples(rows, op):
        if mem_bound:
            memory.append(size/us)
        if compute_bound:
            compute.append(ops/us)
        times.append(us)
    return dict(rows=len(times), memoryRows=len(memory), computeRows=len(compute),
                floorUs=round(statistics.quantiles(times, n=100)[0], 4),
                bytesPerUs=round(statistics.median(memory), 2),
                opsPerUs=round(statistics.median(compute), 2) if compute else 0)


def build(folder):
    ops = ["QuantBatchMatmulV3", "MatMulV2", "GroupedMatmul", "GroupedMatmulSwigluQuant",
           "DynamicQuant", "RmsNorm", "SwiGlu"]
    costs = {op: profile(load(folder, "vllm0.18.0", op), op) for op in ops}
    curves = {}
    for name in ["allReduce", "alltoallv"]:
        rows = list(load(folder, "hccl/v9.0.1", "hcom_" + name + "_"))
        curves[name] = {}
        for tp in (2, 4):
            points = {int(r["message_bytes"]): float(r["Duration(us)"]) for r in rows
                      if int(r["num_devices"]) == tp and r["dtype"] == "DT_BF16"}
            curve = [points[2**i] for i in range(7, 30)]
            if not all(math.isfinite(x) and x > 0 for x in curve):
                raise ValueError(name)
            curves[name][tp] = curve
    return dict(revision=REV, operators=costs, hccl=curves)


def audit(folder):
    """Diagnostic in-sample residuals, not held-out model accuracy."""
    # Qwen3-Coder-30B-A3B, TP1 and TP4+EP: projection widths used by predict.ts.
    coder = {
        "QuantBatchMatmulV3": {(2048, 5120), (4096, 2048), (2048, 1280), (1024, 2048)},
        "GroupedMatmul": {(768, 2048)},
        "GroupedMatmulSwigluQuant": {(2048, 768)},
    }
    for op, p in json.loads(TARGET.read_bytes())["operators"].items():
        errors, ratios, shapes, curves = [], [], set(), {}
        for us, profiled, size, ops, _, _, dims, m in samples(load(folder, "vllm0.18.0", op), op):
            shapes.add(dims[:2])
            if profiled > 0 and math.isfinite(profiled):
                ratios.append(profiled/us)
            # No expert histogram in these CSVs. Restrict GMM to the large-batch regime.
            if op.startswith("Grouped") and m/dims[2] < 128:
                continue
            pred = max(p["floorUs"], size/min(p["bytesPerUs"], 1600000),
                       ops/p["opsPerUs"] if ops else 0)
            errors.append(100*abs(pred/us-1))
            curves.setdefault(dims, {}).setdefault(m, []).append((us, pred))
        print(op, "shapes", len(shapes), "n", len(errors), "MdAPE", round(statistics.median(errors), 2),
              "P90 APE", round(statistics.quantiles(errors, n=10)[8], 2),
              "profile pairs", len(ratios), "median profile/micro", round(statistics.median(ratios), 3))
        # Drop all observations of the target M together. No interpolation across widths.
        old, local = [], []
        for curve in curves.values():
            order = sorted(curve)
            for a, m, b in zip(order, order[1:], order[2:]):
                left = statistics.median(t for t, _ in curve[a])
                right = statistics.median(t for t, _ in curve[b])
                estimate = left + (m-a)/(b-a)*(right-left)
                for us, pred in curve[m]:
                    old.append(100*abs(pred/us-1))
                    local.append(100*abs(estimate/us-1))
        if local:
            print("  interior n", len(local), "global vs adjacent M, MdAPE/P90",
                  *[(round(statistics.median(v), 2), round(statistics.quantiles(v, n=10)[8], 2))
                    for v in (old, local)])
        if op in coder:
            print("  Coder K,N missing:", sorted(coder[op] - shapes))


if __name__ == "__main__" and "--audit" in sys.argv:
    audit(Path(sys.argv[1]))
elif __name__ == "__main__":
    result = build(Path(sys.argv[1]))
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_bytes((json.dumps(result, indent=2) + "\n").encode())
