import { art, clamp, mix, P, pal } from "./raster.mjs";
import { equipment, scopeTrace } from "../../experiences/pixel-journey/modules/workshop-layout.js";

// Only the instruments, woodwork, and fine rails need half-pixel details.
// Each still occupies the same logical footprint and costs one drawImage.
export const detailed = new Set([
  "4",
  "5",
  "6",
  "7",
  "8",
  "spool",
  "pot",
  "deck",
  "railing",
  "flight",
  "guard",
  "gate",
  "gateRail",
  "footRail",
  "foot",
  ...Array.from({ length: 12 }, (_, frame) => "turn" + frame),
]);

// Round a convex corner only if two continuous edges meet there. Never mix
// across the silhouette. The same alpha is used to mask a passing character.
function refine({ b, x, y }) {
  const { w, h, buf } = b.snap;
  const result = art(w * 2, h * 2, -x * 2, -y * 2),
    pixels = result.snap.buf;
  const alike = (a, b) =>
    a === b ||
    (a >>> 24 === b >>> 24 &&
      Math.abs((a & 255) - (b & 255)) +
        Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) +
        Math.abs(((a >> 16) & 255) - ((b >> 16) & 255)) <
        30);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = i + j * w,
        c = buf[k];
      if (!c) continue;
      const at = 2 * i + j * w * 4;
      pixels[at] = pixels[at + 1] = pixels[at + 2 * w] = pixels[at + 2 * w + 1] = c;
      if (i === 0 || j === 0 || i === w - 1 || j === h - 1 || c >>> 24 !== 255) continue;
      const l = buf[k - 1],
        r = buf[k + 1],
        t = buf[k - w],
        d = buf[k + w];
      if (alike(l, r) || alike(t, d)) continue;
      if (l >>> 24 === 255 && alike(l, t)) pixels[at] = l;
      if (r >>> 24 === 255 && alike(r, t)) pixels[at + 1] = r;
      if (l >>> 24 === 255 && alike(l, d)) pixels[at + 2 * w] = l;
      if (r >>> 24 === 255 && alike(r, d)) pixels[at + 2 * w + 1] = r;
    }
  }
  return result;
}

export function engrave(id, sprite, n) {
  const g = refine(sprite);
  const [ink, bevel, steel, edge, shine, brass, cream, paper, glow, red, glass, teal, aqua] = pal(
    n
      ? "08162d 153148 255671 42768b 72a8b4 c27c40 ffe185 f1b75f fff9c1 d95636 062035 1f766f 87ffd3"
      : "22233a 273e46 43605e 63877a a0c3a1 c67b35 ffe194 ffd876 fff9ce b33c24 0d313a 217465 82f7ad",
  );
  const [u, v, w, d] = equipment[id === "spool" || id.startsWith("turn") ? "benchmark" : id] ?? [0, 0];
  const p = (x, y, z) => P(u + x, v + y, z).map((t) => Math.round(t * 2));
  const mark = (x, y, z, c) => g.set(...p(x, y, z), c);
  const rule = (a, b, c) => g.line(...p(...a), ...p(...b), c);
  function screw(x, y, z, c = shine) {
    const [a, b] = p(x, y, z);
    g.rect(a - 1, b - 1, 3, 3, ink);
    g.rect(a - 1, b - 1, 2, 2, c);
    g.set(a, b - 1, bevel);
  }
  function louvres(x, y, z, length, count, pitch = 3) {
    for (let i = 0; i < count; i++) {
      const h = z - i * pitch;
      rule([x, y, h], [x, y + length, h], ink);
      rule([x, y, h - 0.5], [x, y + length, h - 0.5], bevel);
      rule([x, y, h - 1], [x, y + length, h - 1], steel);
      rule([x, y + 1, h - 1.5], [x, y + length - 1, h - 1.5], i % 3 ? edge : mix(shine, edge, 0.45));
    }
  }
  function plate(x, y, z, l, h) {
    const wire = [
      [y, z],
      [y + l, z],
      [y + l, z + h],
      [y, z + h],
      [y, z],
    ];
    g.wire(
      wire.map(([a, b]) => p(x, a, b)),
      ink,
    );
    rule([x, y + 0.5, z + 0.5], [x, y + l - 0.5, z + 0.5], edge);
    rule([x, y + l - 0.5, z + 0.5], [x, y + l - 0.5, z + h - 0.5], edge);
    for (const a of [y + 1.5, y + l - 1.5]) for (const b of [z + 1.5, z + h - 1.5]) screw(x, a, b, edge);
  }
  function bezel(x, y, z, l, h) {
    rule([x, y, z + h], [x + l, y, z + h], shine);
    rule([x, y, z], [x + l, y, z], ink);
    rule([x, y, z], [x, y, z + h], edge);
    rule([x + l, y, z], [x + l, y, z + h], ink);
  }
  // Glass phosphor, edge falloff, ruled graticule and white-hot trace.
  function scope(x, y, z, l, h) {
    bezel(x - 0.5, y, z - 0.5, l + 1, h + 1);
    const line = [];
    for (let i = 0; i <= l * 2; i++) {
      const a = i / l - 1;
      for (let j = 0; j <= h * 2; j++) {
        const b = j / h - 1;
        const f = clamp(1 - a * a * 0.71 - b * b * 0.76);
        let c = mix(ink, glass, 0.7);
        if (Math.abs(a) + Math.abs(b) > 1.9) c = ink;
        else {
          c = mix(c, teal, Math.floor(f * 4) * (n ? 0.14 : 0.095));
          if (i % 8 === 0 || j % 8 === 0) c = mix(c, aqua, 0.085);
          if (i === l || j === h) c = mix(c, aqua, 0.14);
          if (i - j * 0.39 > 6 && i - j * 0.39 < 15 && b > -0.3) c = mix(c, shine, 0.13);
        }
        mark(x + i / 2, y, z + j / 2, c);
      }
      const t = i / (2 * l);
      if (i >= 2 && i < 2 * l - 1) line.push(p(x + i / 2, y, z + h * scopeTrace(t)));
    }
    for (const [a, b] of line) {
      for (let j = -3; j <= 3; j++) {
        g.set(a, b + j, mix(g.get(a, b + j), aqua, (4 - Math.abs(j)) * 0.135));
      }
    }
    g.wire(line, aqua);
    rule([x + 2, y, z + h - 0.5], [x + l * 0.4, y, z + h - 0.5], teal);
  }
  function keys(x, y, z, cols, rows) {
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = x + 3 * i,
          b = y + 3 * j,
          hi = i >= cols - 2 ? brass : shine;
        g.poly(
          [
            [a, b],
            [a + 2.5, b],
            [a + 2.5, b + 2.5],
            [a, b + 2.5],
          ].map(([u, v]) => p(u, v, z)),
          bevel,
          ink,
        );
        rule([a, b + 1.5, z], [a + 2, b + 1.5, z], hi);
        mark(a, b + 1, z, i >= cols - 2 ? paper : cream);
      }
    }
  }
  // Fine brass catches and split highlights break up the painted runs
  // of the near handrails. All points follow the same step pitch as the feet.
  if (["guard", "gateRail", "footRail"].includes(id)) {
    const edgeColor = n ? "956051" : "efa356";
    function rail(a, b, count) {
      const pt = (t, z) => a.map((q, i) => q + (b[i] - q) * t + (i === 2 ? z : 0));
      rule(pt(0, 19), pt(1, 19), edgeColor);
      rule(pt(0, 18), pt(1, 18), n ? "4a2b36" : "95412a");
      for (let j = 0; j <= count; j++) {
        const t = j / count;
        const foot = pt(t, 0);
        const [x, y, z] = foot;
        rule([x, y, z + 1], [x, y, z + 18], n ? "603c3a" : "ba5937");
        const [u, v] = p(...pt(t, 19));
        g.rect(u - 2, v - 2, 5, 3, n ? "794742" : "d9753a");
        g.rect(u - 2, v - 2, 4, 1, n ? brass : cream);
        mark(x, y, z + 2, n ? edge : cream);
        if (j < count) rule(pt(t + 0.04 / count, 19), pt(t + 0.29 / count, 19), n ? brass : cream);
      }
    }
    if (id === "guard") {
      rail([-64, -20, 32], [-64, -60, 52], 2);
      rail([-64, -116, 80], [-64, -148, 96], 2);
    } else if (id === "gateRail") rail([-64, -60, 52], [-64, -116, 80], 3);
    else if (id === "footRail") {
      rail([-104, 20, 32], [-64, 20, 32], 2);
      rail([-64, 20, 32], [0, 20, 0], 3);
    }
  }
  if (id === "flight" || id === "gate") {
    for (let i = 0; i < 16; i++) {
      if ((i >= 5 && i < 12) !== (id === "gate")) continue;
      const y = -20 - i * 8,
        z = 36 + i * 4;
      for (const x of [-102, -68]) {
        rule([x, y - 6, z], [x, y - 1, z], n ? bevel : brass);
        mark(x, y - 3, z, n ? edge : cream);
      }
      rule([-97, y - 2, z], [-77, y - 2, z], n ? "765644" : "cb783f");
      rule([-101, y, z], [-91, y, z], n ? "b37947" : glow);
    }
  }
  if (id === "foot") {
    for (let i = 0; i < 8; i++) {
      const x = -i * 8,
        z = (i + 1) * 4;
      for (const y of [-17, 16]) {
        mark(x - 6, y, z, ink);
        mark(x - 5.5, y, z, brass);
      }
      rule([x - 1, -16, z], [x - 1, -3, z], n ? steel : "d59055");
      rule([x - 2, 8, z], [x - 2, 14, z], n ? brass : paper);
    }
    for (let y = -16; y < 17; y += 4) mark(2, y, 0, ink);
  }
  if (id === "4") {
    plate(w, 4, 8, 33, 13);
    louvres(w, 7, 18, 15, 3);
    for (let i = 0; i < 3; i++) {
      const x = 3 + i * 12;
      bezel(x, d, 8, 10, 12);
      rule([x + 3, d, 12], [x + 7, d, 12], ink);
      rule([x + 3, d, 12.5], [x + 7, d, 12.5], brass);
      rule([x + 4, d, 16], [x + 6, d, 16], bevel);
    }
    keys(5, 21, 31, 10, 3);
    rule([5, 19, 40], [33, 19, 40], brass);
    rule([8, 8, 63], [31, 8, 63], glow);
    rule([12, 8, 61], [20, 8, 61], red);
    rule([15, 14, 45], [28, 14, 45], cream);
    for (let i = 0; i < 6; i++) for (const x of [9, 30]) mark(x, 8, 51 + 2 * i, ink);
  }
  if (id === "5") {
    plate(w, 4, 10, 30, 39);
    louvres(w, 7, 46, 22, 5);
    // The copper lead hangs in front of the vents and terminates in a crimp.
    const cord = Array.from({ length: 65 }, (_, i) => {
      const t = i / 64;
      return [...p(40 + 2 * t, 12 + 15 * t, 55 - 21 * t - 24 * t * (1 - t)), t];
    });
    for (const [a, b] of cord) g.rect(a - 2, b, 7, 2, ink);
    for (const [a, b, t] of cord) {
      g.rect(a - 1, b, 4, 2, red);
      g.rect(a - 1, b, 2, 1, t < 0.15 || t > 0.8 ? paper : brass);
    }
    screw(w, 27, 34, brass);
    for (let i = 0; i < 6; i++) rule([w, 7 + i * 4, 15], [w, 7 + i * 4, 22], steel);
    for (let j = 0; j < 5; j++)
      for (let i = 0; i < 3; i++) {
        const x = 4 + 11 * i,
          y = d + (j === 3 && i === 1 ? 6 : j === 1 && !i ? 3 : 0),
          z = 11 + j * 8;
        rule([x + 0.5, y, z + 6], [x + 9, y, z + 6], edge);
        rule([x + 3, y, z + 3.5], [x + 7, y, z + 3.5], brass);
        rule([x + 2, y, z + 1], [x + 7, y, z + 1], ink);
        mark(x + 8, y, z + 4, cream);
      }
  }
  if (id === "6") {
    scope(5, 10, 28, 15, 10);
    plate(w, 6, 6, 31, 11);
    louvres(w, 10, 15, 22, 3);
    for (let i = 0; i < 5; i++) rule([44 + i * 2, 9, 35], [44 + i * 2, 23, 35], shine);
    for (const x of [21, 39]) for (const y of [13, 27]) screw(x, y, 31, cream);
    for (let i = 0; i < 12; i++) {
      mark(22 + i * 1.4, 12, 31, cream);
      mark(22 + i * 1.4, 28, 31, brass);
    }
  }
  if (id === "7") {
    plate(53, 10, 15, 26, 39);
    louvres(53, 13, 50, 20, 5);
    louvres(53, 13, 30, 20, 4);
    for (let j = 0; j < 2; j++) {
      const x = 1 + 29 * j,
        y = 36 + 3 * j;
      bezel(x + 1, y, 13, 21, 43);
      for (let i = 0; i < 4; i++) {
        const z = 17 + i * 7;
        rule([x + 4, y, z + 4.5], [x + 18, y, z + 4.5], j ? edge : brass);
        rule([x + 5, y, z + 2], [x + 12, y, z + 2], j ? teal : brass);
        mark(x + 16, y, z + 2.5, i === 2 ? red : cream);
      }
      for (let i = 0; i < 4; i++) mark(x + 6 + i * 3, y, 51, cream);
      for (const z of [14, 55]) for (const a of [x + 2, x + 20]) screw(a, y, z);
    }
  }
  if (id === "8") {
    scope(5, 25, 49, 37, 21);
    for (let i = 0; i < 2; i++) {
      const x = 4 + 20 * i;
      bezel(x, 25, 32, 18, 12);
      for (let a = 0; a < 5; a++) {
        for (let j = 0; j < 4; j++) {
          const z = 35 + j * 2;
          rule([x + 2 + 3 * a, 25, z], [x + 4 + 3 * a, 25, z], bevel);
        }
        mark(x + 2 + 3 * a, 25, 42, i ? cream : aqua);
      }
    }
    plate(w, 4, 9, 38, 11);
    louvres(w, 8, 18, 30, 3);
    keys(5, 29, 31, 7, 3);
    for (const x of [3, 44]) for (const z of [31, 73]) screw(x, 25, z);
    for (const x of [4, 38]) rule([x, 1, 77], [x + 5, 1, 77], shine);
    rule([1, 25, 76], [46, 25, 76], edge);
  }
  if (id.startsWith("turn")) {
    // Three rounded slots expose the dark tape. The metal rotates through
    // one third turn every twelve frames while the rim light stays fixed.
    const frame = Number(id.slice(4));
    const [rim, silver, warm, enamel, glint, shadow, tape] = pal(
      n
        ? "976033 b08656 d7af72 e6cf95 ffeec0 131b2c 483848"
        : "a36937 d49653 f3c376 ffdf97 fff8ce 201d2c 623636",
    );
    for (let j = 0; j < 2; j++) {
      const [cx, cy] = p(22 + j * 27, 39, 39);
      const angle = ((frame + 4 * j) * Math.PI) / 18;
      for (let dx = -20; dx <= 20; dx++) {
        for (let dy = -20; dy <= 20; dy++) {
          const r = Math.hypot(dx, dy);
          if (r > 20) continue;
          const light = (dy - dx) / 28;
          const gap = Math.cos(3 * (angle + Math.atan2(dy, dx))) - 0.035 * (r - 12) ** 2;
          let c = light > 0.69 ? glint : light > 0.1 ? enamel : light > -0.52 ? warm : silver;
          if (r > 18.8) c = light > 0 ? glint : rim;
          else if (r > 17.6) c = light > 0 ? rim : enamel;
          else if (r < 2.5) c = light > 0 ? cream : brass;
          else if (r < 4.4) c = shadow;
          else if (r < 5.5) c = light < 0 ? glint : rim;
          else if (gap > 0.16) c = r > 13.2 ? tape : shadow;
          else if (gap > -0.14) c = dy < 0 ? glint : rim;
          g.set(cx + dx, cy + Math.round(dx / 2) - dy, c);
        }
      }
    }
  }
  if (id === "spool") {
    plate(w, 3, 10, 32, 58);
    louvres(w, 7, 60, 23, 6);
    plate(w, 5, 16, 27, 19);
    for (let j = 0; j < 4; j++) {
      rule([w, 10 + j * 5, 30], [w, 10 + j * 5, 20], ink);
      rule([w, 11 + j * 5, 30], [w, 11 + j * 5, 20], edge);
    }
    for (let i = 0; i < 3; i++) {
      const x = 5 + i * 21;
      bezel(x, 39, 58, 16, 9);
      for (let j = 0; j <= 7; j++) {
        mark(x + 3.5 + j * 1.25, 39, 65, j > 5 ? red : brass);
        if (j % 3 === 0) mark(x + 3.5 + j * 1.25, 39, 64.5, ink);
      }
      rule([x + 8, 39, 59], [x + 5 + i * 2, 39, 64], red);
      rule([x + 6, 39, 59], [x + 10, 39, 59], ink);
    }
    bezel(5, 39, 24, 61, 29);
    for (const x of [3, 69]) for (const z of [9, 25, 53, 68]) screw(x, 39, z);
    rule([3, 39, 72], [68, 39, 72], shine);
    rule([72, 38, 8], [72, 38, 70], edge);
  }
  if (id === "deck") {
    for (const [x, y, l, h] of [
      [-51, -222, 26, 53],
      [-24, -222, 23, 49],
      [116, -221, 31, 61],
      [149, -221, 27, 57],
      [178, -221, 27, 54],
    ]) {
      const z = 96 + h - 1;
      rule([x + 1, y + 24, z], [x + l - 1, y + 24, z], shine);
      rule([x + 1, y + 24, z], [x + 1, y + 24, 102], edge);
      rule([x + 1, y + 1, z], [x + l - 1, y + 1, z], n ? edge : cream);
      for (const dx of [2, l - 2]) for (const dy of [2, 22]) screw(x + dx, y + dy, z);
      for (let k = 0; k < 5; k++) {
        const t = 107 + k * 9;
        if (t >= z - 3 || (x === -24 && k > 0)) break;
        rule([x + 6, y + 24, t], [x + l - 10, y + 24, t], bevel);
        mark(x + l - 7, y + 24, t, k === 3 ? paper : aqua);
      }
      if (x === -24 || x === 178) {
        plate(x + l, y + 2, 104, 19, h - 14);
        louvres(x + l, y + 4, z - 7, 13, 7, 2);
        rule([x + l, y + 5, 109], [x + l, y + 15, 109], brass);
        for (let i = 0; i < 3; i++)
          rule([x + l, y + 5, 111 + i * 2], [x + l, y + 11 + i, 111 + i * 2], steel);
      }
    }
    scope(23, -200, 125, 13, 11);
    rule([14, -195, 121], [92, -195, 121], cream);
    rule([17, -195, 119], [83, -195, 119], brass);
    for (const x of [221, 241])
      for (const z of [101, 108, 115]) {
        rule([x, -195, z], [x + 15, -195, z], ink);
        rule([x, -195, z + 4], [x + 15, -195, z + 4], brass);
      }
  }
  return g;
}
