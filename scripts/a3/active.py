"""Sequential A3 calibration. The selector sees only completed measurements and the candidate grid."""

import json
import math
import statistics
import sys
from itertools import combinations
from pathlib import Path

from replay import COUNTS
from sweep import GRID, METRICS, OUTPUT, PRIMARY, errors, load, predict, summarize

FIXED_ORDER = (1, 64, 8, 4, 32, 16, 2)
POLICIES = ("fixed", "spread", "disagreement", "per_second")


def recommend(measured, requests, cards, output, policy="disagreement"):
    """Rank available concurrency levels. Input metrics are ms, ms and output tok/s/card."""
    if policy not in POLICIES or len(requests) < 2 or not measured.keys() <= requests.keys():
        raise ValueError("Invalid policy, grid or measurement key")
    if policy == "fixed" and not requests.keys() <= set(GRID):
        raise ValueError("The fixed baseline is defined only on the benchmark grid")
    if not all(type(x) is int and x > 0 for x in [*requests, *requests.values(), cards, output]):
        raise ValueError("Expected positive integer concurrencies, request counts, cards and output length")
    for values in measured.values():
        if not isinstance(values, (tuple, list)) or len(values) != 3 or not all(
                type(v) in (int, float) and math.isfinite(v) and v > 0 for v in values):
            raise ValueError("Expected positive finite TTFT, TPOT and per-card output")
    remaining = sorted(requests.keys() - measured.keys())
    if not remaining:
        return None
    for edge in (min(requests), max(requests)):
        if edge not in measured:
            return dict(next=edge, reason="boundary")
    if policy == "fixed":
        return dict(next=next(c for c in FIXED_ORDER if c in remaining), reason="fixed")

    def rank(c):
        linear = predict(measured, c, "cycle")
        power = predict(measured, c, "log")
        gap = [abs(math.log(a/b)) for a, b in zip(linear, power)]
        seconds = requests[c]*output/(cards*math.sqrt(linear[2]*power[2]))
        distance = min(abs(math.log2(c/x)) for x in measured)
        score = distance if policy == "spread" else max(gap)
        if policy == "per_second":
            score /= seconds
        return dict(next=c, reason=policy, score=score, distance=distance,
                    estimated_seconds=seconds, log_gaps=gap, cycle=linear, power=power)

    return max(map(rank, remaining), key=lambda r: (r["score"], r["distance"], -r["next"]))


def trace(pool, read, cards, policy, steps):
    measured = {}
    for _ in range(min(steps, len(pool))):
        decision = recommend(measured, pool, cards, OUTPUT, policy)
        c = decision["next"]
        measured[c] = read(c)
        yield decision


def grade(stack, curve, target, anchors, counts, cards):
    pred = predict({c: curve[c] for c in anchors}, target, "cycle")
    seconds = sum(counts[c]*OUTPUT/(cards*curve[c][2]) for c in anchors)
    return dict(stack=stack, target=target, anchors=anchors, predicted=pred, measured=curve[target],
                errors=errors(pred, curve[target]), seconds=seconds)


def run(curves):
    rows = {}
    examples = {}
    for stack in PRIMARY:
        model = stack.split("-")[0]
        curve = curves[stack, "8K"]
        cards = 4 if model == "qwen" else 8
        counts = dict(zip(GRID, COUNTS[model]["8K"]))
        examples[stack] = {p: list(trace(counts, curve.__getitem__, cards, p, 5)) for p in POLICIES}
        for target in GRID[1:-1]:
            pool = {c: n for c, n in counts.items() if c != target}
            # Finish all decisions before using the target or scoring measured wall time.
            orders = {p: [r["next"] for r in trace(pool, curve.__getitem__, cards, p, len(pool))]
                      for p in POLICIES}
            # Any cycle interpolant reduces to its two closest bracketing measurements.
            pairs = (grade(stack, curve, target, [a, b], counts, cards)
                     for a, b in combinations(pool, 2) if a < target < b)
            rows.setdefault("oracle-any-pair", []).append(min(pairs, key=lambda r: max(r["errors"])))
            for k in (3, 4, 5):
                for policy, order in orders.items():
                    row = grade(stack, curve, target, order[:k], counts, cards)
                    rows.setdefault(f"{policy}-{k}", []).append(row)
                # Equal-time replay: only completed prefixes count. No skipping expensive probes.
                budget = rows[f"fixed-{k}"][-1]["seconds"]
                for policy, order in orders.items():
                    elapsed = 0
                    done = []
                    for c in order:
                        elapsed += counts[c]*OUTPUT/(cards*curve[c][2])
                        if elapsed > budget+1e-8:
                            break
                        done.append(c)
                    row = grade(stack, curve, target, done, counts, cards)
                    row["budget"] = budget
                    rows.setdefault(f"time-{policy}-{k}", []).append(row)

                # Hindsight upper bound on joint hits for this interpolator, never used for selection.
                options = (grade(stack, curve, target, [1, 64, *mid], counts, cards)
                           for mid in combinations(sorted(pool.keys() - {1, 64}), k-2))
                rows.setdefault(f"oracle-{k}", []).append(min(options, key=lambda r: max(r["errors"])))

        matched = {c: n for c, n in counts.items() if c not in (2, 16)}
        for policy in POLICIES:
            order = [r["next"] for r in trace(matched, curve.__getitem__, cards, policy, 5)]
            for k in (3, 4, 5):
                for target in (2, 16):
                    rows.setdefault(f"matched-{policy}-{k}", []).append(
                        grade(stack, curve, target, order[:k], counts, cards))
    return examples, rows


def report(rows):
    return dict(**summarize(rows), joint2=sum(max(r["errors"]) <= 2+1e-10 for r in rows),
                mean_points=statistics.mean(len(r["anchors"]) for r in rows),
                mean_seconds=statistics.mean(r["seconds"] for r in rows))


def from_file(path):
    data = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    measured = {int(c): x for c, x in data["measured"].items()}
    counts = {int(c): n for c, n in data["requests"].items()}
    return {p: recommend(measured, counts, data["cards"], data["output_tokens"], p)
            for p in ("spread", "disagreement", "per_second")}


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] != "--json":
        print(json.dumps(from_file(sys.argv[1]), indent=2))
    else:
        examples, results = run(load())
        if "--json" in sys.argv:
            print(json.dumps(dict(metrics=METRICS, examples=examples,
                                  results={k: dict(summary=report(v), rows=v) for k, v in results.items()}),
                             indent=2))
        else:
            print("policy                       n   MAPE %: first, next, output    <=1% <=2%   probes   seconds")
            for key, rows in results.items():
                s = report(rows)
                print(f"{key:28} {s['n']:2}", *(f"{x:8.2f}" for x in s["mape"]),
                      f"{s['jointly']:5} {s['joint2']:4} {s['mean_points']:8.2f} {s['mean_seconds']:9.1f}")
