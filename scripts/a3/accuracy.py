"""Three-percent A3 acceptance checks. No access to validation data during prediction."""

import argparse
import json
import math
import statistics
from itertools import combinations

from sweep import GRID, METRICS, OUTPUT, PRIMARY, errors, load, predict

LIMIT = 3.0


def within(e):
    return e <= LIMIT + 1e-10


def valid(values):
    return len(values) == 3 and all(type(x) in (float, int) and math.isfinite(x) and x > 0 for x in values)


def forecast(train, target, dp, method="ramp"):
    """Experimental model for one 8192-token prompt per prefill budget, 256 outputs."""
    if (type(dp) is not int or dp not in (1, 2) or 1 not in train or not 3 <= len(train) <= 5 or
            any(type(c) is not int or c not in GRID for c in (*train, target)) or
            not all(map(valid, train.values()))):
        raise ValueError("Need C1 and 2-4 other valid anchors on the A3 grid, DP1 or DP2")
    first, next_ms, rate = predict(train, target, "cycle")
    # Approximate half the competing prompts ahead of a typical request.
    ramp = train[1][0] * (1 + (target-1)/(2*dp))
    plateau = statistics.median(train[c][0] for c in sorted(train)[-3:])
    ttft = min(ramp, plateau)
    if method == "blend":
        if len(train) != 5 or max(GRID) not in train:
            raise ValueError("Blend needs five anchors including C1 and C64")
        # Smooth the abrupt knee using an independent estimate of the high-load level.
        # These are empirical assumptions, not a queueing identity.
        high = statistics.median(v[0] for c, v in train.items() if c >= 4*dp)
        x = (target-1)/(2*dp)
        smooth = train[1][0] + (high-train[1][0])*x*x/(1+x*x)
        ttft = (ttft+smooth)/2
    elif method != "ramp":
        raise ValueError("Unknown forecast method")
    # Preserve the interpolated request latency proxy, not an identity between quantiles.
    tpot = next_ms + (first-ttft)/(OUTPUT-1)
    result = (ttft, tpot, rate)
    if not valid(result):
        raise ValueError("Inconsistent cycle time, measure this target")
    return result


def score(rows):
    if not rows:
        raise ValueError("No validation targets")
    detail = []
    for row in rows:
        if not valid(row["predicted"]) or not valid(row["measured"]):
            raise ValueError("Expected three positive, finite metrics")
        e = errors(row["predicted"], row["measured"])
        detail.append(dict(row, errors=e, passed=within(max(e))))
    cols = list(zip(*(r["errors"] for r in detail)))
    hits = sum(r["passed"] for r in detail)
    return dict(n=len(rows), joint=hits, passed=hits == len(rows), mape=list(map(statistics.mean, cols)),
                worst=list(map(max, cols)), within=[sum(map(within, col)) for col in cols], rows=detail)


def repeatability(values):
    if len(values) < 2 or not all(math.isfinite(v) and v > 0 for v in values):
        raise ValueError("Need repeated positive measurements")
    lo, hi = min(values), max(values)
    floor = 100 * (hi-lo)/(hi+lo)
    return dict(observed=values, median=statistics.median(values), best_constant=2*lo*hi/(lo+hi),
                minimax_error=floor, feasible=within(floor))


def repeats():
    # #22911, throughput only. #22165, r91 stable_stage means, not P50.
    glm = repeatability([x/8 for x in (200.12, 222.12, 221.44)])
    ds = []
    for case, c, a, b in [
        ("D1", 1152, (65389.8, 30.5, 12258.43), (65324.3, 30.4, 12230.55)),
        ("D2", 144, (1384.1, 20, 7079.03), (1374.1, 20, 6800.12)),
        ("full-pd", 96, (5809.6, 18.6, 3866.46), (5650.9, 18.8, 3810.55)),
    ]:
        ds.append(dict(case=case, target=c, predicted=(*a[:2], a[2]/16), measured=(*b[:2], b[2]/16)))
    return {"22911-glm-base-C32-output-per-card": glm, "22165-r91-round1-vs-round2-means": score(ds)}


def candidate(row, curves, method="ramp"):
    stack = row["stack"]
    curve = curves[stack, "8K"]
    anchors = row["anchors"]
    train = {c: curve[c] for c in anchors}
    target = row["target"]
    p = forecast(train, target, 2 if stack.startswith("qwen") else 1, method)
    return dict(stack=stack, anchors=anchors, target=target, predicted=p, measured=curve[target])


def public_report():
    # Only the public simulator comparison needs the Node runtime and operator tables.
    from eval_events import evaluate

    runs = evaluate()
    curves = load()
    comparisons = {}
    for split in ("fixed-3", "fixed-4", "fixed-5", "matched-5"):
        for method in ("direct", "events", "scaled"):
            rows = runs[f"{split}/{method}"]["rows"]
            comparisons[f"{split}/{method}"] = score([
                dict(r, measured=r["measured"][:3], predicted=r["predicted"][:3]) for r in rows])
        comparisons[f"{split}/ramp"] = score([candidate(r, curves) for r in rows])
        if split.endswith("-5"):
            comparisons[f"{split}/blend"] = score([candidate(r, curves, "blend") for r in rows])
    # Check every anchored five-point split, keeping the same target across methods.
    control, alternative = [], []
    for stack in PRIMARY:
        curve = curves[stack, "8K"]
        for mid in combinations(GRID[1:-1], 3):
            anchors = (1, *mid, 64)
            train = {c: curve[c] for c in anchors}
            for c in sorted(curve.keys() - train.keys()):
                row = dict(stack=stack, anchors=anchors, target=c, measured=curve[c],
                           predicted=predict(train, c, "cycle"))
                control.append(row)
                alternative.append(candidate(row, curves))
    comparisons["all-5/direct"] = score(control)
    comparisons["all-5/ramp"] = score(alternative)
    comparisons["all-5/blend"] = score([candidate(r, curves, "blend") for r in control])
    return dict(metrics=METRICS, limit_pct=LIMIT, passed=comparisons["all-5/blend"]["passed"],
                comparisons=comparisons, repeats=repeats())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--check", action="store_true", help="exit 1 on any five-point miss by blend")
    args = parser.parse_args()
    report = public_report()
    if args.json:
        print(json.dumps(report, indent=2, allow_nan=False))
    else:
        print("split/method        MAPE TTFT/TPOT/card     worst TTFT/TPOT/card   joint <=3%")
        for name, run in report["comparisons"].items():
            print(f"{name:18}", *(f"{v:7.3f}" for v in run["mape"] + run["worst"]),
                  f"  {run['joint']}/{run['n']}")
        print("Five-point gate:", "PASS" if report["passed"] else "FAIL")
    if args.check and not report["passed"]:
        raise SystemExit(1)
