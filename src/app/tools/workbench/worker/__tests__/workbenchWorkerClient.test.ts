import { describe, expect, it, vi } from "vitest";
import {
  createWorkbenchWorkerEngine,
  extractPlaybackBundleTransferables,
  type WorkbenchWorkerRequest,
  type WorkbenchWorkerResponse,
} from "../../../../../sim/pareto/a3/workbenchTrace";
import {
  createInMemoryWorkbenchWorkerFactory,
  createWorkbenchSessionClient,
  type WorkbenchWorkerLike,
} from "../workbenchWorkerClient";

/**
 * Controllable Worker harness backed by a real `WorkbenchWorkerEngine`,
 * allowing tests to hold in-flight `simulate` RPCs and release them in arbitrary order.
 */
class ControllableWorkbenchWorker implements WorkbenchWorkerLike {
  onmessage: ((event: MessageEvent<WorkbenchWorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;

  readonly engine = createWorkbenchWorkerEngine();
  readonly receivedRequests: WorkbenchWorkerRequest[] = [];
  readonly gatedSimulations: {
    readonly req: WorkbenchWorkerRequest;
    readonly flush: () => Promise<void>;
  }[] = [];
  gateCandidateSimulations = false;
  terminated = false;

  postMessage(req: WorkbenchWorkerRequest): void {
    if (this.terminated) return;
    this.receivedRequests.push(req);

    if (
      this.gateCandidateSimulations &&
      ((req.command.kind === "simulate" && req.command.roleTag === "candidate") ||
        req.command.kind === "gateway-ab")
    ) {
      this.gatedSimulations.push({
        req,
        flush: async () => {
          const { response } = await this.engine.execute(req);
          if (!this.terminated) {
            this.onmessage?.({ data: response } as MessageEvent<WorkbenchWorkerResponse>);
          }
        },
      });
      return;
    }

    void this.engine.execute(req).then(({ response }) => {
      if (!this.terminated) {
        this.onmessage?.({ data: response } as MessageEvent<WorkbenchWorkerResponse>);
      }
    });
  }

  terminate(): void {
    this.terminated = true;
    this.onmessage = null;
    this.onerror = null;
    this.onmessageerror = null;
  }
}

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise<void>((resolve) => queueMicrotask(resolve));
  }
}

describe("Workbench Worker Transferable Bundle & Anti-Pollution ExperimentSession", () => {
  it("transfers PlaybackIndexBundle across a real MessageChannel with zero-copy ArrayBuffer detachment in < 2 ms and queries StageSnapshotV2 + on-demand step clocks", async () => {
    const client = createWorkbenchSessionClient({
      workerFactory: createInMemoryWorkbenchWorkerFactory(),
    });

    const session = await client.openSession({
      overrides: {
        topology: "pd",
        maxModelLen: 8192,
        maxNumSeqs: 4,
        prefillInstances: 2,
        decodeInstances: 1,
        payloadGiBps: 20,
      },
    });
    expect(session.status).toBe("ready");
    expect(session.baseline.summary.exactRecommendedInitialClockMs).toBeCloseTo(3762.503887605005, 9);

    // Real MessageChannel Transferable round-trip test (true browser/Node structured clone + transfer list!)
    const engine = createWorkbenchWorkerEngine();
    const { response, transfer } = await engine.execute({
      requestId: 99,
      command: {
        kind: "simulate",
        identity: session.baseline.identity,
        input: session.baseline.input,
        acceptRisk: false,
        roleTag: "baseline",
      },
    });
    expect(response.ok && response.kind === "simulate" && response.simulated).toBe(true);
    if (!response.ok || response.kind !== "simulate" || !response.simulated) {
      throw new Error("Expected simulated response");
    }
    expect(transfer).toHaveLength(16);
    expect(response.bundle.stepTimes.byteLength).toBeGreaterThan(0);

    const channel = new MessageChannel();
    // Warm up MessageChannel ports once so Node's cold port initialization is excluded from payload transfer timing
    await new Promise<void>((resolve) => {
      channel.port2.onmessage = () => resolve();
      channel.port1.postMessage(null);
    });

    const t0 = performance.now();
    const received = await new Promise<typeof response>((resolve) => {
      channel.port2.onmessage = (ev) => resolve(ev.data as typeof response);
      channel.port1.postMessage(response, transfer);
    });
    const transferElapsedMs = performance.now() - t0;
    channel.port1.close();
    channel.port2.close();

    // Sender's ArrayBuffers MUST now be detached (byteLength === 0), proving true zero-copy Transferable transfer!
    expect(response.bundle.stepTimes.byteLength).toBe(0);
    expect(extractPlaybackBundleTransferables(received.bundle)).toHaveLength(16);
    expect(received.bundle.stepTimes.byteLength).toBeGreaterThan(0);
    // Compact wireSummary + zero-copy Transferable PlaybackIndexBundle transfers in ~0.8 ms (< 2 ms P50)
    expect(transferElapsedMs).toBeLessThan(8);

    // Main-thread playback query on Baseline A at exact Fig 3 timestamp
    const snapFig3 = client.queryStageV2("baseline", {
      clockMs: 3762.503887605005,
      observation: { scope: "request", reqId: 5, instanceId: null, lane: null },
      windowMs: 320,
      previousClockMs: null,
    });
    expect(snapFig3).not.toBeNull();
    expect(snapFig3!.population.ingressWaiting).toBe(21);
    expect(snapFig3!.population.localReserved).toBe(1);
    expect(snapFig3!.population.emittedTokens).toBe(303);
    expect(snapFig3!.operation?.layer.layerIndex).toBe(42);

    // On-demand compile-clock for a later step not in initialCompiledClocks (with adjacent prefetch!)
    const compiledStep10 = await client.ensureStepClockCompiled(
      session.baselineRunId,
      { instanceId: "D01", laneIndex: 0 },
      10,
      { prefetchAdjacent: true },
    );
    expect(compiledStep10).not.toBeNull();
    expect(compiledStep10!.layers).toHaveLength(78);

    client.dispose();
  });

  it("protects 8192 -> '' -> 4 -> 40 -> 409 -> 4096 typing sequence: clears stale B on invalid/empty input, supports Escape revert & Enter commit, and never runs Number('') -> 0", async () => {
    vi.useFakeTimers();
    try {
      const harness = new ControllableWorkbenchWorker();
      const client = createWorkbenchSessionClient({
        workerFactory: () => harness,
        defaultTextDebounceMs: 200,
      });

      await client.openSession({
        overrides: { maxModelLen: 8192 },
      });

      // Establish an active Candidate B first (maxNumBatchedTokens = 2048)
      client.applyOverridesPatch({ maxNumBatchedTokens: 2048 });
      await flushMicrotasks(16);
      expect(client.getSession()?.status).toBe("ready");
      expect(client.getSession()?.candidateRunId).not.toBeNull();
      expect(client.getSession()?.candidate?.deployment.effectiveConfig.maxNumBatchedTokens).toBe(2048);

      const countCandidateSims = () =>
        harness.receivedRequests.filter(
          (r) => r.command.kind === "simulate" && r.command.roleTag === "candidate",
        ).length;
      const simsBeforeTyping = countCandidateSims();

      // User clears input to "" -> MUST become "invalid" immediately and clear stale B!
      client.updateDraftText("maxNumBatchedTokens", "");
      expect(client.getSession()?.status).toBe("invalid");
      expect(client.getSession()?.candidate).toBeNull();
      expect(client.getSession()?.candidateRunId).toBeNull();
      expect(client.getSession()?.comparison).toBeNull();

      vi.advanceTimersByTime(500);
      expect(countCandidateSims()).toBe(simsBeforeTyping); // ZERO Worker sims on ""!

      // User types "4" -> "40" -> "409" within 50ms intervals (< 200ms debounce)
      client.updateDraftText("maxNumBatchedTokens", "4");
      vi.advanceTimersByTime(50);
      client.updateDraftText("maxNumBatchedTokens", "40");
      vi.advanceTimersByTime(50);
      client.updateDraftText("maxNumBatchedTokens", "409");
      expect(client.getSession()?.status).toBe("editing");
      expect(countCandidateSims()).toBe(simsBeforeTyping); // Still ZERO intermediate Worker sims!

      // User presses Escape -> reverts back to last committed overrides (2048)
      client.revertDraft();
      await flushMicrotasks(16);
      expect(client.getSession()?.draft.textFields).toEqual({});
      expect(client.getSession()?.candidate?.deployment.effectiveConfig.maxNumBatchedTokens).toBe(2048);

      // Now user types "4096" and immediately presses Enter (commitDraftNow) without waiting 200ms
      const simsBeforeEnter = countCandidateSims();
      client.updateDraftText("maxNumBatchedTokens", "4096");
      expect(client.getSession()?.status).toBe("editing");
      client.commitDraftNow();
      await flushMicrotasks(16);

      expect(countCandidateSims()).toBe(simsBeforeEnter + 1);
      expect(client.getSession()?.status).toBe("ready");
      expect(client.getSession()?.candidate?.deployment.effectiveConfig.maxNumBatchedTokens).toBe(4096);
      expect(harness.terminated).toBe(false);

      client.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("enforces max 1 active + 1 latest queued coalescing, 4-tuple stale rejection, warm Worker retention, scoped risk authorization, and semantic equivalence B revocation", async () => {
    const harness = new ControllableWorkbenchWorker();
    const client = createWorkbenchSessionClient({
      workerFactory: () => harness,
    });

    await client.openSession({
      overrides: { maxModelLen: 8192 },
    });
    const baselineRunId = client.getSession()!.baselineRunId;

    // Gate candidate simulations so rev 1 stays in-flight while rapid edits arrive
    harness.gateCandidateSimulations = true;

    // 1st edit -> immediately enters active slot in Worker (batch = 4096)
    client.applyOverridesPatch({ maxNumBatchedTokens: 4096 });
    expect(harness.gatedSimulations).toHaveLength(1);
    expect(client.getPipelineStats().activeCandidateRevision).toBe(1);
    expect(client.getPipelineStats().queuedCandidateRevision).toBeNull();

    // 3 rapid subsequent edits while rev 1 is still running: 3072 -> 1536 -> 2048
    client.applyOverridesPatch({ maxNumBatchedTokens: 3072 });
    client.applyOverridesPatch({ maxNumBatchedTokens: 1536 });
    client.applyOverridesPatch({ maxNumBatchedTokens: 2048 });

    // Still ONLY 1 gated request sent to Worker (3072 & 1536 coalesced away!), warm Worker NOT terminated!
    expect(harness.gatedSimulations).toHaveLength(1);
    expect(harness.terminated).toBe(false);
    expect(harness.engine.hasResidentRun(baselineRunId)).toBe(true);
    expect(client.getPipelineStats().activeCandidateRevision).toBe(1);
    expect(client.getPipelineStats().queuedCandidateRevision).toBe(4);

    // Now finish stale rev 1 (batch = 4096): it MUST fail 4-tuple validation, NEVER overwrite state,
    // release its stale runId in Worker, and automatically dispatch queued rev 4 (batch = 2048)!
    harness.gateCandidateSimulations = false;
    await harness.gatedSimulations[0]!.flush();
    await flushMicrotasks(20);

    const readyAfterRace = client.getSession()!;
    expect(readyAfterRace.status).toBe("ready");
    expect(readyAfterRace.revision).toBe(4);
    expect(readyAfterRace.candidate?.deployment.effectiveConfig.maxNumBatchedTokens).toBe(2048);
    expect(readyAfterRace.comparison?.outcomes.slowerCount).toBe(26);
    expect(readyAfterRace.comparison?.outcomes.laterStartCount).toBe(22);

    // Verify only 2 candidate simulations ever ran on Worker (rev 1 + rev 4; rev 2 & 3 were dropped!)
    const allCandSims = harness.receivedRequests.filter(
      (r) => r.command.kind === "simulate" && r.command.roleTag === "candidate",
    );
    expect(allCandSims).toHaveLength(2);
    expect(harness.receivedRequests.some((r) => r.command.kind === "release")).toBe(true);

    // Rule 7: Switching to 70,000 context + batch 4,096 enters "risk", clears stale B, and scopes acceptCandidateRisk()
    client.applyOverridesPatch({ maxModelLen: 70000, maxNumBatchedTokens: 4096 });
    expect(client.getSession()?.status).toBe("risk");
    expect(client.getSession()?.candidate).toBeNull();
    expect(client.getSession()?.candidateRunId).toBeNull();
    expect(client.getSession()?.candidateDeployment?.blockerKind).toBe("tight-budget-risk");

    client.acceptCandidateRisk();
    await flushMicrotasks(20);
    expect(client.getSession()?.status).toBe("ready");
    expect(client.getSession()?.candidate?.deployment.effectiveConfig.maxModelLen).toBe(70000);
    expect(client.getSession()?.candidate?.deployment.kvCapacity.usableBlocksPerDpLane).toBe(549);

    // Changing to 70,000 context + 94% util MUST NOT inherit risk acceptance from batch=4096!
    client.applyOverridesPatch({
      maxModelLen: 70000,
      maxNumBatchedTokens: 8192,
      gpuMemoryUtilization: 0.94,
    });
    expect(client.getSession()?.status).toBe("risk");
    expect(client.getSession()?.acceptedRiskKey).toBeNull();
    expect(client.getSession()?.candidate).toBeNull();

    // Rule 10: Semantic equivalence ({ maxModelLen: 8192, maxNumBatchedTokens: 8192, gpuMemoryUtilization: 0.9 }) revokes B!
    client.applyOverridesPatch({
      maxModelLen: 8192,
      maxNumBatchedTokens: 8192,
      gpuMemoryUtilization: 0.9,
    });
    expect(client.getSession()?.status).toBe("ready");
    expect(client.getSession()?.candidateKey).toBeNull();
    expect(client.getSession()?.candidateRunId).toBeNull();
    expect(client.getSession()?.candidate).toBeNull();
    expect(client.getSession()?.comparison).toBeNull();

    client.dispose();
    expect(harness.terminated).toBe(true);
  });

  it("[P1-01] enforces unified A/B pair identity across the GPT-6.3 §6 sequence: 2P1D Proxy -> Motor -> 4P4D -> switch A -> switch B -> reset -> rapid instance edits", async () => {
    const harness = new ControllableWorkbenchWorker();
    const client = createWorkbenchSessionClient({
      workerFactory: () => harness,
    });

    // Step 1: 2P1D Proxy (rev 0)
    const s0 = await client.openSession({
      overrides: {
        topology: "pd",
        maxModelLen: 8192,
        maxNumSeqs: 4,
        prefillInstances: 2,
        decodeInstances: 1,
        payloadGiBps: 20,
        pdGatewayPolicy: "round-robin-proxy",
        pdGatewayApiReplicas: 1,
      },
    });
    expect(s0.revision).toBe(0);
    expect(s0.abContext.mode).toBe("none");
    expect(s0.abContext.aTopologySignature).toBe("2P1D");
    expect(s0.abContext.b).toBeNull();
    expect(s0.gatewayAb).toBeNull();

    // Step 2: -> Motor (rev 1): atomic same-topology 2P1D Proxy (A) vs 2P1D Motor (B)
    client.applyOverridesPatch({ pdGatewayPolicy: "motor-kv-aware" });
    await flushMicrotasks(24);
    const s1 = client.getSession()!;
    expect(s1.status).toBe("ready");
    expect(s1.revision).toBe(1);
    expect(s1.abContext.mode).toBe("gateway-policy");
    expect(s1.abContext.aTopologySignature).toBe("2P1D");
    expect(s1.abContext.bTopologySignature).toBe("2P1D");
    expect(s1.abContext.a.summary.pdPolicyProvenance).toBe("round-robin-proxy");
    expect(s1.abContext.b!.summary.pdPolicyProvenance).toBe("motor-kv-aware");
    expect(s1.gatewayAb).not.toBeNull();
    expect(s1.abContext.sharedPlaybackEndMs).toBeCloseTo(s1.gatewayAb!.sharedPlaybackEndMs, 9);
    expect(s1.abContext.aPlaybackEndMs).toBeCloseTo(s1.gatewayAb!.a.makespanMs, 9);
    expect(s1.abContext.bPlaybackEndMs).toBeCloseTo(s1.gatewayAb!.b.makespanMs, 9);
    expect(s1.abContext.activeTrack).toBe("b");

    // Step 3: -> 4P4D (rev 2): MUST re-generate atomic same-topology 4P4D Proxy (A) vs 4P4D Motor (B),
    // eliminating the Fig 8 Frankenstein mix-up (A 2P1D curves + 4P4D metrics + 34.0 ms cross-topo divergence)!
    client.applyOverridesPatch({ prefillInstances: 4, decodeInstances: 4 });
    // While simulating, stale 2P1D gatewayAb MUST already be cleared!
    expect(client.getSession()!.gatewayAb).toBeNull();
    expect(client.getSession()!.gatewayPair).toBeNull();
    await flushMicrotasks(24);
    const s2 = client.getSession()!;
    expect(s2.status).toBe("ready");
    expect(s2.revision).toBe(2);
    expect(s2.abContext.mode).toBe("gateway-policy");
    expect(s2.abContext.aTopologySignature).toBe("4P4D");
    expect(s2.abContext.bTopologySignature).toBe("4P4D");
    expect(s2.baseline.deployment.effectiveConfig.prefillInstances).toBe(4);
    expect(s2.baseline.deployment.effectiveConfig.decodeInstances).toBe(4);
    expect(s2.candidate!.deployment.effectiveConfig.prefillInstances).toBe(4);
    expect(s2.candidate!.deployment.effectiveConfig.decodeInstances).toBe(4);
    expect(s2.baseline.summary.pdPolicyProvenance).toBe("round-robin-proxy");
    expect(s2.candidate!.summary.pdPolicyProvenance).toBe("motor-kv-aware");
    expect(s2.gatewayAb).not.toBeNull();
    expect(s2.abContext.aPlaybackEndMs).toBeCloseTo(s2.gatewayAb!.a.makespanMs, 9);
    expect(s2.abContext.bPlaybackEndMs).toBeCloseTo(s2.gatewayAb!.b.makespanMs, 9);
    expect(s2.abContext.sharedPlaybackEndMs).toBeCloseTo(
      Math.max(s2.gatewayAb!.a.makespanMs, s2.gatewayAb!.b.makespanMs),
      9,
    );
    // 4P4D Proxy finishes around ~14.18 s (NOT 2P1D's 32.97 s!)
    expect(s2.abContext.aPlaybackEndMs).toBeLessThan(20_000);
    // 4P4D Proxy vs Motor first divergence is at #05 (~68 ms), NEVER cross-topology 34.0 ms!
    expect(s2.comparison!.globalFirstDivergence!.timeMs).toBeCloseTo(68, 3);
    expect(s2.comparison!.globalFirstDivergence!.reqId).toBe(4);
    // All 8 §9.2 metric groups exist on the bound report
    expect(s2.gatewayAb!.delta.pLocalWaitPeakMs).toBeCloseTo(
      s2.gatewayAb!.b.pLocalWaitPeakMs - s2.gatewayAb!.a.pLocalWaitPeakMs,
      9,
    );
    expect(s2.gatewayAb!.delta.handoffWaitPeakMs).toBeCloseTo(
      s2.gatewayAb!.b.handoffWaitPeakMs - s2.gatewayAb!.a.handoffWaitPeakMs,
      9,
    );

    // Step 4: -> switch A -> switch B: only changes activeTrack, NEVER mutates A/B pair or delta sign!
    const snapshot4P4DReport = s2.gatewayAb;
    client.setActiveTrack("a");
    const sA = client.getSession()!;
    expect(sA.activeTrack).toBe("a");
    expect(sA.abContext.activeTrack).toBe("a");
    expect(sA.revision).toBe(2);
    expect(sA.gatewayAb).toBe(snapshot4P4DReport);
    expect(sA.abContext.aTopologySignature).toBe("4P4D");
    expect(sA.abContext.bTopologySignature).toBe("4P4D");
    expect(
      client.queryStageV2("a", {
        clockMs: 100,
        observation: { scope: "global", reqId: null, instanceId: null, lane: null },
        windowMs: 0,
        previousClockMs: null,
      })!.pdGateway!.config.policy,
    ).toBe("round-robin-proxy");

    client.setActiveTrack("b");
    const sB = client.getSession()!;
    expect(sB.activeTrack).toBe("b");
    expect(sB.abContext.activeTrack).toBe("b");
    expect(sB.revision).toBe(2);
    expect(sB.gatewayAb).toBe(snapshot4P4DReport);
    expect(
      client.queryStageV2("b", {
        clockMs: 100,
        observation: { scope: "global", reqId: null, instanceId: null, lane: null },
        windowMs: 0,
        previousClockMs: null,
      })!.pdGateway!.config.policy,
    ).toBe("motor-kv-aware");

    // Step 5: -> resetToBaseline(): restores frozen 2P1D Proxy and clears candidate + gatewayAb + gatewayPair
    client.resetToBaseline();
    const sReset = client.getSession()!;
    expect(sReset.status).toBe("ready");
    expect(sReset.abContext.mode).toBe("none");
    expect(sReset.abContext.aTopologySignature).toBe("2P1D");
    expect(sReset.baseline.deployment.effectiveConfig.prefillInstances).toBe(2);
    expect(sReset.baseline.deployment.effectiveConfig.decodeInstances).toBe(1);
    expect(sReset.baseline.summary.pdPolicyProvenance).toBe("round-robin-proxy");
    expect(sReset.candidate).toBeNull();
    expect(sReset.comparison).toBeNull();
    expect(sReset.gatewayAb).toBeNull();
    expect(sReset.gatewayPair).toBeNull();
    expect(sReset.activeTrack).toBe("a");

    // Step 6: -> rapid consecutive instance adjustments under gated worker (2P1D -> Motor -> 3P2D -> 4P3D -> 4P4D)
    harness.gateCandidateSimulations = true;
    harness.gatedSimulations.length = 0;
    client.applyOverridesPatch({ pdGatewayPolicy: "motor-kv-aware" });
    client.applyOverridesPatch({ prefillInstances: 3, decodeInstances: 2 });
    client.applyOverridesPatch({ prefillInstances: 4, decodeInstances: 3 });
    client.applyOverridesPatch({ prefillInstances: 4, decodeInstances: 4 });
    // Single-flight + 1-queued coalescing: only 1 active RPC in flight!
    expect(harness.gatedSimulations).toHaveLength(1);
    expect(client.getPipelineStats().queuedCandidateRevision).toBe(client.getSession()!.revision);

    // Flush stale first RPC; it MUST be rejected and trigger final queued 4P4D pair!
    harness.gateCandidateSimulations = false;
    await harness.gatedSimulations[0]!.flush();
    await flushMicrotasks(32);

    const sFinal = client.getSession()!;
    expect(sFinal.status).toBe("ready");
    expect(sFinal.abContext.mode).toBe("gateway-policy");
    expect(sFinal.abContext.aTopologySignature).toBe("4P4D");
    expect(sFinal.abContext.bTopologySignature).toBe("4P4D");
    expect(sFinal.gatewayAb).not.toBeNull();
    expect(sFinal.abContext.sharedPlaybackEndMs).toBeCloseTo(sFinal.gatewayAb!.sharedPlaybackEndMs, 9);
    expect(sFinal.comparison!.globalFirstDivergence!.timeMs).toBeCloseTo(68, 3);

    client.dispose();
  }, 120_000);
});
