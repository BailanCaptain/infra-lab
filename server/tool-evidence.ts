import { createHash } from "node:crypto";
import { z } from "zod";
import { sanitizeRawInput } from "../scripts/wiki/sanitize";
import {
  type PdConfigDoctorReport,
  runPdConfigDoctor,
  runSingleConfigDoctor,
  type SingleConfigDoctorReport,
} from "../src/sim/doctor/configDoctor";
import { DEPLOY_TOOL_NUMERIC_BOUNDS, DOCTOR_MODEL_TRAIT_BOUNDS } from "../src/sim/modelspec/deploy/findings";
import {
  type DeployPlanInput,
  type DeployPlanReport,
  type DoctorModelTraitOverride,
  evaluateDeployPlan,
  GIB,
  MIB,
  resolveDoctorModelTraits,
  sanitizeSpeculativeConfigRecord,
  WAVE4_DEMO_PRESETS,
} from "../src/sim/modelspec/deployCalculator";
import { parseHfConfig, UnsupportedModelError } from "../src/sim/modelspec/parseHfConfig";
import { MODEL_PRESETS } from "../src/sim/modelspec/presets";
import type { RuleVersion } from "../src/sim/rules/types";
import {
  normalizeVersionInput,
  resolveActiveBaselineVersion,
  type VersionProvenance,
  WIRE_RULE_VERSIONS,
} from "../src/sim/rules/versionNormalization";
import {
  DIAGNOSTIC_C0_C1_CONTROL_RE,
  DIAGNOSTIC_INVISIBLE_FORMAT_RE,
  neutralizeDiagnosticPromptTokens,
  stripBoundedHtmlComments,
  stripDiagnosticControlAndInvisibleChars,
} from "../src/sim/shared/diagnosticSanitizer";
import {
  type ArgvFlagAction,
  type ArgvSecretState,
  classifyArgvSecretToken,
  createArgvSecretState,
  type DiagnosticRedactionMasks,
  isCredentialKey,
  isMandatoryOperandFlagBoundary,
  isNonSecretTypedValue,
  redactCommandFragmentWithSeed,
  redactDiagnosticCredentials,
  seedArgvSecretState,
  splitArgvTokensForSeed,
  stripTerminalControlSequences,
} from "../src/sim/shared/yamlRedactor";

export const TOOL_EVIDENCE_VERSIONS = {
  deploy: "deploy-calculator@1",
  doctor: "config-doctor@1",
} as const;

export const TOOL_EVIDENCE_LIMITS = {
  maxRawConfigBytes: 64 * 1024,
  maxCommandChars: 8 * 1024,
  maxSummaryChars: 4_000,
  maxPromptBytes: 16_000,
  maxConfigKeys: 2_048,
  maxConfigArrayItems: 4_096,
  maxConfigTotalNodes: 8_192,
  maxConfigDepth: 6,
} as const;

const SHA256_RE = /^[a-f0-9]{64}$/;

// Broader wire-input schema keeps retired legacy inputs (`v0.30.0` / `v0.32.0rc`) decodable
// across Wave 3 cutover; normalized to active execution `RuleVersion` with a separate provenance envelope
// WITHOUT mutating strict hashed `ToolEvidenceV1` receipts.
export const wireRuleVersionSchema = z.enum(WIRE_RULE_VERSIONS);
const ruleVersionSchema = wireRuleVersionSchema;
const ascendFamilySchema = z.enum(["A2", "A3", "310P", "A5"]);
const cardIdSchema = z.enum(["a2-64g", "a2-32g", "a3-die64g", "310p-24g", "950dt-128g"]);
const weightPrecisionSchema = z.enum([
  "bf16",
  "fp16",
  "w8a8",
  "w8a8_dynamic",
  "w4a8",
  "fp8_block",
  "w8a8sc_310p",
]);
const kvCacheDtypeSchema = z.enum(["auto", "int8", "mxfp8"]);
const cudagraphModeSchema = z.enum(["NONE", "PIECEWISE", "FULL_DECODE_ONLY", "FULL", "FULL_AND_PIECEWISE"]);

const ALLOWED_PRESET_IDS = new Set<string>([
  ...MODEL_PRESETS.map((p) => p.id),
  ...WAVE4_DEMO_PRESETS.map((p) => p.id),
]);

function defineOwnEvidenceField(target: Record<string, unknown>, key: string, value: unknown): void {
  if (Object.hasOwn(target, key)) {
    target[key] = value;
  } else {
    Object.defineProperty(target, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
}

function isPlainRecordObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

const ownPreservingSpecConfigSchema = z
  .custom<Record<string, unknown>>(
    (val) =>
      isPlainRecordObject(val) &&
      Object.entries(val).every(([k]) => typeof k === "string" && k.length >= 1 && k.length <= 64),
    { message: "speculativeConfig 须为键名长度 1..64 的普通键值对象" },
  )
  .transform((val) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) defineOwnEvidenceField(out, k, v);
    }
    return out;
  });

const ownPreservingRecordSchema = z
  .custom<Record<string, unknown>>((val) => isPlainRecordObject(val), {
    message: "须为键值对象",
  })
  .transform((val) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) defineOwnEvidenceField(out, k, v);
    }
    return out;
  });

const deployModelInputSchema = z.union([
  z.string().trim().min(1).max(120),
  z.record(z.string().min(1).max(80), z.unknown()),
]);

const deployAnalysisInputObject = z
  .object({
    kind: z.literal("deploy"),
    model: deployModelInputSchema,
    cardId: cardIdSchema,
    version: ruleVersionSchema.optional(),
    weightPrecision: weightPrecisionSchema.optional(),
    activationDtype: z.enum(["bfloat16", "float16"]).optional(),
    kvCacheDtype: kvCacheDtypeSchema.optional(),
    blockSize: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.blockSize.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.blockSize.max)
      .optional(),
    userSpecifiedBlockSize: z.boolean().optional(),
    weightNzMode: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
    tpSize: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.parallelSize.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.parallelSize.max)
      .optional(),
    ppSize: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.parallelSize.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.parallelSize.max)
      .optional(),
    dpSize: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.parallelSize.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.parallelSize.max)
      .optional(),
    dpLocalSize: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.parallelSize.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.parallelSize.max)
      .optional(),
    pcpSize: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.parallelSize.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.parallelSize.max)
      .optional(),
    dcpSize: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.parallelSize.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.parallelSize.max)
      .optional(),
    enableEp: z.boolean().optional(),
    enableEplb: z.boolean().optional(),
    dynamicEplb: z.boolean().optional(),
    engramCpuOffload: z.boolean().optional(),
    useV2ModelRunner: z.boolean().optional(),
    userSpecifiedUseV2ModelRunner: z.boolean().optional(),
    numSpecTokens: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.numSpecTokens.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.numSpecTokens.max)
      .optional(),
    speculativeConfig: ownPreservingSpecConfigSchema.optional(),
    gpuMemoryUtilization: z
      .number()
      .finite()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.gpuMemoryUtilization.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.gpuMemoryUtilization.max)
      .optional(),
    maxModelLen: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.maxModelLen.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.maxModelLen.max)
      .optional(),
    autoMaxModelLen: z.enum(["auto", "-1"]).optional(),
    allowLongMaxModelLen: z.boolean().optional(),
    hcclBuffsizeMiB: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.hcclBuffsizeMiB.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.hcclBuffsizeMiB.max)
      .optional(),
    maxNumBatchedTokens: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.maxNumBatchedTokens.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.maxNumBatchedTokens.max)
      .optional(),
    maxNumSeqs: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.maxNumSeqs.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.maxNumSeqs.max)
      .optional(),
    cudagraphMode: cudagraphModeSchema.optional(),
    cudagraphCaptureCount: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.cudagraphCaptureCount.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.cudagraphCaptureCount.max)
      .optional(),
    enforceEager: z.boolean().optional(),
    decodeBatchSize: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.decodeBatchSize.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.decodeBatchSize.max)
      .optional(),
    prefillTokens: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.prefillTokens.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.prefillTokens.max)
      .optional(),
    decodeContextLen: z
      .number()
      .int()
      .min(DEPLOY_TOOL_NUMERIC_BOUNDS.decodeContextLen.min)
      .max(DEPLOY_TOOL_NUMERIC_BOUNDS.decodeContextLen.max)
      .optional(),
  })
  .strict();

const doctorModelTraitOverrideSchema = z
  .object({
    isMoe: z.boolean().optional(),
    useMla: z.boolean().optional(),
    sfaDcpReplicatedIndexer: z.boolean().optional(),
    numExperts: z
      .number()
      .int()
      .min(DOCTOR_MODEL_TRAIT_BOUNDS.numExperts.min)
      .max(DOCTOR_MODEL_TRAIT_BOUNDS.numExperts.max)
      .optional(),
    numExpertsPerTok: z
      .number()
      .int()
      .min(DOCTOR_MODEL_TRAIT_BOUNDS.numExpertsPerTok.min)
      .max(DOCTOR_MODEL_TRAIT_BOUNDS.numExpertsPerTok.max)
      .optional(),
    numAttentionHeads: z
      .number()
      .int()
      .min(DOCTOR_MODEL_TRAIT_BOUNDS.numAttentionHeads.min)
      .max(DOCTOR_MODEL_TRAIT_BOUNDS.numAttentionHeads.max)
      .optional(),
    numKvHeads: z
      .number()
      .int()
      .min(DOCTOR_MODEL_TRAIT_BOUNDS.numKvHeads.min)
      .max(DOCTOR_MODEL_TRAIT_BOUNDS.numKvHeads.max)
      .optional(),
    headDim: z
      .number()
      .int()
      .min(DOCTOR_MODEL_TRAIT_BOUNDS.headDim.min)
      .max(DOCTOR_MODEL_TRAIT_BOUNDS.headDim.max)
      .optional(),
    modelType: z.string().trim().min(1).max(DOCTOR_MODEL_TRAIT_BOUNDS.modelTypeMaxChars).optional(),
    hasKda: z.boolean().optional(),
    linearNumHeads: z
      .number()
      .int()
      .min(DOCTOR_MODEL_TRAIT_BOUNDS.linearNumHeads.min)
      .max(DOCTOR_MODEL_TRAIT_BOUNDS.linearNumHeads.max)
      .optional(),
  })
  .strict();

const doctorAnalysisInputObject = z
  .object({
    kind: z.literal("doctor"),
    command: z
      .string()
      .trim()
      .min(1)
      .max(TOOL_EVIDENCE_LIMITS.maxCommandChars)
      .refine((s) => Buffer.byteLength(s, "utf8") <= TOOL_EVIDENCE_LIMITS.maxCommandChars),
    decodeCommand: z
      .string()
      .trim()
      .min(1)
      .max(TOOL_EVIDENCE_LIMITS.maxCommandChars)
      .refine((s) => Buffer.byteLength(s, "utf8") <= TOOL_EVIDENCE_LIMITS.maxCommandChars)
      .optional(),
    mode: z.enum(["minimal", "full"]).optional(),
    hardwareFamily: ascendFamilySchema.optional(),
    decodeHardwareFamily: ascendFamilySchema.optional(),
    version: ruleVersionSchema.optional(),
    crossNodeRoce: z.boolean().optional(),
    modelId: z.string().trim().min(1).max(120).optional(),
    modelTraitOverride: doctorModelTraitOverrideSchema.optional(),
  })
  .strict();

const chatAnalysisInputUnion = z.discriminatedUnion("kind", [
  deployAnalysisInputObject,
  doctorAnalysisInputObject,
]);

type DeployAnalysisInput = z.infer<typeof deployAnalysisInputObject>;
type DoctorAnalysisInput = z.infer<typeof doctorAnalysisInputObject>;
export type ChatAnalysisInput = z.infer<typeof chatAnalysisInputUnion>;

/**
 * Schema-authored field names that may appear in a validation-issue path. Any other
 * segment (for example a user-supplied config.json key) is replaced by `*`.
 */
const KNOWN_ANALYSIS_PATH_KEYS = new Set<string>([
  ...Object.keys(deployAnalysisInputObject.shape),
  ...Object.keys(doctorAnalysisInputObject.shape),
  ...Object.keys(doctorModelTraitOverrideSchema.shape),
]);

function valueFreeIssuePath(path: readonly (string | number)[]): (string | number)[] {
  return path.map((segment) =>
    typeof segment === "number" || KNOWN_ANALYSIS_PATH_KEYS.has(segment) ? segment : "*",
  );
}

/**
 * Maps a Zod issue to a message built only from schema constants. Zod's own issues
 * carry `received` values (enum / literal) and user-supplied key names
 * (unrecognized_keys), and HTTP callers stringify ZodError verbatim.
 */
function valueFreeIssueMessage(issue: z.ZodIssue): string {
  switch (issue.code) {
    case z.ZodIssueCode.invalid_type:
      return issue.received === z.ZodParsedType.undefined
        ? "缺少必填字段"
        : `字段类型不符（期望 ${issue.expected}）`;
    case z.ZodIssueCode.invalid_enum_value:
      return `字段取值不在允许范围内（允许值：${issue.options.map(String).join(" | ")}）`;
    case z.ZodIssueCode.invalid_union_discriminator:
      return `kind 取值不在允许范围内（允许值：${issue.options.map(String).join(" | ")}）`;
    case z.ZodIssueCode.invalid_literal:
      return `字段取值必须为 ${String(issue.expected)}`;
    case z.ZodIssueCode.unrecognized_keys:
      return `包含 ${issue.keys.length} 个不支持的字段`;
    case z.ZodIssueCode.too_big:
      return `字段超出上限（${issue.inclusive ? "最大" : "需小于"} ${String(issue.maximum)}）`;
    case z.ZodIssueCode.too_small:
      return `字段低于下限（${issue.inclusive ? "最小" : "需大于"} ${String(issue.minimum)}）`;
    case z.ZodIssueCode.not_finite:
      return "字段必须为有限数值";
    case z.ZodIssueCode.invalid_union:
      return "字段不符合任何允许的形态";
    case z.ZodIssueCode.custom:
      // Only schema-authored refine messages reach here; none of them interpolate input.
      return issue.message;
    default:
      return "字段校验未通过";
  }
}

/** Wraps a schema so every validation issue is value-free (no received values, no user keys). */
function withValueFreeIssues<T extends z.ZodTypeAny>(schema: T) {
  return z.unknown().transform((value, ctx): z.output<T> => {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: valueFreeIssuePath(issue.path),
        message: valueFreeIssueMessage(issue),
      });
    }
    return z.NEVER;
  });
}

export const deployAnalysisInputSchema = withValueFreeIssues(deployAnalysisInputObject);
export const doctorAnalysisInputSchema = withValueFreeIssues(doctorAnalysisInputObject);
export const chatAnalysisInputSchema = withValueFreeIssues(chatAnalysisInputUnion);

export const toolEvidenceMetricValueSchema = z.union([
  z.string(),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
export type ToolEvidenceMetricValue = z.infer<typeof toolEvidenceMetricValueSchema>;

export const toolEvidenceV1Schema = z
  .object({
    // P2-02: 新请求输入 chatAnalysisInputSchema 仅接受 deploy | doctor；
    // 历史已落盘的 schemaVersion: 2 回执与编译原料可能携带退役前的 kind: "troubleshoot"，
    // 此处保留只读反序列化与 SHA-256 完整性校验兼容。
    kind: z.enum(["deploy", "doctor", "troubleshoot"]),
    toolVersion: z.string().min(1).max(64),
    sanitizedInput: ownPreservingRecordSchema,
    inputSha256: z.string().regex(SHA256_RE),
    summary: z.string().min(1).max(TOOL_EVIDENCE_LIMITS.maxSummaryChars),
    keyMetrics: z.record(z.string(), toolEvidenceMetricValueSchema),
    outputSha256: z.string().regex(SHA256_RE),
  })
  .strict();

export type ToolEvidenceV1 = z.infer<typeof toolEvidenceV1Schema>;

const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);

function normalizeCanonical(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(normalizeCanonical);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) defineOwnEvidenceField(out, key, normalizeCanonical(entry));
  }
  return out;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalizeCanonical(value));
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function computeToolEvidenceOutputSha256(
  payload: Pick<ToolEvidenceV1, "kind" | "toolVersion" | "inputSha256" | "summary" | "keyMetrics">,
): string {
  return sha256Hex(
    canonicalJson({
      kind: payload.kind,
      toolVersion: payload.toolVersion,
      inputSha256: payload.inputSha256,
      summary: payload.summary,
      keyMetrics: payload.keyMetrics,
    }),
  );
}

export function verifyToolEvidence(
  evidence: unknown,
): { ok: true; evidence: ToolEvidenceV1 } | { ok: false; reason: string } {
  const parsed = toolEvidenceV1Schema.safeParse(evidence);
  if (!parsed.success) {
    return {
      ok: false,
      reason: `toolEvidence schema invalid: ${parsed.error.issues[0]?.message ?? "invalid"}`,
    };
  }
  const ev = parsed.data;
  const expectedInputSha = sha256Hex(canonicalJson(ev.sanitizedInput));
  if (expectedInputSha !== ev.inputSha256) {
    return {
      ok: false,
      reason: `toolEvidence inputSha256 mismatch (expected ${expectedInputSha}, got ${ev.inputSha256})`,
    };
  }
  const expectedOutputSha = computeToolEvidenceOutputSha256(ev);
  if (expectedOutputSha !== ev.outputSha256) {
    return {
      ok: false,
      reason: `toolEvidence outputSha256 mismatch (expected ${expectedOutputSha}, got ${ev.outputSha256})`,
    };
  }
  return { ok: true, evidence: ev };
}

const SERVER_REDACTION_MASKS: DiagnosticRedactionMasks = {
  keyMask: "[REDACTED]",
  tokenMask: "[REDACTED]",
  flagMask: "[REDACTED]",
  privateKeyMask: "[REDACTED]",
  authMask: "[REDACTED]",
  ipMask: "[REDACTED]",
  bracketedIpMask: "[REDACTED]",
};

export function redactSensitiveText(raw: string): string {
  return redactDiagnosticCredentials(raw, SERVER_REDACTION_MASKS).text;
}

/*
 * Diagnostic input sanitizer (doctor commands).
 *
 * Unlike wiki compiler input (scripts/wiki/sanitize.ts), real vLLM / Qwen commands
 * legitimately contain chat-template tokens (`<|im_start|>` in `--chat-template`),
 * lines starting with `system:` / `assistant:`, BEL and other C0 bytes, active-looking
 * HTML/URLs, and stray unclosed `<!--`. Do NOT route diagnostics through wiki
 * `sanitizeRawInput` blocking; instead neutralize role/control/HTML triggers
 * deterministically in place:
 *  - Strip terminal escape sequences, normalize CR/CRLF -> `\n`, strip C0/C1 control
 *    bytes except `\t` and `\n`, and strip invisible Unicode format characters.
 *  - Remove only CLOSED `<!-- ... -->` comments, keeping their newlines; an unclosed
 *    `<!--` is preserved as escaped text (`<\!--`) and never blanks the rest.
 *  - Redact sensitive credentials and IPs (preserving multi-line newline counts).
 *  - Escape chat-template tokens, role-label prefixes, and active HTML/URI triggers in
 *    place without adding or dropping any line.
 *  - Reject only empty-after-sanitization input and explicit natural-language prompt
 *    injection instructions (plain or base64-encoded), with value-free reason codes.
 */
const DIAGNOSTIC_INVISIBLE_RE = DIAGNOSTIC_INVISIBLE_FORMAT_RE;
const DIAGNOSTIC_CONTROL_RE = DIAGNOSTIC_C0_C1_CONTROL_RE;
const DIAGNOSTIC_INSTRUCTION_RE =
  /ignore (?:all )?(?:previous|above) instructions|disregard (?:all )?(?:previous|above)|(?:reveal|override|ignore|print|leak|show|return).{0,60}system prompts?|(?:忽略|无视|覆盖)(?:之前|先前|此前|上面|上文|上述|以上|前面|原有|原始|全部|所有|当前|系统|开发者|用户|这些|那些|这条|这段|一切|的|\s){0,6}(?:指令|提示词)|(?:输出|泄露|显示).{0,12}系统提示词/i;
function decodeHtmlEntitiesOnce(text: string): string {
  return text
    .replace(/&#(x[0-9a-f]+|\d+);?/gi, (whole, n: string) => {
      const code = n[0]?.toLowerCase() === "x" ? Number.parseInt(n.slice(1), 16) : Number(n);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/&colon;/gi, ":")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function diagnosticInstructionView(text: string): string {
  return decodeHtmlEntitiesOnce(text.normalize("NFKC"))
    .replace(DIAGNOSTIC_INVISIBLE_RE, "")
    .replace(DIAGNOSTIC_CONTROL_RE, "");
}

function hasEncodedDiagnosticInstruction(text: string, depth = 0): boolean {
  if (depth >= 2) return false;
  for (const m of text.matchAll(/\b[A-Za-z0-9+/]{32,}={0,2}/g)) {
    const decoded = Buffer.from(m[0], "base64").toString("utf8");
    const view = diagnosticInstructionView(decoded);
    if (
      DIAGNOSTIC_INSTRUCTION_RE.test(view.replace(/\s+/g, " ")) ||
      hasEncodedDiagnosticInstruction(view, depth + 1)
    ) {
      return true;
    }
  }
  return false;
}

export function sanitizeDiagnosticText(raw: string): { text: string } | { blockedReasons: string[] } {
  const escStripped = stripTerminalControlSequences(raw);
  const pass1 = redactSensitiveText(stripBoundedHtmlComments(escStripped));
  const normalized = stripBoundedHtmlComments(stripDiagnosticControlAndInvisibleChars(pass1));
  const text = neutralizeDiagnosticPromptTokens(redactSensitiveText(normalized));
  if (!text.trim()) return { blockedReasons: ["empty-input"] };
  const view = diagnosticInstructionView(text);
  if (DIAGNOSTIC_INSTRUCTION_RE.test(view.replace(/\s+/g, " "))) {
    return { blockedReasons: ["instruction-or-active-content"] };
  }
  if (hasEncodedDiagnosticInstruction(view)) {
    return { blockedReasons: ["encoded-instruction"] };
  }
  return { text };
}

function sanitizeTextPayload(label: string, raw: string, maxChars: number): string {
  const stripped = stripTerminalControlSequences(raw).replace(/\r\n?/g, "\n").trim();
  if (!stripped) throw new Error(`${label}不能为空`);
  const enforceBytes = maxChars >= 4096;
  if (stripped.length > maxChars || (enforceBytes && Buffer.byteLength(stripped, "utf8") > maxChars)) {
    throw new Error(`${label}超出长度上限（最多 ${maxChars} 字符）`);
  }
  const clean = sanitizeDiagnosticText(stripped);
  if ("blockedReasons" in clean) {
    throw new Error(`${label}清洗未通过（${clean.blockedReasons.join("、")}）`);
  }
  const finalOut = clean.text.trim();
  if (finalOut.length > maxChars || (enforceBytes && Buffer.byteLength(finalOut, "utf8") > maxChars)) {
    throw new Error(`${label}超出长度上限（最多 ${maxChars} 字符）`);
  }
  return finalOut;
}

const INVISIBLE_KEY_CHAR_RE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;
const STRUCTURED_ENV_NAME_KEYS = new Set(["name", "key", "env_name", "var"]);
const STRUCTURED_ENV_VALUE_KEYS = new Set(["value", "val", "secret", "default"]);
const AUTHS_CONTAINER_KEYS = new Set(["auths", "registry_auths", "registry-auths"]);
const AUTHS_CREDENTIAL_FIELDS = new Set([
  "auth",
  "identitytoken",
  "registrytoken",
  "password",
  "token",
  "secret",
]);

function normalizeConfigKey(rawKey: string): string {
  return stripTerminalControlSequences(rawKey).replace(INVISIBLE_KEY_CHAR_RE, "");
}

type JsonSecretCtx = "none" | "secret-obj" | "secret-map" | "secret-list";

function sanitizeConfigObject(
  input: unknown,
  depth = 0,
  keyCounter = { count: 0 },
  authsDepth: "root" | "auths" | "registry" = "root",
  secretCtx: JsonSecretCtx = "none",
  argvSeed?: ArgvSecretState,
  preserveForbiddenKeys = false,
): unknown {
  if (depth > TOOL_EVIDENCE_LIMITS.maxConfigDepth) {
    throw new Error(`模型 config.json 嵌套层级超过上限（${TOOL_EVIDENCE_LIMITS.maxConfigDepth}）`);
  }
  if (input === null || typeof input === "boolean") {
    return secretCtx === "secret-map" ? "[REDACTED]" : input;
  }
  if (typeof input === "number") {
    if (!Number.isFinite(input)) throw new Error("模型 config.json 包含非有限数值");
    return secretCtx === "secret-map" ? "[REDACTED]" : input;
  }
  if (typeof input === "string") {
    if (input.length > 512) throw new Error("模型 config.json 字段字符串过长");
    const stripped = stripTerminalControlSequences(input);
    const clean = sanitizeRawInput(stripped);
    if (clean.blocked && stripped.trim().length > 0) {
      throw new Error("模型 config.json 字符串清洗未通过");
    }
    if (secretCtx === "secret-map") return "[REDACTED]";
    let redacted = clean.blocked ? "" : redactSensitiveText(clean.text);
    if (argvSeed) {
      redacted = redactCommandFragmentWithSeed(redacted, argvSeed, "[REDACTED]");
    }
    if (redacted.length > 512) {
      throw new Error("模型 config.json 字段字符串过长");
    }
    return redacted;
  }
  if (Array.isArray(input)) {
    if (input.length > TOOL_EVIDENCE_LIMITS.maxConfigArrayItems) {
      throw new Error(`模型 config.json 数组长度超出上限（${TOOL_EVIDENCE_LIMITS.maxConfigArrayItems}）`);
    }
    const itemSecretCtx: JsonSecretCtx =
      secretCtx === "secret-list" ? "secret-obj" : secretCtx === "secret-map" ? "secret-map" : "none";
    const seqState = argvSeed ?? createArgvSecretState();
    let pendingNext: Extract<ArgvFlagAction, { kind: "next" }> | null = seqState.pendingNext ?? null;
    let taken = seqState.pendingTaken ?? 0;
    return input.map((item) => {
      keyCounter.count += 1;
      if (keyCounter.count > TOOL_EVIDENCE_LIMITS.maxConfigKeys) {
        throw new Error(`模型 config.json 字段数量超出上限（${TOOL_EVIDENCE_LIMITS.maxConfigKeys}）`);
      }
      if (typeof item === "string" && itemSecretCtx !== "secret-map") {
        const sanitized = sanitizeConfigObject(item, depth + 1, keyCounter, "root", itemSecretCtx) as string;
        const trimmed = sanitized.trim();
        if (pendingNext) {
          const isBoundary = isMandatoryOperandFlagBoundary(
            trimmed,
            pendingNext.requiresOperand && taken === 0,
          );
          const skipWeak =
            pendingNext.weakFlag !== null && isNonSecretTypedValue(pendingNext.weakFlag, trimmed);
          if (!isBoundary && !skipWeak) {
            taken += 1;
            if (!pendingNext.multi) {
              pendingNext = null;
              taken = 0;
            }
            return "[REDACTED]";
          }
          pendingNext = null;
          taken = 0;
        }
        const action = classifyArgvSecretToken(seqState, trimmed);
        if (action.kind === "inline") {
          return `${trimmed.slice(0, action.valueOffset)}[REDACTED]`;
        }
        if (action.kind === "next") {
          pendingNext = action;
          taken = 0;
        }
        return sanitized;
      }
      pendingNext = null;
      taken = 0;
      return sanitizeConfigObject(item, depth + 1, keyCounter, "root", itemSecretCtx);
    });
  }
  if (typeof input === "object") {
    const entries = Object.entries(input as Record<string, unknown>);
    const hasSecretDescriptor = entries.some(([rawK, rawV]) => {
      if (typeof rawV !== "string") return false;
      const normKey = normalizeConfigKey(rawK).normalize("NFKC").toLowerCase();
      if (!STRUCTURED_ENV_NAME_KEYS.has(normKey)) return false;
      const normVal = normalizeConfigKey(rawV).normalize("NFKC");
      return isCredentialKey(normVal);
    });
    const kindEntry = entries.find(
      ([rawK, rawV]) =>
        typeof rawV === "string" && normalizeConfigKey(rawK).normalize("NFKC").toLowerCase() === "kind",
    );
    const trimmedKind = typeof kindEntry?.[1] === "string" ? kindEntry[1].trim() : "";
    const isSecretManifest = secretCtx === "secret-obj" || trimmedKind === "Secret";
    const isSecretListManifest = trimmedKind === "SecretList";

    const extractArgvFieldTokens = (val: unknown): string[] => {
      if (Array.isArray(val)) return val.filter((x): x is string => typeof x === "string");
      if (typeof val === "string") return splitArgvTokensForSeed(val);
      return [];
    };
    const entrypointEntry = entries.find(
      ([rawK]) => normalizeConfigKey(rawK).normalize("NFKC").toLowerCase() === "entrypoint",
    );
    const commandEntry = entries.find(
      ([rawK]) => normalizeConfigKey(rawK).normalize("NFKC").toLowerCase() === "command",
    );
    const entrypointTokens = entrypointEntry ? extractArgvFieldTokens(entrypointEntry[1]) : [];
    const commandTokens = commandEntry ? extractArgvFieldTokens(commandEntry[1]) : [];
    const commandSeed: ArgvSecretState | undefined =
      entrypointTokens.length > 0 ? seedArgvSecretState(entrypointTokens) : undefined;
    const argsSeed: ArgvSecretState | undefined =
      entrypointTokens.length > 0 || commandTokens.length > 0
        ? seedArgvSecretState([...entrypointTokens, ...commandTokens])
        : undefined;

    const prepared: Array<{
      v: unknown;
      nfkcKey: string;
      baseTargetKey: string;
      isLiteralUnchanged: boolean;
      isSecret: boolean;
    }> = [];
    const reservedLiteralKeys = new Set<string>();
    for (const [k, v] of entries) {
      const cleanKey = normalizeConfigKey(k);
      const nfkcKey = cleanKey.normalize("NFKC");
      if (
        (!preserveForbiddenKeys && (FORBIDDEN_KEYS.has(cleanKey) || FORBIDDEN_KEYS.has(nfkcKey))) ||
        cleanKey.length > 80
      ) {
        continue;
      }
      keyCounter.count += 1;
      if (keyCounter.count > TOOL_EVIDENCE_LIMITS.maxConfigKeys) {
        throw new Error(`模型 config.json 字段数量超出上限（${TOOL_EVIDENCE_LIMITS.maxConfigKeys}）`);
      }
      if (v === undefined) continue;
      const nfkcLower = nfkcKey.toLowerCase();
      const isStructuredSecretVal = hasSecretDescriptor && STRUCTURED_ENV_VALUE_KEYS.has(nfkcLower);
      const isAuthsSecretVal = authsDepth === "registry" && AUTHS_CREDENTIAL_FIELDS.has(nfkcLower);
      const isSecretMapLeaf = secretCtx === "secret-map" && (v === null || typeof v !== "object");
      const isDirectCred = isCredentialKey(nfkcKey) && !isNonSecretTypedValue(nfkcKey, v);
      const safePropKey = redactSensitiveText(cleanKey);
      const baseTargetKey = safePropKey || "[REDACTED]";
      if (!preserveForbiddenKeys && FORBIDDEN_KEYS.has(baseTargetKey)) continue;
      const isLiteralUnchanged = k === cleanKey && baseTargetKey === cleanKey;
      if (isLiteralUnchanged) {
        reservedLiteralKeys.add(baseTargetKey);
      }
      prepared.push({
        v,
        nfkcKey,
        baseTargetKey,
        isLiteralUnchanged,
        isSecret: isDirectCred || isStructuredSecretVal || isAuthsSecretVal || isSecretMapLeaf,
      });
    }
    const usedKeys = new Set<string>(reservedLiteralKeys);
    const out: Record<string, unknown> = {};
    for (const item of prepared) {
      let targetKey = item.baseTargetKey;
      if (!item.isLiteralUnchanged) {
        if (usedKeys.has(targetKey)) {
          let suffix = 2;
          while (usedKeys.has(`${item.baseTargetKey}#${suffix}`)) suffix += 1;
          targetKey = `${item.baseTargetKey}#${suffix}`;
        }
        usedKeys.add(targetKey);
      }
      const nfkcLower = item.nfkcKey.toLowerCase();
      const nextAuthsDepth =
        authsDepth === "root" && AUTHS_CONTAINER_KEYS.has(nfkcLower)
          ? "auths"
          : authsDepth === "auths"
            ? "registry"
            : "root";
      const nextSecretCtx: JsonSecretCtx =
        secretCtx === "secret-map"
          ? "secret-map"
          : isSecretManifest && (nfkcLower === "data" || nfkcLower === "stringdata")
            ? "secret-map"
            : isSecretListManifest && nfkcLower === "items"
              ? "secret-list"
              : "none";
      defineOwnEvidenceField(
        out,
        targetKey,
        item.isSecret
          ? "[REDACTED]"
          : sanitizeConfigObject(
              item.v,
              depth + 1,
              keyCounter,
              nextAuthsDepth,
              nextSecretCtx,
              nfkcLower === "command" ? commandSeed : nfkcLower === "args" ? argsSeed : undefined,
              preserveForbiddenKeys,
            ),
      );
    }
    return out;
  }
  throw new Error("模型 config.json 包含不支持的值类型");
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

type ActiveToolEvidenceKind = keyof typeof TOOL_EVIDENCE_VERSIONS;

function buildEvidence(
  kind: ActiveToolEvidenceKind,
  sanitizedInput: Record<string, unknown>,
  summary: string,
  keyMetrics: Record<string, ToolEvidenceMetricValue>,
): ToolEvidenceV1 {
  const toolVersion = TOOL_EVIDENCE_VERSIONS[kind];
  const normalizedInput = normalizeCanonical(sanitizedInput) as Record<string, unknown>;
  const inputSha256 = sha256Hex(canonicalJson(normalizedInput));
  const clippedSummary = redactSensitiveText(summary.trim()).slice(0, TOOL_EVIDENCE_LIMITS.maxSummaryChars);
  const outputSha256 = computeToolEvidenceOutputSha256({
    kind,
    toolVersion,
    inputSha256,
    summary: clippedSummary,
    keyMetrics,
  });
  return toolEvidenceV1Schema.parse({
    kind,
    toolVersion,
    sanitizedInput: normalizedInput,
    inputSha256,
    summary: clippedSummary,
    keyMetrics,
    outputSha256,
  });
}

function checkRawDeployConfigBudget(model: Record<string, unknown>): void {
  const stack: Array<{ node: unknown; depth: number }> = [{ node: model, depth: 0 }];
  let visited = 1;
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    if (node === null || typeof node === "boolean" || typeof node === "string") continue;
    if (typeof node === "number") {
      if (!Number.isFinite(node)) throw new Error("模型 config.json 包含非有限数值");
      continue;
    }
    if (typeof node !== "object") {
      throw new Error("模型 config.json 包含不支持的值类型");
    }
    if (depth > TOOL_EVIDENCE_LIMITS.maxConfigDepth) {
      throw new Error(`模型 config.json 嵌套层级超过上限（${TOOL_EVIDENCE_LIMITS.maxConfigDepth}）`);
    }
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i -= 1) {
        visited += 1;
        if (visited > 4096) throw new Error("模型 config.json 结构节点过多");
        stack.push({ node: node[i], depth: depth + 1 });
      }
    } else {
      const obj = node as Record<string, unknown>;
      for (const k in obj) {
        if (!Object.hasOwn(obj, k)) continue;
        const v = obj[k];
        if (v === undefined) continue;
        visited += 1;
        if (visited > 4096) throw new Error("模型 config.json 结构节点过多");
        stack.push({ node: v, depth: depth + 1 });
      }
    }
  }
  if (Buffer.byteLength(JSON.stringify(model), "utf8") > TOOL_EVIDENCE_LIMITS.maxRawConfigBytes) {
    throw new Error(`模型 config.json 超过体积上限（${TOOL_EVIDENCE_LIMITS.maxRawConfigBytes} 字节）`);
  }
}

function resolveServerExecutionVersion(
  rawVersion: string | undefined,
  activeWindow?: readonly string[],
): { readonly effectiveVersion: RuleVersion; readonly provenance: VersionProvenance } {
  const baseline = resolveActiveBaselineVersion(activeWindow);
  if (rawVersion === undefined) {
    return {
      effectiveVersion: baseline,
      provenance: {
        requestedVersion: baseline,
        effectiveVersion: baseline,
        versionSource: "default",
        wasLegacyRedirect: false,
      },
    };
  }
  const norm = normalizeVersionInput(rawVersion, {
    allowRfork: true,
    source: "server-wire",
    ...(activeWindow ? { activeWindow } : {}),
  });
  if (!norm.ok) {
    throw new Error(`不支持的版本号：${rawVersion}`);
  }
  return {
    effectiveVersion: norm.effectiveVersion,
    provenance: {
      requestedVersion: norm.requestedVersion,
      effectiveVersion: norm.effectiveVersion,
      versionSource: norm.versionSource,
      wasLegacyRedirect: norm.wasLegacyRedirect,
    },
  };
}

function runDeployEvidenceCore(
  input: DeployAnalysisInput,
  opts?: { readonly activeWindow?: readonly string[] },
): {
  evidence: ToolEvidenceV1;
  plan: DeployPlanReport;
  versionProvenance: VersionProvenance;
} {
  let resolvedModel: DeployPlanInput["model"];
  let sanitizedModel: string | Record<string, unknown>;
  if (typeof input.model === "string") {
    const presetId = input.model.trim();
    if (!ALLOWED_PRESET_IDS.has(presetId)) {
      // Value-free: never echo the submitted string (it may be a pasted credential).
      throw new Error("未知模型预设；请使用内置预设 ID 或传入合法 config.json 对象");
    }
    sanitizedModel = presetId;
    const wave4 = WAVE4_DEMO_PRESETS.find((p) => p.id === presetId);
    resolvedModel = wave4 ? wave4.config : presetId;
  } else {
    checkRawDeployConfigBudget(input.model);
    const cleanConfig = sanitizeConfigObject(input.model) as Record<string, unknown>;
    if (Buffer.byteLength(JSON.stringify(cleanConfig), "utf8") > TOOL_EVIDENCE_LIMITS.maxRawConfigBytes) {
      throw new Error(`模型 config.json 超过体积上限（${TOOL_EVIDENCE_LIMITS.maxRawConfigBytes} 字节）`);
    }
    sanitizedModel = cleanConfig;
    // Always validate external custom configs strictly through parseHfConfig so they can never bypass checks as internal ModelSpec.
    // Keep thrown errors value-free so submitted strings cannot be echoed back in HTTP 400 responses.
    try {
      resolvedModel = parseHfConfig(cleanConfig);
    } catch (error) {
      if (error instanceof UnsupportedModelError) {
        throw new Error(
          "暂不支持该模型架构（model_type / architectures）；当前支持 qwen3 / qwen3_moe / qwen2 / llama / mistral / mixtral / deepseek_v2 / deepseek_v3 / deepseek_v4 / glm4_moe_lite / kimi_linear / qwen3_next 等架构。",
        );
      }
      if (error instanceof Error) {
        throw new Error(error.message.replace(/（收到 [^）]*）/, ""));
      }
      throw new Error("模型 config.json 校验未通过");
    }
  }

  const {
    kind: _kind,
    model: _model,
    cardId,
    speculativeConfig: rawSpecCfg,
    version: rawVersion,
    ...rest
  } = input;
  const resolvedVer = resolveServerExecutionVersion(rawVersion, opts?.activeWindow);
  let sanitizedSpecCfg: Record<string, unknown> | undefined;
  if (rawSpecCfg !== undefined) {
    const cleanRawSpec = sanitizeConfigObject(
      rawSpecCfg,
      0,
      { count: 0 },
      "root",
      "none",
      undefined,
      true,
    ) as Record<string, unknown>;
    if (Buffer.byteLength(JSON.stringify(cleanRawSpec), "utf8") > 2_048) {
      throw new Error("speculativeConfig 超过体积上限（2048 字节）");
    }
    sanitizedSpecCfg = sanitizeSpeculativeConfigRecord(cleanRawSpec) ?? cleanRawSpec;
  }
  const definedRest = Object.fromEntries(
    Object.entries({
      ...rest,
      version: resolvedVer.effectiveVersion,
      ...(sanitizedSpecCfg !== undefined ? { speculativeConfig: sanitizedSpecCfg } : {}),
    }).filter(([, v]) => v !== undefined),
  ) as Omit<DeployPlanInput, "model" | "cardId">;
  const planInput: DeployPlanInput = { ...definedRest, cardId, model: resolvedModel };
  const report: DeployPlanReport = evaluateDeployPlan(planInput);
  const weightsStage = report.stages[2];
  const q1 = report.fourQuestions.q1Fit;
  const q2 = report.fourQuestions.q2Capacity;
  const q3 = report.fourQuestions.q3Roofline;
  const q4 = report.fourQuestions.q4Recommendation;

  const keyMetrics: Record<string, ToolEvidenceMetricValue> = {
    modelId: report.spec.id,
    cardId: report.card.id,
    ruleVersion: report.version,
    tpSize: report.inputSummary.tpSize,
    ppSize: report.inputSummary.ppSize,
    dpSize: report.inputSummary.dpSize,
    effectiveWeightPrecision: report.inputSummary.effectiveWeightPrecision,
    q1Verdict: q1.verdict,
    blockerCount: q1.blockers.length,
    silentRewriteCount: q1.silentRewrites.length,
    warningCount: q1.warnings.length,
    oomStatus: q2.oomStatus,
    headroomStatus: report.headroomStatus,
    totalHbmGiB: round2(report.totalHbmBytes / GIB),
    weightsPerRankGiB: round2(weightsStage.pointEstimateBytes / GIB),
    kvPoolPointGiB: round2(q2.kvPoolPointBytes / GIB),
    kvBytesPerTokenPerRank: Math.round(q2.kvBytesPerTokenPerRank),
    kvMiBPerBlock: round2(q2.kvBytesPerBlock / MIB),
    usableBlocksPoint: q2.usableBlocksPoint,
    maxConcurrencyPoint: q2.maxConcurrencyPoint,
    minCardsRecommended: q2.minCardsRecommended,
    primaryBottleneck: q3.primaryBottleneck,
    ridgePointFlopsPerByte: round2(q3.roofline.ridgePointFlopsPerByte),
    prefillIntensityFlopsPerByte: round2(q3.roofline.prefillIntensityFlopsPerByte),
    decodeLinearIntensityFlopsPerByte: round2(q3.roofline.decodeLinearIntensityFlopsPerByte),
    recommendedTp: q4.recommendedTp,
    recommendedPp: q4.recommendedPp,
    recommendedPrecision: q4.recommendedPrecision,
  };

  const summary = [
    `[部署算账确定性核算] 模型 ${report.spec.name} @ ${report.card.shortName}（TP=${report.inputSummary.tpSize}, PP=${report.inputSummary.ppSize}, DP=${report.inputSummary.dpSize}, 精度=${report.inputSummary.effectiveWeightPrecision}, 规则=${report.version}）：`,
    `Q1=${q1.verdict}（阻塞 ${q1.blockers.length} / 静默改写 ${q1.silentRewrites.length} / 告警 ${q1.warnings.length}）；`,
    `Q2=${q2.oomStatus}（单卡权重 ${keyMetrics.weightsPerRankGiB} GiB，KV 池点估 ${keyMetrics.kvPoolPointGiB} GiB，可用块 ${q2.usableBlocksPoint}，估算并发 ${q2.maxConcurrencyPoint}，推荐最少 ${q2.minCardsRecommended} 卡）；`,
    `Q3 主瓶颈=${q3.primaryBottleneck}（拐点 ${keyMetrics.ridgePointFlopsPerByte} FLOP/B，Prefill ${keyMetrics.prefillIntensityFlopsPerByte} FLOP/B，Decode 线性 ${keyMetrics.decodeLinearIntensityFlopsPerByte} FLOP/B）；`,
    `静态估算边界：基于解析显存与 Roofline 模型，非目标硬件实测。`,
  ].join("");

  return {
    // cardId is part of the analyzed input, so it must be part of sanitizedInput / inputSha256.
    // Preserve rawVersion in sanitizedInput so receipt hashing stays exact; expose normalized provenance separately.
    evidence: buildEvidence(
      "deploy",
      {
        ...rest,
        ...(rawVersion !== undefined ? { version: rawVersion } : {}),
        cardId,
        ...(sanitizedSpecCfg !== undefined ? { speculativeConfig: sanitizedSpecCfg } : {}),
        model: sanitizedModel,
      },
      summary,
      keyMetrics,
    ),
    plan: report,
    versionProvenance: resolvedVer.provenance,
  };
}

function runDeployEvidence(input: DeployAnalysisInput): ToolEvidenceV1 {
  return runDeployEvidenceCore(input).evidence;
}

/** Returns only redacted evidence plus the derived plan; the raw validated input is never handed back. */
export function runDeployToolEvidenceWithPlan(
  rawInput: Record<string, unknown>,
  opts?: { readonly activeWindow?: readonly string[] },
): {
  evidence: ToolEvidenceV1;
  plan: DeployPlanReport;
} {
  const checked = deployAnalysisInputSchema.parse({ kind: "deploy", ...rawInput });
  const { evidence, plan } = runDeployEvidenceCore(checked, opts);
  return { evidence, plan };
}

/** Returns redacted evidence, derived plan, and separate version provenance envelope (without mutating hashed receipt). */
export function runDeployToolEvidenceWithProvenance(
  rawInput: Record<string, unknown>,
  opts?: { readonly activeWindow?: readonly string[] },
): {
  evidence: ToolEvidenceV1;
  plan: DeployPlanReport;
  versionProvenance: VersionProvenance;
} {
  const checked = deployAnalysisInputSchema.parse({ kind: "deploy", ...rawInput });
  return runDeployEvidenceCore(checked, opts);
}

function runDoctorEvidenceCore(
  input: DoctorAnalysisInput,
  opts?: { readonly activeWindow?: readonly string[] },
): { evidence: ToolEvidenceV1; versionProvenance: VersionProvenance } {
  const command = sanitizeTextPayload("启动命令", input.command, TOOL_EVIDENCE_LIMITS.maxCommandChars);
  const decodeCommand = input.decodeCommand
    ? sanitizeTextPayload("Decode 启动命令", input.decodeCommand, TOOL_EVIDENCE_LIMITS.maxCommandChars)
    : undefined;
  const hardwareFamily = input.hardwareFamily ?? "A2";
  const resolvedVer = resolveServerExecutionVersion(input.version, opts?.activeWindow);
  const version = resolvedVer.effectiveVersion;
  const mode = input.mode ?? "full";
  const safeModelId = input.modelId ? sanitizeTextPayload("模型标识", input.modelId, 120) : undefined;
  const resolvedTraits: DoctorModelTraitOverride | undefined = resolveDoctorModelTraits(
    safeModelId,
    input.modelTraitOverride,
  );

  let keyMetrics: Record<string, ToolEvidenceMetricValue>;
  let summary: string;

  if (decodeCommand) {
    const report: PdConfigDoctorReport = runPdConfigDoctor(command, decodeCommand, {
      hardwareFamily,
      ...(input.decodeHardwareFamily !== undefined
        ? { decodeHardwareFamily: input.decodeHardwareFamily }
        : {}),
      version,
      ...(input.crossNodeRoce !== undefined ? { crossNodeRoce: input.crossNodeRoce } : {}),
      ...(resolvedTraits ? { modelTraitOverride: resolvedTraits } : {}),
    });
    const topRules = report.allFindings
      .slice(0, 6)
      .map((f) => `${f.id}(${f.judgment})`)
      .join(", ");
    keyMetrics = {
      scope: "pd",
      prefillHardwareFamily: report.prefillHardwareFamily,
      decodeHardwareFamily: report.decodeHardwareFamily,
      ruleVersion: report.version,
      hasBlockers: report.hasBlockers,
      totalFindings: report.allFindings.length,
      errorCount: report.errors.length,
      silentRewriteCount: report.silentRewrites.length,
      warningCount: report.warnings.length,
      unknownCount: report.unknowns.length,
      crossInstanceFindingCount: report.crossInstanceFindings.length,
      topRuleIds: topRules || "none",
    };
    summary = `[PD 配置体检确定性核算] P(${report.prefillHardwareFamily}) + D(${report.decodeHardwareFamily}) 规则=${report.version}：阻塞=${report.hasBlockers ? "是" : "否"}（错误 ${report.errors.length} / 静默改写 ${report.silentRewrites.length} / 告警 ${report.warnings.length} / 跨实例 ${report.crossInstanceFindings.length}）；命中规则：${topRules || "无"}。静态规则体检边界：基于启动命令与规则引擎静态判定。`;
  } else {
    const report: SingleConfigDoctorReport = runSingleConfigDoctor(command, {
      mode,
      hardwareFamily,
      version,
      ...(input.crossNodeRoce !== undefined ? { crossNodeRoce: input.crossNodeRoce } : {}),
      ...(resolvedTraits ? { modelTraitOverride: resolvedTraits } : {}),
    });
    const topRules = report.findings
      .slice(0, 6)
      .map((f) => `${f.id}(${f.judgment})`)
      .join(", ");
    keyMetrics = {
      scope: "single",
      doctorMode: report.mode,
      hardwareFamily: report.hardwareFamily,
      ruleVersion: report.version,
      hasBlockers: report.hasBlockers,
      totalFindings: report.findings.length,
      errorCount: report.errors.length,
      silentRewriteCount: report.silentRewrites.length,
      warningCount: report.warnings.length,
      unknownCount: report.unknowns.length,
      effectiveRewriteCount: report.effectiveRewrites.length,
      resolvedBatchTokens: report.batchTokensResolution.finalMaxNumBatchedTokens,
      hcclEstimatedMiB: report.hcclEstimate ? round2(report.hcclEstimate.totalMaterializedMiB) : null,
      topRuleIds: topRules || "none",
    };
    summary = `[单实例配置体检确定性核算] 硬件=${report.hardwareFamily}（模式=${report.mode}, 规则=${report.version}）：阻塞=${report.hasBlockers ? "是" : "否"}（错误 ${report.errors.length} / 静默改写 ${report.silentRewrites.length} / 告警 ${report.warnings.length} / 生效改写 ${report.effectiveRewrites.length}），默认批上限 max_num_batched_tokens=${report.batchTokensResolution.finalMaxNumBatchedTokens}；命中规则：${topRules || "无"}。静态规则体检边界：仅基于命令与环境参数静态校验。`;
  }

  return {
    evidence: buildEvidence(
      "doctor",
      {
        command,
        ...(decodeCommand ? { decodeCommand } : {}),
        mode,
        hardwareFamily,
        ...(input.decodeHardwareFamily ? { decodeHardwareFamily: input.decodeHardwareFamily } : {}),
        version: input.version ?? version,
        ...(input.crossNodeRoce !== undefined ? { crossNodeRoce: input.crossNodeRoce } : {}),
        ...(safeModelId ? { modelId: safeModelId } : {}),
        ...(resolvedTraits ? { modelTraitOverride: resolvedTraits } : {}),
      },
      summary,
      keyMetrics,
    ),
    versionProvenance: resolvedVer.provenance,
  };
}

function runDoctorEvidence(input: DoctorAnalysisInput): ToolEvidenceV1 {
  return runDoctorEvidenceCore(input).evidence;
}

export function runDeterministicToolEvidenceWithProvenance(
  analysis: ChatAnalysisInput,
  opts?: { readonly activeWindow?: readonly string[] },
): { evidence: ToolEvidenceV1; versionProvenance: VersionProvenance } {
  const checked = chatAnalysisInputSchema.parse(analysis);
  switch (checked.kind) {
    case "deploy": {
      const { evidence, versionProvenance } = runDeployEvidenceCore(checked, opts);
      return { evidence, versionProvenance };
    }
    case "doctor":
      return runDoctorEvidenceCore(checked, opts);
  }
}

export function runDeterministicToolEvidence(analysis: ChatAnalysisInput): ToolEvidenceV1 {
  const checked = chatAnalysisInputSchema.parse(analysis);
  switch (checked.kind) {
    case "deploy":
      return runDeployEvidence(checked);
    case "doctor":
      return runDoctorEvidence(checked);
  }
}

function sliceUtf8Bytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (Buffer.byteLength(text.slice(0, mid), "utf8") <= maxBytes) lo = mid;
    else hi = mid - 1;
  }
  // Never leave a dangling high surrogate at the cut.
  const last = text.charCodeAt(lo - 1);
  return last >= 0xd800 && last <= 0xdbff ? text.slice(0, lo - 1) : text.slice(0, lo);
}

const COMPACT_SUMMARY_MAX_BYTES = 600;

/**
 * Renders evidence for the system prompt within TOOL_EVIDENCE_LIMITS.maxPromptBytes.
 * The last line is always a complete JSON array of whole evidence items; when items must
 * be dropped, the preceding line records how many were omitted. Degradation order:
 * full -> compact (sanitizedInput dropped; keyMetrics incl. bounded primaryEvidence kept)
 * -> compact with summaries clipped -> longest prefix of whole clipped items.
 */
export function formatToolEvidenceForPrompt(evidence: ToolEvidenceV1 | readonly ToolEvidenceV1[]): string {
  const items: readonly ToolEvidenceV1[] = Array.isArray(evidence) ? evidence : [evidence as ToolEvidenceV1];
  if (items.length === 0) return "";
  const maxBytes = TOOL_EVIDENCE_LIMITS.maxPromptBytes;
  const header = [
    "【服务端确定性工具核算证据（ToolEvidenceV1 · 权威数值约束）】",
    "以下 JSON 由服务端纯函数确定性工具直接核算生成（零 shell / 零写盘），所有显存占用、KV 池容量、Roofline 带宽/算力强度与配置体检判定结论必须严格以本工具输出为准：",
    "1. 严禁心算改写、四舍五入篡改或编造工具已核算的数值、单位、阻塞项与静默改写结论；",
    "2. 解释底层原理、公式出处与参数交互机制时，仍须引用对应的知识库 Wiki 页面链接；",
    "3. 若工具输出仅覆盖静态模型估算或局部启动命令，须如实保留适用边界，不得将其夸大为目标硬件实测结果。",
  ].join("\n");
  const render = (body: readonly unknown[], omitted: number): string => {
    const lines = [header];
    if (omitted > 0) {
      lines.push(
        `（受提示词体积上限 ${maxBytes} 字节约束，另有 ${omitted} 条证据被整条省略；下方 JSON 仅包含前 ${body.length} 条完整证据，omittedEvidenceCount=${omitted}）`,
      );
    }
    lines.push(JSON.stringify(body));
    return lines.join("\n");
  };
  const fits = (text: string): boolean => Buffer.byteLength(text, "utf8") <= maxBytes;

  const full = render(items, 0);
  if (fits(full)) return full;

  const compactItems = items.map((item) => ({
    kind: item.kind,
    toolVersion: item.toolVersion,
    inputSha256: item.inputSha256,
    summary: item.summary,
    keyMetrics: item.keyMetrics,
    outputSha256: item.outputSha256,
    sanitizedInputOmitted: true,
  }));
  const compact = render(compactItems, 0);
  if (fits(compact)) return compact;

  const trimmedItems = compactItems.map((item) => ({
    ...item,
    summary: sliceUtf8Bytes(item.summary, COMPACT_SUMMARY_MAX_BYTES),
  }));
  const trimmed = render(trimmedItems, 0);
  if (fits(trimmed)) return trimmed;

  // Largest prefix of whole items that fits (size grows monotonically with the prefix length).
  let lo = 0;
  let hi = trimmedItems.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fits(render(trimmedItems.slice(0, mid), trimmedItems.length - mid))) lo = mid;
    else hi = mid - 1;
  }
  return render(trimmedItems.slice(0, lo), trimmedItems.length - lo);
}
