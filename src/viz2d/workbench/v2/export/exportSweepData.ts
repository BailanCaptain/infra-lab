import { getCardMaxRanksPerNode } from "../../../../sim/modelspec/deployCards";
import type { Measurement } from "../../../../sim/pareto/a3/aisBenchReconcile";
import { loadSlots, loadValue } from "../../../../sim/pareto/a3/workbenchRuntime";
import type { RuntimeLoad } from "../../../../sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchDeploymentReport } from "../../../../sim/pareto/a3/workbenchTrace";
import {
  evaluateColocatedPhysics,
  evaluateDisaggregatedPdPhysics,
} from "../../../../sim/pareto/latencyPhysics";
import type { ProvenanceKind } from "./monographTheme";

export interface ExportSweepPoint {
  readonly x: number;
  readonly outputTokPerSec: number | null;
  readonly throughputPerCardTokPerSec: number | null;
  readonly goodputReqPerSec: number | null;
  readonly ttftMs: number | null;
  readonly tpotMs: number | null;
  readonly itlMs: number | null;
  readonly sloMet?: boolean;
}

export interface ExportSweepSeries {
  readonly side: "A" | "B";
  readonly label: string;
  readonly points: readonly ExportSweepPoint[];
}

export interface ExportMeasuredOverlay {
  readonly x: number;
  readonly label: string;
  readonly outputTokPerSec: number | null;
  readonly ttftMs: number | null;
  readonly tpotMs: number | null;
}

export interface ExportSweepDataset {
  readonly axisKind: "closed" | "open";
  readonly axisLabel: string;
  readonly slots: readonly number[];
  readonly selectedX: number;
  readonly provenance: ProvenanceKind;
  readonly provenanceDetail: string;
  readonly primary: ExportSweepSeries;
  readonly comparison?: ExportSweepSeries | null;
  readonly measured?: ExportMeasuredOverlay | null;
}

function representativeLengths(report: WorkbenchDeploymentReport): { inputLen: number; outputLen: number } {
  const jobs = report.jobs;
  if (jobs.length === 0) {
    return {
      inputLen: Math.min(2048, Math.max(256, Math.floor(report.effectiveConfig.maxModelLen * 0.25))),
      outputLen: 512,
    };
  }
  const avgIn = Math.round(jobs.reduce((acc, j) => acc + j.input, 0) / jobs.length);
  const avgOut = Math.round(jobs.reduce((acc, j) => acc + j.output, 0) / jobs.length);
  const maxLen = report.effectiveConfig.maxModelLen;
  const outputLen = Math.max(16, Math.min(avgOut, Math.max(16, maxLen - 64)));
  const inputLen = Math.max(32, Math.min(avgIn, Math.max(32, maxLen - outputLen)));
  return { inputLen, outputLen };
}

function evaluateAnalyticalSeries(
  report: WorkbenchDeploymentReport,
  slots: readonly number[],
  load: RuntimeLoad,
  side: "A" | "B",
  label: string,
): ExportSweepSeries {
  const { inputLen, outputLen } = representativeLengths(report);
  const cardsPerNode = getCardMaxRanksPerNode(report.effectiveConfig.cardId);
  const points: ExportSweepPoint[] = slots.map((x) => {
    const concurrency = Math.max(1, Math.round(x));
    const m =
      report.effectiveConfig.topology === "pd" && report.pdPlan
        ? evaluateDisaggregatedPdPhysics({
            pdReport: report.pdPlan,
            concurrency,
            inputLen,
            outputLen,
            cardsPerNode,
          })
        : evaluateColocatedPhysics({
            plan: report.primaryPlan,
            replicaCount: Math.max(1, report.effectiveConfig.instanceCount),
            concurrency,
            inputLen,
            outputLen,
            cardsPerNode,
          });
    const ttftOk = load.slo.ttftMs === null || m.estimatedTtftMs <= load.slo.ttftMs;
    const tpotOk = load.slo.tpotMs === null || m.estimatedTpotMs <= load.slo.tpotMs;
    const feasible = m.maxSupportedConcurrency > 0 && concurrency <= m.maxSupportedConcurrency;
    return {
      x,
      outputTokPerSec: feasible ? m.estimatedThroughputTokPerSec : null,
      throughputPerCardTokPerSec: feasible ? m.throughputPerCardTokPerSec : null,
      goodputReqPerSec: null,
      ttftMs: feasible ? m.estimatedTtftMs : null,
      tpotMs: feasible ? m.estimatedTpotMs : null,
      itlMs: null,
      sloMet: feasible && ttftOk && tpotOk,
    };
  });
  return { side, label, points };
}

export function extractMeasuredOverlay(
  measurement: Measurement | null | undefined,
  load: RuntimeLoad,
): ExportMeasuredOverlay | null {
  if (!measurement) return null;
  const r = measurement.report;
  const ttft = r.sampleRows.TTFT.cells.P95.value ?? r.sampleRows.TTFT.cells.Avg.value;
  const tpot = r.sampleRows.TPOT.cells.P95.value ?? r.sampleRows.TPOT.cells.Avg.value;
  const tok = r.totals.OutputTokenThroughput.scalar.value;
  if (ttft === null && tpot === null && tok === null) return null;
  return {
    x: loadValue(load),
    label: measurement.name,
    outputTokPerSec: tok,
    ttftMs: ttft,
    tpotMs: tpot,
  };
}

/**
 * Resolve sweep dataset for chart export & offline HTML report.
 * Uses caller-supplied simulated/live sweep data when available; otherwise computes
 * deterministic analytical physics curves honestly badged as `analytical`.
 */
export function resolveExportSweepDataset(
  report: WorkbenchDeploymentReport,
  load: RuntimeLoad,
  options?: {
    readonly baselineReport?: WorkbenchDeploymentReport | null;
    readonly sweepData?: ExportSweepDataset | null;
    readonly measurement?: Measurement | null;
  },
): ExportSweepDataset {
  if (options?.sweepData) {
    const measured = options.sweepData.measured ?? extractMeasuredOverlay(options.measurement, load);
    return measured ? { ...options.sweepData, measured } : options.sweepData;
  }

  const selectedX = load.kind === "closed" ? load.concurrency : Math.max(1, Math.round(load.qps * 4));
  const slots = loadSlots("closed", selectedX);
  const measured = extractMeasuredOverlay(options?.measurement, load);
  const hasBaseline = Boolean(options?.baselineReport);

  const primaryLabel = hasBaseline
    ? `基准 A · ${options!.baselineReport!.effectiveConfig.topology === "pd" ? `${options!.baselineReport!.effectiveConfig.prefillInstances}P${options!.baselineReport!.effectiveConfig.decodeInstances}D` : "混部"}`
    : report.effectiveConfig.topology === "pd"
      ? `${report.effectiveConfig.prefillInstances}P${report.effectiveConfig.decodeInstances}D 物理边界`
      : "混部物理边界";

  if (options?.baselineReport) {
    const primary = evaluateAnalyticalSeries(options.baselineReport, slots, load, "A", primaryLabel);
    const candidateLabel =
      report.effectiveConfig.topology === "pd"
        ? `方案 B · ${report.effectiveConfig.prefillInstances}P${report.effectiveConfig.decodeInstances}D`
        : "方案 B · 混部";
    const comparison = evaluateAnalyticalSeries(report, slots, load, "B", candidateLabel);
    return {
      axisKind: "closed",
      axisLabel: "并发请求数 C（闭环负载）",
      slots,
      selectedX,
      provenance: measured ? "measured" : "analytical",
      provenanceDetail: measured
        ? `物理边界解析曲线 + 真机实测叠加（${measured.label}）`
        : "物理延迟/吞吐边界解析估算（analytical · 非离散事件 P95 仿真）",
      primary,
      comparison,
      measured,
    };
  }

  const primary = evaluateAnalyticalSeries(report, slots, load, "A", primaryLabel);
  return {
    axisKind: "closed",
    axisLabel: "并发请求数 C（闭环负载）",
    slots,
    selectedX,
    provenance: measured ? "measured" : "analytical",
    provenanceDetail: measured
      ? `物理边界解析曲线 + 真机实测叠加（${measured.label}）`
      : "物理延迟/吞吐边界解析估算（analytical · 非离散事件 P95 仿真）",
    primary,
    comparison: null,
    measured,
  };
}
