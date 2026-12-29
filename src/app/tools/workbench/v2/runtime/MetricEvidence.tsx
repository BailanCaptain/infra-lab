import type { ReactNode } from "react";
import type {
  AisBenchPerfReport,
  SampleRef,
  Stat,
  StatMetric,
  WindowMetric,
} from "@/sim/pareto/a3/aisBenchTypes";
import { getCellEvidence, locateContributor, pickPrimaryContributor } from "@/sim/pareto/a3/metricEvidence";
import type { WorkbenchPlayableSource } from "@/sim/pareto/a3/workbenchV2Query";
import type { Focus } from "@/sim/pareto/a3/workbenchV25Contracts";
import type { ReplaySource } from "./useRuntimeSweep";

export function contributorFocus(
  report: AisBenchPerfReport,
  src: WorkbenchPlayableSource,
  metric: StatMetric | WindowMetric,
  ref: SampleRef,
) {
  if (report.evidence.kind !== "sim") return null;
  return (
    locateContributor(ref, metric, {
      runId: report.runId,
      pointId: report.pointId,
      evidence: report.evidence,
      runBoundsMs: [0, src.playbackEndMs],
      playableSource: src,
    })?.focus ?? null
  );
}

export function primarySample(report: AisBenchPerfReport, metric: StatMetric, stat: Stat) {
  const evidence = getCellEvidence(report, {
    runId: report.runId,
    pointId: report.pointId,
    cell: { scope: "samples", metric, stat },
  });
  return evidence.canLocateLive ? pickPrimaryContributor(evidence.links) : null;
}

export interface EvidenceJump {
  replay: ReplaySource;
  focus: Focus;
  metric: StatMetric;
  stat: Stat;
  origin: HTMLButtonElement;
}

export function MetricEvidence({
  replay,
  metric,
  stat,
  onJump,
  children,
}: {
  replay: ReplaySource;
  metric: StatMetric;
  stat: Stat;
  onJump: (jump: EvidenceJump) => void;
  children: ReactNode;
}) {
  const ref = primarySample(replay.report, metric, stat);
  if (!ref || ref.reqId === null || ref.runId !== replay.src.identity.runId) return children;
  const label = `${metric} ${stat} · 定位请求 #${ref.reqId + 1}`;
  return (
    <button
      type="button"
      className="wb2-evidence-cell"
      title={label}
      aria-label={label}
      onClick={(event) => {
        const focus = contributorFocus(replay.report, replay.src, metric, ref);
        if (focus) onJump({ replay, focus, metric, stat, origin: event.currentTarget });
      }}
    >
      {children}
    </button>
  );
}
