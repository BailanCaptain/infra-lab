import type { LayerSpec, ModelSpec } from "../../modelspec/types";
import type { Basis, CommDomain, CommPrimitive, OperatorTime, OpPhase, SemanticOp, Stage } from "./costBasis";

export type { CommDomain, CommPrimitive, OpPhase } from "./costBasis";

export type StepOpFamily = "proj" | "index" | "state" | "att" | "route" | "up" | "ffn" | "comm" | "out";

export const STEP_OP_FAMILIES: readonly StepOpFamily[] = Object.freeze([
  "proj",
  "index",
  "state",
  "att",
  "route",
  "up",
  "ffn",
  "comm",
  "out",
]);

export type LayerArchKind = "Dense" | "MoE" | "DSA" | "DSA·MoE" | "MLA" | "MLA·MoE" | "Linear" | "Linear·MoE";

export interface LayerMoeSummary {
  readonly numExperts: number;
  readonly topK: number;
  readonly numSharedExperts: number;
  readonly moeIntermediate: number;
}

export interface OpParallelismSummary {
  readonly tpSize: number;
  readonly dpSize: number;
  readonly epWorldSize: number;
  readonly domain: "TP" | "EP" | "DP" | "PP" | "local";
  readonly participantRanks?: number;
}

export interface StepOpCommunicationMeta {
  readonly payloadBytes: number;
  readonly domain: CommDomain;
  readonly participantRanks: number;
  readonly primitive: CommPrimitive;
  readonly phase?: OpPhase;
}

export interface CompiledStepOperation {
  readonly opIndex: number;
  readonly layerIndex: number;
  readonly isVocabHead: boolean;
  readonly family: StepOpFamily;
  readonly stage: Stage;
  readonly semanticOp: string;
  readonly operator: string;
  readonly title: string;
  readonly basis: Basis;
  readonly proxyReason?: string;
  readonly startOffsetMs: number;
  readonly endOffsetMs: number;
  readonly durationMs: number;
  readonly shareOfLayerPct: number;
  readonly shareOfStepPct: number;
  readonly rows: number;
  readonly dims: readonly number[];
  readonly weightBytes?: number;
  readonly payloadBytes?: number;
  readonly commDomain?: CommDomain;
  readonly participantRanks?: number;
  readonly commPrimitive?: CommPrimitive;
  readonly opPhase?: OpPhase;
  readonly flopsPerCall?: number;
  readonly hbmBytesPerCall?: number;
  readonly communication?: StepOpCommunicationMeta;
  readonly callCount: number;
  readonly sharedLayerCount: number;
  readonly orderRank: number;
  readonly nthInFamily: number;
  readonly totalInFamily: number;
  readonly reusedIndexFrom?: number;
  readonly sparseTopK?: number;
  readonly moe?: LayerMoeSummary;
  readonly parallelism: OpParallelismSummary;
}

export interface CompiledLayerSlice {
  readonly layerIndex: number;
  readonly archKind: LayerArchKind;
  readonly attentionKind: string;
  readonly mlpKind: "dense" | "moe";
  readonly reusedIndexFrom?: number;
  readonly sparseTopK?: number;
  readonly numHeads?: number;
  readonly numKvHeads?: number;
  readonly kvLoraRank?: number;
  readonly moe?: LayerMoeSummary;
  readonly startOffsetMs: number;
  readonly endOffsetMs: number;
  readonly durationMs: number;
  readonly shareOfStepPct: number;
  readonly firstOpIndex: number;
  readonly endOpIndex: number;
  readonly familyTotalsMs: Readonly<Record<StepOpFamily, number>>;
  readonly operations: readonly CompiledStepOperation[];
}

export interface CompiledStepClock {
  readonly numLayers: number;
  readonly totalMs: number;
  readonly stepDurationMs: number;
  readonly conservationErrorMs: number;
  readonly familyTotalsMs: Readonly<Record<StepOpFamily, number>>;
  readonly hasVocabHead: boolean;
  readonly vocabHeadMs: number;
  readonly layers: readonly CompiledLayerSlice[];
  readonly operations: readonly CompiledStepOperation[];
}

export interface LocatedStepOperation {
  readonly offsetMs: number;
  readonly clampedOffsetMs: number;
  readonly layer: CompiledLayerSlice;
  readonly operation: CompiledStepOperation;
  readonly opProgress: number;
  readonly layerProgress: number;
  readonly stepProgress: number;
  readonly waitingPeerSync: boolean;
}

export type StepChargeInput = OperatorTime & {
  readonly semanticOp?: SemanticOp;
  readonly count?: number;
  readonly rows?: number;
  readonly dims?: readonly number[];
  readonly weightBytes?: number;
  readonly proxyReason?: string;
  readonly layers?: readonly number[];
  readonly flopsPerCall?: number;
  readonly hbmBytesPerCall?: number;
};

export interface StepClockContext {
  readonly spec?: ModelSpec;
  readonly tpSize?: number;
  readonly dpSize?: number;
  readonly enableEp?: boolean;
  /** Expected lane duration in ms; asserted to match compiled sum within 1e-6 ms. */
  readonly stepDurationMs?: number;
}

const OP_TITLES: Readonly<Record<string, string>> = {
  rms_norm: "RMSNorm 归一化",
  mhc_pre: "多残差前置融合",
  mhc_post: "多残差后置融合",
  mhc_endpoint: "多残差端点归并",
  input_quant: "动态输入量化",
  attention_linear: "注意力线性投影",
  attention_gate: "注意力门控",
  index_linear: "稀疏索引投影",
  index_scores: "稀疏索引打分",
  causal_conv: "局部因果卷积",
  linear_state: "线性循环状态更新",
  attention_core: "注意力核心计算",
  router_linear: "MoE 路由打分",
  router_topk: "Top-K 专家选路",
  route_init: "专家分发初始化",
  route_duplicate: "Token 专家复制",
  route_quant: "路由输入量化",
  route_local_reorder: "本地专家重排",
  route_local_restore: "本地专家还原",
  route_weighted_combine: "专家加权合并",
  expert_gate_up: "MoE 专家升维门控",
  expert_activation: "MoE 专家激活",
  expert_activation_quant: "专家中间态量化",
  expert_down: "MoE 专家降维投影",
  expert_fused: "MoE 融合计算通信",
  ffn_up: "前馈升维投影",
  ffn_activation: "SwiGLU 门控激活",
  ffn_down: "前馈降维投影",
  mc2_dispatch: "MC2 专家分发",
  mc2_combine: "MC2 专家回收",
  collective_all_reduce: "AllReduce 集合归约",
  collective_all_gather: "AllGather 集合汇集",
  collective_reduce_scatter: "ReduceScatter 集合散射归约",
  collective_all_to_all: "AllToAll 专家交换",
  lm_head: "词表输出投影",
};

export function formatStepOperatorTitle(semanticOp: string, operator: string): string {
  return OP_TITLES[semanticOp] ?? (operator || semanticOp.replaceAll("_", " "));
}

function emptyFamilyTotals(): Record<StepOpFamily, number> {
  return {
    proj: 0,
    index: 0,
    state: 0,
    att: 0,
    route: 0,
    up: 0,
    ffn: 0,
    comm: 0,
    out: 0,
  };
}

function resolveOrderRank(
  key: string,
  stage: Stage,
  operator: string,
  opPhase: OpPhase | undefined,
  proxyReason: string | undefined,
  isForDown: boolean,
): number {
  if (key === "lm_head" || stage === "head") return 100;
  if (opPhase === "endpoint" || key === "mhc_endpoint") return 98;
  if (key === "mhc_post") return 95;
  if (opPhase === "attn_in") return 8;
  if (opPhase === "attn_out_proj") return key === "input_quant" ? 43 : 44;
  if (opPhase === "attn_out") return 48;
  if (opPhase === "shared_in") return 51;
  if (opPhase === "shared_ffn") {
    if (key === "input_quant") return isForDown ? 54.5 : 52;
    if (key === "ffn_up") return 53;
    if (key === "ffn_activation") return 54;
    return 55;
  }
  if (opPhase === "shared_out") return 56;
  if (opPhase === "moe_dispatch") {
    return key === "collective_all_gather" && proxyReason?.startsWith("专家计数") ? 62 : 66;
  }
  if (opPhase === "moe_combine") return 86;
  if (opPhase === "ffn_out") return 92;

  if (key === "mc2_dispatch") return 66;
  if (key === "mc2_combine") return 86;
  if (stage === "communication" || /^(?:collective|mc2)_/.test(key)) return 92;

  if (key === "mhc_pre") return 1;
  if (key === "rms_norm") {
    return operator === "RmsNorm" ? 2 : operator === "Gated RMSNorm" ? 41 : 20;
  }
  if (stage === "index") {
    return key === "input_quant" ? 24 : key === "index_linear" ? 25 : 29;
  }
  if (key === "attention_core") return 35;
  if (key === "attention_gate" || stage === "attention") return 38;
  if (stage === "state") return key === "causal_conv" ? 39 : 40;
  if (stage === "projection" || (key === "input_quant" && stage === "norm")) {
    return key === "input_quant" ? 13 : 15;
  }

  if (key === "router_linear") return 60;
  if (key === "router_topk") return 61;
  if (key === "route_duplicate") return 63;
  if (key === "route_quant") return 64;
  if (key === "route_init" || key === "route_local_reorder") return 68;
  if (key === "route_local_restore") return 84;
  if (key === "route_weighted_combine") return 88;
  if (key.startsWith("route_")) return 65;

  if (isForDown) return 80;
  if (key === "expert_down" || key === "ffn_down") return 81;
  if (key === "expert_activation_quant") return 76;
  if (key === "expert_activation" || key === "ffn_activation") return 75;
  if (key === "input_quant" && (stage === "ffn" || stage === "experts")) return 70;
  if (stage === "ffn" || stage === "experts" || key.startsWith("expert_")) return 72;
  return 5;
}

function resolveFamily(semKey: string, order: number, stage: Stage, isDenseUp: boolean): StepOpFamily {
  if (semKey === "lm_head" || stage === "head") return "out";
  if (stage === "communication" || /^(?:collective|mc2)_/.test(semKey)) return "comm";
  if (isDenseUp) return "up";
  if (order < 24) return "proj";
  if (order < 35) return "index";
  if (order < 50) return stage === "state" ? "state" : "att";
  if (order >= 60 && order < 70) return "route";
  if (order < 96) return "ffn";
  if (order < 100) return "comm";
  return "out";
}

export function resolveLayerArchKind(layer?: LayerSpec): LayerArchKind {
  const att = layer?.attention.kind;
  const isMoe = layer?.mlp.kind === "moe";
  if (att === "dsa") return isMoe ? "DSA·MoE" : "DSA";
  if (att === "mla") return isMoe ? "MLA·MoE" : "MLA";
  if (att === "linear_kda") return isMoe ? "Linear·MoE" : "Linear";
  return isMoe ? "MoE" : "Dense";
}

function resolveOpParallelism(
  semanticOp: string,
  stage: Stage,
  tpSize: number,
  dpSize: number,
  enableEp: boolean,
  commDomain?: CommDomain,
  participantRanks?: number,
): OpParallelismSummary {
  const epWorldSize = enableEp ? tpSize * dpSize : 1;
  let domain: OpParallelismSummary["domain"] = "local";
  if (commDomain !== undefined) {
    domain = commDomain.toUpperCase() as "TP" | "EP" | "DP" | "PP";
  } else if (
    semanticOp === "collective_all_to_all" ||
    semanticOp.startsWith("mc2_") ||
    (enableEp && (stage === "experts" || semanticOp.startsWith("expert_")))
  ) {
    domain = epWorldSize > 1 ? "EP" : tpSize > 1 ? "TP" : "local";
  } else if (stage === "communication" || semanticOp.startsWith("collective_")) {
    domain = tpSize > 1 ? "TP" : dpSize > 1 ? "DP" : "local";
  } else if (stage === "projection" || stage === "attention" || stage === "ffn" || stage === "head") {
    domain = tpSize > 1 ? "TP" : "local";
  }
  return Object.freeze({
    tpSize,
    dpSize,
    epWorldSize,
    domain,
    ...(participantRanks !== undefined ? { participantRanks } : {}),
  });
}

interface GroupedChargeBucket {
  readonly layerIndices: readonly number[];
  readonly isEndpoint: boolean;
  readonly charges: StepChargeInput[];
}

export function emptyStepFamilyTotals(): Record<StepOpFamily, number> {
  return emptyFamilyTotals();
}

const stepFamilyTotalsCache = new WeakMap<
  readonly StepChargeInput[],
  { readonly numLayers: number; readonly totals: Readonly<Record<StepOpFamily, number>> }
>();

function sameLayerGroup(a: readonly number[] | undefined, b: readonly number[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  const len = a.length;
  if (len === 0) return true;
  if (a[0] !== b[0] || a[len - 1] !== b[len - 1]) return false;
  for (let i = 1; i < len - 1; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Compute exact 9-family duration totals (in ms) for a step's grouped charges
 * without expanding all per-layer `CompiledStepOperation` objects.
 * Mathematically identical to `compileStepLayerClock(charges, numLayers).familyTotalsMs`.
 */
export function computeStepFamilyTotalsMs(
  charges: readonly StepChargeInput[],
  numLayers: number,
): Readonly<Record<StepOpFamily, number>> {
  if (!charges.length || numLayers < 1) return Object.freeze(emptyFamilyTotals());
  const cached = stepFamilyTotalsCache.get(charges);
  if (cached && cached.numLayers === numLayers) return cached.totals;

  const totals = emptyFamilyTotals();
  // Typical models have 1–4 distinct layer groups per step; flat structural matching avoids
  // allocating hundreds of thousands of `rawLayers.join(",")` strings across long sweeps.
  const buckets: {
    readonly layers: readonly number[] | undefined;
    readonly isEndpoint: boolean;
    readonly charges: StepChargeInput[];
    hasFfnUp: boolean;
    hasRouterLinear: boolean;
  }[] = [];

  for (let i = 0; i < charges.length; i++) {
    const charge = charges[i]!;
    if (!Number.isFinite(charge.us) || charge.us <= 0) continue;
    const rawLayers = charge.layers;
    const isEndpoint = !rawLayers || rawLayers.length === 0;
    let bucket: (typeof buckets)[number] | undefined;
    for (let bi = 0; bi < buckets.length; bi++) {
      const candidate = buckets[bi]!;
      if (
        isEndpoint
          ? candidate.isEndpoint
          : !candidate.isEndpoint && sameLayerGroup(candidate.layers, rawLayers)
      ) {
        bucket = candidate;
        break;
      }
    }
    if (!bucket) {
      bucket = {
        layers: isEndpoint ? undefined : rawLayers,
        isEndpoint,
        charges: [],
        hasFfnUp: false,
        hasRouterLinear: false,
      };
      buckets.push(bucket);
    }
    bucket.charges.push(charge);
    const k = charge.semanticOp ?? charge.operator;
    if (k === "ffn_up") bucket.hasFfnUp = true;
    else if (k === "router_linear") bucket.hasRouterLinear = true;
  }

  for (let bi = 0; bi < buckets.length; bi++) {
    const bucket = buckets[bi]!;
    const { isEndpoint, charges: bucketCharges } = bucket;
    const isDenseGroup = bucket.hasFfnUp && !bucket.hasRouterLinear;
    let seenFfnUpInPhase = false;

    for (let i = 0; i < bucketCharges.length; i++) {
      const c = bucketCharges[i]!;
      const totalGroupMs = c.us / 1000;
      if (!(totalGroupMs > 0)) continue;
      const semKey = c.semanticOp ?? c.operator;
      if (semKey === "ffn_up") seenFfnUpInPhase = true;
      const isFfnInputQuant = semKey === "input_quant" && c.stage === "ffn";
      const isForDown = isFfnInputQuant && seenFfnUpInPhase;
      if (semKey === "ffn_down") seenFfnUpInPhase = false;
      const orderRank = isEndpoint
        ? c.stage === "head"
          ? 100
          : 98
        : resolveOrderRank(semKey, c.stage, c.operator, c.opPhase, c.proxyReason, isForDown);
      const isDenseUp = isDenseGroup && (semKey === "ffn_up" || (isFfnInputQuant && !isForDown));
      const family: StepOpFamily =
        isEndpoint && c.stage === "head" ? "out" : resolveFamily(semKey, orderRank, c.stage, isDenseUp);
      totals[family] += totalGroupMs;
    }
  }

  const frozen = Object.freeze(totals);
  stepFamilyTotalsCache.set(charges, { numLayers, totals: frozen });
  return frozen;
}

export function compileStepLayerClock(
  charges: readonly StepChargeInput[],
  numLayers: number,
  context: StepClockContext = {},
): CompiledStepClock {
  if (!Number.isSafeInteger(numLayers) || numLayers < 1) {
    throw new Error(`无效的模型层数 ${numLayers}`);
  }
  if (!charges.length) {
    throw new Error("单步算子账单为空，无法展开层时间轴");
  }
  const tpSize = context.tpSize ?? 1;
  const dpSize = context.dpSize ?? 1;
  const enableEp = context.enableEp ?? false;
  const spec = context.spec;

  const grouped = new Map<string, GroupedChargeBucket>();
  for (const charge of charges) {
    if (!Number.isFinite(charge.us) || charge.us < 0) {
      throw new Error("算子耗时必须是非负有限值");
    }
    if (charge.us === 0) continue;
    const rawLayers = charge.layers;
    const isEndpoint = !rawLayers || rawLayers.length === 0;
    const layerIndices = isEndpoint ? [numLayers - 1] : rawLayers;
    const key = isEndpoint ? "__endpoint__" : layerIndices.join(",");
    let bucket = grouped.get(key);
    if (!bucket) {
      bucket = { layerIndices, isEndpoint, charges: [] };
      grouped.set(key, bucket);
    }
    bucket.charges.push(charge);
  }

  interface PendingLayerOp {
    readonly isVocabHead: boolean;
    readonly family: StepOpFamily;
    readonly stage: Stage;
    readonly semanticOp: string;
    readonly operator: string;
    readonly basis: Basis;
    readonly proxyReason?: string;
    readonly durationMs: number;
    readonly rows: number;
    readonly dims: readonly number[];
    readonly weightBytes?: number;
    readonly payloadBytes?: number;
    readonly commDomain?: CommDomain;
    readonly participantRanks?: number;
    readonly commPrimitive?: CommPrimitive;
    readonly opPhase?: OpPhase;
    readonly flopsPerCall?: number;
    readonly hbmBytesPerCall?: number;
    readonly callCount: number;
    readonly sharedLayerCount: number;
    readonly orderRank: number;
    readonly emitOrder: number;
    nthInFamily: number;
    totalInFamily: number;
  }

  const perLayerPending: PendingLayerOp[][] = Array.from({ length: numLayers }, () => []);
  const globalFamilyTotals = emptyFamilyTotals();
  let hasVocabHead = false;
  let vocabHeadMs = 0;
  let emitCounter = 0;

  for (const bucket of grouped.values()) {
    const { layerIndices, isEndpoint } = bucket;
    const shareDivisor = layerIndices.length;
    const isDenseGroup =
      bucket.charges.some((c) => (c.semanticOp ?? c.operator) === "ffn_up") &&
      !bucket.charges.some((c) => (c.semanticOp ?? c.operator) === "router_linear");
    const byFamilyTag = new Map<string, PendingLayerOp[]>();
    const groupOps: PendingLayerOp[] = [];
    let seenFfnUpInPhase = false;

    for (const c of bucket.charges) {
      const totalGroupMs = c.us / 1000;
      if (!(totalGroupMs > 0)) continue;
      const semKey = c.semanticOp ?? c.operator;
      if (semKey === "ffn_up") seenFfnUpInPhase = true;
      const isFfnInputQuant = semKey === "input_quant" && c.stage === "ffn";
      const isForDown = isFfnInputQuant && seenFfnUpInPhase;
      if (semKey === "ffn_down") seenFfnUpInPhase = false;
      const orderRank = isEndpoint
        ? c.stage === "head"
          ? 100
          : 98
        : resolveOrderRank(semKey, c.stage, c.operator, c.opPhase, c.proxyReason, isForDown);
      const isDenseUp = isDenseGroup && (semKey === "ffn_up" || (isFfnInputQuant && !isForDown));
      const family: StepOpFamily =
        isEndpoint && c.stage === "head" ? "out" : resolveFamily(semKey, orderRank, c.stage, isDenseUp);
      if (isEndpoint && c.stage === "head") {
        hasVocabHead = true;
        vocabHeadMs += totalGroupMs;
      }
      globalFamilyTotals[family] += totalGroupMs;
      const familyTag = `${family}/${semKey}`;
      const familyMembers = byFamilyTag.get(familyTag) ?? [];
      const rawCount = c.count ?? shareDivisor;
      const op: PendingLayerOp = {
        isVocabHead: isEndpoint,
        family,
        stage: c.stage,
        semanticOp: semKey,
        operator: c.operator,
        basis: c.basis,
        ...(c.proxyReason !== undefined ? { proxyReason: c.proxyReason } : {}),
        durationMs: totalGroupMs / shareDivisor,
        rows: c.rows ?? 0,
        dims: c.dims ? Object.freeze([...c.dims]) : Object.freeze([]),
        ...(c.weightBytes !== undefined ? { weightBytes: c.weightBytes } : {}),
        ...(c.payloadBytes !== undefined ? { payloadBytes: c.payloadBytes } : {}),
        ...(c.commDomain !== undefined ? { commDomain: c.commDomain } : {}),
        ...(c.participantRanks !== undefined ? { participantRanks: c.participantRanks } : {}),
        ...(c.commPrimitive !== undefined ? { commPrimitive: c.commPrimitive } : {}),
        ...(c.opPhase !== undefined ? { opPhase: c.opPhase } : {}),
        ...(c.flopsPerCall !== undefined ? { flopsPerCall: c.flopsPerCall } : {}),
        ...(c.hbmBytesPerCall !== undefined ? { hbmBytesPerCall: c.hbmBytesPerCall } : {}),
        callCount: rawCount / shareDivisor,
        sharedLayerCount: shareDivisor,
        orderRank,
        emitOrder: emitCounter++,
        nthInFamily: familyMembers.length + 1,
        totalInFamily: 1,
      };
      familyMembers.push(op);
      byFamilyTag.set(familyTag, familyMembers);
      groupOps.push(op);
    }

    for (const members of byFamilyTag.values()) {
      for (const member of members) member.totalInFamily = members.length;
    }
    for (const idx of layerIndices) {
      if (!Number.isSafeInteger(idx) || idx < 0 || idx >= numLayers) {
        throw new Error(`计时账内的层号 ${idx} 超出模型范围 0..${numLayers - 1}`);
      }
      for (const op of groupOps) {
        perLayerPending[idx]!.push({ ...op });
      }
    }
  }

  // First compute totalMs so share percentages are exact in a single final pass.
  let rawTotalMs = 0;
  for (const bucket of perLayerPending) {
    bucket.sort((a, b) => a.orderRank - b.orderRank || a.emitOrder - b.emitOrder);
    for (const item of bucket) rawTotalMs += item.durationMs;
  }
  const stepDurationMs = context.stepDurationMs ?? rawTotalMs;
  const conservationErrorMs = Math.abs(rawTotalMs - stepDurationMs);
  if (context.stepDurationMs !== undefined && conservationErrorMs >= 1e-6 * Math.max(1, stepDurationMs)) {
    throw new Error(
      `逐层算子分解耗时 (${rawTotalMs.toFixed(6)} ms) 与单步计时 (${stepDurationMs.toFixed(6)} ms) 不守恒`,
    );
  }

  const allOperations: CompiledStepOperation[] = [];
  const layerSlices: CompiledLayerSlice[] = [];
  let cursorMs = 0;

  for (let layerIndex = 0; layerIndex < numLayers; layerIndex++) {
    const layerSpec = spec?.layers[layerIndex];
    const att = layerSpec?.attention;
    const mlp = layerSpec?.mlp;
    const moe: LayerMoeSummary | undefined =
      mlp?.kind === "moe"
        ? Object.freeze({
            numExperts: mlp.numExperts,
            topK: mlp.topK,
            numSharedExperts: mlp.numSharedExperts,
            moeIntermediate: mlp.moeIntermediate,
          })
        : undefined;
    const pending = perLayerPending[layerIndex]!;
    const layerStartMs = cursorMs;
    const layerDurationMs = pending.reduce((sum, x) => sum + x.durationMs, 0);
    const firstOpIndex = allOperations.length;
    const layerFamilyTotals = emptyFamilyTotals();
    const compiledLayerOps: CompiledStepOperation[] = [];

    for (const item of pending) {
      const startOffsetMs = cursorMs;
      cursorMs += item.durationMs;
      layerFamilyTotals[item.family] += item.durationMs;
      const commMeta: StepOpCommunicationMeta | undefined =
        item.payloadBytes !== undefined &&
        item.commDomain !== undefined &&
        item.participantRanks !== undefined &&
        item.commPrimitive !== undefined
          ? Object.freeze({
              payloadBytes: item.payloadBytes,
              domain: item.commDomain,
              participantRanks: item.participantRanks,
              primitive: item.commPrimitive,
              ...(item.opPhase !== undefined ? { phase: item.opPhase } : {}),
            })
          : undefined;
      const compiledOp: CompiledStepOperation = Object.freeze({
        opIndex: allOperations.length,
        layerIndex,
        isVocabHead: item.isVocabHead,
        family: item.family,
        stage: item.stage,
        semanticOp: item.semanticOp,
        operator: item.operator,
        title: formatStepOperatorTitle(item.semanticOp, item.operator),
        basis: item.basis,
        ...(item.proxyReason !== undefined ? { proxyReason: item.proxyReason } : {}),
        startOffsetMs,
        endOffsetMs: cursorMs,
        durationMs: item.durationMs,
        shareOfLayerPct: layerDurationMs > 0 ? (100 * item.durationMs) / layerDurationMs : 0,
        shareOfStepPct: rawTotalMs > 0 ? (100 * item.durationMs) / rawTotalMs : 0,
        rows: item.rows,
        dims: item.dims,
        ...(item.weightBytes !== undefined ? { weightBytes: item.weightBytes } : {}),
        ...(item.payloadBytes !== undefined ? { payloadBytes: item.payloadBytes } : {}),
        ...(item.commDomain !== undefined ? { commDomain: item.commDomain } : {}),
        ...(item.participantRanks !== undefined ? { participantRanks: item.participantRanks } : {}),
        ...(item.commPrimitive !== undefined ? { commPrimitive: item.commPrimitive } : {}),
        ...(item.opPhase !== undefined ? { opPhase: item.opPhase } : {}),
        ...(item.flopsPerCall !== undefined ? { flopsPerCall: item.flopsPerCall } : {}),
        ...(item.hbmBytesPerCall !== undefined ? { hbmBytesPerCall: item.hbmBytesPerCall } : {}),
        ...(commMeta !== undefined ? { communication: commMeta } : {}),
        callCount: item.callCount,
        sharedLayerCount: item.sharedLayerCount,
        orderRank: item.orderRank,
        nthInFamily: item.nthInFamily,
        totalInFamily: item.totalInFamily,
        ...(att?.reusedIndexFrom !== undefined ? { reusedIndexFrom: att.reusedIndexFrom } : {}),
        ...(att?.sparseTopK !== undefined ? { sparseTopK: att.sparseTopK } : {}),
        ...(moe ? { moe } : {}),
        parallelism: resolveOpParallelism(
          item.semanticOp,
          item.stage,
          tpSize,
          dpSize,
          enableEp,
          item.commDomain,
          item.participantRanks,
        ),
      });
      compiledLayerOps.push(compiledOp);
      allOperations.push(compiledOp);
    }

    layerSlices.push(
      Object.freeze({
        layerIndex,
        archKind: resolveLayerArchKind(layerSpec),
        attentionKind: att?.kind ?? "gqa",
        mlpKind: mlp?.kind ?? "dense",
        ...(att?.reusedIndexFrom !== undefined ? { reusedIndexFrom: att.reusedIndexFrom } : {}),
        ...(att?.sparseTopK !== undefined ? { sparseTopK: att.sparseTopK } : {}),
        ...(att?.numHeads !== undefined ? { numHeads: att.numHeads } : {}),
        ...(att?.numKvHeads !== undefined ? { numKvHeads: att.numKvHeads } : {}),
        ...(att?.kvLoraRank !== undefined ? { kvLoraRank: att.kvLoraRank } : {}),
        ...(moe ? { moe } : {}),
        startOffsetMs: layerStartMs,
        endOffsetMs: cursorMs,
        durationMs: cursorMs - layerStartMs,
        shareOfStepPct: rawTotalMs > 0 ? (100 * (cursorMs - layerStartMs)) / rawTotalMs : 0,
        firstOpIndex,
        endOpIndex: allOperations.length,
        familyTotalsMs: Object.freeze(layerFamilyTotals),
        operations: Object.freeze(compiledLayerOps),
      }),
    );
  }

  return Object.freeze({
    numLayers,
    totalMs: cursorMs,
    stepDurationMs,
    conservationErrorMs: Math.abs(cursorMs - stepDurationMs),
    familyTotalsMs: Object.freeze(globalFamilyTotals),
    hasVocabHead,
    vocabHeadMs,
    layers: Object.freeze(layerSlices),
    operations: Object.freeze(allOperations),
  });
}

export function locateStepOperationAt(
  compiled: CompiledStepClock,
  offsetMs: number,
  frameDurationMs = compiled.stepDurationMs,
): LocatedStepOperation {
  if (!compiled.operations.length) {
    throw new Error("CompiledStepClock 不包含任何可执行算子");
  }
  const safeOffset = Number.isFinite(offsetMs) ? Math.max(0, offsetMs) : 0;
  const waitingPeerSync = safeOffset >= compiled.totalMs && frameDurationMs - safeOffset > 1e-7;
  const clampedOffsetMs = Math.min(compiled.totalMs, safeOffset);

  const ops = compiled.operations;
  let lo = 0;
  let hi = ops.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ops[mid]!.endOffsetMs > clampedOffsetMs) hi = mid;
    else lo = mid + 1;
  }
  const operation = ops[lo]!;
  const layer = compiled.layers[operation.layerIndex]!;
  const opProgress =
    operation.durationMs > 0
      ? Math.max(0, Math.min(1, (clampedOffsetMs - operation.startOffsetMs) / operation.durationMs))
      : 1;
  const layerProgress =
    layer.durationMs > 0
      ? Math.max(0, Math.min(1, (clampedOffsetMs - layer.startOffsetMs) / layer.durationMs))
      : 1;
  const stepProgress =
    compiled.totalMs > 0 ? Math.max(0, Math.min(1, clampedOffsetMs / compiled.totalMs)) : 1;

  return Object.freeze({
    offsetMs: safeOffset,
    clampedOffsetMs,
    layer,
    operation,
    opProgress,
    layerProgress,
    stepProgress,
    waitingPeerSync,
  });
}
