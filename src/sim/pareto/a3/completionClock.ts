/** A bench serve progress bar reports completed requests, not tokens,
 * arrivals or individual latencies. Only align matching closed loops. */
export interface CompletionMark {
  count: number;
  elapsedMs: number;
}
export type PhaseCost = readonly [prefillMs: number, decodeMs: number, ...rest: number[]];
export type PhaseScale = { prefill: number; decode: number };
export const timed = (input: PhaseCost, scale: PhaseScale) =>
  input[0] * scale.prefill + input[1] * scale.decode;

export function completionMarks(log: string, requests: number, durationMs: number): CompletionMark[] {
  if (!Number.isSafeInteger(requests) || requests < 1 || !Number.isFinite(durationMs) || durationMs <= 0)
    throw Error("完成进度需要请求总数和全程耗时");
  const marks: CompletionMark[] = [];
  let started = false;
  for (const m of log.matchAll(/\|\s*(\d+)\/(\d+) \[((?:\d+:)?\d{2}:\d{2})</g)) {
    if (Number(m[2]) !== requests) continue;
    const count = Number(m[1]);
    const parts = m[3]!.split(":").map(Number);
    if (parts.slice(-2).some((x) => x >= 60)) throw Error("进度时间格式异常");
    const start = parts.reduce((a, n) => 60 * a + n, 0) * 1000;
    if (!count) {
      if (started || start !== 0) throw Error("请选择单轮压测日志");
      started = true;
      continue;
    }
    const last = marks.at(-1);
    const lastSec = last ? Math.floor(last.elapsedMs / 1000) * 1000 : 0;
    if (
      !started ||
      count > requests ||
      !Number.isSafeInteger(start) ||
      start < lastSec ||
      start > durationMs ||
      (last && count < last.count)
    )
      throw Error("压测完成进度不连续或时长冲突");
    if (count === requests && durationMs - start >= 1000) throw Error("压测结束进度与总时长不一致");
    // A refresh on close can print 100% twice. Stop it weighting the fit.
    if (last?.count === count) continue;
    marks.push({ count, elapsedMs: count === requests ? durationMs : start + 500 });
  }
  if (marks.at(-1)?.count !== requests) throw Error("缺少完整压测进度");
  return marks;
}

/** Positive scales preserve completion order in a closed loop with zero
 * client delay. Orthogonalize the columns instead of forming inverse(X'X).
 * Conservatively refuse to split when a phase is absent, when different
 * mixes are numerically indistinguishable, or a scale would be nonpositive. */
export function fitCompletionClock(costs: readonly PhaseCost[], marks: readonly CompletionMark[]) {
  const last = marks.at(-1);
  if (!last || last.count !== costs.length) throw Error("完成进度与模拟请求总数不符");
  let index = 0,
    previous = 0;
  for (const [i, item] of costs.entries()) {
    const earlier = costs[i - 1];
    if (
      !(item[0] >= 0 && item[1] >= 0 && Number.isFinite(item[0] + item[1])) ||
      (earlier && (earlier[0] > item[0] || earlier[1] > item[1]))
    )
      throw Error("完成时刻必须按模拟完成顺序累加");
  }
  const rows = marks.map(({ count, elapsedMs }) => {
    const cost = costs[count - 1];
    if (
      !cost ||
      !Number.isSafeInteger(count) ||
      count <= index ||
      !Number.isFinite(elapsedMs) ||
      elapsedMs <= 0 ||
      elapsedMs < previous - (count === costs.length ? 500 : 0)
    )
      throw Error("无法对齐请求完成时刻");
    previous = elapsedMs;
    index = count;
    return { cost, elapsedMs };
  });
  const end = costs.at(-1)!;
  const ratio = last.elapsedMs / (end[0] + end[1]);
  if (!Number.isFinite(ratio) || ratio <= 0) throw Error("整批模拟用时无效");
  function assess(scale: PhaseScale) {
    const residuals = rows.map((r) => timed(r.cost, scale) - r.elapsedMs);
    return {
      scale,
      meanAbsoluteMs: residuals.reduce((a, n) => a + Math.abs(n), 0) / residuals.length,
      maxAbsoluteMs: residuals.reduce((a, n) => Math.max(a, Math.abs(n)), 0),
    };
  }
  const common = { positions: marks.length, total: assess({ prefill: ratio, decode: ratio }) };
  const sum = (fn: (a: number, b: number, y: number) => number) =>
    rows.reduce((n, { cost: [a, b], elapsedMs: y }) => n + fn(a, b, y), 0);
  const aa = sum((a) => a * a),
    bb = sum((_, b) => b * b);
  if (!(aa > 0 && bb > 0)) return { ...common, split: null, reason: "未观测到两个阶段", mix: 0 };
  const slope = sum((a, b) => a * b) / aa;
  const orthogonal = sum((a, b) => (b - slope * a) ** 2);
  const mix = Math.sqrt(orthogonal / bb);
  if (!(mix > Math.sqrt(Number.EPSILON)))
    return { ...common, split: null, reason: "完成位置的预填充与解码比例相同", mix };
  const decode = sum((a, b, y) => (b - slope * a) * y) / orthogonal;
  const prefill = sum((a, b, y) => a * (y - b * decode)) / aa;
  if (![prefill, decode].every((x) => Number.isFinite(x) && x > 0))
    return { ...common, split: null, reason: "两阶段拟合无法得到正倍率", mix };
  return { ...common, mix, split: assess({ prefill, decode }), reason: null };
}
