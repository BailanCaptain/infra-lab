import { RotateCcw } from "lucide-react";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { SceneData } from "./tensorGeometry";
import { createStage } from "./tensorStage";

function Flat({ data }: { data: SceneData }) {
  const choices = data.overview
    ? data.spec.layers.map((l) => ({ id: l.index, name: "L" + l.index }))
    : data.graph.ops.map((op, id) => ({ id, name: op.name }));
  return (
    <div className="mx-flat">
      <p>当前浏览器无法显示 3D。可以选择{data.overview ? "一层" : "算子"}，或使用二维架构。</p>
      {choices.map(({ id, name }) => (
        <button
          type="button"
          key={id}
          aria-pressed={data.overview ? id === data.graph.index : id === data.selected}
          onClick={() => data.pick(data.overview ? "layer" : "op", id)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

export default function ModelScene(
  props: SceneData & { progress?: number | undefined; viewport?: RefObject<HTMLDivElement | null> },
) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, fail] = useState(false);
  const [visible, show] = useState(false);
  const handle = useRef<ReturnType<typeof createStage> | null>(null);
  const split = props.graph.ops.findIndex((o) => o.id.endsWith(".post_attention_layernorm"));
  const rows = Math.max(split, props.graph.ops.length - split);
  useLayoutEffect(() => {
    const node = host.current;
    if (!node) return;
    // Keep the chosen angle across scrolls. The playhead separately
    // suspends off screen and the renderer is released on unmount.
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        show(true);
        observer.disconnect();
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!visible || failed || !host.current || !canvas.current) return;
    try {
      handle.current = createStage(host.current, canvas.current);
    } catch {
      fail(true);
      return;
    }
    const source = canvas.current;
    const lost = () => fail(true);
    source.addEventListener("webglcontextlost", lost);
    return () => {
      source.removeEventListener("webglcontextlost", lost);
      handle.current?.dispose();
      handle.current = null;
    };
  }, [visible, failed]);
  useLayoutEffect(() => {
    if (!visible || !handle.current) return;
    handle.current.update(props);
  }, [props, visible]);

  // Keep playback in the visible viewport across desktop inner `.mx-field` scroll ([P2-B]),
  // `< 980px` mobile, and `840px + WikiPanel` outer scroller ([P1-02], [P1-B]) with zero per-step forced reflow ([P2-D]).
  const { viewport, selected, overview, graph } = props;
  const metricsRef = useRef<{
    mode: "none" | "inner" | "outer";
    scroller: HTMLElement | null;
    dock: HTMLElement | null;
    isDoc: boolean;
    innerHeight: number;
    innerMaxScroll: number;
    scrollerClientH: number;
    safeTopRel: number;
    safeBottomRel: number;
    sceneTopInScroller: number;
  }>({
    mode: "none",
    scroller: null,
    dock: null,
    isDoc: false,
    innerHeight: 0,
    innerMaxScroll: 0,
    scrollerClientH: 0,
    safeTopRel: 0,
    safeBottomRel: 0,
    sceneTopInScroller: 0,
  });
  const revealRef = useRef<() => void>(() => {});

  const runReveal = () => {
    const frame = viewport?.current;
    const scene = host.current;
    if (!visible || !frame || !scene) return;
    const m = metricsRef.current;
    if (m.mode === "none") return;

    const active = scene.querySelector<HTMLElement>(
      failed ? ".mx-flat [aria-pressed=true]" : `.mx-caption[data-key="op"][data-id="${selected}"]`,
    );
    if (!active) return;

    const readBand = (el: HTMLElement): { top: number; bottom: number } | null => {
      const sy = Number.parseFloat(el.style.top);
      if (!failed && Number.isFinite(sy)) {
        const h = Number(el.dataset.h) || 36;
        return { top: sy - h * 0.5, bottom: sy + h * 0.5 };
      }
      const er = el.getBoundingClientRect();
      const sr = scene.getBoundingClientRect();
      return { top: er.top - sr.top, bottom: er.bottom - sr.top };
    };

    const band = readBand(active);
    if (!band) return;
    const midY = (band.top + band.bottom) * 0.5;
    let targetTop = Math.min(band.top, midY - 22);
    let targetBottom = Math.max(band.bottom, midY + 24);

    // Sync container/dock height synchronously when .mx-play consumer chips wrap on the same commit
    const innerH = m.mode === "inner" ? frame.clientHeight || m.innerHeight : 0;
    const innerMax = m.mode === "inner" ? Math.max(0, frame.scrollHeight - innerH) : 0;
    const liveSafeBottomRel =
      m.mode === "outer" && m.dock
        ? Math.max(m.safeTopRel + 72, m.scrollerClientH - m.dock.offsetHeight)
        : m.safeBottomRel;

    const safeSpan = m.mode === "inner" ? innerH : liveSafeBottomRel - m.safeTopRel;
    const availH = Math.max(48, safeSpan - 36);
    const activeOp = !failed && !overview ? graph.ops[selected] : undefined;
    if (activeOp) {
      for (let idx = 0; idx < graph.ops.length; idx++) {
        if (!graph.ops[idx]?.inputs.includes(activeOp.id)) continue;
        const outEl = scene.querySelector<HTMLElement>(`.mx-caption[data-key="op"][data-id="${idx}"]`);
        if (!outEl) continue;
        const ob = readBand(outEl);
        if (!ob) continue;
        if (ob.bottom > band.bottom && ob.bottom <= band.bottom + 118) {
          const nextBottom = Math.max(targetBottom, ob.bottom + 10);
          if (nextBottom - targetTop <= availH) targetBottom = nextBottom;
        } else if (ob.top < band.top && ob.top >= band.top - 108) {
          const nextTop = Math.min(targetTop, ob.top - 8);
          if (targetBottom - nextTop <= availH) targetTop = nextTop;
        }
      }
    }

    if (m.mode === "inner") {
      const cur = frame.scrollTop;
      const visBottom = cur + innerH;
      let next = cur;
      if (targetTop < cur + 10) next = targetTop - 20;
      else if (targetBottom > visBottom - 10) next = targetBottom - innerH + 22;
      // Guarantee active operator itself stays strictly within [next + 6, next + innerH - 6]
      if (band.top < next + 6) next = band.top - 12;
      else if (band.bottom > next + innerH - 6) next = band.bottom - innerH + 12;
      const clamped = Math.max(0, Math.min(innerMax, next));
      if (Math.abs(clamped - cur) > 0.5) frame.scrollTop = clamped;
      return;
    }

    const scroller = m.scroller;
    if (!scroller) return;
    const curScroll = m.isDoc ? window.scrollY : scroller.scrollTop;
    const screenTop = m.sceneTopInScroller - curScroll + targetTop;
    const screenBottom = m.sceneTopInScroller - curScroll + targetBottom;
    if (screenTop < m.safeTopRel + 12) {
      const delta = screenTop - (m.safeTopRel + 18);
      if (m.isDoc) window.scrollBy(0, delta);
      else scroller.scrollTop += delta;
    } else if (screenBottom > liveSafeBottomRel - 16) {
      const delta = screenBottom - (liveSafeBottomRel - 22);
      if (m.isDoc) window.scrollBy(0, delta);
      else scroller.scrollTop += delta;
    }
  };
  revealRef.current = runReveal;

  useLayoutEffect(() => {
    const frame = viewport?.current;
    const scene = host.current;
    if (!visible || !frame || !scene) return;
    const dock = scene.closest<HTMLElement>(".mx-walk")?.querySelector<HTMLElement>(".mx-play") ?? null;

    const findOuterScroller = (start: HTMLElement): HTMLElement | null => {
      for (let el = start.parentElement; el && el !== document.body; el = el.parentElement) {
        const oy = getComputedStyle(el).overflowY;
        if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight + 1) return el;
      }
      const docEl = document.scrollingElement as HTMLElement | null;
      return docEl && docEl.scrollHeight > window.innerHeight + 1 ? docEl : null;
    };

    const measureContainer = () => {
      const frameOy = getComputedStyle(frame).overflowY;
      const fClientH = frame.clientHeight;
      const fScrollH = frame.scrollHeight;
      if ((frameOy === "auto" || frameOy === "scroll") && fScrollH > fClientH + 1) {
        metricsRef.current = {
          mode: "inner",
          scroller: frame,
          dock: null,
          isDoc: false,
          innerHeight: fClientH,
          innerMaxScroll: Math.max(0, fScrollH - fClientH),
          scrollerClientH: fClientH,
          safeTopRel: 0,
          safeBottomRel: fClientH,
          sceneTopInScroller: 0,
        };
        revealRef.current();
        return;
      }

      const scroller = findOuterScroller(frame);
      if (!scroller) {
        metricsRef.current.mode = "none";
        return;
      }
      const isDoc = scroller === document.scrollingElement;
      const sRect = isDoc ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
      let safeTop = Math.max(0, sRect.top);
      let safeBottom = Math.min(window.innerHeight, sRect.bottom);
      const scrollerVisH = safeBottom - sRect.top;
      let stickyDock: HTMLElement | null = null;

      for (const hdr of document.querySelectorAll<HTMLElement>(
        "header, nav, .mc-head, .mx-rail, .mx-ruler",
      )) {
        if (hdr.contains(scene)) continue;
        const pos = getComputedStyle(hdr).position;
        if (pos === "sticky" || pos === "fixed") {
          const hr = hdr.getBoundingClientRect();
          if (hr.height > 0 && hr.top < safeTop + 64 && hr.bottom <= safeTop + 148) {
            safeTop = Math.max(safeTop, hr.bottom);
          }
        }
      }
      if (dock) {
        const dPos = getComputedStyle(dock).position;
        if (dPos === "sticky" || dPos === "fixed") {
          stickyDock = dock;
          const walk = dock.parentElement;
          const varH = walk
            ? Number.parseFloat(getComputedStyle(walk).getPropertyValue("--mx-dock-h")) || 0
            : 0;
          const dockH = Math.max(dock.getBoundingClientRect().height, varH);
          safeBottom = Math.max(safeTop + 72, safeBottom - dockH);
        }
      }
      const curScroll = isDoc ? window.scrollY : scroller.scrollTop;
      const sceneRect = scene.getBoundingClientRect();
      metricsRef.current = {
        mode: "outer",
        scroller,
        dock: stickyDock,
        isDoc,
        innerHeight: 0,
        innerMaxScroll: 0,
        scrollerClientH: scrollerVisH,
        safeTopRel: safeTop - sRect.top,
        safeBottomRel: safeBottom - sRect.top,
        sceneTopInScroller: sceneRect.top - sRect.top + curScroll,
      };
      revealRef.current();
    };

    measureContainer();
    const observer = new ResizeObserver(measureContainer);
    observer.observe(frame);
    observer.observe(scene);
    if (dock) observer.observe(dock);
    return () => observer.disconnect();
  }, [viewport, visible]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reveal runs strictly on step/graph/mode changes, not 60fps progress ticks
  useLayoutEffect(() => {
    if (!visible) return;
    revealRef.current();
  }, [selected, overview, graph, visible, failed]);
  return (
    <div
      ref={host}
      className={props.overview ? "mx-3d" : "mx-3d mx-3d-layer"}
      style={{
        minHeight: props.overview
          ? undefined
          : `max(calc(${rows} * var(--mx-pitch) + var(--mx-gap,34px)),var(--mx-label-min,0px))`,
      }}
    >
      {failed ? (
        <Flat data={props} />
      ) : (
        <>
          <canvas
            ref={canvas}
            aria-label={props.overview ? "拖动查看模型，点击层或专家" : "拖动查看单层，点击算子"}
          />
          <button
            className="mx-reset"
            type="button"
            title="复位模型视角"
            aria-label="复位模型视角"
            onClick={() => handle.current?.home()}
          >
            <RotateCcw />
          </button>
        </>
      )}
    </div>
  );
}
