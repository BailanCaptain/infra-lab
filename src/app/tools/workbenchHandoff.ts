import {
  DOCTOR_PRESETS,
  FULL_SINGLE_DOCTOR_PRESETS,
  MINIMAL_DOCTOR_PRESETS,
  PD_DOCTOR_PRESETS,
} from "../../sim/doctor/presets";
import {
  ASCEND_CALC_CARDS,
  type AscendCalcCardId,
  type DoctorModelTraitOverride,
  evaluateWave3ModelGate,
  extractDoctorModelTraitsFromSpec,
  type KvCacheDtype,
  resolveDoctorModelTraits,
  sanitizeCliModelName,
  sanitizeSpeculativeConfigRecord,
  type Wave3ModelGateResult,
  type WeightPrecision,
} from "../../sim/modelspec/deployCalculator";
import { extractStructuralHfConfig } from "../../sim/modelspec/extractStructuralHfConfig";
import { type CaptureSettings, captureSettings } from "../../sim/modelspec/graphCapture";
import { resolveLegacyPresetRedirect } from "../../sim/modelspec/legacyRedirects";
import { EXTENDED_MODEL_PRESETS } from "../../sim/modelspec/modelResolution";
import { KV_CACHE_DTYPES, WEIGHT_PRECISION_IDS } from "../../sim/modelspec/precisions";
import { MODEL_PRESETS } from "../../sim/modelspec/presets";
import {
  ASCEND_TARGET_VERSIONS,
  type AscendFamily,
  type AscendTargetVersion,
  type CudaGraphMode,
  isAscendTargetVersion,
  normalizeAscendTargetVersionInput,
  type RuleVersion,
  type VersionProvenance,
} from "../../sim/rules";
import {
  measurePostNeutralizationLength,
  sanitizeDiagnosticText,
  stripBoundedHtmlComments,
  stripDiagnosticControlAndInvisibleChars,
} from "../../sim/shared/diagnosticSanitizer";
import { stripTerminalControlSequences } from "../../sim/shared/yamlRedactor";
import type { ChatAnalysisPayload } from "../wiki/chat-controller";
import {
  type DoctorModelHintKey,
  type DoctorShareLinkResult,
  decodeDoctorCommandParam,
  encodeDoctorCommandParam,
  hasInvalidDoctorCommandChars,
  type LegacyUpgradeFromVersion,
  MAX_DOCTOR_COMMAND_CHARS,
  MAX_WORKBENCH_SHARE_URL_CHARS,
  validateAndSanitizeDoctorCommands,
} from "./quickDoctorLink";
import {
  createWorkbenchHandoffStore,
  type DoctorHandoffPayload,
  preserveWikiBackParams,
  resolveToolsBackTarget,
  type ToolsBackTarget,
  workbenchHandoffStore,
} from "./workbenchHandoffStore";

export {
  createWorkbenchHandoffStore,
  type DoctorHandoffPayload,
  type DoctorModelHintKey,
  type DoctorModelTraitOverride,
  type DoctorShareLinkResult,
  decodeDoctorCommandParam,
  encodeDoctorCommandParam,
  extractDoctorModelTraitsFromSpec,
  type LegacyUpgradeFromVersion,
  MAX_DOCTOR_COMMAND_CHARS,
  MAX_WORKBENCH_SHARE_URL_CHARS,
  preserveWikiBackParams,
  resolveDoctorModelTraits,
  resolveToolsBackTarget,
  sanitizeDiagnosticText,
  stripDiagnosticControlAndInvisibleChars,
  stripTerminalControlSequences,
  type ToolsBackTarget,
  workbenchHandoffStore,
};

const ALLOWED_PRECISIONS = new Set<WeightPrecision>(WEIGHT_PRECISION_IDS);

const ALLOWED_KV_DTYPES = new Set<KvCacheDtype>(KV_CACHE_DTYPES);
function isValidParallelSize(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 1 && n <= 64;
}
const ALLOWED_CUDAGRAPH_MODES = new Set<CudaGraphMode>([
  "NONE",
  "PIECEWISE",
  "FULL_DECODE_ONLY",
  "FULL",
  "FULL_AND_PIECEWISE",
]);
const ALLOWED_CARDS = new Set<AscendCalcCardId>(ASCEND_CALC_CARDS.map((c) => c.id));
const ALLOWED_PRESETS = new Set<string>([
  "qwen3-0.6b",
  "qwen3-8b",
  "qwen3-30b-a3b",
  "qwen3-32b",
  "deepseek-v4-1-flash",
  "glm-5-3-flash",
  "glm-5.2-w8a8-challenge",
  ...MODEL_PRESETS.map((p) => p.id),
  ...EXTENDED_MODEL_PRESETS.map((e) => e.id),
]);
const ALLOWED_HARDWARE_FAMILIES = new Set<AscendFamily>(["A2", "A3", "310P", "A5"]);
const ALLOWED_RULE_VERSIONS = new Set<AscendTargetVersion>(ASCEND_TARGET_VERSIONS);
const ALLOWED_UPGRADE_FROM_VERSIONS = new Set<LegacyUpgradeFromVersion>([
  "v0.23.0",
  "v0.26.0rc",
  "v0.30.0",
  "v0.32.0rc",
]);
const ALLOWED_DOCTOR_TOPOLOGIES = new Set<"single" | "pd">(["single", "pd"]);

const ALLOWED_DOCTOR_HINTS = new Set<DoctorModelHintKey>([
  "auto",
  "qwen3-0.6b",
  "qwen3-8b",
  "qwen3-30b-a3b",
  "qwen3-32b",
  "deepseek-v4-1-flash",
  "glm-5-3-flash",
]);
const ALLOWED_DOCTOR_PRESETS = new Set<string>(DOCTOR_PRESETS.map((p) => p.id));

export interface CalculatorQueryOverrides extends CaptureSettings {
  topology?: "colocated" | "pd" | undefined;
  subMode?: "static" | "script" | "reconcile" | undefined;
  presetId?: string | undefined;
  cliModelName?: string | undefined;
  cardId?: AscendCalcCardId | undefined;
  weightPrecision?: WeightPrecision | undefined;
  activationDtype?: "bfloat16" | "float16" | undefined;
  kvCacheDtype?: KvCacheDtype | undefined;
  indexerKvDtype?: "int8" | undefined;
  weightNzMode?: 0 | 1 | 2 | undefined;
  enableMlapo?: boolean | undefined;
  tpSize?: number | undefined;
  ppSize?: number | undefined;
  dpSize?: number | undefined;
  dpLocalSize?: number | undefined;
  pcpSize?: number | undefined;
  dcpSize?: number | undefined;
  enableEp?: boolean | undefined;
  enableSharedExpertDp?: boolean | undefined;
  enableEplb?: boolean | undefined;
  numRedundantExperts?: number | undefined;
  gpuMemoryUtilization?: number | undefined;
  blockSize?: number | undefined;
  numSpecTokens?: number | undefined;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  maxModelLen?: number | undefined;
  autoMaxModelLen?: "auto" | "-1" | undefined;
  allowLongMaxModelLen?: boolean | undefined;
  hcclBuffsizeMiB?: number | undefined;
  maxNumBatchedTokens?: number | undefined;
  maxNumSeqs?: number | undefined;
  cudagraphMode?: CudaGraphMode | undefined;
  enforceEager?: boolean | undefined;
  prefillTokens?: number | undefined;
  decodeBatchSize?: number | undefined;
  decodeContextLen?: number | undefined;
  version?: AscendTargetVersion | undefined;
  versionProvenance?: VersionProvenance<AscendTargetVersion> | undefined;
}

function parseStrictBoundedInt(
  raw: string | null,
  min: number,
  max: number,
  trim = false,
): number | undefined {
  const s = trim ? raw?.trim() : raw;
  if (!s || !/^\d+$/.test(s)) return undefined;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : undefined;
}

function parseQueryBoolTri(raw: string | null, trimLower = false): boolean | undefined {
  const v = trimLower ? raw?.trim().toLowerCase() : raw;
  if (v === "1" || v === "true") return true;
  if (v === "0" || v === "false") return false;
  return undefined;
}

interface QueryFieldCodec<T extends object> {
  readonly queryKey: string;
  readonly parse: (params: URLSearchParams, out: T) => void;
  readonly write: (input: T, next: URLSearchParams) => void;
}

function queryEnumCodec<T extends object, K extends keyof T, V extends string>(
  queryKey: string,
  prop: K,
  allowed: ReadonlySet<V>,
  opts?: { trim?: boolean; omitOnWrite?: V; writeOnly?: V; shouldWrite?: (input: T) => boolean },
): QueryFieldCodec<T> {
  const trim = opts?.trim ?? true;
  return {
    queryKey,
    parse(params, out) {
      const raw = trim ? params.get(queryKey)?.trim() : params.get(queryKey);
      if (raw && allowed.has(raw as V)) (out as Record<string, unknown>)[prop as string] = raw;
    },
    write(input, next) {
      if (opts?.shouldWrite && !opts.shouldWrite(input)) return;
      const val = input[prop] as V | undefined;
      if (!val || !allowed.has(val)) return;
      if (opts?.omitOnWrite !== undefined && val === opts.omitOnWrite) return;
      if (opts?.writeOnly !== undefined && val !== opts.writeOnly) return;
      next.set(queryKey, val);
    },
  };
}

function queryIntCodec<T extends object, K extends keyof T>(
  queryKey: string,
  prop: K,
  min: number,
  max: number,
  opts?: { trim?: boolean; writeMode?: "validated" | "trunc" },
): QueryFieldCodec<T> {
  const writeMode = opts?.writeMode ?? "validated";
  return {
    queryKey,
    parse(params, out) {
      const n = parseStrictBoundedInt(params.get(queryKey), min, max, opts?.trim);
      if (n !== undefined) (out as Record<string, unknown>)[prop as string] = n;
    },
    write(input, next) {
      const v = input[prop] as number | undefined;
      if (v === undefined) return;
      if (writeMode === "trunc") {
        next.set(queryKey, String(Math.trunc(v)));
      } else if (Number.isSafeInteger(v) && v >= min && v <= max) {
        next.set(queryKey, String(v));
      }
    },
  };
}

function queryBoolCodec<T extends object, K extends keyof T>(
  queryKey: string,
  prop: K,
  mode: "tri" | "flag",
  trimLower = false,
): QueryFieldCodec<T> {
  return {
    queryKey,
    parse(params, out) {
      const b = parseQueryBoolTri(params.get(queryKey), trimLower);
      if (mode === "tri" ? b !== undefined : b === true) {
        (out as Record<string, unknown>)[prop as string] = b;
      }
    },
    write(input, next) {
      const v = input[prop] as boolean | undefined;
      if (mode === "tri") {
        if (v !== undefined) next.set(queryKey, v ? "1" : "0");
      } else if (v) {
        next.set(queryKey, "1");
      }
    },
  };
}

function runQueryCodecsParse<T extends object>(
  codecs: readonly QueryFieldCodec<T>[],
  params: URLSearchParams,
): T {
  const out = {} as T;
  for (const codec of codecs) codec.parse(params, out);
  return out;
}

function runQueryCodecsWrite<T extends object>(
  codecs: readonly QueryFieldCodec<T>[],
  input: T,
  next: URLSearchParams,
): URLSearchParams {
  for (const codec of codecs) codec.write(input, next);
  return next;
}

const ALLOWED_CALC_TOPOLOGIES = new Set<"colocated" | "pd">(["colocated", "pd"]);
const ALLOWED_CALC_SUBMODES = new Set<"static" | "script" | "reconcile">(["static", "script", "reconcile"]);

const CALCULATOR_QUERY_CODECS: readonly QueryFieldCodec<CalculatorQueryOverrides>[] = [
  queryEnumCodec("topology", "topology", ALLOWED_CALC_TOPOLOGIES, { writeOnly: "pd" }),
  queryEnumCodec("panel", "subMode", ALLOWED_CALC_SUBMODES, { trim: false, omitOnWrite: "static" }),
  {
    queryKey: "preset",
    parse(params, out) {
      const raw = params.get("preset")?.trim();
      if (!raw) return;
      const redirected = resolveLegacyPresetRedirect(raw, "workbench")?.targetId ?? raw;
      if (ALLOWED_PRESETS.has(redirected)) out.presetId = redirected;
    },
    write(input, next) {
      if (input.presetId && ALLOWED_PRESETS.has(input.presetId)) next.set("preset", input.presetId);
    },
  },
  {
    queryKey: "modelName",
    parse(params, out) {
      const raw = params.get("modelName");
      const safe = raw !== null ? sanitizeCliModelName(raw) : undefined;
      if (safe) out.cliModelName = safe;
    },
    write(input, next) {
      const safe = input.cliModelName ? sanitizeCliModelName(input.cliModelName) : undefined;
      if (safe) next.set("modelName", safe);
    },
  },
  queryEnumCodec("card", "cardId", ALLOWED_CARDS),
  queryEnumCodec("precision", "weightPrecision", ALLOWED_PRECISIONS),
  {
    queryKey: "actDtype",
    parse(params, out) {
      const v = params.get("actDtype")?.trim().toLowerCase();
      if (v === "fp16" || v === "float16") out.activationDtype = "float16";
      else if (v === "bf16" || v === "bfloat16") out.activationDtype = "bfloat16";
    },
    write(input, next) {
      if (input.activationDtype === "float16") next.set("actDtype", "fp16");
      else if (input.activationDtype === "bfloat16") next.set("actDtype", "bf16");
    },
  },
  queryEnumCodec("kv", "kvCacheDtype", ALLOWED_KV_DTYPES),
  queryEnumCodec("indexKv", "indexerKvDtype", new Set(["int8"] as const)),
  {
    queryKey: "nz",
    parse(params, out) {
      const raw = params.get("nz");
      if (raw === "0" || raw === "1" || raw === "2") out.weightNzMode = Number(raw) as 0 | 1 | 2;
    },
    write(input, next) {
      if (input.weightNzMode === 0 || input.weightNzMode === 1 || input.weightNzMode === 2) {
        next.set("nz", String(input.weightNzMode));
      }
    },
  },
  queryIntCodec("bs", "blockSize", 16, 1024),
  queryIntCodec("specTokens", "numSpecTokens", 1, 64),
  {
    queryKey: "specConfig",
    parse(params, out) {
      const raw = params.get("specConfig")?.trim();
      if (!raw || raw.length > 2048) return;
      try {
        const clean = sanitizeSpeculativeConfigRecord(JSON.parse(raw));
        if (!clean) return;
        out.speculativeConfig = clean;
        const cfgSt = clean.num_speculative_tokens;
        if (
          out.numSpecTokens === undefined &&
          typeof cfgSt === "number" &&
          Number.isSafeInteger(cfgSt) &&
          cfgSt >= 1 &&
          cfgSt <= 64
        ) {
          out.numSpecTokens = cfgSt;
        }
      } catch {
        // Ignore malformed specConfig query param
      }
    },
    write(input, next) {
      const clean = input.speculativeConfig
        ? sanitizeSpeculativeConfigRecord(input.speculativeConfig)
        : undefined;
      if (clean) next.set("specConfig", JSON.stringify(clean));
    },
  },
  queryIntCodec("tp", "tpSize", 1, 64),
  queryIntCodec("pp", "ppSize", 1, 64),
  queryIntCodec("dp", "dpSize", 1, 64),
  {
    queryKey: "dpLocal",
    parse(params, out) {
      const dl = parseStrictBoundedInt(params.get("dpLocal"), 1, 64);
      if (dl !== undefined && (out.dpSize === undefined || (dl <= out.dpSize && out.dpSize % dl === 0))) {
        out.dpLocalSize = dl;
      }
    },
    write(input, next) {
      if (input.dpSize === undefined || !isValidParallelSize(input.dpSize)) return;
      const effTp = input.tpSize !== undefined && isValidParallelSize(input.tpSize) ? input.tpSize : 1;
      const effPp = input.ppSize !== undefined && isValidParallelSize(input.ppSize) ? input.ppSize : 1;
      const effPcp = input.pcpSize !== undefined && isValidParallelSize(input.pcpSize) ? input.pcpSize : 1;
      const dl = input.dpLocalSize;
      const maxNodeRanks = input.cardId === "a3-die64g" ? 16 : 8;
      if (
        dl !== undefined &&
        Number.isSafeInteger(dl) &&
        dl >= 1 &&
        dl <= input.dpSize &&
        input.dpSize % dl === 0 &&
        dl * effTp * effPp * effPcp <= maxNodeRanks
      ) {
        next.set("dpLocal", String(dl));
      }
    },
  },
  queryIntCodec("pcp", "pcpSize", 1, 64),
  queryIntCodec("dcp", "dcpSize", 1, 64),
  queryBoolCodec("mlapo", "enableMlapo", "tri"),
  queryBoolCodec("ep", "enableEp", "tri", false),
  queryBoolCodec("sharedEpDp", "enableSharedExpertDp", "flag", true),
  queryBoolCodec("eplb", "enableEplb", "flag", true),
  queryIntCodec("eplbRedundant", "numRedundantExperts", 1, 4096, { trim: true }),
  {
    queryKey: "u",
    parse(params, out) {
      const raw = params.get("u");
      if (!raw || !/^\d*(?:\.\d+)?$/.test(raw)) return;
      const u = Number(raw);
      if (Number.isFinite(u) && u >= 0.1 && u <= 0.99) out.gpuMemoryUtilization = Number(u.toFixed(4));
    },
    write(input, next) {
      if (input.gpuMemoryUtilization === undefined) return;
      const fixed2 = Number(input.gpuMemoryUtilization.toFixed(2));
      next.set(
        "u",
        Math.abs(input.gpuMemoryUtilization - fixed2) < 1e-9
          ? input.gpuMemoryUtilization.toFixed(2)
          : String(Number(input.gpuMemoryUtilization.toFixed(4))),
      );
    },
  },
  {
    queryKey: "maxLen",
    parse(params, out) {
      const raw = params.get("maxLen")?.trim().toLowerCase();
      if (raw === "auto" || raw === "-1") {
        out.autoMaxModelLen = raw;
      } else {
        const n = parseStrictBoundedInt(params.get("maxLen"), 1, 1_048_576);
        if (n !== undefined) out.maxModelLen = n;
      }
    },
    write(input, next) {
      if (input.autoMaxModelLen === "auto" || input.autoMaxModelLen === "-1") {
        next.set("maxLen", input.autoMaxModelLen);
      } else if (input.maxModelLen !== undefined) {
        next.set("maxLen", String(Math.trunc(input.maxModelLen)));
      }
    },
  },
  queryBoolCodec("allowLongLen", "allowLongMaxModelLen", "flag", true),
  queryIntCodec("hcclBuff", "hcclBuffsizeMiB", 1, 65_536),
  queryIntCodec("batchTokens", "maxNumBatchedTokens", 1, 1_048_576, { writeMode: "trunc" }),
  queryIntCodec("maxSeqs", "maxNumSeqs", 1, 65_536, { writeMode: "trunc" }),
  queryIntCodec("graphMax", "maxCudagraphCaptureSize", 1, 1048576),
  {
    queryKey: "graphSizes",
    parse(params, out) {
      const raw = params.get("graphSizes");
      if (!raw || !/^\d+(,\d+)*$/.test(raw)) return;
      const list = raw.split(",").map(Number);
      if (list.every((n) => Number.isSafeInteger(n) && n > 0 && n <= 1048576))
        out.cudagraphCaptureSizes = list;
    },
    write(input, next) {
      if (input.cudagraphCaptureSizes?.length) next.set("graphSizes", input.cudagraphCaptureSizes.join(","));
    },
  },
  queryEnumCodec("cudagraph", "cudagraphMode", ALLOWED_CUDAGRAPH_MODES),
  queryBoolCodec("eager", "enforceEager", "tri", false),
  queryIntCodec("prefill", "prefillTokens", 1, 1_048_576, { writeMode: "trunc" }),
  queryIntCodec("decodeBatch", "decodeBatchSize", 1, 65_536, { writeMode: "trunc" }),
  queryIntCodec("decodeCtx", "decodeContextLen", 1, 1_048_576, { writeMode: "trunc" }),
  {
    queryKey: "version",
    parse(params, out) {
      const v = params.get("version");
      if (v === null) return;
      const norm = normalizeAscendTargetVersionInput(v, { source: "url" });
      if (norm.ok) {
        out.version = norm.effectiveVersion;
        if (norm.wasLegacyRedirect) {
          out.versionProvenance = {
            requestedVersion: norm.requestedVersion,
            effectiveVersion: norm.effectiveVersion,
            versionSource: norm.versionSource,
            wasLegacyRedirect: norm.wasLegacyRedirect,
          };
        }
      }
    },
    write(input, next) {
      if (isAscendTargetVersion(input.version)) next.set("version", input.version);
    },
  },
];

export function resolveCalculatorQueryVersionProvenance(
  params: URLSearchParams,
  activeWindow?: readonly string[],
): VersionProvenance<AscendTargetVersion> | null {
  const v = params.get("version");
  if (v === null) return null;
  const norm = normalizeAscendTargetVersionInput(v, {
    source: "url",
    ...(activeWindow ? { activeWindow } : {}),
  });
  if (!norm.ok) return null;
  return {
    requestedVersion: norm.requestedVersion,
    effectiveVersion: norm.effectiveVersion,
    versionSource: norm.versionSource,
    wasLegacyRedirect: norm.wasLegacyRedirect,
  };
}

export function parseCalculatorQueryParams(params: URLSearchParams): CalculatorQueryOverrides {
  return runQueryCodecsParse(CALCULATOR_QUERY_CODECS, params);
}

export function buildCalculatorQueryParams(
  input: CalculatorQueryOverrides,
  preserve?: URLSearchParams,
): URLSearchParams {
  const next = new URLSearchParams();
  preserveWikiBackParams(next, preserve);
  return runQueryCodecsWrite(CALCULATOR_QUERY_CODECS, input, next);
}

export function cardIdToHardwareFamily(cardId: string): AscendFamily {
  const lower = cardId.toLowerCase();
  if (lower.startsWith("310p")) return "310P";
  if (lower.startsWith("a3")) return "A3";
  if (lower.startsWith("a5") || lower.startsWith("950")) return "A5";
  return "A2";
}

const MAX_DEPLOY_CONFIG_BYTES = 64 * 1024;

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export const DOCTOR_SHARE_QUERY_KEYS = [
  "topology",
  "preset",
  "hw",
  "dhw",
  "ver",
  "fromVer",
  "hint",
  "roce",
  "mid",
  "traits",
  "cmd",
  "pcmd",
  "dcmd",
] as const;

/** Slice `str` to at most `maxChars` UTF-16 code units without splitting a surrogate pair. */
function sliceCodePointSafe(str: string, maxChars: number): string {
  if (str.length <= maxChars) return str;
  if (maxChars <= 0) return "";
  let end = maxChars;
  if (str.charCodeAt(end - 1) >= 0xd800 && str.charCodeAt(end - 1) <= 0xdbff) {
    end -= 1;
  }
  return str.slice(0, end);
}

export interface DoctorQueryOverrides {
  topology?: "single" | "pd" | undefined;
  presetId?: string | undefined;
  hardwareFamily?: AscendFamily | undefined;
  decodeHardwareFamily?: AscendFamily | undefined;
  version?: AscendTargetVersion | undefined;
  versionProvenance?: VersionProvenance<AscendTargetVersion> | undefined;
  fromVersion?: LegacyUpgradeFromVersion | undefined;
  modelHint?: DoctorModelHintKey | undefined;
  crossNodeRoce?: boolean | undefined;
  sharedModelId?: string | undefined;
  sharedTraitOverride?: DoctorModelTraitOverride | undefined;
  sharedCommand?: string | undefined;
  sharedPrefillCommand?: string | undefined;
  sharedDecodeCommand?: string | undefined;
}

const DOCTOR_TRAIT_BOOL_KEYS = ["isMoe", "useMla", "sfaDcpReplicatedIndexer", "hasKda"] as const;

const DOCTOR_TRAIT_INT_LIMITS = [
  ["numExperts", 16_384],
  ["numExpertsPerTok", 1_024],
  ["numAttentionHeads", 4_096],
  ["numKvHeads", 4_096],
  ["headDim", 4_096],
  ["linearNumHeads", 65_536],
] as const;

function sanitizeDoctorTraitOverride(raw: unknown): DoctorModelTraitOverride | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: DoctorModelTraitOverride = {};
  for (const key of DOCTOR_TRAIT_BOOL_KEYS) {
    if (typeof r[key] === "boolean") out[key] = r[key];
  }
  for (const [key, max] of DOCTOR_TRAIT_INT_LIMITS) {
    const v = r[key];
    if (typeof v === "number" && Number.isSafeInteger(v) && v >= 1 && v <= max) out[key] = v;
  }
  if (
    typeof r.modelType === "string" &&
    r.modelType.trim().length > 0 &&
    r.modelType.trim().length <= 120 &&
    !/[\0\r\n]/.test(r.modelType)
  ) {
    out.modelType = r.modelType.trim();
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function matchExactDoctorPresetId(input: {
  topology: "single" | "pd";
  commandText: string;
  prefillCommandText: string;
  decodeCommandText: string;
  preferredPresetId?: string | undefined;
}): string | undefined {
  if (input.topology === "pd") {
    const preferred = input.preferredPresetId
      ? PD_DOCTOR_PRESETS.find((p) => p.id === input.preferredPresetId)
      : undefined;
    if (
      preferred &&
      preferred.prefillCommand === input.prefillCommandText &&
      preferred.decodeCommand === input.decodeCommandText
    ) {
      return preferred.id;
    }
    return PD_DOCTOR_PRESETS.find(
      (p) => p.prefillCommand === input.prefillCommandText && p.decodeCommand === input.decodeCommandText,
    )?.id;
  }
  const singlePool = [...FULL_SINGLE_DOCTOR_PRESETS, ...MINIMAL_DOCTOR_PRESETS];
  const preferred = input.preferredPresetId
    ? singlePool.find((p) => p.id === input.preferredPresetId)
    : undefined;
  if (preferred && preferred.command === input.commandText) return preferred.id;
  return singlePool.find((p) => p.command === input.commandText)?.id;
}

const DOCTOR_QUERY_CODECS: readonly QueryFieldCodec<DoctorQueryOverrides>[] = [
  queryEnumCodec("topology", "topology", ALLOWED_DOCTOR_TOPOLOGIES),
  queryEnumCodec("preset", "presetId", ALLOWED_DOCTOR_PRESETS),
  queryEnumCodec("hw", "hardwareFamily", ALLOWED_HARDWARE_FAMILIES),
  queryEnumCodec("dhw", "decodeHardwareFamily", ALLOWED_HARDWARE_FAMILIES, {
    shouldWrite: (input) => input.topology === "pd",
  }),
  {
    queryKey: "ver",
    parse(params, out) {
      const v = params.get("ver");
      if (v === null) return;
      const norm = normalizeAscendTargetVersionInput(v, { source: "url" });
      if (norm.ok) {
        out.version = norm.effectiveVersion;
        if (norm.wasLegacyRedirect) {
          out.versionProvenance = {
            requestedVersion: norm.requestedVersion,
            effectiveVersion: norm.effectiveVersion,
            versionSource: norm.versionSource,
            wasLegacyRedirect: norm.wasLegacyRedirect,
          };
        }
      }
    },
    write(input, next) {
      if (input.version !== undefined && ALLOWED_RULE_VERSIONS.has(input.version)) {
        next.set("ver", input.version);
      }
    },
  },
  queryEnumCodec("fromVer", "fromVersion", ALLOWED_UPGRADE_FROM_VERSIONS),
  queryEnumCodec("hint", "modelHint", ALLOWED_DOCTOR_HINTS),
  queryBoolCodec("roce", "crossNodeRoce", "tri", true),
];

export function resolveDoctorQueryVersionProvenance(
  params: URLSearchParams,
  activeWindow?: readonly string[],
): VersionProvenance<AscendTargetVersion> | null {
  const v = params.get("ver");
  if (v === null) return null;
  const norm = normalizeAscendTargetVersionInput(v, {
    source: "url",
    ...(activeWindow ? { activeWindow } : {}),
  });
  if (!norm.ok) return null;
  return {
    requestedVersion: norm.requestedVersion,
    effectiveVersion: norm.effectiveVersion,
    versionSource: norm.versionSource,
    wasLegacyRedirect: norm.wasLegacyRedirect,
  };
}

export function decodeSafeDoctorCmdParam(raw: string | null): string | null {
  if (raw === null) return null;
  const decoded = decodeDoctorCommandParam(raw);
  if (decoded === null) return null;
  const safe = sanitizeDiagnosticText(stripTerminalControlSequences(decoded)).sanitized;
  return safe.trim() ? safe : null;
}

export function parseDoctorQueryParams(
  params: URLSearchParams,
  fullUrlLength?: number,
): DoctorQueryOverrides {
  const out = runQueryCodecsParse(DOCTOR_QUERY_CODECS, params);
  if (!out.modelHint) {
    const rawHint = params.get("hint")?.trim();
    if (rawHint) {
      const redirectedHint = resolveLegacyPresetRedirect(rawHint, "workbench")?.targetId;
      if (redirectedHint && ALLOWED_DOCTOR_HINTS.has(redirectedHint as DoctorModelHintKey)) {
        out.modelHint = redirectedHint as DoctorModelHintKey;
      }
    }
  }
  const withinShareBudget =
    (fullUrlLength === undefined || fullUrlLength <= MAX_WORKBENCH_SHARE_URL_CHARS) &&
    params.toString().length <= MAX_WORKBENCH_SHARE_URL_CHARS;
  if (!withinShareBudget) return out;

  const rawMid = params.get("mid")?.trim();
  if (rawMid) {
    const redirectedMid = resolveLegacyPresetRedirect(rawMid, "workbench")?.targetId ?? rawMid;
    if (ALLOWED_PRESETS.has(redirectedMid)) out.sharedModelId = redirectedMid;
  }

  const rawTraits = params.get("traits");
  if (rawTraits !== null) {
    const decodedTraits = decodeDoctorCommandParam(rawTraits, 512);
    if (decodedTraits) {
      try {
        const parsedTraits = sanitizeDoctorTraitOverride(JSON.parse(decodedTraits));
        if (parsedTraits) out.sharedTraitOverride = parsedTraits;
      } catch {
        // Ignore malformed traits param
      }
    }
  }

  if (params.has("pcmd") && params.has("dcmd")) {
    const safePcmd = decodeSafeDoctorCmdParam(params.get("pcmd"));
    const safeDcmd = decodeSafeDoctorCmdParam(params.get("dcmd"));
    if (safePcmd !== null && safeDcmd !== null) {
      out.sharedPrefillCommand = safePcmd;
      out.sharedDecodeCommand = safeDcmd;
      if (!out.topology) out.topology = "pd";
    }
  } else {
    const safeCmd = decodeSafeDoctorCmdParam(params.get("cmd"));
    if (safeCmd !== null) {
      out.sharedCommand = safeCmd;
      if (!out.topology) out.topology = "single";
    }
  }
  return out;
}

export type DoctorAutoSyncQueryInput = Omit<
  DoctorQueryOverrides,
  "sharedModelId" | "sharedTraitOverride" | "sharedCommand" | "sharedPrefillCommand" | "sharedDecodeCommand"
>;

export function buildDoctorQueryParams(
  input: DoctorAutoSyncQueryInput,
  preserve?: URLSearchParams,
): URLSearchParams {
  const next = new URLSearchParams();
  next.set("stage", "deploy");
  preserveWikiBackParams(next, preserve);
  return runQueryCodecsWrite(DOCTOR_QUERY_CODECS, input, next);
}

export function buildDoctorShareLink(
  input: {
    topology: "single" | "pd";
    hardwareFamily: AscendFamily;
    decodeHardwareFamily?: AscendFamily | undefined;
    version: AscendTargetVersion;
    fromVersion?: LegacyUpgradeFromVersion | undefined;
    modelHint: DoctorModelHintKey;
    crossNodeRoce?: boolean | undefined;
    preferredPresetId?: string | undefined;
    sharedModelId?: string | undefined;
    sharedTraitOverride?: DoctorModelTraitOverride | undefined;
    commandText: string;
    prefillCommandText?: string | undefined;
    decodeCommandText?: string | undefined;
  },
  preserve?: URLSearchParams,
  baseToolsUrl = "http://localhost/#/tools",
): DoctorShareLinkResult {
  const matchedPresetId = matchExactDoctorPresetId({
    topology: input.topology,
    commandText: input.commandText,
    prefillCommandText: input.prefillCommandText ?? "",
    decodeCommandText: input.decodeCommandText ?? "",
    preferredPresetId: input.preferredPresetId,
  });

  const params = buildDoctorQueryParams(
    {
      topology: input.topology,
      presetId: matchedPresetId,
      hardwareFamily: input.hardwareFamily,
      decodeHardwareFamily: input.decodeHardwareFamily,
      version: input.version,
      fromVersion: input.fromVersion,
      modelHint: input.modelHint,
      ...(input.crossNodeRoce ? { crossNodeRoce: true } : {}),
    },
    preserve,
  );

  if (input.modelHint === "auto" && input.topology === "single") {
    const mid = input.sharedModelId?.trim();
    if (mid && ALLOWED_PRESETS.has(mid)) {
      params.set("mid", mid);
    }
    const cleanTraits = sanitizeDoctorTraitOverride(input.sharedTraitOverride);
    if (cleanTraits) {
      params.set("traits", encodeDoctorCommandParam(JSON.stringify(cleanTraits)));
    }
  }

  let redactionCount = 0;
  if (!matchedPresetId) {
    params.delete("preset");
    const isPd = input.topology === "pd";
    const validated = validateAndSanitizeDoctorCommands(
      isPd ? [input.prefillCommandText ?? "", input.decodeCommandText ?? ""] : [input.commandText],
      {
        sanitize: sanitizeDiagnosticText,
        messages: isPd
          ? {
              emptyRaw: "P/D 双实例联检需同时填写 Prefill 与 Decode 启动命令后再复制体检分享链接。",
              invalidRaw: "启动命令包含非法控制字符（NUL 或孤立 UTF-16 代理项），已拒绝生成分享链接。",
              overMaxRaw: () =>
                `启动命令超过长度上限（${MAX_DOCTOR_COMMAND_CHARS} 字符），为避免截断改变体检结论，已拒绝生成分享链接。`,
              invalidSanitized:
                "脱敏后命令包含非法控制字符（NUL 或孤立 UTF-16 代理项），已拒绝生成分享链接。",
              overMaxSanitized: () =>
                `脱敏后命令超过长度上限（${MAX_DOCTOR_COMMAND_CHARS} 字符），已拒绝生成分享链接。`,
            }
          : {
              emptyRaw: "当前启动命令为空，请先输入 vllm serve 命令后再复制体检分享链接。",
              invalidRaw: "当前启动命令包含非法控制字符（NUL 或孤立 UTF-16 代理项），已拒绝生成分享链接。",
              overMaxRaw: (len) =>
                `当前命令长度为 ${len}，超过单次体检上限（${MAX_DOCTOR_COMMAND_CHARS}），拒绝截断生成链接。`,
              invalidSanitized:
                "脱敏后命令包含非法控制字符（NUL 或孤立 UTF-16 代理项），已拒绝生成分享链接。",
              overMaxSanitized: () =>
                `脱敏后命令超过上限（${MAX_DOCTOR_COMMAND_CHARS} 字符），已拒绝生成分享链接。`,
            },
      },
    );
    if (!validated.ok) return validated;
    redactionCount = validated.redactionCount;
    if (isPd) {
      params.set("pcmd", encodeDoctorCommandParam(validated.sanitized[0]!));
      params.set("dcmd", encodeDoctorCommandParam(validated.sanitized[1]!));
    } else {
      params.set("cmd", encodeDoctorCommandParam(validated.sanitized[0]!));
    }
  }

  const url = `${baseToolsUrl}?${params.toString()}`;
  if (
    url.length > MAX_WORKBENCH_SHARE_URL_CHARS ||
    params.toString().length > MAX_WORKBENCH_SHARE_URL_CHARS
  ) {
    return {
      ok: false,
      reason: `分享链接总长为 ${url.length} 字符，超过地址安全上限（${MAX_WORKBENCH_SHARE_URL_CHARS} 字符）；为避免静默截断改变体检结论，已拒绝生成链接。`,
    };
  }
  return { ok: true, url, params, redactionCount, usesPresetOnly: Boolean(matchedPresetId) };
}

export type DeployChatAnalysisPayload = Extract<ChatAnalysisPayload, { kind: "deploy" }> & {
  activationDtype?: "bfloat16" | "float16" | undefined;
  userSpecifiedBlockSize?: boolean | undefined;
  dpLocalSize?: number | undefined;
  useV2ModelRunner?: boolean | undefined;
  userSpecifiedUseV2ModelRunner?: boolean | undefined;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  allowLongMaxModelLen?: boolean | undefined;
  autoMaxModelLen?: "auto" | "-1" | undefined;
  hcclBuffsizeMiB?: number | undefined;
  enableEplb?: boolean | undefined;
  engramCpuOffload?: boolean | undefined;
};
export type DoctorChatAnalysisPayload = Extract<ChatAnalysisPayload, { kind: "doctor" }> & {
  modelId?: string | undefined;
  modelTraitOverride?: DoctorModelTraitOverride | undefined;
};

const MAX_JSON_VALIDATION_DEPTH = 64;
const MAX_JSON_VALIDATION_NODES = 100_000;

interface JsonSafetyReport {
  readonly hasNonFinite: boolean;
  readonly exceededDepth: boolean;
}

/**
 * Iterative, depth- and node-bounded validator for arbitrary JSON-like objects.
 * Never overflows the JS call stack even on 4,000+ deep nested arrays.
 */
function inspectJsonSafety(
  value: unknown,
  maxDepth = MAX_JSON_VALIDATION_DEPTH,
  maxNodes = MAX_JSON_VALIDATION_NODES,
): JsonSafetyReport {
  const stack: Array<{ node: unknown; depth: number }> = [{ node: value, depth: 0 }];
  let queuedNodes = 1;

  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    if (typeof node === "number") {
      if (!Number.isFinite(node)) {
        return { hasNonFinite: true, exceededDepth: false };
      }
      continue;
    }
    if (!node || typeof node !== "object") continue;
    if (depth >= maxDepth) {
      return { hasNonFinite: false, exceededDepth: true };
    }
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i -= 1) {
        queuedNodes += 1;
        if (queuedNodes > maxNodes) return { hasNonFinite: false, exceededDepth: true };
        stack.push({ node: node[i], depth: depth + 1 });
      }
    } else {
      const obj = node as Record<string, unknown>;
      for (const key in obj) {
        if (!Object.hasOwn(obj, key)) continue;
        queuedNodes += 1;
        if (queuedNodes > maxNodes) return { hasNonFinite: false, exceededDepth: true };
        stack.push({ node: obj[key], depth: depth + 1 });
      }
    }
  }
  return { hasNonFinite: false, exceededDepth: false };
}

/**
 * Iterative, depth-bounded string leaf sanitizer applied identically to Deploy chat payloads
 * and calculator share-URL serialization so tokens inside structural fields (e.g. `architectures`)
 * are redacted on every export path.
 */
function sanitizeStructuralJsonLeaves(value: unknown, maxDepth = MAX_JSON_VALIDATION_DEPTH): unknown {
  const cleanLeaf = (raw: string): string => {
    const first = sanitizeDiagnosticText(stripTerminalControlSequences(raw)).sanitized;
    const noControls = stripDiagnosticControlAndInvisibleChars(first);
    return noControls === first ? first : sanitizeDiagnosticText(noControls).sanitized;
  };
  if (typeof value === "string") {
    return cleanLeaf(value);
  }
  if (!value || typeof value !== "object") return value;

  const rootOut: unknown = Array.isArray(value) ? [] : {};
  const stack: Array<{ src: unknown; dst: Record<string, unknown> | unknown[]; depth: number }> = [
    { src: value, dst: rootOut as Record<string, unknown> | unknown[], depth: 0 },
  ];

  const visitValue = (val: unknown, depth: number): unknown => {
    if (typeof val === "string") return cleanLeaf(val);
    if (!val || typeof val !== "object") return val;
    if (depth + 1 > maxDepth) {
      throw new RangeError("Structural JSON exceeded maximum nesting depth.");
    }
    const child: Record<string, unknown> | unknown[] = Array.isArray(val) ? [] : {};
    stack.push({ src: val, dst: child, depth: depth + 1 });
    return child;
  };

  while (stack.length > 0) {
    const { src, dst, depth } = stack.pop()!;
    if (Array.isArray(src)) {
      const dstArr = dst as unknown[];
      for (let i = 0; i < src.length; i += 1) dstArr[i] = visitValue(src[i], depth);
    } else {
      const dstObj = dst as Record<string, unknown>;
      for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
        if (v !== undefined) dstObj[k] = visitValue(v, depth);
      }
    }
  }
  return rootOut;
}

export interface DeployCalculatorHandoffState extends CaptureSettings {
  cliModelName?: string | undefined;
  cardId: AscendCalcCardId;
  version: RuleVersion;
  weightPrecision: WeightPrecision;
  activationDtype?: "bfloat16" | "float16" | undefined;
  kvCacheDtype: KvCacheDtype;
  indexerKvDtype?: "int8" | undefined;
  weightNzMode: 0 | 1 | 2;
  enableMlapo?: boolean | undefined;
  tpSize: number;
  ppSize: number;
  dpSize: number;
  dpLocalSize?: number | undefined;
  pcpSize: number;
  dcpSize: number;
  enableEp: boolean;
  enableSharedExpertDp?: boolean | undefined;
  enableEplb?: boolean | undefined;
  numRedundantExperts?: number | undefined;
  hcclBuffsizeMiB?: number | undefined;
  useV2ModelRunner?: boolean | undefined;
  numSpecTokens?: number | undefined;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  blockSize?: number | undefined;
  gpuMemoryUtilization: number;
  maxModelLen: number;
  autoMaxModelLen?: "auto" | "-1" | undefined;
  allowLongMaxModelLen?: boolean | undefined;
  maxNumBatchedTokens: number;
  maxNumSeqs: number;
  cudagraphMode: CudaGraphMode;
  prefillTokens: number;
  decodeBatchSize: number;
  decodeContextLen: number;
}

export function buildDeployViewSharedParams(state: DeployCalculatorHandoffState) {
  return {
    ...(state.cliModelName ? { cliModelName: state.cliModelName } : {}),
    cardId: state.cardId,
    version: state.version,
    weightPrecision: state.weightPrecision,
    ...(state.activationDtype ? { activationDtype: state.activationDtype } : {}),
    kvCacheDtype: state.kvCacheDtype,
    ...(state.indexerKvDtype ? { indexerKvDtype: state.indexerKvDtype } : {}),
    weightNzMode: state.weightNzMode,
    ...(state.enableMlapo !== undefined ? { enableMlapo: state.enableMlapo } : {}),
    tpSize: state.tpSize,
    ppSize: state.ppSize,
    dpSize: state.dpSize,
    ...(state.dpLocalSize !== undefined ? { dpLocalSize: state.dpLocalSize } : {}),
    pcpSize: state.pcpSize,
    dcpSize: state.dcpSize,
    enableEp: state.enableEp,
    ...(state.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
    ...(state.enableEplb ? { enableEplb: true } : {}),
    ...(state.numRedundantExperts !== undefined && state.numRedundantExperts > 0
      ? { numRedundantExperts: state.numRedundantExperts }
      : {}),
    ...(state.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: state.hcclBuffsizeMiB } : {}),
    ...(state.useV2ModelRunner !== undefined ? { useV2ModelRunner: state.useV2ModelRunner } : {}),
    ...(state.numSpecTokens !== undefined && state.numSpecTokens > 0
      ? { numSpecTokens: state.numSpecTokens }
      : {}),
    ...(state.speculativeConfig ? { speculativeConfig: state.speculativeConfig } : {}),
    gpuMemoryUtilization: state.gpuMemoryUtilization,
    ...(state.blockSize !== undefined ? { blockSize: state.blockSize, userSpecifiedBlockSize: true } : {}),
    ...(state.autoMaxModelLen
      ? { autoMaxModelLen: state.autoMaxModelLen }
      : { maxModelLen: state.maxModelLen }),
    ...(state.allowLongMaxModelLen ? { allowLongMaxModelLen: true } : {}),
    maxNumBatchedTokens: state.maxNumBatchedTokens,
    maxNumSeqs: state.maxNumSeqs,
    ...captureSettings(state),
    cudagraphMode: state.cudagraphMode,
    enforceEager: state.cudagraphMode === "NONE",
    prefillTokens: state.prefillTokens,
    decodeBatchSize: state.decodeBatchSize,
    decodeContextLen: state.decodeContextLen,
  };
}

export function buildDeployViewChatAnalysis(
  modelRef: string | Record<string, unknown>,
  state: DeployCalculatorHandoffState,
): DeployChatAnalysisPayload | undefined {
  return buildDeployChatAnalysis({
    model: modelRef,
    ...buildDeployViewSharedParams(state),
    ...(state.useV2ModelRunner !== undefined ? { userSpecifiedUseV2ModelRunner: true } : {}),
  });
}

export function buildDeployChatAnalysis(input: {
  model: string | Record<string, unknown>;
  cardId: AscendCalcCardId;
  version?: RuleVersion | undefined;
  weightPrecision?: WeightPrecision | undefined;
  activationDtype?: "bfloat16" | "float16" | undefined;
  kvCacheDtype?: KvCacheDtype | undefined;
  indexerKvDtype?: "int8" | undefined;
  weightNzMode?: 0 | 1 | 2 | undefined;
  enableMlapo?: boolean | undefined;
  tpSize?: number | undefined;
  ppSize?: number | undefined;
  dpSize?: number | undefined;
  dpLocalSize?: number | undefined;
  pcpSize?: number | undefined;
  dcpSize?: number | undefined;
  enableEp?: boolean | undefined;
  enableEplb?: boolean | undefined;
  engramCpuOffload?: boolean | undefined;
  useV2ModelRunner?: boolean | undefined;
  userSpecifiedUseV2ModelRunner?: boolean | undefined;
  numSpecTokens?: number | undefined;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  gpuMemoryUtilization?: number | undefined;
  blockSize?: number | undefined;
  userSpecifiedBlockSize?: boolean | undefined;
  maxModelLen?: number | undefined;
  autoMaxModelLen?: "auto" | "-1" | undefined;
  allowLongMaxModelLen?: boolean | undefined;
  hcclBuffsizeMiB?: number | undefined;
  maxNumBatchedTokens?: number | undefined;
  maxNumSeqs?: number | undefined;
  cudagraphMode?: CudaGraphMode | undefined;
  enforceEager?: boolean | undefined;
  decodeBatchSize?: number | undefined;
  prefillTokens?: number | undefined;
  decodeContextLen?: number | undefined;
}): DeployChatAnalysisPayload | undefined {
  let model: string | Record<string, unknown>;
  if (typeof input.model === "string") {
    const trimmed = input.model.trim();
    if (!trimmed || !ALLOWED_PRESETS.has(trimmed)) return undefined;
    model = trimmed;
  } else if (input.model && typeof input.model === "object" && !Array.isArray(input.model)) {
    try {
      const safety = inspectJsonSafety(input.model);
      if (safety.hasNonFinite || safety.exceededDepth) return undefined;
      const encoded = new TextEncoder().encode(JSON.stringify(input.model));
      if (encoded.byteLength > MAX_DEPLOY_CONFIG_BYTES) return undefined;
      const structural = sanitizeStructuralJsonLeaves(extractStructuralHfConfig(input.model)) as Record<
        string,
        unknown
      >;
      const structuralSafety = inspectJsonSafety(structural, 6, 2_048);
      if (structuralSafety.hasNonFinite || structuralSafety.exceededDepth) return undefined;
      const cleanEncoded = new TextEncoder().encode(JSON.stringify(structural));
      if (cleanEncoded.byteLength > MAX_DEPLOY_CONFIG_BYTES) return undefined;
      model = structural;
    } catch {
      return undefined;
    }
  } else {
    return undefined;
  }
  if (!ALLOWED_CARDS.has(input.cardId)) return undefined;
  const cleanSpecCfg = input.speculativeConfig
    ? sanitizeSpeculativeConfigRecord(input.speculativeConfig)
    : undefined;

  const clampInt = (val: number | undefined, lo: number, hi: number): number | undefined =>
    val !== undefined && Number.isFinite(val) ? Math.min(hi, Math.max(lo, Math.trunc(val))) : undefined;
  const clampedUtil =
    input.gpuMemoryUtilization !== undefined && Number.isFinite(input.gpuMemoryUtilization)
      ? Math.min(0.99, Math.max(0.1, Number(input.gpuMemoryUtilization.toFixed(4))))
      : undefined;
  const maxModelLen = clampInt(input.maxModelLen, 1, 1_048_576);

  const out: Record<string, unknown> = {
    kind: "deploy",
    model,
    cardId: input.cardId,
  };
  if (input.version) out.version = input.version;
  if (input.weightPrecision && ALLOWED_PRECISIONS.has(input.weightPrecision)) {
    out.weightPrecision = input.weightPrecision;
  }
  if (input.activationDtype === "bfloat16" || input.activationDtype === "float16") {
    out.activationDtype = input.activationDtype;
  }
  if (input.kvCacheDtype && ALLOWED_KV_DTYPES.has(input.kvCacheDtype)) {
    out.kvCacheDtype = input.kvCacheDtype;
  }
  if (input.indexerKvDtype === "int8") out.indexerKvDtype = "int8";
  for (const key of [
    "weightNzMode",
    "enableMlapo",
    "userSpecifiedBlockSize",
    "enableEp",
    "enableEplb",
    "engramCpuOffload",
    "useV2ModelRunner",
    "userSpecifiedUseV2ModelRunner",
    "enforceEager",
  ] as const) {
    if (input[key] !== undefined) out[key] = input[key];
  }
  for (const key of ["blockSize", "numSpecTokens"] as const) {
    if (input[key] !== undefined) out[key] = Math.trunc(input[key]);
  }
  for (const [key, lo, hi] of [
    ["tpSize", 1, 256],
    ["ppSize", 1, 256],
    ["dpSize", 1, 256],
    ["dpLocalSize", 1, 256],
    ["pcpSize", 1, 256],
    ["dcpSize", 1, 256],
    ["maxNumBatchedTokens", 1, 1_048_576],
    ["maxNumSeqs", 1, 65_536],
    ["decodeBatchSize", 1, 65_536],
    ["prefillTokens", 1, 1_048_576],
    ["decodeContextLen", 1, 1_048_576],
  ] as const) {
    const v = clampInt(input[key], lo, hi);
    if (v !== undefined) out[key] = v;
  }
  if (cleanSpecCfg) out.speculativeConfig = cleanSpecCfg;
  if (clampedUtil !== undefined) out.gpuMemoryUtilization = clampedUtil;
  if (input.autoMaxModelLen === "auto" || input.autoMaxModelLen === "-1") {
    out.autoMaxModelLen = input.autoMaxModelLen;
  } else if (maxModelLen !== undefined) {
    out.maxModelLen = maxModelLen;
  }
  if (input.allowLongMaxModelLen) out.allowLongMaxModelLen = true;
  if (input.hcclBuffsizeMiB !== undefined && input.hcclBuffsizeMiB > 0) {
    out.hcclBuffsizeMiB = Math.trunc(input.hcclBuffsizeMiB);
  }
  if (input.cudagraphMode) out.cudagraphMode = input.cudagraphMode;
  return out as unknown as DeployChatAnalysisPayload;
}

export type DoctorChatAnalysisResult =
  | { ok: true; payload: DoctorChatAnalysisPayload }
  | { ok: false; reason: string };

export interface BuildDoctorChatAnalysisInput {
  command: string;
  decodeCommand?: string | undefined;
  mode?: "minimal" | "full" | undefined;
  hardwareFamily?: AscendFamily | undefined;
  decodeHardwareFamily?: AscendFamily | undefined;
  version?: RuleVersion | undefined;
  crossNodeRoce?: boolean | undefined;
  modelId?: string | undefined;
  modelTraitOverride?: DoctorModelTraitOverride | undefined;
}

/**
 * Validated Doctor chat-analysis payload builder: mirrors `buildDoctorShareLink`'s length and
 * character policy (never slices oversized commands or cuts mid-surrogate) and surfaces an
 * explicit rejection reason when rejected.
 */
export function buildDoctorChatAnalysisWithReason(
  input: BuildDoctorChatAnalysisInput,
): DoctorChatAnalysisResult {
  const primary = validateAndSanitizeDoctorCommands([input.command], {
    trimSanitized: true,
    checkPostNeutralization: true,
    sanitize: sanitizeDiagnosticText,
    messages: {
      emptyRaw: "当前启动命令为空，无法生成配置体检分析载荷。",
      invalidRaw: "当前启动命令包含非法控制字符（NUL 或孤立 UTF-16 代理项），已拒绝生成分析载荷。",
      overMaxRaw: (len) =>
        `当前命令长度为 ${len}，超过单次体检上限（${MAX_DOCTOR_COMMAND_CHARS}），拒绝静默截断分析。`,
      emptySanitized: "脱敏及清理注释后启动命令为空，无法生成配置体检分析载荷。",
      invalidSanitized: "脱敏后命令包含非法控制字符（NUL 或孤立 UTF-16 代理项），已拒绝生成分析载荷。",
      overMaxSanitized: (len) =>
        `脱敏及安全转义后命令长度为 ${len}，超过上限（${MAX_DOCTOR_COMMAND_CHARS}），已拒绝静默截断分析。`,
    },
  });
  if (!primary.ok) return primary;
  const command = primary.sanitized[0]!;

  let decodeCommand = "";
  if (input.decodeCommand !== undefined) {
    const dec = validateAndSanitizeDoctorCommands([input.decodeCommand], {
      trimSanitized: true,
      checkPostNeutralization: true,
      sanitize: sanitizeDiagnosticText,
      messages: {
        emptyRaw: "Decode 启动命令在清除空白或控制序列后为空，已拒绝生成配置体检分析载荷。",
        invalidRaw: "Decode 启动命令包含非法控制字符（NUL 或孤立 UTF-16 代理项），已拒绝生成分析载荷。",
        overMaxRaw: (len) =>
          `Decode 启动命令长度为 ${len}，超过单次体检上限（${MAX_DOCTOR_COMMAND_CHARS}），拒绝静默截断分析。`,
        emptySanitized: "脱敏及清理注释后 Decode 启动命令为空，已拒绝生成配置体检分析载荷。",
        invalidSanitized: "脱敏后 Decode 启动命令包含非法控制字符，已拒绝生成分析载荷。",
        overMaxSanitized: (len) =>
          `脱敏及安全转义后 Decode 启动命令长度为 ${len}，超过上限（${MAX_DOCTOR_COMMAND_CHARS}），已拒绝静默截断分析。`,
      },
    });
    if (!dec.ok) return dec;
    decodeCommand = dec.sanitized[0]!;
  }

  const rawModelId = input.modelId?.trim();
  let normalizedModelId: string | undefined;
  if (rawModelId && rawModelId.toLowerCase() !== "auto") {
    if (hasInvalidDoctorCommandChars(rawModelId)) {
      return {
        ok: false,
        reason: "模型标识包含非法控制字符（NUL 或孤立 UTF-16 代理项），已拒绝生成分析载荷。",
      };
    }
    const cleanModelId = sanitizeDiagnosticText(stripTerminalControlSequences(rawModelId)).sanitized.trim();
    if (!cleanModelId || !stripBoundedHtmlComments(cleanModelId).trim()) {
      return {
        ok: false,
        reason: "模型标识在脱敏及清理注释后为空，已拒绝生成配置体检分析载荷。",
      };
    }
    const clipped = sliceCodePointSafe(cleanModelId, 120);
    const modelIdServerLen = measurePostNeutralizationLength(clipped, false);
    if (modelIdServerLen > 120) {
      return {
        ok: false,
        reason: `模型标识在脱敏及安全转义后长度为 ${modelIdServerLen} 字符，超过上限（120 字符），已拒绝生成分析载荷。`,
      };
    }
    normalizedModelId = clipped;
  }
  const resolvedTraits = resolveDoctorModelTraits(normalizedModelId, input.modelTraitOverride);
  return {
    ok: true,
    payload: {
      kind: "doctor",
      command,
      ...(decodeCommand ? { decodeCommand } : {}),
      ...(input.mode ? { mode: input.mode } : {}),
      ...(input.hardwareFamily ? { hardwareFamily: input.hardwareFamily } : {}),
      ...(decodeCommand && input.decodeHardwareFamily
        ? { decodeHardwareFamily: input.decodeHardwareFamily }
        : {}),
      ...(input.version ? { version: input.version } : {}),
      ...(input.crossNodeRoce !== undefined ? { crossNodeRoce: input.crossNodeRoce } : {}),
      ...(normalizedModelId ? { modelId: normalizedModelId } : {}),
      ...(resolvedTraits ? { modelTraitOverride: resolvedTraits } : {}),
    },
  };
}

export function buildDoctorChatAnalysis(
  input: BuildDoctorChatAnalysisInput,
): DoctorChatAnalysisPayload | undefined {
  const res = buildDoctorChatAnalysisWithReason(input);
  return res.ok ? res.payload : undefined;
}

export const MAX_SHARE_CUSTOM_MODEL_CHARS = 4096;

export function hasNonFiniteNumber(value: unknown, maxDepth = MAX_JSON_VALIDATION_DEPTH): boolean {
  const safety = inspectJsonSafety(value, maxDepth);
  return safety.hasNonFinite || safety.exceededDepth;
}

export function evaluateCalculatorModelGate(
  modelInput: string,
  useCustomJson: boolean,
): Wave3ModelGateResult {
  if (useCustomJson) {
    const trimmed = modelInput.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        const safety = inspectJsonSafety(parsed);
        if (safety.exceededDepth) {
          return {
            ok: false,
            error: "自定义 config.json 嵌套层级过深，请精简后再估算显存与并行方案。",
          };
        }
        if (safety.hasNonFinite) {
          return {
            ok: false,
            error: "自定义 config.json 包含溢出或非有限数值（如 1e400），请修正后再估算显存与并行方案。",
          };
        }
      } catch {
        // Let evaluateWave3ModelGate report standard JSON syntax diagnostics.
      }
    }
  }
  return evaluateWave3ModelGate(modelInput);
}

export function parseCustomModelParam(params?: URLSearchParams): string | null {
  const raw = params?.get("customModel")?.trim();
  if (!raw || raw.length > MAX_SHARE_CUSTOM_MODEL_CHARS || !raw.startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const safety = inspectJsonSafety(parsed);
    if (safety.hasNonFinite || safety.exceededDepth) return null;
    const clean = sanitizeStructuralJsonLeaves(extractStructuralHfConfig(parsed));
    return JSON.stringify(clean, null, 2);
  } catch {
    return null;
  }
}

export function serializeCustomModelForShare(rawJson: string) {
  return compactModelConfig(rawJson, MAX_SHARE_CUSTOM_MODEL_CHARS);
}

export function compactModelConfig(
  rawJson: string,
  limit: number,
): { ok: true; compact: string } | { ok: false; reason: string } {
  const trimmed = rawJson.trim();
  if (!trimmed.startsWith("{")) {
    return { ok: false, reason: "自定义 config.json 格式无效，暂不支持生成参数链接。" };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, reason: "自定义 config.json 须为 JSON 对象，暂不支持生成参数链接。" };
    }
    const safety = inspectJsonSafety(parsed);
    if (safety.exceededDepth) {
      return {
        ok: false,
        reason: "自定义 config.json 嵌套层级过深，暂不支持生成参数链接。",
      };
    }
    if (safety.hasNonFinite) {
      return {
        ok: false,
        reason: "自定义 config.json 包含溢出或非有限数值（如 1e400），请修正后再复制参数链接。",
      };
    }
    let clean: Record<string, unknown>;
    try {
      clean = sanitizeStructuralJsonLeaves(extractStructuralHfConfig(parsed)) as Record<string, unknown>;
    } catch (err) {
      const rawLen = JSON.stringify(parsed).length;
      if (rawLen > limit) {
        return {
          ok: false,
          reason: `自定义 config.json 压缩后为 ${rawLen} 字符，超过链接上限（${limit} 字符），请直接分享 config.json 原文。`,
        };
      }
      const detail = err instanceof Error && err.message ? `（${err.message}）` : "";
      return {
        ok: false,
        reason: `自定义 config.json 含无法安全压缩的启动校验或结构字段${detail}，请修正后再复制参数链接。`,
      };
    }
    const compact = JSON.stringify(clean);
    if (compact.length > limit) {
      return {
        ok: false,
        reason: `自定义 config.json 压缩后为 ${compact.length} 字符，超过链接上限（${limit} 字符），请直接分享 config.json 原文。`,
      };
    }
    return { ok: true, compact };
  } catch {
    return { ok: false, reason: "自定义 config.json 存在语法或结构错误，请修正后再复制参数链接。" };
  }
}
