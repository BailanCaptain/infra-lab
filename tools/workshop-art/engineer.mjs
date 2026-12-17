import { art, pal, mix } from "./raster.mjs";
import { actorCell } from "../../experiences/pixel-journey/modules/workshop-layout.js";
// Original 8-direction technician. A twelve-pose stride and four different gestures.
// Ground is (0,0). Head, tools, bent joints, feet and sleeves retain independent keys.
const sin = Math.sin,
  cos = Math.cos,
  round = Math.round;
const { width: CW, height: CH, footX, footY } = actorCell;
const N = 20;
// These small profiles are drawn on the native grid. The eye sockets and the
// jawline stay fixed relative to the hair as the body bobs or leans.
const tones = {
  "#": "1c192b",
  d: "392337",
  b: "5d3031",
  r: "a65033",
  s: "df8241",
  g: "35505c",
  v: "307379",
  t: "7ac8ac",
  w: "fff2be",
  X: "bc5b3a",
  x: "ae5637",
  a: "e69160",
  u: "ffbf81",
  c: "ffd493",
  p: "ed8657",
  Y: "a14d3c",
  y: "d37547",
  i: "ac7a5b",
  l: "ffb85e",
};
const portraits = [
  {
    // Front
    eyes: [5, 12],
    rows: [
      ".......###.........",
      "....###rsb###..##..",
      "..##lsrrbbrrb##b#..",
      ".#brrrbbbdrbbbbd#..",
      "..#bbbdddbbdddbbb#.",
      ".#rbb####dd####bb#.",
      ".#bd#wtvv##wtvv#db#",
      "#dd#ttvg#ss#tvgg#d#",
      "#brd####dbbd####br#",
      ".#bbbbrbrrbrdbbbd#.",
      ".#bddbbrbddbaabbd#.",
      "..#ddabbbaabbbba#..",
      "..#daaaauuuaaaaa#..",
      ".#aaui#uuuuui#uua#.",
      ".#pau##uuuuu##uup#.",
      "..#XubguucuubguX#..",
      "...#upuuuuuuupu#...",
      "....#auuyYyuuu#....",
      ".....#aauuuua#.....",
      "......#######......",
    ],
  },
  {
    // Front three-quarter
    eyes: [9, 15],
    rows: [
      "........###........",
      "....####rsb###..##.",
      "..##lsrrbbbrrb##b#.",
      ".#brrrbbdddrbbbb#..",
      "..#bbbddddbbddbbb#.",
      ".#rbbbd####dbb###d#",
      ".#bbdd#wtvv##b#wtv#",
      "#ddrr#ttvg#ss#tvgg#",
      "#brbbd####dbbd#####",
      ".#bbbbrbbrrbbdbbbd#",
      ".#bddbdbbrbbbabdaa#",
      "..#dbdddabbbbaaabb#",
      "..##dddaaaauuuaaaa#",
      ".#aauddaui#uuuui#u#",
      ".#pXaadau##uuuu##u#",
      "..#axXauubguucubgu#",
      "...##Xauupuuuuupu#.",
      ".....#aauuuuYYyua#.",
      "......##auuuuuua#..",
      "........########...",
    ],
  },
  {
    // Side
    eyes: [13],
    rows: [
      "........###........",
      "....####rsb###..##.",
      "..##lsrrbbbrrb##b#.",
      ".#brrrbbdddrbbbb#..",
      "..#bbbddddbbddbbb#.",
      ".#rbbbbddddbbb###d#",
      ".#bbdddddddd##wtvv#",
      "#ddbbrrsrrbr#ttvgg#",
      "#brbbdddddbrb####d#",
      ".#bbbbrddbrbbbdbb#.",
      ".#bddbdddbbddbbaa#.",
      "..#dbddddbddabbbb#.",
      "..##ddd##ddaaaaaa#.",
      "..#dddaau#auui#uu#.",
      "..#dddXpuaauu##uuc#",
      "...#ddXXaaauubguua#",
      "....##ddXauuppuuu#.",
      "......###aauuuYy#..",
      "........#Xaauuua#..",
      ".........#######...",
    ],
  },
  {
    // Back three-quarter
    eyes: [],
    rows: [
      "........###........",
      "....####rsb###..##.",
      "..##lsrrbbbrrb##b#.",
      ".#brrrbbdddrbbbb#..",
      "..#bbbddddbbddbbb#.",
      ".#bsbbbddddbbbbdb#.",
      ".#bbddbbbdddbdddd#.",
      "#ddddd##########db#",
      "#b####rrb#rrbrrrb##",
      ".##rrr####bbbddddd#",
      ".#d###bbb###dbbdb#.",
      ".#dbbbrrbbdddbbdd#.",
      "..#dbbbddbbbddddd#.",
      "..#ddbbbddddd#aaa#.",
      "..#dbdddddddd#Xpua#",
      "...#ddbdddddddXaa#.",
      "....#ddddddddd###..",
      ".....##dd###d#.....",
      ".......##XX##......",
      ".........XX........",
    ],
  },
  {
    // Back
    eyes: [],
    rows: [
      ".......###.........",
      "....###rsb###..##..",
      "..##lsrrbbrrb##b#..",
      ".#brrrbbbdrbbbbd#..",
      "..#bbbdddbbdddbbb#.",
      ".#bbbbbddbbbdddbbd#",
      ".#rbbdddddddddddbd#",
      "#dd#############dd#",
      "###rrrr#rs##rrrr###",
      ".#d#####brr#####d#.",
      ".#dbbbbb###bbbbb#..",
      ".#ddbbbrbbbbbbddd#.",
      "..#dbbbdbbbddbbd#..",
      ".#addddbbdddbddda#.",
      ".#p#ddbdddddbdd#p#.",
      "..#ddddddddddddd#..",
      "...#dddddbddddd#...",
      "....##dd###dd##....",
      "......##XXX##......",
      "........XXX........",
    ],
  },
];
const facings = [2, 1, 0, 1, 2, 3, 4, 3];

function drawHead(g, dir, blink, mirrored, night, x, y) {
  const { eyes, rows } = portraits[facings[dir]];
  const top = Math.max(-footY, y - 12);
  for (const [j, row] of rows.entries()) {
    for (let i = 0; i < row.length; i++) {
      const tone = row[i];
      if (tone === ".") continue;
      const shut = blink && j >= 13 && j <= 15 && eyes.some((left) => i === left || i === left + 1);
      const skin = shut ? (j === 14 ? tones.d : tones.u) : tones[tone];
      const adjacent = row[i + (mirrored ? 1 : -1)];
      const rim = j < 8 && (!adjacent || adjacent === ".");
      const color = rim ? mix(skin, night ? "61d0de" : "ffd079", j < 5 ? 0.46 : 0.22) : skin;
      g.set(x + i - 9, top + j, color);
    }
  }
}

export function technician(n, dir, frame) {
  const [
    edge,
    soft,
    face,
    cheek,
    light,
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
    sky,
    heel,
  ] = pal(
    "171728 292235 ffae69 c86a46 ffdb87 9a3f21 d3681e fca91d ffdb52 683127 fff4af 183344 225359 458178 572a2a 8e452c c67a40 6dc6aa e49542",
  );
  const g = art(CW, CH, footX, footY),
    { rect: R, set: d, line: l, poly: p, oval: e } = g;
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
  drawHead(g, dir, blink, mir, n, a, b);
  const dst = art(CW, CH, footX, footY);
  for (let j = -footY; j < CH - footY; j++)
    for (let i = -footX; i < CW - footX; i++) {
      let c = g.get(i, j);
      if (!c) continue;
      const x = mir ? -i : i;
      const rim = j >= -32 && j < -15 && !g.get(i - (mir ? -1 : 1), j) && !g.get(i, j - 1);
      if (n) c = mix(c, "102345", j < -18 ? 0.13 : 0.24);
      if (rim) c = mix(c, n ? "73d9dd" : "ffd065", 0.39);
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
