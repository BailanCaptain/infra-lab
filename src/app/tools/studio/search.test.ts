import { describe, expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { evaluateColocatedPhysics, evaluateDisaggregatedPdPhysics } from "../../../sim/pareto/latencyPhysics";
import { pack, unpack } from "./archive";
import { compareSnapshots } from "./compare";
import { benchmarkCommand, deploymentDigest, readMeasurement, reconcileSync } from "./measurement";
import { defaultLoad } from "./performance";
import { changePlan, solve, starter } from "./plan";
import {
  diffCandidateScheduler,
  formatSchedulerChanges,
  hasFixedSchedulerDrift,
  runSearch,
  type SearchInput,
} from "./search";

const m = getCatalogModel("qwen3-8b")!;
const s = starter(m);
const w = { ...defaultLoad, input: 128, output: 128, budget: 4 };
const input: SearchInput = { m, s, w, concurrent: 520, mode: "single", morePrecisions: false };
describe("deployment search", () => {
  it("caps each DP group by its scheduler and its own integer KV capacity", () => {
    const p = { ...s, dpSize: 2, maxNumSeqs: 5, maxModelLen: 512 };
    const opts = { concurrency: 5, cardsPerNode: 16, inputLen: 128, outputLen: 128 };
    const report = solve(m, p).plans[0]!;
    expect(evaluateColocatedPhysics({ ...opts, plan: report, replicaCount: 3 }).maxSupportedConcurrency).toBe(
      30,
    );
    const pd = solve(
      m,
      changePlan(p, {
        split: true,
        decode: { ...s.decode, dpSize: 2, instanceCount: 4, maxNumSeqs: 5, maxModelLen: 512 },
      }),
    ).pd!;
    expect(evaluateDisaggregatedPdPhysics({ ...opts, pdReport: pd }).maxSupportedConcurrency).toBe(40);
  });
  it("fits the minimum number of A3 replicas between one and a whole cluster", () => {
    const result = runSearch(input);
    const r = result.rows.find((x) => x.next.tpSize === 1 && x.next.dpSize === 1);
    expect(r).toBeDefined();
    expect(r!.next.instanceCount).toBe(3);
    expect(r!.cards).toBe(3);
    expect(r!.nodes).toBe(1);
    expect(r!.capacity).toBe(768);
    const budget = runSearch({ ...input, w: { ...w, budget: 2, isolated: true } });
    expect(budget.rows).toHaveLength(0);
  });
  it("checks returned candidates against the placement and scheduler of the applied plan", () => {
    const result = runSearch({ ...input, mode: "all", concurrent: 8 });
    expect(result.rows.some((r) => r.next.split)).toBe(true);
    expect(result.rows.some((r) => !r.next.split)).toBe(true);
    for (const row of result.rows) {
      const out = solve(m, row.next, w.isolated);
      expect(out.nodes).toBeLessThanOrEqual(4);
      expect(out.verdict).not.toBe("blocked");
      expect(row.nodes).toBe(out.nodes);
      expect(row.cards).toBe(out.cards);
      const d = out.plans.at(-1)!;
      const side = out.pd ? row.next.decode : row.next;
      expect(row.capacity).toBeLessThanOrEqual(side.instanceCount * side.dpSize * side.maxNumSeqs);
      expect(row.capacity).toBeGreaterThanOrEqual(8);
      if (out.pd) expect(row.next.inflight).toBeGreaterThan(0);
      expect(row.capacity).toBeLessThanOrEqual(
        side.instanceCount * side.dpSize * Math.floor(d.fourQuestions.q2Capacity.maxConcurrencyPoint),
      );
    }
  });
  it("refuses impossible budgets, empty settings and requests above the model limit", () => {
    expect(() => runSearch({ ...input, concurrent: 0 })).toThrow();
    expect(() => runSearch({ ...input, w: { ...w, output: m.spec.maxPosition } })).toThrow();
    const ds = getCatalogModel("deepseek-v3-mla")!;
    const result = runSearch({
      ...input,
      m: ds,
      s: { ...starter(ds), weightPrecision: "bf16", cardId: "a2-32g" },
      w: { ...w, budget: 1 },
    });
    expect(result.count).toBe(0);
    expect(result.reasons.length).toBeGreaterThan(0);
  });
});
it("compares the edited pool without erasing the other pool's parameters", () => {
  const p = changePlan(s, { split: true });
  const d = {
    ...p,
    decode: {
      ...p.decode,
      cardId: "a2-64g" as const,
      gpuMemoryUtilization: 0.9123,
      hcclBuffsizeMiB: 340,
      cudagraphMode: "NONE" as const,
    },
  };
  const diff = compareSnapshots({ m, s: p, w, out: solve(m, p) }, { m, s: d, w, out: solve(m, d) });
  expect(diff.find((g) => g.title === "混部 / Prefill")!.rows.some((r) => r.changed)).toBe(false);
  const side = diff.find((g) => g.title === "Decode")!.rows.filter((r) => r.changed);
  expect(side.map((r) => r.key)).toEqual(
    expect.arrayContaining(["硬件", "图模式", "显存利用率", "HCCL 缓冲 · MiB"]),
  );
  expect(side.find((r) => r.key === "显存利用率")?.after).toBe("91.23%");
});

describe("accompanying scheduler diffs and fixed-scheduler comparison mode", () => {
  it("reports exact colocated and P/D scheduler diffs in joint mode without fabricating unchanged knobs", () => {
    const load = { ...w, input: 8192, output: 256, budget: 3 };
    const base = {
      ...s,
      maxModelLen: 8448,
      maxNumBatchedTokens: 4096,
      maxNumSeqs: 64,
      cudagraphMode: "FULL_DECODE_ONLY" as const,
    };
    const jointSingle = runSearch({
      m,
      s: base,
      w: load,
      concurrent: 8,
      mode: "single",
      morePrecisions: false,
    });
    expect(jointSingle.schedulerMode).toBe("joint");
    const firstRow = jointSingle.rows[0]!;
    expect(firstRow).toBeDefined();
    expect(firstRow.schedulerChanges).toEqual([
      { scope: "mixed", key: "maxNumSeqs", label: "最大序列数", before: "64", after: "256" },
      { scope: "mixed", key: "maxNumBatchedTokens", label: "调度预算", before: "4096", after: "8192" },
    ]);
    expect(formatSchedulerChanges(firstRow.schedulerChanges)).toBe(
      "伴随调度改动：最大序列数 64 → 256 · 调度预算 4096 → 8192",
    );

    // When current plan already matches solver scheduler settings, zero diffs are emitted.
    const alreadyAligned = {
      ...base,
      maxNumBatchedTokens: 8192,
      maxNumSeqs: 256,
    };
    const alignedRow = runSearch({
      m,
      s: alreadyAligned,
      w: load,
      concurrent: 8,
      mode: "single",
      morePrecisions: false,
    }).rows[0]!;
    expect(alignedRow.schedulerChanges).toEqual([]);
    expect(formatSchedulerChanges(alignedRow.schedulerChanges)).toBe("");

    // P/D diffs distinguish Prefill vs Decode scheduler modifications cleanly.
    const pdBase = changePlan(base, {
      split: true,
      cudagraphMode: "PIECEWISE",
      maxNumSeqs: 32,
      maxNumBatchedTokens: 4096,
      decode: {
        ...base.decode,
        maxModelLen: 8448,
        maxNumSeqs: 48,
        maxNumBatchedTokens: 2048,
        cudagraphMode: "FULL_DECODE_ONLY",
      },
    });
    const pdRow = runSearch({
      m,
      s: pdBase,
      w: load,
      concurrent: 8,
      mode: "pd",
      morePrecisions: false,
    }).rows[0]!;
    expect(pdRow).toBeDefined();
    expect(formatSchedulerChanges(pdRow.schedulerChanges)).toContain("Prefill 最大序列数 32 → 64");
    expect(formatSchedulerChanges(pdRow.schedulerChanges)).toContain("Decode 最大序列数 48 → 256");
    expect(formatSchedulerChanges(pdRow.schedulerChanges)).toContain("调度预算 2048 → 1024");
  });

  it("locks both pools in fixed-scheduler mode, eliminates colocated merges of asymmetric P/D, and reconciles autoMaxModelLen, inflight, shadowed capture caps, and elimination counts", () => {
    const load = { ...w, input: 1024, output: 256, budget: 3 };
    const asymmetric = changePlan(s, {
      split: true,
      inflight: 1536,
      maxModelLen: 12288,
      maxNumBatchedTokens: 4096,
      maxNumSeqs: 40,
      cudagraphMode: "PIECEWISE",
      maxCudagraphCaptureSize: 32,
      cudagraphCaptureSizes: [8, 16, 32],
      blockSize: 32,
      decode: {
        ...s.decode,
        maxModelLen: 20480,
        maxNumBatchedTokens: 2048,
        maxNumSeqs: 80,
        cudagraphMode: "FULL_DECODE_ONLY",
        blockSize: 32,
      },
    });

    // Asymmetric P/D -> colocated plan using Prefill's knobs still mutates Decode's knobs and must never yield [].
    const colocWithPrefillKnobs = changePlan(asymmetric, { split: false });
    const decodeDroppedDiffs = diffCandidateScheduler(m, asymmetric, colocWithPrefillKnobs);
    expect(decodeDroppedDiffs.filter((c) => c.scope === "prefill")).toEqual([]);
    expect(decodeDroppedDiffs.filter((c) => c.scope === "decode").map((c) => c.key)).toEqual(
      expect.arrayContaining(["maxNumSeqs", "maxNumBatchedTokens", "maxModelLen", "cudagraphMode"]),
    );
    expect(hasFixedSchedulerDrift(m, asymmetric, colocWithPrefillKnobs, load.input)).toBe(true);

    // Joint search on asymmetric P/D discloses both Prefill & Decode changes on colocated candidates and preserves solver pInflightTokens (2048) on P/D candidates.
    const jointAsym = runSearch({
      m,
      s: asymmetric,
      w: load,
      concurrent: 8,
      mode: "all",
      morePrecisions: false,
      schedulerMode: "joint",
    });
    const jointColoc = jointAsym.rows.find((r) => !r.next.split)!;
    expect(jointColoc).toBeDefined();
    expect(jointColoc.schedulerChanges.some((c) => c.scope === "prefill")).toBe(true);
    expect(jointColoc.schedulerChanges.some((c) => c.scope === "decode")).toBe(true);
    const jointPd = jointAsym.rows.find((r) => r.next.split)!;
    expect(jointPd.next.inflight).toBe(2048);
    expect(formatSchedulerChanges(jointPd.schedulerChanges)).toContain("在途 tokens 1536 → 2048");

    // Fixed search on asymmetric P/D explicitly eliminates colocated candidates while preserving both P/D pools and inflight = 1536.
    const fixed = runSearch({
      m,
      s: asymmetric,
      w: load,
      concurrent: 8,
      mode: "all",
      morePrecisions: false,
      schedulerMode: "fixed",
    });
    expect(fixed.schedulerMode).toBe("fixed");
    expect(fixed.rows.some((r) => !r.next.split)).toBe(false);
    expect(fixed.rows.length).toBeGreaterThan(0);
    expect(fixed.reasons.some(([reason]) => reason.includes("混部"))).toBe(true);
    for (const row of fixed.rows) {
      expect(row.next.split).toBe(true);
      expect(row.schedulerChanges).toEqual([]);
      expect(hasFixedSchedulerDrift(m, asymmetric, row.next, load.input)).toBe(false);
      expect(row.next.inflight).toBe(1536);
      expect(row.next.maxModelLen).toBe(12288);
      expect(row.next.maxNumBatchedTokens).toBe(4096);
      expect(row.next.maxNumSeqs).toBe(40);
      expect(row.next.maxCudagraphCaptureSize).toBe(32);
      expect(row.next.cudagraphCaptureSizes).toEqual([8, 16, 32]);
      expect(row.next.blockSize).toBe(32);
      expect(row.next.decode.maxModelLen).toBe(20480);
      expect(row.next.decode.maxNumBatchedTokens).toBe(2048);
      expect(row.next.decode.maxNumSeqs).toBe(80);
      expect(row.next.decode.cudagraphMode).toBe("FULL_DECODE_ONLY");
      expect(row.next.decode.maxCudagraphCaptureSize).toBeUndefined();
      expect(row.next.decode.blockSize).toBe(32);
    }

    // Shadowed maxCudagraphCaptureSize change alongside identical cudagraphCaptureSizes is caught by both diff and fixed drift check.
    const fixedPdSample = fixed.rows[0]!.next;
    const shadowedCap = { ...fixedPdSample, maxCudagraphCaptureSize: 64 };
    expect(diffCandidateScheduler(m, asymmetric, shadowedCap)).toContainEqual({
      scope: "prefill",
      key: "maxCudagraphCaptureSize",
      label: "录图上限",
      before: "32",
      after: "64",
    });
    expect(hasFixedSchedulerDrift(m, asymmetric, shadowedCap, load.input)).toBe(true);

    const tamperedInflight = { ...fixedPdSample, inflight: 9999 };
    expect(diffCandidateScheduler(m, asymmetric, tamperedInflight)).toContainEqual({
      scope: "prefill",
      key: "inflight",
      label: "在途 tokens",
      before: "1536",
      after: "9999",
    });
    expect(hasFixedSchedulerDrift(m, asymmetric, tamperedInflight, load.input)).toBe(true);

    // Unified effective autoMaxModelLen across fixed search, diff, and drift check.
    const autoBase = { ...s, maxModelLen: 4096, autoMaxModelLen: "auto" as const };
    const effectiveAutoLen = solve(m, autoBase, load.isolated).plans[0]!.inputSummary.maxModelLen;
    const fixedAuto = runSearch({
      m,
      s: autoBase,
      w: load,
      concurrent: 8,
      mode: "all",
      morePrecisions: false,
      schedulerMode: "fixed",
    });
    expect(fixedAuto.rows.some((r) => !r.next.split)).toBe(true);
    expect(fixedAuto.rows.some((r) => r.next.split)).toBe(true);
    for (const row of fixedAuto.rows) {
      expect(row.schedulerChanges).toEqual([]);
      expect(hasFixedSchedulerDrift(m, autoBase, row.next, load.input, load.isolated)).toBe(false);
      const solved = solve(m, row.next, load.isolated);
      for (const p of solved.plans) expect(p.inputSummary.maxModelLen).toBe(effectiveAutoLen);
    }

    // Elimination count conservation across colocated & P/D cached pool failures.
    const tooShort = runSearch({
      m,
      s: { ...s, maxModelLen: 512 },
      w: load,
      concurrent: 4,
      mode: "all",
      morePrecisions: false,
      schedulerMode: "fixed",
    });
    expect(tooShort.count).toBe(0);
    expect(tooShort.poolEvaluated).toBeLessThan(tooShort.tested);
    expect(tooShort.solverEliminated + tooShort.rejected + tooShort.deduplicated + tooShort.count).toBe(
      tooShort.tested,
    );
    expect(tooShort.reasons.reduce((sum, [, n]) => sum + n, 0)).toBe(
      tooShort.solverEliminated + tooShort.rejected,
    );
    expect(tooShort.reasons.some(([reason]) => reason.includes("长度上限"))).toBe(true);
  });

  it("preserves persisted static step-sizing fields and benchmark deploymentDigest eligibility in fixed-scheduler mode while updating them in joint mode", async () => {
    const basePlan = starter(m);
    const benchLoad = { ...defaultLoad, input: 1024, output: 128, budget: 3, concurrency: 4 };
    const baseCfg = { m, s: basePlan, w: benchLoad };
    const { tag } = await benchmarkCommand(baseCfg, 4);
    const benchReport = readMeasurement(
      JSON.stringify({
        num_prompts: 4,
        completed: 4,
        failed: 0,
        max_concurrency: 4,
        request_rate: "inf",
        duration: 1,
        input_lens: [1024, 1024, 1024, 1024],
        output_lens: [128, 128, 128, 128],
        ttfts: [0.1, 0.12, 0.14, 0.15],
        latencies: [0.8, 0.85, 0.9, 0.95],
        start_times: [10, 10.01, 10.02, 10.03],
        total_input_tokens: 4096,
        total_output_tokens: 512,
        output_throughput: 512,
        infra_plan: tag,
        infra_cards: "1",
      }),
    );
    expect(reconcileSync(baseCfg, benchReport)).toMatchObject({
      tier: "matched",
      differences: [],
      canReplay: true,
      accuracyEligible: true,
      outputPerCard: 512,
    });

    const fixedRes = runSearch({
      m,
      s: basePlan,
      w: benchLoad,
      concurrent: benchLoad.concurrency,
      mode: "all",
      morePrecisions: false,
      schedulerMode: "fixed",
    });
    expect(fixedRes.rows.length).toBeGreaterThan(0);
    for (const row of fixedRes.rows) {
      expect(row.next.prefillTokens).toBe(512);
      expect(row.next.decodeBatchSize).toBe(16);
      expect(row.next.decodeContextLen).toBe(4096);
    }
    const tp1Row = fixedRes.rows.find(
      (r) => !r.next.split && r.next.tpSize === 1 && r.next.dpSize === 1 && r.next.instanceCount === 1,
    )!;
    expect(tp1Row).toBeDefined();
    expect(
      deploymentDigest({ m, s: tp1Row.next, w: benchLoad }, solve(m, tp1Row.next, benchLoad.isolated)),
    ).toBe(deploymentDigest(baseCfg, solve(m, basePlan, benchLoad.isolated)));
    expect(reconcileSync({ m, s: tp1Row.next, w: benchLoad }, benchReport)).toMatchObject({
      tier: "matched",
      differences: [],
      canReplay: true,
      accuracyEligible: true,
      outputPerCard: 512,
    });
    const reopened = unpack(pack({ m, s: tp1Row.next, w: benchLoad }, "fixed-tp1"));
    expect(reconcileSync(reopened, benchReport)).toMatchObject({
      tier: "matched",
      differences: [],
      canReplay: true,
      accuracyEligible: true,
      outputPerCard: 512,
    });

    const jointRes = runSearch({
      m,
      s: basePlan,
      w: benchLoad,
      concurrent: benchLoad.concurrency,
      mode: "single",
      morePrecisions: false,
      schedulerMode: "joint",
    });
    expect(jointRes.rows[0]!.next.prefillTokens).toBe(1024);
    expect(jointRes.rows[0]!.next.decodeContextLen).toBe(1088);
  });
});
