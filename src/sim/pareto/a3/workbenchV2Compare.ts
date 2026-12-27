import type { CompareWorkbenchRunsOptions } from "./trace/exportBuilder";
import type { WorkbenchComparisonReport, WorkbenchSimulationRun } from "./trace/types";
import type {
  ComparisonReportV2,
  DivergenceFact,
  DivergenceKind,
  LaneKey,
  PdGatewayAbReport,
  PdGatewayRunMetrics,
  RequestComparisonFact,
  RequestLifecycleV2,
  RequestPhaseV2,
} from "./workbenchContracts";
import { getOrBuildWorkbenchV2Ledger, type WorkbenchV2Ledger } from "./workbenchV2Ledger";
import { createPlayableSourceFromLedger, queryPlayableStageSnapshotV2 } from "./workbenchV2Query";

function sumPhaseDurationMs(req: RequestLifecycleV2, phase: RequestPhaseV2): number {
  let sum = 0;
  for (const sp of req.spans) {
    if (sp.phase === phase) sum += sp.endMs - sp.startMs;
  }
  return sum;
}

function sameIds(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function detectQueueOrderFirstDivergence(
  baseLedger: WorkbenchV2Ledger,
  candLedger: WorkbenchV2Ledger,
): DivergenceFact | null {
  const baseSrf = baseLedger.run.deployment.effectiveConfig.shortRequestFirst;
  const candSrf = candLedger.run.deployment.effectiveConfig.shortRequestFirst;
  if (!baseSrf?.enabled && !candSrf?.enabled) return null;
  if (baseLedger.run.topology !== candLedger.run.topology) return null;

  const checkpoints = new Set<number>();
  for (const ledger of [baseLedger, candLedger]) {
    const srf = ledger.run.deployment.effectiveConfig.shortRequestFirst;
    const waitMs = srf?.enabled ? (srf.maxLongWaitMs ?? 0) : 0;
    const limit = srf?.enabled ? (srf.thresholdTokens ?? 256) : 256;
    for (const r of ledger.requests) {
      checkpoints.add(r.arrivalMs);
      if (waitMs > 0 && r.inputTokens > limit && r.arrivalMs + waitMs < r.startMs) {
        checkpoints.add(r.arrivalMs + waitMs);
      }
    }
  }

  const baseSrc = createPlayableSourceFromLedger(baseLedger);
  const candSrc = createPlayableSourceFromLedger(candLedger);
  const sortedTimes = [...checkpoints].sort((a, b) => a - b);

  for (const t of sortedTimes) {
    const bSnap = queryPlayableStageSnapshotV2(baseSrc, {
      clockMs: t,
      observation: { scope: "global", reqId: null, instanceId: null, lane: null },
      windowMs: 0,
      previousClockMs: null,
    });
    const cSnap = queryPlayableStageSnapshotV2(candSrc, {
      clockMs: t,
      observation: { scope: "global", reqId: null, instanceId: null, lane: null },
      windowMs: 0,
      previousClockMs: null,
    });

    const nQueues = Math.min(bSnap.queues.length, cSnap.queues.length);
    for (let qi = 0; qi < nQueues; qi++) {
      const bq = bSnap.queues[qi]!;
      const cq = cSnap.queues[qi]!;
      const bOrder = new Map<number, number>();
      for (let bi = 0; bi < bq.projectedWaiting.length; bi++) {
        bOrder.set(bq.projectedWaiting[bi]!.reqId, bi);
      }
      for (let ci = 0; ci < cq.projectedWaiting.length; ci++) {
        const iId = cq.projectedWaiting[ci]!.reqId;
        const bPosI = bOrder.get(iId);
        if (bPosI === undefined) continue;
        for (let cj = ci + 1; cj < cq.projectedWaiting.length; cj++) {
          const jId = cq.projectedWaiting[cj]!.reqId;
          const bPosJ = bOrder.get(jId);
          if (bPosJ !== undefined && bPosJ < bPosI) {
            return Object.freeze({
              kind: "queue-order",
              timeMs: t,
              reqId: iId,
              baseLane: bq.lane,
              candidateLane: cq.lane,
              baseEventIds: Object.freeze([]),
              candidateEventIds: Object.freeze([]),
              baseValue: `#${String(jId + 1).padStart(2, "0")} → #${String(iId + 1).padStart(2, "0")}`,
              candidateValue: `#${String(iId + 1).padStart(2, "0")} → #${String(jId + 1).padStart(2, "0")}`,
              unit: null,
              summary: `等待队列投影在 ${t.toFixed(3)} ms 发生换位`,
            });
          }
        }
      }
    }
  }
  return null;
}

function detectStepAndEventFirstDivergence(
  baseLedger: WorkbenchV2Ledger,
  candLedger: WorkbenchV2Ledger,
): DivergenceFact | null {
  const holder: { best: DivergenceFact | null } = { best: null };
  const consider = (fact: DivergenceFact) => {
    if (!holder.best || fact.timeMs < holder.best.timeMs - 1e-6) {
      holder.best = fact;
    }
  };

  if (
    baseLedger.run.topology === candLedger.run.topology &&
    baseLedger.channels.length === candLedger.channels.length
  ) {
    for (let ci = 0; ci < baseLedger.channels.length; ci++) {
      const bCh = baseLedger.channels[ci]!;
      const cCh = candLedger.channels[ci]!;
      const nSteps = Math.min(bCh.steps.length, cCh.steps.length);
      for (let si = 0; si < nSteps; si++) {
        const bs = bCh.steps[si]!;
        const cs = cCh.steps[si]!;
        const tStart = Math.min(bs.startMs, cs.startMs);
        if (holder.best && tStart > holder.best.timeMs + 1e-6) break;

        if (Math.abs(bs.startMs - cs.startMs) > 1e-5) {
          consider(
            Object.freeze({
              kind: "admission",
              timeMs: tStart,
              reqId: bs.members[0]?.reqId ?? cs.members[0]?.reqId ?? null,
              baseLane: bCh.lane,
              candidateLane: cCh.lane,
              baseEventIds: Object.freeze([]),
              candidateEventIds: Object.freeze([]),
              baseValue: bs.startMs,
              candidateValue: cs.startMs,
              unit: "ms",
            }),
          );
          break;
        }

        const bMembers = bs.members.map((m) => m.reqId);
        const cMembers = cs.members.map((m) => m.reqId);
        if (!sameIds(bMembers, cMembers)) {
          consider(
            Object.freeze({
              kind: "batch-members",
              timeMs: tStart,
              reqId: cMembers.find((id) => !bMembers.includes(id)) ?? bMembers[0] ?? null,
              baseLane: bCh.lane,
              candidateLane: cCh.lane,
              baseEventIds: Object.freeze([]),
              candidateEventIds: Object.freeze([]),
              baseValue: bMembers.length,
              candidateValue: cMembers.length,
              unit: "requests",
            }),
          );
          break;
        }

        const bToks = bs.members.map((m) => m.scheduledPositions);
        const cToks = cs.members.map((m) => m.scheduledPositions);
        if (!sameIds(bToks, cToks)) {
          const diffIdx = bToks.findIndex((v, idx) => v !== cToks[idx]);
          consider(
            Object.freeze({
              kind: "token-allocation",
              timeMs: tStart,
              reqId: diffIdx >= 0 ? bs.members[diffIdx]!.reqId : null,
              baseLane: bCh.lane,
              candidateLane: cCh.lane,
              baseEventIds: Object.freeze([]),
              candidateEventIds: Object.freeze([]),
              baseValue: bs.scheduledTokens,
              candidateValue: cs.scheduledTokens,
              unit: "tokens",
            }),
          );
          break;
        }

        if (Math.abs(bs.frameEndMs - cs.frameEndMs) > 1e-5) {
          consider(
            Object.freeze({
              kind: "step-duration",
              timeMs: Math.min(bs.frameEndMs, cs.frameEndMs),
              reqId: bs.members[0]?.reqId ?? null,
              baseLane: bCh.lane,
              candidateLane: cCh.lane,
              baseEventIds: Object.freeze([]),
              candidateEventIds: Object.freeze([]),
              baseValue: bs.frameEndMs - bs.startMs,
              candidateValue: cs.frameEndMs - cs.startMs,
              unit: "ms",
            }),
          );
          break;
        }
      }
    }
  }

  const count = Math.min(baseLedger.requests.length, candLedger.requests.length);
  for (let i = 0; i < count; i++) {
    const br = baseLedger.requests[i]!;
    const cr = candLedger.requests[i]!;
    const bLane = baseLedger.channels[baseLedger.requestAssignedFlatLane[i] ?? 0]?.lane ?? null;
    const cLane = candLedger.channels[candLedger.requestAssignedFlatLane[i] ?? 0]?.lane ?? null;
    if (bLane && cLane && (bLane.instanceId !== cLane.instanceId || bLane.laneIndex !== cLane.laneIndex)) {
      consider(
        Object.freeze({
          kind: "assignment",
          timeMs: Math.min(br.arrivalMs, cr.arrivalMs),
          reqId: i,
          baseLane: bLane,
          candidateLane: cLane,
          baseEventIds: Object.freeze([]),
          candidateEventIds: Object.freeze([]),
          baseValue: `${bLane.instanceId}#${bLane.laneIndex}`,
          candidateValue: `${cLane.instanceId}#${cLane.laneIndex}`,
          unit: null,
        }),
      );
    }
    if (Math.abs(br.startMs - cr.startMs) > 1e-5) {
      consider(
        Object.freeze({
          kind: "admission",
          timeMs: Math.min(br.startMs, cr.startMs),
          reqId: i,
          baseLane: bLane,
          candidateLane: cLane,
          baseEventIds: Object.freeze([]),
          candidateEventIds: Object.freeze([]),
          baseValue: br.startMs,
          candidateValue: cr.startMs,
          unit: "ms",
        }),
      );
    }
  }

  return holder.best;
}

function buildRequestComparisonFact(
  reqId: number,
  baseLedger: WorkbenchV2Ledger,
  candLedger: WorkbenchV2Ledger,
): RequestComparisonFact {
  const br = baseLedger.requests[reqId]!;
  const cr = candLedger.requests[reqId]!;
  const bLane: LaneKey | null =
    baseLedger.channels[baseLedger.requestAssignedFlatLane[reqId] ?? 0]?.lane ?? null;
  const cLane: LaneKey | null =
    candLedger.channels[candLedger.requestAssignedFlatLane[reqId] ?? 0]?.lane ?? null;

  let firstWriteDivergence: DivergenceFact | null = null;
  const nWrites = Math.min(br.writeEvents.length, cr.writeEvents.length);
  for (let wi = 0; wi < nWrites; wi++) {
    const bw = br.writeEvents[wi]!;
    const cw = cr.writeEvents[wi]!;
    if (Math.abs(bw.timeMs - cw.timeMs) > 1e-5) {
      firstWriteDivergence = Object.freeze({
        kind: "output",
        timeMs: Math.min(bw.timeMs, cw.timeMs),
        reqId,
        baseLane: bw.lane,
        candidateLane: cw.lane,
        baseEventIds: Object.freeze([bw.eventId]),
        candidateEventIds: Object.freeze([cw.eventId]),
        baseValue: bw.timeMs,
        candidateValue: cw.timeMs,
        unit: "ms",
      });
      break;
    }
  }

  let firstDivergence: DivergenceFact | null = null;
  const considerReqDiv = (
    kind: DivergenceKind,
    timeMs: number,
    baseVal: number | string | null,
    candVal: number | string | null,
    unit: string | null,
  ) => {
    if (!firstDivergence || timeMs < firstDivergence.timeMs - 1e-6) {
      firstDivergence = Object.freeze({
        kind,
        timeMs,
        reqId,
        baseLane: bLane,
        candidateLane: cLane,
        baseEventIds: Object.freeze([]),
        candidateEventIds: Object.freeze([]),
        baseValue: baseVal,
        candidateValue: candVal,
        unit,
      });
    }
  };

  if (bLane && cLane && (bLane.instanceId !== cLane.instanceId || bLane.laneIndex !== cLane.laneIndex)) {
    considerReqDiv(
      "assignment",
      Math.min(br.arrivalMs, cr.arrivalMs),
      `${bLane.instanceId}#${bLane.laneIndex}`,
      `${cLane.instanceId}#${cLane.laneIndex}`,
      null,
    );
  }
  if (Math.abs(br.startMs - cr.startMs) > 1e-5) {
    considerReqDiv("admission", Math.min(br.startMs, cr.startMs), br.startMs, cr.startMs, "ms");
  }
  if (
    br.networkStartMs !== undefined &&
    cr.networkStartMs !== undefined &&
    Math.abs(br.networkStartMs - cr.networkStartMs) > 1e-5
  ) {
    considerReqDiv(
      "transfer",
      Math.min(br.networkStartMs, cr.networkStartMs),
      br.networkStartMs,
      cr.networkStartMs,
      "ms",
    );
  }
  if (br.preemptions !== cr.preemptions) {
    const pTime =
      candLedger.preemptions.find((p) => p.event.evictedReqId === reqId)?.timeMs ??
      baseLedger.preemptions.find((p) => p.event.evictedReqId === reqId)?.timeMs;
    if (pTime !== undefined) {
      considerReqDiv("preemption", pTime, br.preemptions, cr.preemptions, "count");
    }
  }
  if (firstWriteDivergence) {
    if (!firstDivergence || firstWriteDivergence.timeMs < (firstDivergence as DivergenceFact).timeMs - 1e-6) {
      firstDivergence = firstWriteDivergence;
    }
  }

  return Object.freeze({
    reqId,
    arrivalDeltaMs: cr.arrivalMs - br.arrivalMs,
    firstAdmissionDeltaMs: cr.startMs - br.startMs,
    firstTokenDeltaMs: cr.firstTokenMs - br.firstTokenMs,
    endToEndDeltaMs: cr.endToEndMs - br.endToEndMs,
    prefillComputeDeltaMs: sumPhaseDurationMs(cr, "prefill") - sumPhaseDurationMs(br, "prefill"),
    rebuildComputeDeltaMs: sumPhaseDurationMs(cr, "rebuild") - sumPhaseDurationMs(br, "rebuild"),
    waitTransferDeltaMs:
      sumPhaseDurationMs(cr, "waiting-handoff") - sumPhaseDurationMs(br, "waiting-handoff"),
    transferDeltaMs: sumPhaseDurationMs(cr, "transferring") - sumPhaseDurationMs(br, "transferring"),
    waitDecodeDeltaMs: sumPhaseDurationMs(cr, "decode-reserved") - sumPhaseDurationMs(br, "decode-reserved"),
    decodeComputeDeltaMs: sumPhaseDurationMs(cr, "decode") - sumPhaseDurationMs(br, "decode"),
    firstDivergence,
    firstWriteDivergence,
  });
}

export function buildComparisonReportV2(
  baseRun: WorkbenchSimulationRun,
  candidateRun: WorkbenchSimulationRun,
  legacyReport: WorkbenchComparisonReport,
  options?: number | CompareWorkbenchRunsOptions,
): ComparisonReportV2 {
  const opts: CompareWorkbenchRunsOptions =
    typeof options === "number" ? { focusedReqId: options } : (options ?? {});
  const baseLedger = getOrBuildWorkbenchV2Ledger(baseRun);
  const candLedger = getOrBuildWorkbenchV2Ledger(candidateRun);

  const count = Math.min(baseLedger.requests.length, candLedger.requests.length);
  const reqFacts: RequestComparisonFact[] = new Array(count);
  const fasterReqIds: number[] = [];
  const slowerReqIds: number[] = [];
  let unchangedCount = 0;
  const earlierStartReqIds: number[] = [];
  const laterStartReqIds: number[] = [];
  let unchangedStartCount = 0;
  let globalFirstWriteDiv: DivergenceFact | null = null;

  for (let i = 0; i < count; i++) {
    const fact = buildRequestComparisonFact(i, baseLedger, candLedger);
    reqFacts[i] = fact;
    if (fact.endToEndDeltaMs < -1e-3) fasterReqIds.push(i);
    else if (fact.endToEndDeltaMs > 1e-3) slowerReqIds.push(i);
    else unchangedCount++;

    if (fact.firstAdmissionDeltaMs < -1e-3) earlierStartReqIds.push(i);
    else if (fact.firstAdmissionDeltaMs > 1e-3) laterStartReqIds.push(i);
    else unchangedStartCount++;

    if (
      fact.firstWriteDivergence &&
      (!globalFirstWriteDiv || fact.firstWriteDivergence.timeMs < globalFirstWriteDiv.timeMs - 1e-6)
    ) {
      globalFirstWriteDiv = fact.firstWriteDivergence;
    }
  }

  const queueOrderFirstDivergence = detectQueueOrderFirstDivergence(baseLedger, candLedger);
  const stepDiv = detectStepAndEventFirstDivergence(baseLedger, candLedger);
  let globalFirstDivergence = stepDiv;
  if (
    queueOrderFirstDivergence &&
    (!globalFirstDivergence || queueOrderFirstDivergence.timeMs < globalFirstDivergence.timeMs - 1e-6)
  ) {
    globalFirstDivergence = queueOrderFirstDivergence;
  }

  const focusedRequestComparison =
    opts.focusedReqId !== undefined && opts.focusedReqId >= 0 && opts.focusedReqId < count
      ? reqFacts[opts.focusedReqId]!
      : null;

  return Object.freeze({
    baselineIdentity: baseLedger.identity,
    candidateIdentity: candLedger.identity,
    globalFirstDivergence,
    queueOrderFirstDivergence,
    firstWriteDivergence: globalFirstWriteDiv,
    focusedRequestComparison,
    requests: Object.freeze(reqFacts),
    outcomes: Object.freeze({
      total: count,
      fasterCount: fasterReqIds.length,
      slowerCount: slowerReqIds.length,
      unchangedCount,
      fasterReqIds: Object.freeze(fasterReqIds),
      slowerReqIds: Object.freeze(slowerReqIds),
      earlierStartCount: earlierStartReqIds.length,
      laterStartCount: laterStartReqIds.length,
      unchangedStartCount,
      earlierStartReqIds: Object.freeze(earlierStartReqIds),
      laterStartReqIds: Object.freeze(laterStartReqIds),
    }),
    legacy: legacyReport,
  });
}

/* ==========================================================================
   V23 gateway A/B metrics (Round 2 §9.2) — computed only from each run's own events
   ========================================================================== */

function meanOf(xs: readonly number[]): number {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
}

function maxOf(xs: readonly number[]): number {
  return xs.reduce((m, x) => Math.max(m, x), 0);
}

function skewOf(byInstance: Readonly<Record<string, number>>): number {
  const vals = Object.values(byInstance);
  return vals.length ? Math.max(...vals) - Math.min(...vals) : 0;
}

/**
 * P/D gateway service metrics derived from one run's own event ledger:
 * TTFT P50/P95, P local wait (P admission − gateway dispatch), handoff wait
 * (D admission − P completion), Σ_P held-block peak and time integral, per-instance
 * dispatched input / processed output token skew, and the absolute makespan.
 */
export function computePdGatewayRunMetrics(run: WorkbenchSimulationRun): PdGatewayRunMetrics {
  if (run.topology !== "pd") throw new Error("网关 A/B 指标仅适用于 P/D 分池运行");
  const ledger = getOrBuildWorkbenchV2Ledger(run);
  const decisions = run._internal.pdGatewayDecisions ?? [];
  const dispatchMs = new Map<number, number>();
  for (const d of decisions) if (d.phase === "prefill") dispatchMs.set(d.requestId, d.timeMs);

  const pWaits: number[] = [];
  const handoffWaits: number[] = [];
  const heldEvents: { readonly t: number; readonly delta: number }[] = [];
  const pTokens: Record<string, number> = {};
  const dTokens: Record<string, number> = {};
  for (const role of run.deployment.roles) {
    for (const id of role.instanceIds) {
      if (role.role === "prefill") pTokens[id] = 0;
      else if (role.role === "decode") dTokens[id] = 0;
    }
  }
  const prefillRoute: string[] = new Array(run.requests.length);
  for (const rv of ledger.pdReservations) {
    const req = run.requests[rv.reqId]!;
    pWaits.push(rv.sourceReserveMs - (dispatchMs.get(rv.reqId) ?? req.arrivalMs));
    if (rv.targetReserveMs !== null) handoffWaits.push(rv.targetReserveMs - rv.prefillEndMs);
    heldEvents.push({ t: rv.prefillEndMs, delta: rv.sourceBlocks });
    heldEvents.push({ t: rv.sourceKvReleaseMs, delta: -rv.sourceBlocks });
    pTokens[rv.sourceLane.instanceId] = (pTokens[rv.sourceLane.instanceId] ?? 0) + req.inputTokens;
    if (rv.targetLane) {
      dTokens[rv.targetLane.instanceId] = (dTokens[rv.targetLane.instanceId] ?? 0) + req.outputTokens;
    }
    prefillRoute[rv.reqId] = rv.sourceLane.instanceId;
  }
  // ACK releases precede same-instant prefill completions (ResourceEvent priority order).
  heldEvents.sort((a, b) => a.t - b.t || a.delta - b.delta);
  let held = 0;
  let peakHeldBlocks = 0;
  let peakHeldAtMs = 0;
  let integralBlockMs = 0;
  let prevT = heldEvents[0]?.t ?? 0;
  for (const ev of heldEvents) {
    integralBlockMs += held * (ev.t - prevT);
    prevT = ev.t;
    held += ev.delta;
    if (held > peakHeldBlocks) {
      peakHeldBlocks = held;
      peakHeldAtMs = ev.t;
    }
  }

  const makespanMs = run.requests.reduce((m, r) => Math.max(m, r.endMs), 0);
  const firstArrivalMs = run.requests.reduce(
    (mn, r) => Math.min(mn, r.arrivalMs),
    run.requests.length > 0 ? Infinity : 0,
  );
  const makespanDurationMs = Math.max(0, makespanMs - (Number.isFinite(firstArrivalMs) ? firstArrivalMs : 0));

  return Object.freeze({
    policy: run._internal.pdGatewayConfig?.policy ?? "legacy-greedy",
    ttftP50Ms: run.metrics.ttftP50Ms,
    ttftP95Ms: run.metrics.ttftP95Ms,
    ttftMeanMs: run.metrics.ttftMeanMs,
    pLocalWaitMeanMs: meanOf(pWaits),
    pLocalWaitPeakMs: maxOf(pWaits),
    handoffWaitMeanMs: meanOf(handoffWaits),
    handoffWaitPeakMs: maxOf(handoffWaits),
    peakHeldBlocks,
    peakHeldAtMs,
    heldBlockSeconds: integralBlockMs / 1000,
    pInputTokensByInstance: Object.freeze(pTokens),
    pInputTokenSkew: skewOf(pTokens),
    dOutputTokensByInstance: Object.freeze(dTokens),
    dOutputTokenSkew: skewOf(dTokens),
    makespanMs,
    makespanDurationMs,
    prefillRoute: Object.freeze(prefillRoute),
  });
}

/** A = Proxy, B = Motor; both runs are independent re-simulations sharing one absolute time scale. */
export function buildPdGatewayAbReport(
  proxyRun: WorkbenchSimulationRun,
  motorRun: WorkbenchSimulationRun,
): PdGatewayAbReport {
  const a = computePdGatewayRunMetrics(proxyRun);
  const b = computePdGatewayRunMetrics(motorRun);
  const order = [...proxyRun.requests].sort((x, y) => x.arrivalMs - y.arrivalMs || x.id - y.id);
  let firstRouteDivergence: PdGatewayAbReport["firstRouteDivergence"] = null;
  for (let i = 0; i < order.length; i++) {
    const reqId = order[i]!.id;
    const aId = a.prefillRoute[reqId];
    const bId = b.prefillRoute[reqId];
    if (aId !== undefined && bId !== undefined && aId !== bId) {
      firstRouteDivergence = Object.freeze({ ordinal: i, reqId, aInstanceId: aId, bInstanceId: bId });
      break;
    }
  }
  const sharedPlaybackEndMs = Math.max(a.makespanMs, b.makespanMs);
  return Object.freeze({
    a,
    b,
    delta: Object.freeze({
      ttftP50Ms: b.ttftP50Ms - a.ttftP50Ms,
      ttftP95Ms: b.ttftP95Ms - a.ttftP95Ms,
      pLocalWaitMeanMs: b.pLocalWaitMeanMs - a.pLocalWaitMeanMs,
      pLocalWaitPeakMs: b.pLocalWaitPeakMs - a.pLocalWaitPeakMs,
      handoffWaitMeanMs: b.handoffWaitMeanMs - a.handoffWaitMeanMs,
      handoffWaitPeakMs: b.handoffWaitPeakMs - a.handoffWaitPeakMs,
      peakHeldBlocks: b.peakHeldBlocks - a.peakHeldBlocks,
      heldBlockSeconds: b.heldBlockSeconds - a.heldBlockSeconds,
      pInputTokenSkew: b.pInputTokenSkew - a.pInputTokenSkew,
      dOutputTokenSkew: b.dOutputTokenSkew - a.dOutputTokenSkew,
      makespanMs: b.makespanMs - a.makespanMs,
    }),
    sharedTimeScaleMs: sharedPlaybackEndMs,
    sharedPlaybackEndMs,
    firstRouteDivergence,
  });
}
