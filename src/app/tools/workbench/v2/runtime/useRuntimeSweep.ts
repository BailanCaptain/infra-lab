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
import { createWorkbenchSweepClient, type WorkbenchSweepClient } from "../../worker/workbenchSweepClient";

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

/** Each mounted series owns a worker pool. Only the selected point is hydrated
 * and pinned. Switching the highlighted x never changes the request cohort. */
export function useRuntimeSweep(input: RuntimeInput, enabled = true) {
  const { config, revision, experimentId, side, deployment, jobs, consent } = input;
  const { load } = config;
  const x = loadValue(load);
  const [slots] = useState(() => loadSlots(load.kind, x));
  const [points, setPoints] = useState<Record<number, Result>>({});
  const [replay, setReplay] = useState<ReplaySource | null>(null);
  const [failure, fail] = useState("");
  const worker = useRef<WorkbenchSweepClient | null>(null);
  const [series] = useState<SweepInput>(() => ({
    jobId: `runtime-${experimentId}-${revision}-${side}`,
    revision,
    experimentId,
    side,
    acceptTightBudgetRisk: consent,
    deployment,
    jobs: input.workload ?? runtimeJobs(config.maxModelLen, jobs),
    axes: slots.map((v) => runtimeAxis(load.kind, v)),
    seed: 42,
    tier: "full",
    slo: load.slo,
  }));
  const [priorityAxis] = useState(() => runtimeAxis(load.kind, x));
  useEffect(() => {
    if (!enabled) {
      // Hydration handles belong to the worker that issued them. Returning
      // to a shared baseline must not leave handles for a disposed pool.
      setPoints({});
      setReplay(null);
      fail("");
      return;
    }
    const client = createWorkbenchSweepClient();
    worker.current = client;
    const onReply = (reply: SweepReply) => {
      if (client.isDisposed()) return;
      if (reply.type === "error") fail(reply.message);
      if (reply.type !== "point") return;
      const axis = reply.point.axis;
      if (axis.kind !== "closed" && axis.kind !== "open") return;
      const at = axis.kind === "closed" ? axis.concurrency : axis.rate;
      setPoints((prev) => ({ ...prev, [at]: reply }));
    };
    void client.startSweep(series, { priorityAxis, onReply }).catch((e: Error) => {
      if (!client.isDisposed()) fail(e.message);
    });
    return () => {
      client.dispose();
      worker.current = null;
    };
  }, [series, priorityAxis, enabled]);
  const current = points[x];
  useEffect(() => {
    const client = worker.current;
    if (!client || !current || current.point.evidence.kind !== "sim") return;
    const { point, jobId, revision } = current;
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
        const report = buildAisBenchReport({
          pointId: point.id,
          runId: point.runId,
          evidence: point.evidence,
          samples: clientSamplesFromPlayableSource(
            src,
            series.jobs.map((j) => j.sourceKey),
          ),
          slo: series.slo,
          stage: point.axis.kind === "open" ? "开环 QPS" : "闭环并发",
        });
        setReplay({ src, series, report, client, id: point.id, ledgerKey: data.ledgerKey });
      })
      .catch((e: Error) => {
        if (!stale) fail(e.message);
      });
    return () => {
      stale = true;
      if (pinned && !client.isDisposed()) client.releasePoint(point.id);
    };
  }, [current, series]);
  return {
    slots,
    x,
    points,
    replay: replay?.id === current?.point.id ? replay : null,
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
