/* ==========================================================================
   Monograph Vector Chart Export & Offline HTML Report Public Entrypoint
   Re-exports the extensible 5-line ChartExportRegistry hook for Stage 3
   integrators (e.g. plugging in P1-2 Roofline & Pareto SVG serializers).
   ========================================================================== */

export {
  type BuildExportContextInput,
  buildChartExportContext,
  type ChartExportRenderContext,
  type ChartExportSerializer,
  getChartExporter,
  listChartExporters,
  registerChartExporter,
  renderMonographPlateSvg,
  resetChartExportersToDefaults,
  serializeRegisteredChart,
  unregisterChartExporter,
} from "@/viz2d/workbench/v2/export/chartRegistry";
export {
  type ResolvedExportRoofline,
  resolveExportRooflineDataset,
} from "@/viz2d/workbench/v2/export/exportRooflineData";
export {
  type ExportMeasuredOverlay,
  type ExportSweepDataset,
  type ExportSweepPoint,
  type ExportSweepSeries,
  resolveExportSweepDataset,
} from "@/viz2d/workbench/v2/export/exportSweepData";
export { serializeHbmCompositionSvg } from "@/viz2d/workbench/v2/export/hbmCompositionSvg";
export {
  buildProvenanceMeta,
  type MonographPlateSpec,
  type MonographProvenanceMeta,
  type PlateFrameContext,
} from "@/viz2d/workbench/v2/export/monographPlateFrame";
export {
  type ChartExportLayout,
  type ChartExportTheme,
  getMonographPalette,
  type MonographExportPalette,
  type ProvenanceKind,
} from "@/viz2d/workbench/v2/export/monographTheme";
export {
  buildOfflineEngineeringReportHtml,
  type OfflineHtmlReportInput,
} from "@/viz2d/workbench/v2/export/offlineHtmlReport";
export {
  type ResolvedExportPareto,
  resolveExportParetoDataset,
  serializeParetoFrontierSvg,
} from "@/viz2d/workbench/v2/export/paretoSvg";
export { serializePerformanceCurvesSvg } from "@/viz2d/workbench/v2/export/performanceCurvesSvg";
export { serializeRooflineSvg } from "@/viz2d/workbench/v2/export/rooflineSvg";
export { ExportChartsPanel, type ExportChartsPanelProps } from "./ExportChartsPanel";
export {
  buildExportFilename,
  parseSvgDimensions,
  type RasterizedPngResult,
  rasterizeSvgToPng,
  svgToDataUri,
  triggerBlobDownload,
} from "./rasterizeSvgToPng";
