import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LayerGraph } from "../../sim/modelspec/graph";
import { opNumber } from "./layerIdentity";
import { layerLayout, roundedRoute } from "./layerLayout";

const MARKERS = {
  idle: {
    fill: "var(--mx-wire-idle)",
    w: 5.5,
    h: 5,
    refX: 5.1,
    refY: 2.5,
    d: "M0,0.4 L5.2,2.5 L0,4.6 L1.1,2.5Z",
  },
  input: {
    fill: "var(--mx-state-in)",
    w: 6.5,
    h: 6,
    refX: 6.1,
    refY: 3,
    d: "M0,0.5 L6.2,3 L0,5.5 L1.3,3Z",
  },
  output: {
    fill: "var(--mx-state-out)",
    w: 6.5,
    h: 6,
    refX: 6.1,
    refY: 3,
    d: "M0,0.5 L6.2,3 L0,5.5 L1.3,3Z",
  },
} as const;

export function Architecture({
  graph,
  selected,
  choose,
}: {
  graph: LayerGraph;
  selected: number;
  choose: (n: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(824);
  const [hover, focus] = useState<number>();
  useLayoutEffect(() => {
    const target = host.current!;
    const observer = new ResizeObserver(([rect]) => {
      if (rect && rect.contentRect.width) resize(Math.min(1040, Math.floor(rect.contentRect.width)));
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  const { nodes, links, panels, headerBoxes, height, stacked, crossings } = useMemo(
    () => layerLayout(graph, width),
    [graph, width],
  );
  const prefix = `map${useId().replace(/[^a-z0-9_-]/gi, "")}`;
  const active = hover !== undefined && graph.ops[hover] ? hover : selected;
  const target = graph.ops[active]!;
  const relation = (from: number, to: number) =>
    to === active ? "input" : from === active ? "output" : "idle";
  const isMoe = graph.ops.some((op) => op.kind === "router");

  const indexedLinks = links.map((link, idx) => ({
    ...link,
    idx,
    state: relation(link.src.index, link.dst.index) as "input" | "output" | "idle",
  }));
  const stateRank = (st: "input" | "output" | "idle") => (st === "idle" ? 0 : st === "input" ? 1 : 2);
  const sortedLinks = [...indexedLinks].sort((a, b) => stateRank(a.state) - stateRank(b.state));
  const linkStateByIdx = indexedLinks.map((l) => l.state);

  return (
    <div className="mx-schema" ref={host}>
      <div className="mx-map" style={{ width, height }} data-stacked={stacked}>
        {panels.map(({ x, y, width: pw, height: ph }, i) => (
          <div
            key={i === 0 ? "tray-attn" : "tray-ffn"}
            className="mx-panel-tray"
            aria-hidden="true"
            style={{
              left: x - pw / 2 + 4,
              top: y + 4,
              width: Math.max(0, pw - 8),
              height: Math.max(0, ph - 8),
            }}
          />
        ))}
        {panels.map(({ x, y, width: pw }, i) => {
          const left = x - pw / 2 + 16;
          const maxW = Math.max(44, (headerBoxes[i]?.x1 ?? x + pw / 2 - 16) - left);
          return (
            <div
              key={i === 0 ? "attn" : "ffn"}
              className="mx-map-head"
              style={{ left, top: y + 12, maxWidth: maxW }}
            >
              <em className="mx-map-stage">{i === 0 ? "Ⅰ" : "Ⅱ"}</em>
              {i === 0 ? "注意力与状态" : "前馈与残差"}
              <span>{i === 0 ? graph.attention : isMoe ? "MoE · 路由与残差" : "Dense · 前馈与残差"}</span>
            </div>
          );
        })}
        <svg
          className="mx-flow"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          aria-labelledby={prefix}
        >
          <title id={prefix}>第 {graph.index} 层计算依赖</title>
          <defs>
            {Object.entries(MARKERS).map(([key, m]) => (
              <marker
                key={key}
                id={prefix + key}
                markerUnits="userSpaceOnUse"
                orient="auto"
                markerWidth={m.w}
                markerHeight={m.h}
                refX={m.refX}
                refY={m.refY}
              >
                <path fill={m.fill} stroke="none" d={m.d} />
              </marker>
            ))}
          </defs>
          {sortedLinks
            .filter((l) => l.state === "idle")
            .map(({ src, dst, points, isSkip, state }) => (
              <path
                key={src.op.id + dst.op.id}
                className="mx-join"
                data-state={state}
                data-skip={isSkip || undefined}
                d={roundedRoute(points, isSkip ? 10 : 8, 8)}
                markerEnd={`url(#${prefix + state})`}
              />
            ))}
          {crossings.map((c) => {
            const hSt = linkStateByIdx[c.horizontalLink] ?? "idle";
            const vSt = linkStateByIdx[c.verticalLink] ?? "idle";
            const overVert = stateRank(vSt) >= stateRank(hSt);
            const overLink = links[overVert ? c.verticalLink : c.horizontalLink]!;
            const overState = overVert ? vSt : hSt;
            const d = overVert
              ? `M${c.x},${c.y - 4} L${c.x},${c.y + 4}`
              : `M${c.x - 4},${c.y} L${c.x + 4},${c.y}`;
            return (
              <g key={`x-${c.horizontalLink}-${c.verticalLink}-${Math.round(c.x)}-${Math.round(c.y)}`}>
                <path className="mx-bridge-halo" d={d} />
                {overState === "idle" && (
                  <path className="mx-bridge-over" data-skip={overLink.isSkip || undefined} d={d} />
                )}
              </g>
            );
          })}
          {sortedLinks
            .filter((l) => l.state !== "idle")
            .map(({ src, dst, points, isSkip, state }) => (
              <path
                key={src.op.id + dst.op.id}
                className="mx-join"
                data-state={state}
                data-skip={isSkip || undefined}
                d={roundedRoute(points, isSkip ? 10 : 8, 8)}
                markerEnd={`url(#${prefix + state})`}
              />
            ))}
          {sortedLinks.map(({ src, dst, points, state }) => {
            if (state === "idle" || !points.length) return null;
            const [px, py] = points[0]!;
            return (
              <circle
                key={`port-${src.op.id}-${dst.op.id}`}
                className="mx-port-dot"
                data-state={state}
                cx={px}
                cy={py}
                r="1.75"
              />
            );
          })}
        </svg>
        {nodes.map(({ op, x, y, width: w, height: h, index }) => (
          <button
            key={op.id}
            type="button"
            className="mx-op"
            aria-label={op.name}
            aria-pressed={index === selected}
            data-ordinal={opNumber(index)}
            data-width={w < 126 ? "slim" : w < 168 ? "normal" : "wide"}
            data-link={
              target.inputs.includes(op.id) ? "in" : op.inputs.includes(target.id) ? "out" : undefined
            }
            onClick={() => choose(index)}
            onPointerEnter={(e) => {
              if (e.pointerType !== "touch") focus(index);
            }}
            onPointerLeave={() => focus(undefined)}
            onFocus={() => focus(index)}
            onBlur={() => focus(undefined)}
            title={`${opNumber(index)}  ${op.name} · ${op.output}`}
            style={{ left: x - w / 2, top: y - h / 2, width: w, height: h }}
          >
            <span className="mx-op-ord" aria-hidden="true">
              {opNumber(index)}
            </span>
            <span className="mx-op-body">
              <span className="mx-op-name">{op.name.replace(/ × (\d+)/g, " ×\u00A0$1")}</span>
              <small>{op.output}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="mx-map-key">
        <span>输入依赖</span>
        <span>输出去向</span>
        <span data-kind="skip">跨区与跨步依赖</span>
      </div>
    </div>
  );
}
