import { Check } from "lucide-react";
import { type CSSProperties, type PointerEvent, useId, useState } from "react";

export interface LoadPoint {
  concurrency: number;
  first: number;
  next: number | null;
  rate: number;
}
interface CurveProps {
  points: readonly LoadPoint[];
  perCard: number | null;
  first?: number;
  next?: number;
  selected: number;
  choose: (c: number) => void;
  statistic: string;
  perReplica?: boolean;
  /** Omit targets when the observation is a different statistic. */
  scan?: boolean;
  note?: string | ((c: number) => string);
}

const number = (n: number, f = 2) =>
  n.toLocaleString("en-US", { maximumFractionDigits: f, minimumFractionDigits: f });
const tick = (n: number) =>
  n >= 1e6
    ? +(n / 1e6).toPrecision(3) + "M"
    : n >= 1e4
      ? +(n / 1000).toPrecision(3) + "k"
      : String(+n.toPrecision(3));
function scale(values: number[], limit?: number) {
  const high = Math.max(...values);
  // Anchor the axis at zero and keep very distant targets out of the plot.
  const range = Math.max(high, limit !== undefined && limit <= 1.2 * high ? limit : 0);
  const step = 10 ** (Math.floor(Math.log10(range || 1)) - 1);
  return Math.ceil(range / step / 2) * step * 2 || 1;
}
const pos = (i: number, n: number) => (n === 1 ? 50 : (i / (n - 1)) * 100);
const showStat = (stat: string, metric: string) => (/^(P50|P95)$/.test(stat) ? stat + " " + metric : metric);
const pct = (v: number) => v + "%";

function Plot({
  values,
  limit,
  top,
  scan,
  index,
  id,
  color,
  levels,
}: {
  values: number[];
  limit: number | undefined;
  top: number;
  scan: boolean;
  index: number;
  id: string;
  color: string;
  levels: readonly LoadPoint[];
}) {
  const y = (v: number) => 100 - (100 * v) / top;
  const n = levels.length;
  const d = values.map((v, i) => (i ? "L" : "M") + pos(i, n) + " " + y(v)).join(" ");
  const at = pos(index, n);
  return (
    <div className="lc-track" aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {!scan && (
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor={color} stopOpacity={0.16} />
              <stop offset="1" stopColor={color} stopOpacity={0.01} />
            </linearGradient>
          </defs>
        )}
        {limit !== undefined && limit < top && (
          <rect x="0" width="100" y="0" height={y(limit)} fill="var(--color-danger)" opacity=".055" />
        )}
        <path
          d="M0 0H100 M0 50H100 M0 100H100"
          stroke="var(--edge)"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
          fill="none"
        />
        {n > 1 && (
          <>
            {!scan && <path d={d + " L100 100 L0 100 Z"} fill={`url(#${id})`} />}
            <path
              className="lc-curve"
              d={d}
              stroke={color}
              strokeWidth="2"
              strokeDasharray={scan ? "6 4" : undefined}
              vectorEffect="non-scaling-stroke"
              fill="none"
              strokeLinejoin="round"
            />
          </>
        )}
      </svg>
      {[0, 0.5, 1].map((f) => (
        <span className="lc-tick" key={f} style={{ top: pct(100 * (1 - f)) }}>
          {tick(top * f)}
        </span>
      ))}
      {limit !== undefined && limit <= top && <i className="lc-limit" style={{ top: pct(y(limit)) }} />}
      <span className="lc-guide" style={{ left: pct(at) }} />
      {values.map((v, i) => (
        <i
          key={levels[i]!.concurrency}
          className="lc-mark"
          data-active={i === index}
          data-over={limit !== undefined && v > limit}
          data-scan={scan || undefined}
          style={{ left: pct(pos(i, n)), top: pct(y(v)) }}
        />
      ))}
      {levels.map((p, i) => {
        const x = pos(i, n);
        if (
          (n > 7 || levels[n - 1]!.concurrency >= 1000) &&
          i !== index &&
          ((i !== 0 && i !== n - 1) || Math.abs(x - at) < 26)
        )
          return null;
        return (
          <b key={p.concurrency} data-selected={i === index} className="lc-load" style={{ left: pct(x) }}>
            {p.concurrency}
          </b>
        );
      })}
    </div>
  );
}

/** Discrete concurrency sweeps share one focus and independent y scales.
 * Connecting strokes never create selectable measurements. */
export function LoadCurves({
  points,
  selected,
  choose,
  perCard,
  first,
  next,
  statistic,
  note,
  perReplica,
  scan,
}: CurveProps) {
  const id = "load-" + useId().replace(/[^\da-z_-]/gi, "");
  const [cursor, focus] = useState<number>();
  if (!points.length) return null;
  const n = points.length;
  const picked = Math.max(
    0,
    points.findIndex((x) => x.concurrency === selected),
  );
  const hovered = cursor === undefined ? -1 : points.findIndex((x) => x.concurrency === cursor);
  const index = hovered < 0 ? picked : hovered;
  const current = points[index]!;
  const inSeconds = Math.max(...points.map((p) => p.first)) >= 1000;
  const unit = inSeconds ? "s" : "ms";
  const divisor = inSeconds ? 1000 : 1;
  const metrics = [
    {
      key: "rate",
      name: perCard ? "每卡输出" : "服务输出",
      unit: "tok/s",
      values: points.map((p) => p.rate / (perCard || 1)),
      color: "var(--pf-output)",
      limit: undefined,
    },
    {
      key: "first",
      name: showStat(statistic, "TTFT"),
      unit,
      values: points.map((p) => p.first / divisor),
      color: "var(--pf-first)",
      limit: first === undefined ? undefined : first / divisor,
    },
    ...(!points.some((p) => p.next === null)
      ? [
          {
            key: "next",
            name: showStat(statistic, "TPOT"),
            unit: "ms",
            values: points.map((p) => p.next!),
            color: "var(--pf-next)",
            limit: next,
          },
        ]
      : []),
  ];
  const meets = (p: LoadPoint) =>
    (first === undefined || p.first <= first) && (next === undefined || p.next === null || p.next <= next);
  const showTargets = first !== undefined && next !== undefined;

  const fixed = points[picked]!;
  const pointAt = (e: PointerEvent<HTMLDivElement>) => {
    const track = (e.target as Element).closest(".lc-track");
    if (!track) return;
    const box = track.getBoundingClientRect();
    const i = Math.round(((n - 1) * (e.clientX - box.left)) / box.width);
    return points[Math.max(0, Math.min(n - 1, i))]?.concurrency;
  };
  function commit(value: number) {
    focus(undefined);
    choose(value);
  }
  const keys: Record<string, number> = {
    ArrowLeft: picked - 1,
    ArrowDown: picked - 1,
    ArrowUp: picked + 1,
    ArrowRight: picked + 1,
    Home: 0,
    End: n - 1,
    PageDown: picked - 3,
    PageUp: picked + 3,
  };
  const isScan = Boolean(scan);
  const scopeText = isScan
    ? `无卡模拟 · ${perReplica ? "单副本" : ""}并发档位等距排列 · 各纵轴独立，从 0 起算 · ${perCard ? "按当前部署的物理卡数折算" : "服务总输出 · 原记录未提供可核对的物理卡数"}`
    : `公开实测 · ${perReplica ? "单副本" : ""}并发档位等距排列 · 各纵轴独立，从 0 起算 · ${perCard ? "吞吐按每物理卡输出计算" : "服务总输出 · 原记录未提供可核对的物理卡数"}`;
  return (
    <figure
      className="lc"
      aria-label="并发与吞吐时延曲线"
      data-testid={isScan ? "scan-curves" : "load-curves"}
      data-scan={isScan || undefined}
    >
      <figcaption>
        <span className="lc-source" data-scan={isScan || undefined}>
          <i aria-hidden="true" />
          {isScan ? "无卡模拟 · 实验值" : "公开实测"}
        </span>
        <div className="lc-axis">
          <span>{perReplica ? "单副本并发" : "并发档位"}</span>
          <div>
            {points.map((p, i) => {
              const over = showTargets && !meets(p);
              return (
                <button
                  type="button"
                  key={p.concurrency}
                  data-active={i === index}
                  aria-pressed={i === picked}
                  data-over={over}
                  title={over ? `并发 ${p.concurrency} 超出当前时延目标` : undefined}
                  aria-label={`${isScan ? "查看模拟" : "查看"} ${p.concurrency} 并发`}
                  onClick={() => commit(p.concurrency)}
                >
                  {p.concurrency}
                  {over && (
                    <em className="lc-over-flag" aria-hidden="true">
                      !
                    </em>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        {showTargets && (
          <span className="lc-key" data-meets={meets(current)}>
            {meets(current) ? (
              <>
                <Check />
                时延达标
              </>
            ) : (
              "时延超限"
            )}
          </span>
        )}
      </figcaption>
      <div
        className="lc-plots"
        data-panels={metrics.length}
        role="slider"
        tabIndex={0}
        aria-label="查看并发档位"
        aria-valuemin={points[0]!.concurrency}
        aria-valuemax={points[n - 1]!.concurrency}
        aria-valuenow={fixed.concurrency}
        aria-valuetext={`${fixed.concurrency} 并发，TTFT ${number(fixed.first)} 毫秒，${fixed.next === null ? "仅首字" : "TPOT " + number(fixed.next) + " 毫秒"}，服务输出 ${number(fixed.rate)} token 每秒`}
        onKeyDown={(e) => {
          const i = keys[e.key];
          if (typeof i !== "number") return;
          e.preventDefault();
          commit(points[Math.max(0, Math.min(n - 1, i))]!.concurrency);
        }}
        onPointerMove={(e) => {
          if (e.pointerType !== "touch") focus(pointAt(e));
        }}
        onPointerLeave={() => focus(undefined)}
        onBlur={() => focus(undefined)}
        onPointerUp={(e) => {
          const value = pointAt(e);
          if (e.button === 0 && value !== undefined) commit(value);
        }}
      >
        {metrics.map(({ key, name, values, color, limit, unit }) => {
          const v = values[index]!;
          const top = scale(values, limit);
          const offscale = limit !== undefined && limit > top;
          const unitWord = unit === "s" ? "秒" : unit === "ms" ? "毫秒" : unit;
          return (
            <div className="lc-line" key={key} style={{ "--lc-color": color } as CSSProperties}>
              <div className="lc-read">
                <span>
                  <i data-scan={isScan || undefined} />
                  {name}
                </span>
                <strong>
                  {number(v, v >= 1000 ? 0 : v < 0.1 || unit === "s" ? 3 : 2)}
                  <small>{unit}</small>
                </strong>
                {limit === undefined ? (
                  <span>{perCard ? "总输出 " + tick(current.rate) : "全服务口径"}</span>
                ) : offscale ? (
                  <span
                    className="lc-limit-offscale"
                    role="note"
                    aria-label={`目标上限 ${tick(limit)} ${unitWord}，高于当前纵轴上界 ${tick(top)} ${unitWord}`}
                    title={`目标上限 ${tick(limit)} ${unit}，高于当前纵轴上界 ${tick(top)} ${unit}`}
                  >
                    ↑ 上限 {tick(limit)} {unit} · 图外
                  </span>
                ) : (
                  <span data-over={v > limit}>
                    {v > limit ? "! 超过 " : "上限 "}
                    {tick(limit)} {unit}
                  </span>
                )}
              </div>
              <Plot
                levels={points}
                values={values}
                limit={limit}
                top={top}
                scan={isScan}
                index={index}
                color={color}
                id={id + key}
              />
            </div>
          );
        })}
      </div>
      <div className="lc-caption">
        <span>
          {perReplica ? "单副本并发" : "并发"} <b>{current.concurrency}</b>
        </span>
        {note && (
          <span className="lc-note">{typeof note === "function" ? note(current.concurrency) : note}</span>
        )}
        {showTargets && (
          <span className="lc-ref">
            <i />
            {statistic} 上限
          </span>
        )}
      </div>
      <p className="lc-scope">{scopeText}</p>
    </figure>
  );
}
