import type { Site } from "../../content/town/catalogue";
import {
  actAt,
  actCenterpieceChapter,
  actDurationSec,
  actPhaseAt,
  actProgressAtTime,
  actStepStartProgress,
  acts,
  atTime,
  type ComparisonClock,
  chapterAt,
  chapterStep,
  compare,
  trialsAt,
} from "../../content/town/course";
import { experiment, type Lesson, lessonSites, lessons } from "../../content/town/lessons";
import { anchorById, getLoadedNpcStation, type NpcStationDef } from "../../content/town/npcAnchors";
import { fraction, type Study, shotSeconds, type Trial } from "../../sim/town/demonstration";
import type { DistrictBannerSignal, HeroTelemetry } from "../../sim/town/districts";
import { type EnclaveActId, enclaveForAct } from "../../sim/town/enclaves";
import type { GuildPavilionId } from "../../sim/town/pavilions";
import {
  completeChapter,
  INITIAL_PROGRESSION,
  isActUnlocked,
  isChapterCompleted,
  isChapterUnlocked,
  type ProgressionState,
  setFreeRoam as setFreeRoamState,
  unlockedActFor,
  unlockUpToChapter,
} from "../../sim/town/progression";
import {
  createRpgSession,
  evaluateRpgSession,
  type RpgEvalResult,
  type RpgInput,
  type RpgPropPatch,
  type RpgSessionState,
  stepRpgStation,
} from "../../sim/town/rpgStation";
import { defaults, type Inputs } from "../../sim/town/samples";
import type { StepStageScript } from "../../sim/town/stagecraft";
import type { WaypointId } from "../../sim/town/waypoints";
import { instrumentViews, type Point, parkViews } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";
import type { FerryRidePose } from "../../viz2d/town/ferry";
import type { NpcReactionMode } from "../../viz2d/town/npcStations";
import { guidePoint, instrument, type Probe, probePoint } from "../../viz2d/town/probe";
import type { TownGuide, TownStage } from "../../viz2d/town/stage";

export type Dock = "contents" | "index" | "details" | "probe" | "experiment";
export type TourStudy = Study & { readonly actProgress?: number };
type Playback = { time: number; playing: boolean };
type Bookmark = Pick<TourState, "film" | "paused"> & {
  restoreView: (() => void) | undefined;
};

export interface PlayActOptions {
  readonly play?: boolean;
  readonly film?: boolean;
  readonly progress?: number;
}

export interface Guided {
  tour: Tour;
  s: TourState;
}

export type TourState = {
  chapter: number;
  mode: "walk" | "main" | "lesson";
  film: boolean;
  continuous: boolean;
  main: Playback;
  trial: (ComparisonClock & { origin: Study }) | null;
  paused: boolean;
  panel: Dock | null;
  pin: Probe | null;
  hover: Probe | null;
  activeNpcId: string | null;
  rpg: RpgSessionState | null;
  seen: number[];
  progression: ProgressionState;
  persistedProgression?: ProgressionState | null;
  lesson: Lesson;
  courses: Record<Lesson, Playback>;
  inputs: Inputs;
};

const idle = (): Playback => ({ time: 0, playing: false });

export function initial(): TourState {
  return {
    chapter: 1,
    mode: "walk",
    film: false,
    continuous: false,
    main: idle(),
    trial: null,
    paused: false,
    panel: null,
    pin: null,
    hover: null,
    activeNpcId: null,
    rpg: null,
    seen: [],
    progression: INITIAL_PROGRESSION,
    lesson: "request",
    courses: { request: idle(), network: idle(), hardware: idle(), benchmark: idle() },
    inputs: defaults,
  };
}

export function canToggleFilm(s: TourState): boolean {
  if (s.trial) return s.trial.test !== "paging" && s.trial.test !== "prefix";
  return s.mode === "main";
}

export function hasFilm(s: TourState): boolean {
  if (s.trial) return s.film && s.trial.test !== "paging" && s.trial.test !== "prefix";
  if (s.mode === "lesson") return true;
  if (s.mode === "main") return s.film;
  return false;
}

export function clockOf(s: TourState): Playback {
  return s.trial ?? (s.mode === "lesson" ? s.courses[s.lesson] : s.main);
}

export function isPlaying(s: TourState) {
  return !s.paused && s.panel !== "details" && ((s.mode === "walk" && !s.trial) || clockOf(s).playing);
}

function withClock(s: TourState, clock: Playback) {
  if (s.trial) return { trial: { ...s.trial, ...clock } };
  if (s.mode === "lesson") return { courses: { ...s.courses, [s.lesson]: clock } };
  return { main: clock };
}

export function duration(s: TourState) {
  if (s.trial) return shotSeconds;
  const a = chapterAt(s.chapter).act;
  return s.mode === "lesson" ? lessons[s.lesson].phases.length * shotSeconds : actDurationSec(a);
}

function drawCourse(state: TourState, exp: ReturnType<typeof experiment>): TourStudy {
  const chapter = lessonSites[state.lesson];
  const { phase, progress } = atTime(state.courses[state.lesson].time, exp.phases.length);
  const act = chapterAt(chapter).act;
  return { act, phase, chapter, progress, lesson: exp };
}

export function studies(state: TourState, exp?: ReturnType<typeof experiment>): TourStudy[] {
  if (state.mode === "lesson") return [drawCourse(state, exp ?? experiment(state.lesson, state.inputs))];
  if (state.trial) return compare(state.trial.origin, state.trial);
  if (state.mode === "walk") return [];
  const act = chapterAt(state.chapter).act;
  const u = actProgressAtTime(act, state.main.time);
  const { phase, localProgress } = actPhaseAt(act, u);
  return [
    {
      act,
      chapter: actCenterpieceChapter(act),
      phase,
      progress: localProgress,
      actProgress: u,
    },
  ];
}

export function activeChapterFor(s: TourState): number {
  if (s.pin) return s.pin.chapter;
  if (s.trial) {
    const a = actAt(s.trial.origin.act);
    const step = a.steps[s.trial.origin.phase];
    if (step) {
      return step.chapters.includes(s.trial.origin.chapter)
        ? s.trial.origin.chapter
        : (step.chapters[0] ?? s.trial.origin.chapter);
    }
    return s.trial.origin.chapter;
  }
  if (s.mode === "main") {
    const a = actAt(chapterAt(s.chapter).act);
    const step = a.steps[atTime(s.main.time, a.steps.length).phase];
    if (step) {
      return step.chapters.includes(s.chapter) ? s.chapter : (step.chapters[0] ?? s.chapter);
    }
  }
  return s.chapter;
}

type Projection = { view: View; time: number; study: Study | undefined };

export function screenPoint(p: Point, v: View) {
  return { x: (p.x - v.x) * v.z, y: (p.y - v.y) * v.z };
}

export function targetPoint(s: TourState, { view, time, study }: Projection) {
  const target = s.pin ?? s.hover;
  const p = target
    ? probePoint(target, time, study)
    : guidePoint(s.mode === "lesson" ? lessonSites[s.lesson] : s.chapter);
  return p ? screenPoint(p, view) : null;
}

// One owner for playback and the single town frame clock. React only receives
// discrete actions and the small readout cadence, never a second animation loop.
export class Tour implements TownGuide {
  stage: TownStage | null = null;
  projection: Projection | null = null;
  onProject: (() => void) | null = null;
  onFilm: ((study?: Study) => void) | null = null;
  toggleWorldMap: (() => void) | undefined;
  interactPier: (() => void) | undefined;
  onPickPavilion: ((id: GuildPavilionId) => void) | undefined;
  onPickPier: ((id: WaypointId) => void) | undefined;
  onPickSignpost: ((id: string) => void) | undefined;
  onHoverSignpost: ((id: string | null) => void) | undefined;
  onDismissSignpost: (() => void) | undefined;
  onPickNpc: ((stationId: string) => void) | undefined;
  onHoverNpc: ((stationId: string | null) => void) | undefined;
  onInteractNearby: ((stationId: string) => void) | undefined;
  activeNpcId = () => this.state.activeNpcId;
  npcReaction = (stationId: string): NpcReactionMode | undefined => {
    const s = this.state;
    if (s.activeNpcId !== stationId || !s.rpg) return undefined;
    const station = getLoadedNpcStation(stationId);
    if (!station) return "active";
    if (s.rpg.interactionCount === 0) return "active";
    const res = evaluateRpgSession(station.mechanic, s.rpg);
    if (res.npcPose === "celebrate") return "celebrate";
    if (res.npcPose === "alarm") return "alarm";
    return "active";
  };
  activePropPatch = (): RpgPropPatch | undefined => {
    const s = this.state;
    if (!s.activeNpcId || !s.rpg || s.rpg.interactionCount === 0) return undefined;
    const station = getLoadedNpcStation(s.activeNpcId);
    if (!station) return undefined;
    const patch = evaluateRpgSession(station.mechanic, s.rpg).propPatch;
    return { act: station.act, ...patch };
  };
  onTelemetry: ((telemetry: HeroTelemetry, path: readonly Point[]) => void) | undefined;
  onDistrictBanner: ((signal: DistrictBannerSignal) => void) | undefined;
  onFerryPose: ((pose: FerryRidePose | null) => void) | undefined;
  onLockedBoundary: ((blockedAct: number) => void) | undefined;
  onChapterUnlocked: ((completedChapter: number, nextChapter: number | null) => void) | undefined;
  isPinned = () => !!this.state.pin;
  private stageScriptsApi: {
    resolveStageScript: (act: number, phase?: number, branchTest?: Trial) => StepStageScript;
    resolveLessonStageScript: (lessonKey: Lesson, inputs: Inputs, phase: number) => StepStageScript;
  } | null = null;
  private loadingStageScripts = false;
  private awaitingStageScripts = false;
  private loadingNpcDialogue = false;
  private ensureStageScripts() {
    if (this.stageScriptsApi || this.loadingStageScripts) return;
    this.loadingStageScripts = true;
    void import("../../content/town/stageScripts").then(
      (mod) => {
        this.stageScriptsApi = mod;
        this.loadingStageScripts = false;
        this.awaitingStageScripts = false;
        this.stage?.invalidate();
      },
      () => {
        this.loadingStageScripts = false;
        this.awaitingStageScripts = false;
      },
    );
  }
  private ensureNpcStationLoaded(stationId: string) {
    if (getLoadedNpcStation(stationId) || this.loadingNpcDialogue) return;
    this.loadingNpcDialogue = true;
    void import("../../content/town/npcDialogue").then(
      ({ stationById }) => {
        this.loadingNpcDialogue = false;
        const activeId = this.state.activeNpcId;
        if (!activeId || this.state.rpg) return;
        const loaded: NpcStationDef | undefined = stationById(activeId);
        if (!loaded) return;
        const alreadySolved =
          loaded.spineChapters.length > 0 &&
          loaded.spineChapters.every((ch) => isChapterCompleted(this.state.progression, ch));
        const base = createRpgSession(loaded.id, loaded.mechanic);
        this.update({ rpg: alreadySolved ? { ...base, solved: true } : base }, true);
      },
      () => {
        this.loadingNpcDialogue = false;
        const activeId = this.state.activeNpcId;
        if (activeId && !this.state.rpg && !getLoadedNpcStation(activeId)) {
          this.closeNpc();
        }
      },
    );
  }
  resolveStageScript = (study: Study): StepStageScript | undefined => {
    if (!this.stageScriptsApi) {
      this.awaitingStageScripts = true;
      this.ensureStageScripts();
      return undefined;
    }
    if (study.lesson) {
      return this.stageScriptsApi.resolveLessonStageScript(this.state.lesson, this.state.inputs, study.phase);
    }
    return this.stageScriptsApi.resolveStageScript(study.act, study.phase, study.branch?.test);
  };
  private anchors = new Set<(view: View) => void>();
  attach = (place: (view: View) => void) => {
    this.anchors.add(place);
    if (this.projection) place(this.projection.view);
    return () => {
      this.anchors.delete(place);
    };
  };
  private state: TourState;
  constructor(saved = initial()) {
    this.state = saved;
    this.snapshot = saved;
    this.lessonSample = experiment(saved.lesson, saved.inputs);
  }
  private snapshot: TourState;
  private listeners = new Set<() => void>();
  private elapsed = 0;
  private lastAmbientReading = 0;
  private lessonSample: ReturnType<typeof experiment>;
  get = () => this.snapshot;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish() {
    this.snapshot = this.state;
    for (const fn of this.listeners) fn();
  }
  private update(patch: Partial<TourState>, redraw = true) {
    const old = this.state;
    this.state = { ...old, ...patch };
    if (patch.mode === "walk") this.state.film = false;
    if (old.lesson !== this.state.lesson || old.inputs !== this.state.inputs)
      this.lessonSample = experiment(this.state.lesson, this.state.inputs);
    const stopped = (v: TourState) => v.paused || v.panel === "details";
    if (stopped(old) !== stopped(this.state)) this.stage?.pause(stopped(this.state));
    this.publish();
    if (redraw) this.stage?.invalidate();
  }
  read = () => studies(this.state, this.lessonSample);
  filmStudy = (live = this.read()[0]) => {
    const s = this.state;
    if (!hasFilm(s)) return;
    // A/B lenses can point at other courts. The paired drawing belongs to
    // the step where the experiment was opened, not the redirected camera.
    return s.trial && live?.branch ? { ...s.trial.origin, branch: live.branch } : live;
  };
  project = (view: View, time: number, study?: Study) => {
    this.projection = { view, time, study };
    this.onProject?.();
    for (const place of this.anchors) place(view);
    this.onFilm?.(this.filmStudy(study));
    const { mode, hover, pin } = this.state;
    const reading = pin ?? hover;
    // Ambient motion has no lesson playhead. Refresh only an open device
    // reading, on this same clock, without waking a sleeping canvas.
    if (
      mode === "walk" &&
      reading &&
      reading.kind !== "anchor" &&
      Math.abs(time - this.lastAmbientReading) >= 0.1
    ) {
      this.lastAmbientReading = time;
      this.state = { ...this.state };
      this.publish();
    }
  };
  private aim(chapter: number) {
    const p = parkViews[chapter] ?? instrument(chapter);
    this.stage?.select("focus", p);
  }
  private aimInstrument(chapter: number) {
    const p = instrumentViews[chapter] ?? instrument(chapter);
    this.stage?.select("focus", p);
  }
  private aimActCenterpiece(act: number) {
    const safeAct = Math.max(1, Math.min(8, Math.trunc(act))) as EnclaveActId;
    const enclave = enclaveForAct(safeAct);
    const [x0, z0, x1, z1] = enclave.plazaBounds;
    if (this.stage?.frameEnclave) {
      this.stage.frameEnclave({
        center: enclave.cameraFocusPoint,
        spanX: x1 - x0,
        spanZ: z1 - z0,
        bounds: enclave.plazaBounds,
        elevation: enclave.elevation,
      });
    } else {
      this.stage?.select("stroll", enclave.cameraFocusPoint);
    }
  }
  private focus() {
    if (this.state.mode === "lesson") {
      this.aimInstrument(lessonSites[this.state.lesson]);
      return;
    }
    const current = this.read()[0];
    if (current) {
      if (this.state.mode === "main" && !this.state.trial) {
        this.aimActCenterpiece(current.act);
      } else {
        this.aim(current.chapter);
      }
    }
  }
  private applyChapterCompletion(chapter: number, allowUnlockedAct = false) {
    const prev = this.state.progression;
    const allowedInAct = allowUnlockedAct && isActUnlocked(prev, chapterAt(chapter).act);
    if (!isChapterUnlocked(prev, chapter) && !allowedInAct) return;
    const wasCompleted = prev.completedChapters.includes(chapter);
    const { state: next, newlyUnlockedChapter } = completeChapter(prev, chapter, { allowUnlockedAct });
    const persisted = this.state.persistedProgression;
    const persistedAllowed =
      persisted &&
      (isChapterUnlocked(persisted, chapter) ||
        (allowUnlockedAct && isActUnlocked(persisted, chapterAt(chapter).act)));
    const nextPersisted = persistedAllowed
      ? completeChapter(persisted, chapter, { allowUnlockedAct }).state
      : persisted;
    if (next === prev && nextPersisted === persisted) return;
    const act = chapterAt(chapter).act;
    const seen = this.state.seen.includes(act) ? this.state.seen : [...this.state.seen, act];
    this.update(
      {
        progression: next,
        ...(persisted !== undefined ? { persistedProgression: nextPersisted } : {}),
        seen,
      },
      false,
    );
    this.stage?.setProgression?.(unlockedActFor(next), next.freeRoam);
    if (!wasCompleted) {
      this.onChapterUnlocked?.(chapter, newlyUnlockedChapter);
    }
  }
  private applyFlagshipPlayCompletion(chapter: number) {
    if (isChapterUnlocked(this.state.progression, chapter)) {
      this.applyChapterCompletion(chapter);
    }
  }
  markChapterCompleted = (chapter: number, allowUnlockedAct = false) => {
    this.applyChapterCompletion(chapter, allowUnlockedAct);
  };
  private sanitizeLockedState(next: ProgressionState): { patch: Partial<TourState>; resetView: boolean } {
    if (next.freeRoam) return { patch: {}, resetView: false };
    const s = this.state;
    const patch: Partial<TourState> = {};
    const chapterLocked = !isChapterUnlocked(next, s.chapter);
    const activeAct = chapterAt(s.chapter).act;
    const trialLocked = Boolean(s.trial && !isActUnlocked(next, s.trial.origin.act));
    const mainLocked = s.mode === "main" && !isActUnlocked(next, activeAct);
    const lessonLocked = s.mode === "lesson" && !isActUnlocked(next, chapterAt(lessonSites[s.lesson]).act);
    const npcAnchor = s.activeNpcId ? anchorById(s.activeNpcId) : undefined;
    const npcLocked = Boolean(npcAnchor && !isActUnlocked(next, npcAnchor.act));
    const pinLocked = Boolean(s.pin && !isActUnlocked(next, chapterAt(s.pin.chapter).act));
    const hoverLocked = Boolean(s.hover && !isActUnlocked(next, chapterAt(s.hover.chapter).act));

    if (chapterLocked) {
      patch.chapter = next.unlockedChapter;
      patch.main = idle();
    }
    if (trialLocked) {
      patch.trial = null;
      patch.film = false;
      this.beforeDuel = undefined;
    }
    if (mainLocked || lessonLocked || chapterLocked) {
      patch.mode = "walk";
      patch.film = false;
      patch.paused = false;
    }
    if (npcLocked) {
      patch.activeNpcId = null;
      patch.rpg = null;
    }
    if (pinLocked) {
      patch.pin = null;
      if (s.panel === "probe") patch.panel = null;
    }
    if (hoverLocked) {
      patch.hover = null;
    }
    if (
      (chapterLocked || trialLocked || mainLocked || lessonLocked) &&
      (s.panel === "details" || s.panel === "experiment" || s.panel === "probe")
    ) {
      patch.panel = null;
    }
    return {
      patch,
      resetView: chapterLocked || trialLocked || mainLocked || lessonLocked || npcLocked,
    };
  }
  setFreeRoam = (freeRoam: boolean) => {
    const base = this.state.persistedProgression ?? this.state.progression;
    const next = setFreeRoamState(base, freeRoam);
    if (next === this.state.progression && !this.state.persistedProgression) return;
    const { patch, resetView } = this.sanitizeLockedState(next);
    this.update(
      {
        progression: next,
        persistedProgression: null,
        ...patch,
      },
      false,
    );
    this.stage?.setProgression?.(unlockedActFor(next), next.freeRoam);
    if (resetView) this.stage?.select?.("stroll");
  };
  toggleFreeRoam = () => {
    this.setFreeRoam(!this.state.progression.freeRoam);
  };
  unlockForDeepLink = (chapter?: number) => {
    const persisted = this.state.persistedProgression ?? this.state.progression;
    const base = chapter ? unlockUpToChapter(this.state.progression, chapter) : this.state.progression;
    const next = setFreeRoamState(base, true);
    if (next === this.state.progression && this.state.persistedProgression === persisted) return;
    this.update({ progression: next, persistedProgression: persisted }, false);
    this.stage?.setProgression?.(unlockedActFor(next), next.freeRoam);
  };
  exitDeepLinkScope = () => {
    const persisted = this.state.persistedProgression;
    if (!persisted) return;
    const { patch, resetView } = this.sanitizeLockedState(persisted);
    this.update(
      {
        progression: persisted,
        persistedProgression: null,
        ...patch,
      },
      false,
    );
    this.stage?.setProgression?.(unlockedActFor(persisted), persisted.freeRoam);
    if (resetView) this.stage?.select?.("stroll");
  };
  resetProgression = () => {
    this.update(
      {
        progression: INITIAL_PROGRESSION,
        persistedProgression: null,
        chapter: 1,
        main: idle(),
        mode: "walk",
        paused: false,
        panel: null,
        pin: null,
        hover: null,
        activeNpcId: null,
        rpg: null,
        trial: null,
        film: false,
      },
      false,
    );
    this.stage?.setProgression?.(unlockedActFor(INITIAL_PROGRESSION), INITIAL_PROGRESSION.freeRoam);
  };
  openNpc = (stationId: string, requestedChapter?: number) => {
    const anchor = anchorById(stationId);
    if (!anchor) return;
    if (!isActUnlocked(this.state.progression, anchor.act)) {
      this.onLockedBoundary?.(anchor.act);
      return;
    }
    const loaded = getLoadedNpcStation(anchor.id);
    const alreadySolved =
      loaded !== undefined &&
      loaded.spineChapters.length > 0 &&
      loaded.spineChapters.every((ch) => isChapterCompleted(this.state.progression, ch));
    const rpg =
      this.state.rpg?.stationId === anchor.id
        ? this.state.rpg
        : loaded
          ? alreadySolved
            ? { ...createRpgSession(loaded.id, loaded.mechanic), solved: true }
            : createRpgSession(loaded.id, loaded.mechanic)
          : null;
    const seen = this.state.seen.includes(anchor.act) ? this.state.seen : [...this.state.seen, anchor.act];
    const chapter =
      requestedChapter !== undefined && anchor.spineChapters.includes(requestedChapter)
        ? requestedChapter
        : anchor.primaryChapter;
    const prevAct = chapterAt(this.state.chapter).act;
    const nextMain: Playback =
      prevAct !== anchor.act
        ? { time: Math.max(0, chapterStep(chapter)) * shotSeconds, playing: false }
        : {
            time: Math.min(actDurationSec(anchor.act), Math.max(0, this.state.main.time)),
            playing: false,
          };
    // Zero aim() and zero Docks open: SafeInsets remain {0,0,0} -> 0.0px camera shift!
    this.update(
      {
        mode: "walk",
        film: false,
        chapter,
        main: nextMain,
        seen,
        activeNpcId: anchor.id,
        rpg,
        panel: null,
        pin: null,
        hover: null,
        trial: null,
        paused: false,
      },
      true,
    );
    if (!loaded) {
      this.ensureNpcStationLoaded(anchor.id);
    }
  };
  stepRpg = (input: RpgInput): RpgEvalResult | null => {
    const station = this.state.activeNpcId ? getLoadedNpcStation(this.state.activeNpcId) : undefined;
    if (!station) return null;
    const currentRpg = this.state.rpg ?? createRpgSession(station.id, station.mechanic);
    const res = stepRpgStation(station.mechanic, currentRpg, input);
    this.update({ rpg: res.state }, true);
    if (res.solved) {
      for (const ch of station.spineChapters) {
        this.applyChapterCompletion(ch, true);
      }
    }
    return res;
  };
  closeNpc = () => {
    if (!this.state.activeNpcId && !this.state.rpg) return;
    this.update({ activeNpcId: null, rpg: null }, true);
  };
  roam = () => {
    if (this.state.mode === "walk" && !this.state.panel && !this.state.trial && !this.state.activeNpcId)
      return;
    this.update(
      {
        mode: "walk",
        film: false,
        paused: false,
        panel: null,
        pin: null,
        hover: null,
        activeNpcId: null,
        rpg: null,
        trial: null,
      },
      false,
    );
  };
  visit = (chapter: number, play = false, phase?: number) => {
    const act = chapterAt(chapter).act;
    const stepsLen = actAt(act).steps.length;
    const stepIndex =
      phase !== undefined
        ? Number.isInteger(phase) && phase >= 0 && phase < stepsLen
          ? phase
          : 0
        : chapter === actCenterpieceChapter(act)
          ? 0
          : Math.max(0, chapterStep(chapter));
    this.begin(chapter, stepIndex * shotSeconds, play);
  };
  private begin(chapter: number, time: number, playing: boolean, filmOverride?: boolean) {
    const act = chapterAt(chapter).act;
    if (!isActUnlocked(this.state.progression, act)) {
      this.onLockedBoundary?.(act);
      return;
    }
    const maxTime = actDurationSec(act);
    const clampedTime = Math.min(maxTime, Math.max(0, Number.isFinite(time) ? time : 0));
    const seen = this.state.seen.includes(act) ? this.state.seen : [...this.state.seen, act];
    const nextFilm =
      filmOverride !== undefined ? filmOverride : this.state.mode === "main" ? this.state.film : false;
    this.update(
      {
        mode: "main",
        film: nextFilm,
        chapter,
        seen,
        main: { time: clampedTime, playing },
        paused: false,
        panel: null,
        pin: null,
        hover: null,
        activeNpcId: null,
        rpg: null,
        trial: null,
      },
      false,
    );
    if (playing) {
      this.applyFlagshipPlayCompletion(chapter);
    }
    this.ensureStageScripts();
    this.aimActCenterpiece(act);
  }
  visitStep = (act: number, phase: number, play = false) => {
    const safeAct = Math.max(1, Math.min(8, Math.trunc(act)));
    const steps = actAt(safeAct).steps;
    const valid = Number.isInteger(phase) && phase >= 0 && phase < steps.length;
    const index = valid ? phase : 0;
    this.begin(actCenterpieceChapter(safeAct), index * shotSeconds, play);
  };
  playAct = (act: number, opts?: PlayActOptions) => {
    const safeAct = Math.max(1, Math.min(8, Math.trunc(act)));
    const u = fraction(opts?.progress ?? 0);
    this.begin(actCenterpieceChapter(safeAct), u * actDurationSec(safeAct), opts?.play ?? true, opts?.film);
  };
  toggleContinuous = () => this.update({ continuous: !this.state.continuous }, false);
  resume = () => {
    const clamped = !isChapterUnlocked(this.state.progression, this.state.chapter);
    const chapter = clamped ? this.state.progression.unlockedChapter : this.state.chapter;
    const act = chapterAt(chapter).act;
    if (!isActUnlocked(this.state.progression, act)) {
      this.onLockedBoundary?.(act);
      return;
    }
    const maxTime = actDurationSec(act);
    const safeMain = clamped
      ? idle()
      : {
          ...this.state.main,
          time: Math.min(
            maxTime,
            Math.max(0, Number.isFinite(this.state.main.time) ? this.state.main.time : 0),
          ),
        };
    this.update(
      {
        mode: "main",
        chapter,
        main: safeMain,
        paused: false,
        panel: null,
        pin: null,
        hover: null,
        activeNpcId: null,
        rpg: null,
        trial: null,
      },
      false,
    );
    this.focus();
  };
  start = (continuous = false) => {
    const s = this.state;
    if (!s.seen.length) {
      this.playAct(1, { play: true, film: false });
    } else {
      this.resume();
      if (!isPlaying(this.state)) this.toggle();
    }
    this.update({ film: false, continuous });
  };
  markActSeen = (act: number) => {
    if (act < 1 || act > 8 || this.state.seen.includes(act)) return;
    this.update({ seen: [...this.state.seen, act] }, false);
  };
  setFilm = (film: boolean) => {
    if (this.state.film === film) return;
    this.update({ film });
  };
  toggleFilm = () => {
    if (canToggleFilm(this.state)) this.update({ film: !this.state.film });
  };
  fly = (site: Site) => {
    const pin = site.probe;
    this.update(
      {
        mode: "walk",
        film: false,
        paused: false,
        panel: "probe",
        pin,
        activeNpcId: null,
        rpg: null,
        trial: null,
        hover: null,
      },
      false,
    );
    if (pin.kind === "anchor") this.stage?.select("focus", pin.position);
    else this.aimInstrument(pin.chapter);
  };
  walk = (site: Site) => {
    this.roam();
    this.stage?.locate();
    return this.stage?.walkTo(site.landing);
  };
  probe = (target: Probe | null, pin: boolean) => {
    const s = this.state;
    if (s.trial) return;
    if (!pin) {
      if (!s.panel && target !== s.hover) this.update({ hover: target }, false);
      return;
    }
    if (target) {
      this.update({ panel: "probe", pin: target, hover: null, activeNpcId: null, rpg: null }, false);
      if (target.kind === "anchor") this.stage?.select("focus", target.position);
      else this.aimInstrument(target.chapter);
    } else if (s.panel || s.hover) this.close();
  };
  panel = (panel: Dock) => {
    if (this.state.panel === panel) {
      this.close();
      return;
    }
    this.switchPanel(panel);
  };
  private switchPanel(panel: Dock | null) {
    const refocus = this.state.pin && this.state.mode !== "walk";
    this.update(
      {
        panel,
        pin: null,
        hover: null,
        ...(panel ? { activeNpcId: null, rpg: null } : {}),
      },
      !refocus,
    );
    if (refocus) this.focus();
  }
  close = () => this.switchPanel(null);
  escape = () => {
    if (this.state.activeNpcId) {
      this.closeNpc();
      return;
    }
    if (this.state.panel === "experiment" && this.state.mode === "lesson") {
      this.resume();
      return;
    }
    if (this.state.panel || this.state.hover) this.close();
    else if (this.state.trial) this.compare();
    else if (this.state.mode === "lesson") this.resume();
    else if (this.state.film) this.toggleFilm();
    else if (this.state.mode === "main") {
      this.roam();
      this.stage?.invalidate();
    }
  };
  private beforeDuel?: (Bookmark & Pick<TourState, "panel" | "pin">) | undefined;
  compare = (test?: Trial, chapterOverride?: number) => {
    const s = this.state;
    if (s.mode === "lesson") return;
    if (s.trial && !test) {
      const before = this.beforeDuel!;
      this.update(
        { trial: null, film: before.film, panel: before.panel, pin: before.pin, paused: before.paused },
        false,
      );
      before.restoreView?.();
      return;
    }
    const baseChapter = s.pin?.chapter ?? chapterOverride ?? s.chapter;
    const act = chapterAt(baseChapter).act;
    if (!isActUnlocked(s.progression, act)) {
      this.onLockedBoundary?.(act);
      return;
    }
    if (!s.trial) {
      // Cancel any active riverboat ferry & restore hero onto shore BEFORE saving the duel camera bookmark
      // so KeyC never fights the ferry tick loop or restores a mid-river view on exit.
      this.stage?.cancelFerry?.(true);
      this.beforeDuel = {
        film: s.film,
        paused: s.paused,
        panel: s.panel,
        pin: s.pin,
        restoreView: this.stage?.bookmark(),
      };
    }
    const u = s.pin
      ? actStepStartProgress(act, Math.max(1, chapterStep(s.pin.chapter) + 1))
      : chapterOverride !== undefined && s.mode === "walk"
        ? actStepStartProgress(act, Math.max(1, chapterStep(baseChapter) + 1))
        : actProgressAtTime(act, s.main.time);
    const { phase, localProgress } = actPhaseAt(act, u);
    const origin: Study = s.trial?.origin ?? {
      act,
      chapter: chapterOverride !== undefined && s.mode === "walk" ? baseChapter : actCenterpieceChapter(act),
      phase,
      progress: localProgress,
    };
    const trial = {
      origin,
      test: test ?? trialsAt(origin.act, origin.phase)[0]!,
      time: 0,
      playing: true,
      sync: s.trial?.sync ?? ("ms" as const),
    };
    this.ensureStageScripts();
    this.update(
      { trial, hover: null, pin: null, panel: null, activeNpcId: null, rpg: null, paused: false },
      true,
    );
    const pair = compare(trial.origin, trial);
    if (pair[0] && (s.mode === "walk" || pair[0].chapter !== origin.chapter)) {
      this.aim(pair[0].chapter);
    }
  };
  align = () => {
    const trial = this.state.trial;
    if (trial) this.update({ trial: { ...trial, sync: trial.sync === "ms" ? "token" : "ms" } });
  };
  dispose = () => {};
  openLesson = (lesson: Lesson) => {
    this.ensureStageScripts();
    this.update(
      {
        lesson,
        mode: "lesson",
        film: false,
        trial: null,
        panel: "experiment",
        pin: null,
        hover: null,
        activeNpcId: null,
        rpg: null,
        paused: false,
      },
      false,
    );
    this.focus();
  };
  setInputs = (inputs: Inputs) => this.update({ inputs });
  toggle = () => {
    const s = this.state;
    if (s.panel === "details") {
      this.close();
      if (isPlaying(this.state)) return;
    }
    if (s.mode === "walk" && !s.trial) {
      this.update({ paused: !s.paused });
      return;
    }
    const c = clockOf(s);
    const playing = s.paused || !c.playing;
    if (playing && c.time >= duration(s)) this.seek(0);
    this.update({ ...withClock(this.state, { time: clockOf(this.state).time, playing }), paused: !playing });
    if (playing && this.state.mode === "main" && !this.state.trial) {
      this.applyFlagshipPlayCompletion(this.state.chapter);
    }
  };
  private clockAt(time: number, playing: boolean) {
    // 1 Act = 1 Continuous Flagship Timeline: zero chapter switches and zero aim() cuts!
    const s = this.state;
    this.state = { ...s, ...withClock(s, { time, playing }) };
  }
  seek = (time: number) => {
    this.clockAt(Math.min(duration(this.state), Math.max(0, time)), false);
    this.update({ paused: true });
  };
  advance = (dt: number) => {
    const s = this.state;
    const c = clockOf(s);
    if ((s.mode === "walk" && !s.trial) || s.paused || s.panel === "details" || !c.playing) return false;
    if (this.awaitingStageScripts && this.loadingStageScripts && !this.stageScriptsApi) return true;
    const end = duration(s);
    const time = Math.min(c.time + dt, end);
    if (time >= end && s.mode === "main" && s.continuous && !s.trial && !s.panel) {
      const next = acts[chapterAt(s.chapter).act];
      if (next) {
        if (isActUnlocked(s.progression, next.act)) {
          this.begin(actCenterpieceChapter(next.act), c.time + dt - end, true);
          return true;
        }
        this.onLockedBoundary?.(next.act);
      }
    }
    this.clockAt(time, time < end);
    this.elapsed += dt;
    if (this.elapsed >= 1 / 20 || time >= end) {
      this.publish();
      this.elapsed = 0;
    }
    return time < end;
  };
}
