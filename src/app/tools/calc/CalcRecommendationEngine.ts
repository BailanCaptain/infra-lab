import {
  type AscendCalcCardId,
  buildCurrentPlanCliHint,
  type DeployPlanInput,
  type DeployPlanReport,
  evaluateDeployPlan,
  getCardMaxRanksPerNode,
  type KvCacheDtype,
  type WeightPrecision,
} from "../../../sim/modelspec/deployCalculator";
import { type CaptureSettings, captureSettings } from "../../../sim/modelspec/graphCapture";
import { type CudaGraphMode, isV034OrMain, type RuleVersion } from "../../../sim/rules/types";
export interface CalcState extends CaptureSettings {
  version: RuleVersion;
  cliModelName?: string | undefined;
  cardId: AscendCalcCardId;
  weightPrecision: WeightPrecision;
  activationDtype?: "bfloat16" | "float16" | undefined;
  kvCacheDtype: KvCacheDtype;
  indexerKvDtype?: "int8" | undefined;
  weightNzMode: 0 | 1 | 2;
  enableMlapo?: boolean | undefined;
  tpSize: number;
  ppSize: number;
  dpSize: number;
  dpLocalSize?: number | undefined;
  pcpSize: number;
  dcpSize: number;
  enableEp: boolean;
  enableSharedExpertDp?: boolean | undefined;
  enableEplb?: boolean | undefined;
  numRedundantExperts?: number | undefined;
  blockSize?: number | undefined;
  numSpecTokens?: number | undefined;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  totalDeviceGiB?: number | undefined;
  gpuMemoryUtilization: number;
  maxModelLen: number;
  autoMaxModelLen?: "auto" | "-1" | undefined;
  allowLongMaxModelLen?: boolean | undefined;
  hcclBuffsizeMiB?: number | undefined;
  maxNumBatchedTokens: number;
  maxNumSeqs: number;
  cudagraphMode: CudaGraphMode;
  useV2ModelRunner: boolean | undefined;
  prefillTokens: number;
  decodeBatchSize: number;
  decodeContextLen: number;
}

export const ALLOWED_UI_PARALLEL_SIZES = [1, 2, 4, 8] as const;
export const ALLOWED_UI_PARALLEL_SET = new Set<number>(ALLOWED_UI_PARALLEL_SIZES);

const POWER_OF_TWO_TOPOLOGIES: ReadonlyArray<readonly [number, number, number]> = (() => {
  const list: Array<[number, number, number]> = [];
  for (const tp of ALLOWED_UI_PARALLEL_SIZES) {
    for (const pp of ALLOWED_UI_PARALLEL_SIZES) {
      for (const dp of ALLOWED_UI_PARALLEL_SIZES) {
        if (tp * pp * dp <= 64) {
          list.push([tp, pp, dp]);
        }
      }
    }
  }
  list.sort((a, b) => {
    const cardsA = a[0] * a[1] * a[2];
    const cardsB = b[0] * b[1] * b[2];
    if (cardsA !== cardsB) return cardsA - cardsB;
    const dpPenaltyA = a[2] > 1 ? 1 : 0;
    const dpPenaltyB = b[2] > 1 ? 1 : 0;
    if (dpPenaltyA !== dpPenaltyB) return dpPenaltyA - dpPenaltyB;
    if (a[1] !== b[1]) return a[1] - b[1];
    return b[0] - a[0];
  });
  return list;
})();

export function formatHumanPrecisionLabel(prec: WeightPrecision): string {
  switch (prec) {
    case "bf16":
      return "BF16";
    case "fp16":
      return "FP16";
    case "w8a8":
      return "静态 INT8";
    case "w8a8_dynamic":
      return "动态 INT8";
    case "w4a8":
      return "W4A8";
    case "fp8_block":
      return "FP8_BLOCK";
    case "w8a8sc_310p":
      return "W8A8SC";
  }
}

export function formatShortPrecisionCode(prec: WeightPrecision): string {
  if (prec === "w8a8sc_310p") return "W8A8SC";
  if (prec === "w8a8_dynamic") return "W8A8_DYN";
  return prec.toUpperCase();
}

export function formatTopologySummaryBadge(input: {
  tpSize: number;
  ppSize: number;
  dpSize: number;
  pcpSize?: number | undefined;
  dcpSize?: number | undefined;
  enableEp?: boolean | undefined;
}): string {
  const parts = [`TP=${input.tpSize}`];
  if (input.ppSize > 1) parts.push(`PP=${input.ppSize}`);
  if (input.dpSize > 1) parts.push(`DP=${input.dpSize}`);
  if ((input.pcpSize ?? 1) > 1) parts.push(`PCP=${input.pcpSize}`);
  if ((input.dcpSize ?? 1) > 1) parts.push(`DCP=${input.dcpSize}`);
  if (input.enableEp) parts.push("EP");
  return parts.join(" · ");
}

export function isHardOverflowOrBlocked(plan: DeployPlanReport): boolean {
  const oom = plan.fourQuestions.q2Capacity.oomStatus;
  return (
    plan.fourQuestions.q1Fit.verdict === "blocked" ||
    (oom !== "fits" && oom !== "tight_budget_oom_risk") ||
    plan.headroomStatus === "overflow"
  );
}

export function isCurrentDeployPlanValid(plan: DeployPlanReport): boolean {
  return !isHardOverflowOrBlocked(plan);
}

export function extractStateFromPlan(plan: DeployPlanReport, currentState?: Partial<CalcState>): CalcState {
  const s = plan.inputSummary;
  const hasExplicitV2 = currentState !== undefined && "useV2ModelRunner" in currentState;
  const hasExplicitCliModelName = currentState !== undefined && "cliModelName" in currentState;
  const effCliModelName = hasExplicitCliModelName ? currentState.cliModelName : s.cliModelName;
  return {
    version: currentState?.version ?? plan.version,
    ...(effCliModelName ? { cliModelName: effCliModelName } : {}),
    cardId: currentState?.cardId ?? plan.card.id,
    weightPrecision: currentState?.weightPrecision ?? s.weightPrecision,
    ...((currentState?.activationDtype ?? s.activationDtype)
      ? { activationDtype: currentState?.activationDtype ?? s.activationDtype }
      : {}),
    kvCacheDtype: currentState?.kvCacheDtype ?? s.kvCacheDtype,
    indexerKvDtype: currentState?.indexerKvDtype ?? s.indexerKvDtype,
    weightNzMode: currentState?.weightNzMode ?? s.weightNzMode,
    enableMlapo: currentState?.enableMlapo ?? s.enableMlapo,
    tpSize: currentState?.tpSize ?? s.tpSize,
    ppSize: currentState?.ppSize ?? s.ppSize,
    dpSize: currentState?.dpSize ?? s.dpSize,
    ...((currentState?.dpLocalSize ?? s.dpLocalSize) !== undefined
      ? { dpLocalSize: currentState?.dpLocalSize ?? s.dpLocalSize }
      : {}),
    pcpSize: currentState?.pcpSize ?? s.pcpSize,
    dcpSize: currentState?.dcpSize ?? s.dcpSize,
    enableEp: currentState?.enableEp ?? s.requestedEnableEp ?? s.enableEp,
    ...((currentState?.enableSharedExpertDp ?? s.enableSharedExpertDp) ? { enableSharedExpertDp: true } : {}),
    ...((currentState?.enableEplb ?? s.enableEplb) ? { enableEplb: true } : {}),
    ...((currentState?.numRedundantExperts ?? s.numRedundantExperts) !== undefined &&
    (currentState?.numRedundantExperts ?? s.numRedundantExperts ?? 0) > 0
      ? { numRedundantExperts: currentState?.numRedundantExperts ?? s.numRedundantExperts }
      : {}),
    ...(currentState?.blockSize !== undefined
      ? { blockSize: currentState.blockSize }
      : s.userSpecifiedBlockSize
        ? { blockSize: s.requestedBlockSize }
        : {}),
    ...(currentState?.numSpecTokens !== undefined
      ? { numSpecTokens: currentState.numSpecTokens }
      : s.numSpecTokens > 0
        ? { numSpecTokens: s.numSpecTokens }
        : {}),
    ...((currentState?.speculativeConfig ?? s.speculativeConfig)
      ? { speculativeConfig: currentState?.speculativeConfig ?? s.speculativeConfig }
      : {}),
    totalDeviceGiB: currentState?.totalDeviceGiB ?? s.totalDeviceGiB,
    gpuMemoryUtilization: currentState?.gpuMemoryUtilization ?? s.gpuMemoryUtilization,
    maxModelLen: currentState?.maxModelLen ?? s.maxModelLen,
    ...((currentState?.autoMaxModelLen ?? s.autoMaxModelLen)
      ? { autoMaxModelLen: currentState?.autoMaxModelLen ?? s.autoMaxModelLen }
      : {}),
    ...((currentState?.allowLongMaxModelLen ?? s.allowLongMaxModelLen) ? { allowLongMaxModelLen: true } : {}),
    ...((currentState?.hcclBuffsizeMiB ?? s.hcclBuffsizeMiB) !== undefined
      ? { hcclBuffsizeMiB: currentState?.hcclBuffsizeMiB ?? s.hcclBuffsizeMiB }
      : {}),
    maxNumBatchedTokens: currentState?.maxNumBatchedTokens ?? s.maxNumBatchedTokens,
    maxNumSeqs: currentState?.maxNumSeqs ?? s.maxNumSeqs,
    ...captureSettings(currentState ?? s),
    cudagraphMode: currentState?.cudagraphMode ?? (s.enforceEager ? "NONE" : s.cudagraphMode),
    useV2ModelRunner: hasExplicitV2
      ? currentState.useV2ModelRunner
      : s.userSpecifiedUseV2ModelRunner
        ? Boolean(s.useV2ModelRunner)
        : undefined,
    prefillTokens: currentState?.prefillTokens ?? plan.roofline.prefillTokens,
    decodeBatchSize: currentState?.decodeBatchSize ?? plan.roofline.decodeBatchSize,
    decodeContextLen: currentState?.decodeContextLen ?? plan.roofline.decodeContextLen,
  };
}

export interface CanonicalRecommendationWeightOptions {
  readonly quantPrecisionMap?: DeployPlanInput["quantPrecisionMap"];
  readonly draftModelSpec?: DeployPlanInput["draftModelSpec"];
  readonly draftWeightPrecision?: DeployPlanInput["draftWeightPrecision"];
  readonly isCustomConfigJson?: boolean | undefined;
}

export function evaluateCalcState(
  spec: DeployPlanInput["model"],
  s: CalcState,
  options?: CanonicalRecommendationWeightOptions,
): DeployPlanReport {
  return evaluateDeployPlan({
    model: spec,
    ...(s.cliModelName ? { cliModelName: s.cliModelName } : {}),
    cardId: s.cardId,
    version: s.version,
    weightPrecision: s.weightPrecision,
    ...(s.activationDtype ? { activationDtype: s.activationDtype } : {}),
    kvCacheDtype: s.kvCacheDtype,
    indexerKvDtype: s.indexerKvDtype,
    weightNzMode: s.weightNzMode,
    ...(s.enableMlapo !== undefined ? { enableMlapo: s.enableMlapo } : {}),
    tpSize: s.tpSize,
    ppSize: s.ppSize,
    dpSize: s.dpSize,
    ...(s.dpLocalSize !== undefined ? { dpLocalSize: s.dpLocalSize } : {}),
    pcpSize: s.pcpSize,
    dcpSize: s.dcpSize,
    enableEp: s.enableEp,
    ...(s.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
    ...(s.enableEplb ? { enableEplb: true } : {}),
    ...(s.numRedundantExperts !== undefined && s.numRedundantExperts > 0
      ? { numRedundantExperts: s.numRedundantExperts }
      : {}),
    ...(s.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: s.hcclBuffsizeMiB } : {}),
    ...(s.useV2ModelRunner !== undefined ? { useV2ModelRunner: s.useV2ModelRunner } : {}),
    ...(s.blockSize !== undefined ? { blockSize: s.blockSize, userSpecifiedBlockSize: true } : {}),
    ...(s.numSpecTokens !== undefined && s.numSpecTokens > 0 ? { numSpecTokens: s.numSpecTokens } : {}),
    ...(s.speculativeConfig ? { speculativeConfig: s.speculativeConfig } : {}),
    ...(options?.quantPrecisionMap ? { quantPrecisionMap: options.quantPrecisionMap } : {}),
    ...(options?.draftModelSpec ? { draftModelSpec: options.draftModelSpec } : {}),
    ...(options?.draftWeightPrecision ? { draftWeightPrecision: options.draftWeightPrecision } : {}),
    ...(options?.isCustomConfigJson ? { isCustomConfigJson: true } : {}),
    totalDeviceGiB: s.totalDeviceGiB,
    gpuMemoryUtilization: s.gpuMemoryUtilization,
    ...(s.autoMaxModelLen ? { autoMaxModelLen: s.autoMaxModelLen } : { maxModelLen: s.maxModelLen }),
    ...(s.allowLongMaxModelLen ? { allowLongMaxModelLen: true } : {}),
    maxNumBatchedTokens: s.maxNumBatchedTokens,
    maxNumSeqs: s.maxNumSeqs,
    ...captureSettings(s),
    cudagraphMode: s.cudagraphMode,
    enforceEager: s.cudagraphMode === "NONE",
    prefillTokens: s.prefillTokens,
    decodeBatchSize: s.decodeBatchSize,
    decodeContextLen: s.decodeContextLen,
  });
}

export interface CanonicalRecommendedPlan {
  readonly nextState: CalcState;
  readonly nextPlan: DeployPlanReport;
  readonly summary: string;
  readonly buttonLabel: string;
  readonly cliHint: string;
  readonly rationale: string;
  readonly theoreticalMinCards: number | null;
  readonly canonicalCards: number;
}

export function resolveCanonicalRecommendedPlan(
  plan: DeployPlanReport,
  currentState?: Partial<CalcState>,
  weightOptions?: CanonicalRecommendationWeightOptions,
): CanonicalRecommendedPlan | null {
  const base = extractStateFromPlan(plan, currentState);
  const q4 = plan.fourQuestions.q4Recommendation;
  const theoreticalMatch = /建议起步\s+(\d+)\s+逻辑设备/.exec(q4.rationale);
  const theoreticalMinCards = theoreticalMatch ? Number(theoreticalMatch[1]) : null;

  const normalizeCandidate = (cand: CalcState): CalcState => {
    let useV2 = cand.useV2ModelRunner;
    if (isV034OrMain(cand.version) && useV2 === false) {
      useV2 = undefined;
    }
    if (cand.pcpSize > 1 && cand.version === "v0.30.0") {
      useV2 = true;
    }
    if (
      plan.spec.engram?.enabled &&
      plan.spec.engram.cpuOffload === false &&
      cand.version === "v0.30.0" &&
      useV2 === true &&
      cand.pcpSize === 1
    ) {
      useV2 = undefined;
    }
    let kvDtype = cand.kvCacheDtype;
    if (kvDtype === "mxfp8" && (plan.card.family !== "A5" || plan.wave4Arch.hasCsa2)) {
      kvDtype = "auto";
    }
    const hasQuantWeights =
      cand.weightPrecision === "w8a8" ||
      cand.weightPrecision === "w8a8_dynamic" ||
      cand.weightPrecision === "w4a8" ||
      cand.weightPrecision === "w8a8sc_310p";
    if (kvDtype === "int8" && !hasQuantWeights && !plan.wave4Arch.hasMla) {
      kvDtype = "auto";
    }
    let cgMode = cand.cudagraphMode;
    if (plan.card.family === "310P") {
      cgMode = "NONE";
    } else if (cand.pcpSize > 1 && (cgMode === "FULL" || cgMode === "FULL_AND_PIECEWISE")) {
      cgMode = "PIECEWISE";
    }
    const canUseEplb = plan.card.family === "A3" || plan.card.family === "A5";
    const epWorld = cand.tpSize * cand.dpSize * cand.pcpSize;
    let enableEplb = cand.enableEplb;
    let numRedundantExperts = cand.numRedundantExperts;
    if (!cand.enableEp || !canUseEplb) {
      enableEplb = undefined;
      numRedundantExperts = undefined;
    } else if (enableEplb && numRedundantExperts !== undefined && numRedundantExperts > 0) {
      if (epWorld <= 1) {
        enableEplb = undefined;
        numRedundantExperts = undefined;
      } else if (numRedundantExperts % epWorld !== 0) {
        numRedundantExperts = Math.max(epWorld, Math.round(numRedundantExperts / epWorld) * epWorld);
      }
    }
    const enableSharedExpertDp =
      cand.enableEp && cand.tpSize > 1 && cand.enableSharedExpertDp ? true : undefined;
    return {
      ...cand,
      useV2ModelRunner: useV2,
      kvCacheDtype: kvDtype,
      cudagraphMode: cgMode,
      enableEplb,
      numRedundantExperts,
      enableSharedExpertDp,
    };
  };

  const utilCandidates = Array.from(
    new Set(
      [
        q4.recommendedGpuMemoryUtilization,
        base.gpuMemoryUtilization <= 0.92 ? base.gpuMemoryUtilization : undefined,
        plan.card.family === "310P" ? 0.85 : plan.isMoe ? 0.9 : 0.92,
        0.88,
        0.85,
      ].filter((u): u is number => typeof u === "number" && Number.isFinite(u) && u >= 0.1 && u <= 0.99),
    ),
  );

  const cgFallbacks = (initialCg: CudaGraphMode): CudaGraphMode[] => {
    const out: CudaGraphMode[] = [initialCg];
    if (plan.card.family !== "310P" && !out.includes("PIECEWISE")) {
      out.push("PIECEWISE");
    }
    if (!out.includes("NONE")) out.push("NONE");
    return out;
  };

  let fallbackTightMatch: { state: CalcState; report: DeployPlanReport } | null = null;

  const tryTuple = (
    tp: number,
    pp: number,
    dp: number,
    pcp: number,
    dcp: number,
    ep: boolean,
    prec: WeightPrecision,
  ): { state: CalcState; report: DeployPlanReport } | null => {
    if (
      !ALLOWED_UI_PARALLEL_SET.has(tp) ||
      !ALLOWED_UI_PARALLEL_SET.has(pp) ||
      !ALLOWED_UI_PARALLEL_SET.has(dp) ||
      !ALLOWED_UI_PARALLEL_SET.has(pcp) ||
      !ALLOWED_UI_PARALLEL_SET.has(dcp) ||
      tp * pp * dp * pcp > 64
    ) {
      return null;
    }
    const primaryUtil = utilCandidates[0] ?? base.gpuMemoryUtilization;
    const firstBase = normalizeCandidate({
      ...base,
      tpSize: tp,
      ppSize: pp,
      dpSize: dp,
      pcpSize: pcp,
      dcpSize: dcp,
      enableEp: plan.isMoe ? ep : false,
      weightPrecision: prec,
      gpuMemoryUtilization: primaryUtil,
    });
    const firstReport = evaluateCalcState(plan.spec, firstBase, weightOptions);
    if (isCurrentDeployPlanValid(firstReport)) {
      if (firstReport.fourQuestions.q2Capacity.oomStatus === "fits") {
        return { state: firstBase, report: firstReport };
      }
      if (!fallbackTightMatch) {
        fallbackTightMatch = { state: firstBase, report: firstReport };
      }
    }
    const firstOom = firstReport.fourQuestions.q2Capacity.oomStatus;
    // Lowering `u` or changing `cudagraphMode` ONLY rescues Stage-7 `headroomStatus === "overflow"`,
    // never Stage 3–6 budget OOM or head/expert divisibility blockers.
    if (
      (firstOom !== "fits" && firstOom !== "tight_budget_oom_risk") ||
      firstReport.headroomStatus !== "overflow"
    ) {
      return null;
    }
    for (const u of utilCandidates) {
      const normalizedBase = normalizeCandidate({
        ...base,
        tpSize: tp,
        ppSize: pp,
        dpSize: dp,
        pcpSize: pcp,
        dcpSize: dcp,
        enableEp: plan.isMoe ? ep : false,
        weightPrecision: prec,
        gpuMemoryUtilization: u,
      });
      for (const cg of cgFallbacks(normalizedBase.cudagraphMode)) {
        if (u === primaryUtil && cg === firstBase.cudagraphMode) continue;
        const candState: CalcState = { ...normalizedBase, cudagraphMode: cg };
        const report = evaluateCalcState(plan.spec, candState, weightOptions);
        if (!isCurrentDeployPlanValid(report)) continue;
        if (report.fourQuestions.q2Capacity.oomStatus === "fits") {
          return { state: candState, report };
        }
        if (!fallbackTightMatch) {
          fallbackTightMatch = { state: candState, report };
        }
      }
    }
    return null;
  };

  let winner: { state: CalcState; report: DeployPlanReport } | null = null;

  if (!q4.unsolvable && q4.recommendedTp !== null) {
    winner = tryTuple(
      q4.recommendedTp,
      q4.recommendedPp ?? 1,
      q4.recommendedDp ?? 1,
      q4.recommendedPcp ?? base.pcpSize,
      q4.recommendedDcp ?? base.dcpSize,
      q4.recommendedEnableEp,
      q4.recommendedPrecision,
    );
  }

  if (!winner) {
    const precOrder = Array.from(
      new Set<WeightPrecision>(
        plan.card.family === "310P"
          ? [q4.recommendedPrecision, "w8a8sc_310p", "fp16"]
          : [q4.recommendedPrecision, base.weightPrecision, "w8a8_dynamic", "w4a8", "bf16"],
      ),
    ).filter((p) => !(plan.card.family === "310P" && p === "bf16"));

    const cpPairs: Array<[number, number]> = [];
    const basePcp = ALLOWED_UI_PARALLEL_SET.has(base.pcpSize) ? base.pcpSize : 1;
    const baseDcp = ALLOWED_UI_PARALLEL_SET.has(base.dcpSize) ? base.dcpSize : 1;
    cpPairs.push([basePcp, baseDcp]);
    if (basePcp !== 1 || baseDcp !== 1) cpPairs.push([1, 1]);

    outerSearch: for (const prec of precOrder) {
      for (const [pcp, dcp] of cpPairs) {
        for (const [tp, pp, dp] of POWER_OF_TWO_TOPOLOGIES) {
          const epChoices = plan.isMoe && tp * dp * pcp > 1 ? [true, false] : [false];
          for (const ep of epChoices) {
            const hit = tryTuple(tp, pp, dp, pcp, dcp, ep, prec);
            if (hit) {
              winner = hit;
              break outerSearch;
            }
          }
        }
      }
    }
  }

  const chosen = winner ?? fallbackTightMatch;
  if (!chosen) return null;

  const next = chosen.state;
  const nextPlan = chosen.report;
  const parallelChanged =
    next.tpSize !== base.tpSize ||
    next.ppSize !== base.ppSize ||
    next.dpSize !== base.dpSize ||
    next.pcpSize !== base.pcpSize ||
    next.dcpSize !== base.dcpSize ||
    next.enableEp !== base.enableEp;

  const parts: string[] = [];
  if (parallelChanged) {
    parts.push(`TP=${next.tpSize}`);
    if (next.ppSize > 1 || next.ppSize !== base.ppSize) parts.push(`PP=${next.ppSize}`);
    if (next.dpSize > 1 || next.dpSize !== base.dpSize) parts.push(`DP=${next.dpSize}`);
    if (next.pcpSize > 1 || next.pcpSize !== base.pcpSize) parts.push(`PCP=${next.pcpSize}`);
    if (next.dcpSize > 1 || next.dcpSize !== base.dcpSize) parts.push(`DCP=${next.dcpSize}`);
    if (next.enableEp && !base.enableEp) parts.push("EP");
  }
  if (next.weightPrecision !== base.weightPrecision) {
    parts.push(formatShortPrecisionCode(next.weightPrecision));
  }
  if (next.useV2ModelRunner !== base.useV2ModelRunner) {
    parts.push(next.useV2ModelRunner ? "MRV2=1" : "默认MRV2");
  }
  if (next.kvCacheDtype !== base.kvCacheDtype) {
    parts.push(`KV=${next.kvCacheDtype}`);
  }
  if (next.cudagraphMode !== base.cudagraphMode && !(plan.card.family === "310P" && parallelChanged)) {
    parts.push(next.cudagraphMode === "NONE" ? "Eager" : `图=${next.cudagraphMode}`);
  }
  if (next.enableEplb !== base.enableEplb || next.numRedundantExperts !== base.numRedundantExperts) {
    parts.push(
      next.enableEplb ? (next.numRedundantExperts ? `EPLB+${next.numRedundantExperts}` : "EPLB") : "关EPLB",
    );
  }
  if (!parallelChanged && Math.abs(next.gpuMemoryUtilization - base.gpuMemoryUtilization) > 1e-4) {
    parts.push(`u=${next.gpuMemoryUtilization.toFixed(2)}`);
  }
  if (parts.length === 0) {
    parts.push(`TP=${next.tpSize}`);
  }

  const summary = parts.join(" · ");
  const buttonLabel = `一键修成最小可行配比 (${summary})`;
  const cliHint = buildCurrentPlanCliHint(nextPlan);
  const canonicalCards = next.tpSize * next.ppSize * next.dpSize * next.pcpSize;
  const physCards = Math.ceil(canonicalCards / plan.card.diesPerPhysicalCard);
  const topoBadge = formatTopologySummaryBadge(next);
  const uStr = next.gpuMemoryUtilization.toFixed(2);
  const recHumanPrec = formatHumanPrecisionLabel(next.weightPrecision);
  const rationale =
    theoreticalMinCards !== null && theoreticalMinCards < canonicalCards
      ? `在 ${plan.card.shortName} 上，${recHumanPrec} 理论最少需 ${theoreticalMinCards} 逻辑卡；按标准整机 2 的幂切分推荐 ${canonicalCards} 逻辑卡（${physCards} 张物理卡，${topoBadge}），预算比例 ${uStr}。`
      : `在 ${plan.card.shortName} 上建议采用 ${canonicalCards} 逻辑卡（${physCards} 张物理卡，${topoBadge}），精度 ${recHumanPrec}，预算比例 ${uStr}。`;

  return {
    nextState: next,
    nextPlan,
    summary,
    buttonLabel,
    cliHint,
    rationale,
    theoreticalMinCards,
    canonicalCards,
  };
}

export function formatRecommendedParallelSummary(plan: DeployPlanReport): string | null {
  return resolveCanonicalRecommendedPlan(plan)?.summary ?? null;
}

export function formatHardware3dLinkLabel(plan: DeployPlanReport): string {
  const curTopo =
    plan.inputSummary.ppSize > 1
      ? `TP=${plan.inputSummary.tpSize}·PP=${plan.inputSummary.ppSize}`
      : `TP=${plan.inputSummary.tpSize}`;
  const maxPerNode = getCardMaxRanksPerNode(plan.card.id);
  const nodeCount = Math.max(1, Math.ceil(plan.fourQuestions.q2Capacity.currentTotalCards / maxPerNode));
  const multiPrefix = nodeCount > 1 ? `${nodeCount}机·` : "";
  const oom = plan.fourQuestions.q2Capacity.oomStatus;
  if ((oom !== "fits" && oom !== "tight_budget_oom_risk") || plan.headroomStatus === "overflow") {
    return nodeCount > 1
      ? `去 3D 多机查看当前 ${multiPrefix}${curTopo} 溢出态`
      : `去 3D 查看当前 ${curTopo} 溢出态`;
  }
  if (plan.fourQuestions.q1Fit.verdict === "blocked") {
    return `去 3D 查看当前 ${multiPrefix}${curTopo} 阻断态`;
  }
  if (oom === "tight_budget_oom_risk") {
    return nodeCount > 1
      ? `在 3D 多机机柜中透视此方案 (${multiPrefix}${curTopo} · 显存偏紧) →`
      : `在 3D 整机中透视此方案 (${curTopo} · 显存偏紧) →`;
  }
  return nodeCount > 1
    ? `在 3D 多机机柜中透视此方案 (${multiPrefix}${curTopo}) →`
    : `在 3D 整机中透视此方案 (${curTopo}) →`;
}

export function selectContextualPrincipleWikiIds(plan: DeployPlanReport): string[] {
  const ids: string[] = [];
  const pushUnique = (id: string) => {
    if (!ids.includes(id)) ids.push(id);
  };
  if (plan.wave4Arch.hasCsa2) pushUnique("sparse-attention");
  if (plan.wave4Arch.hasMla) pushUnique("mla");
  else if (plan.wave4Arch.hasKda) pushUnique("linear-attention");
  else if (!plan.wave4Arch.hasCsa2) pushUnique("gqa");

  if (plan.wave4Arch.hasEngram) pushUnique("engram-conditional-memory");
  if (plan.isMoe) pushUnique("moe");

  pushUnique("kv-cache-memory-profiling");

  if (plan.isMoe && (plan.inputSummary.enableEp || plan.fourQuestions.q4Recommendation.recommendedEnableEp)) {
    pushUnique("expert-parallel");
  } else if (plan.inputSummary.weightPrecision !== "bf16" && plan.inputSummary.weightPrecision !== "fp16") {
    pushUnique("quantization");
  } else if (plan.inputSummary.tpSize > 1) {
    pushUnique("tensor-parallel");
  }
  return ids.slice(0, 4);
}
