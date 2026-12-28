import type { RuntimeLoad } from "@/sim/pareto/a3/workbenchSnapshots";
import type { SweepPointSummary } from "@/sim/pareto/a3/workbenchV25Contracts";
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
export function AnalysisCharts({
  a,
  b,
  nameA,
  nameB,
  ...props
}: ChartProps & { a: ReplaySource; b: ReplaySource | null; nameA: string; nameB: string }) {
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
      {plans.map((p) => (
        <Plot key={p.name} {...props} {...p} />
      ))}
      <div className="wb5-advice" data-testid="wb5-tradeoff">
        {b ? `工程取舍　${summarizeTradeoff(a, b)}` : "点击曲线上的负载点，联动查看对应的全程压测报告。"}
      </div>
    </section>
  );
}
