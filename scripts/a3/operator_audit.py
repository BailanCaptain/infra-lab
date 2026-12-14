"""Compare forward traces with the pinned A3 operator tables, never serving metrics.

Usage: python scripts/a3/operator_audit.py <msmodeling checkout> [--json]
The trace files do not identify a fully reproducible hardware/software deployment.
The same shape can occur in both datasets. This is an audit, not a holdout test.
"""
import argparse
import json
import math
import statistics
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path

from build_profile import INVENTORY, REV, load, read_csv


def union(intervals):
    """Measure the union of half-open intervals in integral nanoseconds."""
    total = 0
    end = None
    for a, b in sorted(intervals):
        if end is None or a >= end:
            total += b - a
        elif b > end:
            total += b - end
        end = max(end, b) if end is not None else b
    return total


def nanos(value):
    # Epoch timestamps have more digits than a binary float can preserve.
    ns = Decimal(value.strip()) * 1000
    if not ns.is_finite() or ns != ns.to_integral_value():
        raise ValueError(f"Expected timestamps with nanosecond precision: {value!r}")
    return int(ns)


def timeline(rows):
    groups = defaultdict(list)
    for row in rows:
        a = nanos(row["Start Time(us)"])
        dt = nanos(row["Duration(us)"])
        if dt <= 0:
            raise ValueError("Trace contains a non-positive duration")
        core = row["Accelerator Core"]
        kind = {"AI_CPU": "aicpu", "COMMUNICATION": "comm"}.get(core, "other")
        groups[kind].append((a, a + dt))
    if not groups:
        raise ValueError("Empty trace")
    cpu, comm, other = (groups[k] for k in ("aicpu", "comm", "other"))
    device = other + comm
    full = device + cpu
    span = max(b for _, b in full) - min(a for a, _ in full)
    busy = union(full)
    total = sum(b - a for a, b in full)
    return dict(tasks=len(full), sumMs=total / 1e6, spanMs=span / 1e6,
                busyMs=busy / 1e6, gapMs=(span - busy) / 1e6,
                duplicateMs=(total - busy) / 1e6,
                aicpuMs=union(cpu) / 1e6, commMs=union(comm) / 1e6,
                aicpuOverlapMs=(union(cpu) + union(device) - busy) / 1e6,
                commOverlapOtherMs=(union(comm) + union(other) - union(device)) / 1e6)


def signature(name, row):
    return (name, *(row[side + " " + field].strip().strip('"')
                    for side in ("Input", "Output")
                    for field in ("Shapes", "Data Types", "Formats")))


def index(folder, paths, needed):
    by_version = defaultdict(lambda: defaultdict(list))
    for path in paths:
        if "/vllm_ascend/" not in path or Path(path).stem not in needed:
            continue
        name = Path(path).stem
        version = Path(path).parent.name
        records = load(folder, version, name)
        if "Token Count" in records.fieldnames:  # No tensor metadata.
            continue
        if "Average Duration(us)" not in records.fieldnames:
            continue  # Omit profiling-only exports. They may include these same traces.
        for row in records:
            key = signature(name, row)
            us = float(row["Average Duration(us)"] or 0)
            if key in needed[name] and math.isfinite(us) and us > 0:
                by_version[version][key].append(us)
    return {v: {k: statistics.median(t) for k, t in costs.items()}
            for v, costs in sorted(by_version.items())}


def coverage(rows, table):
    # An exact tensor signature does not imply equal routing, sequence lengths,
    # cache occupancy, kernel launch mode or software stack.
    gaps = Counter()
    total = matched = errors = 0
    n = 0
    for row in rows:
        if row["Accelerator Core"] in ("AI_CPU", "COMMUNICATION"):
            continue
        us = nanos(row["Duration(us)"]) / 1000
        total += us
        est = table.get(signature(row["Type"], row))
        if est is None:
            gaps[row["Type"]] += us
            continue
        matched += us
        errors += abs(us - est)
        n += 1
    return dict(matched=n, matchedMs=round(matched / 1000, 6),
                totalMs=round(total / 1000, 6),
                timePct=round(100 * matched / total, 3) if total else None,
                wapePct=round(100 * errors / matched, 3) if matched else None,
                missingMs={k: round(t / 1000, 3) for k, t in gaps.most_common(5)})


def audit(folder):
    paths = [r["relative_path"] for r in read_csv(INVENTORY.read_bytes()) if r["revision"] == REV]
    traces = {Path(p).stem: list(load(folder, "forward_pass_traces", Path(p).stem))
              for p in paths if "/forward_pass_traces/" in p}
    needed = defaultdict(set)
    for rows in traces.values():
        for row in rows:
            op = row["Type"]
            needed[op].add(signature(op, row))
    tables = index(folder, paths, needed)
    return {name: dict(**timeline(rows),
                       versions={v: coverage(rows, table) for v, table in tables.items()})
            for name, rows in traces.items()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    report = audit(args.folder)
    if args.json:
        print(json.dumps(dict(revision=REV, traces=report), indent=2, allow_nan=False))
    else:
        for name, times in report.items():
            print(name, "ms", *(f"{k[:-2]}={t:.2f}" for k, t in times.items() if k.endswith("Ms")))
            for v, stats in times["versions"].items():
                print(f'  {v.split("_")[0]} tensor coverage {stats["timePct"]}% '
                      f'WAPE {stats["wapePct"]}%  uncovered ms {stats["missingMs"]}')
