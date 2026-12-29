/**
 * Zod-free chat history persistence & canonical analysis payload validators used by
 * `chat-controller.ts` / `assistant-context.tsx` / `ChatDrawer.tsx`.
 * Keeps `dist/index.html` preload free of the ~55 KB Zod bundle across all routes
 * while sharing single-source-of-truth trait keys & numeric bounds with `findings.ts`.
 */
import { CHAT_PROVIDERS, type ChatProvider } from "../../content/wiki/chat-models";
import {
  DEPLOY_TOOL_NUMERIC_BOUNDS,
  DOCTOR_MODEL_TRAIT_BOUNDS,
  DOCTOR_MODEL_TRAIT_KEYS,
  type DoctorModelTraitOverride,
  normalizeVersionInput,
  type VersionProvenance,
  WIRE_RULE_VERSIONS,
  type WireRuleVersion,
} from "../../sim/shared/doctorTraitContract";

export type { DoctorModelTraitOverride };

export const CHAT_HISTORY_KEY = "wiki-chat-history-v1";

/** Preserves all historical persisted wire versions so saved chat `analysis` payloads are NEVER silently dropped. */
export type RuleVersionValue = WireRuleVersion;
export type AscendFamilyValue = "A2" | "A3" | "310P" | "A5";
export type CardIdValue = "a2-64g" | "a2-32g" | "a3-die64g" | "310p-24g" | "950dt-128g" | "950pr-128g";
export type WeightPrecisionValue =
  | "bf16"
  | "fp16"
  | "w8a8"
  | "w8a8_dynamic"
  | "w4a8"
  | "fp8_block"
  | "hif8"
  | "mxfp8"
  | "mxfp4"
  | "w8a8sc_310p";
export type KvCacheDtypeValue = "auto" | "int8" | "hif8" | "mxfp8" | "mxfp4";
export type CudagraphModeValue = "NONE" | "PIECEWISE" | "FULL_DECODE_ONLY" | "FULL" | "FULL_AND_PIECEWISE";

export interface DeployAnalysisPayload {
  kind: "deploy";
  model: string | Record<string, unknown>;
  cardId: CardIdValue;
  version?: RuleVersionValue | undefined;
  weightPrecision?: WeightPrecisionValue | undefined;
  activationDtype?: "bfloat16" | "float16" | undefined;
  kvCacheDtype?: KvCacheDtypeValue | undefined;
  blockSize?: number | undefined;
  userSpecifiedBlockSize?: boolean | undefined;
  weightNzMode?: 0 | 1 | 2 | undefined;
  tpSize?: number | undefined;
  ppSize?: number | undefined;
  dpSize?: number | undefined;
  dpLocalSize?: number | undefined;
  pcpSize?: number | undefined;
  dcpSize?: number | undefined;
  enableEp?: boolean | undefined;
  useV2ModelRunner?: boolean | undefined;
  userSpecifiedUseV2ModelRunner?: boolean | undefined;
  enableEplb?: boolean | undefined;
  dynamicEplb?: boolean | undefined;
  engramCpuOffload?: boolean | undefined;
  numSpecTokens?: number | undefined;
  speculativeConfig?: Record<string, unknown> | undefined;
  gpuMemoryUtilization?: number | undefined;
  maxModelLen?: number | undefined;
  autoMaxModelLen?: "auto" | "-1" | undefined;
  allowLongMaxModelLen?: boolean | undefined;
  hcclBuffsizeMiB?: number | undefined;
  maxNumBatchedTokens?: number | undefined;
  maxNumSeqs?: number | undefined;
  cudagraphMode?: CudagraphModeValue | undefined;
  cudagraphCaptureCount?: number | undefined;
  enforceEager?: boolean | undefined;
  decodeBatchSize?: number | undefined;
  prefillTokens?: number | undefined;
  decodeContextLen?: number | undefined;
}

export interface DoctorAnalysisPayload {
  kind: "doctor";
  command: string;
  decodeCommand?: string | undefined;
  mode?: "minimal" | "full" | undefined;
  hardwareFamily?: AscendFamilyValue | undefined;
  decodeHardwareFamily?: AscendFamilyValue | undefined;
  version?: RuleVersionValue | undefined;
  crossNodeRoce?: boolean | undefined;
  modelId?: string | undefined;
  modelTraitOverride?: DoctorModelTraitOverride | undefined;
}

export type ChatAnalysisPayload = DeployAnalysisPayload | DoctorAnalysisPayload;

export interface PendingChatAttachment {
  title: string;
  summary: string;
  sanitizedBlock: string;
  redactionCount?: number | undefined;
  suggestedQuestion?: string | undefined;
  analysis?: ChatAnalysisPayload | undefined;
}

export type TraceVersions =
  | {
      status: "found";
      commit: string;
      pins: { ref: string; contains: boolean; sameNumberCommit?: string | undefined }[];
      tags: string[];
      moreTags: number;
    }
  | { status: "no-local-clone" | "no-local-commit" | "error"; reason: string };

export type TraceCandidate = {
  repo: string;
  number: number;
  kind: "issue" | "pr";
  url: string;
  title: string;
  state: string;
  versions?: TraceVersions | undefined;
  docs?:
    | {
        url: string;
        version: string;
        reason?: string | undefined;
        mappings: {
          pinnedRef?: string | undefined;
          matchesPinned: boolean;
          localPath?: string | undefined;
          reason?: string | undefined;
        }[];
      }[]
    | undefined;
  linkedPrs?: { number: number; url: string; basis: string; versions: TraceVersions }[] | undefined;
};

export type TraceView =
  | { status: "searching" }
  | { status: "failed"; reason: string }
  | { status: "skipped"; reason: string }
  | {
      status: "done";
      scope: { repos: string[]; since: string };
      complete: boolean;
      candidates: TraceCandidate[];
    };

export interface AnswerQualityDecision {
  satisfied: boolean | null;
  classification:
    | "covered"
    | "answer-error"
    | "missing-knowledge"
    | "retrieval-miss"
    | "outdated"
    | "undetermined";
  reason: string;
  answerQuote: string;
  evidence: { pageId: string; quote: string }[];
}

export type AnswerQualityView =
  | { status: "checking" }
  | { status: "unavailable"; reason: string }
  | { status: "checked"; jobId: string; revision: string; decision: AnswerQualityDecision };

export interface Msg {
  key: string;
  role: "user" | "agent";
  text: string;
  status?: "pending" | "complete" | "interrupted" | "failed" | undefined;
  uncited?: boolean | undefined;
  uncovered?: boolean | undefined;
  citationReason?: string | undefined;
  reading?: string[] | undefined;
  answerId?: string | undefined;
  revision?: string | undefined;
  online?: boolean | undefined;
  versionNotice?: string | undefined;
  toolNotice?: string | undefined;
  gapNotice?: string | undefined;
  trace?: TraceView | undefined;
  model?:
    | {
        provider?: ChatProvider | undefined;
        requested?: string | undefined;
        answeredBy?: string | undefined;
        switched: boolean;
        switches: { event: string; from: string; to: string; reason?: string | undefined }[];
      }
    | undefined;
  related?: { id: string; title: string; href: string; note: string }[] | undefined;
  quality?: AnswerQualityView | undefined;
  rawDraft?: string | undefined;
  retryAttachment?: PendingChatAttachment | undefined;
}

export interface ChatHistory {
  version: 1;
  msgs: Msg[];
  input: string;
  sessionId?: string | undefined;
}

const VALID_RULE_VERSIONS = new Set<string>(WIRE_RULE_VERSIONS);
const VALID_ASCEND_FAMILIES = new Set<string>(["A2", "A3", "310P", "A5"]);
const VALID_CARD_IDS = new Set<string>([
  "a2-64g",
  "a2-32g",
  "a3-die64g",
  "310p-24g",
  "950dt-128g",
  "950pr-128g",
]);
const VALID_WEIGHT_PRECISIONS = new Set<string>([
  "bf16",
  "fp16",
  "w8a8",
  "w8a8_dynamic",
  "w4a8",
  "fp8_block",
  "hif8",
  "mxfp8",
  "mxfp4",
  "w8a8sc_310p",
]);
const VALID_KV_CACHE_DTYPES = new Set<string>(["auto", "int8", "hif8", "mxfp8", "mxfp4"]);
const VALID_CUDAGRAPH_MODES = new Set<string>([
  "NONE",
  "PIECEWISE",
  "FULL_DECODE_ONLY",
  "FULL",
  "FULL_AND_PIECEWISE",
]);
const VALID_CHAT_PROVIDERS = new Set<string>(CHAT_PROVIDERS);
const VALID_TRAIT_KEY_SET = new Set<string>(DOCTOR_MODEL_TRAIT_KEYS);

const DEPLOY_ALLOWED_KEYS = new Set<string>([
  "kind",
  "model",
  "cardId",
  "version",
  "weightPrecision",
  "activationDtype",
  "kvCacheDtype",
  "blockSize",
  "userSpecifiedBlockSize",
  "weightNzMode",
  "tpSize",
  "ppSize",
  "dpSize",
  "dpLocalSize",
  "pcpSize",
  "dcpSize",
  "enableEp",
  "useV2ModelRunner",
  "userSpecifiedUseV2ModelRunner",
  "enableEplb",
  "dynamicEplb",
  "engramCpuOffload",
  "numSpecTokens",
  "speculativeConfig",
  "gpuMemoryUtilization",
  "maxModelLen",
  "autoMaxModelLen",
  "allowLongMaxModelLen",
  "hcclBuffsizeMiB",
  "maxNumBatchedTokens",
  "maxNumSeqs",
  "cudagraphMode",
  "cudagraphCaptureCount",
  "enforceEager",
  "decodeBatchSize",
  "prefillTokens",
  "decodeContextLen",
]);

const DOCTOR_ALLOWED_KEYS = new Set<string>([
  "kind",
  "command",
  "decodeCommand",
  "mode",
  "hardwareFamily",
  "decodeHardwareFamily",
  "version",
  "crossNodeRoce",
  "modelId",
  "modelTraitOverride",
]);

const utf8Encoder = new TextEncoder();
const utf8ByteLength = (text: string): number => utf8Encoder.encode(text).byteLength;

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === "object" && !Array.isArray(val));
}

function isBoundedRecord(val: unknown, maxKeyLen: number): val is Record<string, unknown> {
  if (!isPlainObject(val)) return false;
  for (const key of Object.keys(val)) {
    if (key.length < 1 || key.length > maxKeyLen) return false;
  }
  return true;
}

function assertOnlyAllowedKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new Error(`Unexpected property "${key}" in ${label}`);
    }
  }
}

function readOptionalInt(
  obj: Record<string, unknown>,
  key: string,
  bounds: { readonly min: number; readonly max: number },
): number | undefined {
  const val = obj[key];
  if (val === undefined) return undefined;
  if (typeof val !== "number" || !Number.isInteger(val) || val < bounds.min || val > bounds.max) {
    throw new Error(`Invalid integer range for "${key}"`);
  }
  return val;
}

function readOptionalBool(obj: Record<string, unknown>, key: string): boolean | undefined {
  const val = obj[key];
  if (val === undefined) return undefined;
  if (typeof val !== "boolean") throw new Error(`Invalid boolean for "${key}"`);
  return val;
}

function readOptionalEnum<T extends string>(
  obj: Record<string, unknown>,
  key: string,
  valid: ReadonlySet<string>,
): T | undefined {
  const val = obj[key];
  if (val === undefined) return undefined;
  if (typeof val !== "string" || !valid.has(val)) throw new Error(`Invalid enum value for "${key}"`);
  return val as T;
}

function parseDoctorModelTraitOverride(raw: unknown): DoctorModelTraitOverride {
  if (!isPlainObject(raw)) throw new Error("Invalid modelTraitOverride");
  assertOnlyAllowedKeys(raw, VALID_TRAIT_KEY_SET, "modelTraitOverride");
  const out: DoctorModelTraitOverride = {};
  const isMoe = readOptionalBool(raw, "isMoe");
  if (isMoe !== undefined) out.isMoe = isMoe;
  const useMla = readOptionalBool(raw, "useMla");
  if (useMla !== undefined) out.useMla = useMla;
  const sfa = readOptionalBool(raw, "sfaDcpReplicatedIndexer");
  if (sfa !== undefined) out.sfaDcpReplicatedIndexer = sfa;
  const hasKda = readOptionalBool(raw, "hasKda");
  if (hasKda !== undefined) out.hasKda = hasKda;
  const numExperts = readOptionalInt(raw, "numExperts", DOCTOR_MODEL_TRAIT_BOUNDS.numExperts);
  if (numExperts !== undefined) out.numExperts = numExperts;
  const numExpertsPerTok = readOptionalInt(
    raw,
    "numExpertsPerTok",
    DOCTOR_MODEL_TRAIT_BOUNDS.numExpertsPerTok,
  );
  if (numExpertsPerTok !== undefined) out.numExpertsPerTok = numExpertsPerTok;
  const numAttentionHeads = readOptionalInt(
    raw,
    "numAttentionHeads",
    DOCTOR_MODEL_TRAIT_BOUNDS.numAttentionHeads,
  );
  if (numAttentionHeads !== undefined) out.numAttentionHeads = numAttentionHeads;
  const numKvHeads = readOptionalInt(raw, "numKvHeads", DOCTOR_MODEL_TRAIT_BOUNDS.numKvHeads);
  if (numKvHeads !== undefined) out.numKvHeads = numKvHeads;
  const headDim = readOptionalInt(raw, "headDim", DOCTOR_MODEL_TRAIT_BOUNDS.headDim);
  if (headDim !== undefined) out.headDim = headDim;
  const linearNumHeads = readOptionalInt(raw, "linearNumHeads", DOCTOR_MODEL_TRAIT_BOUNDS.linearNumHeads);
  if (linearNumHeads !== undefined) out.linearNumHeads = linearNumHeads;
  if (raw.modelType !== undefined) {
    if (typeof raw.modelType !== "string") throw new Error("Invalid modelType");
    const trimmed = raw.modelType.trim();
    if (trimmed.length < 1 || trimmed.length > DOCTOR_MODEL_TRAIT_BOUNDS.modelTypeMaxChars) {
      throw new Error("modelType out of bounds");
    }
    out.modelType = trimmed;
  }
  return out;
}

function parseDeployAnalysis(obj: Record<string, unknown>): DeployAnalysisPayload {
  assertOnlyAllowedKeys(obj, DEPLOY_ALLOWED_KEYS, "deployAnalysis");
  let model: string | Record<string, unknown>;
  if (typeof obj.model === "string") {
    const trimmed = obj.model.trim();
    if (trimmed.length < 1 || trimmed.length > DEPLOY_TOOL_NUMERIC_BOUNDS.modelIdMaxChars) {
      throw new Error("Invalid deploy model string");
    }
    model = trimmed;
  } else if (isBoundedRecord(obj.model, DEPLOY_TOOL_NUMERIC_BOUNDS.recordKeyMaxChars)) {
    model = { ...obj.model };
  } else {
    throw new Error("Invalid deploy model");
  }
  const cardId = readOptionalEnum<CardIdValue>(obj, "cardId", VALID_CARD_IDS);
  if (!cardId) throw new Error("Missing or invalid cardId");

  const out: DeployAnalysisPayload = { kind: "deploy", model, cardId };
  const version = readOptionalEnum<RuleVersionValue>(obj, "version", VALID_RULE_VERSIONS);
  if (version !== undefined) out.version = version;
  const weightPrecision = readOptionalEnum<WeightPrecisionValue>(
    obj,
    "weightPrecision",
    VALID_WEIGHT_PRECISIONS,
  );
  if (weightPrecision !== undefined) out.weightPrecision = weightPrecision;
  const activationDtype = readOptionalEnum<"bfloat16" | "float16">(
    obj,
    "activationDtype",
    new Set(["bfloat16", "float16"]),
  );
  if (activationDtype !== undefined) out.activationDtype = activationDtype;
  const kvCacheDtype = readOptionalEnum<KvCacheDtypeValue>(obj, "kvCacheDtype", VALID_KV_CACHE_DTYPES);
  if (kvCacheDtype !== undefined) out.kvCacheDtype = kvCacheDtype;
  const blockSize = readOptionalInt(obj, "blockSize", DEPLOY_TOOL_NUMERIC_BOUNDS.blockSize);
  if (blockSize !== undefined) out.blockSize = blockSize;
  const userSpecifiedBlockSize = readOptionalBool(obj, "userSpecifiedBlockSize");
  if (userSpecifiedBlockSize !== undefined) out.userSpecifiedBlockSize = userSpecifiedBlockSize;
  if (obj.weightNzMode !== undefined) {
    if (obj.weightNzMode !== 0 && obj.weightNzMode !== 1 && obj.weightNzMode !== 2) {
      throw new Error("Invalid weightNzMode");
    }
    out.weightNzMode = obj.weightNzMode;
  }
  for (const pKey of ["tpSize", "ppSize", "dpSize", "dpLocalSize", "pcpSize", "dcpSize"] as const) {
    const val = readOptionalInt(obj, pKey, DEPLOY_TOOL_NUMERIC_BOUNDS.parallelSize);
    if (val !== undefined) out[pKey] = val;
  }
  for (const bKey of [
    "enableEp",
    "useV2ModelRunner",
    "userSpecifiedUseV2ModelRunner",
    "enableEplb",
    "dynamicEplb",
    "engramCpuOffload",
    "allowLongMaxModelLen",
    "enforceEager",
  ] as const) {
    const val = readOptionalBool(obj, bKey);
    if (val !== undefined) out[bKey] = val;
  }
  const numSpecTokens = readOptionalInt(obj, "numSpecTokens", DEPLOY_TOOL_NUMERIC_BOUNDS.numSpecTokens);
  if (numSpecTokens !== undefined) out.numSpecTokens = numSpecTokens;
  if (obj.speculativeConfig !== undefined) {
    if (!isBoundedRecord(obj.speculativeConfig, DEPLOY_TOOL_NUMERIC_BOUNDS.recordKeyMaxChars)) {
      throw new Error("Invalid speculativeConfig");
    }
    out.speculativeConfig = { ...obj.speculativeConfig };
  }
  if (obj.gpuMemoryUtilization !== undefined) {
    const u = obj.gpuMemoryUtilization;
    if (
      typeof u !== "number" ||
      !Number.isFinite(u) ||
      u < DEPLOY_TOOL_NUMERIC_BOUNDS.gpuMemoryUtilization.min ||
      u > DEPLOY_TOOL_NUMERIC_BOUNDS.gpuMemoryUtilization.max
    ) {
      throw new Error("Invalid gpuMemoryUtilization");
    }
    out.gpuMemoryUtilization = u;
  }
  const maxModelLen = readOptionalInt(obj, "maxModelLen", DEPLOY_TOOL_NUMERIC_BOUNDS.maxModelLen);
  if (maxModelLen !== undefined) out.maxModelLen = maxModelLen;
  const autoMaxModelLen = readOptionalEnum<"auto" | "-1">(obj, "autoMaxModelLen", new Set(["auto", "-1"]));
  if (autoMaxModelLen !== undefined) out.autoMaxModelLen = autoMaxModelLen;
  const hcclBuffsizeMiB = readOptionalInt(obj, "hcclBuffsizeMiB", DEPLOY_TOOL_NUMERIC_BOUNDS.hcclBuffsizeMiB);
  if (hcclBuffsizeMiB !== undefined) out.hcclBuffsizeMiB = hcclBuffsizeMiB;
  const maxNumBatchedTokens = readOptionalInt(
    obj,
    "maxNumBatchedTokens",
    DEPLOY_TOOL_NUMERIC_BOUNDS.maxNumBatchedTokens,
  );
  if (maxNumBatchedTokens !== undefined) out.maxNumBatchedTokens = maxNumBatchedTokens;
  const maxNumSeqs = readOptionalInt(obj, "maxNumSeqs", DEPLOY_TOOL_NUMERIC_BOUNDS.maxNumSeqs);
  if (maxNumSeqs !== undefined) out.maxNumSeqs = maxNumSeqs;
  const cudagraphMode = readOptionalEnum<CudagraphModeValue>(obj, "cudagraphMode", VALID_CUDAGRAPH_MODES);
  if (cudagraphMode !== undefined) out.cudagraphMode = cudagraphMode;
  const cudagraphCaptureCount = readOptionalInt(
    obj,
    "cudagraphCaptureCount",
    DEPLOY_TOOL_NUMERIC_BOUNDS.cudagraphCaptureCount,
  );
  if (cudagraphCaptureCount !== undefined) out.cudagraphCaptureCount = cudagraphCaptureCount;
  const decodeBatchSize = readOptionalInt(obj, "decodeBatchSize", DEPLOY_TOOL_NUMERIC_BOUNDS.decodeBatchSize);
  if (decodeBatchSize !== undefined) out.decodeBatchSize = decodeBatchSize;
  const prefillTokens = readOptionalInt(obj, "prefillTokens", DEPLOY_TOOL_NUMERIC_BOUNDS.prefillTokens);
  if (prefillTokens !== undefined) out.prefillTokens = prefillTokens;
  const decodeContextLen = readOptionalInt(
    obj,
    "decodeContextLen",
    DEPLOY_TOOL_NUMERIC_BOUNDS.decodeContextLen,
  );
  if (decodeContextLen !== undefined) out.decodeContextLen = decodeContextLen;
  return out;
}

function readBoundedDoctorCommand(val: unknown, field: string): string {
  if (typeof val !== "string") throw new Error(`Invalid ${field}`);
  const trimmed = val.trim();
  const maxBytes = DEPLOY_TOOL_NUMERIC_BOUNDS.maxDoctorCommandBytes;
  if (trimmed.length < 1 || trimmed.length > maxBytes || utf8ByteLength(trimmed) > maxBytes) {
    throw new Error(`${field} out of bounds`);
  }
  return trimmed;
}

function parseDoctorAnalysis(obj: Record<string, unknown>): DoctorAnalysisPayload {
  assertOnlyAllowedKeys(obj, DOCTOR_ALLOWED_KEYS, "doctorAnalysis");
  const command = readBoundedDoctorCommand(obj.command, "command");
  const out: DoctorAnalysisPayload = { kind: "doctor", command };
  if (obj.decodeCommand !== undefined) {
    out.decodeCommand = readBoundedDoctorCommand(obj.decodeCommand, "decodeCommand");
  }
  const mode = readOptionalEnum<"minimal" | "full">(obj, "mode", new Set(["minimal", "full"]));
  if (mode !== undefined) out.mode = mode;
  const hardwareFamily = readOptionalEnum<AscendFamilyValue>(obj, "hardwareFamily", VALID_ASCEND_FAMILIES);
  if (hardwareFamily !== undefined) out.hardwareFamily = hardwareFamily;
  const decodeHardwareFamily = readOptionalEnum<AscendFamilyValue>(
    obj,
    "decodeHardwareFamily",
    VALID_ASCEND_FAMILIES,
  );
  if (decodeHardwareFamily !== undefined) out.decodeHardwareFamily = decodeHardwareFamily;
  const version = readOptionalEnum<RuleVersionValue>(obj, "version", VALID_RULE_VERSIONS);
  if (version !== undefined) out.version = version;
  const crossNodeRoce = readOptionalBool(obj, "crossNodeRoce");
  if (crossNodeRoce !== undefined) out.crossNodeRoce = crossNodeRoce;
  if (obj.modelId !== undefined) {
    if (typeof obj.modelId !== "string") throw new Error("Invalid modelId");
    const trimmed = obj.modelId.trim();
    if (trimmed.length < 1 || trimmed.length > DEPLOY_TOOL_NUMERIC_BOUNDS.modelIdMaxChars) {
      throw new Error("modelId out of bounds");
    }
    out.modelId = trimmed;
  }
  if (obj.modelTraitOverride !== undefined) {
    out.modelTraitOverride = parseDoctorModelTraitOverride(obj.modelTraitOverride);
  }
  return out;
}

export function parseChatAnalysisPayload(raw: unknown): ChatAnalysisPayload {
  if (!isPlainObject(raw)) throw new Error("Invalid chat analysis payload");
  if (raw.kind === "deploy") return parseDeployAnalysis(raw);
  if (raw.kind === "doctor") return parseDoctorAnalysis(raw);
  throw new Error(`Unsupported chat analysis kind: ${String(raw.kind)}`);
}

/**
 * Resolve execution version & P0-A provenance for a persisted chat `analysis` payload
 * WITHOUT mutating or discarding the stored historical record.
 */
export function resolveChatAnalysisExecutionVersion(
  analysis: Pick<ChatAnalysisPayload, "version">,
  activeWindow?: readonly string[],
): VersionProvenance | null {
  if (!analysis.version) return null;
  const res = normalizeVersionInput(analysis.version, {
    allowRfork: true,
    source: "chat-history",
    ...(activeWindow ? { activeWindow } : {}),
  });
  if (!res.ok) return null;
  return {
    requestedVersion: res.requestedVersion,
    effectiveVersion: res.effectiveVersion,
    versionSource: res.versionSource,
    wasLegacyRedirect: res.wasLegacyRedirect,
  };
}

export const chatAnalysisRuntimeSchema = {
  parse: parseChatAnalysisPayload,
  safeParse(raw: unknown): { success: true; data: ChatAnalysisPayload } | { success: false; error: Error } {
    try {
      return { success: true, data: parseChatAnalysisPayload(raw) };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err : new Error(String(err)) };
    }
  },
} as const;

export const chatAnalysisSchema = chatAnalysisRuntimeSchema;

/** 问答接口非 200 时给读者看的话：带上后端 JSON 里的说明（如 409「会话正在回答」），去掉 Error: 前缀 */
export function chatHttpError(status: number, body: string): string {
  let detail = "";
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object" && "error" in parsed && typeof parsed.error === "string")
      detail = parsed.error.replace(/^\w*Error:\s*/, "").trim();
  } catch {
    // 不是 JSON（例如代理返回的网页）：只报状态码
  }
  return detail ? `服务返回 ${status}：${detail}` : `服务返回 ${status}`;
}

export function interruptMessage(msg: Msg): Msg {
  return {
    ...msg,
    status: "interrupted",
    trace:
      msg.trace?.status === "searching"
        ? { status: "failed", reason: "回答中断，未收到搜索结果" }
        : msg.trace,
    quality:
      msg.quality?.status === "checking"
        ? { status: "unavailable", reason: "回答中断，未收到核对结果" }
        : msg.quality,
  };
}

export function settleFailedMessage(msg: Msg): Msg {
  const { answerId: _unusedAnswerId, ...rest } = msg;
  return {
    ...rest,
    status: "failed",
    trace:
      msg.trace?.status === "searching"
        ? { status: "failed", reason: "回答出错，未收到搜索结果" }
        : msg.trace,
    quality:
      msg.quality?.status === "checking"
        ? { status: "unavailable", reason: "回答出错，未收到核对结果" }
        : msg.quality,
  };
}

export function settleCompletedMessage(msg: Msg): Msg {
  const { retryAttachment: _unusedRetry, rawDraft: _unusedDraft, ...rest } = msg;
  return {
    ...rest,
    status: "complete",
    trace:
      msg.trace?.status === "searching"
        ? { status: "failed", reason: "连接结束，未收到搜索结果" }
        : msg.trace,
    quality:
      msg.quality?.status === "checking"
        ? { status: "unavailable", reason: "独立核对未完成，未收到核对结果" }
        : msg.quality,
  };
}

function sanitizeTraceVersions(raw: unknown): TraceVersions | undefined {
  if (!isPlainObject(raw)) return undefined;
  if (raw.status === "no-local-clone" || raw.status === "no-local-commit" || raw.status === "error") {
    return typeof raw.reason === "string" ? { status: raw.status, reason: raw.reason } : undefined;
  }
  if (raw.status === "found") {
    if (
      typeof raw.commit !== "string" ||
      !Array.isArray(raw.pins) ||
      !Array.isArray(raw.tags) ||
      typeof raw.moreTags !== "number" ||
      !Number.isFinite(raw.moreTags)
    ) {
      return undefined;
    }
    const pins: { ref: string; contains: boolean; sameNumberCommit?: string | undefined }[] = [];
    for (const pin of raw.pins) {
      if (!isPlainObject(pin) || typeof pin.ref !== "string" || typeof pin.contains !== "boolean") {
        continue;
      }
      pins.push({
        ref: pin.ref,
        contains: pin.contains,
        ...(typeof pin.sameNumberCommit === "string" ? { sameNumberCommit: pin.sameNumberCommit } : {}),
      });
    }
    const tags = raw.tags.filter((t): t is string => typeof t === "string");
    return { status: "found", commit: raw.commit, pins, tags, moreTags: raw.moreTags };
  }
  return undefined;
}

function sanitizeTraceCandidate(raw: unknown): TraceCandidate | undefined {
  if (!isPlainObject(raw)) return undefined;
  if (
    typeof raw.repo !== "string" ||
    typeof raw.number !== "number" ||
    !Number.isFinite(raw.number) ||
    (raw.kind !== "issue" && raw.kind !== "pr") ||
    typeof raw.url !== "string" ||
    typeof raw.title !== "string" ||
    typeof raw.state !== "string"
  ) {
    return undefined;
  }
  const out: TraceCandidate = {
    repo: raw.repo,
    number: raw.number,
    kind: raw.kind,
    url: raw.url,
    title: raw.title,
    state: raw.state,
  };
  const versions = sanitizeTraceVersions(raw.versions);
  if (versions) out.versions = versions;
  if (Array.isArray(raw.docs)) {
    const docs: NonNullable<TraceCandidate["docs"]> = [];
    for (const doc of raw.docs) {
      if (
        !isPlainObject(doc) ||
        typeof doc.url !== "string" ||
        typeof doc.version !== "string" ||
        !Array.isArray(doc.mappings)
      ) {
        continue;
      }
      const mappings: NonNullable<TraceCandidate["docs"]>[number]["mappings"] = [];
      for (const mp of doc.mappings) {
        if (!isPlainObject(mp) || typeof mp.matchesPinned !== "boolean") continue;
        mappings.push({
          matchesPinned: mp.matchesPinned,
          ...(typeof mp.pinnedRef === "string" ? { pinnedRef: mp.pinnedRef } : {}),
          ...(typeof mp.localPath === "string" ? { localPath: mp.localPath } : {}),
          ...(typeof mp.reason === "string" ? { reason: mp.reason } : {}),
        });
      }
      docs.push({
        url: doc.url,
        version: doc.version,
        ...(typeof doc.reason === "string" ? { reason: doc.reason } : {}),
        mappings,
      });
    }
    out.docs = docs;
  }
  if (Array.isArray(raw.linkedPrs)) {
    const linkedPrs: NonNullable<TraceCandidate["linkedPrs"]> = [];
    for (const lp of raw.linkedPrs) {
      if (
        !isPlainObject(lp) ||
        typeof lp.number !== "number" ||
        !Number.isFinite(lp.number) ||
        typeof lp.url !== "string" ||
        typeof lp.basis !== "string"
      ) {
        continue;
      }
      const lpVersions = sanitizeTraceVersions(lp.versions);
      if (!lpVersions) continue;
      linkedPrs.push({ number: lp.number, url: lp.url, basis: lp.basis, versions: lpVersions });
    }
    out.linkedPrs = linkedPrs;
  }
  return out;
}

const VALID_ROLES = new Set(["user", "agent"]);
const VALID_STATUSES = new Set(["pending", "complete", "interrupted", "failed"]);
const VALID_QUALITY_CLASSIFICATIONS = new Set([
  "covered",
  "answer-error",
  "missing-knowledge",
  "retrieval-miss",
  "outdated",
  "undetermined",
]);

function sanitizeRetryAttachment(raw: unknown): PendingChatAttachment | undefined {
  if (!isPlainObject(raw)) return undefined;
  if (
    typeof raw.title !== "string" ||
    typeof raw.summary !== "string" ||
    typeof raw.sanitizedBlock !== "string"
  ) {
    return undefined;
  }
  const out: PendingChatAttachment = {
    title: raw.title,
    summary: raw.summary,
    sanitizedBlock: raw.sanitizedBlock,
  };
  if (
    typeof raw.redactionCount === "number" &&
    Number.isFinite(raw.redactionCount) &&
    raw.redactionCount >= 0
  ) {
    out.redactionCount = raw.redactionCount;
  }
  if (typeof raw.suggestedQuestion === "string") {
    out.suggestedQuestion = raw.suggestedQuestion;
  }
  if (raw.analysis !== undefined) {
    const parsed = chatAnalysisRuntimeSchema.safeParse(raw.analysis);
    if (parsed.success) out.analysis = parsed.data;
  }
  return out;
}

function sanitizeModelView(raw: unknown): Msg["model"] {
  if (!isPlainObject(raw) || typeof raw.switched !== "boolean") return undefined;
  const switches: NonNullable<Msg["model"]>["switches"] = [];
  if (Array.isArray(raw.switches)) {
    for (const sw of raw.switches) {
      if (
        !isPlainObject(sw) ||
        typeof sw.event !== "string" ||
        typeof sw.from !== "string" ||
        typeof sw.to !== "string"
      ) {
        continue;
      }
      switches.push({
        event: sw.event,
        from: sw.from,
        to: sw.to,
        ...(typeof sw.reason === "string" ? { reason: sw.reason } : {}),
      });
    }
  }
  return {
    switched: raw.switched,
    switches,
    ...(typeof raw.provider === "string" && VALID_CHAT_PROVIDERS.has(raw.provider)
      ? { provider: raw.provider as ChatProvider }
      : {}),
    ...(typeof raw.requested === "string" ? { requested: raw.requested } : {}),
    ...(typeof raw.answeredBy === "string" ? { answeredBy: raw.answeredBy } : {}),
  };
}

function sanitizeQualityView(raw: unknown): AnswerQualityView | undefined {
  if (!isPlainObject(raw)) return undefined;
  if (raw.status === "checking") return { status: "checking" };
  if (raw.status === "unavailable") {
    return typeof raw.reason === "string" ? { status: "unavailable", reason: raw.reason } : undefined;
  }
  if (raw.status === "checked") {
    if (typeof raw.jobId !== "string" || typeof raw.revision !== "string" || !isPlainObject(raw.decision)) {
      return undefined;
    }
    const d = raw.decision;
    if (
      typeof d.classification !== "string" ||
      !VALID_QUALITY_CLASSIFICATIONS.has(d.classification) ||
      typeof d.reason !== "string" ||
      (d.satisfied !== null && typeof d.satisfied !== "boolean")
    ) {
      return undefined;
    }
    const evidence: AnswerQualityDecision["evidence"] = [];
    if (Array.isArray(d.evidence)) {
      for (const ev of d.evidence) {
        if (isPlainObject(ev) && typeof ev.pageId === "string" && typeof ev.quote === "string") {
          evidence.push({ pageId: ev.pageId, quote: ev.quote });
        }
      }
    }
    return {
      status: "checked",
      jobId: raw.jobId,
      revision: raw.revision,
      decision: {
        satisfied: d.satisfied,
        classification: d.classification as AnswerQualityDecision["classification"],
        reason: d.reason,
        answerQuote: typeof d.answerQuote === "string" ? d.answerQuote : "",
        evidence,
      },
    };
  }
  return undefined;
}

function sanitizeTraceView(raw: unknown): TraceView | undefined {
  if (!isPlainObject(raw)) return undefined;
  if (raw.status === "searching") return { status: "searching" };
  if (raw.status === "failed" || raw.status === "skipped") {
    return typeof raw.reason === "string" ? { status: raw.status, reason: raw.reason } : undefined;
  }
  if (raw.status === "done") {
    if (
      !isPlainObject(raw.scope) ||
      !Array.isArray(raw.scope.repos) ||
      typeof raw.scope.since !== "string" ||
      typeof raw.complete !== "boolean" ||
      !Array.isArray(raw.candidates)
    ) {
      return undefined;
    }
    const repos = raw.scope.repos.filter((r): r is string => typeof r === "string");
    const candidates: TraceCandidate[] = [];
    for (const c of raw.candidates) {
      const sanitized = sanitizeTraceCandidate(c);
      if (sanitized) candidates.push(sanitized);
    }
    return {
      status: "done",
      scope: { repos, since: raw.scope.since },
      complete: raw.complete,
      candidates,
    };
  }
  return undefined;
}

function validateHistoryRuntime(raw: unknown): ChatHistory {
  if (!isPlainObject(raw)) {
    throw new Error("无效的聊天记录格式");
  }
  if (raw.version !== 1 || !Array.isArray(raw.msgs) || typeof raw.input !== "string") {
    throw new Error("聊天记录缺少必需字段");
  }
  if (raw.sessionId !== undefined && typeof raw.sessionId !== "string") {
    throw new Error("聊天记录 sessionId 无效");
  }
  const msgs: Msg[] = raw.msgs.map((item) => {
    if (!isPlainObject(item)) {
      throw new Error("聊天消息格式无效");
    }
    if (
      typeof item.key !== "string" ||
      typeof item.role !== "string" ||
      !VALID_ROLES.has(item.role) ||
      typeof item.text !== "string"
    ) {
      throw new Error("聊天消息缺少 key/role/text");
    }
    if (item.status !== undefined && (typeof item.status !== "string" || !VALID_STATUSES.has(item.status))) {
      throw new Error("聊天消息 status 无效");
    }
    const out: Msg = {
      key: item.key,
      role: item.role as Msg["role"],
      text: item.text,
      ...(item.status !== undefined ? { status: item.status as Msg["status"] } : {}),
    };
    for (const strKey of [
      "citationReason",
      "answerId",
      "revision",
      "versionNotice",
      "toolNotice",
      "gapNotice",
      "rawDraft",
    ] as const) {
      if (typeof item[strKey] === "string") out[strKey] = item[strKey];
    }
    for (const boolKey of ["uncited", "uncovered", "online"] as const) {
      if (typeof item[boolKey] === "boolean") out[boolKey] = item[boolKey];
    }
    if (Array.isArray(item.reading)) {
      out.reading = item.reading.filter((entry): entry is string => typeof entry === "string");
    }
    if (Array.isArray(item.related)) {
      const validRelated = item.related.filter(
        (entry): entry is NonNullable<Msg["related"]>[number] =>
          isPlainObject(entry) &&
          typeof entry.id === "string" &&
          typeof entry.title === "string" &&
          typeof entry.href === "string" &&
          typeof entry.note === "string",
      );
      if (validRelated.length > 0) out.related = validRelated;
    }
    const retryAtt =
      item.retryAttachment !== undefined ? sanitizeRetryAttachment(item.retryAttachment) : undefined;
    if (retryAtt) out.retryAttachment = retryAtt;
    const model = item.model !== undefined ? sanitizeModelView(item.model) : undefined;
    if (model) out.model = model;
    const quality = item.quality !== undefined ? sanitizeQualityView(item.quality) : undefined;
    if (quality) out.quality = quality;
    const trace = item.trace !== undefined ? sanitizeTraceView(item.trace) : undefined;
    if (trace) out.trace = trace;
    return out;
  });
  return {
    version: 1,
    msgs,
    input: raw.input,
    ...(raw.sessionId !== undefined ? { sessionId: raw.sessionId } : {}),
  };
}

export function readChatHistory(storage: Pick<Storage, "getItem">): ChatHistory {
  const raw = storage.getItem(CHAT_HISTORY_KEY);
  const saved = raw ? validateHistoryRuntime(JSON.parse(raw)) : { version: 1 as const, msgs: [], input: "" };
  const interrupted = saved.msgs.some((msg) => msg.status === "pending");
  return {
    ...saved,
    sessionId: interrupted ? undefined : saved.sessionId,
    msgs: saved.msgs.map((msg) =>
      msg.status === "pending"
        ? interruptMessage(msg)
        : msg.status === "failed"
          ? settleFailedMessage(msg)
          : msg.status === "interrupted"
            ? interruptMessage(msg)
            : msg.quality?.status === "checking" || msg.trace?.status === "searching"
              ? settleCompletedMessage(msg)
              : msg,
    ),
  };
}

export function writeChatHistory(storage: Pick<Storage, "setItem">, value: ChatHistory) {
  storage.setItem(CHAT_HISTORY_KEY, JSON.stringify(value));
}
