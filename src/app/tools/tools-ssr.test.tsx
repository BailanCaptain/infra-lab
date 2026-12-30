import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import type { FormulaRulerMode } from "../../content/wiki/toolFence";
import { ensureKernelsLoaded } from "../../sim/pareto/a3/kernels";
import { AppShell } from "../AppShell";
import { WikiFormulaRulerBlock } from "./FormulaRulerView";
import PagedMicroPoolView from "./PagedMicroPoolView";
import { InferenceWorkbench } from "./workbench/InferenceWorkbench";
import {
  encodeDoctorCommandParam,
  parseCalculatorQueryParams,
  parseCustomModelParam,
  serializeCustomModelForShare,
} from "./workbenchHandoff";

async function renderWorkbench(url: string): Promise<string> {
  const handler = createStaticHandler([
    { path: "/", Component: AppShell, children: [{ path: "tools", Component: InferenceWorkbench }] },
  ]);
  const ctx = await handler.query(new Request(url));
  if (ctx instanceof Response) throw new Error(`Unexpected redirect on ${url}`);
  const router = createStaticRouter(handler.dataRoutes, ctx);
  return renderToStaticMarkup(createElement(StaticRouterProvider, { router, context: ctx }));
}

describe("Unified InferenceWorkbench, WikiFormulaRulerBlock & PagedMicroPoolView SSR", () => {
  it("renders default Two-Act InferenceWorkbench (01 物理部署 | 02 运行与性能) and S1 challenge recipe", async () => {
    const home = await renderWorkbench("http://localhost/tools");
    expect(home).toContain('data-testid="tools-workbench"');
    expect(home).toContain('data-workbench="v25"');
    expect(home).toContain('data-stage="deploy"');
    expect(home).toContain('data-testid="wb2-deployment"');
    expect(home).toContain('data-testid="wb25-workbench-bar"');
    expect(home).toContain("异常档案");
    expect(home).not.toContain("SuperNode 对比");
    expect(home).toMatch(/wb2-load"[\s\S]*wb2-open-3d-hardware"[\s\S]*wb2-open-model-catalog"/);
    expect(home).toContain("01 物理部署");
    expect(home).toContain("02 运行与性能");
    expect(home).toContain('data-testid="wb2-ruler-prefill"');
    expect(home).toContain('data-testid="wb2-ruler-decode"');
    expect(home).not.toContain('data-testid="wb25-tab-perf"');

    const s1 = await renderWorkbench("http://localhost/tools?stage=deploy&wb.v=25&wb.recipe=s1");
    expect(s1).toContain('data-testid="tools-workbench"');
    expect(s1).toContain('data-workbench="v25"');
    expect(s1).toContain('data-stage="deploy"');
    expect(s1).toContain('data-testid="wb2-ruler-mixed"');
    expect(s1).toContain('data-testid="wb25-rx-keep-70k"');
    expect(s1).toContain('data-testid="wb25-rx-keep-budget"');
    expect(s1).toContain('data-testid="wb25-rx-fit-current-batch"');
    expect(s1).toContain('data-testid="wb25-enter-live-btn"');
    expect(s1).toContain("GLM-5.2");
    expect(s1).toContain("70,000");
    expect(s1).toContain("保住 70K");
  });

  it("renders legacy live, performance and comparison links in Act 02 via SSR", async () => {
    await ensureKernelsLoaded();

    // P2-9: Bare ?stage=live & ?stage=live&topology=pd default to Two-Act modern RuntimeStage
    const liveModern = await renderWorkbench("http://localhost/tools?stage=live");
    expect(liveModern).toContain('data-testid="tools-workbench"');
    expect(liveModern).toContain('data-stage="live"');
    expect(liveModern).toContain('data-testid="wb2-runtime"');
    expect(liveModern).not.toContain("SuperNode 对比");

    const liveModernPd = await renderWorkbench("http://localhost/tools?stage=live&topology=pd");
    expect(liveModernPd).toContain('data-stage="live"');
    expect(liveModernPd).toContain('data-topology="pd"');
    expect(liveModernPd).toContain('data-testid="wb2-runtime"');

    // Fixed traces stay available in the shared Act 02 shell.
    const liveV25Mixed = await renderWorkbench("http://localhost/tools?stage=live&wb.surface=v25");
    expect(liveV25Mixed).toContain('data-testid="tools-workbench"');
    expect(liveV25Mixed).toContain('data-workbench="v25"');
    expect(liveV25Mixed).toContain('data-stage="live"');
    expect(liveV25Mixed).toContain('data-testid="v25-score-stage"');
    expect(liveV25Mixed).toContain('data-testid="wb2-runtime"');
    expect(liveV25Mixed).toContain("#01");

    const liveV25Pd = await renderWorkbench("http://localhost/tools?stage=live&topology=pd&wb.surface=v25");
    expect(liveV25Pd).toContain('data-stage="live"');
    expect(liveV25Pd).toContain('data-topology="pd"');
    expect(liveV25Pd).toContain('data-testid="v25-score-stage"');
    expect(liveV25Pd).toContain("#17");

    const perf = await renderWorkbench("http://localhost/tools?stage=perf");
    expect(perf).toContain('data-stage="live"');
    expect(perf).toContain('data-panel="perf"');
    expect(perf).toContain('data-testid="wb25-perf-stage"');
    expect(perf).toContain('data-testid="wb2-runtime"');
    const compare = await renderWorkbench("http://localhost/tools?stage=compare");
    expect(compare).toContain('data-stage="live"');
    expect(compare).toContain('data-mode="ab"');
  });

  it("accepts external deep links (preset/card/tp/ep, topology=pd&pCount/dCount, cmd, and fromPage/fromAnchor) on unified workbench", async () => {
    const deepCalc = await renderWorkbench(
      "http://localhost/tools?preset=qwen3-30b-a3b&card=a2-64g&tp=4&ep=1&fromPage=gqa&fromAnchor=核心公式",
    );
    expect(deepCalc).toContain('data-testid="tools-workbench"');
    expect(deepCalc).toContain('data-workbench="v25"');
    expect(deepCalc).toContain('data-stage="deploy"');
    expect(deepCalc).toContain('data-testid="wb2-deployment"');
    expect(deepCalc).toContain("Qwen3-30B-A3B");
    expect(deepCalc).toContain('data-testid="wb2-back-to-wiki"');
    expect(deepCalc).toContain('href="/wiki/gqa#核心公式"');

    const deepPd = await renderWorkbench("http://localhost/tools?topology=pd&pCount=1&dCount=2");
    expect(deepPd).toContain('data-testid="tools-workbench"');
    expect(deepPd).toContain('data-workbench="v25"');
    expect(deepPd).toContain('data-stage="deploy"');
    expect(deepPd).toContain('data-topology="pd"');
    expect(deepPd).toContain('data-testid="wb2-deployment"');

    // Legacy ?tab= / ?view= query params and encoded ?cmd= stay on unified workbench without XSS or error states
    const xssCmd = encodeDoctorCommandParam(
      'vllm serve Qwen/Qwen3-8B -tp 2 --served-model-name "<script>alert(1)</script>"',
    );
    const legacyDoctor = await renderWorkbench(
      `http://localhost/tools?tab=doctor&cmd=${xssCmd}&fromPage=core-cli-params`,
    );
    expect(legacyDoctor).toContain('data-testid="tools-workbench"');
    expect(legacyDoctor).toContain('data-workbench="v25"');
    expect(legacyDoctor).toContain('data-testid="wb2-back-to-wiki"');
    expect(legacyDoctor).toContain('href="/wiki/core-cli-params"');
    expect(legacyDoctor).not.toContain("<script>alert(1)</script>");

    // Invalid/injected fromPage is rejected cleanly
    const unsafeBack = await renderWorkbench("http://localhost/tools?fromPage=https://evil.com");
    expect(unsafeBack).toContain('data-testid="wb2-deployment"');
    expect(unsafeBack).not.toContain('data-testid="wb2-back-to-wiki"');
  });

  it("renders all 6 WikiFormulaRulerBlock modes cleanly with tab-free workbench handoff URLs", () => {
    const cases: readonly { mode: FormulaRulerMode; model: string; expectedFromPage: string }[] = [
      { mode: "kv-token-bytes", model: "qwen3-8b", expectedFromPage: "kv-cache" },
      { mode: "gqa-ratio", model: "qwen3-8b", expectedFromPage: "gqa" },
      { mode: "mla-compression", model: "qwen3-8b", expectedFromPage: "mla" },
      { mode: "tp-shard-comm", model: "qwen3-8b", expectedFromPage: "tensor-parallel" },
      { mode: "moe-ep-dispatch", model: "qwen3-30b-a3b", expectedFromPage: "expert-parallel" },
      { mode: "cold-start-budget", model: "qwen3-8b", expectedFromPage: "kv-cache-memory-profiling" },
    ];

    for (const item of cases) {
      const html = renderToStaticMarkup(
        createElement(WikiFormulaRulerBlock, {
          spec: {
            tool: "formula-ruler",
            mode: item.mode,
            model: item.model,
            title: `标尺-${item.mode}`,
          },
        }),
      );
      expect(html, item.mode).toContain('data-testid="formula-ruler-view"');
      expect(html, item.mode).toContain(`data-testid="lens-${item.mode}"`);
      expect(html, item.mode).toContain('data-testid="formula-ruler-open-calculator"');
      expect(html, item.mode).toContain(`fromPage=${item.expectedFromPage}`);
      expect(html, item.mode).not.toContain("tab=calculator");
    }
  });

  it("renders PagedMicroPoolView via SSR with interactive step tabs and lookup bar", () => {
    const html = renderToStaticMarkup(createElement(PagedMicroPoolView));
    expect(html).toContain("0 号物理块");
    expect(html).toContain("1 号物理块");
    expect(html).toContain("1. A、C 退场后的 16 格");
    expect(html).toContain("2. 接纳 5 词请求 E（跨块查表）");
    expect(html).toContain("自由实验");
  });

  it("preserves calculator query parsing (with and without tab=calculator) and customModel share safety", () => {
    const cleanParams = new URLSearchParams("preset=qwen3-30b-a3b&card=a2-64g&tp=4&ep=1&maxLen=16384");
    const legacyParams = new URLSearchParams(
      "tab=calculator&preset=qwen3-30b-a3b&card=a2-64g&tp=4&ep=1&maxLen=16384",
    );
    expect(parseCalculatorQueryParams(cleanParams)).toEqual(parseCalculatorQueryParams(legacyParams));
    expect(parseCalculatorQueryParams(cleanParams)).toMatchObject({
      presetId: "qwen3-30b-a3b",
      cardId: "a2-64g",
      tpSize: 4,
      enableEp: true,
      maxModelLen: 16384,
    });

    const mlaJson = JSON.stringify({
      model_type: "deepseek_v3",
      architectures: ["DeepseekV3ForCausalLM"],
      hidden_size: 7168,
      num_hidden_layers: 61,
      num_attention_heads: 128,
      kv_lora_rank: 512,
      qk_nope_head_dim: 128,
      qk_rope_head_dim: 64,
      v_head_dim: 128,
      intermediate_size: 18432,
      vocab_size: 129280,
    });
    const shared = serializeCustomModelForShare(mlaJson);
    expect(shared.ok).toBe(true);
    if (shared.ok) {
      expect(parseCustomModelParam(new URLSearchParams({ customModel: shared.compact }))).toContain(
        '"kv_lora_rank": 512',
      );
    }
    expect(
      parseCustomModelParam(
        new URLSearchParams({ customModel: '{"model_type":"qwen3","hidden_size":1e400}' }),
      ),
    ).toBeNull();
  });

  it("blocks live simulation on mismatched P/D connectors and unmodeled MooncakeConnectorV2 across canonical URL reload", async () => {
    const pMooncakeV1 = encodeDoctorCommandParam(
      'vllm serve Qwen/Qwen3-32B --tp 8 --kv-transfer-config \'{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_producer"}\'',
    );
    const dNixl = encodeDoctorCommandParam(
      'vllm serve Qwen/Qwen3-32B --tp 8 --kv-transfer-config \'{"kv_connector":"NixlConnector","kv_role":"kv_consumer"}\'',
    );
    const dUnmodeled = encodeDoctorCommandParam(
      'vllm serve Qwen/Qwen3-32B --tp 8 --kv-transfer-config \'{"kv_connector":"MooncakeConnectorV2","kv_role":"kv_consumer"}\'',
    );

    const mismatchHtml = await renderWorkbench(`http://localhost/tools?pcmd=${pMooncakeV1}&dcmd=${dNixl}`);
    expect(mismatchHtml).toMatch(
      /disabled=""[^>]*data-testid="wb25-tab-live"|data-testid="wb25-tab-live"[^>]*disabled/,
    );
    expect(mismatchHtml).toContain("无法进入逐层算子现场：不支持的 P/D KV 连接器");

    const unmodeledDecodeHtml = await renderWorkbench(
      `http://localhost/tools?pcmd=${pMooncakeV1}&dcmd=${dUnmodeled}`,
    );
    expect(unmodeledDecodeHtml).toMatch(
      /disabled=""[^>]*data-testid="wb25-tab-live"|data-testid="wb25-tab-live"[^>]*disabled/,
    );
    expect(unmodeledDecodeHtml).toContain("MooncakeConnectorV2");

    const standaloneUnmodeledHtml = await renderWorkbench(`http://localhost/tools?cmd=${dUnmodeled}`);
    expect(standaloneUnmodeledHtml).toContain("MooncakeConnectorV2");
    expect(standaloneUnmodeledHtml).toContain("无法进入逐层算子现场：不支持的 P/D KV 连接器");
  });
});
