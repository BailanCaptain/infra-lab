import { saveExperiment } from "../../../../sim/pareto/a3/workbenchExperiment";
import type { WorkbenchModelInput } from "../../../../sim/pareto/a3/workbenchTrace";
import { type BuildExportContextInput, buildChartExportContext, listChartExporters } from "./chartRegistry";
import { resolveExportSweepDataset } from "./exportSweepData";
import { escapeXml } from "./monographTheme";
import {
  renderConfigDiffOrPoolTable,
  renderDiagnosticsAndSnapshotSection,
  renderExecutiveSummarySection,
  renderHbmAndSweepBreakdownSection,
} from "./offlineReportSections";
import { buildOfflineReportCss } from "./offlineReportStyles";

export interface OfflineHtmlReportInput extends BuildExportContextInput {
  readonly modelInput: WorkbenchModelInput;
  readonly jobs?: BuildExportContextInput["report"]["jobs"] | undefined;
}

/**
 * Strip embedded `<?xml ...?>` declaration before inlining standalone SVGs inside HTML5.
 */
function stripXmlProlog(svg: string): string {
  return svg.replace(/^\s*<\?xml[^>]*\?>\s*/i, "");
}

function safeExperimentSnapshotJson(input: OfflineHtmlReportInput): string {
  try {
    return saveExperiment(input.report, input.modelInput, input.load, input.jobs);
  } catch {
    const c = input.report.effectiveConfig;
    return JSON.stringify(
      {
        note: "Fallback sanitized summary (custom fields omitted)",
        model: input.report.model.displayName,
        topology: c.topology,
        version: c.version,
        cardId: c.cardId,
        weightPrecision: c.weightPrecision,
        kvCacheDtype: c.kvCacheDtype,
        tpSize: c.tpSize,
        dpSize: c.dpSize,
        ppSize: c.ppSize,
        maxModelLen: c.maxModelLen,
      },
      null,
      2,
    );
  }
}

/**
 * Build a 100% self-contained single-file offline HTML Engineering Review Report.
 * Zero external CDN links, fonts, stylesheets, or scripts. Prints cleanly via @media print.
 */
export function buildOfflineEngineeringReportHtml(input: OfflineHtmlReportInput): string {
  const initialTheme = input.theme ?? "porcelain";
  const ctx = buildChartExportContext({ ...input, theme: initialTheme, layout: "rfc-wide" });
  const dataset = resolveExportSweepDataset(input.report, input.load, {
    baselineReport: input.baselineReport ?? null,
    sweepData: input.sweepData ?? null,
    measurement: input.measurement ?? null,
  });

  // Render every registered chart exporter (HBM, Performance, plus any P1-2 Roofline/Pareto plugins)
  // in BOTH Porcelain and Basalt so the offline theme toggle switches crisp vector figures cleanly.
  const exporters = listChartExporters(ctx);
  const ctxDay = buildChartExportContext({ ...input, theme: "porcelain", layout: "rfc-wide" });
  const ctxNight = buildChartExportContext({ ...input, theme: "basalt", layout: "rfc-wide" });

  const figuresHtml = exporters
    .map((exporter) => {
      const svgDay = stripXmlProlog(exporter.serializeSvg(ctxDay));
      const svgNight = stripXmlProlog(exporter.serializeSvg(ctxNight));
      return [
        `<figure class="figure-card" data-chart-id="${escapeXml(exporter.id)}">`,
        `  <div class="svg-day">${svgDay}</div>`,
        `  <div class="svg-night">${svgNight}</div>`,
        `</figure>`,
      ].join("\n");
    })
    .join("\n");

  const prov = ctx.provenance;
  const provBadgeClass =
    prov.provenance === "measured"
      ? "is-measured"
      : prov.provenance === "simulated"
        ? "is-simulated"
        : "is-analytical";
  const provBadgeLabel =
    prov.provenance === "measured"
      ? "MEASURED · 真机实测"
      : prov.provenance === "simulated"
        ? "SIMULATED · 算子推演"
        : "ANALYTICAL · 物理分析";
  const readinessPill = input.report.canBoot
    ? `<span class="pill is-pass">可启动 · ${input.report.canSimulateLive ? "可运行推演" : "仅静态估算"}</span>`
    : `<span class="pill is-fail">部署受阻 · ${escapeXml(input.report.blockerHeadline ?? "请查看诊断")}</span>`;

  const sanitizedJson = safeExperimentSnapshotJson(input);
  const themeSwitchCss = `
html[data-theme="porcelain"] .svg-night { display: none; }
html[data-theme="basalt"] .svg-day { display: none; }
@media print {
  html[data-theme="basalt"] .svg-day { display: block !important; }
  html[data-theme="basalt"] .svg-night { display: none !important; }
}`;

  const inlineScript = `
(function () {
  var btn = document.getElementById("theme-toggle-btn");
  if (btn) {
    btn.addEventListener("click", function () {
      var root = document.documentElement;
      var next = root.getAttribute("data-theme") === "basalt" ? "porcelain" : "basalt";
      root.setAttribute("data-theme", next);
      btn.textContent = next === "basalt" ? "切换瓷白日间 (Porcelain)" : "切换玄武岩夜间 (Basalt)";
    });
  }
  var printBtn = document.getElementById("print-report-btn");
  if (printBtn) {
    printBtn.addEventListener("click", function () { window.print(); });
  }
})();`.trim();

  const title = `infra-lab 工程评审报告 · ${prov.modelName}`;
  return [
    `<!DOCTYPE html>`,
    `<html lang="zh-CN" data-theme="${initialTheme}">`,
    `<head>`,
    `  <meta charset="UTF-8" />`,
    `  <meta name="viewport" content="width=device-width, initial-scale=1.0" />`,
    `  <title>${escapeXml(title)}</title>`,
    `  <style>`,
    buildOfflineReportCss(),
    themeSwitchCss,
    `  </style>`,
    `</head>`,
    `<body>`,
    `  <main class="dossier">`,
    `    <article class="sheet">`,
    `      <header class="masthead">`,
    `        <div>`,
    `          <div class="eyebrow mono"><span class="eyebrow-dot"></span>INFRA-LAB · SILICON MONOGRAPH · ENGINEERING REVIEW REPORT</div>`,
    `          <h1>${escapeXml(prov.modelName)} · 昇腾推理部署工程评审报告</h1>`,
    `          <p class="masthead-sub">${escapeXml(`${prov.hardwareLabel} · ${prov.topologyLabel} · ${prov.versionLabel}`)}</p>`,
    `        </div>`,
    `        <div class="toolbar">`,
    `          <span class="pill ${provBadgeClass} mono">${provBadgeLabel}</span>`,
    `          ${readinessPill}`,
    `          <button type="button" id="theme-toggle-btn" class="action-btn no-print">${initialTheme === "basalt" ? "切换瓷白日间 (Porcelain)" : "切换玄武岩夜间 (Basalt)"}</button>`,
    `          <button type="button" id="print-report-btn" class="action-btn no-print">打印 / 导出 PDF</button>`,
    `        </div>`,
    `      </header>`,
    renderExecutiveSummarySection(input.report, input.load, dataset, prov),
    renderConfigDiffOrPoolTable(input.report, input.baselineReport),
    `      <section class="block">`,
    `        <div class="block-head"><h2>出版级矢量分析图表（共 ${exporters.length} 幅）</h2><span>100% 内联独立 SVG · 放大无损 · 支持打印</span></div>`,
    `        <div class="figure-stack">${figuresHtml}</div>`,
    `      </section>`,
    renderHbmAndSweepBreakdownSection(input.report, input.load, dataset, input.measurement),
    renderDiagnosticsAndSnapshotSection(input.report, sanitizedJson),
    `      <footer class="colophon mono">`,
    `        <span>${escapeXml(prov.provenanceDetail)} · ${escapeXml(prov.sourceRef)}</span>`,
    `        <span>生成时间 ${escapeXml(prov.timestampIso)} · 100% 单文件离线自包含</span>`,
    `      </footer>`,
    `    </article>`,
    `  </main>`,
    `  <script>${inlineScript}</script>`,
    `</body>`,
    `</html>`,
  ].join("\n");
}
