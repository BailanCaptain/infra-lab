import type { AscendFamily } from "../rules/types";
import { analyzeParams } from "./analyze";
import { decodeKvReadPerSeq } from "./deploy/decodeKvTraffic";
import { draftParameters, getCatalogDraftLabel, getCatalogDraftLayerCount } from "./draftWeights";
import { executionCounts, layerVisitCount } from "./executionSchedule";
import { linearShards } from "./hybridCache";
import { globalKvLayout, logicalPayload } from "./pdPayload";
import { type KvCacheDtype, kvDtypeBytes } from "./precisions";
import { getPerRankKvHeadLayout } from "./rankProjections";
import type { MlpSpec, ModelSpec } from "./types";

export { expectedExpertCoverage } from "./executionSchedule";

export interface FingerprintOptions {
  family?: AscendFamily;
  kvCacheDtype?: KvCacheDtype;
  tp?: number;
  dp?: number;
  pcp?: number;
  ep?: boolean;
  eplb?: boolean;
  redundantExperts?: number;
  sharedExpertDp?: boolean;
}

/** Inspect the entire stack. Hybrid checkpoints often begin with a linear or local-only layer. */
export function classifyAttentionRecipe(spec: ModelSpec) {
  const attention = spec.layers.map((l) => l.attention);
  if (attention.some((a) => a.isKvSource !== undefined)) return "CED";
  if (attention.some((a) => a.v4)) return "SWA + CSA/HCA";
  if (attention.some((a) => a.msa)) return "GQA + MSA";
  const linear = attention.find((a) => a.kind === "linear_kda");
  const dsa = attention.some((a) => a.kind === "dsa");
  const full = attention.find((a) => a.kind !== "linear_kda");
  if (linear) {
    const recurrent = linear.linearVariant === "gdn" ? "GDN" : "KDA";
    if (!full) return recurrent;
    const other = attention.some((a) => a.qsa) ? "QSA" : dsa ? "DSA" : full.kind.toUpperCase();
    return `${recurrent} + ${other}`;
  }
  if (attention.some((a) => a.reusedIndexFrom !== undefined)) return "DSA + IndexCache";
  if (dsa && attention.some((a) => a.slidingWindow)) return "SWA + 全局 DSA";
  return full?.qsa ? "QSA" : (full?.kind.toUpperCase() ?? "—");
}

export function deriveLayerRecipe(spec: ModelSpec) {
  const indexSources: number[] = [];
  const indexReuses: number[] = [];
  const kvSources: number[] = [];
  let linearLayers = 0;
  let windowLayers = 0;
  let moeLayers = 0;
  for (const { index, attention: a, mlp } of spec.layers) {
    if (mlp.kind === "moe") moeLayers++;
    if (a.kind === "linear_kda") linearLayers++;
    if (a.slidingWindow) windowLayers++;
    if (a.isKvSource) kvSources.push(index);
    const owner = a.reusedIndexFrom ?? a.v41?.indexLayer;
    if (owner !== undefined && owner !== index) indexReuses.push(index);
    else if (a.msa || a.qsa || (a.kind === "dsa" && !a.v41 && (!a.v4 || a.v4.ratio === 4)) || owner === index)
      indexSources.push(index);
  }
  return {
    ...executionCounts(spec),
    denseLayers: spec.layers.length - moeLayers,
    moeLayers,
    linearLayers,
    windowLayers,
    indexSources,
    indexReuses,
    kvSources,
    visits: spec.layers.map((l) => layerVisitCount(spec, l.index)),
  };
}

/** Logical parameter counts. Input vocab and shared output weights count once.
 * Host bytes describe one copy in the declared table dtype before node placement. */
export function deriveWeightFingerprint(spec: ModelSpec) {
  const { total, active, perLayer, items } = analyzeParams(spec);
  const count = (id: string) => items.find((p) => p.id === id)?.count ?? 0;
  const tables = count("engram_tables");
  const backbone = total - tables;
  const routed = count("layers.experts_active") + count("layers.experts_idle");
  const activeVisits = perLayer.reduce(
    (sum, layer) => sum + (layerVisitCount(spec, layer.index) - 1) * layer.active,
    active,
  );
  return {
    total,
    backbone,
    active,
    activeVisits,
    routed,
    tables,
    activeFraction: active / backbone,
    routedFraction: routed / backbone,
    shared: count("layers.shared"),
    hostBytes: spec.engram?.enabled && spec.engram.cpuOffload !== false ? tables * spec.engram.dtypeBytes : 0,
  };
}

export function deriveExpertOccupancy(spec: ModelSpec) {
  const experts = spec.layers.map((l) => l.mlp).find((m) => m.kind === "moe");
  return experts ? { ...experts, selectionFraction: experts.topK / experts.numExperts } : null;
}

/** One unsharded logical copy. bytesAt permits mathematical extrapolation, while
 * named samples outside the model's context limit are deliberately absent.
 * Decode reads use the same ABI, without allocator or scheduler padding. */
export function deriveCacheFingerprint(spec: ModelSpec, options: FingerprintOptions = {}) {
  const { family = "A3", kvCacheDtype = "auto" } = options;
  const hasMla = spec.layers.some(({ attention: a }) => a.kind === "mla" || a.kvLoraRank !== undefined);
  const kvElemBytes = kvDtypeBytes(kvCacheDtype, hasMla);
  const layout = globalKvLayout({ spec, card: { family }, inputSummary: { kvCacheDtype } }, kvElemBytes);
  const maxTokens = spec.derivedMaxPosition ?? spec.maxPosition;
  const bytesAt = (tokens: number) => logicalPayload(layout, tokens);
  const sample = (tokens: number) => (tokens <= maxTokens ? bytesAt(tokens) : null);
  const slope = layout.kvBytesPerTokenGlobal;
  return {
    slope,
    slopePerLayer: slope / spec.layers.length,
    fixed: layout.fixedLinearStateBytesGlobal + layout.fixedAuxiliaryBytes,
    windowCap: layout.windows.reduce((sum, w) => sum + w.size * w.bytesPerToken, 0),
    windows: layout.windows,
    maxTokens,
    bytes32k: sample(32768),
    bytes128k: sample(131072),
    bytesAt,
    decodeAt: (tokens: number) =>
      decodeKvReadPerSeq({
        spec,
        tpSize: 1,
        dcpSize: 1,
        hardwareFamily: family,
        kvCacheDtype,
        kvElemBytes,
        decodeContextLen: tokens,
      }),
  };
}

function expertPlacementStatus(
  m: Extract<MlpSpec, { kind: "moe" }> | undefined,
  options: FingerprintOptions,
) {
  const { tp = 1, dp = 1, pcp = 1, ep, eplb, redundantExperts = 0 } = options;
  const epSize = m && ep ? tp * dp * pcp : 1;
  const slots = (m?.numExperts ?? 0) + redundantExperts;
  const expertsPerRank = Math.ceil(slots / epSize);
  const sharedExpertDp = Boolean(m?.numSharedExperts && ep && tp > 1 && options.sharedExpertDp);
  let epStatus: "off" | "ok" | "warning" | "error" = "off";
  if (m && ep) {
    if (epSize > m.numExperts || (redundantExperts > 0 && (!eplb || slots % epSize))) epStatus = "error";
    else epStatus = slots % epSize ? "warning" : "ok";
  } else if (m && redundantExperts > 0) epStatus = "error";
  return { epSize, epStatus, expertsPerRank, sharedExpertDp };
}

/** Static shape checks only. Engine support, memory fit and selected quantization
 * remain the responsibility of the deployment evaluator. */
export function deriveParallelBreakpoints(spec: ModelSpec, options: FingerprintOptions = {}) {
  const { dp = 1, pcp = 1 } = options;
  const full = spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention;
  const kvHeads = full ? getPerRankKvHeadLayout(full, 1).localKvHeads : 0;
  const moe = spec.layers.map((l) => l.mlp).find((m) => m.kind === "moe");
  function restriction(tp: number) {
    const shards = linearShards(spec, "v0.34.0", tp, pcp);
    for (const { attention: a, mlp } of spec.layers) {
      const groups = (a.v41 ?? a.v4)?.groups;
      if (groups && groups % tp) return `${groups} 个输出组无法按 TP${tp} 均分`;
      if (a.numHeads % tp) return `${a.numHeads} 个 Q 头无法按 TP${tp} 均分`;
      if (a.kind === "linear_kda") {
        if ((a.linearNumKeyHeads ?? a.numHeads) % shards || (a.linearNumValueHeads ?? a.numHeads) % shards)
          return `线性注意力头无法均分到 ${shards} 个分片`;
      } else {
        const heads = getPerRankKvHeadLayout(a, 1).localKvHeads;
        if (heads % tp && tp % heads) return `${heads} 个 KV 头无法按 TP${tp} 均分或整数复制`;
      }
      if (mlp.kind === "dense" && mlp.intermediate % tp)
        return `Dense 中间维 ${mlp.intermediate} 无法按 TP${tp} 均分`;
      if (mlp.kind === "moe" && !options.ep && mlp.moeIntermediate % (tp * dp * pcp))
        return `关闭 EP 时专家中间维 ${mlp.moeIntermediate} 无法按 TP × DP × PCP 均分`;
    }
    return "";
  }
  const tp = Array.from({ length: 16 }, (_, i) => {
    const degree = i + 1;
    const reason = restriction(degree);
    const replicas = reason || !kvHeads ? null : Math.max(1, degree / kvHeads);
    return { tp: degree, valid: !reason, replicas, reason };
  });
  return { kvHeads, tp, ...expertPlacementStatus(moe, options) };
}

export function deriveDraftDelta(spec: ModelSpec) {
  const kind = getCatalogDraftLabel(spec);
  return kind
    ? {
        kind,
        layers: getCatalogDraftLayerCount(spec),
        parameters: draftParameters(spec),
        maxDraftTokens: spec.bundledDspark?.maxDraftTokens ?? null,
      }
    : null;
}

export function deriveInferenceFingerprint(spec: ModelSpec, options: FingerprintOptions = {}) {
  return {
    recipe: classifyAttentionRecipe(spec),
    layers: deriveLayerRecipe(spec),
    weights: deriveWeightFingerprint(spec),
    experts: deriveExpertOccupancy(spec),
    cache: deriveCacheFingerprint(spec, options),
    parallel: deriveParallelBreakpoints(spec, options),
    draft: deriveDraftDelta(spec),
  };
}

export type InferenceFingerprint = ReturnType<typeof deriveInferenceFingerprint>;
