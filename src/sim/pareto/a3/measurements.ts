import { describe, type Job } from "./events";

/** Per-request timings are seconds in bench serve's detailed JSON. All
 * public fields here are ms, output-only tokens/s or complete requests/s.
 * No generated text, request headers, paths, host names or errors survive. */
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const positive = (x: unknown): x is number => finite(x) && x > 0;
const count = (x: unknown): x is number => positive(x) && Number.isSafeInteger(x);
const sum = (xs: number[]) => xs.reduce((n, v) => n + v, 0);
const min = (xs: number[]) => xs.reduce((n, x) => Math.min(n, x), Infinity);
const max = (xs: number[]) => xs.reduce((n, x) => Math.max(n, x), -Infinity);
const near = (a: number, b: number, tol = 1e-6) =>
  finite(a) && finite(b) && Math.abs(a - b) <= Math.max(tol, Math.abs(b) * 1e-6);
const safeMean = (xs: readonly number[]) => xs.reduce((acc, v, i) => acc + (v - acc) / (i + 1), 0);

function describeFinite(xs: number[]) {
  const stats = describe(xs);
  if (!stats) return null;
  const mean = finite(stats.mean) ? stats.mean : safeMean(xs);
  if (!finite(mean) || !finite(stats.p50) || !finite(stats.p95) || !finite(stats.p99))
    throw Error("逐请求时延统计超出有限范围。");
  return { ...stats, mean };
}

interface SweepInterval {
  start: number;
  latency: number;
  endHi: number;
  endLo: number;
}

/** Knuth error-free transformation: for finite a + b, a +_R b === hi +_R lo. */
function twoSum(a: number, b: number): { hi: number; lo: number } {
  const hi = a + b;
  const bv = hi - a;
  const lo = a - (hi - bv) + (b - bv);
  return { hi, lo };
}

function growExpansion(e: readonly number[], b: number): number[] {
  let q = b;
  const out: number[] = [];
  for (let i = 0; i < e.length; i++) {
    const { hi, lo } = twoSum(q, e[i]!);
    if (lo !== 0) out.push(lo);
    q = hi;
  }
  if (q !== 0) out.push(q);
  return out;
}

/** Exact real-number sign (-1, 0, 1) of a finite sum via Shewchuk GROW + COMPRESS. */
function exactSumSign(terms: readonly number[]): number {
  let e: number[] = [];
  for (let i = 0; i < terms.length; i++) {
    const t = terms[i]!;
    if (t !== 0) e = growExpansion(e, t);
  }
  if (e.length <= 1) return e.length === 0 ? 0 : e[0]! > 0 ? 1 : -1;
  const rev: number[] = [];
  let q = e[e.length - 1]!;
  for (let i = e.length - 2; i >= 0; i--) {
    const { hi, lo } = twoSum(q, e[i]!);
    if (lo !== 0) {
      rev.push(hi);
      q = lo;
    } else {
      q = hi;
    }
  }
  rev.push(q);
  const out: number[] = [];
  q = rev[rev.length - 1]!;
  for (let i = rev.length - 2; i >= 0; i--) {
    const { hi, lo } = twoSum(rev[i]!, q);
    if (lo !== 0) out.push(lo);
    q = hi;
  }
  if (q !== 0) out.push(q);
  if (out.length === 0) return 0;
  return out[out.length - 1]! > 0 ? 1 : -1;
}

function cmpEnd(a: SweepInterval, b: SweepInterval): number {
  if (a.endHi !== b.endHi) return a.endHi < b.endHi ? -1 : 1;
  if (Number.isFinite(a.endHi)) return a.endLo === b.endLo ? 0 : a.endLo < b.endLo ? -1 : 1;
  const ah = twoSum(a.start * 0.5, a.latency * 0.5);
  const bh = twoSum(b.start * 0.5, b.latency * 0.5);
  if (ah.hi !== bh.hi) return ah.hi < bh.hi ? -1 : 1;
  return ah.lo === bh.lo ? 0 : ah.lo < bh.lo ? -1 : 1;
}

function heapPush(heap: SweepInterval[], item: SweepInterval) {
  let i = heap.length;
  heap.push(item);
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (cmpEnd(heap[parent]!, heap[i]!) <= 0) break;
    const tmp = heap[parent]!;
    heap[parent] = heap[i]!;
    heap[i] = tmp;
    i = parent;
  }
}

function heapPop(heap: SweepInterval[]): SweepInterval {
  const top = heap[0]!;
  const last = heap.pop()!;
  if (heap.length > 0) {
    heap[0] = last;
    let i = 0;
    const n = heap.length;
    while (true) {
      const left = 2 * i + 1;
      const right = left + 1;
      let smallest = i;
      if (left < n && cmpEnd(heap[left]!, heap[smallest]!) < 0) smallest = left;
      if (right < n && cmpEnd(heap[right]!, heap[smallest]!) < 0) smallest = right;
      if (smallest === i) break;
      const tmp = heap[i]!;
      heap[i] = heap[smallest]!;
      heap[smallest] = tmp;
      i = smallest;
    }
  }
  return top;
}

const ulpF64 = new Float64Array(1);
const ulpU32 = new Uint32Array(ulpF64.buffer);
const ulpLittleEndian = (() => {
  ulpF64[0] = 1;
  return ulpU32[0] === 0;
})();

/** Exact IEEE-754 binary64 unit in the last place for timestamp tie comparison. */
export function exactUlp(x: number): number {
  const a = Math.abs(x);
  if (a === 0 || !Number.isFinite(a)) return 0;
  ulpF64[0] = a;
  const hi = ulpU32[ulpLittleEndian ? 1 : 0]!;
  const biasedExp = (hi >>> 20) & 0x7ff;
  return biasedExp === 0 ? 2 ** -1074 : 2 ** (biasedExp - 1075);
}

/** Half-open `[start, end)` event sweep for observed peak in-flight requests.
 * Operates directly on raw serialized `(start, latency)` floats via error-free
 * `twoSum` compensation without subtracting an origin. Exact zero/negative real
 * overlap pops unconditionally; positive sub-rounding overlap pops only within
 * the tight 3-input round-to-nearest-even bound `0.5*(ulp(s0)+ulp(l0)+ulp(s1))`
 * when neither request is ultra-short (`latency <= 2 * tieTol`). */
export function sweepPeakConcurrency(
  starts: readonly number[],
  latencies: readonly number[],
  _duration = 0,
): number {
  if (starts.length === 0 || starts.length !== latencies.length)
    throw Error("逐请求计时与并发或统计窗口不一致。");
  const intervals: SweepInterval[] = [];
  for (let i = 0; i < starts.length; i++) {
    const rawS = starts[i];
    const l = latencies[i];
    if (!finite(rawS) || rawS < 0 || !positive(l)) throw Error("逐请求计时与并发或统计窗口不一致。");
    const s = rawS === 0 ? 0 : rawS;
    const end = twoSum(s, l);
    intervals.push({
      start: s,
      latency: l,
      endHi: end.hi,
      endLo: Number.isFinite(end.hi) ? end.lo : 0,
    });
  }
  intervals.sort((a, b) => (a.start !== b.start ? (a.start < b.start ? -1 : 1) : cmpEnd(a, b)));

  const active: SweepInterval[] = [];
  let peak = 0;
  for (let i = 0; i < intervals.length; ) {
    const s = intervals[i]!.start;
    let j = i + 1;
    while (j < intervals.length && intervals[j]!.start === s) j++;
    const minArrivingLatency = intervals[i]!.latency;
    const sUlp = exactUlp(s);
    const deferred: SweepInterval[] = [];

    while (active.length > 0) {
      const top = active[0]!;
      if (Number.isFinite(top.endHi)) {
        const d = twoSum(top.endHi, -s);
        if (d.hi < 0 || (d.hi === 0 && d.lo + top.endLo <= 0)) {
          heapPop(active);
          continue;
        }
        if (s === 0 || top.endHi - s > 2 * sUlp) break;
        const item = heapPop(active);
        const u1 = exactUlp(item.start);
        const u2 = exactUlp(item.latency);
        const isTie =
          exactSumSign([2 * d.hi, 2 * d.lo, 2 * item.endLo, -u1, -u2, -sUlp]) <= 0 &&
          exactSumSign([item.latency, -u1, -u2, -sUlp]) > 0 &&
          exactSumSign([minArrivingLatency, -u1, -u2, -sUlp]) > 0;
        if (!isTie) deferred.push(item);
      } else {
        const halfEnd = twoSum(top.start * 0.5, top.latency * 0.5);
        const halfS = s * 0.5;
        if (halfEnd.hi - halfS > sUlp) break;
        const item = heapPop(active);
        const d = twoSum(halfEnd.hi, -halfS);
        const u1 = exactUlp(item.start);
        const u2 = exactUlp(item.latency);
        const isTie =
          exactSumSign([4 * d.hi, 4 * d.lo, 4 * halfEnd.lo, -u1, -u2, -sUlp]) <= 0 &&
          exactSumSign([item.latency, -u1, -u2, -sUlp]) > 0 &&
          exactSumSign([minArrivingLatency, -u1, -u2, -sUlp]) > 0;
        if (!isTie) deferred.push(item);
      }
    }
    for (let k = 0; k < deferred.length; k++) heapPush(active, deferred[k]!);
    while (i < j) {
      heapPush(active, intervals[i]!);
      i++;
    }
    if (active.length > peak) peak = active.length;
  }
  return peak;
}

function series(
  data: Record<string, unknown>,
  key: string,
  n: number,
  check: (x: unknown) => boolean,
): number[] {
  const xs = data[key];
  if (!Array.isArray(xs) || xs.length !== n || !xs.every(check))
    throw Error(key + " 缺失或无效，请用 --save-result --save-detailed 保留全部请求。");
  return xs;
}
export function readBench(data: unknown) {
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw Error("请选择单轮 vLLM bench serve 详细结果。");
  const d = data as Record<string, unknown>;
  const { completed: n, duration, max_concurrency: cap } = d;
  if (
    !count(n) ||
    n !== d.num_prompts ||
    d.failed !== 0 ||
    !positive(duration) ||
    (d.errors !== undefined && (!Array.isArray(d.errors) || d.errors.some((e) => e !== "")))
  )
    throw Error("压测存在失败、缺少请求或统计时间无效，不能计算完整服务表现。");
  if (cap != null && !count(cap)) throw Error("并发限制无效");
  const inputs = series(d, "input_lens", n, count),
    outputs = series(d, "output_lens", n, count);
  const latency = series(d, "latencies", n, positive);
  const first = series(d, "ttfts", n, positive);
  const starts = d.start_times === undefined ? null : series(d, "start_times", n, (x) => finite(x) && x >= 0);
  const input = sum(inputs),
    output = sum(outputs);
  if (!count(input) || !count(output) || input !== d.total_input_tokens || output !== d.total_output_tokens)
    throw Error("输入或输出 token 总量与逐请求记录不一致。");
  // Seconds can be finite while their millisecond conversion overflows.
  if (!finite(duration * 1000)) throw Error("压测时长超出可换算范围。");
  const outputTps = output / duration,
    qps = n / duration;
  for (const [k, x] of [
    ["output_throughput", outputTps],
    ["request_throughput", qps],
    ["total_token_throughput", (input + output) / duration],
  ] as const) {
    if (!positive(x) || (d[k] !== undefined && (!positive(d[k]) || !near(d[k], x))))
      throw Error(k + " 与压测时长不一致。");
  }
  const wall = max(latency);
  const latencySum = sum(latency);
  const avgConcurrency = finite(latencySum) ? latencySum / duration : (safeMean(latency) / duration) * n;
  const origin = starts ? min(starts) : 0;
  const span = starts ? max(starts.map((s, i) => s - origin + latency[i]!)) : wall;
  const peakConcurrency = starts ? sweepPeakConcurrency(starts, latency, duration) : null;
  if (
    span > duration + 0.002 ||
    wall > duration + 0.002 ||
    !positive(avgConcurrency) ||
    avgConcurrency > (cap ?? n) * 1.005 ||
    (cap != null && peakConcurrency !== null && peakConcurrency > cap)
  )
    throw Error("逐请求计时与并发或统计窗口不一致。");
  const ttfts: number[] = [],
    tpots: number[] = [];
  const rows = inputs.map((len, i) => {
    const ttftMs = first[i]! * 1000,
      end = latency[i]! * 1000;
    if (!positive(ttftMs) || !positive(end) || end < ttftMs)
      throw Error("请求 " + (i + 1) + " 首字耗时与总耗时不一致。");
    const arrivalMs = starts ? (starts[i]! - origin) * 1000 : 0;
    if (!finite(arrivalMs)) throw Error("请求 " + (i + 1) + " 开始时刻超出可换算范围。");
    const out = outputs[i]!;
    const tpotMs = out === 1 ? null : (end - ttftMs) / (out - 1);
    if (tpotMs !== null && !finite(tpotMs)) throw Error(`请求 ${i + 1} 逐字耗时超出有限范围。`);
    ttfts.push(ttftMs);
    // A single streamed event can contain all tokens. In that case TPOT
    // is zero; a one-token answer, in contrast, has no TPOT observation.
    if (tpotMs !== null) tpots.push(tpotMs);
    return {
      input: len,
      output: out,
      arrivalMs,
      ttftMs,
      tpotMs,
      endMs: end,
    };
  });
  const ttftMs = describeFinite(ttfts)!,
    tpotMs = describeFinite(tpots);
  for (const [name, stats] of [
    ["ttft", ttftMs],
    ["tpot", tpotMs],
  ] as const) {
    for (const key of ["mean", "p50", "p95", "p99"] as const) {
      const label = key + "_" + name + "_ms";
      const v = d[label];
      if (v !== undefined && (!finite(v) || !near(v, stats?.[key] ?? 0, 0.005)))
        throw Error(label + " 与逐请求记录不一致。");
    }
  }
  return {
    kind: "bench" as const,
    n,
    durationMs: 1000 * duration,
    cap: cap ?? null,
    qps,
    outputTps,
    inputMean: input / n,
    outputMean: output / n,
    avgConcurrency,
    peakConcurrency,
    fixed: inputs.every((x) => x === inputs[0]) && outputs.every((x) => x === outputs[0]),
    closedLoop: d.request_rate === "inf" && d.ramp_up_strategy == null,
    tag: typeof d.infra_plan === "string" && /^[0-9a-f]{64}$/.test(d.infra_plan) ? d.infra_plan : null,
    cards:
      typeof d.infra_cards === "string" && /^[1-9]\d{0,8}$/.test(d.infra_cards)
        ? Number(d.infra_cards)
        : null,
    ttftMs,
    tpotMs,
    rows,
    tpotCount: tpots.length,
    hasStarts: !!starts,
  };
}
export type BenchReport = ReturnType<typeof readBench> & {
  readonly diagnosticOnly?: boolean;
};

export const DIAGNOSTIC_ONLY_REASON = "已按诊断模式导入，不用于核对整套服务每卡吞吐或校准预测误差";

export function asDiagnosticBench(r: BenchReport): BenchReport {
  return r.diagnosticOnly ? r : { ...r, diagnosticOnly: true };
}

export function readMeasurement(text: string): BenchReport {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("请提供单轮 vLLM bench serve 详细结果 JSON。");
  }
  return readBench(data);
}

export function requestGoodput(report: BenchReport, firstMs: number, nextMs: number) {
  if (!positive(firstMs) || !positive(nextMs)) throw Error("时延目标无效");
  const pass = report.rows.filter((r) => r.ttftMs <= firstMs && (r.tpotMs ?? 0) <= nextMs);
  const qps = (1000 * pass.length) / report.durationMs;
  const outputTps = (1000 * pass.reduce((n, r) => n + r.output, 0)) / report.durationMs;
  if (!finite(qps) || !finite(outputTps)) throw Error("压测吞吐统计超出有限范围。");
  return {
    pass: pass.length,
    share: pass.length / report.n,
    qps,
    outputTps,
  };
}
export function benchJobs(report: BenchReport): Job[] {
  if (!report.hasStarts && !report.closedLoop) throw Error("缺少逐请求到达时刻，不能重放限流负载。");
  return report.rows.map(({ input, output, arrivalMs }) => ({ input, output, arrivalMs }));
}

export interface TrafficWindow {
  requests: number;
  durationSeconds: number;
  failed: number;
  finished?: number;
  inputMean: number;
  outputMean: number;
  qps: number;
  outputTps: number;
  totalTps: number;
  meanMs: { ttft: number; tpot: number; e2e: number };
  p95Ms: { ttft: number; tpot: number };
}

/** Do not multiply two means to reconstruct mean request latency. Use
 * measured E2E, not TTFT + (meanOutput-1) * meanTPOT, for variable lengths. */
export function auditWindow(w: TrafficWindow) {
  if (
    !count(w.requests) ||
    !Number.isSafeInteger(w.failed) ||
    w.failed < 0 ||
    w.failed >= w.requests ||
    (w.finished !== undefined && !count(w.finished)) ||
    ![
      w.durationSeconds,
      w.inputMean,
      w.outputMean,
      w.qps,
      w.outputTps,
      w.totalTps,
      w.meanMs.e2e,
      w.meanMs.ttft,
      w.meanMs.tpot,
      w.p95Ms.ttft,
      w.p95Ms.tpot,
    ].every(positive) ||
    w.meanMs.ttft > w.meanMs.e2e
  )
    throw Error("窗口统计不完整或无效。");
  const n = w.requests - w.failed;
  const qps = n / w.durationSeconds;
  const outputTps = qps * w.outputMean;
  const totalTps = qps * (w.outputMean + w.inputMean);
  const issues: string[] = [];
  if (w.failed) issues.push("存在失败请求");
  if (w.finished !== undefined && w.finished !== n) issues.push("完成计数与统计窗口的成功数不同");
  // The logger rounds totals and means to 2 decimals, time to 3 decimals.
  const timeError = (qps * 0.0005) / w.durationSeconds;
  if (!near(qps, w.qps, 0.005 + timeError)) issues.push("请求速率与窗口不一致");
  if (!near(outputTps, w.outputTps, (1 + qps) * 0.005 + w.outputMean * timeError))
    issues.push("输出吞吐与窗口不一致");
  if (!near(totalTps, w.totalTps, 0.005 + qps * 0.01 + (w.outputMean + w.inputMean) * timeError))
    issues.push("总吞吐与窗口不一致");
  return { qps, outputTps, totalTps, avgConcurrency: (qps * w.meanMs.e2e) / 1000, issues };
}

/** Read only published numerical counters from a single OmniInfer log.
 * Reject concatenated trials instead of silently taking the final line. */
export function readTrafficWindow(text: string): TrafficWindow {
  const values = new Map<string, number>();
  let finished: number | undefined;
  for (const line of text.split(/\r?\n/)) {
    const tail = (line.split(" - INFO - ").at(-1) ?? "").trim();
    const m = /^([a-zA-Z0-9_ ]+):\s*([0-9]+(?:\.[0-9]+)?)(?:\s+(?:s|tokens|tokens\/s))?$/.exec(tail);
    const done = /^=+All requests are finished (\d+)$/.exec(tail);
    if (done) {
      if (finished !== undefined) throw Error("一次只核对一轮压测。");
      finished = Number(done[1]);
    }
    if (!m) continue;
    if (values.has(m[1]!)) throw Error("日志内存在重复统计，只能核对一轮压测。");
    values.set(m[1]!, Number(m[2]));
  }
  const get = (name: string) => {
    const v = values.get(name);
    if (v === undefined) throw Error("日志缺少 " + name);
    return v;
  };
  const time = (name: string) => Math.round(get(name) * 1e6) / 1000;
  const w = {
    requests: get("Total_Times"),
    durationSeconds: get("Total_Time"),
    failed: get("Failure_Times"),
    ...(finished !== undefined ? { finished } : {}),
    inputMean: get("AVG_PROMPT_TOKENS"),
    outputMean: get("AVG_COMPLETION_TOKENS"),
    qps: get("QPS"),
    outputTps: get("Output_Token_Throughput"),
    totalTps: get("Total_Token_Throughput"),
    meanMs: { ttft: time("AVG_TTFT"), tpot: time("AVG_TPOT from first token"), e2e: time("AVG_E2E") },
    p95Ms: { ttft: time("TP95_TTFT"), tpot: time("TP95_TPOT from first token") },
  };
  auditWindow(w);
  return w;
}
