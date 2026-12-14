"""Run a reproducible 5+2 calibration and blind test against a dedicated local vLLM service."""

import argparse
import hashlib
import importlib.metadata
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.request import ProxyHandler, build_opener

from sweep import GRID, OUTPUT
from validate_bench import PROMPT, freeze, process, read_run
from window import client_window, diagnose, server_window, snapshot

ANCHORS = (1, 4, 8, 32, 64)
RETAIN = ("deployment", "workload", "model_id", "tokenizer_id", "backend", "physical_cards", "dp",
          "token_budget", "max_seqs", "request_rate", "max_concurrency", "num_prompts", "completed", "failed",
          "total_input_tokens", "total_output_tokens", "duration", "median_ttft_ms", "median_tpot_ms",
          "output_throughput", "date", "ttfts", "latencies", "input_lens", "output_lens", "start_times")


def schedule(rounds):
    for phase, grid in (("anchors", ANCHORS), ("holdout", tuple(c for c in GRID if c not in ANCHORS))):
        for i in range(rounds):
            for c in (grid if i % 2 == 0 else reversed(grid)):
                yield dict(phase=phase, repeat=i+1, concurrency=c, requests=max(64, 4*c))


def plan(args):
    jobs = list(schedule(args.rounds))
    requests = sum(j["requests"] for j in jobs)
    return dict(protocol=1, method="blend", model=args.model, tokenizer=args.tokenizer or args.model,
                deployment=args.deployment, physical_cards=args.cards, dp=args.dp, port=args.port,
                jobs=jobs, requests=requests, warmup=8, input_tokens=requests*PROMPT,
                output_tokens=requests*OUTPUT)


def publish(path, data):
    # Publish only complete records. Never overwrite a previous trial.
    with tempfile.TemporaryDirectory(dir=path.parent) as scratch:
        tmp = Path(scratch)/"complete"
        tmp.write_text(json.dumps(data, indent=2, allow_nan=False), encoding="utf8")
        os.link(tmp, path)


def bench(spec, c, n, warm=False):
    with tempfile.TemporaryDirectory() as dest:
        cmd = [sys.executable, "-m", "vllm.entrypoints.cli.main", "bench", "serve",
               "--backend", "openai", "--host", "127.0.0.1",
               "--port", str(spec["port"]), "--model", spec["model"], "--tokenizer", spec["tokenizer"],
               "--dataset-name", "random", "--random-input-len", str(PROMPT), "--random-output-len", str(OUTPUT),
               "--random-range-ratio", "0", "--ignore-eos", "--seed", "41" if warm else "42",
               "--max-concurrency", str(c), "--num-prompts", str(n), "--request-rate", "inf",
               "--ready-check-timeout-sec", "0", "--num-warmups", "0", "--temperature", "0",
               "--save-result", "--save-detailed", "--result-dir", dest, "--result-filename", "trial.json",
               "--metadata", "deployment="+spec["deployment"], "workload="+("warmup" if warm else "random8192-out256-seed42"),
               "physical_cards="+str(spec["physical_cards"]), "dp="+str(spec["dp"]),
               "token_budget=8192", "max_seqs=64"]
        subprocess.run(cmd, stdout=sys.stderr, check=True)
        raw = json.loads((Path(dest)/"trial.json").read_text(encoding="utf8"))
        read_run(raw)
        if (raw["max_concurrency"] != c or raw["completed"] != n or raw["model_id"] != spec["model"]
                or raw["tokenizer_id"] != spec["tokenizer"]):
            raise ValueError("Unexpected benchmark result")
        return {k: raw[k] for k in RETAIN}


def scrape(spec):
    url = f"http://127.0.0.1:{spec['port']}/metrics"
    with build_opener(ProxyHandler({})).open(url, timeout=10) as response:
        return snapshot(response.read().decode("utf8"), spec["model"], spec["dp"])


def measure(spec, job):
    before = scrape(spec)
    record = bench(spec, job["concurrency"], job["requests"])
    after = scrape(spec)
    record["server"] = server_window(before, after, job["requests"])
    record["client"] = client_window(record)
    return record


def run(root, spec):
    root.mkdir(parents=True, exist_ok=True)
    config = root/"campaign.json"
    if config.exists():
        if json.loads(config.read_text(encoding="utf8")) != spec:
            raise ValueError("Existing campaign has different settings")
    elif any(root.iterdir()):
        raise ValueError("Use a new output directory for this campaign")
    else:
        publish(config, spec)
    for group in ("anchors", "holdout"):
        (root/group).mkdir(exist_ok=True)
    anchors, holdout, forecast = root/"anchors", root/"holdout", root/"forecast.json"
    report = root/"report.json"
    expected = {root/j["phase"]/f"c{j['concurrency']}-r{j['repeat']}.json" for j in spec["jobs"]}
    present = set(anchors.glob("*.json")) | set(holdout.glob("*.json"))
    if not forecast.exists() and (any(holdout.iterdir()) or report.exists()):
        raise ValueError("Missing frozen forecast for existing validation data")
    if present-expected or (report.exists() and expected-present):
        raise ValueError("Unexpected or missing trial files")
    warmed = frozen = False
    diagnostics = []
    for job in spec["jobs"]:
        c, phase = job["concurrency"], job["phase"]
        if phase == "holdout" and not frozen:
            freeze(anchors, forecast, verify=forecast.exists(), method=spec["method"])
            frozen = True
        path = root/phase/f"c{c}-r{job['repeat']}.json"
        if path.exists():
            record = json.loads(path.read_text(encoding="utf8"))
        else:
            if forecast.exists() and phase == "anchors":
                raise ValueError("Missing frozen calibration file")
            if not warmed:
                scrape(spec)
                bench(spec, spec["warmup"], spec["warmup"], warm=True)
                warmed = True
            print(f"{phase} C{c} round {job['repeat']}", file=sys.stderr)
            record = measure(spec, job)
            publish(path, record)
        identity, concurrency, count, _, _ = read_run(record)
        if (c != concurrency or count != job["requests"] or any(identity[k] != spec[k] for k in
                ("deployment", "physical_cards", "dp")) or identity["model_id"] != spec["model"]
                or identity["tokenizer_id"] != spec["tokenizer"]):
            raise ValueError(f"Unexpected data in {path.name}")
        diagnostics.append(dict(job, client=record["client"], server=record["server"]))
    result = process(anchors, forecast, holdout, method=spec["method"])
    result["diagnostics"] = diagnostics
    result["diagnosis"] = diagnose(result)
    result["forecast_sha256"] = hashlib.sha256(forecast.read_bytes()).hexdigest()
    if report.exists():
        if json.loads(report.read_text(encoding="utf8")) != json.loads(json.dumps(result)):
            raise ValueError("Report changed since last verification")
    else:
        publish(report, result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", required=True, help="Served model name, must match the metrics model_name")
    parser.add_argument("--tokenizer", help="Local tokenizer path if different from the served name")
    parser.add_argument("--deployment", required=True, help="Identifier for the exact deployment and build")
    parser.add_argument("--cards", type=int, required=True, help="Physical card count")
    parser.add_argument("--dp", type=int, choices=(1, 2), required=True)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--rounds", type=int, default=3)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--run", action="store_true", help="Send load to the specified local vLLM service")
    args = parser.parse_args()
    if (args.rounds < 3 or not 1 <= args.port <= 65535 or args.cards < 1 or
            not args.deployment.strip() or not args.model.strip()):
        parser.error("Need 3+ rounds, valid port, physical cards, model and deployment")
    spec = plan(args)
    if not args.run:
        print(json.dumps(spec, indent=2))
        return 0
    try:
        spec["client_version"] = importlib.metadata.version("vllm")
        if spec["client_version"].split("+")[0] != "0.30.0":
            raise ValueError("This protocol requires the vLLM 0.30.0 client")
        report = run(args.out, spec)
    except (OSError, KeyError, ValueError, ImportError, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))
    print(json.dumps({"passed": report["passed"], "worst_pct": report["individual"]["worst"],
                      "report": str(args.out/"report.json")}))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
