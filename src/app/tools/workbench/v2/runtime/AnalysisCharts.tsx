import "../../../../../design/workbench-v2-charts.css";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { RuntimeLoad } from "@/sim/pareto/a3/workbenchSnapshots";
import type { SweepPointSummary } from "@/sim/pareto/a3/workbenchV25Contracts";
import {
  buildParetoDataset,
  buildParetoSvgLayout,
  PARETO_UNIT_ORDER,
  PARETO_UNIT_SPECS,
  type ParetoDataset,
  type ParetoRawPointInput,
  type ParetoThroughputUnit,
} from "@/viz2d/workbench/v2/paretoGeometry";
import {
  annotationBands,
  chartScale,
  chartValueSlots,
  metricPath,
  placeAnnotations,
  slotHitRegions,
} from "@/viz2d/workbench/v2/performanceGeometry";
import { fmt, percent } from "./AnalysisReport";
import type { Sweep } from "./AnalysisStage";
import { usePlotBounds } from "./usePlotBounds";
import type { ReplaySource } from "./useRuntimeSweep";

interface ChartProps {
  left: Sweep;
  right: Sweep | null;
  load: RuntimeLoad;
  choose: (x: number) => void;
}
type Metric = keyof SweepPointSummary;
const plans = [
  {
    name: "throughput",
    title: "Output Throughput（左轴 tok/s）& Request Goodput @ SLO（右轴 req/s）",
    keys: ["outputTokPerSec", "goodputReqPerSec"],
  },
  { name: "ttft", title: "TTFT P95 (ms)", keys: ["ttftP95Ms"] },
  { name: "tpot", title: "TPOT / ITL P95 (ms/tok)", keys: ["tpotP95Ms", "itlP95Ms"] },
] as const;

function Plot({
  left,
  right,
  load,
  choose,
  name,
  title,
  keys,
}: ChartProps & { name: string; title: string; keys: readonly Metric[] }) {
  const { slots, x } = left;
  const dual = name === "throughput";
  const slo = dual ? null : name === "ttft" ? load.slo.ttftMs : load.slo.tpotMs;
  const rows = [left, ...(right ? [right] : [])].flatMap((s, i) =>
    keys.map((key) => ({
      key,
      side: i ? "B" : "A",
      secondary: key === "goodputReqPerSec",
      itl: key === "itlP95Ms",
      color: i ? "var(--wb5-teal)" : "var(--wb-curve)",
      values: slots.map((v) => s.points[v]?.summary[key] ?? null),
    })),
  );
  const { holder, width: view, height, font, measure } = usePlotBounds();
  const h = Math.max(1, height - 32),
    l = 56,
    w = Math.max(60, view - l - (dual ? 45 : 14));
  const scales = (inset: number) => {
    const span = h - 2 * inset;
    const steps = Math.max(1, Math.min(dual ? 4 : 3, Math.floor(span / (font + 5))));
    const axis = (values: (number | null)[]) => {
      const scale = chartScale(values, span, steps);
      return { ticks: scale.ticks, y: (v: number) => inset + scale.y(v) };
    };
    return {
      primary: axis([...rows.filter((r) => !r.secondary).flatMap((r) => r.values), slo]),
      secondary: axis(rows.filter((r) => r.secondary).flatMap((r) => r.values)),
    };
  };
  const full = scales(0);
  const slotted = chartValueSlots(slots, Math.max(1, w - 32));
  const xs = slotted.xs.map((v) => v + 16);
  const hits = slotHitRegions(xs, 0, w);
  const cur = slots.indexOf(x),
    at = xs[cur]!;
  const labels = rows.flatMap((r, i) => {
    const v = r.values[cur];
    if (v == null || r.itl) return [];
    const text = `${right ? `${r.side} · ` : ""}${fmt(v, r.secondary ? 2 : 1)} ${dual ? (r.secondary ? "req/s" : "tok/s") : "ms"}`;
    return [
      {
        ...r,
        i,
        v,
        text,
        y: (r.secondary ? full.secondary : full.primary).y(v),
        width: Math.ceil(measure(text)) + 10,
        left: right ? r.side === "A" : r.secondary,
      },
    ];
  });
  const curves = rows.map((r) =>
    r.values.flatMap((v, i) =>
      v == null ? [] : [{ x: xs[i]!, y: (r.secondary ? full.secondary : full.primary).y(v) }],
    ),
  );
  if (slo != null)
    curves.push([
      { x: 0, y: full.primary.y(slo) },
      { x: w, y: full.primary.y(slo) },
    ]);
  const line = Math.ceil(font) + 5;
  const candidates = placeAnnotations({ width: w, height: h }, at, labels, line, curves);
  // Near an axis three or four labels can land on the same side. If their
  // vertical order reverses, leaders would cross even with disjoint boxes.
  const reversed = candidates?.some((a, i) =>
    candidates.some((b, j) => a.x < at === b.x < at && (a.y - b.y) * (labels[i]!.y - labels[j]!.y) < 0),
  );
  const free = reversed ? null : candidates;
  const inset = free ? 0 : Math.min(line + 3, h / 4);
  const boxes = free ?? annotationBands(w, h, at, labels, line);
  const { primary, secondary } = free ? full : scales(inset);
  return (
    <div
      className="wb5-plot"
      data-testid={`wb5-${name}`}
      data-ready={slots.filter((x) => left.points[x] && (!right || right.points[x])).length}
      data-axis={load.kind}
      data-x-scale={slotted.scale}
      data-x={x}
    >
      <b>
        {title}
        {slo != null && <span className="wb5-slo">SLO {fmt(slo)} ms</span>}
      </b>
      <div ref={holder}>
        <svg viewBox={`0 0 ${view} ${height}`} preserveAspectRatio="none" role="img" aria-label={title}>
          <g transform={`translate(${l} 10)`}>
            {primary.ticks.map((v) => (
              <g key={v} transform={`translate(0 ${primary.y(v)})`}>
                <path d={`M0 0H${w}`} stroke="var(--wb-grid)" />
                <text textAnchor="end" x="-8" y="4">
                  {fmt(v, 2)}
                </text>
              </g>
            ))}
            {dual &&
              secondary.ticks.map((v) => (
                <text key={v} x={w + 7} y={secondary.y(v) + 4}>
                  {fmt(v, 3)}
                </text>
              ))}
            <path d={`M0 ${inset}V${h - inset}H${w}${dual ? `V${inset}` : ""}`} stroke="var(--wb-stroke)" />
            <path d={`M${at} ${inset}V${h - inset}`} stroke="var(--color-ink-muted)" strokeDasharray="2 3" />
            {rows.map((r) => {
              const scale = r.secondary ? secondary : primary;
              return (
                <g
                  key={r.key + r.side}
                  data-series={r.key}
                  data-side={r.side}
                  stroke={r.color}
                  opacity={r.side === "A" && right?.points?.[x] ? 0.81 : 1}
                >
                  <path
                    d={metricPath(xs, r.values, scale.y)}
                    strokeWidth={r.secondary || r.itl ? 1.8 : r.side === "A" ? 2.2 : 2.6}
                    strokeDasharray={r.secondary ? "7 4" : r.itl ? "2 4" : undefined}
                  />
                  {r.values.map((v, i) =>
                    v == null ? null : (
                      <circle
                        key={slots[i]}
                        cx={xs[i]}
                        cy={scale.y(v)}
                        data-selected={i === cur}
                        r={i === cur ? 4.5 : r.itl ? 1.8 : 3.2}
                        fill="var(--wb5-sheet)"
                        strokeWidth="1.6"
                      />
                    ),
                  )}
                </g>
              );
            })}
            {slo != null && (
              <g data-slo={slo} transform={`translate(0 ${primary.y(slo)})`}>
                <path d={`M0 0H${w}`} stroke="var(--wb-critical)" strokeDasharray="6 4" strokeWidth="1.4" />
              </g>
            )}
            {labels.map((r, i) => {
              const box = boxes[i]!;
              const anchor = (r.secondary ? secondary : primary).y(r.v);
              const tip = Math.max(box.x, Math.min(box.x + box.width, at));
              const { x, y, width, height } = box,
                cy = y + height / 2;
              return (
                <g data-annotation={r.key} data-side={r.side} key={r.i}>
                  <path d={`M${at} ${anchor}L${tip} ${cy}`} stroke={r.color} strokeWidth=".9" />
                  <rect
                    fill="var(--wb5-sheet)"
                    fillOpacity=".96"
                    stroke="var(--wb-rule)"
                    strokeWidth="0.75"
                    rx="3"
                    x={x}
                    y={y}
                    height={height}
                    width={width}
                  />
                  <text
                    className="wb5-halo"
                    textAnchor="middle"
                    x={x + width / 2}
                    y={cy + font * 0.34}
                    style={{ fill: r.color }}
                  >
                    {r.text}
                  </text>
                </g>
              );
            })}
            {xs.map((v, i) => (
              <text key={slots[i]} textAnchor="middle" x={v} y={h + 18} fontWeight={i === cur ? 800 : 450}>
                {+slots[i]!.toFixed(3)}
              </text>
            ))}
          </g>
        </svg>
        {slots.map((v, i) => {
          const hit = hits[i]!;
          return (
            <button
              type="button"
              key={v}
              aria-label={`${name} · ${load.kind === "closed" ? "C" : "QPS"}=${v}`}
              aria-pressed={x === v}
              data-point={v}
              style={{
                left: `${(100 * (l + hit.center)) / view}%`,
                width: `${(100 * hit.width) / view}%`,
              }}
              title={rows.map((r) => `${r.side} · ${r.key} ${fmt(r.values[i] ?? null, 3)}`).join("\n")}
              onClick={() => choose(v)}
            />
          );
        })}
      </div>
    </div>
  );
}
export function summarizeTradeoff(a: ReplaySource, b: ReplaySource) {
  const l = a.report,
    r = b.report;
  const cost = (["TTFT", "TPOT", "ITL", "E2EL"] as const).map((key) => {
    const l99 = l.sampleRows[key].cells.P99.value;
    const r99 = r.sampleRows[key].cells.P99.value;
    return {
      key,
      l99,
      r99,
      tail: percent(l99, r99),
      p95: percent(l.sampleRows[key].cells.P95.value, r.sampleRows[key].cells.P95.value),
      missingTail: l99 === null || r99 === null,
      zeroBaseRise: l99 === 0 && r99 !== null && r99 > 0,
    };
  });
  const tail = cost.find((c) => c.tail !== null && c.tail > 0);
  const zeroRise = cost.find((c) => c.zeroBaseRise);
  const validTails = cost.filter((c) => !c.missingTail);
  const missingTails = cost.filter((c) => c.missingTail);
  const gain = cost.find((c) => c.p95 !== null && c.p95 < 0);
  const throughput = percent(
    l.totals.OutputTokenThroughput.scalar.value,
    r.totals.OutputTokenThroughput.scalar.value,
  );
  const heading = gain
    ? `${gain.key} P95 降低 ${fmt(-gain.p95!)}%`
    : throughput !== null && throughput > 0
      ? `吞吐提高 ${fmt(throughput)}%`
      : "请核对各项 SLO";
  const tailNote = tail
    ? `，${tail.key} P99 上升 ${fmt(tail.tail!)}%。请核对退化请求与长文档占比。`
    : zeroRise
      ? `，${zeroRise.key} P99 由 0 ms 升至 ${fmt(zeroRise.r99!)} ms。请核对退化请求与长文档占比。`
      : validTails.length === 0
        ? "。当前样本缺少 P99 尾时延数据，无法判定尾时延变化。"
        : missingTails.length > 0
          ? `。已采集指标（${validTails.map((c) => c.key).join("/")}）的 P99 未见上升，但 ${missingTails.map((c) => c.key).join("/")} 缺少 P99 数据，请补充核对。`
          : "。当前样本的时延 P99 未见上升。";
  return heading + tailNote;
}
export interface LiveParetoExportExtras {
  readonly paretoDataset: ParetoDataset;
  readonly paretoUnit: ParetoThroughputUnit;
  readonly paretoSloTpotMs: number | null;
}

export function AnalysisCharts({
  a,
  b,
  nameA,
  nameB,
  paretoUnit,
  onParetoUnitChange,
  onParetoExportChange,
  ...props
}: ChartProps & {
  a: ReplaySource;
  b: ReplaySource | null;
  nameA: string;
  nameB: string;
  paretoUnit?: ParetoThroughputUnit;
  onParetoUnitChange?: (unit: ParetoThroughputUnit) => void;
  onParetoExportChange?: (extras: LiveParetoExportExtras) => void;
}) {
  const xScale = chartValueSlots(props.left.slots, 100).scale;
  return (
    <section className="wb5-charts">
      <div className="wb5-legend">
        <span>━○━　{b ? `基准 A · ${nameA}` : "推演估算"}</span>
        {b && <b>━○━　实验 B · {nameB}</b>}
        <span>┄┄ Goodput</span>
        <span>··· ITL</span>
        <span>
          {props.load.kind === "closed" ? "并发 C" : "QPS"}={+props.left.x.toFixed(3)}
          {xScale === "log2" ? "（log₂ 刻度）" : ""}
        </span>
      </div>
      <ParetoFrontierPanel
        a={a}
        b={b}
        nameA={nameA}
        nameB={nameB}
        {...(paretoUnit !== undefined ? { controlledUnit: paretoUnit } : {})}
        {...(onParetoUnitChange ? { onUnitChange: onParetoUnitChange } : {})}
        {...(onParetoExportChange ? { onParetoExportChange } : {})}
        {...props}
      />
      {plans.map((p) => (
        <Plot key={p.name} {...props} {...p} />
      ))}
      <div className="wb5-advice" data-testid="wb5-tradeoff">
        {b ? `工程取舍　${summarizeTradeoff(a, b)}` : "点击曲线上的负载点，联动查看对应的全程压测报告。"}
      </div>
    </section>
  );
}

function fmtSigned(v: number, digits = 1): string {
  const abs = Math.abs(v).toFixed(digits);
  if (Math.abs(v) < 0.05) return `0.${"0".repeat(digits)}`;
  return v > 0 ? `+${abs}` : `−${abs}`;
}

function ParetoFrontierPanel({
  left,
  right,
  load,
  choose,
  a,
  b,
  nameA,
  nameB,
  controlledUnit,
  onUnitChange,
  onParetoExportChange,
}: ChartProps & {
  a: ReplaySource;
  b: ReplaySource | null;
  nameA: string;
  nameB: string;
  controlledUnit?: ParetoThroughputUnit;
  onUnitChange?: (unit: ParetoThroughputUnit) => void;
  onParetoExportChange?: (extras: LiveParetoExportExtras) => void;
}) {
  const hatchId = useId();
  const canvasRef = useRef<HTMLDivElement>(null);
  const [svgSize, setSvgSize] = useState({ width: 520, height: 214 });
  const [internalUnit, setInternalUnit] = useState<ParetoThroughputUnit>("chip");
  const unit = controlledUnit ?? internalUnit;
  const setUnit = (next: ParetoThroughputUnit) => {
    setInternalUnit(next);
    onUnitChange?.(next);
  };
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const w = entry?.contentRect.width ?? 0;
      const h = entry?.contentRect.height ?? 0;
      if (w >= 240 && h >= 140) setSvgSize({ width: w, height: h });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const baseSloMs = load.slo.tpotMs;
  const [sloOverride, setSloOverride] = useState<{
    readonly base: number | null;
    readonly value: number;
  } | null>(null);
  const sloOverrideMs = sloOverride && sloOverride.base === baseSloMs ? sloOverride.value : null;
  const effectiveSloMs: number | null = sloOverrideMs ?? baseSloMs;

  const hwA = useMemo(
    () => ({
      chips: Math.max(1, a.src.deployment.hardware.totalPhysicalCards),
      dies: Math.max(1, a.src.deployment.hardware.totalRanks),
    }),
    [a.src.deployment.hardware.totalPhysicalCards, a.src.deployment.hardware.totalRanks],
  );
  const hwB = useMemo(
    () =>
      b
        ? {
            chips: Math.max(1, b.src.deployment.hardware.totalPhysicalCards),
            dies: Math.max(1, b.src.deployment.hardware.totalRanks),
          }
        : hwA,
    [b, hwA],
  );

  const rightPoints = right?.points;
  const canBootA = a.src.deployment.canBoot;
  const canBootB = b?.src.deployment.canBoot ?? true;
  const dataset = useMemo(() => {
    const inputs: ParetoRawPointInput[] = [];
    const prefix = load.kind === "closed" ? "C=" : "QPS=";
    const isSummarySloMet = (
      summary: {
        readonly outputTokPerSec: number | null;
        readonly goodputReqPerSec: number | null;
        readonly ttftP95Ms: number | null;
        readonly tpotP95Ms: number | null;
        readonly e2elP95Ms?: number | null;
        readonly maxItlMs?: number | null;
      },
      canBoot: boolean,
    ): boolean => {
      if (!canBoot || summary.outputTokPerSec === null) return false;
      if (load.slo.ttftMs !== null && (summary.ttftP95Ms ?? Infinity) > load.slo.ttftMs) return false;
      if (effectiveSloMs !== null && (summary.tpotP95Ms ?? Infinity) > effectiveSloMs) return false;
      if (
        load.slo.e2elMs !== null &&
        summary.e2elP95Ms !== undefined &&
        (summary.e2elP95Ms ?? Infinity) > load.slo.e2elMs
      ) {
        return false;
      }
      if (
        load.slo.maxItlMs !== null &&
        summary.maxItlMs !== undefined &&
        (summary.maxItlMs ?? Infinity) > load.slo.maxItlMs
      ) {
        return false;
      }
      if (summary.goodputReqPerSec !== null && summary.goodputReqPerSec <= 0) return false;
      return true;
    };
    for (const slot of left.slots) {
      const slotLabel = `${prefix}${+slot.toFixed(3)}`;
      const ptA = left.points[slot];
      if (ptA) {
        inputs.push({
          side: "A",
          slotValue: slot,
          slotLabel,
          summary: ptA.summary,
          hardware: hwA,
          selected: slot === left.x,
          canBoot: canBootA,
          sloMet: isSummarySloMet(ptA.summary, canBootA),
        });
      }
      if (rightPoints && b) {
        const ptB = rightPoints[slot];
        if (ptB) {
          inputs.push({
            side: "B",
            slotValue: slot,
            slotLabel,
            summary: ptB.summary,
            hardware: hwB,
            selected: slot === left.x,
            canBoot: canBootB,
            sloMet: isSummarySloMet(ptB.summary, canBootB),
          });
        }
      }
    }
    return buildParetoDataset({ inputs, unit, sloTpotMs: effectiveSloMs });
  }, [
    left.slots,
    left.points,
    left.x,
    rightPoints,
    b,
    canBootA,
    canBootB,
    load.kind,
    load.slo,
    hwA,
    hwB,
    unit,
    effectiveSloMs,
  ]);

  useEffect(() => {
    onParetoExportChange?.({
      paretoDataset: dataset,
      paretoUnit: unit,
      paretoSloTpotMs: effectiveSloMs,
    });
  }, [dataset, unit, effectiveSloMs, onParetoExportChange]);

  const sliderMaxMs = useMemo(() => {
    const maxObserved = Math.max(effectiveSloMs ?? 50, ...dataset.points.map((p) => p.tpotP95Ms));
    return Math.max(150, Math.min(500, Math.ceil((maxObserved * 1.15) / 10) * 10));
  }, [dataset.points, effectiveSloMs]);

  const layout = useMemo(
    () =>
      buildParetoSvgLayout(dataset, {
        width: svgSize.width,
        height: svgSize.height,
      }),
    [dataset, svgSize.width, svgSize.height],
  );

  const hoveredPoint = useMemo(
    () => (hoveredId ? (dataset.points.find((p) => p.id === hoveredId) ?? null) : null),
    [dataset.points, hoveredId],
  );

  const disp = dataset.displacement;
  const vectorTone =
    disp?.sloTransition === "entered-feasible" || disp?.verdict === "dominates"
      ? "good"
      : disp?.sloTransition === "exited-feasible" || disp?.verdict === "regresses"
        ? "warn"
        : "tradeoff";

  return (
    <div
      className="wb5-pareto"
      data-testid="wb5-pareto"
      data-unit={unit}
      data-slo-ms={effectiveSloMs ?? "none"}
      data-feasible-a={dataset.feasibleCountA}
      data-feasible-b={dataset.feasibleCountB}
    >
      <div className="wb5-pareto-head">
        <div className="wb5-pareto-title">
          <b>SLO 约束离散 Pareto 前沿</b>
          <span className="wb5-pareto-sub">
            {dataset.unitSpec.shortLabel} vs 1000/TPOT P95 · {hwA.chips} 卡 / {hwA.dies} Die
          </span>
        </div>
        <div className="wb5-pareto-controls">
          <fieldset className="wb5-pareto-units" aria-label="吞吐归一化单位" data-testid="wb5-pareto-unit">
            {PARETO_UNIT_ORDER.map((u) => (
              <button
                key={u}
                type="button"
                aria-pressed={unit === u}
                data-unit-opt={u}
                onClick={() => setUnit(u)}
              >
                {PARETO_UNIT_SPECS[u].shortLabel}
              </button>
            ))}
          </fieldset>
          <label className="wb5-pareto-slo-ctl" data-testid="wb5-pareto-slo">
            <span>TPOT SLO</span>
            <input
              type="range"
              aria-label="调整 TPOT SLO 门槛 (ms)"
              min={15}
              max={sliderMaxMs}
              step={5}
              value={Math.min(sliderMaxMs, Math.max(15, Math.round(effectiveSloMs ?? 50)))}
              onChange={(e) => setSloOverride({ base: baseSloMs, value: Number(e.target.value) })}
            />
            <strong>
              {effectiveSloMs === null
                ? "未设限"
                : effectiveSloMs <= 0
                  ? "≤0ms (不可达)"
                  : `≤${Math.round(effectiveSloMs)}ms (${(1000 / Math.max(1, effectiveSloMs)).toFixed(1)} tok/s/u)`}
            </strong>
            {sloOverrideMs !== null && (
              <button type="button" className="wb5-pareto-slo-reset" onClick={() => setSloOverride(null)}>
                复位
              </button>
            )}
          </label>
        </div>
      </div>

      <div className="wb5-pareto-canvas" ref={canvasRef}>
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          data-testid="wb5-pareto-svg"
          role="img"
          aria-label={`SLO 约束离散 Pareto 前沿：横轴交互速度 tok/s/user，纵轴 ${dataset.unitSpec.axisLabel}`}
        >
          <defs>
            <pattern
              id={hatchId}
              width="8"
              height="8"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="8"
                stroke="var(--wb-critical)"
                strokeOpacity="0.22"
                strokeWidth="2"
              />
            </pattern>
          </defs>
          {layout.infeasibleRect && (
            <g data-testid="wb5-pareto-infeasible">
              <rect
                x={layout.infeasibleRect.x}
                y={layout.infeasibleRect.y}
                width={layout.infeasibleRect.width}
                height={layout.infeasibleRect.height}
                fill="var(--wb-critical-wash)"
                fillOpacity="0.58"
              />
              <rect
                x={layout.infeasibleRect.x}
                y={layout.infeasibleRect.y}
                width={layout.infeasibleRect.width}
                height={layout.infeasibleRect.height}
                fill={`url(#${hatchId})`}
              />
              {layout.infeasibleRect.width >= 88 && (
                <text
                  className="wb-pr-halo"
                  x={layout.infeasibleRect.x + 8}
                  y={layout.infeasibleRect.y + layout.infeasibleRect.height - 8}
                  fill="var(--wb-critical-ink)"
                >
                  SLO 不达标区
                </text>
              )}
            </g>
          )}
          {layout.yTicks.map((t) => (
            <g key={`py-${t.value}`}>
              <line
                className="wb-pr-grid"
                x1={layout.plot.x}
                x2={layout.plot.x + layout.plot.width}
                y1={t.pos}
                y2={t.pos}
              />
              <text className="wb-pr-tick" x={layout.plot.x - 6} y={t.pos + 4} textAnchor="end">
                {t.label}
              </text>
            </g>
          ))}
          {layout.xTicks.map((t) => (
            <g key={`px-${t.value}`}>
              <line
                className="wb-pr-grid"
                x1={t.pos}
                x2={t.pos}
                y1={layout.plot.y}
                y2={layout.plot.y + layout.plot.height}
              />
              <text
                className="wb-pr-tick"
                x={t.pos}
                y={layout.plot.y + layout.plot.height + 15}
                textAnchor="middle"
              >
                {t.label}
              </text>
            </g>
          ))}
          <path
            className="wb-pr-axis"
            fill="none"
            d={`M${layout.plot.x} ${layout.plot.y}V${layout.plot.y + layout.plot.height}H${layout.plot.x + layout.plot.width}`}
          />
          {layout.sloGateX !== null && effectiveSloMs !== null && effectiveSloMs > 0 && (
            <g data-testid="wb5-pareto-gate">
              <line
                className="wb-pr-slo-line"
                x1={layout.sloGateX}
                x2={layout.sloGateX}
                y1={layout.plot.y}
                y2={layout.plot.y + layout.plot.height}
              />
              <text
                className="wb-pr-halo"
                x={layout.plot.x + layout.plot.width}
                y={14}
                textAnchor="end"
                fill="var(--wb-critical-ink)"
              >
                ┆ SLO ≥{(1000 / Math.max(1, effectiveSloMs)).toFixed(1)} tok/s/u
              </text>
            </g>
          )}
          {b && layout.combinedFrontierPath && (
            <path className="wb-pr-hull-combined" d={layout.combinedFrontierPath} />
          )}
          {layout.frontierPathA && (
            <path
              className={b ? "wb-pr-hull-a" : "wb-pr-hull-single"}
              data-testid="wb5-pareto-hull-a"
              d={layout.frontierPathA}
            />
          )}
          {b && layout.frontierPathB && (
            <path className="wb-pr-hull-b" data-testid="wb5-pareto-hull-b" d={layout.frontierPathB} />
          )}
          {layout.vector && layout.vector.shaftPath && (
            <g
              className="wb-pr-vector"
              data-testid="wb5-pareto-arrow"
              data-verdict={layout.vector.displacement.verdict}
              data-slo-transition={layout.vector.displacement.sloTransition}
            >
              <path className="wb-pr-vector-halo" d={layout.vector.shaftPath} />
              <path className="wb-pr-vector-shaft" d={layout.vector.shaftPath} />
              {layout.vector.headPath && <path className="wb-pr-vector-head" d={layout.vector.headPath} />}
            </g>
          )}
          {layout.points.map(({ point, x, y }) => {
            const color = point.side === "B" ? "var(--wb5-teal)" : "var(--wb-curve)";
            const isFrontier = b ? point.onCombinedFrontier : point.onSideFrontier;
            const r = point.selected ? 5.2 : isFrontier ? 4.4 : 3.4;
            return (
              <g
                key={point.id}
                className="wb-pr-dot"
                data-feasible={point.feasible}
                data-frontier={isFrontier}
                data-selected={point.selected}
              >
                {point.selected && (
                  <circle
                    cx={x}
                    cy={y}
                    r={r + 3.4}
                    fill="none"
                    stroke="var(--color-accent)"
                    strokeWidth="1.6"
                  />
                )}
                <circle
                  cx={x}
                  cy={y}
                  r={r}
                  fill={point.feasible ? color : "var(--wb-paper)"}
                  fillOpacity={point.feasible ? (isFrontier || point.selected ? 1 : 0.72) : 0.95}
                  stroke={point.selected ? "var(--wb-paper)" : color}
                  strokeWidth={point.feasible ? 1.5 : 1.6}
                  strokeDasharray={point.feasible ? undefined : "2.5 2"}
                />
                {b &&
                  point.selected &&
                  (() => {
                    const vec = layout.vector;
                    let lx = point.side === "A" ? x - 11 : x + 11;
                    let ly = y - 8;
                    let anchor: "start" | "end" | "middle" = point.side === "A" ? "end" : "start";
                    if (vec && vec.lengthPx >= 4) {
                      const ux = (vec.x2 - vec.x1) / vec.lengthPx;
                      const uy = (vec.y2 - vec.y1) / vec.lengthPx;
                      const dir = point.side === "A" ? -1 : 1;
                      lx = x + dir * ux * 13;
                      ly = y + dir * uy * 13 + 4;
                      anchor = dir * ux >= 0.25 ? "start" : dir * ux <= -0.25 ? "end" : "middle";
                    }
                    lx = Math.max(layout.plot.x + 12, Math.min(layout.plot.x + layout.plot.width - 12, lx));
                    ly = Math.max(layout.plot.y + 15, Math.min(layout.plot.y + layout.plot.height - 6, ly));
                    return (
                      <text className="wb-pr-halo" x={lx} y={ly} textAnchor={anchor} fill={color}>
                        {point.side}
                      </text>
                    );
                  })()}
              </g>
            );
          })}
          <text
            className="wb-pr-tick"
            x={layout.plot.x + layout.plot.width / 2}
            y={layout.height - 4}
            textAnchor="middle"
          >
            交互速度 X = 1000 / TPOT P95 (tok/s/user) →
          </text>
          <text className="wb-pr-tick" x={layout.plot.x} y={14} textAnchor="start">
            ↑ {dataset.unitSpec.shortLabel}
          </text>
        </svg>
        {layout.points.map(({ point, x, y }) => {
          const isFrontier = b ? point.onCombinedFrontier : point.onSideFrontier;
          return (
            <button
              key={`hit-${point.id}`}
              type="button"
              className="wb5-pr-hit"
              data-testid={`wb5-pareto-pt-${point.id}`}
              data-feasible={point.feasible}
              data-frontier={isFrontier}
              data-selected={point.selected}
              aria-label={`${point.side} · ${point.slotLabel} · 交互 ${point.interactivityTokPerSecUser.toFixed(1)} tok/s/user · 吞吐 ${fmt(point.throughput, 1)} ${dataset.unitSpec.shortLabel}`}
              style={{
                left: `${(100 * x) / layout.width}%`,
                top: `${(100 * y) / layout.height}%`,
              }}
              onMouseEnter={() => setHoveredId(point.id)}
              onMouseLeave={() => setHoveredId(null)}
              onFocus={() => setHoveredId(point.id)}
              onBlur={() => setHoveredId(null)}
              onClick={() => choose(point.slotValue)}
            />
          );
        })}
      </div>

      <div className="wb5-pareto-footer" data-testid="wb5-pareto-vector">
        {hoveredPoint ? (
          <div className="wb5-pareto-vector-strip">
            <b>
              {hoveredPoint.side === "A" ? (b ? `A (${nameA})` : "当前方案") : `B (${nameB})`} ·{" "}
              {hoveredPoint.slotLabel}
            </b>
            <span>
              交互 <b>{hoveredPoint.interactivityTokPerSecUser.toFixed(1)} tok/s/u</b> (TPOT{" "}
              {hoveredPoint.tpotP95Ms.toFixed(1)} ms)
            </span>
            <span>
              吞吐{" "}
              <b>
                {fmt(hoveredPoint.throughput, 1)} {dataset.unitSpec.shortLabel}
              </b>
            </span>
            <span className="wb5-pareto-badge" data-tone={hoveredPoint.feasible ? "good" : "warn"}>
              {hoveredPoint.feasible
                ? hoveredPoint.onCombinedFrontier
                  ? "SLO 达标 · Pareto 前沿"
                  : "SLO 达标"
                : "超出 TPOT SLO"}
            </span>
          </div>
        ) : disp ? (
          <div className="wb5-pareto-vector-strip">
            <b>A → B ({disp.from.slotLabel})</b>
            <span>
              交互 {fmtSigned(disp.deltaInteractivity, 1)} tok/s/u
              {disp.deltaInteractivityPct !== null ? ` (${fmtSigned(disp.deltaInteractivityPct, 1)}%)` : ""}
            </span>
            <span>
              吞吐 {fmtSigned(disp.deltaThroughput, 1)} {dataset.unitSpec.shortLabel}
              {disp.deltaThroughputPct !== null ? ` (${fmtSigned(disp.deltaThroughputPct, 1)}%)` : ""}
            </span>
            <span className="wb5-pareto-badge" data-tone={vectorTone}>
              {disp.verdictLabel} · {disp.sloLabel}
            </span>
          </div>
        ) : (
          <div className="wb5-pareto-vector-strip">
            <span>
              可行点 {dataset.feasibleCountA}/{dataset.pointsA.length} · 离散前沿 {dataset.frontierA.length}{" "}
              点
            </span>
            <span>悬停查看单点读数，点击切换对应负载槽；开启 A/B 对比可显示 A → B 位移矢量。</span>
          </div>
        )}
      </div>
    </div>
  );
}
