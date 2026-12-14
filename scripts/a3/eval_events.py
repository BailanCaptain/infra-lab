"""Compare the event simulator with the previous fixed-target experiments on #22911."""

import csv
import json
import subprocess
import sys
from pathlib import Path

from active import FIXED_ORDER, GRID, errors
from replay import COUNTS, OUTPUT, scenario
from sweep import PRIMARY, calibrate, load, summarize

HERE = Path(__file__).resolve().parent


def load_truth():
    curves = load()
    truth = {}
    with (HERE / "tails.csv").open(encoding="utf8") as f:
        for row in csv.DictReader(f):
            key = row["stack"], row["workload"]
            c = int(row["concurrency"])
            series = truth.setdefault(key, {})
            if c in series:
                raise ValueError((key, c))
            series[c] = (*curves[key][c], float(row["ttft_p95_ms"]), float(row["tpot_p95_ms"]))
    for stack in PRIMARY:
        for length in ("8K", "128K"):
            if truth[stack, length].keys() != curves[stack, length].keys():
                raise ValueError("Incomplete P95 measurements")
    return truth


def simulate(cases):
    proc = subprocess.run(["node", "--import", "tsx", "scripts/a3/events.ts", "--bench"],
                          input=json.dumps(list(cases.values())), cwd=HERE.parents[1],
                          text=True, stdout=subprocess.PIPE, check=True)
    results = json.loads(proc.stdout)
    if len(results) != len(cases):
        raise ValueError("Missing simulation results")
    des = {}
    for (key, length, c), result in zip(cases, results):
        tt, tp = result["ttftMs"], result["tpotMs"]
        des.setdefault((key, length), {})[c] = (tt["p50"], tp["p50"], result["outputPerCard"],
                                                 tt["p95"], tp["p95"])
    return des


def priors(truth):
    cases = {(model, length, c): dict(stack=model+"-base", input=8192 if length == "8K" else 131072,
                                      output=OUTPUT, requests=n, concurrency=c)
             for model, workloads in COUNTS.items() for length, counts in workloads.items()
             for c, n in zip(GRID, counts)}
    raw = simulate(cases)
    old, scaled = {}, {}
    for (model, length, c), case in cases.items():
        old.setdefault((model, length), {})[c] = scenario(model, length, c, case["requests"])[0]
        a, b = raw[model, length][1][:2]
        for variant in ("base", "fused"):
            stack = model+"-"+variant
            # C1 is always observed, including for the two-length split.
            tt, tp = truth[stack, length][1][:2]
            scaled[stack, length, c] = dict(case, stack=stack, phaseScale=dict(prefill=tt/a, decode=tp/b))
    return old, raw, simulate(scaled)


def estimate(curve, target, anchors, prior):
    train = {c: curve[c][:3] for c in anchors}
    p = {c: vals[:3] for c, vals in prior.items()} if prior else None
    center = calibrate(train, target, "cycle", p)
    if prior and len(prior[target]) == 3:
        return center
    # P95 is calibrated separately, using only P95 observations at the same anchors.
    tails = {c: (*curve[c][3:], curve[c][2]) for c in anchors}
    q = {c: (*v[3:], v[2]) for c, v in prior.items()} if prior else None
    return (*center, *calibrate(tails, target, "cycle", q)[:2])


def evaluate():
    truth = load_truth()
    old, des, scaled = priors(truth)
    runs = {}

    def record(name, pred):
        actual = curve[target][:len(pred)]
        runs.setdefault(name, []).append(dict(stack=stack, workload=length, target=target, anchors=anchors,
                                              predicted=pred, measured=actual, errors=errors(pred, actual)))

    for (stack, length), curve in truth.items():
        key = stack.split("-")[0], length
        for target in curve:
            anchors = ()
            record("raw/previous", old[key][target])
            record("raw/events", des[key][target])
            if target in (min(curve), max(curve)):
                continue
            anchors = (1,)
            record("c1/events", des[key][target])
            record("c1/scaled", scaled[stack, length][target])
            splits = {"two-lengths": (1, 8, 64) if length == "8K" else (1, 4)}
            if length == "8K":
                order = tuple(c for c in FIXED_ORDER if c != target)
                for k in (3, 4, 5):
                    splits[f"fixed-{k}"] = order[:k]
                if target in (2, 16):
                    splits["matched-5"] = order[:5]
            for name, anchors in splits.items():
                if target in anchors:
                    continue
                for method, prior in [("direct", None), ("previous", old[key]), ("events", des[key]),
                                      ("scaled", scaled[stack, length])]:
                    record(f"{name}/{method}", estimate(curve, target, anchors, prior))
    return {k: dict(summary=summarize(rows),
                    joint3=sum(max(r["errors"][:3]) <= 1+1e-10 for r in rows), rows=rows)
            for k, rows in runs.items()}


if __name__ == "__main__":
    runs = evaluate()
    if "--json" in sys.argv:
        print(json.dumps(runs, indent=2))
    else:
        print("split/method              n  TTFT50  TPOT50 perCard  TTFT95  TPOT95  joint3<=1%")
        for name, run in sorted(runs.items()):
            s = run["summary"]
            vals = "".join(f"{v:8.2f}" for v in s["mape"])
            print(f"{name:24}{s['n']:3}{vals:40} {run['joint3']}")
