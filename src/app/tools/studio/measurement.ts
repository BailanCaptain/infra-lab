import { type BenchReport, benchJobs, readBench, requestGoodput } from "../../../sim/pareto/a3/measurements";
import { validateJobs } from "../../../sim/pareto/a3/requestTrace";
import { type Configuration, pack } from "./archive";
import type { ExperimentResult, SimulationConfiguration } from "./experiment";
import { defaultLoad, validWorkload } from "./performance";
import { type Solution, solve } from "./plan";

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
]);
const rotr = (x: number, n: number) => ((x >>> n) | (x << (32 - n))) >>> 0;

export function sha256Hex(bytes: Uint8Array) {
  const len = bytes.length;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(len / 0x20000000), false);
  view.setUint32(paddedLen - 4, (len << 3) >>> 0, false);
  let h0 = 0x6a09e667,
    h1 = 0xbb67ae85,
    h2 = 0x3c6ef372,
    h3 = 0xa54ff53a,
    h4 = 0x510e527f,
    h5 = 0x9b05688c,
    h6 = 0x1f83d9ab,
    h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getUint32(offset + t * 4, false);
    for (let t = 16; t < 64; t++) {
      const w15 = w[t - 15]!,
        w2 = w[t - 2]!;
      const s0 = (rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3)) >>> 0;
      const s1 = (rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10)) >>> 0;
      w[t] = (w[t - 16]! + s0 + w[t - 7]! + s1) >>> 0;
    }
    let a = h0,
      b = h1,
      c = h2,
      d = h3,
      e = h4,
      f = h5,
      g = h6,
      h = h7;
    for (let t = 0; t < 64; t++) {
      const s1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + s1 + ch + SHA256_K[t]! + w[t]!) >>> 0;
      const s0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, "0")).join("");
}

export function deploymentDigest(
  c: { m: Configuration["m"]; s: Configuration["s"]; w: Pick<Configuration["w"], "isolated"> },
  out: Solution,
) {
  const doc = JSON.parse(pack({ m: c.m, s: c.s, w: { ...defaultLoad, isolated: c.w.isolated } }, "deploy"));
  for (const k of Object.keys(doc.settings))
    if (k.startsWith("load.") && k !== "load.isolated") delete doc.settings[k];
  return sha256Hex(new TextEncoder().encode(JSON.stringify([doc, out.support[0]!.env.commit])));
}

export function safeDeploymentDigest(
  c: { m: Configuration["m"]; s: Configuration["s"]; w: Pick<Configuration["w"], "isolated"> },
  out: Solution,
) {
  try {
    return deploymentDigest(c, out);
  } catch {
    return null;
  }
}

/** A reproducibility label for the requested deployment. It is not proof
 * of the running server's actual hardware, environment or checkpoint.
 * Deliberately omit service targets, request lengths and concurrency so
 * different sweeps can refer to one unchanged deployment. */
export async function deploymentTag(c: Configuration, out: Solution) {
  const doc = JSON.parse(pack(c, "deploy"));
  for (const k of Object.keys(doc.settings))
    if (k.startsWith("load.") && k !== "load.isolated") delete doc.settings[k];
  if (!globalThis.crypto?.subtle) throw Error("生成方案摘要需要 HTTPS 或 localhost。");
  const bytes = new TextEncoder().encode(JSON.stringify([doc, out.support[0]!.env.commit]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...hash].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export async function benchmarkCommand(c: Configuration, n = c.w.concurrency * 4) {
  const { m, s, w } = c;
  if (!validWorkload(w) || !Number.isSafeInteger(n) || n < w.concurrency)
    throw Error("请求数须为大于等于并发的整数。");
  const out = solve(m, s, w.isolated);
  if (out.verdict === "blocked" || out.support.some((x) => x.unsupported))
    throw Error("请先处理当前部署中的阻断项。");
  const pre = out.plans[0]!.inputSummary.maxModelLen;
  const last = out.plans.at(-1)!.inputSummary.maxModelLen;
  if (w.input + (out.pd ? 1 : w.output) > pre || w.input + w.output > last)
    throw Error("请求长度超出了部署限制。");
  const tag = await deploymentTag(c, out);
  const command = [
    `vllm bench serve --backend openai --base-url "\${BASE_URL:?}" --endpoint /v1/completions`,
    `--model "\${MODEL_ID:?}" --tokenizer "\${TOKENIZER:?}"`,
    "--dataset-name random --random-range-ratio 0 --seed 42 --ignore-eos",
    "--random-input-len " + w.input + " --random-output-len " + w.output,
    "--num-prompts " + n + " --request-rate inf --max-concurrency " + w.concurrency,
    "--percentile-metrics ttft,tpot --metric-percentiles 50,95 --save-result --save-detailed",
    "--metadata infra_plan=" + tag + " infra_cards=" + out.cards,
  ].join(" \\\n  ");
  return { tag, command, requests: n, cards: out.cards };
}
export function readMeasurement(text: string) {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("请提供单轮 vLLM bench serve 详细结果 JSON。");
  }
  return readBench(data);
}

export type ReconcileTier = "matched" | "diagnostic" | "rejected";
export type CardMatchStatus = "match" | "absent" | "conflict";

export const DIAGNOSTIC_ONLY_REASON = "已按诊断模式导入，不用于核对整套服务每卡吞吐或校准预测误差";

export function asDiagnosticBench(r: BenchReport): BenchReport {
  return r.diagnosticOnly ? r : { ...r, diagnosticOnly: true };
}

/** The same job validation the replay itself applies (request count limit,
 * safe relative arrival times, token counts). Null when replayable. */
function traceIssue(r: BenchReport): string | null {
  if (!r.hasStarts && !r.closedLoop) return null;
  try {
    validateJobs(benchJobs(r));
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "请求轨迹无效";
  }
}

export function reconcileSync(c: Configuration, r: BenchReport) {
  const { w } = c;
  if (!validWorkload(w)) throw Error("负载配置无效");
  const out = solve(c.m, c.s, w.isolated);
  const tag = r.tag === null ? "absent" : r.tag === deploymentDigest(c, out) ? "match" : "different";
  const cardStatus: CardMatchStatus =
    r.cards === null ? "absent" : r.cards === out.cards ? "match" : "conflict";
  const differences: string[] = [];
  if (tag !== "match") differences.push(tag === "absent" ? "未标记部署" : "部署摘要不同");
  if (cardStatus !== "match") differences.push(cardStatus === "absent" ? "未标记物理卡数" : "物理卡数不同");
  if (r.cap !== w.concurrency) differences.push("并发上限不同");
  if (!r.fixed || w.input !== r.inputMean || w.output !== r.outputMean)
    differences.push(r.fixed ? "输入输出长度不同" : "变长负载");
  if (!r.closedLoop) differences.push("非无限速闭环");
  if (r.diagnosticOnly) differences.push(DIAGNOSTIC_ONLY_REASON);
  const trace = traceIssue(r);
  if (trace) differences.push(`轨迹无法回放（${trace}）`);
  const good = requestGoodput(r, w.first, w.next);
  const canReplay =
    tag !== "different" && r.cap !== null && r.cap <= 65536 && (r.hasStarts || r.closedLoop) && !trace;
  const tier: ReconcileTier =
    tag === "different"
      ? "rejected"
      : !r.diagnosticOnly && tag === "match" && cardStatus === "match" && differences.length === 0
        ? "matched"
        : "diagnostic";
  return {
    tier,
    tag,
    cardStatus,
    reportedCards: r.cards,
    planCards: out.cards,
    differences,
    good,
    outputPerCard: tier === "matched" ? r.outputTps / out.cards : null,
    canReplay,
    accuracyEligible: tier === "matched" && canReplay,
    canCalibrate: false as const,
  };
}
/** Same verdict as reconcileSync. The pure-TS digest needs no WebCrypto, so
 * report checks work outside HTTPS; only command generation requires it. */
export async function reconcile(c: Configuration, r: BenchReport) {
  return reconcileSync(c, r);
}
export function experimentForRun<C extends Configuration | SimulationConfiguration>(c: C, r: BenchReport) {
  const { w } = c;
  if (
    ![w.input, w.output, w.concurrency].every((n) => Number.isSafeInteger(n) && n >= 1) ||
    w.concurrency > 65536 ||
    typeof w.isolated !== "boolean" ||
    w.input + w.output > 1048576
  )
    throw Error("负载配置无效");
  if (r.cap === null || r.cap > 65536) throw Error("实测记录缺少有效的并发上限，不能回放请求轨迹。");
  if (!r.hasStarts && !r.closedLoop) throw Error("缺少逐请求到达时刻，不能重放限流负载。");
  const out = solve(c.m, c.s, w.isolated);
  if (r.tag !== null && r.tag !== deploymentDigest(c, out))
    throw Error("部署摘要与当前方案冲突，已拒绝轨迹回放。");
  const configuration: C = r.cap === w.concurrency ? c : { ...c, w: { ...w, concurrency: r.cap } };
  const jobs = benchJobs(r);
  validateJobs(jobs);
  return {
    configuration,
    ...(r.cap !== w.concurrency ? { targetConcurrency: w.concurrency } : {}),
    jobs,
    ...(!r.hasStarts ? { closedLoopJobs: true as const } : {}),
  };
}
export function scoreReplay(r: BenchReport, x: ExperimentResult) {
  const row = x.mode === "mixed" ? x.result : x.result.current;
  if (
    !x.info.trace ||
    x.info.requests !== r.n ||
    x.info.clientConcurrency !== r.cap ||
    x.info.arrival !== (r.hasStarts ? "trace" : "burst") ||
    row.requests.length !== r.n ||
    row.requests.some((t) => {
      const expected = r.rows[t.id];
      return (
        !expected ||
        t.input !== expected.input ||
        t.output !== expected.output ||
        t.scheduledMs !== expected.arrivalMs ||
        t.cachedTokens !== 0
      );
    })
  )
    throw Error("回放未使用同一批请求或并发。");
  const target = x.info.targetWorkload;
  if (
    r.diagnosticOnly ||
    r.tag === null ||
    x.info.deploymentTag === null ||
    r.tag !== x.info.deploymentTag ||
    r.cards === null ||
    r.cards !== x.info.cards ||
    !r.fixed ||
    !r.closedLoop ||
    r.cap === null ||
    r.cap !== target.concurrency ||
    r.inputMean !== target.input ||
    r.outputMean !== target.output
  )
    return null;
  const delta = (actual: number | undefined, estimate: number | undefined) => {
    if (!actual || estimate === undefined || !Number.isFinite(actual) || !Number.isFinite(estimate))
      return null;
    const pct = 100 * (estimate / actual - 1);
    return Number.isFinite(pct) ? pct : null;
  };
  const errors = (key: "p50" | "p95") => ({
    ttft: delta(r.ttftMs[key], row.ttftMs[key]),
    tpot: delta(r.tpotMs?.[key], row.tpotMs?.[key]),
  });
  return { p50: errors("p50"), p95: errors("p95"), output: delta(r.outputTps, row.outputPerSecond) };
}
