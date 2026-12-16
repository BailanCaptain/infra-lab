import { art, seedRand, pal, shade, mix, clamp } from "./raster.mjs";
export const style = (n) => {
  const [
    voidc,
    ink,
    cold,
    D,
    G,
    J,
    L,
    H,
    W,
    A,
    B,
    C,
    S,
    F,
    U,
    E,
    I,
    T,
    X,
    Y,
    Z,
    stem,
    leaf,
    blade,
    fresh,
    dust,
  ] = n
    ? pal(
        "080f21 0d1728 111e34 182942 1c3850 24516b 307084 58a4a6 c0e0cb ffcb69 ff9544 c45730 852f30 43243a 22273d 7d5c51 455269 303955 2d6386 3d93a1 81dcca 122533 103a40 196161 2c8d78 6696a2",
      )
    : pal(
        "171525 242234 343044 334047 435957 5b7770 84a18b bfbb89 ffe9a9 ffc459 ff9438 d45027 a5392b 682d2d 3e2b33 bc7e4e 9e6845 654740 51828a 87bcb5 fcf6c1 182e35 24534b 4e7950 8eaa49 b6a67b",
      );
  return {
    voidc,
    ink,
    cold,
    D,
    G,
    J,
    L,
    H,
    W,
    A,
    B,
    C,
    S,
    F,
    U,
    E,
    I,
    T,
    X,
    Y,
    Z,
    stem,
    leaf,
    blade,
    fresh,
    dust,
    n,
  };
};
const leftFoot = (x) => 270 - 0.5 * x,
  rightFoot = (x) => 0.5 * x - 70;
export function shell(n) {
  const g = art(),
    s = style(n),
    { rect: R, set: d, line: l } = g,
    r = seedRand(152);
  const { ink, cold, D, G, J, H, W, A, B, S, F, U, E, I, T, X, Y, Z } = s;
  // The room, seen from the same angle as the floor geometry.
  for (let x = -96; x < 880; x++) {
    let y = Math.round(leftFoot(x));
    if (x < 341) {
      R(x, y - 38, 1, 40, cold);
      R(x, y - 36, 1, 32, D);
      R(x, y - 38, 1, 1, G);
      R(x, y - 34, 1, 28, x < 218 ? G : D);
      if ((x + 146) % 37 < 2) R(x, y - 35, 2, 30, cold);
      R(x, y - 5, 1, 5, U);
      R(x, y - 6, 1, 1, I);
      R(x, y - 47, 1, 10, T);
      R(x, y - 47, 1, 5, n ? X : W);
      R(x, y - 43, 1, 1, n ? H : Z);
      R(x, y - 41, 1, 1, E);
      if ((x + 170) % 17 < 2) d(x, y - 40, n ? G : W);
      // Warm metal baffles and structural window glazing.
      for (let row = 0; row < 6; row++) {
        const yy = y - 50 - row * 62;
        R(x, yy, 1, 3, ink);
        R(x, yy - 1, 1, 1, n ? J : I);
        R(x, yy - 2, 1, 1, n ? X : W);
        if ((x + 40) % 95 < 3) R(x, yy - 4, 1, 7, cold);
      }
    } else {
      y = Math.round(rightFoot(x));
      R(x, -336, 1, y + 337, n ? D : "d69c63");
      const k = (x - 342) % 75;
      R(x, -336, 1, y + 337, n ? G : "e9bd7e");
      if (k < 8) R(x, -336, 1, y + 337, n ? cold : I);
      if (k === 8) R(x, -336, 1, y + 337, n ? X : W);
      if (k > 10 && k < 72) {
        R(x, y - 244, 1, 114, n ? "0f2d49" : "c0ceaf");
        R(x, y - 195, 1, 62, n ? X : "f7d88b");
        R(x, y - 175 + r(-2, 2) + Math.round(Math.cos(x * 0.1) * 6), 1, 44, n ? D : H);
        if (k === 40 || k === 41) R(x, y - 244, 1, 114, T);
        R(x, y - 170, 1, 3, T);
        R(x, y - 211, 1, 3, T);
      }
      R(x, y - 133, 1, 6, I);
      R(x, y - 134, 1, 1, W);
      R(x, y - 94, 1, 96, n ? cold : U);
      R(x, y - 80, 1, 76, n ? D : "424349");
      R(x, y - 78, 1, 3, ink);
      R(x, y - 74, 1, 2, T);
      if (k < 4) R(x, y - 77, 1, 74, cold);
      R(x, y - 6, 1, 8, ink);
    }
  }
  for (let x = -66; x < 340; x += 47) {
    const y = Math.round(leftFoot(x)) - 46;
    R(x, -336, 4, y + 336, ink);
    R(x, -336, 1, y + 336, n ? X : W);
    R(x + 2, -336, 1, y + 336, n ? D : I);
    for (let row = 0; row < 6; row++) {
      const h = y - 3 - row * 62;
      R(x - 2, h - 4, 8, 6, T);
      R(x - 2, h - 4, 8, 2, n ? X : E);
      d(x, h - 2, n ? Y : W);
      d(x + 4, h, T);
    }
  }
  for (const x of [23, 165, 305, 339]) {
    const y = Math.round(leftFoot(x));
    R(x - 7, -336, 15, y + 337, ink);
    R(x - 6, -336, 11, y + 334, T);
    R(x - 6, -336, 5, y + 333, I);
    R(x - 5, -336, 1, y + 332, n ? X : W);
    R(x + 1, -336, 2, y + 332, U);
    for (let j = 0; j < 4; j++) {
      const yy = y - 17 - j * 77;
      R(x - 9, yy, 18, 9, ink);
      R(x - 8, yy, 17, 7, I);
      R(x - 8, yy, 16, 1, n ? E : A);
      R(x - 8, yy + 1, 5, 5, E);
      d(x - 6, yy + 3, W);
      d(x + 5, yy + 3, T);
    }
  }
  for (const x of [410, 482, 632, 780]) {
    const y = Math.round(rightFoot(x));
    R(x, -336, 9, y + 338, F);
    R(x, -336, 3, y + 338, n ? E : B);
    R(x + 4, -336, 2, y + 338, n ? U : S);
  }
  // Pipes above the lower equipment.
  for (const h of [42, 49, 55]) {
    const x = 355,
      y = rightFoot(x) - h;
    for (let k = 0; k < 4; k++) l(x, y + k, 879, y + 262 + k, [ink, F, I, U][k]);
    for (let xx = x + 12; xx < 880; xx += 51) {
      const yy = rightFoot(xx) - h;
      R(xx, yy - 2, 4, 8, cold);
      R(xx, yy - 1, 2, 6, J);
      d(xx, yy, E);
    }
  }
  return g;
}
export function ground(n) {
  const g = art(),
    s = style(n),
    { rect: R, set: d, wire: w, roof, stroke } = g,
    r = seedRand(163);
  const { ink, cold, D, G, L, A, E, I, T, Y } = s;
  const floor = n
    ? pal("0b1426 101e30 12283b 17354a 1c4458 205369 27637a 398696 77b1ae")
    : pal("232337 2d3740 394d50 45615c 527067 67806a 958e63 c4a964 edc775");
  for (let y = 87; y < 568; y++)
    for (let x = -96; x < 880; x++) {
      const u = y - 312 + (x - 264) * 0.5,
        v = y - 312 - (x - 264) * 0.5;
      if (u < -174 || v < -250) continue;
      const sx = Math.floor((u + 480) / 32),
        sy = Math.floor((v + 480) / 32),
        j = (sx * 149 + sy * 67 + sx * sy * 41) % 17;
      const a = Math.floor(u + 480) % 32,
        b = Math.floor(v + 480) % 32;
      let val = 3.5 + ((j % 7) - 3) * 0.15;
      const sun = y - x * 0.35,
        dist = x + y * 0.8,
        gridx = (sun + 320) % 40,
        gridy = (dist + 190) % 117;
      const outside = sun > 118 && sun < 272 && dist < 640;
      if (outside && gridx > 2 && gridy > 6 && !(sun > 175 && sun < 183) && !(dist > 412 && dist < 423)) {
        val = 7.5 + ((j % 9) - 4) * 0.155;
        if (dist > 502) val -= 0.65;
        if (n) val -= 1.6;
      } else if (dist < 625 && sun > 112 && sun < 278) val += 0.45;
      if (u < -161 || v < -240) val -= 1;
      if (v < -117 && u > -110) val = Math.min(val, 1.6 + (j % 4) * 0.27);
      if (v >= -116 && v <= -85 && u > -96) val = Math.min(val, 2.5 + (j % 4) * 0.27);
      if (n && sun > 56 && sun < 106 && u < 0) val = 2.25 + (j % 2) * 0.2;
      if (a < 1 || b < 1) val -= 0.82;
      if ((a === 1 && b > 12) || (b === 31 && a < 22)) val += 0.51;
      val = clamp(val, 0, 7.99);
      const ia = Math.floor(val);
      d(x, y, mix(floor[ia], floor[ia + 1], Math.round((val % 1) * 4) / 4));
    }
  // Local lamps form reflected shapes bounded by the tile seams.
  function cast(cx, cy, width, height, pal0, intensity) {
    for (let y = cy - height; y <= cy + height; y++)
      for (let x = cx - width; x <= cx + width; x++) {
        const f = Math.max(0, 1 - Math.abs(x - cx) / width - Math.abs(y - cy) / height);
        if (!g.get(x, y) || f <= 0) continue;
        const w = Math.floor(f * 8) / 8;
        const time = clamp(w * 2.4, 0, 1);
        d(x, y, mix(g.get(x, y), mix(pal0[0], pal0[1], time), intensity * (0.23 + 0.75 * w)));
      }
  }
  cast(303, 201, 96, 49, [n ? "af6742" : "ad8343", n ? "ffc051" : "ffc767"], n ? 1 : 0.72);
  cast(532, 246, 88, 44, [I, n ? "ffb551" : A], n ? 0.72 : 0.44);
  cast(190, 254, 45, 23, [E, n ? "ff8026" : "e8ae64"], n ? 0.82 : 0.28);
  // Pillars and beams cast directional shadows over the ground. Broad low contrast zones carry the path.
  for (let i = 0; i < 1400; i++) {
    const x = r(-96, 879),
      y = r(95, 560),
      at = g.get(x, y);
    if (!at) continue;
    const c = mix(at, r(3) ? D : L, 0.16);
    R(x, y, r(1, 3), 1, c);
  }
  if (n) {
    for (let i = 0; i < 1150; i++) {
      const x = r(-38, 600),
        y = r(139, 378);
      if (!g.get(x, y)) continue;
      const q = y - x * 0.35;
      const f = (x + y * 0.8 + 190) % 117;
      if (q > 120 && q < 267 && f > 11 && f < 114 && x + y * 0.8 < 630)
        R(x, y, r(1, 7), 1, mix(g.get(x, y), r(5) ? (n ? Y : L) : "baccac", r(3, 18) / 100));
    }
    for (const [x, y] of [
      [303, 204],
      [465, 241],
      [198, 249],
    ]) {
      for (let i = 0; i < 40; i++) {
        const t = r(3, 74),
          k = r(-8, 10) + x,
          c = g.get(k, y + t);
        R(k, y + t, r(1, 9), 1, mix(c, A, (1 - t / 79) * 0.26));
      }
    }
  }
  for (const x of [24, 166, 305]) {
    const y = leftFoot(x);
    const sh = art();
    sh.poly(
      [
        [x - 9, y + 1],
        [x + 7, y - 6],
        [x + 212, y + 63],
        [x + 191, y + 70],
      ],
      shade(D, 0.4),
    );
    g.over(sh);
  }
  // Brass floor marks and service gratings.
  function marking(q, c) {
    stroke(
      q.map(([u, v]) => [u, v, 0.5]),
      c,
    );
  }
  const tape = n ? "576a65" : "c9b276";
  marking(
    [
      [-102, -84],
      [-51, -84],
    ],
    tape,
  );
  // Short brass inlays follow the floor around the lower landing.
  for (let i = 0; i < 61; i += 8) {
    marking(
      [
        [-51 + i, -84 + i],
        [-48 + i, -81 + i],
      ],
      tape,
    );
  }
  marking(
    [
      [10, -23],
      [48, -23],
      [48, 46],
    ],
    tape,
  );
  marking(
    [
      [-105, -174],
      [64, -174],
      [83, -155],
      [83, -77],
      [164, -77],
    ],
    n ? "415863" : "aca579",
  );
  for (let i = 0; i < 7; i++)
    marking(
      [
        [12, -20 + i * 6],
        [21, -20 + i * 6],
      ],
      n ? "a77542" : "e2b36d",
    );
  for (let i = 0; i < 5; i++)
    marking(
      [
        [18, 56 + i * 7],
        [33, 56 + i * 7],
      ],
      n ? "495c5e" : "c0b283",
    );
  function grate(x, y) {
    roof(x, y, 0, 23, 12, L, ink);
    roof(x + 1, y + 1, 0, 21, 10, G);
    for (let k = 3; k < 21; k += 3)
      stroke(
        [
          [x + k, y + 2, 0],
          [x + k, y + 10, 0],
        ],
        cold,
      );
  }
  grate(72, -84);
  grate(52, 25);
  grate(-72, -128);
  grate(163, -123);
  // cable run hugging the cabinet perimeter
  for (let j = 0; j < 2; j++) {
    w(
      [
        [588, 230 + j * 4],
        [564, 239 + j * 4],
        [537, 241 + j * 4],
        [515, 235 + j * 4],
        [489, 230 + j * 4],
        [465, 224 + j * 4],
        [461, 216 + j * 4],
        [452, 211 + j * 4],
      ],
      j ? T : ink,
    );
  }
  return g;
}
