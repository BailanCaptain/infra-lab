import { type PdDeployPlanReport, pdClusterTotals } from "../../../modelspec/pdDeployCalculator";
import { pullBoundary } from "../../../modelspec/pdPayload";
import type { Execution } from "../clockSupport";
import {
  describe,
  type Job,
  limitsFromPlan,
  type MixedEnqueueEvent,
  type MixedStepTraceFrame,
} from "../events";
import { ensureKernelsLoaded, isKernelsLoaded } from "../kernels";
import { simulateMixedFleet } from "../mixedFleetStepper";
import { operatorClock, type StepBill } from "../operatorClock";
import type {
  PdAdmissionHoldSpan,
  PdGatewayConfig,
  PdGatewayDecisionEvent,
  PdReservationEvent,
  PdTransferRecord,
  PdWorkerStepTraceFrame,
} from "../pdEvents";
import { preparePullPlan } from "../pullPlan";
import { replayOperators } from "../simulatePlan";
import type { PdGatewayCandidate, PdGatewayDecision } from "../workbenchContracts";
import { evaluateWorkbenchDeployment } from "./deploymentEvaluator";
import { formatRequestLabel } from "./scriptParser";
import type {
  PdBlockedLaneDiagnostic,
  WorkbenchBoundPdHoldSpan,
  WorkbenchDeploymentInput,
  WorkbenchDeploymentReport,
  WorkbenchRequestLifecycle,
  WorkbenchSimulationRun,
  WorkbenchTimelineEventPin,
} from "./types";

export function formatMixedInstanceId(machineIndex: number): string {
  return `A${String(machineIndex + 1).padStart(2, "0")}`;
}

export function formatPdInstanceId(pool: "P" | "D", workerIndex: number): string {
  return `${pool}${String(workerIndex + 1).padStart(2, "0")}`;
}

export function remapMixedFrameToGlobal(
  frame: MixedStepTraceFrame<StepBill>,
  globalIds: readonly number[],
): MixedStepTraceFrame<StepBill> {
  return {
    ...frame,
    lanes: frame.lanes.map((lane) => ({
      ...lane,
      active: lane.active.map((a) => ({
        ...a,
        id: globalIds[a.id] ?? a.id,
      })),
      evicted: lane.evicted.map((id) => globalIds[id] ?? id),
      preemptions: lane.preemptions.map((p) => ({
        ...p,
        triggerReqId: globalIds[p.triggerReqId] ?? p.triggerReqId,
        evictedReqId: globalIds[p.evictedReqId] ?? p.evictedReqId,
      })),
      waiting: lane.waiting.map((id) => globalIds[id] ?? id),
      ...(lane.allWaitingIds ? { allWaitingIds: lane.allWaitingIds.map((id) => globalIds[id] ?? id) } : {}),
      ...(lane.pinnedHeadId !== undefined
        ? { pinnedHeadId: globalIds[lane.pinnedHeadId] ?? lane.pinnedHeadId }
        : {}),
    })),
  };
}

export interface WorkbenchSimulationOptions {
  /** Global client concurrency limit (closed-loop `C` or open-loop `clientCap`). Omitted preserves legacy `jobs.length`. */
  readonly clientConcurrency?: number;
  /** Optional client slot turnaround delay in ms. */
  readonly clientTurnaroundMs?: number;
  /** Optional execution mode switches (prequeue, reserveFullInput, graphPadding, etc.). */
  readonly execution?: Execution;
}

export function runMixedWorkbenchSimulation(
  deployment: WorkbenchDeploymentReport,
  simOptions?: WorkbenchSimulationOptions,
): WorkbenchSimulationRun {
  const jobs = deployment.jobs;
  const instanceCount = deployment.effectiveConfig.instanceCount;
  const conditionalEvidence =
    deployment.primaryPlan.fourQuestions.q2Capacity.oomStatus === "tight_budget_oom_risk" &&
    deployment.effectiveConfig.allowTightBudgetConditional
      ? ("conditional" as const)
      : undefined;
  const limits = limitsFromPlan(deployment.primaryPlan, conditionalEvidence);
  const execution = simOptions?.execution ?? {};
  const explicitConcurrency = simOptions?.clientConcurrency;

  const mixedInstances: {
    readonly instanceId: string;
    readonly machineIndex: number;
    readonly globalReqIds: readonly number[];
    readonly frames: readonly MixedStepTraceFrame<StepBill>[];
  }[] = [];

  const lifecycleByGlobalId = new Array<WorkbenchRequestLifecycle>(jobs.length);
  const mixedEnqueues = new Map<number, { readonly laneIndex: number; readonly enqueueMs: number }>();
  const assumptionsSet = new Set<string>();
  let totalPreemptions = 0;

  if (instanceCount > 1 && explicitConcurrency !== undefined) {
    const framesByMachine: MixedStepTraceFrame<StepBill>[][] = Array.from(
      { length: instanceCount },
      () => [],
    );
    const clock = operatorClock(deployment.primaryPlan, execution);
    const fleetResult = simulateMixedFleet(limits, jobs, clock, {
      instanceCount,
      clientConcurrency: explicitConcurrency,
      ...(simOptions?.clientTurnaroundMs !== undefined
        ? { clientTurnaroundMs: simOptions.clientTurnaroundMs }
        : {}),
      prequeue: !!execution.prequeue,
      reserveFullInput: execution.reserveFullInput !== false,
      ...(deployment.effectiveConfig.shortRequestFirst
        ? { shortRequestFirst: deployment.effectiveConfig.shortRequestFirst }
        : {}),
      onInstanceStepTrace: (m, frame) => {
        framesByMachine[m]!.push(frame);
      },
      onInstanceRequestEnqueued: (_m, ev) => {
        mixedEnqueues.set(
          ev.reqId,
          Object.freeze({
            laneIndex: ev.laneIndex,
            enqueueMs: ev.enqueueMs,
          }),
        );
      },
      onCriticalCost: (_m, cost) => {
        for (const note of cost.assumptions ?? []) assumptionsSet.add(note);
      },
    });
    totalPreemptions = fleetResult.preemptions;

    const writeMap = new Map<number, number[]>();
    const prefillWorkMap = new Map<number, number>();
    const decodeWorkMap = new Map<number, number>();
    for (const reqRes of fleetResult.requests) {
      writeMap.set(reqRes.id, []);
      prefillWorkMap.set(reqRes.id, 0);
      decodeWorkMap.set(reqRes.id, 0);
    }
    for (let m = 0; m < instanceCount; m++) {
      const frames = framesByMachine[m]!;
      for (const f of frames) {
        const dur = f.endMs - f.startMs;
        for (const lane of f.lanes) {
          for (const act of lane.active) {
            if (act.phase === "decode") {
              decodeWorkMap.set(act.id, (decodeWorkMap.get(act.id) ?? 0) + dur);
            } else {
              prefillWorkMap.set(act.id, (prefillWorkMap.get(act.id) ?? 0) + dur);
            }
            if (act.outputOrdinal > 0) {
              writeMap.get(act.id)?.push(f.endMs);
            }
          }
        }
      }
      mixedInstances.push(
        Object.freeze({
          instanceId: formatMixedInstanceId(m),
          machineIndex: m,
          globalReqIds: fleetResult.globalReqIdsByInstance[m]!,
          frames: Object.freeze(frames),
        }),
      );
    }
    for (const reqRes of fleetResult.requests) {
      const gid = reqRes.id;
      const job = jobs[gid]!;
      const m = fleetResult.assignedInstanceByReqId[gid] ?? 0;
      const prefillMs = prefillWorkMap.get(gid) ?? 0;
      const decodeMs = decodeWorkMap.get(gid) ?? 0;
      const waitPrefill = reqRes.startMs - reqRes.arrivalMs;
      const endToEndMs = reqRes.endMs - reqRes.arrivalMs;
      const stalledAfterAdmit = Math.max(0, reqRes.endMs - reqRes.startMs - prefillMs - decodeMs);
      lifecycleByGlobalId[gid] = Object.freeze({
        id: gid,
        label: formatRequestLabel(gid),
        arrivalMs: reqRes.arrivalMs,
        inputTokens: job.input,
        outputTokens: job.output,
        assignedInstanceId: formatMixedInstanceId(m),
        startMs: reqRes.startMs,
        prefillEndMs: reqRes.firstMs,
        firstTokenMs: reqRes.firstMs,
        endMs: reqRes.endMs,
        ttftMs: reqRes.ttftMs,
        tpotMs: reqRes.tpotMs,
        endToEndMs,
        preemptions: reqRes.preemptions,
        writeTimestampsMs: Object.freeze(writeMap.get(gid) ?? []),
        durationsMs: Object.freeze({
          waitPrefill,
          prefill: prefillMs,
          waitTransfer: 0,
          transfer: 0,
          waitDecode: 0,
          decode: decodeMs,
          stalledAfterAdmit,
        }),
      });
    }
  } else
    for (let m = 0; m < instanceCount; m++) {
      const instanceId = formatMixedInstanceId(m);
      const shardJobs: Job[] = [];
      const globalReqIds: number[] = [];
      for (let gid = 0; gid < jobs.length; gid++) {
        if (gid % instanceCount === m) {
          shardJobs.push(jobs[gid]!);
          globalReqIds.push(gid);
        }
      }
      if (shardJobs.length === 0) {
        mixedInstances.push(
          Object.freeze({
            instanceId,
            machineIndex: m,
            globalReqIds: Object.freeze([]),
            frames: Object.freeze([]),
          }),
        );
        continue;
      }

      const frames: MixedStepTraceFrame<StepBill>[] = [];
      const report = replayOperators(
        deployment.primaryPlan,
        limits,
        shardJobs,
        explicitConcurrency ?? shardJobs.length,
        execution,
        undefined,
        {
          onStepTrace: (f) => frames.push(remapMixedFrameToGlobal(f, globalReqIds)),
          onRequestEnqueued: (ev: MixedEnqueueEvent) => {
            const gid = globalReqIds[ev.reqId] ?? ev.reqId;
            mixedEnqueues.set(
              gid,
              Object.freeze({
                laneIndex: ev.laneIndex,
                enqueueMs: ev.enqueueMs,
              }),
            );
          },
          ...(deployment.effectiveConfig.shortRequestFirst
            ? { shortRequestFirst: deployment.effectiveConfig.shortRequestFirst }
            : {}),
        },
      );
      for (const a of report.assumptions) assumptionsSet.add(a);
      for (const a of report.planAssumptions) assumptionsSet.add(a);
      totalPreemptions += report.preemptions;

      const writeMap = new Map<number, number[]>();
      const prefillWorkMap = new Map<number, number>();
      const decodeWorkMap = new Map<number, number>();
      const firstMsByGid = new Map<number, number>();
      for (const reqRes of report.requests) {
        const gid = globalReqIds[reqRes.id]!;
        firstMsByGid.set(gid, reqRes.firstMs);
        writeMap.set(gid, []);
        prefillWorkMap.set(gid, 0);
        decodeWorkMap.set(gid, 0);
      }

      for (const f of frames) {
        const dur = f.endMs - f.startMs;
        for (const lane of f.lanes) {
          for (const act of lane.active) {
            const firstMs = firstMsByGid.get(act.id);
            if (firstMs === undefined) continue;
            if (act.phase === "decode") {
              decodeWorkMap.set(act.id, (decodeWorkMap.get(act.id) ?? 0) + dur);
            } else {
              prefillWorkMap.set(act.id, (prefillWorkMap.get(act.id) ?? 0) + dur);
            }
            if (act.outputOrdinal > 0) {
              writeMap.get(act.id)!.push(f.endMs);
            }
          }
        }
      }

      for (const reqRes of report.requests) {
        const gid = globalReqIds[reqRes.id]!;
        const job = jobs[gid]!;
        const writes = writeMap.get(gid) ?? [];
        const prefillMs = prefillWorkMap.get(gid) ?? 0;
        const decodeMs = decodeWorkMap.get(gid) ?? 0;
        const waitPrefill = reqRes.startMs - reqRes.arrivalMs;
        const endToEndMs = reqRes.endMs - reqRes.arrivalMs;
        const stalledAfterAdmit = Math.max(0, reqRes.endMs - reqRes.startMs - prefillMs - decodeMs);
        lifecycleByGlobalId[gid] = Object.freeze({
          id: gid,
          label: formatRequestLabel(gid),
          arrivalMs: reqRes.arrivalMs,
          inputTokens: job.input,
          outputTokens: job.output,
          assignedInstanceId: instanceId,
          startMs: reqRes.startMs,
          prefillEndMs: reqRes.firstMs,
          firstTokenMs: reqRes.firstMs,
          endMs: reqRes.endMs,
          ttftMs: reqRes.ttftMs,
          tpotMs: reqRes.tpotMs,
          endToEndMs,
          preemptions: reqRes.preemptions,
          writeTimestampsMs: Object.freeze(writes),
          durationsMs: Object.freeze({
            waitPrefill,
            prefill: prefillMs,
            waitTransfer: 0,
            transfer: 0,
            waitDecode: 0,
            decode: decodeMs,
            stalledAfterAdmit,
          }),
        });
      }

      mixedInstances.push(
        Object.freeze({
          instanceId,
          machineIndex: m,
          globalReqIds: Object.freeze(globalReqIds),
          frames: Object.freeze(frames),
        }),
      );
    }

  const requests = Object.freeze(lifecycleByGlobalId);
  const minArrival = requests.reduce((mn, r) => Math.min(mn, r.arrivalMs), Infinity);
  const firstArrivalMs = Number.isFinite(minArrival) ? minArrival : 0;
  const maxEnd = requests.reduce((mx, r) => Math.max(mx, r.endMs), 0);
  const playbackEndMs = maxEnd;
  const makespanDurationMs = Math.max(1e-9, playbackEndMs - firstArrivalMs);
  const totalOutputTokens = jobs.reduce((s, j) => s + j.output, 0);
  const throughputTokPerSec = (totalOutputTokens * 1000) / makespanDurationMs;
  const throughputPerCardTokPerSec = throughputTokPerSec / deployment.hardware.totalPhysicalCards;
  const ttftStats = describe(requests.map((r) => r.ttftMs))!;
  const tpotSamples = requests.flatMap((r) => (r.tpotMs === null ? [] : [r.tpotMs]));
  const tpotStats = tpotSamples.length > 0 ? describe(tpotSamples) : null;

  // Compute exact global waiting peak across arrival and step timestamps
  const candidateTimes = new Set<number>();
  for (const r of requests) {
    candidateTimes.add(r.arrivalMs);
    candidateTimes.add(r.startMs);
  }
  for (const inst of mixedInstances) {
    for (const f of inst.frames) {
      candidateTimes.add(f.startMs);
      candidateTimes.add(f.endMs);
    }
  }
  const sortedTimes = [...candidateTimes].sort((a, b) => a - b);
  let peakWaitingCount = 0;
  let peakWaitingClockMs = 0;
  for (const t of sortedTimes) {
    let waitingNow = 0;
    for (const inst of mixedInstances) {
      // Find active frame covering t (startMs <= t < endMs)
      const activeFrame = inst.frames.find((f) => f.startMs <= t && t < f.endMs);
      if (activeFrame) {
        for (const lane of activeFrame.lanes) waitingNow += lane.waiting.length;
        for (const gid of inst.globalReqIds) {
          const r = requests[gid]!;
          if (r.arrivalMs > activeFrame.startMs && r.arrivalMs <= t && r.startMs > t) {
            waitingNow++;
          }
        }
      } else {
        for (const gid of inst.globalReqIds) {
          const r = requests[gid]!;
          if (r.arrivalMs <= t && t < r.startMs) waitingNow++;
        }
      }
    }
    if (waitingNow > peakWaitingCount) {
      peakWaitingCount = waitingNow;
      peakWaitingClockMs = t;
    }
  }

  const eventPins: WorkbenchTimelineEventPin[] = [];
  let firstKvPin: WorkbenchTimelineEventPin | null = null;
  let firstPreemptPin: WorkbenchTimelineEventPin | null = null;
  let firstRebuildPin: WorkbenchTimelineEventPin | null = null;

  for (const inst of mixedInstances) {
    for (const f of inst.frames) {
      for (const lane of f.lanes) {
        if (!firstKvPin && lane.blockReason === "kv" && lane.waiting.length > 0) {
          const reqId = lane.waiting[0]!;
          firstKvPin = Object.freeze({
            id: "first-kv-wait",
            kind: "first-kv-wait",
            clockMs: f.startMs,
            label: "首次等 KV",
            detail: `${inst.instanceId} 队首 ${formatRequestLabel(reqId)} 因剩余 KV 块不足暂缓入批`,
            relatedReqId: reqId,
            relatedInstanceId: inst.instanceId,
          });
        }
        if (!firstPreemptPin && lane.preemptions.length > 0 && lane.evicted.length > 0) {
          const reqId = lane.evicted[0]!;
          firstPreemptPin = Object.freeze({
            id: "first-preempt",
            kind: "first-preempt",
            clockMs: f.startMs,
            label: "首次抢占",
            detail: `${inst.instanceId} KV 块触顶，驱逐在算序列 ${formatRequestLabel(reqId)}`,
            relatedReqId: reqId,
            relatedInstanceId: inst.instanceId,
          });
        }
        if (!firstRebuildPin) {
          const reb = lane.active.find((a) => a.phase === "rebuild");
          if (reb) {
            firstRebuildPin = Object.freeze({
              id: "first-rebuild",
              kind: "first-rebuild",
              clockMs: f.startMs,
              label: "首次重算恢复",
              detail: `${inst.instanceId} 被抢占请求 ${formatRequestLabel(reb.id)} 重新入批恢复前缀`,
              relatedReqId: reb.id,
              relatedInstanceId: inst.instanceId,
            });
          }
        }
      }
    }
  }

  const earliestFirst = requests.reduce(
    (best, r) => (r.firstTokenMs < best.firstTokenMs ? r : best),
    requests[0]!,
  );
  eventPins.push(
    Object.freeze({
      id: "first-token-out",
      kind: "first-token-out",
      clockMs: earliestFirst.firstTokenMs,
      label: "首字产出",
      detail: `${earliestFirst.label} 产出整批首个输出 Token`,
      relatedReqId: earliestFirst.id,
      relatedInstanceId: earliestFirst.assignedInstanceId,
    }),
  );
  if (peakWaitingCount > 0) {
    eventPins.push(
      Object.freeze({
        id: "queue-peak",
        kind: "queue-peak",
        clockMs: peakWaitingClockMs,
        label: "排队峰值",
        detail: `${peakWaitingCount} 条请求同时在队列等待准入`,
      }),
    );
  }
  if (firstKvPin) eventPins.push(firstKvPin);
  if (firstPreemptPin) eventPins.push(firstPreemptPin);
  if (firstRebuildPin) eventPins.push(firstRebuildPin);
  eventPins.push(
    Object.freeze({
      id: "batch-complete",
      kind: "batch-complete",
      clockMs: maxEnd,
      label: "全批收尾",
      detail: `${jobs.length} 条请求全部生成完毕（总输出 ${totalOutputTokens} Token）`,
    }),
  );
  eventPins.sort((a, b) => a.clockMs - b.clockMs);

  const recommendedInitialClockMs =
    peakWaitingCount > 0
      ? peakWaitingClockMs
      : (firstPreemptPin?.clockMs ?? firstKvPin?.clockMs ?? earliestFirst.firstTokenMs);

  return Object.freeze({
    deployment,
    topology: "mixed",
    jobs,
    playbackEndMs,
    makespanDurationMs,
    firstArrivalMs,
    pdPolicyProvenance: null,
    metrics: Object.freeze({
      elapsedMs: playbackEndMs,
      playbackEndMs,
      makespanDurationMs,
      firstArrivalMs,
      ttftP95Ms: ttftStats.p95,
      ttftP50Ms: ttftStats.p50,
      ttftMeanMs: ttftStats.mean,
      tpotP95Ms: tpotStats?.p95 ?? null,
      tpotP50Ms: tpotStats?.p50 ?? null,
      tpotMeanMs: tpotStats?.mean ?? null,
      throughputTokPerSec,
      throughputPerCardTokPerSec,
      totalRequests: jobs.length,
      totalOutputTokens,
      peakWaitingCount,
      preemptions: totalPreemptions,
    }),
    requests,
    eventPins: Object.freeze(eventPins),
    recommendedInitialClockMs,
    exactRecommendedInitialClockMs: recommendedInitialClockMs,
    assumptions: Object.freeze([...assumptionsSet]),
    _internal: Object.freeze({
      mixedInstances: Object.freeze(mixedInstances),
      mixedEnqueues,
      pdWorkers: Object.freeze([]),
      pdReservations: Object.freeze([]),
      pdHolds: Object.freeze([]),
      pdPayloadBytesByReq: Object.freeze([]),
    }),
  });
}

export function evaluatePdBlockedLanes(
  pool: "P" | "D",
  lanes: readonly PdAdmissionHoldSpan["lanes"][number][],
  neededBlocks: number,
  reqLabel: string,
  refClockMs: number,
  resolveReleaseMs: (reqId: number) => number | null,
): {
  readonly blockedByInstanceId: string;
  readonly primaryReason: "seq" | "kv" | "state_slots";
  readonly combinedReasonMask: number;
  readonly reasonDetail: string;
  readonly earliestReleaseReqId: number | null;
  readonly expectedReleaseMs: number | null;
  readonly laneDiagnostics: readonly PdBlockedLaneDiagnostic[];
} {
  const lanesPerWorker = new Map<number, number>();
  for (const l of lanes) {
    lanesPerWorker.set(l.workerIndex, (lanesPerWorker.get(l.workerIndex) ?? 0) + 1);
  }

  const diagnostics: PdBlockedLaneDiagnostic[] = [];
  let combinedReasonMask = 0;
  let globalEarliestReqId: number | null = null;
  let globalExpectedReleaseMs: number | null = null;
  let unlockingDiag: PdBlockedLaneDiagnostic | null = null;

  for (const lane of lanes) {
    const instanceId = formatPdInstanceId(pool, lane.workerIndex);
    const multiDpOnWorker = (lanesPerWorker.get(lane.workerIndex) ?? 1) > 1;
    const lanePrefix = multiDpOnWorker ? `${instanceId}·DP${lane.laneIndex}` : instanceId;
    const seqFull = lane.reservedSeqs >= lane.maxSeqs;
    const kvShort = lane.usedBlocks + neededBlocks > lane.totalBlocks;
    const slotsFull = lane.stateSlots !== undefined && lane.reservedSeqs + lane.heldSeqs >= lane.stateSlots;
    const mask = Number(seqFull) + 2 * Number(kvShort) + 4 * Number(slotsFull) || lane.reasonMask;
    combinedReasonMask |= mask;
    const blockingReason: "seq" | "kv" | "state_slots" =
      (mask & 1) !== 0 ? "seq" : (mask & 4) !== 0 ? "state_slots" : (mask & 2) !== 0 ? "kv" : "seq";

    let laneEarliestReqId: number | null = null;
    let laneExpectedReleaseMs: number | null = null;
    for (const occId of lane.occupyingReqIds) {
      const rel = resolveReleaseMs(occId);
      if (
        rel !== null &&
        rel >= refClockMs - 1e-6 &&
        (laneExpectedReleaseMs === null || rel < laneExpectedReleaseMs)
      ) {
        laneExpectedReleaseMs = rel;
        laneEarliestReqId = occId;
      }
    }

    let summary: string;
    if (mask === 0) {
      summary = `${lanePrefix} 准入资源充足（序列 ${lane.reservedSeqs}/${lane.maxSeqs}，KV ${lane.usedBlocks}/${lane.totalBlocks} 块）`;
    } else if ((mask & 1) !== 0 && (mask & 2) !== 0) {
      summary = `${lanePrefix} 并发序列槽位满载（${lane.reservedSeqs}/${lane.maxSeqs}）且剩余 KV 块不足（已用 ${lane.usedBlocks}/${lane.totalBlocks} 块，需 ${neededBlocks} 块）`;
    } else if ((mask & 1) !== 0) {
      summary = `${lanePrefix} 并发序列槽位满载（${lane.reservedSeqs}/${lane.maxSeqs}）`;
    } else if ((mask & 4) !== 0) {
      summary = `${lanePrefix} 线性注意力状态槽已满${lane.stateSlots !== undefined ? `（${lane.reservedSeqs + lane.heldSeqs}/${lane.stateSlots}）` : ""}`;
    } else {
      summary =
        lanes.length === 1
          ? `${lanePrefix} 可用 KV 块不足（已用 ${lane.usedBlocks}/${lane.totalBlocks} 块，拉取 ${reqLabel} 需 ${neededBlocks} 块）`
          : `${lanePrefix} 可用 KV 块不足（已用 ${lane.usedBlocks}/${lane.totalBlocks} 块，需 ${neededBlocks} 块）`;
    }

    const diag: PdBlockedLaneDiagnostic = Object.freeze({
      instanceId,
      workerIndex: lane.workerIndex,
      laneIndex: lane.laneIndex,
      blockingReason,
      reasonMask: mask,
      usedSeqs: lane.reservedSeqs,
      heldSeqs: lane.heldSeqs,
      maxSeqs: lane.maxSeqs,
      usedBlocks: lane.usedBlocks,
      totalBlocks: lane.totalBlocks,
      neededBlocks,
      ...(lane.stateSlots !== undefined ? { stateSlots: lane.stateSlots } : {}),
      occupyingReqIds: Object.freeze([...lane.occupyingReqIds]),
      earliestReleaseReqId: laneEarliestReqId,
      expectedReleaseMs: laneExpectedReleaseMs,
      summary,
    });
    diagnostics.push(diag);

    if (
      mask > 0 &&
      laneExpectedReleaseMs !== null &&
      (globalExpectedReleaseMs === null || laneExpectedReleaseMs < globalExpectedReleaseMs - 1e-9)
    ) {
      globalExpectedReleaseMs = laneExpectedReleaseMs;
      globalEarliestReqId = laneEarliestReqId;
      unlockingDiag = diag;
    }
  }

  const chosenDiag = unlockingDiag ?? diagnostics.find((d) => d.reasonMask > 0) ?? diagnostics[0] ?? null;
  const blockedByInstanceId = chosenDiag?.instanceId ?? formatPdInstanceId(pool, 0);
  const primaryReason = chosenDiag?.blockingReason ?? "seq";
  const reasonDetail =
    diagnostics.length <= 1
      ? (diagnostics[0]?.summary ?? `${blockedByInstanceId} 准入资源已满`)
      : diagnostics.map((d) => d.summary).join("；");

  return {
    blockedByInstanceId,
    primaryReason,
    combinedReasonMask,
    reasonDetail,
    earliestReleaseReqId: globalEarliestReqId,
    expectedReleaseMs: globalExpectedReleaseMs,
    laneDiagnostics: Object.freeze(diagnostics),
  };
}

export function sameNumberArray(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function runPdWorkbenchSimulation(
  deployment: WorkbenchDeploymentReport,
  simOptions?: WorkbenchSimulationOptions,
): WorkbenchSimulationRun {
  const pdPlan = deployment.pdPlan;
  if (!pdPlan || !deployment.decodePlan) {
    throw new Error("P/D 分池推演缺少有效的双池部署评估结果");
  }
  if (pdPlan.connector !== "MooncakeConnectorV1") {
    throw new Error(
      `逐层算子动态回放仅支持 MooncakeConnectorV1 跨池拉取协议（当前连接器为 ${pdPlan.connector}）。`,
    );
  }
  const jobs = deployment.jobs;
  const P = deployment.effectiveConfig.prefillInstances;
  const D = deployment.effectiveConfig.decodeInstances;
  const payloadGiBps = deployment.effectiveConfig.payloadGiBps;
  const conditionalEvidence =
    (deployment.primaryPlan.fourQuestions.q2Capacity.oomStatus === "tight_budget_oom_risk" ||
      deployment.decodePlan.fourQuestions.q2Capacity.oomStatus === "tight_budget_oom_risk") &&
    deployment.effectiveConfig.allowTightBudgetConditional
      ? ("conditional" as const)
      : undefined;

  const t = pdPlan.clusterTotals;
  const needsNormalizedPrepare =
    t.totalNodes !==
    t.prefillInstances * pdPlan.prefillPlan.placement.nodes +
      t.decodeInstances * pdPlan.decodePlan.placement.nodes;
  const pdForPrepare: PdDeployPlanReport = needsNormalizedPrepare
    ? { ...pdPlan, clusterTotals: pdClusterTotals(pdPlan.prefillPlan, pdPlan.decodePlan, 1, 1) }
    : pdPlan;

  const pdPayloadBytesByReq = jobs.map((j) => pullBoundary(pdPlan, j.input).payload.loadBytes);
  const pdReservations: PdReservationEvent[] = [];
  const rawWorkerFrames: PdWorkerStepTraceFrame[] = [];
  const mergedHolds: PdAdmissionHoldSpan[] = [];
  const gatewayEvents: PdGatewayDecisionEvent[] = [];
  const pdTransfers: PdTransferRecord[] = [];
  const policy = deployment.effectiveConfig.pdGatewayPolicy;
  const pdGatewayConfig: PdGatewayConfig | null = policy
    ? Object.freeze({
        policy,
        apiReplicas: Math.max(1, Math.floor(deployment.effectiveConfig.pdGatewayApiReplicas ?? 1)),
      })
    : null;

  const prepared = preparePullPlan(pdForPrepare, jobs, {
    clientConcurrency: simOptions?.clientConcurrency ?? jobs.length,
    payloadGiBps,
    ...(conditionalEvidence ? { evidence: conditionalEvidence } : {}),
  });

  const sim = prepared.run(P, D, payloadGiBps, {
    ...(deployment.effectiveConfig.shortRequestFirst
      ? { shortRequestFirst: deployment.effectiveConfig.shortRequestFirst }
      : {}),
    ...(pdGatewayConfig ? { pdGateway: pdGatewayConfig } : {}),
    observer: {
      onReserve: (ev) => pdReservations.push(ev),
      onWorkerStep: (frame) => rawWorkerFrames.push(frame),
      onGatewayDecision: (ev) => gatewayEvents.push(ev),
      onTransferComplete: (rec) => pdTransfers.push(rec),
      onAdmissionHold: (span) => {
        const prev = mergedHolds.at(-1);
        const sameLaneReasons =
          prev !== undefined &&
          prev.lanes.length === span.lanes.length &&
          prev.lanes.every((pl, idx) => pl.reasonMask === span.lanes[idx]?.reasonMask);
        if (
          prev &&
          sameLaneReasons &&
          prev.pool === span.pool &&
          prev.headReqId === span.headReqId &&
          prev.sourcePrefillWorkerIndex === span.sourcePrefillWorkerIndex &&
          Math.abs(prev.endMs - span.startMs) < 1e-6 &&
          sameNumberArray(prev.occupyingReqIds, span.occupyingReqIds) &&
          sameNumberArray(prev.waitingReqIds, span.waitingReqIds)
        ) {
          mergedHolds[mergedHolds.length - 1] = {
            ...prev,
            endMs: span.endMs,
          };
        } else {
          mergedHolds.push(span);
        }
      },
    },
  });

  const pAssignByReq = new Map<number, number>();
  const dAssignByReq = new Map<number, number>();
  for (const rv of pdReservations) {
    if (rv.pool === "P") pAssignByReq.set(rv.reqId, rv.workerIndex);
    else dAssignByReq.set(rv.reqId, rv.workerIndex);
  }

  const pdWorkers: {
    readonly instanceId: string;
    readonly pool: "P" | "D";
    readonly workerIndex: number;
    readonly frames: readonly PdWorkerStepTraceFrame[];
  }[] = [];
  for (let wi = 0; wi < P; wi++) {
    pdWorkers.push(
      Object.freeze({
        instanceId: formatPdInstanceId("P", wi),
        pool: "P" as const,
        workerIndex: wi,
        frames: Object.freeze(rawWorkerFrames.filter((f) => f.pool === "P" && f.workerIndex === wi)),
      }),
    );
  }
  for (let wi = 0; wi < D; wi++) {
    pdWorkers.push(
      Object.freeze({
        instanceId: formatPdInstanceId("D", wi),
        pool: "D" as const,
        workerIndex: wi,
        frames: Object.freeze(rawWorkerFrames.filter((f) => f.pool === "D" && f.workerIndex === wi)),
      }),
    );
  }

  const writeMap = new Map<number, number[]>();
  for (let gid = 0; gid < jobs.length; gid++) writeMap.set(gid, []);
  for (const f of rawWorkerFrames) {
    if (f.pool !== "D") continue;
    for (const lane of f.lanes) {
      for (const s of lane.scheduled) {
        writeMap.get(s.id)?.push(f.endMs);
      }
    }
  }

  const reqById = new Map(sim.requests.map((r) => [r.id, r]));
  const requests: WorkbenchRequestLifecycle[] = sim.requests.map((r) => {
    const pIdx = pAssignByReq.get(r.id) ?? 0;
    const dIdx = dAssignByReq.get(r.id) ?? 0;
    const decodeWorkMs = r.firstStepMs + (r.endMs - r.firstMs);
    const endToEndMs = r.endMs - r.arrivalMs;
    const sumStages =
      r.waitPrefillMs + r.prefillMs + r.waitTransferMs + r.transferMs + r.waitDecodeMs + decodeWorkMs;
    return Object.freeze({
      id: r.id,
      label: formatRequestLabel(r.id),
      arrivalMs: r.arrivalMs,
      inputTokens: jobs[r.id]!.input,
      outputTokens: jobs[r.id]!.output,
      assignedInstanceId: formatPdInstanceId("P", pIdx),
      decodeInstanceId: formatPdInstanceId("D", dIdx),
      startMs: r.startMs,
      prefillEndMs: r.pEndMs,
      networkStartMs: r.networkStartMs,
      networkEndMs: r.networkEndMs,
      decodeStartMs: r.dStartMs,
      firstTokenMs: r.firstMs,
      endMs: r.endMs,
      ttftMs: r.ttftMs,
      tpotMs: r.tpotMs,
      endToEndMs,
      preemptions: 0,
      writeTimestampsMs: Object.freeze(writeMap.get(r.id) ?? []),
      durationsMs: Object.freeze({
        waitPrefill: r.waitPrefillMs,
        prefill: r.prefillMs,
        waitTransfer: r.waitTransferMs,
        transfer: r.transferMs,
        waitDecode: r.waitDecodeMs,
        decode: decodeWorkMs,
        stalledAfterAdmit: Math.max(0, endToEndMs - sumStages),
      }),
    });
  });

  const pdHolds: WorkbenchBoundPdHoldSpan[] = mergedHolds.map((span) => {
    const heldOnInstanceId =
      span.sourcePrefillWorkerIndex !== undefined
        ? formatPdInstanceId("P", span.sourcePrefillWorkerIndex)
        : span.pool === "D"
          ? formatPdInstanceId("P", pAssignByReq.get(span.headReqId) ?? 0)
          : undefined;
    const evalHold = evaluatePdBlockedLanes(
      span.pool,
      span.lanes,
      span.neededBlocks,
      formatRequestLabel(span.headReqId),
      span.startMs,
      (occId) => {
        const occ = reqById.get(occId);
        if (!occ) return null;
        return span.pool === "D" ? occ.endMs : occ.networkEndMs;
      },
    );
    let earliestReleaseReqId = evalHold.earliestReleaseReqId;
    let expectedReleaseMs = evalHold.expectedReleaseMs;
    if (expectedReleaseMs === null) {
      for (const occId of span.occupyingReqIds) {
        const occ = reqById.get(occId);
        if (!occ) continue;
        const rel = span.pool === "D" ? occ.endMs : occ.networkEndMs;
        if (rel >= span.startMs - 1e-6 && (expectedReleaseMs === null || rel < expectedReleaseMs)) {
          expectedReleaseMs = rel;
          earliestReleaseReqId = occId;
        }
      }
    }
    return Object.freeze({
      ...span,
      blockedByInstanceId: evalHold.blockedByInstanceId,
      ...(heldOnInstanceId ? { heldOnInstanceId } : {}),
      earliestReleaseReqId,
      expectedReleaseMs,
      primaryReason: evalHold.primaryReason,
      combinedReasonMask: evalHold.combinedReasonMask,
      reasonDetail: evalHold.reasonDetail,
      laneDiagnostics: evalHold.laneDiagnostics,
    });
  });

  // Group contiguous D-admission hold spans by headReqId + occupyingReqIds to locate first & peak hold midpoints
  interface HoldGroupAcc {
    headReqId: number;
    occupying: readonly number[];
    startMs: number;
    endMs: number;
    blockedByInstanceId: string;
    heldOnInstanceId?: string;
    earliestReleaseReqId: number | null;
    primaryReason: "seq" | "kv" | "state_slots";
    reasonDetail: string;
  }
  const holdGroups: HoldGroupAcc[] = [];
  let curGroup: HoldGroupAcc | null = null;

  for (const h of pdHolds) {
    if (h.pool !== "D") continue;
    const hReason = h.primaryReason;
    if (
      curGroup &&
      curGroup.headReqId === h.headReqId &&
      Math.abs(curGroup.endMs - h.startMs) < 1e-6 &&
      sameNumberArray(curGroup.occupying, h.occupyingReqIds)
    ) {
      curGroup.endMs = h.endMs;
    } else {
      curGroup = {
        headReqId: h.headReqId,
        occupying: h.occupyingReqIds,
        startMs: h.startMs,
        endMs: h.endMs,
        blockedByInstanceId: h.blockedByInstanceId,
        ...(h.heldOnInstanceId ? { heldOnInstanceId: h.heldOnInstanceId } : {}),
        earliestReleaseReqId: h.earliestReleaseReqId,
        primaryReason: hReason,
        reasonDetail: h.reasonDetail,
      };
      holdGroups.push(curGroup);
    }
  }

  const firstHoldGroup =
    holdGroups.find((g) => g.endMs - g.startMs > 50) ??
    holdGroups.find((g) => g.endMs - g.startMs > 1) ??
    null;
  const bestHoldGroup = holdGroups.reduce<HoldGroupAcc | null>(
    (best, g) => (!best || g.endMs - g.startMs > best.endMs - best.startMs ? g : best),
    null,
  );
  const describeHoldResource = (r: "seq" | "kv" | "state_slots"): string =>
    r === "kv" ? "KV 块空间" : r === "state_slots" ? "状态槽" : "序列槽位";

  let peakWaitingCount = 0;
  let peakWaitingClockMs = 0;
  const checkTimes = new Set<number>();
  for (const r of requests) {
    checkTimes.add(r.arrivalMs);
    checkTimes.add(r.startMs);
  }
  for (const tMs of [...checkTimes].sort((a, b) => a - b)) {
    let w = 0;
    for (const r of requests) if (r.arrivalMs <= tMs && tMs < r.startMs) w++;
    if (w > peakWaitingCount) {
      peakWaitingCount = w;
      peakWaitingClockMs = tMs;
    }
  }

  const eventPins: WorkbenchTimelineEventPin[] = [];
  const earliestFirst = requests.reduce(
    (best, r) => (r.firstTokenMs < best.firstTokenMs ? r : best),
    requests[0]!,
  );
  eventPins.push(
    Object.freeze({
      id: "first-token-out",
      kind: "first-token-out",
      clockMs: earliestFirst.firstTokenMs,
      label: "首字产出",
      detail: `${earliestFirst.label} 在 ${earliestFirst.decodeInstanceId ?? "D01"} 产出首个解码 Token`,
      relatedReqId: earliestFirst.id,
      ...(earliestFirst.decodeInstanceId ? { relatedInstanceId: earliestFirst.decodeInstanceId } : {}),
    }),
  );
  if (peakWaitingCount > 0) {
    eventPins.push(
      Object.freeze({
        id: "queue-peak",
        kind: "queue-peak",
        clockMs: peakWaitingClockMs,
        label: "P 池排队峰值",
        detail: `${peakWaitingCount} 条请求等待进入 Prefill 实例`,
      }),
    );
  }

  let pdFirstHoldStartClockMs: number | null = null;
  let pdRecommendedObservationMs: number | null = null;
  if (firstHoldGroup && firstHoldGroup.endMs - firstHoldGroup.startMs > 1) {
    // True start of the first D-admission hold interval (e.g. ~3,054 ms on 2P1D)
    pdFirstHoldStartClockMs = Math.min(
      Math.floor(firstHoldGroup.endMs),
      Math.max(Math.ceil(firstHoldGroup.startMs), Math.round(firstHoldGroup.startMs)),
    );
    // Natural midpoint of the first significant D-admission hold window (3,763 ms on 2P1D)
    pdRecommendedObservationMs = Math.round((firstHoldGroup.startMs + firstHoldGroup.endMs) / 2);
    const relLabel =
      firstHoldGroup.earliestReleaseReqId !== null
        ? formatRequestLabel(firstHoldGroup.earliestReleaseReqId)
        : "在算请求";
    const hasEarlierBriefHold = holdGroups[0] !== undefined && holdGroups[0] !== firstHoldGroup;
    eventPins.push(
      Object.freeze({
        id: "pd-first-hold",
        kind: "pd-hold-peak",
        clockMs: pdFirstHoldStartClockMs,
        label: hasEarlierBriefHold ? "首次显著跨池阻塞" : "首次跨池阻塞",
        detail: `${formatRequestLabel(firstHoldGroup.headReqId)} 在 ${firstHoldGroup.heldOnInstanceId ?? "P 池"} 完成预填并开始押块留存（总滞留 ${(firstHoldGroup.endMs - firstHoldGroup.startMs).toFixed(1)} ms），因 ${firstHoldGroup.reasonDetail} 等待准入（最早由 ${relLabel} 释放）`,
        relatedReqId: firstHoldGroup.headReqId,
        relatedInstanceId: firstHoldGroup.blockedByInstanceId,
      }),
    );
  }

  let pdHoldPeakClockMs: number | null = null;
  if (bestHoldGroup && bestHoldGroup.endMs - bestHoldGroup.startMs > 1) {
    pdHoldPeakClockMs = Math.round((bestHoldGroup.startMs + bestHoldGroup.endMs) / 2);
    if (pdFirstHoldStartClockMs === null || Math.abs(pdHoldPeakClockMs - pdFirstHoldStartClockMs) > 50) {
      const relLabel =
        bestHoldGroup.earliestReleaseReqId !== null
          ? formatRequestLabel(bestHoldGroup.earliestReleaseReqId)
          : "在算请求";
      eventPins.push(
        Object.freeze({
          id: "pd-hold-peak",
          kind: "pd-hold-peak",
          clockMs: pdHoldPeakClockMs,
          label: pdFirstHoldStartClockMs !== null ? "跨池阻塞峰值" : "P→D 准入阻塞",
          detail: `${formatRequestLabel(bestHoldGroup.headReqId)} 在 ${bestHoldGroup.heldOnInstanceId ?? "P 池"} 押块留存 ${(bestHoldGroup.endMs - bestHoldGroup.startMs).toFixed(1)} ms，等待 ${bestHoldGroup.blockedByInstanceId} ${describeHoldResource(bestHoldGroup.primaryReason)}（最早由 ${relLabel} 释放）`,
          relatedReqId: bestHoldGroup.headReqId,
          relatedInstanceId: bestHoldGroup.blockedByInstanceId,
        }),
      );
    }
  }
  const playbackEndMs = requests.reduce((mx, r) => Math.max(mx, r.endMs), sim.playbackEndMs);
  const firstArrivalMs = sim.firstArrivalMs;
  const makespanDurationMs = sim.elapsedMs;
  eventPins.push(
    Object.freeze({
      id: "batch-complete",
      kind: "batch-complete",
      clockMs: playbackEndMs,
      label: "全批收尾",
      detail: `${jobs.length} 条请求在 ${P}P${D}D 拓扑下全部完成`,
    }),
  );
  eventPins.sort((a, b) => a.clockMs - b.clockMs);

  const recommendedInitialClockMs =
    pdRecommendedObservationMs ??
    pdHoldPeakClockMs ??
    (peakWaitingCount > 0 ? peakWaitingClockMs : earliestFirst.firstTokenMs);
  const exactRecommendedInitialClockMs =
    firstHoldGroup && firstHoldGroup.endMs - firstHoldGroup.startMs > 1
      ? (firstHoldGroup.startMs + firstHoldGroup.endMs) / 2
      : bestHoldGroup && bestHoldGroup.endMs - bestHoldGroup.startMs > 1
        ? (bestHoldGroup.startMs + bestHoldGroup.endMs) / 2
        : peakWaitingCount > 0
          ? peakWaitingClockMs
          : earliestFirst.firstTokenMs;
  const totalOutputTokens = jobs.reduce((s, j) => s + j.output, 0);
  const gatewayAssumptions = pdGatewayConfig
    ? [
        pdGatewayConfig.policy === "round-robin-proxy"
          ? "P/D 网关采用轮询 Proxy 教学仿真：双独立零基游标（prefillOrdinal / handoffOrdinal）固定目标，实例本地排队，局部阻塞不拖停其他实例。"
          : "采用负载与 KV 水位感知的教学仿真。评分参考仓库收录的 vLLM v0.30.0 DP 路由公式。当前流量未建模共享前缀，前缀亲和不参与决策。Controller 生命周期管理与故障隔离不在本次仿真范围内。",
        "网关模式下每台 D 实例拥有独立串行的跨池拉取链路（带宽按单链路配置值），D 先完成目的接收块预留再发起 RDMA READ，传输完成即时 DONE/ACK 释放 P 源块。",
      ]
    : [];
  const allAssumptions = [
    ...new Set([
      ...prepared.planAssumptions,
      ...sim.prefill.clockAssumptions,
      ...sim.decode.clockAssumptions,
      ...gatewayAssumptions,
    ]),
  ];
  const pdGatewayDecisions: readonly PdGatewayDecision[] = Object.freeze(
    gatewayEvents.map((ev) => {
      const poolTag = ev.pool;
      const candidates: PdGatewayCandidate[] = ev.candidates.map((c) => {
        const instanceId = formatPdInstanceId(poolTag, c.workerIndex);
        return Object.freeze({
          instanceId,
          laneId: `${instanceId}#${c.laneIndex}`,
          laneIndex: c.laneIndex,
          pool: poolTag === "P" ? ("prefill" as const) : ("decode" as const),
          waiting: c.waiting,
          running: c.running,
          held: c.held,
          inflight: c.inflight,
          usedBlocks: c.usedBlocks,
          heldBlocks: c.heldBlocks,
          capacityBlocks: c.capacityBlocks,
          baseScore: c.baseScore,
          kvPenalty: c.kvPenalty,
          score: c.score,
          rrNextRank: c.rrNextRank,
          admissibleNow: c.admissibleNow,
          blockedBy: c.blockedBy,
        });
      });
      const selectedInstanceId = formatPdInstanceId(poolTag, ev.workerIndex);
      return Object.freeze({
        timeMs: ev.timeMs,
        requestId: ev.reqId,
        phase: poolTag === "P" ? ("prefill" as const) : ("decode" as const),
        ordinal: ev.ordinal,
        policy: ev.policy,
        selectedInstanceId,
        selectedLaneId: `${selectedInstanceId}#${ev.laneIndex}`,
        demandBlocks: ev.demandBlocks,
        candidates: Object.freeze(candidates),
      });
    }),
  );

  return Object.freeze({
    deployment,
    topology: "pd",
    jobs,
    playbackEndMs,
    makespanDurationMs,
    firstArrivalMs,
    pdPolicyProvenance: pdGatewayConfig?.policy ?? "legacy-greedy",
    metrics: Object.freeze({
      elapsedMs: playbackEndMs,
      playbackEndMs,
      makespanDurationMs,
      firstArrivalMs,
      ttftP95Ms: sim.ttftMs.p95,
      ttftP50Ms: sim.ttftMs.p50,
      ttftMeanMs: sim.ttftMs.mean,
      tpotP95Ms: sim.tpotMs?.p95 ?? null,
      tpotP50Ms: sim.tpotMs?.p50 ?? null,
      tpotMeanMs: sim.tpotMs?.mean ?? null,
      throughputTokPerSec: sim.outputPerSecond,
      throughputPerCardTokPerSec: sim.outputPerCard,
      totalRequests: jobs.length,
      totalOutputTokens,
      peakWaitingCount,
      preemptions: 0,
      linkBusyFraction: sim.linkBusyFraction,
      dBlockedMs: sim.dBlockedMs,
    }),
    requests: Object.freeze(requests),
    eventPins: Object.freeze(eventPins),
    recommendedInitialClockMs,
    exactRecommendedInitialClockMs,
    assumptions: Object.freeze(allAssumptions),
    _internal: Object.freeze({
      mixedInstances: Object.freeze([]),
      pdWorkers: Object.freeze(pdWorkers),
      pdReservations: Object.freeze(pdReservations),
      pdHolds: Object.freeze(pdHolds),
      pdPayloadBytesByReq: Object.freeze(pdPayloadBytesByReq),
      pdTransfers: Object.freeze(pdTransfers),
      pdGatewayConfig,
      pdGatewayDecisions,
    }),
  });
}

export function isDeploymentReport(
  x: WorkbenchDeploymentInput | WorkbenchDeploymentReport | undefined,
): x is WorkbenchDeploymentReport {
  return Boolean(x && typeof x === "object" && "primaryPlan" in x && "effectiveConfig" in x);
}

export function runWorkbenchSimulationSync(
  input?: WorkbenchDeploymentInput | WorkbenchDeploymentReport,
  options?: WorkbenchSimulationOptions,
): WorkbenchSimulationRun {
  if (!isKernelsLoaded()) {
    throw new Error(
      "A3 算子耗时标定表尚未加载，请先调用 await runWorkbenchSimulation(...) 或 await ensureKernelsLoaded()",
    );
  }
  const deployment = isDeploymentReport(input) ? input : evaluateWorkbenchDeployment(input);
  if (!deployment.canSimulateLive) {
    throw new Error(deployment.blockerHeadline ?? "当前配置未通过启动或准入校验，无法进入推理现场");
  }
  return deployment.effectiveConfig.topology === "pd"
    ? runPdWorkbenchSimulation(deployment, options)
    : runMixedWorkbenchSimulation(deployment, options);
}

export async function runWorkbenchSimulation(
  input?: WorkbenchDeploymentInput | WorkbenchDeploymentReport,
  options?: WorkbenchSimulationOptions,
): Promise<WorkbenchSimulationRun> {
  await ensureKernelsLoaded();
  return runWorkbenchSimulationSync(input, options);
}
