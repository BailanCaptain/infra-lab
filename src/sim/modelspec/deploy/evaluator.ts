import {
  inferEffectiveSpeculativeMethod,
  parseSpeculativePydanticInt,
  resolveEffectiveSpeculativeTokens,
} from "../../doctor/cliParser";
import {
  estimateHcclDomainMemory,
  HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB,
} from "../../rules/hcclAccounting";
import {
  type CudaGraphMode,
  DEFAULT_RULE_VERSION,
  type RuleVersion,
  VERIFIED_COMMITS,
} from "../../rules/types";
import { indexerBytesPerTokenLayer, mlaSlotBytes, mlaSlotFormula } from "../analyze";
import { v4Blocks } from "../deepseekV4Cache";
import { validDeviceTotal } from "../deployCards";
import { defaultSpeculativeMethod } from "../draftWeights";
import { captureSettings, planGraphCapture } from "../graphCapture";
import { placeDevices } from "../placement";
import { draftGatherPressure } from "../runtimePressure";
import { resolveSparseIndexer } from "../sparseIndexer";
import type { ModelSpec } from "../types";
import { collectQ1Findings } from "./findings";
import {
  extractWave4FeaturesFromSpec,
  getMoeInfo,
  isExplicitDsparkMethod,
  isExplicitMtpMethod,
  isStandaloneDraftMethod,
  type MinCardsRecommendation,
  resolveEffectiveBlockSizeForTopology,
  resolveSpecWithSource,
  shouldAutoDeriveEngramDpSharedMemory,
} from "./presetsGate";
import {
  computeAclGraphRange,
  computeNonTorchIncrease,
  computeProfileRunTorchPeak,
  selectBottleneckPpStage,
  type WeightBreakdownResult,
} from "./q1Fit";
import { admissionBlocks, type PerRankKvAndStateResult, pageLayout } from "./q2Capacity";
import { computeRoofline } from "./q3Roofline";
import {
  buildRecommendation,
  recommendMinCards,
  sanitizeCliModelName,
  sanitizeSpeculativeConfigRecord,
  selectRecommendedPrecision,
} from "./q4Recommend";
import {
  type BoundaryNoticeMultimodalTextOnly,
  type BoundaryNoticeStandaloneDraftOmitted,
  type BoundaryNoticeUniformQuantAssumed,
  type BoundaryNoticeUnrecognizedFields,
  DEFAULT_BLOCK_SIZE,
  DEFAULT_GPU_MEMORY_UTILIZATION,
  DEFAULT_MAX_NUM_BATCHED_TOKENS,
  DEFAULT_MAX_NUM_SEQS,
  type DeployPlanFinding,
  type DeployPlanInput,
  type DeployPlanReport,
  type FourQuestionsReport,
  GIB,
  getAscendCalcCard,
  getCardMaxRanksPerNode,
  type HeadroomStatus,
  KIB,
  type KvCacheDtype,
  type KvOomStatus,
  MIB,
  type PpStageCapacitySlice,
  type SilentRewriteItem,
  type Wave4ArchitectureSummary,
  type WeightBoundaryMetadata,
  type WeightPrecision,
} from "./types";
import { computeVisionEncoderLedger, hasStructuredVisionEncoder } from "./visionEncoder";

export interface DeployFit {
  verdict: FourQuestionsReport["q1Fit"]["verdict"];
  blockers: readonly DeployPlanFinding[];
  warnings: readonly DeployPlanFinding[];
  silentRewrites: readonly SilentRewriteItem[];
  oomStatus: KvOomStatus;
  headroomStatus: HeadroomStatus;
}
export function evaluateDeployFit(input: DeployPlanInput): DeployFit {
  return evaluate(input, true);
}
export function evaluateDeployPlan(input: DeployPlanInput): DeployPlanReport {
  return evaluate(input, false);
}
function evaluate(input: DeployPlanInput, fitOnly: true): DeployFit;
function evaluate(input: DeployPlanInput, fitOnly: false): DeployPlanReport;
function evaluate(input: DeployPlanInput, fitOnly: boolean): DeployPlanReport | DeployFit {
  const version: RuleVersion = input.version ?? DEFAULT_RULE_VERSION;
  const { spec: baseSpec, inferredCustomJson } = resolveSpecWithSource(input.model);
  const isCustomConfigJson = input.isCustomConfigJson ?? inferredCustomJson;
  const safeCliModelName = sanitizeCliModelName(input.cliModelName);
  const card = getAscendCalcCard(input.cardId);
  const { spec, layout: indexerLayout } = resolveSparseIndexer(
    baseSpec,
    version,
    card.family === "A3",
    input.indexerKvDtype,
    input.quantPrecisionMap,
  );
  const moe = getMoeInfo(spec);

  const weightPrecision: WeightPrecision = input.weightPrecision ?? "bf16";
  const kvCacheDtype: KvCacheDtype = input.kvCacheDtype ?? "auto";
  const requestedBlockSize = Math.max(16, Math.round(input.blockSize ?? DEFAULT_BLOCK_SIZE));
  const userSpecifiedBlockSize =
    input.userSpecifiedBlockSize ?? (input.blockSize !== undefined && input.blockSize !== DEFAULT_BLOCK_SIZE);
  const weightNzMode: 0 | 1 | 2 = input.weightNzMode ?? 1;

  const tpSize = Math.max(1, Math.round(input.tpSize ?? 1));
  const ppSize = Math.max(1, Math.round(input.ppSize ?? 1));
  const dpSize = Math.max(1, Math.round(input.dpSize ?? 1));
  const pcpSize = Math.max(1, Math.round(input.pcpSize ?? 1));
  const dcpSize = Math.max(1, Math.round(input.dcpSize ?? 1));
  const enableEp = Boolean(input.enableEp && moe.isMoe);
  const epWorldSize = enableEp ? dpSize * tpSize * pcpSize : 1;
  const worldSize = tpSize * ppSize * dpSize * pcpSize;
  const maxRanksPerNode = getCardMaxRanksPerNode(card.id);
  const rawDpLocal =
    input.dpLocalSize !== undefined && Number.isSafeInteger(input.dpLocalSize)
      ? input.dpLocalSize
      : undefined;
  const dpLocalSize =
    rawDpLocal !== undefined &&
    rawDpLocal >= 1 &&
    rawDpLocal <= dpSize &&
    dpSize % rawDpLocal === 0 &&
    rawDpLocal * tpSize * ppSize * pcpSize <= maxRanksPerNode
      ? rawDpLocal
      : undefined;

  const autoMaxModelLen: "auto" | "-1" | undefined =
    input.autoMaxModelLen === "auto" || input.autoMaxModelLen === "-1"
      ? input.autoMaxModelLen
      : input.maxModelLen === -1
        ? "-1"
        : undefined;
  const placement = placeDevices(
    card,
    worldSize,
    dpLocalSize ? dpLocalSize * tpSize * ppSize * pcpSize : undefined,
    input.visibleDevices,
  );
  const linearName = spec.layers.some((l) => l.attention.linearVariant === "gdn") ? "GDN" : "KDA";
  const isAutoMaxModelLen = autoMaxModelLen !== undefined;
  const specExt = spec as ModelSpec & {
    derivedMaxPosition?: number | undefined;
    autoDefaultMaxPosition?: number | undefined;
    modelMaxLength?: number | undefined;
  };
  const effectiveMaxPosBound =
    specExt.derivedMaxPosition !== undefined
      ? Math.max(specExt.derivedMaxPosition, specExt.modelMaxLength ?? 0)
      : !spec.hasRopeScaling
        ? Math.max(spec.maxPosition, specExt.modelMaxLength ?? 0)
        : undefined;
  const autoFitUpperBound = Math.max(
    1,
    specExt.autoDefaultMaxPosition !== undefined
      ? specExt.autoDefaultMaxPosition
      : specExt.derivedMaxPosition !== undefined
        ? Math.max(specExt.derivedMaxPosition, specExt.modelMaxLength ?? 0)
        : Math.max(spec.maxPosition, specExt.modelMaxLength ?? 0),
  );

  let invalidPlanInputReason: string | undefined;
  const validTotal = input.totalDeviceGiB === undefined || validDeviceTotal(card.id, input.totalDeviceGiB);
  if (!validTotal) {
    invalidPlanInputReason = `单逻辑 NPU 可见显存总量应为正数，且不得超过标称 ${card.hbmGiB} GiB`;
  } else if (
    input.gpuMemoryUtilization !== undefined &&
    (!Number.isFinite(input.gpuMemoryUtilization) ||
      input.gpuMemoryUtilization <= 0 ||
      input.gpuMemoryUtilization > 1)
  ) {
    invalidPlanInputReason = `gpuMemoryUtilization=${String(input.gpuMemoryUtilization)} 非法（须满足 0 < u <= 1）`;
  } else if (
    !isAutoMaxModelLen &&
    input.maxModelLen !== undefined &&
    (!Number.isFinite(input.maxModelLen) || input.maxModelLen <= 0)
  ) {
    invalidPlanInputReason = `maxModelLen=${String(input.maxModelLen)} 非法（须为正整数）`;
  } else if (
    input.maxNumBatchedTokens !== undefined &&
    (!Number.isFinite(input.maxNumBatchedTokens) || input.maxNumBatchedTokens <= 0)
  ) {
    invalidPlanInputReason = `maxNumBatchedTokens=${String(input.maxNumBatchedTokens)} 非法（须为正整数）`;
  } else if (
    input.maxNumSeqs !== undefined &&
    (!Number.isFinite(input.maxNumSeqs) || input.maxNumSeqs <= 0)
  ) {
    invalidPlanInputReason = `maxNumSeqs=${String(input.maxNumSeqs)} 非法（须为正整数）`;
  }

  const rawGpuUtil =
    input.gpuMemoryUtilization !== undefined && Number.isFinite(input.gpuMemoryUtilization)
      ? input.gpuMemoryUtilization
      : DEFAULT_GPU_MEMORY_UTILIZATION;
  const gpuMemoryUtilization = Math.min(0.99, Math.max(0.1, rawGpuUtil));
  const explicitInputSpecTokens =
    input.numSpecTokens !== undefined && Number.isFinite(input.numSpecTokens) && input.numSpecTokens >= 1
      ? Math.round(input.numSpecTokens)
      : undefined;
  const rawCleanSpeculativeConfig =
    input.speculativeConfig === undefined && explicitInputSpecTokens
      ? { method: defaultSpeculativeMethod(spec), num_speculative_tokens: explicitInputSpecTokens }
      : sanitizeSpeculativeConfigRecord(input.speculativeConfig);
  const rawSpeculativeMethod =
    typeof input.speculativeConfig?.method === "string" ? input.speculativeConfig.method : undefined;
  const speculativeMethod = rawCleanSpeculativeConfig
    ? inferEffectiveSpeculativeMethod(rawCleanSpeculativeConfig)
    : undefined;
  const rawSpecTokensFromCfg = rawCleanSpeculativeConfig
    ? resolveEffectiveSpeculativeTokens(rawCleanSpeculativeConfig)
    : undefined;
  const numSpecTokens = Math.max(0, Math.round(input.numSpecTokens ?? rawSpecTokensFromCfg ?? 0));
  const cleanSpeculativeConfig = (() => {
    if (!rawCleanSpeculativeConfig || explicitInputSpecTokens === undefined) {
      return rawCleanSpeculativeConfig;
    }
    const hasExplicitSt = Object.hasOwn(rawCleanSpeculativeConfig, "num_speculative_tokens");
    if (hasExplicitSt) {
      const existingSt = parseSpeculativePydanticInt(rawCleanSpeculativeConfig.num_speculative_tokens);
      if (existingSt !== undefined && existingSt >= 1 && existingSt !== explicitInputSpecTokens) {
        return { ...rawCleanSpeculativeConfig, num_speculative_tokens: explicitInputSpecTokens };
      }
      return rawCleanSpeculativeConfig;
    }
    if (speculativeMethod !== "suffix" || rawSpecTokensFromCfg !== explicitInputSpecTokens) {
      return { ...rawCleanSpeculativeConfig, num_speculative_tokens: explicitInputSpecTokens };
    }
    return rawCleanSpeculativeConfig;
  })();

  const activeWave4Features = extractWave4FeaturesFromSpec(spec);
  const hasMla = activeWave4Features.includes("MLA");
  const hasCsa2 = activeWave4Features.includes("CSA2");
  const hasKda = activeWave4Features.includes("KDA");
  const hasEngram = activeWave4Features.includes("Engram");
  // C8-MXFP (33/32 B/elem) is restricted to non-MLA FullAttentionSpec; MLA falls back to model dtype (2 B/elem)
  const kvElemBytes = kvCacheDtype === "auto" ? 2 : kvCacheDtype === "int8" ? 1 : hasMla ? 2 : 33 / 32;
  const effectiveBlockSize = resolveEffectiveBlockSizeForTopology({
    version,
    pcpSize,
    spec,
    kvCacheDtype,
    kvElemBytes,
    requestedBlockSize,
    userSpecifiedBlockSize,
    tpSize,
    numSpecTokens,
  });
  const rawMaxModelLen = isAutoMaxModelLen
    ? autoFitUpperBound
    : input.maxModelLen !== undefined && Number.isFinite(input.maxModelLen)
      ? input.maxModelLen
      : Math.min(spec.maxPosition, 32768);
  let maxModelLen = Math.max(1, Math.round(rawMaxModelLen));
  const rawBatched =
    input.maxNumBatchedTokens !== undefined && Number.isFinite(input.maxNumBatchedTokens)
      ? input.maxNumBatchedTokens
      : DEFAULT_MAX_NUM_BATCHED_TOKENS;
  const maxNumBatchedTokens = Math.max(1, Math.round(rawBatched));
  const rawSeqs =
    input.maxNumSeqs !== undefined && Number.isFinite(input.maxNumSeqs)
      ? input.maxNumSeqs
      : DEFAULT_MAX_NUM_SEQS;
  const maxNumSeqs = Math.max(1, Math.round(rawSeqs));
  const allowLongMaxModelLen = Boolean(input.allowLongMaxModelLen);
  const enforceEager = Boolean(input.enforceEager ?? false);
  const cudagraphMode: CudaGraphMode = enforceEager
    ? "NONE"
    : (input.cudagraphMode ?? (card.family === "310P" ? "NONE" : "PIECEWISE"));
  const decodeBatchSize = Math.max(1, Math.round(input.decodeBatchSize ?? 16));
  const prefillTokens = Math.max(1, Math.round(input.prefillTokens ?? 512));
  let decodeContextLen = Math.max(1, Math.round(input.decodeContextLen ?? Math.min(maxModelLen, 4096)));

  const engramCpuOffload = spec.engram?.enabled
    ? (input.engramCpuOffload ?? spec.engram.cpuOffload ?? true)
    : false;
  // AscendConfig.derive_and_validate: main@8d6180e2 checks cpu_offload=true; v0.30.0@c09d3e20 derives dp_shared_memory=True whenever MRV2 & (DP>1 || PCP>1)
  // Note: platform.py#L1650-L1657 does NOT implicitly enable MRV2 for PCP>1; PCP>1 without useV2ModelRunner triggers d4-pcp-requires-mrv2.
  const rawUseV2ModelRunner = input.useV2ModelRunner ?? input.enableModelRunnerV2;
  const userSpecifiedUseV2ModelRunner = rawUseV2ModelRunner !== undefined;
  const useV2ModelRunner = rawUseV2ModelRunner ?? version !== "v0.30.0";
  const graphCapture = planGraphCapture({
    ...captureSettings(input),
    version,
    mode: cudagraphMode,
    budget: maxNumBatchedTokens,
    sequences: maxNumSeqs,
    query: 1 + numSpecTokens,
    v2: useV2ModelRunner,
    count: input.cudagraphCaptureCount,
  });
  if (graphCapture.error) invalidPlanInputReason ??= graphCapture.error;
  const cudagraphCaptureCount = graphCapture.count;
  const engramDpSharedMemoryDerived = shouldAutoDeriveEngramDpSharedMemory({
    spec,
    version,
    engramCpuOffload,
    useV2ModelRunner,
    dpSize,
    pcpSize,
  });
  const effectiveEngramDpSharedMemory = spec.engram?.enabled
    ? spec.engram.dpSharedMemory || engramDpSharedMemoryDerived
    : false;

  // Stage 1 & 2
  const totalDeviceGiB = validTotal ? (input.totalDeviceGiB ?? card.hbmGiB) : card.hbmGiB;
  const totalHbmBytes = Math.floor(totalDeviceGiB * GIB);
  const requestedBytes = Math.floor(totalHbmBytes * gpuMemoryUtilization);
  const unbudgetedHeadroomBytes = totalHbmBytes - requestedBytes;

  // Stage 3 & Stage 6 bottleneck contiguous PP stage evaluation (ensures weights & KV come from the same PP stage)
  const sfaPath = {
    enabled: input.enableMlapo !== false,
    plainKv: kvCacheDtype === "auto",
    consumer: !!input.kvConsumer,
  };
  const evalBottleneckPp = (lenForPp: number) =>
    selectBottleneckPpStage({
      sfaPath,
      spec,
      card,
      version,
      weightPrecision,
      weightNzMode,
      tpSize,
      ppSize,
      dpSize,
      ...(dpLocalSize !== undefined ? { dpLocalSize } : {}),
      pcpSize,
      dcpSize,
      epWorldSize,
      enableEp,
      ...(input.enableSharedExpertDp !== undefined
        ? { enableSharedExpertDp: input.enableSharedExpertDp }
        : {}),
      ...(input.enableEplb !== undefined ? { enableEplb: input.enableEplb } : {}),
      ...(input.dynamicEplb !== undefined ? { dynamicEplb: input.dynamicEplb } : {}),
      ...(input.numRedundantExperts !== undefined && input.numRedundantExperts > 0
        ? { numRedundantExperts: Math.trunc(input.numRedundantExperts) }
        : {}),
      engramCpuOffload,
      engramDpSharedMemory: effectiveEngramDpSharedMemory,
      useV2ModelRunner,
      kvElemBytes,
      effectiveBlockSize,
      maxModelLen: lenForPp,
      maxNumSeqs,
      maxNumBatchedTokens,
      numSpecTokens,
      ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
      ...(cleanSpeculativeConfig !== undefined ? { speculativeConfig: cleanSpeculativeConfig } : {}),
      ...(input.quantPrecisionMap !== undefined ? { quantPrecisionMap: input.quantPrecisionMap } : {}),
      ...(input.draftModelSpec !== undefined ? { draftModelSpec: input.draftModelSpec } : {}),
      ...(input.draftWeightPrecision !== undefined
        ? { draftWeightPrecision: input.draftWeightPrecision }
        : {}),
      ...(input.includeVisionEncoder ? { includeVisionEncoder: true } : {}),
      ...(input.visionReferenceImageEdge !== undefined
        ? { visionReferenceImageEdge: input.visionReferenceImageEdge }
        : {}),
      ...(input.visionEcCacheBudgetTokens !== undefined
        ? { visionEcCacheBudgetTokens: input.visionEcCacheBudgetTokens }
        : {}),
    });
  let bottleneckPp = evalBottleneckPp(maxModelLen);
  let w = bottleneckPp.w;
  let kvState = bottleneckPp.kvState;
  let localLayersPerRank = bottleneckPp.stage.layers.length;
  let localKvHeadsPerRank = kvState.localKvHeadsPerRank;

  const visionEncoderAvailable = hasStructuredVisionEncoder(spec);
  const llmKvBytesPerTokenGlobal = (() => {
    let sum = 0;
    for (const layer of spec.layers) {
      const a = layer.attention;
      if (a.kind === "linear_kda") continue;
      if (a.kind === "mla" || a.kind === "dsa") {
        sum += mlaSlotBytes(a, kvElemBytes) + indexerBytesPerTokenLayer(a);
      } else {
        sum += 2 * a.numKvHeads * a.headDim * kvElemBytes;
      }
    }
    return sum;
  })();
  const visionEncoderLedger = visionEncoderAvailable
    ? computeVisionEncoderLedger(spec.visionSpec, {
        includeInBudget: Boolean(input.includeVisionEncoder && !input.kvConsumer),
        skippedForDecodePool: Boolean(input.kvConsumer),
        tpSize,
        ppStageIndex: 0,
        floatElemBytes: 2,
        ...(input.visionReferenceImageEdge !== undefined
          ? { referenceImageEdge: input.visionReferenceImageEdge }
          : {}),
        ...(input.visionEcCacheBudgetTokens !== undefined
          ? { ecCacheBudgetTokens: input.visionEcCacheBudgetTokens }
          : {}),
        ...(llmKvBytesPerTokenGlobal > 0 ? { llmKvBytesPerTokenGlobal } : {}),
      })
    : undefined;
  const visionStage0RuntimeBytes =
    visionEncoderLedger?.includedInBudget === true
      ? visionEncoderLedger.activationPeakBytes + visionEncoderLedger.ecCachePoolBytes
      : 0;

  // Stage 4: profile_run torch peak
  const act = computeProfileRunTorchPeak({
    graphCapture,
    numSpecTokens,
    speculativeMethod,
    dcpSize,
    quantPrecisionMap: input.quantPrecisionMap,
    spec,
    card,
    version,
    weightPrecision,
    tpSize,
    ppSize,
    dpSize,
    pcpSize,
    enableEp,
    maxNumBatchedTokens,
    maxNumSeqs,
  });

  // Stage 5: non_torch_increase via hcclAccounting single source of truth
  const hcclEstimate = estimateHcclDomainMemory(
    {
      hardwareFamily: card.family,
      tpSize,
      ppSize,
      dpSize,
      pcpSize,
      dcpSize,
      isMoe: moe.isMoe,
      enableExpertParallel: enableEp,
      ...(spec.engram?.enabled
        ? {
            engramEnabled: true,
            engramDpSharedMemory: engramCpuOffload && effectiveEngramDpSharedMemory,
            etpSize: w.engramEtpSize,
          }
        : {}),
      ...(input.enableEplb !== undefined ? { enableEplb: input.enableEplb } : {}),
      ...(input.dynamicEplb !== undefined ? { dynamicEplb: input.dynamicEplb } : {}),
    },
    version,
  );
  const nonTorch = computeNonTorchIncrease({
    paths: act.paths,
    card,
    hccl: hcclEstimate,
    isMoe: moe.isMoe,
    enableEp,
    worldSize,
    ...(input.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: input.hcclBuffsizeMiB } : {}),
  });
  if (spec.engram?.enabled) {
    nonTorch.notes.push(
      engramCpuOffload && effectiveEngramDpSharedMemory
        ? `Engram 通信域（engram_dp_shared_memory=true${engramDpSharedMemoryDerived ? "，MRV2 自动推导" : ""}）：etp 建 HCCL 域（ETP=${w.engramEtpSize}），edp 走 Gloo + /dev/shm 共享内存，不额外消耗 HCCL edp 缓冲。`
        : effectiveEngramDpSharedMemory
          ? `Engram 通信域（dp_shared_memory=true 与 cpu_offload=false 校验冲突，未进入 /dev/shm Gloo 共享）：按未卸载状态将 etp (ETP=${w.engramEtpSize}) 与 edp 纳入 hcclAccounting 去重核算。`
          : `Engram 通信域（engram_dp_shared_memory=false）：已将 etp (ETP=${w.engramEtpSize}) 与 edp 纳入 hcclAccounting 去重核算。`,
    );
  }

  // Stage 6: KV cache pool (+ KDA fixed recurrent state reservation)
  // Evaluate every PP stage independently so heterogeneous PP takes min concurrency & worst OOM status across all stages
  const scaleKv = (v: number): number =>
    v <= 0 ? 0 : card.halvesKvForWorkspace ? Math.floor(v / 2) : Math.floor(v);
  // Under DCP > 1, each physical block on a rank holds effectiveBlockSize local main-KV slots,
  // while 1 virtual block spans effectiveBlockSize * dcpSize global tokens (block_table.py#L251-L275).
  const virtualBlockTokens = effectiveBlockSize * dcpSize;
  const oomSeverityRank: Record<KvOomStatus, number> = {
    fits: 0,
    tight_budget_oom_risk: 1,
    insufficient_for_single_max_len_seq: 2,
    non_kv_exceeds_budget: 3,
    weights_plus_activation_exceed_budget: 4,
    weights_exceed_budget: 5,
  };

  const evaluateStageCapacity = (
    stageW: WeightBreakdownResult,
    stageKv: PerRankKvAndStateResult,
    stageIndex = 0,
  ) => {
    const stageVisionAct = stageIndex === 0 ? visionStage0RuntimeBytes : 0;
    const sRawKvLow =
      requestedBytes - (stageW.highBytes + act.highBytes + stageVisionAct + nonTorch.highBytes);
    const sRawKvPoint =
      requestedBytes - (stageW.pointBytes + act.pointBytes + stageVisionAct + nonTorch.pointBytes);
    const sRawKvHigh = requestedBytes - (stageW.lowBytes + act.lowBytes + stageVisionAct + nonTorch.lowBytes);
    const sKvPoolLow = scaleKv(sRawKvLow);
    const sKvPoolPoint = scaleKv(sRawKvPoint);
    const sKvPoolHigh = scaleKv(sRawKvHigh);
    const sKvBytesPerBlock =
      stageKv.explicitPoolBytesPerBlock ??
      Math.round(
        stageKv.localMainKvBytesPerSlot * effectiveBlockSize +
          stageKv.perTokenIndexerKvBytes * virtualBlockTokens,
      );
    const sPagedLow = Math.max(0, sKvPoolLow - stageKv.totalFixedLinearStateBytes);
    const sPagedPoint = Math.max(0, sKvPoolPoint - stageKv.totalFixedLinearStateBytes);
    const sPagedHigh = Math.max(0, sKvPoolHigh - stageKv.totalFixedLinearStateBytes);
    const sRawBlocksLow = sKvBytesPerBlock > 0 ? Math.floor(sPagedLow / sKvBytesPerBlock) : 0;
    const sRawBlocksPoint = sKvBytesPerBlock > 0 ? Math.floor(sPagedPoint / sKvBytesPerBlock) : 0;
    const sRawBlocksHigh = sKvBytesPerBlock > 0 ? Math.floor(sPagedHigh / sKvBytesPerBlock) : 0;
    const sUsableLow = sKvBytesPerBlock > 0 ? Math.max(0, sRawBlocksLow - 1) : 0;
    const sUsablePoint = sKvBytesPerBlock > 0 ? Math.max(0, sRawBlocksPoint - 1) : 0;
    const sUsableHigh = sKvBytesPerBlock > 0 ? Math.max(0, sRawBlocksHigh - 1) : 0;
    const sBlocksPerMaxSeq =
      sKvBytesPerBlock > 0 ? admissionBlocks(stageKv, maxModelLen, virtualBlockTokens) : 0;

    const stageConc = (usableBlocks: number, poolBytes: number): number => {
      const pagedCap = sBlocksPerMaxSeq > 0 ? usableBlocks / sBlocksPerMaxSeq : Number.POSITIVE_INFINITY;
      const linearCap =
        !stageKv.linearStatePooledInBlocks && stageKv.perSeqFixedLinearStateBytes > 0
          ? poolBytes / stageKv.perSeqFixedLinearStateBytes
          : Number.POSITIVE_INFINITY;
      const cap = Math.min(pagedCap, linearCap);
      return Number.isFinite(cap) ? cap : 0;
    };
    const sMaxConcLow = stageConc(sUsableLow, sKvPoolLow);
    const sMaxConcPoint = stageConc(sUsablePoint, sKvPoolPoint);
    const sMaxConcHigh = stageConc(sUsableHigh, sKvPoolHigh);

    const sUnpooledLinearMin = stageKv.linearStatePooledInBlocks
      ? 0
      : Math.max(stageKv.totalFixedLinearStateBytes, stageKv.perSeqFixedLinearStateBytes);
    const sMinSingleSeq =
      (sBlocksPerMaxSeq > 0 ? (sBlocksPerMaxSeq + 1) * sKvBytesPerBlock : 0) + sUnpooledLinearMin;
    let sOom: KvOomStatus = "fits";
    if (stageW.lowBytes >= requestedBytes) {
      sOom = "weights_exceed_budget";
    } else if (stageW.pointBytes + act.pointBytes + stageVisionAct >= requestedBytes) {
      sOom = "weights_plus_activation_exceed_budget";
    } else if (sRawKvPoint <= 0) {
      sOom = "non_kv_exceeds_budget";
    } else if ((sBlocksPerMaxSeq > 0 && sUsablePoint < sBlocksPerMaxSeq) || sKvPoolPoint < sMinSingleSeq) {
      sOom = "insufficient_for_single_max_len_seq";
    } else if (
      sRawKvLow <= 0 ||
      (sBlocksPerMaxSeq > 0 && sUsableLow < sBlocksPerMaxSeq) ||
      sKvPoolLow < sMinSingleSeq
    ) {
      sOom = "tight_budget_oom_risk";
    }
    return {
      sKvPoolLow,
      sKvPoolPoint,
      sKvPoolHigh,
      sKvBytesPerBlock,
      sRawBlocksLow,
      sRawBlocksPoint,
      sRawBlocksHigh,
      sUsableLow,
      sUsablePoint,
      sUsableHigh,
      sBlocksPerMaxSeq,
      sMaxConcLow,
      sMaxConcPoint,
      sMaxConcHigh,
      sOom,
    };
  };

  if (isAutoMaxModelLen) {
    let lo = 1;
    let hi = autoFitUpperBound;
    let bestFitLen = 0;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      let unifiedMinUsablePt = Number.POSITIVE_INFINITY;
      let unifiedMaxBlocksPt = 0;
      const fitsAllStages = bottleneckPp.allStages.every((st) => {
        const stVisionAct = st.stage.stageIndex === 0 ? visionStage0RuntimeBytes : 0;
        if (
          st.w.lowBytes >= requestedBytes ||
          st.w.pointBytes + act.pointBytes + stVisionAct >= requestedBytes
        )
          return false;
        const rawPt = requestedBytes - (st.w.pointBytes + act.pointBytes + stVisionAct + nonTorch.pointBytes);
        if (rawPt <= 0) return false;
        const poolPt = scaleKv(rawPt);
        const bBytes =
          st.kvState.explicitPoolBytesPerBlock ??
          Math.round(
            st.kvState.localMainKvBytesPerSlot * effectiveBlockSize +
              st.kvState.perTokenIndexerKvBytes * virtualBlockTokens,
          );
        const bPerSeq = bBytes > 0 ? admissionBlocks(st.kvState, mid, virtualBlockTokens) : 0;
        const usablePt =
          bBytes > 0
            ? Math.max(0, Math.floor((poolPt - st.kvState.totalFixedLinearStateBytes) / bBytes) - 1)
            : 0;
        if (bBytes > 0) {
          unifiedMinUsablePt = Math.min(unifiedMinUsablePt, usablePt);
          unifiedMaxBlocksPt = Math.max(unifiedMaxBlocksPt, bPerSeq);
        }
        const unpooledMin = st.kvState.linearStatePooledInBlocks
          ? 0
          : Math.max(st.kvState.totalFixedLinearStateBytes, st.kvState.perSeqFixedLinearStateBytes);
        const minSeqBytes = (bPerSeq > 0 ? (bPerSeq + 1) * bBytes : 0) + unpooledMin;
        return poolPt >= minSeqBytes && (bPerSeq === 0 || usablePt >= bPerSeq);
      });
      const fitsUnified =
        fitsAllStages && (unifiedMaxBlocksPt === 0 || unifiedMinUsablePt >= unifiedMaxBlocksPt);
      if (fitsUnified) {
        bestFitLen = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (bestFitLen >= 1) {
      maxModelLen = bestFitLen;
      bottleneckPp = evalBottleneckPp(maxModelLen);
      w = bottleneckPp.w;
      kvState = bottleneckPp.kvState;
      localLayersPerRank = bottleneckPp.stage.layers.length;
      localKvHeadsPerRank = kvState.localKvHeadsPerRank;
      decodeContextLen = Math.max(1, Math.round(input.decodeContextLen ?? Math.min(maxModelLen, 4096)));
    }
  }

  const allStageCaps = bottleneckPp.allStages.map((st) => ({
    stage: st.stage,
    w: st.w,
    kvState: st.kvState,
    cap: evaluateStageCapacity(st.w, st.kvState, st.stage.stageIndex),
  }));
  const ppStageSlices: PpStageCapacitySlice[] = allStageCaps.map((entry) => {
    const layerCount = entry.stage.layers.length;
    const layerStart = layerCount > 0 ? entry.stage.layers[0]!.index : spec.numLayers;
    const layerEnd = layerCount > 0 ? entry.stage.layers[layerCount - 1]!.index : spec.numLayers - 1;
    return {
      stageIndex: entry.stage.stageIndex,
      oomStatus: entry.cap.sOom,
      isBottleneck: entry.stage.stageIndex === bottleneckPp.stage.stageIndex,
      layerStart,
      layerEnd,
      layerCount,
      hasEmbedding: entry.stage.stageIndex === 0 && layerCount > 0,
      hasLmHead: entry.stage.stageIndex === entry.stage.stageCount - 1 && layerCount > 0,
      wLowBytes: entry.w.lowBytes,
      wPointBytes: entry.w.pointBytes,
      wHighBytes: entry.w.highBytes,
      weightAnatomy: entry.w.anatomy,
      actPointBytes: act.pointBytes + (entry.stage.stageIndex === 0 ? visionStage0RuntimeBytes : 0),
      kvPoolLowBytes: entry.cap.sKvPoolLow,
      kvPoolPointBytes: entry.cap.sKvPoolPoint,
      kvPoolHighBytes: entry.cap.sKvPoolHigh,
      fixedLinearStateBytes: entry.kvState.totalFixedLinearStateBytes,
      kvBytesPerBlock: entry.cap.sKvBytesPerBlock,
      layout: pageLayout(entry.kvState, virtualBlockTokens),
      perSeqFixedLinearStateBytes: entry.kvState.linearStatePooledInBlocks
        ? 0
        : entry.kvState.perSeqFixedLinearStateBytes,
      blocksPerMaxSeq: entry.cap.sBlocksPerMaxSeq,
    };
  });
  const primaryCap =
    allStageCaps.find((entry) => entry.stage.stageIndex === bottleneckPp.stage.stageIndex)?.cap ??
    allStageCaps[0]!.cap;

  const kvPoolLowBytes = primaryCap.sKvPoolLow;
  const kvPoolPointBytes = primaryCap.sKvPoolPoint;
  const kvPoolHighBytes = primaryCap.sKvPoolHigh;
  const kvBytesPerTokenPerRank = kvState.perTokenPagedKvBytes;
  const perSeqFixedLinearStateBytes = kvState.perSeqFixedLinearStateBytes;
  const totalFixedLinearStateBytes = kvState.totalFixedLinearStateBytes;
  const kvBytesPerBlock = primaryCap.sKvBytesPerBlock;
  const rawBlocksLow = primaryCap.sRawBlocksLow;
  const rawBlocksHigh = primaryCap.sRawBlocksHigh;
  const pagedStageCaps = allStageCaps.filter((e) => e.cap.sKvBytesPerBlock > 0);
  // Upstream kv_cache_planning.py unifies all paged PP stages onto one global min_num_blocks pool.
  const unifiedUsableLow =
    pagedStageCaps.length > 0 ? Math.min(...pagedStageCaps.map((e) => e.cap.sUsableLow)) : 0;
  const unifiedUsablePoint =
    pagedStageCaps.length > 0 ? Math.min(...pagedStageCaps.map((e) => e.cap.sUsablePoint)) : 0;
  const unifiedUsableHigh =
    pagedStageCaps.length > 0 ? Math.min(...pagedStageCaps.map((e) => e.cap.sUsableHigh)) : 0;
  const unifiedBlocksPerMaxSeq =
    pagedStageCaps.length > 0 ? Math.max(...pagedStageCaps.map((e) => e.cap.sBlocksPerMaxSeq)) : 0;

  const usableBlocksLow = pagedStageCaps.length > 0 ? unifiedUsableLow : primaryCap.sUsableLow;
  const usableBlocksPoint = pagedStageCaps.length > 0 ? unifiedUsablePoint : primaryCap.sUsablePoint;
  const usableBlocksHigh = pagedStageCaps.length > 0 ? unifiedUsableHigh : primaryCap.sUsableHigh;
  const totalKvTokenSlotsLow = unifiedUsableLow * virtualBlockTokens;
  const totalKvTokenSlotsPoint = unifiedUsablePoint * virtualBlockTokens;
  const totalKvTokenSlotsHigh = unifiedUsableHigh * virtualBlockTokens;
  const blocksPerMaxSeq = pagedStageCaps.length > 0 ? unifiedBlocksPerMaxSeq : primaryCap.sBlocksPerMaxSeq;

  // Whole-system full-length concurrency is capped by unified min_num_blocks / max stage blocksPerMaxSeq and tightest linear state
  const unifiedPagedConcLow =
    unifiedBlocksPerMaxSeq > 0 ? unifiedUsableLow / unifiedBlocksPerMaxSeq : Number.POSITIVE_INFINITY;
  const unifiedPagedConcPoint =
    unifiedBlocksPerMaxSeq > 0 ? unifiedUsablePoint / unifiedBlocksPerMaxSeq : Number.POSITIVE_INFINITY;
  const unifiedPagedConcHigh =
    unifiedBlocksPerMaxSeq > 0 ? unifiedUsableHigh / unifiedBlocksPerMaxSeq : Number.POSITIVE_INFINITY;
  const maxConcLow = Math.min(unifiedPagedConcLow, ...allStageCaps.map((e) => e.cap.sMaxConcLow));
  const maxConcPoint = Math.min(unifiedPagedConcPoint, ...allStageCaps.map((e) => e.cap.sMaxConcPoint));
  const maxConcHigh = Math.min(unifiedPagedConcHigh, ...allStageCaps.map((e) => e.cap.sMaxConcHigh));
  const concurrencyLimitingStage = allStageCaps.reduce((minEntry, cur) =>
    cur.cap.sMaxConcPoint < minEntry.cap.sMaxConcPoint ? cur : minEntry,
  );
  let oomStatus: KvOomStatus = allStageCaps.reduce<KvOomStatus>(
    (worst, cur) => (oomSeverityRank[cur.cap.sOom] > oomSeverityRank[worst] ? cur.cap.sOom : worst),
    "fits",
  );
  if (unifiedBlocksPerMaxSeq > 0) {
    if (
      unifiedUsablePoint < unifiedBlocksPerMaxSeq &&
      oomSeverityRank.insufficient_for_single_max_len_seq > oomSeverityRank[oomStatus]
    ) {
      oomStatus = "insufficient_for_single_max_len_seq";
    } else if (
      unifiedUsableLow < unifiedBlocksPerMaxSeq &&
      oomSeverityRank.tight_budget_oom_risk > oomSeverityRank[oomStatus]
    ) {
      oomStatus = "tight_budget_oom_risk";
    }
  }

  // Stage 7: Post-KV ACLGraph & 150 MiB safety redundancy paid from 1 - u headroom
  const acl = computeAclGraphRange({
    graphCapture,
    spec,
    card,
    cudagraphMode,
    cudagraphCaptureCount,
    enforceEager,
    isMoe: moe.isMoe,
  });
  if (graphCapture.source === "configured" || graphCapture.source === "automatic")
    acl.notes.push(
      `目标模型按 ${graphCapture.mixedTokens.length} 档混合、${graphCapture.decodeTokens.length} 档独立解码估算，未包含 LoRA、序列并行对齐和额外草稿图。录图档位与图显存估算分别计算。`,
    );
  const draftGather =
    version === "v0.30.0" &&
    !useV2ModelRunner &&
    card.family === "A3" &&
    dpSize > 1 &&
    enableEp &&
    ppSize === 1 &&
    pcpSize === 1 &&
    dcpSize === 1 &&
    isExplicitMtpMethod(speculativeMethod) &&
    !input.speculativeConfig?.parallel_drafting
      ? draftGatherPressure(spec, maxNumBatchedTokens, maxNumSeqs, tpSize, numSpecTokens)
      : undefined;
  if (draftGather)
    acl.notes.push(
      `运行期压力 [I]。MRv1 的空闲 DP 若按 ${maxNumBatchedTokens} 个 token 补齐，MTP 的词表聚合可能从试跑的 ${draftGather.profileRows} 行增至 ${draftGather.rows} 行。按 16 位常规 TP 聚合，单份 ${(draftGather.gatherBytes / MIB).toFixed(1)} MiB，含本地分片和重排临时副本约 ${(draftGather.reshapePeakBytes / MIB).toFixed(1)} MiB。仅供负载风险排查，未重复计入启动 KV 预算。`,
    );
  const redundancyBufferBytes = HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB * MIB;
  const stage7Low = acl.lowBytes + redundancyBufferBytes;
  const stage7Point = acl.pointBytes + redundancyBufferBytes;
  const stage7High = acl.highBytes + redundancyBufferBytes;

  const headroomStatus: HeadroomStatus =
    stage7Low > unbudgetedHeadroomBytes ? "overflow" : stage7High > unbudgetedHeadroomBytes ? "risk" : "safe";

  const v030Worker = `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/worker.py`;
  const v030Worker310p = `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/_310p/worker_310p.py`;

  const stage6Notes: string[] = [];
  if (kvState.v4) {
    const layout = kvState.v4,
      pages = v4Blocks(layout, maxModelLen);
    stage6Notes.push(
      `DeepSeek V4 · ${layout.c4} 层 CSA 4:1，${layout.c128} 层 HCA 128:1。共享池每块 ${layout.slots} 组槽，${layout.bytesPerBlock.toLocaleString()} B。按标准布局和最多 ${layout.inFlight} 个在途 token 估算，每请求长历史 ${pages.c4} + ${pages.c128} 块，滑窗 ${pages.swa} 块，压缩状态 ${pages.state4} + ${pages.state128} 块。物理分配随引擎版本和调度策略变化。`,
    );
  } else if (kvState.cedKvSourceCount !== undefined) {
    const unifiedNote =
      blocksPerMaxSeq !== primaryCap.sBlocksPerMaxSeq
        ? `；跨 PP 统一公共池按最严段准入共需 ${blocksPerMaxSeq} 块`
        : "";
    stage6Notes.push(
      `CED/YOCO 跨层共享 KV（vllm_ascend/models/deepseek_v41/cache_config.py）：本段仅 ${kvState.cedKvSourceCount} 个全局 KV 来源层产出长历史主 KV + 稀疏索引 K（前半 2:1 压缩、后半 1:1，裸主+索引约 ${kvState.cedUnpaddedBytesPerToken ?? 0} B/tok${kvState.usesA5PackedCedCache ? "，A5 FP4+BF16 打包布局" : "，BF16 主 KV + INT8 索引"}），按 4 槽与 SWA 滑窗 / 压缩环复用对齐后单块 ${kvBytesPerBlock.toLocaleString()} B（折合 ${kvBytesPerTokenPerRank} B/tok）；本段单请求需 ${primaryCap.sBlocksPerMaxSeq} 块（含长历史 ${Math.ceil(maxModelLen / virtualBlockTokens)} 块 + 压缩环与滑窗组 ${kvState.sharedPoolExtraBlocksPerSeq ?? 0} 块）${unifiedNote}。`,
    );
  } else if (kvState.qsa) {
    const q = kvState.qsa;
    const unifiedNote =
      blocksPerMaxSeq !== primaryCap.sBlocksPerMaxSeq
        ? `；跨 PP 统一公共池按最严段准入共需 ${blocksPerMaxSeq} 块`
        : "";
    stage6Notes.push(
      `QSA 与 GDN 共享缓存。每块 ${q.slots} 个槽，每槽 ${q.mainBytes} B 主缓存、${q.indexBytes} B 压缩索引和 ${q.ringBytes} B 环形缓冲，另有 ${q.pleBytes} B 独立 PLE 卷积状态。本段单请求按 ${primaryCap.sBlocksPerMaxSeq - q.extraBlocks} 块长历史和 ${q.extraBlocks} 块固定状态估算，包含 ${q.gdnGroups} 组 GDN、${q.pleGroups} 组 PLE 与原始索引环${unifiedNote}。未重复预留线性状态。`,
    );
  } else if (kvState.hybrid) {
    const g = kvState.hybrid;
    const unifiedNote =
      blocksPerMaxSeq !== primaryCap.sBlocksPerMaxSeq
        ? `；跨 PP 统一公共池按最严段准入共需 ${blocksPerMaxSeq} 块`
        : "";
    stage6Notes.push(
      `${linearName} 与全注意力共用物理块。每块 ${g.slots} 个槽，按 ${effectiveBlockSize} 个 token 对齐。本段每请求 ${g.fullGroups} 组全注意力占 ${primaryCap.sBlocksPerMaxSeq - g.extraBlocks} 块，${g.stateGroups} 组 ${linearName} 占 ${g.extraBlocks} 块${unifiedNote}。按 mamba_cache_mode=none 估算，未重复预留线性状态。`,
    );
  } else if (kvState.linearStatePooledInBlocks) {
    const unifiedNote =
      blocksPerMaxSeq !== primaryCap.sBlocksPerMaxSeq
        ? `；跨 PP 统一公共池按最严段准入共需 ${blocksPerMaxSeq} 块`
        : "";
    stage6Notes.push(
      `GLM-Next KPool 双页类统一块池（vllm_ascend/models/glm5next/cache_config.py）：逻辑净载荷 ${kvState.glmKpoolUnpaddedBytesPerToken ?? 0} B/tok，经主状态槽（MLA 潜向量与 KDA 线性状态对齐）+ 小页槽（KPool 索引与尾环对齐）物理页填充后单块 ${kvBytesPerBlock.toLocaleString()} B（折合 ${kvBytesPerTokenPerRank} B/tok）；本段单请求需 ${primaryCap.sBlocksPerMaxSeq} 块（含长历史 ${Math.ceil(maxModelLen / virtualBlockTokens)} 块 + 尾环与 KDA 状态组 ${kvState.sharedPoolExtraBlocksPerSeq ?? 0} 块）${unifiedNote}。`,
    );
  } else if (hasMla) {
    const mlaA = kvState.primaryFullAttn;
    const vDim = mlaA.vHeadDim ?? 128;
    const equivMha = 2 * mlaA.numHeads * vDim * kvElemBytes;
    const ratio =
      kvState.latentBytesPerTokenPerLayer > 0 ? equivMha / kvState.latentBytesPerTokenPerLayer : 1;
    stage6Notes.push(
      `MLA 潜向量压缩：单层每 token = ${mlaSlotFormula(mlaA, kvElemBytes)} = ${kvState.latentBytesPerTokenPerLayer} B（较等效 MHA ${equivMha.toLocaleString()} B 压缩 ${ratio.toFixed(1)}×）；` +
        `单潜向量头（num_kv_heads_effective=1）在 TP=${tpSize} 下每卡全量复制，${dcpSize > 1 ? `经 DCP=${dcpSize} 沿序列轴切分后单卡均摊 ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok` : `开启 DCP>1 方可沿序列轴切分（当前单卡 ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok）`}。`,
    );
  }
  if (spec.layers.some((l) => l.attention.reusedIndexFrom !== undefined)) {
    const shared = spec.layers.filter((l) => l.attention.reusedIndexFrom !== undefined).length;
    stage6Notes.push(
      `IndexCache 仅复用入选位置。主干 ${spec.numLayers - shared} 层独立索引，${shared} 层复用，每一层均独立存储 MLA 主 KV。MTP 层单独索引。`,
    );
  } else if (hasCsa2 && !kvState.v4 && kvState.cedKvSourceCount === undefined) {
    const dsaA = kvState.primaryFullAttn;
    const kpoolTxt = (dsaA.indexKpool ?? 1) > 1 ? `（含 KPool ${dsaA.indexKpool}:1 池化压缩）` : "";
    stage6Notes.push(
      indexerLayout && indexerLayout.basis !== "unsupported"
        ? `全模型稀疏索引器共有 ${indexerLayout.owners} 层独立保存索引，${indexerLayout.reused} 层复用。INT8 索引 ${indexerLayout.int8} 层，合计每 token ${indexerLayout.bytesPerToken} B（含缩放值）。`
        : `CSA2/DSA 稀疏索引器缓存，除主 KV/潜向量外，每个索引层每 token 额外保存 ${kvState.indexerBytesPerTokenPerLayer} B 索引器 k_cache${kpoolTxt}（index_head_dim=${dsaA.indexHeadDim ?? 128}, index_n_heads=${dsaA.indexNumHeads ?? 64}, top-k=${dsaA.sparseTopK ?? 2048}）。`,
    );
  }
  if (hasKda && !kvState.linearStatePooledInBlocks) {
    stage6Notes.push(
      `KDA 混合状态拆账：每卡 ${kvState.localLinearLayerCount} 层线性注意力单状态块 ${(kvState.singleBlockFixedLinearStateBytes / MIB).toFixed(2)} MiB × ${kvState.linearStateBlocksPerSeq} 块/seq${numSpecTokens > 0 ? `（含 1 + num_spec_tokens=${numSpecTokens} 完整状态块）` : ""} = ${(perSeqFixedLinearStateBytes / MIB).toFixed(2)} MiB/seq（按 max_num_seqs=${maxNumSeqs} 预留 ${(totalFixedLinearStateBytes / GIB).toFixed(2)} GiB，与 max_model_len 无关）；仅 ${kvState.localFullAttnLayerCount} 层全注意力消耗按 token 分页 KV = ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok。`,
    );
  }
  if (!hasMla && !hasKda && !kvState.v4) {
    stage6Notes.push(
      dcpSize > 1
        ? `每卡 2 × ${localLayersPerRank} 层 × ${localKvHeadsPerRank} 本地 KV 头 × head_dim=${kvState.primaryFullAttn.headDim} × ${kvElemBytes} B ÷ DCP(${dcpSize}) = ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/全局tok；单卡物理槽 ${(kvState.localMainKvBytesPerSlot / KIB).toFixed(1)} KiB × ${effectiveBlockSize} 槽 = ${(kvBytesPerBlock / MIB).toFixed(3)} MiB/块（跨 ${virtualBlockTokens} 全局tok）。`
        : `每卡 2 × ${localLayersPerRank} 层 × ${localKvHeadsPerRank} 本地 KV 头 × head_dim=${kvState.primaryFullAttn.headDim} × ${kvElemBytes} B = ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok；${effectiveBlockSize}-tok 块 = ${(kvBytesPerBlock / MIB).toFixed(3)} MiB。`,
    );
  }
  stage6Notes.push(
    kvBytesPerBlock > 0
      ? `可用块数区间 [${usableBlocksLow}, ${usableBlocksHigh}]（点估 ${usableBlocksPoint} 块，已扣 1 个 BlockPool null block），整机 ${maxModelLen} 上下文并发 [${maxConcLow.toFixed(2)}x, ${maxConcHigh.toFixed(2)}x]${allStageCaps.length > 1 && concurrencyLimitingStage.stage.stageIndex !== bottleneckPp.stage.stageIndex ? `（由 PP Stage ${concurrencyLimitingStage.stage.stageIndex} 封顶）` : ""}。`
      : `当前最重段无按 token 分页 KV 块，整机满长并发受全 PP 阶段取最小约束 [${maxConcLow.toFixed(2)}x, ${maxConcHigh.toFixed(2)}x]${allStageCaps.length > 1 && concurrencyLimitingStage.stage.stageIndex !== bottleneckPp.stage.stageIndex ? `（由 PP Stage ${concurrencyLimitingStage.stage.stageIndex} 分页/状态上限封顶）` : "（与上下文长度无关）"}。`,
  );
  if (card.halvesKvForWorkspace) {
    stage6Notes.push("Atlas 300I DUO (310P) 源码 worker_310p.py 将剩余预算 // 2 留作算子工作区。");
  }

  const blockBytesBreakdown = kvState.v4
    ? `按共享池分配，单请求 ${blocksPerMaxSeq} 块，预留 1 个空块`
    : dcpSize > 1
      ? `全局 ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok × ${virtualBlockTokens} 全局tok/块 = 物理 ${(kvBytesPerBlock / effectiveBlockSize / KIB).toFixed(1)} KiB/槽 × ${effectiveBlockSize} 本地槽/块，扣 1 null block`
      : `${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok × ${effectiveBlockSize} tok/块，扣 1 null block`;
  const stage6Formula =
    kvBytesPerBlock > 0
      ? `[预算 − (第3+4+5级)]${card.halvesKvForWorkspace ? " ÷ 2 (310P)" : ""}${totalFixedLinearStateBytes > 0 ? ` − 线性固定态 ${(totalFixedLinearStateBytes / GIB).toFixed(2)} GiB` : ""} ÷ ${(kvBytesPerBlock / MIB).toFixed(3)} MiB/块（${blockBytesBreakdown}）`
      : `[预算 − (第3+4+5级)] ÷ ${(perSeqFixedLinearStateBytes / MIB).toFixed(2)} MiB/seq（纯线性递推状态，0 B/tok 分页 KV）`;

  const stages: DeployPlanReport["stages"] = [
    {
      stageIndex: 1,
      id: "total_hbm",
      title: "第 1 级 · 单逻辑 NPU 总显存（init_snapshot）",
      lowBytes: totalHbmBytes,
      highBytes: totalHbmBytes,
      pointEstimateBytes: totalHbmBytes,
      formula: `${totalDeviceGiB} GiB × 1024³ B`,
      evidenceLevel: "C",
      sources: [`${v030Worker}#L460-L463`, ...card.sources],
      notes: [
        card.specNote,
        input.totalDeviceGiB !== undefined && validTotal
          ? `本方案按每个逻辑设备可见总量 ${totalDeviceGiB} GiB 试算，未改变硬件标称规格。`
          : "未指定运行时可见总量，暂按标称值估算。实际预算可能更低。",
        "运行时 torch.npu.mem_get_info() 返回扣除系统/驱动预留后的设备可见总量，并区分标称十进制 GB 与二进制 GiB。",
      ],
    },
    {
      stageIndex: 2,
      id: "budget_split",
      title: "第 2 级 · 实例预算与预算外 1−u 余量切分",
      lowBytes: requestedBytes,
      highBytes: requestedBytes,
      pointEstimateBytes: requestedBytes,
      formula: `预算 = ${totalDeviceGiB} GiB × ${gpuMemoryUtilization.toFixed(2)} = ${(requestedBytes / GIB).toFixed(2)} GiB；预算外 1−u = ${(unbudgetedHeadroomBytes / GIB).toFixed(2)} GiB`,
      evidenceLevel: "C",
      sources: [
        `${v030Worker}#L461-L473`,
        `vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/cache.py#L103-L126`,
      ],
      notes: [
        `v0.30.0 CacheConfig 默认 gpu_memory_utilization=0.92；启动前若 init_snapshot.free_memory < requested_memory 会当场抛 ValueError。`,
        `预算外 ${(unbudgetedHeadroomBytes / GIB).toFixed(2)} GiB 专门承接快照前已有占用、第 7 级 ACLGraph 录图与运行期延迟缓冲。`,
      ],
    },
    {
      stageIndex: 3,
      id: "weights_per_rank",
      title: "第 3 级 · 单卡常驻模型权重（load_model）",
      lowBytes: w.lowBytes,
      highBytes: w.highBytes,
      pointEstimateBytes: w.pointBytes,
      formula: w.formula,
      evidenceLevel: spec.id.startsWith("skeleton-") || w.nzApplied ? "I" : "D",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/model_runner_v1.py#L4372-L4478`,
        "wiki:hf-model-anatomy",
        "wiki:quantization",
      ],
      notes: w.notes,
    },
    {
      stageIndex: 4,
      id: "profile_run_torch_peak",
      title: "第 4 级 · 试跑激活与算子工作区峰值（profile_run torch_peak_increase）",
      lowBytes: act.lowBytes + (bottleneckPp.stage.stageIndex === 0 ? visionStage0RuntimeBytes : 0),
      highBytes: act.highBytes + (bottleneckPp.stage.stageIndex === 0 ? visionStage0RuntimeBytes : 0),
      pointEstimateBytes:
        act.pointBytes + (bottleneckPp.stage.stageIndex === 0 ? visionStage0RuntimeBytes : 0),
      formula:
        bottleneckPp.stage.stageIndex === 0 && visionStage0RuntimeBytes > 0 && visionEncoderLedger
          ? `${act.formula} + ViT 激活 ${(visionEncoderLedger.activationPeakBytes / MIB).toFixed(1)} MiB + EC-Cache ${(visionEncoderLedger.ecCachePoolBytes / MIB).toFixed(1)} MiB`
          : act.formula,
      evidenceLevel: "I",
      sources: [`${v030Worker}#L601-L623`, "wiki:kv-cache-memory-profiling"],
      notes:
        bottleneckPp.stage.stageIndex === 0 && visionStage0RuntimeBytes > 0 && visionEncoderLedger
          ? [
              ...act.notes,
              `已开启视觉编码器（ViT + EC-Cache）：PP0 额外计入 ViT 前向激活峰值 ${(visionEncoderLedger.activationPeakBytes / MIB).toFixed(1)} MiB 与 EC-Cache 特征槽池 ${(visionEncoderLedger.ecCachePoolBytes / MIB).toFixed(1)} MiB（${visionEncoderLedger.ecCacheBudgetTokens.toLocaleString()} 槽）。`,
            ]
          : act.notes,
    },
    {
      stageIndex: 5,
      id: "non_torch_increase",
      title: "第 5 级 · 非 Torch 增量（含已具象化 HCCL 缓冲与 CANN 上下文）",
      lowBytes: nonTorch.lowBytes,
      highBytes: nonTorch.highBytes,
      pointEstimateBytes: nonTorch.pointBytes,
      formula: nonTorch.formula,
      evidenceLevel: "I",
      sources: [...hcclEstimate.profileRunOverlap.anchors],
      notes: nonTorch.notes,
    },
    {
      stageIndex: 6,
      id: "kv_cache_pool",
      title: hasKda
        ? `第 6 级 · 可用 KV Cache 分页池 + ${linearName} 固定递推状态池`
        : "第 6 级 · 可用 KV Cache 块池与物理分页切分",
      lowBytes: kvPoolLowBytes,
      highBytes: kvPoolHighBytes,
      pointEstimateBytes: kvPoolPointBytes,
      formula: stage6Formula,
      evidenceLevel: spec.id.startsWith("skeleton-") ? "I" : "D",
      sources: [
        `${v030Worker}#L634-L666`,
        ...(card.halvesKvForWorkspace ? [`${v030Worker310p}#L140-L153`] : []),
        ...(hasMla
          ? [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/attention/mla_v1.py#L126-L154`]
          : []),
        ...(hasCsa2
          ? [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/attention/sfa_v1.py#L870-L885`]
          : []),
        ...(hasKda
          ? [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/model_executor/layers/mamba/mamba_utils.py#L298-L321`]
          : []),
        `vllm@${VERIFIED_COMMITS.vllmV030}:vllm/v1/core/kv_cache_utils.py#L2386-L2403`,
      ],
      notes: stage6Notes,
    },
    {
      stageIndex: 7,
      id: "post_kv_aclgraph_and_headroom",
      title: "第 7 级 · 切完 KV 后的 ACLGraph 录图与 150 MiB 裕度（预算外 1−u 支付）",
      lowBytes: stage7Low,
      highBytes: stage7High,
      pointEstimateBytes: stage7Point,
      formula:
        `ACLGraph [${(acl.lowBytes / GIB).toFixed(2)}, ${(acl.highBytes / GIB).toFixed(2)}] GiB + 150 MiB 裕度` +
        ` vs 预算外 1−u = ${(unbudgetedHeadroomBytes / GIB).toFixed(2)} GiB`,
      evidenceLevel: "I",
      sources: [`${v030Worker}#L879-L950`, "wiki:kv-cache-memory-profiling"],
      notes: acl.notes,
    },
  ];

  const roofline = computeRoofline({
    spec,
    card,
    weightInfo: w,
    weightPrecision,
    kvElemBytes,
    kvState,
    tpSize,
    dpSize,
    pcpSize,
    dcpSize,
    epWorldSize,
    enableEp,
    prefillTokens,
    decodeBatchSize,
    decodeContextLen,
  });

  const q1 = collectQ1Findings({
    quantPrecisionMap: input.quantPrecisionMap,
    spec,
    card,
    version,
    weightPrecision,
    ...(input.activationDtype !== undefined ? { activationDtype: input.activationDtype } : {}),
    kvCacheDtype,
    requestedBlockSize,
    effectiveBlockSize,
    userSpecifiedBlockSize,
    weightNzMode,
    tpSize,
    ppSize,
    dpSize,
    pcpSize,
    dcpSize,
    epWorldSize,
    enableEp,
    ...(input.enableEplb !== undefined ? { enableEplb: input.enableEplb } : {}),
    ...(input.dynamicEplb !== undefined ? { dynamicEplb: input.dynamicEplb } : {}),
    ...(input.numRedundantExperts !== undefined && input.numRedundantExperts > 0
      ? { numRedundantExperts: Math.trunc(input.numRedundantExperts) }
      : {}),
    engramCpuOffload,
    engramDpSharedMemoryDerived,
    tablePrecisions: input.quantPrecisionMap?.conditionalTables,
    localDp: dpLocalSize,
    useV2ModelRunner,
    userSpecifiedUseV2ModelRunner,
    gpuMemoryUtilization,
    maxModelLen,
    ...(isAutoMaxModelLen ? { isAutoMaxModelLen: true } : {}),
    maxNumBatchedTokens,
    maxNumSeqs,
    allowLongMaxModelLen,
    invalidPlanInputReason,
    cudagraphMode,
    enforceEager,
    oomStatus,
    headroomStatus,
    hasMla,
    hasCsa2,
    hasKda,
    numSpecTokens,
    ...(cleanSpeculativeConfig ? { speculativeConfig: cleanSpeculativeConfig } : {}),
    ...(input.speculativeConfig ? { rawSpeculativeConfig: input.speculativeConfig } : {}),
    ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
    ...(rawSpeculativeMethod !== undefined ? { rawSpeculativeMethod } : {}),
  });

  if (input.indexerKvDtype && indexerLayout) {
    const unavailable = indexerLayout.basis === "unsupported";
    const none = !indexerLayout.int8;
    if (unavailable || none || indexerLayout.basis === "unfiltered")
      q1.warnings.push({
        id: unavailable
          ? "calc-indexer-c8-unmodeled"
          : none
            ? "calc-indexer-c8-empty"
            : "calc-indexer-c8-assumed",
        severity: "warn",
        title: unavailable
          ? "当前架构的索引缓存 INT8 尚未建模"
          : none
            ? "量化描述中没有命中 INT8 索引缓存的层"
            : "按全部独立索引层使用 INT8 估算",
        message: unavailable
          ? "容量沿用原始索引布局。"
          : none
            ? "仅设置 indexer_kv_dtype 不会覆盖权重的逐层筛选，索引缓存仍按浮点计算。"
            : "未核实运行时逐层过滤规则，实际容量可能更小。",
        remediation: "核对量化描述中的 indexer.quant_type 和 indexer.wq_b.weight，并检查实际缓存配置。",
        sources: ["vllm_ascend/ascend_config.py · is_sparse_li_c8_layer"],
      });
  }
  if (placement.invalid)
    q1.blockers.push({
      id: "VISIBLE_DEVICES",
      severity: "error",
      title: "可见设备与节点布局不一致",
      message: `每个节点至少需要 ${Math.min(worldSize, placement.perNode)} 个可见设备，编号需在 0–${maxRanksPerNode - 1} 之间且不能重复。暂按连续放置估算。`,
      remediation: "在高级参数中调整可见设备列表，或留空按连续编号放置。",
      sources: ["ASCEND_RT_VISIBLE_DEVICES"],
    });
  const q1Verdict: "pass" | "warn" | "blocked" =
    q1.blockers.length > 0
      ? "blocked"
      : q1.warnings.length > 0 || q1.silentRewrites.length > 0
        ? "warn"
        : "pass";

  if (fitOnly)
    return {
      verdict: q1Verdict,
      blockers: q1.blockers,
      warnings: q1.warnings,
      silentRewrites: q1.silentRewrites,
      oomStatus,
      headroomStatus,
    };

  // A replacement precision names a different export. Never reuse its
  // predecessor's expert layout or table formats in the candidate search.
  const mapFor = (p: WeightPrecision) => (p === weightPrecision ? input.quantPrecisionMap : undefined);
  const baseSearchPrecision: WeightPrecision =
    card.family === "310P" && weightPrecision === "bf16" ? "fp16" : weightPrecision;
  const currentTopologyFeasible = oomStatus === "fits" && q1.blockers.length === 0;
  const minCards: MinCardsRecommendation = input.skipRecommendation
    ? {
        minCards: currentTopologyFeasible ? worldSize : null,
        recommendedTp: currentTopologyFeasible ? tpSize : null,
        recommendedPp: currentTopologyFeasible ? ppSize : null,
        recommendedDp: currentTopologyFeasible ? dpSize : null,
        recommendedPcp: currentTopologyFeasible ? pcpSize : null,
        recommendedDcp: currentTopologyFeasible ? dcpSize : null,
        recommendedEnableEp: currentTopologyFeasible ? enableEp : false,
        feasible: currentTopologyFeasible,
        unsolvable: !currentTopologyFeasible,
      }
    : recommendMinCards({
        graphCapture,
        sfaPath,
        totalHbmBytes,
        spec,
        card,
        version,
        weightPrecision: baseSearchPrecision,
        ...(input.activationDtype !== undefined ? { activationDtype: input.activationDtype } : {}),
        kvCacheDtype,
        requestedBlockSize,
        userSpecifiedBlockSize,
        weightNzMode,
        kvElemBytes,
        gpuMemoryUtilization,
        maxModelLen: Math.max(1, Math.round(rawMaxModelLen)),
        ...(isAutoMaxModelLen ? { isAutoMaxModelLen: true } : {}),
        allowLongMaxModelLen,
        invalidPlanInputReason,
        maxNumBatchedTokens,
        maxNumSeqs,
        numSpecTokens,
        ...(cleanSpeculativeConfig ? { speculativeConfig: cleanSpeculativeConfig } : {}),
        ...(input.speculativeConfig ? { rawSpeculativeConfig: input.speculativeConfig } : {}),
        ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
        ...(rawSpeculativeMethod !== undefined ? { rawSpeculativeMethod } : {}),
        quantPrecisionMap: mapFor(baseSearchPrecision),
        ...(input.draftModelSpec !== undefined ? { draftModelSpec: input.draftModelSpec } : {}),
        ...(input.draftWeightPrecision !== undefined
          ? { draftWeightPrecision: input.draftWeightPrecision }
          : {}),
        ...(input.includeVisionEncoder ? { includeVisionEncoder: true } : {}),
        ...(input.visionReferenceImageEdge !== undefined
          ? { visionReferenceImageEdge: input.visionReferenceImageEdge }
          : {}),
        ...(input.visionEcCacheBudgetTokens !== undefined
          ? { visionEcCacheBudgetTokens: input.visionEcCacheBudgetTokens }
          : {}),
        engramCpuOffload,
        useV2ModelRunner: version !== "v0.30.0" ? true : useV2ModelRunner,
        userSpecifiedUseV2ModelRunner,
        ...(input.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: input.hcclBuffsizeMiB } : {}),
        cudagraphMode,
        enforceEager,
        headroomStatus,
        hasMla,
        hasCsa2,
        hasKda,
        isMoe: moe.isMoe,
        ...(oomStatus === "fits" && q1.blockers.length === 0
          ? {
              currentFeasibleTopology: {
                tpSize,
                ppSize,
                dpSize,
                pcpSize,
                dcpSize,
                enableEp,
                worldSize,
              },
            }
          : {}),
      });

  const primaryBottleneck: "memory-bound" | "compute-bound" | "kv-bandwidth-bound" =
    roofline.decodeKvTrafficBytesPerStep > roofline.decodeWeightTrafficBytesPerStep
      ? "kv-bandwidth-bound"
      : roofline.decodeLinearRegime === "memory-bound"
        ? "memory-bound"
        : "compute-bound";

  let q4: FourQuestionsReport["q4Recommendation"];
  if (input.skipRecommendation) {
    q4 = {
      feasible: currentTopologyFeasible,
      unsolvable: !currentTopologyFeasible,
      recommendedTp: currentTopologyFeasible ? tpSize : null,
      recommendedPp: currentTopologyFeasible ? ppSize : null,
      recommendedDp: currentTopologyFeasible ? dpSize : null,
      recommendedPcp: currentTopologyFeasible ? pcpSize : null,
      recommendedDcp: currentTopologyFeasible ? dcpSize : null,
      recommendedEnableEp: currentTopologyFeasible ? enableEp : false,
      recommendedPrecision: weightPrecision,
      recommendedGpuMemoryUtilization: gpuMemoryUtilization,
      cliHint: "",
      rationale: "",
      relatedWikiIds: [],
    };
  } else {
    const recPrec = selectRecommendedPrecision({
      card,
      isMoe: moe.isMoe,
      weightPrecision,
      minCards,
    });

    const defaultRecUtil = card.family === "310P" ? 0.85 : moe.isMoe ? 0.9 : 0.92;
    const headroomForUtil = (u: number): HeadroomStatus => {
      const req = Math.floor(totalHbmBytes * u);
      const hr = totalHbmBytes - req;
      return stage7Low > hr ? "overflow" : stage7High > hr ? "risk" : "safe";
    };
    const runCandidateSearch = (prec: WeightPrecision, util: number): MinCardsRecommendation =>
      recommendMinCards({
        graphCapture,
        sfaPath,
        totalHbmBytes,
        spec,
        card,
        version,
        weightPrecision: prec,
        ...(input.activationDtype !== undefined ? { activationDtype: input.activationDtype } : {}),
        kvCacheDtype,
        requestedBlockSize,
        userSpecifiedBlockSize,
        weightNzMode,
        kvElemBytes,
        gpuMemoryUtilization: util,
        maxModelLen: Math.max(1, Math.round(rawMaxModelLen)),
        ...(isAutoMaxModelLen ? { isAutoMaxModelLen: true } : {}),
        allowLongMaxModelLen,
        invalidPlanInputReason,
        maxNumBatchedTokens,
        maxNumSeqs,
        numSpecTokens,
        ...(cleanSpeculativeConfig ? { speculativeConfig: cleanSpeculativeConfig } : {}),
        ...(input.speculativeConfig ? { rawSpeculativeConfig: input.speculativeConfig } : {}),
        ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
        ...(rawSpeculativeMethod !== undefined ? { rawSpeculativeMethod } : {}),
        quantPrecisionMap: mapFor(prec),
        ...(input.draftModelSpec !== undefined ? { draftModelSpec: input.draftModelSpec } : {}),
        ...(input.draftWeightPrecision !== undefined
          ? { draftWeightPrecision: input.draftWeightPrecision }
          : {}),
        ...(input.includeVisionEncoder ? { includeVisionEncoder: true } : {}),
        ...(input.visionReferenceImageEdge !== undefined
          ? { visionReferenceImageEdge: input.visionReferenceImageEdge }
          : {}),
        ...(input.visionEcCacheBudgetTokens !== undefined
          ? { visionEcCacheBudgetTokens: input.visionEcCacheBudgetTokens }
          : {}),
        engramCpuOffload,
        useV2ModelRunner,
        userSpecifiedUseV2ModelRunner,
        ...(input.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: input.hcclBuffsizeMiB } : {}),
        cudagraphMode,
        enforceEager,
        headroomStatus: headroomForUtil(util),
        hasMla,
        hasCsa2,
        hasKda,
        isMoe: moe.isMoe,
        ...(prec === weightPrecision &&
        Math.abs(util - gpuMemoryUtilization) < 1e-9 &&
        oomStatus === "fits" &&
        q1.blockers.length === 0
          ? {
              currentFeasibleTopology: {
                tpSize,
                ppSize,
                dpSize,
                pcpSize,
                dcpSize,
                enableEp,
                worldSize,
              },
            }
          : {}),
      });

    let q4MinCards: MinCardsRecommendation;
    if (recPrec !== baseSearchPrecision || Math.abs(gpuMemoryUtilization - defaultRecUtil) > 1e-9) {
      const candDefault =
        headroomForUtil(defaultRecUtil) !== "overflow"
          ? recPrec === baseSearchPrecision && Math.abs(gpuMemoryUtilization - defaultRecUtil) < 1e-9
            ? minCards
            : runCandidateSearch(recPrec, defaultRecUtil)
          : null;
      const candInput =
        headroomStatus !== "overflow"
          ? recPrec === baseSearchPrecision
            ? minCards
            : Math.abs(gpuMemoryUtilization - defaultRecUtil) > 1e-9
              ? runCandidateSearch(recPrec, gpuMemoryUtilization)
              : null
          : null;
      if (
        candDefault &&
        !candDefault.unsolvable &&
        candDefault.minCards !== null &&
        (!candInput ||
          candInput.unsolvable ||
          candInput.minCards === null ||
          candDefault.minCards <= candInput.minCards)
      ) {
        q4MinCards = candDefault;
      } else if (candInput && !candInput.unsolvable) {
        q4MinCards = candInput;
      } else {
        q4MinCards = candDefault ?? candInput ?? minCards;
      }
    } else {
      q4MinCards = minCards;
    }

    const canUseRecommendedUtil = (candUtil: number, candPrec: WeightPrecision): boolean => {
      if (q4MinCards.unsolvable || q4MinCards.recommendedTp === null || q4MinCards.recommendedPp === null)
        return false;
      const recTp = q4MinCards.recommendedTp;
      const recPp = q4MinCards.recommendedPp;
      const recDp = q4MinCards.recommendedDp ?? 1;
      const recPcp = q4MinCards.recommendedPcp ?? 1;
      const recDcp = q4MinCards.recommendedDcp ?? 1;
      const recEnableEp = q4MinCards.recommendedEnableEp;
      const recEpWorld = recEnableEp ? recDp * recTp * recPcp : 1;
      const recWorld = recTp * recPp * recDp * recPcp;
      const candRequested = Math.floor(totalHbmBytes * candUtil);
      const candHeadroom = totalHbmBytes - candRequested;
      const candHeadroomStatus: HeadroomStatus =
        stage7Low > candHeadroom ? "overflow" : stage7High > candHeadroom ? "risk" : "safe";
      const candUseV2 = version !== "v0.30.0" ? true : useV2ModelRunner;
      const candEngramDerived = shouldAutoDeriveEngramDpSharedMemory({
        spec,
        version,
        engramCpuOffload,
        useV2ModelRunner: candUseV2,
        dpSize: recDp,
        pcpSize: recPcp,
      });
      const candEngramShared = spec.engram?.enabled ? spec.engram.dpSharedMemory || candEngramDerived : false;
      const recEffBlockSize = resolveEffectiveBlockSizeForTopology({
        version,
        pcpSize: recPcp,
        spec,
        kvCacheDtype,
        kvElemBytes,
        requestedBlockSize,
        userSpecifiedBlockSize,
        tpSize: recTp,
        numSpecTokens,
      });
      const recMaxModelLen = isAutoMaxModelLen ? recEffBlockSize : Math.max(1, Math.round(rawMaxModelLen));
      const candQ1 = collectQ1Findings({
        quantPrecisionMap: mapFor(candPrec),
        spec,
        card,
        version,
        weightPrecision: candPrec,
        ...(input.activationDtype !== undefined ? { activationDtype: input.activationDtype } : {}),
        kvCacheDtype,
        requestedBlockSize,
        effectiveBlockSize: recEffBlockSize,
        userSpecifiedBlockSize,
        weightNzMode,
        tpSize: recTp,
        ppSize: recPp,
        dpSize: recDp,
        pcpSize: recPcp,
        dcpSize: recDcp,
        epWorldSize: recEpWorld,
        enableEp: recEnableEp,
        engramCpuOffload,
        engramDpSharedMemoryDerived: candEngramDerived,
        tablePrecisions: mapFor(candPrec)?.conditionalTables,
        useV2ModelRunner: candUseV2,
        userSpecifiedUseV2ModelRunner,
        gpuMemoryUtilization: candUtil,
        ...(isAutoMaxModelLen ? { isAutoMaxModelLen: true } : { maxModelLen: recMaxModelLen }),
        maxNumBatchedTokens,
        maxNumSeqs,
        allowLongMaxModelLen,
        invalidPlanInputReason,
        cudagraphMode,
        enforceEager,
        oomStatus: "fits",
        headroomStatus: candHeadroomStatus,
        hasMla,
        hasCsa2,
        hasKda,
        numSpecTokens,
        ...(cleanSpeculativeConfig ? { speculativeConfig: cleanSpeculativeConfig } : {}),
        ...(input.speculativeConfig ? { rawSpeculativeConfig: input.speculativeConfig } : {}),
        ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
        ...(rawSpeculativeMethod !== undefined ? { rawSpeculativeMethod } : {}),
      });
      if (candQ1.blockers.length > 0) return false;
      const recStages = selectBottleneckPpStage({
        sfaPath,
        spec,
        card,
        version,
        weightPrecision: candPrec,
        weightNzMode,
        tpSize: recTp,
        ppSize: recPp,
        dpSize: recDp,
        pcpSize: recPcp,
        dcpSize: recDcp,
        epWorldSize: recEpWorld,
        enableEp: recEnableEp,
        engramCpuOffload,
        engramDpSharedMemory: candEngramShared,
        useV2ModelRunner: candUseV2,
        kvElemBytes,
        effectiveBlockSize: recEffBlockSize,
        maxModelLen: recMaxModelLen,
        maxNumSeqs,
        maxNumBatchedTokens,
        numSpecTokens,
        ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
        ...(cleanSpeculativeConfig !== undefined ? { speculativeConfig: cleanSpeculativeConfig } : {}),
        quantPrecisionMap: mapFor(candPrec),
        ...(input.draftModelSpec !== undefined ? { draftModelSpec: input.draftModelSpec } : {}),
        ...(input.draftWeightPrecision !== undefined
          ? { draftWeightPrecision: input.draftWeightPrecision }
          : {}),
        ...(input.includeVisionEncoder ? { includeVisionEncoder: true } : {}),
        ...(input.visionReferenceImageEdge !== undefined
          ? { visionReferenceImageEdge: input.visionReferenceImageEdge }
          : {}),
        ...(input.visionEcCacheBudgetTokens !== undefined
          ? { visionEcCacheBudgetTokens: input.visionEcCacheBudgetTokens }
          : {}),
      });
      const recAct = computeProfileRunTorchPeak({
        graphCapture,
        numSpecTokens,
        speculativeMethod,
        dcpSize: recDcp,
        quantPrecisionMap: mapFor(candPrec),
        spec,
        card,
        version,
        weightPrecision: candPrec,
        tpSize: recTp,
        ppSize: recPp,
        dpSize: recDp,
        pcpSize: recPcp,
        enableEp: recEnableEp,
        maxNumBatchedTokens,
        maxNumSeqs,
      });
      const recHccl = estimateHcclDomainMemory(
        {
          hardwareFamily: card.family,
          tpSize: recTp,
          ppSize: recPp,
          dpSize: recDp,
          pcpSize: recPcp,
          dcpSize: recDcp,
          isMoe: moe.isMoe,
          enableExpertParallel: recEnableEp,
          ...(spec.engram?.enabled
            ? {
                engramEnabled: true,
                engramDpSharedMemory: candEngramShared,
                etpSize: recStages.w.engramEtpSize,
              }
            : {}),
        },
        version,
      );
      const recNonTorch = computeNonTorchIncrease({
        paths: recAct.paths,
        card,
        hccl: recHccl,
        isMoe: moe.isMoe,
        enableEp: recEnableEp,
        worldSize: recWorld,
        ...(input.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: input.hcclBuffsizeMiB } : {}),
      });
      const recVirtTokens = recEffBlockSize * recDcp;
      const recVisionStage0Runtime =
        input.includeVisionEncoder && !input.kvConsumer && hasStructuredVisionEncoder(spec)
          ? (() => {
              const vl = computeVisionEncoderLedger(spec.visionSpec, {
                includeInBudget: true,
                skippedForDecodePool: false,
                tpSize: recTp,
                ppStageIndex: 0,
                floatElemBytes: 2,
                ...(input.visionReferenceImageEdge !== undefined
                  ? { referenceImageEdge: input.visionReferenceImageEdge }
                  : {}),
                ...(input.visionEcCacheBudgetTokens !== undefined
                  ? { ecCacheBudgetTokens: input.visionEcCacheBudgetTokens }
                  : {}),
              });
              return vl.activationPeakBytes + vl.ecCachePoolBytes;
            })()
          : 0;
      return recStages.allStages.every(({ stage: st, w: sw, kvState: sk }) => {
        const stVisionAct = st.stageIndex === 0 ? recVisionStage0Runtime : 0;
        if (sw.lowBytes >= candRequested || sw.pointBytes + recAct.pointBytes + stVisionAct >= candRequested)
          return false;
        const rawLow =
          candRequested - (sw.highBytes + recAct.highBytes + stVisionAct + recNonTorch.highBytes);
        const rawPt =
          candRequested - (sw.pointBytes + recAct.pointBytes + stVisionAct + recNonTorch.pointBytes);
        if (rawLow <= 0 || rawPt <= 0) return false;
        const poolLow = scaleKv(rawLow);
        const poolPt = scaleKv(rawPt);
        const bBytes =
          sk.explicitPoolBytesPerBlock ??
          Math.round(
            sk.localMainKvBytesPerSlot * recEffBlockSize + sk.perTokenIndexerKvBytes * recVirtTokens,
          );
        const bMax = bBytes > 0 ? admissionBlocks(sk, recMaxModelLen, recVirtTokens) : 0;
        const skUnpooledLinMin = sk.linearStatePooledInBlocks
          ? 0
          : Math.max(sk.totalFixedLinearStateBytes, sk.perSeqFixedLinearStateBytes);
        const minOne = (bMax > 0 ? (bMax + 1) * bBytes : 0) + skUnpooledLinMin;
        if (poolLow < minOne || poolPt < minOne) return false;
        if (bMax > 0) {
          return Math.max(0, Math.floor((poolLow - sk.totalFixedLinearStateBytes) / bBytes) - 1) >= bMax;
        }
        return true;
      });
    };

    q4 = buildRecommendation({
      indexerKvDtype: input.indexerKvDtype,
      ...captureSettings(input),
      spec,
      cliModelName: safeCliModelName,
      card,
      isMoe: moe.isMoe,
      hasMla,
      hasCsa2,
      hasKda,
      hasEngram,
      minCards: q4MinCards,
      enableMlapo: input.enableMlapo,
      recPrec,
      weightPrecision,
      kvCacheDtype,
      weightNzMode,
      useV2ModelRunner: version !== "v0.30.0" ? true : useV2ModelRunner,
      userSpecifiedUseV2ModelRunner: version !== "v0.30.0" ? false : userSpecifiedUseV2ModelRunner,
      requestedBlockSize,
      userSpecifiedBlockSize,
      maxModelLen,
      ...(autoMaxModelLen !== undefined ? { autoMaxModelLen } : {}),
      allowLongMaxModelLen,
      effectiveMaxPosBound,
      ...(input.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: input.hcclBuffsizeMiB } : {}),
      userSpecifiedMaxModelLen: input.maxModelLen !== undefined || autoMaxModelLen !== undefined,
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
    });
  }

  // Build structured Wave 4 architecture summary for UI banner & tests
  const mlaSummary = hasMla
    ? (() => {
        const a = kvState.primaryFullAttn;
        const kvLora = a.kvLoraRank ?? 512;
        const qkRope = a.qkRopeHeadDim ?? 64;
        const vDim = a.vHeadDim ?? 128;
        const equivMha = 2 * a.numHeads * vDim * kvElemBytes;
        const latentBytes = kvState.latentBytesPerTokenPerLayer;
        return {
          kvLoraRank: kvLora,
          qkRopeHeadDim: qkRope,
          qLoraRank: a.qLoraRank ?? null,
          qkNopeHeadDim: a.qkNopeHeadDim ?? 128,
          vHeadDim: vDim,
          latentBytesPerTokenPerLayer: latentBytes,
          equivalentMhaBytesPerTokenPerLayer: equivMha,
          compressionRatio: latentBytes > 0 ? equivMha / latentBytes : 1,
          replicatedAcrossTp: tpSize > 1,
          dcpSize,
        };
      })()
    : undefined;

  const csa2Summary = hasCsa2
    ? (() => {
        const a = kvState.primaryFullAttn;
        const topk = a.sparseTopK ?? 2048;
        const denseMain = decodeBatchSize * decodeContextLen * kvState.perTokenMainKvBytes;
        const savingsRatio =
          roofline.decodeKvTrafficBytesPerStep > 0 ? denseMain / roofline.decodeKvTrafficBytesPerStep : 1;
        return {
          indexTopk: topk,
          indexHeadDim: a.indexHeadDim ?? 128,
          indexNumHeads: a.indexNumHeads ?? 64,
          indexerKvElemBytes: a.indexerKvElemBytes ?? (a.indexerQuantEnabled ? 1 : 2),
          indexerBytesPerTokenPerLayer: kvState.indexerBytesPerTokenPerLayer,
          effectiveDecodeContextLen: roofline.effectiveDecodeContextLen,
          decodeBandwidthSavingsRatio: savingsRatio,
        };
      })()
    : undefined;

  const kdaSummary = hasKda
    ? {
        linearLayerCount: spec.layers.filter((l) => l.attention.kind === "linear_kda").length,
        fullAttnLayerCount: spec.layers.filter((l) => l.attention.kind !== "linear_kda").length,
        localLinearLayerCount: kvState.localLinearLayerCount,
        localFullAttnLayerCount: kvState.localFullAttnLayerCount,
        recurrentStateBytesPerLayerPerSeq: kvState.recurrentStateBytesPerLayerPerSeq,
        convStateBytesPerLayerPerSeq: kvState.convStateBytesPerLayerPerSeq,
        perSeqFixedLinearStateBytes,
        totalFixedLinearStateBytes,
        perTokenPagedKvBytes: kvBytesPerTokenPerRank,
      }
    : undefined;

  const engramSummary = spec.engram?.enabled
    ? {
        vocabSize: spec.engram.vocabSize,
        hiddenSize: spec.engram.hiddenSize,
        layerCount: spec.engram.layerIds.length,
        cpuOffload: engramCpuOffload,
        dpSharedMemory: w.engramActuallyShared,
        etpSize: w.engramEtpSize,
        npuWeightBytesPerRank: w.engramNpuWeightBytesPerRank,
        hostDramBytesPerNode: w.engramHostDramBytesPerNode,
      }
    : undefined;

  const wave4Arch: Wave4ArchitectureSummary = {
    activeFeatures: activeWave4Features,
    hasMla,
    hasCsa2,
    hasKda,
    hasEngram,
    ...(mlaSummary ? { mla: mlaSummary } : {}),
    ...(csa2Summary ? { csa2: csa2Summary } : {}),
    ...(kdaSummary ? { kda: kdaSummary } : {}),
    ...(engramSummary ? { engram: engramSummary } : {}),
  };

  const minPhysicalCardsRecommended =
    minCards.minCards !== null ? Math.ceil(minCards.minCards / card.diesPerPhysicalCard) : null;
  const q2Summary =
    oomStatus === "fits"
      ? hasKda
        ? `单卡可用池 [${(kvPoolLowBytes / GIB).toFixed(2)}, ${(kvPoolHighBytes / GIB).toFixed(2)}] GiB，${linearName} 固定状态 ${(perSeqFixedLinearStateBytes / MIB).toFixed(2)} MiB/seq（预留 ${(totalFixedLinearStateBytes / GIB).toFixed(2)} GiB）+ 全注意分页 KV ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok，约 [${usableBlocksLow}, ${usableBlocksHigh}] 可用块，${maxModelLen} 上下文并发 [${maxConcLow.toFixed(1)}x, ${maxConcHigh.toFixed(1)}x]。`
        : `单卡可用 KV 池 [${(kvPoolLowBytes / GIB).toFixed(2)}, ${(kvPoolHighBytes / GIB).toFixed(2)}] GiB（点估 ${(kvPoolPointBytes / GIB).toFixed(2)} GiB），约 [${usableBlocksLow}, ${usableBlocksHigh}] 可用块，${maxModelLen} 上下文并发 [${maxConcLow.toFixed(1)}x, ${maxConcHigh.toFixed(1)}x]。`
      : minCards.unsolvable || minCards.minCards === null
        ? `当前拓扑（${worldSize} 逻辑卡）容量状态：${oomStatus}；在 ${card.shortName} 上即使扩展至 64 逻辑设备仍无解（请降低 max_num_seqs / max_model_len 或改换卡型/量化）。`
        : `当前拓扑（${worldSize} 逻辑卡）容量状态：${oomStatus}；建议至少 ${minCards.minCards} 逻辑设备（${minPhysicalCardsRecommended} 物理卡）。`;

  const fourQuestions: FourQuestionsReport = {
    q1Fit: {
      verdict: q1Verdict,
      blockers: q1.blockers,
      silentRewrites: q1.silentRewrites,
      warnings: q1.warnings,
      summary:
        q1Verdict === "blocked"
          ? `存在 ${q1.blockers.length} 项硬阻塞问题（${q1.blockers[0]?.title}），当前配置无法直接启动。`
          : q1Verdict === "warn"
            ? `架构与精度可运行，但存在 ${q1.silentRewrites.length} 项静默改写与 ${q1.warnings.length} 项风险提示。`
            : `${spec.name} 与 ${card.shortName}（${w.effectiveWeightPrecision} / KV ${kvCacheDtype}）兼容通过，无阻塞项。`,
    },
    q2Capacity: {
      feasible: minCards.feasible,
      unsolvable: minCards.unsolvable,
      minCardsRecommended: minCards.minCards,
      minPhysicalCardsRecommended,
      currentTotalCards: worldSize,
      currentPhysicalCards: placement.cards,
      oomStatus,
      kvPoolLowBytes,
      kvPoolPointBytes,
      kvPoolHighBytes,
      kvBytesPerTokenPerRank,
      perTokenPagedKvBytes: kvBytesPerTokenPerRank,
      perSeqFixedLinearStateBytes,
      totalFixedLinearStateBytes,
      ...(kvState.linearStatePooledInBlocks ? { linearStatePooledInBlocks: true } : {}),
      kvBytesPerBlock,
      effectiveBlockSize,
      rawBlocksRange: [rawBlocksLow, rawBlocksHigh],
      usableBlocksRange: [usableBlocksLow, usableBlocksHigh],
      usableBlocksPoint,
      totalKvTokenSlotsRange: [totalKvTokenSlotsLow, totalKvTokenSlotsHigh],
      totalKvTokenSlotsPoint,
      blocksPerMaxSeq,
      maxConcurrencyRange: [maxConcLow, maxConcHigh],
      maxConcurrencyPoint: maxConcPoint,
      ppStageSlices,
      summary: q2Summary,
    },
    q3Roofline: (() => {
      const hasSplitStageRidge =
        Math.abs(roofline.prefillRidgePointFlopsPerByte - roofline.ridgePointFlopsPerByte) > 1e-6;
      const usePrefillCeiling =
        hasSplitStageRidge &&
        primaryBottleneck !== "kv-bandwidth-bound" &&
        roofline.prefillAchievedTflops > roofline.decodeLinearAchievedTflops;
      const effectivePeakComputeTflops = usePrefillCeiling
        ? roofline.prefillPeakComputeTflops
        : roofline.decodePeakComputeTflops;
      const effectiveRidgePointFlopsPerByte = usePrefillCeiling
        ? roofline.prefillRidgePointFlopsPerByte
        : roofline.decodeRidgePointFlopsPerByte;
      const ridgePrefix = hasSplitStageRidge
        ? `Prefill 硬件脊点 ${roofline.prefillRidgePointFlopsPerByte.toFixed(1)} FLOP/B（峰值 ${roofline.prefillPeakComputeTflops.toFixed(0)} TFLOPS），Decode 硬件脊点 ${roofline.decodeRidgePointFlopsPerByte.toFixed(1)} FLOP/B（峰值 ${roofline.decodePeakComputeTflops.toFixed(0)} TFLOPS）；`
        : `硬件脊点 ${effectiveRidgePointFlopsPerByte.toFixed(1)} FLOP/B；`;
      return {
        primaryBottleneck,
        effectivePeakComputeTflops,
        effectiveRidgePointFlopsPerByte,
        roofline,
        summary:
          ridgePrefix +
          `Prefill(${prefillTokens}) 强度 ${roofline.prefillIntensityFlopsPerByte.toFixed(1)} FLOP/B（实得 ${roofline.prefillAchievedTflops.toFixed(1)} TFLOPS，${roofline.prefillRegime}），` +
          `Decode(B=${decodeBatchSize}, M_eff=${roofline.decodeLinearMEff.toFixed(2)}) 线性层 ${roofline.decodeLinearIntensityFlopsPerByte.toFixed(1)} FLOP/B、${roofline.attentionModeLabel} ${roofline.decodeKvAttnIntensityFlopsPerByte.toFixed(1)} FLOP/B。`,
      };
    })(),
    q4Recommendation: q4,
  };

  // Build structured weight boundary honesty metadata (0 notices on normal built-in presets)
  const usesBundledDspark = Boolean(
    isExplicitDsparkMethod(speculativeMethod) && spec.bundledDspark && spec.bundledDspark.numLayers > 0,
  );
  const draftModelPath =
    typeof cleanSpeculativeConfig?.model === "string" && cleanSpeculativeConfig.model.trim().length > 0
      ? cleanSpeculativeConfig.model.trim()
      : undefined;
  const standaloneDraftOmitted: BoundaryNoticeStandaloneDraftOmitted | undefined =
    numSpecTokens > 0 &&
    isStandaloneDraftMethod(speculativeMethod) &&
    !usesBundledDspark &&
    !input.draftModelSpec
      ? {
          method: rawSpeculativeMethod ?? speculativeMethod ?? "draft_model",
          ...(draftModelPath ? { draftModelPath } : {}),
          numSpecTokens,
        }
      : undefined;
  const isQuantPrecisionSelected = weightPrecision !== "bf16" && weightPrecision !== "fp16";
  const hasMappedQuantDesc = Boolean(
    input.quantPrecisionMap && input.quantPrecisionMap.mappedModuleCount > 0,
  );
  const uniformQuantAssumed: BoundaryNoticeUniformQuantAssumed | undefined =
    isCustomConfigJson && isQuantPrecisionSelected && !hasMappedQuantDesc
      ? {
          weightPrecision,
          isCustomConfigJson: true,
        }
      : undefined;
  const isMultimodalUnwrapped = Boolean(
    spec.isMultimodalTextOnly || spec.visionConfigOmitted || spec.source.note?.includes("text_config"),
  );
  const multimodalTextOnly: BoundaryNoticeMultimodalTextOnly | undefined =
    isMultimodalUnwrapped && !visionEncoderLedger?.includedInBudget
      ? {
          visionConfigOmitted: Boolean(spec.visionConfigOmitted),
          ...(spec.source.note ? { sourceNote: spec.source.note } : {}),
        }
      : undefined;
  const unrecognizedFields: BoundaryNoticeUnrecognizedFields | undefined =
    spec.unrecognized.length > 0
      ? {
          fields: spec.unrecognized,
          count: spec.unrecognized.length,
        }
      : undefined;
  const weightBoundaryMetadata: WeightBoundaryMetadata = {
    ...(standaloneDraftOmitted ? { standaloneDraftOmitted } : {}),
    ...(uniformQuantAssumed ? { uniformQuantAssumed } : {}),
    ...(multimodalTextOnly ? { multimodalTextOnly } : {}),
    ...(unrecognizedFields ? { unrecognizedFields } : {}),
    hasAnyNotice: Boolean(
      standaloneDraftOmitted || uniformQuantAssumed || multimodalTextOnly || unrecognizedFields,
    ),
  };

  return {
    version,
    spec,
    card,
    isMoe: moe.isMoe,
    wave4Arch,
    graphCapture,
    ...(draftGather ? { draftGather } : {}),
    placement,
    ...(input.quantPrecisionMap ? { quantPrecisionMap: input.quantPrecisionMap } : {}),
    ...(indexerLayout ? { indexerLayout } : {}),
    inputSummary: {
      ...(input.indexerKvDtype ? { indexerKvDtype: input.indexerKvDtype } : {}),
      ...(safeCliModelName ? { cliModelName: safeCliModelName } : {}),
      weightPrecision,
      ...(input.activationDtype !== undefined ? { activationDtype: input.activationDtype } : {}),
      effectiveWeightPrecision: w.effectiveWeightPrecision,
      kvCacheDtype,
      requestedBlockSize,
      effectiveBlockSize,
      userSpecifiedBlockSize,
      requestedEnableEp: Boolean(input.enableEp),
      ...(input.enableMlapo !== undefined ? { enableMlapo: input.enableMlapo } : {}),
      weightNzMode,
      tpSize,
      ppSize,
      dpSize,
      ...(dpLocalSize !== undefined ? { dpLocalSize } : {}),
      pcpSize,
      dcpSize,
      enableEp,
      ...(input.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
      ...(input.enableEplb ? { enableEplb: true } : {}),
      ...(input.numRedundantExperts !== undefined && input.numRedundantExperts > 0
        ? { numRedundantExperts: Math.trunc(input.numRedundantExperts) }
        : {}),
      epWorldSize,
      localKvHeadsPerRank,
      localLayersPerRank,
      numSpecTokens,
      ...(cleanSpeculativeConfig ? { speculativeConfig: cleanSpeculativeConfig } : {}),
      gpuMemoryUtilization,
      ...(validTotal && input.totalDeviceGiB !== undefined ? { totalDeviceGiB } : {}),
      maxModelLen,
      ...(autoMaxModelLen !== undefined ? { autoMaxModelLen } : {}),
      ...(allowLongMaxModelLen ? { allowLongMaxModelLen: true } : {}),
      ...(input.hcclBuffsizeMiB !== undefined && input.hcclBuffsizeMiB > 0
        ? { hcclBuffsizeMiB: Math.round(input.hcclBuffsizeMiB) }
        : {}),
      maxNumBatchedTokens,
      maxNumSeqs,
      cudagraphMode,
      ...captureSettings(input),
      cudagraphCaptureCount: graphCapture.count,
      mc2TokensCapacity: act.mc2TokensCapacity,
      enforceEager,
      useV2ModelRunner,
      userSpecifiedUseV2ModelRunner,
      ...(input.includeVisionEncoder ? { includeVisionEncoder: true } : {}),
    },
    visionEncoderAvailable,
    ...(visionEncoderLedger ? { visionEncoderLedger } : {}),
    totalHbmBytes,
    requestedBytes,
    unbudgetedHeadroomBytes,
    stages,
    hcclEstimate,
    workspaceHcclOverlap: {
      ...hcclEstimate.profileRunOverlap,
      explanation:
        `HCCL 通信域（Python 逐组配置字段和 ${hcclEstimate.totalConfiguredMiB.toLocaleString()} MiB / 条件复用下界 ${hcclEstimate.conditionalReuseLowerBoundMiB} MiB）的实际设备驻留及共享算子工作区均重叠落在 profile_run() 的 non_torch_increase / non_kv_cache_memory 内，` +
        `Mode B 日志对账绝不可二次扣减 HCCL；worker.py 仅在建议值中额外留出 ${HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB} MiB 安全裕度。`,
      redundancyBufferBytes,
    },
    headroomStatus,
    aclGraphRangeBytes: [acl.lowBytes, acl.highBytes],
    aclGraphPointBytes: acl.pointBytes,
    redundancyBufferBytes,
    roofline,
    weightAnatomy: w.anatomy,
    weightBoundaryMetadata,
    fourQuestions,
  };
}

const FAST_DEPLOY_PLAN_CACHE_LIMIT = 128;
const fastDeployPlanCache = new Map<string, DeployPlanReport>();
const fastDeployPlanObjectIds = new WeakMap<object, number>();
let nextFastDeployPlanObjectId = 1;

function isParsedModelSpecObject(value: unknown): value is ModelSpec {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as Partial<ModelSpec>).layers) &&
    typeof (value as Partial<ModelSpec>).numLayers === "number" &&
    typeof (value as Partial<ModelSpec>).hidden === "number"
  );
}

function encodeFastCacheValue(value: unknown): string {
  if (value === undefined) return "u";
  if (value === null) return "n";
  const t = typeof value;
  if (t === "string") return `s:${JSON.stringify(value)}`;
  if (t === "number") return `d:${Object.is(value, -0) ? "-0" : String(value)}`;
  if (t === "boolean") return value ? "b:1" : "b:0";
  if (Array.isArray(value)) {
    return `[${value.map((item) => encodeFastCacheValue(item)).join(",")}]`;
  }
  if (t === "object") {
    const obj = value as object;
    let id = fastDeployPlanObjectIds.get(obj);
    if (id === undefined) {
      id = nextFastDeployPlanObjectId++;
      fastDeployPlanObjectIds.set(obj, id);
    }
    return `o:${id}`;
  }
  return `x:${String(value)}`;
}

function buildFastDeployPlanCacheKey(input: DeployPlanInput): string | null {
  // Raw mutable JSON config objects bypass cache (still run fast skipRecommendation path).
  if (typeof input.model !== "string" && !isParsedModelSpecObject(input.model)) {
    return null;
  }
  const rec = input as unknown as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  const parts: string[] = [];
  for (const key of keys) {
    if (key === "skipRecommendation") continue;
    const val = rec[key];
    if (val === undefined) continue;
    parts.push(`${key}=${encodeFastCacheValue(val)}`);
  }
  return parts.join("|");
}

/**
 * 实时交互快路径（LabSpecimen / FormulaRuler 专用）：
 * 强制 `skipRecommendation: true` 跳过 1..64 卡 Q4 组合穷举，并辅以 128 槽有界 LRU 缓存。
 * Stages 1–7、Q1 体检、Q2 当前拓扑容量与 Q3 Roofline 与完整版 `evaluateDeployPlan` 1:1 全等。
 */
export function evaluateDeployPlanFast(input: DeployPlanInput): DeployPlanReport {
  const cacheKey = buildFastDeployPlanCacheKey(input);
  if (cacheKey !== null) {
    const cached = fastDeployPlanCache.get(cacheKey);
    if (cached !== undefined) {
      fastDeployPlanCache.delete(cacheKey);
      fastDeployPlanCache.set(cacheKey, cached);
      return cached;
    }
  }
  const report = evaluateDeployPlan({ ...input, skipRecommendation: true });
  if (cacheKey !== null) {
    if (fastDeployPlanCache.size >= FAST_DEPLOY_PLAN_CACHE_LIMIT) {
      const oldestKey = fastDeployPlanCache.keys().next().value;
      if (oldestKey !== undefined) fastDeployPlanCache.delete(oldestKey);
    }
    fastDeployPlanCache.set(cacheKey, report);
  }
  return report;
}

export function clearEvaluateDeployPlanFastCache(): void {
  fastDeployPlanCache.clear();
}

export function getEvaluateDeployPlanFastCacheSize(): number {
  return fastDeployPlanCache.size;
}
