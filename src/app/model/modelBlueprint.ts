import {
  fmtBytes,
  fmtCount,
  indexerBytesPerTokenLayer,
  layerParams,
  linearStateBytesPerSeqLayer,
  mlaSlotBytes,
} from "../../sim/modelspec/analyze";
import type { Model } from "../../sim/modelspec/catalog";
import { cedRows } from "../../sim/modelspec/deepseekV41";
import { computePerRankKvAndState } from "../../sim/modelspec/deploy/q2Capacity";
import {
  type DeployPlanReport,
  getPerRankKvHeadLayout,
  kvDtypeBytes,
} from "../../sim/modelspec/deployCalculator";
import {
  defaultSpeculativeMethod,
  draftAdapterParams,
  draftParameters,
  getCatalogDraftLabel,
  getCatalogDraftLayerCount,
  type ResolvedCatalogLayer,
  resolveCatalogLayerSpec,
} from "../../sim/modelspec/draftWeights";
import { attentionName, type LayerGraph, type Operator } from "../../sim/modelspec/graph";
import { linearShards } from "../../sim/modelspec/hybridCache";
import { globalKvLayout } from "../../sim/modelspec/pdPayload";
import { expertPlacement, rankLocation } from "../../sim/modelspec/placement";
import type { AttentionSpec, LayerSpec, ModelSpec } from "../../sim/modelspec/types";
import {
  attentionColorVars,
  attentionFamily,
  type ComputeRole,
  computeRole,
  convTapGrouping,
  opNumber,
} from "./layerIdentity";

export interface AnatomySegment {
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly value: number;
  readonly formatted: string;
  readonly share: number;
  readonly tone: "routed" | "ffn" | "attention" | "embed" | "draft" | "memory" | "overhead";
}

export interface WholeModelLedger {
  readonly backboneParams: number;
  readonly activeParams: number;
  readonly activeRatio: number;
  readonly draftLayerCount: number;
  readonly draftParams: number;
  readonly draftKindLabel: string | null;
  readonly tableParams: number;
  readonly tableLabel: string | null;
  readonly tableHostOffloaded: boolean;
  readonly physicalRankLabel: string;
  readonly physicalTotalBytes: number;
  readonly physicalSegments: readonly AnatomySegment[];
  readonly logicalTotalParams: number;
  readonly logicalSegments: readonly AnatomySegment[];
  readonly logicalKvBytesPerToken: number;
  readonly logicalStateBytesPerSeq: number;
  readonly rankKvBytesPerToken: number;
  readonly rankStateBytesPerSeq: number;
  readonly linearStatePooledInBlocks: boolean;
  readonly engramHostDramBytesPerNode: number;
}

function finalizeSegments(
  raw: ReadonlyArray<{
    id: string;
    label: string;
    shortLabel: string;
    value: number;
    tone: AnatomySegment["tone"];
  }>,
  total: number,
  formatFn: (v: number) => string,
): AnatomySegment[] {
  if (total <= 0) return [];
  return raw
    .filter((item) => item.value > 0)
    .map((item) => ({
      ...item,
      formatted: formatFn(item.value),
      share: item.value / total,
    }));
}

function resolveDraftTag(spec: ModelSpec, resolved: ResolvedCatalogLayer): string | null {
  if (!resolved.isDraft) return null;
  if (spec.bundledDspark?.kind === "dfly") return "DFLY 草稿层";
  return resolved.tag;
}

function resolveEngramHostOffload(spec: ModelSpec, plan: DeployPlanReport): boolean {
  return plan.wave4Arch.engram?.cpuOffload ?? spec.engram?.cpuOffload ?? true;
}

export function buildWholeModelLedger(m: Model, plan: DeployPlanReport, rank: number): WholeModelLedger {
  const { spec } = m;
  const s = plan.inputSummary;
  const clampedRank = Math.max(0, Math.min(rank, plan.fourQuestions.q2Capacity.currentTotalCards - 1));
  const loc = rankLocation(plan, clampedRank);
  const stageSlice = loc.stage;
  const anatomy = stageSlice?.weightAnatomy ?? plan.weightAnatomy;
  const draftLayerCount = getCatalogDraftLayerCount(spec);
  const draftParams = draftParameters(spec);
  const draftKindLabel = getCatalogDraftLabel(spec);

  const tableParams = m.tables;
  const tableHostOffloaded = resolveEngramHostOffload(spec, plan);
  const tableLabel =
    spec.engram?.enabled && tableParams > 0
      ? `${spec.engram.kind === "ple" ? "PLE" : "Engram"} (${tableHostOffloaded ? "Host DRAM" : "NPU HBM"})`
      : null;

  const routedBytes = anatomy.routedExpertBytes + anatomy.eplbRedundantBytes;
  const ffnBytes = anatomy.sharedExpertBytes + anatomy.denseMlpBytes;
  const overheadBytes = anatomy.normRouterBytes + anatomy.quantScaleBytes + anatomy.nzPaddingBytes;
  const visionBytes = anatomy.visionEncoderBytes ?? 0;

  const physicalSegments = finalizeSegments(
    [
      {
        id: "routed",
        label: anatomy.eplbRedundantBytes > 0 ? "路由专家（含 EPLB 冗余槽）" : "路由专家常驻权重",
        shortLabel: "路由专家",
        value: routedBytes,
        tone: "routed",
      },
      {
        id: "ffn",
        label:
          anatomy.sharedExpertBytes > 0 && anatomy.denseMlpBytes > 0
            ? "共享专家 + 稠密前馈"
            : anatomy.sharedExpertBytes > 0
              ? "共享专家"
              : "稠密前馈 FFN",
        shortLabel: anatomy.sharedExpertBytes > 0 ? "共享/稠密" : "稠密 FFN",
        value: ffnBytes,
        tone: "ffn",
      },
      {
        id: "attention",
        label: "注意力与索引投影",
        shortLabel: "注意力",
        value: anatomy.attentionBytes,
        tone: "attention",
      },
      {
        id: "embed",
        label: "词嵌入与输出头",
        shortLabel: s.pcpSize > 1 ? `词表/头 ÷(TP${s.tpSize} × PCP${s.pcpSize})` : "词表/头",
        value: anatomy.embedLmHeadBytes,
        tone: "embed",
      },
      {
        id: "draft",
        label: `${draftKindLabel ?? "投机"}草稿权重`,
        shortLabel: draftKindLabel ?? "草稿",
        value: anatomy.specDraftBytes,
        tone: "draft",
      },
      {
        id: "engram",
        label: "条件记忆表（NPU 常驻）",
        shortLabel: "条件记忆",
        value: anatomy.engramNpuBytes,
        tone: "memory",
      },
      {
        id: "vision",
        label: "视觉编码器 ViT",
        shortLabel: "ViT",
        value: visionBytes,
        tone: "memory",
      },
      {
        id: "overhead",
        label: "归一化 · 量化尺度 · NZ 对齐",
        shortLabel: "尺度/对齐",
        value: overheadBytes,
        tone: "overhead",
      },
    ],
    anatomy.totalPointBytes,
    fmtBytes,
  );

  // Logical parameter anatomy across the entire text backbone (exact conservation with m.backbone)
  let logRouted = 0;
  let logFfn = 0;
  let logAttention = 0;
  let logEmbed = 0;
  let logOverhead = 0;
  for (const item of m.params.items) {
    if (item.id === "engram_tables") continue;
    if (item.id === "embed" || item.id === "lm_head") {
      logEmbed += item.count;
    } else if (item.id === "layers.experts_active" || item.id === "layers.experts_idle") {
      logRouted += item.count;
    } else if (
      item.id === "layers.shared" ||
      item.id === "layers.shared_gate" ||
      item.id === "layers.gate" ||
      item.id === "layers.up" ||
      item.id === "layers.down" ||
      item.id === "layers.routed_down" ||
      item.id === "layers.routed_up" ||
      item.id === "layers.routed_norm"
    ) {
      logFfn += item.count;
    } else if (
      item.id === "norm" ||
      item.id === "hc_head" ||
      item.id === "top_level_extra" ||
      item.id === "layers.ln1" ||
      item.id === "layers.ln2" ||
      item.id === "layers.router" ||
      item.id === "layers.gate_bias" ||
      item.id === "layers.hc_attn" ||
      item.id === "layers.hc_ffn" ||
      item.id === "layers.post_mlp_norm"
    ) {
      logOverhead += item.count;
    } else {
      logAttention += item.count;
    }
  }
  const logicalTotalParams = logRouted + logFfn + logAttention + logEmbed + logOverhead;
  const logicalSegments = finalizeSegments(
    [
      { id: "routed", label: "路由专家参数", shortLabel: "路由专家", value: logRouted, tone: "routed" },
      {
        id: "ffn",
        label: m.moe ? "共享专家与稠密层" : "前馈网络 FFN",
        shortLabel: m.moe ? "共享/稠密" : "稠密 FFN",
        value: logFfn,
        tone: "ffn",
      },
      {
        id: "attention",
        label: "注意力与状态投影",
        shortLabel: "注意力",
        value: logAttention,
        tone: "attention",
      },
      { id: "embed", label: "词嵌入与输出头", shortLabel: "词表/头", value: logEmbed, tone: "embed" },
      {
        id: "overhead",
        label: "归一化 · 路由门 · 残差混合",
        shortLabel: "归一化/路由",
        value: logOverhead,
        tone: "overhead",
      },
    ],
    logicalTotalParams,
    fmtCount,
  );

  const kvElemBytes = kvDtypeBytes(plan.inputSummary.kvCacheDtype, plan.wave4Arch.hasMla);
  const logicalKv = globalKvLayout(plan, kvElemBytes);

  const q2 = plan.fourQuestions.q2Capacity;
  const stageStart = stageSlice?.layerStart ?? 0;
  const stageEnd = stageSlice?.layerEnd ?? spec.numLayers - 1;
  const stateShards = linearShards(spec, plan.version, s.tpSize, s.pcpSize);

  let rankKvBytesPerToken = q2.perTokenPagedKvBytes;
  let rankStateBytesPerSeq =
    stageSlice && stageSlice.perSeqFixedLinearStateBytes > 0
      ? stageSlice.perSeqFixedLinearStateBytes
      : (plan.wave4Arch.kda?.perSeqFixedLinearStateBytes ?? 0);

  if (s.ppSize > 1) {
    const speculativeMethod =
      typeof s.speculativeConfig?.method === "string"
        ? s.speculativeConfig.method
        : s.numSpecTokens > 0
          ? defaultSpeculativeMethod(spec)
          : undefined;
    const stageKv = computePerRankKvAndState({
      stateShards,
      spec,
      tpSize: s.tpSize,
      ppSize: s.ppSize,
      dcpSize: s.dcpSize,
      kvElemBytes,
      kvCacheDtype: s.kvCacheDtype,
      maxNumSeqs: s.maxNumSeqs,
      numSpecTokens: s.numSpecTokens,
      speculativeMethod,
      stageLayers: spec.layers.slice(stageStart, stageEnd + 1),
      hardwareFamily: plan.card.family,
      effectiveBlockSize: s.effectiveBlockSize,
      maxModelLen: s.maxModelLen,
      maxNumBatchedTokens: s.maxNumBatchedTokens,
      useV2ModelRunner: Boolean(s.useV2ModelRunner),
    });
    rankKvBytesPerToken = Math.round(stageKv.perTokenPagedKvBytes);
    rankStateBytesPerSeq = stageKv.perSeqFixedLinearStateBytes;
  }

  const ppTag = s.ppSize > 1 ? ` · PP${loc.pp} (L${stageStart}–${stageEnd})` : "";
  return {
    backboneParams: m.backbone,
    activeParams: m.params.active,
    activeRatio: m.backbone > 0 ? m.params.active / m.backbone : 1,
    draftLayerCount,
    draftParams,
    draftKindLabel,
    tableParams,
    tableLabel,
    tableHostOffloaded,
    physicalRankLabel: `R${clampedRank}${ppTag} · 单卡常驻权重`,
    physicalTotalBytes: anatomy.totalPointBytes,
    physicalSegments,
    logicalTotalParams,
    logicalSegments,
    logicalKvBytesPerToken: logicalKv.kvBytesPerTokenGlobal,
    logicalStateBytesPerSeq: logicalKv.fixedLinearStateBytesGlobal + logicalKv.fixedAuxiliaryBytes,
    rankKvBytesPerToken,
    rankStateBytesPerSeq,
    linearStatePooledInBlocks: Boolean(q2.linearStatePooledInBlocks),
    engramHostDramBytesPerNode: anatomy.engramHostDramBytes,
  };
}

export interface MotifUnit {
  readonly attnName: string;
  readonly attnHue: string;
  readonly mlpKind: "dense" | "moe";
  readonly sampleLayer: number;
  readonly hasEngram: boolean;
  readonly kvRole: "donor" | "consumer" | "local" | "standard";
  readonly kvDonorLayer: number | null;
}

export interface MotifGroup {
  readonly id: string;
  readonly startLayer: number;
  readonly endLayer: number;
  readonly layerIndices: readonly number[];
  readonly repeatCount: number;
  readonly period: number;
  readonly patternUnits: readonly MotifUnit[];
  readonly title: string;
  readonly subtitle: string;
  readonly schedulePhase: "prelude" | "loop" | "coda" | null;
  readonly scheduleCycles: number;
  readonly engramLayers: readonly number[];
  readonly kvDonorLayer: number | null;
  readonly kvConsumerCount: number;
}

export interface DraftBranchInfo {
  readonly kindLabel: string;
  readonly count: number;
  readonly startLayer: number;
  readonly endLayer: number;
  readonly layerIndices: readonly number[];
  readonly maxDraftTokens: number | null;
}

export interface ArchitectureSpine {
  readonly vocab: number;
  readonly hidden: number;
  readonly numLayers: number;
  readonly tieWordEmbeddings: boolean;
  readonly motifs: readonly MotifGroup[];
  readonly draft: DraftBranchInfo | null;
  readonly executionSteps: number;
  readonly loopCycles: number;
}

function resolveLayerKvRole(l: LayerSpec): {
  kvRole: MotifUnit["kvRole"];
  donor: number | null;
} {
  const a = l.attention;
  if (a.isKvSource === true) return { kvRole: "donor", donor: l.index };
  if (a.kvSharedFrom !== undefined) return { kvRole: "consumer", donor: a.kvSharedFrom };
  if (a.isKvSource === false && a.kvSourceLayer !== undefined) {
    return { kvRole: "consumer", donor: a.kvSourceLayer };
  }
  if (a.v4?.ratio === 0 || (a.isKvSource === false && a.kvSourceLayer === undefined)) {
    return { kvRole: "local", donor: null };
  }
  return { kvRole: "standard", donor: null };
}

function layerSignature(spec: ModelSpec, l: LayerSpec): string {
  const a = l.attention;
  const m = l.mlp;
  const { kvRole, donor } = resolveLayerKvRole(l);
  const hasEngram = Boolean(spec.engram?.enabled && spec.engram.layerIds.includes(l.index));
  const mlpSig =
    m.kind === "moe"
      ? `moe:${m.numExperts}:${m.topK}:${m.moeIntermediate}:${m.numSharedExperts}:${m.routedHidden ?? 0}`
      : `dense:${m.intermediate}`;
  // Include donor index only when non-periodic single-donor spans exist; for repeating donor-consumer blocks
  // use relative offset so repeating CED blocks (e.g. 3 × [1 donor + 5 shared]) fold cleanly!
  const relDonor = kvRole === "consumer" && donor !== null ? `rel:${l.index - donor}` : `${kvRole}`;
  return [
    attentionName(a),
    a.numHeads,
    a.numKvHeads,
    a.kvLoraRank ?? 0,
    a.slidingWindow ?? 0,
    a.reusedIndexFrom === undefined ? "" : l.index - a.reusedIndexFrom,
    a.v41?.indexLayer === undefined ? "" : l.index - a.v41.indexLayer,
    a.isCandidateSource,
    a.kvCompressRatio,
    a.compressedIndexer?.ratio,
    relDonor,
    mlpSig,
    hasEngram ? "engram" : "",
  ].join("|");
}

function schedulePhaseAt(
  spec: ModelSpec,
  layerIndex: number,
): { phase: MotifGroup["schedulePhase"]; cycles: number } {
  const sched = spec.executionSchedule;
  if (!sched) return { phase: null, cycles: 1 };
  if (layerIndex < sched.prelude) return { phase: "prelude", cycles: 1 };
  if (layerIndex < sched.prelude + sched.loopLayers) return { phase: "loop", cycles: sched.cycles };
  return { phase: "coda", cycles: 1 };
}

function buildMotifsInRegion(
  spec: ModelSpec,
  layers: readonly LayerSpec[],
  phase: MotifGroup["schedulePhase"],
  cycles: number,
): MotifGroup[] {
  const sigs = layers.map((l) => layerSignature(spec, l));
  const out: MotifGroup[] = [];
  let cursor = 0;

  while (cursor < layers.length) {
    let bestPeriod = 1;
    let bestRepeats = 1;
    const maxPeriod = Math.min(8, Math.floor((layers.length - cursor) / 2));

    // Check contiguous identical run (period = 1)
    let runLen = 1;
    while (cursor + runLen < layers.length && sigs[cursor + runLen] === sigs[cursor]) {
      runLen++;
    }
    if (runLen >= 2) {
      bestPeriod = 1;
      bestRepeats = runLen;
    }

    // Prefer shortest multi-layer period (2..8) if it covers strictly more layers than period=1
    for (let p = 2; p <= maxPeriod; p++) {
      // Ensure pattern itself is not trivially period-1
      let allSame = true;
      for (let k = 1; k < p; k++) {
        if (sigs[cursor + k] !== sigs[cursor]) {
          allSame = false;
          break;
        }
      }
      if (allSame) continue;
      let reps = 1;
      while (cursor + (reps + 1) * p <= layers.length) {
        let match = true;
        for (let k = 0; k < p; k++) {
          if (sigs[cursor + reps * p + k] !== sigs[cursor + k]) {
            match = false;
            break;
          }
        }
        if (!match) break;
        reps++;
      }
      if (reps >= 2 && reps * p > bestRepeats * bestPeriod) {
        bestPeriod = p;
        bestRepeats = reps;
      }
    }

    const spanCount = bestPeriod * bestRepeats;
    const slice = layers.slice(cursor, cursor + spanCount);
    const startLayer = slice[0]!.index;
    const endLayer = slice[slice.length - 1]!.index;
    const patternUnits: MotifUnit[] = slice.slice(0, bestPeriod).map((l) => {
      const { kvRole, donor } = resolveLayerKvRole(l);
      return {
        attnName: attentionName(l.attention) + (l.attention.reusedIndexFrom === undefined ? "" : "·复用"),
        attnHue: attentionColorVars[attentionFamily(l.attention)],
        mlpKind: l.mlp.kind,
        sampleLayer: l.index,
        hasEngram: Boolean(spec.engram?.enabled && spec.engram.layerIds.includes(l.index)),
        kvRole,
        kvDonorLayer: donor,
      };
    });

    // Compress consecutive identical attention names inside pattern label (e.g. GDN,GDN,GDN,GQA -> 3×GDN + GQA)
    const runParts: string[] = [];
    for (let u = 0; u < patternUnits.length; ) {
      let c = 1;
      while (u + c < patternUnits.length && patternUnits[u + c]!.attnName === patternUnits[u]!.attnName) {
        c++;
      }
      runParts.push(c > 1 ? `${c}×${patternUnits[u]!.attnName}` : patternUnits[u]!.attnName);
      u += c;
    }
    const mlpKinds = new Set(slice.map((l) => (l.mlp.kind === "moe" ? "MoE" : "Dense")));
    const mlpLabel = [...mlpKinds].join("/");
    const title =
      bestPeriod === 1
        ? bestRepeats > 1
          ? `${bestRepeats} × ${patternUnits[0]!.attnName}`
          : patternUnits[0]!.attnName
        : `${bestRepeats} × (${runParts.join(" + ")})`;

    const engramLayers = slice
      .filter((l) => spec.engram?.enabled && spec.engram.layerIds.includes(l.index))
      .map((l) => l.index);
    const donors = slice.map((l) => resolveLayerKvRole(l)).filter((r) => r.kvRole === "donor");
    const consumers = slice.map((l) => resolveLayerKvRole(l)).filter((r) => r.kvRole === "consumer");
    const firstConsumerDonor = consumers[0]?.donor ?? null;
    const kvDonorLayer = donors[0]?.donor ?? firstConsumerDonor;

    const subtitleParts = [mlpLabel];
    if (phase === "loop" && cycles > 1) subtitleParts.push(`循环 ×${cycles}`);
    if (engramLayers.length > 0) {
      subtitleParts.push(`${spec.engram?.kind === "ple" ? "PLE" : "Engram"} L${engramLayers.join(",L")}`);
    }
    if (donors.length === 0 && consumers.length > 0 && firstConsumerDonor !== null) {
      subtitleParts.push(`共享 L${firstConsumerDonor} KV`);
    } else if (donors.length > 0 && consumers.length > 0) {
      subtitleParts.push(`含跨层 KV 源`);
    }

    out.push({
      id: `motif-${startLayer}-${endLayer}`,
      startLayer,
      endLayer,
      layerIndices: slice.map((l) => l.index),
      repeatCount: bestRepeats,
      period: bestPeriod,
      patternUnits,
      title,
      subtitle: subtitleParts.join(" · "),
      schedulePhase: phase,
      scheduleCycles: cycles,
      engramLayers,
      kvDonorLayer,
      kvConsumerCount: consumers.length,
    });
    cursor += spanCount;
  }

  return out;
}

export function buildArchitectureSpine(spec: ModelSpec): ArchitectureSpine {
  const regions: Array<{
    phase: MotifGroup["schedulePhase"];
    cycles: number;
    layers: LayerSpec[];
  }> = [];

  for (const l of spec.layers) {
    const { phase, cycles } = schedulePhaseAt(spec, l.index);
    const last = regions[regions.length - 1];
    if (last && last.phase === phase && last.cycles === cycles) {
      last.layers.push(l);
    } else {
      regions.push({ phase, cycles, layers: [l] });
    }
  }

  const motifs = regions.flatMap((r) => buildMotifsInRegion(spec, r.layers, r.phase, r.cycles));
  const draftCount = getCatalogDraftLayerCount(spec);
  const draftKindLabel = getCatalogDraftLabel(spec);
  const draft: DraftBranchInfo | null =
    draftCount > 0 && draftKindLabel
      ? {
          kindLabel: draftKindLabel,
          count: draftCount,
          startLayer: spec.numLayers,
          endLayer: spec.numLayers + draftCount - 1,
          layerIndices: Array.from({ length: draftCount }, (_, i) => spec.numLayers + i),
          maxDraftTokens: spec.bundledDspark?.maxDraftTokens ?? null,
        }
      : null;

  return {
    vocab: spec.vocab,
    hidden: spec.hidden,
    numLayers: spec.numLayers,
    tieWordEmbeddings: spec.tieWordEmbeddings,
    motifs,
    draft,
    executionSteps: spec.executionSchedule?.totalSteps ?? spec.numLayers,
    loopCycles: spec.executionSchedule?.cycles ?? 1,
  };
}

export interface SublayerBankButton {
  readonly id: string;
  readonly shortLabel: string;
  readonly opName: string;
  readonly opIndex: number;
  readonly role: ComputeRole;
  readonly shapeLabel: string;
}

export interface ActiveLayerCrossSection {
  readonly layerIndex: number;
  readonly isDraft: boolean;
  readonly draftTag: string | null;
  readonly totalParams: number;
  readonly activeParams: number;
  readonly activeRatio: number;
  readonly residualStreams: number;
  readonly attentionTitle: string;
  readonly attentionHue: string;
  readonly attentionKind: "gqa" | "mla" | "linear" | "grouped_ced";
  readonly hiddenSize: number;
  readonly numQueryHeads: number;
  readonly queryHeadDim: number;
  readonly numKvHeads: number;
  readonly kvHeadDim: number;
  readonly gqaGroupSize: number;
  readonly kvLoraRank: number | null;
  readonly qkRopeHeadDim: number;
  readonly qLoraRank: number | null;
  readonly kvSharedSourceLayer: number | null;
  readonly reusedIndexSourceLayer: number | null;
  readonly slidingWindow: number | null;
  readonly sparseTopK: number | null;
  readonly indexPoolRatio: number;
  readonly kvCompressRatio: number;
  readonly linearValueHeads: number;
  readonly linearValueDim: number;
  readonly linearKeyHeads: number;
  readonly linearKeyDim: number;
  readonly convKernel: number;
  readonly kvBytesPerToken: number;
  readonly stateBytesPerSeq: number;
  readonly attentionBanks: readonly SublayerBankButton[];
  readonly ffnKind: "dense" | "moe";
  readonly denseIntermediate: number;
  readonly denseAct: string;
  readonly moeNumExperts: number;
  readonly moeTopK: number;
  readonly moeRoutedHidden: number;
  readonly moeIntermediate: number;
  readonly moePerExpertParams: number;
  readonly moeNumSharedExperts: number;
  readonly moeSharedIntermediate: number;
  readonly moeSharedTotalParams: number;
  readonly ffnBanks: readonly SublayerBankButton[];
}

function shortBankLabelForOp(op: Operator): string | null {
  const key = op.id.replace(/^layers\.\d+\./, "");
  switch (key) {
    case "engram":
      return "记忆";
    case "linear_attn.qkv":
      return "QKV";
    case "linear_attn.gate":
      return "门控";
    case "linear_attn.conv":
      return "卷积";
    case "linear_attn.state":
      return "递推";
    case "self_attn.q_a":
      return "Q压缩";
    case "self_attn.q":
      return "Q";
    case "self_attn.kv":
      return "K/V";
    case "self_attn.cache":
      return "缓存";
    case "self_attn.index":
      return "索引";
    case "self_attn.attend":
      return "聚合";
    case "self_attn.gate":
      return "门控";
    case "attn.o_proj":
      return "输出";
    case "mlp.up":
      return "Gate·Up";
    case "mlp.act":
      return "激活";
    case "mlp.down":
      return "Down";
    case "mlp.router":
      return "路由";
    case "mlp.routed_down":
      return "压维";
    case "mlp.experts":
      return "专家";
    case "mlp.routed_up":
      return "升维";
    case "mlp.shared":
      return "共享";
    case "mlp.combine":
      return "汇合";
    default:
      return null;
  }
}

export function buildActiveLayerCrossSection(
  m: Model,
  graph: LayerGraph,
  layer: number,
): ActiveLayerCrossSection {
  const { spec, params } = m;
  const resolved = resolveCatalogLayerSpec(spec, layer) ?? resolveCatalogLayerSpec(spec, 0)!;
  const { attention: a, mlp } = resolved.layer;
  const H = resolved.hidden;

  let totalParams = 0;
  let activeParams = 0;
  if (!resolved.isDraft && params.perLayer[layer]) {
    totalParams = params.perLayer[layer]!.total;
    activeParams = params.perLayer[layer]!.active;
  } else {
    const items = [...layerParams(resolved.layer, H), ...draftAdapterParams(spec, resolved)];
    totalParams = items.reduce((s, x) => s + x.count, 0);
    activeParams = items.filter((x) => x.active).reduce((s, x) => s + x.count, 0);
  }

  const isLinear = a.kind === "linear_kda";
  const isGroupedCed = Boolean(a.v4 || a.v41);
  const isMlaLike =
    !isLinear && !isGroupedCed && (a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined));

  const attentionKind: ActiveLayerCrossSection["attentionKind"] = isLinear
    ? "linear"
    : isGroupedCed
      ? "grouped_ced"
      : isMlaLike
        ? "mla"
        : "gqa";

  const qHeadDim = isMlaLike ? (a.qkNopeHeadDim ?? 128) + (a.qkRopeHeadDim ?? 0) : a.headDim;
  const kvHeadDim = isGroupedCed ? a.headDim : isMlaLike ? (a.vHeadDim ?? 128) : a.headDim;
  const numKvHeads = Math.max(1, a.numKvHeads);
  const gqaGroupSize = Math.max(1, Math.round(a.numHeads / numKvHeads));
  const kvSharedSourceLayer =
    a.kvSharedFrom ?? (a.isKvSource === false && a.kvSourceLayer !== undefined ? a.kvSourceLayer : null);
  const rawReusedIndex = a.reusedIndexFrom ?? a.v41?.indexLayer;
  const reusedIndexSourceLayer =
    rawReusedIndex !== undefined && rawReusedIndex !== layer ? rawReusedIndex : null;

  const postAttnIdx = graph.ops.findIndex((op) => op.id.endsWith(".post_attention_layernorm"));
  const splitIdx = postAttnIdx >= 0 ? postAttnIdx : graph.ops.length;

  const attentionBanks: SublayerBankButton[] = [];
  const ffnBanks: SublayerBankButton[] = [];
  for (let idx = 0; idx < graph.ops.length; idx++) {
    const op = graph.ops[idx]!;
    const shortLabel = shortBankLabelForOp(op);
    if (!shortLabel) continue;
    const entry: SublayerBankButton = {
      id: op.id,
      shortLabel,
      opName: op.name,
      opIndex: idx,
      role: computeRole(op),
      shapeLabel: op.output,
    };
    if (idx < splitIdx) attentionBanks.push(entry);
    else ffnBanks.push(entry);
  }

  const routedHidden = mlp.kind === "moe" ? (mlp.routedHidden ?? H) : H;
  const perExpertParams = mlp.kind === "moe" ? 3 * routedHidden * mlp.moeIntermediate : 0;
  const sharedTotalParams =
    mlp.kind === "moe" && mlp.numSharedExperts > 0
      ? mlp.numSharedExperts * 3 * H * mlp.sharedIntermediate
      : 0;

  return {
    layerIndex: layer,
    isDraft: resolved.isDraft,
    draftTag: resolveDraftTag(spec, resolved),
    totalParams,
    activeParams,
    activeRatio: totalParams > 0 ? activeParams / totalParams : 1,
    residualStreams: graph.residualStreams,
    attentionTitle: graph.attention,
    attentionHue: attentionColorVars[attentionFamily(a)],
    attentionKind,
    hiddenSize: H,
    numQueryHeads: a.numHeads,
    queryHeadDim: qHeadDim,
    numKvHeads,
    kvHeadDim,
    gqaGroupSize,
    kvLoraRank: isMlaLike ? (a.kvLoraRank ?? 512) : isGroupedCed ? (a.kvHeadDim ?? a.headDim) : null,
    qkRopeHeadDim: isMlaLike ? (a.qkRopeHeadDim ?? 0) : 0,
    qLoraRank: a.qLoraRank ?? null,
    kvSharedSourceLayer,
    reusedIndexSourceLayer,
    slidingWindow: a.slidingWindow ?? null,
    sparseTopK:
      a.v4?.ratio === 0 || (a.isKvSource === false && a.kvSourceLayer === undefined)
        ? null
        : (a.sparseTopK ?? a.qsa?.budget ?? (a.msa ? a.msa.topK * a.msa.block : null)),
    indexPoolRatio: Math.max(1, a.compressedIndexer?.ratio ?? a.indexKpool ?? a.qsa?.ratio ?? 1),
    kvCompressRatio: Math.max(1, a.v4?.ratio ?? a.kvCompressRatio ?? 1),
    linearValueHeads: a.linearNumValueHeads ?? a.numHeads,
    linearValueDim: a.linearValueHeadDim ?? a.headDim,
    linearKeyHeads: a.linearNumKeyHeads ?? a.numHeads,
    linearKeyDim: a.linearKeyHeadDim ?? a.headDim,
    convKernel: a.linearConvKernelDim ?? 4,
    kvBytesPerToken: graph.kvBytesPerToken,
    stateBytesPerSeq: graph.stateBytesPerSeq,
    attentionBanks,
    ffnKind: mlp.kind,
    denseIntermediate: mlp.kind === "dense" ? mlp.intermediate : 0,
    denseAct: mlp.act,
    moeNumExperts: mlp.kind === "moe" ? mlp.numExperts : 0,
    moeTopK: mlp.kind === "moe" ? mlp.topK : 0,
    moeRoutedHidden: routedHidden,
    moeIntermediate: mlp.kind === "moe" ? mlp.moeIntermediate : 0,
    moePerExpertParams: perExpertParams,
    moeNumSharedExperts: mlp.kind === "moe" ? mlp.numSharedExperts : 0,
    moeSharedIntermediate: mlp.kind === "moe" ? mlp.sharedIntermediate : 0,
    moeSharedTotalParams: sharedTotalParams,
    ffnBanks,
  };
}

export interface RankSlotBlueprint {
  readonly rank: number;
  readonly node: number;
  readonly card: number;
  readonly die: number;
  readonly dieUnitLabel: "Die" | "Chip";
  readonly tp: number;
  readonly pp: number;
  readonly dp: number;
  readonly ep: number;
  readonly stageLayerRangeLabel: string;
  readonly onActiveLayerStage: boolean;
  readonly qShardLabel: string;
  readonly kvShardLabel: string;
  readonly ffnShardLabel: string;
  readonly expertRange: { readonly start: number; readonly end: number } | null;
  readonly isSelectedRank: boolean;
  readonly isExpertOwner: boolean;
}

export interface PhysicalCardEnclosure {
  readonly key: string;
  readonly node: number;
  readonly card: number;
  readonly ppStagesLabel: string;
  readonly slots: readonly RankSlotBlueprint[];
}

export interface RankShardingMap {
  readonly cardName: string;
  readonly diesPerPhysicalCard: number;
  readonly worldSize: number;
  readonly physicalCards: number;
  readonly nodes: number;
  readonly tpSize: number;
  readonly ppSize: number;
  readonly dpSize: number;
  readonly pcpSize: number;
  readonly dcpSize: number;
  readonly epWorldSize: number;
  readonly enableEp: boolean;
  readonly activeLayerPpStage: number;
  readonly activeLayerStageRangeLabel: string;
  readonly selectedRank: number;
  readonly inspectedExpert: number | null;
  readonly expertOwnerRank: number | null;
  readonly expertOwnerLocationLabel: string | null;
  readonly placementNote: string | null;
  readonly totalPages: number;
  readonly pageIndex: number;
  readonly visibleCards: readonly PhysicalCardEnclosure[];
}

function formatSpan(start: number, count: number, prefix: string): string {
  if (count <= 0) return `${prefix} —`;
  return count === 1 ? `${prefix} ${start}` : `${prefix} ${start}–${start + count - 1}`;
}

function describeAttentionShards(
  spec: ModelSpec,
  version: string,
  a: AttentionSpec,
  tpSize: number,
  tpIndex: number,
  pcpSize: number,
  pcpIndex: number,
): { qShardLabel: string; kvShardLabel: string } {
  const safeTp = Math.max(1, tpSize);
  if (a.kind === "linear_kda") {
    const shards = Math.max(1, linearShards(spec, version, safeTp, Math.max(1, pcpSize)));
    const headParallelPcp = shards > safeTp;
    const shardIdx = headParallelPcp ? pcpIndex * safeTp + tpIndex : tpIndex;
    const nK = a.linearNumKeyHeads ?? a.numHeads;
    const nV = a.linearNumValueHeads ?? a.numHeads;
    const qShardLabel =
      nK % shards === 0 ? formatSpan(shardIdx * (nK / shards), nK / shards, "K头") : `K头 ÷${shards}`;
    const kvShardLabel =
      nV % shards === 0 ? formatSpan(shardIdx * (nV / shards), nV / shards, "V头") : `V头 ÷${shards}`;
    return { qShardLabel, kvShardLabel };
  }

  const qShardLabel =
    a.numHeads % safeTp === 0
      ? formatSpan(tpIndex * (a.numHeads / safeTp), a.numHeads / safeTp, "Q")
      : `Q ÷${safeTp}`;

  if (a.v4 || a.v41) {
    if (a.isKvSource === false && a.kvSourceLayer !== undefined) {
      return { qShardLabel, kvShardLabel: `共享 L${a.kvSourceLayer}` };
    }
    if (a.v4?.ratio === 0 || (a.isKvSource === false && a.kvSourceLayer === undefined)) {
      return { qShardLabel, kvShardLabel: `滑窗 ${a.slidingWindow ?? 128}` };
    }
    return { qShardLabel, kvShardLabel: safeTp > 1 ? "共享KV 复制" : "共享KV" };
  }

  if (a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined)) {
    if (a.kvSharedFrom !== undefined) {
      return { qShardLabel, kvShardLabel: `复用 L${a.kvSharedFrom}` };
    }
    return { qShardLabel, kvShardLabel: safeTp > 1 ? "c_KV 复制" : "c_KV 单头" };
  }

  const kvLayout = getPerRankKvHeadLayout(a, safeTp);
  const nKv = Math.max(1, a.numKvHeads);
  if (safeTp > nKv && safeTp % nKv === 0) {
    const repFactor = safeTp / nKv;
    const headIdx = Math.floor(tpIndex / repFactor);
    return { qShardLabel, kvShardLabel: `KV ${headIdx} (×${repFactor})` };
  }
  if (nKv % safeTp === 0) {
    return {
      qShardLabel,
      kvShardLabel: formatSpan(tpIndex * kvLayout.localKvHeads, kvLayout.localKvHeads, "KV"),
    };
  }
  return { qShardLabel, kvShardLabel: `KV ÷${safeTp}` };
}

export function buildRankShardingMap(
  plan: DeployPlanReport,
  layer: number,
  rank: number,
  expert: number | null,
  maxRanksPerPage = 16,
  requestedPage: number | null = null,
): RankShardingMap {
  const s = plan.inputSummary;
  const q2 = plan.fourQuestions.q2Capacity;
  const worldSize = Math.max(1, q2.currentTotalCards);
  const clampedRank = Math.max(0, Math.min(rank, worldSize - 1));
  const resolved = resolveCatalogLayerSpec(plan.spec, layer) ?? resolveCatalogLayerSpec(plan.spec, 0)!;
  const { attention: a, mlp } = resolved.layer;
  const placement = expertPlacement(plan, layer);

  const stageForLayer = resolved.isDraft
    ? q2.ppStageSlices?.find((sl) => sl.stageIndex === Math.max(0, s.ppSize - 1))
    : q2.ppStageSlices?.find((sl) => layer >= sl.layerStart && layer <= sl.layerEnd);
  const activeLayerPpStage = resolved.isDraft ? Math.max(0, s.ppSize - 1) : (stageForLayer?.stageIndex ?? 0);
  const activeLayerStageRangeLabel = stageForLayer
    ? `L${stageForLayer.layerStart}–${stageForLayer.layerEnd}`
    : `L0–${plan.spec.numLayers - 1}`;

  const validExpert =
    expert !== null && mlp.kind === "moe" && expert >= 0 && expert < mlp.numExperts ? expert : null;
  const expertOwnerRank = validExpert !== null && placement.rankFor ? placement.rankFor(validExpert) : null;
  const dieUnitLabel: "Die" | "Chip" = plan.card.family === "310P" ? "Chip" : "Die";
  const dies = Math.max(1, plan.card.diesPerPhysicalCard);
  const perNode = Math.max(1, plan.placement.perNode);
  const nodes = Math.max(1, Math.ceil(worldSize / perNode));
  const order = plan.placement.order;

  // Build O(perNode <= 16) card layout template so pagination never materializes all worldSize ranks.
  const buildNodeCardTemplate = (rankCount: number) => {
    const map = new Map<number, Array<{ localIdx: number; die: number }>>();
    for (let lr = 0; lr < rankCount; lr++) {
      const phys = order?.[lr] ?? lr;
      const card = Math.floor(phys / dies);
      const die = phys % dies;
      const arr = map.get(card);
      if (arr) arr.push({ localIdx: lr, die });
      else map.set(card, [{ localIdx: lr, die }]);
    }
    return [...map.entries()].map(([card, entries]) => ({
      card,
      entries: entries.sort((x, y) => x.die - y.die || x.localIdx - y.localIdx),
    }));
  };

  const fullNodeRankCount = Math.min(worldSize, perNode);
  const fullTemplate = buildNodeCardTemplate(fullNodeRankCount);
  const lastNodeRankCount = nodes > 1 ? worldSize - (nodes - 1) * perNode : fullNodeRankCount;
  const lastTemplate = nodes > 1 ? buildNodeCardTemplate(lastNodeRankCount) : fullTemplate;
  const fullCardsPerNode = Math.max(1, fullTemplate.length);
  const totalPhysicalCards =
    nodes > 1 ? (nodes - 1) * fullCardsPerNode + lastTemplate.length : fullTemplate.length;

  const safeCap = Math.max(2, maxRanksPerPage);
  const cardsPerPage = Math.max(1, Math.floor(safeCap / dies));
  const totalPages = Math.max(1, Math.ceil(totalPhysicalCards / cardsPerPage));
  const focusTargetRank = expertOwnerRank ?? clampedRank;
  const focusNode = Math.floor(focusTargetRank / perNode);
  const focusLocal = focusTargetRank % perNode;
  const focusTpl = nodes > 1 && focusNode === nodes - 1 ? lastTemplate : fullTemplate;
  const focusCardInNode = Math.max(
    0,
    focusTpl.findIndex((c) => c.entries.some((e) => e.localIdx === focusLocal)),
  );
  const focusCardIdx = focusNode * fullCardsPerNode + focusCardInNode;
  const autoPage = Math.floor(focusCardIdx / cardsPerPage);
  const pageIndex =
    requestedPage !== null && requestedPage >= 0 && requestedPage < totalPages ? requestedPage : autoPage;

  const startCardIdx = pageIndex * cardsPerPage;
  const endCardIdx = Math.min(totalPhysicalCards, startCardIdx + cardsPerPage);
  const moeFlatDiv = Math.max(1, s.tpSize * s.dpSize * s.pcpSize);

  const buildSlotForRank = (r: number): RankSlotBlueprint => {
    const loc = rankLocation(plan, r);
    const onStage = loc.pp === activeLayerPpStage;
    const stageRange = loc.stage
      ? `L${loc.stage.layerStart}–${loc.stage.layerEnd}`
      : activeLayerStageRangeLabel;
    const { qShardLabel, kvShardLabel } = onStage
      ? describeAttentionShards(plan.spec, plan.version, a, s.tpSize, loc.tp, s.pcpSize, loc.pcp)
      : { qShardLabel: "非本层流水段", kvShardLabel: `PP${loc.pp}` };
    const range = placement.rangeFor?.(r) ?? null;
    let ffnShardLabel: string;
    if (!onStage) {
      ffnShardLabel = `承载 ${stageRange}`;
    } else if (mlp.kind === "moe") {
      if (range) {
        ffnShardLabel = `E${range.start}–${range.end}`;
      } else if (!s.enableEp) {
        ffnShardLabel = moeFlatDiv > 1 ? `专家 ÷${moeFlatDiv}` : `E0–${mlp.numExperts - 1}`;
      } else {
        ffnShardLabel = "动态专家映射";
      }
    } else {
      ffnShardLabel = s.tpSize > 1 ? `FFN ÷TP${s.tpSize}` : `FFN 全量`;
    }

    return {
      rank: r,
      node: loc.node,
      card: loc.card,
      die: loc.die,
      dieUnitLabel,
      tp: loc.tp,
      pp: loc.pp,
      dp: loc.dp,
      ep: loc.ep,
      stageLayerRangeLabel: stageRange,
      onActiveLayerStage: onStage,
      qShardLabel,
      kvShardLabel,
      ffnShardLabel,
      expertRange: range,
      isSelectedRank: r === clampedRank,
      isExpertOwner: expertOwnerRank === r,
    };
  };

  const visibleCards: PhysicalCardEnclosure[] = [];
  for (let cardIdx = startCardIdx; cardIdx < endCardIdx; cardIdx++) {
    const node = Math.floor(cardIdx / fullCardsPerNode);
    const cardOffset = cardIdx % fullCardsPerNode;
    const tpl = nodes > 1 && node === nodes - 1 ? lastTemplate : fullTemplate;
    const specCard = tpl[cardOffset];
    if (!specCard) continue;
    const cardSlots = specCard.entries.map((e) => buildSlotForRank(node * perNode + e.localIdx));
    const pps = [...new Set(cardSlots.map((sl) => `PP${sl.pp}`))];
    visibleCards.push({
      key: `n${node}-c${specCard.card}`,
      node,
      card: specCard.card,
      ppStagesLabel: pps.join("/"),
      slots: cardSlots,
    });
  }

  let expertOwnerLocationLabel: string | null = null;
  if (validExpert !== null && expertOwnerRank !== null) {
    const ownerLoc = rankLocation(plan, expertOwnerRank);
    const ownerRange = placement.rangeFor?.(expertOwnerRank);
    const diePart = plan.card.diesPerPhysicalCard > 1 ? ` · ${dieUnitLabel} ${ownerLoc.die}` : "";
    const rangePart = ownerRange ? ` · E${ownerRange.start}–${ownerRange.end}` : "";
    expertOwnerLocationLabel = `E${validExpert} → Rank ${expertOwnerRank}（节点 ${ownerLoc.node} · 卡 ${ownerLoc.card}${diePart}${rangePart}）`;
  }

  return {
    cardName: plan.card.name,
    diesPerPhysicalCard: plan.card.diesPerPhysicalCard,
    worldSize,
    physicalCards: plan.placement.cards,
    nodes: plan.placement.nodes,
    tpSize: s.tpSize,
    ppSize: s.ppSize,
    dpSize: s.dpSize,
    pcpSize: s.pcpSize,
    dcpSize: s.dcpSize,
    epWorldSize: s.epWorldSize,
    enableEp: s.enableEp,
    activeLayerPpStage,
    activeLayerStageRangeLabel,
    selectedRank: clampedRank,
    inspectedExpert: validExpert,
    expertOwnerRank,
    expertOwnerLocationLabel,
    placementNote: mlp.kind === "moe" ? (placement.reason ?? null) : null,
    totalPages,
    pageIndex,
    visibleCards,
  };
}

export interface MatrixGlyphSpec {
  readonly id: string;
  readonly label: string;
  readonly rows: number;
  readonly cols: number;
  readonly multiplicity: number;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly shapeText: string;
  readonly active: boolean;
}

export interface MemorySlotSpec {
  readonly kind: "kv_gqa" | "kv_mla" | "kv_ced" | "linear_state" | "sparse_index" | "engram_table";
  readonly primaryLabel: string;
  readonly secondaryLabel: string;
  readonly slotSegments: readonly {
    readonly label: string;
    readonly flex: number;
    readonly dashed?: boolean;
  }[];
}

export interface LayerOpBlueprint {
  readonly index: number;
  readonly ordinal: string;
  readonly id: string;
  readonly name: string;
  readonly kind: Operator["kind"];
  readonly role: ComputeRole;
  readonly column: 0 | 1;
  readonly outputShape: string;
  readonly totalParams: number;
  readonly activeParams: number;
  readonly layerWeightShare: number;
  readonly activeFractionWithinOp: number;
  readonly shardBadge: string | null;
  readonly matrices: readonly MatrixGlyphSpec[];
  readonly memorySlot: MemorySlotSpec | null;
  readonly residualTap: "entry" | "merge" | "writeback" | "exit" | null;
  readonly inputIndices: readonly number[];
  readonly consumerIndices: readonly number[];
}

export interface LayerTensorBlueprint {
  readonly layerIndex: number;
  readonly isDraft: boolean;
  readonly draftTag: string | null;
  readonly attentionTitle: string;
  readonly ffnTitle: string;
  readonly moeNumExperts: number;
  readonly totalParams: number;
  readonly activeParams: number;
  readonly activeRatio: number;
  readonly residualStreams: number;
  readonly residualMechanismLabel: string;
  readonly rankOnLayerStage: boolean;
  readonly layerPpStage: number;
  readonly rankPpStage: number;
  readonly rankWindow: { size: number; bytesPerToken: number } | null;
  readonly rankKvBytesPerToken: number;
  readonly rankStateBytesPerSeq: number;
  readonly ops: readonly LayerOpBlueprint[];
  readonly columnOps: readonly [readonly LayerOpBlueprint[], readonly LayerOpBlueprint[]];
}

function computeLocalLayerCacheBytes(
  a: AttentionSpec,
  kvElemBytes: number,
  kvCacheDtype: DeployPlanReport["inputSummary"]["kvCacheDtype"],
  tpSize: number,
  dcpSize: number,
  hardwareFamily: DeployPlanReport["card"]["family"],
): { mainKvBytes: number; indexBytes: number; totalBytes: number } {
  if (a.kind === "linear_kda") {
    return { mainKvBytes: 0, indexBytes: 0, totalBytes: 0 };
  }
  const safeTp = Math.max(1, tpSize);
  const safeDcp = Math.max(1, dcpSize);

  if (a.v4) {
    const ratio = a.v4.ratio;
    if (!ratio) return { mainKvBytes: 0, indexBytes: 0, totalBytes: 0 };
    const mainKvBytes = (a.headDim * kvElemBytes) / (ratio * safeDcp);
    const indexBytes = ratio === 4 ? ((a.indexHeadDim ?? 128) + 2) / 4 : 0;
    return { mainKvBytes, indexBytes, totalBytes: mainKvBytes + indexBytes };
  }

  if (a.isKvSource !== undefined) {
    if (!a.isKvSource) return { mainKvBytes: 0, indexBytes: 0, totalBytes: 0 };
    const ratio = Math.max(1, a.kvCompressRatio ?? 1);
    const rows = cedRows(a, hardwareFamily === "A5");
    const mainKvBytes = rows.main / (ratio * safeDcp);
    const indexBytes = rows.index / ratio;
    return { mainKvBytes, indexBytes, totalBytes: mainKvBytes + indexBytes };
  }

  let mainKvBytes = 0;
  if (a.kvSharedFrom === undefined) {
    if (a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined)) {
      mainKvBytes = mlaSlotBytes(a, kvElemBytes, undefined, kvCacheDtype) / safeDcp;
    } else {
      const localKvHeads = Math.max(1, Math.ceil(Math.max(1, a.numKvHeads) / safeTp));
      mainKvBytes = (2 * localKvHeads * Math.max(1, a.headDim) * kvElemBytes) / safeDcp;
    }
  }

  const indexBytes =
    a.kind === "dsa"
      ? Math.max(0, indexerBytesPerTokenLayer(a))
      : a.qsa
        ? (a.qsa.dim * 2) / Math.max(1, a.qsa.ratio)
        : a.msa
          ? a.msa.dim * kvElemBytes
          : 0;

  return { mainKvBytes, indexBytes, totalBytes: mainKvBytes + indexBytes };
}

export function logMatrixExtent(dim: number, maxDim: number, minPx = 12, maxPx = 56): number {
  const safeDim = Math.max(1, dim);
  const safeMax = Math.max(safeDim, maxDim, 2);
  const ratio = safeDim ** 0.36 / safeMax ** 0.36;
  return Number((minPx + (maxPx - minPx) * Math.min(1, Math.max(0, ratio))).toFixed(2));
}

function inferOpRawMatrices(
  op: Operator,
  resolvedLayer: LayerSpec,
  H: number,
): Array<{ id: string; label: string; rows: number; cols: number; multiplicity: number; active: boolean }> {
  const a = resolvedLayer.attention;
  const m = resolvedLayer.mlp;
  const key = op.id.replace(/^layers\.\d+\./, "");
  const mla = a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined);
  const grouped = Boolean(a.v4 || a.v41);

  switch (key) {
    case "engram": {
      if (a.v41?.engramColumns && op.weights.some((w) => w.id === "engram_wkv")) {
        return [
          {
            id: "engram_wkv",
            label: "engram.wkv",
            rows: a.v41.engramColumns,
            cols: (a.v41.streams + 1) * H,
            multiplicity: 1,
            active: true,
          },
        ];
      }
      return [];
    }
    case "linear_attn.qkv": {
      const nk = a.linearNumKeyHeads ?? a.numHeads;
      const nv = a.linearNumValueHeads ?? a.numHeads;
      const dk = a.linearKeyHeadDim ?? a.headDim;
      const dv = a.linearValueHeadDim ?? a.headDim;
      return [
        { id: "qkv", label: "Q·K·V", rows: H, cols: 2 * nk * dk + nv * dv, multiplicity: 1, active: true },
      ];
    }
    case "linear_attn.gate": {
      const total = op.weights.reduce((s, w) => s + w.count, 0);
      if (total <= 0) return [];
      if (a.linearVariant === "kda") {
        const n = a.numHeads;
        const d = a.headDim;
        const w = n * d;
        const mats = [
          { id: "kda_beta", label: "b_proj", rows: H, cols: n, multiplicity: 1, active: true },
          { id: "kda_f_a", label: "f_a", rows: H, cols: d, multiplicity: 1, active: true },
          { id: "kda_f_b", label: "f_b", rows: d, cols: w, multiplicity: 1, active: true },
        ];
        if (a.separateGate) {
          mats.push({
            id: "g_proj",
            label: "g_proj",
            rows: H,
            cols: n * (a.vHeadDim ?? d),
            multiplicity: 1,
            active: true,
          });
        } else {
          mats.push(
            { id: "kda_g_a", label: "g_a", rows: H, cols: d, multiplicity: 1, active: true },
            { id: "kda_g_b", label: "g_b", rows: d, cols: w, multiplicity: 1, active: true },
          );
        }
        return mats;
      }
      const nv = a.linearNumValueHeads ?? a.numHeads;
      const dv = a.linearValueHeadDim ?? a.headDim;
      if (a.linearVariant === "gdn") {
        return [
          { id: "in_proj_z", label: "in_proj_z", rows: H, cols: nv * dv, multiplicity: 1, active: true },
          { id: "in_proj_ba", label: "in_proj_ba", rows: H, cols: 2 * nv, multiplicity: 1, active: true },
        ];
      }
      return [
        {
          id: "gate_beta",
          label: "gate_beta",
          rows: H,
          cols: nv * dv + nv,
          multiplicity: 1,
          active: true,
        },
      ];
    }
    case "linear_attn.conv": {
      const nk = a.linearNumKeyHeads ?? a.numHeads;
      const nv = a.linearNumValueHeads ?? a.numHeads;
      const dk = a.linearKeyHeadDim ?? a.headDim;
      const dv = a.linearValueHeadDim ?? a.headDim;
      const convK = a.linearConvKernelDim ?? 4;
      return [
        {
          id: "conv",
          label: `Conv${convK}`,
          rows: convK,
          cols: 2 * nk * dk + nv * dv,
          multiplicity: 1,
          active: true,
        },
      ];
    }
    case "self_attn.q_a": {
      const rank = a.qLoraRank ?? 1536;
      return [{ id: "q_a", label: "W_qa", rows: H, cols: rank, multiplicity: 1, active: true }];
    }
    case "self_attn.q": {
      const dh = mla ? (a.qkNopeHeadDim ?? 128) + (a.qkRopeHeadDim ?? 0) : a.headDim;
      const inDim = (mla || grouped) && a.qLoraRank ? a.qLoraRank : H;
      const outDim = a.numHeads * dh;
      return [{ id: "q", label: "W_Q", rows: inDim, cols: outDim, multiplicity: 1, active: true }];
    }
    case "self_attn.kv": {
      if (grouped) {
        return [{ id: "kv_shared", label: "W_KV", rows: H, cols: a.headDim, multiplicity: 1, active: true }];
      }
      if (mla) {
        if (a.kvSharedFrom !== undefined) return [];
        const cols = (a.kvLoraRank ?? 512) + (a.qkRopeHeadDim ?? 0);
        return [{ id: "kv_a", label: "W_kva", rows: H, cols, multiplicity: 1, active: true }];
      }
      const cols = Math.max(1, a.numKvHeads) * a.headDim;
      return [{ id: "kv", label: "W_K, W_V", rows: H, cols, multiplicity: 2, active: true }];
    }
    case "self_attn.index": {
      if (
        op.weights.some((w) => w.id === "dsa_indexer") &&
        a.qLoraRank &&
        a.indexNumHeads &&
        a.indexHeadDim
      ) {
        return [
          {
            id: "dsa_idx",
            label: "indexer.wq_b",
            rows: a.qLoraRank,
            cols: a.indexNumHeads * a.indexHeadDim,
            multiplicity: 1,
            active: true,
          },
        ];
      }
      return [];
    }
    case "self_attn.attend": {
      if (mla) {
        const kvLora = a.kvLoraRank ?? 512;
        const cols = a.numHeads * ((a.qkNopeHeadDim ?? 128) + (a.vHeadDim ?? 128));
        return [{ id: "kv_b", label: "W_kvb", rows: kvLora, cols, multiplicity: 1, active: true }];
      }
      return [];
    }
    case "self_attn.gate": {
      const out: Array<{
        id: string;
        label: string;
        rows: number;
        cols: number;
        multiplicity: number;
        active: boolean;
      }> = [];
      if (op.weights.some((w) => w.id === "output_gate")) {
        const qd = a.numHeads * (mla ? (a.qkNopeHeadDim ?? 128) + (a.qkRopeHeadDim ?? 0) : a.headDim);
        out.push({ id: "output_gate", label: "W_gate", rows: H, cols: qd, multiplicity: 1, active: true });
      }
      if (op.weights.some((w) => w.id === "g_proj")) {
        const gd = a.numHeads * (a.vHeadDim ?? a.headDim);
        out.push({ id: "g_proj", label: "g_proj", rows: H, cols: gd, multiplicity: 1, active: true });
      }
      return out;
    }
    case "attn.o_proj": {
      const gp = a.v4 ?? a.v41;
      if (gp) {
        const groupIn = Math.max(1, Math.round((a.numHeads * a.headDim) / Math.max(1, gp.groups)));
        return [
          {
            id: "o_a",
            label: "W_oa",
            rows: groupIn,
            cols: gp.outputRank,
            multiplicity: gp.groups,
            active: true,
          },
          {
            id: "o_b",
            label: "W_ob",
            rows: gp.groups * gp.outputRank,
            cols: H,
            multiplicity: 1,
            active: true,
          },
        ];
      }
      const inDim =
        a.kind === "linear_kda"
          ? (a.linearNumValueHeads ?? a.numHeads) * (a.linearValueHeadDim ?? a.headDim)
          : mla
            ? a.numHeads * (a.vHeadDim ?? 128)
            : a.numHeads * a.headDim;
      return [{ id: "o", label: "W_O", rows: inDim, cols: H, multiplicity: 1, active: true }];
    }
    case "mlp.up": {
      if (m.kind !== "dense") return [];
      return [
        { id: "gate_up", label: "Gate, Up", rows: H, cols: m.intermediate, multiplicity: 2, active: true },
      ];
    }
    case "mlp.down": {
      if (m.kind !== "dense") return [];
      return [{ id: "down", label: "Down", rows: m.intermediate, cols: H, multiplicity: 1, active: true }];
    }
    case "mlp.router": {
      if (m.kind !== "moe" || !op.weights.some((w) => w.id === "router")) return [];
      return [{ id: "router", label: "Router", rows: H, cols: m.numExperts, multiplicity: 1, active: true }];
    }
    case "mlp.routed_down": {
      if (m.kind !== "moe" || !m.routedHidden) return [];
      return [{ id: "r_down", label: "W_in", rows: H, cols: m.routedHidden, multiplicity: 1, active: true }];
    }
    case "mlp.experts": {
      if (m.kind !== "moe") return [];
      const R = m.routedHidden ?? H;
      return [
        { id: "exp_gu", label: "Gate, Up", rows: R, cols: m.moeIntermediate, multiplicity: 2, active: true },
        { id: "exp_d", label: "Down", rows: m.moeIntermediate, cols: R, multiplicity: 1, active: true },
      ];
    }
    case "mlp.routed_up": {
      if (m.kind !== "moe" || !m.routedHidden) return [];
      return [{ id: "r_up", label: "W_out", rows: m.routedHidden, cols: H, multiplicity: 1, active: true }];
    }
    case "mlp.shared": {
      if (m.kind !== "moe" || m.numSharedExperts <= 0) return [];
      return [
        {
          id: "sh_gu",
          label: "Gate, Up",
          rows: H,
          cols: m.sharedIntermediate,
          multiplicity: 2 * m.numSharedExperts,
          active: true,
        },
        {
          id: "sh_d",
          label: "Down",
          rows: m.sharedIntermediate,
          cols: H,
          multiplicity: m.numSharedExperts,
          active: true,
        },
      ];
    }
    default:
      return [];
  }
}

function buildOpMemorySlot(
  op: Operator,
  resolvedLayer: LayerSpec,
  spec: ModelSpec,
  plan: DeployPlanReport,
  clampedRank: number,
  rankOnLayerStage: boolean,
  layerPpStage: number,
): MemorySlotSpec | null {
  const a = resolvedLayer.attention;
  const key = op.id.replace(/^layers\.\d+\./, "");
  const s = plan.inputSummary;
  const tp = Math.max(1, s.tpSize);
  const dcp = Math.max(1, s.dcpSize);
  const kvElemBytes = kvDtypeBytes(s.kvCacheDtype, plan.wave4Arch.hasMla);
  const localCache = computeLocalLayerCacheBytes(a, kvElemBytes, s.kvCacheDtype, tp, dcp, plan.card.family);
  const offStageKvNote = `R${clampedRank} 不承载本层 (本层在 PP${layerPpStage}，单卡 0 B/tok)`;
  const offStageStateNote = `R${clampedRank} 不承载本层 (本层在 PP${layerPpStage}，单卡 0 B/序列)`;

  if (key === "engram" && spec.engram?.enabled) {
    const offloaded = resolveEngramHostOffload(spec, plan);
    return {
      kind: "engram_table",
      primaryLabel: `${spec.engram.kind === "ple" ? "PLE" : "Engram"} 记忆表`,
      secondaryLabel: offloaded
        ? `Host DRAM 查表 · 宽 ${spec.engram.hiddenSize}`
        : rankOnLayerStage
          ? `NPU HBM 常驻 · 宽 ${spec.engram.hiddenSize}`
          : `R${clampedRank} 不承载本层 (本层在 PP${layerPpStage}，单卡 0 B)`,
      slotSegments: [
        { label: offloaded ? "Host Table" : "HBM Table", flex: 3, dashed: offloaded },
        { label: `×${spec.engram.hiddenSize}`, flex: 1 },
      ],
    };
  }

  if (key === "linear_attn.conv" || key === "linear_attn.state") {
    const shards = Math.max(1, linearShards(spec, plan.version, tp, s.pcpSize));
    const st = linearStateBytesPerSeqLayer(a, shards, s.numSpecTokens);
    const localV = Math.max(1, Math.ceil((a.linearNumValueHeads ?? a.numHeads) / shards));
    const dK = a.linearKeyHeadDim ?? a.headDim;
    const dV = a.linearValueHeadDim ?? a.headDim;
    const specTok = Math.max(0, Math.round(s.numSpecTokens));
    const convW = Math.max(1, (a.linearConvKernelDim ?? 4) - 1 + specTok);
    const blocksTag = st.stateBlocksPerSeq > 1 ? ` (含 ×${st.stateBlocksPerSeq} 投机块)` : "";
    if (key === "linear_attn.conv") {
      const totalConvBytes = st.convBytes * st.stateBlocksPerSeq;
      const tapGroup = convTapGrouping(convW, 6);
      let cursor = convW;
      const tapSegments = tapGroup.groupCounts.map((span) => {
        const hi = cursor;
        const lo = cursor - span + 1;
        cursor -= span;
        return {
          label: span === 1 ? `t−${hi}` : `t−${hi}..t−${lo}`,
          flex: span,
        };
      });
      return {
        kind: "linear_state",
        primaryLabel: tapGroup.groupLabel
          ? `短卷积历史窗 (${convW} 步 · ${tapGroup.groupLabel})`
          : `短卷积历史窗 (${convW} 步)`,
        secondaryLabel: rankOnLayerStage
          ? `单卡 ${fmtBytes(totalConvBytes)} / 序列${blocksTag}`
          : offStageStateNote,
        slotSegments: tapSegments,
      };
    }
    const totalRecurrentBytes = st.recurrentBytes * st.stateBlocksPerSeq;
    return {
      kind: "linear_state",
      primaryLabel: `固定递推态 S [${localV} × ${dV} × ${dK}]`,
      secondaryLabel: rankOnLayerStage
        ? `单卡 ${fmtBytes(totalRecurrentBytes)} / 序列${blocksTag} · O(1) 不随上下文增长`
        : offStageStateNote,
      slotSegments: [
        { label: `S (${localV}头)`, flex: 3 },
        { label: `${dV}×${dK}`, flex: 2 },
      ],
    };
  }

  if (key === "self_attn.index") {
    const idxBytes = localCache.indexBytes;
    const topK = a.sparseTopK ?? a.qsa?.budget ?? (a.msa ? a.msa.topK : 2048);
    const reused = a.reusedIndexFrom ?? a.v41?.indexLayer;
    const isReused = reused !== undefined && reused !== resolvedLayer.index;
    const fmtIdx = Number.isInteger(idxBytes) ? String(idxBytes) : idxBytes.toFixed(1);
    return {
      kind: "sparse_index",
      primaryLabel: isReused ? `复用 L${reused} 候选索引` : `Top ≤${topK} 稀疏筛选`,
      secondaryLabel:
        isReused || idxBytes <= 0
          ? "本层新增索引缓存 0 B/tok"
          : rankOnLayerStage
            ? `索引键 +${fmtIdx} B/tok (TP 复制)`
            : offStageKvNote,
      slotSegments: [
        { label: isReused ? `来自 L${reused}` : "索引键", flex: 2, dashed: isReused },
        { label: `≤${topK}`, flex: 1 },
      ],
    };
  }

  if (key === "self_attn.cache") {
    if (a.v4 || a.v41) {
      const donor = a.isKvSource === false ? a.kvSourceLayer : undefined;
      const localOnly = a.v4?.ratio === 0 || (a.isKvSource === false && donor === undefined);
      if (localOnly) {
        return {
          kind: "kv_ced",
          primaryLabel: `局部滑动窗口 (${a.slidingWindow ?? 128} 位置)`,
          secondaryLabel: "不写入长历史全局 KV (0 B/tok)",
          slotSegments: [{ label: `SWA ${a.slidingWindow ?? 128}`, flex: 1, dashed: true }],
        };
      }
      if (donor !== undefined) {
        return {
          kind: "kv_ced",
          primaryLabel: `共享来源 L${donor} 全局 KV`,
          secondaryLabel: `新增全局写入 0 B/tok · 局部窗 ${a.slidingWindow ?? 128}`,
          slotSegments: [
            { label: `复用 L${donor}`, flex: 2, dashed: true },
            { label: `窗 ${a.slidingWindow ?? 128}`, flex: 1 },
          ],
        };
      }
      const perTok = Math.round(localCache.mainKvBytes);
      const ratio = a.v4?.ratio ?? a.kvCompressRatio ?? 1;
      const titlePrefix = a.v4 ? "本层压缩 KV" : "跨层 KV 源";
      return {
        kind: "kv_ced",
        primaryLabel: `${titlePrefix} (${ratio}:1 写入)`,
        secondaryLabel: rankOnLayerStage
          ? `主 KV +${fmtBytes(perTok)} / tok${dcp > 1 ? ` (÷DCP${dcp})` : " (TP 复制)"}`
          : offStageKvNote,
        slotSegments: [
          { label: `主 KV (${ratio}:1)`, flex: 3 },
          { label: `窗 ${a.slidingWindow ?? 128}`, flex: 1 },
        ],
      };
    }

    if (a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined)) {
      if (a.kvSharedFrom !== undefined) {
        return {
          kind: "kv_mla",
          primaryLabel: `复用 L${a.kvSharedFrom} 潜向量 KV`,
          secondaryLabel: "本层新增主 KV 0 B/tok",
          slotSegments: [{ label: `共享 L${a.kvSharedFrom}`, flex: 1, dashed: true }],
        };
      }
      const latent = a.kvLoraRank ?? 512;
      const rope = a.qkRopeHeadDim ?? 0;
      const slotBytes = Math.round(localCache.mainKvBytes);
      const segments =
        rope > 0
          ? [
              { label: `c_KV ${latent}`, flex: latent },
              { label: `k_pe ${rope}`, flex: rope },
            ]
          : [{ label: `c_KV ${latent}`, flex: 1 }];
      return {
        kind: "kv_mla",
        primaryLabel: rope > 0 ? `MLA 潜向量 [${latent} + ${rope}]` : `MLA 潜向量 [${latent}]`,
        secondaryLabel: rankOnLayerStage
          ? a.slidingWindow
            ? `单卡滑窗 ${a.slidingWindow} · 窗内 ${fmtBytes(slotBytes)}/tok · 封顶 ${fmtBytes(slotBytes * a.slidingWindow)}`
            : `单卡主 KV +${fmtBytes(slotBytes)} / tok${dcp > 1 ? ` (÷DCP${dcp})` : " (TP 复制)"}`
          : offStageKvNote,
        slotSegments: segments,
      };
    }

    const kvLayout = getPerRankKvHeadLayout(a, tp);
    const localBytes = Math.round(localCache.mainKvBytes);
    const replicated = tp > Math.max(1, a.numKvHeads);
    return {
      kind: "kv_gqa",
      primaryLabel: `K · V 缓存槽 (${kvLayout.localKvHeads} 头 × ${a.headDim})`,
      secondaryLabel: rankOnLayerStage
        ? `单卡主 KV +${fmtBytes(localBytes)} / tok${replicated ? " (含 KV 复制)" : ""}`
        : offStageKvNote,
      slotSegments: [
        { label: `K (${kvLayout.localKvHeads}×${a.headDim})`, flex: 1 },
        { label: `V (${kvLayout.localKvHeads}×${a.headDim})`, flex: 1 },
      ],
    };
  }

  return null;
}

function describeOpShardBadge(
  op: Operator,
  resolvedLayer: LayerSpec,
  plan: DeployPlanReport,
  rank: number,
  rankOnLayerStage: boolean,
  layerPpStage: number,
): string | null {
  const s = plan.inputSummary;
  const tp = Math.max(1, s.tpSize);
  const a = resolvedLayer.attention;
  const m = resolvedLayer.mlp;
  const key = op.id.replace(/^layers\.\d+\./, "");
  const mla = a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined);

  if (key === "engram") {
    return resolveEngramHostOffload(plan.spec, plan) ? "Host DRAM" : "NPU 常驻";
  }
  if (key === "mlp.experts" && m.kind === "moe") {
    if (!rankOnLayerStage) return `位于 PP${layerPpStage}`;
    const placement = expertPlacement(plan, resolvedLayer.index);
    const range = placement.rangeFor?.(rank);
    if (range) return `EP${s.epWorldSize} · R${rank}: E${range.start}–${range.end}`;
    if (!s.enableEp) {
      const moeFlatDiv = Math.max(1, tp * s.dpSize * s.pcpSize);
      return moeFlatDiv > 1 ? `专家 ÷${moeFlatDiv}` : `${m.numExperts} 专家`;
    }
    return "动态专家映射";
  }
  if (key === "mlp.router" && m.kind === "moe") {
    return `${m.topK} / ${m.numExperts} 激活`;
  }
  if (key === "mlp.shared" && m.kind === "moe") {
    if (tp <= 1) return "全 token 激活";
    return s.enableEp && s.enableSharedExpertDp ? "DP 复制" : `÷TP${tp}`;
  }
  if (tp <= 1) return null;
  if (key === "self_attn.q_a" || (key === "self_attn.kv" && (mla || a.v4 || a.v41))) {
    return "TP 复制";
  }
  if (key === "self_attn.kv") {
    return tp > Math.max(1, a.numKvHeads)
      ? `KV 复制 ×${Math.ceil(tp / Math.max(1, a.numKvHeads))}`
      : `按头 ÷TP${tp}`;
  }
  if (key === "self_attn.q" || key === "self_attn.attend" || key === "linear_attn.qkv" || key === "mlp.up") {
    return `按列 ÷TP${tp}`;
  }
  if (key === "attn.o_proj" || key === "mlp.down") {
    return `按行 ÷TP${tp} · AllReduce`;
  }
  return null;
}

export function buildLayerTensorBlueprint(
  m: Model,
  plan: DeployPlanReport,
  graph: LayerGraph,
  layer: number,
  rank: number,
): LayerTensorBlueprint {
  const { spec, params } = m;
  const s = plan.inputSummary;
  const q2 = plan.fourQuestions.q2Capacity;
  const worldSize = Math.max(1, q2.currentTotalCards);
  const clampedRank = Math.max(0, Math.min(rank, worldSize - 1));
  const rankLoc = rankLocation(plan, clampedRank);
  const resolved = resolveCatalogLayerSpec(spec, layer) ?? resolveCatalogLayerSpec(spec, 0)!;
  const H = resolved.hidden;

  const stageForLayer = resolved.isDraft
    ? q2.ppStageSlices?.find((sl) => sl.stageIndex === Math.max(0, s.ppSize - 1))
    : q2.ppStageSlices?.find((sl) => layer >= sl.layerStart && layer <= sl.layerEnd);
  const layerPpStage = resolved.isDraft ? Math.max(0, s.ppSize - 1) : (stageForLayer?.stageIndex ?? 0);
  const rankOnLayerStage = rankLoc.pp === layerPpStage;

  let layerTotal = 0;
  let layerActive = 0;
  if (!resolved.isDraft && params.perLayer[layer]) {
    layerTotal = params.perLayer[layer]!.total;
    layerActive = params.perLayer[layer]!.active;
  } else {
    const items = [...layerParams(resolved.layer, H), ...draftAdapterParams(spec, resolved)];
    layerTotal = items.reduce((sum, x) => sum + x.count, 0);
    layerActive = items.filter((x) => x.active).reduce((sum, x) => sum + x.count, 0);
  }

  const rawByOp = graph.ops.map((op) => inferOpRawMatrices(op, resolved.layer, H));
  let maxMatrixDim = H;
  for (const list of rawByOp) {
    for (const mat of list) {
      if (mat.rows > maxMatrixDim) maxMatrixDim = mat.rows;
      if (mat.cols > maxMatrixDim) maxMatrixDim = mat.cols;
    }
  }

  const postAttnIdx = graph.ops.findIndex((op) => op.id.endsWith(".post_attention_layernorm"));
  const splitIdx = postAttnIdx >= 0 ? postAttnIdx : Math.ceil(graph.ops.length / 2);

  const idToIndex = new Map<string, number>();
  graph.ops.forEach((op, idx) => {
    idToIndex.set(op.id, idx);
  });

  const ops: LayerOpBlueprint[] = graph.ops.map((op, idx) => {
    const totalOpParams = op.weights.reduce((sum, w) => sum + w.count, 0);
    const activeOpParams = op.weights.reduce((sum, w) => sum + (w.active ? w.count : 0), 0);
    const key = op.id.replace(/^layers\.\d+\./, "");
    const matrices: MatrixGlyphSpec[] = rawByOp[idx]!.map((raw) => ({
      id: raw.id,
      label: raw.label,
      rows: raw.rows,
      cols: raw.cols,
      multiplicity: raw.multiplicity,
      widthPx: logMatrixExtent(raw.cols, maxMatrixDim, 12, 56),
      heightPx: logMatrixExtent(raw.rows, maxMatrixDim, 12, 56),
      shapeText:
        raw.multiplicity > 1
          ? `${raw.multiplicity} × [${raw.rows} × ${raw.cols}]`
          : `[${raw.rows} × ${raw.cols}]`,
      active: raw.active,
    }));

    const residualTap: LayerOpBlueprint["residualTap"] =
      key === "input"
        ? "entry"
        : key === "input_layernorm" || key === "post_attention_layernorm"
          ? "merge"
          : key === "residual.attn"
            ? "writeback"
            : key === "output"
              ? "exit"
              : null;

    const inputIndices = op.inputs
      .map((inId) => idToIndex.get(inId))
      .filter((v): v is number => v !== undefined);
    const consumerIndices: number[] = [];
    graph.ops.forEach((other, cIdx) => {
      if (other.inputs.includes(op.id)) consumerIndices.push(cIdx);
    });

    return {
      index: idx,
      ordinal: opNumber(idx),
      id: op.id,
      name: op.name,
      kind: op.kind,
      role: computeRole(op),
      column: idx < splitIdx ? 0 : 1,
      outputShape: op.output,
      totalParams: totalOpParams,
      activeParams: activeOpParams,
      layerWeightShare: layerTotal > 0 ? totalOpParams / layerTotal : 0,
      activeFractionWithinOp: totalOpParams > 0 ? activeOpParams / totalOpParams : 1,
      shardBadge: describeOpShardBadge(op, resolved.layer, plan, clampedRank, rankOnLayerStage, layerPpStage),
      matrices,
      memorySlot: buildOpMemorySlot(
        op,
        resolved.layer,
        spec,
        plan,
        clampedRank,
        rankOnLayerStage,
        layerPpStage,
      ),
      residualTap,
      inputIndices,
      consumerIndices,
    };
  });

  const residualMechanismLabel = resolved.layer.ihcStreams
    ? `${graph.residualStreams} 路 IHC 残差总线`
    : resolved.layer.hyperConnection
      ? `${graph.residualStreams} 路 HC 门控残差`
      : resolved.layer.attentionResidual
        ? `分块注意力残差 (块宽 ${resolved.layer.attentionResidual.blockSize})`
        : graph.residualStreams > 1
          ? `${graph.residualStreams} 路 mHC 残差总线`
          : "单路标准残差 [T × H]";

  const kvElemBytes = kvDtypeBytes(s.kvCacheDtype, plan.wave4Arch.hasMla);
  const a = resolved.layer.attention;
  const tp = Math.max(1, s.tpSize);
  const dcp = Math.max(1, s.dcpSize);
  const shards = Math.max(1, linearShards(spec, plan.version, tp, s.pcpSize));
  const localCache = computeLocalLayerCacheBytes(a, kvElemBytes, s.kvCacheDtype, tp, dcp, plan.card.family);
  const localOnly = a.slidingWindow && !a.v4 && a.isKvSource === undefined;
  const rankKvBytesPerToken = rankOnLayerStage && !localOnly ? Math.round(localCache.totalBytes) : 0;
  const rankWindow =
    rankOnLayerStage && a.slidingWindow
      ? localOnly
        ? { size: a.slidingWindow, bytesPerToken: localCache.totalBytes }
        : (globalKvLayout({ ...plan, spec: { ...spec, layers: [resolved.layer] } }, kvElemBytes).windows[0] ??
          null)
      : null;
  const rankStateBytesPerSeq =
    rankOnLayerStage && a.kind === "linear_kda"
      ? linearStateBytesPerSeqLayer(a, shards, s.numSpecTokens).totalBytes
      : 0;

  return {
    layerIndex: layer,
    isDraft: resolved.isDraft,
    draftTag: resolveDraftTag(spec, resolved),
    attentionTitle: graph.attention,
    ffnTitle: resolved.layer.mlp.kind === "moe" ? "MoE 稀疏前馈与残差" : "Dense 稠密前馈与残差",
    moeNumExperts: resolved.layer.mlp.kind === "moe" ? resolved.layer.mlp.numExperts : 0,
    totalParams: layerTotal,
    activeParams: layerActive,
    activeRatio: layerTotal > 0 ? layerActive / layerTotal : 1,
    residualStreams: graph.residualStreams,
    residualMechanismLabel,
    rankOnLayerStage,
    layerPpStage,
    rankPpStage: rankLoc.pp,
    rankWindow,
    rankKvBytesPerToken,
    rankStateBytesPerSeq,
    ops,
    columnOps: [ops.filter((o) => o.column === 0), ops.filter((o) => o.column === 1)],
  };
}
