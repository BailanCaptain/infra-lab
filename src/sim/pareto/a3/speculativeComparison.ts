import { type BenchmarkPoint, type BenchmarkSeries, outputPerCard } from "./benchmarks";

const delta = (from: number, to: number) => 100 * (to / from - 1);
function describe(s: BenchmarkSeries, p: BenchmarkPoint) {
  const spec = p.speculation;
  const length = p.acceptedLength;
  if (!spec || !length) return;
  const ms = spec.interval?.ms;
  const equivalent = ms !== undefined ? ms / length : null;
  return {
    id: s.id,
    variant: s.variant,
    line: p.line,
    repeat: p.repeat,
    requests: p.requests,
    ttftMs: p.ttftMs,
    tpotMs: p.tpotMs,
    outputTps: p.outputTps,
    outputPerCard: outputPerCard(s, p),
    acceptedLength: length,
    ...spec,
    intervalPerCommittedTokenMs: equivalent,
    gapToTpotPct: equivalent === null ? null : delta(p.tpotMs, equivalent),
  };
}
type RecordArm = NonNullable<ReturnType<typeof describe>>;
function compare(a: RecordArm, b: RecordArm) {
  const x = a.interval,
    y = b.interval;
  // These use measured ITL of the *second* arm. Keep this out of forecasts,
  // holdouts and sizing. Means of ratios need not equal ratios of means.
  const step =
    x?.basis === "server" && y?.basis === "server"
      ? {
          intervalChangePct: delta(x.ms, y.ms),
          sameLengthTpotMs: y.ms / a.acceptedLength,
          breakEvenLength: y.ms / a.tpotMs,
        }
      : null;
  return {
    arm: b,
    step,
    changePct: {
      acceptedLength: delta(a.acceptedLength, b.acceptedLength),
      ttft: delta(a.ttftMs, b.ttftMs),
      tpot: delta(a.tpotMs, b.tpotMs),
      output: delta(a.outputTps, b.outputTps),
    },
  };
}
export function speculativeComparison(all: readonly BenchmarkSeries[], s: BenchmarkSeries, n: number) {
  const runs = s.points
    .filter((p) => p.concurrency === n)
    .map((p) => describe(s, p))
    .filter((r): r is RecordArm => !!r);
  const a = runs[0];
  if (!a) return;
  const alternatives =
    runs.length !== 1 || !a.cohort || s.window !== "full"
      ? []
      : all.flatMap((other) => {
          if (
            other.id === s.id ||
            other.source !== s.source ||
            other.engine !== s.engine ||
            other.platform !== s.platform ||
            other.model !== s.model ||
            other.quant !== s.quant ||
            other.input !== s.input ||
            other.output !== s.output ||
            other.inputKind !== s.inputKind ||
            other.prefix !== s.prefix ||
            other.window !== s.window ||
            other.statistic !== s.statistic ||
            other.cards !== s.cards ||
            other.cardBasis !== s.cardBasis ||
            other.deployment.mixed?.draft !== s.deployment.mixed?.draft
          )
            return [];
          const points = other.points.filter((p) => p.concurrency === n);
          if (points.length !== 1) return [];
          const b = describe(other, points[0]!);
          if (
            !b ||
            b.cohort !== a.cohort ||
            b.policy !== a.policy ||
            a.rounds !== b.rounds ||
            a.requests !== b.requests ||
            a.interval?.basis !== b.interval?.basis
          )
            return [];
          return [compare(a, b)];
        });
  return { kind: "diagnostic" as const, measurements: runs, alternatives };
}
