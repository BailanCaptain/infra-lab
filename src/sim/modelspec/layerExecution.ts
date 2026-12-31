import {
  fmtBytes,
  indexerBytesPerTokenLayer,
  kvBytesPerTokenLayer,
  linearStateBytesPerSeqLayer,
  mlaSlotBytes,
} from "./analyze";
import { cedDecodeRows, kpoolDecodeRows } from "./deploy/decodeKvTraffic";
import { getCatalogDraftLayerCount, resolveCatalogLayerSpec } from "./draftWeights";
import { buildLayerGraph, type LayerGraph, type Operator, type OpKind } from "./graph";
import { computeEpExpertRange, parallelCoordinates } from "./placement";
import {
  HIF8_BYTES_PER_ELEM,
  type KvCacheDtype,
  MXFP4_BYTES_PER_ELEM,
  MXFP8_BYTES_PER_ELEM,
  matchNativeFloatToken,
} from "./precisions";
import type {
  AttentionSpec,
  LayerSpec,
  MlpSpec,
  ModelSpec,
  QuantLayerPrecisionEntry,
  QuantModuleRole,
} from "./types";

export type ComputePhase = "prefill" | "decode";
export type ComputeUnit = "cube" | "vector" | "mte" | "hccl";
export type MatrixRole = "input" | "weight" | "partial" | "output" | "kv" | "comm";
export type BottleneckKind = "compute" | "memory" | "comm" | "mixed";
export type ParallelDomain = "single" | "tp" | "ep";
export type CommKind = "none" | "allreduce" | "alltoall_dispatch" | "alltoall_combine" | "h2d_gather";
export type ShardingAxis =
  | "replicated"
  | "column_tp"
  | "row_tp"
  | "kv_head_tp"
  | "expert_ep"
  | "comm_allreduce"
  | "comm_alltoall"
  | "host_offload";
export type KvMode = "standard" | "mla" | "linear_state" | "sliding_window" | "compressed_kv" | "shared_kv";
export type KvAction =
  | "none"
  | "write"
  | "read"
  | "read_write"
  | "state_update"
  | "shared_read"
  | "engram_lookup";

export interface LayerExecutionConfig {
  phase: ComputePhase;
  prefillTokens: number;
  decodeBatch?: number | undefined;
  contextLen?: number | undefined;
  tp: number;
  ep: number;
  pp?: number | undefined;
  dp?: number | undefined;
  pcp?: number | undefined;
  dcp?: number | undefined;
  enableSharedExpertDp?: boolean | undefined;
  weightBytes: number;
  expertWeightBytes?: number | undefined;
  moduleWeightBytes?: ((opKey: string) => number | undefined) | undefined;
  kvBytes: number;
  kvCacheDtype?: KvCacheDtype | undefined;
  rank?: number | undefined;
  sharded?: boolean | undefined;
}

export interface RankLaneSlice {
  readonly rankIndex: number;
  readonly label: string;
  readonly sliceLabel: string;
  readonly weightLabel: string;
  readonly outputLabel: string;
  readonly role: MatrixRole;
  readonly weightReadBytes?: number | undefined;
  readonly expertRange?: { readonly start: number; readonly end: number } | null | undefined;
  readonly activeExpertIds?: readonly number[] | undefined;
}

export interface MoeStepPreview {
  readonly numExperts: number;
  readonly topK: number;
  readonly activeIds: readonly number[];
  readonly localRange: { readonly start: number; readonly end: number; readonly count: number } | null;
  readonly localHits: readonly number[];
  readonly remoteHits: readonly number[];
  readonly sharedExperts: number;
  readonly routedHidden?: number | undefined;
}

export interface ExecutionStep {
  readonly id: string;
  readonly stepIndex: number;
  readonly opIndex: number;
  readonly opId: string;
  readonly kind: OpKind | "comm";
  readonly name: string;
  readonly shortLabel: string;
  readonly isCommStep: boolean;
  readonly unit: ComputeUnit;
  readonly bottleneck: BottleneckKind;
  readonly inputRole: MatrixRole;
  readonly outputRole: MatrixRole;
  readonly hasWeight: boolean;
  readonly logicalInputShape: string;
  readonly logicalOutputShape: string;
  readonly localInputShape: string;
  readonly localOutputShape: string;
  readonly weightShape: string | null;
  readonly shardNote: string;
  readonly shardingAxis: ShardingAxis;
  readonly parallelDomain: ParallelDomain;
  readonly groupTotalRanks: number;
  readonly visibleRankCount: number;
  readonly foldedRankCount: number;
  readonly activeGroupRank: number;
  readonly ranks: readonly RankLaneSlice[];
  readonly upstreamStepIds: readonly string[];
  readonly upstreamStepIndices: readonly number[];
  readonly downstreamStepIndices: readonly number[];
  readonly moe?: MoeStepPreview | undefined;
  readonly comm: CommKind;
  readonly commBytes: number;
  readonly kvAction: KvAction;
  readonly kvSummary: string;
  readonly residentBytesPerRank: number;
  readonly deltaKvTokens: number;
  readonly weightReadBytes: number;
  readonly activationBytes: number;
  readonly kvTrafficBytes: number;
  readonly flops: number;
  readonly arithmeticIntensity: number;
  readonly relativeDurationWeight: number;
  readonly summary: string;
}

export interface LayerExecutionPlan {
  readonly layerIndex: number;
  readonly graph: LayerGraph;
  readonly attentionName: string;
  readonly mlpKind: MlpSpec["kind"];
  readonly residualStreams: number;
  readonly phase: ComputePhase;
  readonly effectiveTokens: number;
  readonly decodeBatch: number;
  readonly contextLen: number;
  readonly sharded: boolean;
  readonly tp: number;
  readonly ep: number;
  readonly visibleRankCount: number;
  readonly totalParallelWidth: number;
  readonly foldedRankCount: number;
  readonly kvMode: KvMode;
  readonly kvLabel: string;
  readonly mlaSplit?: { readonly latentDim: number; readonly ropeDim: number } | undefined;
  readonly kvBeforeBytesPerRank: number;
  readonly kvAfterBytesPerRank: number;
  readonly kvWriteStepIndex: number;
  readonly steps: readonly ExecutionStep[];
  readonly opToStepIndex: readonly number[];
  readonly totals: {
    readonly flops: number;
    readonly weightReadBytes: number;
    readonly kvTrafficBytes: number;
    readonly commBytes: number;
    readonly commStepCount: number;
  };
}

export { kvDtypeBytes } from "./precisions";
export function weightPrecisionBytes(precision: string): number {
  const head =
    precision
      .trim()
      .toLowerCase()
      .split(/[\s(（]/)[0] ?? "";
  if (head === "bf16" || head === "fp16" || head === "float" || head === "bfloat16" || head === "float16") {
    return 2;
  }
  if (head === "fp32" || head === "float32") return 4;
  const nativeMatch = matchNativeFloatToken(head);
  if (nativeMatch === "mxfp8") return MXFP8_BYTES_PER_ELEM;
  if (nativeMatch === "mxfp4") return MXFP4_BYTES_PER_ELEM;
  if (nativeMatch === "hif8") return HIF8_BYTES_PER_ELEM;
  if (head.includes("w4") || head.includes("fp4") || head.includes("int4")) return 0.5;
  if (head.includes("w8") || head.includes("fp8") || head.includes("int8")) return 1;
  return 2;
}

const OP_KEY_QUANT_ROLES: Readonly<Record<string, readonly QuantModuleRole[]>> = {
  engram: ["engram.wkv", "ple.key_proj", "ple.value_proj"],
  "linear_attn.qkv": ["linear_qkvz_proj", "qkv_proj", "q_proj"],
  "linear_attn.gate": ["linear_ba_proj", "linear_gate_proj", "f_a_proj", "g_a_proj", "g_proj"],
  "self_attn.q_a": ["q_a_proj", "qkv_a_proj"],
  "self_attn.q": ["q_b_proj", "q_proj", "qkv_proj"],
  "self_attn.kv": ["kv_a_proj_with_mqa", "qkv_a_proj", "k_proj", "v_proj", "qkv_proj"],
  "self_attn.cache": ["compressor.wkv", "compressor.wgate"],
  "self_attn.index": ["indexer", "indexer.compressor.wkv", "indexer.compressor.wgate"],
  "self_attn.attend": ["kv_b_proj"],
  "self_attn.gate": ["g_proj"],
  "attn.o_proj": ["o_proj", "o_a_proj", "o_b_proj"],
  "mlp.up": ["mlp.gate_up_proj", "mlp.gate_proj", "mlp.up_proj"],
  "mlp.down": ["mlp.down_proj"],
  "mlp.routed_down": ["routed_expert_down_proj"],
  "mlp.routed_up": ["routed_expert_up_proj"],
  "mlp.shared": ["shared_experts", "shared_experts.gate_proj", "shared_experts.down_proj"],
};

function resolveWeightedPrecisionBytes(
  counts: Readonly<Record<string, number>> | undefined,
  total: number | undefined,
): number | undefined {
  if (!counts || !total || total <= 0) return undefined;
  let weighted = 0;
  let sum = 0;
  for (const [tok, cnt] of Object.entries(counts)) {
    if (cnt > 0) {
      weighted += cnt * weightPrecisionBytes(tok);
      sum += cnt;
    }
  }
  return sum > 0 ? weighted / sum : undefined;
}

export function resolveLayerOpWeightBytes(
  entry: QuantLayerPrecisionEntry | undefined,
  opKey: string,
): number | undefined {
  if (!entry) return undefined;
  if (opKey === "mlp.experts") {
    const weighted = resolveWeightedPrecisionBytes(entry.expertPrecisionCounts, entry.expertTotalCount);
    if (weighted !== undefined) return weighted;
    const tok = entry.modules.experts;
    return tok ? weightPrecisionBytes(tok) : undefined;
  }
  if (opKey === "mlp.shared") {
    const weighted = resolveWeightedPrecisionBytes(
      entry.sharedExpertPrecisionCounts,
      entry.sharedExpertTotalCount,
    );
    if (weighted !== undefined) return weighted;
  }
  const roles = OP_KEY_QUANT_ROLES[opKey];
  if (!roles) return undefined;
  for (const role of roles) {
    const tok = entry.modules[role];
    if (tok) return weightPrecisionBytes(tok);
  }
  return undefined;
}

function safePosInt(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.trunc(value) : fallback;
}

function divCeil(n: number, d: number): number {
  return Math.max(1, Math.ceil(n / Math.max(1, d)));
}

function fmtShape(dims: readonly (number | string)[]): string {
  return `[${dims.join(" × ")}]`;
}

function resolveKvMode(a: AttentionSpec): { mode: KvMode; label: string } {
  if (a.kind === "linear_kda") {
    return {
      mode: "linear_state",
      label: a.linearVariant === "gdn" ? "GDN 固定递推状态" : "KDA 固定递推状态",
    };
  }
  const isV41LocalOnly =
    a.v41 !== undefined &&
    a.slidingWindow !== undefined &&
    a.isKvSource === undefined &&
    a.kvSourceLayer === undefined;
  const localOnly =
    a.v4?.ratio === 0 ||
    (a.isKvSource === false && a.kvSourceLayer === undefined) ||
    isV41LocalOnly ||
    (a.slidingWindow !== undefined && !a.v4 && !a.v41 && a.kvSharedFrom === undefined);
  if (localOnly) {
    return {
      mode: "sliding_window",
      label: `${a.kind === "mla" ? "MLA " : ""}滑窗 KV (${a.slidingWindow ?? 512} 槽)`,
    };
  }
  if ((a.isKvSource === false && a.kvSourceLayer !== undefined) || a.kvSharedFrom !== undefined) {
    const srcIdx = a.kvSourceLayer ?? a.kvSharedFrom!;
    return { mode: "shared_kv", label: `跨层共享 L${srcIdx} KV` };
  }
  if (a.v4 && a.v4.ratio > 0) {
    return { mode: "compressed_kv", label: `压缩 KV (${a.v4.ratio}:1)` };
  }
  if (a.v41 && (a.isKvSource === true || (a.kvCompressRatio && a.kvCompressRatio > 1))) {
    const ratio = Math.max(1, a.kvCompressRatio ?? 1);
    return {
      mode: "compressed_kv",
      label: ratio > 1 ? `压缩 KV (${ratio}:1)` : `CED 源层 KV (1:1 + ${a.slidingWindow ?? 128} 滑窗)`,
    };
  }
  if (a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined)) {
    return { mode: "mla", label: `MLA 潜向量 KV (${(a.kvLoraRank ?? 512) + (a.qkRopeHeadDim ?? 64)}d)` };
  }
  return { mode: "standard", label: `KV Cache (${a.numKvHeads} KV 头)` };
}

function pickDeterministicExperts(numExperts: number, topK: number, layerIndex: number): number[] {
  const e = Math.max(1, numExperts);
  const k = Math.min(e, Math.max(1, topK));
  const picked: number[] = [];
  const seen = new Set<number>();
  const stride = Math.max(1, Math.floor(e / k));
  const offset = (layerIndex * 7 + 3) % e;
  for (let i = 0; i < k; i++) {
    let candidate = (offset + i * stride + ((i * 5) % Math.max(1, Math.min(7, stride)))) % e;
    while (seen.has(candidate)) candidate = (candidate + 1) % e;
    seen.add(candidate);
    picked.push(candidate);
  }
  return picked.sort((a, b) => a - b);
}

function opLogicalShapeString(op: Operator, tokens: number): string {
  if (!op.shape) return op.output;
  const dims = op.shape.dims.map((d) => (d === "T" ? tokens : d));
  const suffix = op.shape.limit === "blocks" ? " 块" : op.shape.limit ? " 索引" : "";
  return fmtShape(dims) + suffix;
}

function causalWindowPairs(tokens: number, cap?: number): number {
  const t = Math.max(1, tokens);
  if (!cap || t <= cap) return (t * (t + 1)) / 2;
  return (cap * (cap + 1)) / 2 + (t - cap) * cap;
}

/** Sum_{t=1..T} floor(t / kpool) in O(1): exact scored query-to-complete-pool pairs under KPool compression. */
function causalPooledPairs(tokens: number, kpool: number): number {
  const t = Math.max(1, Math.trunc(tokens));
  const k = Math.max(1, Math.trunc(kpool));
  if (k <= 1) return causalWindowPairs(t);
  const q = Math.floor(t / k);
  const r = t % k;
  return (k * q * (q - 1)) / 2 + q * (r + 1);
}

/** Exact causal selected-token pairs for pooled sparse attention: ∑_{i=1}^T (k * min(floor(i/k), topKPools) + (i % k)). */
function causalPooledSparsePairs(tokens: number, kpool: number, topKPools: number): number {
  const t = Math.max(0, Math.floor(tokens));
  const k = Math.max(1, Math.floor(kpool));
  const cutoff = k * Math.max(0, Math.floor(topKPools));
  if (t < cutoff) return (t * (t + 1)) / 2;
  const before = cutoff > 0 ? ((cutoff - 1) * cutoff) / 2 : 0;
  const n = t - cutoff + 1;
  const full = Math.floor(n / k);
  const rem = n % k;
  const tailSum = (full * k * (k - 1)) / 2 + (rem * (rem - 1)) / 2;
  return before + n * cutoff + tailSum;
}

function sampleVisibleRankIds(totalRanks: number, activeGroupRank: number): number[] {
  const safeTotal = Math.max(1, totalRanks);
  if (safeTotal <= 4) {
    return Array.from({ length: safeTotal }, (_, i) => i);
  }
  const active = Math.max(0, Math.min(safeTotal - 1, activeGroupRank));
  if (active < 4) return [0, 1, 2, 3];
  return [0, 1, 2, active];
}

interface StepMathContext {
  readonly spec: ModelSpec;
  readonly layer: LayerSpec;
  readonly graph: LayerGraph;
  readonly phase: ComputePhase;
  readonly T: number;
  readonly batch: number;
  readonly contextLen: number;
  readonly tp: number;
  readonly ep: number;
  readonly pp: number;
  readonly dp: number;
  readonly pcp: number;
  readonly dcp: number;
  readonly tpHeadGroups: number;
  readonly enableSharedExpertDp: boolean;
  readonly effectiveTp: number;
  readonly effectiveEp: number;
  readonly sharded: boolean;
  readonly weightBytes: number;
  readonly expertWeightBytes: number;
  readonly moduleWeightBytes?: ((opKey: string) => number | undefined) | undefined;
  readonly kvBytes: number;
  readonly actBytes: number;
  readonly inspectedRank: number;
  readonly kvMode: KvMode;
  readonly mainKvPerTokPerRank: number;
  readonly globalKvPerTokPerRank: number;
  readonly localWindowSlotBytesPerRank: number;
  readonly sharedSourceKvPerTokPerRank: number;
  readonly kvBeforePerRank: number;
  readonly kvAfterPerRank: number;
  readonly linearStatePerRank: number;
  readonly activeExperts: readonly number[];
}

type DraftStep = Omit<
  ExecutionStep,
  "stepIndex" | "relativeDurationWeight" | "upstreamStepIndices" | "downstreamStepIndices"
>;

function resolveDomainMeta(
  ctx: StepMathContext,
  domain: ParallelDomain,
  groupWidthOverride?: number,
): {
  readonly parallelDomain: ParallelDomain;
  readonly groupTotalRanks: number;
  readonly activeGroupRank: number;
  readonly visibleRankIds: readonly number[];
  readonly foldedRankCount: number;
} {
  const overrideWidth = groupWidthOverride && groupWidthOverride > 1 ? groupWidthOverride : undefined;
  const effectiveDomain: ParallelDomain = !ctx.sharded
    ? "single"
    : overrideWidth
      ? "tp"
      : domain === "ep"
        ? ctx.effectiveEp > 1
          ? "ep"
          : ctx.effectiveTp > 1
            ? "tp"
            : "single"
        : domain === "tp" && ctx.effectiveTp > 1
          ? "tp"
          : "single";
  const groupTotalRanks =
    overrideWidth ??
    (effectiveDomain === "ep" ? ctx.effectiveEp : effectiveDomain === "tp" ? ctx.effectiveTp : 1);
  const coords = parallelCoordinates(ctx.inspectedRank, ctx.effectiveTp, ctx.pp, ctx.pcp);
  const activeGroupRank =
    groupTotalRanks <= 1
      ? 0
      : effectiveDomain === "ep" || overrideWidth
        ? coords.ep % groupTotalRanks
        : coords.tp % groupTotalRanks;
  const visibleRankIds = sampleVisibleRankIds(groupTotalRanks, activeGroupRank);
  return {
    parallelDomain: effectiveDomain,
    groupTotalRanks,
    activeGroupRank,
    visibleRankIds,
    foldedRankCount: Math.max(0, groupTotalRanks - visibleRankIds.length),
  };
}

function buildRankLanes(
  ctx: StepMathContext,
  opts: {
    domain: ParallelDomain;
    groupWidthOverride?: number | undefined;
    role: MatrixRole;
    sliceLabel: (r: number) => string;
    weightLabel: (r: number) => string;
    outputLabel: (r: number) => string;
    laneWeightBytes?: ((r: number, activeIds: readonly number[] | undefined) => number) | undefined;
  },
): {
  readonly meta: ReturnType<typeof resolveDomainMeta>;
  readonly lanes: RankLaneSlice[];
} {
  const meta = resolveDomainMeta(ctx, opts.domain, opts.groupWidthOverride);
  const { layer, activeExperts } = ctx;
  const lanes: RankLaneSlice[] = [];
  for (const r of meta.visibleRankIds) {
    let expertRange: { readonly start: number; readonly end: number } | null = null;
    let activeIds: number[] | undefined;
    if (layer.mlp.kind === "moe" && (opts.domain === "ep" || opts.groupWidthOverride)) {
      if (meta.parallelDomain === "ep") {
        const range = computeEpExpertRange(layer.mlp.numExperts, meta.groupTotalRanks, r);
        expertRange = range.count > 0 ? { start: range.startExpert, end: range.endExpert } : null;
        activeIds = expertRange
          ? activeExperts.filter((id) => id >= expertRange!.start && id <= expertRange!.end)
          : [];
      } else {
        expertRange = { start: 0, end: layer.mlp.numExperts - 1 };
        activeIds = [...activeExperts];
      }
    }
    const label =
      meta.parallelDomain === "single"
        ? "逻辑单卡"
        : meta.parallelDomain === "ep"
          ? `EP Rank ${r}`
          : `TP Rank ${r}`;
    lanes.push({
      rankIndex: r,
      label,
      sliceLabel: opts.sliceLabel(r),
      weightLabel: opts.weightLabel(r),
      outputLabel: opts.outputLabel(r),
      role: opts.role,
      weightReadBytes: opts.laneWeightBytes ? Math.round(opts.laneWeightBytes(r, activeIds)) : undefined,
      expertRange,
      activeExpertIds: activeIds,
    });
  }
  return { meta, lanes };
}

function buildMoePreview(ctx: StepMathContext): MoeStepPreview | undefined {
  const mlp = ctx.layer.mlp;
  if (mlp.kind !== "moe") return undefined;
  const localRange =
    ctx.sharded && ctx.effectiveEp > 1
      ? (() => {
          const epRank =
            parallelCoordinates(ctx.inspectedRank, ctx.effectiveTp, ctx.pp, ctx.pcp).ep % ctx.effectiveEp;
          const r = computeEpExpertRange(mlp.numExperts, ctx.effectiveEp, epRank);
          return r.count > 0 ? { start: r.startExpert, end: r.endExpert, count: r.count } : null;
        })()
      : { start: 0, end: mlp.numExperts - 1, count: mlp.numExperts };
  const localHits = localRange
    ? ctx.activeExperts.filter((id) => id >= localRange.start && id <= localRange.end)
    : [];
  const remoteHits = ctx.activeExperts.filter((id) => !localHits.includes(id));
  return {
    numExperts: mlp.numExperts,
    topK: mlp.topK,
    activeIds: ctx.activeExperts,
    localRange,
    localHits,
    remoteHits,
    sharedExperts: mlp.numSharedExperts,
    routedHidden: mlp.routedHidden,
  };
}

function activeWeightParams(op: Operator): number {
  let total = 0;
  for (const w of op.weights) {
    if (w.active) total += w.count;
  }
  return total;
}

function classifyBottleneck(
  unit: ComputeUnit,
  flops: number,
  hbmBytes: number,
  commBytes: number,
): BottleneckKind {
  if (unit === "hccl" || (commBytes > 0 && commBytes >= hbmBytes)) return "comm";
  if (unit === "mte" || unit === "vector") return "memory";
  const ai = hbmBytes > 0 ? flops / hbmBytes : 0;
  if (ai >= 120) return "compute";
  if (ai <= 32) return "memory";
  return "mixed";
}

function bottleneckVerdict(bottleneck: BottleneckKind, ai: number): string {
  if (bottleneck === "compute") return `算术强度 ${ai.toFixed(0)} FLOPs/B，处于 Cube 算力主导区`;
  if (bottleneck === "memory") return `算术强度 ${ai.toFixed(1)} FLOPs/B，受 HBM 访存带宽制约`;
  if (bottleneck === "comm") return "跨卡/主机通信量主导本步延迟";
  return `算术强度 ${ai.toFixed(1)} FLOPs/B，处于算力与访存过渡区`;
}

function makeCommStep(
  ctx: StepMathContext,
  opts: {
    idSuffix: string;
    opIndex: number;
    opId: string;
    name: string;
    shortLabel: string;
    comm: CommKind;
    commBytes: number;
    commGroupWidth?: number | undefined;
    inputRole: MatrixRole;
    outputRole: MatrixRole;
    localInputShape: string;
    localOutputShape: string;
    upstreamStepIds: readonly string[];
    shardNote: string;
    summary: string;
    residentBytesPerRank: number;
    kvSummary: string;
    moe?: MoeStepPreview | undefined;
  },
): DraftStep {
  const isAllToAll = opts.comm === "alltoall_dispatch" || opts.comm === "alltoall_combine";
  const axis: ShardingAxis = isAllToAll ? "comm_alltoall" : "comm_allreduce";
  const domain: ParallelDomain = isAllToAll ? "ep" : "tp";
  const tpGroupWidth = opts.commGroupWidth ?? ctx.effectiveTp;
  const { meta, lanes } = buildRankLanes(ctx, {
    domain,
    groupWidthOverride: !isAllToAll && opts.commGroupWidth ? opts.commGroupWidth : undefined,
    role: opts.outputRole,
    sliceLabel: (r) =>
      isAllToAll
        ? opts.comm === "alltoall_dispatch"
          ? `发送 Token → EP${r}`
          : `回收专家输出 ← EP${r}`
        : `归约 P${r} → 完整 Y`,
    weightLabel: () =>
      isAllToAll ? `HCCL AllToAll · EP=${ctx.effectiveEp}` : `HCCL AllReduce · TP=${tpGroupWidth}`,
    outputLabel: () => opts.localOutputShape,
  });
  return {
    id: `layers.${ctx.layer.index}.${opts.idSuffix}`,
    opIndex: opts.opIndex,
    opId: opts.opId,
    kind: "comm",
    name: opts.name,
    shortLabel: opts.shortLabel,
    isCommStep: true,
    unit: "hccl",
    bottleneck: "comm",
    inputRole: opts.inputRole,
    outputRole: opts.outputRole,
    hasWeight: false,
    logicalInputShape: opts.localInputShape,
    logicalOutputShape: opts.localOutputShape,
    localInputShape: opts.localInputShape,
    localOutputShape: opts.localOutputShape,
    weightShape: null,
    shardNote: opts.shardNote,
    shardingAxis: axis,
    parallelDomain: meta.parallelDomain,
    groupTotalRanks: meta.groupTotalRanks,
    visibleRankCount: lanes.length,
    foldedRankCount: meta.foldedRankCount,
    activeGroupRank: meta.activeGroupRank,
    ranks: lanes,
    upstreamStepIds: opts.upstreamStepIds,
    moe: opts.moe,
    comm: opts.comm,
    commBytes: opts.commBytes,
    kvAction: "none",
    kvSummary: opts.kvSummary,
    residentBytesPerRank: opts.residentBytesPerRank,
    deltaKvTokens: 0,
    weightReadBytes: 0,
    activationBytes: opts.commBytes,
    kvTrafficBytes: 0,
    flops: 0,
    arithmeticIntensity: 0,
    summary: opts.summary,
  };
}

interface TailRef {
  readonly stepId: string;
  readonly localOutputShape: string;
  readonly outputRole: MatrixRole;
}

function mapOperatorToSteps(
  ctx: StepMathContext,
  op: Operator,
  opIndex: number,
  kvWrittenSoFar: boolean,
  opTailMap: ReadonlyMap<string, TailRef>,
): {
  readonly preSteps: DraftStep[];
  readonly primaryStep: DraftStep;
  readonly postSteps: DraftStep[];
  readonly kvWrittenAfter: boolean;
} {
  const { spec, layer, T, batch, contextLen, effectiveTp, effectiveEp, sharded, weightBytes, actBytes } = ctx;
  const H = spec.hidden;
  const a = layer.attention;
  const ced =
    ctx.phase === "decode" &&
    a.v41 &&
    a.kvSourceLayer !== undefined &&
    (op.kind === "index" || op.kind === "attention")
      ? cedDecodeRows(a, spec.layers[a.kvSourceLayer]?.attention ?? a, contextLen + 1)
      : null;
  const mlp = layer.mlp;
  const key = op.id.slice(`layers.${layer.index}.`.length);
  const logicalOut = opLogicalShapeString(op, T);
  const primaryInOpId = op.kind === "add" && op.inputs.length >= 2 ? op.inputs[1] : op.inputs[0];
  const primaryInOp = primaryInOpId ? ctx.graph.ops.find((o) => o.id === primaryInOpId) : undefined;
  const primaryInTail = primaryInOpId ? opTailMap.get(primaryInOpId) : undefined;
  const logicalIn = primaryInOp ? opLogicalShapeString(primaryInOp, T) : fmtShape([T, H]);
  const baseWeightParams = activeWeightParams(op);
  const resolvedModBytes = ctx.moduleWeightBytes?.(key);
  const defaultOpWeightBytes =
    op.kind === "expert" || key === "mlp.shared" ? ctx.expertWeightBytes : weightBytes;
  const opWeightBytes =
    resolvedModBytes !== undefined && Number.isFinite(resolvedModBytes) && resolvedModBytes > 0
      ? resolvedModBytes
      : defaultOpWeightBytes;
  const streams = ctx.graph.residualStreams;
  const moePreview = buildMoePreview(ctx);

  let upstreamStepIds: string[] = op.inputs
    .map((id) => opTailMap.get(id)?.stepId)
    .filter((id): id is string => Boolean(id));

  let kvWritten = kvWrittenSoFar;
  let unit: ComputeUnit = "vector";
  let inputRole: MatrixRole = primaryInTail?.outputRole ?? "input";
  let outputRole: MatrixRole = "output";
  let shardingAxis: ShardingAxis = "replicated";
  let laneDomain: ParallelDomain = sharded && effectiveTp > 1 ? "tp" : "single";
  let localIn = primaryInTail?.localOutputShape ?? logicalIn;
  let localOut = logicalOut;
  let weightShape: string | null = null;
  let shardNote = "各 Rank 持有完整副本，无跨卡通信";
  let kvAction: KvAction = "none";
  let kvSummary = kvWritten
    ? `已驻留 ${fmtBytes(ctx.kvAfterPerRank)} / Rank`
    : ctx.kvBeforePerRank > 0
      ? `历史常驻 ${fmtBytes(ctx.kvBeforePerRank)} / Rank`
      : "尚未写入本层缓存";
  let deltaKvTokens = 0;
  let comm: CommKind = "none";
  let commBytes = 0;
  let weightReadBytes = (baseWeightParams * opWeightBytes) / Math.max(1, sharded ? effectiveTp : 1);
  let activationBytes = Math.round(T * H * actBytes * 2);
  let kvTrafficBytes = 0;
  let flops = 0;
  let summaryPrefix = "";
  let summaryOverride: string | null = null;
  let laneRole: MatrixRole = "output";
  let laneGroupWidthOverride: number | undefined;
  let laneWeightBytes: ((r: number, activeIds: readonly number[] | undefined) => number) | undefined;
  let sliceFn = (_r: number) => `通道 ${H}`;
  let weightFn = (_r: number) => (baseWeightParams > 0 ? `权重 ${fmtBytes(weightReadBytes)}` : "无矩阵权重");
  let outputFn = (_r: number) => localOut;

  const preSteps: DraftStep[] = [];
  const postSteps: DraftStep[] = [];

  if (op.kind === "input") {
    unit = "mte";
    inputRole = "input";
    outputRole = "input";
    laneRole = "input";
    localIn = logicalOut;
    weightReadBytes = layer.index === 0 ? T * H * actBytes : 0;
    activationBytes = Math.round(T * H * Math.max(1, streams) * actBytes * 2);
    summaryOverride =
      ctx.phase === "prefill"
        ? `Prefill 一次性送入 ${T} 个新 Token 组成厚激活矩阵 ${logicalOut}${streams > 1 ? `（展开为 ${streams} 路残差流）` : ""}。`
        : `Decode 仅送入 ${batch} 条并发序列各 1 个新 Token（瘦向量 ${logicalOut}），后续计算受权重与 KV 带宽主导。`;
    shardNote =
      sharded && effectiveTp > 1
        ? `完整隐藏流 ${logicalOut} 广播至 ${effectiveTp} 个 TP Rank`
        : "逻辑单卡输入激活";
    sliceFn = () => (ctx.phase === "prefill" ? `Prefill 厚块 T=${T}` : `Decode 瘦向量 B=${batch}`);
  } else if (key === "engram") {
    unit = "mte";
    const engram = spec.engram!;
    const offload = engram.cpuOffload !== false;
    shardingAxis = offload ? "host_offload" : "replicated";
    kvAction = "engram_lookup";
    const tableBytes = T * engram.hiddenSize * engram.dtypeBytes;
    comm = offload ? "h2d_gather" : "none";
    commBytes = offload ? tableBytes : 0;
    // Never double-count Host->NPU transfer into HBM kvTrafficBytes
    kvTrafficBytes = offload ? 0 : tableBytes;
    weightReadBytes = (baseWeightParams * opWeightBytes) / Math.max(1, sharded ? effectiveTp : 1);
    flops = 2 * T * baseWeightParams;
    kvSummary = offload
      ? `${engram.kind === "ple" ? "PLE" : "Engram"} Host→NPU 搬运 ${fmtBytes(commBytes)}`
      : `${engram.kind === "ple" ? "PLE" : "Engram"} HBM 查表读取 ${fmtBytes(kvTrafficBytes)}`;
    shardNote = offload
      ? "条件嵌入表驻留主机内存，按 N-gram 命中异步经 PCIe/HCCS 搬运至 NPU"
      : "条件嵌入表驻留 HBM，按命中行随机 Gather";
    summaryOverride = `${engram.kind === "ple" ? "PLE" : "Engram"} 按词元哈希查表并融合回残差流，开销由${offload ? "主机→NPU 搬运" : "HBM 随机访存"}带宽决定。`;
    sliceFn = () => `查表 ${T} 行 × ${engram.hiddenSize}d`;
  } else if (op.kind === "norm") {
    unit = "vector";
    weightReadBytes = baseWeightParams * 2;
    flops = 5 * T * H * Math.max(1, streams);
    activationBytes = Math.round(T * H * Math.max(1, streams) * actBytes * 2);
    shardNote =
      streams > 1
        ? `Vector 核将 ${streams} 路残差流归并为单路 ${fmtShape([T, H])} 并执行 RMSNorm`
        : "Vector 核逐 Token 执行 RMSNorm（每卡本地完成，无通信）";
    summaryOverride =
      ctx.phase === "prefill"
        ? `Vector 核对 ${T} 个 Token 逐行求均方根并缩放，属访存受限的轻量融合算子。`
        : `Vector 核对 ${batch} 条瘦向量执行 RMSNorm，常与量化算子融合减少一次 HBM 往返。`;
    sliceFn = () => `Vector RMSNorm · ${H}d`;
  } else if (op.kind === "projection" && key === "attn.o_proj") {
    unit = "cube";
    const rowParallel = sharded && effectiveTp > 1;
    shardingAxis = rowParallel ? "row_tp" : "replicated";
    const headTotal =
      a.kind === "linear_kda"
        ? (a.linearNumValueHeads ?? a.numHeads) * (a.linearValueHeadDim ?? a.headDim)
        : a.numHeads * (a.vHeadDim ?? a.headDim);
    const localInDim = divCeil(headTotal, rowParallel ? effectiveTp : 1);
    localOut = rowParallel ? `Pᵣ ${fmtShape([T, H])}` : fmtShape([T, H]);
    weightShape = fmtShape([localInDim, H]);
    outputRole = rowParallel ? "partial" : "output";
    laneRole = outputRole;
    flops = (2 * T * baseWeightParams) / Math.max(1, rowParallel ? effectiveTp : 1);
    weightReadBytes = (baseWeightParams * opWeightBytes) / Math.max(1, rowParallel ? effectiveTp : 1);
    shardNote = rowParallel
      ? `RowParallel 按输入头切分（每卡 ${localInDim} → ${H}），仅产出局部贡献 Pᵣ，需 AllReduce 求和`
      : "单卡完整输出投影，直接合并所有注意力头回隐藏维";
    summaryPrefix = rowParallel
      ? `每张 TP 卡仅用本地 1/${effectiveTp} 注意力头乘以 W_o 切片，输出未归约局部和 Pᵣ（分段虚框）；`
      : `Cube 核将多头注意力结果映射回隐藏维 ${H}，`;
    sliceFn = (r) =>
      rowParallel ? `输入行块 ${r}/${effectiveTp} (${localInDim}d)` : `完整投影 ${headTotal}→${H}`;
    weightFn = () => `W_o ${weightShape} (${fmtBytes(weightReadBytes)})`;
    outputFn = (r) => (rowParallel ? `P${r} ${fmtShape([T, H])}` : fmtShape([T, H]));

    if (rowParallel) {
      const arBytes = Math.round(((2 * (effectiveTp - 1)) / effectiveTp) * T * H * actBytes);
      postSteps.push(
        makeCommStep(ctx, {
          idSuffix: "comm.attn_allreduce",
          opIndex,
          opId: op.id,
          name: "HCCL AllReduce（注意力归约）",
          shortLabel: "AllReduce",
          comm: "allreduce",
          commBytes: arBytes,
          inputRole: "partial",
          outputRole: "output",
          localInputShape: localOut,
          localOutputShape: fmtShape([T, H]),
          upstreamStepIds: [op.id],
          shardNote: `TP=${effectiveTp} Ring/HD AllReduce，每卡收发 ${fmtBytes(arBytes)}，将局部和 Pᵣ 汇合为完整 Y`,
          summary: `同 TP 组 ${effectiveTp} 张卡交换注意力局部和 Pᵣ 并求和，得到一致的完整输出 Y ${fmtShape([T, H])} 后才能安全执行残差相加。`,
          residentBytesPerRank: kvWritten ? ctx.kvAfterPerRank : ctx.kvBeforePerRank,
          kvSummary,
        }),
      );
    }
  } else if (op.kind === "projection" || op.kind === "mlp") {
    unit = "cube";
    const isShared = key === "mlp.shared";
    const isDenseUp = key === "mlp.up";
    const isDenseDown = key === "mlp.down";
    const isRoutedDown = key === "mlp.routed_down";
    const isRoutedUp = key === "mlp.routed_up";
    const isQaProj = key === "self_attn.q_a";
    const isKvProj = key === "self_attn.kv";
    const isMlaOrGrouped =
      a.kind === "mla" || Boolean(a.v4 || a.v41) || (a.kind === "dsa" && a.kvLoraRank !== undefined);

    // MLA q_a / kv_a low-rank latents, MoE routed_down/routed_up, and shared experts ONLY when enableSharedExpertDp is active stay replicated
    const keepReplicated =
      isQaProj ||
      (isKvProj && isMlaOrGrouped) ||
      isRoutedDown ||
      isRoutedUp ||
      (isShared && ctx.enableSharedExpertDp);
    const sharedTpPartial = isShared && sharded && effectiveTp > 1 && !ctx.enableSharedExpertDp;
    const rowParallel = (sharded && effectiveTp > 1 && isDenseDown) || sharedTpPartial;
    const colParallel = sharded && effectiveTp > 1 && !rowParallel && !keepReplicated;

    shardingAxis = rowParallel
      ? "row_tp"
      : colParallel
        ? isKvProj
          ? "kv_head_tp"
          : "column_tp"
        : "replicated";
    outputRole = rowParallel ? "partial" : "output";
    laneRole = outputRole;

    if (isKvProj && colParallel) {
      // GQA TP > numKvHeads replication lower bound: each head-sharded group holds at least 1 full KV head
      const localKvHeads = divCeil(a.numKvHeads, ctx.tpHeadGroups);
      const kvScale = localKvHeads / Math.max(1, a.numKvHeads);
      flops = 2 * T * baseWeightParams * kvScale;
      weightReadBytes = baseWeightParams * kvScale * opWeightBytes;
      localOut = fmtShape([2, T, localKvHeads, a.headDim]);
      weightShape = `${localKvHeads} KV头/${effectiveTp}卡`;
      shardNote =
        ctx.tpHeadGroups > a.numKvHeads
          ? `TP 头组 ${ctx.tpHeadGroups} > KV 头数 ${a.numKvHeads}，每卡复制持有 ${localKvHeads} 个完整 KV 头（权重不继续减半）`
          : `KV 头按 ${ctx.tpHeadGroups} 个头组列切分，每卡独立计算 ${localKvHeads} 个 KV 头（零通信）`;
    } else if (isDenseUp && colParallel && mlp.kind === "dense") {
      // Packed [2, T, I] MUST shard the last channel dimension I / TP (NEVER T)
      const localI = divCeil(mlp.intermediate, effectiveTp);
      flops = (2 * T * baseWeightParams) / effectiveTp;
      weightReadBytes = (baseWeightParams * opWeightBytes) / effectiveTp;
      localOut = fmtShape([2, T, localI]);
      weightShape = fmtShape([H, localI * 2]);
      shardNote = `ColumnParallel 按中间通道维 I 切分 1/${effectiveTp}（每卡 ${localI} 通道，零通信）`;
    } else if (colParallel && op.shape) {
      const headSharded = isShared ? effectiveTp : key === "self_attn.q" ? ctx.tpHeadGroups : effectiveTp;
      flops = (2 * T * baseWeightParams) / headSharded;
      weightReadBytes = (baseWeightParams * opWeightBytes) / headSharded;
      const dims = op.shape.dims;
      const shardedDims = dims.map((d, i) => {
        if (d === "T") return T;
        if (dims.length === 3 && dims[0] === "T" && i === 1) return divCeil(d as number, headSharded);
        if (dims.length <= 2 && i === dims.length - 1) return divCeil(d as number, headSharded);
        return d;
      });
      localOut = fmtShape(shardedDims);
      weightShape = `1/${headSharded} 列切片`;
      shardNote = `ColumnParallel 按输出头/通道切分 1/${headSharded}，各卡独立输出分片（零通信）`;
    } else if (rowParallel) {
      flops = (2 * T * baseWeightParams) / effectiveTp;
      weightReadBytes = (baseWeightParams * opWeightBytes) / effectiveTp;
      localOut = `Pᵣ ${fmtShape([T, H])}`;
      weightShape = `1/${effectiveTp} 行切片`;
      shardNote = `RowParallel 按中间维切分 1/${effectiveTp}，各卡产出局部贡献 Pᵣ，需 AllReduce 归约`;
    } else {
      flops = 2 * T * baseWeightParams;
      weightReadBytes = baseWeightParams * opWeightBytes;
      weightShape =
        isQaProj || (isKvProj && isMlaOrGrouped)
          ? "低秩投影（跨 TP 复制）"
          : isRoutedDown || isRoutedUp
            ? "路由压缩投影（复制）"
            : isShared && ctx.enableSharedExpertDp
              ? "共享专家 DP（跨卡复制）"
              : "完整权重";
      shardNote =
        isQaProj || (isKvProj && isMlaOrGrouped)
          ? "低秩潜向量维度极窄，各 TP Rank 完整复制以确保下游按头投影形状一致且避免小包通信"
          : isRoutedDown
            ? `先将激活压缩至 ${mlp.kind === "moe" ? (mlp.routedHidden ?? H) : H} 维再进 EP 分发，直接缩减 AllToAll 流量`
            : isShared && ctx.enableSharedExpertDp
              ? "已开启 enable_shared_expert_dp，各卡持有共享专家完整权重副本以省去 TP AllReduce"
              : "本地全量矩阵投影";
    }

    summaryPrefix = `Cube 核执行 ${ctx.phase === "prefill" ? `批量 GEMM（T=${T}）` : `瘦矩阵 GEMV（B=${batch}）`}，权重读 ${fmtBytes(weightReadBytes)}/卡，`;
    sliceFn = (r) =>
      rowParallel
        ? `行切片 ${r}/${effectiveTp}`
        : colParallel
          ? `列切片 ${r}/${effectiveTp} → ${localOut}`
          : `全量副本 ${localOut}`;
    weightFn = () => `W ${fmtBytes(weightReadBytes)}`;
    outputFn = (r) => (rowParallel ? `P${r} ${fmtShape([T, H])}` : localOut);

    if (rowParallel && (isDenseDown || sharedTpPartial)) {
      const arBytes = Math.round(((2 * (effectiveTp - 1)) / effectiveTp) * T * H * actBytes);
      postSteps.push(
        makeCommStep(ctx, {
          idSuffix: sharedTpPartial ? "comm.shared_allreduce" : "comm.ffn_allreduce",
          opIndex,
          opId: op.id,
          name: sharedTpPartial ? "HCCL AllReduce（共享专家归约）" : "HCCL AllReduce（前馈归约）",
          shortLabel: "AllReduce",
          comm: "allreduce",
          commBytes: arBytes,
          inputRole: "partial",
          outputRole: "output",
          localInputShape: localOut,
          localOutputShape: fmtShape([T, H]),
          upstreamStepIds: [op.id],
          shardNote: `TP=${effectiveTp} AllReduce 归约${sharedTpPartial ? "共享专家" : "前馈"}局部和 Pᵣ（每卡流量 ${fmtBytes(arBytes)}）`,
          summary: `将同 TP 组 ${effectiveTp} 张卡 RowParallel 产出的局部和 Pᵣ 归约为完整输出 Y，交回前馈主干。`,
          residentBytesPerRank: kvWritten ? ctx.kvAfterPerRank : ctx.kvBeforePerRank,
          kvSummary,
        }),
      );
    }
  } else if (op.kind === "memory") {
    unit = "mte";
    inputRole = "input";
    outputRole = "kv";
    laneRole = "kv";
    kvWritten = true;
    deltaKvTokens = T;
    if (key === "linear_attn.conv") {
      const kDim = a.linearConvKernelDim ?? 4;
      const tpDiv = sharded ? effectiveTp : 1;
      kvAction = "state_update";
      localOut = localIn;
      kvTrafficBytes = Math.round((T * H * actBytes * 2) / tpDiv);
      flops = (T * H * kDim * 2) / tpDiv;
      kvSummary = `更新 ${kDim} 阶滚动短卷积状态（固定容量 ${fmtBytes(ctx.linearStatePerRank)}/卡）`;
      shardNote =
        sharded && effectiveTp > 1 ? `卷积通道按 TP=${effectiveTp} 本地切分，无需通信` : "本地滚动卷积窗";
      summaryOverride = `将新 Token 推入 ${kDim} 阶因果短卷积滑动窗并覆盖最旧历史槽，状态体积恒定。`;
      sliceFn = () => `短卷积核 k=${kDim}`;
    } else {
      const isShared = ctx.kvMode === "shared_kv";
      const isWindow = ctx.kvMode === "sliding_window";
      const hasCompressedWindow = ctx.kvMode === "compressed_kv" && Boolean(a.slidingWindow);
      kvAction = isShared ? "shared_read" : "write";
      const slotBytes =
        isWindow || isShared
          ? ctx.localWindowSlotBytesPerRank
          : ctx.globalKvPerTokPerRank + (hasCompressedWindow ? ctx.localWindowSlotBytesPerRank : 0);
      kvTrafficBytes = Math.round(T * slotBytes);
      kvSummary = isShared
        ? `复用 L${a.kvSourceLayer} 主 KV + 本层滑窗常驻 ${fmtBytes(ctx.kvAfterPerRank)}/Rank`
        : ctx.phase === "prefill"
          ? `批量写入 +${T} 槽 · 本层常驻 ${fmtBytes(ctx.kvAfterPerRank)}/Rank`
          : `追加 +${batch} 槽 · 本层常驻 ${fmtBytes(ctx.kvAfterPerRank)}/Rank`;
      shardingAxis = sharded && effectiveTp > 1 && ctx.kvMode === "standard" ? "kv_head_tp" : "replicated";
      shardNote =
        ctx.kvMode === "mla" || ctx.kvMode === "compressed_kv"
          ? "低秩/压缩 KV 体积已极度收敛，各 TP Rank 保留完整潜向量槽阵"
          : sharded && effectiveTp > 1 && ctx.kvMode === "standard"
            ? `KV 头按 TP=${effectiveTp} 切分驻留于各卡 HBM（每卡 ${divCeil(a.numKvHeads, effectiveTp)} KV 头）`
            : "写入 HBM 常驻 PagedAttention 物理块";
      summaryOverride = isShared
        ? `本层不重复存储全局 KV，主注意力直接读取 L${a.kvSourceLayer} 共享缓存，本层仅维护 ${a.slidingWindow ?? 128} 槽局部滑窗。`
        : isWindow
          ? `MTE 将新 K/V 写入 ${a.slidingWindow ?? 512} 槽环形局部滑窗，满窗后原地覆写最旧槽位。`
          : `MTE 搬运单元将新生成的 K/V 写入 HBM 持久化槽阵，写入后全程常驻供后续所有 Decode 步复用。`;
      sliceFn = () => (isShared ? `局部滑窗 + 引用 L${a.kvSourceLayer}` : `写入 +${T} 槽 → HBM`);
      outputFn = () => fmtBytes(ctx.kvAfterPerRank);
    }
  } else if (op.kind === "index") {
    const sourceIndex = a.reusedIndexFrom ?? a.v41?.indexLayer;
    const isReusedIndex = sourceIndex !== undefined && sourceIndex !== layer.index;
    const seqCount = ctx.phase === "decode" ? batch : 1;
    const histLen = ctx.phase === "prefill" ? T : contextLen + 1;
    const topK = a.sparseTopK ?? a.qsa?.budget ?? (a.msa ? a.msa.topK * a.msa.block : 2048);
    const topKLabel = a.msa ? `${a.msa.topK} 块 (≤${topK} 槽)` : `${ced?.mainRows ?? topK}`;
    inputRole = "kv";
    outputRole = "output";
    laneRole = "kv";
    kvAction = "read";
    if (ctx.kvMode === "sliding_window") {
      const winCap = a.slidingWindow ?? 128;
      unit = "vector";
      flops = 0;
      weightReadBytes = 0;
      kvTrafficBytes = 0;
      kvAction = "none";
      kvSummary = `局部滑窗 (${winCap} 槽) 免全局索引扫描`;
      shardNote = `本层仅访问最近 ${winCap} 槽局部滑窗 KV，无需执行全局稀疏索引扫描`;
      summaryOverride = `本层仅维护 ${winCap} 槽局部滑窗 KV，直接对窗口内历史做注意力汇聚，无全局索引扫描开销。`;
      sliceFn = () => `局部滑窗 ≤${winCap} 槽`;
    } else if (isReusedIndex) {
      unit = "mte";
      flops = 0;
      weightReadBytes = 0;
      kvTrafficBytes = Math.round(T * (ced?.mainRows ?? Math.min(histLen, topK)) * 4);
      kvSummary = `沿用 L${sourceIndex} 候选索引（≤${topKLabel}，零打分计算）`;
      shardNote = `复用 L${sourceIndex} 的稀疏索引结果，仅读取轻量索引表，跳过索引投影与打分`;
      summaryOverride = `本层直接复用 L${sourceIndex} 已筛出的 Top-${topKLabel} 历史位置列表，仅消耗 ${fmtBytes(kvTrafficBytes)} 索引读取带宽，无打分 FLOPs。`;
      sliceFn = () => `复用 L${sourceIndex} 索引`;
    } else if (ced) {
      unit = "cube";
      const rows = ced.indexRows.toLocaleString("en-US");
      kvTrafficBytes = batch * ced.indexRows * indexerBytesPerTokenLayer(a);
      flops = 2 * batch * ced.indexRows * (a.indexNumHeads ?? 32) * (a.indexHeadDim ?? 128);
      kvSummary = `扫描 ${rows} 行索引 K，选出 ${ced.mainRows} 条主 KV`;
      shardNote = "各 TP Rank 独立扫描来源层的索引 K，复用层沿用本层选中的位置";
      summaryPrefix = `对 ${rows} 行索引 K 打分，选出 ${ced.mainRows} 条主 KV，`;
      sliceFn = () => `稀疏筛选 ${ced.mainRows} 条`;
    } else {
      unit = "cube";
      const idxHeads = a.compressedIndexer?.heads ?? a.indexNumHeads ?? a.msa?.heads ?? a.qsa?.heads ?? 32;
      const idxDim = a.compressedIndexer?.dim ?? a.indexHeadDim ?? a.qsa?.dim ?? a.msa?.dim ?? 128;
      const v4IndexRatio =
        a.v4 && a.v4.ratio > 1
          ? a.v4.ratio
          : a.v41
            ? Math.max(
                1,
                (a.kvSourceLayer !== undefined
                  ? spec.layers[a.kvSourceLayer]?.attention.kvCompressRatio
                  : undefined) ??
                  a.kvCompressRatio ??
                  1,
              )
            : 1;
      const kpool = Math.max(1, a.compressedIndexer?.ratio ?? a.qsa?.ratio ?? a.indexKpool ?? v4IndexRatio);
      const idxSlotBytes = a.qsa
        ? (a.qsa.dim * 2) / a.qsa.ratio
        : a.msa
          ? a.msa.dim * ctx.kvBytes
          : a.v4 && a.v4.ratio === 4
            ? ((a.indexHeadDim ?? 128) + 2) / a.v4.ratio
            : a.kind === "dsa"
              ? indexerBytesPerTokenLayer(a) / v4IndexRatio
              : (idxDim * (a.indexerKvElemBytes ?? 2)) / kpool;
      const completePools = Math.floor(histLen / kpool);
      const tailTokens = histLen % kpool;
      const topKPools = kpool > 1 ? Math.ceil(topK / kpool) : topK;
      const pairs = ctx.phase === "prefill" ? causalPooledPairs(T, kpool) : batch * completePools;
      const pooled = ctx.phase === "decode" ? kpoolDecodeRows(a, histLen) : null;
      kvTrafficBytes = Math.round((pooled?.indexedTokens ?? histLen) * idxSlotBytes * seqCount);
      flops = 2 * pairs * idxHeads * idxDim;
      if (kpool > 1) {
        kvSummary = `扫描 ${completePools.toLocaleString("en-US")} 个完整 KPool 池（${kpool}:1，余 ${tailTokens} 尾词直选）筛选 ≤${topKPools} 池（≤${topK} 槽）`;
        shardNote = `KPool ${kpool}:1 压缩历史索引键，仅对完整池打分（末尾 ${tailTokens} 尾词免打分直选），打分与读取均减至 1/${kpool}`;
        summaryPrefix = `用 ${idxHeads} 个轻量索引头按 ${kpool}:1 池化扫描 ${completePools.toLocaleString("en-US")} 个完整池（余 ${tailTokens} 尾词直选）挑出 ≤${topKPools} 池（≤${topK} 槽），`;
        sliceFn = () => `稀疏筛选 ≤${topKPools} 池 (${topK} 槽)`;
      } else {
        kvSummary = `扫描历史 ${histLen.toLocaleString("en-US")} 槽筛选 Top-${topKLabel} 候选块`;
        shardNote = "轻量化索引头预先筛除低分历史位置，降低后续主注意力 HBM 读取量";
        summaryPrefix = `用 ${idxHeads} 个轻量索引头扫描 ${histLen} 个历史位置挑出 Top-${topKLabel}，`;
        sliceFn = () => `稀疏筛选 ≤${topKLabel}`;
      }
    }
  } else if (op.kind === "attention") {
    const isLinear = a.kind === "linear_kda";
    unit = isLinear || ctx.phase === "prefill" ? "cube" : "mte";
    inputRole = "kv";
    outputRole = "output";
    laneRole = "output";
    kvWritten = true;
    const tpDiv = sharded ? effectiveTp : 1;
    shardingAxis = sharded && effectiveTp > 1 ? "column_tp" : "replicated";
    if (isLinear) {
      kvAction = "state_update";
      const nv = a.linearNumValueHeads ?? a.numHeads;
      const dv = a.linearValueHeadDim ?? a.headDim;
      const dk = a.linearKeyHeadDim ?? a.headDim;
      localOut = fmtShape([T, divCeil(nv, tpDiv), dv]);
      kvTrafficBytes = ctx.linearStatePerRank * 2;
      flops = (2 * T * nv * dv * dk * 2) / tpDiv;
      kvSummary = `读写固定递推态 ${fmtBytes(ctx.linearStatePerRank)}/Rank（O(1) 与上下文无关）`;
      shardNote =
        sharded && effectiveTp > 1
          ? `按头切分 1/${effectiveTp}，每卡维护 ${divCeil(nv, tpDiv)} 个递推矩阵`
          : "单卡更新全量递推状态矩阵";
      summaryPrefix = `线性注意力原地更新固定递推状态 [${divCeil(nv, tpDiv)}×${dv}×${dk}]（长文无二次方膨胀），`;
      sliceFn = (r) => `递推头切片 ${r}/${tpDiv}`;
    } else {
      kvAction = ctx.kvMode === "shared_kv" ? "shared_read" : "read";
      const seqCount = ctx.phase === "decode" ? batch : 1;
      const histLen = ctx.phase === "prefill" ? T : contextLen + 1;
      const winCap = a.slidingWindow;
      // V4 C128 (ratio === 128) is a dense 128:1 landmark compressor with no index / Top-K selection.
      const rawSparseCap =
        a.v4 && a.v4.ratio === 128
          ? undefined
          : (a.sparseTopK ?? a.qsa?.budget ?? (a.msa ? a.msa.topK * a.msa.block : undefined));
      const sparseCap = rawSparseCap;
      const srcCompressRatio =
        ctx.kvMode === "compressed_kv"
          ? a.v4
            ? Math.max(1, a.v4.ratio)
            : Math.max(1, a.kvCompressRatio ?? 1)
          : ctx.kvMode === "shared_kv" && a.kvSharedFrom === undefined
            ? Math.max(
                1,
                (a.kvSourceLayer !== undefined
                  ? spec.layers[a.kvSourceLayer]?.attention.kvCompressRatio
                  : undefined) ??
                  a.kvCompressRatio ??
                  1,
              )
            : 1;
      const compressedSparseCap =
        sparseCap !== undefined && srcCompressRatio > 1 ? sparseCap * srcCompressRatio : sparseCap;
      const attnKpool = Math.max(1, a.indexKpool ?? 1);
      const usePooledSparse = ctx.kvMode !== "sliding_window" && Boolean(sparseCap) && attnKpool > 1;
      const topKPools = usePooledSparse ? Math.ceil(sparseCap! / attnKpool) : 0;
      // The per-token byte rates below already include the compression ratio.
      const effectiveHist = ced
        ? ced.mainRows * ced.ratio
        : ctx.kvMode === "sliding_window" && winCap
          ? Math.min(histLen, winCap)
          : usePooledSparse
            ? (kpoolDecodeRows(a, histLen)?.mainTokens ?? histLen)
            : compressedSparseCap
              ? Math.min(histLen, compressedSparseCap)
              : histLen;
      const headDiv = sharded ? ctx.tpHeadGroups : 1;
      const dcpDiv = sharded ? ctx.dcp : 1;
      const localQHeads = divCeil(a.numHeads, headDiv);
      const mla = a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined);
      const dh = mla ? (a.qkNopeHeadDim ?? 128) + (a.qkRopeHeadDim ?? 64) : a.headDim;
      const dv = mla ? (a.vHeadDim ?? 128) : a.headDim;
      localOut = fmtShape([T, localQHeads, dv]);

      let attendedSlots = effectiveHist;
      let hasSeparateLocalWindow = false;
      let winHist = 0;
      if (ctx.kvMode === "shared_kv") {
        hasSeparateLocalWindow = !(a.kvSharedFrom !== undefined && winCap === undefined);
        winHist = hasSeparateLocalWindow ? Math.min(histLen, winCap ?? 128) : 0;
        kvTrafficBytes = Math.round(
          (effectiveHist * ctx.sharedSourceKvPerTokPerRank + winHist * ctx.localWindowSlotBytesPerRank) *
            seqCount,
        );
        attendedSlots = effectiveHist / srcCompressRatio + winHist;
      } else if (ctx.kvMode === "sliding_window") {
        kvTrafficBytes = Math.round(effectiveHist * ctx.localWindowSlotBytesPerRank * seqCount);
      } else if (ctx.kvMode === "compressed_kv" && winCap) {
        hasSeparateLocalWindow = true;
        winHist = Math.min(histLen, winCap);
        kvTrafficBytes = Math.round(
          (effectiveHist * ctx.mainKvPerTokPerRank + winHist * ctx.localWindowSlotBytesPerRank) * seqCount,
        );
        attendedSlots = effectiveHist / srcCompressRatio + winHist;
      } else {
        kvTrafficBytes = Math.round(effectiveHist * ctx.mainKvPerTokPerRank * seqCount);
        if (srcCompressRatio > 1) attendedSlots = effectiveHist / srcCompressRatio;
      }

      const prefillMainPairs = usePooledSparse
        ? causalPooledSparsePairs(T, attnKpool, topKPools)
        : srcCompressRatio > 1
          ? sparseCap !== undefined
            ? causalPooledSparsePairs(T, srcCompressRatio, sparseCap)
            : causalPooledPairs(T, srcCompressRatio)
          : causalWindowPairs(T, ctx.kvMode === "sliding_window" ? winCap : sparseCap);
      const prefillWinPairs = hasSeparateLocalWindow ? causalWindowPairs(T, winCap ?? 128) : 0;
      const pairs =
        ctx.phase === "prefill"
          ? (prefillMainPairs + prefillWinPairs) / dcpDiv
          : batch * ((attendedSlots - winHist) / dcpDiv + winHist);
      flops = 2 * pairs * localQHeads * (dh + dv);

      const visibleSlots = (ced?.mainRows ?? effectiveHist).toLocaleString("en-US");
      kvSummary =
        ctx.kvMode === "shared_kv"
          ? `读取 L${a.kvSourceLayer} 共享 KV + 本地滑窗（共 ${fmtBytes(kvTrafficBytes)}/Rank）`
          : ctx.phase === "prefill"
            ? `FlashAttention 因果三角分块计算（${effectiveHist} 可见槽，流量 ${fmtBytes(kvTrafficBytes)}）`
            : `PagedAttention 读取 ${visibleSlots} 历史槽（${fmtBytes(kvTrafficBytes)}/Rank）`;
      shardNote =
        sharded && effectiveTp > 1
          ? `各 TP Rank 独立计算本地 ${localQHeads} 个 Query 头，读取对应 KV（零通信）`
          : `全量 ${a.numHeads} 个查询头对可见历史 KV 做因果注意力汇聚`;
      summaryPrefix =
        ctx.phase === "prefill"
          ? `Prefill 阶段因果三角 Q×Kᵀ（${Math.round(pairs).toLocaleString("en-US")} 有效词对）在片上 SRAM 分块计算，`
          : `Decode 阶段读取 ${visibleSlots} 个历史 KV 槽（${fmtBytes(kvTrafficBytes)}/卡），`;
      sliceFn = (r) => `本地 ${localQHeads} Q头 (R${r}) 读 KV`;
    }
    outputFn = () => localOut;
  } else if (op.kind === "gate") {
    const tpDiv = sharded ? effectiveTp : 1;
    shardingAxis = sharded && effectiveTp > 1 ? "column_tp" : "replicated";
    if (op.shape && sharded && effectiveTp > 1) {
      const dims = op.shape.dims;
      const shardedDims = dims.map((d, i) => {
        if (d === "T") return T;
        if (i === dims.length - 1) return divCeil(d as number, effectiveTp);
        return d;
      });
      localOut = fmtShape(shardedDims);
    }
    if (baseWeightParams > 0) {
      unit = "cube";
      flops = (2 * T * baseWeightParams) / tpDiv;
      weightReadBytes = (baseWeightParams * opWeightBytes) / tpDiv;
      weightShape = tpDiv > 1 ? `1/${tpDiv} 门控投影` : "完整门控投影";
      summaryPrefix = `执行带权门控线性投影并生成调制系数（权重读 ${fmtBytes(weightReadBytes)}/卡），`;
      sliceFn = () => `门控投影 → ${localOut}`;
    } else {
      unit = "vector";
      const lastDim =
        op.shape && typeof op.shape.dims[op.shape.dims.length - 1] === "number"
          ? (op.shape.dims[op.shape.dims.length - 1] as number)
          : H;
      const localWidth = divCeil(lastDim, tpDiv);
      flops = 3 * T * localWidth;
      weightReadBytes = 0;
      summaryOverride = `Vector 核对本地 ${localWidth} 通道执行激活与逐元素相乘，访存轻量、无需跨卡同步。`;
      sliceFn = () => `Vector 门控 (${localWidth}d)`;
    }
    shardNote =
      sharded && effectiveTp > 1
        ? `门控在 TP=${effectiveTp} 分片内原地完成（输出 ${localOut}，零通信）`
        : `本地门控调制（输出 ${localOut}）`;
  } else if (op.kind === "router" && mlp.kind === "moe") {
    const isHashRouter = Boolean(a.v4?.hashVocab);
    shardingAxis = "replicated";
    if (isHashRouter) {
      unit = "mte";
      flops = 0;
      weightReadBytes = T * mlp.topK * 4;
      summaryOverride = "基于词表 N-gram 哈希 O(1) 查表直达 Top-K 专家，无需打分矩阵乘。";
      sliceFn = () => `哈希 O(1) → Top-${mlp.topK}`;
    } else {
      unit = "vector";
      weightReadBytes = baseWeightParams * 2;
      flops = 2 * T * H * mlp.numExperts;
      summaryOverride = `路由器给全部 ${mlp.numExperts} 位专家打分并选出 Top-${mlp.topK}（仅激活 ${((mlp.topK / mlp.numExperts) * 100).toFixed(1)}% 专家），其余专家零计算。`;
      sliceFn = () => `Top-${mlp.topK} / ${mlp.numExperts} 路由`;
    }
    shardNote =
      sharded && effectiveEp > 1
        ? `选出 Top-${mlp.topK} 专家（当前 EP Rank 本地命中 ${moePreview?.localHits.length ?? 0} / 跨卡 ${moePreview?.remoteHits.length ?? 0}）`
        : `从 ${mlp.numExperts} 位专家中为每个 Token 挑出 Top-${mlp.topK}`;
    outputFn = () =>
      `E[${ctx.activeExperts.slice(0, 4).join(",")}${ctx.activeExperts.length > 4 ? "…" : ""}]`;
  } else if (op.kind === "expert" && mlp.kind === "moe") {
    unit = "cube";
    const epDiv = sharded && effectiveEp > 1 ? effectiveEp : 1;
    const expertTpDiv = epDiv === 1 && sharded ? effectiveTp * ctx.dp * ctx.pcp : 1;
    laneDomain = epDiv > 1 ? "ep" : expertTpDiv > 1 ? "tp" : "single";
    laneGroupWidthOverride = epDiv === 1 && expertTpDiv > 1 ? expertTpDiv : undefined;
    shardingAxis = epDiv > 1 ? "expert_ep" : expertTpDiv > 1 ? "column_tp" : "replicated";
    const expertH = mlp.routedHidden ?? H;
    const perExpertParams = 3 * expertH * mlp.moeIntermediate;
    const localCount = moePreview?.localRange?.count ?? mlp.numExperts;
    const hitCount = epDiv > 1 ? (moePreview?.localHits.length ?? 0) : mlp.topK;

    if (epDiv > 1) {
      const dispatchA2aBytes = Math.round(T * (moePreview?.remoteHits.length ?? 0) * expertH * actBytes);
      const dispatchOut = `EP 分桶 ${fmtShape([T, expertH])}`;
      const dispatchStep = makeCommStep(ctx, {
        idSuffix: "comm.moe_dispatch",
        opIndex,
        opId: op.id,
        name: "HCCL AllToAll（专家分发 Dispatch）",
        shortLabel: "AllToAll 发",
        comm: "alltoall_dispatch",
        commBytes: dispatchA2aBytes,
        inputRole: "input",
        outputRole: "comm",
        localInputShape: localIn,
        localOutputShape: dispatchOut,
        upstreamStepIds,
        shardNote: `EP=${effectiveEp} 跨卡重排 ${moePreview?.remoteHits.length ?? 0}/${mlp.topK} 路远端命中 Token（每卡 ${fmtBytes(dispatchA2aBytes)}）`,
        summary: `基于示例路由结果将命中远端专家（${
          moePreview?.remoteHits
            .slice(0, 4)
            .map((e) => `E${e}`)
            .join("、") || "无远端命中"
        }）的激活 ${localIn} 通过 HCCL AllToAll 发送至目标 EP 卡。`,
        residentBytesPerRank: kvWritten ? ctx.kvAfterPerRank : ctx.kvBeforePerRank,
        kvSummary,
        moe: moePreview,
      });
      preSteps.push(dispatchStep);
      upstreamStepIds = [dispatchStep.id];
      localIn = dispatchOut;
      inputRole = "comm";
    }

    weightReadBytes = (hitCount * perExpertParams * opWeightBytes) / expertTpDiv;
    flops = (2 * T * hitCount * perExpertParams) / expertTpDiv;
    laneWeightBytes = (_r, activeIds) =>
      ((epDiv > 1 ? (activeIds?.length ?? 0) : mlp.topK) * perExpertParams * opWeightBytes) / expertTpDiv;
    localOut =
      epDiv > 1
        ? `局部专家 ${fmtShape([T, hitCount, expertH])}`
        : expertTpDiv > 1
          ? `Pᵣ ${fmtShape([T, mlp.topK, expertH])}`
          : fmtShape([T, mlp.topK, expertH]);
    weightShape = `${localCount} 位专家 × [${expertH}×${mlp.moeIntermediate}×3]`;
    outputRole = epDiv > 1 || expertTpDiv > 1 ? "partial" : "output";
    laneRole = outputRole;
    shardNote =
      epDiv > 1
        ? `EP=${epDiv} 当前卡驻留 ${localCount} 位专家，本示例命中 ${hitCount} 位（未命中专家零读取）`
        : expertTpDiv > 1
          ? `未开 EP，全部 ${mlp.numExperts} 位专家按扁平并行组 ${expertTpDiv} 路切分中间维`
          : `单卡 GroupedMatmul 仅唤醒命中的 Top-${mlp.topK} 专家（其余 ${mlp.numExperts - mlp.topK} 位静默）`;
    if (hitCount === 0) {
      summaryOverride = `示例路由下当前 EP Rank 本地命中 0 位专家，GroupedMatmul 跳过权重加载（权重读 0 B），仅等待跨卡回传。`;
    } else {
      summaryPrefix = `GroupedMatmul 仅搬运当前卡命中的 ${hitCount} 位专家权重（${fmtBytes(weightReadBytes)}/Rank），`;
    }
    sliceFn = (r) => {
      if (epDiv > 1) {
        const range = computeEpExpertRange(mlp.numExperts, epDiv, r);
        return `驻留 E${range.startExpert}–E${range.endExpert}`;
      }
      return `激活 ${mlp.topK} / ${mlp.numExperts} 专家`;
    };
    weightFn = (r) => {
      if (epDiv > 1) {
        const range = computeEpExpertRange(mlp.numExperts, epDiv, r);
        const hits =
          range.count > 0
            ? ctx.activeExperts.filter((id) => id >= range.startExpert && id <= range.endExpert).length
            : 0;
        return `GroupedMatmul · ${fmtBytes(Math.round(hits * perExpertParams * opWeightBytes))}`;
      }
      return `GroupedMatmul · ${fmtBytes(Math.round(weightReadBytes))}`;
    };
    outputFn = () => localOut;

    if (epDiv > 1) {
      const combineA2aBytes = Math.round(T * (moePreview?.remoteHits.length ?? 0) * expertH * actBytes);
      postSteps.push(
        makeCommStep(ctx, {
          idSuffix: "comm.moe_combine",
          opIndex,
          opId: op.id,
          name: "HCCL AllToAll（专家回传 Combine）",
          shortLabel: "AllToAll 收",
          comm: "alltoall_combine",
          commBytes: combineA2aBytes,
          inputRole: "partial",
          outputRole: "output",
          localInputShape: localOut,
          localOutputShape: fmtShape([T, mlp.topK, expertH]),
          upstreamStepIds: [op.id],
          shardNote: `EP=${effectiveEp} 将各卡专家结果按原 Token 归属回传（每卡流量 ${fmtBytes(combineA2aBytes)}）`,
          summary: `通过第二次 HCCL AllToAll 把远端专家结果送回发起卡，汇成 ${fmtShape([T, mlp.topK, expertH])} 供加权归约。`,
          residentBytesPerRank: kvWritten ? ctx.kvAfterPerRank : ctx.kvBeforePerRank,
          kvSummary,
          moe: moePreview,
        }),
      );
    } else if (expertTpDiv > 1) {
      const reducedElems = mlp.routedHidden ? T * mlp.topK * expertH : T * H;
      const arBytes = Math.round(((2 * (expertTpDiv - 1)) / expertTpDiv) * reducedElems * actBytes);
      postSteps.push(
        makeCommStep(ctx, {
          idSuffix: "comm.moe_allreduce",
          opIndex,
          opId: op.id,
          name: "HCCL AllReduce（MoE 归约）",
          shortLabel: "AllReduce",
          comm: "allreduce",
          commBytes: arBytes,
          commGroupWidth: expertTpDiv,
          inputRole: "partial",
          outputRole: "output",
          localInputShape: localOut,
          localOutputShape: fmtShape([T, mlp.topK, expertH]),
          upstreamStepIds: [op.id],
          shardNote: `未开 EP，扁平组 ${expertTpDiv} 卡对路由专家局部和 Pᵣ 执行 AllReduce（每卡 ${fmtBytes(arBytes)}）`,
          summary: `归约 ${expertTpDiv} 张卡上的路由专家局部和 Pᵣ，得到完整专家分支输出后再与共享专家或残差汇合。`,
          residentBytesPerRank: kvWritten ? ctx.kvAfterPerRank : ctx.kvBeforePerRank,
          kvSummary,
        }),
      );
    }
  } else if (op.kind === "combine" || op.kind === "add") {
    unit = "vector";
    outputRole = "output";
    laneRole = outputRole;
    localOut = logicalOut;
    const tpDiv = Math.max(1, sharded ? effectiveTp : 1);
    weightReadBytes = (baseWeightParams * opWeightBytes) / tpDiv;
    const isMultiStreamMix = op.kind === "add" && (streams > 1 || Boolean(layer.hyperConnection));
    if (isMultiStreamMix) {
      activationBytes = Math.round(T * H * Math.max(2, streams) * actBytes * 2);
      flops = T * H * (streams * streams * 2 + streams) + (2 * T * baseWeightParams) / tpDiv;
    } else {
      flops = T * H * (op.kind === "combine" && mlp.kind === "moe" ? mlp.topK * 2 : 2);
    }
    shardNote =
      op.kind === "combine"
        ? `按路由权重对 Top-K 专家输出加权求和${mlp.kind === "moe" && mlp.numSharedExperts ? "并叠加共享专家" : ""}`
        : isMultiStreamMix
          ? `将子层输出写回 ${streams} 条残差流并执行 ${streams}×${streams} 流间线性混合`
          : "将子层增量逐通道加回残差主干（输出尺寸与层入口一致）";
    summaryOverride =
      op.kind === "combine"
        ? `汇总各路专家输出为完整前馈增量 ${fmtShape([T, H])}。`
        : key === "output"
          ? `本层计算闭环完成，${isMultiStreamMix ? `${streams} 路残差混合` : "残差相加"}输出 ${logicalOut} 移交下一层，蓝色 KV/状态槽持续常驻 HBM。`
          : `注意力分支输出${isMultiStreamMix ? `经 ${streams} 路 mHC 残差混合` : "逐通道加回残差主干"}，保留完整特征进入前馈分支。`;
    sliceFn = () =>
      op.kind === "combine" ? "加权归约 → Y" : isMultiStreamMix ? `${streams} 路残差混合` : "残差相加 → Y";
  }

  const totalHbm = weightReadBytes + activationBytes + kvTrafficBytes;
  const ai = totalHbm > 0 ? flops / totalHbm : 0;
  const bottleneck = classifyBottleneck(unit, flops, totalHbm, commBytes);
  const summary = summaryOverride ?? `${summaryPrefix}${bottleneckVerdict(bottleneck, ai)}。`;
  const residentBytesPerRank = kvWritten ? ctx.kvAfterPerRank : ctx.kvBeforePerRank;
  const { meta, lanes } = buildRankLanes(ctx, {
    domain: laneDomain,
    groupWidthOverride: laneGroupWidthOverride,
    role: laneRole,
    sliceLabel: sliceFn,
    weightLabel: weightFn,
    outputLabel: outputFn,
    laneWeightBytes,
  });

  const primaryStep: DraftStep = {
    id: op.id,
    opIndex,
    opId: op.id,
    kind: op.kind,
    name: op.name,
    shortLabel: op.name.length > 10 ? op.name.slice(0, 10) : op.name,
    isCommStep: false,
    unit,
    bottleneck,
    inputRole,
    outputRole,
    hasWeight: baseWeightParams > 0,
    logicalInputShape: logicalIn,
    logicalOutputShape: logicalOut,
    localInputShape: localIn,
    localOutputShape: localOut,
    weightShape,
    shardNote,
    shardingAxis,
    parallelDomain: meta.parallelDomain,
    groupTotalRanks: meta.groupTotalRanks,
    visibleRankCount: lanes.length,
    foldedRankCount: meta.foldedRankCount,
    activeGroupRank: meta.activeGroupRank,
    ranks: lanes,
    upstreamStepIds,
    moe: op.kind === "router" || op.kind === "expert" || op.kind === "combine" ? moePreview : undefined,
    comm,
    commBytes,
    kvAction,
    kvSummary,
    residentBytesPerRank,
    deltaKvTokens,
    weightReadBytes: Math.round(weightReadBytes),
    activationBytes,
    kvTrafficBytes: Math.round(kvTrafficBytes),
    flops: Math.round(flops),
    arithmeticIntensity: Number(ai.toFixed(1)),
    summary,
  };

  return { preSteps, primaryStep, postSteps, kvWrittenAfter: kvWritten };
}

export function buildLayerExecution(
  spec: ModelSpec,
  layerIndex: number,
  config: LayerExecutionConfig,
): LayerExecutionPlan {
  const maxLayer = spec.layers.length + getCatalogDraftLayerCount(spec) - 1;
  const safeLayer = Math.max(0, Math.min(maxLayer, Math.trunc(layerIndex)));
  const resolved = resolveCatalogLayerSpec(spec, safeLayer)!;
  const layer = resolved.layer;
  const a = layer.attention;
  const graph = buildLayerGraph(spec, safeLayer);
  const phase: ComputePhase = config.phase === "decode" ? "decode" : "prefill";
  const prefillTokens = safePosInt(config.prefillTokens, 512);
  const decodeBatch = safePosInt(config.decodeBatch, 16);
  const contextLen = safePosInt(config.contextLen, Math.min(4096, Math.max(512, spec.maxPosition)));
  const T = phase === "prefill" ? prefillTokens : decodeBatch;
  const tp = safePosInt(config.tp, 1);
  const ep = safePosInt(config.ep, 1);
  const pp = safePosInt(config.pp, 1);
  const dp = safePosInt(config.dp, 1);
  const pcp = safePosInt(config.pcp, 1);
  const rawDcp = safePosInt(config.dcp, 1);
  const moeFlatNoEp = layer.mlp.kind === "moe" && ep <= 1 ? tp * dp * pcp : 1;
  const sharded = config.sharded ?? (tp > 1 || ep > 1 || moeFlatNoEp > 1);
  const effectiveTp = sharded ? tp : 1;
  const effectiveEp = sharded && layer.mlp.kind === "moe" ? ep : 1;
  const effectivePp = sharded ? pp : 1;
  const effectiveDp = sharded ? dp : 1;
  const effectivePcp = sharded ? pcp : 1;
  // MLA / SFA / V4 / V4.1 single-latent caches allow DCP to span TP × PCP; multi-head GQA subdivides TP.
  const dcpDomain =
    a.numKvHeads <= 1 || a.kvLoraRank !== undefined || a.v4 || a.v41
      ? effectiveTp * effectivePcp
      : effectiveTp;
  const effectiveDcp = sharded && rawDcp > 1 && dcpDomain % rawDcp === 0 ? Math.min(dcpDomain, rawDcp) : 1;
  const tpHeadGroups = Math.max(1, Math.floor(effectiveTp / Math.min(effectiveTp, effectiveDcp)));
  const enableSharedExpertDp = Boolean(sharded && config.enableSharedExpertDp);
  const totalWidth = sharded
    ? Math.max(
        effectiveTp,
        effectiveEp,
        layer.mlp.kind === "moe" && effectiveEp <= 1 ? effectiveTp * effectiveDp * effectivePcp : 1,
      )
    : 1;
  const visibleRanks = Math.min(4, totalWidth);
  const inspectedRank = Math.max(0, Math.trunc(config.rank ?? 0));
  const weightBytes = Math.max(0.5, Number.isFinite(config.weightBytes) ? config.weightBytes : 2);
  const expertWeightBytes = Math.max(
    0.5,
    Number.isFinite(config.expertWeightBytes) ? (config.expertWeightBytes as number) : weightBytes,
  );
  const kvBytes = Math.max(0.5, Number.isFinite(config.kvBytes) ? config.kvBytes : 2);
  const actBytes = 2;

  const { mode: kvMode, label: kvLabel } = resolveKvMode(a);
  const localKvHeads = divCeil(a.numKvHeads, tpHeadGroups);
  const kvPerTokLogical = kvBytesPerTokenLayer(a, kvBytes, undefined, config.kvCacheDtype);
  const { mainKvPerTokPerRank, globalKvPerTokPerRank } = (() => {
    if (a.kind === "linear_kda" || kvMode === "sliding_window" || kvMode === "shared_kv") {
      return { mainKvPerTokPerRank: 0, globalKvPerTokPerRank: 0 };
    }
    if (a.v4) {
      const ratio = a.v4.ratio;
      if (!ratio) return { mainKvPerTokPerRank: 0, globalKvPerTokPerRank: 0 };
      const mainLogical = (a.headDim * kvBytes) / ratio;
      const idxLogical = ratio === 4 ? ((a.indexHeadDim ?? 128) + 2) / ratio : 0;
      const mainPerRank = mainLogical / effectiveDcp;
      return { mainKvPerTokPerRank: mainPerRank, globalKvPerTokPerRank: mainPerRank + idxLogical };
    }
    if (a.isKvSource !== undefined) {
      if (!a.isKvSource) return { mainKvPerTokPerRank: 0, globalKvPerTokPerRank: 0 };
      const ratio = Math.max(1, a.kvCompressRatio ?? 1);
      const kvWidth = Math.max(1, a.kvHeadDim ?? a.kvLoraRank ?? 512);
      const mainLogical = (kvWidth * kvBytes) / ratio;
      const idxLogical = a.kind === "dsa" ? Math.max(0, indexerBytesPerTokenLayer(a)) / ratio : 0;
      const mainPerRank = mainLogical / effectiveDcp;
      return { mainKvPerTokPerRank: mainPerRank, globalKvPerTokPerRank: mainPerRank + idxLogical };
    }
    if (a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined)) {
      const mainLogical =
        a.kvSharedFrom !== undefined ? 0 : mlaSlotBytes(a, kvBytes, undefined, config.kvCacheDtype);
      const idxLogical = a.kind === "dsa" ? Math.max(0, indexerBytesPerTokenLayer(a)) : 0;
      const mainPerRank = mainLogical / effectiveDcp;
      return { mainKvPerTokPerRank: mainPerRank, globalKvPerTokPerRank: mainPerRank + idxLogical };
    }
    const mainKvLogical = 2 * Math.max(1, a.numKvHeads) * Math.max(1, a.headDim) * kvBytes;
    const replicatedIndexLogical = Math.max(0, kvPerTokLogical - mainKvLogical);
    const localMain = (mainKvLogical * (localKvHeads / Math.max(1, a.numKvHeads))) / effectiveDcp;
    return { mainKvPerTokPerRank: localMain, globalKvPerTokPerRank: localMain + replicatedIndexLogical };
  })();

  const localWindowSlotBytesPerRank =
    a.v4 || a.v41
      ? a.headDim * kvBytes
      : kvMode === "sliding_window"
        ? a.kind === "mla" || a.kvLoraRank !== undefined
          ? mlaSlotBytes(a, kvBytes, undefined, config.kvCacheDtype)
          : 2 * localKvHeads * a.headDim * kvBytes
        : 0;

  const sharedSourceKvPerTokPerRank =
    kvMode === "shared_kv"
      ? (() => {
          const srcIdx = a.kvSourceLayer ?? a.kvSharedFrom;
          if (srcIdx === undefined) return 0;
          const srcAttn = spec.layers[srcIdx]?.attention;
          if (a.kvSharedFrom !== undefined) {
            const baseMain =
              srcAttn && srcAttn.kvLoraRank !== undefined
                ? mlaSlotBytes(srcAttn, kvBytes, undefined, config.kvCacheDtype)
                : srcAttn
                  ? 2 * Math.max(1, srcAttn.numKvHeads) * Math.max(1, srcAttn.headDim) * kvBytes
                  : mlaSlotBytes(a, kvBytes, undefined, config.kvCacheDtype);
            return baseMain / effectiveDcp;
          }
          const baseSrc = srcAttn
            ? (Math.max(1, srcAttn.kvHeadDim ?? srcAttn.kvLoraRank ?? 512) * kvBytes) /
              Math.max(1, srcAttn.kvCompressRatio ?? 1)
            : ((a.kvHeadDim ?? a.kvLoraRank ?? a.headDim) * kvBytes) / Math.max(1, a.kvCompressRatio ?? 1);
          return baseSrc / effectiveDcp;
        })()
      : 0;

  // Pass real effectiveTp to linearStateBytesPerSeqLayer so per-rank head ceiling matches vLLM-Ascend
  const linearPerSeqPerRank = linearStateBytesPerSeqLayer(a, effectiveTp).totalBytes;
  const linearStatePerRank =
    linearPerSeqPerRank > 0 ? linearPerSeqPerRank * (phase === "decode" ? decodeBatch : 1) : 0;

  let kvBeforePerRank = 0;
  let kvAfterPerRank = 0;
  if (kvMode === "linear_state") {
    kvBeforePerRank = phase === "decode" ? linearStatePerRank : 0;
    kvAfterPerRank = linearStatePerRank;
  } else if (kvMode === "shared_kv") {
    const win = a.slidingWindow ?? 128;
    const beforeTok = phase === "decode" ? Math.min(contextLen, win) * decodeBatch : 0;
    const afterTok = phase === "decode" ? Math.min(contextLen + 1, win) * decodeBatch : Math.min(T, win);
    kvBeforePerRank = Math.round(beforeTok * localWindowSlotBytesPerRank);
    kvAfterPerRank = Math.round(afterTok * localWindowSlotBytesPerRank);
  } else if (kvMode === "sliding_window") {
    const win = a.slidingWindow ?? 512;
    const beforeTok = phase === "decode" ? Math.min(contextLen, win) * decodeBatch : 0;
    const afterTok = phase === "decode" ? Math.min(contextLen + 1, win) * decodeBatch : Math.min(T, win);
    kvBeforePerRank = Math.round(beforeTok * localWindowSlotBytesPerRank);
    kvAfterPerRank = Math.round(afterTok * localWindowSlotBytesPerRank);
  } else {
    // kvBytesPerTokenLayer already divides by V4 / V4.1 compression ratio — never divide twice.
    // Compressed V4 / V4.1 source layers also maintain their local sliding-window cache alongside global compressed KV.
    const beforeTok = phase === "decode" ? contextLen * decodeBatch : 0;
    const afterTok = phase === "decode" ? (contextLen + 1) * decodeBatch : T;
    const win = kvMode === "compressed_kv" ? (a.slidingWindow ?? 0) : 0;
    const winBeforeTok = win > 0 && phase === "decode" ? Math.min(contextLen, win) * decodeBatch : 0;
    const winAfterTok =
      win > 0 ? (phase === "decode" ? Math.min(contextLen + 1, win) * decodeBatch : Math.min(T, win)) : 0;
    kvBeforePerRank = Math.round(
      beforeTok * globalKvPerTokPerRank + winBeforeTok * localWindowSlotBytesPerRank,
    );
    kvAfterPerRank = Math.round(afterTok * globalKvPerTokPerRank + winAfterTok * localWindowSlotBytesPerRank);
  }

  const activeExperts =
    layer.mlp.kind === "moe" ? pickDeterministicExperts(layer.mlp.numExperts, layer.mlp.topK, safeLayer) : [];

  const ctx: StepMathContext = {
    spec,
    layer,
    graph,
    phase,
    T,
    batch: decodeBatch,
    contextLen,
    tp,
    ep,
    pp: effectivePp,
    dp: effectiveDp,
    pcp: effectivePcp,
    dcp: effectiveDcp,
    tpHeadGroups,
    enableSharedExpertDp,
    effectiveTp,
    effectiveEp,
    sharded,
    weightBytes,
    expertWeightBytes,
    moduleWeightBytes: config.moduleWeightBytes,
    kvBytes,
    actBytes,
    inspectedRank,
    kvMode,
    mainKvPerTokPerRank,
    globalKvPerTokPerRank,
    localWindowSlotBytesPerRank,
    sharedSourceKvPerTokPerRank,
    kvBeforePerRank,
    kvAfterPerRank,
    linearStatePerRank,
    activeExperts,
  };

  const draftSteps: DraftStep[] = [];
  const opToStepIndex: number[] = [];
  const opTailMap = new Map<string, TailRef>();
  let kvWritten = false;
  let kvWriteStepIndex = -1;

  for (let i = 0; i < graph.ops.length; i++) {
    const op = graph.ops[i]!;
    const prevKv = kvWritten;
    const { preSteps, primaryStep, postSteps, kvWrittenAfter } = mapOperatorToSteps(
      ctx,
      op,
      i,
      kvWritten,
      opTailMap,
    );
    draftSteps.push(...preSteps);
    const primaryIdx = draftSteps.length;
    opToStepIndex.push(primaryIdx);
    if (!prevKv && kvWrittenAfter && kvWriteStepIndex < 0) {
      kvWriteStepIndex = primaryIdx;
    }
    kvWritten = kvWrittenAfter;
    draftSteps.push(primaryStep, ...postSteps);
    const tail = postSteps.length > 0 ? postSteps[postSteps.length - 1]! : primaryStep;
    opTailMap.set(op.id, {
      stepId: tail.id,
      localOutputShape: tail.localOutputShape,
      outputRole: tail.outputRole,
    });
  }

  // Resolve true DAG upstream and downstream step indices
  const stepIdToIndex = new Map<string, number>();
  for (let i = 0; i < draftSteps.length; i++) {
    stepIdToIndex.set(draftSteps[i]!.id, i);
  }
  const upstreamIndicesList: number[][] = draftSteps.map((s) => {
    const seen = new Set<number>();
    const out: number[] = [];
    for (const id of s.upstreamStepIds) {
      const idx = stepIdToIndex.get(id);
      if (idx !== undefined && !seen.has(idx)) {
        seen.add(idx);
        out.push(idx);
      }
    }
    return out;
  });
  const downstreamIndicesList: number[][] = draftSteps.map(() => []);
  for (let dst = 0; dst < upstreamIndicesList.length; dst++) {
    for (const src of upstreamIndicesList[dst]!) {
      downstreamIndicesList[src]!.push(dst);
    }
  }

  const rawCosts = draftSteps.map((s) => {
    const computeCost = s.flops / 3.76e14;
    const hbmCost = (s.weightReadBytes + s.activationBytes + s.kvTrafficBytes) / 1.6e12;
    const commCost = s.commBytes / 2.0e11;
    return Math.max(1e-6, computeCost + hbmCost + commCost);
  });
  const meanCost = rawCosts.reduce((sum, c) => sum + c, 0) / Math.max(1, rawCosts.length);

  const steps: ExecutionStep[] = draftSteps.map((s, idx) => ({
    ...s,
    stepIndex: idx,
    upstreamStepIndices: upstreamIndicesList[idx]!,
    downstreamStepIndices: downstreamIndicesList[idx]!,
    relativeDurationWeight: Math.max(
      0.55,
      Math.min(2.2, Math.sqrt(rawCosts[idx]! / Math.max(1e-9, meanCost))),
    ),
  }));

  let flops = 0;
  let weightReadBytes = 0;
  let kvTrafficBytes = 0;
  let commBytes = 0;
  let commStepCount = 0;
  for (const s of steps) {
    flops += s.flops;
    weightReadBytes += s.weightReadBytes;
    kvTrafficBytes += s.kvTrafficBytes;
    commBytes += s.commBytes;
    if (s.isCommStep) commStepCount += 1;
  }

  const mlaSplit =
    kvMode === "mla"
      ? {
          latentDim: a.kvLoraRank ?? 512,
          ropeDim: a.qkRopeHeadDim !== undefined ? a.qkRopeHeadDim : 64,
        }
      : undefined;

  return {
    layerIndex: safeLayer,
    graph,
    attentionName: graph.attention,
    mlpKind: layer.mlp.kind,
    residualStreams: graph.residualStreams,
    phase,
    effectiveTokens: T,
    decodeBatch,
    contextLen,
    sharded,
    tp: effectiveTp,
    ep: effectiveEp,
    visibleRankCount: visibleRanks,
    totalParallelWidth: totalWidth,
    foldedRankCount: Math.max(0, totalWidth - visibleRanks),
    kvMode,
    kvLabel,
    ...(mlaSplit ? { mlaSplit } : {}),
    kvBeforeBytesPerRank: kvBeforePerRank,
    kvAfterBytesPerRank: kvAfterPerRank,
    kvWriteStepIndex,
    steps,
    opToStepIndex,
    totals: { flops, weightReadBytes, kvTrafficBytes, commBytes, commStepCount },
  };
}

export function stepIndexForOp(plan: LayerExecutionPlan, opIndex: number): number {
  const clamped = Math.max(0, Math.min(plan.opToStepIndex.length - 1, Math.trunc(opIndex)));
  return plan.opToStepIndex[clamped] ?? 0;
}
