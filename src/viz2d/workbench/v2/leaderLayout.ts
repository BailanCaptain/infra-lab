export interface Point {
  x: number;
  y: number;
}
export function projectToOverlay(
  ndc: Point,
  canvas: Pick<DOMRect, "left" | "top" | "width" | "height">,
  root: Pick<DOMRect, "left" | "top">,
): Point {
  return {
    x: canvas.left - root.left + ((ndc.x + 1) * canvas.width) / 2,
    y: canvas.top - root.top + ((1 - ndc.y) * canvas.height) / 2,
  };
}
export function leaderPath(start: Point, end: Point, gutterX: number) {
  const dy = Math.sign(end.y - start.y);
  const r = Math.min(
    10,
    Math.abs(end.y - start.y) / 2,
    Math.max(0, gutterX - start.x),
    Math.max(0, end.x - gutterX),
  );
  return `M${start.x} ${start.y} H${gutterX - r} Q${gutterX} ${start.y} ${gutterX} ${start.y + dy * r} V${end.y - dy * r} Q${gutterX} ${end.y} ${gutterX + r} ${end.y} H${end.x}`;
}
