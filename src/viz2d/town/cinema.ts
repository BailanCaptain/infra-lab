import { type Study, shotSeconds } from "../../sim/town/demonstration";
import { registerSkyCinema1To4 } from "./films/sky-cinema-1to4.js";
import { registerSkyCinema5To8 } from "./films/sky-cinema-5to8.js";
import { benchmarkScenes } from "./films/workshop-benchmark.js";
import { drawComparison } from "./films/workshop-comparison.js";
import { hardwareScenes, networkScenes, requestScenes } from "./films/workshop-devices.js";
import { Drawing, type FilmTheme, type FrameBox } from "./films/workshop-drawing.js";

interface Film {
  phases: readonly unknown[];
  render(
    ctx: CanvasRenderingContext2D,
    box: FrameBox,
    phase: number,
    progress: number,
    seconds: number,
    theme: FilmTheme,
  ): void;
}

function loadFilms() {
  const registry: Record<string, Record<number, Film>> = {};
  registerSkyCinema1To4(registry);
  registerSkyCinema5To8(registry);
  return { ...registry.SkyCinema1To4, ...registry.SkyCinema5To8 };
}

const films = loadFilms();
const lessons = {
  request: requestScenes,
  hardware: hardwareScenes,
  network: networkScenes,
  benchmark: benchmarkScenes,
};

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
      const film = films[act]!;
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
export function mountFilm(canvas: HTMLCanvasElement, theme: FilmTheme, select: () => Study | undefined) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建绘图画布");
  const drawing = new Drawing();
  const frame = { x: 0, y: 0, w: 0, h: 0 };
  const labels = prepareLabels(ctx, frame, theme);
  let last: Study | undefined;
  // Numeric chips in the original films also contain Chinese. Use the
  // site's explicit CJK fallbacks instead of paying for a system-wide
  // glyph search on the first cut. Measure and paint with the same face.
  const mono = getComputedStyle(canvas).getPropertyValue("--journey-font-mono").trim();
  function captionFont(font: string, value: string) {
    if (!mono || !font.endsWith("monospace") || !/\p{Script=Han}/u.test(value)) return font;
    const size = font.indexOf("px ");
    return size < 0 ? font : font.slice(0, size + 3) + mono;
  }
  const measure = ctx.measureText;
  ctx.measureText = (value) => {
    const previous = ctx.font;
    const next = captionFont(previous, value);
    if (next === previous) return measure.call(ctx, value);
    ctx.font = next;
    const metrics = measure.call(ctx, value);
    ctx.font = previous;
    return metrics;
  };
  // The dimmed experts in the old film shrink with the aperture. Enforce
  // the type floor after the local transform, on this surface alone.
  const text = ctx.fillText;
  let pixelsPerCss = 1;
  ctx.fillText = (value, x, y, maxWidth) => {
    const label = String(value).replace(/(^|[=\s[(,])-(?=\d)/g, "$1−");
    const font = ctx.font;
    const size = /([\d.]+)px/.exec(font);
    const { a, b } = ctx.getTransform();
    const minimum = (12.1 * pixelsPerCss) / Math.hypot(a, b);
    const grow = size && Number(size[1]) < minimum && Number.isFinite(minimum);
    const face = captionFont(
      grow ? font.replace(size[0], `${Math.ceil(minimum * 100) / 100}px`) : font,
      label,
    );
    if (face !== font) ctx.font = face;
    if (!labels.record(label)) text.call(ctx, label, x, y, maxWidth);
    if (face !== font) ctx.font = font;
  };
  function draw(study?: Study) {
    if (!study || !frame.w || !ctx) return;
    const { act, phase, progress, lesson, branch } = study;
    if (
      last &&
      last.act === act &&
      last.phase === phase &&
      last.lesson?.sample === lesson?.sample &&
      last.branch?.test === branch?.test &&
      (branch || last.progress === progress)
    )
      return;
    ctx.clearRect(0, 0, frame.w, frame.h);
    if (branch) {
      drawComparison(ctx, frame, theme, undefined, act, phase);
    } else if (lesson) {
      drawing.render(ctx, frame, theme, undefined, lessons[lesson.key][phase]!, progress, lesson.sample);
    } else {
      films[act]!.render(ctx, frame, phase, progress, (phase + progress) * shotSeconds, theme);
      if (last?.act === act && last.phase === phase && progress > last.progress && progress >= 0.03) {
        labels.advance(study);
      }
    }
    last = study;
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
      observer.disconnect();
      ctx.fillText = text;
      ctx.measureText = measure;
    },
  };
}
