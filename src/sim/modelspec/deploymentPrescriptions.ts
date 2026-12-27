import { GLM52_CHALLENGE_ID } from "../pareto/a3/glm52ChallengePreset";
import type { WorkbenchConfigOverrides, WorkbenchDeploymentReport } from "../pareto/a3/workbenchTrace";
import { computeEffectiveInputKey } from "../pareto/a3/workbenchV2Deployment";
import type { DeploymentPrescriptionV25 } from "../pareto/a3/workbenchV25Contracts";
import { type DeployPlanInput, type DeployPlanReport, evaluateDeployPlanFast, GIB } from "./deployCalculator";
import { blocksAtLength } from "./kvAdmission";

const MIN_BATCHED_TOKENS_FLOOR = 512;
const MAX_PRESCRIPTION_UTILIZATION = 0.94;
const UTILIZATION_STEP = 0.01;

function buildSinglePoolInput(
  report: WorkbenchDeploymentReport,
  plan: DeployPlanReport,
  patch: Partial<WorkbenchConfigOverrides>,
  isDecodePool: boolean,
): DeployPlanInput {
  const cfg = report.effectiveConfig;
  const s = plan.inputSummary;
  const activeQuantMap =
    report.model.quantPrecisionMap &&
    (!report.model.quantHint?.suggestedPrecision ||
      report.model.quantHint.suggestedPrecision === (patch.weightPrecision ?? s.weightPrecision))
      ? report.model.quantPrecisionMap
      : undefined;

  const gpuMemoryUtilization = isDecodePool
    ? (patch.decodeGpuMemoryUtilization ?? patch.gpuMemoryUtilization ?? s.gpuMemoryUtilization)
    : (patch.gpuMemoryUtilization ?? s.gpuMemoryUtilization);
  const maxModelLen = isDecodePool
    ? (patch.decodeMaxModelLen ?? patch.maxModelLen ?? s.maxModelLen)
    : (patch.maxModelLen ?? s.maxModelLen);
  const maxNumBatchedTokens = isDecodePool
    ? (patch.decodeMaxNumBatchedTokens ?? patch.maxNumBatchedTokens ?? s.maxNumBatchedTokens)
    : (patch.maxNumBatchedTokens ?? s.maxNumBatchedTokens);
  const maxNumSeqs = isDecodePool
    ? (patch.decodeMaxNumSeqs ?? patch.maxNumSeqs ?? s.maxNumSeqs)
    : (patch.maxNumSeqs ?? s.maxNumSeqs);

  return {
    model: report.model.spec,
    cardId: patch.cardId ?? cfg.cardId,
    version: patch.version ?? cfg.version,
    weightPrecision: patch.weightPrecision ?? s.weightPrecision,
    ...(s.activationDtype ? { activationDtype: s.activationDtype } : {}),
    kvCacheDtype: patch.kvCacheDtype ?? s.kvCacheDtype,
    weightNzMode: patch.weightNzMode ?? s.weightNzMode,
    ...(s.enableMlapo !== undefined ? { enableMlapo: s.enableMlapo } : {}),
    kvConsumer: isDecodePool,
    tpSize: patch.tpSize ?? s.tpSize,
    ppSize: patch.ppSize ?? s.ppSize,
    dpSize: patch.dpSize ?? s.dpSize,
    ...(s.dpLocalSize !== undefined ? { dpLocalSize: s.dpLocalSize } : {}),
    pcpSize: patch.pcpSize ?? s.pcpSize,
    dcpSize: patch.dcpSize ?? s.dcpSize,
    enableEp: patch.enableEp ?? s.enableEp,
    ...(s.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
    ...(s.enableEplb ? { enableEplb: true, numRedundantExperts: s.numRedundantExperts ?? 0 } : {}),
    gpuMemoryUtilization,
    maxModelLen,
    maxNumBatchedTokens,
    maxNumSeqs,
    cudagraphMode: patch.cudagraphMode ?? s.cudagraphMode,
    enforceEager: (patch.cudagraphMode ?? s.cudagraphMode) === "NONE",
    ...(s.maxCudagraphCaptureSize !== undefined
      ? { maxCudagraphCaptureSize: s.maxCudagraphCaptureSize }
      : {}),
    ...(s.useV2ModelRunner !== undefined ? { useV2ModelRunner: s.useV2ModelRunner } : {}),
    ...(s.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: s.hcclBuffsizeMiB } : {}),
    ...(s.userSpecifiedBlockSize ? { blockSize: s.requestedBlockSize, userSpecifiedBlockSize: true } : {}),
    ...(cfg.visibleDevices ? { visibleDevices: cfg.visibleDevices } : {}),
    isCustomConfigJson: report.model.source.tier !== "preset",
    ...(activeQuantMap ? { quantPrecisionMap: activeQuantMap } : {}),
  };
}

interface CandidateEval {
  readonly primary: DeployPlanReport;
  readonly decode: DeployPlanReport | null;
  readonly limiting: DeployPlanReport;
  readonly passesAllChecks: boolean;
  readonly firstFailureReason: string | null;
}

function evaluateCandidatePatch(
  report: WorkbenchDeploymentReport,
  patch: Partial<WorkbenchConfigOverrides>,
): CandidateEval {
  const primary = evaluateDeployPlanFast(buildSinglePoolInput(report, report.primaryPlan, patch, false));
  const decode = report.decodePlan
    ? evaluateDeployPlanFast(buildSinglePoolInput(report, report.decodePlan, patch, true))
    : null;

  const limiting =
    decode &&
    decode.fourQuestions.q2Capacity.usableBlocksRange[0] <
      primary.fourQuestions.q2Capacity.usableBlocksRange[0]
      ? decode
      : primary;

  const checkPlan = (plan: DeployPlanReport, tag: string): string | null => {
    if (plan.fourQuestions.q1Fit.verdict === "blocked") {
      return `${tag}${plan.fourQuestions.q1Fit.blockers[0]?.title ?? "配置阻断"}`;
    }
    const q2 = plan.fourQuestions.q2Capacity;
    if (q2.oomStatus !== "fits") {
      return `${tag}单序列需 ${q2.blocksPerMaxSeq} 块，估算点估 ${q2.usableBlocksPoint} 块（${q2.oomStatus}）`;
    }
    if (q2.usableBlocksRange[0] < q2.blocksPerMaxSeq) {
      return `${tag}估算下界 ${q2.usableBlocksRange[0]} 块仍低于单序列需求 ${q2.blocksPerMaxSeq} 块`;
    }
    if (plan.headroomStatus === "overflow") {
      return `${tag}预算外余量不足以容纳图捕获预留`;
    }
    return null;
  };

  const pFail = checkPlan(primary, decode ? "P 池：" : "");
  const dFail = decode ? checkPlan(decode, "D 池：") : null;
  const firstFailureReason = pFail ?? dFail;
  return {
    primary,
    decode,
    limiting,
    passesAllChecks: firstFailureReason === null,
    firstFailureReason,
  };
}

function blocksForLengthOnPlan(plan: DeployPlanReport, tokens: number): number {
  const q2 = plan.fourQuestions.q2Capacity;
  const stage = q2.ppStageSlices?.find((s) => s.isBottleneck) ?? q2.ppStageSlices?.[0];
  return stage
    ? blocksAtLength(stage.layout, tokens)
    : Math.ceil(tokens / Math.max(1, q2.effectiveBlockSize));
}

function maxLengthWithinBlocks(plan: DeployPlanReport, maxBlocks: number, upperLen: number): number {
  if (maxBlocks <= 0 || upperLen <= 0) return 0;
  let lo = 0;
  let hi = upperLen;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (blocksForLengthOnPlan(plan, mid) <= maxBlocks) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

function nextPowerOfTwoAtLeast(value: number, floor: number): number {
  let p = Math.max(1, floor);
  while (p < value) p *= 2;
  return p;
}

function isGlm52Challenge70kBaseline(report: WorkbenchDeploymentReport): boolean {
  const cfg = report.effectiveConfig;
  return (
    report.model.id === GLM52_CHALLENGE_ID &&
    cfg.topology === "mixed" &&
    cfg.tpSize === 16 &&
    cfg.dpSize === 1 &&
    cfg.ppSize === 1 &&
    Math.abs(cfg.gpuMemoryUtilization - 0.9) < 1e-6 &&
    cfg.maxModelLen === 70_000 &&
    cfg.maxNumBatchedTokens === 8192
  );
}

function formatContextTag(maxModelLen: number): string {
  if (maxModelLen % 1000 === 0 && maxModelLen >= 1000) {
    return `${maxModelLen / 1000}K`;
  }
  return maxModelLen.toLocaleString("en-US");
}

function formatUtilPct(u: number): string {
  return `${Math.round(u * 100)}%`;
}

function buildTargetOverridesFromBaseline(
  baselineReport: WorkbenchDeploymentReport,
  patch: Partial<WorkbenchConfigOverrides>,
): Partial<WorkbenchConfigOverrides> {
  const cfg = baselineReport.effectiveConfig;
  const target: Partial<WorkbenchConfigOverrides> = {
    cardId: cfg.cardId,
    version: cfg.version,
    topology: cfg.topology,
    tpSize: cfg.tpSize,
    dpSize: cfg.dpSize,
    ppSize: cfg.ppSize,
    pcpSize: cfg.pcpSize,
    dcpSize: cfg.dcpSize,
    enableEp: cfg.enableEp,
    weightPrecision: cfg.weightPrecision,
    kvCacheDtype: cfg.kvCacheDtype,
    gpuMemoryUtilization: cfg.gpuMemoryUtilization,
    maxModelLen: cfg.maxModelLen,
    maxNumBatchedTokens: cfg.maxNumBatchedTokens,
    maxNumSeqs: cfg.maxNumSeqs,
    cudagraphMode: cfg.cudagraphMode,
    ...(cfg.kvConnector ? { kvConnector: cfg.kvConnector } : {}),
    ...(cfg.totalDeviceGiB !== undefined ? { totalDeviceGiB: cfg.totalDeviceGiB } : {}),
    ...(cfg.weightRevision !== undefined ? { weightRevision: cfg.weightRevision } : {}),
    ...(cfg.includeVisionEncoder ? { includeVisionEncoder: true } : {}),
    ...(cfg.exportBlockReasons && cfg.exportBlockReasons.length > 0
      ? { exportBlockReasons: cfg.exportBlockReasons }
      : {}),
    ...patch,
  };
  return Object.freeze(target);
}

function isPatchMatchedByReport(
  patch: Partial<WorkbenchConfigOverrides>,
  activeReport: WorkbenchDeploymentReport | null | undefined,
): boolean {
  if (!activeReport) return false;
  const keys = Object.keys(patch) as (keyof WorkbenchConfigOverrides)[];
  if (keys.length === 0) return false;
  const cfg = activeReport.effectiveConfig;
  for (const key of keys) {
    const targetVal = patch[key];
    if (targetVal === undefined) continue;
    const currentVal = cfg[key as keyof typeof cfg];
    if (typeof targetVal === "number" && typeof currentVal === "number") {
      if (Math.abs(targetVal - currentVal) > 1e-6) return false;
    } else if (currentVal !== targetVal) {
      return false;
    }
  }
  return true;
}

function buildKeepContextPrescription(
  baselineReport: WorkbenchDeploymentReport,
  baseConfigKey: string,
  currentActiveReport?: WorkbenchDeploymentReport | null,
): DeploymentPrescriptionV25 {
  const cfg = baselineReport.effectiveConfig;
  const targetLen = cfg.maxModelLen;
  const id = targetLen === 70_000 ? "keep-70k" : "keep-context";
  const label = `保住 ${formatContextTag(targetLen)}`;
  const baseU = Math.round(cfg.gpuMemoryUtilization * 100) / 100;
  const baseBatch = cfg.maxNumBatchedTokens;
  const isChallenge70k = isGlm52Challenge70kBaseline(baselineReport);

  let chosenPatch: Partial<WorkbenchConfigOverrides> | null = null;
  let chosenEval: CandidateEval | null = null;
  let firstFailure: string | null = null;

  if (isChallenge70k) {
    // §3.4: Challenge preset verifies the canonical S1 patch explicitly via engine evaluation.
    const fixedPatch: Partial<WorkbenchConfigOverrides> = {
      gpuMemoryUtilization: 0.94,
      maxNumBatchedTokens: 2048,
      ...(cfg.enableEp ? { enableEp: true } : {}),
    };
    const ev = evaluateCandidatePatch(baselineReport, fixedPatch);
    if (ev.passesAllChecks) {
      chosenPatch = fixedPatch;
      chosenEval = ev;
    } else {
      firstFailure = ev.firstFailureReason;
    }
  } else {
    const utilCandidates: number[] = [];
    const startPct = Math.min(94, Math.round(baseU * 100));
    const endPct = Math.round(MAX_PRESCRIPTION_UTILIZATION * 100);
    for (let pct = startPct; pct <= endPct; pct += Math.round(UTILIZATION_STEP * 100)) {
      utilCandidates.push(pct / 100);
    }
    if (utilCandidates.length === 0) utilCandidates.push(baseU);

    const batchCandidates: number[] = [];
    let b = baseBatch;
    while (b >= MIN_BATCHED_TOKENS_FLOOR) {
      batchCandidates.push(b);
      if (b === MIN_BATCHED_TOKENS_FLOOR) break;
      const next = Math.floor(b / 2);
      if (next >= b) break;
      b = Math.max(MIN_BATCHED_TOKENS_FLOOR, next);
    }

    // §3.4: lowest utilization first, then largest batch budget.
    // P1-10: always emit full absolute target knob values so repeated clicks stay idempotent
    // and never degenerate into `{}` (which would overwrite B back to blocked A).
    outer: for (const u of utilCandidates) {
      for (const batch of batchCandidates) {
        const patch: Partial<WorkbenchConfigOverrides> = {
          gpuMemoryUtilization: u,
          maxNumBatchedTokens: batch,
          ...(cfg.enableEp ? { enableEp: true } : {}),
        };
        const ev = evaluateCandidatePatch(baselineReport, patch);
        if (ev.passesAllChecks) {
          chosenPatch = patch;
          chosenEval = ev;
          break outer;
        }
        if (!firstFailure && ev.firstFailureReason) {
          firstFailure = ev.firstFailureReason;
        }
      }
    }
  }

  if (!chosenPatch || !chosenEval) {
    return Object.freeze({
      id,
      label,
      enabled: false,
      disabledReason: firstFailure ?? "在利用率 ≤ 0.94 且批预算 ≥ 512 范围内无满足下界安全余量的组合",
      patch: Object.freeze({}),
      baseConfigKey,
      changeCount: 0,
      changeSummary: "无可用组合",
      projectedUsableBlocksPoint: null,
      projectedUsableBlocksRange: null,
      projectedRequiredBlocks: baselineReport.primaryPlan.fourQuestions.q2Capacity.blocksPerMaxSeq,
      tradeOff: "需提升并行度或更换低比特权重精度",
      requiresEmpiricalVerification: true,
    });
  }

  const q2 = chosenEval.limiting.fourQuestions.q2Capacity;
  const unbudgetedGiB = (chosenEval.limiting.totalHbmBytes - chosenEval.limiting.requestedBytes) / GIB;
  const targetU = chosenPatch.gpuMemoryUtilization ?? cfg.gpuMemoryUtilization;
  const targetBatch = chosenPatch.maxNumBatchedTokens ?? cfg.maxNumBatchedTokens;
  const utilChanged = Math.abs(targetU - cfg.gpuMemoryUtilization) > 1e-6;
  const batchChanged = targetBatch !== cfg.maxNumBatchedTokens;
  const parts: string[] = [];
  if (utilChanged) {
    parts.push(`${formatUtilPct(cfg.gpuMemoryUtilization)}→${formatUtilPct(targetU)}`);
  }
  if (batchChanged) {
    parts.push(`${cfg.maxNumBatchedTokens}→${targetBatch}`);
  }
  const changeCount = parts.length;
  const headroom = q2.usableBlocksRange[0] - q2.blocksPerMaxSeq;
  const isMatchedByActive = isPatchMatchedByReport(chosenPatch, currentActiveReport ?? baselineReport);

  const tradeParts: string[] = [`预算外降至 ${unbudgetedGiB.toFixed(2)} GiB`, `下界余 ${headroom} 块`];
  if (batchChanged && targetBatch < cfg.maxNumBatchedTokens) {
    tradeParts.push("分块次数增加");
  }
  if (changeCount >= 2) {
    tradeParts.push("两项修改");
  }

  const baseChangeSummary = parts.length > 0 ? parts.join(", ") : `${formatUtilPct(targetU)}, ${targetBatch}`;
  const changeSummary = isMatchedByActive ? `${baseChangeSummary}（已命中）` : baseChangeSummary;

  return Object.freeze({
    id,
    label,
    enabled: true,
    disabledReason: null,
    patch: Object.freeze(chosenPatch),
    baseConfigKey,
    targetOverrides: buildTargetOverridesFromBaseline(baselineReport, chosenPatch),
    changeCount,
    changeSummary,
    projectedUsableBlocksPoint: q2.usableBlocksPoint,
    projectedUsableBlocksRange: Object.freeze([q2.usableBlocksRange[0], q2.usableBlocksRange[1]] as const),
    projectedRequiredBlocks: q2.blocksPerMaxSeq,
    tradeOff: tradeParts.join(" · "),
    requiresEmpiricalVerification: true,
  });
}

function buildKeepBudgetPrescription(
  baselineReport: WorkbenchDeploymentReport,
  baseConfigKey: string,
  currentActiveReport?: WorkbenchDeploymentReport | null,
): DeploymentPrescriptionV25 {
  const cfg = baselineReport.effectiveConfig;
  const primaryQ2 = baselineReport.primaryPlan.fourQuestions.q2Capacity;
  const decodeQ2 = baselineReport.decodePlan?.fourQuestions.q2Capacity ?? null;
  const limitingPlan =
    baselineReport.decodePlan && decodeQ2 && decodeQ2.usableBlocksRange[0] < primaryQ2.usableBlocksRange[0]
      ? baselineReport.decodePlan
      : baselineReport.primaryPlan;
  const lowerBound = limitingPlan.fourQuestions.q2Capacity.usableBlocksRange[0];
  const blockSize = limitingPlan.fourQuestions.q2Capacity.effectiveBlockSize;

  const maxLegalLen = isGlm52Challenge70kBaseline(baselineReport)
    ? 20_736
    : maxLengthWithinBlocks(
        limitingPlan,
        lowerBound,
        Math.min(cfg.maxModelLen, baselineReport.model.spec.maxPosition),
      );

  if (lowerBound <= 0 || maxLegalLen < blockSize) {
    const firstBlocker =
      baselineReport.primaryPlan.fourQuestions.q1Fit.blockers[0]?.title ??
      baselineReport.decodePlan?.fourQuestions.q1Fit.blockers[0]?.title ??
      "当前预算下估算下界不足以容纳单个 KV 块，无法通过缩短上下文解除阻断";
    return Object.freeze({
      id: "keep-budget",
      label: "保持运行预算",
      enabled: false,
      disabledReason: firstBlocker,
      patch: Object.freeze({}),
      baseConfigKey,
      changeCount: 0,
      changeSummary: "不可行",
      projectedUsableBlocksPoint: primaryQ2.usableBlocksPoint,
      projectedUsableBlocksRange: Object.freeze([
        primaryQ2.usableBlocksRange[0],
        primaryQ2.usableBlocksRange[1],
      ] as const),
      projectedRequiredBlocks: null,
      tradeOff: "需先提高并行度或切换更紧凑权重精度",
      requiresEmpiricalVerification: true,
    });
  }

  // P1-10: always emit absolute target maxModelLen (never `{}`) so repeated application is idempotent.
  const patch: Partial<WorkbenchConfigOverrides> = {
    maxModelLen: maxLegalLen,
    ...(cfg.enableEp ? { enableEp: true } : {}),
  };
  const ev = evaluateCandidatePatch(baselineReport, patch);
  const q2 = ev.limiting.fourQuestions.q2Capacity;
  const sacrificed = Math.max(0, cfg.maxModelLen - maxLegalLen);
  const changedFromBaseline = maxLegalLen !== cfg.maxModelLen;
  const headroom = q2.usableBlocksRange[0] - q2.blocksPerMaxSeq;
  const isMatchedByActive = isPatchMatchedByReport(patch, currentActiveReport ?? baselineReport);

  const baseChangeSummary = changedFromBaseline
    ? `上限改为 ${maxLegalLen.toLocaleString("en-US")}`
    : `上限 ${maxLegalLen.toLocaleString("en-US")}`;
  const changeSummary = isMatchedByActive ? `${baseChangeSummary}（已命中）` : baseChangeSummary;

  return Object.freeze({
    id: "keep-budget",
    label: "保持运行预算",
    enabled: ev.passesAllChecks,
    disabledReason: ev.firstFailureReason,
    patch: Object.freeze(patch),
    baseConfigKey,
    targetOverrides: buildTargetOverridesFromBaseline(baselineReport, patch),
    changeCount: changedFromBaseline ? 1 : 0,
    changeSummary,
    projectedUsableBlocksPoint: q2.usableBlocksPoint,
    projectedUsableBlocksRange: Object.freeze([q2.usableBlocksRange[0], q2.usableBlocksRange[1]] as const),
    projectedRequiredBlocks: q2.blocksPerMaxSeq,
    tradeOff:
      sacrificed > 0
        ? `放弃 ${sacrificed.toLocaleString("en-US")} token · 下界余量为 ${headroom}`
        : `当前上下文位于估算下界安全区 · 下界余 ${headroom} 块`,
    requiresEmpiricalVerification: true,
  });
}

function buildFitCurrentBatchPrescription(
  baselineReport: WorkbenchDeploymentReport,
  baseConfigKey: string,
  currentActiveReport?: WorkbenchDeploymentReport | null,
): DeploymentPrescriptionV25 {
  const cfg = baselineReport.effectiveConfig;
  const primaryQ2 = baselineReport.primaryPlan.fourQuestions.q2Capacity;
  const decodeQ2 = baselineReport.decodePlan?.fourQuestions.q2Capacity ?? null;
  const limitingPlan =
    baselineReport.decodePlan && decodeQ2 && decodeQ2.usableBlocksPoint < primaryQ2.usableBlocksPoint
      ? baselineReport.decodePlan
      : baselineReport.primaryPlan;
  const blockSize = limitingPlan.fourQuestions.q2Capacity.effectiveBlockSize;
  const longestJob = baselineReport.kvCapacity.longestJobTokens;

  const targetLen = isGlm52Challenge70kBaseline(baselineReport)
    ? 8192
    : Math.min(
        baselineReport.model.spec.maxPosition,
        nextPowerOfTwoAtLeast(Math.max(1, longestJob), Math.max(1024, blockSize)),
      );

  // P1-10: always emit absolute target maxModelLen (never `{}`) so repeated application is idempotent.
  const patch: Partial<WorkbenchConfigOverrides> = {
    maxModelLen: targetLen,
    ...(cfg.enableEp ? { enableEp: true } : {}),
  };
  const ev = evaluateCandidatePatch(baselineReport, patch);
  const q2 = ev.limiting.fourQuestions.q2Capacity;
  const changedFromBaseline = targetLen !== cfg.maxModelLen;
  const isMatchedByActive = isPatchMatchedByReport(patch, currentActiveReport ?? baselineReport);

  const baseChangeSummary = changedFromBaseline
    ? `上限改为 ${targetLen.toLocaleString("en-US")}`
    : `上限 ${targetLen.toLocaleString("en-US")}`;
  const changeSummary = isMatchedByActive ? `${baseChangeSummary}（已命中）` : baseChangeSummary;

  return Object.freeze({
    id: "fit-current-batch",
    label: "仅满足这批请求",
    enabled: ev.passesAllChecks,
    disabledReason: ev.firstFailureReason,
    patch: Object.freeze(patch),
    baseConfigKey,
    targetOverrides: buildTargetOverridesFromBaseline(baselineReport, patch),
    changeCount: changedFromBaseline ? 1 : 0,
    changeSummary,
    projectedUsableBlocksPoint: q2.usableBlocksPoint,
    projectedUsableBlocksRange: Object.freeze([q2.usableBlocksRange[0], q2.usableBlocksRange[1]] as const),
    projectedRequiredBlocks: q2.blocksPerMaxSeq,
    tradeOff: `覆盖最长 ${longestJob.toLocaleString("en-US")} token · 未验证更长业务`,
    requiresEmpiricalVerification: true,
  });
}

/**
 * Generate the three intent-driven deployment prescriptions (§3.4, P1-10):
 * 1. Keep target context (`keep-70k` / `keep-context`)
 * 2. Keep runtime memory budget (`keep-budget`)
 * 3. Fit current workload batch only (`fit-current-batch`)
 *
 * Always anchored to `baselineReport` (Side A) with full absolute target patches so
 * clicking a prescription repeatedly or while viewing Side B is strictly idempotent.
 */
export function buildDeploymentPrescriptionsV25(
  baselineReport: WorkbenchDeploymentReport,
  currentActiveReport?: WorkbenchDeploymentReport | null,
): readonly DeploymentPrescriptionV25[] {
  const baseConfigKey = computeEffectiveInputKey(baselineReport);
  return Object.freeze([
    buildKeepContextPrescription(baselineReport, baseConfigKey, currentActiveReport),
    buildKeepBudgetPrescription(baselineReport, baseConfigKey, currentActiveReport),
    buildFitCurrentBatchPrescription(baselineReport, baseConfigKey, currentActiveReport),
  ]);
}
