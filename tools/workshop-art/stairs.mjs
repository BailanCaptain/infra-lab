import { art, seedRand, P, pal, shade } from "./raster.mjs";
import { style } from "./stage.mjs";
export function staircase(n, out) {
  const { voidc: o, ink, cold, D, G, L, H, W, A, B, U, E, I, T } = style(n),
    r = seedRand(205);
  const [rust, cap, side, lit, trim, bolt, edge, floor, joint, lip] = n
    ? pal("442638 94402e 592b37 bf5836 677483 a1725a 281a29 473135 291f2f 846055")
    : pal("9f3424 ec7032 cb4625 ff9b40 ffc062 f4a75e 63222a 985133 6d3829 ffc461");
  function beam(g, a, b, f, through = false) {
    const [x, y] = P(...a),
      [u, v] = P(...b);
    const fill = f ? rust : side;
    const p = (k, c) => g.line(x, y + k, u, v + k, c);
    p(0, o);
    for (let k = 1; k <= 8; k++) p(k, k === 1 ? cap : k === 7 ? edge : fill);
    p(9, edge);
    p(10, o);
    p(5, f ? edge : rust);
    if (through) p(2, lit);
    for (let i = 0; i < Math.hypot(x - u, y - v) - 1; i += 30) {
      const t = Math.min(1, i / Math.hypot(x - u, y - v)),
        X = Math.round(x + (u - x) * t),
        Y = Math.round(y + (v - y) * t);
      g.rect(X - 1, Y + 1, 4, 7, rust);
      g.set(X, Y + 2, bolt);
      g.set(X, Y + 6, edge);
    }
  }
  function rail(g, a, b, num, dim = false, shaft = 19) {
    const [x, y] = P(...a),
      [u, v] = P(...b);
    const hi = dim ? (n ? I : E) : trim,
      mid = dim ? rust : cap;
    for (let i = 0; i <= num; i++) {
      const t = i / num,
        x0 = Math.round(x + t * (u - x)),
        y0 = Math.round(y + t * (v - y));
      g.rect(x0 - 1, y0 - shaft, 3, shaft + 1, edge);
      g.rect(x0 - 1, y0 - shaft, 1, shaft, mid);
      g.rect(x0, y0 - shaft, 1, shaft, side);
      g.rect(x0 - 2, y0 - 3, 5, 4, rust);
      g.rect(x0 - 2, y0 - 3, 4, 1, mid);
      g.set(x0 - 1, y0 - 2, hi);
    }
    for (const h of [shaft, 8]) {
      g.line(x, y - h + 2, u, v - h + 2, h === 8 ? rust : edge);
      g.line(x, y - h + 1, u, v - h + 1, mid);
      g.line(x, y - h, u, v - h, h === 8 ? side : hi);
    }
  }
  function column(g, u, v, h, back = false) {
    const { solid, front, side: sf, stroke } = g;
    solid(u - 5, v - 5, 0, 10, 10, 4, I, T, U, o);
    solid(u - 4, v - 4, 4, 8, 8, h - 4, cap, back ? edge : side, edge, ink);
    front(u - 3, v + 4, 6, 1, h - 8, cap);
    sf(u + 4, v - 2, 7, 3, h - 9, rust);
    stroke(
      [
        [u - 3, v + 4, 8],
        [u - 3, v + 4, h - 2],
      ],
      back ? rust : lit,
    );
    // Web and flanges of the upright, reflected light along the inner edge.
    front(u - 1, v + 4, 8, 3, h - 18, back ? edge : rust);
    sf(u + 4, v + 1, 9, 1, h - 19, n ? T : U);
    for (let z = 13; z < h - 18; z += 22) {
      g.rect(...P(u + 1, v + 4, z), 2, 2, edge);
      g.set(...P(u + 1, v + 4, z), n ? T : bolt);
    }
    for (const z of [5, h - 14, h - 7]) {
      solid(u - 5, v - 5, z, 10, 10, 3, n ? I : cap, side, rust, edge);
      for (const dx of [-3, 2]) g.set(...P(u + dx, v + 5, z + 2), bolt);
      if (z === 5) {
        for (const x of [-4, 3]) {
          g.set(...P(u + x, v + 4, 8), n ? I : W);
          g.set(...P(u + x, v + 3, 8), edge);
        }
        front(u - 4, v + 5, 2, 8, 1, T);
        sf(u + 5, v - 4, 2, 8, 1, D);
      }
    }
    for (let k = 0; k < 4; k++)
      stroke(
        [
          [u + 2, v + 2, h - 24 + k],
          [u + 20, v + 2, h - 6 + k],
        ],
        k === 3 ? cap : rust,
      );
  }
  function platform(g, u, v, z, width, depth, material = false) {
    const { roof, stroke } = g;
    roof(u, v, z, width, depth, floor, edge);
    for (let i = 0; i < depth; i += 6) {
      roof(
        u,
        v + i,
        z,
        width,
        5,
        material
          ? n
            ? [D, G, cold][r(3)]
            : [I, "aa6041", "bd754a", "c07a4f"][r(4)]
          : n
            ? T
            : [I, "ba6336", E][r(3)],
      );
      stroke(
        [
          [u, v + i, z],
          [u + width, v + i, z],
        ],
        joint,
      );
      stroke(
        [
          [u, v + i + 1, z],
          [u + width, v + i + 1, z],
        ],
        n ? E : material ? "d89255" : "d98247",
      );
      // Stagger the plank ends. Pair a brass nail with its shadow, then run
      // the grain only along the board rather than stippling the entire deck.
      for (let k = 13 + ((i * 37) % 52); k < width - 3; k += 51 + ((k * 23) % 27)) {
        stroke(
          [
            [u + k, v + i, z],
            [u + k, v + i + 5, z],
          ],
          joint,
        );
        stroke(
          [
            [u + k + 1, v + i, z],
            [u + k + 1, v + i + 4, z],
          ],
          n ? G : E,
        );
        for (const x of [k - 2, k + 3]) {
          g.set(...P(u + x, v + i + 3, z), n ? cold : joint);
          g.set(...P(u + x, v + i + 2, z), n ? I : lip);
        }
        const len = Math.min(k - 6, 8 + (k % 11));
        stroke(
          [
            [u + k - len, v + i + 3, z],
            [u + k - 5, v + i + 3, z],
          ],
          n ? D : I,
        );
      }
      for (let j = 0; j < width / 18; j++) {
        const x = r(1, width - 2),
          y = r(2, 4),
          q = Math.min(width - x - 1, r(1, 6));
        stroke(
          [
            [u + x, v + i + y, z],
            [u + x + q, v + i + y, z],
          ],
          n ? T : r(3) ? I : "e59151",
        );
      }
    }
  }
  function shadowRail(g, u, v, length) {
    for (let x = u; x < u + length; x += 28)
      g.stroke(
        [
          [x, v, 96],
          [x + 12, v - 18, 96],
        ],
        n ? D : T,
      );
  }
  const pillars = art();
  column(pillars, -99, 13, 30, true);
  column(pillars, -100, -70, 53, true);
  column(pillars, -66, -151, 94);
  column(pillars, 24, -151, 94);
  column(pillars, 110, -151, 94);
  column(pillars, 206, -151, 94);
  out.supports = pillars;
  const near = art();
  column(near, -65, -68, 54);
  column(near, -67, 13, 31);
  out.nearColumns = near;
  const shed = art();
  for (const [x, y, z] of [
    [-66, -151, 90],
    [24, -151, 90],
    [110, -151, 90],
    [206, -151, 90],
    [-65, -68, 53],
    [-67, 13, 31],
  ]) {
    const [a, b] = P(x, y, 0);
    shed.poly(
      [
        [a - 7, b + 1],
        [a + 6, b - 5],
        [a + 9 + 0.64 * z, b + 0.19 * z],
        [a + 2 + 0.64 * z, b + 6 + 0.19 * z],
      ],
      shade(o, 0.34),
    );
    shed.oval(a, b, 10, 5, shade(o, 0.49));
  }
  // A short overhang at the foot; its shadow follows the slope all the
  // way to the floor. The projecting handrail casts a separate thin line.
  for (const [spread, alpha] of [
    [6, 0.11],
    [3, 0.21],
    [0, 0.43],
  ]) {
    shed.poly(
      [
        [137, 271],
        [179, 248],
        [200, 253 - spread],
        [242, 273 - spread],
        [286 + spread, 301],
        [288 + spread, 304],
        [247, 325 + spread],
        [238, 321 + spread],
        [178, 293 + spread],
      ],
      shade(o, alpha),
    );
  }
  shed.line(242, 268, 300, 307, shade(o, 0.45));
  for (let j = 0; j <= 3; j++) {
    const x = 242 + 19 * j,
      y = 268 + 13 * j;
    shed.line(x, y, x - 14, y - 4, shade(o, 0.42));
  }
  shed.poly(
    [
      [172, 277],
      [184, 270],
      [250, 314],
      [245, 325],
      [178, 292],
    ],
    shade(o, 0.6),
  );
  shed.poly(
    [
      [241, 322],
      [284, 300],
      [292, 305],
      [249, 327],
    ],
    shade(o, 0.58),
  );
  for (let i = 0; i < 11; i++) {
    const x = -59,
      y = -19 - i * 8;
    const [a, b] = P(x, y);
    shed.line(a, b - 1, a + 45, b + 14, shade(o, 0.22));
  }
  out.stairShadow = shed;
  // Upper floor with a distinct lip. Front rails are a separate depth plane.
  const deck = art();
  platform(deck, -104, -222, 96, 403, 74, true);
  beam(deck, [-104, -148, 96], [296, -148, 96], false, true);
  for (let j = 0; j < 3; j++) {
    const u = -104 + j * 111;
    deck.stroke(
      [
        [u, -148, 89],
        [u + 6, -148, 81],
        [u + 76, -148, 81],
        [u + 83, -148, 89],
      ],
      o,
    );
    deck.stroke(
      [
        [u, -148, 90],
        [u + 6, -148, 83],
        [u + 76, -148, 83],
        [u + 83, -148, 90],
      ],
      I,
    );
  }
  // Top platform safety edge starts after the gap in the stairs.
  rail(deck, [-104, -222, 96], [-104, -148, 96], 3, true);
  rail(deck, [-102, -222, 96], [296, -222, 96], 12, true);
  shadowRail(deck, -60, -148, 284);
  for (let i = -54; i < 226; i += 12)
    deck.stroke(
      [
        [i, -154, 96],
        [i + 8, -154, 96],
      ],
      n ? L : H,
    );
  out.deck = deck;
  const topRail = art();
  rail(topRail, [-64, -148, 96], [296, -148, 96], 11);
  beam(topRail, [-62, -148, 96], [296, -148, 96], false);
  for (const u of [-44, 10, 64, 118, 172, 220]) {
    const [x, y] = P(u, -148, 96);
    topRail.rect(x - 2, y + 4, 7, 4, edge);
    topRail.rect(x - 1, y + 4, 5, 2, n ? "ffad44" : bolt);
    topRail.set(x, y + 4, n ? "fff8ae" : W);
  }
  out.deckRail = topRail;
  // Two flights. Both the geometry and gameplay derive their feet from 8×4 treads.
  const landing = art(),
    sideRamp = art(),
    sideRail = art(),
    landingRail = art();
  platform(landing, -104, -20, 32, 40, 40);
  beam(landing, [-104, 20, 32], [-64, 20, 32], true);
  rail(landing, [-104, -20, 32], [-104, 20, 32], 2, true);
  rail(landingRail, [-104, 20, 32], [-64, 20, 32], 2);
  out.middle = landing;
  out.middleRail = landingRail;
  for (let i = 7; i >= 0; i--) {
    const x = -8 * (i + 1),
      z = (i + 1) * 4;
    sideRamp.side(x + 8, -20, z - 4, 40, 4, rust, edge);
    sideRamp.roof(x, -20, z, 8, 40, I);
    sideRamp.roof(x + 3, -19, z, 5, 38, n ? "654441" : "e48638");
    sideRamp.stroke(
      [
        [x + 8, -20, z],
        [x + 8, 20, z],
      ],
      n ? lip : W,
    );
    sideRamp.stroke(
      [
        [x + 5, -18, z],
        [x + 5, 19, z],
      ],
      n ? T : E,
    );
    if (i % 2 === 0) {
      sideRamp.side(x + 8, 6, z - 3, 6, 1, n ? A : lip);
      sideRamp.side(x + 8, -16, z - 3, 6, 1, n ? B : lip);
    }
  }
  rail(sideRamp, [-64, -20, 32], [0, -20, 0], 3, true);
  beam(sideRail, [-64, 20, 32], [0, 20, 0], true);
  rail(sideRail, [-64, 20, 32], [0, 20, 0], 3);
  // The stringer tapers into a metal shoe instead of continuing below the
  // floor. Keep the toe strip behind the near rail in the actor stencil.
  for (let x = 223; x <= 245; x++) {
    const y = Math.round(322 + (x - 244) * 0.5);
    sideRail.rect(x, y + 1, 1, 14, 0);
  }
  for (let k = 0; k < 3; k++) {
    sideRamp.stroke(
      [
        [1 + k, -20, 0],
        [1 + k, 20, 0],
      ],
      [edge, n ? T : I, n ? E : lip][k],
    );
  }
  for (const j of [-19, 19]) {
    const g = j > 0 ? sideRail : sideRamp;
    g.solid(-2, j - 2, 0, 5, 4, 3, n ? I : lit, rust, edge, o);
    g.set(...P(2, j, 3), n ? L : W);
  }
  out.bottom = sideRamp;
  out.bottomRail = sideRail;
  for (const [id, first, last] of [
    ["High", 12, 16],
    ["Gate", 5, 12],
    ["Low", 0, 5],
  ]) {
    const ground = art(),
      f = art(),
      a = -20 - first * 8,
      z = 32 + first * 4,
      v = -20 - last * 8,
      h = 32 + last * 4;
    rail(ground, [-104, a, z], [-104, v, h], id === "Gate" ? 3 : 2, true);
    for (let i = last - 1; i >= first; i--) {
      const y = -20 - 8 * (i + 1),
        k = 32 + (i + 1) * 4;
      ground.front(-104, y + 8, k - 4, 40, 4, rust, edge);
      ground.roof(-104, y, k, 40, 8, n ? T : I);
      ground.roof(-103, y + 2, k, 38, 6, n ? "624843" : "d97836");
      ground.stroke(
        [
          [-104, y + 8, k],
          [-64, y + 8, k],
        ],
        n ? "b37850" : W,
      );
      ground.stroke(
        [
          [-103, y + 7, k],
          [-65, y + 7, k],
        ],
        n ? E : A,
      );
      ground.stroke(
        [
          [-97, y + 4, k],
          [-77, y + 4, k],
        ],
        n ? T : I,
      );
      if (i % 2 === 1) {
        for (const x of [-98, -75]) {
          ground.front(x, y + 8, k - 3, 5, 1, n ? A : lip);
          ground.set(...P(x + 2, y + 8, k - 2), n ? "fff8ae" : W);
        }
      }
    }
    beam(f, [-64, a, z], [-64, v, h], false, true);
    rail(f, [-64, a, z], [-64, v, h], id === "Gate" ? 3 : 2);
    out["step" + id] = ground;
    out["guard" + id] = f;
  }
}
