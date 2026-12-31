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
import type { RpgPropPatch } from "../../sim/town/rpgStation";
import {
  createShibaClock,
  evaluateShibaCompanion,
  resetShibaCompanionClock,
  type ShibaCompanionFrame,
} from "../../sim/town/shibaCompanion";
import { nearestSignpost } from "../../sim/town/signposts";
import { nearestWaypoint, snapToWalkable, type WaypointId, waypointById } from "../../sim/town/waypoints";
import {
  east,
  index,
  instrumentViews,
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
import type { Backend } from "./canvas2d";
import { frameClock } from "./clock";
import { FerryRideController, type FerryRidePose } from "./ferry";
import {
  type NpcReactionMode,
  type NpcVisualAnchor,
  nearestNpcStation,
  pickNpcStationAt,
  resolveLiveAnchorCoord,
} from "./npcStations";
import { emoteAt, type Station, stations } from "./poses";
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
  presentFilm?: (study?: Study) => void;
  filmActive?: () => boolean;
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
  onDismissSignpost?: (() => void) | undefined;
  onPickNpc?: ((stationId: string) => void) | undefined;
  onHoverNpc?: ((stationId: string | null) => void) | undefined;
  onInteractNearby?: ((stationId: string) => void) | undefined;
  activeNpcId?: (() => string | null) | undefined;
  npcReaction?: ((stationId: string) => NpcReactionMode | undefined) | undefined;
  activePropPatch?: (() => RpgPropPatch | undefined) | undefined;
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
  onFallbackError?: (error: unknown) => void;
}
export const NPC_INTERACT_RADIUS_M = 3.0;

/**
 * Unifies KeyE priority across NPC interaction and pier boarding prompts:
 * an explicitly hovered NPC in range wins; otherwise an active visible pier
 * boarding prompt (`nearPierId`, e.g. W6/W7) takes precedence over nearby NPCs.
 */
export function resolveInteractTarget(input: {
  readonly hoveredNpcInRange: string | null;
  readonly nearPierId: WaypointId | null;
  readonly nearNpcId: string | null;
}):
  | { readonly kind: "npc"; readonly id: string }
  | { readonly kind: "pier"; readonly id: WaypointId }
  | null {
  if (input.hoveredNpcInRange) return { kind: "npc", id: input.hoveredNpcInRange };
  if (input.nearPierId) return { kind: "pier", id: input.nearPierId };
  if (input.nearNpcId) return { kind: "npc", id: input.nearNpcId };
  return null;
}

/** Explicit 1:1 mapping from legacy Act 5 resident/station emotes to their RPG station IDs (P1-4). */
export const LEGACY_STATION_NPC_ID: Readonly<Record<Station, string>> = {
  lockkeeper: "npc-a5-lockkeeper",
  operator: "npc-a5-operator",
  researcher: "npc-a5-scheduler",
  patcher: "npc-a5-patcher",
  scholar_notes: "npc-a5-lotus",
  gramophone: "npc-a5-cat",
  scheduler: "npc-a5-scheduler",
};

export function resolveStationNpcId(station: Station, anchors: readonly NpcVisualAnchor[] = []): string {
  const explicit = LEGACY_STATION_NPC_ID[station];
  if (!anchors.length || anchors.some((a) => a.stationId === explicit)) return explicit;
  return explicit;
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
const FILM_WORLD_INTERVAL_MS = 41;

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
  const shibaClock = createShibaClock();
  const districtTracker = new DistrictTracker(districtAtPoint(hero), options.visitedActs ?? []);
  let npcAnchors: readonly NpcVisualAnchor[] = options.npcAnchors ?? [];
  let ambientTime = 0;
  let liveShiba: ShibaCompanionFrame = evaluateShibaCompanion(0, east(hero), south(hero), shibaClock);
  function updateLiveShiba() {
    liveShiba = evaluateShibaCompanion(motion.matches ? 0 : ambientTime, east(hero), south(hero), shibaClock);
  }
  let cursor: Point | undefined;
  let hostChapter: number | undefined;
  let hovered: ReturnType<typeof emoteAt> = null;
  let hoveredSignpostId: string | null = null;
  let hoveredNpcId: string | null = null;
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
    nearNpcId:
      nearestNpcStation(east(hero), south(hero), npcAnchors, NPC_INTERACT_RADIUS_M, liveShiba)?.stationId ??
      null,
  };
  function syncTelemetry(force = false) {
    const hx = east(hero),
      hz = south(hero);
    const act = districtAt(hx, hz);
    const nearPierId = nearestWaypoint(hx, hz)?.id ?? null;
    const nearSignpostId = nearestSignpost(hx, hz)?.id ?? null;
    const nearNpcId =
      nearestNpcStation(hx, hz, npcAnchors, NPC_INTERACT_RADIUS_M, liveShiba)?.stationId ?? null;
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
  const compose = (view: Camera["view"], night: boolean, lightweight: boolean) => {
    const propPatch = guide?.activePropPatch?.();
    return {
      state,
      ambientTime,
      shiba: liveShiba,
      ...(propPatch ? { propPatch } : {}),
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
    };
  };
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
  let lastResizeBackend: Backend | undefined;
  let lastResizeW = -1;
  let lastResizeH = -1;
  let lastResizeDpr = -1;
  let ferryReturnPoint: Point | null = null;
  let ferryPrevPaused = false;
  let lastShibaHoverX = liveShiba.x;
  let lastShibaHoverZ = liveShiba.z;
  function detachBackend(backend: Backend | undefined) {
    if (!backend) return;
    if (active === backend) {
      active = undefined;
      submittedView = null;
      lastDrawBackpressured = false;
    }
    if (lastResizeBackend === backend) lastResizeBackend = undefined;
  }
  function activeLegacyStation(hit: Point): Station | null {
    const st = emoteAt(hit, state.residents);
    if (!st) return null;
    if (npcAnchors.length > 0) {
      const id = LEGACY_STATION_NPC_ID[st];
      if (npcAnchors.some((a) => a.stationId === id)) return null;
    }
    return st;
  }
  function computeBackendDpr(w: number, h: number, activeTier: typeof tier): number {
    const rawDpr = options.recommendedDpr(activeTier);
    const maxPixels =
      activeTier === "L3"
        ? 2_200_000
        : activeTier === "L2"
          ? 2_800_000
          : activeTier === "L1"
            ? 3_100_000
            : 5_600_000;
    // Cap HiDPI (>1x) oversampling so 2K/4K Retina displays do not allocate 14M-33M px HalfFloat FBOs,
    // while preserving crisp 1:1 CSS resolution whenever rawDpr >= 1.
    const hiDpiAreaCap = Math.max(1, Math.sqrt(maxPixels / Math.max(1, w * h)));
    const maxTex = 8192;
    return Math.max(0.5, Math.min(rawDpr, hiDpiAreaCap, maxTex / Math.max(1, w), maxTex / Math.max(1, h)));
  }
  function needsBackendResize(): boolean {
    if (evicted || !active) return false;
    const activeTier = active === cpu ? "L3" : tier;
    const dpr = computeBackendDpr(camera.w, camera.h, activeTier);
    return (
      active !== lastResizeBackend ||
      camera.w !== lastResizeW ||
      camera.h !== lastResizeH ||
      Math.abs(dpr - lastResizeDpr) >= 1e-4
    );
  }
  function resizeBackend() {
    if (!needsBackendResize() || !active) return;
    const activeTier = active === cpu ? "L3" : tier;
    const dpr = computeBackendDpr(camera.w, camera.h, activeTier);
    lastResizeBackend = active;
    lastResizeW = camera.w;
    lastResizeH = camera.h;
    lastResizeDpr = dpr;
    warmupFramesLeft = Math.max(warmupFramesLeft, 3);
    active.resize(camera.w, camera.h, dpr);
  }
  let hostRectLeft = 0;
  let hostRectTop = 0;
  let hostRectValid = false;
  function syncHostRect() {
    const r = host.getBoundingClientRect();
    hostRectLeft = r.left;
    hostRectTop = r.top;
    hostRectValid = true;
  }
  let drag: { id: number; point: Point } | undefined;
  let hover = -1;
  let spare: Point[] = [];
  let warmupFramesLeft = 3;
  let pendingTier: Tier | undefined;
  let tracking = true;
  let submittedView: Camera["view"] | null = null;
  let lastDrawBackpressured = false;
  function displayedView(): Camera["view"] {
    return lastDrawBackpressured && submittedView ? { ...submittedView } : camera.view;
  }
  function projectDisplayed(p: Point): Point {
    if (!lastDrawBackpressured || !submittedView) return camera.project(p);
    const v = submittedView;
    const sx = v.w / Math.max(1, camera.w);
    const sy = v.h / Math.max(1, camera.h);
    return { x: v.x + (p.x * sx) / v.z, y: v.y + (p.y * sy) / v.z };
  }

  function setCursor(p?: Point) {
    cursor = p;
    const hit = p && projectDisplayed(p);
    const hasNpcRig = npcAnchors.length > 0;
    const station = hit ? activeLegacyStation(hit) : null;
    const attendant = hit && !hasNpcRig ? hostAt(hit, state.residents)?.chapter : undefined;
    const pav = hit ? pickGuildPavilionAt(hit) : null;
    const pier = hit ? pickFerryPierAt(hit) : null;
    const post = hit ? pickSignpostAt(hit) : null;
    const npcHit = hit ? pickNpcStationAt(hit, npcAnchors, state.residents, liveShiba) : null;
    lastShibaHoverX = liveShiba.x;
    lastShibaHoverZ = liveShiba.z;
    const nextSign = post?.id ?? null;
    const signChanged = nextSign !== hoveredSignpostId;
    if (signChanged) {
      hoveredSignpostId = nextSign;
      guide?.onHoverSignpost?.(nextSign);
    }
    const nextNpc = npcHit?.stationId ?? (station ? resolveStationNpcId(station, npcAnchors) : null);
    const npcChanged = nextNpc !== hoveredNpcId;
    if (npcChanged) {
      hoveredNpcId = nextNpc;
      guide?.onHoverNpc?.(nextNpc);
    }
    const interactiveProp = !!(pav || pier || post || npcHit);
    const probeHit =
      hit && !split && !interactiveProp && !station && !attendant
        ? inspect(hit, sceneTime, currentStudy, state.residents, hasNpcRig)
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
    if (cell === hover && station === hovered && hostChapter === attendant && !signChanged && !npcChanged) {
      return false;
    }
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
  let film: "playing" | "preview" | undefined;
  let nextWorldDraw = 0;
  function readAndPresentFilm() {
    const studies = guide?.read() ?? [];
    guide?.presentFilm?.(studies[0]);
    return studies;
  }
  function render(backend: Backend, studies: readonly Study[] = guide?.read() ?? []) {
    const wasBackpressured = lastDrawBackpressured;
    lastDrawBackpressured = false;
    submittedView = camera.view;
    if (wasBackpressured && cursor) setCursor(cursor);
    const view = camera.view;
    const [a, b] = studies;
    split = !!b;
    if (split) {
      // The two crops have a common optical centre and independent time samples.
      // Shift split base from enclave focus (parkViews) to the first physical instrument so both
      // compared panels (e.g. Act 7 #31 vs #32) frame their machines rather than clipping off-screen.
      const enclaveOrigin = a ? parkViews[a.chapter] : undefined;
      const firstInstrument = a ? (instrumentViews[a.chapter] ?? enclaveOrigin) : undefined;
      const baseDx = enclaveOrigin && firstInstrument ? firstInstrument.x - enclaveOrigin.x : 0;
      const baseDy = enclaveOrigin && firstInstrument ? firstInstrument.y - enclaveOrigin.y : 0;
      const cx = view.x + view.w / (2 * view.z) + baseDx,
        cy = view.y + view.h / (2 * view.z) + baseDy;
      view.w /= 2;
      view.z *= 0.71;
      view.x = cx - view.w / (2 * view.z);
      view.y = cy - view.h / (2 * view.z);
    }
    const scene = (study?: Study) => {
      let panel = view;
      if (a && study && study.chapter !== a.chapter) {
        const origin = instrumentViews[a.chapter] ?? parkViews[a.chapter]!,
          target = instrumentViews[study.chapter] ?? parkViews[study.chapter]!;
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
  function draw(studies: readonly Study[]) {
    if (!document.hidden && !disposed && !evicted && active) {
      if (active.canDraw?.() === false) {
        lastDrawBackpressured = true;
        return false;
      }
      // Apply a pending tier or deferred canvas resize only when the replacement frame can be drawn.
      // Resizing earlier would clear the last good canvas while the GPU queue is full.
      if (pendingTier && active === gl) {
        tier = pendingTier;
        pendingTier = undefined;
        active.setTier?.(tier);
        host.dataset.tier = tier;
        report();
      }
      resizeBackend();
      render(active, studies);
      if (!patrolWarmed) {
        patrolWarmed = true;
        cancelPatrolWarm = warmPatrolIdle(world);
      }
      return true;
    }
    return false;
  }
  let candidate: Probe | null = null;
  let dwell: Point | undefined;
  let timer: number | undefined;
  function explore(p?: Point) {
    if (!guide) return;
    const skipAttendants = npcAnchors.length > 0;
    const next =
      p && !split
        ? inspect(projectDisplayed(p), sceneTime, currentStudy, state.residents, skipAttendants)
        : null;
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
        const hit = inspect(
          projectDisplayed(p),
          sceneTime,
          currentStudy,
          state.residents,
          npcAnchors.length > 0,
        );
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
  function tick(dt: number, now: number) {
    if (paused) {
      const { x: cx, y: cy, z: zoom } = camera;
      if (motion.matches) camera.finish();
      const moving = camera.tick(dt);
      if (cursor) {
        const changed = camera.x !== cx || camera.y !== cy || camera.z !== zoom;
        if (changed) setCursor(cursor);
      }
      // The paused film was already painted by invalidate(). Only the world
      // needs to retry while the camera settles or the GPU queue drains.
      if (!draw(guide?.read() ?? [])) return "backpressure" as const;
      if (!moving) {
        clock.pause(true);
        return false;
      }
      return "settling" as const;
    }
    const npcDialogOpen = Boolean(guide?.activeNpcId?.());
    if (npcDialogOpen) {
      if (keys.size) resetKeys();
      hero.path.length = 0;
      hero.walking = false;
    }
    const x = ferry.active || npcDialogOpen ? 0 : held("KeyD", "ArrowRight") - held("KeyA", "ArrowLeft"),
      y = ferry.active || npcDialogOpen ? 0 : held("KeyS", "ArrowDown") - held("KeyW", "ArrowUp");
    const playing = guide?.advance(dt);
    const studies = readAndPresentFilm();
    film = !studies[1] && guide?.filmActive?.() ? (playing ? "playing" : "preview") : undefined;
    if (!motion.matches) ambientTime += dt;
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
      if (ferry.hasActiveRipples()) ferry.tick(dt);
      const prevX = hero.x;
      const prevY = hero.y;
      const prevAct = districtAtPoint(hero);
      advance(world, state, dt, x, y, motion.matches);
      if (!freeRoam) {
        const nextAct = districtAtPoint(hero);
        if (isActBlocked(prevAct, nextAct, maxUnlockedAct, freeRoam)) {
          hero.x = prevX;
          hero.y = prevY;
          hero.path.length = 0;
          hero.walking = false;
          notifyLockedBoundary(nextAct);
        }
      }
      const heroMoved = hero.walking || hero.x !== prevX || hero.y !== prevY;
      if (heroMoved && tracking && !drag) camera.follow(projected(hero));
      const banner = districtTracker.update(east(hero), south(hero), dt, performance.now() / 1000);
      if (banner) guide?.onDistrictBanner?.(banner);
    }
    updateLiveShiba();
    syncTelemetry();
    const { x: cx, y: cy, z: zoom } = camera;
    if (motion.matches) camera.finish();
    const moving = camera.tick(dt);
    // A stationary pointer can cross many world cells during a follow pan,
    // and Shiba patrols past a stationary pointer even when the camera is still.
    if (cursor) {
      const changed = camera.x !== cx || camera.y !== cy || camera.z !== zoom;
      const shibaMoved = Math.hypot(liveShiba.x - lastShibaHoverX, liveShiba.z - lastShibaHoverZ) > 0.04;
      if (changed || shibaMoved) setCursor(cursor);
      if (candidate && (changed || candidate.kind === "boat" || candidate.kind === "buoy")) explore(cursor);
    }
    // Keep the last submitted study and projection together for world picking.
    // The film has already consumed this tick, even if the GPU is still busy.
    if (
      film === "playing" &&
      now < nextWorldDraw &&
      studies[0]?.phase === currentStudy?.phase &&
      studies[0]?.chapter === currentStudy?.chapter &&
      !moving &&
      !drag &&
      !keys.size &&
      !ferry.active &&
      !needsBackendResize() &&
      !(pendingTier && active === gl)
    ) {
      return "film" as const;
    }
    // L0 is the hardware profile. An oversubscribed swap chain changes
    // submission frequency only, never DPR, shader quality or simulation rate.
    const measure = active === gl && tier === "L1";
    const start = measure ? performance.now() : 0;
    if (!draw(studies)) return "backpressure" as const;
    nextWorldDraw = film === "playing" ? now + FILM_WORLD_INTERVAL_MS : 0;
    if (measure && tier === "L1") {
      if (warmupFramesLeft > 0) warmupFramesLeft--;
      else {
        const next = options.onFrame(performance.now() - start);
        if (next !== tier) pendingTier = next;
      }
    }
    if (playing || wasRiding || ferry.active || hero.walking || hero.path.length || x || y) return true;
    const keepSettling =
      (pendingTier && active === gl) || needsBackendResize() || moving || ferry.hasActiveRipples();
    return keepSettling ? ("settling" as const) : false;
  }
  const clock = frameClock(
    tick,
    (value) => {
      hz = value;
      report();
    },
    (busy) => {
      if (film && !motion.matches) {
        if (film === "playing") return 0;
        // Let the final pose submit immediately, then use the clock's existing
        // ambient window without extending it or waking a paused preview.
        if (!busy && !drag && !keys.size) return FILM_WORLD_INTERVAL_MS;
      }
      return tier === "L2" || active === cpu ? 1000 / (busy ? 30 : 12) : 0;
    },
  );
  function invalidate() {
    if (evicted || disposed || document.hidden) return;
    nextWorldDraw = 0;
    if (paused) {
      const studies = readAndPresentFilm();
      const gliding = !motion.matches && hasPendingCameraGlide();
      clock.pause(!gliding && draw(studies));
    } else {
      clock.wake();
    }
  }
  function attachWebGL(existingCanvas?: HTMLCanvasElement): boolean {
    if (disposed || tier === "L3") return false;
    const canvas = existingCanvas ?? document.createElement("canvas");
    const attributes: WebGLContextAttributes = {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
    };
    let context: WebGL2RenderingContext | null = null;
    try {
      context =
        canvas.getContext("webgl2", {
          ...attributes,
          powerPreference: "high-performance" as const,
        }) ?? canvas.getContext("webgl2", attributes);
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
  let fallbackToken = 0;
  function fallback(permanent: boolean) {
    if (disposed) return;
    evicted = false;
    if (permanent) {
      tier = "L3";
      host.dataset.tier = "L3";
      glLifetime.abort();
      const doomed = gl;
      gl = undefined;
      detachBackend(doomed);
      doomed?.dispose();
      options.onReleaseSlot?.();
    }
    if (cpu) {
      present(cpu);
      clock.hide(document.hidden);
      report();
      invalidate();
      return;
    }
    clock.hide(true);
    report();
    const token = ++fallbackToken;
    // Dynamically import Canvas2D only on L3 / WebGL fallback (~105 KiB off eager WebGL load).
    void import("./canvas2d")
      .then((mod) => {
        if (disposed || evicted || gl || token !== fallbackToken) return;
        cpu ??= mod.canvas2d(source);
        present(cpu);
        clock.hide(document.hidden);
        report();
        invalidate();
      })
      .catch((err) => {
        if (disposed || token !== fallbackToken) return;
        console.warn("[town] Canvas2D fallback module failed to load:", err);
        report();
        options.onFallbackError?.(err);
      });
  }
  function evict() {
    if (disposed || evicted || tier === "L3") return;
    evicted = true;
    fallbackToken++;
    resetKeys();
    clock.hide(true);
    // Abort GL event listeners BEFORE gl.dispose(true) so intentional forceContextLoss()
    // during transient pool eviction does not trigger contextLost -> options.onLoss(),
    // and so a pending webglcontextrestored cannot recreate WebGL without onAcquireSlot().
    glLifetime.abort();
    const doomed = gl;
    gl = undefined;
    if (doomed) {
      detachBackend(doomed);
      doomed.dispose(true);
      doomed.canvas.remove();
    }
    detachBackend(cpu);
  }
  function remountWebGL(): boolean {
    if (disposed || !evicted || tier === "L3" || document.hidden) return false;
    evicted = false;
    fallbackToken++;
    glLifetime = new AbortController();
    options.onAcquireSlot?.();
    try {
      if (!attachWebGL()) {
        fallback(true);
        return false;
      }
      warmupFramesLeft = 3;
      active = gl;
      resizeBackend();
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
    // Detach active & resize cache BEFORE disposing the lost context so no clock
    // tick or theme switch can invoke draw()/resize() on a disposed backend while
    // Canvas2D is loading asynchronously.
    const doomed = gl;
    gl = undefined;
    detachBackend(doomed);
    doomed?.dispose(false);
    fallback(options.onLoss() === "L3");
  }
  function restored(e: Event) {
    if (gl || disposed || evicted || tier === "L3") return;
    const canvas = e.currentTarget as HTMLCanvasElement;
    fallbackToken++;
    try {
      if (!attachWebGL(canvas)) {
        fallback(true);
        return;
      }
      warmupFramesLeft = 3;
      active = gl;
      resizeBackend();
      render(gl!);
      present(gl!);
      cpu?.dispose();
      cpu = undefined;
      clock.hide(document.hidden);
      report();
      invalidate();
    } catch {
      fallback(true);
    }
  }
  function resize() {
    syncHostRect();
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    const dpr = active ? computeBackendDpr(w, h, active === cpu ? "L3" : tier) : -1;
    if (
      w === camera.w &&
      h === camera.h &&
      active === lastResizeBackend &&
      Math.abs(dpr - lastResizeDpr) < 1e-4
    ) {
      return;
    }
    camera.resize(w, h);
    if (cursor) setCursor(cursor);
    if (active?.canDraw?.() !== false) {
      resizeBackend();
    } else {
      lastDrawBackpressured = true;
    }
    invalidate();
  }
  function select(mode: Distance, targetPoint?: Point) {
    ensureActive();
    cancelActiveFerry(true);
    explore();
    setCursor();
    const { aim, track } = resolveSelectTarget(mode, hero, targetPoint);
    tracking = track;
    camera.select(mode, aim);
    if (motion.matches) camera.finish();
    report();
    invalidate();
  }
  function cancelActiveFerry(restoreHero: boolean) {
    if (!ferry.active) return;
    ferry.cancel();
    guide?.onFerryPose?.(null);
    const returnPt = ferryReturnPoint;
    ferryReturnPoint = null;
    if (restoreHero) {
      const safe = snapToWalkable(world, returnPt ?? hero);
      hero.x = safe.x;
      hero.y = safe.y;
      hero.path.length = 0;
      hero.walking = false;
      tracking = true;
      camera.select("stroll", projected(hero));
      camera.finish();
      districtTracker.teleport(east(hero), south(hero), performance.now() / 1000, true);
      updateLiveShiba();
      syncTelemetry(true);
      report();
      invalidate();
    }
    if (ferryPrevPaused) {
      ferryPrevPaused = false;
      pause(true);
    }
  }
  function frameEnclave(
    targetPoint: EnclaveFrameTarget,
    preferredMode: Exclude<Distance, "overview"> = "stroll",
  ): boolean {
    ensureActive();
    cancelActiveFerry(true);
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
    ferryPrevPaused = false;
    paused = value;
    film = undefined;
    nextWorldDraw = 0;
    resetKeys();
    if (value && motion.matches) camera.finish();
    clock.pause(value);
    report();
  }
  function teleportHero(target: Point, opts?: { cameraMode?: Distance; suppressBanner?: boolean }) {
    ensureActive();
    cancelActiveFerry(false);
    const safe = snapToWalkable(world, target);
    hero.x = safe.x;
    hero.y = safe.y;
    hero.path.length = 0;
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
    updateLiveShiba();
    syncTelemetry(true);
    if (banner && (banner.previousAct !== null || banner.firstVisit)) {
      guide?.onDistrictBanner?.(banner);
    }
    report();
    invalidate();
  }
  function startFerry(fromId: WaypointId | null, toId: WaypointId) {
    ensureActive();
    ferryReturnPoint = snapToWalkable(world, hero);
    if (paused) {
      ferryPrevPaused = true;
      paused = false;
      clock.pause(false);
      report();
    }
    hero.path.length = 0;
    hero.walking = false;
    const pose = ferry.start(fromId, toId, {
      reducedMotion: motion.matches,
      onArrive(dest) {
        const shouldRestorePause = ferryPrevPaused;
        ferryPrevPaused = false;
        ferryReturnPoint = null;
        guide?.onFerryPose?.(null);
        teleportHero(dest.landing, { cameraMode: "stroll" });
        if (shouldRestorePause) pause(true);
      },
    });
    guide?.onFerryPose?.(pose);
    if (pose) {
      camera.select("stroll", pose.cameraTarget);
      camera.finish();
      clock.wake();
    } else {
      ferryReturnPoint = null;
      if (ferryPrevPaused) {
        ferryPrevPaused = false;
        pause(true);
      }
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
      // Unify KeyE with visible prompts: explicitly hovered NPC in range wins;
      // otherwise active pier boarding prompt (W6/W7) takes priority over adjacent NPCs.
      const hoveredAnchor = hoveredNpcId ? npcAnchors.find((n) => n.stationId === hoveredNpcId) : undefined;
      const hoveredInRange =
        hoveredAnchor !== undefined &&
        (() => {
          const pos = resolveLiveAnchorCoord(hoveredAnchor, liveShiba);
          return Math.hypot(east(hero) - pos.x, south(hero) - pos.z) <= NPC_INTERACT_RADIUS_M;
        })()
          ? hoveredNpcId
          : null;
      const resolved = resolveInteractTarget({
        hoveredNpcInRange: hoveredInRange,
        nearPierId: lastTelemetry.nearPierId,
        nearNpcId: lastTelemetry.nearNpcId ?? null,
      });
      if (resolved?.kind === "pier") {
        void waypointById(resolved.id);
        e.preventDefault();
        resetKeys();
        hero.path.length = 0;
        hero.walking = false;
        guide?.interactPier?.();
        return;
      }
      if (resolved?.kind === "npc" && guide?.onInteractNearby) {
        e.preventDefault();
        resetKeys();
        hero.path.length = 0;
        hero.walking = false;
        guide.onInteractNearby(resolved.id);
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
    if (!hostRectValid) syncHostRect();
    return { x: e.clientX - hostRectLeft, y: e.clientY - hostRectTop };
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
    syncHostRect();
    const p = local(e);
    host.focus({ preventScroll: true });
    if (split || ferry.active) return;
    if (e.button === 0 && !keys.has("Space") && guide) {
      const proj = projectDisplayed(p);
      const pav = pickGuildPavilionAt(proj);
      if (pav && guide.onPickPavilion) {
        guide.onDismissSignpost?.();
        explore();
        guide.onPickPavilion(pav.id);
        return;
      }
      const npcHit = pickNpcStationAt(proj, npcAnchors, state.residents, liveShiba);
      if (npcHit) {
        guide.onDismissSignpost?.();
        explore();
        resetKeys();
        hero.path.length = 0;
        hero.walking = false;
        if (guide.onPickNpc) {
          guide.onPickNpc(npcHit.stationId);
        } else {
          guide.probe(
            inspect(proj, sceneTime, currentStudy, state.residents, npcAnchors.length > 0) ?? {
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
      const stationHit = activeLegacyStation(proj);
      if (stationHit) {
        guide.onDismissSignpost?.();
        explore();
        resetKeys();
        hero.path.length = 0;
        hero.walking = false;
        if (guide.onPickNpc) {
          guide.onPickNpc(resolveStationNpcId(stationHit, npcAnchors));
        } else {
          const z = stations[stationHit].zone;
          const ch = typeof z === "number" ? z : 21;
          guide.probe({ kind: "court", chapter: ch, index: 0, position: proj }, true);
        }
        return;
      }
      const pier = pickFerryPierAt(proj);
      if (pier && guide.onPickPier) {
        guide.onDismissSignpost?.();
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
      guide.onDismissSignpost?.();
      const target = inspect(proj, sceneTime, currentStudy, state.residents, npcAnchors.length > 0);
      explore();
      guide.probe(target, true);
      if (target) {
        const landing = parkLandings[target.chapter];
        if (landing && !paused && !currentStudy) {
          const distM = Math.hypot(east(hero) - east(landing), south(hero) - south(landing));
          if (distM > 0.8 && distM <= 4.2) {
            walkTo(landing);
            tracking = false;
          }
        }
        return;
      }
    }
    if (e.button === 1 || e.button === 2 || keys.has("Space")) {
      guide?.onDismissSignpost?.();
      explore();
      setCursor();
      drag = { point: p, id: e.pointerId };
      tracking = false;
      host.setPointerCapture(e.pointerId);
    } else if (e.button === 0) {
      guide?.onDismissSignpost?.();
      guide?.roam();
      if (paused) return;
      setCursor(e.pointerType === "mouse" ? p : undefined);
      walkTo(state.hover ?? pickFloor(world, projectDisplayed(p)));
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
    syncHostRect();
    const p = local(e);
    if (split) return;
    guide?.onDismissSignpost?.();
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
    fallbackToken++;
    window.clearTimeout(timer);
    cancelPatrolWarm?.();
    cancelPatrolWarm = undefined;
    resetShibaCompanionClock(shibaClock);
    lifetime.abort();
    glLifetime.abort();
    observer.disconnect();
    clock.dispose();
    gl?.dispose();
    cpu?.dispose();
    gl = undefined;
    cpu = undefined;
    active = undefined;
    lastResizeBackend = undefined;
    host.replaceChildren();
    delete host.dataset.tier;
  }
  const observer = new ResizeObserver(resize);
  try {
    syncHostRect();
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
    window.addEventListener("scroll", syncHostRect, { passive: true, capture: true, signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) resetKeys();
        if (evicted) {
          if (!document.hidden && host.isConnected) remountWebGL();
          return;
        }
        clock.hide(document.hidden || !active);
        if (!document.hidden && paused && active) invalidate();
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
    clock.hide(document.hidden || !active);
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
    getShibaPose: () => liveShiba,
    getView: () => displayedView(),
    bookmark() {
      const { mode, target } = camera;
      const { x, y } = camera.logicalTarget();
      const { z } = target;
      const savedEnclave = camera.getActiveEnclave();
      const previousWidth = camera.w,
        follow = tracking;
      return () => {
        explore();
        setCursor();
        tracking = follow;
        camera.aimTo({ x, y, z: (z * camera.w) / previousWidth }, savedEnclave);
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
    stopWalk() {
      hero.path.length = 0;
      hero.walking = false;
    },
    teleportHero,
    startFerry,
    skipFerry,
    cancelFerry: (restoreHero = true) => cancelActiveFerry(restoreHero),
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
      warmupFramesLeft = Math.max(warmupFramesLeft, 2);
      invalidate();
    },
    evict,
    restore: remountWebGL,
  };
}
export type TownStage = ReturnType<typeof mountStage>;
