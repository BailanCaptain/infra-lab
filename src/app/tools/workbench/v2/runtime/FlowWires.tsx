import { useId, useLayoutEffect, useRef } from "react";

/** The SVG shares the grid's coordinate space. Measure actual ports after layout,
 * including the smaller topologies when the experiment menu is open. */
export function FlowWires({ comparison = false, redrawKey }: { comparison?: boolean; redrawKey?: string }) {
  const svg = useRef<SVGSVGElement>(null);
  const tip = useId();
  useLayoutEffect(() => {
    void redrawKey;
    const surface = svg.current!;
    const root = surface.parentElement!;
    const group = surface.querySelector("g")!;
    function draw() {
      const box = surface.getBoundingClientRect();
      const paths: SVGPathElement[] = [];
      function join(a: Element | null, b: Element | null, highlight = false, start = 0.5, end = 0.5) {
        if (!a || !b) return;
        const from = a.getBoundingClientRect();
        const to = b.getBoundingClientRect();
        const x1 = from.right - box.left;
        const x2 = to.left - box.left - 1;
        const y1 = from.top - box.top + from.height * start;
        const y2 = to.top - box.top + to.height * end;
        const handle = (x2 - x1) * 0.42;
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", `M${x1} ${y1} C${x1 + handle} ${y1} ${x2 - handle} ${y2} ${x2} ${y2}`);
        if (highlight) path.classList.add("wb3-wire");
        paths.push(path);
      }
      if (comparison) {
        const gate = root.querySelector(".wb5-gate");
        const ports = (i: number, total: number) => 0.5 + (i - (total - 1) / 2) * (0.52 / total);
        root.querySelectorAll(".wb5-nodes > b").forEach((n, i, nodes) => {
          join(n, gate, false, 0.5, ports(i, nodes.length));
        });
        root.querySelectorAll(".wb5-slots").forEach((n, i, nodes) => {
          join(gate, n, false, ports(i, nodes.length));
        });
      } else {
        const proxy = root.querySelector(".wb2-proxy");
        join(root.querySelector('.wb2-requests [aria-pressed="true"]'), proxy, true);
        for (const link of root.querySelectorAll<HTMLElement>("[data-link]")) {
          const p = root.querySelector(`[data-node="${link.dataset.link}"]`);
          const selected = link.dataset.focus === "true";
          join(proxy, p, selected);
          join(p, link, selected);
          for (const out of link.querySelectorAll<HTMLElement>("[data-to]"))
            join(out, root.querySelector(`[data-node="${out.dataset.to}"]`), selected);
        }
      }
      group.replaceChildren(...paths.sort((a, b) => a.classList.length - b.classList.length));
    }
    draw();
    const resize = new ResizeObserver(draw);
    resize.observe(root);
    for (const port of root.querySelectorAll(
      ".wb5-nodes > b, .wb5-gate, .wb5-slots, .wb2-proxy, [data-node], [data-link], [data-to]",
    ))
      resize.observe(port);
    return () => resize.disconnect();
  }, [comparison, redrawKey]);
  return (
    <svg className={comparison ? "wb5-connect" : "wb2-flow-wires"} ref={svg} aria-hidden="true">
      <defs>
        <marker
          id={tip}
          markerUnits="userSpaceOnUse"
          markerWidth="7"
          markerHeight="7"
          refX="6"
          refY="3.5"
          orient="auto"
        >
          <path d="M0 0 6 3.5 0 7Z" fill="context-stroke" />
        </marker>
      </defs>
      <g fill="none" stroke="currentColor" strokeWidth={comparison ? 1.9 : 1.75} markerEnd={`url(#${tip})`} />
    </svg>
  );
}
