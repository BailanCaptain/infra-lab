import { afterEach, describe, expect, it } from "vitest";
import { DEPLOYMENT_DEFAULTS, defaultRuntimeLoad } from "@/sim/pareto/a3/workbenchSnapshots";
import { evaluateWorkbenchDeployment } from "@/sim/pareto/a3/workbenchTrace";
import {
  registerChartExporter,
  renderMonographPlateSvg,
  resetChartExportersToDefaults,
} from "./chartRegistry";
import { LAYOUT_METRICS } from "./monographTheme";
import { buildOfflineEngineeringReportHtml } from "./offlineHtmlReport";

function makePdReport(decodeInstances = 1, maxNumBatchedTokens = 4096) {
  return evaluateWorkbenchDeployment({
    model: { presetId: "qwen3-30b-a3b" },
    overrides: {
      ...DEPLOYMENT_DEFAULTS,
      version: "v0.34.0",
      topology: "pd",
      prefillInstances: 3,
      decodeInstances,
      tpSize: 4,
      dpSize: 1,
      enableEp: true,
      decodeTpSize: 4,
      decodeDpSize: 2,
      decodeEnableEp: true,
      maxModelLen: 16384,
      maxNumBatchedTokens,
    },
  });
}

describe("Self-Contained Single-File Offline HTML Engineering Review Report", () => {
  afterEach(() => {
    resetChartExportersToDefaults();
  });

  it("generates 100% offline HTML with zero external http(s) dependencies, @media print, and inline SVGs", () => {
    const report = makePdReport(1, 4096);
    const load = defaultRuntimeLoad("pd");
    const html = buildOfflineEngineeringReportHtml({
      report,
      modelInput: { presetId: "qwen3-30b-a3b" },
      load,
      theme: "porcelain",
      timestampIso: "2026-12-29T07:00:00Z",
    });

    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('data-theme="porcelain"');
    // Strictly ZERO external HTTP(S) scripts, stylesheets, imports, or images
    expect(html).not.toMatch(/<(?:script|link|img)\b[^>]*\b(?:src|href)\s*=\s*["']https?:\/\//i);
    expect(html).not.toMatch(/@import\s+url\(/i);
    expect(html).not.toMatch(/fonts\.googleapis\.com/i);
    // Inline @media print pagination rules
    expect(html).toContain("@media print");
    // Contains inline SVGs for built-in charts with zero unresolved CSS variables inside SVG blocks
    const svgBlocks = html.match(/<svg[\s\S]*?<\/svg>/g) ?? [];
    expect(svgBlocks.length).toBeGreaterThanOrEqual(4); // 2 charts x (day + night)
    for (const svg of svgBlocks) {
      expect(svg).not.toMatch(/var\(--/i);
      expect(svg).not.toMatch(/\bNaN\b/);
    }
    // Core engineering sections present
    expect(html).toContain("HARDWARE FLEET");
    expect(html).toContain("PD 非对称双池配置账本（3P + 1D）");
    expect(html).toContain("HBM 显存与性能负载明细");
    expect(html).toContain("Doctor 诊断结论与可逆实验快照");
    expect(html).toContain("ANALYTICAL · 物理分析");
    expect(html).toContain("infra-lab/workbench-v2@1");
    expect(html).toContain("2026-12-29T07:00:00Z");
  });

  it("renders A vs B configuration diff table with CHANGED markers when baselineReport is provided", () => {
    const reportA = makePdReport(1, 4096);
    const reportB = makePdReport(2, 8192);
    const html = buildOfflineEngineeringReportHtml({
      report: reportB,
      baselineReport: reportA,
      modelInput: { presetId: "qwen3-30b-a3b" },
      load: defaultRuntimeLoad("pd"),
      theme: "basalt",
    });

    expect(html).toContain('data-theme="basalt"');
    expect(html).toContain("方案 A vs B 配置对照表");
    expect(html).toContain("3P + 1D");
    expect(html).toContain("3P + 2D");
    expect(html).toContain("4096");
    expect(html).toContain("8192");
    expect(html).toContain("CHANGED");
  });

  it("automatically embeds plugin charts registered via registerChartExporter", () => {
    registerChartExporter({
      id: "pareto-p12",
      label: "SLO 离散 Pareto 前沿",
      description: "交互速度 vs 吞吐前沿",
      plateTag: "PLATE 04 · PARETO",
      serializeSvg: (ctx) =>
        renderMonographPlateSvg(ctx, {
          plateTag: "PLATE 04 · PARETO",
          title: "SLO 约束离散 Pareto 前沿",
          subtitle: "X = 1000 / TPOT_P95 vs 集群输出吞吐",
          bodyWidth: LAYOUT_METRICS[ctx.layout].innerWidth,
          bodyHeight: 160,
          bodyMarkup: `<line x1="0" y1="80" x2="500" y2="80" stroke="${ctx.palette.accent}" />`,
        }),
    });
    const html = buildOfflineEngineeringReportHtml({
      report: makePdReport(),
      modelInput: { presetId: "qwen3-30b-a3b" },
      load: defaultRuntimeLoad("pd"),
    });
    expect(html).toContain('data-chart-id="pareto-p12"');
    expect(html).toContain("PLATE 04 · PARETO");
    expect(html).toContain("共 3 幅");
  });

  it("escapes untrusted custom model display names to prevent HTML/XSS injection", () => {
    const base = makePdReport();
    const xssName = '<script>alert("xss")</script> & "custom"';
    const report = {
      ...base,
      model: {
        ...base.model,
        displayName: xssName,
      },
    };
    const html = buildOfflineEngineeringReportHtml({
      report,
      modelInput: { presetId: "qwen3-30b-a3b", displayName: xssName },
      load: defaultRuntimeLoad("pd"),
    });
    expect(html).not.toContain('<script>alert("xss")</script>');
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
  });
});
