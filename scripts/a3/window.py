"""Attribute a closed-loop vLLM measurement window without mixing server and client clocks."""

import math
import statistics

from sweep import METRICS, OUTPUT
from validate_bench import PROMPT

TIMES = ("time_to_first_token_seconds", "request_queue_time_seconds",
         "request_prefill_time_seconds", "request_decode_time_seconds")
COUNTS = ("request_prompt_tokens", "request_generation_tokens", "request_prefill_kv_computed_tokens",
          "request_num_preemptions")
FIELDS = {f"vllm:{name}_{suffix}": (name, suffix) for name in TIMES + COUNTS for suffix in ("sum", "count")}


def snapshot(text, model, dp):
    from prometheus_client.parser import text_string_to_metric_families

    engines = {}
    for family in text_string_to_metric_families(text):
        for sample in family.samples:
            key = FIELDS.get(sample.name)
            if key is None or sample.labels.get("model_name") != model:
                continue
            engine = sample.labels.get("engine")
            if not engine or not math.isfinite(sample.value) or sample.value < 0:
                raise ValueError("Invalid vLLM engine labels or metric")
            series = engines.setdefault(engine, {})
            if key in series:
                raise ValueError("Duplicate series for a single model and engine")
            series[key] = sample.value
    if len(engines) != dp or any(len(row) != len(FIELDS) for row in engines.values()):
        raise ValueError("Incomplete vLLM metrics. Check model_name, engine count and vLLM version")
    return engines


def server_window(before, after, n):
    if before.keys() != after.keys():
        raise ValueError("Engine labels changed during measurement")
    totals = dict.fromkeys(TIMES + COUNTS, 0.0)
    traffic = {}
    for engine, start in before.items():
        diff = {key: after[engine][key]-base for key, base in start.items()}
        if any(x < 0 for x in diff.values()):
            raise ValueError("Counter reset during measurement")
        counts = {diff[key, "count"] for key in totals}
        if len(counts) != 1:
            raise ValueError("Incomplete request accounting per engine")
        requests = counts.pop()
        if (not requests.is_integer() or diff["request_prompt_tokens", "sum"] != requests*PROMPT
                or diff["request_generation_tokens", "sum"] != requests*OUTPUT):
            raise ValueError("Server and client token counts disagree")
        if diff["request_prefill_kv_computed_tokens", "sum"] != requests*PROMPT:
            raise ValueError("Unexpected prefix reuse. Run with prefix caching disabled")
        traffic[engine] = int(requests)
        for metric in totals:
            totals[metric] += diff[metric, "sum"]
    if sum(traffic.values()) != n:
        raise ValueError("Unrelated traffic or incomplete server measurement window")
    return dict(requests_per_engine=traffic, preemptions=int(totals["request_num_preemptions"]),
                mean_ms={name.removesuffix("_seconds"): 1000*totals[name]/n for name in TIMES})


def client_window(data):
    # Benchmark start_times are actual send times, after the client's semaphore.
    c, n = data["max_concurrency"], data["completed"]
    starts = data["start_times"]
    if len(starts) != n or any(not math.isfinite(t) for t in starts):
        raise ValueError("Missing or invalid send times")
    events = []
    for start, elapsed in zip(starts, data["latencies"]):
        events.extend(((start, 1), (start+elapsed, -1)))
    active = peak = 0
    for _, delta in sorted(events):
        active += delta
        peak = max(active, peak)
    if peak != c or max(t for t, _ in events)-min(starts) > data["duration"]+1e-6:
        raise ValueError("Observed request timeline inconsistent with concurrency or duration")
    order = sorted(range(n), key=starts.__getitem__)
    ttfts = [1000*data["ttfts"][i] for i in order]
    return dict(peak=peak, mean_in_flight=sum(data["latencies"])/data["duration"],
                first_wave_p50_ms=statistics.median(ttfts[:c]),
                refill_p50_ms=statistics.median(ttfts[c:]) if n > c else None,
                ttft_mean_ms=statistics.mean(ttfts))


def diagnose(report):
    """Compare phase means at unseen loads with their two bracketing controls."""
    rows = report["diagnostics"]

    def group(c):
        return [row for row in rows if row["concurrency"] == c]

    def phase(c, key):
        return statistics.median(row["server"]["mean_ms"][key] for row in group(c))

    result = {}
    for c, metrics in report["repeatability"].items():
        lo = max(i for i in report["anchors"] if i < c)
        hi = min(i for i in report["anchors"] if i > c)
        weight = (c-lo)/(hi-lo)
        differences = {}
        for name in TIMES:
            key = name.removesuffix("_seconds")
            baseline = (1-weight)*phase(lo, key) + weight*phase(hi, key)
            differences[key] = phase(c, key)-baseline
        actual = group(c)
        checks = [r for r in report["individual"]["rows"] if r["target"] == c]
        result[str(c)] = dict(
            failures=sum(not r["passed"] for r in checks),
            worst_pct=dict(zip(METRICS, map(max, zip(*(r["errors"] for r in checks))))),
            infeasible_metrics=[k for k, v in metrics.items() if not v["feasible"]],
            controls=[lo, hi], server_mean_delta_ms=differences,
            first_wave_p50_ms=statistics.median(row["client"]["first_wave_p50_ms"] for row in actual),
            refill_p50_ms=statistics.median(row["client"]["refill_p50_ms"] for row in actual),
            preemptions=sum(row["server"]["preemptions"] for row in actual))
    return result
