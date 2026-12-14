import { expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { models } from "../../../sim/pareto/a3/planning";
import { runExperiment } from "./experiment";
import {
  historyConflict,
  historyConflictHeadline,
  historyConflictTitle,
  referenceSettings,
  replayReadiness,
  requirements,
  defaultLoad as w,
} from "./performance";
import { changePlan, solve, starter } from "./plan";

const m = getCatalogModel(models.qwen.id)!;

it("restores documented Qwen launch limits, clearing inherited allocation and speculative options", () => {
  const old = {
    ...starter(m),
    split: true,
    instanceCount: 7,
    visibleDevices: [2, 4],
    dpLocalSize: 1,
    enableSharedExpertDp: true,
    maxModelLen: 8192,
    autoMaxModelLen: "auto" as const,
    blockSize: 128,
    weightNzMode: 0 as const,
    activationDtype: "float16" as const,
    gpuMemoryUtilization: 0.75,
    useV2ModelRunner: false,
    dynamicEplb: true,
    hcclBuffsizeMiB: 4096,
    numSpecTokens: 3,
    speculativeConfig: { method: "mtp" },
  };
  const before = requirements(m, old, w, solve(m, old))!;
  expect(before.differences).toContain("最大序列长度");
  expect(before.differences).toContain("显存利用率");
  const s = changePlan(old, referenceSettings(m, w));
  expect(s).toMatchObject({
    maxModelLen: 262144,
    instanceCount: 1,
    weightNzMode: 1,
    split: false,
    enableEplb: true,
    numRedundantExperts: 16,
    maxNumBatchedTokens: 8192,
    maxNumSeqs: 64,
  });
  for (const k of [
    "autoMaxModelLen",
    "visibleDevices",
    "dpLocalSize",
    "enableSharedExpertDp",
    "dynamicEplb",
    "numSpecTokens",
    "speculativeConfig",
    "blockSize",
    "activationDtype",
    "hcclBuffsizeMiB",
    "useV2ModelRunner",
  ] as const)
    expect(s[k], k).toBeUndefined();
  const out = solve(m, s);
  expect(out.plans[0]!.inputSummary.maxModelLen).toBe(262144);
  expect(requirements(m, s, w, out)?.differences).toEqual([]);
  expect(out.commands[0]).toContain("--max-model-len 262144");
});
it("distinguishes all-card demand, active plan, packed replicas and per-instance isolation", () => {
  const s = starter(m);
  const r = requirements(m, s, w, solve(m, s))!;
  expect(r.reference?.best).toMatchObject({ nodes: 3, replicas: 5, activeCards: 20, concurrency: 16 });
  expect(r.rate).toBe(1280);
  expect(r.requiredPerCard).toBeCloseTo(1280 / 24);
  expect(r.activePerCard).toBe(320);
  expect(r.packedPerCard).toBeCloseTo(1280 / 24);
  const solo = requirements(m, s, { ...w, isolated: true }, solve(m, s, true))!;
  expect(solo.packedPerCard).toBeCloseTo(1280 / 12);
  expect(solo.reference?.best?.nodes).toBe(5);
  expect(requirements(m, s, { ...w, output: 1024 }, solve(m, s))?.reference?.rows).toEqual([]);
});
it("compares the current simulation only against a same-size historical run at the exact client cap", () => {
  const s = starter(m);
  const base = requirements(m, s, w, solve(m, s))!;
  expect(base.targetQps).toBe(5);
  expect(base.peer).toMatchObject({ concurrency: 8, first: 3634.15, next: 48.81, rate: 156.37 });
  expect(base.reference?.fixed?.best?.concurrency).toBe(2);
  expect(base.differences).toContain("图模式");
  for (const patch of [
    { instanceCount: 2 },
    { weightPrecision: "w8a8_dynamic" as const },
    { cardId: "a2-64g" as const },
    { tpSize: 8, dpSize: 1 },
    { numSpecTokens: 2 },
    { enableEp: false },
  ]) {
    const plan = changePlan(s, patch);
    expect(requirements(m, plan, w, solve(m, plan))?.peer).toBeNull();
  }
  for (const changed of [{ input: 4096 }, { concurrency: 7 }, { output: 128 }])
    expect(requirements(m, s, { ...w, ...changed }, solve(m, s))?.peer).toBeNull();
});
it("separates measured data from a mixed-version or other-device comparison and reports all input dimensions", () => {
  const s = changePlan(starter(m), { ...referenceSettings(m, w), cardId: "a2-64g", maxModelLen: 16384 });
  const r = requirements(m, s, w, solve(m, s))!;
  expect(r.differences).toEqual(expect.arrayContaining(["硬件", "最大序列长度"]));
  expect(r.reference?.rows).toHaveLength(7);
  expect(replayReadiness(m, w, solve(m, s)).error).toBeTruthy();
  expect(requirements(m, s, { ...w, first: NaN }, solve(m, s))).toBeNull();
});
it("separates resident, queued, ineligible and single-token requests before starting the worker", () => {
  const dense = getCatalogModel("qwen3-8b")!;
  const s = changePlan(starter(dense), { weightPrecision: "w8a8_dynamic", maxNumSeqs: 128 });
  const out = solve(dense, s);
  expect(replayReadiness(dense, w, out)).toMatchObject({ physicalCards: 1, queue: false, hasTPOT: true });
  const replay = runExperiment({ configuration: { m: dense, s, w } });
  expect(replay.info.cards).toBe(1);
  expect(replay.result).toMatchObject({ kind: "fleet-simulation" });
  expect(replayReadiness(dense, { ...w, concurrency: 128 }, out).note).toContain("KV 约可驻留");
  expect(replayReadiness(dense, { ...w, concurrency: NaN }, out).error).toBeTruthy();
  expect(replayReadiness(dense, { ...w, output: 1 }, out).hasTPOT).toBe(false);
});
it("requires both pools and the link to meet the same reserved arrival rate", () => {
  const s = changePlan(starter(m), {
    split: true,
    instanceCount: 2,
    decode: { ...starter(m).decode, instanceCount: 3 },
  });
  const out = solve(m, s);
  const r = requirements(m, s, w, out)!;
  expect(r.perPool?.inputRate).toBe(20480);
  expect(r.perPool?.outputRate).toBeCloseTo(1280 / 3);
  expect(r.perPool?.transferRateGiB).toBeCloseTo((r.perPool!.transferMiB * 5) / 1024);
});
it("can inspect a public curve without claiming the deployed revision was benchmarked", () => {
  const s = changePlan(starter(m), referenceSettings(m, w));
  const r = requirements(m, s, w, solve(m, s))!;
  expect(r.references[0]).toMatchObject({
    scope: "reference",
    observed: true,
    lengths: true,
    statistic: "p95",
    series: { id: "qwen-base-8k" },
  });
  expect(r.references[0]!.differences.map((v) => v.field)).toContain("插件提交");
  expect(r.references[0]!.unknown).toContain("权重提交");
  const renamed = { ...m, origin: { kind: "local" as const } };
  const local = requirements(renamed, s, w, solve(renamed, s))!;
  expect(local.references).toEqual([]);
  expect(local.reference).toBeNull();
  expect(referenceSettings(renamed, w)).toEqual({});
});
it("separates near-model references, other engines, unknown cards and mixed statistics", () => {
  const v4 = getCatalogModel("deepseek-v4-flash")!;
  const plan = starter(v4);
  const report = requirements(v4, plan, { ...w, output: 1024 }, solve(v4, plan))!;
  const rec = report.references[0]!;
  expect(rec.series.engine).toBe("xllm");
  expect(rec.differences.map((x) => x.field)).toEqual(
    expect.arrayContaining(["检查点", "推理框架", "时延口径"]),
  );
  const coder = getCatalogModel("qwen3-coder-30b-a3b-instruct")!;
  const s = changePlan(starter(coder), { weightPrecision: "w8a8_dynamic", tpSize: 4, enableEp: true });
  const out = solve(coder, s);
  const load = { ...w, input: 2048, output: 2048, concurrency: 32 };
  const r = requirements(coder, s, load, out)!;
  expect(r.references[0]!.series.id).toBe("coder-low");
  expect(r.references[0]!.unknown).toContain("物理卡数");
  expect(replayReadiness(coder, load, out).error).toBeUndefined();
  const two = changePlan(s, { instanceCount: 2 });
  expect(replayReadiness(coder, load, solve(coder, two))).toMatchObject({ physicalCards: 4 });
  expect(runExperiment({ configuration: { m: coder, s: two, w: load }, requests: 4 }).info.cards).toBe(4);
});

it("prefers a dated public run and labels family baselines as different checkpoints", () => {
  const m = getCatalogModel("deepseek-v4-flash-0731")!;
  const s = starter(m),
    v = requirements(m, s, w, solve(m, s))!.references;
  expect(v[0]!.series.model).toBe("DeepSeek-V4-Flash-0731");
  expect(v[0]!.differences.map((x) => x.field)).not.toContain("检查点");
  expect(new Set(v.map((r) => r.series.id)).size).toBe(v.length);
  for (const r of v.filter((x) => x.series.model === "DeepSeek-V4-Flash"))
    expect(r.differences.map((x) => x.field)).toContain("检查点");
});

it("reserves only the inter-pool prompt and placeholder on Prefill, and all tokens on Decode", () => {
  const model = getCatalogModel("qwen3-8b")!;
  const current = starter(model);
  const plan = {
    ...current,
    split: true,
    maxModelLen: 2048,
    decode: { ...current.decode, maxModelLen: 4096 },
  };
  const out = solve(model, plan);
  const fit = requirements(model, plan, { ...w, input: 2047, output: 1024 }, out)!;
  expect(fit.differences).not.toContain("最大序列长度");
  const blocked = requirements(model, plan, { ...w, input: 2048, output: 1 }, out)!;
  expect(blocked.differences).toContain("最大序列长度");
});

it("detects conservative joint-goodput shortfalls, distinguishes concurrency adjustment from extra cards, skips under-filled batches, and shares one comparability gate", () => {
  // P1-01: 5 replicas (20 cards) at C80 (5 x C16) meets latency & aggregate throughput (5.02 QPS >= 5),
  // while conservative joint-goodput lower bound is 4.3922 QPS < 5 (24 cards at 6 x C16 = C96 needed).
  const five = changePlan(starter(m), { ...referenceSettings(m, w), instanceCount: 5 });
  const c80 = { ...w, concurrency: 80 };
  const h80 = requirements(m, five, c80, solve(m, five, false))!.history!;
  expect(h80.latencyRisk).toBe(false);
  expect(h80.rateRisk).toBe(false);
  expect(h80.jointRisk).toBe(true);
  expect(h80.jointLowQps).toBeCloseTo(4.392175, 4);
  expect(h80.issue).toBe("joint-unproven");
  expect(h80.targets).toEqual({
    throughput: { cards: 20, replicas: 5, perReplica: 16, concurrency: 80 },
    joint: { cards: 24, replicas: 6, perReplica: 16, concurrency: 96 },
  });
  expect(historyConflict(h80, true)).toBe(h80);
  expect(historyConflictHeadline(h80)).not.toContain("需要更多资源");
  expect(historyConflictHeadline(h80)).toContain("保守");

  // P2-01: 1 replica (4 cards) at C8 for 0.6 QPS (required 0.75 QPS) fails C8 rate (0.6108 QPS),
  // whereas C16 on the same 4 cards satisfies both aggregate throughput and joint lower bound (0.8784 QPS).
  const one = changePlan(starter(m), referenceSettings(m, w));
  const lowQps = { ...w, concurrency: 8, qps: 0.6, reserve: 20 };
  const h8 = requirements(m, one, lowQps, solve(m, one, false))!.history!;
  expect(h8.rateRisk).toBe(true);
  expect(h8.issue).toBe("concurrency-adjustable");
  expect(historyConflict(h8, true)).toBe(h8);
  expect(historyConflictHeadline(h8)).not.toContain("需要更多资源");

  // P2-02: Under-filled batch (requests < concurrency) never reaches steady-state C32.
  const c32 = { ...w, concurrency: 32, qps: 0.1, reserve: 20 };
  const h32 = requirements(m, one, c32, solve(m, one, false))!.history!;
  expect(h32.latencyRisk).toBe(true);
  expect(historyConflict(h32, true, { requests: 1, concurrency: 32 })).toBeNull();
  expect(historyConflict(h32, true, { requests: 32, concurrency: 32 })).toBe(h32);

  // P3-01: Single comparability gate for peer and history.
  const solved = solve(m, one, false);
  const mismatchedPlacement = {
    ...solved,
    cards: 4,
    plans: [{ ...solved.plans[0]!, placement: { ...solved.plans[0]!.placement, cards: 8 } }],
  };
  const rMismatch = requirements(m, one, w, mismatchedPlacement)!;
  expect(rMismatch.history).toBeNull();
  expect(rMismatch.peer).toBeNull();
  const stringEp = { ...one, enableEp: "false" as unknown as boolean };
  const rEp = requirements(m, stringEp, w, solved)!;
  expect(rEp.history).toBeNull();
  expect(rEp.peer).toBeNull();

  // P2-03 residual: C16 and 5xC16=C80 at exact 5963.06 / 58.46 rounding tie must never claim latency passed.
  const c16Tie = {
    ...w,
    concurrency: 16,
    qps: 0.6,
    reserve: 20,
    first: 5963.06,
    next: 58.46,
    isolated: true,
    budget: 1,
  };
  const h16Tie = requirements(m, one, c16Tie, solve(m, one, true))!.history!;
  expect(h16Tie.undecided).toBe(true);
  expect(h16Tie.latencyConfirmed).toBe(false);
  expect(h16Tie.jointEvidence).toBe("below");
  expect(h16Tie.issue).toBe("joint-unproven");
  expect(historyConflict(h16Tie, true)).toBe(h16Tie);
  expect(historyConflictHeadline(h16Tie)).toContain("舍入边界");
  expect(historyConflictHeadline(h16Tie)).toContain("保守下界");
  expect(historyConflictHeadline(h16Tie)).not.toMatch(/时延.*满足/);

  const c80Tie = { ...w, concurrency: 80, first: 5963.06, next: 58.46 };
  const h80Tie = requirements(m, five, c80Tie, solve(m, five, false))!.history!;
  expect(h80Tie.undecided).toBe(true);
  expect(h80Tie.latencyConfirmed).toBe(false);
  expect(h80Tie.jointEvidence).toBe("below");
  expect(historyConflictHeadline(h80Tie)).toContain("舍入边界");
  expect(historyConflictHeadline(h80Tie)).not.toMatch(/时延.*满足/);

  // P2-06: C15 interpolated has jointLowQps === null -> must state joint bound is unavailable, never "below target".
  const c15Interp = { ...w, concurrency: 15, qps: 0.72, reserve: 20 };
  const h15 = requirements(m, one, c15Interp, solve(m, one, false))!.history!;
  expect(h15.latencyConfirmed).toBe(true);
  expect(h15.jointLowQps).toBeNull();
  expect(h15.jointEvidence).toBe("unavailable");
  expect(h15.issue).toBe("joint-unproven");
  expect(historyConflict(h15, true)).toBe(h15);
  expect(historyConflictHeadline(h15)).toContain("档间插值");
  expect(historyConflictHeadline(h15)).toContain("缺少");
  expect(historyConflictHeadline(h15)).not.toContain("下界低于目标");
  expect(historyConflictHeadline(h15)).not.toContain("下界不足");

  // P2-07: C1 at P95 1049.77 / 60 ms (0.03 QPS, 20% reserve -> 0.0375 required) has jointLowQps = 0.042802 > 0.0375 (meets),
  // while support === "unknown". Must keep rounding-boundary warning WITHOUT claiming joint lower bound is insufficient.
  const c1Base = { ...w, concurrency: 1, qps: 0.03, reserve: 20, next: 60, isolated: true, budget: 1 };
  const solvedIso = solve(m, one, true);
  const h1Miss = requirements(m, one, { ...c1Base, first: 1049.76 }, solvedIso)!.history!;
  expect(h1Miss.latencyRisk).toBe(true);
  expect(h1Miss.jointEvidence).toBe("meets");
  expect(h1Miss.jointRisk).toBe(false);

  const h1Tie = requirements(m, one, { ...c1Base, first: 1049.77 }, solvedIso)!.history!;
  expect(h1Tie.jointLowQps).toBeCloseTo(0.042802, 5);
  expect(h1Tie.jointEvidence).toBe("meets");
  expect(h1Tie.jointRisk).toBe(false);
  expect(h1Tie.latencyConfirmed).toBe(false);
  expect(h1Tie.latencyUndecided).toBe(true);
  expect(h1Tie.issue).toBe("latency-undecided");
  expect(historyConflict(h1Tie, true)).toBe(h1Tie);
  expect(historyConflictHeadline(h1Tie)).toContain("舍入边界");
  expect(historyConflictHeadline(h1Tie)).toContain("已覆盖");
  expect(historyConflictHeadline(h1Tie)).not.toContain("下界不足");
  expect(historyConflictHeadline(h1Tie)).not.toContain("下界低于目标");
  expect(historyConflictHeadline(h1Tie)).not.toMatch(/时延[^。]*满足/);
  expect(historyConflictTitle({ ...h1Tie, conflict: true })).toContain("舍入边界");
  expect(historyConflictTitle({ ...h1Tie, conflict: true })).not.toContain("缺少保守达标");

  const h1Pass = requirements(m, one, { ...c1Base, first: 1049.78 }, solvedIso)!.history!;
  expect(h1Pass.latencyConfirmed).toBe(true);
  expect(h1Pass.latencyUndecided).toBe(false);
  expect(h1Pass.jointEvidence).toBe("meets");
  expect(h1Pass.jointRisk).toBe(false);
  expect(h1Pass.issue).toBeNull();
  expect(historyConflict(h1Pass, true)).toBeNull();
});
