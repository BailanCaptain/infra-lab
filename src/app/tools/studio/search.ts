import type { Model } from "../../../sim/modelspec/catalog";
import { getCardMaxRanksPerNode } from "../../../sim/modelspec/deployCards";
import { residentCapacity } from "../../../sim/modelspec/kvAdmission";
import type { PoolDeployInput } from "../../../sim/modelspec/pdDeployCalculator";
import { pdRequestShape } from "../../../sim/modelspec/pdPayload";
import { evaluateColocatedPhysics, evaluateDisaggregatedPdPhysics } from "../../../sim/pareto/latencyPhysics";
import {
  type FixedPoolSchedulerOptions,
  type ParetoSchedulerMode,
  resolveSolverPdInflightTokens,
  sameCaptureSizes,
  sameFixedPoolScheduler,
  solveParetoFrontier,
} from "../../../sim/pareto/paretoSolver";
import type { ParetoPlanCandidate } from "../../../sim/pareto/types";
import { extractStateFromPlan } from "../calc/CalcRecommendationEngine";
import type { Configuration } from "./archive";
import { validWorkload } from "./performance";
import { asPool, type Plan, precisions, solve, starter } from "./plan";

export type SchedulerSearchMode = ParetoSchedulerMode;
export type SchedulerChangeScope = "mixed" | "prefill" | "decode";
export type SchedulerParamKey =
  | "maxNumSeqs"
  | "maxNumBatchedTokens"
  | "maxModelLen"
  | "cudagraphMode"
  | "maxCudagraphCaptureSize"
  | "cudagraphCaptureSizes"
  | "blockSize"
  | "inflight";

export interface SchedulerParamChange {
  readonly scope: SchedulerChangeScope;
  readonly key: SchedulerParamKey;
  readonly label: string;
  readonly before: string;
  readonly after: string;
}

export interface SearchInput extends Configuration {
  mode: "all" | "single" | "pd";
  morePrecisions: boolean;
  concurrent: number;
  schedulerMode?: SchedulerSearchMode;
}

interface PoolSchedulerSnapshot extends FixedPoolSchedulerOptions {
  readonly autoMaxModelLen?: "auto" | "-1" | undefined;
}

export function resolveEffectivePoolMaxModelLens(
  m: Model,
  plan: Plan,
  isolated = false,
): { readonly primary: number; readonly decode: number } {
  const primary =
    !plan.split && plan.autoMaxModelLen
      ? solve(m, plan, isolated).plans[0]!.inputSummary.maxModelLen
      : plan.maxModelLen;
  const decode = plan.split ? plan.decode.maxModelLen : primary;
  return { primary, decode };
}

function toPoolScheduler(
  side: PoolDeployInput,
  effectiveMaxLen: number,
  autoTag?: "auto" | "-1",
): PoolSchedulerSnapshot {
  return {
    maxModelLen: effectiveMaxLen,
    ...(autoTag ? { autoMaxModelLen: autoTag } : {}),
    maxNumBatchedTokens: side.maxNumBatchedTokens,
    maxNumSeqs: side.maxNumSeqs,
    cudagraphMode: side.cudagraphMode,
    ...(side.maxCudagraphCaptureSize !== undefined
      ? { maxCudagraphCaptureSize: side.maxCudagraphCaptureSize }
      : {}),
    ...(side.cudagraphCaptureSizes?.length ? { cudagraphCaptureSizes: [...side.cudagraphCaptureSizes] } : {}),
    ...(side.blockSize !== undefined ? { blockSize: side.blockSize } : {}),
  };
}

const fmtMaxLen = (snap: PoolSchedulerSnapshot) =>
  snap.autoMaxModelLen ? `${snap.autoMaxModelLen} (${snap.maxModelLen})` : String(snap.maxModelLen);
const fmtCapSizes = (xs?: readonly number[]) => (xs?.length ? `[${xs.join(",")}]` : "自动");

function diffPoolScheduler(
  scope: SchedulerChangeScope,
  beforeSide: PoolSchedulerSnapshot,
  afterSide: PoolSchedulerSnapshot,
): SchedulerParamChange[] {
  const out: SchedulerParamChange[] = [];
  if (beforeSide.maxNumSeqs !== afterSide.maxNumSeqs) {
    out.push({
      scope,
      key: "maxNumSeqs",
      label: "最大序列数",
      before: String(beforeSide.maxNumSeqs),
      after: String(afterSide.maxNumSeqs),
    });
  }
  if (beforeSide.maxNumBatchedTokens !== afterSide.maxNumBatchedTokens) {
    out.push({
      scope,
      key: "maxNumBatchedTokens",
      label: "调度预算",
      before: String(beforeSide.maxNumBatchedTokens),
      after: String(afterSide.maxNumBatchedTokens),
    });
  }
  if (beforeSide.maxModelLen !== afterSide.maxModelLen) {
    out.push({
      scope,
      key: "maxModelLen",
      label: "长度上限",
      before: fmtMaxLen(beforeSide),
      after: fmtMaxLen(afterSide),
    });
  }
  if (beforeSide.cudagraphMode !== afterSide.cudagraphMode) {
    out.push({
      scope,
      key: "cudagraphMode",
      label: "图模式",
      before: beforeSide.cudagraphMode,
      after: afterSide.cudagraphMode,
    });
  }
  if (beforeSide.maxCudagraphCaptureSize !== afterSide.maxCudagraphCaptureSize) {
    out.push({
      scope,
      key: "maxCudagraphCaptureSize",
      label: "录图上限",
      before: String(beforeSide.maxCudagraphCaptureSize ?? "自动"),
      after: String(afterSide.maxCudagraphCaptureSize ?? "自动"),
    });
  }
  if (!sameCaptureSizes(beforeSide.cudagraphCaptureSizes, afterSide.cudagraphCaptureSizes)) {
    out.push({
      scope,
      key: "cudagraphCaptureSizes",
      label: "录图尺寸",
      before: fmtCapSizes(beforeSide.cudagraphCaptureSizes),
      after: fmtCapSizes(afterSide.cudagraphCaptureSizes),
    });
  }
  if (beforeSide.blockSize !== afterSide.blockSize) {
    out.push({
      scope,
      key: "blockSize",
      label: "KV 块大小",
      before: String(beforeSide.blockSize ?? "自动"),
      after: String(afterSide.blockSize ?? "自动"),
    });
  }
  return out;
}

export function diffCandidateScheduler(
  m: Model,
  basePlan: Plan,
  candidatePlan: Plan,
  isolated = false,
): SchedulerParamChange[] {
  const baseLens = resolveEffectivePoolMaxModelLens(m, basePlan, isolated);
  const candLens = resolveEffectivePoolMaxModelLens(m, candidatePlan, isolated);
  const baseAuto = !basePlan.split ? basePlan.autoMaxModelLen : undefined;
  const candAuto = !candidatePlan.split ? candidatePlan.autoMaxModelLen : undefined;
  const basePrimary = toPoolScheduler(asPool(basePlan), baseLens.primary, baseAuto);
  const candPrimary = toPoolScheduler(asPool(candidatePlan), candLens.primary, candAuto);
  if (!basePlan.split && !candidatePlan.split) {
    return diffPoolScheduler("mixed", basePrimary, candPrimary);
  }
  const baseDecode = basePlan.split ? toPoolScheduler(basePlan.decode, baseLens.decode) : basePrimary;
  if (!candidatePlan.split) {
    return [
      ...diffPoolScheduler("prefill", basePrimary, candPrimary),
      ...diffPoolScheduler("decode", baseDecode, candPrimary),
    ];
  }
  const candDecode = toPoolScheduler(candidatePlan.decode, candLens.decode);
  const out = [
    ...diffPoolScheduler("prefill", basePrimary, candPrimary),
    ...diffPoolScheduler("decode", baseDecode, candDecode),
  ];
  if ((basePlan.split || basePlan.inflight > 0) && basePlan.inflight !== candidatePlan.inflight) {
    out.push({
      scope: "prefill",
      key: "inflight",
      label: "在途 tokens",
      before: String(basePlan.inflight),
      after: String(candidatePlan.inflight),
    });
  }
  return out;
}

export function hasFixedSchedulerDrift(
  m: Model,
  basePlan: Plan,
  candidatePlan: Plan,
  inputLen: number,
  isolated = false,
): boolean {
  const baseLens = resolveEffectivePoolMaxModelLens(m, basePlan, isolated);
  const candLens = resolveEffectivePoolMaxModelLens(m, candidatePlan, isolated);
  const basePrimary = toPoolScheduler(asPool(basePlan), baseLens.primary);
  const baseDecode = basePlan.split ? toPoolScheduler(basePlan.decode, baseLens.decode) : basePrimary;
  const candPrimary = toPoolScheduler(asPool(candidatePlan), candLens.primary);
  if (!candidatePlan.split) {
    return (
      !sameFixedPoolScheduler(basePrimary, candPrimary) || !sameFixedPoolScheduler(baseDecode, candPrimary)
    );
  }
  const candDecode = toPoolScheduler(candidatePlan.decode, candLens.decode);
  const fixedInflight = basePlan.split || basePlan.inflight > 0 ? basePlan.inflight : undefined;
  const expectedInflight = resolveSolverPdInflightTokens(
    "fixed",
    inputLen,
    candidatePlan.maxNumBatchedTokens,
    fixedInflight,
  );
  return (
    !sameFixedPoolScheduler(basePrimary, candPrimary) ||
    !sameFixedPoolScheduler(baseDecode, candDecode) ||
    candidatePlan.inflight !== expectedInflight
  );
}

export function formatSchedulerChanges(changes: readonly SchedulerParamChange[]): string {
  if (!changes.length) return "";
  if (changes.every((c) => c.scope === "mixed")) {
    return `伴随调度改动：${changes.map((c) => `${c.label} ${c.before} → ${c.after}`).join(" · ")}`;
  }
  const p = changes.filter((c) => c.scope === "prefill");
  const d = changes.filter((c) => c.scope === "decode");
  const parts: string[] = [];
  if (p.length) parts.push(`Prefill ${p.map((c) => `${c.label} ${c.before} → ${c.after}`).join("，")}`);
  if (d.length) parts.push(`Decode ${d.map((c) => `${c.label} ${c.before} → ${c.after}`).join("，")}`);
  return `伴随调度改动：${parts.join("；")}`;
}

function cleanOptionalFields<T extends Pick<Plan, "indexerKvDtype" | "enableMlapo" | "totalDeviceGiB">>(
  side: T,
): T {
  if (side.indexerKvDtype === undefined) delete side.indexerKvDtype;
  if (side.enableMlapo === undefined) delete side.enableMlapo;
  if (side.totalDeviceGiB === undefined) delete side.totalDeviceGiB;
  return side;
}

function fromCandidate(
  { m, s, w }: Configuration,
  c: ParetoPlanCandidate,
  schedulerMode: SchedulerSearchMode,
): Plan {
  const base = starter(m);
  const first = c.deployReport ?? c.pdReport!.prefillPlan;
  const next: Plan = cleanOptionalFields({
    ...base,
    ...extractStateFromPlan(first),
    ...(schedulerMode === "fixed"
      ? {
          prefillTokens: s.prefillTokens,
          decodeBatchSize: s.decodeBatchSize,
          decodeContextLen: s.decodeContextLen,
        }
      : {}),
    version: s.version,
    instanceCount: c.topology.replicaCount,
  });
  if (s.cliModelName !== undefined) next.cliModelName = s.cliModelName;
  else delete next.cliModelName;
  if (!c.pdReport && schedulerMode === "fixed" && !s.split && s.autoMaxModelLen) {
    const candidateWithAuto = { ...next, autoMaxModelLen: s.autoMaxModelLen };
    if (
      resolveEffectivePoolMaxModelLens(m, candidateWithAuto, w.isolated).primary ===
      first.inputSummary.maxModelLen
    ) {
      next.autoMaxModelLen = s.autoMaxModelLen;
    } else {
      delete next.autoMaxModelLen;
    }
  }
  if (c.pdReport) {
    const d = extractStateFromPlan(c.pdReport.decodePlan);
    next.instanceCount = c.topology.prefillInstances!;
    next.split = true;
    delete next.autoMaxModelLen;
    const fixedInflight = schedulerMode === "fixed" && (s.split || s.inflight > 0) ? s.inflight : undefined;
    next.inflight = resolveSolverPdInflightTokens(
      schedulerMode,
      w.input,
      next.maxNumBatchedTokens,
      fixedInflight,
    );
    next.connector = c.pdReport.connector;
    next.decode = asPool(
      cleanOptionalFields({ ...base, ...d, version: s.version, instanceCount: c.topology.decodeInstances! }),
    );
  } else next.decode = asPool({ ...next, instanceCount: 1 });
  return next;
}

export function runSearch(input: SearchInput) {
  const { m, w, s, concurrent } = input;
  const schedulerMode: SchedulerSearchMode = input.schedulerMode ?? "joint";
  if (!validWorkload(w) || !Number.isSafeInteger(concurrent) || concurrent < 1 || concurrent > 65536)
    throw Error("请在性能分析里检查服务负载和并发。");
  if (w.input + w.output > m.spec.maxPosition) throw Error("请求长度超出模型配置，请先核对上下文扩展。");
  const baseLens = resolveEffectivePoolMaxModelLens(m, s, w.isolated);
  const decodeSource = s.split ? s.decode : asPool(s);
  const fixedPrimaryScheduler: FixedPoolSchedulerOptions | undefined =
    schedulerMode === "fixed" ? toPoolScheduler(asPool(s), baseLens.primary) : undefined;
  const fixedDecodeScheduler: FixedPoolSchedulerOptions | undefined =
    schedulerMode === "fixed" ? toPoolScheduler(decodeSource, baseLens.decode) : undefined;
  const fixedPrefillInflightTokens =
    schedulerMode === "fixed" && (s.split || s.inflight > 0) ? s.inflight : undefined;
  const result = solveParetoFrontier({
    modelId: m.id,
    resolvedModel: m.source,
    hardwareId: s.cardId,
    cardsPerNode: getCardMaxRanksPerNode(s.cardId),
    nodeCount: w.budget,
    version: s.version,
    targetTtftMs: w.first,
    targetTpotMs: w.next,
    concurrency: concurrent,
    inputLen: w.input,
    outputLen: w.output,
    options: {
      exclusiveReplicas: w.isolated,
      exclusivePools: true,
      includeColocated: input.mode !== "pd",
      includeDisaggregatedPd: input.mode !== "single",
      allowedPrecisions: input.morePrecisions
        ? [...new Set([s.weightPrecision, ...precisions])]
        : [s.weightPrecision],
      pdConnector: s.connector,
      gpuMemoryUtilization: s.gpuMemoryUtilization,
      totalDeviceGiB: s.totalDeviceGiB,
      decodeTotalDeviceGiB:
        s.split && s.decode.cardId === s.cardId ? s.decode.totalDeviceGiB : s.totalDeviceGiB,
      schedulerMode,
      ...(fixedPrimaryScheduler ? { fixedPrimaryScheduler } : {}),
      ...(fixedDecodeScheduler ? { fixedDecodeScheduler } : {}),
      ...(fixedPrefillInflightTokens !== undefined ? { fixedPrefillInflightTokens } : {}),
    },
  });
  const rows = [];
  const cases = new Map<string, number>();
  for (const item of result.eliminated) {
    cases.set(item.reason, (cases.get(item.reason) ?? 0) + 1);
  }
  if (result.totalEnumerated === 0 && cases.size === 0) {
    const reason =
      input.mode === "pd" && w.budget < 2
        ? "Prefill 和 Decode 分池独占节点，至少需要两台机器"
        : "当前节点数和模型并行约束下没有可枚举的拓扑";
    cases.set(reason, 0);
  }
  const seen = new Set<string>();
  const cardsPerNode = getCardMaxRanksPerNode(s.cardId);
  const opts = {
    inputLen: w.input,
    outputLen: w.output,
    concurrency: concurrent,
    cardsPerNode,
    paramBreakdown: m.params,
  };
  let rejected = 0;
  let deduplicated = 0;
  function reject(reason: string) {
    rejected++;
    cases.set(reason, (cases.get(reason) ?? 0) + 1);
  }
  for (const c of result.feasiblePlans) {
    const next = fromCandidate(input, c, schedulerMode);
    if (
      (input.mode === "pd" && !next.split) ||
      (input.mode === "single" && next.split) ||
      (!input.morePrecisions && next.weightPrecision !== s.weightPrecision)
    ) {
      deduplicated++;
      continue;
    }
    // The solver evaluates representative replica counts. Rebuild the
    // smallest sufficient instance count, then account for whole cards and
    // placement again before calculating any timing evidence.
    const first = next.split ? c.pdReport!.decodePlan : c.deployReport!;
    if (first.inputSummary.maxModelLen < w.input + w.output) {
      reject("最大长度小于输入与输出之和");
      continue;
    }
    const perInstance = residentCapacity(first, w.input + w.output);
    if (!perInstance.point) {
      reject("每实例无法容纳当前请求");
      continue;
    }
    const count = Math.ceil(concurrent / perInstance.point);
    if (next.split) {
      next.decode.instanceCount = count;
      if (next.instanceCount > 256 || count > 256) {
        reject("双池实例数超出支持范围");
        continue;
      }
    } else next.instanceCount = count;
    const key = JSON.stringify(next);
    if (seen.has(key)) {
      deduplicated++;
      continue;
    }
    seen.add(key);
    if (schedulerMode === "fixed" && hasFixedSchedulerDrift(m, s, next, w.input, w.isolated)) {
      reject("固定调度参数模式下候选改动了调度配置");
      continue;
    }
    const solution = solve(m, next, w.isolated);
    if (solution.nodes > w.budget) {
      reject("按整卡放置后超出节点上限");
      continue;
    }
    if (solution.verdict === "blocked") {
      reject("复核未通过显存或配置约束");
      continue;
    }
    if (solution.support.some((info) => info.unsupported)) {
      reject("上游矩阵明确不支持当前配置中的特性或精度");
      continue;
    }
    const request = solution.pd ? pdRequestShape(solution.pd, w.input, w.output) : null;
    if (
      request
        ? !request.prefillFits || !request.decodeFits
        : solution.plans[0]!.inputSummary.maxModelLen < w.input + w.output
    ) {
      reject(
        request && !request.prefillFits
          ? "Prefill 上限不足以容纳输入与占位 token"
          : "最大长度小于输入与输出之和",
      );
      continue;
    }
    if (solution.pd && solution.pd.kvHandoffAccounting.prefillPoolMarginAfterHoldGiB < 0) {
      reject("Prefill 在途 KV 超出可用空间");
      continue;
    }
    const cap = residentCapacity(solution.plans.at(-1)!, w.input + w.output);
    const capacity = cap.point * count;
    if (capacity < concurrent) {
      reject("调度或当前请求的 KV 容量不足");
      continue;
    }
    const metrics = solution.pd
      ? evaluateDisaggregatedPdPhysics({ ...opts, pdReport: solution.pd })
      : evaluateColocatedPhysics({ ...opts, plan: solution.plans[0]!, replicaCount: count });
    const shape = (p: Plan | Plan["decode"]) =>
      [
        "TP" + p.tpSize,
        p.dpSize > 1 ? "DP" + p.dpSize : "",
        p.ppSize > 1 ? "PP" + p.ppSize : "",
        p.enableEp ? "EP" : "",
      ]
        .filter(Boolean)
        .join(" ");
    const label = next.split
      ? `${next.instanceCount}P ${shape(next)} → ${count}D ${shape(next.decode)}`
      : `${shape(next)}${count > 1 ? " × " + count : ""}`;
    const warnings = solution.checks.map((item) => item.title);
    if (solution.support.some((info) => info.state === "retired"))
      warnings.push("上游已停止维护，限历史复现");
    else if (solution.support.some((info) => info.state === "unknown")) warnings.push("未匹配上游支持矩阵");
    else {
      if (solution.support.some((info) => info.state === "experimental")) warnings.push("上游标注为实验支持");
      if (solution.support.some((info) => !info.weights)) warnings.push("未匹配对应权重示例");
      const pending = new Set(
        solution.support.flatMap((info) => info.features.filter((f) => f.state !== "yes").map((f) => f.key)),
      );
      if (pending.size) warnings.push("待核对 " + [...pending].join(" / "));
    }
    if (cap.low * count < concurrent) warnings.push("按显存区间下限估算，并发可能不足");
    rows.push({
      id: c.id,
      next,
      schedulerChanges: diffCandidateScheduler(m, s, next, w.isolated),
      nodes: solution.nodes,
      cards: solution.cards,
      ranks: solution.ranks,
      label,
      first: metrics.estimatedTtftMs,
      nextMs: metrics.estimatedTpotMs,
      headroom: metrics.safetyHeadroomGiB,
      capacity,
      low: cap.low * count,
      high: cap.high * count,
      warnings,
    });
  }
  // The physics model has no calibrated P95 or queueing model. Physical
  // resources and static capacity, not a simulated SLA, drive the order.
  rows.sort(
    (a, b) =>
      a.nodes - b.nodes ||
      a.cards - b.cards ||
      a.warnings.length - b.warnings.length ||
      b.headroom - a.headroom ||
      a.id.localeCompare(b.id),
  );
  const unique = new Set<string>();
  const choices = rows.filter(({ next }) => {
    const key = [
      next.split,
      next.weightPrecision,
      next.tpSize,
      next.ppSize,
      next.dpSize,
      next.enableEp,
      next.instanceCount,
      next.kvCacheDtype,
      next.indexerKvDtype,
      next.maxModelLen,
      next.autoMaxModelLen ?? "",
      next.maxNumBatchedTokens,
      next.maxNumSeqs,
      next.cudagraphMode,
      next.maxCudagraphCaptureSize ?? "",
      next.cudagraphCaptureSizes?.join(",") ?? "",
      next.blockSize ?? "",
      ...(next.split
        ? [
            next.connector,
            next.inflight,
            next.decode.weightPrecision,
            next.decode.tpSize,
            next.decode.ppSize,
            next.decode.dpSize,
            next.decode.enableEp,
            next.decode.instanceCount,
            next.decode.kvCacheDtype,
            next.decode.indexerKvDtype,
            next.decode.maxModelLen,
            next.decode.maxNumBatchedTokens,
            next.decode.maxNumSeqs,
            next.decode.cudagraphMode,
            next.decode.maxCudagraphCaptureSize ?? "",
            next.decode.cudagraphCaptureSizes?.join(",") ?? "",
            next.decode.blockSize ?? "",
          ]
        : []),
    ].join("/");
    if (unique.has(key)) {
      deduplicated++;
      return false;
    }
    unique.add(key);
    return true;
  });
  return {
    schedulerMode,
    tested: result.totalEnumerated,
    poolEvaluated: result.poolEvaluatedCount,
    solverEliminated: result.eliminated.length,
    deduplicated,
    count: choices.length,
    rejected,
    rows: choices.slice(0, 60),
    reasons: [...cases].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  };
}
export type SearchResult = ReturnType<typeof runSearch>;
