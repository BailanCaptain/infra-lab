import { useEffect, useMemo, useRef, useState } from "react";
import { buildAisBenchReport, clientSamplesFromPlayableSource } from "@/sim/pareto/a3/aisBenchMetrics";
import type { CompiledStepClock } from "@/sim/pareto/a3/stepLayerClock";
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
  report: ReturnType<typeof buildAisBenchReport>;
  id: string;
}

interface RawHydratedReplay {
  readonly src: WorkbenchPlayableSource;
  readonly series: SweepInput;
  readonly client: WorkbenchSweepClient;
  readonly ledgerKey: string;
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
        const src = createPlayableSourceFromSummary(data.summary, data.bundle);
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

/** Request operator timing only for visible steps. Ignore late replies after seek. */
export function useLayerClock(replay: ReplaySource, lane: RuntimeLane) {
  const { src, client, ledgerKey } = replay;
  const { step, ld } = lane;
  const index = step?.stepIndex;
  const immediate = useMemo(
    () => (index === undefined ? null : src.resolveCompiledClock(ld.lane, index)),
    [index, ld, src],
  );
  const [resolved, setResolved] = useState<{
    lane: RuntimeLane["ld"];
    index: number;
    clock: CompiledStepClock | null;
  }>();
  useEffect(() => {
    if (immediate || index === undefined) return;
    let stale = false;
    void client
      .compilePointStepClock(ledgerKey, ld.lane, index, { prefetchAdjacent: false })
      .then(({ primary }) => {
        if (!stale) setResolved({ lane: ld, index, clock: primary });
      })
      .catch(() => {
        if (!stale) setResolved({ lane: ld, index, clock: null });
      });
    return () => {
      stale = true;
    };
  }, [ld, client, ledgerKey, index, immediate]);
  return immediate ?? (resolved && resolved.lane === ld && resolved.index === index ? resolved.clock : null);
}
