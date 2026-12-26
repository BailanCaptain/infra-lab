import { arcadeLevelMeta } from "../../content/town/arcadeLevels";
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
import { challenge, gameSeconds } from "../../content/town/games";
import { experiment, type Lesson, lessonSites, lessons } from "../../content/town/lessons";
import { resolveLessonStageScript, resolveStageScript } from "../../content/town/stageScripts";
import type { ArcadeLevelId, StarCount } from "../../sim/town/arcade";
import { type Study, shotSeconds, type Trial } from "../../sim/town/demonstration";
import type { DistrictBannerSignal, HeroTelemetry } from "../../sim/town/districts";
import type { GuildPavilionId } from "../../sim/town/pavilions";
import { type GameId, type Report, replay, type Settings, starting } from "../../sim/town/replay";
import { defaults, type Inputs } from "../../sim/town/samples";
import type { WaypointId } from "../../sim/town/waypoints";
import { type Point, parkViews } from "../../sim/town/world";
import { arcadeCameraTarget } from "../../viz2d/town/arcadeStage";
import type { View } from "../../viz2d/town/camera";
import type { FerryRidePose } from "../../viz2d/town/ferry";
import { guidePoint, instrument, type Probe, probePoint } from "../../viz2d/town/probe";
import type { TownGuide, TownStage } from "../../viz2d/town/stage";
import { GameClient } from "./gameClient";

export type Dock = "contents" | "index" | "details" | "probe" | "experiment" | "challenge" | "games";
type Playback = { time: number; playing: boolean };
type Bookmark = Pick<TourState, "film" | "paused"> & {
  restoreView: (() => void) | undefined;
};
export type Run = Playback & {
  settings: Settings;
  result: Report | null;
  assessing: boolean;
  error: string | null;
  pip: boolean;
  site: number;
  night: boolean;
};
export type TourState = {
  chapter: number;
  mode: "walk" | "main" | "lesson" | "game";
  film: boolean;
  continuous: boolean;
  game: Run | null;
  completed: GameId[];
  gameStars: Partial<Record<GameId, 0 | 1 | 2 | 3>>;
  main: Playback;
  trial: (ComparisonClock & { origin: Study }) | null;
  paused: boolean;
  panel: Dock | null;
  pin: Probe | null;
  hover: Probe | null;
  seen: number[];
  lesson: Lesson;
  courses: Record<Lesson, Playback>;
  inputs: Inputs;
};
const idle = (): Playback => ({ time: 0, playing: false });
export function initial(): TourState {
  return {
    chapter: 18,
    mode: "walk",
    film: false,
    continuous: false,
    game: null,
    completed: [],
    gameStars: {},
    main: idle(),
    trial: null,
    paused: false,
    panel: null,
    pin: null,
    hover: null,
    seen: [],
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
  return s.game ?? s.trial ?? (s.mode === "lesson" ? s.courses[s.lesson] : s.main);
}
export function isPlaying(s: TourState) {
  return !s.paused && s.panel !== "details" && ((s.mode === "walk" && !s.trial) || clockOf(s).playing);
}
function withClock(s: TourState, clock: Playback) {
  if (s.game) return { game: { ...s.game, ...clock } };
  if (s.trial) return { trial: { ...s.trial, ...clock } };
  if (s.mode === "lesson") return { courses: { ...s.courses, [s.lesson]: clock } };
  return { main: clock };
}
export function duration(s: TourState) {
  if (s.game) return gameSeconds;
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
  if (state.game) {
    const { settings, result, time, pip, site, night } = state.game;
    const { phase, downstream, chapter } = challenge(settings.id);
    const progress = time / gameSeconds;
    return [
      {
        act: chapterAt(site).act,
        chapter: site,
        phase,
        progress,
        ...(settings.id === 5 ? { night } : {}),
        ...(pip ? { downstream: site === downstream ? chapter : downstream } : {}),
        ...(result ? { game: { ...replay(result, progress), settings } } : {}),
      },
    ];
  }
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
  onPickArcadeSluice = (levelId: ArcadeLevelId) => this.openGame(levelId);
  isArcadeActive = () => this.state.mode === "game" && !!this.state.game;
  isPinned = () => !!this.state.pin;
  resolveStageScript = (study: Study) => {
    if (this.isArcadeActive() || study.game) return undefined;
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
    if (old.game && patch.mode && patch.mode !== "game") {
      this.client.dispose();
      this.beforeGame = undefined;
      patch = { ...patch, game: null };
    }
    this.state = { ...old, ...patch };
    if (patch.mode === "walk" || patch.mode === "game") this.state.film = false;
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
  recordArcadeVictory = (levelId: ArcadeLevelId, stars: StarCount) => {
    const prev = this.state.gameStars[levelId] ?? 0;
    const best = Math.max(prev, stars) as 0 | 1 | 2 | 3;
    const completed =
      stars > 0 && !this.state.completed.includes(levelId)
        ? [...this.state.completed, levelId]
        : this.state.completed;
    const act = chapterAt(challenge(levelId).chapter).act;
    const seen = this.state.seen.includes(act) ? this.state.seen : [...this.state.seen, act];
    this.update(
      {
        completed,
        seen,
        gameStars: { ...this.state.gameStars, [levelId]: best },
      },
      false,
    );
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
    if (s.game) {
      if (!pin) {
        const hover =
          target &&
          target.kind !== "anchor" &&
          challenge(s.game.settings.id).path.some((n) => n === target.chapter)
            ? target
            : null;
        if (s.hover !== hover) this.update({ hover }, false);
      } else if (target) {
        if (target.kind === "anchor") return;
        const settings = s.game.settings;
        if (settings.id === 5 && target.kind === "tower") this.tune({ source: target.index });
        else if (settings.id === 2 && target.kind === "side") this.linkSocket(target.index);
        else if (settings.id === 3 && target.kind === "court" && target.chapter === 21)
          this.tune({ share: !settings.share });
        else if (settings.id === 4 && target.kind === "court" && target.chapter === 35 && target.index === 1)
          this.tune({ docks: settings.docks === 1 ? 2 : 1 });
        else if (challenge(s.game.settings.id).path.some((n) => n === target.chapter))
          this.watch(target.chapter);
      }
      return;
    }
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
    if (this.state.game) {
      this.exitGame();
      return;
    }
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
    if (s.mode === "lesson" || s.game) return;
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
  private client = new GameClient((reply) => {
    const game = this.state.game;
    if (!game) return;
    if ("error" in reply) {
      this.update({ game: { ...game, error: reply.error, playing: false, assessing: false, result: null } });
      return;
    }
    if (reply.result.id !== game.settings.id) return;
    const result = reply.result;
    const completed =
      result.passed && !this.state.completed.includes(result.id)
        ? [...this.state.completed, result.id]
        : this.state.completed;
    const playback = game.assessing ? {} : { time: 0, playing: true };
    this.update({ completed, game: { ...game, result, error: null, assessing: false, ...playback } });
  });
  dispose = () => this.client.dispose();
  private beforeGame: (Bookmark & Pick<TourState, "mode">) | undefined;
  exitGame = () => {
    const before = this.beforeGame;
    if (!before) return;
    const { restoreView, ...state } = before;
    this.update({ ...state, panel: null, hover: null, pin: null }, false);
    restoreView?.();
  };
  openGame = (id: GameId) => {
    if (!this.state.game) {
      const { mode, film, paused } = this.state;
      this.beforeGame = { mode, film, paused, restoreView: this.stage?.bookmark() };
    }
    const settings = starting(id);
    const game: Run = {
      settings,
      result: null,
      assessing: false,
      error: null,
      pip: false,
      site: arcadeLevelMeta(id).primaryCourt,
      night: id === 5,
      ...idle(),
    };
    this.update(
      { game, mode: "game", panel: null, pin: null, hover: null, trial: null, paused: false },
      false,
    );
    this.stage?.select("focus", arcadeCameraTarget(id));
  };
  linkSocket = (index: number) => {
    const settings = this.state.game?.settings;
    if (settings?.id !== 2) return;
    // The second socket is downstream of the first one on the brass rail.
    const extra = index === 0 ? (settings.extra ? 0 : 1) : settings.extra === 2 ? 1 : 2;
    this.tune({ extra });
  };
  tune = (change: Partial<Omit<Settings, "id">>) => {
    const game = this.state.game;
    if (!game) return;
    const settings = { ...game.settings, ...change };
    // Reading another rank or changing the diagnosis does not repeat the
    // incident. Only a new physical configuration calls for a fresh replay.
    const assessing =
      game.settings.id === 5 && !!game.result && settings.utilization === game.settings.utilization;
    this.update({
      paused: assessing && this.state.paused,
      panel: this.state.panel ? "challenge" : null,
      hover: null,
      game: { ...game, settings, assessing, error: null, ...(assessing ? {} : { ...idle(), result: null }) },
    });
    this.client.run(settings);
  };
  watch = (site: number) => {
    const game = this.state.game;
    if (!game) return;
    this.update({ hover: null, game: { ...game, site } }, false);
    this.aim(site);
  };
  flipLight = () => {
    const game = this.state.game;
    if (game) this.update({ game: { ...game, night: !game.night } });
  };
  follow = () => {
    const game = this.state.game;
    if (game) this.update({ game: { ...game, pip: !game.pip } });
  };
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
    if (s.game && !s.game.result) return;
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
  };
  private clockAt(time: number, playing: boolean) {
    const s = this.state;
    const c = { time, playing };
    const chapter = s.mode === "main" && !s.trial ? mainStudy(s.chapter, time).chapter : s.chapter;
    this.state = { ...s, ...withClock(s, c), chapter };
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
