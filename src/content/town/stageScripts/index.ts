import { shotSeconds, type Trial } from "../../../sim/town/demonstration";
import type { Inputs } from "../../../sim/town/samples";
import { allFlagshipStageScripts, resolveActFlagshipScript } from "../actFlagships";
import { actAt } from "../course";
import { experiment, type Lesson, lessonSites } from "../lessons";
import { act5WestBankScripts } from "./act5WestBank";
import type { ArtisanId, StepStageScript } from "./types";

export {
  ACT_FLAGSHIPS,
  allFlagshipStageScripts,
  resolveActFlagshipScript,
} from "../actFlagships";
export { act5WestBankScripts } from "./act5WestBank";
export * from "./types";

const ACT_ARTISANS: Record<number, ArtisanId> = {
  1: "carver",
  2: "optician",
  3: "sampler",
  4: "timekeeper",
  5: "researcher",
  6: "forgesmith",
  7: "ferryman",
  8: "watchkeeper",
};

/**
 * 1 Act = 1 Flagship Animation:
 * Every Act resolves to its single zero-cut Enclave centerpiece script regardless
 * of internal SkyCinema sub-phase index.
 */
export function resolveStageScript(act: number, _phase = 0, branchTest?: Trial): StepStageScript {
  if (act === 5 && branchTest === "prefix") return act5WestBankScripts[1];
  if (act === 5 && branchTest === "long") return act5WestBankScripts[3];
  return resolveActFlagshipScript(act);
}

export function resolveLessonStageScript(lessonKey: Lesson, inputs: Inputs, phase: number): StepStageScript {
  const exp = experiment(lessonKey, inputs);
  const safePhase = Math.max(0, Math.min(exp.phases.length - 1, phase));
  const current = exp.phases[safePhase]!;
  const chapter = lessonSites[lessonKey];
  const actNum = actAt(1) ? (chapter <= 16 ? 4 : chapter <= 29 ? 6 : chapter <= 35 ? 7 : 8) : 4;
  const artisan = ACT_ARTISANS[actNum] ?? "timekeeper";
  const [kpiLabel, kpiVal, kpiUnit] = exp.metric;

  return {
    act: actNum,
    phase: safePhase,
    durationSec: shotSeconds,
    spotlight: { chapters: [chapter], radiusMetres: 5.8 },
    beats: [
      {
        kind: "conflict",
        range: [0, 0.34],
        chip: "提出疑问",
        story: current.title,
        kpi: { label: String(kpiLabel), value: `${kpiVal} ${kpiUnit}`, tone: "action" },
        cameraTargets: [{ kind: "court", chapter }],
      },
      {
        kind: "trigger",
        range: [0.34, 0.68],
        chip: current.label,
        story: current.caption,
        kpi: { label: String(kpiLabel), value: `${kpiVal} ${kpiUnit}`, tone: "kv" },
        cameraTargets: [{ kind: "court", chapter }],
      },
      {
        kind: "resolve",
        range: [0.68, 1],
        chip: "实验读数",
        story: current.caption,
        kpi: { label: String(kpiLabel), value: `${kpiVal} ${kpiUnit}`, tone: "success" },
        cameraTargets: [{ kind: "court", chapter }],
      },
    ],
    badges: [
      {
        id: `lesson-${lessonKey}-${safePhase}`,
        anchor: { kind: "court", chapter, offsetY: 0.78 },
        text: `${current.label} · ${kpiVal} ${kpiUnit}`,
        tone: "kv",
        visibleRange: [0, 1],
        priority: 2,
      },
    ],
    artisans: [{ role: artisan, pose: "action", range: [0, 1], bubbleText: `⚡ ${current.label}` }],
    archetype: { kind: "generic-court", primaryChapter: chapter },
  };
}

export function allStageScripts(): readonly StepStageScript[] {
  return allFlagshipStageScripts();
}
