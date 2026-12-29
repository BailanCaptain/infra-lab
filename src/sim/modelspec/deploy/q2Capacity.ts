import type { AscendFamily } from "../../rules/types";
import { indexerBytesPerTokenLayer, linearStateBytesPerSeqLayer, mlaSlotBytes } from "../analyze";
import { type V4Layout, v4Layout } from "../deepseekV4Cache";
import { mtpWeights } from "../draftWeights";
import { fullPageToken, hybridLayout, projectGroups, qsaLayout, sharedStatePool } from "../hybridCache";
import { type BlockLayout, blocksAtLength } from "../kvAdmission";
import type { KvCacheDtype } from "../precisions";
import { getPerRankKvHeadLayout } from "../rankProjections";
import type { AttentionSpec, LayerSpec, ModelSpec } from "../types";
import {
  getContiguousPpStages,
  isExplicitDsparkMethod,
  isExplicitMtpMethod,
  isGlmKpoolHybridSpec,
  isMtpOrDsparkSpeculativeMethod,
  usesModelMtpDraftLayers,
} from "./presetsGate";

export interface PerRankKvAndStateResult {
  v4?: V4Layout;
  qsa?: NonNullable<ReturnType<typeof qsaLayout>>;
  hybrid?: NonNullable<ReturnType<typeof hybridLayout>>;
  perTokenPagedKvBytes: number;
  perTokenMainKvBytes: number;
  perTokenIndexerKvBytes: number;
  localMainKvBytesPerSlot: number;
  explicitPoolBytesPerBlock?: number;
  sharedPoolExtraBlocksPerSeq?: number;
  cedSwa?: {
    swaBlockSize: number;
    maxSwaTokens: number;
    swaGroups: number;
    fixedExtraBlocks: number;
  };
  linearStatePooledInBlocks?: boolean;
  /** Generic (non-CED) sliding-window layers allocated as bounded SlidingWindowSpec groups. */
  swaGroupLayout?: {
    fullGroups: number;
    cedSwa: { swaBlockSize: number; maxSwaTokens: number; swaGroups: number };
  };
  glmKpoolUnpaddedBytesPerToken?: number;
  cedKvSourceCount?: number;
  cedUnpaddedBytesPerToken?: number;
  usesA5PackedCedCache?: boolean;
  singleBlockFixedLinearStateBytes: number;
  linearStateBlocksPerSeq: number;
  perSeqFixedLinearStateBytes: number;
  totalFixedLinearStateBytes: number;
  localFullAttnLayerCount: number;
  localLinearLayerCount: number;
  localMlaLayerCount: number;
  localDsaLayerCount: number;
  localKvHeadsPerRank: number;
  primaryFullAttn: AttentionSpec;
  firstLinearAttn: AttentionSpec | null;
  recurrentStateBytesPerLayerPerSeq: number;
  convStateBytesPerLayerPerSeq: number;
  latentBytesPerTokenPerLayer: number;
  indexerBytesPerTokenPerLayer: number;
}

export function pageLayout(kv: PerRankKvAndStateResult, blockSize: number): BlockLayout {
  if (kv.v4) return { blockSize, v4: kv.v4 };
  if (kv.cedSwa) {
    return {
      blockSize,
      groups: 1,
      extraBlocks: kv.cedSwa.fixedExtraBlocks,
      cedSwa: {
        swaBlockSize: kv.cedSwa.swaBlockSize,
        maxSwaTokens: kv.cedSwa.maxSwaTokens,
        swaGroups: kv.cedSwa.swaGroups,
      },
    };
  }
  if (kv.swaGroupLayout) {
    return {
      blockSize,
      groups: kv.swaGroupLayout.fullGroups,
      extraBlocks: kv.sharedPoolExtraBlocksPerSeq ?? 0,
      cedSwa: kv.swaGroupLayout.cedSwa,
    };
  }
  return { blockSize, groups: kv.hybrid?.fullGroups ?? 1, extraBlocks: kv.sharedPoolExtraBlocksPerSeq ?? 0 };
}
export function admissionBlocks(kv: PerRankKvAndStateResult, length: number, virtualBlockTokens: number) {
  return blocksAtLength(pageLayout(kv, virtualBlockTokens), length);
}
export function computePerRankKvAndState(params: {
  stateShards: number;
  spec: ModelSpec;
  tpSize: number;
  ppSize: number;
  dcpSize: number;
  kvElemBytes: number;
  kvCacheDtype?: KvCacheDtype | undefined;
  maxNumSeqs: number;
  numSpecTokens?: number;
  speculativeMethod?: string | undefined;
  stageLayers?: readonly LayerSpec[];
  hardwareFamily?: AscendFamily;
  effectiveBlockSize?: number;
  maxModelLen?: number;
  maxNumBatchedTokens?: number;
  useV2ModelRunner?: boolean;
}): PerRankKvAndStateResult {
  const {
    spec,
    tpSize,
    ppSize,
    dcpSize,
    kvElemBytes,
    maxNumSeqs,
    numSpecTokens = 0,
    speculativeMethod,
    stageLayers,
    hardwareFamily,
    effectiveBlockSize,
    maxModelLen,
    maxNumBatchedTokens,
    useV2ModelRunner = false,
  } = params;
  const safeDcp = Math.max(1, dcpSize);
  const rankLayers = stageLayers ?? getContiguousPpStages(spec, ppSize)[0]!.layers;

  let perTokenMainKv = 0;
  let localMainKvSlot = 0;
  let perTokenIndexerKv = 0;
  let explicitPoolBytesPerBlock: number | undefined;
  let sharedPoolExtraBlocksPerSeq: number | undefined;
  let cedSwa: PerRankKvAndStateResult["cedSwa"];
  let swaGroupLayout: PerRankKvAndStateResult["swaGroupLayout"];
  let linearStatePooledInBlocks: boolean | undefined;
  let glmKpoolUnpaddedBytesPerToken: number | undefined;
  let cedKvSourceCount: number | undefined;
  let cedUnpaddedBytesPerToken: number | undefined;
  let usesA5PackedCedCache: boolean | undefined;
  let perSeqSingleBlockLinear = 0;
  let perSeqLinear = 0;
  const linearStateBlocksPerSeq = 1 + Math.max(0, Math.round(numSpecTokens));
  let localFullAttnLayerCount = 0;
  let localLinearLayerCount = 0;
  let localMlaLayerCount = 0;
  let localDsaLayerCount = 0;
  let primaryFullAttn: AttentionSpec | null = null;
  let firstLinearAttn: AttentionSpec | null = null;
  let recurrentStateBytesPerLayerPerSeq = 0;
  let convStateBytesPerLayerPerSeq = 0;
  let latentBytesPerTokenPerLayer = 0;
  let indexerBytesPerTokenPerLayer = 0;

  const cedLayers = rankLayers.filter((l) => l.attention.isKvSource !== undefined);
  let v4: V4Layout | undefined;
  const globalMtp = numSpecTokens > 0 && isExplicitMtpMethod(speculativeMethod) ? spec.numMtpLayers : 0;
  const v4Draft =
    numSpecTokens > 0 && isExplicitDsparkMethod(speculativeMethod) && spec.bundledDspark?.attention.v4
      ? spec.bundledDspark.numLayers
      : 0;
  const dflyDraft =
    numSpecTokens > 0 &&
    isExplicitDsparkMethod(speculativeMethod) &&
    spec.bundledDspark?.kind === "dfly" &&
    rankLayers.at(-1)?.index === spec.numLayers - 1
      ? spec.bundledDspark.numLayers
      : 0;
  const draftLayers = rankLayers.at(-1)?.index === spec.numLayers - 1 ? globalMtp + v4Draft : 0;
  // Specialized layouts below handle their own draft owners. In an
  // ordinary dense/MLA cache, an MTP or bundled DFLY decoder owns KV pages on the last PP stage.
  const includeDraft =
    draftLayers &&
    !spec.layers[0]?.attention.v4 &&
    !spec.layers[0]?.attention.v41 &&
    !sharedStatePool(spec) &&
    !isGlmKpoolHybridSpec(spec);
  const dflyDraftLayers =
    dflyDraft > 0 && spec.bundledDspark
      ? Array.from({ length: dflyDraft }, (_, i) => ({
          index: spec.numLayers + i,
          attention: spec.bundledDspark!.attention,
          mlp: spec.bundledDspark!.mlp,
        }))
      : [];
  const owners = [
    ...(includeDraft
      ? [...rankLayers, ...Array.from({ length: draftLayers }, (_, i) => mtpWeights(spec, i).layer)]
      : rankLayers),
    ...dflyDraftLayers,
  ];
  const ownerIndexSet = new Set(owners.map((l) => l.index));
  const mirroredKvSources = new Set<number>();
  for (const layer of owners) {
    const a = layer.attention;
    if (a.v4) {
      localFullAttnLayerCount++;
      if (a.v4.ratio === 4) localDsaLayerCount++;
      primaryFullAttn ??= a;
      continue;
    }
    if (a.isKvSource !== undefined) {
      localFullAttnLayerCount += 1;
      localDsaLayerCount += 1;
      localMlaLayerCount += 1;
      if (!primaryFullAttn) primaryFullAttn = a;
      continue;
    }
    if (a.kind === "linear_kda") {
      localLinearLayerCount += 1;
      if (!firstLinearAttn) firstLinearAttn = a;
      const st = linearStateBytesPerSeqLayer(a, params.stateShards, numSpecTokens);
      if (recurrentStateBytesPerLayerPerSeq === 0) {
        recurrentStateBytesPerLayerPerSeq = st.recurrentBytes;
        convStateBytesPerLayerPerSeq = st.convBytes;
      }
      perSeqSingleBlockLinear += st.singleBlockBytes;
      perSeqLinear += st.totalBytes;
    } else if (a.kind === "mla") {
      localFullAttnLayerCount += 1;
      localMlaLayerCount += 1;
      if (!primaryFullAttn) primaryFullAttn = a;
      const skipMainKv =
        a.kvSharedFrom !== undefined &&
        (ownerIndexSet.has(a.kvSharedFrom) || mirroredKvSources.has(a.kvSharedFrom));
      if (!skipMainKv) {
        if (a.kvSharedFrom !== undefined) mirroredKvSources.add(a.kvSharedFrom);
        const srcA = a.kvSharedFrom !== undefined ? (spec.layers[a.kvSharedFrom]?.attention ?? a) : a;
        const latentFull = mlaSlotBytes(srcA, kvElemBytes, undefined, params.kvCacheDtype);
        if (latentBytesPerTokenPerLayer === 0) latentBytesPerTokenPerLayer = latentFull;
        // MLA has 1 shared latent head: TP replicates it; only DCP > 1 shards along sequence axis
        localMainKvSlot += latentFull;
        perTokenMainKv += latentFull / safeDcp;
      }
    } else if (a.kind === "dsa") {
      localFullAttnLayerCount += 1;
      localDsaLayerCount += 1;
      if (!primaryFullAttn) primaryFullAttn = a;
      const skipMainKv =
        a.kvSharedFrom !== undefined &&
        (ownerIndexSet.has(a.kvSharedFrom) || mirroredKvSources.has(a.kvSharedFrom));
      if (!skipMainKv) {
        if (a.kvSharedFrom !== undefined) mirroredKvSources.add(a.kvSharedFrom);
        const srcA = a.kvSharedFrom !== undefined ? (spec.layers[a.kvSharedFrom]?.attention ?? a) : a;
        if (srcA.kvLoraRank !== undefined) {
          localMlaLayerCount += 1;
          const latentFull = mlaSlotBytes(srcA, kvElemBytes, undefined, params.kvCacheDtype);
          if (latentBytesPerTokenPerLayer === 0) latentBytesPerTokenPerLayer = latentFull;
          localMainKvSlot += latentFull;
          perTokenMainKv += latentFull / safeDcp;
        } else {
          const { localKvDim } = getPerRankKvHeadLayout(srcA, tpSize);
          const mainSlot = 2 * localKvDim * kvElemBytes;
          localMainKvSlot += mainSlot;
          perTokenMainKv += mainSlot / safeDcp;
        }
      } else if (a.kvLoraRank !== undefined) {
        localMlaLayerCount += 1;
      }
      // sfa_cp.py: lightning indexer k_cache is replicated per rank (NOT divided by safeDcp)
      const idxBytes = indexerBytesPerTokenLayer(a);
      if (indexerBytesPerTokenPerLayer === 0) indexerBytesPerTokenPerLayer = idxBytes;
      perTokenIndexerKv += idxBytes;
    } else {
      localFullAttnLayerCount += 1;
      if (!primaryFullAttn) primaryFullAttn = a;
      const { localKvDim } = getPerRankKvHeadLayout(a, tpSize);
      const mainSlot = 2 * localKvDim * kvElemBytes;
      localMainKvSlot += mainSlot;
      perTokenMainKv += mainSlot / safeDcp;
      if (a.msa) {
        // One uncompressed index K per rank, independent of the local number of KV heads.
        indexerBytesPerTokenPerLayer = a.msa.dim * kvElemBytes;
        perTokenIndexerKv += indexerBytesPerTokenPerLayer;
      }
    }
  }

  const qsa = spec.layers.some((l) => l.attention.qsa)
    ? qsaLayout(spec, rankLayers, {
        block: effectiveBlockSize ?? 128,
        tp: tpSize,
        k: numSpecTokens,
        globalMtp,
      })
    : undefined;
  const hybrid =
    !qsa && sharedStatePool(spec) ? hybridLayout(spec, rankLayers, globalMtp, numSpecTokens) : undefined;
  if (qsa) {
    // Per-token figures follow the promoted composite manager block (1,152 at TP=1).
    const block = Math.max(effectiveBlockSize ?? 128, qsa.effectiveBlock);
    explicitPoolBytesPerBlock = qsa.bytesPerBlock;
    sharedPoolExtraBlocksPerSeq = qsa.extraBlocks;
    linearStatePooledInBlocks = true;
    perTokenIndexerKv = ((qsa.indexBytes + qsa.ringBytes) * qsa.slots) / block;
    localMainKvSlot = qsa.bytesPerBlock / block - perTokenIndexerKv;
    perTokenMainKv = localMainKvSlot;
    indexerBytesPerTokenPerLayer = qsa.indexBytes / block;
  } else if (hybrid) {
    const ref = spec.layers.find((l) => l.attention.kind !== "linear_kda")!.attention;
    const token = fullPageToken(ref, tpSize, kvElemBytes, params.kvCacheDtype);
    const block = effectiveBlockSize ?? 128;
    // K3.1 uses an independent index page per local full layer, even when
    // projected recurrent groups need more slots than local full attention.
    explicitPoolBytesPerBlock = block * (token * hybrid.slots + perTokenIndexerKv * safeDcp);
    sharedPoolExtraBlocksPerSeq = hybrid.extraBlocks;
    linearStatePooledInBlocks = true;
    perTokenMainKv = (token * hybrid.slots) / safeDcp;
    localMainKvSlot = token * hybrid.slots;
  } else if (rankLayers[0]?.attention.v4) {
    const concurrent = useV2ModelRunner ? ppSize + 1 : Math.max(2, ppSize);
    const block = effectiveBlockSize ?? 128;
    v4 = v4Layout(rankLayers, {
      block,
      a5: hardwareFamily === "A5",
      fp8: kvElemBytes === 1,
      inFlight: concurrent * Math.max(1, maxNumBatchedTokens ?? 2048),
      draftLayers,
    });
    explicitPoolBytesPerBlock = v4.bytesPerBlock;
    const longHistoryBlocks = (v4.c4 ? 1 / 4 : 0) + (v4.c128 ? 1 / 128 : 0);
    perTokenIndexerKv = (v4.slots * v4.bytesPerIndexPage * longHistoryBlocks) / block;
    perTokenMainKv = (v4.bytesPerBlock * longHistoryBlocks) / block - perTokenIndexerKv;
    localMainKvSlot = perTokenMainKv;
    latentBytesPerTokenPerLayer = rankLayers[0].attention.headDim * kvElemBytes;
    indexerBytesPerTokenPerLayer = v4.bytesPerIndexPage / block;
  } else if (cedLayers.length > 0) {
    // DeepSeek-V4.1 CED/YOCO layer-outermost pool (vllm_ascend/models/deepseek_v41/cache_config.py:get_layer_tuples)
    // Hardware-selected cache ABI is fixed per hardware profile (A5 packed vs BF16+INT8), independent of generic kvCacheDtype
    const blockSize = Math.max(2, effectiveBlockSize ?? 128);
    const virtualBlockTokens = blockSize * safeDcp;
    const usesA5 = hardwareFamily === "A5";
    usesA5PackedCedCache = usesA5;
    const sourceLayers = cedLayers.filter((l) => l.attention.isKvSource === true);
    cedKvSourceCount = sourceLayers.length;
    // In PP stages with no local KV source (e.g. DeepSeek-V4.1-Flash PP4 Stage 3, layers 30-39),
    // upstream vllm-ascend mirrors the preceding remote global KV source layer (e.g. layer 20)
    // so long-history KV + sparse index pages are allocated on the consumer stage too.
    const allGlobalSources = spec.layers.filter((l) => l.attention.isKvSource === true);
    const firstLocalCedIdx = cedLayers[0]!.index;
    const remoteMirrorSource =
      sourceLayers.length === 0
        ? ([...allGlobalSources].reverse().find((l) => l.index < firstLocalCedIdx) ?? allGlobalSources.at(-1))
        : undefined;
    const activeCedSources =
      sourceLayers.length > 0 ? sourceLayers : remoteMirrorSource ? [remoteMirrorSource] : [];
    const sampleA = (activeCedSources[0] ?? cedLayers[0])!.attention;
    const kvWidth = sampleA.kvHeadDim ?? sampleA.kvLoraRank ?? 512;
    const mlaStateBytes = usesA5 ? Math.floor(kvWidth / 2) + Math.floor(kvWidth / 16) * 2 : kvWidth * 2;
    const idxDim = sampleA.indexHeadDim ?? 128;
    const idxStateBytes = usesA5 ? Math.floor(idxDim / 2) + Math.floor(idxDim / 32) : idxDim + 2;
    const swaRowBytes = usesA5 ? kvWidth + Math.floor(kvWidth / 32) * 2 : kvWidth * 2;
    const swaPageBytes = blockSize * swaRowBytes;
    const stateRingBytes = 32 * (2 * kvWidth) * 4;
    const foldedCandidateBytes = Math.floor(virtualBlockTokens / 8) * (8 * idxStateBytes);
    latentBytesPerTokenPerLayer = mlaStateBytes;
    indexerBytesPerTokenPerLayer = idxStateBytes;

    const isLastPpStage = ppSize <= 1 || rankLayers.some((l) => l.index === spec.numLayers - 1);
    const usesCedDraftSwa =
      Math.round(numSpecTokens) > 0 && isMtpOrDsparkSpeculativeMethod(speculativeMethod) && isLastPpStage;
    const draftSwaSlotCount = usesCedDraftSwa ? Math.max(1, spec.numMtpLayers || 3) : 0;
    let cedPoolBlockBytes = 0;
    let cedUnpaddedMainBytes = 0;
    let cedUnpaddedIdxBytes = 0;
    if (activeCedSources.length > 0) {
      for (let slotIdx = 0; slotIdx < activeCedSources.length; slotIdx += 1) {
        const srcA = activeCedSources[slotIdx]!.attention;
        const ratio = Math.max(1, srcA.kvCompressRatio ?? 1);
        const kvBytes = Math.floor(blockSize / ratio) * mlaStateBytes;
        const idxBytes = Math.floor(virtualBlockTokens / ratio) * idxStateBytes;
        const foldedBytes = usesA5 && srcA.isCandidateSource ? foldedCandidateBytes : 0;
        const hasSwaAlias = cedLayers.length > slotIdx || slotIdx < draftSwaSlotCount;
        const aliasMax = Math.max(hasSwaAlias ? swaPageBytes : 0, ratio === 2 ? stateRingBytes : 0);
        cedUnpaddedMainBytes += kvBytes;
        cedUnpaddedIdxBytes += idxBytes;
        cedPoolBlockBytes += Math.max(kvBytes + idxBytes + foldedBytes, aliasMax);
      }
    } else {
      cedPoolBlockBytes = Math.max(1, Math.ceil(cedLayers.length / 10)) * swaPageBytes;
    }
    const slidingWin = Math.max(1, sampleA.slidingWindow ?? 128);
    const effMaxLen = Math.max(1, maxModelLen ?? 32768);
    const effBatched = Math.max(1, maxNumBatchedTokens ?? 2048);
    // vllm/config/vllm.py#L589-L610: async scheduling holds 2 batches on PP=1 (or ppSize + 1 on MRV2 PP>1)
    const safePp = Math.max(1, ppSize);
    const maxConcurrentBatches = useV2ModelRunner ? safePp + 1 : safePp <= 1 ? 2 : safePp;
    const maxInFlightTokens = maxConcurrentBatches * effBatched;
    const maxSwaTokens = slidingWin - 1 + maxInFlightTokens;
    const swaTokens = Math.min(maxSwaTokens, effMaxLen);
    const swaBlocksPerGroup = Math.ceil(swaTokens / blockSize) + 1;
    const swaSlotDiv = activeCedSources.length > 0 ? activeCedSources.length : Math.min(4, cedLayers.length);
    const swaGroupCount = Math.ceil(cedLayers.length / Math.max(1, swaSlotDiv));
    // vllm_ascend/models/deepseek_v41/cache_config.py#L220-L227: DSpark/MTP draft SWA layers form a separate group
    const draftSwaGroupCount = draftSwaSlotCount > 0 ? 1 : 0;
    const hasRatio2Compressor = sourceLayers.some((l) => (l.attention.kvCompressRatio ?? 1) === 2);
    const fixedExtraBlocks = hasRatio2Compressor ? 1 : 0;
    const totalSwaGroups = swaGroupCount + draftSwaGroupCount;
    sharedPoolExtraBlocksPerSeq = fixedExtraBlocks + totalSwaGroups * swaBlocksPerGroup;
    cedSwa = {
      swaBlockSize: blockSize,
      maxSwaTokens,
      swaGroups: totalSwaGroups,
      fixedExtraBlocks,
    };

    const basePoolBytes = Math.round(localMainKvSlot * blockSize + perTokenIndexerKv * virtualBlockTokens);
    explicitPoolBytesPerBlock = basePoolBytes + cedPoolBlockBytes;
    cedUnpaddedBytesPerToken = Math.round((cedUnpaddedMainBytes + cedUnpaddedIdxBytes) / virtualBlockTokens);
    perTokenMainKv += (cedPoolBlockBytes - cedUnpaddedIdxBytes) / virtualBlockTokens;
    perTokenIndexerKv += cedUnpaddedIdxBytes / virtualBlockTokens;
    localMainKvSlot += (cedPoolBlockBytes - cedUnpaddedIdxBytes) / blockSize;
  } else if (
    spec.layers.some((l) => l.attention.kind === "linear_kda") &&
    spec.layers.some(
      (l) =>
        l.attention.kind === "dsa" &&
        l.attention.kvLoraRank !== undefined &&
        (l.attention.indexKpool ?? 1) > 1,
    ) &&
    spec.layers.every((l) => l.attention.kind === "linear_kda" || l.attention.kvLoraRank !== undefined)
  ) {
    // GLM-5.3-Flash KPool + KDA + MLA two-class physical page layout (vllm_ascend/models/glm5next/cache_config.py)
    const blockSize = Math.max(16, effectiveBlockSize ?? 128);
    const virtualBlockTokens = blockSize * safeDcp;
    const globalMla = spec.layers.find((l) => l.attention.kind !== "linear_kda")!.attention;
    const globalLin = spec.layers.find((l) => l.attention.kind === "linear_kda")!.attention;
    let maxRunLen = 0;
    let curRun = 0;
    for (const l of spec.layers) {
      if (l.attention.kind === "linear_kda") {
        curRun += 1;
        if (curRun > maxRunLen) maxRunLen = curRun;
      } else {
        curRun = 0;
      }
    }
    const mambaGroupCount = Math.max(1, maxRunLen);
    const allMambaIndices = spec.layers.filter((l) => l.attention.kind === "linear_kda").map((l) => l.index);
    const rankIndexSet = new Set(rankLayers.map((l) => l.index));
    const projectedMambaCounts = Array.from(
      { length: mambaGroupCount },
      (_, off) =>
        allMambaIndices.filter((_, idx) => idx % mambaGroupCount === off).filter((i) => rankIndexSet.has(i))
          .length,
    );
    const isLastPpStage = ppSize <= 1 || rankLayers.some((l) => l.index === spec.numLayers - 1);
    const mtpMlaSlots =
      usesModelMtpDraftLayers(spec, numSpecTokens, speculativeMethod) && isLastPpStage
        ? spec.numMtpLayers
        : 0;
    const localMlaLayers = rankLayers.filter((l) => l.attention.kind !== "linear_kda");
    const totalLocalMlaSlots = localMlaLayers.length + mtpMlaSlots;
    const mainSlotCount = Math.max(totalLocalMlaSlots, ...projectedMambaCounts);
    const smallSlotCount = totalLocalMlaSlots;

    const mlaLatentPerTok = mlaSlotBytes(globalMla, kvElemBytes, undefined, params.kvCacheDtype);
    const mlaUnpaddedPage = blockSize * mlaLatentPerTok;
    const mambaUnpaddedPage = linearStateBytesPerSeqLayer(
      globalLin,
      params.stateShards,
      numSpecTokens,
    ).singleBlockBytes;
    const mainPageSize = Math.max(mlaUnpaddedPage, mambaUnpaddedPage);

    const kpool = Math.max(2, globalMla.indexKpool ?? 4);
    const idxDim = globalMla.indexHeadDim ?? 128;
    const idxEntryBytes = Math.round(indexerBytesPerTokenLayer({ ...globalMla, indexKpool: 1 }));
    const idxUnpaddedPage = Math.ceil(virtualBlockTokens / kpool) * idxEntryBytes;
    const tailRingCap = kpool + Math.max(0, Math.round(numSpecTokens));
    const tailUnpaddedPage = 2 * tailRingCap * idxDim * 4;
    const smallPageSize = Math.max(idxUnpaddedPage, tailUnpaddedPage);

    glmKpoolUnpaddedBytesPerToken = Math.round(perTokenMainKv + perTokenIndexerKv);
    explicitPoolBytesPerBlock = mainSlotCount * mainPageSize + smallSlotCount * smallPageSize;
    linearStatePooledInBlocks = true;
    const activeMambaGroups = projectedMambaCounts.filter((c) => c > 0).length;
    sharedPoolExtraBlocksPerSeq = (smallSlotCount > 0 ? 1 : 0) + activeMambaGroups * linearStateBlocksPerSeq;
    const smallTotalBytes = smallSlotCount * smallPageSize;
    const mainTotalBytes = mainSlotCount * mainPageSize;
    perTokenMainKv = mainTotalBytes / virtualBlockTokens;
    perTokenIndexerKv = smallTotalBytes / virtualBlockTokens;
    localMainKvSlot = mainTotalBytes / blockSize;
  } else if (
    spec.layers.some(
      (l) =>
        l.attention.kind !== "linear_kda" &&
        (l.attention.slidingWindow ?? 0) > 0 &&
        !l.attention.v4 &&
        l.attention.isKvSource === undefined,
    )
  ) {
    // vLLM V1 hybrid allocator (v1/core/kv_cache_planning.py L1517–1562): form full-attention and
    // SlidingWindowSpec groups globally across the model, then project interleaved owners onto this
    // PP stage. Every stage keeps the global group block tables; only local projected slots consume HBM.
    const blockSize = Math.max(1, effectiveBlockSize ?? 128);
    const virtualBlockTokens = blockSize * safeDcp;
    const allKv = spec.layers.filter((l) => l.attention.kind !== "linear_kda");
    const isSwa = (a: AttentionSpec) => (a.slidingWindow ?? 0) > 0;
    const allSwa = allKv.filter((l) => isSwa(l.attention));
    const allFull = allKv.filter((l) => !isSwa(l.attention));
    const globalDfly =
      numSpecTokens > 0 && isExplicitDsparkMethod(speculativeMethod) && spec.bundledDspark?.kind === "dfly"
        ? spec.bundledDspark.numLayers
        : 0;
    const globalFullDraft = globalMtp + v4Draft + globalDfly;
    const localIds = new Set(rankLayers.map((l) => l.index));
    const localFullDraft = localIds.has(spec.numLayers - 1) ? draftLayers + dflyDraft : 0;
    const pageOf = (l: LayerSpec) => {
      const a = l.attention;
      const src = a.kvSharedFrom !== undefined ? (spec.layers[a.kvSharedFrom]?.attention ?? a) : a;
      const main =
        src.kvLoraRank !== undefined
          ? mlaSlotBytes(src, kvElemBytes, undefined, params.kvCacheDtype)
          : 2 * getPerRankKvHeadLayout(src, tpSize).localKvDim * kvElemBytes;
      return main * blockSize + indexerBytesPerTokenLayer(a) * virtualBlockTokens;
    };
    const slotPage = Math.max(
      ...owners.filter((l) => l.attention.kind !== "linear_kda").map(pageOf),
      ...allKv.map(pageOf),
    );
    const fullTotal = allFull.length + globalFullDraft;
    const low = Math.min(fullTotal || allSwa.length, allSwa.length);
    const high = Math.max(fullTotal, allSwa.length);
    const groupSize = Math.max(1, high < low * 1.5 ? high : low);
    const fullProj = projectGroups(allFull, localIds, groupSize, globalFullDraft, localFullDraft);
    const swaProj = projectGroups(allSwa, localIds, groupSize);
    const localSlots = Math.max(fullProj.slots, swaProj.slots);
    const safePp = Math.max(1, ppSize);
    const maxConcurrentBatches = useV2ModelRunner ? safePp + 1 : safePp <= 1 ? 2 : safePp;
    const maxInFlightTokens = maxConcurrentBatches * Math.max(1, maxNumBatchedTokens ?? 2048);
    const window = Math.max(...allSwa.map((l) => l.attention.slidingWindow ?? 0));
    explicitPoolBytesPerBlock = Math.round(localSlots * slotPage);
    swaGroupLayout = {
      fullGroups: fullProj.count,
      cedSwa: {
        swaBlockSize: virtualBlockTokens,
        maxSwaTokens: window - 1 + maxInFlightTokens,
        swaGroups: swaProj.count,
      },
    };
    // Per-token growth of this stage's long-history (full-attention) slots only.
    const localFullIndexer = owners
      .filter((l) => l.attention.kind !== "linear_kda" && !isSwa(l.attention))
      .reduce((sum, l) => sum + indexerBytesPerTokenLayer(l.attention), 0);
    perTokenIndexerKv = localFullIndexer;
    perTokenMainKv = Math.max(0, (fullProj.slots * slotPage) / virtualBlockTokens - perTokenIndexerKv);
    localMainKvSlot = perTokenMainKv;
  }

  const refAttn =
    primaryFullAttn ??
    spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention ??
    spec.layers[0]!.attention;
  const { localKvHeads: localKvHeadsPerRank } = getPerRankKvHeadLayout(refAttn, tpSize);

  const perTokenMainKvBytes = Math.round(perTokenMainKv);
  const perTokenIndexerKvBytes = Math.round(perTokenIndexerKv);
  const perTokenPagedKvBytes = Math.round(perTokenMainKv + perTokenIndexerKv);
  const localMainKvBytesPerSlot = Math.round(localMainKvSlot);
  const singleBlockFixedLinearStateBytes = Math.round(perSeqSingleBlockLinear);
  const perSeqFixedLinearStateBytes = Math.round(perSeqLinear);
  const totalFixedLinearStateBytes = linearStatePooledInBlocks ? 0 : perSeqFixedLinearStateBytes * maxNumSeqs;

  return {
    ...(v4 ? { v4 } : {}),
    ...(qsa ? { qsa } : {}),
    ...(hybrid ? { hybrid } : {}),
    perTokenPagedKvBytes,
    perTokenMainKvBytes,
    perTokenIndexerKvBytes,
    localMainKvBytesPerSlot,
    ...(explicitPoolBytesPerBlock !== undefined ? { explicitPoolBytesPerBlock } : {}),
    ...(sharedPoolExtraBlocksPerSeq !== undefined ? { sharedPoolExtraBlocksPerSeq } : {}),
    ...(cedSwa !== undefined ? { cedSwa } : {}),
    ...(swaGroupLayout !== undefined ? { swaGroupLayout } : {}),
    ...(linearStatePooledInBlocks !== undefined ? { linearStatePooledInBlocks } : {}),
    ...(glmKpoolUnpaddedBytesPerToken !== undefined ? { glmKpoolUnpaddedBytesPerToken } : {}),
    ...(cedKvSourceCount !== undefined ? { cedKvSourceCount } : {}),
    ...(cedUnpaddedBytesPerToken !== undefined ? { cedUnpaddedBytesPerToken } : {}),
    ...(usesA5PackedCedCache !== undefined ? { usesA5PackedCedCache } : {}),
    singleBlockFixedLinearStateBytes,
    linearStateBlocksPerSeq: localLinearLayerCount > 0 ? linearStateBlocksPerSeq : 0,
    perSeqFixedLinearStateBytes,
    totalFixedLinearStateBytes,
    localFullAttnLayerCount,
    localLinearLayerCount,
    localMlaLayerCount,
    localDsaLayerCount,
    localKvHeadsPerRank,
    primaryFullAttn: refAttn,
    firstLinearAttn,
    recurrentStateBytesPerLayerPerSeq,
    convStateBytesPerLayerPerSeq,
    latentBytesPerTokenPerLayer,
    indexerBytesPerTokenPerLayer,
  };
}
