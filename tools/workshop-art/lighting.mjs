import { art, seedRand, P, shade, mix, clamp } from "./raster.mjs";
import { style } from "./stage.mjs";
const each = (g, fn) => {
  const { w, buf, ox, oy } = g.snap;
  for (let i = 0; i < buf.length; i++)
    if (buf[i] >>> 24 === 255) buf[i] = fn((i % w) - ox, Math.floor(i / w) - oy, buf[i]);
};
export function light(n, out) {
  const { U } = style(n),
    r = seedRand(570);
  const dark = n ? "061027" : "242842";
  // Through-glass colour. Distinct low-key rainy sky and warm westerly sunset.
  each(out.wall, (x, y, c) => {
    if (n && x > 340) return mix(c, "08152a", 0.31);
    const bright = clamp((157 - y - x * 0.23) / 55);
    if (x > 344) return mix(c, "492949", 0.32 * (1 - bright));
    if (!n && y > 230 - x * 0.5) return mix(c, "784536", 0.22);
    return n ? mix(c, "1a5471", 0.07) : mix(c, "ffd875", bright * 0.09);
  });
  // Open lattice and window frames project along the direction of the low sun.
  const stencil = art(),
    m = art(),
    g = out.floor;
  const black = "151c2b";
  for (let j = 0; j < 16; j++) {
    const z = 32 + j * 4,
      y = -20 - 8 * j,
      a = 1.08 * z,
      b = 0.43 * z;
    const shape = (x0, x1, y0, y1, level) =>
      stencil.poly(
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ].map(([u, v]) => {
          const [x, y] = P(u, v);
          return [x + a, y + b];
        }),
        level,
      );
    shape(-104, -102, y, y - 9, "000003");
    shape(-66, -64, y, y - 9, "000003");
    shape(-102, -66, y, y - 5, "000003");
  }
  const brush = (x, y, l, h, c) => {
    m.poly(
      [
        [x - l, y - 1],
        [x - l * 0.45, y - h],
        [x + 1, y - h],
        [x + l, y - 1],
        [x + l - 2, y + 2],
        [x, y + h],
        [x - l * 0.6, y + h - 1],
      ],
      c,
    );
  };
  for (const [x, y, w, h] of [
    [185, 331, 50, 11],
    [148, 318, 29, 9],
    [39, 310, 34, 9],
    [78, 255, 12, 8],
    [373, 339, 38, 9],
    [328, 325, 14, 4],
    [96, 220, 11, 4],
    [129, 281, 28, 5],
    [337, 303, 22, 5],
    [198, 187, 26, 6],
  ]) {
    m.line(x - 34, y - 9, x + w, y + 5, black);
    for (let k = 0; k < w * 1.27; k++) {
      const dx = r(-w, w),
        dy = dx * 0.28 + r(-h, h);
      if (Math.abs(dy - dx * 0.28) < h * (1 - (dx / w) ** 2) + r(-3, 4))
        brush(x + dx, y + dy, r(2, 6), r(1, 3), black);
    }
  }
  const lamps = [
    [312, 199, 54, 27, 1],
    [438, 326, 14, 16, 0.65],
    [462, 336, 12, 14, 0.35],
    [485, 347, 12, 14, 0.5],
    [348, 205, 10, 24, 0.2],
    [524, 294, 7, 20, 0.24],
    [193, 255, 23, 24, 0.22],
    [230, 309, 16, 18, 0.27],
  ];
  const reflection = art();
  function slab(x, y, w, h, col, alpha) {
    for (let i = 0; i < h; i++) {
      const l = i / h,
        half = w * (0.66 + Math.abs(2 * l - 1) * 0.4) * r(72, 108) * 0.01;
      const left = x - half + r(-2, 2),
        q = r(55, 98) * 0.01;
      for (let j = 0; j < 2 * half; j++) {
        const s = clamp(1 - (j / half - 1) ** 2);
        if (r() < 0.07) continue;
        reflection.set(left + j, y + i, shade(col, clamp(q * s * (1 - l) * alpha)));
      }
    }
  }
  if (n) {
    slab(311, 197, 24, 109, "ff9225", 0.93);
    slab(309, 205, 6, 89, "ffd16b", 0.78);
    for (const [x, y] of [
      [432, 321],
      [452, 333],
      [473, 343],
      [182, 257],
      [229, 307],
      [266, 241],
      [442, 249],
    ])
      slab(x, y, 7, 52, "ff8026", 0.68);
    slab(148, 211, 18, 130, "4ecab7", 0.46);
    slab(110, 239, 24, 91, "5bc8cb", 0.45);
  } else slab(304, 204, 13, 70, "ffc554", 0.22);
  each(g, (x, y, c) => {
    const s = x + y * 0.8,
      sun = y - x * 0.35,
      v = (c >> 8) & 255;
    if (n) {
      c = mix(c, dark, clamp(0.53 + (x - 380) * 0.00067 - v / 226, 0.08, 0.7));
      if (sun > 118 && sun < 273 && s < 625 && v > 69)
        c = mix(c, "139aa1", clamp(0.27 - (y - 241) * 0.002, 0, 0.25));
    } else {
      c = mix(c, "353444", clamp((x - 310) * 0.001, 0.015, 0.33));
      if (v > 157) c = mix(c, "ffdf92", clamp(0.51 - (y - 267) * 0.004, 0.2, 0.68));
      if (v < 120 && y > 280) c = mix(c, "48665d", 0.2);
    }
    if (m.get(x, y)) c = mix(c, n ? "0c2236" : "46584b", n ? 0.64 : 0.58);
    if (stencil.get(x, y) && x < 420) c = mix(c, n ? "07142b" : "33384a", n ? 0.5 : 0.51);
    if (y > 196 && y < 274 && Math.abs(x - 302) < 68) c = mix(c, n ? "08132a" : "233345", 0.14);
    for (const [cx, cy, rx, ry, k] of lamps) {
      const f = clamp(1 - ((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2);
      if (f > 0)
        c = mix(c, n ? mix("d66723", "ffda65", Math.floor(f * 6) / 6) : "ffcb63", f * k * (n ? 0.91 : 0.51));
    }
    const rc = reflection.get(x, y);
    if (rc) c = mix(c, rc, (rc >>> 24) / 255);
    return c;
  });
  each(out.bay, (_x, _y, c) => (n ? mix(c, "0d182a", 0.14) : c));
  // Illumination inside the drums and the archive. The near edge catches the window.
  for (const key of [
    "supports",
    "nearColumns",
    "deck",
    "deckRail",
    "upRoom",
    "hanging",
    "rearRoom",
    "bottom",
    "bottomRail",
    "middle",
    "middleRail",
    "stepGate",
    "stepLow",
    "stepHigh",
    "guardGate",
    "guardLow",
    "guardHigh",
    "crt",
    "spool",
  ]) {
    const isStair =
      key.includes("step") || key.includes("guard") || key.includes("bottom") || key.includes("middle");
    each(out[key], (x, y, c) => {
      const red = c & 255,
        green = (c >> 8) & 255,
        blue = (c >> 16) & 255;
      const lit = green > 170 && red > 190,
        steel = blue > red;
      let cold = n ? "0a132b" : "292640",
        exposure = 0;
      if (isStair) {
        const col = (y - 0.32 * x + 5000) % 46;
        const window = col < 8 || y + x * 0.45 > 317;
        exposure = n ? (lit ? 0.05 : window ? 0.42 : 0.26) : window ? 0.32 : 0.025;
        if (!n && !window && red > 166 && red > green && green > 89) c = mix(c, "ffc043", 0.14);
        if (n && steel && x < 266 && blue > 69 && !window) c = mix(c, "45819a", 0.36);
      } else if (key === "rearRoom") exposure = n ? 0.36 : 0.45;
      else if (key === "upRoom" || key === "deck" || key === "deckRail") exposure = n ? 0.32 : 0.15;
      else if (key === "spool") exposure = n ? 0.24 : 0.04;
      else if (key === "crt") exposure = 0.03;
      else exposure = n ? 0.29 : 0.08;
      if (lit && n) exposure *= 0.06;
      if ((key === "upRoom" || key === "crt") && !lit) {
        const a = key === "crt" ? [310, 158, 35, 34] : [528, 123, 58, 33];
        const f = clamp(1 - ((x - a[0]) / a[2]) ** 2 - ((y - a[1]) / a[3]) ** 2);
        if (f > 0) {
          exposure *= 1 - f;
          c = mix(c, n ? "ffbd4e" : "ffe492", f * clamp(green / 190, 0.04, 0.48) * (n ? 0.91 : 0.58));
        }
      }
      if (!n && key === "deck" && (y - x * 0.2 + 100) % 47 < 11) exposure += 0.18;
      return mix(c, cold, exposure);
    });
  }
  // Small pools of hot light are baked into separate depth planes.
  function beam(g, x, y, w, h, c, a) {
    for (let j = 0; j < h; j++) {
      const half = 6 + w * (j / h),
        p = clamp(1 - j / h) ** 0.8;
      for (let i = -Math.floor(half); i <= half; i++) {
        const f = clamp((half - Math.abs(i)) * 0.23);
        g.set(x + i, y + j, shade(c, (a * Math.round(p * f * 16)) / 16));
      }
    }
  }
  function glow(g, x, y, w, h, c, a) {
    for (let j = -h; j <= h; j++)
      for (let i = -w; i <= w; i++) {
        const f = clamp(1 - Math.hypot(i / w, j / h));
        if (f > 0 && a * f * f > 0.006) {
          const k = g.get(x + i, y + j);
          if (k && k >>> 24 > a * f * f * 255) continue;
          g.set(x + i, y + j, shade(c, Math.round(a * f * f * 48) / 48));
        }
      }
  }
  const underGlow = art(),
    upperGlow = art(),
    lowGlow = art();
  beam(underGlow, 311, 132, 50, 92, n ? "ffad35" : "ffd870", n ? 0.54 : 0.21);
  glow(underGlow, 312, 162, 58, 68, "ffb23f", n ? 0.53 : 0.31);
  beam(upperGlow, 528, 106, 28, 36, "ffc344", n ? 0.42 : 0.14);
  glow(upperGlow, 528, 106, 24, 19, "ffd156", n ? 0.64 : 0.25);
  glow(upperGlow, 454, 83, 26, 33, "ff7326", n ? 0.26 : 0.1);
  for (let i = 0; i < 4; i++) {
    const x = 212 + i * 16,
      y = 253 + i * 16;
    glow(lowGlow, x, y, 17, 9, n ? "f37525" : "ffad3a", n ? 0.36 : 0.11);
  }
  const thin = art();
  for (let j = 0; j < 16; j++) {
    const v = -20 - 8 * j,
      z = 32 + 4 * j;
    if (j % 3 === 0) {
      const [x, y] = P(-84, v, z);
      thin.front(-88, v, z, 8, 3, n ? "a84c27" : "aa4822", U);
      thin.front(-87, v, z + 1, 6, 1, n ? "ffbf55" : "ffd990");
      thin.stroke(
        [
          [-87, v, z + 2],
          [-82, v, z + 2],
        ],
        "fff7bb",
      );
      glow(lowGlow, x, y, 21, 13, n ? "ff8022" : "ffe38b", n ? 0.42 : 0.12);
    }
  }
  const amb = art();
  glow(amb, n ? 93 : 54, n ? 29 : 43, 135, 132, n ? "60ffff" : "ffcc66", n ? 0.09 : 0.24);
  glow(amb, 226, 155, 110, 106, n ? "008cbd" : "ffab62", n ? 0.04 : 0.085);
  glow(amb, 81, 210, 132, 95, n ? "39bff2" : "ffc36d", n ? 0.05 : 0.105);
  out.risers = thin;
  out.stairGlow = lowGlow;
  out.upperGlow = upperGlow;
  out.underGlow = underGlow;
  out.amb = amb;
}
