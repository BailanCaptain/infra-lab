import type { DeployPlanReport } from "../../../modelspec/deployCalculator";
import { blocksAtLength } from "../../../modelspec/kvAdmission";
import type { MixedAdmissionBlockReason } from "../events";
import type { StepBill } from "../operatorClock";
import type { PdAdmissionHoldSpan } from "../pdEvents";
import { type CompiledStepClock, compileStepLayerClock, locateStepOperationAt } from "../stepLayerClock";
import { getOrBuildWorkbenchV2Ledger, laneKeyString } from "../workbenchV2Ledger";
import { createPlayableSourceFromLedger, queryLaneResourcesAt } from "../workbenchV2Query";
import { formatRequestLabel } from "./scriptParser";
import { evaluatePdBlockedLanes } from "./simulationRunner";
import type {
  WorkbenchActiveComputationAtClock,
  WorkbenchAdmissionRulersAtClock,
  WorkbenchDpLaneAtClock,
  WorkbenchInstanceAtClock,
  WorkbenchPdLinkAtClock,
  WorkbenchRequestAtClock,
  WorkbenchRequestLivePhase,
  WorkbenchSimulationRun,
  WorkbenchStageSnapshot,
} from "./types";

export interface QueryWorkbenchStageOptions {
  readonly focusedReqId?: number | undefined;
  readonly activeInstanceId?: string | undefined;
}

const compiledClockCache = new WeakMap<StepBill, CompiledStepClock>();

export function getCompiledClockCached(
  plan: DeployPlanReport,
  bill: StepBill | null,
): CompiledStepClock | null {
  if (!bill) return null;
  let cached = compiledClockCache.get(bill);
  if (!cached) {
    cached = compileStepLayerClock(bill.charges, plan.spec.numLayers, {
      spec: plan.spec,
      tpSize: plan.inputSummary.tpSize,
      dpSize: plan.inputSummary.dpSize,
      enableEp: plan.inputSummary.enableEp,
      stepDurationMs: bill.ms,
    });
    compiledClockCache.set(bill, cached);
  }
  return cached;
}

export function findFrameAtClock<T extends { readonly startMs: number; readonly endMs: number }>(
  frames: readonly T[],
  t: number,
): T | null {
  let lo = 0;
  let hi = frames.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const f = frames[mid]!;
    if (t < f.startMs) {
      hi = mid - 1;
    } else if (t >= f.endMs) {
      lo = mid + 1;
    } else {
      return f;
    }
  }
  return null;
}

export function countTimestampsUpTo(timestamps: readonly number[], t: number): number {
  let count = 0;
  for (let i = 0; i < timestamps.length; i++) {
    if (timestamps[i]! <= t + 1e-9) count++;
    else break;
  }
  return count;
}

export function describeMixedBottleneck(
  reason: MixedAdmissionBlockReason,
  headId: number | undefined,
  neededTokens: number,
  remTokens: number,
  usedSeqs: number,
  maxSeqs: number,
  usedBlocks: number,
  totalBlocks: number,
  neededBlocks: number,
): string | null {
  if (!reason || headId === undefined) return null;
  const lbl = formatRequestLabel(headId);
  switch (reason) {
    case "tokens":
      return `队首 ${lbl} 需 ${neededTokens} Token，当前步剩余 Token 预算仅 ${remTokens}，因每步批量上限受阻`;
    case "seq":
      return `队首 ${lbl} 因并发序列槽位已满（${usedSeqs}/${maxSeqs}）暂缓入批`;
    case "kv":
      return `队首 ${lbl} 需 ${neededBlocks} 个 KV 块，当前通道已用 ${usedBlocks}/${totalBlocks} 块，剩余块不足`;
    case "evicted":
      return `本步已触发 KV 抢占驱逐，队首 ${lbl} 推迟至下一调度周期重试`;
    case "boundary":
      return `队首 ${lbl} 触及边界保护条件暂缓入批`;
    default:
      return null;
  }
}

export function queryMixedStageAt(
  run: WorkbenchSimulationRun,
  t: number,
  focusedReqId: number | null,
  explicitInstanceId?: string,
): WorkbenchStageSnapshot {
  const plan = run.deployment.primaryPlan;
  const q2 = plan.fourQuestions.q2Capacity;
  const slice = q2.ppStageSlices?.[0];
  const blocksForTokens = (toks: number) =>
    slice ? blocksAtLength(slice.layout, toks) : Math.ceil(toks / q2.effectiveBlockSize);

  const instStates = run._internal.mixedInstances.map((inst) => {
    const af = findFrameAtClock(inst.frames, t);
    const critLane = af ? (af.lanes[af.criticalLaneIndex] ?? af.lanes[0]) : undefined;
    const compiled = af ? getCompiledClockCached(plan, critLane?.cost ?? af.criticalCost) : null;
    const located =
      af && compiled ? locateStepOperationAt(compiled, t - af.startMs, af.endMs - af.startMs) : null;
    return { inst, af, compiled, located };
  });

  // Precompute per-request processed prefill tokens and preemption/rebuild history up to t
  const nReqs = run.requests.length;
  const processedPrefillByReq = new Array<number>(nReqs).fill(0);
  const preemptedByReq = new Array<boolean>(nReqs).fill(false);
  const lastEvictedAtMsByReq = new Array<number | null>(nReqs).fill(null);
  const currentlyEvictedWaitingByReq = new Array<boolean>(nReqs).fill(false);
  const currentRebuildStartMsByReq = new Array<number | null>(nReqs).fill(null);
  const rebuiltTokensByReq = new Array<number>(nReqs).fill(0);
  const lastActiveStepEndMsByReq = new Array<number | null>(nReqs).fill(null);

  for (const { inst } of instStates) {
    for (const f of inst.frames) {
      if (f.startMs > t + 1e-9) break;
      for (const lane of f.lanes) {
        for (const evId of lane.evicted) {
          preemptedByReq[evId] = true;
          lastEvictedAtMsByReq[evId] = f.startMs;
          currentlyEvictedWaitingByReq[evId] = true;
          currentRebuildStartMsByReq[evId] = null;
          rebuiltTokensByReq[evId] = 0;
          if (f.startMs < run.requests[evId]!.prefillEndMs - 1e-9) {
            processedPrefillByReq[evId] = 0;
          }
        }
        for (const act of lane.active) {
          currentlyEvictedWaitingByReq[act.id] = false;
          const isActRebuild =
            act.phase === "rebuild" || (Boolean(preemptedByReq[act.id]) && act.phase === "prefill");
          if (isActRebuild) {
            if (currentRebuildStartMsByReq[act.id] === null) {
              currentRebuildStartMsByReq[act.id] = f.startMs;
            }
            rebuiltTokensByReq[act.id] = f.endMs <= t + 1e-9 ? act.prefix + act.tokens : act.prefix;
          } else if (act.phase === "decode") {
            currentRebuildStartMsByReq[act.id] = null;
          }
          if (f.endMs <= t + 1e-9) {
            lastActiveStepEndMsByReq[act.id] = f.endMs;
            if (act.phase === "prefill") {
              processedPrefillByReq[act.id] = Math.min(
                run.requests[act.id]!.inputTokens,
                (processedPrefillByReq[act.id] ?? 0) + act.tokens,
              );
            }
          }
        }
      }
    }
  }

  // Live waiting queue per instance at t (scheduler queue at af.startMs + mid-step arrivals)
  const liveWaitingByInstance = new Map<string, number[]>();
  for (const { inst, af } of instStates) {
    if (af) {
      const baseWait = af.lanes.flatMap((l) => l.waiting);
      const baseSet = new Set(baseWait);
      const activeSet = new Set(af.lanes.flatMap((l) => l.active.map((a) => a.id)));
      const midArrivals: number[] = [];
      for (const gid of inst.globalReqIds) {
        const r = run.requests[gid]!;
        if (
          !baseSet.has(gid) &&
          !activeSet.has(gid) &&
          r.arrivalMs > af.startMs &&
          r.arrivalMs <= t + 1e-9 &&
          r.startMs > t
        ) {
          midArrivals.push(gid);
        }
      }
      liveWaitingByInstance.set(inst.instanceId, [...baseWait, ...midArrivals]);
    } else {
      const wait: number[] = [];
      for (const gid of inst.globalReqIds) {
        const r = run.requests[gid]!;
        if (r.arrivalMs <= t + 1e-9 && t < r.startMs - 1e-9) wait.push(gid);
      }
      liveWaitingByInstance.set(inst.instanceId, wait);
    }
  }

  const reqSnapshots: WorkbenchRequestAtClock[] = [];
  let unarrived = 0,
    waiting = 0,
    prefill = 0,
    rebuild = 0,
    decode = 0,
    stalled = 0,
    completed = 0,
    emittedTokensSoFar = 0;

  for (const r of run.requests) {
    const emitted = countTimestampsUpTo(r.writeTimestampsMs, t);
    emittedTokensSoFar += emitted;
    const processedInput = t >= r.prefillEndMs - 1e-9 ? r.inputTokens : (processedPrefillByReq[r.id] ?? 0);
    const instEntry = instStates.find((x) => x.inst.instanceId === r.assignedInstanceId)!;
    const af = instEntry.af;
    const liveQueue = liveWaitingByInstance.get(r.assignedInstanceId) ?? [];

    let phase: WorkbenchRequestLivePhase;
    let stepTokensAllocated = 0;
    let kvBlocksAllocated = 0;
    let queueRank: number | null = null;
    let waitedMs = 0;
    let evictedWaitMs: number | null = null;
    let isRebuilding = false;
    let rebuildElapsedMs: number | null = null;
    let rebuiltTokens: number | undefined;
    let rebuildTargetTokens: number | undefined;
    let instanceId: string | null = null;
    let blockedReason: string | null = null;
    const totalResidentMs = t < r.arrivalMs - 1e-9 ? 0 : Math.max(0, Math.min(t, r.endMs) - r.arrivalMs);
    const evictedAtMs = lastEvictedAtMsByReq[r.id] ?? null;

    if (t < r.arrivalMs - 1e-9) {
      phase = "unarrived";
      unarrived++;
    } else if (t >= r.endMs - 1e-9) {
      phase = "completed";
      completed++;
    } else {
      let foundActive: {
        tokens: number;
        phase: "prefill" | "decode" | "rebuild";
        blocks: number;
      } | null = null;
      let laneReason: MixedAdmissionBlockReason = "";
      if (af) {
        for (const lane of af.lanes) {
          const act = lane.active.find((a) => a.id === r.id);
          if (act) {
            foundActive = act;
            break;
          }
          if (lane.waiting.includes(r.id)) laneReason = lane.blockReason;
        }
      }
      if (foundActive) {
        const rebuildingNow =
          foundActive.phase === "rebuild" ||
          (Boolean(preemptedByReq[r.id]) && foundActive.phase === "prefill");
        phase = rebuildingNow ? "rebuild" : foundActive.phase;
        isRebuilding = rebuildingNow;
        if (rebuildingNow) {
          const rbStart = currentRebuildStartMsByReq[r.id] ?? af?.startMs ?? t;
          rebuildElapsedMs = Math.max(0, t - rbStart);
          rebuiltTokens = rebuiltTokensByReq[r.id] ?? 0;
          rebuildTargetTokens = r.inputTokens + emitted;
        }
        stepTokensAllocated = foundActive.tokens;
        kvBlocksAllocated = foundActive.blocks;
        instanceId = r.assignedInstanceId;
        if (phase === "prefill") prefill++;
        else if (phase === "rebuild") rebuild++;
        else decode++;
      } else {
        const qIdx = liveQueue.indexOf(r.id);
        const isEvictedWaiting = Boolean(currentlyEvictedWaitingByReq[r.id]) && evictedAtMs !== null;
        if (qIdx >= 0 || t < r.startMs - 1e-9) {
          phase = "waiting";
          waiting++;
          queueRank = qIdx >= 0 ? qIdx + 1 : 1;
          if (isEvictedWaiting) {
            evictedWaitMs = Math.max(0, t - evictedAtMs!);
            waitedMs = evictedWaitMs;
          } else {
            waitedMs = Math.max(0, t - r.arrivalMs);
          }
          instanceId = r.assignedInstanceId;
          blockedReason =
            qIdx === 0 && laneReason ? laneReason : laneReason || (isEvictedWaiting ? "kv" : "tokens");
        } else {
          phase = "stalled";
          stalled++;
          if (isEvictedWaiting) {
            evictedWaitMs = Math.max(0, t - evictedAtMs!);
            waitedMs = evictedWaitMs;
          } else {
            waitedMs = Math.max(0, t - (lastActiveStepEndMsByReq[r.id] ?? r.startMs));
          }
          instanceId = r.assignedInstanceId;
          blockedReason = "kv";
        }
      }
    }

    reqSnapshots.push(
      Object.freeze({
        id: r.id,
        label: r.label,
        phase,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        processedInputTokens: processedInput,
        emittedOutputTokens: emitted,
        stepTokensAllocated,
        kvBlocksAllocated,
        queueRank,
        waitedMs,
        totalResidentMs,
        evictedAtMs,
        evictedWaitMs,
        isRebuilding,
        rebuildElapsedMs,
        ...(rebuiltTokens !== undefined ? { rebuiltTokens } : {}),
        ...(rebuildTargetTokens !== undefined ? { rebuildTargetTokens } : {}),
        instanceId,
        wasPreempted: Boolean(preemptedByReq[r.id]),
        blockedReason,
      }),
    );
  }

  const instances: WorkbenchInstanceAtClock[] = instStates.map(({ inst, af, located }, idx) => {
    const dpCount = Math.max(1, plan.inputSummary.dpSize);
    const dpLanes: WorkbenchDpLaneAtClock[] = Array.from({ length: dpCount }, (_, laneIdx) => {
      const l = af?.lanes.find((ln) => ln.laneIndex === laneIdx);
      return Object.freeze({
        laneIndex: laneIdx,
        busy: Boolean(l && l.scheduledTokens > 0),
        usedSeqs: l ? l.active.length : 0,
        heldSeqs: 0,
        maxSeqs: l?.maxSeqs ?? plan.inputSummary.maxNumSeqs,
        usedBlocks: l?.usedBlocks ?? 0,
        totalBlocks: l?.totalBlocks ?? q2.usableBlocksPoint,
        scheduledTokens: l?.scheduledTokens ?? 0,
        tokenBudget: l?.tokenBudget ?? plan.inputSummary.maxNumBatchedTokens,
      });
    });
    const activeIds = af ? af.lanes.flatMap((l) => l.active.map((a) => a.id)) : [];
    const schedToks = dpLanes.reduce((s, l) => s + l.scheduledTokens, 0);
    const tokBudget = dpLanes.reduce((s, l) => s + l.tokenBudget, 0);
    const usedBlocks = dpLanes.reduce((s, l) => s + l.usedBlocks, 0);
    const totalBlocks = dpLanes.reduce((s, l) => s + l.totalBlocks, 0);
    const maxSeqs = dpLanes.reduce((s, l) => s + l.maxSeqs, 0);
    return Object.freeze({
      instanceId: inst.instanceId,
      role: "mixed" as const,
      index: idx,
      busy: Boolean(af),
      stepIndex: af ? af.stepIndex : null,
      stepStartMs: af ? af.startMs : null,
      stepEndMs: af ? af.endMs : null,
      activeBatchReqIds: Object.freeze(activeIds),
      reservedTransferringReqIds: Object.freeze([]),
      reservedWaitingDecodeReqIds: Object.freeze([]),
      scheduledTokens: schedToks,
      tokenBudget: tokBudget,
      usedSeqs: activeIds.length,
      heldSeqs: 0,
      maxSeqs,
      usedBlocks,
      totalBlocks,
      dpLanes: Object.freeze(dpLanes),
      currentLayerIndex: located?.layer?.layerIndex ?? null,
      currentLayerArch: located?.layer?.archKind ?? null,
      currentOpTitle: located?.operation.title ?? null,
      currentOpDurationMs: located?.operation.durationMs ?? null,
      slotOccupants: Object.freeze(
        activeIds.map((rid) => {
          const endMs = run.requests[rid]!.endMs;
          return Object.freeze({
            reqId: rid,
            label: formatRequestLabel(rid),
            state: "active" as const,
            expectedReleaseMs: endMs,
            remainingMs: Math.max(0, endMs - t),
          });
        }),
      ),
    });
  });

  const targetInstEntry =
    (explicitInstanceId ? instStates.find((x) => x.inst.instanceId === explicitInstanceId) : undefined) ??
    (focusedReqId !== null && run.requests[focusedReqId]
      ? instStates.find((x) => x.inst.instanceId === run.requests[focusedReqId]!.assignedInstanceId)
      : undefined) ??
    instStates[0]!;

  const taf = targetInstEntry.af;
  const targetLane =
    (taf && focusedReqId !== null
      ? taf.lanes.find((l) => l.active.some((a) => a.id === focusedReqId) || l.waiting.includes(focusedReqId))
      : undefined) ?? (taf ? (taf.lanes[taf.criticalLaneIndex] ?? taf.lanes[0]) : undefined);

  const liveQueueOnTarget = liveWaitingByInstance.get(targetInstEntry.inst.instanceId) ?? [];
  const headId = targetLane?.waiting[0] ?? liveQueueOnTarget[0];
  const headReq = headId !== undefined ? run.requests[headId] : undefined;
  const limitTok = targetLane?.tokenBudget ?? plan.inputSummary.maxNumBatchedTokens;
  const usedTok = targetLane?.scheduledTokens ?? 0;
  const remTok = Math.max(0, limitTok - usedTok);
  const headEmitted = headReq ? countTimestampsUpTo(headReq.writeTimestampsMs, t) : 0;
  const headIsEvictedWaiting = headReq ? Boolean(currentlyEvictedWaitingByReq[headReq.id]) : false;
  const headNeededTokens = headReq
    ? headIsEvictedWaiting
      ? Math.max(1, headReq.inputTokens + headEmitted - (rebuiltTokensByReq[headReq.id] ?? 0))
      : Math.max(1, headReq.inputTokens - (processedPrefillByReq[headReq.id] ?? 0))
    : 0;
  const headNeededBlocks = headReq
    ? blocksForTokens(headIsEvictedWaiting ? headReq.inputTokens + headEmitted : headReq.inputTokens)
    : 0;
  const laneReason: MixedAdmissionBlockReason =
    targetLane?.blockReason || (headReq && remTok < headNeededTokens ? "tokens" : "");

  const admission: WorkbenchAdmissionRulersAtClock = Object.freeze({
    instanceId: targetInstEntry.inst.instanceId,
    laneIndex: targetLane?.laneIndex ?? 0,
    stepIndex: taf ? taf.stepIndex : null,
    primaryBottleneck: laneReason !== "" ? laneReason : "none",
    bottleneckSummary: describeMixedBottleneck(
      laneReason,
      headId,
      headNeededTokens,
      remTok,
      targetLane?.active.length ?? 0,
      targetLane?.maxSeqs ?? plan.inputSummary.maxNumSeqs,
      targetLane?.usedBlocks ?? 0,
      targetLane?.totalBlocks ?? q2.usableBlocksPoint,
      headNeededBlocks,
    ),
    tokenRuler: Object.freeze({
      used: usedTok,
      limit: limitTok,
      utilization: limitTok > 0 ? usedTok / limitTok : 0,
      segments: Object.freeze(
        (targetLane?.active ?? []).map((a) =>
          Object.freeze({
            reqId: a.id,
            label: formatRequestLabel(a.id),
            tokens: a.tokens,
            phase: a.phase,
            fractionOfLimit: limitTok > 0 ? a.tokens / limitTok : 0,
          }),
        ),
      ),
      blockedHead:
        headReq !== undefined
          ? Object.freeze({
              reqId: headReq.id,
              label: headReq.label,
              neededTokens: headNeededTokens,
              remainingBudget: remTok,
            })
          : null,
    }),
    seqRuler: Object.freeze({
      used: targetLane?.active.length ?? 0,
      limit: targetLane?.maxSeqs ?? plan.inputSummary.maxNumSeqs,
      held: 0,
      blocked: laneReason === "seq",
    }),
    kvRuler: Object.freeze({
      usedBlocks: targetLane?.usedBlocks ?? 0,
      totalBlocks: targetLane?.totalBlocks ?? q2.usableBlocksPoint,
      headNeededBlocks,
      blocked: laneReason === "kv",
    }),
  });

  const activeBatchIds = taf ? taf.lanes.flatMap((l) => l.active.map((a) => a.id)) : [];
  const inBatch = focusedReqId !== null && activeBatchIds.includes(focusedReqId);
  let nonParticipationNotice: string | null = null;
  if (focusedReqId !== null && !inBatch) {
    const fSnap = reqSnapshots[focusedReqId];
    const batchLabels = activeBatchIds.map(formatRequestLabel).join(", ");
    if (fSnap?.phase === "waiting" && fSnap.wasPreempted) {
      nonParticipationNotice = `${fSnap.label} 因 KV 显存满载于 ${(fSnap.evictedAtMs ?? t).toFixed(1)} ms 被抢占逐出（当次重排已等 ${(fSnap.waitedMs / 1000).toFixed(2)} s，累计驻留 ${(fSnap.totalResidentMs / 1000).toFixed(2)} s），正等待 KV 余量重新入批恢复重算；下方展示的是当前占用 ${targetInstEntry.inst.instanceId} 的在算批次（${batchLabels || "无"}）层与算子状态。`;
    } else if (fSnap?.phase === "waiting") {
      nonParticipationNotice = `${fSnap.label} 当前在 ${targetInstEntry.inst.instanceId} 门外排队（队序 #${fSnap.queueRank ?? 1}，受阻原因：${admission.primaryBottleneck}），尚未进入本步批次；下方展示的是当前占用 ${targetInstEntry.inst.instanceId} 的在算批次（${batchLabels || "无"}）层与算子状态。`;
    } else if (fSnap) {
      nonParticipationNotice = `${fSnap.label} 当前处于 ${fSnap.phase} 状态，未参与 ${targetInstEntry.inst.instanceId} 当前批次（${batchLabels || "空闲"}）的层与算子计算。`;
    }
  }

  const activeComputationCompiled =
    taf && targetLane?.cost ? getCompiledClockCached(plan, targetLane.cost) : targetInstEntry.compiled;
  const activeComputationLocated =
    taf && activeComputationCompiled
      ? locateStepOperationAt(activeComputationCompiled, t - taf.startMs, taf.endMs - taf.startMs)
      : null;

  const activeComputation: WorkbenchActiveComputationAtClock = Object.freeze({
    instanceId: targetInstEntry.inst.instanceId,
    role: "mixed",
    stepIndex: taf ? taf.stepIndex : null,
    stepStartMs: taf ? taf.startMs : null,
    stepEndMs: taf ? taf.endMs : null,
    activeBatchReqIds: Object.freeze(activeBatchIds),
    scheduledTokens: targetLane ? targetLane.scheduledTokens : 0,
    focusedReqId,
    focusedRequestInActiveBatch: inBatch,
    nonParticipationNotice,
    compiledClock: activeComputationCompiled,
    located: activeComputationLocated,
    currentLayer: activeComputationLocated?.layer ?? null,
    currentOperation: activeComputationLocated?.operation ?? null,
  });

  return Object.freeze({
    clockMs: t,
    elapsedMs: run.metrics.elapsedMs,
    population: Object.freeze({
      total: run.requests.length,
      unarrived,
      waiting,
      ingressWaiting: waiting,
      localReserved: 0,
      prefill,
      rebuild,
      waitingTransfer: 0,
      transferring: 0,
      waitingDecode: 0,
      decode,
      stalled,
      completed,
      runningTotal: prefill + rebuild + decode,
      emittedTokensSoFar,
    }),
    requests: Object.freeze(reqSnapshots),
    admission,
    instances: Object.freeze(instances),
    pdLink: null,
    activeComputation,
  });
}

export function queryPdStageAt(
  run: WorkbenchSimulationRun,
  t: number,
  focusedReqId: number | null,
  explicitInstanceId?: string,
): WorkbenchStageSnapshot {
  const pPlan = run.deployment.primaryPlan;
  const dPlan = run.deployment.decodePlan!;
  const pQ2 = pPlan.fourQuestions.q2Capacity;
  const dQ2 = dPlan.fourQuestions.q2Capacity;
  const pSlice = pQ2.ppStageSlices?.[0];
  const dSlice = dQ2.ppStageSlices?.[0];
  const pBlocksFor = (toks: number) =>
    pSlice ? blocksAtLength(pSlice.layout, toks) : Math.ceil(toks / pQ2.effectiveBlockSize);
  const dBlocksFor = (toks: number) =>
    dSlice ? blocksAtLength(dSlice.layout, toks) : Math.ceil(toks / dQ2.effectiveBlockSize);

  const v2Ledger = getOrBuildWorkbenchV2Ledger(run);
  const v2Playable = createPlayableSourceFromLedger(v2Ledger);
  const liveResourcesByLane = new Map(
    queryLaneResourcesAt(v2Playable, t).map((snap) => [laneKeyString(snap.lane), snap]),
  );
  const pdReservationByReq = new Map(v2Ledger.pdReservations.map((rv) => [rv.reqId, rv]));

  const workerStates = run._internal.pdWorkers.map((w) => {
    const plan = w.pool === "P" ? pPlan : dPlan;
    const af = findFrameAtClock(w.frames, t);
    const critLane = af ? (af.lanes[af.criticalLaneIndex] ?? af.lanes[0]) : undefined;
    const rawCost = critLane?.cost ?? af?.criticalCost ?? null;
    const bill = rawCost && "charges" in rawCost ? (rawCost as StepBill) : null;
    const compiled = getCompiledClockCached(plan, bill);
    const located =
      af && compiled ? locateStepOperationAt(compiled, t - af.startMs, af.endMs - af.startMs) : null;
    return { w, plan, af, compiled, located };
  });

  const activeHoldD =
    run._internal.pdHolds.find((h) => h.pool === "D" && h.startMs <= t + 1e-9 && t < h.endMs - 1e-9) ?? null;

  const transferringReq =
    run.requests.find(
      (r) =>
        r.networkStartMs !== undefined &&
        r.networkEndMs !== undefined &&
        r.networkStartMs <= t + 1e-9 &&
        t < r.networkEndMs - 1e-9,
    ) ?? null;

  // Global P-pool waiting list at t
  const pWaitingReqs = run.requests
    .filter((r) => r.arrivalMs <= t + 1e-9 && t < r.startMs - 1e-9)
    .sort((a, b) => a.startMs - b.startMs || a.arrivalMs - b.arrivalMs);
  const pWaitingRankMap = new Map<number, number>();
  for (let idx = 0; idx < pWaitingReqs.length; idx++) {
    pWaitingRankMap.set(pWaitingReqs[idx]!.id, idx + 1);
  }

  // Completed P-step processed tokens up to t
  const processedPrefillByReq = new Array<number>(run.requests.length).fill(0);
  for (const { w } of workerStates) {
    if (w.pool !== "P") continue;
    for (const f of w.frames) {
      if (f.endMs > t + 1e-9) break;
      for (const lane of f.lanes) {
        for (const s of lane.scheduled) {
          processedPrefillByReq[s.id] = Math.min(
            run.requests[s.id]!.inputTokens,
            (processedPrefillByReq[s.id] ?? 0) + s.tokens,
          );
        }
      }
    }
  }

  const pLaneByReq = new Map<number, { readonly workerIndex: number; readonly laneIndex: number }>();
  const dLaneByReq = new Map<number, { readonly workerIndex: number; readonly laneIndex: number }>();
  for (const rv of run._internal.pdReservations) {
    if (rv.pool === "D") {
      dLaneByReq.set(rv.reqId, { workerIndex: rv.workerIndex, laneIndex: rv.laneIndex });
    } else {
      pLaneByReq.set(rv.reqId, { workerIndex: rv.workerIndex, laneIndex: rv.laneIndex });
    }
  }

  const reqSnapshots: WorkbenchRequestAtClock[] = [];
  let unarrived = 0,
    waiting = 0,
    ingressWaiting = 0,
    localReserved = 0,
    prefill = 0,
    waitingTransfer = 0,
    transferring = 0,
    waitingDecode = 0,
    decode = 0,
    stalled = 0,
    completed = 0,
    emittedTokensSoFar = 0;

  for (const r of run.requests) {
    const emitted = countTimestampsUpTo(r.writeTimestampsMs, t);
    emittedTokensSoFar += emitted;
    const processedInput = t >= r.prefillEndMs - 1e-9 ? r.inputTokens : (processedPrefillByReq[r.id] ?? 0);
    const totalResidentMs = t < r.arrivalMs - 1e-9 ? 0 : Math.max(0, Math.min(t, r.endMs) - r.arrivalMs);
    const pdRv = pdReservationByReq.get(r.id);

    let phase: WorkbenchRequestLivePhase;
    let stepTokensAllocated = 0;
    let kvBlocksAllocated = 0;
    let sourceKvBlocks: number | undefined;
    let targetReservedKvBlocks: number | undefined;
    let targetInstanceId: string | null | undefined;
    let queueRank: number | null = null;
    let waitedMs = 0;
    let instanceId: string | null = null;
    let blockedReason: string | null = null;

    if (t < r.arrivalMs - 1e-9) {
      phase = "unarrived";
      unarrived++;
    } else if (t >= r.endMs - 1e-9) {
      phase = "completed";
      completed++;
    } else if (t < r.startMs - 1e-9) {
      phase = "waiting";
      waiting++;
      queueRank = pWaitingRankMap.get(r.id) ?? 1;
      waitedMs = Math.max(0, t - r.arrivalMs);
      instanceId = r.assignedInstanceId;
      const isLocalReserved = pdRv !== undefined && t >= pdRv.sourceReserveMs;
      if (isLocalReserved) {
        localReserved++;
        kvBlocksAllocated = pdRv.sourceBlocks;
        blockedReason = "tokens";
      } else {
        ingressWaiting++;
        blockedReason = "p-admission";
      }
    } else if (t < r.prefillEndMs - 1e-9) {
      const pWorker = workerStates.find((ws) => ws.w.instanceId === r.assignedInstanceId);
      const sched = pWorker?.af?.lanes.flatMap((l) => l.scheduled).find((s) => s.id === r.id);
      instanceId = r.assignedInstanceId;
      kvBlocksAllocated = pBlocksFor(r.inputTokens);
      if (sched) {
        phase = "prefill";
        prefill++;
        stepTokensAllocated = sched.tokens;
      } else {
        phase = "stalled";
        stalled++;
      }
    } else if (t < (r.networkStartMs ?? r.prefillEndMs) - 1e-9) {
      phase = "waiting-transfer";
      waitingTransfer++;
      instanceId = r.assignedInstanceId;
      sourceKvBlocks = pBlocksFor(r.inputTokens);
      kvBlocksAllocated = sourceKvBlocks;
      waitedMs = Math.max(0, t - r.prefillEndMs);
      blockedReason = transferringReq ? "link-busy" : (activeHoldD?.primaryReason ?? "seq");
    } else if (t < (r.networkEndMs ?? r.prefillEndMs) - 1e-9) {
      phase = "transferring";
      transferring++;
      instanceId = r.assignedInstanceId;
      sourceKvBlocks = pBlocksFor(r.inputTokens);
      targetReservedKvBlocks = dBlocksFor(r.inputTokens + r.outputTokens - 1);
      targetInstanceId = r.decodeInstanceId ?? "D01";
      // Wire transfer carries the P-pool prefill KV blocks; D-pool reserved blocks are reported separately!
      kvBlocksAllocated = sourceKvBlocks;
    } else if (t < (r.decodeStartMs ?? r.firstTokenMs) - 1e-9) {
      phase = "waiting-decode";
      waitingDecode++;
      instanceId = r.decodeInstanceId ?? null;
      kvBlocksAllocated = dBlocksFor(r.inputTokens + r.outputTokens - 1);
      waitedMs = Math.max(0, t - (r.networkEndMs ?? t));
    } else {
      const dWorker = workerStates.find((ws) => ws.w.instanceId === r.decodeInstanceId);
      const sched = dWorker?.af?.lanes.flatMap((l) => l.scheduled).find((s) => s.id === r.id);
      instanceId = r.decodeInstanceId ?? null;
      kvBlocksAllocated = dBlocksFor(r.inputTokens + r.outputTokens - 1);
      phase = "decode";
      decode++;
      stepTokensAllocated = sched?.tokens ?? 1;
    }

    reqSnapshots.push(
      Object.freeze({
        id: r.id,
        label: r.label,
        phase,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        processedInputTokens: processedInput,
        emittedOutputTokens: emitted,
        stepTokensAllocated,
        kvBlocksAllocated,
        queueRank,
        waitedMs,
        totalResidentMs,
        evictedAtMs: null,
        evictedWaitMs: null,
        isRebuilding: false,
        rebuildElapsedMs: null,
        ...(sourceKvBlocks !== undefined ? { sourceKvBlocks } : {}),
        ...(targetReservedKvBlocks !== undefined ? { targetReservedKvBlocks } : {}),
        ...(targetInstanceId !== undefined ? { targetInstanceId } : {}),
        instanceId,
        wasPreempted: false,
        blockedReason,
      }),
    );
  }

  const heldReqs = run.requests
    .filter(
      (r) => r.prefillEndMs <= t + 1e-9 && r.networkStartMs !== undefined && t < r.networkStartMs - 1e-9,
    )
    .sort((a, b) => (a.networkStartMs ?? 0) - (b.networkStartMs ?? 0) || a.prefillEndMs - b.prefillEndMs);

  const dOccupantsDefault = workerStates
    .filter((ws) => ws.w.pool === "D")
    .flatMap((ws) => ws.af?.lanes.flatMap((l) => l.activeReqIds) ?? []);

  const synthesizedDLanes: PdAdmissionHoldSpan["lanes"][number][] = workerStates
    .filter((ws) => ws.w.pool === "D")
    .flatMap((ws) => {
      const dpCount = Math.max(1, dPlan.inputSummary.dpSize);
      const maxSeqPerLane = Math.min(dPlan.inputSummary.maxNumSeqs, dPlan.inputSummary.maxNumBatchedTokens);
      return Array.from({ length: dpCount }, (_, laneIdx) => {
        const afLane = ws.af?.lanes.find((l) => l.laneIndex === laneIdx);
        const liveSnap = liveResourcesByLane.get(
          laneKeyString({ instanceId: ws.w.instanceId, laneIndex: laneIdx }),
        );
        const liveReqsOnLane = liveSnap
          ? liveSnap.activeSlotLeases.map((l) => run.requests[l.reqId]!)
          : run.requests.filter((r) => {
              if (r.networkStartMs === undefined || r.networkStartMs > t + 1e-9 || r.endMs <= t + 1e-9) {
                return false;
              }
              const loc = dLaneByReq.get(r.id);
              return loc
                ? loc.workerIndex === ws.w.workerIndex && loc.laneIndex === laneIdx
                : r.decodeInstanceId === ws.w.instanceId && laneIdx === 0;
            });
        const liveBlocks = liveReqsOnLane.reduce(
          (s, r) => s + dBlocksFor(r.inputTokens + r.outputTokens - 1),
          0,
        );
        const reservedSeqs = liveSnap
          ? liveSnap.usedSeqs
          : Math.max(afLane?.reservedSeqs ?? 0, liveReqsOnLane.length);
        const usedBlocks = liveSnap ? liveSnap.usedBlocks : Math.max(afLane?.usedBlocks ?? 0, liveBlocks);
        const maxSeqs = liveSnap?.maxSeqs ?? afLane?.maxSeqs ?? maxSeqPerLane;
        const totalBlocks = liveSnap?.totalBlocks ?? afLane?.totalBlocks ?? dQ2.usableBlocksPoint;
        return {
          workerIndex: ws.w.workerIndex,
          laneIndex: laneIdx,
          reservedSeqs,
          heldSeqs: liveSnap?.heldSeqs ?? afLane?.heldSeqs ?? 0,
          maxSeqs,
          usedBlocks,
          totalBlocks,
          ...(afLane?.stateSlots !== undefined ? { stateSlots: afLane.stateSlots } : {}),
          reasonMask: Number(reservedSeqs >= maxSeqs),
          primaryReason: "seq" as const,
          occupyingReqIds: liveReqsOnLane.map((r) => r.id),
          heldReqIds: [],
        };
      });
    });

  const pdLink: WorkbenchPdLinkAtClock = Object.freeze({
    state: transferringReq ? "transferring" : "idle",
    payloadGiBps: run.deployment.effectiveConfig.payloadGiBps,
    activeTransfer: transferringReq
      ? Object.freeze({
          reqId: transferringReq.id,
          label: transferringReq.label,
          fromInstanceId: transferringReq.assignedInstanceId,
          toInstanceId: transferringReq.decodeInstanceId ?? "D01",
          startMs: transferringReq.networkStartMs!,
          endMs: transferringReq.networkEndMs!,
          progress: Math.min(
            1,
            Math.max(
              0,
              (t - transferringReq.networkStartMs!) /
                Math.max(1e-9, transferringReq.networkEndMs! - transferringReq.networkStartMs!),
            ),
          ),
          payloadMiB: (run._internal.pdPayloadBytesByReq[transferringReq.id] ?? 0) / (1024 * 1024),
          sourceBlocks: pBlocksFor(transferringReq.inputTokens),
          targetReservedBlocks: dBlocksFor(transferringReq.inputTokens + transferringReq.outputTokens - 1),
        })
      : null,
    heldQueue: Object.freeze(
      heldReqs.map((hr) => {
        const neededDecodeBlocks = dBlocksFor(hr.inputTokens + hr.outputTokens - 1);
        if (transferringReq) {
          const linkRelMs = transferringReq.networkEndMs ?? null;
          const xferTo = transferringReq.decodeInstanceId ?? "D01";
          return Object.freeze({
            reqId: hr.id,
            label: hr.label,
            heldOnInstanceId: hr.assignedInstanceId,
            heldSinceMs: hr.prefillEndMs,
            waitingMs: Math.max(0, t - hr.prefillEndMs),
            neededDecodeBlocks,
            blockedByInstanceId: xferTo,
            blockingReason: "link-busy" as const,
            reasonMask: 0,
            reasonDetail: `跨池传输链路正由 ${transferringReq.label} 占用（${transferringReq.assignedInstanceId} → ${xferTo}${linkRelMs !== null ? `，预计 ${linkRelMs.toFixed(1)} ms 传完` : ""}）`,
            occupyingReqIds: Object.freeze([transferringReq.id]),
            earliestReleaseReqId: transferringReq.id,
            expectedReleaseMs: linkRelMs,
            remainingHoldMs: linkRelMs !== null ? Math.max(0, linkRelMs - t) : null,
          });
        }

        const lanesForEval =
          activeHoldD && activeHoldD.lanes.length > 0 ? activeHoldD.lanes : synthesizedDLanes;
        const evalHold = evaluatePdBlockedLanes(
          "D",
          lanesForEval,
          neededDecodeBlocks,
          hr.label,
          t,
          (oid) => run.requests[oid]?.endMs ?? null,
        );
        const occIds =
          activeHoldD && activeHoldD.occupyingReqIds.length > 0
            ? activeHoldD.occupyingReqIds
            : dOccupantsDefault;
        let earliestId = evalHold.earliestReleaseReqId ?? activeHoldD?.earliestReleaseReqId ?? null;
        let expectedRel = evalHold.expectedReleaseMs ?? activeHoldD?.expectedReleaseMs ?? null;
        if (expectedRel === null && occIds.length > 0) {
          for (const oid of occIds) {
            const oEnd = run.requests[oid]?.endMs ?? Infinity;
            if (expectedRel === null || oEnd < expectedRel) {
              expectedRel = oEnd;
              earliestId = oid;
            }
          }
        }
        return Object.freeze({
          reqId: hr.id,
          label: hr.label,
          heldOnInstanceId: hr.assignedInstanceId,
          heldSinceMs: hr.prefillEndMs,
          waitingMs: Math.max(0, t - hr.prefillEndMs),
          neededDecodeBlocks,
          blockedByInstanceId: evalHold.blockedByInstanceId,
          blockingReason: evalHold.primaryReason,
          reasonMask: evalHold.combinedReasonMask,
          reasonDetail: evalHold.reasonDetail,
          laneDiagnostics: evalHold.laneDiagnostics,
          occupyingReqIds: Object.freeze([...occIds]),
          earliestReleaseReqId: earliestId,
          expectedReleaseMs: expectedRel,
          remainingHoldMs: expectedRel !== null ? Math.max(0, expectedRel - t) : null,
        });
      }),
    ),
  });

  const instances: WorkbenchInstanceAtClock[] = workerStates.map(({ w, plan, af, located }, idx) => {
    const q2 = plan.fourQuestions.q2Capacity;
    const schedIds = af ? af.lanes.flatMap((l) => l.scheduled.map((s) => s.id)) : [];
    const activeIds = af ? af.lanes.flatMap((l) => l.activeReqIds) : [];
    const activeIdSet = new Set(activeIds);

    const heldOnThisP =
      w.pool === "P"
        ? run.requests.filter(
            (r) =>
              r.assignedInstanceId === w.instanceId &&
              r.prefillEndMs <= t + 1e-9 &&
              (r.networkEndMs ?? r.prefillEndMs) > t + 1e-9,
          )
        : [];
    const dReservedReqs =
      w.pool === "D"
        ? run.requests.filter(
            (r) =>
              r.decodeInstanceId === w.instanceId &&
              r.networkStartMs !== undefined &&
              r.networkStartMs <= t + 1e-9 &&
              r.endMs > t + 1e-9,
          )
        : [];
    const reservedTransferringReqs = dReservedReqs.filter(
      (r) => !activeIdSet.has(r.id) && t < (r.networkEndMs ?? r.prefillEndMs) - 1e-9,
    );
    const reservedWaitingDecodeReqs = dReservedReqs.filter(
      (r) => !activeIdSet.has(r.id) && t >= (r.networkEndMs ?? r.prefillEndMs) - 1e-9,
    );

    const activeOccupants = activeIds
      .map((rid) => {
        const rr = run.requests[rid]!;
        const relMs = w.pool === "D" ? rr.endMs : (rr.networkEndMs ?? rr.prefillEndMs);
        return Object.freeze({
          reqId: rid,
          label: rr.label,
          state: "active" as const,
          expectedReleaseMs: relMs,
          remainingMs: Math.max(0, relMs - t),
        });
      })
      .sort((a, b) => a.expectedReleaseMs - b.expectedReleaseMs);

    const reservedOccupants = [
      ...reservedTransferringReqs.map((rr) =>
        Object.freeze({
          reqId: rr.id,
          label: rr.label,
          state: "reserved-transferring" as const,
          expectedReleaseMs: rr.endMs,
          remainingMs: Math.max(0, rr.endMs - t),
          ...(rr.networkEndMs !== undefined ? { transferEndMs: rr.networkEndMs } : {}),
        }),
      ),
      ...reservedWaitingDecodeReqs.map((rr) =>
        Object.freeze({
          reqId: rr.id,
          label: rr.label,
          state: "reserved-waiting" as const,
          expectedReleaseMs: rr.endMs,
          remainingMs: Math.max(0, rr.endMs - t),
        }),
      ),
    ];

    const dpCount = Math.max(1, plan.inputSummary.dpSize);
    const maxSeqPerLane = Math.min(
      plan.inputSummary.maxNumSeqs,
      w.pool === "D" ? plan.inputSummary.maxNumBatchedTokens : Infinity,
    );
    const dpLanes: WorkbenchDpLaneAtClock[] = Array.from({ length: dpCount }, (_, laneIdx) => {
      const afLane = af?.lanes.find((ln) => ln.laneIndex === laneIdx);
      const liveLane = liveResourcesByLane.get(
        laneKeyString({ instanceId: w.instanceId, laneIndex: laneIdx }),
      );
      if (liveLane) {
        return Object.freeze({
          laneIndex: laneIdx,
          busy: Boolean(afLane && afLane.scheduledTokens > 0),
          usedSeqs: liveLane.usedSeqs,
          heldSeqs: liveLane.heldSeqs,
          maxSeqs: liveLane.maxSeqs,
          usedBlocks: liveLane.usedBlocks,
          totalBlocks: liveLane.totalBlocks,
          scheduledTokens: afLane?.scheduledTokens ?? 0,
          tokenBudget: afLane?.tokenBudget ?? plan.inputSummary.maxNumBatchedTokens,
        });
      }
      if (w.pool === "D") {
        const synth = synthesizedDLanes.find(
          (sl) => sl.workerIndex === w.workerIndex && sl.laneIndex === laneIdx,
        );
        return Object.freeze({
          laneIndex: laneIdx,
          busy: Boolean(afLane && afLane.scheduledTokens > 0),
          usedSeqs: synth?.reservedSeqs ?? afLane?.reservedSeqs ?? 0,
          heldSeqs: synth?.heldSeqs ?? afLane?.heldSeqs ?? 0,
          maxSeqs: synth?.maxSeqs ?? afLane?.maxSeqs ?? maxSeqPerLane,
          usedBlocks: synth?.usedBlocks ?? afLane?.usedBlocks ?? 0,
          totalBlocks: synth?.totalBlocks ?? afLane?.totalBlocks ?? q2.usableBlocksPoint,
          scheduledTokens: afLane?.scheduledTokens ?? 0,
          tokenBudget: afLane?.tokenBudget ?? plan.inputSummary.maxNumBatchedTokens,
        });
      }
      const heldOnLane = heldOnThisP.filter((r) => {
        const loc = pLaneByReq.get(r.id);
        return loc ? loc.laneIndex === laneIdx : laneIdx === 0;
      });
      const heldBlocksOnLane = heldOnLane.reduce((s, r) => s + pBlocksFor(r.inputTokens), 0);
      return Object.freeze({
        laneIndex: laneIdx,
        busy: Boolean(afLane && afLane.scheduledTokens > 0),
        usedSeqs: afLane?.reservedSeqs ?? 0,
        heldSeqs: afLane?.heldSeqs ?? heldOnLane.length,
        maxSeqs: afLane?.maxSeqs ?? maxSeqPerLane,
        usedBlocks: afLane?.usedBlocks ?? heldBlocksOnLane,
        totalBlocks: afLane?.totalBlocks ?? q2.usableBlocksPoint,
        scheduledTokens: afLane?.scheduledTokens ?? 0,
        tokenBudget: afLane?.tokenBudget ?? plan.inputSummary.maxNumBatchedTokens,
      });
    });

    const usedSeqs = dpLanes.reduce((s, l) => s + l.usedSeqs, 0);
    const heldSeqs = dpLanes.reduce((s, l) => s + l.heldSeqs, 0);
    const maxSeqs = dpLanes.reduce((s, l) => s + l.maxSeqs, 0);
    const usedBlocks = dpLanes.reduce((s, l) => s + l.usedBlocks, 0);
    const totalBlocks = dpLanes.reduce((s, l) => s + l.totalBlocks, 0);
    const schedToks = dpLanes.reduce((s, l) => s + l.scheduledTokens, 0);
    const tokBudget = dpLanes.reduce((s, l) => s + l.tokenBudget, 0);

    return Object.freeze({
      instanceId: w.instanceId,
      role: w.pool === "P" ? ("prefill" as const) : ("decode" as const),
      index: idx,
      busy: Boolean(af),
      stepIndex: af ? af.stepIndex : null,
      stepStartMs: af ? af.startMs : null,
      stepEndMs: af ? af.endMs : null,
      activeBatchReqIds: Object.freeze(schedIds.length > 0 ? schedIds : activeIds),
      reservedTransferringReqIds: Object.freeze(reservedTransferringReqs.map((r) => r.id)),
      reservedWaitingDecodeReqIds: Object.freeze(reservedWaitingDecodeReqs.map((r) => r.id)),
      scheduledTokens: schedToks,
      tokenBudget: tokBudget,
      usedSeqs,
      heldSeqs,
      maxSeqs,
      usedBlocks,
      totalBlocks,
      dpLanes: Object.freeze(dpLanes),
      currentLayerIndex: located?.layer?.layerIndex ?? null,
      currentLayerArch: located?.layer?.archKind ?? null,
      currentOpTitle: located?.operation.title ?? null,
      currentOpDurationMs: located?.operation.durationMs ?? null,
      slotOccupants: Object.freeze([...activeOccupants, ...reservedOccupants]),
    });
  });

  // Select target worker: if focusedReq is held waiting for D, transferring to D, or running on D, inspect the blocking/hosting D worker!
  const focusedSnap = focusedReqId !== null ? reqSnapshots[focusedReqId] : undefined;
  const focusedHoldItem =
    focusedReqId !== null ? pdLink.heldQueue.find((h) => h.reqId === focusedReqId) : undefined;
  const preferredWorkerId =
    explicitInstanceId ??
    (focusedSnap?.phase === "prefill" || focusedSnap?.phase === "waiting"
      ? (focusedSnap.instanceId ?? undefined)
      : focusedHoldItem
        ? focusedHoldItem.blockedByInstanceId
        : focusedSnap?.phase === "transferring"
          ? (focusedSnap.targetInstanceId ?? run.requests[focusedReqId!]?.decodeInstanceId)
          : focusedSnap?.phase === "decode" || focusedSnap?.phase === "waiting-decode"
            ? run.requests[focusedReqId!]?.decodeInstanceId
            : activeHoldD
              ? activeHoldD.blockedByInstanceId
              : undefined);

  const targetWorker =
    (preferredWorkerId ? workerStates.find((ws) => ws.w.instanceId === preferredWorkerId) : undefined) ??
    workerStates.find((ws) => ws.w.pool === "D" && ws.af) ??
    workerStates.find((ws) => ws.af) ??
    workerStates[0]!;

  const taf = targetWorker.af;
  const targetLane =
    (taf && focusedReqId !== null
      ? taf.lanes.find(
          (l) => l.scheduled.some((s) => s.id === focusedReqId) || l.activeReqIds.includes(focusedReqId),
        )
      : undefined) ?? (taf ? (taf.lanes[taf.criticalLaneIndex] ?? taf.lanes[0]) : undefined);
  const targetLaneIdx = targetLane?.laneIndex ?? 0;
  const tQ2 = targetWorker.plan.fourQuestions.q2Capacity;
  const limitTok = targetLane?.tokenBudget ?? targetWorker.plan.inputSummary.maxNumBatchedTokens;
  const usedTok = targetLane?.scheduledTokens ?? 0;
  const synthTargetLane =
    targetWorker.w.pool === "D"
      ? synthesizedDLanes.find(
          (l) => l.workerIndex === targetWorker.w.workerIndex && l.laneIndex === targetLaneIdx,
        )
      : undefined;

  const holdHead = pdLink.heldQueue[0];
  const isTargetD = targetWorker.w.pool === "D";
  let primaryBottleneck: WorkbenchAdmissionRulersAtClock["primaryBottleneck"] = "none";
  let bottleneckSummary: string | null = null;

  if (isTargetD && holdHead) {
    if (holdHead.blockingReason === "link-busy") {
      if (holdHead.blockedByInstanceId === targetWorker.w.instanceId) {
        primaryBottleneck = "d-admission";
        bottleneckSummary = `${holdHead.label} 已在 ${holdHead.heldOnInstanceId} 完成预填，因${holdHead.reasonDetail ?? "跨池传输链路繁忙"}而暂留 ${holdHead.heldOnInstanceId} 等待拉取`;
      }
    } else {
      const targetDiag =
        holdHead.laneDiagnostics?.find(
          (d) => d.instanceId === targetWorker.w.instanceId && d.laneIndex === targetLaneIdx,
        ) ?? holdHead.laneDiagnostics?.find((d) => d.instanceId === targetWorker.w.instanceId);
      const localReason = targetDiag?.blockingReason ?? holdHead.blockingReason;
      primaryBottleneck = localReason === "seq" ? "seq" : localReason === "kv" ? "kv" : "d-admission";
      const occLabels = holdHead.occupyingReqIds.map(formatRequestLabel).join(", ");
      const relInstId =
        holdHead.earliestReleaseReqId !== null
          ? run.requests[holdHead.earliestReleaseReqId]?.decodeInstanceId
          : undefined;
      const multiD = run.deployment.effectiveConfig.decodeInstances > 1;
      const relText =
        holdHead.earliestReleaseReqId !== null && holdHead.expectedReleaseMs !== null
          ? `，最早由 ${multiD && relInstId ? `${relInstId} 的 ` : ""}${formatRequestLabel(holdHead.earliestReleaseReqId)} 于 ${holdHead.expectedReleaseMs.toFixed(1)} ms 释放`
          : "";
      const reasonClause = holdHead.reasonDetail ?? `${targetWorker.w.instanceId} 准入资源已满`;
      bottleneckSummary = `${holdHead.label} 已在 ${holdHead.heldOnInstanceId} 完成预填，因 ${reasonClause}（占用请求：${occLabels || "无"}${relText}）而留存 ${holdHead.heldOnInstanceId} 等待拉取`;
    }
  }

  const admission: WorkbenchAdmissionRulersAtClock = Object.freeze({
    instanceId: targetWorker.w.instanceId,
    laneIndex: targetLaneIdx,
    stepIndex: taf ? taf.stepIndex : null,
    primaryBottleneck,
    bottleneckSummary,
    tokenRuler: Object.freeze({
      used: usedTok,
      limit: limitTok,
      utilization: limitTok > 0 ? usedTok / limitTok : 0,
      segments: Object.freeze(
        (targetLane?.scheduled ?? []).map((s) =>
          Object.freeze({
            reqId: s.id,
            label: formatRequestLabel(s.id),
            tokens: s.tokens,
            phase: targetWorker.w.pool === "P" ? ("prefill" as const) : ("decode" as const),
            fractionOfLimit: limitTok > 0 ? s.tokens / limitTok : 0,
          }),
        ),
      ),
      blockedHead:
        isTargetD && holdHead
          ? Object.freeze({
              reqId: holdHead.reqId,
              label: holdHead.label,
              neededTokens: 1,
              remainingBudget: Math.max(0, limitTok - usedTok),
            })
          : null,
    }),
    seqRuler: Object.freeze({
      used: synthTargetLane?.reservedSeqs ?? targetLane?.reservedSeqs ?? 0,
      limit:
        synthTargetLane?.maxSeqs ??
        targetLane?.maxSeqs ??
        Math.min(
          targetWorker.plan.inputSummary.maxNumSeqs,
          isTargetD ? targetWorker.plan.inputSummary.maxNumBatchedTokens : Infinity,
        ),
      held: targetLane?.heldSeqs ?? 0,
      blocked: primaryBottleneck === "seq",
    }),
    kvRuler: Object.freeze({
      usedBlocks: synthTargetLane?.usedBlocks ?? targetLane?.usedBlocks ?? 0,
      totalBlocks: synthTargetLane?.totalBlocks ?? targetLane?.totalBlocks ?? tQ2.usableBlocksPoint,
      headNeededBlocks: isTargetD && holdHead ? holdHead.neededDecodeBlocks : 0,
      blocked: primaryBottleneck === "kv",
    }),
  });

  const activeBatchIds = taf ? taf.lanes.flatMap((l) => l.scheduled.map((s) => s.id)) : [];
  const inBatch = focusedReqId !== null && activeBatchIds.includes(focusedReqId);
  let nonParticipationNotice: string | null = null;
  if (focusedReqId !== null && !inBatch && focusedSnap) {
    const batchLabels = activeBatchIds.map(formatRequestLabel).join(", ");
    if (focusedHoldItem) {
      if (focusedHoldItem.blockingReason === "link-busy") {
        nonParticipationNotice = `${focusedSnap.label} 已在 ${focusedHoldItem.heldOnInstanceId} 完成预填并押块留存，当前因${focusedHoldItem.reasonDetail ?? "跨池链路正在传输其他请求 KV"}而等待拉取，未参与任何算子计算；下方展示的是 ${targetWorker.w.instanceId} 当前在算批次（${batchLabels || "空闲"}）层与算子剖面。`;
      } else {
        const relInstId =
          focusedHoldItem.earliestReleaseReqId !== null
            ? run.requests[focusedHoldItem.earliestReleaseReqId]?.decodeInstanceId
            : undefined;
        const multiD = run.deployment.effectiveConfig.decodeInstances > 1;
        const relStr =
          focusedHoldItem.earliestReleaseReqId !== null && focusedHoldItem.expectedReleaseMs !== null
            ? `，最早由 ${multiD && relInstId ? `${relInstId} 的 ` : ""}${formatRequestLabel(focusedHoldItem.earliestReleaseReqId)} 于 ${focusedHoldItem.expectedReleaseMs.toFixed(1)} ms 完成释放`
            : "";
        const targetDiag =
          focusedHoldItem.laneDiagnostics?.find(
            (d) => d.instanceId === targetWorker.w.instanceId && d.laneIndex === targetLaneIdx,
          ) ?? focusedHoldItem.laneDiagnostics?.find((d) => d.instanceId === targetWorker.w.instanceId);
        const effReason = targetDiag?.blockingReason ?? focusedHoldItem.blockingReason;
        const multiChannel = multiD || targetWorker.plan.inputSummary.dpSize > 1;
        const resourcePhrase =
          effReason === "kv"
            ? `占用 ${targetWorker.w.instanceId} KV 块池（${focusedHoldItem.reasonDetail ?? `需 ${focusedHoldItem.neededDecodeBlocks} 块`}）`
            : effReason === "state_slots"
              ? `占满 ${targetWorker.w.instanceId} 线性状态槽（${focusedHoldItem.reasonDetail ?? ""}）`
              : `占满 ${targetWorker.w.instanceId} 序列槽位${multiChannel && focusedHoldItem.reasonDetail ? `（${focusedHoldItem.reasonDetail}）` : ""}`;
        nonParticipationNotice = `${focusedSnap.label} 已在 ${focusedHoldItem.heldOnInstanceId} 完成预填并押块留存，当前未参与任何算子计算；下方展示的是${resourcePhrase}的在算批次（${batchLabels || "空闲"}）层与算子剖面${relStr}。`;
      }
    } else if (focusedSnap.phase === "transferring") {
      nonParticipationNotice = `${focusedSnap.label} 当前正在跨池传输 KV（${focusedSnap.instanceId ?? "P01"} 发送 ${focusedSnap.sourceKvBlocks ?? focusedSnap.kvBlocksAllocated} 块 → ${focusedSnap.targetInstanceId ?? targetWorker.w.instanceId} 已预留序列槽位与 ${focusedSnap.targetReservedKvBlocks ?? 0} 块，传输完成后于下一解码步入批），尚未参与本步算子计算；下方展示的是 ${targetWorker.w.instanceId} 当前在算批次（${batchLabels || "空闲"}）层与算子剖面。`;
    } else {
      nonParticipationNotice = `${focusedSnap.label} 当前处于 ${focusedSnap.phase} 状态，未参与 ${targetWorker.w.instanceId} 当前批次（${batchLabels || "空闲"}）的层与算子计算。`;
    }
  }

  const targetLaneRawCost = targetLane?.cost ?? taf?.criticalCost ?? null;
  const targetLaneBill =
    targetLaneRawCost && "charges" in targetLaneRawCost ? (targetLaneRawCost as StepBill) : null;
  const activeComputationCompiled = taf
    ? (getCompiledClockCached(targetWorker.plan, targetLaneBill) ?? targetWorker.compiled)
    : null;
  const activeComputationLocated =
    taf && activeComputationCompiled
      ? locateStepOperationAt(activeComputationCompiled, t - taf.startMs, taf.endMs - taf.startMs)
      : null;

  const activeComputation: WorkbenchActiveComputationAtClock = Object.freeze({
    instanceId: targetWorker.w.instanceId,
    role: targetWorker.w.pool === "P" ? "prefill" : "decode",
    stepIndex: taf ? taf.stepIndex : null,
    stepStartMs: taf ? taf.startMs : null,
    stepEndMs: taf ? taf.endMs : null,
    activeBatchReqIds: Object.freeze(activeBatchIds),
    scheduledTokens: usedTok,
    focusedReqId,
    focusedRequestInActiveBatch: inBatch,
    nonParticipationNotice,
    compiledClock: activeComputationCompiled,
    located: activeComputationLocated,
    currentLayer: activeComputationLocated?.layer ?? null,
    currentOperation: activeComputationLocated?.operation ?? null,
  });

  return Object.freeze({
    clockMs: t,
    elapsedMs: run.metrics.elapsedMs,
    population: Object.freeze({
      total: run.requests.length,
      unarrived,
      waiting,
      ingressWaiting,
      localReserved,
      prefill,
      rebuild: 0,
      waitingTransfer,
      transferring,
      waitingDecode,
      decode,
      stalled,
      completed,
      runningTotal: prefill + decode,
      emittedTokensSoFar,
    }),
    requests: Object.freeze(reqSnapshots),
    admission,
    instances: Object.freeze(instances),
    pdLink,
    activeComputation,
  });
}

export function queryWorkbenchStageAt(
  run: WorkbenchSimulationRun,
  clockMs: number,
  options?: number | QueryWorkbenchStageOptions,
): WorkbenchStageSnapshot {
  const clamped = Math.max(0, Math.min(run.metrics.elapsedMs, Number.isFinite(clockMs) ? clockMs : 0));
  const opts: QueryWorkbenchStageOptions =
    typeof options === "number" ? { focusedReqId: options } : (options ?? {});
  const focusedReqId =
    opts.focusedReqId !== undefined &&
    Number.isInteger(opts.focusedReqId) &&
    opts.focusedReqId >= 0 &&
    opts.focusedReqId < run.requests.length
      ? opts.focusedReqId
      : null;

  return run.topology === "pd"
    ? queryPdStageAt(run, clamped, focusedReqId, opts.activeInstanceId)
    : queryMixedStageAt(run, clamped, focusedReqId, opts.activeInstanceId);
}
