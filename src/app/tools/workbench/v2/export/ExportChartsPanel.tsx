import "../../../../../design/workbench-v2-export.css";
import { Download, Image as ImageIcon, Layers } from "lucide-react";
import { useMemo, useState } from "react";
import {
  buildChartExportContext,
  listChartExporters,
  serializeRegisteredChart,
} from "@/viz2d/workbench/v2/export/chartRegistry";
import {
  type ChartExportLayout,
  type ChartExportTheme,
  getMonographPalette,
} from "@/viz2d/workbench/v2/export/monographTheme";
import type { ExperimentActions } from "../ExperimentMenu";
import {
  buildExportFilename,
  parseSvgDimensions,
  rasterizeSvgToPng,
  svgToDataUri,
  triggerBlobDownload,
} from "./rasterizeSvgToPng";

export interface ExportChartsPanelProps {
  readonly actions: ExperimentActions;
  readonly defaultTheme: ChartExportTheme;
  readonly onDone?: () => void;
}

export function ExportChartsPanel({ actions, defaultTheme, onDone }: ExportChartsPanelProps) {
  const [theme, setTheme] = useState<ChartExportTheme>(defaultTheme);
  const [layout, setLayout] = useState<ChartExportLayout>("rfc-wide");
  const [busy, setBusy] = useState<"svg" | "png" | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const ctx = useMemo(
    () =>
      buildChartExportContext({
        report: actions.report,
        baselineReport: actions.baselineReport ?? null,
        load: actions.load,
        measurement: actions.measurement,
        sweepData: actions.sweepData ?? null,
        theme,
        layout,
        extras: actions.chartExtras,
      }),
    [actions, theme, layout],
  );

  const exporters = useMemo(() => listChartExporters(ctx), [ctx]);
  const [selectedId, setSelectedId] = useState<string>(() => exporters[0]?.id ?? "hbm-composition");
  const activeExporter = exporters.find((e) => e.id === selectedId) ?? exporters[0];

  const { svgMarkup, previewUri, dims } = useMemo(() => {
    if (!activeExporter) return { svgMarkup: "", previewUri: "", dims: { width: 1120, height: 640 } };
    const svg = serializeRegisteredChart(activeExporter.id, ctx);
    return {
      svgMarkup: svg,
      previewUri: svgToDataUri(svg),
      dims: parseSvgDimensions(svg),
    };
  }, [activeExporter, ctx]);

  function handleDownloadSvg() {
    if (!activeExporter || !svgMarkup) return;
    setStatusError(null);
    setBusy("svg");
    try {
      const filename = buildExportFilename(
        `${activeExporter.id}-${theme}`,
        actions.report.model.displayName,
        "svg",
      );
      triggerBlobDownload(new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" }), filename);
      onDone?.();
    } catch (err) {
      setStatusError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function handleDownloadPng() {
    if (!activeExporter || !svgMarkup) return;
    setStatusError(null);
    setBusy("png");
    try {
      const palette = getMonographPalette(theme);
      const { blob } = await rasterizeSvgToPng(svgMarkup, {
        scale: 2,
        backgroundHex: palette.canvas,
      });
      const filename = buildExportFilename(
        `${activeExporter.id}-${theme}-2x`,
        actions.report.model.displayName,
        "png",
      );
      triggerBlobDownload(blob, filename);
      onDone?.();
    } catch (err) {
      setStatusError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="wb5-export-panel" data-testid="wb5-export-charts-panel">
      <div className="wb5-export-head">
        <span className="wb5-export-eyebrow">
          <Layers size={13} />
          MONOGRAPH VECTOR PLATE
        </span>
        <b>出版级矢量图表导出（独立 SVG · 2× Retina PNG）</b>
        <p>内置完整配置页眉、来源徽章与解析十六进制色值，离线拖入 Illustrator / Preview / 浏览器零断链。</p>
      </div>

      <div className="wb5-export-group">
        <span className="wb5-export-label">选择图表 Plate</span>
        <fieldset className="wb5-export-charts" aria-label="导出图表类型">
          {exporters.map((item) => {
            const active = item.id === activeExporter?.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                data-testid={`wb5-export-chart-${item.id}`}
                className={active ? "wb5-export-option is-active" : "wb5-export-option"}
                onClick={() => setSelectedId(item.id)}
              >
                <strong>{item.label}</strong>
                <span>{item.description}</span>
              </button>
            );
          })}
        </fieldset>
      </div>

      <div className="wb5-export-row">
        <div className="wb5-export-control">
          <span className="wb5-export-label">色彩主题</span>
          <fieldset className="wb5-export-seg" aria-label="图表色彩主题">
            <button
              type="button"
              data-testid="wb5-export-theme-porcelain"
              aria-pressed={theme === "porcelain"}
              onClick={() => setTheme("porcelain")}
            >
              Porcelain 瓷白
            </button>
            <button
              type="button"
              data-testid="wb5-export-theme-basalt"
              aria-pressed={theme === "basalt"}
              onClick={() => setTheme("basalt")}
            >
              Basalt 玄武岩
            </button>
          </fieldset>
        </div>
        <div className="wb5-export-control">
          <span className="wb5-export-label">版面规格</span>
          <fieldset className="wb5-export-seg" aria-label="图表版面规格">
            <button
              type="button"
              data-testid="wb5-export-layout-rfc"
              aria-pressed={layout === "rfc-wide"}
              onClick={() => setLayout("rfc-wide")}
            >
              RFC 横幅 1120px
            </button>
            <button
              type="button"
              data-testid="wb5-export-layout-blog"
              aria-pressed={layout === "blog-single"}
              onClick={() => setLayout("blog-single")}
            >
              博客单栏 820px
            </button>
          </fieldset>
        </div>
      </div>

      {previewUri && (
        <div className="wb5-export-preview" data-preview-theme={theme}>
          <img
            src={previewUri}
            alt={activeExporter ? `${activeExporter.label} 矢量预览` : "图表预览"}
            width={dims.width}
            height={dims.height}
          />
          <div className="wb5-export-dims">
            <span>
              SVG {dims.width} × {dims.height} px · 2× PNG {dims.width * 2} × {dims.height * 2} px
            </span>
            <span>{ctx.provenance.provenance.toUpperCase()}</span>
          </div>
        </div>
      )}

      {statusError && (
        <p className="wb5-export-error" role="alert">
          {statusError}
        </p>
      )}

      <div className="wb5-export-actions">
        <button
          type="button"
          className="wb5-export-primary"
          data-testid="wb5-export-svg-btn"
          disabled={busy !== null || !svgMarkup}
          onClick={handleDownloadSvg}
        >
          <Download size={15} />
          导出独立矢量 (.svg)
        </button>
        <button
          type="button"
          className="wb5-export-secondary"
          data-testid="wb5-export-png-btn"
          disabled={busy !== null || !svgMarkup}
          onClick={() => void handleDownloadPng()}
        >
          <ImageIcon size={15} />
          {busy === "png" ? "正在渲染 2× PNG…" : "导出 2× Retina (.png)"}
        </button>
      </div>
    </div>
  );
}
