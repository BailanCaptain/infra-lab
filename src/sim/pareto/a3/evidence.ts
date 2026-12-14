import type { Model } from "../../modelspec/catalog";
import type { DeployPlanReport } from "../../modelspec/deployCalculator";
import type { PdDeployPlanReport } from "../../modelspec/pdDeployCalculator";
import manifest from "../../modelspec/presets/manifest.json";
import type { BenchmarkSeries, LaunchFacts, Role } from "./benchmarks";
import { corpus } from "./corpus";
import { availableStatistics, type CurveStatistic, queryCurve } from "./curve";
import traceCatalog from "./forwardCatalog.json";

// Never resolve a local display name to a real, measured checkpoint. Dates
// in a public model name are retained as differences for the same family.
const byRepo = new Map(manifest.map((x) => [x.repo, x.name]));
const variants: Readonly<Record<string, string>> = {
  "DeepSeek-V3.1-Terminus": "DeepSeek-V3.1",
  "DeepSeek-V4-Flash-0731": "DeepSeek-V4-Flash",
  "DeepSeek-V4-Pro-0813": "DeepSeek-V4-Pro",
  "DeepSeek-V4.1-Flash-1017": "DeepSeek-V4.1-Flash",
};
export function publicModelName(m: Model) {
  const { repo, revision, kind } = m.origin;
  return repo &&
    revision &&
    /^[a-f0-9]{40}$/.test(revision) &&
    (kind === "snapshot" || kind === "hub" || kind === "excerpt")
    ? byRepo.get(repo)
    : undefined;
}

const familyOf = (name: string) => variants[name] ?? name;
function relatedSeries(name: string) {
  return corpus.series.filter((s) => familyOf(s.model) === familyOf(name));
}
/** A model-level inventory only. It makes no claim about the selected
 * weights, serving stack, card count or concurrent workload. */
export function modelEvidence(model: Model) {
  const name = publicModelName(model);
  const family = name ? relatedSeries(name) : [];
  const a3 = family.filter((s) => s.platform === "A3");
  const direct = a3.filter((s) => s.model === name);
  const sizes = (rows: BenchmarkSeries[]) => rows.reduce((n, s) => n + s.points.length, 0);
  const traces = traceCatalog.filter((x) => x.model === name).length;
  const extra = studyEvidence(model);
  const comparisons = extra.studies.length + extra.windows.length;
  return {
    a3: { points: sizes(direct), series: direct.length, related: sizes(a3) - sizes(direct) },
    otherPlatforms: Array.from(new Set(family.map((s) => s.platform).filter((p) => p !== "A3"))).sort(),
    traces,
    comparisons,
    available: family.length > 0 || traces > 0 || comparisons > 0,
  };
}

export interface Comparison {
  model: Model;
  plan: DeployPlanReport;
  instances?: number;
  pd: PdDeployPlanReport | null;
  engineCommit: string;
  flashComm1?: boolean;
  fusedMc2?: boolean;
  cann: string;
  input: number;
  output: number;
  concurrency: number;
  statistic: CurveStatistic;
}
const weights = {
  bf16: "BF16",
  fp16: "FP16",
  w8a8: "W8A8",
  w8a8_dynamic: "W8A8",
  w4a8: "W4A8",
  fp8_block: "FP8 Block",
  w8a8sc_310p: "W8A8SC",
};
const asText = (v: string | number | boolean) => (typeof v === "boolean" ? (v ? "开" : "关") : String(v));
export interface Difference {
  field: string;
  current: string;
  reported: string;
}
function compare(s: BenchmarkSeries, q: Comparison, expectedName: string) {
  const { plan, pd } = q;
  const input = plan.inputSummary;
  const platform = plan.card.family === "A5" ? "950DT" : plan.card.family;
  const differences: Difference[] = [];
  const unknown = new Set(["权重提交", "模型配置提交", "完整启动环境"]);
  const match = (
    field: string,
    current: string | number | boolean,
    reported?: string | number | boolean | null,
  ) => {
    if (reported === undefined || reported === null) {
      unknown.add(field);
      return;
    }
    if (current !== reported)
      differences.push({ field, current: asText(current), reported: asText(reported) });
  };
  match("检查点", expectedName, s.model);
  match("硬件", platform, s.platform);
  if (pd && pd.clusterTotals.isHeterogeneousHardware)
    match(
      "Decode 硬件",
      pd.decodePlan.card.family === "A5" ? "950DT" : pd.decodePlan.card.family,
      s.platform,
    );
  match("推理框架", "vllm-ascend", s.engine);
  if (s.engine === "vllm-ascend" && s.revision) {
    if (!q.engineCommit.startsWith(s.revision))
      match("插件提交", q.engineCommit.slice(0, 12), s.revision.slice(0, 12));
    else if (s.revision.length !== 40) unknown.add("插件完整提交");
  } else unknown.add("插件提交");
  unknown.add("vLLM 核心提交");
  const mixed = !!s.deployment.mixed;
  match("部署模式", pd ? "P/D" : "混部", mixed ? "混部" : "P/D");
  const qWeight =
    s.quant === "unreported" || s.quant === "C8 KV" ? undefined : s.quant === "W4A8C8" ? "W4A8" : s.quant;
  match("权重精度", weights[input.weightPrecision], qWeight);
  if (pd && pd.decodePlan.inputSummary.weightPrecision !== input.weightPrecision)
    match("Decode 权重精度", weights[pd.decodePlan.inputSummary.weightPrecision], qWeight);
  if (q.model.source.quantPrecisionMap) unknown.add("逐层量化");
  const kv = s.quant === "W4A8C8" || s.quant === "C8 KV" ? "int8" : s.launch?.kv;
  const role = (name: string, r: Role, p: DeployPlanReport, n: number) => {
    const x = p.inputSummary;
    match(name + "逻辑设备", n * p.fourQuestions.q2Capacity.currentTotalCards, r.ranks);
    if (n !== 1 || r.instances !== undefined) match(name + "实例数", n, r.instances);
    if (name) {
      match(name + "调度预算", x.maxNumBatchedTokens, r.maxTokens);
      match(name + "图模式", x.cudagraphMode, r.graph);
      match(name + "最大长度", x.maxModelLen, s.launch?.maxLength);
    }
    match(name + "TP", x.tpSize, r.tp);
    match(name + "DP", x.dpSize, r.dp);
    match(name + "PP", x.ppSize, r.pp);
    if (x.pcpSize !== 1 || r.pcp !== undefined) match(name + "PCP", x.pcpSize, r.pcp);
    if (x.dcpSize !== 1) unknown.add(name + "DCP");
    if (x.enableEp || r.ep !== undefined) match(name + "EP", x.enableEp ? x.epWorldSize : 1, r.ep);
    match(name + "投机步数", x.numSpecTokens, r.draft);
    match(name + "KV 精度", x.kvCacheDtype, kv);
    if (x.indexerKvDtype) unknown.add(name + "索引缓存");
    if (p.placement.order) unknown.add(name + "设备映射");
  };
  if (mixed && !pd) role("", s.deployment.mixed!, plan, q.instances ?? 1);
  else if (!mixed && pd) {
    role("P · ", s.deployment.prefill!, pd.prefillPlan, pd.clusterTotals.prefillInstances);
    role("D · ", s.deployment.decode!, pd.decodePlan, pd.clusterTotals.decodeInstances);
    unknown.add("跨池连接器");
    match("CANN", q.cann, s.launch?.cann);
  }
  match(
    "物理卡数",
    pd ? pd.clusterTotals.totalPhysicalCards : plan.placement.cards * (q.instances ?? 1),
    s.cards,
  );
  if (!pd && mixed) {
    const launch: Record<keyof LaunchFacts, string | number | boolean | undefined> = {
      maxTokens: input.maxNumBatchedTokens,
      maxSeqs: input.maxNumSeqs,
      maxLength: input.maxModelLen,
      graph: input.cudagraphMode,
      kv: input.kvCacheDtype,
      eplb: !!input.enableEplb,
      flashComm1: q.flashComm1,
      fusedMc2: q.fusedMc2,
      redundant: input.numRedundantExperts ?? 0,
      utilization: input.gpuMemoryUtilization,
      cann: q.cann,
    };
    const labels: Record<keyof LaunchFacts, string> = {
      maxTokens: "调度预算",
      maxSeqs: "最大序列数",
      maxLength: "最大长度",
      graph: "图模式",
      kv: "KV 精度",
      eplb: "EPLB",
      flashComm1: "FlashComm1",
      fusedMc2: "融合 MC2",
      redundant: "冗余专家",
      utilization: "显存利用率",
      cann: "CANN",
    };
    for (const k of Object.keys(labels) as (keyof LaunchFacts)[]) {
      if (k === "kv") continue;
      const value = launch[k],
        reported = s.launch?.[k];
      if (value !== undefined) match(labels[k], value, reported);
      else if (reported !== undefined) unknown.add(`${labels[k]}（原文${asText(reported)}）`);
    }
  }
  const shapeDifferences = differences.length;
  match("输入", q.input, s.input);
  match("输出", q.output, s.output);
  match("输入分布", "fixed", s.inputKind);
  match("吞吐窗口", "full", s.window);
  // There is no prefix-hit model in the studio workload. A warm-prefix
  // measurement cannot be treated as a cold-service measurement.
  if (s.prefix === "primed")
    match("前缀命中", "未指定", s.prefixHit === undefined ? "已预热" : (100 * s.prefixHit).toFixed(2) + "%");
  else if (s.prefix === "unspecified") unknown.add("前缀策略");
  const stats = availableStatistics(s);
  const statistic = stats.includes(q.statistic) ? q.statistic : s.statistic;
  match("时延口径", q.statistic, statistic);
  const observed = s.points.some((p) => p.concurrency === q.concurrency);
  const lengths = s.inputKind === "fixed" && q.input === s.input && q.output === s.output;
  const rank = [
    Number(s.platform !== platform),
    Number(expectedName !== s.model),
    Number(!lengths),
    Number(q.input !== s.input || q.output !== s.output),
    Number(s.prefix === "primed"),
    Number(mixed === !!pd),
    Number(s.engine !== "vllm-ascend"),
    Number(statistic !== q.statistic),
    Number(s.window !== "full"),
    Number(qWeight !== weights[input.weightPrecision]),
    shapeDifferences,
    Number(!observed),
    Math.abs(Math.log2((s.input ?? 1) / q.input)) + Math.abs(Math.log2((s.output ?? 1) / q.output)),
    differences.length,
    unknown.size,
    -s.points.length,
  ];
  return {
    series: s,
    source: corpus.sources[s.source]!,
    differences,
    unknown: [...unknown],
    lengths,
    statistic,
    observed,
    rank,
    // Public reports lack at least the exact weight and model revision.
    scope: "reference" as const,
  };
}

/** Return references in similarity order, never a blended estimate across
 * engines, lengths, windows, devices, precision or checkpoints. */
export function findReferences(q: Comparison) {
  const name = publicModelName(q.model);
  if (!name) return [];
  if (![q.input, q.output, q.concurrency].every((n) => Number.isSafeInteger(n) && n > 0))
    throw Error("负载需为正整数");
  return relatedSeries(name)
    .map((s) => compare(s, q, name))
    .sort((a, b) => {
      for (let i = 0; i < a.rank.length; i++) {
        const delta = a.rank[i]! - b.rank[i]!;
        if (delta) return delta;
      }
      return a.series.id.localeCompare(b.series.id);
    });
}
export type PerformanceReference = ReturnType<typeof findReferences>[number];
export function readReference(ref: PerformanceReference, concurrency: number) {
  return queryCurve(ref.series, concurrency, ref.statistic);
}

/** Even a related checkpoint must be explicitly identified to the reader.
 * Records excluded from fitting are available for inspection only. */
export function studyEvidence(model: Model) {
  const name = publicModelName(model);
  const related = (x: { model: string }) => name !== undefined && familyOf(x.model) === familyOf(name);
  return {
    studies: (corpus.studies ?? []).filter(related).map((study) => ({
      study,
      source: corpus.sources[study.source]!,
      sameCheckpoint: study.model === name,
    })),
    windows: (corpus.windows ?? []).filter(related).map((report) => ({
      report,
      source: corpus.sources[report.source]!,
      sameCheckpoint: report.model === name,
    })),
    excluded: (corpus.excluded ?? []).filter(related).map((report) => ({
      report,
      source: corpus.sources[report.source]!,
      sameCheckpoint: report.model === name,
    })),
  };
}
