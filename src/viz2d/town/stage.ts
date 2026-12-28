import { advance, community, warmPatrolIdle } from "../../sim/town/community";
import { blockAt, mechanismTime, poolState, type Study } from "../../sim/town/demonstration";
import {
  type ActId,
  type DistrictBannerSignal,
  DistrictTracker,
  districtAt,
  districtAtPoint,
  type HeroTelemetry,
} from "../../sim/town/districts";
import { route } from "../../sim/town/navigation";
import type { GuildPavilionId } from "../../sim/town/pavilions";
import { nearestSignpost } from "../../sim/town/signposts";
import { nearestWaypoint, snapToWalkable, type WaypointId } from "../../sim/town/waypoints";
import {
  east,
  index,
  makeWorld,
  type Point,
  parkLandings,
  parkViews,
  pickFloor,
  point,
  projected,
  south,
  TILE,
  walkable,
} from "../../sim/town/world";
import type { StageScriptResolver } from "./actors/stageActors";
import type { ArtSource } from "./atlas";
import { Camera, type Distance, type EnclaveFrameTarget, type SafeInsets } from "./camera";
import { type Backend, canvas2d } from "./canvas2d";
import { frameClock } from "./clock";
import { FerryRideController, type FerryRidePose } from "./ferry";
import {
  type NpcReactionMode,
  type NpcVisualAnchor,
  nearestNpcStation,
  pickNpcStationAt,
} from "./npcStations";
import { emoteAt, stations } from "./poses";
import { hostAt, inspect, type Probe } from "./probe";
import { pickSignpostAt } from "./signposts";
import { pickFerryPierAt, pickGuildPavilionAt } from "./villageProps";
import { webgl } from "./webgl";

type Tier = "L0" | "L1" | "L2" | "L3";
export interface TownStatus {
  mode: Distance;
  paused: boolean;
  hz: number;
  tier: Tier;
}
export interface TownGuide {
  advance: (dt: number) => boolean;
  read: () => readonly Study[];
  project: (view: Camera["view"], time: number, study?: Study) => void;
  probe: (target: Probe | null, pin: boolean) => void;
  roam: () => void;
  toggle: () => void;
  resolveStageScript?: StageScriptResolver | undefined;
  isPinned?: (() => boolean) | undefined;
  toggleWorldMap?: (() => void) | undefined;
  interactPier?: (() => void) | undefined;
  onPickPavilion?: ((id: GuildPavilionId) => void) | undefined;
  onPickPier?: ((id: WaypointId) => void) | undefined;
  onPickSignpost?: ((id: string) => void) | undefined;
  onHoverSignpost?: ((id: string | null) => void) | undefined;
  onPickNpc?: ((stationId: string) => void) | undefined;
  onHoverNpc?: ((stationId: string | null) => void) | undefined;
  onInteractNearby?: ((stationId: string) => void) | undefined;
  activeNpcId?: (() => string | null) | undefined;
  npcReaction?: ((stationId: string) => NpcReactionMode | undefined) | undefined;
  onTelemetry?: ((telemetry: HeroTelemetry, path: readonly Point[]) => void) | undefined;
  onDistrictBanner?: ((signal: DistrictBannerSignal) => void) | undefined;
  onFerryPose?: ((pose: FerryRidePose | null) => void) | undefined;
  onLockedBoundary?: ((blockedAct: number) => void) | undefined;
}
export interface StageOptions {
  guide?: TownGuide;
  npcAnchors?: readonly NpcVisualAnchor[];
  visitedActs?: readonly number[];
  initialSpawn?: Point;
  initialUnlockedAct?: number;
  initialFreeRoam?: boolean;
  tier: Tier;
  night: boolean;
  recommendedDpr: (tier: Tier) => number;
  onFrame: (ms: number) => Tier;
  onLoss: () => Tier;
  onStatus: (status: TownStatus) => void;
  onAcquireSlot?: () => void;
  onReleaseSlot?: () => void;
  onTouchSlot?: () => void;
}
export function isActBlocked(
  currentAct: number,
  targetAct: number,
  maxUnlockedAct: number,
  freeRoam: boolean,
): boolean {
  return !freeRoam && targetAct > maxUnlockedAct && targetAct > currentAct;
}
export function resolveSelectTarget(
  mode: Distance,
  hero: Point,
  targetPoint?: Point,
): { aim: Point | undefined; track: boolean } {
  if (mode === "overview") return { aim: targetPoint, track: false };
  if (targetPoint === undefined || targetPoint === hero) {
    return { aim: projected(hero), track: true };
  }
  return { aim: targetPoint, track: false };
}
const movement = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

export type StageKeyDisposition =
  | "ignore"
  | "world_map"
  | "toggle_pause"
  | "zoom_overview"
  | "zoom_stroll"
  | "zoom_focus"
  | "interact_nearby"
  | "move"
  | "space_pan";

export function classifyStageKey(input: {
  code: string;
  key: string;
  repeat: boolean;
  isButtonTarget: boolean;
  activeNpcOpen: boolean;
  studyActive: boolean;
}): StageKeyDisposition {
  const { code, key, repeat, isButtonTarget, activeNpcOpen, studyActive } = input;
  if (code === "KeyM") return repeat ? "ignore" : "world_map";
  if (activeNpcOpen) return "ignore";
  if (code === "KeyP") return "toggle_pause";
  if (key === "1") return "zoom_overview";
  if (key === "2") return "zoom_stroll";
  if (key === "3") return "zoom_focus";
  if (code === "KeyE") return repeat ? "ignore" : "interact_nearby";
  if (movement.has(code)) return "move";
  if (code === "Space" && !studyActive && !isButtonTarget) return "space_pan";
  return "ignore";
}

export function mountStage(host: HTMLElement, source: ArtSource, options: StageOptions) {
  const world = makeWorld(),
    state = community(),
    camera = new Camera();

  const guide = options.guide;
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const hero = state.residents[0]!,
    keys = new Set<string>();
  if (options.initialSpawn) {
    const safeSpawn = snapToWalkable(world, options.initialSpawn);
    hero.x = safeSpawn.x;
    hero.y = safeSpawn.y;
  }
  const ferry = new FerryRideController();
  const districtTracker = new DistrictTracker(districtAtPoint(hero), options.visitedActs ?? []);
  let npcAnchors: readonly NpcVisualAnchor[] = options.npcAnchors ?? [];
  let cursor: Point | undefined;
  let hostChapter: number | undefined;
  let hovered: ReturnType<typeof emoteAt> = null;
  let hoveredSignpostId: string | null = null;
  let hoveredNpcId: string | null = null;
  function resolveStationNpcId(station: NonNullable<ReturnType<typeof emoteAt>>): string {
    const matched = npcAnchors.find(
      (a) =>
        a.sprite === station ||
        (station === "gramophone" && (a.sprite === "cat" || a.sprite === "gramophone")),
    );
    return matched?.stationId ?? station;
  }
  let maxUnlockedAct = options.initialUnlockedAct ?? 8;
  let freeRoam = options.initialFreeRoam ?? true;
  let lastLockNotifyMs = -Infinity;
  function notifyLockedBoundary(blockedAct: number) {
    const now = performance.now();
    if (now - lastLockNotifyMs < 1500) return;
    lastLockNotifyMs = now;
    guide?.onLockedBoundary?.(blockedAct);
  }
  let patrolWarmed = false;
  let cancelPatrolWarm: (() => void) | undefined;
  let lastPathLen = -1;
  let lastTelemetry: HeroTelemetry = {
    x: east(hero),
    z: south(hero),
    worldPoint: { x: hero.x, y: hero.y },
    face: hero.face,
    walking: hero.walking,
    act: districtTracker.act,
    nearPierId: nearestWaypoint(east(hero), south(hero))?.id ?? null,
    nearSignpostId: nearestSignpost(east(hero), south(hero))?.id ?? null,
    nearNpcId: nearestNpcStation(east(hero), south(hero), npcAnchors, 2.8)?.stationId ?? null,
  };
  function syncTelemetry(force = false) {
    const hx = east(hero),
      hz = south(hero);
    const act = districtAt(hx, hz);
    const nearPierId = nearestWaypoint(hx, hz)?.id ?? null;
    const nearSignpostId = nearestSignpost(hx, hz)?.id ?? null;
    const nearNpcId = nearestNpcStation(hx, hz, npcAnchors, 2.8)?.stationId ?? null;
    const moved = Math.hypot(hx - lastTelemetry.x, hz - lastTelemetry.z) >= 0.06;
    if (
      !force &&
      !moved &&
      hero.walking === lastTelemetry.walking &&
      hero.face === lastTelemetry.face &&
      act === lastTelemetry.act &&
      nearPierId === lastTelemetry.nearPierId &&
      nearSignpostId === lastTelemetry.nearSignpostId &&
      nearNpcId === lastTelemetry.nearNpcId &&
      hero.path.length === lastPathLen
    ) {
      return;
    }
    lastPathLen = hero.path.length;
    lastTelemetry = {
      x: hx,
      z: hz,
      worldPoint: { x: hero.x, y: hero.y },
      face: hero.face,
      walking: hero.walking,
      act,
      nearPierId,
      nearSignpostId,
      nearNpcId,
    };
    guide?.onTelemetry?.(lastTelemetry, hero.path);
  }
  const compose = (view: Camera["view"], night: boolean, lightweight: boolean) => ({
    state,
    view,
    night,
    lightweight,
    focus: camera.mode === "focus",
    hovered,
    ...(hostChapter === undefined ? {} : { hostChapter }),
    reduced: motion.matches,
    nearPierId: lastTelemetry.nearPierId,
    activeSignpostId: hoveredSignpostId ?? lastTelemetry.nearSignpostId,
    npcAnchors,
    hoveredNpcId,
    activeNpcId: guide?.activeNpcId?.() ?? null,
    ferryRide: ferry.pose(),
    ferryRipples: ferry.activeRipples,
  });
  const lifetime = new AbortController();
  let glLifetime = new AbortController();
  const { signal } = lifetime;
  let { tier, night } = options;
  let paused = false,
    hz = 0,
    disposed = false,
    evicted = false,
    gl: Backend | undefined,
    cpu: Backend | undefined;
  let active: Backend | undefined;
  function resizeBackend() {
    if (evicted || !active) return;
    active.resize(camera.w, camera.h, options.recommendedDpr(active === cpu ? "L3" : tier));
  }
  let drag: { id: number; point: Point } | undefined;
  let hover = -1;
  let spare: Point[] = [];
  let warming = true;
  let tracking = true;

  function setCursor(p?: Point) {
    cursor = p;
    const hit = p && camera.project(p);
    const station = hit ? emoteAt(hit, state.residents) : null;
    const attendant = hit ? hostAt(hit, state.residents)?.chapter : undefined;
    const pav = hit ? pickGuildPavilionAt(hit) : null;
    const pier = hit ? pickFerryPierAt(hit) : null;
    const post = hit ? pickSignpostAt(hit) : null;
    const npcHit = hit ? pickNpcStationAt(hit, npcAnchors, state.residents) : null;
    const nextSign = post?.id ?? null;
    if (nextSign !== hoveredSignpostId) {
      hoveredSignpostId = nextSign;
      guide?.onHoverSignpost?.(nextSign);
    }
    const nextNpc = npcHit?.stationId ?? (station ? resolveStationNpcId(station) : null);
    if (nextNpc !== hoveredNpcId) {
      hoveredNpcId = nextNpc;
      guide?.onHoverNpc?.(nextNpc);
    }
    const interactiveProp = !!(pav || pier || post || npcHit);
    const probeHit =
      hit && !split && !interactiveProp && !station && !attendant
        ? inspect(hit, sceneTime, currentStudy, state.residents)
        : null;
    host.style.cursor = interactiveProp || station || attendant || probeHit ? "pointer" : "";
    const target =
      hit && !station && !attendant && !interactiveProp && !probeHit ? pickFloor(world, hit) : null;
    let cell = -1;
    if (target) {
      const x = Math.floor(target.x / TILE),
        y = Math.floor(target.y / TILE);
      if (walkable(world, x, y)) cell = index(x, y);
    }
    if (cell === hover && station === hovered && hostChapter === attendant) return false;
    hostChapter = attendant;
    hovered = station;
    hover = cell;
    state.hover = cell < 0 ? null : target;
    return true;
  }
  function report() {
    if (!disposed) options.onStatus({ paused, mode: camera.mode, hz, tier });
  }
  function present(backend: Backend) {
    active = backend;
    resizeBackend();
    host.replaceChildren(active.canvas);
    host.dataset.tier = tier;
  }
  let currentStudy: Study | undefined;
  let sceneTime = 0;
  let split = false;
  function render(backend: Backend) {
    const view = camera.view;
    const [a, b] = guide?.read() ?? [];
    split = !!b;
    if (split) {
      // The two crops have a common optical centre and independent time samples.
      const cx = view.x + view.w / (2 * view.z),
        cy = view.y + view.h / (2 * view.z);
      view.w /= 2;
      view.z *= 0.71;
      view.x = cx - view.w / (2 * view.z);
      view.y = cy - view.h / (2 * view.z);
    }
    const scene = (study?: Study) => {
      let panel = view;
      if (a && study && study.chapter !== a.chapter) {
        const origin = parkViews[a.chapter]!,
          target = parkViews[study.chapter]!;
        panel = { ...view, x: view.x + target.x - origin.x, y: view.y + target.y - origin.y };
      }
      const frame = compose(panel, night, tier === "L2" || backend === cpu);
      if (!study) return frame;
      const allocated = study.act === 5 && !study.lesson ? poolState(study) : null;
      const crystals = allocated
        ? state.crystals.map((enabled, i) => enabled * allocated[blockAt[i]!]!)
        : state.crystals;
      return {
        ...frame,
        study,
        state: { ...state, time: mechanismTime(study), crystals },
      };
    };
    const first = scene(a);
    currentStudy = a;
    sceneTime = first.state.time;
    backend.draw(first, b ? scene(b) : undefined);
    guide?.project(view, sceneTime, a);
  }
  function draw() {
    if (!document.hidden && !disposed && !evicted && active) {
      render(active);
      if (!patrolWarmed) {
        patrolWarmed = true;
        cancelPatrolWarm = warmPatrolIdle(world);
      }
    }
  }
  let candidate: Probe | null = null;
  let dwell: Point | undefined;
  let timer: number | undefined;
  function explore(p?: Point) {
    if (!guide) return;
    const next = p && !split ? inspect(camera.project(p), sceneTime, currentStudy, state.residents) : null;
    const same =
      next?.kind === candidate?.kind &&
      next?.chapter === candidate?.chapter &&
      next?.index === candidate?.index;
    // Only dwell reveals a reading. Sweeping across a long deck should
    // not flash a succession of cards. After opening, track the whole rig.
    if (same && (!p || !dwell || Math.hypot(p.x - dwell.x, p.y - dwell.y) <= 6)) return;
    window.clearTimeout(timer);
    candidate = next;
    dwell = next ? p : undefined;
    if (!same) guide.probe(null, false);
    if (next && p)
      timer = window.setTimeout(() => {
        dwell = undefined;
        if (disposed || document.hidden || split) return;
        const hit = inspect(camera.project(p), sceneTime, currentStudy, state.residents);
        if (hit?.kind === next.kind && hit.chapter === next.chapter && hit.index === next.index)
          guide.probe(hit, false);
        else explore(p);
      }, 100);
  }
  const held = (a: string, b: string) => Number(keys.has(a) || keys.has(b));
  function hasPendingCameraGlide() {
    return (
      Math.abs(camera.target.z - camera.z) > 0.0001 ||
      Math.hypot(camera.target.x - camera.x, camera.target.y - camera.y) > 0.02
    );
  }
  function tick(dt: number) {
    if (paused) {
      const { x: cx, y: cy, z: zoom } = camera;
      if (motion.matches) camera.finish();
      const moving = camera.tick(dt);
      if (cursor) {
        const changed = camera.x !== cx || camera.y !== cy || camera.z !== zoom;
        if (changed) setCursor(cursor);
      }
      draw();
      if (!moving) {
        clock.pause(true);
        return false;
      }
      return "settling" as const;
    }
    const npcDialogOpen = Boolean(guide?.activeNpcId?.());
    if (npcDialogOpen) {
      if (keys.size) resetKeys();
      hero.path = [];
      hero.walking = false;
    }
    const x = ferry.active || npcDialogOpen ? 0 : held("KeyD", "ArrowRight") - held("KeyA", "ArrowLeft"),
      y = ferry.active || npcDialogOpen ? 0 : held("KeyS", "ArrowDown") - held("KeyW", "ArrowUp");
    const playing = guide?.advance(dt);
    const wasRiding = ferry.active;
    if (wasRiding) {
      const pose = ferry.tick(dt);
      guide?.onFerryPose?.(pose);
      if (pose) {
        if (pose.mode === "boat") {
          const deckPt = point(pose.x, pose.z);
          hero.x = deckPt.x;
          hero.y = deckPt.y;
          hero.walking = false;
          const cx = Math.cos(pose.yaw),
            cz = Math.sin(pose.yaw);
          hero.face = Math.abs(cx) >= Math.abs(cz) ? (cx >= 0 ? "right" : "left") : cz >= 0 ? "down" : "up";
        }
        camera.select(camera.mode, pose.cameraTarget);
        camera.finish();
      }
      advance(world, state, dt, 0, 0, motion.matches);
    } else {
      const prevX = hero.x;
      const prevY = hero.y;
      const prevAct = districtAtPoint(hero);
      advance(world, state, dt, x, y, motion.matches);
      if (!freeRoam) {
        const nextAct = districtAtPoint(hero);
        if (isActBlocked(prevAct, nextAct, maxUnlockedAct, freeRoam)) {
          hero.x = prevX;
          hero.y = prevY;
          hero.path = [];
          hero.walking = false;
          notifyLockedBoundary(nextAct);
        }
      }
      if (hero.walking && tracking && !drag) camera.follow(projected(hero));
      const banner = districtTracker.update(east(hero), south(hero), dt, performance.now() / 1000);
      if (banner) guide?.onDistrictBanner?.(banner);
    }
    syncTelemetry();
    const { x: cx, y: cy, z: zoom } = camera;
    if (motion.matches) camera.finish();
    const moving = camera.tick(dt);
    // A stationary pointer can cross many world cells during a follow pan.
    // Reproject it on the final settling frame too, without waking the clock.
    if (cursor) {
      const changed = camera.x !== cx || camera.y !== cy || camera.z !== zoom;
      if (changed) setCursor(cursor);
      if (candidate && (changed || candidate.kind === "boat" || candidate.kind === "buoy")) explore(cursor);
    }
    const start = performance.now();
    draw();
    if (active === gl && (tier === "L0" || tier === "L1")) {
      // Shader compilation and the first atlas upload are not recurring frame costs.
      const next = warming ? tier : options.onFrame(performance.now() - start);
      warming = false;
      if (next !== tier) {
        tier = next;
        gl?.setTier?.(next);
        resizeBackend();
        host.dataset.tier = next;
        report();
      }
    }
    if (playing || wasRiding || ferry.active || hero.walking || hero.path.length || x || y) return true;
    return moving ? ("settling" as const) : false;
  }
  const clock = frameClock(
    tick,
    (value) => {
      hz = value;
      report();
    },
    (busy) => (tier === "L2" || active === cpu ? 1000 / (busy ? 30 : 12) : 0),
  );
  function invalidate() {
    if (evicted || disposed) return;
    if (paused) {
      if (!motion.matches && hasPendingCameraGlide()) {
        clock.pause(false);
        clock.wake();
      } else {
        draw();
      }
    } else {
      clock.wake();
    }
  }
  function attachWebGL(existingCanvas?: HTMLCanvasElement): boolean {
    if (disposed || tier === "L3") return false;
    const canvas = existingCanvas ?? document.createElement("canvas");
    let context: WebGL2RenderingContext | null = null;
    try {
      context = canvas.getContext("webgl2", { antialias: false, alpha: false });
    } catch {
      // WebGL-disabled browsers can throw instead of returning a null context.
    }
    if (!context) return false;
    let mounting = true;
    const nextGl = webgl(source, canvas, context, {
      tier,
      npcAnchors,
      npcHooks: {
        hoveredStationId: () => hoveredNpcId,
        ...(guide?.activeNpcId ? { activeStationId: guide.activeNpcId } : {}),
        ...(guide?.npcReaction ? { reactionFor: guide.npcReaction } : {}),
      },
      ...(guide?.resolveStageScript ? { resolveStageScript: guide.resolveStageScript } : {}),
      onAtlasReady: () => {
        if (!mounting && gl && !evicted && !disposed) invalidate();
      },
    });
    mounting = false;
    gl = nextGl;
    if (!existingCanvas) {
      canvas.addEventListener("webglcontextlost", contextLost, { signal: glLifetime.signal });
      canvas.addEventListener("webglcontextrestored", restored, { signal: glLifetime.signal });
    }
    return true;
  }
  function fallback(permanent: boolean) {
    if (disposed) return;
    evicted = false;
    if (permanent) {
      tier = "L3";
      glLifetime.abort();
      const doomed = gl;
      gl = undefined;
      if (doomed && active === doomed) active = undefined;
      doomed?.dispose();
      options.onReleaseSlot?.();
    }
    cpu ??= canvas2d(source);
    present(cpu);
    clock.hide(document.hidden);
    report();
    invalidate();
  }
  function evict() {
    if (disposed || evicted || tier === "L3") return;
    evicted = true;
    resetKeys();
    clock.hide(true);
    // Abort GL event listeners BEFORE gl.dispose(true) so intentional forceContextLoss()
    // during transient pool eviction does not trigger contextLost -> options.onLoss(),
    // and so a pending webglcontextrestored cannot recreate WebGL without onAcquireSlot().
    glLifetime.abort();
    const doomed = gl;
    gl = undefined;
    if (doomed) {
      if (active === doomed) active = undefined;
      doomed.dispose(true);
      doomed.canvas.remove();
    }
  }
  function remountWebGL(): boolean {
    if (disposed || !evicted || tier === "L3" || document.hidden) return false;
    evicted = false;
    glLifetime = new AbortController();
    options.onAcquireSlot?.();
    try {
      if (!attachWebGL()) {
        fallback(true);
        return false;
      }
      warming = true;
      gl!.resize(camera.w, camera.h, options.recommendedDpr(tier));
      render(gl!);
      present(gl!);
      cpu?.dispose();
      cpu = undefined;
      clock.hide(document.hidden);
      report();
      invalidate();
      return true;
    } catch {
      fallback(true);
      return false;
    }
  }
  function ensureActive() {
    if (evicted) remountWebGL();
    else if (gl) options.onTouchSlot?.();
  }
  function contextLost(e: Event) {
    e.preventDefault();
    // The old renderer owns objects from the lost context. Dispose them
    // now, before the restored context can receive stale delete calls.
    gl?.dispose(false);
    gl = undefined;
    fallback(options.onLoss() === "L3");
  }
  function restored(e: Event) {
    if (gl || disposed || evicted || tier === "L3") return;
    const canvas = e.currentTarget as HTMLCanvasElement;
    try {
      if (!attachWebGL(canvas)) {
        fallback(true);
        return;
      }
      warming = true;
      gl!.resize(camera.w, camera.h, options.recommendedDpr(tier));
      render(gl!);
      present(gl!);
      cpu?.dispose();
      cpu = undefined;
      invalidate();
    } catch {
      fallback(true);
    }
  }
  function resize() {
    camera.resize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight));
    if (cursor) setCursor(cursor);
    resizeBackend();
    invalidate();
  }
  function select(mode: Distance, targetPoint?: Point) {
    ensureActive();
    explore();
    setCursor();
    const { aim, track } = resolveSelectTarget(mode, hero, targetPoint);
    tracking = track;
    camera.select(mode, aim);
    if (motion.matches) camera.finish();
    report();
    invalidate();
  }
  function frameEnclave(
    targetPoint: EnclaveFrameTarget,
    preferredMode: Exclude<Distance, "overview"> = "stroll",
  ): boolean {
    ensureActive();
    explore();
    setCursor();
    tracking = false;
    const moved = camera.frameEnclave(targetPoint, preferredMode);
    if (motion.matches) camera.finish();
    report();
    invalidate();
    return moved;
  }
  function resetKeys() {
    explore();
    setCursor();
    keys.clear();
    drag = undefined;
  }
  function pause(value: boolean) {
    paused = value;
    resetKeys();
    if (value && motion.matches) camera.finish();
    clock.pause(value);
    report();
  }
  function teleportHero(target: Point, opts?: { cameraMode?: Distance; suppressBanner?: boolean }) {
    ensureActive();
    if (ferry.active) {
      ferry.cancel();
      guide?.onFerryPose?.(null);
    }
    const safe = snapToWalkable(world, target);
    hero.x = safe.x;
    hero.y = safe.y;
    hero.path = [];
    hero.walking = false;
    tracking = true;
    camera.select(opts?.cameraMode ?? "stroll", projected(hero));
    camera.finish();
    const banner = districtTracker.teleport(
      east(hero),
      south(hero),
      performance.now() / 1000,
      opts?.suppressBanner ?? false,
    );
    syncTelemetry(true);
    if (banner && (banner.previousAct !== null || banner.firstVisit)) {
      guide?.onDistrictBanner?.(banner);
    }
    report();
    invalidate();
  }
  function startFerry(fromId: WaypointId | null, toId: WaypointId) {
    ensureActive();
    hero.path = [];
    hero.walking = false;
    const pose = ferry.start(fromId, toId, {
      reducedMotion: motion.matches,
      onArrive(dest) {
        guide?.onFerryPose?.(null);
        teleportHero(dest.landing, { cameraMode: "stroll" });
      },
    });
    guide?.onFerryPose?.(pose);
    if (pose) {
      camera.select("stroll", pose.cameraTarget);
      camera.finish();
      clock.wake();
    }
  }
  function skipFerry() {
    if (!ferry.active) return;
    ferry.skip();
  }
  function keydown(e: KeyboardEvent) {
    if (
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.isComposing ||
      e.defaultPrevented ||
      document.querySelector('[aria-modal="true"][role="dialog"]')
    )
      return;
    if (
      e.target instanceof HTMLElement &&
      e.target.closest('input,textarea,select,[contenteditable="true"]') &&
      !(e.code === "KeyP" && e.target.matches("input[type=range],input[type=checkbox],select"))
    )
      return;
    if (ferry.active && e.code === "Space") {
      e.preventDefault();
      skipFerry();
      return;
    }
    const activeNpcOpen = Boolean(guide?.activeNpcId?.());
    const studyActive = (guide?.read().length ?? 0) > 0 || Boolean(split);
    const action = classifyStageKey({
      code: e.code,
      key: e.key,
      repeat: e.repeat,
      isButtonTarget: e.target instanceof HTMLButtonElement,
      activeNpcOpen,
      studyActive,
    });
    if (activeNpcOpen && keys.size) resetKeys();
    if (action === "ignore") return;
    if (action === "world_map") {
      e.preventDefault();
      guide?.toggleWorldMap?.();
      return;
    }
    if (action === "toggle_pause") {
      e.preventDefault();
      ensureActive();
      if (!e.repeat) {
        if (guide) guide.toggle();
        else pause(!paused);
      }
      return;
    }
    if (action === "zoom_overview") {
      e.preventDefault();
      guide?.roam();
      select("overview");
      return;
    }
    if (action === "zoom_stroll") {
      e.preventDefault();
      guide?.roam();
      select("stroll");
      return;
    }
    if (action === "zoom_focus") {
      e.preventDefault();
      guide?.roam();
      select("focus", hero);
      return;
    }
    if (action === "interact_nearby") {
      if (lastTelemetry.nearNpcId && guide?.onInteractNearby) {
        e.preventDefault();
        resetKeys();
        hero.path = [];
        hero.walking = false;
        guide.onInteractNearby(lastTelemetry.nearNpcId);
        return;
      }
      if (lastTelemetry.nearPierId) {
        e.preventDefault();
        resetKeys();
        hero.path = [];
        hero.walking = false;
        guide?.interactPier?.();
        return;
      }
      return;
    }
    if (action === "move" || action === "space_pan") {
      e.preventDefault();
      ensureActive();
      if (ferry.active) return;
      if (action === "move") guide?.roam();
      if (paused) return;
      if (action === "move") tracking = true;
      keys.add(e.code);
      setCursor();
      clock.wake();
    }
  }
  const local = (e: MouseEvent): Point => {
    const r = host.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  function walkTo(target: Point) {
    ensureActive();
    if (!freeRoam) {
      const targetAct = districtAtPoint(target);
      const currentAct = districtAtPoint(hero);
      if (isActBlocked(currentAct, targetAct, maxUnlockedAct, freeRoam)) {
        notifyLockedBoundary(targetAct);
        return false;
      }
    }
    const unlockedLimit = freeRoam
      ? undefined
      : (Math.max(1, Math.min(8, Math.trunc(maxUnlockedAct))) as ActId);
    const path = route(world, hero, target, spare, unlockedLimit);
    if (!path.length) return false;
    spare = hero.path;
    hero.path = path;
    tracking = true;
    clock.wake();
    return true;
  }
  function down(e: PointerEvent) {
    e.preventDefault();
    ensureActive();
    const p = local(e);
    host.focus({ preventScroll: true });
    if (split || ferry.active) return;
    if (e.button === 0 && !keys.has("Space") && guide) {
      const proj = camera.project(p);
      const pav = pickGuildPavilionAt(proj);
      if (pav && guide.onPickPavilion) {
        explore();
        guide.onPickPavilion(pav.id);
        return;
      }
      const pier = pickFerryPierAt(proj);
      if (pier && guide.onPickPier) {
        explore();
        guide.onPickPier(pier.id);
        return;
      }
      const post = pickSignpostAt(proj);
      if (post && guide.onPickSignpost) {
        explore();
        guide.onPickSignpost(post.id);
        return;
      }
      const npcHit = pickNpcStationAt(proj, npcAnchors, state.residents);
      if (npcHit) {
        explore();
        resetKeys();
        hero.path = [];
        hero.walking = false;
        if (guide.onPickNpc) {
          guide.onPickNpc(npcHit.stationId);
        } else {
          guide.probe(
            inspect(proj, sceneTime, currentStudy, state.residents) ?? {
              kind: "court",
              chapter: npcHit.chapter,
              index: 0,
              position: proj,
            },
            true,
          );
        }
        return;
      }
      const stationHit = emoteAt(proj, state.residents);
      if (stationHit) {
        explore();
        resetKeys();
        hero.path = [];
        hero.walking = false;
        if (guide.onPickNpc) {
          guide.onPickNpc(resolveStationNpcId(stationHit));
        } else {
          const z = stations[stationHit].zone;
          const ch = typeof z === "number" ? z : 21;
          guide.probe({ kind: "court", chapter: ch, index: 0, position: proj }, true);
        }
        return;
      }
      const target = inspect(proj, sceneTime, currentStudy, state.residents);
      explore();
      guide.probe(target, true);
      if (target) {
        const landing = parkLandings[target.chapter];
        if (landing && !paused && !currentStudy) {
          const distM = Math.hypot(east(hero) - east(landing), south(hero) - south(landing));
          if (distM > 0.8 && distM < 28) {
            walkTo(landing);
            tracking = false;
          }
        }
        return;
      }
    }
    if (e.button === 1 || e.button === 2 || keys.has("Space")) {
      explore();
      setCursor();
      drag = { point: p, id: e.pointerId };
      tracking = false;
      host.setPointerCapture(e.pointerId);
    } else if (e.button === 0) {
      guide?.roam();
      if (paused) return;
      setCursor(e.pointerType === "mouse" ? p : undefined);
      walkTo(state.hover ?? pickFloor(world, camera.project(p)));
    }
    clock.wake();
  }
  function pointer(e: PointerEvent) {
    if (evicted) return;
    const p = local(e);
    if (split) return;
    if (!drag && !keys.size) explore(p);
    if (drag) {
      camera.pan(p.x - drag.point.x, p.y - drag.point.y);
      drag.point = p;
    } else if (paused || keys.size || !setCursor(p)) return;
    invalidate();
  }
  function release(e: PointerEvent) {
    if (drag?.id === e.pointerId) drag = undefined;
  }
  function wheel(e: WheelEvent) {
    e.preventDefault();
    ensureActive();
    const p = local(e);
    if (split) return;
    explore();
    tracking = false;
    camera.wheel(p, e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? camera.h : 1));
    if (motion.matches) camera.finish();
    setCursor(p);
    report();
    invalidate();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    window.clearTimeout(timer);
    cancelPatrolWarm?.();
    cancelPatrolWarm = undefined;
    lifetime.abort();
    glLifetime.abort();
    observer.disconnect();
    clock.dispose();
    gl?.dispose();
    cpu?.dispose();
    gl = undefined;
    cpu = undefined;
    active = undefined;
    host.replaceChildren();
    delete host.dataset.tier;
  }
  const observer = new ResizeObserver(resize);
  try {
    camera.resize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight));
    if (options.initialSpawn) {
      camera.select("stroll", projected(hero));
      camera.finish();
    }
    if (tier !== "L3" && attachWebGL()) {
      present(gl!);
    } else {
      fallback(true);
    }
    window.addEventListener("keydown", keydown, { signal });
    window.addEventListener(
      "keyup",
      (e) => {
        if (keys.delete(e.code)) clock.wake();
      },
      { signal },
    );
    window.addEventListener("blur", resetKeys, { signal });
    window.addEventListener("resize", resize, { signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) resetKeys();
        if (evicted) {
          if (!document.hidden && host.isConnected) remountWebGL();
          return;
        }
        clock.hide(document.hidden);
        if (!document.hidden && paused) draw();
      },
      { signal },
    );
    host.addEventListener("pointerdown", down, { signal });
    host.addEventListener("pointermove", pointer, { signal });
    host.addEventListener("pointerup", release, { signal });
    host.addEventListener("lostpointercapture", release, { signal });
    host.addEventListener(
      "pointerleave",
      () => {
        explore();
        if (setCursor()) clock.wake();
      },
      { signal },
    );
    host.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });
    host.addEventListener("wheel", wheel, { passive: false, signal });
    observer.observe(host);
    motion.addEventListener(
      "change",
      () => {
        if (motion.matches) camera.finish();
        clock.reduce(motion.matches);
      },
      { signal },
    );
    clock.hide(document.hidden);
    clock.reduce(motion.matches);
    syncTelemetry(true);
    report();
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    signal,
    world,
    getTelemetry: () => lastTelemetry,
    getView: () => camera.view,
    bookmark() {
      const { mode, target } = camera;
      const { x, y } = camera.logicalTarget();
      const { z } = target;
      const previousWidth = camera.w,
        follow = tracking;
      return () => {
        explore();
        setCursor();
        tracking = follow;
        camera.aimTo({ x, y, z: (z * camera.w) / previousWidth });
        camera.mode = mode;
        if (motion.matches) camera.finish();
        report();
        invalidate();
      };
    },
    setSafeInsets(insets: SafeInsets) {
      if (!camera.setSafeInsets(insets)) return;
      if (motion.matches) camera.finish();
      invalidate();
    },
    select,
    frameEnclave,
    setNpcAnchors(next: readonly NpcVisualAnchor[]) {
      npcAnchors = next;
      gl?.setNpcAnchors?.(next);
      syncTelemetry(true);
      invalidate();
    },
    walkTo,
    teleportHero,
    startFerry,
    skipFerry,
    invalidate,
    pause,
    dispose,
    setCrystalActive(index: number, value: boolean) {
      if (!Number.isInteger(index) || index < 0 || index >= 16) throw RangeError("晶格编号超出范围");
      state.crystals[index] = Number(value);
      invalidate();
    },
    locate: () => select("stroll", hero),
    setProgression(nextMaxUnlockedAct: number, nextFreeRoam: boolean) {
      maxUnlockedAct = nextMaxUnlockedAct;
      freeRoam = nextFreeRoam;
    },
    setNight(value: boolean) {
      if (value === night) return;
      night = value;
      invalidate();
    },
    evict,
    restore: remountWebGL,
  };
}
export type TownStage = ReturnType<typeof mountStage>;
