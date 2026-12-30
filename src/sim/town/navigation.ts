import { type ActId, districtAt } from "./districts";
import {
  at,
  COLS,
  east,
  index,
  type Point,
  parkLandings,
  ROWS,
  sweepRadius as radius,
  south,
  spawn,
  TILE,
  UNIT,
  type World,
  walkable,
} from "./world";

export const walkSpeed = 1.7 * UNIT;
const count = COLS * ROWS;
// Searches are synchronous. Only the caller's list of immutable waypoints escapes this workspace.
const via = new Int32Array(count),
  cost = new Float64Array(count),
  score = new Float64Array(count);
const heap = new Int32Array(count + 1),
  slot = new Int32Array(count),
  seen = new Int32Array(count);
const chain = new Int32Array(count);
// Cache only grid centres we actually route across. Most of the mountain
// and the bay are blocked and never need individual Point objects.
const centres = new Array<Point>(count);
const centre = (id: number) => (centres[id] ??= at(id % COLS, Math.floor(id / COLS)));
let generation = 0,
  size = 0;

interface Network {
  offset: Uint32Array;
  fields: Float32Array[];
  paths: Map<number, Uint8Array>;
  edges: Uint8Array | null;
  open: Int32Array | null;
  openCount: number;
  roots: number[];
  builtCount: number;
}
const landmarks = new WeakMap<World, Network>();
const actWorlds = new WeakMap<World, Map<ActId, World>>();
const pivots = [spawn, ...Object.values(parkLandings)];

// Cache a restricted World per maxUnlockedAct so route(), clearSegment(), pull(),
// and landmark distance fields all naturally avoid locked Acts (e.g., #22 -> #23 at Act 6).
function resolveWorld(world: World, maxUnlockedAct?: ActId): World {
  if (maxUnlockedAct === undefined || maxUnlockedAct >= 8) return world;
  let byAct = actWorlds.get(world);
  if (!byAct) {
    byAct = new Map<ActId, World>();
    actWorlds.set(world, byAct);
  }
  const cached = byAct.get(maxUnlockedAct);
  if (cached) return cached;

  const blocked = new Uint8Array(world.blocked);
  const half = (TILE * 0.48) / UNIT;
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const id = index(x, y);
      if (blocked[id]) continue;
      const p = at(x, y);
      const ex = east(p);
      const sz = south(p);
      if (
        districtAt(ex, sz) > maxUnlockedAct ||
        districtAt(ex - half, sz - half) > maxUnlockedAct ||
        districtAt(ex + half, sz - half) > maxUnlockedAct ||
        districtAt(ex - half, sz + half) > maxUnlockedAct ||
        districtAt(ex + half, sz + half) > maxUnlockedAct
      ) {
        blocked[id] = 1;
      }
    }
  }
  const restricted: World = { ...world, blocked };
  byAct.set(maxUnlockedAct, restricted);
  return restricted;
}

// Bits 0–3 are unit-cost edges. The remaining four cost sqrt(2). Use the
// same no-corner-cut rule for landmark distances and point-to-point A*.
const delta = [-1, 1, -COLS, COLS, -COLS - 1, -COLS + 1, COLS - 1, COLS + 1];
const firstExit = (mask: number) => 31 - Math.clz32(mask & -mask);
function exits(wall: Uint8Array, id: number) {
  const w = wall[id - 1] === 0,
    e = wall[id + 1] === 0,
    n = wall[id - COLS] === 0,
    s = wall[id + COLS] === 0;
  let mask = Number(w) | (Number(e) << 1) | (Number(n) << 2) | (Number(s) << 3);
  if (w && n && !wall[id - COLS - 1]) mask |= 16;
  if (e && n && !wall[id - COLS + 1]) mask |= 32;
  if (w && s && !wall[id + COLS - 1]) mask |= 64;
  if (e && s && !wall[id + COLS + 1]) mask |= 128;
  return mask;
}

// Pass only integer grid indices and the kind of edge. Passing the fractional
// distance across this hot call boundary boxes a number for each neighbour.
function push(
  id: number,
  parent: number,
  diagonal: boolean,
  goal: number,
  net: Network,
  first?: Float32Array,
  second?: Float32Array,
) {
  if (seen[id] === -generation) return;
  const distance = parent < 0 ? 0 : cost[parent]! + (diagonal ? Math.SQRT2 : 1);
  if (seen[id] === generation && cost[id]! <= distance) return;
  const dx = Math.abs((id % COLS) - (goal % COLS)),
    dy = Math.abs(Math.floor(id / COLS) - Math.floor(goal / COLS));
  let bound = Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
  if (first && second) {
    const to = net.offset[goal]!,
      from = net.offset[id]!;
    const d0 = Math.abs(first[to]! - first[from]!);
    const d1 = Math.abs(second[to]! - second[from]!);
    if (d0 > bound && d0 < Infinity) bound = d0;
    if (d1 > bound && d1 < Infinity) bound = d1;
  }
  // Prefer progress towards the goal when paths have nearly equal cost.
  const f = distance + bound * 1.0001;
  let i = seen[id] === generation ? slot[id]! : ++size;
  seen[id] = generation;
  via[id] = parent;
  cost[id] = distance;
  score[id] = f;
  while (i > 1) {
    const other = heap[i >> 1]!;
    if (score[other]! <= f) break;
    heap[i] = other;
    slot[other] = i;
    i >>= 1;
  }
  heap[i] = id;
  slot[id] = i;
}

function pop() {
  const first = heap[1]!,
    last = heap[size--]!;
  seen[first] = -generation;
  let i = 1;
  while (2 * i <= size) {
    let child = 2 * i;
    if (child < size && score[heap[child + 1]!]! < score[heap[child]!]!) child++;
    const other = heap[child]!;
    if (score[last]! <= score[other]!) break;
    heap[i] = other;
    slot[other] = i;
    i = child;
  }
  heap[i] = last;
  slot[last] = i;
  return first;
}

// Sweep a boot-sized square through each intersected column. Clipping the segment
// to the expanded column checks both sides of a diagonal, including rail corners.
export function clearSegment(world: World, a: Point, b: Point, maxUnlockedAct?: ActId) {
  const active = resolveWorld(world, maxUnlockedAct);
  if (a.x > b.x) return clearSegment(active, b, a);
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const left = Math.floor((a.x - radius) / TILE),
    right = Math.floor((b.x + radius) / TILE);
  for (let x = left; x <= right; x++) {
    const start = dx ? Math.max(0, (x * TILE - radius - a.x) / dx) : 0;
    const end = dx ? Math.min(1, ((x + 1) * TILE + radius - a.x) / dx) : 1;
    const lo = Math.floor((a.y + dy * (dy < 0 ? end : start) - radius) / TILE);
    const hi = Math.floor((a.y + dy * (dy < 0 ? start : end) + radius) / TILE);
    for (let y = lo; y <= hi; y++) if (!walkable(active, x, y)) return false;
  }
  return true;
}

function pull(world: World, from: Point, start: number, goal: number, out: Point[], backwards: boolean) {
  let n = 0,
    written = 0;
  if (backwards) {
    for (let id = start; id !== goal; id = via[id]!) chain[n++] = via[id]!;
    for (let i = 0, j = n - 1; i < j; i++, j--) {
      const id = chain[i]!;
      chain[i] = chain[j]!;
      chain[j] = id;
    }
  } else for (let id = goal; id !== start; id = via[id]!) chain[n++] = id;
  let anchor = from;
  // A click may interrupt a manual slide part-way through the starting tile.
  if (!clearSegment(world, anchor, centre(chain[n - 1]!))) {
    anchor = centre(start);
    out[written++] = anchor;
  }
  chain[n] = start;
  while (n > 0) {
    // A straight run of already validated grid edges needs no repeated
    // clearance sweeps. Keep every tile after the first turn available
    // for diagonal shortcuts. A non-centred start still needs full checks.
    const dir = chain[n - 1]! - chain[n]!;
    let straight = 1;
    if (anchor !== from || (from.x === centre(start).x && from.y === centre(start).y))
      while (straight < n && chain[n - straight - 1] === chain[n - straight]! + dir) straight++;
    // Exponential lookahead avoids repeatedly sweeping the same long corridor.
    let step = 1,
      far = n;
    while (step < far) {
      const next = Math.min(far, step * 2);
      if (next > straight && !clearSegment(world, anchor, centre(chain[n - next]!))) {
        far = next - 1;
        break;
      }
      step = next;
    }
    while (step < far) {
      const mid = (step + far + 1) >> 1;
      if (mid <= straight || clearSegment(world, anchor, centre(chain[n - mid]!))) step = mid;
      else far = mid - 1;
    }
    n -= step;
    anchor = centre(chain[n]!);
    out[written++] = anchor;
  }
  out.length = written;
}

// The landmark pass already found a shortest walk to every reachable tile.
// Reuse those predecessor steps in either direction for the first click after
// arriving at a court. If a gate closes, reject the chain and run A* instead.
function follow(world: World, net: Network, tree: Uint8Array, id: number, root: number) {
  while (id !== root) {
    const edge = tree[net.offset[id]!]! - 1;
    if (edge < 0) return false;
    const parent = id - delta[edge]!;
    if (!(exits(world.blocked, parent) & (1 << edge))) return false;
    via[id] = parent;
    id = parent;
  }
  return true;
}

export function route(
  world: World,
  from: Point,
  to: Point,
  out: Point[] = [],
  maxUnlockedAct?: ActId,
): Point[] {
  const active = resolveWorld(world, maxUnlockedAct);
  const sx = Math.floor(from.x / TILE),
    sy = Math.floor(from.y / TILE),
    tx = Math.floor(to.x / TILE),
    ty = Math.floor(to.y / TILE);
  if (!walkable(active, tx, ty) || !walkable(active, sx, sy)) {
    out.length = 0;
    return out;
  }
  const start = index(sx, sy),
    goal = index(tx, ty);
  if (start === goal || clearSegment(active, from, centre(goal))) {
    out[0] = centre(goal);
    out.length = 1;
    return out;
  }
  // Search towards the end with whatever landmark distance fields are already warmed.
  // Octile distance remains 100% admissible before idle warmup finishes, avoiding ~90ms
  // synchronous Dijkstra stalls on cold first walk or signpost distance queries.
  const net = initNetwork(active);
  const { fields, offset, paths } = net;
  const origin = paths.get(start),
    tree = origin ?? paths.get(goal);
  if (tree && follow(active, net, tree, origin ? goal : start, origin ? start : goal)) {
    pull(active, from, start, goal, out, !origin);
    return out;
  }
  const u = offset[start]!,
    v = offset[goal]!;
  let left = Infinity,
    right = Infinity;
  for (const field of fields) {
    left = Math.min(left, field[u]!);
    right = Math.min(right, field[v]!);
  }
  const backwards = fields.length > 0 && left < right;
  const a = backwards ? goal : start,
    b = backwards ? start : goal;
  let first = fields[0],
    next = fields[0];
  let best = -Infinity,
    second = -Infinity;
  for (const field of fields) {
    // Prefer a nearby pivot when two bounds match. This bias affects
    // selection only. The search uses the actual distance differences.
    const bound = field[offset[a]!]! - 1.001 * field[offset[b]!]!;
    if (bound > best) {
      next = first;
      second = best;
      best = bound;
      first = field;
    } else if (bound > second) {
      second = bound;
      next = field;
    }
  }
  const reached = search(active, a, b, net, first, next);
  if (reached) pull(active, from, start, goal, out, backwards);
  else out.length = 0;
  return out;
}

// All edges are either straight or diagonal. Each edge type inserts
// destinations in increasing order, so a two-way merge is sufficient
// to build exact distances from a landmark without a heap per cell.
function measure(edges: Uint8Array, start: number) {
  // The scratch buffers are otherwise used by the point-to-point search.
  const straight = heap,
    diagonal = chain,
    incoming = slot;
  let u = 0,
    v = 0,
    units = 1,
    diagonals = 0;
  straight[0] = start;
  cost.fill(Infinity);
  cost[start] = 0;
  while (u < units || v < diagonals) {
    const direct = v === diagonals || (u < units && cost[straight[u]!]! <= cost[diagonal[v]!]!);
    const id = direct ? straight[u++]! : diagonal[v++]!;
    // A shorter straight arrival can overtake a queued diagonal.
    if (!direct && incoming[id]! <= 4) continue;
    for (let mask = edges[id]!; mask; mask &= mask - 1) {
      const edge = firstExit(mask);
      const next = id + delta[edge]!;
      const d = cost[id]! + (edge < 4 ? 1 : Math.SQRT2);
      if (d >= cost[next]!) continue;
      cost[next] = d;
      incoming[next] = edge + 1;
      if (edge < 4) straight[units++] = next;
      else diagonal[diagonals++] = next;
    }
  }
  return incoming;
}

function initNetwork(world: World): Network {
  let net = landmarks.get(world);
  if (net) return net;
  const offset = new Uint32Array(count);
  const edges = new Uint8Array(count);
  const openList = via;
  let n = 1;
  for (let i = 0; i < count; i++)
    if (!world.blocked[i]) {
      edges[i] = exits(world.blocked, i);
      offset[i] = n;
      openList[n++] = i;
    }
  const open = new Int32Array(n);
  open.set(openList.subarray(0, n));
  // Deduplicate pivot grid cells so shared cells never run redundant Dijkstras.
  const seenRoots = new Set<number>();
  const roots: number[] = [];
  for (const p of pivots) {
    const x = Math.floor(p.x / TILE),
      y = Math.floor(p.y / TILE);
    if (!walkable(world, x, y)) continue;
    const root = index(x, y);
    if (seenRoots.has(root)) continue;
    seenRoots.add(root);
    roots.push(root);
  }
  net = {
    offset,
    fields: [],
    paths: new Map<number, Uint8Array>(),
    edges,
    open,
    openCount: n,
    roots,
    builtCount: 0,
  };
  landmarks.set(world, net);
  return net;
}

function buildNextRoot(net: Network): void {
  const root = net.roots[net.builtCount++]!;
  const incoming = measure(net.edges!, root);
  const n = net.openCount;
  const open = net.open!;
  const tree = new Uint8Array(n);
  const field = new Float32Array(n);
  field[0] = Infinity;
  for (let i = 1; i < n; i++) {
    const id = open[i]!;
    field[i] = cost[id]!;
    if (id !== root && field[i] !== Infinity) tree[i] = incoming[id]!;
  }
  net.paths.set(root, tree);
  net.fields.push(field);
  if (net.builtCount >= net.roots.length) {
    net.edges = null;
    net.open = null;
  }
}

/**
 * Incrementally warm landmark distance fields within a millisecond frame budget so
 * idle startup never triggers a synchronous ~200-300ms main-thread stall.
 */
export function stepPrepareRoutes(world: World, budgetMs = 8): boolean {
  const net = initNetwork(world);
  if (net.builtCount >= net.roots.length) return true;
  const now = typeof performance !== "undefined" ? () => performance.now() : () => Date.now();
  const start = now();
  do {
    buildNextRoot(net);
  } while (net.builtCount < net.roots.length && now() - start < budgetMs);
  return net.builtCount >= net.roots.length;
}

// Store distances for unique landings and the starting point only over
// walkable terrain. Offset zero is the sentinel for a wall.
export function prepareRoutes(world: World) {
  const net = initNetwork(world);
  while (net.builtCount < net.roots.length) buildNextRoot(net);
  return net;
}

function search(
  world: World,
  start: number,
  goal: number,
  net: Network,
  first?: Float32Array,
  second?: Float32Array,
) {
  if (++generation === 0x7fffffff) {
    seen.fill(0);
    generation = 1;
  }
  size = 0;
  push(start, -1, false, goal, net, first, second);
  // The outermost cells of this map are all blocked.
  const wall = world.blocked;
  while (size) {
    const id = pop();
    if (id === goal) return true;
    for (let mask = exits(wall, id); mask; mask &= mask - 1) {
      const edge = firstExit(mask);
      push(id + delta[edge]!, id, edge >= 4, goal, net, first, second);
    }
  }
  return false;
}

// Move the same square used by string pulling, one axis at a time.
// Clamp against the first blocked row/column instead of radially ejecting
// from a corner: a round ejector could leave an illegal start for the next click.
export function slide(world: World, p: Point, dx: number, dy: number) {
  const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / radius);
  for (let i = 0; i < steps; i++) {
    for (let axis = 0; axis < 2; axis++) {
      const delta = (axis ? dy : dx) / steps;
      if (!delta) continue;
      const end = (axis ? p.y : p.x) + delta;
      const cross = axis ? p.x : p.y;
      const edge = Math.floor((end + Math.sign(delta) * radius) / TILE);
      let allowed = end;
      for (let j = Math.floor((cross - radius) / TILE); j <= Math.floor((cross + radius) / TILE); j++) {
        if (axis ? walkable(world, j, edge) : walkable(world, edge, j)) continue;
        allowed = delta > 0 ? edge * TILE - radius - 1e-7 : (edge + 1) * TILE + radius + 1e-7;
        break;
      }
      if (axis) p.y = allowed;
      else p.x = allowed;
    }
  }
}

export type Walker = Point & {
  face: "left" | "right" | "up" | "down";
  stride: number;
  walking: boolean;
  path: Point[];
};
export function walker(p: Point): Walker {
  return { ...p, face: "down", stride: 0, walking: false, path: [] };
}

export function move(world: World, person: Walker, seconds: number, dx = 0, dy = 0, speed = walkSpeed) {
  const { x, y } = person;
  const manual = !!(dx || dy);
  let budget = seconds * speed;
  let travelled = 0;
  if (manual) {
    person.path.length = 0;
    const len = Math.hypot(dx, dy);
    slide(world, person, (dx / len) * budget, (dy / len) * budget);
    travelled = Math.hypot(person.x - x, person.y - y);
  } else
    while (person.path.length && budget > 0) {
      const target = person.path[0]!;
      const ax = target.x - person.x,
        ay = target.y - person.y,
        dist = Math.hypot(ax, ay);
      // A frame can straddle a turn. Advance the gait by the length of
      // the route actually covered, including the part before the corner.
      travelled += Math.min(dist, budget);
      if (dist <= budget) {
        person.x = target.x;
        person.y = target.y;
        person.path.shift();
        budget -= dist;
      } else {
        person.x += (ax * budget) / dist;
        person.y += (ay * budget) / dist;
        break;
      }
    }
  dx = person.x - x;
  dy = person.y - y;
  person.walking = travelled > 0.01;
  if (person.walking) {
    person.stride += travelled;
    const horizontal = dx < 0 ? "left" : "right",
      vertical = dy < 0 ? "up" : "down";
    // Keep the previous valid facing on diagonal A* edges. A reversal
    // always changes direction, even when it occurs inside the dead band.
    if (Math.abs(dx) > Math.abs(dy) * 1.25) person.face = horizontal;
    else if (Math.abs(dy) > Math.abs(dx) * 1.25) person.face = vertical;
    else if (person.face !== horizontal && person.face !== vertical)
      person.face = Math.abs(dx) >= Math.abs(dy) ? horizontal : vertical;
  }
  // Reduced motion may sleep on the arrival frame, with no subsequent tick.
  if (!manual && !person.path.length) person.walking = false;
  if (!person.walking) person.stride = 0;
}
