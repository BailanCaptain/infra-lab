import { mix, clamp, shade, pal } from "./raster.mjs";

const step = (x, n = 32) => Math.round(clamp(x) * n) / n;
function grade(g, fn) {
  const { w, buf, ox, oy } = g.snap;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] >>> 24 === 255) buf[i] = fn((i % w) - ox, Math.floor(i / w) - oy, buf[i], i);
  }
}

function enamel(g, n, kind) {
  const { w, h, buf } = g.snap;
  // Profile of each column gives a falloff along the vertical face without
  // putting highlights in the transparent gaps between instruments.
  const top = new Int16Array(w).fill(h),
    bottom = new Int16Array(w);
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] >>> 24 !== 255) continue;
    const x = i % w,
      y = Math.floor(i / w);
    top[x] = Math.min(top[x], y);
    bottom[x] = y;
  }
  const [sun, shadeColor, sky, edge, bounce] = pal(
    n ? "87c4d4 020c24 289ab4 72cdde f59443" : "ffda79 101832 5db2b0 fff6c9 d67448",
  );
  grade(g, (x, y, c, i) => {
    const col = i % w;
    const dy = Math.floor(i / w) - top[col],
      foot = bottom[col] - Math.floor(i / w);
    const len = Math.max(1, bottom[col] - top[col]);
    const pos = dy / len;
    const r = c & 255,
      green = (c >> 8) & 255,
      b = (c >> 16) & 255;
    const bright = r > 202 && green > 161;
    const steel = b >= r - 16 && b > 35;
    const band = (x + y * 0.56 + 1331) % 74;
    const thin = band > 6 && band < 8,
      wide = band < 4 || (band > 15 && band < 28);
    // Cool contact shade, sky at the crown and a narrow glint in the enamel.
    const facing = steel ? 1 : 0.57;
    const shade = clamp((pos - 0.38) * 0.44) + clamp((10 - foot) / 10) * 0.24;
    if (!bright) c = mix(c, shadeColor, step(shade * (n ? 0.62 : 0.81)));
    if (dy < len * 0.34 && !bright) {
      const angle = clamp(1 - pos / 0.34);
      const spill = step(angle * (n ? 0.38 : 0.32) * facing);
      c = mix(c, sky, spill);
      if (!n && green > 95) c = mix(c, sun, step(angle * (x < 452 ? 0.52 : 0.28)));
    }
    if (steel && green > 54 && (thin || wide)) {
      c = mix(c, edge, step((thin ? 0.17 : 0.075) * (1 - pos * 0.63)));
    }
    const front = buf[i - 1] >>> 24 < 245;
    const crown = buf[i - w] >>> 24 < 245;
    if ((front || crown) && pos < 0.91) {
      const exposure = n ? 0.39 : 0.57;
      c = mix(c, crown && x > 513 ? sky : sun, step((1 - pos) * exposure));
    } else if (foot < 9 && !bright && green > 60) {
      c = mix(c, bounce, step((9 - foot) * 0.017));
    }
    if (kind === "upRoom" && !n) {
      const q = y - 0.34 * x;
      if (q < -81 && q > -100) c = mix(c, sun, step(green > 80 ? 0.23 : 0.09));
    }
    return c;
  });
}

function atmosphere(n, out) {
  const warm = n ? "4ddef8" : "ffe49a";
  const shadeColor = n ? "07142b" : "33283a";
  const { amb } = out;
  // Low morning light is interrupted by the steel window frames. These shafts
  // are part of the existing atmospheric sprite, including over the staircase.
  for (let y = -22; y < 321; y++) {
    for (let x = -60; x < 427; x++) {
      const k = y - 0.53 * x;
      const gate = clamp((x + 50) / 154) * clamp((420 - x) / 217) * clamp((315 - y) / 60);
      const ray = (center, radius) => clamp((radius - Math.abs(k - center)) / 4);
      const interval =
        ray(14, 8) * 0.45 + ray(40, 15) + ray(67, 5) * 0.56 + ray(124, 14) * 0.6 + ray(157, 21) * 0.8;
      const s = step(gate * interval * (n ? 0.054 : 0.137), 96);
      if (s <= 0) continue;
      const old = amb.get(x, y);
      const alpha = (old >>> 24) / 255;
      amb.set(x, y, shade(warm, s + alpha * (1 - s)));
    }
  }
  grade(out.wall, (x, y, c) => {
    if (x < 341) {
      const f = Math.max(0, 1 - Math.hypot((x - 78) / 143, (y - 54) / 138));
      if (y > 227 - x * 0.5) {
        const foot = 270 - x * 0.5 - y;
        const color = mix(c, shadeColor, step((1 - foot / 42) * 0.5));
        return mix(color, warm, step(clamp((foot - 21) / 19) * (n ? 0.12 : 0.27)));
      }
      return mix(c, warm, step(f * (n ? 0.18 : 0.37)));
    }
    const k = (y - 0.5 * x + 510) % 94;
    const lum = (c >> 8) & 255;
    const slant = clamp((x - 399) / 340);
    const f = clamp(1 - Math.hypot((x - 610) / 85, (y - 105) / 82));
    if (lum > 155 && x < 647 && y > 19) return c;
    c = mix(c, shadeColor, step((k / 94) * 0.14 + slant * (n ? 0.21 : 0.36)));
    const sun = clamp(1 - Math.abs(y - 0.35 * x + 124) / 50) * (1 - slant);
    if (!n && sun > 0) c = mix(c, "ffc571", step(sun * 0.32));
    if (f > 0) c = mix(c, n ? "ffa437" : "ffca72", step(f * f * (n ? 0.5 : 0.33)));
    return c;
  });
  grade(out.deck, (x, y, c) => {
    const k = y - 0.5 * x;
    const falloff = clamp((x - 380) / 310),
      shade = clamp((-122 - k) / 41);
    const light = clamp(1 - Math.abs(y - 0.32 * x + 29) / 44);
    const spot = clamp(1 - Math.hypot((x - 584) / 63, (y - 175) / 36));
    const light2 = clamp(1 - Math.hypot((x - 506) / 76, (y - 158) / 39));
    c = mix(c, shadeColor, step(0.13 + 0.32 * falloff + 0.16 * shade));
    if (!n) c = mix(c, "ffb954", step((1 - falloff) * 0.43 * light));
    return mix(c, "ffc05b", step((spot + light2 * 0.58) * (n ? 0.42 : 0.27)));
  });
}

export function materials(n, out) {
  atmosphere(n, out);
  for (const id of [4, 5, 6, 7, 8, "upRoom", "spool", "network", "hardware", "crt"]) {
    enamel(out[id], n, id);
  }
  // Indirect rosin light at the stair noses; warm edges, cooler deep risers.
  for (const id of [
    "stepHigh",
    "stepLow",
    "stepGate",
    "bottom",
    "middle",
    "supports",
    "nearColumns",
    "deckRail",
  ]) {
    const post = id === "supports" || id === "nearColumns";
    grade(out[id], (x, y, c) => {
      const k = (y - x * 0.35 + 640) % 40;
      const beam = clamp((k - 3) / 4) * clamp((40 - k) / 5);
      const lit = clamp((350 - x) / 80) * clamp((304 - y) / 65);
      const bright = ((c >> 8) & 255) > 100;
      const f = lit * beam * (bright ? 0.34 : 0.14);
      const s = (1 - lit * beam) * (post ? 0.44 : 0.23);
      c = mix(c, n ? "09172f" : "291e39", step(s));
      if (f > 0) c = mix(c, n ? "3499bb" : "ffdc72", step(f * (n ? 0.65 : 1)));
      return c;
    });
  }
}
