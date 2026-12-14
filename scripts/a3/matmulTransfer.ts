import { kernelSources, smallMatrices } from "../../src/sim/pareto/a3/kernels";
import { auditProjection } from "../../src/sim/pareto/a3/projectionAudit";
import { registeredSteps } from "../../src/sim/pareto/a3/registeredSteps";
import { linearFallbackUs } from "../../src/sim/pareto/a3/roofline";
import { nearbyWidths, widthBank } from "../../src/sim/pareto/a3/smallMatmul";

type Kind = "mm8" | "mm16";
type Split = "all" | "vllm0.23.0rc1" | "vllm0.27.1";
const versions = ["vllm0.18.0", "vllm0.23.0rc1", "vllm0.27.1"];
type Point = ReturnType<typeof smallMatrices>[number];
const version = (p: Point) => kernelSources[p.source]!.version;
const median = (values: number[]) => {
  const arr = [...values].sort((a, b) => a - b);
  return (arr[Math.floor(arr.length / 2)]! + arr[Math.floor((arr.length - 1) / 2)]!) / 2;
};
function aggregate(rows: { truth: number; value: number }[]) {
  if (!rows.length) throw Error("无可检验形状");
  const errors = rows.map((r) => 100 * Math.abs(r.value / r.truth - 1)).sort((x, y) => x - y);
  return {
    n: rows.length,
    pass: errors.filter((r) => r <= 3 + 1e-10).length,
    mean: errors.reduce((a, x) => a + x, 0) / errors.length,
    median: median(errors),
    p90: errors[Math.ceil(0.9 * errors.length) - 1]!,
    worst: errors.at(-1)!,
    weighted:
      (100 * rows.reduce((a, x) => a + Math.abs(x.value - x.truth), 0)) /
      rows.reduce((a, x) => a + x.truth, 0),
  };
}
/** A target is a K,N pair, not a CSV row. Hold out ALL M values and
 * releases of that pair. Score the median observed duration of the newest
 * eligible source and the median estimate at precisely those M values.
 * This is a diagnostic of the frozen fallback, which may be based on
 * overlapping calibration data, not an independent full-stack test. */
export function matrixTransfer(kind: Kind, split: Split, data = smallMatrices(kind)) {
  const subset = split === "all" ? data : data.filter((p) => version(p) === split);
  const fit =
    split === "all"
      ? data
      : data.filter(
          (p) => versions.indexOf(version(p)) >= 0 && versions.indexOf(version(p)) < versions.indexOf(split),
        );
  const bank = widthBank(kind, fit);
  const widths = new Map<string, Point[]>();
  for (const row of subset) {
    const key = row.k + "/" + row.n;
    const group = widths.get(key) ?? [];
    group.push(row);
    widths.set(key, group);
  }
  const bytes = kind === "mm8" ? 1 : 2;
  const rows = [...widths.values()].map((group) => {
    const { k, n } = group[0]!;
    const nearest = nearbyWidths(bank, k, n);
    const source = Math.min(...group.map((x) => x.source));
    const selected = group.filter((x) => x.source === source);
    const base = median(selected.map((p) => linearFallbackUs(p.rows, k, n, bytes)));
    return {
      k,
      n,
      truth: median(selected.map((p) => p.us)),
      m: selected.map((p) => p.rows),
      source,
      base,
      proxy: nearest?.source ?? null,
      dimensions: nearest?.donors.map((w) => [w.k, w.n]) ?? [],
      factor: nearest?.factor ?? null,
      estimate: base * (nearest?.factor ?? 1),
    };
  });
  return {
    kind,
    split,
    changed: rows.filter((r) => r.proxy !== null).length,
    baseline: aggregate(rows.map((r) => ({ truth: r.truth, value: r.base }))),
    candidate: aggregate(rows.map((r) => ({ truth: r.truth, value: r.estimate }))),
    rows,
  };
}
export function matrixExperiments() {
  return (["mm8", "mm16"] as const).flatMap((kind) =>
    (["all", "vllm0.23.0rc1", "vllm0.27.1"] as const).map((split) => matrixTransfer(kind, split)),
  );
}
export function showMatrices(runs: ReturnType<typeof matrixExperiments>) {
  console.log(
    "按 K、N 成组留出全部小批次 M，跨版本组只使用较早版本算子表。原解析参数固定。每组各算一次，未找到相邻形状时沿用旧值。",
  );
  const pair = (a: number, b: number) => a.toFixed(2) + " → " + b.toFixed(2);
  console.table(
    runs.map(({ kind, split, changed, baseline: a, candidate: b }) => ({
      算子: kind,
      留出: split,
      借用形状: changed,
      总形状: a.n,
      单算子通过数: a.pass + " → " + b.pass,
      平均绝对百分比误差: pair(a.mean, b.mean),
      "中位误差 %": pair(a.median, b.median),
      "P90 误差 %": pair(a.p90, b.p90),
      "耗时加权误差 %": pair(a.weighted, b.weighted),
    })),
  );
}

/** Distinct profile with a different software stack. Not used to select
 * rows or fit proxy coefficients. Report both failure and coverage. */
export function kpoolHoldout() {
  const prior = auditProjection(registeredSteps.kpool);
  const bank = widthBank("mm16", smallMatrices("mm16"));
  function row(observed: number, n: number, count: number) {
    const hit = nearbyWidths(bank, 4096, n);
    const estimated = linearFallbackUs(4, 4096, n, 2) * (hit?.factor ?? 1);
    return { observed, n, count, estimated, hit, errorPercent: 100 * (estimated / observed - 1) };
  }
  const split = row(prior.split.observed, 128, 22),
    fused = row(prior.fused.observed, 256, 11);
  const delta = fused.count * fused.estimated - split.count * split.estimated;
  return { prior, split, fused, delta, errorPercent: 100 * (delta / prior.observedMatmulDeltaUs - 1) };
}
