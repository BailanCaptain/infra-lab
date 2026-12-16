import { art, P, mix, seedRand, shade, clamp } from "./raster.mjs";
import { equipment, floorUV } from "../../experiences/pixel-journey/modules/workshop-layout.js";

// Fired tiles. The window is strongest on the north-west bevels and broken
// along the grout. Colour changes in steps, like the rest of the pixel art.
export function tiles(n, floor) {
  const { buf, ox, oy, w } = floor.snap;
  const shadeColor = n ? "040c22" : "17273c";
  const sky = n ? "48bbb9" : "8ed4bc";
  const sun = n ? "99e3ce" : "fff5b1";
  const fringe = n ? "1d5481" : "e49851";
  for (let i = 0; i < buf.length; i++) {
    if (!buf[i]) continue;
    const x = (i % w) - ox,
      y = Math.floor(i / w) - oy;
    const [u, v] = floorUV(x, y);
    const a = (u + 512) % 32,
      b = (v + 512) % 32;
    const s = Math.floor((u + 512) / 32),
      t = Math.floor((v + 512) / 32);
    const tile = (s * 23 + t * 47 + s * t * 17) % 53;
    const k = y - 0.35 * x,
      q = x + 0.8 * y;
    let c = buf[i];
    const light = !n && ((c >> 8) & 255) > 155;
    // Reflect cool skylight in the two broad channels either side of the sun.
    const west = clamp(1 - Math.abs(x - 83 + 0.28 * (y - 329)) / 121);
    const east = clamp(1 - Math.abs(x - 387 + 0.14 * (y - 280)) / 125);
    const bounce = clamp((y - 255) / 87) * Math.max(west, east);
    const depth = clamp((y - 378) / 145) + clamp((x - 552) / 300);
    const foot = clamp((Math.max(3 - u - 174, 4 - v - 250) + 14) / 18);
    const dark = Math.floor(26 * clamp(0.08 + depth * 0.29 + foot * 0.47 + (tile % 5) * 0.012)) / 26;
    const band = Math.max(0, 1 - Math.abs(k - 204) / 77) * clamp((604 - q) / 255);
    if (light) {
      c = mix(c, sun, Math.floor(band * 10) / 16);
    } else {
      const spill = clamp(1 - Math.abs(k - 275) / 41) * clamp((702 - q) / 210);
      c = mix(c, shadeColor, dark * (n ? 0.59 : 1));
      if (spill) c = mix(c, fringe, Math.round(spill * 8) / 32);
      if (bounce) c = mix(c, sky, Math.round(bounce * 7) / (n ? 47 : 38));
    }
    // A thin interrupted bevel on the window-facing edge of each tile.
    if (a < 1 || b < 1) c = mix(c, shadeColor, light ? 0.09 : 0.16);
    else if ((a < 1.5 && b < 24 - (tile % 15)) || (b > 31 && a > tile % 26)) {
      c = mix(c, light ? sun : sky, light ? 0.32 : 0.14);
    } else if (a < 3 && b < 3 && tile % 5 === 1) c = mix(c, shadeColor, 0.24);
    else if ((a > 29 || b > 29) && tile % 3) c = mix(c, shadeColor, 0.045);
    buf[i] = c;
  }
  // Occasional glints at grazing incidence. Avoid a uniform film of noise.
  const r = seedRand(675);
  for (const [x, y, rx, ry] of [
    [73, 359, 90, 49],
    [221, 327, 66, 19],
    [349, 351, 76, 63],
    [134, 258, 43, 49],
  ]) {
    for (let j = 0; j < 62; j++) {
      const dy = r(-ry, ry),
        dx = r(-rx, rx),
        a = x + dx,
        b = y + dy;
      const f = 1 - (dy / ry) ** 2 - (dx / rx) ** 2;
      if (f <= 0 || !floor.get(a, b)) continue;
      floor.rect(a, b, r(2, 12), 1, mix(floor.get(a, b), n ? sky : sun, f * r(4, 16) * 0.01));
    }
  }
}

// Project each instrument across its two bottom edges. Sample the *painted*
// face, rather than a bright ellipse. Broken horizontal strokes imply a satin
// glaze, so the reflection does not compete with the real moving instruments.
function reflect(n, g, sprite, u, v, w, d, r) {
  const [corner, base] = P(u + w, v + d);
  const [a, b] = P(u, v + d);
  const start = Math.floor(b),
    end = Math.ceil(base);
  for (let y = start; y < end + 50; y++) {
    const spread = r(-2, 2),
      glint = r(4, 10) / 10;
    for (let x = a; x <= corner + d; x++) {
      const sy = Math.round(base - Math.abs(corner - x) * 0.5);
      const height = y - sy;
      if (height < 0 || height > 48) continue;
      const surface = g.get(x, y);
      const offset = Math.round((spread + Math.sin(x * 0.32 + y * 4.4)) * (0.18 + height / 42));
      const sample = sprite.get(x + offset, sy - height * 1.24 - 4);
      if (!sample || !surface) continue;
      const strength = (1 - height / 49) ** 0.8;
      const lum = Math.max(sample & 255, (sample >> 8) & 255);
      const emission = lum > 188 ? (n ? 0.31 : 0.29) : n ? 0.29 : 0.45;
      const alpha = Math.round(15 * strength * emission * glint) / 15;
      const tint = lum > 188 ? sample : mix(sample, n ? "0d2342" : "151e35", 0.53);
      if (alpha) g.set(x, y, mix(surface, tint, alpha));
    }
  }
}

export function contacts(n, out) {
  const shadows = art(),
    r = seedRand(4021);
  const ink = n ? "030921" : "1c1a34";
  const penumbra = n ? "070d29" : "252141";
  for (const [id, [u, v, w, d]] of Object.entries(equipment)) {
    const sprite = id === "benchmark" ? out.spool : id === "request" ? out.crt : out[id];
    reflect(n, out.floor, sprite, u, v, w, d, r);
    if (id === "request" || id === "benchmark") continue;
    const cast = id === "4" ? 31 : id === "8" ? 33 : 17;
    for (const [s, opacity] of [
      [5, 0.1],
      [2, 0.17],
      [0, 0.34],
    ]) {
      shadows.plate(
        [
          [u - 1, v - s],
          [u + w, v - 1 - s],
          [u + w + cast + s, v + 2],
          [u + w + cast + s, v + d - 4],
          [u + w + 6, v + d + 3 + s],
          [u - 1, v + d + 3 + s],
        ],
        shade(penumbra, opacity),
      );
    }
    for (const [s, opacity] of [
      [4, 0.26],
      [2, 0.44],
      [1, 0.62],
      [0, 0.82],
    ]) {
      shadows.roof(u - s, v - s, 0, w + 2 * s, d + 2 * s, shade(ink, opacity));
    }
  }
  out.floor.over(shadows);
}
