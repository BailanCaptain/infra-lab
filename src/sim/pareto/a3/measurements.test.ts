import { describe, expect, it } from "vitest";
import { corpus } from "./corpus";
import {
  auditWindow,
  benchJobs,
  exactUlp,
  readBench,
  readTrafficWindow,
  requestGoodput,
  sweepPeakConcurrency,
} from "./measurements";

const example = {
  completed: 3,
  num_prompts: 3,
  failed: 0,
  max_concurrency: 2,
  request_rate: "inf",
  duration: 2,
  total_input_tokens: 6,
  total_output_tokens: 8,
  output_throughput: 4,
  start_times: [80, 80.1, 81],
  latencies: [0.5, 0.9, 0.5],
  ttfts: [0.5, 0.5, 0.1],
  input_lens: [1, 2, 3],
  output_lens: [1, 3, 4],
  generated_texts: ["sensitive"],
  model_id: "/private/path",
  errors: ["", "", ""],
  infra_plan: "b".repeat(64),
  infra_cards: "2",
};
describe("local performance evidence", () => {
  it("recomputes per-request quantiles and joint goodput without retaining generated content", () => {
    const r = readBench(example);
    expect(r.fixed).toBe(false);
    expect(r.tpotCount).toEqual(2);
    expect(r.tpotMs?.p50).toBeCloseTo((200 + 400 / 3) / 2);
    expect(r.ttftMs.p95).toBe(500);
    expect(r.outputTps).toBe(4);
    expect(r.tag).toBe(example.infra_plan);
    expect(r.cards).toBe(2);
    expect(r.avgConcurrency).toBeCloseTo(0.95);
    expect(r.peakConcurrency).toBe(2);
    expect(requestGoodput(r, 500, 180)).toEqual({ pass: 2, share: 2 / 3, qps: 1, outputTps: 2.5 });
    expect(JSON.stringify(r)).not.toMatch(/sensitive|private|model_id/);
    expect(benchJobs(r)[2]).toEqual({ arrivalMs: 1000, input: 3, output: 4 });
  });
  it("does not replace an unknown open-loop arrival trace with a bulk submission", () => {
    const r = readBench({ ...example, request_rate: 1, start_times: undefined });
    expect(() => benchJobs(r)).toThrow(/时刻/);
  });
  it("distinguishes one token from multiple tokens streamed in a single event", () => {
    const r = readBench({ ...example, latencies: example.ttfts });
    expect(r.rows.map((x) => x.tpotMs)).toEqual([null, 0, 0]);
    const single = readBench({
      ...example,
      output_lens: [1, 1, 1],
      total_output_tokens: 3,
      output_throughput: 1.5,
    });
    expect(single.tpotMs).toBeNull();
  });
  it("keeps failed runs, malformed windows, partial or inconsistent summaries out of the evidence set", () => {
    for (const patch of [
      { errors: ["error"] },
      { failed: 1 },
      { duration: 0 },
      { completed: 2 },
      { output_throughput: 5 },
      { ttfts: [0.01, 1, 1] },
      { total_output_tokens: 9 },
      { input_lens: [1, 1, 1] },
      { p95_ttft_ms: 510 },
      { latencies: [1, 2] },
      { start_times: [1, 1, 3] },
      { duration: 1, output_throughput: 8, start_times: undefined, max_concurrency: 1 },
    ]) {
      expect(() => readBench({ ...example, ...patch })).toThrow();
    }
  });
  it("enforces [start, end) peak concurrency with completion-first ties and epoch-float tolerance", () => {
    const base = {
      completed: 2,
      num_prompts: 2,
      failed: 0,
      max_concurrency: 1,
      request_rate: "inf",
      duration: 2.1,
      total_input_tokens: 4,
      total_output_tokens: 4,
      output_throughput: 4 / 2.1,
      input_lens: [2, 2],
      output_lens: [2, 2],
      ttfts: [0.2, 0.2],
      latencies: [1, 1],
    };
    // Average concurrency is 2 / 2.1 ≈ 0.952 <= 1, yet observed peak concurrency is 2 > 1.
    expect(() => readBench({ ...base, start_times: [10, 10] })).toThrow(/并发/);
    // Half-open [start, end) processes completions before arrivals at exact ties.
    expect(readBench({ ...base, start_times: [10, 11] }).peakConcurrency).toBe(1);
    // Out-of-order serialization still reconstructs the true peak.
    expect(readBench({ ...base, start_times: [11, 10] }).peakConcurrency).toBe(1);
    expect(() => readBench({ ...base, start_times: [10.5, 10] })).toThrow(/并发/);
    // P3-A5: true binary64 Unix-epoch rounding tie where start[1] - start[0] < latency:
    // 1734091234.3 - 1734091234.0 === 0.2999999523162842 < 0.3 (~0.2 ULP at 1.734e9).
    expect(1734091234.3 - 1734091234.0).toBeLessThan(0.3);
    expect(sweepPeakConcurrency([1734091234.0, 1734091234.3], [0.3, 0.3], 0.65)).toBe(1);
    expect(sweepPeakConcurrency([1734091234.3, 1734091234.0], [0.3, 0.3], 0.65)).toBe(1);
    expect(
      readBench({
        ...base,
        duration: 0.65,
        output_throughput: 4 / 0.65,
        ttfts: [0.1, 0.1],
        latencies: [0.3, 0.3],
        start_times: [1734091234.0, 1734091234.3],
      }).peakConcurrency,
    ).toBe(1);
    expect(() =>
      readBench({
        ...base,
        duration: 0.65,
        output_throughput: 4 / 0.65,
        ttfts: [0.1, 0.1],
        latencies: [0.3, 0.3],
        start_times: [1734091234.0, 1734091234.0],
      }),
    ).toThrow(/并发/);

    // P1-A1 & P1-A1-R1: true microsecond / multi-ULP overlaps must be rejected regardless of epoch vs relative origin or order.
    const epoch = 1734091234;
    const u = 2 ** -22; // exact 1 ULP at 1734091234 (~0.238419 us)
    const epochOverlap8Ulp = [epoch, epoch + 1 - 2 ** -19]; // 8 ULP (1.907349 us) real overlap
    const epochOverlap4Ulp = [epoch, epoch + 1 - 2 ** -20]; // 4 ULP (0.953674 us) real overlap
    const epochOverlap3Ulp = [epoch, epoch + 1 - 3 * u]; // 3 ULP (0.715256 us) real overlap
    const epochOverlap2Ulp = [epoch, epoch + 1 - 2 * u]; // 2 ULP (0.476837 us) real overlap
    const relOverlap = [0, 1 - 2 ** -21]; // 0.476837 us real overlap at origin 0
    for (const pair of [epochOverlap8Ulp, epochOverlap4Ulp, epochOverlap3Ulp, epochOverlap2Ulp, relOverlap]) {
      expect(sweepPeakConcurrency(pair, [1, 1], 2.1)).toBe(2);
      expect(sweepPeakConcurrency([...pair].reverse(), [1, 1], 2.1)).toBe(2);
      expect(() => readBench({ ...base, start_times: pair })).toThrow(/并发/);
      expect(() => readBench({ ...base, start_times: [...pair].reverse() })).toThrow(/并发/);
    }
    // Ultra-short concurrent requests must yield identical peak=2 at both Unix-epoch and 0 origins (sorted & reversed).
    for (const [starts, lats] of [
      [
        [epoch, epoch + u],
        [4 * u, 4 * u],
      ],
      [
        [0, u],
        [4 * u, 4 * u],
      ],
      [
        [epoch, epoch + u],
        [2 * u, 2 * u],
      ],
      [
        [epoch, epoch + u],
        [5e-7, 5e-7],
      ],
    ] as const) {
      expect(sweepPeakConcurrency(starts, lats, 1)).toBe(2);
      expect(sweepPeakConcurrency([...starts].reverse(), lats, 1)).toBe(2);
      expect(() =>
        readBench({
          ...base,
          duration: 1,
          output_throughput: 4,
          ttfts: [lats[0] * 0.5, lats[1] * 0.5],
          latencies: [...lats],
          start_times: [...starts],
        }),
      ).toThrow(/并发/);
    }
    // Without start_times, peakConcurrency is unknown (null).
    expect(readBench({ ...base, start_times: undefined }).peakConcurrency).toBeNull();
  });
  it("resolves compensated raw-timestamp endpoints without origin-subtraction or power-of-two binade drift", () => {
    expect(exactUlp(1734091234)).toBe(2 ** -22);
    expect(exactUlp(-1734091234)).toBe(2 ** -22);
    expect(exactUlp(0)).toBe(0);
    expect(exactUlp(-0)).toBe(0);
    expect(exactUlp(Number.MIN_VALUE)).toBe(2 ** -1074);
    expect(exactUlp(2 ** -1022)).toBe(2 ** -1074);
    expect(exactUlp(1)).toBe(2 ** -52);
    expect(exactUlp(Number.MAX_VALUE)).toBe(2 ** 971);
    expect(exactUlp(Number.NaN)).toBe(0);
    expect(exactUlp(Number.POSITIVE_INFINITY)).toBe(0);

    const makeRun = (starts: readonly number[], latencies: readonly number[], duration = 2.5) => ({
      completed: starts.length,
      num_prompts: starts.length,
      failed: 0,
      max_concurrency: 1,
      request_rate: "inf",
      duration,
      total_input_tokens: starts.length * 2,
      total_output_tokens: starts.length * 2,
      output_throughput: (starts.length * 2) / duration,
      input_lens: starts.map(() => 2),
      output_lens: starts.map(() => 2),
      ttfts: latencies.map((l) => l * 0.5),
      latencies: [...latencies],
      start_times: [...starts],
    });
    const assertBidirectional = (
      starts: readonly number[],
      latencies: readonly number[],
      expectedPeak: 1 | 2,
      duration = 2.5,
    ) => {
      const revStarts = [...starts].reverse();
      const revLatencies = [...latencies].reverse();
      expect(sweepPeakConcurrency(starts, latencies, duration)).toBe(expectedPeak);
      expect(sweepPeakConcurrency(revStarts, revLatencies, duration)).toBe(expectedPeak);
      if (expectedPeak === 1) {
        expect(readBench(makeRun(starts, latencies, duration)).peakConcurrency).toBe(1);
        expect(readBench(makeRun(revStarts, revLatencies, duration)).peakConcurrency).toBe(1);
      } else {
        expect(() => readBench(makeRun(starts, latencies, duration))).toThrow(/并发/);
        expect(() => readBench(makeRun(revStarts, revLatencies, duration))).toThrow(/并发/);
      }
    };

    // Counterexample 1: Crossing power-of-two boundary P = 2^31 where both serialized starts have ULP = 2^-22.
    const P = 2 ** 31;
    const U = 2 ** -22;
    assertBidirectional([P - 1, P - 2 * U], [1, 1], 2);

    // Counterexample 2: Same binade, subtracting origin previously compressed a real 2-ULP overlap into 1 ULP.
    const u = 2 ** -52;
    assertBidirectional([0.125 + u / 2, 1.25 + u, 1.75 + 2 * u], [0.125, 0.5 + 3 * u, 0.25], 2);

    // Counterexample 3: Strictly abutting ultra-short requests (exact 0 real overlap) must be accepted as peak 1.
    assertBidirectional([0.125 + u / 2, 1.25 + 2 * u, 1.25 + 3 * u], [0.125, u, u], 1);

    // 2 ULP below 1.0 in [0.5, 1) (1 - 2^-52 = 1 - 2 * ulp(0.5)) exceeds tieTol (1.5 * 2^-53) -> peak 2.
    assertBidirectional([0, 1 - 2 ** -52], [1, 1], 2);

    // Serialized decimal tie [1.1, 1.4] with l=[0.3, 0.3] has 0.75 * 2^-52 overlap <= 1.125 * 2^-52 tieTol -> peak 1.
    assertBidirectional([1.1, 1.4], [0.3, 0.3], 1, 1);

    // Ultra-short arriving request completely inside a long active request's tail must not be erased as a tie.
    const E = 1734091234;
    assertBidirectional([E, E + 1 - U], [1, U], 2);

    // Sub-ULP positive excess beyond tieTol (overlap = u + 2^-106 > tieTol = u + 2^-159) must not round away.
    assertBidirectional([2 ** -106, 1], [1 + u, 1], 2);
  });
  it("rejects finite second timings whose millisecond conversion overflows (P2-A6)", () => {
    const huge = {
      completed: 2,
      num_prompts: 2,
      failed: 0,
      max_concurrency: 1,
      request_rate: "inf",
      duration: 1.5e308,
      total_input_tokens: 4,
      total_output_tokens: 4,
      input_lens: [2, 2],
      output_lens: [2, 2],
      ttfts: [0.1, 0.1],
      latencies: [0.25, 0.25],
      start_times: [0, 1e308],
    };
    // Seconds are finite, yet 1e308 * 1000 and 1.5e308 * 1000 overflow to Infinity.
    expect(Number.isFinite(1e308 * 1000)).toBe(false);
    expect(() => readBench(huge)).toThrow();
    expect(() => readBench({ ...huge, start_times: undefined })).toThrow();
    // A large but convertible window is still accepted.
    const r = readBench({ ...huge, duration: 2e300, start_times: [0, 1e300] });
    expect(Number.isFinite(r.durationMs)).toBe(true);
    expect(r.rows.every((x) => Number.isFinite(x.arrivalMs))).toBe(true);
  });
  it("keeps extreme finite latency means finite and rejects inconsistent summary means (P3-A8)", () => {
    const extreme = {
      completed: 2,
      num_prompts: 2,
      failed: 0,
      max_concurrency: 2,
      request_rate: "inf",
      duration: 1e305,
      total_input_tokens: 4,
      total_output_tokens: 4,
      input_lens: [2, 2],
      output_lens: [2, 2],
      ttfts: [1e305, 1e305],
      latencies: [1e305, 1e305],
      start_times: [0, 0],
    };
    // Mismatched summary means must never pass via near(42, Infinity).
    expect(() => readBench({ ...extreme, mean_ttft_ms: 42 })).toThrow(/mean_ttft_ms/);
    expect(() => readBench({ ...extreme, ttfts: [1, 1], mean_tpot_ms: 42 })).toThrow(/mean_tpot_ms/);
    // Consistent extreme finite samples yield finite means that survive JSON serialization.
    const ttftOk = readBench({ ...extreme, mean_ttft_ms: 1e308 });
    expect(Number.isFinite(ttftOk.ttftMs.mean)).toBe(true);
    expect(ttftOk.ttftMs.mean).toBe(1e308);
    expect(JSON.parse(JSON.stringify(ttftOk)).ttftMs.mean).toBe(1e308);
    const tpotOk = readBench({ ...extreme, ttfts: [1, 1], mean_tpot_ms: 1e308 });
    expect(Number.isFinite(tpotOk.tpotMs!.mean)).toBe(true);
    expect(tpotOk.tpotMs!.mean).toBe(1e308);
  });
  it("confirms two real mixed-length windows without merging their client and service scopes", () => {
    const [a, b] = corpus.windows!;
    expect(a!.scope).toBe("service");
    expect(a!.window.finished).toBe(15360);
    const first = auditWindow(a!.window);
    expect(first.outputTps).toBeCloseTo(33940.3, 1);
    expect(first.issues).toEqual(["完成计数与统计窗口的成功数不同"]);
    expect(auditWindow({ ...a!.window, requests: 15360 }).issues).toContain("输出吞吐与窗口不一致");
    expect(b!.scope).toBe("client");
    expect(auditWindow(b!.window).avgConcurrency).toBeCloseTo(695.785, 2);
    expect(corpus.series.some((s) => s.source === a!.source || s.source === b!.source)).toBe(false);
  });
  it("rejects incomplete or concatenated logs", () => {
    expect(() => readTrafficWindow("AVG_TTFT: 0.25 s")).toThrow(/缺少/);
    expect(() => readTrafficWindow("AVG_TTFT: 0.25 s\nAVG_TTFT: 0.3 s")).toThrow(/重复/);
  });
});
