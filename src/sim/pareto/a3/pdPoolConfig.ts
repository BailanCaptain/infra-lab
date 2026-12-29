import type { WeightPrecision } from "../../modelspec/deployCalculator";
import { type AscendCalcCardId, getCardMaxRanksPerNode, validDeviceTotal } from "../../modelspec/deployCards";
import { evaluatePdDeployPlan } from "../../modelspec/pdDeployCalculator";
import type { CudaGraphMode } from "../../rules/types";
import type { WorkbenchConfigOverrides, WorkbenchDeploymentReport } from "./trace/types";

export type PdPoolRole = "prefill" | "decode";

export interface PoolEditablePatch {
  readonly cardId?: AscendCalcCardId;
  readonly weightPrecision?: WeightPrecision;
  readonly instanceCount?: number;
  readonly tpSize?: number;
  readonly dpSize?: number;
  readonly dpLocalSize?: number;
  readonly ppSize?: number;
  readonly pcpSize?: number;
  readonly dcpSize?: number;
  readonly enableEp?: boolean;
  readonly maxModelLen?: number;
  readonly maxNumBatchedTokens?: number;
  readonly maxNumSeqs?: number;
  readonly gpuMemoryUtilization?: number;
  readonly totalDeviceGiB?: number | undefined;
  readonly cudagraphMode?: CudaGraphMode;
  readonly enforceEager?: boolean;
  readonly numSpecTokens?: number;
}

/**
 * Snapshot explicit Decode fields once from the resolved report so subsequent edits to
 * Prefill NEVER silently mutate Decode (eliminating the legacy `decodeTpSize ?? tpSize` inheritance trap).
 */
export function materializePdOverrides(
  current: WorkbenchConfigOverrides,
  report: WorkbenchDeploymentReport,
): WorkbenchConfigOverrides {
  const cfg = report.effectiveConfig;
  const decodeRole = report.roles.find((r) => r.role === "decode");
  const decodeSummary = decodeRole?.plan.inputSummary;
  return {
    ...current,
    topology: "pd",
    cardId: current.cardId ?? cfg.cardId,
    weightPrecision: current.weightPrecision ?? cfg.weightPrecision,
    prefillInstances: current.prefillInstances ?? cfg.prefillInstances,
    tpSize: current.tpSize ?? cfg.tpSize,
    dpSize: current.dpSize ?? cfg.dpSize,
    ...(current.dpLocalSize !== undefined
      ? { dpLocalSize: current.dpLocalSize }
      : cfg.dpLocalSize !== undefined
        ? { dpLocalSize: cfg.dpLocalSize }
        : {}),
    ppSize: current.ppSize ?? cfg.ppSize,
    pcpSize: current.pcpSize ?? cfg.pcpSize,
    dcpSize: current.dcpSize ?? cfg.dcpSize,
    enableEp: current.enableEp ?? cfg.enableEp,
    maxModelLen: current.maxModelLen ?? cfg.maxModelLen,
    maxNumBatchedTokens: current.maxNumBatchedTokens ?? cfg.maxNumBatchedTokens,
    maxNumSeqs: current.maxNumSeqs ?? cfg.maxNumSeqs,
    gpuMemoryUtilization: current.gpuMemoryUtilization ?? cfg.gpuMemoryUtilization,
    ...(current.totalDeviceGiB !== undefined
      ? { totalDeviceGiB: current.totalDeviceGiB }
      : cfg.totalDeviceGiB !== undefined
        ? { totalDeviceGiB: cfg.totalDeviceGiB }
        : {}),
    ...(current.cudagraphMode !== undefined ? { cudagraphMode: current.cudagraphMode } : {}),
    ...(current.enforceEager !== undefined ? { enforceEager: current.enforceEager } : {}),

    // Explicit Decode pool state (decoupled from Prefill edits)
    decodeCardId: current.decodeCardId ?? cfg.decodeCardId ?? cfg.cardId,
    decodeWeightPrecision: current.decodeWeightPrecision ?? cfg.decodeWeightPrecision ?? cfg.weightPrecision,
    ...(current.decodeTotalDeviceGiB !== undefined
      ? { decodeTotalDeviceGiB: current.decodeTotalDeviceGiB }
      : cfg.decodeTotalDeviceGiB !== undefined
        ? { decodeTotalDeviceGiB: cfg.decodeTotalDeviceGiB }
        : cfg.totalDeviceGiB !== undefined
          ? { decodeTotalDeviceGiB: cfg.totalDeviceGiB }
          : {}),
    decodeInstances: current.decodeInstances ?? cfg.decodeInstances,
    decodeTpSize: current.decodeTpSize ?? decodeRole?.tpSize ?? cfg.decodeTpSize ?? cfg.tpSize,
    decodeDpSize: current.decodeDpSize ?? decodeRole?.dpSize ?? cfg.decodeDpSize ?? cfg.dpSize,
    ...(current.decodeDpLocalSize !== undefined
      ? { decodeDpLocalSize: current.decodeDpLocalSize }
      : cfg.decodeDpLocalSize !== undefined
        ? { decodeDpLocalSize: cfg.decodeDpLocalSize }
        : {}),
    decodePpSize: current.decodePpSize ?? decodeRole?.ppSize ?? cfg.decodePpSize ?? cfg.ppSize,
    decodePcpSize: current.decodePcpSize ?? decodeSummary?.pcpSize ?? cfg.decodePcpSize ?? cfg.pcpSize,
    decodeDcpSize: current.decodeDcpSize ?? decodeSummary?.dcpSize ?? cfg.decodeDcpSize ?? cfg.dcpSize,
    decodeEnableEp: current.decodeEnableEp ?? decodeRole?.enableEp ?? cfg.decodeEnableEp ?? cfg.enableEp,
    decodeMaxModelLen: current.decodeMaxModelLen ?? cfg.decodeMaxModelLen ?? cfg.maxModelLen,
    decodeMaxNumBatchedTokens:
      current.decodeMaxNumBatchedTokens ?? cfg.decodeMaxNumBatchedTokens ?? cfg.maxNumBatchedTokens,
    decodeMaxNumSeqs: current.decodeMaxNumSeqs ?? cfg.decodeMaxNumSeqs ?? cfg.maxNumSeqs,
    decodeGpuMemoryUtilization:
      current.decodeGpuMemoryUtilization ?? cfg.decodeGpuMemoryUtilization ?? cfg.gpuMemoryUtilization,
    ...(current.decodeCudagraphMode !== undefined
      ? { decodeCudagraphMode: current.decodeCudagraphMode }
      : cfg.decodeCudagraphMode !== undefined
        ? { decodeCudagraphMode: cfg.decodeCudagraphMode }
        : {}),
    ...(current.decodeEnforceEager !== undefined
      ? { decodeEnforceEager: current.decodeEnforceEager }
      : cfg.decodeEnforceEager !== undefined
        ? { decodeEnforceEager: cfg.decodeEnforceEager }
        : {}),
    ...(current.decodeNumSpecTokens !== undefined
      ? { decodeNumSpecTokens: current.decodeNumSpecTokens }
      : cfg.decodeNumSpecTokens !== undefined
        ? { decodeNumSpecTokens: cfg.decodeNumSpecTokens }
        : {}),
  };
}

/**
 * Produce an incremental patch targeting ONLY `role` (`"prefill"` or `"decode"`) while
 * guaranteeing the sibling pool's resolved settings remain pinned and untouched.
 */
export function buildPoolPatch(
  report: WorkbenchDeploymentReport,
  role: PdPoolRole,
  patch: PoolEditablePatch,
): Partial<WorkbenchConfigOverrides> {
  const cfg = report.effectiveConfig;
  const isPd = cfg.topology === "pd";

  if (!isPd || role === "prefill") {
    const hasTotalDeviceGiBPatch = Object.hasOwn(patch, "totalDeviceGiB");
    const hasCudagraphPatch = Object.hasOwn(patch, "cudagraphMode") || Object.hasOwn(patch, "enforceEager");
    const nextPrimaryCard = patch.cardId ?? cfg.cardId;
    const clearIncompatiblePrimaryGiB =
      !hasTotalDeviceGiBPatch &&
      patch.cardId !== undefined &&
      cfg.totalDeviceGiB !== undefined &&
      !validDeviceTotal(nextPrimaryCard, cfg.totalDeviceGiB);
    const decodeCardForPin = cfg.decodeCardId ?? cfg.cardId;
    const decodeSharesPrefillCard = decodeCardForPin === cfg.cardId;
    const decodeNominalGiB = report.decodePlan?.card.hbmGiB ?? report.primaryPlan.card.hbmGiB;
    const rawPinnedDecodeGiB =
      cfg.decodeTotalDeviceGiB ??
      (hasTotalDeviceGiBPatch && decodeSharesPrefillCard
        ? (cfg.totalDeviceGiB ?? decodeNominalGiB)
        : undefined);
    const pinnedDecodeGiB =
      rawPinnedDecodeGiB !== undefined && validDeviceTotal(decodeCardForPin, rawPinnedDecodeGiB)
        ? rawPinnedDecodeGiB
        : undefined;
    const pinDecode: Partial<WorkbenchConfigOverrides> = isPd
      ? {
          decodeCardId: cfg.decodeCardId ?? cfg.cardId,
          decodeWeightPrecision: cfg.decodeWeightPrecision ?? cfg.weightPrecision,
          ...(pinnedDecodeGiB !== undefined ? { decodeTotalDeviceGiB: pinnedDecodeGiB } : {}),
          decodeTpSize: cfg.decodeTpSize ?? cfg.tpSize,
          decodeDpSize: cfg.decodeDpSize ?? cfg.dpSize,
          ...(cfg.decodeDpLocalSize !== undefined ? { decodeDpLocalSize: cfg.decodeDpLocalSize } : {}),
          decodePpSize: cfg.decodePpSize ?? cfg.ppSize,
          decodePcpSize: cfg.decodePcpSize ?? cfg.pcpSize,
          decodeDcpSize: cfg.decodeDcpSize ?? cfg.dcpSize,
          decodeEnableEp: cfg.decodeEnableEp ?? cfg.enableEp,
          decodeMaxModelLen: cfg.decodeMaxModelLen ?? cfg.maxModelLen,
          decodeMaxNumBatchedTokens: cfg.decodeMaxNumBatchedTokens ?? cfg.maxNumBatchedTokens,
          decodeMaxNumSeqs: cfg.decodeMaxNumSeqs ?? cfg.maxNumSeqs,
          decodeGpuMemoryUtilization: cfg.decodeGpuMemoryUtilization ?? cfg.gpuMemoryUtilization,
          ...(hasCudagraphPatch
            ? {
                decodeCudagraphMode: cfg.decodeCudagraphMode ?? cfg.cudagraphMode,
                decodeEnforceEager:
                  cfg.decodeEnforceEager ?? Boolean(cfg.enforceEager || cfg.cudagraphMode === "NONE"),
              }
            : {
                ...(cfg.decodeCudagraphMode !== undefined
                  ? { decodeCudagraphMode: cfg.decodeCudagraphMode }
                  : {}),
                ...(cfg.decodeEnforceEager !== undefined
                  ? { decodeEnforceEager: cfg.decodeEnforceEager }
                  : {}),
              }),
        }
      : {};
    return {
      ...pinDecode,
      ...(patch.cardId !== undefined ? { cardId: patch.cardId } : {}),
      ...(patch.weightPrecision !== undefined ? { weightPrecision: patch.weightPrecision } : {}),
      ...(patch.instanceCount !== undefined
        ? isPd
          ? { prefillInstances: patch.instanceCount }
          : { instanceCount: patch.instanceCount }
        : {}),
      ...(patch.tpSize !== undefined ? { tpSize: patch.tpSize } : {}),
      ...(patch.dpSize !== undefined ? { dpSize: patch.dpSize } : {}),
      ...(patch.dpLocalSize !== undefined ? { dpLocalSize: patch.dpLocalSize } : {}),
      ...(patch.ppSize !== undefined ? { ppSize: patch.ppSize } : {}),
      ...(patch.pcpSize !== undefined ? { pcpSize: patch.pcpSize } : {}),
      ...(patch.dcpSize !== undefined ? { dcpSize: patch.dcpSize } : {}),
      ...(patch.enableEp !== undefined ? { enableEp: patch.enableEp } : {}),
      ...(patch.maxModelLen !== undefined ? { maxModelLen: patch.maxModelLen } : {}),
      ...(patch.maxNumBatchedTokens !== undefined ? { maxNumBatchedTokens: patch.maxNumBatchedTokens } : {}),
      ...(patch.maxNumSeqs !== undefined ? { maxNumSeqs: patch.maxNumSeqs } : {}),
      ...(patch.gpuMemoryUtilization !== undefined
        ? { gpuMemoryUtilization: patch.gpuMemoryUtilization }
        : {}),
      ...(hasTotalDeviceGiBPatch
        ? { totalDeviceGiB: patch.totalDeviceGiB }
        : clearIncompatiblePrimaryGiB
          ? { totalDeviceGiB: undefined }
          : {}),
      ...(patch.cudagraphMode !== undefined ? { cudagraphMode: patch.cudagraphMode } : {}),
      ...(patch.enforceEager !== undefined ? { enforceEager: patch.enforceEager } : {}),
      ...(!isPd && patch.numSpecTokens !== undefined ? { numSpecTokens: patch.numSpecTokens } : {}),
    };
  }

  const decodeNominalGiB = report.decodePlan?.card.hbmGiB ?? report.primaryPlan.card.hbmGiB;
  const nextDecodeCard = patch.cardId ?? cfg.decodeCardId ?? cfg.cardId;
  const clearIncompatibleDecodeGiB =
    !Object.hasOwn(patch, "totalDeviceGiB") &&
    patch.cardId !== undefined &&
    cfg.decodeTotalDeviceGiB !== undefined &&
    !validDeviceTotal(nextDecodeCard, cfg.decodeTotalDeviceGiB);
  const resolvedDecodeHbmPatch = Object.hasOwn(patch, "totalDeviceGiB")
    ? {
        decodeTotalDeviceGiB:
          patch.totalDeviceGiB === undefined
            ? cfg.totalDeviceGiB !== undefined && validDeviceTotal(nextDecodeCard, cfg.totalDeviceGiB)
              ? decodeNominalGiB
              : undefined
            : patch.totalDeviceGiB,
      }
    : clearIncompatibleDecodeGiB
      ? { decodeTotalDeviceGiB: undefined }
      : {};

  return {
    ...(patch.cardId !== undefined ? { decodeCardId: patch.cardId } : {}),
    ...(patch.weightPrecision !== undefined ? { decodeWeightPrecision: patch.weightPrecision } : {}),
    ...(patch.instanceCount !== undefined ? { decodeInstances: patch.instanceCount } : {}),
    ...(patch.tpSize !== undefined ? { decodeTpSize: patch.tpSize } : {}),
    ...(patch.dpSize !== undefined ? { decodeDpSize: patch.dpSize } : {}),
    ...(patch.dpLocalSize !== undefined ? { decodeDpLocalSize: patch.dpLocalSize } : {}),
    ...(patch.ppSize !== undefined ? { decodePpSize: patch.ppSize } : {}),
    ...(patch.pcpSize !== undefined ? { decodePcpSize: patch.pcpSize } : {}),
    ...(patch.dcpSize !== undefined ? { decodeDcpSize: patch.dcpSize } : {}),
    ...(patch.enableEp !== undefined ? { decodeEnableEp: patch.enableEp } : {}),
    ...(patch.maxModelLen !== undefined ? { decodeMaxModelLen: patch.maxModelLen } : {}),
    ...(patch.maxNumBatchedTokens !== undefined
      ? { decodeMaxNumBatchedTokens: patch.maxNumBatchedTokens }
      : {}),
    ...(patch.maxNumSeqs !== undefined ? { decodeMaxNumSeqs: patch.maxNumSeqs } : {}),
    ...(patch.gpuMemoryUtilization !== undefined
      ? { decodeGpuMemoryUtilization: patch.gpuMemoryUtilization }
      : {}),
    ...resolvedDecodeHbmPatch,
    ...(patch.cudagraphMode !== undefined ? { decodeCudagraphMode: patch.cudagraphMode } : {}),
    ...(patch.enforceEager !== undefined ? { decodeEnforceEager: patch.enforceEager } : {}),
    ...(patch.numSpecTokens !== undefined ? { decodeNumSpecTokens: patch.numSpecTokens } : {}),
  };
}

/** 1-click "从 Prefill 同步 →": aligns D hardware, precision, visible HBM, parallelism & maxLen with P while preserving Decode scheduler/u cadence. */
export function buildSyncDecodeFromPrefillPatch(
  report: WorkbenchDeploymentReport,
): Partial<WorkbenchConfigOverrides> {
  const cfg = report.effectiveConfig;
  const syncedTotalDeviceGiB =
    cfg.totalDeviceGiB !== undefined && validDeviceTotal(cfg.cardId, cfg.totalDeviceGiB)
      ? cfg.totalDeviceGiB
      : undefined;
  return {
    decodeCardId: cfg.cardId,
    decodeWeightPrecision: cfg.weightPrecision,
    decodeTotalDeviceGiB: syncedTotalDeviceGiB,
    decodeTpSize: cfg.tpSize,
    decodeDpSize: cfg.dpSize,
    ...(cfg.dpLocalSize !== undefined ? { decodeDpLocalSize: cfg.dpLocalSize } : {}),
    decodePpSize: cfg.ppSize,
    decodePcpSize: cfg.pcpSize,
    decodeDcpSize: cfg.dcpSize,
    decodeEnableEp: cfg.enableEp,
    decodeMaxModelLen: cfg.maxModelLen,
  };
}

interface SmartXpydCandidate {
  readonly prefillInstances: number;
  readonly tpSize: number;
  readonly dpSize: number;
  readonly ppSize: number;
  readonly enableEp: boolean;
  readonly gpuMemoryUtilization: number;
  readonly maxNumBatchedTokens: number;
  readonly decodeInstances: number;
  readonly decodeTpSize: number;
  readonly decodeDpSize: number;
  readonly decodePpSize: number;
  readonly decodeEnableEp: boolean;
  readonly decodeGpuMemoryUtilization: number;
  readonly decodeMaxNumBatchedTokens: number;
  readonly decodeMaxNumSeqs: number;
}

function resolveCrossNodeDpLocal(
  tp: number,
  pp: number,
  dp: number,
  ranksPerNode: number,
): number | undefined {
  if (dp <= 1 || tp * pp * dp <= ranksPerNode) return undefined;
  const maxLocal = Math.floor(ranksPerNode / Math.max(1, tp * pp));
  if (maxLocal < 1) return undefined;
  for (let d = Math.min(dp, maxLocal); d >= 1; d--) {
    if (dp % d === 0) return d;
  }
  return 1;
}

/**
 * 1-click "智能 xPyD 推荐": proposes an asymmetric Prefill (compute/TTFT-optimized) vs
 * Decode (wide-KV/TPOT-optimized) configuration calibrated to the current model & card,
 * validating every candidate against Q1 parallelism/head divisibility, Q2 HBM fit, and
 * cross-pool PD constraints so a bootable plan never degrades into a blocked config.
 */
export function buildSmartXpydPatch(report: WorkbenchDeploymentReport): Partial<WorkbenchConfigOverrides> {
  const cfg = report.effectiveConfig;
  const isMoe = report.model.isMoe;
  const ranksPerNode = getCardMaxRanksPerNode(cfg.cardId);
  const anatomy = report.primaryPlan.weightAnatomy;
  const perRankWeightGiB = (anatomy.attentionBytes + anatomy.routedExpertBytes) / 1024 ** 3;
  const isLargeMoe = isMoe && (report.model.spec.numLayers >= 55 || perRankWeightGiB >= 20);
  const isLargeDense = !isMoe && (report.model.spec.numLayers >= 48 || perRankWeightGiB >= 14);

  const validTps: number[] = [];
  for (const tp of [1, 2, 4, 8, 16]) {
    if (tp > ranksPerNode) continue;
    const headsOk = report.model.spec.layers.every((l) => {
      if (l.attention.kind === "linear_kda") {
        return (l.attention.numHeads ?? tp) % tp === 0;
      }
      return l.attention.numHeads % tp === 0;
    });
    if (headsOk) validTps.push(tp);
  }
  const maxValidTp = validTps[validTps.length - 1] ?? Math.min(ranksPerNode, cfg.tpSize);
  const pickTpAtMost = (target: number): number => {
    for (let i = validTps.length - 1; i >= 0; i--) {
      if (validTps[i]! <= target) return validTps[i]!;
    }
    return validTps[0] ?? 1;
  };

  const candidates: SmartXpydCandidate[] = [];
  const seen = new Set<string>();
  const pushCand = (c: SmartXpydCandidate) => {
    const pWorld = c.tpSize * c.dpSize * c.ppSize;
    const dWorld = c.decodeTpSize * c.decodeDpSize * c.decodePpSize;
    if (pWorld > 128 || dWorld > 128) return;
    if (c.prefillInstances * pWorld + c.decodeInstances * dWorld > 2048) return;
    const key = `${c.prefillInstances}:${c.tpSize}:${c.dpSize}:${c.ppSize}:${c.enableEp}|${c.decodeInstances}:${c.decodeTpSize}:${c.decodeDpSize}:${c.decodePpSize}:${c.decodeEnableEp}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(c);
  };

  if (isLargeMoe) {
    const preferredTps = Array.from(
      new Set([pickTpAtMost(16), pickTpAtMost(8), pickTpAtMost(4), maxValidTp]),
    ).sort((a, b) => b - a);
    for (const tp of preferredTps) {
      pushCand({
        prefillInstances: 3,
        tpSize: tp,
        dpSize: 1,
        ppSize: 1,
        enableEp: true,
        gpuMemoryUtilization: 0.9,
        maxNumBatchedTokens: 4096,
        decodeInstances: 1,
        decodeTpSize: tp,
        decodeDpSize: 2,
        decodePpSize: 1,
        decodeEnableEp: true,
        decodeGpuMemoryUtilization: 0.94,
        decodeMaxNumBatchedTokens: 2048,
        decodeMaxNumSeqs: 16,
      });
      pushCand({
        prefillInstances: 2,
        tpSize: tp,
        dpSize: 2,
        ppSize: 1,
        enableEp: true,
        gpuMemoryUtilization: 0.9,
        maxNumBatchedTokens: 4096,
        decodeInstances: 1,
        decodeTpSize: tp,
        decodeDpSize: 4,
        decodePpSize: 1,
        decodeEnableEp: true,
        decodeGpuMemoryUtilization: 0.94,
        decodeMaxNumBatchedTokens: 2048,
        decodeMaxNumSeqs: 16,
      });
    }
    pushCand({
      prefillInstances: 2,
      tpSize: maxValidTp,
      dpSize: 2,
      ppSize: 2,
      enableEp: true,
      gpuMemoryUtilization: 0.9,
      maxNumBatchedTokens: 4096,
      decodeInstances: 1,
      decodeTpSize: maxValidTp,
      decodeDpSize: 4,
      decodePpSize: 2,
      decodeEnableEp: true,
      decodeGpuMemoryUtilization: 0.94,
      decodeMaxNumBatchedTokens: 2048,
      decodeMaxNumSeqs: 16,
    });
  } else if (isMoe) {
    const preferredTps = Array.from(
      new Set([pickTpAtMost(4), pickTpAtMost(8), pickTpAtMost(16), pickTpAtMost(2), maxValidTp]),
    );
    for (const tp of preferredTps) {
      pushCand({
        prefillInstances: 2,
        tpSize: tp,
        dpSize: 1,
        ppSize: 1,
        enableEp: true,
        gpuMemoryUtilization: 0.9,
        maxNumBatchedTokens: 4096,
        decodeInstances: 1,
        decodeTpSize: tp,
        decodeDpSize: 2,
        decodePpSize: 1,
        decodeEnableEp: true,
        decodeGpuMemoryUtilization: 0.94,
        decodeMaxNumBatchedTokens: 1024,
        decodeMaxNumSeqs: 32,
      });
      pushCand({
        prefillInstances: 2,
        tpSize: tp,
        dpSize: 2,
        ppSize: 1,
        enableEp: true,
        gpuMemoryUtilization: 0.9,
        maxNumBatchedTokens: 4096,
        decodeInstances: 1,
        decodeTpSize: tp,
        decodeDpSize: 4,
        decodePpSize: 1,
        decodeEnableEp: true,
        decodeGpuMemoryUtilization: 0.94,
        decodeMaxNumBatchedTokens: 1024,
        decodeMaxNumSeqs: 32,
      });
    }
  } else {
    const pTp = pickTpAtMost(isLargeDense ? 4 : 2);
    const dTp = pickTpAtMost(isLargeDense ? 2 : 1);
    const higherTp = pickTpAtMost(Math.min(ranksPerNode, Math.max(pTp * 2, 4)));
    for (const [prefillTp, decodeTp] of [
      [pTp, dTp],
      [pTp, pTp],
      [higherTp, pTp],
      [higherTp, higherTp],
      [maxValidTp, maxValidTp],
    ] as const) {
      pushCand({
        prefillInstances: 2,
        tpSize: prefillTp,
        dpSize: 1,
        ppSize: 1,
        enableEp: false,
        gpuMemoryUtilization: 0.9,
        maxNumBatchedTokens: 4096,
        decodeInstances: 2,
        decodeTpSize: decodeTp,
        decodeDpSize: 1,
        decodePpSize: 1,
        decodeEnableEp: false,
        decodeGpuMemoryUtilization: 0.94,
        decodeMaxNumBatchedTokens: 1024,
        decodeMaxNumSeqs: 64,
      });
    }
  }

  // Always include a current-parallelism-preserving asymmetric fallback so a bootable plan never regresses.
  pushCand({
    prefillInstances: Math.max(2, cfg.prefillInstances ?? 2),
    tpSize: cfg.tpSize,
    dpSize: cfg.dpSize,
    ppSize: cfg.ppSize,
    enableEp: isMoe ? cfg.enableEp : false,
    gpuMemoryUtilization: Math.max(0.9, cfg.gpuMemoryUtilization),
    maxNumBatchedTokens: Math.min(4096, Math.max(1024, cfg.maxNumBatchedTokens)),
    decodeInstances: Math.max(1, cfg.decodeInstances ?? 1),
    decodeTpSize: cfg.decodeTpSize ?? cfg.tpSize,
    decodeDpSize: cfg.decodeDpSize ?? cfg.dpSize,
    decodePpSize: cfg.decodePpSize ?? cfg.ppSize,
    decodeEnableEp: isMoe ? (cfg.decodeEnableEp ?? cfg.enableEp) : false,
    decodeGpuMemoryUtilization: Math.min(0.95, Math.max(0.92, cfg.decodeGpuMemoryUtilization ?? 0.94)),
    decodeMaxNumBatchedTokens: Math.min(2048, Math.max(1024, cfg.decodeMaxNumBatchedTokens ?? 1024)),
    decodeMaxNumSeqs: Math.max(16, cfg.decodeMaxNumSeqs ?? (isMoe ? 32 : 64)),
  });

  const decodeCardId = cfg.decodeCardId ?? cfg.cardId;
  const decodeWeightPrecision = cfg.decodeWeightPrecision ?? cfg.weightPrecision;
  const rawDecodeTotalGiB =
    cfg.decodeTotalDeviceGiB ?? (decodeCardId === cfg.cardId ? cfg.totalDeviceGiB : undefined);
  const decodeTotalDeviceGiB =
    rawDecodeTotalGiB !== undefined && validDeviceTotal(decodeCardId, rawDecodeTotalGiB)
      ? rawDecodeTotalGiB
      : undefined;
  const decodeRanksPerNode = getCardMaxRanksPerNode(decodeCardId);
  const resolvedNumRedundantExperts = cfg.numRedundantExperts ?? cfg.eplbRedundantExperts;
  const resolvedDynamicEplb = Boolean(cfg.dynamicEplb);
  const resolvedEnableEplb = Boolean(cfg.enableEplb || resolvedDynamicEplb);

  const toPatch = (c: SmartXpydCandidate): Partial<WorkbenchConfigOverrides> => {
    const pDpLocal = resolveCrossNodeDpLocal(c.tpSize, c.ppSize, c.dpSize, ranksPerNode);
    const dDpLocal = resolveCrossNodeDpLocal(
      c.decodeTpSize,
      c.decodePpSize,
      c.decodeDpSize,
      decodeRanksPerNode,
    );
    return {
      topology: "pd",
      prefillInstances: c.prefillInstances,
      tpSize: c.tpSize,
      dpSize: c.dpSize,
      dpLocalSize: pDpLocal,
      ppSize: c.ppSize,
      enableEp: c.enableEp,
      gpuMemoryUtilization: c.gpuMemoryUtilization,
      maxNumBatchedTokens: c.maxNumBatchedTokens,
      decodeCardId,
      decodeWeightPrecision,
      decodeInstances: c.decodeInstances,
      decodeTpSize: c.decodeTpSize,
      decodeDpSize: c.decodeDpSize,
      decodeDpLocalSize: dDpLocal,
      decodePpSize: c.decodePpSize,
      decodeEnableEp: c.decodeEnableEp,
      decodeGpuMemoryUtilization: c.decodeGpuMemoryUtilization,
      decodeMaxNumBatchedTokens: c.decodeMaxNumBatchedTokens,
      decodeMaxNumSeqs: c.decodeMaxNumSeqs,
    };
  };

  let bestTight: SmartXpydCandidate | null = null;
  let bestValid: SmartXpydCandidate | null = null;
  const activeQuantMap =
    report.model.quantPrecisionMap &&
    (!report.model.quantHint?.suggestedPrecision ||
      report.model.quantHint.suggestedPrecision === cfg.weightPrecision)
      ? report.model.quantPrecisionMap
      : undefined;
  const targetMaxLen = cfg.maxModelLen;
  const decodeTargetMaxLen = cfg.decodeMaxModelLen ?? targetMaxLen;
  const decodeNumSpecTokens = cfg.decodeNumSpecTokens ?? cfg.numSpecTokens;

  for (const cand of candidates) {
    if (cand.decodeTpSize > decodeRanksPerNode) continue;
    try {
      const pDpLocal = resolveCrossNodeDpLocal(cand.tpSize, cand.ppSize, cand.dpSize, ranksPerNode);
      const dDpLocal = resolveCrossNodeDpLocal(
        cand.decodeTpSize,
        cand.decodePpSize,
        cand.decodeDpSize,
        decodeRanksPerNode,
      );
      const pdEval = evaluatePdDeployPlan({
        model: report.model.source,
        version: cfg.version,
        connector: cfg.kvConnector ?? "MooncakeConnectorV1",
        ...(cfg.includeVisionEncoder ? { includeVisionEncoder: true } : {}),
        ...(activeQuantMap ? { quantPrecisionMap: activeQuantMap } : {}),
        prefill: {
          cardId: cfg.cardId,
          instanceCount: cand.prefillInstances,
          weightPrecision: cfg.weightPrecision,
          ...(cfg.activationDtype ? { activationDtype: cfg.activationDtype } : {}),
          kvCacheDtype: cfg.kvCacheDtype,
          weightNzMode: cfg.weightNzMode,
          tpSize: cand.tpSize,
          ppSize: cand.ppSize,
          dpSize: cand.dpSize,
          ...(pDpLocal !== undefined ? { dpLocalSize: pDpLocal } : {}),
          pcpSize: cfg.pcpSize,
          dcpSize: cfg.dcpSize,
          enableEp: cand.enableEp,
          ...(cfg.enableMlapo !== undefined ? { enableMlapo: cfg.enableMlapo } : {}),
          ...(cand.enableEp && cfg.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
          ...(cand.enableEp && resolvedEnableEplb
            ? {
                enableEplb: true,
                ...(resolvedDynamicEplb ? { dynamicEplb: true } : {}),
                numRedundantExperts: resolvedNumRedundantExperts ?? 0,
              }
            : {}),
          ...(cfg.totalDeviceGiB !== undefined ? { totalDeviceGiB: cfg.totalDeviceGiB } : {}),
          gpuMemoryUtilization: cand.gpuMemoryUtilization,
          maxModelLen: targetMaxLen,
          ...(cfg.allowLongMaxModelLen ? { allowLongMaxModelLen: true } : {}),
          maxNumBatchedTokens: cand.maxNumBatchedTokens,
          maxNumSeqs: cfg.maxNumSeqs,
          cudagraphMode: cfg.cudagraphMode,
          enforceEager: cfg.cudagraphMode === "NONE",
          ...(cfg.blockSize ? { blockSize: cfg.blockSize, userSpecifiedBlockSize: true } : {}),
          ...(cfg.includeVisionEncoder ? { includeVisionEncoder: true } : {}),
        },
        decode: {
          cardId: decodeCardId,
          instanceCount: cand.decodeInstances,
          weightPrecision: decodeWeightPrecision,
          ...(cfg.activationDtype ? { activationDtype: cfg.activationDtype } : {}),
          kvCacheDtype: cfg.kvCacheDtype,
          weightNzMode: cfg.weightNzMode,
          tpSize: cand.decodeTpSize,
          ppSize: cand.decodePpSize,
          dpSize: cand.decodeDpSize,
          ...(dDpLocal !== undefined ? { dpLocalSize: dDpLocal } : {}),
          pcpSize: cfg.decodePcpSize ?? cfg.pcpSize,
          dcpSize: cfg.decodeDcpSize ?? cfg.dcpSize,
          enableEp: cand.decodeEnableEp,
          ...(cfg.enableMlapo !== undefined ? { enableMlapo: cfg.enableMlapo } : {}),
          ...(cand.decodeEnableEp && cfg.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
          ...(cand.decodeEnableEp && resolvedEnableEplb
            ? {
                enableEplb: true,
                ...(resolvedDynamicEplb ? { dynamicEplb: true } : {}),
                numRedundantExperts: resolvedNumRedundantExperts ?? 0,
              }
            : {}),
          ...(decodeTotalDeviceGiB !== undefined ? { totalDeviceGiB: decodeTotalDeviceGiB } : {}),
          gpuMemoryUtilization: cand.decodeGpuMemoryUtilization,
          maxModelLen: decodeTargetMaxLen,
          ...(cfg.allowLongMaxModelLen ? { allowLongMaxModelLen: true } : {}),
          maxNumBatchedTokens: cand.decodeMaxNumBatchedTokens,
          maxNumSeqs: cand.decodeMaxNumSeqs,
          cudagraphMode: cfg.decodeEnforceEager ? "NONE" : (cfg.decodeCudagraphMode ?? cfg.cudagraphMode),
          enforceEager: Boolean(
            cfg.decodeEnforceEager || (cfg.decodeCudagraphMode ?? cfg.cudagraphMode) === "NONE",
          ),
          ...(cfg.blockSize ? { blockSize: cfg.blockSize, userSpecifiedBlockSize: true } : {}),
          ...(decodeNumSpecTokens && decodeNumSpecTokens > 0 ? { numSpecTokens: decodeNumSpecTokens } : {}),
        },
      });
      const q1Ok =
        pdEval.prefillPlan.fourQuestions.q1Fit.verdict !== "blocked" &&
        pdEval.decodePlan.fourQuestions.q1Fit.verdict !== "blocked" &&
        pdEval.crossPoolChecks.verdict !== "blocked";
      if (!q1Ok) continue;
      const pOom = pdEval.prefillPlan.fourQuestions.q2Capacity.oomStatus;
      const dOom = pdEval.decodePlan.fourQuestions.q2Capacity.oomStatus;
      if (pOom === "fits" && dOom === "fits") {
        return toPatch(cand);
      }
      if (
        !bestTight &&
        (pOom === "fits" || pOom === "tight_budget_oom_risk") &&
        (dOom === "fits" || dOom === "tight_budget_oom_risk")
      ) {
        bestTight = cand;
      }
      if (!bestValid) bestValid = cand;
    } catch {
      // Skip invalid candidate
    }
  }

  return toPatch(bestTight ?? bestValid ?? candidates[0]!);
}
