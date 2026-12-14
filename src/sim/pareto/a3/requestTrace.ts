import { describe, type Job } from "./events";

// A replay can retain several scenarios in one worker. Bound the job count
// before allocating synthetic arrivals or handing a trace to the scheduler.
export const maxReplayRequests = 262144;
export const maxTraceBytes = 32 * 1024 * 1024;
const allowed = new Set(["input", "output", "arrivalMs", "cachedTokens"]);

export function validateJobs(value: unknown): asserts value is readonly Job[] {
  if (!Array.isArray(value) || !value.length)
    throw Error("请求轨迹须为非空数组，每条提供 arrivalMs、input、output，可选 cachedTokens。");
  if (value.length > maxReplayRequests) throw Error(`请求轨迹上限为 ${maxReplayRequests} 条`);
  for (const [index, row] of value.entries()) {
    const prefix = `请求轨迹第 ${index + 1} 条`;
    if (
      !row ||
      typeof row !== "object" ||
      Array.isArray(row) ||
      Object.keys(row).some((k) => !allowed.has(k))
    )
      throw Error(
        prefix + " 只允许 arrivalMs、input、output、cachedTokens 四个数值字段。请去除原文和标识符。",
      );
    if (!Number.isFinite(row.arrivalMs) || row.arrivalMs < 0 || row.arrivalMs > Number.MAX_SAFE_INTEGER)
      throw Error(prefix + " 的 arrivalMs 须为非负的相对毫秒数。");
    if (
      !Number.isSafeInteger(row.input) ||
      row.input < 1 ||
      !Number.isSafeInteger(row.output) ||
      row.output < 1 ||
      !Number.isSafeInteger(row.input + row.output)
    )
      throw Error(prefix + " 的 input 和 output 须为正整数 token 数。");
    if (
      row.cachedTokens !== undefined &&
      (!Number.isSafeInteger(row.cachedTokens) || row.cachedTokens < 0 || row.cachedTokens >= row.input)
    )
      throw Error(prefix + " 的 cachedTokens 须为非负整数且小于输入长度。");
  }
}

/** Keep parser errors independent of the submitted bytes. Even a malformed
 * file could contain prompts or answers in syntax error excerpts. */
export function readRequestTrace(text: string) {
  let jobs: unknown;
  try {
    jobs = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("无法解析请求轨迹。请提供 UTF-8 JSON 数组。");
  }
  validateJobs(jobs);
  return jobs;
}

export function traceStats(jobs: readonly Job[]) {
  if (!jobs.length) throw Error("请求轨迹为空");
  const times = jobs.map((x) => x.arrivalMs).sort((a, b) => a - b);
  let peak = 0,
    head = 0,
    maxContext = 0,
    cachedTokens = 0;
  for (const [i, t] of times.entries()) {
    // Half-open one second windows. Events at t and t+1000 do not overlap.
    while (t - times[head]! >= 1000) head++;
    peak = Math.max(peak, i - head + 1);
    const j = jobs[i]!;
    maxContext = Math.max(maxContext, j.input + j.output);
    cachedTokens += j.cachedTokens ?? 0;
  }
  return {
    requests: jobs.length,
    spanMs: times.at(-1)! - times[0]!,
    peakInSecond: peak,
    maxContext,
    cachedTokens,
    input: describe(jobs.map((j) => j.input))!,
    output: describe(jobs.map((j) => j.output))!,
  };
}
export type RequestTrace = { jobs: readonly Job[]; stats: ReturnType<typeof traceStats> };
