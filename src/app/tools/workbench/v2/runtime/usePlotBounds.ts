import { useEffect, useRef, useState } from "react";

// Work in CSS pixels. A fixed viewBox also scales text and breaks collision bounds.
export function usePlotBounds() {
  const holder = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState({
    width: 600,
    height: 140,
    font: 13,
    measure: (s: string) => s.length * 8,
  });
  useEffect(() => {
    const node = holder.current!;
    const ctx = document.createElement("canvas").getContext("2d");
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      const style = getComputedStyle(node.querySelector("svg")!);
      const font = parseFloat(style.fontSize);
      if (ctx) ctx.font = `660 ${font}px ${style.fontFamily}`;
      setBounds({ width, height, font, measure: (s) => ctx?.measureText(s).width ?? s.length * font * 0.65 });
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, []);
  return { holder, ...bounds };
}
