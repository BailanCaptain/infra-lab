import { art, seedRand, P, pal, shade, clamp } from "./raster.mjs";
import { style } from "./stage.mjs";
// An indigo work jacket folded over the sloping rail. Keep a continuous hem
// between the cuffs, a turned collar and a single brass patch on the lit side.
const jacket = [
  ".............##########..............",
  "............#hhllllllls#.............",
  "...........#hllddddddsml#............",
  ".........##hlld##gg##dsll##..........",
  "......###hhlld########dhhll###.......",
  "....##chllllds########dslllllll##....",
  "...#hllmlmmmsld######dlssmmmllllm#...",
  "...#lllmlsssllld####dlllssmmmsmmms#..",
  "..#hllmmssmmssmld##dlmssmmmmmssmms#..",
  "..#llmmsmmmmmmsslddlssmmmmmmmssmmss#.",
  "..#llmmsmmmmmmmmsllsmmmmmmmmmssmmss#.",
  "..#hlmmslmmmlllmmdsmlmmmmmmmmssmmls#.",
  "..#llmmsmmmhgwwgmdsmlhlllllmmssmlms#.",
  "..#hlmmdmmmggrrgmdgmlmmggmmsmsdsmls#.",
  ".#llmmsdmmmmmmmmmdsmlssmmsmssdssmms#.",
  ".#lmlmsdmmmmmmmmmdsmlsmmmmmssdsmsmss#",
  ".#mllmsdmlmmmmmmmdsmlmsmmsmssdsmsmss#",
  ".#lmmsddmlmmmmmmmdgmmslllllssdsmmsss#",
  ".#mmmsddmlmmmmmmmdsmmsssssmmmddssmss#",
  ".#sssmdsllmmmmsmmdsmmmmmsmmmsddsmmss#",
  "#hlmmmdslmmmmsmmmdsmmmmmmsmmsddmsmms#",
  "#lllmmdsmmmslmmmmdgmmmmmmsmmsddsmsss#",
  "#lmssddmmmslmmmmmdsmmmmmmslmsd#dsmsd#",
  "#sddd#dmmsslmmmsmdsmmmmsmslmsd##ddd#.",
  "#hllll#msllmmmsmmdsmmmsmsmmmsd#lmms#.",
  "#lmmms#mslmmmsmmmdgmmmmsmmmssd#msss#.",
  ".#sgsd#msmmmmmmmmdsmmmsmmmmmssd#sgd#.",
  ".#####dlmmlllmmmmdsmmllmmmsmmsd####..",
  "......dmmmmmlllmmgslmmmmmlmmsd.......",
  "......#sssssssssddsssssssssssd.......",
  ".......#dddddddd##dddddddddd#........",
  "........########..##########.........",
];
function hangJacket(g, night) {
  const colors = pal(
    night
      ? "0c1726 112338 182f4b 254969 366690 558ea0 8ac8cf c58639 ffc876 974830"
      : "181d2e 1b3148 254863 376889 518a9f 8fbab2 cce0bf f5b34d fff0ad c05e30",
  );
  const [x, y] = P(40, -148, 115);
  for (const [j, row] of jacket.entries()) {
    for (let i = 0; i < row.length; i++) {
      if (row[i] === ".") continue;
      const dx = i - 18;
      const k = "#dsmlhcgwr".indexOf(row[i]);
      g.set(x + dx, y + j - 5 + Math.round(dx * 0.43), colors[k]);
    }
  }
}

export function props(n, out) {
  const s = style(n),
    { voidc: o, ink, cold, D, G, J, L, H, W, A, B, C, S, F, U, E, I, T, leaf } = s,
    r = seedRand(7113);
  const [
    bisque,
    ivory,
    gold,
    clay,
    patina,
    light,
    mint,
    olive,
    green,
    lamp,
    brass,
    ,
    glass,
    signal,
    peach,
    ruby,
    smoke,
  ] = n
    ? pal(
        "989392 dfc391 ac8355 825241 1e5456 528883 73bbbb 254448 34656a fff3a5 a87032 929d86 08303c 76f9b0 ffbc64 f55931 232e4c",
      )
    : pal(
        "f1d095 fff1c1 e4a752 b86835 26635d 539376 95c896 344f4a 478271 fff6bf b66222 f1e599 0c3f3c 84eca0 ffc260 e34119 323d48",
      );
  const lamps = n ? pal("ffa347 ffd665 fffbd0 451c24") : pal("fc9d2f ffd067 fff1a2 802820");
  function spark(g, x, y, on = true, green = false) {
    g.rect(x - 1, y - 1, 3, 3, on ? (green ? patina : brass) : cold);
    g.rect(x - 1, y - 1, 2, 2, on ? (green ? signal : B) : J);
    g.set(x - 1, y - 1, on ? lamp : G);
  }
  function lightPool(g, x, y, w, h, c, max = 0.5) {
    for (let j = -h; j <= h; j++)
      for (let k = -w; k <= w; k++) {
        const a = clamp(1 - (j / h) ** 2 - (k / w) ** 2);
        if (a > 0) g.set(x + k, y + j, shade(c, Math.round(max * a * a * 32) / 32));
      }
  }
  function shadeLamp(g, x, y) {
    g.rect(x - 2, y - 6, 5, 7, o);
    g.rect(x - 1, y - 5, 2, 6, brass);
    g.poly(
      [
        [x - 7, y + 5],
        [x - 2, y - 1],
        [x + 2, y - 1],
        [x + 7, y + 5],
      ],
      I,
      F,
    );
    g.line(x - 3, y, x - 6, y + 4, gold);
    g.rect(x - 7, y + 4, 15, 2, lamps[0]);
    g.rect(x - 6, y + 5, 13, 2, lamps[1]);
    g.oval(x, y + 7, 3, 1, lamp);
  }
  function trimBolt(g, u, v, z) {
    const [x, y] = P(u, v, z);
    g.rect(x, y, 2, 2, ink);
    g.set(x, y, n ? J : W);
  }
  function tray(g, u, v, z, w, d, a = 0) {
    const { solid: T0, stroke: q } = g;
    T0(u, v, z, w, d, 4, a ? L : bisque, a ? green : clay, olive, o);
    q(
      [
        [u + 1, v + d, z + 4],
        [u + w - 1, v + d, z + 4],
      ],
      a ? mint : ivory,
    );
    q(
      [
        [u + w, v + 1, z + 3],
        [u + w, v + d, z + 3],
      ],
      a ? J : E,
    );
    q(
      [
        [u + 3, v + d - 2, z + 4],
        [u + w - 4, v + d - 2, z + 4],
      ],
      a ? G : gold,
    );
  }
  function drawMeters(g, u, v, z, w = 9) {
    const { front: f, stroke: q } = g;
    f(u, v, z, w + 2, 9, cold, ink);
    f(u + 1, v, z + 1, w, 7, A);
    f(u + 2, v, z + 1, w - 2, 6, lamp);
    for (let i = 0; i < 3; i++)
      q(
        [
          [u + 3 + i * 2, v, z + 6],
          [u + 3 + i * 2, v, z + 5],
        ],
        I,
      );
    q(
      [
        [u + 6, v, z + 2],
        [u + 4, v, z + 5],
      ],
      ruby,
    );
  }
  // Solid cases and trays form the computer's stationary body.
  const station = art();
  {
    const g = station,
      { solid: c, front: f, side: b, roof: t, stroke: q, rect: R, line: l, set: d, oval: e } = g;
    const u = -121,
      v = -174;
    t(u + 1, v - 2, 0, 31, 61, ink);
    t(-108, v + 5, 0, 17, 55, D);
    for (let k = 0; k < 2; k++) {
      const y = v + 2 + k * 41;
      c(u + 2, y, 1, 24, 15, 20, light, olive, patina, ink);
      b(u + 26, y + 2, 3, 11, 16, D, ink);
      for (let j = 0; j < 3; j++) {
        b(u + 26, y + 3, 4 + j * 5, 9, 4, green);
        q(
          [
            [u + 26, y + 5, 6 + j * 5],
            [u + 26, y + 9, 6 + j * 5],
          ],
          H,
        );
      }
      q(
        [
          [u + 26, y + 15, 3],
          [u + 26, y + 15, 20],
        ],
        light,
      );
      f(u + 4, y + 15, 4, 19, 13, patina, ink);
      for (let a = 0; a < 5; a++) f(u + 8 + 2 * a, y + 15, 9, 1, 5, olive);
    }
    c(u + 1, v + 1, 13, 6, 54, 7, T, olive, D, ink);
    tray(g, u, v, 19, 28, 60);
    c(-119, -154, 23, 17, 24, 2, H, olive, patina, ink);
    c(-120, -154, 25, 17, 24, 18, ivory, bisque, light, ink);
    b(-103, -153, 26, 22, 16, bisque);
    b(-103, -150, 28, 16, 13, olive, ink);
    b(-103, -149, 29, 14, 11, glass);
    q(
      [
        [-103, -149, 39],
        [-103, -138, 39],
      ],
      green,
    );
    q(
      [
        [-103, -148, 39],
        [-103, -148, 35],
      ],
      patina,
    );
    b(-103, -153, 34, 1, 6, I);
    trimBolt(g, -103, -152, 30);
    q(
      [
        [-120, -130, 27],
        [-120, -130, 42],
      ],
      lamp,
    );
    q(
      [
        [-119, -130, 43],
        [-104, -130, 43],
      ],
      W,
    );
    for (let k = 0; k < 5; k++) f(-118 + k * 2, -130, 33, 1, 6, gold);
    for (let j = 0; j < 6; j++)
      q(
        [
          [-117, -134 - j * 3, 43],
          [-110, -134 - j * 3, 43],
        ],
        E,
      );
    c(-102, -153, 23, 8, 22, 1, bisque, E, T, ink);
    t(-101, -152, 24, 6, 19, olive);
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 9; k++)
        d(...P(-101 + j * 2, -152 + k * 2, 24), j === 2 && k === 8 ? ruby : n ? mint : ivory);
    // Printer and stream of folded continuous paper.
    c(-118, -173, 23, 23, 17, 18, mint, green, patina, ink);
    f(-117, -156, 24, 21, 15, patina, olive);
    q(
      [
        [-116, -156, 41],
        [-95, -156, 41],
      ],
      light,
    );
    for (let k = 0; k < 5; k++)
      q(
        [
          [-114, -156, 29 + k * 2],
          [-108, -156, 29 + k * 2],
        ],
        cold,
      );
    b(-95, -172, 24, 15, 16, green, olive);
    b(-95, -171, 26, 13, 3, ink);
    b(-95, -171, 32, 12, 7, brass, ink);
    b(-95, -170, 33, 10, 5, lamp);
    q(
      [
        [-95, -165, 33],
        [-95, -167, 36],
      ],
      S,
    );
    for (let j = 0; j < 4; j++)
      q(
        [
          [-115, -170 + j * 3, 41],
          [-107, -170 + j * 3, 41],
        ],
        green,
      );
    q(
      [
        [-118, -156, 41],
        [-118, -173, 41],
      ],
      W,
    );
    // Three books and a tin with two marking pens.
    for (let j = 0; j < 3; j++)
      c(-118 + j * 3, -125 + j, 23, 3, 6, [10, 12, 9][j], bisque, [S, E, U][j], I, T);
    const [mx, my] = P(-101, -120, 23);
    e(mx, my - 1, 3, 1, ink);
    R(mx - 3, my - 7, 6, 6, green);
    R(mx - 3, my - 7, 2, 6, L);
    R(mx - 2, my - 7, 5, 2, ink);
    l(mx, my - 6, mx + 2, my - 11, gold);
    l(mx - 1, my - 6, mx - 2, my - 13, C);
    // Hanging warm luminaire with a compact hood.
    R(310, 94, 2, 28, ink);
    R(311, 95, 1, 25, T);
    shadeLamp(g, 311, 124);
  }
  out.crt = station;
  const sun = art();
  lightPool(sun, 312, 136, 28, 26, n ? "ffb141" : "ffc656", n ? 0.44 : 0.23);
  lightPool(sun, 302, 162, 24, 22, n ? "75ffad" : "a0fac0", n ? 0.16 : 0.07);
  out.deskLight = sun;
  // Baked screen & print poses, positioned on the original projection.
  for (let k = 0; k < 5; k++) {
    const g = art(),
      { set: d, stroke: q, side: b, roof: t } = g;
    const lines = k === 0 ? 0 : k === 1 ? 1 : k < 4 ? 2 : 3;
    for (let j = 0; j < lines; j++)
      q(
        [
          [-103, -147, 37 - j * 2],
          [-103, -147 + [7, 9, 6][j], 37 - j * 2],
        ],
        j === 2 ? peach : signal,
      );
    q(
      [
        [-103, -147, 31],
        [-103, -145, 31],
      ],
      signal,
    );
    spark(g, ...P(-103, -131, 28), k > 0, true);
    t(-95, -170, 27, 5, 10, n ? "ffca7a" : W);
    const h = k < 3 ? 6 : k === 3 ? 9 : 13;
    b(-90, -170, 27 - h, 10, h, k === 3 ? lamp : bisque, E);
    for (let j = 0; j < h / 3; j++) {
      for (let i = 0; i < 4; i++)
        if (i === 0 || i === 3 || (i + j + k) % 2 === 1) d(...P(-90, -169 + 2 * i, 26 - j * 3), brass);
    }
    t(-90, -170, 27 - h, 3, 10, gold);
    spark(g, ...P(-95, -171, 30), k >= 3);
    if (k >= 3)
      q(
        [
          [-95, -165, 33],
          [-95, -(k === 3 ? 161 : 164), 37],
        ],
        C,
      );
    out["out" + k] = g;
  }
  function bank(g, u, v, z, w = 28, h = 54, kind = 0) {
    const { solid: c, side: b, front: f, stroke: q, set: d } = g;
    const golds = kind === 1;
    c(u + 1, v + 1, z, w - 2, 24, 4, G, cold, ink, o);
    c(u, v, z + 3, w, 24, h - 4, golds ? H : L, golds ? T : D, olive, ink);
    f(u + 2, v + 24, z + 6, w - 4, h - 10, smoke, ink);
    q(
      [
        [u + 1, v + 24, z + 5],
        [u + 1, v + 24, z + h - 2],
      ],
      golds ? gold : light,
    );
    q(
      [
        [u + 1, v + 24, z + h - 1],
        [u + w - 1, v + 24, z + h - 1],
      ],
      golds ? W : mint,
    );
    q(
      [
        [u + w, v + 22, z + 6],
        [u + w, v + 22, z + h - 2],
      ],
      J,
    );
    b(u + w, v + 1, z + 6, 20, h - 10, patina, cold);
    for (let i = 0; i < 7; i++)
      q(
        [
          [u + w, v + 4, z + h - 8 - 2 * i],
          [u + w, v + 17, z + h - 8 - 2 * i],
        ],
        D,
      );
    for (let j = 0; j < 6; j++)
      q(
        [
          [u + 3, v + 4 + 3 * j, z + h - 1],
          [u + w - 4, v + 4 + 3 * j, z + h - 1],
        ],
        golds ? I : G,
      );
    for (let zz = 7, i = 0; zz < h - 13; zz += 9, i++) {
      f(u + 3, v + 24, z + zz, w - 6, 7, golds ? I : olive, ink);
      q(
        [
          [u + 4, v + 24, z + zz + 7],
          [u + w - 4, v + 24, z + zz + 7],
        ],
        golds ? E : G,
      );
      f(u + 6, v + 24, z + zz + 3, w - 13, 2, ink);
      q(
        [
          [u + 6, v + 24, z + zz + 2],
          [u + w - 7, v + 24, z + zz + 2],
        ],
        golds ? gold : light,
      );
      d(...P(u + w - 5, v + 24, z + zz + 5), i % 3 ? A : ruby);
      trimBolt(g, u + 4, v + 24, z + zz + 5);
    }
    if (kind === 2) {
      f(u + 3, v + 24, z + 19, w - 6, h - 25, cold, ink);
      for (let i = 6; i < w - 4; i += 5) {
        f(u + i, v + 24, z + 22, 3, h - 32, C, F);
        f(u + i + 1, v + 24, z + 26, 1, h - 39, lamps[1]);
        d(...P(u + i + 1, v + 24, z + 21), B);
      }
    }
  }
  // Upper level: archive, a bench with real scope trace and switches.
  const upper = art();
  {
    const g = upper,
      { solid: c, front: f, roof: t, stroke: q, oval: e } = g;
    t(-58, -223, 96, 189, 34, shade(ink, 0.4));
    bank(g, -51, -222, 96, 26, 53, 1);
    bank(g, -24, -222, 96, 23, 49, 2);
    for (const x of [15, 84]) {
      c(x, -218, 96, 7, 24, 22, H, I, T, ink);
      c(x + 1, -214, 96, 3, 21, 2, ink, ink, ink);
    }
    tray(g, 13, -222, 117, 80, 27);
    // Oscilloscope, an engineering notebook, coffee.
    c(19, -217, 121, 27, 17, 19, L, green, olive, o);
    f(21, -200, 123, 23, 15, patina, D);
    f(22, -200, 124, 15, 13, cold, ink);
    f(23, -200, 125, 13, 11, glass);
    for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) trimBolt(g, 39 + j * 3, -200, 126 + k * 7);
    for (let j = 0; j < 4; j++)
      q(
        [
          [22, -214 + j * 2, 140],
          [38, -214 + j * 2, 140],
        ],
        J,
      );
    // Hardback manuals with cloth spines, an open notebook and an enamel cup.
    for (let i = 0; i < 3; i++) {
      const a = 81 + i * 4,
        h = [12, 15, 11][i],
        cloth = [S, patina, T][i];
      c(a, -219, 121, 3, 8, h, ivory, cloth, i === 2 ? I : olive, ink);
      t(a, -219, h + 121, 3, 8, bisque, cloth);
      f(a, -211, 123, 2, 1, gold);
      f(a, -211, h + 117, 2, 1, ivory);
    }
    t(49, -210, 121, 18, 12, T, ink);
    for (const u of [50, 58]) {
      t(u, -210, 122, 7, 11, u === 50 ? ivory : bisque);
      q(
        [
          [u, -210, 122],
          [u + 6, -210, 122],
        ],
        W,
      );
      for (let j = 0; j < 3; j++)
        q(
          [
            [u + 1, -207 + j * 2, 122],
            [u + 5 - (j % 2), -207 + j * 2, 122],
          ],
          j === 0 ? clay : I,
        );
    }
    q(
      [
        [57, -210, 122],
        [57, -198, 122],
      ],
      T,
    );
    q(
      [
        [62, -198, 122],
        [62, -195, 122],
      ],
      S,
    );
    const [mx, my] = P(60, -216, 121);
    e(mx + 1, my + 1, 6, 2, T);
    g.rect(mx + 3, my - 6, 5, 5, ink);
    g.rect(mx + 4, my - 5, 3, 3, H);
    g.rect(mx - 4, my - 7, 9, 8, ink);
    g.rect(mx - 3, my - 6, 7, 7, patina);
    g.rect(mx - 3, my - 6, 3, 6, light);
    g.rect(mx - 3, my - 5, 1, 4, ivory);
    e(mx, my - 7, 4, 2, ivory);
    e(mx, my - 7, 3, 1, U);

    // The pivot and the shade use the same anchor as the baked pool of light.
    const [x, y] = P(77, -203, 121);
    e(x, y, 8, 3, ink);
    e(x, y - 1, 7, 2, patina);
    e(x - 1, y - 2, 5, 1, light);
    const arm = [
      [x, y - 2],
      [x + 7, y - 24],
      [x - 10, y - 36],
      [x - 16, y - 33],
    ];
    for (const [dx, dy, color] of [
      [-1, -1, ink],
      [1, 0, ink],
      [0, 1, ink],
      [0, 0, brass],
      [-1, 0, gold],
    ]) {
      g.wire(
        arm.map(([u, v]) => [u + dx, v + dy]),
        color,
      );
    }
    for (const [u, v] of arm.slice(0, 3)) {
      e(u, v, 2, 2, ink);
      e(u, v, 1, 1, brass);
      g.set(u - 1, v - 1, ivory);
    }
    shadeLamp(g, x - 16, y - 30);
    // 01. Wide card reader and a narrow output cabinet. The punch card is
    // part of the silhouette, keeping the input station legible at room scale.
    t(114, -222, 96, 94, 31, shade(ink, 0.38));
    c(117, -220, 96, 57, 23, 5, G, cold, ink, o);
    c(116, -221, 100, 59, 24, 40, mint, patina, olive, ink);
    f(117, -197, 105, 57, 32, green, ink);
    f(121, -197, 121, 48, 12, cold, ink);
    f(121, -197, 109, 48, 9, olive, ink);
    for (let i = 0; i < 4; i++) {
      const u = 123 + i * 12;
      f(u, -197, 123, 9, 7, [clay, light, S, T][i], ink);
      f(u + 1, -197, 126, 7, 3, [peach, signal, ruby, bisque][i]);
      f(u + 2, -197, 124, 5, 1, brass);
      f(u, -197, 111, 9, 5, T, ink);
      f(u + 1, -197, 113, 7, 1, gold);
    }
    c(135, -216, 140, 35, 15, 4, bisque, I, brass, ink);
    t(137, -211, 144, 31, 6, smoke, ink);
    f(145, -208, 144, 20, 17, ivory, T);
    f(146, -208, 157, 18, 2, clay);
    f(145, -208, 144, 20, 2, I);
    for (const a of [147, 163]) for (let j = 0; j < 4; j++) g.set(...P(a, -208, 147 + j * 3), T);
    for (const [i, bits] of [3, 6, 1, 4, 7, 2].entries()) {
      for (let j = 0; j < 3; j++) if (bits & (1 << j)) f(150 + 2 * i, -208, 148 + 3 * j, 1, 1, smoke);
    }
    for (let j = 0; j < 4; j++)
      q(
        [
          [120, -216 + j * 3, 140],
          [130, -216 + j * 3, 140],
        ],
        olive,
      );
    bank(g, 178, -221, 96, 27, 54, 0);
    // Bent safety line on the walking deck.
    for (let i = 0; i < 6; i++)
      q(
        [
          [95 + i * 5, -190, 96],
          [95 + i * 5, -185, 96],
        ],
        E,
      );
  }
  out.upRoom = upper;
  const lower = art();
  {
    const g = lower;
    for (const [u, v] of [
      [-20, -220],
      [12, -221],
      [44, -221],
      [76, -221],
      [108, -221],
    ])
      bank(g, u, v, 0, 30, 65, 0);
  }
  out.rearRoom = lower;

  // Reel drive, separate housing, reel and paper layers.
  const u = 82,
    v = -114;
  const deck = art(),
    foot = art(),
    dialGlow = art();
  {
    const g = deck,
      { front: f, side: b, roof: t, solid: c, stroke: q } = g;
    const k = v + 39;
    const bronze = n ? E : "ce9a62";
    foot.roof(u - 1, v, 0, 75, 44, shade(o, 0.8));
    foot.plate(
      [
        [u, k, 0],
        [u + 69, k + 1, 0],
        [u + 94, v + 14, 0],
        [u + 68, v - 12, 0],
        [u - 2, v, 0],
      ],
      shade(o, 0.4),
    );
    for (const x of [u + 5, u + 64]) for (const y of [v + 5, v + 35]) c(x, y, 0, 4, 3, 6, D, ink, cold, o);
    c(u, v, 4, 72, 39, 69, n ? J : mint, green, olive, ink);
    f(u + 2, k, 6, 68, 64, patina, ink);
    q(
      [
        [u + 1, k, 71],
        [u + 1, k, 7],
      ],
      n ? J : mint,
    );
    q(
      [
        [u + 1, k, 73],
        [u + 71, k, 73],
      ],
      H,
    );
    q(
      [
        [u + 72, v + 38, 6],
        [u + 72, v + 38, 71],
      ],
      green,
    );
    b(u + 72, v + 3, 10, 32, 58, D, ink);
    b(u + 72, v + 4, 11, 30, 56, olive);
    for (let i = 0; i < 6; i++) {
      q(
        [
          [u + 72, v + 7, 60 - i * 3],
          [u + 72, v + 30, 60 - i * 3],
        ],
        ink,
      );
      q(
        [
          [u + 72, v + 7, 59 - i * 3],
          [u + 72, v + 30, 59 - i * 3],
        ],
        G,
      );
    }
    b(u + 72, v + 5, 16, 27, 19, G, cold);
    for (let i = 0; i < 4; i++) b(u + 72, v + 10 + i * 5, 20, 2, 10, D);
    for (let k = 0; k < 3; k++) {
      const x = u + 5 + k * 21;
      drawMeters(g, x, v + 39, 58, 14);
      q(
        [
          [x + 2, v + 39, 56],
          [x + 12, v + 39, 56],
        ],
        D,
      );
    }
    // Deep glass well for the rotating reels.
    f(u + 5, k, 24, 61, 29, ink, olive);
    f(u + 6, k, 26, 59, 26, D, o);
    q(
      [
        [u + 6, k, 26],
        [u + 64, k, 26],
      ],
      light,
    );
    for (let j = 0; j < 2; j++) {
      const x = u + 22 + j * 27;
      for (let x0 = -11; x0 <= 11; x0++) {
        const h = Math.round(Math.sqrt(121 - x0 * x0));
        q(
          [
            [x + x0, k, 39 - h],
            [x + x0, k, 39 + h],
          ],
          x0 < 0 ? T : o,
        );
        if (h > 2)
          q(
            [
              [x + x0, k, 41 - h],
              [x + x0, k, 38 + h],
            ],
            bronze,
          );
      }
      q(
        [
          [x - 10, k, 33],
          [x - 4, k, 28],
          [x + 4, k, 28],
          [x + 10, k, 33],
        ],
        G,
      );
    }
    // Top intake grille and ventilated rear.
    for (let j = 0; j < 2; j++) {
      t(u + 7 + 31 * j, v + 8, 73, 24, 21, J, olive);
      for (let k = 0; k < 7; k++) {
        q(
          [
            [u + 10 + 31 * j, v + 10 + k * 2.5, 73],
            [u + 27 + 31 * j, v + 10 + k * 2.5, 73],
          ],
          D,
        );
        q(
          [
            [u + 10 + 31 * j, v + 11 + k * 2.5, 73],
            [u + 27 + 31 * j, v + 11 + k * 2.5, 73],
          ],
          green,
        );
      }
    }
    for (let j = 0; j < 3; j++) {
      const x = u + 6 + j * 21;
      f(x, k, 9, 19, 12, olive, ink);
      for (let i = 0; i < 3; i++) {
        f(x + 3 + i * 5, k, 12, 3, 6, i === 0 ? T : G, cold);
        f(x + 3 + i * 5, k, 15, 2, 2, i === 0 ? B : light);
      }
    }
    q(
      [
        [u + 8, k, 7],
        [u + 27, k, 7],
      ],
      J,
    );
    q(
      [
        [u + 4, k, 69],
        [u + 53, k, 69],
      ],
      n ? L : mint,
    );
    for (let i = 0; i < 9; i++) {
      trimBolt(g, u + 2 + i * 8, v + 37, 73);
    }
    c(u + 16, v + 15, 73, 26, 15, 3, n ? I : "c4763a", T, olive, D);
    t(u + 16, v + 15, 76, 26, 14, n ? I : "d08448");
    t(u + 18, v + 17, 76, 20, 9, n ? H : W);
    q(
      [
        [u + 25, v + 18, 76],
        [u + 28, v + 26, 76],
      ],
      brass,
    );
    for (let j = 0; j < 3; j++)
      q(
        [
          [u + 20, v + 19 + 2 * j, 76],
          [u + 24, v + 19 + 2 * j, 76],
        ],
        I,
      );
    const hp = P(u + 44, k, 16);
    lightPool(dialGlow, hp[0] + 1, hp[1] - 41, 51, 29, n ? "ffb13c" : "ffd479", n ? 0.25 : 0.085);
  }
  out.deckFoot = foot;
  out.spool = deck;
  out.meterGlow = dialGlow;
  // The two recessed spindles and the indicator strip are one sprite.
  // engraving.mjs finishes the turning faces on the finer instrument grid.
  for (let frame = 0; frame < 12; frame++) {
    const g = art();
    for (let j = 0; j < 2; j++) {
      const x = u + 22 + j * 27;
      for (let dx = -10; dx <= 10; dx++) {
        const h = Math.round(Math.sqrt(100 - dx * dx));
        g.line(...P(x + dx, v + 39, 39 - h), ...P(x + dx, v + 39, 39 + h), dx < 0 ? gold : brass);
      }
    }
    for (let i = 0; i < 3; i++) spark(g, ...P(u + 18 + i * 21, v + 39, 18), (i * 3 + frame) % 8 < 4, i !== 1);
    out["turn" + frame] = g;
  }
  // The two planes of each folded leaf catch different amounts of skylight.
  // Curved spines keep the canopy readable even at the original sprite size.
  const greens = pal(
    n
      ? "08172b 0c2837 0d414a 175659 23776b 49a185 85b886 c6d78d"
      : "132c39 16413f 1c5b48 367948 699238 9fb743 cbcd56 fbe186",
  );
  function leafCluster(g, x, y, len, dir, tone, pan) {
    for (let i = 0; i <= len; i++) {
      const t = i / len,
        x0 = x + dir * i;
      const spine = Math.round(y + pan * t - len * 0.97 * t * (1 - t));
      const thickness = Math.ceil(len * 0.19 * Math.sin(Math.PI * t ** 0.83));
      const tip = t > 0.76 || (t < 0.15 && tone > 0);
      const k = clamp(tone - (tip ? 1 : 0), 0, 4);
      g.rect(x0, spine, 1, thickness + 1, greens[k]);
      g.rect(x0, spine - thickness, 1, thickness, greens[k + 1]);
      if (i && t < 0.91) g.set(x0, spine, greens[k + (t < 0.56 ? 2 : 1)]);
      if (t > 0.22 && t < 0.62) g.set(x0, spine - thickness, greens[k + 2]);
      if (len >= 13 && i % 5 === 2 && thickness > 2) {
        g.set(x0, spine + 1, greens[k + 1]);
        g.set(x0 + dir, spine + 2, greens[k + 1]);
      }
    }
  }
  const terracotta = pal(
    n
      ? "171a2e 36253a 59333c 7c4540 9b6250 b67d55 cf9366 edbc84"
      : "382638 6f3731 9c4228 c6582b e07735 f19d4c ffc972 fde6a0",
  );
  function plant(g, x, y, tall, tone = 1) {
    const rad = Math.round(tall * 0.34),
      cy = y - rad;
    const clay = terracotta;
    const roll = (w, h, at, mid) => {
      for (let i = -w; i <= w; i++) {
        const t = i / w,
          z = Math.sqrt(1 - t * t);
        const hi = Math.round(at + z * 0.35 * w);
        const b = mid ? Math.round(y + z * rad * 0.2) : hi + h;
        const k = t < -0.87 ? 3 : t < -0.62 ? 5 : t < -0.25 ? 4 : t < 0.13 ? 3 : t < 0.71 ? 2 : 1;
        const grow = mid ? Math.floor(z * 2) : 0;
        g.rect(x + i, hi, 1, b - hi + grow + 1, clay[0]);
        g.rect(x + i, hi, 1, b - hi + grow, clay[k]);
        g.set(x + i, hi, clay[mid ? k - 1 : k + 2]);
        if (mid && i > -w + 1 && i < w - 1) g.set(x + i, hi + 3, clay[k + 1]);
      }
    };
    // Saucer and tapered body are drawn behind the lip.
    g.oval(x, y, rad - 2, rad * 0.39, clay[0]);
    g.oval(x, y - 1, rad - 2, rad * 0.35, clay[4]);
    g.oval(x, y - 2, rad - 3, rad * 0.35, clay[1]);
    roll(rad - 4, rad, cy + 1, true);
    g.oval(x, cy, rad, rad * 0.38, clay[5]);
    roll(rad, Math.round(rad * 0.21), cy, false);
    g.oval(x, cy - 1, rad - 2, rad * 0.27, clay[1]);
    g.oval(x - 1, cy, rad - 3, rad * 0.23, ink);
    g.rect(x - rad + 2, cy + 1, 3, 1, clay[7]);
    g.rect(x - Math.floor(rad / 2), cy + Math.floor(rad * 0.3), 3, 1, clay[7]);
    const size = rad / 17;
    // Young upright shoots behind the full, arching leaves.
    const fan = [
      [-4, -24, -12, -5, 3],
      [4, -28, 10, -7, 3],
      [-8, -18, -16, -2, 2],
      [10, -21, 14, -2, 2],
      [0, -22, -15, 4, 3],
      [-12, -12, -16, 9, 1],
      [9, -13, 15, 8, 1],
      [4, -19, 17, 7, 2],
      [-3, -14, -16, 9, 2],
      [3, -11, 13, 8, 1],
      [0, -9, -8, 10, 2],
      [-8, -7, -13, 12, 1],
      [8, -5, 11, 14, 0],
      [-2, -7, 7, 10, 1],
    ];
    for (const [a, b, dx, dy, depth] of fan) {
      const x0 = x + Math.round(a * size),
        y0 = cy + Math.round(b * size);
      g.line(x, cy, x0, y0, greens[1]);
      g.line(x - 1, cy - 1, x0 - 1, y0, greens[depth + 1]);
      leafCluster(
        g,
        x0,
        y0,
        Math.round(Math.abs(dx) * size),
        Math.sign(dx),
        depth + tone - 1,
        Math.round(dy * size),
      );
    }
  }
  function vine(g, x, y, h, extend = 1) {
    for (let j = -1; j < 2; j++) {
      let dx = x + j * 10,
        dy = y + r(0, 3),
        mx = h - r(0, Math.floor(h / 2));
      for (let k = 0; k < mx; k += 5) {
        const nx = dx + r(-3, 3),
          ny = dy + 6;
        g.line(dx, dy, nx, ny, leaf);
        const dir = k % 2 ? 1 : -1;
        leafCluster(g, dx, dy, r(6, 13), dir, Math.floor(1 + extend + r(2)), r(-4, 8));
        if (!r(3)) leafCluster(g, dx, dy + 1, r(5, 8), -dir, 1, r(-3, 5));
        dx = nx;
        dy = ny;
      }
    }
  }
  const window = art();
  plant(window, 107, 173, 28);
  // Books lying on the broad sill and a chipped cup.
  for (let i = 0; i < 3; i++) {
    const x = 53 + i,
      y = 202 - i * 4;
    window.rect(x, y, 19, 4, [I, leaf, S][i]);
    window.rect(x + 4, y, 14, 2, [W, H, L][i]);
  }
  window.rect(71, 185, 8, 9, bisque);
  window.rect(72, 185, 6, 2, I);
  window.wire(
    [
      [78, 187],
      [81, 187],
      [81, 191],
      [78, 191],
    ],
    ivory,
  );
  for (const x of [30, 171, 298]) {
    vine(window, x, -19, x === 171 ? 61 : 75);
  }
  const canopy = art();
  plant(upper, 393, 82, 31, 2);
  // A terracotta box clipped to the outside of the rail. Its two shoots end
  // above the scope below. The whole silhouette shares the rail's depth mask.
  const [bx, by] = P(153, -148, 115);
  const potPoint = (x, y) => [bx + x, by + y + x / 2];
  const boxFace = (points, c, edge) =>
    canopy.poly(
      points.map(([x, y]) => potPoint(x, y)),
      c,
      edge,
    );
  boxFace(
    [
      [-14, 0],
      [14, 0],
      [12, 11],
      [-12, 11],
    ],
    terracotta[2],
    terracotta[0],
  );
  boxFace(
    [
      [-13, 1],
      [3, 1],
      [0, 10],
      [-11, 10],
    ],
    terracotta[4],
  );
  boxFace(
    [
      [-14, 0],
      [14, 0],
      [14, 3],
      [-14, 3],
    ],
    terracotta[3],
    terracotta[1],
  );
  canopy.line(...potPoint(-14, 0), ...potPoint(12, 0), terracotta[6]);
  for (const x of [-9, 10]) {
    canopy.line(...potPoint(x, 1), ...potPoint(x, 11), ink);
    canopy.line(...potPoint(x + 1, 2), ...potPoint(x + 1, 10), T);
    canopy.set(...potPoint(x, 2), W);
  }
  canopy.line(...potPoint(-8, 9), ...potPoint(0, 9), terracotta[5]);
  canopy.line(...potPoint(1, 10), ...potPoint(8, 10), terracotta[1]);
  for (const [x, side, t, dy] of [
    [-6, -1, 1, -2],
    [5, 1, 2, -4],
    [-3, 1, 3, -7],
    [2, -1, 2, -8],
    [-5, -1, 3, 3],
    [4, 1, 1, 3],
    [-4, 1, 3, 3],
    [2, -1, 4, 1],
  ]) {
    leafCluster(canopy, ...potPoint(x, 0), 11, side, t, dy);
  }
  for (const [dx0, steps] of [
    [
      -7,
      [
        [-5, 4, -1],
        [-1, 6, 1],
        [-4, 6, -1],
        [1, 6, 1],
      ],
    ],
    [
      6,
      [
        [5, 3, 1],
        [1, 6, -1],
        [-1, 6, 1],
      ],
    ],
  ]) {
    let [u, v] = potPoint(dx0, -1);
    for (const [dx, dy, side] of steps) {
      canopy.line(u, v, u + dx, v + dy, greens[0]);
      canopy.line(u - 1, v, u + dx - 1, v + dy, greens[3]);
      u += dx;
      v += dy;
      const t = v > 212 ? 1 : v > 202 ? 2 : 3;
      const leaf = (points, color) =>
        canopy.poly(
          points.map(([a, b]) => [u + side * a, v + b]),
          color,
        );
      leaf(
        [
          [0, 1],
          [3, -1],
          [6, 0],
          [7, 7],
          [2, 5],
          [1, 4],
        ],
        greens[0],
      );
      leaf(
        [
          [0, 1],
          [3, -1],
          [6, 0],
          [7, 6],
          [1, 4],
        ],
        greens[t],
      );
      leaf(
        [
          [1, 1],
          [3, 0],
          [6, 0],
          [6, 4],
        ],
        greens[t + 1],
      );
      canopy.line(u + side, v + 1, u + 5 * side, v + 3, greens[t + 2]);
    }
  }
  hangJacket(canopy, n);
  out.bay = window;
  out.hanging = canopy;
  const near = art();
  const shadow = art();
  shadow.oval(36, 336, 27, 7, shade(o, 0.2));
  shadow.oval(29, 334, 21, 7, shade(o, 0.33));
  shadow.oval(25, 334, 16, 6, shade(o, 0.56));
  out.floor.over(shadow);
  const pot = art();
  plant(pot, 24, 332, 49, 1);
  out.pot = pot;
  vine(near, 777, -5, 78, 0);
  vine(near, -21, -10, 98, 0);
  out.plants = near;
}
