import { expect, it } from "vitest";
import { getCatalogModel } from "../../modelspec/catalog";
import { evaluateDeployPlan } from "../../modelspec/deployCalculator";
import { bindCheckpoint, checkpoints } from "../../modelspec/modelslim";
import { CALIBRATION_CONFIGS, getHistoricalModelslimFixture } from "./calibrationFixtures";
import {
  priceLayers,
  pricingAssumptions,
  resolveExpertRuntimeTimingEvidence,
  UNBOUND_STATIC_W8A8_MOE_ASSUMPTION,
} from "./layerPricing";
import { operatorClock, unsupportedClock } from "./operatorClock";
import { simulatePlan } from "./simulatePlan";
import { smallInt8Proxy } from "./smallMatmul";

const batch = { contexts: [8192, 8192], chunks: [], logits: 2 };
function plan(id: string, index: number) {
  const model = getCatalogModel(id)!;
  const entry = checkpoints(model)[index]!;
  const q = bindCheckpoint(model, entry.revision);
  const glm = id === "glm-5-3-flash";
  return evaluateDeployPlan({
    model: id,
    version: "v0.34.0",
    cardId: "a3-die64g",
    weightPrecision: entry.hint.suggestedPrecision!,
    tpSize: glm ? 16 : 4,
    dpSize: glm ? 1 : 2,
    enableEp: true,
    quantPrecisionMap: q.source.quantPrecisionMap,
  });
}
const q = plan("qwen3.5-397b-a17b", 0);
it("groups QKVZ and BA separately, honors the verified precision of every projection and adds gated normalization", () => {
  expect(unsupportedClock(q)).toBeUndefined();
  const charges = operatorClock(q, { flashComm1: true, fusedMc2: "serial" })(batch, 2, 4).charges;
  const n = (op: string, k: number, out: number) =>
    charges
      .filter((x) => x.operator === op && x.dims[0] === k && x.dims[1] === out)
      .reduce((v, x) => v + x.count, 0);
  expect(n("BF16 Linear", 4096, 5120)).toBe(45);
  expect(n("BF16 Linear", 4096, 32)).toBe(45);
  expect(n("W8A8 Linear", 4096, 4608)).toBe(15);
  expect(n("MatMulV2", 2048, 4096)).toBe(60);
  expect(
    charges.filter((x) => x.stage === "projection" && x.dims[0] === 2048).every((x) => x.weightBytes === 2),
  ).toBe(true);
  expect(charges.filter((x) => x.operator === "Gated RMSNorm").reduce((a, x) => a + x.count, 0)).toBe(45);
  expect(charges.some((x) => x.operator === "W4A8 Linear")).toBe(false);
  expect(charges.some((x) => x.operator === "DynamicQuant" && x.stage === "ffn")).toBe(false);
  expect(charges.some((x) => x.operator === "QK RMSNorm + RoPE")).toBe(true);
});
it("tracks GLM W8A8 version changes but never packs BF16 KV expansion as INT8", () => {
  const runs = [0, 1].map((i) => operatorClock(plan("glm-5-3-flash", i))(batch, 1).charges);
  for (const charges of runs) {
    expect(
      charges.some(
        (x) =>
          x.stage === "projection" &&
          x.dims[0] === 512 &&
          x.dims[1] === 2048 &&
          x.operator === "MatMulV2" &&
          x.weightBytes === 2,
      ),
    ).toBe(true);
    expect(charges.filter((x) => x.operator === "Gated RMSNorm").reduce((a, x) => a + x.count, 0)).toBe(34);
    expect(charges.some((x) => x.operator === "MLA Q/KV RMSNorm")).toBe(true);
  }
  const int8 = (i: number) => runs[i]!.filter((x) => x.stage === "projection" && x.weightBytes === 1);
  expect(int8(0).map((x) => x.dims)).toEqual([
    [4096, 2048],
    [1536, 1024],
    [1024, 4096],
  ]);
  expect(int8(1)).toHaveLength(0);
});
it("rejects partial maps or heterogeneous experts rather than substituting the top-level precision", () => {
  const map = q.quantPrecisionMap!;
  expect(unsupportedClock({ ...q, quantPrecisionMap: { ...map, layers: {} } })).toMatch(/缺少/);
  const mixed = { ...map.layers[0]!, expertPrecisionCounts: { W4A8_DYNAMIC: 1533, FLOAT: 3 } };
  expect(
    unsupportedClock({ ...q, quantPrecisionMap: { ...map, layers: { ...map.layers, 0: mixed } } }),
  ).toMatch(/同层专家/);
  expect(() => operatorClock(plan("qwen3.5-397b-a17b", 1), { fusedMc2: "serial" })).toThrow("W4A8");
});

it("rejects a single complete expert description used as if it covered all 512 experts", () => {
  const map = q.quantPrecisionMap!;
  const entry = {
    ...map.layers[0]!,
    expertPrecisionCounts: { W4A8_DYNAMIC: 3 },
    expertTotalCount: 3,
    expertLayout: { span: 1, complete: true },
  };
  expect(
    unsupportedClock({ ...q, quantPrecisionMap: { ...map, layers: { ...map.layers, 0: entry } } }),
  ).toMatch(/专家投影/);
});

it("aggregates identical consumers of different DSA owners without charging them index work", () => {
  const g = evaluateDeployPlan({
    model: CALIBRATION_CONFIGS["GLM-5.2"],
    version: "v0.34.0",
    cardId: "a3-die64g",
    weightPrecision: "w8a8_dynamic",
    tpSize: 8,
    dpSize: 2,
    enableEp: true,
  });
  const groups = priceLayers(g);
  expect(groups.map(({ count }) => count)).toEqual([3, 57, 18]);
  const costs = operatorClock(g)(batch, 2);
  const sum = (stage: string) =>
    costs.charges.filter((c) => c.stage === stage).reduce((n, c) => n + c.count, 0);
  expect(sum("attention")).toBe(78);
  expect(
    costs.charges.filter((c) => c.stage === "index" && c.basis === "proxy").reduce((n, c) => n + c.count, 0),
  ).toBe(21);
  expect(g.spec.layers[7]!.attention.reusedIndexFrom).toBe(6);
});

it("keeps static attention, floating KV expansion and dynamic FFN distinct on GLM-5.2", () => {
  const fixture = getHistoricalModelslimFixture("glm-5.2", { label: "W8A8" });
  const g = evaluateDeployPlan({
    model: fixture.spec,
    version: "v0.34.0",
    cardId: "a3-die64g",
    weightPrecision: "w8a8_dynamic",
    tpSize: 4,
    dpSize: 2,
    enableEp: true,
    quantPrecisionMap: fixture.quantPrecisionMap,
  });
  const map = g.quantPrecisionMap!;
  expect(map.layers[0]!.modules.q_a_proj).toBe("W8A8");
  expect(unsupportedClock(g)).toBeUndefined();
  const groups = priceLayers(g);
  for (const layer of groups) {
    expect(layer.projections.find((x) => x.roles.includes("q_a_proj"))).toMatchObject({
      bytes: 1,
      staticQuant: true,
    });
    expect(layer.projections.find((x) => x.roles.includes("kv_b_proj"))).toMatchObject({
      bytes: 2,
      staticQuant: false,
    });
  }
  const { charges } = operatorClock(g)(batch, 1);
  expect(
    charges
      .filter((x) => x.operator === "AscendQuant" && x.stage === "norm")
      .reduce((s, x) => s + x.count, 0),
  ).toBe(3 * 78);
  expect(charges.some((x) => x.operator === "DynamicQuant" && x.stage === "ffn")).toBe(true);
  expect(charges.some((x) => x.stage === "projection" && x.weightBytes === 1 && x.basis === "sample")).toBe(
    false,
  );
  const first = map.layers[0]!;
  const bad = { ...first, modules: { ...first.modules, q_a_proj: "W8A8_DYNAMIC" as const } };
  expect(
    unsupportedClock({ ...g, quantPrecisionMap: { ...map, layers: { ...map.layers, 0: bad } } }),
  ).toMatch(/合并/);
});

it("keeps the 15 W8A8 attention projections visible when estimating a missing small-batch kernel", () => {
  const ctrl = { flashComm1: true, fusedMc2: "serial" } as const;
  const baseline = operatorClock(q, ctrl)(batch, 2, 4);
  const priced = operatorClock(q, ctrl, undefined, smallInt8Proxy)(batch, 2, 4);
  const check = (bill: typeof priced) =>
    bill.charges.filter((x) => x.dims[0] === 4096 && x.dims[1] === 4608 && x.operator === "W8A8 Linear");
  for (const bill of [baseline, priced]) expect(check(bill).reduce((sum, c) => sum + c.count, 0)).toBe(15);
  expect(check(baseline).every((x) => x.basis === "estimate")).toBe(true);
  expect(
    check(priced).every((x) => x.basis === "proxy" && x.proxyReason?.includes("QuantBatchMatmulV3")),
  ).toBe(true);
  expect(priced.ms).not.toBe(baseline.ms);
  const off = { ...ctrl, useProxies: false };
  expect(operatorClock(q, off, undefined, smallInt8Proxy)(batch, 2, 4)).toEqual(
    operatorClock(q, off)(batch, 2, 4),
  );
});

it("discloses the unbound static w8a8 BF16 MoE/shared-expert assumption without polluting basis or permitting bound static experts", () => {
  const unboundMoe = evaluateDeployPlan({
    model: CALIBRATION_CONFIGS["Qwen3.6-35B-A3B"],
    version: "v0.34.0",
    cardId: "a3-die64g",
    weightPrecision: "w8a8",
    tpSize: 2,
    dpSize: 1,
    enableEp: false,
  });
  expect(pricingAssumptions(unboundMoe)).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  for (const group of priceLayers(unboundMoe).filter((x) => x.layer.mlp.kind === "moe")) {
    expect(group.expertBytes).toBe(2);
    expect(group.up.bytes).toBe(2);
    expect(group.down.bytes).toBe(2);
  }
  const bill = operatorClock(unboundMoe)(batch, 1);
  expect(bill.assumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  expect(Object.keys(bill.basisUs).sort()).toEqual(["estimate", "interpolation", "proxy", "sample"]);
  const sim = simulatePlan(unboundMoe, [{ input: 64, output: 2, arrivalMs: 0 }], 1);
  expect(sim.assumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);

  for (const clean of [
    evaluateDeployPlan({
      model: CALIBRATION_CONFIGS["Qwen3.6-35B-A3B"],
      version: "v0.34.0",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 2,
      dpSize: 1,
      enableEp: false,
    }),
    evaluateDeployPlan({
      model: "Qwen3-8B",
      version: "v0.34.0",
      cardId: "a3-die64g",
      weightPrecision: "w8a8",
      tpSize: 2,
      dpSize: 1,
      enableEp: false,
    }),
    q,
  ]) {
    expect(pricingAssumptions(clean)).toEqual([]);
    expect(
      operatorClock(clean, clean === q ? { flashComm1: true, fusedMc2: "serial" } : {})(
        batch,
        clean.inputSummary.dpSize,
      ).assumptions,
    ).toEqual([]);
  }

  const map = q.quantPrecisionMap!;
  const staticExperts = {
    ...map.layers[0]!,
    modules: { ...map.layers[0]!.modules, experts: "W8A8" as const },
    expertPrecisionCounts: { W8A8: 1536 },
  };
  expect(
    unsupportedClock({ ...q, quantPrecisionMap: { ...map, layers: { ...map.layers, 0: staticExperts } } }),
  ).toMatch(/静态 W8A8/);
});

it("separates weight, input/intermediate activation precision, activation, fusion path, and timing evidence across W4A8, W8A8, and BF16 MoE", () => {
  const build = (model: string, weightPrecision: "w4a8" | "w8a8_dynamic" | "bf16", weightNzMode?: 0 | 1) =>
    evaluateDeployPlan({
      model,
      version: "v0.34.0",
      cardId: "a3-die64g",
      weightPrecision,
      tpSize: 16,
      dpSize: 1,
      enableEp: true,
      ...(weightNzMode !== undefined ? { weightNzMode } : {}),
    });

  const qwenW4 = priceLayers(build("Qwen3.5-397B-A17B", "w4a8"));
  expect(qwenW4.every((g) => g.layer.mlp.kind === "moe")).toBe(true);
  expect(qwenW4[0]?.expert).toEqual({
    weightPrecision: "int4",
    inputActivationPrecision: "int8",
    intermediateActivationPrecision: "int8",
    activation: "silu",
    fusionPath: "grouped_matmul_swiglu_quant_v2",
    hasFusedKernelFamilyTable: false,
    hasGmmKernelFamilyTable: true,
  });
  expect(resolveExpertRuntimeTimingEvidence(qwenW4[0]!.expert!, 4096, 1024, 32, 8192)).toEqual({
    gateUp: "estimate",
    down: "estimate",
    allKernelsHit: false,
  });

  const kimiW4 = priceLayers(build("Kimi-K3.1-Pro", "w4a8"));
  expect(kimiW4.find((g) => g.layer.mlp.kind === "dense")?.expert).toBeUndefined();
  const kimiExpert = kimiW4.find((g) => g.layer.mlp.kind === "moe")!.expert!;
  expect(kimiExpert).toEqual({
    weightPrecision: "int4",
    inputActivationPrecision: "int8",
    intermediateActivationPrecision: "int8",
    activation: "situ",
    fusionPath: "dequant_situ_quant",
    hasFusedKernelFamilyTable: false,
    hasGmmKernelFamilyTable: true,
  });
  // High-load Kimi-K3 GMM1 [3584, 6144, 14] and GMM2 [3072, 3584, 14] distinguish exact sample points (2000) from narrow interpolation (2010), while fused dequant_situ_quant stays estimate.
  expect(resolveExpertRuntimeTimingEvidence(kimiExpert, 3584, 3072, 14, 2000)).toEqual({
    gateUp: "sample",
    activation: "estimate",
    down: "sample",
    allKernelsHit: false,
  });
  expect(resolveExpertRuntimeTimingEvidence(kimiExpert, 3584, 3072, 14, 2010)).toEqual({
    gateUp: "interpolation",
    activation: "estimate",
    down: "interpolation",
    allKernelsHit: false,
  });

  const minimaxW4 = priceLayers(build("MiniMax-M3.1-Flash", "w4a8"));
  expect(minimaxW4.find((g) => g.layer.mlp.kind === "moe")?.expert).toEqual({
    weightPrecision: "int4",
    inputActivationPrecision: "int8",
    intermediateActivationPrecision: "int8",
    activation: "swigluoai",
    fusionPath: "unfused",
    hasFusedKernelFamilyTable: false,
    hasGmmKernelFamilyTable: true,
  });

  const glmW8Nz = priceLayers(build("GLM-5.3-Flash", "w8a8_dynamic"));
  const glmExpert = glmW8Nz.find((g) => g.layer.mlp.kind === "moe")!.expert!;
  expect(glmExpert).toEqual({
    weightPrecision: "int8",
    inputActivationPrecision: "int8",
    intermediateActivationPrecision: "int8",
    activation: "silu",
    fusionPath: "grouped_matmul_swiglu_quant",
    hasFusedKernelFamilyTable: true,
    hasGmmKernelFamilyTable: true,
  });
  // Static family table exists, but tiny 1-token batch misses runtime shape/load threshold while high-load [6144, 2048, 16] separates exact sample (2048) from 2049..3073 interpolation (2500).
  expect(resolveExpertRuntimeTimingEvidence(glmExpert, 6144, 2048, 16, 1)).toEqual({
    gateUp: "estimate",
    down: "estimate",
    allKernelsHit: false,
  });
  expect(resolveExpertRuntimeTimingEvidence(glmExpert, 6144, 2048, 16, 2048)).toEqual({
    gateUp: "sample",
    down: "sample",
    allKernelsHit: true,
  });
  expect(resolveExpertRuntimeTimingEvidence(glmExpert, 6144, 2048, 16, 2500)).toEqual({
    gateUp: "interpolation",
    down: "interpolation",
    allKernelsHit: true,
  });

  const glmW8Nd = priceLayers(build("GLM-5.3-Flash", "w8a8_dynamic", 0));
  expect(glmW8Nd.find((g) => g.layer.mlp.kind === "moe")?.expert).toEqual({
    weightPrecision: "int8",
    inputActivationPrecision: "int8",
    intermediateActivationPrecision: "int8",
    activation: "silu",
    fusionPath: "unfused",
    hasFusedKernelFamilyTable: false,
    hasGmmKernelFamilyTable: false,
  });

  const qwenBf16 = priceLayers(
    evaluateDeployPlan({
      model: CALIBRATION_CONFIGS["Qwen3.6-35B-A3B"],
      version: "v0.34.0",
      cardId: "a3-die64g",
      weightPrecision: "bf16",
      tpSize: 16,
      dpSize: 1,
      enableEp: true,
    }),
  );
  expect(qwenBf16[0]?.expert).toEqual({
    weightPrecision: "bf16",
    inputActivationPrecision: "bf16",
    intermediateActivationPrecision: "bf16",
    activation: "silu",
    fusionPath: "unfused",
    hasFusedKernelFamilyTable: false,
    hasGmmKernelFamilyTable: false,
  });
});
