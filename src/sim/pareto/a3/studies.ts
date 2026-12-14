import type { BenchmarkSource, Platform } from "./benchmarks";

/** One experiment may omit a latency, use a nominal output length or only
 * publish a subset of loads. Such comparisons never enter the fit corpus. */
export interface StudyPoint {
  concurrency: number;
  outputTps: number;
  ttftMs?: number;
  tpotMs?: number;
}
export interface Arm {
  id: string;
  label: string;
  dp: number;
  tp: number;
  maxSeqs: number;
  utilization: number;
  speculative: boolean;
  /** Ordinals of data tables within the article, starting from one. */
  tables: number[];
  points: StudyPoint[];
}
export interface Study {
  id: string;
  source: string;
  platform: Platform;
  cards: number;
  ranks: number;
  model: string;
  quant: string;
  software: string;
  input: number;
  output: number;
  notes: string;
  arms: Arm[];
}

export function validateStudies(studies: Study[], sources: Record<string, BenchmarkSource>) {
  const ids = new Set<string>();
  const count = (v: number) => Number.isSafeInteger(v) && v > 0;
  for (const s of studies) {
    if (
      !s.id ||
      ids.has(s.id) ||
      !Object.hasOwn(sources, s.source) ||
      !s.notes ||
      !s.software ||
      !s.model ||
      !s.quant ||
      ![s.input, s.output, s.cards, s.ranks].every(count) ||
      s.arms.length < 2 ||
      (s.platform === "A3" ? s.cards * 2 : s.cards) !== s.ranks
    )
      throw Error("对照实验定义不完整");
    ids.add(s.id);
    const arms = new Set<string>();
    for (const a of s.arms) {
      if (
        !a.id ||
        !a.label ||
        arms.has(a.id) ||
        ![a.dp, a.tp, a.maxSeqs].every(count) ||
        typeof a.speculative !== "boolean" ||
        a.tp * a.dp !== s.ranks ||
        !a.tables.length ||
        !a.tables.every(count) ||
        !a.points.length ||
        !Number.isFinite(a.utilization) ||
        a.utilization <= 0 ||
        a.utilization > 1
      )
        throw Error("对照实验配置无效 " + s.id);
      arms.add(a.id);
      const levels = new Set<number>();
      for (const p of a.points) {
        if (
          !count(p.concurrency) ||
          levels.has(p.concurrency) ||
          !(p.outputTps > 0) ||
          !Number.isFinite(p.outputTps) ||
          [p.ttftMs, p.tpotMs].some((x) => x !== undefined && (!Number.isFinite(x) || x <= 0))
        )
          throw Error("对照实验指标无效 " + a.id);
        levels.add(p.concurrency);
      }
    }
  }
}

/** Pair observations only at identical reported load levels, within one study. */
export function compareArms(study: Study, from: string, to: string) {
  const left = study.arms.find((a) => a.id === from),
    right = study.arms.find((a) => a.id === to);
  if (!left || !right || left === right) throw Error("请选择同一实验中的两组配置");
  const slots = (a: Arm) => a.dp * a.maxSeqs;
  const changed = (["dp", "tp", "maxSeqs", "utilization", "speculative"] as const).filter(
    (k) => left[k] !== right[k],
  );
  const rows = left.points.flatMap((a) => {
    const b = right.points.find((p) => p.concurrency === a.concurrency);
    if (!b) return [];
    const delta = (x: number | undefined, y: number | undefined) =>
      x === undefined || y === undefined ? null : 100 * (y / x - 1);
    return [
      {
        concurrency: a.concurrency,
        before: { ...a, outputPerCard: a.outputTps / study.cards },
        after: { ...b, outputPerCard: b.outputTps / study.cards },
        changePct: {
          outputTps: delta(a.outputTps, b.outputTps)!,
          ttftMs: delta(a.ttftMs, b.ttftMs),
          tpotMs: delta(a.tpotMs, b.tpotMs),
        },
      },
    ];
  });
  return { left, right, changed, slots: [slots(left), slots(right)] as const, rows };
}
