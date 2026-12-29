import type { KernelRow, TraceSummaryV1 } from "../../sim/pareto/a3/traceSummary";
import type { LabLearningIntentV1 } from "./labLearningIntent";

export const measuredSource = "ascend-910b3-measured-baseline";
export const measuredContext = {
  device: "Ascend 910B3",
  version: "v0.30.0",
  cann: "9.1.0",
  ascend: "c09d3e20",
  vllm: "ced6857a",
  benchmark: "docs/benchmarks/2026-11-23-ascend-910b3-measured-evidence.md",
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
    context: "四卡 HCCL 微基准 · 16 MiB 输出 · 机内 HCCS",
    scope: "同一次采样 · 按执行顺序",
    kernels: [
      { name: "MatMulV3", count: 1, totalUs: 70.66, role: "weight" },
      { name: "hcom_allReduce_", count: 1, totalUs: 525.1, role: "comm" },
      { name: "AddRmsNorm", count: 1, totalUs: 71.14, role: "weight" },
    ],
    observation:
      "切分使 MatMulV3 均值从 256.61 降至 70.57 µs。紧随其后的 AllReduce 耗时 522.66–525.10 µs，算通重叠为 0.0 µs，归约开销超过了矩阵乘节省的约 186 µs。",
    boundary: "这里测的是机内微基准。线上 Decode 的张量大小、通信占比与实际重叠需另采时间线验证。",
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
    title: "144 次 Slice 与 KV 布局",
    context: "Qwen3-8B · Eager 轨迹 · u=0.75 · 1,678 块",
    scope: "整池大 Slice 与 FIA 核 · 各自累计",
    kernels: [
      { name: "aclnnContiguous_SliceAiCore_Slice", count: 144, totalUs: 92310.6, role: "kv" },
      { name: "FIA", count: 108, totalUs: 2356, role: "weight" },
    ],
    observation:
      "K、V 按页交错，单独取出后跨页不连续。两个 Decode 步各触发 36 层 × 2 次整池复制，合计 92.3106 ms，占设备算子总时间 62.220%。全部 290 次 Slice 则占 62.463%。",
    boundary: "FIA 指实际注意力核。线上 u=0.85 的 FULL 图缺少设备时间线，图内是否重放同等整池复制仍待验证。",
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
    title: "4P4D 拆池与 Eager 混杂",
    context: "Qwen3-30B-A3B · 输入 262 / 输出 128 tokens · c=1",
    scope: "服务端到端 TPOT · 无逐核拆分",
    kernels: [],
    tpot: [
      { name: "四卡混部 Graph", ms: 77.9 },
      { name: "八卡 4P4D Eager", ms: 307.83 },
    ],
    observation:
      "P 池 7 次离散采样均为 Running: 0。最慢 rank 一次 ADXL 读取仅 16.64 ms，无法解释 D 端后续 127 步每步多出的 229.93 ms。TPOT 升至原来的 3.952 倍。",
    boundary:
      "P 池采样只代表瞬时状态。拆池同时启用双端 Eager、关闭前缀缓存、设 max_model_len=16384 并将 u 从 0.88 调至 0.85。D 端 MoE 逐层提交与跨卡同步是候选原因，需固定拓扑做单变量对照。",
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
