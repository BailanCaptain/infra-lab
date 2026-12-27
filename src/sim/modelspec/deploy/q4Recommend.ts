import {
  inferEffectiveSpeculativeMethod,
  parseSpeculativePydanticInt,
  resolveEffectiveSpeculativeTokens,
} from "../../doctor/cliParser";
import { estimateHcclDomainMemory } from "../../rules/hcclAccounting";
import type { AscendFamily, CudaGraphMode, RuleVersion } from "../../rules/types";
import {
  type CaptureSettings,
  captureSettings,
  type GraphCapture,
  validCaptureSettings,
} from "../graphCapture";
import type { retainedSfaProjections } from "../sfaProjection";
import type { Dtype, LayerSpec, MlpSpec, ModelSpec, QuantPrecisionMap } from "../types";
import { collectQ1Findings } from "./findings";
import {
  buildRelatedWikiIds,
  getMoeInfo,
  type MinCardsRecommendation,
  resolveEffectiveBlockSizeForTopology,
  shouldAutoDeriveEngramDpSharedMemory,
} from "./presetsGate";
import { computeNonTorchIncrease, computeProfileRunTorchPeak, selectBottleneckPpStage } from "./q1Fit";
import { admissionBlocks } from "./q2Capacity";
import {
  type AscendCalcCardSpec,
  DEFAULT_MAX_NUM_BATCHED_TOKENS,
  DEFAULT_MAX_NUM_SEQS,
  type DeployPlanReport,
  type FourQuestionsReport,
  type HeadroomStatus,
  type KvCacheDtype,
  type WeightPrecision,
} from "./types";
import { computeVisionEncoderLedger } from "./visionEncoder";

export function recommendMinCards(params: {
  graphCapture: GraphCapture;
  sfaPath: Pick<Parameters<typeof retainedSfaProjections>[4], "enabled" | "plainKv" | "consumer">;
  totalHbmBytes: number;
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  version: RuleVersion;
  weightPrecision: WeightPrecision;
  activationDtype?: "bfloat16" | "float16";
  kvCacheDtype: KvCacheDtype;
  requestedBlockSize: number;
  userSpecifiedBlockSize: boolean;
  weightNzMode: 0 | 1 | 2;
  kvElemBytes: number;
  gpuMemoryUtilization: number;
  maxModelLen: number;
  isAutoMaxModelLen?: boolean | undefined;
  allowLongMaxModelLen?: boolean | undefined;
  invalidPlanInputReason?: string | undefined;
  maxNumBatchedTokens: number;
  maxNumSeqs: number;
  numSpecTokens: number;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  rawSpeculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  speculativeMethod?: string | undefined;
  rawSpeculativeMethod?: string | undefined;
  quantPrecisionMap?: QuantPrecisionMap | undefined;
  draftModelSpec?: ModelSpec | undefined;
  draftWeightPrecision?: WeightPrecision | undefined;
  includeVisionEncoder?: boolean | undefined;
  visionReferenceImageEdge?: number | undefined;
  visionEcCacheBudgetTokens?: number | undefined;
  engramCpuOffload: boolean;
  useV2ModelRunner: boolean;
  userSpecifiedUseV2ModelRunner?: boolean | undefined;
  hcclBuffsizeMiB?: number | undefined;
  cudagraphMode: CudaGraphMode;
  enforceEager: boolean;
  headroomStatus: HeadroomStatus;
  hasMla: boolean;
  hasCsa2: boolean;
  hasKda: boolean;
  isMoe: boolean;
  currentFeasibleTopology?: {
    tpSize: number;
    ppSize: number;
    dpSize: number;
    pcpSize: number;
    dcpSize: number;
    enableEp: boolean;
    worldSize: number;
  };
}): MinCardsRecommendation {
  const {
    spec,
    card,
    version,
    weightPrecision,
    activationDtype,
    kvCacheDtype,
    requestedBlockSize,
    userSpecifiedBlockSize,
    weightNzMode,
    kvElemBytes,
    gpuMemoryUtilization,
    maxModelLen,
    isAutoMaxModelLen,
    allowLongMaxModelLen,
    invalidPlanInputReason,
    maxNumBatchedTokens,
    maxNumSeqs,
    numSpecTokens,
    speculativeConfig,
    rawSpeculativeConfig,
    speculativeMethod,
    rawSpeculativeMethod,
    quantPrecisionMap,
    draftModelSpec,
    draftWeightPrecision,
    includeVisionEncoder,
    visionReferenceImageEdge,
    visionEcCacheBudgetTokens,
    engramCpuOffload,
    useV2ModelRunner,
    userSpecifiedUseV2ModelRunner,
    hcclBuffsizeMiB,
    cudagraphMode,
    enforceEager,
    headroomStatus,
    hasMla,
    hasCsa2,
    hasKda,
    isMoe,
    currentFeasibleTopology,
  } = params;
  // Stage-7 headroom overflow blocks every candidate via calc-stage7-headroom-overflow;
  // short-circuit before enumerating n=1..64 topologies.
  if (headroomStatus === "overflow" && !currentFeasibleTopology) {
    return {
      minCards: null,
      recommendedTp: null,
      recommendedPp: null,
      recommendedDp: null,
      recommendedPcp: null,
      recommendedDcp: null,
      recommendedEnableEp: false,
      feasible: false,
      unsolvable: true,
    };
  }
  const firstAttn = spec.layers[0]!.attention;
  const fullAttn = spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention ?? firstAttn;
  const moeInfo = getMoeInfo(spec);
  const moeIntermediates = spec.layers
    .filter((l): l is LayerSpec & { mlp: Extract<MlpSpec, { kind: "moe" }> } => l.mlp.kind === "moe")
    .map((l) => l.mlp.moeIntermediate);
  const requestedBytes = Math.floor(params.totalHbmBytes * gpuMemoryUtilization);
  const maxLayers = Math.max(1, spec.numLayers);
  const searchUpper = currentFeasibleTopology ? Math.min(64, currentFeasibleTopology.worldSize - 1) : 64;

  const isGlmNextSpec = (spec.modelType ?? "").toLowerCase().startsWith("glm5_next");
  const isValidTp = (tpCand: number): boolean => {
    if (isGlmNextSpec && spec.numAttentionHeads !== undefined && spec.numAttentionHeads % tpCand !== 0) {
      return false;
    }
    if (firstAttn.numHeads % tpCand !== 0) return false;
    if (fullAttn.kind !== "linear_kda" && fullAttn.numHeads % tpCand !== 0) return false;
    if (!hasMla && fullAttn.kind !== "linear_kda") {
      return fullAttn.numKvHeads >= tpCand
        ? fullAttn.numKvHeads % tpCand === 0
        : tpCand % fullAttn.numKvHeads === 0;
    }
    return true;
  };

  const requiresDpSharedGroup = Boolean(spec.engram?.enabled && spec.engram.dpSharedMemory);
  const supportsDcp = (tpCand: number): boolean =>
    tpCand > 1 && (hasMla || (fullAttn.kind !== "linear_kda" && tpCand > fullAttn.numKvHeads));

  const tryCandidate = (
    n: number,
    tp: number,
    pp: number,
    dp: number,
    dcp: number,
    enableEp: boolean,
  ): boolean => {
    const pcp = 1;
    const epWorld = enableEp ? dp * tp * pcp : 1;
    const candUseV2 = version !== "v0.30.0" ? true : Boolean(useV2ModelRunner);
    const candEngramDpSharedDerived = shouldAutoDeriveEngramDpSharedMemory({
      spec,
      version,
      engramCpuOffload,
      useV2ModelRunner: candUseV2,
      dpSize: dp,
      pcpSize: pcp,
    });
    const candEngramDpShared = spec.engram?.enabled
      ? spec.engram.dpSharedMemory || candEngramDpSharedDerived
      : false;
    const candEffectiveBlockSize = resolveEffectiveBlockSizeForTopology({
      version,
      pcpSize: pcp,
      spec,
      kvCacheDtype,
      kvElemBytes,
      requestedBlockSize,
      userSpecifiedBlockSize,
      tpSize: tp,
      numSpecTokens,
    });
    const candMaxModelLen = isAutoMaxModelLen
      ? candEffectiveBlockSize
      : Math.max(candEffectiveBlockSize, maxModelLen);
    const candQ1 = collectQ1Findings({
      quantPrecisionMap,
      spec,
      card,
      version,
      weightPrecision,
      ...(activationDtype !== undefined ? { activationDtype } : {}),
      kvCacheDtype,
      requestedBlockSize,
      effectiveBlockSize: candEffectiveBlockSize,
      userSpecifiedBlockSize,
      weightNzMode,
      tpSize: tp,
      ppSize: pp,
      dpSize: dp,
      pcpSize: pcp,
      dcpSize: dcp,
      epWorldSize: epWorld,
      enableEp,
      engramCpuOffload,
      engramDpSharedMemoryDerived: candEngramDpSharedDerived,
      tablePrecisions: quantPrecisionMap?.conditionalTables,
      useV2ModelRunner: candUseV2,
      ...(userSpecifiedUseV2ModelRunner !== undefined ? { userSpecifiedUseV2ModelRunner } : {}),
      gpuMemoryUtilization,
      ...(isAutoMaxModelLen ? { isAutoMaxModelLen: true } : { maxModelLen: candMaxModelLen }),
      maxNumBatchedTokens,
      maxNumSeqs,
      allowLongMaxModelLen,
      invalidPlanInputReason,
      cudagraphMode,
      enforceEager,
      oomStatus: "fits",
      headroomStatus,
      hasMla,
      hasCsa2,
      hasKda,
      numSpecTokens,
      ...(speculativeConfig ? { speculativeConfig } : {}),
      ...(rawSpeculativeConfig ? { rawSpeculativeConfig } : {}),
      ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
      ...(rawSpeculativeMethod !== undefined ? { rawSpeculativeMethod } : {}),
    });
    if (candQ1.blockers.length > 0) return false;

    const stageEval = selectBottleneckPpStage({
      sfaPath: params.sfaPath,
      spec,
      card,
      version,
      weightPrecision,
      weightNzMode,
      tpSize: tp,
      ppSize: pp,
      dpSize: dp,
      pcpSize: pcp,
      dcpSize: dcp,
      epWorldSize: epWorld,
      enableEp,
      engramCpuOffload,
      engramDpSharedMemory: candEngramDpShared,
      useV2ModelRunner: candUseV2,
      kvElemBytes,
      effectiveBlockSize: candEffectiveBlockSize,
      maxModelLen: candMaxModelLen,
      maxNumSeqs,
      maxNumBatchedTokens,
      numSpecTokens,
      ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
      ...(speculativeConfig !== undefined ? { speculativeConfig } : {}),
      ...(quantPrecisionMap !== undefined ? { quantPrecisionMap } : {}),
      ...(draftModelSpec !== undefined ? { draftModelSpec } : {}),
      ...(draftWeightPrecision !== undefined ? { draftWeightPrecision } : {}),
      ...(includeVisionEncoder ? { includeVisionEncoder: true } : {}),
      ...(visionReferenceImageEdge !== undefined ? { visionReferenceImageEdge } : {}),
      ...(visionEcCacheBudgetTokens !== undefined ? { visionEcCacheBudgetTokens } : {}),
    });
    const act = computeProfileRunTorchPeak({
      graphCapture: params.graphCapture,
      numSpecTokens,
      speculativeMethod,
      dcpSize: dcp,
      quantPrecisionMap,
      spec,
      card,
      version,
      weightPrecision,
      tpSize: tp,
      ppSize: pp,
      dpSize: dp,
      pcpSize: pcp,
      enableEp,
      maxNumBatchedTokens,
      maxNumSeqs,
    });
    const hccl = estimateHcclDomainMemory(
      {
        hardwareFamily: card.family,
        tpSize: tp,
        ppSize: pp,
        dpSize: dp,
        pcpSize: pcp,
        dcpSize: dcp,
        isMoe,
        enableExpertParallel: enableEp,
        ...(spec.engram?.enabled
          ? {
              engramEnabled: true,
              engramDpSharedMemory: candEngramDpShared,
              etpSize: stageEval.w.engramEtpSize,
            }
          : {}),
      },
      version,
    );
    const nonTorch = computeNonTorchIncrease({
      paths: act.paths,
      card,
      hccl,
      isMoe,
      enableEp,
      worldSize: n,
      ...(hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB } : {}),
    });
    const virtualBlockTokens = candEffectiveBlockSize * dcp;
    const candVisionStage0Runtime =
      includeVisionEncoder && !params.sfaPath.consumer && spec.visionSpec
        ? (() => {
            const vl = computeVisionEncoderLedger(spec.visionSpec, {
              includeInBudget: true,
              skippedForDecodePool: false,
              tpSize: tp,
              ppStageIndex: 0,
              floatElemBytes: 2,
              ...(visionReferenceImageEdge !== undefined
                ? { referenceImageEdge: visionReferenceImageEdge }
                : {}),
              ...(visionEcCacheBudgetTokens !== undefined
                ? { ecCacheBudgetTokens: visionEcCacheBudgetTokens }
                : {}),
            });
            return vl.activationPeakBytes + vl.ecCachePoolBytes;
          })()
        : 0;
    return stageEval.allStages.every(({ stage: st, w, kvState }) => {
      const stageVisionAct = st.stageIndex === 0 ? candVisionStage0Runtime : 0;
      if (w.lowBytes >= requestedBytes) return false;
      if (w.pointBytes + act.pointBytes + stageVisionAct >= requestedBytes) return false;
      const rawKvLow = requestedBytes - (w.highBytes + act.highBytes + stageVisionAct + nonTorch.highBytes);
      const rawKvPoint =
        requestedBytes - (w.pointBytes + act.pointBytes + stageVisionAct + nonTorch.pointBytes);
      if (rawKvLow <= 0 || rawKvPoint <= 0) return false;
      const kvPoolLow = card.halvesKvForWorkspace ? Math.floor(rawKvLow / 2) : Math.floor(rawKvLow);
      const kvPoolPoint = card.halvesKvForWorkspace ? Math.floor(rawKvPoint / 2) : Math.floor(rawKvPoint);
      const kvPerBlock =
        kvState.explicitPoolBytesPerBlock ??
        Math.round(
          kvState.localMainKvBytesPerSlot * candEffectiveBlockSize +
            kvState.perTokenIndexerKvBytes * virtualBlockTokens,
        );
      const blocksPerMaxSeq =
        kvPerBlock > 0 ? admissionBlocks(kvState, candMaxModelLen, virtualBlockTokens) : 0;
      const unpooledLinearMin = kvState.linearStatePooledInBlocks
        ? 0
        : Math.max(kvState.totalFixedLinearStateBytes, kvState.perSeqFixedLinearStateBytes);
      const minSingleSeq = (blocksPerMaxSeq > 0 ? (blocksPerMaxSeq + 1) * kvPerBlock : 0) + unpooledLinearMin;
      if (kvPoolLow < minSingleSeq || kvPoolPoint < minSingleSeq) return false;
      if (blocksPerMaxSeq > 0) {
        const usableLow = Math.max(
          0,
          Math.floor((kvPoolLow - kvState.totalFixedLinearStateBytes) / kvPerBlock) - 1,
        );
        const usablePoint = Math.max(
          0,
          Math.floor((kvPoolPoint - kvState.totalFixedLinearStateBytes) / kvPerBlock) - 1,
        );
        return usableLow >= blocksPerMaxSeq && usablePoint >= blocksPerMaxSeq;
      }
      return true;
    });
  };

  for (let n = 1; n <= searchUpper; n += 1) {
    const dpOptions: number[] = [];
    if (requiresDpSharedGroup) {
      for (let dpCand = 2; dpCand <= n; dpCand += 1) {
        if (n % dpCand === 0) dpOptions.push(dpCand);
      }
    } else {
      dpOptions.push(1);
    }

    for (const useDcp of [false, true] as const) {
      for (const dp of dpOptions) {
        const modelWorld = n / dp;
        const validTps: number[] = [];
        for (let tpCand = 1; tpCand <= modelWorld; tpCand += 1) {
          if (modelWorld % tpCand === 0 && isValidTp(tpCand) && modelWorld / tpCand <= maxLayers) {
            validTps.push(tpCand);
          }
        }
        // Prefer intra-node TP <= 8 descending (e.g. 8, 4, 2, 1), then cross-node TP > 8 ascending
        validTps.sort((a, b) => {
          const aIntra = a <= 8 ? 0 : 1;
          const bIntra = b <= 8 ? 0 : 1;
          if (aIntra !== bIntra) return aIntra - bIntra;
          return aIntra === 0 ? b - a : a - b;
        });

        for (const tp of validTps) {
          const pp = modelWorld / tp;
          const epDiv = dp * tp;
          const canEp = isMoe && epDiv > 1 && epDiv <= moeInfo.numExperts;
          const canNoEp = !isMoe || moeIntermediates.every((inter) => inter % epDiv === 0);
          const epOptions: boolean[] = isMoe
            ? [...(canEp ? [true] : []), ...(canNoEp ? [false] : [])]
            : [false];
          const dcpOptions: number[] = [];
          if (!useDcp) {
            dcpOptions.push(1);
          } else if (supportsDcp(tp)) {
            for (let d = 2; d <= tp; d += 1) {
              if (tp % d === 0) dcpOptions.push(d);
            }
          }

          for (const dcp of dcpOptions) {
            for (const enableEp of epOptions) {
              if (tryCandidate(n, tp, pp, dp, dcp, enableEp)) {
                return {
                  minCards: n,
                  recommendedTp: tp,
                  recommendedPp: pp,
                  recommendedDp: dp,
                  recommendedPcp: 1,
                  recommendedDcp: dcp,
                  recommendedEnableEp: enableEp,
                  feasible: true,
                  unsolvable: false,
                };
              }
            }
          }
        }
      }
    }
  }
  if (currentFeasibleTopology) {
    return {
      minCards: currentFeasibleTopology.worldSize,
      recommendedTp: currentFeasibleTopology.tpSize,
      recommendedPp: currentFeasibleTopology.ppSize,
      recommendedDp: currentFeasibleTopology.dpSize,
      recommendedPcp: currentFeasibleTopology.pcpSize,
      recommendedDcp: currentFeasibleTopology.dcpSize,
      recommendedEnableEp: currentFeasibleTopology.enableEp,
      feasible: true,
      unsolvable: false,
    };
  }
  return {
    minCards: null,
    recommendedTp: null,
    recommendedPp: null,
    recommendedDp: null,
    recommendedPcp: null,
    recommendedDcp: null,
    recommendedEnableEp: false,
    feasible: false,
    unsolvable: true,
  };
}

export function selectRecommendedPrecision(params: {
  card: AscendCalcCardSpec;
  isMoe: boolean;
  weightPrecision: WeightPrecision;
  minCards: MinCardsRecommendation;
}): WeightPrecision {
  const { card, isMoe, weightPrecision, minCards } = params;
  const isUnsolvable =
    minCards.unsolvable ||
    minCards.minCards === null ||
    minCards.recommendedTp === null ||
    minCards.recommendedPp === null;
  return card.family === "310P"
    ? weightPrecision === "fp16" || weightPrecision === "w8a8sc_310p"
      ? weightPrecision
      : "w8a8sc_310p"
    : card.family === "A5" && weightPrecision === "fp8_block"
      ? "fp8_block"
      : isMoe &&
          (weightPrecision === "bf16" || weightPrecision === "fp8_block") &&
          (isUnsolvable || minCards.minCards! >= 4)
        ? "w8a8_dynamic"
        : weightPrecision === "fp8_block"
          ? "bf16"
          : weightPrecision;
}

export function formatUtilCliValue(u: number): string {
  const fixed2 = Number(u.toFixed(2));
  return Math.abs(u - fixed2) < 1e-9 ? u.toFixed(2) : String(Number(u.toFixed(4)));
}

export function sanitizeCliModelName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 240 || /[\0\r\n]/.test(trimmed)) return undefined;
  return trimmed;
}

export function quoteCliModelArg(name: string): string {
  if (!name || name.startsWith("-") || !/^[A-Za-z0-9_./:@+-]+$/.test(name)) {
    return `'${name.replace(/'/g, "'\\''")}'`;
  }
  return name;
}

export const SPECULATIVE_INT_FIELDS = new Set([
  "num_speculative_tokens",
  "prompt_lookup_min",
  "prompt_lookup_max",
  "draft_tensor_parallel_size",
  "max_model_len",
  "dspark_draft_topk",
  "suffix_decoding_max_tree_depth",
  "suffix_decoding_max_cached_requests",
  "suffix_decoding_corpus_tokens",
  "xpress_topc",
  "fly_window_size",
  "fly_entropy_top_k",
]);

export function sanitizeSpeculativeConfigRecord(
  raw: unknown,
  opts?: { maxJsonChars?: number | undefined },
): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const maxJsonChars = opts?.maxJsonChars ?? 2048;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > 32) return undefined;
  if (entries.length === 0) return {};
  const defineOwnField = (target: Record<string, unknown>, key: string, value: unknown): void => {
    if (Object.hasOwn(target, key)) {
      target[key] = value;
    } else {
      Object.defineProperty(target, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  };
  const isSafeStr = (v: unknown): v is string =>
    typeof v === "string" && v.length <= 160 && !/[\0\r\n]/.test(v);
  const sanitizeNestedValue = (val: unknown, depth: number): unknown => {
    if (depth > 3) return undefined;
    if (val === null || typeof val === "boolean") return val;
    if (typeof val === "number") return Number.isFinite(val) ? val : undefined;
    if (isSafeStr(val)) return val;
    if (Array.isArray(val) && val.length <= 64) {
      const arr: unknown[] = [];
      for (const el of val) {
        const cleanEl = sanitizeNestedValue(el, depth + 1);
        if (cleanEl === undefined) return undefined;
        arr.push(cleanEl);
      }
      return arr;
    }
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const subEntries = Object.entries(val as Record<string, unknown>);
      if (subEntries.length > 16) return undefined;
      const subOut: Record<string, unknown> = {};
      for (const [sk, sv] of subEntries) {
        if (!/^[A-Za-z0-9_.-]{1,64}$/.test(sk)) return undefined;
        if (sv === undefined) continue;
        const cleanSv = sanitizeNestedValue(sv, depth + 1);
        if (cleanSv === undefined) return undefined;
        defineOwnField(subOut, sk, cleanSv);
      }
      return subOut;
    }
    return undefined;
  };
  const out: Record<string, unknown> = {};
  for (const [rawKey, v] of entries) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(rawKey)) return undefined;
    const k = rawKey.replace(/-/g, "_");
    if (v === undefined) continue;
    if (SPECULATIVE_INT_FIELDS.has(k) && v !== null) {
      const parsedInt = parseSpeculativePydanticInt(v);
      if (parsedInt !== undefined) {
        defineOwnField(out, k, parsedInt);
        continue;
      }
    }
    const cleanVal = sanitizeNestedValue(v, 1);
    if (cleanVal === undefined) return undefined;
    defineOwnField(out, k, cleanVal);
  }
  if (JSON.stringify(out).length > maxJsonChars) return undefined;
  return out;
}

export function buildServeCliCommand(
  params: CaptureSettings & {
    indexerKvDtype?: "int8" | undefined;
    enableMlapo?: boolean | undefined;
    modelName: string;
    cardFamily: AscendFamily;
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
    weightPrecision: WeightPrecision;
    activationDtype?: "bfloat16" | "float16" | undefined;
    specDtype?: Dtype | undefined;
    numSpecTokens?: number | undefined;
    speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
    specNumMtpLayers?: number | undefined;
    kvCacheDtype: KvCacheDtype;
    weightNzMode: 0 | 1 | 2;
    useV2ModelRunner: boolean;
    userSpecifiedUseV2ModelRunner: boolean;
    repairForRecommendation?: boolean;
    requestedBlockSize: number;
    userSpecifiedBlockSize: boolean;
    maxModelLen: number;
    autoMaxModelLen?: "auto" | "-1" | undefined;
    allowLongMaxModelLen?: boolean | undefined;
    effectiveMaxPosBound?: number | undefined;
    hcclBuffsizeMiB?: number | undefined;
    userSpecifiedMaxModelLen: boolean;
    specMaxPosition: number;
    maxNumBatchedTokens: number;
    maxNumSeqs: number;
    gpuMemoryUtilizationStr: string;
    enforceEager: boolean;
    cudagraphMode: CudaGraphMode;
  },
): string {
  const {
    modelName,
    cardFamily,
    tpSize,
    ppSize,
    dpSize,
    dpLocalSize,
    pcpSize,
    dcpSize,
    enableEp,
    enableSharedExpertDp,
    enableEplb,
    numRedundantExperts,
    weightPrecision,
    activationDtype,
    specDtype,
    numSpecTokens,
    speculativeConfig,
    specNumMtpLayers = 0,
    kvCacheDtype,
    weightNzMode,
    useV2ModelRunner,
    userSpecifiedUseV2ModelRunner,
    repairForRecommendation = false,
    requestedBlockSize,
    userSpecifiedBlockSize,
    maxModelLen,
    autoMaxModelLen,
    allowLongMaxModelLen,
    effectiveMaxPosBound,
    hcclBuffsizeMiB,
    userSpecifiedMaxModelLen,
    specMaxPosition,
    maxNumBatchedTokens,
    maxNumSeqs,
    gpuMemoryUtilizationStr,
    enforceEager,
    cudagraphMode,
  } = params;
  const defaultGraphMode: CudaGraphMode = cardFamily === "310P" ? "NONE" : "PIECEWISE";
  // A blocked plan can still be inspected. Do not interpolate unvalidated
  // settings into a shell command or quietly substitute the defaults.
  if (!validCaptureSettings(cudagraphMode, params)) return "";
  const graphFields = {
    cudagraph_mode: cudagraphMode,
    ...(params.maxCudagraphCaptureSize !== undefined
      ? { max_cudagraph_capture_size: params.maxCudagraphCaptureSize }
      : {}),
    ...(params.cudagraphCaptureSizes !== undefined
      ? { cudagraph_capture_sizes: Array.from(params.cudagraphCaptureSizes) }
      : {}),
  };
  const graphFlag =
    enforceEager || (cudagraphMode === "NONE" && cardFamily !== "310P")
      ? "--enforce-eager"
      : (cudagraphMode !== defaultGraphMode ||
            params.maxCudagraphCaptureSize !== undefined ||
            params.cudagraphCaptureSizes !== undefined) &&
          cudagraphMode !== "NONE"
        ? `--compilation-config '${JSON.stringify(graphFields)}'`
        : "";
  const v2EnvFlag = repairForRecommendation
    ? pcpSize > 1 || useV2ModelRunner
      ? "VLLM_USE_V2_MODEL_RUNNER=1"
      : userSpecifiedUseV2ModelRunner
        ? "VLLM_USE_V2_MODEL_RUNNER=0"
        : ""
    : userSpecifiedUseV2ModelRunner
      ? useV2ModelRunner
        ? "VLLM_USE_V2_MODEL_RUNNER=1"
        : "VLLM_USE_V2_MODEL_RUNNER=0"
      : "";
  const dtypeFlag =
    !repairForRecommendation && activationDtype === "float16"
      ? "--dtype float16"
      : !repairForRecommendation && activationDtype === "bfloat16"
        ? "--dtype bfloat16"
        : weightPrecision === "bf16"
          ? repairForRecommendation && cardFamily === "310P"
            ? "--dtype float16"
            : !repairForRecommendation && specDtype && specDtype !== "bfloat16"
              ? ""
              : "--dtype bfloat16"
          : cardFamily === "310P" || weightPrecision === "fp16"
            ? "--dtype float16"
            : "";
  const specFlag = (() => {
    if (repairForRecommendation) return "";
    const cleanSc = sanitizeSpeculativeConfigRecord(speculativeConfig, { maxJsonChars: 4096 });
    if (cleanSc) {
      const scEffMethod = inferEffectiveSpeculativeMethod(cleanSc);
      const hasExplicitSt = Object.hasOwn(cleanSc, "num_speculative_tokens");
      const existingValidSt = hasExplicitSt
        ? parseSpeculativePydanticInt(cleanSc.num_speculative_tokens)
        : undefined;
      const shouldMergeSt =
        numSpecTokens !== undefined &&
        numSpecTokens > 0 &&
        (hasExplicitSt
          ? existingValidSt !== undefined && existingValidSt >= 1
          : scEffMethod !== "suffix" || resolveEffectiveSpeculativeTokens(cleanSc) !== numSpecTokens);
      const merged = shouldMergeSt ? { ...cleanSc, num_speculative_tokens: numSpecTokens } : cleanSc;
      return `--speculative-config '${JSON.stringify(merged).replace(/'/g, "'\\''")}'`;
    }
    if (speculativeConfig === undefined && numSpecTokens !== undefined && numSpecTokens > 0) {
      const defaultMethod = specNumMtpLayers > 0 ? "mtp" : "ngram";
      return `--speculative-config '${JSON.stringify({ method: defaultMethod, num_speculative_tokens: numSpecTokens })}'`;
    }
    return "";
  })();
  const additionalConfigObj: Record<string, unknown> = {};
  if (params.enableMlapo === false) additionalConfigObj.enable_mlapo = false;
  if (weightNzMode === 0 || weightNzMode === 2) {
    additionalConfigObj.weight_nz_mode = weightNzMode;
  }
  if (!repairForRecommendation && enableSharedExpertDp) {
    additionalConfigObj.enable_shared_expert_dp = true;
  }
  const nzFlag =
    Object.keys(additionalConfigObj).length > 0
      ? `--additional-config '${JSON.stringify(additionalConfigObj)}'`
      : "";
  const eplbConfigFlag =
    !repairForRecommendation && numRedundantExperts !== undefined && numRedundantExperts > 0
      ? `--eplb-config '{"num_redundant_experts":${Math.trunc(numRedundantExperts)}}'`
      : "";
  const hcclEnvFlag =
    hcclBuffsizeMiB !== undefined && Number.isFinite(hcclBuffsizeMiB) && hcclBuffsizeMiB > 0
      ? `HCCL_BUFFSIZE=${Math.round(hcclBuffsizeMiB)}`
      : "";
  const posBound = effectiveMaxPosBound ?? specMaxPosition;
  const allowLongEnvFlag =
    allowLongMaxModelLen && !autoMaxModelLen && posBound > 0 && maxModelLen > posBound
      ? "VLLM_ALLOW_LONG_MAX_MODEL_LEN=1"
      : "";
  const maxLenFlag = autoMaxModelLen
    ? `--max-model-len ${autoMaxModelLen}`
    : userSpecifiedMaxModelLen || maxModelLen !== specMaxPosition
      ? `--max-model-len ${maxModelLen}`
      : "";
  return [
    hcclEnvFlag,
    allowLongEnvFlag,
    v2EnvFlag,
    `vllm serve ${quoteCliModelArg(modelName)}`,
    `-tp ${tpSize}`,
    ppSize > 1 ? `-pp ${ppSize}` : "",
    dpSize > 1 ? `-dp ${dpSize}` : "",
    dpSize > 1 &&
    dpLocalSize !== undefined &&
    dpLocalSize >= 1 &&
    dpLocalSize < dpSize &&
    dpSize % dpLocalSize === 0
      ? `--data-parallel-size-local ${dpLocalSize}`
      : "",
    pcpSize > 1 ? `--prefill-context-parallel-size ${pcpSize}` : "",
    dcpSize > 1 ? `--decode-context-parallel-size ${dcpSize}` : "",
    enableEp ? "--enable-expert-parallel" : "",
    enableEplb ? "--enable-eplb" : "",
    eplbConfigFlag,
    dtypeFlag,
    weightPrecision === "w8a8_dynamic" ||
    weightPrecision === "w8a8" ||
    weightPrecision === "w4a8" ||
    weightPrecision === "w8a8sc_310p"
      ? "--quantization ascend"
      : weightPrecision === "fp8_block"
        ? "--quantization fp8"
        : "",
    kvCacheDtype !== "auto" ? `--kv-cache-dtype ${kvCacheDtype}` : "",
    params.indexerKvDtype === "int8" ? "--attention-config.indexer_kv_dtype int8" : "",
    nzFlag,
    specFlag,
    userSpecifiedBlockSize ? `--block-size ${requestedBlockSize}` : "",
    maxLenFlag,
    maxNumBatchedTokens !== DEFAULT_MAX_NUM_BATCHED_TOKENS
      ? `--max-num-batched-tokens ${maxNumBatchedTokens}`
      : "",
    maxNumSeqs !== DEFAULT_MAX_NUM_SEQS ? `--max-num-seqs ${maxNumSeqs}` : "",
    graphFlag,
    `--gpu-memory-utilization ${gpuMemoryUtilizationStr}`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Build a complete `vllm serve` CLI replaying the exact currently evaluated plan verbatim (never silently repairing user mistakes). */
export function buildCurrentPlanCliHint(plan: DeployPlanReport): string {
  const s = plan.inputSummary;
  const specExt = plan.spec as ModelSpec & {
    derivedMaxPosition?: number | undefined;
    modelMaxLength?: number | undefined;
  };
  const effectiveMaxPosBound =
    specExt.derivedMaxPosition !== undefined
      ? Math.max(specExt.derivedMaxPosition, specExt.modelMaxLength ?? 0)
      : !plan.spec.hasRopeScaling
        ? Math.max(plan.spec.maxPosition, specExt.modelMaxLength ?? 0)
        : undefined;
  const command = buildServeCliCommand({
    enableMlapo: s.enableMlapo,
    modelName: s.cliModelName ?? plan.spec.name,
    cardFamily: plan.card.family,
    tpSize: s.tpSize,
    ppSize: s.ppSize,
    dpSize: s.dpSize,
    dpLocalSize: s.dpLocalSize,
    pcpSize: s.pcpSize,
    dcpSize: s.dcpSize,
    enableEp: s.requestedEnableEp ?? s.enableEp,
    enableSharedExpertDp: s.enableSharedExpertDp,
    enableEplb: s.enableEplb,
    numRedundantExperts: s.numRedundantExperts,
    weightPrecision: s.weightPrecision,
    activationDtype: s.activationDtype,
    specDtype: plan.spec.dtype,
    numSpecTokens: s.numSpecTokens,
    speculativeConfig: s.speculativeConfig,
    specNumMtpLayers: plan.spec.numMtpLayers,
    kvCacheDtype: s.kvCacheDtype,
    indexerKvDtype: s.indexerKvDtype,
    weightNzMode: s.weightNzMode,
    useV2ModelRunner: Boolean(s.useV2ModelRunner),
    userSpecifiedUseV2ModelRunner: Boolean(s.userSpecifiedUseV2ModelRunner),
    repairForRecommendation: false,
    requestedBlockSize: s.requestedBlockSize,
    userSpecifiedBlockSize: Boolean(s.userSpecifiedBlockSize),
    maxModelLen: s.maxModelLen,
    autoMaxModelLen: s.autoMaxModelLen,
    allowLongMaxModelLen: s.allowLongMaxModelLen,
    effectiveMaxPosBound,
    hcclBuffsizeMiB: s.hcclBuffsizeMiB,
    userSpecifiedMaxModelLen: true,
    specMaxPosition: plan.spec.maxPosition,
    maxNumBatchedTokens: s.maxNumBatchedTokens,
    maxNumSeqs: s.maxNumSeqs,
    gpuMemoryUtilizationStr: formatUtilCliValue(s.gpuMemoryUtilization),
    enforceEager: s.enforceEager,
    cudagraphMode: s.cudagraphMode,
    ...captureSettings(s),
  });
  return plan.placement.order
    ? `export ASCEND_RT_VISIBLE_DEVICES=${plan.placement.order.join(",")}\n${command}`
    : command;
}

export function buildRecommendation(
  params: CaptureSettings & {
    indexerKvDtype?: "int8" | undefined;
    enableMlapo?: boolean | undefined;
    spec: ModelSpec;
    cliModelName?: string | undefined;
    card: AscendCalcCardSpec;
    isMoe: boolean;
    hasMla: boolean;
    hasCsa2: boolean;
    hasKda: boolean;
    hasEngram: boolean;
    minCards: MinCardsRecommendation;
    recPrec: WeightPrecision;
    weightPrecision: WeightPrecision;
    kvCacheDtype: KvCacheDtype;
    weightNzMode: 0 | 1 | 2;
    useV2ModelRunner: boolean;
    userSpecifiedUseV2ModelRunner: boolean;
    requestedBlockSize: number;
    userSpecifiedBlockSize: boolean;
    maxModelLen: number;
    autoMaxModelLen?: "auto" | "-1" | undefined;
    allowLongMaxModelLen?: boolean | undefined;
    effectiveMaxPosBound?: number | undefined;
    hcclBuffsizeMiB?: number | undefined;
    userSpecifiedMaxModelLen: boolean;
    maxNumBatchedTokens: number;
    maxNumSeqs: number;
    tpSize: number;
    ppSize: number;
    dpSize: number;
    pcpSize: number;
    dcpSize: number;
    worldSize: number;
    gpuMemoryUtilization: number;
    canUseRecommendedUtil: (util: number, precision: WeightPrecision) => boolean;
    enforceEager: boolean;
    cudagraphMode: CudaGraphMode;
  },
): FourQuestionsReport["q4Recommendation"] {
  const {
    spec,
    cliModelName,
    card,
    isMoe,
    hasMla,
    hasCsa2,
    hasKda,
    hasEngram,
    minCards,
    recPrec,
    weightPrecision,
    kvCacheDtype,
    weightNzMode,
    useV2ModelRunner,
    userSpecifiedUseV2ModelRunner,
    requestedBlockSize,
    userSpecifiedBlockSize,
    maxModelLen,
    autoMaxModelLen,
    allowLongMaxModelLen,
    effectiveMaxPosBound,
    hcclBuffsizeMiB,
    userSpecifiedMaxModelLen,
    maxNumBatchedTokens,
    maxNumSeqs,
    tpSize,
    ppSize,
    dpSize,
    pcpSize,
    dcpSize,
    worldSize,
    gpuMemoryUtilization,
    canUseRecommendedUtil,
    enforceEager,
    cudagraphMode,
  } = params;
  const isUnsolvable =
    minCards.unsolvable ||
    minCards.minCards === null ||
    minCards.recommendedTp === null ||
    minCards.recommendedPp === null;

  const defaultRecUtil = card.family === "310P" ? 0.85 : isMoe ? 0.9 : 0.92;
  let recUtil = defaultRecUtil;
  if (!isUnsolvable && !canUseRecommendedUtil(defaultRecUtil, recPrec)) {
    const candidates = [
      Number(gpuMemoryUtilization.toFixed(2)),
      Number(gpuMemoryUtilization.toFixed(3)),
      Number(gpuMemoryUtilization.toFixed(4)),
      Math.min(0.99, Math.ceil(gpuMemoryUtilization * 10000) / 10000),
    ];
    recUtil =
      candidates.find((c) => canUseRecommendedUtil(c, recPrec)) ?? Number(gpuMemoryUtilization.toFixed(4));
  }
  const recUtilStr = formatUtilCliValue(recUtil);
  const recTp = minCards.recommendedTp;
  const recPp = minCards.recommendedPp;
  const recDp = minCards.recommendedDp;
  const recPcp = minCards.recommendedPcp;
  const recDcp = minCards.recommendedDcp;
  const cliHint = isUnsolvable
    ? ""
    : buildServeCliCommand({
        enableMlapo: params.enableMlapo,
        modelName: cliModelName ?? spec.name,
        cardFamily: card.family,
        tpSize: recTp!,
        ppSize: recPp!,
        dpSize: recDp ?? 1,
        pcpSize: recPcp ?? 1,
        dcpSize: recDcp ?? 1,
        enableEp: minCards.recommendedEnableEp,
        weightPrecision: recPrec,
        kvCacheDtype,
        indexerKvDtype: params.indexerKvDtype,
        weightNzMode,
        useV2ModelRunner,
        userSpecifiedUseV2ModelRunner,
        repairForRecommendation: true,
        requestedBlockSize:
          kvCacheDtype === "mxfp8" && requestedBlockSize % 512 !== 0 ? 512 : requestedBlockSize,
        userSpecifiedBlockSize:
          kvCacheDtype === "mxfp8" && requestedBlockSize % 512 !== 0 ? false : userSpecifiedBlockSize,
        maxModelLen,
        autoMaxModelLen,
        allowLongMaxModelLen,
        effectiveMaxPosBound,
        hcclBuffsizeMiB,
        userSpecifiedMaxModelLen,
        specMaxPosition: spec.maxPosition,
        maxNumBatchedTokens,
        maxNumSeqs,
        gpuMemoryUtilizationStr: recUtilStr,
        ...captureSettings(params),
        enforceEager,
        cudagraphMode,
      });

  const physCards = isUnsolvable ? null : Math.ceil(minCards.minCards! / card.diesPerPhysicalCard);
  const rationale = isUnsolvable
    ? `在 ${card.shortName} 上遍历 1–64 逻辑设备内的全部合法并行组合均无法同时满足当前 max_model_len 与 max_num_seqs 固定状态/分页预算，故停止输出推荐卡数与启动命令；请降低 max_num_seqs / max_model_len、启用权重量化或更换大显存卡型。`
    : `在 ${card.shortName} 上建议起步 ${minCards.minCards} 逻辑设备（${physCards} 张物理卡，TP=${recTp}` +
      `${recPp! > 1 ? `, PP=${recPp}` : ""}` +
      `${recDp !== null && recDp > 1 ? `, DP=${recDp}` : ""}` +
      `${recPcp !== null && recPcp > 1 ? `, PCP=${recPcp}` : ""}` +
      `${recDcp !== null && recDcp > 1 ? `, DCP=${recDcp}` : ""}` +
      `${minCards.recommendedEnableEp ? ", 开启 EP" : ""}），精度优先 ${recPrec}，预算比例 ${recUtilStr}。`;

  return {
    feasible: minCards.feasible,
    unsolvable: isUnsolvable,
    recommendedTp: recTp,
    recommendedPp: recPp,
    recommendedDp: recDp,
    recommendedPcp: recPcp,
    recommendedDcp: recDcp,
    recommendedEnableEp: minCards.recommendedEnableEp,
    recommendedPrecision: recPrec,
    recommendedGpuMemoryUtilization: recUtil,
    cliHint,
    rationale,
    relatedWikiIds: buildRelatedWikiIds({
      card,
      isMoe,
      hasMla,
      hasCsa2,
      hasKda,
      hasEngram,
      weightPrecision,
      kvCacheDtype,
      tpSize,
      ppSize,
      dpSize,
      pcpSize,
      dcpSize,
      worldSize,
      enforceEager: params.enforceEager,
      cudagraphMode: params.cudagraphMode,
    }),
  };
}
