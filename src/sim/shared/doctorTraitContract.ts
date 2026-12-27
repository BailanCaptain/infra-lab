/**
 * Lightweight zero-dependency single source of truth for `DoctorModelTraitOverride` keys
 * and deploy/doctor numeric bounds.
 *
 * Lives in `src/sim/shared/` so `chat-history-runtime.ts` (preloaded via `assistant-context.tsx`
 * / `QuickSearch.tsx`) never pulls heavy `src/sim/modelspec` catalogs into the initial bundle,
 * while `findings.ts`, `server/tool-evidence.ts`, and `packages/mcp/` re-export and consume
 * the exact same contract.
 */

export interface DoctorModelTraitOverride {
  isMoe?: boolean;
  useMla?: boolean;
  sfaDcpReplicatedIndexer?: boolean;
  numExperts?: number;
  numExpertsPerTok?: number;
  numAttentionHeads?: number;
  numKvHeads?: number;
  headDim?: number;
  modelType?: string;
  hasKda?: boolean;
  linearNumHeads?: number;
}

export const DOCTOR_MODEL_TRAIT_KEYS = [
  "isMoe",
  "useMla",
  "sfaDcpReplicatedIndexer",
  "numExperts",
  "numExpertsPerTok",
  "numAttentionHeads",
  "numKvHeads",
  "headDim",
  "modelType",
  "hasKda",
  "linearNumHeads",
] as const satisfies readonly (keyof DoctorModelTraitOverride)[];

export type DoctorModelTraitKey = (typeof DOCTOR_MODEL_TRAIT_KEYS)[number];

type _AssertAllDoctorModelTraitKeysCovered =
  Exclude<keyof DoctorModelTraitOverride, DoctorModelTraitKey> extends never ? true : never;
const _doctorTraitKeyCoverageCheck: _AssertAllDoctorModelTraitKeysCovered = true;
void _doctorTraitKeyCoverageCheck;

export const DOCTOR_MODEL_TRAIT_BOUNDS = {
  numExperts: { min: 1, max: 16_384 },
  numExpertsPerTok: { min: 1, max: 1_024 },
  numAttentionHeads: { min: 1, max: 4_096 },
  numKvHeads: { min: 1, max: 4_096 },
  headDim: { min: 1, max: 4_096 },
  modelTypeMaxChars: 120,
  linearNumHeads: { min: 1, max: 65_536 },
} as const;

export const DEPLOY_TOOL_NUMERIC_BOUNDS = {
  blockSize: { min: 1, max: 4_096 },
  parallelSize: { min: 1, max: 256 },
  numSpecTokens: { min: 0, max: 64 },
  gpuMemoryUtilization: { min: 0.1, max: 0.99 },
  maxModelLen: { min: 1, max: 1_048_576 },
  hcclBuffsizeMiB: { min: 1, max: 65_536 },
  maxNumBatchedTokens: { min: 1, max: 1_048_576 },
  maxNumSeqs: { min: 1, max: 65_536 },
  cudagraphCaptureCount: { min: 0, max: 512 },
  decodeBatchSize: { min: 1, max: 65_536 },
  prefillTokens: { min: 1, max: 1_048_576 },
  decodeContextLen: { min: 1, max: 1_048_576 },
  modelIdMaxChars: 120,
  recordKeyMaxChars: 80,
  maxDoctorCommandBytes: 8 * 1024,
} as const;

export const DOCTOR_MODEL_TRAIT_JSON_SCHEMA_PROPERTIES = {
  isMoe: { type: "boolean" },
  useMla: { type: "boolean" },
  sfaDcpReplicatedIndexer: { type: "boolean" },
  numExperts: {
    type: "integer",
    minimum: DOCTOR_MODEL_TRAIT_BOUNDS.numExperts.min,
    maximum: DOCTOR_MODEL_TRAIT_BOUNDS.numExperts.max,
  },
  numExpertsPerTok: {
    type: "integer",
    minimum: DOCTOR_MODEL_TRAIT_BOUNDS.numExpertsPerTok.min,
    maximum: DOCTOR_MODEL_TRAIT_BOUNDS.numExpertsPerTok.max,
  },
  numAttentionHeads: {
    type: "integer",
    minimum: DOCTOR_MODEL_TRAIT_BOUNDS.numAttentionHeads.min,
    maximum: DOCTOR_MODEL_TRAIT_BOUNDS.numAttentionHeads.max,
  },
  numKvHeads: {
    type: "integer",
    minimum: DOCTOR_MODEL_TRAIT_BOUNDS.numKvHeads.min,
    maximum: DOCTOR_MODEL_TRAIT_BOUNDS.numKvHeads.max,
  },
  headDim: {
    type: "integer",
    minimum: DOCTOR_MODEL_TRAIT_BOUNDS.headDim.min,
    maximum: DOCTOR_MODEL_TRAIT_BOUNDS.headDim.max,
  },
  modelType: {
    type: "string",
    minLength: 1,
    maxLength: DOCTOR_MODEL_TRAIT_BOUNDS.modelTypeMaxChars,
  },
  hasKda: { type: "boolean" },
  linearNumHeads: {
    type: "integer",
    minimum: DOCTOR_MODEL_TRAIT_BOUNDS.linearNumHeads.min,
    maximum: DOCTOR_MODEL_TRAIT_BOUNDS.linearNumHeads.max,
  },
} as const satisfies Record<DoctorModelTraitKey, Record<string, unknown>>;
