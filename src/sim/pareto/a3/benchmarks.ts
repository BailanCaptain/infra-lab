import { auditWindow, type TrafficWindow } from "./measurements";
import { publishedReports } from "./publishedReports";
import { sampleMetrics, type TimingPair } from "./sampleStatistics";
import { type Study, validateStudies } from "./studies";
/** A series changes only concurrency. Do not cross prompt populations,
 * revisions, serving engines, cache policies, precision or statistic. */
export type LatencyStatistic =
  | "p95"
  | "p50"
  | "mean"
  | "acs-first"
  | "unreported"
  | "p95/mean"
  | "p50/mean"
  | "p50/unreported";
export const platforms = ["A3", "A2", "950DT", "910B2C", "910B4-1"] as const;
export type Platform = (typeof platforms)[number];
export type Role = {
  ranks: number;
  instances?: number;
  maxTokens?: number;
  graph?: string;
  tp?: number;
  dp?: number;
  pp?: number;
  pcp?: number /** Attention DP is nested inside SGLang TP, never an extra rank multiplier. */;
  attentionDp?: number;
  ep?: number;
  draft?: number;
};
export type Deployment =
  | { mixed: Role; prefill?: never; decode?: never }
  | { mixed?: never; prefill: Role; decode: Role };
export type CardBasis = "reported" | "full-node" | "contiguous" | "unknown";
export interface BenchmarkSource {
  url: string;
  /** Optional machine-readable data published with an immutable report. */
  attachment?: { url: string; sha256: string };
  /** SHA-256 of UTF-8 LF PR or issue body, omitting volatile single-line SGLang CI slot values. For HTML, hash the article blocks and table cells. */
  sha256: string;
}
export interface MetricVector {
  ttftMs: number;
  tpotMs: number;
  /** Whole-service output tokens/wall second, never including input tokens. */
  outputTps: number;
}
/** Aggregate speculative measurements use their own windows. In particular,
 * a Prometheus delta over the full round must not become a steady-stage label. */
export interface SpeculationObservation {
  /** Reviewed comparison arms within one report. Omitted for repeated single-arm runs. */
  cohort?: string;
  policy: "natural" | "frozen" | "unreported";
  rounds: number;
  interval?: { basis: "server" | "aisbench"; ms: number };
  acceptedFraction?: number;
  fullRound?: { verify: number; proposed: number; accepted: number };
  tpotByRound?: number[];
  meanE2eMs?: number;
}
export interface BenchmarkPoint extends MetricVector {
  /** For capped open-loop tests, min(clientLimit, requests), never observed occupancy. */
  concurrency: number;
  clientLimit?: number;
  /** One-based line in Markdown or table number in an HTML article. */
  line: number;
  requests?: number;
  /** Per-request pairs in source order, without prompt or response content. */
  timingsMs?: TimingPair[];
  /** Combined count from the two arms of one reported A/B comparison.
   * Never a request count for either individual series. */
  pairedRequests?: number;
  steadyRequests?: number;
  durationSeconds?: number;
  p50?: { ttftMs: number; tpotMs: number };
  p90?: { ttftMs: number; tpotMs: number };
  p95?: { ttftMs: number; tpotMs: number };
  p99?: { ttftMs: number; tpotMs: number };
  /** P95 reported for TTFT alone must not create a TPOT P95. */
  ttftP95Ms?: number;
  queueMeanMs?: number;
  /** Median of all consecutive output-token intervals, not request TPOT. */
  medianItlMs?: number;
  attempt?: number;
  tailWarning?: boolean;
  acceptedLength?: number;
  speculation?: SpeculationObservation;
  /** A repeated measurement is not a second load point. */
  repeat?: number;
  actualConcurrency?: number;
  /** Offered requests per second, not completed throughput. */
  requestRate?: number;
  /** Public papers can publish the first run or a median. Do not silently
   * substitute one for the other. This refers to throughput only. */
  outputSelection?: "first" | "median";
  replicateLine?: number;
  outputReplicates?: number[];
}
/** Only facts explicitly present in a recipe. A missing field is not a
 * framework default and must never count as a match. */
export interface LaunchFacts {
  maxTokens?: number;
  maxSeqs?: number;
  maxLength?: number;
  graph?: string;
  kv?: string;
  eplb?: boolean;
  flashComm1?: boolean;
  fusedMc2?: boolean;
  redundant?: number;
  utilization?: number;
  cann?: string;
}
export interface BenchmarkSeries {
  id: string;
  source: string;
  model: string;
  quant: string;
  platform: Platform;
  engine: "vllm-ascend" | "xllm" | "zstep" | "sglang";
  /** Full or abbreviated commit when the report actually identifies it. */
  revision?: string;
  core?: string;
  variant: string;
  launch?: LaunchFacts;
  deployment: Deployment;
  cardBasis: CardBasis;
  cards: number | null;
  input: number | null;
  inputKind: "fixed" | "mean" | "approximate" | "short" | "unreported";
  output: number | null;
  /** max_tokens is only a ceiling. Exclude capped or missing lengths from all fits. */
  outputCap?: number;
  statistic: LatencyStatistic;
  window: "full" | "steady" | "unreported";
  prefix: "disabled" | "primed" | "unspecified" | "none";
  prefixHit?: number;
  /** Fraction of a prompt shared by construction. This is not a measured hit rate. */
  sharedPrefix?: number;
  notes: string;
  points: BenchmarkPoint[];
}
export interface ExcludedReport {
  source: string;
  platform: Platform;
  model: string;
  output: number;
  point: BenchmarkPoint;
  notes: string;
}
export interface WindowReport {
  id: string;
  source: string;
  platform: Platform;
  model: string;
  label: string;
  scope: "client" | "service";
  concurrency: number;
  line: number;
  notes: string;
  window: TrafficWindow;
}
export interface BenchmarkCorpus {
  schema: 1;
  sources: Record<string, BenchmarkSource>;
  series: BenchmarkSeries[];
  excluded?: ExcludedReport[];
  studies?: Study[];
  windows?: WindowReport[];
}

/** Apply only to a common wall-time window, fixed output length, arithmetic
 * means and client concurrency. P50/P95 do not obey this identity. */
export function meanWindow(output: number, p: MetricVector & { concurrency: number }) {
  const seconds = (p.ttftMs + (output - 1) * p.tpotMs) / 1000;
  const impliedConcurrency = (seconds * p.outputTps) / output;
  const occupancy = impliedConcurrency / p.concurrency;
  // Allow a small amount of rounding from published table cells.
  return { seconds, impliedConcurrency, occupancy, conflict: occupancy > 1.005 };
}

const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
const count = (n: unknown): n is number => positive(n) && Number.isSafeInteger(n);
export function checkMetrics(point: MetricVector) {
  return positive(point.ttftMs) && positive(point.tpotMs) && positive(point.outputTps);
}
export function totalRanks(s: Deployment) {
  return s.mixed ? s.mixed.ranks : s.prefill.ranks + s.decode.ranks;
}

function validateSpeculation(s: BenchmarkSeries, p: BenchmarkPoint) {
  const a = p.speculation;
  if (
    !a ||
    !p.acceptedLength ||
    s.statistic !== "mean" ||
    !count(a.rounds) ||
    !["frozen", "natural", "unreported"].includes(a.policy) ||
    (a.interval !== undefined &&
      (!a.interval || !positive(a.interval.ms) || !["server", "aisbench"].includes(a.interval.basis)))
  )
    throw Error("投机观测缺少统计量、平均接受长度或时长");
  if (
    (a.interval?.basis === "aisbench" && (s.window !== "steady" || !a.fullRound || a.cohort)) ||
    (a.fullRound && a.interval?.basis !== "aisbench") ||
    (a.interval?.basis === "server" && s.window !== "full") ||
    (a.cohort !== undefined && (!/^[a-z][a-z0-9-]+$/.test(a.cohort) || s.window !== "full" || !p.requests))
  )
    throw Error(s.id + " 投机观测的统计窗口不符");
  const ratio = a.acceptedFraction;
  if (ratio !== undefined && (!Number.isFinite(ratio) || ratio < 0 || ratio > 1))
    throw Error("非法草稿接受比例");
  if (a.fullRound !== undefined) {
    const x = a.fullRound;
    if (
      !x ||
      !count(x.verify) ||
      !count(x.proposed) ||
      !Number.isSafeInteger(x.accepted) ||
      x.accepted < 0 ||
      x.accepted > x.proposed ||
      ratio === undefined ||
      a.rounds !== 1 ||
      Math.abs(x.accepted / x.proposed - ratio) > 0.00005001 ||
      Math.abs(1 + x.accepted / x.verify - p.acceptedLength) > 0.00005001
    )
      throw Error("整轮验证计数与接受长度或接受比例不符");
  }
  const trials = a.tpotByRound;
  if (
    trials !== undefined &&
    (!Array.isArray(trials) ||
      trials.length !== a.rounds ||
      !trials.every(positive) ||
      Math.abs(trials.reduce((n, t) => n + t, 0) / a.rounds - p.tpotMs) > 0.01001)
  )
    throw Error("逐轮 TPOT 与平均值不符");
  if (a.meanE2eMs !== undefined) {
    if (
      !s.output ||
      !positive(a.meanE2eMs) ||
      Math.abs(p.ttftMs + (s.output - 1) * p.tpotMs - a.meanE2eMs) > 5.501 + 0.005 * (s.output - 1)
    )
      throw Error("平均端到端时延与定长时延不符");
  }
}
export function validateBenchmarks(raw: unknown): BenchmarkCorpus {
  const data = raw as BenchmarkCorpus;
  if (!data || data.schema !== 1 || !Array.isArray(data.series) || !data.series.length || !data.sources)
    throw Error("缺少实测数据");
  for (const [key, source] of Object.entries(data.sources)) {
    if (Object.hasOwn(publishedReports, key) || source.attachment) {
      const pin = publishedReports[key as keyof typeof publishedReports];
      if (
        !pin ||
        !source.attachment ||
        source.url !== pin.url ||
        source.sha256 !== pin.sha256 ||
        source.attachment.url !== pin.attachment.url ||
        source.attachment.sha256 !== pin.attachment.sha256
      )
        throw Error("实测附件与固定报告不一致 " + key);
      continue;
    }
    const article = /^https:\/\/(?:blog\.51cto\.com\/gpustack|www\.cnblogs\.com\/gpustack\/p)\/\d+$/.test(
      source.url,
    );
    const issue = /^https:\/\/gitee\.com\/omniai\/omniinfer\/issues\/I[A-Z0-9]+$/.test(source.url);
    if (
      !/^[0-9a-f]{64}$/.test(source.sha256) ||
      (!article &&
        !issue &&
        !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/\d+$/.test(source.url)) ||
      !source.url.endsWith("/" + key)
    )
      throw Error("实测来源或摘要不合法 " + key);
  }
  const ids = new Set<string>();
  for (const s of data.series) {
    const fail = (why: string) => {
      throw Error(`${s.id} · ${why}`);
    };
    if (
      !s.id ||
      ids.has(s.id) ||
      !Object.hasOwn(data.sources, s.source) ||
      !s.model ||
      !s.quant ||
      !s.variant ||
      !s.points?.length
    )
      fail("实测系列重复或缺少必要字段");
    ids.add(s.id);
    if (
      !platforms.includes(s.platform) ||
      !["vllm-ascend", "xllm", "zstep", "sglang"].includes(s.engine) ||
      !["p95", "p50", "mean", "acs-first", "unreported", "p95/mean", "p50/mean", "p50/unreported"].includes(
        s.statistic,
      ) ||
      !["fixed", "mean", "approximate", "short", "unreported"].includes(s.inputKind) ||
      !["full", "steady", "unreported"].includes(s.window) ||
      !["disabled", "none", "primed", "unspecified"].includes(s.prefix) ||
      !["reported", "full-node", "contiguous", "unknown"].includes(s.cardBasis)
    )
      fail("未知测试口径");
    if (
      (s.inputKind === "short" || s.inputKind === "unreported" ? s.input !== null : !count(s.input)) ||
      (s.output === null ? s.inputKind !== "unreported" : !count(s.output) || s.output < 2) ||
      (s.outputCap !== undefined && (!count(s.outputCap) || s.output !== null))
    )
      fail("错误的请求长度");
    if (s.launch) {
      const { maxTokens, maxSeqs, maxLength, utilization, redundant, eplb } = s.launch;
      if (
        [maxTokens, maxSeqs, maxLength].some((x) => x !== undefined && !count(x)) ||
        (maxLength !== undefined && s.inputKind === "fixed" && maxLength < s.input! + s.output!) ||
        (utilization !== undefined && (!positive(utilization) || utilization > 1)) ||
        [eplb, s.launch.flashComm1, s.launch.fusedMc2].some(
          (v) => v !== undefined && typeof v !== "boolean",
        ) ||
        (redundant !== undefined &&
          (!Number.isSafeInteger(redundant) || redundant < 0 || (eplb === false && redundant > 0)))
      )
        fail("无效启动配置");
    }
    if (
      s.prefixHit !== undefined &&
      (!Number.isFinite(s.prefixHit) || s.prefixHit < 0 || s.prefixHit > 1 || s.prefix !== "primed")
    )
      fail("无效命中率");
    if (
      s.sharedPrefix !== undefined &&
      (!Number.isFinite(s.sharedPrefix) || s.sharedPrefix < 0 || s.sharedPrefix > 1)
    )
      fail("无效共享前缀比例");
    if (s.deployment.mixed && (s.deployment.prefill || s.deployment.decode)) fail("同时使用两种部署方式");
    const roles = s.deployment.mixed ? [s.deployment.mixed] : [s.deployment.prefill, s.deployment.decode];
    for (const role of roles) {
      if (
        !role ||
        !count(role.ranks) ||
        [role.tp, role.pp, role.dp, role.pcp, role.ep, role.instances, role.maxTokens].some(
          (v) => v !== undefined && !count(v),
        )
      )
        fail("无效并行配置");
      if (
        role.attentionDp !== undefined &&
        (s.engine !== "sglang" || !role.tp || !count(role.attentionDp) || role.tp % role.attentionDp !== 0)
      )
        fail("Attention DP 必须在 TP 组内");
      if (role.draft !== undefined && (!Number.isSafeInteger(role.draft) || role.draft < 0))
        fail("无效投机长度");
      const product =
        (role.instances ?? 1) * (role.tp ?? 1) * (role.pp ?? 1) * (role.dp ?? 1) * (role.pcp ?? 1);
      if (
        role.ranks % product !== 0 ||
        (role.ep !== undefined && role.ranks % ((role.instances ?? 1) * role.ep) !== 0)
      )
        fail("逻辑设备数与并行配置不符");
    }
    const ranks = totalRanks(s.deployment);
    const chips = s.platform === "A3" ? 2 : 1;
    if (
      s.cardBasis === "unknown"
        ? s.cards !== null
        : !count(s.cards) || s.cards > ranks || s.cards * chips < ranks
    )
      fail("物理卡数与逻辑设备不符");
    if (s.cardBasis === "full-node" && (ranks % (chips * 8) !== 0 || ranks !== s.cards! * chips))
      fail("非整节点");
    if (s.cardBasis === "contiguous" && s.cards !== Math.ceil(ranks / chips)) fail("连续排卡数量不符");
    const keys = new Set<string>();
    for (const p of s.points) {
      const k = p.concurrency + "/" + (p.repeat ?? 1);
      if (
        !checkMetrics(p) ||
        !count(p.concurrency) ||
        !count(p.line) ||
        keys.has(k) ||
        (p.repeat !== undefined && !count(p.repeat))
      )
        fail("测量无效或并发档位重复");
      if (
        p.pairedRequests !== undefined &&
        (!count(p.pairedRequests) ||
          p.requests !== undefined ||
          p.pairedRequests < 2 * p.concurrency ||
          p.pairedRequests % 2 !== 0 ||
          s.source !== "22911" ||
          s.platform !== "A3")
      )
        fail("两版合计请求数与单轮口径不符");
      if (p.requests !== undefined && (!count(p.requests) || p.requests < p.concurrency))
        fail("请求数小于并发");
      if (
        p.clientLimit !== undefined &&
        (!count(p.clientLimit) ||
          p.requests === undefined ||
          p.requestRate === undefined ||
          p.concurrency !== Math.min(p.clientLimit, p.requests))
      )
        fail("发送上限与可在途请求数不符");
      if (
        p.steadyRequests !== undefined &&
        (!count(p.steadyRequests) ||
          p.requests === undefined ||
          p.steadyRequests > p.requests ||
          s.window !== "steady")
      )
        fail("稳态请求数与压测窗口不符");
      if (
        (p.actualConcurrency !== undefined &&
          (!positive(p.actualConcurrency) || p.actualConcurrency > p.concurrency)) ||
        (p.requestRate !== undefined && !positive(p.requestRate))
      )
        fail("无效实际并发或到达率");
      if (p.medianItlMs !== undefined && !positive(p.medianItlMs)) fail("非法相邻 token 间隔");
      if (p.durationSeconds !== undefined) {
        if (
          !p.requests ||
          !positive(p.durationSeconds) ||
          s.window !== "full" ||
          s.output === null ||
          Math.abs((p.outputTps * p.durationSeconds) / (p.requests * s.output) - 1) > 0.005
        )
          fail("总请求、输出长度和压测时长与吞吐不符");
      }
      if (
        s.statistic === "mean" &&
        s.window === "full" &&
        s.inputKind === "fixed" &&
        !p.outputReplicates &&
        meanWindow(s.output!, p).conflict
      )
        fail("均值与吞吐反推的在途请求数超过并发上限");
      if (p.p50 && (s.statistic !== "mean" || !positive(p.p50.ttftMs) || !positive(p.p50.tpotMs)))
        fail("无效中位数");
      if (
        p.p90 &&
        (!p.p50 ||
          !positive(p.p90.ttftMs) ||
          !positive(p.p90.tpotMs) ||
          p.p90.ttftMs < p.p50.ttftMs ||
          p.p90.tpotMs < p.p50.tpotMs)
      )
        fail("P90 与 P50 不一致");
      if (p.p95) {
        const lower = p.p90 ?? p.p50 ?? (s.statistic === "p50" ? p : null);
        if (
          !lower ||
          !positive(p.p95.ttftMs) ||
          !positive(p.p95.tpotMs) ||
          p.p95.ttftMs < lower.ttftMs ||
          p.p95.tpotMs < lower.tpotMs
        )
          fail("分位数不一致");
      }
      if (p.p99) {
        const lower = p.p95 ?? p.p90 ?? p.p50 ?? (s.statistic === "p50" ? p : null);
        if (
          !positive(p.p99.ttftMs) ||
          !positive(p.p99.tpotMs) ||
          (lower && (p.p99.ttftMs < lower.ttftMs || p.p99.tpotMs < lower.tpotMs))
        )
          fail("P99 与已报告的低分位数不一致");
      }
      const measuredPairs = s.source === "qwen35-paper" || s.source === "qwen35-sglang";
      if (measuredPairs || p.timingsMs !== undefined) {
        if (
          !measuredPairs ||
          !Array.isArray(p.timingsMs) ||
          p.timingsMs.length !== p.requests ||
          s.statistic !== "mean" ||
          s.window !== "full" ||
          !p.durationSeconds ||
          !s.output
        )
          fail("逐请求样本与报告条件不符");
        const pairs = p.timingsMs!;
        const stats = sampleMetrics(pairs);
        for (const k of ["mean", "p50", "p90", "p95", "p99"] as const) {
          const x = k === "mean" ? p : p[k];
          if (!x || x.ttftMs !== stats[k].ttftMs || x.tpotMs !== stats[k].tpotMs)
            fail("逐请求均值或分位数与报告不符");
        }
        const active =
          pairs.reduce((a, [first, next]) => a + first + (s.output! - 1) * next, 0) /
          (1000 * p.durationSeconds!);
        if (
          p.actualConcurrency === undefined ||
          Math.abs(active - p.actualConcurrency) > 1e-7 ||
          Math.abs(p.outputTps - (pairs.length * s.output!) / p.durationSeconds!) > 1e-7
        )
          fail("逐请求时延与在途数或吞吐不符");
      }
      if (
        (p.ttftP95Ms !== undefined &&
          (!positive(p.ttftP95Ms) || p.p95 !== undefined || (p.p99 && p.p99.ttftMs < p.ttftP95Ms))) ||
        (p.attempt !== undefined && !count(p.attempt)) ||
        (p.tailWarning !== undefined && typeof p.tailWarning !== "boolean") ||
        (p.queueMeanMs !== undefined && (!Number.isFinite(p.queueMeanMs) || p.queueMeanMs < 0)) ||
        (p.acceptedLength !== undefined &&
          (!positive(p.acceptedLength) ||
            p.acceptedLength < 1 ||
            (s.deployment.mixed?.draft !== undefined && p.acceptedLength > s.deployment.mixed.draft + 1)))
      )
        fail("无效的首字分位数、排队时间或投机接受长度");
      if (p.speculation !== undefined) validateSpeculation(s, p);
      if (p.outputReplicates) {
        const rounds = [...p.outputReplicates].sort((a, b) => a - b);
        const selected =
          p.outputSelection === "first" ? p.outputReplicates[0] : rounds[(rounds.length - 1) / 2];
        if (
          rounds.length < 3 ||
          !(rounds.length % 2) ||
          !rounds.every(positive) ||
          selected !== p.outputTps ||
          !count(p.replicateLine) ||
          (p.outputSelection !== "first" && p.outputSelection !== "median")
        )
          fail("吞吐复测与原表选取口径不一致");
      } else if (p.outputSelection !== undefined || p.replicateLine !== undefined) fail("缺少复测列表");
      keys.add(k);
    }
  }
  for (const x of data.excluded ?? []) {
    if (
      !Object.hasOwn(data.sources, x.source) ||
      !platforms.includes(x.platform) ||
      !x.model ||
      !count(x.output) ||
      x.output < 2 ||
      !x.notes ||
      !checkMetrics(x.point) ||
      !count(x.point.concurrency) ||
      !count(x.point.line) ||
      !meanWindow(x.output, x.point).conflict ||
      data.series.some((s) => s.source === x.source && s.points.some((p) => p.line === x.point.line))
    )
      throw Error("隔离样本缺少冲突依据或已进入训练集");
  }
  for (const s of [...(data.studies ?? []), ...(data.windows ?? [])]) {
    if (
      !platforms.includes(s.platform) ||
      ids.has(s.id) ||
      !s.id ||
      data.series.some((x) => x.source === s.source)
    )
      throw Error("对照实验与日志窗口不能混入预测样本");
    ids.add(s.id);
  }
  for (const r of data.windows ?? []) {
    const audit = auditWindow(r.window);
    if (
      !Object.hasOwn(data.sources, r.source) ||
      !r.notes ||
      !r.model ||
      !r.label ||
      !count(r.line) ||
      !count(r.concurrency) ||
      !["client", "service"].includes(r.scope) ||
      audit.avgConcurrency > 1.005 * r.concurrency ||
      audit.issues.some((x) => x.includes("不一致"))
    )
      throw Error("窗口指标与原表不符");
  }
  validateStudies(data.studies ?? [], data.sources);
  return data;
}

export function outputPerCard(s: BenchmarkSeries, p: MetricVector) {
  return s.cards === null ? null : p.outputTps / s.cards;
}
