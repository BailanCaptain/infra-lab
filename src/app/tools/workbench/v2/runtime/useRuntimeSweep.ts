import { useEffect, useMemo, useRef, useState } from "react";
import { buildAisBenchReport, clientSamplesFromPlayableSource } from "@/sim/pareto/a3/aisBenchMetrics";
import type { CompiledStepClock } from "@/sim/pareto/a3/stepLayerClock";
import type { LaneKey } from "@/sim/pareto/a3/workbenchContracts";
import {
  loadSlots,
  loadValue,
  type RuntimeLane,
  runtimeAxis,
  runtimeJobs,
} from "@/sim/pareto/a3/workbenchRuntime";
import type { ExperimentConfig } from "@/sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchDeploymentReport } from "@/sim/pareto/a3/workbenchTrace";
import {
  createPlayableSourceFromSummary,
  type WorkbenchPlayableSource,
} from "@/sim/pareto/a3/workbenchV2Query";
import type { SweepInput, SweepReply } from "@/sim/pareto/a3/workbenchV25Contracts";
import {
  acquireSharedSweepClient,
  allocateSharedSweepRevision,
  releaseSharedSweepClient,
  type WorkbenchSweepClient,
} from "../../worker/workbenchSweepClient";

const STEP_CLOCK_LRU_LIMIT = 512;
const STEP_CLOCK_PREFETCH_FORWARD = 32;
const STEP_CLOCK_LOW_WATERMARK = 16;

export interface StepClockCache {
  readonly get: (lane: LaneKey, stepIndex: number) => CompiledStepClock | null;
  readonly has: (lane: LaneKey, stepIndex: number) => boolean;
  readonly set: (lane: LaneKey, stepIndex: number, clock: CompiledStepClock) => void;
  readonly markNull: (lane: LaneKey, stepIndex: number) => void;
  readonly inFlight: Map<string, number>;
  readonly queuedTarget: Map<string, number>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly notify: () => void;
}

function createStepClockCache(ledgerKey: string): StepClockCache {
  const map = new Map<string, CompiledStepClock | null>();
  const listeners = new Set<() => void>();
  const inFlight = new Map<string, number>();
  const queuedTarget = new Map<string, number>();
  const keyOf = (lane: LaneKey, stepIndex: number) =>
    `${ledgerKey}:${lane.instanceId}:${lane.laneIndex}:${stepIndex}`;

  const touch = (k: string, val: CompiledStepClock | null) => {
    if (map.has(k)) map.delete(k);
    map.set(k, val);
    while (map.size > STEP_CLOCK_LRU_LIMIT) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  };

  return {
    get(lane, stepIndex) {
      const k = keyOf(lane, stepIndex);
      if (!map.has(k)) return null;
      const val = map.get(k) ?? null;
      touch(k, val);
      return val;
    },
    has(lane, stepIndex) {
      return map.has(keyOf(lane, stepIndex));
    },
    set(lane, stepIndex, clock) {
      touch(keyOf(lane, stepIndex), clock);
    },
    markNull(lane, stepIndex) {
      touch(keyOf(lane, stepIndex), null);
    },
    inFlight,
    queuedTarget,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify() {
      for (const listener of listeners) listener();
    },
  };
}

type Result = Extract<SweepReply, { type: "point" }>;
export interface RuntimeInput {
  workload?: SweepInput["jobs"];
  deployment: SweepInput["deployment"];
  config: ExperimentConfig;
  jobs: WorkbenchDeploymentReport["jobs"] | undefined;
  revision: number;
  side: SweepInput["side"];
  experimentId: string;
  consent: boolean;
}
export interface ReplaySource {
  src: WorkbenchPlayableSource;
  series: SweepInput;
  client: WorkbenchSweepClient;
  ledgerKey: string;
  clockCache: StepClockCache;
  report: ReturnType<typeof buildAisBenchReport>;
  id: string;
}

interface RawHydratedReplay {
  readonly src: WorkbenchPlayableSource;
  readonly series: SweepInput;
  readonly client: WorkbenchSweepClient;
  readonly ledgerKey: string;
  readonly clockCache: StepClockCache;
  readonly id: string;
  readonly pointId: string;
  readonly runId: string;
  readonly evidence: Result["point"]["evidence"];
  readonly stageLabel: string;
  readonly samples: ReturnType<typeof clientSamplesFromPlayableSource>;
}

export interface UseRuntimeSweepOptions {
  /** Run inside isolated worker namespace so A/B modal sweeps never cancel RuntimeStage's mounted sweep. */
  readonly isolated?: boolean;
}

/** Each mounted series shares one persistent bounded worker pool. Only the selected point
 * is hydrated and pinned. Changing SLO recomputes the active report in <1ms and re-scores all
 * sweep points on the warm pool without tearing down workers or losing playback state. */
export function useRuntimeSweep(input: RuntimeInput, enabled = true, options?: UseRuntimeSweepOptions) {
  const { config, experimentId, side, deployment, jobs, consent } = input;
  const { load } = config;
  const isolated = Boolean(options?.isolated);
  const x = loadValue(load);
  const [slots] = useState(() => loadSlots(load.kind, x));
  const [points, setPoints] = useState<Record<number, Result>>({});
  const [rawReplay, setRawReplay] = useState<RawHydratedReplay | null>(null);
  const [failure, fail] = useState("");
  const worker = useRef<WorkbenchSweepClient | null>(null);
  const [baseSeries] = useState(() => {
    const effectiveMaxLen =
      config.topology === "pd" ? (config.decodeMaxModelLen ?? config.maxModelLen) : config.maxModelLen;
    return {
      jobPrefix: `runtime-${experimentId}-${allocateSharedSweepRevision()}-${side}`,
      experimentId,
      side,
      acceptTightBudgetRisk: consent,
      deployment,
      jobs:
        input.workload ??
        runtimeJobs(effectiveMaxLen, jobs, {
          ...(config.topology === "pd" ? { prefillMaxLength: config.maxModelLen } : {}),
        }),
      axes: slots.map((v) => runtimeAxis(load.kind, v)),
      seed: 42,
      tier: "full" as const,
    };
  });
  const [priorityAxis] = useState(() => runtimeAxis(load.kind, x));
  const sloKey = JSON.stringify(load.slo);
  const activeSeriesRef = useRef<SweepInput | null>(null);

  useEffect(() => {
    if (!enabled) {
      setPoints({});
      setRawReplay(null);
      fail("");
      return;
    }
    const client = acquireSharedSweepClient();
    worker.current = client;
    let active = true;
    const sweepRev = allocateSharedSweepRevision();
    const sloForSweep = JSON.parse(sloKey) as SweepInput["slo"];
    const sweepInput: SweepInput = {
      jobId: `${baseSeries.jobPrefix}-${sweepRev}`,
      revision: sweepRev,
      experimentId: baseSeries.experimentId,
      side: baseSeries.side,
      ...(isolated ? { jobKind: "isolated" as const } : {}),
      acceptTightBudgetRisk: baseSeries.acceptTightBudgetRisk,
      deployment: baseSeries.deployment,
      jobs: baseSeries.jobs,
      axes: baseSeries.axes,
      seed: baseSeries.seed,
      tier: baseSeries.tier,
      slo: sloForSweep,
    };
    activeSeriesRef.current = sweepInput;
    const onReply = (reply: SweepReply) => {
      if (!active || client.isDisposed()) return;
      if (reply.jobId !== sweepInput.jobId || reply.revision !== sweepInput.revision) return;
      if (reply.type === "error") fail(reply.message);
      if (reply.type !== "point") return;
      const axis = reply.point.axis;
      if (axis.kind !== "closed" && axis.kind !== "open") return;
      const at = axis.kind === "closed" ? axis.concurrency : axis.rate;
      setPoints((prev) => ({ ...prev, [at]: reply }));
    };
    void client.startSweep(sweepInput, { priorityAxis, onReply }).catch((e: Error) => {
      if (active && !client.isDisposed()) fail(e.message);
    });
    return () => {
      active = false;
      if (!client.isDisposed()) client.cancelSweep(sweepInput.jobId, sweepInput.revision);
      releaseSharedSweepClient(client);
      if (worker.current === client) worker.current = null;
    };
  }, [baseSeries, priorityAxis, enabled, isolated, sloKey]);

  const current = points[x];
  const currentRef = useRef<Result | undefined>(current);
  currentRef.current = current;
  const currentPointId = current?.point.id ?? null;
  const currentEvidenceKind = current?.point.evidence.kind ?? null;

  useEffect(() => {
    const client = worker.current;
    const target = currentRef.current;
    if (!client || !target || !currentPointId || currentEvidenceKind !== "sim") return;
    const { point, jobId, revision } = target;
    let stale = false,
      pinned = false;
    void client
      .hydratePoint(jobId, revision, point.id)
      .then((data) => {
        if (stale) {
          if (!client.isDisposed()) client.releasePoint(point.id);
          return;
        }
        pinned = true;
        const clockCache = createStepClockCache(data.ledgerKey);
        const src = createPlayableSourceFromSummary(data.summary, data.bundle, (lane, idx) =>
          clockCache.get(lane, idx),
        );
        const samples = clientSamplesFromPlayableSource(
          src,
          baseSeries.jobs.map((j) => j.sourceKey),
        );
        const seriesSnapshot: SweepInput = activeSeriesRef.current ?? {
          jobId,
          revision,
          experimentId: baseSeries.experimentId,
          side: baseSeries.side,
          acceptTightBudgetRisk: baseSeries.acceptTightBudgetRisk,
          deployment: baseSeries.deployment,
          jobs: baseSeries.jobs,
          axes: baseSeries.axes,
          seed: baseSeries.seed,
          tier: baseSeries.tier,
          slo: {
            ttftMs: null,
            tpotMs: null,
            e2elMs: null,
            maxItlMs: null,
            singleToken: "zeroForSlo",
            requireUntruncated: true,
          },
        };
        setRawReplay({
          src,
          series: seriesSnapshot,
          client,
          id: point.id,
          ledgerKey: data.ledgerKey,
          clockCache,
          pointId: point.id,
          runId: point.runId,
          evidence: point.evidence,
          stageLabel: point.axis.kind === "open" ? "开环 QPS" : "闭环并发",
          samples,
        });
      })
      .catch((e: Error) => {
        if (!stale) fail(e.message);
      });
    return () => {
      stale = true;
      if (pinned && !client.isDisposed()) client.releasePoint(point.id);
    };
  }, [currentPointId, currentEvidenceKind, baseSeries]);

  const replay: ReplaySource | null = useMemo(() => {
    if (!rawReplay || rawReplay.id !== currentPointId) return null;
    const report = buildAisBenchReport({
      pointId: rawReplay.pointId,
      runId: rawReplay.runId,
      evidence: rawReplay.evidence,
      samples: rawReplay.samples,
      slo: load.slo,
      stage: rawReplay.stageLabel,
    });
    return {
      src: rawReplay.src,
      series: { ...rawReplay.series, slo: load.slo },
      client: rawReplay.client,
      ledgerKey: rawReplay.ledgerKey,
      clockCache: rawReplay.clockCache,
      report,
      id: rawReplay.id,
    };
  }, [rawReplay, currentPointId, load.slo]);

  const effectivePoints = useMemo(() => {
    if (!replay) return points;
    const cur = points[x];
    if (!cur || cur.point.id !== replay.id) return points;
    const nextGoodput = replay.report.totals.Goodput.scalar.value;
    const nextPassed = replay.report.counts.passed;
    const nextFailed = replay.report.counts.failed;
    if (
      cur.summary.goodputReqPerSec === nextGoodput &&
      cur.summary.passed === nextPassed &&
      cur.summary.failed === nextFailed
    ) {
      return points;
    }
    return {
      ...points,
      [x]: {
        ...cur,
        summary: {
          ...cur.summary,
          goodputReqPerSec: nextGoodput,
          passed: nextPassed,
          failed: nextFailed,
        },
      },
    };
  }, [points, replay, x]);

  return {
    slots,
    x,
    points: effectivePoints,
    replay,
    failure:
      current && current.point.evidence.kind !== "sim" ? "该部署只有静态估算，无法生成运行时钟。" : failure,
  };
}

/**
 * Request operator timing only for visible steps, backed by a replay-scoped LRU cache,
 * single-in-flight lane coalescing, and 32-step proactive low-watermark forward refill.
 */
export function useLayerClock(
  replay: ReplaySource,
  lane: RuntimeLane,
  options?: { readonly active?: boolean; readonly playing?: boolean },
) {
  const active = options?.active ?? true;
  const playing = options?.playing ?? false;
  const { src, client, ledgerKey, clockCache } = replay;
  const { step, ld } = lane;
  const index = step?.stepIndex;
  const hasCompiledClock = step != null && step.compiledClockId !== null;
  const [, bump] = useState(0);

  useEffect(() => {
    if (!active) return;
    return clockCache.subscribe(() => bump((v) => v + 1));
  }, [active, clockCache]);

  const immediate =
    !active || index === undefined || !hasCompiledClock ? null : src.resolveCompiledClock(ld.lane, index);

  useEffect(() => {
    if (!active || index === undefined || !hasCompiledClock) return;
    const laneKeyStr = `${ld.lane.instanceId}:${ld.lane.laneIndex}`;

    let targetStep: number | null = null;
    if (!immediate && !clockCache.has(ld.lane, index)) {
      targetStep = index;
    } else if (playing) {
      let cachedForward = 0;
      let firstUncached: number | null = null;
      for (let off = 1; off <= STEP_CLOCK_PREFETCH_FORWARD; off++) {
        if (clockCache.has(ld.lane, index + off)) {
          cachedForward++;
        } else if (firstUncached === null) {
          firstUncached = index + off;
        }
      }
      if (firstUncached !== null && cachedForward <= STEP_CLOCK_LOW_WATERMARK) {
        targetStep = firstUncached;
      }
    }

    if (targetStep === null) return;

    const dispatch = (stepToFetch: number) => {
      if (client.isDisposed()) return;
      if (clockCache.inFlight.has(laneKeyStr)) {
        clockCache.queuedTarget.set(laneKeyStr, stepToFetch);
        return;
      }
      clockCache.inFlight.set(laneKeyStr, stepToFetch);
      void client
        .compilePointStepClock(ledgerKey, ld.lane, stepToFetch, {
          prefetchAdjacent: !playing,
          prefetchForward: STEP_CLOCK_PREFETCH_FORWARD,
        })
        .then(({ primary, clocks }) => {
          if (primary) {
            clockCache.set(ld.lane, stepToFetch, primary);
          } else {
            clockCache.markNull(ld.lane, stepToFetch);
          }
          for (const entry of clocks) {
            clockCache.set(entry.lane, entry.stepIndex, entry.clock);
          }
          clockCache.notify();
        })
        .catch(() => {
          clockCache.markNull(ld.lane, stepToFetch);
        })
        .finally(() => {
          clockCache.inFlight.delete(laneKeyStr);
          const nextQueued = clockCache.queuedTarget.get(laneKeyStr);
          if (nextQueued !== undefined) {
            clockCache.queuedTarget.delete(laneKeyStr);
            if (!clockCache.has(ld.lane, nextQueued)) {
              dispatch(nextQueued);
            }
          }
        });
    };

    dispatch(targetStep);
  }, [active, playing, ld.lane, client, ledgerKey, clockCache, index, immediate, hasCompiledClock]);

  return immediate;
}
