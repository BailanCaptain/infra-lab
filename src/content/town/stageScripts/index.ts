import { ids, tokens } from "../../../sim/town/chain";
import { shotSeconds } from "../../../sim/town/demonstration";
import type { Inputs } from "../../../sim/town/samples";
import { actAt, acts, contrast, trialsAt } from "../course";
import { courtName } from "../courts";
import { experiment, type Lesson, lessonSites } from "../lessons";
import { act5WestBankScripts } from "./act5WestBank";
import type { ArtisanId, StepStageScript } from "./types";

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

const fallbackCache = new Map<string, StepStageScript>();

function buildFallbackScript(actNum: number, phase: number): StepStageScript {
  const key = `${actNum}:${phase}`;
  const hit = fallbackCache.get(key);
  if (hit) return hit;

  const act = actAt(actNum);
  const safePhase = Math.max(0, Math.min(act.steps.length - 1, phase));
  const step = act.steps[safePhase]!;
  const primaryChapter = step.chapters[0] ?? 1;
  const trialKey = trialsAt(actNum, safePhase)[0];
  const comp = trialKey ? contrast(trialKey) : undefined;
  const caseA = comp?.cases[0];
  const caseB = comp?.cases[1];
  const artisan = ACT_ARTISANS[actNum] ?? "carver";
  const venue = courtName(primaryChapter);

  const isAct1Forge = actNum === 1 && safePhase === 0;
  const script: StepStageScript = {
    act: actNum,
    phase: safePhase,
    durationSec: 6.8,
    spotlight: { chapters: step.chapters, radiusMetres: 6.0 },
    beats: [
      {
        kind: "conflict",
        range: [0, 0.34],
        chip: (caseA ?? "原初痛点").slice(0, 6),
        story: isAct1Forge
          ? "整句「我喜欢猫」直接送入机器无法查表，必须先切分成标准活字词块！"
          : `${venue}：${caseA ? `若采用「${caseA}」，流水线遭遇瓶颈停滞。` : step.title}`,
        kpi: {
          label: venue,
          value: caseA ?? `${step.label} · 待触发`,
          tone: "danger",
        },
        cameraTargets: [{ kind: "court", chapter: primaryChapter }],
      },
      {
        kind: "trigger",
        range: [0.34, 0.68],
        chip: step.label.slice(0, 6),
        story: step.caption,
        kpi: {
          label: "核心机制",
          value: caseB ?? step.label,
          tone: "action",
        },
        cameraTargets: step.chapters.map((ch) => ({ kind: "court" as const, chapter: ch })),
        hitStopAt: 0.34,
      },
      {
        kind: "resolve",
        range: [0.68, 1],
        chip: "顺畅运行",
        story: comp ? comp.caption : step.caption,
        kpi: {
          label: "机制收益",
          value: caseA && caseB ? `${caseA} → ${caseB}` : `${venue} · 已就绪`,
          tone: "success",
        },
        cameraTargets: [{ kind: "court", chapter: primaryChapter }],
      },
    ],
    badges: [
      {
        id: `fb-${key}-b1`,
        anchor: { kind: "court", chapter: primaryChapter, offsetY: 0.72 },
        text: isAct1Forge ? "整句「我喜欢猫」待切" : `⚠️ ${caseA ?? step.label}`,
        tone: "danger",
        visibleRange: [0.04, 0.33],
        priority: 2,
      },
      {
        id: `fb-${key}-b2`,
        anchor: { kind: "court", chapter: primaryChapter, offsetY: 0.78 },
        text: isAct1Forge ? "⚡ 活字切分：我 / 喜欢 / 猫" : `⚡ 开启 · ${step.label}`,
        tone: "action",
        visibleRange: [0.34, 0.67],
        priority: 3,
      },
      {
        id: `fb-${key}-b3`,
        anchor: { kind: "court", chapter: primaryChapter, offsetY: 0.78 },
        text: isAct1Forge ? "✓ 编号 #1516 · #9942 · #4081" : `✓ ${caseB ?? step.label}`,
        tone: "success",
        visibleRange: [0.68, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: artisan, pose: "alarm", range: [0, 0.34], bubbleText: `! 观察${step.label}` },
      { role: artisan, pose: "action", range: [0.34, 0.68], bubbleText: `⚡ 启动${step.label}` },
      { role: artisan, pose: "celebrate", range: [0.68, 1], bubbleText: "✓ 顺畅流转!" },
    ],
    archetype: isAct1Forge
      ? {
          kind: "token-forge",
          chapter: primaryChapter,
          rawText: tokens.join(""),
          pieces: tokens.map((text, idx) => ({ text, id: ids[idx] ?? idx })),
        }
      : {
          kind: "generic-court",
          primaryChapter,
          tokens,
        },
  };

  fallbackCache.set(key, script);
  return script;
}

export function resolveStageScript(act: number, phase: number): StepStageScript {
  const safeAct = Math.max(1, Math.min(acts.length, act));
  if (safeAct === 5) {
    const clamped = Math.max(0, Math.min(act5WestBankScripts.length - 1, phase));
    return act5WestBankScripts[clamped]!;
  }
  return buildFallbackScript(safeAct, phase);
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

export function allStageScripts(): StepStageScript[] {
  return acts.flatMap((a) => a.steps.map((_, phase) => resolveStageScript(a.act, phase)));
}
