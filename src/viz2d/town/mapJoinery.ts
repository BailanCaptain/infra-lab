import { cos, sin } from "../../sim/town/world";
import { TEXELS_PER_METRE } from "./texels";

export const rise = cos / sin;
export const cell = 1 / TEXELS_PER_METRE;
export type Fill = string | CanvasPattern;
export type Point = readonly [number, number];

// The map is already transformed to (east, south * sin). Project height
// once, then draw the lit top and the exposed front edge separately.
// Repeat the actual material patches in metres, never stretch them to fit.
export function joinery(g: CanvasRenderingContext2D, patterns: CanvasPattern[]) {
  const ellipses = new Map<number, Path2D>();
  const lights: { at: DOMMatrix; radius: number; tint: string }[] = [];
  let night = false;
  const wood = patterns[2]!,
    copper = patterns[4]!,
    rock = patterns[5]!,
    gravel = patterns[3]!,
    brass = patterns[8]!;
  function beginLighting(dark: boolean) {
    lights.length = 0;
    night = dark;
  }
  function glow(x: number, z: number, radius: number, tint: string) {
    if (night) lights.push({ at: g.getTransform().translateSelf(x, z), radius, tint });
  }
  // The night wash goes over the opaque bodies but under the emitters.
  // Keep each light's own projection, even in the two split viewports.
  function illuminate() {
    g.save();
    g.globalCompositeOperation = "lighter";
    for (const { at, radius, tint } of lights) {
      g.setTransform(at);
      const r = radius * 4;
      const gradient = g.createRadialGradient(0, 0, 0, 0, 0, r);
      gradient.addColorStop(0, `${tint}94`);
      gradient.addColorStop(0.29, `${tint}46`);
      gradient.addColorStop(1, `${tint}00`);
      g.fillStyle = gradient;
      g.fillRect(-r, -r, 2 * r, 2 * r);
      foot(0, 0, radius * 0.67, radius * 0.69, `${tint}41`);
    }
    g.restore();
  }
  function face(x: number, z: number, w: number, d: number, fill: Fill) {
    g.fillStyle = fill;
    g.fillRect(x - w / 2, z - d / 2, w, d);
  }
  function plate(x: number, z: number, w: number, d: number, material: Fill = wood, lip = 0.09) {
    const stone = material === rock;
    const edge = stone ? "#444e49" : "#664332";
    const front = z + d * 0.5;
    face(x, z + lip * 0.5, w + cell, d + lip + cell, edge);
    face(x, front + 0.5 * lip, w, lip, stone ? "#75796b" : "#95613d");
    face(x, z, w, d, material);
    face(x, z - 0.5 * d + cell * 0.5, w, cell, "#fff2bc7d");
    face(x, front - cell * 0.5, w, cell, "#522e283c");
    face(x + w * 0.5 - cell * 0.5, z, cell, d, "#31191626");
  }
  function poly(points: readonly Point[], fill: Fill) {
    g.beginPath();
    for (const [x, z] of points) g.lineTo(x, z);
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  }
  function beam(x: number, y: number, u: number, v: number, width: number, material: Fill) {
    g.strokeStyle = material;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(u, v);
    g.stroke();
  }
  function foot(x: number, z: number, rx: number, rz: number, paint: Fill = "#31202b55") {
    // Reuse the projected outline of each size of bearing, cap and shadow
    // across the park. Integer cells bound the cache even during motion.
    const rows = Math.max(1, Math.round(rz / cell)),
      cols = Math.max(1, Math.round(rx / cell));
    const key = cols * 65536 + rows;
    let ring = ellipses.get(key);
    if (!ring) {
      ring = new Path2D();
      for (let i = -rows; i < rows; i++) {
        const u = (i + 0.5) / rows;
        const half = Math.max(1, Math.round(cols * Math.sqrt(1 - u * u)));
        ring.rect(-half * cell, i * cell, 2 * half * cell, cell);
      }
      ellipses.set(key, ring);
    }
    g.save();
    g.translate(x, z);
    g.fillStyle = paint;
    g.fill(ring);
    g.restore();
  }
  function boss(x: number, z: number, r: number, tint: Fill = brass) {
    foot(x, z + cell, r, r, "#573921");
    foot(x, z, r, r, tint);
    face(x - r * 0.36, z - r * 0.45, Math.max(cell, 0.71 * r), cell, "#ffedb7");
  }
  function lantern(x: number, z: number) {
    foot(x + 0.047, z, 0.157, 0.117);
    plate(x, z - 0.142, 0.173, 0.244, "#513526", 0.023);
    face(x, z - 0.148, 0.113, 0.177, "#ffe1a0");
    boss(x, z - 0.278, 0.111, "#915635");
    glow(x, z - 0.151, 0.162, "#ffb45e");
  }
  // z is at the upper lip. The lower ellipse and the two darker bands
  // expose the height of the sleeve even when its axis doesn't rotate.
  function drum(x: number, z: number, r: number, height: number, top: Fill = brass) {
    const edge = top === rock ? "#575948" : "#6e4329";
    foot(x + 0.032, z + height + cell, r + cell, r);
    foot(x, z + height, r, r, edge);
    face(x, z + 0.5 * height, r * 2, height, edge);
    foot(x, z + height * 0.64, r, r, top);
    foot(x, z + height * 0.64, r, r, "#40251e62");
    foot(x, z, r, r, top);
    face(x - r * 0.36, z - r * 0.83, r * 0.33, cell, "#ffefb993");
  }
  function trough(x: number, z: number, w: number, d: number) {
    face(x, z, w, d, gravel);
    face(x, z, w, d, "#159ba7ad");
    face(x, z - d * 0.5 + cell, w, 2 * cell, "#16465578");
    face(x, z + d * 0.5 - cell, w, cell, "#9bf9f7ad");
    face(x - w * 0.5 + cell, z, 2 * cell, d, "#16465559");
  }
  function jewel(x: number, z: number, side: number, light: string) {
    const r = side * 0.5,
      h = side * 0.29,
      d = r * 0.84;
    foot(x + 0.04, z + 0.039, r * 1.24, d, "#0d3d437d");
    const a: Point = [x - r, z - h],
      b: Point = [x, z + d - h],
      c: Point = [x + r, z - h];
    const crown: Point = [x, z - d - h];
    const near = [a, b, [x, z + d], [x - r, z]] as const;
    const far = [b, c, [x + r, z], [x, z + d]] as const;
    const top = [a, crown, c, b];
    poly(near, light);
    poly(near, "#25446485");
    poly(far, light);
    poly(far, "#14324240");
    poly(top, light);
    poly(top, "#fff9ce42");
    for (const [u, v] of [a, c]) {
      beam(x, z + d - h, u, v, cell, "#fffde4ce");
      beam(x, z - d - h, u, v, cell, "#fffde49c");
    }
    face(x, z + d - 0.5 * h, cell, h, "#fffde4b8");
    face(x - 0.16 * r, z - h - 0.37 * d, 0.67 * r, cell, "#fffde4");
  }
  return {
    wood,
    copper,
    rock,
    brass,
    gravel,
    face,
    plate,
    poly,
    beam,
    foot,
    boss,
    drum,
    trough,
    jewel,
    beginLighting,
    glow,
    illuminate,
    lantern,
  };
}
export type Joinery = ReturnType<typeof joinery>;
