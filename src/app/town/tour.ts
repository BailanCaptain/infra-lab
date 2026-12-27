import type { Site } from "../../content/town/catalogue";
import {
  actAt,
  acts,
  atTime,
  type ComparisonClock,
  chapterAt,
  chapterStep,
  compare,
  mainStudy,
  trialsAt,
} from "../../content/town/course";
import { experiment, type Lesson, lessonSites, lessons } from "../../content/town/lessons";
import { resolveLessonStageScript, resolveStageScript } from "../../content/town/stageScripts";
import { type Study, shotSeconds, type Trial } from "../../sim/town/demonstration";
import type { DistrictBannerSignal, HeroTelemetry } from "../../sim/town/districts";
import type { GuildPavilionId } from "../../sim/town/pavilions";
import {
  completeChapter,
  INITIAL_PROGRESSION,
  isChapterUnlocked,
  type ProgressionState,
  setFreeRoam as setFreeRoamState,
  unlockedActFor,
  unlockUpToChapter,
} from "../../sim/town/progression";
import { defaults, type Inputs } from "../../sim/town/samples";
import type { WaypointId } from "../../sim/town/waypoints";
import { type Point, parkViews } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";
import type { FerryRidePose } from "../../viz2d/town/ferry";
import { guidePoint, instrument, type Probe, probePoint } from "../../viz2d/town/probe";
import type { TownGuide, TownStage } from "../../viz2d/town/stage";

export type Dock = "contents" | "index" | "details" | "probe" | "experiment";
type Playback = { time: number; playing: boolean };
type Bookmark = Pick<TourState, "film" | "paused"> & {
  restoreView: (() => void) | undefined;
};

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
  seen: number[];
  progression: ProgressionState;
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
    seen: [],
    progression: INITIAL_PROGRESSION,
    lesson: "request",
    courses: { request: idle(), network: idle(), hardware: idle(), benchmark: idle() },
    inputs: defaults,
  };
}

export function hasFilm(s: TourState) {
  return s.trial
    ? s.trial.test !== "paging" && s.trial.test !== "prefix"
    : s.mode === "main" || s.mode === "lesson";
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
  return (s.mode === "lesson" ? lessons[s.lesson].phases.length : actAt(a).steps.length) * shotSeconds;
}

function drawCourse(state: TourState, exp: ReturnType<typeof experiment>): Study {
  const chapter = lessonSites[state.lesson];
  const { phase, progress } = atTime(state.courses[state.lesson].time, exp.phases.length);
  const act = chapterAt(chapter).act;
  return { act, phase, chapter, progress, lesson: exp };
}

export function studies(state: TourState, exp?: ReturnType<typeof experiment>): Study[] {
  if (state.mode === "lesson") return [drawCourse(state, exp ?? experiment(state.lesson, state.inputs))];
  if (state.trial) return compare(state.trial.origin, state.trial);
  return state.mode === "walk" ? [] : [mainStudy(state.chapter, state.main.time)];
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
  onTelemetry: ((telemetry: HeroTelemetry, path: readonly Point[]) => void) | undefined;
  onDistrictBanner: ((signal: DistrictBannerSignal) => void) | undefined;
  onFerryPose: ((pose: FerryRidePose | null) => void) | undefined;
  onLockedBoundary: ((blockedAct: number) => void) | undefined;
  onChapterUnlocked: ((completedChapter: number, nextChapter: number | null) => void) | undefined;
  isPinned = () => !!this.state.pin;
  resolveStageScript = (study: Study) => {
    if (study.lesson) return resolveLessonStageScript(this.state.lesson, this.state.inputs, study.phase);
    return resolveStageScript(study.act, study.phase);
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
  private focus() {
    const current = this.read()[0];
    if (current) this.aim(current.chapter);
  }
  private applyChapterCompletion(chapter: number) {
    const prev = this.state.progression;
    if (!isChapterUnlocked(prev, chapter)) return;
    const wasCompleted = prev.completedChapters.includes(chapter);
    const { state: next, newlyUnlockedChapter } = completeChapter(prev, chapter);
    if (next === prev) return;
    const act = chapterAt(chapter).act;
    const seen = this.state.seen.includes(act) ? this.state.seen : [...this.state.seen, act];
    this.update({ progression: next, seen }, false);
    this.stage?.setProgression?.(unlockedActFor(next), next.freeRoam);
    if (!wasCompleted) {
      this.onChapterUnlocked?.(chapter, newlyUnlockedChapter);
    }
  }
  markChapterCompleted = (chapter: number) => {
    this.applyChapterCompletion(chapter);
  };
  setFreeRoam = (freeRoam: boolean) => {
    const next = setFreeRoamState(this.state.progression, freeRoam);
    if (next === this.state.progression) return;
    this.update({ progression: next }, false);
    this.stage?.setProgression?.(unlockedActFor(next), next.freeRoam);
  };
  toggleFreeRoam = () => {
    this.setFreeRoam(!this.state.progression.freeRoam);
  };
  unlockForDeepLink = (chapter?: number) => {
    const base = chapter ? unlockUpToChapter(this.state.progression, chapter) : this.state.progression;
    const next = setFreeRoamState(base, true);
    if (next === this.state.progression) return;
    this.update({ progression: next }, false);
    this.stage?.setProgression?.(unlockedActFor(next), next.freeRoam);
  };
  resetProgression = () => {
    this.update(
      {
        progression: INITIAL_PROGRESSION,
        chapter: 1,
        main: idle(),
        mode: "walk",
        paused: false,
        panel: null,
        pin: null,
        hover: null,
        trial: null,
        film: false,
      },
      false,
    );
    this.stage?.setProgression?.(unlockedActFor(INITIAL_PROGRESSION), INITIAL_PROGRESSION.freeRoam);
  };
  roam = () => {
    if (this.state.mode === "walk" && !this.state.panel && !this.state.trial) return;
    this.update({ mode: "walk", paused: false, panel: null, pin: null, hover: null, trial: null }, false);
  };
  visit = (chapter: number, play = false, phase = chapterStep(chapter)) => {
    this.begin(chapter, phase * shotSeconds, play);
  };
  private begin(chapter: number, time: number, playing: boolean) {
    const act = chapterAt(chapter).act;
    const seen = this.state.seen.includes(act) ? this.state.seen : [...this.state.seen, act];
    this.update(
      {
        mode: "main",
        chapter,
        seen,
        main: { time, playing },
        paused: false,
        panel: null,
        pin: null,
        hover: null,
        trial: null,
      },
      false,
    );
    if (playing) {
      this.applyChapterCompletion(chapter);
    }
    this.aim(chapter);
  }
  // The first chapter in an act need not be in its opening shot. Conversely
  // two distinct shots can both belong to chapter 12. Keep the phase explicit.
  visitStep = (act: number, phase: number, play = false) => {
    const steps = actAt(act).steps;
    const index = steps[phase] ? phase : 0;
    this.visit(steps[index]!.chapters[0]!, play, index);
  };
  playAct = (act: number) => this.visitStep(act, 0, true);
  toggleContinuous = () => this.update({ continuous: !this.state.continuous }, false);
  resume = () => {
    this.update({ mode: "main", paused: false, panel: null, pin: null, hover: null, trial: null }, false);
    this.focus();
  };
  start = (continuous = false) => {
    const s = this.state;
    if (!s.seen.length) {
      if (continuous) this.playAct(1);
      else this.visit(1, true);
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
  toggleFilm = () => {
    if (hasFilm(this.state)) this.update({ film: !this.state.film });
  };
  fly = (site: Site) => {
    const pin = site.probe;
    this.update({ mode: "walk", paused: false, panel: "probe", pin, trial: null, hover: null }, false);
    if (pin.kind === "anchor") this.stage?.select("focus", pin.position);
    else this.aim(pin.chapter);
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
      this.update({ panel: "probe", pin: target, hover: null }, false);
      if (target.kind === "anchor") this.stage?.select("focus", target.position);
      else this.aim(target.chapter);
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
    this.update({ panel, pin: null, hover: null }, !refocus);
    if (refocus) this.focus();
  }
  close = () => this.switchPanel(null);
  escape = () => {
    if (this.state.panel === "experiment" && this.state.mode === "lesson") {
      this.resume();
      return;
    }
    if (this.state.panel || this.state.hover) this.close();
    else if (this.state.trial) this.compare();
    else if (this.state.film) this.toggleFilm();
    else if (this.state.mode === "lesson") this.resume();
    else if (this.state.mode === "main") {
      this.roam();
      this.stage?.invalidate();
    }
  };
  private beforeDuel?: Bookmark & Pick<TourState, "panel" | "pin">;
  compare = (test?: Trial) => {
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
    if (!s.trial)
      this.beforeDuel = {
        film: s.film,
        paused: s.paused,
        panel: s.panel,
        pin: s.pin,
        restoreView: this.stage?.bookmark(),
      };
    const origin =
      s.trial?.origin ??
      (s.pin
        ? mainStudy(s.pin.chapter, chapterStep(s.pin.chapter) * shotSeconds)
        : mainStudy(s.chapter, s.main.time));
    const trial = {
      origin,
      test: test ?? trialsAt(origin.act, origin.phase)[0]!,
      time: 0,
      playing: true,
      sync: s.trial?.sync ?? ("ms" as const),
    };
    this.update({ trial, hover: null, pin: null, panel: null, paused: false }, false);
    this.focus();
  };
  align = () => {
    const trial = this.state.trial;
    if (trial) this.update({ trial: { ...trial, sync: trial.sync === "ms" ? "token" : "ms" } });
  };
  dispose = () => {};
  openLesson = (lesson: Lesson) => {
    this.update(
      { lesson, mode: "lesson", trial: null, panel: "experiment", pin: null, hover: null, paused: false },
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
      this.applyChapterCompletion(this.state.chapter);
    }
  };
  private clockAt(time: number, playing: boolean) {
    const s = this.state;
    const c = { time, playing };
    const chapter = s.mode === "main" && !s.trial ? mainStudy(s.chapter, time).chapter : s.chapter;
    this.state = { ...s, ...withClock(s, c), chapter };
    if (playing && chapter !== s.chapter) this.applyChapterCompletion(chapter);
    // A pinned instrument holds the camera while the clock visits other sites.
    if (chapter !== s.chapter && !s.pin) this.aim(chapter);
  }
  seek = (time: number) => {
    this.clockAt(Math.min(duration(this.state), Math.max(0, time)), false);
    this.update({ paused: true });
  };
  advance = (dt: number) => {
    const s = this.state;
    const c = clockOf(s);
    if ((s.mode === "walk" && !s.trial) || s.paused || s.panel === "details" || !c.playing) return false;
    const end = duration(s);
    const time = Math.min(c.time + dt, end);
    if (time >= end && s.mode === "main" && s.continuous && !s.trial && !s.panel) {
      const next = acts[chapterAt(s.chapter).act];
      if (next) {
        this.begin(next.steps[0]!.chapters[0]!, c.time + dt - end, true);
        return true;
      }
    }
    this.clockAt(time, time < end);
    this.elapsed += dt;
    if (this.elapsed >= 1 / 20 || time >= end || s.chapter !== this.state.chapter) {
      this.publish();
      this.elapsed = 0;
    }
    return time < end;
  };
}
