import { observedRelativeFloor } from "./forecast";

// "TPS" in the long-input report is not explicitly labelled output.
// Keep it separate from the per-card output in the later short-input study.
type LongMetrics = { ttftMs: number; tpotMs: number; reportedTps: number };
interface LongRow {
  input: number;
  concurrency: number;
  before: LongMetrics;
  after: LongMetrics;
  verify: { context: number; batch: number; before: number; after: number };
}
interface ShortRow {
  concurrency: number;
  batch: number;
  beforeDefault: number;
  beforeUncapped: number;
  afterUncapped: number;
  verifyBefore: number;
  verifyAfter: number;
}
export interface DeviceChange {
  long: LongRow[];
  prefill: { before: number; after: number };
  short: ShortRow[];
}
const keys = ["ttftMs", "tpotMs", "reportedTps"] as const;
type Metric = (typeof keys)[number];
const map = (fn: (key: Metric) => number): LongMetrics => ({
  ttftMs: fn("ttftMs"),
  tpotMs: fn("tpotMs"),
  reportedTps: fn("reportedTps"),
});
const positive = (xs: number[]) => {
  if (xs.some((v) => !Number.isFinite(v) || v <= 0)) throw Error("设备对照需要正数原值");
};
const error = (pred: number, actual: number) => 100 * (pred / actual - 1);
const mape = (xs: number[]) => xs.reduce((n, v) => n + Math.abs(v), 0) / xs.length;

export function transferByLength(from: LongRow, target: Pick<LongRow, "input" | "before">) {
  if (from.input === target.input) throw Error("不能用目标负载校准自身");
  for (const v of [from.before, from.after, target.before]) positive(keys.map((k) => v[k]));
  return map((k) => target.before[k] * (from.after[k] / from.before[k]));
}
export function analyzeChange({ long, prefill, short }: DeviceChange) {
  if (
    long.length !== 3 ||
    new Set(long.map((x) => x.input)).size !== 3 ||
    short.length !== 4 ||
    new Set(short.map((x) => x.concurrency)).size !== 4
  )
    throw Error("设备对照缺少独立负载");
  positive([prefill.before, prefill.after]);
  const pairs = long.flatMap((from) =>
    long
      .filter((t) => t.input !== from.input)
      .map((t) => {
        const predicted = transferByLength(from, t);
        const errors = map((k) => error(predicted[k], t.after[k]));
        return {
          from: from.input,
          to: t.input,
          concurrency: t.concurrency,
          predicted,
          truth: t.after,
          errors,
          pass: keys.every((k) => Math.abs(errors[k]) <= 3 + 1e-10),
        };
      }),
  );
  const minimum = map((k) => observedRelativeFloor(long.map((t) => t.after[k] / t.before[k])));
  const phases = long.map((t) => {
    const v = t.verify;
    positive([t.input, t.concurrency, v.after, v.before]);
    if (v.batch !== Math.ceil(t.concurrency / 2) || v.context !== 2 ** Math.ceil(Math.log2(t.input)))
      throw Error("长输入与验证图档形状不匹配");
    // Published prefill times span all 36 chunks. This is a diagnostic using
    // target-device observations and cannot be counted as an independent holdout.
    const ttftMs = (t.before.ttftMs * prefill.after) / prefill.before;
    const tpotMs = (t.before.tpotMs * v.after) / v.before;
    return {
      input: t.input,
      ttftMs,
      tpotMs,
      ttftError: error(ttftMs, t.after.ttftMs),
      tpotError: error(tpotMs, t.after.tpotMs),
    };
  });
  const speed = short.map((t) => {
    positive([
      t.concurrency,
      t.beforeDefault,
      t.beforeUncapped,
      t.afterUncapped,
      t.verifyBefore,
      t.verifyAfter,
    ]);
    if (t.batch !== Math.ceil(t.concurrency / 2)) throw Error("短输入与验证图档形状不匹配");
    const ratio = t.verifyAfter / t.verifyBefore;
    const truth = t.afterUncapped / 8;
    const perCard = t.beforeUncapped / ratio / 8;
    const mismatched = t.beforeDefault / ratio / 8;
    return {
      ...t,
      truth,
      perCard,
      mismatched,
      baselineError: error(t.beforeUncapped / 8, truth),
      alignedError: error(perCard, truth),
      mismatchedError: error(mismatched, truth),
    };
  });
  return {
    pairs,
    minimum,
    phases,
    speed,
    lengthMAPE: map((k) => mape(pairs.map((x) => x.errors[k]))),
    outputMAPE: {
      baseline: mape(speed.map((x) => x.baselineError)),
      aligned: mape(speed.map((x) => x.alignedError)),
      mismatched: mape(speed.map((x) => x.mismatchedError)),
    },
  };
}
