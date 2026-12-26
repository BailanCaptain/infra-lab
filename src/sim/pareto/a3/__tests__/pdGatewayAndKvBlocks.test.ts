import { beforeAll, describe, expect, it } from "vitest";
import type { Batch, Limits } from "../events";
import { ensureKernelsLoaded } from "../kernels";
import {
  type PdGatewayDecisionEvent,
  type PdGatewayPolicy,
  PdSourceLeaseTracker,
  type PullJob,
  scorePdGatewayCandidate,
  simulatePull,
} from "../pdEvents";
import {
  buildWorkbenchRunSummary,
  clonePlaybackIndexBundle,
  computePdGatewayRunMetrics,
  createPlayableSourceFromSummary,
  createWorkbenchWorkerEngine,
  findPdPeakHeldFrame,
  findPdShowcaseAnchors,
  findPdShowcaseFrame,
  findPdTransferShowcaseFrame,
  getOrBuildWorkbenchV2Ledger,
  KvBlockPool,
  type LaneKvBlockGridSnapshot,
  parseWorkbenchTrafficCsv,
  queryPlayableStageSnapshotV2,
  queryWorkbenchStageV2,
  runPdGatewayAbComparisonSync,
  runWorkbenchSimulationSync,
  type StageSnapshotV2,
  type WorkbenchSimulationRun,
} from "../workbenchTrace";

/* --------------------------------------------------------------------------
   Round 2 §10.1 minimal deterministic counter-example fixture
   -------------------------------------------------------------------------- */

const BLOCK_TOKENS = 4;
const fixtureLimits = (): Limits => ({
  dp: 1,
  cards: 1,
  blocks: 16,
  blockSize: BLOCK_TOKENS,
  maxLength: 4096,
  budget: 4096,
  maxSeqs: 1,
});
/** Prefill 1 ms per KV block in the chunk; each decode step 1 ms. */
const fixtureClock = (b: Batch) => ({
  ms: b.chunks.reduce((s, c) => s + Math.ceil(c.tokens / BLOCK_TOKENS), 0) + b.contexts.length,
});
// 61 prompt tokens -> 16 P blocks, (61 + 2 - 1) -> 16 D blocks; 5 -> 2 / 2 blocks.
const LONG = { input: 61, output: 2, prefillTokens: 61, payloadBytes: 16 } as const;
const SHORT = { input: 5, output: 2, prefillTokens: 5, payloadBytes: 2 } as const;

function fixtureJobs(pattern: readonly ("L" | "S")[], gapMs: number): PullJob[] {
  return pattern.map((k, i) => ({ arrivalMs: i * gapMs, ...(k === "L" ? LONG : SHORT) }));
}

function runFixture(
  pattern: readonly ("L" | "S")[],
  decodeInstances: number,
  policy: PdGatewayPolicy,
  gapMs = 10,
) {
  const decisions: PdGatewayDecisionEvent[] = [];
  const res = simulatePull(fixtureJobs(pattern, gapMs), {
    prefill: { instances: 2, limits: fixtureLimits(), clock: fixtureClock },
    decode: { instances: decodeInstances, limits: fixtureLimits(), clock: fixtureClock },
    clientConcurrency: pattern.length,
    // Each D instance pulls 1 ms per block (payloadBytes == blocks in this fixture).
    handoffMs: (bytes) => bytes,
    pdGateway: { policy, apiReplicas: 1 },
    observer: { onGatewayDecision: (d) => decisions.push(d) },
  });
  return { res, decisions };
}

const nearestRankP95 = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.ceil(0.95 * s.length) - 1]!;
};
const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const BASE_PATTERN = ["L", "S", "L", "S", "L", "S", "L", "S"] as const;

describe("V23 pluggable P/D gateway kernel (Round 2 §7 / §10)", () => {
  it("[V23-11] Motor score is recomputable: §7.3 table (8 vs 5) and zero KV ramp penalty when waiting = 0 at 90 %", () => {
    const p01 = scorePdGatewayCandidate({
      waiting: 2,
      running: 2,
      held: 1,
      usedBlocks: 336,
      capacityBlocks: 448,
    });
    const p02 = scorePdGatewayCandidate({
      waiting: 2,
      running: 3,
      held: 0,
      usedBlocks: 179.2,
      capacityBlocks: 448,
    });
    expect([p01.baseScore, p01.kvPenalty, p01.score]).toEqual([5, 3, 8]);
    expect([p02.baseScore, p02.kvPenalty, p02.score]).toEqual([5, 0, 5]);

    const idle90 = scorePdGatewayCandidate({
      waiting: 0,
      running: 3,
      held: 1,
      usedBlocks: 403.2,
      capacityBlocks: 448,
    });
    expect(idle90.kvUtilization).toBeCloseTo(0.9, 12);
    expect(idle90.kvPenalty).toBe(0);
    expect(idle90.score).toBe(4);
    // N_api only scales the inflight term.
    expect(
      scorePdGatewayCandidate({ waiting: 1, running: 1, held: 1, usedBlocks: 0, capacityBlocks: 16 }, 2)
        .baseScore,
    ).toBe(6);
  });

  it("[§10.2 2P1D] Proxy 64/8 blocks, P queue peak 2, held peak 18, TTFT mean 30 / P95 69, done 130 ms vs Motor 36/36, peak 1 / 16, 25.5 / 35, done 100 ms", () => {
    const proxy = runFixture(BASE_PATTERN, 1, "round-robin-proxy");
    const motor = runFixture(BASE_PATTERN, 1, "motor-kv-aware");
    const pRoute = (d: readonly PdGatewayDecisionEvent[]) =>
      d.filter((x) => x.pool === "P").map((x) => x.workerIndex);
    expect(pRoute(proxy.decisions)).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
    expect(pRoute(motor.decisions)).toEqual([0, 1, 1, 0, 0, 0, 1, 1]);

    const dispatchedBlocks = (d: readonly PdGatewayDecisionEvent[]) =>
      d
        .filter((x) => x.pool === "P")
        .reduce((acc, x) => {
          acc[x.workerIndex] = (acc[x.workerIndex] ?? 0) + x.demandBlocks;
          return acc;
        }, [] as number[]);
    expect(dispatchedBlocks(proxy.decisions)).toEqual([64, 8]);
    expect(dispatchedBlocks(motor.decisions)).toEqual([36, 36]);

    expect(proxy.res.gateway?.peakPrefillLocalQueue).toBe(2);
    expect(motor.res.gateway?.peakPrefillLocalQueue).toBe(1);
    expect(proxy.res.peakHeldBlocks).toBe(18);
    expect(motor.res.peakHeldBlocks).toBe(16);

    const ttft = (r: typeof proxy.res) => r.requests.map((q) => q.ttftMs);
    expect(mean(ttft(proxy.res))).toBeCloseTo(30, 9);
    expect(nearestRankP95(ttft(proxy.res))).toBe(69);
    expect(proxy.res.elapsedMs).toBe(130);
    expect(mean(ttft(motor.res))).toBeCloseTo(25.5, 9);
    expect(nearestRankP95(ttft(motor.res))).toBe(35);
    expect(motor.res.elapsedMs).toBe(100);
  });

  it("[§10.2 2P2D] Proxy 28 / 69 ms, done 130 ms vs Motor 24.75 / 33 ms, done 98 ms; same P route sequences", () => {
    const proxy = runFixture(BASE_PATTERN, 2, "round-robin-proxy");
    const motor = runFixture(BASE_PATTERN, 2, "motor-kv-aware");
    expect(proxy.decisions.filter((x) => x.pool === "P").map((x) => x.workerIndex)).toEqual([
      0, 1, 0, 1, 0, 1, 0, 1,
    ]);
    expect(motor.decisions.filter((x) => x.pool === "P").map((x) => x.workerIndex)).toEqual([
      0, 1, 1, 0, 0, 0, 1, 1,
    ]);
    // Proxy D cursor advances by kv_transfer_params order: #02 #01 #04 #03 #06 #08 #05 #07.
    expect(proxy.decisions.filter((x) => x.pool === "D").map((x) => x.reqId)).toEqual([
      1, 0, 3, 2, 5, 7, 4, 6,
    ]);
    expect(proxy.decisions.filter((x) => x.pool === "D").map((x) => x.workerIndex)).toEqual([
      0, 1, 0, 1, 0, 1, 0, 1,
    ]);

    const ttft = (r: typeof proxy.res) => r.requests.map((q) => q.ttftMs);
    expect(mean(ttft(proxy.res))).toBeCloseTo(28, 9);
    expect(nearestRankP95(ttft(proxy.res))).toBe(69);
    expect(proxy.res.elapsedMs).toBe(130);
    expect(mean(ttft(motor.res))).toBeCloseTo(24.75, 9);
    expect(nearestRankP95(ttft(motor.res))).toBe(33);
    expect(motor.res.elapsedMs).toBe(98);
  });

  it("[V23-10] Proxy fixed target: #03 waits on P01 until #01's ACK (32 ms) while #04 runs on idle P02 at 30 ms; Motor sends #03 to P02 at 20 ms", () => {
    const proxy = runFixture(BASE_PATTERN, 1, "round-robin-proxy");
    const motor = runFixture(BASE_PATTERN, 1, "motor-kv-aware");
    expect(proxy.res.requests[2]!.startMs).toBe(32);
    expect(proxy.res.requests[3]!.startMs).toBe(30);
    expect(motor.res.requests[2]!.startMs).toBe(20);
    // Routing happens once: every request receives exactly one P and one D decision.
    for (const run of [proxy, motor]) {
      for (const pool of ["P", "D"] as const) {
        const ids = run.decisions.filter((d) => d.pool === pool).map((d) => d.reqId);
        expect(new Set(ids).size).toBe(8);
        expect(ids).toHaveLength(8);
      }
      // Ordinals are zero-based independent cursors.
      expect(run.decisions.filter((d) => d.pool === "P").map((d) => d.ordinal)).toEqual([
        0, 1, 2, 3, 4, 5, 6, 7,
      ]);
      expect(run.decisions.filter((d) => d.pool === "D").map((d) => d.ordinal)).toEqual([
        0, 1, 2, 3, 4, 5, 6, 7,
      ]);
    }
    // The #04 decision at 30 ms explains Motor's choice: equal scores, tie broken by KV then stable id.
    const d4 = motor.decisions.find((d) => d.pool === "P" && d.reqId === 3)!;
    expect(d4.candidates.map((c) => [c.score, c.admissibleNow])).toEqual([
      [1, false],
      [1, false],
    ]);
    expect(d4.workerIndex).toBe(0);
  });

  it("[V23-12 & V23-14 & P2-09] 256 long/short permutations x 3 gaps [5,10,20]ms x 2 topologies (1D,2D) x 2 policies = 3,072 runs: locked exact counts, zero leaks, zero rejected ACKs, deterministic replays", () => {
    /**
     * P2-09 explicit reference-fixture specification locked for regression stability:
     * - Gaps: [5, 10, 20] ms, 8-request L/S permutations (256), 2P × {1D, 2D}
     * - Limits: dp=1, cards=1, blocks=16, blockSize=4, maxSeqs=1, budget=4096
     * - Service times: prefill = 1 ms/block, decode = 1 ms/step, per-D RDMA link = 1 ms/block
     * - Same-instant event priority: transfer-ack -> compute-complete -> gateway-arrival
     *   -> decode-drain -> decode-route (by reqId) -> prefill-drain -> prefill-route -> start-compute
     * - P95 quantile rule: nearest-rank `sorted[Math.ceil(0.95 * n) - 1]`
     */
    const ENUM_GAPS_MS = [5, 10, 20] as const;
    const ENUM_DECODE_INSTANCES = [1, 2] as const;
    let runs = 0;
    let motorWorseP95 = 0;
    let motorBetterP95 = 0;
    let motorHigherHeldPeak = 0;
    let motorLowerHeldPeak = 0;
    let comparisons = 0;
    for (let mask = 0; mask < 256; mask++) {
      const pattern = Array.from({ length: 8 }, (_, i) => ((mask >> i) & 1 ? "L" : "S") as "L" | "S");
      for (const gap of ENUM_GAPS_MS) {
        for (const dCount of ENUM_DECODE_INSTANCES) {
          const results = (["round-robin-proxy", "motor-kv-aware"] as const).map((policy) => {
            const { res, decisions } = runFixture(pattern, dCount, policy, gap);
            runs++;
            expect(res.requests).toHaveLength(8);
            expect(res.rejectedAckCount).toBe(0);
            for (const r of res.requests) {
              expect(r.startMs).toBeGreaterThanOrEqual(r.arrivalMs);
              expect(r.networkStartMs).toBeGreaterThanOrEqual(r.pEndMs);
              expect(r.firstMs).toBeGreaterThan(r.networkEndMs);
              expect(r.endMs).toBeGreaterThanOrEqual(r.firstMs);
            }
            expect(decisions).toHaveLength(16);
            return res;
          });
          comparisons++;
          const [proxy, motor] = results as [(typeof results)[0], (typeof results)[0]];
          const proxyP95 = nearestRankP95(proxy.requests.map((r) => r.ttftMs));
          const motorP95 = nearestRankP95(motor.requests.map((r) => r.ttftMs));
          if (motorP95 > proxyP95) motorWorseP95++;
          else if (motorP95 < proxyP95) motorBetterP95++;
          if (motor.peakHeldBlocks > proxy.peakHeldBlocks) motorHigherHeldPeak++;
          else if (motor.peakHeldBlocks < proxy.peakHeldBlocks) motorLowerHeldPeak++;
        }
      }
    }
    expect(runs).toBe(3072);
    expect(comparisons).toBe(1536);
    // Exact locked counts for this reference fixture specification (P2-09, never loose `> 0`)
    expect(motorWorseP95).toBe(143);
    expect(motorHigherHeldPeak).toBe(115);
    expect(motorLowerHeldPeak).toBe(26);
    expect(motorBetterP95).toBeGreaterThan(motorWorseP95);
    console.info(
      `[gateway-enumeration] ${comparisons} A/B pairs: Motor P95 worse=${motorWorseP95} better=${motorBetterP95}, held-peak higher=${motorHigherHeldPeak} lower=${motorLowerHeldPeak}`,
    );

    const again1 = runFixture(["L", "L", "S", "L", "S", "S", "L", "S"], 2, "motor-kv-aware", 5);
    const again2 = runFixture(["L", "L", "S", "L", "S", "S", "L", "S"], 2, "motor-kv-aware", 5);
    expect(JSON.stringify(again2.decisions)).toBe(JSON.stringify(again1.decisions));
    expect(JSON.stringify(again2.res.requests)).toBe(JSON.stringify(again1.res.requests));
  });

  it("[§8.4] invalid gateway config is rejected statically", () => {
    expect(() =>
      simulatePull(fixtureJobs(BASE_PATTERN, 10), {
        prefill: { instances: 2, limits: fixtureLimits(), clock: fixtureClock },
        decode: { instances: 1, limits: fixtureLimits(), clock: fixtureClock },
        clientConcurrency: 8,
        handoffMs: (bytes) => bytes,
        pdGateway: { policy: "motor-kv-aware", apiReplicas: 0 },
      }),
    ).toThrow("无效的 P/D 网关策略");
  });
});

describe("Deterministic addressable KvBlockPool (Round 2 §3.1, V23-07)", () => {
  it("allocates lowest free IDs, keeps addresses on growth, reuses freed holes, and rejects stale / duplicate ACKs", () => {
    const pool = new KvBlockPool(8);
    expect(pool.allocate(1, 3, 1, 7)).toEqual([0, 1, 2]);
    expect(pool.allocate(2, 2, 1, 8)).toEqual([3, 4]);
    expect(pool.allocate(1, 1, 1, 7)).toEqual([5]); // growth appends the lowest free ID
    expect(pool.blocksOf(1)).toEqual([0, 1, 2, 5]);

    expect(pool.release(2, { generation: 1, transferId: 99 })).toBeNull(); // wrong transferId
    expect(pool.release(2, { generation: 2, transferId: 8 })).toBeNull(); // stale generation
    expect(pool.rejectedReleases).toBe(2);
    expect(pool.release(2, { generation: 1, transferId: 8 })).toEqual([3, 4]);
    expect(pool.release(2, { generation: 1, transferId: 8 })).toBeNull(); // duplicate ACK
    expect(pool.rejectedReleases).toBe(3);
    expect(pool.freeBlocks).toBe(4);

    expect(pool.allocate(3, 3, 1, null)).toEqual([3, 4, 6]);
    expect(() => pool.allocate(4, 2, 1, null)).toThrow("KV 块池容量不足");
    expect(pool.shrink(1, 1)).toEqual([5]);
    expect(pool.blocksOf(1)).toEqual([0, 1, 2]);
  });
});

/* --------------------------------------------------------------------------
   GLM-5.2 36-request golden frames on the repository workload
   -------------------------------------------------------------------------- */

const PD_2P1D = {
  topology: "pd",
  maxModelLen: 8192,
  maxNumSeqs: 4,
  prefillInstances: 2,
  decodeInstances: 1,
  payloadGiBps: 20,
} as const;
const T_FIG3 = 3762.503887605005;

const gridOf = (snap: StageSnapshotV2, instanceId: string): LaneKvBlockGridSnapshot =>
  snap.kvBlockGrids.find((g) => g.instanceId === instanceId && g.laneIndex === 0)!;
const spanOf = (grid: LaneKvBlockGridSnapshot, reqId: number) =>
  grid.requestSpans.find((s) => s.reqId === reqId);

describe("GLM-5.2 addressable 448-block KV ledger golden frames (V23-02..V23-07)", () => {
  let mixedRun: WorkbenchSimulationRun;
  let pdLegacy: WorkbenchSimulationRun;

  beforeAll(async () => {
    await ensureKernelsLoaded();
    mixedRun = runWorkbenchSimulationSync({ overrides: { maxModelLen: 8192 } });
    pdLegacy = runWorkbenchSimulationSync({ overrides: PD_2P1D });
  }, 180_000);

  it("[V23-02 & V23-03] mixed t = 2.185 s: 97 used + 351 free = 448; #01 Decode 33, #02 8, #03 24, #04 4, #05 28 addressable blocks, replay-stable", () => {
    const snap = queryWorkbenchStageV2(mixedRun, 2185);
    const grid = gridOf(snap, "A01");
    expect(grid.capacityBlocks).toBe(448);
    expect(grid.usedBlocks).toBe(97);
    expect(grid.freeBlocks).toBe(351);
    expect(grid.usedBlocks).toBe(snap.resources[0]!.usedBlocks);
    expect(grid.blockOwnerBySlot.filter((o) => o >= 0)).toHaveLength(97);
    expect(grid.requestSpans.map((s) => [s.reqId, s.state, s.blockCount])).toEqual([
      [0, "decode", 33],
      [1, "prefill", 8],
      [2, "prefill", 24],
      [3, "prefill", 4],
      [4, "prefill", 28],
    ]);
    const span05 = spanOf(grid, 4)!;
    expect(span05.blockIds).toHaveLength(28);
    for (const id of span05.blockIds) {
      expect(grid.blockOwnerBySlot[id]).toBe(4);
      expect(grid.blockStateBySlot[id]).toBe("prefill");
    }
    // Admission order + lowest-free allocation => the five leases tile IDs 0..96 without gaps.
    expect([...grid.requestSpans.flatMap((s) => s.blockIds)].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 97 }, (_, i) => i),
    );

    // Pause / scrub / rewind never regenerates addresses.
    for (const t of [0, 30_000, 1_000, mixedRun.metrics.elapsedMs, 2_184.9])
      queryWorkbenchStageV2(mixedRun, t);
    expect(gridOf(queryWorkbenchStageV2(mixedRun, 2185), "A01")).toEqual(grid);
  });

  it("[V23-02] Decode growth appends lowest free IDs at real step times: every live lease is a stable prefix across time, and grids always equal the ResourceEvent ledger", () => {
    const ledger = getOrBuildWorkbenchV2Ledger(mixedRun);
    const moments = ledger.exactMomentsMs.filter((_, i) => i % 7 === 0);
    let prev: LaneKvBlockGridSnapshot | null = null;
    let grewChecks = 0;
    for (const t of moments) {
      const snap = queryWorkbenchStageV2(mixedRun, t);
      const grid = gridOf(snap, "A01");
      expect(grid.usedBlocks).toBe(snap.resources[0]!.usedBlocks);
      if (prev) {
        for (const span of grid.requestSpans) {
          const before = spanOf(prev, span.reqId);
          if (!before || before.generation !== span.generation) continue;
          expect(span.blockIds.slice(0, before.blockIds.length)).toEqual(before.blockIds);
          if (span.blockCount > before.blockCount) grewChecks++;
        }
      }
      prev = grid;
    }
    expect(grewChecks).toBeGreaterThan(0);
    // Preempted #24 re-admits under a new lease generation.
    expect(ledger.kvBlockAllocations.some((r) => r.reqId === 23 && r.generation >= 2)).toBe(true);
  });

  it("[V23-04 & V23-05 legacy-greedy golden fixture] 2P1D t = 3.763 s: P01 76 computing + 12 reserved + 50 held = 138 (P02 108, D01 74); #06 waits for D01 4/4 with 0 D blocks, idle link, 12 blocks pinned on P01", () => {
    expect(pdLegacy.pdPolicyProvenance).toBe("legacy-greedy");
    const snap = queryWorkbenchStageV2(pdLegacy, T_FIG3);
    const p01 = gridOf(snap, "P01");
    expect([p01.computingBlocks, p01.reservedBlocks, p01.heldBlocks, p01.usedBlocks, p01.freeBlocks]).toEqual(
      [76, 12, 50, 138, 310],
    );
    expect(p01.requestSpans.map((s) => [s.reqId, s.state, s.blockCount])).toEqual([
      [5, "held", 12],
      [7, "held", 6],
      [9, "held", 32],
      [11, "prefill", 24],
      [12, "prefill", 4],
      [13, "prefill", 48],
      [14, "reserved", 12],
    ]);
    expect(gridOf(snap, "P02").usedBlocks).toBe(108);
    expect(gridOf(snap, "D01").usedBlocks).toBe(74);
    expect(spanOf(gridOf(snap, "D01"), 5)).toBeUndefined();
    expect(snap.activeTransfer).toBeNull();
    expect(snap.pdGateway).toBeNull(); // legacy greedy baseline carries no gateway snapshot

    // #06 keeps the very same 12 IDs from PREFILL through the whole HELD wait (in-place, no reshuffle).
    const rv = getOrBuildWorkbenchV2Ledger(pdLegacy).pdReservations[5]!;
    const heldIds = spanOf(p01, 5)!.blockIds;
    const during = gridOf(queryWorkbenchStageV2(pdLegacy, (rv.prefillStartMs + rv.prefillEndMs) / 2), "P01");
    expect(spanOf(during, 5)!.state).toBe("prefill");
    expect(spanOf(during, 5)!.blockIds).toEqual(heldIds);
    for (let k = 0; k <= 8; k++) {
      const t = rv.prefillEndMs + ((rv.transferStartMs! - rv.prefillEndMs) * k) / 8 - (k === 8 ? 1e-6 : 0);
      const g = queryWorkbenchStageV2(pdLegacy, t);
      expect(spanOf(gridOf(g, "P01"), 5)).toMatchObject({ state: "held", blockIds: heldIds });
      expect(spanOf(gridOf(g, "D01"), 5)).toBeUndefined();
    }
  });

  it("[V23-06 & V23-07] D reserves receiving blocks before READ (same transferId), schedules 0 compute tokens while WAITING_FOR_REMOTE_KVS, and P releases only at the matching ACK", () => {
    const ledger = getOrBuildWorkbenchV2Ledger(pdLegacy);
    const rv = ledger.pdReservations[5]!;
    const tReserve = rv.targetReserveMs!;
    const tEnd = rv.transferEndMs!;
    expect(rv.transferStartMs).toBeGreaterThanOrEqual(tReserve);

    expect(spanOf(gridOf(queryWorkbenchStageV2(pdLegacy, tReserve - 1e-6), "D01"), 5)).toBeUndefined();
    const atReserve = queryWorkbenchStageV2(pdLegacy, tReserve);
    const dGridAtReserve = gridOf(atReserve, "D01");
    const dRecSpan = dGridAtReserve.requestSpans.find((s) => s.reqId === 5 && s.state === "receiving")!;
    const dGrowthSpan = dGridAtReserve.requestSpans.find((s) => s.reqId === 5 && s.state === "reserved")!;
    const pSpan = spanOf(gridOf(atReserve, "P01"), 5)!;
    expect(dRecSpan.state).toBe("receiving");
    expect(dRecSpan.blockCount).toBe(rv.sourceBlocks);
    expect(dGrowthSpan.state).toBe("reserved");
    expect(dGrowthSpan.blockCount).toBe(rv.targetBlocks - rv.sourceBlocks);
    expect(dRecSpan.blockCount + dGrowthSpan.blockCount).toBe(rv.targetBlocks);
    expect(pSpan.state).toBe("held");
    expect(dRecSpan.transferId).toBeDefined();
    expect(dRecSpan.transferId).toBe(pSpan.transferId);
    expect(dRecSpan.peerInstanceId).toBe("P01");
    expect(dRecSpan.peerBlockIds).toEqual(pSpan.blockIds);
    expect(pSpan.peerBlockIds).toEqual(dRecSpan.blockIds);
    const dAllIds = [...dRecSpan.blockIds, ...dGrowthSpan.blockIds];

    const d01 = ledger.channels.find((c) => c.lane.instanceId === "D01")!;
    for (const st of d01.steps) {
      if (st.startMs < tEnd && st.frameEndMs > rv.transferStartMs!) {
        expect(st.members.some((m) => m.reqId === 5)).toBe(false);
      }
    }

    const beforeAck = queryWorkbenchStageV2(pdLegacy, tEnd - 1e-6);
    expect(spanOf(gridOf(beforeAck, "P01"), 5)).toMatchObject({ state: "held", blockIds: pSpan.blockIds });
    expect(
      gridOf(beforeAck, "D01").requestSpans.find((s) => s.reqId === 5 && s.state === "receiving")!
        .receiveProgress01,
    ).toBeGreaterThan(0.99);
    const afterAck = queryWorkbenchStageV2(pdLegacy, tEnd);
    expect(spanOf(gridOf(afterAck, "P01"), 5)).toBeUndefined();
    expect(spanOf(gridOf(afterAck, "D01"), 5)).toMatchObject({ state: "decode", blockIds: dAllIds });
    const pRecord = ledger.kvBlockAllocations.find(
      (r) => r.reqId === 5 && ledger.channels[r.flatLaneIndex]!.lane.instanceId === "P01",
    )!;
    expect(pRecord.freeMs).toBe(tEnd);
    expect(pRecord.transferId).toBe(dRecSpan.transferId);

    const terminal = queryWorkbenchStageV2(pdLegacy, pdLegacy.metrics.elapsedMs + 1);
    for (const g of terminal.kvBlockGrids)
      expect([g.usedBlocks, g.freeBlocks]).toEqual([0, g.capacityBlocks]);
  });
});

describe("GLM-5.2 36-request 2P1D gateway A/B: independent Proxy vs Motor re-simulation (V23-10..V23-14)", () => {
  let legacy: WorkbenchSimulationRun;
  let proxyRun: WorkbenchSimulationRun;
  let motorRun: WorkbenchSimulationRun;
  let report: ReturnType<typeof runPdGatewayAbComparisonSync>["report"];

  beforeAll(async () => {
    await ensureKernelsLoaded();
    legacy = runWorkbenchSimulationSync({ overrides: PD_2P1D });
    const ab = runPdGatewayAbComparisonSync({ overrides: PD_2P1D });
    proxyRun = ab.proxyRun;
    motorRun = ab.motorRun;
    report = ab.report;
  }, 180_000);

  it("routes once per request with independent cursors, conserves every lane at the end, and reports the data facts", () => {
    const pDecisions = proxyRun._internal.pdGatewayDecisions!.filter((d) => d.phase === "prefill");
    expect(pDecisions).toHaveLength(36);
    pDecisions.forEach((d, i) => {
      expect(d.ordinal).toBe(i);
      expect(d.selectedInstanceId).toBe(i % 2 === 0 ? "P01" : "P02");
    });
    expect(motorRun._internal.pdGatewayDecisions!.filter((d) => d.phase === "decode")).toHaveLength(36);
    expect(report.a.policy).toBe("round-robin-proxy");
    expect(report.b.policy).toBe("motor-kv-aware");
    expect(report.sharedTimeScaleMs).toBe(Math.max(report.a.makespanMs, report.b.makespanMs));

    for (const run of [proxyRun, motorRun]) {
      const end = queryWorkbenchStageV2(run, run.metrics.elapsedMs + 1);
      for (const g of end.kvBlockGrids) expect(g.usedBlocks).toBe(0);
      expect(end.pdGateway?.activeTransfers).toHaveLength(0);
    }

    const legacyMetrics = computePdGatewayRunMetrics(legacy);
    const at = (run: WorkbenchSimulationRun) => {
      const s = queryWorkbenchStageV2(run, T_FIG3);
      return ["P01", "P02", "D01"].map((id) => gridOf(s, id).usedBlocks);
    };
    expect(at(legacy)).toEqual([138, 108, 74]);
    const facts = {
      legacy: { usedAtFig3: at(legacy), ...pick(legacyMetrics) },
      proxy: { usedAtFig3: at(proxyRun), ...pick(report.a) },
      motor: { usedAtFig3: at(motorRun), ...pick(report.b) },
      firstRouteDivergence: report.firstRouteDivergence,
    };
    console.info(`[gateway-ab GLM-5.2 2P1D] ${JSON.stringify(facts)}`);
  });

  it("[Zone B] gateway snapshot exposes candidates, ordinals, protocol ports and active RDMA transfers with block mappings", () => {
    const rv = getOrBuildWorkbenchV2Ledger(proxyRun).pdReservations.find(
      (x) => x.transferEndMs! - x.transferStartMs! > 1,
    )!;
    const tMid = (rv.transferStartMs! + rv.transferEndMs!) / 2;
    const snap = queryWorkbenchStageV2(proxyRun, tMid);
    const gw = snap.pdGateway!;
    expect(gw.config).toEqual({ policy: "round-robin-proxy", apiReplicas: 1 });
    expect(gw.prefillCandidates.map((c) => c.instanceId)).toEqual(["P01", "P02"]);
    expect(gw.decodeCandidates.map((c) => c.instanceId)).toEqual(["D01"]);
    expect(gw.prefillOrdinal).toBe(proxyRun.requests.filter((r) => r.arrivalMs <= tMid).length);
    const xfer = gw.activeTransfers.find((x) => x.reqId === rv.reqId)!;
    expect(xfer.phase).toBe("reading");
    expect(xfer.effectiveGiBps).toBe(20);
    expect(xfer.progress01).toBeGreaterThan(0);
    expect(xfer.progress01).toBeLessThan(1);
    expect(xfer.sourceBlockIds).toHaveLength(rv.sourceBlocks);
    expect(xfer.destinationBlockIds).toHaveLength(rv.targetBlocks);
    for (const id of gw.dispatchingToPReqIds) expect(snap.requestPhases[id]).toBe("ingress-waiting");
    for (const id of gw.waitingDecodeAdmissionReqIds) expect(snap.requestPhases[id]).toBe("waiting-handoff");
    expect([...gw.paramsReturnedReqIds].sort((a, b) => a - b)).toEqual(
      [...gw.waitingDecodeAdmissionReqIds].sort((a, b) => a - b),
    );
    for (const c of gw.prefillCandidates) {
      const score = scorePdGatewayCandidate(c);
      expect(c.score).toBe(score.score);
    }

    // Worker summary + Transferable bundle path reproduces the identical snapshot (incl. gateway + grids).
    const ledger = getOrBuildWorkbenchV2Ledger(proxyRun);
    const playable = createPlayableSourceFromSummary(
      buildWorkbenchRunSummary(ledger),
      clonePlaybackIndexBundle(ledger.bundle),
      (lane, step) => ledger.compileLaneStepClock(lane, step),
    );
    const fromBundle = queryPlayableStageSnapshotV2(playable, {
      clockMs: tMid,
      observation: { scope: "global", reqId: null, instanceId: null, lane: null },
      windowMs: 320,
      previousClockMs: null,
    });
    expect(fromBundle).toEqual(snap);
  });

  it("[V23-13] Worker `gateway-ab` command freezes the config and returns the same independent A/B report", async () => {
    const engine = createWorkbenchWorkerEngine();
    const { response } = await engine.execute({
      requestId: 7,
      command: {
        kind: "gateway-ab",
        identity: {
          schemaVersion: 2,
          sessionId: "gw",
          runId: "run:gw",
          revision: 1,
          effectiveInputKey: "eff:gw",
          modelKey: "",
          workloadKey: "",
          scriptKey: "",
          ruleVersion: "",
          kernelVersion: "",
        },
        input: { overrides: PD_2P1D },
        acceptRisk: false,
      },
    });
    expect(response.ok && response.kind === "gateway-ab").toBe(true);
    if (!response.ok || response.kind !== "gateway-ab") throw new Error("expected gateway-ab report");
    expect(response.report).toEqual(report);
  });

  it("produces deterministic gated-hold and mid-transfer showcase frames for both Proxy and Motor with strict block/corridor invariants", () => {
    const proxyHold = findPdShowcaseFrame(proxyRun)!;
    const proxyXfer = findPdTransferShowcaseFrame(proxyRun)!;
    expect(proxyHold).toMatchObject({
      blockedReqId: 16,
      blockedSourceInstanceId: "P01",
      blockedSourceBlockIds: [24, 25, 26, 27, 28, 29],
      gateInstanceId: "D01",
      gateReason: "seq",
      gateReasons: ["seq"],
      totalHeldBlocks: 414,
      heldBlocksByInstance: { P01: 192, P02: 222 },
      usedByInstance: { P01: 192, P02: 222, D01: 67 },
      earliestReleaseReqId: 10,
    });
    expect(proxyHold.tMs).toBeCloseTo(13668.967055, 5);
    expect(proxyHold.earliestReleaseInMs).toBeCloseTo(1.820722, 5);
    expect(proxyHold.waitingOrder).toEqual([
      16, 17, 19, 21, 23, 18, 20, 25, 27, 29, 22, 24, 31, 33, 26, 28, 30, 32, 35, 34,
    ]);

    expect(proxyXfer).toMatchObject({
      reqId: 16,
      transferId: 17,
      sourceInstanceId: "P01",
      targetInstanceId: "D01",
      sourceBlocks: 6,
      targetBlocks: 7,
      sourceBlockIds: [24, 25, 26, 27, 28, 29],
      destinationBlockIds: [30, 31, 32, 33, 34, 35, 36],
      progress01: 0.5,
      effectiveGiBps: 20,
      payloadBytes: 73138176,
      heldBlocksByInstance: { P01: 192, P02: 222 },
      usedByInstance: { P01: 192, P02: 222, D01: 64 },
    });
    expect(proxyXfer.tMs).toBeCloseTo(13672.490658, 5);

    const motorHold = findPdShowcaseFrame(motorRun)!;
    const motorXfer = findPdTransferShowcaseFrame(motorRun)!;
    expect(motorHold).toMatchObject({
      blockedReqId: 23,
      blockedSourceInstanceId: "P02",
      blockedSourceBlockIds: [142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153],
      gateInstanceId: "D01",
      gateReason: "seq",
      gateReasons: ["seq"],
      totalHeldBlocks: 460,
      heldBlocksByInstance: { P01: 286, P02: 174 },
      usedByInstance: { P01: 286, P02: 174, D01: 28 },
      earliestReleaseReqId: 16,
    });
    expect(motorHold.tMs).toBeCloseTo(14745.485713, 5);
    expect(motorHold.earliestReleaseInMs).toBeCloseTo(1253.275934, 5);
    expect(motorHold.waitingOrder).toEqual([
      23, 25, 13, 15, 17, 27, 29, 18, 20, 31, 33, 22, 24, 35, 26, 28, 30, 32, 34,
    ]);

    expect(motorXfer).toMatchObject({
      reqId: 23,
      transferId: 18,
      sourceInstanceId: "P02",
      targetInstanceId: "D01",
      sourceBlocks: 12,
      targetBlocks: 13,
      sourceBlockIds: [142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153],
      destinationBlockIds: [0, 1, 2, 3, 4, 5, 6, 26, 27, 28, 29, 30, 33],
      progress01: 0.5,
      effectiveGiBps: 20,
      payloadBytes: 146276352,
      heldBlocksByInstance: { P01: 286, P02: 174 },
      usedByInstance: { P01: 286, P02: 174, D01: 34 },
    });
    expect(motorXfer.tMs).toBeCloseTo(16002.167409, 5);

    for (const [run, hold, xfer] of [
      [proxyRun, proxyHold, proxyXfer],
      [motorRun, motorHold, motorXfer],
    ] as const) {
      // Invariant 1: held blocks pinned in-place on P from prefill through hold frame
      const holdSnap = queryWorkbenchStageV2(run, hold.tMs);
      const ledger = getOrBuildWorkbenchV2Ledger(run);
      const rv = ledger.pdReservations[hold.blockedReqId]!;
      const duringPrefillSnap = queryWorkbenchStageV2(run, (rv.prefillStartMs + rv.prefillEndMs) / 2);
      const pGridPrefill = gridOf(duringPrefillSnap, hold.blockedSourceInstanceId);
      const pGridHold = gridOf(holdSnap, hold.blockedSourceInstanceId);
      const dGridHold = gridOf(holdSnap, hold.gateInstanceId);
      expect(spanOf(pGridPrefill, hold.blockedReqId)?.blockIds).toEqual(hold.blockedSourceBlockIds);
      expect(spanOf(pGridHold, hold.blockedReqId)).toMatchObject({
        state: "held",
        blockIds: hold.blockedSourceBlockIds,
      });

      // Invariant 2: 0 blocks allocated on D for the blocked request
      expect(spanOf(dGridHold, hold.blockedReqId)).toBeUndefined();

      // Invariant 3: Mooncake corridor carries 0 GiB/s (no active transfers)
      expect(holdSnap.pdGateway?.activeTransfers).toHaveLength(0);
      expect(holdSnap.activeTransfer).toBeNull();

      // Mid-transfer showcase invariants: 3-rail transfer active, progress ~0.5, D splits receiving payload vs growth reserved (P1-02)
      const xferSnap = queryWorkbenchStageV2(run, xfer.tMs);
      const activeXfer = xferSnap.pdGateway?.activeTransfers.find((x) => x.reqId === xfer.reqId);
      expect(activeXfer).toBeDefined();
      expect(activeXfer!.phase).toBe("reading");
      expect(activeXfer!.effectiveGiBps).toBe(20);
      expect(activeXfer!.progress01).toBeCloseTo(0.5, 6);
      expect(activeXfer!.sourceBlockIds).toEqual(xfer.sourceBlockIds);
      expect(activeXfer!.destinationBlockIds).toEqual(xfer.destinationBlockIds);
      expect(activeXfer!.payloadDestinationBlockIds).toEqual(xfer.payloadDestinationBlockIds);
      expect(activeXfer!.growthReservedBlockIds).toEqual(xfer.growthReservedBlockIds);
      expect(activeXfer!.payloadDestinationBlockIds).toHaveLength(xfer.sourceBlocks);
      expect(activeXfer!.growthReservedBlockIds).toHaveLength(xfer.targetBlocks - xfer.sourceBlocks);
      expect(activeXfer!.transferredBytes).toBeCloseTo(xfer.payloadBytes * 0.5, 3);
      expect(spanOf(gridOf(xferSnap, xfer.sourceInstanceId), xfer.reqId)).toMatchObject({
        state: "held",
        blockIds: xfer.sourceBlockIds,
      });
      const dGridXfer = gridOf(xferSnap, xfer.targetInstanceId);
      expect(dGridXfer.usedBlocks).toBe(
        dGridXfer.computingBlocks +
          dGridXfer.reservedBlocks +
          dGridXfer.heldBlocks +
          dGridXfer.receivingBlocks,
      );
      expect(
        dGridXfer.requestSpans.find((s) => s.reqId === xfer.reqId && s.state === "receiving"),
      ).toMatchObject({
        state: "receiving",
        blockIds: xfer.payloadDestinationBlockIds,
      });
      if (xfer.growthReservedBlockIds.length > 0) {
        expect(
          dGridXfer.requestSpans.find((s) => s.reqId === xfer.reqId && s.state === "reserved"),
        ).toMatchObject({
          state: "reserved",
          blockIds: xfer.growthReservedBlockIds,
        });
      }
    }

    // Fig 5 exact conservation on 2P1D Proxy (#17): D01 = 57 computing + 1 growth reserved + 6 receiving = 64
    const fig5Snap = queryWorkbenchStageV2(proxyRun, proxyXfer.tMs);
    const fig5D01 = gridOf(fig5Snap, "D01");
    expect([
      fig5D01.computingBlocks,
      fig5D01.reservedBlocks,
      fig5D01.heldBlocks,
      fig5D01.receivingBlocks,
      fig5D01.usedBlocks,
    ]).toEqual([57, 1, 0, 6, 64]);
    expect(proxyXfer.payloadDestinationBlockIds).toEqual([30, 31, 32, 33, 34, 35]);
    expect(proxyXfer.growthReservedBlockIds).toEqual([36]);
    // Fig 5 D01 gate: 4/4 AND link busy must never claim open!
    const fig5GateD01 = fig5Snap.pdGateway!.decodeGatesByInstance.find((g) => g.instanceId === "D01")!;
    expect(fig5GateD01.state).toBe("link-busy");
    expect(fig5GateD01.blockedReasons).toContain("link-busy");
    expect(fig5GateD01.blockedReasons).toContain("sequence");

    // Fig 7 (P2-08): 2P1D Motor idle hold frame binds idleCorridorPair to #24's true source P02 -> D01
    const fig7Snap = queryWorkbenchStageV2(motorRun, motorHold.tMs);
    expect(fig7Snap.pdGateway!.idleCorridorPair).toEqual({
      sourceInstanceId: "P02",
      targetInstanceId: "D01",
      waitingReqId: 23,
    });
  });

  it("[P1-05] ⑥ streamingViaGatewayReqIds & streamingFromInstanceIds stay strictly empty before firstTokenMs (2P1D Proxy t = 246.55 ms)", () => {
    const snap = queryWorkbenchStageV2(proxyRun, 246.55);
    const gw = snap.pdGateway!;
    expect(gw.streamingViaGatewayReqIds).toEqual([]);
    expect(gw.streamingFromInstanceIds).toEqual([]);
  });

  it("[P1-03] TransferLeaseToken rejects duplicate ACK, wrong transferId, stale generation, and reused-block stale ACK without corrupting counters or live leases", () => {
    const tracker2 = new PdSourceLeaseTracker([{ workerIndex: 0, laneIndex: 0, capacityBlocks: 8 }]);
    const ids1 = tracker2.allocate(0, 0, 10, 3);
    expect(ids1).toEqual([0, 1, 2]);
    tracker2.markHeld(0, 0, 10);
    const tok1 = tracker2.mintTransferToken(0, 0, 10);
    expect(tok1).toEqual({
      reqId: 10,
      sourceInstanceId: "P01",
      sourceLaneIndex: 0,
      transferId: 1,
      generation: 1,
      sourceBlockIds: [0, 1, 2],
    });

    // Wrong transferId -> rejected
    expect(tracker2.releaseWithAck({ ...tok1, transferId: 99 })).toEqual({
      accepted: false,
      reason: "transfer-id-mismatch",
    });
    // Wrong generation -> rejected
    expect(tracker2.releaseWithAck({ ...tok1, generation: 2 })).toEqual({
      accepted: false,
      reason: "generation-mismatch",
    });
    // Wrong blockIds -> rejected
    expect(tracker2.releaseWithAck({ ...tok1, sourceBlockIds: [0, 1, 3] })).toEqual({
      accepted: false,
      reason: "block-ids-mismatch",
    });
    expect(tracker2.freeBlocks(0, 0)).toBe(5);
    expect(tracker2.rejectedAckCount).toBe(3);

    // Valid ACK releases exact blocks
    expect(tracker2.releaseWithAck(tok1)).toEqual({ accepted: true, releasedBlockIds: [0, 1, 2] });
    expect(tracker2.freeBlocks(0, 0)).toBe(8);

    // Duplicate ACK -> rejected
    expect(tracker2.releaseWithAck(tok1)).toEqual({ accepted: false, reason: "missing-lease" });
    expect(tracker2.freeBlocks(0, 0)).toBe(8);

    // Same reqId re-admitted reusing exact same block addresses [0, 1, 2] under generation 2
    const ids2 = tracker2.allocate(0, 0, 10, 3);
    expect(ids2).toEqual([0, 1, 2]);
    tracker2.markHeld(0, 0, 10);
    const tok2 = tracker2.mintTransferToken(0, 0, 10);
    expect(tok2.generation).toBe(2);
    expect(tok2.transferId).toBe(2);
    // Stale old token arriving against new generation-2 lease -> MUST BE REJECTED without releasing new lease!
    expect(tracker2.releaseWithAck(tok1)).toEqual({ accepted: false, reason: "transfer-id-mismatch" });
    expect(tracker2.releaseWithAck({ ...tok1, transferId: tok2.transferId })).toEqual({
      accepted: false,
      reason: "generation-mismatch",
    });
    expect(tracker2.freeBlocks(0, 0)).toBe(5);
    expect(tracker2.activeBlockIds(0, 0, 10)).toEqual([0, 1, 2]);
    expect(tracker2.releaseWithAck(tok2)).toEqual({ accepted: true, releasedBlockIds: [0, 1, 2] });
    expect(tracker2.freeBlocks(0, 0)).toBe(8);

    // End-to-end protocol evidence & zero fake 96% DONE on real GLM-5.2 run:
    const ledger = getOrBuildWorkbenchV2Ledger(proxyRun);
    const rv17 = ledger.pdReservations[16]!;
    expect(rv17.leaseToken).toMatchObject({
      reqId: 16,
      sourceInstanceId: "P01",
      sourceLaneIndex: 0,
      generation: 1,
      sourceBlockIds: [24, 25, 26, 27, 28, 29],
    });
    expect(rv17.protocolSteps?.map((s) => s.kind)).toEqual([
      "target-reserved",
      "read-issued",
      "payload-complete",
      "data-ready",
      "done-sent",
      "ack-received",
      "source-released",
    ]);
    // At 99% progress (well past old fake 96% threshold), phase MUST still be "reading", never fake "done-pending"!
    const t99 = rv17.transferStartMs! + (rv17.transferEndMs! - rv17.transferStartMs!) * 0.99;
    const snap99 = queryWorkbenchStageV2(proxyRun, t99);
    const xfer99 = snap99.pdGateway!.activeTransfers.find((x) => x.reqId === 16)!;
    expect(xfer99.progress01).toBeCloseTo(0.99, 4);
    expect(xfer99.phase).toBe("reading");
    expect(xfer99.leaseToken).toEqual(rv17.leaseToken);
  });

  it("[P1-06 / V23-14] non-zero first arrival CSV (100 ms & 1000 ms) separates playbackEndMs from makespanDurationMs and never declares terminal early", () => {
    for (const firstArrival of [100, 1000]) {
      const jobs = parseWorkbenchTrafficCsv(`arrivalMs,input,output\n${firstArrival},128,8`);
      for (const overrides of [
        { ...PD_2P1D, pdGatewayPolicy: "round-robin-proxy" as const },
        { topology: "mixed" as const, maxModelLen: 8192 },
      ]) {
        const run = runWorkbenchSimulationSync({ jobs, overrides });
        const expectedEnd = run.requests[0]!.endMs;
        expect(run.firstArrivalMs).toBe(firstArrival);
        expect(run.playbackEndMs).toBeCloseTo(expectedEnd, 9);
        expect(run.makespanDurationMs).toBeCloseTo(expectedEnd - firstArrival, 9);
        expect(run.metrics.elapsedMs).toBeCloseTo(expectedEnd, 9);
        expect(run.eventPins.find((p) => p.id === "batch-complete")!.clockMs).toBeCloseTo(expectedEnd, 9);

        // At makespanDurationMs (the old broken terminal clock), request is NOT completed and terminal MUST be false!
        const atDuration = queryWorkbenchStageV2(run, run.makespanDurationMs);
        expect(atDuration.terminal).toBe(false);
        expect(atDuration.population.completed).toBe(0);

        // At playbackEndMs, terminal MUST be true with 100% zero leaks across every lane!
        const atEnd = queryWorkbenchStageV2(run, run.playbackEndMs);
        expect(atEnd.terminal).toBe(true);
        expect(atEnd.population.completed).toBe(1);
        for (const g of atEnd.kvBlockGrids) {
          expect([
            g.usedBlocks,
            g.computingBlocks,
            g.reservedBlocks,
            g.heldBlocks,
            g.receivingBlocks,
            g.freeBlocks,
          ]).toEqual([0, 0, 0, 0, 0, g.capacityBlocks]);
        }
        if (atEnd.pdGateway) {
          expect(atEnd.pdGateway.activeTransfers).toHaveLength(0);
          expect(atEnd.pdGateway.dispatchingToPReqIds).toHaveLength(0);
          expect(atEnd.pdGateway.waitingDecodeAdmissionReqIds).toHaveLength(0);
        }
      }
    }
  });
});

describe("GLM-5.2 4P4D multi-D gateway facts: per-lane queues, link-busy admission, concurrent focus & 3 anchors (P1-04, P1-05, P1-07, P2-06)", () => {
  const PD_4P4D = {
    topology: "pd",
    maxModelLen: 8192,
    maxNumSeqs: 4,
    prefillInstances: 4,
    decodeInstances: 4,
    payloadGiBps: 20,
  } as const;

  let ab4: ReturnType<typeof runPdGatewayAbComparisonSync>;

  beforeAll(async () => {
    await ensureKernelsLoaded();
    ab4 = runPdGatewayAbComparisonSync({ overrides: PD_4P4D });
  }, 180_000);

  it("[P1-04] multi-D handoff queues are strictly per-target-lane: local predecessor never crosses D instances and earliestReleaser belongs to that D instance", () => {
    const motorRun = ab4.motorRun;
    const ledger = getOrBuildWorkbenchV2Ledger(motorRun);
    // Find any instant where >= 2 distinct D lanes simultaneously have waiting handoffs
    let multiDChecked = 0;
    for (const t of ledger.exactMomentsMs) {
      const snap = queryWorkbenchStageV2(motorRun, t);
      const gates = snap.pdGateway?.decodeGatesByInstance ?? [];
      const waitingGates = gates.filter((g) => g.localWaitingReqIds.length > 0);
      if (waitingGates.length < 2) continue;
      multiDChecked++;
      for (const g of waitingGates) {
        // Head of THIS D lane has predecessorReqId === null (never points to another D lane's request!)
        expect(g.heldRequests[0]!.predecessorReqId).toBeNull();
        expect(g.heldRequests[0]!.targetLane).toEqual(g.lane);
        for (let i = 1; i < g.heldRequests.length; i++) {
          expect(g.heldRequests[i]!.predecessorReqId).toBe(g.localWaitingReqIds[i - 1]);
          expect(g.heldRequests[i]!.targetLane).toEqual(g.lane);
        }
        // Earliest releaser for a resource-blocked D lane MUST be an occupant of THIS D lane!
        if (g.state === "blocked" && g.earliestReleaserReqId !== null) {
          expect(g.occupyingReqIds).toContain(g.earliestReleaserReqId);
        }
      }
      // Verify flattened pdGate.heldRequests preserves per-lane predecessors (no cross-D predecessor leakage!)
      for (const h of snap.pdGate!.heldRequests) {
        if (h.predecessorReqId !== null) {
          const pred = snap.pdGate!.heldRequests.find((x) => x.reqId === h.predecessorReqId);
          expect(pred?.targetLane).toEqual(h.targetLane);
        }
      }
    }
    expect(multiDChecked).toBeGreaterThan(0);
  });

  it("[P1-05] concurrent 4P4D transfers resolve a single unified selectedTransferId matching activeTransfer & observation focus", () => {
    const motorRun = ab4.motorRun;
    const ledger = getOrBuildWorkbenchV2Ledger(motorRun);
    // Find an instant with >= 2 concurrent active transfers
    let concurrentClock: number | null = null;
    for (const rv of ledger.pdReservations) {
      if (rv.transferStartMs === null || rv.transferEndMs === null) continue;
      const tMid = (rv.transferStartMs + rv.transferEndMs) / 2;
      const snap = queryWorkbenchStageV2(motorRun, tMid);
      if ((snap.pdGateway?.activeTransfers.length ?? 0) >= 2) {
        concurrentClock = tMid;
        break;
      }
    }
    expect(concurrentClock).not.toBeNull();
    const defaultSnap = queryWorkbenchStageV2(motorRun, concurrentClock!);
    const transfers = defaultSnap.pdGateway!.activeTransfers;
    expect(transfers.length).toBeGreaterThanOrEqual(2);
    expect(defaultSnap.pdGateway!.selectedTransferId).toBe(transfers[0]!.transferId);
    expect(defaultSnap.activeTransfer!.reqId).toBe(transfers[0]!.reqId);

    // Focusing the second concurrent transfer shifts BOTH selectedTransferId AND activeTransfer atomically!
    const second = transfers[1]!;
    const focusedSnap = queryWorkbenchStageV2(motorRun, {
      clockMs: concurrentClock!,
      focusedReqId: second.reqId,
    });
    expect(focusedSnap.pdGateway!.selectedTransferId).toBe(second.transferId);
    expect(focusedSnap.activeTransfer!.reqId).toBe(second.reqId);
  });

  it("[P1-07] Motor decode admission predicate includes link-busy, and frozen decision snapshots stay distinct from live watermarks", () => {
    const motorRun = ab4.motorRun;
    const dDecisions = motorRun._internal.pdGatewayDecisions!.filter((d) => d.phase === "decode");
    const linkBusyDec = dDecisions.find((d) => d.candidates.some((c) => c.blockedBy.includes("link-busy")));
    expect(linkBusyDec).toBeDefined();
    for (const c of linkBusyDec!.candidates) {
      if (c.blockedBy.includes("link-busy")) {
        expect(c.admissibleNow).toBe(false);
      }
    }

    // Frozen latestPrefillDecision preserves decision-time candidates distinct from live clockMs candidates
    const laterSnap = queryWorkbenchStageV2(motorRun, motorRun.playbackEndMs * 0.5);
    const gw = laterSnap.pdGateway!;
    expect(gw.latestPrefillDecision).not.toBeNull();
    expect(gw.latestPrefillDecision!.timeMs).toBeLessThanOrEqual(laterSnap.clockMs);
    expect(gw.livePrefillCandidates).toEqual(gw.prefillCandidates);
    expect(gw.liveDecodeCandidates).toEqual(gw.decodeCandidates);
    expect(gw.queueCounts.gatewayIngress).toBe(0);
    expect(gw.queueCounts.prefillLocal).toBe(gw.dispatchingToPReqIds.length);
    expect(gw.queueCounts.decodeHandoff).toBe(gw.waitingDecodeAdmissionReqIds.length);
  });

  it("[P2-06] exposes three distinct jump anchors (peakHeldFrame, gatedSilentHoldFrame, transferMidpointFrame) and complete 8-group §9.2 metrics", () => {
    const { report, motorRun } = ab4;
    const anchors = findPdShowcaseAnchors(motorRun);
    expect(anchors.peakHeldFrame).toEqual(findPdPeakHeldFrame(motorRun));
    expect(anchors.peakHeldFrame).not.toBeNull();
    expect(anchors.peakHeldFrame!.totalHeldBlocks).toBe(report.b.peakHeldBlocks);
    expect(anchors.peakHeldFrame!.tMs).toBeCloseTo(report.b.peakHeldAtMs, 9);

    expect(anchors.gatedSilentHoldFrame).not.toBeNull();
    const silentSnap = queryWorkbenchStageV2(motorRun, anchors.gatedSilentHoldFrame!.tMs);
    expect(silentSnap.pdGateway!.activeTransfers).toHaveLength(0);

    expect(anchors.transferMidpointFrame).not.toBeNull();
    expect(anchors.transferMidpointFrame!.payloadDestinationBlockIds).toHaveLength(
      anchors.transferMidpointFrame!.sourceBlocks,
    );

    // All 8 §9.2 metric groups (mean + peak deltas) & sharedPlaybackEndMs are populated
    expect(report.delta.pLocalWaitPeakMs).toBeCloseTo(
      report.b.pLocalWaitPeakMs - report.a.pLocalWaitPeakMs,
      9,
    );
    expect(report.delta.handoffWaitPeakMs).toBeCloseTo(
      report.b.handoffWaitPeakMs - report.a.handoffWaitPeakMs,
      9,
    );
    expect(report.sharedPlaybackEndMs).toBe(Math.max(report.a.makespanMs, report.b.makespanMs));
    expect(report.sharedTimeScaleMs).toBe(report.sharedPlaybackEndMs);
  });
});

function pick(m: ReturnType<typeof computePdGatewayRunMetrics>) {
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return {
    ttftP50Ms: r(m.ttftP50Ms),
    ttftP95Ms: r(m.ttftP95Ms),
    pLocalWaitMeanMs: r(m.pLocalWaitMeanMs),
    pLocalWaitPeakMs: r(m.pLocalWaitPeakMs),
    handoffWaitMeanMs: r(m.handoffWaitMeanMs),
    handoffWaitPeakMs: r(m.handoffWaitPeakMs),
    peakHeldBlocks: m.peakHeldBlocks,
    peakHeldAtMs: r(m.peakHeldAtMs),
    heldBlockSeconds: r(m.heldBlockSeconds),
    pInputTokensByInstance: m.pInputTokensByInstance,
    pInputTokenSkew: m.pInputTokenSkew,
    dOutputTokenSkew: m.dOutputTokenSkew,
    makespanMs: r(m.makespanMs),
  };
}
