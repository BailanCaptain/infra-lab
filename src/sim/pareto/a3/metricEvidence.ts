import { compareSampleRefs } from "./aisBenchMetrics";
import type {
  AisBenchPerfReport,
  Cell,
  Links,
  MetricQuery,
  ReverseLocateResult,
  SampleRef,
  Stat,
  StatMetric,
  WindowMetric,
} from "./aisBenchTypes";
import { AISBENCH_STATS } from "./aisBenchTypes";
import type { MixedStepTraceFrame, StepTime } from "./events";
import type { LaneKey, RequestId, RequestLifecycleV2, RequestSpan, RunId } from "./workbenchContracts";
import type { WorkbenchPlayableSource } from "./workbenchV2Query";
import type { Evidence, Focus, TimeRange } from "./workbenchV25Contracts";

export const DEFAULT_EVIDENCE_PAGE_SIZE = 128;

export interface CellEvidencePage {
  readonly offset: number;
  readonly limit: number;
  readonly totalContributors: number;
  readonly totalAboveThreshold: number;
  readonly totalTied: number;
  readonly contributors: readonly SampleRef[];
  readonly aboveThresholdRefs: readonly SampleRef[];
  readonly contributorReqIds: readonly RequestId[];
  readonly aboveThresholdReqIds: readonly RequestId[];
  readonly tiedReqIds: readonly RequestId[];
  readonly contributorRunIds: readonly RunId[];
}

export interface CellEvidenceResult {
  readonly query: MetricQuery;
  readonly cell: Cell;
  readonly links: Links | null;
  readonly page: CellEvidencePage | null;
  readonly canLocateLive: boolean;
  readonly disabledReason: string | null;
}

export interface CellEvidenceQueryOptions {
  readonly offset?: number;
  readonly limit?: number;
}

/** Resolve cell and paginated Links from an AisBenchPerfReport (§5.1). */
export function getCellEvidence(
  report: AisBenchPerfReport,
  query: MetricQuery,
  options: CellEvidenceQueryOptions = {},
): CellEvidenceResult {
  const offset = Math.max(0, options.offset ?? 0);
  const limit = Math.max(1, options.limit ?? DEFAULT_EVIDENCE_PAGE_SIZE);

  let cell: Cell;
  if (query.cell.scope === "samples") {
    cell = report.sampleRows[query.cell.metric].cells[query.cell.stat];
  } else {
    const row = report.totals[query.cell.metric];
    if (query.cell.stat === "value") {
      cell = row.scalar;
    } else if (row.repetitions) {
      cell = row.repetitions.cells[query.cell.stat];
    } else {
      cell = { value: null, origin: null, links: null, missing: "not-applicable" };
    }
  }

  let disabledReason: string | null = null;
  if (query.runId !== report.runId || query.pointId !== report.pointId) {
    disabledReason = "运行身份不匹配";
  } else if (report.evidence.kind === "physics") {
    disabledReason = "模型估算 · 无分位与逐事件现场";
  } else if (report.evidence.kind === "interpolation") {
    disabledReason = "插值估算 · 无逐事件现场";
  } else if (report.evidence.kind === "blocked" || report.evidence.kind === "unsupported") {
    disabledReason = "当前配置不可仿真 · 无运行现场";
  } else if (report.evidence.kind === "measured" && report.evidence.detail === "summary") {
    disabledReason = "仅汇总导入 · 无逐请求事件明细";
  } else if (cell.missing !== null) {
    disabledReason = `单元格缺失（${cell.missing}）`;
  } else if (cell.links === null) {
    disabledReason = "缺少逐样本证据链接";
  } else if (cell.links.contributors.length === 0) {
    disabledReason = "当前集合为空";
  }

  const links = cell.links;
  const page: CellEvidencePage | null = links
    ? {
        offset,
        limit,
        totalContributors: links.contributors.length,
        totalAboveThreshold: links.aboveThresholdRefs.length,
        totalTied: links.tiedReqIds.length,
        contributors: links.contributors.slice(offset, offset + limit),
        aboveThresholdRefs: links.aboveThresholdRefs.slice(offset, offset + limit),
        contributorReqIds: links.contributorReqIds,
        aboveThresholdReqIds: links.aboveThresholdReqIds,
        tiedReqIds: links.tiedReqIds,
        contributorRunIds: links.contributorRunIds,
      }
    : null;

  return {
    query,
    cell,
    links,
    page,
    canLocateLive: disabledReason === null && report.evidence.kind === "sim",
    disabledReason,
  };
}

/**
 * Pick the default primary contributor when clicking a quantile cell (§5.3 Rule 2):
 * highest weight wins; equal weights pick the later sorted item (higher rank).
 */
export function pickPrimaryContributor(links: Links | null): SampleRef | null {
  if (!links || links.contributors.length === 0) return null;
  let best = links.contributors[0]!;
  for (let i = 1; i < links.contributors.length; i++) {
    const cur = links.contributors[i]!;
    if (cur.weight > best.weight || (cur.weight === best.weight && compareSampleRefs(cur, best) >= 0)) {
      best = cur;
    }
  }
  return best;
}

export interface StepIntervalEvidence {
  readonly lane: LaneKey;
  readonly stepIndex: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly members: readonly {
    readonly reqId: RequestId;
    readonly phase: "prefill" | "rebuild" | "decode";
  }[];
  readonly preemptedReqIds?: readonly RequestId[];
}

export interface RequestEvidenceRecord {
  readonly reqId: RequestId;
  readonly sentMs: number;
  readonly admissionMs?: number | null;
  readonly firstMs: number | null;
  readonly endMs: number | null;
  readonly spans?: readonly RequestSpan[];
  readonly writeTimestampsMs?: readonly number[];
}

export interface LocateContributorContext {
  readonly pointId: string;
  readonly runId: RunId;
  readonly evidence: Evidence;
  readonly runBoundsMs: TimeRange;
  /** Optional rich playable source (V2 ledger/bundle). */
  readonly playableSource?: WorkbenchPlayableSource | null;
  /** Optional lightweight request evidence records (e.g. from simulate() trace). */
  readonly requests?: readonly RequestEvidenceRecord[];
  /** Optional lightweight step trace intervals (e.g. from MixedStepTraceFrame). */
  readonly steps?: readonly StepIntervalEvidence[];
}

export type AttributionKind =
  | "blocking"
  | "preemption"
  | "recovery"
  | "mixed-step"
  | "activity"
  | "raw-interval"
  | "instant";

export interface LocatedFocusResult {
  readonly focus: Focus;
  readonly attributionKind: AttributionKind;
  readonly reason: string;
  readonly unattributed: boolean;
  readonly targetDurationMs: number;
  readonly coBatchReqIds: readonly RequestId[];
}

/** Helper to convert `events.ts` `MixedStepTraceFrame[]` into `StepIntervalEvidence[]`. */
export function stepEvidenceFromMixedFrames<T extends StepTime = StepTime>(
  frames: readonly MixedStepTraceFrame<T>[],
  instanceId = "M01",
): readonly StepIntervalEvidence[] {
  const out: StepIntervalEvidence[] = [];
  for (const frame of frames) {
    for (const lane of frame.lanes) {
      if (lane.active.length === 0) continue;
      out.push({
        lane: { instanceId, laneIndex: lane.laneIndex },
        stepIndex: frame.stepIndex,
        startMs: frame.startMs,
        endMs: frame.endMs,
        members: lane.active.map((a) => ({ reqId: a.id, phase: a.phase })),
        preemptedReqIds: lane.evicted,
      });
    }
  }
  return out;
}

const BLOCKING_PHASES = new Set<string>([
  "ingress-waiting",
  "waiting-handoff",
  "waiting-peer",
  "local-reserved",
  "decode-reserved",
]);

interface CandidateInterval {
  readonly priority: number; // 1 = explicit cause (blocking/preemption/recovery/mixed-step), 2 = known activity
  readonly kind: AttributionKind;
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly lane: LaneKey | null;
  readonly stepIndex: number | null;
  readonly eventId: string;
  readonly reason: string;
  readonly coBatchReqIds: readonly RequestId[];
}

function clampViewRange(targetStart: number, targetEnd: number, runBounds: TimeRange): TimeRange {
  const [runStart, runEnd] = runBounds;
  const span = Math.max(0, targetEnd - targetStart);
  const pad = span > 0 ? span * 0.1 : Math.max(10, (runEnd - runStart) * 0.02);
  const lo = Math.max(runStart, targetStart - pad);
  const hi = Math.min(runEnd, targetEnd + pad);
  return hi >= lo ? [lo, hi] : [runStart, runEnd];
}

function extractStepsFromPlayableSource(
  source: WorkbenchPlayableSource,
  reqId: RequestId,
  t0: number,
  t1: number,
): readonly StepIntervalEvidence[] {
  const { bundle } = source;
  const out: StepIntervalEvidence[] = [];
  for (const laneDesc of bundle.lanes) {
    const startIdx = laneDesc.stepOffset;
    const endIdx = laneDesc.stepOffset + laneDesc.stepCount;
    for (let flat = startIdx; flat < endIdx; flat++) {
      const tb = flat * 4;
      const sStart = bundle.stepTimes[tb]!;
      const sEnd = bundle.stepTimes[tb + 2]!;
      if (sEnd <= t0) continue;
      if (sStart >= t1) break;
      const ob = flat * 4;
      const mStart = bundle.stepOffsets[ob]!;
      const mCount = bundle.stepOffsets[ob + 1]!;
      let containsReq = false;
      const members: { reqId: RequestId; phase: "prefill" | "rebuild" | "decode" }[] = [];
      for (let m = 0; m < mCount; m++) {
        const mb = (mStart + m) * 10;
        const mReqId = bundle.stepMemberInts[mb]!;
        const phaseCode = bundle.stepMemberInts[mb + 1]!;
        const phase = phaseCode === 0 ? "prefill" : phaseCode === 1 ? "rebuild" : "decode";
        members.push({ reqId: mReqId, phase });
        if (mReqId === reqId) containsReq = true;
      }
      if (!containsReq) continue;
      const stepIndex = bundle.stepMeta[flat * 5]!;
      out.push({
        lane: laneDesc.lane,
        stepIndex,
        startMs: sStart,
        endMs: sEnd,
        members,
      });
    }
  }
  return out;
}

function findRequestRecord(
  reqId: RequestId,
  context: LocateContributorContext,
): RequestEvidenceRecord | null {
  if (context.playableSource) {
    const req: RequestLifecycleV2 | undefined = context.playableSource.requests.find((r) => r.id === reqId);
    if (req) {
      return {
        reqId: req.id,
        sentMs: req.arrivalMs,
        admissionMs: req.startMs,
        firstMs: req.firstTokenMs,
        endMs: req.endMs,
        spans: req.spans,
        writeTimestampsMs: req.writeTimestampsMs,
      };
    }
  }
  if (context.requests) {
    return context.requests.find((r) => r.reqId === reqId) ?? null;
  }
  return null;
}

/**
 * Resolve a report contributor `SampleRef` into an exact Stage 02 `Focus` (§5.3 Rules 3–4).
 *
 * Returns `null` when evidence does not support event-level hardware/timeline jumping
 * (e.g. physics estimate, summary-only import, or ITL without interval bounds).
 */
export function locateContributor(
  ref: SampleRef,
  metric: StatMetric | WindowMetric,
  context: LocateContributorContext,
): LocatedFocusResult | null {
  if (ref.runId !== context.runId) {
    return null;
  }
  if (context.playableSource && context.playableSource.identity.runId !== context.runId) {
    return null;
  }
  if (
    context.evidence.kind !== "sim" &&
    !(context.evidence.kind === "measured" && context.evidence.detail === "trace")
  ) {
    return null;
  }
  if (ref.reqId === null) {
    return null;
  }

  const req = findRequestRecord(ref.reqId, context);

  // Instant metrics: InputTokens (admission) & OutputTokens (final output)
  if (metric === "InputTokens") {
    const t = req?.admissionMs ?? req?.sentMs ?? ref.rangeMs?.[0] ?? null;
    if (t === null || !Number.isFinite(t)) return null;
    return {
      focus: {
        pointId: context.pointId,
        runId: context.runId,
        reqId: ref.reqId,
        eventId: ref.eventId ?? `req:${ref.reqId}:admit`,
        intervalIndex: null,
        lane: ref.lane,
        stepIndex: ref.stepIndex,
        rank: null,
        layer: null,
        opIndex: null,
        clockMs: t,
        rangeMs: clampViewRange(t, t, context.runBoundsMs),
      },
      attributionKind: "instant",
      reason: "输入长度定位至请求准入时刻",
      unattributed: false,
      targetDurationMs: 0,
      coBatchReqIds: [],
    };
  }

  if (metric === "OutputTokens") {
    const t = req?.endMs ?? ref.rangeMs?.[1] ?? null;
    if (t === null || !Number.isFinite(t)) return null;
    return {
      focus: {
        pointId: context.pointId,
        runId: context.runId,
        reqId: ref.reqId,
        eventId: ref.eventId ?? `req:${ref.reqId}:final-out`,
        intervalIndex: null,
        lane: ref.lane,
        stepIndex: ref.stepIndex,
        rank: null,
        layer: null,
        opIndex: null,
        clockMs: t,
        rangeMs: clampViewRange(t, t, context.runBoundsMs),
      },
      attributionKind: "instant",
      reason: "输出长度定位至末次输出时刻",
      unattributed: false,
      targetDurationMs: 0,
      coBatchReqIds: [],
    };
  }

  // Determine target interval [t0, t1)
  let t0: number | null = null;
  let t1: number | null = null;

  if (metric === "ITL") {
    // §5.3 Rule 2: ITL requires explicit intervalIndex + endpoints; never guess timestamps
    if (ref.intervalIndex === null) return null;
    if (ref.rangeMs && Number.isFinite(ref.rangeMs[0]) && Number.isFinite(ref.rangeMs[1])) {
      t0 = ref.rangeMs[0];
      t1 = ref.rangeMs[1];
    } else if (req?.writeTimestampsMs && ref.intervalIndex + 1 < req.writeTimestampsMs.length) {
      t0 = req.writeTimestampsMs[ref.intervalIndex]!;
      t1 = req.writeTimestampsMs[ref.intervalIndex + 1]!;
    } else {
      return null;
    }
  } else if (metric === "TTFT" || metric === "PrefillTokenThroughput") {
    t0 = req?.sentMs ?? ref.rangeMs?.[0] ?? null;
    t1 = req?.firstMs ?? ref.rangeMs?.[1] ?? null;
  } else if (metric === "TPOT") {
    t0 = req?.firstMs ?? ref.rangeMs?.[0] ?? null;
    t1 = req?.endMs ?? ref.rangeMs?.[1] ?? null;
  } else {
    // E2EL, OutputTokenThroughput, Goodput member, etc.
    t0 = req?.sentMs ?? ref.rangeMs?.[0] ?? null;
    t1 = req?.endMs ?? ref.rangeMs?.[1] ?? null;
  }

  if (t0 === null || t1 === null || !Number.isFinite(t0) || !Number.isFinite(t1) || t1 < t0) {
    return null;
  }

  // Collect candidate intervals intersecting [t0, t1)
  const candidates: CandidateInterval[] = [];

  // 1. Spans from RequestLifecycleV2 (blocking / preemption / recovery / compute)
  if (req?.spans) {
    for (let idx = 0; idx < req.spans.length; idx++) {
      const sp = req.spans[idx]!;
      const cStart = Math.max(t0, sp.startMs);
      const cEnd = Math.min(t1, sp.endMs);
      const dur = cEnd - cStart;
      if (!(dur > 1e-12)) continue;

      if (sp.phase === "preempted") {
        candidates.push({
          priority: 1,
          kind: "preemption",
          startMs: cStart,
          endMs: cEnd,
          durationMs: dur,
          lane: sp.lane,
          stepIndex: sp.stepIndex,
          eventId: `span:${ref.reqId}:preempt:${idx}`,
          reason: "KV 抢占驱逐区间",
          coBatchReqIds: [],
        });
      } else if (sp.phase === "rebuild") {
        candidates.push({
          priority: 1,
          kind: "recovery",
          startMs: cStart,
          endMs: cEnd,
          durationMs: dur,
          lane: sp.lane,
          stepIndex: sp.stepIndex,
          eventId: `span:${ref.reqId}:rebuild:${idx}`,
          reason: "抢占后 KV 重建恢复步",
          coBatchReqIds: [],
        });
      } else if (BLOCKING_PHASES.has(sp.phase)) {
        candidates.push({
          priority: 1,
          kind: "blocking",
          startMs: cStart,
          endMs: cEnd,
          durationMs: dur,
          lane: sp.lane,
          stepIndex: sp.stepIndex,
          eventId: `span:${ref.reqId}:${sp.phase}:${idx}`,
          reason: sp.reason ? `阻塞等待（${sp.phase} · ${sp.reason}）` : `阻塞等待（${sp.phase}）`,
          coBatchReqIds: [],
        });
      } else if (sp.phase === "prefill" || sp.phase === "decode" || sp.phase === "transferring") {
        candidates.push({
          priority: 2,
          kind: "activity",
          startMs: cStart,
          endMs: cEnd,
          durationMs: dur,
          lane: sp.lane,
          stepIndex: sp.stepIndex,
          eventId: `span:${ref.reqId}:${sp.phase}:${idx}`,
          reason: `已知活动（${sp.phase}）`,
          coBatchReqIds: [],
        });
      }
    }
  }

  // 2. Steps from playableSource or lightweight step trace (mixed co-batch steps & active compute steps)
  const steps =
    context.steps ??
    (context.playableSource ? extractStepsFromPlayableSource(context.playableSource, ref.reqId, t0, t1) : []);

  for (const st of steps) {
    if (st.endMs <= t0 || st.startMs >= t1) continue;
    const selfMember = st.members.find((m) => m.reqId === ref.reqId);
    const wasPreemptedInStep = st.preemptedReqIds?.includes(ref.reqId) ?? false;
    if (!selfMember && !wasPreemptedInStep) continue;

    const cStart = Math.max(t0, st.startMs);
    const cEnd = Math.min(t1, st.endMs);
    const dur = cEnd - cStart;
    if (!(dur > 1e-12)) continue;

    const coBatchReqIds = st.members.filter((m) => m.reqId !== ref.reqId).map((m) => m.reqId);
    const hasPrefillOrRebuild = st.members.some((m) => m.phase === "prefill" || m.phase === "rebuild");
    const hasDecode = st.members.some((m) => m.phase === "decode");
    const isMixedStep = hasPrefillOrRebuild && hasDecode && coBatchReqIds.length > 0;

    if (wasPreemptedInStep) {
      candidates.push({
        priority: 1,
        kind: "preemption",
        startMs: cStart,
        endMs: cEnd,
        durationMs: dur,
        lane: st.lane,
        stepIndex: st.stepIndex,
        eventId: `step:${st.lane.instanceId}:L${st.lane.laneIndex}:S${st.stepIndex}:preempt`,
        reason: `Step #${st.stepIndex} 触发 KV 抢占`,
        coBatchReqIds,
      });
    } else if (selfMember?.phase === "rebuild") {
      candidates.push({
        priority: 1,
        kind: "recovery",
        startMs: cStart,
        endMs: cEnd,
        durationMs: dur,
        lane: st.lane,
        stepIndex: st.stepIndex,
        eventId: `step:${st.lane.instanceId}:L${st.lane.laneIndex}:S${st.stepIndex}:rebuild`,
        reason: `Step #${st.stepIndex} KV 重建恢复`,
        coBatchReqIds,
      });
    } else if (isMixedStep) {
      candidates.push({
        priority: 1,
        kind: "mixed-step",
        startMs: cStart,
        endMs: cEnd,
        durationMs: dur,
        lane: st.lane,
        stepIndex: st.stepIndex,
        eventId: `step:${st.lane.instanceId}:L${st.lane.laneIndex}:S${st.stepIndex}`,
        reason: `Step #${st.stepIndex} 混合计算步（含 ${coBatchReqIds.length} 条同批请求）`,
        coBatchReqIds,
      });
    } else {
      candidates.push({
        priority: 2,
        kind: "activity",
        startMs: cStart,
        endMs: cEnd,
        durationMs: dur,
        lane: st.lane,
        stepIndex: st.stepIndex,
        eventId: `step:${st.lane.instanceId}:L${st.lane.laneIndex}:S${st.stepIndex}`,
        reason: `Step #${st.stepIndex} 计算步（未归因阻塞）`,
        coBatchReqIds,
      });
    }
  }

  // Pick best candidate: Priority 1 beats Priority 2; within tier: longest duration, earliest startMs, lexical eventId
  candidates.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (b.durationMs !== a.durationMs) return b.durationMs - a.durationMs;
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    return a.eventId.localeCompare(b.eventId);
  });

  const best = candidates[0] ?? null;
  if (best) {
    const clockMs = (best.startMs + best.endMs) / 2;
    return {
      focus: {
        pointId: context.pointId,
        runId: context.runId,
        reqId: ref.reqId,
        eventId: best.eventId,
        intervalIndex: metric === "ITL" ? ref.intervalIndex : null,
        lane: best.lane ?? ref.lane,
        stepIndex: best.stepIndex ?? ref.stepIndex,
        rank: null,
        layer: null,
        opIndex: null,
        clockMs,
        rangeMs: clampViewRange(best.startMs, best.endMs, context.runBoundsMs),
      },
      attributionKind: best.kind,
      reason: best.reason,
      unattributed: best.priority > 1,
      targetDurationMs: best.durationMs,
      coBatchReqIds: best.coBatchReqIds,
    };
  }

  // Fallback: raw interval [t0, t1), explicitly marked unattributed ("未归因")
  const clockMs = t0 === t1 ? t0 : (t0 + t1) / 2;
  return {
    focus: {
      pointId: context.pointId,
      runId: context.runId,
      reqId: ref.reqId,
      eventId: ref.eventId,
      intervalIndex: metric === "ITL" ? ref.intervalIndex : null,
      lane: ref.lane,
      stepIndex: ref.stepIndex,
      rank: null,
      layer: null,
      opIndex: null,
      clockMs,
      rangeMs: clampViewRange(t0, t1, context.runBoundsMs),
    },
    attributionKind: "raw-interval",
    reason: "未归因（定位至原始指标区间）",
    unattributed: true,
    targetDurationMs: t1 - t0,
    coBatchReqIds: [],
  };
}

function sameSampleIdentity(
  a: SampleRef,
  target: { reqId: RequestId | null; intervalIndex: number | null; eventId: string | null },
): boolean {
  if (target.reqId !== null && a.reqId !== target.reqId) return false;
  if (target.intervalIndex !== null && a.intervalIndex !== target.intervalIndex) return false;
  if (
    target.intervalIndex === null &&
    target.eventId !== null &&
    a.eventId !== null &&
    a.eventId !== target.eventId
  ) {
    return false;
  }
  return true;
}

/**
 * Reverse-locate a Stage 02 `Focus` (e.g. a clicked ITL interval or request) back into the
 * AISBench distribution table (§5.3 Rule 5).
 */
export function reverseLocate(
  focus: Pick<Focus, "runId" | "reqId" | "intervalIndex" | "eventId">,
  metric: StatMetric,
  report: AisBenchPerfReport,
): ReverseLocateResult {
  const row = report.sampleRows[metric];
  const avgLinks = row.cells.Avg.links;
  if (
    !avgLinks ||
    avgLinks.contributors.length === 0 ||
    focus.reqId === null ||
    focus.runId !== report.runId
  ) {
    return {
      metric,
      value: null,
      rankRange: null,
      sampleCount: row.sampleCount,
      contributingStats: [],
      matchedRef: null,
    };
  }

  const sorted = [...avgLinks.contributors].sort(compareSampleRefs);
  const n = sorted.length;

  // Locate target sample strictly within the matching runId
  const matched =
    sorted.find(
      (r) =>
        r.runId === focus.runId &&
        r.reqId === focus.reqId &&
        (metric !== "ITL" || focus.intervalIndex === null || r.intervalIndex === focus.intervalIndex),
    ) ??
    sorted.find((r) => r.runId === focus.runId && sameSampleIdentity(r, focus)) ??
    null;

  if (!matched) {
    return {
      metric,
      value: null,
      rankRange: null,
      sampleCount: n,
      contributingStats: [],
      matchedRef: null,
    };
  }

  // Compute 1-based tied rank range [firstRank, lastRank]
  let firstIdx = -1;
  let lastIdx = -1;
  for (let i = 0; i < n; i++) {
    if (sorted[i]!.value === matched.value) {
      if (firstIdx === -1) firstIdx = i;
      lastIdx = i;
    }
  }
  const rankRange: readonly [number, number] = [firstIdx + 1, lastIdx + 1];

  // Determine which stats (Avg, Min, P50..P99, Max) this exact sample contributes to
  const contributingStats: Stat[] = [];
  for (const stat of AISBENCH_STATS) {
    const links = row.cells[stat].links;
    if (!links) continue;
    const hit = links.contributors.some(
      (c) =>
        c.runId === matched.runId &&
        c.reqId === matched.reqId &&
        c.intervalIndex === matched.intervalIndex &&
        c.eventId === matched.eventId,
    );
    if (hit) contributingStats.push(stat);
  }

  return {
    metric,
    value: matched.value,
    rankRange,
    sampleCount: n,
    contributingStats,
    matchedRef: matched,
  };
}

export interface StepOverlappingItlEntry {
  readonly ref: SampleRef;
  readonly overlapMs: number;
  readonly reverse: ReverseLocateResult;
}

/**
 * §5.3 Rule 5: Clicking a step in Stage 02 lists ALL output ITL intervals overlapping that step,
 * ordered by overlap duration descending, without artificially splitting step duration into
 * independent per-request loss.
 */
export function reverseLocateStepIntervals(
  stepRangeMs: TimeRange,
  report: AisBenchPerfReport,
  filterReqIds?: readonly RequestId[],
): readonly StepOverlappingItlEntry[] {
  const [sStart, sEnd] = stepRangeMs;
  const avgLinks = report.sampleRows.ITL.cells.Avg.links;
  if (!avgLinks || avgLinks.contributors.length === 0) return [];

  const reqFilter = filterReqIds ? new Set(filterReqIds) : null;
  const hits: StepOverlappingItlEntry[] = [];

  for (const ref of avgLinks.contributors) {
    if (reqFilter && (ref.reqId === null || !reqFilter.has(ref.reqId))) continue;
    if (!ref.rangeMs) continue;
    const overlap = Math.min(sEnd, ref.rangeMs[1]) - Math.max(sStart, ref.rangeMs[0]);
    if (overlap > 1e-12) {
      const reverse = reverseLocate(
        {
          runId: ref.runId,
          reqId: ref.reqId,
          intervalIndex: ref.intervalIndex,
          eventId: ref.eventId,
        },
        "ITL",
        report,
      );
      hits.push({ ref, overlapMs: overlap, reverse });
    }
  }

  hits.sort((a, b) => b.overlapMs - a.overlapMs || compareSampleRefs(a.ref, b.ref));
  return hits;
}
