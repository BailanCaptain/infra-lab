import companionsURL from "../../content/town/companions.webp";
import flora from "../../content/town/foliage.webp";
import groundURL from "../../content/town/ground.webp";
import shangrilaURL from "../../content/town/shangrila.webp";
import materials from "../../content/town/surfaces.webp";
import techURL from "../../content/town/tech.webp";
import workshopsURL from "../../content/town/workshops.webp";
import { getTheme, subscribeTheme } from "../../design/theme";
import type { Point } from "../../sim/town/world";
import type { ArtSource } from "../../viz2d/town/atlas";
import { mountStage, type TownGuide, type TownStage, type TownStatus } from "../../viz2d/town/stage";
import {
  acquireCanvasSlot,
  clearFrozenSnapshot,
  releaseCanvasSlot,
} from "../wiki/scene-engine/canvasSlotPool";
import { createFrameFuse, probeGpuTier, recommendedDpr } from "../wiki/scene-engine/gpuFuse";

export interface OpenTownOptions {
  visitedActs?: readonly number[];
  initialSpawn?: Point;
  initialUnlockedAct?: number;
  initialFreeRoam?: boolean;
}

let sequence = 0;
async function decode(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

export async function loadTownArt(): Promise<ArtSource> {
  const [surfaces, foliage, ground, companions, tech, workshops, shangrila] = await Promise.all([
    decode(materials),
    decode(flora),
    decode(groundURL),
    decode(companionsURL),
    decode(techURL),
    decode(workshopsURL),
    decode(shangrilaURL),
  ]);
  return { surfaces, foliage, ground, companions, tech, workshops, shangrila };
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
  acquireCanvasSlot({
    id,
    host,
    evict() {
      clearFrozenSnapshot(host);
      stage?.evict();
    },
  });
  try {
    const tier = probeGpuTier(),
      fuse = createFrameFuse(tier);
    stage = mountStage(host, art, {
      tier,
      ...(guide ? { guide } : {}),
      ...(opts?.visitedActs ? { visitedActs: opts.visitedActs } : {}),
      ...(opts?.initialSpawn ? { initialSpawn: opts.initialSpawn } : {}),
      ...(opts?.initialUnlockedAct !== undefined ? { initialUnlockedAct: opts.initialUnlockedAct } : {}),
      ...(opts?.initialFreeRoam !== undefined ? { initialFreeRoam: opts.initialFreeRoam } : {}),
      recommendedDpr,
      night: getTheme() === "basalt",
      onFrame: fuse.recordFrame,
      onLoss: fuse.recordContextLoss,
      onStatus,
    });
    const unsubscribe = subscribeTheme(() => stage?.setNight(getTheme() === "basalt"));
    return {
      ...stage,
      dispose() {
        if (!stage) return;
        unsubscribe();
        stage.dispose();
        stage = undefined;
        releaseCanvasSlot(id);
        clearFrozenSnapshot(host);
      },
    };
  } catch (error) {
    stage?.dispose();
    releaseCanvasSlot(id);
    throw error;
  }
}
