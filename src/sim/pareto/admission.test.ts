import { describe, expect, it } from "vitest";
import { evaluateDeployPlan } from "../modelspec/deployCalculator";
import { evaluateColocatedPhysics } from "./latencyPhysics";
import type { ParetoSolverInput } from "./types";

const seed: ParetoSolverInput = {
  modelId: "qwen3-8b",
  hardwareId: "a3-die64g",
  nodeCount: 1,
  cardsPerNode: 16,
  version: "v0.34.0",
  targetTtftMs: 3000,
  targetTpotMs: 100,
  concurrency: 8,
  inputLen: 256,
  outputLen: 32,
};
const common = {
  model: "Qwen3-8B",
  cardId: "a3-die64g",
  version: "v0.34.0",
  tpSize: 2,
  maxModelLen: 32768,
  maxNumBatchedTokens: 2048,
  maxNumSeqs: 128,
} as const;
describe("plan to service accounting", () => {
  it("matches physical device placement including non-adjacent ranks across replicas", () => {
    for (const [devices, cards] of [
      [[0, 1], 1],
      [[0, 2], 2],
    ] as const) {
      const plan = evaluateDeployPlan({ ...common, visibleDevices: devices });
      const r = evaluateColocatedPhysics({ ...seed, replicaCount: 3, plan });
      expect(r.throughputPerCardTokPerSec).toBeCloseTo(r.estimatedThroughputTokPerSec / (cards * 3), 2);
    }
  });
  it("charges the first output token once, including one-token responses", () => {
    const plan = evaluateDeployPlan(common);
    for (const outputLen of [1, 2, 64]) {
      const r = evaluateColocatedPhysics({ ...seed, replicaCount: 1, concurrency: 1, outputLen, plan });
      expect(r.estimatedThroughputTokPerSec).toBeCloseTo(
        (1000 * outputLen) / (r.estimatedTtftMs + (outputLen - 1) * r.estimatedTpotMs),
        2,
      );
    }
  });
  it("limits residency using the workload instead of charging every request the launch limit", () => {
    const plan = evaluateDeployPlan(common);
    const short = evaluateColocatedPhysics({ ...seed, replicaCount: 1, plan });
    const full = evaluateColocatedPhysics({ ...seed, inputLen: 32736, replicaCount: 1, plan });
    expect(short.maxSupportedConcurrency).toBeGreaterThan(full.maxSupportedConcurrency);
    expect(full.maxSupportedConcurrency).toBe(Math.floor(plan.fourQuestions.q2Capacity.maxConcurrencyPoint));
    const long = evaluateColocatedPhysics({ ...seed, inputLen: 32737, replicaCount: 1, plan });
    expect(long.maxSupportedConcurrency).toBe(0);
    expect(long.estimatedThroughputTokPerSec).toBe(0);
  });
});
