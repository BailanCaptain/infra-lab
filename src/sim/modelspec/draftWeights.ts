import { layerParams, type ParamItem } from "./analyze";
import { groupedHeadCount } from "./deepseekV41";
import { outputNormCount } from "./layerTensors";
import type { BundledDsparkSpec, LayerSpec, ModelSpec } from "./types";

/** Policy for legacy inputs which recorded a draft length without a method.
 * An explicit config, including a standalone draft, always takes precedence. */
export function defaultSpeculativeMethod(spec: ModelSpec) {
  return spec.bundledDspark ? "dspark" : spec.numMtpLayers ? "mtp" : "ngram";
}

/** Draft input/output adapters, including the final normalization.
 * Qwen3-Next, 3.5 and 4Exp use column-sharded FC projections. V3 and
 * GLM-Next use dense eh_proj. V4 has two replicated projections, a
 * sliding-window-only attention layer and a learned FP32 output mixer.
 * Sources: vllm@62d4bc3c {deepseek,qwen3_next,qwen3_5}_mtp.py and
 * qwen4_exp/amd/mtp.py, vllm-ascend@4fdaeb39 {glm5next,deepseek_v4}/mtp.py.
 */
export function mtpWeights(spec: ModelSpec, offset: number, tp = 1) {
  const last = spec.layers[spec.numLayers - 1]!;
  const full = spec.layers.findLast((l) => l.attention.kind !== "linear_kda") ?? last;
  const h = spec.hidden;
  const qwen = spec.modelType.startsWith("qwen");
  const hc = full.hyperConnection;
  // deepseek_v2.py L1154–1164 always constructs an indexer for MTP.
  let attention = { ...full.attention };
  delete attention.reusedIndexFrom;
  if (attention.v4) {
    const { streams, groups, outputRank } = attention.v4;
    attention = { ...attention, v4: { streams, groups, outputRank, ratio: 0 } };
  }
  const layer: LayerSpec = {
    index: spec.numLayers + offset,
    mlp: last.mlp,
    attention,
    ...(hc ? { hyperConnection: { streams: hc.streams, rank: hc.rank } } : {}),
  };
  // Qwen models share one set of FC and norm weights across MTP layers.
  const input = qwen && offset > 0 ? 0 : 1;
  const localOut = h / (qwen ? tp : 1);
  return {
    layer,
    projectionParams: input * 2 * h * localOut,
    projectionChannels: input * (attention.v4 || hc ? 2 : 1) * localOut,
    normParams: input * ((1 + (hc?.streams ?? 1)) * h + outputNormCount(layer, h)),
    fp32Params: groupedHeadCount(layer, h),
  };
}

export function dsparkHeads(ds: BundledDsparkSpec, h: number, tp = 1, vocabShards = tp) {
  if (ds.kind === "dfly") {
    // HY4 / HY4-Flash DFLY: final_norm [H] + confidence_head [H+1] + mtp_fusion (eh_proj [H,2H] + enorm + hnorm + gate)
    // + optional hidden_correction (embed_norm + hidden_norm + gate [H,2H] + up [H,2H] + down [H,H]).
    const normAndHeads =
      ds.hidden + (ds.hidden + 1) + 3 * ds.hidden + (ds.dflyHiddenCorrection ? 2 * ds.hidden : 0);
    const out = ds.hidden / tp;
    const projectionParams = 2 * h * out + (ds.dflyHiddenCorrection ? 5 * h * out : 0);
    const projectionChannels = out * (ds.dflyHiddenCorrection ? 4 : 1);
    return { normAndHeads, fp32Params: 0, projectionParams, projectionChannels };
  }
  if (ds.kind === "mistral_dspark") {
    // Mistral-Large-4 mtp_dspark: final_norm [H] + target_norm [H] + mask_embedding [2,H] + target_projection [H, k*H]
    // + autoregressive_head (embedding [V,r] + output [V,r] + joint_proj [3r, H+2r] + bias [3r]).
    const targetCount = ds.targetLayerIds?.length ?? 5;
    const r = ds.markovHead.rank;
    const jointOut = ds.mistralJointHidden ?? 3 * r;
    const markovParams =
      (2 * ds.markovHead.vocabSize * r) / (ds.markovHead.replicatedAcrossTp ? 1 : tp) +
      jointOut * (ds.hidden + 2 * r) +
      jointOut;
    const normAndHeads = 4 * ds.hidden + markovParams;
    const out = ds.hidden / tp;
    return { normAndHeads, fp32Params: 0, projectionParams: targetCount * h * out, projectionChannels: out };
  }
  let normAndHeads = ds.hidden;
  const targetCount = ds.targetLayerIds?.length ?? 0;
  if (targetCount) normAndHeads += ds.hidden;
  const vocabParams =
    (vocabShards > tp ? Math.ceil(ds.vocabSize / vocabShards) : ds.vocabSize / tp) * ds.hidden;
  if (!ds.sharesEmbedTokens) normAndHeads += vocabParams;
  if (!ds.sharesLmHead) normAndHeads += vocabParams;
  if (ds.markovHead.enabled && ds.markovHead.rank > 0) {
    normAndHeads +=
      (2 * ds.markovHead.vocabSize * ds.markovHead.rank) / (ds.markovHead.replicatedAcrossTp ? 1 : tp);
  }
  if (ds.confidenceHead.enabled) {
    const input =
      ds.hidden +
      (ds.confidenceHead.inputIncludesMarkovEmbed && ds.markovHead.enabled ? ds.markovHead.rank : 0);
    const width = ds.confidenceHead.hiddenDim;
    normAndHeads +=
      width > 0 ? (input + 2) * width + 1 : input + (ds.attention.v41 || ds.attention.v4 ? 0 : 1);
  }
  // Flash-0731 owns one FP32 residual contraction on the last DSpark layer.
  const fp32Params = groupedHeadCount(
    { attention: ds.attention, mlp: ds.mlp, index: ds.numLayers - 1 },
    ds.hidden,
  );
  const out = ds.hidden / tp;
  return { normAndHeads, fp32Params, projectionParams: targetCount * h * out, projectionChannels: out };
}

/** Logical draft parameters. Shared embeddings and vocabulary heads are
 * accounted in the target model even when the checkpoint stores aliases. */
export function draftParameters(spec: ModelSpec) {
  const decoder = (l: LayerSpec, h: number) => layerParams(l, h).reduce((sum, t) => sum + t.count, 0);
  const ds = spec.bundledDspark;
  if (ds) {
    const { normAndHeads, projectionParams, fp32Params } = dsparkHeads(ds, spec.hidden);
    return (
      normAndHeads +
      fp32Params +
      projectionParams +
      ds.numLayers * decoder({ index: spec.numLayers, attention: ds.attention, mlp: ds.mlp }, ds.hidden)
    );
  }
  let total = 0;
  for (let i = 0; i < spec.numMtpLayers; i++) {
    const d = mtpWeights(spec, i);
    total += d.projectionParams + d.normParams + d.fp32Params + decoder(d.layer, spec.hidden);
  }
  return total;
}

export interface ResolvedCatalogLayer {
  readonly layer: LayerSpec;
  readonly hidden: number;
  readonly isDraft: boolean;
  readonly draftKind: "mtp" | "dspark" | "dfly" | null;
  readonly draftOffset: number;
  readonly tag: string | null;
}

export function getCatalogDraftLayerCount(spec: ModelSpec): number {
  return spec.bundledDspark?.numLayers ?? spec.numMtpLayers;
}

/** The runtime method "dspark" also serves DFLY. Display the checkpoint architecture. */
export function getCatalogDraftLabel(spec: ModelSpec) {
  if (!getCatalogDraftLayerCount(spec)) return null;
  if (!spec.bundledDspark) return "MTP";
  return spec.bundledDspark.kind === "dfly" ? "DFLY" : "DSpark";
}

/**
 * Resolves either a backbone layer (`0 .. numLayers - 1`) or a bundled speculative
 * draft layer (`numLayers .. numLayers + draftCount - 1`) without mutating `spec.layers`.
 */
export function resolveCatalogLayerSpec(spec: ModelSpec, index: number): ResolvedCatalogLayer | null {
  if (!Number.isInteger(index) || index < 0) return null;
  if (index < spec.numLayers) {
    const layer = spec.layers[index];
    if (!layer) return null;
    return {
      layer,
      hidden: spec.hidden,
      isDraft: false,
      draftKind: null,
      draftOffset: -1,
      tag: null,
    };
  }
  const draftCount = getCatalogDraftLayerCount(spec);
  const offset = index - spec.numLayers;
  if (offset < 0 || offset >= draftCount) return null;
  if (spec.bundledDspark) {
    const ds = spec.bundledDspark;
    return {
      layer: { index, attention: ds.attention, mlp: ds.mlp },
      hidden: ds.hidden,
      isDraft: true,
      draftKind: ds.kind === "dfly" ? "dfly" : "dspark",
      draftOffset: offset,
      tag: `${getCatalogDraftLabel(spec)} 草稿层`,
    };
  }
  const mtp = mtpWeights(spec, offset);
  return {
    layer: mtp.layer,
    hidden: spec.hidden,
    isDraft: true,
    draftKind: "mtp",
    draftOffset: offset,
    tag: "MTP 草稿层",
  };
}

/**
 * Draft-head adapter, normalization, and FP32 mixer weights that belong to a
 * bundled speculative draft layer alongside its transformer block weights.
 */
export function draftAdapterParams(spec: ModelSpec, resolved: ResolvedCatalogLayer): ParamItem[] {
  if (!resolved.isDraft) return [];
  const items: ParamItem[] = [];
  if (spec.bundledDspark) {
    if (resolved.draftOffset === 0) {
      const heads = dsparkHeads(spec.bundledDspark, spec.hidden);
      const dfly = resolved.draftKind === "dfly";
      if (heads.projectionParams > 0) {
        items.push({
          id: dfly ? "dfly_fc" : "dspark_fc",
          label: dfly ? "dfly.mtp_fusion" : "dspark.fc_proj",
          formula: dfly
            ? `${spec.bundledDspark.dflyHiddenCorrection ? 7 : 2} · H × H_draft`
            : "k · H × H_draft",
          count: heads.projectionParams,
          active: true,
        });
      }
      if (heads.normAndHeads > 0) {
        items.push({
          id: dfly ? "dfly_heads" : "dspark_heads",
          label: dfly ? "dfly.{norms,heads}" : "dspark.{norms,heads}",
          formula: dfly ? "dfly_heads" : "dspark_heads",
          count: heads.normAndHeads,
          active: true,
        });
      }
      if (heads.fp32Params > 0) {
        items.push({
          id: "dspark_fp32",
          label: "dspark.residual_head",
          formula: "grouped_head",
          count: heads.fp32Params,
          active: true,
        });
      }
    }
    return items;
  }
  const mtp = mtpWeights(spec, resolved.draftOffset);
  if (mtp.projectionParams > 0) {
    items.push({
      id: "mtp_eh_proj",
      label: spec.modelType.startsWith("qwen") ? "mtp.fc" : "mtp.eh_proj",
      formula: "2H × H",
      count: mtp.projectionParams,
      active: true,
    });
  }
  if (mtp.normParams > 0) {
    items.push({
      id: "mtp_norms",
      label: "mtp.{enorm,hnorm,shared_head_norm}",
      formula: "mtp_norms",
      count: mtp.normParams,
      active: true,
    });
  }
  if (mtp.fp32Params > 0) {
    items.push({
      id: "mtp_fp32",
      label: "mtp.output_mixer",
      formula: "grouped_head",
      count: mtp.fp32Params,
      active: true,
    });
  }
  return items;
}
