import { art, P, mix, shade, seedRand, clamp, pal } from "./raster.mjs";
import { style } from "./stage.mjs";

// Both circular fixtures sit on the same pitched wall. Sample the rim in
// wall coordinates so the dial, hands, fan blades and grille share its tilt.
function wallFace(cx, cy) {
  const point = (x, y) => [cx + x, cy + x / 2 + y * 1.12];
  function ring(g, r, color) {
    for (let x = -r; x <= r; x++) {
      const h = Math.sqrt((r + 0.3) ** 2 - x * x);
      g.line(...point(x, -h), ...point(x, h), color);
    }
  }
  return { point, ring };
}

function clock(g, night) {
  const { point, ring } = wallFace(546, 48);
  const [shadow, rim, brass, gleam, face, hands, red] = pal(
    night
      ? "10182d 263040 876445 dac18b 204764 c2e2d7 f08545"
      : "362031 6a3b37 be7842 ffde88 fff3c7 352638 ca4226",
  );
  wallFace(549, 49).ring(g, 15, shadow);
  ring(g, 15, rim);
  ring(g, 14, brass);
  ring(g, 13, shadow);
  ring(g, 12, face);
  for (let i = 0; i < 60; i++) {
    const angle = (i * Math.PI) / 30;
    const at = (r) => point(Math.sin(angle) * r, -Math.cos(angle) * r);
    if (i < 8 || i >= 43) g.set(...at(14), gleam);
    if (i % 5 === 0) g.line(...at(11), ...at(i % 15 ? 10.5 : 9), hands);
  }
  g.line(...point(-5, -3), ...point(0, 0), hands);
  g.line(...point(-5, -2), ...point(0, 1), hands);
  g.line(...point(0, 0), ...point(7, -5), hands);
  g.line(...point(1, -2), ...point(-2, 8), red);
  g.rect(545, 47, 3, 3, shadow);
  g.set(...point(0, 0), gleam);
}

// Details at the east end and the edge of the proscenium.
export function gallery(n, out) {
  const { ink, cold, D, G, J, L, H, W, A, C, S, U, E, I, T, X, stem, leaf, blade, fresh } = style(n);
  const [gold, cream, mint, patina, iron, brick, , pine] = pal(
    n
      ? "c49353 fff1ae 78deaf 355f6b 172538 572b35 10162c 142d38"
      : "cc8131 fff1b2 9cdc8a 416c60 3a4046 7c3528 302238 193333",
  );
  const g = out.wall,
    r = seedRand(915);
  clock(g, n);
  const cx = 683,
    cy = 102;
  // A cast-iron extractor fan sunk into the end window.
  g.poly(
    [
      [650, 46],
      [723, 82],
      [723, 166],
      [650, 130],
    ],
    n ? "11263c" : "967556",
    ink,
  );
  g.poly(
    [
      [650, 45],
      [719, 79],
      [719, 163],
      [650, 129],
    ],
    n ? G : "ac8c62",
    T,
  );
  for (const [x, y] of [
    [654, 52],
    [715, 83],
    [654, 126],
    [715, 156],
  ]) {
    g.rect(x - 1, y - 1, 3, 3, ink);
    g.rect(x - 1, y - 1, 2, 2, L);
    g.set(x, y, H);
  }
  const { point, ring } = wallFace(cx, cy);
  for (const [a, c] of [
    [30, ink],
    [29, n ? I : T],
    [27, n ? G : gold],
    [26, ink],
    [24, n ? "081526" : "564547"],
  ])
    ring(g, a, c);
  for (let t = 0; t < 8; t++) {
    const a = art();
    for (let j = 0; j < 5; j++) {
      const angle = (j + t / 8) * Math.PI * 0.4,
        blade = [];
      for (const [i, k] of [
        [3, -2],
        [9, -5],
        [19, -7],
        [22, -5],
        [22, 2],
        [19, 7],
        [13, 6],
        [9, 3],
        [3, 2],
      ]) {
        const u = i * Math.cos(angle) - k * Math.sin(angle),
          v = i * Math.sin(angle) + k * Math.cos(angle);
        blade.push(point(u, v));
      }
      a.poly(blade, n ? J : "ac885f", cold);
      a.wire(blade.slice(0, 4), n ? L : "e4b978");
      a.wire(blade.slice(5, 8), n ? D : T);
    }
    for (const k of [-1, 1]) a.line(...point(-17, -17 * k), ...point(17, 17 * k), iron);
    for (let k = -21; k <= 21; k += 6) {
      const height = Math.round(Math.sqrt(24 ** 2 - k ** 2));
      a.line(...point(-height, k), ...point(height, k), shade(ink, 0.53));
    }
    ring(a, 6, ink);
    ring(a, 5, n ? G : T);
    ring(a, 3, n ? I : E);
    a.rect(cx - 1, cy - 1, 2, 2, ink);
    a.set(cx - 1, cy - 1, W);
    out["fan" + t] = a;
  }
  // Service pipe from the hub to the maintenance hatch.
  for (let i = 0; i < 2; i++) {
    const x = 733 + i * 6;
    g.rect(x, -336, 6, 520 + i * 5, ink);
    g.rect(x, -336, 4, 520 + i * 5, n ? D : I);
    g.rect(x, -336, 1, 520 + i * 5, n ? J : E);
    for (let h = 14; h < 162; h += 57) {
      g.rect(x - 1, h, 7, 6, T);
      g.rect(x - 1, h, 2, 5, n ? G : H);
    }
  }
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < 4; i++) {
      const x = 617,
        y = 105 + 6 * j + i;
      g.wire(
        [
          [x, y],
          [700, y + 41],
          [733, y + 41 + 18],
          [879, y + 41 + 91],
        ],
        [ink, n ? I : H, n ? G : E, T][i],
      );
    }
  // Copper conduit elbows land in a service panel instead of ending in air.
  const brass = n ? "9d7050" : "d79852";
  const panel = (x, y, w, h, c, e) =>
    g.poly(
      [
        [x, y],
        [x + w, y + w * 0.5],
        [x + w, y + w * 0.5 + h],
        [x, y + h],
      ],
      c,
      e,
    );
  for (let i = 0; i < 2; i++) {
    const x = 733 + i * 6;
    g.rect(x + 1, -336, 2, 511, n ? D : T);
    g.rect(x + 2, -336, 1, 508, n ? J : H);
    for (const j of [14, 71, 128]) {
      g.rect(x - 1, j, 7, 1, brass);
      g.rect(x - 1, j + 5, 7, 1, ink);
      g.rect(x, j + 1, 2, 3, n ? X : W);
      g.set(x + 4, j + 3, ink);
    }
  }
  panel(727, 159, 30, 32, ink, T);
  panel(724, 158, 28, 30, n ? D : G, ink);
  panel(725, 157, 26, 30, n ? G : J, ink);
  panel(727, 160, 22, 24, n ? D : G, ink);
  g.line(726, 158, 749, 170, n ? J : L);
  g.line(727, 184, 749, 195, n ? D : J);
  for (let j = 0; j < 2; j++) {
    const x = 733 + 10 * j,
      y = 171 + 5 * j;
    g.oval(x, y, 5, 6, ink);
    g.oval(x, y, 4, 5, brass);
    g.oval(x, y, 3, 4, n ? L : W);
    g.line(x, y + 1, x - 2 + 4 * j, y - 2, brick);
    g.set(x, y + 1, ink);
    g.rect(x - 3, y + 8, 6, 2, ink);
    g.rect(x - 3, y + 8, 4, 1, n ? X : brass);
  }
  for (let i = 0; i < 2; i++) {
    g.set(726, 160 + i * 24, n ? L : W);
    g.set(749, 171 + i * 24, n ? L : W);
  }
  // Worn brass ribs around the extractor and a slatted cast surround.
  for (let i = 0; i < 28; i++) {
    const a = (i * Math.PI) / 14;
    const [x, y] = point(Math.cos(a) * 28, Math.sin(a) * 31.5);
    g.set(x, y, i % 2 ? iron : n ? J : H);
    if (i % 7 === 0) {
      g.rect(x - 1, y - 1, 3, 3, ink);
      g.rect(x - 1, y - 1, 2, 2, n ? G : gold);
      g.set(x - 1, y - 1, n ? L : W);
    }
  }
  for (let i = 0; i < 4; i++) {
    g.line(657, 56 + i * 3, 667, 61 + i * 3, n ? D : T);
    g.line(701, 140 + i * 3, 711, 145 + i * 3, n ? J : H);
  }
  // An enamel drawer cabinet on the east gallery, with manuals, a shaded bulb
  // and a water-grown plant. Keep the walking strip in front of the cabinets.
  const cabinet = out.upRoom;
  cabinet.solid(218, -217, 96, 44, 22, 25, n ? I : H, n ? T : E, U, ink);
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < 2; i++) {
      const x = 220 + 20 * i,
        z = 99 + 7 * j;
      cabinet.front(x, -195, z, 18, 6, n ? T : I, U);
      cabinet.front(x + 5, -195, z + 2, 8, 2, n ? L : H, ink);
    }
  cabinet.roof(216, -218, 122, 47, 25, n ? I : W, T);
  for (let i = 0; i < 5; i++) {
    cabinet.solid(237 + i * 4, -212, 122, 4, 12, r(11, 17), n ? L : W, [patina, I, brick, G, T][i], U, ink);
    cabinet.front(237 + i * 4, -200, 125, 3, 1, n ? I : W);
  }
  const [x, y] = P(226, -209, 122);
  cabinet.oval(x, y, 7, 3, iron);
  cabinet.rect(x - 6, y - 12, 12, 12, patina);
  cabinet.oval(x, y - 11, 7, 3, L);
  cabinet.oval(x, y - 12, 6, 2, iron);
  cabinet.rect(x - 5, y - 9, 2, 8, n ? X : mint);
  for (let i = 0; i < 14; i++) {
    const u = x + r(-17, 15),
      v = y - r(18, 40);
    cabinet.line(x, y - 12, u, v, stem);
    cabinet.oval(u, v, 4, 3, pine);
    cabinet.oval(u - 1, v - 1, 3, 2, [leaf, blade, fresh][r(3)]);
    cabinet.line(u - 2, v - 2, u, v - 1, n ? J : mint);
  }
  // Desk shelf, notes pinned above it, folded service tickets and hanging light.
  for (let j = 0; j < 2; j++) {
    const u = 0 + j * 19;
    g.front(u, -230, 161, 16, 21, n ? I : W, T);
    for (let i = 0; i < 6; i++)
      g.stroke(
        [
          [u + 3, -230, 165 + i * 2],
          [u + r(7, 13), -230, 165 + i * 2],
        ],
        i === 5 ? S : T,
      );
    g.rect(...P(u + 7, -230, 182), 2, 2, C);
  }
  const loft = art();
  for (let j = 0; j < 2; j++) {
    loft.solid(34 + j * 19, -220, 97, 17, 17, 10, J, n ? D : T, U, ink);
    loft.front(37 + j * 19, -203, 100, 9, 4, H, T);
  }
  loft.over(out.upRoom);
  out.upRoom = loft;
  // Cabling along the ceiling, weighted arcs.
  for (let j = 0; j < 3; j++) {
    const points = [];
    for (let i = 0; i <= 100; i++) {
      const t = i / 100;
      points.push([423 + t * 184, -89 + 125 * t + 4 * t * (1 - t) * (20 + j * 6)]);
    }
    g.wire(points, j === 1 ? I : ink);
  }
  function pendant(x, y) {
    g.rect(x, -336, 2, y + 336, ink);
    g.rect(x - 3, y - 6, 8, 7, ink);
    g.rect(x - 2, y - 6, 4, 7, E);
    g.poly(
      [
        [x - 4, y],
        [x + 4, y],
        [x + 12, y + 7],
        [x - 12, y + 7],
      ],
      n ? G : patina,
      ink,
    );
    g.line(x - 7, y + 4, x - 3, y + 1, n ? J : L);
    g.oval(x, y + 7, 12, 3, ink);
    g.oval(x, y + 7, 11, 2, n ? A : gold);
    g.line(x - 9, y + 6, x - 4, y + 1, n ? L : mint);
    g.line(x - 5, y + 6, x - 2, y + 1, n ? J : L);
    g.line(x + 4, y + 5, x + 2, y + 1, iron);
    g.line(x - 10, y + 6, x + 10, y + 6, n ? H : brass);
    g.line(x - 6, y + 7, x + 7, y + 7, n ? A : H);
    g.rect(x - 2, y - 5, 1, 4, n ? I : W);
    g.rect(x - 3, y - 1, 7, 1, brass);
    g.oval(x, y + 9, 4, 2, cream);
    g.rect(x - 2, y + 9, 5, 1, "ffffe2");
    g.rect(x - 1, y - 9, 4, 3, ink);
    g.rect(x - 1, y - 8, 2, 2, n ? J : I);
  }
  pendant(610, 56);
  const glow = out.upperGlow;
  for (let j = 0; j < 119; j++) {
    const w = 8 + j * 0.41;
    for (let i = -w; i <= w; i++) {
      const f = (1 - j / 119) * clamp((w - Math.abs(i)) / 7);
      if (f > 0)
        glow.set(
          610 + i,
          66 + j,
          shade(n ? "ffb641" : "ffe38e", (Math.round(f * 32) / 32) * (n ? 0.28 : 0.115)),
        );
    }
  }
  for (let i = 0; i < 12; i++) {
    const a = r(0, 50),
      b = r(0, 8);
    g.rect(584 + a, 100 + a * 0.5 + b, 2, 2, n ? D : T);
  }
  // Dark edges, the contacts of the bench legs, and softer light on the paper.
  for (const k of ["4", "5", "6", "7", "8", "hardware", "network", "upRoom"]) {
    const { w, buf, ox, oy } = out[k].snap;
    for (let i = 0; i < buf.length; i++) {
      const c = buf[i];
      if (c >>> 24 !== 255) continue;
      const x = (i % w) - ox,
        y = Math.floor(i / w) - oy;
      const bright = (c & 255) > 193 && ((c >>> 8) & 255) > 150;
      const shadeBand = (y - 0.35 * x + 4400) % 45 < 7;
      const solar = !n && x < 260 && y < 315;
      if (k === "upRoom") {
        const f = clamp(1 - ((x - 611) / 48) ** 2 - ((y - 152) / 77) ** 2);
        if (f > 0) buf[i] = mix(c, n ? "ffb045" : "ffbe6b", f * (n ? 0.24 : 0.11));
        continue;
      }
      let tint = n ? 0.18 : 0.058;
      if (bright) tint *= 0.11;
      if (solar) tint -= 0.12;
      if (shadeBand && k === "4") tint += 0.2;
      if (k === "hardware" || k === "network") tint += n ? 0.09 : 0.15;
      buf[i] = tint > 0 ? mix(c, n ? "071630" : "362939", tint) : mix(c, "ffeeb4", -tint);
      if (!buf[i - 1] && buf[i + 1] >>> 24 === 255 && y < 370)
        buf[i] = mix(buf[i], n ? "376a86" : "ffbc5a", n ? 0.26 : 0.35);
    }
  }
  // Fronds of the two plants nearest the lens. Each leaf has its own arc,
  // a folded underside and a broken band of reflected light along the edge.
  const near = out.plants;
  const leaves = pal(
    n
      ? "070e21 0a1a2c 0f2b3a 0d3c49 165462 29706c 388e7b 85b598"
      : "13182d 142d37 133d40 16544a 277050 598c45 86a74b c4c469",
  );
  function frond(x, y, sign, dx, dy, breadth, arch, k) {
    for (let i = 0; i <= dx; i++) {
      const t = i / dx;
      const spine = Math.round(y + t * dy - 4 * t * (1 - t) * arch);
      const a = Math.sin(Math.PI * t ** 0.86);
      const w = Math.round(a * breadth);
      const u = x + sign * i;
      const notch = i > 5 && t < 0.8 && i % 9 < 2;
      const top = Math.round(w * (notch ? 0.6 : 1)),
        bottom = Math.round(w * (notch ? 0.87 : 0.67));
      near.rect(u, spine - top, 1, top + bottom + 1, leaves[k]);
      near.rect(u, spine - top, 1, top, leaves[k + 1]);
      if (i > 1 && t < 0.88) near.set(u, spine, leaves[k + 2]);
      if (t > 0.17 && t < 0.75 && !notch) {
        near.set(u, spine - top, leaves[k + 3]);
        if (t < 0.46) near.set(u, spine - top + 1, leaves[k + 2]);
      }
      if (t > 0.2 && t < 0.7 && i % 9 < 5) {
        near.set(u, spine - 1 - (i % 9), leaves[k + 2]);
        near.set(u, spine + 1 + Math.floor((i % 9) * 0.75), leaves[k + 1]);
      }
    }
  }
  function canopy(x, y, dir) {
    for (const [ax, ay, len, tip, rad, arch, k] of [
      [-3, 10, 43, -12, 7, 9, 2],
      [12, 26, 34, -16, 6, 10, 3],
      [-11, 14, 32, 9, 6, 10, 2],
      [-14, 35, 42, -4, 10, 13, 1],
      [18, 47, 51, -3, 9, 16, 2],
      [-1, 32, 37, 8, 10, 12, 1],
      [36, 67, 46, 2, 7, 12, 2],
      [-6, 55, 53, 7, 11, 15, 0],
      [24, 76, 48, 1, 9, 15, 1],
      [-10, 74, 44, 4, 13, 12, 1],
      [-15, 82, 29, 6, 8, 7, 2],
      [38, 86, 48, 17, 9, 9, 0],
      [11, 92, 64, 18, 12, 20, 0],
      [-10, 102, 53, 22, 13, 15, 0],
      [26, 126, 69, 14, 12, 14, 1],
    ]) {
      const u = x + dir * ax,
        v = y + ay;
      near.wire(
        [
          [x - dir * 14, y + 160],
          [u - dir * 5, v + 17],
          [u, v],
        ],
        leaves[1],
      );
      near.wire(
        [
          [x - dir * 12, y + 160],
          [u - dir * 4, v + 17],
          [u + 1, v],
        ],
        leaves[2],
      );
      frond(u, v, dir, len, tip, rad, arch, k);
      frond(u, v, -dir, Math.floor(len * 0.75), tip + 10, rad - 1, arch - 4, Math.max(k - 1, 0));
    }
  }
  canopy(-14, 376, 1);
  canopy(777, 411, -1);
}
