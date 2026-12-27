import { collectiveFrame } from "../scene-collective";
import type { SceneLessonId } from "../scene-ids";
import { inferenceFrame, pdStageStatus } from "../scene-inference";
import {
  cpReadFrame,
  dcpMergeFrame,
  mechanismFrame,
  pcpMotion,
  spNormalization,
  spProjection,
} from "../scene-parallel-mechanisms";
import { computeDynamicCpReadFrame, effectiveOffloadState } from "./scene2dNarrative";
import type { Scene2DLabState } from "./scene2dState";

/**
 * Pure discrete semantic key covering all 7 migrated 2D scenes + side readouts (SPReadout, CPReadout,
 * InferenceReadout, CollectiveReadout). Continuous interpolation (packet dots, RDMA/DMA progress bars,
 * host dataset progress) is driven imperatively via Scene2DPlaybackHandle + sync2DHostDatasetDom.
 */
export function compute2DSemanticKey(
  id: SceneLessonId,
  step: number,
  progress: number,
  labState: Pick<Scene2DLabState, "offloadHoldBarrier" | "pcpMode">,
): string {
  const done = Number(progress === 1);
  if (id === "collective-communication") {
    const f = collectiveFrame(step, progress);
    return `col:${step}:${Number(f.intro)}:${f.action}:${Number(f.arrived)}:${Number(f.applied)}:${Number(f.ended)}`;
  }
  if (id === "inference-mechanism") {
    if (step === 0) {
      const f = inferenceFrame(0, progress);
      if (f.phase !== 1 && f.phase !== 3) {
        return `attn:${f.phase}:${done}`;
      }
      const activeRow = Math.min(7, Math.floor(f.local * 8));
      const rowLocal = f.local * 8 - activeRow;
      const rowScored = f.phase === 1 && rowLocal >= 0.45;
      const rowContributing = f.phase === 3 && rowLocal >= 0.2;
      const rowSettled = f.phase === 3 && rowLocal >= 0.78;
      return `attn:${f.phase}:${activeRow}:${Number(rowScored)}:${Number(rowContributing)}:${Number(rowSettled)}:${done}`;
    }
    if (step === 2) {
      const f = inferenceFrame(2, progress);
      const pd = pdStageStatus(progress);
      return `pd:${f.phase}:${Number(pd.allocated)}:${Number(pd.received[0])}:${Number(pd.received[1])}:${Number(pd.released)}:${Number(pd.queued)}:${Number(pd.recomputing)}:${Number(pd.resumed)}:${done}`;
    }
    if (step === 6) {
      const of = effectiveOffloadState(progress, labState.offloadHoldBarrier);
      return `offload:${of.phase}:${Number(of.saved[0])}:${Number(of.saved[1])}:${Number(of.hostReady)}:${Number(of.released)}:${Number(of.overwriting)}:${Number(of.reclaimed)}:${Number(of.allocated)}:${Number(of.loaded[0])}:${Number(of.loaded[1])}:${Number(of.ready)}:${Number(of.resumed)}:${Number(of.barrierHeld)}:${done}`;
    }
  }
  if (id === "parallel-mechanism") {
    if (step === 1) {
      const f = mechanismFrame(1, progress);
      if (f.phase === 0) {
        return `sp:0:${Number(f.local < 0.4)}:${done}`;
      }
      if (f.phase === 1) {
        const rsProgressRows = f.local * 4;
        const activeRow = Math.min(3, Math.floor(rsProgressRows));
        const rsMask =
          (rsProgressRows >= 0.62 ? 1 : 0) |
          (rsProgressRows >= 1.62 ? 2 : 0) |
          (rsProgressRows >= 2.62 ? 4 : 0) |
          (rsProgressRows >= 3.62 ? 8 : 0);
        const doneMask =
          (rsProgressRows >= 1 ? 1 : 0) |
          (rsProgressRows >= 2 ? 2 : 0) |
          (rsProgressRows >= 3 ? 4 : 0) |
          (rsProgressRows >= 4 ? 8 : 0);
        return `sp:1:${activeRow}:${rsMask}:${doneMask}:${done}`;
      }
      if (f.phase === 2) {
        const norm = spNormalization(progress);
        const writtenMask =
          (norm.written[0]! >= 1 ? 1 : 0) |
          (norm.written[1]! >= 1 ? 2 : 0) |
          (norm.written[2]! >= 1 ? 4 : 0) |
          (norm.written[3]! >= 1 ? 8 : 0);
        return `sp:2:${norm.rows[0]}:${Number(norm.divided === 1)}:${writtenMask}:${done}`;
      }
      if (f.phase === 3) {
        const agProgressRows = Math.max(0, (f.local - 0.18) / 0.82) * 4;
        const gatherRow = Math.min(3, Math.floor(agProgressRows));
        const agMask =
          (agProgressRows >= 0.65 ? 1 : 0) |
          (agProgressRows >= 1.65 ? 2 : 0) |
          (agProgressRows >= 2.65 ? 4 : 0) |
          (agProgressRows >= 3.65 ? 8 : 0);
        return `sp:3:${gatherRow}:${agMask}:${done}`;
      }
      const proj = spProjection(progress);
      const projStartedMask =
        (progress >= 0.96 || proj.written[0]! > 0 ? 1 : 0) |
        (progress >= 0.96 || proj.written[1]! > 0 ? 2 : 0) |
        (progress >= 0.96 || proj.written[2]! > 0 ? 4 : 0) |
        (progress >= 0.96 || proj.written[3]! > 0 ? 8 : 0);
      const projFinishedMask =
        (proj.written[0]! >= 1 ? 1 : 0) |
        (proj.written[1]! >= 1 ? 2 : 0) |
        (proj.written[2]! >= 1 ? 4 : 0) |
        (proj.written[3]! >= 1 ? 8 : 0);
      return `sp:4:${proj.row}:${projStartedMask}:${projFinishedMask}:${done}`;
    }
    if (step === 2) {
      const f = mechanismFrame(2, progress);
      const assigned = Number(pcpMotion(progress).assign === 1);
      const slot = f.phase === 2 ? Math.min(3, Math.max(0, Math.floor(f.local * 4))) : -1;
      const cp = ([0, 1] as const)
        .map((card) => {
          const read = computeDynamicCpReadFrame(2, progress, card, { pcpMode: labState.pcpMode });
          return `${read.phase}:${read.position}:${read.consumed}:${Number(read.scored)}:${Number(read.weighted)}:${Number(read.pending)}:${Number(read.complete)}`;
        })
        .join("|");
      return `pcp:${labState.pcpMode}:${f.phase}:${assigned}:${slot}:${cp}:${done}`;
    }
    if (step === 3) {
      const frame = mechanismFrame(3, progress);
      const merge = dcpMergeFrame(progress);
      if (frame.phase >= 2) {
        return `dcp:merge:${frame.phase}:${Number(merge.enabled)}:${Number(merge.landed === 1)}:${Number(merge.weighted)}:${Number(merge.complete)}:${done}`;
      }
      const cp = [0, 1]
        .map((card) => {
          const read = cpReadFrame(3, progress, card);
          return `${read.phase}:${read.index}:${read.consumed}:${Number(read.scored)}:${Number(read.weighted)}:${Number(read.pending)}:${Number(read.complete)}`;
        })
        .join("|");
      return `dcp:${frame.phase}:${Number(frame.split === 1)}:${cp}:${done}`;
    }
  }
  return `s2d:${id}:${step}:${done}`;
}
