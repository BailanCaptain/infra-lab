"""Leave workloads out of A3 calibration. See docs/benchmarks/2026-12-12-a3-calibration.md."""

import csv
import json
import math
import statistics
import sys
from bisect import bisect_left
from itertools import combinations
from pathlib import Path

PRIMARY = ("qwen-base", "qwen-fused", "glm-base", "glm-fused")
FIXED = [(1, 8, 64), (1, 4, 16, 64), (1, 4, 8, 32, 64)]
METRICS = ("ttft_ms", "tpot_ms", "output_per_card")
GRID = (1, 2, 4, 8, 16, 32, 64)
OUTPUT = 256


def errors(predicted, actual):
    return [abs(p/a-1)*100 for p, a in zip(predicted, actual)]


def load():
    curves = {}
    with Path(__file__).with_name("sweeps.csv").open(encoding="utf-8-sig") as stream:
        for r in csv.DictReader(stream):
            key = (r["stack"], r["workload"])
            c = int(r["concurrency"])
            curve = curves.setdefault(key, {})
            if c in curve:
                raise ValueError((key, c))
            curve[c] = (float(r["ttft_ms"]), float(r["tpot_ms"]),
                        float(r["service_output_tps"]) / int(r["cards"]))
    return curves


def predict(train, target, method):
    """Only interpolate inside a single measured regime, never extrapolate."""
    order = sorted(train)
    j = bisect_left(order, target)
    if j == 0 or j == len(order) or target in train:
        raise ValueError("Need an unseen workload bracketed by calibration points")
    a, b = order[j-1:j+1]
    t = (target - a) / (b - a)
    if method == "log":
        t = math.log(target/a) / math.log(b/a)
        return tuple(x * (y/x)**t for x, y in zip(train[a], train[b]))
    if method == "linear":
        return tuple(x + t*(y-x) for x, y in zip(train[a], train[b]))
    if method == "cycle":
        # Affine latency vs concurrency, affine concurrency/throughput vs concurrency.
        x, y, z = train[a]
        u, v, w = train[b]
        return (x+t*(u-x), y+t*(v-y), target/((1-t)*a/z+t*b/w))
    raise ValueError(method)


def calibrate(train, target, method="log", prior=None):
    if prior is None:
        return predict(train, target, method)
    if method == "cycle":
        # Correct the missing time, including the concurrency-normalized throughput gap.
        residuals = {}
        for c, (ttft, tpot, speed) in train.items():
            a, b, rate = prior[c]
            residuals[c] = (ttft-a, tpot-b, c/speed-c/rate)
        da, db, dt = predict(residuals, target, "linear")
        a, b, rate = prior[target]
        seconds = target/rate+dt
        if min(a+da, b+db, seconds) <= 0:
            raise ValueError("Nonpositive latency after residual calibration")
        return a+da, b+db, target/seconds
    ratios = {c: tuple(a/b for a, b in zip(values, prior[c])) for c, values in train.items()}
    return tuple(x*y for x, y in zip(predict(ratios, target, method), prior[target]))


def holdout(curves, key, anchors, method="log", prior=None):
    curve = curves[key]
    train = {c: curve[c] for c in anchors}
    for c in sorted(curve.keys() - train.keys()):
        p = calibrate(train, c, method, prior)
        actual = curve[c]
        yield dict(stack=key[0], workload=key[1], anchors=anchors, target=c,
                   predicted=p, measured=actual,
                   errors=errors(p, actual))


def summarize(rows):
    errors = [r["errors"] for r in rows]
    by_metric = list(zip(*errors))
    return dict(n=len(errors), mape=list(map(statistics.mean, by_metric)),
                worst=list(map(max, by_metric)),
                within=[sum(x <= 1+1e-10 for x in col) for col in by_metric],
                jointly=sum(max(row) <= 1+1e-10 for row in errors))


def experiments(curves):
    def main(sets, method):
        return [r for stack in PRIMARY for points in sets
                for r in holdout(curves, (stack, "8K"), points, method)]

    for points in FIXED:
        k = len(points)
        # Enumerate all interior splits, with both boundaries always observed.
        sets = [(1, *mid, 64) for mid in combinations((2, 4, 8, 16, 32), k-2)]
        yield f"fixed-{k}", main([points], "log")
        # Stronger, more expensive control: historical pre-fusion curve at ALL seven settings.
        yield f"prior-{k}", [r for model in ("qwen", "glm")
                             for r in holdout(curves, (model+"-fused", "8K"), points,
                                              prior=curves[model+"-base", "8K"])]
        for method in ("log", "linear", "cycle"):
            yield f"all-{method}-{k}", main(sets, method)

    # Same test settings at all budgets, adding C4 then C32. No endpoint extrapolation.
    for anchors in (FIXED[0], (1, 4, 8, 64), FIXED[2]):
        yield f"matched-{len(anchors)}", [
            r for r in main([anchors], "log") if r["target"] in (2, 16)]

    # Five observations across both lengths, three short and two long.
    yield "two-lengths-5", main([FIXED[0]], "log") + [
        r for stack in PRIMARY for r in holdout(curves, (stack, "128K"), (1, 4))]
    for key in [("ds41", "1K"), ("glm-pd", "32K"), ("kimi", "short"), ("kimi", "80K")]:
        order = sorted(curves[key])
        for k in range(3, len(order)):
            splits = [(order[0], *mid, order[-1]) for mid in combinations(order[1:-1], k-2)]
            yield f"{key[0]}-{key[1]}-{k}", [r for a in splits for r in holdout(curves, key, a)]


if __name__ == "__main__":
    rows = dict(experiments(load()))
    if "--json" in sys.argv:
        print(json.dumps({"metrics": METRICS,
                          "runs": {k: dict(summary=summarize(v), rows=v) for k, v in rows.items()}}, indent=2))
    else:
        print("experiment          n    MAPE (%) TTFT TPOT out/card    worst (%)      within 1%   joint")
        for name, result in rows.items():
            s = summarize(result)
            print(f"{name:18} {s['n']:3}", *(f"{v:6.2f}" for v in s["mape"] + s["worst"]),
                  str(s["within"]).rjust(15), s["jointly"])
