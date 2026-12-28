import { describe, expect, it } from "vitest";
import { getCatalogModel } from "../../modelspec/catalog";
import { evaluateDeployPlan } from "../../modelspec/deployCalculator";
import { evaluatePdDeployPlan, type PoolDeployInput } from "../../modelspec/pdDeployCalculator";
import { pullBoundary } from "../../modelspec/pdPayload";
import { evaluateDisaggregatedPdPhysics } from "../latencyPhysics";
import { snapshotPoolStep } from "./costBasis";
import { type Batch, limitsFromPlan, withSamples } from "./events";
import { operatorClock } from "./operatorClock";
import { type PullJob, type PullOptions, simulatePull } from "./pdEvents";
import { comparePullPlan } from "./pullPlan";

const job: PullJob = { arrivalMs: 0, input: 4, output: 3, prefillTokens: 4, payloadBytes: 2 ** 20 };
const limits = { dp: 1, cards: 1, maxSeqs: 1, maxLength: 32, budget: 4, blockSize: 2, blocks: 8 };
const initial: PullOptions = {
  prefill: { instances: 1, clock: () => ({ ms: 2, measured: true }), limits },
  decode: { instances: 1, clock: () => ({ ms: 3 }), limits },
  clientConcurrency: 4,
  payloadGiBps: 1000 / 1024,
};
const repeat = (n: number) => Array.from({ length: n }, () => job);

describe("pull-based scheduling", () => {
  it("counts the first token on D only and charges a full output token count", () => {
    const x = simulatePull([job], initial);
    expect(x.elapsedMs).toBe(12);
    expect(x.requests[0]).toMatchObject({
      ttftMs: 6,
      tpotMs: 3,
      prefillMs: 2,
      transferMs: 1,
      firstStepMs: 3,
      endMs: 12,
    });
    expect(x.outputPerCard).toBe(125);
    expect(x.prefill.measuredTimeFraction).toBe(1);
    expect(x.decode.measuredTimeFraction).toBe(0);
    expect(x.peakHeldBlocks).toBe(2);
    expect(x.decode.peakLaneBlocks).toBe(3);
    expect(simulatePull([{ ...job, output: 1 }], initial).tpotMs).toBeNull();
  });
  it("attributes each step once to the slowest DP lane and keeps simultaneous workers separate", () => {
    const limits2 = { ...limits, dp: 2, cards: 2 };
    const x = simulatePull([{ ...job, input: 3, prefillTokens: 3 }, job], {
      ...initial,
      prefill: {
        instances: 1,
        limits: limits2,
        clock: (b) => {
          const n = b.chunks[0]!.tokens;
          return {
            ms: n,
            basisUs: {
              sample: n === 3 ? 3000 : 0,
              interpolation: 0,
              proxy: n === 4 ? 1000 : 0,
              estimate: n === 4 ? 3000 : 0,
            },
          };
        },
      },
      decode: {
        instances: 2,
        limits,
        clock: () => ({ ms: 3, basisUs: { sample: 1000, interpolation: 2000, proxy: 0, estimate: 0 } }),
      },
    });
    expect(x.prefill.basisMs).toEqual({ sample: 0, interpolation: 0, proxy: 1, estimate: 3 });
    expect(x.decode.basisMs).toEqual({ sample: 6, interpolation: 12, proxy: 0, estimate: 0 });
    expect(x.decode.measuredTimeFraction).toBe(0);
    expect(simulatePull([job], initial).prefill.basisMs).toBeNull();
  });
  it("retains P pages until acknowledgement, and waits for D space before pulling", () => {
    const prefill = { ...initial.prefill, limits: { ...limits, blocks: 2 } };
    const r = simulatePull(repeat(3), { ...initial, prefill });
    expect(r.requests.map((x) => x.startMs)).toEqual([0, 3, 13]);
    expect(r.requests.map((x) => x.networkStartMs)).toEqual([2, 12, 22]);
    expect(r.requests.map((x) => x.firstMs)).toEqual([6, 16, 26]);
    expect(r.dBlockedMs).toBe(14);
    expect(r.prefill.peakLaneBlocks).toBe(2);
    const fixed = { ...initial.prefill, limits: { ...limits, stateSlots: 1 } };
    expect(simulatePull(repeat(3), { ...initial, prefill: fixed }).requests).toEqual(r.requests);
  });
  it("lets the link, prefill and decode overlap, serializing only transfers with one shared limit", () => {
    const r = simulatePull(repeat(2), {
      ...initial,
      overheadMs: 2,
      prefill: { ...initial.prefill, instances: 2 },
      decode: { ...initial.decode, instances: 2 },
    });
    expect(r.requests.map((x) => x.pEndMs)).toEqual([2, 2]);
    expect(r.requests.map((x) => x.networkStartMs)).toEqual([2, 5]);
    expect(r.requests.map((x) => x.endMs)).toEqual([14, 17]);
    expect(r.linkBusyMs).toBe(6);
    expect(r.peakHeldBlocks).toBe(4);
    expect(r.outputPerCard).toBeCloseTo(6000 / 17 / 4);
  });
  it("keeps mid-step arrivals out of the active step and honors the client cap", () => {
    const decode = { ...initial.decode, limits: { ...limits, maxSeqs: 4 } };
    const r = simulatePull([job, { ...job, arrivalMs: 0.5 }], { ...initial, decode });
    expect(r.requests.map((x) => x.arrivalMs)).toEqual([0, 0.5]);
    expect(r.requests[1]).toMatchObject({
      waitPrefillMs: 1.5,
      networkEndMs: 5,
      waitDecodeMs: 1,
      dStartMs: 6,
      firstMs: 9,
    });
    const refill = simulatePull(repeat(2), { ...initial, clientConcurrency: 1 });
    expect(refill.requests.map((x) => x.arrivalMs)).toEqual([0, 12]);
    const gap = simulatePull([job, { ...job, arrivalMs: 100 }], initial);
    expect(gap.elapsedMs).toBe(112);
  });
  it("checks the original Prefill prompt plus placeholder before connector truncation", () => {
    const bounded = { ...initial, prefill: { ...initial.prefill, limits: { ...limits, maxLength: 4 } } };
    expect(() => simulatePull([{ ...job, prefillTokens: 3 }], bounded)).toThrow(/范围/);
    expect(simulatePull([{ ...job, input: 3, prefillTokens: 2 }], bounded).requests).toHaveLength(1);
  });
  it("rejects impossible reservations, warm cache, non-finite times and ambiguous clock rates", () => {
    for (const bad of [
      { cachedTokens: 1 },
      { input: 1, prefillTokens: 0 },
      { payloadBytes: 0 },
      { prefillTokens: 2 },
      { output: 20 },
    ])
      expect(() => simulatePull([{ ...job, ...bad }], initial)).toThrow();
    for (const bad of [0, NaN, Infinity])
      expect(() => simulatePull([job], { ...initial, payloadGiBps: bad })).toThrow();
    expect(() =>
      simulatePull([job], { ...initial, decode: { ...initial.decode, clock: () => ({ ms: NaN }) } }),
    ).toThrow();
  });
  it("conserves every request, byte and timestamp across heterogeneous bursts", () => {
    const jobs = Array.from({ length: 51 }, (_, i) => ({
      ...job,
      input: 1 + (i % 9),
      prefillTokens: 1 + (i % 9),
      output: 1 + (i % 6),
      arrivalMs: (i % 4) * 1.5,
      payloadBytes: 2 ** 20 * (1 + (i % 3)),
    }));
    const l = { ...limits, dp: 2, maxSeqs: 3 };
    const r = simulatePull(jobs, {
      ...initial,
      prefill: { ...initial.prefill, limits: l },
      decode: { ...initial.decode, limits: l },
      clientConcurrency: 12,
    });
    expect(r.linkBusyMs).toBe(102);
    expect(r.requests).toHaveLength(51);
    expect(r.decode.peakLaneBlocks).toBeLessThanOrEqual(l.blocks);
    expect(r.prefill.peakLaneBlocks).toBeLessThanOrEqual(l.blocks);
    for (const [i, x] of r.requests.entries()) {
      expect(x.id).toBe(i);
      expect(x.arrivalMs).toBeGreaterThanOrEqual(jobs[i]!.arrivalMs);
      expect(
        [x.waitPrefillMs, x.prefillMs, x.waitTransferMs, x.transferMs, x.waitDecodeMs, x.firstStepMs].every(
          (v) => v >= 0,
        ),
      ).toBe(true);
      expect(
        x.waitPrefillMs + x.prefillMs + x.waitTransferMs + x.transferMs + x.waitDecodeMs + x.firstStepMs,
      ).toBe(x.ttftMs);
      expect(x.ttftMs + (x.tpotMs ?? 0) * (jobs[i]!.output - 1)).toBeCloseTo(x.endMs - x.arrivalMs);
    }
  });
});

function setup(id: string) {
  const side: PoolDeployInput = {
    cardId: "a3-die64g",
    instanceCount: 1,
    weightPrecision: "w8a8_dynamic",
    kvCacheDtype: "auto",
    tpSize: 2,
    ppSize: 1,
    dpSize: 1,
    pcpSize: 1,
    dcpSize: 1,
    enableEp: false,
    gpuMemoryUtilization: 0.9,
    maxModelLen: 8192,
    maxNumBatchedTokens: 2048,
    maxNumSeqs: 64,
    cudagraphMode: "FULL_DECODE_ONLY",
  };
  return evaluatePdDeployPlan({
    model: getCatalogModel(id)!.source,
    version: "v0.34.0",
    connector: "MooncakeConnectorV1",
    prefill: side,
    decode: side,
  });
}
describe("from calculated plans to pull events", () => {
  it("keeps the last prompt token on D for recurrent states", () => {
    const pd = setup("qwen3.5-397b-a17b");
    expect(pullBoundary(pd, 129)).toMatchObject({ truncated: true, prefillTokens: 128, decodePrefix: 128 });
    expect(pullBoundary(pd, 1)).toMatchObject({ truncated: false, prefillTokens: 1, decodePrefix: 0 });
    expect(pullBoundary(setup("qwen3-8b"), 129)).toMatchObject({
      truncated: false,
      prefillTokens: 129,
      decodePrefix: 128,
    });
  });
  it("counts D replay once and treats the placeholder as a P context slot", () => {
    const pd = setup("qwen3-8b");
    const opts = { pdReport: pd, inputLen: 128, outputLen: 1, concurrency: 1, cardsPerNode: 16 };
    const fit = evaluateDisaggregatedPdPhysics(opts);
    expect(fit.estimatedTtftMs).toBeGreaterThan(fit.kvTransferMs! + fit.estimatedTpotMs);
    const overflow = evaluateDisaggregatedPdPhysics({
      ...opts,
      pdReport: {
        ...pd,
        prefillPlan: {
          ...pd.prefillPlan,
          inputSummary: { ...pd.prefillPlan.inputSummary, maxModelLen: 128 },
        },
      },
    });
    expect(overflow.maxSupportedConcurrency).toBe(0);
    expect(overflow.estimatedThroughputTokPerSec).toBe(0);
  });
  it("reuses cold page transfers and physical placement from the deployment", () => {
    const pd = setup("qwen3-8b");
    const r = comparePullPlan(
      pd,
      repeat(4).map(() => ({ input: 262, output: 3, arrivalMs: 0 })),
      { payloadGiBps: 1000 / 1024, clientConcurrency: 4, nodeBudget: 2 },
    );
    expect(r.logical).toBe(false);
    expect(r.payloadBytes).toBe(4 * 54 * 2 ** 20);
    expect(r.current.linkBusyMs).toBe(216);
    expect(r.current.layout).toEqual(pd.clusterTotals);
    expect(r.variants.map((x) => [x.P, x.D, x.withinBudget])).toEqual([
      [2, 1, false],
      [1, 2, false],
    ]);
    expect(r.variants.every((x) => x.linkBusyMs === 216 && x.layout.totalPhysicalCards === 3)).toBe(true);
  });

  it("keeps idle DP unknown in P/D pools, enforces custom bill conservation, and preserves pure StepTime clocks", () => {
    const decode1: Batch = { chunks: [], contexts: [4], logits: 1 };
    const unlabeled = withSamples([{ batch: decode1, activeDp: 1, ms: 123 }], () => ({ ms: 3 }));
    const idlePd = simulatePull([job], {
      ...initial,
      decode: { instances: 1, limits: { ...limits, dp: 2, cards: 2 }, clock: unlabeled },
    });
    expect(idlePd.decode.measuredTimeFraction).toBe(0);
    expect(idlePd.decode.basisMs).toBeNull();

    const provenPd = simulatePull([job], {
      ...initial,
      decode: {
        instances: 1,
        limits: { ...limits, dp: 2, cards: 2 },
        clock: withSamples([{ batch: decode1, dp: 2, activeDp: 1, ms: 123 }], () => ({ ms: 3 })),
      },
    });
    expect(provenPd.decode.measuredTimeFraction).toBeGreaterThan(0);

    // Real operatorClock P/D pool conserves semanticTimes === operatorTimes === basisMs.
    const pd = setup("qwen3-8b");
    const real = comparePullPlan(pd, [{ input: 128, output: 3, arrivalMs: 0 }], {
      payloadGiBps: 1000 / 1024,
      clientConcurrency: 1,
      nodeBudget: 2,
    }).current;
    for (const side of [real.prefill, real.decode]) {
      const basisTotal = Object.values(side.basisMs!).reduce((a, b) => a + b, 0);
      expect(side.operatorTimes.reduce((a, b) => a + b.us, 0) / 1000).toBeCloseTo(basisTotal, 6);
      expect(side.semanticTimes.reduce((a, b) => a + b.us, 0) / 1000).toBeCloseTo(basisTotal, 6);
    }

    // Mismatched custom P/D bill, NaN charge, and incomplete itemized bill must be rejected.
    expect(() =>
      simulatePull([job], {
        ...initial,
        decode: {
          ...initial.decode,
          clock: () => ({
            ms: 1,
            basisUs: { sample: 500, interpolation: 0, proxy: 0, estimate: 0 },
            charges: [
              { stage: "head", semanticOp: "lm_head", operator: "lm_head", basis: "sample", us: 500 },
            ],
          }),
        },
      }),
    ).toThrow(/不守恒/);

    expect(() =>
      simulatePull([job], {
        ...initial,
        decode: {
          ...initial.decode,
          clock: () => ({
            ms: 1,
            charges: [
              { stage: "head", semanticOp: "lm_head", operator: "lm_head", basis: "sample", us: 1000 },
            ],
          }),
        },
      }),
    ).toThrow(/不守恒/);

    // P2-04(b) & (c): Reject falsy non-undefined stageUs (null, false, 0) and prototype-inherited basisUs.
    for (const badStage of [null, false, 0]) {
      expect(() =>
        simulatePull([job], {
          ...initial,
          decode: {
            ...initial.decode,
            clock: () =>
              ({
                ms: 1,
                stageUs: badStage,
                basisUs: { sample: 1000, interpolation: 0, proxy: 0, estimate: 0 },
                charges: [
                  { stage: "head", semanticOp: "lm_head", operator: "lm_head", basis: "sample", us: 1000 },
                ],
              }) as unknown as ReturnType<PullOptions["decode"]["clock"]>,
          },
        }),
      ).toThrow(/不守恒/);
    }
    const protoBasis = Object.assign(Object.create({ sample: 1000 }), {
      interpolation: 0,
      proxy: 0,
      estimate: 0,
      extra: 0,
    });
    expect(() =>
      simulatePull([job], {
        ...initial,
        decode: {
          ...initial.decode,
          clock: () => ({ ms: 1, basisUs: protoBasis }),
        },
      }),
    ).toThrow(/不守恒/);

    // P2-04-E: Prototype-inherited semanticOp under requireSemantic=false must be rejected, never included in semanticTimes.
    const inheritedSemantic = Object.assign(Object.create({ semanticOp: "lm_head" }), {
      stage: "head" as const,
      operator: "test",
      basis: "sample" as const,
      us: 1000,
    });
    expect(() =>
      simulatePull([job], {
        ...initial,
        decode: {
          ...initial.decode,
          clock: () => ({
            ms: 1,
            basisUs: { sample: 1000, interpolation: 0, proxy: 0, estimate: 0 },
            charges: [inheritedSemantic],
          }),
        },
      }),
    ).toThrow(/不守恒/);

    // P2-04-E: Non-enumerable legal key + extra enumerable bogus key on basisUs must be rejected.
    const nonEnumBasis = { interpolation: 0, proxy: 0, estimate: 0, bogus: 0 } as Record<string, number>;
    Object.defineProperty(nonEnumBasis, "sample", { value: 1000, enumerable: false });
    expect(() =>
      simulatePull([job], {
        ...initial,
        decode: {
          ...initial.decode,
          clock: () => ({
            ms: 1,
            basisUs: nonEnumBasis as unknown as NonNullable<
              ReturnType<PullOptions["decode"]["clock"]>["basisUs"]
            >,
          }),
        },
      }),
    ).toThrow(/不守恒/);

    // P2-04-D: Stateful getter & cross-DP-lane shared mutable Charge in simulatePull cannot skew critical summaries.
    let pdReads = 0;
    const pdGetter = simulatePull([{ ...job, output: 1 }], {
      ...initial,
      decode: {
        ...initial.decode,
        clock: () => ({
          ms: 1,
          basisUs: { sample: 1000, interpolation: 0, proxy: 0, estimate: 0 },
          charges: [
            {
              stage: "head",
              semanticOp: "lm_head",
              operator: "lm_head",
              basis: "sample",
              get us() {
                pdReads++;
                return pdReads === 1 ? 1000 : 9000;
              },
            },
          ],
        }),
      },
    });
    expect(pdGetter.decode.basisMs?.sample).toBe(1);
    expect(pdGetter.decode.operatorTimes[0]?.us).toBe(1000);
    expect(pdGetter.decode.semanticTimes[0]?.us).toBe(1000);

    const sharedPdBasis = { sample: 0, interpolation: 0, proxy: 0, estimate: 0 };
    const sharedPdCharge = {
      stage: "head" as const,
      semanticOp: "lm_head" as const,
      operator: "lm_head",
      basis: "sample" as const,
      us: 0,
    };
    const sharedPd = simulatePull(
      [
        { ...job, input: 4, prefillTokens: 4, output: 1 },
        { ...job, input: 2, prefillTokens: 2, output: 1 },
      ],
      {
        ...initial,
        prefill: {
          instances: 1,
          limits: { ...limits, dp: 2, cards: 2 },
          clock: (b) => {
            const ms = b.chunks[0]!.tokens === 4 ? 2 : 1;
            sharedPdBasis.sample = ms * 1000;
            sharedPdCharge.us = ms * 1000;
            return {
              ms,
              basisUs: sharedPdBasis,
              charges: [sharedPdCharge],
            };
          },
        },
      },
    );
    expect(sharedPd.prefill.basisMs?.sample).toBe(2);
    expect(sharedPd.prefill.operatorTimes[0]?.us).toBe(2000);
    expect(sharedPd.prefill.semanticTimes[0]?.us).toBe(2000);

    // Batch 2.1.4 P/D boundary checks:
    // (1) Wrapper around native operatorClock mutating lane 0's bill in lane 1 cannot zero out operatorTimes.
    const pdDp2Plan = {
      ...pd.prefillPlan,
      inputSummary: { ...pd.prefillPlan.inputSummary, tpSize: 1, dpSize: 2 },
    };
    const nativePdClock = operatorClock(pdDp2Plan);
    let prevPdBill: ReturnType<typeof nativePdClock> | undefined;
    const wrappedPd = simulatePull(
      [
        { ...job, input: 64, prefillTokens: 64, output: 1 },
        { ...job, input: 2, prefillTokens: 2, output: 1 },
      ],
      {
        ...initial,
        prefill: {
          instances: 1,
          limits: limitsFromPlan(pdDp2Plan),
          clock: (b, a, g, m, u, d) => {
            if (prevPdBill) {
              prevPdBill.charges.length = 0;
              prevPdBill.stageUs.head += 1000;
              prevPdBill.basisUs.estimate += 1000;
            }
            const next = nativePdClock(b, a, g, m, u, d);
            prevPdBill = next;
            return next;
          },
        },
        decode: {
          ...initial.decode,
          limits: { ...limits, maxLength: 128, blocks: 64 },
        },
      },
    );
    const pdBasisTotal = Object.values(wrappedPd.prefill.basisMs!).reduce((a, b) => a + b, 0);
    expect(wrappedPd.prefill.operatorTimes.reduce((a, b) => a + b.us, 0) / 1000).toBeCloseTo(pdBasisTotal, 6);
    expect(wrappedPd.prefill.semanticTimes.reduce((a, b) => a + b.us, 0) / 1000).toBeCloseTo(pdBasisTotal, 6);

    // (2) us getter deleting own operator / semanticOp to fall back to prototype must be rejected.
    expect(() =>
      simulatePull([{ ...job, output: 1 }], {
        ...initial,
        decode: {
          ...initial.decode,
          clock: () => {
            const mutatedCharge = Object.assign(Object.create({ operator: "proto_op" }), {
              stage: "head" as const,
              operator: "real_op",
              basis: "sample" as const,
            });
            Object.defineProperty(mutatedCharge, "us", {
              enumerable: true,
              get() {
                delete (mutatedCharge as { operator?: string }).operator;
                return 1000;
              },
            });
            return {
              ms: 1,
              basisUs: { sample: 1000, interpolation: 0, proxy: 0, estimate: 0 },
              charges: [
                mutatedCharge as unknown as NonNullable<
                  ReturnType<PullOptions["decode"]["clock"]>["charges"]
                >[number],
              ],
            };
          },
        },
      }),
    ).toThrow(/不守恒/);

    // (3) basisUs.sample getter deleting own estimate to fall back to prototype in P/D must be rejected.
    expect(() =>
      simulatePull([{ ...job, output: 1 }], {
        ...initial,
        decode: {
          ...initial.decode,
          clock: () => {
            const mutatedBasis = Object.assign(Object.create({ estimate: 500 }), {
              interpolation: 0,
              proxy: 0,
              estimate: 500,
            });
            Object.defineProperty(mutatedBasis, "sample", {
              enumerable: true,
              get() {
                delete (mutatedBasis as { estimate?: number }).estimate;
                return 500;
              },
            });
            return { ms: 1, basisUs: mutatedBasis };
          },
        },
      }),
    ).toThrow(/不守恒/);

    // Batch 2.1.5 P/D boundary checks:
    // (1) Getter .call property shadowing, pre-traversal charges truncation, and post-capture data mutation are rejected.
    expect(() =>
      simulatePull([{ ...job, output: 1 }], {
        ...initial,
        decode: {
          ...initial.decode,
          clock: () => {
            const c = {
              stage: "head" as const,
              operator: "lm_head",
              basis: "sample" as const,
              us: 1000,
            };
            const usGet = Object.assign(() => 9000, { call: () => 1000 });
            Object.defineProperty(c, "us", { enumerable: true, configurable: true, get: usGet });
            return {
              ms: 1,
              basisUs: { sample: 1000, interpolation: 0, proxy: 0, estimate: 0 },
              charges: [c],
            };
          },
        },
      }),
    ).toThrow(/不守恒/);

    expect(() =>
      simulatePull([{ ...job, output: 1 }], {
        ...initial,
        decode: {
          ...initial.decode,
          clock: () => {
            const charges = [
              { stage: "head" as const, operator: "lm_head", basis: "sample" as const, us: 1000 },
              { stage: "head" as const, operator: "lm_head2", basis: "sample" as const, us: 9000 },
            ];
            const basisUs = { sample: 1000, interpolation: 0, proxy: 0, estimate: 0 };
            Object.defineProperty(basisUs, "sample", {
              enumerable: true,
              configurable: true,
              get() {
                charges.length = 1;
                return 1000;
              },
            });
            return { ms: 1, basisUs, charges };
          },
        },
      }),
    ).toThrow(/不守恒/);

    expect(() =>
      simulatePull([{ ...job, output: 1 }], {
        ...initial,
        decode: {
          ...initial.decode,
          clock: () => {
            const c = {
              stage: "head" as const,
              operator: "lm_head",
              basis: "sample" as const,
              us: 1000,
              version: "v1",
            };
            Object.defineProperty(c, "version", {
              enumerable: true,
              configurable: true,
              get() {
                c.us = 9000;
                return "v1";
              },
            });
            return {
              ms: 1,
              basisUs: { sample: 1000, interpolation: 0, proxy: 0, estimate: 0 },
              charges: [c],
            };
          },
        },
      }),
    ).toThrow(/不守恒/);

    // (2) Pool spec.clock and options fields are read at most once per simulatePull invocation.
    let clockPropReads = 0;
    let overheadReads = 0;
    const singleReadPd = simulatePull([job, { ...job, arrivalMs: 1 }], {
      clientConcurrency: 2,
      payloadGiBps: 1000 / 1024,
      get overheadMs() {
        overheadReads++;
        return 0;
      },
      prefill: {
        instances: 1,
        limits,
        get clock() {
          clockPropReads++;
          return () => ({ ms: 2 });
        },
      },
      decode: initial.decode,
    });
    expect(singleReadPd.requests).toHaveLength(2);
    expect(clockPropReads).toBe(1);
    expect(overheadReads).toBe(1);

    // Batch 2.1.6 P/D boundary checks:
    // (1) P2-01: Accessor-returned charges array truncated by later basisUs getter is rejected.
    const makePoolAccessorChargesTruncated = () => {
      const backingCharges = [
        { stage: "head" as const, operator: "lm_head", basis: "sample" as const, us: 1000 },
        { stage: "head" as const, operator: "lm_head2", basis: "sample" as const, us: 9000 },
      ];
      const basisUs = { sample: 1000, interpolation: 0, proxy: 0, estimate: 0 };
      Object.defineProperty(basisUs, "sample", {
        enumerable: true,
        configurable: true,
        get() {
          backingCharges.length = 1;
          return 1000;
        },
      });
      const step: Record<string, unknown> = { ms: 1, basisUs };
      Object.defineProperty(step, "charges", {
        enumerable: true,
        configurable: true,
        get() {
          return backingCharges;
        },
      });
      return step as unknown as ReturnType<PullOptions["decode"]["clock"]>;
    };
    expect(() => snapshotPoolStep(makePoolAccessorChargesTruncated())).toThrow(/不守恒/);
    expect(() =>
      simulatePull([{ ...job, output: 1 }], {
        ...initial,
        decode: { ...initial.decode, clock: makePoolAccessorChargesTruncated },
      }),
    ).toThrow(/不守恒/);

    // (2) P3-01: overheadMs: null is rejected rather than coerced to 0.
    expect(() =>
      simulatePull([job], {
        ...initial,
        overheadMs: null as unknown as number,
      }),
    ).toThrow();
    expect(() =>
      comparePullPlan(pd, [{ input: 128, output: 3, arrivalMs: 0 }], {
        payloadGiBps: 1000 / 1024,
        overheadMs: null as unknown as number,
        clientConcurrency: 1,
        nodeBudget: 2,
      }),
    ).toThrow();
  });

  it("forwards exact activeLaneRows across multi-DP prefill and decode pool steps", () => {
    const seen: (readonly number[] | undefined)[] = [];
    const dp3Limits = { ...limits, dp: 3, cards: 3, budget: 16, blocks: 16, maxSeqs: 4 };
    const jobs: PullJob[] = [1, 8, 9].map((n) => ({
      arrivalMs: 0,
      input: n,
      output: 1,
      prefillTokens: n,
      payloadBytes: 2 ** 20,
    }));
    simulatePull(jobs, {
      ...initial,
      clientConcurrency: 3,
      prefill: {
        instances: 1,
        limits: dp3Limits,
        clock: (_b, _a, _g, _m, _u, _d, lanes) => {
          seen.push(lanes);
          return { ms: 2 };
        },
      },
    });
    expect(seen).toEqual([
      [1, 8, 9],
      [1, 8, 9],
      [1, 8, 9],
    ]);
  });

  it("preserves DeepSeek-V4.1 CED sliding-window block layout in simulatePull pool limits", () => {
    const plan = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "a3-die64g",
      version: "v0.34.0",
      tpSize: 8,
      dpSize: 2,
      ppSize: 1,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      maxModelLen: 8192,
      gpuMemoryUtilization: 0.9,
      engramCpuOffload: true,
    });
    const cedLimits = limitsFromPlan(plan);
    expect(cedLimits.cedSwa).toBeDefined();
    const res = simulatePull(
      [{ arrivalMs: 0, input: 128, output: 1, prefillTokens: 128, payloadBytes: 2 ** 20 }],
      {
        prefill: { instances: 1, limits: cedLimits, clock: () => ({ ms: 2 }) },
        decode: { instances: 1, limits: cedLimits, clock: () => ({ ms: 3 }) },
        clientConcurrency: 1,
        payloadGiBps: 1000 / 1024,
      },
    );
    // 128-in/1-out CED request requires 1 long-history + 1 compressor ring + 10 SWA groups * 2 blocks = 22 blocks
    expect(res.prefill.peakLaneBlocks).toBe(22);
    expect(res.decode.peakLaneBlocks).toBe(22);
  });
});
