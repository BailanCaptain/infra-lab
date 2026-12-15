// Static scenery shares the walkable map's 2:1 projection. One texel spans three
// world units. Draw each column on the grid so the diagonals have solid edges.
export const PIXEL = 3;

export function paintWorkshop(ctx, host, palette, origin, width, depth, height) {
  const style = getComputedStyle(host);
  const ramp = name => style.getPropertyValue("--workshop-" + name).trim().split(/\s+/);
  const steel = ramp("frame");
  const oak = ramp("timber");
  const tile = ramp("tile");
  const sky = ramp("glass");
  const leaf = ramp("leaf");
  const light = ramp("light");
  const night = palette.name === "basalt";
  const dark = steel[0];
  const glow = light[2];
  const W = width / PIXEL, D = depth / PIXEL, H = Math.round(height / PIXEL);
  const deck = Math.round(D * 0.42);
  const X = Math.round(origin.x / PIXEL);
  const Y = Math.round(origin.y / PIXEL);

  // A fixed seed keeps brick joints, grain and leaves in place across themes.
  let seed = 452;
  function rand(n) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(n * seed / 4294967296);
  }

  function rect(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.floor(x), Math.floor(y), w, h);
  }

  function point(u, v, z = 0) {
    return [X + u - v, Y + Math.floor((u + v) / 2) - z];
  }

  function surface(u, v, z, w, d, color) {
    const [x, y] = point(u, v, z);
    ctx.fillStyle = color;
    for (let i = -d; i < w; i++) {
      const top = Math.floor(Math.abs(i + 0.5) / 2);
      const bottom = Math.ceil((w + d - Math.abs(i + 0.5 - w + d)) / 2);
      ctx.fillRect(x + i, y + top, 1, bottom - top);
    }
  }

  function band(x, y, dir, length, h, color) {
    ctx.fillStyle = color;
    for (let i = 0; i < length; i++) {
      ctx.fillRect(x + (dir > 0 ? i : -1 - i), y + Math.floor(i / 2), 1, h);
    }
  }

  function block(u, v, z, w, d, h, mat, tone = 3) {
    band(...point(u, v + d, z + h), 1, w, h, mat[tone - 1]);
    band(...point(u + w, v, z + h), -1, d, h, mat[tone - 2]);
    surface(u, v, z + h, w, d, mat[tone]);
  }

  function foliage(x, y, radius) {
    for (let i = 0; i < radius * 4; i++) {
      const dx = rand(2 * radius) - radius;
      const dy = rand(radius) - Math.round(Math.sqrt(radius ** 2 - dx ** 2));
      const a = x + dx, b = y + dy;
      const shade = dy + dx / 3 < -radius * 0.4 ? 3 : 2;
      rect(a - 2, b - 1, 5, 4, leaf[0]);
      rect(a - 1, b - 2, 4, 4, leaf[shade - 1]);
      rect(a - 2, b - 2, 3, 2, leaf[shade]);
      rect(a, b - 3, 2, 1, leaf[shade + rand(2)]);
    }
  }

  function planter(u, v, z, r) {
    ctx.globalAlpha = 0.45;
    surface(u - 4, v - 6, z, 14, 12, dark);
    ctx.globalAlpha = 1;
    block(u - 4, v - 4, z, 8, 8, 8, oak);
    block(u - 5, v - 5, z + 7, 10, 10, 3, tile, 4);
    surface(u - 4, v - 4, z + 10, 8, 8, dark);
    foliage(...point(u, v, z + 13), r);
  }

  function lamp(x, y, drop) {
    rect(x, y, 1, drop, dark);
    y += drop;
    rect(x - 2, y, 5, 2, dark);
    rect(x - 4, y + 2, 9, 3, oak[1]);
    rect(x - 5, y + 4, 11, 2, dark);
    rect(x - 3, y + 2, 4, 2, light[0]);
    rect(x - 4, y + 5, 9, 2, light[1]);
    rect(x - 2, y + 6, 5, 2, glow);
    const pool = ctx.createRadialGradient(x, y + 8, 1, x, y + 8, 22);
    pool.addColorStop(0, light[1]);
    pool.addColorStop(1, light[0] + "00");
    ctx.globalAlpha = night ? 0.68 : 0.32;
    rect(x - 22, y - 14, 44, 44, pool);
    ctx.globalAlpha = night ? 0.2 : 0.08;
    for (let j = 0; j < 18; j++) rect(x - 4 - j / 2, y + 7 + j, 9 + j, 1, light[1]);
    ctx.globalAlpha = 1;
  }

  // Inset foundation with alternating air intakes and maintenance lights.
  ctx.globalAlpha = 0.13;
  surface(-4, -4, -24, W + 20, D + 20, dark);
  ctx.globalAlpha = 0.24;
  surface(-6, -6, -20, W + 18, D + 18, dark);
  ctx.globalAlpha = 1;
  block(-6, -6, -18, W + 12, D + 12, 9, steel, 2);
  block(-8, -8, -13, W + 16, D + 16, 11, steel);
  block(-8, -8, -3, W + 16, D + 16, 3, oak, 4);
  for (const dir of [-1, 1]) {
    const [x, y] = dir > 0 ? point(-8, D + 8) : point(W + 8, -8);
    const len = (dir > 0 ? W : D) + 16;
    band(x, y + 3, dir, len, 1, dark);
    band(x, y + 11, dir, len, 2, dark);
    for (let i = 4; i < len - 12; i += 16) {
      const a = x + dir * i, b = y + i / 2;
      band(a, b + 5, dir, 12, 5, dark);
      if (i % 48 === 4) band(a + dir * 2, b + 7, dir, 8, 2, light[1]);
      else for (let j = 0; j < 12; j += 3) rect(a + dir * j, b + 5 + j / 2, 1, 4, steel[2]);
    }
  }

  // Raised access floor and recessed cooling grates.
  surface(0, 0, 0, W, D, tile[1]);
  for (let u = 0; u < W; u += 20) {
    for (let v = 0; v < D; v += 19) {
      const m = u >= 160 && v >= 133 ? steel : tile;
      surface(u, v, 0, 19, 18, m[2]);
      surface(u, v, 0, 18, 17, m === steel ? m[1] : m[3]);
      surface(u, v, 0, 17, 1, m[4]);
      if (rand(7) === 0) {
        surface(u + 3, v + 4, 0, 13, 10, m[1]);
        for (let k = 0; k < 4; k++) surface(u + 4, v + 5 + k * 2, 0, 11, 1, m[2]);
      }
    }
  }

  // Two glazed elevations. Each window has its own skyline, mullions and sill.
  function wall(dir, length, bays) {
    const pitch = Math.floor(length / bays);
    function stripe(i, z, w, h, color) {
      band(X + i * dir, Y + Math.floor(i / 2) - z, dir, w, h, color);
    }
    stripe(0, 100, length, 101, dark);
    for (let bay = 0; bay < bays; bay++) {
      const start = bay * pitch;
      for (const base of [3, H + 1]) {
        const top = base + 34;
        // Clerestory glazing above the mezzanine.
        if (base > 3) {
          stripe(start, top + 13, pitch, 14, oak[1]);
          stripe(start + 3, top + 12, pitch - 5, 11, sky[2]);
          for (let k = 4; k < pitch - 4; k += 10) {
            stripe(start + k, top + 12, 1, 11, steel[1]);
            stripe(start + k + 1, top + 11, 1, 10, sky[3]);
          }
        }
        stripe(start + 2, top, pitch - 4, 34, steel[2]);
        stripe(start + 3, top - 2, pitch - 6, 29, sky[1]);
        stripe(start + 3, top - 8, pitch - 6, 23, sky[2]);
        stripe(start + 3, top - 15, pitch - 6, 16, night ? sky[2] : sky[3]);
        for (let k = 4; k < pitch - 8; k += 6) {
          const h = 4 + rand(12);
          stripe(start + k, base + 3 + h, 6, h, sky[rand(2)]);
          for (let j = 2; j < h; j += 3) {
            stripe(start + k + 1, base + 3 + j, 2, 1, rand(3) ? sky[2] : (night ? light[1] : sky[4]));
          }
        }
        for (let k = 4; k < pitch - 4; k += 10) {
          stripe(start + k, top - 2, 1, 30, sky[0]);
          stripe(start + k + 1, top - 2, 1, 30, sky[3]);
        }
        stripe(start, top - 10, pitch, 1, steel[1]);
        stripe(start, base + 4, pitch, 2, steel[3]);
        stripe(start, base + 2, pitch, 2, steel[1]);
        stripe(start, top, 4, 35, steel[1]);
        stripe(start, top, 1, 35, oak[3]);
      }
      stripe(start, 46, pitch, 8, oak[0]);
      stripe(start, 45, pitch, 2, oak[3]);
      stripe(start, 40, pitch, 1, light[1]);
    }
    stripe(0, 103, length, 6, oak[1]);
    stripe(0, 102, length, 2, oak[3]);
    if (dir > 0) block(0, -7, 102, length, 7, 2, oak, 4);
    else block(-7, 0, 102, 7, length, 2, oak, 4);
    for (let i = 0; i < length; i += 10) stripe(i, 104, 1, 6, oak[2]);
    for (let i = 0; i < length; i += pitch * 2) {
      const a = X + dir * i, b = Y + Math.floor(i / 2) - 98;
      for (let j = 0; j < pitch * 2 && i + j < length; j++) {
        rect(a + dir * j, b + j / 2 + 10 * Math.sin(Math.PI * j / (2 * pitch)), 1, 2, dark);
      }
      if (i + pitch < length) lamp(a + dir * pitch, b + Math.floor(pitch / 2) + 9, 13);
    }
    for (const i of [pitch / 2, 2 * pitch, length - pitch, length - 9]) {
      const a = X + dir * i, b = Y + Math.floor(i / 2) - 100;
      foliage(a, b, 8);
      for (let j = 0; j < 6; j++) {
        const x = a + rand(17) - 8, h = 8 + rand(25);
        rect(x, b, 1, h, leaf[1]);
        for (let n = 1; n < h; n += 4) {
          const offset = rand(2) ? -3 : 0;
          rect(x + offset, b + n, 4, 4, leaf[0]);
          rect(x + offset, b + n, 3, 3, leaf[2 + rand(2)]);
          rect(x + offset, b + n, 2, 1, leaf[4]);
        }
      }
    }
  }

  wall(-1, D, 5);
  wall(1, W, 5);
  for (const [u, v] of [[-7, -7], [-7, D - 4], [W - 4, -7]]) {
    block(u, v, 0, 8, 8, 104, oak);
    for (const z of [0, 5, 46, 88, 98]) block(u - 1, v - 1, z, 10, 10, 4, steel);
    block(u - 2, v - 2, 102, 12, 12, 3, oak, 4);
  }
  // Alcove below the mezzanine: cross-braced columns, copper conduit, task lights.
  ctx.globalAlpha = 0.38;
  surface(0, 0, 0, W, deck + 8, dark);
  ctx.globalAlpha = 1;
  for (let u = 4; u < W - 8; u += 12) {
    block(u, 22, 0, 11, 10, 34, steel, 2);
    const [x, y] = point(u, 32, 32);
    for (let j = 0; j < 8; j++) {
      band(x, y + j * 4, 1, 10, 1, steel[2]);
      rect(x + 2, y + j * 4 + 2, 2, 1, rand(4) ? sky[4] : light[1]);
    }
  }
  for (const u of [34, 92, 150, 206]) {
    surface(u - 6, deck - 7, 0, 24, 12, tile[1]);
    block(u - 4, deck - 7, 0, 8, 8, H - 3, steel);
    for (const z of [0, 4, 34, 38]) block(u - 5, deck - 8, z, 10, 10, 3, steel);
    const [x, y] = point(u - 3, deck + 1, 34);
    rect(x, y, 2, 26, oak[3]);
    rect(x + 1, y + 2, 1, 22, light[1]);
    if (u < 206) {
      for (let k = 0; k < 58; k++) {
        const sag = Math.round(6 * Math.sin(k * Math.PI / 58));
        rect(x + k, y + k / 2 + sag - 9, 1, 2, dark);
        if (k % 8 === 0) rect(x + k, y + k / 2 + sag - 7, 2, 2, glow);
      }
      lamp(x + 30, y + 7, 4);
    }
  }

  // Staggered oak boards with cast shadows from the window frames.
  block(2, 2, H - 8, W - 4, deck - 2, 8, oak, 2);
  band(...point(2, deck, H - 1), 1, W - 4, 2, oak[3]);
  band(...point(2, deck, H - 6), 1, W - 4, 2, dark);
  for (let v = 2; v < deck; v += 6) {
    for (let start = -rand(32); start < W - 2; start += 36) {
      const u = Math.max(2, start), w = Math.min(W - 2, start + 35) - u;
      if (w < 1) continue;
      surface(u, v, H, w, 5, oak[2 + rand(2)]);
      surface(u, v, H, w, 1, oak[3]);
      surface(u, v + 3, H, Math.min(3 + rand(10), w), 1, oak[3]);
    }
  }
  // Cast oblique bars of light through the mullions.
  ctx.globalAlpha = night ? 0.10 : 0.24;
  for (let u = 8; u < W - 40; u += 44) {
    for (let v = 3; v < deck; v += 2) {
      const start = u + Math.floor(v / 4);
      surface(start, v, H, 12, 2, night ? sky[3] : glow);
      surface(start + 14, v, H, 10, 2, night ? sky[3] : glow);
    }
  }
  ctx.globalAlpha = 0.25;
  surface(2, 2, H, W - 4, 11, dark);
  ctx.globalAlpha = 1;

  // Crossbars in the west windows cast light onto both levels.
  ctx.globalAlpha = night ? 0.11 : 0.53;
  for (const [v, z] of [[24, H], [48, H], [110, 0], [140, 0], [168, 0]]) {
    for (let u = 20; u < 90; u += 19) {
      for (let k = 0; k < 2; k++) surface(u, v + 10 * k, z, 16, 8, night ? sky[3] : glow);
    }
  }
  ctx.globalAlpha = 1;

  // Stair treads share the twelve path intervals from the map.
  for (let i = 0; i < 12; i++) {
    const v = deck + Math.round(deck * i / 12);
    const d = deck + Math.round(deck * (i + 1) / 12) - v;
    const z = Math.round(H * (1 - i / 12));
    block(4, v, 0, 20, d, z, steel, 2);
    block(4, v, z - 3, 20, d, 3, oak, 4);
    if (i < 9) {
      band(...point(24, v, z - 7), -1, d - 1, z - 8, steel[1]);
      band(...point(24, v, z - 8), -1, d - 1, 1, steel[2]);
      band(...point(24, v, 3), -1, d - 1, 1, oak[3]);
    }
    band(...point(4, v + d, z), 1, 20, 1, glow);
    if (i % 2 === 0) block(4, v, z, 2, 2, 9, steel);
    band(...point(4, v, z + 9), -1, d, 2, oak[2]);
  }
  for (const u of [14, 74, 144, 207]) planter(u, 13, H, 8);
  planter(12, 57, H, 10);
  planter(211, 43, H, 6);
  planter(13, 173, 0, 9);
  planter(206, 93, 0, 10);
  planter(67, 178, 0, 7);
  for (const u of [48, 118, 176]) foliage(...point(u, deck, H), 5);

  // Service platforms and intake grilles.
  block(-24, 141, -10, 18, 42, 10, steel);
  block(W + 6, 126, -10, 18, 38, 10, steel);

  // Dusty beams taper from the upper panes towards the oak boards.
  if (!night) {
    for (const v of [42, 106, 143]) {
      const [x, y] = point(0, v, 95);
      for (let j = 0; j < 92; j++) {
        ctx.globalAlpha = 0.32 * (1 - j / 92);
        rect(x + j * 0.8, y + j, 14, 1, glow);
        rect(x + j * 0.8 + 17, y + j - 5, 6, 1, glow);
      }
    }
    ctx.globalAlpha = 1;
  }

  // Cache the foreground tree separately to preserve depth sorting.
  const tree = document.createElement("canvas");
  tree.width = 48;
  tree.height = 60;
  ctx = tree.getContext("2d");
  rect(21, 18, 6, 32, oak[0]);
  rect(22, 18, 2, 30, oak[2]);
  for (let i = 0; i < 11; i++) {
    rect(23 - i, 39 - i, 3, 4, oak[1]);
    rect(24 + i, 34 - i, 3, 4, oak[0]);
  }
  foliage(13, 27, 9);
  foliage(34, 22, 10);
  foliage(22, 15, 11);
  foliage(24, 26, 8);
  return tree;
}
