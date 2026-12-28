import { land, stops } from "../../sim/town/park";
import { beds } from "../../sim/town/trails";
import { deckTop, railings, seeded, treads } from "../../sim/town/world";
import { deckBoards, edging, joints } from "./planters";
import { type Kit, pair } from "./scene";
import { edges, lantern, wood } from "./terrain";

function plantBeds(k: Kit) {
  const rand = seeded(2057);
  for (const strips of [joints, edging]) {
    for (const [a, b, c, d] of strips) {
      const x = (a + c) / 2,
        z = (b + d) / 2,
        w = c - a,
        h = d - b;
      k.add(k.square, "trim", strips === joints ? 0x705039 : 0xe9c38d, x, deckTop - 0.0525, z, w, 0.105, h);
      if (strips !== edging || Math.max(w, h) < 0.45) continue;
      for (const side of pair) {
        const u = x + side * Math.max(0, w / 2 - 0.093);
        const v = z + side * Math.max(0, h / 2 - 0.093);
        k.cyl("brass", 0xffd394, u, deckTop, v, 0.029, 0.006, 0.029);
      }
    }
  }
  for (const [a, b, c, d] of beds) {
    const x = (a + c) * 0.5,
      z = (b + d) * 0.5;
    k.add(k.square, "trim", 0x79512f, x, deckTop - 0.054, z, c - a, 0.105, d - b);
    k.add(k.plane, "turf", 0xe5fcd7, x, deckTop, z, c - a, d - b, 1, -Math.PI / 2);
  }
  // Taller flowers stay within the same railing, lamp and bench margins
  // reserved by navigation. Leave the centre open for passing boots.
  for (const [x, z, span, side] of [
    [0.29, -2.232, 0.724, false],
    [2.792, -2.231, 0.194, false],
    [5.813, -2.28, 0.215, false],
    [7.687, -2.164, 0.539, false],
    [8.192, -1.225, 2.123, true],
    [0.265, -0.412, 0.714, true],
    [0.283, 2.856, 2.774, true],
    [0.414, 5.749, 2.362, false],
    [5.954, 5.816, 2.194, false],
    [-8.832, 4.379, 2.316, false],
    [-8.831, 4.732, 4.195, true],
    [-8.597, 8.965, 3.155, false],
    [-4.732, 8.963, 2.396, false],
    [-2.27, 4.86, 0.738, true],
    [-3, 4.401, 0.392, false],
    [0.46, 0.222, 0.789, false],
    [0.407, 2.905, 0.64, false],
    [-7.654, 8.805, 0.806, false],
    [-8.612, 7.355, 0.685, true],
  ] as const) {
    const count = Math.ceil(span / 0.242);
    for (let i = 0; i < count; i++) {
      const t = (span * (i + rand())) / count;
      const size = 0.28 + rand() * 0.244;
      const shift = (rand() - 0.5) * 0.157;
      k.add(
        k.plane,
        rand() < 0.385 ? "flower" : rand() < 0.27 ? "grass" : "fern",
        0xfffadd,
        x + (side ? shift : t),
        deckTop + size * 0.19,
        z + (side ? t : shift),
        size,
        size * 0.592,
        1,
        -0.827,
        rand() * 0.72 - 0.36,
      );
    }
  }
  // Three-petal daisies and low clover tucked into the joints. Flatten the
  // fringes exposed to the footpath to keep even the smallest feet visible.
  for (const [a, b, c, d] of beds) {
    const width = c - a;
    for (const z of [b + 0.066, d - 0.08]) {
      for (let x = a + 0.07 + rand() * 0.214; x < c - 0.073; x += 0.11 + rand() * 0.317) {
        if (rand() > 0.55 + 0.24 * Math.sin(x * 8 - z)) continue;
        const w = Math.min(width * 0.39, 0.158 + rand() * 0.24);
        k.add(
          k.plane,
          rand() < 0.6 ? "flower" : "fern",
          0xfffbe7,
          x,
          deckTop + 0.019,
          z + 0.053 * (rand() - 0.5),
          w,
          0.51 * w,
          1,
          -1.36,
          (rand() - 0.5) * 0.32,
        );
      }
    }
  }
}
export function terraces(k: Kit) {
  plantBeds(k);
  const r = seeded(39);
  const cedar = [0xfff6e8, 0xfff9ef, 0xfaf0e5, 0xfff4e7, 0xfdf2e4];
  function platform(l: number, n: number, right: number, s: number) {
    const w = right - l,
      d = s - n,
      step = d / Math.round(d / 0.247);
    k.add(k.square, "trim", 0xe5c29a, l + w / 2, 0.285, n + d / 2, w, 0.173, d);
    for (let i = 0; i < Math.round(d / step); i++) {
      let a = l;
      while (a < right - 0.01) {
        let len = Math.min(1.8 + 2.1 * r(), right - a);
        if (right - a - len < 0.65) len = right - a;
        const color = cedar[Math.floor(r() * 5)]!;
        const timber = deckBoards([a, n + step * i, a + len, n + step * (i + 1)]);
        for (const [x, z, end, back] of timber) {
          const w = end - x,
            h = back - z;
          if (w < 0.005 || h < 0.005) continue;
          const mid = (z + back) * 0.5;
          k.box("cedar", color, (x + end) * 0.5, deckTop - 0.105 / 2, mid, w - 0.0025, 0.105, h - 0.0018);
          if (w > 0.168 && h > 0.092)
            for (const b of [x + 0.07, end - 0.07])
              k.cyl("brass", 0xa48868, b, 0.435, mid, 0.024, 0.006, 0.024);
        }
        a += len;
      }
    }
    k.box("trim", 0xd9c0a1, l + w / 2, 0.25, s, w, 0.234, 0.095);
    for (let x = l + 0.078; x < right; x += 1.44) k.box("trim", edges, x, 0.121, s, 0.117, 0.452, 0.132);
  }
  k.zone(17, () => platform(-16.1, -4.22, -13.88, -0.82));
  platform(-4.18, -2.65, -1.47, -1.04);
  platform(-9.2, 4.08, -1.88, 9.38);
  platform(0, -2.53, 8.55, -0.54);
  platform(0, -0.54, 1.87, 0.522);
  platform(0, 2.59, 1.87, 4.08);
  platform(6.91, -0.54, 8.55, 4.08);
  platform(0, 4.08, 8.55, 6.07);
  for (const t of treads) k.box("cedar", 0xf2dbc0, t.x, t.y, t.z, t.width, t.thickness, t.depth);
  function glass(x: number, z: number, end: number, side = false) {
    const span = end - (side ? z : x),
      n = Math.ceil(span / 1.52),
      d = n ? span / n : 0;
    for (let i = 0; i <= n; i++) {
      const a = x + (side ? 0 : i * d),
        b = z + (side ? i * d : 0);
      k.box("trim", 0xecd5b4, a, 0.884, b, 0.146, 0.931, 0.145);
      k.box("brass", 0xaa7e4c, a, 1.336, b, 0.151, 0.046, 0.149);
      k.box("trim", edges, a, 0.505, b, 0.172, 0.146, 0.175);
      if (i === n) continue;
      const p = a + (side ? 0 : d / 2),
        q = b + (side ? d / 2 : 0);
      k.box(k.glass, 0xaedfcf, p, 0.846, q, side ? 0.035 : d - 0.1, 0.646, side ? d - 0.1 : 0.035);
      for (const h of [0.503, 1.23]) k.box("trim", wood, p, h, q, side ? 0.097 : d, 0.091, side ? d : 0.097);
    }
  }
  for (const [x, z, end, side] of railings) glass(x, z, end, side);
  function table(x: number, z: number, w: number, d: number, h: number, chair = false, y = 0.42) {
    for (const i of pair)
      for (const j of pair)
        k.box(
          "trim",
          edges,
          x + i * (w * 0.5 - 0.073),
          y + h / 2,
          z + j * (d * 0.5 - 0.079),
          0.079,
          h,
          0.086,
        );
    for (let i = 0; i < 3; i++)
      k.box("cedar", 0xffeed9, x, y + 0.002 + h, z + ((i - 1) * d) / 3, w, 0.082, d / 3 - 0.004);
    if (chair) k.box("trim", 0xe9d5bc, x, y + 0.119 + h, z - d * 0.46, w, 0.31, 0.048);
  }
  for (const x of [1.91, 6.72]) table(x, -1.994, 1.68, 0.478, 0.42, true);
  function book(x: number, z: number, angle: number, y = 1.219) {
    k.withFrame(x, y, z, 0, angle, 0, () => {
      for (const i of pair) {
        k.box("plain", 0x693e2a, i * 0.105, 0, 0, 0.215, 0.019, 0.293, 0, 0, i * 0.16);
        k.box("plain", 0xffefc9, i * 0.104, 0.026, 0, 0.198, 0.036, 0.276, 0, 0, i * 0.16);
        for (let line = 0; line < 6; line++)
          k.box(
            "plain",
            0x987857,
            i * 0.104,
            0.046,
            line * 0.031 - 0.078,
            0.145 - (line % 3) * 0.021,
            0.005,
            0.006,
            0,
            0,
            i * 0.16,
          );
      }
    });
  }
  for (const { type, x, z, width, depth } of stops) {
    if (type === "lamp") continue;
    const y = land(x, z);
    if (type === "bench" || type === "desk") {
      const desk = type === "desk";
      table(x, z, width, depth, desk ? 0.699 : 0.395, !desk, y - 0.009);
      if (desk) {
        book(x - 0.174, z, -0.23, y + 0.754);
        lantern(k, x + 0.551, y + 0.736, z - 0.071);
      } else {
        for (const sign of pair) {
          k.box("trim", edges, x + sign * 0.613, y + 0.457, z - 0.304, 0.089, 0.692, 0.107);
          k.cyl("brass", 0xf8c479, x + sign * 0.613, y + 0.717, z - 0.214, 0.042, 0.069, 0.042, Math.PI / 2);
        }
        k.box("cedar", wood, x, y + 0.733, z - 0.262, 1.517, 0.128, 0.065);
      }
    } else {
      const metal = type === "copper";
      for (const sign of pair) k.box("trim", edges, x + 0.535 * sign, y + 0.054, z, 0.146, 0.13, 0.684);
      for (let j = 0; j < 3; j++) {
        const count = 3 - j;
        for (let i = 0; i < count; i++) {
          const u = x + 0.035 * Math.sin(i + 4 * j),
            v = z + (i - (count - 1) * 0.5) * 0.205;
          const h = y + 0.218 + j * (metal ? 0.128 : 0.181);
          if (metal) {
            k.box("copperTile", 0xd79465, u, h - 0.034, v, 1.42, 0.125, 0.196);
            k.box("brassPlate", 0xe8b678, u + 0.521, h + 0.028, v, 0.203, 0.012, 0.187);
          } else {
            k.cyl("bark", 0xbb9166, u, h, v, 0.214, 1.449, 0.214, 0, 0, Math.PI / 2);
            for (const sign of pair)
              k.cyl("cedar", wood, u + 0.727 * sign, h, v, 0.172, 0.012, 0.172, 0, 0, Math.PI / 2);
          }
        }
      }
      for (const sign of pair)
        for (const side of pair)
          k.box("trim", edges, x + 0.525 * sign, y + 0.216, z + 0.307 * side, 0.095, 0.448, 0.072);
    }
  }
  function cup(x: number, z: number) {
    k.cyl("plain", 0xfde9be, x, 1.208, z, 0.255, 0.021, 0.255);
    k.cyl("plain", 0xfff4da, x, 1.285, z, 0.166, 0.13, 0.166);
    k.cyl("plain", 0x542d1f, x, 1.351, z, 0.141, 0.004, 0.141);
    k.add(k.ring, "plain", 0xf1e6ca, x + 0.084, 1.29, z, 0.114, 0.109, 0.073);
  }
  for (const [x, z] of [
    [-6.98, 5.57],
    [-3.59, 7.53],
  ] as const) {
    table(x, z, z > 7 ? 1.155 : 1.928, 0.95, 0.736);
    if (z > 7) {
      for (const side of pair) table(x + side * 0.891, z, 0.535, 0.53, 0.375, true);
      lantern(k, x + 0.338, 1.202, z - 0.22, true);
      cup(x + 0.302, z + 0.161);
      book(x - 0.158, z + 0.01, -0.49);
    } else {
      book(x - 0.574, z + 0.125, -0.23);
      cup(x - 0.274, z - 0.24);
    }
  }
  table(-6.39, 7.53, 1.08, 0.766, 0.736);
  for (const s of pair) table(-6.39 + s * 0.819, 7.53, 0.486, 0.519, 0.404, true);
  book(-6.41, 7.54, 0.14);
  cup(-6.03, 7.47);
  for (const [x, z] of [
    [-2.33, 4.58],
    [-8.18, 8.42],
  ] as const) {
    table(x, z, 0.452, 0.439, 0.516);
    lantern(k, x, 1.006, z, true);
  }
}
