import type { AttentionQueryPreset, PcpSplitMode } from "./scene2dMath";

export type PdArchMode = "attention" | "hybrid";

export type CollectiveSelection =
  | { readonly mode: "block"; readonly block: number }
  | {
      readonly mode: "cell";
      readonly sourceRank: number;
      readonly sourceSlot: number;
      readonly targetRank: number;
      readonly targetSlot: number;
      readonly value: number;
    };

export interface Scene2DLabState {
  readonly attnQ0: AttentionQueryPreset;
  readonly attnFocusCh: number;
  readonly pcpMode: PcpSplitMode;
  readonly pcpInspectedRow: number;
  readonly spInspectRow: number;
  readonly pdArchMode: PdArchMode;
  readonly offloadHoldBarrier: boolean;
  readonly collectiveSelection: CollectiveSelection | null;
}

export const DEFAULT_SCENE_2D_STATE: Scene2DLabState = {
  attnQ0: 2,
  attnFocusCh: 0,
  pcpMode: "paired",
  pcpInspectedRow: 7,
  spInspectRow: 0,
  pdArchMode: "attention",
  offloadHoldBarrier: false,
  collectiveSelection: null,
};

export function isDefaultScene2DState(s: Scene2DLabState): boolean {
  return (
    s.attnQ0 === 2 &&
    s.attnFocusCh === 0 &&
    s.pcpMode === "paired" &&
    s.pcpInspectedRow === 7 &&
    s.spInspectRow === 0 &&
    s.pdArchMode === "attention" &&
    s.offloadHoldBarrier === false &&
    s.collectiveSelection === null
  );
}
