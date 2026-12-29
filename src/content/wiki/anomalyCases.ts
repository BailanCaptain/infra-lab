import type { KernelRow, TraceSummaryV1 } from "../../sim/pareto/a3/traceSummary";
import type { LabLearningIntentV1 } from "./labLearningIntent";

export const measuredSource = "ascend-910b3-measured-baseline";
export const measuredContext = {
  device: "Ascend 910B3",
  version: "v0.34.0",
  cann: "9.3.0",
  ascend: "4fdaeb39",
  vllm: "62d4bc3c",
  benchmark: "docs/benchmarks/2026-12-30-ascend-910b3-v034-measured-evidence.md",
} as const;

export interface AnomalyCase {
  provenance: "M" | "local";
  title: string;
  context: string;
  scope: string;
  kernels: (KernelRow & { role?: "weight" | "comm" | "kv" })[];
  // Service comparisons have no kernel trace. Keep their units and denominator separate.
  tpot?: { name: string; ms: number }[];
  observation: string;
  boundary: string;
  intent: LabLearningIntentV1;
  concept: string;
  related?: { pageId: string; title: string };
}

export const anomalyCases = [
  {
    provenance: "M",
    title: "TP4 AllReduce 通信气泡",
    context: "四卡 HCCL 微基准 · 16 MiB 输出 · 机内 HCCS（CANN 9.3.0）",
    scope: "Active Step 3 采样 · 与前后计算核零时间戳重叠",
    kernels: [
      { name: "MatMulV3", count: 1, totalUs: 70.56, role: "weight" },
      { name: "hcom_allReduce_", count: 1, totalUs: 864.88, role: "comm" },
      { name: "AddRmsNorm", count: 1, totalUs: 73.62, role: "weight" },
    ],
    observation:
      "切分使 MatMulV3 均值从单卡 256.43 降至 70.50 µs（节省约 186 µs）。紧随其后的 16 MiB AllReduce 在 Active Step 2/3 分别耗时 2,674.26 µs 与 864.88 µs，与前后计算核重叠为 0.0 µs；同机 Qwen3-8B 在图内 KV Slice 归零后 TP=1→8 仍从 550.37 单调降至 474.28 tok/s。",
    boundary:
      "此处为 M=2048 的 16 MiB 独立微基准。服务态小批量 Decode 单次通信载荷更小，结合源码每步 72 次 RowParallelLinear 归约点，指向单卡已装下时跨卡同步大于分片计算节省。",
    intent: {
      version: 1,
      caseId: "tp4-allreduce",
      pageId: "tensor-parallel",
      anchor: "切开以后要付的代价",
      targetVersion: "v0.34.0",
    },
    concept: "张量并行",
    related: { pageId: "cann-hccl", title: "CANN 与 HCCL" },
  },
  {
    provenance: "M",
    title: "72 次 Slice 与图模式归零",
    context: "Qwen3-8B · Eager vs FULL 图剖析 · u=0.75 / 0.85（CANN 9.3.0）",
    scope: "eager_u075 设备侧累计（FULL 图下 Contiguous_Slice 归零）",
    kernels: [
      { name: "aclnnContiguous_SliceAiCore_Slice", count: 72, totalUs: 190.68, role: "kv" },
      { name: "FIA", count: 144, totalUs: 4355.72, role: "weight" },
    ],
    observation:
      "v0.34.0 + CANN 9.3.0 三档时间线均未检出早期历史快照 46.16 ms/步的整池 KV Slice（whole_pool_kv_slice_detected=false）。Eager 下仅剩 72 次 24×48×128 小激活 Slice（190.68 µs，占 0.304%），而 FULL 与 FULL_AND_PIECEWISE 图下 aclnnContiguous_Slice 精确归零（0 次 / 0.0%），c=16 吞吐由 118.49 跃升至 FULL 570.32 tok/s（4.81×）。",
    boundary:
      "FIA 对应 FusedInferAttentionScore。整池 Slice 未再出现后，FULL 相对 Eager 的 4.81× 吞吐差距主要指向 ACLGraph 整图重放压减了主机逐算子下发空隙。",
    intent: {
      version: 1,
      caseId: "kv-layout-slice",
      pageId: "inference-performance-analysis",
      anchor: "怎样验证瓶颈判断",
      targetVersion: "v0.34.0",
    },
    concept: "性能分析",
    related: { pageId: "acl-graph", title: "ACL Graph" },
  },
  {
    provenance: "M",
    title: "4P4D 五臂受控与 Eager 灾难",
    context: "Qwen3-30B-A3B · 统一 u=0.85 · 无前缀缓存 · ~414→128 tok · c=16",
    scope: "五臂单变量受控 c=16 TPOT · 剥离图模式开关与跨池传输",
    kernels: [],
    tpot: [
      { name: "四卡混部 Graph", ms: 37.23 },
      { name: "四卡混部 Eager", ms: 317.07 },
      { name: "八卡 4P4D Graph V1", ms: 36.77 },
      { name: "八卡 4P4D Eager V1", ms: 446.52 },
      { name: "八卡 4P4D Layerwise", ms: 34.59 },
    ],
    observation:
      "同拓扑 4P4D 开启静态图（Arm C 330.34 tok/s）较 Eager（Arm D 33.68 tok/s）快 9.81×（关闭图模式损失 89.8% 吞吐；四卡混部 359.82→48.59 tok/s 亦损失 86.5%）。Graph 态下 Mooncake V1 100 条逐 rank ADXL 传输记录中位数 11.44 ms，Layerwise 2,496 条逐层推送中位数 0.412 ms（TPOT 34.59 ms，0 回退告警）。",
    boundary:
      "五臂严格锁死 u=0.85、max_model_len=16384 与无前缀缓存。在 ~414 词短输入下 P 池离散采样 2/3 次出现 Running: 0；另作参考，同机八卡 DP2+TP4+EP8 混部（u=0.88、开前缀缓存、c=32）总吞吐达 528.81 tok/s。",
    intent: {
      version: 1,
      caseId: "4p4d-eager",
      pageId: "pd-disaggregation",
      anchor: "真机实测ascend-910b3-上短输入-pd-首词放大与-eager-组合劣化",
      targetVersion: "v0.34.0",
    },
    concept: "PD 分离",
    related: { pageId: "acl-graph", title: "ACL Graph" },
  },
] satisfies AnomalyCase[];

export function localAnomaly({ topKernels, omittedKernels }: TraceSummaryV1): AnomalyCase {
  const first = topKernels[0];
  if (!first) throw new Error("摘要中没有事件。");
  return {
    provenance: "local",
    title: "本地轨迹摘要",
    context: "用户导入 · 设备与采集版本未经核验",
    scope: `按累计时长降序 · ${topKernels.length} 项${omittedKernels ? ` · 另省略 ${omittedKernels} 项` : ""}`,
    kernels: topKernels,
    observation: `累计时长最高的事件为 ${first.name}，共 ${first.count} 次。请结合所在进程、设备流和调用栈核对它是否落在关键路径上。`,
    boundary:
      "事件可能跨流重叠，或包含主机调用与嵌套区间。累计时长不能直接当作端到端耗时，摘要也无法还原图内折叠的算子。",
    intent: {
      version: 1,
      pageId: "inference-performance-analysis",
      anchor: "采集与监控开箱配方",
      targetVersion: "v0.34.0",
    },
    concept: "性能分析",
  };
}
