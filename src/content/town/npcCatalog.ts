/**
 * Compatibility barrel for tests and full-catalog consumers.
 * Runtime cold-boot code (`WaterTown.tsx`, `StageOverlay.tsx`, `tour.ts`, `Docks.tsx`)
 * imports lightweight `npcAnchors.ts` directly and lazy-loads `npcDialogue.ts` on NPC open.
 */
export {
  anchorById,
  anchorForChapter,
  anchorForGameAlias,
  anchorsForAct,
  DEFAULT_ENCLAVE_CENTERS,
  type EnclaveOrigin,
  type GameAliasId,
  getLoadedNpcStation,
  NPC_ANCHORS,
  type NpcAnchorMeta,
  type NpcHandPropId,
  type NpcHeadgearId,
  type NpcIdleRecipeId,
  type NpcStationDef,
  registerNpcStationLookup,
  resolveNpcStandCoord,
  resolveNpcWorldCoord,
  toNpcVisualAnchor,
} from "./npcAnchors";
export {
  NPC_STATIONS,
  stationById,
  stationForChapter,
  stationForGameAlias,
  stationsForAct,
} from "./npcDialogue";
