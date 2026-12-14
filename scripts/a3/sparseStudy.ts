import { type Batch, batchRows, type Clock } from "../../src/sim/pareto/a3/events";
import { type Curve, kernelSources, resolveCurve } from "../../src/sim/pareto/a3/kernels";
import raw from "../../src/sim/pareto/a3/kernels.json";
import type { StepBill } from "../../src/sim/pareto/a3/operatorClock";

const curves = raw.curves as unknown as Record<string, Curve[]>;
const sameSource = (key: string, id: number) => curves[key]?.filter(([source]) => source === id) ?? [];

/** Every evaluation label comes from a multi-sequence table. All
 * predictors see ONLY the single-sequence table of that same version.
 * The source tensors give total Q and B, not actual per-request lengths.
 * Divisibility is necessary for equal length, never proof of it. */
function holdoutGroups() {
  const points = [];
  for (const [key, series] of Object.entries(curves)) {
    if (!key.startsWith("sparseBatch:")) continue;
    const parts = key.split(":").slice(1).map(Number);
    const [heads, width, k, b] = parts as [number, number, number, number];
    for (const [source, axis, label] of series) {
      const single = sameSource(["sparsePrefill", heads, width, k].join(":"), source);
      for (const [index, total] of axis.entries()) {
        const mean = total / b;
        const packed = resolveCurve(single, total)?.us;
        const unit = resolveCurve(single, mean)?.us;
        points.push({
          source,
          version: kernelSources[source]!.version,
          heads,
          width,
          k,
          b,
          total,
          mean,
          observedUs: label[index]!,
          packed: packed ?? null,
          sum: unit ? unit * b : null,
          capped: packed ? (packed * Math.min(k, mean)) / Math.min(k, total) : null,
        });
      }
    }
  }
  return points;
}
type Shape = ReturnType<typeof holdoutGroups>[number];
function aggregate(points: Shape[]) {
  return (["packed", "sum", "capped"] as const).map((method) => {
    const errors = points
      .flatMap((p) => (p[method] === null ? [] : [100 * Math.abs(p[method] / p.observedUs - 1)]))
      .sort((a, b) => a - b);
    const n = errors.length;
    if (!n) return { method, n };
    const quantile = (q: number) => {
      const x = q * (n - 1),
        i = Math.floor(x);
      return errors[i]! + (errors[Math.ceil(x)]! - errors[i]!) * (x - i);
    };
    return {
      method,
      n,
      mean: errors.reduce((a, b) => a + b, 0) / n,
      median: quantile(0.5),
      p95: quantile(0.95),
      worst: errors[n - 1]!,
      pass: errors.filter((x) => x <= 3).length,
    };
  });
}
export function sparseShapeStudy() {
  const rows = holdoutGroups();
  const common = rows.filter((r) => r.sum && r.packed);
  const short = common.filter((r) => r.mean < r.k);
  return {
    total: rows.length,
    common: aggregate(common),
    short: aggregate(short),
    eight: aggregate(short.filter((r) => r.heads === 8)),
    rows,
  };
}

export type ShapePolicy = "packed" | "same-batch" | "sum" | "capped";

/** GLM-5.2 diagnostic only. No production defaults. Charge the
 * SFA entries alone. Indexing, MoE and projections must not change. */
export function sparseStudyClock(
  clock: Clock<StepBill>,
  policy: ShapePolicy,
  heads: number,
  width: number,
  k: number,
): Clock {
  const dim = [heads, width, k].join(":");
  const memo = new Map<string, number>();
  function single(version: string, rows: number) {
    const source = kernelSources.findIndex(
      (s) => s.operator === "SparseFlashAttention" && s.version === version,
    );
    return resolveCurve(sameSource("sparsePrefill:" + dim, source), rows)?.us;
  }
  function adjust(batch: Batch, version: string, us: number) {
    const items = batch.chunks,
      m = batchRows(batch);
    if (!items.some((x) => x.tokens > 1) || items.length + batch.contexts.length < 2) return us;
    if (policy === "same-batch") {
      if (batch.contexts.length || items.some((c) => c.prefix || c.tokens !== items[0]!.tokens)) return us;
      const source = kernelSources.findIndex(
        (s) => s.operator === "SparseFlashAttention" && s.version === version,
      );
      return resolveCurve(sameSource("sparseBatch:" + dim + ":" + items.length, source), m)?.us ?? us;
    }
    // Allocate the original pooled price proportionally to the rows.
    // Only replace the shares for which this rule has an estimate.
    let total = (us * batch.contexts.length) / m;
    for (const { tokens, prefix } of items) {
      const portion = (us * tokens) / m;
      if (policy === "sum") {
        total += prefix === 0 && tokens > 1 ? (single(version, tokens) ?? portion) : portion;
      } else {
        total += (portion * Math.min(k, prefix + tokens)) / Math.min(k, m);
      }
    }
    return total;
  }
  return (batch, ...args) => {
    const bill = clock(batch, ...args);
    if (policy === "packed" || !batch.chunks.length) return { ms: bill.ms };
    let ms = bill.ms;
    for (const op of bill.charges) {
      if (op.operator !== "SparseFlashAttention" || op.basis !== "proxy" || !op.version) continue;
      const us = op.us / op.count;
      const key = [
        op.version,
        us,
        batch.contexts.length,
        ...batch.chunks.map((c) => c.prefix + "+" + c.tokens),
      ].join("/");
      let next = memo.get(key);
      if (next === undefined) {
        next = adjust(batch, op.version, us);
        if (memo.size < 4096) memo.set(key, next);
      }
      ms += ((next - us) * op.count) / 1000;
    }
    return { ms };
  };
}
