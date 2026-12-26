import { parseHfConfig } from "../../modelspec/parseHfConfig";
import type {
  ModelSpec,
  QuantLayerPrecisionEntry,
  QuantModuleRole,
  QuantPrecisionMap,
  QuantPrecisionToken,
} from "../../modelspec/types";
import type { Job } from "./events";

export interface Glm52ArchivedBenchmarkSample {
  readonly run: number;
  readonly input: number;
  readonly output: number;
  readonly clients: number;
  readonly requests: number;
  readonly ttftMs: number;
  readonly tpotMs: number;
  readonly durationSeconds: number;
  readonly outputTps: number;
  readonly totalTps: number;
  readonly member: string;
}

export const GLM52_CHALLENGE_ID = "glm-5.2-w8a8-challenge" as const;

export const GLM52_CHALLENGE_SOURCE_META = Object.freeze({
  id: GLM52_CHALLENGE_ID,
  displayName: "GLM-5.2",
  repo: "Eco-Tech/GLM-5.2-w8a8",
  revision: "e97ca3547016645d3d38d6d770f81c6e13d332d8",
  configSha256: "817f5fb39ca5d4c4b5648de89ca00deaea7537d8c2f130172a459252a05c1073",
  quantDescriptionSha256: "3386f968cd7049fe95f896c1a1aeacaa5c1c0659ac2ed9a42cd783cc48ef29ba",
  scriptSha256: "e36850b60cc3b59ad8c3771898be9f488053cae8712d95081824a2da4e3f0a20",
  traceSha256: "28fcf289b240895d369228eada1990c41f1d1f5861eb6a4dd1211567dae6d27e",
  scriptSourceUrl:
    "https://github.com/yanceng305-collab/vllm-ascend-model-performance-control/blob/bd32daf9cf1d8671d79df998740b15b11352a317/docs/vllm-ascend-performance/models/glm-5.2-w8a8/scripts/start-server-baseline.sh#L33-L42",
  correctionDocUrl:
    "https://github.com/yanceng305-collab/vllm-ascend-model-performance-control/blob/bd32daf9cf1d8671d79df998740b15b11352a317/docs/vllm-ascend-performance/models/glm-5.2-w8a8/results/CORRECTION-SUPPLEMENT-BASELINE-EVIDENCE-run-20260902-140958.md",
  upstreamRuntimeNote:
    "上游作者运行镜像为 vLLM 0.24.0+empty（A3 8 物理卡 / 16 逻辑设备）；工作台显式迁移到 v0.30.0 规则集推演。",
});

const FULL_INDEXER_LAYERS = new Set<number>([
  0, 1, 2, 6, 10, 14, 18, 22, 26, 30, 34, 38, 42, 46, 50, 54, 58, 62, 66, 70, 74,
]);

export const GLM52_RAW_CONFIG = Object.freeze({
  architectures: ["GlmMoeDsaForCausalLM"],
  attention_bias: false,
  attention_dropout: 0.0,
  dtype: "bfloat16",
  eos_token_id: [154820, 154827, 154829],
  ep_size: 1,
  first_k_dense_replace: 3,
  head_dim: 192,
  hidden_act: "silu",
  hidden_size: 6144,
  index_head_dim: 128,
  index_n_heads: 32,
  index_share_for_mtp_iteration: true,
  index_skip_topk_offset: 3,
  index_topk: 2048,
  index_topk_freq: 4,
  index_topk_pattern: null,
  indexer_rope_interleave: true,
  indexer_types: Array.from({ length: 78 }, (_, i) => (FULL_INDEXER_LAYERS.has(i) ? "full" : "shared")),
  initializer_range: 0.02,
  intermediate_size: 12288,
  kv_lora_rank: 512,
  max_position_embeddings: 1048576,
  mlp_layer_types: Array.from({ length: 78 }, (_, i) => (i < 3 ? "dense" : "sparse")),
  model_type: "glm_moe_dsa",
  moe_intermediate_size: 2048,
  moe_layer_freq: 1,
  n_group: 1,
  n_routed_experts: 256,
  n_shared_experts: 1,
  norm_topk_prob: true,
  num_attention_heads: 64,
  num_experts_per_tok: 8,
  num_hidden_layers: 78,
  num_key_value_heads: 64,
  num_nextn_predict_layers: 1,
  pad_token_id: 154820,
  pretraining_tp: 1,
  q_lora_rank: 2048,
  qk_head_dim: 256,
  qk_nope_head_dim: 192,
  qk_rope_head_dim: 64,
  rms_norm_eps: 1e-5,
  rope_interleave: true,
  rope_parameters: {
    rope_theta: 8000000,
    rope_type: "default",
  },
  routed_scaling_factor: 2.5,
  scoring_func: "sigmoid",
  tie_word_embeddings: false,
  topk_group: 1,
  topk_method: "noaux_tc",
  transformers_version: "5.12.0",
  use_cache: true,
  v_head_dim: 256,
  vocab_size: 154880,
});

export const GLM52_RAW_CONFIG_JSON: string = JSON.stringify(GLM52_RAW_CONFIG, null, 2);

function buildGlm52QuantPrecisionMap(): QuantPrecisionMap {
  const layers: Record<number, QuantLayerPrecisionEntry> = {};
  const sparseIndexer: Record<number, { readonly projection?: QuantPrecisionToken }> = {};
  const floatFallbackLayers: number[] = [];

  const denseModules: Partial<Record<QuantModuleRole, QuantPrecisionToken>> = {
    q_a_proj: "W8A8",
    q_b_proj: "W8A8",
    kv_a_proj_with_mqa: "W8A8",
    kv_b_proj: "FLOAT",
    o_proj: "W8A8",
    indexer: "FLOAT",
    "mlp.gate_proj": "W8A8_DYNAMIC",
    "mlp.down_proj": "W8A8_DYNAMIC",
    "mlp.up_proj": "W8A8_DYNAMIC",
  };

  const moeBaseModules: Partial<Record<QuantModuleRole, QuantPrecisionToken>> = {
    q_a_proj: "W8A8",
    q_b_proj: "W8A8",
    kv_a_proj_with_mqa: "W8A8",
    kv_b_proj: "FLOAT",
    o_proj: "W8A8",
    "mlp.router": "FLOAT",
    "shared_experts.gate_proj": "W8A8_DYNAMIC",
    "shared_experts.down_proj": "W8A8_DYNAMIC",
    "shared_experts.up_proj": "W8A8_DYNAMIC",
    experts: "W8A8_DYNAMIC",
    shared_experts: "W8A8_DYNAMIC",
  };

  for (let i = 0; i <= 78; i++) {
    floatFallbackLayers.push(i);
    if (i < 3) {
      sparseIndexer[i] = { projection: "W8A8" };
      layers[i] = {
        layerIndex: i,
        modules: { ...denseModules },
        quantizedCount: 8,
        floatCount: 4,
        floatFraction: 4 / 12,
      };
    } else if (i < 78) {
      const hasFullIndexer = FULL_INDEXER_LAYERS.has(i);
      if (hasFullIndexer) sparseIndexer[i] = { projection: "W8A8" };
      layers[i] = {
        layerIndex: i,
        modules: hasFullIndexer ? { ...moeBaseModules, indexer: "FLOAT" } : { ...moeBaseModules },
        expertLayout: { span: 256, complete: true },
        expertPrecisionCounts: { W8A8_DYNAMIC: 768 },
        expertTotalCount: 768,
        sharedExpertPrecisionCounts: { W8A8_DYNAMIC: 3 },
        sharedExpertTotalCount: 3,
        quantizedCount: hasFullIndexer ? 776 : 775,
        floatCount: hasFullIndexer ? 5 : 2,
        floatFraction: hasFullIndexer ? 5 / 781 : 2 / 777,
      };
    } else {
      sparseIndexer[78] = { projection: "FLOAT" };
      layers[78] = {
        layerIndex: 78,
        modules: {
          q_a_proj: "FLOAT",
          q_b_proj: "FLOAT",
          kv_a_proj_with_mqa: "FLOAT",
          kv_b_proj: "FLOAT",
          o_proj: "FLOAT",
          indexer: "FLOAT",
          "mlp.router": "FLOAT",
          "shared_experts.gate_proj": "FLOAT",
          "shared_experts.down_proj": "FLOAT",
          "shared_experts.up_proj": "FLOAT",
          "shared_head.head": "FLOAT",
          eh_proj: "FLOAT",
          experts: "FLOAT",
          shared_experts: "FLOAT",
        },
        expertLayout: { span: 256, complete: true },
        expertPrecisionCounts: { FLOAT: 768 },
        expertTotalCount: 768,
        sharedExpertPrecisionCounts: { FLOAT: 3 },
        sharedExpertTotalCount: 3,
        quantizedCount: 0,
        floatCount: 783,
        floatFraction: 1,
      };
    }
  }

  return Object.freeze({
    modelQuantType: "W8A8",
    groupSize: 0,
    rotation: true,
    topLevel: { embed_tokens: "FLOAT", lm_head: "FLOAT" },
    sparseIndexer,
    layers,
    mappedLayerCount: 79,
    mappedModuleCount: 59168,
    floatModuleCount: 1001,
    quantizedModuleCount: 58167,
    floatFallbackLayers,
    fullyFloatLayers: [78],
    quantTokens: ["W8A8", "W8A8_DYNAMIC"],
    summary: "已解析 79 层 / 59168 个模块精度（量化 58167，保留浮点 1001，涉及 79 层）",
  });
}

export const GLM52_QUANT_PRECISION_MAP: QuantPrecisionMap = buildGlm52QuantPrecisionMap();

export const GLM52_QUANT_HINT = Object.freeze({
  suggestedPrecision: "w8a8_dynamic" as const,
  quantizedModuleCount: 58167,
  floatModuleCount: 1001,
  mixedPrecisionNote:
    "检测到混合精度量化描述（W8A8 / W8A8_DYNAMIC）：58167 个量化条目 + 1001 个保留浮点条目（如 lm_head/router/首尾敏感层）；实际权重会略高于纯全量化估算。",
  precisionMap: GLM52_QUANT_PRECISION_MAP,
});

export const GLM52_MODEL_SPEC: ModelSpec = (() => {
  const parsed = parseHfConfig(GLM52_RAW_CONFIG, { name: "GLM-5.2" });
  if (!parsed.unrecognized.includes("rope_interleave")) {
    return {
      ...parsed,
      unrecognized: [...parsed.unrecognized, "rope_interleave"],
    };
  }
  return parsed;
})();

export const GLM52_BASELINE_SCRIPT = `#!/usr/bin/env bash
# GLM-5.2-W8A8 Server Launch (Baseline)
set -euo pipefail

export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15

MODEL="/models/GLM-5.2-w8a8"
LOG_FILE="\${LOG_FILE:-glm52_w8a8.log}"

nohup vllm serve "$MODEL" \\
  --tensor-parallel-size 16 \\
  --max-model-len 70000 \\
  --gpu-memory-utilization 0.9 \\
  --quantization ascend \\
  --trust-remote-code \\
  --no-enable-prefix-caching \\
  --no-enable-log-requests \\
  --compilation-config '{"cudagraph_mode": "FULL_DECODE_ONLY"}' \\
  > "$LOG_FILE" 2>&1 &
`;

export const GLM52_SYNTHETIC_JOBS: readonly Job[] = Object.freeze([
  { arrivalMs: 0, input: 4096, output: 128 },
  { arrivalMs: 17, input: 1024, output: 192 },
  { arrivalMs: 34, input: 3072, output: 96 },
  { arrivalMs: 51, input: 512, output: 160 },
  { arrivalMs: 68, input: 6144, output: 64 },
  { arrivalMs: 85, input: 1536, output: 224 },
  { arrivalMs: 420, input: 2048, output: 80 },
  { arrivalMs: 437, input: 768, output: 128 },
  { arrivalMs: 454, input: 4608, output: 192 },
  { arrivalMs: 471, input: 4096, output: 96 },
  { arrivalMs: 488, input: 1024, output: 160 },
  { arrivalMs: 505, input: 3072, output: 64 },
  { arrivalMs: 840, input: 512, output: 224 },
  { arrivalMs: 857, input: 6144, output: 80 },
  { arrivalMs: 874, input: 1536, output: 128 },
  { arrivalMs: 891, input: 2048, output: 192 },
  { arrivalMs: 908, input: 768, output: 96 },
  { arrivalMs: 925, input: 4608, output: 160 },
  { arrivalMs: 1260, input: 4096, output: 64 },
  { arrivalMs: 1277, input: 1024, output: 224 },
  { arrivalMs: 1294, input: 3072, output: 80 },
  { arrivalMs: 1311, input: 512, output: 128 },
  { arrivalMs: 1328, input: 6144, output: 192 },
  { arrivalMs: 1345, input: 1536, output: 96 },
  { arrivalMs: 1680, input: 2048, output: 160 },
  { arrivalMs: 1697, input: 768, output: 64 },
  { arrivalMs: 1714, input: 4608, output: 224 },
  { arrivalMs: 1731, input: 4096, output: 80 },
  { arrivalMs: 1748, input: 1024, output: 128 },
  { arrivalMs: 1765, input: 3072, output: 192 },
  { arrivalMs: 2100, input: 512, output: 96 },
  { arrivalMs: 2117, input: 6144, output: 160 },
  { arrivalMs: 2134, input: 1536, output: 64 },
  { arrivalMs: 2151, input: 2048, output: 224 },
  { arrivalMs: 2168, input: 768, output: 80 },
  { arrivalMs: 2185, input: 4608, output: 128 },
]);

export const GLM52_SYNTHETIC_TRACE_CSV: string = [
  "arrivalMs,input,output",
  ...GLM52_SYNTHETIC_JOBS.map((j) => `${j.arrivalMs},${j.input},${j.output}`),
].join("\n");

export const GLM52_ARCHIVED_SAMPLES: readonly Glm52ArchivedBenchmarkSample[] = Object.freeze([
  {
    run: 2,
    input: 1024,
    output: 1024,
    clients: 64,
    requests: 256,
    ttftMs: 21641.42,
    tpotMs: 153.47,
    durationSeconds: 776.54,
    outputTps: 337.58,
    totalTps: 675.16,
    member: "run-20260902-140958/1K/run2.log",
  },
  {
    run: 3,
    input: 1024,
    output: 1024,
    clients: 64,
    requests: 256,
    ttftMs: 21568.65,
    tpotMs: 152.64,
    durationSeconds: 772.33,
    outputTps: 339.42,
    totalTps: 678.84,
    member: "run-20260902-140958/1K/run3.log",
  },
  {
    run: 4,
    input: 1024,
    output: 1024,
    clients: 64,
    requests: 256,
    ttftMs: 21618.7,
    tpotMs: 153.5,
    durationSeconds: 775.81,
    outputTps: 337.9,
    totalTps: 675.79,
    member: "run-20260902-140958/1K/run4.log",
  },
  {
    run: 2,
    input: 4096,
    output: 1024,
    clients: 64,
    requests: 256,
    ttftMs: 261516.86,
    tpotMs: 97.67,
    durationSeconds: 1597.23,
    outputTps: 164.12,
    totalTps: 820.62,
    member: "run-20260902-140958/4K/run2.log",
  },
  {
    run: 2,
    input: 16384,
    output: 1024,
    clients: 64,
    requests: 256,
    ttftMs: 963411.91,
    tpotMs: 64.5,
    durationSeconds: 4657.11,
    outputTps: 56.29,
    totalTps: 956.91,
    member: "run-20260902-140958/16K/run2.log",
  },
  {
    run: 2,
    input: 65536,
    output: 1024,
    clients: 64,
    requests: 256,
    ttftMs: 3982603.58,
    tpotMs: 44.42,
    durationSeconds: 18372.35,
    outputTps: 14.27,
    totalTps: 927.45,
    member: "run-20260902-140958/64K/run2.log",
  },
]);
