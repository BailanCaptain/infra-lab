"""A3 closed-loop experiments for the two public benchmark configurations in #22911."""

import json
import statistics
import sys
from dataclasses import dataclass
from itertools import combinations

from step_cost import BF, REV, TABLE, interpolate, roof
from sweep import OUTPUT, PRIMARY, holdout, load, summarize

STEPS = json.loads(TABLE.read_bytes())
if STEPS["revision"] != REV:
    raise ValueError("Refresh the A3 step table")
BUDGET = 8192
COUNTS = {
    "glm": {"8K": (16, 16, 16, 24, 32, 64, 128), "128K": (8, 8, 8)},
    "qwen": {"8K": (64, 64, 64, 64, 64, 128, 256), "128K": (32, 32, 32)},
}


@dataclass
class Request:
    start: float
    prompt_left: int
    emitted: int = 0
    first: float = 0


def schedule(prompt, output, concurrency, requests, step, continuous=True, budget=BUDGET):
    """One balanced attention replica. A request finishes prefill by producing token one."""
    if min(prompt, concurrency, requests, budget) < 1 or output < 2 or concurrency > budget:
        raise ValueError("Invalid workload or insufficient decode budget")
    now = covered = 0.0
    active, first, rest = [], [], []
    submitted = 0
    while len(rest) < requests:
        if continuous or not active:
            count = min(requests-submitted, concurrency-len(active))
            active.extend(Request(now, prompt) for _ in range(count))
            submitted += count
        pending = [r for r in active if r.prompt_left]
        decode = [r for r in active if r.emitted] if continuous or not pending else []
        # Fast-forward pure decode to the next completion, using midpoint KV context.
        repeats = 1 if pending else min(output-r.emitted for r in decode)
        free = budget-len(decode)
        chunks = []
        for r in pending:
            if not free:
                break
            take = min(free, r.prompt_left)
            chunks.append((take, prompt-r.prompt_left))
            r.prompt_left -= take
            free -= take
        contexts = [prompt+r.emitted+(repeats-1)/2 for r in decode]
        completed = [r for r in pending if not r.prompt_left]
        us, hit = step(chunks, contexts, len(completed))
        now += repeats*us
        covered += repeats*hit
        for r in completed:
            r.first = now
            r.emitted = 1
            first.append(now-r.start)
        for r in decode:
            r.emitted += repeats
            if r.emitted == output:
                rest.append((now-r.first)/(output-1))
        active = [r for r in active if r.emitted < output]
    return dict(ttft=statistics.median(first)/1000, tpot=statistics.median(rest)/1000,
                elapsed_us=now, lookup_share=covered/now)


def timing(model, dp, lookup):
    qwen = model == "qwen"
    columns = STEPS[model+str(dp)]
    vocab = 248320//4 if qwen else 154880//16

    def step(chunks, contexts, completed):
        rows = sum(n for n, _ in chunks)+len(contexts)
        base = interpolate((STEPS["grid"], columns[int(lookup)]), rows)
        hit = interpolate((STEPS["grid"], columns[2]), rows) if lookup else 0
        logits = len(contexts)+completed
        head = roof(BF, 2*(4096*vocab+logits*(4096+vocab)), 2*4096*vocab*logits) if logits else 0
        # Qwen full GQA vs GLM sparse attention (effective key window capped at top-k).
        pairs = 0
        reads = 0
        for n, prefix in chunks:
            pairs += n*(prefix+(n+1)/2) if qwen else sum_capped(prefix, n, 2048)
            reads += prefix+n
        pairs += sum(contexts) if qwen else sum(min(2048, x) for x in contexts)
        reads += sum(contexts) if qwen else sum(min(2048, x) for x in contexts)
        width, kv_bytes, layers = (2048, 1024, 15) if qwen else (1024, 512, 11)
        attention = layers*roof(BF, reads*kv_bytes+4*width*rows, 4*pairs*width)
        return base+head+attention, hit
    return step


def sum_capped(prefix, n, cap):
    ramp = min(n, max(0, cap-prefix))
    return ramp*(prefix+(ramp+1)/2)+(n-ramp)*cap


def scenario(model, length, c, requests, lookup=True, continuous=True):
    dp = min(2, c) if model == "qwen" else 1
    if model not in COUNTS or length not in ("8K", "128K") or not 1 <= c <= 64 or c % dp or requests % dp:
        raise ValueError("Only the two balanced #22911 deployments are supported")
    cards = 4 if model == "qwen" else 8
    result = schedule(8192 if length == "8K" else 131072, OUTPUT, c//dp, requests//dp,
                      timing(model, dp, lookup), continuous)
    per_card = requests*OUTPUT*1e6/result["elapsed_us"]/cards
    return (result["ttft"], result["tpot"], per_card), result["lookup_share"]


def evaluate(curves):
    results = {}
    for label, lookup, continuous in [("wave", False, False), ("schedule", False, True),
                                       ("lookup", True, False), ("both", True, True)]:
        priors, coverage, raw = {}, {}, []
        for model, workloads in COUNTS.items():
            for length, counts in workloads.items():
                prior = {}
                for i, n in enumerate(counts):
                    c = 2**i
                    prior[c], share = scenario(model, length, c, n, lookup, continuous)
                    coverage[f"{model}/{length}/{c}"] = share
                    for variant in ("base", "fused"):
                        key = (model+"-"+variant, length)
                        truth = curves[key][c]
                        raw.append(dict(stack=key[0], workload=length, target=c, predicted=prior[c],
                                        measured=truth, errors=[100*abs(x/y-1) for x, y in zip(prior[c], truth)]))
                        priors[key] = prior
        results[label] = {"raw": raw, "coverage": coverage, "prior": priors}

    results["direct"] = {"prior": {}}
    results["direct-cycle"] = {"prior": {}}
    results["both-offset"] = {"prior": results["both"]["prior"]}
    for label, data in results.items():
        method = "cycle" if label in ("direct-cycle", "both-offset") else "log"
        priors = data.pop("prior")
        runs = {}
        for k, anchors in [(3, (1, 8, 64)), (4, (1, 4, 8, 64)), (5, (1, 4, 8, 32, 64))]:
            fixed, exhaustive = [], []
            for stack in PRIMARY:
                key = (stack, "8K")
                p = priors.get(key)
                fixed.extend(r for r in holdout(curves, key, anchors, method, p) if r["target"] in (2, 16))
                for mid in combinations((2, 4, 8, 16, 32), k-2):
                    exhaustive.extend(holdout(curves, key, (1, *mid, 64), method, p))
            runs[f"matched-{k}"] = fixed
            runs[f"all-{k}"] = exhaustive
        runs["two-lengths"] = [
            r for stack in PRIMARY for length, anchors in [("8K", (1, 8, 64)), ("128K", (1, 4))]
            for r in holdout(curves, (stack, length), anchors, method, priors.get((stack, length)))]
        if "raw" in data:
            runs["raw"] = data.pop("raw")
        data["runs"] = {k: dict(summary=summarize(rows), rows=rows) for k, rows in runs.items()}
    return results


if __name__ == "__main__":
    results = evaluate(load())
    if "--json" in sys.argv:
        print(json.dumps(results, indent=2))
    else:
        print("variant  split              n   MAPE % (TTFT, TPOT, out/card)  joint hits <=1%")
        for label, data in results.items():
            for split, run in data["runs"].items():
                s = run["summary"]
                print(f"{label:14}{split:14}{s['n']:5}", *(f"{v:8.2f}" for v in s["mape"]), s["jointly"])
