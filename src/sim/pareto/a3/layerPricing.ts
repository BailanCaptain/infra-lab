import { fullExpertCoverage } from "../../modelspec/expertLayout";
import { getWeightPrecisionSpec } from "../../modelspec/precisions";
import { type Projection, rankProjections } from "../../modelspec/rankProjections";
import type { LayerSpec, QuantModuleRole } from "../../modelspec/types";
import type { Stack } from "./clockSupport";
import { type Kernel, lookupKernel } from "./kernels";

export interface LinearPrice {
  bytes: number;
  staticQuant: boolean;
}
export type ExpertWeightPrecision = "bf16" | "int8" | "int4";
export type ExpertActivationPrecision = "bf16" | "int8";
export type ExpertFusionPath =
  | "grouped_matmul_swiglu_quant"
  | "grouped_matmul_swiglu_quant_v2"
  | "dequant_situ_quant"
  | "unfused";

export interface ExpertExecution {
  readonly weightPrecision: ExpertWeightPrecision;
  readonly inputActivationPrecision: ExpertActivationPrecision;
  readonly intermediateActivationPrecision: ExpertActivationPrecision;
  readonly activation: string;
  readonly fusionPath: ExpertFusionPath;
  readonly hasFusedKernelFamilyTable: boolean;
  readonly hasGmmKernelFamilyTable: boolean;
}

export type ExpertKernelTimingBasis = "sample" | "interpolation" | "estimate";

export interface ExpertRuntimeTimingEvidence {
  readonly gateUp: ExpertKernelTimingBasis;
  readonly activation?: ExpertKernelTimingBasis;
  readonly activationQuant?: ExpertKernelTimingBasis;
  readonly down: ExpertKernelTimingBasis;
  /** True when every executed expert kernel resolves from a measured curve (sample or narrow interpolation) rather than roofline estimate. */
  readonly allKernelsHit: boolean;
}

export function resolveExpertExecution(
  expertBytes: number,
  activation: string,
  weightNzMode?: number,
): ExpertExecution {
  const act = activation.toLowerCase();
  const nz = weightNzMode !== 0;
  if (expertBytes === 2) {
    return Object.freeze({
      weightPrecision: "bf16",
      inputActivationPrecision: "bf16",
      intermediateActivationPrecision: "bf16",
      activation: act,
      fusionPath: "unfused",
      hasFusedKernelFamilyTable: false,
      hasGmmKernelFamilyTable: false,
    });
  }
  if (expertBytes === 1) {
    const fused = act === "silu" && nz;
    return Object.freeze({
      weightPrecision: "int8",
      inputActivationPrecision: "int8",
      intermediateActivationPrecision: "int8",
      activation: act,
      fusionPath: fused ? "grouped_matmul_swiglu_quant" : "unfused",
      hasFusedKernelFamilyTable: fused,
      hasGmmKernelFamilyTable: nz,
    });
  }
  if (expertBytes === 0.5) {
    const fusionPath =
      act === "silu" ? "grouped_matmul_swiglu_quant_v2" : act === "situ" ? "dequant_situ_quant" : "unfused";
    return Object.freeze({
      weightPrecision: "int4",
      inputActivationPrecision: "int8",
      intermediateActivationPrecision: "int8",
      activation: act,
      fusionPath,
      hasFusedKernelFamilyTable: false,
      hasGmmKernelFamilyTable: nz,
    });
  }
  throw Error(`不支持的专家权重精度字节数 ${expertBytes}`);
}

function resolveKernelBasis(
  kernel: Kernel | undefined,
  dims: readonly number[],
  rows: number,
): ExpertKernelTimingBasis {
  const hit = kernel ? lookupKernel(kernel, dims, rows) : undefined;
  return hit ? (hit.lower === hit.upper ? "sample" : "interpolation") : "estimate";
}

export function resolveExpertRuntimeTimingEvidence(
  expert: ExpertExecution,
  routedHidden: number,
  width: number,
  slots: number,
  routedRows: number,
  weightNzMode?: number,
): ExpertRuntimeTimingEvidence {
  const use = routedRows >= 128 * slots && weightNzMode !== 0 && expert.hasGmmKernelFamilyTable;
  const fused =
    expert.fusionPath === "grouped_matmul_swiglu_quant" ||
    expert.fusionPath === "grouped_matmul_swiglu_quant_v2";
  const both = 2 * width;
  const gateUpKernel =
    use && expert.fusionPath === "grouped_matmul_swiglu_quant"
      ? "swiglu8"
      : use && !fused && expert.weightPrecision === "int4"
        ? "group4"
        : use && !fused && expert.weightPrecision === "int8"
          ? "group8"
          : undefined;
  const downKernel =
    use && expert.weightPrecision === "int8"
      ? "group8"
      : use && expert.weightPrecision === "int4"
        ? "group4"
        : undefined;
  const gateUp = resolveKernelBasis(gateUpKernel, [routedHidden, fused ? width : both, slots], routedRows);
  const down = resolveKernelBasis(downKernel, [width, routedHidden, slots], routedRows);
  if (fused) {
    return Object.freeze({ gateUp, down, allKernelsHit: gateUp !== "estimate" && down !== "estimate" });
  }
  if (expert.fusionPath === "dequant_situ_quant") {
    return Object.freeze({ gateUp, activation: "estimate", down, allKernelsHit: false });
  }
  const activation = resolveKernelBasis(
    expert.activation === "silu" ? "SwiGlu" : undefined,
    [both],
    routedRows,
  );
  if (expert.intermediateActivationPrecision === "int8") {
    const activationQuant = resolveKernelBasis("DynamicQuant", [width], routedRows);
    return Object.freeze({
      gateUp,
      activation,
      activationQuant,
      down,
      allKernelsHit:
        gateUp !== "estimate" &&
        activation !== "estimate" &&
        activationQuant !== "estimate" &&
        down !== "estimate",
    });
  }
  return Object.freeze({
    gateUp,
    activation,
    down,
    allKernelsHit: gateUp !== "estimate" && activation !== "estimate" && down !== "estimate",
  });
}

type Priced = Projection & LinearPrice;
interface Prices {
  layer: LayerSpec;
  count: number;
  layerIndices: number[];
  projections: Priced[];
  up: LinearPrice;
  down: LinearPrice;
  expertBytes: number;
  expert?: ExpertExecution;
}
const cost = (tag: string | undefined) => {
  if (tag === "FLOAT" || tag === "BF16" || tag === "BFLOAT16") return 2;
  if (tag === "W8A8_DYNAMIC" || tag === "W8A8") return 1;
  if (tag === "W4A8_DYNAMIC") return 0.5;
  return undefined;
};

export const UNBOUND_STATIC_W8A8_MOE_ASSUMPTION =
  "未绑定具体量化权重。当前按静态 W8A8 估算，MoE 路由专家和共享专家假设保留 BF16。";

export function pricingAssumptions({
  spec,
  inputSummary: x,
  quantPrecisionMap: map,
}: Stack): readonly string[] {
  if (!map && x.weightPrecision === "w8a8" && spec.layers.some((l) => l.mlp.kind === "moe")) {
    return [UNBOUND_STATIC_W8A8_MOE_ASSUMPTION];
  }
  return [];
}

/** Generate the local GEMMs once, before beginning event simulation.
 * Use the same rank dimensions and ordered precision aliases as capacity.
 * Checkpoint widths take precedence over model-level precision labels. */
export function priceLayers({ spec, inputSummary: x, quantPrecisionMap: map }: Stack): Prices[] {
  const linear = getWeightPrecisionSpec(x.weightPrecision).bytesPerParam;
  const moe = x.weightPrecision === "w8a8" ? 2 : linear;
  const h = spec.hidden;
  const groups = new Map<string, Prices>();
  if (map?.topLevel.lm_head && cost(map.topLevel.lm_head) !== 2) throw Error("尚未覆盖量化输出头");
  const scheduledLayers = spec.executionSchedule
    ? [
        ...spec.layers.slice(0, spec.executionSchedule.prelude),
        ...Array.from({ length: spec.executionSchedule.cycles }, () =>
          spec.layers.slice(
            spec.executionSchedule!.prelude,
            spec.executionSchedule!.prelude + spec.executionSchedule!.loopLayers,
          ),
        ).flat(),
        ...spec.layers.slice(spec.executionSchedule.prelude + spec.executionSchedule.loopLayers),
      ]
    : spec.layers;
  for (const layer of scheduledLayers) {
    const a = layer.attention,
      f = layer.mlp;
    const entry = map?.layers[layer.index];
    if (map && !entry) throw Error(`量化描述缺少第 ${layer.index} 层`);
    if (entry?.expertPrecisionCounts && Object.keys(entry.expertPrecisionCounts).length > 1)
      throw Error("尚未覆盖同层专家使用多种精度的执行成本");
    if (
      f.kind === "moe" &&
      entry &&
      (!entry.expertLayout || !fullExpertCoverage(entry.expertLayout, f.numExperts))
    )
      throw Error(`第 ${layer.index} 层的专家投影描述不完整`);
    if (entry?.sharedExpertPrecisionCounts && Object.keys(entry.sharedExpertPrecisionCounts).length > 1)
      throw Error("尚未覆盖同层共享专家使用多种精度的执行成本");
    if (
      entry?.modules["mlp.router"] &&
      !["FLOAT", "BF16", "BFLOAT16", "FP32", "FLOAT32"].includes(entry.modules["mlp.router"])
    )
      throw Error("缺少量化路由器的执行成本");
    // Reuse skips the whole indexer. The source layer number matters
    // to the graph, but changes neither rank shapes nor execution cost.
    const shape = a.reusedIndexFrom === undefined ? a : { ...a, reusedIndexFrom: true };
    const key = JSON.stringify([shape, f, layer.residualStreams, entry?.modules]);
    const found = groups.get(key);
    if (found) {
      found.count++;
      found.layerIndices.push(layer.index);
      continue;
    }
    function price(roles: readonly QuantModuleRole[], fallback: number) {
      if (!entry) return { bytes: fallback, staticQuant: fallback === 1 && x.weightPrecision === "w8a8" };
      const role = roles.find((r) => entry.modules[r] !== undefined);
      if (!role) throw Error(`第 ${layer.index} 层缺少 ${roles[0]} 的量化描述`);
      const tag = entry.modules[role];
      const b = cost(tag);
      if (!b) throw Error(`回放尚未覆盖模块 ${role} 的 ${tag} 精度`);
      if (tag === "W8A8" && role === "experts") throw Error("尚未覆盖静态 W8A8 路由专家的执行成本");
      return { bytes: b, staticQuant: tag === "W8A8" };
    }
    const expertBytes = f.kind === "moe" ? price(["experts"], moe).bytes : moe;
    const expert = f.kind === "moe" ? resolveExpertExecution(expertBytes, f.act, x.weightNzMode) : undefined;
    const shared = f.kind === "moe";
    const ff = (proj: "gate" | "up" | "down") =>
      shared
        ? f.sharedIntermediate
          ? price([`shared_experts.${proj}_proj`, "shared_experts"], moe)
          : { bytes: moe, staticQuant: false }
        : price(proj === "down" ? ["mlp.down_proj"] : [`mlp.${proj}_proj`, "mlp.gate_up_proj"], linear);
    const up = ff("up"),
      down = ff("down");
    const gate = ff("gate");
    if (up.bytes !== gate.bytes || up.staticQuant !== gate.staticQuant)
      throw Error("合并的 gate/up 投影使用不同精度");
    const { attnProjs, routed } = rankProjections(layer, h, x.tpSize);
    const projections: Priced[] = [];
    const inputs = new Map<string, Priced>();
    const fuse =
      a.linearVariant === "kda"
        ? ["q_proj", "k_proj", "v_proj", "b_proj", "f_a_proj", "g_a_proj"]
        : a.linearVariant === "gdn"
          ? ["q_proj", "k_proj", "v_proj", "linear_z_proj"]
          : a.kvLoraRank
            ? ["q_a_proj", "kv_a_proj_with_mqa"]
            : ["q_proj", "k_proj", "v_proj"];
    for (const p of [...attnProjs, ...routed]) {
      const role = p.roles[0]!;
      const stayFloat = spec.modelType === "glm5_next_text" && role === "kv_b_proj";
      const { bytes, staticQuant } = price(p.roles, stayFloat ? 2 : linear);
      if (stayFloat && bytes !== 2) throw Error("GLM5-Next KV 展开需保留浮点");
      const family = fuse.includes(role)
        ? "qkv"
        : role === "linear_a_proj" || role === "linear_b_proj"
          ? "ba"
          : undefined;
      const combined = family && inputs.get(family);
      if (combined) {
        if (
          combined.bytes !== bytes ||
          combined.staticQuant !== staticQuant ||
          p.out * h !== p.params ||
          combined.out * h !== combined.params
        )
          throw Error("拆分精度或形状无法合并为同一输入投影");
        combined.params += p.params;
        combined.out += p.out;
      } else {
        const item = { ...p, bytes, staticQuant };
        if (family) inputs.set(family, item);
        projections.push(item);
      }
    }
    groups.set(key, {
      layer,
      count: 1,
      layerIndices: [layer.index],
      projections,
      expertBytes,
      ...(expert ? { expert } : {}),
      up,
      down,
    });
  }
  return [...groups.values()];
}
