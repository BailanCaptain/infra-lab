/**
 * Single-source zero-Zod registry for Workbench experiment & URL override fields.
 * Consumed by both `src/app/tools/workbench/v25/shell/urlCodecV25.ts` (keeping 0 B Zod in cold
 * Workbench entry chunk) and `src/sim/pareto/a3/workbenchExperiment.ts` (which derives its Zod
 * schema bounds & enums from the exact same constants).
 */

import { ASCEND_CALC_CARD_IDS, isAscendCalcCardId } from "../../modelspec/deployCards";
import { isWeightPrecision, WEIGHT_PRECISION_IDS } from "../../modelspec/precisions";
import { CUDA_GRAPH_MODES, RULE_VERSIONS, type RuleVersion } from "../../rules/types";
import {
  normalizeVersionInput,
  type VersionProvenance,
  type VersionProvenanceSource,
} from "../../rules/versionNormalization";

export const EXPERIMENT_FORMAT = "infra-lab/workbench-v2@1" as const;

/** hif8 (v0.34.0+) is outside the Workbench KV capacity model. */
export const KV_CACHE_DTYPES = ["auto", "int8", "mxfp8"] as const;
export const SUPPORTED_PD_CONNECTORS = [
  "MooncakeConnectorV1",
  "MooncakeLayerwiseConnector",
  "NixlConnector",
] as const;
export const WORKBENCH_TOPOLOGIES = ["pd", "mixed"] as const;
export const ACTIVATION_DTYPES = ["float16", "bfloat16"] as const;
export const PD_GATEWAY_POLICIES = ["round-robin-proxy", "motor-kv-aware"] as const;
export const WEIGHT_NZ_MODES = [0, 1, 2] as const;

export const EXPERIMENT_FIELD_LIMITS = Object.freeze({
  maxDegree: 128,
  maxInstancesPerRole: 16,
  maxAggregateRankBindings: 2048,
  maxLength: 16_777_216,
  maxNumSeqs: 65_536,
  maxBlockSize: 65_536,
  maxRedundantExperts: 4_096,
  maxNumSpecTokens: 64,
  maxHcclBuffsizeMiB: 65_536,
  maxDeviceGiB: 1024,
  maxDevicesArrayLength: 128,
  maxDeviceId: 1023,
  maxWeightRevisionLength: 128,
  maxExportBlockReasons: 8,
  maxExportBlockReasonLength: 240,
  minGpuMemoryUtilization: 0.1,
  maxGpuMemoryUtilization: 1,
});

export type ExperimentFieldKind =
  | "enum"
  | "degree"
  | "instanceCount"
  | "int"
  | "float"
  | "boolean"
  | "intArray"
  | "string"
  | "stringArray"
  | "record"
  | "object";

export interface ExperimentFieldDescriptor {
  readonly key: string;
  readonly kind: ExperimentFieldKind;
  /** Whether the field is accepted inside compact URL `wb.cfg` payloads. */
  readonly urlEligible: boolean;
  /** Whether the field is persisted in `infra-lab/workbench-v2@1` experiment JSON. */
  readonly experimentEligible: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly allowedValues?: readonly (string | number)[];
}

const degree = (key: string): ExperimentFieldDescriptor => ({
  key,
  kind: "degree",
  urlEligible: true,
  experimentEligible: true,
  min: 1,
  max: EXPERIMENT_FIELD_LIMITS.maxDegree,
});

const instCount = (key: string): ExperimentFieldDescriptor => ({
  key,
  kind: "instanceCount",
  urlEligible: true,
  experimentEligible: true,
  min: 1,
  max: EXPERIMENT_FIELD_LIMITS.maxInstancesPerRole,
});

const boolField = (
  key: string,
  opts?: { readonly urlEligible?: boolean; readonly experimentEligible?: boolean },
): ExperimentFieldDescriptor => ({
  key,
  kind: "boolean",
  urlEligible: opts?.urlEligible ?? true,
  experimentEligible: opts?.experimentEligible ?? true,
});

export const EXPERIMENT_FIELD_DESCRIPTORS: readonly ExperimentFieldDescriptor[] = Object.freeze([
  {
    key: "topology",
    kind: "enum",
    urlEligible: true,
    experimentEligible: true,
    allowedValues: WORKBENCH_TOPOLOGIES,
  },
  { key: "version", kind: "enum", urlEligible: true, experimentEligible: true, allowedValues: RULE_VERSIONS },
  {
    key: "cardId",
    kind: "enum",
    urlEligible: true,
    experimentEligible: true,
    allowedValues: ASCEND_CALC_CARD_IDS,
  },
  {
    key: "weightPrecision",
    kind: "enum",
    urlEligible: true,
    experimentEligible: true,
    allowedValues: WEIGHT_PRECISION_IDS,
  },
  {
    key: "kvCacheDtype",
    kind: "enum",
    urlEligible: true,
    experimentEligible: true,
    allowedValues: KV_CACHE_DTYPES,
  },
  degree("tpSize"),
  degree("dpSize"),
  degree("ppSize"),
  degree("pcpSize"),
  degree("dcpSize"),
  degree("dpLocalSize"),
  boolField("enableEp"),
  boolField("enableSharedExpertDp"),
  boolField("enableEplb"),
  boolField("dynamicEplb"),
  {
    key: "numRedundantExperts",
    kind: "int",
    urlEligible: true,
    experimentEligible: true,
    min: 0,
    max: EXPERIMENT_FIELD_LIMITS.maxRedundantExperts,
  },
  {
    key: "eplbRedundantExperts",
    kind: "int",
    urlEligible: true,
    experimentEligible: true,
    min: 0,
    max: EXPERIMENT_FIELD_LIMITS.maxRedundantExperts,
  },
  {
    key: "gpuMemoryUtilization",
    kind: "float",
    urlEligible: true,
    experimentEligible: true,
    min: EXPERIMENT_FIELD_LIMITS.minGpuMemoryUtilization,
    max: EXPERIMENT_FIELD_LIMITS.maxGpuMemoryUtilization,
  },
  {
    key: "maxModelLen",
    kind: "int",
    urlEligible: true,
    experimentEligible: true,
    min: 1,
    max: EXPERIMENT_FIELD_LIMITS.maxLength,
  },
  boolField("allowLongMaxModelLen"),
  {
    key: "maxNumBatchedTokens",
    kind: "int",
    urlEligible: true,
    experimentEligible: true,
    min: 1,
    max: EXPERIMENT_FIELD_LIMITS.maxLength,
  },
  {
    key: "maxNumSeqs",
    kind: "int",
    urlEligible: true,
    experimentEligible: true,
    min: 1,
    max: EXPERIMENT_FIELD_LIMITS.maxNumSeqs,
  },
  {
    key: "blockSize",
    kind: "int",
    urlEligible: true,
    experimentEligible: true,
    min: 1,
    max: EXPERIMENT_FIELD_LIMITS.maxBlockSize,
  },
  {
    key: "numSpecTokens",
    kind: "int",
    urlEligible: true,
    experimentEligible: true,
    min: 0,
    max: EXPERIMENT_FIELD_LIMITS.maxNumSpecTokens,
  },
  { key: "speculativeConfig", kind: "record", urlEligible: true, experimentEligible: true },
  {
    key: "cudagraphMode",
    kind: "enum",
    urlEligible: true,
    experimentEligible: true,
    allowedValues: CUDA_GRAPH_MODES,
  },
  boolField("enforceEager"),
  {
    key: "maxCudagraphCaptureSize",
    kind: "int",
    urlEligible: true,
    experimentEligible: true,
    min: 1,
    max: EXPERIMENT_FIELD_LIMITS.maxLength,
  },
  {
    key: "hcclBuffsizeMiB",
    kind: "int",
    urlEligible: true,
    experimentEligible: true,
    min: 1,
    max: EXPERIMENT_FIELD_LIMITS.maxHcclBuffsizeMiB,
  },
  {
    key: "weightNzMode",
    kind: "enum",
    urlEligible: true,
    experimentEligible: true,
    allowedValues: WEIGHT_NZ_MODES,
  },
  boolField("enableMlapo"),
  boolField("batchJobSchedEnabled"),
  { key: "schedulingPolicy", kind: "string", urlEligible: true, experimentEligible: true },
  {
    key: "kvRole",
    kind: "enum",
    urlEligible: true,
    experimentEligible: true,
    allowedValues: ["kv_producer", "kv_consumer", "kv_both"],
  },
  boolField("useV2ModelRunner"),
  {
    key: "activationDtype",
    kind: "enum",
    urlEligible: true,
    experimentEligible: true,
    allowedValues: ACTIVATION_DTYPES,
  },
  {
    key: "visibleDevices",
    kind: "intArray",
    urlEligible: false,
    experimentEligible: true,
    min: 0,
    max: EXPERIMENT_FIELD_LIMITS.maxDeviceId,
  },
  instCount("instanceCount"),
  instCount("prefillInstances"),
  instCount("decodeInstances"),
  {
    key: "decodeCardId",
    kind: "enum",
    urlEligible: true,
    experimentEligible: true,
    allowedValues: ASCEND_CALC_CARD_IDS,
  },
  {
    key: "decodeWeightPrecision",
    kind: "enum",
    urlEligible: true,
    experimentEligible: true,
    allowedValues: WEIGHT_PRECISION_IDS,
  },
  {
    key: "decodeTotalDeviceGiB",
    kind: "float",
    urlEligible: true,
    experimentEligible: true,
    min: 0.001,
    max: EXPERIMENT_FIELD_LIMITS.maxDeviceGiB,
  },
  degree("decodeTpSize"),
  degree("decodeDpSize"),
  degree("decodeDpLocalSize"),
  degree("decodePpSize"),
  degree("decodePcpSize"),
  degree("decodeDcpSize"),
  boolField("decodeEnableEp"),
  {
    key: "decodeVisibleDevices",
    kind: "intArray",
    urlEligible: false,
    experimentEligible: true,
    min: 0,
    max: EXPERIMENT_FIELD_LIMITS.maxDeviceId,
  },
  {
    key: "decodeMaxNumBatchedTokens",
    kind: "int",
    urlEligible: true,
    experimentEligible: true,
    min: 1,
    max: EXPERIMENT_FIELD_LIMITS.maxLength,
  },
  {
    key: "decodeMaxNumSeqs",
    kind: "int",
    urlEligible: true,
    experimentEligible: true,
    min: 1,
    max: EXPERIMENT_FIELD_LIMITS.maxNumSeqs,
  },
  {
    key: "decodeGpuMemoryUtilization",
    kind: "float",
    urlEligible: true,
    experimentEligible: true,
    min: EXPERIMENT_FIELD_LIMITS.minGpuMemoryUtilization,
    max: EXPERIMENT_FIELD_LIMITS.maxGpuMemoryUtilization,
  },
  {
    key: "decodeMaxModelLen",
    kind: "int",
    urlEligible: true,
    experimentEligible: true,
    min: 1,
    max: EXPERIMENT_FIELD_LIMITS.maxLength,
  },
  {
    key: "decodeCudagraphMode",
    kind: "enum",
    urlEligible: true,
    experimentEligible: true,
    allowedValues: CUDA_GRAPH_MODES,
  },
  boolField("decodeEnforceEager"),
  {
    key: "decodeNumSpecTokens",
    kind: "int",
    urlEligible: true,
    experimentEligible: true,
    min: 0,
    max: EXPERIMENT_FIELD_LIMITS.maxNumSpecTokens,
  },
  { key: "decodeSpeculativeConfig", kind: "record", urlEligible: true, experimentEligible: true },
  {
    key: "payloadGiBps",
    kind: "float",
    urlEligible: true,
    experimentEligible: true,
    min: 0.001,
    max: 100_000,
  },
  {
    key: "kvConnector",
    kind: "enum",
    urlEligible: true,
    experimentEligible: true,
    allowedValues: SUPPORTED_PD_CONNECTORS,
  },
  {
    key: "totalDeviceGiB",
    kind: "float",
    urlEligible: true,
    experimentEligible: true,
    min: 0.001,
    max: EXPERIMENT_FIELD_LIMITS.maxDeviceGiB,
  },
  { key: "weightRevision", kind: "string", urlEligible: true, experimentEligible: true },
  { key: "exportBlockReasons", kind: "stringArray", urlEligible: true, experimentEligible: true },
  { key: "shortRequestFirst", kind: "object", urlEligible: true, experimentEligible: true },
  {
    key: "pdGatewayPolicy",
    kind: "enum",
    urlEligible: true,
    experimentEligible: true,
    allowedValues: PD_GATEWAY_POLICIES,
  },
  degree("pdGatewayApiReplicas"),
  boolField("includeVisionEncoder"),
  boolField("allowTightBudgetConditional", { urlEligible: true, experimentEligible: false }),
]);

export const EXPERIMENT_FIELD_BY_KEY: ReadonlyMap<string, ExperimentFieldDescriptor> = new Map(
  EXPERIMENT_FIELD_DESCRIPTORS.map((d) => [d.key, d]),
);

export const URL_CFG_ALLOWED_KEYS: ReadonlySet<string> = new Set(
  EXPERIMENT_FIELD_DESCRIPTORS.filter((d) => d.urlEligible).map((d) => d.key),
);

export const EXPERIMENT_ALLOWED_OVERRIDE_KEYS: ReadonlySet<string> = new Set(
  EXPERIMENT_FIELD_DESCRIPTORS.filter((d) => d.experimentEligible).map((d) => d.key),
);

export const DEGREE_FIELD_KEYS: ReadonlySet<string> = new Set(
  EXPERIMENT_FIELD_DESCRIPTORS.filter((d) => d.kind === "degree").map((d) => d.key),
);

export const INSTANCE_COUNT_FIELD_KEYS: ReadonlySet<string> = new Set(
  EXPERIMENT_FIELD_DESCRIPTORS.filter((d) => d.kind === "instanceCount").map((d) => d.key),
);

export const BOOLEAN_FIELD_KEYS: ReadonlySet<string> = new Set(
  EXPERIMENT_FIELD_DESCRIPTORS.filter((d) => d.kind === "boolean").map((d) => d.key),
);

export type FieldSanitizeOutcome =
  | { readonly ok: true; readonly value: unknown; readonly provenance?: VersionProvenance }
  | {
      readonly ok: false;
      readonly code: "INVALID_CONFIG_RECIPE" | "DEPLOYMENT_BOUNDS_EXCEEDED";
      readonly reason: string;
    };

/** Shared pre-validation normalizer for the `version` override field with P0-A provenance. */
export function sanitizeVersionFieldValue(
  value: unknown,
  opts?: {
    readonly source?: Exclude<VersionProvenanceSource, "legacy-redirect">;
    readonly activeWindow?: readonly string[];
  },
):
  | { readonly ok: true; readonly value: RuleVersion; readonly provenance: VersionProvenance }
  | { readonly ok: false; readonly code: "INVALID_CONFIG_RECIPE"; readonly reason: string } {
  const res = normalizeVersionInput(value, {
    allowRfork: true,
    source: opts?.source ?? "url",
    ...(opts?.activeWindow ? { activeWindow: opts.activeWindow } : {}),
  });
  if (!res.ok) {
    return { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `参数 version 取值非法：${String(value)}。` };
  }
  return {
    ok: true,
    value: res.effectiveVersion,
    provenance: {
      requestedVersion: res.requestedVersion,
      effectiveVersion: res.effectiveVersion,
      versionSource: res.versionSource,
      wasLegacyRedirect: res.wasLegacyRedirect,
    },
  };
}

/** Shared scalar validation helper derived directly from `EXPERIMENT_FIELD_DESCRIPTORS`. */
export function sanitizeOverrideFieldValue(key: string, value: unknown): FieldSanitizeOutcome {
  const desc = EXPERIMENT_FIELD_BY_KEY.get(key);
  if (!desc) {
    return { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `未知部署字段：${key}。` };
  }
  if (desc.kind === "degree") {
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      return { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `参数 ${key} 必须为整数。` };
    }
    if (value < (desc.min ?? 1) || value > (desc.max ?? EXPERIMENT_FIELD_LIMITS.maxDegree)) {
      return {
        ok: false,
        code: "DEPLOYMENT_BOUNDS_EXCEEDED",
        reason: `并行度 ${key}=${value} 超出工作台安全范围（1–${desc.max ?? EXPERIMENT_FIELD_LIMITS.maxDegree}）。`,
      };
    }
    return { ok: true, value };
  }
  if (desc.kind === "instanceCount") {
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      return { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `实例数 ${key} 必须为整数。` };
    }
    if (value < (desc.min ?? 1) || value > (desc.max ?? EXPERIMENT_FIELD_LIMITS.maxInstancesPerRole)) {
      return {
        ok: false,
        code: "DEPLOYMENT_BOUNDS_EXCEEDED",
        reason: `实例数 ${key}=${value} 超出工作台安全范围（1–${desc.max ?? EXPERIMENT_FIELD_LIMITS.maxInstancesPerRole}）。`,
      };
    }
    return { ok: true, value };
  }
  if (desc.kind === "boolean") {
    if (typeof value !== "boolean") {
      return { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `开关参数 ${key} 必须为布尔值。` };
    }
    return { ok: true, value };
  }
  if (desc.kind === "enum") {
    if (key === "cardId" || key === "decodeCardId") {
      return isAscendCalcCardId(value)
        ? { ok: true, value }
        : { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `不支持的硬件卡型：${String(value)}。` };
    }
    if (key === "weightPrecision" || key === "decodeWeightPrecision") {
      return isWeightPrecision(value)
        ? { ok: true, value }
        : { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `不支持的权重精度：${String(value)}。` };
    }
    if (key === "version") {
      return sanitizeVersionFieldValue(value);
    }
    if (desc.allowedValues && desc.allowedValues.includes(value as string | number)) {
      return { ok: true, value };
    }
    return { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `参数 ${key} 取值非法：${String(value)}。` };
  }
  if (desc.kind === "int") {
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      return { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `参数 ${key} 必须为整数。` };
    }
    if ((desc.min !== undefined && value < desc.min) || (desc.max !== undefined && value > desc.max)) {
      return {
        ok: false,
        code: "INVALID_CONFIG_RECIPE",
        reason: `参数 ${key}=${value} 超出允许范围 [${desc.min ?? "-∞"}, ${desc.max ?? "+∞"}]。`,
      };
    }
    return { ok: true, value };
  }
  if (desc.kind === "float") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `参数 ${key} 必须为有限数值。` };
    }
    if ((desc.min !== undefined && value < desc.min) || (desc.max !== undefined && value > desc.max)) {
      return {
        ok: false,
        code: "INVALID_CONFIG_RECIPE",
        reason: `参数 ${key}=${value} 超出允许范围 [${desc.min ?? "-∞"}, ${desc.max ?? "+∞"}]。`,
      };
    }
    return { ok: true, value };
  }
  return { ok: true, value };
}
