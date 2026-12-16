import { art, seedRand, pal, mix, clamp } from "./raster.mjs";
const seaRail = (x) => Math.round(151 - x * 0.173);
function cloud(g, x, y, size, r, cols) {
  const { oval, rect } = g;
  for (let i = 0; i < 9; i++) {
    const w = r((size / 6) | 0, (size / 3) | 0),
      cx = r(x - size, x + size);
    for (let j = 0; j < 3; j++) oval(cx + j * 1.5, y - w * 0.25 + j * 2, w, w * (0.58 - j * 0.055), cols[j]);
  }
  rect(x - size * 1.4, y, 2.7 * size, size * 0.16, cols[2]);
  for (let i = 0; i < 15; i++)
    rect(r((x - size * 1.6) | 0, (x + size) | 0), y + r(2, 10), r(5, 25), r(1, 2), cols[r(3)]);
}
export function landscape(n) {
  const b = art(),
    { rect, set, oval, poly, line } = b,
    r = seedRand(4101);
  const sky = n ? pal("0b142e 14213e 173556 1e4d69 285e78") : pal("4688a5 72b7c6 b1d7c8 f8dda7 ffd18a");
  for (let j = -336; j <= 94; j++) {
    const u = clamp((j + 80) / 162) * 3.999;
    const k = Math.floor(u),
      frac = Math.floor((u - k) * 6) / 6;
    rect(-96, j, 464, 1, mix(sky[k], sky[k + 1], frac));
  }
  const sun = n ? [93, 29] : [54, 43];
  for (let j = -125; j < 86; j++)
    for (let i = -39; i < 300; i++) {
      const dist = Math.hypot(i - sun[0], (j - sun[1]) * 1.09);
      const f = Math.round(16 * Math.pow(Math.max(0, 1 - dist / (n ? 73 : 150)), 2)) / 16;
      if (f > 0) set(i, j, mix(b.get(i, j), n ? "70cec9" : "fff0ae", f * (n ? 0.44 : 0.99)));
    }
  if (n) {
    for (let i = 0; i < 168; i++) {
      const x = r(-39, 675),
        y = r(-132, 62);
      set(x, y, r(4) ? "5689a2" : "b4cfd6");
    }
    oval(...sun, 13, 13, "b6e1d9");
    oval(...sun, 12, 12, "fffbcd");
    oval(sun[0] - 2, sun[1] - 5, 5, 3, "e8efcb");
  } else {
    oval(...sun, 12, 12, "fff8be");
    oval(...sun, 10, 10, "fffee7");
  }
  const cc = n ? pal("385781 264464 1e3958") : pal("fff9cd ffe3a8 ffc183");
  for (const q of [
    [5, 41, 33],
    [178, 46, 61],
    [244, 24, 65],
    [306, 47, 53],
    [412, 69, 45],
    [573, 53, 45],
    [52, -7, 27],
    [-28, 70, 32],
    [130, 68, 21],
    [251, 66, 35],
  ])
    cloud(b, ...q, r, cc);
  if (!n) {
    for (let i = 0; i < 18; i++) rect(r(66, 167), r(49, 74), r(3, 14), 1, "fff5c4");
  }
  const sea = n ? pal("174e68 0e3a5c 092a48 0b253e") : pal("4e9caf 488ea4 387e8d 215b70");
  for (let y = 85; y < 326; y++) {
    const a = clamp((y - 85) / 132) * 2.999,
      k = Math.floor(a);
    rect(-96, y, 464, 1, mix(sea[k], sea[k + 1], Math.floor((a % 1) * 8) / 8));
  }
  rect(-96, 84, 464, 2, n ? "6eaeb9" : "fff0ba");
  for (let j = 0; j < 1800; j++) {
    const x = r(-96, 368),
      y = r(86, 222),
      w = r(1, 8) + r(3);
    const k = clamp((y - 81) / 88);
    const c = b.get(x, y) || sea[1];
    rect(
      x,
      y,
      w,
      r(1, 3) === 3 && k > 0.5 ? 2 : 1,
      mix(c, r(4) ? (n ? "49c0bc" : "a5e5ce") : sea[3], r(8, 44) * 0.01),
    );
  }
  for (let j = 85; j < 210; j++) {
    const width = 6 + (j - 83) * 0.38,
      center = sun[0] - (j - 84) * 0.18;
    for (let k = 0; k < 6; k++) {
      const dx = Math.round((r() + r() - 1) * width);
      const c =
        Math.abs(dx) < width * 0.4
          ? n
            ? r(3)
              ? "8ad9d1"
              : "e1ecc2"
            : r(3)
              ? "ffe99d"
              : "fffcce"
          : n
            ? r(3)
              ? "3e9baf"
              : "63b6b2"
            : r(3)
              ? "ffc67a"
              : "fff3b2";
      if (!r(4)) continue;
      rect(center + dx, j, r(2, 8), 1, c);
    }
  }
  const mountains = n ? pal("26516b 213f5e 152e4a 1d4360") : pal("c8b99a 9dbbb2 7faba8 4f858a");
  for (let i = 0; i < 4; i++) {
    const q = 100 + i * 24;
    let x = q,
      y = 81 + 4 * i;
    while (x < 635) {
      const w = r(15, 61),
        h = r(13, 33);
      poly(
        [
          [x, y + 1],
          [x + w * 0.4, y - h * 0.38],
          [x + w * 0.55, y - h * 0.37],
          [x + w, y - h * 0.69],
          [x + w * 1.56, y - h * 0.2],
          [x + w * 1.8, y + 2],
        ],
        mountains[i],
      );
      x += w;
    }
  }
  // A single triangular sail breaks the open band between two mullions.
  const sx = n ? 53 : 93;
  line(sx, 90, sx, 101, n ? "3c6484" : "55667a");
  poly(
    [
      [sx - 1, 91],
      [sx - 1, 99],
      [sx - 6, 99],
    ],
    n ? "5989a1" : "fff1bf",
  );
  poly(
    [
      [sx + 1, 94],
      [sx + 1, 99],
      [sx + 4, 99],
    ],
    n ? "38678a" : "f2be8c",
  );
  rect(sx - 6, 100, 11, 1, n ? "23344b" : "8e5748");
  rect(sx - 4, 101, 7, 1, n ? "203e59" : "715460");
  rect(sx - 5, 102, 13, 1, n ? "628999" : "fff1ab");
  set(sx - 4, 99, n ? "ffcf79" : "ffffff");
  for (let j = 0; j < 5; j++) rect(sx - 3 + (j % 3), 104 + j * 2, 6 - j, 1, n ? "537e94" : "7bbcb9");
  for (let k = 0; k < 2; k++) {
    const x = 122 + k * 22,
      y = 101 + k * 4;
    rect(x, y, 6, 1, n ? "6a9ba7" : "fff5d0");
    set(x + 4, y - 1, n ? "ffc175" : "f7d5ad");
    rect(x + 1, y + 2, 5, 1, n ? "2a8ea2" : "78c9bb");
  }
  // A receding inlet and a small cluster of houses at the opposite shore.
  const hill = n ? pal("0e2437 183852 21506a 2d6980") : pal("25545a 346966 56846a 82965c");
  poly(
    [
      [106, 125],
      [140, 106],
      [165, 100],
      [180, 97],
      [193, 94],
      [241, 73],
      [332, 24],
      [437, 30],
      [432, 143],
      [240, 167],
    ],
    hill[0],
  );
  for (let k = 0; k < 340; k++) {
    const x = r(131, 354),
      y = Math.floor(150 - 0.31 * x + r(0, 27)),
      j = r(4);
    oval(x, y, r(4, 9), r(2, 7), hill[j]);
    if (r(3)) oval(x - 1, y - 3, r(2, 6), 2, hill[Math.min(3, j + 1)]);
  }
  // Chimneys, balconies and rows of deep shutters recede into the headland.
  const houseColors = n ? pal("244260 345077 1f364e") : pal("ffe8af ffd199 e5af8c");
  const [roof, eave, glaze, side, shade, sill] = pal(
    n ? "56384d 1b2b43 8a5860 142a48 10243b 536074" : "be5338 934237 f9b16e b78269 4c5460 fbf2ca",
  );
  function house(x, y, w, h, j) {
    const tile = mix(roof, glaze, j === 2 ? 0.32 : 0.07);
    rect(x, y, w, h, houseColors[j]);
    rect(x + w - 5, y, 5, h, side);
    rect(x, y + h - 1, w, 2, hill[1]);
    rect(x + w - 4, y + 3, 2, h - 4, n ? shade : "945c56");
    const p = j === 1 ? 2 : w - 8;
    rect(x + p, y - 8, 2, 6, houseColors[j]);
    rect(x + p + 1, y - 8, 1, 6, side);
    rect(x + p - 1, y - 8, 4, 1, eave);
    poly(
      [
        [x - 2, y],
        [x + 3, y - 5],
        [x + w - 5, y - 6],
        [x + w + 1, y + 1],
      ],
      tile,
    );
    poly(
      [
        [x + w - 5, y - 5],
        [x + w - 7, y],
        [x + w, y],
      ],
      eave,
    );
    line(x + 2, y - 5, x + w - 5, y - 6, glaze);
    line(x - 2, y, x + 2, y - 5, glaze);
    rect(x - 1, y, w + 2, 1, eave);
    rect(x, y + 1, w - 5, 1, mix(side, houseColors[j], 0.36));
    for (let i = 2; i < w - 5; i += 5) {
      const bright = n && r(4) !== 0;
      rect(x + i, y + 3, 2, 4, shade);
      rect(x + i, y + 3, 1, 3, bright ? "ffcc79" : n ? sill : "6c8186");
      if (bright) set(x + i + 1, y + 4, "ffe89e");
      rect(x + i - 1, y + 7, 4, 1, sill);
      set(x + i, y - 2, i % 2 === 1 ? eave : glaze);
    }
    if (h > 10) {
      rect(x + 1, y + 8, w - 6, 2, side);
      for (let i = 2; i < w - 6; i += 3) rect(x + i, y + 7, 1, 3, shade);
    }
    if (j === 0) {
      oval(x - 2, y + 1, 2, 9, hill[0]);
      oval(x - 3, y - 1, 1, 7, hill[2]);
    }
  }
  for (const cottage of [
    [283, 36, 20, 13, 1],
    [268, 46, 15, 11, 0],
    [297, 45, 17, 10, 2],
    [241, 52, 18, 10, 1],
    [223, 61, 16, 10, 0],
    [202, 67, 19, 12, 1],
    [184, 72, 12, 10, 2],
    [256, 63, 19, 10, 0],
    [229, 77, 15, 10, 1],
    [199, 81, 17, 13, 2],
    [181, 86, 13, 11, 0],
    [149, 89, 14, 10, 1],
  ])
    house(...cottage);
  // A lonely beacon on the far breakwater, behind the train.
  const stone = n ? "315574" : "debb8c",
    white = n ? "57849b" : "fff0bc";
  poly(
    [
      [117, 99],
      [125, 94],
      [135, 94],
      [139, 90],
      [147, 92],
      [156, 91],
      [168, 98],
      [167, 100],
    ],
    hill[1],
  );
  line(120, 98, 140, 94, hill[2]);
  rect(127, 100, 28, 1, n ? "377e8b" : "fbe9ad");
  poly(
    [
      [136, 93],
      [139, 72],
      [144, 72],
      [146, 93],
    ],
    stone,
  );
  poly(
    [
      [136, 93],
      [139, 73],
      [141, 73],
      [140, 93],
    ],
    white,
  );
  rect(139, 74, 6, 3, roof);
  rect(138, 84, 7, 3, roof);
  rect(140, 79, 1, 2, shade);
  rect(139, 90, 2, 3, side);
  rect(136, 70, 11, 2, eave);
  rect(138, 65, 7, 5, side);
  rect(139, 65, 4, 5, n ? "ffda8b" : "fff6c8");
  rect(139, 65, 1, 4, white);
  poly(
    [
      [137, 65],
      [141, 61],
      [142, 61],
      [146, 65],
    ],
    roof,
  );
  rect(141, 59, 1, 3, eave);
  rect(138, 60, 3, 1, glaze);
  if (n) {
    for (let y = 58; y <= 76; y++)
      for (let x = 132; x <= 150; x++) {
        const f = clamp(1 - Math.hypot(x - 141, y - 67) / 9);
        if (f > 0) set(x, y, mix(b.get(x, y), "ffb24c", f * f * 0.6));
      }
  }
  // Optical depth softens the far shore. The front rail remains in focus.
  for (let x = 118; x < 331; x++)
    for (let y = 30; y < 116; y++) {
      const haze = clamp((121 - y) / 55) * clamp((x - 113) / 30);
      if (haze > 0) set(x, y, mix(b.get(x, y), n ? "477c98" : "ffce94", Math.round(haze * 9) / 42));
    }
  for (let i = 0; i < 320; i++) {
    const x = r(132, 296),
      y = r(105, 172);
    if (y < 171 - x * 0.32) continue;
    oval(x, y, r(3, 8), r(2, 4), hill[r(3)]);
  }
  // Towers of a single coastal viaduct.
  const [beam, dark, lit, metal] = n
    ? pal("1d3e59 112039 33617b 39748c")
    : pal("99775e 544e51 d6af83 7e8880");
  for (let x = -89; x < 317; x += 47) {
    const y = seaRail(x);
    rect(x, y + 3, 9, 130, dark);
    rect(x, y + 3, 6, 125, beam);
    rect(x, y + 3, 2, 122, lit);
    rect(x - 4, y + 5, 17, 7, dark);
    rect(x - 4, y + 4, 14, 6, lit);
    rect(x - 3, y + 6, 13, 4, beam);
    rect(x - 1, y + 18, 10, 1, dark);
  }
  for (let x = -96; x < 341; x++) {
    const y = seaRail(x);
    rect(x, y, 1, 7, dark);
    rect(x, y + 1, 1, 4, beam);
    rect(x, y + 1, 1, 1, lit);
    if (x % 9 === 0) rect(x, y - 1, 1, 5, metal);
  }
  for (let x = 342; x < 880; x++) b.rect(x, -336, 1, 662, 0);
  return b;
}
export function trainImage(n) {
  const b = art(196, 30, 0, 0),
    { rect, line } = b;
  const [edge, base, top, red, trim, window, glass, wh, dim] = n
    ? pal("151e36 455570 587b91 a03e41 ca5841 ffd27d ffa34c fdf1a6 95765b")
    : pal("3f4954 ffeac3 fff3d6 d65333 ff773d 306072 6495a0 fffbd9 a39378");
  for (let i = 0; i < 3; i++) {
    const x = i * 64 + 2;
    rect(x + 2, 22, 55, 5, edge);
    rect(x + 7, 26, 8, 3, edge);
    rect(x + 47, 26, 7, 3, edge);
    rect(x, 10, 61, 15, edge);
    rect(x + 1, 10, 59, 14, base);
    rect(x + 1, 8, 59, 3, top);
    rect(x + 4, 7, 53, 1, dim);
    rect(x + 17, 4, 16, 3, dim);
    rect(x + 18, 4, 15, 1, top);
    rect(x + 1, 19, 60, 3, red);
    rect(x + 1, 19, 60, 1, trim);
    if (i < 2) rect(x + 61, 13, 3, 10, edge);
    for (let j = 0; j < 7; j++) {
      rect(x + 3 + j * 8, 12, 6, 6, edge);
      rect(x + 3 + j * 8, 12, 5, 5, window);
      rect(x + 3 + j * 8, 12, 5, 1, glass);
      if (j % 3 === 0) rect(x + 4 + j * 8, 15, 2, 2, n ? dim : glass);
    }
    for (const j of [8, 48]) {
      rect(x + j, 11, 1, 13, dim);
      rect(x + j + 7, 11, 1, 13, dim);
    }
    if (i === 0) {
      rect(x + 2, 11, 5, 7, edge);
      rect(x, 19, 3, 2, wh);
    } else if (i === 2) {
      rect(x + 56, 11, 5, 7, edge);
      rect(x + 59, 19, 3, 2, wh);
      rect(x + 60, 20, 2, 1, wh);
    }
    if (i === 1) {
      line(x + 39, 7, x + 43, 1, edge);
      line(x + 43, 1, x + 51, 7, edge);
      rect(x + 39, 1, 10, 1, edge);
    }
  }
  return b;
}
export function wires(n) {
  const g = art(),
    { set, rect, oval } = g,
    r = seedRand(916);
  const c = n ? "15283d" : "544e46";
  for (let i = -37; i <= 345; i += 78) {
    const y = seaRail(i);
    rect(i, y - 35, 2, 37, c);
    rect(i - 3, y - 33, 11, 1, c);
    rect(i + 1, y - 32, 1, 32, n ? "1b4861" : "a88967");
    rect(i - 5, y - 32, 3, 2, n ? "2b6877" : "f5c172");
    for (let k = 0; k < 78; k++) {
      const x = i + k,
        dy = Math.round(Math.sin((Math.PI * k) / 78) * 3);
      set(x, seaRail(x) - 34 + dy, c);
      set(x, seaRail(x) - 30, c);
    }
  }
  const land = n ? pal("0b182b 132a3e 143648 18515e 1e676b") : pal("1d3d45 2a594f 427558 79944e b8b451");
  for (let i = 0; i < 180; i++) {
    const x = r(-38, 240),
      y = seaRail(x) + r(16, 77);
    const R = r(4, 14);
    oval(x, y, R, R * 0.75, land[0]);
    oval(x, y - 3, R, R * 0.55, land[1]);
    for (let j = 0; j < 7; j++) {
      const q = r(-R, R),
        t = r(-6, 0);
      oval(x + q, y + t - 3, r(2, 5), r(2, 3), land[r(2, 3)]);
      rect(x + q - 1, y + t - 6, r(1, 4), 1, land[4]);
    }
  }
  for (let j = 0; j < 60; j++) {
    const x = r(6, 81);
    oval(x, seaRail(x) + r(21, 36), 2, 2, n ? "955648" : "ce5431");
    rect(x, seaRail(x) + r(18, 30), 2, 1, n ? "935047" : "ffb244");
  }
  return g;
}
