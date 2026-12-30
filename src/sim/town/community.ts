import { move, prepareRoutes, route, stepPrepareRoutes, type Walker, walker } from "./navigation";
import { footbridge, landings, type Point, point, spawn, type World } from "./world";

export const workPost = point(-2.76, -1.57);
export const posts = [
  { role: "maker", home: spawn, face: "up" },
  { role: "scholar", home: point(-3.9, 1.1), face: "down" },
  { role: "operator", home: workPost, face: "left" },
  { role: "researcher", home: point(4.9, -0.81), face: "left" },
  { role: "lockkeeper", home: point(-15.58, -2.73), face: "left" },
  { role: "patcher", home: point(7.89, 5.21), face: "left" },
  { role: "scholar_notes", home: point(-14.52, 7.42), face: "left" },
] as const satisfies readonly { role: string; home: Point; face: Walker["face"] }[];

// Follow the eastern brook to the outlet, circle the mill and cross to the locks.
export const patrol = [
  posts[1].home,
  point(-4.04, -0.36),
  point(1.24, -1.23),
  point(4.3, -1.38),
  point(6.31, -5.58),
  point(9.81, -3.47),
  point(11.87, footbridge.z),
  point(7.67, footbridge.z),
  point(4.46, 5.24),
  point(2.5, 7.8),
  point(2.5, 11.7),
  point(9.5, 11.6),
  point(12.9, 13.5),
  point(19.96, 15.84),
  point(20.26, 5.125),
  point(11.87, footbridge.z),
  point(7.67, footbridge.z),
  landings[19],
  point(-1.25, 6.66),
  point(-3.85, 3.23),
  point(-14.5, 6.7),
  point(-14.7, -1.3),
  point(-14.32, 3.28),
  point(-3.85, 3.23),
];

// The patrol and its obstacles do not move. Join the safe, pulled legs
// once so a pass through an intermediate stop cannot flash the idle cel.
const circuits = new WeakMap<World, Point[]>();

export function isPatrolWarm(world: World): boolean {
  return circuits.has(world);
}

export function preparePatrol(world: World) {
  const cached = circuits.get(world);
  if (cached) return cached;
  prepareRoutes(world);
  const loop: Point[] = [];
  let from = posts[1].home;
  for (let i = 1; i <= patrol.length; i++) {
    const leg = route(world, from, patrol[i % patrol.length]!);
    if (!leg.length) throw Error(`Disconnected patrol waypoint ${i}`);
    loop.push(...leg);
    from = leg[leg.length - 1]!;
  }
  circuits.set(world, loop);
  return loop;
}

/**
 * Incrementally warm unique landmark distance fields & patrol circuit legs in <= 8ms idle slices
 * so entering the town never stalls the main thread while route() remains available on demand.
 */
export function warmPatrolIdle(world: World): () => void {
  if (circuits.has(world)) return () => {};
  let cancelled = false;
  let idleHandle: number | null = null;
  let timerHandle: ReturnType<typeof setTimeout> | null = null;
  let legIndex = 1;
  let from = posts[1].home;
  const loop: Point[] = [];
  const g = globalThis as typeof globalThis & {
    requestIdleCallback?: (
      cb: (deadline?: { timeRemaining?: () => number; didTimeout?: boolean }) => void,
      opts?: { timeout: number },
    ) => number;
    cancelIdleCallback?: (handle: number) => void;
  };
  const now = typeof performance !== "undefined" ? () => performance.now() : () => Date.now();

  const scheduleNext = () => {
    if (cancelled || circuits.has(world)) return;
    if (typeof g.requestIdleCallback === "function") {
      idleHandle = g.requestIdleCallback(step, { timeout: 1800 });
    } else {
      timerHandle = setTimeout(() => step(), 24);
    }
  };

  const step = (deadline?: { timeRemaining?: () => number; didTimeout?: boolean }) => {
    idleHandle = null;
    timerHandle = null;
    if (cancelled || circuits.has(world)) return;
    const rem = deadline?.timeRemaining?.();
    const timedOut = Boolean(deadline?.didTimeout);
    if (!timedOut && rem !== undefined && rem < 1.8) {
      scheduleNext();
      return;
    }
    const totalBudget = timedOut ? 2.5 : rem !== undefined ? Math.min(7, Math.max(2, rem - 0.8)) : 6;
    const sliceStart = now();
    if (!stepPrepareRoutes(world, totalBudget)) {
      scheduleNext();
      return;
    }
    while (legIndex <= patrol.length) {
      if (now() - sliceStart >= totalBudget) {
        scheduleNext();
        return;
      }
      const leg = route(world, from, patrol[legIndex % patrol.length]!);
      if (!leg.length) throw Error(`Disconnected patrol waypoint ${legIndex}`);
      loop.push(...leg);
      from = leg[leg.length - 1]!;
      legIndex++;
    }
    circuits.set(world, loop);
  };

  scheduleNext();
  return () => {
    cancelled = true;
    if (idleHandle !== null) {
      g.cancelIdleCallback?.(idleHandle);
      idleHandle = null;
    }
    if (timerHandle !== null) {
      clearTimeout(timerHandle);
      timerHandle = null;
    }
  };
}

export function community() {
  const residents: Walker[] = posts.map(({ home, face }) => ({ ...walker(home), face }));
  return { residents, time: 0, crystals: new Uint8Array(16).fill(1), hover: null as Point | null };
}
export type Community = ReturnType<typeof community>;
export function advance(world: World, state: Community, dt: number, x: number, y: number, reduced = false) {
  if (!dt) return;
  move(world, state.residents[0]!, dt, x, y);
  if (reduced) return;
  state.time += dt;
  const circuit = circuits.get(world);
  if (!circuit) return;
  const scholar = state.residents[1]!;
  if (scholar.path.length < 2) scholar.path.push(...circuit);
  move(world, scholar, dt, 0, 0, 57);
}
