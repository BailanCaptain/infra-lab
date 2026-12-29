import { z } from "zod";
import { catalog } from "../../../src/sim/modelspec/catalog";
import { DEPLOY_TOOL_NUMERIC_BOUNDS } from "../../../src/sim/modelspec/deploy/findings";
import { ASCEND_CALC_CARD_IDS } from "../../../src/sim/modelspec/deployCards";
import { WAVE4_DEMO_PRESETS } from "../../../src/sim/modelspec/deployCalculator";
import { KV_CACHE_DTYPES, WEIGHT_PRECISION_IDS } from "../../../src/sim/modelspec/precisions";
import { MODEL_PRESETS } from "../../../src/sim/modelspec/presets";
import { GLM52_CHALLENGE_ID } from "../../../src/sim/pareto/a3/glm52ChallengePreset";
import { CUDA_GRAPH_MODES, RULE_VERSIONS } from "../../../src/sim/rules/types";
import { WIRE_RULE_VERSIONS } from "../../../src/sim/rules/versionNormalization";

export const CATALOG_PRESET_IDS: readonly string[] = catalog.map((m) => m.id);
export const CATALOG_PRESET_ID_SET = new Set<string>(CATALOG_PRESET_IDS);

export const LEGACY_TOOL_EVIDENCE_PRESET_IDS = new Set<string>([
  ...MODEL_PRESETS.map((p) => p.id),
  ...WAVE4_DEMO_PRESETS.map((p) => p.id),
]);

export const GLM52_CHALLENGE_ALIAS_ID = "glm-5.2-challenge";
export const WORKBENCH_PRESET_IDS: readonly string[] = [
  ...CATALOG_PRESET_IDS,
  GLM52_CHALLENGE_ID,
  GLM52_CHALLENGE_ALIAS_ID,
];
export const WORKBENCH_PRESET_ID_SET = new Set<string>(WORKBENCH_PRESET_IDS);

export const ASCEND_CARD_IDS = ASCEND_CALC_CARD_IDS;
export const WEIGHT_PRECISION_VALUES = WEIGHT_PRECISION_IDS;

export const KV_CACHE_DTYPE_VALUES = KV_CACHE_DTYPES;
export const RULE_VERSION_VALUES = RULE_VERSIONS;
/** Broader wire-input schema accepting retired legacy versions (normalized to active execution version). */
export const WIRE_RULE_VERSION_VALUES = WIRE_RULE_VERSIONS;
export const CUDAGRAPH_MODE_VALUES = CUDA_GRAPH_MODES;
export const PD_CONNECTOR_VALUES = [
  "MooncakeConnectorV1",
  "MooncakeLayerwiseConnector",
  "NixlConnector",
] as const;

export const DEPLOY_INPUT_JSON_SCHEMA_PROPERTIES = {
  model: {
    oneOf: [
      { type: "string", enum: [...CATALOG_PRESET_IDS] },
      { type: "object", additionalProperties: true },
    ],
    description: `Built-in catalog preset ID (all ${CATALOG_PRESET_IDS.length} models, e.g. qwen3-8b, qwen3-30b-a3b, qwen3.5-397b-a17b, deepseek-v3.2, glm-5.4, kimi-k3.1-pro) or a HuggingFace config.json object.`,
  },
  cardId: {
    type: "string",
    enum: [...ASCEND_CARD_IDS],
    description: "Huawei Ascend NPU card profile ID.",
  },
  version: {
    type: "string",
    enum: [...WIRE_RULE_VERSION_VALUES],
    description: "vLLM-Ascend rule baseline version (default v0.34.0, legacy inputs redirect with versionProvenance).",
  },
  weightPrecision: { type: "string", enum: [...WEIGHT_PRECISION_VALUES] },
  kvCacheDtype: { type: "string", enum: [...KV_CACHE_DTYPE_VALUES] },
  blockSize: { type: "integer", minimum: 1, maximum: 4096 },
  userSpecifiedBlockSize: { type: "boolean" },
  weightNzMode: { type: "integer", enum: [0, 1, 2] },
  tpSize: { type: "integer", minimum: 1, maximum: 256 },
  ppSize: { type: "integer", minimum: 1, maximum: 256 },
  dpSize: { type: "integer", minimum: 1, maximum: 256 },
  pcpSize: { type: "integer", minimum: 1, maximum: 256 },
  dcpSize: { type: "integer", minimum: 1, maximum: 256 },
  enableEp: { type: "boolean" },
  enableEplb: { type: "boolean" },
  dynamicEplb: { type: "boolean" },
  engramCpuOffload: { type: "boolean" },
  numSpecTokens: {
    type: "integer",
    minimum: DEPLOY_TOOL_NUMERIC_BOUNDS.numSpecTokens.min,
    maximum: DEPLOY_TOOL_NUMERIC_BOUNDS.numSpecTokens.max,
  },
  gpuMemoryUtilization: {
    type: "number",
    minimum: DEPLOY_TOOL_NUMERIC_BOUNDS.gpuMemoryUtilization.min,
    maximum: DEPLOY_TOOL_NUMERIC_BOUNDS.gpuMemoryUtilization.max,
  },
  maxModelLen: {
    type: "integer",
    minimum: DEPLOY_TOOL_NUMERIC_BOUNDS.maxModelLen.min,
    maximum: DEPLOY_TOOL_NUMERIC_BOUNDS.maxModelLen.max,
  },
  maxNumBatchedTokens: { type: "integer", minimum: 1, maximum: 1_048_576 },
  maxNumSeqs: { type: "integer", minimum: 1, maximum: 65_536 },
  cudagraphMode: { type: "string", enum: [...CUDAGRAPH_MODE_VALUES] },
  cudagraphCaptureCount: { type: "integer", minimum: 0, maximum: 512 },
  enforceEager: { type: "boolean" },
  decodeBatchSize: { type: "integer", minimum: 1, maximum: 65_536 },
  prefillTokens: { type: "integer", minimum: 1, maximum: 1_048_576 },
  decodeContextLen: { type: "integer", minimum: 1, maximum: 1_048_576 },
} as const;

export const WORKBENCH_INPUT_JSON_SCHEMA_PROPERTIES = {
  model: {
    oneOf: [
      { type: "string", enum: [...WORKBENCH_PRESET_IDS] },
      { type: "object", additionalProperties: true },
    ],
    description: `Explicit model preset ID (all ${CATALOG_PRESET_IDS.length} catalog presets, ${GLM52_CHALLENGE_ID}, or alias ${GLM52_CHALLENGE_ALIAS_ID}) or a HuggingFace config.json object.`,
  },
  cardId: {
    type: "string",
    enum: [...ASCEND_CARD_IDS],
    description: "Huawei Ascend NPU card profile ID.",
  },
  topology: {
    type: "string",
    enum: ["mixed", "pd"],
    description: "Deployment topology: colocated mixed serving or Prefill/Decode (pd) disaggregation.",
  },
  version: { type: "string", enum: [...WIRE_RULE_VERSION_VALUES] },
  weightPrecision: { type: "string", enum: [...WEIGHT_PRECISION_VALUES] },
  kvCacheDtype: { type: "string", enum: [...KV_CACHE_DTYPE_VALUES] },
  tpSize: { type: "integer", minimum: 1, maximum: 128 },
  ppSize: { type: "integer", minimum: 1, maximum: 128 },
  dpSize: { type: "integer", minimum: 1, maximum: 128 },
  dpLocalSize: { type: "integer", minimum: 1, maximum: 128 },
  pcpSize: { type: "integer", minimum: 1, maximum: 128 },
  dcpSize: { type: "integer", minimum: 1, maximum: 128 },
  enableEp: { type: "boolean" },
  enableSharedExpertDp: { type: "boolean" },
  enableEplb: { type: "boolean" },
  dynamicEplb: { type: "boolean" },
  numRedundantExperts: { type: "integer", minimum: 0, maximum: 4096 },
  gpuMemoryUtilization: { type: "number", minimum: 0.1, maximum: 0.99 },
  maxModelLen: { type: "integer", minimum: 64, maximum: 1_048_576 },
  allowLongMaxModelLen: { type: "boolean" },
  maxNumBatchedTokens: { type: "integer", minimum: 1, maximum: 1_048_576 },
  maxNumSeqs: { type: "integer", minimum: 1, maximum: 65_536 },
  blockSize: { type: "integer", minimum: 1, maximum: 4096 },
  cudagraphMode: { type: "string", enum: [...CUDAGRAPH_MODE_VALUES] },
  enforceEager: { type: "boolean" },
  numSpecTokens: { type: "integer", minimum: 0, maximum: 16 },
  weightNzMode: { type: "integer", enum: [0, 1, 2] },
  totalDeviceGiB: { type: "number", minimum: 1, maximum: 512 },
  instanceCount: { type: "integer", minimum: 1, maximum: 16 },
  prefillInstances: { type: "integer", minimum: 1, maximum: 16 },
  decodeInstances: { type: "integer", minimum: 1, maximum: 16 },
  kvConnector: { type: "string", enum: [...PD_CONNECTOR_VALUES] },
  decodeCardId: {
    type: "string",
    enum: [...ASCEND_CARD_IDS],
    description: "Asymmetric Decode pool Huawei Ascend NPU card profile ID (PD mode; defaults to cardId).",
  },
  decodeWeightPrecision: {
    type: "string",
    enum: [...WEIGHT_PRECISION_VALUES],
    description: "Asymmetric Decode pool weight quantization precision (PD mode; defaults to weightPrecision).",
  },
  decodeTotalDeviceGiB: {
    type: "number",
    minimum: 1,
    maximum: 512,
    description: "Asymmetric Decode pool OS-visible HBM per logical NPU in GiB (PD mode).",
  },
  decodeTpSize: { type: "integer", minimum: 1, maximum: 128 },
  decodeDpSize: { type: "integer", minimum: 1, maximum: 128 },
  decodeDpLocalSize: { type: "integer", minimum: 1, maximum: 128 },
  decodePpSize: { type: "integer", minimum: 1, maximum: 128 },
  decodePcpSize: { type: "integer", minimum: 1, maximum: 128 },
  decodeDcpSize: { type: "integer", minimum: 1, maximum: 128 },
  decodeEnableEp: { type: "boolean" },
  decodeMaxModelLen: { type: "integer", minimum: 64, maximum: 1_048_576 },
  decodeGpuMemoryUtilization: { type: "number", minimum: 0.1, maximum: 0.99 },
  decodeMaxNumBatchedTokens: { type: "integer", minimum: 1, maximum: 1_048_576 },
  decodeMaxNumSeqs: { type: "integer", minimum: 1, maximum: 65_536 },
  decodeCudagraphMode: { type: "string", enum: [...CUDAGRAPH_MODE_VALUES] },
  decodeEnforceEager: { type: "boolean" },
  decodeNumSpecTokens: { type: "integer", minimum: 0, maximum: 16 },
  payloadGiBps: { type: "number", minimum: 0.5, maximum: 1600 },
  allowTightBudgetConditional: { type: "boolean" },
  includeVisionEncoder: { type: "boolean" },
  weightRevision: {
    type: "string",
    maxLength: 128,
    description:
      "Optional verified ModelSlim checkpoint revision from modelslim.json (empty string \"\" explicitly unbinds to uniform-estimate).",
  },
} as const;

export const workbenchEvalInputSchema = z
  .object({
    model: z.union([
      z.string().trim().min(1).max(120),
      z.record(z.string().min(1).max(80), z.unknown()),
    ]),
    cardId: z.enum(ASCEND_CARD_IDS),
    topology: z.enum(["mixed", "pd"]).optional(),
    version: z.enum(WIRE_RULE_VERSION_VALUES).optional(),
    weightPrecision: z.enum(WEIGHT_PRECISION_VALUES).optional(),
    kvCacheDtype: z.enum(KV_CACHE_DTYPE_VALUES).optional(),
    tpSize: z.number().int().min(1).max(128).optional(),
    ppSize: z.number().int().min(1).max(128).optional(),
    dpSize: z.number().int().min(1).max(128).optional(),
    dpLocalSize: z.number().int().min(1).max(128).optional(),
    pcpSize: z.number().int().min(1).max(128).optional(),
    dcpSize: z.number().int().min(1).max(128).optional(),
    enableEp: z.boolean().optional(),
    enableSharedExpertDp: z.boolean().optional(),
    enableEplb: z.boolean().optional(),
    dynamicEplb: z.boolean().optional(),
    numRedundantExperts: z.number().int().min(0).max(4096).optional(),
    gpuMemoryUtilization: z.number().finite().min(0.1).max(0.99).optional(),
    maxModelLen: z.number().int().min(64).max(1_048_576).optional(),
    allowLongMaxModelLen: z.boolean().optional(),
    maxNumBatchedTokens: z.number().int().min(1).max(1_048_576).optional(),
    maxNumSeqs: z.number().int().min(1).max(65_536).optional(),
    blockSize: z.number().int().min(1).max(4096).optional(),
    cudagraphMode: z.enum(CUDAGRAPH_MODE_VALUES).optional(),
    enforceEager: z.boolean().optional(),
    numSpecTokens: z.number().int().min(0).max(16).optional(),
    weightNzMode: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
    totalDeviceGiB: z.number().finite().min(1).max(512).optional(),
    instanceCount: z.number().int().min(1).max(16).optional(),
    prefillInstances: z.number().int().min(1).max(16).optional(),
    decodeInstances: z.number().int().min(1).max(16).optional(),
    kvConnector: z.enum(PD_CONNECTOR_VALUES).optional(),
    decodeCardId: z.enum(ASCEND_CARD_IDS).optional(),
    decodeWeightPrecision: z.enum(WEIGHT_PRECISION_VALUES).optional(),
    decodeTotalDeviceGiB: z.number().finite().min(1).max(512).optional(),
    decodeTpSize: z.number().int().min(1).max(128).optional(),
    decodeDpSize: z.number().int().min(1).max(128).optional(),
    decodeDpLocalSize: z.number().int().min(1).max(128).optional(),
    decodePpSize: z.number().int().min(1).max(128).optional(),
    decodePcpSize: z.number().int().min(1).max(128).optional(),
    decodeDcpSize: z.number().int().min(1).max(128).optional(),
    decodeEnableEp: z.boolean().optional(),
    decodeMaxModelLen: z.number().int().min(64).max(1_048_576).optional(),
    decodeGpuMemoryUtilization: z.number().finite().min(0.1).max(0.99).optional(),
    decodeMaxNumBatchedTokens: z.number().int().min(1).max(1_048_576).optional(),
    decodeMaxNumSeqs: z.number().int().min(1).max(65_536).optional(),
    decodeCudagraphMode: z.enum(CUDAGRAPH_MODE_VALUES).optional(),
    decodeEnforceEager: z.boolean().optional(),
    decodeNumSpecTokens: z.number().int().min(0).max(16).optional(),
    payloadGiBps: z.number().finite().min(0.5).max(1600).optional(),
    allowTightBudgetConditional: z.boolean().optional(),
    includeVisionEncoder: z.boolean().optional(),
    weightRevision: z.string().trim().max(128).optional(),
  })
  .strict();

export type WorkbenchEvalInput = z.infer<typeof workbenchEvalInputSchema>;
