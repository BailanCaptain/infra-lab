import { getCardMaxRanksPerNode } from "../../../../sim/modelspec/deployCards";
import { pdRequestShape } from "../../../../sim/modelspec/pdPayload";
import { buildMeasurementContext, type Measurement } from "../../../../sim/pareto/a3/aisBenchReconcile";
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
  readonly sloMet?: boolean | undefined;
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
  /** True when caller requested open-loop QPS but fell back to an illustrative closed-loop sweep. */
  readonly isOpenLoopFallback?: boolean | undefined;
}

export function revalidateMeasurementForExport(
  measurement: Measurement | null | undefined,
  report: WorkbenchDeploymentReport,
  load: RuntimeLoad,
): { readonly compatible: boolean; readonly issues: readonly string[]; readonly measuredX: number | null } {
  if (!measurement) return { compatible: false, issues: [], measuredX: null };
  const current = buildMeasurementContext(report, load);
  const a = measurement.context;
  const issues = [...measurement.issues];
  let deploymentOrAxisMismatch = false;
  if (a.fingerprint && current.fingerprint && a.fingerprint !== current.fingerprint) {
    issues.push("当前导出部署配置与实测采集部署不一致");
    deploymentOrAxisMismatch = true;
  }
  if (a.model !== current.model || a.topology !== current.topology) {
    issues.push("当前导出模型或拓扑与实测记录不一致");
    deploymentOrAxisMismatch = true;
  }
  if (a.load.kind !== current.load.kind) {
    issues.push("当前导出负载模式（闭环/开环）与实测记录不一致");
    deploymentOrAxisMismatch = true;
  }
  const measuredX = loadValue(a.load);
  if (a.load.kind === current.load.kind && measuredX !== loadValue(current.load)) {
    issues.push(
      `实测采集于 ${a.load.kind === "closed" ? `C=${measuredX}` : `QPS=${measuredX}`}，与当前选中负载点不同`,
    );
  }
  if (JSON.stringify(a.load.slo) !== JSON.stringify(current.load.slo)) {
    issues.push("SLO 阈值与实测导入时不同");
  }
  return {
    compatible: !deploymentOrAxisMismatch,
    issues,
    measuredX: Number.isFinite(measuredX) ? measuredX : null,
  };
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
  if (!report.canBoot) {
    return {
      side,
      label,
      points: slots.map((x) => ({
        x,
        outputTokPerSec: null,
        throughputPerCardTokPerSec: null,
        goodputReqPerSec: null,
        ttftMs: null,
        tpotMs: null,
        itlMs: null,
        sloMet: false,
      })),
    };
  }
  const { inputLen, outputLen } = representativeLengths(report);
  const prefillCardsPerNode = getCardMaxRanksPerNode(report.effectiveConfig.cardId);
  const decodeCardsPerNode = getCardMaxRanksPerNode(
    report.effectiveConfig.decodeCardId ?? report.effectiveConfig.cardId,
  );
  const isHeteroNodeWidth =
    report.effectiveConfig.topology === "pd" &&
    Boolean(report.pdPlan) &&
    prefillCardsPerNode !== decodeCardsPerNode;
  const totalPhysicalCards = Math.max(1, report.hardware.totalPhysicalCards);
  const points: ExportSweepPoint[] = slots.map((x) => {
    const concurrency = Math.max(1, Math.round(x));
    let m =
      report.effectiveConfig.topology === "pd" && report.pdPlan
        ? evaluateDisaggregatedPdPhysics({
            pdReport: report.pdPlan,
            concurrency,
            inputLen,
            outputLen,
            cardsPerNode: prefillCardsPerNode,
            ...(isHeteroNodeWidth ? { decodeCardsPerNode } : {}),
          } as Parameters<typeof evaluateDisaggregatedPdPhysics>[0])
        : evaluateColocatedPhysics({
            plan: report.primaryPlan,
            replicaCount: Math.max(1, report.effectiveConfig.instanceCount),
            concurrency,
            inputLen,
            outputLen,
            cardsPerNode: prefillCardsPerNode,
          });
    if (isHeteroNodeWidth && report.pdPlan) {
      const mDecode = evaluateDisaggregatedPdPhysics({
        pdReport: report.pdPlan,
        concurrency,
        inputLen,
        outputLen,
        cardsPerNode: decodeCardsPerNode,
      });
      if (Math.abs(m.estimatedTpotMs - mDecode.estimatedTpotMs) > 1e-6) {
        const req = pdRequestShape(report.pdPlan, inputLen, outputLen);
        const firstStepDelta = req.firstOnDecode ? mDecode.estimatedTpotMs - m.estimatedTpotMs : 0;
        const estimatedTpotMs = mDecode.estimatedTpotMs;
        const estimatedTtftMs = Math.max(0.01, Math.round((m.estimatedTtftMs + firstStepDelta) * 100) / 100);
        const effConc = Math.max(0, Math.min(concurrency, m.maxSupportedConcurrency));
        const newCycleReqPerSec =
          (effConc * 1000) / Math.max(0.001, estimatedTtftMs + (outputLen - 1) * estimatedTpotMs);
        const oldCycleReqPerSec =
          (effConc * 1000) / Math.max(0.001, m.estimatedTtftMs + (outputLen - 1) * m.estimatedTpotMs);
        const prevCapTokPerSec =
          oldCycleReqPerSec > 0
            ? Math.max(m.estimatedThroughputTokPerSec, outputLen * oldCycleReqPerSec)
            : m.estimatedThroughputTokPerSec;
        const estimatedThroughputTokPerSec =
          Math.round(Math.min(prevCapTokPerSec, outputLen * newCycleReqPerSec) * 100) / 100;
        m = {
          ...m,
          estimatedTtftMs,
          estimatedTpotMs,
          estimatedThroughputTokPerSec,
          throughputPerCardTokPerSec: estimatedThroughputTokPerSec / totalPhysicalCards,
        };
      }
    }
    const feasible =
      report.canBoot && m.maxSupportedConcurrency > 0 && concurrency <= m.maxSupportedConcurrency;
    const estE2elMs = m.estimatedTtftMs + Math.max(0, outputLen - 1) * m.estimatedTpotMs;
    const ttftViolated =
      load.slo.ttftMs !== null &&
      (!Number.isFinite(load.slo.ttftMs) || load.slo.ttftMs <= 0 || m.estimatedTtftMs > load.slo.ttftMs);
    const tpotViolated =
      load.slo.tpotMs !== null &&
      (!Number.isFinite(load.slo.tpotMs) || load.slo.tpotMs <= 0 || m.estimatedTpotMs > load.slo.tpotMs);
    const e2elViolated =
      load.slo.e2elMs !== null &&
      (!Number.isFinite(load.slo.e2elMs) || load.slo.e2elMs <= 0 || estE2elMs > load.slo.e2elMs);
    const maxItlRequested = load.slo.maxItlMs !== null;
    const maxItlViolated =
      maxItlRequested && (!Number.isFinite(load.slo.maxItlMs!) || load.slo.maxItlMs! <= 0);
    let sloMet: boolean | undefined;
    if (!feasible || ttftViolated || tpotViolated || e2elViolated || maxItlViolated) {
      sloMet = false;
    } else if (maxItlRequested) {
      // Analytical physics does not model tail max-ITL jitter; keep status explicitly indeterminate.
      sloMet = undefined;
    } else {
      sloMet = true;
    }
    return {
      x,
      outputTokPerSec: feasible ? m.estimatedThroughputTokPerSec : null,
      throughputPerCardTokPerSec: feasible ? m.throughputPerCardTokPerSec : null,
      goodputReqPerSec: null,
      ttftMs: feasible ? m.estimatedTtftMs : null,
      tpotMs: feasible ? m.estimatedTpotMs : null,
      itlMs: null,
      sloMet,
    };
  });
  return { side, label, points };
}

export function extractMeasuredOverlay(
  measurement: Measurement | null | undefined,
  report: WorkbenchDeploymentReport,
  load: RuntimeLoad,
  targetAxisKind: "closed" | "open",
): ExportMeasuredOverlay | null {
  if (!measurement) return null;
  const check = revalidateMeasurementForExport(measurement, report, load);
  if (!check.compatible || measurement.context.load.kind !== targetAxisKind || check.measuredX === null) {
    return null;
  }
  const r = measurement.report;
  const ttft = r.sampleRows.TTFT.cells.P95.value ?? r.sampleRows.TTFT.cells.Avg.value;
  const tpot = r.sampleRows.TPOT.cells.P95.value ?? r.sampleRows.TPOT.cells.Avg.value;
  const tok = r.totals.OutputTokenThroughput.scalar.value;
  if (ttft === null && tpot === null && tok === null) return null;
  return {
    x: check.measuredX,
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
    const measured =
      options.sweepData.measured ??
      extractMeasuredOverlay(options.measurement, report, load, options.sweepData.axisKind);
    return measured ? { ...options.sweepData, measured } : options.sweepData;
  }

  const isOpenLoopFallback = load.kind === "open";
  const selectedX = isOpenLoopFallback
    ? Math.max(1, Math.min(128, Math.round(load.qps * 4)))
    : load.concurrency;
  const slots = loadSlots("closed", selectedX);
  const measured = extractMeasuredOverlay(options?.measurement, report, load, "closed");
  const hasBaseline = Boolean(options?.baselineReport);

  const primaryLabel = hasBaseline
    ? `基准 A · ${options!.baselineReport!.effectiveConfig.topology === "pd" ? `${options!.baselineReport!.effectiveConfig.prefillInstances}P${options!.baselineReport!.effectiveConfig.decodeInstances}D` : "混部"}`
    : report.effectiveConfig.topology === "pd"
      ? `${report.effectiveConfig.prefillInstances}P${report.effectiveConfig.decodeInstances}D 物理边界`
      : "混部物理边界";

  const axisLabel = isOpenLoopFallback
    ? `闭环并发示意 C（原请求开环 ${load.qps} QPS 未回放，此处仅作闭环容量参考）`
    : "并发请求数 C（闭环负载）";
  const detailBase = isOpenLoopFallback
    ? `闭环并发物理边界示意估算（原请求为开环 ${load.qps} QPS · 非离散事件仿真）`
    : "物理延迟/吞吐边界解析估算（analytical · 非离散事件 P95 仿真）";
  const provenanceDetail = measured ? `${detailBase} · 叠加实测点（${measured.label}）` : detailBase;

  if (options?.baselineReport) {
    const primary = evaluateAnalyticalSeries(options.baselineReport, slots, load, "A", primaryLabel);
    const candidateLabel =
      report.effectiveConfig.topology === "pd"
        ? `方案 B · ${report.effectiveConfig.prefillInstances}P${report.effectiveConfig.decodeInstances}D`
        : "方案 B · 混部";
    const comparison = evaluateAnalyticalSeries(report, slots, load, "B", candidateLabel);
    return {
      axisKind: "closed",
      axisLabel,
      slots,
      selectedX,
      provenance: "analytical",
      provenanceDetail,
      primary,
      comparison,
      measured,
      ...(isOpenLoopFallback ? { isOpenLoopFallback: true } : {}),
    };
  }

  const primary = evaluateAnalyticalSeries(report, slots, load, "A", primaryLabel);
  return {
    axisKind: "closed",
    axisLabel,
    slots,
    selectedX,
    provenance: "analytical",
    provenanceDetail,
    primary,
    comparison: null,
    measured,
    ...(isOpenLoopFallback ? { isOpenLoopFallback: true } : {}),
  };
}
