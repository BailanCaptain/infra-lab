import type { KvCacheDtype, WeightPrecision } from "../../../../../sim/modelspec/deployCalculator";
import { type AscendCalcCardId, getAscendCalcCard } from "../../../../../sim/modelspec/deployCards";
import { resolveModelFromHfConfigJson } from "../../../../../sim/modelspec/modelResolution";
import type { SupportedPdConnector } from "../../../../../sim/modelspec/scriptImporter";
import type { LaneKey, RequestId, RunId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type { RuntimeLoad } from "../../../../../sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchConfigOverrides } from "../../../../../sim/pareto/a3/workbenchTrace";
import {
  type Axis,
  DEFAULT_V25_SLO,
  type Focus,
  type Side,
  type Slo,
  type Stage,
  type TimeRange,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import type { CudaGraphMode, RuleVersion } from "../../../../../sim/rules/types";
import { preserveWikiBackParams } from "../../../workbenchHandoffStore";
import { buildCleanPdChallengeOverrides } from "../../workbenchSimBridge";

export type GoldenRecipeIdV25 = "s1" | "s2" | "s3" | "s4" | "s5";

export type PerfAxisKindV25 = "closed" | "open" | "trace";
export type PerfWorkloadPresetV25 = "sweep144" | "trace36";

export type RestoreStateV25 =
  | { readonly kind: "parsing" }
  | { readonly kind: "rebuilding"; readonly pointId: string }
  | { readonly kind: "verifying"; readonly runId: string }
  | { readonly kind: "ready"; readonly focus: Focus | null }
  | { readonly kind: "unrecoverable"; readonly code: string; readonly reason: string };

export interface ParsedV25UrlError {
  readonly code: string;
  readonly reason: string;
}

export interface ExternalWorkloadV25 {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly concurrency?: number;
  readonly qps?: number;
}

export interface CompactRuntimeLoadV25 {
  readonly kind: "closed" | "open";
  readonly concurrency: number;
  readonly qps: number;
}

export interface ParsedV25UrlState {
  readonly hasExplicitStage: boolean;
  readonly isV25DeepLink: boolean;
  readonly stage: Stage;
  readonly presetId: string | null;
  readonly customModelJson: string | null;
  readonly customModelDisplayName: string | null;
  readonly side: Side;
  readonly axisKind: PerfAxisKindV25 | null;
  readonly axisX: number | null;
  readonly expId: string | null;
  readonly pointId: string | null;
  readonly runId: RunId | null;
  readonly reqId: RequestId | null;
  readonly clockMs: number | null;
  readonly eventId: string | null;
  readonly stepIndex: number | null;
  readonly lane: LaneKey | null;
  readonly rangeMs: TimeRange | null;
  readonly align: "absolute" | "sent" | "phase" | null;
  readonly recipe: string | null;
  readonly intervalIndex: number | null;
  readonly layer: number | null;
  readonly opIndex: number | null;
  readonly initialOverridesA: WorkbenchConfigOverrides;
  readonly initialOverridesB: WorkbenchConfigOverrides | null;
  readonly workloadPreset: PerfWorkloadPresetV25 | null;
  readonly externalWorkload: ExternalWorkloadV25 | null;
  readonly runtimeLoad: CompactRuntimeLoadV25 | null;
  readonly slo: Slo | null;
  readonly connector: string | null;
  readonly visibleHbmGiB: number | null;
  readonly acceptTightBudgetRisk: boolean;
  readonly parseError: ParsedV25UrlError | null;
}

export interface SerializeV25UrlInput {
  readonly stage: Stage;
  readonly side: Side;
  readonly experimentId: string;
  readonly axis: Axis | null;
  readonly pointId: string | null;
  readonly runId: RunId | null;
  readonly focus: Focus | null;
  readonly align: "absolute" | "sent" | "phase";
  readonly recipe: string | null;
  readonly presetId?: string | null;
  readonly workloadPreset?: PerfWorkloadPresetV25 | null;
  readonly overridesA?: WorkbenchConfigOverrides | null;
  readonly overridesB?: WorkbenchConfigOverrides | null;
  readonly externalWorkload?: ExternalWorkloadV25 | null;
  readonly runtimeLoad?: RuntimeLoad | null;
  readonly slo?: Slo | null;
  readonly sessionOnlyImport?: boolean;
  readonly acceptTightBudgetRisk?: boolean;
  readonly existingParams?: URLSearchParams | null;
}

export const GOLDEN_RECIPE_CONFIGS_V25: Readonly<
  Record<
    GoldenRecipeIdV25,
    {
      readonly label: string;
      readonly stage: Stage;
      readonly side: Side;
      readonly overridesA: WorkbenchConfigOverrides;
      readonly overridesB: WorkbenchConfigOverrides | null;
      readonly axisKind: PerfAxisKindV25;
      readonly axisX: number | null;
      readonly workloadPreset: PerfWorkloadPresetV25;
      readonly defaultFocusReqId: RequestId | null;
      readonly defaultClockMs: number | null;
    }
  >
> = Object.freeze({
  s1: {
    label: "S1 · GLM-5.2 原脚本 70K 阻断",
    stage: "deploy",
    side: "A",
    overridesA: {},
    overridesB: null,
    axisKind: "trace",
    axisX: null,
    workloadPreset: "trace36",
    defaultFocusReqId: null,
    defaultClockMs: null,
  },
  s2: {
    label: "S2 · 混部 8192 #01 ITL 2.439s 干扰",
    stage: "live",
    side: "A",
    overridesA: { topology: "mixed", maxModelLen: 8192 },
    overridesB: null,
    axisKind: "trace",
    axisX: null,
    workloadPreset: "trace36",
    defaultFocusReqId: 0,
    defaultClockMs: (1139.357693 + 3578.570202) / 2,
  },
  s3: {
    label: "S3 · 2P1D #17 满槽等待与 KV 交接",
    stage: "live",
    side: "A",
    overridesA: {
      topology: "pd",
      prefillInstances: 2,
      decodeInstances: 1,
      maxModelLen: 8192,
      maxNumBatchedTokens: 8192,
      maxNumSeqs: 4,
      decodeMaxNumSeqs: 4,
      payloadGiBps: 20,
      pdGatewayPolicy: "round-robin-proxy",
      pdGatewayApiReplicas: 1,
    },
    overridesB: null,
    axisKind: "trace",
    axisX: null,
    workloadPreset: "trace36",
    defaultFocusReqId: 16,
    defaultClockMs: 13_669.0,
  },
  s4: {
    label: "S4 · 4P4D 网关策略 A/B 对照",
    stage: "live",
    side: "A",
    overridesA: {
      topology: "pd",
      prefillInstances: 4,
      decodeInstances: 4,
      maxModelLen: 8192,
      maxNumBatchedTokens: 8192,
      maxNumSeqs: 4,
      decodeMaxNumSeqs: 4,
      payloadGiBps: 20,
      pdGatewayPolicy: "round-robin-proxy",
      pdGatewayApiReplicas: 1,
    },
    overridesB: {
      topology: "pd",
      prefillInstances: 4,
      decodeInstances: 4,
      maxModelLen: 8192,
      maxNumBatchedTokens: 8192,
      maxNumSeqs: 4,
      decodeMaxNumSeqs: 4,
      payloadGiBps: 20,
      pdGatewayPolicy: "motor-kv-aware",
      pdGatewayApiReplicas: 1,
    },
    axisKind: "trace",
    axisX: null,
    workloadPreset: "trace36",
    defaultFocusReqId: 4,
    defaultClockMs: 68.0,
  },
  s5: {
    label: "S5 · 闭环 C=24 (144请求) 8192→4096 Goodput 反向",
    stage: "perf",
    side: "B",
    overridesA: {
      topology: "mixed",
      maxModelLen: 8192,
      maxNumSeqs: 64,
      maxNumBatchedTokens: 8192,
    },
    overridesB: {
      topology: "mixed",
      maxModelLen: 8192,
      maxNumSeqs: 64,
      maxNumBatchedTokens: 4096,
    },
    axisKind: "closed",
    axisX: 24,
    workloadPreset: "sweep144",
    defaultFocusReqId: 24,
    defaultClockMs: null,
  },
});

export const MAX_ROLE_WORLD_SIZE = 128;
export const MAX_INSTANCES_PER_ROLE = 16;
export const MAX_AGGREGATE_RANK_BINDINGS = 2048;
const MAX_COMPACT_CFG_CHARS = 2400;
const MAX_CUSTOM_MODEL_BYTES = 65_536;

const ALLOWED_CFG_OVERRIDE_KEYS: ReadonlySet<keyof WorkbenchConfigOverrides> = new Set([
  "topology",
  "version",
  "cardId",
  "weightPrecision",
  "kvCacheDtype",
  "tpSize",
  "dpSize",
  "ppSize",
  "pcpSize",
  "dcpSize",
  "dpLocalSize",
  "enableEp",
  "enableSharedExpertDp",
  "enableEplb",
  "dynamicEplb",
  "numRedundantExperts",
  "eplbRedundantExperts",
  "gpuMemoryUtilization",
  "maxModelLen",
  "allowLongMaxModelLen",
  "maxNumBatchedTokens",
  "maxNumSeqs",
  "blockSize",
  "cudagraphMode",
  "enforceEager",
  "maxCudagraphCaptureSize",
  "hcclBuffsizeMiB",
  "weightNzMode",
  "enableMlapo",
  "useV2ModelRunner",
  "activationDtype",
  "instanceCount",
  "prefillInstances",
  "decodeInstances",
  "decodeTpSize",
  "decodeDpSize",
  "decodeDpLocalSize",
  "decodePpSize",
  "decodePcpSize",
  "decodeDcpSize",
  "decodeEnableEp",
  "decodeMaxNumBatchedTokens",
  "decodeMaxNumSeqs",
  "decodeGpuMemoryUtilization",
  "decodeMaxModelLen",
  "payloadGiBps",
  "kvConnector",
  "shortRequestFirst",
  "pdGatewayPolicy",
  "pdGatewayApiReplicas",
  "allowTightBudgetConditional",
]);

const ALLOWED_PD_CONNECTORS: ReadonlySet<SupportedPdConnector> = new Set([
  "MooncakeConnectorV1",
  "MooncakeLayerwiseConnector",
  "NixlConnector",
]);

const ALLOWED_EXTERNAL_CARDS: ReadonlySet<AscendCalcCardId> = new Set([
  "a2-64g",
  "a2-32g",
  "a3-die64g",
  "310p-24g",
  "950dt-128g",
]);

const HW_ALIAS_TO_CARD: Readonly<Record<string, AscendCalcCardId>> = Object.freeze({
  "910b": "a2-64g",
  a2: "a2-64g",
  a3: "a3-die64g",
  "310p": "310p-24g",
  "950": "950dt-128g",
  "950dt": "950dt-128g",
  a5: "950dt-128g",
});

const ALLOWED_EXTERNAL_VERSIONS: ReadonlySet<RuleVersion> = new Set([
  "v0.30.0",
  "v0.32.0rc",
  "v0.34.0",
  "main",
  "rfork",
]);

const ALLOWED_EXTERNAL_PRECISIONS: ReadonlySet<WeightPrecision> = new Set([
  "bf16",
  "fp16",
  "w8a8",
  "w8a8_dynamic",
  "w4a8",
  "fp8_block",
  "w8a8sc_310p",
]);

const ALLOWED_EXTERNAL_KV_DTYPES: ReadonlySet<KvCacheDtype> = new Set(["auto", "int8", "mxfp8"]);

const ALLOWED_EXTERNAL_CUDAGRAPH_MODES: ReadonlySet<CudaGraphMode> = new Set([
  "NONE",
  "PIECEWISE",
  "FULL_DECODE_ONLY",
  "FULL",
  "FULL_AND_PIECEWISE",
]);

const DEGREE_OVERRIDE_KEYS: ReadonlySet<keyof WorkbenchConfigOverrides> = new Set([
  "tpSize",
  "dpSize",
  "ppSize",
  "pcpSize",
  "dcpSize",
  "dpLocalSize",
  "decodeTpSize",
  "decodeDpSize",
  "decodeDpLocalSize",
  "decodePpSize",
  "decodePcpSize",
  "decodeDcpSize",
]);

const INSTANCE_COUNT_KEYS: ReadonlySet<keyof WorkbenchConfigOverrides> = new Set([
  "instanceCount",
  "prefillInstances",
  "decodeInstances",
]);

const BOOLEAN_OVERRIDE_KEYS: ReadonlySet<keyof WorkbenchConfigOverrides> = new Set([
  "enableEp",
  "enableSharedExpertDp",
  "enableEplb",
  "dynamicEplb",
  "allowLongMaxModelLen",
  "enforceEager",
  "enableMlapo",
  "useV2ModelRunner",
  "decodeEnableEp",
  "allowTightBudgetConditional",
]);

function isSafeIntInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
}

function isFiniteInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

type FieldSanitizeResult =
  | { readonly ok: true; readonly value: unknown }
  | {
      readonly ok: false;
      readonly code: "INVALID_CONFIG_RECIPE" | "DEPLOYMENT_BOUNDS_EXCEEDED";
      readonly reason: string;
    };

function sanitizeOverrideField(k: keyof WorkbenchConfigOverrides, v: unknown): FieldSanitizeResult {
  if (DEGREE_OVERRIDE_KEYS.has(k)) {
    if (typeof v !== "number" || !Number.isSafeInteger(v)) {
      return { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `参数 ${k} 必须为整数。` };
    }
    if (v < 1 || v > MAX_ROLE_WORLD_SIZE) {
      return {
        ok: false,
        code: "DEPLOYMENT_BOUNDS_EXCEEDED",
        reason: `并行度 ${k}=${v} 超出工作台安全范围（1–${MAX_ROLE_WORLD_SIZE}）。`,
      };
    }
    return { ok: true, value: v };
  }
  if (INSTANCE_COUNT_KEYS.has(k)) {
    if (typeof v !== "number" || !Number.isSafeInteger(v)) {
      return { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `实例数 ${k} 必须为整数。` };
    }
    if (v < 1 || v > MAX_INSTANCES_PER_ROLE) {
      return {
        ok: false,
        code: "DEPLOYMENT_BOUNDS_EXCEEDED",
        reason: `实例数 ${k}=${v} 超出工作台安全范围（1–${MAX_INSTANCES_PER_ROLE}）。`,
      };
    }
    return { ok: true, value: v };
  }
  if (BOOLEAN_OVERRIDE_KEYS.has(k)) {
    if (typeof v !== "boolean") {
      return { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `参数 ${k} 必须为布尔值。` };
    }
    return { ok: true, value: v };
  }
  switch (k) {
    case "topology":
      return v === "mixed" || v === "pd"
        ? { ok: true, value: v }
        : { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `不支持的拓扑类型 topology=${String(v)}。` };
    case "version":
      return typeof v === "string" && ALLOWED_EXTERNAL_VERSIONS.has(v as RuleVersion)
        ? { ok: true, value: v }
        : { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `不支持的版本 version=${String(v)}。` };
    case "cardId":
      return typeof v === "string" && ALLOWED_EXTERNAL_CARDS.has(v as AscendCalcCardId)
        ? { ok: true, value: v }
        : { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `不支持的昇腾卡型 cardId=${String(v)}。` };
    case "weightPrecision":
      return typeof v === "string" && ALLOWED_EXTERNAL_PRECISIONS.has(v as WeightPrecision)
        ? { ok: true, value: v }
        : {
            ok: false,
            code: "INVALID_CONFIG_RECIPE",
            reason: `不支持的权重精度 weightPrecision=${String(v)}。`,
          };
    case "kvCacheDtype":
      return typeof v === "string" && ALLOWED_EXTERNAL_KV_DTYPES.has(v as KvCacheDtype)
        ? { ok: true, value: v }
        : {
            ok: false,
            code: "INVALID_CONFIG_RECIPE",
            reason: `不支持的 KV 精度 kvCacheDtype=${String(v)}。`,
          };
    case "activationDtype":
      if (v === "bfloat16" || v === "bf16") return { ok: true, value: "bfloat16" };
      if (v === "float16" || v === "fp16") return { ok: true, value: "float16" };
      return {
        ok: false,
        code: "INVALID_CONFIG_RECIPE",
        reason: `不支持的激活精度 activationDtype=${String(v)}。`,
      };
    case "cudagraphMode":
      return typeof v === "string" && ALLOWED_EXTERNAL_CUDAGRAPH_MODES.has(v as CudaGraphMode)
        ? { ok: true, value: v }
        : { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `不支持的图模式 cudagraphMode=${String(v)}。` };
    case "weightNzMode":
      return v === 0 || v === 1 || v === 2
        ? { ok: true, value: v }
        : {
            ok: false,
            code: "INVALID_CONFIG_RECIPE",
            reason: `不支持的 NZ 模式 weightNzMode=${String(v)}。`,
          };
    case "pdGatewayPolicy":
      return v === "round-robin-proxy" || v === "motor-kv-aware"
        ? { ok: true, value: v }
        : {
            ok: false,
            code: "INVALID_CONFIG_RECIPE",
            reason: `不支持的网关策略 pdGatewayPolicy=${String(v)}。`,
          };
    case "pdGatewayApiReplicas":
      return isSafeIntInRange(v, 1, MAX_ROLE_WORLD_SIZE)
        ? { ok: true, value: v }
        : {
            ok: false,
            code: "INVALID_CONFIG_RECIPE",
            reason: `pdGatewayApiReplicas=${String(v)} 超出范围。`,
          };
    case "numRedundantExperts":
    case "eplbRedundantExperts":
      return isSafeIntInRange(v, 0, 4096)
        ? { ok: true, value: v }
        : { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `${k}=${String(v)} 超出范围（0–4096）。` };
    case "gpuMemoryUtilization":
    case "decodeGpuMemoryUtilization":
      return isFiniteInRange(v, 0.1, 1.0)
        ? { ok: true, value: Number(v.toFixed(4)) }
        : { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `${k}=${String(v)} 超出范围（0.1–1.0）。` };
    case "maxModelLen":
    case "decodeMaxModelLen":
      return isSafeIntInRange(v, 32, 1_048_576)
        ? { ok: true, value: v }
        : { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `${k}=${String(v)} 超出范围。` };
    case "maxNumBatchedTokens":
    case "decodeMaxNumBatchedTokens":
    case "maxCudagraphCaptureSize":
      return isSafeIntInRange(v, 1, 1_048_576)
        ? { ok: true, value: v }
        : { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `${k}=${String(v)} 超出范围。` };
    case "maxNumSeqs":
    case "decodeMaxNumSeqs":
      return isSafeIntInRange(v, 1, 65_536)
        ? { ok: true, value: v }
        : { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `${k}=${String(v)} 超出范围。` };
    case "blockSize":
      return isSafeIntInRange(v, 16, 1024)
        ? { ok: true, value: v }
        : {
            ok: false,
            code: "INVALID_CONFIG_RECIPE",
            reason: `blockSize=${String(v)} 超出范围（16–1024）。`,
          };
    case "hcclBuffsizeMiB":
      return isSafeIntInRange(v, 1, 65_536)
        ? { ok: true, value: v }
        : { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `hcclBuffsizeMiB=${String(v)} 超出范围。` };
    case "payloadGiBps":
      return isFiniteInRange(v, 0.1, 10_000)
        ? { ok: true, value: v }
        : { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `payloadGiBps=${String(v)} 超出范围。` };
    case "kvConnector":
      return typeof v === "string" && ALLOWED_PD_CONNECTORS.has(v as SupportedPdConnector)
        ? { ok: true, value: v }
        : {
            ok: false,
            code: "INVALID_CONFIG_RECIPE",
            reason: `不支持的 KV 连接器 kvConnector=${String(v)}。`,
          };
    case "shortRequestFirst": {
      if (!v || typeof v !== "object" || Array.isArray(v)) {
        return { ok: false, code: "INVALID_CONFIG_RECIPE", reason: "shortRequestFirst 必须为对象。" };
      }
      const srf = v as Record<string, unknown>;
      if (typeof srf.enabled !== "boolean") {
        return {
          ok: false,
          code: "INVALID_CONFIG_RECIPE",
          reason: "shortRequestFirst.enabled 必须为布尔值。",
        };
      }
      const out: { enabled: boolean; thresholdTokens?: number; maxLongWaitMs?: number } = {
        enabled: srf.enabled,
      };
      if (srf.thresholdTokens !== undefined) {
        if (!isSafeIntInRange(srf.thresholdTokens, 0, 1_048_576)) {
          return {
            ok: false,
            code: "INVALID_CONFIG_RECIPE",
            reason: "shortRequestFirst.thresholdTokens 超出范围。",
          };
        }
        out.thresholdTokens = srf.thresholdTokens;
      }
      if (srf.maxLongWaitMs !== undefined) {
        if (!isFiniteInRange(srf.maxLongWaitMs, 0, 3_600_000)) {
          return {
            ok: false,
            code: "INVALID_CONFIG_RECIPE",
            reason: "shortRequestFirst.maxLongWaitMs 超出范围。",
          };
        }
        out.maxLongWaitMs = srf.maxLongWaitMs;
      }
      return { ok: true, value: out };
    }
    default:
      return { ok: false, code: "INVALID_CONFIG_RECIPE", reason: `不支持的参数键 ${String(k)}。` };
  }
}

function sanitizeOverridesDetailed(
  raw: unknown,
):
  | { readonly ok: true; readonly value: WorkbenchConfigOverrides }
  | { readonly ok: false; readonly error: ParsedV25UrlError } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      error: { code: "INVALID_CONFIG_RECIPE", reason: "配置覆盖必须为合法 JSON 对象。" },
    };
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!ALLOWED_CFG_OVERRIDE_KEYS.has(k as keyof WorkbenchConfigOverrides)) continue;
    if (v === undefined) continue;
    const checked = sanitizeOverrideField(k as keyof WorkbenchConfigOverrides, v);
    if (!checked.ok) {
      return { ok: false, error: { code: checked.code, reason: checked.reason } };
    }
    out[k] = checked.value;
  }
  const value = out as WorkbenchConfigOverrides;
  const boundsErr = validateDeploymentBounds(value);
  if (boundsErr) return { ok: false, error: boundsErr };
  return { ok: true, value };
}

export function sanitizeOverrides(raw: unknown): WorkbenchConfigOverrides | null {
  const res = sanitizeOverridesDetailed(raw);
  return res.ok ? res.value : null;
}

/**
 * Enforce P1-1 aggregate deployment bounds BEFORE synchronous simulation allocates rank arrays:
 * - Each role worldSize (`tp * pp * dp * pcp`) <= 128
 * - `instanceCount` / `prefillInstances` / `decodeInstances` in `1..16`
 * - Aggregate rank bindings across all instances/pools <= 2048
 */
export function validateDeploymentBounds(
  overrides: WorkbenchConfigOverrides,
  base?: Partial<WorkbenchConfigOverrides>,
): ParsedV25UrlError | null {
  const merged = base ? { ...base, ...overrides } : overrides;
  for (const key of DEGREE_OVERRIDE_KEYS) {
    const val = merged[key];
    if (
      val !== undefined &&
      (typeof val !== "number" || !Number.isSafeInteger(val) || val < 1 || val > MAX_ROLE_WORLD_SIZE)
    ) {
      return {
        code: "DEPLOYMENT_BOUNDS_EXCEEDED",
        reason: `并行度 ${key}=${String(val)} 超出工作台安全范围（1–${MAX_ROLE_WORLD_SIZE}）。`,
      };
    }
  }
  for (const key of INSTANCE_COUNT_KEYS) {
    const val = merged[key];
    if (
      val !== undefined &&
      (typeof val !== "number" || !Number.isSafeInteger(val) || val < 1 || val > MAX_INSTANCES_PER_ROLE)
    ) {
      return {
        code: "DEPLOYMENT_BOUNDS_EXCEEDED",
        reason: `实例数量 ${key}=${String(val)} 超出工作台安全范围（1–${MAX_INSTANCES_PER_ROLE}）。`,
      };
    }
  }

  const tp = merged.tpSize ?? 1;
  const pp = merged.ppSize ?? 1;
  const dp = merged.dpSize ?? 1;
  const pcp = merged.pcpSize ?? 1;
  const primaryWorld = tp * pp * dp * pcp;
  if (!Number.isSafeInteger(primaryWorld) || primaryWorld > MAX_ROLE_WORLD_SIZE) {
    return {
      code: "DEPLOYMENT_BOUNDS_EXCEEDED",
      reason: `单实例并行规模 TP(${tp})×PP(${pp})×DP(${dp})×PCP(${pcp})=${primaryWorld} 超过工作台上限 ${MAX_ROLE_WORLD_SIZE} Rank。`,
    };
  }

  const dTp = merged.decodeTpSize ?? tp;
  const dPp = merged.decodePpSize ?? pp;
  const dDp = merged.decodeDpSize ?? dp;
  const dPcp = merged.decodePcpSize ?? pcp;
  const decodeWorld = dTp * dPp * dDp * dPcp;
  if (!Number.isSafeInteger(decodeWorld) || decodeWorld > MAX_ROLE_WORLD_SIZE) {
    return {
      code: "DEPLOYMENT_BOUNDS_EXCEEDED",
      reason: `Decode 池单实例并行规模 TP(${dTp})×PP(${dPp})×DP(${dDp})×PCP(${dPcp})=${decodeWorld} 超过工作台上限 ${MAX_ROLE_WORLD_SIZE} Rank。`,
    };
  }

  const topo = merged.topology ?? "mixed";
  const totalBindings =
    topo === "pd"
      ? primaryWorld * (merged.prefillInstances ?? 1) + decodeWorld * (merged.decodeInstances ?? 1)
      : primaryWorld * (merged.instanceCount ?? 1);
  if (!Number.isSafeInteger(totalBindings) || totalBindings > MAX_AGGREGATE_RANK_BINDINGS) {
    return {
      code: "DEPLOYMENT_BOUNDS_EXCEEDED",
      reason: `总 Rank 绑定规模（${totalBindings}）超过工作台安全上限 ${MAX_AGGREGATE_RANK_BINDINGS}。`,
    };
  }
  return null;
}

function areFieldValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a && b && typeof a === "object" && typeof b === "object") {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

function isDefaultSlo(slo: Slo): boolean {
  return (
    slo.ttftMs === DEFAULT_V25_SLO.ttftMs &&
    slo.tpotMs === DEFAULT_V25_SLO.tpotMs &&
    slo.e2elMs === DEFAULT_V25_SLO.e2elMs &&
    slo.maxItlMs === DEFAULT_V25_SLO.maxItlMs &&
    slo.singleToken === DEFAULT_V25_SLO.singleToken &&
    slo.requireUntruncated === DEFAULT_V25_SLO.requireUntruncated
  );
}

function hasNonSerializableOverrideKey(raw: WorkbenchConfigOverrides | null | undefined): boolean {
  if (!raw) return false;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === undefined) continue;
    if (!ALLOWED_CFG_OVERRIDE_KEYS.has(k as keyof WorkbenchConfigOverrides)) {
      return true;
    }
  }
  return false;
}

function encodeCompactConfigRecipe(payload: {
  readonly a?: WorkbenchConfigOverrides | null;
  readonly b?: WorkbenchConfigOverrides | null;
  readonly wl?: PerfWorkloadPresetV25 | null;
  readonly externalWorkload?: ExternalWorkloadV25 | null;
  readonly runtimeLoad?: RuntimeLoad | null;
  readonly slo?: Slo | null;
}):
  | { readonly ok: true; readonly json: string | null; readonly hasOmittedSessionFields: boolean }
  | { readonly ok: false; readonly overflow: true } {
  const hasOmittedSessionFields =
    hasNonSerializableOverrideKey(payload.a) || hasNonSerializableOverrideKey(payload.b);
  const compact: Record<string, unknown> = {};
  const resA = payload.a ? sanitizeOverridesDetailed(payload.a) : null;
  const resB = payload.b ? sanitizeOverridesDetailed(payload.b) : null;
  if ((resA && !resA.ok) || (resB && !resB.ok)) {
    return { ok: false, overflow: true };
  }
  const cleanA = resA?.ok ? resA.value : null;
  const cleanB = resB?.ok ? resB.value : null;
  if (cleanA && Object.keys(cleanA).length > 0) compact.a = cleanA;
  if (cleanB) {
    if (cleanA && Object.keys(cleanA).length > 0) {
      const delta: Record<string, unknown> = {};
      const aRec = cleanA as Record<string, unknown>;
      const bRec = cleanB as Record<string, unknown>;
      for (const [k, v] of Object.entries(bRec)) {
        if (!areFieldValuesEqual(aRec[k], v)) delta[k] = v;
      }
      for (const k of Object.keys(aRec)) {
        if (!(k in bRec)) delta[k] = null;
      }
      if (Object.keys(delta).length > 0) {
        const deltaJson = JSON.stringify(delta);
        const fullJson = JSON.stringify(cleanB);
        if (deltaJson.length <= fullJson.length) {
          compact.bd = delta;
        } else {
          compact.b = cleanB;
        }
      }
    } else if (Object.keys(cleanB).length > 0) {
      compact.b = cleanB;
    }
  }
  if (payload.wl && payload.wl !== "sweep144") compact.wl = payload.wl;
  if (payload.externalWorkload) {
    const ew: Record<string, number> = {};
    if (payload.externalWorkload.inputTokens !== undefined) ew.i = payload.externalWorkload.inputTokens;
    if (payload.externalWorkload.outputTokens !== undefined) ew.o = payload.externalWorkload.outputTokens;
    if (payload.externalWorkload.concurrency !== undefined) ew.c = payload.externalWorkload.concurrency;
    if (payload.externalWorkload.qps !== undefined) ew.q = Number(payload.externalWorkload.qps.toFixed(4));
    if (Object.keys(ew).length > 0) compact.ew = ew;
  }
  if (payload.runtimeLoad) {
    compact.ld = {
      k: payload.runtimeLoad.kind === "open" ? "o" : "c",
      c: payload.runtimeLoad.concurrency,
      q: Number(payload.runtimeLoad.qps.toFixed(4)),
    };
  }
  const activeSlo = payload.slo ?? payload.runtimeLoad?.slo ?? null;
  if (activeSlo && !isDefaultSlo(activeSlo)) {
    compact.sl = {
      t: activeSlo.ttftMs,
      p: activeSlo.tpotMs,
      e: activeSlo.e2elMs,
      m: activeSlo.maxItlMs,
      s: activeSlo.singleToken,
      u: activeSlo.requireUntruncated,
    };
  }
  if (Object.keys(compact).length === 0) return { ok: true, json: null, hasOmittedSessionFields };
  const json = JSON.stringify(compact);
  if (json.length > MAX_COMPACT_CFG_CHARS) return { ok: false, overflow: true };
  return { ok: true, json, hasOmittedSessionFields };
}

function parseOptionalSloLimit(raw: unknown): number | null | undefined {
  if (raw === null) return null;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0 && raw <= 3_600_000) return raw;
  return undefined;
}

function decodeCompactConfigRecipe(raw: string): {
  readonly ok: boolean;
  readonly error?: ParsedV25UrlError;
  readonly a?: WorkbenchConfigOverrides;
  readonly b?: WorkbenchConfigOverrides | null;
  readonly wl?: PerfWorkloadPresetV25;
  readonly externalWorkload?: ExternalWorkloadV25;
  readonly runtimeLoad?: CompactRuntimeLoadV25;
  readonly slo?: Slo;
} {
  try {
    if (raw.length > MAX_COMPACT_CFG_CHARS * 2) {
      return {
        ok: false,
        error: { code: "INVALID_CONFIG_RECIPE", reason: "URL 中的实验配置配方 wb.cfg 超出允许长度。" },
      };
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false };
    }
    const obj = parsed as Record<string, unknown>;
    let a: WorkbenchConfigOverrides | undefined;
    if (obj.a !== undefined) {
      const checkedA = sanitizeOverridesDetailed(obj.a);
      if (!checkedA.ok) return { ok: false, error: checkedA.error };
      a = checkedA.value;
    }
    let b: WorkbenchConfigOverrides | null | undefined;
    if (obj.b !== undefined) {
      const checkedB = sanitizeOverridesDetailed(obj.b);
      if (!checkedB.ok) return { ok: false, error: checkedB.error };
      b = checkedB.value;
    } else if (obj.bd !== undefined) {
      if (!obj.bd || typeof obj.bd !== "object" || Array.isArray(obj.bd)) {
        return { ok: false };
      }
      const mergedB: Record<string, unknown> = { ...(a ?? {}) };
      for (const [k, v] of Object.entries(obj.bd as Record<string, unknown>)) {
        if (!ALLOWED_CFG_OVERRIDE_KEYS.has(k as keyof WorkbenchConfigOverrides)) continue;
        if (v === null) {
          delete mergedB[k];
        } else {
          const checkedField = sanitizeOverrideField(k as keyof WorkbenchConfigOverrides, v);
          if (!checkedField.ok) {
            return { ok: false, error: { code: checkedField.code, reason: checkedField.reason } };
          }
          mergedB[k] = checkedField.value;
        }
      }
      const boundsErr = validateDeploymentBounds(mergedB as WorkbenchConfigOverrides);
      if (boundsErr) return { ok: false, error: boundsErr };
      b = mergedB as WorkbenchConfigOverrides;
    }
    const wl = obj.wl === "trace36" || obj.wl === "sweep144" ? obj.wl : undefined;
    let externalWorkload: ExternalWorkloadV25 | undefined;
    if (obj.ew !== undefined) {
      if (!obj.ew || typeof obj.ew !== "object" || Array.isArray(obj.ew)) return { ok: false };
      const ew = obj.ew as Record<string, unknown>;
      const inputTokens =
        ew.i !== undefined ? (isSafeIntInRange(ew.i, 1, 1_048_576) ? ew.i : null) : undefined;
      const outputTokens =
        ew.o !== undefined ? (isSafeIntInRange(ew.o, 1, 1_048_576) ? ew.o : null) : undefined;
      const concurrency = ew.c !== undefined ? (isSafeIntInRange(ew.c, 1, 65_536) ? ew.c : null) : undefined;
      const qps = ew.q !== undefined ? (isFiniteInRange(ew.q, 0.01, 100_000) ? ew.q : null) : undefined;
      if (inputTokens === null || outputTokens === null || concurrency === null || qps === null) {
        return { ok: false };
      }
      if (
        inputTokens !== undefined ||
        outputTokens !== undefined ||
        concurrency !== undefined ||
        qps !== undefined
      ) {
        externalWorkload = {
          ...(inputTokens !== undefined ? { inputTokens } : {}),
          ...(outputTokens !== undefined ? { outputTokens } : {}),
          ...(concurrency !== undefined ? { concurrency } : {}),
          ...(qps !== undefined ? { qps } : {}),
        };
      }
    }
    let runtimeLoad: CompactRuntimeLoadV25 | undefined;
    if (obj.ld !== undefined) {
      if (!obj.ld || typeof obj.ld !== "object" || Array.isArray(obj.ld)) return { ok: false };
      const ld = obj.ld as Record<string, unknown>;
      const kind = ld.k === "o" ? "open" : ld.k === "c" ? "closed" : null;
      if (!kind || !isSafeIntInRange(ld.c, 1, 65_536) || !isFiniteInRange(ld.q, 0.01, 100_000)) {
        return { ok: false };
      }
      runtimeLoad = { kind, concurrency: ld.c, qps: ld.q };
    }
    let slo: Slo | undefined;
    if (obj.sl !== undefined) {
      if (!obj.sl || typeof obj.sl !== "object" || Array.isArray(obj.sl)) return { ok: false };
      const sl = obj.sl as Record<string, unknown>;
      const ttftMs = parseOptionalSloLimit(sl.t);
      const tpotMs = parseOptionalSloLimit(sl.p);
      const e2elMs = parseOptionalSloLimit(sl.e);
      const maxItlMs = parseOptionalSloLimit(sl.m);
      const singleToken = sl.s === "zeroForSlo" || sl.s === "exclude" || sl.s === "fail" ? sl.s : undefined;
      if (
        ttftMs === undefined ||
        tpotMs === undefined ||
        e2elMs === undefined ||
        maxItlMs === undefined ||
        !singleToken ||
        typeof sl.u !== "boolean"
      ) {
        return { ok: false };
      }
      slo = {
        ttftMs,
        tpotMs,
        e2elMs,
        maxItlMs,
        singleToken,
        requireUntruncated: sl.u,
      };
    }
    return {
      ok: true,
      ...(a ? { a } : {}),
      ...(b !== undefined ? { b } : {}),
      ...(wl ? { wl } : {}),
      ...(externalWorkload ? { externalWorkload } : {}),
      ...(runtimeLoad ? { runtimeLoad } : {}),
      ...(slo ? { slo } : {}),
    };
  } catch {
    return { ok: false };
  }
}

function parseFiniteNumber(raw: string | null): number | null {
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parseSafeInt(raw: string | null): number | null {
  const n = parseFiniteNumber(raw);
  return n !== null && Number.isSafeInteger(n) ? n : null;
}

function parseLaneParam(raw: string | null): LaneKey | null {
  if (!raw) return null;
  const parts = raw.split(":");
  if (parts.length !== 2) return null;
  const instanceId = parts[0];
  const laneIndex = Number(parts[1]);
  if (instanceId && Number.isSafeInteger(laneIndex) && laneIndex >= 0) {
    return { instanceId, laneIndex };
  }
  return null;
}

function formatLaneParam(lane: LaneKey): string {
  return `${lane.instanceId}:${lane.laneIndex}`;
}

function parseRangeParam(raw: string | null): TimeRange | null {
  if (!raw) return null;
  const parts = raw.split(",");
  if (parts.length !== 2) return null;
  const a = parseFiniteNumber(parts[0] ?? null);
  const b = parseFiniteNumber(parts[1] ?? null);
  if (a === null || b === null || b <= a) return null;
  return [a, b];
}

function parseAxisKind(raw: string | null): PerfAxisKindV25 | null {
  if (raw === "c" || raw === "closed") return "closed";
  if (raw === "o" || raw === "open" || raw === "rate") return "open";
  if (raw === "t" || raw === "trace") return "trace";
  return null;
}

function encodeAxisKind(axis: Axis): { readonly code: string; readonly x: string | null } {
  switch (axis.kind) {
    case "closed":
      return { code: "c", x: axis.concurrency.toString() };
    case "open":
      return { code: "o", x: axis.rate.toString() };
    case "trace":
      return { code: "t", x: null };
    case "isolatedSingleReq":
      return { code: "iso", x: axis.sourceReqId.toString() };
  }
}

export function isGoldenRecipeId(raw: string | null): raw is GoldenRecipeIdV25 {
  return raw === "s1" || raw === "s2" || raw === "s3" || raw === "s4" || raw === "s5";
}

const V25_OWNED_QUERY_KEYS: ReadonlySet<string> = new Set([
  "stage",
  "preset",
  "id",
  "hint",
  "cmd",
  "pcmd",
  "dcmd",
  "handoffSeq",
  "hw",
  "dhw",
  "ver",
  "version",
  "fromVer",
  "roce",
  "customModel",
  "tab",
  "classic",
  "view",
  "panel",
  "task",
  "local",
  "resume",
  "card",
  "hbm",
  "precision",
  "actDtype",
  "kv",
  "indexKv",
  "tp",
  "pp",
  "dp",
  "dpLocal",
  "pcp",
  "dcp",
  "ep",
  "sharedEpDp",
  "sharedExpertDp",
  "eplb",
  "eplbRedundant",
  "redundantExperts",
  "dynamic",
  "mlapo",
  "nz",
  "v2",
  "maxLen",
  "allowLongLen",
  "batchTokens",
  "maxSeqs",
  "bs",
  "u",
  "hcclBuff",
  "cudagraph",
  "graphMax",
  "graphSizes",
  "eager",
  "replicas",
  "topology",
  "pCount",
  "dCount",
  "connector",
  "inflight",
  "rank",
  "layer",
  "pool",
  "mode",
  "analysis",
  "rev",
  "repo",
  "weightRev",
  "estimate",
  "name",
  "modelName",
  "specTokens",
  "specConfig",
  "prefill",
  "decodeBatch",
  "decodeCtx",
  "devices",
  "mid",
  "traits",
  "fromPage",
  "fromAnchor",
]);

function isV25OwnedQueryKey(key: string): boolean {
  return (
    V25_OWNED_QUERY_KEYS.has(key) || key.startsWith("wb.") || key.startsWith("d.") || key.startsWith("load.")
  );
}

function parseBoundedInt(raw: string | null, min: number, max: number): number | null {
  const n = parseSafeInt(raw);
  return n !== null && n >= min && n <= max ? n : null;
}

function parseBoolParam(raw: string | null): boolean | null {
  const v = raw?.trim().toLowerCase();
  if (v === "1" || v === "true") return true;
  if (v === "0" || v === "false") return false;
  return null;
}

function resolveExternalPresetId(params: URLSearchParams): string | null {
  const preset = params.get("preset")?.trim();
  if (preset) return preset;
  const legacyId = params.get("id")?.trim();
  if (legacyId) return legacyId;
  const hint = params.get("hint")?.trim();
  if (hint && hint.toLowerCase() !== "auto") return hint;
  return null;
}

const SAFE_CONNECTOR_RE = /^[A-Za-z0-9._-]{1,64}$/;

function parseCustomModelUrlParam(
  params: URLSearchParams,
):
  | { readonly kind: "absent" }
  | { readonly kind: "valid"; readonly rawConfigJson: string; readonly displayName: string }
  | { readonly kind: "invalid"; readonly error: ParsedV25UrlError } {
  const raw = params.get("customModel");
  if (raw === null || raw.trim() === "") return { kind: "absent" };
  const trimmed = raw.trim();
  const byteLen =
    typeof TextEncoder !== "undefined" ? new TextEncoder().encode(trimmed).byteLength : trimmed.length;
  if (trimmed.length > MAX_CUSTOM_MODEL_BYTES || byteLen > MAX_CUSTOM_MODEL_BYTES) {
    return {
      kind: "invalid",
      error: {
        code: "INVALID_CUSTOM_MODEL",
        reason: "URL 中的自定义模型配置 customModel 超出 64 KiB 安全上限，请在抽屉中本地重新导入。",
      },
    };
  }
  const nameHint = params.get("name")?.trim() || params.get("modelName")?.trim() || undefined;
  const resolved = resolveModelFromHfConfigJson(trimmed, { displayName: nameHint });
  if (!resolved.ok) {
    return {
      kind: "invalid",
      error: {
        code: "INVALID_CUSTOM_MODEL",
        reason: `URL 中的自定义模型配置 customModel 无效：${resolved.error}`,
      },
    };
  }
  return {
    kind: "valid",
    rawConfigJson: resolved.resolved.rawConfigJson ?? trimmed,
    displayName: resolved.resolved.displayName,
  };
}

function parseExternalWorkload(params: URLSearchParams): ExternalWorkloadV25 | null {
  const inputTokens = parseBoundedInt(params.get("load.input"), 1, 1_048_576);
  const outputTokens = parseBoundedInt(params.get("load.output"), 1, 1_048_576);
  const concurrency = parseBoundedInt(params.get("load.concurrency"), 1, 65_536);
  const rawQps = parseFiniteNumber(params.get("load.qps"));
  const qps = rawQps !== null && rawQps > 0 && rawQps <= 100_000 ? rawQps : null;
  if (inputTokens === null && outputTokens === null && concurrency === null && qps === null) {
    return null;
  }
  return {
    ...(inputTokens !== null ? { inputTokens } : {}),
    ...(outputTokens !== null ? { outputTokens } : {}),
    ...(concurrency !== null ? { concurrency } : {}),
    ...(qps !== null ? { qps } : {}),
  };
}

function parseExternalDeploymentOverrides(
  params: URLSearchParams,
  stage: Stage,
): {
  readonly overrides: WorkbenchConfigOverrides;
  readonly visibleHbmGiB: number | null;
  readonly connector: string | null;
  readonly error: ParsedV25UrlError | null;
} {
  const out: Record<string, unknown> = {};
  let boundsError: ParsedV25UrlError | null = null;
  const topoRaw = params.get("topology")?.trim().toLowerCase();

  const readBoundedDegree = (paramName: string, targetKey: keyof WorkbenchConfigOverrides) => {
    const raw = params.get(paramName);
    if (raw === null || raw.trim() === "") return;
    const n = parseSafeInt(raw);
    if (n === null || n < 1 || n > MAX_ROLE_WORLD_SIZE) {
      if (!boundsError) {
        boundsError = {
          code: "DEPLOYMENT_BOUNDS_EXCEEDED",
          reason: `URL 参数 ${paramName}=${raw} 超出工作台并行度安全范围（1–${MAX_ROLE_WORLD_SIZE}）。`,
        };
      }
      return;
    }
    out[targetKey] = n;
  };

  const readBoundedInstances = (paramName: string, targetKey: keyof WorkbenchConfigOverrides) => {
    const raw = params.get(paramName);
    if (raw === null || raw.trim() === "") return;
    const n = parseSafeInt(raw);
    if (n === null || n < 1 || n > MAX_INSTANCES_PER_ROLE) {
      if (!boundsError) {
        boundsError = {
          code: "DEPLOYMENT_BOUNDS_EXCEEDED",
          reason: `URL 参数 ${paramName}=${raw} 超出工作台实例数安全范围（1–${MAX_INSTANCES_PER_ROLE}）。`,
        };
      }
      return;
    }
    out[targetKey] = n;
  };

  if (topoRaw === "pd") {
    const hasCommandParam = Boolean(
      params.get("cmd")?.trim() || params.get("pcmd")?.trim() || params.get("dcmd")?.trim(),
    );
    if (hasCommandParam) {
      out.topology = "pd";
    } else {
      Object.assign(out, buildCleanPdChallengeOverrides("2P1D"));
    }
    readBoundedInstances("pCount", "prefillInstances");
    readBoundedInstances("dCount", "decodeInstances");
  } else if (topoRaw === "single" || topoRaw === "mixed" || topoRaw === "colocated") {
    out.topology = "mixed";
  }

  const cardRaw = params.get("card")?.trim();
  if (cardRaw && ALLOWED_EXTERNAL_CARDS.has(cardRaw as AscendCalcCardId)) {
    out.cardId = cardRaw as AscendCalcCardId;
  } else {
    const hwRaw = params.get("hw")?.trim().toLowerCase();
    if (hwRaw && Object.hasOwn(HW_ALIAS_TO_CARD, hwRaw)) {
      out.cardId = HW_ALIAS_TO_CARD[hwRaw];
    }
  }

  const verRaw = (params.get("version") ?? params.get("ver"))?.trim();
  if (verRaw && ALLOWED_EXTERNAL_VERSIONS.has(verRaw as RuleVersion)) {
    out.version = verRaw as RuleVersion;
  }

  const precisionRaw = params.get("precision")?.trim();
  if (precisionRaw && ALLOWED_EXTERNAL_PRECISIONS.has(precisionRaw as WeightPrecision)) {
    out.weightPrecision = precisionRaw as WeightPrecision;
  }

  const actDtypeRaw = params.get("actDtype")?.trim().toLowerCase();
  if (actDtypeRaw === "bf16" || actDtypeRaw === "bfloat16") {
    out.activationDtype = "bfloat16";
  } else if (actDtypeRaw === "fp16" || actDtypeRaw === "float16") {
    out.activationDtype = "float16";
  }

  const kvRaw = params.get("kv")?.trim();
  if (kvRaw && ALLOWED_EXTERNAL_KV_DTYPES.has(kvRaw as KvCacheDtype)) {
    out.kvCacheDtype = kvRaw as KvCacheDtype;
  }

  readBoundedDegree("tp", "tpSize");
  readBoundedDegree("pp", "ppSize");
  readBoundedDegree("dp", "dpSize");
  readBoundedDegree("dpLocal", "dpLocalSize");
  readBoundedDegree("pcp", "pcpSize");
  readBoundedDegree("dcp", "dcpSize");

  const ep = parseBoolParam(params.get("ep"));
  if (ep !== null) out.enableEp = ep;
  const sharedEpDp = parseBoolParam(params.get("sharedEpDp") ?? params.get("sharedExpertDp"));
  if (sharedEpDp !== null) out.enableSharedExpertDp = sharedEpDp;
  const eplb = parseBoolParam(params.get("eplb"));
  if (eplb !== null) out.enableEplb = eplb;
  const dynamicEplb = parseBoolParam(params.get("dynamic"));
  if (dynamicEplb !== null) out.dynamicEplb = dynamicEplb;
  const redundantExperts = parseBoundedInt(
    params.get("eplbRedundant") ?? params.get("redundantExperts"),
    0,
    4096,
  );
  if (redundantExperts !== null) out.numRedundantExperts = redundantExperts;

  const mlapo = parseBoolParam(params.get("mlapo"));
  if (mlapo !== null) out.enableMlapo = mlapo;

  const nzRaw = params.get("nz")?.trim();
  if (nzRaw === "0" || nzRaw === "1" || nzRaw === "2") {
    out.weightNzMode = Number(nzRaw) as 0 | 1 | 2;
  }

  const v2 = parseBoolParam(params.get("v2"));
  if (v2 !== null) out.useV2ModelRunner = v2;

  const maxLenRaw = params.get("maxLen")?.trim().toLowerCase();
  if (maxLenRaw === "auto") {
    delete out.maxModelLen;
  } else {
    const maxLen = parseBoundedInt(params.get("maxLen"), 32, 1_048_576);
    if (maxLen !== null) {
      out.maxModelLen = maxLen;
    } else if (stage === "live" && topoRaw !== "pd") {
      // §6.3: `?stage=live` without explicit safe maxLen keeps 8192
      out.maxModelLen = 8192;
    }
  }

  const allowLongLen = parseBoolParam(params.get("allowLongLen"));
  if (allowLongLen !== null) out.allowLongMaxModelLen = allowLongLen;

  const batchTokens = parseBoundedInt(params.get("batchTokens"), 1, 1_048_576);
  if (batchTokens !== null) out.maxNumBatchedTokens = batchTokens;
  const maxSeqs = parseBoundedInt(params.get("maxSeqs"), 1, 65_536);
  if (maxSeqs !== null) out.maxNumSeqs = maxSeqs;
  const bs = parseBoundedInt(params.get("bs"), 16, 1024);
  if (bs !== null) out.blockSize = bs;

  const u = parseFiniteNumber(params.get("u"));
  if (u !== null && u >= 0.1 && u <= 1.0) {
    out.gpuMemoryUtilization = Number(u.toFixed(4));
  }

  // Visible HBM override (e.g. WaterTown Ch.36/38 `hbm=60.96` on 64 GiB card)
  const hbmRaw = parseFiniteNumber(params.get("hbm"));
  const visibleHbmGiB = hbmRaw !== null && hbmRaw > 0 && hbmRaw <= 1024 ? hbmRaw : null;
  if (visibleHbmGiB !== null) {
    const effectiveCardId = (out.cardId as AscendCalcCardId | undefined) ?? "a3-die64g";
    const cardTotalGiB = getAscendCalcCard(effectiveCardId).hbmGiB;
    const baseU = typeof out.gpuMemoryUtilization === "number" ? out.gpuMemoryUtilization : 0.9;
    const scaledU = Math.min(0.98, Math.max(0.1, (visibleHbmGiB / cardTotalGiB) * baseU));
    out.gpuMemoryUtilization = Number(scaledU.toFixed(4));
  }

  const hcclBuff = parseBoundedInt(params.get("hcclBuff"), 1, 65_536);
  if (hcclBuff !== null) out.hcclBuffsizeMiB = hcclBuff;

  const cgRaw = params.get("cudagraph")?.trim();
  if (cgRaw && ALLOWED_EXTERNAL_CUDAGRAPH_MODES.has(cgRaw as CudaGraphMode)) {
    out.cudagraphMode = cgRaw as CudaGraphMode;
  }

  const graphMax = parseBoundedInt(params.get("graphMax"), 1, 1_048_576);
  if (graphMax !== null) out.maxCudagraphCaptureSize = graphMax;

  const eager = parseBoolParam(params.get("eager"));
  if (eager !== null) out.enforceEager = eager;

  readBoundedInstances("replicas", "instanceCount");

  // Asymmetric Decode pool keys (`d.*`)
  readBoundedDegree("d.tp", "decodeTpSize");
  readBoundedDegree("d.dp", "decodeDpSize");
  readBoundedDegree("d.dpLocal", "decodeDpLocalSize");
  readBoundedDegree("d.pp", "decodePpSize");
  readBoundedDegree("d.pcp", "decodePcpSize");
  readBoundedDegree("d.dcp", "decodeDcpSize");
  const dEp = parseBoolParam(params.get("d.ep"));
  if (dEp !== null) out.decodeEnableEp = dEp;
  const dMaxSeqs = parseBoundedInt(params.get("d.maxSeqs"), 1, 65_536);
  if (dMaxSeqs !== null) out.decodeMaxNumSeqs = dMaxSeqs;
  const dBatchTokens = parseBoundedInt(params.get("d.batchTokens"), 1, 1_048_576);
  if (dBatchTokens !== null) out.decodeMaxNumBatchedTokens = dBatchTokens;
  const dU = parseFiniteNumber(params.get("d.u"));
  if (dU !== null && dU >= 0.1 && dU <= 1.0) {
    out.decodeGpuMemoryUtilization = Number(dU.toFixed(4));
  }
  const dMaxLenRaw = params.get("d.maxLen")?.trim().toLowerCase();
  if (dMaxLenRaw !== "auto") {
    const dMaxLen = parseBoundedInt(params.get("d.maxLen"), 32, 1_048_576);
    if (dMaxLen !== null) out.decodeMaxModelLen = dMaxLen;
  }

  const connectorRaw = params.get("connector")?.trim();
  const connector = connectorRaw && SAFE_CONNECTOR_RE.test(connectorRaw) ? connectorRaw : null;
  if (connector && ALLOWED_PD_CONNECTORS.has(connector as SupportedPdConnector)) {
    out.kvConnector = connector as SupportedPdConnector;
  }

  const overrides = out as WorkbenchConfigOverrides;
  const aggregateError = boundsError ?? validateDeploymentBounds(overrides);
  return { overrides, visibleHbmGiB, connector, error: aggregateError };
}

/**
 * Parse `/#/tools?...` search parameters into a deterministic V25 initial state (§6.3, P1-14).
 * Pure & SSR-safe: never touches `window`, `Worker`, or `localStorage`.
 * Strictly fails closed (`parseError`) on unknown `wb.v`, invalid `wb.recipe`, corrupted `wb.cfg`,
 * excessive deployment bounds (P1-1), invalid `customModel`, or unrecoverable private import links.
 */
export function parseV25UrlParams(params: URLSearchParams): ParsedV25UrlState {
  const versionRaw = params.get("wb.v");
  const stageRaw = params.get("stage");
  const hasExplicitStage = stageRaw === "deploy" || stageRaw === "live" || stageRaw === "perf";
  const recipeRaw = params.get("wb.recipe");
  const golden = isGoldenRecipeId(recipeRaw) ? GOLDEN_RECIPE_CONFIGS_V25[recipeRaw] : null;
  const isV25DeepLink = versionRaw !== null || golden !== null;

  let parseError: ParsedV25UrlError | null = null;

  if (versionRaw !== null && versionRaw !== "25") {
    parseError = {
      code: "UNSUPPORTED_VERSION",
      reason: `不支持的工作台链接协议版本 wb.v=${versionRaw}（当前仅支持 wb.v=25）`,
    };
  } else if (recipeRaw !== null && recipeRaw.trim() !== "" && !golden) {
    parseError = {
      code: "INVALID_RECIPE",
      reason: `无法识别的实验配方 wb.recipe=${recipeRaw}`,
    };
  }

  const pointId = params.get("wb.point");
  const runId = params.get("wb.run");
  if (!parseError) {
    const isImportedRef =
      params.get("wb.source") === "imported" ||
      params.get("wb.configKey") === "imported" ||
      Boolean(pointId && /(^|:)imported($|:)/i.test(pointId)) ||
      Boolean(runId && /(^|:)imported($|:)/i.test(runId));
    if (isImportedRef) {
      parseError = {
        code: "PRIVATE_IMPORT_UNRECOVERABLE",
        reason: "该深链引用了仅存于本地会话的私有导入数据，冷启动无法重建原始运行现场。",
      };
    }
  }

  const stage: Stage = hasExplicitStage ? stageRaw : (golden?.stage ?? "deploy");

  const sideRaw = params.get("wb.side");
  const side: Side = sideRaw === "B" ? "B" : sideRaw === "A" ? "A" : (golden?.side ?? "A");

  const axisKind = parseAxisKind(params.get("wb.axis")) ?? golden?.axisKind ?? null;
  const axisX = parseFiniteNumber(params.get("wb.x")) ?? golden?.axisX ?? null;

  const reqParam = parseSafeInt(params.get("wb.req"));
  const clockParam = parseFiniteNumber(params.get("wb.t"));
  const stepParam = parseSafeInt(params.get("wb.step"));
  const intervalParam = parseSafeInt(params.get("wb.interval"));
  const layerParam = parseSafeInt(params.get("wb.layer"));
  const opParam = parseSafeInt(params.get("wb.op"));
  const alignRaw = params.get("wb.align");
  const align: "absolute" | "sent" | "phase" | null =
    alignRaw === "absolute" || alignRaw === "sent" || alignRaw === "phase" ? alignRaw : null;

  const consentRaw = params.get("wb.consent");
  const acceptTightBudgetRisk = consentRaw === "1" || consentRaw === "true";

  let customModelJson: string | null = null;
  let customModelDisplayName: string | null = null;
  if (!parseError) {
    const customModelRes = parseCustomModelUrlParam(params);
    if (customModelRes.kind === "valid") {
      customModelJson = customModelRes.rawConfigJson;
      customModelDisplayName = customModelRes.displayName;
    } else if (customModelRes.kind === "invalid") {
      parseError = customModelRes.error;
    }
  }

  // Build overrides preserving §6.3 legacy `stage=live`, `topology=pd`, `maxLen=...` precedence
  let initialOverridesA: WorkbenchConfigOverrides = golden ? { ...golden.overridesA } : {};
  let initialOverridesB: WorkbenchConfigOverrides | null = golden?.overridesB
    ? { ...golden.overridesB }
    : null;
  let workloadPreset: PerfWorkloadPresetV25 | null = golden?.workloadPreset ?? null;
  let runtimeLoad: CompactRuntimeLoadV25 | null = null;
  let slo: Slo | null = null;
  let visibleHbmGiB: number | null = null;
  let connector: string | null = null;
  let externalWorkload = parseExternalWorkload(params);

  const cfgRaw = params.get("wb.cfg");
  if (cfgRaw !== null && cfgRaw.trim() !== "") {
    const decoded = decodeCompactConfigRecipe(cfgRaw);
    if (!decoded.ok) {
      if (!parseError) {
        parseError = decoded.error ?? {
          code: "INVALID_CONFIG_RECIPE",
          reason: "URL 中的实验配置配方 wb.cfg 格式无效或已损坏，无法复原现场。",
        };
      }
    } else {
      if (decoded.a) initialOverridesA = { ...initialOverridesA, ...decoded.a };
      if (decoded.b !== undefined) initialOverridesB = decoded.b ? { ...decoded.b } : null;
      if (decoded.wl) workloadPreset = decoded.wl;
      if (decoded.externalWorkload) externalWorkload = decoded.externalWorkload;
      if (decoded.runtimeLoad) runtimeLoad = decoded.runtimeLoad;
      if (decoded.slo) slo = decoded.slo;
      if (typeof initialOverridesA.kvConnector === "string") {
        connector = initialOverridesA.kvConnector;
      }
      if (!parseError) {
        parseError =
          validateDeploymentBounds(initialOverridesA) ??
          (initialOverridesB ? validateDeploymentBounds(initialOverridesB) : null);
      }
    }
  } else if (!golden) {
    const ext = parseExternalDeploymentOverrides(params, stage);
    initialOverridesA = ext.overrides;
    visibleHbmGiB = ext.visibleHbmGiB;
    connector = ext.connector;
    if (!parseError && ext.error) {
      parseError = ext.error;
    }
  }

  return {
    hasExplicitStage,
    isV25DeepLink,
    stage,
    presetId: resolveExternalPresetId(params),
    customModelJson,
    customModelDisplayName,
    side,
    axisKind,
    axisX,
    expId: params.get("wb.exp"),
    pointId,
    runId,
    reqId: reqParam !== null && reqParam >= 0 ? reqParam : (golden?.defaultFocusReqId ?? null),
    clockMs: clockParam !== null && clockParam >= 0 ? clockParam : (golden?.defaultClockMs ?? null),
    eventId: params.get("wb.event"),
    stepIndex: stepParam !== null && stepParam >= 0 ? stepParam : null,
    lane: parseLaneParam(params.get("wb.lane")),
    rangeMs: parseRangeParam(params.get("wb.range")),
    align,
    recipe: recipeRaw,
    intervalIndex: intervalParam !== null && intervalParam >= 0 ? intervalParam : null,
    layer: layerParam !== null && layerParam >= 0 ? layerParam : null,
    opIndex: opParam !== null && opParam >= 0 ? opParam : null,
    initialOverridesA,
    initialOverridesB,
    workloadPreset,
    externalWorkload,
    runtimeLoad,
    slo,
    connector,
    visibleHbmGiB,
    acceptTightBudgetRisk,
    parseError,
  };
}

/**
 * Serialize V25 session/focus state into exact lossless `URLSearchParams` (§6.3, P1-14).
 * - Uses `Number.prototype.toString()` for timestamps so round-trip error is 0 ULP (<= 0.001 ms).
 * - Strips all consumed inbound workbench/legacy/command params while preserving safe `fromPage`/`fromAnchor`
 *   and genuine unknown third-party query params (including duplicate keys) from `existingParams`.
 * - Never embeds imported scripts, CSVs, logs, or secrets in the URL; marks oversized or session-only
 *   experiments explicitly with `wb.source=imported`.
 */
export function serializeV25UrlParams(input: SerializeV25UrlInput): URLSearchParams {
  const params = new URLSearchParams();
  if (input.existingParams) {
    for (const [k, v] of input.existingParams.entries()) {
      if (!isV25OwnedQueryKey(k)) {
        params.append(k, v);
      }
    }
    preserveWikiBackParams(params, input.existingParams);
  }

  params.set("stage", input.stage);
  params.set("wb.v", "25");
  if (input.experimentId) params.set("wb.exp", input.experimentId);
  params.set("wb.side", input.side);

  if (input.axis) {
    const encoded = encodeAxisKind(input.axis);
    params.set("wb.axis", encoded.code);
    if (encoded.x !== null) params.set("wb.x", encoded.x);
  }
  if (input.pointId) params.set("wb.point", input.pointId);
  if (input.runId) params.set("wb.run", input.runId);
  let markImported = Boolean(input.sessionOnlyImport);
  if (input.recipe && isGoldenRecipeId(input.recipe)) {
    params.set("wb.recipe", input.recipe);
  } else if (
    input.overridesA ||
    input.overridesB ||
    input.workloadPreset ||
    input.externalWorkload ||
    input.runtimeLoad ||
    input.slo
  ) {
    const compactCfg = encodeCompactConfigRecipe({
      a: input.overridesA ?? null,
      b: input.overridesB ?? null,
      wl: input.workloadPreset ?? null,
      externalWorkload: input.externalWorkload ?? null,
      runtimeLoad: input.runtimeLoad ?? null,
      slo: input.slo ?? null,
    });
    if (!compactCfg.ok) {
      markImported = true;
    } else {
      if (compactCfg.hasOmittedSessionFields) markImported = true;
      if (compactCfg.json) {
        params.set("wb.cfg", compactCfg.json);
      }
    }
  }
  if (markImported) {
    params.set("wb.source", "imported");
  }
  if (input.presetId) params.set("preset", input.presetId);
  if (input.acceptTightBudgetRisk) params.set("wb.consent", "1");
  params.set("wb.align", input.align);

  if (input.focus) {
    if (input.focus.reqId !== null) params.set("wb.req", input.focus.reqId.toString());
    if (Number.isFinite(input.focus.clockMs)) params.set("wb.t", input.focus.clockMs.toString());
    if (input.focus.eventId) params.set("wb.event", input.focus.eventId);
    if (input.focus.stepIndex !== null) params.set("wb.step", input.focus.stepIndex.toString());
    if (input.focus.lane) params.set("wb.lane", formatLaneParam(input.focus.lane));
    if (
      input.focus.rangeMs &&
      Number.isFinite(input.focus.rangeMs[0]) &&
      Number.isFinite(input.focus.rangeMs[1])
    ) {
      params.set("wb.range", `${input.focus.rangeMs[0].toString()},${input.focus.rangeMs[1].toString()}`);
    }
    if (input.focus.intervalIndex !== null) params.set("wb.interval", input.focus.intervalIndex.toString());
    if (input.focus.layer !== null) params.set("wb.layer", input.focus.layer.toString());
    if (input.focus.opIndex !== null) params.set("wb.op", input.focus.opIndex.toString());
  }

  return params;
}
