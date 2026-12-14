"""Evaluate public A3 reference reuse with zero target observations. Build an offline SLO explorer."""

import argparse
import json
from pathlib import Path

from accuracy import score, valid
from eval_events import load_truth
from replay import COUNTS, scenario
from sweep import GRID, METRICS, predict

SOURCE = "https://github.com/vllm-project/vllm-ascend/pull/22911"
MODELS = {
    "qwen": dict(name="Qwen3.5-397B-A17B", deployment="W4A8 · TP4 / DP2 / EP8", cards=4,
                 base="8120485", fused="b384484"),
    "glm": dict(name="GLM-5.3-Flash", deployment="W8A8 · TP16 / DP1", cards=8,
                base="0919d5906", fused="47572362f"),
}


def metrics(row, tail=False):
    return (row[3], row[4], row[2]) if tail else row[:3]


def choose(curve, ttft, tpot):
    """Select from measured settings only. Break throughput ties toward less concurrency."""
    return max((c for c, (first, nxt, _) in curve.items() if first <= ttft and nxt <= tpot),
               key=lambda c: (curve[c][2], -c), default=None)


def compare(reference, target):
    # Each base setting defines one stress case. The limits are not tuned on the target.
    rows = []
    for first, nxt, _ in reference.values():
        c = choose(reference, first, nxt)
        best = choose(target, first, nxt)
        hit = target[c][0] <= first and target[c][1] <= nxt
        rows.append(dict(limits=[first, nxt], selected=c, feasible=hit, best=best,
                         optimal=hit and target[c][2] == target[best][2]))
    return rows


def run(curves):
    raw, reuse, missing, tails = [], [], [], []
    data, decisions = {}, []
    for model, settings in MODELS.items():
        data[model] = dict(settings, workloads={})
        for length, counts in COUNTS[model].items():
            before, after = (curves[model+"-"+version, length] for version in ("base", "fused"))
            if set(before) != set(GRID[:len(counts)]) or before.keys() != after.keys():
                raise ValueError("Incomplete paired A3 grid")
            for row in (*before.values(), *after.values()):
                if (not valid(metrics(row)) or not valid(metrics(row, True))
                        or row[3] < row[0] or row[4] < row[1]):
                    raise ValueError("Invalid public measurements")
            ref = {c: metrics(v) for c, v in before.items()}
            target = {c: metrics(v) for c, v in after.items()}
            data[model]["workloads"][length] = dict(base=before, fused=after)
            for c, n in zip(GRID, counts):
                key = dict(model=model, workload=length, target=c)
                raw.append(dict(key, predicted=scenario(model, length, c, n)[0], measured=target[c]))
                reuse.append(dict(key, predicted=ref[c], measured=target[c]))
                tails.append(dict(key, predicted=metrics(before[c], True), measured=metrics(after[c], True)))
                if min(ref) < c < max(ref):
                    train = {k: v for k, v in ref.items() if k != c}
                    missing.append(dict(key, anchors=sorted(train), predicted=predict(train, c, "cycle"),
                                        measured=target[c]))
            decisions.extend(dict(r, model=model, workload=length) for r in compare(ref, target))
    return dict(source=SOURCE, data=data, metrics=METRICS, decisions=decisions,
                results={key: score(rows) for key, rows in [
                    ("operator_only", raw), ("paired", reuse), ("paired_p95", tails),
                    ("unseen_concurrency", missing),
                    ("paired_inner", [r for r in reuse if r["target"] not in (1, 64 if r["workload"] == "8K" else 4)])]})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    report = run(load_truth())
    if args.html:
        template = Path(__file__).with_suffix(".html").read_text(encoding="utf8")
        args.html.write_text(template.replace("__DATA__", json.dumps(report, allow_nan=False)), encoding="utf8")
    if args.json:
        print(json.dumps(report, allow_nan=False, indent=2))
    else:
        for name, s in report["results"].items():
            print(name, f"{s['joint']}/{s['n']}", [round(v, 2) for v in s["mape"]],
                  "worst", [round(v, 2) for v in s["worst"]])
        cases = report["decisions"]
        print("P50 stress cases", len(cases), "feasible on fused", sum(r["feasible"] for r in cases),
              "optimal", sum(r["optimal"] for r in cases), "none feasible", sum(r["best"] is None for r in cases))
