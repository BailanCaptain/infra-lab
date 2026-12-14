import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { resolveToolDeepLink } from "../../content/wiki/toolDeeplinks";
import { parseWikiToolFence } from "../../content/wiki/toolFence";
import {
  ASCEND_KNOB_CATALOG,
  applyKnobFixAction,
  evaluateKnobRecipe,
  KNOB_RECIPE_PRESETS,
  type KnobSelectionMap,
} from "../../sim/knobs";
import { AppShell } from "../AppShell";
import { preloadToolsRouteModules, ToolsPage } from "../pages/ToolsPage";
import { DiagramPageContext } from "../wiki/page-context";
import { WikiToolBlock } from "../wiki/WikiToolBlock";
import { AscendKnobRadarView } from "./AscendKnobRadarView";
import { KnobPreview } from "./KnobEditor";
import {
  appendKnobRadarStateParams,
  buildFixActionPreviewLines,
  matchesKnobFilter,
  resolveInitialRadarState,
} from "./knobLink";

function preview(params: URLSearchParams) {
  const { context, selections } = resolveInitialRadarState(undefined, params);
  const result = evaluateKnobRecipe(context, selections);
  return renderToStaticMarkup(
    <KnobPreview
      command={result.shellCommand}
      config={result.additionalConfigObj}
      blocked={!!result.blockers.length}
      changes={[]}
      original={selections}
      selections={selections}
    />,
  );
}
describe("Direction 3A · AscendKnobRadarView & dual-habitat integration", () => {
  it("parses knob-radar wiki-tool fence in minimal and full modes", () => {
    const minParsed = parseWikiToolFence("tool: knob-radar\nmode: minimal");
    expect(minParsed.ok).toBe(true);
    if (minParsed.ok) {
      expect(minParsed.spec.tool).toBe("knob-radar");
      expect(minParsed.spec.mode).toBe("minimal");
    }

    const fullParsed = parseWikiToolFence(
      "tool: knob-radar\nmode: full\npreset: preset-a3-large-ep-moe\ntitle: 完整旋钮雷达",
    );
    expect(fullParsed.ok).toBe(true);

    expect(parseWikiToolFence("tool: knob-radar\nmode: quick-screen").ok).toBe(false);
  });

  it("renders embedded WikiToolBlock in minimal (top-8 scannable) and full modes outside RouterProvider", () => {
    const minimalHtml = renderToStaticMarkup(
      createElement(
        DiagramPageContext.Provider,
        { value: "ascend-env-and-serve" },
        createElement(WikiToolBlock, {
          source: [
            "tool: knob-radar",
            "mode: minimal",
            "preset: preset-910b3-w8a8-low-latency",
            "title: 昇腾环境变量与调优旋钮速查雷达",
            "summary: 检索源码实读开关并生成干净启动命令",
          ].join("\n"),
        }),
      ),
    );

    expect(minimalHtml).toContain('data-testid="wiki-tool-knob-radar"');
    expect(minimalHtml).toContain('data-testid="ascend-knob-radar-view"');
    expect(minimalHtml).toContain('data-mode="minimal"');
    expect(minimalHtml).toContain("昇腾环境变量与调优旋钮速查雷达");
    expect(minimalHtml).toContain("精简模式");
    expect(minimalHtml).toContain("检索源码实读开关并生成干净启动命令");
    expect(minimalHtml).toContain("在推理工作台检查参数");
    expect(minimalHtml).toContain(
      'href="#/tools?tab=knobs&amp;fromPage=ascend-env-and-serve&amp;preset=preset-910b3-w8a8-low-latency"',
    );
    expect(minimalHtml).toContain('data-testid="knob-minimal-expand-toggle"');
    expect(minimalHtml).toContain(`展开全部 ${ASCEND_KNOB_CATALOG.length} 项开关`);

    const renderedMinimalCards = minimalHtml.match(/data-testid="knob-card-/g) ?? [];
    expect(renderedMinimalCards).toHaveLength(8);

    const fullEmbeddedHtml = renderToStaticMarkup(
      createElement(AscendKnobRadarView, {
        mode: "full",
        initialPresetId: "preset-a3-large-ep-moe",
      }),
    );
    expect(fullEmbeddedHtml).toContain('data-mode="full"');
    expect(fullEmbeddedHtml).not.toContain('data-testid="knob-minimal-expand-toggle"');
    const renderedFullCards = fullEmbeddedHtml.match(/data-testid="knob-card-/g) ?? [];
    expect(renderedFullCards).toHaveLength(ASCEND_KNOB_CATALOG.length);
  });

  it("renders ToolsPage tab=knobs SSR, restores presets/filters/fromPage, and displays conflicts & 1-click fixes", async () => {
    await preloadToolsRouteModules("standalone");
    const handler = createStaticHandler([
      {
        path: "/",
        Component: AppShell,
        children: [{ path: "tools", Component: ToolsPage }],
      },
    ]);
    const renderUrl = async (url: string) => {
      const ctx = await handler.query(new Request(url));
      if (ctx instanceof Response) throw new Error(`unexpected redirect on ${url}`);
      const router = createStaticRouter(handler.dataRoutes, ctx);
      return renderToStaticMarkup(createElement(StaticRouterProvider, { router, context: ctx }));
    };

    const defaultKnobsHtml = await renderUrl("http://localhost/tools?tab=knobs");
    expect(defaultKnobsHtml).toContain('data-standalone-shell="true"');
    expect(defaultKnobsHtml).toContain('data-task="调优"');
    expect(defaultKnobsHtml).toContain('data-active-tab="check"');
    expect(defaultKnobsHtml).toContain("参数与验证");
    const minefieldHtml = await renderUrl(
      "http://localhost/tools?tab=knobs&preset=preset-legacy-docs-minefield&fromPage=ascend-config-system",
    );
    expect(minefieldHtml).toContain("返回章节");
    expect(minefieldHtml).toContain('href="/wiki/ascend-config-system"');
    const embedded = renderToStaticMarkup(
      <AscendKnobRadarView initialPresetId="preset-legacy-docs-minefield" />,
    );
    expect(embedded).toContain("启动阻断");
    expect(embedded).toContain("静默改写");
    expect(embedded).toContain("性能风险");
    expect(embedded).toContain('data-testid="knob-shell-preview"');
    expect(embedded).toContain('data-testid="knob-json-preview"');
    expect(embedded).toContain("vllm serve");
    expect(embedded).not.toMatch(/[🔴🟠🟡🟢]/u);
  });
  it("filters catalog by tuning goal, entry kind, and keyword, and converges 1-click fixActions cleanly", () => {
    const hcclCommEnv = ASCEND_KNOB_CATALOG.filter((spec) =>
      matchesKnobFilter(spec, "comm", "env", "HCCL_BUFFSIZE"),
    );
    expect(hcclCommEnv.some((k) => k.id === "env_hccl_buffsize")).toBe(true);
    expect(hcclCommEnv.every((k) => k.entryKind === "env" && k.goals.includes("comm"))).toBe(true);

    const nzMatches = ASCEND_KNOB_CATALOG.filter((spec) =>
      matchesKnobFilter(spec, "all", "additional_config", "weight_nz_mode"),
    );
    expect(nzMatches.some((k) => k.id === "cfg_weight_nz_mode")).toBe(true);

    const parsedInit = resolveInitialRadarState(
      undefined,
      new URLSearchParams("preset=preset-sleep-mode-fast-wakeup&goal=memory&kind=env&q=PYTORCH_NPU"),
    );
    expect(parsedInit.presetId).toBe("preset-sleep-mode-fast-wakeup");
    expect(parsedInit.context.sleepMode).toBe(true);
    expect(parsedInit.goalFilter).toBe("memory");
    expect(parsedInit.kindFilter).toBe("env");
    expect(parsedInit.searchQuery).toBe("PYTORCH_NPU");

    // Verify every catalog knob resolves a registered formal Wiki deep-link href with zero exceptions
    for (const knob of ASCEND_KNOB_CATALOG) {
      const link = resolveToolDeepLink(knob.wikiPageId, { anchor: knob.wikiAnchor });
      expect(link.href.startsWith("#/wiki/")).toBe(true);
    }

    // Verify 1-click fixAction state convergence on minefield preset
    const minefield = KNOB_RECIPE_PRESETS.find((p) => p.id === "preset-legacy-docs-minefield")!;
    let ctx = minefield.context;
    let sel: KnobSelectionMap = minefield.selections;
    for (let i = 0; i < 100; i += 1) {
      const evalRes = evaluateKnobRecipe(ctx, sel);
      const fixable = evalRes.findings.find((f) => f.severity !== "synergy" && f.fixAction !== undefined);
      if (!fixable?.fixAction) break;
      const next = applyKnobFixAction(ctx, sel, fixable.fixAction);
      ctx = next.context;
      sel = next.selections;
    }
    const cleanEval = evaluateKnobRecipe(ctx, sel);
    expect(cleanEval.blockers).toHaveLength(0);
    expect(cleanEval.silentResets).toHaveLength(0);
    expect(cleanEval.perfTraps).toHaveLength(0);
  });

  it("round-trips cleared selections (sel=none), full 12-field context, and custom selections in URL & embedded workbench link", () => {
    const emptyParams = new URLSearchParams("tab=knobs&fromPage=ascend-config-system");
    const customCtx = {
      version: "main" as const,
      soc: "A5" as const,
      modelKind: "engram_moe" as const,
      graphMode: "FULL_AND_PIECEWISE" as const,
      tpSize: 8 as const,
      dpSize: 4 as const,
      ppSize: 2 as const,
      epEnabled: true,
      sleepMode: false,
      rforkEnabled: true,
      loraEnabled: true,
      pdRole: "decode" as const,
    };
    appendKnobRadarStateParams(emptyParams, {
      context: customCtx,
      selections: {},
      matchedPresetId: undefined,
      goalFilter: "comm",
      kindFilter: "cli_core",
      searchQuery: "kv-cache",
    });
    expect(emptyParams.get("sel")).toBe("none");
    expect(emptyParams.get("pp")).toBe("2");
    expect(emptyParams.get("lora")).toBe("1");

    const restoredCleared = resolveInitialRadarState(undefined, emptyParams);
    expect(restoredCleared.selections).toEqual({});
    expect(restoredCleared.context).toEqual(customCtx);
    expect(restoredCleared.goalFilter).toBe("comm");
    expect(restoredCleared.kindFilter).toBe("cli_core");
    expect(restoredCleared.searchQuery).toBe("kv-cache");

    const customSelParams = new URLSearchParams("tab=knobs");
    appendKnobRadarStateParams(customSelParams, {
      context: customCtx,
      selections: { cli_kv_cache_dtype: "fp8", env_enable_batch_memcpy: "1" },
      matchedPresetId: undefined,
      goalFilter: "all",
      kindFilter: "all",
      searchQuery: "",
    });
    const restoredWithSel = resolveInitialRadarState(undefined, customSelParams);
    expect(restoredWithSel.selections).toEqual({
      cli_kv_cache_dtype: "fp8",
      env_enable_batch_memcpy: "1",
    });
    expect(restoredWithSel.context.ppSize).toBe(2);

    // Reject broken JSON string on valueType === "json" knob, allow valid array JSON on layer_sharding,
    // and preserve out-of-range enum values on URL sel param so evaluateKnobRecipe raises blocker findings
    const mixedUrlSelParams = new URLSearchParams(
      `tab=knobs&ver=main&sel=${encodeURIComponent(
        JSON.stringify({
          cfg_shared_engram: "broken JSON",
          cfg_retired_layer_sharding: '["o_proj"]',
          cfg_enable_fused_mc2: 99,
          cfg_weight_nz_mode: 9,
          env_vllm_logging_level: "ERROR",
          env_expert_map_record: "True",
          env_enable_batch_memcpy: "1",
        }),
      )}`,
    );
    const restoredMixed = resolveInitialRadarState(undefined, mixedUrlSelParams);
    expect(restoredMixed.selections.cfg_shared_engram).toBe("broken JSON");
    expect(restoredMixed.selections.cfg_retired_layer_sharding).toBe('["o_proj"]');
    expect(restoredMixed.selections.cfg_enable_fused_mc2).toBe(99);
    expect(restoredMixed.selections.cfg_weight_nz_mode).toBe(9);
    expect(restoredMixed.selections.env_vllm_logging_level).toBe("ERROR");
    expect(restoredMixed.selections.env_expert_map_record).toBe("True");
    expect(restoredMixed.selections.env_enable_batch_memcpy).toBe("1");
    const mixedMainEval = evaluateKnobRecipe(
      { ...restoredMixed.context, version: "main" },
      restoredMixed.selections,
    );
    expect(mixedMainEval.blockers.some((b) => b.id === "rule-invalid-json-knob-cfg_shared_engram")).toBe(
      true,
    );
    const mixedEval = evaluateKnobRecipe(
      { ...restoredMixed.context, version: "v0.30.0" },
      restoredMixed.selections,
    );
    expect(mixedEval.findings.some((f) => f.id === "rule-mrv1-expert-map-record-case-trap")).toBe(true);
    expect(mixedEval.blockers.some((b) => b.id === "rule-invalid-enum-knob-cfg_enable_fused_mc2")).toBe(true);
    expect(mixedEval.blockers.some((b) => b.id === "rule-invalid-enum-knob-cfg_weight_nz_mode")).toBe(true);

    // Lossless URL sel round-trip for 257-char string & non-string JSON field: never drops to 0 blockers
    for (const selCase of [
      { cfg_sparse_kv_offload_enabled: true, cli_kv_cache_dtype: "x".repeat(257) },
      { cfg_shared_engram: 2, cfg_enable_cpu_binding: true },
    ] as const) {
      const qCase = new URLSearchParams();
      appendKnobRadarStateParams(qCase, {
        context: {
          version: "main",
          soc: "A3",
          modelKind: "mla_moe",
          graphMode: "FULL_DECODE_ONLY",
          tpSize: 8,
          dpSize: 1,
          ppSize: 1,
          epEnabled: false,
          sleepMode: false,
          rforkEnabled: false,
          loraEnabled: false,
          pdRole: "decode",
        },
        selections: selCase,
        goalFilter: "all",
        kindFilter: "all",
        searchQuery: "",
      });
      const initCase = resolveInitialRadarState(undefined, qCase);
      expect(initCase.selections).toEqual(selCase);
      const ssrCase = preview(qCase);
      expect(ssrCase).toMatch(/data-testid="knob-copy-cmd"[^>]*disabled/);
      expect(ssrCase).toMatch(/data-testid="knob-copy-json"[^>]*disabled/);
    }

    // Non-primitive [0,1], oversized 513/262144-char strings, and truncated sel JSON never leak sentinels or enable copy
    for (const rawSel of [
      JSON.stringify({ env_ascend_rt_visible_devices: [0, 1], cfg_enable_cpu_binding: true }),
      JSON.stringify({ env_ascend_rt_visible_devices: "x".repeat(513), cfg_enable_cpu_binding: true }),
      JSON.stringify({ cfg_sparse_kv_offload_enabled: true, cli_kv_cache_dtype: "x".repeat(262144) }),
      "{}".padEnd(262145, " "),
      JSON.stringify({ note: "汉".repeat(90000) }),
      '{"cfg_enable_cpu_binding":tru',
    ]) {
      const qCorrupt = new URLSearchParams({ tab: "knobs", ver: "main", sel: rawSel });
      const initCorrupt = resolveInitialRadarState(undefined, qCorrupt);
      const evCorrupt = evaluateKnobRecipe(initCorrupt.context, initCorrupt.selections);
      expect(evCorrupt.blockers.length).toBeGreaterThan(0);
      expect(evCorrupt.shellCommand).not.toContain("__URL_SEL_CORRUPT__");
      const ssrCorrupt = preview(qCorrupt);
      expect(ssrCorrupt).toMatch(/data-testid="knob-copy-cmd"[^>]*disabled/);
    }

    const blockedHtml = renderToStaticMarkup(
      createElement(AscendKnobRadarView, {
        mode: "full",
        initialPresetId: "preset-legacy-docs-minefield",
      }),
    );
    expect(blockedHtml).toMatch(/data-testid="knob-copy-cmd"[^>]*disabled/);
    expect(blockedHtml).toMatch(/data-testid="knob-copy-json"[^>]*disabled/);

    // Version-scoped recommended value pills (P3-1): main hides VLLM_USE_V2_MODEL_RUNNER=0 pill
    const mainFullHtml = renderToStaticMarkup(
      createElement(AscendKnobRadarView, {
        mode: "full",
        initialPresetId: "preset-deepseek-engram-multistream",
      }),
    );
    expect(mainFullHtml).toContain('data-testid="knob-val-env_vllm_use_v2_model_runner-1"');
    expect(mainFullHtml).not.toContain('data-testid="knob-val-env_vllm_use_v2_model_runner-0"');
    const v030FullHtml = renderToStaticMarkup(
      createElement(AscendKnobRadarView, {
        mode: "full",
        initialPresetId: "preset-a3-large-ep-moe",
      }),
    );
    expect(v030FullHtml).toContain('data-testid="knob-val-env_vllm_use_v2_model_runner-0"');

    // Embedded workbench link carries non-default preset when active
    const embeddedA3 = renderToStaticMarkup(
      createElement(
        DiagramPageContext.Provider,
        { value: "ascend-config-system" },
        createElement(AscendKnobRadarView, {
          mode: "minimal",
          initialPresetId: "preset-a3-large-ep-moe",
        }),
      ),
    );
    expect(embeddedA3).toContain("preset=preset-a3-large-ep-moe");
    expect(embeddedA3).toContain("fromPage=ascend-config-system");
  });
  it("refuses unsafe version-specific exports in shared tuning links", () => {
    // Shared URL with A3 + Sparse KV + fp8_e4m3 preserves fp8_e4m3 and disables copy buttons
    const fp8UrlParams = new URLSearchParams();
    appendKnobRadarStateParams(fp8UrlParams, {
      context: {
        version: "v0.30.0",
        soc: "A3",
        modelKind: "mla_moe",
        graphMode: "FULL_DECODE_ONLY",
        tpSize: 8,
        dpSize: 1,
        ppSize: 1,
        epEnabled: false,
        sleepMode: false,
        rforkEnabled: false,
        loraEnabled: false,
        pdRole: "decode",
      },
      selections: {
        cfg_sparse_kv_offload_enabled: true,
        cli_kv_cache_dtype: "fp8_e4m3",
      },
      goalFilter: "all",
      kindFilter: "all",
      searchQuery: "",
    });
    const resolvedFp8 = resolveInitialRadarState(undefined, fp8UrlParams);
    expect(resolvedFp8.selections.cli_kv_cache_dtype).toBe("fp8_e4m3");
    expect(preview(fp8UrlParams)).toMatch(/data-testid="knob-copy-cmd"[^>]*disabled/);
    expect(preview(fp8UrlParams)).toMatch(/data-testid="knob-copy-json"[^>]*disabled/);
  });
  it("previews patches before changing context or parameter values", () => {
    // Inline patch preview helper generates concise before/after diffs
    const minefield = KNOB_RECIPE_PRESETS.find((p) => p.id === "preset-legacy-docs-minefield")!;
    const previewLines = buildFixActionPreviewLines(
      {
        label: "切换图模式并修正 NZ",
        nextContextPatch: { graphMode: "FULL_DECODE_ONLY", sleepMode: false },
        nextSelections: {
          env_retired_enable_nz: null,
          cfg_weight_nz_mode: 0,
          cfg_enable_cpu_binding: true,
        },
      },
      minefield.context,
      minefield.selections,
    );
    expect(previewLines.some((l) => l.text.includes("PIECEWISE → FULL_DECODE_ONLY"))).toBe(true);
    expect(previewLines.some((l) => l.text.includes("Sleep: 开 → 关"))).toBe(true);
    expect(previewLines.some((l) => l.text.includes("- VLLM_ASCEND_ENABLE_NZ = 0"))).toBe(true);
    expect(previewLines.some((l) => l.text.includes("weight_nz_mode: 1 → 0"))).toBe(true);
    expect(previewLines.some((l) => l.text.includes("+ enable_cpu_binding = true"))).toBe(true);
  });
});
