import { ascendFamilyToSocProfile, evaluateUnifiedCouplingPredicates } from "../catalog/unifiedAscendCatalog";
import { evaluateKnobRecipe } from "../knobs/knobConflictEngine";
import type { KnobEvaluationResult, KnobSandboxContext, KnobSelectionMap } from "../knobs/types";
import { analyzeParams } from "../modelspec/analyze";
import { buildCurrentPlanCliHint, getAscendCalcCard } from "../modelspec/deployCalculator";
import { getCardMaxRanksPerNode, validDeviceTotal } from "../modelspec/deployCards";
import { resolveModelFromPreset } from "../modelspec/modelResolution";
import { buildPdServeCliCommands, type PdDeployPlanReport } from "../modelspec/pdDeployCalculator";
import { replicaPlacement } from "../modelspec/placement";
import type { CudaGraphMode } from "../rules/types";
import {
  type ColocatedCandidateSpec,
  enumerateColocatedCandidates,
  enumerateDisaggregatedPdCandidates,
  extractModelArchitectureFlags,
  type ModelArchitectureFlags,
  type PdCandidateSpec,
} from "./candidateGenerator";
import {
  computeSafetyHeadroomGiB,
  evaluateColocatedPhysics,
  evaluateDisaggregatedPdPhysics,
} from "./latencyPhysics";
import {
  buildEliminationSummary,
  extractParetoFrontier,
  selectNamedPicks,
  sortParetoCandidatesDeterministically,
} from "./paretoFrontier";
import { cachedEvaluateDeployPlan, cachedEvaluatePdBasePlan, scalePdReportClusterTotals } from "./planCache";
import type {
  EliminatedCandidateRecord,
  ParetoPlanCandidate,
  ParetoSolverInput,
  ParetoSolverResult,
} from "./types";

function toKnobGraphMode(mode: CudaGraphMode): KnobSandboxContext["graphMode"] {
  return mode === "FULL" ? "FULL_DECODE_ONLY" : mode;
}

function toKnobModelKind(flags: ModelArchitectureFlags): KnobSandboxContext["modelKind"] {
  if (flags.hasEngram) return "engram_moe";
  if (flags.hasMla && flags.isMoe) return "mla_moe";
  if (flags.isMoe) return "moe";
  return "dense";
}

function toKnobConnectorValue(connector: PdCandidateSpec["connector"]): string | undefined {
  if (connector === "MooncakeLayerwiseConnector") return "MooncakeLayerwiseConnector";
  if (connector === "MooncakeConnectorV1") return "MooncakeConnectorV2";
  return undefined;
}

function mergeKnobEvaluations(a: KnobEvaluationResult, b: KnobEvaluationResult): KnobEvaluationResult {
  const dedup = <T extends { readonly id: string }>(xs: readonly T[]): T[] =>
    Array.from(new Map(xs.map((x) => [x.id, x])).values());
  const findings = dedup([...a.findings, ...b.findings]);
  return {
    activeKnobs: [...a.activeKnobs, ...b.activeKnobs],
    findings,
    blockers: findings.filter((f) => f.severity === "blocker"),
    silentResets: findings.filter((f) => f.severity === "silent-reset"),
    perfTraps: findings.filter((f) => f.severity === "perf-trap"),
    synergies: findings.filter((f) => f.severity === "synergy"),
    shellCommand: `${a.shellCommand}\n${b.shellCommand}`,
    envExports: Array.from(new Set([...a.envExports, ...b.envExports])),
    additionalConfigObj: { ...a.additionalConfigObj, ...b.additionalConfigObj },
    cliArgs: Array.from(new Set([...a.cliArgs, ...b.cliArgs])),
  };
}

function formatColocatedLabel(cand: ColocatedCandidateSpec): string {
  const parts = [`TP=${cand.tpSize}`];
  if (cand.ppSize > 1) parts.push(`PP=${cand.ppSize}`);
  if (cand.dpSize > 1) parts.push(`DP=${cand.dpSize}`);
  if (cand.enableEp) parts.push(`EP=${cand.tpSize * cand.dpSize}`);
  if (cand.replicaCount > 1) parts.push(`×${cand.replicaCount} 副本`);
  parts.push(cand.weightPrecision.toUpperCase());
  if (cand.kvCacheDtype !== "auto") parts.push(`KV:${cand.kvCacheDtype.toUpperCase()}`);
  parts.push(cand.cudagraphMode === "FULL_DECODE_ONLY" ? "FULL图" : cand.cudagraphMode);
  return `混部 ${parts.join(" · ")}`;
}

function formatPdLabel(cand: PdCandidateSpec): string {
  const pPart = `TP${cand.prefillTp}${cand.prefillEnableEp ? "+EP" : ""}`;
  const dPart = `TP${cand.decodeTp}${cand.decodeDp > 1 ? `×DP${cand.decodeDp}` : ""}${cand.decodeEnableEp ? "+EP" : ""}`;
  const graph = cand.decodeGraphMode === "FULL_DECODE_ONLY" ? "D:FULL图" : `D:${cand.decodeGraphMode}`;
  return `PD ${cand.prefillInstances}P${cand.decodeInstances}D (${pPart}/${dPart}) · ${cand.weightPrecision.toUpperCase()}${cand.kvCacheDtype !== "auto" ? ` · KV:${cand.kvCacheDtype.toUpperCase()}` : ""} · ${graph}`;
}

export type ParetoSchedulerMode = "joint" | "fixed";

export interface FixedPoolSchedulerOptions {
  readonly maxModelLen: number;
  readonly maxNumBatchedTokens: number;
  readonly maxNumSeqs: number;
  readonly cudagraphMode: CudaGraphMode;
  readonly maxCudagraphCaptureSize?: number | undefined;
  readonly cudagraphCaptureSizes?: readonly number[] | undefined;
  readonly blockSize?: number | undefined;
}

export interface ParetoFixedSchedulerOptions {
  readonly schedulerMode?: ParetoSchedulerMode | undefined;
  readonly fixedPrimaryScheduler?: FixedPoolSchedulerOptions | undefined;
  readonly fixedDecodeScheduler?: FixedPoolSchedulerOptions | undefined;
  readonly fixedPrefillInflightTokens?: number | undefined;
}

export type ParetoSolverInputWithScheduler = Omit<ParetoSolverInput, "options"> & {
  readonly options?: (ParetoSolverInput["options"] & ParetoFixedSchedulerOptions) | undefined;
};

export interface ParetoSolverResultWithMeta extends ParetoSolverResult {
  readonly poolEvaluatedCount: number;
}

export function sameCaptureSizes(a?: readonly number[], b?: readonly number[]): boolean {
  const xs = a?.length ? a : undefined;
  const ys = b?.length ? b : undefined;
  if (!xs || !ys) return xs === ys;
  return xs.length === ys.length && xs.every((v, i) => v === ys[i]);
}

export function sameFixedPoolScheduler(a: FixedPoolSchedulerOptions, b: FixedPoolSchedulerOptions): boolean {
  return (
    a.maxModelLen === b.maxModelLen &&
    a.maxNumBatchedTokens === b.maxNumBatchedTokens &&
    a.maxNumSeqs === b.maxNumSeqs &&
    a.cudagraphMode === b.cudagraphMode &&
    a.maxCudagraphCaptureSize === b.maxCudagraphCaptureSize &&
    sameCaptureSizes(a.cudagraphCaptureSizes, b.cudagraphCaptureSizes) &&
    a.blockSize === b.blockSize
  );
}

export function resolveSolverPdInflightTokens(
  schedulerMode: ParetoSchedulerMode,
  inputLen: number,
  prefillMaxNumBatchedTokens: number,
  fixedPrefillInflightTokens?: number,
): number {
  const clampedInput = Math.max(1, Math.trunc(inputLen));
  if (
    schedulerMode === "fixed" &&
    fixedPrefillInflightTokens !== undefined &&
    fixedPrefillInflightTokens >= 0
  ) {
    return fixedPrefillInflightTokens;
  }
  return Math.max(clampedInput, Math.min(prefillMaxNumBatchedTokens, clampedInput * 2));
}

function captureExtras(f?: FixedPoolSchedulerOptions) {
  if (!f) return {};
  return {
    ...(f.maxCudagraphCaptureSize !== undefined
      ? { maxCudagraphCaptureSize: f.maxCudagraphCaptureSize }
      : {}),
    ...(f.cudagraphCaptureSizes?.length ? { cudagraphCaptureSizes: [...f.cudagraphCaptureSizes] } : {}),
    ...(f.blockSize !== undefined ? { blockSize: f.blockSize, userSpecifiedBlockSize: true } : {}),
  };
}

function schedulerCacheTag(
  mode: ParetoSchedulerMode,
  maxLen: number,
  batchTokens: number,
  maxSeqs: number,
  f?: FixedPoolSchedulerOptions,
): string {
  return `${mode}:ml${maxLen}:mb${batchTokens}:ms${maxSeqs}:gm${f?.maxCudagraphCaptureSize ?? "auto"}:gs${f?.cudagraphCaptureSizes?.join(",") ?? "auto"}:bs${f?.blockSize ?? "auto"}`;
}

/**
 * Deterministic headless SLA -> Pareto configuration solver for Ascend vLLM deployments.
 * Uses pool-level deduplication + deterministic LRU caching so even 32-die Atlas A3
 * clusters with Disaggregated PD enabled run smoothly without main-thread lag.
 */
export function solveParetoFrontier(rawInput: ParetoSolverInputWithScheduler): ParetoSolverResultWithMeta {
  const nodeCount = Math.max(1, Math.trunc(rawInput.nodeCount));
  const cardsPerNode = Math.min(
    getCardMaxRanksPerNode(rawInput.hardwareId),
    Math.max(1, Math.trunc(rawInput.cardsPerNode)),
  );
  const totalLogicalCards = nodeCount * cardsPerNode;
  const concurrency = Math.max(1, Math.trunc(rawInput.concurrency));
  const inputLen = Math.max(1, Math.trunc(rawInput.inputLen));
  const outputLen = Math.max(1, Math.trunc(rawInput.outputLen));
  const targetTtftMs = Math.max(1, rawInput.targetTtftMs);
  const targetTpotMs = Math.max(0.1, rawInput.targetTpotMs);

  const card = getAscendCalcCard(rawInput.hardwareId);
  const resolvedModel = rawInput.resolvedModel ?? resolveModelFromPreset(rawInput.modelId);
  const spec = resolvedModel.spec;
  const flags = extractModelArchitectureFlags(spec);
  const paramBreakdown = analyzeParams(spec);
  const cacheSpecPrefix =
    resolvedModel.tier === "preset" &&
    !resolvedModel.quantPrecisionMap &&
    !resolvedModel.quantHint?.precisionMap
      ? `${resolvedModel.presetId ?? spec.id}`
      : null;

  const rawReqLen = inputLen + outputLen;
  const roundedReqLen = Math.max(512, Math.ceil(rawReqLen / 256) * 256);
  const maxModelLen =
    spec.maxPosition > 0 && rawReqLen <= spec.maxPosition
      ? Math.min(roundedReqLen, spec.maxPosition)
      : rawReqLen;
  const maxNumBatchedTokens = Math.min(Math.max(2048, Math.min(inputLen, 8192)), Math.max(2048, maxModelLen));
  const decodeContextLen = inputLen + Math.round(outputLen / 2);
  const defaultUtil = card.family === "310P" ? 0.85 : flags.isMoe ? 0.9 : 0.92;
  const gpuMemoryUtilization = rawInput.options?.gpuMemoryUtilization ?? defaultUtil;
  const { totalDeviceGiB, decodeTotalDeviceGiB } = rawInput.options ?? {};
  if ([totalDeviceGiB, decodeTotalDeviceGiB].some((n) => n !== undefined && !validDeviceTotal(card.id, n)))
    throw Error("单设备可见显存总量不符合目标硬件");
  const minSafetyHeadroomGiB =
    rawInput.options?.minSafetyHeadroomGiB ?? (card.family === "310P" ? 0.25 : 0.75);
  const schedulerMode: ParetoSchedulerMode = rawInput.options?.schedulerMode ?? "joint";
  const fixedMode = schedulerMode === "fixed";
  if (fixedMode && !rawInput.options?.fixedPrimaryScheduler) {
    throw Error("固定调度参数模式缺少基准调度配置。");
  }
  const fixedPrimary = fixedMode ? rawInput.options?.fixedPrimaryScheduler : undefined;
  const fixedDecode = fixedMode ? (rawInput.options?.fixedDecodeScheduler ?? fixedPrimary) : undefined;
  const colocMaxLen = fixedPrimary ? fixedPrimary.maxModelLen : maxModelLen;
  const colocBatchTokens = fixedPrimary ? fixedPrimary.maxNumBatchedTokens : maxNumBatchedTokens;
  const colocMaxSeqs = fixedPrimary ? fixedPrimary.maxNumSeqs : 256;
  const colocSchedTag = schedulerCacheTag(
    schedulerMode,
    colocMaxLen,
    colocBatchTokens,
    colocMaxSeqs,
    fixedPrimary,
  );

  const rawColocatedSpecs = enumerateColocatedCandidates({
    card,
    flags,
    totalLogicalCards,
    cardsPerNode,
    totalModelParams: paramBreakdown.total,
    ...(rawInput.options ? { options: rawInput.options } : {}),
  });
  const colocatedSpecs: readonly ColocatedCandidateSpec[] = fixedPrimary
    ? Array.from(
        new Map(
          rawColocatedSpecs.map((c) => {
            const nextId = `${c.id.replace(/-[^-]+$/, "")}-${fixedPrimary.cudagraphMode}`;
            return [nextId, { ...c, id: nextId, cudagraphMode: fixedPrimary.cudagraphMode }] as const;
          }),
        ).values(),
      )
    : rawColocatedSpecs;
  const rawPdSpecs = enumerateDisaggregatedPdCandidates({
    card,
    flags,
    totalLogicalCards,
    cardsPerNode,
    totalModelParams: paramBreakdown.total,
    ...(rawInput.options ? { options: rawInput.options } : {}),
  });
  const pdSpecs: readonly PdCandidateSpec[] =
    fixedPrimary && fixedDecode
      ? Array.from(
          new Map(
            rawPdSpecs.map((c) => {
              const nextId = `${c.id.replace(/-[^-]+$/, "")}-${fixedPrimary.cudagraphMode}_${fixedDecode.cudagraphMode}`;
              return [
                nextId,
                {
                  ...c,
                  id: nextId,
                  prefillGraphMode: fixedPrimary.cudagraphMode,
                  decodeGraphMode: fixedDecode.cudagraphMode,
                },
              ] as const;
            }),
          ).values(),
        )
      : rawPdSpecs;

  const feasibleUnsorted: ParetoPlanCandidate[] = [];
  const eliminated: EliminatedCandidateRecord[] = [];
  const knobModelKind = toKnobModelKind(flags);
  const cliModelName = resolvedModel.cliModelHint ?? resolvedModel.displayName;
  const fixedPoolsAsymmetric = Boolean(
    fixedPrimary && fixedDecode && !sameFixedPoolScheduler(fixedPrimary, fixedDecode),
  );
  const weightOomTuples = new Map<string, Omit<EliminatedCandidateRecord, "id" | "topologyLabel">>();
  const colocPoolEvalCache = new Map<
    string,
    {
      readonly ok: boolean;
      readonly report: ReturnType<typeof cachedEvaluateDeployPlan>;
      readonly effectiveGraphMode: CudaGraphMode;
      readonly safetyHeadroomGiB: number;
      readonly knobEval?: KnobEvaluationResult;
      readonly cliCommand?: string;
      readonly failRecord?: Omit<EliminatedCandidateRecord, "id" | "topologyLabel">;
    }
  >();

  // ── 1. Evaluate Colocated Candidates (pool-deduplicated across replicaCount) ──
  for (const cand of colocatedSpecs) {
    const label = formatColocatedLabel(cand);
    if (fixedPoolsAsymmetric) {
      eliminated.push({
        id: cand.id,
        topologyLabel: label,
        mode: "colocated",
        category: "deploy-blocker",
        reason: "固定调度参数下当前 Prefill 与 Decode 调度配置不一致，混部单池无法同时保留双池参数",
        ruleIds: ["fixed-asymmetric-pd-colocated"],
      });
      continue;
    }
    const weightTupleKey = `${cand.tpSize}:${cand.ppSize}:${cand.dpSize}:${cand.enableEp ? 1 : 0}:${cand.weightPrecision}`;
    const cachedWeightOom = weightOomTuples.get(weightTupleKey);
    if (cachedWeightOom) {
      eliminated.push({ id: cand.id, topologyLabel: label, ...cachedWeightOom });
      continue;
    }

    const poolKey = `${weightTupleKey}:${cand.kvCacheDtype}:${cand.cudagraphMode}:${colocSchedTag}`;
    let poolEntry = colocPoolEvalCache.get(poolKey);
    if (!poolEntry) {
      let graphToUse = cand.cudagraphMode;
      const evalColoc = (gMode: CudaGraphMode) => {
        const globalKey = cacheSpecPrefix
          ? `coloc|${cacheSpecPrefix}|hbm${totalDeviceGiB ?? "nominal"}|${rawInput.hardwareId}|${rawInput.version}|${weightTupleKey}:${cand.kvCacheDtype}:${gMode}|u${gpuMemoryUtilization}|${colocSchedTag}|in${inputLen}|dc${decodeContextLen}`
          : null;
        return cachedEvaluateDeployPlan(globalKey, {
          model: spec,
          cliModelName,
          cardId: rawInput.hardwareId,
          totalDeviceGiB,
          version: rawInput.version,
          weightPrecision: cand.weightPrecision,
          ...(resolvedModel.quantHint?.suggestedPrecision === cand.weightPrecision &&
          resolvedModel.quantPrecisionMap
            ? { quantPrecisionMap: resolvedModel.quantPrecisionMap }
            : {}),
          kvCacheDtype: cand.kvCacheDtype,
          tpSize: cand.tpSize,
          ppSize: cand.ppSize,
          dpSize: cand.dpSize,
          enableEp: cand.enableEp,
          gpuMemoryUtilization,
          maxModelLen: colocMaxLen,
          maxNumBatchedTokens: colocBatchTokens,
          maxNumSeqs: colocMaxSeqs,
          ...captureExtras(fixedPrimary),
          cudagraphMode: gMode,
          enforceEager: gMode === "NONE",
          prefillTokens: inputLen,
          // Canonical batch size for deterministic cross-run caching; evaluateColocatedPhysics scales KV traffic cleanly.
          decodeBatchSize: 16,
          decodeContextLen,
        });
      };

      let report = evalColoc(graphToUse);
      // Automatic PIECEWISE fallback on large clusters / non-auto KV if FULL_DECODE_ONLY overflows Stage-7 headroom
      if (
        !fixedMode &&
        (totalLogicalCards > 8 || cand.kvCacheDtype !== "auto") &&
        graphToUse === "FULL_DECODE_ONLY" &&
        report.fourQuestions.q2Capacity.oomStatus === "fits" &&
        (report.headroomStatus === "overflow" || computeSafetyHeadroomGiB(report) < minSafetyHeadroomGiB)
      ) {
        const fallback = evalColoc("PIECEWISE");
        if (
          fallback.headroomStatus !== "overflow" &&
          computeSafetyHeadroomGiB(fallback) >= minSafetyHeadroomGiB
        ) {
          report = fallback;
          graphToUse = "PIECEWISE";
        }
      }

      const safetyHeadroomGiB = computeSafetyHeadroomGiB(report);

      if (fixedMode && colocMaxLen < rawReqLen) {
        poolEntry = {
          ok: false,
          report,
          effectiveGraphMode: graphToUse,
          safetyHeadroomGiB,
          failRecord: {
            mode: "colocated",
            category: "deploy-blocker",
            reason: `固定调度参数下长度上限（${colocMaxLen}）小于请求输入与输出之和（${rawReqLen}）`,
            ruleIds: ["fixed-max-model-len"],
            safetyHeadroomGiB,
          },
        };
      } else if (fixedMode && colocBatchTokens < colocMaxSeqs) {
        poolEntry = {
          ok: false,
          report,
          effectiveGraphMode: graphToUse,
          safetyHeadroomGiB,
          failRecord: {
            mode: "colocated",
            category: "deploy-blocker",
            reason: `固定调度参数下调度预算（${colocBatchTokens}）小于最大序列数（${colocMaxSeqs}）`,
            ruleIds: ["fixed-batched-lt-seqs"],
            safetyHeadroomGiB,
          },
        };
      } else if (fixedMode && card.family === "310P" && graphToUse !== "NONE") {
        poolEntry = {
          ok: false,
          report,
          effectiveGraphMode: graphToUse,
          safetyHeadroomGiB,
          failRecord: {
            mode: "colocated",
            category: "deploy-blocker",
            reason: `固定调度参数下 310P 不支持图模式 ${graphToUse}（需设为 NONE / --enforce-eager）`,
            ruleIds: ["fixed-310p-graph-mode"],
            safetyHeadroomGiB,
          },
        };
      } else if (report.fourQuestions.q2Capacity.oomStatus !== "fits") {
        const failRecord: Omit<EliminatedCandidateRecord, "id" | "topologyLabel"> = {
          mode: "colocated",
          category: "oom",
          reason: `7 级显存预算 OOM (${report.fourQuestions.q2Capacity.oomStatus})：${report.fourQuestions.q2Capacity.summary}`,
          ruleIds: [`oom:${report.fourQuestions.q2Capacity.oomStatus}`],
          safetyHeadroomGiB,
        };
        if (
          report.fourQuestions.q2Capacity.oomStatus === "weights_exceed_budget" ||
          report.fourQuestions.q2Capacity.oomStatus === "weights_plus_activation_exceed_budget"
        ) {
          weightOomTuples.set(weightTupleKey, failRecord);
        }
        poolEntry = {
          ok: false,
          report,
          effectiveGraphMode: graphToUse,
          safetyHeadroomGiB,
          failRecord,
        };
      } else if (report.fourQuestions.q1Fit.verdict === "blocked") {
        poolEntry = {
          ok: false,
          report,
          effectiveGraphMode: graphToUse,
          safetyHeadroomGiB,
          failRecord: {
            mode: "colocated",
            category: "deploy-blocker",
            reason: report.fourQuestions.q1Fit.blockers.map((b) => b.title).join("；"),
            ruleIds: report.fourQuestions.q1Fit.blockers.map((b) => b.id),
            safetyHeadroomGiB,
          },
        };
      } else if (report.headroomStatus === "overflow" || safetyHeadroomGiB < minSafetyHeadroomGiB) {
        poolEntry = {
          ok: false,
          report,
          effectiveGraphMode: graphToUse,
          safetyHeadroomGiB,
          failRecord: {
            mode: "colocated",
            category: "headroom-overflow",
            reason: `Stage-7 显存余量不足（${safetyHeadroomGiB.toFixed(2)} GiB < 安全下限 ${minSafetyHeadroomGiB.toFixed(2)} GiB）`,
            ruleIds: ["stage7-headroom-overflow"],
            safetyHeadroomGiB,
          },
        };
      } else {
        const isQuantized = cand.weightPrecision !== "bf16" && cand.weightPrecision !== "fp16";
        const knobCtx: KnobSandboxContext = {
          version: rawInput.version,
          soc: card.family,
          modelKind: knobModelKind,
          graphMode: toKnobGraphMode(graphToUse),
          tpSize: cand.tpSize,
          dpSize: cand.dpSize,
          ppSize: cand.ppSize,
          epEnabled: cand.enableEp,
          sleepMode: false,
          rforkEnabled: false,
          loraEnabled: false,
          pdRole: "none",
        };
        const knobSel: KnobSelectionMap = {
          ...(isQuantized ? { cli_quantization: "ascend" } : {}),
          cli_kv_cache_dtype: cand.kvCacheDtype,
          cli_gpu_memory_utilization: gpuMemoryUtilization,
          cli_max_num_batched_tokens: colocBatchTokens,
          cli_max_num_seqs: colocMaxSeqs,
          ...(graphToUse === "FULL_DECODE_ONLY" && card.family !== "310P"
            ? { cfg_enable_npugraph_ex: true }
            : {}),
        };

        const unifiedCtx = { ...knobCtx, ppSize: cand.ppSize, selections: knobSel };
        const unifiedBlockers = evaluateUnifiedCouplingPredicates(unifiedCtx).filter(
          (f) => f.severity === "blocker",
        );
        const knobEval = evaluateKnobRecipe(knobCtx, knobSel);
        if (unifiedBlockers.length > 0 || knobEval.blockers.length > 0) {
          const reasons = [...unifiedBlockers.map((b) => b.title), ...knobEval.blockers.map((b) => b.title)];
          poolEntry = {
            ok: false,
            report,
            effectiveGraphMode: graphToUse,
            safetyHeadroomGiB,
            failRecord: {
              mode: "colocated",
              category: "knob-trap",
              reason: Array.from(new Set(reasons)).join("；"),
              ruleIds: Array.from(
                new Set([
                  ...unifiedBlockers.map((b) => b.predicateId),
                  ...knobEval.blockers.map((b) => b.id),
                ]),
              ),
              safetyHeadroomGiB,
            },
          };
        } else {
          poolEntry = {
            ok: true,
            report,
            effectiveGraphMode: graphToUse,
            safetyHeadroomGiB,
            knobEval,
            cliCommand: buildCurrentPlanCliHint(report),
          };
        }
      }

      colocPoolEvalCache.set(poolKey, poolEntry);
    }

    if (!poolEntry.ok || !poolEntry.knobEval || !poolEntry.cliCommand) {
      if (poolEntry.failRecord) {
        eliminated.push({ id: cand.id, topologyLabel: label, ...poolEntry.failRecord });
      }
      continue;
    }

    const report = poolEntry.report;
    const knobEval = poolEntry.knobEval;
    const safetyHeadroomGiB = poolEntry.safetyHeadroomGiB;
    const effectiveLabel =
      poolEntry.effectiveGraphMode === cand.cudagraphMode
        ? label
        : formatColocatedLabel({ ...cand, cudagraphMode: poolEntry.effectiveGraphMode });

    const allocation = replicaPlacement(
      report,
      cand.replicaCount,
      !!rawInput.options?.exclusiveReplicas,
      cardsPerNode,
    );
    if (allocation.nodes > nodeCount) {
      eliminated.push({
        id: cand.id,
        topologyLabel: effectiveLabel,
        mode: "colocated",
        category: "deploy-blocker",
        reason: "独立整卡放置超出节点预算",
        ruleIds: ["node-capacity"],
      });
      continue;
    }
    const metrics = evaluateColocatedPhysics({
      plan: report,
      paramBreakdown,
      replicaCount: cand.replicaCount,
      concurrency,
      inputLen,
      outputLen,
      cardsPerNode,
    });
    if (metrics.maxSupportedConcurrency < 1) {
      eliminated.push({
        id: cand.id,
        topologyLabel: effectiveLabel,
        mode: "colocated",
        category: "concurrency-capacity",
        reason: "可用 KV 槽位不足以承载 1 条满长并发序列",
        ruleIds: ["kv-capacity-zero"],
        safetyHeadroomGiB,
      });
      continue;
    }

    const totalCardsUsed = allocation.ranks;
    const meetsSla =
      metrics.estimatedTtftMs <= targetTtftMs &&
      metrics.estimatedTpotMs <= targetTpotMs &&
      metrics.maxSupportedConcurrency >= concurrency;

    const warnings = [
      ...report.fourQuestions.q1Fit.warnings.map((w) => w.title),
      ...knobEval.perfTraps.map((t) => t.title),
    ];

    feasibleUnsorted.push({
      id: cand.id,
      topology: {
        mode: "colocated",
        label: effectiveLabel,
        totalCardsUsed,
        totalPhysicalCardsUsed: allocation.cards,
        nodesUsed: allocation.nodes,
        weightPrecision: cand.weightPrecision,
        kvCacheDtype: cand.kvCacheDtype,
        cudagraphMode: poolEntry.effectiveGraphMode,
        tpSize: cand.tpSize,
        ppSize: cand.ppSize,
        dpSize: cand.dpSize,
        epEnabled: cand.enableEp,
        replicaCount: cand.replicaCount,
      },
      metrics,
      meetsSla,
      slaSlack: {
        ttftMarginMs: Math.round((targetTtftMs - metrics.estimatedTtftMs) * 100) / 100,
        tpotMarginMs: Math.round((targetTpotMs - metrics.estimatedTpotMs) * 100) / 100,
        concurrencyMargin: metrics.maxSupportedConcurrency - concurrency,
      },
      isParetoOptimal: false,
      isSlaParetoOptimal: false,
      warningCount: warnings.length,
      warnings,
      knobSilentResets: knobEval.silentResets,
      knobPerfTraps: knobEval.perfTraps,
      cli: { primaryCommand: poolEntry.cliCommand },
      deployReport: report,
      knobEvaluation: knobEval,
    });
  }

  // ── 2. Evaluate Disaggregated PD Candidates (1P1D base pool deduplication across mPnD splits) ──
  const pMaxLen = fixedPrimary ? fixedPrimary.maxModelLen : maxModelLen;
  const pBatchTokens = fixedPrimary ? fixedPrimary.maxNumBatchedTokens : maxNumBatchedTokens;
  const pMaxSeqs = fixedPrimary ? fixedPrimary.maxNumSeqs : 64;
  const dMaxLen = fixedDecode ? fixedDecode.maxModelLen : maxModelLen;
  const dBatchTokens = fixedDecode ? fixedDecode.maxNumBatchedTokens : 1024;
  const dMaxSeqs = fixedDecode ? fixedDecode.maxNumSeqs : 256;
  const pInflightTokens = resolveSolverPdInflightTokens(
    schedulerMode,
    inputLen,
    pBatchTokens,
    rawInput.options?.fixedPrefillInflightTokens,
  );
  const pdSchedTag = `${schedulerCacheTag(schedulerMode, pMaxLen, pBatchTokens, pMaxSeqs, fixedPrimary)}/${schedulerCacheTag(schedulerMode, dMaxLen, dBatchTokens, dMaxSeqs, fixedDecode)}`;
  const pdPoolEvalCache = new Map<
    string,
    {
      readonly ok: boolean;
      readonly baseReport: PdDeployPlanReport;
      readonly effectiveDecodeGraph: CudaGraphMode;
      readonly mergedKnob?: KnobEvaluationResult;
      readonly cli?: { readonly prefillCommand: string; readonly decodeCommand: string };
      readonly failRecord?: Omit<EliminatedCandidateRecord, "id" | "topologyLabel">;
    }
  >();

  for (const cand of pdSpecs) {
    const label = formatPdLabel(cand);
    const pdPoolKey = `${cand.connector}|p${cand.prefillTp}x${cand.prefillPp}x${cand.prefillDp}:${cand.prefillEnableEp ? 1 : 0}:${cand.prefillGraphMode}|d${cand.decodeTp}x${cand.decodeDp}:${cand.decodeEnableEp ? 1 : 0}|${cand.weightPrecision}|${cand.kvCacheDtype}|${cand.decodeGraphMode}|${pdSchedTag}|pi${pInflightTokens}`;
    let poolEntry = pdPoolEvalCache.get(pdPoolKey);

    if (!poolEntry) {
      let decodeGraphToUse = cand.decodeGraphMode;
      const evalBase = (dGraph: CudaGraphMode): PdDeployPlanReport => {
        const globalPdKey = cacheSpecPrefix
          ? `pd|${cacheSpecPrefix}|hbm${totalDeviceGiB ?? "nominal"}/${decodeTotalDeviceGiB ?? "nominal"}|${rawInput.hardwareId}|${rawInput.version}|${pdPoolKey}|dg${dGraph}|u${gpuMemoryUtilization}`
          : null;
        return cachedEvaluatePdBasePlan(globalPdKey, {
          model: resolvedModel,
          version: rawInput.version,
          connector: cand.connector,
          prefillInflightTokensPerInstance: pInflightTokens,
          prefill: {
            cardId: rawInput.hardwareId,
            totalDeviceGiB,
            instanceCount: 1,
            weightPrecision: cand.weightPrecision,
            kvCacheDtype: cand.kvCacheDtype,
            tpSize: cand.prefillTp,
            ppSize: cand.prefillPp,
            dpSize: cand.prefillDp,
            pcpSize: 1,
            dcpSize: 1,
            enableEp: cand.prefillEnableEp,
            gpuMemoryUtilization,
            maxModelLen: pMaxLen,
            maxNumBatchedTokens: pBatchTokens,
            maxNumSeqs: pMaxSeqs,
            ...captureExtras(fixedPrimary),
            cudagraphMode: cand.prefillGraphMode,
            enforceEager: cand.prefillGraphMode === "NONE",
          },
          decode: {
            cardId: rawInput.hardwareId,
            totalDeviceGiB: decodeTotalDeviceGiB,
            instanceCount: 1,
            weightPrecision: cand.weightPrecision,
            kvCacheDtype: cand.kvCacheDtype,
            tpSize: cand.decodeTp,
            ppSize: 1,
            dpSize: cand.decodeDp,
            pcpSize: 1,
            dcpSize: 1,
            enableEp: cand.decodeEnableEp,
            gpuMemoryUtilization,
            maxModelLen: dMaxLen,
            maxNumBatchedTokens: dBatchTokens,
            maxNumSeqs: dMaxSeqs,
            ...captureExtras(fixedDecode),
            cudagraphMode: dGraph,
            enforceEager: dGraph === "NONE",
          },
        });
      };

      let baseReport = evalBase(decodeGraphToUse);
      // Automatic PIECEWISE fallback if FULL_DECODE_ONLY overflows Stage-7 headroom on Decode pool
      if (
        !fixedMode &&
        decodeGraphToUse === "FULL_DECODE_ONLY" &&
        baseReport.decodePlan.fourQuestions.q2Capacity.oomStatus === "fits" &&
        (baseReport.decodePlan.headroomStatus === "overflow" ||
          computeSafetyHeadroomGiB(baseReport.decodePlan) < minSafetyHeadroomGiB)
      ) {
        const fallback = evalBase("PIECEWISE");
        if (
          fallback.decodePlan.headroomStatus !== "overflow" &&
          computeSafetyHeadroomGiB(fallback.decodePlan) >= minSafetyHeadroomGiB
        ) {
          baseReport = fallback;
          decodeGraphToUse = "PIECEWISE";
        }
      }

      const pHeadroom = computeSafetyHeadroomGiB(baseReport.prefillPlan);
      const dHeadroom = computeSafetyHeadroomGiB(baseReport.decodePlan);
      const holdMargin = baseReport.kvHandoffAccounting.prefillPoolMarginAfterHoldGiB;
      const minPdHeadroom = Math.min(pHeadroom, dHeadroom, holdMargin);

      const pdFixedLenError = !fixedMode
        ? null
        : pMaxLen < inputLen + 1
          ? `固定调度参数下 Prefill 长度上限（${pMaxLen}）不足以容纳输入与占位 token（${inputLen + 1}）`
          : dMaxLen < rawReqLen
            ? `固定调度参数下 Decode 长度上限（${dMaxLen}）小于请求输入与输出之和（${rawReqLen}）`
            : pBatchTokens < pMaxSeqs
              ? `固定调度参数下 Prefill 调度预算（${pBatchTokens}）小于最大序列数（${pMaxSeqs}）`
              : dBatchTokens < dMaxSeqs
                ? `固定调度参数下 Decode 调度预算（${dBatchTokens}）小于最大序列数（${dMaxSeqs}）`
                : card.family === "310P" && (cand.prefillGraphMode !== "NONE" || decodeGraphToUse !== "NONE")
                  ? `固定调度参数下 310P 不支持非 NONE 图模式（P:${cand.prefillGraphMode} / D:${decodeGraphToUse}）`
                  : null;

      if (pdFixedLenError) {
        poolEntry = {
          ok: false,
          baseReport,
          effectiveDecodeGraph: decodeGraphToUse,
          failRecord: {
            mode: "disaggregated_pd",
            category: "deploy-blocker",
            reason: pdFixedLenError,
            ruleIds: ["fixed-pd-scheduler"],
            safetyHeadroomGiB: minPdHeadroom,
          },
        };
      } else if (
        baseReport.prefillPlan.fourQuestions.q2Capacity.oomStatus !== "fits" ||
        baseReport.decodePlan.fourQuestions.q2Capacity.oomStatus !== "fits"
      ) {
        poolEntry = {
          ok: false,
          baseReport,
          effectiveDecodeGraph: decodeGraphToUse,
          failRecord: {
            mode: "disaggregated_pd",
            category: "oom",
            reason: `PD 池显存 OOM（P:${baseReport.prefillPlan.fourQuestions.q2Capacity.oomStatus} / D:${baseReport.decodePlan.fourQuestions.q2Capacity.oomStatus}）`,
            ruleIds: [
              `p-oom:${baseReport.prefillPlan.fourQuestions.q2Capacity.oomStatus}`,
              `d-oom:${baseReport.decodePlan.fourQuestions.q2Capacity.oomStatus}`,
            ],
            safetyHeadroomGiB: minPdHeadroom,
          },
        };
      } else if (baseReport.crossPoolChecks.verdict === "blocked") {
        const blockers = baseReport.crossPoolChecks.findings.filter((f) => f.severity === "error");
        poolEntry = {
          ok: false,
          baseReport,
          effectiveDecodeGraph: decodeGraphToUse,
          failRecord: {
            mode: "disaggregated_pd",
            category: "pd-cross-pool-blocker",
            reason: blockers.map((b) => b.title).join("；"),
            ruleIds: blockers.map((b) => b.id),
            safetyHeadroomGiB: minPdHeadroom,
          },
        };
      } else if (
        baseReport.prefillPlan.fourQuestions.q1Fit.verdict === "blocked" ||
        baseReport.decodePlan.fourQuestions.q1Fit.verdict === "blocked"
      ) {
        const blockers = [
          ...baseReport.prefillPlan.fourQuestions.q1Fit.blockers,
          ...baseReport.decodePlan.fourQuestions.q1Fit.blockers,
        ];
        poolEntry = {
          ok: false,
          baseReport,
          effectiveDecodeGraph: decodeGraphToUse,
          failRecord: {
            mode: "disaggregated_pd",
            category: "deploy-blocker",
            reason: blockers.map((b) => b.title).join("；"),
            ruleIds: blockers.map((b) => b.id),
            safetyHeadroomGiB: minPdHeadroom,
          },
        };
      } else if (
        baseReport.prefillPlan.headroomStatus === "overflow" ||
        baseReport.decodePlan.headroomStatus === "overflow" ||
        minPdHeadroom < minSafetyHeadroomGiB
      ) {
        poolEntry = {
          ok: false,
          baseReport,
          effectiveDecodeGraph: decodeGraphToUse,
          failRecord: {
            mode: "disaggregated_pd",
            category: "headroom-overflow",
            reason: `PD 池 Stage-7 或 P 端押块余量不足（${minPdHeadroom.toFixed(2)} GiB < ${minSafetyHeadroomGiB.toFixed(2)} GiB）`,
            ruleIds: ["pd-headroom-overflow"],
            safetyHeadroomGiB: minPdHeadroom,
          },
        };
      } else {
        const knobConnector = toKnobConnectorValue(cand.connector);
        const isQuantized = cand.weightPrecision !== "bf16" && cand.weightPrecision !== "fp16";
        const pCtx: KnobSandboxContext = {
          version: rawInput.version,
          soc: card.family,
          modelKind: knobModelKind,
          graphMode: toKnobGraphMode(cand.prefillGraphMode),
          tpSize: cand.prefillTp,
          dpSize: cand.prefillDp,
          ppSize: cand.prefillPp,
          epEnabled: cand.prefillEnableEp,
          sleepMode: false,
          rforkEnabled: false,
          loraEnabled: false,
          pdRole: "prefill",
        };
        const pSel: KnobSelectionMap = {
          ...(isQuantized ? { cli_quantization: "ascend" } : {}),
          cli_kv_cache_dtype: cand.kvCacheDtype,
          cli_gpu_memory_utilization: gpuMemoryUtilization,
          cli_max_num_batched_tokens: pBatchTokens,
          cli_max_num_seqs: pMaxSeqs,
          ...(knobConnector ? { cli_kv_transfer_connector: knobConnector } : {}),
        };
        const dCtx: KnobSandboxContext = {
          version: rawInput.version,
          soc: card.family,
          modelKind: knobModelKind,
          graphMode: toKnobGraphMode(decodeGraphToUse),
          tpSize: cand.decodeTp,
          dpSize: cand.decodeDp,
          ppSize: 1,
          epEnabled: cand.decodeEnableEp,
          sleepMode: false,
          rforkEnabled: false,
          loraEnabled: false,
          pdRole: "decode",
        };
        const dSel: KnobSelectionMap = {
          ...(isQuantized ? { cli_quantization: "ascend" } : {}),
          cli_kv_cache_dtype: cand.kvCacheDtype,
          cli_gpu_memory_utilization: gpuMemoryUtilization,
          cli_max_num_batched_tokens: dBatchTokens,
          cli_max_num_seqs: dMaxSeqs,
          ...(knobConnector ? { cli_kv_transfer_connector: knobConnector } : {}),
          ...(decodeGraphToUse === "FULL_DECODE_ONLY" && card.family !== "310P"
            ? { cfg_enable_npugraph_ex: true }
            : {}),
        };
        const unifiedBlockers = [
          ...evaluateUnifiedCouplingPredicates({ ...pCtx, ppSize: cand.prefillPp, selections: pSel }),
          ...evaluateUnifiedCouplingPredicates({ ...dCtx, ppSize: 1, selections: dSel }),
        ].filter((f) => f.severity === "blocker");
        const mergedKnob = mergeKnobEvaluations(
          evaluateKnobRecipe(pCtx, pSel),
          evaluateKnobRecipe(dCtx, dSel),
        );
        if (unifiedBlockers.length > 0 || mergedKnob.blockers.length > 0) {
          poolEntry = {
            ok: false,
            baseReport,
            effectiveDecodeGraph: decodeGraphToUse,
            failRecord: {
              mode: "disaggregated_pd",
              category: "knob-trap",
              reason: Array.from(
                new Set([...unifiedBlockers.map((b) => b.title), ...mergedKnob.blockers.map((b) => b.title)]),
              ).join("；"),
              ruleIds: Array.from(
                new Set([
                  ...unifiedBlockers.map((b) => b.predicateId),
                  ...mergedKnob.blockers.map((b) => b.id),
                ]),
              ),
              safetyHeadroomGiB: minPdHeadroom,
            },
          };
        } else {
          poolEntry = {
            ok: true,
            baseReport,
            effectiveDecodeGraph: decodeGraphToUse,
            mergedKnob,
            cli: buildPdServeCliCommands(baseReport),
          };
        }
      }
      pdPoolEvalCache.set(pdPoolKey, poolEntry);
    }

    if (!poolEntry.ok || !poolEntry.mergedKnob || !poolEntry.cli) {
      if (poolEntry.failRecord) {
        eliminated.push({ id: cand.id, topologyLabel: label, ...poolEntry.failRecord });
      }
      continue;
    }

    const scaledReport = scalePdReportClusterTotals(
      poolEntry.baseReport,
      cand.prefillInstances,
      cand.decodeInstances,
      rawInput.options?.exclusivePools ? undefined : cardsPerNode,
    );
    if (scaledReport.clusterTotals.totalNodes > nodeCount) {
      eliminated.push({
        id: cand.id,
        topologyLabel: label,
        mode: "disaggregated_pd",
        category: "deploy-blocker",
        reason: "双池整卡放置超出节点预算",
        ruleIds: ["pd-node-capacity"],
      });
      continue;
    }
    const metrics = evaluateDisaggregatedPdPhysics({
      pdReport: scaledReport,
      paramBreakdown,
      concurrency,
      inputLen,
      outputLen,
      cardsPerNode,
    });
    if (metrics.maxSupportedConcurrency < 1) {
      eliminated.push({
        id: cand.id,
        topologyLabel: label,
        mode: "disaggregated_pd",
        category: "concurrency-capacity",
        reason: "Decode 池可用 KV 槽位不足以承载 1 条满长并发序列",
        ruleIds: ["pd-kv-capacity-zero"],
        safetyHeadroomGiB: metrics.safetyHeadroomGiB,
      });
      continue;
    }

    const meetsSla =
      metrics.estimatedTtftMs <= targetTtftMs &&
      metrics.estimatedTpotMs <= targetTpotMs &&
      metrics.maxSupportedConcurrency >= concurrency;

    const warnings = [
      ...scaledReport.crossPoolChecks.findings.filter((f) => f.severity === "warn").map((w) => w.title),
      ...scaledReport.prefillPlan.fourQuestions.q1Fit.warnings.map((w) => `[P] ${w.title}`),
      ...scaledReport.decodePlan.fourQuestions.q1Fit.warnings.map((w) => `[D] ${w.title}`),
      ...poolEntry.mergedKnob.perfTraps.map((t) => t.title),
    ];

    feasibleUnsorted.push({
      id: cand.id,
      topology: {
        mode: "disaggregated_pd",
        label:
          poolEntry.effectiveDecodeGraph === cand.decodeGraphMode
            ? label
            : formatPdLabel({ ...cand, decodeGraphMode: poolEntry.effectiveDecodeGraph }),
        totalCardsUsed: scaledReport.clusterTotals.totalRanks,
        totalPhysicalCardsUsed: scaledReport.clusterTotals.totalPhysicalCards,
        nodesUsed: scaledReport.clusterTotals.totalNodes,
        weightPrecision: cand.weightPrecision,
        kvCacheDtype: cand.kvCacheDtype,
        cudagraphMode: poolEntry.effectiveDecodeGraph,
        tpSize: cand.decodeTp,
        ppSize: 1,
        dpSize: cand.decodeDp,
        epEnabled: cand.decodeEnableEp,
        replicaCount: cand.prefillInstances + cand.decodeInstances,
        prefillInstances: cand.prefillInstances,
        decodeInstances: cand.decodeInstances,
        prefillTp: cand.prefillTp,
        prefillPp: cand.prefillPp,
        prefillDp: cand.prefillDp,
        decodeTp: cand.decodeTp,
        decodeDp: cand.decodeDp,
        pdConnector: cand.connector,
      },
      metrics,
      meetsSla,
      slaSlack: {
        ttftMarginMs: Math.round((targetTtftMs - metrics.estimatedTtftMs) * 100) / 100,
        tpotMarginMs: Math.round((targetTpotMs - metrics.estimatedTpotMs) * 100) / 100,
        concurrencyMargin: metrics.maxSupportedConcurrency - concurrency,
      },
      isParetoOptimal: false,
      isSlaParetoOptimal: false,
      warningCount: warnings.length,
      warnings,
      knobSilentResets: poolEntry.mergedKnob.silentResets,
      knobPerfTraps: poolEntry.mergedKnob.perfTraps,
      cli: {
        primaryCommand: `# Prefill Pool (×${cand.prefillInstances})\n${poolEntry.cli.prefillCommand}\n\n# Decode Pool (×${cand.decodeInstances})\n${poolEntry.cli.decodeCommand}`,
        prefillCommand: poolEntry.cli.prefillCommand,
        decodeCommand: poolEntry.cli.decodeCommand,
      },
      pdReport: scaledReport,
      knobEvaluation: poolEntry.mergedKnob,
    });
  }

  // ── 3. Compute Pareto Non-Dominated Frontiers & Named Picks ──
  const maxFrontierPlans = rawInput.options?.maxFrontierPlans;
  const rawFrontier = extractParetoFrontier(feasibleUnsorted, maxFrontierPlans);
  const rawSlaFrontier = extractParetoFrontier(
    feasibleUnsorted.filter((p) => p.meetsSla),
    maxFrontierPlans,
  );
  const frontierIds = new Set(rawFrontier.map((p) => p.id));
  const slaFrontierIds = new Set(rawSlaFrontier.map((p) => p.id));

  const feasiblePlans = sortParetoCandidatesDeterministically(feasibleUnsorted).map((p) => ({
    ...p,
    isParetoOptimal: frontierIds.has(p.id),
    isSlaParetoOptimal: slaFrontierIds.has(p.id),
  }));
  const frontierPlans = feasiblePlans.filter((p) => p.isParetoOptimal);
  const slaFrontierPlans = feasiblePlans.filter((p) => p.isSlaParetoOptimal);

  const pickPool = slaFrontierPlans.length > 0 ? slaFrontierPlans : frontierPlans;
  const picks = selectNamedPicks(pickPool);
  const slaMeetingCount = feasiblePlans.filter((p) => p.meetsSla).length;

  let slaDiagnostic: string | null = null;
  if (feasiblePlans.length === 0) {
    slaDiagnostic = `全部 ${colocatedSpecs.length + pdSpecs.length} 个候选拓扑均因显存 OOM、余量不足或规则阻断被淘汰，建议扩容卡数或更换更大显存卡型（当前 ${card.shortName} × ${totalLogicalCards} 卡）。`;
  } else if (slaMeetingCount === 0) {
    const bestTtft = Math.min(...feasiblePlans.map((p) => p.metrics.estimatedTtftMs));
    const bestTpot = Math.min(...feasiblePlans.map((p) => p.metrics.estimatedTpotMs));
    const bestConc = Math.max(...feasiblePlans.map((p) => p.metrics.maxSupportedConcurrency));
    slaDiagnostic = `在 ${totalLogicalCards} × ${card.shortName} 上共有 ${feasiblePlans.length} 个合法无坑方案，但未同时满足 SLA（目标 TTFT ≤ ${targetTtftMs}ms / TPOT ≤ ${targetTpotMs}ms / 并发 ≥ ${concurrency}；最优可达 TTFT=${bestTtft}ms、TPOT=${bestTpot}ms、最大并发=${bestConc}）。`;
  }

  return {
    input: {
      modelId: rawInput.modelId,
      modelName: resolvedModel.displayName,
      hardwareId: rawInput.hardwareId,
      hardwareName: card.name,
      socProfile: ascendFamilyToSocProfile(card.family),
      nodeCount,
      cardsPerNode,
      totalLogicalCards,
      version: rawInput.version,
      targetTtftMs,
      targetTpotMs,
      concurrency,
      inputLen,
      outputLen,
    },
    card,
    resolvedModel,
    totalEnumerated: colocatedSpecs.length + pdSpecs.length,
    poolEvaluatedCount: colocPoolEvalCache.size + pdPoolEvalCache.size,
    feasibleCount: feasiblePlans.length,
    slaMeetingCount,
    feasiblePlans,
    frontierPlans,
    slaFrontierPlans,
    picks,
    eliminated,
    eliminationSummary: buildEliminationSummary(eliminated),
    slaDiagnostic,
  };
}
