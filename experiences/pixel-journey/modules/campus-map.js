import { equipment, floorUV, posts, project } from "./workshop-layout.js";
import { roomSprites } from "./workshop-sprites.js";

// The scene uses a native pixel grid. Only the public map, pins and route
// overlay use the outer 1536 × 1024 coordinates. Height is never inferred
// from a screen position once the technician has started moving.
const upper = "upper";
const lower = "lower";
const stairs = "stairs";
const point = (x, y, floor) => ({ x: x * 2, y: (y + 16) * 2, floor });
const local = ({ x, y }) => ({ x: x / 2, y: y / 2 - 16 });
const deck = (u, v) => point(...project(u, v, 96), upper);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// The three gallery instruments share one upper-deck painting.
const upperBounds = { 1: [115, 111, 577, 110], 2: [107, 94, 472, 74], 3: [73, 92, 411, 28] };
function station(id, name, place, stop, pin, signal) {
  const act = typeof id === "number" ? id : null;
  const sprite = id === "request" ? "crt" : id === "benchmark" ? "spool" : id;
  const [width, height, left, top] = upperBounds[id] ?? roomSprites[sprite].slice(2);
  const corner = point(left, top);
  const marker = point(...pin);
  return {
    ...(act
      ? { act, shortName: name, actLabel: "第" + "一二三四五六七八"[act - 1] + "幕" }
      : { id, name, signal }),
    place,
    floor: stop.floor,
    watchX: stop.x,
    watchY: stop.y,
    rect: [corner.x, corner.y, corner.x + width * 2, corner.y + height * 2],
    x: corner.x + width,
    y: corner.y + height,
    labelX: marker.x,
    labelY: marker.y,
  };
}

const ground = (x, y) => point(x, y, lower);
export const ZONES = [
  {
    ...station(1, "分词与嵌入", "二层东翼", deck(195, -165), [621, 121]),
    // The controls are on the right-hand rack, clear of the hanging vine.
    controls: point(...project(193, -197, 121)),
  },
  station(2, "注意力与 MoE", "二层中翼", deck(46, -166), [518, 90]),
  station(3, "投影与采样", "二层西翼", deck(-16, -167), [444, 37]),
  station(4, "首词与流式", "一层西梯", ground(139, 335), [96, 234]),
  station(5, "分页 KV 块池", "一层中庭", ground(237, 410), [181, 322]),
  station(6, "达芬奇 AI Core", "一层东翼", ground(289, 424), [350, 361]),
  station(7, "PD 分离超算", "一层机房", ground(464, 420), [537, 343]),
  station(8, "显存塔与 NOC", "一层主控席", ground(591, 397), [664, 290]),
];

export const DISCOVERIES = [
  station("request", "推理基础", "楼梯下 · 请求终端", ground(315, 202), [294, 134], -1),
  station("network", "网络通信", "一层北侧 · 配线架", ground(376, 247), [397, 144], -2),
  station("hardware", "显存与带宽", "一层东侧 · 硬件检修台", ground(555, 335), [562, 234], -3),
  station("benchmark", "性能压测", "一层东侧 · 性能机柜", ground(411, 323), [453, 221], -4),
];

export const SPAWN_POINT = deck(68, -168);
const approach = deck(-84, -168);
export const LANDING = deck(-84, -148);
export const FOOT = ground(296, 322);
const stairLength = 264;
// A flight, a level 40-unit landing with a rounded right turn, and a
// shorter flight. Drawing, route planning and key input use the same curve.
export function stairPoint(s) {
  if (s <= 0) return LANDING;
  if (s >= stairLength) return FOOT;
  let uvz;
  if (s < 128) uvz = [-84, -148 + s, 96 - s * 0.5];
  else if (s < 136) uvz = [-84, s - 148, 32];
  else if (s < 160) {
    const t = (s - 136) / 24;
    uvz = [-84 + 12 * t * t, -12 * (1 - t) * (1 - t), 32];
  } else if (s < 168) uvz = [s - 232, 0, 32];
  else if (s < 232) uvz = [s - 232, 0, (232 - s) * 0.5];
  else uvz = [(s - 232) * 0.8125, -(s - 232) * 0.1875, 0];
  return point(...project(...uvz), stairs);
}

// The projected y coordinate is strictly increasing even through the bend.
export function stairPosition(hero) {
  const y = hero.y / 2 - 16;
  if (y < 228) return Math.max(0, y - 100);
  if (y < 248) return 128 + 2 * (y - 228);
  if (y < 312) return 168 + y - 248;
  return Math.min(stairLength, 232 + 3.2 * (y - 312));
}

const bends = [0, 128, 136, 140, 144, 148, 152, 156, 160, 168, 232, stairLength];
function stairRoute(from, to) {
  const stops = bends.filter((s) => s > Math.min(from, to) && s < Math.max(from, to));
  if (to < from) stops.reverse();
  return [...stops, to].map(stairPoint);
}
function nearestStair(x, y) {
  let best,
    min = Infinity,
    a = LANDING;
  for (let i = 1; i < bends.length; i++) {
    const b = stairPoint(bends[i]),
      dx = b.x - a.x,
      dy = b.y - a.y;
    const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
    const d = (x - a.x - dx * t) ** 2 + (y - a.y - dy * t) ** 2;
    if (d < min) {
      min = d;
      best = bends[i - 1] + t * (bends[i] - bends[i - 1]);
    }
    a = b;
  }
  return { s: best, d2: min };
}

// Keep clearance around *feet*, not around the large projected silhouettes
// of cabinets. The free space under the upper flight is a real walkable aisle.
const obstacles = [
  ...Object.values(equipment).map(([u, v, w, d]) => [u - 6, v - 6, u + w + 6, v + d + 6]),
  ...posts.map(([u, v]) => [u - 10, v - 10, u + 10, v + 10]),
  [-111, -24, 5, 25],
  // The stair stringer meets the column at v = -60. Overlap by a pixel
  // to avoid offering an unreachable slit as a destination.
  [-110, -61, -61, -17],
];
function onDeck(x, y) {
  const [u, v] = floorUV(x, y, 96);
  return u >= -94 && u <= 260 && v >= -186 && (v <= -153 || (u >= -94 && u <= -74 && v <= -148));
}

function inGallery(x, y, open = false) {
  return x >= 200 && y < Math.min(355, 275 + Math.max(0, x - 273) * 0.4) + (open ? 8 : 0);
}
export function belowDeck(hero, open = false) {
  return hero.floor === lower && inGallery(hero.x / 2, hero.y / 2 - 16, open);
}
function openFloor(x, y, main = false) {
  if (x < 27 || y < 154 || x > 735 || y > 450 || (main && inGallery(x, y))) return false;
  const [u, v] = floorUV(x, y);
  if (u < -164 || v < -188) return false;
  if ((x - 24) ** 2 + ((y - 332) * 1.8) ** 2 < 22 ** 2) return false;
  for (const bounds of obstacles) {
    // A tangent leg stays on the padded boundary despite interpolation noise.
    if (u > bounds[0] + 1e-7 && v > bounds[1] + 1e-7 && u < bounds[2] - 1e-7 && v < bounds[3] - 1e-7)
      return false;
  }
  return true;
}
export function isWalkablePoint(x, y, floor) {
  if (floor === stairs) return nearestStair(x, y).d2 < 28 ** 2;
  const px = x / 2,
    py = y / 2 - 16;
  return (
    (floor !== lower && onDeck(px, py)) ||
    (floor !== upper && openFloor(px, py)) ||
    (!floor && nearestStair(x, y).d2 < 28 ** 2)
  );
}
function floorDestination(x, y) {
  if (openFloor(x, y)) return ground(x, y);
  for (let r = 2; r <= 80; r += 2) {
    for (let i = 0; i < 24; i++) {
      const a = x + r * Math.cos((i * Math.PI) / 12),
        b = y + r * Math.sin((i * Math.PI) / 12);
      if (openFloor(a, b)) return ground(a, b);
    }
  }
}
// Intersect the whole segment with each footprint in floor coordinates.
// Sampling only at the grid vertices can clip even a one-pixel corner.
function clearLine(a, b, main) {
  if (!openFloor(b.x, b.y, main)) return false;
  const [u, v] = floorUV(a.x, a.y),
    dx = b.x - a.x,
    dy = b.y - a.y;
  const du = dy + 0.5 * dx,
    dv = dy - 0.5 * dx;
  for (const [left, back, right, front] of obstacles) {
    if (
      Math.max(u, u + du) <= left ||
      Math.min(u, u + du) >= right ||
      Math.max(v, v + dv) <= back ||
      Math.min(v, v + dv) >= front
    )
      continue;
    const enterU = du ? ((du > 0 ? left : right) - u) / du : 0;
    const exitU = du ? ((du > 0 ? right : left) - u) / du : 1;
    const enterV = dv ? ((dv > 0 ? back : front) - v) / dv : 0;
    const exitV = dv ? ((dv > 0 ? front : back) - v) / dv : 1;
    if (Math.max(0, enterU, enterV) < Math.min(1, exitU, exitV)) return false;
  }
  if (Math.min(a.x, b.x) < 46) {
    const lengthSq = dx * dx + dy * dy * 3.24;
    const t = lengthSq ? clamp(((24 - a.x) * dx + (332 - a.y) * dy * 3.24) / lengthSq, 0, 1) : 0;
    if ((a.x + t * dx - 24) ** 2 + ((a.y + t * dy - 332) * 1.8) ** 2 < 22 ** 2) return false;
  }
  if (main && dx)
    for (const x of [200, 273, 473]) {
      const t = (x - a.x) / dx;
      if (t > 0 && t < 1 && inGallery(x, a.y + dy * t)) return false;
    }
  return true;
}

// A* is evaluated only for blocked click routes. Line-of-sight smoothing
// removes grid jitter. Main-line trips never open or fetch the rear gallery.
function floorRoute(start, end, main = !belowDeck(start) && !belowDeck(end)) {
  const a = local(start),
    b = local(end);
  if (clearLine(a, b, main)) return [end];
  const spacing = 6,
    heap = [],
    cost = new Map(),
    settled = new Set();
  function add(x, y, prev, length) {
    const key = x + 1024 * y;
    if ((cost.get(key) ?? Infinity) <= length) return;
    const next = { x, y, key, prev, length, rank: length + Math.hypot(b.x - x, b.y - y) };
    if (!clearLine(prev || a, next, main)) return;
    cost.set(key, length);
    let i = heap.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].rank <= next.rank) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = next;
  }
  function pop() {
    const best = heap[0],
      last = heap.pop();
    if (heap.length) {
      let i = 0;
      while (2 * i + 1 < heap.length) {
        let j = 2 * i + 1;
        if (j + 1 < heap.length && heap[j + 1].rank < heap[j].rank) j++;
        if (last.rank <= heap[j].rank) break;
        heap[i] = heap[j];
        i = j;
      }
      heap[i] = last;
    }
    return best;
  }
  const sx = Math.round(a.x / spacing) * spacing,
    sy = Math.round(a.y / spacing) * spacing;
  for (let x = sx - spacing; x <= sx + spacing; x += spacing)
    for (let y = sy - spacing; y <= sy + spacing; y += spacing) {
      add(x, y, null, Math.hypot(a.x - x, a.y - y));
    }
  while (heap.length) {
    const p = pop();
    if (settled.has(p.key)) continue;
    settled.add(p.key);
    if (distance(p, b) < 2 * spacing && clearLine(p, b, main)) {
      const chain = [b];
      for (let node = p; node; node = node.prev) chain.push(node);
      chain.push(a);
      chain.reverse();
      const path = [];
      for (let i = 0; i < chain.length - 1; ) {
        let k = chain.length - 1;
        while (k > i + 1 && !clearLine(chain[i], chain[k], main)) k--;
        path.push(ground(chain[k].x, chain[k].y));
        i = k;
      }
      return path;
    }
    for (let dx = -spacing; dx <= spacing; dx += spacing)
      for (let dy = -spacing; dy <= spacing; dy += spacing) {
        const x = p.x + dx,
          y = p.y + dy;
        if (settled.has(x + 1024 * y) || !openFloor(x, y, main)) continue;
        add(x, y, p, p.length + Math.hypot(dx, dy));
      }
  }
  // The aisle boundary is a loading preference, never a physical wall.
  // A free walk behind the last cabinet can only leave via that aisle.
  return main ? floorRoute(start, end, false) : [];
}

function deckRoute(a, b) {
  const left = a.x / 2,
    right = b.x / 2;
  const [u, v] = floorUV(left, a.y / 2 - 16, 96),
    [u2, v2] = floorUV(right, b.y / 2 - 16, 96);
  if ((v > -153 && u2 > -74) || (v2 > -153 && u > -74)) return [approach, b];
  return [b];
}

export function findPath(sx, sy, ex, ey, fromFloor, toFloor) {
  fromFloor ??= isWalkablePoint(sx, sy, upper) ? upper : lower;
  toFloor ??= isWalkablePoint(ex, ey, upper) ? upper : lower;
  const a = { x: sx, y: sy, floor: fromFloor },
    b = { x: ex, y: ey, floor: toFloor };
  if (fromFloor === toFloor) {
    if (fromFloor === lower) return floorRoute(a, b);
    if (fromFloor === upper) return deckRoute(a, b);
    return stairRoute(stairPosition(a), stairPosition(b));
  }
  const path = [];
  if (fromFloor === upper) path.push(...deckRoute(a, LANDING));
  if (fromFloor === lower) {
    const toFoot = floorRoute(a, FOOT);
    if (!toFoot.length) return [];
    path.push(...toFoot);
  }
  const pos = (p) => (p.floor === upper ? 0 : p.floor === lower ? stairLength : stairPosition(p));
  path.push(...stairRoute(pos(a), pos(b)));
  if (toFloor === upper) path.push(...deckRoute(LANDING, b));
  if (toFloor === lower) {
    const away = floorRoute(FOOT, b);
    if (!away.length) return [];
    path.push(...away);
  }
  return path;
}
function towards(a, b, amount) {
  const d = distance(a, b);
  if (d <= amount) return b;
  return { x: a.x + ((b.x - a.x) * amount) / d, y: a.y + ((b.y - a.y) * amount) / d, floor: a.floor };
}
export function atFoot(p) {
  return p.floor === lower && Math.abs(p.x - FOOT.x) < 44 && Math.abs(p.y - FOOT.y) < 28;
}
// Hold down to descend both flights. Walking north at their foot always goes
// underneath. Only a deliberate left turn at the landing starts a climb.
export function move(hero, dx, dy) {
  const { x, y } = local(hero),
    amount = Math.hypot(dx, dy);
  if (!amount) return hero;
  if (hero.floor === stairs) {
    const s = stairPosition(hero);
    const stride = s < 128 || (s >= 168 && s < 232) ? 0.36 : 0.52;
    return stairPoint(s + Math.sign(dy || dx) * stride * amount);
  }
  if (hero.floor === upper) {
    const [u, v] = floorUV(x, y, 96);
    if (dy > 0 && dx <= 0 && u <= -78) {
      const q = towards(hero, LANDING, amount);
      return q === LANDING ? stairPoint(0.01) : q;
    }
    if (v > -153) {
      return towards(hero, approach, amount);
    }
    if (dy < 0 && !dx && u <= -78) return deck(u, Math.max(-186, v - amount * 0.45));
    return deck(
      clamp(u + Math.sign(dx || -dy) * amount * 0.45, -84, 260),
      v + clamp(-168 - v, -amount * 0.32, amount * 0.32),
    );
  }
  if (atFoot(hero) && dx < 0 && !dy) {
    const q = towards(hero, FOOT, amount);
    return q === FOOT ? stairPoint(stairLength - 0.01) : q;
  }
  if (dy < 0 && !dx && y <= 217 && y >= 201 && x >= 291 && x <= 322) {
    const desk = DISCOVERIES[0],
      goal = ground(desk.watchX * 0.5, desk.watchY * 0.5 - 16);
    if (clearLine({ x, y }, local(goal))) return towards(hero, goal, amount);
  }
  const vx = dx * 0.5,
    vy = dy * 0.5;
  if (openFloor(x + vx, y + vy)) return ground(x + vx, y + vy);
  // Slide along the isometric edge when a straight key meets a corner.
  const slides =
    dx && dy
      ? [
          [vx, 0],
          [0, vy],
        ]
      : dx
        ? [
            [vx * 0.7, Math.abs(vx) * 0.45],
            [vx * 0.7, -Math.abs(vx) * 0.45],
          ]
        : [
            [Math.abs(vy) * 0.9, vy * 0.4],
            [-Math.abs(vy) * 0.9, vy * 0.4],
          ];
  for (const [mx, my] of slides) if (openFloor(x + mx, y + my)) return ground(x + mx, y + my);
  return hero;
}
function getNearestZone(x, y, floor) {
  let zone,
    d = Infinity;
  for (const z of ZONES) {
    if (floor && floor !== z.floor) continue;
    const delta = (x - z.watchX) ** 2 + (y - z.watchY) ** 2;
    if (delta < d) {
      zone = z;
      d = delta;
    }
  }
  return zone;
}

const allDevices = [...ZONES, ...DISCOVERIES];
const downstairs = [...DISCOVERIES, ...ZONES.slice(3)];
function targetAt(x, y, inside) {
  const candidates = inside ? downstairs : allDevices;
  for (const z of candidates) {
    const [l, t, r, b] = z.rect;
    if (x < l || x > r || y < t || y > b) continue;
    if (z.floor === lower) {
      // The front of a downstairs machine is clickable in the full view.
      // Leave the overhanging deck, steps and their railings to navigation.
      if (!inside && z.id) {
        const px = x * 0.5,
          py = y * 0.5 - 16;
        if (px > 305 && py <= px * 0.5 - 49) continue;
        if (z.id === "request" && px + py < 469) continue;
      }
      const [u, v, w, d] = equipment[z.act ?? z.id];
      const [a, c] = floorUV(x / 2, y / 2 - 16);
      if (a > u + w + 1 || c > v + d + 1 || y < t + Math.abs(x - z.x) * 0.32) continue;
    }
    if (z.act === 3 && x < 850 && y > 240) continue;
    return z;
  }
}
// An explicit click on the steps finishes the trip to the other landing.
// In the cutaway the opening leads to the floor beneath the same projection.
function destination(x, y, inside, hero) {
  const near = nearestStair(x, y);
  if (near.d2 < 34 ** 2 && (!inside || near.s > 128)) {
    return hero.floor === lower || (hero.floor === stairs && near.s < stairPosition(hero)) ? approach : FOOT;
  }
  const a = x / 2,
    b = y / 2 - 16;
  if (!inside && onDeck(a, b)) return point(a, b, upper);
  return floorDestination(a, b);
}
function miniScale(w, h) {
  const s = Math.min((w - 12) / 1536, (h - 10) / 1024);
  return { s, x: w / 2 - 768 * s, y: h / 2 - 512 * s };
}

function drawMinimap(ctx, w, h, hero, active, inside, style, room) {
  if (!room) return;
  const tr = miniScale(w, h);
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.translate(tr.x, tr.y);
  ctx.scale(tr.s, tr.s);
  ctx.fillStyle = style.backdrop;
  ctx.fillRect(-tr.x / tr.s, -tr.y / tr.s, w / tr.s, h / tr.s);
  ctx.drawImage(room, 0, 0, 1536, 1024);
  function dot(x, y, r, color, stroke) {
    ctx.beginPath();
    ctx.arc(x, y, r / tr.s, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5 / tr.s;
    ctx.stroke();
  }
  for (const z of inside ? [...DISCOVERIES, ...ZONES.slice(3)] : ZONES) {
    const current = z.act === active || !z.act;
    dot(z.watchX, z.watchY, current ? 4 : 3, current ? style.pin : style.ink, style.paper);
  }
  dot(hero.x, hero.y, 4.6, style.hero, style.deep);
  ctx.restore();
}

function minimapPointToWorld(x, y, w, h) {
  const tr = miniScale(w, h);
  return { x: (x - tr.x) / tr.s, y: (y - tr.y) / tr.s };
}

export function registerCampusMap(PJ) {
  PJ.CampusMap = {
    ZONES,
    DISCOVERIES,
    SPAWN_POINT,
    FOOT,
    LANDING,
    findPath,
    isWalkablePoint,
    move,
    belowDeck,
    atFoot,
    stairPoint,
    stairPosition,
    getZoneByAct: (act) => ZONES[act - 1],
    getNearestZone,
    targetAt,
    destination,
    drawMinimap,
    minimapPointToWorld,
  };
}
