import companionsURL from "../../content/town/companions.webp";
import flora from "../../content/town/foliage.webp";
import groundURL from "../../content/town/ground.webp";
import materials from "../../content/town/surfaces.webp";
import techURL from "../../content/town/tech.webp";
import workshopsURL from "../../content/town/workshops.webp";
import { getTheme, subscribeTheme } from "../../design/theme";
import type { Point } from "../../sim/town/world";
import type { ArtSource } from "../../viz2d/town/atlas";
import type { NpcVisualAnchor } from "../../viz2d/town/npcStations";
import {
  mountStage,
  type StageOptions,
  type TownGuide,
  type TownStage,
  type TownStatus,
} from "../../viz2d/town/stage";
import {
  acquireCanvasSlot,
  clearFrozenSnapshot,
  releaseCanvasSlot,
  touchCanvasSlot,
} from "../wiki/scene-engine/canvasSlotPool";
import { createFrameFuse, probeGpuTier, recommendedDpr } from "../wiki/scene-engine/gpuFuse";

export interface OpenTownOptions {
  visitedActs?: readonly number[];
  initialSpawn?: Point;
  initialUnlockedAct?: number;
  initialFreeRoam?: boolean;
  npcAnchors?: readonly NpcVisualAnchor[];
  onFallbackError?: (error: unknown) => void;
}

let sequence = 0;
async function decode(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

export async function loadTownArt(): Promise<ArtSource> {
  const [surfaces, foliage, ground, companions, tech, workshops] = await Promise.all([
    decode(materials),
    decode(flora),
    decode(groundURL),
    decode(companionsURL),
    decode(techURL),
    decode(workshopsURL),
  ]);
  return { surfaces, foliage, ground, companions, tech, workshops };
}

export function openTown(
  host: HTMLElement,
  art: ArtSource,
  onStatus: (value: TownStatus) => void,
  guide?: TownGuide,
  opts?: OpenTownOptions,
) {
  const id = `west-bank-${++sequence}`;
  let stage: TownStage | undefined;
  let slotHeld = false;
  const acquireSlot = () => {
    slotHeld = true;
    acquireCanvasSlot({
      id,
      host,
      evict() {
        slotHeld = false;
        // Preserve the frozen snapshot canvasSlotPool captures around evict();
        // acquireCanvasSlot clears it cleanly when WebGL re-mounts.
        stage?.evict();
      },
    });
  };
  const releaseSlot = () => {
    if (!slotHeld) return;
    slotHeld = false;
    releaseCanvasSlot(id);
  };
  const touchSlot = () => {
    if (slotHeld) touchCanvasSlot(id);
  };
  try {
    const tier = probeGpuTier(),
      fuse = createFrameFuse(tier);
    if (tier !== "L3") {
      acquireSlot();
    }
    const stageOptions: StageOptions & { npcAnchors?: readonly NpcVisualAnchor[] } = {
      tier,
      ...(guide ? { guide } : {}),
      ...(opts?.visitedActs ? { visitedActs: opts.visitedActs } : {}),
      ...(opts?.initialSpawn ? { initialSpawn: opts.initialSpawn } : {}),
      ...(opts?.initialUnlockedAct !== undefined ? { initialUnlockedAct: opts.initialUnlockedAct } : {}),
      ...(opts?.initialFreeRoam !== undefined ? { initialFreeRoam: opts.initialFreeRoam } : {}),
      ...(opts?.npcAnchors ? { npcAnchors: opts.npcAnchors } : {}),
      ...(opts?.onFallbackError ? { onFallbackError: opts.onFallbackError } : {}),
      recommendedDpr,
      night: getTheme() === "basalt",
      onFrame: fuse.recordFrame,
      onLoss: fuse.recordContextLoss,
      onStatus,
      onAcquireSlot: acquireSlot,
      onReleaseSlot: releaseSlot,
      onTouchSlot: touchSlot,
    };
    stage = mountStage(host, art, stageOptions);
    const unsubscribe = subscribeTheme(() => stage?.setNight(getTheme() === "basalt"));
    return {
      ...stage,
      dispose() {
        if (!stage) return;
        unsubscribe();
        stage.dispose();
        stage = undefined;
        slotHeld = false;
        releaseCanvasSlot(id);
        clearFrozenSnapshot(host);
      },
    };
  } catch (error) {
    stage?.dispose();
    slotHeld = false;
    releaseCanvasSlot(id);
    throw error;
  }
}
