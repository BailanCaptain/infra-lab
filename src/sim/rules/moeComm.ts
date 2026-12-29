import {
  type CouplingCheckInput,
  DEFAULT_RULE_VERSION,
  isV034OrMain,
  type RuleVersion,
  VERIFIED_COMMITS,
} from "./types";

export type MoeCommMethod = "ALLGATHER" | "MC2" | "FUSED_MC2" | "ALLTOALL";

export interface Mc2CapacityResult {
  version: RuleVersion;
  maxNumTokens: number;
  numTokensPerTpRank: number;
  perRankLimit: number;
  mc2TokensCapacity: number;
  dispatchV2TokensCapacity?: number;
  usedMegaMoeLimit: boolean;
  usedDecodeRequestShapes: boolean;
  sources: readonly string[];
}

export interface MoeCommSelectionResult {
  version: RuleVersion;
  method: MoeCommMethod | null;
  reason: string;
  mc2TokensCapacity: number | null;
  fusedMc2SilentlyReset: boolean;
  usedWorldSizeAcrossDpBug: boolean;
  sources: readonly string[];
}

const MEGA_MOE_TOKENS_PER_RANK_LIMIT = 16384;
const RFORK_MEGA_MOE_TOKENS_PER_RANK_LIMIT = 4096;
const MC2_TOKENS_PER_RANK_LIMIT = 512;

function isMegaMoeRequested(val: CouplingCheckInput["enableFusedMc2"], version: RuleVersion): boolean {
  if (version === "rfork") return false;
  if (isV034OrMain(version)) return val === 2 || val === 3;
  return val === 2;
}

function isFusedMc2Requested(val: CouplingCheckInput["enableFusedMc2"], version: RuleVersion): boolean {
  if (version === "rfork") return val === 1;
  if (isV034OrMain(version)) return val === 1 || val === 2 || val === 3;
  return val === 1 || val === 2;
}

const A5_DRAFT_MEGAMOE_ALLOWED_NORMALIZED = new Set([
  "w4a4mxfp",
  "w4a4mxfp4",
  "mxfp4",
  "w4a8mxfp",
  "w4a8mxfp4",
  "w4a8mxfp8",
  "w8a8mxfp",
  "w8a8mxfp8",
  "mxfp8",
]);

function isA5DraftMegaMoeQuantAllowed(draftMoeQuantType: string | undefined): boolean {
  if (!draftMoeQuantType) return false;
  const normalized = draftMoeQuantType.toLowerCase().replace(/[_-\s]/g, "");
  return A5_DRAFT_MEGAMOE_ALLOWED_NORMALIZED.has(normalized);
}

function isA2UnsupportedQuantForMegaMoe(input: CouplingCheckInput): boolean {
  if (input.quantMethod === "fp8") return true;
  const raw = `${input.quantScheme ?? ""} ${input.draftMoeQuantType ?? ""}`.toLowerCase();
  return /mxfp|hif8|hifloat8/.test(raw);
}

function isMegaMoeModelAndConfigValid(input: CouplingCheckInput, epWorldSize: number): boolean {
  if (input.isMegaMoeSupportedByConfig === false) return false;
  if (input.isLoraEnabled) return false;
  if (epWorldSize <= 1) return false;
  if (input.numExperts !== undefined && input.numExperts % epWorldSize !== 0) return false;
  if (input.numExpertsPerTok !== undefined && (input.numExpertsPerTok < 1 || input.numExpertsPerTok > 16)) {
    return false;
  }
  const family = input.hardwareFamily ?? "A3";
  if (family === "A2" && isA2UnsupportedQuantForMegaMoe(input)) return false;
  return true;
}

export function isMegaMoeActive(input: CouplingCheckInput, version: RuleVersion): boolean {
  if (version === "rfork") {
    // rfork@3284850b:vllm_ascend/ascend_forward_context.py#L86 hardcodes use_cann_megamoe -> False
    return false;
  }
  const family = input.hardwareFamily ?? "A3";
  if (family !== "A2" && family !== "A3" && family !== "A5") return false;
  if (family === "A2" && input.enableFusedMc2 === 3) return false;
  if (!input.isMoe || !input.enableExpertParallel) return false;
  if (!isMegaMoeRequested(input.enableFusedMc2, version)) return false;
  if (input.isMegaMoeSupportedByModel === false) return false;
  if (input.cannOpsTransformerAvailable === false) return false;

  const tp = Math.max(1, input.tpSize ?? 1);
  const dp = Math.max(1, input.dpSize ?? 1);
  const pcp = Math.max(1, input.pcpSize ?? 1);
  const epWorldSize = tp * dp * pcp;
  if (epWorldSize > 64 || !isMegaMoeModelAndConfigValid(input, epWorldSize)) return false;

  if (family === "A5" && input.isDraftModel && !isA5DraftMegaMoeQuantAllowed(input.draftMoeQuantType)) {
    return false;
  }

  return true;
}

export function isFusedMc2SilentlyReset(input: CouplingCheckInput, version: RuleVersion): boolean {
  if (version === "rfork") return false;
  const family = input.hardwareFamily ?? "A3";
  if (family !== "A2" && family !== "A3" && family !== "A5") return false;
  if (family === "A2" && input.enableFusedMc2 === 3) return false;
  if (!isMegaMoeRequested(input.enableFusedMc2, version)) return false;
  if (input.cannOpsTransformerAvailable === false) return false;
  if (input.isMegaMoeSupportedByModel === false) return false;
  if (input.isMegaMoeSupportedByConfig === false) return true;
  if (!input.isMoe || !input.enableExpertParallel) return false;
  const tp = Math.max(1, input.tpSize ?? 1);
  const dp = Math.max(1, input.dpSize ?? 1);
  const pcp = Math.max(1, input.pcpSize ?? 1);
  const epWorldSize = tp * dp * pcp;
  return !isMegaMoeModelAndConfigValid(input, epWorldSize);
}

export function calculateMc2TokensCapacity(
  input: CouplingCheckInput,
  version: RuleVersion = DEFAULT_RULE_VERSION,
): Mc2CapacityResult {
  const tp = Math.max(1, input.tpSize ?? 1);
  const pcp = Math.max(1, input.pcpSize ?? 1);
  const dcp = Math.max(1, input.dcpSize ?? 1);
  const maxBatched = input.maxNumBatchedTokens ?? 2048;
  const maxNumSeqs = input.maxNumSeqs ?? 256;
  const uniformDecodeQueryLen = input.uniformDecodeQueryLen ?? 1 + (input.numSpecTokens ?? 0);

  const useMegaMoe = isMegaMoeActive(input, version);
  const effectiveFusedMc2 =
    isFusedMc2Requested(input.enableFusedMc2, version) && !isFusedMc2SilentlyReset(input, version);
  const cudagraphDisabledByMode = input.enforceEager === true || input.cudagraphMode === "NONE";
  const cudagraphCaptureEnabled =
    !cudagraphDisabledByMode &&
    (input.cudagraphCaptureSizes === undefined ? true : input.cudagraphCaptureSizes.length > 0);

  let maxNumTokens: number;
  let usedDecodeRequestShapes = false;

  if (input.enablePrefillMc2 || useMegaMoe) {
    if (isV034OrMain(version) && pcp > 1) {
      let maxReplicatedQuery = 1 + (input.numSpecTokens ?? 0);
      if (dcp > 1) {
        maxReplicatedQuery = Math.max(maxReplicatedQuery, 3 * pcp - 1);
      }
      const replicatedTokens = Math.min(maxBatched, maxNumSeqs * maxReplicatedQuery);
      const remainingTokens = maxBatched - replicatedTokens;
      let profileTokens = Math.min(
        maxBatched,
        replicatedTokens + Math.ceil(remainingTokens / pcp) + 2 * maxNumSeqs,
      );
      if (
        !cudagraphDisabledByMode &&
        (input.cudagraphMode === "PIECEWISE" || input.cudagraphMode === "FULL_AND_PIECEWISE")
      ) {
        const prefillCaptureFloor =
          input.maxPrefillCudagraphCaptureTokens ??
          input.maxCudagraphCaptureSize ??
          (input.cudagraphCaptureSizes && input.cudagraphCaptureSizes.length > 0
            ? Math.max(...input.cudagraphCaptureSizes)
            : 0);
        profileTokens = Math.max(profileTokens, prefillCaptureFloor);
      }
      maxNumTokens = profileTokens;
    } else {
      maxNumTokens = maxBatched;
    }
  } else if (
    isV034OrMain(version) &&
    cudagraphCaptureEnabled &&
    input.decodeCudagraphCaptureRequestSizes &&
    input.decodeCudagraphCaptureRequestSizes.length > 0
  ) {
    usedDecodeRequestShapes = true;
    const prefillCap = input.maxPrefillCudagraphCaptureTokens ?? 0;
    const decodeMaxTokens =
      input.maxDecodeCudagraphCaptureTokens && input.maxDecodeCudagraphCaptureTokens > 0
        ? Math.min(maxBatched, input.maxDecodeCudagraphCaptureTokens)
        : maxBatched;
    const decodeFromShapes = input.decodeCudagraphCaptureRequestSizes.reduce((acc, shape) => {
      const q = Math.max(1, shape.queryLen);
      const limit = Math.min(shape.numReqs, Math.floor(decodeMaxTokens / q));
      if (limit < 1) return acc;
      return Math.max(acc, limit * q);
    }, 0);
    maxNumTokens = Math.max(prefillCap, decodeFromShapes);
  } else if (cudagraphCaptureEnabled && input.maxCudagraphCaptureSize !== undefined) {
    maxNumTokens = input.maxCudagraphCaptureSize;
  } else if (
    cudagraphCaptureEnabled &&
    input.cudagraphCaptureSizes &&
    input.cudagraphCaptureSizes.length > 0
  ) {
    maxNumTokens = Math.max(...input.cudagraphCaptureSizes);
  } else {
    maxNumTokens = maxNumSeqs * uniformDecodeQueryLen;
  }

  const rawPerRank = Math.ceil(maxNumTokens / tp);
  const megaLimit =
    version === "rfork" ? RFORK_MEGA_MOE_TOKENS_PER_RANK_LIMIT : MEGA_MOE_TOKENS_PER_RANK_LIMIT;
  const perRankLimit = effectiveFusedMc2 && useMegaMoe ? megaLimit : MC2_TOKENS_PER_RANK_LIMIT;
  const numTokensPerTpRank = Math.min(rawPerRank, perRankLimit);
  const mc2TokensCapacity = numTokensPerTpRank * tp;

  let dispatchV2TokensCapacity: number | undefined;
  if (version === "rfork" && isFusedMc2Requested(input.enableFusedMc2, version)) {
    let dispatchV2MaxTokens: number;
    if (cudagraphCaptureEnabled && input.maxCudagraphCaptureSize !== undefined) {
      dispatchV2MaxTokens = input.maxCudagraphCaptureSize;
    } else if (
      cudagraphCaptureEnabled &&
      input.cudagraphCaptureSizes &&
      input.cudagraphCaptureSizes.length > 0
    ) {
      dispatchV2MaxTokens = Math.max(...input.cudagraphCaptureSizes);
    } else {
      dispatchV2MaxTokens = maxNumSeqs * uniformDecodeQueryLen;
    }
    const dispatchV2PerRank = Math.min(Math.ceil(dispatchV2MaxTokens / tp), MC2_TOKENS_PER_RANK_LIMIT);
    dispatchV2TokensCapacity = dispatchV2PerRank * tp;
  }

  const sources =
    version === "main"
      ? [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_forward_context.py#L240-L302`,
          `vllm@${VERIFIED_COMMITS.vllmMainVerified}:vllm/config/compilation.py#L53-L67`,
        ]
      : version === "rfork"
        ? [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_forward_context.py#L253-L296`]
        : [
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_forward_context.py#L37-L39`,
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_forward_context.py#L240-L303`,
            `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/compilation.py#L54-L68`,
          ];

  const result: Mc2CapacityResult = {
    version,
    maxNumTokens,
    numTokensPerTpRank,
    perRankLimit,
    mc2TokensCapacity,
    usedMegaMoeLimit: effectiveFusedMc2 && useMegaMoe,
    usedDecodeRequestShapes,
    sources,
  };
  if (dispatchV2TokensCapacity !== undefined) {
    result.dispatchV2TokensCapacity = dispatchV2TokensCapacity;
  }
  return result;
}

export function selectMoeCommMethod(
  input: CouplingCheckInput,
  version: RuleVersion = DEFAULT_RULE_VERSION,
): MoeCommSelectionResult {
  const family = input.hardwareFamily ?? "A3";
  const tp = Math.max(1, input.tpSize ?? 1);
  const dp = Math.max(1, input.dpSize ?? 1);
  const pp = Math.max(1, input.ppSize ?? 1);
  const pcp = Math.max(1, input.pcpSize ?? 1);
  const epWorldSize = tp * dp * pcp;
  const worldSizeAcrossDp = epWorldSize * pp;

  if (!input.isMoe) {
    const sources =
      version === "main"
        ? [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_forward_context.py#L414-L433`]
        : version === "rfork"
          ? [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_forward_context.py#L449-L481`]
          : [
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_forward_context.py#L414-L433`,
            ];
    return {
      version,
      method: null,
      reason: "当前为非 MoE 模型，不适用 MoE 专家通信策略。",
      mc2TokensCapacity: null,
      fusedMc2SilentlyReset: false,
      usedWorldSizeAcrossDpBug: false,
      sources,
    };
  }

  if (!input.enableExpertParallel || epWorldSize === 1) {
    const sources =
      version === "main"
        ? [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_forward_context.py#L438-L439`]
        : version === "rfork"
          ? [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_forward_context.py#L486-L487`]
          : [
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_forward_context.py#L438-L439`,
            ];
    return {
      version,
      method: "ALLGATHER",
      reason: "未启用专家并行或 ep_world_size == 1，走 ALLGATHER。",
      mc2TokensCapacity: null,
      fusedMc2SilentlyReset: false,
      usedWorldSizeAcrossDpBug: false,
      sources,
    };
  }

  if (input.isLoraEnabled) {
    const sources =
      version === "main"
        ? [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_forward_context.py#L440-L445`]
        : version === "rfork"
          ? [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_forward_context.py#L488-L493`]
          : [
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_forward_context.py#L440-L445`,
            ];
    return {
      version,
      method: "ALLTOALL",
      reason: "启用 LoRA 且开启 EP 时强制回退到 ALLTOALL。",
      mc2TokensCapacity: null,
      fusedMc2SilentlyReset: false,
      usedWorldSizeAcrossDpBug: false,
      sources,
    };
  }

  if (family === "310P") {
    const sources =
      version === "main"
        ? [
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/device/hardware_profile.py#L485`,
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_forward_context.py#L446-L447`,
          ]
        : version === "rfork"
          ? [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_forward_context.py#L505-L506`]
          : [
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/device/hardware_profile.py#L485`,
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_forward_context.py#L446-L447`,
            ];
    return {
      version,
      method: "ALLGATHER",
      reason: "Ascend 310P 采用 MoECommPolicy.ALLGATHER，始终选择 ALLGATHER。",
      mc2TokensCapacity: null,
      fusedMc2SilentlyReset: false,
      usedWorldSizeAcrossDpBug: false,
      sources,
    };
  }

  const capacityInfo = calculateMc2TokensCapacity(input, version);
  const capacity = capacityInfo.mc2TokensCapacity;
  const numTokens = input.numTokens;
  const withinCapacity = numTokens === undefined || numTokens <= capacity;
  const fusedReset = isFusedMc2SilentlyReset(input, version);
  const effectiveFusedMc2 = isFusedMc2Requested(input.enableFusedMc2, version) && !fusedReset;

  if (family === "A2") {
    const numExperts = input.numExperts ?? 64;
    if (version === "rfork" && numExperts > 512) {
      return {
        version,
        method: "ALLGATHER",
        reason: "rfork A2 策略在 num_experts > 512 时回退到 ALLGATHER。",
        mc2TokensCapacity: capacity,
        fusedMc2SilentlyReset: fusedReset,
        usedWorldSizeAcrossDpBug: false,
        sources: [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_forward_context.py#L332-L333`],
      };
    }
    const sources =
      version === "main"
        ? [
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/device/hardware_profile.py#L437-L453`,
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_forward_context.py#L326-L351`,
          ]
        : version === "rfork"
          ? [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_forward_context.py#L322-L340`]
          : [
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/device/hardware_profile.py#L437-L453`,
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_forward_context.py#L326-L351`,
            ];
    if (isV034OrMain(version)) {
      if (isMegaMoeActive(input, version)) {
        return {
          version,
          method: "FUSED_MC2",
          reason: `A2 启用 MegaMoe (enable_fused_mc2=${input.enableFusedMc2}) 且 1 < ep=${epWorldSize} <= 64，选择 FUSED_MC2（单 rank 上限 16384）。`,
          mc2TokensCapacity: capacity,
          fusedMc2SilentlyReset: fusedReset,
          usedWorldSizeAcrossDpBug: false,
          sources,
        };
      }
      if (effectiveFusedMc2 && epWorldSize <= 32) {
        return {
          version,
          method: "FUSED_MC2",
          reason: `A2 走 dispatch_ffn_combine (enable_fused_mc2=${input.enableFusedMc2}) 且 ep=${epWorldSize} <= 32，选择 FUSED_MC2（单 rank 上限 512）。`,
          mc2TokensCapacity: capacity,
          fusedMc2SilentlyReset: fusedReset,
          usedWorldSizeAcrossDpBug: false,
          sources,
        };
      }
    }
    const expertsPerDevice = Math.floor(numExperts / epWorldSize);
    const method: MoeCommMethod =
      expertsPerDevice <= 24 && epWorldSize >= 16 && withinCapacity ? "MC2" : "ALLGATHER";
    return {
      version,
      method,
      reason:
        method === "MC2"
          ? `A2 按容量与专家密度判定：单卡专家数=${expertsPerDevice} <= 24、ep=${epWorldSize} >= 16 且未超 mc2_tokens_capacity (${capacity})，选择 MC2。`
          : `A2 按容量与专家密度回退 ALLGATHER（单卡专家数=${expertsPerDevice}，ep=${epWorldSize}，mc2_tokens_capacity=${capacity}）。`,
      mc2TokensCapacity: capacity,
      fusedMc2SilentlyReset: fusedReset,
      usedWorldSizeAcrossDpBug: false,
      sources,
    };
  }

  if (family === "A3") {
    const megaActive = isMegaMoeActive(input, version);
    const effectiveA3Capacity =
      version === "rfork" && effectiveFusedMc2 && capacityInfo.dispatchV2TokensCapacity !== undefined
        ? capacityInfo.dispatchV2TokensCapacity
        : capacity;
    const withinA3Capacity = numTokens === undefined || numTokens <= effectiveA3Capacity;
    let method: MoeCommMethod;
    let reason: string;
    if (megaActive) {
      method = "FUSED_MC2";
      reason = `A3 启用 MegaMoe (enable_fused_mc2=${input.enableFusedMc2}) 且 1 < ep=${epWorldSize} <= 64，选择 FUSED_MC2（单 rank 上限 16384）。`;
    } else if (effectiveFusedMc2 && epWorldSize <= 32) {
      method = "FUSED_MC2";
      reason = `A3 走 dispatch_ffn_combine (enable_fused_mc2=${input.enableFusedMc2}, _MEGA_MOE_SUPPORTED=False) 且 ep=${epWorldSize} <= 32，选择 FUSED_MC2（单 rank 上限 512）。`;
    } else if (withinA3Capacity) {
      method = "MC2";
      reason = `A3 未超 mc2_tokens_capacity (${effectiveA3Capacity})，选择 MC2。`;
    } else {
      method = "ALLTOALL";
      reason = `A3 超过 mc2_tokens_capacity (${numTokens} > ${effectiveA3Capacity})，回退 ALLTOALL。`;
    }
    const sources =
      version === "main"
        ? [
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/device/hardware_profile.py#L465`,
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_forward_context.py#L87-L97`,
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_forward_context.py#L354-L369`,
          ]
        : version === "rfork"
          ? [
              `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_forward_context.py#L84-L86`,
              `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_forward_context.py#L273-L290`,
              `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_forward_context.py#L412-L428`,
            ]
          : [
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/device/hardware_profile.py#L465`,
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_forward_context.py#L87-L97`,
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_forward_context.py#L354-L369`,
            ];
    return {
      version,
      method,
      reason,
      mc2TokensCapacity: effectiveA3Capacity,
      fusedMc2SilentlyReset: fusedReset,
      usedWorldSizeAcrossDpBug: false,
      sources,
    };
  }

  // Ascend A5 / 950: selector returns FUSED_MC2 whenever enable_fused_mc2 in {2,3} has package + passes model/config checks
  // (at EP <= 64 use_mega_moe=True invokes CANN MegaMoE; at EP > 64 selector still returns FUSED_MC2 and falls into FusedMC2CommImpl dispatch_ffn_combine)
  const a5FusedSelected =
    version !== "rfork" &&
    isMegaMoeRequested(input.enableFusedMc2, version) &&
    input.cannOpsTransformerAvailable !== false &&
    input.isMegaMoeSupportedByModel !== false &&
    isMegaMoeModelAndConfigValid(input, epWorldSize) &&
    !(input.isDraftModel && !isA5DraftMegaMoeQuantAllowed(input.draftMoeQuantType));
  if (a5FusedSelected) {
    const sources =
      version === "main"
        ? [
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/device/hardware_profile.py#L519`,
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_forward_context.py#L372-L390`,
          ]
        : [
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/device/hardware_profile.py#L518`,
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_forward_context.py#L372-L393`,
          ];
    return {
      version,
      method: "FUSED_MC2",
      reason:
        epWorldSize <= 64
          ? `A5/950 启用 MegaMoe (enable_fused_mc2=${input.enableFusedMc2}) 且满足模型/配置约束，选择 FUSED_MC2。`
          : `A5/950 启用融合 (enable_fused_mc2=${input.enableFusedMc2}) 且 ep=${epWorldSize} > 64，选路返回 FUSED_MC2（use_mega_moe=False，回落 dispatch_ffn_combine）。`,
      mc2TokensCapacity: capacity,
      fusedMc2SilentlyReset: fusedReset,
      usedWorldSizeAcrossDpBug: false,
      sources,
    };
  }

  const effectiveWorld = isV034OrMain(version) ? epWorldSize : worldSizeAcrossDp;
  const usedWorldSizeAcrossDpBug = !isV034OrMain(version) && pp > 1;
  const topK = input.numExpertsPerTok ?? 1;

  let method: MoeCommMethod;
  let reason: string;
  if (withinCapacity && effectiveWorld > 1) {
    method = "MC2";
    reason = `A5/950 未超 mc2_tokens_capacity (${capacity}) 且通信域 world=${effectiveWorld} > 1，选择 MC2。`;
  } else if (effectiveWorld <= topK) {
    method = "ALLGATHER";
    reason = `A5/950 通信域 world=${effectiveWorld} <= top_k=${topK}，选择 ALLGATHER。`;
  } else {
    method = "ALLTOALL";
    reason = `A5/950 超过容量上限 (${capacity}) 且 world=${effectiveWorld} > top_k=${topK}，选择 ALLTOALL。`;
  }

  const sources =
    version === "main"
      ? [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/device/hardware_profile.py#L519`,
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_forward_context.py#L372-L404`,
        ]
      : version === "rfork"
        ? [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_forward_context.py#L431-L446`]
        : [
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/device/hardware_profile.py#L518`,
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_forward_context.py#L372-L404`,
          ];

  return {
    version,
    method,
    reason,
    mc2TokensCapacity: capacity,
    fusedMc2SilentlyReset: fusedReset,
    usedWorldSizeAcrossDpBug,
    sources,
  };
}
