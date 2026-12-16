import { art, seedRand, P, pal, shade } from "./raster.mjs";
import { style } from "./stage.mjs";
export function finish(n, out) {
  const { voidc: o, ink, D, G, J, H, W, A, S, F, U, E, I, T, X } = style(n),
    r = seedRand(5138);
  const [paper, bright, bronze, crease, , vine, leaf, sprout, deep, soil, brace] = pal(
    n
      ? "dfc497 f5e1aa 91644c 604049 cb6328 164748 2a7771 67ad78 0f2934 0f182b 281f32 ffe8ad"
      : "ffdc93 fff4cb c0813d ad6132 fd753d 396a3e 8ba634 e4d656 16473f 282030 593033 fff5cb",
  );
  // Upper crossbar, a suspended trailing vine, catwalk clips, copper pipeline, and enamel tags.
  const over = out.hanging;
  // Recessed strip of sunset on the back wall, pinholes and a wall-mounted clock.
  const wall = out.wall;
  const timeX = 546,
    timeY = 49;
  function wire(g, u, v, w) {
    const [x, y] = P(u, v, w);
    g.rect(x - 2, y - 4, 4, 5, brace);
    g.rect(x - 2, y - 4, 4, 1, bronze);
    g.set(x - 1, y - 2, bright);
  }
  for (let i = 0; i < 6; i++) wire(over, -38 + i * 51, -148, 87);
  for (let j = 0; j < 2; j++) {
    const x = 365 + j * 29,
      y = 39 + j * 13;
    wall.rect(x, -336, 3, y + 335, ink);
    wall.rect(x, -336, 1, y + 332, n ? J : E);
    wall.rect(x - 2, y, 7, 4, T);
    wall.rect(x - 2, y, 7, 1, n ? J : W);
  }
  for (let i = 0; i < 3; i++) {
    const x = 401 + i * 2,
      y = 12 - i * 9;
    wall.line(x, y, x + 240, y + 120, ink);
    wall.line(x, y - 1, x + 240, y + 119, n ? D : T);
    wall.line(x, y - 2, x + 240, y + 118, n ? G : I);
    for (let j = 0; j < 6; j++) {
      const a = 412 + j * 45,
        h = Math.round(y + (a - x) / 2);
      wall.rect(a, h - 3, 3, 5, T);
      wall.set(a, h - 2, n ? G : W);
      wall.set(a + 2, h, ink);
    }
  }
  // A small clock mounted over the workbench.
  const x = timeX,
    y = timeY;
  wall.oval(x + 3, y + 1, 15, 17, brace);
  wall.oval(x + 1, y, 15, 17, ink);
  wall.oval(x, y - 1, 14, 17, bronze);
  wall.oval(x, y - 1, 13, 16, brace);
  wall.oval(x, y - 1, 12, 15, n ? J : crease);
  wall.oval(x, y - 1, 11, 14, ink);
  wall.oval(x, y - 1, 10, 13, n ? H : paper);
  wall.oval(x + 1, y + 1, 9, 11, n ? X : bright);
  for (let i = 0; i < 60; i++) {
    const a = (Math.PI * i) / 30;
    const tip = (t, v) => [x + Math.sin(a) * t, y - 1 - Math.cos(a) * v];
    wall.set(...tip(13, 16), i < 15 || i > 39 ? (n ? J : paper) : crease);
    if (i % 5 === 0) {
      const d = i % 15 === 0 ? 2 : 1;
      wall.line(...tip(9, 11), ...tip(9 - d, 11 - d), ink);
    }
  }
  wall.line(x, y - 1, x + 5, y - 6, ink);
  wall.line(x, y - 1, x - 2, y + 8, ink);
  wall.line(x + 2, y, x - 7, y - 4, S);
  wall.rect(x - 1, y - 2, 3, 3, brace);
  wall.set(x, y - 1, A);
  wall.line(x - 7, y - 6, x - 4, y - 10, n ? H : bright);
  // Tin signs and painted fasteners.
  for (const [x, y] of [
    [31, 204],
    [176, 135],
    [582, 82],
  ]) {
    wall.rect(x, y, 14, 7, brace);
    wall.rect(x + 1, y + 1, 12, 5, n ? I : "cc7938");
    for (let j = 0; j < 4; j++) wall.rect(x + 2 + j * 3, y + 2, 1, 3, n ? J : W);
  }
  // Additional watercolour areas on leaves. Individual split tips on the outer plants.
  const foliage = (g, x, y, sz, dir, base, droop, shine = 1) => {
    const root = y;
    for (let i = 0; i < sz; i++) {
      const q = i / sz,
        top = pix(Math.sin(Math.PI * q ** 0.74) * sz * 0.3),
        u = pix(x + dir * i),
        v = pix(root + q * droop - sz * 0.24 * Math.sin(Math.PI * q));
      let a = pix(top * 0.44),
        b = pix(top * 0.56);
      if ((i + sz) % 5 === 0 && q > 0.2 && q < 0.89) {
        b -= 1;
        a -= 2;
      }
      g.rect(u, v - a, 1, a + b + 1, base[0]);
      g.rect(u, v - a, 1, a, base[1]);
      if (shine && q < 0.73 && i % 8 > 1) g.set(u, v - a, base[2]);
      if (q < 0.61) g.set(u, v - 1, base[0]);
    }
  };
  function pix(x) {
    return Math.round(x);
  }
  for (const [x, y, direction, len] of [
    [-3, -18, 1, 97],
    [777, -17, -1, 92],
    [24, -13, 1, 33],
  ]) {
    const g = out.plants;
    for (let j = 0; j < 3; j++) {
      let ox = x + j * 4 * direction,
        u = ox,
        v = y;
      for (let k = 0; k < len - j * 13; k += 10) {
        const a = x + (j * 6 + Math.sin(j * 2 + k * 0.14) * 4) * direction,
          b = v + 9;
        g.line(u, v, a, b, soil);
        g.line(u + 1, v, a + 1, b, deep);
        const h = Math.max(9, pix(41 - k * 0.33));
        foliage(g, u, v, h, direction, r(2) ? [soil, deep, n ? vine : leaf] : [o, soil, deep], r(-8, 20), 1);
        if (k < 27) foliage(g, u + 7 * direction, v + 4, h, direction, [soil, deep, vine], r(-4, 12));
        u = a;
        v = b;
      }
    }
  }
  // Hanging basket beside the clock catches the key light, facing the reader.
  const plant = (g, x, y) => {
    g.line(x - 9, y - 2, x - 1, y - 29, T);
    g.line(x + 9, y - 2, x - 1, y - 29, I);
    g.line(x - 1, y - 29, x - 1, y > 100 ? y - 47 : -336, n ? ink : U);
    g.rect(x - 10, y - 3, 20, 8, brace);
    g.rect(x - 7, y + 5, 15, 3, brace);
    g.rect(x - 9, y, 18, 4, n ? I : E);
    g.rect(x - 8, y, 9, 5, bronze);
    g.oval(x, y - 3, 12, 4, bronze);
    g.oval(x, y - 4, 11, 3, soil);
    for (let j = 0; j < 8; j++)
      foliage(g, x + r(-7, 7), y - 4, r(8, 17), j % 2 === 0 ? -1 : 1, [deep, vine, leaf], r(-4, 7));
    for (let j = 0; j < 4; j++) {
      let a = x - 10 + j * 6,
        b = y,
        l = r(15, 53);
      for (let k = 0; k < l; k += 5) {
        const xx = a + r(-3, 3),
          yy = b + 6;
        g.line(a, b - 1, xx, yy, vine);
        foliage(
          g,
          a,
          b,
          r(6, 11),
          k % 2 === 0 ? -1 : 1,
          r(3) ? [vine, leaf, sprout] : [deep, vine, leaf],
          r(1, 8),
        );
        a = xx;
        b = yy;
      }
    }
  };
  plant(wall, 472, 28);
  plant(over, 588, 213);
  // This basket is fixed to the east wall, outside the foreground parallax.
  wall.rect(786, 81, 4, 16, brace);
  wall.line(769, 90, 787, 81, ink);
  wall.line(769, 89, 787, 80, bronze);
  wall.line(772, 88, 787, 95, brace);
  plant(wall, 770, 137);
  // Two folded manuals and a punched ticket strip on the drive.
  const g = out.spool;
  g.front(103, -75, 11, 29, 9, brace, ink);
  g.front(105, -75, 15, 24, 3, ink);
  for (let i = 0; i < 5; i++) {
    const u = 82 + i * 6;
    g.stroke(
      [
        [u, -76, 73],
        [u + 6, -76, 73],
      ],
      i % 2 ? H : n ? X : "9ac79f",
    );
  }
  const forms = art();
  const uv = (u, v, z) => P(u, v, z);
  for (let i = 0; i < 41; i++) {
    const curve = (q) =>
      q < 3
        ? [-75 + q, 16]
        : q < 18
          ? [-72 + (q - 3) * 0.08, 19 - q]
          : q < 23
            ? [-71 + (q - 18), 1 + Math.sin((q - 18) * Math.PI * 0.2) * 1.5]
            : [-66 + (q - 23), 1 + Math.sin((q - 23) * Math.PI * 0.11) ** 2 * 3];
    const [v, z] = curve(i),
      [v1, z1] = curve(i + 1);
    const mat = i < 4 ? paper : i < 17 ? bright : i < 20 ? crease : i < 27 ? paper : i < 32 ? bronze : bright;
    if (i >= 18) forms.roof(107, v, 0, 20, 3, shade(ink, 0.74));
    forms.plate(
      [
        [108, v, z],
        [126, v, z],
        [126, v1, z1],
        [108, v1, z1],
      ],
      mat,
      mat,
    );
    forms.set(...uv(108, v, z), bronze);
    forms.set(...uv(126, v, z), bronze);
    if (i % 2 === 0) {
      for (let j = 0; j < 8; j++)
        if (!j || j === 7 || (j * 17 + i * 7 + i * j) % 9 < 3)
          forms.set(...uv(110 + 2 * j, v, z + 0.5), n ? F : T);
    }
  }
  out.forms = forms;
  // Round brass fittings on each end of the lower guard.
  const band = out.bottomRail;
  for (const q of [0, 1, 2]) {
    const [x0, y0] = P(-64 + q * 32, 20, 51 - q * 16);
    band.rect(x0 - 1, y0 - 1, 3, 2, brace);
    band.rect(x0 - 1, y0 - 1, 3, 1, bronze);
    band.set(x0 - 1, y0 - 1, bright);
  }
  // Rear stair stringer passing behind the terminal remains visible during a cutaway.
  const joists = art();
  for (let k = 0; k < 5; k++) {
    joists.line(219, 178 + k, 275, 122 + k, [ink, n ? G : I, n ? D : U, n ? D : T, ink][k]);
  }
  for (let j = 0; j < 4; j++) joists.set(220 + j * 17, 179 - j * 17, n ? H : W);
  out.joist = joists;
}
