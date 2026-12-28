import { chapterAt } from "../../content/town/course";
import type { ActId, HeroTelemetry } from "../../sim/town/districts";
import { walkDistanceMetres } from "../../sim/town/signposts";
import type { WaypointId } from "../../sim/town/waypoints";
import { east, type Point, parkLandings, south, type World } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";

export const MAINLINE_ARRIVAL_METRES = 3.8;
export type TownClockState = "boot" | "active" | "idle";

export interface DiscreteHeroSnapshot {
  readonly act: ActId;
  readonly nearPierId: WaypointId | null;
  readonly nearbyChapter: number;
  readonly nearMainTarget: boolean;
}

export function nearestChapterAt(worldPoint: Point): number {
  let best = 1;
  let bestDist = Infinity;
  for (let ch = 1; ch <= 40; ch++) {
    const landing = parkLandings[ch];
    if (!landing) continue;
    const d = Math.hypot(landing.x - worldPoint.x, landing.y - worldPoint.y);
    if (d < bestDist) {
      bestDist = d;
      best = ch;
    }
  }
  return best;
}

export function isNearChapterLanding(
  worldPoint: Point,
  chapter: number,
  radiusM = MAINLINE_ARRIVAL_METRES,
): boolean {
  const landing = parkLandings[chapter];
  if (!landing) return false;
  return Math.hypot(east(worldPoint) - east(landing), south(worldPoint) - south(landing)) <= radiusM;
}

const distanceCacheByWorld = new WeakMap<World, Map<string, number>>();
const MAX_DISTANCE_CACHE_ENTRIES = 128;

/**
 * Memoized walkable distance query quantized to 0.5 m hero cells so hovering signposts
 * or tracking a waypoint never runs repeated A* searches every animation frame.
 */
export function cachedWalkDistanceMetres(
  world: World | null | undefined,
  from: Point,
  to: Point,
  maxUnlockedAct?: ActId,
): number {
  if (!world) return walkDistanceMetres(null, from, to, maxUnlockedAct);
  let cache = distanceCacheByWorld.get(world);
  if (!cache) {
    cache = new Map();
    distanceCacheByWorld.set(world, cache);
  }
  const key = `${Math.round(east(from) * 2)},${Math.round(south(from) * 2)}|${Math.round(to.x)},${Math.round(to.y)}|${maxUnlockedAct ?? 0}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const dist = walkDistanceMetres(world, from, to, maxUnlockedAct);
  if (cache.size >= MAX_DISTANCE_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, dist);
  return dist;
}

function cellKeyFor(x: number, z: number): string {
  return `${Math.round(x * 2)},${Math.round(z * 2)}`;
}

export interface TownLiveStore {
  getTelemetry(): HeroTelemetry;
  getHeroPath(): readonly Point[];
  getView(): View | null;
  getDiscrete(): DiscreteHeroSnapshot;
  getHeroCellKey(): string;
  getHzText(): string;
  getClockState(): TownClockState;
  setTelemetry(next: HeroTelemetry, path?: readonly Point[]): void;
  setView(next: View | null): void;
  setFastTravelChapter(chapter: number | null): void;
  setMainTargetChapter(chapter: number): void;
  setHz(hz: number): void;
  subscribeTelemetry(fn: () => void): () => void;
  subscribeView(fn: () => void): () => void;
  subscribeDiscrete(fn: () => void): () => void;
  subscribeCell(fn: () => void): () => void;
  subscribeHz(fn: () => void): () => void;
}

export function createTownLiveStore(
  initialTelemetry: HeroTelemetry,
  initialMainTarget: number,
): TownLiveStore {
  let telemetry = initialTelemetry;
  let heroPath: readonly Point[] = [];
  let view: View | null = null;
  let fastTravelChapter: number | null = null;
  let mainTargetChapter = initialMainTarget;
  let heroCellKey = cellKeyFor(initialTelemetry.x, initialTelemetry.z);
  let hzText = "0.0";
  let clockState: TownClockState = "boot";

  const computeDiscrete = (): DiscreteHeroSnapshot => ({
    act: telemetry.act,
    nearPierId: telemetry.nearPierId,
    nearbyChapter: fastTravelChapter ?? nearestChapterAt(telemetry.worldPoint),
    nearMainTarget: isNearChapterLanding(telemetry.worldPoint, mainTargetChapter),
  });

  let discrete: DiscreteHeroSnapshot = computeDiscrete();

  const telemetryListeners = new Set<() => void>();
  const viewListeners = new Set<() => void>();
  const discreteListeners = new Set<() => void>();
  const cellListeners = new Set<() => void>();
  const hzListeners = new Set<() => void>();

  const emit = (listeners: Set<() => void>) => {
    for (const fn of listeners) fn();
  };

  const syncDiscrete = () => {
    const next = computeDiscrete();
    if (
      next.act === discrete.act &&
      next.nearPierId === discrete.nearPierId &&
      next.nearbyChapter === discrete.nearbyChapter &&
      next.nearMainTarget === discrete.nearMainTarget
    ) {
      return;
    }
    discrete = next;
    emit(discreteListeners);
  };

  return {
    getTelemetry: () => telemetry,
    getHeroPath: () => heroPath,
    getView: () => view,
    getDiscrete: () => discrete,
    getHeroCellKey: () => heroCellKey,
    getHzText: () => hzText,
    getClockState: () => clockState,

    setTelemetry(next, path) {
      telemetry = next;
      if (path !== undefined) {
        heroPath = path.length === 0 && heroPath.length === 0 ? heroPath : path;
      }
      if (fastTravelChapter !== null && (next.walking || chapterAt(fastTravelChapter).act !== next.act)) {
        fastTravelChapter = null;
      }
      emit(telemetryListeners);
      const nextCell = cellKeyFor(next.x, next.z);
      if (nextCell !== heroCellKey) {
        heroCellKey = nextCell;
        emit(cellListeners);
      }
      syncDiscrete();
    },

    setView(next) {
      if (
        next &&
        view &&
        Math.abs(view.x - next.x) < 0.5 &&
        Math.abs(view.y - next.y) < 0.5 &&
        view.w === next.w &&
        view.h === next.h &&
        Math.abs(view.z - next.z) < 0.002
      ) {
        return;
      }
      view = next ? { ...next } : null;
      emit(viewListeners);
    },

    setFastTravelChapter(chapter) {
      if (fastTravelChapter === chapter) return;
      fastTravelChapter = chapter;
      syncDiscrete();
    },

    setMainTargetChapter(chapter) {
      if (mainTargetChapter === chapter) return;
      mainTargetChapter = chapter;
      syncDiscrete();
    },

    setHz(hz) {
      const next = hz.toFixed(1);
      const nextClockState: TownClockState =
        hz > 0.05 ? "active" : clockState === "active" ? "idle" : clockState;
      if (next === hzText && nextClockState === clockState) return;
      hzText = next;
      clockState = nextClockState;
      emit(hzListeners);
    },

    subscribeTelemetry(fn) {
      telemetryListeners.add(fn);
      return () => telemetryListeners.delete(fn);
    },
    subscribeView(fn) {
      viewListeners.add(fn);
      return () => viewListeners.delete(fn);
    },
    subscribeDiscrete(fn) {
      discreteListeners.add(fn);
      return () => discreteListeners.delete(fn);
    },
    subscribeCell(fn) {
      cellListeners.add(fn);
      return () => cellListeners.delete(fn);
    },
    subscribeHz(fn) {
      hzListeners.add(fn);
      return () => hzListeners.delete(fn);
    },
  };
}
