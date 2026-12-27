import "../../../../../design/workbench-v2-trace.css";
import { ChevronRight, Crosshair, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  type RequestMetrics,
  type RequestSegment,
  requestMetrics,
  samplePosition,
} from "@/sim/pareto/a3/workbenchRequestMetrics";
import type { RuntimeLoad } from "@/sim/pareto/a3/workbenchSnapshots";
import { createPlayableSourceFromSummary } from "@/sim/pareto/a3/workbenchV2Query";
import { ganttGeometry, placeLeaders, TRACK_HEIGHT } from "@/viz2d/workbench/v2/ganttGeometry";
import { num, tag } from "./RuntimeDetails";
import type { ReplaySource } from "./useRuntimeSweep";

const ms = (v: number) => `${v.toLocaleString("en-US", { maximumFractionDigits: v < 10 ? 2 : 1 })} ms`;
const secs = (v: number) => `${(v / 1000).toFixed(2)} s`;
const pct = (x: number) => `${100 * x}%`;
const cyan = "var(--wb-teal)";

export function TraceStrip({ trace, exit }: { trace: RequestMetrics; exit: () => void }) {
  const r = trace.request;
  return (
    <div className="wb3-strip" data-testid="wb3-strip">
      <Crosshair size={18} />
      <b>当前追踪请求 {tag(r.id)}</b>（输入 {num(r.inputTokens)} tok / 输出 {num(r.outputTokens)} tok）
      <span>全程路径 · 队列与槽位保留当前帧</span>
      <button className="wb2-focus wb2-plain" type="button" onClick={exit}>
        <X size={15} />
        退出单请求追踪
      </button>
    </div>
  );
}

export function useBaseline(replay: ReplaySource, m: RequestMetrics) {
  const [state, set] = useState<RequestMetrics | string | null>(null);
  useEffect(() => {
    const { client, series, src } = replay;
    const id = m.request.id;
    let stale = false;
    const job = series.jobs[id]!;
    void client
      .runIsolatedSingleRequest({
        deployment: series.deployment,
        jobs: series.jobs,
        experimentId: series.experimentId,
        side: series.side,
        sourceRunId: src.identity.runId,
        sourceReqId: id,
        sourceKey: job.sourceKey,
        seed: series.seed,
        slo: series.slo,
        acceptTightBudgetRisk: !!series.acceptTightBudgetRisk,
      })
      .then(({ hydrated }) => {
        try {
          if (stale) return;
          const isolated = createPlayableSourceFromSummary(hydrated.summary, hydrated.bundle);
          const r = isolated.requests[0];
          if (!r || r.inputTokens !== m.request.inputTokens || r.outputTokens !== m.request.outputTokens)
            throw new Error("对照请求不匹配");
          set(requestMetrics(isolated, r));
        } finally {
          if (!client.isDisposed()) client.releasePoint(hydrated.pointId);
        }
      })
      .catch((e: Error) => {
        if (!stale) set(e.message);
      });
    return () => {
      stale = true;
    };
  }, [replay, m]);
  return state;
}

interface Track {
  label: string;
  metrics: RequestMetrics;
}
function bracePath(a: number, b: number, y: number) {
  const w = b - a,
    r = Math.min(5, w / 4),
    mid = (a + b) / 2;
  return `M${a} ${y} q0 ${r} ${r} ${r} H${mid - r} l${r} ${r} l${r} ${-r} H${b - r} q${r} 0 ${r} ${-r}`;
}
function labelWidth(s: string) {
  return [...s].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? 14 : 7.6), 12);
}
function segmentLabel(s: RequestSegment) {
  return `${s.label} ${ms(s.ms)}`;
}

/** Both inputs are independent timed requests. A/B can replace the idle track
 * without changing the scale or the lower track's client metric brackets. */
export function RequestComparisonTracks({
  reference,
  comparison,
  active,
  pending,
  onPeak,
}: {
  reference: Track | null;
  comparison?: Track;
  active: Track;
  pending?: string;
  onPeak?: (ms: number) => void;
}) {
  const pattern = useId();
  const root = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 1050, height: 284 });
  useEffect(() => {
    const obs = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    obs.observe(root.current!);
    return () => obs.disconnect();
  }, []);
  const m = active.metrics;
  const left = width > 900 ? 132 : 108,
    w = Math.max(100, width - left - 21),
    h = Math.max(240, height);
  const { domain, x, ticks, span } = ganttGeometry(
    [...(reference ? [reference.metrics] : []), ...(comparison ? [comparison.metrics] : []), m],
    w,
  );
  const y1 = Math.round(h * (comparison ? 0.14 : 0.2)),
    y2 = Math.min(h - 120, Math.round(h * (comparison ? 0.65 : 0.55)));
  const decodeStart = x(m.ttft),
    end = x(m.e2e);
  const peak = m.peak;
  const firstLabel = `首词到达客户端 · ${ms(m.ttft)}`;
  const parts = [...m.parts, m.stream].filter((s) => s.ms > 0);
  const external = parts.filter((s) => x(s.ms) < labelWidth(segmentLabel(s)) + 6);
  const labels = placeLeaders(
    external.map((s) => ({ anchor: x((s.start + s.end) / 2), width: labelWidth(segmentLabel(s)) })),
    w,
  );
  const marks = [
    ["TTFT", 0, decodeStart, y2 + 54, `首词时延 · ${ms(m.ttft)}`],
    ["Decode", decodeStart, end, y2 + 54, `流式生成总耗时 · ${ms(m.decode)}`],
    ["E2EL", 0, end, y2 + 88, `端到端总时延 · ${ms(m.e2e)}`],
  ] as const;
  const grouped = marks
    .slice(0, 2)
    .some(([key, a, b, , label]) => b - a < labelWidth(`${key} · ${label}`) + 6);
  return (
    <div className="wb3-gantt" ref={root}>
      <svg
        width="100%"
        height="100%"
        role="img"
        aria-label="空载与当前请求共用线性时间轴"
        data-testid="wb3-gantt"
        data-domain={domain}
        data-width={w}
        data-ttft={m.ttft}
        data-e2e={m.e2e}
        data-tpot={m.tpot}
        data-output={m.request.outputTokens}
      >
        <defs>
          <pattern
            id={pattern}
            width="7"
            height="7"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="7" height="7" fill="var(--wb-critical-wash)" />
            <path d="M0 0V7" stroke="var(--wb-critical)" strokeWidth="1.5" />
          </pattern>
        </defs>
        <g transform={`translate(${left} 0)`}>
          {ticks.map((t) => (
            <g key={t} transform={`translate(${x(t)} 0)`}>
              <text textAnchor="middle" y="17">
                {+(t / 1000).toFixed(4)}s
              </text>
              <path d={`M0 25V${y2 + 35}`} stroke="var(--wb-rule)" />
            </g>
          ))}
          <text className="wb3-track-title" x={-left + 2} y={y1 + 3}>
            {reference?.label ?? "C=1 空载基准"}
          </text>
          {reference ? (
            <g data-track="reference" data-e2e={reference.metrics.e2e}>
              <text x={-left + 2} y={y1 + 23}>
                {secs(reference.metrics.e2e)}
              </text>
              <rect
                x={0}
                y={y1}
                width={x(reference.metrics.ttft)}
                height={TRACK_HEIGHT}
                className="wb3-prefix"
              />
              <rect
                x={x(reference.metrics.ttft)}
                y={y1}
                width={x(reference.metrics.decode)}
                height={TRACK_HEIGHT}
                className="wb3-idle"
              />
              <text x={Math.min(w - 130, x(reference.metrics.ttft) + 6)} y={y1 - 8} className="wb3-halo">
                TTFT {ms(reference.metrics.ttft)}
              </text>
              <circle cx={x(reference.metrics.ttft)} cy={y1} r="2.3" />
              <text x={Math.min(w - 148, x(reference.metrics.e2e) + 9)} y={y1 + 13} className="wb3-halo">
                Decode {ms(reference.metrics.decode)}
              </text>
            </g>
          ) : (
            <text x="0" y={y1 + 12}>
              {pending ? `空载基准不可用 · ${pending}` : "正在独占重跑同一请求…"}
            </text>
          )}
          {comparison && (
            <g
              data-track="comparison"
              data-e2e={comparison.metrics.e2e}
              transform={`translate(0 ${Math.round(h * 0.36)})`}
            >
              <text x={-left + 2} y="2" className="wb3-track-title">
                {comparison.label}
              </text>
              <text x={-left + 2} y="22">
                {secs(comparison.metrics.e2e)}
              </text>
              {[...comparison.metrics.parts, comparison.metrics.stream]
                .filter((s) => s.ms > 0)
                .map((s) => {
                  const g = span(s.start, s.end);
                  return (
                    <g key={s.start}>
                      <title>{segmentLabel(s)}</title>
                      <rect
                        className="wb3-time"
                        data-kind={s.kind}
                        x={g.x}
                        width={g.width}
                        height={TRACK_HEIGHT}
                        style={s === comparison.metrics.worst ? { fill: `url(#${pattern})` } : undefined}
                        data-wait={s.wait}
                      />
                      {g.width > labelWidth(segmentLabel(s)) + 5 && (
                        <text x={g.x + g.width / 2} y="13" textAnchor="middle" className="wb3-segment-text">
                          {segmentLabel(s)}
                        </text>
                      )}
                    </g>
                  );
                })}
              <path d={`M${x(comparison.metrics.ttft)} -8v33`} stroke="var(--color-ink)" />
              <text y="-12" x={Math.min(w - 160, x(comparison.metrics.ttft) + 4)} className="wb3-halo">
                A · TTFT {ms(comparison.metrics.ttft)}
              </text>
            </g>
          )}
          <text className="wb3-track-title" x={-left + 2} y={y2 + 2}>
            {active.label}
          </text>
          <text x={-left + 2} y={y2 + 22}>
            {tag(m.request.id)} · {secs(m.e2e)}
          </text>
          <g data-track="active" data-e2e={m.e2e}>
            {parts.map((s) => {
              const g = span(s.start, s.end);
              return (
                <g key={s.start} data-segment={s.kind} data-ms={s.ms}>
                  <rect
                    {...g}
                    y={y2}
                    height={TRACK_HEIGHT}
                    className="wb3-time"
                    style={s === m.worst ? { fill: `url(#${pattern})` } : undefined}
                    data-kind={s.kind}
                    data-wait={s === m.worst}
                  >
                    <title>{segmentLabel(s)}</title>
                  </rect>
                  {!external.includes(s) && (
                    <text textAnchor="middle" x={g.x + g.width / 2} y={y2 + 13} className="wb3-segment-text">
                      {segmentLabel(s)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
          {labels.map(({ anchor, cx, row }, i) => {
            const s = external[i]!,
              y = y2 - 27 - 21 * (row % 2);
            if (row > 1)
              return (
                <circle key={s.start} cx={anchor} cy={y2} r="2">
                  <title>{segmentLabel(s)}</title>
                </circle>
              );
            return (
              <g key={s.start} className="wb3-leader">
                <path d={`M${anchor} ${y2} L${cx} ${y + 4}`} fill="none" stroke="var(--wb-graphite)" />
                <circle cx={anchor} cy={y2} r="2.3" />
                <text x={cx} y={y} textAnchor="middle" className="wb3-halo">
                  {segmentLabel(s)}
                </text>
              </g>
            );
          })}
          {m.route && m.route.timeMs === m.request.arrivalMs && (
            <g className="wb3-leader">
              <path d={`M0 ${y2}v-22`} stroke="var(--wb-graphite)" />
              <circle cx="0" cy={y2} r="2.4">
                <title>网关选路 · 0 ms</title>
              </circle>
            </g>
          )}
          {m.intervals.map((it) => (
            <path
              key={it.start}
              d={`M${x(it.end)} ${y2} v-8`}
              stroke={cyan}
              opacity=".66"
              strokeWidth="1.5"
            />
          ))}
          {peak && (
            <g data-testid="wb3-peak-tick">
              <path d={`M${x(peak.end)} ${y2} v-14`} stroke="var(--wb-critical)" strokeWidth="2" />
              <circle cx={x(peak.end)} cy={y2 - 14} r="3" fill="var(--wb-critical)" />
            </g>
          )}
          <path
            data-testid="wb3-first"
            d={`M${decodeStart} ${y2 - 6}v50`}
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <text
            x={Math.max(0, Math.min(w - labelWidth(firstLabel), decodeStart + 6))}
            y={y2 + 37}
            className="wb3-halo"
          >
            ◂ {firstLabel}
          </text>
          {marks.map(([key, a, b, y, label], i) => (
            <g key={key} data-brace={key} data-start={a} data-end={b}>
              <path d={bracePath(a, b, y)} stroke="currentColor" fill="none" />
              <text
                x={grouped && i < 2 ? w * (i ? 0.72 : 0.25) : Math.max(Math.min(w - 110, (a + b) / 2), 110)}
                y={y + 25}
                textAnchor="middle"
                className="wb3-brace-text"
              >
                {key} · {label}
              </text>
            </g>
          ))}
        </g>
      </svg>
      {peak && onPeak && (
        <button
          type="button"
          className="wb3-peak-link"
          aria-label={`定位最大 ITL 终点 Step ${peak.stepIndex}`}
          title={`Step #${peak.stepIndex} · ITL ${ms(peak.ms)}`}
          style={{ left: left + x(peak.end), top: y2 - 14 }}
          onClick={() => onPeak(peak.seekMs)}
        />
      )}
    </div>
  );
}

function Distribution({
  metric,
  trace,
  replay,
}: {
  metric: "TTFT" | "TPOT";
  trace: RequestMetrics;
  replay: ReplaySource;
}) {
  const cells = replay.report.sampleRows[metric].cells;
  const ttft = metric === "TTFT";
  const spot = samplePosition(
    replay.src.requests.map((r) =>
      ttft
        ? r.firstTokenMs - r.arrivalMs
        : r.outputTokens > 1
          ? (r.endMs - r.firstTokenMs) / (r.outputTokens - 1)
          : null,
    ),
    ttft ? trace.ttft : trace.tpot,
    cells.P50.value,
    cells.P99.value,
  );
  const format = ttft ? secs : ms;
  const threshold = ttft ? replay.report.slo?.ttftMs : replay.report.slo?.tpotMs;
  return (
    <section className="wb3-dist" data-metric={metric}>
      <b>{metric} 全局分布</b>
      {spot ? (
        <div
          className="wb3-dist-line"
          data-position={spot.x}
          data-value={spot.value}
          data-p50={spot.p50}
          data-p99={spot.p99}
          data-over={threshold != null && spot.value > threshold}
        >
          <i style={{ left: pct(spot.median) }} />
          <i style={{ left: pct(spot.tail) }} />
          <b data-testid={`wb3-dot-${metric}`} style={{ left: pct(spot.x) }} />
          <strong style={{ left: `clamp(6em, ${pct(spot.x)}, 100% - 6em)` }}>
            {tag(trace.request.id)} · {format(spot.value)}（P{+spot.percentile.toFixed(1)}）
          </strong>
          <span style={{ left: `clamp(2.8em, ${pct(spot.median)}, calc(50% - 4.5em))` }}>
            P50　{format(spot.p50)}
          </span>
          <span style={{ left: `clamp(calc(50% + 4.5em), ${pct(spot.tail)}, calc(100% - 2.8em))` }}>
            P99　{format(spot.p99)}
          </span>
        </div>
      ) : (
        <p>单词输出没有相邻间隔，不计入 TPOT。</p>
      )}
    </section>
  );
}
export function RequestTrace({
  trace,
  replay,
  load,
  seek,
  compare,
}: {
  trace: RequestMetrics;
  replay: ReplaySource;
  load: RuntimeLoad;
  seek: (ms: number) => void;
  compare: () => void;
}) {
  const baseline = useBaseline(replay, trace);
  const p = trace.peak,
    r = trace.request;
  const label = load.kind === "closed" ? `C=${load.concurrency}` : `${load.qps} QPS`;
  const cause = trace.dominant;
  return (
    <section className="wb3-detail" data-testid="wb3-request">
      <div className="wb2-node wb3-chart">
        <header>
          <h3>请求 {tag(r.id)} 分段耗时甘特尺 × AISBench 指标口径映射</h3>
          {p && (
            <button
              type="button"
              data-testid="wb3-peak"
              data-step={p.stepIndex}
              data-mixed={p.mixed}
              onClick={() => seek(p.seekMs)}
              title="定位最长相邻输出间隔的写回步"
            >
              最大 ITL · Step #{p.stepIndex ?? "—"}　{ms(p.ms)} {p.mixed ? " · 混批" : ""} ↗
            </button>
          )}
        </header>
        <RequestComparisonTracks
          onPeak={seek}
          reference={
            baseline && typeof baseline !== "string" ? { label: "C=1 空载基准", metrics: baseline } : null
          }
          active={{ metrics: trace, label: `${label} 当前请求` }}
          pending={typeof baseline === "string" ? baseline : ""}
        />
        <p className="wb3-cadence">
          {trace.tpot === null ? (
            "仅输出 1 tok，TPOT 不适用"
          ) : (
            <>
              首词后 {num(r.outputTokens - 1)} 个流式间隔 × TPOT {trace.tpot.toFixed(2)} ms/tok
              {p ? `（最大单步 ITL ${ms(p.ms)}）` : ""}，共输出 {num(r.outputTokens)} tok
            </>
          )}
        </p>
      </div>
      <aside className="wb2-node wb3-dists">
        <h3>
          {tag(r.id)} 在全局分布中的位置（{label}）
        </h3>
        <Distribution metric="TTFT" replay={replay} trace={trace} />
        <Distribution metric="TPOT" replay={replay} trace={trace} />
        <div className="wb3-reason">
          <span>
            {p?.mixed && trace.decode > trace.ttft
              ? `Step #${p.stepIndex} 混批，最长相邻输出间隔 ${ms(p.ms)}。`
              : cause && trace.ttft > 0
                ? `首词耗时中，${cause.label}占 ${((100 * cause.ms) / trace.ttft).toFixed(1)}%（${ms(cause.ms)}）。`
                : "本请求无首词等待。"}
            {r.preemptions > 0 ? `发生 ${r.preemptions} 次抢占。` : ""}
          </span>
          <button type="button" onClick={compare}>
            调参 A/B 对比 <ChevronRight size={14} />
          </button>
        </div>
      </aside>
    </section>
  );
}
