import { describe, expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { latencyWindow, scoreService } from "../../../sim/pareto/a3/serviceWindow";
import { candidateReplayTransfers } from "./browserExperiment";
import {
  type CandidateRun,
  canRescoreCandidateReplay,
  matchesCandidateReplayTask,
  replayCandidates,
  scoreCandidateReplay,
  validScoreCriteria,
} from "./candidateReplay";
import { runExperiment, type ScoreCriteria, type SimulationWorkload } from "./experiment";
import { defaultLoad } from "./performance";
import { starter } from "./plan";
import { runSearch } from "./search";

const m = getCatalogModel("qwen3-8b")!;
const s = starter(m);
const w = { ...defaultLoad, input: 512, output: 8, concurrency: 3 };
const configuration = { m, s, w };
const search = runSearch({ ...configuration, concurrent: w.concurrency, mode: "all", morePrecisions: false });
const mixed = search.rows.find((r) => !r.next.split)!;
const pd = search.rows.find((r) => r.next.split)!;
const multi = search.rows.find(
  (r) => r.next.split && r.next.instanceCount + r.next.decode.instanceCount > 2,
)!;
const rows = [mixed, pd, multi];
const trace = [
  { arrivalMs: 110, input: 64, output: 3 },
  { arrivalMs: 10, input: 8, output: 1 },
  { arrivalMs: 10, input: 512, output: 7 },
  { arrivalMs: 10, input: 256, output: 5 },
  { arrivalMs: 10, input: 128, output: 2 },
];
function run(overrides: Partial<CandidateRun> = {}) {
  return replayCandidates({ configuration, rows, ...overrides });
}
describe("fixed-workload comparison of search results", () => {
  it("matches independent runs for the current deployment and every fixed layout at each common bandwidth", () => {
    const before = JSON.stringify(rows);
    const progress: number[][] = [];
    const a = replayCandidates({ configuration, rows }, (done, total) => progress.push([done, total]));
    expect(progress).toEqual([
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ]);
    expect(a.coverage).toBe(3);
    expect(a.info).toMatchObject({ arrival: "burst", requests: 12, required: 5, inferred: true });
    expect(a.info.bands).toHaveLength(2);
    expect(a.info.bands[1]).toBe(2 * a.info.bands[0]!);
    for (const t of [a.current, ...a.rows]) {
      const next = t.position < 0 ? s : rows[t.position]!.next;
      expect(t.values).toHaveLength(next.split ? 2 : 1);
      for (const [i, v] of t.values.entries()) {
        const r = runExperiment({
          configuration: { ...configuration, s: next },
          requests: 12,
          ...(next.split ? { payloadGiBps: a.info.bands[i] } : {}),
        });
        const sim = r.mode === "pd" ? r.result.current : r.result;
        expect(v.score).toEqual(scoreService(latencyWindow(sim, false), w));
        expect(v.outputPerCard).toBeCloseTo(sim.outputPerSecond / r.info.cards, 9);
        expect(v.margin).toBeTruthy();
        if (next.split) expect(v).toMatchObject({ payloadGiBps: a.info.bands[i] });
      }
    }
    expect(JSON.stringify(rows)).toBe(before);
  });
  it("holds total concurrency fixed on a mixed-length trace and includes client delay", () => {
    const one = { ...configuration, w: { ...w, concurrency: 1, first: 1 } };
    const a = run({ configuration: one, jobs: trace, payloadGiBps: 1.5, overheadMs: 1 });
    expect(a.info).toMatchObject({
      arrival: "trace",
      requests: 5,
      required: null,
      inferred: false,
      bands: [1.5],
    });
    expect(a.coverage).toBe(3);
    for (const [i, x] of a.rows.entries()) {
      const r = runExperiment({
        configuration: { ...one, s: rows[i]!.next },
        jobs: trace,
        ...(x.mode === "pd" ? { payloadGiBps: 1.5, overheadMs: 1 } : {}),
      });
      const sim = r.mode === "pd" ? r.result.current : r.result;
      expect(x.values).toHaveLength(1);
      expect(x.values[0]).toMatchObject({
        score: scoreService(latencyWindow(sim, true), one.w),
        margin: null,
        passes: false,
      });
      expect(sim.requests.some((r) => r.clientWaitMs > 0)).toBe(true);
    }
  });
  it("does not infer unused throughput headroom from arrivals below saturation", () => {
    const a = run({ arrival: "target", requests: 4 });
    expect(a.info.required).toBeNull();
    for (const x of a.rows)
      for (const y of x.values) {
        expect(y.margin).toBeNull();
        expect(y.passes).toBe(y.score.pass === 4);
      }
  });
  it("isolates unsupported variants and stale metadata without losing the baseline", () => {
    const jobs = [{ input: 512, output: 9, arrivalMs: 0, cachedTokens: 256 }];
    const a = run({
      jobs,
      rows: [
        mixed,
        pd,
        { ...mixed, cards: mixed.cards + 1 },
        { ...mixed, next: { ...mixed.next, cardId: "910b-64g" as typeof s.cardId } },
      ],
    });
    expect(a.current.error).toBeNull();
    expect(a.coverage).toBe(1);
    expect(a.rows.map((r) => r.position)).toEqual([0, 1, 2, 3]);
    expect(a.rows[1]?.error).toContain("缓存");
    expect(a.rows[2]?.error).toContain("物理卡");
    expect(a.rows[3]?.error).toContain("硬件");
    expect(a.rows.slice(1).every((x) => !x.values.length)).toBe(true);
    expect(run({ overheadMs: 250 }).rows[1]?.error).toContain("开销");
    expect(run({ overheadMs: 250, payloadGiBps: 2 }).coverage).toBe(3);
  });
  it("rejects ambiguous inputs before running any deployment", () => {
    expect(() => run({ jobs: trace, arrival: "burst" })).toThrow(/轨迹/);
    expect(() => run({ requests: 0 })).toThrow(/请求数/);
    for (const payloadGiBps of [-1, 0, NaN, Infinity]) expect(() => run({ payloadGiBps })).toThrow(/带宽/);
    expect(() => run({ overheadMs: -1 })).toThrow(/开销/);
  });
});

it("uses one size-dependent profile instead of assigning a faster link to larger P/D payloads", () => {
  const transferProfile = "memfabric-get" as const;
  const t = run({ transferProfile });
  expect(t.info).toMatchObject({ inferred: false, bands: [], curve: "MemFabric · get" });
  expect(t.coverage).toBe(3);
  const p = runExperiment({ configuration: { m, s: pd.next, w }, requests: 12, transferProfile });
  if (p.mode !== "pd") throw Error("wrong mode");
  expect(t.rows[1]!.values[0]?.outputPerCard).toBeCloseTo(p.result.current.outputPerCard, 8);
  const over = run({ transferProfile, jobs: [{ input: 4096, output: 2, arrivalMs: 0 }] });
  expect(over.rows[1]?.error).toContain("Decode 上下文上限");
  const out = run({ transferProfile, jobs: [{ input: 64, output: 2, arrivalMs: 0 }] });
  expect(out.rows[1]?.error).toContain("范围");
  expect(out.rows[0]!.values).toHaveLength(1);
});

it("attaches clockAssumptions per evaluated mixed and P/D candidate without attributing them to other precisions or failed rows", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { UNBOUND_STATIC_W8A8_MOE_ASSUMPTION } = await import("../../../sim/pareto/a3/operatorClock");
  const { CandidateReplayPanel } = await import("./CandidateReplayPanel");
  const { TrafficProvider } = await import("./TrafficProvider");

  const qwenMoe = getCatalogModel("qwen3.5-35b-a3b")!;
  const baseMoe = {
    ...starter(qwenMoe),
    weightPrecision: "w8a8" as const,
    tpSize: 2,
    dpSize: 1,
    enableEp: false,
  };
  const load = { ...w, input: 64, output: 2, concurrency: 2, budget: 4 };
  const w8SingleSearch = runSearch({
    m: qwenMoe,
    s: baseMoe,
    w: load,
    concurrent: load.concurrency,
    mode: "single",
    morePrecisions: false,
  });
  const w8PdSearch = runSearch({
    m: qwenMoe,
    s: baseMoe,
    w: load,
    concurrent: load.concurrency,
    mode: "pd",
    morePrecisions: false,
  });
  const dynSearch = runSearch({
    m: qwenMoe,
    s: { ...baseMoe, weightPrecision: "w8a8_dynamic" as const },
    w: load,
    concurrent: load.concurrency,
    mode: "single",
    morePrecisions: false,
  });
  const w8Mixed = w8SingleSearch.rows[0]!;
  const w8Pd = w8PdSearch.rows[0]!;
  const dynMixed = dynSearch.rows[0]!;
  const broken = { ...w8Mixed, cards: w8Mixed.cards + 99 };

  const candidateRows = [w8Mixed, w8Pd, dynMixed, broken];
  const report = replayCandidates({
    configuration: { m: qwenMoe, s: baseMoe, w: load },
    rows: candidateRows,
    requests: 2,
    payloadGiBps: 4,
  });
  expect(report.info.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  expect(report.current.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  expect(report.rows[0]?.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  expect(report.rows[1]?.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  expect(report.rows[2]?.clockAssumptions).toEqual([]);
  expect(report.rows[3]?.clockAssumptions).toEqual([]);

  const html = renderToStaticMarkup(
    createElement(
      TrafficProvider,
      null,
      createElement(CandidateReplayPanel, {
        m: qwenMoe,
        s: baseMoe,
        w: load,
        rows: candidateRows,
        index: 0,
        pick: () => {},
        initialReport: report,
        children: null,
      }),
    ),
  );
  expect(html).toContain(UNBOUND_STATIC_W8A8_MOE_ASSUMPTION);
});

it("replays each candidate with its exact final scheduler configuration and guards fixed-scheduler replays", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { CandidateReplayPanel } = await import("./CandidateReplayPanel");
  const { TrafficProvider } = await import("./TrafficProvider");

  const tightBase = {
    ...s,
    maxModelLen: 4096,
    maxNumBatchedTokens: 2048,
    maxNumSeqs: 1,
    cudagraphMode: "FULL_DECODE_ONLY" as const,
  };
  const load = { ...w, input: 512, output: 16, concurrency: 4, budget: 2 };
  const jointRows = runSearch({
    m,
    s: tightBase,
    w: load,
    concurrent: load.concurrency,
    mode: "single",
    morePrecisions: false,
  }).rows;
  const fixedRows = runSearch({
    m,
    s: tightBase,
    w: load,
    concurrent: load.concurrency,
    mode: "single",
    morePrecisions: false,
    schedulerMode: "fixed",
  }).rows;

  const jointTp1 = jointRows.find((r) => r.next.tpSize === 1)!;
  const fixedTp1 = fixedRows.find((r) => r.next.tpSize === 1)!;
  expect(jointTp1.next.maxNumSeqs).toBe(256);
  expect(jointTp1.next.instanceCount).toBe(1);
  expect(fixedTp1.next.maxNumSeqs).toBe(1);
  expect(fixedTp1.next.instanceCount).toBe(4);

  const jointReplay = replayCandidates({
    configuration: { m, s: tightBase, w: load },
    rows: [jointTp1],
    requests: 8,
  });
  expect(jointReplay.current.schedulerChanges).toEqual([]);
  expect(jointReplay.rows[0]!.schedulerChanges.some((c) => c.key === "maxNumSeqs")).toBe(true);
  const directJoint = runExperiment({
    configuration: { m, s: jointTp1.next, w: load },
    requests: 8,
  });
  if (directJoint.mode !== "mixed") throw Error("expected mixed");
  expect(jointReplay.rows[0]!.values[0]!.outputPerSecond).toBeCloseTo(directJoint.result.outputPerSecond, 9);

  // If fixedTp1 is shrunk to 1 replica (`maxNumSeqs = 1` vs `jointTp1` `maxNumSeqs = 256`), simulation reflects the true scheduler cap.
  const oneReplicaFixed = {
    ...fixedTp1,
    cards: 1,
    nodes: 1,
    next: { ...fixedTp1.next, instanceCount: 1 },
  };
  const compareCaps = replayCandidates({
    configuration: { m, s: tightBase, w: load },
    rows: [oneReplicaFixed, jointTp1],
    requests: 8,
  });
  expect(compareCaps.rows[0]!.values[0]!.outputPerSecond).not.toBe(
    compareCaps.rows[1]!.values[0]!.outputPerSecond,
  );

  const panelHtml = renderToStaticMarkup(
    createElement(
      TrafficProvider,
      null,
      createElement(CandidateReplayPanel, {
        m,
        s: tightBase,
        w: load,
        rows: [jointTp1],
        index: 0,
        pick: () => {},
        initialReport: jointReplay,
        children: null,
      }),
    ),
  );
  expect(panelHtml).toContain("伴随调度改动");

  // Tampered scheduler params in fixed mode must be rejected per-row rather than silently replayed.
  const fixedGuard = replayCandidates({
    configuration: { m, s: tightBase, w: load },
    rows: [fixedTp1, jointTp1],
    requests: 8,
    schedulerMode: "fixed",
  });
  expect(fixedGuard.rows[0]!.error).toBeNull();
  expect(fixedGuard.rows[1]!.error).toContain("固定调度参数");

  // Colocated autoMaxModelLen resolved to a fixed numerical length replays P/D candidates cleanly in fixed mode.
  const autoBase = { ...tightBase, maxNumSeqs: 32, autoMaxModelLen: "auto" as const };
  const autoFixedRows = runSearch({
    m,
    s: autoBase,
    w: { ...load, budget: 3 },
    concurrent: load.concurrency,
    mode: "pd",
    morePrecisions: false,
    schedulerMode: "fixed",
  }).rows;
  expect(autoFixedRows.length).toBeGreaterThan(0);
  const autoPdRow = autoFixedRows[0]!;
  expect(autoPdRow.schedulerChanges).toEqual([]);
  const autoReplay = replayCandidates({
    configuration: { m, s: autoBase, w: { ...load, budget: 3 } },
    rows: [autoPdRow],
    requests: 4,
    payloadGiBps: 8,
    schedulerMode: "fixed",
  });
  expect(autoReplay.rows[0]!.error).toBeNull();

  // Per-field fixed-mode drift rejection across Prefill, Decode, inflight, shadowed capture limits, and asymmetric P/D -> colocated merges.
  const asymLoad = { ...load, input: 1024, output: 16, budget: 3 };
  const asymBase = {
    ...s,
    split: true,
    inflight: 1536,
    maxModelLen: 12288,
    maxNumBatchedTokens: 4096,
    maxNumSeqs: 40,
    cudagraphMode: "PIECEWISE" as const,
    maxCudagraphCaptureSize: 32,
    cudagraphCaptureSizes: [8, 16, 32],
    blockSize: 32,
    decode: {
      ...s.decode,
      maxModelLen: 20480,
      maxNumBatchedTokens: 2048,
      maxNumSeqs: 80,
      cudagraphMode: "FULL_DECODE_ONLY" as const,
      maxCudagraphCaptureSize: 64,
      cudagraphCaptureSizes: [8, 16, 32, 64],
      blockSize: 32,
    },
  };
  const validFixedPd = runSearch({
    m,
    s: asymBase,
    w: asymLoad,
    concurrent: asymLoad.concurrency,
    mode: "pd",
    morePrecisions: false,
    schedulerMode: "fixed",
  }).rows[0]!;
  expect(validFixedPd).toBeDefined();

  const colocBorrowingPrefill = {
    label: "coloc-from-prefill",
    cards: 1,
    nodes: 1,
    next: { ...asymBase, split: false, instanceCount: 1, tpSize: 1, dpSize: 1 },
  };
  const tamperedPlans = [
    { ...validFixedPd.next, inflight: 9999 },
    { ...validFixedPd.next, maxCudagraphCaptureSize: 64 },
    { ...validFixedPd.next, cudagraphCaptureSizes: [8, 16] },
    { ...validFixedPd.next, maxModelLen: 16384 },
    { ...validFixedPd.next, maxNumBatchedTokens: 8192 },
    { ...validFixedPd.next, maxNumSeqs: 64 },
    { ...validFixedPd.next, cudagraphMode: "NONE" as const },
    { ...validFixedPd.next, blockSize: 16 },
    { ...validFixedPd.next, decode: { ...validFixedPd.next.decode, maxModelLen: 16384 } },
    { ...validFixedPd.next, decode: { ...validFixedPd.next.decode, maxNumBatchedTokens: 4096 } },
    { ...validFixedPd.next, decode: { ...validFixedPd.next.decode, maxNumSeqs: 96 } },
    { ...validFixedPd.next, decode: { ...validFixedPd.next.decode, cudagraphMode: "PIECEWISE" as const } },
    { ...validFixedPd.next, decode: { ...validFixedPd.next.decode, maxCudagraphCaptureSize: 32 } },
    { ...validFixedPd.next, decode: { ...validFixedPd.next.decode, cudagraphCaptureSizes: [8, 16, 32] } },
    { ...validFixedPd.next, decode: { ...validFixedPd.next.decode, blockSize: 16 } },
  ].map((next, idx) => ({ ...validFixedPd, label: `drift-${idx}`, next }));
  expect(tamperedPlans).toHaveLength(15);

  const perFieldReplay = replayCandidates({
    configuration: { m, s: asymBase, w: asymLoad },
    rows: [validFixedPd, colocBorrowingPrefill, ...tamperedPlans],
    requests: 4,
    payloadGiBps: 8,
    schedulerMode: "fixed",
  });
  expect(perFieldReplay.rows[0]!.error).toBeNull();
  for (const rejectedRow of perFieldReplay.rows.slice(1)) {
    expect(rejectedRow.error).toContain("固定调度参数");
  }
});

it("accepts physical SimulationWorkload, transfers unique timing buffers, and matches direct replayCandidates runs via synchronous scoreCandidateReplay", () => {
  const physicalOnly: SimulationWorkload = {
    input: w.input,
    output: w.output,
    concurrency: w.concurrency,
    isolated: w.isolated,
  };

  // 1. Physical validation rules across colocated, paced target, fixed/profile P/D, and inferred-link P/D:
  const rawMixed = replayCandidates({
    configuration: { m, s, w: physicalOnly },
    rows: [mixed],
    requests: 6,
  });
  expect(rawMixed.coverage).toBe(1);
  expect(rawMixed.rows[0]!.values[0]!.profile.timings).toBeInstanceOf(Float64Array);

  expect(() =>
    replayCandidates({
      configuration: { m, s, w: physicalOnly },
      rows: [mixed],
      arrival: "target",
      requests: 6,
    }),
  ).toThrow(/服务负载/);
  const pacedMixed = replayCandidates({
    configuration: { m, s, w: { ...physicalOnly, qps: 4 } },
    rows: [mixed],
    arrival: "target",
    requests: 6,
  });
  expect(pacedMixed.coverage).toBe(1);

  // Fixed-link and transferProfile P/D do not require qps or reserve in burst mode:
  const rawFixedPd = replayCandidates({
    configuration: { m, s, w: physicalOnly },
    rows,
    requests: 6,
    payloadGiBps: 4,
  });
  expect(rawFixedPd.coverage).toBe(3);

  const rawProfilePd = replayCandidates({
    configuration: { m, s, w: physicalOnly },
    rows,
    requests: 6,
    transferProfile: "memfabric-get",
  });
  expect(rawProfilePd.coverage).toBe(3);

  // Inferred shared P/D link physically requires both qps and reserve, but NOT first/next/percentile/budget:
  expect(() =>
    replayCandidates({
      configuration: { m, s, w: { ...physicalOnly, qps: 4 } },
      rows,
      requests: 6,
    }),
  ).toThrow(/服务负载/);
  const rawInferredPd = replayCandidates({
    configuration: { m, s, w: { ...physicalOnly, qps: w.qps, reserve: w.reserve } },
    rows,
    requests: 6,
  });
  expect(rawInferredPd.coverage).toBe(3);

  // 2. Worker transferable ArrayBuffers clone cleanly and zero-copy detach originals:
  const transfers = candidateReplayTransfers(rawFixedPd);
  expect(transfers.length).toBe(4);
  const cloned = structuredClone(rawFixedPd, { transfer: transfers });
  expect(transfers.every((buf) => buf.byteLength === 0)).toBe(true);
  const savedTimings = [cloned.current, ...cloned.rows].flatMap((item) =>
    item.values.map((v) => v.profile.timings),
  );
  expect(savedTimings.every((arr) => arr.byteLength === 6 * 16)).toBe(true);

  // 3. Exact parity between synchronous scoreCandidateReplay(cloned, goals) and fresh replayCandidates:
  const goalMatrix: ScoreCriteria[] = [
    { first: 2000, next: 80, percentile: "P95", budget: 4, qps: 2, reserve: 10 },
    { first: 0.05, next: 80, percentile: "P95", budget: 4, qps: 2, reserve: 10 },
    { first: 2000, next: 0.05, percentile: "P50", budget: 1, qps: 50, reserve: 40 },
  ];
  for (const goals of goalMatrix) {
    const rescored = scoreCandidateReplay(cloned, goals);
    const direct = replayCandidates({
      configuration: { m, s, w: { ...w, ...goals } },
      rows,
      requests: 6,
      payloadGiBps: 4,
    });
    expect(rescored).toEqual(direct);
    const rescoredTimings = [rescored.current, ...rescored.rows].flatMap((item) =>
      item.values.map((v) => v.profile.timings),
    );
    rescoredTimings.forEach((arr, idx) => {
      expect(arr).toBe(savedTimings[idx]);
    });
  }

  // 4. Physical invariants & ScoreCriteria validation in scoreCandidateReplay:
  expect(() => scoreCandidateReplay(cloned, { ...w, first: 0 })).toThrow(/评分/);
  expect(() => scoreCandidateReplay(cloned, { ...w, reserve: 100 })).toThrow(/评分/);
  expect(() => scoreCandidateReplay(cloned, { ...w, budget: 0 })).toThrow(/评分/);

  const target01 = replayCandidates({
    configuration: { m, s, w: { ...w, input: 128, output: 4, concurrency: 2, qps: 0.1 } },
    rows: [mixed],
    arrival: "target",
    requests: 16,
  });
  expect(scoreCandidateReplay(target01, { ...w, qps: 0.1, reserve: 40, budget: 2 }).coverage).toBe(1);
  expect(() => scoreCandidateReplay(target01, { ...w, qps: 50 })).toThrow(/QPS/);

  expect(scoreCandidateReplay(rawInferredPd, { ...w, first: 500, budget: 2 }).coverage).toBe(3);
  expect(() => scoreCandidateReplay(rawInferredPd, { ...w, qps: w.qps + 1 })).toThrow(/带宽/);
  expect(() => scoreCandidateReplay(rawInferredPd, { ...w, reserve: w.reserve + 5 })).toThrow(/带宽/);

  // 5. [P2-C7-R2a] 1:1 boundary parity between replayCandidates, validScoreCriteria, canRescoreCandidateReplay, and scoreCandidateReplay:
  const validBoundaries: ScoreCriteria[] = [
    { first: 0.001, next: 0.001, qps: 0.001, budget: 1, reserve: 0, percentile: "P50" },
    { first: 1e7, next: 1e7, qps: 1e7, budget: 100000, reserve: 90, percentile: "P95" },
  ];
  for (const ok of validBoundaries) {
    expect(validScoreCriteria(ok)).toBe(true);
    expect(canRescoreCandidateReplay(cloned, ok)).toBe(true);
    expect(scoreCandidateReplay(cloned, ok).coverage).toBe(3);
  }
  const invalidBoundaries: Array<Partial<ScoreCriteria>> = [
    { first: 0.0001 },
    { next: 10000001 },
    { qps: 0.00001 },
    { qps: Number.MAX_VALUE },
    { budget: 100001 },
    { reserve: 91 },
    { reserve: -0.01 },
  ];
  for (const bad of invalidBoundaries) {
    const candidateGoals = { ...w, ...bad };
    expect(validScoreCriteria(candidateGoals)).toBe(false);
    expect(canRescoreCandidateReplay(cloned, candidateGoals)).toBe(false);
    expect(() => scoreCandidateReplay(cloned, candidateGoals)).toThrow(/评分/);
    expect(() =>
      replayCandidates({
        configuration: { m, s, w: candidateGoals },
        rows: [mixed],
        requests: 4,
      }),
    ).toThrow(/负载/);
  }

  // 6. [P2-C7-R2b] Canonical physicalCandidateTaskKey / matchesCandidateReplayTask verification:
  const baseRun: CandidateRun = {
    configuration: { m, s, w: physicalOnly },
    rows,
    requests: 6,
    payloadGiBps: 4,
  };
  expect(matchesCandidateReplayTask(cloned, baseRun)).toBe(true);
  expect(matchesCandidateReplayTask(cloned, { ...baseRun, rows: [pd, mixed, multi] })).toBe(false);
  expect(matchesCandidateReplayTask(cloned, { ...baseRun, rows: [mixed] })).toBe(false);
  expect(matchesCandidateReplayTask(cloned, { ...baseRun, schedulerMode: "fixed" })).toBe(false);
  expect(matchesCandidateReplayTask(cloned, { ...baseRun, payloadGiBps: 8 })).toBe(false);
  expect(
    matchesCandidateReplayTask(cloned, {
      ...baseRun,
      configuration: { m: { ...m, origin: { ...m.origin, kind: "estimate" } }, s, w: physicalOnly },
    }),
  ).toBe(false);
  const reorderedSourceModel = {
    ...m,
    source: Object.fromEntries(Object.entries(m.source).reverse()) as typeof m.source,
  };
  expect(
    matchesCandidateReplayTask(cloned, {
      ...baseRun,
      configuration: { m: reorderedSourceModel, s, w: physicalOnly },
    }),
  ).toBe(true);
});
