import { memo, useMemo } from "react";
import type { AisBenchPerfReport, Stat } from "@/sim/pareto/a3/aisBenchTypes";
import {
  type RunTtftAttribution,
  summarizeRunTtftAttribution,
} from "@/sim/pareto/a3/workbenchRequestMetrics";
import { type RuntimeFactSnapshot, runtimeFacts } from "@/sim/pareto/a3/workbenchRuntime";
import type { RuntimeLoad } from "@/sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchPlayableSource } from "@/sim/pareto/a3/workbenchV2Query";
import type { SweepPointSummary } from "@/sim/pareto/a3/workbenchV25Contracts";
import {
  chartScale,
  chartValueSlots,
  metricPath,
  slotHitRegions,
} from "@/viz2d/workbench/v2/performanceGeometry";
import { type PlaybackClockStore, usePlaybackClock } from "../../playbackClockStore";
import { type EvidenceJump, MetricEvidence } from "./MetricEvidence";
import { usePlotBounds } from "./usePlotBounds";
import type { ReplaySource, useRuntimeSweep } from "./useRuntimeSweep";

const fmt = (n: number | null, d = 1) =>
  n === null ? "—" : n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const metrics = [
  ["TTFT", "首字等待", "ms"],
  ["TPOT", "单字生成", "ms/tok"],
  ["ITL", "吐字顿挫", "ms"],
  ["E2EL", "整句总耗", "s"],
] as const;
const columns: Stat[] = ["P50", "P90", "P95", "P99"];
const raw = (metric: string, n: number | null) => (n === null ? null : metric === "E2EL" ? n / 1000 : n);

function causeNote(
  key: (typeof metrics)[number][0],
  value: number | null,
  report: AisBenchPerfReport,
  topology?: "pd" | "mixed",
  attribution?: RunTtftAttribution | null,
) {
  if (!topology || value === null || !report.slo) return null;
  const mixed = topology === "mixed";
  const sloTtft = report.slo.ttftMs;
  const sloTpot = report.slo.tpotMs;
  const sloItl = report.slo.maxItlMs;
  if (key === "TTFT" && sloTtft !== null && value > sloTtft) {
    if (attribution) return attribution.p95CauseTag;
    return mixed ? "混批排队主因 ↑" : "P 侧排队主因 ↑";
  }
  if (key === "TPOT" && sloTpot !== null && value > sloTpot) {
    return mixed ? "混批拉伸主因 ↑" : "解码满载超标 ↑";
  }
  if (key === "ITL" && sloItl !== null && value > sloItl) {
    return mixed ? "混批拉伸主因 ↑" : "解码单步超标 ↑";
  }
  return null;
}

export const ReportTable = memo(function ReportTable({
  report,
  onJump,
  replay,
  full = false,
  fact,
  topology: explicitTopology,
  src,
}: {
  report: AisBenchPerfReport;
  onJump?: ((jump: EvidenceJump) => void) | undefined;
  replay?: ReplaySource | undefined;
  full?: boolean;
  fact?: RuntimeFactSnapshot | undefined;
  topology?: "pd" | "mixed" | undefined;
  src?: WorkbenchPlayableSource | undefined;
}) {
  const stats: Stat[] = full ? ["Avg", "Min", "P50", "P75", "P90", "P95", "P99", "Max"] : columns;
  const topology = explicitTopology ?? src?.topology ?? fact?.topology;
  const sloTtft = report.slo?.ttftMs ?? null;
  const attribution = useMemo(() => (src ? summarizeRunTtftAttribution(src, sloTtft) : null), [src, sloTtft]);
  return (
    <table className="wb2-metrics">
      <thead>
        <tr>
          <th>指标与体感含义</th>
          {stats.map((s) => (
            <th key={s}>{s}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {metrics.map(([key, label, unit]) => {
          const threshold =
            key === "TTFT"
              ? report.slo?.ttftMs
              : key === "TPOT"
                ? report.slo?.tpotMs
                : key === "ITL"
                  ? report.slo?.maxItlMs
                  : key === "E2EL"
                    ? report.slo?.e2elMs
                    : null;
          return (
            <tr key={key}>
              <td>
                <b>{key}</b>{" "}
                <small>
                  {label} · {unit}
                </small>
              </td>
              {stats.map((s) => {
                const value = report.sampleRows[key].cells[s].value;
                const display = fmt(raw(key, value), key === "E2EL" ? 2 : key === "TTFT" ? 0 : 1);
                const ok = threshold != null && value !== null ? value <= threshold : null;
                const note =
                  !full && s === "P95" ? causeNote(key, value, report, topology, attribution) : null;
                return (
                  <td
                    key={s}
                    data-stat={s}
                    data-metric={key}
                    data-value={value}
                    data-pass={s === "P95" && ok !== null ? ok : undefined}
                    title={s === "P95" && ok !== null ? (ok ? "满足 SLO" : "超过 SLO") : undefined}
                  >
                    <span className="wb2-metric-val">
                      {s === "P95" && ok !== null && <i className="wb2-slo-dot" data-pass={ok} />}
                      {onJump && replay ? (
                        <MetricEvidence replay={replay} metric={key} stat={s} onJump={onJump}>
                          {display}
                        </MetricEvidence>
                      ) : (
                        display
                      )}
                    </span>
                    {note && <span className="wb2-causal-pill">{note}</span>}
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
});

type Serie = { key: keyof SweepPointSummary; name: string; color: string; right?: boolean };
const output: Serie = { key: "outputTokPerSec", name: "Output Throughput", color: "var(--wb-curve)" };
const good: Serie = { key: "goodputReqPerSec", name: "Goodput @ SLO", color: "var(--wb-teal)", right: true };
const ttft: Serie = { key: "ttftP95Ms", name: "TTFT", color: "var(--wb-curve)" };
const tpot: Serie = { key: "tpotP95Ms", name: "TPOT", color: "var(--wb-teal)" };
const itl: Serie = { key: "itlP95Ms", name: "ITL", color: "var(--wb-critical)" };

type PlotProps = Pick<ReturnType<typeof useRuntimeSweep>, "slots" | "x" | "points"> & {
  choose: (x: number) => void;
  load: RuntimeLoad;
};
const Plot = memo(function Plot({
  slots,
  points,
  x,
  choose,
  load,
  lines,
  slo,
  name,
  knee,
}: PlotProps & {
  lines: Serie[];
  slo?: number | null;
  name: string;
  knee?: {
    peakSlot: number;
    curOut: number | null;
    curGood: number | null;
    drop: boolean;
    label: string;
    detail: string;
  } | null;
}) {
  const dual = lines.some((l) => l.right);
  const { holder, width, height } = usePlotBounds();
  const left = 52,
    right = dual ? 38 : 16,
    h = Math.max(1, height - 33),
    w = width - left - right;
  const slotted = chartValueSlots(slots, Math.max(1, w - 20));
  const xs = slotted.xs.map((v) => v + 10);
  const hits = slotHitRegions(xs, 0, w);
  const current = slots.indexOf(x);
  const series = lines.map((l) => ({ ...l, values: slots.map((s) => points[s]?.summary[l.key] ?? null) }));
  const primary = chartScale(
    [...series.filter((l) => !l.right).flatMap((l) => l.values), slo ?? null],
    h,
    dual ? 4 : Math.max(1, Math.min(3, Math.floor(h / 17))),
  );
  const secondary = chartScale(
    series.filter((l) => l.right).flatMap((l) => l.values),
    h,
  );
  const leftSide = xs[current]! >= w * 0.55;
  const valueX = xs[current]! + (leftSide ? -10 : 10);
  const ticks = (v: number) => fmt(v, v % 1 === 0 ? 0 : v < 0.1 ? 3 : v < 1 ? 2 : 1);
  const labels: number[] = [];
  const peakIdx = knee ? slots.indexOf(knee.peakSlot) : -1;
  const showKnee = Boolean(dual && knee?.drop && peakIdx >= 0 && current > peakIdx && w > 240);
  const ttftExceeded = name === "ttft" && slo != null && (series[0]?.values[current] ?? 0) > slo;
  return (
    <div
      ref={holder}
      className="wb2-plot"
      data-testid={`wb2-plot-${name}`}
      data-x={x}
      data-x-scale={slotted.scale}
      data-ready={slots.filter((s) => points[s]).length}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={lines.map((l) => l.name).join(" 与 ")}
      >
        <g transform={`translate(${left} 10)`}>
          {showKnee && (
            <rect
              x={xs[peakIdx]}
              y={0}
              width={Math.max(0, xs[current]! - xs[peakIdx]!)}
              height={h}
              fill="var(--wb-critical)"
              fillOpacity="0.06"
            />
          )}
          {primary.ticks.map((v) => (
            <g key={v} transform={`translate(0 ${primary.y(v)})`}>
              <path d={`M0 0 H${w}`} stroke="var(--wb-grid)" />
              <text x="-7" y="4" textAnchor="end">
                {ticks(v)}
              </text>
            </g>
          ))}
          <path d={`M0 0 V${h} H${w}`} stroke="var(--wb-stroke)" />
          {dual && (
            <g fill={good.color} data-axis="right">
              <path d={`M${w} 0 V${h}`} stroke={good.color} />
              {secondary.ticks.map((v) => (
                <text key={v} x={w + 6} y={secondary.y(v) + 4}>
                  {ticks(v)}
                </text>
              ))}
            </g>
          )}
          <path
            stroke={ttftExceeded ? "var(--wb-critical)" : "var(--wb-stroke)"}
            strokeOpacity={ttftExceeded ? 0.5 : 1}
            strokeDasharray="3 3"
            d={`M${xs[current]} 0 V${h}`}
          />
          {series.map((l) => {
            const { y } = l.right ? secondary : primary;
            const v = l.values[current] ?? null;
            return (
              <g key={l.key} data-series={l.key} data-value={v} fill={l.color}>
                <path
                  d={metricPath(xs, l.values, y)}
                  fill="none"
                  stroke={l.color}
                  strokeWidth="2.2"
                  strokeDasharray={l.right ? "7 5" : undefined}
                />
                {l.values.map((p, i) =>
                  p === null ? null : (
                    <circle
                      key={slots[i]}
                      cx={xs[i]}
                      cy={y(p)}
                      r={i === current ? 4.5 : 3.2}
                      fill={
                        i === current && ttftExceeded && l.key === "ttftP95Ms"
                          ? "var(--wb-critical)"
                          : i === current
                            ? l.color
                            : "var(--wb-pane)"
                      }
                      stroke={
                        i === current && ttftExceeded && l.key === "ttftP95Ms"
                          ? "var(--wb-critical-ink)"
                          : l.color
                      }
                      strokeWidth={i === current ? 2.2 : 1.65}
                    />
                  ),
                )}
              </g>
            );
          })}
          {slo != null && (
            <g data-slo={slo} fill="var(--wb-critical)">
              <path stroke="var(--wb-critical)" strokeDasharray="5 4" d={`M0 ${primary.y(slo)} H${w}`} />
              <text
                className="wb2-plot-note"
                x={leftSide ? 6 : w - 3}
                textAnchor={leftSide ? "start" : "end"}
                y={primary.y(slo) < 15 ? primary.y(slo) + 13 : primary.y(slo) - 6}
              >
                SLO {fmt(slo, slo % 1 ? 1 : 0)} ms
              </text>
            </g>
          )}
          {series.map((l) => {
            const { y } = l.right ? secondary : primary;
            const v = l.values[current] ?? null;
            if (v === null) return null;
            const py = y(v);
            const placeRightOfCursor = dual && !l.right && leftSide && py < 28 && w - xs[current]! >= 68;
            let ty = Math.max(12, Math.min(h - 6, py + (l.right ? 17 : -9)));
            if (dual && !l.right && py < 28) {
              ty = Math.min(h - 22, py + 20);
            }
            if (!dual && slo != null) {
              const sloY = primary.y(slo);
              if (Math.abs(ty - sloY) < 13) {
                ty = v <= slo ? Math.min(h - 5, py + 15) : Math.max(12, py - 10);
              }
            }
            if (labels.some((n) => Math.abs(n - ty) < 15)) ty += ty < h / 2 ? 16 : -16;
            ty = Math.max(12, Math.min(h - 5, ty));
            labels.push(ty);
            const labelX = placeRightOfCursor ? xs[current]! + 8 : valueX;
            const labelAnchor = placeRightOfCursor ? "start" : leftSide ? "end" : "start";
            const suffix = dual ? (l.right ? " req/s" : " tok/s") : " ms";
            const overSlo = slo != null && l.key === "ttftP95Ms" && v > slo;
            const labelText =
              (lines.length > 1 && !dual ? `${l.name} ` : "") +
              fmt(v, l.right ? 2 : l.key === "ttftP95Ms" ? 0 : 1) +
              suffix +
              (overSlo ? ` (${(v / slo!).toFixed(1)}×)` : "");
            return (
              <g key={l.key}>
                <text
                  fill={overSlo ? "var(--wb-critical-ink)" : l.color}
                  className="wb2-plot-note wb2-plot-halo"
                  fontWeight="700"
                  paintOrder="stroke"
                  stroke="var(--wb-pane)"
                  strokeWidth="3.5"
                  strokeLinejoin="round"
                  x={labelX}
                  y={ty}
                  textAnchor={labelAnchor}
                >
                  {labelText}
                </text>
              </g>
            );
          })}
          {slots.map((s, i) => (
            <text
              key={s}
              x={xs[i]}
              y={h + 17}
              textAnchor="middle"
              fontWeight={x === s ? 750 : 450}
              fill={x === s && ttftExceeded ? "var(--wb-critical-ink)" : undefined}
            >
              {s}
            </text>
          ))}
        </g>
      </svg>
      {showKnee && knee && (
        <div className="wb2-knee-callout" aria-hidden="true">
          <b>
            拐点：{load.kind === "closed" ? `C>${knee.peakSlot}` : `QPS>${knee.peakSlot}`} {knee.label}
          </b>
          <span>{knee.detail}</span>
        </div>
      )}
      {slots.map((s, i) => {
        const hit = hits[i]!;
        return (
          <button
            key={s}
            type="button"
            data-load={s}
            aria-label={`${name} · ${load.kind === "closed" ? "并发" : "QPS"} ${s}`}
            aria-pressed={s === x}
            style={{
              left: `${((left + hit.center) / width) * 100}%`,
              width: `${(hit.width / width) * 100}%`,
            }}
            onClick={() => choose(s)}
          />
        );
      })}
    </div>
  );
});

const THROUGHPUT_LINES: Serie[] = [output, good];
const TTFT_LINES: Serie[] = [ttft];
const TPOT_MIXED_LINES: Serie[] = [tpot, itl];
const TPOT_PD_LINES: Serie[] = [tpot];

function LivePeakKvSpan({
  clockStore,
  src,
  fallbackFact,
}: {
  clockStore?: PlaybackClockStore | undefined;
  src?: WorkbenchPlayableSource | undefined;
  fallbackFact?: RuntimeFactSnapshot | undefined;
}) {
  if (clockStore && src) {
    return <LivePeakKvSubscribed clockStore={clockStore} src={src} />;
  }
  const high = fallbackFact
    ? Math.max(
        0,
        ...fallbackFact.lanes.map((l) => l.resource.usedBlocks / Math.max(1, l.resource.totalBlocks)),
      )
    : 0;
  return <span>当前最高 KV {fmt(high * 100)}%</span>;
}

function LivePeakKvSubscribed({
  clockStore,
  src,
}: {
  clockStore: PlaybackClockStore;
  src: WorkbenchPlayableSource;
}) {
  const snap = usePlaybackClock(clockStore);
  const fact = runtimeFacts(src, snap.clockMs);
  const high = Math.max(
    0,
    ...fact.lanes.map((l) => l.resource.usedBlocks / Math.max(1, l.resource.totalBlocks)),
  );
  return <span>当前最高 KV {fmt(high * 100)}%</span>;
}

export const PerformancePanel = memo(function PerformancePanel({
  report,
  onJump,
  replay,
  fact,
  topology: explicitTopology,
  runId: explicitRunId,
  clockStore,
  src,
  ...plot
}: PlotProps & {
  report: AisBenchPerfReport;
  onJump?: ((jump: EvidenceJump) => void) | undefined;
  replay?: ReplaySource | undefined;
  fact?: RuntimeFactSnapshot | undefined;
  topology?: "pd" | "mixed" | undefined;
  runId?: string | undefined;
  clockStore?: PlaybackClockStore | undefined;
  src?: WorkbenchPlayableSource | undefined;
}) {
  const topology = explicitTopology ?? src?.topology ?? fact?.topology ?? "pd";
  const runId = explicitRunId ?? src?.identity.runId ?? fact?.runId;
  const mixed = topology === "mixed";
  const sloTtft = report.slo?.ttftMs ?? null;
  const attribution = useMemo(() => (src ? summarizeRunTtftAttribution(src, sloTtft) : null), [src, sloTtft]);
  const totals = report.totals;
  const xScale = chartValueSlots(plot.slots, 100).scale;
  const axis = `${plot.load.kind === "closed" ? "并发度 C" : "到达率 QPS"}${xScale === "log2" ? "（log₂ 刻度）" : ""}`;
  const loadLabel = plot.load.kind === "closed" ? `并发 C=${plot.x}` : `${plot.x} QPS`;
  const goodputVal = totals.Goodput.scalar.value;
  const rpsVal = totals.RequestThroughput.scalar.value;
  const goodputLow = goodputVal !== null && rpsVal !== null && rpsVal > 0 && goodputVal < rpsVal * 0.7;

  // Dynamically locate Goodput peak & detect post-peak drop for knee explanation callout.
  const knee = useMemo(() => {
    const readyPoints = plot.slots
      .map((s) => ({ s, g: plot.points[s]?.summary.goodputReqPerSec ?? null }))
      .filter((p): p is { s: number; g: number } => p.g !== null);
    if (readyPoints.length < 4) return null;
    const peak = readyPoints.reduce((a, b) => (b.g > a.g ? b : a), readyPoints[0]!);
    const cur = plot.points[plot.x]?.summary;
    const curGood = cur?.goodputReqPerSec ?? null;
    const curOut = cur?.outputTokPerSec ?? null;
    if (!(peak.g > 0 && curGood !== null && plot.x > peak.s && curGood < peak.g * 0.78)) return null;
    const tpotP95 = report.sampleRows.TPOT.cells.P95.value;
    const tpotOnly =
      (attribution?.exceedingCount ?? 0) === 0 &&
      report.slo?.tpotMs != null &&
      tpotP95 !== null &&
      tpotP95 > report.slo.tpotMs;
    return {
      peakSlot: peak.s,
      curOut,
      curGood,
      drop: true,
      label: tpotOnly
        ? mixed
          ? "混批拉伸超标"
          : "解码满载超标"
        : (attribution?.kneeLabel ?? (mixed ? "混批饱和" : "P 侧排队超标")),
      detail: tpotOnly
        ? "吞吐趋平，单字耗时超标使 Goodput 骤降"
        : (attribution?.kneeDetail ?? "吞吐趋平，排队超标使 Goodput 骤降"),
    };
  }, [
    plot.slots,
    plot.points,
    plot.x,
    report.sampleRows.TPOT.cells.P95.value,
    report.slo?.tpotMs,
    attribution,
    mixed,
  ]);

  return (
    <section className="wb2-performance" data-testid="wb2-performance" data-run={runId}>
      <div className="wb2-table-wrap">
        <div className="wb2-perf-head">
          <h3>AISBench (default_perf) 实时压测摘要</h3>
          <small>{loadLabel}</small>
        </div>
        <ReportTable onJump={onJump} replay={replay} report={report} topology={topology} src={src} />
        <div className="wb2-totals">
          <span>
            Output <b>{fmt(totals.OutputTokenThroughput.scalar.value)}</b> tok/s
          </span>
          <span>
            RPS <b>{fmt(rpsVal, 2)}</b> req/s
          </span>
          <span>
            Goodput <b data-low={goodputLow}>{fmt(goodputVal, 2)}</b> req/s
          </span>
        </div>
        <div className="wb2-totals">
          <LivePeakKvSpan clockStore={clockStore} src={src} fallbackFact={fact} />
          <span>抢占 {totals.Preemptions.scalar.value ?? "—"} 次</span>
          <span>全程 · {report.requestCount} 请求</span>
        </div>
      </div>
      <div className="wb2-throughput">
        <div className="wb2-perf-head">
          <h3>Output Throughput &amp; Goodput @ SLO</h3>
        </div>
        <div className="wb2-units">
          <span>tok/s</span>
          <div className="wb2-plot-legend">
            <span>Output (左轴)</span>
            <span>Goodput (右轴)</span>
          </div>
          <span>req/s</span>
        </div>
        <Plot {...plot} lines={THROUGHPUT_LINES} name="throughput" knee={knee} />
        <span className="wb2-axis-title">{axis}</span>
      </div>
      <div className="wb2-latency">
        <div className="wb2-perf-head">
          <h3>TTFT {mixed ? "/ ITL " : ""}&amp; TPOT P95 延迟拐点曲线</h3>
          <small>SLO 判定</small>
        </div>
        <b>TTFT P95 · ms</b>
        <Plot {...plot} lines={TTFT_LINES} name="ttft" slo={plot.load.slo.ttftMs} />
        <b>{mixed ? "ITL P95 & " : ""}TPOT P95 · ms/tok</b>
        <Plot
          {...plot}
          lines={mixed ? TPOT_MIXED_LINES : TPOT_PD_LINES}
          name="tpot"
          slo={plot.load.slo.tpotMs}
        />
        <span className="wb2-axis-title">{axis}</span>
      </div>
    </section>
  );
});
