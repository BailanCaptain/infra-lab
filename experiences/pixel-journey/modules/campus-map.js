// Geometry is in the workshop's 1536 × 1024 art coordinates. A foot position
// has a floor as well as (x, y). The stairs cross the aisle to the CRT in projection.
const upper = "upper";
const lower = "lower";
const stairs = "stairs";
const point = (x, y, floor) => ({ x, y, floor });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function station(act, shortName, place, rect, pin, stop) {
  const [left, top, right, bottom] = rect;
  return {
    act,
    shortName,
    place,
    rect,
    floor: act <= 3 ? upper : lower,
    actLabel: "第" + "一二三四五六七八"[act - 1] + "幕",
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    labelX: pin[0],
    labelY: pin[1],
    labelBelow: act === 4 || act === 7 || act === 8,
    watchX: stop[0],
    watchY: stop[1],
  };
}

export const ZONES = [
  station(1, "分词与嵌入", "二层东翼", [1091, 361, 1257, 530], [1222, 364], [1055, 479]),
  station(2, "注意力与 MoE", "二层中翼", [868, 296, 1067, 430], [967, 289], [876, 413]),
  station(3, "投影与采样", "二层西翼", [721, 179, 868, 337], [796, 172], [653, 326]),
  station(4, "首词与流式", "一层西梯", [277, 553, 434, 668], [322, 648], [449, 588]),
  station(5, "分页 KV 块池", "一层中庭", [529, 537, 848, 739], [618, 532], [710, 571]),
  station(6, "达芬奇 AI Core", "一层东翼", [906, 667, 1065, 802], [975, 663], [875, 659]),
  station(7, "PD 分离超算", "一层机房", [735, 731, 943, 899], [847, 902], [713, 770]),
  station(8, "显存塔与 NOC", "一层主控席", [480, 650, 682, 825], [591, 832], [593, 692]),
];

// Optional visits have no chapter or act number. Only the links leave the workshop.
// Keep the player and teaching data out of the map. A negative signal id
// selects the small animated surface on the corresponding downstairs device.
function discovery(id, name, place, signal, stop, rect, pin) {
  const [left, top, right, bottom] = rect;
  return {
    id,
    name,
    place,
    signal,
    floor: lower,
    rect,
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    watchX: stop[0],
    watchY: stop[1],
    labelX: pin[0],
    labelY: pin[1],
  };
}

export const DISCOVERIES = [
  discovery("request", "推理基础", "楼梯下 · 请求终端", -1, [418, 464], [445, 311, 633, 456], [538, 296]),
  discovery("network", "网络通信", "一层北侧 · 配线架", -2, [749, 427], [716, 212, 954, 436], [836, 205]),
  discovery(
    "hardware",
    "显存与带宽",
    "一层东侧 · 硬件检修台",
    -3,
    [984, 505],
    [1013, 358, 1236, 548],
    [1127, 348],
  ),
  discovery(
    "benchmark",
    "性能压测",
    "一层东侧 · 性能机柜",
    -4,
    [1112, 576],
    [1144, 549, 1293, 698],
    [1241, 540],
  ),
];

const stopOf = (z) => point(z.watchX, z.watchY, z.floor);
const [a1, a2, a3, a4, a5, a6, a7, a8] = ZONES.map(stopOf);
const [crt, network, bench, benchmark] = DISCOVERIES.map(stopOf);
export const SPAWN_POINT = point(1174, 548, upper);
export const LANDING = point(534, 301, upper);
export const FOOT = point(336, 573, lower);

const lanes = [];
const links = new Map();
function connect(a, b, cost) {
  if (!links.has(a)) links.set(a, []);
  links.get(a).push({ to: b, cost });
}

// A lane covers a whole open patch, not just its centreline. Cut-outs between
// lanes leave the posts, equipment feet, tree planter and glass unwalkable.
function lane(radius, ...points) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    const length = distance(a, b);
    const floor = a.floor === b.floor ? a.floor : stairs;
    lanes.push({ a, b, radius, floor, length });
    connect(a, b, length);
    connect(b, a, length);
  }
}
const up = (x, y) => point(x, y, upper);
const down = (x, y) => point(x, y, lower);
// Pass in front of the two stools and the pot on the mezzanine.
lane(10, SPAWN_POINT, up(1132, 543), up(1090, 528), a1, up(1020, 467), a2);
lane(11, a2, up(731, 356), up(691, 347), a3, up(628, 320), up(581, 300), LANDING);
lane(17, LANDING, point(511, 331, stairs), point(415, 454, stairs), point(355, 539, stairs), FOOT);

const west = down(381, 578),
  tree = down(480, 529),
  atrium = down(553, 575);
const westDoor = down(463, 481),
  rear = down(677, 431),
  aisle = down(707, 495);
const east = down(877, 578),
  junction = down(894, 484),
  eastDoor = down(1023, 605);
const front = down(682, 735),
  corner = down(857, 703);
lane(12, FOOT, west, a4, down(487, 624), down(545, 676), a8, front, a7);
lane(24, a4, tree, westDoor, crt, down(369, 502), west);
lane(12, a4, down(508, 589), atrium, down(608, 548), down(646, 538), a5);
lane(13, a5, down(751, 592), down(795, 613), down(855, 635), a6, corner, down(771, 746), a7);
lane(23, tree, down(509, 555), atrium);

// The gallery below the stairs has independent depth. A second aisle between
// each pair of columns leaves room to approach from either side.
lane(24, westDoor, down(545, 476), down(594, 445), rear, network, junction, bench);
lane(33, rear, aisle, a5);
lane(34, network, aisle, down(817, 520), east, junction);
lane(31, east, down(963, 563), bench, down(1087, 556), eastDoor);
lane(20, a6, down(906, 621), east);
lane(17, eastDoor, benchmark, down(1192, 561), down(1294, 605));
lane(14, a6, down(903, 675), down(912, 704), down(892, 736), corner);

function projection(x, y, r) {
  const dx = r.b.x - r.a.x,
    dy = r.b.y - r.a.y;
  const t = Math.max(0, Math.min(1, ((x - r.a.x) * dx + (y - r.a.y) * dy) / (r.length * r.length)));
  const px = r.a.x + t * dx,
    py = r.a.y + t * dy;
  return { x: px, y: py, t, d2: (x - px) ** 2 + (y - py) ** 2, lane: r };
}

function closest(x, y, floor) {
  let best;
  for (const r of lanes) {
    if (floor && floor !== r.floor) continue;
    const p = projection(x, y, r);
    if (!best || p.d2 < best.d2) best = p;
  }
  return best;
}

export function isWalkablePoint(x, y, floor) {
  for (const r of lanes) {
    if ((!floor || r.floor === floor) && projection(x, y, r).d2 <= r.radius * r.radius) return true;
  }
  return false;
}

function walkTo(x, y, floor) {
  const p = closest(x, y, floor);
  if (p.d2 <= p.lane.radius ** 2) return point(x, y, p.lane.floor);
  return point(Math.round(p.x), Math.round(p.y), p.lane.floor);
}

function clearSegment(a, b) {
  if (a.floor !== b.floor) return false;
  // Only smooth through the interior of lanes. The two-pixel margin covers
  // the half-interval between tests, even at an acute corner of a machine.
  const steps = Math.ceil(distance(a, b) / 4);
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps,
      x = a.x + (b.x - a.x) * t,
      y = a.y + (b.y - a.y) * t;
    if (!lanes.some((r) => r.floor === a.floor && projection(x, y, r).d2 <= (r.radius - 2) ** 2))
      return false;
  }
  return true;
}

// Attach either end of a trip to the lane it occupies, then remove only
// visible same-floor bends. Crossing the stair always keeps both landings.
export function findPath(sx, sy, ex, ey, fromFloor, toFloor) {
  const start = walkTo(sx, sy, fromFloor);
  const end = walkTo(ex, ey, toFloor);
  if (clearSegment(start, end)) return [end];
  const first = closest(sx, sy, start.floor).lane;
  const last = closest(end.x, end.y, end.floor).lane;
  const remaining = new Set(links.keys());
  const cost = new Map([
    [first.a, distance(start, first.a)],
    [first.b, distance(start, first.b)],
  ]);
  const previous = new Map();
  while (remaining.size) {
    let best,
      min = Infinity;
    for (const n of remaining) {
      const d = cost.get(n);
      if (d < min) {
        min = d;
        best = n;
      }
    }
    if (!best) return [];
    remaining.delete(best);
    for (const edge of links.get(best)) {
      const next = min + edge.cost;
      if (next < (cost.get(edge.to) ?? Infinity)) {
        cost.set(edge.to, next);
        previous.set(edge.to, best);
      }
    }
  }
  const total = (n) => cost.get(n) + distance(n, end);
  const path = [end];
  for (let node = total(last.a) < total(last.b) ? last.a : last.b; node; node = previous.get(node)) {
    if (distance(node, path[0]) > 0.01 || node.floor !== path[0].floor) path.unshift(node);
  }
  path.unshift(start);
  for (let i = 1; i < path.length - 1; ) {
    if (clearSegment(path[i - 1], path[i + 1])) path.splice(i, 1);
    else i++;
  }
  path.shift();
  if (path.length > 1 && distance(path[0], start) < 0.01) path.shift();
  return path;
}

// Stair transitions are possible only at the actual ends. The floor is never
// recomputed from a projected position while crossing under a stair tread.
export function move(hero, dx, dy) {
  const { x, y, floor } = hero;
  const next = point(x + dx, y + dy, floor);
  const landing = floor === lower ? FOOT : LANDING;
  const climbing = floor === lower ? dy < 0 && dx >= 0 : dy > 0 && dx <= 0;
  if (floor !== stairs && distance(hero, landing) < 12 && climbing) {
    const offset = floor === lower ? 1 : -1;
    return point(landing.x + offset, landing.y - offset, stairs);
  }
  if (floor === stairs) {
    const ux = FOOT.x - LANDING.x,
      uy = FOOT.y - LANDING.y;
    const t = ((next.x - LANDING.x) * ux + (next.y - LANDING.y) * uy) / (ux * ux + uy * uy);
    if (t <= 0) return LANDING;
    if (t >= 1) return FOOT;
    return point(LANDING.x + t * ux, LANDING.y + t * uy, stairs);
  }
  if (isWalkablePoint(next.x, next.y, floor)) return next;
  // Slide parallel to the boundary rather than getting caught on a corner.
  const p = closest(next.x, next.y, floor);
  const f = Math.min(1, p.lane.radius / Math.sqrt(p.d2));
  return point(p.x + (next.x - p.x) * f, p.y + (next.y - p.y) * f, floor);
}

export function belowDeck(hero, open) {
  if (hero.floor !== lower) return false;
  const edge = Math.max(530 - (hero.x - 455) * 0.32, hero.x * 0.415 + 193);
  return hero.y < edge + (open ? 15 : 0);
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

function targetAt(x, y, inside) {
  const candidates = inside ? [...DISCOVERIES, ...ZONES.slice(3)] : ZONES;
  const atFeet = candidates.find((z) => Math.hypot(x - z.watchX, y - z.watchY) < 23);
  if (atFeet) return atFeet;
  for (const z of candidates) {
    const [l, t, r, b] = z.rect;
    if (x < l || x > r || y < t || y > b) continue;
    if (z.act === 5 && (y > x * 0.36 + 455 || y < x * 0.38 + 275)) continue;
    if (z.act === 6 && x < 951 && y > 757) continue;
    if (z.act === 8 && x > 536 && y < 701) continue;
    return z;
  }
}

// Use the visible layer when clicking a floor. The back aisle is hidden by
// the mezzanine in overview; walking in from the west reveals it naturally.
function destination(x, y, inside) {
  if (inside) return walkTo(x, y, lower);
  const stair = closest(x, y, stairs);
  if (stair.d2 < 28 ** 2) return walkTo(x, y, stairs);
  const deck = closest(x, y, upper);
  if (deck.d2 < 75 ** 2) return walkTo(x, y, upper);
  return walkTo(x, y, lower);
}

function miniScale(w, h) {
  const s = Math.min((w - 12) / 1270, (h - 10) / 998);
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
  ctx.drawImage(room, 0, 0);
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
    getZoneByAct: (act) => ZONES[act - 1],
    getNearestZone,
    targetAt,
    destination,
    drawMinimap,
    minimapPointToWorld,
  };
}
