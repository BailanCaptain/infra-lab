import {
  HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB,
  type HcclMemoryEstimate,
} from "../../rules/hcclAccounting";
import { selectMoeCommMethod } from "../../rules/moeComm";
import type { CudaGraphMode, RuleVersion } from "../../rules/types";
import { executionCounts } from "../executionSchedule";
import { type GraphCapture, graphPoolTransfer } from "../graphCapture";
import { sfaProfilePeak } from "../profileActivation";
import { type ProfilePaths, profileDomains } from "../profileCommunication";
import { getPerRankKvHeadLayout } from "../rankProjections";
import { attnQDim, type ModelSpec, type QuantPrecisionMap } from "../types";
import { getMoeInfo, isExplicitMtpMethod } from "./presetsGate";
import { type AscendCalcCardSpec, GIB, MIB, type WeightPrecision } from "./types";

export * from "./q1Weights";

export function computeProfileRunTorchPeak(params: {
  graphCapture: GraphCapture;
  dcpSize: number;
  numSpecTokens: number;
  speculativeMethod: string | undefined;
  quantPrecisionMap: QuantPrecisionMap | undefined;
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  version: RuleVersion;
  weightPrecision: WeightPrecision;
  tpSize: number;
  ppSize: number;
  dpSize: number;
  pcpSize: number;
  enableEp: boolean;
  maxNumBatchedTokens: number;
  maxNumSeqs: number;
}): {
  paths: ProfilePaths | undefined;
  mc2TokensCapacity: number | null;
  lowBytes: number;
  pointBytes: number;
  highBytes: number;
  formula: string;
  notes: string[];
} {
  const {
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
  } = params;
  const T = Math.max(1, maxNumBatchedTokens);
  const H = spec.hidden;
  const moe = getMoeInfo(spec);
  const epWorld = enableEp ? dpSize * tpSize * pcpSize : 1;

  // Permutation-invariant per-layer activation peak across ALL layers (covers hybrid KDA+GQA & Dense+MoE stacks)
  let layerCombinedPeakBytes = 0;
  if (spec.layers.length === 0) {
    const fallbackAttn = T * (6 * H + 6 * (H / tpSize)) * 2;
    const fallbackFfn = 3 * T * ((4 * H) / tpSize) * 2;
    layerCombinedPeakBytes = fallbackAttn + fallbackFfn;
  } else {
    for (const layer of spec.layers) {
      const a = layer.attention;
      let layerHiddenAttn: number;
      if (a.kind === "linear_kda") {
        // KDA / GatedDeltaNet: Q/K projections (localKDim each) + V/Z(gate)/recurrent-out (localVDim each) + residual/norm
        const localKHeads = Math.max(1, Math.ceil((a.linearNumKeyHeads ?? a.numHeads) / tpSize));
        const localVHeads = Math.max(1, Math.ceil((a.linearNumValueHeads ?? a.numHeads) / tpSize));
        const localKDim = localKHeads * (a.linearKeyHeadDim ?? a.headDim);
        const localVDim = localVHeads * (a.linearValueHeadDim ?? a.headDim);
        layerHiddenAttn = T * (6 * H + 3 * localKDim + 3 * localVDim) * 2;
      } else {
        const qDimPerRank =
          a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined)
            ? Math.max(1, (a.numHeads / tpSize) * ((a.qkNopeHeadDim ?? 128) + (a.qkRopeHeadDim ?? 64)))
            : attnQDim(a) / tpSize;
        const kvDimPerRank = getPerRankKvHeadLayout(a, tpSize).localKvDim;
        layerHiddenAttn = T * (6 * H + 2 * qDimPerRank + 4 * kvDimPerRank) * 2;
      }

      let layerFfnPeak: number;
      if (layer.mlp.kind === "moe") {
        const routedTokens = (enableEp ? dpSize * pcpSize : 1) * T * layer.mlp.topK;
        const perRankRouted = enableEp
          ? Math.max(T, Math.ceil((routedTokens * 1.4) / epWorld))
          : routedTokens;
        const localMoeInter = enableEp
          ? layer.mlp.moeIntermediate
          : Math.max(1, Math.ceil(layer.mlp.moeIntermediate / (tpSize * dpSize * pcpSize)));
        layerFfnPeak = perRankRouted * (2 * localMoeInter + H) * 2;
      } else {
        layerFfnPeak = 3 * T * (layer.mlp.intermediate / tpSize) * 2;
      }
      layerCombinedPeakBytes = Math.max(layerCombinedPeakBytes, layerHiddenAttn + layerFfnPeak);
    }
  }

  const notes: string[] = [];
  let sparse: ReturnType<typeof sfaProfilePeak>;
  let mc2TokensCapacity: number | null = null;
  const paths: ProfilePaths | undefined = version === "rfork" ? undefined : { mc2: false, allToAll: false };
  if (moe.isMoe) {
    const path = {
      hardwareFamily: card.family,
      tpSize,
      ppSize,
      dpSize,
      pcpSize,
      isMoe: true,
      enableExpertParallel: enableEp,
      numExperts: moe.numExperts,
      numExpertsPerTok: moe.topK,
      maxNumBatchedTokens: T,
      maxNumSeqs,
      uniformDecodeQueryLen: 1 + params.numSpecTokens,
      ...(version !== "rfork" && params.graphCapture.sharedTokenLimit !== undefined
        ? { maxCudagraphCaptureSize: params.graphCapture.sharedTokenLimit }
        : {}),
    };
    const main = selectMoeCommMethod({ ...path, numTokens: T }, version);
    mc2TokensCapacity = main.mc2TokensCapacity;
    const warm = mc2TokensCapacity ?? 0;
    const preview =
      warm > 0 && warm < T ? selectMoeCommMethod({ ...path, numTokens: warm }, version).method : null;
    if (paths) {
      paths.mc2 = [main.method, preview].some((x) => x === "MC2" || x === "FUSED_MC2");
      paths.allToAll = main.method === "ALLTOALL";
    }
    if (preview === "MC2" || preview === "FUSED_MC2") {
      notes.push(
        `MoE 试跑先用 ${preview} 预热 ${warm} 个 token，再用 ${main.method ?? "ALLGATHER"} 执行 ${T} 个 token。两次试跑取较高峰值。`,
      );
      if (
        card.family === "A3" &&
        version !== "rfork" &&
        preview === "MC2" &&
        main.method === "ALLTOALL" &&
        ppSize === 1 &&
        pcpSize === 1 &&
        params.dcpSize === 1 &&
        params.quantPrecisionMap &&
        (params.numSpecTokens === 0 || isExplicitMtpMethod(params.speculativeMethod))
      ) {
        sparse = sfaProfilePeak({
          spec,
          map: params.quantPrecisionMap,
          tp: tpSize,
          dp: dpSize,
          tokens: T,
          sequences: maxNumSeqs,
          warmup: warm,
          draft: params.numSpecTokens > 0,
        });
      }
    } else {
      notes.push(`MoE 试跑 ${T} 个 token，通信路径估计为 ${main.method ?? "ALLGATHER"}（${main.reason}）。`);
    }
  }

  // Last-PP-stage (or PP=1) vocab logits peak (FP32)
  const logitTokensLow = Math.min(T, maxNumSeqs);
  const logitTokensHigh = Math.min(T, Math.max(maxNumSeqs * 2, Math.min(T, 1024)));
  const logitsLowBytes = logitTokensLow * (spec.vocab / tpSize) * 4;
  const logitsHighBytes = logitTokensHigh * (spec.vocab / tpSize) * 4;

  // Ascend operator workspace + PyTorch NPU caching allocator peak overhead
  const quantWorkspaceFactor =
    weightPrecision === "w8a8" ||
    weightPrecision === "w8a8_dynamic" ||
    weightPrecision === "w4a8" ||
    weightPrecision === "w8a8sc_310p"
      ? 1.18
      : 1.0;
  const baseWorkspaceLow = (card.family === "310P" ? 0.3 : 0.65) * GIB;
  const baseWorkspaceHigh = (card.family === "310P" ? 0.9 : 1.55) * GIB;
  const scaleWithModel = Math.min(1.6, Math.max(0.55, (H / 4096) * 0.75 + (moe.isMoe ? 0.45 : 0.25)));

  const lowBytes = Math.round(
    (layerCombinedPeakBytes + logitsLowBytes + baseWorkspaceLow * scaleWithModel) * quantWorkspaceFactor,
  );
  const highBytes = Math.round(
    (layerCombinedPeakBytes * 1.65 + logitsHighBytes + baseWorkspaceHigh * scaleWithModel) *
      quantWorkspaceFactor,
  );
  if (sparse) {
    const mib = (b: number) => (b / MIB).toFixed(1);
    const draft = params.numSpecTokens > 0 ? `、含 MTP 的前向 ${mib(sparse.transformerBytes)}` : "";
    notes.push(
      `A3 稀疏注意力试跑 [I]。预热 ${mib(sparse.warmupBytes)}、主模型 ${mib(sparse.targetBytes)}${draft}、采样 ${mib(sparse.samplerBytes)} MiB。按无注意力元数据的假前向和均衡专家路由估算同时存活的张量。`,
      "高值保留通用工作区假设。通信域缓冲计入非 Torch 增量。这里不覆盖运行时路由倾斜、长上下文或图捕获。",
    );
    return {
      paths,
      mc2TokensCapacity,
      lowBytes: sparse.lowBytes,
      pointBytes: sparse.pointBytes,
      highBytes: Math.max(highBytes, sparse.pointBytes),
      formula: `profile_run = max(MC2, ALLTOALL, logits) · T=${T}, B=${maxNumSeqs}`,
      notes,
    };
  }
  const pointBytes = Math.round(lowBytes * 0.42 + highBytes * 0.58);

  notes.push(
    `区间估计 [I]：按 max_num_batched_tokens=${T}、max_num_seqs=${maxNumSeqs} 估算前向激活、末段词表 logits 峰值与 CANN/PyTorch 工作区；真实值受 CANN 版本与算子 tiling 影响，需以 Mode B 启动日志复核。`,
  );

  const formula = `profile_run(T=${T}, B_seq=${maxNumSeqs}, H=${H}, V/TP=${Math.round(spec.vocab / tpSize)}) 激活 + 算子工作区区间`;
  return { paths, mc2TokensCapacity, lowBytes, pointBytes, highBytes, formula, notes };
}

export function computeNonTorchIncrease(params: {
  paths: ProfilePaths | undefined;
  card: AscendCalcCardSpec;
  hccl: HcclMemoryEstimate;
  isMoe: boolean;
  enableEp: boolean;
  worldSize: number;
  hcclBuffsizeMiB?: number;
}): {
  lowBytes: number;
  pointBytes: number;
  highBytes: number;
  formula: string;
  notes: string[];
} {
  const { card, hccl, isMoe, enableEp, worldSize, hcclBuffsizeMiB } = params;
  const hcclReuseFloorBytes = hccl.conditionalReuseLowerBoundMiB * MIB;
  // Multi-rank groups whose nested `hccl_config.group_name` keeps them distinct at runtime (when not stripped)
  const multiRankDedupMiB = hccl.logicalGroups
    .filter((g) => g.deduplicatedInto !== undefined && (g.rankCount ?? 1) > 1)
    .reduce((sum, g) => sum + (g.bufferSizeMiB ?? 0), 0);
  const hcclNestedNonReuseExtraBytes = multiRankDedupMiB * MIB;
  // MC2 buffer governed by CANN HCCL_BUFFSIZE (when multi-card MoE/EP active; default 200 MiB/dir -> [100, 400] MiB)
  const mc2Active = isMoe && enableEp && worldSize > 1 && card.family !== "310P";
  const mc2BuffMiB =
    hcclBuffsizeMiB !== undefined && Number.isFinite(hcclBuffsizeMiB) && hcclBuffsizeMiB > 0
      ? hcclBuffsizeMiB
      : 200;
  const mc2ExtraLow = mc2Active ? Math.round(mc2BuffMiB * 0.5) * MIB : 0;
  const mc2ExtraHigh = mc2Active ? Math.round(mc2BuffMiB * 2.0) * MIB : 0;
  // CANN runtime / ACL streams / driver non-torch context
  const cannLowBytes = (card.family === "310P" ? 0.18 : 0.25) * GIB;
  const cannHighBytes = (card.family === "310P" ? 0.45 : 0.65) * GIB;

  const lowBytes = Math.round(hcclReuseFloorBytes + mc2ExtraLow + cannLowBytes);
  const highBytes = Math.round(
    hcclReuseFloorBytes + hcclNestedNonReuseExtraBytes + mc2ExtraHigh + cannHighBytes,
  );
  const pointBytes = Math.round(
    hcclReuseFloorBytes + (mc2ExtraLow + mc2ExtraHigh) * 0.35 + (cannLowBytes + cannHighBytes) * 0.38,
  );

  const formula =
    `HCCL 配置字段和 ${hccl.totalConfiguredMiB.toLocaleString()} MiB (${hccl.configuredGroupCount} 组) · ` +
    `条件复用下界 ${hccl.conditionalReuseLowerBoundMiB} MiB (${hccl.uniqueMaterializedGroups.length} 域) + CANN 流/上下文` +
    `${mc2ExtraHigh > 0 ? " + MC2(HCCL_BUFFSIZE)" : ""}`;
  const notes = [
    `三层口径分离（hcclAccounting 单真源）：① Python 逐组配置字段和 ${hccl.totalConfiguredMiB.toLocaleString()} MiB（共 ${hccl.configuredGroupCount} 个显式缓冲组，create_hccl_pg_options 向 Options.hccl_config 写入嵌套 group_name）；② 移除 group_name 差异的反事实复用下界 ${hccl.conditionalReuseLowerBoundMiB} MiB（合并为 ${hccl.uniqueMaterializedGroups.length} 个复用域）；③ mc2 组传 pg_options=None，由 CANN HCCL_BUFFSIZE 管控，实际设备驻留以启动试跑实测 non_torch_increase 为准。`,
    `严禁双重扣减：init_snapshot 拍在分布式建组之前，profile_run() 结束后测得的 non_torch_increase 与 non_kv_cache_memory 已包含实际驻留的 HCCL/MC2 缓冲与共享工作区，Mode B 日志对账绝不能在其上再手工减一遍 HCCL（worker.py 仅额外保留 ${HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB} MiB 低估安全裕度）。`,
  ];

  const active = profileDomains(card.family, hccl, params.paths, mc2BuffMiB);
  if (active)
    return {
      lowBytes: active.lowBytes,
      pointBytes: active.pointBytes,
      highBytes: active.highBytes,
      formula: active.formula,
      notes: [...notes, active.note],
    };
  return { lowBytes, pointBytes, highBytes, formula, notes };
}

export function computeAclGraphRange(params: {
  graphCapture: GraphCapture;
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  cudagraphMode: CudaGraphMode;
  cudagraphCaptureCount: number;
  enforceEager: boolean;
  isMoe: boolean;
}): {
  lowBytes: number;
  pointBytes: number;
  highBytes: number;
  effectiveCount: number;
  notes: string[];
} {
  const { spec, card, cudagraphMode, cudagraphCaptureCount, enforceEager, isMoe } = params;
  if (enforceEager || cudagraphMode === "NONE") {
    return {
      lowBytes: 0,
      pointBytes: 0,
      highBytes: 0,
      effectiveCount: 0,
      notes: ["已启用 --enforce-eager 或 CUDAGraphMode.NONE，跳过 capture_model()，图显存为 0。"],
    };
  }
  const modeMultiplier: Record<CudaGraphMode, number> = {
    NONE: 0,
    PIECEWISE: 1.0,
    FULL_DECODE_ONLY: 0.85,
    FULL: 1.25,
    FULL_AND_PIECEWISE: 1.4,
  };
  const effectiveCount = Math.max(1, cudagraphCaptureCount);
  const isFullCapture = cudagraphMode === "FULL" || cudagraphMode === "FULL_AND_PIECEWISE";
  // Looped checkpoints (e.g. GLM-5.4 106 steps over 78 physical layers) capture the unrolled forward pass.
  const layerScale = Math.max(isFullCapture ? 0.85 : 0.65, executionCounts(spec).steps / 36);
  const moeScale = isMoe ? 1.25 : 1.0;
  const perGraphLowMiB = 38 * modeMultiplier[cudagraphMode] * layerScale * moeScale;
  const perGraphHighMiB = 115 * modeMultiplier[cudagraphMode] * layerScale * moeScale;
  // FULL / FULL_AND_PIECEWISE capture on Ascend allocates FIA workspace (~1.98 GiB) + allocator split reserve during capture_model()
  const fullCaptureTransientHighMiB = isFullCapture && card.family !== "310P" ? 3100 : 0;

  const reference =
    (card.family === "A2" || card.family === "A3") &&
    (params.graphCapture.source === "configured" || params.graphCapture.source === "automatic") &&
    !params.graphCapture.error
      ? graphPoolTransfer(effectiveCount)
      : undefined;
  const lowBytes = reference ? reference.low : Math.round((200 + effectiveCount * perGraphLowMiB) * MIB);
  // All ACL graphs share a graph pool (vllm-ascend 4fdaeb39, compilation/acl_graph.py).
  // Within the measured Qwen3 GQA envelope use a single retained-pool high
  // and one transient, not one independent workspace for each descriptor.
  // FULL may reserve the shared workspace even with a small list.
  const withinGraphSample =
    reference &&
    ((spec.modelType === "qwen3" && spec.numLayers <= 36 && spec.hidden <= 4096) ||
      (spec.modelType === "qwen3_moe" && spec.numLayers <= 48 && spec.hidden <= 2048)) &&
    spec.layers.every((l) => l.attention.kind === "gqa");
  const retainedCeiling = withinGraphSample
    ? Math.max(reference.high, isFullCapture ? graphPoolTransfer(70).high : 0)
    : effectiveCount * perGraphHighMiB * MIB;
  const highBytes = Math.round((400 + fullCaptureTransientHighMiB) * MIB + retainedCeiling);
  const pointBytes =
    reference?.point ?? Math.round(lowBytes * 0.65 + (highBytes - fullCaptureTransientHighMiB * MIB) * 0.35);

  const notes = [
    `ACLGraph (${cudagraphMode}, 录制 ${effectiveCount} 档尺寸) 在切完 KV 池之后执行 capture_model()，由第 2 级预算外 1−u 余量支付，不扣减 KV 池预算。`,
    `worker.py 录完图后另在建议值中扣留 ${HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB} MiB（redundancy_buffer）兜底非 Torch 少量低估。`,
  ];
  if (reference)
    notes.push(
      `图池常驻增量 [I]。参考 910B3 的 6 次 Qwen 启动，假设每次混合与解码各 35 档，按总档数比例外推至 ${effectiveCount} 档，约 ${(reference.low / GIB).toFixed(2)}–${(reference.high / GIB).toFixed(2)} GiB。高值另保留工作区与捕获瞬时开销情景。不同设备、图模式和运行时会改变内存复用。`,
    );
  if (withinGraphSample)
    notes.push(
      `Qwen3 GQA 共享图池情景 [I]。图池高值 ${(retainedCeiling / GIB).toFixed(2)} GiB，另预留 400 MiB 基础开销${isFullCapture ? " 和 3,100 MiB 捕获瞬时开销" : ""}。参考样本来自 A2，跨设备、模式和投机方式仅供敏感性对照。`,
    );
  if (!card.supportsNpugraphEx) {
    notes.push("310P 不支持 NPUGRAPH_EX，自动禁用 npugraph_ex / static_kernel / super_kernel。");
  }
  return { lowBytes, pointBytes, highBytes, effectiveCount, notes };
}
