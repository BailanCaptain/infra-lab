import type { PoolRole, RoleDeployment } from "../pareto/a3/workbenchContracts";
import type { WorkbenchDeploymentReport } from "../pareto/a3/workbenchTrace";
import { computeEffectiveInputKey } from "../pareto/a3/workbenchV2Deployment";
import type {
  BackboneSegmentV25,
  CapabilityTierV25,
  CommBracketV25,
  DeploymentCapabilityV25,
  DeploymentIssueV25,
  DeploymentProjectionV25,
  DeploymentRankMemberV25,
  DeploymentShardTemplateV25,
  HbmBudgetSegmentV25,
  HbmBudgetV25,
  KvAdmissionV25,
  TensorProjectionShardKindV25,
  TensorProjectionSliceV25,
} from "../pareto/a3/workbenchV25Contracts";
import { analyzeParams, layerParams } from "./analyze";
import {
  type DeployPlanReport,
  GIB,
  type PpStageCapacitySlice,
  type WeightPrecision,
} from "./deployCalculator";
import { buildDeploymentPrescriptionsV25 } from "./deploymentPrescriptions";
import { draftParameters } from "./draftWeights";
import { blocksAtLength } from "./kvAdmission";
import { layerTensors } from "./layerTensors";
import { computePpLayerRange, expertPlacement, rankLocation } from "./placement";
import { rankMemoryBudget } from "./rankMemory";
import { getPerRankKvHeadLayout, rankProjections } from "./rankProjections";
import {
  attnQDim,
  type LayerSpec,
  type ModelSpec,
  type QuantModuleRole,
  type QuantPrecisionMap,
} from "./types";

export interface ProjectDeploymentOptions {
  readonly revision?: number;
  readonly configKey?: string;
  readonly selectedLayerIndex?: number;
  readonly selectedMemberId?: string;
  readonly selectedPool?: PoolRole;
  readonly observedPeakBlocks?: number | null;
  readonly poolObservedPeakBlocks?: Readonly<Partial<Record<PoolRole, number | null>>>;
  readonly includePrescriptions?: boolean;
  /** Optional Side A baseline report used to anchor prescriptions idempotently (P1-10). */
  readonly baselineReport?: WorkbenchDeploymentReport | null;
}

const FLOAT_PRECISIONS = new Set<string>(["FLOAT", "BF16", "FP16", "FP32", "bf16", "fp16"]);

function isQuantizedTargetPrecision(prec: WeightPrecision): boolean {
  return prec !== "bf16" && prec !== "fp16";
}

function bytesPerParamForToken(token: string, fallbackPrec: WeightPrecision): number {
  const upper = token.toUpperCase();
  if (upper === "FP32") return 4;
  if (upper === "FLOAT" || upper === "BF16" || upper === "FP16") return 2;
  if (upper.startsWith("W4")) return 0.5;
  if (upper.startsWith("W8") || upper.startsWith("FP8") || upper === "MXFP8" || upper === "INT8") return 1;
  return fallbackPrec === "bf16" || fallbackPrec === "fp16" ? 2 : fallbackPrec === "w4a8" ? 0.5 : 1;
}

function formatExpertId(id: number, totalExperts: number): string {
  const width = totalExperts >= 100 ? 3 : 2;
  return String(id).padStart(width, "0");
}

export function formatExpertRangeTag(
  range: readonly [number, number] | null,
  totalExperts: number,
): string | null {
  if (!range || range[1] <= range[0]) return null;
  return `E${formatExpertId(range[0], totalExperts)}–${formatExpertId(range[1] - 1, totalExperts)}`;
}

function resolveModulePrecision(
  quantMap: QuantPrecisionMap | undefined,
  layerIndex: number,
  roles: readonly QuantModuleRole[],
  defaultPrecision: WeightPrecision,
): { readonly precision: string; readonly isFallbackFloat: boolean } {
  const layerEntry = quantMap?.layers[layerIndex];
  for (const role of roles) {
    const token = layerEntry?.modules[role];
    if (token) {
      return {
        precision: token,
        isFallbackFloat: isQuantizedTargetPrecision(defaultPrecision) && FLOAT_PRECISIONS.has(token),
      };
    }
  }
  const fallbackLabel = defaultPrecision.toUpperCase();
  return { precision: fallbackLabel, isFallbackFloat: false };
}

function describeAttentionGroup(layers: readonly LayerSpec[]): string {
  const kinds = new Set<string>();
  for (const layer of layers) {
    const a = layer.attention;
    if (a.kind === "dsa" && a.kvLoraRank !== undefined) kinds.add("DSA+MLA");
    else if (a.kind === "linear_kda") kinds.add(a.linearVariant === "gdn" ? "GDN" : "KDA");
    else kinds.add(a.kind.toUpperCase());
  }
  return Array.from(kinds).join("+");
}

function buildBackboneSegments(spec: ModelSpec, plan: DeployPlanReport): readonly BackboneSegmentV25[] {
  const segments: BackboneSegmentV25[] = [];
  const analyzed = analyzeParams(spec);
  const embedParams = spec.vocab * spec.hidden;

  segments.push(
    Object.freeze({
      id: "embedding",
      kind: "embedding",
      label: "Embedding",
      layerRange: null,
      layerCount: 1,
      attentionKind: null,
      numAttentionHeads: null,
      routedExperts: null,
      activeExpertsPerToken: null,
      sharedExperts: null,
      indexerLayers: Object.freeze([]),
      tiedWithSegmentId: spec.tieWordEmbeddings ? "lm-head" : null,
      status: "active",
      paramCount: embedParams,
    }),
  );

  // §3.1: Collapse consecutive layers with identical MLP structural class; track attention & indexer separately.
  let runStart = 0;
  while (runStart < spec.layers.length) {
    const first = spec.layers[runStart]!;
    const runKey = (l: LayerSpec) =>
      l.mlp.kind === "moe"
        ? `moe:${l.mlp.numExperts}:${l.mlp.topK}:${l.mlp.numSharedExperts}`
        : `dense:${l.mlp.intermediate}`;
    const key0 = runKey(first);
    let runEnd = runStart;
    while (runEnd + 1 < spec.layers.length && runKey(spec.layers[runEnd + 1]!) === key0) {
      runEnd++;
    }

    const sliceLayers = spec.layers.slice(runStart, runEnd + 1);
    const attnLabel = describeAttentionGroup(sliceLayers);
    const indexerLayers: number[] = [];
    let paramSum = 0;
    for (let i = runStart; i <= runEnd; i++) {
      const layer = spec.layers[i]!;
      if (layer.attention.kind === "dsa" && layer.attention.reusedIndexFrom === undefined) {
        indexerLayers.push(layer.index);
      }
      const perLayer = analyzed.perLayer[i];
      paramSum += perLayer
        ? perLayer.total
        : layerParams(layer, spec.hidden).reduce((s, p) => s + p.count, 0);
    }

    const rangeLabel = runStart === runEnd ? `L${runStart}` : `L${runStart}–${runEnd}`;
    const isMoe = first.mlp.kind === "moe";
    const segLabel = isMoe
      ? `${rangeLabel} ${attnLabel === "DSA+MLA" ? "DSA + MoE" : "MoE"}`
      : `${rangeLabel} Dense`;

    segments.push(
      Object.freeze({
        id: `${isMoe ? "moe" : "dense"}-${runStart}-${runEnd}`,
        kind: isMoe ? "moe" : "dense",
        label: segLabel,
        layerRange: Object.freeze([runStart, runEnd] as const),
        layerCount: runEnd - runStart + 1,
        attentionKind: attnLabel,
        numAttentionHeads: first.attention.numHeads,
        routedExperts: first.mlp.kind === "moe" ? first.mlp.numExperts : null,
        activeExpertsPerToken: first.mlp.kind === "moe" ? first.mlp.topK : null,
        sharedExperts: first.mlp.kind === "moe" ? first.mlp.numSharedExperts : null,
        indexerLayers: Object.freeze(indexerLayers),
        tiedWithSegmentId: null,
        status: "active",
        paramCount: paramSum,
      }),
    );

    runStart = runEnd + 1;
  }

  segments.push(
    Object.freeze({
      id: "lm-head",
      kind: "lm-head",
      label: "LM Head",
      layerRange: null,
      layerCount: 1,
      attentionKind: null,
      numAttentionHeads: null,
      routedExperts: null,
      activeExpertsPerToken: null,
      sharedExperts: null,
      indexerLayers: Object.freeze([]),
      tiedWithSegmentId: spec.tieWordEmbeddings ? "embedding" : null,
      status: "active",
      paramCount: spec.tieWordEmbeddings ? 0 : embedParams,
    }),
  );

  // Independent dashed draft branch (MTP / bundled DSpark)
  const draftLayerCount = spec.bundledDspark?.numLayers ?? spec.numMtpLayers;
  if (draftLayerCount > 0) {
    const draftActive = Boolean(plan.weightAnatomy.specDraftDetail && plan.inputSummary.numSpecTokens > 0);
    const labelPrefix = spec.bundledDspark ? "DSpark" : "MTP";
    segments.push(
      Object.freeze({
        id: "mtp",
        kind: "mtp",
        label: `${labelPrefix} ×${draftLayerCount}`,
        layerRange: null,
        layerCount: draftLayerCount,
        attentionKind: spec.bundledDspark ? spec.bundledDspark.attention.kind.toUpperCase() : null,
        numAttentionHeads: spec.bundledDspark?.attention.numHeads ?? null,
        routedExperts: spec.bundledDspark?.mlp.kind === "moe" ? spec.bundledDspark.mlp.numExperts : null,
        activeExpertsPerToken: spec.bundledDspark?.mlp.kind === "moe" ? spec.bundledDspark.mlp.topK : null,
        sharedExperts:
          spec.bundledDspark?.mlp.kind === "moe" ? spec.bundledDspark.mlp.numSharedExperts : null,
        indexerLayers: Object.freeze([]),
        tiedWithSegmentId: "lm-head",
        status: draftActive ? "active" : "structural-only",
        paramCount: draftParameters(spec),
      }),
    );
  }

  return Object.freeze(segments);
}

function buildLayerProjections(params: {
  readonly plan: DeployPlanReport;
  readonly layer: LayerSpec;
  readonly tpCoord: number;
  readonly expertRange: readonly [number, number] | null;
  readonly expertMappingStatus: "known" | "unknown";
  readonly expertUnknownReason: string | null;
}): readonly TensorProjectionSliceV25[] {
  const { plan, layer, tpCoord, expertRange, expertMappingStatus, expertUnknownReason } = params;
  const s = plan.inputSummary;
  const H = plan.spec.hidden;
  const tp = Math.max(1, s.tpSize);
  const a = layer.attention;
  const m = layer.mlp;
  const quantMap = plan.quantPrecisionMap;
  const defaultPrec = s.weightPrecision;
  const tpFrac: readonly [number, number] = Object.freeze([tpCoord / tp, (tpCoord + 1) / tp] as const);

  // Pull exact local projections from modelspec single-source-of-truth helpers
  const rp = rankProjections(layer, H, tp, tp);
  const kvLayout = getPerRankKvHeadLayout(a, tp);
  const extraTensors = layerTensors(layer, H, tp);
  const slices: TensorProjectionSliceV25[] = [];

  const pushSlice = (
    role: string,
    label: string,
    columnGroup: TensorProjectionSliceV25["columnGroup"],
    shardKind: TensorProjectionShardKindV25,
    globalShape: readonly number[] | null,
    localShape: readonly number[] | null,
    roleAliases: readonly QuantModuleRole[],
    sliceFraction: readonly [number, number] | null,
    localParams: number | null,
    unknownReason: string | null = null,
  ) => {
    const resolved = resolveModulePrecision(quantMap, layer.index, roleAliases, defaultPrec);
    const localBytes =
      localParams !== null
        ? Math.round(localParams * bytesPerParamForToken(resolved.precision, defaultPrec))
        : null;
    slices.push(
      Object.freeze({
        role,
        label,
        columnGroup,
        shardKind,
        globalShape: globalShape ? Object.freeze([...globalShape]) : null,
        localShape: localShape ? Object.freeze([...localShape]) : null,
        precision: resolved.precision,
        isFallbackFloat: resolved.isFallbackFloat,
        sliceFraction,
        localBytes,
        unknownReason,
      }),
    );
  };

  // 1. Attention column (role-driven axis classification; never inferred from local param counts)
  if (a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined)) {
    const kvLora = a.kvLoraRank ?? 512;
    const qkRope = a.qkRopeHeadDim ?? 64;
    const qkNope = a.qkNopeHeadDim ?? 128;
    const vDim = a.vHeadDim ?? 128;
    const qkHead = qkNope + qkRope;
    const localHeads = a.numHeads / tp;

    const findProjParams = (alias: QuantModuleRole, fallback: number): number =>
      rp.attnProjs.find((p) => p.roles.includes(alias))?.params ?? fallback;

    if (a.qLoraRank && a.qLoraRank > 0) {
      pushSlice(
        "q_a_proj",
        "Q-A 压缩",
        "attention",
        "replicated",
        [H, a.qLoraRank],
        [H, a.qLoraRank],
        ["q_a_proj", "qkv_a_proj", "q_proj"],
        [0, 1],
        findProjParams("q_a_proj", H * a.qLoraRank),
      );
      pushSlice(
        "q_b_proj",
        `Q-B 展开 (${localHeads}/${a.numHeads} Heads)`,
        "attention",
        tp > 1 ? "column-sharded" : "replicated",
        [a.qLoraRank, a.numHeads * qkHead],
        [a.qLoraRank, localHeads * qkHead],
        ["q_b_proj", "q_proj"],
        tp > 1 ? tpFrac : [0, 1],
        findProjParams("q_b_proj", a.qLoraRank * localHeads * qkHead),
      );
    } else {
      pushSlice(
        "q_proj",
        `Q 投影 (${localHeads}/${a.numHeads} Heads)`,
        "attention",
        tp > 1 ? "column-sharded" : "replicated",
        [H, a.numHeads * qkHead],
        [H, localHeads * qkHead],
        ["q_proj", "qkv_proj"],
        tp > 1 ? tpFrac : [0, 1],
        findProjParams("q_proj", H * localHeads * qkHead),
      );
    }

    pushSlice(
      "kv_a_proj_with_mqa",
      `KV-A 潜向量 (c=${kvLora}+r=${qkRope})`,
      "attention",
      "replicated",
      [H, kvLora + qkRope],
      [H, kvLora + qkRope],
      ["kv_a_proj_with_mqa", "qkv_a_proj", "k_proj"],
      [0, 1],
      findProjParams("kv_a_proj_with_mqa", H * (kvLora + qkRope)),
    );
    pushSlice(
      "kv_b_proj",
      `KV-B 升维 (${localHeads}/${a.numHeads} Heads)`,
      "attention",
      tp > 1 ? "column-sharded" : "replicated",
      [kvLora, a.numHeads * (qkNope + vDim)],
      [kvLora, localHeads * (qkNope + vDim)],
      ["kv_b_proj", "k_proj"],
      tp > 1 ? tpFrac : [0, 1],
      findProjParams("kv_b_proj", kvLora * localHeads * (qkNope + vDim)),
    );
    pushSlice(
      "o_proj",
      `O 输出投影 (${localHeads}/${a.numHeads} Heads)`,
      "attention",
      tp > 1 ? "row-sharded" : "replicated",
      [a.numHeads * vDim, H],
      [localHeads * vDim, H],
      ["o_proj"],
      tp > 1 ? tpFrac : [0, 1],
      findProjParams("o_proj", localHeads * vDim * H),
    );

    if (a.kind === "dsa") {
      if (a.reusedIndexFrom === undefined) {
        const idxTensor = extraTensors.find((t) => t.id === "dsa_indexer");
        const idxHeads = a.indexNumHeads ?? 64;
        const idxDim = a.indexHeadDim ?? 128;
        pushSlice(
          "indexer",
          `DSA Indexer (${idxHeads}×${idxDim})`,
          "attention",
          "replicated",
          [a.qLoraRank ?? H, idxHeads * idxDim],
          [a.qLoraRank ?? H, idxHeads * idxDim],
          ["indexer"],
          [0, 1],
          idxTensor?.count ?? (a.qLoraRank ?? H) * idxHeads * idxDim,
        );
      } else {
        pushSlice(
          "indexer_reused",
          `DSA Indexer（复用 L${a.reusedIndexFrom}）`,
          "attention",
          "replicated",
          null,
          null,
          ["indexer"],
          [0, 1],
          0,
        );
      }
    }
  } else if (a.kind === "linear_kda") {
    const nK = a.linearNumKeyHeads ?? a.numHeads;
    const nV = a.linearNumValueHeads ?? a.numHeads;
    const dK = a.linearKeyHeadDim ?? a.headDim;
    const dV = a.linearValueHeadDim ?? a.headDim;
    const localKDim = Math.max(1, nK / tp) * dK;
    const localVDim = Math.max(1, nV / tp) * dV;
    pushSlice(
      "linear_qkv",
      `${a.linearVariant === "gdn" ? "GDN" : "KDA"} Q/K/V 投影`,
      "attention",
      tp > 1 ? "column-sharded" : "replicated",
      [H, 2 * nK * dK + nV * dV],
      [H, 2 * localKDim + localVDim],
      ["q_proj", "qkv_proj", "linear_qkvz_proj"],
      tp > 1 ? tpFrac : [0, 1],
      H * (2 * localKDim + localVDim),
    );
    pushSlice(
      "o_proj",
      "O 输出投影",
      "attention",
      tp > 1 ? "row-sharded" : "replicated",
      [nV * dV, H],
      [localVDim, H],
      ["o_proj"],
      tp > 1 ? tpFrac : [0, 1],
      localVDim * H,
    );
  } else {
    const qDim = attnQDim(a);
    const localQDim = qDim / tp;
    const kvReplicated = a.numKvHeads < tp;
    const kvGroupIdx = kvReplicated ? Math.floor((tpCoord * a.numKvHeads) / tp) : tpCoord;
    const kvFrac: readonly [number, number] = kvReplicated
      ? [kvGroupIdx / a.numKvHeads, (kvGroupIdx + 1) / a.numKvHeads]
      : tpFrac;

    pushSlice(
      "q_proj",
      `Q 投影 (${a.numHeads / tp}/${a.numHeads} Heads)`,
      "attention",
      tp > 1 ? "column-sharded" : "replicated",
      [H, qDim],
      [H, localQDim],
      ["q_proj", "qkv_proj"],
      tp > 1 ? tpFrac : [0, 1],
      H * localQDim,
    );
    pushSlice(
      "k_proj",
      `K 投影 (${kvLayout.localKvHeads}/${a.numKvHeads} KV Heads)`,
      "attention",
      tp > 1 && !kvReplicated ? "column-sharded" : "replicated",
      [H, a.numKvHeads * a.headDim],
      [H, kvLayout.localKvDim],
      ["k_proj", "qkv_proj"],
      tp > 1 ? kvFrac : [0, 1],
      H * kvLayout.localKvDim,
    );
    pushSlice(
      "v_proj",
      `V 投影 (${kvLayout.localKvHeads}/${a.numKvHeads} KV Heads)`,
      "attention",
      tp > 1 && !kvReplicated ? "column-sharded" : "replicated",
      [H, a.numKvHeads * a.headDim],
      [H, kvLayout.localKvDim],
      ["v_proj", "qkv_proj"],
      tp > 1 ? kvFrac : [0, 1],
      H * kvLayout.localKvDim,
    );
    pushSlice(
      "o_proj",
      `O 输出投影 (${a.numHeads / tp}/${a.numHeads} Heads)`,
      "attention",
      tp > 1 ? "row-sharded" : "replicated",
      [qDim, H],
      [localQDim, H],
      ["o_proj"],
      tp > 1 ? tpFrac : [0, 1],
      localQDim * H,
    );
  }

  // 2. MLP / MoE columns
  if (m.kind === "dense") {
    const localInter = m.intermediate / tp;
    pushSlice(
      "mlp.gate_proj",
      "Gate 投影",
      "ffn",
      tp > 1 ? "column-sharded" : "replicated",
      [H, m.intermediate],
      [H, localInter],
      ["mlp.gate_proj", "mlp.gate_up_proj"],
      tp > 1 ? tpFrac : [0, 1],
      H * localInter,
    );
    pushSlice(
      "mlp.up_proj",
      "Up 投影",
      "ffn",
      tp > 1 ? "column-sharded" : "replicated",
      [H, m.intermediate],
      [H, localInter],
      ["mlp.up_proj", "mlp.gate_up_proj"],
      tp > 1 ? tpFrac : [0, 1],
      H * localInter,
    );
    pushSlice(
      "mlp.down_proj",
      "Down 投影",
      "ffn",
      tp > 1 ? "row-sharded" : "replicated",
      [m.intermediate, H],
      [localInter, H],
      ["mlp.down_proj"],
      tp > 1 ? tpFrac : [0, 1],
      localInter * H,
    );
  } else {
    pushSlice(
      "mlp.router",
      `Router 门控 (Top-${m.topK}/${m.numExperts})`,
      "routed-experts",
      "replicated",
      [H, m.numExperts],
      [H, m.numExperts],
      ["mlp.router"],
      [0, 1],
      H * m.numExperts,
    );

    const epActive = s.enableEp && s.epWorldSize >= 2;
    if (epActive) {
      if (expertMappingStatus === "known" && expertRange) {
        const localCount = expertRange[1] - expertRange[0];
        const tag = formatExpertRangeTag(expertRange, m.numExperts) ?? "";
        const frac: readonly [number, number] = [
          expertRange[0] / m.numExperts,
          expertRange[1] / m.numExperts,
        ];
        pushSlice(
          "experts",
          `整专家横切 ${tag} (${localCount}/${m.numExperts})`,
          "routed-experts",
          "expert-sharded",
          [m.numExperts, H, 3 * m.moeIntermediate],
          [localCount, H, 3 * m.moeIntermediate],
          ["experts"],
          frac,
          localCount * 3 * H * m.moeIntermediate,
        );
      } else {
        pushSlice(
          "experts",
          "路由专家（需实测 expert_map）",
          "routed-experts",
          "unknown",
          [m.numExperts, H, 3 * m.moeIntermediate],
          null,
          ["experts"],
          null,
          null,
          expertUnknownReason ?? "启用了 EPLB 或冗余专家，静态映射未知",
        );
      }
    } else {
      const localMoeInter = m.moeIntermediate / tp;
      pushSlice(
        "experts.gate_up_proj",
        `路由专家 Gate/Up (全部 ${m.numExperts} 专家纵切 1/${tp})`,
        "routed-experts",
        tp > 1 ? "column-sharded" : "replicated",
        [m.numExperts, H, 2 * m.moeIntermediate],
        [m.numExperts, H, 2 * localMoeInter],
        ["experts"],
        tp > 1 ? tpFrac : [0, 1],
        m.numExperts * 2 * H * localMoeInter,
      );
      pushSlice(
        "experts.down_proj",
        `路由专家 Down (全部 ${m.numExperts} 专家行切 1/${tp})`,
        "routed-experts",
        tp > 1 ? "row-sharded" : "replicated",
        [m.numExperts, m.moeIntermediate, H],
        [m.numExperts, localMoeInter, H],
        ["experts"],
        tp > 1 ? tpFrac : [0, 1],
        m.numExperts * localMoeInter * H,
      );
    }

    if (m.numSharedExperts > 0) {
      const sharedTotalInter = m.numSharedExperts * m.sharedIntermediate;
      const sharedReplicated = Boolean(s.enableEp && s.enableSharedExpertDp);
      const localSharedInter = sharedReplicated ? sharedTotalInter : sharedTotalInter / tp;
      pushSlice(
        "shared_experts.gate_up_proj",
        sharedReplicated
          ? `共享专家 ×${m.numSharedExperts}（DP 复制）`
          : `共享专家 ×${m.numSharedExperts} Gate/Up (1/${tp})`,
        "shared-expert",
        sharedReplicated || tp <= 1 ? "replicated" : "column-sharded",
        [H, 2 * sharedTotalInter],
        [H, 2 * localSharedInter],
        ["shared_experts.gate_proj", "shared_experts.up_proj", "shared_experts"],
        sharedReplicated || tp <= 1 ? [0, 1] : tpFrac,
        2 * H * localSharedInter,
      );
      pushSlice(
        "shared_experts.down_proj",
        sharedReplicated ? `共享专家 Down（DP 复制）` : `共享专家 Down (1/${tp})`,
        "shared-expert",
        sharedReplicated || tp <= 1 ? "replicated" : "row-sharded",
        [sharedTotalInter, H],
        [localSharedInter, H],
        ["shared_experts.down_proj", "shared_experts"],
        sharedReplicated || tp <= 1 ? [0, 1] : tpFrac,
        localSharedInter * H,
      );
    }
  }

  return Object.freeze(slices);
}

function resolveStageForPool(
  plan: DeployPlanReport,
  ppStageIndex?: number,
): PpStageCapacitySlice | undefined {
  const slices = plan.fourQuestions.q2Capacity.ppStageSlices;
  if (!slices?.length) return undefined;
  if (ppStageIndex !== undefined) {
    const exact = slices.find((s) => s.stageIndex === ppStageIndex);
    if (exact) return exact;
  }
  return slices.find((s) => s.isBottleneck) ?? slices[0];
}

function poolLabelZh(pool: PoolRole): string {
  if (pool === "prefill") return "P 池（Prefill）";
  if (pool === "decode") return "D 池（Decode）";
  return "混部实例";
}

function buildHbmBudgetForPool(
  plan: DeployPlanReport,
  pool: PoolRole,
  stage?: PpStageCapacitySlice,
): HbmBudgetV25 {
  const effectiveStage = stage ?? resolveStageForPool(plan);
  const bytes = rankMemoryBudget(plan, effectiveStage);
  const H = plan.totalHbmBytes;
  const B = plan.requestedBytes;
  const W = bytes.weight;
  const R = bytes.runtime;
  const K = bytes.kv;
  const postKv = bytes.postKv;
  const over = bytes.over;
  const unbudgeted = Math.max(0, H - B);
  const q2 = plan.fourQuestions.q2Capacity;
  const anatomy = effectiveStage?.weightAnatomy ?? plan.weightAnatomy;
  const fixedState = effectiveStage?.fixedLinearStateBytes ?? q2.totalFixedLinearStateBytes ?? 0;

  const segments: HbmBudgetSegmentV25[] = [];
  const pushSeg = (kind: HbmBudgetSegmentV25["kind"], label: string, b: number) => {
    if (b <= 0) return;
    segments.push(Object.freeze({ kind, label, bytes: b, gib: b / GIB }));
  };

  pushSeg("weight", "常驻权重", W);
  pushSeg("runtime", "运行时与激活", R);
  if (over > 0) {
    pushSeg("overflow", "超预算溢出", over);
  } else {
    pushSeg("kv-pool", "KV 缓存池", K);
    const residual = Math.max(0, B - W - R - K);
    if (residual > 1024) {
      if (fixedState > 0 && Math.abs(residual - fixedState) <= 1024 * 64) {
        pushSeg("fixed-state", "固定递推状态", residual);
      } else {
        pushSeg("unsplit-budget", "预算内未拆分", residual);
      }
    }
  }
  pushSeg("unbudgeted-reserve", "预算外保留", unbudgeted);

  const stageNote =
    plan.inputSummary.ppSize > 1 && effectiveStage
      ? ` · PP${effectiveStage.stageIndex} (L${effectiveStage.layerStart}–${effectiveStage.layerEnd})`
      : "";

  return Object.freeze({
    scopeLabel: `${poolLabelZh(pool)} · 单 Die ${(H / GIB).toFixed(0)} GiB${stageNote}`,
    pool,
    totalHbmBytes: H,
    requestedBudgetBytes: B,
    weightBytes: W,
    runtimeBytes: R,
    kvPoolBytes: K,
    unbudgetedBytes: unbudgeted,
    postKvGraphBytes: postKv,
    postKvExceedsUnbudgeted: postKv > unbudgeted,
    overflowBytes: over,
    segments: Object.freeze(segments),
    floatFallbackModuleCount: anatomy.mixedPrecisionDetail?.floatFallbackModuleCount ?? 0,
    floatFallbackExtraBytes: anatomy.mixedPrecisionDetail?.byteDeltaVsUniform ?? 0,
    kvBlockSizeTokens: q2.effectiveBlockSize,
    kvBytesPerBlock: q2.kvBytesPerBlock,
    usableKvBytes: q2.usableBlocksPoint * q2.kvBytesPerBlock,
  });
}

function buildKvAdmissionForPool(params: {
  readonly plan: DeployPlanReport;
  readonly pool: PoolRole;
  readonly longestJobTokens: number | null;
  readonly requiredBlocksForLongestJob: number | null;
  readonly observedPeakBlocks: number | null;
  readonly crossPoolBlocked?: boolean;
}): KvAdmissionV25 {
  const { plan, pool, longestJobTokens, requiredBlocksForLongestJob, observedPeakBlocks, crossPoolBlocked } =
    params;
  const q1 = plan.fourQuestions.q1Fit;
  const q2 = plan.fourQuestions.q2Capacity;
  const stage = resolveStageForPool(plan);
  const maxModelLen = plan.inputSummary.maxModelLen;
  const requiredForMax =
    q2.blocksPerMaxSeq > 0
      ? q2.blocksPerMaxSeq
      : (stage?.blocksPerMaxSeq ?? (stage ? blocksAtLength(stage.layout, maxModelLen) : 0));
  const usablePoint = q2.usableBlocksPoint;
  const usableRange: readonly [number, number] = Object.freeze([
    q2.usableBlocksRange[0],
    q2.usableBlocksRange[1],
  ] as const);
  const deficitBlocks = Math.max(0, requiredForMax - usablePoint);
  const deficitBytes = deficitBlocks * q2.kvBytesPerBlock;

  let oomStatus: KvAdmissionV25["oomStatus"];
  if (q1.verdict === "blocked" || crossPoolBlocked) {
    oomStatus = "blocked";
  } else if (q2.oomStatus === "fits") {
    oomStatus = "fits";
  } else if (q2.oomStatus === "tight_budget_oom_risk") {
    oomStatus = "tight_budget_oom_risk";
  } else {
    oomStatus = "oom";
  }

  const scaleDomainMaxBlocks = Math.max(
    1,
    usableRange[1],
    usablePoint,
    requiredForMax,
    requiredBlocksForLongestJob ?? 0,
    observedPeakBlocks ?? 0,
  );

  return Object.freeze({
    pool,
    scopeLabel: `${poolLabelZh(pool)} · 每 DP 通道公共 KV 池`,
    maxModelLen,
    blockSizeTokens: q2.effectiveBlockSize,
    kvBytesPerBlock: q2.kvBytesPerBlock,
    usableBlocksPoint: usablePoint,
    usableBlocksRange: usableRange,
    requiredBlocksForMaxLen: requiredForMax,
    longestJobTokens,
    requiredBlocksForLongestJob,
    observedPeakBlocks,
    deficitBlocks,
    deficitBytes,
    oomStatus,
    scaleDomainMaxBlocks,
  });
}

function buildCommBrackets(
  report: WorkbenchDeploymentReport,
  members: readonly DeploymentRankMemberV25[],
): readonly CommBracketV25[] {
  const brackets: CommBracketV25[] = [];
  const byPool = new Map<PoolRole, DeploymentRankMemberV25[]>();
  for (const m of members) {
    const list = byPool.get(m.pool) ?? [];
    list.push(m);
    byPool.set(m.pool, list);
  }

  for (const roleDep of report.roles) {
    const plan = roleDep.plan;
    const s = plan.inputSummary;
    const multiNode = plan.placement.nodes > 1;
    const interconnect = multiNode ? "HCCS / RoCE" : "HCCS";
    const poolMembers = byPool.get(roleDep.role) ?? [];

    for (const instId of roleDep.instanceIds) {
      const instMembers = poolMembers.filter((m) => m.instanceId === instId);
      const instPrefix = roleDep.instanceIds.length > 1 ? `${instId}:` : "";

      // 1. TP AllReduce brackets per (instance, dp, pp) group
      if (s.tpSize > 1) {
        for (let dp = 0; dp < s.dpSize; dp++) {
          for (let pp = 0; pp < s.ppSize; pp++) {
            const grp = instMembers.filter((m) => m.dp === dp && m.pp === pp);
            if (grp.length > 1) {
              const dpTag = s.dpSize > 1 ? `DP${dp} · ` : "";
              const ppTag = s.ppSize > 1 ? `PP${pp} · ` : "";
              brackets.push(
                Object.freeze({
                  id: `${roleDep.role}:${instPrefix}tp:dp${dp}:pp${pp}`,
                  kind: "tp-allreduce",
                  label: `${dpTag}${ppTag}TP${s.tpSize} AllReduce`,
                  pool: roleDep.role,
                  memberIds: Object.freeze(grp.map((g) => g.memberId)),
                  logicalOp: "AllReduce",
                  candidateInterconnect: interconnect,
                  physicalDomainVerified: false,
                  direction: "bidirectional",
                }),
              );
            }
          }
        }
      }

      // 2. EP Dispatch / Combine bracket per (instance, pp)
      if (s.enableEp && s.epWorldSize >= 2) {
        for (let pp = 0; pp < s.ppSize; pp++) {
          const grp = instMembers.filter((m) => m.pp === pp);
          if (grp.length > 1) {
            brackets.push(
              Object.freeze({
                id: `${roleDep.role}:${instPrefix}ep:pp${pp}`,
                kind: "ep-dispatch-combine",
                label: `EP${s.epWorldSize} Dispatch / Combine`,
                pool: roleDep.role,
                memberIds: Object.freeze(grp.map((g) => g.memberId)),
                logicalOp: "Dispatch / Combine (All-to-All / MC2)",
                candidateInterconnect: interconnect,
                physicalDomainVerified: false,
                direction: "bidirectional",
              }),
            );
          }
        }
      }

      // 3. PP P2P directed arrows between consecutive stages
      if (s.ppSize > 1) {
        for (let pp = 0; pp < s.ppSize - 1; pp++) {
          const src = instMembers.filter((m) => m.pp === pp);
          const dst = instMembers.filter((m) => m.pp === pp + 1);
          if (src.length > 0 && dst.length > 0) {
            brackets.push(
              Object.freeze({
                id: `${roleDep.role}:${instPrefix}pp:${pp}->${pp + 1}`,
                kind: "pp-p2p",
                label: `PP${pp} → PP${pp + 1} P2P`,
                pool: roleDep.role,
                memberIds: Object.freeze([src[0]!.memberId, dst[0]!.memberId]),
                logicalOp: "Send / Recv (P2P)",
                candidateInterconnect: interconnect,
                physicalDomainVerified: false,
                direction: "stage-forward",
              }),
            );
          }
        }
      }

      // 4. DP independent pool indicator when DP > 1
      if (s.dpSize > 1) {
        brackets.push(
          Object.freeze({
            id: `${roleDep.role}:${instPrefix}dp-sync`,
            kind: "dp-sync",
            label: `DP${s.dpSize} 独立 KV 池（控制面同步）`,
            pool: roleDep.role,
            memberIds: Object.freeze(instMembers.map((m) => m.memberId)),
            logicalOp: "Independent KV Pools",
            candidateInterconnect: interconnect,
            physicalDomainVerified: false,
            direction: "bidirectional",
          }),
        );
      }
    }
  }

  // 5. Cross-pool P/D KV handoff bracket
  if (report.pdPlan) {
    const pMembers = byPool.get("prefill") ?? [];
    const dMembers = byPool.get("decode") ?? [];
    const isPull = report.pdPlan.kvHandoffAccounting.transferDirection === "d-pull";
    brackets.push(
      Object.freeze({
        id: "cross-pool:pd-kv-pull",
        kind: "pd-kv-pull",
        label: isPull
          ? `${report.pdPlan.connector} · D 发起控制 Pull，P→D 搬运 KV`
          : `${report.pdPlan.connector} · P→D 逐层推送 KV`,
        pool: "cross-pool",
        memberIds: Object.freeze([
          ...(pMembers[0] ? [pMembers[0].memberId] : []),
          ...(dMembers[0] ? [dMembers[0].memberId] : []),
        ]),
        logicalOp: isPull ? "KV Pull (Control D→P / Data P→D)" : "Layerwise KV Push (P→D)",
        candidateInterconnect: "RoCE / HCCS RDMA",
        physicalDomainVerified: false,
        direction: "p-to-d",
      }),
    );
  }

  return Object.freeze(brackets);
}

function buildIssues(report: WorkbenchDeploymentReport): readonly DeploymentIssueV25[] {
  const issues: DeploymentIssueV25[] = [];
  const seen = new Set<string>();
  const pushUnique = (item: DeploymentIssueV25) => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    issues.push(Object.freeze(item));
  };

  if (report.blockerKind === "boot-single-seq-kv") {
    pushUnique({
      id: "blocker-single-seq-kv",
      severity: "blocker",
      pool: report.pdPlan ? "prefill" : "mixed",
      code: "BOOT_SINGLE_SEQ_KV",
      title: `单序列 ${report.effectiveConfig.maxModelLen.toLocaleString("en-US")} 上下文 KV 块不足`,
      detail:
        report.blockerHeadline ??
        `需 ${report.kvCapacity.blocksNeededForMaxModelLen} 块，每 DP 通道仅可用 ${report.kvCapacity.usableBlocksPerDpLane} 块。`,
      actionPrescriptionId: report.effectiveConfig.maxModelLen === 70_000 ? "keep-70k" : "keep-context",
    });
  } else if (report.blockerKind === "boot-oom") {
    pushUnique({
      id: "blocker-boot-oom",
      severity: "blocker",
      pool: report.pdPlan ? "prefill" : "mixed",
      code: "BOOT_OOM",
      title: "常驻权重与运行时已超出单 Die 预算（可用 0 块）",
      detail: report.blockerHeadline ?? "请提高并行度或切换更紧凑权重精度。",
      actionPrescriptionId: null,
    });
  } else if (report.blockerKind === "tight-budget-risk") {
    pushUnique({
      id: "warn-tight-budget",
      severity: "warning",
      pool: report.pdPlan ? "prefill" : "mixed",
      code: "TIGHT_BUDGET_CONSENT_REQUIRED",
      title: "紧预算需确认假设（确认后可进入条件离散事件仿真）",
      detail:
        report.blockerHeadline ??
        "估算下界低于单序列需求而点估足够；此配置具备算子时钟，勾选确认风险假设后即可进入条件离散事件仿真，或应用处方留出下界安全余量。",
      actionPrescriptionId: "keep-budget",
    });
  } else if (report.blockerKind === "unsupported-clock") {
    pushUnique({
      id: "info-unsupported-clock",
      severity: "info",
      pool: report.pdPlan ? "prefill" : "mixed",
      code: "UNSUPPORTED_CLOCK_PHYSICS",
      title: "缺少逐层算子时钟（仅模型估算）",
      detail: report.blockerHeadline ?? "当前卡型或并行组合未覆盖逐层算子时钟，仅支持闭环物理模型估算。",
      actionPrescriptionId: null,
    });
  }

  const pushPlanFindings = (plan: DeployPlanReport, pool: PoolRole) => {
    for (const f of plan.fourQuestions.q1Fit.blockers) {
      pushUnique({
        id: `${pool}:blocker:${f.id}`,
        severity: "blocker",
        pool,
        code: f.id,
        title: f.title,
        detail: f.message,
        actionPrescriptionId: null,
      });
    }
    for (const f of plan.fourQuestions.q1Fit.warnings) {
      pushUnique({
        id: `${pool}:warn:${f.id}`,
        severity: "warning",
        pool,
        code: f.id,
        title: f.title,
        detail: f.message,
        actionPrescriptionId: null,
      });
    }
  };

  if (report.pdPlan) {
    pushPlanFindings(report.pdPlan.prefillPlan, "prefill");
    pushPlanFindings(report.pdPlan.decodePlan, "decode");
    for (const f of report.pdPlan.crossPoolChecks.findings) {
      pushUnique({
        id: `cross-pool:${f.id}`,
        severity: f.severity === "error" ? "blocker" : "warning",
        pool: "cross-pool",
        code: f.id,
        title: f.title,
        detail: f.message,
        actionPrescriptionId: null,
      });
    }
  } else {
    pushPlanFindings(report.primaryPlan, "mixed");
  }

  const unsupportedSupport =
    (report.ascendSupport?.primary?.unsupported ? report.ascendSupport.primary : null) ??
    (report.ascendSupport?.decode?.unsupported ? report.ascendSupport.decode : null);
  if (unsupportedSupport) {
    pushUnique({
      id: "blocker-ascend-support-unsupported",
      severity: "blocker",
      pool: report.ascendSupport?.primary?.unsupported ? (report.pdPlan ? "prefill" : "mixed") : "decode",
      code: "ASCEND_SUPPORT_UNSUPPORTED",
      title: `vLLM-Ascend ${unsupportedSupport.version} 官方支持矩阵标记不支持`,
      detail:
        report.blockerHeadline ??
        `${unsupportedSupport.hardware} 上官方支持矩阵存在明确不支持项，仅保留静态容量估算。`,
      actionPrescriptionId: null,
    });
  }

  return Object.freeze(issues);
}

function isReportTightBudget(report: WorkbenchDeploymentReport): boolean {
  return (
    report.primaryPlan.fourQuestions.q2Capacity.oomStatus === "tight_budget_oom_risk" ||
    report.decodePlan?.fourQuestions.q2Capacity.oomStatus === "tight_budget_oom_risk"
  );
}

function deriveCapabilityTier(report: WorkbenchDeploymentReport): {
  readonly tier: CapabilityTierV25;
  readonly reason: string | null;
  readonly capability: DeploymentCapabilityV25;
} {
  const q1Blocked =
    report.primaryPlan.fourQuestions.q1Fit.verdict === "blocked" ||
    report.decodePlan?.fourQuestions.q1Fit.verdict === "blocked" ||
    report.pdPlan?.crossPoolChecks.verdict === "blocked";

  if (!report.canBoot || q1Blocked) {
    const reason =
      report.blockerHeadline ??
      report.primaryPlan.fourQuestions.q1Fit.blockers[0]?.title ??
      report.decodePlan?.fourQuestions.q1Fit.blockers[0]?.title ??
      report.pdPlan?.crossPoolChecks.findings.find((f) => f.severity === "error")?.title ??
      "部署配置存在阻断项，不可运行";
    return {
      tier: "blocked",
      reason,
      capability: Object.freeze({
        kind: "blocked" as const,
        reasons: Object.freeze([reason]),
        conditional: false as const,
      }),
    };
  }

  const tightBudget = isReportTightBudget(report);

  if (report.canSimulateLive) {
    const conditional = Boolean(tightBudget && report.effectiveConfig.allowTightBudgetConditional);
    const reason = conditional
      ? "tight-budget-conditional：已确认紧预算风险假设，按点估可用 KV 块执行条件离散事件仿真"
      : null;
    return {
      tier: "sim",
      reason,
      capability: Object.freeze({
        kind: "sim" as const,
        conditional,
        ...(reason ? { reasons: Object.freeze([reason]) } : {}),
      }),
    };
  }

  // P1-11: Tight budget with supported clock is NOT clockless `physics` estimation!
  // It requires explicit user consent (`tight-budget-consent`) before entering conditional `sim`.
  if (report.blockerKind === "tight-budget-risk") {
    const q2 = report.primaryPlan.fourQuestions.q2Capacity;
    const assumption = `点估可用 ${q2.usableBlocksPoint} 块（估算下界 ${q2.usableBlocksRange[0]} 块 < 单序列需求 ${q2.blocksPerMaxSeq} 块），按点估执行条件仿真存在 OOM 风险`;
    const reason = `tight-budget-consent：${report.blockerHeadline ?? "显存处于紧预算风险带；确认紧预算假设后即可进入条件离散事件仿真"}`;
    return {
      tier: "blocked",
      reason,
      capability: Object.freeze({
        kind: "requiresConsent" as const,
        assumptions: Object.freeze([assumption]),
        reasons: Object.freeze([reason]),
        conditional: false as const,
      }),
    };
  }

  // Only truly clock-unsupported legal deployments (e.g. legal PP>1 Dense or A2/910B/A5) fall into `physics`.
  if (report.blockerKind === "unsupported-clock") {
    const reason = `unsupported-clock-physics：${report.blockerHeadline ?? "当前硬件或并行配置未覆盖逐层算子时钟，仅支持理论模型估算"}`;
    return {
      tier: "physics",
      reason,
      capability: Object.freeze({
        kind: "physics" as const,
        reasons: Object.freeze([reason]),
        conditional: Boolean(tightBudget && report.effectiveConfig.allowTightBudgetConditional),
      }),
    };
  }

  const fallbackReason = report.blockerHeadline ?? "部署配置存在阻断项，不可运行";
  return {
    tier: "blocked",
    reason: fallbackReason,
    capability: Object.freeze({
      kind: "blocked" as const,
      reasons: Object.freeze([fallbackReason]),
      conditional: false as const,
    }),
  };
}

function deriveHeadline(
  report: WorkbenchDeploymentReport,
  capabilityTier: CapabilityTierV25,
  hbm: HbmBudgetV25,
  kv: KvAdmissionV25,
): { readonly headline: string; readonly headlineSecondary: string } {
  if (report.blockerKind === "boot-single-seq-kv" && kv.deficitBlocks > 0) {
    return {
      headline: `${kv.maxModelLen.toLocaleString("en-US")} 上下文差 ${kv.deficitBlocks} 块`,
      headlineSecondary: `${(kv.deficitBytes / GIB).toFixed(3)} GiB / Die`,
    };
  }
  if (report.blockerKind === "boot-oom" || hbm.overflowBytes > 0) {
    return {
      headline: `权重与运行时超预算 ${(hbm.overflowBytes / GIB).toFixed(3)} GiB（可用 0 块）`,
      headlineSecondary: `${((hbm.weightBytes + hbm.runtimeBytes) / GIB).toFixed(2)} / ${(hbm.requestedBudgetBytes / GIB).toFixed(2)} GiB`,
    };
  }
  if (report.blockerKind === "tight-budget-risk") {
    return {
      headline: `紧预算风险：可用 ${kv.usableBlocksPoint} 块（估算 ${kv.usableBlocksRange[0]}–${kv.usableBlocksRange[1]}）`,
      headlineSecondary: `单序列需 ${kv.requiredBlocksForMaxLen} 块 · 需确认假设进入条件仿真`,
    };
  }
  if (capabilityTier === "blocked") {
    const firstBlocker =
      report.primaryPlan.fourQuestions.q1Fit.blockers[0]?.title ??
      report.decodePlan?.fourQuestions.q1Fit.blockers[0]?.title ??
      report.pdPlan?.crossPoolChecks.findings.find((f) => f.severity === "error")?.title ??
      report.blockerHeadline ??
      "部署配置阻断";
    return {
      headline: firstBlocker,
      headlineSecondary: `${report.hardware.totalRanks} 逻辑设备 · 不可启动`,
    };
  }
  if (
    report.canSimulateLive &&
    isReportTightBudget(report) &&
    report.effectiveConfig.allowTightBudgetConditional
  ) {
    return {
      headline: `条件仿真：可承载 ${kv.maxModelLen.toLocaleString("en-US")} 上下文 · 可用 ${kv.usableBlocksPoint} 块`,
      headlineSecondary: `单序列需 ${kv.requiredBlocksForMaxLen} 块 · 估算区间 ${kv.usableBlocksRange[0]}–${kv.usableBlocksRange[1]}（已确认紧预算）`,
    };
  }
  return {
    headline: `可承载 ${kv.maxModelLen.toLocaleString("en-US")} 上下文 · 可用 ${kv.usableBlocksPoint} 块`,
    headlineSecondary: `单序列需 ${kv.requiredBlocksForMaxLen} 块 · 估算区间 ${kv.usableBlocksRange[0]}–${kv.usableBlocksRange[1]}`,
  };
}

function defaultSelectedLayerIndex(spec: ModelSpec): number {
  if (spec.layers.length === 0) return 0;
  // Prefer a representative MoE layer (L33 for GLM-5.2, otherwise first MoE layer, otherwise L0)
  if (spec.layers.length > 33 && spec.layers[33]?.mlp.kind === "moe") return 33;
  const firstMoe = spec.layers.find((l) => l.mlp.kind === "moe");
  return firstMoe ? firstMoe.index : 0;
}

/**
 * Project a frozen `WorkbenchDeploymentReport` into the V25 Stage 01
 * `DeploymentProjectionV25` structure (§3.1–§3.4, §6.1).
 *
 * Pure TypeScript in `sim/modelspec`: zero React / DOM / pixel dependencies.
 */
export function projectDeployment(
  report: WorkbenchDeploymentReport,
  options?: ProjectDeploymentOptions,
): DeploymentProjectionV25 {
  const spec = report.model.spec;
  const rawLayer = options?.selectedLayerIndex ?? defaultSelectedLayerIndex(spec);
  const selectedLayerIndex = Math.max(0, Math.min(Math.max(0, spec.layers.length - 1), Math.trunc(rawLayer)));
  const selectedLayer = spec.layers[selectedLayerIndex]!;

  const backboneSegments = buildBackboneSegments(spec, report.primaryPlan);

  // Build rank members & equivalence-folded shard templates across all roles & instances
  const membersMutable: DeploymentRankMemberV25[] = [];
  const templateBuckets = new Map<
    string,
    {
      readonly equivalenceKey: string;
      readonly pool: PoolRole;
      readonly label: string;
      readonly memberIds: string[];
      readonly layerRange: readonly [number, number];
      readonly hasEmbedding: boolean;
      readonly hasLmHead: boolean;
      readonly expertStartMin: number | null;
      readonly expertEndMax: number | null;
      readonly expertCountPerMember: number | null;
      readonly expertUnknown: boolean;
      readonly totalExperts: number;
      readonly precision: string;
      readonly isBottleneck: boolean;
      readonly bottleneckReason: string | null;
      readonly commDomainSummary: string;
      readonly sortOrder: readonly [number, number, number, number];
    }
  >();

  const poolRankOrder = (p: PoolRole): number => (p === "mixed" ? 0 : p === "prefill" ? 1 : 2);

  const buildRoleMembers = (roleDep: RoleDeployment) => {
    const plan = roleDep.plan;
    const s = plan.inputSummary;
    const q2 = plan.fourQuestions.q2Capacity;
    const perNode = plan.placement.perNode;
    const ranksPerInst = q2.currentTotalCards;

    for (const instanceId of roleDep.instanceIds) {
      for (let rank = 0; rank < ranksPerInst; rank++) {
        const loc = rankLocation(plan, rank);
        const deviceIndex = plan.placement.order?.[rank % perNode] ?? rank % perNode;
        const stage = loc.stage;
        const ppRange = stage
          ? ([stage.layerStart, stage.layerEnd] as const)
          : (() => {
              const r = computePpLayerRange(spec.numLayers, s.ppSize, loc.pp);
              return [r.startLayer, r.endLayer] as const;
            })();
        const hasEmbedding = stage?.hasEmbedding ?? loc.pp === 0;
        const hasLmHead = stage?.hasLmHead ?? loc.pp === s.ppSize - 1;

        // Determine layer used for member projections (prefer selectedLayer if owned by this PP stage)
        const ownedLayerIdx =
          selectedLayerIndex >= ppRange[0] && selectedLayerIndex <= ppRange[1]
            ? selectedLayerIndex
            : ppRange[0];
        const ownedLayer = spec.layers[ownedLayerIdx] ?? selectedLayer;

        // Expert range mapping via modelspec/placement.expertPlacement
        let expertRange: readonly [number, number] | null = null;
        let expertMappingStatus: "known" | "unknown" = "known";
        let expertUnknownReason: string | null = null;
        let totalExpertsInStage = 0;
        const moeLayerIdx =
          ownedLayer.mlp.kind === "moe"
            ? ownedLayer.index
            : spec.layers.find((l) => l.index >= ppRange[0] && l.index <= ppRange[1] && l.mlp.kind === "moe")
                ?.index;

        if (moeLayerIdx !== undefined) {
          const moeMlp = spec.layers[moeLayerIdx]!.mlp;
          if (moeMlp.kind === "moe") totalExpertsInStage = moeMlp.numExperts;
          if (s.enableEp && s.epWorldSize >= 2) {
            const epInfo = expertPlacement(plan, moeLayerIdx);
            if ("rangeFor" in epInfo) {
              const r = epInfo.rangeFor(rank);
              if (r) {
                expertRange = Object.freeze([r.start, r.end + 1] as const);
              }
            } else if ("reason" in epInfo) {
              expertMappingStatus = "unknown";
              expertUnknownReason = epInfo.reason;
            }
          }
        }

        const projections = buildLayerProjections({
          plan,
          layer: ownedLayer,
          tpCoord: loc.tp,
          expertRange,
          expertMappingStatus,
          expertUnknownReason,
        });

        const bytes = rankMemoryBudget(plan, stage);
        const isBottleneck = Boolean(stage?.isBottleneck ?? s.ppSize === 1);
        const expertCount = expertRange ? expertRange[1] - expertRange[0] : null;
        const projSig = projections
          .map((p) => `${p.role}:${p.shardKind}:${p.localShape?.join("x") ?? "null"}:${p.precision}`)
          .join("|");

        // §3.2 Equivalence Key: identical pool, config, DP group, PP stage, layer range, emb/head,
        // projection shapes & axes, expert count & redundancy, shared-expert mode, precision,
        // capacity bytes, bottleneck status, and comm domain.
        const commDomainSummary = [
          s.tpSize > 1 ? `TP${s.tpSize} AllReduce` : "TP1",
          s.dpSize > 1 ? `DP${loc.dp}/${s.dpSize}` : null,
          s.ppSize > 1 ? `PP${loc.pp}/${s.ppSize}` : null,
          s.enableEp && s.epWorldSize >= 2 ? `EP${s.epWorldSize} Dispatch/Combine` : null,
        ]
          .filter(Boolean)
          .join(" · ");

        const equivalenceKey = [
          `pool=${roleDep.role}`,
          `card=${plan.card.id}`,
          `cfg=${s.tpSize}x${s.dpSize}x${s.ppSize}x${s.pcpSize}`,
          `dp=${loc.dp}`,
          `pp=${loc.pp}`,
          `layers=${ppRange[0]}-${ppRange[1]}`,
          `emb=${hasEmbedding ? 1 : 0}`,
          `head=${hasLmHead ? 1 : 0}`,
          `ep=${s.enableEp ? s.epWorldSize : 0}`,
          `ecnt=${expertCount ?? "none"}`,
          `estatus=${expertMappingStatus}`,
          `red=${s.numRedundantExperts ?? 0}`,
          `shdp=${s.enableSharedExpertDp ? 1 : 0}`,
          `prec=${s.weightPrecision}/${s.kvCacheDtype}`,
          `mem=${Math.round(bytes.weight)}:${Math.round(bytes.runtime)}:${Math.round(bytes.kv)}`,
          `bn=${isBottleneck ? 1 : 0}`,
          `comm=${commDomainSummary}`,
          `proj=${projSig}`,
        ].join(";");

        const memberId = `${instanceId}:R${rank}`;
        let bucket = templateBuckets.get(equivalenceKey);
        if (!bucket) {
          const poolPrefix =
            roleDep.role === "prefill"
              ? `P ×${roleDep.instanceCount}`
              : roleDep.role === "decode"
                ? `D ×${roleDep.instanceCount}`
                : "";
          const dpPart = s.dpSize > 1 ? `DP${loc.dp}` : "";
          const ppPart =
            s.ppSize > 1 ? `PP${loc.pp} (L${ppRange[0]}–${ppRange[1]})` : `L${ppRange[0]}–${ppRange[1]}`;
          const tpPart = `TP${s.tpSize}${s.enableEp && s.epWorldSize >= 2 ? `·EP${s.epWorldSize}` : ""}`;
          const labelParts = [poolPrefix, dpPart, tpPart, ppPart].filter(Boolean);
          const bottleneckReason = isBottleneck
            ? s.ppSize > 1
              ? `最紧流水段（含 ${hasEmbedding ? "Embedding" : hasLmHead ? "LM Head" : `L${ppRange[0]}–${ppRange[1]}`}）`
              : roleDep.role === "prefill"
                ? "Prefill 池模板"
                : roleDep.role === "decode"
                  ? "Decode 池模板"
                  : "同构瓶颈组"
            : null;

          bucket = {
            equivalenceKey,
            pool: roleDep.role,
            label: labelParts.join(" · "),
            memberIds: [],
            layerRange: Object.freeze([ppRange[0], ppRange[1]] as const),
            hasEmbedding,
            hasLmHead,
            expertStartMin: expertRange ? expertRange[0] : null,
            expertEndMax: expertRange ? expertRange[1] : null,
            expertCountPerMember: expertCount,
            expertUnknown: expertMappingStatus === "unknown",
            totalExperts: totalExpertsInStage,
            precision: s.effectiveWeightPrecision,
            isBottleneck,
            bottleneckReason,
            commDomainSummary,
            sortOrder: [isBottleneck ? 0 : 1, poolRankOrder(roleDep.role), loc.dp, loc.pp],
          };
          templateBuckets.set(equivalenceKey, bucket);
        } else if (expertRange) {
          (bucket as { expertStartMin: number | null }).expertStartMin =
            bucket.expertStartMin === null ? expertRange[0] : Math.min(bucket.expertStartMin, expertRange[0]);
          (bucket as { expertEndMax: number | null }).expertEndMax =
            bucket.expertEndMax === null ? expertRange[1] : Math.max(bucket.expertEndMax, expertRange[1]);
        }

        bucket.memberIds.push(memberId);

        membersMutable.push(
          Object.freeze({
            memberId,
            pool: roleDep.role,
            instanceId,
            node: loc.node,
            card: loc.card,
            die: loc.die,
            rank,
            deviceIndex,
            tp: loc.tp,
            dp: loc.dp,
            pp: loc.pp,
            ep: loc.ep,
            pcp: loc.pcp,
            layerRange: Object.freeze([ppRange[0], ppRange[1]] as const),
            hasEmbedding,
            hasLmHead,
            expertRange,
            redundantExperts: s.numRedundantExperts ?? 0,
            expertMappingStatus,
            expertUnknownReason,
            projections,
            precision: s.effectiveWeightPrecision,
            isBottleneck,
            templateId: "", // filled after templates are sorted and assigned stable IDs
          }),
        );
      }
    }
  };

  for (const roleDep of report.roles) {
    buildRoleMembers(roleDep);
  }

  const sortedBuckets = Array.from(templateBuckets.values()).sort((a, b) => {
    for (let i = 0; i < 4; i++) {
      if (a.sortOrder[i]! !== b.sortOrder[i]!) return a.sortOrder[i]! - b.sortOrder[i]!;
    }
    return a.equivalenceKey.localeCompare(b.equivalenceKey);
  });

  const memberIdToTemplateId = new Map<string, string>();
  const shardTemplates: DeploymentShardTemplateV25[] = sortedBuckets.map((b, idx) => {
    const templateId = `tpl-${b.pool}-${idx}`;
    for (const mid of b.memberIds) {
      memberIdToTemplateId.set(mid, templateId);
    }
    let expertRangeSummary: string | null = null;
    if (b.expertUnknown) {
      expertRangeSummary = "需实测 expert_map（EPLB / 冗余专家）";
    } else if (b.expertStartMin !== null && b.expertEndMax !== null && b.expertCountPerMember !== null) {
      const fullTag = formatExpertRangeTag([b.expertStartMin, b.expertEndMax], b.totalExperts);
      expertRangeSummary = `${fullTag}（每 Rank ${b.expertCountPerMember} 专家）`;
    }
    return Object.freeze({
      templateId,
      equivalenceKey: b.equivalenceKey,
      pool: b.pool,
      label: b.label,
      memberIds: Object.freeze([...b.memberIds]),
      memberCount: b.memberIds.length,
      representativeMemberId: b.memberIds[0]!,
      layerRange: b.layerRange,
      hasEmbedding: b.hasEmbedding,
      hasLmHead: b.hasLmHead,
      expertRangeSummary,
      precision: b.precision,
      isBottleneck: b.isBottleneck,
      bottleneckReason: b.bottleneckReason,
      commDomainSummary: b.commDomainSummary,
    });
  });

  const rankMembers: readonly DeploymentRankMemberV25[] = Object.freeze(
    membersMutable.map((m) =>
      Object.freeze({
        ...m,
        templateId: memberIdToTemplateId.get(m.memberId) ?? shardTemplates[0]?.templateId ?? "tpl-0",
      }),
    ),
  );

  // Resolve active selected member (preserve selection if present, else pick representative of bottleneck template)
  let selectedMember: DeploymentRankMemberV25 | null = null;
  if (options?.selectedMemberId) {
    selectedMember = rankMembers.find((m) => m.memberId === options.selectedMemberId) ?? null;
  }
  if (!selectedMember && options?.selectedPool) {
    selectedMember = rankMembers.find((m) => m.pool === options.selectedPool) ?? null;
  }
  if (!selectedMember && shardTemplates.length > 0) {
    const repId = shardTemplates[0]!.representativeMemberId;
    selectedMember = rankMembers.find((m) => m.memberId === repId) ?? rankMembers[0] ?? null;
  }

  // Per-pool HBM & KV budgets
  const poolHbmBudgets: Partial<Record<PoolRole, HbmBudgetV25>> = {};
  const poolKvAdmissions: Partial<Record<PoolRole, KvAdmissionV25>> = {};
  const crossBlocked = report.pdPlan?.crossPoolChecks.verdict === "blocked";

  for (const roleDep of report.roles) {
    const stageForRole =
      selectedMember && selectedMember.pool === roleDep.role
        ? resolveStageForPool(roleDep.plan, selectedMember.pp)
        : resolveStageForPool(roleDep.plan);
    poolHbmBudgets[roleDep.role] = buildHbmBudgetForPool(roleDep.plan, roleDep.role, stageForRole);

    const longestForRole =
      roleDep.role === "mixed"
        ? report.kvCapacity.longestJobTokens
        : roleDep.role === "prefill"
          ? report.pdBoundaryChecks.reduce((mx, c) => Math.max(mx, c.inputTokens + 1), 0) ||
            report.kvCapacity.longestJobTokens
          : report.pdBoundaryChecks.reduce((mx, c) => Math.max(mx, c.decodeContextTokens), 0) ||
            report.kvCapacity.longestJobTokens;

    const observedPeak =
      options?.poolObservedPeakBlocks?.[roleDep.role] ??
      (roleDep.role === "mixed" ? (options?.observedPeakBlocks ?? null) : null);

    poolKvAdmissions[roleDep.role] = buildKvAdmissionForPool({
      plan: roleDep.plan,
      pool: roleDep.role,
      longestJobTokens: longestForRole > 0 ? longestForRole : null,
      requiredBlocksForLongestJob:
        roleDep.requiredBlocksForLongestJob > 0 ? roleDep.requiredBlocksForLongestJob : null,
      observedPeakBlocks: observedPeak,
      crossPoolBlocked: Boolean(crossBlocked),
    });
  }

  const activePool: PoolRole =
    options?.selectedPool && poolHbmBudgets[options.selectedPool]
      ? options.selectedPool
      : selectedMember?.pool && poolHbmBudgets[selectedMember.pool]
        ? selectedMember.pool
        : (report.roles[0]?.role ?? "mixed");

  const hbmBudget = poolHbmBudgets[activePool] ?? buildHbmBudgetForPool(report.primaryPlan, "mixed");
  const kvAdmission =
    poolKvAdmissions[activePool] ??
    buildKvAdmissionForPool({
      plan: report.primaryPlan,
      pool: "mixed",
      longestJobTokens: report.kvCapacity.longestJobTokens,
      requiredBlocksForLongestJob: report.kvCapacity.blocksNeededForLongestJob,
      observedPeakBlocks: options?.observedPeakBlocks ?? null,
    });

  const capability = deriveCapabilityTier(report);
  const { headline, headlineSecondary } = deriveHeadline(report, capability.tier, hbmBudget, kvAdmission);
  const commBrackets = buildCommBrackets(report, rankMembers);
  const issues = buildIssues(report);
  const prescriptions =
    options?.includePrescriptions === false
      ? Object.freeze([])
      : buildDeploymentPrescriptionsV25(options?.baselineReport ?? report, report);

  return Object.freeze({
    revision: options?.revision ?? 0,
    configKey: options?.configKey ?? computeEffectiveInputKey(report),
    modelDisplayName: report.model.displayName,
    modelOriginRepo: report.model.originRepo ?? null,
    modelOriginRevision: report.model.originRevision ?? null,
    ruleVersion: report.effectiveConfig.version,
    topology: report.effectiveConfig.topology,
    totalLogicalDevices: report.hardware.totalRanks,
    totalPhysicalCards: report.hardware.totalPhysicalCards,
    headline,
    headlineSecondary,
    selectedLayerIndex,
    capabilityTier: capability.tier,
    capabilityReason: capability.reason,
    capability: capability.capability,
    backboneSegments,
    shardTemplates: Object.freeze(shardTemplates),
    rankMembers,
    selectedMember,
    useAuditListMode: shardTemplates.length > 3,
    hbmBudget,
    poolHbmBudgets: Object.freeze(poolHbmBudgets),
    kvAdmission,
    poolKvAdmissions: Object.freeze(poolKvAdmissions),
    prescriptions,
    commBrackets,
    issues,
  });
}
