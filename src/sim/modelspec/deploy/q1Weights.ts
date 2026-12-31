import { parseSpeculativePydanticInt } from "../../doctor/cliParser";
import type { RuleVersion } from "../../rules/types";
import { analyzeParams } from "../analyze";
import { conditionalMemory } from "../conditionalMemory";
import { groupedHeadCount } from "../deepseekV41";
import { dsparkHeads, getCatalogDraftLabel, mtpWeights } from "../draftWeights";
import { routedFractions } from "../expertLayout";
import { linearShards } from "../hybridCache";
import { outputNormCount } from "../layerTensors";
import type { KvCacheDtype } from "../precisions";
import {
  getWeightPrecisionSpec,
  isNativeFloat,
  MICROBLOCK_GROUP_SIZE,
  MXFP8_BYTES_PER_ELEM,
  matchNativeFloatToken,
  type NativeFloat,
} from "../precisions";
import { rankProjections } from "../rankProjections";
import { retainedSfaProjections } from "../sfaProjection";
import type { LayerSpec, ModelSpec, QuantModuleRole, QuantPrecisionMap, QuantPrecisionToken } from "../types";
import {
  type ContiguousPpStage,
  getContiguousPpStages,
  getMoeInfo,
  isExplicitDsparkMethod,
  isExplicitMtpMethod,
  isStandaloneDraftMethod,
  STANDALONE_DRAFT_METHODS,
} from "./presetsGate";
import { admissionBlocks, computePerRankKvAndState, type PerRankKvAndStateResult } from "./q2Capacity";
import {
  type AscendCalcCardSpec,
  type CalcEvidenceLevel,
  GIB,
  MIB,
  type MixedPrecisionRecalcDetail,
  type SpecDraftWeightDetail,
  type SpecDraftWeightMode,
  type WeightAnatomyBreakdown,
  type WeightPrecision,
} from "./types";
import { computeVisionEncoderLedger } from "./visionEncoder";

export { isExplicitDsparkMethod, isExplicitMtpMethod, isStandaloneDraftMethod, STANDALONE_DRAFT_METHODS };

export interface WeightBreakdownResult {
  lowBytes: number;
  pointBytes: number;
  highBytes: number;
  residentScaleBytes: number;
  activeScaleBytes: number;
  activeWeightBytesPerRank: number;
  /** Target-only reads on this PP stage. Kept separate from physical residency
   * and from the structural active-weight counter used by other reports. */
  decodeWeights: {
    embedding: ModuleQuantProfile | null;
    localVocabRows: number;
    outputBytes: number;
    layers: { index: number; alwaysBytes: number; routedBytes: number }[];
  };
  effectiveWeightPrecision: string;
  effectiveLinearElemBytes: number;
  /** Native-float tier that runs the plan's GEMMs on A5 when it comes from a
   * per-tensor quantPrecisionMap rather than the top-level weight precision. */
  gemmNativeFloat?: NativeFloat;
  nzApplied: boolean;
  engramNpuWeightBytesPerRank: number;
  engramHostDramBytesPerNode: number;
  engramEtpSize: number;
  engramActuallyShared: boolean;
  anatomy: WeightAnatomyBreakdown;
  formula: string;
  notes: string[];
}

export function mapSpecConfigQuantToWeightPrecision(raw: unknown): WeightPrecision | undefined {
  if (typeof raw !== "string") return undefined;
  const norm = raw.trim().toLowerCase();
  if (!norm || norm === "none" || norm === "null") return undefined;
  if (norm === "bf16" || norm === "bfloat16") return "bf16";
  if (norm === "fp16" || norm === "float16") return "fp16";
  if (isNativeFloat(norm)) return norm;
  if (norm.includes("w4a8")) return "w4a8";
  if (norm.includes("w8a8sc")) return "w8a8sc_310p";
  if (norm.includes("w8a8_dynamic") || norm.includes("w8a8s")) return "w8a8_dynamic";
  if (norm.includes("w8a8") || norm.includes("ascend")) return "w8a8_dynamic";
  if (norm.includes("fp8") || norm.includes("mxfp8")) return "fp8_block";
  return undefined;
}

export function resolveDraftTpSize(
  tpSize: number,
  draftSpec: ModelSpec,
  speculativeConfig?: Readonly<Record<string, unknown>>,
): number {
  const raw = speculativeConfig?.draft_tensor_parallel_size;
  const parsed = raw !== undefined ? parseSpeculativePydanticInt(raw) : undefined;
  const baseTp = parsed !== undefined && parsed >= 1 ? Math.min(tpSize, parsed) : tpSize;
  const firstAttn = draftSpec.layers[0]?.attention;
  if (!firstAttn || baseTp <= 1) return Math.max(1, baseTp);
  const isMlaOrKda =
    firstAttn.kind === "mla" ||
    firstAttn.kind === "linear_kda" ||
    (firstAttn.kind === "dsa" && firstAttn.kvLoraRank !== undefined);
  for (let d = baseTp; d >= 1; d -= 1) {
    if (firstAttn.numHeads % d !== 0) continue;
    if (!isMlaOrKda) {
      const kvOk =
        firstAttn.numKvHeads >= d ? firstAttn.numKvHeads % d === 0 : d % firstAttn.numKvHeads === 0;
      if (!kvOk) continue;
    }
    return d;
  }
  return 1;
}

export interface ModuleQuantProfile {
  kind: "float" | "int8" | "w4" | NativeFloat | "fp8_block";
  /** 写入总权重字节的单价（MXFP8 为 33/32，含 E8M0 块缩放） */
  elemBytes: number;
  /** 写入 WeightAnatomyBreakdown 纯权重桶的单价（MXFP8 为 1，MXFP4 为 0.5） */
  anatomyWeightElemBytes: number;
  /** MXFP8 / MXFP4 E8M0 块缩放每元素额外字节（1/32，其余为 0） */
  mxScaleElemBytes: number;
  /** 是否属于量化权重（决定 weightNzMode=1 下是否应用 FRACTAL_NZ） */
  isQuantized: boolean;
  /** W4A8 按通道时为 0。 */
  groupSize: number;
}

function nativeProfile(kind: NativeFloat): ModuleQuantProfile {
  const { bytesPerParam, weightBits } = getWeightPrecisionSpec(kind);
  return {
    kind,
    elemBytes: bytesPerParam,
    anatomyWeightElemBytes: weightBits / 8,
    mxScaleElemBytes: bytesPerParam - weightBits / 8,
    isQuantized: true,
    groupSize: kind === "hif8" ? 0 : MICROBLOCK_GROUP_SIZE,
  };
}

/** Native-float tiers (HiF8 / MXFP8 / MXFP4) declared per tensor in a ModelSlim
 * quant_model_description.json. `tiers` lists every native tier present (any single
 * tensor requires A5), while `dominant` is set only when a native tier carries a
 * strict plurality over float (BF16/FP16/FP32) and all other mapped modules. */
export function quantMapNativeFloats(map: QuantPrecisionMap | undefined): {
  tiers: readonly NativeFloat[];
  dominant: NativeFloat | undefined;
} {
  if (!map) return { tiers: [], dominant: undefined };
  const counts = new Map<string, number>();
  let floatEntries = 0;
  let hasLayerEntries = false;
  const add = (token: string | undefined, n = 1, fromLayer = true) => {
    if (!token || n <= 0) return;
    const upper = token.trim().toUpperCase();
    if (!upper) return;
    if (fromLayer) hasLayerEntries = true;
    if (/^(FLOAT|BF16|FP16|FP32|BFLOAT16|FLOAT16|FLOAT32)$/.test(upper)) {
      floatEntries += n;
      return;
    }
    const bucket = matchNativeFloatToken(upper) ?? upper;
    counts.set(bucket, (counts.get(bucket) ?? 0) + n);
  };
  for (const entry of Object.values(map.layers ?? {})) {
    const expertCounts = entry.expertPrecisionCounts;
    const sharedCounts = entry.sharedExpertPrecisionCounts;
    for (const [role, token] of Object.entries(entry.modules ?? {})) {
      if (expertCounts && /expert/.test(role) && !/shared/.test(role)) continue;
      if (sharedCounts && /shared/.test(role)) continue;
      add(token, 1, true);
    }
    for (const [token, n] of Object.entries(expertCounts ?? {})) add(token, n, true);
    for (const [token, n] of Object.entries(sharedCounts ?? {})) add(token, n, true);
  }
  if (!hasLayerEntries && (map.floatModuleCount ?? 0) > 0) {
    floatEntries += map.floatModuleCount;
  }
  for (const token of map.quantTokens ?? []) {
    const bucket = matchNativeFloatToken(token) ?? token.trim().toUpperCase();
    if (bucket && !counts.has(bucket)) add(token, 0.5, false);
  }
  const tiers = new Set<NativeFloat>();
  let best: { token: string; n: number } | undefined;
  for (const [token, n] of counts) {
    const native = matchNativeFloatToken(token);
    if (native) tiers.add(native);
    if (!best || n > best.n) best = { token, n };
  }
  const dominant = best && best.n > floatEntries ? matchNativeFloatToken(best.token) : undefined;
  return { tiers: [...tiers], dominant };
}

export function resolveTokenQuantProfile(
  token: QuantPrecisionToken,
  fallback: ModuleQuantProfile,
  groupSize: number,
  card: AscendCalcCardSpec,
): ModuleQuantProfile {
  const upper = token.trim().toUpperCase();
  if (
    upper === "FLOAT" ||
    upper === "BF16" ||
    upper === "FP16" ||
    upper === "BFLOAT16" ||
    upper === "FLOAT16"
  ) {
    return {
      kind: "float",
      elemBytes: 2,
      anatomyWeightElemBytes: 2,
      mxScaleElemBytes: 0,
      isQuantized: false,
      groupSize,
    };
  }
  if (upper === "FP32" || upper === "FLOAT32") {
    return {
      kind: "float",
      elemBytes: 4,
      anatomyWeightElemBytes: 4,
      mxScaleElemBytes: 0,
      isQuantized: false,
      groupSize,
    };
  }
  const nativeMatch = matchNativeFloatToken(upper);
  if (nativeMatch) return nativeProfile(nativeMatch);
  if (upper.startsWith("W4")) {
    return {
      kind: "w4",
      elemBytes: 0.5,
      anatomyWeightElemBytes: 0.5,
      mxScaleElemBytes: 0,
      isQuantized: true,
      groupSize,
    };
  }
  if (upper.startsWith("FP8")) {
    if (card.family === "A5") return nativeProfile("mxfp8");
    return {
      kind: "fp8_block",
      elemBytes: 1,
      anatomyWeightElemBytes: 1,
      mxScaleElemBytes: 0,
      isQuantized: true,
      groupSize: 128,
    };
  }
  if (upper.startsWith("W8") || upper.includes("INT8")) {
    return {
      kind: "int8",
      elemBytes: 1,
      anatomyWeightElemBytes: 1,
      mxScaleElemBytes: 0,
      isQuantized: true,
      groupSize,
    };
  }
  return fallback;
}

export function computeLinearScaleBytes(
  params: number,
  outChannels: number,
  profile: ModuleQuantProfile,
): number {
  if (profile.kind === "int8") return outChannels * 8;
  // After ModelSlim post-load INT Linear keeps FP32 + INT64 scales,
  // FP32 offset and the reduced FP32 scale_bias. Exclude transient sums.
  if (profile.kind === "w4")
    return profile.groupSize === 0
      ? outChannels * 20
      : Math.ceil(params / profile.groupSize) * 4 + outChannels * 4;
  if (profile.kind === "fp8_block") return Math.ceil(params / (128 * 128)) * 4;
  return 0;
}

export function computeMoeExpertScaleBytes(
  totalParams: number,
  expertSlots: number,
  localMoeI: number,
  hidden: number,
  profile: ModuleQuantProfile,
): number {
  if (profile.kind === "int8") {
    return expertSlots * (2 * localMoeI * 8 + hidden * 4);
  }
  if (profile.kind === "w4") {
    // Per-channel W4A8 MoE keeps the INT64 scale, FP32 offset and FP32
    // scale_bias per output. The 16 on-disk down-projection sums collapse.
    if (profile.groupSize === 0) return expertSlots * (2 * localMoeI + hidden) * 16;
    return Math.ceil(totalParams / profile.groupSize) * 4 + expertSlots * (2 * localMoeI + hidden) * 4;
  }
  if (profile.kind === "fp8_block") {
    return Math.ceil(totalParams / (128 * 128)) * 4;
  }
  return 0;
}

export function computeWeightsPerRank(params: {
  sfaPath?: Parameters<typeof retainedSfaProjections>[4];
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  version: RuleVersion;
  weightPrecision: WeightPrecision;
  weightNzMode: 0 | 1 | 2;
  tpSize: number;
  ppSize: number;
  dpSize?: number;
  dpLocalSize?: number;
  pcpSize?: number;
  epWorldSize: number;
  enableEp: boolean;
  enableSharedExpertDp?: boolean;
  enableEplb?: boolean;
  dynamicEplb?: boolean;
  numRedundantExperts?: number;
  engramCpuOffload?: boolean;
  engramDpSharedMemory?: boolean;
  numSpecTokens?: number;
  speculativeMethod?: string | undefined;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  quantPrecisionMap?: QuantPrecisionMap | undefined;
  draftModelSpec?: ModelSpec | undefined;
  draftWeightPrecision?: WeightPrecision | undefined;
  includeVisionEncoder?: boolean;
  kvConsumer?: boolean;
  visionReferenceImageEdge?: number;
  visionEcCacheBudgetTokens?: number;
  skipUniformDelta?: boolean;
  stage?: ContiguousPpStage;
}): WeightBreakdownResult {
  const {
    spec,
    card,
    version,
    weightPrecision,
    weightNzMode,
    tpSize,
    ppSize,
    dpSize = 1,
    dpLocalSize,
    pcpSize = 1,
    epWorldSize,
    enableEp,
    enableSharedExpertDp = false,
    enableEplb = false,
    dynamicEplb = false,
    numRedundantExperts = 0,
    engramCpuOffload,
    engramDpSharedMemory,
    numSpecTokens = 0,
    speculativeMethod,
    speculativeConfig,
    quantPrecisionMap,
    draftModelSpec,
    draftWeightPrecision,
    includeVisionEncoder = false,
    kvConsumer = false,
    visionReferenceImageEdge,
    visionEcCacheBudgetTokens,
    skipUniformDelta = false,
    stage,
  } = params;
  const safeDp = Math.max(1, dpSize);
  const safePcp = Math.max(1, pcpSize);
  const safeRedundantExperts = Math.max(0, Math.trunc(numRedundantExperts));
  // Per domain4CpPd.ts#L768-L770 & sequence-parallel.md#L219: enable_shared_expert_dp only takes effect when EP is enabled and TP > 1
  const effectiveSharedExpertDp = Boolean(enableSharedExpertDp && enableEp && tpSize > 1);
  const quantGroupSize = Math.max(0, Math.trunc(quantPrecisionMap?.groupSize ?? 0));

  const isFp8Mxfp8 =
    weightPrecision === "fp8_block" && card.family === "A5" && spec.hidden % MICROBLOCK_GROUP_SIZE === 0;
  const native = isNativeFloat(weightPrecision)
    ? nativeProfile(weightPrecision)
    : isFp8Mxfp8
      ? nativeProfile("mxfp8")
      : undefined;
  const isInt8Quant =
    weightPrecision === "w8a8" || weightPrecision === "w8a8_dynamic" || weightPrecision === "w8a8sc_310p";
  const isW4a8 = weightPrecision === "w4a8";
  // w8a8_static.py#L33 仅注册 "linear"（不含 "moe"），未量化 MoE 专家走 AscendUnquantizedFusedMoEMethod (2 B/elem)
  const isStaticW8a8NoMoe = weightPrecision === "w8a8";
  const moeInfo = getMoeInfo(spec);

  const floatElemBytes = 2;
  let quantElemBytes = 2;
  let effectiveWeightPrecision: string = weightPrecision;
  if (isFp8Mxfp8) {
    quantElemBytes = MXFP8_BYTES_PER_ELEM; // 1.03125 B/elem (1B FP8 + 1B E8M0 per 32 elems)
    effectiveWeightPrecision = "mxfp8 (33/32 B/elem)";
  } else if (native) {
    quantElemBytes = native.elemBytes;
  } else if (weightPrecision === "fp8_block") {
    quantElemBytes = 2;
    effectiveWeightPrecision = "unsupported-fp8";
  } else if (isStaticW8a8NoMoe && moeInfo.isMoe) {
    quantElemBytes = 1;
    effectiveWeightPrecision = "w8a8 (仅 Linear INT8，MoE 专家保持 FP16/BF16)";
  } else if (isInt8Quant) {
    quantElemBytes = 1;
  } else if (isW4a8) {
    quantElemBytes = 0.5;
  }

  const isQuantizedLinear = isInt8Quant || isW4a8 || !!native;
  // Layer cost for contiguous PP stage
  const activeStage = stage ?? getContiguousPpStages(spec, ppSize)[0]!;
  // Count MX scales once in total traffic and split them out only for the anatomy.
  const defaultLinearProfile: ModuleQuantProfile = native ?? {
    kind: isInt8Quant ? "int8" : isW4a8 ? "w4" : "float",
    elemBytes: quantElemBytes,
    anatomyWeightElemBytes: quantElemBytes,
    mxScaleElemBytes: 0,
    isQuantized: isQuantizedLinear,
    groupSize: quantGroupSize,
  };
  const floatProfile: ModuleQuantProfile = {
    kind: "float",
    elemBytes: floatElemBytes,
    anatomyWeightElemBytes: floatElemBytes,
    mxScaleElemBytes: 0,
    isQuantized: false,
    groupSize: quantGroupSize,
  };
  const defaultMoeProfile: ModuleQuantProfile = isStaticW8a8NoMoe ? floatProfile : defaultLinearProfile;

  let recalculatedLayerCount = 0;
  let recalculatedModuleCount = 0;
  let floatFallbackModuleCount = 0;
  let defaultAssumedLayerCount = 0;
  let hasAnyQuantizedWeight = isQuantizedLinear;

  const perLayerCost = (
    layer: LayerSpec,
    opts?: { hiddenOverride?: number; allowEplb?: boolean; trackMixedPrecision?: boolean },
  ): {
    nonQuantBytes: number;
    activeNonQuantBytes: number;
    quantWeightBytes: number;
    residentScaleBytes: number;
    activeScaleBytes: number;
    activeQuantWeightBytes: number;
    activeRoutedBytes: number;
    routedReadBytes: number;
    unquantLinearNzBytes: number;
    attentionBytes: number;
    denseMlpBytes: number;
    routedExpertBytes: number;
    eplbRedundantBytes: number;
    sharedExpertBytes: number;
    normRouterBytes: number;
    mxExtraScaleBytes: number;
  } => {
    const H = opts?.hiddenOverride ?? spec.hidden;
    const allowEplb = opts?.allowEplb ?? true;
    const trackMixed = opts?.trackMixedPrecision ?? true;
    const a = layer.attention;
    const layerEntry = quantPrecisionMap?.layers[layer.index];
    const hasLayerMap = layerEntry !== undefined;
    if (trackMixed && quantPrecisionMap) {
      if (hasLayerMap) {
        recalculatedLayerCount += 1;
      } else {
        defaultAssumedLayerCount += 1;
      }
    }

    const resolveRoleProfile = (
      roles: readonly QuantModuleRole[],
      fallback: ModuleQuantProfile,
    ): ModuleQuantProfile => {
      if (!layerEntry) return fallback;
      for (const r of roles) {
        const tok = layerEntry.modules[r];
        if (tok !== undefined) {
          const prof = resolveTokenQuantProfile(tok, fallback, quantGroupSize, card);
          if (trackMixed) {
            recalculatedModuleCount += 1;
            if (!prof.isQuantized && fallback.isQuantized) {
              floatFallbackModuleCount += 1;
            }
          }
          if (prof.isQuantized) hasAnyQuantizedWeight = true;
          return prof;
        }
      }
      return fallback;
    };

    let normRouterParams = 2 * H * (layer.hyperConnection?.streams ?? 1);
    let attnNonQuantParams = 0;
    let activeNonQuantParams = normRouterParams;
    const ple = layer.hyperConnection?.ple;
    // Saved int64 multipliers, head vocabulary sizes and offsets.
    if (ple) normRouterParams += ((ple.size + 2 * ple.heads) * 8) / floatElemBytes;
    let quantWeightBytes = 0;
    let activeQuantWeightBytes = 0;
    let activeRoutedBytes = 0;
    let routedReadBytes = 0;
    let nonQuantLinearBytes = 0;
    let activeNonQuantLinearBytes = 0;
    let unquantLinearNzBytes = 0;
    let residentScaleBytes = 0;
    let activeScaleBytes = 0;
    let mxExtraScaleBytes = 0;
    let attentionBytes = 0;
    let denseMlpBytes = 0;
    let routedExpertBytes = 0;
    let eplbRedundantBytes = 0;
    let sharedExpertBytes = 0;

    const addLinearProj = (
      pParams: number,
      pOutChannels: number,
      profile: ModuleQuantProfile,
      bucket: "attn" | "dense" | "shared" | "routed",
    ): void => {
      const wBytes = pParams * profile.elemBytes;
      const anatBytes = pParams * profile.anatomyWeightElemBytes;
      const scBytes = computeLinearScaleBytes(pParams, pOutChannels, profile);
      const mxBytes = pParams * profile.mxScaleElemBytes;
      if (profile.isQuantized) {
        quantWeightBytes += wBytes;
        activeQuantWeightBytes += wBytes;
        residentScaleBytes += scBytes;
        activeScaleBytes += scBytes;
        mxExtraScaleBytes += mxBytes;
      } else {
        nonQuantLinearBytes += wBytes;
        activeNonQuantLinearBytes += wBytes;
        unquantLinearNzBytes += wBytes;
      }
      if (bucket === "attn") attentionBytes += anatBytes;
      else if (bucket === "dense") denseMlpBytes += anatBytes;
      else if (bucket === "routed") routedExpertBytes += anatBytes;
      else sharedExpertBytes += anatBytes;
    };

    const projections = rankProjections(
      layer,
      H,
      tpSize,
      a.kind === "linear_kda" ? linearShards(spec, version, tpSize, safePcp) : tpSize,
    );
    const { attnProjs } = projections;
    normRouterParams += projections.normRouterParams;
    attnNonQuantParams += projections.attnNonQuantParams;
    activeNonQuantParams += projections.activeNonQuantParams;
    for (const p of projections.routed) {
      const profile = hasLayerMap ? resolveRoleProfile(p.roles, defaultLinearProfile) : defaultLinearProfile;
      addLinearProj(p.params, p.out, profile, "routed");
    }
    attentionBytes += attnNonQuantParams * floatElemBytes;
    if (!hasLayerMap) {
      let attnLinearParams = 0;
      let attnOutChannels = 0;
      for (const p of attnProjs) {
        attnLinearParams += p.params;
        attnOutChannels += p.out;
      }
      addLinearProj(attnLinearParams, attnOutChannels, defaultLinearProfile, "attn");
    } else {
      for (const p of attnProjs) {
        addLinearProj(p.params, p.out, resolveRoleProfile(p.roles, defaultLinearProfile), "attn");
      }
    }

    if (layer.mlp.kind === "dense") {
      const localI = layer.mlp.intermediate / tpSize;
      if (!hasLayerMap) {
        addLinearProj(3 * H * localI, 2 * localI + H, defaultLinearProfile, "dense");
      } else {
        addLinearProj(
          H * localI,
          localI,
          resolveRoleProfile(["mlp.gate_proj", "mlp.gate_up_proj"], defaultLinearProfile),
          "dense",
        );
        addLinearProj(
          H * localI,
          localI,
          resolveRoleProfile(["mlp.up_proj", "mlp.gate_up_proj"], defaultLinearProfile),
          "dense",
        );
        addLinearProj(localI * H, H, resolveRoleProfile(["mlp.down_proj"], defaultLinearProfile), "dense");
      }
    } else {
      const m = layer.mlp;
      // Router gate replicated in FP16/BF16
      const routerParams = H * (m.numExperts * (m.routerFp32 ? 2 : 1) + (m.sharedGate ? 1 : 0));
      normRouterParams += routerParams;
      activeNonQuantParams += routerParams;
      const baseLocalExperts = enableEp ? Math.ceil(m.numExperts / epWorldSize) : m.numExperts;
      const effectiveRedundant = allowEplb ? safeRedundantExperts : 0;
      const totalLocalSlots =
        enableEp && effectiveRedundant > 0
          ? Math.ceil((m.numExperts + effectiveRedundant) / epWorldSize)
          : baseLocalExperts;
      const redundantLocalExperts = Math.max(0, totalLocalSlots - baseLocalExperts);
      // Upstream FusedMoE flattens TP × DP × PCP when enable_expert_parallel is false
      const expertSliceDiv = enableEp ? 1 : tpSize * safeDp * safePcp;
      const localMoeI = m.moeIntermediate / expertSliceDiv;
      const routedHidden = m.routedHidden ?? H;
      const perExpertParams = 3 * routedHidden * localMoeI;
      const baseRoutedParams = baseLocalExperts * perExpertParams;
      const eplbRedundantParams = redundantLocalExperts * perExpertParams;
      const routedParams = baseRoutedParams + eplbRedundantParams;
      // Redundant copies add resident HBM + scale + NZ, not per-token active FLOPs/reads (router still selects topK logical experts).
      // Under EP, each rank owns baseLocalExperts = ceil(E / epWorldSize) unsharded experts, so a single token touches
      // topK / epWorldSize expected local experts on one rank (matching non-EP TP*DP*PCP expert slicing per token).
      const activeLocalExperts = enableEp
        ? Math.min(baseLocalExperts, m.topK / Math.max(1, epWorldSize))
        : Math.min(baseLocalExperts, m.topK);
      const activeRoutedParams = activeLocalExperts * perExpertParams;

      const addRoutedSlice = (
        fraction: number,
        profile: ModuleQuantProfile,
        gateUp = fraction,
        down = fraction,
      ): void => {
        const bParams = baseRoutedParams * fraction;
        const eParams = eplbRedundantParams * fraction;
        const rParams = routedParams * fraction;
        const aParams = activeRoutedParams * fraction;
        const wBytes = rParams * profile.elemBytes;
        const awBytes = aParams * profile.elemBytes;
        // Only the expert bank is sampled. Routed-space adapters, routers and
        // shared experts are read every visit, even when k/E is small.
        const scale = (count: number, slots: number) =>
          computeMoeExpertScaleBytes(count, slots, localMoeI * gateUp, routedHidden * down, profile);
        const activeScale = scale(aParams, activeLocalExperts);
        const residentScale = scale(rParams, totalLocalSlots);
        activeRoutedBytes += awBytes + activeScale;
        routedReadBytes +=
          bParams * profile.elemBytes +
          (redundantLocalExperts ? scale(bParams, baseLocalExperts) : residentScale);
        if (profile.isQuantized) {
          hasAnyQuantizedWeight = true;
          quantWeightBytes += wBytes;
          activeQuantWeightBytes += awBytes;
          residentScaleBytes += residentScale;
          activeScaleBytes += activeScale;
          mxExtraScaleBytes += rParams * profile.mxScaleElemBytes;
        } else {
          nonQuantLinearBytes += wBytes;
          activeNonQuantLinearBytes += awBytes;
          unquantLinearNzBytes += wBytes;
        }
        routedExpertBytes += bParams * profile.anatomyWeightElemBytes;
        eplbRedundantBytes += eParams * profile.anatomyWeightElemBytes;
      };

      if (
        layerEntry?.expertPrecisionCounts &&
        layerEntry.expertTotalCount &&
        layerEntry.expertTotalCount > 0
      ) {
        const totalCnt = layerEntry.expertTotalCount;
        const layout = layerEntry.expertLayout;
        for (const [tok, cnt] of Object.entries(layerEntry.expertPrecisionCounts)) {
          if (cnt <= 0) continue;
          const prof = resolveTokenQuantProfile(tok, defaultMoeProfile, quantGroupSize, card);
          if (trackMixed) {
            recalculatedModuleCount += cnt;
            if (!prof.isQuantized && defaultMoeProfile.isQuantized) {
              floatFallbackModuleCount += cnt;
            }
          }
          if (!layout) addRoutedSlice(cnt / totalCnt, prof);
        }
        if (layout) {
          const slices = routedFractions(layout, m.numExperts, layerEntry.modules.experts!);
          for (const { gateUp, down, tag } of slices) {
            const profile = tag
              ? resolveTokenQuantProfile(tag, defaultMoeProfile, quantGroupSize, card)
              : defaultMoeProfile;
            addRoutedSlice((gateUp * 2 + down) / 3, profile, gateUp, down);
          }
        }
      } else if (layerEntry?.modules.experts !== undefined) {
        addRoutedSlice(1, resolveRoleProfile(["experts"], defaultMoeProfile));
      } else {
        addRoutedSlice(1, defaultMoeProfile);
      }

      if (m.numSharedExperts > 0) {
        const localSharedI = effectiveSharedExpertDp ? m.sharedIntermediate : m.sharedIntermediate / tpSize;
        const sharedParams = m.numSharedExperts * 3 * H * localSharedI;
        const sharedOut = m.numSharedExperts * (2 * localSharedI + H);
        if (
          !layerEntry?.modules["shared_experts.gate_proj"] &&
          !layerEntry?.modules["shared_experts.up_proj"] &&
          !layerEntry?.modules["shared_experts.down_proj"] &&
          layerEntry?.sharedExpertPrecisionCounts &&
          layerEntry.sharedExpertTotalCount &&
          layerEntry.sharedExpertTotalCount > 0
        ) {
          const totalSharedCnt = layerEntry.sharedExpertTotalCount;
          for (const [tok, cnt] of Object.entries(layerEntry.sharedExpertPrecisionCounts)) {
            if (cnt <= 0) continue;
            const prof = resolveTokenQuantProfile(tok, defaultMoeProfile, quantGroupSize, card);
            if (trackMixed) {
              recalculatedModuleCount += cnt;
              if (!prof.isQuantized && defaultMoeProfile.isQuantized) {
                floatFallbackModuleCount += cnt;
              }
            }
            const frac = cnt / totalSharedCnt;
            addLinearProj(sharedParams * frac, sharedOut * frac, prof, "shared");
          }
        } else if (
          hasLayerMap &&
          (layerEntry.modules["shared_experts.gate_proj"] !== undefined ||
            layerEntry.modules["shared_experts.up_proj"] !== undefined ||
            layerEntry.modules["shared_experts.down_proj"] !== undefined)
        ) {
          addLinearProj(
            m.numSharedExperts * H * localSharedI,
            m.numSharedExperts * localSharedI,
            resolveRoleProfile(["shared_experts.gate_proj"], defaultMoeProfile),
            "shared",
          );
          addLinearProj(
            m.numSharedExperts * H * localSharedI,
            m.numSharedExperts * localSharedI,
            resolveRoleProfile(["shared_experts.up_proj"], defaultMoeProfile),
            "shared",
          );
          addLinearProj(
            m.numSharedExperts * localSharedI * H,
            m.numSharedExperts * H,
            resolveRoleProfile(["shared_experts.down_proj"], defaultMoeProfile),
            "shared",
          );
        } else if (layerEntry?.modules.shared_experts !== undefined) {
          addLinearProj(
            sharedParams,
            sharedOut,
            resolveRoleProfile(["shared_experts"], defaultMoeProfile),
            "shared",
          );
        } else {
          addLinearProj(sharedParams, sharedOut, defaultMoeProfile, "shared");
        }
      }
    }

    const nonQuantParams = normRouterParams + attnNonQuantParams;
    return {
      nonQuantBytes: nonQuantParams * floatElemBytes + nonQuantLinearBytes,
      activeNonQuantBytes: activeNonQuantParams * floatElemBytes + activeNonQuantLinearBytes,
      quantWeightBytes,
      residentScaleBytes,
      activeScaleBytes,
      activeQuantWeightBytes,
      activeRoutedBytes,
      routedReadBytes,
      unquantLinearNzBytes,
      attentionBytes,
      denseMlpBytes,
      routedExpertBytes,
      eplbRedundantBytes,
      sharedExpertBytes,
      normRouterBytes: normRouterParams * floatElemBytes,
      mxExtraScaleBytes,
    };
  };

  const rankLayers = activeStage.layers.map((layer) => perLayerCost(layer));

  let nonQuantBytes = 0;
  let activeNonQuantBytes = 0;
  let quantWeightBytes = 0;
  let residentScaleBytes = 0;
  let activeScaleBytes = 0;
  let activeQuantWeightBytes = 0;
  let unquantLinearNzBytes = 0;
  let anatomyAttentionRaw = 0;
  let anatomyDenseMlpRaw = 0;
  let anatomyRoutedRaw = 0;
  let anatomyEplbRaw = 0;
  let anatomySharedRaw = 0;
  let anatomyNormRouterRaw = 0;
  let anatomyMxScaleRaw = 0;
  for (const c of rankLayers) {
    nonQuantBytes += c.nonQuantBytes;
    activeNonQuantBytes += c.activeNonQuantBytes;
    quantWeightBytes += c.quantWeightBytes;
    residentScaleBytes += c.residentScaleBytes;
    activeScaleBytes += c.activeScaleBytes;
    activeQuantWeightBytes += c.activeQuantWeightBytes;
    unquantLinearNzBytes += c.unquantLinearNzBytes;
    anatomyAttentionRaw += c.attentionBytes;
    anatomyDenseMlpRaw += c.denseMlpBytes;
    anatomyRoutedRaw += c.routedExpertBytes;
    anatomyEplbRaw += c.eplbRedundantBytes;
    anatomySharedRaw += c.sharedExpertBytes;
    anatomyNormRouterRaw += c.normRouterBytes;
    anatomyMxScaleRaw += c.mxExtraScaleBytes;
  }

  const sfaProjectionBytes = params.sfaPath
    ? retainedSfaProjections(activeStage.layers, spec.hidden, tpSize, quantPrecisionMap, params.sfaPath)
    : 0;
  // Already transformed into NZ, no additional generic padding.
  anatomyAttentionRaw += sfaProjectionBytes;
  nonQuantBytes += sfaProjectionBytes;
  // Embeddings, final norm & lm_head (default floatElemBytes; override if quantPrecisionMap specifies topLevel quant)
  const isFirstStage = activeStage.stageCount <= 1 || activeStage.stageIndex === 0;
  const isLastStage = activeStage.stageCount <= 1 || activeStage.stageIndex === activeStage.stageCount - 1;
  // Ascend enable_pcp_embedding_lmhead_weight_sharding defaults to true.
  // Only vocabulary tables use this grid. Replicated heads keep their own layout.
  const vocabShards = tpSize * safePcp;
  // Keep the TP-only estimator's proportional allocation for non-divisible trial degrees.
  const localVocabRows = safePcp > 1 ? Math.ceil(spec.vocab / vocabShards) : spec.vocab / tpSize;
  const embedParamsPerRank = localVocabRows * spec.hidden;
  const resolveTopLevelProfile = (role: "embed_tokens" | "lm_head"): ModuleQuantProfile => {
    const tok = quantPrecisionMap?.topLevel[role];
    if (tok === undefined) return floatProfile;
    recalculatedModuleCount += 1;
    const prof = resolveTokenQuantProfile(tok, floatProfile, quantGroupSize, card);
    if (prof.isQuantized) hasAnyQuantizedWeight = true;
    return prof;
  };
  let embedLmHeadRaw = 0;
  const addVocabTensor = (role: "embed_tokens" | "lm_head", outCh: number) => {
    const prof = resolveTopLevelProfile(role);
    const wBytes = embedParamsPerRank * prof.elemBytes;
    const anatBytes = embedParamsPerRank * prof.anatomyWeightElemBytes;
    embedLmHeadRaw += anatBytes;
    const scBytes = computeLinearScaleBytes(embedParamsPerRank, outCh, prof);
    if (prof.isQuantized) {
      quantWeightBytes += wBytes;
      activeQuantWeightBytes += wBytes;
      residentScaleBytes += scBytes;
      activeScaleBytes += scBytes;
      anatomyMxScaleRaw += embedParamsPerRank * prof.mxScaleElemBytes;
    } else {
      nonQuantBytes += wBytes;
      activeNonQuantBytes += wBytes;
    }
    return { prof, bytes: wBytes + scBytes };
  };
  const inputVocab = isFirstStage ? addVocabTensor("embed_tokens", spec.hidden) : null;
  const outputVocab = !isLastStage
    ? null
    : spec.tieWordEmbeddings && inputVocab
      ? inputVocab
      : addVocabTensor(spec.tieWordEmbeddings ? "embed_tokens" : "lm_head", localVocabRows);
  const finalNormBytes =
    (outputNormCount(spec.layers[0]!, spec.hidden) + (spec.topLevelExtraParams ?? 0)) * floatElemBytes +
    4 * groupedHeadCount(spec.layers[0]!, spec.hidden);
  const stageFinalNormRaw = isLastStage ? finalNormBytes : 0;
  anatomyNormRouterRaw += stageFinalNormRaw;
  nonQuantBytes += stageFinalNormRaw;
  activeNonQuantBytes += stageFinalNormRaw;

  // Speculative decoding draft weights (placed on last PP stage; strict conservation via specDraftBytes + quantScaleBytes + nzPaddingBytes)
  let specDraftPureRaw = 0;
  let specDraftScaleRaw = 0;
  let specDraftNzTargetRaw = 0;
  function chargeDraftProjection(params: number, channels: number, profile: ModuleQuantProfile) {
    const bytes = params * profile.elemBytes;
    if (profile.isQuantized) {
      const scale = computeLinearScaleBytes(params, channels, profile);
      const mx = params * profile.mxScaleElemBytes;
      quantWeightBytes += bytes;
      residentScaleBytes += scale;
      anatomyMxScaleRaw += mx;
      specDraftScaleRaw += scale + mx;
    } else {
      nonQuantBytes += bytes;
      unquantLinearNzBytes += bytes;
    }
    if (profile.isQuantized || card.forceWeightNz || weightNzMode === 2) specDraftNzTargetRaw += bytes;
    specDraftPureRaw += params * profile.anatomyWeightElemBytes;
  }
  let specDraftEvidence: CalcEvidenceLevel = "C";
  let specDraftMeta:
    | {
        mode: SpecDraftWeightMode;
        label: string;
        layerCount: number;
        evidenceNote: string;
      }
    | undefined;
  let draftRotationBytes = 0;
  let draftHeadBytes = 0;
  const safeNumSpecTokens = Math.max(0, Math.round(numSpecTokens));
  let standaloneDraftBaseExtra = 0;
  let standaloneDraftScaleExtra = 0;
  let standaloneDraftNzPointExtra = 0;
  let standaloneDraftNzHighExtra = 0;
  if (isLastStage && safeNumSpecTokens > 0) {
    if (isExplicitMtpMethod(speculativeMethod) && spec.numMtpLayers > 0 && spec.layers.length > 0) {
      // The GLM ModelSlim checkpoints carry one rot.weight per model.
      // Ascend's deepseek_mtp.py maps it to the first MTP layer, with
      // nn.Linear rather than a sharded projection. Count only on its owner.
      if (
        (spec.modelType === "glm5_next_text" || spec.modelType === "glm_moe_dsa") &&
        quantPrecisionMap?.rotation
      ) {
        draftRotationBytes = spec.hidden * spec.hidden * floatElemBytes;
        specDraftPureRaw += draftRotationBytes;
        nonQuantBytes += draftRotationBytes;
      }
      const mtpAttention = mtpWeights(spec, 0).layer.attention;
      for (let k = 0; k < spec.numMtpLayers; k += 1) {
        const mtpLayerIdx = spec.numLayers + k;
        const draft = mtpWeights(spec, k, tpSize);
        const mtpNormBytes = draft.normParams * floatElemBytes + draft.fp32Params * 4;
        nonQuantBytes += mtpNormBytes;
        specDraftPureRaw += mtpNormBytes;
        const mtpLayerEntry = quantPrecisionMap?.layers[mtpLayerIdx];
        // GLM exports can carry a distinct ParallelLMHead even though
        // the parent module is named shared_head. Only charge a head
        // declared at this draft layer. Runtime FLOAT follows the model
        // dtype, including checkpoints with a float32 target on disk.
        const headToken = mtpLayerEntry?.modules["shared_head.head"];
        if (
          headToken !== undefined &&
          (spec.modelType === "glm_moe_dsa" || spec.modelType === "glm5_next_text")
        ) {
          const head = resolveTokenQuantProfile(headToken, floatProfile, quantGroupSize, card);
          recalculatedModuleCount++;
          const size = embedParamsPerRank * head.anatomyWeightElemBytes;
          draftHeadBytes += size;
          if (head.isQuantized) {
            hasAnyQuantizedWeight = true;
            chargeDraftProjection(embedParamsPerRank, localVocabRows, head);
          } else {
            nonQuantBytes += size;
            specDraftPureRaw += size;
          }
        }
        const ehTok = mtpLayerEntry?.modules.eh_proj;
        let ehProf: ModuleQuantProfile;
        if (ehTok !== undefined) {
          ehProf = resolveTokenQuantProfile(ehTok, defaultLinearProfile, quantGroupSize, card);
          recalculatedModuleCount += 1;
          if (!ehProf.isQuantized && defaultLinearProfile.isQuantized) {
            floatFallbackModuleCount += 1;
          }
          if (ehProf.isQuantized) hasAnyQuantizedWeight = true;
        } else {
          ehProf = mtpLayerEntry?.floatFraction === 1 ? floatProfile : defaultLinearProfile;
        }
        if (draft.projectionParams)
          chargeDraftProjection(draft.projectionParams, draft.projectionChannels, ehProf);

        const dec = perLayerCost(draft.layer, { trackMixedPrecision: true });
        nonQuantBytes += dec.nonQuantBytes;
        quantWeightBytes += dec.quantWeightBytes;
        residentScaleBytes += dec.residentScaleBytes;
        unquantLinearNzBytes += dec.unquantLinearNzBytes;
        anatomyMxScaleRaw += dec.mxExtraScaleBytes;
        const decPureWeight =
          dec.attentionBytes +
          dec.denseMlpBytes +
          dec.routedExpertBytes +
          dec.eplbRedundantBytes +
          dec.sharedExpertBytes +
          dec.normRouterBytes;
        specDraftPureRaw += decPureWeight;
        specDraftScaleRaw += dec.residentScaleBytes + dec.mxExtraScaleBytes;
        specDraftNzTargetRaw +=
          card.forceWeightNz || weightNzMode === 2
            ? dec.quantWeightBytes + dec.unquantLinearNzBytes
            : dec.quantWeightBytes;
      }
      specDraftEvidence = "C";
      specDraftMeta = {
        mode: "mtp",
        label: `MTP 草稿层 ×${spec.numMtpLayers}`,
        layerCount: spec.numMtpLayers,
        evidenceNote: `MTP 驻留 PP 末段，包含输入投影、输入与输出归一化、${mtpAttention.v4 ? "滑窗注意力与 mHC 输出混合" : mtpAttention.qsa ? "QSA 与多路残差混合" : mtpAttention.kind === "dsa" ? "Sparse MLA" : mtpAttention.kind === "mla" ? "MLA" : mtpAttention.kind === "linear_kda" ? "线性注意力" : "全注意力"}及前馈层。${draftHeadBytes > 0 ? `量化描述含独立词表头，按 TP${safePcp > 1 ? " × PCP" : ""} 切分计入 ${(draftHeadBytes / MIB).toFixed(1)} MiB，输入嵌入按共享计。` : "嵌入与词表头按共享计一次。"}`,
      };
    } else if (
      isExplicitDsparkMethod(speculativeMethod) &&
      spec.bundledDspark &&
      spec.bundledDspark.numLayers > 0 &&
      !draftModelSpec
    ) {
      const ds = spec.bundledDspark;
      for (let k = 0; k < ds.numLayers; k += 1) {
        const draftLayer: LayerSpec = {
          index: spec.numLayers + k,
          attention: ds.attention,
          mlp: ds.mlp,
        };
        const dec = perLayerCost(draftLayer, {
          hiddenOverride: ds.hidden,
          allowEplb: ds.mlp.kind === "moe",
          trackMixedPrecision: false,
        });
        nonQuantBytes += dec.nonQuantBytes;
        quantWeightBytes += dec.quantWeightBytes;
        residentScaleBytes += dec.residentScaleBytes;
        unquantLinearNzBytes += dec.unquantLinearNzBytes;
        anatomyMxScaleRaw += dec.mxExtraScaleBytes;
        const decPureWeight =
          dec.attentionBytes +
          dec.denseMlpBytes +
          dec.routedExpertBytes +
          dec.eplbRedundantBytes +
          dec.sharedExpertBytes +
          dec.normRouterBytes;
        specDraftPureRaw += decPureWeight;
        specDraftScaleRaw += dec.residentScaleBytes + dec.mxExtraScaleBytes;
        specDraftNzTargetRaw +=
          card.forceWeightNz || weightNzMode === 2
            ? dec.quantWeightBytes + dec.unquantLinearNzBytes
            : dec.quantWeightBytes;
      }
      const heads = dsparkHeads(ds, spec.hidden, tpSize, vocabShards);
      if (heads.projectionParams)
        chargeDraftProjection(heads.projectionParams, heads.projectionChannels, defaultLinearProfile);
      const dsparkHeadsBytes = heads.normAndHeads * floatElemBytes + heads.fp32Params * 4;
      nonQuantBytes += dsparkHeadsBytes;
      specDraftPureRaw += dsparkHeadsBytes;
      specDraftEvidence = ds.evidenceLevel;
      const headSummary = [
        ds.markovHead.enabled ? `DSparkMarkovHead(rank=${ds.markovHead.rank})` : "",
        ds.confidenceHead.enabled ? "ConfidenceHead" : "",
      ]
        .filter(Boolean)
        .join(" + ");
      specDraftMeta = {
        mode: "bundled_dspark",
        label: `一体打包 ${getCatalogDraftLabel(spec)} 草稿 ×${ds.numLayers} 层`,
        layerCount: ds.numLayers,
        evidenceNote: `驻留 PP 末段：${ds.numLayers} 层草稿主干${headSummary ? ` + ${headSummary}` : ""}（${ds.sharesEmbedTokens && ds.sharesLmHead ? "共享主干 embed/lm_head" : "含独立词表投影"}）；${ds.sourceNote}`,
      };
    } else if (draftModelSpec && (isStandaloneDraftMethod(speculativeMethod) || !speculativeMethod)) {
      const draftTpSize = resolveDraftTpSize(tpSize, draftModelSpec, speculativeConfig);
      const draftIsMoe = getMoeInfo(draftModelSpec).isMoe;
      const draftEpWorldSize = draftIsMoe && enableEp ? safeDp * draftTpSize * safePcp : 1;
      const resolvedDraftPrec: WeightPrecision =
        draftWeightPrecision ??
        mapSpecConfigQuantToWeightPrecision(speculativeConfig?.quantization) ??
        weightPrecision;
      const draftW = computeWeightsPerRank({
        spec: draftModelSpec,
        card,
        version,
        weightPrecision: resolvedDraftPrec,
        weightNzMode,
        tpSize: draftTpSize,
        ppSize: 1,
        dpSize: safeDp,
        pcpSize: safePcp,
        epWorldSize: draftEpWorldSize,
        enableEp: draftIsMoe && enableEp,
        enableSharedExpertDp,
        skipUniformDelta: true,
      });
      const draftScale = draftW.anatomy.quantScaleBytes;
      const draftNzPt = draftW.anatomy.nzPaddingBytes;
      const draftNzHi = Math.max(0, draftW.highBytes - draftW.lowBytes);
      const draftPure = Math.max(0, draftW.pointBytes - draftScale - draftNzPt);
      standaloneDraftBaseExtra = draftW.lowBytes;
      standaloneDraftScaleExtra = draftScale;
      standaloneDraftNzPointExtra = draftNzPt;
      standaloneDraftNzHighExtra = draftNzHi;
      specDraftPureRaw += draftPure;
      specDraftScaleRaw += draftScale;
      specDraftEvidence = draftModelSpec.id.startsWith("skeleton-") ? "I" : "C";
      specDraftMeta = {
        mode: "standalone_draft",
        label: `独立草稿模型 · ${draftModelSpec.name}`,
        layerCount: draftModelSpec.numLayers,
        evidenceNote: `已按草稿 config.json 计入 PP 末段（${draftModelSpec.numLayers} 层，TP=${draftTpSize}，精度 ${draftW.effectiveWeightPrecision}，含草稿 Scale 与 NZ 填充）。`,
      };
    }
  }

  const engramEtpSize = spec.engram?.etpSize ?? tpSize;
  const resolvedEngramCpuOffload = spec.engram?.enabled
    ? (engramCpuOffload ?? spec.engram.cpuOffload ?? true)
    : false;
  const tableMemory = conditionalMemory({
    spec,
    card,
    tp: tpSize,
    pp: ppSize,
    dp: safeDp,
    pcp: safePcp,
    localDp: dpLocalSize,
    cpuOffload: resolvedEngramCpuOffload,
    share: engramDpSharedMemory ?? spec.engram?.dpSharedMemory ?? false,
    tables: quantPrecisionMap?.conditionalTables,
  });
  const engramNpuWeightBytesPerRank = Math.ceil(tableMemory?.stageBytes.get(activeStage.stageIndex) ?? 0);
  const engramHostDramBytesPerNode = tableMemory?.hostPeak ?? 0;
  nonQuantBytes += engramNpuWeightBytesPerRank;

  const forceAllNz = card.forceWeightNz || weightNzMode === 2;
  const mainNzApplied =
    forceAllNz || (weightNzMode === 1 && (isInt8Quant || isW4a8 || (hasAnyQuantizedWeight && !native)));
  const nzTargetBytes = forceAllNz
    ? quantWeightBytes + unquantLinearNzBytes
    : mainNzApplied
      ? quantWeightBytes
      : 0;
  const nzLow = 0;
  const mainNzPoint = mainNzApplied ? Math.round(nzTargetBytes * 0.014) : 0;
  const mainNzHigh = mainNzApplied ? Math.round(nzTargetBytes * 0.03) : 0;
  const nzPoint = mainNzPoint + standaloneDraftNzPointExtra;
  const nzHigh = mainNzHigh + standaloneDraftNzHighExtra;
  const nzApplied = (mainNzApplied && nzTargetBytes > 0) || standaloneDraftNzPointExtra > 0;

  const visionIncludedOnThisStage = Boolean(
    includeVisionEncoder && !kvConsumer && spec.visionSpec && activeStage.stageIndex === 0,
  );
  const visionStageLedger =
    visionIncludedOnThisStage && spec.visionSpec
      ? computeVisionEncoderLedger(spec.visionSpec, {
          includeInBudget: true,
          skippedForDecodePool: false,
          tpSize,
          ppStageIndex: activeStage.stageIndex,
          floatElemBytes: floatElemBytes,
          ...(visionReferenceImageEdge !== undefined ? { referenceImageEdge: visionReferenceImageEdge } : {}),
          ...(visionEcCacheBudgetTokens !== undefined
            ? { ecCacheBudgetTokens: visionEcCacheBudgetTokens }
            : {}),
        })
      : null;
  const visionWeightBytes = visionStageLedger?.weightsPerRankBytes ?? 0;

  const baseNdBytes =
    Math.round(nonQuantBytes + quantWeightBytes + residentScaleBytes) +
    standaloneDraftBaseExtra +
    visionWeightBytes;
  const lowBytes = baseNdBytes + nzLow;
  const pointBytes = baseNdBytes + nzPoint;
  const highBytes = baseNdBytes + nzHigh;
  const activeWeightBytesPerRank = Math.round(
    activeNonQuantBytes + activeQuantWeightBytes + activeScaleBytes,
  );

  // Build exact HBM WeightAnatomyBreakdown reconciling any sub-byte rounding delta to pointBytes
  const roundedBuckets = {
    attentionBytes: Math.round(anatomyAttentionRaw),
    denseMlpBytes: Math.round(anatomyDenseMlpRaw),
    routedExpertBytes: Math.round(anatomyRoutedRaw),
    eplbRedundantBytes: Math.round(anatomyEplbRaw),
    sharedExpertBytes: Math.round(anatomySharedRaw),
    embedLmHeadBytes: Math.round(embedLmHeadRaw),
    normRouterBytes: Math.round(anatomyNormRouterRaw),
    quantScaleBytes: Math.round(residentScaleBytes + anatomyMxScaleRaw + standaloneDraftScaleExtra),
    nzPaddingBytes: nzPoint,
    engramNpuBytes: engramNpuWeightBytesPerRank,
    specDraftBytes: Math.round(specDraftPureRaw),
  };
  const hbmBucketSum =
    roundedBuckets.attentionBytes +
    roundedBuckets.denseMlpBytes +
    roundedBuckets.routedExpertBytes +
    roundedBuckets.eplbRedundantBytes +
    roundedBuckets.sharedExpertBytes +
    roundedBuckets.embedLmHeadBytes +
    roundedBuckets.normRouterBytes +
    roundedBuckets.quantScaleBytes +
    roundedBuckets.nzPaddingBytes +
    roundedBuckets.engramNpuBytes +
    roundedBuckets.specDraftBytes +
    visionWeightBytes;
  const roundingDelta = pointBytes - hbmBucketSum;
  if (roundingDelta !== 0) {
    const bucketKeys = [
      "routedExpertBytes",
      "denseMlpBytes",
      "attentionBytes",
      "embedLmHeadBytes",
      "sharedExpertBytes",
      "specDraftBytes",
      "eplbRedundantBytes",
      "quantScaleBytes",
      "normRouterBytes",
      "engramNpuBytes",
      "nzPaddingBytes",
    ] as const;
    let largestKey: (typeof bucketKeys)[number] = "attentionBytes";
    let largestVal = -1;
    for (const k of bucketKeys) {
      if (roundedBuckets[k] > largestVal) {
        largestVal = roundedBuckets[k];
        largestKey = k;
      }
    }
    roundedBuckets[largestKey] = Math.max(0, roundedBuckets[largestKey] + roundingDelta);
  }

  let specDraftDetail: SpecDraftWeightDetail | undefined;
  if (specDraftMeta) {
    const draftNzBytes =
      specDraftMeta.mode === "standalone_draft"
        ? standaloneDraftNzPointExtra
        : mainNzApplied
          ? Math.round(specDraftNzTargetRaw * 0.014)
          : 0;
    const draftPureBytes = roundedBuckets.specDraftBytes;
    const draftScaleBytes = Math.round(specDraftScaleRaw);
    specDraftDetail = {
      mode: specDraftMeta.mode,
      label: specDraftMeta.label,
      layerCount: specDraftMeta.layerCount,
      pureWeightBytes: draftPureBytes,
      scaleBytes: draftScaleBytes,
      nzBytes: draftNzBytes,
      totalDeltaBytes: draftPureBytes + draftScaleBytes + draftNzBytes,
      evidenceNote: specDraftMeta.evidenceNote,
    };
  }

  let mixedPrecisionDetail: MixedPrecisionRecalcDetail | undefined;
  if (quantPrecisionMap && !skipUniformDelta && recalculatedModuleCount > 0) {
    const uniformBaseline = computeWeightsPerRank({
      ...params,
      quantPrecisionMap: undefined,
      skipUniformDelta: true,
    });
    const byteDeltaVsUniform = pointBytes - uniformBaseline.pointBytes;
    const scaleByteDeltaVsUniform = roundedBuckets.quantScaleBytes - uniformBaseline.anatomy.quantScaleBytes;
    const sign = byteDeltaVsUniform >= 0 ? "+" : "";
    const deltaGiB = (byteDeltaVsUniform / GIB).toFixed(3);
    mixedPrecisionDetail = {
      applied: true,
      recalculatedLayerCount,
      recalculatedModuleCount,
      floatFallbackModuleCount,
      defaultAssumedLayerCount,
      byteDeltaVsUniform,
      scaleByteDeltaVsUniform,
      summary: `已按 quant_model_description.json 重算 ${recalculatedLayerCount} 层（${recalculatedModuleCount} 个模块，其中 ${floatFallbackModuleCount} 个回退 FLOAT 2B），相对均匀量化 ${sign}${deltaGiB} GiB${defaultAssumedLayerCount > 0 ? `（其余 ${defaultAssumedLayerCount} 层沿用默认 ${weightPrecision}）` : ""}。`,
    };
  }

  const isSkeletonEstimate = spec.id.startsWith("skeleton-");
  const capTag = (tag: CalcEvidenceLevel): CalcEvidenceLevel => (isSkeletonEstimate ? "I" : tag);
  const anatomy: WeightAnatomyBreakdown = {
    ...roundedBuckets,
    ...(visionWeightBytes > 0 ? { visionEncoderBytes: visionWeightBytes } : {}),
    ...(sfaProjectionBytes ? { sfaProjectionBytes } : {}),
    engramHostDramBytes: engramHostDramBytesPerNode,
    totalPointBytes: pointBytes,
    ...(specDraftDetail ? { specDraftDetail } : {}),
    ...(mixedPrecisionDetail ? { mixedPrecisionDetail } : {}),
    evidenceTags: {
      attentionBytes: capTag("C"),
      denseMlpBytes: capTag("C"),
      routedExpertBytes: capTag("C"),
      eplbRedundantBytes: capTag(safeRedundantExperts > 0 ? "D" : "C"),
      sharedExpertBytes: capTag("C"),
      embedLmHeadBytes: capTag("C"),
      normRouterBytes: capTag("C"),
      quantScaleBytes: capTag("C"),
      nzPaddingBytes: capTag("D"),
      engramNpuBytes: capTag("C"),
      specDraftBytes: capTag(specDraftEvidence),
      ...(visionWeightBytes > 0 ? { visionEncoderBytes: capTag("C") } : {}),
      engramHostDramBytes: capTag("C"),
    },
  };

  const notes: string[] = [];
  if (isNativeFloat(weightPrecision)) {
    notes.push(
      getWeightPrecisionSpec(weightPrecision).displayLabel +
        (native?.mxScaleElemBytes ? "，每 32 个元素共享 1 B E8M0。" : "，无共享尺度。") +
        "词表、归一化与路由保持浮点。",
    );
  } else if (isFp8Mxfp8) {
    notes.push(
      "Ascend 950 加载期将原生分块 FP8 重分组为 MXFP8（33/32 = 1.03125 B/elem）；词表/norm/router 保持 BF16。",
    );
  } else if (isStaticW8a8NoMoe && moeInfo.isMoe) {
    notes.push(
      "v0.34.0 静态 W8A8（w8a8_static.py）仅注册于 linear 层：仅注意力与稠密 MLP 按 INT8+scale 计费，MoE 路由/共享专家保持 FP16/BF16（2 B/elem，不加 MoE INT8 scale）；如需压缩专家请改用 w8a8_dynamic。",
    );
  } else if (isInt8Quant || isW4a8) {
    notes.push(
      "线性投影与专家权重按量化位宽计（含逐通道/分组 scale）；embed_tokens、lm_head、norm 与 MoE router 保持 FP16/BF16。",
    );
  }
  if (sfaProjectionBytes > 0)
    notes.push(
      `静态 W8A8 的稀疏注意力融合投影（MLAPO）额外常驻 ${(sfaProjectionBytes / MIB).toFixed(1)} MiB，已计入注意力权重。矩阵按 TP 分片和复制关系核算，未重复加入单步读取。`,
    );
  if (draftRotationBytes > 0)
    notes.push(
      `MTP 加载未切分的 QuaRot 旋转矩阵，每 rank 计入 ${(draftRotationBytes / 2 ** 20).toFixed(1)} MiB。`,
    );
  if (isW4a8 && quantGroupSize === 0) {
    notes.push(
      "W4A8 按通道估算加载后的常驻开销。每个输出通道的缩放、偏移与归并偏置在专家中计 16 B，在 INT4 线性层中计 20 B。未含加载瞬时副本和可选 MegaMoE 副本。",
    );
  }
  if (moeInfo.isMoe && enableEp && safeRedundantExperts > 0 && anatomy.eplbRedundantBytes > 0) {
    notes.push(
      `EPLB 冗余专家（num_redundant_experts=${safeRedundantExperts}）：每卡额外常驻 ${(anatomy.eplbRedundantBytes / GIB).toFixed(2)} GiB 副本权重（不含动态搬运单层接收区）；单步激活权重仍按逻辑 top-k 计算。`,
    );
  } else if (moeInfo.isMoe && enableEp && (enableEplb || dynamicEplb)) {
    notes.push("EPLB 已启用（num_redundant_experts=0，仅做专家换位均衡，无常驻冗余副本权重）。");
  }
  if (moeInfo.isMoe && effectiveSharedExpertDp) {
    notes.push(
      "enable_shared_expert_dp=true（EP+TP>1 生效）：共享专家权重按每卡全量复制（不按 TP 切分），免去共享分支跨 TP 规约通信。",
    );
  }
  if (spec.engram?.enabled && tableMemory) {
    const name = spec.engram.kind === "ple" ? "PLE" : "Engram";
    const where = resolvedEngramCpuOffload
      ? tableMemory.shared
        ? "主机内存，节点内共享"
        : "主机内存，按本地分片占用"
      : "NPU 常驻";
    const assumption = tableMemory.assumed ? "。未声明精度的词表按配置默认字宽估算" : "";
    notes.push(
      `${name} ${spec.engram.layerIds.length} 层，${tableMemory.formats.join("/").toUpperCase()}，${where}（dp_shared_memory=${tableMemory.shared}）。主机内存最高 ${(engramHostDramBytesPerNode / GIB).toFixed(2)} GiB/节点，本段 NPU 额外常驻 ${(engramNpuWeightBytesPerRank / GIB).toFixed(2)} GiB/逻辑卡${assumption}。`,
    );
  }
  if (specDraftDetail) {
    notes.push(
      `${specDraftDetail.label}：本段单卡额外常驻 ${(specDraftDetail.totalDeltaBytes / GIB).toFixed(2)} GiB（纯权重 ${(specDraftDetail.pureWeightBytes / GIB).toFixed(2)} GiB + Scale ${(specDraftDetail.scaleBytes / MIB).toFixed(1)} MiB + NZ ${(specDraftDetail.nzBytes / MIB).toFixed(1)} MiB）；${specDraftDetail.evidenceNote}`,
    );
  }
  if (visionStageLedger && visionWeightBytes > 0) {
    notes.push(
      `多模态视觉编码器（ViT + Merger/DeepStack）：PP0 单卡额外常驻 ${(visionWeightBytes / MIB).toFixed(1)} MiB 浮点权重（总参 ${(visionStageLedger.totalVisionParams / 1e6).toFixed(1)}M）；${visionStageLedger.evidenceNote}`,
    );
  }
  if (mixedPrecisionDetail) {
    notes.push(mixedPrecisionDetail.summary);
  }
  if (nzApplied) {
    notes.push("FRACTAL_NZ 分块重排引入 [1.00×, 1.03×] 对齐填充区间。");
  } else {
    notes.push("weight_nz_mode=1 下 BF16/FP16 保持 ND 布局，无 NZ 对齐膨胀。");
  }

  const totalParams = analyzeParams(spec).total;
  // A per-tensor quant_model_description may run the GEMMs in a native-float tier
  // even when the nominal top-level precision is BF16 / W8A8. Only A5 executes them
  // natively (other families are blocked by calc-native-float-requires-a5).
  const mapNative =
    !native && card.family === "A5" ? quantMapNativeFloats(quantPrecisionMap).dominant : undefined;
  if (mapNative) {
    effectiveWeightPrecision = `${mapNative} (quant_model_description)`;
  }
  const formula =
    `总参 ${(totalParams / 1e9).toFixed(2)}B → 单卡分片 (TP=${tpSize}, PP=${ppSize}${safePcp > 1 ? `, 词表按 TP × PCP=${vocabShards} 切分` : ""}${safeDp > 1 && !enableEp && moeInfo.isMoe ? `, DP=${safeDp}(MoE展平)` : ""}${enableEp ? `, EP=${epWorldSize}` : ""}${spec.engram?.enabled ? (resolvedEngramCpuOffload ? ", Engram=Host DRAM" : `, ETP=${engramEtpSize}`) : ""}), ` +
    `有效精度 ${effectiveWeightPrecision}${nzApplied ? ", FRACTAL_NZ [1.00×, 1.03×]" : ", ND"}`;

  return {
    lowBytes,
    pointBytes,
    highBytes,
    residentScaleBytes: Math.round(residentScaleBytes),
    activeScaleBytes: Math.round(activeScaleBytes),
    activeWeightBytesPerRank,
    decodeWeights: {
      embedding: inputVocab?.prof ?? null,
      localVocabRows: Math.ceil(localVocabRows),
      outputBytes: (outputVocab?.bytes ?? 0) + stageFinalNormRaw,
      layers: rankLayers.map((c, i) => ({
        index: activeStage.layers[i]!.index,
        alwaysBytes:
          c.activeNonQuantBytes + c.activeQuantWeightBytes + c.activeScaleBytes - c.activeRoutedBytes,
        routedBytes: c.routedReadBytes,
      })),
    },
    effectiveWeightPrecision,
    effectiveLinearElemBytes: mapNative ? nativeProfile(mapNative).elemBytes : quantElemBytes,
    ...(mapNative ? { gemmNativeFloat: mapNative } : {}),
    nzApplied,
    engramNpuWeightBytesPerRank,
    engramHostDramBytesPerNode,
    engramEtpSize,
    engramActuallyShared: tableMemory?.shared ?? false,
    anatomy,
    formula,
    notes,
  };
}

export function selectBottleneckPpStage(params: {
  sfaPath: Pick<Parameters<typeof retainedSfaProjections>[4], "enabled" | "plainKv" | "consumer">;
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  version: RuleVersion;
  weightPrecision: WeightPrecision;
  weightNzMode: 0 | 1 | 2;
  tpSize: number;
  ppSize: number;
  dpSize: number;
  dpLocalSize?: number;
  pcpSize: number;
  dcpSize: number;
  epWorldSize: number;
  enableEp: boolean;
  enableSharedExpertDp?: boolean;
  enableEplb?: boolean;
  dynamicEplb?: boolean;
  numRedundantExperts?: number;
  engramCpuOffload: boolean;
  engramDpSharedMemory?: boolean;
  useV2ModelRunner?: boolean;
  kvElemBytes: number;
  kvCacheDtype?: KvCacheDtype | undefined;
  effectiveBlockSize: number;
  maxModelLen: number;
  maxNumSeqs: number;
  maxNumBatchedTokens?: number;
  numSpecTokens: number;
  speculativeMethod?: string | undefined;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  quantPrecisionMap?: QuantPrecisionMap | undefined;
  draftModelSpec?: ModelSpec | undefined;
  draftWeightPrecision?: WeightPrecision | undefined;
  includeVisionEncoder?: boolean;
  visionReferenceImageEdge?: number;
  visionEcCacheBudgetTokens?: number;
}): {
  stage: ContiguousPpStage;
  w: WeightBreakdownResult;
  kvState: PerRankKvAndStateResult;
  allStages: ReadonlyArray<{
    stage: ContiguousPpStage;
    w: WeightBreakdownResult;
    kvState: PerRankKvAndStateResult;
  }>;
} {
  const {
    spec,
    card,
    version,
    weightPrecision,
    weightNzMode,
    tpSize,
    ppSize,
    dpSize,
    dpLocalSize,
    pcpSize,
    dcpSize,
    epWorldSize,
    enableEp,
    enableSharedExpertDp,
    enableEplb,
    dynamicEplb,
    numRedundantExperts,
    engramCpuOffload,
    engramDpSharedMemory,
    useV2ModelRunner,
    kvElemBytes,
    effectiveBlockSize,
    maxModelLen,
    maxNumSeqs,
    maxNumBatchedTokens,
    numSpecTokens,
    speculativeMethod,
    speculativeConfig,
    quantPrecisionMap,
    draftModelSpec,
    draftWeightPrecision,
    includeVisionEncoder,
    visionReferenceImageEdge,
    visionEcCacheBudgetTokens,
  } = params;
  const safeDcp = Math.max(1, dcpSize);
  const virtualBlockTokens = effectiveBlockSize * safeDcp;
  const kvFactor = card.halvesKvForWorkspace ? 2 : 1;
  const stages = getContiguousPpStages(spec, ppSize);

  const evaluated = stages.map((stage) => {
    const w = computeWeightsPerRank({
      sfaPath: {
        ...params.sfaPath,
        family: card.family,
        pcp: pcpSize,
        dcp: dcpSize,
        budget: maxNumBatchedTokens ?? Infinity,
      },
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
      epWorldSize,
      enableEp,
      ...(enableSharedExpertDp !== undefined ? { enableSharedExpertDp } : {}),
      ...(enableEplb !== undefined ? { enableEplb } : {}),
      ...(dynamicEplb !== undefined ? { dynamicEplb } : {}),
      ...(numRedundantExperts !== undefined ? { numRedundantExperts } : {}),
      engramCpuOffload,
      ...(engramDpSharedMemory !== undefined ? { engramDpSharedMemory } : {}),
      numSpecTokens,
      ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
      ...(speculativeConfig !== undefined ? { speculativeConfig } : {}),
      ...(quantPrecisionMap !== undefined ? { quantPrecisionMap } : {}),
      ...(draftModelSpec !== undefined ? { draftModelSpec } : {}),
      ...(draftWeightPrecision !== undefined ? { draftWeightPrecision } : {}),
      ...(includeVisionEncoder ? { includeVisionEncoder: true } : {}),
      ...(params.sfaPath.consumer ? { kvConsumer: true } : {}),
      ...(visionReferenceImageEdge !== undefined ? { visionReferenceImageEdge } : {}),
      ...(visionEcCacheBudgetTokens !== undefined ? { visionEcCacheBudgetTokens } : {}),
      stage,
    });
    const kvState = computePerRankKvAndState({
      stateShards: linearShards(spec, version, tpSize, pcpSize),
      spec,
      tpSize,
      ppSize,
      dcpSize,
      kvElemBytes,
      kvCacheDtype: params.kvCacheDtype,
      maxNumSeqs,
      numSpecTokens,
      ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
      stageLayers: stage.layers,
      hardwareFamily: card.family,
      effectiveBlockSize,
      maxModelLen,
      ...(maxNumBatchedTokens !== undefined ? { maxNumBatchedTokens } : {}),
      ...(useV2ModelRunner !== undefined ? { useV2ModelRunner } : {}),
    });
    const kvBytesPerBlock =
      kvState.explicitPoolBytesPerBlock ??
      Math.round(
        kvState.localMainKvBytesPerSlot * effectiveBlockSize +
          kvState.perTokenIndexerKvBytes * virtualBlockTokens,
      );
    const blocksPerMaxSeq =
      kvBytesPerBlock > 0 ? admissionBlocks(kvState, maxModelLen, virtualBlockTokens) : 0;
    const minPagedKvBytes = blocksPerMaxSeq > 0 ? (blocksPerMaxSeq + 1) * kvBytesPerBlock : 0;
    const stageVisionRuntimeBytes =
      stage.stageIndex === 0 && includeVisionEncoder && !params.sfaPath.consumer && spec.visionSpec
        ? (() => {
            const vl = computeVisionEncoderLedger(spec.visionSpec, {
              includeInBudget: true,
              skippedForDecodePool: false,
              tpSize,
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
    const demandBytes =
      w.pointBytes +
      stageVisionRuntimeBytes +
      kvFactor * (kvState.totalFixedLinearStateBytes + minPagedKvBytes);
    return { stage, w, kvState, demandBytes };
  });

  let best = evaluated[0]!;
  for (const cand of evaluated) {
    if (cand.demandBytes > best.demandBytes) {
      best = cand;
    }
  }
  return {
    stage: best.stage,
    w: best.w,
    kvState: best.kvState,
    allStages: evaluated,
  };
}
