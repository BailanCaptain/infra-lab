"""Compile A3 layer-cost estimates for fixed Qwen/GLM benchmark deployments."""

import json
import statistics
import sys
from bisect import bisect_left
from pathlib import Path

from build_profile import REV, TARGET, load, samples

TABLE = Path(__file__).resolve().parents[2] / "src/sim/pareto/a3/steps.json"
OPS = json.loads(TARGET.read_bytes())["operators"]
QMM, BF, UP, DOWN = "QuantBatchMatmulV3", "MatMulV2", "GroupedMatmulSwigluQuant", "GroupedMatmul"


def interpolate(curve, x):
    xs, ys = curve
    i = bisect_left(xs, x)
    if i < len(xs) and xs[i] == x:
        return ys[i]
    if i == 0 or i == len(xs):
        return None
    return ys[i-1] + (x-xs[i-1])/(xs[i]-xs[i-1])*(ys[i]-ys[i-1])


def index(folder):
    curves = {}
    for name in OPS:
        groups = {}
        for us, _, _, _, _, _, dims, m in samples(load(folder, "vllm0.18.0", name), name):
            # samples() appends a dummy group count of one to ordinary GEMMs.
            key = dims[:2] if name in (QMM, BF) else dims
            groups.setdefault(key, {}).setdefault(m, []).append(us)
        for dims, points in groups.items():
            xs = sorted(points)
            curves[name, dims] = xs, [statistics.median(points[x]) for x in xs]
    for kind in ("allReduce", "alltoallv"):
        rows = list(load(folder, "hccl/v9.0.1", "hcom_"+kind+"_"))
        for ranks in (4, 8, 16):
            points = {int(r["message_bytes"]): float(r["Duration(us)"]) for r in rows
                      if int(r["num_devices"]) == ranks and r["dtype"] == "DT_BF16"}
            xs = sorted(points)
            curves[kind, ranks] = xs, [points[x] for x in xs]
    return curves


def roof(name, size, ops=0):
    p = OPS[name]
    return max(p["floorUs"], size/min(1_600_000, p["bytesPerUs"]),
               ops/p["opsPerUs"] if ops else 0)


def compile_step(model, m, curves, active_dp, gaps=None):
    """Return global, shape-aware, and locally covered time in us. Attention is context-dependent."""
    qwen = model == "qwen"
    # Text towers only. EP spans TP*DP, Qwen has two attention replicas.
    h, tp, ep = 4096, (4 if qwen else 16), (8 if qwen else 16)
    layers, linear, sparse = (60, 45, 60) if qwen else (45, 34, 42)
    experts, topk, width = (512, 10, 1024) if qwen else (288, 8, 2048)
    global_us = local_us = covered = 0.0

    def add(name, dims, rows, size, ops, count, lookup=True):
        nonlocal global_us, local_us, covered
        est = roof(name, size, ops)
        curve = curves.get((name, dims)) if lookup else None
        hit = interpolate(curve, rows) if curve else None
        global_us += est*count
        local_us += (est if hit is None else hit)*count
        if hit is not None:
            covered += hit*count
        elif gaps is not None:
            reason = "missing" if curve is None else "outside"
            if name in (UP, DOWN) and qwen:
                reason = "W4 proxy"
            elif not lookup:
                reason = "sparse"
            key = (name, dims, rows, reason)
            gaps[key] = gaps.get(key, 0) + est*count

    def mat(k, n, count, bf=False):
        b = 2 if bf else 1
        add(BF if bf else QMM, (k, n), m, b*(k*n+m*k)+2*m*n, 2*m*k*n, count)

    add("RmsNorm", (h,), m, 4*m*h, 0, 2*layers)
    add("DynamicQuant", (h,), m, 3*m*h, 0, 2*layers)
    # Dominant linear-attention projections; recurrence and convolution are omitted.
    mat(h, (20480 if qwen else 32768)//tp, linear)
    mat(8192//tp, h, linear)
    if qwen:
        # Gated Q plus replicated KV heads, full attention every fourth layer.
        mat(h, 2*8192//tp+512, layers-linear)
        mat(8192//tp, h, layers-linear)
    else:
        # Approximate low-rank projections for the 11 sparse attention layers.
        for k, n in [(h, 2048), (1536, 1024), (512, 2048), (1024, h)]:
            mat(k, n, layers-linear)
        mat(h, 2*12288//tp, 3)
        mat(12288//tp, h, 3)
    mat(h, experts, sparse, bf=True)
    mat(h, 2*width//tp, sparse)
    mat(width//tp, h, sparse)
    # Uniform routing. Estimate W4 expert weight reads at half size, never call them W8 hits.
    tokens = m*active_dp
    touched = experts*(1-(1-topk/experts)**tokens)/ep
    routed = tokens*topk/ep
    weights = h*width*touched*(0.5 if qwen else 1)
    groups = experts//ep
    add(UP, (h, width, groups), routed, 2*weights+routed*(h+width),
        4*routed*h*width, sparse, not qwen and routed/groups >= 128)
    add(DOWN, (width, h, groups), routed, weights+routed*(width+2*h),
        2*routed*h*width, sparse, not qwen and routed/groups >= 128)

    def comm(kind, ranks, size):
        curve = curves[kind, ranks]
        value = interpolate(curve, max(size, curve[0][0]))
        if value is None:
            raise ValueError("HCCL size outside measured range")
        return value

    sync = (layers + layers-sparse)*comm("allReduce", tp, 2*m*h)
    sync += 2*sparse*comm("alltoallv", ep, 2*routed*h)
    return [round(t, 4) for t in (global_us+sync, local_us+sync, covered)]


def build(folder):
    curves = index(folder)
    # Decode and small tail steps are tabulated individually. Large steps are interpolated.
    grid = [*range(1, 65), 128, 256, 512, 1024, 2048, 4096, 8192]
    table = {"revision": REV, "grid": grid}
    for model, dp in (("qwen", 1), ("qwen", 2), ("glm", 1)):
        rows = [compile_step(model, m, curves, dp) for m in grid]
        table[model+str(dp)] = [list(column) for column in zip(*rows)]
    return table


def gap_report(folder):
    curves = index(folder)
    for model, dp in (("qwen", 2), ("glm", 1)):
        for m in (16//dp, 8192):
            gaps = {}
            _, subtotal, _ = compile_step(model, m, curves, dp, gaps)
            print(model, "tokens per attention replica", m, "(excludes attention core and LM head)")
            for (op, dims, rows, reason), t in sorted(gaps.items(), key=lambda item: -item[1])[:5]:
                print(f"  {100*t/subtotal:5.1f}%  {op} rows={rows:g} dims={dims} {reason}")


if __name__ == "__main__" and "--gaps" in sys.argv:
    gap_report(Path(sys.argv[1]))
elif __name__ == "__main__":
    TABLE.write_bytes((json.dumps(build(Path(sys.argv[1])), indent=2)+"\n").encode())
