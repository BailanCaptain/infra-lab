import { actAt, chapterAt } from "../../content/town/course";
import { lessonNames, lessons } from "../../content/town/lessons";
import { shotSeconds } from "../../sim/town/demonstration";
import {
  INITIAL_PROGRESSION,
  isChapterUnlocked,
  sanitizeProgression,
  unlockUpToChapter,
} from "../../sim/town/progression";
import { defaults } from "../../sim/town/samples";
import { initial, type Tour, type TourState } from "./tour";

export const progressKey = "infra-lab:water-town:v2";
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
  const rawSaved = read(progressKey);
  const saved =
    rawSaved && typeof rawSaved === "object" && !Array.isArray(rawSaved)
      ? (rawSaved as Record<string, unknown>)
      : null;
  state.seen = ids([...old, ...ids(saved?.seen, 8)], 8);
  if (!saved) return state;
  if (
    typeof saved.chapter === "number" &&
    Number.isInteger(saved.chapter) &&
    saved.chapter > 0 &&
    saved.chapter <= 40
  ) {
    state.chapter = saved.chapter;
    const act = actAt(chapterAt(state.chapter).act);
    state.main.time = time(saved.main, act.steps.length);
  }
  state.progression =
    "progression" in saved && saved.progression !== undefined
      ? sanitizeProgression(saved.progression)
      : unlockUpToChapter(INITIAL_PROGRESSION, state.chapter);
  // Clamp restored resume chapter to unlocked acts so deep-link reloads never spawn behind locked barriers.
  if (!isChapterUnlocked(state.progression, state.chapter)) {
    state.chapter = state.progression.unlockedChapter;
    state.main.time = 0;
  }

  const inputs = structuredClone(defaults);
  const savedCourses =
    saved.courses && typeof saved.courses === "object" && !Array.isArray(saved.courses)
      ? (saved.courses as Record<string, unknown>)
      : undefined;
  const savedInputs =
    saved.inputs && typeof saved.inputs === "object" && !Array.isArray(saved.inputs)
      ? (saved.inputs as Record<string, Record<string, unknown> | undefined>)
      : undefined;
  for (const key of lessonNames) {
    const topic = lessons[key];
    state.courses[key].time = time(savedCourses?.[key], topic.phases.length);
    for (const dial of topic.controls) {
      const value = savedInputs?.[key]?.[dial.key];
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      const valid = dial.values
        ? dial.values.includes(value)
        : value >= dial.min && value <= dial.max && (value - dial.min) % dial.step === 0;
      if (valid) Object.assign(inputs[key], { [dial.key]: value });
    }
  }
  inputs.benchmark.closed = savedInputs?.benchmark?.closed === true;
  state.inputs = inputs;
  return state;
}

export function remember(tour: Tour) {
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  // Never persist the playback flag, cursor, or transient panels.
  const save = () => {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    const { seen, progression, persistedProgression, main, chapter, courses, inputs } = tour.get();
    const effectiveProg = persistedProgression ?? progression;
    const safeChapter = isChapterUnlocked(effectiveProg, chapter) ? chapter : effectiveProg.unlockedChapter;
    const safeMainTime = safeChapter === chapter ? main.time : 0;
    const data = {
      seen,
      progression: effectiveProg,
      main: safeMainTime,
      chapter: safeChapter,
      inputs,
      courses: Object.fromEntries(lessonNames.map((k) => [k, courses[k].time])),
    };
    try {
      localStorage.setItem(progressKey, JSON.stringify(data));
    } catch {
      // Private browsing and read-only embedding still support the whole tour.
    }
  };
  const scheduleSave = () => {
    if (pendingTimer !== null) return;
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      save();
    }, 180);
  };
  let last = tour.get();
  const off = tour.subscribe(() => {
    const s = tour.get();
    if (
      s.seen !== last.seen ||
      s.progression !== last.progression ||
      s.inputs !== last.inputs ||
      s.chapter !== last.chapter ||
      s.paused !== last.paused ||
      s.mode !== last.mode
    ) {
      save();
    } else if (s.main.time !== last.main.time || s.courses !== last.courses) {
      scheduleSave();
    }
    last = s;
  });
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", save);
  }
  return () => {
    off();
    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", save);
    }
    save();
  };
}
