import { beforeAll, describe, expect, it } from "vitest";
import { S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE } from "../../../../../../tests/fixtures/workbench-v25/goldenFixturesV25";
import { GLM52_CHALLENGE_ID, GLM52_SYNTHETIC_JOBS } from "../../../../../sim/pareto/a3/glm52ChallengePreset";
import { ensureKernelsLoaded } from "../../../../../sim/pareto/a3/kernels";
import {
  type Axis,
  DEFAULT_CLOSED_CONCURRENCIES,
  DEFAULT_V25_SLO,
  SWEEP_ERROR_CODES,
  type SweepInput,
  type SweepReply,
  TOTAL_SWEEP_POOL_CACHE_BYTES,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import type { SweepWorkerInboundMessage } from "../../../../../sim/pareto/a3/workbenchWorkerRuntime";
import type { SweepJobWithSource } from "../../../../../sim/pareto/a3/workloadSweepEngine";
import {
  createInMemorySweepWorkerFactory,
  createWorkbenchSweepClient,
  resolveSweepWorkerPoolSize,
  type SweepWorkerLike,
} from "../workbenchSweepClient";

function makeJobs36(): readonly SweepJobWithSource[] {
  return GLM52_SYNTHETIC_JOBS.map((j, i) => ({
    ...j,
    sourceKey: `glm52-36/${i + 1}/1`,
  }));
}

function makeSweepInput(overrides: Partial<SweepInput> & { readonly axes: readonly Axis[] }): SweepInput {
  return {
    jobId: overrides.jobId ?? "job-1",
    revision: overrides.revision ?? 1,
    experimentId: overrides.experimentId ?? "exp-worker",
    side: overrides.side ?? "A",
    deployment: overrides.deployment ?? {
      model: { presetId: GLM52_CHALLENGE_ID },
      overrides: {
        topology: "mixed",
        maxModelLen: 8192,
        maxNumSeqs: 64,
        maxNumBatchedTokens: 8192,
      },
    },
    jobs: overrides.jobs ?? makeJobs36(),
    axes: overrides.axes,
    seed: overrides.seed ?? 42,
    tier: overrides.tier ?? "full",
    slo: overrides.slo ?? DEFAULT_V25_SLO,
  };
}

describe("WorkbenchSweepClient — Worker Pool, Progressive Ordering, Cancellation & Hydration", () => {
  beforeAll(async () => {
    await ensureKernelsLoaded();
  });

  it("computes pool size strictly via min(3, max(1, hw - 2)) with safe fallbacks", () => {
    expect(resolveSweepWorkerPoolSize({ hardwareConcurrency: undefined })).toBe(1);
    expect(resolveSweepWorkerPoolSize({ hardwareConcurrency: 2 })).toBe(1);
    expect(resolveSweepWorkerPoolSize({ hardwareConcurrency: 4 })).toBe(2);
    expect(resolveSweepWorkerPoolSize({ hardwareConcurrency: 8 })).toBe(3);
    expect(resolveSweepWorkerPoolSize({ hardwareConcurrency: 20 })).toBe(3);
    // Low memory caps pool size back to 1
    expect(resolveSweepWorkerPoolSize({ hardwareConcurrency: 16, deviceMemoryGiB: 4 })).toBe(1);
    expect(resolveSweepWorkerPoolSize({ hardwareConcurrency: 16, deviceMemoryGiB: 8 })).toBe(3);
  });

  it("streams core-4 points first, hydrates verified V2 bundle without detaching worker cache, and compiles step clocks", async () => {
    const client = createWorkbenchSweepClient({
      workerFactory: createInMemorySweepWorkerFactory(),
      poolSize: 2,
    });

    const axes: readonly Axis[] = [1, 2, 4, 8, 16, 32].map((concurrency) => ({
      kind: "closed" as const,
      concurrency,
    }));
    const pointOrder: number[] = [];
    const pointIds = new Map<number, string>();

    const finalReply = await client.startSweep(makeSweepInput({ axes }), {
      onReply: (reply) => {
        if (reply.type === "point" && reply.point.axis.kind === "closed") {
          pointOrder.push(reply.point.axis.concurrency);
          pointIds.set(reply.point.axis.concurrency, reply.point.id);
        }
      },
    });

    expect(finalReply.type).toBe("done");
    if (finalReply.type === "done") {
      expect(finalReply.finished).toBe(6);
    }
    expect(pointOrder).toHaveLength(6);
    // Core-4 points (1, 4, 16, 32) are scheduled ahead of tail points (2, 8)
    expect(new Set(pointOrder.slice(0, 4))).toEqual(new Set([1, 4, 16, 32]));

    // Hydrate C=16 point via owning worker and verify bundle + compile-clock
    const c16PointId = pointIds.get(16)!;
    const hyd1 = await client.hydratePoint("job-1", 1, c16PointId);
    expect(hyd1.pointId).toBe(c16PointId);
    expect(hyd1.summary.requests).toHaveLength(36);
    expect(hyd1.bundle.stepTimes.byteLength).toBeGreaterThan(0);

    // Second hydrate must still return non-detached buffers (worker cached original preserved)
    const hyd2 = await client.hydratePoint("job-1", 1, c16PointId);
    expect(hyd2.bundle.stepTimes.byteLength).toBe(hyd1.bundle.stepTimes.byteLength);

    // On-demand step clock compilation from resident worker ledger
    const compiled = await client.compilePointStepClock(
      hyd1.ledgerKey,
      { instanceId: "A01", laneIndex: 0 },
      0,
      { prefetchAdjacent: true },
    );
    expect(compiled.primary).not.toBeNull();
    expect(compiled.primary!.layers).toHaveLength(78);

    // Release point and dispose with zero leaks
    client.releasePoint("job-1", 1, c16PointId);
    client.dispose();
    expect(client.isDisposed()).toBe(true);
    expect(client.getPoolStats().activeWorkers).toBe(0);
    expect(client.getPoolStats().activeJobCount).toBe(0);
  });

  it("drops stale revision replies and supports cooperative cancellation + unresponsive worker watchdog", async () => {
    const client = createWorkbenchSweepClient({
      workerFactory: createInMemorySweepWorkerFactory({ yieldEverySteps: 4, yieldEveryMs: 0.5 }),
      poolSize: 2,
    });

    const received: SweepReply[] = [];
    const unsubscribe = client.subscribe((r) => received.push(r));

    const axes: readonly Axis[] = [1, 4, 16, 32].map((concurrency) => ({
      kind: "closed" as const,
      concurrency,
    }));

    // Start rev 1, immediately supersede with rev 2 on the same side
    const p1 = client.startSweep(makeSweepInput({ jobId: "job-old", revision: 1, side: "B", axes }));
    const p2 = client.startSweep(
      makeSweepInput({
        jobId: "job-new",
        revision: 2,
        side: "B",
        axes: [{ kind: "closed", concurrency: 4 }],
      }),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.type).toBe("cancelled");
    expect(r2.type).toBe("done");

    // Stale rev 1 replies must NEVER leak into subscribers once rev 2 is active
    const stalePointReplies = received.filter((r) => r.revision === 1 && r.type === "point");
    expect(stalePointReplies).toHaveLength(0);
    expect(received.some((r) => r.revision === 2 && r.type === "point")).toBe(true);

    // Explicitly starting a stale revision < latestRevision is rejected immediately
    const staleStart = await client.startSweep(
      makeSweepInput({
        jobId: "job-stale",
        revision: 1,
        side: "B",
        axes: [{ kind: "closed", concurrency: 1 }],
      }),
    );
    expect(staleStart.type).toBe("cancelled");

    unsubscribe();
    client.dispose();

    // Watchdog test: stuck worker that ignores cancel is terminated & respawned within cancelWatchdogMs
    let terminatedCount = 0;
    let spawnCount = 0;
    const healthyFallbackFactory = createInMemorySweepWorkerFactory();
    const stuckThenHealthyFactory = (): SweepWorkerLike => {
      spawnCount++;
      if (spawnCount === 1) {
        return {
          onmessage: null,
          onerror: null,
          onmessageerror: null,
          postMessage() {
            // Deliberately silent (simulating an uninterruptible legacy synchronous loop)
          },
          terminate() {
            terminatedCount++;
          },
        };
      }
      return healthyFallbackFactory();
    };
    const stuckClient = createWorkbenchSweepClient({
      workerFactory: stuckThenHealthyFactory,
      poolSize: 1,
      cancelWatchdogMs: 25,
    });
    const stuckPromise = stuckClient.startSweep(
      makeSweepInput({
        jobId: "stuck-1",
        revision: 1,
        side: "A",
        axes: [{ kind: "closed", concurrency: 1 }],
      }),
    );
    stuckClient.cancelSweep("stuck-1", 1);
    const stuckReply = await stuckPromise;
    expect(stuckReply.type).toBe("cancelled");
    expect(terminatedCount).toBe(1);
    expect(stuckClient.getPoolStats().activeWorkers).toBe(0);

    // Verify the pool lazily respawns a healthy replacement worker and finishes a subsequent sweep cleanly
    const recoveredReply = await stuckClient.startSweep(
      makeSweepInput({
        jobId: "stuck-recovered-2",
        revision: 2,
        side: "A",
        axes: [{ kind: "closed", concurrency: 1 }],
      }),
    );
    expect(spawnCount).toBe(2);
    expect(stuckClient.getPoolStats().activeWorkers).toBe(1);
    expect(recoveredReply.type).toBe("done");
    if (recoveredReply.type === "done") {
      expect(recoveredReply.finished).toBe(1);
    }
    stuckClient.dispose();
  });

  it("P1-01 & P1-02: eliminates A-side starvation under poolSize 1/2/3, never counts errors as finished, and reuses unchanged A-side cached points", async () => {
    const axes10: readonly Axis[] = DEFAULT_CLOSED_CONCURRENCIES.map((concurrency) => ({
      kind: "closed" as const,
      concurrency,
    }));
    const jobs12 = makeJobs36().slice(0, 12);

    for (const poolSize of [1, 2, 3]) {
      const dispatchedStartsBySide = { A: 0, B: 0 };
      const baseFactory = createInMemorySweepWorkerFactory();
      const client = createWorkbenchSweepClient({
        poolSize,
        workerFactory: () => {
          const w = baseFactory();
          const origPost = w.postMessage.bind(w);
          w.postMessage = (msg: SweepWorkerInboundMessage) => {
            if (msg.type === "start") {
              dispatchedStartsBySide[msg.input.side]++;
            }
            origPost(msg);
          };
          return w;
        },
      });

      const pointsA: SweepReply[] = [];
      const pointsB: SweepReply[] = [];

      const pA = client.startSweep(
        makeSweepInput({
          jobId: `fair-A-p${poolSize}`,
          revision: 1,
          side: "A",
          jobs: jobs12,
          axes: axes10,
          deployment: {
            model: { presetId: GLM52_CHALLENGE_ID },
            overrides: { topology: "mixed", maxModelLen: 8192, maxNumSeqs: 64, maxNumBatchedTokens: 8192 },
          },
        }),
        {
          priorityAxis: { kind: "closed", concurrency: 24 },
          onReply: (r) => {
            if (r.type === "point") pointsA.push(r);
          },
        },
      );
      const pB = client.startSweep(
        makeSweepInput({
          jobId: `fair-B-p${poolSize}`,
          revision: 1,
          side: "B",
          jobs: jobs12,
          axes: axes10,
          deployment: {
            model: { presetId: GLM52_CHALLENGE_ID },
            overrides: { topology: "mixed", maxModelLen: 8192, maxNumSeqs: 64, maxNumBatchedTokens: 4096 },
          },
        }),
        {
          priorityAxis: { kind: "closed", concurrency: 24 },
          onReply: (r) => {
            if (r.type === "point") pointsB.push(r);
          },
        },
      );

      const [resA, resB] = await Promise.all([pA, pB]);
      expect(resA.type).toBe("done");
      expect(resB.type).toBe("done");
      if (resA.type === "done") expect(resA.finished).toBe(10);
      if (resB.type === "done") expect(resB.finished).toBe(10);
      expect(pointsA).toHaveLength(10);
      expect(pointsB).toHaveLength(10);

      // P1-02: all 10 points per side share one workloadKey while pointIds are unique
      const wlA = new Set(pointsA.map((r) => (r.type === "point" ? r.point.workloadKey : "")));
      const wlB = new Set(pointsB.map((r) => (r.type === "point" ? r.point.workloadKey : "")));
      const idsA = new Set(pointsA.map((r) => (r.type === "point" ? r.point.id : "")));
      const idsB = new Set(pointsB.map((r) => (r.type === "point" ? r.point.id : "")));
      expect(wlA.size).toBe(1);
      expect(wlB.size).toBe(1);
      expect(idsA.size).toBe(10);
      expect(idsB.size).toBe(10);

      // Reuse unchanged Side A when only Side B changes (0 new worker start dispatches for A!)
      dispatchedStartsBySide.A = 0;
      dispatchedStartsBySide.B = 0;
      const reusedA: SweepReply[] = [];
      const [resA2, resB2] = await Promise.all([
        client.startSweep(
          makeSweepInput({
            jobId: `fair-A2-p${poolSize}`,
            revision: 2,
            side: "A",
            jobs: jobs12,
            axes: axes10,
            deployment: {
              model: { presetId: GLM52_CHALLENGE_ID },
              overrides: { topology: "mixed", maxModelLen: 8192, maxNumSeqs: 64, maxNumBatchedTokens: 8192 },
            },
          }),
          {
            onReply: (r) => {
              if (r.type === "point") reusedA.push(r);
            },
          },
        ),
        client.startSweep(
          makeSweepInput({
            jobId: `fair-B2-p${poolSize}`,
            revision: 2,
            side: "B",
            jobs: jobs12,
            axes: axes10,
            deployment: {
              model: { presetId: GLM52_CHALLENGE_ID },
              overrides: { topology: "mixed", maxModelLen: 8192, maxNumSeqs: 64, maxNumBatchedTokens: 2048 },
            },
          }),
        ),
      ]);
      expect(resA2.type).toBe("done");
      expect(resB2.type).toBe("done");
      if (resA2.type === "done") expect(resA2.finished).toBe(10);
      if (resB2.type === "done") expect(resB2.finished).toBe(10);
      expect(reusedA).toHaveLength(10);
      expect(dispatchedStartsBySide.A).toBe(0);
      expect(dispatchedStartsBySide.B).toBe(10);

      // Error replies must NEVER inflate finished count
      const errReplies: SweepReply[] = [];
      const badRes = await client.startSweep(
        makeSweepInput({
          jobId: `bad-p${poolSize}`,
          revision: 3,
          side: "B",
          jobs: jobs12,
          axes: [{ kind: "closed", concurrency: 0 }],
        }),
        {
          onReply: (r) => {
            if (r.type === "error") errReplies.push(r);
          },
        },
      );
      expect(badRes.type).toBe("done");
      if (badRes.type === "done") expect(badRes.finished).toBe(0);
      expect(errReplies).toHaveLength(1);

      client.dispose();
    }
  });

  it("P1-05: runs isolated #17 (TTFT ~192.156 ms, E2EL ~2546.783 ms) in its own namespace without cancelling or poisoning Side A sweep", async () => {
    const f = S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE;
    const jobs36 = makeJobs36();
    const axes10: readonly Axis[] = DEFAULT_CLOSED_CONCURRENCIES.map((concurrency) => ({
      kind: "closed" as const,
      concurrency,
    }));

    const client = createWorkbenchSweepClient({
      workerFactory: createInMemorySweepWorkerFactory(),
      poolSize: 1,
    });

    const aPoints: SweepReply[] = [];
    const sweepAPromise = client.startSweep(
      makeSweepInput({
        jobId: "sweep-A-concurrent",
        revision: 1,
        side: "A",
        jobs: jobs36.slice(0, 12),
        axes: axes10,
      }),
      {
        onReply: (r) => {
          if (r.type === "point") aPoints.push(r);
        },
      },
    );

    // Concurrently trigger isolated rerun for S3 #17 on Side A (must NOT cancel sweep-A!)
    const isoPromise = client.runIsolatedSingleRequest({
      experimentId: "exp-s3-iso",
      side: "A",
      deployment: {
        model: { presetId: f.presetId },
        overrides: f.overrides,
      },
      jobs: jobs36,
      sourceRunId: "run:s3-parent",
      sourceReqId: f.focusReqId,
      sourceKey: jobs36[f.focusReqId]!.sourceKey,
    });

    const [sweepAReply, isoResult] = await Promise.all([sweepAPromise, isoPromise]);
    expect(sweepAReply.type).toBe("done");
    if (sweepAReply.type === "done") expect(sweepAReply.finished).toBe(10);
    expect(aPoints).toHaveLength(10);

    expect(isoResult.point.evidence.kind).toBe("sim");
    expect(isoResult.hydrated.summary.requests).toHaveLength(1);
    const req17 = isoResult.hydrated.summary.requests[0]!;
    expect(req17.ttftMs).toBeCloseTo(192.156, 3);
    expect(req17.endMs - req17.arrivalMs).toBeCloseTo(2546.783, 3);

    // Invalid isolated input rejects explicitly with INVALID_INPUT and never poisons Side A
    await expect(
      client.runIsolatedSingleRequest({
        experimentId: "exp-s3-iso",
        side: "A",
        deployment: {
          model: { presetId: f.presetId },
          overrides: f.overrides,
        },
        jobs: [jobs36[0]!],
        sourceRunId: "run:s3-parent",
        sourceReqId: 16,
      }),
    ).rejects.toMatchObject({ code: SWEEP_ERROR_CODES.INVALID_INPUT });

    // A subsequent normal Side A sweep at revision 2 still works cleanly (not poisoned by rev+10000)
    const afterIsoA = await client.startSweep(
      makeSweepInput({
        jobId: "sweep-A-after-iso",
        revision: 2,
        side: "A",
        jobs: jobs36.slice(0, 8),
        axes: [{ kind: "closed", concurrency: 4 }],
      }),
    );
    expect(afterIsoA.type).toBe("done");
    if (afterIsoA.type === "done") expect(afterIsoA.finished).toBe(1);

    client.dispose();
  });

  it("P2-08: deduplicates concurrent hydratePoint Promises, enforces refcounted releasePoint, and partitions 128 MiB across poolSize", async () => {
    const configuredMessages: Extract<SweepWorkerInboundMessage, { type: "configure" }>[] = [];
    let hydratePosts = 0;
    let releasePosts = 0;

    const baseFactory = createInMemorySweepWorkerFactory();
    const client = createWorkbenchSweepClient({
      poolSize: 3,
      workerFactory: () => {
        const w = baseFactory();
        const origPost = w.postMessage.bind(w);
        w.postMessage = (msg: SweepWorkerInboundMessage) => {
          if (msg.type === "configure") configuredMessages.push(msg);
          if (msg.type === "hydrate") hydratePosts++;
          if (msg.type === "release") releasePosts++;
          origPost(msg);
        };
        return w;
      },
    });

    const stats = client.getPoolStats();
    expect(stats.perWorkerCacheQuota.poolSize).toBe(3);
    expect(stats.perWorkerCacheQuota.totalBudgetBytes).toBe(TOTAL_SWEEP_POOL_CACHE_BYTES);
    expect(stats.perWorkerCacheQuota.perWorkerTotalBytes * 3).toBeLessThanOrEqual(
      TOTAL_SWEEP_POOL_CACHE_BYTES,
    );

    let pointId = "";
    await client.startSweep(
      makeSweepInput({
        jobId: "hyd-dedupe",
        revision: 1,
        side: "A",
        jobs: makeJobs36().slice(0, 10),
        axes: [
          { kind: "closed", concurrency: 1 },
          { kind: "closed", concurrency: 4 },
          { kind: "closed", concurrency: 16 },
        ],
      }),
      {
        onReply: (r) => {
          if (r.type === "point" && r.point.axis.kind === "closed" && r.point.axis.concurrency === 4) {
            pointId = r.point.id;
          }
        },
      },
    );

    expect(pointId.length).toBeGreaterThan(0);
    expect(configuredMessages.length).toBeGreaterThan(0);
    for (const cfg of configuredMessages) {
      expect(cfg.maxLedgerBytes).toBe(stats.perWorkerCacheQuota.maxLedgerBytes);
      expect(cfg.maxStepTimeBytes).toBe(stats.perWorkerCacheQuota.maxStepTimeBytes);
      expect(cfg.maxSummaryBytes).toBe(stats.perWorkerCacheQuota.maxSummaryBytes);
    }

    // Fire two concurrent hydratePoint calls for the exact same pointId
    const [h1, h2] = await Promise.all([
      client.hydratePoint("hyd-dedupe", 1, pointId),
      client.hydratePoint("hyd-dedupe", 1, pointId),
    ]);
    expect(hydratePosts).toBe(1);
    expect(h1.pointId).toBe(pointId);
    expect(h2.pointId).toBe(pointId);
    expect(h1.ledgerKey).toBe(h2.ledgerKey);
    expect(client.getHydrateRefCount(pointId)).toBe(2);

    // First release decrements refcount from 2 -> 1 without unpinning worker
    client.releasePoint(pointId);
    expect(client.getHydrateRefCount(pointId)).toBe(1);
    expect(releasePosts).toBe(0);

    // Second release drops refcount to 0 and unpins worker while preserving recipe
    client.releasePoint(pointId);
    expect(client.getHydrateRefCount(pointId)).toBe(0);
    expect(releasePosts).toBe(1);

    // Re-hydrating after release still succeeds because summary + recipe remain resident
    const h3 = await client.hydratePoint("hyd-dedupe", 1, pointId);
    expect(h3.pointId).toBe(pointId);
    expect(h3.summary.requests).toHaveLength(10);

    client.dispose();
  });

  it("evicts/skips cached points from a watchdog-cancelling worker so restarted sweep hydrates cleanly without LEDGER_MISMATCH", async () => {
    const baseFactory = createInMemorySweepWorkerFactory();
    let spawnCount = 0;
    let c2StartedResolve!: () => void;
    const c2Started = new Promise<void>((r) => {
      c2StartedResolve = r;
    });

    const flakyFirstWorkerFactory = (): SweepWorkerLike => {
      spawnCount++;
      const real = baseFactory();
      if (spawnCount > 1) return real;
      const origPost = real.postMessage.bind(real);
      real.postMessage = (msg: SweepWorkerInboundMessage) => {
        if (
          msg.type === "start" &&
          msg.input.axes.length === 1 &&
          msg.input.axes[0]?.kind === "closed" &&
          msg.input.axes[0].concurrency === 2
        ) {
          c2StartedResolve();
          // Deliberately hang C=2 on worker 1 so watchdog must terminate & replace worker 1
          return;
        }
        if (msg.type === "cancel") {
          // Deliberately ignore cancel on worker 1 so watchdog triggers termination
          return;
        }
        origPost(msg);
      };
      return real;
    };

    const client = createWorkbenchSweepClient({
      workerFactory: flakyFirstWorkerFactory,
      poolSize: 1,
      cancelWatchdogMs: 25,
    });
    const axes: readonly Axis[] = [
      { kind: "closed", concurrency: 1 },
      { kind: "closed", concurrency: 2 },
    ];
    const jobs8 = makeJobs36().slice(0, 8);

    // Start job 1: C=1 finishes on worker 1 and enters pointCache; C=2 hangs on worker 1
    let c1DoneOnJob1!: () => void;
    const c1Done = new Promise<void>((r) => {
      c1DoneOnJob1 = r;
    });
    const p1 = client.startSweep(
      makeSweepInput({ jobId: "wd-1", revision: 1, side: "A", jobs: jobs8, axes }),
      {
        onReply: (r) => {
          if (r.type === "point" && r.point.axis.kind === "closed" && r.point.axis.concurrency === 1) {
            c1DoneOnJob1();
          }
        },
      },
    );
    await c1Done;
    await c2Started;

    // Supersede with job 2 on the same side BEFORE the 25ms watchdog fires:
    // Job 2 must NOT reuse C=1 from cancelling worker 1, and must hydrate both C=1 and C=2 cleanly.
    const job2Points = new Map<number, string>();
    const p2 = client.startSweep(
      makeSweepInput({ jobId: "wd-2", revision: 2, side: "A", jobs: jobs8, axes }),
      {
        onReply: (r) => {
          if (r.type === "point" && r.point.axis.kind === "closed") {
            job2Points.set(r.point.axis.concurrency, r.point.id);
          }
        },
      },
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.type).toBe("cancelled");
    expect(r2.type).toBe("done");
    if (r2.type === "done") expect(r2.finished).toBe(2);
    expect(spawnCount).toBe(2);

    const hyd1 = await client.hydratePoint("wd-2", 2, job2Points.get(1)!);
    const hyd2 = await client.hydratePoint("wd-2", 2, job2Points.get(2)!);
    expect(hyd1.bundle.stepTimes.byteLength).toBeGreaterThan(0);
    expect(hyd2.bundle.stepTimes.byteLength).toBeGreaterThan(0);

    client.dispose();
  });
});
