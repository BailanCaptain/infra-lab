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
    // Contains inline SVGs for all 4 built-in plates (HBM, PERF, ROOFLINE, PARETO) x (day + night)
    const svgBlocks = html.match(/<svg[\s\S]*?<\/svg>/g) ?? [];
    expect(svgBlocks.length).toBeGreaterThanOrEqual(8);
    expect(html).toContain('data-chart-id="hbm-composition"');
    expect(html).toContain('data-chart-id="performance-curves"');
    expect(html).toContain('data-chart-id="roofline-scatter"');
    expect(html).toContain('data-chart-id="pareto-frontier"');
    expect(html).toContain("PLATE 03 · ROOFLINE");
    expect(html).toContain("PLATE 04 · PARETO");
    expect(html).toContain("共 4 幅");
    for (const svg of svgBlocks) {
      expect(svg).not.toMatch(/var\(--/i);
      expect(svg).not.toMatch(/\bNaN\b/);
      expect(svg).not.toMatch(/\bInfinity\b/);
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
    expect(html).toContain("A → B DISPLACEMENT VECTOR");
  });

  it("automatically embeds plugin charts registered via registerChartExporter", () => {
    registerChartExporter({
      id: "custom-p05",
      label: "自定义扩展板",
      description: "插件扩展验证",
      plateTag: "PLATE 05 · CUSTOM",
      serializeSvg: (ctx) =>
        renderMonographPlateSvg(ctx, {
          plateTag: "PLATE 05 · CUSTOM",
          title: "扩展注册验证板",
          subtitle: "Plugin Hook Verification",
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
    expect(html).toContain('data-chart-id="custom-p05"');
    expect(html).toContain("PLATE 05 · CUSTOM");
    expect(html).toContain("共 5 幅");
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

  it("strips non-allowlisted secrets/paths from embedded configJson, surfaces Decode-only A/B diffs & heterogeneous PD metadata", () => {
    const baseA = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-30b-a3b" },
      overrides: {
        ...DEPLOYMENT_DEFAULTS,
        version: "v0.34.0",
        topology: "pd",
        prefillInstances: 2,
        decodeInstances: 1,
        cardId: "950pr-128g",
        weightPrecision: "bf16",
        gpuMemoryUtilization: 0.9,
        tpSize: 4,
        dpSize: 1,
        enableEp: true,
        decodeCardId: "950dt-128g",
        decodeWeightPrecision: "mxfp4",
        decodeGpuMemoryUtilization: 0.8,
        decodeTpSize: 4,
        decodeDpSize: 2,
        decodeEnableEp: true,
        maxModelLen: 16384,
      },
    });
    const baseB = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-30b-a3b" },
      overrides: {
        ...baseA.effectiveConfig,
        decodeEnableEp: false,
      },
    });

    const html = buildOfflineEngineeringReportHtml({
      report: baseB,
      baselineReport: baseA,
      modelInput: {
        presetId: "qwen3-30b-a3b",
        configJson: JSON.stringify({
          model_type: "qwen3_moe",
          hidden_size: 2048,
          num_hidden_layers: 48,
          api_key: "sk-live-secret-token-12345",
          _name_or_path: "/internal/private/weights/qwen",
          local_ip: "10.24.88.9",
        }),
      },
      load: {
        ...defaultRuntimeLoad("pd"),
        kind: "open",
        qps: 4,
      },
    });

    // Strict allowlist scrubbing: zero secret/path/IP leaks anywhere in offline HTML
    expect(html).not.toContain("sk-live-secret-token-12345");
    expect(html).not.toContain("/internal/private/weights/qwen");
    expect(html).not.toContain("10.24.88.9");
    // Decode-only EP toggle must show up as a CHANGED diff row
    expect(html).toContain("CHANGED");
    expect(html).toContain("Decode");
    // Heterogeneous PD must preserve Decode 144 GiB / 0.80 metadata alongside Prefill
    expect(html).toContain("144");
    expect(html).toContain("0.80");
    // Open-loop analytical fallback must not claim closed-loop C=16 is throughput at 4 QPS
    expect(html).toContain("THROUGHPUT (CLOSED REF)");
    expect(html).toContain("开环 4 QPS 示意");
  });
});
