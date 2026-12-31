import { type Study, shotSeconds } from "../../sim/town/demonstration";
import { playbackChunk } from "./clock";
import { Drawing, type FilmTheme, type FrameBox } from "./films/workshop-drawing.js";

interface FilmPhaseMeta {
  readonly title?: string;
  readonly label?: string;
  readonly caption?: string;
  readonly subtitle?: string;
}

interface Film {
  phases: readonly FilmPhaseMeta[];
  render(
    ctx: CanvasRenderingContext2D,
    box: FrameBox,
    phase: number,
    progress: number,
    seconds: number,
    theme: FilmTheme,
  ): void;
}

type LessonKey = "request" | "hardware" | "network" | "benchmark";
type LessonSceneFn = (d: Drawing, p: number, data: unknown) => void;
type ComparisonDrawFn = (
  ctx: CanvasRenderingContext2D,
  box: FrameBox,
  theme: FilmTheme,
  palette: undefined,
  act: number,
  phase: number,
) => void;

export type UnifiedCinemaStudy = Study & {
  /** Optional unified single-Act normalized timeline progress `u ∈ [0, 1]`. */
  readonly actProgress?: number;
};

export interface ResolvedCinemaShot {
  readonly phase: number;
  readonly progress: number;
  readonly seconds: number;
  readonly phaseCount: number;
}

const ACT_PHASE_COUNTS: readonly number[] = [3, 3, 3, 4, 4, 4, 6, 4];

const loadedFilms: Record<number, Film> = {};
let loading1To4: Promise<void> | null = null;
let loading5To8: Promise<void> | null = null;
let comparisonDraw: ComparisonDrawFn | null = null;
let loadingComparison: Promise<void> | null = null;
const loadedLessons: Partial<Record<LessonKey, readonly LessonSceneFn[]>> = {};
let loadingDevices: Promise<void> | null = null;
let loadingBenchmark: Promise<void> | null = null;

const loadFirstActs = playbackChunk("sky-cinema-1to4", () => import("./films/sky-cinema-1to4.js"));
const loadLastActs = playbackChunk("sky-cinema-5to8", () => import("./films/sky-cinema-5to8.js"));

function ensureActFilm(act: number): Promise<void> | null {
  if (loadedFilms[act]) return null;
  if (act <= 4) {
    if (!loading1To4) {
      loading1To4 = loadFirstActs()
        .then(({ registerSkyCinema1To4 }) => {
          const registry: Record<string, Record<number, Film>> = {};
          registerSkyCinema1To4(registry);
          Object.assign(loadedFilms, registry.SkyCinema1To4);
        })
        .catch((err) => {
          loading1To4 = null;
          throw err;
        });
    }
    return loading1To4;
  }
  if (!loading5To8) {
    loading5To8 = loadLastActs()
      .then(({ registerSkyCinema5To8 }) => {
        const registry: Record<string, Record<number, Film>> = {};
        registerSkyCinema5To8(registry);
        Object.assign(loadedFilms, registry.SkyCinema5To8);
      })
      .catch((err) => {
        loading5To8 = null;
        throw err;
      });
  }
  return loading5To8;
}

export async function prefetchActCinema(act = 1): Promise<void> {
  await ensureActFilm(act);
}

function ensureComparison(): Promise<void> | null {
  if (comparisonDraw) return null;
  if (!loadingComparison) {
    loadingComparison = import("./films/workshop-comparison.js")
      .then(({ drawComparison }) => {
        comparisonDraw = drawComparison as ComparisonDrawFn;
      })
      .catch((err) => {
        loadingComparison = null;
        throw err;
      });
  }
  return loadingComparison;
}

function ensureLesson(key: LessonKey): Promise<void> | null {
  if (loadedLessons[key]) return null;
  if (key === "benchmark") {
    if (!loadingBenchmark) {
      loadingBenchmark = import("./films/workshop-benchmark.js")
        .then(({ benchmarkScenes }) => {
          loadedLessons.benchmark = benchmarkScenes as readonly LessonSceneFn[];
        })
        .catch((err) => {
          loadingBenchmark = null;
          throw err;
        });
    }
    return loadingBenchmark;
  }
  if (!loadingDevices) {
    loadingDevices = import("./films/workshop-devices.js")
      .then(({ hardwareScenes, networkScenes, requestScenes }) => {
        loadedLessons.request = requestScenes as readonly LessonSceneFn[];
        loadedLessons.hardware = hardwareScenes as readonly LessonSceneFn[];
        loadedLessons.network = networkScenes as readonly LessonSceneFn[];
      })
      .catch((err) => {
        loadingDevices = null;
        throw err;
      });
  }
  return loadingDevices;
}

export function actCinemaPhaseCount(act: number): number {
  return loadedFilms[act]?.phases.length ?? ACT_PHASE_COUNTS[act - 1] ?? 1;
}

export function actCinemaPhases(act: number): readonly FilmPhaseMeta[] {
  return loadedFilms[act]?.phases ?? [];
}

/**
 * Map a unified single-Act flagship timeline progress `u ∈ [0, 1]` onto `SkyCinema[act]`'s
 * internal vector diagrams (`[3,3,3,4,4,4,6,4]`) along one continuous zero-cut playhead.
 */
export function resolveActCinemaShot(act: number, u: number): ResolvedCinemaShot {
  const phaseCount = actCinemaPhaseCount(act);
  const clampedU = Number.isFinite(u) ? Math.min(1, Math.max(0, u)) : 0;
  const scaled = clampedU * phaseCount;
  const phase = Math.min(
    phaseCount - 1,
    Math.max(0, Math.floor(scaled >= phaseCount ? phaseCount - 1 : scaled)),
  );
  const progress = clampedU >= 1 ? 1 : Math.min(1, Math.max(0, scaled - phase));
  const seconds = (phase + progress) * shotSeconds;
  return { phase, progress, seconds, phaseCount };
}

function resolveStudyShot(study: UnifiedCinemaStudy): ResolvedCinemaShot {
  if (typeof study.actProgress === "number") {
    return resolveActCinemaShot(study.act, study.actProgress);
  }
  const phaseCount = actCinemaPhaseCount(study.act);
  const phase = Math.min(phaseCount - 1, Math.max(0, Math.trunc(study.phase)));
  const progress = Number.isFinite(study.progress) ? Math.min(1, Math.max(0, study.progress)) : 0;
  return {
    phase,
    progress,
    seconds: (phase + progress) * shotSeconds,
    phaseCount,
  };
}

// A cut can introduce dozens of CJK labels in different monospace fallbacks.
// Rehearse the outgoing caption and the next shot under an empty clip. Measure
// one label per advancing frame on the SAME canvas, without a second clock or
// changing the study, drawing buffer, or the legacy films' layout.
function prepareLabels(ctx: CanvasRenderingContext2D, frame: FrameBox, theme: FilmTheme) {
  const pending = new Map<string, Set<string>>();
  let collecting = false;
  let current: Film | undefined;
  let step = -1;
  let prepared = false;
  function collect(film: Film, index: number, p: number) {
    ctx.save();
    ctx.beginPath();
    ctx.clip();
    collecting = true;
    try {
      film.render(ctx, frame, index, p, (index + p) * shotSeconds, theme);
    } finally {
      collecting = false;
      ctx.restore();
    }
  }
  return {
    record(label: string) {
      if (!collecting) return false;
      const font = ctx.font;
      const labels = pending.get(font);
      if (labels) labels.add(label);
      else pending.set(font, new Set([label]));
      return true;
    },
    advance({ act, phase, progress }: Study) {
      const film = loadedFilms[act];
      if (!film) return;
      if (current !== film || step !== phase) {
        current = film;
        step = phase;
        prepared = false;
        pending.clear();
        collect(film, phase, 0.98);
      } else if (!prepared && progress >= 0.35 && phase + 1 < film.phases.length) {
        prepared = true;
        collect(film, phase + 1, 0.02);
      } else if (pending.size) {
        const [font, labels] = pending.entries().next().value!;
        const label = labels.values().next().value!;
        ctx.save();
        ctx.font = font;
        ctx.measureText(label);
        ctx.restore();
        labels.delete(label);
        if (!labels.size) pending.delete(font);
      }
    },
  };
}

// Rerender the original vectors at the output resolution. The playhead is the
// town's deterministic study, never the ambient water / particle clock.
export interface MountFilmHooks {
  readonly onState?: (state: "loading" | "ready" | "error") => void;
}

export function mountFilm(
  canvas: HTMLCanvasElement,
  theme: FilmTheme,
  select: () => UnifiedCinemaStudy | undefined,
  hooks?: MountFilmHooks,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建绘图画布");
  const drawing = new Drawing();
  const frame = { x: 0, y: 0, w: 0, h: 0 };
  const labels = prepareLabels(ctx, frame, theme);
  let last: Study | undefined;
  let disposed = false;
  // Numeric chips in the original films also contain Chinese. Use the
  // site's explicit CJK fallbacks instead of paying for a system-wide
  // glyph search on the first cut. Measure and paint with the same face.
  const mono = getComputedStyle(canvas).getPropertyValue("--journey-font-mono").trim();
  function captionFont(font: string, value: string) {
    if (!mono || !font.endsWith("monospace") || !/\p{Script=Han}/u.test(value)) return font;
    const size = font.indexOf("px ");
    return size < 0 ? font : font.slice(0, size + 3) + mono;
  }
  // Enforce the >= 12 CSS px legibility floor after the local transform on BOTH
  // measureText and fillText so pill boxes never underestimate glyph width.
  let pixelsPerCss = 1;
  function normalizeLabel(value: string): string {
    return String(value).replace(/(^|[=\s(,])-(?=\d)/g, "$1\u2212");
  }
  function effectiveFont(font: string, label: string): string {
    const size = /([\d.]+)px/.exec(font);
    const { a, b } = ctx!.getTransform();
    const minimum = (12.1 * pixelsPerCss) / Math.hypot(a, b);
    const grow = size && Number(size[1]) < minimum && Number.isFinite(minimum);
    return captionFont(grow ? font.replace(size[0], `${Math.ceil(minimum * 100) / 100}px`) : font, label);
  }
  const measure = ctx.measureText;
  ctx.measureText = (value) => {
    const label = normalizeLabel(value);
    const previous = ctx.font;
    const next = effectiveFont(previous, label);
    if (next === previous) return measure.call(ctx, label);
    ctx.font = next;
    const metrics = measure.call(ctx, label);
    ctx.font = previous;
    return metrics;
  };
  const text = ctx.fillText;
  ctx.fillText = (value, x, y, maxWidth) => {
    const label = normalizeLabel(value);
    const font = ctx.font;
    const face = effectiveFont(font, label);
    if (face !== font) ctx.font = face;
    if (!labels.record(label)) text.call(ctx, label, x, y, maxWidth);
    if (face !== font) ctx.font = font;
  };
  let pendingPromise: Promise<void> | null = null;
  let failed: Study | undefined;
  let reportedState: "loading" | "ready" | "error" | null = null;
  const emitState = (next: "loading" | "ready" | "error", force = false) => {
    if (disposed || (!force && reportedState === next)) return;
    reportedState = next;
    hooks?.onState?.(next);
  };
  const redrawLater = (pending: Promise<void>) => {
    if (pendingPromise === pending) return;
    last = undefined;
    pendingPromise = pending;
    emitState("loading", true);
    void pending.then(
      () => {
        if (disposed || pendingPromise !== pending) return;
        pendingPromise = null;
        draw(select());
      },
      (error) => {
        if (disposed || pendingPromise !== pending) return;
        pendingPromise = null;
        failed = select();
        console.error(error);
        emitState("error");
      },
    );
  };
  function draw(study?: UnifiedCinemaStudy) {
    if (disposed || !study || !frame.w || !ctx) return;
    const { act, lesson, branch } = study;
    // Leave a failed import on the retry UI instead of requesting it every rAF.
    if (failed) {
      if (failed.act === act && failed.lesson?.key === lesson?.key && failed.branch?.test === branch?.test)
        return;
      failed = undefined;
    }
    const resolved = !branch && !lesson ? resolveStudyShot(study) : null;
    const phase = resolved ? resolved.phase : study.phase;
    const progress = resolved ? resolved.progress : study.progress;
    const normalizedStudy: Study = resolved ? { ...study, phase, progress } : study;
    if (
      last &&
      last.act === act &&
      last.phase === phase &&
      last.lesson?.sample === lesson?.sample &&
      last.branch?.test === branch?.test &&
      (branch || last.progress === progress)
    )
      return;
    const pending = branch
      ? ensureComparison()
      : lesson
        ? ensureLesson(lesson.key as LessonKey)
        : ensureActFilm(act);
    if (pending) {
      redrawLater(pending);
      return;
    }
    // Switching back to a cached act also retires the previous in-flight chunk.
    pendingPromise = null;
    ctx.clearRect(0, 0, frame.w, frame.h);
    if (branch) {
      comparisonDraw!(ctx, frame, theme, undefined, act, phase);
    } else if (lesson) {
      const key = lesson.key as LessonKey;
      drawing.render(ctx, frame, theme, undefined, loadedLessons[key]![phase]!, progress, lesson.sample);
    } else {
      loadedFilms[act]!.render(ctx, frame, phase, progress, resolved!.seconds, theme);
      if (last?.act === act && last.phase === phase && progress > last.progress && progress >= 0.03) {
        labels.advance(normalizedStudy);
      }
    }
    last = normalizedStudy;
    emitState("ready");
  }
  function resize() {
    // Use a real backing store even on a 1x monitor. Never magnify a bitmap.
    const density = Math.max(1.5, Math.min(window.devicePixelRatio, 2));
    const width = Math.round(canvas.clientWidth * density);
    const height = Math.round(canvas.clientHeight * density);
    if (width === frame.w && height === frame.h) return;
    pixelsPerCss = width / canvas.clientWidth;
    canvas.width = frame.w = width;
    canvas.height = frame.h = height;
    last = undefined;
    draw(select());
  }
  const observer = new ResizeObserver(resize);
  resize();
  observer.observe(canvas);
  return {
    draw,
    dispose() {
      disposed = true;
      observer.disconnect();
      ctx.fillText = text;
      ctx.measureText = measure;
    },
  };
}
