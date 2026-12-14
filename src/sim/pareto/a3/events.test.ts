import { describe, expect, it } from "vitest";
import { evaluateDeployPlan } from "../../modelspec/deployCalculator";
import flash from "../../modelspec/presets/DeepSeek-V4-Flash.config.json";
import { type Batch, limitsFromPlan, type StepRecord, simulate, withSamples } from "./events";

const config = { dp: 1, cards: 1, maxSeqs: 2, maxLength: 20, budget: 4, blockSize: 2, blocks: 12 };
const job = { arrivalMs: 0, input: 2, output: 3 };
const tick = () => ({ ms: 1 });

describe("A3 scheduler", () => {
  it("an already submitted batch can delay admission, but never invents an idle kernel", () => {
    const short = { ...job, output: 1 };
    const jobs = [job, short, short];
    const immediate = simulate(config, jobs, tick, { clientConcurrency: 2 });
    const ahead = simulate(config, jobs, tick, { clientConcurrency: 2, prequeue: true });
    expect(immediate.requests[2]).toMatchObject({ arrivalMs: 1, startMs: 1, firstMs: 2 });
    expect(ahead.requests[2]).toMatchObject({ arrivalMs: 1, startMs: 2, firstMs: 3, queueMs: 1, ttftMs: 2 });
    expect(ahead.elapsedMs).toBe(3);
    expect(ahead.requests[0]).toEqual(immediate.requests[0]);
    const idle = simulate(config, [short, short], tick, { clientConcurrency: 1, prequeue: true });
    expect(idle.elapsedMs).toBe(2);
    expect(idle.requests[1]).toMatchObject({ startMs: 1, queueMs: 0 });
    const delayed = simulate(config, [job, { ...short, arrivalMs: 0.7 }], tick, { prequeue: true });
    expect(delayed.requests[1]).toMatchObject({ startMs: 2, arrivalMs: 0.7 });
  });

  it("recycles client slots after completion, without charging the first wave or backdating a refill", () => {
    const short = { ...job, output: 1 };
    const jobs = [job, short, short, short];
    const opts = { clientConcurrency: 2, prequeue: true };
    const ref = simulate(config, jobs, tick, opts);
    expect(simulate(config, jobs, tick, { ...opts, clientTurnaroundMs: 0 })).toEqual(ref);
    const late = simulate(config, jobs, tick, { ...opts, clientTurnaroundMs: 0.25 });
    expect(late.requests.map((r) => r.arrivalMs)).toEqual([0, 0, 1.25, 3.25]);
    expect(late.requests[2]).toMatchObject({ startMs: 3, clientWaitMs: 1.25, queueMs: 1.75 });
    expect(late.requests[3]!.startMs).toBe(4);
    const sparse = simulate(config, [short, { ...short, arrivalMs: 8 }], tick, {
      clientConcurrency: 1,
      clientTurnaroundMs: 4,
    });
    expect(sparse.requests[1]!.arrivalMs).toBe(8);
    const closed = simulate(config, [short, short, short], tick, {
      clientConcurrency: 1,
      clientTurnaroundMs: 4,
    });
    expect(closed.elapsedMs).toBe(11);
    expect(closed.ttftMs.mean).toBe(1);
    for (const clientTurnaroundMs of [-1, NaN, Infinity])
      expect(() => simulate(config, jobs, tick, { clientTurnaroundMs })).toThrow();
  });

  it("routes a delayed arrival only after the synchronized step even on an empty DP lane", () => {
    const r = simulate({ ...config, dp: 2 }, [job, { ...job, arrivalMs: 0.5 }], tick, { prequeue: true });
    expect(r.requests.map((x) => x.startMs)).toEqual([0, 2]);
    expect(r.requests.map((x) => x.firstMs)).toEqual([1, 3]);
    expect(r.elapsedMs).toBe(5);
  });

  it("uses the planner's per-rank KV pool and physical card count", () => {
    const plan = evaluateDeployPlan({
      model: "Qwen3-8B",
      cardId: "a3-die64g",
      tpSize: 2,
      maxModelLen: 4096,
      maxNumBatchedTokens: 2048,
      maxNumSeqs: 8,
    });
    const limits = limitsFromPlan(plan);
    expect(limits).toMatchObject({
      cards: 1,
      dp: 1,
      budget: 2048,
      maxSeqs: 8,
      blocks: plan.fourQuestions.q2Capacity.usableBlocksPoint,
    });
    expect(simulate(limits, [job], tick).steps).toBe(3);
  });

  it("charges short requests by their actual multi-pool V4 layout", () => {
    const plan = evaluateDeployPlan({
      model: flash,
      cardId: "a3-die64g",
      version: "v0.34.0",
      weightPrecision: "w4a8",
      tpSize: 8,
      enableEp: true,
      maxModelLen: 32768,
      maxNumBatchedTokens: 2048,
    });
    const limits = limitsFromPlan(plan);
    expect(plan.fourQuestions.q2Capacity.blocksPerMaxSeq).toBe(781);
    const short = { arrivalMs: 0, input: 128, output: 1 };
    expect(simulate(limits, [short], tick).peakBlocks).toBe(28);
    expect(simulate({ ...limits, blocks: 56 }, [short, short], tick).steps).toBe(1);
    expect(simulate({ ...limits, blocks: 55 }, [short, short], tick).steps).toBe(2);
    expect(() => simulate({ ...limits, blocks: 27 }, [short], tick)).toThrow(/capacity/);
    expect(simulate(limits, [{ arrivalMs: 0, input: 32767, output: 1 }], tick).peakBlocks).toBe(781);
  });

  it("counts only unfinished tokens and does not start an arrival mid-step", () => {
    const steps: StepRecord[] = [];
    const r = simulate(
      config,
      [job, { ...job, arrivalMs: 0.25, input: 6, cachedTokens: 2, output: 1 }],
      tick,
      { onStep: (e) => steps.push(e) },
    );
    expect(steps.map((s) => [s.prefillTokens, s.decodeTokens])).toEqual([
      [2, 0],
      [3, 1],
      [1, 1],
    ]);
    expect(r.requests[1]).toMatchObject({ queueMs: 0.75, ttftMs: 2.75, tpotMs: null });
    expect(r.tpotMs?.p50).toBe(1);
    expect(r.peakQueue).toBe(1);
  });

  it("backfills at completion under a client cap and includes idle time in throughput", () => {
    const r = simulate(config, [job, job, { ...job, arrivalMs: 9, output: 1 }], tick, {
      clientConcurrency: 1,
    });
    expect(r.requests.map((x) => x.arrivalMs)).toEqual([0, 3, 9]);
    expect(r.peakQueue).toBe(0);
    expect(r.busyFraction).toBe(0.7);
    expect(r.outputPerCard).toBe(700);
  });

  it("requires space for the full known input before admitting even the first chunk", () => {
    const limits = { ...config, blockSize: 1, blocks: 4, budget: 2 };
    const jobs = [job, { ...job, input: 4, output: 1 }];
    const steps: StepRecord[] = [];
    const r = simulate(limits, jobs, tick, { onStep: (s) => steps.push(s) });
    expect(r.preemptions).toBe(0);
    expect(r.deferredRequests).toBe(1);
    expect(r.requests[1]).toMatchObject({ startMs: 3, firstMs: 5, ttftMs: 5, queueMs: 3 });
    expect(steps.map((x) => x.prefillTokens)).toEqual([2, 0, 0, 2, 2]);
    // Only allocate the current chunk after the check.
    expect(steps.map((x) => x.blocks)).toEqual([2, 3, 4, 2, 4]);
    expect(simulate(limits, jobs, tick, { reserveFullInput: false }).preemptions).toBe(1);
  });
  it("checks the entire prompt including the cached prefix and never reads future output length at admission", () => {
    const limits = { ...config, blockSize: 1, blocks: 5, budget: 3 };
    const r = simulate(limits, [job, { ...job, input: 5, cachedTokens: 2, output: 1 }], tick);
    expect(r.preemptions).toBe(0);
    expect(r.requests[1]?.startMs).toBe(3);
    const both = simulate({ ...config, blocks: 2 }, [job, job], tick);
    expect(both.requests.map((x) => x.firstMs)).toEqual([1, 1]);
    expect(both.preemptions).toBe(1);
  });

  it("rebuilds evicted KV including generated tokens without emitting twice", () => {
    const batches: Batch[] = [];
    const r = simulate({ ...config, blocks: 2 }, [job, job], (b) => {
      batches.push(b);
      return tick();
    });
    expect(r.preemptions).toBe(1);
    expect(r.peakLaneBlocks).toBe(2);
    expect(batches[3]?.chunks).toEqual([{ prefix: 0, tokens: 3 }]);
    expect(r.requests.map((x) => [x.firstMs, x.endMs, x.tpotMs])).toEqual([
      [1, 3, 1],
      [1, 5, 2],
    ]);
  });

  it("preserves logits for an admitted request when a waiting request cannot fit", () => {
    const r = simulate({ ...config, blocks: 2 }, [{ ...job, input: 3, output: 1 }, job], (b) => ({
      ms: b.logits,
    }));
    expect(r.requests[1]?.queueMs).toBe(1);
    expect(r.steps).toBe(4);
  });

  it("waits for the slow lane and uses only matching full-step timings", () => {
    const sample = {
      activeDp: 2,
      ms: 4,
      batch: { chunks: [{ tokens: 2, prefix: 0 }], logits: 1, contexts: [] },
    };
    // The 2+3 and 2+2 batches have different global expert routing loads.
    const clock = withSamples([sample, { ...sample, ms: 2 }, { ...sample, groupRows: 5, ms: 3 }], tick);
    expect(clock(sample.batch, 1)).toEqual({ ms: 1 });
    const r = simulate({ ...config, dp: 2, cards: 4 }, [job, { ...job, input: 3 }], clock);
    expect(r.ttftMs.p95).toBe(3);
    expect(r.outputPerCard).toBe(300);
    expect(r.measuredTimeFraction).toBe(0);
    expect(simulate({ ...config, dp: 2 }, [job, job], clock).measuredTimeFraction).toBe(0.6);
  });

  it("separates multi-DP decode samples by uniformDecode and never uses undefined as a wildcard", () => {
    const localDecode: Batch = { chunks: [], contexts: [128], logits: 1 };
    const prefillBatch: Batch = { chunks: [{ tokens: 4, prefix: 0 }], contexts: [], logits: 1 };
    const fallback = (_b: Batch, _dp: number, _g?: number, _m?: number, u?: boolean) => ({
      ms: u === true ? 71 : u === false ? 72 : 73,
    });
    const clock = withSamples(
      [
        { batch: localDecode, activeDp: 2, groupRows: 5, maxLaneRows: 4, uniformDecode: true, ms: 10 },
        { batch: localDecode, activeDp: 2, groupRows: 5, maxLaneRows: 4, uniformDecode: false, ms: 25 },
        { batch: localDecode, activeDp: 2, groupRows: 5, maxLaneRows: 4, ms: 99 },
        { batch: localDecode, activeDp: 1, ms: 6 },
      ],
      fallback,
    );
    expect(clock(localDecode, 2, 5, 4, true)).toEqual({ ms: 10, measured: true });
    expect(clock(localDecode, 2, 5, 4, false)).toEqual({ ms: 25, measured: true });
    expect(clock(localDecode, 2, 5, 4)).toEqual({ ms: 73 });
    expect(clock(localDecode, 1)).toEqual({ ms: 6, measured: true });

    const unannotatedOnly = withSamples(
      [{ batch: localDecode, activeDp: 2, groupRows: 5, maxLaneRows: 4, ms: 99 }],
      fallback,
    );
    expect(unannotatedOnly(localDecode, 2, 5, 4, true)).toEqual({ ms: 71 });
    expect(unannotatedOnly(localDecode, 2, 5, 4, false)).toEqual({ ms: 72 });
    expect(unannotatedOnly(localDecode, 2, 5, 4)).toEqual({ ms: 73 });

    expect(() =>
      withSamples([{ batch: prefillBatch, activeDp: 2, uniformDecode: true, ms: 5 }], fallback),
    ).toThrow(/Invalid step sample/);
    expect(() =>
      withSamples([{ batch: localDecode, activeDp: 1, uniformDecode: false, ms: 5 }], fallback),
    ).toThrow(/Invalid step sample/);
  });

  it("keeps idle DP lanes unknown across direct, withSamples and simulate paths and rejects contradictory queries", () => {
    const localDecode: Batch = { chunks: [], contexts: [3], logits: 1 };
    const prefill3: Batch = { chunks: [{ tokens: 3, prefix: 0 }], contexts: [], logits: 1 };
    const seen: (boolean | undefined)[] = [];
    const dp2Fallback = Object.assign(
      (_b: Batch, _dp: number, _g?: number, _m?: number, u?: boolean) => {
        seen.push(u);
        return { ms: u === undefined ? 17 : u ? 11 : 23 };
      },
      { configuredDp: 2 },
    );

    // Unlabeled single-active-lane sample does not prove DP2 idle-lane equivalence.
    const unlabeled = withSamples([{ batch: localDecode, activeDp: 1, ms: 123 }], dp2Fallback);
    expect(unlabeled(localDecode, 1)).toEqual({ ms: 17 });
    const simIdle = simulate(
      { ...config, dp: 2, cards: 2 },
      [{ arrivalMs: 0, input: 2, output: 2 }],
      unlabeled,
    );
    expect(simIdle.measuredTimeFraction).toBe(0);

    // Explicitly proven DP2 1-active sample matches DP2 1-active, never DP1 or DP4.
    const provenDp2 = withSamples([{ batch: localDecode, dp: 2, activeDp: 1, ms: 123 }], dp2Fallback);
    expect(provenDp2(localDecode, 1)).toEqual({ ms: 123, measured: true });
    const simProven = simulate(
      { ...config, dp: 2, cards: 2 },
      [{ arrivalMs: 0, input: 2, output: 2 }],
      provenDp2,
    );
    expect(simProven.measuredTimeFraction).toBeGreaterThan(0);

    // DP4 partial-active (2 of 4 lanes active) does not match unlabeled 2-lane sample.
    const unlabeled2 = withSamples(
      [{ batch: localDecode, activeDp: 2, groupRows: 2, maxLaneRows: 1, uniformDecode: true, ms: 88 }],
      (_b, _a, _g, _m, u) => ({ ms: u === undefined ? 19 : 99 }),
    );
    const simDp4Partial = simulate(
      { ...config, dp: 4, cards: 4 },
      [
        { arrivalMs: 0, input: 2, output: 2 },
        { arrivalMs: 0, input: 2, output: 2 },
      ],
      unlabeled2,
    );
    expect(simDp4Partial.measuredTimeFraction).toBe(0);

    // Contradictory query (Prefill batch + uniformDecode: true) must never forward true to fallback.
    seen.length = 0;
    expect(() => unlabeled(prefill3, 2, 6, 3, true)).toThrow(/Invalid/);
    expect(seen).not.toContain(true);
  });

  it("propagates exact activeLaneRows from simulate and distinguishes DP>=3 lane distributions in withSamples", () => {
    const pre = (tokens: number): Batch => ({ chunks: [{ tokens, prefix: 0 }], contexts: [], logits: 1 });
    const observedLanes: (readonly number[] | undefined)[] = [];
    simulate(
      { ...config, dp: 3, cards: 3, budget: 16, blocks: 32 },
      [1, 8, 9].map((input) => ({ arrivalMs: 0, input, output: 1 })),
      (_b, _a, _g, _m, _u, _d, lanes) => {
        observedLanes.push(lanes);
        return { ms: 1 };
      },
    );
    expect(observedLanes).toEqual([
      [1, 8, 9],
      [1, 8, 9],
      [1, 8, 9],
    ]);

    const forwarded: (readonly number[] | undefined)[] = [];
    const clock = withSamples(
      [
        {
          batch: pre(9),
          dp: 4,
          activeDp: 3,
          groupRows: 18,
          maxLaneRows: 9,
          activeLaneRows: [1, 8, 9],
          ms: 41,
        },
        {
          batch: pre(9),
          dp: 4,
          activeDp: 3,
          groupRows: 18,
          maxLaneRows: 9,
          activeLaneRows: [4, 5, 9],
          ms: 29,
        },
      ],
      (_b, _a, _g, _m, _u, _d, lanes) => {
        forwarded.push(lanes);
        return { ms: 7 };
      },
      { dp: 4 },
    );
    expect(clock(pre(9), 3, 18, 9, undefined, 4, [9, 1, 8])).toEqual({ ms: 41, measured: true });
    expect(clock(pre(9), 3, 18, 9, undefined, 4, [5, 9, 4])).toEqual({ ms: 29, measured: true });
    expect(clock(pre(9), 3, 18, 9, undefined, 4, [2, 7, 9])).toEqual({ ms: 7 });
    expect(forwarded).toEqual([[2, 7, 9]]);
    expect(() => clock(pre(9), 3, 18, 9, undefined, 4, [1, 7, 9])).toThrow(/Invalid/);
    expect(() =>
      withSamples(
        [{ batch: pre(9), activeDp: 3, groupRows: 18, maxLaneRows: 9, activeLaneRows: [1, 9], ms: 5 }],
        tick,
      ),
    ).toThrow(/Invalid/);
  });

  it("refuses to match ambiguous DP>=3 totals to uniform samples and rejects unrealizable totals before fallback", () => {
    const pre = (tokens: number): Batch => ({ chunks: [{ tokens, prefix: 0 }], contexts: [], logits: 1 });
    const dec = (count: number): Batch => ({
      chunks: [],
      contexts: Array<number>(count).fill(32),
      logits: count,
    });
    const guarded = withSamples(
      [
        {
          batch: pre(6),
          dp: 4,
          activeDp: 3,
          groupRows: 18,
          maxLaneRows: 6,
          activeLaneRows: [6, 6, 6],
          ms: 999,
        },
        { batch: pre(6), dp: 4, activeDp: 3, groupRows: 8, ms: 88 },
        { batch: pre(1), dp: 4, activeDp: 3, groupRows: 3, ms: 55 },
      ],
      () => ({ ms: 7 }),
      { dp: 4 },
    );
    expect(guarded(pre(6), 3, 18)).toEqual({ ms: 7 });
    expect(guarded(pre(6), 3)).toEqual({ ms: 7 });
    expect(guarded(pre(6), 3, 18, 6)).toEqual({ ms: 999, measured: true });
    expect(guarded(pre(6), 3, 8)).toEqual({ ms: 88, measured: true });
    expect(guarded(pre(1), 3)).toEqual({ ms: 7 });
    expect(guarded(pre(1), 3, 3)).toEqual({ ms: 55, measured: true });

    expect(() =>
      withSamples([{ batch: pre(6), dp: 4, activeDp: 3, groupRows: 18, ms: 999 }], tick, { dp: 4 }),
    ).toThrow(/Invalid/);
    expect(() => withSamples([{ batch: pre(6), dp: 4, activeDp: 3, ms: 999 }], tick, { dp: 4 })).toThrow(
      /Invalid/,
    );

    let fallbackCalls = 0;
    const f = withSamples(
      [],
      () => {
        fallbackCalls++;
        return { ms: 7 };
      },
      { dp: 4 },
    );
    expect(() => f(pre(5), 3, 6)).toThrow(/Invalid/);
    expect(() => f(pre(5), 4, 7)).toThrow(/Invalid/);
    expect(() => f(dec(5), 4, 7)).toThrow(/Invalid/);
    expect(() => f(pre(5), 1, 6)).toThrow(/Invalid/);
    expect(() => f(pre(5), 2, 5)).toThrow(/Invalid/);
    expect(() => f(pre(6), 3, undefined, 5)).toThrow(/Invalid/);
    expect(fallbackCalls).toBe(0);
  });

  it("rejects impossible jobs and invalid clocks", () => {
    expect(() => simulate({ ...config, blocks: 1 }, [job], tick)).toThrow(/capacity/);
    expect(() => simulate(config, [{ ...job, cachedTokens: 1 }], tick)).toThrow(/unaligned/);
    expect(() => simulate(config, [job], () => ({ ms: NaN }))).toThrow(/step time/);
  });
});

it("certifies identical schedules across every reported integer block interval", () => {
  for (const dp of [1, 2])
    for (const prequeue of [true, false])
      for (const reserveFullInput of [true, false]) {
        const jobs = Array.from({ length: 15 }, (_, i) => ({
          input: 3 + ((i * 3) % 7),
          output: 1 + ((i * 5) % 8),
          arrivalMs: Math.floor(i / 4) * 2.1,
          cachedTokens: i % 3 === 0 ? 2 : 0,
        }));
        const run = (blocks: number) => {
          const steps: StepRecord[] = [];
          const r = simulate(
            { ...config, budget: 6, maxSeqs: 7, dp, blocks },
            jobs,
            (b) => ({ ms: 0.5 + b.chunks.length + 0.3 * b.contexts.length }),
            { clientConcurrency: 10, prequeue, reserveFullInput, onStep: (x) => steps.push(x) },
          );
          return { timeline: steps, ...r };
        };
        const records = Array.from({ length: 38 }, (_, i) => run(8 + i));
        for (const [i, r] of records.entries()) {
          const { low, high } = r.stableBlocks;
          expect(low).toBeLessThanOrEqual(i + 8);
          expect(high ?? Infinity).toBeGreaterThanOrEqual(i + 8);
          for (let j = Math.max(low, 8); j <= Math.min(45, high ?? 45); j++) {
            expect(records[j - 8]!.stableBlocks).toEqual(r.stableBlocks);
            expect(records[j - 8]!.requests).toEqual(r.requests);
            expect(records[j - 8]!.timeline).toEqual(r.timeline);
          }
        }
        expect(records.at(-1)!.stableBlocks.high).toBeNull();
      }
});

it("includes full prompt prechecks and the largest request, even for inputs admitted in many chunks", () => {
  const jobs = [
    { ...job, input: 5, output: 2 },
    { ...job, input: 5, output: 2 },
  ];
  const run = (blocks: number) => simulate({ ...config, blocks }, jobs, tick);
  // The first job needs three blocks before the second can be checked.
  // Five is still insufficient and gives the same queue. Six admits both.
  expect(run(4).stableBlocks).toEqual({ low: 3, high: 5 });
  expect(run(4)).toEqual(run(5));
  expect(run(5).requests).not.toEqual(run(6).requests);
  expect(run(6).stableBlocks).toEqual({ low: 6, high: null });
  expect(simulate(config, [jobs[0]!], tick).stableBlocks.low).toBe(3);
});

describe("independent DP KV pools", () => {
  const limits = { dp: 2, cards: 2, maxSeqs: 8, maxLength: 16, budget: 64, blockSize: 16, blocks: 2 };
  const jobs = Array.from({ length: 6 }, () => ({ arrivalMs: 0, input: 8, output: 2 }));
  it("keeps the extra block local to its owner and certifies a range for the minimum", () => {
    const equal = simulate(limits, jobs, tick);
    expect(equal.deferredRequests).toBe(2);
    for (const blockOffsets of [
      [0, 1],
      [1, 0],
    ]) {
      const varied = simulate({ ...limits, blockOffsets }, jobs, tick);
      expect(varied.deferredRequests).toBe(1);
      expect(varied.stableBlocks).toEqual({ low: 2, high: 2 });
      const full = simulate({ ...limits, blockOffsets, blocks: 4 }, jobs, tick);
      expect(full.deferredRequests).toBe(0);
      expect(full.stableBlocks).toEqual({ low: 3, high: null });
    }
  });
  it("rejects invalid differences from the smallest pool", () => {
    for (const blockOffsets of [
      [],
      [0],
      [0, 1, 2],
      [1, 2],
      [0, -1],
      [0, 0.1],
      [0, Number.NaN],
      [0, Number.MAX_SAFE_INTEGER],
    ]) {
      expect(() => simulate({ ...limits, blockOffsets }, jobs, tick)).toThrow(/Invalid/);
    }
  });
});
