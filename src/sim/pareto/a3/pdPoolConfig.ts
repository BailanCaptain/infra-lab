import type { WeightPrecision } from "../../modelspec/deployCalculator";
import type { AscendCalcCardId } from "../../modelspec/deployCards";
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

    // Explicit Decode pool state (decoupled from Prefill edits)
    decodeCardId: current.decodeCardId ?? cfg.decodeCardId ?? cfg.cardId,
    decodeWeightPrecision: current.decodeWeightPrecision ?? cfg.decodeWeightPrecision ?? cfg.weightPrecision,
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
    const pinDecode: Partial<WorkbenchConfigOverrides> = isPd
      ? {
          decodeCardId: cfg.decodeCardId ?? cfg.cardId,
          decodeWeightPrecision: cfg.decodeWeightPrecision ?? cfg.weightPrecision,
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
      ...(patch.totalDeviceGiB !== undefined ? { totalDeviceGiB: patch.totalDeviceGiB } : {}),
      ...(patch.cudagraphMode !== undefined ? { cudagraphMode: patch.cudagraphMode } : {}),
      ...(patch.enforceEager !== undefined ? { enforceEager: patch.enforceEager } : {}),
      ...(!isPd && patch.numSpecTokens !== undefined ? { numSpecTokens: patch.numSpecTokens } : {}),
    };
  }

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
    ...(patch.totalDeviceGiB !== undefined ? { decodeTotalDeviceGiB: patch.totalDeviceGiB } : {}),
    ...(patch.cudagraphMode !== undefined ? { decodeCudagraphMode: patch.cudagraphMode } : {}),
    ...(patch.enforceEager !== undefined ? { decodeEnforceEager: patch.enforceEager } : {}),
    ...(patch.numSpecTokens !== undefined ? { decodeNumSpecTokens: patch.numSpecTokens } : {}),
  };
}

/** 1-click "从 Prefill 同步 →": aligns D hardware, precision, parallelism & maxLen with P while preserving Decode scheduler/u cadence. */
export function buildSyncDecodeFromPrefillPatch(
  report: WorkbenchDeploymentReport,
): Partial<WorkbenchConfigOverrides> {
  const cfg = report.effectiveConfig;
  return {
    decodeCardId: cfg.cardId,
    decodeWeightPrecision: cfg.weightPrecision,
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

/**
 * 1-click "智能 xPyD 推荐": proposes an asymmetric Prefill (compute/TTFT-optimized) vs
 * Decode (wide-KV/TPOT-optimized) configuration calibrated to the current model & card.
 */
export function buildSmartXpydPatch(report: WorkbenchDeploymentReport): Partial<WorkbenchConfigOverrides> {
  const cfg = report.effectiveConfig;
  const isMoe = report.model.isMoe;
  const anatomy = report.primaryPlan.weightAnatomy;
  const perRankWeightGiB = (anatomy.attentionBytes + anatomy.routedExpertBytes) / 1024 ** 3;
  const isLargeMoe = isMoe && (report.model.spec.numLayers >= 55 || perRankWeightGiB >= 20);
  const isLargeDense = !isMoe && (report.model.spec.numLayers >= 48 || perRankWeightGiB >= 14);

  if (isLargeMoe) {
    // Large MoE (e.g. GLM-5.2 743B, DeepSeek-V3/V4): 3P (compute-dense EP16) + 1D (wide cross-node EP32, u=0.94)
    return {
      topology: "pd",
      prefillInstances: 3,
      tpSize: 16,
      dpSize: 1,
      ppSize: 1,
      enableEp: true,
      gpuMemoryUtilization: 0.9,
      maxNumBatchedTokens: 4096,
      decodeCardId: cfg.cardId,
      decodeWeightPrecision: cfg.weightPrecision,
      decodeInstances: 1,
      decodeTpSize: 16,
      decodeDpSize: 2,
      decodeDpLocalSize: 1,
      decodePpSize: 1,
      decodeEnableEp: true,
      decodeGpuMemoryUtilization: 0.94,
      decodeMaxNumBatchedTokens: 2048,
      decodeMaxNumSeqs: 16,
    };
  }

  if (isMoe) {
    // Mid-size MoE (e.g. Qwen3-30B-A3B, GLM-5.3-Flash): 2P (TP4·EP4, u=0.90) + 1D (DP2·TP4·EP8, u=0.94)
    return {
      topology: "pd",
      prefillInstances: 2,
      tpSize: 4,
      dpSize: 1,
      ppSize: 1,
      enableEp: true,
      gpuMemoryUtilization: 0.9,
      maxNumBatchedTokens: 4096,
      decodeCardId: cfg.cardId,
      decodeWeightPrecision: cfg.weightPrecision,
      decodeInstances: 1,
      decodeTpSize: 4,
      decodeDpSize: 2,
      decodePpSize: 1,
      decodeEnableEp: true,
      decodeGpuMemoryUtilization: 0.94,
      decodeMaxNumBatchedTokens: 1024,
      decodeMaxNumSeqs: 32,
    };
  }

  // Dense model (e.g. Qwen3-8B / 32B): higher-TP Prefill for fast TTFT, lower-TP multi-instance Decode for KV density
  const prefillTp = isLargeDense ? 4 : 2;
  const decodeTp = isLargeDense ? 2 : 1;
  return {
    topology: "pd",
    prefillInstances: 2,
    tpSize: prefillTp,
    dpSize: 1,
    ppSize: 1,
    enableEp: false,
    gpuMemoryUtilization: 0.9,
    maxNumBatchedTokens: 4096,
    decodeCardId: cfg.cardId,
    decodeWeightPrecision: cfg.weightPrecision,
    decodeInstances: 2,
    decodeTpSize: decodeTp,
    decodeDpSize: 1,
    decodePpSize: 1,
    decodeEnableEp: false,
    decodeGpuMemoryUtilization: 0.94,
    decodeMaxNumBatchedTokens: 1024,
    decodeMaxNumSeqs: 64,
  };
}
