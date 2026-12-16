import { art, pal, mix } from "./raster.mjs";
import { actorCell } from "../../experiences/pixel-journey/modules/workshop-layout.js";
// Original 8-direction technician. A twelve-pose stride and four different gestures.
// Ground is (0,0). Head, tools, bent joints, feet and sleeves retain independent keys.
const sin = Math.sin,
  cos = Math.cos,
  round = Math.round;
const { width: CW, height: CH, footX, footY } = actorCell;
const N = 20;
export function technician(n, dir, frame) {
  const [
    edge,
    soft,
    hair,
    tuft,
    chestnut,
    shine,
    face,
    cheek,
    light,
    rose,
    ochre,
    fold,
    gold,
    cuff,
    zip,
    chalk,
    blue,
    teal,
    sea,
    leather,
    belt,
    tab,
    ,
    ,
    ,
    sky,
    lens,
    heel,
  ] = pal(
    "171728 292235 301f2d 472532 754039 ad6042 ffae69 c86a46 ffdb87 f48158 9a3f21 d3681e fca91d ffdb52 683127 fff4af 183344 225359 458178 572a2a 8e452c c67a40 fb5027 c42c29 722632 6dc6aa 377985 e49542",
  );
  const g = art(CW, CH, footX, footY),
    { rect: R, set: d, line: l, wire: w, poly: p, oval: e } = g;
  const to = (dir * Math.PI) / 4,
    f = Math.round(Math.abs(cos(to)) * 100) * 0.01,
    z = Math.round(sin(to) * 100) * 0.01;
  const back = z < -0.26,
    profile = Math.abs(z) < 0.3,
    flat = f < 0.2,
    mir = cos(to) < -0.3;
  const walking = frame < 12,
    reach = frame >= 15 && frame <= 18,
    blink = frame === 14,
    lean = reach ? [1, 2, 3, 1][frame - 15] : 0;
  const angle = walking ? (frame / 12) * Math.PI * 2 : 0,
    t = cos(angle);
  const bob = walking ? round(1.45 * Math.abs(sin(angle))) : frame === 13 || frame === 19 ? 1 : 0;
  const top = -19 - bob + Math.floor(lean * 0.5),
    cx = round(lean * f + (walking ? z * cos(angle) * 0.6 + f : 0)),
    cy = top - 13;
  function tube(ax, ay, bx, by, r, c) {
    const dist = Math.max(1, Math.abs(ax - bx), Math.abs(ay - by));
    for (let j = 0; j <= dist; j++) e(ax + ((bx - ax) * j) / dist, ay + ((by - ay) * j) / dist, r, r, c);
  }
  function leg(side) {
    const a = walking ? t * side : 0,
      height = walking ? Math.max(0, -sin(angle) * side) : 0;
    const x0 = round(-z * side * 3),
      y0 = top + 1;
    const x = round(f * (a * 6) - z * side * 3.8),
      y = round(f * side * 1.5 + z * a * 4 - height * 4);
    const jx = round((x0 + x) * 0.5 + f * (1 + 3 * height)),
      jy = round((y0 + y - 2) * 0.5 - height * 2);
    const dark = side === -1 && f > 0.2;
    tube(x0, y0, jx, jy, 3, edge);
    tube(jx, jy, x, y - 3, 3, edge);
    tube(x0, y0, jx, jy, 2, dark ? blue : teal);
    tube(jx, jy, x, y - 4, 2, dark ? blue : teal);
    l(jx - 2, jy - 1, x - 2, y - 5, dark ? teal : sea);
    l(jx - 2, jy + 1, jx + 1, jy, dark ? edge : blue);
    d(jx - 1, jy - 1, sea);
    const fore = round(f * 3 - (flat ? side * z : 0));
    const tip = Math.max(x + 2, x + fore + 2),
      start = Math.min(x - 2, x + fore - 2);
    R(x - 3, y - 5, 6, 5, edge);
    R(x - 2, y - 5, 4, 4, belt);
    R(x - 2, y - 4, 5, 3, leather);
    R(start - 1, y - 2, tip - start + 2, 3, edge);
    R(start, y - 3, tip - start, 2, dark ? leather : belt);
    R(start, y - 1, tip - start + 1, 1, soft);
    R(x - 2, y - 5, 4, 1, dark ? belt : tab);
    R(tip - 2, y - 3, 2, 1, tab);
    d(x - 2, y - 4, dark ? tab : heel);
  }
  function arm(side) {
    const a = walking ? t * side : 0;
    const x0 = cx + round(-z * side * 7),
      y0 = cy + 4 + Math.round(f * side);
    let handx = x0 + round(-f * a * 6 - z * side + f * 2),
      handy = cy + 15 + round(-z * a * 3 - a * a * 2 + f * side);
    let ex = round((x0 + handx) * 0.5 - f * 2 - z * side),
      ey = round((y0 + handy) * 0.5 + 1);
    if (reach && side === 1) {
      handx += round(lean * (2 * f + 1));
      handy -= round(lean * (4 - z));
      ex += round(lean * f);
      ey -= round(lean * 2);
    }
    const near = side === 1 || flat;
    tube(x0, y0, ex, ey, 4, edge);
    tube(ex, ey, handx, handy - 2, 3, edge);
    tube(x0, y0, ex, ey, 3, near ? fold : ochre);
    tube(ex, ey, handx, handy - 2, 2, near ? fold : ochre);
    tube(x0 - 1, y0 - 1, ex - 1, ey - 1, 2, near ? gold : fold);
    if (near) l(x0 - 2, y0, ex - 2, ey - 1, cuff);
    R(ex - 2, ey, 5, 1, ochre);
    R(ex - 2, ey - 1, 4, 1, near ? gold : fold);
    e(handx, handy, 2, 2, edge);
    R(handx - 2, handy - 1, 4, 2, near ? face : cheek);
    d(handx - 2, handy - 1, light);
    R(handx - 2, handy - 3, 5, 2, zip);
    R(handx - 2, handy - 3, 4, 1, near ? teal : blue);
  }
  function body() {
    const a = cx,
      b = cy,
      u = profile ? 6 : 7,
      w0 = u * 2;
    p(
      [
        [a - u + 2, b],
        [a + u - 2, b],
        [a + u + 1, b + 3],
        [a + u, b + 10],
        [a + u + 1, b + 15],
        [a + 2, b + 17],
        [a - u - 1, b + 15],
        [a - u, b + 8],
        [a - u - 1, b + 4],
      ],
      fold,
      edge,
    );
    p(
      [
        [a - u + 2, b + 1],
        [a + u - 2, b + 1],
        [a + u - 1, b + 5],
        [a + u - 2, b + 12],
        [a + 2, b + 14],
        [a - u + 1, b + 12],
        [a - u, b + 4],
      ],
      gold,
    );
    R(a - u, b + 3, 2, 9, cuff);
    l(a - u + 1, b + 2, a + 2, b + 2, cuff);
    R(a - u + 2, b + 10, 3, 1, fold);
    d(a - u + 3, b + 11, ochre);
    if (!back) {
      const seam = a + round(f * 5);
      l(seam - 1, b + 3, seam, b + 13, zip);
      l(seam - 2, b + 4, seam - 1, b + 12, cuff);
      for (let j = 0; j < 3; j++) d(seam, b + 6 + j * 3, chalk);
      R(seam - 6, b + 5, 4, 4, fold);
      R(seam - 6, b + 5, 4, 2, zip);
      R(seam - 5, b + 5, 2, 1, chalk);
    } else if (!flat) {
      R(a - 2, b + 5, 6, 3, ochre);
      R(a - 1, b + 5, 4, 2, cuff);
    }
    R(a - u, b + 13, w0 + 1, 2, ochre);
    R(a - u, b + 13, w0, 1, zip);
    R(a - u + 1, b + 14, 4, 1, fold);
    if (!back && !flat) {
      l(a + u - 3, b + 1, a - u + 2, b + 13, leather);
      l(a + u - 4, b + 1, a - u + 1, b + 13, belt);
    }
    if (!back && flat) {
      l(a + u - 2, b + 1, a - u + 2, b + 13, leather);
      l(a + u - 1, b + 1, a - u + 3, b + 13, tab);
    }
  }
  function pack() {
    const a = cx + (flat ? 0 : back ? -4 : -7),
      b = cy + 7 + (walking ? Math.round(0.85 * t) : 0);
    if (!back) {
      if (!profile) {
        R(cx - 7, b + 3, 6, 7, leather);
        R(cx - 6, b + 3, 5, 5, belt);
        R(cx - 6, b + 3, 4, 2, tab);
        R(cx - 5, b + 4, 2, 1, chalk);
        return;
      }
      R(a - 4, b - 1, 6, 10, edge);
      R(a - 3, b, 4, 8, belt);
      R(a - 3, b, 3, 4, tab);
      R(a - 3, b + 2, 2, 1, cuff);
      return;
    }
    // Blue canvas bag with two straps, rolled notebook and brass clip.
    for (const sign of [-1, 1]) {
      l(a + sign * 5, b - 4, a + sign * 4, b + 8, edge);
      l(a + sign * 4, b - 3, a + sign * 3, b + 7, belt);
    }
    R(a - 5, b - 3, 11, 13, edge);
    R(a - 6, b - 1, 13, 9, edge);
    R(a - 4, b - 2, 9, 11, blue);
    R(a - 5, b, 9, 7, teal);
    R(a - 4, b - 2, 8, 5, sea);
    R(a - 4, b - 2, 7, 1, sky);
    R(a - 5, b + 3, 10, 1, edge);
    R(a - 3, b + 4, 6, 4, blue);
    R(a - 3, b + 5, 5, 2, teal);
    R(a - 3, b + 4, 5, 1, sea);
    R(a - 1, b + 1, 3, 4, leather);
    R(a, b + 2, 2, 2, heel);
    d(a, b + 2, chalk);
    R(a - 6, b - 2, 2, 7, leather);
    R(a - 6, b - 3, 2, 5, tab);
    R(a - 6, b - 3, 2, 2, chalk);
  }
  leg(-1);
  leg(1);
  arm(-1);
  body();
  if (!back) pack();
  arm(1);
  if (back) pack();
  // Raised canvas collar.
  let a = cx,
    b = cy;
  R(a - 6, b - 2, 13, 5, blue);
  R(a - 6, b - 2, 12, 4, teal);
  R(a - 5, b, 8, 1, sea);
  d(a - 5, b - 1, sky);
  R(a - 3, b - 3, 6, 3, cheek);
  a += round(f * (lean * 0.7 + 0.7));
  b -= 8 + (frame === 19 ? 1 : 0);
  // Short, tousled hair with a tapered neck.
  // Hair has a straight undercut, stray locks and a narrow reflected rim.
  e(a, b - 1, 8, 8, edge);
  R(a - 8, b - 3, 17, 6, edge);
  e(a, b - 2, 7, 7, tuft);
  e(a, b - 3, 7, 5, tuft);
  e(a, b - 1, 7, 6, hair);
  R(a - 5, b - 8, 10, 4, chestnut);
  R(a - 3, b - 9, 6, 2, tuft);
  R(a - 4, b - 8, 4, 1, shine);
  w(
    [
      [a - 7, b - 4],
      [a - 4, b - 7],
      [a + 1, b - 7],
    ],
    chestnut,
  );
  R(a - 6, b - 6, 3, 1, shine);
  d(a - 6, b - 7, tab);
  d(a - 7, b - 5, tab);
  // Short swept forelock with sun on the tips.
  p(
    [
      [a - 7, b - 4],
      [a - 9, b - 7],
      [a - 5, b - 7],
      [a - 6, b - 10],
      [a - 2, b - 9],
      [a + 1, b - 11],
      [a + 2, b - 9],
      [a + 6, b - 10],
      [a + 4, b - 8],
      [a + 7, b - 6],
      [a + 1, b - 4],
    ],
    hair,
    edge,
  );
  w(
    [
      [a - 6, b - 6],
      [a - 2, b - 7],
      [a - 3, b - 8],
      [a, b - 7],
      [a + 4, b - 8],
    ],
    chestnut,
  );
  R(a - 5, b - 8, 2, 1, shine);
  d(a - 2, b - 8, tab);
  if (back) {
    R(a - 6, b + 2, 12, 3, tuft);
    R(a - 4, b + 5, 8, 1, edge);
    R(a - 3, b + 6, 6, 1, cheek);
    R(a - 3, b + 3, 5, 1, hair);
  }
  const right = a + (flat ? 7 : 8);
  if (!back) {
    const left = a - 6 + round(f * 6);
    p(
      [
        [left, b - 2],
        [right - 3, b - 4],
        [right, b - 2],
        [right, b + 2],
        [right - 2, b + 5],
        [a + 2, b + 7],
        [left + 2, b + 5],
        [left, b + 2],
      ],
      cheek,
      edge,
    );
    p(
      [
        [left + 1, b - 1],
        [right - 3, b - 3],
        [right - 1, b - 2],
        [right - 1, b + 3],
        [right - 3, b + 5],
        [left + 3, b + 5],
        [left + 1, b + 3],
      ],
      face,
    );
    R(right - 4, b + 4, 2, 1, light);
    if (profile) {
      R(right, b + 1, 2, 2, edge);
      d(right, b + 1, face);
    } else R(left + 1, b + 1, 2, 1, rose);
    if (!flat) {
      e(left - 1, b + 2, 2, 2, tuft);
      R(left - 2, b + 1, 3, 3, cheek);
      R(left - 2, b + 1, 2, 2, face);
    }
    const eyes = profile ? [right - 3] : flat ? [a - 4, a + 3] : [right - 8, right - 2];
    for (const x of eyes) {
      R(x - 1, b - 2, 4, 1, hair);
      if (!blink) {
        R(x, b, 2, 3, edge);
        d(x, b, chalk);
        d(x + 1, b + 2, tuft);
      } else R(x, b + 1, 2, 1, edge);
      d(x - 1, b + 3, rose);
    }
    d(right - (flat ? 6 : 4), b + 4, belt);
    p(
      [
        [a - 7, b - 4],
        [a - 3, b - 6],
        [right - 2, b - 5],
        [right, b - 3],
        [right - 4, b - 3],
        [right - 2, b - 1],
        [right - 6, b - 3],
        [left + 1, b],
        [left + 1, b + 3],
        [left - 1, b],
        [left - 2, b - 3],
      ],
      tuft,
    );
    w(
      [
        [a - 6, b - 4],
        [a, b - 5],
        [a + 2, b - 4],
        [a + 5, b - 4],
      ],
      chestnut,
    );
    R(a - 7, b - 3, 2, 5, hair);
    d(a - 7, b - 4, shine);
    if (!blink)
      for (const x of eyes) {
        R(x - 1, b - 2, 4, 1, hair);
        R(x, b, 2, 3, edge);
        d(x, b, chalk);
        d(x + 1, b + 2, tuft);
      }
  } else {
    if (!flat) {
      R(a + 5, b, 3, 4, cheek);
      R(a + 6, b, 2, 3, face);
      R(a + 4, b + 1, 1, 4, hair);
    }
    w(
      [
        [a - 6, b + 1],
        [a - 4, b + 3],
        [a + 1, b + 4],
        [a + 3, b + 3],
      ],
      tuft,
    );
    l(a - 5, b - 2, a - 3, b + 1, chestnut);
    l(a - 1, b - 3, a + 1, b, chestnut);
    d(a + 3, b - 3, shine);
  }
  // Round work goggles rest on the crown, clear of the eyes.
  w(
    [
      [a - 8, b - 2],
      [a - 6, b - 4],
      [a + 3, b - 5],
      [a + 7, b - 4],
    ],
    edge,
  );
  w(
    [
      [a - 8, b - 3],
      [a - 6, b - 5],
      [a + 3, b - 6],
      [a + 7, b - 5],
    ],
    belt,
  );
  if (!back) {
    for (const x of profile ? [a + 3] : flat ? [a - 4, a + 3] : [a, a + 6]) {
      R(x - 2, b - 8, 5, 5, edge);
      R(x - 1, b - 8, 3, 4, lens);
      R(x - 1, b - 8, 3, 2, sky);
      d(x - 1, b - 8, chalk);
      d(x + 1, b - 5, teal);
      R(x - 2, b - 4, 4, 1, belt);
    }
  } else {
    R(a - 5, b - 4, 10, 2, leather);
    R(a - 4, b - 4, 8, 1, belt);
    R(a - 2, b - 5, 4, 3, edge);
    R(a - 1, b - 4, 2, 1, tab);
  }
  const dst = art(CW, CH, footX, footY);
  for (let j = -52; j < 6; j++)
    for (let i = -26; i <= 26; i++) {
      let c = g.get(i, j);
      if (!c) continue;
      const x = mir ? -i : i;
      const rim = !g.get(i - (mir ? -1 : 1), j) && !g.get(i, j - 1) && j < -15;
      if (n) c = mix(c, "102345", j < -18 ? 0.13 : 0.24);
      if (rim) c = mix(c, n ? "73d9dd" : "ffd065", j < -36 ? 0.62 : 0.39);
      dst.set(x, j, c);
    }
  return dst;
}
export function actors(n) {
  const atlas = art(CW * N, CH * 8, 0, 0);
  for (let dir = 0; dir < 8; dir++)
    for (let col = 0; col < N; col++) atlas.over(technician(n, dir, col), CW * col + footX, CH * dir + footY);
  return atlas;
}
