import { Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { OperatorFacts } from "@/sim/pareto/a3/workbenchOperatorFacts";
import { matrixGeometry } from "@/viz2d/workbench/v2/matrixGeometry";

const { columns, sum } = matrixGeometry();
const phases = ["完整向量", "① 局部乘加", "② AllReduce 归约", "③ 同步写回"];

export function MatrixLesson({
  facts: f,
  op,
  collapse,
}: {
  facts: OperatorFacts;
  op: string;
  collapse: () => void;
}) {
  const [phase, go] = useState(3);
  const [playing, play] = useState(false);
  const [selected, choose] = useState<number | null>(null);
  const { dims: d } = f;
  const matrix = useRef<HTMLDivElement>(null);
  const origins = useRef(new Map<string, DOMRect>());
  // Pair each logical input with its own destination, including after a resize.
  useLayoutEffect(() => {
    const starts = origins.current;
    if (phase !== 1 || !starts.size) return;
    const animations: Animation[] = [];
    for (const cell of matrix.current!.querySelectorAll<HTMLElement>("[data-scalar]")) {
      const start = starts.get(cell.dataset.scalar!);
      if (!start) continue;
      const end = cell.getBoundingClientRect();
      const dx = start.left - end.left + (start.width - end.width) / 2;
      const dy = start.top - end.top + (start.height - end.height) / 2;
      animations.push(
        cell.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: "translate(0,0)" }], {
          duration: 550,
          easing: "ease-in-out",
        }),
      );
    }
    starts.clear();
    return () => {
      for (const a of animations) a.cancel();
    };
  }, [phase]);
  function step(i: number) {
    play(false);
    go(i);
  }
  useEffect(() => {
    if (!playing) return;
    const next = setTimeout(
      () => {
        if (document.hidden) {
          play(false);
          return;
        }
        if (phase === 0 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          for (const cell of matrix.current!.querySelectorAll<HTMLElement>("[data-scalar]"))
            origins.current.set(cell.dataset.scalar!, cell.getBoundingClientRect());
        }
        if (phase < 3) go(phase + 1);
        if (phase >= 2) play(false);
      },
      phase === 0 ? 1600 : 2050,
    );
    return () => clearTimeout(next);
  }, [phase, playing]);
  const focus = selected !== null ? columns[selected] : undefined;
  return (
    <section className="wb4-lesson" data-testid="wb4-lesson" data-phase={phase} data-playing={playing}>
      <div className="wb4-matrix-title">
        <button type="button" onClick={collapse}>
          ① {f.plan.attentionName} O_proj 行切分乘加与 TP 归约 ▴
        </button>
        <span>教学示例 · 8 组</span>
        <button
          type="button"
          aria-label={playing ? "暂停矩阵" : "播放矩阵"}
          onClick={() => {
            if (phase === 3) go(0);
            play(!playing);
          }}
        >
          {playing ? <Pause size={15} /> : <Play size={15} />}
        </button>
        {phases.map((p, i) => (
          <button
            type="button"
            key={p}
            data-testid={`wb4-phase-${i}`}
            aria-pressed={phase === i}
            onClick={() => step(i)}
          >
            {p}
          </button>
        ))}
        <button
          type="button"
          aria-label="复位矩阵"
          onClick={() => {
            step(0);
            choose(null);
          }}
        >
          <RotateCcw size={14} />
        </button>
      </div>
      <div className="wb4-shapes" data-testid="wb4-shapes">
        <b>实际 TP{f.role.tpSize}</b>　X [{d.tokens}, {d.headWidth}] × Wₒ [{d.headWidth}, {d.hidden}]　→　Xᵣ [
        {d.tokens}, {d.localWidth}] × Wₒ,r {d.weight}　→　{d.output}　·　{op}
      </div>
      <div ref={matrix} className="wb4-cols wb4-math" data-phase={phase}>
        {columns.map(({ x, w, partial, channel, products }, i) => (
          <button
            type="button"
            key={channel}
            onClick={() => choose(i === selected ? null : i)}
            aria-pressed={selected === i}
            data-testid={`wb4-term-${i}`}
            data-partial={phase > 0 ? partial : undefined}
          >
            {phase === 0 ? (
              <>
                <small>
                  通道 {channel}–{channel + 1}
                </small>
                <div className="wb4-vector">
                  <i data-scalar={`x${channel}`}>{x[0]}</i>
                  <i data-scalar={`x${channel + 1}`}>{x[1]}</i>
                </div>
                <div className="wb4-vector" data-weight="true">
                  <i data-scalar={`w${channel}`}>{w[0]}</i>
                  <i data-scalar={`w${channel + 1}`}>{w[1]}</i>
                </div>
              </>
            ) : (
              <>
                <div className="wb4-dot-product">
                  <span data-scalar={`w${channel}`} className="wb4-w">
                    {w[0]}
                  </span>
                  <span data-scalar={`w${channel + 1}`} className="wb4-w">
                    {w[1]}
                  </span>
                  <span data-scalar={`x${channel}`} className="wb4-x">
                    {x[0]}
                  </span>
                  <span data-scalar={`x${channel + 1}`} className="wb4-x">
                    {x[1]}
                  </span>
                  <strong>
                    <svg aria-hidden="true" width="100%" height="100%">
                      <rect
                        x=".8"
                        y=".8"
                        width="95%"
                        height="92%"
                        rx="3"
                        stroke="currentColor"
                        fill="none"
                        strokeWidth="1.5"
                        strokeDasharray="4 3"
                      />
                    </svg>
                    {partial}
                  </strong>
                </div>
                <b>
                  {selected === i ? products.join(" + ") : `[${x.join(", ")}] · [${w.join(", ")}]ᵀ`} ={" "}
                  {partial}
                </b>
                <span className="wb4-arrow">
                  {phase === 3 ? <em>↑ Y = {sum}</em> : phase === 2 ? "↓" : `P${i}`}
                </span>
              </>
            )}
          </button>
        ))}
      </div>
      <div className="wb4-bus wb4-sum" data-testid="wb4-sum" data-sum={phase >= 2 ? sum : undefined}>
        {phase === 0 ? (
          "上行 X[0, :] · 下行 W[:, 0]ᵀ　|　沿 16 个输入通道切分，每组 2 项"
        ) : phase === 1 ? (
          "各组独立相乘再相加，形成 8 个局部贡献 Pᵣ"
        ) : (
          <>
            HCCS TP AllReduce（Sum）　
            <span>
              {columns.map((c) => c.partial).join(" + ")} = {sum}
            </span>
            {phase === 3 && <strong>Y[0,0] = {sum}</strong>}
          </>
        )}
        {focus && (
          <small>
            　通道 {focus.channel}–{focus.channel + 1} · {focus.x[0]}×{focus.w[0]} + {focus.x[1]}×{focus.w[1]}
          </small>
        )}
      </div>
    </section>
  );
}
