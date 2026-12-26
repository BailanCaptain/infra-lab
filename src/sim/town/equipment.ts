import { intervalTrace, pipeline } from "./chain";
import { fraction, type Study, shotSeconds } from "./demonstration";
import { coldStart, retry, shortIntervals, startup } from "./examples";
import { defaults, measure, SLO_MS, WINDOW_MS } from "./samples";

export function actOf(n: number) {
  return n <= 4 ? 1 : n <= 10 ? 2 : n <= 12 ? 3 : n <= 16 ? 4 : n <= 22 ? 5 : n <= 29 ? 6 : n <= 35 ? 7 : 8;
}

export function districtPhase(act: number, seconds: number) {
  const time = seconds / shotSeconds + act * 0.619;
  return time - Math.floor(time);
}

// The six experts on the original router. The two extra mechanical ports
// are the inlet and the return, never candidates for Top-2.
export const expertWeights = [0, 0.61, 0, 0, 0.39, 0] as const;
export function expertFlow(p: number) {
  const ease = (a: number, b: number) => 1 - (1 - fraction((p - a) / (b - a))) ** 3;
  return { route: ease(0.05, 0.35), fire: ease(0.28, 0.6), merge: ease(0.56, 0.9) };
}

// Two fully overlapped lower bounds, using the film's 500 GB/s and
// 100 TFLOP/s. The ramps carry equal loads. Only the mill work differs.
export function bottleneckAt(p: number) {
  // Seek positions pass through seconds and fractions. Compare boundaries
  // at nanosecond resolution so 1.9999999999999998 ms is the 2 ms event.
  const elapsed = Math.round(4e6 * fraction((p - 0.03) / (0.87 - 0.03))) / 1e6;
  const transfer = fraction(elapsed / 2);
  const work = [fraction(elapsed), elapsed / 4] as const;
  return { elapsed, transfer, work, ready: [transfer === 1, work[1] === 1] as const };
}

// One plunger per inter-token interval. The open interval grows as the
// sample runs. Its full height and final colour must not appear ahead of time.
export function intervalMeter(s?: Study) {
  if (!s || s.act !== 5) return;
  let elapsed: number, limit: number, intervals: number[];
  if (s.game) {
    const stream = s.game.itl;
    if (!stream) return;
    elapsed = s.game.now - stream.start;
    ({ intervals, limit } = stream);
  } else {
    if (s.phase !== 3) return;
    const t = intervalTrace(s);
    elapsed = t.cursor;
    intervals = t.intervals;
    limit = Math.max(...shortIntervals);
  }
  let done = 0;
  const levels = intervals.map((ms) => {
    const settled = elapsed + 1e-8 >= ms;
    const shown = settled ? ms : Math.max(0, elapsed);
    if (settled) done++;
    elapsed -= ms;
    return shown;
  });
  return { levels, done, limit };
}

// Four forwards produce four tokens. The fourth output has not yet been
// passed through the model. A byte-stream frame can release two at once.
export function forwardAt(s: Study | undefined, p: number) {
  const recalc = s?.branch?.test === "reuse" && !s.branch.side;
  const phase = s?.branch?.test === "reuse" ? s.branch.token : Math.floor(p * 4);
  const step = Math.min(3, phase);
  const keep = recalc || step === 0 ? 0 : 3 + step;
  const work = 4 + step - keep;
  const elapsed =
    s?.branch?.test === "reuse"
      ? s.branch.ms - (recalc ? step * (step + 7) * 0.5 : step ? step + 3 : 0)
      : (p * 4 - step) * work;
  const written = keep + Math.min(work, Math.floor(Math.max(0, elapsed) + 1e-7));
  // The head travels before it presses. A cold pass winds back to the
  // first slot, a warm pass starts from the last retained slot.
  const t = Math.max(0, elapsed - (written - keep));
  const previous = written > 0 ? written - 1 : step ? step + 2 : 0;
  const done = written === keep + work;
  const head = done ? written - 1 : previous + (written - previous) * fraction(t * 3);
  const stroke = done ? 0 : fraction((t - 1 / 3) * 2.3) * fraction((1 - t) * 5);
  return { step, keep, work, written, head, stroke };
}
const firstBeat = 0.536;
const streamTime = (s: Study | undefined, p: number) =>
  s?.branch?.test === "stream" ? s.branch.ms : 4 * p + firstBeat;
export function framesAt(s: Study | undefined, p: number) {
  const separate = s?.branch?.test === "stream" && !s.branch.side;
  const arrived = s?.branch?.test === "stream" ? s.branch.token : Math.min(4, Math.floor(streamTime(s, p)));
  const released = !separate && arrived === 2 ? 1 : arrived;
  return { arrived, released, frames: separate || released < 3 ? released : released - 1 };
}
// Travel to each delivery on the same clock as the trays. On the buffered
// side the launch holds at the first mooring for beat two, then carries
// two tokens together. Reading the playhead also works after a seek.
export function streamTravel(s: Study | undefined, p: number) {
  if (!s) return { t: (1 - Math.cos(p * Math.PI)) / 2, holding: false };
  const time = streamTime(s, p);
  if (s.branch?.test === "stream" && !s.branch.side) return { t: fraction(time / 4), holding: false };
  const start = s.branch?.test === "stream" ? 0 : firstBeat;
  const t = (fraction((time - start) / (1 - start)) + 2 * fraction(time - 2) + fraction(time - 3)) / 4;
  return { t, holding: time >= 1 && time <= 2 };
}
export const milestoneMs = [0, 60, 280, 320] as const;
export function bellAt(p: number, s?: Study) {
  if (s?.lesson?.key === "request") {
    const { wait, ttft, baseline } = s.lesson.sample,
      now = p * baseline;
    return Number(now >= wait) + Number(now >= ttft) + Number(now >= baseline);
  }
  return milestoneMs.reduce<number>((n, ms, i) => (p * 320 >= ms ? i : n), 0);
}
const serial = pipeline(false),
  parallel = pipeline(true);
export function stageUnits(s: Study | undefined, p: number, overlap: boolean) {
  const end = (overlap ? parallel : serial)[2]![2]!.end;
  return s?.branch?.test === "buffer" ? Math.min(end, s.branch.ms) : p * end;
}
export function craneAt(s: Study | undefined, p: number, lane: number, block: number) {
  const windows = s?.branch?.test === "buffer" && s.branch.side === 0 ? serial : parallel;
  const { start, end } = windows[lane]![block]!;
  const t = stageUnits(s, p, windows === parallel);
  return fraction((t - start) / (end - start));
}
// Lift through the same three windows as the feeder strip. The trolley
// returns unloaded before taking the next bucket. A serial gap is idle.
export function hoistAt(s: Study | undefined, p: number) {
  if (s?.lesson?.key === "hardware") {
    const sample = s.lesson.sample;
    return fraction((p * sample.lowerBoundMs) / sample.transferMs);
  }
  const serialMode = s?.branch?.test === "buffer" && !s.branch.side;
  const units = stageUnits(s, p, !serialMode);
  const block = Math.min(2, Math.floor(units / (serialMode ? 6 : 3)));
  const u = craneAt(s, p, 0, block);
  if (u >= 1) return 0;
  return u < 0.8 ? u / 0.8 : (1 - u) * 5;
}
export function relayAt(s: Study | undefined, p: number) {
  if (s?.lesson?.key === "network") {
    return s.phase === 0 ? 0 : (s.phase - 1 + p) * (s.lesson.sample.ranks - 1);
  }
  if (s?.branch?.test === "reduce") return Math.min(s.branch.side ? 1 : 2, s.branch.ms);
  return 6 * p;
}
export function relayCount(s: Study | undefined) {
  if (s?.lesson?.key === "network") return s.lesson.sample.ranks;
  return s?.branch?.test === "reduce" ? 2 : 4;
}
export function microbatchAt(s: Study | undefined, p: number, i: number) {
  if (s?.branch?.test === "partition") {
    // This comparison uses *one* request split across four layers. The
    // main PP sample deliberately overlaps three different microbatches.
    return i === 0 ? (s.branch.token < 2 ? 0 : 1) : -1;
  }
  return Math.min(3, Math.floor(4 * p)) - i;
}
export function berthAt(s: Study | undefined, p: number) {
  if (s?.game?.id === 4) {
    const { tick, now } = s.game;
    if (tick.shipment) return fraction((now - tick.shipment[0]) / (tick.shipment[1] - tick.shipment[0]));
    return tick.sourceHeld ? 0 : 1;
  }
  if (s?.branch?.test === "pd") return s.branch.side ? fraction(s.branch.ms - 2) : 0;
  return fraction((p - 0.14) / 0.71);
}
export function ferryPresent(s: Study | undefined) {
  if (s?.game?.id === 4) return !!(s.game.tick.shipment || s.game.tick.waiting);
  return s?.branch?.test !== "pd" || !!s.branch.side;
}
export function buoyX(index: number, count: number) {
  return Math.min(0.525, 2.348 / count) * (index - 0.5 * (count - 1));
}
// One physical buoy per planned request. The lamp stays grey if the client
// has not sent it or it misses the *completion* window. A first-token
// measurement is independent of whether the last token makes the cut.
const readings = measure(defaults.benchmark);
export function pressureAt(s: Study | undefined, p: number, i: number) {
  const sample = s?.lesson?.key === "benchmark" ? s.lesson.sample : readings;
  const row = sample.rows[i];
  if (!row) return null;
  const now = WINDOW_MS * p;
  const issued = row.sent < WINDOW_MS && row.sent <= now;
  const done = row.end <= now;
  const ttft = Math.max(0, Math.min(row.ttft, now - row.sent));
  const state =
    !issued || (!done && now >= WINDOW_MS)
      ? "outside"
      : done
        ? row.ttft <= SLO_MS
          ? "met"
          : "late"
        : now < row.start
          ? "waiting"
          : "running";
  const completed = state === "met" || state === "late";
  return { row, count: sample.rows.length, ttft, state, completed } as const;
}
export function reservoir(s: Study | undefined) {
  if (s?.game?.id === 5) return coldStart(s.game.settings.utilization / 100);
  if (s?.branch?.test === "startup") return s.branch.side === 1 ? retry : startup;
  return s && s.phase < 2 ? startup : retry;
}
export function darkTower(s: Study | undefined, rank: number) {
  if (s?.game?.id === 5) return s.game.tick.outage === rank;
  return (
    s?.act === 8 &&
    !!(s.branch?.test === "startup" || s.phase === 1) &&
    !reservoir(s).fits[rank] &&
    s.progress >= 0.24
  );
}
