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
  WAVE4_DEMO_PRESETS,
  type Wave3ModelGateResult,
  type WeightPrecision,
} from "../../sim/modelspec/deployCalculator";
import { type CaptureSettings, captureSettings } from "../../sim/modelspec/graphCapture";
import { EXTENDED_MODEL_PRESETS } from "../../sim/modelspec/modelResolution";
import { extractStructuralHfConfig } from "../../sim/modelspec/parseHfConfig";
import { MODEL_PRESETS } from "../../sim/modelspec/presets";
import { parseAscendStartupLog } from "../../sim/modelspec/startupLogParser";
import {
  type AscendFamily,
  type AscendTargetVersion,
  type CudaGraphMode,
  isAscendTargetVersion,
  type RuleVersion,
} from "../../sim/rules";
import {
  type DiagnosticRedactionMasks,
  redactDiagnosticCredentials,
  stripTerminalControlSequences,
} from "../../sim/shared/yamlRedactor";
import {
  classifyEvidenceLine,
  DECISIVE_ERROR_CODE_RE,
  DECISIVE_ERROR_CODE_SOURCE,
  findSplitRulePredicateGroups,
  getAllPrimarySignalBuckets,
  getPrimarySignalBucket,
  getUtf8ByteLength,
  getVllmMetricSampleName,
  guardMalformedMetricLinesForAnalyzer,
  hasMetricsTruncatedMarker,
  isAscendScopeContextLine,
  isBenignSuppressedDiagnosticLine,
  isConsumedMetricSampleLine,
  isRuleEvidenceLine,
  isVisibleDevicesContextLine,
  METRICS_TRUNCATED_MARKER,
  measurePostNeutralizationLength,
  sliceUtf8BytesSafe,
  stripBoundedHtmlComments,
  stripDiagnosticControlAndInvisibleChars,
  stripLogIdFieldsForErrorCodes,
} from "../../sim/troubleshoot/evidenceLineMatcher";
import { TROUBLESHOOT_FIXTURES } from "../../sim/troubleshoot/fixtures";
import {
  analyzeTroubleshootInput,
  extractRank,
  extractRankMatch,
  extractTimestamp,
  RANK_PATTERNS,
} from "../../sim/troubleshoot/logAnalyzer";
import { TIMELINE_SCENARIOS, type TimelineScenarioId } from "../../sim/troubleshoot/timelineSandbox";
import type { ChatAnalysisPayload } from "../wiki/chat-controller";

export {
  type DoctorModelTraitOverride,
  extractDoctorModelTraitsFromSpec,
  extractRank,
  hasMetricsTruncatedMarker,
  isRuleEvidenceLine,
  METRICS_TRUNCATED_MARKER,
  RANK_PATTERNS,
  resolveDoctorModelTraits,
  stripDiagnosticControlAndInvisibleChars,
  stripTerminalControlSequences,
};

export const MAX_WORKBENCH_SHARE_URL_CHARS = 4096;
export const MAX_DOCTOR_COMMAND_CHARS = 8 * 1024;
export const MAX_TROUBLESHOOT_TIMELINE_STEP = 1;

const ALLOWED_PRECISIONS = new Set<WeightPrecision>([
  "bf16",
  "fp16",
  "w8a8",
  "w8a8_dynamic",
  "w4a8",
  "fp8_block",
  "w8a8sc_310p",
]);

const ALLOWED_KV_DTYPES = new Set<KvCacheDtype>(["auto", "int8", "mxfp8"]);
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
  "qwen3-235b-a22b",
  "deepseek-v4-1-flash",
  "glm-5-3-flash",
  ...MODEL_PRESETS.map((p) => p.id),
  ...WAVE4_DEMO_PRESETS.map((d) => d.id),
  ...EXTENDED_MODEL_PRESETS.map((e) => e.id),
]);
export type LegacyUpgradeFromVersion = "v0.23.0" | "v0.26.0rc" | "v0.30.0" | "v0.32.0rc";

const ALLOWED_HARDWARE_FAMILIES = new Set<AscendFamily>(["A2", "A3", "310P", "A5"]);
const ALLOWED_RULE_VERSIONS = new Set<AscendTargetVersion>(["v0.30.0", "v0.32.0rc", "v0.34.0", "main"]);
const ALLOWED_UPGRADE_FROM_VERSIONS = new Set<LegacyUpgradeFromVersion>([
  "v0.23.0",
  "v0.26.0rc",
  "v0.30.0",
  "v0.32.0rc",
]);
const ALLOWED_DOCTOR_TOPOLOGIES = new Set<"single" | "pd">(["single", "pd"]);
export type DoctorModelHintKey =
  | "auto"
  | "qwen3-0.6b"
  | "qwen3-8b"
  | "qwen3-30b-a3b"
  | "qwen3-32b"
  | "qwen3-235b-a22b"
  | "deepseek-v4-1-flash"
  | "glm-5-3-flash";

const ALLOWED_DOCTOR_HINTS = new Set<DoctorModelHintKey>([
  "auto",
  "qwen3-0.6b",
  "qwen3-8b",
  "qwen3-30b-a3b",
  "qwen3-32b",
  "qwen3-235b-a22b",
  "deepseek-v4-1-flash",
  "glm-5-3-flash",
]);
const ALLOWED_DOCTOR_PRESETS = new Set<string>(DOCTOR_PRESETS.map((p) => p.id));
const ALLOWED_TROUBLESHOOT_PANELS = new Set<"logs" | "timeline">(["logs", "timeline"]);
const ALLOWED_TROUBLESHOOT_FIXTURES = new Set<string>(TROUBLESHOOT_FIXTURES.map((f) => f.id));
const ALLOWED_TIMELINE_SCENARIOS = new Set<TimelineScenarioId>(TIMELINE_SCENARIOS.map((s) => s.id));
const SAFE_WIKI_SLUG_RE = /^[a-z0-9][a-z0-9-_]{0,127}$/i;
const UNSAFE_ANCHOR_CHAR_RE = /[\r\n\0/\\=<>@"'`#]/;

function sanitizeWikiBackAnchor(rawAnchor: string | null | undefined): string | null {
  const clean = stripTerminalControlSequences(rawAnchor ?? "")
    .trim()
    .replace(/^#+/, "");
  if (!clean || clean.length > 128 || UNSAFE_ANCHOR_CHAR_RE.test(clean)) return null;
  if (sanitizeDiagnosticText(clean).redactionCount > 0) return null;
  return clean;
}

export type WorkbenchTabId = "calculator" | "doctor" | "troubleshoot" | "wargame";

export function preserveWikiBackParams(target: URLSearchParams, preserve?: URLSearchParams): void {
  if (!preserve) return;
  const fromPage = preserve.get("fromPage")?.trim();
  const safeAnchor = sanitizeWikiBackAnchor(preserve.get("fromAnchor"));
  if (fromPage && SAFE_WIKI_SLUG_RE.test(fromPage)) {
    target.set("fromPage", fromPage);
    if (safeAnchor) {
      target.set("fromAnchor", safeAnchor);
    }
  }
}

export function applyControlledTabQueryUpdate(
  activeTab: WorkbenchTabId,
  ownerTab: WorkbenchTabId,
  currentParams: URLSearchParams,
  nextTabParams: URLSearchParams,
): URLSearchParams | null {
  if (activeTab !== ownerTab) return null;
  const merged = new URLSearchParams();
  merged.set("tab", ownerTab);
  preserveWikiBackParams(merged, currentParams);
  for (const [k, v] of nextTabParams.entries()) {
    if (k === "tab" || k === "fromPage" || k === "fromAnchor") continue;
    merged.set(k, v);
  }
  return merged.toString() === currentParams.toString() ? null : merged;
}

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
  queryEnumCodec("preset", "presetId", ALLOWED_PRESETS),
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
      if (isAscendTargetVersion(v)) out.version = v;
    },
    write(input, next) {
      if (isAscendTargetVersion(input.version)) next.set("version", input.version);
    },
  },
];

export function parseCalculatorQueryParams(params: URLSearchParams): CalculatorQueryOverrides {
  return runQueryCodecsParse(CALCULATOR_QUERY_CODECS, params);
}

export function buildCalculatorQueryParams(
  input: CalculatorQueryOverrides,
  preserve?: URLSearchParams,
): URLSearchParams {
  const next = new URLSearchParams();
  next.set("tab", "calculator");
  preserveWikiBackParams(next, preserve);
  return runQueryCodecsWrite(CALCULATOR_QUERY_CODECS, input, next);
}

export interface ToolsBackTarget {
  pathname: string;
  hash: string;
  fromPage: string | null;
}

export function resolveToolsBackTarget(params: URLSearchParams): ToolsBackTarget {
  const rawPage = params.get("fromPage")?.trim() ?? "";
  if (!rawPage || !SAFE_WIKI_SLUG_RE.test(rawPage)) {
    return { pathname: "/wiki", hash: "", fromPage: null };
  }
  const safeAnchor = sanitizeWikiBackAnchor(params.get("fromAnchor"));
  return {
    pathname: `/wiki/${rawPage}`,
    hash: safeAnchor ? `#${safeAnchor}` : "",
    fromPage: rawPage,
  };
}

export function cardIdToHardwareFamily(cardId: string): AscendFamily {
  const lower = cardId.toLowerCase();
  if (lower.startsWith("310p")) return "310P";
  if (lower.startsWith("a3")) return "A3";
  if (lower.startsWith("a5") || lower.startsWith("950")) return "A5";
  return "A2";
}

export function hasReconcilableStartupMetrics(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed) return false;
  const startup = parseAscendStartupLog(trimmed);
  if (startup.matchedLines.length > 0) return true;
  const diag = analyzeTroubleshootInput(guardMalformedMetricLinesForAnalyzer(trimmed));
  if (diag.findings.some((f) => f.category === "memory")) return true;
  if (diag.metrics.kvCacheUsageRatio !== undefined) return true;
  return false;
}

const WORKBENCH_REDACTION_MASKS: DiagnosticRedactionMasks = {
  keyMask: "[REDACTED_KEY]",
  tokenMask: "[REDACTED_TOKEN]",
  flagMask: "[REDACTED]",
  privateKeyMask: "[REDACTED_PRIVATE_KEY]",
  authMask: "[REDACTED_AUTH]",
  ipMask: "<REDACTED_IP>",
  bracketedIpMask: "[<REDACTED_IP>]",
};

export function sanitizeDiagnosticText(raw: string): { sanitized: string; redactionCount: number } {
  const pass1 = redactDiagnosticCredentials(raw, WORKBENCH_REDACTION_MASKS);
  const stripped = stripDiagnosticControlAndInvisibleChars(pass1.text);
  if (stripped === pass1.text) {
    return { sanitized: stripped, redactionCount: pass1.count };
  }
  const pass2 = redactDiagnosticCredentials(stripped, WORKBENCH_REDACTION_MASKS);
  return { sanitized: pass2.text, redactionCount: pass1.count + pass2.count };
}

export interface DoctorHandoffPayload {
  readonly seq: number;
  readonly commandText: string;
  readonly topology?: "single" | "pd" | undefined;
  readonly decodeCommandText?: string | undefined;
  readonly decodeHardwareFamily?: AscendFamily | undefined;
  readonly hardwareFamily: AscendFamily;
  readonly cardId?: AscendCalcCardId | undefined;
  readonly weightPrecision?: WeightPrecision | undefined;
  readonly version: AscendTargetVersion;
  readonly sourceLabel: string;
  readonly modelId?: string | undefined;
  readonly modelTraitOverride?: DoctorModelTraitOverride | undefined;
}

export interface ReconcileHandoffPayload {
  readonly seq: number;
  readonly logText: string;
  readonly sourceLabel: string;
  readonly cardId?: AscendCalcCardId | undefined;
  readonly tpSize?: number | undefined;
  readonly hasStartupLines?: boolean | undefined;
}

export interface TroubleshootHandoffPayload {
  readonly seq: number;
  readonly logText: string;
  readonly attachedCommand?: string | undefined;
  readonly sourceLabel: string;
}

export interface KnobsHandoffPayload {
  readonly seq: number;
  readonly commandText?: string | undefined;
  readonly baseCommandText?: string | undefined;
  readonly initialSelections?: Readonly<Record<string, string | number | boolean>> | undefined;
  readonly focusKnobIds?: readonly string[] | undefined;
  readonly searchQuery?: string | undefined;
  readonly hardwareFamily?: AscendFamily | undefined;
  readonly version?: AscendTargetVersion | undefined;
  readonly sourceLabel: string;
}

export interface CalculatorConfigHandoffPayload {
  readonly seq: number;
  readonly configJsonText: string;
  readonly sourceLabel: string;
}

export interface CalculatorScriptHandoffPayload {
  readonly seq: number;
  readonly topology: "colocated" | "pd";
  readonly scriptText?: string | undefined;
  readonly prefillScriptText?: string | undefined;
  readonly decodeScriptText?: string | undefined;
  readonly cardId?: AscendCalcCardId | undefined;
  readonly decodeCardId?: AscendCalcCardId | undefined;
  readonly version?: AscendTargetVersion | undefined;
  readonly configJsonText?: string | undefined;
  readonly sourceLabel: string;
}

function createHandoffChannel<T extends { readonly seq: number }>(notify: () => void) {
  let seq = 0;
  let payload: T | null = null;
  return {
    get: () => payload,
    send(input: Omit<T, "seq">): T {
      seq += 1;
      payload = { ...input, seq } as T;
      notify();
      return payload;
    },
    consume(lastConsumedSeq = 0): T | null {
      if (!payload || payload.seq <= lastConsumedSeq) return null;
      const next = payload;
      payload = null;
      return next;
    },
  };
}

export function createWorkbenchHandoffStore() {
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const doctor = createHandoffChannel<DoctorHandoffPayload>(notify);
  const reconcile = createHandoffChannel<ReconcileHandoffPayload>(notify);
  const troubleshoot = createHandoffChannel<TroubleshootHandoffPayload>(notify);
  const knobs = createHandoffChannel<KnobsHandoffPayload>(notify);
  const calculatorConfig = createHandoffChannel<CalculatorConfigHandoffPayload>(notify);
  const calculatorScript = createHandoffChannel<CalculatorScriptHandoffPayload>(notify);

  return {
    getState: () => ({
      doctorPayload: doctor.get(),
      reconcilePayload: reconcile.get(),
      troubleshootPayload: troubleshoot.get(),
      knobsPayload: knobs.get(),
      calculatorConfigPayload: calculatorConfig.get(),
      calculatorScriptPayload: calculatorScript.get(),
    }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sendToDoctor: doctor.send,
    consumeDoctor: doctor.consume,
    sendToReconcile: reconcile.send,
    consumeReconcile: reconcile.consume,
    sendToTroubleshoot: troubleshoot.send,
    consumeTroubleshoot: troubleshoot.consume,
    sendToKnobs: knobs.send,
    consumeKnobs: knobs.consume,
    sendToCalculatorConfig: calculatorConfig.send,
    consumeCalculatorConfig: calculatorConfig.consume,
    sendToCalculatorScript: calculatorScript.send,
    consumeCalculatorScript: calculatorScript.consume,
  };
}

export const workbenchHandoffStore = createWorkbenchHandoffStore();

const MAX_DEPLOY_CONFIG_BYTES = 64 * 1024;
const MAX_TROUBLESHOOT_CHARS = 64 * 1024;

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

export function hasExplicitDoctorQueryParams(params?: URLSearchParams): boolean {
  if (!params) return false;
  return DOCTOR_SHARE_QUERY_KEYS.some((k) => params.has(k));
}

/** True when `str` contains an unpaired UTF-16 surrogate code unit (0xD800–0xDFFF). */
function hasLoneSurrogate(str: string): boolean {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        continue;
      }
      return true;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** Shared Doctor command character policy enforced identically at encode, share-link, chat, and decode time. */
function hasInvalidDoctorCommandChars(str: string): boolean {
  return str.includes("\0") || hasLoneSurrogate(str);
}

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

/** Clamp `[start, end]` inward so slicing never splits a UTF-16 surrogate pair. */
function clampSliceBoundsCodePointSafe(str: string, start: number, end: number): [number, number] {
  let s = Math.max(0, Math.min(start, str.length));
  let e = Math.max(s, Math.min(end, str.length));
  if (s > 0 && s < str.length) {
    const c = str.charCodeAt(s);
    const prev = str.charCodeAt(s - 1);
    if (c >= 0xdc00 && c <= 0xdfff && prev >= 0xd800 && prev <= 0xdbff) {
      s += 1;
    }
  }
  if (e > s && e < str.length) {
    const prev = str.charCodeAt(e - 1);
    const next = str.charCodeAt(e);
    if (prev >= 0xd800 && prev <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      e -= 1;
    }
  }
  return [s, Math.max(s, e)];
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(encoded: string): Uint8Array | null {
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length % 4 === 1) return null;
  const padLen = (4 - (encoded.length % 4)) % 4;
  const b64 = `${encoded.replace(/-/g, "+").replace(/_/g, "/")}${"=".repeat(padLen)}`;
  try {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function encodeDoctorCommandParam(text: string): string {
  if (hasInvalidDoctorCommandChars(text)) {
    throw new RangeError("Doctor command parameter contains disallowed NUL or lone surrogate character.");
  }
  return bytesToBase64Url(new TextEncoder().encode(text));
}

export function decodeDoctorCommandParam(
  encoded: string,
  maxEncodedChars = MAX_WORKBENCH_SHARE_URL_CHARS,
): string | null {
  const trimmed = encoded.trim();
  if (!trimmed || trimmed.length > maxEncodedChars) return null;
  const bytes = base64UrlToBytes(trimmed);
  if (!bytes) return null;
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const cleaned = stripBoundedHtmlComments(
      stripDiagnosticControlAndInvisibleChars(stripTerminalControlSequences(decoded)),
    );
    if (
      hasInvalidDoctorCommandChars(decoded) ||
      !decoded.trim() ||
      !cleaned.trim() ||
      measureMaxCharOrUtf8Bytes(decoded) > MAX_DOCTOR_COMMAND_CHARS
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export interface DoctorQueryOverrides {
  topology?: "single" | "pd" | undefined;
  presetId?: string | undefined;
  hardwareFamily?: AscendFamily | undefined;
  decodeHardwareFamily?: AscendFamily | undefined;
  version?: AscendTargetVersion | undefined;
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
  queryEnumCodec("ver", "version", ALLOWED_RULE_VERSIONS),
  queryEnumCodec("fromVer", "fromVersion", ALLOWED_UPGRADE_FROM_VERSIONS),
  queryEnumCodec("hint", "modelHint", ALLOWED_DOCTOR_HINTS),
  queryBoolCodec("roce", "crossNodeRoce", "tri", true),
];

function decodeSafeDoctorCmdParam(raw: string | null): string | null {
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
  const withinShareBudget =
    (fullUrlLength === undefined || fullUrlLength <= MAX_WORKBENCH_SHARE_URL_CHARS) &&
    params.toString().length <= MAX_WORKBENCH_SHARE_URL_CHARS;
  if (!withinShareBudget) return out;

  const rawMid = params.get("mid")?.trim();
  if (rawMid && ALLOWED_PRESETS.has(rawMid)) out.sharedModelId = rawMid;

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
  next.set("tab", "doctor");
  preserveWikiBackParams(next, preserve);
  return runQueryCodecsWrite(DOCTOR_QUERY_CODECS, input, next);
}

export type DoctorShareLinkResult =
  | {
      ok: true;
      url: string;
      params: URLSearchParams;
      redactionCount: number;
      usesPresetOnly: boolean;
    }
  | {
      ok: false;
      reason: string;
    };

interface DoctorCommandValidationMessages {
  emptyRaw: string;
  invalidRaw: string;
  overMaxRaw: (len: number) => string;
  emptySanitized?: string;
  invalidSanitized: string;
  overMaxSanitized: (len: number) => string;
}

function validateAndSanitizeDoctorCommands(
  rawInputs: readonly string[],
  opts: {
    trimSanitized?: boolean;
    checkPostNeutralization?: boolean;
    messages: DoctorCommandValidationMessages;
  },
): { ok: true; sanitized: string[]; redactionCount: number } | { ok: false; reason: string } {
  const { messages, trimSanitized = false, checkPostNeutralization = false } = opts;
  const stripped = rawInputs.map((s) => stripTerminalControlSequences(s));
  for (const raw of stripped) {
    if (!raw.trim()) return { ok: false, reason: messages.emptyRaw };
  }
  for (const raw of stripped) {
    if (hasInvalidDoctorCommandChars(raw)) return { ok: false, reason: messages.invalidRaw };
  }
  for (const raw of stripped) {
    const len = measureMaxCharOrUtf8Bytes(raw);
    if (len > MAX_DOCTOR_COMMAND_CHARS) return { ok: false, reason: messages.overMaxRaw(len) };
  }
  const results = stripped.map((raw) => sanitizeDiagnosticText(raw));
  const sanitized = results.map((r) => (trimSanitized ? r.sanitized.trim() : r.sanitized));
  for (const cmd of sanitized) {
    if (!cmd.trim() || !stripBoundedHtmlComments(cmd).trim()) {
      return { ok: false, reason: messages.emptySanitized ?? messages.emptyRaw };
    }
  }
  for (const cmd of sanitized) {
    if (hasInvalidDoctorCommandChars(cmd)) return { ok: false, reason: messages.invalidSanitized };
  }
  for (const cmd of sanitized) {
    const wireLen = measureMaxCharOrUtf8Bytes(cmd);
    const effectiveLen = checkPostNeutralization
      ? Math.max(wireLen, measurePostNeutralizationLength(cmd, true))
      : wireLen;
    if (effectiveLen > MAX_DOCTOR_COMMAND_CHARS) {
      return { ok: false, reason: messages.overMaxSanitized(effectiveLen) };
    }
  }
  return {
    ok: true,
    sanitized,
    redactionCount: results.reduce((sum, r) => sum + r.redactionCount, 0),
  };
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

export const TROUBLESHOOT_SHARE_QUERY_KEYS = [
  "panel",
  "fixture",
  "scenario",
  "step",
  "ghost",
  "zoom",
  "ver",
  "soc",
  "err",
  "model",
  "rank",
  "line",
  "cap",
] as const;

export const TROUBLESHOOT_CAPSULE_PREFIX = "v2_" as const;
export const MAX_TROUBLESHOOT_CAPSULE_CHARS = 256;
const ALLOWED_TIMELINE_ZOOMS = new Set<1 | 2 | 4>([1, 2, 4]);
const SAFE_ERR_TAG_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,47}$/;
const SAFE_MODEL_TAG_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,47}$/;

function sanitizeTroubleshootTag(raw: string | null | undefined, re: RegExp): string | undefined {
  const clean = stripTerminalControlSequences(raw ?? "").trim();
  if (!clean || !re.test(clean)) return undefined;
  if (sanitizeDiagnosticText(clean).redactionCount > 0) return undefined;
  return clean;
}

export function computeCrc16Ccitt(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= (bytes[i]! & 0xff) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

export function hasExplicitTroubleshootQueryParams(params?: URLSearchParams): boolean {
  if (!params) return false;
  return TROUBLESHOOT_SHARE_QUERY_KEYS.some((k) => params.has(k));
}

export function matchExactTroubleshootFixtureId(rawText: string): string | undefined {
  return TROUBLESHOOT_FIXTURES.find((f) => f.content === rawText)?.id;
}

export interface TroubleshootQueryOverrides {
  panel?: "logs" | "timeline" | undefined;
  fixtureId?: string | undefined;
  scenarioId?: TimelineScenarioId | undefined;
  step?: number | undefined;
  ghost?: boolean | undefined;
  zoom?: 1 | 2 | 4 | undefined;
  ver?: AscendTargetVersion | undefined;
  soc?: AscendFamily | undefined;
  err?: string | undefined;
  model?: string | undefined;
  rank?: number | undefined;
  line?: number | undefined;
}

type TroubleshootCapsuleRecord = Partial<Record<string, unknown>>;

interface TroubleshootFieldCodec {
  readonly prop: keyof TroubleshootQueryOverrides;
  readonly queryKey: string;
  readonly capsuleKey: string;
  readonly inShareHeader?: true;
  readonly normalize: (raw: unknown) => unknown;
  readonly parseQuery: (raw: string | null, out: TroubleshootQueryOverrides) => void;
  readonly writeQuery: (norm: TroubleshootQueryOverrides, next: URLSearchParams) => void;
  readonly toCapsule: (val: unknown) => unknown;
  readonly fromCapsule: (raw: unknown) => unknown;
}

const tsEnumCodec = <K extends keyof TroubleshootQueryOverrides, V extends string>(
  prop: K,
  queryKey: string,
  capsuleKey: string,
  allowed: ReadonlySet<V>,
  inShareHeader?: true,
): TroubleshootFieldCodec => ({
  prop,
  queryKey,
  capsuleKey,
  ...(inShareHeader ? { inShareHeader: true as const } : {}),
  normalize: (v) => (typeof v === "string" && allowed.has(v as V) ? v : undefined),
  parseQuery: (raw, out) => {
    const s = raw?.trim();
    if (s && allowed.has(s as V)) (out as Record<string, unknown>)[prop] = s;
  },
  writeQuery: (norm, next) => {
    const v = norm[prop];
    if (typeof v === "string") next.set(queryKey, v);
  },
  toCapsule: (v) => v,
  fromCapsule: (v) => (typeof v === "string" ? v : undefined),
});

const tsIntCodec = <K extends keyof TroubleshootQueryOverrides>(
  prop: K,
  queryKey: string,
  capsuleKey: string,
  min: number,
  max: number,
  inShareHeader?: true,
): TroubleshootFieldCodec => ({
  prop,
  queryKey,
  capsuleKey,
  ...(inShareHeader ? { inShareHeader: true as const } : {}),
  normalize: (v) =>
    typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max ? v : undefined,
  parseQuery: (raw, out) => {
    const n = parseStrictBoundedInt(raw, min, max, true);
    if (n !== undefined) (out as Record<string, unknown>)[prop] = n;
  },
  writeQuery: (norm, next) => {
    const v = norm[prop];
    if (v !== undefined) next.set(queryKey, String(v));
  },
  toCapsule: (v) => v,
  fromCapsule: (v) => (typeof v === "number" ? v : undefined),
});

const tsTagCodec = <K extends keyof TroubleshootQueryOverrides>(
  prop: K,
  queryKey: string,
  capsuleKey: string,
  re: RegExp,
): TroubleshootFieldCodec => ({
  prop,
  queryKey,
  capsuleKey,
  inShareHeader: true,
  normalize: (v) => (typeof v === "string" ? sanitizeTroubleshootTag(v, re) : undefined),
  parseQuery: (raw, out) => {
    const clean = sanitizeTroubleshootTag(raw, re);
    if (clean) (out as Record<string, unknown>)[prop] = clean;
  },
  writeQuery: (norm, next) => {
    const v = norm[prop];
    if (typeof v === "string") next.set(queryKey, v);
  },
  toCapsule: (v) => v,
  fromCapsule: (v) => (typeof v === "string" ? v : undefined),
});

const TROUBLESHOOT_FIELD_CODECS: readonly TroubleshootFieldCodec[] = [
  {
    ...tsEnumCodec("panel", "panel", "p", ALLOWED_TROUBLESHOOT_PANELS, true),
    toCapsule: (v) => (v === "timeline" ? "t" : "l"),
    fromCapsule: (v) => (v === "t" ? "timeline" : v === "l" ? "logs" : undefined),
  },
  tsEnumCodec("fixtureId", "fixture", "f", ALLOWED_TROUBLESHOOT_FIXTURES, true),
  tsEnumCodec("scenarioId", "scenario", "s", ALLOWED_TIMELINE_SCENARIOS, true),
  tsIntCodec("step", "step", "st", 0, MAX_TROUBLESHOOT_TIMELINE_STEP, true),
  {
    prop: "ghost",
    queryKey: "ghost",
    capsuleKey: "g",
    normalize: (v) => (v === true ? true : undefined),
    parseQuery: (raw, out) => {
      const b = parseQueryBoolTri(raw, true);
      if (b === true) out.ghost = true;
      else if (b === false) delete out.ghost;
    },
    writeQuery: (norm, next) => {
      if (norm.ghost) next.set("ghost", "1");
    },
    toCapsule: (v) => (v ? 1 : undefined),
    fromCapsule: (v) => (v === 1 ? true : undefined),
  },
  {
    prop: "zoom",
    queryKey: "zoom",
    capsuleKey: "z",
    normalize: (v) => (typeof v === "number" && ALLOWED_TIMELINE_ZOOMS.has(v as 1 | 2 | 4) ? v : undefined),
    parseQuery: (raw, out) => {
      const z = raw?.trim();
      if (z === "1" || z === "2" || z === "4") out.zoom = Number(z) as 1 | 2 | 4;
    },
    writeQuery: (norm, next) => {
      if (norm.zoom !== undefined && norm.zoom !== 1) next.set("zoom", String(norm.zoom));
    },
    toCapsule: (v) => (v !== 1 ? v : undefined),
    fromCapsule: (v) => (v === 1 || v === 2 || v === 4 ? v : undefined),
  },
  {
    ...tsEnumCodec("ver", "ver", "v", ALLOWED_RULE_VERSIONS, true),
    parseQuery: (raw, out) => {
      const v = raw?.trim();
      if (isAscendTargetVersion(v)) out.ver = v;
    },
  },
  tsEnumCodec("soc", "soc", "hw", ALLOWED_HARDWARE_FAMILIES, true),
  tsTagCodec("err", "err", "e", SAFE_ERR_TAG_RE),
  tsTagCodec("model", "model", "m", SAFE_MODEL_TAG_RE),
  tsIntCodec("rank", "rank", "r", 0, 4095),
  tsIntCodec("line", "line", "ln", 1, 1_000_000),
];

const TROUBLESHOOT_QUERY_ORDER = [
  "panel",
  "ver",
  "soc",
  "err",
  "model",
  "fixtureId",
  "scenarioId",
  "step",
  "ghost",
  "zoom",
  "rank",
  "line",
] as const;

const TROUBLESHOOT_CODEC_BY_PROP = new Map(TROUBLESHOOT_FIELD_CODECS.map((c) => [c.prop, c]));

function normalizeTroubleshootOverrides(input: TroubleshootQueryOverrides): TroubleshootQueryOverrides {
  const out: Record<string, unknown> = {};
  for (const codec of TROUBLESHOOT_FIELD_CODECS) {
    const val = codec.normalize(input[codec.prop]);
    if (val !== undefined) out[codec.prop] = val;
  }
  return out as TroubleshootQueryOverrides;
}

function encodeCapsuleRecord(record: TroubleshootCapsuleRecord): string {
  const payloadBytes = new TextEncoder().encode(JSON.stringify(record));
  const crc = computeCrc16Ccitt(payloadBytes);
  const framed = new Uint8Array(2 + payloadBytes.length);
  framed[0] = (crc >> 8) & 0xff;
  framed[1] = crc & 0xff;
  framed.set(payloadBytes, 2);
  return `${TROUBLESHOOT_CAPSULE_PREFIX}${bytesToBase64Url(framed)}`;
}

export function encodeTroubleshootCapsule(overrides: TroubleshootQueryOverrides): string | null {
  const norm = normalizeTroubleshootOverrides(overrides);
  const record: TroubleshootCapsuleRecord = {};
  for (const codec of TROUBLESHOOT_FIELD_CODECS) {
    const v = norm[codec.prop];
    if (v === undefined) continue;
    const wire = codec.toCapsule(v);
    if (wire !== undefined) record[codec.capsuleKey] = wire;
  }
  if (Object.keys(record).length === 0) return null;

  const trimmed: TroubleshootCapsuleRecord = { ...record };
  for (const dropKey of [null, "m", "e"] as const) {
    if (dropKey) delete trimmed[dropKey];
    const encoded = encodeCapsuleRecord(trimmed);
    if (encoded.length <= MAX_TROUBLESHOOT_CAPSULE_CHARS) return encoded;
  }
  return null;
}

export function decodeTroubleshootCapsule(raw: string | null | undefined): TroubleshootQueryOverrides | null {
  const trimmed = raw?.trim() ?? "";
  if (
    !trimmed ||
    !trimmed.startsWith(TROUBLESHOOT_CAPSULE_PREFIX) ||
    trimmed.length > MAX_TROUBLESHOOT_CAPSULE_CHARS
  ) {
    return null;
  }
  const bytes = base64UrlToBytes(trimmed.slice(TROUBLESHOOT_CAPSULE_PREFIX.length));
  if (!bytes || bytes.length < 4) return null;
  const expectedCrc = ((bytes[0]! & 0xff) << 8) | (bytes[1]! & 0xff);
  const payload = bytes.subarray(2);
  if (computeCrc16Ccitt(payload) !== expectedCrc) return null;

  try {
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(payload)) as Record<
      string,
      unknown
    >;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const candidate: Record<string, unknown> = {};
    for (const codec of TROUBLESHOOT_FIELD_CODECS) {
      candidate[codec.prop] = codec.fromCapsule(parsed[codec.capsuleKey]);
    }
    const norm = normalizeTroubleshootOverrides(candidate as TroubleshootQueryOverrides);
    return Object.keys(norm).length > 0 ? norm : null;
  } catch {
    return null;
  }
}

export function parseTroubleshootQueryParams(params: URLSearchParams): TroubleshootQueryOverrides {
  // Track 2: decode CRC16-verified capsule first (if present), then let explicit plaintext header override
  const out: TroubleshootQueryOverrides = { ...(decodeTroubleshootCapsule(params.get("cap")) ?? {}) };
  for (const codec of TROUBLESHOOT_FIELD_CODECS) {
    codec.parseQuery(params.get(codec.queryKey), out);
  }
  return out;
}

function writeTroubleshootParams(
  norm: TroubleshootQueryOverrides,
  next: URLSearchParams,
  shareHeaderOnly: boolean,
): void {
  for (const prop of TROUBLESHOOT_QUERY_ORDER) {
    const codec = TROUBLESHOOT_CODEC_BY_PROP.get(prop)!;
    if (shareHeaderOnly && !codec.inShareHeader) continue;
    codec.writeQuery(norm, next);
  }
}

export function buildTroubleshootQueryParams(
  input: TroubleshootQueryOverrides,
  preserve?: URLSearchParams,
): URLSearchParams {
  const norm = normalizeTroubleshootOverrides(input);
  const next = new URLSearchParams();
  next.set("tab", "troubleshoot");
  preserveWikiBackParams(next, preserve);
  writeTroubleshootParams(norm, next, false);
  return next;
}

export interface TroubleshootShareLinkResult {
  readonly url: string;
  readonly params: URLSearchParams;
  readonly capsule: string | null;
}

export function buildTroubleshootShareLink(
  input: TroubleshootQueryOverrides,
  preserve?: URLSearchParams,
  baseUrl = "http://localhost/#/tools",
): TroubleshootShareLinkResult {
  const norm = normalizeTroubleshootOverrides(input);
  const params = new URLSearchParams();
  // Track 1: Plaintext human-readable semantic header for incident chat readability
  params.set("tab", "troubleshoot");
  preserveWikiBackParams(params, preserve);
  writeTroubleshootParams(norm, params, true);

  // Track 2: Compact CRC16-protected state capsule (<= 256 chars) preserving full overrides
  const capsule = encodeTroubleshootCapsule(norm);
  if (capsule) params.set("cap", capsule);
  return { url: `${baseUrl}?${params.toString()}`, params, capsule };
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
export type TroubleshootChatAnalysisPayload = Extract<ChatAnalysisPayload, { kind: "troubleshoot" }>;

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
  return out as DeployChatAnalysisPayload;
}

/** Generic non-rule errors / exceptions / tracebacks kept behind primary rule evidence. */
const GENERIC_CRITICAL_FAULT_RE =
  /\b(?:RuntimeError|ValueError|AssertionError|KeyError|TypeError|AttributeError|MemoryError|OSError|ImportError|NotImplementedError|TimeoutError|ConnectionError|BrokenPipeError|ChildFailedError|SIGABRT|SIGBUS)\b|\b[A-Za-z_][A-Za-z0-9_]*(?:Error|Exception)\s*:|Traceback\s*\(most recent call last\)|^\s*File\s+"[^"\r\n]{1,200}",\s*line\s+\d+|\b(?:FATAL|CRITICAL|PANIC|ERROR)\b|heartbeat\s+timeout|ncclSystemError|ncclRemoteError|hccl\s+error|errno\s+98|broken\s+pipe|deadlock|core\s+dumped|(?:exit\s*code|returncode)\s*[=:]?\s*(?:-[1-9]\d*|[1-9]\d*)\b|returned\s+non-zero\s+exit/i;

const STAGE_AND_WARN_LINE_RE =
  /model\s+loading|load_model|loading\s+model\s+weights|profile_run|determine_available_memory|available\s+kv\s+cache|gpu\s+kv\s+cache|compile_or_warm_up_model|capture_model|aclgraph|npu\s+graph\s+memory|^\s*#\s*(?:HELP|TYPE)\s+vllm:|\bWARN(?:ING)?\b/i;

const TRACEBACK_CONTEXT_LINE_RE =
  /Traceback\s*\(most recent call last\)|File\s+"[^"\r\n]{1,200}",\s*line\s+\d+|\b(?:capture_model|compile_or_warm_up_model|load_model|load_weights|profile_run|Available KV cache memory|device_op\.py|wake_up|start_weight_update)\b/i;

const TRACEBACK_HEADER_RE = /Traceback\s*\(most recent call last\):/i;
const TRACEBACK_FRAME_OR_CONT_RE =
  /File\s+"[^"\r\n]{1,200}",\s*line\s+\d+|^\s{2,}\S|\]\s{2,}\S|Caused by:|During handling of the above exception|The above exception was the direct cause|Invocation of\s+\w+\s+method failed/i;

/**
 * Tier-0 zero-backtrack literal/code scanner for `compactOverlongLine`: derives ALL decisive
 * R13/R14/generic/device/HCCL codes from `evidenceLineMatcher.ts` without duplicating them.
 */
const TIER0_FAST_SCAN_RE = new RegExp(
  [
    DECISIVE_ERROR_CODE_SOURCE,
    "\\bACL_ERROR_[A-Z0-9_]+\\b",
    "\\bACLNN_ERR_[A-Z0-9_]+\\b",
    "(?:exit\\s*code|returncode|status)\\s*[=:]?\\s*(?:-[1-9]\\d*|[1-9]\\d*)\\b",
    "\\b(?:SIGKILL|SIGSEGV|SIGABRT|SIGBUS|OOMKilled|OutOfMemoryError)\\b",
    "out\\s+of\\s+memory",
    "No available memory for the cache blocks",
    "Free memory on device",
    "Error in memory profiling",
    "CheckSmmuFault",
    "retCode=0x0*[1-9a-f][0-9a-f]*",
    "(?:aicore|vector\\s+core)\\s+exception",
    "libopapi\\.so",
    "\\bZMQError\\b",
    "Address\\s+already\\s+in\\s+use",
    "\\bRaSocket\\w*\\b",
    "No route to host",
    "Cannot assign requested address",
    "Network is unreachable",
    "Connection refused",
    "\\b(?:EADDRNOTAVAIL|ENETUNREACH|EHOSTUNREACH|ECONNREFUSED)\\b",
    "DispatchFFNCombine",
    "HCCL_BUFFSIZE is too SMALL",
    "mc2 group is not initialized",
    "expert_map is required",
    "fused mc2 op cannot be used",
    "supports at most 512 experts",
    "ModelSlim quantization config not found",
    "doesn't support quant_type=",
    "There was no fake impl registered",
    "\\bBackendCompilerFailed\\b",
    "torch\\._dynamo\\.exc\\.Unsupported",
    "\\btiling failed\\b",
    "\\bCheckMlaAttrs\\b",
    "Aicore kernel execute failed",
    "(?:AI|Vector)\\s+Core kernel (?:task )?execution failed",
    "Check ascend device type failed",
    "AscendFAImpl does not support ACL graph capture",
    "adopt static quantization",
    "FRACTAL_NZ mode is enabled",
    "Please set weight_nz_mode=0",
    "Mooncake worker requires",
    "Prefill TP size must be divisible by Decode TP size",
    "Dest buffer device_id",
    "torch reserved memory:",
    "Running batch with cudagraph_mode:",
    "VLLM_LOGGING_LEVEL\\s*[:=]\\s*['\"]?DEBUG",
    "ASCEND_RT_VISIBLE_DEVICES",
    "aclrtGetPhyDevIdByUserDevId",
    "drvGetDevInfo",
    "aclrtSetDevice",
    "rtSetDevice",
    "(?:lib)?ascend_hal\\.so",
    "davinci_manager",
    "\\/dev\\/davinci\\d+",
    "DP adjusted local rank",
    "local_world_size",
    "\\b(?:HCCL_SOCKET_IFNAME|HCCL_IF_IP|GLOO_SOCKET_IFNAME|TP_SOCKET_IFNAME)\\b",
    "segmentation\\s+fault",
    "core\\s+dumped",
    "returned\\s+non-zero\\s+exit",
  ].join("|"),
  "gi",
);

/** Keyword-gated bounded-gap (`[^\r\n]{0,200}`) Tier-0 scanners so repetitive tokens stay linear-time. */
const TIER0_GAP_RULES: ReadonlyArray<{ gate: RegExp; re: RegExp }> = [
  { gate: /SOC_VERSION/i, re: /\bSOC_VERSION\b[^\r\n]{0,200}(?:mismatch|invalid|error|fail|unsupported)/gi },
  { gate: /\bdown\b/i, re: /\bRoCE\b[^\r\n]{0,120}(?:\blink\b|\bport\b)[^\r\n]{0,40}\bdown\b/gi },
  {
    gate: /quant_model_description\.json/i,
    re: /quant_model_description\.json[^\r\n]{0,200}(?:not found|missing|does not exist|corrupt|invalid|decode|error|fail)/gi,
  },
  {
    gate: /MooncakeConnector/i,
    re: /MooncakeConnector\w*\b[^'\r\n]{0,40}\b(?:does not support|not supported|unsupported|failed|error|timeout|refused)/gi,
  },
  { gate: /\bGE\b/i, re: /\bGE\s+(?:compile|graph\s+compile|build)\b[^\r\n]{0,120}(?:fail|error)/gi },
];

/**
 * Benign zero/suppression markers that cancel fault semantics in `logAnalyzer.hasFailureSemantics`
 * (`status=0`, `error_code=0`, `errno=0`, `status=0x0000`, `retCode=0`, `isSmmuFault is 0`,
 * `direct transfer completed`, `EI0006 count=0`, `*Error: none`, and standalone `INFO`/`DEBUG`).
 * Preserved at highest Tier-0 subPriority (`-1`) whenever an overlong line hits fault tokens so
 * compaction never strips the suppressor and manufactures a phantom fault.
 */
const BENIGN_SUPPRESSION_TOKEN_RE =
  /\b(?:ret|retCode|err(?:or)?(?:_?code)?|status|errno|exit[^\S\r\n]*code|returncode)[^\S\r\n]*[:=#][^\S\r\n]*(?:0x0+\b|0\b(?!x[1-9a-f])|ok\b|none\b|null\b|false\b)|isSmmuFault[^\S\r\n]+is[^\S\r\n]+0\b|direct[^\S\r\n]+transfer[^\S\r\n]+completed|OutOfMemoryError[^\S\r\n]*[:=][^\S\r\n]*(?:0|false|none|null)\b|VLLM_LOGGING_LEVEL[^\S\r\n]*[:=][^\S\r\n]*['"]?(?:INFO|WARN(?:ING)?|ERROR|CRITICAL|OFF|DISABLED)['"]?\b|\b(?:EI000[2469]|EJ0001)\b[^\r\n]{0,32}\b(?:count|cnt|total|num|hits)\s*[:=]\s*0\b|\b(?:EI000[2469]|EJ0001)(?:_(?:count|cnt|total|num))?\s*[:=]\s*0\b|\b(?:[A-Z][A-Za-z0-9_]*\.)*(?:[A-Z][A-Za-z0-9_]*(?:Error|Exception)|Exception)\s*:\s*(?:none|null|nil|ok|false|0)\b/gi;

const BENIGN_LOG_LEVEL_TOKEN_RE = /\b(?:INFO|DEBUG)\b/gi;

/** Tier-1 wait cascades, remaining CANN/HCCL codes, and Python exceptions (all bounded gaps). */
const TIER1_SCAN_RE =
  /\b(?:EI0002|EI0006|HCCL_E_WAIT_TIMEOUT)\b|Notify\s+wait\s+execute\s+timeout|Watchdog\s+caught|EngineCore(?:Proc)?\b[^\r\n]{0,50}died unexpectedly|\b(?:BrokenPipeError|ChildFailedError)\b|\b(?:EI|EJ|EH|EZ|EL)\d{4}\b|\b(?:RuntimeError|ValueError|AssertionError|KeyError|TypeError|AttributeError|MemoryError|OSError|ImportError|NotImplementedError|TimeoutError|ConnectionError)\b|\b[A-Za-z_][A-Za-z0-9_]*(?:Error|Exception)\s*:/gi;

/** Tier-2 generic severity/traceback markers excluding bare `ERROR` (handled separately with a 2-hit cap). */
const TIER2_NON_ERROR_SCAN_RE =
  /\b(?:FATAL|CRITICAL|PANIC)\b|Traceback\s*\(most recent call last\)|File\s+"[^"\r\n]{1,200}",\s*line\s+\d+|deadlock|broken\s+pipe|errno\s+98|heartbeat\s+timeout/gi;
const BARE_ERROR_TOKEN_RE = /\bERROR\b/gi;

const HOST_TAG_SPAN_RE =
  /(?:\b(?:host(?:name)?|node(?:_name)?)\s*[:=]\s*["']?[^\s"'\]),;]+|\bnode[_-]?rank\s*[:=]?\s*\d+|\[\s*(?:host|node)(?:\s*[:=]\s*|\s+|[-_])[^\]\r\n]+|\b(?:host|node)[-_][^\s\]\r\n,;]+)/gi;
const INSTANCE_TAG_SPAN_RE =
  /(?:\binstance(?:_id)?\s*[:=]\s*['"]?[^\s"'\]),;]+|\[\s*instance\s+[^\]\r\n]+\])/gi;
const GROUP_TAG_SPAN_RE =
  /(?:\b(?:group(?:_name|_id)?|comm_group|pg_name)\s*[:=]\s*['"]?[^\s"'\]),;]+|\[\s*group\s+[^\]\r\n]+\]|\bgroup\s+(?!(?:is|are|was|were|be|been|of|for|by|on|in|to|from|with|at|as|and|or|not|no|init|initialized|timeout|failed|error)\b)[A-Za-z0-9_.:-]+\b)/gi;
const PID_TAG_SPAN_RE = /\bpid\s*=\s*\d+\b|\b(?:RUNTIME|HCCL|ASCENDCL|GE|DRV)\(\d+,/i;

const METADATA_NUMERIC_ID_LABEL_RE =
  /(?:^|[^A-Za-z0-9_])(?:pid|port|line|global_rank|local_rank|rank|device_id|device|step|tokens)\s*[:=#]?\s*$/i;

function extractLineIdentitySpansSplit(line: string): {
  coreSpans: Array<[number, number]>;
  domainSpans: Array<[number, number]>;
} {
  const coreSpans: Array<[number, number]> = [];
  const domainSpans: Array<[number, number]> = [];
  const pushSpan = (target: Array<[number, number]>, idx: number, len: number, pad = 4) => {
    target.push([Math.max(0, idx - pad), Math.min(line.length, idx + len + pad)]);
  };
  const rankMatch = extractRankMatch(line);
  if (rankMatch) {
    pushSpan(coreSpans, rankMatch.index, rankMatch.raw.length, 8);
  }
  const tsMatch = extractTimestamp(line);
  if (tsMatch.index !== null && tsMatch.length > 0) {
    pushSpan(coreSpans, tsMatch.index, tsMatch.length);
  }
  const pidMatch = PID_TAG_SPAN_RE.exec(line);
  if (pidMatch) {
    pushSpan(coreSpans, pidMatch.index, pidMatch[0].length);
  }
  for (const re of [HOST_TAG_SPAN_RE, INSTANCE_TAG_SPAN_RE, GROUP_TAG_SPAN_RE] as const) {
    re.lastIndex = 0;
    let count = 0;
    let tm = re.exec(line);
    while (tm !== null && count < 2) {
      const pre = line.slice(Math.max(0, tm.index - 48), tm.index);
      const isProseOrEnclosed =
        /[([][^)\]\r\n]*$/.test(pre) ||
        /\b(?:from|to|peer|remote|src|dst|target|destination|copying)\s+$/i.test(pre);
      if (!isProseOrEnclosed) {
        pushSpan(domainSpans, tm.index, tm[0].length);
        count += 1;
      }
      tm = re.exec(line);
    }
  }
  return { coreSpans, domainSpans };
}

export function extractLineIdentitySpans(line: string): Array<[number, number]> {
  const { coreSpans, domainSpans } = extractLineIdentitySpansSplit(line);
  return [...coreSpans, ...domainSpans];
}

const COMPACT_SPAN_MERGE_GAP = 24;

/** Incremental sorted & merged interval set with O(log m) budget checks (no O(k^2) re-sort). */
class IncrementalSpanBudget {
  readonly spans: Array<[number, number]> = [];
  private totalChars = 0;

  constructor(
    private readonly lineLen: number,
    private readonly maxChars: number,
    private readonly markerLen: number,
  ) {}

  tryAdd(rawS: number, rawE: number): boolean {
    const s = Math.max(0, Math.min(rawS, this.lineLen));
    const e = Math.max(s, Math.min(rawE, this.lineLen));
    if (e <= s) return true;

    const spans = this.spans;
    // Binary search for first interval whose right edge + merge gap reaches `s`.
    let lo = 0;
    let hi = spans.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (spans[mid]![1] + COMPACT_SPAN_MERGE_GAP < s) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    let hiExcl = lo;
    let removedChars = 0;
    while (hiExcl < spans.length && spans[hiExcl]![0] <= e + COMPACT_SPAN_MERGE_GAP) {
      removedChars += spans[hiExcl]![1] - spans[hiExcl]![0];
      hiExcl += 1;
    }

    const absorbed = hiExcl - lo;
    const ns = absorbed > 0 ? Math.min(s, spans[lo]![0]) : s;
    const ne = absorbed > 0 ? Math.max(e, spans[hiExcl - 1]![1]) : e;
    const nextTotalChars = this.totalChars - removedChars + (ne - ns);
    const nextCount = spans.length - absorbed + 1;
    const nextRenderedLen = nextTotalChars + Math.max(0, nextCount - 1) * this.markerLen;
    if (nextRenderedLen > this.maxChars) return false;

    spans.splice(lo, absorbed, [ns, ne]);
    this.totalChars = nextTotalChars;
    return true;
  }

  tryAddAll(ranges: ReadonlyArray<readonly [number, number]>): boolean {
    if (ranges.length === 0) return true;
    const saved = this.spans.map(([s, e]) => [s, e] as [number, number]);
    const savedTotal = this.totalChars;
    for (const [s, e] of ranges) {
      if (!this.tryAdd(s, e)) {
        this.spans.length = 0;
        this.spans.push(...saved);
        this.totalChars = savedTotal;
        return false;
      }
    }
    return true;
  }

  render(line: string, marker: string): string {
    return this.spans
      .map(([s, e]) => {
        const [cs, ce] = clampSliceBoundsCodePointSafe(line, s, e);
        return line.slice(cs, ce);
      })
      .join(marker);
  }
}

interface CompactCandidate {
  readonly s: number;
  readonly e: number;
  readonly tightS: number;
  readonly tightE: number;
  readonly tier: 0 | 1 | 2;
  readonly subPriority?: number;
}

const EXPLICIT_FAULT_LABEL_PREFIX_RE =
  /(?:error(?:\s+code)?(?:\s+is)?|acl\s+error|err(?:_?code)?|ret(?:_?code)?|status|failed)\s*[:=#(]?\s*$/i;
const ACLNN_OP_WORD_RE = /\baclnn[A-Za-z0-9_]+\b/gi;

const EXPLICIT_UNCONDITIONAL_FAILURE_SEM_RE =
  /\b(?:disconnected|broken|Timeout(?:Error)?|timed?\s+out|times?\s+out|\btimeout\b|EADDRNOTAVAIL|ENETUNREACH|EHOSTUNREACH|ECONNREFUSED|ETIMEDOUT|Cannot assign requested address|No route to host|Network is unreachable|Connection refused|Permission denied|cannot open|does not exist|not found|corrupt|invalid|mismatch|not supported|unsupported|RuntimeError|ValueError|AssertionError|BackendCompilerFailed|ERROR|CRITICAL|FATAL)\b|\blink_status\s*[:=]\s*DOWN\b/i;

function getCompactionGapRuleBuckets(text: string): Set<string> {
  const out = new Set<string>();
  for (const primary of getAllPrimarySignalBuckets(text)) {
    out.add(`p:${primary}`);
  }
  if (/\b(?:CUDA|HIP)\b[^\r\n]{0,40}\bout of memory\b/i.test(text)) out.add("oom-cuda");
  if (/\btriton\b[^\r\n]{0,40}\b(?:kernel\s+)?compil/i.test(text)) out.add("triton");
  return out;
}

function neutralizeSpuriousGapMatches(
  fullLine: string,
  compacted: string,
  marker: string,
  maxLineChars: number,
): string {
  const origBuckets = getCompactionGapRuleBuckets(fullLine);
  let out = compacted;
  let searchFrom = 0;
  for (let pass = 0; pass < 4; pass += 1) {
    const curBuckets = getCompactionGapRuleBuckets(out);
    let hasSpurious = false;
    for (const b of curBuckets) {
      if (!origBuckets.has(b)) {
        hasSpurious = true;
        break;
      }
    }
    if (!hasSpurious) return out;
    // Widen each bridging marker past logAnalyzer's max 80-char gap, advancing across multiple
    // markers and trimming lowest-priority adjacent non-marker edges to stay within `maxLineChars`.
    const wideBridge = `${".".repeat(68)}${marker}`;
    const idx = out.indexOf(marker, searchFrom);
    if (idx === -1) break;
    const left = out.slice(0, idx);
    const right = out.slice(idx + marker.length);
    const candidate = `${left}${wideBridge}${right}`;
    if (candidate.length <= maxLineChars) {
      out = candidate;
      searchFrom = idx + wideBridge.length;
      continue;
    }
    const excess = candidate.length - maxLineChars;
    const rightTrimmed =
      right.length > excess + 12 ? right.slice(excess) : right.slice(Math.max(0, right.length - 12));
    const afterRightTrim = `${left}${wideBridge}${rightTrimmed}`;
    if (afterRightTrim.length <= maxLineChars) {
      out = afterRightTrim;
      searchFrom = idx + wideBridge.length;
    } else {
      const remExcess = afterRightTrim.length - maxLineChars;
      const safeLeftLen = Math.max(0, left.length - remExcess);
      out = `${left.slice(0, safeLeftLen)}${wideBridge}${rightTrimmed}`;
      searchFrom = safeLeftLen + wideBridge.length;
    }
  }
  return out.length <= maxLineChars ? out : sliceCodePointSafe(out, maxLineChars);
}

function forEachRegexMatch(re: RegExp, text: string, onMatch: (m: RegExpExecArray) => unknown): void {
  re.lastIndex = 0;
  let m = re.exec(text);
  while (m !== null) {
    if (onMatch(m) === false) break;
    if (m[0].length === 0) re.lastIndex += 1;
    m = re.exec(text);
  }
}

function compactOverlongLine(line: string, maxLineChars = 3600): string {
  if (line.length <= maxLineChars) return line;
  const marker = " ...[单行中段省略]... ";
  const headLen = Math.min(820, Math.floor(maxLineChars * 0.24));
  const tailLen = Math.min(820, Math.floor(maxLineChars * 0.24));
  const tightLeft = maxLineChars <= 600 ? 16 : 64;
  const tightRight = maxLineChars <= 600 ? 28 : 136;
  const { coreSpans, domainSpans } = extractLineIdentitySpansSplit(line);
  const lineIsBenignSuppressed = isBenignSuppressedDiagnosticLine(line);

  const candidates: CompactCandidate[] = [];
  const benignSpans: Array<[number, number]> = [];
  const tokenCounts = new Map<string, number>();

  const pushCandidate = (
    index: number,
    token: string,
    tier: 0 | 1 | 2,
    maxPerToken: number,
    subKey = "",
    subPriority = 1,
  ): boolean => {
    const baseTok = token.toLowerCase().replace(/\s+/g, " ").slice(0, 48);
    const key = subKey ? `${tier}|${baseTok}|${subKey}` : `${tier}|${baseTok}`;
    const seen = tokenCounts.get(key) ?? 0;
    if (seen >= maxPerToken) return false;
    tokenCounts.set(key, seen + 1);
    candidates.push({
      s: Math.max(0, index - 140),
      e: Math.min(line.length, index + token.length + 340),
      tightS: Math.max(0, index - tightLeft),
      tightE: Math.min(line.length, index + token.length + tightRight),
      tier,
      subPriority,
    });
    return true;
  };

  // Preserve both halves of split rule predicates (`HCCL_SOCKET_IFNAME ... invalid`, `GE compile ... failed`,
  // `RoCE ... port ... down`, `Free memory on device (...) on startup is less than desired`, etc.) atomically.
  const splitGroups = findSplitRulePredicateGroups(line);
  for (const grp of splitGroups) {
    for (const sp of grp) {
      pushCandidate(sp.index, line.slice(sp.index, sp.index + sp.length), 0, 2, "split", 0);
    }
  }

  // Tier 0: scan full unsliced line for decisive error codes, skipping metadata ID fields
  // (`port=`, `pid=`, `rank=`, etc.) so counters never exhaust budget before `retCode: 507015`.
  const deferredTier0Tail = new Map<string, { index: number; tok: string; subKey: string; prio: number }>();
  forEachRegexMatch(TIER0_FAST_SCAN_RE, line, (m) => {
    const tok = m[0];
    const isNumericCode = /^\d+$/.test(tok);
    const prefix = isNumericCode ? line.slice(Math.max(0, m.index - 28), m.index) : "";
    if (isNumericCode && METADATA_NUMERIC_ID_LABEL_RE.test(prefix)) return;
    const isExplicitFault = !isNumericCode || EXPLICIT_FAULT_LABEL_PREFIX_RE.test(prefix);
    const subKey = isExplicitFault ? "fault" : "bare";
    const prio = isExplicitFault ? 0 : 1;
    const perTokCap = DECISIVE_ERROR_CODE_RE.test(tok) ? 3 : 2;
    if (!pushCandidate(m.index, tok, 0, perTokCap, subKey, prio)) {
      deferredTier0Tail.set(`${tok.toLowerCase()}|${subKey}`, { index: m.index, tok, subKey, prio });
    }
  });
  for (const hit of deferredTier0Tail.values()) {
    candidates.push({
      s: Math.max(0, hit.index - 140),
      e: Math.min(line.length, hit.index + hit.tok.length + 340),
      tightS: Math.max(0, hit.index - tightLeft),
      tightE: Math.min(line.length, hit.index + hit.tok.length + tightRight),
      tier: 0,
      subPriority: hit.prio,
    });
  }
  if (/aclnn/i.test(line) && /failed/i.test(line)) {
    forEachRegexMatch(ACLNN_OP_WORD_RE, line, (am) => {
      const end = am.index + am[0].length;
      const failWin = /failed/i.exec(line.slice(end, end + 200));
      if (failWin) {
        pushCandidate(am.index, am[0], 0, 2, "aclnn-op", 0);
        pushCandidate(end + failWin.index, failWin[0], 0, 2, "aclnn-fail", 0);
      }
    });
  }
  for (const rule of TIER0_GAP_RULES) {
    if (!rule.gate.test(line)) continue;
    forEachRegexMatch(rule.re, line, (m) => {
      pushCandidate(m.index, m[0], 0, 2, "gap", 0);
    });
  }

  // Tier 1: wait cascades, remaining CANN/HCCL codes, and Python exceptions (first exception promoted to Tier 0).
  let sawFirstException = false;
  let tier1Accepted = 0;
  forEachRegexMatch(TIER1_SCAN_RE, line, (m) => {
    const tok = m[0];
    const isException = /(?:Error|Exception)\b/.test(tok);
    const tier: 0 | 1 = isException && !sawFirstException ? 0 : 1;
    if (isException) sawFirstException = true;
    if (tier === 0 || tier1Accepted < 48) {
      if (pushCandidate(m.index, tok, tier, 2) && tier === 1) tier1Accepted += 1;
    }
  });

  // Preserve failure-semantics gate words (prioritizing unconditional `disconnected` / `broken` / `timeout`
  // over completion-gated `err` / `fail` so `err completed ... disconnected` preserves `disconnected`).
  if (splitGroups.length > 0) {
    const explicitSemMatch = EXPLICIT_UNCONDITIONAL_FAILURE_SEM_RE.exec(line);
    if (explicitSemMatch) {
      pushCandidate(explicitSemMatch.index, explicitSemMatch[0], 0, 2, "failure-sem", 0);
    } else {
      const gatedSemMatch = /\b(?:fail(?:s|ed|ure)?|err(?:or)?|does not match|does not support)\b/i.exec(
        line,
      );
      if (gatedSemMatch) {
        pushCandidate(gatedSemMatch.index, gatedSemMatch[0], 0, 2, "failure-sem", 0);
      }
    }
  }

  // Always preserve aclgraph initialization-failure exclusions (`Engine core initialization failed` /
  // `EngineCoreProc died unexpectedly`) regardless of line length or prior candidate counts.
  const graphExcl = /\bacl\s*graph\b|\baclgraph\b/i.test(line)
    ? /Engine core initialization failed|EngineCore(?:Proc)?\b[^\r\n]{0,50}died unexpectedly/i.exec(line)
    : null;
  if (graphExcl) {
    pushCandidate(graphExcl.index, graphExcl[0], 0, 2, "benign-guard", -1);
  }

  // Preserve zero-status, zero-counter, null-exception, and benign INFO/DEBUG suppressors
  // so compaction never strips a suppressor into a phantom diagnosis.
  if (
    lineIsBenignSuppressed ||
    ((candidates.length > 0 || splitGroups.length > 0) &&
      /(?:status|ret|err(?:or)?|errno|exit|returncode|SmmuFault|OutOfMemoryError|transfer|DEBUG|INFO)/i.test(
        line,
      ))
  ) {
    let keptBenign = 0;
    forEachRegexMatch(BENIGN_SUPPRESSION_TOKEN_RE, line, (bm) => {
      benignSpans.push([Math.max(0, bm.index - 4), Math.min(line.length, bm.index + bm[0].length + 4)]);
      if (pushCandidate(bm.index, bm[0], 0, 2, "benign-guard", -1)) keptBenign += 1;
      return keptBenign < 4;
    });
    if (lineIsBenignSuppressed && keptBenign === 0) {
      BENIGN_LOG_LEVEL_TOKEN_RE.lastIndex = 0;
      const lm = BENIGN_LOG_LEVEL_TOKEN_RE.exec(line);
      if (lm) {
        benignSpans.push([Math.max(0, lm.index - 4), Math.min(line.length, lm.index + lm[0].length + 4)]);
        pushCandidate(lm.index, lm[0], 0, 2, "benign-guard", -1);
      }
    }
  }

  // Tier 2: generic severity / traceback tokens (bounded so 1MB `ERROR ` storms finish in milliseconds).
  let tier2Accepted = 0;
  forEachRegexMatch(TIER2_NON_ERROR_SCAN_RE, line, (m) => {
    if (pushCandidate(m.index, m[0], 2, 2)) tier2Accepted += 1;
    return tier2Accepted < 16;
  });
  let bareErrors = 0;
  forEachRegexMatch(BARE_ERROR_TOKEN_RE, line, (m) => {
    if (pushCandidate(m.index, m[0], 2, 2)) bareErrors += 1;
    return bareErrors < 2;
  });

  const addSpans = (b: IncrementalSpanBudget, spans: ReadonlyArray<readonly [number, number]>): boolean => {
    let allFit = true;
    for (const [s, e] of spans) {
      if (!b.tryAdd(s, e)) allFit = false;
    }
    return allFit;
  };

  // Fast path: if wide head + tail + identity + all deduplicated candidate spans fit, return directly.
  const wideBudget = new IncrementalSpanBudget(line.length, maxLineChars, marker.length);
  let allWideFit =
    wideBudget.tryAdd(0, headLen) && wideBudget.tryAdd(Math.max(0, line.length - tailLen), line.length);
  if (!addSpans(wideBudget, coreSpans)) allWideFit = false;
  if (!addSpans(wideBudget, domainSpans)) allWideFit = false;
  for (const cand of candidates) {
    if (!wideBudget.tryAdd(cand.s, cand.e)) {
      allWideFit = false;
      break;
    }
  }
  if (allWideFit) {
    const rendered = neutralizeSpuriousGapMatches(
      line,
      wideBudget.render(line, marker),
      marker,
      maxLineChars,
    );
    if (
      rendered.length <= maxLineChars &&
      (!lineIsBenignSuppressed || isBenignSuppressedDiagnosticLine(rendered))
    ) {
      return rendered;
    }
  }

  // Budgeted tight pass:
  // When line is benign-suppressed, admit rank/PID + benign suppressor BEFORE long domain tags & head/tail
  // so host/group metadata can never starve `status=0` or `DEBUG` at 512B budget.
  const tightBudget = new IncrementalSpanBudget(line.length, maxLineChars, marker.length);
  const tightHead = maxLineChars <= 600 ? Math.min(72, headLen) : Math.min(240, headLen);
  const tightTail = maxLineChars <= 600 ? Math.min(64, tailLen) : Math.min(240, tailLen);
  if (lineIsBenignSuppressed) {
    addSpans(tightBudget, coreSpans);
    addSpans(tightBudget, benignSpans);
    tightBudget.tryAdd(0, tightHead);
    tightBudget.tryAdd(Math.max(0, line.length - tightTail), line.length);
    addSpans(tightBudget, domainSpans);
  } else {
    tightBudget.tryAdd(0, tightHead);
    tightBudget.tryAdd(Math.max(0, line.length - tightTail), line.length);
    addSpans(tightBudget, coreSpans);
    addSpans(tightBudget, domainSpans);
  }
  for (const grp of splitGroups) {
    tightBudget.tryAddAll(
      grp.map((sp) => [Math.max(0, sp.index - 6), Math.min(line.length, sp.index + sp.length + 6)] as const),
    );
  }
  candidates.sort(
    (a, b) => a.tier - b.tier || (a.subPriority ?? 1) - (b.subPriority ?? 1) || a.tightS - b.tightS,
  );
  for (const cand of candidates) {
    tightBudget.tryAdd(cand.tightS, cand.tightE);
  }
  let bounded = neutralizeSpuriousGapMatches(line, tightBudget.render(line, marker), marker, maxLineChars);
  if (lineIsBenignSuppressed && !isBenignSuppressedDiagnosticLine(bounded)) {
    const safeSuppressedBudget = new IncrementalSpanBudget(line.length, maxLineChars, marker.length);
    addSpans(safeSuppressedBudget, benignSpans);
    addSpans(safeSuppressedBudget, coreSpans);
    safeSuppressedBudget.tryAdd(0, Math.min(48, tightHead));
    bounded = neutralizeSpuriousGapMatches(
      line,
      safeSuppressedBudget.render(line, marker),
      marker,
      maxLineChars,
    );
  }
  return bounded.length <= maxLineChars ? bounded : sliceCodePointSafe(bounded, maxLineChars);
}

function buildOmissionMarker(omittedFrom1: number, omittedTo1: number, nextLine1: number): string {
  return `... [日志节选：已省略第 ${omittedFrom1}–${omittedTo1} 行常规输出；下行起原行号 L${nextLine1}] ...`;
}

function buildTrailingOmissionMarker(omittedFrom1: number, omittedTo1: number): string {
  return `... [日志节选：已省略第 ${omittedFrom1}–${omittedTo1} 行常规输出] ...`;
}

function assembleIntervals(lines: readonly string[], intervals: Array<[number, number]>): string {
  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const [s, e] of intervals) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1] + 2) {
      last[1] = Math.max(last[1], e);
    } else {
      merged.push([s, e]);
    }
  }
  const outParts: string[] = [];
  let prevEnd = -1;
  for (const [s, e] of merged) {
    if (prevEnd < 0 && s > 0) {
      outParts.push(buildOmissionMarker(1, s, s + 1));
    } else if (prevEnd >= 0 && s > prevEnd + 1) {
      outParts.push(buildOmissionMarker(prevEnd + 2, s, s + 1));
    }
    for (let i = s; i <= e; i += 1) {
      outParts.push(lines[i]!);
    }
    prevEnd = e;
  }
  if (prevEnd >= 0 && prevEnd < lines.length - 1) {
    outParts.push(buildTrailingOmissionMarker(prevEnd + 2, lines.length));
  }
  return outParts.join("\n");
}

const BUCKET_CONSUMED_METRIC = 1;
const BUCKET_PRIMARY = 2;
const BUCKET_CONTEXT = 3;
const BUCKET_CASCADE = 4;
const BUCKET_UNCONSUMED_METRIC = 5;
const BUCKET_GENERIC_FAULT = 6;
const BUCKET_STAGE_WARN = 7;

function measureMaxCharOrUtf8Bytes(s: string): number {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional ASCII fast path
  return /[^\x00-\x7f]/.test(s) ? Math.max(s.length, getUtf8ByteLength(s)) : s.length;
}

function measureTruncateLength(s: string, enforceBytes: boolean): number {
  return enforceBytes ? measureMaxCharOrUtf8Bytes(s) : s.length;
}

function sliceTruncateSafe(s: string, limit: number, enforceBytes: boolean): string {
  return enforceBytes ? sliceUtf8BytesSafe(s, limit) : sliceCodePointSafe(s, limit);
}

function compactOverlongLineBounded(line: string, targetLen: number, enforceBytes: boolean): string {
  const lineMeasure = measureTruncateLength(line, enforceBytes);
  if (lineMeasure <= targetLen) return line;
  const maxCharsGuess =
    enforceBytes && lineMeasure > line.length
      ? Math.max(48, Math.min(targetLen, Math.floor((targetLen * line.length) / lineMeasure) - 16))
      : targetLen;
  let budget = Math.max(48, Math.min(targetLen, maxCharsGuess));
  let compacted = compactOverlongLine(line, budget);
  while (enforceBytes && measureTruncateLength(compacted, true) > targetLen && budget > 48) {
    const ratio = targetLen / Math.max(1, measureTruncateLength(compacted, true));
    const nextBudget = Math.max(48, Math.min(budget - 16, Math.floor(budget * ratio * 0.92)));
    if (nextBudget >= budget) break;
    budget = nextBudget;
    compacted = compactOverlongLine(line, budget);
  }
  return measureTruncateLength(compacted, enforceBytes) <= targetLen
    ? compacted
    : sliceTruncateSafe(compacted, targetLen, enforceBytes);
}

function appendMetricsTruncatedMarkerBounded(
  text: string,
  maxChars: number,
  enforceBytes = maxChars >= 4096,
): string {
  const suffix = `\n${METRICS_TRUNCATED_MARKER}`;
  const suffixLen = measureTruncateLength(suffix, enforceBytes);
  if (measureTruncateLength(text, enforceBytes) + suffixLen <= maxChars) {
    return `${text}${suffix}`;
  }
  const allowed = maxChars - suffixLen;
  if (allowed <= 0) {
    return sliceTruncateSafe(METRICS_TRUNCATED_MARKER, maxChars, enforceBytes);
  }
  const parts = text.split("\n");
  while (parts.length > 0 && measureTruncateLength(parts.join("\n"), enforceBytes) > allowed) {
    parts.pop();
  }
  const trimmedBody = parts.join("\n");
  if (trimmedBody.length > 0) {
    return `${trimmedBody}${suffix}`;
  }
  return `${sliceTruncateSafe(text, allowed, enforceBytes)}${suffix}`;
}

function collectBackwardTracebackIndices(rawLines: readonly string[], idx: number, maxWalk = 12): number[] {
  const found: number[] = [];
  for (let k = idx - 1; k >= Math.max(0, idx - maxWalk); k -= 1) {
    const line = rawLines[k]!;
    if (TRACEBACK_HEADER_RE.test(line)) {
      found.push(k);
      break;
    }
    if (TRACEBACK_FRAME_OR_CONT_RE.test(line) || TRACEBACK_CONTEXT_LINE_RE.test(line)) {
      found.push(k);
      continue;
    }
    break;
  }
  return found;
}

/**
 * Smart rule-evidence-first excerpt within `maxChars` (default 64 KiB; enforces UTF-8 bytes
 * whenever `enforceBytes` is true, i.e. `maxChars >= 4096` or chat handoff calls):
 * - Uses `isRuleEvidenceLine` / `classifyEvidenceLine` as the single matcher covering all 20 analyzer rules.
 * - Reserves primary rule evidence, traceback headers, rank/device context, and consumed metric families
 *   BEFORE allocating head, tail, and cascade windows.
 * - Keeps all samples of consumed Prometheus metric families whenever budget allows; if any consumed metric
 *   sample is dropped or altered by compaction, appends `METRICS_TRUNCATED_MARKER` so downstream consumers
 *   mark aggregates incomplete instead of reporting under-counted totals.
 */
function trimTrailingHorizontalWsAndNewlines(text: string): string {
  let end = text.length;
  while (end > 0) {
    const c = text.charCodeAt(end - 1);
    if (c === 32 || c === 9 || c === 10) end -= 1;
    else break;
  }
  return end === text.length ? text : text.slice(0, end);
}

export function truncateTroubleshootLog(
  rawSanitized: string,
  maxChars = MAX_TROUBLESHOOT_CHARS,
  enforceBytes = maxChars >= 4096,
): string {
  // Preserve leading blank lines so 1-based original line numbers never shift on leading `\n`!
  const normalized = trimTrailingHorizontalWsAndNewlines(rawSanitized.replace(/\r\n?/g, "\n"));
  if (!normalized.trim()) return "";
  const measureStrLen = (s: string): number => measureTruncateLength(s, enforceBytes);
  const boundStr = (s: string, limit: number): string => sliceTruncateSafe(s, limit, enforceBytes);
  if (measureStrLen(normalized) <= maxChars) return normalized;

  const rawLines = normalized.split("\n");
  const total = rawLines.length;

  if (total === 1) {
    const singleIsConsumedMetric = isConsumedMetricSampleLine(normalized);
    if (singleIsConsumedMetric) {
      const markerBytes = measureStrLen(METRICS_TRUNCATED_MARKER) + 1;
      const bodyLimit = Math.max(64, maxChars - markerBytes);
      const compactedMetric = compactOverlongLineBounded(normalized, bodyLimit, enforceBytes);
      return appendMetricsTruncatedMarkerBounded(compactedMetric, maxChars, enforceBytes);
    }
    return compactOverlongLineBounded(normalized, maxChars, enforceBytes);
  }

  // Classify on FULL unsliced lines first so late signals on overlong lines are never missed.
  const RESTART_BOUNDARY_DISABLED_RE =
    /\b(?:(?:automatic|auto)[-\s_]+restart\s+(?:is\s+)?(?:disabled|off|false|not\s+enabled)|restart(?:ing)?\s+(?:is\s+)?(?:disabled|off|false|not\s+enabled)|disable[sd]?[-\s_]+restart|without[-\s_]+restart)\b/i;
  const RESTART_BOUNDARY_RE =
    /\b(?:(?:server|engine|worker|process|service|instance|api\s*server)\s+restart(?:ed|ing)|restart(?:ed|ing)\s+(?:vllm|engine|worker|server|process|service|instance|api\s*server|from)|reboot(?:ing|ed)?|re-?exec(?:ing|uted)?|(?:engine|vllm|api\s*server|worker|uvicorn|server)\s+(?:starting|initializing)|(?:starting|initializing|launching)\s+(?:vllm|engine|api\s*server|worker|new\s+process)|new\s+process\s+(?:started|spawned)|(?:export\s+)?ASCEND_RT_VISIBLE_DEVICES\s*=)\b|(?:进程|引擎|服务)已?重启/i;
  const isEpochBoundaryLine = (rawLine: string): boolean => {
    const cleaned = rawLine
      .replace(
        /\b(?:run_id|runId|engine_id|session_id)\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;}\])\r\n]+)/gi,
        " ",
      )
      .trim();
    if (RESTART_BOUNDARY_DISABLED_RE.test(cleaned)) return false;
    return RESTART_BOUNDARY_RE.test(cleaned);
  };
  const bucket = new Uint8Array(total);
  const lines = new Array<string>(total);
  const lineMeasureLens = new Int32Array(total);
  let totalConsumedMetrics = 0;
  let hadCompactedConsumedMetric = false;
  const maxCompactedLineChars =
    maxChars <= 1024
      ? Math.max(200, Math.floor(maxChars * 0.48))
      : Math.min(3600, Math.max(256, Math.floor(maxChars * 0.72)));

  for (let i = 0; i < total; i += 1) {
    const full = rawLines[i]!;
    if (isRuleEvidenceLine(full)) {
      const kind = classifyEvidenceLine(full);
      if (kind === "metric") {
        if (isConsumedMetricSampleLine(full)) {
          bucket[i] = BUCKET_CONSUMED_METRIC;
          totalConsumedMetrics += 1;
        } else {
          bucket[i] = BUCKET_UNCONSUMED_METRIC;
        }
      } else if (kind === "primary") {
        bucket[i] = BUCKET_PRIMARY;
      } else if (kind === "context") {
        bucket[i] = BUCKET_CONTEXT;
      } else if (kind === "cascade") {
        bucket[i] = BUCKET_CASCADE;
      }
    } else if (GENERIC_CRITICAL_FAULT_RE.test(full)) {
      bucket[i] = BUCKET_GENERIC_FAULT;
    } else if (isEpochBoundaryLine(full)) {
      bucket[i] = BUCKET_CONTEXT;
    } else if (STAGE_AND_WARN_LINE_RE.test(full)) {
      bucket[i] = BUCKET_STAGE_WARN;
    }
    const compacted =
      measureStrLen(full) > maxCompactedLineChars
        ? compactOverlongLineBounded(full, maxCompactedLineChars, enforceBytes)
        : full;
    if (bucket[i] === BUCKET_CONSUMED_METRIC && compacted !== full) {
      hadCompactedConsumedMetric = true;
    }
    lines[i] = compacted;
    lineMeasureLens[i] = measureStrLen(compacted);
  }

  const markerOverheadIfCompacted = hadCompactedConsumedMetric
    ? measureStrLen(METRICS_TRUNCATED_MARKER) + 1
    : 0;

  const parseLineDomain = (raw: string): { host: string; instance: string; group: string; key: string } => {
    const extractTag = (re: RegExp): string => {
      const m = re.exec(raw);
      re.lastIndex = 0;
      if (!m) return "";
      let v = m[0].trim();
      const sep = /(?:[:=\s]|[-_])/.exec(v);
      if (sep) v = v.slice(sep.index + sep[0].length);
      return v.replace(/^['"\s]+|['"\]\s]+$/g, "").toLowerCase();
    };
    const host = extractTag(HOST_TAG_SPAN_RE);
    const instance = extractTag(INSTANCE_TAG_SPAN_RE);
    const group = extractTag(GROUP_TAG_SPAN_RE);
    return { host, instance, group, key: `${host}|${instance}|${group}` };
  };
  const areDomainsCompatible = (
    a: { host: string; instance: string; group: string },
    b: { host: string; instance: string; group: string },
  ): boolean =>
    (a.host === "" || b.host === "" || a.host === b.host) &&
    (a.instance === "" || b.instance === "" || a.instance === b.instance) &&
    (a.group === "" || b.group === "" || a.group === b.group);
  const lineDomains = rawLines.map(parseLineDomain);

  // Generic OutOfMemoryError lines (`torch.cuda.OutOfMemoryError`) require same-segment Ascend scope
  // context (`Using Ascend NPU backend`) because omission markers increment `logAnalyzer.currentSegmentId`.
  const genericScopedOomRe =
    /(?:OutOfMemoryError|\bCUDA\b[^\r\n]{0,30}\bout of memory|\bGPU[ \t]+\d+[ \t]*;[^\r\n]*out of memory)/i;
  const explicitNpuOomRe = /\bNPU[ \t]+out of memory\b|\bACL_ERROR_RT_MEMORY_ALLOCATION\b/i;
  const ascBridgeMaxChars = Math.max(256, maxChars);
  const findAscendScopeSpanForOom = (
    oomIdx: number,
  ): { lo: number; hi: number; anchorIdx: number } | null => {
    const oomRaw = rawLines[oomIdx]!;
    if (!genericScopedOomRe.test(oomRaw) || explicitNpuOomRe.test(oomRaw)) return null;
    const oomRank = extractRank(oomRaw);
    const oomDom = lineDomains[oomIdx]!;
    const oomTs = extractTimestamp(oomRaw).timestampMs;
    const isMatchingAscendAnchor = (k: number): boolean => {
      if (bucket[k] !== BUCKET_CONTEXT || !isAscendScopeContextLine(rawLines[k]!)) return false;
      const candRank = extractRank(rawLines[k]!);
      if (oomRank !== null && candRank !== null && oomRank !== candRank) return false;
      if (!areDomainsCompatible(oomDom, lineDomains[k]!)) return false;
      const candTs = extractTimestamp(rawLines[k]!).timestampMs;
      if (oomTs !== null && candTs !== null) {
        const delta = oomTs - candTs;
        if (delta < -5000 || delta > 600_000) return false;
      }
      return true;
    };
    let bestSpan: { lo: number; hi: number; anchorIdx: number; bytes: number } | null = null;
    for (const dir of [-1, 1] as const) {
      let chars = lines[oomIdx]!.length;
      for (let k = oomIdx + dir; k >= 0 && k < total; k += dir) {
        chars += lines[k]!.length + 1;
        if (chars > ascBridgeMaxChars || (bestSpan && chars >= bestSpan.bytes)) break;
        if (isMatchingAscendAnchor(k)) {
          bestSpan = { lo: Math.min(k, oomIdx), hi: Math.max(k, oomIdx), anchorIdx: k, bytes: chars };
          break;
        }
      }
    }
    return bestSpan ? { lo: bestSpan.lo, hi: bestSpan.hi, anchorIdx: bestSpan.anchorIdx } : null;
  };

  const pidExtractRe = /\bpid\s*=\s*(\d+)\b|\b(?:RUNTIME|HCCL|ASCENDCL|GE|DRV)\((\d+),/i;
  const extractLinePid = (raw: string): string | null => {
    const pm = pidExtractRe.exec(raw);
    return pm ? (pm[1] ?? pm[2] ?? null) : null;
  };
  // Domain-aware PID-to-rank indexing mirroring `logAnalyzer.ts` (shared across Pass 1, 2, and 3):
  // - Never cross-pollinate incompatible domains (`host=node-a` vs `host=node-b`).
  // - Check compatibility against ALL observations for that PID (`host=node-a` with both Rank 1 and Rank 2
  //   is ambiguous on `host=node-a` too), preserving conflicting reps atomically or keeping neither.
  interface PidRankObs {
    rk: number;
    dom: { host: string; instance: string; group: string; key: string };
    preferredIdx: number;
    shortestIdx: number;
  }
  const pidRankObsMap = new Map<string, Map<string, PidRankObs>>();
  const pidAllDomainKeys = new Map<string, Set<string>>();
  for (let i = 0; i < total; i += 1) {
    const pid = extractLinePid(rawLines[i]!);
    if (!pid) continue;
    const dom = lineDomains[i]!;
    if (dom.key !== "||") {
      let dSet = pidAllDomainKeys.get(pid);
      if (!dSet) {
        dSet = new Set<string>();
        pidAllDomainKeys.set(pid, dSet);
      }
      dSet.add(dom.key);
    }
    const rk = extractRank(rawLines[i]!);
    if (rk === null) continue;
    let obsByKey = pidRankObsMap.get(pid);
    if (!obsByKey) {
      obsByKey = new Map<string, PidRankObs>();
      pidRankObsMap.set(pid, obsByKey);
    }
    const obsKey = `${dom.key}#${rk}`;
    const existing = obsByKey.get(obsKey);
    if (!existing) {
      obsByKey.set(obsKey, { rk, dom, preferredIdx: i, shortestIdx: i });
    } else {
      if (bucket[i] === BUCKET_PRIMARY && bucket[existing.preferredIdx] !== BUCKET_PRIMARY) {
        existing.preferredIdx = i;
      }
      if (lines[i]!.length < lines[existing.shortestIdx]!.length) {
        existing.shortestIdx = i;
      }
    }
  }
  type PidResolution =
    | { kind: "none" }
    | { kind: "unique"; preferredIdx: number; shortestIdx: number }
    | { kind: "ambiguous"; reps: number[] };
  const pidResolutionCache = new Map<string, PidResolution>();
  const resolvePidForLine = (
    pid: string,
    faultDom: { host: string; instance: string; group: string; key: string },
  ): PidResolution => {
    const cacheKey = `${pid}|${faultDom.key}`;
    const cached = pidResolutionCache.get(cacheKey);
    if (cached) return cached;
    const obsByKey = pidRankObsMap.get(pid);
    if (!obsByKey || obsByKey.size === 0) {
      const noneRes: PidResolution = { kind: "none" };
      pidResolutionCache.set(cacheKey, noneRes);
      return noneRes;
    }
    const compat: PidRankObs[] = [];
    const distinctRanks = new Set<number>();
    const hasExactCompat =
      faultDom.key !== "||" && Array.from(obsByKey.values()).some((o) => o.dom.key === faultDom.key);
    const hasMultipleExplicitDoms = (pidAllDomainKeys.get(pid)?.size ?? 0) > 1;
    for (const obs of obsByKey.values()) {
      if (obs.dom.key === "||" && !hasExactCompat && faultDom.key !== "||" && hasMultipleExplicitDoms) {
        continue;
      }
      if (!areDomainsCompatible(faultDom, obs.dom)) continue;
      compat.push(obs);
      distinctRanks.add(obs.rk);
    }
    if (compat.length === 0) {
      const noneRes: PidResolution = { kind: "none" };
      pidResolutionCache.set(cacheKey, noneRes);
      return noneRes;
    }
    if (distinctRanks.size > 1 || (faultDom.key === "||" && hasMultipleExplicitDoms)) {
      const reps: number[] = [];
      const seenRanks = new Set<number>();
      for (const obs of compat) {
        if (seenRanks.has(obs.rk)) continue;
        seenRanks.add(obs.rk);
        reps.push(obs.preferredIdx);
        if (reps.length >= 3) break;
      }
      if (reps.length < 2 && compat.length >= 2) {
        for (const obs of compat) {
          if (!reps.includes(obs.preferredIdx)) reps.push(obs.preferredIdx);
          if (reps.length >= 2) break;
        }
      }
      const ambRes: PidResolution = { kind: "ambiguous", reps };
      pidResolutionCache.set(cacheKey, ambRes);
      return ambRes;
    }
    // Single compatible rank: prefer exact domain match when available, else first compatible.
    const exactMatch = compat.find((o) => o.dom.key === faultDom.key) ?? compat[0]!;
    const uniqRes: PidResolution = {
      kind: "unique",
      preferredIdx: exactMatch.preferredIdx,
      shortestIdx: exactMatch.shortestIdx,
    };
    pidResolutionCache.set(cacheKey, uniqRes);
    return uniqRes;
  };
  const pushPidRankIntervals = (idx: number, target: Array<[number, number]>) => {
    if (extractRank(rawLines[idx]!) !== null) return;
    const pid = extractLinePid(rawLines[idx]!);
    if (!pid) return;
    const res = resolvePidForLine(pid, lineDomains[idx]!);
    if (res.kind === "ambiguous") {
      for (const rIdx of res.reps) target.push([rIdx, rIdx]);
    } else if (res.kind === "unique") {
      target.push([res.preferredIdx, res.preferredIdx]);
    }
  };

  // Pass 1 (all rule evidence + metrics + stage/warn) and Pass 2 (consumed metrics + primary/context/cascade/generic).
  for (const cfg of [
    {
      headEnd: 59,
      tailLen: 80,
      priAfter: 4,
      casBefore: 3,
      casAfter: 4,
      genBefore: 3,
      genAfter: 4,
      full: true,
    },
    {
      headEnd: 35,
      tailLen: 55,
      priAfter: 3,
      casBefore: 2,
      casAfter: 2,
      genBefore: 2,
      genAfter: 3,
      full: false,
    },
  ] as const) {
    const pass: Array<[number, number]> = [
      [0, Math.min(total - 1, cfg.headEnd)],
      [Math.max(0, total - cfg.tailLen), total - 1],
    ];
    for (let i = 0; i < total; i += 1) {
      const b = bucket[i]!;
      if (b === BUCKET_PRIMARY) {
        const tb = collectBackwardTracebackIndices(rawLines, i);
        const lo = tb.length > 0 ? Math.min(i - 3, tb[tb.length - 1]!) : i - 3;
        const ascSpan = findAscendScopeSpanForOom(i);
        pass.push([
          Math.max(0, ascSpan ? Math.min(lo, ascSpan.lo) : lo),
          Math.min(total - 1, ascSpan ? Math.max(i + cfg.priAfter, ascSpan.hi) : i + cfg.priAfter),
        ]);
        pushPidRankIntervals(i, pass);
      } else if (b === BUCKET_CASCADE) {
        pass.push([Math.max(0, i - cfg.casBefore), Math.min(total - 1, i + cfg.casAfter)]);
        pushPidRankIntervals(i, pass);
      } else if (b === BUCKET_GENERIC_FAULT) {
        pass.push([Math.max(0, i - cfg.genBefore), Math.min(total - 1, i + cfg.genAfter)]);
      } else if (cfg.full && (b === BUCKET_CONTEXT || b === BUCKET_STAGE_WARN)) {
        pass.push([Math.max(0, i - 2), Math.min(total - 1, i + 2)]);
      } else if (
        b === BUCKET_CONSUMED_METRIC ||
        (cfg.full ? b === BUCKET_UNCONSUMED_METRIC : b === BUCKET_CONTEXT)
      ) {
        pass.push([i, i]);
      }
    }
    const assembled = assembleIntervals(lines, pass);
    if (measureStrLen(assembled) + markerOverheadIfCompacted <= maxChars) {
      return hadCompactedConsumedMetric
        ? appendMetricsTruncatedMarkerBounded(assembled, maxChars, enforceBytes)
        : assembled;
    }
  }

  // Pass 3 (flood / storm): reserve primary rule evidence, traceback headers, rank/device context,
  // and consumed metric families BEFORE allocating cascade, head, tail, and generic fault windows.
  const markerReserve = totalConsumedMetrics > 0 ? measureStrLen(METRICS_TRUNCATED_MARKER) + 1 : 0;
  const budget = Math.max(0, maxChars - markerReserve);
  const exactMarkerOverhead = measureStrLen(buildOmissionMarker(total, total, total));
  const trailingMarkerOverhead = measureStrLen(buildTrailingOmissionMarker(total, total));

  const pickedSet = new Set<number>();
  let pickedCount = 0;
  let totalPickedChars = 0;
  let gapCount = 0;
  let minPicked = total;
  let maxPicked = -1;
  let pickedConsumedCount = 0;

  const estimateLen = (chars: number, count: number, gaps: number, hasTrailingGap: boolean): number =>
    chars +
    Math.max(0, count - 1) +
    gaps * (exactMarkerOverhead + 1) +
    (hasTrailingGap ? trailingMarkerOverhead + 1 : 0);

  const exactLenWithCandidates = (extraIndices: readonly number[]): number => {
    const sorted = Array.from(pickedSet);
    for (const k of extraIndices) {
      if (!pickedSet.has(k)) sorted.push(k);
    }
    sorted.sort((a, b) => a - b);
    let len = 0;
    let prev = -1;
    let first = true;
    for (const k of sorted) {
      if (prev < 0 && k > 0) {
        if (!first) len += 1;
        len += measureStrLen(buildOmissionMarker(1, k, k + 1));
        first = false;
      } else if (prev >= 0 && k > prev + 1) {
        if (!first) len += 1;
        len += measureStrLen(buildOmissionMarker(prev + 2, k, k + 1));
        first = false;
      }
      if (!first) len += 1;
      len += lineMeasureLens[k]!;
      first = false;
      prev = k;
    }
    if (prev >= 0 && prev < total - 1) {
      len += 1 + measureStrLen(buildTrailingOmissionMarker(prev + 2, total));
    }
    return len;
  };

  const currentEstimate = (): number =>
    estimateLen(totalPickedChars, pickedCount, gapCount, maxPicked >= 0 && maxPicked < total - 1);

  const tryPick = (idx: number, capLimit = budget): boolean => {
    if (idx < 0 || idx >= total || pickedSet.has(idx)) return false;
    let deltaGaps = 0;
    if (pickedCount === 0) {
      deltaGaps = idx > 0 ? 1 : 0;
    } else if (idx < minPicked) {
      const hasRight = idx === minPicked - 1;
      if (idx === 0) {
        deltaGaps = hasRight ? -1 : 0;
      } else {
        deltaGaps = hasRight ? 0 : 1;
      }
    } else if (idx > maxPicked) {
      deltaGaps = idx === maxPicked + 1 ? 0 : 1;
    } else {
      const hasLeft = pickedSet.has(idx - 1);
      const hasRight = pickedSet.has(idx + 1);
      deltaGaps = hasLeft && hasRight ? -1 : hasLeft || hasRight ? 0 : 1;
    }
    const nextChars = totalPickedChars + lineMeasureLens[idx]!;
    const nextCount = pickedCount + 1;
    const nextGaps = gapCount + deltaGaps;
    const nextMax = Math.max(maxPicked, idx);
    const hasTrailingGap = nextMax >= 0 && nextMax < total - 1;
    const est = estimateLen(nextChars, nextCount, nextGaps, hasTrailingGap);
    if (est > capLimit) {
      const totalMarkers = nextGaps + (hasTrailingGap ? 1 : 0);
      const maxDelta = Math.max(24, totalMarkers * (enforceBytes ? 48 : 16));
      if (totalMarkers === 0 || nextCount > 128 || est - capLimit > maxDelta) {
        return false;
      }
      if (exactLenWithCandidates([idx]) > capLimit) return false;
    }

    pickedSet.add(idx);
    totalPickedChars = nextChars;
    pickedCount = nextCount;
    gapCount = nextGaps;
    if (idx < minPicked) minPicked = idx;
    maxPicked = nextMax;
    if (bucket[idx] === BUCKET_CONSUMED_METRIC) pickedConsumedCount += 1;
    return true;
  };

  const tryPickAll = (indices: readonly number[], capLimit = budget): boolean => {
    const fresh = indices.filter((k) => k >= 0 && k < total && !pickedSet.has(k));
    if (fresh.length === 0) return true;
    const saved = Array.from(pickedSet);
    for (const k of fresh) {
      if (!tryPick(k, capLimit)) {
        // Restore state on partial failure so atomic multi-line admission never leaves half-picked ambiguity.
        pickedSet.clear();
        totalPickedChars = 0;
        pickedCount = 0;
        gapCount = 0;
        minPicked = total;
        maxPicked = -1;
        pickedConsumedCount = 0;
        for (const s of saved.sort((a, b) => a - b)) {
          tryPick(s, Number.MAX_SAFE_INTEGER);
        }
        return false;
      }
    }
    return true;
  };

  const sigCounts = new Map<string, number>();
  const pickedPrimaries: number[] = [];

  const PRIMARY_FAMILY_MAP: Readonly<Record<string, string>> = {
    aicore: "r13-aicore",
    "r13-code": "r13-aicore",
    aclnn: "r14-aclnn",
    "aclnn-code": "r14-aclnn",
    "aclnn-fail": "r14-aclnn",
    "dev-env": "r20-dev",
    "dev-code": "r20-dev",
    "soc-version": "r20-dev",
    "ifname-init": "r17-ifname",
    "ifname-net": "r17-ifname",
    "ifname-env": "r17-ifname",
    rasocket: "r17-ifname",
    "roce-down": "r17-ifname",
    "soc-310p": "r5-soc",
    "gqa-c8": "r5-soc",
  };
  const getCanonicalPrimaryFamily = (ruleBucket: string): string =>
    PRIMARY_FAMILY_MAP[ruleBucket] ?? ruleBucket;

  interface PrimaryEntry {
    idx: number;
    rankKey: string;
    domainKey: string;
    ruleBucket: string;
    family: string;
    sig: string;
    pid: string | null;
  }
  const primaryEntries: PrimaryEntry[] = [];
  for (let i = 0; i < total; i += 1) {
    if (bucket[i] !== BUCKET_PRIMARY) continue;
    const rankKey = extractRank(lines[i]!) ?? "none";
    const ruleBucket = getPrimarySignalBucket(rawLines[i]!) ?? "primary";
    const strippedCodeSrc = stripLogIdFieldsForErrorCodes(lines[i]!);
    const codeHit = DECISIVE_ERROR_CODE_RE.exec(strippedCodeSrc);
    const codeSig = codeHit
      ? `${strippedCodeSrc
          .slice(Math.max(0, codeHit.index - 16), codeHit.index)
          .replace(/\s+/g, "")
          .toLowerCase()}:${codeHit[0].toLowerCase()}`
      : "";
    const normLine = lines[i]!.replace(/\d+/g, "#");
    const midStart = Math.max(0, Math.floor(normLine.length / 2) - 24);
    const sig = `p|${rankKey}|${ruleBucket}|${codeSig}|${normLine.slice(0, 64)}|${normLine.slice(midStart, midStart + 48)}|${normLine.slice(-64)}`;
    primaryEntries.push({
      idx: i,
      rankKey: String(rankKey),
      domainKey: lineDomains[i]!.key,
      ruleBucket,
      family: getCanonicalPrimaryFamily(ruleBucket),
      sig,
      pid: extractLinePid(rawLines[i]!),
    });
  }

  // Phase 1A: reserve earliest 1 representative per canonical primary rule family BEFORE cascade,
  // ensuring multi-clause sub-buckets (`r13-code` + `aicore`) cannot starve `BUCKET_CASCADE` at small budgets.
  const reservedFamilies = new Set<string>();
  const reservedBuckets = new Set<string>();
  const resolvedPids = new Set<string>();
  const phase1APicked: PrimaryEntry[] = [];
  const phase1ACandidates =
    maxChars <= 1024
      ? [
          ...primaryEntries.filter((e) => e.rankKey !== "none"),
          ...primaryEntries.filter((e) => e.rankKey === "none"),
        ]
      : primaryEntries;
  for (const entry of phase1ACandidates) {
    if (reservedFamilies.has(entry.family)) continue;
    if (tryPick(entry.idx)) {
      reservedFamilies.add(entry.family);
      reservedBuckets.add(entry.ruleBucket);
      sigCounts.set(entry.sig, (sigCounts.get(entry.sig) ?? 0) + 1);
      pickedPrimaries.push(entry.idx);
      phase1APicked.push(entry);
      if (entry.rankKey !== "none" && entry.pid) {
        resolvedPids.add(`${entry.pid}|${entry.domainKey}`);
      }
    }
  }

  // Phase 1B-bridge: ONLY bridge/reserve Ascend context when a generic `OutOfMemoryError` needs it;
  // never spend scarce 512B budget on unrelated `INFO Initializing HCCL` or `vllm_ascend` trace lines.
  let hasUnbridgedGenericOom = false;
  for (const oomIdx of pickedPrimaries) {
    const ascSpan = findAscendScopeSpanForOom(oomIdx);
    if (!ascSpan) {
      const oomRaw = rawLines[oomIdx]!;
      if (genericScopedOomRe.test(oomRaw) && !explicitNpuOomRe.test(oomRaw)) {
        hasUnbridgedGenericOom = true;
      }
      continue;
    }
    const bridgeIndices: number[] = [];
    for (let k = ascSpan.lo; k <= ascSpan.hi; k += 1) bridgeIndices.push(k);
    if (!tryPickAll(bridgeIndices)) {
      hasUnbridgedGenericOom = true;
      tryPick(ascSpan.anchorIdx);
    }
  }
  if (hasUnbridgedGenericOom) {
    const ascReservedDomains = new Set<string>();
    for (let i = 0; i < total; i += 1) {
      if (bucket[i] !== BUCKET_CONTEXT || !isAscendScopeContextLine(rawLines[i]!)) continue;
      const rk = String(extractRank(lines[i]!) ?? "none");
      if (ascReservedDomains.has(rk)) continue;
      if (pickedSet.has(i) || tryPick(i)) {
        ascReservedDomains.add(rk);
        const sig = `ctx|${rk}|${lines[i]!.replace(/\d+/g, "#").slice(0, 96)}`;
        sigCounts.set(sig, (sigCounts.get(sig) ?? 0) + 1);
      }
    }
  }
  for (let i = 0; i < total; i += 1) {
    if (bucket[i] !== BUCKET_CASCADE) continue;
    const rankKey = extractRank(lines[i]!) ?? "none";
    const sig = `cas|${rankKey}|${lines[i]!.replace(/\d+/g, "#").slice(0, 120)}`;
    if (tryPick(i)) {
      sigCounts.set(sig, (sigCounts.get(sig) ?? 0) + 1);
      break;
    }
  }

  // Phase 1A-PID & sub-buckets: resolve unranked primary PIDs strictly inside compatible causal scope
  // (or atomically keep conflicting domain reps for ambiguous PIDs), then reserve 1 per remaining sub-bucket.
  const recordAssociatedPrimary = (chosenIdx: number) => {
    if (bucket[chosenIdx] !== BUCKET_PRIMARY) return;
    const assocEntry = primaryEntries.find((e) => e.idx === chosenIdx);
    if (assocEntry) {
      reservedFamilies.add(assocEntry.family);
      reservedBuckets.add(assocEntry.ruleBucket);
      sigCounts.set(assocEntry.sig, (sigCounts.get(assocEntry.sig) ?? 0) + 1);
      pickedPrimaries.push(chosenIdx);
    }
  };
  for (const entry of phase1APicked) {
    if (entry.rankKey !== "none" || !entry.pid) continue;
    const resKey = `${entry.pid}|${entry.domainKey}`;
    if (resolvedPids.has(resKey)) continue;
    resolvedPids.add(resKey);
    const pidRes = resolvePidForLine(entry.pid, lineDomains[entry.idx]!);
    if (pidRes.kind === "none") continue;
    if (pidRes.kind === "ambiguous") {
      const reps = pidRes.reps.filter((idx) => idx !== entry.idx);
      if (reps.length >= 2 && tryPickAll(reps)) {
        for (const rIdx of reps) recordAssociatedPrimary(rIdx);
      }
      continue;
    }
    const { preferredIdx, shortestIdx } = pidRes;
    let chosenIdx: number | undefined;
    if (preferredIdx !== entry.idx && !pickedSet.has(preferredIdx)) {
      if (tryPick(preferredIdx)) {
        chosenIdx = preferredIdx;
      } else if (
        shortestIdx !== preferredIdx &&
        shortestIdx !== entry.idx &&
        !pickedSet.has(shortestIdx) &&
        tryPick(shortestIdx)
      ) {
        chosenIdx = shortestIdx;
      }
    } else if (shortestIdx !== entry.idx && !pickedSet.has(shortestIdx)) {
      if (tryPick(shortestIdx)) chosenIdx = shortestIdx;
    }
    if (chosenIdx !== undefined) recordAssociatedPrimary(chosenIdx);
  }
  for (const entry of primaryEntries) {
    if (reservedBuckets.has(entry.ruleBucket)) continue;
    if (pickedSet.has(entry.idx)) {
      reservedBuckets.add(entry.ruleBucket);
      continue;
    }
    if (tryPick(entry.idx)) {
      reservedBuckets.add(entry.ruleBucket);
      sigCounts.set(entry.sig, (sigCounts.get(entry.sig) ?? 0) + 1);
      pickedPrimaries.push(entry.idx);
    }
  }

  const pickBySig = (
    targetBucket: number,
    capPerSig: number,
    makeSig: (idx: number) => string,
    opts?: {
      limit?: number;
      filter?: (idx: number) => boolean;
      onPick?: (idx: number) => void;
    },
  ) => {
    const capLimit = opts?.limit ?? budget;
    for (let i = 0; i < total; i += 1) {
      if (bucket[i] !== targetBucket || pickedSet.has(i)) continue;
      if (opts?.filter && !opts.filter(i)) continue;
      const sig = makeSig(i);
      const seen = sigCounts.get(sig) ?? 0;
      if (seen >= capPerSig) continue;
      if (tryPick(i, capLimit)) {
        sigCounts.set(sig, seen + 1);
        opts?.onPick?.(i);
      }
    }
  };
  const makeCascadeSig = (i: number) =>
    `cas|${extractRank(lines[i]!) ?? "none"}|${lines[i]!.replace(/\d+/g, "#").slice(0, 120)}`;

  // Phase 1B-rest: 1 cascade line per remaining `(rank, sig)`.
  pickBySig(BUCKET_CASCADE, 1, makeCascadeSig);

  // Phase 1C: remaining primary rule evidence across distinct (rank, bucket, code/head/mid/tail shape, cap 4/sig).
  for (const entry of primaryEntries) {
    if (pickedSet.has(entry.idx)) continue;
    const seen = sigCounts.get(entry.sig) ?? 0;
    if (seen >= 4) continue;
    if (tryPick(entry.idx)) {
      sigCounts.set(entry.sig, seen + 1);
      pickedPrimaries.push(entry.idx);
    }
  }

  // Phase 2: Traceback headers/fault introducers BEFORE inner stack frames (`reverse()`), then neighbors.
  for (const idx of pickedPrimaries) {
    for (const tbIdx of collectBackwardTracebackIndices(rawLines, idx).reverse()) {
      tryPick(tbIdx);
    }
    for (const offset of [-2, -1, 1, 2]) {
      const nb = idx + offset;
      if (nb >= 0 && nb < total && TRACEBACK_CONTEXT_LINE_RE.test(lines[nb]!)) {
        tryPick(nb);
      }
    }
  }

  // Phase 3: Rank / device / lifecycle context (`ASCEND_RT_VISIBLE_DEVICES`, Ascend context, then OOM stage milestones).
  pickBySig(BUCKET_CONTEXT, 4, (i) => `vd|${lines[i]!.trim().slice(0, 120)}`, {
    filter: (i) => isVisibleDevicesContextLine(rawLines[i]!),
  });
  const milestoneCap = Math.min(budget, currentEstimate() + Math.floor(budget * 0.16));
  pickBySig(
    BUCKET_CONTEXT,
    2,
    (i) => `ctx|${extractRank(lines[i]!) ?? "none"}|${lines[i]!.replace(/\d+/g, "#").slice(0, 96)}`,
    { limit: milestoneCap },
  );

  // Phase 4: Consumed Prometheus metric samples — keep ALL samples whenever they fit in remaining budget;
  // otherwise keep representative samples per family and emit `METRICS_TRUNCATED_MARKER`.
  if (totalConsumedMetrics > 0) {
    let unpickedChars = 0;
    let unpickedCount = 0;
    let unpickedRuns = 0;
    let inRun = false;
    for (let i = 0; i < total; i += 1) {
      if (bucket[i] === BUCKET_CONSUMED_METRIC && !pickedSet.has(i)) {
        unpickedChars += lines[i]!.length;
        unpickedCount += 1;
        if (!inRun && !pickedSet.has(i - 1)) {
          unpickedRuns += 1;
        }
        inRun = true;
      } else {
        inRun = false;
      }
    }
    const worstAdditional = unpickedChars + unpickedCount + unpickedRuns * (exactMarkerOverhead + 1);
    if (currentEstimate() + worstAdditional <= budget) {
      for (let i = 0; i < total; i += 1) {
        if (bucket[i] === BUCKET_CONSUMED_METRIC) tryPick(i);
      }
    } else {
      const familyCounts = new Map<string, number>();
      const sampleCap = Math.min(budget, currentEstimate() + Math.floor(budget * 0.25));
      for (let i = 0; i < total; i += 1) {
        if (bucket[i] !== BUCKET_CONSUMED_METRIC) continue;
        const family = getVllmMetricSampleName(rawLines[i]!) ?? "vllm";
        const seen = familyCounts.get(family) ?? 0;
        if (seen >= 4) continue;
        if (tryPick(i, sampleCap)) familyCounts.set(family, seen + 1);
      }
    }
  }

  // Phase 5: Cascade rule evidence (`EI0002`, `EI0006`, `Watchdog`, `EngineCoreProc died`), keyed by rank.
  const cascadeHeadroom = Math.max(currentEstimate(), budget - Math.floor(budget * 0.24));
  pickBySig(BUCKET_CASCADE, 4, makeCascadeSig, { limit: cascadeHeadroom });

  // Phase 6: Head (14%) & Tail (28%) context windows.
  for (const [start, step, cap] of [
    [0, 1, Math.floor(budget * 0.14)],
    [total - 1, -1, Math.floor(budget * 0.28)],
  ] as const) {
    let used = 0;
    for (let i = start; i >= 0 && i < total; i += step) {
      const cost = lines[i]!.length + 1;
      if (used + cost > cap || (!pickedSet.has(i) && !tryPick(i))) break;
      used += cost;
    }
  }

  // Phase 7: Immediate ±1 neighbors around picked primary lines.
  for (const idx of pickedPrimaries) {
    tryPick(idx - 1);
    tryPick(idx + 1);
  }

  // Phase 8: Remaining budget goes to generic errors/exceptions, then stage/warning lines.
  for (const targetBucket of [BUCKET_GENERIC_FAULT, BUCKET_STAGE_WARN] as const) {
    pickBySig(
      targetBucket,
      3,
      (i) => `g${targetBucket}|${lines[i]!.replace(/\d+/g, "#").slice(0, 120)}`,
      targetBucket === BUCKET_GENERIC_FAULT
        ? {
            onPick: (i) => {
              tryPick(i + 1);
            },
          }
        : undefined,
    );
  }

  const droppedConsumedMetric = hadCompactedConsumedMetric || pickedConsumedCount < totalConsumedMetrics;

  if (pickedSet.size === 0) {
    const trailMarker = total > 1 ? buildTrailingOmissionMarker(2, total) : "";
    const reserveForTrail = trailMarker ? measureStrLen(trailMarker) + 1 : 0;
    const singleBodyLimit = Math.max(16, budget - reserveForTrail);
    const singleFallback = compactOverlongLineBounded(lines[0]!, singleBodyLimit, enforceBytes);
    const fallbackCombined = trailMarker ? `${singleFallback}\n${trailMarker}` : singleFallback;
    if (droppedConsumedMetric) {
      return appendMetricsTruncatedMarkerBounded(fallbackCombined, maxChars, enforceBytes);
    }
    return measureStrLen(fallbackCombined) <= maxChars
      ? fallbackCombined
      : boundStr(fallbackCombined, maxChars);
  }

  const keptIndices = Array.from(pickedSet).sort((a, b) => a - b);
  const renderPickedLines = (indices: readonly number[]): string => {
    const out: string[] = [];
    let prev = -1;
    for (const idx of indices) {
      if (prev < 0 && idx > 0) {
        out.push(buildOmissionMarker(1, idx, idx + 1));
      } else if (prev >= 0 && idx > prev + 1) {
        out.push(buildOmissionMarker(prev + 2, idx, idx + 1));
      }
      out.push(lines[idx]!);
      prev = idx;
    }
    if (prev >= 0 && prev < total - 1) {
      out.push(buildTrailingOmissionMarker(prev + 2, total));
    }
    return out.join("\n");
  };
  let rendered = renderPickedLines(keptIndices);
  while (keptIndices.length > 1 && measureStrLen(rendered) + markerReserve > maxChars) {
    let dropAt = -1;
    for (let pos = keptIndices.length - 1; pos >= 0; pos -= 1) {
      const b = bucket[keptIndices[pos]!]!;
      if (b === 0 || b === BUCKET_STAGE_WARN || b === BUCKET_UNCONSUMED_METRIC) {
        dropAt = pos;
        break;
      }
    }
    if (dropAt === -1) {
      let contextCount = 0;
      let lastExcessContextPos = -1;
      for (let pos = 0; pos < keptIndices.length; pos += 1) {
        const lineIdx = keptIndices[pos]!;
        if (bucket[lineIdx] === BUCKET_CONTEXT) {
          contextCount += 1;
          if (!isVisibleDevicesContextLine(rawLines[lineIdx]!)) {
            lastExcessContextPos = pos;
          }
        }
      }
      if (contextCount > 2 && lastExcessContextPos >= 0) dropAt = lastExcessContextPos;
    }
    if (dropAt === -1) {
      const BUCKET_DROP_RANK = [7, 0, 1, 3, 2, 5, 4, 6] as const;
      const dropRank = (b: number): number => BUCKET_DROP_RANK[b] ?? 0;
      dropAt = keptIndices.length - 1;
      let worstRank = dropRank(bucket[keptIndices[dropAt]!]!);
      for (let pos = keptIndices.length - 2; pos >= 0; pos -= 1) {
        const r = dropRank(bucket[keptIndices[pos]!]!);
        if (r > worstRank) {
          worstRank = r;
          dropAt = pos;
        }
      }
    }
    keptIndices.splice(dropAt, 1);
    rendered = renderPickedLines(keptIndices);
  }
  let fallbackText = rendered;
  if (keptIndices.length === 1 && measureStrLen(fallbackText) + markerReserve > maxChars) {
    const onlyIdx = keptIndices[0]!;
    const leadMarker = onlyIdx > 0 ? buildOmissionMarker(1, onlyIdx, onlyIdx + 1) : "";
    const trailMarker = onlyIdx < total - 1 ? buildTrailingOmissionMarker(onlyIdx + 2, total) : "";
    const chromeLen =
      (leadMarker ? measureStrLen(leadMarker) + 1 : 0) + (trailMarker ? measureStrLen(trailMarker) + 1 : 0);
    const bodyLimit = Math.max(16, budget - chromeLen);
    const compactedOnly = compactOverlongLineBounded(lines[onlyIdx]!, bodyLimit, enforceBytes);
    fallbackText = [leadMarker, compactedOnly, trailMarker].filter(Boolean).join("\n");
  }
  if (droppedConsumedMetric) {
    return appendMetricsTruncatedMarkerBounded(fallbackText, maxChars, enforceBytes);
  }
  return measureStrLen(fallbackText) <= maxChars ? fallbackText : boundStr(fallbackText, maxChars);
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

export function buildTroubleshootChatAnalysis(rawInput: string): TroubleshootChatAnalysisPayload | undefined {
  const stripped = stripTerminalControlSequences(rawInput);
  const redacted = sanitizeDiagnosticText(stripped).sanitized;
  let budget = MAX_TROUBLESHOOT_CHARS;
  let sanitized = truncateTroubleshootLog(redacted, budget, true);
  if (!sanitized) return undefined;
  for (let pass = 0; pass < 4; pass += 1) {
    const effectiveLen = measurePostNeutralizationLength(sanitized, true);
    if (effectiveLen <= MAX_TROUBLESHOOT_CHARS) break;
    const excess = effectiveLen - MAX_TROUBLESHOOT_CHARS;
    const nextBudget = Math.max(512, budget - excess - 16);
    if (nextBudget >= budget) {
      sanitized = truncateTroubleshootLog(redacted, Math.max(512, budget - Math.max(32, excess + 16)), true);
      break;
    }
    budget = nextBudget;
    sanitized = truncateTroubleshootLog(redacted, budget, true);
    if (!sanitized) return undefined;
  }
  return {
    kind: "troubleshoot",
    rawInput: sanitized,
  };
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
