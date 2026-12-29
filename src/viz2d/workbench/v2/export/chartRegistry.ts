import type { Measurement } from "../../../../sim/pareto/a3/aisBenchReconcile";
import type { RuntimeLoad } from "../../../../sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchDeploymentReport } from "../../../../sim/pareto/a3/workbenchTrace";
import { type ExportSweepDataset, resolveExportSweepDataset } from "./exportSweepData";
import { serializeHbmCompositionSvg } from "./hbmCompositionSvg";
import {
  buildProvenanceMeta,
  type MonographProvenanceMeta,
  type PlateFrameContext,
  renderMonographPlateSvg,
} from "./monographPlateFrame";
import {
  type ChartExportLayout,
  type ChartExportTheme,
  getMonographPalette,
  type MonographExportPalette,
  type ProvenanceKind,
} from "./monographTheme";
import { serializePerformanceCurvesSvg } from "./performanceCurvesSvg";

export interface ChartExportRenderContext extends PlateFrameContext {
  readonly theme: ChartExportTheme;
  readonly layout: ChartExportLayout;
  readonly palette: MonographExportPalette;
  readonly provenance: MonographProvenanceMeta;
  readonly report: WorkbenchDeploymentReport;
  readonly baselineReport?: WorkbenchDeploymentReport | null | undefined;
  readonly load: RuntimeLoad;
  readonly measurement?: Measurement | null | undefined;
  readonly sweepData?: ExportSweepDataset | null | undefined;
  /** Extensible data bag for plugin serializers (e.g. P1-2 Live Roofline / SLO Pareto geometry). */
  readonly extras?: Readonly<Record<string, unknown>> | undefined;
}

export interface ChartExportSerializer {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly plateTag: string;
  /** Optional predicate to hide serializers when their specific geometry context is absent. */
  readonly isAvailable?: (ctx: ChartExportRenderContext) => boolean;
  /** Produce a complete standalone Monograph SVG XML string (0 unresolved CSS variables). */
  readonly serializeSvg: (ctx: ChartExportRenderContext) => string;
}

export interface BuildExportContextInput {
  readonly report: WorkbenchDeploymentReport;
  readonly load: RuntimeLoad;
  readonly theme?: ChartExportTheme | undefined;
  readonly layout?: ChartExportLayout | undefined;
  readonly baselineReport?: WorkbenchDeploymentReport | null | undefined;
  readonly measurement?: Measurement | null | undefined;
  readonly sweepData?: ExportSweepDataset | null | undefined;
  readonly provenance?: ProvenanceKind | undefined;
  readonly provenanceDetail?: string | undefined;
  readonly timestampIso?: string | undefined;
  readonly extras?: Readonly<Record<string, unknown>> | undefined;
}

export function buildChartExportContext(input: BuildExportContextInput): ChartExportRenderContext {
  const theme: ChartExportTheme = input.theme ?? "porcelain";
  const layout: ChartExportLayout = input.layout ?? "rfc-wide";
  const palette = getMonographPalette(theme);
  const inferredProvenance: ProvenanceKind =
    input.provenance ?? (input.measurement ? "measured" : (input.sweepData?.provenance ?? "analytical"));
  const provenance = buildProvenanceMeta(input.report, {
    measurement: input.measurement ?? null,
    provenance: inferredProvenance,
    ...(input.provenanceDetail ? { provenanceDetail: input.provenanceDetail } : {}),
    ...(input.timestampIso ? { timestampIso: input.timestampIso } : {}),
  });
  return {
    theme,
    layout,
    palette,
    provenance,
    report: input.report,
    baselineReport: input.baselineReport ?? null,
    load: input.load,
    measurement: input.measurement ?? null,
    sweepData: input.sweepData ?? null,
    ...(input.extras !== undefined ? { extras: input.extras } : {}),
  };
}

const BUILTIN_EXPORTERS: readonly ChartExportSerializer[] = [
  {
    id: "hbm-composition",
    label: "HBM 显存结构标尺",
    description: "单 Die 权重 / 运行时 / 可用 KV 池 / 物理预留占比与 PD 双池对比",
    plateTag: "PLATE 01 · HBM",
    serializeSvg: (ctx) => serializeHbmCompositionSvg(ctx, ctx.report, ctx.load, ctx.baselineReport),
  },
  {
    id: "performance-curves",
    label: "吞吐与尾时延负载曲线",
    description: "多负载点输出吞吐、TTFT 与 TPOT 扫描曲线、SLO 门槛与 A/B 对比",
    plateTag: "PLATE 02 · PERF",
    serializeSvg: (ctx) => {
      const dataset = resolveExportSweepDataset(ctx.report, ctx.load, {
        baselineReport: ctx.baselineReport ?? null,
        sweepData: ctx.sweepData ?? null,
        measurement: ctx.measurement ?? null,
      });
      return serializePerformanceCurvesSvg(ctx, dataset, ctx.load);
    },
  },
];

const registry = new Map<string, ChartExportSerializer>();

export function resetChartExportersToDefaults(): void {
  registry.clear();
  for (const exporter of BUILTIN_EXPORTERS) {
    registry.set(exporter.id, exporter);
  }
}

resetChartExportersToDefaults();

/**
 * Extensible 5-line registration hook for additional Monograph vector chart plates
 * (e.g. P1-2 Live Layer-Operator Roofline & SLO-Constrained Discrete Pareto Frontier).
 * Returns an unsubscribe function.
 */
export function registerChartExporter(serializer: ChartExportSerializer): () => void {
  registry.set(serializer.id, serializer);
  return () => {
    if (registry.get(serializer.id) === serializer) {
      registry.delete(serializer.id);
    }
  };
}

export function unregisterChartExporter(id: string): boolean {
  return registry.delete(id);
}

export function getChartExporter(id: string): ChartExportSerializer | undefined {
  return registry.get(id);
}

export function listChartExporters(ctx?: ChartExportRenderContext): readonly ChartExportSerializer[] {
  const all = [...registry.values()];
  if (!ctx) return all;
  return all.filter((exporter) => !exporter.isAvailable || exporter.isAvailable(ctx));
}

export function serializeRegisteredChart(id: string, ctx: ChartExportRenderContext): string {
  const exporter = registry.get(id);
  if (!exporter) {
    throw new Error(`未注册的矢量图表导出器：${id}`);
  }
  return exporter.serializeSvg(ctx);
}

export { renderMonographPlateSvg };
