import { describe, expect, it } from "vitest";
import { getCatalogModel } from "./catalog";
import { resolveModelFromPreset } from "./modelResolution";
import { evaluatePdDeployPlan, type PoolDeployInput } from "./pdDeployCalculator";
import { handoffPayload, heldPrefill } from "./pdPayload";

const pool = (p: Partial<PoolDeployInput> = {}): PoolDeployInput => ({
  cardId: "a2-64g",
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
  cudagraphMode: "PIECEWISE",
  ...p,
});
function setup(id: string, opts: Partial<PoolDeployInput> = {}, inflight = 262) {
  const m = getCatalogModel(id);
  return evaluatePdDeployPlan({
    model: m?.source ?? resolveModelFromPreset(id),
    version: "v0.34.0",
    connector: "MooncakeConnectorV1",
    prefill: pool(opts),
    decode: pool(opts),
    prefillInflightTokensPerInstance: inflight,
  });
}
describe("P/D handoff and source-block residency", () => {
  it("reproduces 910B3 TP2 262-token Mooncake pull from three complete pages per rank", () => {
    const p = setup("qwen3-8b");
    const payload = handoffPayload(p, 262);
    expect(payload).toMatchObject({
      basis: "cold-pages",
      blocks: 3,
      aggregateBytes: 54 * 2 ** 20,
      perRankBytes: 27 * 2 ** 20,
      uniqueBytes: 262 * 36 * 2 * 8 * 128 * 2,
    });
    expect(handoffPayload(p, 256).perRankBytes).toBe(18 * 2 ** 20);
    expect(handoffPayload({ ...p, connector: "MooncakeLayerwiseConnector" }, 262).perRankBytes).toBeNull();
    expect(() => handoffPayload(p, 0)).toThrow();
  });
  it("preserves per-request page rounding and limits each PP stage independently", () => {
    const p = setup("qwen3-8b", { ppSize: 2 });
    const plan = p.prefillPlan;
    const stage = plan.fourQuestions.q2Capacity.ppStageSlices!.find(
      (s) => s.stageIndex === p.kvHandoffAccounting.prefillLimitingStage,
    )!;
    expect(heldPrefill(plan, [130, 132]).held).toBe(4 * stage.kvBytesPerBlock);
    expect(heldPrefill(plan, 262).held).toBe(3 * stage.kvBytesPerBlock);
    expect(heldPrefill(plan, 0).margin).toBe(
      heldPrefill(plan, [130, 132]).margin + 4 * stage.kvBytesPerBlock,
    );
    expect(() => heldPrefill(plan, [8193])).toThrow();
    expect(() => heldPrefill(plan, -1)).toThrow();
  });
  it("accounts for the extra index on MiniMax M3.1 sparse layers", () => {
    const p = setup("minimax-m3.1-flash", { cardId: "a3-die64g", tpSize: 8, enableEp: true });
    const expected = p.prefillPlan.spec.layers.reduce(
      (sum, { attention: a }) => sum + 2 * (2 * a.numKvHeads * a.headDim + (a.msa?.dim ?? 0)),
      0,
    );
    expect(p.kvHandoffAccounting.kvBytesPerTokenGlobal).toBe(expected);
  });
  it("uses actual grouped admission for a held Qwen3.5 request", () => {
    const p = setup("qwen3.5-397b-a17b", { cardId: "a3-die64g", tpSize: 8, enableEp: true }, 8192);
    const q = p.prefillPlan.fourQuestions.q2Capacity;
    expect(p.kvHandoffAccounting.prefillHeldWindowGiB * 2 ** 30).toBe(q.kvBytesPerBlock * q.blocksPerMaxSeq);
  });
});
