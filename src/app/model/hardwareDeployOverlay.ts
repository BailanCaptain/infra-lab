import { type ParsedVllmServeCommand, parseVllmServeCommand } from "../../sim/doctor/cliParser";
import { runSingleConfigDoctor } from "../../sim/doctor/configDoctor";
import {
  type AscendCalcCardId,
  DEFAULT_GPU_MEMORY_UTILIZATION,
  type DeployPlanReport,
  evaluateDeployPlan,
  evaluateWave3ModelGate,
  GIB,
  type KvCacheDtype,
  type KvOomStatus,
  sanitizeCliModelName,
  sanitizeSpeculativeConfigRecord,
  type WeightAnatomyBreakdown,
  type WeightPrecision,
} from "../../sim/modelspec/deployCalculator";
import { inferExplicitA5CardFromText } from "../../sim/modelspec/deployCards";
import { resolveLegacyPresetRedirect } from "../../sim/modelspec/legacyRedirects";
import { parseHfConfig } from "../../sim/modelspec/parseHfConfig";
import type { PdDeployPlanReport } from "../../sim/modelspec/pdDeployCalculator";
import {
  inferWeightPrecisionFromPath,
  isNativeFloat,
  KV_CACHE_DTYPES,
  WEIGHT_PRECISION_IDS,
} from "../../sim/modelspec/precisions";
import { rankMemoryBudget } from "../../sim/modelspec/rankMemory";
import type { SupportedPdConnector } from "../../sim/modelspec/scriptImporter";
import type { ModelSpec } from "../../sim/modelspec/types";
import { normalizeSupportedPdConnector } from "../../sim/pareto/a3/trace/types";
import type { AscendFamily, AscendTargetVersion, CudaGraphMode } from "../../sim/rules/types";
import {
  normalizeAscendTargetVersionInput,
  resolveActiveBaselineVersion,
} from "../../sim/shared/doctorTraitContract";
import {
  hasSpeculativeConfigCredential,
  sanitizeDiagnosticBlockerReasonFast,
} from "../../sim/shared/fastCredentialRedactor";
import { sanitizeCompactCustomModelJsonFast as sanitizeCompactCustomModelJson } from "../tools/workbench/workbenchHandoffLite";
import { safeUrlConnector } from "./catalogConnector";
import { copyExternalLoad, safeWeightRevision } from "./catalogContext";
import { type DeployOverlayModelKey, matchDeployPresetModelKey } from "./presetModelMatcher";

export { type DeployOverlayModelKey, matchDeployPresetModelKey };

export const MAX_DEPLOY_OVERLAY_PARAM_CHARS = 4096;
export const MAX_DEPLOY_OVERLAY_RANKS = 4096;

export type DeployOverlayOomStatus = KvOomStatus | "headroom_overflow" | "headroom_risk";

export type Ascend3dHardwareModelId = "atlas-800t-a2" | "atlas-800i-a3" | "atlas-800-3000" | "ascend-950dt";

export interface HardwareModelMappingSpec {
  readonly cardId: AscendCalcCardId;
  readonly hardwareModel: Ascend3dHardwareModelId;
  readonly hardwareDisplayName: string;
  readonly cardShortName: string;
  readonly vendor: "ascend";
  readonly physicalSlotsPerNode: 4 | 8;
  readonly diesPerPhysicalSlot: 1 | 2;
  readonly ranksPerNode: 8 | 16;
  readonly rankHbmGiB: 24 | 32 | 64 | 119.21 | 128 | 144;
  readonly physicalSlotHbmGiB: 32 | 48 | 64 | 119.21 | 128 | 144;
  readonly partPrefix: "npu" | "card";
  readonly dieLabelPrefix: "Rank" | "Die" | "Chip";
  readonly displacedLowerSlots: readonly number[];
  readonly hasUpperCoolingManifold: boolean;
}

function defineCardSpec(
  cardId: AscendCalcCardId,
  spec: Pick<
    HardwareModelMappingSpec,
    "hardwareModel" | "hardwareDisplayName" | "cardShortName" | "rankHbmGiB"
  > &
    Partial<HardwareModelMappingSpec>,
): HardwareModelMappingSpec {
  return {
    cardId,
    vendor: "ascend",
    physicalSlotsPerNode: 8,
    diesPerPhysicalSlot: 1,
    ranksPerNode: 8,
    physicalSlotHbmGiB: spec.physicalSlotHbmGiB ?? (spec.rankHbmGiB === 24 ? 48 : spec.rankHbmGiB),
    partPrefix: "npu",
    dieLabelPrefix: "Rank",
    displacedLowerSlots: [],
    hasUpperCoolingManifold: false,
    ...spec,
  };
}

export const CARD_TO_3D_HARDWARE_MAP: Readonly<Record<AscendCalcCardId, HardwareModelMappingSpec>> = {
  "a2-64g": defineCardSpec("a2-64g", {
    hardwareModel: "atlas-800t-a2",
    hardwareDisplayName: "Atlas 800T A2",
    cardShortName: "Atlas A2 64G",
    rankHbmGiB: 64,
  }),
  "a2-32g": defineCardSpec("a2-32g", {
    hardwareModel: "atlas-800t-a2",
    hardwareDisplayName: "Atlas 800T A2 (910B4 32G 档)",
    cardShortName: "Atlas A2 32G",
    rankHbmGiB: 32,
  }),
  "a3-die64g": defineCardSpec("a3-die64g", {
    hardwareModel: "atlas-800i-a3",
    hardwareDisplayName: "Atlas 800I A3",
    cardShortName: "Atlas A3 64G/Die",
    diesPerPhysicalSlot: 2,
    ranksPerNode: 16,
    rankHbmGiB: 64,
    physicalSlotHbmGiB: 128,
    dieLabelPrefix: "Die",
    hasUpperCoolingManifold: true,
  }),
  "310p-24g": defineCardSpec("310p-24g", {
    hardwareModel: "atlas-800-3000",
    hardwareDisplayName: "Atlas 800 (型号 3000 · 300I Duo)",
    cardShortName: "Atlas 310P 24G",
    physicalSlotsPerNode: 4,
    diesPerPhysicalSlot: 2,
    rankHbmGiB: 24,
    physicalSlotHbmGiB: 48,
    partPrefix: "card",
    dieLabelPrefix: "Chip",
    displacedLowerSlots: [0, 2],
  }),
  "950pr-128g": defineCardSpec("950pr-128g", {
    hardwareModel: "ascend-950dt",
    hardwareDisplayName: "Ascend 950PR · analytical（借用 950DT 机箱）",
    cardShortName: "950PR · analytical",
    rankHbmGiB: 119.21,
    hasUpperCoolingManifold: true,
  }),
  "950dt-128g": defineCardSpec("950dt-128g", {
    hardwareModel: "ascend-950dt",
    hardwareDisplayName: "昇腾 950DT 架构节点",
    cardShortName: "Ascend 950DT 144G",
    rankHbmGiB: 144,
    hasUpperCoolingManifold: true,
  }),
};

export const DEPLOY_MODEL_DISPLAY_NAMES: Readonly<Record<DeployOverlayModelKey, string>> = {
  "qwen3-0.6b": "Qwen3-0.6B",
  "qwen3-8b": "Qwen3-8B",
  "qwen3-30b-a3b": "Qwen3-30B-A3B",
  "qwen3-32b": "Qwen3-32B",
  "deepseek-v3-mla": "DeepSeek-V3 MLA 样例",
  "deepseek-v4-1-flash": "DeepSeek-V4.1-Flash",
  "glm-5-3-flash": "GLM-5.3-Flash",
  "custom-dense": "自定义稠密模型",
  "custom-moe": "自定义 MoE 模型",
  "custom-mla": "自定义 MLA 模型",
  "custom-kda": "自定义线性注意力模型",
};

const PRESET_MODEL_KEYS = new Set<DeployOverlayModelKey>([
  "qwen3-0.6b",
  "qwen3-8b",
  "qwen3-30b-a3b",
  "qwen3-32b",
  "deepseek-v3-mla",
  "deepseek-v4-1-flash",
  "glm-5-3-flash",
]);

const LEGACY_WIRE_MODEL_KEY_REDIRECTS: Readonly<Record<string, DeployOverlayModelKey>> = Object.freeze({
  "qwen3-235b-a22b": "qwen3-30b-a3b",
  "hybrid-kda-gqa": "glm-5-3-flash",
  "csa2-sparse-mla": "glm-5-3-flash",
  "engram-conditional": "deepseek-v4-1-flash",
});

function parseWireModelKey(raw: unknown): DeployOverlayModelKey | null {
  if (typeof raw !== "string") return null;
  if (Object.hasOwn(LEGACY_WIRE_MODEL_KEY_REDIRECTS, raw)) {
    return LEGACY_WIRE_MODEL_KEY_REDIRECTS[raw]!;
  }
  return parseWireEnum(raw, ALLOWED_MODEL_KEYS);
}

const ALLOWED_MODEL_KEYS = new Set<DeployOverlayModelKey>(
  Object.keys(DEPLOY_MODEL_DISPLAY_NAMES) as DeployOverlayModelKey[],
);

const ALLOWED_CARD_IDS = new Set<AscendCalcCardId>(
  Object.keys(CARD_TO_3D_HARDWARE_MAP) as AscendCalcCardId[],
);

const ALLOWED_OOM_STATUSES = new Set<DeployOverlayOomStatus>([
  "fits",
  "tight_budget_oom_risk",
  "insufficient_for_single_max_len_seq",
  "weights_exceed_budget",
  "weights_plus_activation_exceed_budget",
  "non_kv_exceeds_budget",
  "headroom_overflow",
  "headroom_risk",
]);

export function isValidDeployParallelSize(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 1 && n <= 64;
}
const ALLOWED_PRECISIONS = new Set<WeightPrecision>(WEIGHT_PRECISION_IDS);
const ALLOWED_KV_DTYPES = new Set<KvCacheDtype>(KV_CACHE_DTYPES);
const ALLOWED_CUDAGRAPH_MODES = new Set<CudaGraphMode>([
  "NONE",
  "PIECEWISE",
  "FULL_DECODE_ONLY",
  "FULL",
  "FULL_AND_PIECEWISE",
]);

export type DeployOverlayPdGatewayPolicy = "round-robin-proxy" | "motor-kv-aware";

export interface HardwareDeployCalculatorRoundTrip {
  readonly subMode?: "static" | "reconcile" | undefined;
  readonly presetId?: string | undefined;
  readonly cliModelName?: string | undefined;
  readonly weightPrecision?: WeightPrecision | undefined;
  readonly activationDtype?: "bfloat16" | "float16" | undefined;
  readonly kvCacheDtype?: KvCacheDtype | undefined;
  readonly weightNzMode?: 0 | 1 | 2 | undefined;
  readonly dpLocal?: number | undefined;
  readonly pcp?: number | undefined;
  readonly dcp?: number | undefined;
  readonly enableSharedExpertDp?: boolean | undefined;
  readonly enableEplb?: boolean | undefined;
  readonly dynamicEplb?: boolean | undefined;
  readonly numRedundantExperts?: number | undefined;
  readonly enableMlapo?: boolean | undefined;
  readonly blockSize?: number | undefined;
  readonly numSpecTokens?: number | undefined;
  readonly speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  readonly maxModelLen?: number | undefined;
  readonly autoMaxModelLen?: "auto" | "-1" | undefined;
  readonly allowLongMaxModelLen?: boolean | undefined;
  readonly hcclBuffsizeMiB?: number | undefined;
  readonly maxNumBatchedTokens?: number | undefined;
  readonly maxNumSeqs?: number | undefined;
  readonly cudagraphMode?: CudaGraphMode | undefined;
  readonly enforceEager?: boolean | undefined;
  readonly maxCudagraphCaptureSize?: number | undefined;
  readonly useV2ModelRunner?: boolean | undefined;
  readonly pdGatewayPolicy?: DeployOverlayPdGatewayPolicy | undefined;
  readonly pdGatewayApiReplicas?: number | undefined;
  readonly payloadGiBps?: number | undefined;
  readonly totalDeviceGiB?: number | undefined;
  readonly weightRevision?: string | undefined;
  readonly includeVisionEncoder?: boolean | undefined;
  readonly rawConnector?: string | undefined;
  readonly exportBlockReasons?: readonly string[] | undefined;
  readonly prefillTokens?: number | undefined;
  readonly decodeBatchSize?: number | undefined;
  readonly decodeContextLen?: number | undefined;
  readonly version?: AscendTargetVersion | undefined;
}

export interface HardwareDeployOverlayPayload {
  readonly modelKey: DeployOverlayModelKey;
  readonly cardId: AscendCalcCardId;
  readonly tp: number;
  readonly pp: number;
  readonly dp: number;
  readonly ep: boolean;
  readonly totalRanks: number;
  readonly cardGiB: number;
  readonly u: number;
  readonly weightGiB: number;
  readonly kvGiB: number;
  readonly runtimeGiB: number;
  readonly oomStatus: DeployOverlayOomStatus;
  readonly headroomOverflow?: boolean | undefined;
  readonly headroomRisk?: boolean | undefined;
  readonly q1Blocked?: boolean | undefined;
  readonly visibleDevices?: readonly number[] | undefined;
  readonly calc?: HardwareDeployCalculatorRoundTrip | undefined;
}

export function getHardwareModelMapping(cardId: AscendCalcCardId): HardwareModelMappingSpec {
  return CARD_TO_3D_HARDWARE_MAP[cardId];
}

function roundGiB(v: number): number {
  return Number(Math.max(0, v).toFixed(3));
}

function encodeBase64UrlUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64UrlUtf8(encoded: string): string | null {
  const trimmed = encoded.trim();
  if (!trimmed || trimmed.length > MAX_DEPLOY_OVERLAY_PARAM_CHARS) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(trimmed) || trimmed.length % 4 === 1) return null;
  const padLen = (4 - (trimmed.length % 4)) % 4;
  const b64 = `${trimmed.replace(/-/g, "+").replace(/_/g, "/")}${"=".repeat(padLen)}`;
  try {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (decoded.includes("\0") || !decoded.trim()) return null;
    return decoded;
  } catch {
    return null;
  }
}

function decodeBase64UrlJsonObject(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  const decoded = decodeBase64UrlUtf8(raw);
  if (!decoded) return null;
  try {
    const parsed: unknown = JSON.parse(decoded);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function parseBoundedInt(v: unknown, min: number, max: number): number | null {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max ? v : null;
}

function parseBoundedFloat(
  v: unknown,
  min: number,
  max: number,
  digits: number,
  exclusiveMin = false,
): number | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v > max) return null;
  if (exclusiveMin ? v <= min : v < min) return null;
  return Number(v.toFixed(digits));
}

function parseBoundedGib(v: unknown): number | null {
  return parseBoundedFloat(v, 0, 4096, 3);
}

function parseWireBool(v: unknown): boolean | null {
  return v === 0 || v === 1 || typeof v === "boolean" ? Boolean(v) : null;
}

function parseOptionalWireBool(v: unknown, fallback: boolean): boolean | null {
  return v === undefined ? fallback : parseWireBool(v);
}

function parseWireEnum<T extends string>(v: unknown, allowed: ReadonlySet<T>): T | null {
  return typeof v === "string" && allowed.has(v as T) ? (v as T) : null;
}

function formatUtilizationParam(u: number): string {
  const fixed2 = Number(u.toFixed(2));
  return Math.abs(u - fixed2) < 1e-9 ? u.toFixed(2) : String(Number(u.toFixed(4)));
}

interface WireFieldCodec {
  readonly wireKey: string;
  readonly poolScoped?: true;
  readonly encode: (src: HardwareDeployCalculatorRoundTrip, wire: Record<string, unknown>) => void;
  readonly decode: (raw: unknown, out: Record<string, unknown>) => boolean;
}

const wireIntCodec = (
  wireKey: string,
  prop: keyof HardwareDeployCalculatorRoundTrip,
  min: number,
  max: number,
  opts?: {
    omitIf?: number;
    encodeMin?: number;
    encodeMax?: number;
    omitZero?: boolean;
    skipEncodeWhen?: (c: HardwareDeployCalculatorRoundTrip) => boolean;
    skipDecodeAssignWhen?: (out: Record<string, unknown>) => boolean;
    poolScoped?: true;
  },
): WireFieldCodec => ({
  wireKey,
  ...(opts?.poolScoped ? { poolScoped: true as const } : {}),
  encode(c, wire) {
    if (opts?.skipEncodeWhen?.(c)) return;
    const v = c[prop] as number | undefined;
    if (v === undefined) return;
    if (opts?.omitIf !== undefined && v === opts.omitIf) return;
    if (opts?.encodeMin !== undefined && v < opts.encodeMin) return;
    if (opts?.encodeMax !== undefined && v > opts.encodeMax) return;
    wire[wireKey] = Math.trunc(v);
  },
  decode(raw, out) {
    const n = parseBoundedInt(raw, min, max);
    if (n === null) return false;
    if ((!opts?.omitZero || n > 0) && !opts?.skipDecodeAssignWhen?.(out)) out[prop] = n;
    return true;
  },
});

const wireFlagCodec = (
  wireKey: string,
  prop: keyof HardwareDeployCalculatorRoundTrip,
  poolScoped?: true,
): WireFieldCodec => ({
  wireKey,
  ...(poolScoped ? { poolScoped: true as const } : {}),
  encode(c, wire) {
    if (c[prop]) wire[wireKey] = 1;
  },
  decode(raw, out) {
    const b = parseWireBool(raw);
    if (b === null) return false;
    if (b) out[prop] = true;
    return true;
  },
});

const wireEnumCodec = <T extends string>(
  wireKey: string,
  prop: keyof HardwareDeployCalculatorRoundTrip,
  allowed: ReadonlySet<T>,
  opts?: { omitIf?: T; encodeOnly?: T },
): WireFieldCodec => ({
  wireKey,
  encode(c, wire) {
    const v = c[prop] as T | undefined;
    if (!v) return;
    if (opts?.encodeOnly !== undefined && v !== opts.encodeOnly) return;
    if (opts?.omitIf !== undefined && v === opts.omitIf) return;
    wire[wireKey] = v;
  },
  decode(raw, out) {
    const v = parseWireEnum(raw, allowed);
    if (!v) return false;
    out[prop] = v;
    return true;
  },
});

const ALLOWED_SUB_MODES = new Set<"static" | "reconcile">(["static", "reconcile"]);
const ALLOWED_AUTO_MAX_LENS = new Set<"auto" | "-1">(["auto", "-1"]);
const ALLOWED_PD_GATEWAY_POLICIES = new Set<DeployOverlayPdGatewayPolicy>([
  "round-robin-proxy",
  "motor-kv-aware",
]);
const SAFE_PRESET_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const SAFE_RAW_CONNECTOR_RE = /^[A-Za-z0-9._-]{1,64}$/;

function sanitizeExportBlockReasons(raw: unknown): readonly string[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 8) return null;
  const cleaned: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return null;
    const stripped = sanitizeDiagnosticBlockerReasonFast(item, 240);
    if (!stripped) return null;
    if (!cleaned.includes(stripped)) cleaned.push(stripped);
  }
  return cleaned.length > 0 ? cleaned : null;
}

const CALC_WIRE_CODECS: readonly WireFieldCodec[] = [
  wireEnumCodec("sm", "subMode", ALLOWED_SUB_MODES, { encodeOnly: "reconcile" }),
  {
    wireKey: "pid",
    encode: (c, w) => {
      const s = c.presetId?.trim();
      if (s && SAFE_PRESET_ID_RE.test(s)) w.pid = s;
    },
    decode: (raw, out) => {
      if (typeof raw !== "string") return false;
      const s = raw.trim();
      if (!SAFE_PRESET_ID_RE.test(s)) return false;
      const redirected = resolveLegacyPresetRedirect(s, "workbench");
      out.presetId = redirected ? redirected.targetId : s;
      return true;
    },
  },
  {
    wireKey: "mn",
    encode: (c, w) => {
      const s = c.cliModelName ? sanitizeCliModelName(c.cliModelName) : undefined;
      if (s) w.mn = s;
    },
    decode: (raw, out) => {
      const s = sanitizeCliModelName(raw);
      if (!s) return false;
      out.cliModelName = s;
      return true;
    },
  },
  wireEnumCodec("pr", "weightPrecision", ALLOWED_PRECISIONS),
  {
    wireKey: "dt",
    encode: (c, w) => {
      if (c.activationDtype === "float16") w.dt = "fp16";
      else if (c.activationDtype === "bfloat16") w.dt = "bf16";
    },
    decode: (raw, out) => {
      if (raw === "fp16" || raw === "float16") out.activationDtype = "float16";
      else if (raw === "bf16" || raw === "bfloat16") out.activationDtype = "bfloat16";
      else return false;
      return true;
    },
  },
  wireEnumCodec("kd", "kvCacheDtype", ALLOWED_KV_DTYPES, { omitIf: "auto" }),
  {
    wireKey: "nz",
    encode: (c, w) => {
      if (c.weightNzMode !== undefined && c.weightNzMode !== 1) w.nz = c.weightNzMode;
    },
    decode: (raw, out) => {
      if (raw !== 0 && raw !== 1 && raw !== 2) return false;
      out.weightNzMode = raw;
      return true;
    },
  },
  wireIntCodec("dl", "dpLocal", 1, 64, { poolScoped: true }),
  wireIntCodec("pcp", "pcp", 1, 64, { omitIf: 1, poolScoped: true }),
  wireIntCodec("dcp", "dcp", 1, 64, { omitIf: 1, poolScoped: true }),
  wireFlagCodec("sd", "enableSharedExpertDp", true),
  wireFlagCodec("eb", "enableEplb", true),
  wireFlagCodec("de", "dynamicEplb"),
  wireIntCodec("re", "numRedundantExperts", 0, 4096, { encodeMin: 1, omitZero: true, poolScoped: true }),
  {
    wireKey: "mo",
    encode: (c, w) => {
      if (c.enableMlapo !== undefined) w.mo = c.enableMlapo ? 1 : 0;
    },
    decode: (raw, out) => {
      const b = parseWireBool(raw);
      if (b === null) return false;
      out.enableMlapo = b;
      return true;
    },
  },
  wireIntCodec("bs", "blockSize", 16, 1024),
  wireIntCodec("st", "numSpecTokens", 0, 64, { encodeMin: 0 }),
  {
    wireKey: "sc",
    encode: (c, w) => {
      if (
        c.numSpecTokens === 0 ||
        !c.speculativeConfig ||
        hasSpeculativeConfigCredential(c.speculativeConfig)
      )
        return;
      const sc = sanitizeSpeculativeConfigRecord(c.speculativeConfig);
      if (sc && !hasSpeculativeConfigCredential(sc)) w.sc = sc;
    },
    decode: (raw, out) => {
      if (hasSpeculativeConfigCredential(raw)) return false;
      const sc = sanitizeSpeculativeConfigRecord(raw);
      if (!sc || hasSpeculativeConfigCredential(sc)) return false;
      if (out.numSpecTokens !== 0) out.speculativeConfig = sc;
      return true;
    },
  },
  wireEnumCodec("aml", "autoMaxModelLen", ALLOWED_AUTO_MAX_LENS),
  wireIntCodec("ml", "maxModelLen", 1, 1_048_576, {
    skipEncodeWhen: (c) => c.autoMaxModelLen === "auto" || c.autoMaxModelLen === "-1",
    skipDecodeAssignWhen: (out) => Boolean(out.autoMaxModelLen),
  }),
  wireFlagCodec("al", "allowLongMaxModelLen"),
  wireIntCodec("hb", "hcclBuffsizeMiB", 1, 65_536, { encodeMin: 1, encodeMax: 65_536 }),
  wireIntCodec("bt", "maxNumBatchedTokens", 1, 1_048_576, { omitIf: 2048 }),
  wireIntCodec("ms", "maxNumSeqs", 1, 65_536, { omitIf: 256 }),
  wireEnumCodec("cm", "cudagraphMode", ALLOWED_CUDAGRAPH_MODES, { omitIf: "PIECEWISE" }),
  wireFlagCodec("ee", "enforceEager"),
  wireIntCodec("gm", "maxCudagraphCaptureSize", 1, 1_048_576),
  {
    wireKey: "v2",
    encode: (c, w) => {
      if (c.useV2ModelRunner !== undefined) w.v2 = c.useV2ModelRunner ? 1 : 0;
    },
    decode: (raw, out) => {
      const b = parseWireBool(raw);
      if (b === null) return false;
      out.useV2ModelRunner = b;
      return true;
    },
  },
  wireEnumCodec("gp", "pdGatewayPolicy", ALLOWED_PD_GATEWAY_POLICIES),
  wireIntCodec("gr", "pdGatewayApiReplicas", 1, 256, { omitIf: 1 }),
  {
    wireKey: "pb",
    encode: (c, w) => {
      if (
        typeof c.payloadGiBps === "number" &&
        Number.isFinite(c.payloadGiBps) &&
        c.payloadGiBps > 0 &&
        c.payloadGiBps <= 4096 &&
        c.payloadGiBps !== 20
      ) {
        w.pb = Number(c.payloadGiBps.toFixed(3));
      }
    },
    decode: (raw, out) => {
      const n = parseBoundedFloat(raw, 0, 4096, 3, true);
      if (n === null) return false;
      out.payloadGiBps = n;
      return true;
    },
  },
  {
    wireKey: "vg",
    poolScoped: true,
    encode: (c, w) => {
      if (typeof c.totalDeviceGiB === "number" && Number.isFinite(c.totalDeviceGiB) && c.totalDeviceGiB > 0) {
        w.vg = Number(c.totalDeviceGiB.toFixed(4));
      }
    },
    decode: (raw, out) => {
      const n = parseBoundedFloat(raw, 0, 1024, 4, true);
      if (n === null) return false;
      out.totalDeviceGiB = n;
      return true;
    },
  },
  {
    wireKey: "wr",
    encode: (c, w) => {
      const s = safeWeightRevision(c.weightRevision);
      if (s !== undefined) w.wr = s;
    },
    decode: (raw, out) => {
      if (typeof raw !== "string") return false;
      const s = safeWeightRevision(raw);
      if (s === undefined) return false;
      out.weightRevision = s;
      return true;
    },
  },
  wireFlagCodec("vit", "includeVisionEncoder"),
  {
    wireKey: "rc",
    encode: (c, w) => {
      const s = c.rawConnector?.trim();
      if (!s) return;
      const safe = safeUrlConnector(s);
      if (SAFE_RAW_CONNECTOR_RE.test(safe)) w.rc = safe;
    },
    decode: (raw, out) => {
      if (typeof raw !== "string") return false;
      const s = raw.trim();
      if (!s || s.length > 128) return false;
      const safe = safeUrlConnector(s);
      if (!SAFE_RAW_CONNECTOR_RE.test(safe)) return false;
      out.rawConnector = safe;
      return true;
    },
  },
  {
    wireKey: "ebr",
    encode: (c, w) => {
      const cleaned = sanitizeExportBlockReasons(c.exportBlockReasons);
      if (cleaned) w.ebr = cleaned;
    },
    decode: (raw, out) => {
      const cleaned = sanitizeExportBlockReasons(raw);
      if (!cleaned) return false;
      out.exportBlockReasons = cleaned;
      return true;
    },
  },
  wireIntCodec("pf", "prefillTokens", 1, 1_048_576, { omitIf: 512 }),
  wireIntCodec("db", "decodeBatchSize", 1, 65_536, { omitIf: 16 }),
  wireIntCodec("dc", "decodeContextLen", 1, 1_048_576, { omitIf: 4096 }),
  {
    wireKey: "vr",
    encode: (c, w) => {
      if (c.version) w.vr = c.version;
    },
    decode: (raw, out) => {
      const norm = normalizeAscendTargetVersionInput(raw, { source: "hardware-overlay" });
      if (!norm.ok) return false;
      out.version = norm.effectiveVersion;
      return true;
    },
  },
];

function encodeCalcRoundTripWire(
  c: HardwareDeployCalculatorRoundTrip,
  target: Record<string, unknown> = {},
): Record<string, unknown> {
  for (const codec of CALC_WIRE_CODECS) codec.encode(c, target);
  return target;
}

function decodeCalcWireFields(
  obj: Record<string, unknown>,
  out: Record<string, unknown>,
  skipPoolScoped: boolean,
): boolean {
  for (const codec of CALC_WIRE_CODECS) {
    if (skipPoolScoped && codec.poolScoped) continue;
    const raw = obj[codec.wireKey];
    if (raw !== undefined && !codec.decode(raw, out)) return false;
  }
  return true;
}

interface CorePoolFields {
  readonly cardId: AscendCalcCardId;
  readonly tp: number;
  readonly pp: number;
  readonly dp: number;
  readonly pcp: number;
  readonly dcp: number;
  readonly ep: boolean;
  readonly dpLocal?: number | undefined;
  readonly enableSharedExpertDp?: boolean | undefined;
  readonly enableEplb?: boolean | undefined;
  readonly numRedundantExperts?: number | undefined;
  readonly maxModelLen?: number | undefined;
  readonly maxNumBatchedTokens?: number | undefined;
  readonly maxNumSeqs?: number | undefined;
  readonly totalRanks: number;
  readonly cardGiB: number;
  readonly u: number;
  readonly weightGiB: number;
  readonly kvGiB: number;
  readonly runtimeGiB: number;
  readonly oomStatus: DeployOverlayOomStatus;
  readonly headroomOverflow: boolean;
  readonly headroomRisk: boolean;
  readonly q1Blocked: boolean;
  readonly visibleDevices?: number[] | undefined;
}

function encodeCorePoolWire(
  pool: Pick<
    CorePoolFields,
    | "cardId"
    | "tp"
    | "pp"
    | "dp"
    | "ep"
    | "totalRanks"
    | "cardGiB"
    | "u"
    | "weightGiB"
    | "kvGiB"
    | "runtimeGiB"
    | "oomStatus"
  > & {
    readonly headroomOverflow?: boolean | undefined;
    readonly headroomRisk?: boolean | undefined;
    readonly q1Blocked?: boolean | undefined;
    readonly visibleDevices?: readonly number[] | undefined;
  },
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...extra,
    c: pool.cardId,
    tp: pool.tp,
    pp: pool.pp,
    dp: pool.dp,
    ep: pool.ep ? 1 : 0,
    r: pool.totalRanks,
    cg: pool.cardGiB,
    u: Number(pool.u.toFixed(4)),
    w: roundGiB(pool.weightGiB),
    kv: roundGiB(pool.kvGiB),
    rt: roundGiB(pool.runtimeGiB),
    oom: pool.oomStatus,
    ...(pool.headroomOverflow ? { ho: 1 } : {}),
    ...(pool.headroomRisk ? { hr: 1 } : {}),
    ...(pool.q1Blocked ? { qb: 1 } : {}),
    ...(pool.visibleDevices && pool.visibleDevices.length > 0 ? { vd: [...pool.visibleDevices] } : {}),
  };
}

function parseCorePoolWire(obj: Record<string, unknown>): CorePoolFields | null {
  const cardId = parseWireEnum(obj.c, ALLOWED_CARD_IDS);
  if (!cardId) return null;
  const cardSpec = CARD_TO_3D_HARDWARE_MAP[cardId];

  const tp = isValidDeployParallelSize(obj.tp) ? obj.tp : null;
  const pp = isValidDeployParallelSize(obj.pp) ? obj.pp : null;
  const dp = isValidDeployParallelSize(obj.dp) ? obj.dp : null;
  if (tp === null || pp === null || dp === null) return null;

  const pcp = obj.pcp === undefined ? 1 : isValidDeployParallelSize(obj.pcp) ? obj.pcp : null;
  const dcp = obj.dcp === undefined ? 1 : isValidDeployParallelSize(obj.dcp) ? obj.dcp : null;
  const ep = parseWireBool(obj.ep);
  if (pcp === null || dcp === null || ep === null) return null;

  const totalRanks = parseBoundedInt(obj.r, 1, MAX_DEPLOY_OVERLAY_RANKS);
  if (totalRanks === null || totalRanks !== tp * pp * dp * pcp) return null;

  const isLegacy950CardGiB = cardSpec.cardId === "950dt-128g" && obj.cg === 128;
  if (obj.cg !== cardSpec.rankHbmGiB && !isLegacy950CardGiB) return null;

  const u = parseBoundedFloat(obj.u, 0.1, 0.99, 4);
  if (u === null) return null;

  const weightGiB = parseBoundedGib(obj.w);
  const kvGiB = parseBoundedGib(obj.kv);
  const runtimeGiB = parseBoundedGib(obj.rt);
  const oomStatus = parseWireEnum(obj.oom, ALLOWED_OOM_STATUSES);
  if (weightGiB === null || kvGiB === null || runtimeGiB === null || !oomStatus) return null;

  const headroomOverflow = parseOptionalWireBool(obj.ho, false);
  const headroomRisk = parseOptionalWireBool(obj.hr, oomStatus === "headroom_risk");
  const q1Blocked = parseOptionalWireBool(obj.qb, false);
  const enableSharedExpertDp = parseOptionalWireBool(obj.sd, false);
  const enableEplb = parseOptionalWireBool(obj.eb, false);
  if (
    headroomOverflow === null ||
    headroomRisk === null ||
    q1Blocked === null ||
    enableSharedExpertDp === null ||
    enableEplb === null
  ) {
    return null;
  }

  let dpLocal: number | undefined;
  if (obj.dl !== undefined) {
    const dl = parseBoundedInt(obj.dl, 1, dp);
    if (dl === null || dp % dl !== 0 || dl * tp * pp * pcp > cardSpec.ranksPerNode) return null;
    dpLocal = dl;
  }
  let numRedundantExperts: number | undefined;
  if (obj.re !== undefined) {
    const re = parseBoundedInt(obj.re, 0, 4096);
    if (re === null) return null;
    if (re > 0) numRedundantExperts = re;
  }

  let visibleDevices: number[] | undefined;
  if (obj.vd !== undefined) {
    if (!Array.isArray(obj.vd) || obj.vd.length === 0 || obj.vd.length > cardSpec.ranksPerNode) return null;
    const parsedVd: number[] = [];
    const seenVd = new Set<number>();
    for (const item of obj.vd) {
      const devId = parseBoundedInt(item, 0, cardSpec.ranksPerNode - 1);
      if (devId === null || seenVd.has(devId)) return null;
      seenVd.add(devId);
      parsedVd.push(devId);
    }
    visibleDevices = parsedVd;
  }

  return {
    cardId,
    tp,
    pp,
    dp,
    pcp,
    dcp,
    ep,
    ...(dpLocal !== undefined ? { dpLocal } : {}),
    ...(enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
    ...(enableEplb ? { enableEplb: true } : {}),
    ...(numRedundantExperts !== undefined ? { numRedundantExperts } : {}),
    totalRanks,
    cardGiB: isLegacy950CardGiB ? 128 : cardSpec.rankHbmGiB,
    u,
    weightGiB,
    kvGiB,
    runtimeGiB,
    oomStatus,
    headroomOverflow,
    headroomRisk,
    q1Blocked,
    ...(visibleDevices ? { visibleDevices } : {}),
  };
}

export function encodeHardwareDeployOverlay(payload: HardwareDeployOverlayPayload): string {
  const wire = encodeCorePoolWire(payload, { v: 1, m: payload.modelKey });
  if (payload.calc) encodeCalcRoundTripWire(payload.calc, wire);
  return encodeBase64UrlUtf8(JSON.stringify(wire));
}

function buildLegacyOverlayFromPool(
  modelKey: DeployOverlayModelKey,
  pool: Pick<
    CorePoolFields,
    | "cardId"
    | "tp"
    | "pp"
    | "dp"
    | "ep"
    | "totalRanks"
    | "cardGiB"
    | "u"
    | "weightGiB"
    | "kvGiB"
    | "runtimeGiB"
    | "oomStatus"
  > & {
    readonly headroomOverflow?: boolean | undefined;
    readonly headroomRisk?: boolean | undefined;
    readonly q1Blocked?: boolean | undefined;
    readonly visibleDevices?: readonly number[] | undefined;
  },
  calc: Record<string, unknown>,
): HardwareDeployOverlayPayload {
  return {
    modelKey,
    cardId: pool.cardId,
    tp: pool.tp,
    pp: pool.pp,
    dp: pool.dp,
    ep: pool.ep,
    totalRanks: pool.totalRanks,
    cardGiB: pool.cardGiB,
    u: pool.u,
    weightGiB: pool.weightGiB,
    kvGiB: pool.kvGiB,
    runtimeGiB: pool.runtimeGiB,
    oomStatus: pool.oomStatus,
    ...(pool.headroomOverflow ? { headroomOverflow: true } : {}),
    ...(pool.headroomRisk ? { headroomRisk: true } : {}),
    ...(pool.q1Blocked ? { q1Blocked: true } : {}),
    ...(pool.visibleDevices ? { visibleDevices: pool.visibleDevices } : {}),
    ...(Object.keys(calc).length > 0 ? { calc: calc as HardwareDeployCalculatorRoundTrip } : {}),
  };
}

export function parseHardwareDeployOverlay(
  raw: string | null | undefined,
): HardwareDeployOverlayPayload | null {
  const obj = decodeBase64UrlJsonObject(raw);
  if (!obj || obj.v !== 1) return null;

  const wireModelRedirected =
    typeof obj.m === "string" && Object.hasOwn(LEGACY_WIRE_MODEL_KEY_REDIRECTS, obj.m);
  const modelKey = parseWireModelKey(obj.m);
  if (!modelKey) return null;

  const pool = parseCorePoolWire(obj);
  if (!pool) return null;

  const calc: Record<string, unknown> = {
    ...(pool.dpLocal !== undefined ? { dpLocal: pool.dpLocal } : {}),
    ...(pool.pcp !== 1 ? { pcp: pool.pcp } : {}),
    ...(pool.dcp !== 1 ? { dcp: pool.dcp } : {}),
    ...(pool.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
    ...(pool.enableEplb ? { enableEplb: true } : {}),
    ...(pool.numRedundantExperts !== undefined ? { numRedundantExperts: pool.numRedundantExperts } : {}),
  };
  if (!decodeCalcWireFields(obj, calc, true)) return null;
  const pidRedirected =
    typeof obj.pid === "string" && Boolean(resolveLegacyPresetRedirect(obj.pid, "workbench"));
  if (wireModelRedirected || pidRedirected) {
    delete calc.weightRevision;
    delete calc.cliModelName;
  }
  return buildLegacyOverlayFromPool(modelKey, pool, calc);
}

export interface HardwareRankDieSlot {
  readonly rankIndex: number;
  readonly dieIndex: 0 | 1;
  readonly active: boolean;
  readonly tpGroup: number;
  readonly ppStage: number;
  readonly dpReplica: number;
}

export interface HardwarePhysicalSlotLayout {
  readonly slotIndex: number;
  readonly partSuffix: string;
  readonly active: boolean;
  readonly displacedOutwardX: -1 | 0 | 1;
  readonly dies: readonly HardwareRankDieSlot[];
}

export interface HardwareInterconnectArc {
  readonly fromRank: number;
  readonly toRank: number;
  readonly kind: "tp" | "pcp" | "pp" | "ep" | "dp";
}

export function computeHardwareInterconnectArcs(params: {
  readonly localActiveRanks: number;
  readonly tp: number;
  readonly pcp: number;
  readonly pp: number;
  readonly dp: number;
  readonly ep: boolean;
}): HardwareInterconnectArc[] {
  const { localActiveRanks, tp, pcp, pp, dp, ep } = params;
  const innerGroupSize = tp * pcp;
  const replicaStride = innerGroupSize * pp;
  const arcs: HardwareInterconnectArc[] = [];
  if (tp > 1) {
    for (let r = 0; r + 1 < localActiveRanks; r += 1) {
      if (Math.floor(r / tp) === Math.floor((r + 1) / tp)) {
        arcs.push({ fromRank: r, toRank: r + 1, kind: "tp" });
      }
    }
  }
  if (pcp > 1) {
    for (let r = 0; r + tp < localActiveRanks; r += 1) {
      if (Math.floor(r / innerGroupSize) === Math.floor((r + tp) / innerGroupSize)) {
        arcs.push({ fromRank: r, toRank: r + tp, kind: "pcp" });
      }
    }
  }
  if (pp > 1) {
    for (let r = 0; r + innerGroupSize < localActiveRanks; r += innerGroupSize) {
      if (
        r % innerGroupSize === 0 &&
        Math.floor(r / replicaStride) === Math.floor((r + innerGroupSize) / replicaStride)
      ) {
        arcs.push({ fromRank: r, toRank: r + innerGroupSize, kind: "pp" });
      }
    }
  }
  if (dp > 1) {
    const dpKind = ep ? "ep" : "dp";
    for (let r = 0; r + replicaStride < localActiveRanks; r += replicaStride) {
      if (r % replicaStride === 0) {
        arcs.push({ fromRank: r, toRank: r + replicaStride, kind: dpKind });
      }
    }
  }
  return arcs;
}

export interface HardwareNodeSlotLayout {
  readonly mapping: HardwareModelMappingSpec;
  readonly totalRanks: number;
  readonly ranksPerNode: number;
  readonly nodeCount: number;
  readonly isMultiNode: boolean;
  readonly localActiveRanks: number;
  readonly activePhysicalSlotCount: number;
  readonly slots: readonly HardwarePhysicalSlotLayout[];
  readonly arcs: readonly HardwareInterconnectArc[];
}

export function computeHardwareNodeSlotLayout(payload: HardwareDeployOverlayPayload): HardwareNodeSlotLayout {
  const mapping = CARD_TO_3D_HARDWARE_MAP[payload.cardId];
  const pcp = payload.calc?.pcp ?? 1;
  const ranksPerNode =
    payload.calc?.dpLocal !== undefined
      ? Math.min(mapping.ranksPerNode, payload.calc.dpLocal * payload.tp * payload.pp * pcp)
      : mapping.ranksPerNode;
  const nodeCount = Math.max(1, Math.ceil(payload.totalRanks / ranksPerNode));
  const isMultiNode = payload.totalRanks > ranksPerNode;
  const localActiveRanks = Math.min(payload.totalRanks, ranksPerNode);
  const deviceToRank = new Map<number, number>();
  if (payload.visibleDevices && payload.visibleDevices.length >= localActiveRanks) {
    for (let r = 0; r < localActiveRanks; r += 1) {
      const dev = payload.visibleDevices[r];
      if (dev !== undefined && dev >= 0 && dev < mapping.ranksPerNode && !deviceToRank.has(dev)) {
        deviceToRank.set(dev, r);
      }
    }
    if (deviceToRank.size !== localActiveRanks) {
      deviceToRank.clear();
    }
  }

  const slots: HardwarePhysicalSlotLayout[] = [];
  let activePhysicalSlotCount = 0;

  for (let slotIndex = 0; slotIndex < mapping.physicalSlotsPerNode; slotIndex += 1) {
    const dies: HardwareRankDieSlot[] = [];
    for (let d = 0; d < mapping.diesPerPhysicalSlot; d += 1) {
      const physUnitIdx = slotIndex * mapping.diesPerPhysicalSlot + d;
      const mappedRank = deviceToRank.size > 0 ? deviceToRank.get(physUnitIdx) : undefined;
      const active = deviceToRank.size > 0 ? mappedRank !== undefined : physUnitIdx < localActiveRanks;
      const rankIndex = mappedRank ?? physUnitIdx;
      const tpGroup = Math.floor(rankIndex / payload.tp);
      const { pp: ppStage, dp: dpReplica } = parallelCoordinates(rankIndex, payload.tp, payload.pp, pcp);
      dies.push({
        rankIndex,
        dieIndex: d === 1 ? 1 : 0,
        active,
        tpGroup,
        ppStage,
        dpReplica,
      });
    }
    const slotActive = dies.some((item) => item.active);
    if (slotActive) activePhysicalSlotCount += 1;
    const isDisplaced = mapping.displacedLowerSlots.includes(slotIndex);
    const displacedOutwardX: -1 | 0 | 1 = isDisplaced ? (slotIndex === 0 ? -1 : 1) : 0;
    slots.push({
      slotIndex,
      partSuffix: `${mapping.partPrefix}${slotIndex}`,
      active: slotActive,
      displacedOutwardX,
      dies,
    });
  }

  const arcs = computeHardwareInterconnectArcs({
    localActiveRanks,
    tp: payload.tp,
    pcp,
    pp: payload.pp,
    dp: payload.dp,
    ep: payload.ep,
  });

  return {
    mapping,
    totalRanks: payload.totalRanks,
    ranksPerNode,
    nodeCount,
    isMultiNode,
    localActiveRanks,
    activePhysicalSlotCount,
    slots,
    arcs,
  };
}

const SAFE_WIKI_SLUG_RE = /^[a-z0-9][a-z0-9-_]{0,127}$/i;
const UNSAFE_ANCHOR_RE = /[\r\n\0/\\]/;
const MAX_CUSTOM_MODEL_SHARE_CHARS = 4096;

export function sanitizeCompactCustomModelParam(raw: string | null | undefined): string | null {
  return sanitizeCompactCustomModelJson(raw, MAX_CUSTOM_MODEL_SHARE_CHARS);
}

export function canRestoreDeployModelOnReturn(
  payload: HardwareDeployOverlayPayload,
  preserveParams?: URLSearchParams,
): boolean {
  if (payload.calc?.presetId && SAFE_PRESET_ID_RE.test(payload.calc.presetId)) return true;
  if (PRESET_MODEL_KEYS.has(payload.modelKey)) return true;
  return sanitizeCompactCustomModelParam(preserveParams?.get("customModel")) !== null;
}

function copySafeWikiContext(target: URLSearchParams, source?: URLSearchParams): void {
  if (!source) return;
  const fromPage = source.get("fromPage")?.trim();
  if (fromPage && SAFE_WIKI_SLUG_RE.test(fromPage)) {
    target.set("fromPage", fromPage);
  }
  const fromAnchor = source.get("fromAnchor")?.trim().replace(/^#+/, "");
  if (fromAnchor && !UNSAFE_ANCHOR_RE.test(fromAnchor)) {
    target.set("fromAnchor", fromAnchor);
  }
}

function assembleHardwareDeployHref(opts: {
  modelKey: DeployOverlayModelKey;
  hardwareModel: Ascend3dHardwareModelId;
  level: string;
  encoded: string;
  preserveParams?: URLSearchParams | undefined;
  customModelCompact?: string | null | undefined;
  rank?: number | undefined;
  node?: number | undefined;
}): string {
  const next = new URLSearchParams();
  next.set("vendor", "ascend");
  next.set("model", opts.hardwareModel);
  next.set("level", opts.level);
  next.set("deploy", opts.encoded);
  if (opts.rank !== undefined) next.set("rank", String(opts.rank));
  if (opts.node !== undefined) next.set("node", String(opts.node));
  if (!PRESET_MODEL_KEYS.has(opts.modelKey)) {
    const safeCustom = sanitizeCompactCustomModelParam(
      opts.customModelCompact ?? opts.preserveParams?.get("customModel"),
    );
    if (safeCustom) next.set("customModel", safeCustom);
  }
  const wbCfg = opts.preserveParams?.get("wb.cfg")?.trim();
  const isImportedSession = opts.preserveParams?.get("wb.source")?.trim() === "imported";
  if (!isImportedSession && wbCfg && wbCfg.length <= 3200 && opts.preserveParams?.get("wb.v") === "25") {
    const studioQ = new URLSearchParams();
    for (const k of [
      "wb.v",
      "wb.cfg",
      "wb.side",
      "wb.exp",
      "wb.align",
      "wb.consent",
      "wb.surface",
      "stage",
      "preset",
    ]) {
      const val = opts.preserveParams.get(k);
      if (val !== null && val !== "") studioQ.set(k, val);
    }
    const studioStr = studioQ.toString();
    if (studioStr.length > 0 && studioStr.length <= 3800) {
      next.set("studio", studioStr);
    }
  }
  copySafeWikiContext(next, opts.preserveParams);
  copyExternalLoad(next, opts.preserveParams);
  return `#/hardware?${next.toString()}`;
}

export function buildHardwareDeployHref(
  payload: HardwareDeployOverlayPayload,
  preserveParams?: URLSearchParams,
  customModelCompact?: string | null,
): string {
  return assembleHardwareDeployHref({
    modelKey: payload.modelKey,
    hardwareModel: CARD_TO_3D_HARDWARE_MAP[payload.cardId].hardwareModel,
    level: "2",
    encoded: encodeHardwareDeployOverlay(payload),
    preserveParams,
    customModelCompact,
  });
}

const RETURN_QUERY_STR_FIELDS: readonly (readonly [
  keyof HardwareDeployCalculatorRoundTrip,
  string,
  ((v: unknown) => boolean)?,
])[] = [
  ["weightPrecision", "precision"],
  ["kvCacheDtype", "kv"],
  ["weightNzMode", "nz"],
  ["blockSize", "bs"],
  ["numSpecTokens", "specTokens", (v) => typeof v === "number" && v >= 0],
];

const RETURN_QUERY_TAIL_FIELDS: readonly (readonly [
  keyof HardwareDeployCalculatorRoundTrip,
  string,
  ((v: unknown) => boolean)?,
])[] = [
  ["hcclBuffsizeMiB", "hcclBuff", (v) => typeof v === "number" && v >= 1 && v <= 65_536],
  ["maxNumBatchedTokens", "batchTokens"],
  ["maxNumSeqs", "maxSeqs"],
  ["prefillTokens", "prefill"],
  ["decodeBatchSize", "decodeBatch"],
  ["decodeContextLen", "decodeCtx"],
  ["version", "version"],
];

function applyReturnQueryFields(
  c: HardwareDeployCalculatorRoundTrip | undefined,
  fields: typeof RETURN_QUERY_STR_FIELDS,
  next: URLSearchParams,
): void {
  if (!c) return;
  for (const [prop, key, pred] of fields) {
    const val = c[prop];
    if (val === undefined) continue;
    if (pred && !pred(val)) continue;
    next.set(key, String(val));
  }
}

export function buildCalculatorReturnToFromDeploy(
  payload: HardwareDeployOverlayPayload,
  preserveParams?: URLSearchParams,
): string {
  const next = new URLSearchParams();
  copySafeWikiContext(next, preserveParams);
  copyExternalLoad(next, preserveParams);
  const c = payload.calc;
  const safePresetId = c?.presetId && SAFE_PRESET_ID_RE.test(c.presetId) ? c.presetId : undefined;
  if (safePresetId) {
    next.set("preset", safePresetId);
  } else if (PRESET_MODEL_KEYS.has(payload.modelKey)) {
    next.set("preset", payload.modelKey);
  } else {
    const safeCustom = sanitizeCompactCustomModelParam(preserveParams?.get("customModel"));
    if (safeCustom) next.set("customModel", safeCustom);
  }
  const safeMn = c?.cliModelName ? sanitizeCliModelName(c.cliModelName) : undefined;
  if (safeMn) next.set("modelName", safeMn);
  next.set("card", payload.cardId);
  if (payload.visibleDevices?.length) next.set("visibleDevices", payload.visibleDevices.join(","));
  if (c?.weightPrecision) next.set("precision", c.weightPrecision);
  if (c?.activationDtype === "float16") next.set("actDtype", "fp16");
  else if (c?.activationDtype === "bfloat16") next.set("actDtype", "bf16");
  applyReturnQueryFields(c, RETURN_QUERY_STR_FIELDS.slice(1), next);
  const sc =
    c?.numSpecTokens !== 0 && c?.speculativeConfig && !hasSpeculativeConfigCredential(c.speculativeConfig)
      ? sanitizeSpeculativeConfigRecord(c.speculativeConfig)
      : undefined;
  if (sc && !hasSpeculativeConfigCredential(sc)) {
    next.set("specConfig", JSON.stringify(sc));
  }
  next.set("tp", String(payload.tp));
  next.set("pp", String(payload.pp));
  next.set("dp", String(payload.dp));
  if (c?.dpLocal !== undefined) next.set("dpLocal", String(c.dpLocal));
  if (c?.pcp && c.pcp !== 1) next.set("pcp", String(c.pcp));
  if (c?.dcp && c.dcp !== 1) next.set("dcp", String(c.dcp));
  next.set("ep", payload.ep ? "1" : "0");
  if (c?.enableSharedExpertDp) next.set("sharedExpertDp", "1");
  if (c?.enableEplb) next.set("eplb", "1");
  if (c?.dynamicEplb) next.set("dynamic", "1");
  if (c?.numRedundantExperts !== undefined && c.numRedundantExperts > 0) {
    next.set("redundantExperts", String(c.numRedundantExperts));
  }
  if (c?.enableMlapo !== undefined) next.set("mlapo", c.enableMlapo ? "1" : "0");
  next.set("u", formatUtilizationParam(payload.u));
  if (c?.autoMaxModelLen === "auto" || c?.autoMaxModelLen === "-1") next.set("maxLen", c.autoMaxModelLen);
  else if (c?.maxModelLen !== undefined) next.set("maxLen", String(c.maxModelLen));
  if (c?.allowLongMaxModelLen) next.set("allowLongLen", "1");
  applyReturnQueryFields(c, RETURN_QUERY_TAIL_FIELDS.slice(0, 3), next);
  if (c?.cudagraphMode) {
    next.set("cudagraph", c.cudagraphMode);
    if (c.cudagraphMode === "NONE") next.set("eager", "1");
  } else if (c?.enforceEager) {
    next.set("eager", "1");
  }
  if (c?.maxCudagraphCaptureSize !== undefined) {
    next.set("graphMax", String(c.maxCudagraphCaptureSize));
  }
  if (c?.useV2ModelRunner !== undefined) next.set("v2", c.useV2ModelRunner ? "1" : "0");
  if (c?.totalDeviceGiB !== undefined && Number.isFinite(c.totalDeviceGiB) && c.totalDeviceGiB > 0) {
    next.set("hbm", String(Number(c.totalDeviceGiB.toFixed(4))));
  }
  const revision = safeWeightRevision(c?.weightRevision);
  if (revision !== undefined) next.set("weightRev", revision);
  if (c?.includeVisionEncoder) next.set("vit", "1");
  if (c?.pdGatewayPolicy) next.set("pdGatewayPolicy", c.pdGatewayPolicy);
  if (c?.pdGatewayApiReplicas !== undefined && c.pdGatewayApiReplicas > 1) {
    next.set("pdGatewayApiReplicas", String(c.pdGatewayApiReplicas));
  }
  if (c?.payloadGiBps !== undefined && c.payloadGiBps > 0 && c.payloadGiBps !== 20) {
    next.set("payloadGiBps", String(Number(c.payloadGiBps.toFixed(3))));
  }
  const safeBlockers = sanitizeExportBlockReasons(c?.exportBlockReasons);
  if (safeBlockers && safeBlockers.length > 0) {
    let encodedBlockers = JSON.stringify(safeBlockers);
    if (encodedBlockers.length > 2200) {
      const compactBlockers = safeBlockers.map((r) => (r.length > 120 ? `${r.slice(0, 119)}…` : r));
      encodedBlockers = JSON.stringify(compactBlockers);
      while (encodedBlockers.length > 2200 && compactBlockers.length > 1) {
        compactBlockers.pop();
        encodedBlockers = JSON.stringify(compactBlockers);
      }
    }
    next.set("wb.blockers", encodedBlockers);
  }
  applyReturnQueryFields(c, RETURN_QUERY_TAIL_FIELDS.slice(3), next);
  return `/tools?${next.toString()}`;
}

export interface DeployModelStructuralSpec {
  readonly modelKey: DeployOverlayModelKey;
  readonly displayName: string;
  readonly numLayers: number;
  readonly hiddenSize: number;
  readonly numHeads: number;
  readonly numKvHeads: number;
  readonly headDim: number;
  readonly isMoe: boolean;
  readonly firstKDenseLayers: number;
  readonly moeLayerMask?: readonly boolean[] | undefined;
  readonly linearLayerMask?: readonly boolean[] | undefined;
  readonly numExperts: number;
  readonly topK: number;
  readonly numSharedExperts: number;
  readonly hasMla: boolean;
  readonly kvLoraRank?: number | undefined;
  readonly qkRopeHeadDim?: number | undefined;
  readonly cedKvSourceCount?: number | undefined;
  readonly cedKvHeadDim?: number | undefined;
  readonly hasCsa2: boolean;
  readonly hasKda: boolean;
  readonly hasEngram: boolean;
  readonly engramLayerCount?: number | undefined;
  readonly tieWordEmbeddings: boolean;
  readonly isCustomTemplate?: boolean | undefined;
}

function projectModelStructure(modelKey: DeployOverlayModelKey, spec: ModelSpec): DeployModelStructuralSpec {
  const attn = (spec.layers.find((l) => l.attention.kind !== "linear_kda") ?? spec.layers[0]!).attention;
  const firstMoe = spec.layers.findIndex((l) => l.mlp.kind === "moe");
  const mlp = spec.layers[firstMoe]?.mlp;
  const sources = spec.layers.filter((l) => l.attention.isKvSource).length;
  return {
    modelKey,
    displayName: DEPLOY_MODEL_DISPLAY_NAMES[modelKey],
    numLayers: spec.numLayers,
    hiddenSize: spec.hidden,
    numHeads: attn.numHeads,
    numKvHeads: attn.numKvHeads,
    headDim: attn.headDim,
    isMoe: firstMoe >= 0,
    firstKDenseLayers: firstMoe >= 0 ? firstMoe : spec.numLayers,
    moeLayerMask: spec.layers.map((l) => l.mlp.kind === "moe"),
    linearLayerMask: spec.layers.map((l) => l.attention.kind === "linear_kda"),
    numExperts: mlp?.kind === "moe" ? mlp.numExperts : 0,
    topK: mlp?.kind === "moe" ? mlp.topK : 0,
    numSharedExperts: mlp?.kind === "moe" ? mlp.numSharedExperts : 0,
    hasMla: spec.layers.some(
      (l) =>
        l.attention.kind === "mla" ||
        (l.attention.kind === "dsa" && (l.attention.kvLoraRank !== undefined || !!l.attention.v41)),
    ),
    kvLoraRank: attn.kvLoraRank ?? (attn.v41 ? attn.kvHeadDim : undefined),
    qkRopeHeadDim: attn.qkRopeHeadDim,
    ...(sources > 0
      ? { cedKvSourceCount: sources, cedKvHeadDim: attn.kvHeadDim ?? attn.kvLoraRank ?? 512 }
      : {}),
    hasCsa2: spec.layers.some((l) => l.attention.kind === "dsa"),
    hasKda: spec.layers.some((l) => l.attention.kind === "linear_kda"),
    hasEngram: Boolean(spec.engram?.enabled),
    engramLayerCount: spec.engram?.layerIds.length,
    tieWordEmbeddings: spec.tieWordEmbeddings,
    isCustomTemplate: false,
  };
}

function projectPreset(key: DeployOverlayModelKey) {
  const gate = evaluateWave3ModelGate(key);
  if (!gate.ok || !gate.supportedInWave3) throw Error("无法载入部署结构 " + key);
  return projectModelStructure(key, gate.spec);
}

// The wire format still accepts old preset keys. Only a custom model with
// no embedded configuration needs a representative template.
function customTemplate(key: DeployOverlayModelKey, base: DeployOverlayModelKey) {
  return {
    ...projectPreset(base),
    modelKey: key,
    displayName: DEPLOY_MODEL_DISPLAY_NAMES[key],
    isCustomTemplate: true,
  };
}

// Dedicated internal structural templates for custom hardware overlay fallbacks
// (never registered in catalog.ts or EXTENDED_MODEL_PRESETS).
const INTERNAL_CUSTOM_DENSE_CONFIG: Record<string, unknown> = {
  model_type: "qwen3",
  architectures: ["Qwen3ForCausalLM"],
  hidden_size: 4096,
  num_hidden_layers: 32,
  num_attention_heads: 32,
  num_key_value_heads: 8,
  head_dim: 128,
  intermediate_size: 14336,
  vocab_size: 151936,
  max_position_embeddings: 131072,
  torch_dtype: "bfloat16",
};

const INTERNAL_CUSTOM_KDA_CONFIG: Record<string, unknown> = {
  model_type: "kimi_linear",
  architectures: ["KimiLinearForCausalLM"],
  hidden_size: 4096,
  num_hidden_layers: 32,
  num_attention_heads: 32,
  num_key_value_heads: 8,
  head_dim: 128,
  intermediate_size: 14336,
  linear_kda: true,
  linear_num_key_heads: 32,
  linear_num_value_heads: 32,
  linear_key_head_dim: 128,
  linear_value_head_dim: 128,
  linear_conv_kernel_dim: 4,
  layer_types: ["linear_kda", "linear_kda", "linear_kda", "full_attention"],
  vocab_size: 151936,
  max_position_embeddings: 131072,
  torch_dtype: "bfloat16",
};

function projectInternalTemplate(
  key: DeployOverlayModelKey,
  rawConfig: Record<string, unknown>,
): DeployModelStructuralSpec {
  return {
    ...projectModelStructure(
      key,
      parseHfConfig(rawConfig, { id: key, name: DEPLOY_MODEL_DISPLAY_NAMES[key] }),
    ),
    isCustomTemplate: true,
  };
}

export const DEPLOY_MODEL_STRUCTURAL_SPECS: Readonly<
  Record<DeployOverlayModelKey, DeployModelStructuralSpec>
> = {
  "qwen3-0.6b": projectPreset("qwen3-0.6b"),
  "qwen3-8b": projectPreset("qwen3-8b"),
  "qwen3-32b": projectPreset("qwen3-32b"),
  "qwen3-30b-a3b": projectPreset("qwen3-30b-a3b"),
  "deepseek-v3-mla": projectPreset("deepseek-v3-mla"),
  "deepseek-v4-1-flash": projectPreset("deepseek-v4-1-flash"),
  "glm-5-3-flash": projectPreset("glm-5-3-flash"),
  "custom-dense": {
    ...projectInternalTemplate("custom-dense", INTERNAL_CUSTOM_DENSE_CONFIG),
    hasKda: false,
    linearLayerMask: undefined,
  },
  "custom-kda": projectInternalTemplate("custom-kda", INTERNAL_CUSTOM_KDA_CONFIG),
  "custom-moe": customTemplate("custom-moe", "qwen3-30b-a3b"),
  "custom-mla": customTemplate("custom-mla", "deepseek-v3-mla"),
};

export function resolveDeployModelStructuralSpec(
  modelKey: DeployOverlayModelKey,
  customModelRaw?: string | null | undefined,
): DeployModelStructuralSpec {
  const base = DEPLOY_MODEL_STRUCTURAL_SPECS[modelKey];
  if (PRESET_MODEL_KEYS.has(modelKey) || !customModelRaw) return base;
  const sanitized = sanitizeCompactCustomModelParam(customModelRaw);
  if (!sanitized) return base;
  try {
    return projectModelStructure(modelKey, parseHfConfig(JSON.parse(sanitized)));
  } catch {
    return base;
  }
}

export {
  computeEpExpertRange,
  computePpLayerRange,
  type EpExpertRange,
  type PpLayerRange,
} from "../../sim/modelspec/placement";

import {
  computeEpExpertRange,
  computePpLayerRange,
  type PpLayerRange,
  parallelCoordinates,
} from "../../sim/modelspec/placement";

function countStageKdaAndFullLayers(
  spec: DeployModelStructuralSpec,
  ppRange: PpLayerRange,
): { kdaLayersInStage: number; fullLayersInStage: number } {
  if (ppRange.layerCount <= 0) {
    return { kdaLayersInStage: 0, fullLayersInStage: 0 };
  }
  if (!spec.hasKda) {
    return { kdaLayersInStage: 0, fullLayersInStage: ppRange.layerCount };
  }
  const hasMask = Boolean(spec.linearLayerMask && spec.linearLayerMask.length === spec.numLayers);
  let kdaCount = 0;
  for (let l = ppRange.startLayer; l <= ppRange.endLayer; l += 1) {
    const isLin = hasMask ? Boolean(spec.linearLayerMask![l]) : (l + 1) % 4 !== 0;
    if (isLin) kdaCount += 1;
  }
  return { kdaLayersInStage: kdaCount, fullLayersInStage: ppRange.layerCount - kdaCount };
}

function countStageMoeAndDenseLayers(
  spec: DeployModelStructuralSpec,
  ppRange: PpLayerRange,
): { moeLayersInStage: number; denseLayersInStage: number } {
  if (ppRange.layerCount <= 0 || !spec.isMoe) {
    return { moeLayersInStage: 0, denseLayersInStage: Math.max(0, ppRange.layerCount) };
  }
  if (spec.moeLayerMask && spec.moeLayerMask.length === spec.numLayers) {
    let moeCount = 0;
    for (let l = ppRange.startLayer; l <= ppRange.endLayer; l += 1) {
      if (spec.moeLayerMask[l]) moeCount += 1;
    }
    return { moeLayersInStage: moeCount, denseLayersInStage: ppRange.layerCount - moeCount };
  }
  const denseInStage = Math.max(
    0,
    Math.min(ppRange.endLayer + 1, spec.firstKDenseLayers) - ppRange.startLayer,
  );
  return {
    moeLayersInStage: Math.max(0, ppRange.layerCount - denseInStage),
    denseLayersInStage: denseInStage,
  };
}

export interface HardwareRankShardSummary {
  readonly rankIndex: number;
  readonly totalRanks: number;
  readonly nodeIndex: number;
  readonly nodeCount: number;
  readonly isMultiNode: boolean;
  readonly isLocalNodeRank: boolean;
  readonly physicalSlotIndex: number;
  readonly dieIndexInSlot: 0 | 1;
  readonly hardwareSlotLabel: string;
  readonly multiNodeNote: string | null;
  readonly dpReplica: number;
  readonly ppStage: number;
  readonly tpRank: number;
  readonly pcpRank: number;
  readonly epRank: number;
  readonly epWorldSize: number;
  readonly groupBadge: string;
  readonly layerStart: number;
  readonly layerEnd: number;
  readonly layerCount: number;
  readonly ppSummary: string;
  readonly tpSummary: string;
  readonly kvSummary: string;
  readonly kvHeadReplicated: boolean;
  readonly kvReplicationNotice: string | null;
  readonly mlaLatentNotice: string | null;
  readonly routedExpertsOnRank: number;
  readonly moeSummary: string;
  readonly collectiveSummary: string;
  readonly topologyBoundaryNote: string;
}

export function computeRankShardSummary(
  payload: HardwareDeployOverlayPayload,
  rankIndex: number,
  customModelRaw?: string | null | undefined,
): HardwareRankShardSummary {
  const mapping = CARD_TO_3D_HARDWARE_MAP[payload.cardId];
  const spec = resolveDeployModelStructuralSpec(payload.modelKey, customModelRaw);
  const safeRank = Math.max(0, Math.min(payload.totalRanks - 1, Math.trunc(rankIndex)));
  const tp = payload.tp;
  const pp = payload.pp;
  const dp = payload.dp;
  const ep = payload.ep;
  const pcp = payload.calc?.pcp ?? 1;
  const dcp = payload.calc?.dcp ?? 1;

  const effectiveRanksPerNode =
    payload.calc?.dpLocal !== undefined
      ? Math.min(mapping.ranksPerNode, payload.calc.dpLocal * tp * pp * pcp)
      : mapping.ranksPerNode;
  const nodeCount = Math.max(1, Math.ceil(payload.totalRanks / effectiveRanksPerNode));
  const isMultiNode = payload.totalRanks > effectiveRanksPerNode;
  const nodeIndex = Math.floor(safeRank / effectiveRanksPerNode);
  const isLocalNodeRank = nodeIndex === 0;
  const localRank = safeRank % effectiveRanksPerNode;
  const localActiveRanks = Math.min(payload.totalRanks, effectiveRanksPerNode);
  const hasValidVisibleDevices =
    Array.isArray(payload.visibleDevices) && payload.visibleDevices.length >= localActiveRanks;
  const mappedPhysUnit =
    hasValidVisibleDevices && localRank < payload.visibleDevices!.length
      ? payload.visibleDevices![localRank]!
      : localRank;
  const physicalSlotIndex = Math.floor(mappedPhysUnit / mapping.diesPerPhysicalSlot);
  const dieIndexInSlot: 0 | 1 = mappedPhysUnit % mapping.diesPerPhysicalSlot === 1 ? 1 : 0;

  // GLB names use zero-based slots. The inspector numbers parts from one,
  // and A3 uses the iBMC ACU number even when visible devices are reordered.
  const slotCode = `${mapping.partPrefix}${physicalSlotIndex}`;
  const nodeLabel = isMultiNode ? `节点 #${nodeIndex} · ` : "";
  const budget = `设备预算 ${payload.cardGiB} GiB`;
  const hardwareSlotLabel =
    mapping.diesPerPhysicalSlot === 2
      ? mapping.partPrefix === "card"
        ? `${nodeLabel}PCIe 标卡 ${slotCode} · Chip ${dieIndexInSlot}（第 ${physicalSlotIndex + 1} 张 · ${budget}）`
        : `${nodeLabel}双芯模组 ${slotCode} · Die ${dieIndexInSlot}（ACU${physicalSlotIndex + 1} · ${budget}）`
      : `${nodeLabel}物理模组 ${slotCode}（第 ${physicalSlotIndex + 1} 个 · ${budget}）`;

  const multiNodeNote = isMultiNode
    ? isLocalNodeRank
      ? `跨 ${nodeCount} 台整机共 ${payload.totalRanks} Ranks；当前选中本机（节点 #0）槽位`
      : `跨 ${nodeCount} 台整机共 ${payload.totalRanks} Ranks；Rank ${safeRank} 位于远端节点 #${nodeIndex}（3D 舞台仅渲染第 0 台整机）`
    : null;

  const {
    dp: dpReplica,
    pp: ppStage,
    tp: tpRank,
    pcp: pcpRank,
    ep: epRank,
  } = parallelCoordinates(safeRank, tp, pp, pcp);
  const epWorldSize = spec.isMoe && ep ? tp * dp * pcp : 1;

  const groupParts = [`DP 副本 #${dpReplica}`, `PP 段 #${ppStage}`, `TP 秩 #${tpRank}`];
  if (pcp > 1) groupParts.push(`PCP 秩 #${pcpRank}`);
  if (dcp > 1) groupParts.push(`DCP=${dcp}`);
  const groupBadge = groupParts.join(" · ");

  const ppRange = computePpLayerRange(spec.numLayers, pp, ppStage);
  const templateHint = spec.isCustomTemplate ? `（按 ${spec.numLayers} 层代表结构示意）` : "";
  let ppEndpointNote = "";
  if (pp <= 1) {
    ppEndpointNote = spec.tieWordEmbeddings ? " + 共享词表/LM Head" : " + embed_tokens + lm_head";
  } else if (ppStage === 0) {
    ppEndpointNote = " + 输入词表 embed_tokens";
  } else if (ppStage === ppRange.effectiveStages - 1) {
    ppEndpointNote = " + final_norm / lm_head";
  }
  const remNote =
    pp > 1 && ppRange.remainderLayers > 0 ? `；余 ${ppRange.remainderLayers} 层自倒数第 2 段往前分配` : "";
  const ppSummary =
    ppRange.layerCount > 0
      ? `第 ${ppRange.startLayer}–${ppRange.endLayer} 层（共 ${ppRange.layerCount}/${spec.numLayers} 层${ppEndpointNote}${remNote}）${templateHint}`
      : `空流水段（PP=${pp} 超过模型总层数 ${spec.numLayers}）`;

  const qHeadsPerRank = Math.max(1, Math.ceil(spec.numHeads / tp));
  const qStart = Math.min(spec.numHeads - 1, tpRank * qHeadsPerRank);
  const qEnd = Math.min(spec.numHeads - 1, qStart + qHeadsPerRank - 1);
  const tpSummary =
    tp === 1
      ? `TP=1 整份常驻（QKV / GateUp / O / Down 矩阵不切分，Q 头 H0–H${spec.numHeads - 1}）`
      : `QKV / GateUp 按列切 1/${tp}（分片 #${tpRank}/${tp}，Q 头 H${qStart}–H${qEnd}）；O / Down 按行切 1/${tp}`;

  let kvSummary: string;
  let kvHeadReplicated = false;
  let kvReplicationNotice: string | null = null;
  let mlaLatentNotice: string | null = null;
  const dcpSuffix = dcp > 1 ? `；DCP=${dcp} 按历史序列位置切 1/${dcp}` : "";
  const { kdaLayersInStage, fullLayersInStage } = countStageKdaAndFullLayers(spec, ppRange);

  if (ppRange.layerCount === 0) {
    kvSummary = "空流水段：本卡无层驻留（不承载 KV 缓存或线性状态）";
  } else if (spec.hasKda && fullLayersInStage === 0) {
    kvSummary =
      tp === 1
        ? `本流水段（第 ${ppRange.startLayer}–${ppRange.endLayer} 层）全为 KDA 线性层（${kdaLayersInStage} 层）：无全注意力 KV Cache；KDA 固定状态整份常驻`
        : `本流水段（第 ${ppRange.startLayer}–${ppRange.endLayer} 层）全为 KDA 线性层（${kdaLayersInStage} 层）：无全注意力 KV Cache；KDA 递归/卷积状态按 1/${tp} 切头`;
  } else {
    const kdaSuffix =
      kdaLayersInStage > 0
        ? spec.hasMla
          ? `；本段另含 ${kdaLayersInStage} 层 KDA 线性层，${tp === 1 ? "固定状态整份常驻" : `递归/卷积状态按 1/${tp} 切头`}（其余 ${fullLayersInStage} 层为 MLA）`
          : `；KDA 线性层${tp === 1 ? "固定状态整份常驻" : `递归/卷积状态按 1/${tp} 切头`}（本段 ${kdaLayersInStage} 层 KDA + ${fullLayersInStage} 层 GQA）`
        : "";
    if (spec.hasMla) {
      const lora = spec.kvLoraRank ?? 512;
      const rope = spec.qkRopeHeadDim ?? 64;
      const cedDim = spec.cedKvHeadDim ?? lora;
      const latentVec =
        spec.cedKvSourceCount && spec.cedKvSourceCount > 0
          ? `${cedDim} 维（含 ${rope} 维 RoPE）`
          : rope > 0
            ? `c_KV(${lora}) + k_R(${rope})`
            : `c_KV(${lora})`;
      const csa2Note =
        spec.cedKvSourceCount && spec.cedKvSourceCount > 0
          ? `（CED ${spec.cedKvSourceCount} 源跨层共享长历史 KV + SWA 滑窗，含稀疏索引缓存全卡驻留）`
          : spec.hasCsa2
            ? "（含 Lightning Indexer 索引缓存全卡驻留）"
            : "";
      mlaLatentNotice = `MLA 潜向量全卡驻留：单头低秩潜向量 ${latentVec} 在 TP 各卡完整驻留，不随 TP 切头${csa2Note}${kdaSuffix}${dcpSuffix}`;
      kvSummary = mlaLatentNotice;
    } else if (tp > spec.numKvHeads) {
      kvHeadReplicated = true;
      const replicasPerKv = Math.max(1, Math.floor(tp / spec.numKvHeads));
      const kvIdx = Math.min(spec.numKvHeads - 1, Math.floor(tpRank / replicasPerKv));
      kvReplicationNotice = `KV 头复制 (TP > numKvHeads)：总 KV 头仅 ${spec.numKvHeads} 个 < TP=${tp}，本卡驻留 KV${kvIdx} 完整副本（每 ${replicasPerKv} 张 TP 卡共享同一 KV 头，不额外省单卡 KV 显存）${kdaSuffix}${dcpSuffix}`;
      kvSummary = kvReplicationNotice;
    } else if (tp === 1) {
      kvSummary = `完整持有全部 ${spec.numKvHeads} 个 KV 头（KV0–KV${spec.numKvHeads - 1}）${kdaSuffix}${dcpSuffix}`;
    } else {
      const kvPerRank = Math.max(1, Math.ceil(spec.numKvHeads / tp));
      const kvStart = Math.min(spec.numKvHeads - 1, tpRank * kvPerRank);
      const kvEnd = Math.min(spec.numKvHeads - 1, kvStart + kvPerRank - 1);
      const kvRangeTxt = kvStart === kvEnd ? `KV${kvStart}` : `KV${kvStart}–KV${kvEnd}`;
      kvSummary = `持有 ${kvPerRank}/${spec.numKvHeads} 个 KV 头（${kvRangeTxt}）${kdaSuffix}${dcpSuffix}`;
    }
  }

  const { moeLayersInStage, denseLayersInStage } = countStageMoeAndDenseLayers(spec, ppRange);
  let routedExpertsOnRank = 0;
  let moeSummary: string;
  if (!spec.isMoe) {
    moeSummary =
      tp === 1
        ? `稠密 FFN（无路由专家）：Gate / Up / Down 整份驻留${spec.hasEngram ? "；Engram 条件记忆表默认卸载至主机内存" : ""}`
        : `稠密 FFN（无路由专家）：Gate / Up 按列切 1/${tp}，Down 按行切 1/${tp}${spec.hasEngram ? "；Engram 条件记忆表默认卸载至主机内存" : ""}`;
  } else if (ppRange.layerCount === 0) {
    routedExpertsOnRank = 0;
    moeSummary = `空流水段：本卡无层驻留（不承载路由专家或共享专家）`;
  } else if (moeLayersInStage === 0) {
    routedExpertsOnRank = 0;
    const denseSliceTxt =
      tp === 1 ? "Gate / Up / Down 整份驻留" : `Gate / Up 按列切 1/${tp}，Down 按行切 1/${tp}`;
    moeSummary = `本流水段（第 ${ppRange.startLayer}–${ppRange.endLayer} 层）全为稠密 FFN 层：本卡不驻留 MoE 路由专家或共享专家（${denseSliceTxt}）`;
  } else {
    const densePrefixTxt =
      denseLayersInStage > 0 ? `（本段含 ${denseLayersInStage} 层稠密 + ${moeLayersInStage} 层 MoE）` : "";
    const effectiveSharedExpertDp = Boolean(payload.calc?.enableSharedExpertDp && ep && tp > 1);
    const numRedundantExperts = Math.max(0, Math.trunc(payload.calc?.numRedundantExperts ?? 0));
    const sharedTxt =
      spec.numSharedExperts > 0
        ? effectiveSharedExpertDp
          ? `；${spec.numSharedExperts} 个共享专家开启 enable_shared_expert_dp，按 DP 各卡完整复制（不按 TP 切分，免共享分支跨 TP 规约）`
          : `；${spec.numSharedExperts} 个共享专家各卡常驻、内部矩阵按 1/${tp} 切分`
        : "；无独立共享专家，Router 门控各卡完整常驻";
    if (ep) {
      const epRange = computeEpExpertRange(spec.numExperts, epWorldSize, epRank);
      routedExpertsOnRank = epRange.count;
      const rangeStr =
        epRange.count > 0
          ? epRange.startExpert === epRange.endExpert
            ? `E${epRange.startExpert}`
            : `E${epRange.startExpert}–E${epRange.endExpert}`
          : "无分配槽";
      const capDetail =
        epRange.count !== epRange.capacityPerRank
          ? `本卡 ${epRange.count} 个、容量上限 ${epRange.capacityPerRank} 个/卡`
          : `容量 ${epRange.capacityPerRank} 个/卡`;
      const eplbRedundantNote =
        numRedundantExperts > 0
          ? `；EPLB 另增 ${numRedundantExperts} 个冗余副本（总物理槽 ${Math.ceil((spec.numExperts + numRedundantExperts) / epWorldSize)} 个/卡）`
          : "";
      moeSummary = `EP 开启（EP 域=${epWorldSize}）：本卡承载 ${rangeStr}（${capDetail}，共 ${spec.numExperts} 专家每词激活 Top-${spec.topK}）${eplbRedundantNote}${sharedTxt}${densePrefixTxt}`;
    } else {
      routedExpertsOnRank = spec.numExperts;
      const sliceDiv = tp * dp * pcp;
      moeSummary = `EP 关闭：全部 ${spec.numExperts} 个路由专家均驻留本卡，专家内部 GateUp/Down 按 1/${sliceDiv} 张量切分${sharedTxt}${densePrefixTxt}`;
    }
  }

  const commItems: string[] = [];
  if (tp > 1) commItems.push(`TP 组内 All-Reduce（${tp} 卡同组归约）`);
  if (pcp > 1) {
    commItems.push(`PCP 上下文并行（Query 序列按 1/${pcp} 切分，${pcp} 卡跨组聚合 KV 上下文注意力）`);
  }
  if (dcp > 1 && pcp <= 1) {
    commItems.push(`DCP 解码上下文并行（KV 历史按 1/${dcp} 切分并跨卡归约注意力）`);
  }
  if (spec.isMoe && ep && epWorldSize > 1 && moeLayersInStage > 0) {
    commItems.push(`EP 组内 All-to-All 或 MC2（${epWorldSize} 卡专家分发/合并）`);
  }
  if (pp > 1) {
    const peerHint =
      ppStage >= ppRange.effectiveStages
        ? `空流水段（有效层段仅 #0–#${ppRange.effectiveStages - 1}，配置阻断态无有效层间激活接力）`
        : ppRange.effectiveStages <= 1
          ? "单层模型占满 PP 段 #0（其余流水段为空阻断态）"
          : ppStage === 0
            ? "向 PP 段 #1 点对点传激活"
            : ppStage === ppRange.effectiveStages - 1
              ? `接收 PP 段 #${ppStage - 1} 激活并输出 logits`
              : `在 PP 段 #${ppStage - 1} → #${ppStage + 1} 间 P2P 接力传激活`;
    commItems.push(`PP 段间 P2P（${peerHint}）`);
  }
  if (dp > 1 && spec.isMoe && !ep && moeLayersInStage > 0) {
    const flatDiv = tp * dp * pcp;
    commItems.push(
      `EP=off + DP=${dp} 跨 DP 展平 MoE（TP×DP${pcp > 1 ? "×PCP" : ""}=${flatDiv} 卡 All-Gather / Reduce-Scatter 协同算专家；注意力层各 DP 独立，空闲组须 dummy batch 同步）`,
    );
  } else if (dp > 1 && !(spec.isMoe && ep && moeLayersInStage > 0)) {
    commItems.push(`DP 副本 #${dpReplica} 独立承载请求批次（推理期无梯度同步）`);
  }
  if (commItems.length === 0) {
    commItems.push("单卡独立完成全部层前向，无跨卡集合通信");
  }
  const collectiveSummary = commItems.join(" · ");
  const topologyBoundaryNote =
    "注：3D 连线表达逻辑并行分组与数据交接关系，不冒充交换芯片物理走线或真实包序。";

  return {
    rankIndex: safeRank,
    totalRanks: payload.totalRanks,
    nodeIndex,
    nodeCount,
    isMultiNode,
    isLocalNodeRank,
    physicalSlotIndex,
    dieIndexInSlot,
    hardwareSlotLabel,
    multiNodeNote,
    dpReplica,
    ppStage,
    tpRank,
    pcpRank,
    epRank,
    epWorldSize,
    groupBadge,
    layerStart: ppRange.startLayer,
    layerEnd: ppRange.endLayer,
    layerCount: ppRange.layerCount,
    ppSummary,
    tpSummary,
    kvSummary,
    kvHeadReplicated,
    kvReplicationNotice,
    mlaLatentNotice,
    routedExpertsOnRank,
    moeSummary,
    collectiveSummary,
    topologyBoundaryNote,
  };
}

const FAMILY_DEFAULT_CARD_MAP: Readonly<Record<AscendFamily, AscendCalcCardId>> = {
  A2: "a2-64g",
  A3: "a3-die64g",
  "310P": "310p-24g",
  A5: "950dt-128g",
};

const CARD_TO_FAMILY_MAP: Readonly<Record<AscendCalcCardId, AscendFamily>> = {
  "a2-64g": "A2",
  "a2-32g": "A2",
  "a3-die64g": "A3",
  "310p-24g": "310P",
  "950dt-128g": "A5",
  "950pr-128g": "A5",
};

const ALLOWED_RAW_DTYPES: ReadonlySet<string> = new Set([
  "auto",
  "bfloat16",
  "bf16",
  "float16",
  "fp16",
  "half",
]);

const UNSUPPORTED_MODEL_QUANT_RE =
  /(?:^|[-_./])(?:awq|gptq|gguf|bnb|bitsandbytes|exl2|aqlm|hqq|quanto|nvfp4|fp4|int4|4bit|w8a16|w4a16|w4a4(?![-_.]?mxfp4)|w8a8[_-]?pdmix)(?:$|[-_./])/i;

const IMPLICIT_MODEL_QUANT_RE =
  /(?:^|[-_./])(?:fp8|mxfp8|hif8|mxfp4|int8|8bit|c8|w8a8(?:sc|c8|[_-]?dynamic|[_-]?mix|-310)?|w4a8|quant(?:ized)?)(?:$|[-_./])/i;

function extractPlanMemoryOverlayStats(plan: DeployPlanReport, extraHcclBytes = 0) {
  const bytes = rankMemoryBudget(plan, undefined, extraHcclBytes);
  const rawOom = plan.fourQuestions.q2Capacity.oomStatus;
  const oomStatus: DeployOverlayOomStatus =
    rawOom !== "fits"
      ? rawOom
      : plan.headroomStatus === "overflow"
        ? "headroom_overflow"
        : plan.headroomStatus === "risk"
          ? "headroom_risk"
          : "fits";
  const q1Blocked =
    plan.fourQuestions.q1Fit.verdict === "blocked" || plan.fourQuestions.q1Fit.blockers.length > 0;
  return {
    wBytes: bytes.weight,
    kvBytes: bytes.kv,
    runtimeBytes: bytes.runtime + bytes.postKv,
    postKvBytes: bytes.postKv,
    oomStatus,
    q1Blocked,
  };
}

export interface BuildHardwareDeployFromCommandOptions {
  readonly cardId?: AscendCalcCardId | null | undefined;
  readonly hardwareFamily?: AscendFamily | null | undefined;
  readonly weightPrecisionOverride?: WeightPrecision | undefined;
  readonly version?: AscendTargetVersion | undefined;
  readonly preserveParams?: URLSearchParams | undefined;
  /** 允许在存在配置阻断 / OOM 时仍构建 3D 显存与切分预览（供 ConfigDoctor 直观展示超限红柱） */
  readonly allowBlocked?: boolean | undefined;
}

function hasUnsupportedShellSyntaxOrMultiCommand(rawText: string): boolean {
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\\[ \t]*\n/g, " ");
  let quote: "'" | '"' | null = null;
  const statements: string[] = [];
  let cur = "";

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i] ?? "";
    const next = normalized[i + 1] ?? "";

    if (quote === "'") {
      if (ch === "'") quote = null;
      else if (ch === "$" && /^\{?[A-Za-z_][A-Za-z0-9_]*/.test(normalized.slice(i + 1))) return true;
      cur += ch;
      continue;
    }

    if (quote === '"') {
      if (ch === "\\" && i + 1 < normalized.length) {
        cur += ch + next;
        i += 1;
        continue;
      }
      if (ch === '"') {
        quote = null;
      } else if (
        ch === "`" ||
        (ch === "$" && /^(?:\(|\{|[A-Za-z0-9_?#@*!$])/.test(normalized.slice(i + 1)))
      ) {
        return true;
      }
      cur += ch;
      continue;
    }

    if (ch === "\\" && i + 1 < normalized.length) {
      cur += ch + next;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "#" && (cur.length === 0 || /\s/.test(cur[cur.length - 1] ?? ""))) {
      while (i < normalized.length && normalized[i] !== "\n") i += 1;
      if (cur.trim().length > 0) statements.push(cur.trim());
      cur = "";
      continue;
    }
    if (ch === ";" || ch === "|" || ch === "`") return true;
    if (ch === "&" && next === "&") return true;
    if ((ch === "<" || ch === ">") && next === "(") return true;
    if (ch === "$" && /^(?:\(|\{|[A-Za-z0-9_?#@*!$])/.test(normalized.slice(i + 1))) return true;
    if (ch === "\n") {
      if (cur.trim().length > 0) statements.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (quote !== null) return true;
  if (cur.trim().length > 0) statements.push(cur.trim());
  if (statements.length === 0) return true;

  let serveCount = 0;
  for (const stmt of statements) {
    const isServe =
      /(?:^|\s)vllm\s+serve(?:\s|$)/.test(stmt) ||
      /(?:^|\s)python3?\s+-m\s+vllm\.entrypoints\.(?:openai\.api_server|cli\.main)(?:\s|$)/.test(stmt);
    if (isServe) {
      serveCount += 1;
      continue;
    }
    const isPureExportOrPreamble =
      /^(?:export\s+(?:-[np]\s+)?[A-Za-z_][A-Za-z0-9_]*(?:=[\s\S]*)?|unset\s+(?:-[fv]\s+)?[A-Za-z_][A-Za-z0-9_]*(?:\s+[A-Za-z_][A-Za-z0-9_]*)*|set\s+[-+][A-Za-z]+(?:\s+allexport)?|[A-Za-z_][A-Za-z0-9_]*=[\s\S]*)$/.test(
        stmt,
      );
    if (!isPureExportOrPreamble) return true;
  }
  return serveCount !== 1;
}

/**
 * 从单条 `vllm serve` 命令（或已解析的 `ParsedVllmServeCommand`）确定性构建 `/hardware?deploy=...` 链接：
 * - 严格拒绝多命令合写、解析错误、占位符 `<model>`、未知模型、未知卡型或越界并行度（1..64, totalRanks<=4096）。
 */
export function buildHardwareDeployHrefFromCommand(
  commandOrParsed: string | ParsedVllmServeCommand,
  options?: BuildHardwareDeployFromCommandOptions,
): string | null {
  const rawSource = typeof commandOrParsed === "string" ? commandOrParsed : commandOrParsed.rawText;
  if (hasUnsupportedShellSyntaxOrMultiCommand(rawSource)) return null;

  const normalizedOptVersion =
    options?.version !== undefined
      ? normalizeAscendTargetVersionInput(options.version, { source: "hardware-overlay" })
      : null;
  const version: AscendTargetVersion = normalizedOptVersion?.ok
    ? normalizedOptVersion.effectiveVersion
    : resolveActiveBaselineVersion();
  const parsed =
    typeof commandOrParsed === "string"
      ? parseVllmServeCommand(commandOrParsed, { version })
      : commandOrParsed.version === version
        ? commandOrParsed
        : parseVllmServeCommand(rawSource, { version });

  if (parsed.parseDiagnostics.some((d) => d.severity === "error")) return null;
  if (
    Object.hasOwn(parsed.envVars, "VLLM_PP_LAYER_PARTITION") ||
    /\bVLLM_PP_LAYER_PARTITION\s*=/.test(rawSource)
  ) {
    return null;
  }
  if (parsed.rawDtype !== undefined && !ALLOWED_RAW_DTYPES.has(parsed.rawDtype.toLowerCase())) {
    return null;
  }
  // Model-defining flags, unknown flags, and non-default serving/loader options must NEVER be silently dropped,
  // even when `allowBlocked` is set for ConfigDoctor's 3D blocker preview.
  if (parsed.unknownFlags.length > 0) return null;
  if (parsed.couplingInput.isLoraEnabled) return null;
  if (parsed.servedModelName !== null) return null;
  if (parsed.loadFormat !== null && parsed.loadFormat.trim().toLowerCase() !== "auto") {
    return null;
  }
  const OVERRIDE_KV_FLAG_RE =
    /(?:^|\s)--(?:kv[-_]cache[-_]memory[-_]bytes|num[-_]gpu[-_]blocks[-_]override)(?:\s|=|$)/i;
  if (
    OVERRIDE_KV_FLAG_RE.test(rawSource) ||
    OVERRIDE_KV_FLAG_RE.test(parsed.normalizedCommandLine) ||
    parsed.unknownFlags.some((f) =>
      /^--(?:kv[-_]cache[-_]memory[-_]bytes|num[-_]gpu[-_]blocks[-_]override)(?:=|$)/i.test(f),
    )
  ) {
    return null;
  }

  const modelKey = matchDeployPresetModelKey(parsed.model);
  if (!modelKey) return null;

  const modelLower = (parsed.model ?? "").toLowerCase();
  const rawQuant = parsed.rawQuantization?.toLowerCase();
  if (UNSUPPORTED_MODEL_QUANT_RE.test(modelLower)) return null;
  if (!rawQuant && IMPLICIT_MODEL_QUANT_RE.test(modelLower) && !options?.allowBlocked) return null;

  const explicitA5Card = inferExplicitA5CardFromText(rawSource);
  let cardId: AscendCalcCardId | null = null;
  if (options?.cardId && ALLOWED_CARD_IDS.has(options.cardId)) {
    cardId = options.cardId;
  } else if (options?.hardwareFamily === "A5" && explicitA5Card) {
    cardId = explicitA5Card;
  } else if (options?.hardwareFamily && Object.hasOwn(FAMILY_DEFAULT_CARD_MAP, options.hardwareFamily)) {
    cardId = FAMILY_DEFAULT_CARD_MAP[options.hardwareFamily];
  } else if (explicitA5Card) {
    cardId = explicitA5Card;
  } else if (rawQuant === "w8a8sc") {
    cardId = "310p-24g";
  }
  if (!cardId) return null;

  const ci = parsed.couplingInput;
  const tp = ci.tpSize ?? 1;
  const pp = ci.ppSize ?? 1;
  const dp = ci.dpSize ?? 1;
  const pcp = ci.pcpSize ?? 1;
  const dcp = ci.dcpSize ?? 1;
  if (
    parsed.dataParallelSizeLocal !== undefined &&
    (parsed.dataParallelSizeLocal < 1 ||
      parsed.dataParallelSizeLocal > dp ||
      dp % parsed.dataParallelSizeLocal !== 0 ||
      parsed.dataParallelSizeLocal * tp * pp * pcp > CARD_TO_3D_HARDWARE_MAP[cardId].ranksPerNode)
  ) {
    return null;
  }
  if (
    !isValidDeployParallelSize(tp) ||
    !isValidDeployParallelSize(pp) ||
    !isValidDeployParallelSize(dp) ||
    !isValidDeployParallelSize(pcp) ||
    !isValidDeployParallelSize(dcp) ||
    tp * pp * dp * pcp > 4096
  ) {
    return null;
  }

  const u = parsed.gpuMemoryUtilization ?? DEFAULT_GPU_MEMORY_UTILIZATION;
  if (!Number.isFinite(u) || u < 0.1 || u > 0.99) return null;

  const specInfo = DEPLOY_MODEL_STRUCTURAL_SPECS[modelKey];
  if (!options?.allowBlocked && specInfo.numHeads % tp !== 0) return null;

  const pathPrecision = inferWeightPrecisionFromPath(modelLower, { isMoe: specInfo.isMoe });
  let weightPrecision: WeightPrecision;
  if (rawQuant) {
    if (isNativeFloat(rawQuant)) {
      weightPrecision = rawQuant;
    } else if (rawQuant === "fp8" || rawQuant === "fp8_block") {
      weightPrecision = "fp8_block";
    } else if (rawQuant === "w4a8") {
      weightPrecision = "w4a8";
    } else if (rawQuant === "w8a8sc" || (rawQuant === "ascend" && cardId === "310p-24g")) {
      weightPrecision = "w8a8sc_310p";
    } else if (rawQuant === "w8a8_dynamic" || rawQuant === "w8a8-dynamic") {
      weightPrecision = "w8a8_dynamic";
    } else if (rawQuant === "w8a8") {
      weightPrecision = "w8a8";
    } else if (rawQuant === "ascend") {
      if (
        isNativeFloat(options?.weightPrecisionOverride) ||
        options?.weightPrecisionOverride === "fp8_block" ||
        options?.weightPrecisionOverride === "w8a8" ||
        options?.weightPrecisionOverride === "w8a8_dynamic" ||
        options?.weightPrecisionOverride === "w4a8" ||
        options?.weightPrecisionOverride === "w8a8sc_310p"
      ) {
        weightPrecision = options.weightPrecisionOverride;
      } else if (pathPrecision && pathPrecision !== "bf16" && pathPrecision !== "fp16") {
        weightPrecision = pathPrecision;
      } else if (/(?:^|[-_./])w4a8(?:$|[-_./])/.test(modelLower)) {
        weightPrecision = "w4a8";
      } else if (specInfo.isMoe || /(?:^|[-_./])w8a8[_-]?dynamic(?:$|[-_./])/.test(modelLower)) {
        weightPrecision = "w8a8_dynamic";
      } else {
        weightPrecision = "w8a8";
      }
    } else {
      return null;
    }
  } else if (isNativeFloat(options?.weightPrecisionOverride)) {
    weightPrecision = options.weightPrecisionOverride;
  } else if (options?.weightPrecisionOverride === "fp8_block") {
    weightPrecision = "fp8_block";
  } else if (pathPrecision && pathPrecision !== "bf16" && pathPrecision !== "fp16") {
    weightPrecision = cardId === "310p-24g" ? "w8a8sc_310p" : pathPrecision;
  } else if (IMPLICIT_MODEL_QUANT_RE.test(modelLower)) {
    if (/(?:^|[-_./])w4a8(?:$|[-_./])/i.test(modelLower)) {
      weightPrecision = "w4a8";
    } else if (cardId === "310p-24g" || /(?:^|[-_./])w8a8sc(?:$|[-_./])/i.test(modelLower)) {
      weightPrecision = "w8a8sc_310p";
    } else if (/(?:^|[-_./])(?:fp8|mxfp8)(?:$|[-_./])/i.test(modelLower)) {
      weightPrecision = "fp8_block";
    } else if (specInfo.isMoe || /(?:^|[-_./])w8a8[_-]?dynamic(?:$|[-_./])/i.test(modelLower)) {
      weightPrecision = "w8a8_dynamic";
    } else {
      weightPrecision = "w8a8";
    }
  } else if (ci.modelDtype === "float32") {
    return null;
  } else if (ci.modelDtype === "float16") {
    weightPrecision = "fp16";
  } else if (cardId === "310p-24g") {
    if (!options?.allowBlocked) return null;
    weightPrecision = "fp16";
  } else {
    weightPrecision = "bf16";
  }

  let kvCacheDtype: KvCacheDtype = "auto";
  if (parsed.rawKvCacheDtype) {
    const kd = parsed.rawKvCacheDtype.toLowerCase();
    if (kd === "auto") kvCacheDtype = "auto";
    else if (kd === "int8" || kd === "c8") kvCacheDtype = "int8";
    else if (isNativeFloat(kd)) kvCacheDtype = kd;
    else if (kd === "fp8" || kd === "fp8_e4m3" || kd === "fp8_e4m3fn") {
      kvCacheDtype = "mxfp8";
    } else {
      return null;
    }
  }

  const cardFamily = CARD_TO_FAMILY_MAP[cardId];
  const doctorReport = runSingleConfigDoctor(rawSource, {
    mode: "full",
    hardwareFamily: cardFamily,
    version,
  });
  if (!options?.allowBlocked && (doctorReport.hasBlockers || doctorReport.errors.length > 0)) return null;

  const weightNzMode: 0 | 1 | 2 =
    ci.weightNzMode === 0 || ci.weightNzMode === 1 || ci.weightNzMode === 2 ? ci.weightNzMode : 1;
  const enableEplb =
    /(?:^|\s)--enable-eplb(?:\s|=|$)/.test(parsed.normalizedCommandLine) &&
    !/(?:^|\s)--no-enable-eplb(?:\s|=|$)/.test(parsed.normalizedCommandLine);
  const modelForCalc = modelKey;

  const effInput = doctorReport.effectiveInput;
  const effBatch = doctorReport.batchTokensResolution;
  const resolvedBatchedTokens = effBatch?.finalMaxNumBatchedTokens ?? effInput.maxNumBatchedTokens;
  const resolvedMaxSeqs = effBatch?.finalMaxNumSeqs ?? effInput.maxNumSeqs;
  const rawHcclBuff = parsed.envVars.HCCL_BUFFSIZE?.trim();
  if (
    rawHcclBuff !== undefined &&
    rawHcclBuff !== "" &&
    (!/^\d+$/.test(rawHcclBuff) ||
      Number.parseInt(rawHcclBuff, 10) < 1 ||
      Number.parseInt(rawHcclBuff, 10) > 65_536) &&
    !options?.allowBlocked
  ) {
    return null;
  }
  const hcclBuffsizeMiB =
    rawHcclBuff && /^\d+$/.test(rawHcclBuff) ? Math.min(65_536, Number.parseInt(rawHcclBuff, 10)) : undefined;
  if (effInput.maxModelLen !== undefined && effInput.maxModelLen < 64 && !options?.allowBlocked) {
    return null;
  }
  const autoMaxModelLen: "auto" | "-1" | undefined = parsed.autoMaxModelLen;
  const allowLongMaxModelLen = Boolean(ci.allowLongMaxModelLen);
  const cleanSpecConfig =
    parsed.speculativeConfig !== null ? sanitizeSpeculativeConfigRecord(parsed.speculativeConfig) : undefined;
  if (parsed.speculativeConfig !== null && !cleanSpecConfig) {
    return null;
  }
  const rawDtypeLower = parsed.rawDtype?.toLowerCase();
  const explicitActivationDtype: "float16" | "bfloat16" | undefined =
    ci.modelDtype === "float16"
      ? "float16"
      : rawDtypeLower === "bfloat16" || rawDtypeLower === "bf16"
        ? "bfloat16"
        : undefined;
  const safeCliModelName = sanitizeCliModelName(parsed.model);
  if (parsed.model !== null && !safeCliModelName) {
    return null;
  }

  const sharedCalcOpts = {
    ...(safeCliModelName ? { cliModelName: safeCliModelName } : {}),
    weightPrecision,
    ...(explicitActivationDtype ? { activationDtype: explicitActivationDtype } : {}),
    kvCacheDtype,
    weightNzMode,
    ...(ci.numRedundantExperts !== undefined && ci.numRedundantExperts > 0
      ? { numRedundantExperts: ci.numRedundantExperts }
      : {}),
    ...(hcclBuffsizeMiB !== undefined && hcclBuffsizeMiB > 0 ? { hcclBuffsizeMiB } : {}),
    ...(cleanSpecConfig ? { speculativeConfig: cleanSpecConfig } : {}),
    ...(autoMaxModelLen
      ? { autoMaxModelLen }
      : effInput.maxModelLen !== undefined
        ? { maxModelLen: effInput.maxModelLen }
        : {}),
    ...(allowLongMaxModelLen ? { allowLongMaxModelLen: true } : {}),
    ...(resolvedBatchedTokens !== undefined ? { maxNumBatchedTokens: resolvedBatchedTokens } : {}),
    ...(resolvedMaxSeqs !== undefined ? { maxNumSeqs: resolvedMaxSeqs } : {}),
    ...(effInput.cudagraphMode !== undefined ? { cudagraphMode: effInput.cudagraphMode } : {}),
    ...(ci.useV2ModelRunner !== undefined ? { useV2ModelRunner: ci.useV2ModelRunner } : {}),
    version,
  };

  try {
    const plan = evaluateDeployPlan({
      model: modelForCalc,
      cardId,
      ...sharedCalcOpts,
      tpSize: tp,
      ppSize: pp,
      dpSize: dp,
      ...(parsed.dataParallelSizeLocal !== undefined ? { dpLocalSize: parsed.dataParallelSizeLocal } : {}),
      pcpSize: pcp,
      dcpSize: dcp,
      enableEp: Boolean(ci.enableExpertParallel && specInfo.isMoe),
      ...(effInput.enableSharedExpertDp !== undefined
        ? { enableSharedExpertDp: Boolean(effInput.enableSharedExpertDp) }
        : {}),
      enableEplb,
      gpuMemoryUtilization: u,
      ...(ci.blockSize !== undefined ? { blockSize: ci.blockSize } : {}),
      ...(ci.userSpecifiedBlockSize ? { userSpecifiedBlockSize: true } : {}),
      ...(ci.numSpecTokens !== undefined ? { numSpecTokens: ci.numSpecTokens } : {}),
      ...(ci.cudagraphCaptureSizes !== undefined
        ? { cudagraphCaptureCount: ci.cudagraphCaptureSizes.length }
        : {}),
      enforceEager: parsed.enforceEager,
    });

    const extraHcclBytes =
      Math.max(
        0,
        (doctorReport.hcclEstimate?.totalMaterializedMiB ?? 0) - plan.hcclEstimate.totalMaterializedMiB,
      ) *
      1024 *
      1024;
    const memStats = extractPlanMemoryOverlayStats(plan, extraHcclBytes);
    const hasQ1Blockers = memStats.q1Blocked || doctorReport.hasBlockers || doctorReport.errors.length > 0;
    if (!options?.allowBlocked && hasQ1Blockers) {
      return null;
    }

    const maxNodeRanks = CARD_TO_3D_HARDWARE_MAP[cardId].ranksPerNode;
    const localRanks = Math.min(tp * pp * dp * pcp, maxNodeRanks);
    let validVisibleDevices: number[] | undefined;
    if (
      parsed.visibleDevices &&
      parsed.visibleDevices.length >= localRanks &&
      new Set(parsed.visibleDevices.slice(0, localRanks)).size === localRanks &&
      parsed.visibleDevices
        .slice(0, localRanks)
        .every((d) => Number.isInteger(d) && d >= 0 && d < maxNodeRanks)
    ) {
      validVisibleDevices = parsed.visibleDevices.slice(0, localRanks);
    }

    const payload: HardwareDeployOverlayPayload = {
      modelKey,
      cardId,
      tp,
      pp,
      dp,
      ep: Boolean(ci.enableExpertParallel && specInfo.isMoe),
      totalRanks: tp * pp * dp * pcp,
      cardGiB: plan.card.hbmGiB,
      u,
      weightGiB: memStats.wBytes / GIB,
      kvGiB: memStats.kvBytes / GIB,
      runtimeGiB: memStats.runtimeBytes / GIB,
      oomStatus: memStats.oomStatus,
      headroomOverflow: plan.headroomStatus === "overflow",
      headroomRisk: plan.headroomStatus === "risk",
      ...(hasQ1Blockers ? { q1Blocked: true } : {}),
      ...(validVisibleDevices ? { visibleDevices: validVisibleDevices } : {}),
      calc: {
        ...sharedCalcOpts,
        ...(parsed.dataParallelSizeLocal !== undefined ? { dpLocal: parsed.dataParallelSizeLocal } : {}),
        pcp,
        dcp,
        ...(effInput.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
        ...(enableEplb ? { enableEplb: true } : {}),
        ...(ci.userSpecifiedBlockSize && ci.blockSize !== undefined ? { blockSize: ci.blockSize } : {}),
        ...(ci.numSpecTokens !== undefined && ci.numSpecTokens > 0
          ? { numSpecTokens: ci.numSpecTokens }
          : {}),
      },
    };
    const encoded = encodeHardwareDeployOverlay(payload);
    if (encoded.length > MAX_DEPLOY_OVERLAY_PARAM_CHARS) return null;
    if (!parseHardwareDeployOverlay(encoded)) return null;
    return buildHardwareDeployHref(payload, options?.preserveParams);
  } catch {
    return null;
  }
}

// ─── Overlay v2 协议（多 PP Stage 真实柱高 + 模块级权重解剖 + PD 双池；100% 兼容 v1）────────

export interface WeightAnatomyGiBV2 {
  readonly attn: number;
  readonly dense: number;
  readonly routed: number;
  readonly eplb: number;
  readonly shared: number;
  readonly embed: number;
  readonly norm: number;
  readonly scale: number;
  readonly nz: number;
  readonly engram: number;
}

export interface PpStageBarV2 {
  readonly stage: number;
  readonly wGiB: number;
  readonly kvGiB: number;
  readonly rtGiB?: number | undefined;
  readonly oomStatus?: DeployOverlayOomStatus | undefined;
  readonly anatomy?: WeightAnatomyGiBV2 | undefined;
}

export interface PoolOverlaySliceV2 {
  readonly cardId: AscendCalcCardId;
  readonly weightPrecision?: WeightPrecision | undefined;
  readonly cudagraphMode?: CudaGraphMode | undefined;
  readonly enforceEager?: boolean | undefined;
  readonly numSpecTokens?: number | undefined;
  readonly tp: number;
  readonly pp: number;
  readonly dp: number;
  readonly pcp: number;
  readonly dcp: number;
  readonly ep: boolean;
  readonly dpLocal?: number | undefined;
  readonly enableSharedExpertDp?: boolean | undefined;
  readonly enableEplb?: boolean | undefined;
  readonly numRedundantExperts?: number | undefined;
  readonly maxModelLen?: number | undefined;
  readonly maxNumBatchedTokens?: number | undefined;
  readonly maxNumSeqs?: number | undefined;
  readonly totalRanks: number;
  readonly instanceCount: number;
  /** Keep the nominal SKU intact. The observed logical device total can be lower. */
  readonly cardGiB: number;
  readonly totalDeviceGiB?: number | undefined;
  /** Part of runtimeGiB covered by the 1-u reserve, absent on legacy links. */
  readonly postKvGiB?: number | undefined;
  readonly u: number;
  readonly weightGiB: number;
  readonly kvGiB: number;
  readonly runtimeGiB: number;
  readonly ppStageBars?: readonly PpStageBarV2[] | undefined;
  readonly oomStatus: DeployOverlayOomStatus;
  readonly headroomOverflow?: boolean | undefined;
  readonly headroomRisk?: boolean | undefined;
  readonly q1Blocked?: boolean | undefined;
  readonly visibleDevices?: readonly number[] | undefined;
}

export interface HardwareDeployOverlayPayloadV2 {
  readonly v: 2;
  readonly mode: "single" | "pd";
  readonly modelKey: DeployOverlayModelKey;
  readonly modelDisplayName?: string | undefined;
  readonly pool?: PoolOverlaySliceV2 | undefined;
  readonly prefill?: PoolOverlaySliceV2 | undefined;
  readonly decode?: PoolOverlaySliceV2 | undefined;
  readonly connector?: SupportedPdConnector | undefined;
  readonly transferDirection?: "d-pull" | "p-push" | undefined;
  readonly kvHeadMergeRatio?: number | undefined;
  readonly singleReqTransferMiB?: number | undefined;
  readonly pdCrossBlocked?: boolean | undefined;
  readonly calc?: HardwareDeployCalculatorRoundTrip | undefined;
}

export type HardwareDeployOverlayAny = HardwareDeployOverlayPayload | HardwareDeployOverlayPayloadV2;

const CONNECTOR_TO_WIRE: Readonly<Record<SupportedPdConnector, string>> = {
  MooncakeConnectorV1: "mc1",
  MooncakeLayerwiseConnector: "mcl",
  NixlConnector: "nx",
};

const WIRE_TO_CONNECTOR: Readonly<Record<string, SupportedPdConnector>> = {
  mc1: "MooncakeConnectorV1",
  mcl: "MooncakeLayerwiseConnector",
  nx: "NixlConnector",
  MooncakeConnectorV1: "MooncakeConnectorV1",
  MooncakeLayerwiseConnector: "MooncakeLayerwiseConnector",
  NixlConnector: "NixlConnector",
};

export function weightAnatomyBytesToGiB(anatomy: WeightAnatomyBreakdown): WeightAnatomyGiBV2 {
  return {
    attn: roundGiB(anatomy.attentionBytes / GIB),
    dense: roundGiB(anatomy.denseMlpBytes / GIB),
    routed: roundGiB(anatomy.routedExpertBytes / GIB),
    eplb: roundGiB(anatomy.eplbRedundantBytes / GIB),
    shared: roundGiB(anatomy.sharedExpertBytes / GIB),
    embed: roundGiB(anatomy.embedLmHeadBytes / GIB),
    norm: roundGiB(anatomy.normRouterBytes / GIB),
    scale: roundGiB(anatomy.quantScaleBytes / GIB),
    nz: roundGiB(anatomy.nzPaddingBytes / GIB),
    engram: roundGiB(anatomy.engramNpuBytes / GIB),
  };
}

const WEIGHT_ANATOMY_KEYS = [
  "attn",
  "dense",
  "routed",
  "eplb",
  "shared",
  "embed",
  "norm",
  "scale",
  "nz",
  "engram",
] as const satisfies readonly (keyof WeightAnatomyGiBV2)[];

function encodePoolSliceV2Wire(
  pool: PoolOverlaySliceV2,
  anatomyMode: "all" | "first-only" | "none",
): Record<string, unknown> {
  const wire = encodeCorePoolWire(pool);
  if (pool.weightPrecision !== undefined) wire.wp = pool.weightPrecision;
  if (pool.cudagraphMode !== undefined && pool.cudagraphMode !== "PIECEWISE") {
    wire.cm = pool.cudagraphMode;
  }
  if (pool.enforceEager) wire.ee = 1;
  if (pool.numSpecTokens !== undefined) {
    wire.st = Math.trunc(pool.numSpecTokens);
  }
  if (pool.totalDeviceGiB !== undefined) wire.vg = pool.totalDeviceGiB;
  if (pool.postKvGiB !== undefined) wire.pk = roundGiB(pool.postKvGiB);
  if (pool.pcp > 1) wire.pcp = pool.pcp;
  if (pool.dcp > 1) wire.dcp = pool.dcp;
  if (pool.dpLocal !== undefined) wire.dl = pool.dpLocal;
  if (pool.instanceCount > 1) wire.ic = Math.trunc(pool.instanceCount);
  if (pool.enableSharedExpertDp) wire.sd = 1;
  if (pool.enableEplb) wire.eb = 1;
  if (pool.numRedundantExperts !== undefined && pool.numRedundantExperts > 0) {
    wire.re = Math.trunc(pool.numRedundantExperts);
  }
  if (pool.maxModelLen !== undefined) wire.ml = Math.trunc(pool.maxModelLen);
  if (pool.maxNumBatchedTokens !== undefined) wire.bt = Math.trunc(pool.maxNumBatchedTokens);
  if (pool.maxNumSeqs !== undefined) wire.ms = Math.trunc(pool.maxNumSeqs);
  if (pool.ppStageBars && pool.ppStageBars.length > 0) {
    wire.sb = pool.ppStageBars.map((bar, idx) => {
      const entry: Record<string, unknown> = {
        s: bar.stage,
        w: roundGiB(bar.wGiB),
        kv: roundGiB(bar.kvGiB),
        ...(bar.rtGiB !== undefined ? { rt: roundGiB(bar.rtGiB) } : {}),
        ...(bar.oomStatus !== undefined ? { oom: bar.oomStatus } : {}),
      };
      const includeAn =
        bar.anatomy !== undefined && (anatomyMode === "all" || (anatomyMode === "first-only" && idx === 0));
      if (includeAn && bar.anatomy) {
        entry.an = WEIGHT_ANATOMY_KEYS.map((k) => roundGiB(bar.anatomy![k]));
      }
      return entry;
    });
  }
  return wire;
}

function buildCompactSafetyCalc(calc: HardwareDeployCalculatorRoundTrip): HardwareDeployCalculatorRoundTrip {
  const sanitizedReasons = sanitizeExportBlockReasons(calc.exportBlockReasons);
  const compactReasons = sanitizedReasons
    ? sanitizedReasons.slice(0, 2).map((r) => (r.length > 110 ? `${r.slice(0, 109)}…` : r))
    : undefined;
  return {
    ...(calc.presetId ? { presetId: calc.presetId } : {}),
    ...(calc.weightPrecision ? { weightPrecision: calc.weightPrecision } : {}),
    ...(calc.activationDtype ? { activationDtype: calc.activationDtype } : {}),
    ...(calc.kvCacheDtype ? { kvCacheDtype: calc.kvCacheDtype } : {}),
    ...(calc.weightNzMode !== undefined ? { weightNzMode: calc.weightNzMode } : {}),
    ...(calc.blockSize !== undefined ? { blockSize: calc.blockSize } : {}),
    ...(calc.numSpecTokens !== undefined ? { numSpecTokens: calc.numSpecTokens } : {}),
    ...(calc.maxModelLen !== undefined ? { maxModelLen: calc.maxModelLen } : {}),
    ...(calc.autoMaxModelLen ? { autoMaxModelLen: calc.autoMaxModelLen } : {}),
    ...(calc.allowLongMaxModelLen ? { allowLongMaxModelLen: true } : {}),
    ...(calc.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: calc.hcclBuffsizeMiB } : {}),
    ...(calc.maxNumBatchedTokens !== undefined ? { maxNumBatchedTokens: calc.maxNumBatchedTokens } : {}),
    ...(calc.maxNumSeqs !== undefined ? { maxNumSeqs: calc.maxNumSeqs } : {}),
    ...(calc.cudagraphMode ? { cudagraphMode: calc.cudagraphMode } : {}),
    ...(calc.enforceEager ? { enforceEager: true } : {}),
    ...(calc.useV2ModelRunner !== undefined ? { useV2ModelRunner: calc.useV2ModelRunner } : {}),
    ...(calc.dynamicEplb ? { dynamicEplb: true } : {}),
    ...(calc.enableMlapo !== undefined ? { enableMlapo: calc.enableMlapo } : {}),
    ...(calc.pdGatewayPolicy ? { pdGatewayPolicy: calc.pdGatewayPolicy } : {}),
    ...(calc.pdGatewayApiReplicas !== undefined && calc.pdGatewayApiReplicas > 1
      ? { pdGatewayApiReplicas: calc.pdGatewayApiReplicas }
      : {}),
    ...(calc.payloadGiBps !== undefined && calc.payloadGiBps !== 20
      ? { payloadGiBps: calc.payloadGiBps }
      : {}),
    ...(calc.totalDeviceGiB !== undefined ? { totalDeviceGiB: calc.totalDeviceGiB } : {}),
    ...(calc.weightRevision !== undefined ? { weightRevision: calc.weightRevision } : {}),
    ...(calc.includeVisionEncoder ? { includeVisionEncoder: true } : {}),
    ...(calc.rawConnector ? { rawConnector: safeUrlConnector(calc.rawConnector) } : {}),
    ...(compactReasons && compactReasons.length > 0 ? { exportBlockReasons: compactReasons } : {}),
    ...(calc.version ? { version: calc.version } : {}),
  };
}

export function encodeHardwareDeployOverlayV2(payload: HardwareDeployOverlayPayloadV2): string {
  const hasMandatorySafetyMetadata = Boolean(
    (payload.calc?.exportBlockReasons && payload.calc.exportBlockReasons.length > 0) ||
      payload.calc?.rawConnector ||
      payload.calc?.totalDeviceGiB !== undefined ||
      payload.calc?.weightRevision !== undefined ||
      payload.pool?.totalDeviceGiB !== undefined ||
      payload.prefill?.totalDeviceGiB !== undefined ||
      payload.decode?.totalDeviceGiB !== undefined,
  );

  const buildWire = (
    anatomyMode: "all" | "first-only" | "none" | "drop-bars",
    calcMode: "full" | "compact-safety" | "none",
  ): string => {
    const encodeSlice = (slice: PoolOverlaySliceV2): Record<string, unknown> => {
      if (anatomyMode === "drop-bars") {
        const { ppStageBars: _dropped, ...rest } = slice;
        return encodePoolSliceV2Wire(rest, "none");
      }
      return encodePoolSliceV2Wire(slice, anatomyMode);
    };
    const wire: Record<string, unknown> = {
      v: 2,
      md: payload.mode === "pd" ? "pd" : "s",
      m: payload.modelKey,
    };
    if (payload.modelDisplayName) {
      const safeName = payload.modelDisplayName.trim().slice(0, 80);
      if (safeName) wire.dn = safeName;
    }
    if (payload.mode === "pd") {
      if (payload.prefill) wire.pf = encodeSlice(payload.prefill);
      if (payload.decode) wire.dc = encodeSlice(payload.decode);
      if (payload.connector) wire.cn = CONNECTOR_TO_WIRE[payload.connector];
      if (payload.transferDirection) wire.td = payload.transferDirection === "p-push" ? "push" : "pull";
      if (payload.kvHeadMergeRatio !== undefined && Number.isFinite(payload.kvHeadMergeRatio)) {
        wire.mr = Number(payload.kvHeadMergeRatio.toFixed(2));
      }
      if (payload.singleReqTransferMiB !== undefined && Number.isFinite(payload.singleReqTransferMiB)) {
        wire.xm = Number(Math.max(0, payload.singleReqTransferMiB).toFixed(2));
      }
      if (payload.pdCrossBlocked) wire.xb = 1;
    } else if (payload.pool) {
      wire.pl = encodeSlice(payload.pool);
    }
    if (calcMode !== "none" && payload.calc) {
      const calcSrc = calcMode === "compact-safety" ? buildCompactSafetyCalc(payload.calc) : payload.calc;
      const cc = encodeCalcRoundTripWire(calcSrc);
      if (Object.keys(cc).length > 0) wire.cc = cc;
    }
    return encodeBase64UrlUtf8(JSON.stringify(wire));
  };

  const strategies: readonly (readonly [
    "all" | "first-only" | "none" | "drop-bars",
    "full" | "compact-safety" | "none",
  ])[] = hasMandatorySafetyMetadata
    ? [
        ["all", "full"],
        ["first-only", "full"],
        ["none", "full"],
        ["drop-bars", "full"],
        ["drop-bars", "compact-safety"],
      ]
    : [
        ["all", "full"],
        ["first-only", "full"],
        ["none", "full"],
        ["drop-bars", "full"],
        ["none", "none"],
        ["drop-bars", "none"],
      ];

  for (const [mode, calcMode] of strategies) {
    const encoded = buildWire(mode, calcMode);
    if (encoded.length <= MAX_DEPLOY_OVERLAY_PARAM_CHARS) return encoded;
  }
  if (hasMandatorySafetyMetadata) {
    throw new Error(
      "Hardware deploy overlay exceeds 4096-char budget while preserving mandatory safety metadata",
    );
  }
  return buildWire("drop-bars", "none");
}

function parsePoolSliceV2Wire(raw: unknown): PoolOverlaySliceV2 | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const core = parseCorePoolWire(obj);
  if (!core) return null;

  const weightPrecision = obj.wp === undefined ? undefined : parseWireEnum(obj.wp, ALLOWED_PRECISIONS);
  if (weightPrecision === null) return null;
  const cudagraphMode = obj.cm === undefined ? undefined : parseWireEnum(obj.cm, ALLOWED_CUDAGRAPH_MODES);
  if (cudagraphMode === null) return null;
  const enforceEager = parseOptionalWireBool(obj.ee, false);
  if (enforceEager === null) return null;
  const numSpecTokens = obj.st === undefined ? undefined : parseBoundedInt(obj.st, 0, 64);
  if (numSpecTokens === null) return null;

  let instanceCount = 1;
  if (obj.ic !== undefined) {
    const ic = parseBoundedInt(obj.ic, 1, 256);
    if (ic === null) return null;
    instanceCount = ic;
  }

  const totalDeviceGiB = obj.vg;
  if (
    totalDeviceGiB !== undefined &&
    (typeof totalDeviceGiB !== "number" ||
      !Number.isFinite(totalDeviceGiB) ||
      totalDeviceGiB < 1 / GIB ||
      totalDeviceGiB > core.cardGiB)
  )
    return null;
  const postKvGiB = obj.pk === undefined ? undefined : parseBoundedGib(obj.pk);
  if (postKvGiB === null || (postKvGiB !== undefined && postKvGiB > core.runtimeGiB)) return null;
  const maxModelLen = obj.ml === undefined ? undefined : parseBoundedInt(obj.ml, 32, 1_048_576);
  if (maxModelLen === null) return null;
  const maxNumBatchedTokens = obj.bt === undefined ? undefined : parseBoundedInt(obj.bt, 1, 1_048_576);
  if (maxNumBatchedTokens === null) return null;
  const maxNumSeqs = obj.ms === undefined ? undefined : parseBoundedInt(obj.ms, 1, 65_536);
  if (maxNumSeqs === null) return null;
  let ppStageBars: PpStageBarV2[] | undefined;
  if (obj.sb !== undefined) {
    if (!Array.isArray(obj.sb) || obj.sb.length === 0 || obj.sb.length > 64) return null;
    const bars: PpStageBarV2[] = [];
    for (const item of obj.sb) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const b = item as Record<string, unknown>;
      const stage = parseBoundedInt(b.s, 0, 63);
      const wGiB = parseBoundedGib(b.w);
      const barKvGiB = parseBoundedGib(b.kv);
      if (stage === null || wGiB === null || barKvGiB === null) return null;
      let anatomy: WeightAnatomyGiBV2 | undefined;
      if (b.an !== undefined) {
        if (!Array.isArray(b.an) || b.an.length !== WEIGHT_ANATOMY_KEYS.length) return null;
        const parsedAnatomy: Record<string, number> = {};
        for (let i = 0; i < WEIGHT_ANATOMY_KEYS.length; i += 1) {
          const parsedVal = parseBoundedGib(b.an[i]);
          if (parsedVal === null) return null;
          parsedAnatomy[WEIGHT_ANATOMY_KEYS[i]!] = parsedVal;
        }
        anatomy = parsedAnatomy as unknown as WeightAnatomyGiBV2;
      }
      const rtGiB = b.rt === undefined ? undefined : parseBoundedGib(b.rt);
      const oomStatus = b.oom === undefined ? undefined : parseWireEnum(b.oom, ALLOWED_OOM_STATUSES);
      if (rtGiB === null || (rtGiB !== undefined && rtGiB < (postKvGiB ?? 0)) || oomStatus === null)
        return null;
      bars.push({
        stage,
        wGiB,
        kvGiB: barKvGiB,
        ...(rtGiB !== undefined ? { rtGiB } : {}),
        ...(oomStatus !== undefined ? { oomStatus } : {}),
        ...(anatomy ? { anatomy } : {}),
      });
    }
    ppStageBars = bars;
  }

  return {
    cardId: core.cardId,
    ...(weightPrecision !== undefined ? { weightPrecision } : {}),
    ...(cudagraphMode !== undefined ? { cudagraphMode } : {}),
    ...(enforceEager ? { enforceEager: true } : {}),
    ...(numSpecTokens !== undefined ? { numSpecTokens } : {}),
    tp: core.tp,
    pp: core.pp,
    dp: core.dp,
    pcp: core.pcp,
    dcp: core.dcp,
    ep: core.ep,
    ...(core.dpLocal !== undefined ? { dpLocal: core.dpLocal } : {}),
    ...(core.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
    ...(core.enableEplb ? { enableEplb: true } : {}),
    ...(core.numRedundantExperts !== undefined ? { numRedundantExperts: core.numRedundantExperts } : {}),
    ...(maxModelLen !== undefined ? { maxModelLen } : {}),
    ...(maxNumBatchedTokens !== undefined ? { maxNumBatchedTokens } : {}),
    ...(maxNumSeqs !== undefined ? { maxNumSeqs } : {}),
    totalRanks: core.totalRanks,
    instanceCount,
    cardGiB: core.cardGiB,
    ...(totalDeviceGiB !== undefined ? { totalDeviceGiB } : {}),
    ...(postKvGiB !== undefined ? { postKvGiB } : {}),
    u: core.u,
    weightGiB: core.weightGiB,
    kvGiB: core.kvGiB,
    runtimeGiB: core.runtimeGiB,
    ...(ppStageBars ? { ppStageBars } : {}),
    oomStatus: core.oomStatus,
    ...(core.headroomOverflow ? { headroomOverflow: true } : {}),
    ...(core.headroomRisk ? { headroomRisk: true } : {}),
    ...(core.q1Blocked ? { q1Blocked: true } : {}),
    ...(core.visibleDevices ? { visibleDevices: core.visibleDevices } : {}),
  };
}

function parseCalcRoundTripWire(raw: unknown): HardwareDeployCalculatorRoundTrip | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const calc: Record<string, unknown> = {};
  return decodeCalcWireFields(raw as Record<string, unknown>, calc, false)
    ? (calc as HardwareDeployCalculatorRoundTrip)
    : null;
}

export function parseHardwareDeployOverlayV2(
  raw: string | null | undefined,
): HardwareDeployOverlayPayloadV2 | null {
  const obj = decodeBase64UrlJsonObject(raw);
  if (!obj || obj.v !== 2) return null;

  const mode = obj.md === "pd" ? "pd" : obj.md === "s" ? "single" : null;
  const wireModelRedirected =
    typeof obj.m === "string" && Object.hasOwn(LEGACY_WIRE_MODEL_KEY_REDIRECTS, obj.m);
  const modelKey = parseWireModelKey(obj.m);
  if (!mode || !modelKey) return null;

  let calc: HardwareDeployCalculatorRoundTrip | undefined;
  let pidRedirected = false;
  if (obj.cc !== undefined) {
    const parsedCalc = parseCalcRoundTripWire(obj.cc);
    if (!parsedCalc) return null;
    const rawCcPid =
      obj.cc && typeof obj.cc === "object" && !Array.isArray(obj.cc)
        ? (obj.cc as Record<string, unknown>).pid
        : undefined;
    pidRedirected =
      typeof rawCcPid === "string" && Boolean(resolveLegacyPresetRedirect(rawCcPid, "workbench"));
    if (wireModelRedirected || pidRedirected) {
      const { weightRevision: _wr, cliModelName: _mn, ...restCalc } = parsedCalc;
      calc = Object.keys(restCalc).length > 0 ? restCalc : undefined;
    } else {
      calc = parsedCalc;
    }
  }

  let modelDisplayName: string | undefined;
  if (obj.dn !== undefined) {
    if (typeof obj.dn !== "string") return null;
    if (!wireModelRedirected && !pidRedirected) {
      const trimmed = obj.dn.trim().slice(0, 80);
      if (trimmed) modelDisplayName = trimmed;
    }
  }

  if (mode === "single") {
    const pool = parsePoolSliceV2Wire(obj.pl);
    if (!pool) return null;
    return {
      v: 2,
      mode: "single",
      modelKey,
      ...(modelDisplayName ? { modelDisplayName } : {}),
      pool,
      ...(calc ? { calc } : {}),
    };
  }

  const prefill = parsePoolSliceV2Wire(obj.pf);
  const decode = parsePoolSliceV2Wire(obj.dc);
  if (!prefill || !decode) return null;

  let connector: SupportedPdConnector | undefined;
  if (obj.cn !== undefined) {
    if (typeof obj.cn !== "string" || !WIRE_TO_CONNECTOR[obj.cn]) return null;
    connector = WIRE_TO_CONNECTOR[obj.cn];
  }

  let transferDirection: "d-pull" | "p-push" | undefined;
  if (obj.td !== undefined) {
    if (obj.td === "pull" || obj.td === "d-pull") transferDirection = "d-pull";
    else if (obj.td === "push" || obj.td === "p-push") transferDirection = "p-push";
    else return null;
  }

  const kvHeadMergeRatio = obj.mr === undefined ? undefined : parseBoundedFloat(obj.mr, 0, 64, 2, true);
  if (kvHeadMergeRatio === null) return null;

  const singleReqTransferMiB = obj.xm === undefined ? undefined : parseBoundedFloat(obj.xm, 0, 1_048_576, 2);
  if (singleReqTransferMiB === null) return null;

  const pdCrossBlocked = parseOptionalWireBool(obj.xb, false);
  if (pdCrossBlocked === null) return null;

  return {
    v: 2,
    mode: "pd",
    modelKey,
    ...(modelDisplayName ? { modelDisplayName } : {}),
    prefill,
    decode,
    ...(connector ? { connector } : {}),
    ...(transferDirection ? { transferDirection } : {}),
    ...(kvHeadMergeRatio !== undefined ? { kvHeadMergeRatio } : {}),
    ...(singleReqTransferMiB !== undefined ? { singleReqTransferMiB } : {}),
    ...(pdCrossBlocked ? { pdCrossBlocked: true } : {}),
    ...(calc ? { calc } : {}),
  };
}

export function isHardwareDeployOverlayV2(
  payload: HardwareDeployOverlayAny,
): payload is HardwareDeployOverlayPayloadV2 {
  return "v" in payload && payload.v === 2;
}

/**
 * 统一解析 v1 与 v2 Overlay 参数（供 `qwen-frame.ts` 与前端路由复用）。
 */
export function parseHardwareDeployOverlayAny(
  raw: string | null | undefined,
): HardwareDeployOverlayAny | null {
  return parseHardwareDeployOverlayV2(raw) ?? parseHardwareDeployOverlay(raw);
}

export function encodeHardwareDeployOverlayAny(payload: HardwareDeployOverlayAny): string {
  return isHardwareDeployOverlayV2(payload)
    ? encodeHardwareDeployOverlayV2(payload)
    : encodeHardwareDeployOverlay(payload);
}

/**
 * 将 Overlay v2 中的任意单池切片（`pool` / `prefill` / `decode`）归一化为兼容的 `HardwareDeployOverlayPayload`，
 * 以便无缝复用 `computeHardwareNodeSlotLayout` / `computeRankShardSummary` / `buildCalculatorReturnToFromDeploy`。
 * 显式剥离 `v2.calc` 中的池级并行/EPLB/共享专家字段，防止 PD 模式下 P 池参数串入 D 池。
 */
export function poolSliceV2ToLegacyPayload(
  v2: HardwareDeployOverlayPayloadV2,
  slice: PoolOverlaySliceV2,
): HardwareDeployOverlayPayload {
  const {
    dpLocal: _dropDpLocal,
    pcp: _dropPcp,
    dcp: _dropDcp,
    enableSharedExpertDp: _dropSedp,
    enableEplb: _dropEplb,
    numRedundantExperts: _dropRedExp,
    totalDeviceGiB: _dropTotalDeviceGiB,
    ...sharedCalc
  } = v2.calc ?? {};
  const mergedCalc: HardwareDeployCalculatorRoundTrip = {
    ...sharedCalc,
    ...(slice.weightPrecision !== undefined ? { weightPrecision: slice.weightPrecision } : {}),
    ...(slice.cudagraphMode !== undefined ? { cudagraphMode: slice.cudagraphMode } : {}),
    ...(slice.enforceEager !== undefined ? { enforceEager: slice.enforceEager } : {}),
    ...(slice.numSpecTokens !== undefined && (v2.mode === "single" || slice === v2.decode)
      ? { numSpecTokens: slice.numSpecTokens }
      : {}),
    ...(slice.totalDeviceGiB !== undefined ? { totalDeviceGiB: slice.totalDeviceGiB } : {}),
    ...(slice.dpLocal !== undefined ? { dpLocal: slice.dpLocal } : {}),
    ...(slice.pcp > 1 ? { pcp: slice.pcp } : {}),
    ...(slice.dcp > 1 ? { dcp: slice.dcp } : {}),
    ...(slice.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
    ...(slice.enableEplb ? { enableEplb: true } : {}),
    ...(slice.numRedundantExperts !== undefined && slice.numRedundantExperts > 0
      ? { numRedundantExperts: slice.numRedundantExperts }
      : {}),
    ...(slice.maxModelLen !== undefined ? { maxModelLen: slice.maxModelLen } : {}),
    ...(slice.maxNumBatchedTokens !== undefined ? { maxNumBatchedTokens: slice.maxNumBatchedTokens } : {}),
    ...(slice.maxNumSeqs !== undefined ? { maxNumSeqs: slice.maxNumSeqs } : {}),
  };
  return buildLegacyOverlayFromPool(v2.modelKey, slice, mergedCalc as Record<string, unknown>);
}

/**
 * 从 v1 或 v2 载荷中提取主池的兼容 `HardwareDeployOverlayPayload`（v2 单池取 `pool`，v2 PD 取 `prefill`）。
 */
export function extractPrimaryOverlayPayload(
  payload: HardwareDeployOverlayAny,
): HardwareDeployOverlayPayload {
  if (!isHardwareDeployOverlayV2(payload)) return payload;
  const primary = payload.mode === "pd" ? (payload.prefill ?? payload.decode)! : payload.pool!;
  return poolSliceV2ToLegacyPayload(payload, primary);
}

/**
 * 从单池 `DeployPlanReport` 构造 Overlay v2 池切片（含每 PP Stage 真实柱高与 10 桶模块级权重解剖）。
 */
export function buildPoolOverlaySliceFromPlan(
  plan: DeployPlanReport,
  options?: {
    readonly instanceCount?: number | undefined;
    readonly visibleDevices?: readonly number[] | undefined;
  },
): PoolOverlaySliceV2 {
  const s = plan.inputSummary;
  const memStats = extractPlanMemoryOverlayStats(plan);
  const ppStageBars: PpStageBarV2[] | undefined = plan.fourQuestions.q2Capacity.ppStageSlices?.map(
    (slice) => {
      const bytes = rankMemoryBudget(plan, slice);
      const rt = bytes.runtime + bytes.postKv;
      // Only send overrides. Most stages share the non-weight costs and verdict.
      return {
        stage: slice.stageIndex,
        wGiB: roundGiB(bytes.weight / GIB),
        kvGiB: roundGiB(bytes.kv / GIB),
        ...(rt !== memStats.runtimeBytes ? { rtGiB: roundGiB(rt / GIB) } : {}),
        ...(slice.oomStatus !== plan.fourQuestions.q2Capacity.oomStatus
          ? { oomStatus: slice.oomStatus }
          : {}),
        anatomy: weightAnatomyBytesToGiB(slice.weightAnatomy),
      };
    },
  );
  return {
    cardId: plan.card.id,
    weightPrecision: s.weightPrecision,
    ...(s.cudagraphMode ? { cudagraphMode: s.cudagraphMode } : {}),
    ...(s.enforceEager || s.cudagraphMode === "NONE" ? { enforceEager: true } : {}),
    ...(s.numSpecTokens > 0 ? { numSpecTokens: s.numSpecTokens } : {}),
    tp: s.tpSize,
    pp: s.ppSize,
    dp: s.dpSize,
    pcp: s.pcpSize,
    dcp: s.dcpSize,
    ep: s.enableEp,
    ...(s.dpLocalSize !== undefined ? { dpLocal: s.dpLocalSize } : {}),
    ...(s.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
    ...(s.enableEplb ? { enableEplb: true } : {}),
    ...(s.numRedundantExperts !== undefined && s.numRedundantExperts > 0
      ? { numRedundantExperts: s.numRedundantExperts }
      : {}),
    ...(s.maxModelLen !== undefined ? { maxModelLen: s.maxModelLen } : {}),
    ...(s.maxNumBatchedTokens !== undefined ? { maxNumBatchedTokens: s.maxNumBatchedTokens } : {}),
    ...(s.maxNumSeqs !== undefined ? { maxNumSeqs: s.maxNumSeqs } : {}),
    totalRanks: s.tpSize * s.ppSize * s.dpSize * s.pcpSize,
    instanceCount: Math.max(1, Math.trunc(options?.instanceCount ?? 1)),
    cardGiB: plan.card.hbmGiB,
    ...(s.totalDeviceGiB !== undefined ? { totalDeviceGiB: s.totalDeviceGiB } : {}),
    postKvGiB: roundGiB(memStats.postKvBytes / GIB),
    u: s.gpuMemoryUtilization,
    weightGiB: roundGiB(memStats.wBytes / GIB),
    kvGiB: roundGiB(memStats.kvBytes / GIB),
    runtimeGiB: roundGiB(memStats.runtimeBytes / GIB),
    ...(ppStageBars && ppStageBars.length > 0 ? { ppStageBars } : {}),
    oomStatus: memStats.oomStatus,
    ...(plan.headroomStatus === "overflow" ? { headroomOverflow: true } : {}),
    ...(plan.headroomStatus === "risk" ? { headroomRisk: true } : {}),
    ...(memStats.q1Blocked ? { q1Blocked: true } : {}),
    visibleDevices: options?.visibleDevices ?? plan.placement.order,
  };
}

export function buildOverlayV2FromSinglePlan(
  plan: DeployPlanReport,
  options: {
    readonly modelKey: DeployOverlayModelKey;
    readonly modelDisplayName?: string | undefined;
    readonly instanceCount?: number | undefined;
    readonly visibleDevices?: readonly number[] | undefined;
    readonly calc?: HardwareDeployCalculatorRoundTrip | undefined;
  },
): HardwareDeployOverlayPayloadV2 {
  return {
    v: 2,
    mode: "single",
    modelKey: options.modelKey,
    ...(options.modelDisplayName ? { modelDisplayName: options.modelDisplayName } : {}),
    pool: buildPoolOverlaySliceFromPlan(plan, {
      ...(options.instanceCount !== undefined ? { instanceCount: options.instanceCount } : {}),
      visibleDevices: options.visibleDevices,
    }),
    ...(options.calc ? { calc: options.calc } : {}),
  };
}

export function buildOverlayV2FromPdReport(
  report: PdDeployPlanReport,
  options: {
    readonly modelKey: DeployOverlayModelKey;
    readonly modelDisplayName?: string | undefined;
    readonly prefillVisibleDevices?: readonly number[] | undefined;
    readonly decodeVisibleDevices?: readonly number[] | undefined;
    readonly decodeNumSpecTokens?: number | undefined;
    readonly calc?: HardwareDeployCalculatorRoundTrip | undefined;
  },
): HardwareDeployOverlayPayloadV2 {
  return {
    v: 2,
    mode: "pd",
    modelKey: options.modelKey,
    modelDisplayName: options.modelDisplayName ?? report.model.displayName,
    prefill: buildPoolOverlaySliceFromPlan(report.prefillPlan, {
      instanceCount: report.clusterTotals.prefillInstances,
      visibleDevices: options.prefillVisibleDevices,
    }),
    decode: {
      ...buildPoolOverlaySliceFromPlan(report.decodePlan, {
        instanceCount: report.clusterTotals.decodeInstances,
        visibleDevices: options.decodeVisibleDevices,
      }),
      ...(options.decodeNumSpecTokens === 0 ? { numSpecTokens: 0 } : {}),
    },
    connector: report.connector,
    transferDirection: report.kvHandoffAccounting.transferDirection,
    kvHeadMergeRatio: report.kvHandoffAccounting.kvHeadMergeRatio,
    singleReqTransferMiB: Number(report.kvHandoffAccounting.singleReqTransferMiBAtMaxLen.toFixed(2)),
    ...(report.crossPoolChecks.verdict === "blocked" ||
    (options.calc?.rawConnector && !normalizeSupportedPdConnector(options.calc.rawConnector))
      ? { pdCrossBlocked: true }
      : {}),
    ...(options.calc ? { calc: options.calc } : {}),
  };
}

/**
 * 构建 Overlay v2 3D 硬件舞台深链：
 * - `mode === "pd"` 默认进入 `level=pd-overview`
 * - 单池多机（`nodeCount > 1`）默认进入 `level=cluster`
 * - 单池单机默认进入 `level=2`
 */
export function buildHardwareDeployHrefV2(
  payload: HardwareDeployOverlayPayloadV2,
  preserveParams?: URLSearchParams,
  customModelCompact?: string | null,
): string {
  const primary = extractPrimaryOverlayPayload(payload);
  const mapping = CARD_TO_3D_HARDWARE_MAP[primary.cardId];
  const layout = computeHardwareNodeSlotLayout(primary);
  const defaultLevel = payload.mode === "pd" ? "pd-overview" : layout.nodeCount > 1 ? "cluster" : "2";
  const rawRank = preserveParams?.get("rank")?.trim();
  let validRank: number | undefined;
  if (rawRank && /^\d{1,4}$/.test(rawRank)) {
    const parsed = Number(rawRank);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed < primary.totalRanks) {
      validRank = parsed;
    }
  }
  const rawNode = preserveParams?.get("node")?.trim();
  let validNode: number | undefined;
  if (rawNode && /^\d{1,4}$/.test(rawNode)) {
    const parsed = Number(rawNode);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed < layout.nodeCount) {
      validNode = parsed;
    }
  } else if (validRank !== undefined && layout.nodeCount > 1) {
    validNode = Math.floor(validRank / layout.ranksPerNode);
  }
  return assembleHardwareDeployHref({
    modelKey: payload.modelKey,
    hardwareModel: mapping.hardwareModel,
    level: defaultLevel,
    encoded: encodeHardwareDeployOverlayV2(payload),
    preserveParams,
    customModelCompact,
    rank: validRank,
    node: validNode,
  });
}

export function buildCalculatorReturnToFromDeployAny(
  payload: HardwareDeployOverlayAny,
  preserveParams?: URLSearchParams,
): string {
  const baseHref = buildCalculatorReturnToFromDeploy(extractPrimaryOverlayPayload(payload), preserveParams);
  if (!isHardwareDeployOverlayV2(payload)) return baseHref;
  const idx = baseHref.indexOf("?");
  const params = new URLSearchParams(idx >= 0 ? baseHref.slice(idx + 1) : "");
  if (payload.mode !== "pd") {
    if (payload.pool && payload.pool.instanceCount > 1) {
      params.set("replicas", String(payload.pool.instanceCount));
    }
    return `/tools?${params.toString()}`;
  }
  params.set("topology", "pd");
  if (payload.prefill) {
    params.set("pCount", String(payload.prefill.instanceCount));
  }
  if (payload.decode) {
    const d = payload.decode;
    const p = payload.prefill;
    if (d.visibleDevices || p?.visibleDevices)
      params.set("d.visibleDevices", d.visibleDevices?.join(",") ?? "");
    params.set("dCount", String(d.instanceCount));
    if (d.cardId !== p?.cardId) params.set("d.card", d.cardId);
    const pPrecision = p?.weightPrecision ?? payload.calc?.weightPrecision;
    if (d.weightPrecision && d.weightPrecision !== pPrecision) {
      params.set("d.precision", d.weightPrecision);
    }
    const pCg = p?.cudagraphMode ?? payload.calc?.cudagraphMode ?? "PIECEWISE";
    const dCg = d.cudagraphMode ?? "PIECEWISE";
    if (dCg !== pCg) params.set("d.cudagraph", dCg);
    const pEager = Boolean(p?.enforceEager || payload.calc?.enforceEager || pCg === "NONE");
    const dEager = Boolean(d.enforceEager || dCg === "NONE");
    if (dEager !== pEager) params.set("d.eager", dEager ? "1" : "0");
    if (
      d.numSpecTokens !== undefined ||
      payload.calc?.speculativeConfig ||
      payload.calc?.numSpecTokens !== undefined
    ) {
      params.set("d.specTokens", String(d.numSpecTokens ?? 0));
      if (!d.numSpecTokens) params.delete("specConfig");
    }
    params.set("d.tp", String(d.tp));
    params.set("d.pp", String(d.pp));
    params.set("d.dp", String(d.dp));
    if (d.dpLocal !== undefined) params.set("d.dpLocal", String(d.dpLocal));
    if (d.pcp > 1 || (payload.prefill && d.pcp !== payload.prefill.pcp)) params.set("d.pcp", String(d.pcp));
    if (d.dcp > 1 || (payload.prefill && d.dcp !== payload.prefill.dcp)) params.set("d.dcp", String(d.dcp));
    params.set("d.ep", d.ep ? "1" : "0");
    if (d.maxNumSeqs !== undefined) params.set("d.maxSeqs", String(d.maxNumSeqs));
    if (d.maxNumBatchedTokens !== undefined) params.set("d.batchTokens", String(d.maxNumBatchedTokens));
    params.set("d.u", formatUtilizationParam(d.u));
    if (d.totalDeviceGiB !== undefined && Number.isFinite(d.totalDeviceGiB) && d.totalDeviceGiB > 0) {
      params.set("d.hbm", String(Number(d.totalDeviceGiB.toFixed(4))));
    }
    if (d.maxModelLen !== undefined) params.set("d.maxLen", String(d.maxModelLen));
  }
  const effectiveConnector = payload.calc?.rawConnector
    ? safeUrlConnector(payload.calc.rawConnector)
    : payload.connector;
  if (effectiveConnector) {
    params.set("connector", effectiveConnector);
  }
  return `/tools?${params.toString()}`;
}
