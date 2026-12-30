import { WAVE4_DEMO_PRESET_DEFAULTS } from "../../sim/modelspec/demoPresets";
import { retry, startup } from "../../sim/town/examples";
import type { Inputs } from "../../sim/town/samples";
import { wikiTargetVersion } from "../wiki/versionWindow";
import type { Site } from "./catalogue";
import type { Lesson } from "./lessons";

function example(id: string) {
  const preset =
    id.startsWith("glm-") || id === "linear-attention" || id === "sparse-attention"
      ? "glm-5-3-flash"
      : id.startsWith("deepseek-") || id === "engram-conditional-memory"
        ? "deepseek-v4-1-flash"
        : id === "mla"
          ? "deepseek-v3-mla"
          : null;
  return WAVE4_DEMO_PRESET_DEFAULTS.find((p) => p.id === preset);
}

export interface WorkshopLinkOverrides {
  readonly batchTokens?: number;
  readonly u?: number;
  readonly version?: "v0.34.0" | "main";
  readonly preset?: string;
}

// Never forward arbitrary search params or a command. Only fields accepted by
// the workbench's calculator and workload readers cross the route boundary.
export function workshopLink(
  site: Site,
  lesson?: { key: Lesson; inputs: Inputs },
  overrides?: WorkshopLinkOverrides,
) {
  // The town catalogue already binds canonical IDs, even before the reader snapshot loads.
  const canonicalId = site.id;
  const n = site.chapter;
  const demo = lesson ? undefined : example(canonicalId);
  const multimodal =
    !lesson && (canonicalId === "multimodal-inference" || canonicalId === "multimodal-encoder-cache");
  const pd =
    (n === 35 && canonicalId !== "netloader-guide") ||
    canonicalId === "glm-5-3-flash-pd-and-offload" ||
    canonicalId === "deepseek-serving-case";
  const moe = n === 34 || n === 10;
  const cfg = new URLSearchParams({
    fromPage: canonicalId,
    version: wikiTargetVersion(canonicalId),
    preset: multimodal ? "qwen3-vl-8b-instruct" : moe ? "qwen3-30b-a3b" : "qwen3-8b",
    card: "a2-64g",
    precision: moe ? "w8a8_dynamic" : "bf16",
    bs: "128",
    maxLen: "32768",
    tp: moe || n === 30 || n === 31 ? "4" : "1",
    pp: n === 32 ? "2" : "1",
    dp: n === 33 ? "2" : "1",
    ep: moe ? "1" : "0",
  });
  function set(k: string, v: number) {
    cfg.set(k, String(v));
  }
  function load(input: number, output: number, concurrency: number) {
    set("load.input", input);
    set("load.output", output);
    set("load.concurrency", concurrency);
  }
  if (multimodal) {
    set("vit", 1);
  }
  if (demo) {
    cfg.set("preset", demo.id);
    cfg.set("precision", demo.recommendedPrecision);
    set("tp", demo.recommendedTp);
    set("pp", demo.recommendedPp);
    set("dp", demo.recommendedDp);
    set("ep", Number(demo.recommendedEnableEp));
  } else if (n === 24 || canonicalId === "quantization-methods") {
    cfg.set("precision", "w8a8_dynamic");
  }
  if (pd) {
    cfg.set("topology", "pd");
    // MooncakeConnectorV1 for the connector reference page; pd-disaggregation (#35) & GLM PD keep
    // MooncakeLayerwiseConnector to preserve the V25 workbench URL contract (urlCodecV25.test.ts).
    cfg.set(
      "connector",
      canonicalId === "mooncake-connector" ? "MooncakeConnectorV1" : "MooncakeLayerwiseConnector",
    );
    set("pCount", 1);
    set("dCount", 1);
  }
  if (n === 20) {
    load(8192, 16, 2);
    set("batchTokens", 256);
  } else if (!demo && (n === 36 || n === 37 || n === 38 || n === 40)) {
    const stage = n === 38 ? retry : startup;
    set("hbm", stage.visible);
    set("u", stage.utilization);
  }
  if (lesson) {
    const { request, benchmark, network, hardware } = lesson.inputs;
    switch (lesson.key) {
      case "benchmark":
        load(benchmark.input, benchmark.output, benchmark.limit);
        if (!benchmark.closed) set("load.qps", benchmark.rate);
        break;
      case "hardware":
        set("maxLen", hardware.context);
        cfg.set("precision", hardware.bits === 4 ? "w4a8" : hardware.bits === 8 ? "w8a8" : "bf16");
        break;
      case "network":
        set("tp", network.ranks);
        break;
      case "request":
        load(request.input, 1, 1);
        break;
    }
  }
  if (overrides?.version) {
    cfg.set("version", overrides.version);
  }
  if (overrides?.preset) {
    cfg.set("preset", overrides.preset);
  }
  if (overrides?.batchTokens !== undefined) {
    set("batchTokens", overrides.batchTokens);
  }
  if (overrides?.u !== undefined) {
    set("u", overrides.u);
  }
  return `#/tools?${cfg}`;
}

const CHAPTER_QWEN_STEP: Readonly<Record<number, number>> = {
  1: 16, // 两轮前向 Prefill → Decode 循环
  2: 1, // BPE 分词与 Token ID
  3: 2, // Embedding 按行查表
  4: 4, // Y = XW 批量线性投影矩阵乘
  5: 8, // QKV 分组注意力打分与因果掩码
  6: 6, // RoPE 旋转位置编码
  7: 4, // GQA 多查询头共享 K/V 投影
  8: 12, // SwiGLU 门控前馈与残差
  9: 14, // 多层同构残差递推
  10: 12, // 稀疏 MoE Top-k 路由与加权归约
  11: 15, // 末行隐藏态与独立 lm_head
  12: 16, // Softmax 温度与选词采样
};

const RUNTIME_STAGE_CHAPTERS: ReadonlySet<number> = new Set([
  13, // Prefill 与 Decode 算力/带宽瓶颈
  15, // 在线请求旅程与 TTFT 口径
  16, // 流式增量反分词与 SSE
  17, // Continuous Batching 步级调度
  18, // PagedAttention 等长物理块
  19, // Block Table 逻辑到物理映射
  20, // Chunked Prefill 分块混排
  21, // Prefix Caching 前缀命中
  22, // Scheduler 预算、复用与抢占
  25, // Roofline 算力墙 vs 带宽墙
  27, // 存储层级与分块搬运
  28, // AI Core 双缓冲流水
  29, // FlashAttention 在线 Softmax
  30, // 集合通信原语与带宽
]);

export interface RpgPracticeLink {
  readonly href: string;
  readonly label: string;
}

/**
 * Topic-matched interactive lab target for RPG NPC dialogue cards:
 * - Ch 01–12 (Acts 1–3 single-layer tensor/matrix mechanics): Qwen3 step-by-step compute player (`/#/model`)
 * - Ch 26 (Ascend hardware hierarchy): 3D hardware anatomy viewer (`/#/hardware`)
 * - Ch 39 (Inference benchmarking): Workbench Act 02 performance sweep (`stage=perf`)
 * - Runtime scheduling / Roofline / latency chapters: Workbench Act 02 live simulation (`stage=live`)
 * - Memory capacity / quantization / multi-card parallel & PD deployment: Workbench Act 01 (`stage=deploy`)
 */
export function rpgPracticeLink(site: Site, overrides?: WorkshopLinkOverrides): RpgPracticeLink {
  const n = site.chapter;
  const qwenStep = CHAPTER_QWEN_STEP[n];
  if (qwenStep !== undefined) {
    const sp = new URLSearchParams({
      model: "qwen3-8b",
      variant: n === 10 ? "30b-a3b" : "8b",
      view: "play",
      step: String(qwenStep),
      fromPage: site.id,
    });
    return {
      href: `#/model?${sp}`,
      label: "模型计算演示",
    };
  }
  if (n === 26 && site.id === "hardware-devices") {
    const sp = new URLSearchParams({
      vendor: "ascend",
      level: "2",
      fromPage: site.id,
    });
    return {
      href: `#/hardware?${sp}`,
      label: "3D 硬件拆解",
    };
  }
  const baseHref = workshopLink(site, undefined, overrides);
  if (n === 39) {
    return {
      href: `${baseHref}&stage=perf`,
      label: "压测曲线仿真",
    };
  }
  if (RUNTIME_STAGE_CHAPTERS.has(n)) {
    return {
      href: `${baseHref}&stage=live`,
      label: "运行性能仿真",
    };
  }
  return {
    href: baseHref,
    label: "部署与显存试算",
  };
}
