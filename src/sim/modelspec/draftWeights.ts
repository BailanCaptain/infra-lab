import { layerParams } from "./analyze";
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
 * Sources: vllm@ced6857a {deepseek,qwen3_next,qwen3_5}_mtp.py and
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

export function dsparkHeads(ds: BundledDsparkSpec, h: number, tp = 1) {
  let normAndHeads = ds.hidden;
  const targetCount = ds.targetLayerIds?.length ?? 0;
  if (targetCount) normAndHeads += ds.hidden;
  if (!ds.sharesEmbedTokens) normAndHeads += (ds.vocabSize * ds.hidden) / tp;
  if (!ds.sharesLmHead) normAndHeads += (ds.vocabSize * ds.hidden) / tp;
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
