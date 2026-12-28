import { describe, expect, it } from "vitest";
import { intervalTrace } from "../../sim/town/chain";
import { align, mechanismTime, poolState, referenceCount, shotSeconds } from "../../sim/town/demonstration";
import * as samples from "../../sim/town/examples";
import { defaults } from "../../sim/town/samples";
import * as filmExamples from "../../viz2d/town/films/cinema-examples.js";
import { registerSkyCinema1To4 } from "../../viz2d/town/films/sky-cinema-1to4.js";
import { registerSkyCinema5To8 } from "../../viz2d/town/films/sky-cinema-5to8.js";
import { comparisonFor } from "../../viz2d/town/films/workshop-comparison.js";
import { defaults as filmDefaults } from "../../viz2d/town/films/workshop-sample.js";
import { PRIMARY_READING_STOPS } from "../wiki/reading-paths";
import {
  ACT_CENTERPIECE_CHAPTERS,
  actCenterpieceChapter,
  actDurationSec,
  actPhaseAt,
  actPrimaryTrials,
  actStepStartProgress,
  acts,
  chapterStep,
  chapters,
  compare,
  comparisons,
  flagshipStudyAt,
  mainStudy,
  steps,
} from "./course";
import { experiment, lessonNames, lessons } from "./lessons";

const dataOnly = (object: unknown) => JSON.parse(JSON.stringify(object));

describe("现役 8 幕 40 章 / 31 步与 viz2d/town/films 动画自洽契约", () => {
  it("逐章完整映射 40 主院与 31 步机制画卷、12 组对照与多章复用", () => {
    const pj: Record<string, Record<number, { phases: unknown[] }>> = {};
    registerSkyCinema1To4(pj);
    registerSkyCinema5To8(pj);
    const cinema = { ...pj.SkyCinema1To4, ...pj.SkyCinema5To8 };

    expect(acts).toHaveLength(8);
    expect(acts.map((a) => a.steps.length)).toEqual([3, 3, 3, 4, 4, 4, 6, 4]);
    expect(steps).toHaveLength(31);
    expect(chapters).toHaveLength(40);
    expect(chapters.map((c) => c.id)).toEqual(PRIMARY_READING_STOPS.map((s) => s.id));
    expect([...new Set(steps.flatMap((s) => s.chapters))].sort((a, b) => a - b)).toEqual(
      chapters.map((c) => c.num),
    );
    expect(new Set(comparisons.map((c) => c.name)).size).toBe(12);

    for (const a of acts) {
      const film = cinema[a.act]!;
      expect(a.steps).toHaveLength(film.phases.length);
      a.steps.forEach(({ chapters: ids, comparison, ...step }, i) => {
        expect(step).toEqual(dataOnly(film.phases[i]));
        expect(comparisons[comparison]).toEqual(dataOnly(comparisonFor(a.act, i)));
        for (const id of ids) {
          expect(mainStudy(id, i * shotSeconds + 0.01)).toMatchObject({ chapter: id, act: a.act, phase: i });
        }
      });
    }
  });

  it("跨幕教学样本与内聚 films/cinema-examples 数值完全一致", () => {
    expect(dataOnly(samples)).toEqual(dataOnly(filmExamples));
    for (const t of [0.2, 1, 1.3]) {
      expect(samples.softmax(samples.logits, t)).toEqual(filmExamples.softmax(filmExamples.logits, t));
    }
    expect(defaults).toEqual(filmDefaults);
  });

  it("四门专题实验课逐旋钮复算自洽，保留完整阶段、读数与正文链接", () => {
    expect(lessonNames).toEqual(["request", "network", "hardware", "benchmark"]);
    for (const key of lessonNames) {
      const cur = lessons[key];
      expect(cur.controls.length).toBeGreaterThan(0);
      expect(cur.links.length).toBeGreaterThan(0);
      expect(cur.phases.length).toBeGreaterThanOrEqual(3);
      const changes = cur.controls.flatMap((d) => (d.values ?? [d.min, d.max]).map((v) => ({ [d.key]: v })));
      for (const change of [{}, ...changes, ...(key === "benchmark" ? [{ closed: true }] : [])]) {
        const input = { ...defaults, [key]: { ...defaults[key], ...change } };
        const current = experiment(key, input);
        expect(current.metric.length).toBeGreaterThan(0);
        expect(current.phases).toHaveLength(cur.phases.length);
        for (const p of current.phases) {
          expect(p.title.length).toBeGreaterThan(0);
          expect(p.caption.length).toBeGreaterThan(0);
        }
      }
    }
  });
});

it("第五幕回拨能收回新块，前缀只增加引用，左右池互不污染", () => {
  expect([17, 18, 19, 20, 21, 22].map(chapterStep)).toEqual([2, 0, 1, 3, 1, 2]);
  const base = mainStudy(18, 2);
  const [a, b] = compare(base, { test: "paging", sync: "token", time: shotSeconds, playing: false });
  const used = (s: typeof base) => poolState(s).reduce((a, b) => a + b, 0);
  expect([used(a), used(b), used(a)]).toEqual([6, 13, 6]);
  for (const t of [0, 0.94, 1, 3.7, 5.98, 6, 7, 2.2]) {
    const sides = compare(base, {
      test: "paging",
      sync: "token",
      time: (shotSeconds * t) / 7,
      playing: false,
    });
    expect(sides.map(used)).toEqual([6, 6 + Math.floor(t)]);
  }
  expect([0.49, 0.51, 0.49].map((t) => referenceCount(mainStudy(21, (1 + t) * shotSeconds)))).toEqual([
    1, 2, 1,
  ]);
});

it("按时间在第六词分离，按词序重合且相差 61 ms", () => {
  const [a, b] = align("long", "ms", 0.51);
  expect(a.ms).toBe(b.ms);
  expect(a.token).toBeGreaterThan(b.token);
  const [c, d] = align("long", "token", 6 / 11);
  expect(c.token).toBe(d.token);
  expect(d.ms - c.ms).toBeCloseTo(61);
  const base = mainStudy(20, 3 * shotSeconds);
  for (const token of [0, 3.25, 5, 5.5, 6, 8.6, 10, 11, 2]) {
    for (const s of compare(base, {
      test: "long",
      sync: "token",
      time: (shotSeconds * token) / 11,
      playing: false,
    })) {
      const trace = intervalTrace(s);
      expect(trace.cursor).toBeCloseTo(s.branch!.ms, 8);
      expect(trace.index).toBe(Math.min(10, Math.floor(token)));
      expect(mechanismTime(s)).toBeCloseTo(token * 0.48, 8);
    }
  }
});

describe("1 Act = 1 Flagship Animation 单幕连续时间轴契约", () => {
  it("八幕各有唯一主装置锚点，0..100% 播放全程锁定主装置章号零切镜，且无缝映射 SkyCinema 相位", () => {
    expect(Object.keys(ACT_CENTERPIECE_CHAPTERS)).toHaveLength(8);
    const expectedCounts = [3, 3, 3, 4, 4, 4, 6, 4];

    for (let act = 1; act <= 8; act++) {
      const centerCh = actCenterpieceChapter(act);
      const actStops = acts[act - 1]!.stops.map((s) => s.num);
      expect(actStops).toContain(centerCh);

      const dur = actDurationSec(act);
      expect(dur).toBeCloseTo(expectedCounts[act - 1]! * shotSeconds, 6);
      expect(actPrimaryTrials(act).length).toBeGreaterThan(0);

      for (const u of [0, 0.15, 0.34, 0.5, 0.68, 0.85, 1]) {
        const mapped = actPhaseAt(act, u);
        expect(mapped.phase).toBeGreaterThanOrEqual(0);
        expect(mapped.phase).toBeLessThan(expectedCounts[act - 1]!);
        expect(mapped.localProgress).toBeGreaterThanOrEqual(0);
        expect(mapped.localProgress).toBeLessThanOrEqual(1);

        const study = flagshipStudyAt(act, u * dur);
        expect(study.act).toBe(act);
        expect(study.chapter).toBe(centerCh);
      }

      expect(actStepStartProgress(act, 1)).toBe(0);
      expect(actStepStartProgress(act, 2)).toBeCloseTo(1 / expectedCounts[act - 1]!, 6);
      expect(actStepStartProgress(act, 99)).toBe(0);
    }
  });
});
