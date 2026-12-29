import { afterEach, describe, expect, it } from "vitest";
import { DEPLOYMENT_DEFAULTS, defaultRuntimeLoad } from "@/sim/pareto/a3/workbenchSnapshots";
import { evaluateWorkbenchDeployment } from "@/sim/pareto/a3/workbenchTrace";
import {
  buildChartExportContext,
  listChartExporters,
  registerChartExporter,
  renderMonographPlateSvg,
  resetChartExportersToDefaults,
  serializeRegisteredChart,
} from "./chartRegistry";
import type { ExportSweepDataset } from "./exportSweepData";
import { LAYOUT_METRICS, MONOGRAPH_PALETTES } from "./monographTheme";

function makePdReport(version: "v0.34.0" | "main" = "v0.34.0") {
  return evaluateWorkbenchDeployment({
    model: { presetId: "qwen3-30b-a3b" },
    overrides: {
      ...DEPLOYMENT_DEFAULTS,
      version,
      topology: "pd",
      prefillInstances: 3,
      decodeInstances: 1,
      tpSize: 4,
      dpSize: 1,
      enableEp: true,
      decodeTpSize: 4,
      decodeDpSize: 2,
      decodeEnableEp: true,
      maxModelLen: 16384,
    },
  });
}

function makeMixedReport(maxModelLen = 8192) {
  return evaluateWorkbenchDeployment({
    model: { presetId: "qwen3-8b" },
    overrides: {
      topology: "mixed",
      version: "v0.34.0",
      cardId: "a3-die64g",
      weightPrecision: "bf16",
      kvCacheDtype: "auto",
      tpSize: 2,
      dpSize: 1,
      ppSize: 1,
      pcpSize: 1,
      dcpSize: 1,
      enableEp: false,
      gpuMemoryUtilization: 0.9,
      maxModelLen,
      maxNumBatchedTokens: 4096,
      maxNumSeqs: 32,
      cudagraphMode: "FULL_DECODE_ONLY",
      weightNzMode: 0,
      instanceCount: 1,
    },
  });
}

function assertValidStandaloneSvg(svg: string, expectedWidth: number) {
  expect(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svg).toContain(`width="${expectedWidth}"`);
  expect(svg).toContain("</svg>");
  // Zero unresolved CSS custom properties anywhere in standalone SVG
  expect(svg).not.toMatch(/var\(--/i);
  // Zero NaN or Infinity in coordinates / attributes / text
  expect(svg).not.toMatch(/\bNaN\b/);
  expect(svg).not.toMatch(/\bInfinity\b/);
  // Must have balanced root svg tags
  expect((svg.match(/<svg\b/g) ?? []).length).toBe(1);
  expect((svg.match(/<\/svg>/g) ?? []).length).toBe(1);
}

describe("Monograph Publication-Grade Vector Chart Export", () => {
  afterEach(() => {
    resetChartExportersToDefaults();
  });

  it.each([
    ["hbm-composition", "porcelain", "rfc-wide"],
    ["hbm-composition", "basalt", "blog-single"],
    ["performance-curves", "porcelain", "rfc-wide"],
    ["performance-curves", "basalt", "blog-single"],
  ] as const)(
    "serializes %s in %s / %s with resolved hex colors, provenance header & zero NaN",
    (chartId, theme, layout) => {
      const report = makePdReport("v0.34.0");
      const load = defaultRuntimeLoad("pd");
      const ctx = buildChartExportContext({
        report,
        load,
        theme,
        layout,
        timestampIso: "2026-12-29T06:30:00Z",
      });
      const svg = serializeRegisteredChart(chartId, ctx);
      assertValidStandaloneSvg(svg, LAYOUT_METRICS[layout].width);
      expect(svg).toContain(MONOGRAPH_PALETTES[theme].canvas);
      expect(svg).toContain(MONOGRAPH_PALETTES[theme].surface);
      expect(svg).toContain(report.model.displayName);
      expect(svg).toContain("3P1D");
      expect(svg).toContain("vllm-ascend v0.34.0");
      expect(svg).toContain("ANALYTICAL");
      expect(svg).toContain("2026-12-29T06:30:00Z");
    },
  );

  it("renders main version badge, simulated provenance, and A vs B comparison cleanly", () => {
    const baseReport = makePdReport("v0.34.0");
    const candidateReport = makePdReport("main");
    const load = defaultRuntimeLoad("pd");
    const sweepData: ExportSweepDataset = {
      axisKind: "closed",
      axisLabel: "并发 C",
      slots: [4, 16, 32],
      selectedX: 16,
      provenance: "simulated",
      provenanceDetail: "A3 离散事件调度推演",
      primary: {
        side: "A",
        label: "基准 A · v0.34.0",
        points: [
          {
            x: 4,
            outputTokPerSec: 320,
            throughputPerCardTokPerSec: 20,
            goodputReqPerSec: 0.6,
            ttftMs: 420,
            tpotMs: 18,
            itlMs: 19,
            sloMet: true,
          },
          {
            x: 16,
            outputTokPerSec: 980,
            throughputPerCardTokPerSec: 61,
            goodputReqPerSec: 1.8,
            ttftMs: 1120,
            tpotMs: 28,
            itlMs: 30,
            sloMet: true,
          },
          {
            x: 32,
            outputTokPerSec: 1420,
            throughputPerCardTokPerSec: 88,
            goodputReqPerSec: 2.1,
            ttftMs: 2850,
            tpotMs: 44,
            itlMs: 47,
            sloMet: true,
          },
        ],
      },
      comparison: {
        side: "B",
        label: "实验 B · main",
        points: [
          {
            x: 4,
            outputTokPerSec: 350,
            throughputPerCardTokPerSec: 22,
            goodputReqPerSec: 0.65,
            ttftMs: 380,
            tpotMs: 16,
            itlMs: 17,
            sloMet: true,
          },
          {
            x: 16,
            outputTokPerSec: 1120,
            throughputPerCardTokPerSec: 70,
            goodputReqPerSec: 2.0,
            ttftMs: 960,
            tpotMs: 24,
            itlMs: 26,
            sloMet: true,
          },
          {
            x: 32,
            outputTokPerSec: 1680,
            throughputPerCardTokPerSec: 105,
            goodputReqPerSec: 2.5,
            ttftMs: 2300,
            tpotMs: 39,
            itlMs: 41,
            sloMet: true,
          },
        ],
      },
    };
    const ctx = buildChartExportContext({
      report: candidateReport,
      baselineReport: baseReport,
      load,
      sweepData,
      theme: "porcelain",
      layout: "rfc-wide",
    });
    const perfSvg = serializeRegisteredChart("performance-curves", ctx);
    assertValidStandaloneSvg(perfSvg, 1120);
    expect(perfSvg).toContain("vllm-ascend main");
    expect(perfSvg).toContain("SIMULATED");
    expect(perfSvg).toContain("基准 A · v0.34.0");
    expect(perfSvg).toContain("实验 B · main");

    const hbmSvg = serializeRegisteredChart("hbm-composition", ctx);
    assertValidStandaloneSvg(hbmSvg, 1120);
    expect(hbmSvg).toContain("A → B 单 Die 显存变化");
  });

  it("handles colocated mixed deployment and OOM budget gap with zero NaN", () => {
    const oomReport = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-30b-a3b" },
      overrides: {
        topology: "mixed",
        version: "v0.34.0",
        cardId: "a2-64g",
        weightPrecision: "bf16",
        kvCacheDtype: "auto",
        tpSize: 1,
        dpSize: 1,
        ppSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        enableEp: false,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 32768,
        maxNumBatchedTokens: 4096,
        maxNumSeqs: 16,
        cudagraphMode: "NONE",
        weightNzMode: 0,
        instanceCount: 1,
      },
    });
    const ctx = buildChartExportContext({
      report: oomReport,
      load: defaultRuntimeLoad("mixed"),
      theme: "basalt",
    });
    const svg = serializeRegisteredChart("hbm-composition", ctx);
    assertValidStandaloneSvg(svg, 1120);
    expect(svg).toContain("hbm-oom-hatch-basalt");
    expect(svg).toContain("KV DEFICIT");
  });

  it("supports 5-line extensible plugin registration for P1-2 Roofline & Pareto serializers", () => {
    const report = makeMixedReport();
    const load = defaultRuntimeLoad("mixed");
    const dispose = registerChartExporter({
      id: "roofline-p12",
      label: "Live 算子 Roofline",
      description: "单层算子计算强度与 HCCL 通信条",
      plateTag: "PLATE 03 · ROOFLINE",
      serializeSvg: (ctx) =>
        renderMonographPlateSvg(ctx, {
          plateTag: "PLATE 03 · ROOFLINE",
          title: "Live 算子 Roofline 散点带",
          subtitle: "GEMM/FFN 算术强度与硬件屋顶",
          bodyWidth: LAYOUT_METRICS[ctx.layout].innerWidth,
          bodyHeight: 220,
          bodyMarkup: `<rect x="0" y="0" width="400" height="180" fill="${ctx.palette.surfaceElevated}" stroke="${ctx.palette.line}" />`,
        }),
    });

    const ctx = buildChartExportContext({ report, load, theme: "porcelain" });
    expect(listChartExporters(ctx).map((e) => e.id)).toContain("roofline-p12");
    const svg = serializeRegisteredChart("roofline-p12", ctx);
    assertValidStandaloneSvg(svg, 1120);
    expect(svg).toContain("PLATE 03 · ROOFLINE");
    expect(svg).toContain("Live 算子 Roofline 散点带");

    dispose();
    expect(listChartExporters(ctx).map((e) => e.id)).not.toContain("roofline-p12");
  });
});
