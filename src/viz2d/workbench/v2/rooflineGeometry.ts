import {
  type AscendCalcCardId,
  type AscendCalcCardSpec,
  type AscendInterconnectTier,
  getAscendCalcCard,
  normalizeAscendCalcCardAlias,
} from "@/sim/modelspec/deployCards";
import type { ExecutionStep, LayerExecutionPlan } from "@/sim/modelspec/layerExecution";
import {
  getWeightPrecisionSpec,
  HIF8_BYTES_PER_ELEM,
  MXFP4_BYTES_PER_ELEM,
  MXFP8_BYTES_PER_ELEM,
  matchNativeFloatToken,
  normalizeWeightPrecisionAlias,
  type WeightPrecision,
} from "@/sim/modelspec/precisions";
import type { Basis, CommDomain, CommPrimitive } from "@/sim/pareto/a3/costBasis";
import type { CompiledLayerSlice, CompiledStepOperation } from "@/sim/pareto/a3/stepLayerClock";

export type RooflineGlyphKind = "circle" | "diamond" | "triangle" | "square";
export type RooflineChannel = "cube" | "attention" | "vector";
export type RooflineRegime = "memory" | "ridge" | "compute";
export type RooflinePhase = "prefill" | "decode" | "mixed";

export interface RooflineBasisGlyphSpec {
  readonly basis: Basis;
  readonly glyph: RooflineGlyphKind;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
}

export const ROOFLINE_BASIS_GLYPHS: Readonly<Record<Basis, RooflineBasisGlyphSpec>> = Object.freeze({
  sample: Object.freeze({
    basis: "sample",
    glyph: "circle",
    label: "实测命中",
    shortLabel: "实测",
    description: "精确命中同形状微基准样本",
  }),
  interpolation: Object.freeze({
    basis: "interpolation",
    glyph: "diamond",
    label: "表内插值",
    shortLabel: "插值",
    description: "微基准表内双点插值",
  }),
  proxy: Object.freeze({
    basis: "proxy",
    glyph: "triangle",
    label: "代理近似",
    shortLabel: "代理",
    description: "近似维度或同类核代理映射",
  }),
  estimate: Object.freeze({
    basis: "estimate",
    glyph: "square",
    label: "解析估算",
    shortLabel: "估算",
    description: "基于物理屋顶线模型解析估算",
  }),
});

export const ROOFLINE_BASIS_ORDER: readonly Basis[] = Object.freeze([
  "sample",
  "interpolation",
  "proxy",
  "estimate",
]);

export const ROOFLINE_REFERENCE_SKU_IDS: readonly AscendCalcCardId[] = Object.freeze([
  "a2-64g",
  "a3-die64g",
  "950dt-128g",
  "950pr-128g",
]);

export interface RooflineCeiling {
  readonly cardId: AscendCalcCardId;
  readonly cardName: string;
  readonly shortCardName: string;
  readonly provenance: "calibrated" | "analytical";
  readonly precisionId: string;
  readonly precisionLabel: string;
  readonly computeUnitLabel: "TFLOP/s" | "TOP/s";
  readonly microblockNote: string | null;
  readonly bytesPerElem: number;
  readonly hbmBandwidthGBs: number;
  readonly peakTflops: number;
  readonly ridgePointFlopPerByte: number;
  readonly secondaryPeakTflops: number | null;
  readonly secondaryRidgePointFlopPerByte: number | null;
  readonly secondaryLabel: string | null;
  readonly interconnectTier: AscendInterconnectTier;
  readonly interconnectBandwidthGBs: number;
  readonly interconnectLabel: string;
}

export interface RooflineOperatorPoint {
  readonly id: string;
  readonly opIndex: number;
  readonly title: string;
  readonly operator: string;
  readonly semanticOp: string;
  readonly basis: Basis;
  readonly glyph: RooflineGlyphKind;
  readonly channel: RooflineChannel;
  readonly bandIndex: number;
  readonly rows: number;
  readonly dims: readonly number[];
  readonly callCount: number;
  readonly durationMs: number;
  readonly flops: number;
  readonly hbmBytes: number;
  readonly arithmeticIntensity: number;
  readonly achievedTflops: number;
  readonly ceilingTflops: number;
  readonly efficiencyPct: number;
  readonly regime: RooflineRegime;
  readonly proxyReason?: string;
}

export interface RooflineHcclBar {
  readonly id: string;
  readonly opIndex: number;
  readonly title: string;
  readonly operator: string;
  readonly semanticOp: string;
  readonly basis: Basis;
  readonly glyph: RooflineGlyphKind;
  readonly bandIndex: number;
  readonly domain: CommDomain | "hccl";
  readonly primitive: CommPrimitive | "collective";
  readonly participantRanks: number;
  readonly callCount: number;
  readonly payloadBytes: number;
  readonly durationMs: number;
  readonly effectiveBandwidthGBs: number;
  readonly linkCeilingGBs: number;
  readonly utilizationPct: number;
  readonly proxyReason?: string;
}

export interface RooflineDataset {
  readonly layerIndex: number;
  readonly phase: RooflinePhase;
  readonly ceiling: RooflineCeiling;
  readonly points: readonly RooflineOperatorPoint[];
  readonly hcclBars: readonly RooflineHcclBar[];
  readonly totalComputeMs: number;
  readonly totalHcclMs: number;
  readonly totalHcclPayloadBytes: number;
  readonly basisCounts: Readonly<Record<Basis, number>>;
}

const INTERCONNECT_LABELS: Readonly<Record<AscendInterconnectTier, string>> = Object.freeze({
  hccs: "HCCS",
  "hccs-dual-die": "HCCS 双 Die",
  "pcie-duo": "PCIe",
  "ub-mesh": "Unified Bus",
});

function resolveCard(card: AscendCalcCardId | AscendCalcCardSpec | string): AscendCalcCardSpec {
  if (typeof card !== "string") return card;
  const normalized = normalizeAscendCalcCardAlias(card);
  return getAscendCalcCard(normalized ?? "a3-die64g");
}

function parsePrecisionKind(raw: string): {
  readonly id: WeightPrecision | string;
  readonly norm: string;
} {
  const trimmed = raw.trim();
  const nativeMatch = matchNativeFloatToken(trimmed);
  if (nativeMatch) {
    return { id: nativeMatch, norm: nativeMatch };
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes("mxfp4")) return { id: "mxfp4", norm: "mxfp4" };
  if (lower.includes("mxfp8")) return { id: "mxfp8", norm: "mxfp8" };
  if (lower.includes("hif8")) return { id: "hif8", norm: "hif8" };
  const head = lower.split(/[\s(（]/)[0] ?? lower;
  const alias = normalizeWeightPrecisionAlias(head);
  if (alias) return { id: alias, norm: alias };
  return { id: head || "bf16", norm: head || "bf16" };
}

/**
 * Resolve hardware HBM slope, Cube compute ceiling, Ridge Point, micro-block scaling,
 * and separate interconnect ceiling for any supported Ascend SKU + active precision.
 */
export function resolveRooflineCeiling(
  cardInput: AscendCalcCardId | AscendCalcCardSpec | string,
  precisionInput: WeightPrecision | string = "bf16",
): RooflineCeiling {
  const card = resolveCard(cardInput);
  const { norm } = parsePrecisionKind(precisionInput);
  const hbmBandwidthGBs = card.hbmBandwidthGBs;
  const bf16OrFp16Peak = card.peakBf16Tflops ?? card.peakFp16Tflops;
  const bf16Label = card.supportsBf16 ? "BF16 Cube" : "FP16 Cube";

  let peakTflops = bf16OrFp16Peak;
  let precisionLabel = card.supportsBf16 ? "BF16" : "FP16";
  let computeUnitLabel: "TFLOP/s" | "TOP/s" = "TFLOP/s";
  let bytesPerElem = 2;
  let microblockNote: string | null = null;

  if (norm === "mxfp4") {
    bytesPerElem = MXFP4_BYTES_PER_ELEM;
    microblockNote = "MXFP4 微块缩放 17/32 B/elem (E8M0/32)";
    if (card.peakMxfp4Tflops != null) {
      peakTflops = card.peakMxfp4Tflops;
      precisionLabel = "MXFP4 Cube";
    } else {
      peakTflops = card.peakInt8Tops;
      precisionLabel = "MXFP4 (反量化参考)";
      computeUnitLabel = "TOP/s";
    }
  } else if (norm === "mxfp8") {
    bytesPerElem = MXFP8_BYTES_PER_ELEM;
    microblockNote = "MXFP8 微块缩放 33/32 B/elem (E8M0/32)";
    if (card.peakFp8Tflops != null) {
      peakTflops = card.peakFp8Tflops;
      precisionLabel = "MXFP8";
    } else {
      peakTflops = bf16OrFp16Peak;
      precisionLabel = `MXFP8 → ${bf16Label}`;
    }
  } else if (norm === "hif8" || norm === "fp8_block") {
    bytesPerElem = HIF8_BYTES_PER_ELEM;
    microblockNote = norm === "hif8" ? "HiF8 混合浮点 1 B/elem" : "FP8 Block 1 B/elem";
    if (card.peakFp8Tflops != null) {
      peakTflops = card.peakFp8Tflops;
      precisionLabel = norm === "hif8" ? "HiF8" : "FP8";
    } else {
      peakTflops = bf16OrFp16Peak;
      precisionLabel = `${norm === "hif8" ? "HiF8" : "FP8"} → ${bf16Label}`;
    }
  } else if (norm === "w8a8" || norm === "w8a8_dynamic" || norm === "w4a8" || norm === "w8a8sc_310p") {
    const spec = getWeightPrecisionSpec(norm);
    bytesPerElem = spec.bytesPerParam;
    peakTflops = card.peakInt8Tops;
    precisionLabel = `${spec.shortLabel} INT8`;
    computeUnitLabel = "TOP/s";
    microblockNote = norm === "w4a8" ? "W4 权重 0.5 B/elem · A8 激活" : null;
  } else if (norm === "fp16") {
    bytesPerElem = 2;
    peakTflops = card.peakFp16Tflops;
    precisionLabel = "FP16 Cube";
  } else {
    bytesPerElem = 2;
    peakTflops = bf16OrFp16Peak;
    precisionLabel = bf16Label;
  }

  const ridgePointFlopPerByte = (peakTflops * 1000) / Math.max(1, hbmBandwidthGBs);
  const showSecondary = Math.abs(peakTflops - bf16OrFp16Peak) > 1;
  const secondaryPeakTflops = showSecondary ? bf16OrFp16Peak : null;
  const secondaryRidgePointFlopPerByte = showSecondary
    ? (bf16OrFp16Peak * 1000) / Math.max(1, hbmBandwidthGBs)
    : null;
  const secondaryLabel = showSecondary ? `${bf16Label} ${bf16OrFp16Peak} TFLOP/s` : null;

  return Object.freeze({
    cardId: card.id,
    cardName: card.name,
    shortCardName: card.shortName,
    provenance: card.provenance === "analytical" ? "analytical" : "calibrated",
    precisionId: norm,
    precisionLabel,
    computeUnitLabel,
    microblockNote,
    bytesPerElem,
    hbmBandwidthGBs,
    peakTflops,
    ridgePointFlopPerByte,
    secondaryPeakTflops,
    secondaryRidgePointFlopPerByte,
    secondaryLabel,
    interconnectTier: card.interconnectTier,
    interconnectBandwidthGBs: card.intraNodeLinkGBs,
    interconnectLabel: `${INTERCONNECT_LABELS[card.interconnectTier]} ${card.intraNodeLinkGBs} GB/s`,
  });
}

export function rooflineCeilingAt(ceiling: RooflineCeiling, arithmeticIntensity: number): number {
  const ai = Math.max(0, arithmeticIntensity);
  return Math.min(ceiling.peakTflops, (ai * ceiling.hbmBandwidthGBs) / 1000);
}

const OP_PHASE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  attn_in: "注意力输入",
  attn_out: "注意力归约",
  shared_in: "共享专家输入",
  shared_out: "共享专家归约",
  moe_dispatch: "专家分发",
  moe_combine: "专家回收",
  ffn_out: "FFN 归约",
  endpoint: "端到端归约",
});

function formatHcclBarTitle(op: CompiledStepOperation): string {
  const phaseLabel = op.opPhase ? OP_PHASE_LABELS[op.opPhase] : undefined;
  if (!phaseLabel) return op.title;
  if (op.title.includes(phaseLabel)) return op.title;
  const base = op.title.replace(/\s*集合(?:归约|汇集|散射归约|交换)$/, "");
  return `${base} · ${phaseLabel}`;
}

function isCommOp(op: CompiledStepOperation): boolean {
  return (
    op.family === "comm" ||
    op.stage === "communication" ||
    op.commPrimitive !== undefined ||
    op.semanticOp.startsWith("collective_") ||
    op.semanticOp.startsWith("mc2_")
  );
}

function bandIndexForOp(op: CompiledStepOperation, isMoe: boolean): number {
  if (op.opPhase === "moe_dispatch" || op.semanticOp === "mc2_dispatch") return 2;
  if (op.opPhase === "moe_combine" || op.semanticOp === "mc2_combine") return isMoe ? 4 : 2;
  if (isCommOp(op)) {
    if (op.opPhase === "attn_out" || op.opPhase === "attn_in") return 1;
    return isMoe ? 4 : 1;
  }
  if (op.family === "route") return 2;
  if (op.family === "up" || op.family === "ffn") return isMoe ? 3 : 2;
  return 0;
}

function channelForOp(op: CompiledStepOperation): RooflineChannel {
  if (
    op.semanticOp === "attention_core" ||
    op.semanticOp === "index_scores" ||
    op.semanticOp === "index_linear" ||
    op.semanticOp === "linear_state" ||
    op.semanticOp === "causal_conv" ||
    op.semanticOp === "attention_gate"
  ) {
    return "attention";
  }
  if (
    op.semanticOp === "rms_norm" ||
    op.semanticOp === "input_quant" ||
    op.semanticOp === "ffn_activation" ||
    op.semanticOp === "expert_activation" ||
    op.semanticOp === "expert_activation_quant" ||
    op.semanticOp === "router_topk" ||
    op.semanticOp.startsWith("route_") ||
    op.semanticOp.startsWith("mhc_")
  ) {
    return "vector";
  }
  return "cube";
}

function planStepForSemantic(
  plan: LayerExecutionPlan | undefined,
  semanticOp: string,
): ExecutionStep | undefined {
  if (!plan) return undefined;
  if (semanticOp === "attention_core") {
    return plan.steps.find(
      (s) => !s.isCommStep && (s.opId.endsWith("self_attn.attend") || s.kind === "attention"),
    );
  }
  if (semanticOp === "index_scores") {
    return plan.steps.find((s) => !s.isCommStep && s.opId.endsWith("self_attn.index"));
  }
  if (semanticOp === "causal_conv") {
    return plan.steps.find((s) => !s.isCommStep && s.opId.includes("conv"));
  }
  if (semanticOp === "linear_state") {
    return plan.steps.find(
      (s) =>
        !s.isCommStep &&
        (s.opId.includes("state") || s.opId.includes("recurrent") || s.opId.endsWith("linear_attn.attend")),
    );
  }
  return undefined;
}

function estimateOpFlopsAndHbmBytes(
  op: CompiledStepOperation,
  ceiling: RooflineCeiling,
  plan?: LayerExecutionPlan,
): { readonly flops: number; readonly hbmBytes: number } {
  const rows = Math.max(1, op.rows);
  const calls = Math.max(1e-6, op.callCount);
  if (
    typeof op.flopsPerCall === "number" &&
    Number.isFinite(op.flopsPerCall) &&
    op.flopsPerCall > 0 &&
    typeof op.hbmBytesPerCall === "number" &&
    Number.isFinite(op.hbmBytesPerCall) &&
    op.hbmBytesPerCall > 0
  ) {
    return { flops: op.flopsPerCall * calls, hbmBytes: op.hbmBytesPerCall * calls };
  }
  const d0 = op.dims[0] ?? 0;
  const d1 = op.dims[1] ?? 0;
  const d2 = op.dims[2] ?? 0;
  const b = op.weightBytes ?? ceiling.bytesPerElem;

  // Standard 2D GEMM / Projection / Dense FFN / Router / LM Head: dims = [k, n]
  if (
    (op.semanticOp === "attention_linear" ||
      op.semanticOp === "index_linear" ||
      op.semanticOp === "ffn_up" ||
      op.semanticOp === "ffn_down" ||
      op.semanticOp === "router_linear" ||
      op.semanticOp === "lm_head") &&
    d0 > 0 &&
    d1 > 0
  ) {
    const actIn = b >= 2 ? b : 1;
    const flops = 2 * rows * d0 * d1 * calls;
    const hbmBytes = (b * d0 * d1 + actIn * rows * d0 + 2 * rows * d1) * calls;
    return { flops, hbmBytes };
  }

  // MoE Expert GEMM: dims = [inDim, outDimOrWidth, slots]
  if ((op.semanticOp === "expert_gate_up" || op.semanticOp === "expert_down") && d0 > 0 && d1 > 0) {
    const slots = Math.max(1, d2 || 1);
    const touched = slots > 1 ? slots * (1 - (1 - 1 / slots) ** Math.min(rows, slots * 8)) : 1;
    const isFusedGateUp = op.semanticOp === "expert_gate_up" && op.operator.toLowerCase().includes("swiglu");
    const outCols = isFusedGateUp ? 2 * d1 : d1;
    const actIn = b >= 2 ? 2 : 1;
    const actOut = isFusedGateUp ? 1 : 2;
    const flops = 2 * rows * d0 * outCols * calls;
    const hbmBytes =
      (touched * d0 * outCols * b + rows * (actIn * d0 + actOut * (isFusedGateUp ? d1 : outCols))) * calls;
    return { flops, hbmBytes };
  }

  // Attention core / Index scores / Linear state: align with LayerExecutionPlan when provided
  const matched = planStepForSemantic(plan, op.semanticOp);
  if (matched && matched.flops > 0) {
    const hbm = Math.max(1, matched.weightReadBytes + matched.activationBytes + matched.kvTrafficBytes);
    return { flops: matched.flops, hbmBytes: hbm };
  }
  if (op.semanticOp === "attention_core" || op.semanticOp === "index_scores") {
    const headOrKv = Math.max(64, d0 || 128);
    const ctxOrHeads = Math.max(1, d1 || 16);
    const seqLen = Math.max(1, d2 || rows);
    const flops = 4 * rows * headOrKv * ctxOrHeads * seqLen * calls;
    const hbmBytes =
      Math.max(1, 2 * rows * headOrKv * ctxOrHeads * 2 + 2 * ctxOrHeads * headOrKv * seqLen) * calls;
    return { flops, hbmBytes };
  }

  // Vector / Norm / Quant / Activation / Routing ops (HBM bandwidth-bound)
  const width = Math.max(1, d0 || 4096);
  const kFactor = Math.max(1, d1 || 1);
  if (op.semanticOp === "rms_norm") {
    return { flops: 5 * rows * width * calls, hbmBytes: 4 * rows * width * calls };
  }
  if (
    op.semanticOp === "input_quant" ||
    op.semanticOp === "expert_activation_quant" ||
    op.semanticOp === "route_quant"
  ) {
    return { flops: 4 * rows * width * calls, hbmBytes: 3 * rows * width * calls };
  }
  if (op.semanticOp === "ffn_activation" || op.semanticOp === "expert_activation") {
    return { flops: 6 * rows * (width / 2) * calls, hbmBytes: 3 * rows * width * calls };
  }
  if (op.semanticOp === "route_weighted_combine" || op.semanticOp === "route_duplicate") {
    const bytes = (2 * rows * width + rows * kFactor * (2 * width + 8)) * calls;
    return { flops: 2 * rows * kFactor * width * calls, hbmBytes: bytes };
  }
  const fallbackBytes = Math.max(256, 4 * rows * width * calls);
  const fallbackFlops = Math.max(256, 4 * rows * width * calls);
  return { flops: fallbackFlops, hbmBytes: fallbackBytes };
}

/**
 * Partition a compiled live layer slice into HBM Roofline compute points and
 * strictly separated HCCL collective bandwidth bars (never conflated onto HBM axis).
 */
export function buildLayerRooflineDataset(params: {
  readonly slice: CompiledLayerSlice;
  readonly ceiling: RooflineCeiling;
  readonly phase: RooflinePhase;
  readonly plan?: LayerExecutionPlan | undefined;
}): RooflineDataset {
  const { slice, ceiling, phase, plan } = params;
  const isMoe = slice.mlpKind === "moe";
  const points: RooflineOperatorPoint[] = [];
  const hcclBars: RooflineHcclBar[] = [];
  const basisCounts: Record<Basis, number> = { sample: 0, interpolation: 0, proxy: 0, estimate: 0 };
  let totalComputeMs = 0;
  let totalHcclMs = 0;
  let totalHcclPayloadBytes = 0;

  for (const op of slice.operations) {
    if (!Number.isFinite(op.durationMs) || op.durationMs <= 0) continue;
    // Inseparable fused comm+compute (e.g. FUSED_MC2) must not be plotted with fabricated HBM FLOPs.
    if (op.semanticOp === "expert_fused") {
      basisCounts[op.basis] += 1;
      continue;
    }
    basisCounts[op.basis] += 1;
    const glyph = ROOFLINE_BASIS_GLYPHS[op.basis].glyph;
    const bandIndex = bandIndexForOp(op, isMoe);

    if (isCommOp(op)) {
      const payloadBytes = Math.max(0, (op.payloadBytes ?? 0) * Math.max(1e-6, op.callCount));
      const effectiveBandwidthGBs = payloadBytes > 0 ? payloadBytes / (op.durationMs * 1e6) : 0;
      const utilizationPct = Math.max(
        0,
        Math.min(100, (100 * effectiveBandwidthGBs) / Math.max(1, ceiling.interconnectBandwidthGBs)),
      );
      totalHcclMs += op.durationMs;
      totalHcclPayloadBytes += payloadBytes;
      hcclBars.push(
        Object.freeze({
          id: `hccl-${op.opIndex}-${op.semanticOp}`,
          opIndex: op.opIndex,
          title: formatHcclBarTitle(op),
          operator: op.operator,
          semanticOp: op.semanticOp,
          basis: op.basis,
          glyph,
          bandIndex,
          domain: op.commDomain ?? "hccl",
          primitive: op.commPrimitive ?? "collective",
          participantRanks: op.participantRanks ?? op.parallelism.participantRanks ?? 1,
          callCount: op.callCount,
          payloadBytes,
          durationMs: op.durationMs,
          effectiveBandwidthGBs,
          linkCeilingGBs: ceiling.interconnectBandwidthGBs,
          utilizationPct,
          ...(op.proxyReason ? { proxyReason: op.proxyReason } : {}),
        }),
      );
      continue;
    }

    const { flops, hbmBytes } = estimateOpFlopsAndHbmBytes(op, ceiling, plan);
    const safeBytes = Math.max(1, hbmBytes);
    const safeFlops = Math.max(1, flops);
    const arithmeticIntensity = safeFlops / safeBytes;
    const achievedTflops = safeFlops / (op.durationMs * 1e9);
    // Static W8A8 leaves MoE routed experts in unquantized BF16/FP16: evaluate those expert GEMMs
    // against the secondary BF16/FP16 ceiling & ridge instead of the INT8 ceiling/ridge.
    const isUnquantizedStaticW8MoeExpert =
      isMoe &&
      ceiling.precisionId === "w8a8" &&
      ceiling.secondaryPeakTflops !== null &&
      ceiling.secondaryRidgePointFlopPerByte !== null &&
      (op.semanticOp === "expert_gate_up" ||
        op.semanticOp === "expert_down" ||
        op.semanticOp === "expert_proj" ||
        op.semanticOp.includes(".experts") ||
        (op.semanticOp.startsWith("expert_") && channelForOp(op) === "cube"));
    const opPeakTflops = isUnquantizedStaticW8MoeExpert ? ceiling.secondaryPeakTflops! : ceiling.peakTflops;
    const opRidgePoint = isUnquantizedStaticW8MoeExpert
      ? ceiling.secondaryRidgePointFlopPerByte!
      : ceiling.ridgePointFlopPerByte;
    const ceilingTflops = Math.min(
      opPeakTflops,
      (Math.max(0, arithmeticIntensity) * ceiling.hbmBandwidthGBs) / 1000,
    );
    const efficiencyPct = Math.max(0, Math.min(100, (100 * achievedTflops) / Math.max(1e-9, ceilingTflops)));
    const regime: RooflineRegime =
      arithmeticIntensity >= opRidgePoint * 1.15
        ? "compute"
        : arithmeticIntensity <= opRidgePoint * 0.85
          ? "memory"
          : "ridge";
    totalComputeMs += op.durationMs;
    points.push(
      Object.freeze({
        id: `op-${op.opIndex}-${op.semanticOp}`,
        opIndex: op.opIndex,
        title: op.title,
        operator: op.operator,
        semanticOp: op.semanticOp,
        basis: op.basis,
        glyph,
        channel: channelForOp(op),
        bandIndex,
        rows: op.rows,
        dims: op.dims,
        callCount: op.callCount,
        durationMs: op.durationMs,
        flops: safeFlops,
        hbmBytes: safeBytes,
        arithmeticIntensity,
        achievedTflops,
        ceilingTflops,
        efficiencyPct,
        regime,
        ...(op.proxyReason ? { proxyReason: op.proxyReason } : {}),
      }),
    );
  }

  return Object.freeze({
    layerIndex: slice.layerIndex,
    phase,
    ceiling,
    points: Object.freeze(points),
    hcclBars: Object.freeze(hcclBars),
    totalComputeMs,
    totalHcclMs,
    totalHcclPayloadBytes,
    basisCounts: Object.freeze(basisCounts),
  });
}

export interface RooflineLogTick {
  readonly value: number;
  readonly pos: number;
  readonly label: string;
}

export interface PositionedRooflinePoint {
  readonly point: RooflineOperatorPoint;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly glyphPath: string;
}

export interface RooflineSvgLayout {
  readonly width: number;
  readonly height: number;
  readonly plot: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly xLogDomain: readonly [number, number];
  readonly yLogDomain: readonly [number, number];
  readonly xTicks: readonly RooflineLogTick[];
  readonly yTicks: readonly RooflineLogTick[];
  readonly ceilingPath: string;
  readonly ceilingAreaPath: string;
  readonly secondaryCeilingPath: string | null;
  readonly referenceCeilingPath: string | null;
  readonly referenceCeiling: RooflineCeiling | null;
  readonly referenceRidgeX: number | null;
  readonly referenceRidgeY: number | null;
  readonly ridgeX: number;
  readonly ridgeY: number;
  readonly points: readonly PositionedRooflinePoint[];
}

/**
 * Generate crisp SVG path data for the 4 distinct `costBasis` glyphs centered at (cx, cy).
 * - sample        -> circle
 * - interpolation -> diamond
 * - proxy         -> upward triangle
 * - estimate      -> square
 */
export function rooflineGlyphPath(glyph: RooflineGlyphKind, cx: number, cy: number, r: number): string {
  const f = (n: number) => n.toFixed(2);
  switch (glyph) {
    case "circle":
      return `M${f(cx - r)} ${f(cy)}a${f(r)} ${f(r)} 0 1 0 ${f(r * 2)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-r * 2)} 0`;
    case "diamond": {
      const d = r * 1.24;
      return `M${f(cx)} ${f(cy - d)}L${f(cx + d)} ${f(cy)}L${f(cx)} ${f(cy + d)}L${f(cx - d)} ${f(cy)}Z`;
    }
    case "triangle": {
      const h = r * 1.32;
      const w = r * 1.22;
      return `M${f(cx)} ${f(cy - h)}L${f(cx + w)} ${f(cy + h * 0.72)}L${f(cx - w)} ${f(cy + h * 0.72)}Z`;
    }
    case "square": {
      const s = r * 0.94;
      return `M${f(cx - s)} ${f(cy - s)}H${f(cx + s)}V${f(cy + s)}H${f(cx - s)}Z`;
    }
  }
}

function formatLogTick(v: number): string {
  if (v >= 1000) return `${v / 1000}k`;
  if (v >= 1) return String(Math.round(v));
  return Number(v.toFixed(2)).toString();
}

function buildCeilingPolyline(
  ceiling: RooflineCeiling,
  xMinVal: number,
  xMaxVal: number,
  mapX: (val: number) => number,
  mapY: (val: number) => number,
  yMinVal: number,
): { readonly path: string; readonly areaPath: string; readonly ridgeX: number; readonly ridgeY: number } {
  const ridge = ceiling.ridgePointFlopPerByte;
  const startAI = Math.max(xMinVal, (yMinVal * 1000) / Math.max(1, ceiling.hbmBandwidthGBs));
  const clampedStartAI = Math.min(xMaxVal, startAI);
  const yStart = rooflineCeilingAt(ceiling, clampedStartAI);
  const yEnd = rooflineCeilingAt(ceiling, xMaxVal);

  const pts: { x: number; y: number }[] = [{ x: mapX(clampedStartAI), y: mapY(yStart) }];
  if (ridge > clampedStartAI && ridge < xMaxVal) {
    pts.push({ x: mapX(ridge), y: mapY(ceiling.peakTflops) });
  }
  pts.push({ x: mapX(xMaxVal), y: mapY(yEnd) });

  const path = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const bottomY = mapY(yMinVal);
  const areaPath = `${path} L${pts[pts.length - 1]!.x.toFixed(1)} ${bottomY.toFixed(1)} L${pts[0]!.x.toFixed(1)} ${bottomY.toFixed(1)} Z`;

  return {
    path,
    areaPath,
    ridgeX: mapX(Math.max(xMinVal, Math.min(xMaxVal, ridge))),
    ridgeY: mapY(ceiling.peakTflops),
  };
}

/**
 * Pure log-log SVG layout for Live Layer-Operator Roofline Scatter Band.
 * Reusable directly by OperatorStage and P1-6 Monograph Vector Export.
 */
export function buildRooflineSvgLayout(
  dataset: RooflineDataset,
  viewport: {
    readonly width: number;
    readonly height: number;
    readonly padding?:
      | {
          readonly top?: number | undefined;
          readonly right?: number | undefined;
          readonly bottom?: number | undefined;
          readonly left?: number | undefined;
        }
      | undefined;
    readonly referenceCardId?: AscendCalcCardId | null | undefined;
  },
): RooflineSvgLayout {
  const width = Math.max(280, viewport.width);
  const height = Math.max(170, viewport.height);
  const padTop = viewport.padding?.top ?? 30;
  const padRight = viewport.padding?.right ?? 18;
  const padBottom = viewport.padding?.bottom ?? 38;
  const padLeft = viewport.padding?.left ?? 52;
  const plotW = Math.max(100, width - padLeft - padRight);
  const plotH = Math.max(70, height - padTop - padBottom);

  const { ceiling, points } = dataset;
  const referenceCeiling =
    viewport.referenceCardId && viewport.referenceCardId !== ceiling.cardId
      ? resolveRooflineCeiling(viewport.referenceCardId, ceiling.precisionId)
      : null;

  const allAIs = points.map((p) => p.arithmeticIntensity).filter((v) => v > 0);
  const allPerf = points.map((p) => p.achievedTflops).filter((v) => v > 0);
  const maxPeak = Math.max(
    ceiling.peakTflops,
    ceiling.secondaryPeakTflops ?? 0,
    referenceCeiling?.peakTflops ?? 0,
    ...allPerf,
  );
  const maxRidge = Math.max(ceiling.ridgePointFlopPerByte, referenceCeiling?.ridgePointFlopPerByte ?? 0);

  const xMinVal = Math.min(0.25, ...(allAIs.length ? [Math.max(0.05, Math.min(...allAIs) * 0.5)] : []));
  const xMaxVal = Math.max(2048, maxRidge * 4, ...(allAIs.length ? [Math.max(...allAIs) * 2.2] : []));
  const yMinVal = Math.min(0.1, ...(allPerf.length ? [Math.max(0.01, Math.min(...allPerf) * 0.45)] : []));
  const yMaxVal = Math.max(100, maxPeak * 5.2);

  const xLogMin = Math.log10(xMinVal);
  const xLogMax = Math.log10(xMaxVal);
  const yLogMin = Math.log10(yMinVal);
  const yLogMax = Math.log10(yMaxVal);

  const mapX = (v: number) => {
    const clamped = Math.max(xMinVal, Math.min(xMaxVal, v));
    return padLeft + ((Math.log10(clamped) - xLogMin) / Math.max(1e-9, xLogMax - xLogMin)) * plotW;
  };
  const mapY = (v: number) => {
    const clamped = Math.max(yMinVal, Math.min(yMaxVal, v));
    return padTop + plotH * (1 - (Math.log10(clamped) - yLogMin) / Math.max(1e-9, yLogMax - yLogMin));
  };

  const xCandidates = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 4000, 8000];
  const xTicks: RooflineLogTick[] = [];
  let lastTickX = -Infinity;
  for (const v of xCandidates) {
    if (v < xMinVal * 0.999 || v > xMaxVal * 1.001) continue;
    const pos = mapX(v);
    if (pos - lastTickX >= 40) {
      xTicks.push(Object.freeze({ value: v, pos, label: formatLogTick(v) }));
      lastTickX = pos;
    }
  }

  const yCandidates = [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 50, 100, 200, 500, 1000, 2000, 5000];
  const yTicks: RooflineLogTick[] = [];
  let lastTickY = Infinity;
  for (const v of yCandidates) {
    if (v < yMinVal * 0.999 || v > yMaxVal * 1.001) continue;
    const pos = mapY(v);
    if (lastTickY - pos >= 24) {
      yTicks.push(Object.freeze({ value: v, pos, label: formatLogTick(v) }));
      lastTickY = pos;
    }
  }

  const primary = buildCeilingPolyline(ceiling, xMinVal, xMaxVal, mapX, mapY, yMinVal);
  let secondaryCeilingPath: string | null = null;
  if (ceiling.secondaryPeakTflops !== null && ceiling.secondaryRidgePointFlopPerByte !== null) {
    const secStartAI = Math.min(xMaxVal, Math.max(xMinVal, ceiling.secondaryRidgePointFlopPerByte));
    const sx0 = mapX(secStartAI);
    const sx1 = mapX(xMaxVal);
    const sy = mapY(ceiling.secondaryPeakTflops);
    secondaryCeilingPath = `M${sx0.toFixed(1)} ${sy.toFixed(1)} L${sx1.toFixed(1)} ${sy.toFixed(1)}`;
  }

  const referencePoly = referenceCeiling
    ? buildCeilingPolyline(referenceCeiling, xMinVal, xMaxVal, mapX, mapY, yMinVal)
    : null;
  const referenceCeilingPath = referencePoly?.path ?? null;

  const maxDur = Math.max(1e-6, ...points.map((p) => p.durationMs));
  const placed: PositionedRooflinePoint[] = [];
  const buckets = new Map<string, number>();

  for (const point of points) {
    const rawX = mapX(point.arithmeticIntensity);
    const rawY = mapY(point.achievedTflops);
    const key = `${Math.round(rawX / 4)}:${Math.round(rawY / 4)}`;
    const dup = buckets.get(key) ?? 0;
    buckets.set(key, dup + 1);
    const jitterAngle = dup * 2.3999632297;
    const jitterRad = dup === 0 ? 0 : Math.min(7, 3.2 + dup * 1.1);
    const x = Math.max(padLeft + 6, Math.min(padLeft + plotW - 6, rawX + Math.cos(jitterAngle) * jitterRad));
    const y = Math.max(padTop + 6, Math.min(padTop + plotH - 6, rawY + Math.sin(jitterAngle) * jitterRad));
    const r = 4.6 + Math.min(3.4, Math.sqrt(point.durationMs / maxDur) * 3.4);
    placed.push(
      Object.freeze({
        point,
        x,
        y,
        r,
        glyphPath: rooflineGlyphPath(point.glyph, x, y, r),
      }),
    );
  }

  return Object.freeze({
    width,
    height,
    plot: Object.freeze({ x: padLeft, y: padTop, width: plotW, height: plotH }),
    xLogDomain: Object.freeze([xLogMin, xLogMax] as const),
    yLogDomain: Object.freeze([yLogMin, yLogMax] as const),
    xTicks: Object.freeze(xTicks),
    yTicks: Object.freeze(yTicks),
    ceilingPath: primary.path,
    ceilingAreaPath: primary.areaPath,
    secondaryCeilingPath,
    referenceCeilingPath,
    referenceCeiling,
    referenceRidgeX: referencePoly?.ridgeX ?? null,
    referenceRidgeY: referencePoly?.ridgeY ?? null,
    ridgeX: primary.ridgeX,
    ridgeY: primary.ridgeY,
    points: Object.freeze(placed),
  });
}
