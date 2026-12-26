import { WAVE4_DEMO_PRESETS } from "../../sim/modelspec/deployCalculator";
import { retry, startup } from "../../sim/town/examples";
import type { Settings } from "../../sim/town/replay";
import type { Inputs } from "../../sim/town/samples";
import { resolveToolDeepLink } from "../wiki/toolDeeplinks";
import type { Site } from "./catalogue";
import type { Lesson } from "./lessons";

function example(id: string) {
  const preset = id.startsWith("glm-")
    ? "glm-5-3-flash"
    : id.startsWith("deepseek-")
      ? "deepseek-v4-1-flash"
      : id === "mla"
        ? "deepseek-v3-mla"
        : id === "linear-attention"
          ? "hybrid-kda-gqa"
          : id === "sparse-attention"
            ? "csa2-sparse-mla"
            : id === "engram-conditional-memory"
              ? "engram-conditional"
              : null;
  return WAVE4_DEMO_PRESETS.find((p) => p.id === preset);
}

// Never forward arbitrary search params or a command. Only fields accepted by
// the workbench's calculator and workload readers cross the route boundary.
export function workshopLink(site: Site, game?: Settings, lesson?: { key: Lesson; inputs: Inputs }) {
  const { canonicalId } = resolveToolDeepLink(site.id);
  const n = site.chapter;
  const fault = game?.id === 5;
  const demo = game || lesson ? undefined : example(canonicalId);
  const pd = game
    ? game.id === 4
    : n === 35 || canonicalId === "glm-5-3-flash-pd-and-offload" || canonicalId === "deepseek-serving-case";
  const moe = fault || (!game && (n === 34 || n === 10));
  const cfg = new URLSearchParams({
    tab: "calculator",
    fromPage: canonicalId,
    preset: moe ? "qwen3-30b-a3b" : "qwen3-8b",
    card: "a2-64g",
    precision: moe ? "w8a8_dynamic" : "bf16",
    bs: "128",
    maxLen: fault ? "16384" : "32768",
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
  if (demo) {
    cfg.set("preset", demo.id);
    cfg.set("precision", demo.recommendedPrecision);
    set("tp", demo.recommendedTp);
    set("pp", demo.recommendedPp);
    set("dp", demo.recommendedDp);
    set("ep", Number(demo.recommendedEnableEp));
  } else if (!game && (n === 24 || canonicalId === "quantization-methods"))
    cfg.set("precision", "w8a8_dynamic");
  if (pd) {
    cfg.set("topology", "pd");
    cfg.set("connector", "MooncakeLayerwiseConnector");
    set("pCount", 1);
    set("dCount", game?.docks ?? 1);
  }
  if (fault) {
    cfg.set("u", (game.utilization / 100).toFixed(2));
    cfg.set("devices", "0,1,2,3");
  } else if (game?.id === 1) {
    set("maxLen", 2048);
    set("batchTokens", game.budget);
    set("maxSeqs", 2);
    load(1536, 2, 2);
    set("load.first", 65);
    set("load.next", 12);
  } else if (game?.id === 2) {
    set("maxLen", 2048);
    set("batchTokens", 2048);
    set("maxSeqs", 2);
    load(1024, 3, 2);
  } else if (game?.id === 3) {
    set("maxSeqs", 2);
    load(game.tokens, 1, 2);
  } else if (game?.id === 4) {
    // The simulator counts two-token teaching blocks. The deployed
    // calculator accepts block sizes starting at 16.
    set("bs", 16);
    set("maxLen", 32);
    set("maxSeqs", 1);
    set("batchTokens", 4);
    load(4, 3, 3);
  } else if (n === 20) {
    load(8192, 16, 2);
    set("batchTokens", 256);
  } else if (!game && !demo && (n === 36 || n === 37 || n === 38 || n === 40)) {
    const stage = n === 38 ? retry : startup;
    set("hbm", stage.visible);
    set("u", stage.utilization);
  }
  if (lesson) {
    const { request, benchmark, network, hardware } = lesson.inputs;
    switch (lesson.key) {
      case "benchmark":
        load(benchmark.input, benchmark.output, benchmark.limit);
        set("load.qps", benchmark.rate);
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
  return `#/tools?${cfg.toString()}`;
}
