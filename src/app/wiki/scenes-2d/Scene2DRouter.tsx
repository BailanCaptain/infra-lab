import { type RefObject, useEffect } from "react";
import type { SceneLessonId } from "../scene-ids";
import { AttentionQkvScene2D } from "./AttentionQkvScene2D";
import { CollectiveCommScene2D } from "./CollectiveCommScene2D";
import { DcpLseMergerScene2D } from "./DcpLseMergerScene2D";
import { KvCpuOffloadScene2D } from "./KvCpuOffloadScene2D";
import { PcpCausalBalancerScene2D } from "./PcpCausalBalancerScene2D";
import { PdDisaggregationScene2D } from "./PdDisaggregationScene2D";
import { SpRowSplitScene2D } from "./SpRowSplitScene2D";
import type { Scene2DLabState } from "./scene2dState";
import { compute2DSemanticKey } from "./semanticKey";
import "./Scenes2D.css";

export { compute2DSemanticKey };

export interface Scene2DPlaybackHandle {
  updateContinuous(progress: number): void;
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
    id === "collective-communication" ||
    (id === "inference-mechanism" && (step === 2 || step === 6)) ||
    (id === "parallel-mechanism" && step === 3);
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
          playbackRef={playbackRef}
        />
      );
    }
  }
  return null;
}
