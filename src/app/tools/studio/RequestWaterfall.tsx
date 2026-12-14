import { useState } from "react";
import type { ReplayOutput, RequestTiming } from "./browserExperiment";
import { duration } from "./perfFormat";

function spans(x: RequestTiming) {
  const queue = "var(--pf-queue)",
    p = "var(--pf-first)",
    d = "var(--pf-output)",
    link = "var(--pf-next)";
  const interval = (name: string, start: number, end: number, color: string) => ({ name, start, end, color });
  const initial = interval("排队", x.arrivalMs, x.startMs, queue);
  const decode = interval("生成", x.firstMs, x.endMs, d);
  if (!("pEndMs" in x)) return [initial, interval("处理至首字", x.startMs, x.firstMs, p), decode];
  return [
    initial,
    interval("Prefill", x.startMs, x.pEndMs, p),
    interval("等待传输", x.pEndMs, x.networkStartMs, queue),
    interval("KV 传输", x.networkStartMs, x.networkEndMs, link),
    interval("等待 Decode", x.networkEndMs, x.dStartMs, queue),
    interval("首步", x.dStartMs, x.firstMs, d),
    decode,
  ];
}

const pct = (n: number) => n * 100 + "%";
export function RequestWaterfall({ data }: { data: ReplayOutput }) {
  const { sample, info } = data;
  const [index, select] = useState(0);
  const [hover, point] = useState<number>();
  const active = hover ?? index;
  const x = sample[active] ?? sample[0]!;
  const start = sample[0]!.arrivalMs;
  const width = Math.max(...sample.map((s) => s.endMs)) - start;
  const pd = data.mode === "pd";
  return (
    <section className="pf-panel pf-water" aria-label="模拟请求时序">
      <div className="st-row pf-top">
        <h3>请求时序</h3>
        <span>
          {sample.length < info.requests
            ? `从 ${info.requests} 条请求等距抽取 ${sample.length} 条`
            : `全部 ${sample.length} 条`}
        </span>
      </div>
      <div className="pf-wlegend">
        <span>
          <i style={{ background: "var(--pf-queue)" }} />
          排队
        </span>
        <span>
          <i style={{ background: "var(--pf-first)" }} />
          {pd ? "Prefill" : "处理至首字"}
        </span>
        {pd && (
          <span>
            <i style={{ background: "var(--pf-next)" }} />
            KV 传输
          </span>
        )}
        <span>
          <i style={{ background: "var(--pf-output)" }} />
          {pd ? "Decode" : "生成"}
        </span>
        <span>
          <b />
          首字
        </span>
      </div>
      <div className="pf-waterfall" onPointerLeave={() => point(undefined)}>
        <div className="pf-wrow">
          <span>请求</span>
          <div>
            {[0, 0.25, 0.5, 0.75, 1].map((n) => (
              <span key={n}>{duration(n * width)}</span>
            ))}
          </div>
          <span>TTFT</span>
        </div>
        {sample.map((r, i) => (
          <button
            key={r.id}
            type="button"
            className="pf-wrow"
            data-focus={active === i}
            aria-pressed={index === i}
            aria-label={`请求 ${r.id + 1}，TTFT ${duration(r.ttftMs)}，总时长 ${duration(r.endMs - r.arrivalMs)}`}
            onClick={() => {
              point(undefined);
              select(i);
            }}
            onPointerEnter={(e) => {
              if (e.pointerType !== "touch") point(i);
            }}
            onFocus={() => point(undefined)}
          >
            <span>#{r.id + 1}</span>
            <span className="pf-wline">
              {spans(r).map(
                (seg) =>
                  seg.end > seg.start && (
                    <i
                      key={seg.name}
                      style={{
                        background: seg.color,
                        left: pct((seg.start - start) / width),
                        width: pct((seg.end - seg.start) / width),
                      }}
                    />
                  ),
              )}
              <b style={{ left: pct((r.firstMs - start) / width) }} />
            </span>
            <span>{duration(r.ttftMs)}</span>
          </button>
        ))}
      </div>
      <div className="pf-wdetail">
        <strong>
          #{x.id + 1} · {duration(x.endMs - x.arrivalMs)}
        </strong>
        <span>
          {x.input} → {x.output} tokens{x.cachedTokens > 0 && " · 命中 " + x.cachedTokens}
        </span>
        {info.arrival !== "burst" && (
          <span>
            客户端等待 <b>{duration(x.clientWaitMs)}</b>
          </span>
        )}
        {spans(x).map((s) => (
          <span key={s.name}>
            {s.name} <b>{duration(s.end - s.start)}</b>
          </span>
        ))}
        <span>
          TPOT <b>{duration(x.tpotMs)}</b>
        </span>
      </div>
      <p>
        按进入服务的顺序排列，横轴从第一条请求进入时起算。客户端限流等待单独统计。
        {sample.length < info.requests && "上方分位数使用全部请求。"}
      </p>
    </section>
  );
}
