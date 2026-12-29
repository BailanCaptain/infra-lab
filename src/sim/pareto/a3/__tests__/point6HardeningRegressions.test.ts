import { describe, expect, it } from "vitest";
import { evaluateDeployPlan } from "../../../modelspec/deployCalculator";
import { resolveLayerOpWeightBytes } from "../../../modelspec/layerExecution";
import { parseHfConfig } from "../../../modelspec/parseHfConfig";
import type { QuantPrecisionMap } from "../../../modelspec/types";
import { buildMeasurementContext, readMeasurement, reconcile } from "../aisBenchReconcile";
import { computePlanClockScopeKey, createStepTimeCache } from "../stepTimeCache";
import { operatorFacts } from "../workbenchOperatorFacts";
import { representativeClock, runtimeAxis, runtimeFacts, runtimeJobs } from "../workbenchRuntime";
import { defaultRuntimeLoad } from "../workbenchSnapshots";
import { evaluateWorkbenchDeployment } from "../workbenchTrace";
import {
  computeCanonicalQuantMapHash,
  computeCanonicalSpecHash,
  computeModelIdentityKey,
} from "../workbenchV2Deployment";
import { createPlayableSourceFromLedger } from "../workbenchV2Query";
import { hydratePoint, runPoint } from "../workloadSweepEngine";

function makeCustomConfig(kvHeads: number): Record<string, unknown> {
  return {
    model_type: "qwen3",
    architectures: ["Qwen3ForCausalLM"],
    hidden_size: 4096,
    intermediate_size: 12288,
    num_hidden_layers: 36,
    num_attention_heads: 32,
    num_key_value_heads: kvHeads,
    head_dim: 128,
    vocab_size: 151936,
    max_position_embeddings: 32768,
    torch_dtype: "bfloat16",
  };
}

function makeQuantMap(layer0Float: boolean, reverseKeyOrder = false): QuantPrecisionMap {
  const mods0 = reverseKeyOrder
    ? { o_proj: layer0Float ? "FLOAT" : "W8A8", q_proj: "W8A8" }
    : { q_proj: "W8A8", o_proj: layer0Float ? "FLOAT" : "W8A8" };
  const mods1 = reverseKeyOrder
    ? { o_proj: layer0Float ? "W8A8" : "FLOAT", q_proj: "W8A8" }
    : { q_proj: "W8A8", o_proj: layer0Float ? "W8A8" : "FLOAT" };
  const layers = reverseKeyOrder
    ? {
        1: {
          layerIndex: 1,
          modules: mods1,
          quantizedCount: layer0Float ? 2 : 1,
          floatCount: layer0Float ? 0 : 1,
          floatFraction: layer0Float ? 0 : 0.5,
        },
        0: {
          layerIndex: 0,
          modules: mods0,
          quantizedCount: layer0Float ? 1 : 2,
          floatCount: layer0Float ? 1 : 0,
          floatFraction: layer0Float ? 0.5 : 0,
        },
      }
    : {
        0: {
          layerIndex: 0,
          modules: mods0,
          quantizedCount: layer0Float ? 1 : 2,
          floatCount: layer0Float ? 1 : 0,
          floatFraction: layer0Float ? 0.5 : 0,
        },
        1: {
          layerIndex: 1,
          modules: mods1,
          quantizedCount: layer0Float ? 2 : 1,
          floatCount: layer0Float ? 0 : 1,
          floatFraction: layer0Float ? 0 : 0.5,
        },
      };
  return {
    modelQuantType: "W8A8",
    topLevel: reverseKeyOrder
      ? { lm_head: "FLOAT", embed_tokens: "FLOAT" }
      : { embed_tokens: "FLOAT", lm_head: "FLOAT" },
    layers,
    mappedLayerCount: 2,
    mappedModuleCount: 6,
    floatModuleCount: 3,
    quantizedModuleCount: 3,
    floatFallbackLayers: [layer0Float ? 0 : 1],
    fullyFloatLayers: [],
    quantTokens: ["W8A8"],
    summary: "W8A8 · 2 layers",
  };
}

describe("Point 6 hardening regressions (P1-01, P1-02, P2-04)", () => {
  it("P1-01: custom config KV-head changes and per-module QuantPrecisionMap positions never collide in StepTimeCache", () => {
    const specKv8 = parseHfConfig(makeCustomConfig(8), { id: "custom-kv", name: "Custom" });
    const specKv4 = parseHfConfig(makeCustomConfig(4), { id: "custom-kv", name: "Custom" });
    expect(computeCanonicalSpecHash(specKv8)).not.toBe(computeCanonicalSpecHash(specKv4));

    const planKv8 = evaluateDeployPlan({
      model: specKv8,
      cardId: "a3-die64g",
      tpSize: 1,
      weightPrecision: "bf16",
      maxModelLen: 8192,
    });
    const planKv4 = evaluateDeployPlan({
      model: specKv4,
      cardId: "a3-die64g",
      tpSize: 1,
      weightPrecision: "bf16",
      maxModelLen: 8192,
    });

    const key8 = computePlanClockScopeKey(planKv8);
    const key4 = computePlanClockScopeKey(planKv4);
    expect(key8).not.toBe(key4);

    // Warm shared cache MUST NOT return KV8 step time when evaluating KV4
    const sharedCache = createStepTimeCache();
    const coldCache4 = createStepTimeCache();
    const batch = { chunks: [], contexts: [2048, 2048, 2048, 2048], logits: 4 };
    const t8 = sharedCache.wrapClock(planKv8)(batch, 1);
    const t4Warm = sharedCache.wrapClock(planKv4)(batch, 1);
    const t4Cold = coldCache4.wrapClock(planKv4)(batch, 1);
    expect(t4Warm.ms).toBeCloseTo(t4Cold.ms, 12);
    expect(t8.ms).not.toBeCloseTo(t4Warm.ms, 6);

    // Per-module QuantPrecisionMap hash is key-order independent (including multi-token quantTokens)
    const qmA = makeQuantMap(true, false);
    const qmAReordered = makeQuantMap(true, true);
    const qmB = makeQuantMap(false, false);
    expect(computeCanonicalQuantMapHash(qmA)).toBe(computeCanonicalQuantMapHash(qmAReordered));
    expect(computeCanonicalQuantMapHash(qmA)).not.toBe(computeCanonicalQuantMapHash(qmB));
    expect(computeCanonicalQuantMapHash({ ...qmA, quantTokens: ["W8A8", "W8A8_DYNAMIC"] })).toBe(
      computeCanonicalQuantMapHash({ ...qmA, quantTokens: ["W8A8_DYNAMIC", "W8A8"] }),
    );

    const depA = evaluateWorkbenchDeployment({ model: { configJson: makeCustomConfig(8) } });
    const depB = evaluateWorkbenchDeployment({ model: { configJson: makeCustomConfig(4) } });
    expect(computeModelIdentityKey(depA.model)).not.toBe(computeModelIdentityKey(depB.model));
    expect(computeModelIdentityKey({ ...depA.model, quantPrecisionMap: qmA })).not.toBe(
      computeModelIdentityKey({ ...depA.model, quantPrecisionMap: qmB }),
    );
  });

  it("P1-02: asymmetric Decode role settings and exact workload sequence alter measurement fingerprint and trigger reconcile mismatch", () => {
    const load = defaultRuntimeLoad("pd");
    const jobsA = [
      { id: "r1", arrivalMs: 0, input: 256, output: 128 },
      { id: "r2", arrivalMs: 10, input: 384, output: 128 },
      { id: "r3", arrivalMs: 20, input: 512, output: 128 },
    ];
    const jobsMidChanged = [
      { id: "r1", arrivalMs: 0, input: 256, output: 128 },
      { id: "r2", arrivalMs: 10, input: 448, output: 128 },
      { id: "r3", arrivalMs: 20, input: 512, output: 128 },
    ];
    const baseOverrides = {
      topology: "pd" as const,
      cardId: "a3-die64g" as const,
      weightPrecision: "bf16" as const,
      tpSize: 2,
      decodeTpSize: 2,
      prefillInstances: 1,
      decodeInstances: 1,
      maxModelLen: 8192,
      cudagraphMode: "PIECEWISE" as const,
    };

    const base = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: baseOverrides,
      jobs: jobsA,
    });
    const dW8A8 = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { ...baseOverrides, decodeWeightPrecision: "w8a8" },
      jobs: jobsA,
    });
    const dHbm60 = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { ...baseOverrides, decodeTotalDeviceGiB: 60 },
      jobs: jobsA,
    });
    const dEager = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { ...baseOverrides, decodeCudagraphMode: "NONE", decodeEnforceEager: true },
      jobs: jobsA,
    });
    const dA2 = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { ...baseOverrides, decodeCardId: "a2-64g" },
      jobs: jobsA,
    });
    const midJobs = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: baseOverrides,
      jobs: jobsMidChanged,
    });

    const ctxBase = buildMeasurementContext(base, load);
    const variants = [
      { name: "decodeWeightPrecision", ctx: buildMeasurementContext(dW8A8, load), pattern: /Decode 权重/ },
      { name: "decodeTotalDeviceGiB", ctx: buildMeasurementContext(dHbm60, load), pattern: /Decode 显存/ },
      {
        name: "decodeCudagraphMode",
        ctx: buildMeasurementContext(dEager, load),
        pattern: /Decode cudagraph_mode/,
      },
      { name: "decodeCardId", ctx: buildMeasurementContext(dA2, load), pattern: /Decode 硬件/ },
      { name: "middleJobLength", ctx: buildMeasurementContext(midJobs, load), pattern: /请求序列/ },
    ];

    const rawTelemetry = JSON.stringify({
      model: base.model.displayName,
      topology: "pd",
      boundary: "client",
      quantile: "linear",
      calculator: "default_perf",
      concurrency: load.kind === "closed" ? load.concurrency : undefined,
      summary: { TTFT: { Avg: 1.5, unit: "s" } },
    });
    const baseMeasurement = readMeasurement(rawTelemetry, "base.json", ctxBase, true);

    for (const v of variants) {
      expect(v.ctx.fingerprint, `${v.name} must produce distinct fingerprint`).not.toBe(ctxBase.fingerprint);
      const rec = reconcile(baseMeasurement.report, baseMeasurement, v.ctx);
      expect(
        rec.issues.some((msg) => v.pattern.test(msg)),
        `${v.name} mismatch reason`,
      ).toBe(true);
      expect(rec.rows.every((r) => r.relativeDeltaPct === null)).toBe(true);
    }
  });

  it("P2-04: operatorFacts resolves per-role precision and KV dtype instead of global effectiveConfig", () => {
    const { slo } = defaultRuntimeLoad("pd");
    const axis = runtimeAxis("closed", 4);
    const { point } = runPoint(
      {
        jobId: "p204",
        experimentId: "p204",
        revision: 1,
        side: "A",
        tier: "full",
        seed: 42,
        slo,
        axes: [axis],
        deployment: {
          model: { presetId: "qwen3-8b" },
          overrides: {
            topology: "pd",
            cardId: "a3-die64g",
            weightPrecision: "bf16",
            decodeWeightPrecision: "w8a8",
            kvCacheDtype: "auto",
            tpSize: 2,
            decodeTpSize: 2,
            prefillInstances: 1,
            decodeInstances: 1,
            maxModelLen: 4096,
          },
        },
        jobs: runtimeJobs(4096),
      },
      axis,
    );
    const src = createPlayableSourceFromLedger(hydratePoint(point.id).ledger);
    const snap = runtimeFacts(src, representativeClock(src));
    const prefillLane = snap.lanes.find((l) => l.ld.role === "prefill" && l.step);
    const decodeLane = snap.lanes.find((l) => l.ld.role === "decode" && l.step);
    expect(prefillLane).toBeDefined();
    expect(decodeLane).toBeDefined();
    if (!prefillLane || !decodeLane) return;

    const pClock = src.resolveCompiledClock(prefillLane.ld.lane, prefillLane.step!.stepIndex)!;
    const dClock = src.resolveCompiledClock(decodeLane.ld.lane, decodeLane.step!.stepIndex)!;
    const pFacts = operatorFacts(src, prefillLane, pClock.layers[0]!);
    const dFacts = operatorFacts(src, decodeLane, dClock.layers[0]!);

    const pOProj = pFacts.plan.steps.find((s) => !s.isCommStep && s.opId.endsWith("attn.o_proj"))!;
    const dOProj = dFacts.plan.steps.find((s) => !s.isCommStep && s.opId.endsWith("attn.o_proj"))!;
    // Same model & TP=2: Prefill BF16 (2 B/param) weight read is 2x Decode W8A8 (1 B/param)
    expect(pOProj.weightReadBytes).toBeGreaterThan(0);
    expect(dOProj.weightReadBytes).toBeGreaterThan(0);
    expect(pOProj.weightReadBytes / dOProj.weightReadBytes).toBeCloseTo(2, 3);
    expect(pFacts.role.plan.inputSummary.weightPrecision).toBe("bf16");
    expect(dFacts.role.plan.inputSummary.weightPrecision).toBe("w8a8");

    // Verify per-role KV dtype & per-layer quantPrecisionMap override global effectiveConfig
    const patchedSrc = {
      ...src,
      deployment: {
        ...src.deployment,
        roles: src.deployment.roles.map((r) =>
          r.role === "decode"
            ? {
                ...r,
                plan: {
                  ...r.plan,
                  inputSummary: { ...r.plan.inputSummary, kvCacheDtype: "int8" as const },
                  quantPrecisionMap: makeQuantMap(true, false), // layer 0 o_proj = FLOAT (2 B/param)
                },
              }
            : r,
        ),
      },
    };
    const dFactsInt8FloatOProj = operatorFacts(patchedSrc, decodeLane, dClock.layers[0]!);
    const dOProjFloat = dFactsInt8FloatOProj.plan.steps.find(
      (s) => !s.isCommStep && s.opId.endsWith("attn.o_proj"),
    )!;
    // o_proj overridden to FLOAT (2 B) matches BF16 Prefill, while KV traffic halves for int8 (1 B vs 2 B)
    expect(dOProjFloat.weightReadBytes).toBeCloseTo(pOProj.weightReadBytes, 3);
    expect(dFacts.plan.totals.kvTrafficBytes).toBeGreaterThan(0);
    expect(dFacts.plan.totals.kvTrafficBytes / dFactsInt8FloatOProj.plan.totals.kvTrafficBytes).toBeCloseTo(
      2,
      3,
    );
  }, 30000);

  it("Codex P1-01/P1-02/P1-03/P2-03/P2-05: open-loop parity, role=decode metadata validation, model/bandwidth fingerprint, qkv_a_proj KV alias, and exact HBM bytes", () => {
    // P1-01: Open-loop QPS=4 Act 01 (arrivalMs=0) matches Act 02 (Gamma-scheduled arrivalMs)
    const openLoad = { ...defaultRuntimeLoad("pd"), kind: "open" as const, qps: 4 };
    const openAxis = runtimeAxis("open", 4);
    const jobs72 = runtimeJobs(4096);
    const act1 = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { topology: "pd", cardId: "a3-die64g", tpSize: 2, decodeTpSize: 2, maxModelLen: 4096 },
    });
    const { point } = runPoint(
      {
        jobId: "p101-open",
        experimentId: "p101-open",
        revision: 1,
        side: "A",
        tier: "full",
        seed: 42,
        slo: openLoad.slo,
        axes: [openAxis],
        deployment: {
          model: { presetId: "qwen3-8b" },
          overrides: { topology: "pd", cardId: "a3-die64g", tpSize: 2, decodeTpSize: 2, maxModelLen: 4096 },
        },
        jobs: jobs72,
      },
      openAxis,
    );
    const act2Src = createPlayableSourceFromLedger(hydratePoint(point.id).ledger);
    const ctxOpenAct1 = buildMeasurementContext(act1, openLoad, jobs72);
    const ctxOpenAct2 = buildMeasurementContext(act2Src.deployment, openLoad);
    expect(ctxOpenAct1.fingerprint).toBe(ctxOpenAct2.fingerprint);

    // P1-02: checkMetadataDeploymentParams validates role=decode against Decode's actual config, not Prefill's
    const asym = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        weightPrecision: "bf16",
        cudagraphMode: "PIECEWISE",
        decodeCardId: "a2-64g",
        decodeWeightPrecision: "w8a8",
        decodeTotalDeviceGiB: 60,
        decodeCudagraphMode: "NONE",
        decodeEnforceEager: true,
        tpSize: 2,
        decodeTpSize: 2,
        maxModelLen: 4096,
      },
    });
    const load = defaultRuntimeLoad("pd");
    const asymCtx = buildMeasurementContext(asym, load);
    const decodeValidJson = JSON.stringify({
      model: asym.model.displayName,
      topology: "pd",
      role: "decode",
      card_id: "a2-64g",
      weight_precision: "w8a8",
      total_device_gib: 60,
      cudagraph_mode: "NONE",
      boundary: "client",
      quantile: "linear",
      calculator: "default_perf",
      concurrency: load.concurrency,
      summary: { TTFT: { Avg: 1.0, unit: "s" } },
    });
    const decodeWrongJson = JSON.stringify({
      model: asym.model.displayName,
      topology: "pd",
      role: "decode",
      card_id: "a3-die64g",
      weight_precision: "bf16",
      total_device_gib: 64,
      cudagraph_mode: "PIECEWISE",
      boundary: "client",
      quantile: "linear",
      calculator: "default_perf",
      concurrency: load.concurrency,
      summary: { TTFT: { Avg: 1.0, unit: "s" } },
    });
    expect(readMeasurement(decodeValidJson, "d-ok.json", asymCtx, true).issues).toEqual([]);
    const wrongRec = readMeasurement(decodeWrongJson, "d-bad.json", asymCtx, true);
    expect(wrongRec.issues.length).toBeGreaterThanOrEqual(4);

    // P1-03: custom model KV heads (same displayName) & PD payloadGiBps alter fingerprint
    const custom8 = evaluateWorkbenchDeployment({ model: { configJson: makeCustomConfig(8) } });
    const custom4 = evaluateWorkbenchDeployment({ model: { configJson: makeCustomConfig(4) } });
    expect(buildMeasurementContext(custom8, load).fingerprint).not.toBe(
      buildMeasurementContext(custom4, load).fingerprint,
    );
    const bw5 = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { topology: "pd", cardId: "a3-die64g", tpSize: 2, decodeTpSize: 2, payloadGiBps: 5 },
    });
    const bw50 = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { topology: "pd", cardId: "a3-die64g", tpSize: 2, decodeTpSize: 2, payloadGiBps: 50 },
    });
    expect(buildMeasurementContext(bw5, load).fingerprint).not.toBe(
      buildMeasurementContext(bw50, load).fingerprint,
    );

    // P2-05: sub-0.01 GiB HBM diff (60 vs 60.004 GiB) alters fingerprint and emits explicit HBM diff
    const hbm60 = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        tpSize: 2,
        decodeTpSize: 2,
        decodeTotalDeviceGiB: 60,
      },
    });
    const hbm60004 = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        tpSize: 2,
        decodeTpSize: 2,
        decodeTotalDeviceGiB: 60.004,
      },
    });
    const ctx60 = buildMeasurementContext(hbm60, load);
    const ctx60004 = buildMeasurementContext(hbm60004, load);
    expect(ctx60.fingerprint).not.toBe(ctx60004.fingerprint);
    const m60 = readMeasurement(
      JSON.stringify({
        model: hbm60.model.displayName,
        topology: "pd",
        boundary: "client",
        quantile: "linear",
        calculator: "default_perf",
        concurrency: load.concurrency,
        summary: { TTFT: { Avg: 1.0, unit: "s" } },
      }),
      "hbm60.json",
      ctx60,
      true,
    );
    const hbmRec = reconcile(m60.report, m60, ctx60004);
    expect(hbmRec.issues.some((s) => /Decode 显存/.test(s))).toBe(true);

    // P2-03: fused MLA qkv_a_proj FLOAT resolves to 2 B/param for self_attn.kv
    const fusedEntry = {
      layerIndex: 0,
      modules: { qkv_a_proj: "FLOAT" as const },
      quantizedCount: 0,
      floatCount: 1,
      floatFraction: 1,
    };
    expect(resolveLayerOpWeightBytes(fusedEntry, "self_attn.kv")).toBe(2);
    expect(resolveLayerOpWeightBytes(fusedEntry, "self_attn.q_a")).toBe(2);
  }, 30000);
});
