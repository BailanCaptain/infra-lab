import type { DeviceChange } from "./deviceTransfer";
import { observedRelativeFloor } from "./forecast";
/** Conditional transfer, restricted to the same service, workload, hardware,
 * software line and verification graph shape. Never train on the target
 * service result. Keep kernel totals distinct from wall time. */
export interface StepPoint {
  dp: 2 | 4;
  release: 179 | 182 | 185 | 191;
  bestTpotMs?: number;
  concurrency: number;
  service: ServiceMetrics;
  // A single profile is never an independent repeat of the service benchmark.
  verify?: { batch: number; ms: number };
  // Counterfactual for C64 only. Which buckets the scheduler used is unknown.
  prefill4Ms?: number;
  rounds?: ServiceMetrics[];
}
export type ServiceMetrics = {
  ttftMs?: number;
  tpotMs?: number;
  outputTps: number;
};
export interface DeviceEvidence {
  zstep: StepPoint[];
  // Separate endpoint to preserve the original controls even after extending coverage.
  holdout: StepPoint[];
  transfer: DeviceChange;
  // The second 910C variant has a different worker, different prompt lengths
  // and different speculative parameters. Its trials are never pooled.
  ablation: KernelComparison[];
  kpool: ProjectionProfile;
}
interface KernelArm {
  megaUs: number;
  matmulUs: number;
  summedMs: number;
  runs: ServiceMetrics[];
}
export interface KernelComparison {
  dp: 2 | 4;
  concurrency: 1 | 10;
  prior: KernelArm;
  next: KernelArm;
}
export interface ProjectionProfile {
  split: { matmulUs: number; castUs: number; totalUs: number };
  fused: { matmulUs: number; castUs: number; totalUs: number };
  itl: [number, number];
  tpot: [number, number];
  reportedTpotDelta: number;
}
const valid = (x: number) => Number.isFinite(x) && x > 0;
function requireMetrics(m: ServiceMetrics) {
  if (
    !valid(m.outputTps) ||
    (m.ttftMs !== undefined && !valid(m.ttftMs)) ||
    (m.tpotMs !== undefined && !valid(m.tpotMs))
  )
    throw Error("服务耗时或吞吐无效");
}
export function scaleService(base: ServiceMetrics, ratio: number): ServiceMetrics {
  requireMetrics(base);
  if (!valid(ratio)) throw Error("无效的设备耗时比");
  const result = {
    ...(base.ttftMs !== undefined ? { ttftMs: base.ttftMs * ratio } : {}),
    ...(base.tpotMs !== undefined ? { tpotMs: base.tpotMs * ratio } : {}),
    outputTps: base.outputTps / ratio,
  };
  requireMetrics(result);
  return result;
}
export const metricKeys = ["ttftMs", "tpotMs", "outputTps"] as const;
type Key = (typeof metricKeys)[number];
export function scoreStep(pred: ServiceMetrics, truth: ServiceMetrics) {
  requireMetrics(pred);
  requireMetrics(truth);
  const delta = (k: Key) => {
    const a = pred[k],
      b = truth[k];
    return a !== undefined && b !== undefined ? 100 * (a / b - 1) : null;
  };
  const errors = { ttftMs: delta("ttftMs"), tpotMs: delta("tpotMs"), outputTps: delta("outputTps")! };
  const complete = metricKeys.every((k) => errors[k] !== null);
  const observedPass = metricKeys.every((k) => errors[k] === null || Math.abs(errors[k]!) <= 3 + 1e-10);
  return { truth, errors, complete, observedPass, pass: complete ? observedPass : null };
}
export type StepMethod = "unchanged" | "aligned" | "peak" | "available";
type DeviceRow = Omit<StepPoint, "service" | "rounds">;
export function transferStep(
  base: StepPoint,
  next: DeviceRow,
  method: StepMethod,
  profiles: readonly DeviceRow[] = [],
) {
  if (base.release >= next.release || base.dp !== next.dp || base.concurrency !== next.concurrency)
    throw Error("目标与历史记录必须同拓扑、同负载、按版本正序");
  if (method === "unchanged")
    return { ratio: 1, estimate: scaleService(base.service, 1), batch: null, device: null };
  if (method !== "aligned" && method !== "available" && method !== "peak") throw Error("未知换算方式");
  const device = (s: DeviceRow) =>
    method !== "peak"
      ? s.verify
      : profiles.find((p) => p.dp === s.dp && p.release === s.release && p.concurrency === 64)?.verify;
  const v = device(base),
    w = device(next);
  if (!v || !w)
    return method === "available"
      ? { ratio: 1, estimate: scaleService(base.service, 1), batch: null, device: null }
      : undefined;
  const c = method !== "peak" ? base.concurrency : 64;
  const batch = Math.ceil(c / base.dp);
  if (!valid(v.ms) || !valid(w.ms) || v.batch !== batch || w.batch !== batch)
    throw Error("验稿批次或步时不一致");
  const ratio = w.ms / v.ms;
  return { ratio, batch, estimate: scaleService(base.service, ratio), device: { before: v.ms, after: w.ms } };
}
function roundBounds(runs: readonly ServiceMetrics[]) {
  const minimum = (key: Key) => {
    const observed = runs.flatMap((m) => (m[key] === undefined ? [] : [m[key]]));
    return observed.length < 2 ? null : observedRelativeFloor(observed);
  };
  return { ttftMs: minimum("ttftMs"), tpotMs: minimum("tpotMs"), outputTps: minimum("outputTps") };
}
// Hold verify pricing fixed. Change only the first-token timing with a same-shape
// prefill B4 measurement. TTFT can still include scheduler and queueing delays.
export function prefillContrast(base: StepPoint, next: DeviceRow) {
  const a = base.prefill4Ms,
    b = next.prefill4Ms;
  if (
    base.concurrency !== 64 ||
    next.concurrency !== 64 ||
    a === undefined ||
    b === undefined ||
    base.service.ttftMs === undefined
  )
    return;
  if (!valid(a) || !valid(b)) throw Error("无效的预填充耗时");
  const original = transferStep(base, next, "aligned");
  if (!original) return;
  const estimate = scaleService(base.service, b / a).ttftMs!;
  return { before: a, after: b, estimate, verify: original.estimate.ttftMs! };
}
export function stepTrials(points: readonly StepPoint[], method: StepMethod, origin: 179 | 182 | 185 = 179) {
  const rows = [];
  for (const target of points) {
    if (target.release <= origin) continue;
    const base = points.find(
      (x) => x.release === origin && x.dp === target.dp && x.concurrency === target.concurrency,
    );
    if (!base) continue;
    const plan = transferStep(base, target, method, points);
    if (!plan) continue;
    const { estimate } = plan;
    rows.push({
      from: origin,
      to: target.release,
      dp: base.dp,
      concurrency: base.concurrency,
      prior: base.service,
      reportedBestTpot: target.bestTpotMs,
      floor: roundBounds(target.rounds ?? []),
      prefill: method === "aligned" ? prefillContrast(base, target) : undefined,
      ...plan,
      ...scoreStep(estimate, target.service),
      perCard: { estimate: estimate.outputTps / 8, truth: target.service.outputTps / 8 },
      rounds: (target.rounds ?? []).map((y) => scoreStep(estimate, y)),
    });
  }
  return rows;
}
export function releaseTrials(data: DeviceEvidence, method: StepMethod, origin: 179 | 182 | 185) {
  return stepTrials(
    origin === 185 ? [...data.zstep.filter((p) => p.release === 185), ...data.holdout] : data.zstep,
    method,
    origin,
  );
}
export function stepSummary(rows: readonly ReturnType<typeof scoreStep>[]) {
  const scores = (key: Key) => {
    const xs = rows.flatMap((r) => (r.errors[key] === null ? [] : [Math.abs(r.errors[key]!)]));
    return {
      n: xs.length,
      passed: xs.filter((x) => x <= 3 + 1e-10).length,
      mean: xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null,
      worst: xs.length ? Math.max(...xs) : null,
    };
  };
  return {
    n: rows.length,
    complete: rows.filter((r) => r.complete).length,
    passed: rows.filter((r) => r.pass).length,
    ttftMs: scores("ttftMs"),
    tpotMs: scores("tpotMs"),
    outputTps: scores("outputTps"),
  };
}
// Compare interventions against exactly the same release pairs and workloads.
// Missing TTFT is kept missing for the control and for the intervention.
export function fixedSupport(rows: ReturnType<typeof stepTrials>) {
  const prior = stepSummary(rows.map((r) => scoreStep(r.prior, r.truth)));
  const repeated = stepSummary(rows.flatMap((r) => r.rounds.map((s) => scoreStep(r.prior, s.truth))));
  const phases = rows.flatMap((r) => {
    const p = r.prefill;
    const truth = r.truth.ttftMs;
    if (!p || truth === undefined) return [];
    return [
      {
        dp: r.dp,
        from: r.from,
        to: r.to,
        truth,
        ...p,
        verifyError: 100 * (p.verify / truth - 1),
        prefillError: 100 * (p.estimate / truth - 1),
      },
    ];
  });
  return { prior, repeated, phases };
}
function average(runs: ServiceMetrics[]) {
  if (!runs.length) throw Error("缺少运行记录");
  for (const m of runs) requireMetrics(m);
  const mean = (k: Key) =>
    runs.every((r) => r[k] !== undefined) ? runs.reduce((sum, r) => sum + r[k]!, 0) / runs.length : undefined;
  const ttftMs = mean("ttftMs"),
    tpotMs = mean("tpotMs");
  return {
    ...(ttftMs !== undefined ? { ttftMs } : {}),
    ...(tpotMs !== undefined ? { tpotMs } : {}),
    outputTps: mean("outputTps")!,
  };
}
/** How much does a local improvement explain, even given the new
 * operator means? A rank's kernel-duration sum may include overlap. */
export function kernelEffect(c: KernelComparison) {
  const pairMs = (x: KernelArm) => (43 * x.megaUs + 86 * x.matmulUs) / 1000;
  const attributed = pairMs(c.prior) - pairMs(c.next);
  const measured = c.prior.summedMs - c.next.summedMs;
  const base = average(c.prior.runs),
    truth = average(c.next.runs);
  const assess = (ratio: number) => {
    const estimate = scaleService(base, ratio);
    return {
      ratio,
      estimate,
      ...scoreStep(estimate, truth),
      rounds: c.next.runs.map((r) => scoreStep(estimate, r)),
    };
  };
  return {
    dp: c.dp,
    concurrency: c.concurrency,
    base,
    attributed,
    measured,
    residual: measured - attributed,
    unchanged: assess(1),
    operators: assess(1 - attributed / c.prior.summedMs),
    summed: assess(c.next.summedMs / c.prior.summedMs),
  };
}
