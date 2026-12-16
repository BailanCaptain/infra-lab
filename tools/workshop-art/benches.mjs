import { contacts, tiles } from "./glaze.mjs";
import { art, P, pal, seedRand } from "./raster.mjs";
import { style } from "./stage.mjs";
import { equipment } from "../../experiences/pixel-journey/modules/workshop-layout.js";

// The five floor instruments and the service bay. Coordinates on each bench are
// local to its back corner; the same footprint is used in the walking map.
export function benches(n, out) {
  const { voidc: rim, ink, cold, D, G, J, L, H, A, B, C, F, U, E, I, T, X } = style(n);
  const [, shale, sea, foam, brass, copper, umber, paper, red, bulb, glass, crt, signal, gem, light, silver] =
    pal(
      n
        ? "283e51 172639 155262 598b90 b37945 984b34 4f3439 f3d496 c6392c fff5ad 051528 104647 67fbbc 29c9c4 a1dcce 829c9b 776180"
        : "8c9c85 3e5051 24625e 7bb598 dc9a48 b86231 763b2c ffe7a6 ed5724 fff7bc 142b36 0c4141 74eca0 36b192 e0e8af d4c898 7e6173",
    );
  const r = seedRand(5839);
  const box = [foam, sea, shale, ink],
    beige = [paper, silver, brass, ink],
    iron = [L, G, D, ink],
    rust = [A, copper, umber, ink],
    dark = [G, D, cold, rim];
  const floor = out.floor;
  function wire(g, points, skin, edge = ink, bright = H) {
    let prev = points[0];
    for (const [x, y, h = 0] of points.slice(1)) {
      const [a, b] = prev;
      const m = Math.ceil(Math.max(Math.abs(x - a), Math.abs(y - b)) + 2),
        path = [];
      for (let i = 0; i <= m; i++) {
        const t = i / m;
        path.push([a + (x - a) * t, b + (y - b) * t + 4 * h * t * (1 - t)]);
      }
      for (const [x0, y0] of path) g.rect(x0 - 1, y0 - 1, 3, 4, edge);
      g.wire(path, skin);
      for (let i = 0; i < path.length; i++) if ((i + 9) % 23 < 8) g.set(path[i][0], path[i][1] - 1, bright);
      prev = [x, y];
    }
  }
  function leads() {
    // Cloth-wrapped power leads follow the joints in the tiles.
    wire(
      floor,
      [
        [111, 303],
        [147, 325, 6],
        [164, 353, 4],
        [194, 379, 3],
      ],
      n ? T : I,
      cold,
      n ? E : H,
    );
    wire(
      floor,
      [
        [190, 377],
        [262, 402, 14],
        [302, 416, -2],
        [342, 421, 2],
      ],
      n ? I : E,
      ink,
      n ? T : H,
    );
    wire(
      floor,
      [
        [364, 421],
        [414, 402, 4],
        [456, 391, -6],
        [508, 411, 3],
      ],
      T,
      D,
      n ? G : H,
    );
    wire(
      floor,
      [
        [372, 426],
        [418, 405, 5],
        [457, 395, -6],
        [508, 416, 3],
      ],
      n ? U : F,
      ink,
      n ? I : E,
    );
    wire(
      floor,
      [
        [535, 415],
        [576, 371, -5],
        [617, 365, 8],
        [653, 376, 1],
      ],
      T,
      ink,
      I,
    );
    wire(
      floor,
      [
        [544, 415],
        [580, 374, -4],
        [624, 367, 9],
        [660, 378, 0],
      ],
      X,
      cold,
      n ? G : L,
    );
    wire(
      floor,
      [
        [391, 212],
        [387, 245, 4],
        [402, 274, 5],
        [447, 297, 9],
      ],
      U,
      ink,
      n ? I : E,
    );
    wire(
      floor,
      [
        [479, 307],
        [521, 296, 12],
        [562, 308, 3],
      ],
      T,
      ink,
      n ? I : L,
    );
  }

  function unit(id, draw) {
    const [u, v, w, d] = equipment[id];
    const img = art(),
      { set, rect, oval, line, wire: path } = img;
    const block = (x, y, z, l, b, h, p) => img.solid(u + x, v + y, z, l, b, h, ...p);
    const face = (x, y, z, l, b, c, e) => img.front(u + x, v + y, z, l, b, c, e);
    const side = (x, y, z, l, b, c, e) => img.side(u + x, v + y, z, l, b, c, e);
    const top = (x, y, z, l, b, c, e) => img.roof(u + x, v + y, z, l, b, c, e);
    const p = (x, y, z) => P(u + x, v + y, z);
    const spot = (x, y, z, c) => set(...p(x, y, z), c);
    const seam = (coords, c) =>
      path(
        coords.map((pt) => p(...pt)),
        c,
      );
    const cord = (a, b, bend, color, edge, highlight) =>
      wire(img, [p(...a), [...p(...b), bend]], color, edge, highlight);
    const base = (h, palette = iron) => {
      for (const x of [3, w - 8]) for (const y of [3, d - 8]) block(x, y, 0, 5, 5, 4, dark);
      block(0, 0, 4, w, d, h - 4, palette);
      seam(
        [
          [1, d, h],
          [w - 1, d, h],
        ],
        n ? L : light,
      );
      seam(
        [
          [1, d, 5],
          [1, d, h - 1],
        ],
        palette[0],
      );
      seam(
        [
          [w, d - 1, h - 2],
          [w, d - 1, 6],
        ],
        palette[1],
      );
      for (let i = 3; i < d - 3; i += 5) spot(w, i, 6, palette[0]);
    };
    const switchbank = (x, y, z, count) => {
      face(x, y, z, count * 4 + 2, 6, D, ink);
      for (let i = 0; i < count; i++) {
        const t = x + 3 + i * 4;
        face(t - 1, y, z + 1, 2, 4, [red, sea, silver][i % 3], ink);
        spot(t, y, z + (i % 3 === 0 ? 2 : 4), [A, gem, light][i % 3]);
      }
    };
    function vents(x, y, z, len, num, shape = 1) {
      for (let i = 0; i < num; i++)
        for (let k = 0; k < 2; k++) {
          const pos = z - i * 3 - k;
          seam(
            [
              [x, y, pos],
              [shape ? x : x + len, shape ? y + len : y, pos],
            ],
            k ? G : cold,
          );
        }
    }
    function fasten(x, y, z, c = paper) {
      const [a, b] = p(x, y, z);
      rect(a - 1, b - 1, 3, 3, ink);
      rect(a - 1, b - 1, 2, 2, brass);
      set(a - 1, b - 1, c);
    }
    const sheet = (x, y, z, len, depth) => {
      top(x, y, z, len, depth, paper, brass);
      for (let i = 2; i < depth - 1; i += 2) {
        spot(x + 1, y + i, z, umber);
        spot(x + len - 1, y + i, z, umber);
        seam(
          [
            [x + 3, y + i, z],
            [x + len - r(3, 8), y + i, z],
          ],
          i === 2 ? copper : T,
        );
      }
    };
    function osc(x, y, z, l, h, bright = signal) {
      face(x, y, z, l, h, slate, ink);
      face(x + 2, y, z + 2, l - 4, h - 4, glass, ink);
      for (let i = 3; i < l - 2; i += 4)
        seam(
          [
            [x + i, y, z + 3],
            [x + i, y, z + h - 3],
          ],
          crt,
        );
      for (let j = 3; j < h - 2; j += 4)
        seam(
          [
            [x + 3, y, z + j],
            [x + l - 3, y, z + j],
          ],
          crt,
        );
      const wave = [];
      for (let i = 3; i < l - 2; i++) {
        const level = Math.sin(i * 0.4) * 0.41 + Math.sin(i * 0.91) * 0.31 + (i % 13 === 0 ? 0.31 : 0);
        wave.push([x + i, y, z + h / 2 + level * (h - 6) * 0.58]);
      }
      seam(wave, bright);
      seam(
        [
          [x + 2, y, z + h - 1],
          [x + l - 2, y, z + h - 1],
        ],
        foam,
      );
    }
    const slate = n ? J : sea;
    draw({
      w,
      d,
      img,
      base,
      block,
      face,
      side,
      top,
      p,
      spot,
      seam,
      cord,
      switchbank,
      vents,
      fasten,
      sheet,
      osc,
      rect,
      set,
      oval,
      path,
      line,
    });
    out[id] = img;
  }
  // Streaming: a split-platen teletype. A fanfold strip crosses a brass roller.
  unit(4, ({ w, d, base, block, face, side, top, p, spot, seam, cord, vents, fasten, sheet, oval }) => {
    base(24, box);
    face(2, d, 7, 36, 14, shale, ink);
    for (let i = 0; i < 3; i++) {
      face(3 + i * 12, d, 8, 10, 12, i === 2 ? copper : sea, ink);
      face(5 + i * 12, d, 14, 6, 4, silver, ink);
      seam(
        [
          [6 + i * 12, d, 16],
          [9 + i * 12, d, 16],
        ],
        T,
      );
    }
    side(w, 4, 8, 33, 13, sea, ink);
    vents(w, 7, 18, 14, 3);
    block(-1, -1, 24, 42, 44, 3, beige);
    // Paper carrier, guide bar, band and spindle.
    block(3, 3, 27, 34, 16, 17, rust);
    face(5, 19, 31, 29, 10, glass, ink);
    for (let k = 0; k < 2; k++)
      seam(
        [
          [6, 19, 35 + k * 3],
          [33, 19, 35 + k * 3],
        ],
        k ? brass : D,
      );
    for (const a of [4, 33]) block(a, 4, 42, 3, 9, 10, dark);
    block(4, 6, 47, 32, 4, 4, iron);
    face(8, 8, 49, 23, 14, paper, umber);
    top(8, 6, 63, 23, 2, bulb, brass);
    for (let j = 0; j < 5; j++) {
      const z = 51 + j * 2;
      seam(
        [
          [12, 8, z],
          [24 + (j % 3) * 2, 8, z],
        ],
        j === 4 ? red : umber,
      );
      spot(9, 8, z, T);
      spot(30, 8, z, T);
    }
    top(8, 8, 50, 23, 6, paper, brass);
    face(8, 14, 44, 23, 6, silver, brass);
    for (let j = 0; j < 9; j++) spot(10 + j * 2, 14, 47, umber);
    const [a, b] = p(37, 8, 48);
    oval(a, b, 3, 4, ink);
    oval(a, b, 2, 3, I);
    oval(a, b - 1, 1, 2, paper);
    block(3, 20, 27, 34, 15, 3, iron);
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 10; i++) block(5 + i * 3, 21 + j * 3, 30, 2, 2, 1, i > 7 ? rust : beige);
    block(10, 31, 30, 18, 2, 1, beige);
    sheet(18, 34, 28, 18, 9);
    for (let i = 0; i < 2; i++) fasten(7 + i * 25, 19, 39);
    cord([36, 11, 37], [38, 33, 26], 9, U);
  });
  // KV archive: staggered drawers, removable cartridges and a copper busbar.
  unit(5, ({ w, d, base, block, face, side, spot, vents, sheet }) => {
    base(54, iron);
    face(3, d, 10, 34, 40, cold, ink);
    for (let j = 0; j < 5; j++) {
      const z = 11 + j * 8;
      for (let i = 0; i < 3; i++) {
        const x = 4 + i * 11,
          lift = j === 3 && i === 1 ? 6 : j === 1 && !i ? 3 : 0;
        const mat = [box, iron, rust, box, box][(i + 2 * j) % 5];
        block(x, d, z, 10, lift, 6, mat);
        face(x + 2, d + lift, z + 2, 6, 3, mat === box ? silver : brass, ink);
        spot(x + 2, d + lift, z + 4, mat === rust ? A : signal);
      }
    }
    face(38, d, 13, 2, 32, brass, umber);
    for (let i = 0; i < 7; i++) spot(39, d, 15 + 4 * i, A);
    side(w, 4, 10, 30, 39, sea, ink);
    vents(w, 7, 46, 23, 5);
    for (let j = 0; j < 6; j++) {
      side(w, 6 + j * 4, 14, 2, 14, shale, ink);
      spot(w, 7 + j * 4, 25, j % 3 ? gem : A);
    }
    block(1, 1, 54, w - 2, d - 2, 2, box);
    block(6, 4, 56, 32, 14, 3, dark);
    for (let j = 0; j < 3; j++) block(9 + j * 9, 6, 59, 6, 10, 5 - (j % 2) * 3, j === 2 ? rust : iron);
    sheet(13, 20, 56, 18, 11);
    for (const x of [3, w - 4]) for (const y of [4, d - 4]) spot(x, y, 56, paper);
  });
  // AI Core: a maintenance bench with an exposed die, heat pipes and board traces.
  unit(6, ({ w, d, base, block, face, side, top, spot, seam, cord, switchbank, vents, osc }) => {
    base(19, rust);
    face(3, d, 7, w - 6, 10, D, ink);
    switchbank(6, d, 9, 5);
    vents(32, d, 15, 18, 2, 0);
    side(w, 6, 6, d - 12, 11, T, ink);
    vents(w, 11, 15, 21, 3);
    block(-2, -2, 19, w + 4, d + 4, 4, beige);
    block(1, 1, 23, 56, 41, 2, box);
    top(3, 4, 25, 52, 36, crt, ink);
    for (let i = 0; i < 6; i++) {
      const a = 5 + i * 3;
      seam(
        [
          [a, 8, 25],
          [a, 17 + i, 25],
          [a + 7, 24 + i, 25],
          [a + 12, 24 + i, 25],
        ],
        i % 3 ? sea : brass,
      );
      seam(
        [
          [51, 8 + 2 * i, 25],
          [44, 8 + 2 * i, 25],
          [36, 16 + 2 * i, 25],
        ],
        i % 3 ? gem : brass,
      );
    }
    block(17, 9, 25, 25, 22, 3, dark);
    block(20, 12, 28, 19, 16, 3, rust);
    top(21, 13, 31, 17, 14, glass, brass);
    top(23, 14, 31, 14, 12, sea, ink);
    for (let x = 24; x < 36; x += 4)
      for (let y = 15; y < 26; y += 4) top(x, y, 31, 3, 3, y === 19 ? gem : foam);
    for (let i = 0; i < 4; i++) {
      block(6 + i * 11, 32, 25, 9, 5, 2, iron);
      for (let j = 0; j < 4; j++) spot(7 + i * 11 + j * 2, 37, 26, light);
    }
    for (let j = 0; j < 5; j++) block(44 + j * 2, 9, 25, 1, 15, 10, iron);
    for (let j = 0; j < 3; j++) cord([39, 16 + j * 3, 29], [46, 13 + j * 3, 36], -3, copper, umber, A);
    block(1, 1, 25, 23, 9, 16, box);
    osc(3, 10, 26, 19, 14);
    for (let y = 12; y < 28; y += 5) block(7, y, 25, 5, 3, 3, dark);
    for (const x of [2, 56]) for (const y of [2, 41]) spot(x, y, 25, paper);
  });
  // Prefill and decode: a pair of cabinets connected by visible fibre loops.
  unit(7, ({ base, block, face, side, top, spot, seam, cord, vents }) => {
    base(10, dark);
    for (let j = 0; j < 2; j++) {
      const x = 1 + j * 29,
        y = 4 + j * 3,
        mat = j ? box : rust;
      block(x, y, 10, 23, 32, 48, mat);
      face(x + 2, y + 32, 14, 19, 41, shale, ink);
      for (let i = 0; i < 4; i++) {
        const z = 17 + i * 7;
        face(x + 3, y + 32, z, 17, 5, mat[1], ink);
        seam(
          [
            [x + 5, y + 32, z + 3],
            [x + 13, y + 32, z + 3],
          ],
          ink,
        );
        spot(x + 17, y + 32, z + 3, i % 2 ? signal : bulb);
      }
      face(x + 4, y + 32, 46, 15, 7, glass, rim);
      for (let i = 0; i < 4; i++) face(x + 5 + i * 3, y + 32, 47, 2, r(1, 4), j ? gem : A);
      for (let i = 0; i < 7; i++)
        seam(
          [
            [x + 3, y + 4 + i * 3, 58],
            [x + 19, y + 4 + i * 3, 58],
          ],
          mat[2],
        );
      top(x + 4, y + 25, 58, 9, 4, silver);
      side(x + 23, y + 3, 15, 26, 39, mat[2], ink);
      vents(x + 23, y + 6, 50, 20, 5);
      vents(x + 23, y + 6, 30, 20, 4);
      block(x + 7, y + 8, 58, 9, 12, 3, dark);
    }
    for (let j = 0; j < 3; j++)
      cord([13, 14 + j * 3, 62], [42, 17 + j * 3, 62], -14 + j * 2, [B, X, sea][j], ink, [A, light, foam][j]);
  });
  // Network operations: a tall, louvred switchboard and a three-screen console.
  unit(8, ({ w, d, base, block, face, side, p, seam, cord, vents, sheet, osc, rect, oval }) => {
    base(24, box);
    face(3, d, 8, w - 6, 13, shale, ink);
    for (const x of [5, 18, 31]) {
      face(x, d, 9, 11, 10, sea, ink);
      face(x + 3, d, 14, 6, 2, brass, ink);
    }
    side(w, 4, 9, 38, 11, shale, ink);
    vents(w, 8, 18, 30, 3);
    block(-2, -2, 24, w + 4, d + 4, 3, beige);
    block(0, 0, 27, w, 25, 50, iron);
    side(w, 3, 32, 19, 38, sea, ink);
    vents(w, 6, 66, 12, 6);
    vents(w, 6, 44, 12, 4);
    face(2, 25, 30, w - 4, 44, sea, ink);
    osc(3, 25, 47, 41, 25);
    for (let i = 0; i < 2; i++) {
      face(4 + i * 20, 25, 32, 18, 12, glass, ink);
      for (let j = 0; j < 5; j++) face(6 + i * 20 + j * 3, 25, 34, 2, r(1, 8), i ? A : gem);
    }
    for (let i = 0; i < 6; i++)
      seam(
        [
          [4, 3 + i * 3, 77],
          [43, 3 + i * 3, 77],
        ],
        D,
      );
    for (let i = 0; i < 2; i++) {
      block(5 + i * 36, 8, 77, 4, 6, 4, dark);
      const [x, y] = p(7 + i * 36, 11, 81);
      rect(x - 1, y - 10, 2, 11, ink);
      oval(x, y - 11, 2, 2, umber);
      oval(x, y - 11, 1, 1, red);
    }
    block(3, 27, 27, 42, 16, 3, box);
    for (let j = 0; j < 3; j++) for (let i = 0; i < 7; i++) block(5 + 3 * i, 29 + j * 4, 30, 2, 3, 1, beige);
    for (let j = 0; j < 3; j++) {
      block(29 + j * 5, 30, 30, 3, 9, 1, dark);
      block(29 + j * 5, 31 + j * 2, 31, 3, 2, 2, j === 0 ? rust : beige);
    }
    cord([46, 10, 65], [47, 33, 30], 13, T);
    sheet(19, 39, 31, 13, 10);
  });
  // The patch bay has real sockets and leads that sag by different amounts.
  unit("network", ({ w, d, base, block, face, side, spot, seam, cord, vents, fasten, sheet }) => {
    base(53, iron);
    side(w, 3, 10, d - 6, 38, sea, ink);
    vents(w, 6, 44, 14, 5);
    for (let j = 0; j < 4; j++) {
      const z = 11 + j * 10;
      face(3, d, z, w - 6, 8, j === 3 ? sea : D, ink);
      for (let i = 0; i < 8; i++) {
        const x = 6 + i * 5;
        face(x, d, z + 2, 3, 4, glass, ink);
        spot(x + 1, d, z + 6, i % 3 ? gem : A);
      }
      fasten(46, d, z + 4);
    }
    for (let j = 0; j < 6; j++) {
      const x = 7 + j * 5,
        t = 43 - j * 5,
        z = 44 - (j % 3) * 10;
      cord(
        [x, d, z],
        [t, d, 14 + (j % 2) * 10],
        7 + j * 2,
        [sea, B, X, C, foam, L][j],
        ink,
        [gem, A, light, B, light, H][j],
      );
      spot(x, d, z, bulb);
    }
    block(7, 5, 53, 39, 15, 3, box);
    sheet(9, 5, 56, 17, 11);
    for (let x = 29; x < 43; x += 3)
      seam(
        [
          [x, 7, 56],
          [x, 16, 56],
        ],
        D,
      );
  });
  // Repair bench: a card held upright in a jig, short DIMMs and a probe.
  unit(
    "hardware",
    ({ w, d, base, block, face, p, seam, cord, switchbank, vents, sheet, osc, oval, line }) => {
      base(22, iron);
      face(3, d, 7, w - 6, 12, D, ink);
      switchbank(5, d, 11, 5);
      vents(33, d, 16, 17, 3, 0);
      block(-2, -1, 22, w + 4, d + 3, 4, beige);
      block(2, 2, 26, 31, 9, 23, box);
      osc(3, 11, 29, 28, 18, A);
      block(35, 5, 26, 17, 17, 3, box);
      for (let i = 0; i < 4; i++) {
        block(36 + i * 4, 7, 29, 2, 13, 10, i === 1 ? rust : iron);
        seam(
          [
            [38 + i * 4, 8, 38],
            [38 + i * 4, 19, 38],
          ],
          i === 1 ? A : light,
        );
      }
      sheet(3, 14, 26, 14, 11);
      for (let j = 0; j < 3; j++) block(18 + j * 5, 18, 26, 4, 6, 2, dark);
      cord([31, 11, 37], [39, 16, 39], 6, red, umber, A);
      cord([30, 11, 32], [49, 18, 33], 8, T, ink, brass);
      const [x, y] = p(51, 5, 27);
      line(x, y, x + 4, y - 29, ink);
      line(x - 1, y, x + 3, y - 29, brass);
      line(x + 4, y - 29, x - 12, y - 31, ink);
      line(x + 4, y - 30, x - 12, y - 32, brass);
      oval(x - 12, y - 30, 6, 3, umber);
      oval(x - 12, y - 29, 5, 2, bulb);
    },
  );
  tiles(n, floor);
  contacts(n, out);
  leads();
}
