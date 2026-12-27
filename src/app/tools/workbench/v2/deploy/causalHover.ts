export type HbmCausalSegment = "weight" | "kv" | "activation" | "reserve";

export const HBM_CAUSAL_SEGMENTS: readonly HbmCausalSegment[] = ["weight", "kv", "activation", "reserve"];

export const HBM_CAUSAL_SEGMENT_META: Readonly<
  Record<
    HbmCausalSegment,
    {
      readonly shortLabel: string;
      readonly fullLabel: string;
      readonly deployFormula: string;
      readonly runtimeLink: string;
    }
  >
> = Object.freeze({
  weight: {
    shortLabel: "权重",
    fullLabel: "常驻权重 (Weights)",
    deployFormula: "参数量 × 字节宽度 ÷ 并行分片 + 量化 Scale / NZ 对齐",
    runtimeLink: "Act 02：注意力投影、MoE 路由专家 FFN 权重读取与算子耗时",
  },
  kv: {
    shortLabel: "KV 缓存",
    fullLabel: "Paged KV Cache",
    deployFormula: "层数 × 2 × KV 头 / (TP·DCP) × 块大小 × 字节宽度",
    runtimeLink: "Act 02：Paged KV 细槽水位、抢占释放链与跨机 PD KV 移交",
  },
  activation: {
    shortLabel: "激活/运行时",
    fullLabel: "激活与运行时缓冲 (Activation + ACLGraph + HCCL)",
    deployFormula: "前向工作区 + ACLGraph 录图池 + HCCL 集合通信缓冲",
    runtimeLink: "Act 02：批预算 (max_num_batched_tokens)、混批拉伸与 TP/EP 归约通信",
  },
  reserve: {
    shortLabel: "预留余量",
    fullLabel: "预算外预留 (1 − u Headroom)",
    deployFormula: "(1 − gpu_memory_utilization) × 单芯物理显存 + 碎片防线",
    runtimeLink: "Act 02：防 OOM 安全裕度、动态捕获余量与满载抢占边界",
  },
});

/** Map capacity/ruler internal segment key (`weight | runtime | kv | reserve`) to canonical causal key. */
export function toHbmCausalSegment(raw: string | null | undefined): HbmCausalSegment | null {
  if (!raw) return null;
  if (raw === "weight" || raw === "weights") return "weight";
  if (raw === "kv") return "kv";
  if (raw === "runtime" || raw === "activation") return "activation";
  if (raw === "reserve") return "reserve";
  return null;
}

/** Map canonical causal key back to `sceneMaterials` / `rulerSegments` key. */
export function toRulerSegmentKind(
  seg: HbmCausalSegment | null,
): "weight" | "runtime" | "kv" | "reserve" | null {
  if (!seg) return null;
  return seg === "activation" ? "runtime" : seg;
}
