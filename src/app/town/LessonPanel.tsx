import { ArrowLeft, RotateCcw } from "lucide-react";
import { useMemo } from "react";
import { atTime } from "../../content/town/course";
import { experiment, lessons } from "../../content/town/lessons";
import { concurrencyAt, defaults, WINDOW_MS } from "../../sim/town/samples";
import type { Guided } from "./tour";

type Sample = ReturnType<typeof experiment>;
function value(n: number) {
  return Number(n.toFixed(2));
}
function Bar({ name, parts, scale }: { name: string; parts: [string, number][]; scale: number }) {
  return (
    <div className="town-bar">
      <span>{name}</span>
      <div>
        {parts.map(([tag, n]) => (
          <i
            key={tag}
            data-channel={tag}
            style={{ width: `${(100 * n) / scale}%` }}
            title={String(value(n))}
          />
        ))}
      </div>
      <b>{value(parts.reduce((n, p) => n + p[1], 0))}</b>
    </div>
  );
}
function Trace({ sample: exp, phase, p }: { sample: Sample; phase: number; p: number }) {
  switch (exp.key) {
    case "request": {
      const { baseline, wait, cold, prefill, cached, input, saved, reduction } = exp.sample;
      if (phase === 1)
        return (
          <>
            <h3>
              前缀命中 {cached} / {input} 个位置
            </h3>
            <div className="town-token-strip">
              {Array.from({ length: input }, (_, i) => (
                <span key={String(i + 1)} data-channel={i < cached ? "KV" : "W"}>
                  {i + 1}
                </span>
              ))}
            </div>
          </>
        );
      if (phase === 2)
        return (
          <>
            <h3>排队、剩余计算与节省时间（ms）</h3>
            {[0, wait, 800].map((q, i) => (
              <Bar
                key={["min", "now", "max"][i]}
                name={["最短", "当前", "最长"][i]!}
                parts={[
                  ["W", q],
                  ["Y", prefill],
                  ["KV", saved],
                ]}
                scale={800 + cold}
              />
            ))}
            <p>
              首词提前 {saved} ms，降幅 {value(reduction)}%。
            </p>
          </>
        );
      return (
        <>
          <h3>排队与预填充（ms）</h3>
          <Bar
            name="未复用"
            parts={[
              ["W", wait],
              ["Y", cold],
            ]}
            scale={baseline}
          />
          <Bar
            name="当前"
            parts={[
              ["W", wait],
              ["Y", prefill],
            ]}
            scale={baseline}
          />
        </>
      );
    }
    case "network": {
      const s = exp.sample;
      const rankIds = Array.from({ length: s.ranks }, (_, rank) => rank);
      const round = phase === 0 ? 0 : Math.round((phase - 1 + p) * (s.ranks - 1));
      return (
        <>
          <h3>
            第 {round} / {s.rounds} 轮　{value(round * s.roundMs)} ms
          </h3>
          <table>
            <thead>
              <tr>
                <th>卡</th>
                {rankIds.map((j) => (
                  <th key={j}>S{j}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rankIds.map((i) => (
                <tr key={i}>
                  <th>R{i}</th>
                  {rankIds.map((j) => {
                    const v = s.frames[round]![i]![j];
                    return (
                      <td key={j} data-channel={s.sends[round]?.[i] === j ? "W" : v === null ? "P" : "Y"}>
                        {v ?? "·"}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            每轮传 {value(s.chunk)} MB，耗时 {value(s.roundMs)} ms。琥珀色是下一轮送出的分片。
          </p>
        </>
      );
    }
    case "hardware": {
      const s = exp.sample;
      const max = Math.max(s.weights + s.other, s.budget);
      return (
        <>
          <h3>设备内存（GiB）</h3>
          <Bar
            name="分配"
            parts={[
              ["W", s.weights],
              ["P", s.other],
              ["KV", s.kv],
            ]}
            scale={max}
          />
          <Bar name="预算" parts={[["Y", s.budget]]} scale={max} />
          <p>
            权重 {s.weights}，固定开销 {s.other}，KV {s.kv}。每条请求需 {s.perRequest} GiB，可接纳{" "}
            {s.capacity} 条。
          </p>
          <h3>两条耗时下界（ms）</h3>
          <Bar name="读权重" parts={[["W", s.transferMs]]} scale={s.lowerBoundMs} />
          <Bar name="计算" parts={[["X", s.computeMs]]} scale={s.lowerBoundMs} />
        </>
      );
    }
    case "benchmark": {
      const s = exp.sample;
      const time = phase === 1 ? Math.round(p * WINDOW_MS) : 500;
      const c = concurrencyAt(s.rows, time);
      const request = s.rows[2] ?? s.rows[0];
      return (
        <>
          <h3>
            {time} ms　运行 {c.running}　等待 {c.waiting}　峰值 {s.peak}
          </h3>
          <table>
            <thead>
              <tr>
                <th>请求</th>
                <th>发出</th>
                <th>执行</th>
                <th>首词</th>
                <th>结束</th>
                <th>TTFT</th>
              </tr>
            </thead>
            <tbody>
              {s.rows.map((r) => (
                <tr key={r.id} data-channel={s.met.includes(r) ? "Y" : s.done.includes(r) ? "W" : "P"}>
                  <th>{r.id}</th>
                  <td>{r.sent}</td>
                  <td>{r.start}</td>
                  <td>{r.first}</td>
                  <td>{r.end}</td>
                  <td>{r.ttft}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            单位 ms。青绿达标，琥珀超时，灰色跨窗。
            {request ? `请求 ${request.id} 的逐词间隔为 ${request.gaps.join("、")}。` : ""}
          </p>
          <code>
            P50 {s.p50 ?? "—"}　P95 {s.p95 ?? "—"}
            {request ? `　TPOT(${request.id}) ${value(request.tpot)} ms` : ""}
          </code>
        </>
      );
    }
  }
}
export function LessonPanel({ tour, s }: Guided) {
  const { lesson: key, inputs } = s;
  const spec = lessons[key];
  const e = useMemo(() => experiment(key, inputs), [key, inputs]);
  const { phase, progress } = atTime(s.courses[key].time, e.phases.length);
  const current = e.phases[phase]!;
  const params: Record<string, number | boolean> = inputs[key];
  const set = (k: string, v: number | boolean) => tour.setInputs({ ...inputs, [key]: { ...params, [k]: v } });
  const preset = spec.preset;
  const prev = params[preset.key];
  const v = typeof preset.target === "function" ? preset.target(Number(prev)) : preset.target;
  const restore = "other" in preset ? preset.other : false;
  return (
    <>
      <h2>{spec.title}</h2>
      <code>{e.metric.join(" ")}</code>
      <h3>{current.title}</h3>
      {spec.controls.map((d) => {
        const n = Number(params[d.key]);
        return (
          <label key={d.key} className="town-dial">
            {d.label}{" "}
            <b>
              {n} {d.unit}
            </b>
            <input
              type="range"
              aria-label={d.label}
              value={d.values ? d.values.indexOf(n) : n}
              min={d.min}
              max={d.max}
              step={d.step}
              onChange={(event) => {
                const pos = event.currentTarget.valueAsNumber;
                set(d.key, d.values?.[pos] ?? pos);
              }}
            />
          </label>
        );
      })}
      <div className="town-actions">
        <button
          type="button"
          className="town-action"
          onClick={() => set(preset.key, prev === v ? restore : v)}
        >
          {prev === v ? ("opposite" in preset ? preset.opposite : "定时发送") : preset.label}
        </button>
        <button type="button" onClick={() => tour.setInputs({ ...inputs, [key]: defaults[key] })}>
          <RotateCcw size={14} />
          复位
        </button>
      </div>
      <Trace sample={e} phase={phase} p={progress} />
      <p>{current.practice}</p>
      <button type="button" className="town-action" onClick={tour.resume}>
        <ArrowLeft size={14} />
        返回主线
      </button>
    </>
  );
}
