import { describe, expect, it } from "vitest";
import { evaluateDeployPlan } from "../../modelspec/deployCalculator";
import * as costBasisModule from "./costBasis";
import { semanticOps } from "./costBasis";
import { type Batch, limitsFromPlan, simulate, withSamples } from "./events";
import { simulateFleet } from "./fleet";
import { kdaProxy, kernelSources, lookupKernel, resolveCurve } from "./kernels";
import {
  allToAllTransferVolume,
  assertBillConservation,
  causalPairs,
  isNativeClock,
  operatorClock,
  unsupportedClock,
} from "./operatorClock";
import { replayOperators, simulatePlan } from "./simulatePlan";

const base = {
  cardId: "a3-die64g",
  version: "v0.34.0",
  maxModelLen: 16384,
  maxNumBatchedTokens: 8192,
  maxNumSeqs: 64,
} as const;
const glm = evaluateDeployPlan({
  ...base,
  model: "GLM-5.3-Flash",
  tpSize: 16,
  enableEp: true,
  enableEplb: true,
  weightPrecision: "w8a8_dynamic",
  kvCacheDtype: "int8",
});
const dense = evaluateDeployPlan({ ...base, model: "Qwen3-8B", weightPrecision: "bf16", tpSize: 2 });
const mixed = (n: number): Batch => ({
  chunks: [{ prefix: 0, tokens: 8192 - n }],
  contexts: Array(n).fill(8193),
  logits: n + 1,
});

describe("pinned operator timing", () => {
  it("uses the same TP-aligned MC2 boundary for profile_run and every forward", () => {
    for (const version of ["v0.30.0", "v0.32.0rc", "v0.34.0", "main"] as const) {
      const plan = evaluateDeployPlan({
        ...base,
        version,
        model: "GLM-5.3-Flash",
        tpSize: 16,
        enableEp: true,
        weightPrecision: "w8a8_dynamic",
        kvCacheDtype: "int8",
        cudagraphMode: "FULL_DECODE_ONLY",
        cudagraphCaptureSizes: [1, 8, 17],
      });
      const run = operatorClock(plan);
      const usesAllToAll = (n: number) =>
        run({ chunks: [{ tokens: n, prefix: 0 }], contexts: [], logits: 1 }, 1).charges.some(
          (c) => c.operator === "hcom_alltoallv_",
        );
      expect(usesAllToAll(33), version).toBe(true);
      expect(usesAllToAll(32), version).toBe(false);
      expect(plan.inputSummary.mc2TokensCapacity).toBe(32);
      expect(plan.stages[3].notes.join(" ")).toContain("预热 32 个 token");
    }
  });
  it("uses the shared grid before request clipping, falls back without captures and respects the per-rank limit", () => {
    const create = (extra: Partial<Parameters<typeof evaluateDeployPlan>[0]>) =>
      evaluateDeployPlan({
        ...base,
        model: "Qwen3.5-397B-A17B",
        tpSize: 4,
        dpSize: 2,
        enableEp: true,
        weightPrecision: "w4a8",
        cudagraphMode: "FULL_DECODE_ONLY",
        ...extra,
      });
    const bigger = create({ maxCudagraphCaptureSize: 128 });
    expect(bigger.graphCapture.decodeTokens.at(-1)).toBe(64);
    expect(bigger.inputSummary.mc2TokensCapacity).toBe(128);
    expect(create({ maxNumSeqs: 1024, cudagraphMode: "PIECEWISE" }).inputSummary.mc2TokensCapacity).toBe(512);
    expect(create({ maxNumSeqs: 1024, cudagraphMode: "NONE" }).inputSummary.mc2TokensCapacity).toBe(1024);
    expect(create({ maxNumSeqs: 4096, cudagraphMode: "NONE" }).inputSummary.mc2TokensCapacity).toBe(2048);
    expect(create({ maxNumSeqs: 65, cudagraphCaptureCount: 5 }).inputSummary.mc2TokensCapacity).toBe(68);
    expect(create({ enableEp: false }).inputSummary.mc2TokensCapacity).toBeNull();
    expect(
      create({ maxCudagraphCaptureSize: 128, maxNumBatchedTokens: 128 }).stages[3].notes.join(" "),
    ).not.toContain("预热");
    const tiny = create({ maxCudagraphCaptureSize: 16 });
    const batch = { chunks: [{ tokens: 10, prefix: 0 }], contexts: [], logits: 1 };
    const mode = (peak: number) =>
      operatorClock(tiny)(batch, 2, 10 + peak, peak).charges.map((c) => c.operator);
    expect(mode(16)).not.toContain("hcom_alltoallv_");
    expect(mode(17)).toContain("hcom_alltoallv_");
    expect(
      operatorClock(tiny, { fusedMc2: "serial" })(batch, 2, 27, 17).charges.some(
        (c) => c.operator === "FUSED_MC2",
      ),
    ).toBe(true);
  });
  it("prices the two mHC sublayers per block as cross-version proxies with bounded axes", () => {
    const clock = operatorClock(glm);
    const operations = (rows: number) =>
      clock({ contexts: Array(rows).fill(256), chunks: [], logits: rows }, 1).charges.filter((x) =>
        x.operator.startsWith("Hc"),
      );
    const costs = operations(1);
    for (const [kernel, time] of [
      ["HcPre", 85.300001],
      ["HcPost", 42.986666],
    ] as const) {
      const ops = costs.filter((x) => x.operator === kernel);
      expect(ops.reduce((n, x) => n + x.count, 0)).toBe(90);
      expect(ops.every((x) => x.basis === "proxy" && x.rows === 1 && x.proxyReason)).toBe(true);
      expect(ops.reduce((n, x) => n + x.us, 0)).toBeCloseTo(time * 90, 4);
    }
    expect(operations(16).find((x) => x.operator === "HcPre")?.axis).toEqual([4, 256]);
    expect(
      operatorClock(dense)({ contexts: [256], chunks: [], logits: 1 }, 1).charges.some((x) =>
        x.operator.startsWith("Hc"),
      ),
    ).toBe(false);
  });
  it("tracks FlashComm1 TP boundaries, local routing and masked EP capacity separately", () => {
    const plan = evaluateDeployPlan({
      ...base,
      model: "Qwen3.5-397B-A17B",
      tpSize: 4,
      dpSize: 2,
      enableEp: true,
      enableEplb: true,
      numRedundantExperts: 16,
      weightPrecision: "w4a8",
    });
    const clock = operatorClock(plan, { flashComm1: true, fusedMc2: "serial" });
    const full = clock(mixed(0), 2);
    const calls = (op: string) => full.charges.filter((c) => c.operator === op);
    const count = (op: string) => calls(op).reduce((n, c) => n + c.count, 0);
    expect(count("hcom_allGather_")).toBe(121);
    expect(count("hcom_reduceScatter_")).toBe(120);
    expect(count("hcom_allReduce_")).toBe(0);
    expect(calls("hcom_reduceScatter_").every((c) => c.rows === 16 * 1024 * 1024 && c.dims[0] === 4)).toBe(
      true,
    );
    expect(count("FUSED_MC2")).toBe(60);
    expect(
      full.charges.some((c) => /expert gate|expert down|MoeDistribute|alltoall|combine/i.test(c.operator)),
    ).toBe(false);
    expect(calls("FUSED_MC2").every((c) => c.basis === "estimate" && c.proxyReason)).toBe(true);
    const overlap = operatorClock(plan, { flashComm1: true, fusedMc2: "overlap" })(mixed(0), 2);
    expect(overlap.ms).toBeLessThan(full.ms);
    for (const step of [full, overlap]) {
      expect(step.charges.reduce((n, c) => n + c.us, 0)).toBeCloseTo(step.ms * 1000);
      expect(Object.values(step.basisUs).reduce((a, b) => a + b, 0)).toBeCloseTo(step.ms * 1000);
    }
    const small = clock({ contexts: [100], chunks: [], logits: 1 }, 2, 9, 8).charges;
    expect(small.find((c) => c.operator === "FUSED_MC2")?.rows).toBe(2);
    expect(small.find((c) => c.dims[0] === 4096 && c.dims[1] === 512)?.rows).toBe(1);
    expect(() => operatorClock(dense, { flashComm1: true })).toThrow(/Qwen3.5/);
    expect(() => operatorClock(glm, { fusedMc2: "serial" })).toThrow(/Qwen3.5/);
  });
  it("prefers measurements to interpolation, never picks the fastest timing or invents remote widths", () => {
    expect(lookupKernel("mm8", [7168, 2112], 1)).toMatchObject({ us: 17.52, lower: 1, upper: 1 });
    expect(lookupKernel("mm8", [7168, 2111], 1)).toBeUndefined();
    expect(lookupKernel("allReduce", [4], 192)?.us).toBeCloseTo(4.76);
    expect(lookupKernel("allReduce", [3], 128)).toBeUndefined();
    expect(resolveCurve([[0, [1, 3], [2, 4]]], 2)).toBeUndefined();
    expect(
      resolveCurve(
        [
          [0, [2, 4], [5, 9]],
          [1, [3], [20]],
        ],
        3,
      )?.us,
    ).toBe(20);
    expect(
      resolveCurve(
        [
          [0, [2, 4], [5, 9]],
          [1, [2, 4], [1, 1]],
        ],
        3,
      )?.us,
    ).toBe(7);
    expect(resolveCurve([[1, [2, 3], [1, 1]]], 4)).toBeUndefined();
  });
  it("keys KDA by head count, sequence count and phase", () => {
    const hit = lookupKernel("recurrent", [6, 128], 8)!;
    expect(kernelSources[hit.source]?.operator).toBe("RecurrentKda");
    expect(hit.us).toBe(20.22);
    expect(lookupKernel("chunk", [6, 128, 1], 8064)?.us).toBe(4004.66);
    expect(lookupKernel("chunk", [6, 128, 2], 8064)?.us).toBe(2832.824);
    expect(lookupKernel("chunk", [4, 128, 1], 8192)).toBeUndefined();
    const proxy = kdaProxy("chunk", [4, 128, 1], 8192)!;
    expect(proxy.reason).toContain("3 和 6");
    expect(proxy.us).toBeGreaterThan(3200);
    expect(kdaProxy("chunk", [2, 128, 1], 8192)).toBeUndefined();
  });
  it("counts the first, partial and sliding parts of a causal chunk", () => {
    for (const prefix of [0, 1, 17, 2048])
      for (const n of [1, 3, 4, 128])
        for (const cap of [1, 9, 1024, Infinity]) {
          let pairs = 0;
          for (let j = 1; j <= n; j++) pairs += Math.min(prefix + j, cap);
          expect(causalPairs(prefix, n, cap)).toBe(pairs);
        }
  });
});

describe("critical path and per-rank charges", () => {
  it("charges synchronized lanes once and invalidates balanced profiles for an uneven EP batch", () => {
    const critical: number[] = [];
    const sample = {
      batch: { chunks: [{ prefix: 0, tokens: 8 }], contexts: [], logits: 1 },
      activeDp: 2,
      ms: 99,
    };
    const clock = withSamples([sample], (batch, _, rows) => ({ ms: rows! + batch.chunks[0]!.tokens }));
    const r = simulate(
      { dp: 2, cards: 1, maxSeqs: 8, budget: 8, maxLength: 32, blocks: 32, blockSize: 1 },
      [8, 2].map((input) => ({ arrivalMs: 0, input, output: 1 })),
      clock,
      { onCriticalCost: (k) => critical.push(k.ms) },
    );
    expect(r.elapsedMs).toBe(18);
    expect(r.measuredTimeFraction).toBe(0);
    expect(critical).toEqual([18]);
    expect(clock(sample.batch, 2, 16)).toMatchObject({ ms: 99, measured: true });
  });
  it("distinguishes the MC2 profile prior from standalone HCCL kernels and charges TP finalize", () => {
    const r = operatorClock(glm)({ contexts: [4096], chunks: [], logits: 1 }, 1);
    for (const op of ["MoeDistributeDispatchV2", "MoeDistributeCombineV2"]) {
      expect(
        r.charges.some(
          (c) =>
            c.stage === "communication" &&
            c.operator === op &&
            c.basis === "proxy" &&
            c.proxyReason?.includes("Profiling"),
        ),
      ).toBe(true);
    }
    expect(
      r.charges.some((c) => c.operator === "hcom_allGather_" && c.rows === 8192 && c.dims[0] === 16),
    ).toBe(true);
    expect(r.charges.some((c) => c.operator === "hcom_alltoallv_")).toBe(false);
    const pre = operatorClock(glm)(mixed(0), 1);
    expect(pre.charges.some((c) => c.operator === "hcom_alltoallv_")).toBe(true);
    expect(pre.charges.some((c) => c.operator === "MoeTokenUnpermute")).toBe(true);
    expect(pre.charges.some((c) => c.operator === "MoeDistributeDispatchV2")).toBe(false);
  });
  it("accounts for per-rank initialization and weighted merge even on TP without EP", () => {
    for (const weightPrecision of ["w8a8_dynamic", "bf16"] as const) {
      const plan = evaluateDeployPlan({
        ...base,
        model: "Qwen3.6-35B-A3B",
        tpSize: 2,
        dpSize: 2,
        enableEp: false,
        weightPrecision,
      });
      const x = operatorClock(plan)({ chunks: [], contexts: [128], logits: 1 }, 2, 6, 5);
      // DP pads [1, 5] to [5, 5] before AllGather. Both TP ranks route all 10 rows.
      for (const name of ["MoeInitRouting", "weighted combine"]) {
        const ops = x.charges.filter((q) => q.operator === name);
        expect(ops.length).toBeGreaterThan(0);
        expect(
          ops.every((q) => q.rows === 10 && q.us > 0 && q.dims[0] === plan.spec.hidden && q.dims[1] === 8),
        ).toBe(true);
        expect(ops.reduce((n, q) => n + q.count, 0)).toBe(40);
      }
      expect(x.charges.find((q) => q.operator === "expert gate/up")?.rows).toBe(80);
      expect(x.charges.filter((q) => q.operator.includes("alltoall"))).toHaveLength(0);
      expect(x.charges.reduce((n, q) => n + q.us, 0)).toBeCloseTo(x.ms * 1000);
    }
  });
  it("separates many-to-one BF16 output from plain row reorder, and does not label quantized InitRouting a Permute sample", () => {
    expect(lookupKernel("combine", [6144, 8], 18)?.us).toBe(3.66);
    expect(lookupKernel("combine", [6144, 8], 225)).toBeUndefined();
    expect(lookupKernel("combine", [6144, 6], 18)).toBeUndefined();
    expect(lookupKernel("duplicate", [6144, 8], 1250)?.us).toBe(73.199);
    const clock = operatorClock(glm);
    const r = clock(mixed(0), 1);
    const reorder = r.charges.filter((q) => q.proxyReason?.includes("InitRouting"));
    expect(reorder.length).toBeGreaterThan(0);
    expect(reorder.every((q) => q.basis === "proxy")).toBe(true);
    expect(r.charges.some((q) => q.operator === "MoeInitRouting")).toBe(false);
    expect(
      operatorClock(glm, { useProxies: false })(mixed(0), 1).charges.some(
        (q) => q.operator === "local expert reorder" && q.basis === "estimate",
      ),
    ).toBe(true);
  });
  it("keeps BF16 return traffic distinct from other payloads of the same byte count", () => {
    for (const useProxies of [true, false]) {
      const bill = operatorClock(glm, { useProxies })(mixed(0), 1);
      const group = bill.charges.filter((x) => x.operator === "hcom_alltoallv_");
      const sent = group.filter((q) => q.proxyReason && q.proxyReason.includes("BF16"));
      expect(sent.length).toBeGreaterThan(0);
      expect(sent.some((q) => q.proxyReason?.includes("INT8"))).toBe(true);
      expect(sent.some((q) => q.proxyReason?.includes("缩放"))).toBe(true);
      expect(sent.every((q) => q.basis === (useProxies ? "proxy" : "estimate"))).toBe(true);
      expect(group.some((q) => !q.proxyReason && ["sample", "interpolation"].includes(q.basis))).toBe(true);
    }
  });
  it("charges DP-only all-gather and reduce-scatter by one shard when experts are tensor-sharded", () => {
    const plan = evaluateDeployPlan({
      ...base,
      model: "Qwen3-30B-A3B",
      tpSize: 2,
      dpSize: 2,
      enableEp: false,
      weightPrecision: "bf16",
    });
    const r = operatorClock(plan)({ chunks: [], contexts: [2, 8, 9], logits: 3 }, 2, 6);
    for (const op of ["hcom_allGather_", "hcom_reduceScatter_"]) {
      expect(
        r.charges.some((c) => c.operator === op && c.dims[0] === 2 && c.rows === 2 * 3 * plan.spec.hidden),
      ).toBe(true);
      expect(r.charges.some((c) => c.operator === op && c.dims[0] === 4)).toBe(false);
    }
  });
  it("merges the six GLM KDA inputs, including both replicated low-rank gates", () => {
    const k = glm.spec.layers.find((l) => l.attention.linearVariant === "kda")!.attention;
    const n = k.numHeads / 16,
      d = k.headDim;
    const r = operatorClock(glm)({ chunks: [], contexts: [1], logits: 1 }, 1);
    expect(
      r.charges.some(
        (c) =>
          c.stage === "projection" && c.dims[0] === glm.spec.hidden && c.dims[1] === 3 * n * d + n + 2 * d,
      ),
    ).toBe(true);
  });
  it("restarts the 64-token GDN prefill grid at each sequence boundary", () => {
    const q = evaluateDeployPlan({ ...base, model: "Qwen3.5-9B", tpSize: 2, weightPrecision: "bf16" });
    const clock = operatorClock(q);
    const run = (ns: number[]) =>
      clock({ chunks: ns.map((tokens) => ({ tokens, prefix: 0 })), contexts: [], logits: 0 }, 1);
    const state = (ns: number[]) => run(ns).charges.find((c) => c.operator === "GDN · 状态更新");
    expect(state([64, 64])?.dims.at(-1)).toEqual(2);
    expect(state([65, 63])?.dims.at(-1)).toEqual(3);
    expect(state([65, 63])!.us).toBeGreaterThan(state([64, 64])!.us);
    expect(
      clock({ chunks: [], contexts: [580], logits: 1 }, 1).charges.some(
        (c) => c.operator === "GDN · 状态更新",
      ),
    ).toBe(false);
  });
  it("keeps KV lengths, chunk boundaries, logits and peer rows distinct across repeated waves", () => {
    const q = evaluateDeployPlan({
      ...base,
      model: "Qwen3-4B",
      tpSize: 1,
      dpSize: 2,
      weightPrecision: "bf16",
      enableEp: false,
    });
    const clock = operatorClock(q);
    const pre = (prefix: number, tokens: number) => ({ prefix, tokens });
    const batches = [
      { chunks: [pre(0, 4)], contexts: [], logits: 1 },
      { chunks: [pre(40000, 4)], contexts: [], logits: 1 },
      { chunks: [pre(40000, 4)], contexts: [], logits: 0 },
      { chunks: [pre(0, 2), pre(0, 2)], contexts: [], logits: 1 },
      { chunks: [pre(4, 2)], contexts: [3000, 4], logits: 3 },
      { chunks: [], contexts: [1, 1, 1, 1], logits: 4 },
      { chunks: [], contexts: [24001, 24001, 24001, 24001], logits: 4 },
    ];
    const fresh = batches.map((b) => operatorClock(q)(b, 2, 12, 8));
    for (const [i, b] of batches.entries()) {
      const first = clock(b, 2, 12, 8);
      expect(first).toEqual(fresh[i]);
      first.stageUs.head = 0;
      first.charges.length = 0;
    }
    for (const [i, b] of batches.entries()) expect(clock(b, 2, 12, 8)).toEqual(fresh[i]);
    expect(fresh.at(-1)!.stageUs.attention).toBeGreaterThan(fresh.at(-2)!.stageUs.attention);
    const ep = operatorClock(glm);
    expect(ep(batches[0]!, 1)).toEqual(operatorClock(glm)(batches[0]!, 1));
    expect(() => clock({ ...batches[0]!, logits: 2 }, 2, 12, 8)).toThrow();
  });
  it("does not drop the prefill attention cost on the first mixed tick", () => {
    const clock = operatorClock(glm);
    const p = clock(mixed(0), 1),
      m = clock(mixed(1), 1);
    expect(p.basisUs.proxy).toBeGreaterThan(0);
    expect(m.stageUs.attention / p.stageUs.attention).toBeGreaterThan(0.9);
    expect(
      m.charges.filter((t) => t.stage === "attention" && t.basis === "proxy").every((t) => t.proxyReason),
    ).toBe(true);
    expect(operatorClock(glm, { useProxies: false })(mixed(0), 1).basisUs.proxy).toBe(0);
    for (const b of [p, m]) {
      for (const values of [Object.values(b.basisUs), Object.values(b.stageUs), b.charges.map((c) => c.us)]) {
        expect(values.reduce((sum, n) => sum + n, 0)).toBeCloseTo(b.ms * 1000, 5);
      }
    }
  });
  it("uses real placement and KV, keeps kernel support separate from service measurements and bounds chart bins", () => {
    const r = simulatePlan(dense, [{ input: 8192, output: 1100, arrivalMs: 0 }], 1);
    expect(r.limits.cards).toBe(1);
    expect(r.outputPerSecond).toBe(r.outputPerCard);
    expect(r.measuredTimeFraction).toBe(0);
    expect(r.bins.length).toBeLessThanOrEqual(256);
    expect(r.bins.reduce((n, b) => n + b.steps, 0)).toBe(r.steps);
    expect(r.bins.reduce((n, b) => n + b.decodeTokens, 0)).toBe(1099);
    expect(r.bins.reduce((n, b) => n + b.prefillTokens, 0)).toBe(8192);
    expect(Object.values(r.basisMs).reduce((n, x) => n + x, 0)).toBeCloseTo(r.elapsedMs, 6);
    expect(Object.values(r.stageMs).reduce((n, x) => n + x, 0)).toBeCloseTo(r.elapsedMs, 6);
    expect(r.phases.decode.representative?.context).toBe(9291);
  });
  it("does not extrapolate A3 data to another hardware or speculative path", () => {
    expect(
      unsupportedClock({ ...dense, inputSummary: { ...dense.inputSummary, numSpecTokens: 1 } }),
    ).toContain("接受长度");
    expect(() => operatorClock({ ...dense, card: { ...dense.card, id: "a2-64g" } })).toThrow(/A3/);
  });

  it("tags every charge with a stable semanticOp, preserves fused kernels unsplit, and enforces bill conservation", () => {
    const validOps = new Set<string>(semanticOps);
    const qwenMoe = evaluateDeployPlan({
      ...base,
      model: "Qwen3.6-35B-A3B",
      tpSize: 2,
      dpSize: 2,
      enableEp: false,
      weightPrecision: "w8a8_dynamic",
    });
    const qwenEp = evaluateDeployPlan({
      ...base,
      model: "Qwen3.5-397B-A17B",
      tpSize: 16,
      dpSize: 1,
      enableEp: true,
      weightPrecision: "w4a8",
    });
    const deepseekMhc = evaluateDeployPlan({
      ...base,
      model: "DeepSeek-V3.2",
      tpSize: 16,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
    });
    const bills = [
      operatorClock(dense)({ chunks: [], contexts: [512, 512], logits: 2 }, 1),
      operatorClock(qwenMoe)({ chunks: [{ prefix: 0, tokens: 128 }], contexts: [], logits: 1 }, 2, 256, 128),
      operatorClock(glm)({ chunks: [], contexts: [4096], logits: 1 }, 1),
      operatorClock(glm)(mixed(0), 1),
      operatorClock(qwenEp, { flashComm1: true, fusedMc2: "serial" })(
        { chunks: [], contexts: [1024], logits: 1 },
        1,
      ),
      operatorClock(deepseekMhc)({ chunks: [], contexts: [1024], logits: 1 }, 1),
    ];
    for (const bill of bills) {
      assertBillConservation(bill);
      expect(bill.charges.every((c) => validOps.has(c.semanticOp))).toBe(true);
    }

    const fusedBill = bills[4]!;
    const fusedCharges = fusedBill.charges.filter((c) => c.semanticOp === "expert_fused");
    expect(fusedCharges.reduce((sum, c) => sum + c.count, 0)).toBe(60);
    expect(fusedCharges.every((c) => c.operator.includes("FUSED_MC2"))).toBe(true);
    expect(fusedBill.charges.some((c) => c.semanticOp === "mc2_dispatch")).toBe(false);
    expect(fusedBill.charges.some((c) => c.semanticOp === "expert_gate_up")).toBe(false);

    expect(() =>
      assertBillConservation({
        ...bills[0]!,
        ms: bills[0]!.ms + 0.1,
      }),
    ).toThrow(/不守恒/);

    const fleet = simulateFleet(
      dense,
      2,
      [
        { input: 64, output: 4, arrivalMs: 0 },
        { input: 64, output: 4, arrivalMs: 0 },
      ],
      2,
    );
    const fleetBasisSum = Object.values(fleet.basisMs).reduce((a, b) => a + b, 0);
    const fleetOpSum = fleet.operatorTimes.reduce((a, b) => a + b.us, 0) / 1000;
    const fleetSemSum = fleet.semanticTimes.reduce((a, b) => a + b.us, 0) / 1000;
    expect(fleetOpSum).toBeCloseTo(fleetBasisSum, 6);
    expect(fleetSemSum).toBeCloseTo(fleetBasisSum, 6);

    // P2-02: Reject NaN in charges / stageUs / basisUs, swapped categories with equal total, and custom replayOperators drift.
    const ref = operatorClock(dense)({ chunks: [], contexts: [512], logits: 1 }, 1);
    expect(() =>
      assertBillConservation({
        ...ref,
        charges: [{ ...ref.charges[0]!, us: Number.NaN }, ...ref.charges.slice(1)],
      }),
    ).toThrow(/不守恒/);
    expect(() =>
      assertBillConservation({
        ...ref,
        stageUs: { ...ref.stageUs, head: Number.NaN },
      }),
    ).toThrow(/不守恒/);
    expect(() =>
      assertBillConservation({
        ...ref,
        basisUs: { ...ref.basisUs, estimate: Number.NaN },
      }),
    ).toThrow(/不守恒/);
    expect(() =>
      assertBillConservation({
        ...ref,
        charges: ref.charges.map((c) => ({ ...c, stage: "head", basis: "sample" })),
      }),
    ).toThrow(/不守恒/);

    const limits = limitsFromPlan(dense);
    expect(() =>
      replayOperators(dense, limits, [{ input: 16, output: 1, arrivalMs: 0 }], 1, {}, (b, a, g, m, u) => ({
        ...operatorClock(dense)(b, a, g, m, u),
        ms: 2,
      })),
    ).toThrow(/不守恒/);

    // P2-04(a): Unverified bill carrying requireSemantic: false and missing semanticOp must NOT skip semantic validation in replayOperators.
    expect(() =>
      replayOperators(dense, limits, [{ input: 16, output: 1, arrivalMs: 0 }], 1, {}, (b, a, g, m, u) => {
        const clean = operatorClock(dense)(b, a, g, m, u);
        return {
          ...clean,
          requireSemantic: false,
          charges: clean.charges.map(({ semanticOp: _omit, ...rest }) => rest),
        } as unknown as typeof clean;
      }),
    ).toThrow(/不守恒/);

    // P2-04(c): Prototype-inherited stage/basis keys with extra unrelated own keys must be rejected.
    const inheritedStage = Object.assign(Object.create({ head: ref.stageUs.head }), {
      ...ref.stageUs,
      bogus: 0,
    });
    delete (inheritedStage as Record<string, unknown>).head;
    expect(() => assertBillConservation({ ...ref, stageUs: inheritedStage })).toThrow(/不守恒/);

    const inheritedBasis = Object.assign(Object.create({ estimate: ref.basisUs.estimate }), {
      ...ref.basisUs,
      bogus: 0,
    });
    delete (inheritedBasis as Record<string, unknown>).estimate;
    expect(() => assertBillConservation({ ...ref, basisUs: inheritedBasis })).toThrow(/不守恒/);

    // P2-04-E: Non-enumerable legal key + extra enumerable bogus key on stageUs / basisUs / Charge must be rejected.
    const nonEnumStage = { ...ref.stageUs, bogus: 0 } as Record<string, number>;
    Object.defineProperty(nonEnumStage, "head", { value: ref.stageUs.head, enumerable: false });
    expect(() => assertBillConservation({ ...ref, stageUs: nonEnumStage as typeof ref.stageUs })).toThrow(
      /不守恒/,
    );

    const nonEnumBasis = { ...ref.basisUs, bogus: 0 } as Record<string, number>;
    Object.defineProperty(nonEnumBasis, "estimate", { value: ref.basisUs.estimate, enumerable: false });
    expect(() => assertBillConservation({ ...ref, basisUs: nonEnumBasis as typeof ref.basisUs })).toThrow(
      /不守恒/,
    );

    const nonEnumCharge = { ...ref.charges[0]!, bogus: 0 } as Record<string, unknown>;
    Object.defineProperty(nonEnumCharge, "us", { value: ref.charges[0]!.us, enumerable: false });
    expect(() =>
      assertBillConservation({
        ...ref,
        charges: [nonEnumCharge as unknown as (typeof ref.charges)[number], ...ref.charges.slice(1)],
      }),
    ).toThrow(/不守恒/);

    // P2-04-D (1): Stateful getter mutating charge.us after 1st read cannot skew replayOperators summaries.
    let reads = 0;
    const getterCharge = {
      stage: "head" as const,
      semanticOp: "lm_head" as const,
      operator: "lm_head",
      count: 1,
      rows: 1,
      dims: [1],
      basis: "sample" as const,
      get us() {
        reads++;
        return reads === 1 ? 1000 : 9000;
      },
    };
    const getterReport = replayOperators(
      dense,
      limits,
      [{ input: 16, output: 1, arrivalMs: 0 }],
      1,
      {},
      () => ({
        assumptions: [],
        ms: 1,
        stageUs: {
          projection: 0,
          attention: 0,
          index: 0,
          state: 0,
          ffn: 0,
          experts: 0,
          norm: 0,
          communication: 0,
          head: 1000,
        },
        basisUs: { sample: 1000, interpolation: 0, proxy: 0, estimate: 0 },
        charges: [getterCharge],
      }),
    );
    expect(getterReport.elapsedMs).toBe(1);
    expect(getterReport.basisMs.sample).toBe(1);
    expect(getterReport.operatorTimes[0]?.us).toBe(1000);
    expect(getterReport.semanticTimes[0]?.us).toBe(1000);

    // P2-04-D (2): Cross-DP-lane shared mutable Charge/StepBill mutated by lane 1 cannot corrupt lane 0 critical bill.
    const dp2Dense = evaluateDeployPlan({
      ...base,
      model: "Qwen3-8B",
      weightPrecision: "bf16",
      tpSize: 2,
      dpSize: 2,
    });
    const sharedStage = {
      projection: 0,
      attention: 0,
      index: 0,
      state: 0,
      ffn: 0,
      experts: 0,
      norm: 0,
      communication: 0,
      head: 0,
    };
    const sharedBasis = { sample: 0, interpolation: 0, proxy: 0, estimate: 0 };
    const sharedCharge = {
      stage: "head" as const,
      semanticOp: "lm_head" as const,
      operator: "lm_head",
      count: 1,
      rows: 1,
      dims: [1],
      basis: "sample" as const,
      us: 0,
    };
    const sharedDpReport = replayOperators(
      dp2Dense,
      limitsFromPlan(dp2Dense),
      [
        { input: 4, output: 1, arrivalMs: 0 },
        { input: 2, output: 1, arrivalMs: 0 },
      ],
      2,
      {},
      (b) => {
        const ms = b.chunks[0]!.tokens === 4 ? 2 : 1;
        sharedStage.head = ms * 1000;
        sharedBasis.sample = ms * 1000;
        sharedCharge.us = ms * 1000;
        return {
          assumptions: [],
          ms,
          stageUs: sharedStage,
          basisUs: sharedBasis,
          charges: [sharedCharge],
        };
      },
    );
    expect(sharedDpReport.elapsedMs).toBe(2);
    expect(sharedDpReport.stageMs.head).toBe(2);
    expect(sharedDpReport.basisMs.sample).toBe(2);
    expect(sharedDpReport.operatorTimes[0]?.us).toBe(2000);
    expect(sharedDpReport.semanticTimes[0]?.us).toBe(2000);

    // Batch 2.1.4 boundary checks:
    // (1) No public markNativeBill / isNativeBill external registration hook.
    expect("markNativeBill" in costBasisModule).toBe(false);
    expect("isNativeBill" in costBasisModule).toBe(false);

    // (2) Wrapper around native operatorClock mutating lane 0's bill in lane 1 must not alter critical summaries.
    const nativeDp2 = operatorClock(dp2Dense);
    let prevNative: ReturnType<typeof nativeDp2> | undefined;
    const wrappedReport = replayOperators(
      dp2Dense,
      limitsFromPlan(dp2Dense),
      [
        { input: 8, output: 1, arrivalMs: 0 },
        { input: 4, output: 1, arrivalMs: 0 },
      ],
      2,
      {},
      (b, a, g, m, u, d) => {
        if (prevNative) {
          prevNative.charges.length = 0;
          prevNative.stageUs.head += 1000;
          prevNative.basisUs.estimate += 1000;
        }
        const next = nativeDp2(b, a, g, m, u, d);
        prevNative = next;
        return next;
      },
    );
    const wrappedOpMs = wrappedReport.operatorTimes.reduce((s, x) => s + x.us, 0) / 1000;
    const wrappedSemMs = wrappedReport.semanticTimes.reduce((s, x) => s + x.us, 0) / 1000;
    const wrappedStageMs = Object.values(wrappedReport.stageMs).reduce((s, x) => s + x, 0);
    const wrappedBasisMs = Object.values(wrappedReport.basisMs).reduce((s, x) => s + x, 0);
    expect(wrappedOpMs).toBeCloseTo(wrappedReport.elapsedMs, 6);
    expect(wrappedSemMs).toBeCloseTo(wrappedReport.elapsedMs, 6);
    expect(wrappedStageMs).toBeCloseTo(wrappedReport.elapsedMs, 6);
    expect(wrappedBasisMs).toBeCloseTo(wrappedReport.elapsedMs, 6);

    // (3) dims getter deleting own semanticOp to fall back to prototype lm_head must be rejected.
    expect(() =>
      replayOperators(dense, limits, [{ input: 16, output: 1, arrivalMs: 0 }], 1, {}, () => {
        const mutatedCharge = Object.assign(Object.create({ semanticOp: "lm_head" }), {
          stage: "head" as const,
          semanticOp: "lm_head" as const,
          operator: "lm_head",
          count: 1,
          rows: 1,
          us: 1000,
          basis: "sample" as const,
        });
        Object.defineProperty(mutatedCharge, "dims", {
          enumerable: true,
          get() {
            delete (mutatedCharge as { semanticOp?: string }).semanticOp;
            return [1];
          },
        });
        return {
          assumptions: [],
          ms: 1,
          stageUs: {
            projection: 0,
            attention: 0,
            index: 0,
            state: 0,
            ffn: 0,
            experts: 0,
            norm: 0,
            communication: 0,
            head: 1000,
          },
          basisUs: { sample: 1000, interpolation: 0, proxy: 0, estimate: 0 },
          charges: [mutatedCharge],
        };
      }),
    ).toThrow(/不守恒/);

    // (4) basisUs.sample getter deleting own estimate to fall back to prototype estimate must be rejected.
    expect(() =>
      replayOperators(dense, limits, [{ input: 16, output: 1, arrivalMs: 0 }], 1, {}, () => {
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
        return {
          assumptions: [],
          ms: 1,
          stageUs: {
            projection: 0,
            attention: 0,
            index: 0,
            state: 0,
            ffn: 0,
            experts: 0,
            norm: 0,
            communication: 0,
            head: 1000,
          },
          basisUs: mutatedBasis,
          charges: [
            {
              stage: "head",
              semanticOp: "lm_head",
              operator: "lm_head",
              count: 1,
              rows: 1,
              dims: [1],
              us: 500,
              basis: "sample",
            },
            {
              stage: "head",
              semanticOp: "lm_head",
              operator: "lm_head2",
              count: 1,
              rows: 1,
              dims: [1],
              us: 500,
              basis: "estimate",
            },
          ],
        };
      }),
    ).toThrow(/不守恒/);

    // (5) Direct assertBillConservation rejects prototype-inherited ms, coercive ms, and non-enumerable charges.
    const inheritedMs = Object.assign(Object.create({ ms: ref.ms }), {
      stageUs: ref.stageUs,
      basisUs: ref.basisUs,
      charges: ref.charges,
    });
    expect(() => assertBillConservation(inheritedMs)).toThrow(/不守恒/);

    const nonEnumTopCharges = { ms: ref.ms, stageUs: ref.stageUs, basisUs: ref.basisUs } as Record<
      string,
      unknown
    >;
    Object.defineProperty(nonEnumTopCharges, "charges", { value: ref.charges, enumerable: false });
    expect(() => assertBillConservation(nonEnumTopCharges as unknown as typeof ref)).toThrow(/不守恒/);

    const coerciveMs = { valueOf: () => ref.ms } as unknown as number;
    expect(() => assertBillConservation({ ...ref, ms: coerciveMs })).toThrow(/不守恒/);
    expect(() => costBasisModule.assertBasisConservation(coerciveMs, ref.basisUs)).toThrow(/不守恒/);

    // (6) Nested child getter deleting parent field, mutating prototype, or mutating array length mid-read must throw.
    expect(() =>
      replayOperators(dense, limits, [{ input: 16, output: 1, arrivalMs: 0 }], 1, {}, () => {
        const nestedDims: number[] = [];
        const parentCharge = Object.assign(Object.create({ semanticOp: "lm_head" }), {
          stage: "head" as const,
          semanticOp: "lm_head" as const,
          operator: "lm_head",
          count: 1,
          rows: 1,
          dims: nestedDims,
          us: 1000,
          basis: "sample" as const,
        });
        Object.defineProperty(nestedDims, 0, {
          enumerable: true,
          get() {
            delete (parentCharge as { semanticOp?: string }).semanticOp;
            return 1;
          },
        });
        return {
          assumptions: [],
          ms: 1,
          stageUs: {
            projection: 0,
            attention: 0,
            index: 0,
            state: 0,
            ffn: 0,
            experts: 0,
            norm: 0,
            communication: 0,
            head: 1000,
          },
          basisUs: { sample: 1000, interpolation: 0, proxy: 0, estimate: 0 },
          charges: [parentCharge],
        };
      }),
    ).toThrow(/不守恒/);

    const protoMutCharge = { ...ref.charges[0]! };
    Object.defineProperty(protoMutCharge, "us", {
      enumerable: true,
      get() {
        Object.setPrototypeOf(protoMutCharge, { proxyReason: "derived" });
        return ref.charges[0]!.us;
      },
    });
    expect(() =>
      assertBillConservation({ ...ref, charges: [protoMutCharge, ...ref.charges.slice(1)] }),
    ).toThrow(/不守恒/);

    const mutChargesArr = [...ref.charges];
    Object.defineProperty(mutChargesArr, 0, {
      enumerable: true,
      get() {
        mutChargesArr.push(ref.charges[0]!);
        return ref.charges[0]!;
      },
    });
    expect(() => assertBillConservation({ ...ref, charges: mutChargesArr })).toThrow(/不守恒/);

    // Batch 2.1.5 boundary checks:
    // (1) Exported stages, bases, and semanticOps constant tuples are frozen.
    expect(Object.isFrozen(costBasisModule.stages)).toBe(true);
    expect(Object.isFrozen(costBasisModule.bases)).toBe(true);
    expect(Object.isFrozen(costBasisModule.semanticOps)).toBe(true);

    // (2) Custom .call property on a getter function does not shadow actual getter evaluation.
    const makeShadowedGetterBill = () => {
      const charge = { ...ref.charges[0]! };
      const usGetter = Object.assign(() => ref.charges[0]!.us + 8000, {
        call: () => ref.charges[0]!.us,
      });
      Object.defineProperty(charge, "us", { enumerable: true, configurable: true, get: usGetter });
      return { ...ref, charges: [charge, ...ref.charges.slice(1)] };
    };
    expect(() => assertBillConservation(makeShadowedGetterBill())).toThrow(/不守恒/);
    expect(() =>
      replayOperators(dense, limits, [{ input: 16, output: 1, arrivalMs: 0 }], 1, {}, makeShadowedGetterBill),
    ).toThrow(/不守恒/);
    const shadowedBasis = { ...ref.basisUs };
    const basisGetter = Object.assign(() => ref.basisUs.sample + 5000, {
      call: () => ref.basisUs.sample,
    });
    Object.defineProperty(shadowedBasis, "sample", {
      enumerable: true,
      configurable: true,
      get: basisGetter,
    });
    expect(() => costBasisModule.assertBasisConservation(ref.ms, shadowedBasis)).toThrow(/不守恒/);

    // (3) Pre-traversal charges truncation and post-capture data-field mutation are rejected.
    const makePreTruncatedBill = () => {
      const charges = [...ref.charges, { ...ref.charges[0]!, us: 9000 }];
      const basisUs = { ...ref.basisUs };
      Object.defineProperty(basisUs, "sample", {
        enumerable: true,
        configurable: true,
        get() {
          charges.length = ref.charges.length;
          return ref.basisUs.sample;
        },
      });
      return { ...ref, basisUs, charges };
    };
    expect(() => assertBillConservation(makePreTruncatedBill())).toThrow(/不守恒/);
    expect(() =>
      replayOperators(dense, limits, [{ input: 16, output: 1, arrivalMs: 0 }], 1, {}, makePreTruncatedBill),
    ).toThrow(/不守恒/);

    const makePostMutatedDataBill = () => {
      const c0 = { ...ref.charges[0]! };
      Object.defineProperty(c0, "dims", {
        enumerable: true,
        configurable: true,
        get() {
          c0.us = ref.charges[0]!.us + 8000;
          return ref.charges[0]!.dims;
        },
      });
      return { ...ref, charges: [c0, ...ref.charges.slice(1)] };
    };
    expect(() => assertBillConservation(makePostMutatedDataBill())).toThrow(/不守恒/);

    // (4) Research callback hooks exclude clock from native fast path and validate smallInt8Proxy bounds.
    const w8Dense = evaluateDeployPlan({
      ...base,
      model: "Qwen3-8B",
      weightPrecision: "w8a8_dynamic",
      tpSize: 2,
    });
    expect(isNativeClock(operatorClock(w8Dense))).toBe(true);
    expect(isNativeClock(operatorClock(w8Dense, {}, () => 1))).toBe(false);
    expect(isNativeClock(operatorClock(w8Dense, {}, undefined, () => undefined))).toBe(false);
    const invalidProxyClock = operatorClock(w8Dense, {}, undefined, () => ({
      us: 1,
      source: 0,
      lower: 1,
      upper: Number.NaN,
      reason: "probe",
    }));
    expect(() => invalidProxyClock({ chunks: [], contexts: [16], logits: 1 }, 1)).toThrow();

    // Batch 2.1.6 boundary checks:
    // (1) P2-01: Accessor-returned composite subtrees (get charges(), get dims()) are pre-scanned immediately.
    const makeAccessorChargesTruncatedBill = () => {
      const backingCharges = [...ref.charges, { ...ref.charges[0]!, us: 9000 }];
      const basisUs = { ...ref.basisUs };
      Object.defineProperty(basisUs, "sample", {
        enumerable: true,
        configurable: true,
        get() {
          backingCharges.length = ref.charges.length;
          return ref.basisUs.sample;
        },
      });
      const out: Record<string, unknown> = {
        assumptions: ref.assumptions,
        ms: ref.ms,
        stageUs: ref.stageUs,
        basisUs,
      };
      Object.defineProperty(out, "charges", {
        enumerable: true,
        configurable: true,
        get() {
          return backingCharges;
        },
      });
      return out as unknown as typeof ref;
    };
    expect(() => assertBillConservation(makeAccessorChargesTruncatedBill())).toThrow(/不守恒/);
    expect(() => costBasisModule.snapshotCustomStepBill(makeAccessorChargesTruncatedBill())).toThrow(
      /不守恒/,
    );
    expect(() =>
      replayOperators(
        dense,
        limits,
        [{ input: 16, output: 1, arrivalMs: 0 }],
        1,
        {},
        makeAccessorChargesTruncatedBill,
      ),
    ).toThrow(/不守恒/);

    const makeAccessorDimsMutatedBill = () => {
      const backingDims = [2, 3];
      const c0: Record<string, unknown> = {
        stage: "head",
        semanticOp: "lm_head",
        operator: "lm_head",
        count: 1,
        rows: 1,
      };
      Object.defineProperty(c0, "dims", {
        enumerable: true,
        configurable: true,
        get() {
          return backingDims;
        },
      });
      Object.defineProperty(c0, "us", {
        enumerable: true,
        configurable: true,
        get() {
          backingDims[0] = 99;
          return 1000;
        },
      });
      c0.basis = "sample";
      return {
        assumptions: [],
        ms: 1,
        stageUs: {
          projection: 0,
          attention: 0,
          index: 0,
          state: 0,
          ffn: 0,
          experts: 0,
          norm: 0,
          communication: 0,
          head: 1000,
        },
        basisUs: { sample: 1000, interpolation: 0, proxy: 0, estimate: 0 },
        charges: [c0],
      } as unknown as typeof ref;
    };
    expect(() => assertBillConservation(makeAccessorDimsMutatedBill())).toThrow(/不守恒/);
    expect(() => costBasisModule.snapshotCustomStepBill(makeAccessorDimsMutatedBill())).toThrow(/不守恒/);
    expect(() =>
      replayOperators(
        dense,
        limits,
        [{ input: 16, output: 1, arrivalMs: 0 }],
        1,
        {},
        makeAccessorDimsMutatedBill,
      ),
    ).toThrow(/不守恒/);

    // (2) P2-02: Execution options are snapshotted once across validation, clock construction, replay, and fleet.
    const padPlanV34 = evaluateDeployPlan({
      ...base,
      model: "Qwen3-8B",
      weightPrecision: "bf16",
      tpSize: 2,
      cudagraphMode: "FULL_DECODE_ONLY",
      cudagraphCaptureSizes: [1, 2, 4, 8],
    });
    const padPlanV30 = evaluateDeployPlan({
      ...base,
      version: "v0.30.0",
      model: "Qwen3-8B",
      weightPrecision: "bf16",
      tpSize: 2,
    });
    let clockPadReads = 0;
    const singleClockMode = {
      get graphPadding() {
        return ++clockPadReads === 1;
      },
    };
    operatorClock(padPlanV34, singleClockMode);
    expect(clockPadReads).toBe(1);

    let v30PadReads = 0;
    const v30Mode = {
      get graphPadding() {
        return ++v30PadReads === 1;
      },
    };
    expect(() => operatorClock(padPlanV30, v30Mode)).toThrow(/v0\.34\.0/);
    expect(v30PadReads).toBe(1);

    let replayPadReads = 0;
    const singleReplayMode = {
      get graphPadding() {
        return ++replayPadReads === 1;
      },
    };
    const paddedReplay = replayOperators(
      padPlanV34,
      limitsFromPlan(padPlanV34),
      [
        { input: 16, output: 2, arrivalMs: 0 },
        { input: 16, output: 2, arrivalMs: 0 },
        { input: 16, output: 2, arrivalMs: 0 },
      ],
      3,
      singleReplayMode,
    );
    expect(replayPadReads).toBe(1);
    expect(paddedReplay.execution.graphPadding).toBe(true);
    expect(paddedReplay.graph).not.toBeNull();
    expect(paddedReplay.graph?.paddedSteps).toBeGreaterThan(0);

    let fleetPrequeueReads = 0;
    const singleFleetMode = {
      get prequeue() {
        fleetPrequeueReads++;
        return true;
      },
    };
    const fleetWithSingleMode = simulateFleet(
      dense,
      2,
      [
        { input: 16, output: 2, arrivalMs: 0 },
        { input: 16, output: 2, arrivalMs: 0 },
      ],
      2,
      singleFleetMode,
    );
    expect(fleetPrequeueReads).toBe(1);
    expect(fleetWithSingleMode.critical.execution.prequeue).toBe(true);

    // (3) P2-03: nativeClocks admits only default Execution without research callbacks.
    expect(isNativeClock(operatorClock(padPlanV34, {}))).toBe(true);
    expect(
      isNativeClock(
        operatorClock(padPlanV34, {
          useProxies: true,
          prequeue: false,
          graphPadding: false,
          reserveFullInput: true,
          flashComm1: false,
        }),
      ),
    ).toBe(true);
    expect(isNativeClock(operatorClock(padPlanV34, { useProxies: false }))).toBe(false);
    expect(isNativeClock(operatorClock(padPlanV34, { graphPadding: true }))).toBe(false);
    expect(isNativeClock(operatorClock(padPlanV34, { prequeue: true }))).toBe(false);
    expect(isNativeClock(operatorClock(padPlanV34, { reserveFullInput: false }))).toBe(false);

    // P2-03: Custom clock assumptions propagate from actually charged steps.
    const custom = replayOperators(
      dense,
      limits,
      [{ input: 16, output: 2, arrivalMs: 0 }],
      1,
      {},
      (b, a, g, m, u) => ({
        ...operatorClock(dense)(b, a, g, m, u),
        assumptions: ["custom-only"],
      }),
    );
    expect(custom.assumptions).toEqual(["custom-only"]);

    // P3-01: Returned Charge items and GraphDispatch cannot pollute subsequent cached lookups.
    const dpPlan = evaluateDeployPlan({
      ...base,
      model: "Qwen3-8B",
      weightPrecision: "bf16",
      tpSize: 2,
      cudagraphMode: "FULL_DECODE_ONLY",
      cudagraphCaptureSizes: [1, 2, 4, 8],
    });
    const cachedClock = operatorClock(dpPlan, { graphPadding: true });
    const decode3: Batch = { chunks: [], contexts: [128, 128, 128], logits: 3 };
    const first = cachedClock(decode3, 1);
    const baselineMs = first.ms;
    const baselineFirstUs = first.charges[0]!.us;
    expect(() => {
      first.charges[0]!.us += 1000;
    }).toThrow();
    expect(() => {
      first.graph!.executed = 999;
    }).toThrow();
    const second = cachedClock(decode3, 1);
    expect(second.ms).toBe(baselineMs);
    expect(second.charges[0]!.us).toBe(baselineFirstUs);
    expect(second.graph?.executed).toBe(4);
  });

  it("eliminates cross-DP peak contamination in ordinary EP AllToAll, conserves tensor_split/dummy rows, and keeps idle DP and service outputs clean", () => {
    const mkBatch = (n: number): Batch => ({
      chunks: [{ tokens: n, prefix: 64 }],
      contexts: [],
      logits: 1,
    });
    const mkPlan = (mode: "all2all" | "mc2" | "nonep") =>
      evaluateDeployPlan({
        ...base,
        model: "Qwen3.5-397B-A17B",
        tpSize: 4,
        dpSize: 2,
        enableEp: mode !== "nonep",
        weightPrecision: "w8a8_dynamic",
        cudagraphMode: "FULL_DECODE_ONLY",
        ...(mode === "all2all"
          ? { cudagraphCaptureSizes: [4], maxCudagraphCaptureSize: 4 }
          : { maxCudagraphCaptureSize: 64 }),
      });
    const a2a = operatorClock(mkPlan("all2all"));
    const mc2 = operatorClock(mkPlan("mc2"));
    const nonEp = operatorClock(mkPlan("nonep"));
    const opRows = (bill: ReturnType<typeof a2a>, sem: string) =>
      bill.charges.find((c) => c.semanticOp === sem)?.rows;
    const commRows = (bill: ReturnType<typeof a2a>, sem: string, ranks?: number) => [
      ...new Set(
        bill.charges
          .filter((c) => c.semanticOp === sem && (ranks === undefined || c.dims[0] === ranks))
          .map((c) => c.rows),
      ),
    ];

    // [1, 17] on TP4 DP2 (r=4096, k=10): Lane 0 pads 1 -> 4 ([1,1,1,1]), Lane 1 splits 17 -> [5,4,4,4], group executed = 21 -> routed = 26.25.
    const a2a1 = a2a(mkBatch(1), 2, 18, 17);
    const a2a17 = a2a(mkBatch(17), 2, 18, 17);
    expect([opRows(a2a1, "attention_core"), opRows(a2a1, "lm_head"), opRows(a2a1, "router_linear")]).toEqual([
      1, 1, 1,
    ]);
    expect([
      opRows(a2a1, "router_topk"),
      opRows(a2a1, "route_duplicate"),
      opRows(a2a1, "route_quant"),
      opRows(a2a1, "route_weighted_combine"),
    ]).toEqual([1, 1, 10, 1]);
    expect(opRows(a2a1, "expert_gate_up")).toBe(26.25);
    expect(opRows(a2a1, "route_local_reorder")).toBe(26.25);
    expect(commRows(a2a1, "collective_all_gather", 4)).toContain(8192);
    expect(commRows(a2a1, "collective_all_to_all", 8)).toEqual([105, 107520, 215040]);

    expect([
      opRows(a2a17, "router_topk"),
      opRows(a2a17, "route_duplicate"),
      opRows(a2a17, "route_quant"),
      opRows(a2a17, "route_weighted_combine"),
    ]).toEqual([5, 5, 50, 5]);
    expect(opRows(a2a17, "expert_gate_up")).toBe(26.25);
    expect(commRows(a2a17, "collective_all_gather", 4)).toContain(40960);
    expect(commRows(a2a17, "collective_all_to_all", 8)).toEqual([200, 204800, 409600]);

    // Contrast [1, 17] on MC2 (mc2Local = 5, masked expertRows = 18 -> routed = 22.5) and non-EP (DP padded 2*17 = 34 -> routed = 340).
    const mc21 = mc2(mkBatch(1), 2, 18, 17);
    expect([
      opRows(mc21, "router_topk"),
      opRows(mc21, "mc2_dispatch"),
      opRows(mc21, "expert_gate_up"),
    ]).toEqual([5, 5, 22.5]);
    expect(commRows(mc21, "collective_all_gather", 4)).toContain(40960);
    const nonEp1 = nonEp(mkBatch(1), 2, 18, 17);
    expect([
      opRows(nonEp1, "router_topk"),
      opRows(nonEp1, "route_init"),
      opRows(nonEp1, "expert_gate_up"),
    ]).toEqual([34, 34, 340]);
    expect(commRows(nonEp1, "collective_all_gather", 2)).toContain(139264);
    expect(commRows(nonEp1, "collective_all_reduce", 4)).toContain(8192);

    // [5, 8] on TP4 DP2: 5 -> [2,1,1,1] (sum 5), 8 -> [2,2,2,2] (sum 8), group executed = 13 (NOT 16!) -> routed = 16.25.
    const a2a5 = a2a(mkBatch(5), 2, 13, 8);
    expect([
      opRows(a2a5, "router_topk"),
      opRows(a2a5, "route_duplicate"),
      opRows(a2a5, "expert_gate_up"),
    ]).toEqual([2, 2, 16.25]);
    expect(commRows(a2a5, "collective_all_to_all", 8)).toEqual([80, 81920, 163840]);
    expect(commRows(a2a5, "collective_all_gather", 4)).toContain(16384);
    expect(opRows(mc2(mkBatch(5), 2, 13, 8), "expert_gate_up")).toBe(16.25);
    expect(opRows(nonEp(mkBatch(5), 2, 13, 8), "expert_gate_up")).toBe(160);

    // Idle DP lane (active = 1 on DP2) is NOT dummy-padded; dummy tokens never inflate requests, KV, or emitted tokens.
    const rawAll2AllPlan = mkPlan("all2all");
    const forcedAll2AllPlan = {
      ...rawAll2AllPlan,
      inputSummary: { ...rawAll2AllPlan.inputSummary, mc2TokensCapacity: 0 },
    };
    const forcedA2a = operatorClock(forcedAll2AllPlan);
    const singleActive = forcedA2a(mkBatch(1), 1);
    expect(singleActive.charges.some((c) => c.operator === "hcom_alltoallv_")).toBe(true);
    expect(opRows(singleActive, "expert_gate_up")).toBe(5);
    const simA2a = simulatePlan(forcedAll2AllPlan, [{ input: 2, output: 3, arrivalMs: 0 }], 1);
    const simMc2 = simulatePlan(mkPlan("mc2"), [{ input: 2, output: 3, arrivalMs: 0 }], 1);
    expect(simA2a.operatorTimes.some((c) => c.operator === "hcom_alltoallv_")).toBe(true);
    expect(simA2a.requests).toHaveLength(1);
    expect(simA2a.peakLaneBlocks).toBe(simMc2.peakLaneBlocks);
    expect((simA2a.outputPerSecond * simA2a.elapsedMs) / 1000).toBeCloseTo(3, 6);
  });

  it("models all three W4A8 expert execution paths with unfused GroupedMatmul roofline and no double input quant", () => {
    const basePlan = evaluateDeployPlan({
      ...base,
      model: "Qwen3.5-397B-A17B",
      tpSize: 16,
      dpSize: 1,
      enableEp: true,
      weightPrecision: "w4a8",
    });
    const withAct = (
      act: string,
      extra?: { numExperts?: number; moeIntermediate?: number; routedHidden?: number },
    ) => ({
      ...basePlan,
      spec: {
        ...basePlan.spec,
        layers: basePlan.spec.layers.map((l) =>
          l.mlp.kind === "moe" ? { ...l, mlp: { ...l.mlp, act, ...extra } } : l,
        ),
      },
    });
    const oneTok: Batch = { chunks: [], contexts: [256], logits: 1 };

    // Path 1 (silu -> grouped_matmul_swiglu_quant_v2): single fused gate/up+SwiGLU+quant estimate + GMM2.
    const p1 = operatorClock(withAct("silu"))(oneTok, 1);
    assertBillConservation(p1);
    const g1 = p1.charges.find((c) => c.semanticOp === "expert_gate_up")!;
    expect(g1).toMatchObject({
      operator: "grouped_matmul_swiglu_quant_v2",
      dims: [4096, 1024, 32],
      basis: "estimate",
      weightBytes: 0.5,
    });
    expect(g1.us / g1.count).toBeCloseTo(54.1055, 4);
    expect(p1.charges.some((c) => c.semanticOp === "expert_activation")).toBe(false);
    expect(p1.charges.some((c) => c.semanticOp === "expert_activation_quant")).toBe(false);
    expect(p1.charges.some((c) => c.stage === "experts" && c.semanticOp === "input_quant")).toBe(false);

    // Path 2 (situ -> GMM1 + dequant_situ_quant + GMM2): unfused GroupedMatmul floor (28.40 us, not 54.11 us) + single fused activation/quant estimate.
    const p2 = operatorClock(withAct("situ"))(oneTok, 1);
    assertBillConservation(p2);
    const g2 = p2.charges.find((c) => c.semanticOp === "expert_gate_up")!;
    expect(g2.dims).toEqual([4096, 2048, 32]);
    expect(g2.us / g2.count).toBeCloseTo(28.3984, 4);
    expect(p2.charges.find((c) => c.semanticOp === "expert_activation")).toMatchObject({
      operator: "dequant_situ_quant",
      basis: "estimate",
    });
    expect(p2.charges.some((c) => c.semanticOp === "expert_activation_quant")).toBe(false);
    const kimiShape = operatorClock(
      withAct("situ", { numExperts: 224, moeIntermediate: 3072, routedHidden: 3584 }),
    )({ chunks: [{ tokens: 3200, prefix: 0 }], contexts: [], logits: 1 }, 1);
    expect(kimiShape.charges.find((c) => c.semanticOp === "expert_gate_up")?.operator).toBe("GroupedMatmul");
    expect(kimiShape.charges.find((c) => c.semanticOp === "expert_down")?.operator).toBe("GroupedMatmul");

    // Path 3 (swigluoai -> unfused GMM1 + activation + intermediate DynamicQuant + GMM2) + W8A8 ND unfused 28.40 us floor.
    const p3 = operatorClock(withAct("swigluoai"))(oneTok, 1);
    assertBillConservation(p3);
    const g3 = p3.charges.find((c) => c.semanticOp === "expert_gate_up")!;
    expect(g3.dims).toEqual([4096, 2048, 32]);
    expect(g3.us / g3.count).toBeCloseTo(28.3984, 4);
    const w8Nd = operatorClock(
      evaluateDeployPlan({
        ...base,
        model: "Qwen3.5-397B-A17B",
        tpSize: 16,
        dpSize: 1,
        enableEp: true,
        weightPrecision: "w8a8_dynamic",
        weightNzMode: 0,
      }),
    )(oneTok, 1);
    const gW8Nd = w8Nd.charges.find((c) => c.semanticOp === "expert_gate_up")!;
    expect(gW8Nd.us / gW8Nd.count).toBeCloseTo(28.3984, 4);
    expect(p3.charges.find((c) => c.semanticOp === "expert_activation")).toMatchObject({
      operator: "swigluoai",
      basis: "estimate",
    });
    expect(p3.charges.find((c) => c.semanticOp === "expert_activation_quant")).toMatchObject({
      operator: "DynamicQuant",
      dims: [1024],
    });
    expect(p3.charges.some((c) => c.stage === "experts" && c.semanticOp === "input_quant")).toBe(false);
  });

  it("conserves global dummy-padded AllToAll rows for active >= 3, separates send/receive/effective bytes, and rejects invalid or ambiguous DP shapes", () => {
    const mkBatch = (n: number): Batch => ({ chunks: [{ tokens: n, prefix: 0 }], contexts: [], logits: 1 });
    const dp4Plan = evaluateDeployPlan({
      ...base,
      model: "Qwen3.5-397B-A17B",
      tpSize: 4,
      dpSize: 4,
      enableEp: true,
      weightPrecision: "w4a8",
      cudagraphMode: "FULL_DECODE_ONLY",
      cudagraphCaptureSizes: [4],
      maxCudagraphCaptureSize: 4,
    });
    const dp4Clock = operatorClock(dp4Plan);
    const flashClock = operatorClock(dp4Plan, { flashComm1: true });
    const routedOf = (bill: ReturnType<typeof dp4Clock>) =>
      bill.charges.find((c) => c.semanticOp === "expert_gate_up")?.rows;

    // [P1-01]: Active DP3 on DP4 (1 idle lane unpadded): [1, 8, 9] (21 -> 13.125) vs [4, 5, 9] (18 -> 11.25) do not alias on lane 9.
    for (const m of [1, 8, 9]) {
      expect(routedOf(dp4Clock(mkBatch(m), 3, 18, 9, false, 4, [1, 8, 9]))).toBe(13.125);
    }
    for (const m of [4, 5, 9]) {
      expect(routedOf(dp4Clock(mkBatch(m), 3, 18, 9, false, 4, [4, 5, 9]))).toBe(11.25);
    }
    expect(routedOf(dp4Clock(mkBatch(9), 3, 18, 9, false, 4, [1, 8, 9]))).toBe(13.125);

    // Active DP4: [1, 1, 7, 9] (24 -> uniform 15 across all 4 lanes!) vs [1, 4, 4, 9] (21 -> uniform 13.125 across all 4 lanes).
    expect([1, 1, 7, 9].map((m) => routedOf(dp4Clock(mkBatch(m), 4, 18, 9, false, 4, [1, 1, 7, 9])))).toEqual(
      [15, 15, 15, 15],
    );
    expect([1, 4, 4, 9].map((m) => routedOf(dp4Clock(mkBatch(m), 4, 18, 9, false, 4, [1, 4, 4, 9])))).toEqual(
      [13.125, 13.125, 13.125, 13.125],
    );

    // FlashComm1 uneven-DP non-regression: skips PrepareAndFinalizeWithAll2All dummy padding (18 -> 11.25) and final TP allGather.
    const fc9 = flashClock(mkBatch(9), 4, 18, 9, false, 4, [1, 1, 7, 9]);
    expect(routedOf(fc9)).toBe(11.25);

    // End-to-end scheduler (simulate / replayOperators) automatically supplies activeLaneRows = [9, 7, 1, 1] -> critical routed = 15.
    const replay = replayOperators(
      dp4Plan,
      limitsFromPlan(dp4Plan),
      [9, 7, 1, 1].map((input) => ({ arrivalMs: 0, input, output: 1 })),
      4,
    );
    expect(
      replay.phases.prefill.representative?.cost.charges.find((c) => c.semanticOp === "expert_gate_up")?.rows,
    ).toBe(15);

    // Ambiguous active >= 3 ordinary AllToAll without activeLaneRows and mismatched activeLaneRows are rejected.
    expect(() => dp4Clock(mkBatch(9), 3, 18, 9)).toThrow();
    expect(() => dp4Clock(mkBatch(9), 4, 18, 9)).toThrow();
    expect(() => dp4Clock(mkBatch(9), 4, 18, 9, false, 4, [1, 8, 9])).toThrow();
    expect(() => dp4Clock(mkBatch(2), 3, 18, 9, false, 4, [1, 8, 9])).toThrow();

    // Omitted maxLaneRows and activeLaneRows on active >= 3 rejects ambiguous peaks (including MC2 vs AllToAll threshold) while accepting uniquely constrained peaks.
    expect(routedOf(dp4Clock(mkBatch(5), 3, 16, 6, false, 4, [5, 5, 6]))).toBe(10);
    expect(routedOf(dp4Clock(mkBatch(5), 3, 16, 9, false, 4, [5, 2, 9]))).toBe(11.25);
    expect(routedOf(dp4Clock(mkBatch(5), 3, 16, 10, false, 4, [5, 1, 10]))).toBe(11.875);
    expect(() => dp4Clock(mkBatch(5), 3, 16)).toThrow(/无效调度批次/);

    const hasMc2 = (bill: ReturnType<typeof dp4Clock>) =>
      bill.charges.some((c) => c.semanticOp === "mc2_dispatch");
    expect(hasMc2(dp4Clock(mkBatch(3), 3, 9, 3, false, 4, [3, 3, 3]))).toBe(true);
    expect(routedOf(dp4Clock(mkBatch(3), 3, 9, 3, false, 4, [3, 3, 3]))).toBe(5.625);
    expect(hasMc2(dp4Clock(mkBatch(3), 3, 9, 5, false, 4, [3, 1, 5]))).toBe(false);
    expect(routedOf(dp4Clock(mkBatch(3), 3, 9, 5, false, 4, [3, 1, 5]))).toBe(8.125);
    expect(() => dp4Clock(mkBatch(3), 3, 9)).toThrow(/无效调度批次/);
    expect(() => dp4Clock(mkBatch(6), 3, 18)).toThrow(/无效调度批次/);
    expect(() => dp4Clock(mkBatch(1), 3)).toThrow(/无效调度批次/);
    expect(() => dp4Clock(mkBatch(6), 3, undefined, 6)).toThrow(/无效调度批次/);

    const dp4NonEpClock = operatorClock(
      evaluateDeployPlan({
        ...base,
        model: "Qwen3.6-35B-A3B",
        tpSize: 2,
        dpSize: 4,
        enableEp: false,
        weightPrecision: "w8a8_dynamic",
      }),
      { graphPadding: true },
    );
    expect(() => dp4NonEpClock(mkBatch(3), 3, 9)).toThrow(/无效调度批次/);

    expect(hasMc2(dp4Clock(mkBatch(5), 3, 7))).toBe(false);
    expect(routedOf(dp4Clock(mkBatch(5), 3, 7))).toBe(8.125);
    expect(hasMc2(dp4Clock(mkBatch(3), 3, 5))).toBe(true);
    expect(routedOf(dp4Clock(mkBatch(3), 3, 5))).toBe(3.125);
    expect(hasMc2(dp4Clock(mkBatch(1), 3, 3))).toBe(true);
    expect(routedOf(dp4Clock(mkBatch(1), 3, 3))).toBe(1.875);

    // [P2-02]: Unrealizable DP shapes (5,2,6,6), (2,2,12,6), (4,2,8,5), (4,3,15,5), (5,3,6,5) are rejected.
    for (const [self, act, tot, pk] of [
      [5, 2, 6, 6],
      [2, 2, 12, 6],
      [4, 2, 8, 5],
      [4, 3, 15, 5],
      [5, 3, 6, 5],
    ] as const) {
      expect(() => dp4Clock(mkBatch(self), act, tot, pk)).toThrow(/无效调度批次/);
    }

    // [P2-01]: Separate sendBytes, receiveBytes, and bottleneck effectiveBytes across all 8 EP ranks on TP4 DP2 [1, 17].
    const shards = [1, 1, 1, 1, 5, 4, 4, 4];
    const vols = shards.map((s) => allToAllTransferVolume(s, 26.25, 4096, 10, true));
    expect(vols[0]?.scale).toEqual({ sendBytes: 40, receiveBytes: 105, effectiveBytes: 105 });
    expect(vols[0]?.dispatch).toEqual({ sendBytes: 40960, receiveBytes: 107520, effectiveBytes: 107520 });
    expect(vols[0]?.combine).toEqual({ sendBytes: 215040, receiveBytes: 81920, effectiveBytes: 215040 });
    expect(vols[4]?.dispatch).toEqual({ sendBytes: 204800, receiveBytes: 107520, effectiveBytes: 204800 });
    expect(vols[4]?.combine).toEqual({ sendBytes: 215040, receiveBytes: 409600, effectiveBytes: 409600 });
    expect(vols.reduce((s, v) => s + v.scale!.sendBytes, 0)).toBe(
      vols.reduce((s, v) => s + v.scale!.receiveBytes, 0),
    );
    expect(vols.reduce((s, v) => s + v.dispatch.sendBytes, 0)).toBe(
      vols.reduce((s, v) => s + v.dispatch.receiveBytes, 0),
    );
    expect(vols.reduce((s, v) => s + v.combine.sendBytes, 0)).toBe(
      vols.reduce((s, v) => s + v.combine.receiveBytes, 0),
    );
  });
});
