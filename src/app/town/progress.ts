import { actAt, chapterAt, chapterStep, mainStudy } from "../../content/town/course";
import { lessonNames, lessons } from "../../content/town/lessons";
import { shotSeconds } from "../../sim/town/demonstration";
import type { GameId } from "../../sim/town/replay";
import { defaults } from "../../sim/town/samples";
import { initial, type Tour, type TourState } from "./tour";

export const progressKey = "infra-lab:water-town:v1";
const legacyKey = "infra-lab:visited-acts:v5";
function read(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
function ids(list: unknown, max: number): number[] {
  return Array.isArray(list)
    ? [...new Set(list.filter((n) => Number.isInteger(n) && n > 0 && n <= max))]
    : [];
}
function time(value: unknown, count: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(value, shotSeconds * count))
    : 0;
}
export function restore(): TourState {
  const state = initial();
  const old = ids(read(legacyKey), 8);
  const saved = read(progressKey);
  state.seen = ids([...old, ...ids(saved?.seen, 8)], 8);
  if (!saved) {
    // The old Set stored the order of first visits, with no intra-act time.
    const last = old.at(-1);
    if (last) state.chapter = actAt(last).steps[0]!.chapters[0]!;
    return state;
  }
  state.completed = ids(saved.completed, 5) as GameId[];
  if (saved.gameStars && typeof saved.gameStars === "object") {
    for (const id of [1, 2, 3, 4, 5] as const) {
      const v = (saved.gameStars as Record<string, unknown>)[String(id)];
      if (v === 1 || v === 2 || v === 3) {
        state.gameStars[id] = v;
        if (!state.completed.includes(id)) state.completed.push(id);
      }
    }
  }
  if (Number.isInteger(saved.chapter) && saved.chapter > 0 && saved.chapter <= 40) {
    state.chapter = saved.chapter;
    const act = actAt(chapterAt(state.chapter).act);
    const t = time(saved.main, act.steps.length);
    state.main.time =
      mainStudy(state.chapter, t).chapter === state.chapter ? t : chapterStep(state.chapter) * shotSeconds;
  }
  const inputs = structuredClone(defaults);
  for (const key of lessonNames) {
    const topic = lessons[key];
    state.courses[key].time = time(saved.courses?.[key], topic.phases.length);
    for (const dial of topic.controls) {
      const value = saved.inputs?.[key]?.[dial.key];
      if (!Number.isFinite(value)) continue;
      const valid = dial.values
        ? dial.values.includes(value)
        : value >= dial.min && value <= dial.max && (value - dial.min) % dial.step === 0;
      if (valid) Object.assign(inputs[key], { [dial.key]: value });
    }
  }
  inputs.benchmark.closed = saved.inputs?.benchmark?.closed === true;
  state.inputs = inputs;
  return state;
}
export function remember(tour: Tour) {
  // Never persist the playback flag, cursor, worker payload or transient panels.
  const save = () => {
    const { seen, completed, gameStars, main, chapter, courses, inputs } = tour.get();
    const data = {
      seen,
      completed,
      gameStars,
      main: main.time,
      chapter,
      inputs,
      courses: Object.fromEntries(lessonNames.map((k) => [k, courses[k].time])),
    };
    try {
      localStorage.setItem(progressKey, JSON.stringify(data));
    } catch {
      // Private browsing and read-only embedding still support the whole tour.
    }
  };
  let last = tour.get();
  const off = tour.subscribe(() => {
    const s = tour.get();
    if (
      s.seen !== last.seen ||
      s.completed !== last.completed ||
      s.gameStars !== last.gameStars ||
      s.inputs !== last.inputs ||
      s.chapter !== last.chapter ||
      s.paused !== last.paused ||
      s.mode !== last.mode
    )
      save();
    last = s;
  });
  window.addEventListener("pagehide", save);
  return () => {
    off();
    window.removeEventListener("pagehide", save);
    save();
  };
}
