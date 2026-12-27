import type { CudaGraphMode, RuleVersion } from "../../rules/types";
import { linearStateBytesPerSeqLayer, mlaSlotBytes } from "../analyze";
import { hybridBlockSize, linearShards, sharedStatePool } from "../hybridCache";
import { parseHfConfig } from "../parseHfConfig";
import { computePpLayerRange } from "../placement";
import { getPresetSpec, MODEL_PRESETS } from "../presets";
import { findSnapshot, requireSnapshot, snapshots } from "../presets/snapshots";
import type { LayerSpec, MlpSpec, ModelSpec } from "../types";
import type {
  AscendCalcCardSpec,
  DeployPlanInput,
  KvCacheDtype,
  Wave3ModelGateResult,
  Wave4Feature,
  WeightPrecision,
} from "./types";

export const STANDALONE_DRAFT_METHODS: ReadonlySet<string> = new Set([
  "draft_model",
  "eagle",
  "eagle3",
  "dflash",
  "dflash2",
  "dspark",
  "medusa",
  "mlp_speculator",
]);

export function isExplicitMtpMethod(method: string | undefined): boolean {
  if (!method) return false;
  const m = method.trim().toLowerCase();
  return m === "mtp" || m === "deepseek_mtp" || m === "glm5_next_mtp" || m.endsWith("_mtp");
}

export function isExplicitDsparkMethod(method: string | undefined): boolean {
  if (!method) return false;
  return method.trim().toLowerCase() === "dspark";
}

export function isStandaloneDraftMethod(method: string | undefined): boolean {
  if (!method) return false;
  return STANDALONE_DRAFT_METHODS.has(method.trim().toLowerCase());
}

export interface Wave4DemoPreset {
  id:
    | "deepseek-v3-mla"
    | "deepseek-v4-1-flash"
    | "glm-5-3-flash"
    | "hybrid-kda-gqa"
    | "csa2-sparse-mla"
    | "engram-conditional";
  label: string;
  shortLabel: string;
  features: readonly Wave4Feature[];
  recommendedTp: number;
  recommendedPp: number;
  recommendedDp: number;
  recommendedEnableEp: boolean;
  recommendedPrecision: WeightPrecision;
  config: Record<string, unknown>;
}

export const WAVE4_DEMO_PRESETS: readonly Wave4DemoPreset[] = [
  {
    id: "deepseek-v3-mla",
    label: "DeepSeek-V3 配置快照",
    shortLabel: "DeepSeek-V3 MLA",
    features: ["MLA"],
    recommendedTp: 8,
    recommendedPp: 2,
    recommendedDp: 1,
    recommendedEnableEp: true,
    recommendedPrecision: "w8a8_dynamic",
    config: requireSnapshot("deepseek-v3-mla").raw,
  },
  {
    id: "hybrid-kda-gqa",
    label: "混合 KDA + GQA 预设样例",
    shortLabel: "混合 KDA + GQA (3:1)",
    features: ["KDA"],
    recommendedTp: 2,
    recommendedPp: 1,
    recommendedDp: 1,
    recommendedEnableEp: false,
    recommendedPrecision: "bf16",
    config: {
      model_type: "kimi_linear",
      architectures: ["KimiLinearForCausalLM"],
      hidden_size: 4096,
      num_hidden_layers: 32,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      intermediate_size: 14336,
      linear_kda: true,
      linear_num_key_heads: 32,
      linear_num_value_heads: 32,
      linear_key_head_dim: 128,
      linear_value_head_dim: 128,
      linear_conv_kernel_dim: 4,
      layer_types: ["linear_kda", "linear_kda", "linear_kda", "full_attention"],
      vocab_size: 151936,
      max_position_embeddings: 131072,
      torch_dtype: "bfloat16",
    },
  },
  {
    id: "csa2-sparse-mla",
    label: "CSA2 稀疏索引样例",
    shortLabel: "CSA2 / DSA 稀疏索引",
    features: ["CSA2", "MLA"],
    recommendedTp: 8,
    recommendedPp: 2,
    recommendedDp: 1,
    recommendedEnableEp: true,
    recommendedPrecision: "w8a8_dynamic",
    config: {
      model_type: "deepseek_v4",
      architectures: ["DeepseekV4ForCausalLM"],
      hidden_size: 7168,
      num_hidden_layers: 61,
      num_attention_heads: 128,
      kv_lora_rank: 512,
      q_lora_rank: 1536,
      qk_nope_head_dim: 128,
      qk_rope_head_dim: 64,
      v_head_dim: 128,
      uses_sfa_sparse: true,
      index_topk: 2048,
      index_head_dim: 128,
      index_n_heads: 64,
      indexer_kv_dtype: "int8",
      intermediate_size: 18432,
      moe_intermediate_size: 2048,
      n_routed_experts: 256,
      num_experts_per_tok: 8,
      n_shared_experts: 1,
      first_k_dense_replace: 3,
      num_nextn_predict_layers: 1,
      vocab_size: 129280,
      max_position_embeddings: 163840,
      torch_dtype: "bfloat16",
    },
  },
  {
    id: "engram-conditional",
    label: "Engram 条件记忆样例",
    shortLabel: "Engram 条件记忆",
    features: ["Engram"],
    recommendedTp: 2,
    recommendedPp: 1,
    recommendedDp: 2,
    recommendedEnableEp: false,
    recommendedPrecision: "bf16",
    config: {
      model_type: "qwen3",
      architectures: ["Qwen3EngramForCausalLM"],
      hidden_size: 4096,
      num_hidden_layers: 36,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      intermediate_size: 12288,
      vocab_size: 151936,
      use_engram: true,
      engram_vocab_size: 1292800,
      engram_hidden_size: 1280,
      engram_layers: [1, 15],
      engram_dp_shared_memory: true,
      max_position_embeddings: 40960,
      torch_dtype: "bfloat16",
    },
  },
  {
    id: "deepseek-v4-1-flash",
    label: "DeepSeek-V4.1-Flash 配置快照",
    shortLabel: "DeepSeek-V4.1-Flash",
    features: ["CSA2", "Engram"],
    recommendedTp: 4,
    recommendedPp: 1,
    recommendedDp: 4,
    recommendedEnableEp: true,
    recommendedPrecision: "w4a8",
    config: requireSnapshot("deepseek-v4-1-flash").raw,
  },
  {
    id: "glm-5-3-flash",
    label: "GLM-5.3-Flash 配置快照",
    shortLabel: "GLM-5.3-Flash",
    features: ["MLA", "CSA2", "KDA"],
    recommendedTp: 8,
    recommendedPp: 1,
    recommendedDp: 2,
    recommendedEnableEp: true,
    recommendedPrecision: "w8a8_dynamic",
    config: requireSnapshot("glm-5-3-flash").raw,
  },
];

export function extractWave4FeaturesFromSpec(spec: ModelSpec): Wave4Feature[] {
  const features: Wave4Feature[] = [];
  const hasCsa2 = spec.layers.some((l) => l.attention.kind === "dsa");
  const hasMla = spec.layers.some(
    (l) => l.attention.kind === "mla" || (l.attention.kind === "dsa" && l.attention.kvLoraRank !== undefined),
  );
  const hasKda = spec.layers.some((l) => l.attention.kind === "linear_kda");
  const hasEngram = Boolean(spec.engram?.enabled);
  if (hasMla) features.push("MLA");
  if (hasCsa2) features.push("CSA2");
  if (hasKda) features.push("KDA");
  if (hasEngram) features.push("Engram");
  return features;
}

export function findPresetCaseInsensitive(token: string) {
  const norm = token.trim().toLowerCase();
  if (!norm) return undefined;
  return MODEL_PRESETS.find(
    (p) =>
      p.id.toLowerCase() === norm ||
      p.name.toLowerCase() === norm ||
      p.hfRepo.toLowerCase() === norm ||
      p.id.toLowerCase().replace(/[^a-z0-9]/g, "") === norm.replace(/[^a-z0-9]/g, ""),
  );
}

export function findWave4DemoPreset(token: string): Wave4DemoPreset | undefined {
  const norm = token.trim().toLowerCase();
  if (!norm) return undefined;
  const alnum = norm.replace(/[^a-z0-9]/g, "");
  return WAVE4_DEMO_PRESETS.find(
    (p) =>
      p.id.toLowerCase() === norm ||
      p.shortLabel.toLowerCase() === norm ||
      p.label.toLowerCase() === norm ||
      p.id.toLowerCase().replace(/[^a-z0-9]/g, "") === alnum ||
      p.shortLabel.toLowerCase().replace(/[^a-z0-9]/g, "") === alnum,
  );
}

export function evaluateWave3ModelGate(presetIdOrRawConfig: string | unknown): Wave3ModelGateResult {
  if (typeof presetIdOrRawConfig === "string") {
    const trimmed = presetIdOrRawConfig.trim();
    if (!trimmed) {
      return { ok: false, error: "请输入内置模型预设名称或 HuggingFace config.json 内容。" };
    }
    const preset = findSnapshot(trimmed) ?? findPresetCaseInsensitive(trimmed);
    if (preset) {
      const spec = getPresetSpec(preset.id);
      return {
        ok: true,
        supportedInWave3: true,
        spec,
        sourceKind: "preset",
        presetId: preset.id,
        wave4Features: extractWave4FeaturesFromSpec(spec),
      };
    }
    const wave4Preset = findWave4DemoPreset(trimmed);
    if (wave4Preset) {
      const spec = findSnapshot(wave4Preset.id)
        ? getPresetSpec(wave4Preset.id)
        : parseHfConfig(wave4Preset.config, {
            id: wave4Preset.id,
            name: wave4Preset.shortLabel,
          });
      return {
        ok: true,
        supportedInWave3: true,
        spec,
        sourceKind: "preset",
        presetId: wave4Preset.id,
        wave4Features: extractWave4FeaturesFromSpec(spec),
      };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      const presetNames = snapshots.map((p) => p.name).join(" / ");
      return {
        ok: false,
        error: `未匹配到内置预设（支持 ${presetNames}），且输入不是合法的 JSON 格式。`,
      };
    }
    return evaluateWave3ModelGate(parsed);
  }

  if (!presetIdOrRawConfig || typeof presetIdOrRawConfig !== "object" || Array.isArray(presetIdOrRawConfig)) {
    return { ok: false, error: "config.json 必须是 JSON 对象（键值对结构）。" };
  }

  const obj = presetIdOrRawConfig as Record<string, unknown>;
  try {
    const spec = parseHfConfig(obj);
    const wave4Features = extractWave4FeaturesFromSpec(spec);
    return {
      ok: true,
      supportedInWave3: true,
      spec,
      sourceKind: "custom-json",
      wave4Features,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "解析 config.json 失败。",
    };
  }
}

// ─── Stage 3/4/5 内部算子 ────────────────────────────────────────────────────

export function isModelSpec(v: unknown): v is ModelSpec {
  return (
    !!v &&
    typeof v === "object" &&
    "layers" in v &&
    Array.isArray((v as ModelSpec).layers) &&
    typeof (v as ModelSpec).hidden === "number" &&
    typeof (v as ModelSpec).numLayers === "number"
  );
}

export function getMoeInfo(spec: ModelSpec): {
  isMoe: boolean;
  numExperts: number;
  topK: number;
  moeIntermediate: number;
  numSharedExperts: number;
  sharedIntermediate: number;
  moeLayerCount: number;
} {
  let moeLayerCount = 0;
  let firstMoe: Extract<MlpSpec, { kind: "moe" }> | null = null;
  for (const layer of spec.layers) {
    if (layer.mlp.kind === "moe") {
      moeLayerCount += 1;
      if (!firstMoe) firstMoe = layer.mlp;
    }
  }
  if (!firstMoe) {
    return {
      isMoe: false,
      numExperts: 0,
      topK: 0,
      moeIntermediate: 0,
      numSharedExperts: 0,
      sharedIntermediate: 0,
      moeLayerCount: 0,
    };
  }
  return {
    isMoe: true,
    numExperts: firstMoe.numExperts,
    topK: firstMoe.topK,
    moeIntermediate: firstMoe.moeIntermediate,
    numSharedExperts: firstMoe.numSharedExperts,
    sharedIntermediate: firstMoe.sharedIntermediate,
    moeLayerCount,
  };
}

export interface ContiguousPpStage {
  stageIndex: number;
  stageCount: number;
  layers: readonly LayerSpec[];
}

export function getContiguousPpStages(spec: ModelSpec, ppSize: number): readonly ContiguousPpStage[] {
  const safePp = Math.max(1, ppSize);
  if (safePp <= 1 || spec.layers.length <= 1) {
    return [{ stageIndex: 0, stageCount: 1, layers: spec.layers }];
  }
  const effectiveStages = Math.min(safePp, spec.layers.length);
  return Array.from({ length: effectiveStages }, (_, stageIndex) => {
    const { startLayer, endLayer } = computePpLayerRange(spec.layers.length, effectiveStages, stageIndex);
    return { stageIndex, stageCount: effectiveStages, layers: spec.layers.slice(startLayer, endLayer + 1) };
  });
}

export function isGlmKpoolHybridSpec(spec: ModelSpec): boolean {
  return (
    spec.layers.some((l) => l.attention.kind === "linear_kda") &&
    spec.layers.some(
      (l) =>
        l.attention.kind === "dsa" &&
        l.attention.kvLoraRank !== undefined &&
        (l.attention.indexKpool ?? 1) > 1,
    ) &&
    spec.layers.every((l) => l.attention.kind === "linear_kda" || l.attention.kvLoraRank !== undefined)
  );
}

export function isMtpOrDsparkSpeculativeMethod(speculativeMethod?: string | undefined): boolean {
  if (!speculativeMethod) return true;
  const m = speculativeMethod.trim().toLowerCase();
  return m === "mtp" || m === "deepseek_mtp" || m === "glm5_next_mtp" || m === "dspark";
}

export function usesModelMtpDraftLayers(
  spec: ModelSpec,
  numSpecTokens: number,
  speculativeMethod?: string | undefined,
): boolean {
  if (Math.round(numSpecTokens) <= 0 || spec.numMtpLayers <= 0) return false;
  return isMtpOrDsparkSpeculativeMethod(speculativeMethod);
}

export function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return Math.max(1, x);
}

export function lcmInt(a: number, b: number): number {
  return Math.round((Math.abs(Math.trunc(a)) / gcdInt(a, b)) * Math.abs(Math.trunc(b)));
}

export function resolveEffectiveBlockSizeForTopology(params: {
  version: RuleVersion;
  pcpSize: number;
  spec: ModelSpec;
  kvCacheDtype: KvCacheDtype;
  kvElemBytes: number;
  requestedBlockSize: number;
  userSpecifiedBlockSize: boolean;
  tpSize: number;
  numSpecTokens: number;
}): number {
  const {
    spec,
    kvCacheDtype,
    kvElemBytes,
    requestedBlockSize,
    userSpecifiedBlockSize,
    tpSize,
    numSpecTokens,
  } = params;
  const baseBlockSize =
    kvCacheDtype === "mxfp8" && requestedBlockSize % 512 !== 0 && !userSpecifiedBlockSize
      ? 512
      : requestedBlockSize;
  const stateShards = linearShards(spec, params.version, tpSize, params.pcpSize);
  if (sharedStatePool(spec))
    return hybridBlockSize(spec, tpSize, numSpecTokens, baseBlockSize, kvElemBytes, stateShards);
  if (!isGlmKpoolHybridSpec(spec)) {
    return baseBlockSize;
  }
  const globalMla = spec.layers.find((l) => l.attention.kind !== "linear_kda")!.attention;
  const globalLin = spec.layers.find((l) => l.attention.kind === "linear_kda")!.attention;
  const kpool = Math.max(2, globalMla.indexKpool ?? 4);
  const minKernelAlign = kvCacheDtype === "int8" ? lcmInt(128, kpool * 16) : 128;
  const kernelAlign = Math.max(minKernelAlign, baseBlockSize);
  const mlaLatentPerTok = Math.max(1, mlaSlotBytes(globalMla, kvElemBytes));
  const mambaPageSize = linearStateBytesPerSeqLayer(globalLin, stateShards, numSpecTokens).singleBlockBytes;
  const alignedHybridBlockSize = kernelAlign * Math.ceil(mambaPageSize / (kernelAlign * mlaLatentPerTok));
  return Math.max(baseBlockSize, alignedHybridBlockSize);
}

export function buildRelatedWikiIds(params: {
  card: AscendCalcCardSpec;
  isMoe: boolean;
  hasMla: boolean;
  hasCsa2: boolean;
  hasKda: boolean;
  hasEngram: boolean;
  weightPrecision: WeightPrecision;
  kvCacheDtype: KvCacheDtype;
  tpSize: number;
  ppSize: number;
  dpSize: number;
  pcpSize: number;
  dcpSize: number;
  worldSize: number;
  enforceEager: boolean;
  cudagraphMode: CudaGraphMode;
}): string[] {
  const ids = new Set<string>([
    "hf-model-anatomy",
    "kv-cache-memory-profiling",
    "roofline-and-metrics",
    "hardware-devices",
  ]);
  if (params.hasMla) {
    ids.add("mla");
    ids.add("kv-cache-spec");
  }
  if (params.hasCsa2) {
    ids.add("sparse-attention");
    ids.add("kv-cache-spec");
  }
  if (params.hasKda) {
    ids.add("linear-attention");
    ids.add("kv-cache-spec");
  }
  if (params.hasEngram) {
    ids.add("engram-conditional-memory");
    ids.add("ascend-model-onboarding");
    ids.add("kv-cache-spec");
  }
  if (params.isMoe) {
    ids.add("moe");
    ids.add("expert-parallel");
  }
  if (params.tpSize > 1) ids.add("tensor-parallel");
  if (params.ppSize > 1) ids.add("pipeline-parallel");
  if (params.dpSize > 1) ids.add("data-parallel");
  if (params.dcpSize > 1 || params.pcpSize > 1) ids.add("context-parallel");
  if (params.weightPrecision !== "bf16" && params.weightPrecision !== "fp16") {
    ids.add("quantization");
    ids.add("low-precision-formats");
  }
  if (params.kvCacheDtype !== "auto") ids.add("kv-cache-quantization");
  if (params.card.family === "A5") ids.add("ascend-950-architecture");
  if (params.worldSize > 1) ids.add("hccl-buffer");
  if (!params.enforceEager && params.cudagraphMode !== "NONE" && params.card.supportsNpugraphEx) {
    ids.add("acl-graph");
  }
  return Array.from(ids);
}

export interface MinCardsRecommendation {
  minCards: number | null;
  recommendedTp: number | null;
  recommendedPp: number | null;
  recommendedDp: number | null;
  recommendedPcp: number | null;
  recommendedDcp: number | null;
  recommendedEnableEp: boolean;
  feasible: boolean;
  unsolvable: boolean;
}

export function shouldAutoDeriveEngramDpSharedMemory(params: {
  spec: ModelSpec;
  version: RuleVersion;
  engramCpuOffload: boolean;
  useV2ModelRunner: boolean;
  dpSize: number;
  pcpSize: number;
}): boolean {
  // v0.30.0@c09d3e20 derives dp_shared_memory=True whenever MRV2 && (DP>1 || PCP>1) without checking cpu_offload;
  // main@8d6180e2 (and rfork tracking main) requires cpu_offload=True before auto-deriving.
  return Boolean(
    params.spec.engram?.enabled &&
      (params.version === "v0.30.0" || params.engramCpuOffload) &&
      !params.spec.engram.dpSharedMemory &&
      params.useV2ModelRunner &&
      (params.dpSize > 1 || params.pcpSize > 1),
  );
}

export function resolveSpecWithSource(model: DeployPlanInput["model"]): {
  spec: ModelSpec;
  inferredCustomJson: boolean;
} {
  if (isModelSpec(model)) return { spec: model, inferredCustomJson: false };
  const gate = evaluateWave3ModelGate(model);
  if (!gate.ok) throw new Error(gate.error);
  if (!gate.supportedInWave3) throw new Error(gate.reason);
  return { spec: gate.spec, inferredCustomJson: gate.sourceKind === "custom-json" };
}

export function resolveSpecOrThrow(model: DeployPlanInput["model"]): ModelSpec {
  return resolveSpecWithSource(model).spec;
}
