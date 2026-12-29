/**
 * 知识库目录的唯一编排处：按知识主题组织，课程 chapters 只保留课程关联。
 * 已编排页面优先；RFork/参数/记录按各自规则归位；新教学页显式等待编排。
 * 不用页型、生成来源或课程章号猜测知识主题，每页只出现一次。
 */
import { pageDisplayTitle } from "./param-display";
import { PRIMARY_READING_STOP_SET } from "./reading-paths";
import type { TocPartId, TocPlacement } from "./refs";

export type ReadingTrack = "spine-40" | "mainline" | "advanced";

export type TocActKind = "act" | "pavilion";

export interface TocAct {
  readonly id:
    | "act-1-model"
    | "act-2-inference"
    | "act-3-scale"
    | "act-4-production"
    | "pavilion-cases"
    | "pavilion-reference";
  readonly kind: TocActKind;
  readonly label: string;
  readonly title: string;
  readonly blurb: string;
  readonly partIds: readonly TocPartId[];
}

export const ACTS: readonly TocAct[] = [
  {
    id: "act-1-model",
    kind: "act",
    label: "第一幕",
    title: "穿过模型",
    blurb: "从输入一句话变成 token、穿过所有层到预测出下一个词",
    partIds: ["models"],
  },
  {
    id: "act-2-inference",
    kind: "act",
    label: "第二幕",
    title: "穿过推理系统",
    blurb: "从用户敲下回车、分页借块、引擎排班到 NPU 编译图流式吐字",
    partIds: ["inference", "execution"],
  },
  {
    id: "act-3-scale",
    kind: "act",
    label: "第三幕",
    title: "突破单卡极限",
    blurb: "向昇腾芯片深处、低比特量化、多机并行与分离卸载突围",
    partIds: ["hardware", "distributed", "disaggregation"],
  },
  {
    id: "act-4-production",
    kind: "act",
    label: "第四幕",
    title: "真实生产落地",
    blurb: "从敲下 vllm serve 冷启动七步到调参压测与救火排障",
    partIds: ["onboarding", "performance"],
  },
  {
    id: "pavilion-cases",
    kind: "pavilion",
    label: "独立全案馆",
    title: "旗舰异构全案与弹性快载专题",
    blurb: "GLM-5.3-Flash 双机 16 卡、DeepSeek-V4.1 百万上下文与 RFork 零拷贝快载",
    partIds: ["cases", "rfork"],
  },
  {
    id: "pavilion-reference",
    kind: "pavilion",
    label: "速查字典馆",
    title: "现役参数字典与实测工程档案",
    blurb: "additional_config 参数字典、昇腾真机实测与全案来源基线",
    partIds: ["params", "references"],
  },
] as const;

export interface TocActGroup<P> {
  readonly act: TocAct;
  readonly parts: TocPart<P>[];
}

export function groupTocByAct<P>(parts: readonly TocPart<P>[]): TocActGroup<P>[] {
  const byId = new Map(parts.map((part) => [part.id, part]));
  const groups: TocActGroup<P>[] = [];
  for (const act of ACTS) {
    const matched = act.partIds.flatMap((id) => {
      const found = byId.get(id);
      return found ? [found] : [];
    });
    if (matched.length > 0) groups.push({ act, parts: matched });
  }
  return groups;
}

export interface TocPage {
  toc?: TocPlacement | undefined;
  id: string;
  title: string;
  shortTitle?: string | undefined;
  displayTitle?: string | undefined;
  type: string;
  chapters: string[];
  order: number;
  origin?: string;
}

export interface TocSection<P> {
  title: string;
  track?: ReadingTrack | undefined;
  pages: P[];
}

export interface TocPart<P> {
  id: TocPartId;
  title: string;
  blurb: string;
  sections: TocSection<P>[];
}

const PARTS: Pick<TocPart<never>, "id" | "title" | "blurb">[] = [
  {
    id: "models",
    title: "穿过模型：分词嵌入、层内前向与采样选词",
    blurb: "从输入文本变为 token、穿过每一层 Attention 与 MLP 到采样预测出下一个词",
  },
  {
    id: "inference",
    title: "穿过推理服务（机制篇）：敲下回车、分页借块、同车排班与流式吐字",
    blurb: "零源码门槛讲透在线请求的并发排班、分页 KV 显存池、注意力压缩与投机解码",
  },
  {
    id: "execution",
    title: "走入引擎内部（链路篇）：从 API Server 进门到 NPU 编译图回放",
    blurb: "掀开 vLLM V1 与 vllm-ascend 机盖，沿请求走通三进程、Scheduler、Runner 与 ACLGraph",
  },
  {
    id: "hardware",
    title: "昇腾单卡硬件、存储搬运与低比特量化",
    blurb: "Roofline 性能三角、四族昇腾硬件、五级存储与 AI Core，及低比特量化全链路",
  },
  {
    id: "distributed",
    title: "多卡集合通信与分布式并行策略",
    blurb: "HCCL 通信底座、四维基础并行、高阶耦合链与 DP/EP 动态负载均衡",
  },
  {
    id: "disaggregation",
    title: "分级 KV 卸载、PD 分离与跨实例缓存池",
    blurb: "本机 DRAM 分级卸载、跨机 PD/EPD 分离与跨实例共享外置 KV 缓存池",
  },
  {
    id: "onboarding",
    title: "新模型上线、vllm serve 冷启动与二次开发",
    blurb: "上线准备三步曲、两仓插件接入与冷启动七步显存摸底，以及新模型与算子二次开发",
  },
  {
    id: "performance",
    title: "核心调参、基准压测、在线运维与救火排障手册",
    blurb: "核心 CLI 调优、版本升级避坑、压测容量与性能/精度救火专道，以及多实例集群与 RL 弹性切换",
  },
  {
    id: "cases",
    title: "旗舰异构模型端到端全案解剖",
    blurb: "GLM-5.3-Flash 双机 16 卡全案分册与 DeepSeek-V4.1-Flash 百万上下文部署实践",
  },
  {
    id: "rfork",
    title: "RFork 跨实例零拷贝权重快载专题",
    blurb: "跨实例零拷贝权重快载专题：机制、租约容灾与排障定位",
  },
  {
    id: "params",
    title: "additional_config 现役参数字典",
    blurb: "现役配置定义、默认值、约束线索及 v0.34.0 与 main 双版本演进矩阵",
  },
  {
    id: "references",
    title: "真机实测与全案来源基线",
    blurb: "昇腾 910B3 真机实测数据、劣化对账与旗舰全案来源基线",
  },
];

type CuratedSection = {
  title: string;
  track: "mainline" | "advanced";
  pages: string[];
};

/** 稳定页面 id 决定主位置，组内顺序按零倒挂学习依赖编排。 */
const CURATED: Partial<Record<TocPartId, CuratedSection[]>> = {
  models: [
    {
      title: "主线走廊 · 跟着 Token 穿过整座模型",
      track: "mainline",
      pages: [
        "request-overview",
        "token",
        "embedding",
        "matmul-and-weights",
        "attention-qkv",
        "rope",
        "gqa",
        "mlp-residual-norm",
        "layers-and-hidden",
        "lm-head",
        "sampling",
      ],
    },
    {
      title: "现代模型结构演进 · MoE 与多模态视觉输入",
      track: "advanced",
      pages: ["moe", "multimodal-inference", "multimodal-encoder-cache"],
    },
    {
      title: "采样进阶、文法约束与非自回归任务",
      track: "advanced",
      pages: ["sampling-advanced", "structured-output", "pooling-and-non-ar"],
    },
  ],
  inference: [
    {
      title: "主线走廊 · 一条在线请求的服务机制闭环",
      track: "mainline",
      pages: [
        "request-journey",
        "prefill",
        "kv-cache",
        "paged-attention",
        "block-table",
        "continuous-batching",
        "chunked-prefill",
        "streaming-output",
        "request-teardown",
      ],
    },
    {
      title: "注意力缓存压缩与线性/滑窗状态变体",
      track: "advanced",
      pages: [
        "layer-execution-and-kv-ownership",
        "kv-cache-spec",
        "mla",
        "sparse-attention",
        "linear-attention",
        "swa-bounded-replay",
      ],
    },
    {
      title: "前缀复用、投机解码与进阶调度策略",
      track: "advanced",
      pages: [
        "prefix-caching",
        "speculative-decoding",
        "dspark",
        "async-scheduling",
        "short-request-first",
        "batch-job-aware-scheduler",
      ],
    },
  ],
  execution: [
    {
      title: "前端进门、三进程通信与 EngineCore 排班借块",
      track: "mainline",
      pages: [
        "vllm-v1-shape",
        "engine-processes",
        "api-server-entry",
        "vllm-engine-core",
        "vllm-scheduler",
        "vllm-kv-block-allocation",
        "request-call-chain",
      ],
    },
    {
      title: "卡上拼张量、算子下发与昇腾编译图回放",
      track: "mainline",
      pages: [
        "prepare-inputs-flow",
        "npu-model-runner",
        "model-runner-v2",
        "attention-backend-family",
        "ops-and-kernels",
        "op-to-ai-core",
        "graph-mode-layer",
        "acl-graph",
        "npugraph-ex",
      ],
    },
  ],
  hardware: [
    {
      title: "硬件底座、五级存储与注意力算子主线",
      track: "mainline",
      pages: [
        "roofline-and-metrics",
        "hardware-devices",
        "memory-hierarchy-and-data-movement",
        "device-memory",
        "ai-core",
        "tensor-layout",
        "ascend-flash-attention",
      ],
    },
    {
      title: "低比特数值与量化全链路",
      track: "mainline",
      pages: [
        "low-precision-formats",
        "quantization",
        "quantization-methods",
        "kv-cache-quantization",
        "quantization-evaluation",
      ],
    },
    {
      title: "宿主机大页、注意力总账与昇腾 950 超节点架构",
      track: "advanced",
      pages: [
        "host-memory-and-hugepages",
        "attention-cost",
        "ascend-950-architecture",
        "ascend-950-execution-interconnect",
        "ai-qos",
      ],
    },
  ],
  distributed: [
    {
      title: "通信底座与四大基础并行主线",
      track: "mainline",
      pages: [
        "collective-communication",
        "cann-hccl",
        "cluster-infrastructure-and-storage",
        "tensor-parallel",
        "pipeline-parallel",
        "data-parallel",
        "expert-parallel",
      ],
    },
    {
      title: "高阶并行耦合与百万长序列切分",
      track: "advanced",
      pages: [
        "sequence-parallel",
        "fine-grained-tp",
        "dynamic-chunked-pp",
        "hccl-buffer",
        "large-scale-ep",
        "moe-comm-dispatch",
        "context-parallel",
        "kvpp",
      ],
    },
    {
      title: "DP 流量路由与 EP 专家动态负载均衡",
      track: "advanced",
      pages: ["dp-request-routing", "balance-scheduling", "eplb", "moe-fault-recovery"],
    },
  ],
  disaggregation: [
    {
      title: "本机分级卸载（向宿主机 DRAM 借容量）",
      track: "mainline",
      pages: ["kv-cache-cpu-offload", "kv-cache-layerwise-offload", "kv-cache-sparse-offload"],
    },
    {
      title: "跨机 PD / EPD 分离架构（算力与带宽拆池解耦）",
      track: "mainline",
      pages: [
        "pd-disaggregation",
        "mooncake-connector",
        "epd-disaggregation",
        "dyntra-lb",
        "recompute-scheduler",
        "recompute-cpu-offload",
      ],
    },
    {
      title: "跨实例共享外置 KV 缓存池",
      track: "advanced",
      pages: ["kv-pool", "lmcache", "ucm"],
    },
  ],
  onboarding: [
    {
      title: "上线准备与最小起服三步曲",
      track: "mainline",
      pages: ["hf-model-anatomy", "ascend-model-onboarding", "ascend-env-and-serve"],
    },
    {
      title: "敲下 vllm serve 之后：两仓插件接入与冷启动七步流水",
      track: "mainline",
      pages: [
        "vllm-ascend-overview",
        "platform-plugin-registration",
        "vllm-platform-interface",
        "npu-platform",
        "ascend-patch-system",
        "ascend-config-system",
        "npu-worker-lifecycle",
        "kv-cache-memory-profiling",
      ],
    },
    {
      title: "两仓源码地图与新模型 / 自定义算子二次开发",
      track: "advanced",
      pages: ["vllm-ascend-repo-map", "reading-vllm-ascend", "dev-new-model-and-custom-op"],
    },
  ],
  performance: [
    {
      title: "核心参数调优、版本升级与运行时底座",
      track: "mainline",
      pages: ["core-cli-params", "v034-release-baseline", "cpu-binding", "ascend-runtime-and-tuning"],
    },
    {
      title: "排障总分诊台、基准压测与容量规划",
      track: "mainline",
      pages: [
        "inference-troubleshooting",
        "inference-performance-walkthrough",
        "inference-benchmarking",
        "inference-capacity-and-reliability",
        "aisbench-and-evalscope",
      ],
    },
    {
      title: "深度性能剖析与精度异常对齐专道",
      track: "mainline",
      pages: [
        "inference-performance-analysis",
        "inference-performance-troubleshooting",
        "batch-invariance",
        "inference-correctness-troubleshooting",
        "msprobe-accuracy-debug",
      ],
    },
    {
      title: "多实例集群服务、LoRA 与 RL 弹性权重热切换",
      track: "advanced",
      pages: ["cluster-serving", "lora", "sleep-mode", "vllm-ascend-for-rl", "netloader-guide"],
    },
  ],
  cases: [
    {
      title: "GLM-5.3-Flash 双机 16 卡全案",
      track: "mainline",
      pages: [
        "glm-5-3-flash",
        "glm-5-3-flash-two-node",
        "one-request",
        "concurrent-requests",
        "glm-5-3-flash-attention-and-dsa",
        "glm-5-3-flash-mhc-and-moe",
        "glm-5-3-flash-kv-and-mtp",
        "glm-5-3-flash-parallel-comm",
        "glm-5-3-flash-pd-and-offload",
        "glm-5-3-flash-ascend-runtime",
      ],
    },
    {
      title: "DeepSeek-V4.1-Flash 百万上下文与跨代部署全案",
      track: "mainline",
      pages: ["deepseek-serving-case", "deepseek-v4-1-flash", "engram-conditional-memory"],
    },
  ],
  params: [
    {
      title: "图编译、算子融合与排布加速",
      track: "advanced",
      pages: [
        "ascend-compilation-config-96a1ca690f23",
        "xlite-graph-config-cd5386561912",
        "enable-npugraph-ex-ffc890dd7afe",
        "enable-static-kernel-0a7b93dc8b97",
        "enable-super-kernel-ce990e186bfa",
        "fuse-norm-quant-65db0ee6a4f3",
        "enable-mlapo-e6204d2b22cd",
        "combine-quant-mode-2a3f7cd47997",
        "sfa-dcp-force-tmajor-restore-6d9c266d3ece",
        "gdn-internal-prefill-checkpoints-50f5ac80d583",
        "weight-nz-mode-b9cf06865b95",
        "fp8-mode-cc9d1189e501",
      ],
    },
    {
      title: "MoE 专家通信与 EPLB 动态均衡",
      track: "advanced",
      pages: [
        "mc2-comm-alg-c644846386be",
        "enable-prefill-mc2-82966213202e",
        "enable-shared-expert-dp-e8a35741ca23",
        "enable-fused-mc2-782bf6f2bf48",
        "megamoe-shared-expert-fusion-5a99901d47e6",
        "expert-offload-config-5bf72137ecdd",
        "enable-force-eplb-b7ec3661121f",
        "mode-11ac6282423a",
        "expert-placement-path-0a04e2307bf9",
        "stair-config-cca9e594a052",
        "load-window-bins-cc21068b082d",
        "load-risk-quantile-d89a080ba048",
        "relative-balance-threshold-bcbc40e7dc87",
        "absolute-balance-threshold-71578a0c428d",
        "rank-transfer-limit-99529b37d91d",
        "cross-node-transfer-limit-06ee92260b7a",
        "replica-search-num-stages-e4b10925ff97",
        "replica-search-beam-size-6556d1650a62",
        "replica-search-radius-cd3118b5aae5",
        "placement-search-backtrack-limit-82b03cef98b0",
      ],
    },
    {
      title: "多流通信重叠、长序列切分与外部 KV 池",
      track: "advanced",
      pages: [
        "multistream-overlap-shared-expert-8d7558953faf",
        "multistream-engram-overlap-29113aa3f8fc",
        "shared-engram-31bf0d820403",
        "quantized-all-reduce-config-3cc69e492011",
        "finegrained-tp-config-05b83fcdcf7d",
        "use-fused-overlap-75a180fff6ab",
        "store-port-base-3f61bb2f7c15",
        "enable-pcp-o-proj-weight-sharding-8528cf5af9c6",
        "enable-pcp-embedding-lmhead-weight-sharding-91c5a17a08c9",
        "kvpp-config-0445bd352140",
        "size-40a1c2ca47b8",
        "use-layerwise-b475778cd352",
        "kv-trace-7927dd9521ca",
        "sparse-kv-offload-config-81220056e53e",
        "kv-pool-range-debug-83e8b165addd",
      ],
    },
    {
      title: "运行期热重载、绑核与启动摸底",
      track: "advanced",
      pages: [
        "ascend-warmup-config-67c96ed9ab5c",
        "runtime-config-path-e23e596c2a2e",
        "rl-config-53bb8010d58c",
        "enable-cpu-binding-f0fbd89fe35b",
        "npu-op-timeout-seconds-b0b26172f243",
        "runtime-config-abb228bbf148",
        "runtime-config-hot-reload-9c9ab794933a",
      ],
    },
  ],
  references: [
    {
      title: "真机实测与全案来源基线",
      track: "advanced",
      pages: ["ascend-910b3-measured-baseline", "glm-5-3-flash-baseline"],
    },
  ],
};

const SECTION_TRACK_BY_ID = new Map<string, "mainline" | "advanced">();
const curatedIds = new Set<string>();
for (const sections of Object.values(CURATED)) {
  for (const section of sections ?? []) {
    for (const id of section.pages) {
      curatedIds.add(id);
      if (!SECTION_TRACK_BY_ID.has(id)) SECTION_TRACK_BY_ID.set(id, section.track);
    }
  }
}

export const CURATED_PAGE_IDS: ReadonlySet<string> = curatedIds;

export function hasCuratedTocPlacement(id: string): boolean {
  return CURATED_PAGE_IDS.has(id);
}

export function pageTrack(id: string): ReadingTrack {
  if (PRIMARY_READING_STOP_SET.has(id)) return "spine-40";
  return SECTION_TRACK_BY_ID.get(id) ?? "advanced";
}

const byOrder = <P extends TocPage>(a: P, b: P) =>
  a.order - b.order || pageDisplayTitle(a).localeCompare(pageDisplayTitle(b), "zh");

export function isRforkTopicPage(p: Pick<TocPage, "id" | "type" | "origin">): boolean {
  if (p.id !== "rfork" && !p.id.startsWith("rfork-")) return false;
  if (p.type === "source" || p.type === "pr" || p.type === "param") return false;
  if (p.origin === "chat" || p.origin === "pr") return false;
  return true;
}

const DIGITS = "零一二三四五六七八九";
/** 目录第 n 组（从 1 数）的中文序号：一…十、十一…九十九；超出范围退回阿拉伯数字。 */
export function partNumeral(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 99) return String(n);
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  if (tens === 0) return DIGITS.charAt(ones);
  return `${tens > 1 ? DIGITS.charAt(tens) : ""}十${ones > 0 ? DIGITS.charAt(ones) : ""}`;
}

export function buildToc<P extends TocPage>(pages: P[]): TocPart<P>[] {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const placed = new Set<string>();
  const take = (ids: string[]) =>
    ids.flatMap((id) => {
      const page = byId.get(id);
      if (!page || placed.has(id)) return [];
      placed.add(id);
      return [page];
    });
  const remaining = (matches: (p: P) => boolean) =>
    take(
      pages
        .filter((p) => !p.toc && matches(p))
        .sort(byOrder)
        .map((p) => p.id),
    );

  return PARTS.map((part): TocPart<P> => {
    const sections: TocSection<P>[] = (CURATED[part.id] ?? []).map((s) => ({
      title: s.title,
      track: s.track,
      pages: take(
        s.pages.filter((id) => {
          const explicit = byId.get(id)?.toc;
          return !explicit || (explicit.part === part.id && explicit.section === s.title);
        }),
      ),
    }));
    for (const page of pages.filter((p) => p.toc?.part === part.id).sort(byOrder)) {
      const title = page.toc!.section;
      const section = sections.find((s) => s.title === title);
      if (section) section.pages.push(...take([page.id]));
      else sections.push({ title, track: "advanced", pages: take([page.id]) });
    }
    if (part.id === "rfork") {
      const rforkDefaultTitle = "核心机制、配置与排障维护";
      const rest = remaining(isRforkTopicPage);
      const existing = sections.find((s) => s.title === rforkDefaultTitle);
      if (existing) existing.pages.push(...rest);
      else sections.push({ title: rforkDefaultTitle, track: "advanced", pages: rest });
    } else if (part.id === "params") {
      sections.push({
        title: "其他参数（待归组）",
        track: "advanced",
        pages: remaining((p) => p.type === "param").sort((a, b) =>
          pageDisplayTitle(a).localeCompare(pageDisplayTitle(b), "en"),
        ),
      });
    } else if (part.id === "references") {
      const appendOrPush = (title: string, extra: P[]) => {
        if (extra.length === 0) return;
        const existing = sections.find((s) => s.title === title);
        if (existing) existing.pages.push(...extra);
        else sections.push({ title, track: "advanced", pages: extra });
      };
      appendOrPush(
        "问答记录",
        remaining((p) => p.origin === "chat"),
      );
      appendOrPush(
        "PR 记录",
        remaining((p) => p.type === "pr" || p.origin === "pr"),
      );
      appendOrPush(
        "来源与版本依据",
        remaining((p) => p.type === "source"),
      );
      appendOrPush(
        "新增教学页（待编排）",
        remaining((p) => !p.toc && !isRforkTopicPage(p) && p.type !== "param"),
      );
    }
    return { ...part, sections: sections.filter((s) => s.pages.length > 0) };
  }).filter((part) => part.sections.length > 0);
}
