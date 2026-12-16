// Native pixel grid shared by static scenery and character artwork.
import { deflateSync, crc32 } from "node:zlib";
import { writeFileSync } from "node:fs";
import { project as P } from "../../experiences/pixel-journey/modules/workshop-layout.js";
export const W = 976,
  H = 904,
  OX = 96,
  OY = 336;
const word = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
};
function chunk(name, buf) {
  const q = Buffer.concat([Buffer.from(name), buf]);
  return Buffer.concat([word(buf.length), q, word(crc32(q))]);
}
export function png(buf, w, h) {
  const raw = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength),
    stride = w * 4,
    data = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) raw.copy(data, (stride + 1) * y + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", Buffer.concat([word(w), word(h), Buffer.from([8, 6, 0, 0, 0])])),
    chunk("IDAT", deflateSync(data, { level: 8 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
export function color(s) {
  return typeof s === "number"
    ? s
    : 0xff000000 +
        (parseInt(s.slice(4), 16) << 16) +
        (parseInt(s.slice(2, 4), 16) << 8) +
        parseInt(s.slice(0, 2), 16);
}
export function pal(q) {
  return q.trim().split(/\s+/).map(color);
}
export const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const lerp = (x, y, p) => x + (y - x) * p;
export function mix(x, y, f) {
  x = color(x);
  y = color(y);
  return (
    0xff000000 +
    Math.round(lerp(x & 255, y & 255, f)) +
    (Math.round(lerp((x >> 8) & 255, (y >> 8) & 255, f)) << 8) +
    (Math.round(lerp((x >> 16) & 255, (y >> 16) & 255, f)) << 16)
  );
}
export function shade(c, alpha) {
  return (color(c) & 16777215) + 0x1000000 * Math.round(255 * clamp(alpha));
}
export function seedRand(seed = 412) {
  let s = seed;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  return (a, b) =>
    b === undefined
      ? a === undefined
        ? rand()
        : Math.floor(rand() * a)
      : a + Math.floor(rand() * (b - a + 1));
}
export { P };
export function art(w = W, h = H, ox = OX, oy = OY) {
  const pixels = new Uint32Array(w * h),
    rnd = Math.round;
  function set(x, y, c) {
    x = rnd(x) + ox;
    y = rnd(y) + oy;
    if (x >= 0 && y >= 0 && x < w && y < h) pixels[x + y * w] = color(c);
  }
  function get(x, y) {
    x = rnd(x) + ox;
    y = rnd(y) + oy;
    return x >= 0 && y >= 0 && x < w && y < h ? pixels[x + y * w] : 0;
  }
  function rect(x, y, a, b, c) {
    const x1 = Math.max(0, rnd(x) + ox),
      x2 = Math.min(w, rnd(x + a) + ox),
      y1 = Math.max(0, rnd(y) + oy),
      y2 = Math.min(h, rnd(y + b) + oy);
    if (x2 <= x1 || y2 <= y1) return;
    c = color(c);
    for (let j = y1; j < y2; j++) pixels.fill(c, j * w + x1, j * w + x2);
  }
  function line(x, y, u, v, c) {
    x = rnd(x);
    y = rnd(y);
    u = rnd(u);
    v = rnd(v);
    c = color(c);
    const dx = Math.abs(u - x),
      sx = x < u ? 1 : -1,
      dy = -Math.abs(v - y),
      sy = y < v ? 1 : -1;
    let e = dx + dy;
    for (;;) {
      set(x, y, c);
      if (x === u && y === v) return;
      const d = e * 2;
      if (d >= dy) {
        e += dy;
        x += sx;
      }
      if (d <= dx) {
        e += dx;
        y += sy;
      }
    }
  }
  function wire(points, c) {
    for (let i = 1; i < points.length; i++) line(...points[i - 1], ...points[i], c);
  }
  function poly(vertices, c, edge) {
    const p = vertices.map(([x, y]) => [rnd(x), rnd(y)]),
      ys = p.map((v) => v[1]);
    if (c != null)
      for (let j = Math.min(...ys); j < Math.max(...ys); j++) {
        const xs = [];
        for (let i = 0; i < p.length; i++) {
          const [x, y] = p[i],
            [x2, y2] = p[(i + 1) % p.length];
          if ((y <= j && y2 > j) || (y2 <= j && y > j)) xs.push(rnd(x + ((x2 - x) * (j - y)) / (y2 - y)));
        }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) rect(xs[k], j, xs[k + 1] - xs[k] + 1, 1, c);
      }
    if (edge != null) wire([...p, p[0]], edge);
  }
  function oval(x, y, rx, ry, c) {
    if (ry < 1) return rect(x - rx, y, rx * 2 + 1, 1, c);
    ry = rnd(ry);
    for (let j = -ry; j <= ry; j++) {
      const xx = rnd(rx * Math.sqrt(1 - (j * j) / (ry * ry)));
      rect(x - xx, y + j, xx * 2 + 1, 1, c);
    }
  }
  function stroke(p, c) {
    wire(
      p.map((a) => P(...a)),
      c,
    );
  }
  function plate(p, c, e) {
    poly(
      p.map((a) => P(...a)),
      c,
      e,
    );
  }
  const roof = (x, y, z, w, d, c, e) =>
    plate(
      [
        [x, y, z],
        [x + w, y, z],
        [x + w, y + d, z],
        [x, y + d, z],
      ],
      c,
      e,
    );
  const front = (x, y, z, w, d, c, e) =>
    plate(
      [
        [x, y, z],
        [x + w, y, z],
        [x + w, y, z + d],
        [x, y, z + d],
      ],
      c,
      e,
    );
  const side = (x, y, z, w, d, c, e) =>
    plate(
      [
        [x, y, z],
        [x, y + w, z],
        [x, y + w, z + d],
        [x, y, z + d],
      ],
      c,
      e,
    );
  function solid(x, y, z, w, d, height, T, F, S, E) {
    front(x, y + d, z, w, height, F, E);
    side(x + w, y, z, d, height, S, E);
    roof(x, y, z + height, w, d, T, E);
  }
  function over(other, dx = 0, dy = 0) {
    const a = other.snap;
    for (let y = 0; y < a.h; y++)
      for (let x = 0; x < a.w; x++) {
        const c = a.buf[y * a.w + x];
        if (!c) continue;
        const xx = x - a.ox + dx,
          yy = y - a.oy + dy,
          u = get(xx, yy);
        set(xx, yy, c >>> 24 === 255 || !u ? c : mix(u, c, (c >>> 24) / 255));
      }
  }
  const toPng = () => png(pixels, w, h);
  function crop() {
    let x0 = w,
      y0 = h,
      x1 = 0,
      y1 = 0;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++)
        if (pixels[j * w + i] !== 0) {
          x0 = Math.min(x0, i);
          y0 = Math.min(y0, j);
          x1 = Math.max(x1, i);
          y1 = Math.max(y1, j);
        }
    if (x0 > x1) return { x: 0, y: 0, b: art(1, 1, 0, 0) };
    const b = art(x1 - x0 + 1, y1 - y0 + 1, 0, 0);
    for (let j = y0; j <= y1; j++)
      b.snap.buf.set(pixels.subarray(j * w + x0, j * w + x1 + 1), (j - y0) * (x1 - x0 + 1));
    return { x: x0 - ox, y: y0 - oy, b };
  }
  return {
    set,
    get,
    rect,
    line,
    wire,
    poly,
    oval,
    stroke,
    plate,
    roof,
    front,
    side,
    solid,
    over,
    toPng,
    crop,
    snap: { w, h, buf: pixels, ox, oy },
    save: (f) => writeFileSync(f, toPng()),
  };
}
