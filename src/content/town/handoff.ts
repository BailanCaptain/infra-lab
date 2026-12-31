import { WAVE4_DEMO_PRESET_DEFAULTS } from "../../sim/modelspec/demoPresets";
import type { AscendCalcCardId } from "../../sim/modelspec/deployCards";
import type { SupportedPdConnector } from "../../sim/modelspec/scriptImporter";
import { needsYamlAstRedaction, sanitizeDiagnosticTextFast } from "../../sim/shared/fastCredentialRedactor";
import { retry, startup } from "../../sim/town/examples";
import type { Inputs } from "../../sim/town/samples";
import { wikiTargetVersion } from "../wiki/versionWindow";
import { binding } from "./binding";
import type { Site } from "./catalogue";
import type { Lesson } from "./lessons";

function example(id: string) {
  const preset =
    id.startsWith("glm-") ||
    id === "linear-attention" ||
    id === "sparse-attention" ||
    id === "one-request" ||
    id === "concurrent-requests"
      ? "glm-5-3-flash"
      : id.startsWith("deepseek-") ||
          id === "engram-conditional-memory" ||
          id === binding.V29 ||
          id === binding.V30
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
  readonly anchor?: string;
  readonly card?: AscendCalcCardId;
  readonly topology?: "mixed" | "pd";
  readonly connector?: SupportedPdConnector;
  readonly load?: { input: number; output: number; concurrency: number };
}

type LessonContext = { key: Lesson; inputs: Inputs };

// Use the learning intent's slug alphabet and the workbench return link's stricter length limit.
function wikiOrigin(fromPage: string, anchor?: string): Record<string, string> {
  if (
    anchor &&
    anchor.length <= 128 &&
    /^[\p{L}\p{M}\p{N}\p{Pc}-]+$/u.test(anchor) &&
    !needsYamlAstRedaction(anchor) &&
    sanitizeDiagnosticTextFast(anchor).redactionCount === 0
  ) {
    return { fromPage, fromAnchor: anchor };
  }
  return { fromPage };
}

// Never forward arbitrary search params or a command. Only fields accepted by
// the workbench's calculator and workload readers cross the route boundary.
export function workshopLink(site: Site, lesson?: LessonContext, overrides?: WorkshopLinkOverrides) {
  // The town catalogue already binds canonical IDs, even before the reader snapshot loads.
  const canonicalId = site.id;
  const n = site.chapter;
  const demo = lesson ? undefined : example(canonicalId);
  const multimodal =
    !lesson && (canonicalId === "multimodal-inference" || canonicalId === "multimodal-encoder-cache");
  const defaultPd =
    canonicalId === "pd-disaggregation" ||
    canonicalId === "mooncake-connector" ||
    canonicalId === "epd-disaggregation" ||
    canonicalId === "dyntra-lb" ||
    canonicalId === "glm-5-3-flash-pd-and-offload" ||
    canonicalId === "deepseek-serving-case";
  const moe = n === 34 || n === 10;
  const cfg = new URLSearchParams({
    ...wikiOrigin(canonicalId, overrides?.anchor),
    version: wikiTargetVersion(canonicalId),
    preset: multimodal ? "qwen3-vl-8b-instruct" : moe ? "qwen3-30b-a3b" : "qwen3-8b",
    card: overrides?.card ?? "a2-64g",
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
  const topology = overrides?.topology ?? (defaultPd ? "pd" : "mixed");
  if (topology === "pd") {
    cfg.set("topology", "pd");
    // MooncakeConnectorV1 for the connector reference page; pd-disaggregation (#35) & GLM PD keep
    // MooncakeLayerwiseConnector to preserve the V25 workbench URL contract (urlCodecV25.test.ts).
    cfg.set(
      "connector",
      overrides?.connector ??
        (canonicalId === "mooncake-connector" ? "MooncakeConnectorV1" : "MooncakeLayerwiseConnector"),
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
        cfg.set("wb.axis", benchmark.closed ? "closed" : "open");
        set("wb.x", benchmark.closed ? benchmark.limit : benchmark.rate);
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
  if (overrides?.load) {
    const { input, output, concurrency } = overrides.load;
    load(input, output, concurrency);
  }
  return `#/tools?${cfg}`;
}

const stageLabels = {
  deploy: "显存与部署试算",
  live: "运行性能仿真",
  perf: "压测曲线仿真",
} as const;
type Stage = keyof typeof stageLabels;

const lessonStages: Record<Lesson, Stage> = {
  request: "live",
  network: "live",
  hardware: "deploy", // The memory budget lesson hands precision and context length to the calculator.
  benchmark: "perf",
};

type Practice =
  | Stage
  | { step: number; variant?: "30b-a3b" }
  | { catalog: string }
  | { model: "atlas-800t-a2" | "atlas-800i-a3" | "atlas-950"; level: string; flow?: "interconnect" };

const glm = { catalog: "glm-5-3-flash" };
const deepseek = { catalog: "deepseek-v4-1-flash" };

// A chapter sets the physical location. Only the page ID tells us which experiment to open.
// Keep this lightweight so entering the town never loads the model catalog or workbench.
const practiceById: Readonly<Record<string, Practice>> = {
  // Spine-40
  "request-overview": { step: 16 },
  token: { step: 1 },
  embedding: { step: 2 },
  "matmul-and-weights": { step: 10 }, // Output projection Ctx · W_o, linked back by the model player.
  "attention-qkv": { step: 8 },
  rope: { step: 6 },
  gqa: { step: 4 },
  "mlp-residual-norm": { step: 12 },
  "layers-and-hidden": { step: 14 },
  moe: { step: 12, variant: "30b-a3b" },
  "lm-head": { step: 15 },
  sampling: { step: 16 },
  prefill: "live",
  "kv-cache": "deploy",
  "request-journey": "live",
  "streaming-output": "live",
  "continuous-batching": "live",
  "paged-attention": "live",
  "block-table": "live",
  "chunked-prefill": "live",
  "prefix-caching": "live",
  "vllm-scheduler": "live",
  "hf-model-anatomy": { catalog: "qwen3-8b" },
  quantization: "deploy",
  "roofline-and-metrics": "live",
  "hardware-devices": { model: "atlas-800t-a2", level: "2" },
  "memory-hierarchy-and-data-movement": "live",
  "ai-core": "live",
  "ascend-flash-attention": "live",
  "collective-communication": "live",
  "tensor-parallel": "deploy",
  "pipeline-parallel": "deploy",
  "data-parallel": "deploy",
  "expert-parallel": "deploy",
  "pd-disaggregation": "deploy",
  "npu-worker-lifecycle": "deploy",
  "kv-cache-memory-profiling": "deploy",
  "ascend-env-and-serve": "deploy",
  "inference-benchmarking": "perf",
  "inference-troubleshooting": "deploy",

  // Model structures and case studies, including the two archive boards.
  "multimodal-inference": { catalog: "qwen3-vl-8b-instruct" },
  "multimodal-encoder-cache": "deploy",
  "sampling-advanced": { step: 16 },
  "structured-output": { step: 16 },
  "pooling-and-non-ar": "live",
  mla: { catalog: "deepseek-v3-mla" },
  "sparse-attention": glm,
  "linear-attention": glm,
  "glm-5-3-flash": glm,
  "glm-5-3-flash-baseline": glm,
  "glm-5-3-flash-two-node": "deploy",
  "one-request": "live",
  "concurrent-requests": "live",
  "glm-5-3-flash-attention-and-dsa": glm,
  "glm-5-3-flash-mhc-and-moe": glm,
  "glm-5-3-flash-kv-and-mtp": glm,
  "glm-5-3-flash-parallel-comm": "deploy",
  "glm-5-3-flash-pd-and-offload": "deploy",
  "glm-5-3-flash-ascend-runtime": "live",
  "deepseek-serving-case": "deploy",
  "deepseek-v4-1-flash": deepseek,
  "engram-conditional-memory": deepseek,
  "layer-execution-and-kv-ownership": { catalog: "glm-5.4" },
  "ascend-910b3-measured-baseline": "perf",

  // Request execution, scheduling and device kernels.
  "request-teardown": "live",
  "swa-bounded-replay": "live",
  "speculative-decoding": "live",
  dspark: "live",
  "async-scheduling": "live",
  "short-request-first": "live",
  "batch-job-aware-scheduler": "live",
  "vllm-v1-shape": "live",
  "engine-processes": "live",
  "api-server-entry": "live",
  "vllm-engine-core": "live",
  "vllm-kv-block-allocation": "live",
  "request-call-chain": "live",
  "prepare-inputs-flow": "live",
  "npu-model-runner": "live",
  "model-runner-v2": "live",
  "attention-backend-family": "live",
  "ops-and-kernels": "live",
  "op-to-ai-core": "live",
  "graph-mode-layer": "live",
  "acl-graph": "live",
  "npugraph-ex": "live",
  "tensor-layout": "live",
  "attention-cost": "live",

  // Hardware, memory and distributed deployment.
  "ascend-950-architecture": { model: "atlas-950", level: "4" },
  "ascend-950-execution-interconnect": { model: "atlas-950", level: "4", flow: "interconnect" },
  "ai-qos": { model: "atlas-800i-a3", level: "4", flow: "interconnect" },
  "cluster-infrastructure-and-storage": { model: "atlas-800i-a3", level: "0" },
  "kv-cache-spec": "deploy",
  "device-memory": "deploy",
  "low-precision-formats": "deploy",
  "quantization-methods": "deploy",
  "kv-cache-quantization": "deploy",
  "quantization-evaluation": "deploy",
  "host-memory-and-hugepages": "deploy",
  "cann-hccl": "live",
  "sequence-parallel": "deploy",
  "fine-grained-tp": "deploy",
  "dynamic-chunked-pp": "deploy",
  "hccl-buffer": "deploy",
  "large-scale-ep": "deploy",
  "moe-comm-dispatch": "live",
  "context-parallel": "deploy",
  kvpp: "deploy",
  "dp-request-routing": "live",
  "balance-scheduling": "live",
  eplb: "deploy",
  "kv-cache-cpu-offload": "deploy",
  "kv-cache-layerwise-offload": "deploy",
  "kv-cache-sparse-offload": "deploy",
  "mooncake-connector": "deploy",
  "epd-disaggregation": "deploy",
  "dyntra-lb": "live",
  "recompute-scheduler": "live",
  "recompute-cpu-offload": "deploy",
  "kv-pool": "deploy",
  lmcache: "deploy",
  ucm: "deploy",

  // Platform, serving, performance and recovery.
  "ascend-model-onboarding": "deploy",
  "vllm-ascend-overview": "live",
  "platform-plugin-registration": "deploy",
  "vllm-platform-interface": "deploy",
  "npu-platform": "deploy",
  "ascend-patch-system": "live",
  "ascend-config-system": "deploy",
  "vllm-ascend-repo-map": "live",
  "reading-vllm-ascend": "live",
  "dev-new-model-and-custom-op": "live",
  "core-cli-params": "deploy",
  "v034-release-baseline": "deploy",
  "cpu-binding": "live",
  "ascend-runtime-and-tuning": "live",
  "inference-performance-walkthrough": "live",
  "inference-capacity-and-reliability": "perf",
  "aisbench-and-evalscope": "perf",
  "inference-performance-analysis": "live",
  "inference-performance-troubleshooting": "live",
  "batch-invariance": "live",
  "inference-correctness-troubleshooting": "live",
  "msprobe-accuracy-debug": "live",
  "cluster-serving": "deploy",
  lora: "deploy",
  "sleep-mode": "deploy",
  "vllm-ascend-for-rl": "live",
  "netloader-guide": "deploy",
  rfork: "deploy",
  "rfork-startup": "deploy",
  "rfork-identity": "deploy",
  "rfork-layout": "deploy",
  "rfork-transfer": "deploy",
  "rfork-lifecycle": "deploy",
  "rfork-config": "deploy",
  "rfork-troubleshooting": "deploy",
  "rfork-maintenance": "deploy",
  "moe-fault-recovery": "deploy",

  // Parameter pages have generated IDs. Resolve their stable valve keys via the catalogue binding.
  [binding.V1]: "live", // NPU graph
  [binding.V2]: "live", // static kernel
  [binding.V3]: "live", // super kernel
  [binding.V4]: "live", // fused norm + quant
  [binding.V5]: "live", // MLA prolog
  [binding.V6]: "deploy", // quantization mode
  [binding.V7]: "live", // SFA-DCP layout
  [binding.V8]: "live", // GDN prefill checkpoints
  [binding.V9]: "deploy", // weight layout
  [binding.V10]: "deploy", // FP8 mode
  [binding.V11]: "live", // fused MC2
  [binding.V12]: "live", // shared expert fusion
  [binding.V13]: "deploy", // expert offload
  [binding.V14]: "perf", // forced balanced routing for throughput tests
  [binding.V15]: "deploy", // EPLB placement and STAIR tuning (V15–V27)
  [binding.V16]: "deploy",
  [binding.V17]: "deploy",
  [binding.V18]: "deploy",
  [binding.V19]: "deploy",
  [binding.V20]: "deploy",
  [binding.V21]: "deploy",
  [binding.V22]: "deploy",
  [binding.V23]: "deploy",
  [binding.V24]: "deploy",
  [binding.V25]: "deploy",
  [binding.V26]: "deploy",
  [binding.V27]: "deploy",
  [binding.V28]: "live", // expert stream overlap
  [binding.V29]: deepseek, // Engram stream overlap has no A3 operator timings.
  [binding.V30]: "deploy", // shared Engram
  [binding.V31]: "live", // quantized AllReduce
  [binding.V32]: "deploy", // fine-grained TP
  [binding.V33]: "live", // fused overlap
  [binding.V34]: "deploy", // KV offload store
  [binding.V35]: "deploy", // PCP sharding
  [binding.V36]: "deploy",
  [binding.V37]: "deploy", // KVPP
  [binding.V38]: "deploy",
  [binding.V39]: "deploy", // layerwise transfer
  [binding.V40]: "deploy", // KV pool
  [binding.V41]: "deploy", // startup warmup
  [binding.V42]: "live", // CPU binding
  [binding.V43]: "live", // op timeout
  [binding.V44]: "live", // runtime configuration
  [binding.V45]: "live", // hot reload
  [binding.V46]: "live", // compilation
  [binding.V47]: "live", // XLite graph
  [binding.V48]: "live", // MC2
  [binding.V49]: "live",
  [binding.V50]: "deploy", // shared expert DP
  [binding.V51]: "live", // KV trace
  [binding.V52]: "deploy", // sparse KV offload
  [binding.V53]: "live", // runtime config path
  [binding.V54]: "live", // RL
};

export interface PracticeDestination {
  readonly href: string;
  readonly label: string;
}

export function sitePracticeDestination(
  site: Site,
  overrides?: WorkshopLinkOverrides,
  lesson?: LessonContext,
): PracticeDestination {
  const fromPage = site.id;
  const target = lesson ? lessonStages[lesson.key] : practiceById[fromPage];
  if (!target) throw new Error(`未配置工坊实践入口：${fromPage}`);
  if (typeof target === "string") {
    // Only the A3 clock and Mooncake V1 transfer have dynamic operator timing data.
    const config: WorkshopLinkOverrides | undefined =
      target === "deploy"
        ? overrides
        : {
            ...overrides,
            card: "a3-die64g",
            connector: "MooncakeConnectorV1",
            ...(fromPage === "one-request" && !lesson
              ? { load: { input: 4, output: 16, concurrency: 1 } }
              : {}),
          };
    return {
      href: `${workshopLink(site, lesson, config)}&stage=${target}`,
      label: stageLabels[target],
    };
  }
  const origin = wikiOrigin(fromPage, overrides?.anchor);
  if ("step" in target) {
    const params = new URLSearchParams({
      step: String(target.step),
      model: "qwen3-8b",
      variant: target.variant ?? "8b",
      view: "play",
      ...origin,
    });
    return { href: `#/model?${params}`, label: "模型计算演示" };
  }
  if ("catalog" in target) {
    const params = new URLSearchParams({ catalog: "1", id: target.catalog, ...origin });
    if (overrides?.version) params.set("version", overrides.version);
    return { href: `#/model?${params}`, label: "模型架构图谱" };
  }
  const params = new URLSearchParams({ vendor: "ascend", ...target, ...origin });
  return { href: `#/hardware?${params}`, label: "3D 硬件拆解" };
}
