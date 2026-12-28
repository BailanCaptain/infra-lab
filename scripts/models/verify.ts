import { isDeepStrictEqual } from "node:util";
import { analyzeParams } from "../../src/sim/modelspec/analyze";
import { evaluateDeployPlan } from "../../src/sim/modelspec/deployCalculator";
import { extractStructuralHfConfig } from "../../src/sim/modelspec/extractStructuralHfConfig";
import { buildLayerGraph } from "../../src/sim/modelspec/graph";
import { parseHfConfig } from "../../src/sim/modelspec/parseHfConfig";
import type { ModelSpec } from "../../src/sim/modelspec/types";
import type { Raw } from "./registry";

function structural(spec: ModelSpec) {
  const { source: _source, unrecognized: _unrecognized, ...rest } = spec;
  return rest;
}

// Admission to the built-in catalog is stricter than interactive exploration.
// Explicitly review every new architecture and field with potential shape impact.
const families = new Set([
  "qwen2",
  "qwen3",
  "qwen3_moe",
  "qwen3_next",
  "qwen3_5_text",
  "qwen3_5_moe_text",
  "qwen4_exp_text",
  "qwen4_moe_text",
  "qwen3_vl_text",
  "qwen3_vl_moe_text",
  "kimi_k2",
  "kimi_linear",
  "minimax_m2",
  "minimax_m3_vl",
  "deepseek_v2",
  "deepseek_v3",
  "deepseek_v32",
  "deepseek_v4",
  "deepseek_v41_text",
  "glm5_next_text",
  "glm_moe_dsa",
  "glm_loop_text",
  "hy_v4",
  "hy_v4_flash",
  "mistral_large4_text",
  "minicpm5_moe",
  "llama",
]);
const review = new Set(["partial_rotary_factor", "output_gate_type", "rope_interleave"]);
export function inspectConfig(raw: Raw) {
  const spec = parseHfConfig(raw);
  if (!families.has(spec.modelType)) throw new Error(`尚未验证 ${spec.modelType} 的结构映射`);
  if (spec.modelType === "kimi_linear" && !spec.layers[0]?.attentionResidual)
    throw Error("需要复核 kimi_linear 文本架构");
  const unknown = spec.unrecognized.filter((k) => !review.has(k));
  if (unknown.length) throw new Error(`需要复核未识别字段 ${unknown.join("、")}`);
  const cfg = (raw.text_config ?? raw) as Raw;
  // Interleaved vs split rotation changes component order only.
  if (cfg.rope_interleave !== undefined && typeof cfg.rope_interleave !== "boolean")
    throw new Error("无效 rope_interleave");
  if (
    !spec.layers.some((l) => l.attention.qsa) &&
    cfg.output_gate_type !== undefined &&
    (cfg.output_gate_type !== "swish" || cfg.attn_output_gate !== true)
  )
    throw new Error("需要复核 output_gate_type");
  if (
    cfg.partial_rotary_factor !== undefined &&
    (typeof cfg.partial_rotary_factor !== "number" ||
      cfg.partial_rotary_factor <= 0 ||
      cfg.partial_rotary_factor > 1)
  )
    throw new Error("无效 partial_rotary_factor");
  if (spec.startupConfigErrors?.length)
    throw new Error("存在启动配置错误 " + spec.startupConfigErrors.map((e) => e.id).join(", "));
  const copy = parseHfConfig(extractStructuralHfConfig(raw));
  if (!isDeepStrictEqual(structural(spec), structural(copy))) throw new Error("导出结构与原始配置不一致");
  const params = analyzeParams(spec);
  if (
    !Number.isSafeInteger(params.total) ||
    params.active <= 0 ||
    params.active > params.total ||
    params.perLayer.length !== spec.numLayers
  )
    throw new Error("模型参数量超出有效范围");
  for (const row of params.perLayer) {
    const graph = buildLayerGraph(spec, row.index);
    const seen = new Set<string>();
    for (const op of graph.ops) {
      if (seen.has(op.id) || op.inputs.some((id) => !seen.has(id)))
        throw new Error(`第 ${row.index} 层计算图依赖无效 · ${op.id}`);
      seen.add(op.id);
    }
    const weights = graph.ops.flatMap((op) => op.weights);
    const total = weights.reduce((s, w) => s + w.count, 0);
    const active = weights.reduce((s, w) => s + (w.active ? w.count : 0), 0);
    if (
      total !== row.total ||
      active !== row.active ||
      !Number.isSafeInteger(total) ||
      weights.some((w) => w.count < 0)
    )
      throw new Error(`第 ${row.index} 层权重未守恒`);
  }
  // Intentionally allow OOM on the dry run. This is an accounting invariant, not a recommended launch.
  const plan = evaluateDeployPlan({
    model: spec,
    cardId: "a3-die64g",
    weightPrecision: "bf16",
    tpSize: 1,
    dpSize: 1,
    ppSize: 1,
    enableEp: false,
    weightNzMode: 0,
  });
  const w = plan.weightAnatomy;
  const allocated =
    w.attentionBytes +
    w.denseMlpBytes +
    w.routedExpertBytes +
    w.eplbRedundantBytes +
    w.sharedExpertBytes +
    w.embedLmHeadBytes +
    w.normRouterBytes +
    w.quantScaleBytes +
    w.nzPaddingBytes +
    w.engramNpuBytes +
    w.specDraftBytes;
  if (
    !Number.isFinite(allocated) ||
    allocated <= 0 ||
    Math.abs(allocated - w.totalPointBytes) > 0.01 ||
    plan.stages.some((s) => !Number.isFinite(s.pointEstimateBytes))
  )
    throw new Error("A3 显存分项未守恒");
  return {
    modelType: spec.modelType,
    layers: spec.numLayers,
    total: params.total,
    active: params.active,
    textOnly: !!spec.visionConfigOmitted,
    unrecognized: spec.unrecognized,
    bf16ModeledBytes: w.totalPointBytes + w.engramHostDramBytes - w.nzPaddingBytes,
  };
}
