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
