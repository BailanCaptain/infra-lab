import { describe, expect, it } from "vitest";
import { analyzeParams } from "./analyze";
import { v4Blocks, v4Layout } from "./deepseekV4Cache";
import { type DeployPlanInput, evaluateDeployPlan } from "./deployCalculator";
import { draftParameters } from "./draftWeights";
import { extractStructuralHfConfig } from "./extractStructuralHfConfig";
import { parseHfConfig } from "./parseHfConfig";

const raw = {
  model_type: "deepseek_v4",
  hidden_size: 4096,
  num_hidden_layers: 43,
  num_attention_heads: 64,
  num_key_value_heads: 1,
  head_dim: 512,
  sliding_window: 128,
  num_hash_layers: 3,
  q_lora_rank: 1024,
  qk_rope_head_dim: 64,
  o_groups: 8,
  o_lora_rank: 1024,
  hc_mult: 4,
  index_n_heads: 64,
  index_head_dim: 128,
  index_topk: 512,
  num_experts_per_tok: 6,
  n_routed_experts: 256,
  n_shared_experts: 1,
  moe_intermediate_size: 2048,
  vocab_size: 129280,
  num_nextn_predict_layers: 1,
  compress_ratios: [0, 0, ...Array.from({ length: 41 }, (_, i) => (i % 2 ? 128 : 4)), 0],
};
describe("DeepSeek V4 · separate from V4.1", () => {
  it("matches the 46-shard Flash checkpoint, excluding scale tensors, MTP and three integer lookup buffers", () => {
    const spec = parseHfConfig(raw);
    const params = analyzeParams(spec);
    expect(params.total).toBe(284332240471);
    expect(spec.layers[0]?.attention.kvLoraRank).toBeUndefined();
    expect(spec.layers[0]?.attention).toMatchObject({ v4: { groups: 8, ratio: 0, hashVocab: 129280 } });
    expect(spec.layers[2]?.attention).toMatchObject({ v4: { ratio: 4 } });
    expect(spec.layers[3]?.attention).toMatchObject({ v4: { ratio: 128 } });
    expect(spec.layers[3]?.mlp).toMatchObject({ correctionBias: true });
    expect(parseHfConfig(extractStructuralHfConfig(raw)).layers).toEqual(spec.layers);
  });
  it("rejects incomplete grouped projections and unverified compression schedules", () => {
    expect(() => parseHfConfig({ ...raw, o_groups: 3 })).toThrow(/o_groups/);
    expect(() => parseHfConfig({ ...raw, compress_ratios: [8, ...raw.compress_ratios.slice(1)] })).toThrow(
      /compress_ratios/,
    );
    expect(() => parseHfConfig({ ...raw, num_hash_layers: 44 })).toThrow(/num_hash_layers/);
  });
  it("checks Flash-0731 against its three DSpark shards independently of num_nextn_predict_layers", () => {
    const checkpoint = {
      ...raw,
      dspark_target_layer_ids: [40, 41, 42],
      dspark_block_size: 5,
      dspark_markov_rank: 256,
      compress_ratios: [...raw.compress_ratios, 0, 0],
    };
    const spec = parseHfConfig(checkpoint);
    expect(spec.bundledDspark).toMatchObject({
      numLayers: 3,
      attention: { v4: { ratio: 0 } },
      mlp: { kind: "moe", numExperts: 256, correctionBias: true },
    });
    expect(analyzeParams(spec).total).toBe(284_332_240_471);
    // Independent count from deepseek-ai/DeepSeek-V4-Flash-0731@7872f01b, mtp.* headers.
    expect(draftParameters(spec)).toBe(19_845_850_983);
    expect(parseHfConfig(extractStructuralHfConfig(checkpoint)).bundledDspark).toEqual(spec.bundledDspark);
    const plan = evaluateDeployPlan({
      model: spec,
      cardId: "a3-die64g",
      version: "v0.34.0",
      weightPrecision: "bf16",
      tpSize: 1,
      speculativeConfig: { method: "dspark", num_speculative_tokens: 5 },
      maxModelLen: 32768,
      maxNumBatchedTokens: 2048,
    });
    expect(plan.weightAnatomy.specDraftDetail?.layerCount).toBe(3);
    expect(plan.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(
      v4Layout(spec.layers, {
        block: 128,
        a5: false,
        fp8: false,
        inFlight: 4096,
        draftLayers: 3,
      }).bytesPerBlock,
    );
    for (const bad of [
      { ...raw, compress_ratios: checkpoint.compress_ratios },
      { ...checkpoint, compress_ratios: [...raw.compress_ratios, 0, 4] },
      { ...checkpoint, compress_ratios: [...raw.compress_ratios, 0] },
      { ...checkpoint, n_mtp_layers: 2 },
    ])
      expect(() => parseHfConfig(bad)).toThrow(/compress_ratios/);
    const two = { ...checkpoint, dspark_num_mtp_layers: 2, compress_ratios: [...raw.compress_ratios, 0] };
    expect(parseHfConfig(extractStructuralHfConfig(two)).bundledDspark?.numLayers).toBe(2);
  });
  it("accounts for long history and the in-flight window across two compression ratios", () => {
    const spec = parseHfConfig(raw);
    const layout = v4Layout(spec.layers, {
      block: 128,
      a5: false,
      fp8: false,
      inFlight: 4096,
      draftLayers: 0,
    });
    expect(layout).toMatchObject({
      c4: 21,
      c128: 20,
      slots: 22,
      bytesPerBlock: 22 * (131072 + 16640),
      swaGroups: 2,
    });
    expect(v4Blocks(layout, 32768)).toEqual({
      c4: 64,
      c128: 2,
      swa: 68,
      state4: 514,
      state128: 133,
      total: 781,
    });
    expect(v4Blocks(layout, 128)).toEqual({ c4: 1, c128: 1, swa: 4, state4: 17, state128: 5, total: 28 });
    const a5 = v4Layout(spec.layers, { block: 128, a5: true, fp8: true, inFlight: 4096, draftLayers: 0 });
    expect(a5.bytesPerBlock).toBe(22 * (77824 + 16896));
    expect(v4Blocks(a5, 32768).state128).toBe(265);
    const plan = (patch: Partial<DeployPlanInput>) =>
      evaluateDeployPlan({
        model: spec,
        cardId: "a3-die64g",
        version: "v0.34.0",
        weightPrecision: "w4a8",
        tpSize: 8,
        enableEp: true,
        maxModelLen: 32768,
        maxNumBatchedTokens: 2048,
        ...patch,
      }).fourQuestions;
    expect(plan({}).q2Capacity).toMatchObject({
      kvBytesPerBlock: 3249664,
      effectiveBlockSize: 128,
      blocksPerMaxSeq: 781,
    });
    expect(plan({ dcpSize: 2 }).q1Fit.blockers.map((b) => b.id)).toContain("calc-v4-window-dcp");
    expect(plan({ blockSize: 16 }).q1Fit.blockers.map((b) => b.id)).toContain("calc-v4-block-size");
  });
});
