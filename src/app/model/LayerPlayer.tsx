import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import { type CSSProperties, Fragment, lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Model } from "../../sim/modelspec/catalog";
import type { LayerGraph } from "../../sim/modelspec/graph";
import { motionAt, stageAt } from "./layerFlow";

export const ModelScene = lazy(() => import("./ModelScene"));

const phaseTitle = { read: "读取输入", process: "执行算子", write: "写出结果" };

function consumerPhraseSegments(name: string): Array<{ key: string; text: string }> {
  // Keep infix connectors (" · ", " / ", " × ") and "Top N" glued, splitting only at semantic phrase boundaries
  const glued = name.replace(/ ([·/×]) /g, "\u00A0$1\u00A0").replace(/\b(Top) (\d+)\b/g, "$1\u00A0$2");
  const seen = new Map<string, number>();
  return glued
    .split(" ")
    .filter(Boolean)
    .map((text) => {
      const n = (seen.get(text) ?? 0) + 1;
      seen.set(text, n);
      return { key: `${text}:${n}`, text };
    });
}

/** A single seekable playhead drives the scene and inspector, including pause and speed changes. */
export function Walkthrough({
  graph,
  initial,
  seekRequest,
  onChange,
  spec,
}: {
  graph: LayerGraph;
  initial: number;
  seekRequest?: { step: number; nonce: number } | null | undefined;
  onChange: (n: number) => void;
  spec: Model["spec"];
}) {
  const region = useRef<HTMLDivElement>(null);
  const playBar = useRef<HTMLElement>(null);
  const count = graph.ops.length;
  const [playing, play] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [position, seek] = useState(initial);
  const lastSeekNonce = useRef(seekRequest?.nonce ?? 0);
  const { index, fraction, phase, ended } = stageAt(position, count);
  const current = useRef(position);
  const op = graph.ops[index]!;
  const motion = motionAt(fraction);
  const field = useRef<HTMLDivElement>(null);

  const inputs = op.inputs.map((k) => graph.ops.find((o) => o.id === k)!);
  const consumers = graph.ops.flatMap((candidate, idx) =>
    candidate.inputs.includes(op.id) ? [{ op: candidate, index: idx }] : [],
  );

  useLayoutEffect(() => {
    if (!seekRequest || seekRequest.nonce === lastSeekNonce.current) return;
    lastSeekNonce.current = seekRequest.nonce;
    const target = Math.min(Math.max(0, seekRequest.step), Math.max(0, count - 1));
    play(false);
    current.current = target;
    seek(target);
  }, [seekRequest, count]);

  useLayoutEffect(() => {
    const walk = region.current;
    const bar = playBar.current;
    if (!walk || !bar) return;
    const syncDockHeight = () => {
      const h = Math.ceil(bar.getBoundingClientRect().height);
      if (h > 0) walk.style.setProperty("--mx-dock-h", `${h}px`);
    };
    syncDockHeight();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncDockHeight);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    onChange(index);
  }, [onChange, index]);
  useEffect(() => {
    if (!playing) return;
    let previous = performance.now(),
      frame = 0;
    function tick(t: number) {
      const dt = t - previous;
      if (dt >= 1000 / 30) {
        previous = t;
        // A hidden tab must not skip over the interactions when it becomes visible.
        current.current = Math.min(count, current.current + (Math.min(dt, 100) * speed) / 2400);
        seek(current.current);
      }
      if (current.current >= count) {
        play(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    }
    let seen = false;
    const sync = () => {
      cancelAnimationFrame(frame);
      if (seen && !document.hidden) {
        previous = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };
    const visible = new IntersectionObserver(([entry]) => {
      seen = !!entry?.isIntersecting;
      sync();
    });
    visible.observe(field.current!);
    document.addEventListener("visibilitychange", sync);
    return () => {
      cancelAnimationFrame(frame);
      visible.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [count, playing, speed]);
  function jump(value: number) {
    play(false);
    current.current = value;
    seek(value);
  }
  return (
    <div className="mx-walk" ref={region}>
      <div ref={field} className="mx-field">
        <ModelScene
          spec={spec}
          overview={false}
          graph={graph}
          selected={index}
          pick={(_, n) => jump(n)}
          range={null}
          expert={null}
          viewport={field}
          progress={fraction}
        />
      </div>
      <section ref={playBar} className="mx-play" data-phase={phase} data-step={index} data-ended={ended}>
        <div className="mx-timeline">
          <button
            type="button"
            className="mx-toggle"
            onClick={() => {
              if (
                !playing &&
                (window.matchMedia("(max-width:980px)").matches ||
                  region.current?.closest(".knowledge-reader.is-panel-open"))
              ) {
                region.current?.scrollIntoView({ block: "nearest" });
              }
              if (ended) jump(0);
              play(!playing);
            }}
          >
            {playing ? <Pause /> : ended ? <RotateCcw /> : <Play />}
            {playing ? "暂停" : ended ? "重播" : "播放"}
          </button>
          <button type="button" aria-label="上一步" disabled={index === 0} onClick={() => jump(index - 1)}>
            <ChevronLeft />
          </button>
          <div
            className="mx-scrub"
            style={
              { "--cursor": (100 * position) / count + "%", "--segment": 100 / count + "%" } as CSSProperties
            }
          >
            <input
              type="range"
              aria-label="计算步骤"
              aria-valuetext={`第 ${index + 1} 步，${op.name}，${phaseTitle[phase]}`}
              min={0}
              max={count}
              step={0.01}
              value={position}
              onChange={(e) => jump(+e.target.value)}
            />
          </div>
          <button type="button" aria-label="下一步" disabled={ended} onClick={() => jump(index + 1)}>
            <ChevronRight />
          </button>
          <code>
            {String(index + 1).padStart(2, "0")} / {count}
          </code>
          <select aria-label="播放速度" value={speed} onChange={(e) => setSpeed(+e.target.value)}>
            {[0.5, 1, 2].map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
        </div>
        <div className="mx-transfer">
          <div className="mx-sources">
            <small>{inputs.length > 1 ? inputs.length + " 路输入" : "输入"}</small>
            {inputs.length ? (
              <div>
                {inputs.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => jump(graph.ops.indexOf(o))}
                    title={o.name + " · " + o.output}
                  >
                    {o.name}
                  </button>
                ))}
              </div>
            ) : (
              <b>{graph.index === 0 ? "Token ID" : "前一层残差"}</b>
            )}
          </div>
          <span className="mx-edge">
            {phase === "read" && <i style={{ left: motion.read * 100 + "%" }} />}
          </span>
          <div className="mx-active-op">
            <b>{op.name}</b>
            <small>{ended ? "本层完成" : phaseTitle[phase]}</small>
          </div>
          <span className="mx-edge">
            {phase === "write" && <i style={{ left: motion.write * 100 + "%" }} />}
          </span>
          <div className="mx-destination">
            <small>{motion.write === 1 ? "已写出" : op.shape ? "输出形状" : "缓存与范围"}</small>
            <code>{op.output}</code>
            <div className="mx-consumers">
              {consumers.length > 0 ? (
                <>
                  <span className="mx-flow-tag">流向</span>
                  {consumers.map(({ op: c, index: cIdx }) => (
                    <button
                      key={c.id}
                      type="button"
                      className="mx-consumer-chip"
                      data-writing={phase === "write" || undefined}
                      aria-label={`跳转到下游算子 ${c.name}`}
                      title={`${c.name} · ${c.output}`}
                      onClick={() => jump(cIdx)}
                    >
                      {consumerPhraseSegments(c.name).map((seg, segIdx) => (
                        <Fragment key={seg.key}>
                          {segIdx > 0 && " "}
                          <span className="mx-chip-seg">{seg.text}</span>
                        </Fragment>
                      ))}
                    </button>
                  ))}
                </>
              ) : (
                <span className="mx-terminal-tag">
                  {graph.index + 1 < spec.numLayers ? `移交 L${graph.index + 1}` : "移交输出头"}
                </span>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
