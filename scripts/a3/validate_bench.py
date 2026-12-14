"""Predict before reading held-out vLLM v0.30.0 bench serve --save-detailed results."""

import argparse
import datetime
import hashlib
import json
import math
import statistics
from pathlib import Path

from accuracy import LIMIT, forecast, repeatability, score, valid
from sweep import GRID, METRICS, OUTPUT

PROMPT = 8192


def integer(value):
    if isinstance(value, str) and value.isascii() and value.isdecimal():
        return int(value)
    if type(value) is not int:
        raise ValueError("Expected an integer")
    return value


def read_run(data):
    identity = {k: data[k] for k in ("deployment", "workload", "model_id", "tokenizer_id", "backend")}
    if not all(isinstance(s, str) and s.strip() for s in identity.values()):
        raise ValueError("Missing model, deployment or workload identity")
    cards, dp = integer(data["physical_cards"]), integer(data["dp"])
    identity.update(physical_cards=cards, dp=dp)
    if (cards < 1 or dp not in (1, 2) or integer(data["token_budget"]) != PROMPT or
            integer(data["max_seqs"]) != 64 or data["request_rate"] != "inf" or
            data.get("ramp_up_strategy") is not None):
        raise ValueError("Expected DP1/2, 8192 budget, max_seqs=64 and unlimited closed-loop traffic")
    c, n = integer(data["max_concurrency"]), integer(data["num_prompts"])
    if (c not in GRID or n < c or integer(data["completed"]) != n or integer(data["failed"]) != 0 or
            integer(data["total_input_tokens"]) != PROMPT*n or integer(data["total_output_tokens"]) != OUTPUT*n
            or len(data["input_lens"]) != n or len(data["output_lens"]) != n
            or any(x != PROMPT for x in data["input_lens"]) or any(x != OUTPUT for x in data["output_lens"])):
        raise ValueError("Incomplete, failed, variable-length or off-grid run")
    duration = data["duration"]
    ttft, latency = data["ttfts"], data["latencies"]
    if (type(duration) not in (float, int) or not math.isfinite(duration) or duration <= 0 or
            not isinstance(ttft, list) or not isinstance(latency, list) or len(ttft) != n or len(latency) != n or
            any(not valid((t, end, end-t)) or end > duration for t, end in zip(ttft, latency))):
        raise ValueError("Invalid request timing")
    # vLLM uses seconds for detailed latencies and milliseconds for summary quantiles.
    measured = (1000*statistics.median(ttft),
                1000*statistics.median((end-t)/(OUTPUT-1) for t, end in zip(ttft, latency)),
                n*OUTPUT/duration)
    published = (data["median_ttft_ms"], data["median_tpot_ms"], data["output_throughput"])
    if not valid(published) or not all(math.isclose(x, y, rel_tol=1e-6) for x, y in zip(measured, published)):
        raise ValueError("Reported metrics disagree with raw timing or token counts")
    stamp = datetime.datetime.strptime(data["date"], "%Y%m%d-%H%M%S")
    return identity, c, n, stamp, (*measured[:2], measured[2]/cards)


def collect(folder):
    identity, counts, runs = None, {}, {}
    fingerprints = []
    for path in sorted(Path(folder).glob("*.json")):
        try:
            raw = path.read_bytes()
            fingerprints.append(hashlib.sha256(raw).hexdigest())
            current, c, n, stamp, sample = read_run(json.loads(raw.decode("utf-8-sig")))
        except (KeyError, ValueError, TypeError, OverflowError) as exc:
            raise ValueError(f"{path.name}: {exc}") from exc
        if identity is not None and identity != current:
            raise ValueError(f"{path.name}: mixed deployments or workloads")
        identity = current
        group = runs.setdefault(c, {})
        if counts.setdefault(c, n) != n or stamp in group:
            raise ValueError(f"{path.name}: inconsistent counts or duplicate run at C{c}")
        group[stamp] = sample
    if not runs or any(len(group) < 3 for group in runs.values()):
        raise ValueError("Need at least three dated runs per concurrency")
    medians = {c: tuple(map(statistics.median, zip(*group.values()))) for c, group in runs.items()}
    return identity, counts, runs, medians, sorted(fingerprints)


def freeze(anchors, plan, *, verify=False, method="ramp"):
    identity, counts, train, medians, hashes = collect(anchors)
    if 1 not in train or 64 not in train or not 3 <= len(train) <= 5:
        raise ValueError("Need 3-5 distinct calibration points including C1 and C64")
    predicted = {c: forecast(medians, c, identity["dp"], method) for c in GRID if c not in train}
    result = dict(identity=identity, metrics=METRICS, limit_pct=LIMIT, anchors=medians,
                  anchor_requests=counts, anchor_rounds={c: len(g) for c, g in train.items()},
                  anchor_sha256=hashes, predicted=predicted, passed=None)
    if method != "ramp":  # Keep previously frozen ramp files readable.
        result["method"] = method
    frozen = json.dumps(result, sort_keys=True, indent=2, allow_nan=False)
    if not verify:
        with Path(plan).open("x", encoding="utf-8") as stream:
            stream.write(frozen)
        return result
    if Path(plan).read_text(encoding="utf-8") != frozen:
        raise ValueError("Calibration data, predictions or evaluation settings differ from frozen plan")
    return result


def process(anchors, plan, holdout=None, *, method="ramp"):
    result = freeze(anchors, plan, verify=holdout is not None, method=method)
    if holdout is None:
        return result
    predicted = result["predicted"]
    other, counts, test, observed, test_hashes = collect(holdout)
    if other != result["identity"] or predicted.keys() != test.keys():
        raise ValueError("Must test all and only unseen concurrencies on the same deployment and workload")
    individual = score([dict(target=c, date=stamp.isoformat(), predicted=predicted[c], measured=v)
                        for c in predicted for stamp, v in sorted(test[c].items())])
    typical = score([dict(target=c, predicted=p, measured=observed[c]) for c, p in predicted.items()])
    variability = {c: {k: repeatability(col) for k, col in zip(METRICS, zip(*test[c].values()))}
                   for c in predicted}
    result.update(passed=individual["passed"], validation_requests=counts, validation_sha256=test_hashes,
                  individual=individual,
                  medians=typical, repeatability=variability)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("anchors", type=Path, help="Directory of calibration JSON files")
    parser.add_argument("plan", type=Path, help="Forecast file outside both input directories. Created once.")
    parser.add_argument("--holdout", type=Path, help="Separate directory of validation JSON files")
    parser.add_argument("--method", choices=("ramp", "blend"), default="ramp")
    args = parser.parse_args()
    try:
        report = process(args.anchors, args.plan, args.holdout, method=args.method)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(json.dumps(report, indent=2, allow_nan=False))
    if report["passed"] is False:
        raise SystemExit(1)
