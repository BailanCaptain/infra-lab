import { expect, it } from "vitest";
import { evaluateDeployPlan } from "../../modelspec/deployCalculator";
import { prepareClosedFleet } from "./closedFleet";
import { limitsFromPlan, withSamples } from "./events";
import { operatorClock } from "./operatorClock";
import { replayOperators, simulatePlan } from "./simulatePlan";

const config = {
  model: "Qwen3-8B",
  cardId: "a3-die64g",
  version: "v0.34.0",
  weightPrecision: "bf16",
  tpSize: 2,
  maxModelLen: 4096,
  maxNumBatchedTokens: 1024,
  maxNumSeqs: 16,
  cudagraphMode: "FULL_DECODE_ONLY",
  cudagraphCaptureSizes: [1, 2, 4, 8, 16, 32],
} as const;
const p = evaluateDeployPlan(config);
const decode = (n: number) => ({ chunks: [], contexts: Array(n).fill(1024), logits: n });
const prefill = (tokens: number, prefix = 0) => ({ chunks: [{ tokens, prefix }], contexts: [], logits: 1 });
const mode = { graphPadding: true };
it("prices the captured projection at the next covering bucket, with unpadded logits and KV lengths", () => {
  const clock = operatorClock(p, mode);
  const r = clock(decode(5), 1);
  expect(r.graph).toMatchObject({ kind: "decode", scheduled: 5, executed: 8 });
  expect(r.charges.find((c) => c.stage === "projection")?.rows).toBe(8);
  expect(r.charges.find((c) => c.stage === "head")?.rows).toBe(5);
  expect(r.charges.filter((c) => c.stage === "attention")).toEqual(
    operatorClock(p)(decode(5), 1).charges.filter((c) => c.stage === "attention"),
  );
  expect(clock(prefill(5), 1).graph?.kind).toBe("eager");
  expect(clock(prefill(1), 1).graph?.kind).toBe("eager");
  expect(clock(prefill(1, 31), 1).graph?.kind).toBe("decode");
  expect(clock(decode(8), 1).graph?.executed).toBe(8);
  expect(operatorClock(p)(decode(5), 1).graph).toBeUndefined();
});
it("uses all active lanes for uniformity and retains eager steps and idle DP as separate cases", () => {
  const plan = evaluateDeployPlan({ ...config, dpSize: 2 });
  const clock = operatorClock(plan, mode);
  const same = decode(3);
  expect(clock(same, 2, 8, 5, true).graph).toMatchObject({ kind: "decode", scheduled: 3, executed: 8 });
  expect(clock(same, 2, 8, 5, false).graph).toMatchObject({ kind: "eager", executed: 3 });
  expect(clock(same, 1).graph?.kind).toBe("unknown");
  expect(clock(same, 2, 8, 5).graph?.kind).toBe("unknown");
  expect(withSamples([], clock)(same, 2, 8, 5, true).ms).toBe(clock(same, 2, 8, 5, true).ms);
  const mixed = operatorClock(
    evaluateDeployPlan({ ...config, dpSize: 2, cudagraphMode: "FULL_AND_PIECEWISE" }),
    mode,
  );
  expect(mixed(same, 2, 8, 5, false).graph).toMatchObject({ kind: "mixed", executed: 8 });
  expect(mixed(prefill(33), 2, 38, 33, false).graph?.kind).toBe("eager");
});
it("keeps the original request, KV and generated-token counts in a burst", () => {
  const jobs = Array.from({ length: 5 }, () => ({ input: 128, output: 8, arrivalMs: 0 }));
  const raw = simulatePlan(p, jobs, 5);
  const padded = simulatePlan(p, jobs, 5, mode);
  expect(padded.graph).toMatchObject({
    eager: 1,
    decode: 7,
    mixed: 0,
    unknown: 0,
    paddedSteps: 7,
    extraRows: 21,
  });
  expect(padded.steps).toBe(raw.steps);
  expect(padded.requests).toHaveLength(5);
  expect(padded.peakLaneBlocks).toBe(raw.peakLaneBlocks);
  expect((padded.outputPerSecond * padded.elapsedMs) / 1000).toBeCloseTo(40);
  expect(padded.phases.decode.representative?.decodeTokens).toBe(5);
  expect(padded.phases.decode.representative?.cost.graph?.executed).toBe(8);
});
it("rejects unsupported dispatchers and never infers a bucket from a graph count", () => {
  for (const plan of [
    evaluateDeployPlan({ ...config, version: "v0.30.0" }),
    evaluateDeployPlan({ ...config, cudagraphMode: "NONE", cudagraphCaptureSizes: undefined }),
    evaluateDeployPlan({ ...config, cudagraphCaptureSizes: undefined, cudagraphCaptureCount: 4 }),
  ])
    expect(() => operatorClock(plan, mode)).toThrow(/录图/);
});

it("pads only dense/projection rows on non-EP multi-DP decode without inflating expert routing, collectives or aliasing caches", () => {
  const moe = evaluateDeployPlan({
    ...config,
    model: "Qwen3.6-35B-A3B",
    weightPrecision: "w8a8_dynamic",
    tpSize: 2,
    dpSize: 2,
    enableEp: false,
  });
  const padded = operatorClock(moe, mode);
  const unpadded = operatorClock(moe);
  // Lanes [3, 5] -> groupRows = 8, scheduledPeak = 5, executedRows = 8.
  const b3 = padded(decode(3), 2, 8, 5, true);
  const raw3 = unpadded(decode(3), 2, 8, 5, true);
  expect(b3.graph).toMatchObject({ kind: "decode", scheduled: 3, executed: 8 });
  expect(b3.charges.find((c) => c.semanticOp === "attention_linear")?.rows).toBe(8);
  expect(b3.charges.find((c) => c.semanticOp === "rms_norm" && c.stage === "norm")?.rows).toBe(8);
  expect(b3.charges.find((c) => c.semanticOp === "ffn_up")?.rows).toBe(8);

  // Local router uses scheduledRows = 3; expert rows = dp * scheduledPeak = 2 * 5 = 10, routed = 10 * 8 = 80.
  expect(b3.charges.find((c) => c.semanticOp === "router_linear")?.rows).toBe(3);
  expect(b3.charges.find((c) => c.semanticOp === "router_topk")?.rows).toBe(10);
  expect(b3.charges.find((c) => c.semanticOp === "route_init")?.rows).toBe(10);
  expect(b3.charges.find((c) => c.semanticOp === "expert_gate_up")?.rows).toBe(80);
  expect(b3.charges.find((c) => c.semanticOp === "expert_down")?.rows).toBe(80);
  expect(b3.charges.find((c) => c.semanticOp === "route_weighted_combine")?.rows).toBe(10);
  expect(b3.charges.find((c) => c.semanticOp === "lm_head")?.rows).toBe(3);
  expect(b3.charges.filter((c) => c.semanticOp === "collective_all_gather")).toEqual(
    raw3.charges.filter((c) => c.semanticOp === "collective_all_gather"),
  );
  expect(b3.charges.filter((c) => c.semanticOp === "collective_reduce_scatter")).toEqual(
    raw3.charges.filter((c) => c.semanticOp === "collective_reduce_scatter"),
  );

  // Lanes [6, 6] also execute at bucket 8, but have scheduledRows = 6, scheduledPeak = 6 -> topRows = 12, routed = 96.
  const b6 = padded(decode(6), 2, 12, 6, true);
  expect(b6.graph).toMatchObject({ kind: "decode", scheduled: 6, executed: 8 });
  expect(b6.charges.find((c) => c.semanticOp === "attention_linear")?.rows).toBe(8);
  expect(b6.charges.find((c) => c.semanticOp === "router_linear")?.rows).toBe(6);
  expect(b6.charges.find((c) => c.semanticOp === "expert_gate_up")?.rows).toBe(96);
  expect(b6.charges.find((c) => c.semanticOp === "lm_head")?.rows).toBe(6);
  expect(b6.stageUs.state).toBeGreaterThan(b3.stageUs.state);
  expect(b6.stageUs.experts).not.toBe(b3.stageUs.experts);

  // P3-02: DP4 A = [3, 5, 2, 2] vs B = [3, 6, 2, 1] share scheduledRows=3, groupRows=12, executedRows=8, logits=3,
  // differing ONLY in scheduledPeak (5 vs 6). Alternating A -> B -> A must never alias in fixed() or shapes caches.
  const moeDp4 = evaluateDeployPlan({
    ...config,
    model: "Qwen3.6-35B-A3B",
    weightPrecision: "w8a8_dynamic",
    tpSize: 2,
    dpSize: 4,
    enableEp: false,
  });
  const dp4Clock = operatorClock(moeDp4, mode);
  const a1 = dp4Clock(decode(3), 4, 12, 5, true);
  const b1 = dp4Clock(decode(3), 4, 12, 6, true);
  const a2 = dp4Clock(decode(3), 4, 12, 5, true);
  expect(a1.graph).toMatchObject({ kind: "decode", scheduled: 3, executed: 8 });
  expect(b1.graph).toMatchObject({ kind: "decode", scheduled: 3, executed: 8 });
  // A: expertRows = 4 * 5 = 20 -> routed = 160; non-EP DP AllGather bytes = 2 * 5 * 2048 = 20480.
  // B: expertRows = 4 * 6 = 24 -> routed = 192; non-EP DP AllGather bytes = 2 * 6 * 2048 = 24576.
  expect(a1.charges.find((c) => c.semanticOp === "router_topk")?.rows).toBe(20);
  expect(b1.charges.find((c) => c.semanticOp === "router_topk")?.rows).toBe(24);
  expect(a1.charges.find((c) => c.semanticOp === "expert_gate_up")?.rows).toBe(160);
  expect(b1.charges.find((c) => c.semanticOp === "expert_gate_up")?.rows).toBe(192);
  expect(a1.charges.find((c) => c.semanticOp === "collective_all_gather")?.rows).toBe(20480);
  expect(b1.charges.find((c) => c.semanticOp === "collective_all_gather")?.rows).toBe(24576);
  expect(a1.charges.find((c) => c.semanticOp === "collective_reduce_scatter")?.rows).toBe(20480);
  expect(b1.charges.find((c) => c.semanticOp === "collective_reduce_scatter")?.rows).toBe(24576);
  expect(a2).toEqual(a1);

  // P2-01: Contradictory Prefill + uniformDecode: true must be rejected in operatorClock and withSamples.
  expect(() => dp4Clock(prefill(3), 4, 12, 3, true)).toThrow();
  expect(() => withSamples([], dp4Clock)(prefill(3), 4, 12, 3, true)).toThrow();
});

it("validates execution support and injected operatorClock execution parity before replay", () => {
  const legacy = evaluateDeployPlan({ ...config, version: "v0.30.0" });
  const jobs = [{ arrivalMs: 0, input: 128, output: 4 }];
  const burst = {
    input: 128,
    output: 4,
    concurrency: 1,
    isolated: false,
    waves: 1,
    percentile: "P95" as const,
    first: 6000,
    next: 60,
    qps: 1,
    budget: 1,
    reserve: 0,
  };
  const legacyClock = operatorClock(legacy);
  expect(() => replayOperators(legacy, limitsFromPlan(legacy), jobs, 1, mode, legacyClock)).toThrow(/录图/);
  expect(() => prepareClosedFleet(legacy, burst, mode, legacyClock)).toThrow(/录图/);

  const unpaddedV34 = operatorClock(p, {});
  expect(() => replayOperators(p, limitsFromPlan(p), jobs, 1, mode, unpaddedV34)).toThrow(/执行配置/);
  expect(() => prepareClosedFleet(p, burst, mode, unpaddedV34)).toThrow(/执行配置/);

  // Matching explicit execution remains accepted.
  const paddedV34 = operatorClock(p, { graphPadding: true, useProxies: true });
  const matched = replayOperators(p, limitsFromPlan(p), jobs, 1, mode, paddedV34);
  expect(matched.execution.graphPadding).toBe(true);
  expect(matched.graph?.unknown).toBe(0);
});
