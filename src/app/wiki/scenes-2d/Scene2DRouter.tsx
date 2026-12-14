import { type RefObject, useEffect } from "react";
import { collectiveFrame } from "../scene-collective";
import type { SceneLessonId } from "../scene-ids";
import { inferenceFrame, pdStageStatus } from "../scene-inference";
import {
  cpReadFrame,
  dcpMergeFrame,
  mechanismFrame,
  spNormalization,
  spProjection,
} from "../scene-parallel-mechanisms";
import { AttentionQkvScene2D } from "./AttentionQkvScene2D";
import { CollectiveCommScene2D } from "./CollectiveCommScene2D";
import { DcpLseMergerScene2D } from "./DcpLseMergerScene2D";
import { KvCpuOffloadScene2D } from "./KvCpuOffloadScene2D";
import { PcpCausalBalancerScene2D } from "./PcpCausalBalancerScene2D";
import { PdDisaggregationScene2D } from "./PdDisaggregationScene2D";
import { SpRowSplitScene2D } from "./SpRowSplitScene2D";
import { computeDynamicCpReadFrame, effectiveOffloadState } from "./scene2dNarrative";
import type { Scene2DLabState } from "./scene2dState";
import "./Scenes2D.css";

export interface Scene2DPlaybackHandle {
  updateContinuous(progress: number): void;
}

/**
 * Pure discrete semantic key covering all 7 migrated 2D scenes.
 * Continuous interpolation (packet dots, RDMA/DMA progress bars, host dataset progress)
 * is driven imperatively via Scene2DPlaybackHandle + sync2DHostDatasetDom without React commits.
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
      const rowContributing = f.phase === 3 && rowLocal >= 0.2;
      const rowSettled = f.phase === 3 && rowLocal >= 0.78;
      return `attn:${f.phase}:${activeRow}:${Number(rowContributing)}:${Number(rowSettled)}:${done}`;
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
      if (f.phase === 0) return `sp:0:${done}`;
      if (f.phase === 1) {
        const rsProgressRows = f.local * 4;
        const rsMask =
          (rsProgressRows >= 0.62 ? 1 : 0) |
          (rsProgressRows >= 1.62 ? 2 : 0) |
          (rsProgressRows >= 2.62 ? 4 : 0) |
          (rsProgressRows >= 3.62 ? 8 : 0);
        return `sp:1:${rsMask}:${done}`;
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
        const agMask =
          (agProgressRows >= 0.65 ? 1 : 0) |
          (agProgressRows >= 1.65 ? 2 : 0) |
          (agProgressRows >= 2.65 ? 4 : 0) |
          (agProgressRows >= 3.65 ? 8 : 0);
        return `sp:3:${agMask}:${done}`;
      }
      const proj = spProjection(progress);
      const projMask =
        (progress >= 0.96 || proj.written[0]! > 0 ? 1 : 0) |
        (progress >= 0.96 || proj.written[1]! > 0 ? 2 : 0) |
        (progress >= 0.96 || proj.written[2]! > 0 ? 4 : 0) |
        (progress >= 0.96 || proj.written[3]! > 0 ? 8 : 0);
      return `sp:4:${proj.row}:${projMask}:${done}`;
    }
    if (step === 2) {
      const f = mechanismFrame(2, progress);
      const slot = f.phase === 2 ? Math.min(3, Math.max(0, Math.floor(f.local * 4))) : -1;
      const cp = ([0, 1] as const)
        .map((card) => {
          const read = computeDynamicCpReadFrame(2, progress, card, { pcpMode: labState.pcpMode });
          return `${read.phase}:${read.position}:${read.consumed}:${read.scored}:${read.weighted}`;
        })
        .join("|");
      return `pcp:${labState.pcpMode}:${f.phase}:${slot}:${cp}:${done}`;
    }
    if (step === 3) {
      const frame = mechanismFrame(3, progress);
      const merge = dcpMergeFrame(progress);
      if (merge.enabled) {
        return `dcp:merge:${frame.phase}:${Number(merge.landed === 1)}:${Number(merge.weighted)}:${Number(merge.complete)}:${done}`;
      }
      const cp = [0, 1]
        .map((card) => {
          const read = cpReadFrame(3, progress, card);
          return `${read.phase}:${read.index}:${read.consumed}:${read.scored}:${read.weighted}:${Number(read.complete)}`;
        })
        .join("|");
      return `dcp:${frame.phase}:${Number(frame.split < 1)}:${cp}:${done}`;
    }
  }
  return `s2d:${id}:${step}:${done}`;
}

export interface Scene2DRouterProps {
  readonly id: SceneLessonId;
  readonly step: number;
  readonly progress: number;
  readonly labState: Scene2DLabState;
  readonly onPatchLabState: (patch: Partial<Scene2DLabState>) => void;
  readonly onSeek: (progress: number) => void;
  readonly playbackRef?: RefObject<Scene2DPlaybackHandle | null> | undefined;
}

export function Scene2DRouter({
  id,
  step,
  progress,
  labState,
  onPatchLabState,
  onSeek,
  playbackRef,
}: Scene2DRouterProps) {
  const hasContinuousMotion =
    (id === "collective-communication" && step !== 8) ||
    (id === "inference-mechanism" && (step === 2 || step === 6));
  useEffect(() => {
    if (!hasContinuousMotion && playbackRef) {
      playbackRef.current = null;
    }
  }, [hasContinuousMotion, playbackRef]);

  if (id === "collective-communication") {
    return (
      <CollectiveCommScene2D
        kind={step}
        progress={progress}
        selection={labState.collectiveSelection}
        onChangeSelection={(collectiveSelection) => onPatchLabState({ collectiveSelection })}
        onSeek={onSeek}
        playbackRef={playbackRef}
      />
    );
  }
  if (id === "inference-mechanism") {
    if (step === 0) {
      return (
        <AttentionQkvScene2D
          progress={progress}
          q0={labState.attnQ0}
          focusCh={labState.attnFocusCh}
          onChangeQ0={(attnQ0) => onPatchLabState({ attnQ0 })}
          onChangeFocusCh={(attnFocusCh) => onPatchLabState({ attnFocusCh })}
          onSeek={onSeek}
        />
      );
    }
    if (step === 2) {
      return (
        <PdDisaggregationScene2D
          progress={progress}
          archMode={labState.pdArchMode}
          onChangeArchMode={(pdArchMode) => onPatchLabState({ pdArchMode })}
          onSeek={onSeek}
          playbackRef={playbackRef}
        />
      );
    }
    if (step === 6) {
      return (
        <KvCpuOffloadScene2D
          progress={progress}
          holdBarrier={labState.offloadHoldBarrier}
          onChangeHoldBarrier={(offloadHoldBarrier) => onPatchLabState({ offloadHoldBarrier })}
          onSeek={onSeek}
          playbackRef={playbackRef}
        />
      );
    }
  }
  if (id === "parallel-mechanism") {
    if (step === 1) {
      return (
        <SpRowSplitScene2D
          progress={progress}
          inspectRow={labState.spInspectRow}
          onChangeInspectRow={(spInspectRow) => onPatchLabState({ spInspectRow })}
          onSeek={onSeek}
        />
      );
    }
    if (step === 2) {
      return (
        <PcpCausalBalancerScene2D
          progress={progress}
          mode={labState.pcpMode}
          inspectedRow={labState.pcpInspectedRow}
          onChangeMode={(pcpMode) => onPatchLabState({ pcpMode })}
          onChangeInspectedRow={(pcpInspectedRow) => onPatchLabState({ pcpInspectedRow })}
          onSeek={onSeek}
        />
      );
    }
    if (step === 3) {
      return (
        <DcpLseMergerScene2D
          progress={progress}
          q0={labState.attnQ0}
          onChangeQ0={(attnQ0) => onPatchLabState({ attnQ0 })}
          onSeek={onSeek}
        />
      );
    }
  }
  return null;
}
