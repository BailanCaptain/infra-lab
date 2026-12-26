export {
  type ArtisanActorState,
  type ArtisanCue,
  type ArtisanId,
  type ArtisanPose,
  type BeatKind,
  type CameraFramingState,
  type DramaticBeat,
  type EvaluatedBadge,
  type EvaluateStageOptions,
  evaluateStage,
  type LanternActorState,
  MAX_VISIBLE_BADGES,
  type PlaqueActorState,
  projectStageCoord,
  resolveStageAnchor,
  type SharedCrystalState,
  type SpotlightState,
  STAGE_TEXELS_PER_METRE,
  type StageAnchor,
  type StageArchetypeSpec,
  type StageCoord,
  type StageFrameState,
  type StageParticleState,
  type StageTone,
  type StepStageScript,
  type VesselSegmentState,
  type WorldBadgeSpec,
} from "../../../sim/town/stagecraft";

export interface BeatMeta {
  readonly index: 0 | 1 | 2;
  readonly iconLabel: string;
  readonly ariaLabel: string;
}

export const BEAT_METAS: readonly [BeatMeta, BeatMeta, BeatMeta] = [
  { index: 0, iconLabel: "① 痛点", ariaLabel: "第一拍：痛点阻塞态" },
  { index: 1, iconLabel: "② 破局", ariaLabel: "第二拍：机关破局态" },
  { index: 2, iconLabel: "③ 收益", ariaLabel: "第三拍：顺畅收益态" },
] as const;
