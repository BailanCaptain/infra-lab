import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEPLOYMENT_DEFAULTS, defaultRuntimeLoad } from "@/sim/pareto/a3/workbenchSnapshots";
import { evaluateWorkbenchDeployment } from "@/sim/pareto/a3/workbenchTrace";
import {
  registerChartExporter,
  renderMonographPlateSvg,
  resetChartExportersToDefaults,
} from "@/viz2d/workbench/v2/export/chartRegistry";
import { LAYOUT_METRICS } from "@/viz2d/workbench/v2/export/monographTheme";
import { type ExperimentActions, ExperimentMenu } from "../ExperimentMenu";
import { ExportChartsPanel } from "./ExportChartsPanel";
import {
  buildExportFilename,
  parseSvgDimensions,
  rasterizeSvgToPng,
  svgToDataUri,
} from "./rasterizeSvgToPng";

function makeActions(): ExperimentActions {
  const report = evaluateWorkbenchDeployment({
    model: { presetId: "qwen3-30b-a3b" },
    overrides: {
      ...DEPLOYMENT_DEFAULTS,
      version: "v0.34.0",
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
  return {
    model: { presetId: "qwen3-30b-a3b" },
    report,
    jobs: report.jobs,
    load: defaultRuntimeLoad("pd"),
    openModel: () => {},
    measurement: null,
    reconcile: () => {},
  };
}

describe("ExperimentMenu P1-6 Export UI & 2x PNG Rasterizer", () => {
  afterEach(() => {
    resetChartExportersToDefaults();
    vi.unstubAllGlobals();
  });

  it("renders all 7 ExperimentMenu actions preserving indices 0..5 and appending copy-share-url", () => {
    const html = renderToStaticMarkup(
      <ExperimentMenu actions={makeActions()} label="双池部署" defaultPanel="menu" />,
    );
    const items = html.match(/role="menuitem"/g) ?? [];
    expect(items).toHaveLength(7);
    expect(html).toContain('data-testid="wb5-menu-export-charts"');
    expect(html).toContain("导出矢量图表 (.svg / 2× .png)");
    expect(html).toContain('data-testid="wb5-menu-export-html"');
    expect(html).toContain("导出工程评审报告 (.html)");
    expect(html).toContain('data-testid="wb5-menu-copy-share-url"');
    expect(html).toContain("复制分享链接");
  });

  it("renders ExportChartsPanel with Porcelain/Basalt toggle, RFC/Blog layout, live SVG preview, and plugin charts", () => {
    registerChartExporter({
      id: "roofline-ext",
      label: "Live 算子 Roofline",
      description: "扩展注册的 Roofline 矢量板",
      plateTag: "PLATE 03 · ROOFLINE",
      serializeSvg: (ctx) =>
        renderMonographPlateSvg(ctx, {
          plateTag: "PLATE 03 · ROOFLINE",
          title: "Live Roofline",
          subtitle: "Plugin Hook Test",
          bodyWidth: LAYOUT_METRICS[ctx.layout].innerWidth,
          bodyHeight: 120,
          bodyMarkup: `<rect x="0" y="0" width="200" height="80" fill="${ctx.palette.kv}" />`,
        }),
    });

    const html = renderToStaticMarkup(<ExportChartsPanel actions={makeActions()} defaultTheme="porcelain" />);
    expect(html).toContain('data-testid="wb5-export-charts-panel"');
    expect(html).toContain('data-testid="wb5-export-chart-hbm-composition"');
    expect(html).toContain('data-testid="wb5-export-chart-performance-curves"');
    expect(html).toContain('data-testid="wb5-export-chart-roofline-scatter"');
    expect(html).toContain('data-testid="wb5-export-chart-pareto-frontier"');
    expect(html).toContain('data-testid="wb5-export-chart-roofline-ext"');
    expect(html).toContain('data-testid="wb5-export-theme-porcelain"');
    expect(html).toContain('data-testid="wb5-export-theme-basalt"');
    expect(html).toContain('data-testid="wb5-export-layout-rfc"');
    expect(html).toContain('data-testid="wb5-export-layout-blog"');
    expect(html).toContain('data-testid="wb5-export-svg-btn"');
    expect(html).toContain('data-testid="wb5-export-png-btn"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
  });

  it("parses SVG dimensions, builds clean filenames, and rasterizes 2x Retina PNG via offscreen Canvas", async () => {
    const svg =
      '<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="1120" height="540" viewBox="0 0 1120 540"><rect width="1120" height="540" fill="#f7f6f2"/></svg>';
    expect(parseSvgDimensions(svg)).toEqual({ width: 1120, height: 540 });
    expect(svgToDataUri(svg).startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(buildExportFilename("review-report", "Qwen3-30B-A3B (MoE)", "html")).toBe(
      "infra-lab-review-report-qwen3-30b-a3b-moe.html",
    );

    const scaleSpy = vi.fn();
    const fillRectSpy = vi.fn();
    const drawImageSpy = vi.fn();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        imageSmoothingEnabled: false,
        imageSmoothingQuality: "low",
        fillStyle: "",
        fillRect: fillRectSpy,
        scale: scaleSpy,
        drawImage: drawImageSpy,
      }),
      toBlob: (cb: (b: Blob | null) => void) =>
        cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" })),
    };

    class FakeImage {
      decoding = "";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(val: string) {
        expect(val.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
        queueMicrotask(() => this.onload?.());
      }
    }

    vi.stubGlobal("Image", FakeImage);
    vi.stubGlobal("document", {
      createElement: (tag: string) => {
        expect(tag).toBe("canvas");
        return fakeCanvas;
      },
    });

    const result = await rasterizeSvgToPng(svg, { scale: 2, backgroundHex: "#f7f6f2" });
    expect(result.logicalWidth).toBe(1120);
    expect(result.logicalHeight).toBe(540);
    expect(result.pixelWidth).toBe(2240);
    expect(result.pixelHeight).toBe(1080);
    expect(result.scale).toBe(2);
    expect(result.blob.type).toBe("image/png");
    expect(fakeCanvas.width).toBe(2240);
    expect(fakeCanvas.height).toBe(1080);
    expect(scaleSpy).toHaveBeenCalledWith(2, 2);
    expect(fillRectSpy).toHaveBeenCalledWith(0, 0, 2240, 1080);
    expect(drawImageSpy).toHaveBeenCalledTimes(1);
  });

  it("reads root <svg> viewBox instead of child element dimensions and handles surrogate-pair SVGs safely", () => {
    expect(parseSvgDimensions('<svg viewBox="0 0 800 600"><rect width="5" height="3"/></svg>')).toEqual({
      width: 800,
      height: 600,
    });
    expect(
      svgToDataUri('<svg viewBox="0 0 100 40"><text>🚀\uD83D</text></svg>').startsWith(
        "data:image/svg+xml;charset=utf-8,",
      ),
    ).toBe(true);
  });
});
