import { extractStructuralHfConfigFast } from "../../../sim/modelspec/extractStructuralHfConfigFast";
import {
  redactDiagnosticCredentialsFast,
  stripDiagnosticControlAndInvisibleChars,
  stripTerminalControlSequences,
} from "../../../sim/shared/fastCredentialRedactor";
import { decodeDoctorCommandParam } from "../quickDoctorLink";

const MAX_JSON_VALIDATION_DEPTH = 24;
export const MAX_SHARE_CUSTOM_MODEL_CHARS_LITE = 4096;

function inspectJsonSafetyLite(
  value: unknown,
  maxDepth = MAX_JSON_VALIDATION_DEPTH,
): { hasNonFinite: boolean; exceededDepth: boolean } {
  const stack: Array<{ val: unknown; depth: number }> = [{ val: value, depth: 0 }];
  let hasNonFinite = false;
  let exceededDepth = false;
  while (stack.length > 0) {
    const { val, depth } = stack.pop()!;
    if (depth > maxDepth) {
      exceededDepth = true;
      return { hasNonFinite, exceededDepth };
    }
    if (typeof val === "number") {
      if (!Number.isFinite(val)) {
        hasNonFinite = true;
        return { hasNonFinite, exceededDepth };
      }
      continue;
    }
    if (!val || typeof val !== "object") continue;
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i += 1) {
        stack.push({ val: val[i], depth: depth + 1 });
      }
    } else {
      for (const child of Object.values(val as Record<string, unknown>)) {
        stack.push({ val: child, depth: depth + 1 });
      }
    }
  }
  return { hasNonFinite, exceededDepth };
}

function sanitizeStructuralJsonLeavesLite(value: unknown, depth = 0): unknown {
  if (depth > MAX_JSON_VALIDATION_DEPTH) return undefined;
  if (typeof value === "string") {
    const clean = stripDiagnosticControlAndInvisibleChars(
      redactDiagnosticCredentialsFast(stripTerminalControlSequences(value)).text,
    );
    return clean;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeStructuralJsonLeavesLite(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeStructuralJsonLeavesLite(v, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Zero-`yaml`-AST fast decoder for URL `cmd` / `pcmd` / `dcmd` parameters.
 * Preserves credential redaction and control-sequence stripping on cold `/#/tools` boot.
 */
export function decodeSafeDoctorCmdParamFast(raw: string | null): string | null {
  if (raw === null) return null;
  const decoded = decodeDoctorCommandParam(raw);
  if (decoded === null) return null;
  const cleaned = stripTerminalControlSequences(decoded);
  const redacted = redactDiagnosticCredentialsFast(cleaned).text;
  const safe = stripDiagnosticControlAndInvisibleChars(redacted);
  return safe.trim() ? safe : null;
}

/**
 * Zero-`yaml`-AST structural config compactor for 3D overlay / share URLs.
 */
export function compactModelConfigFast(
  rawJson: string,
  limit = MAX_SHARE_CUSTOM_MODEL_CHARS_LITE,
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
    const safety = inspectJsonSafetyLite(parsed);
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
      clean = sanitizeStructuralJsonLeavesLite(extractStructuralHfConfigFast(parsed)) as Record<
        string,
        unknown
      >;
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

export function serializeCustomModelForShareFast(rawJson: string) {
  return compactModelConfigFast(rawJson, MAX_SHARE_CUSTOM_MODEL_CHARS_LITE);
}

export function sanitizeCompactCustomModelJsonFast(
  raw: string | null | undefined,
  maxChars = MAX_SHARE_CUSTOM_MODEL_CHARS_LITE,
): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed.length > maxChars || !trimmed.startsWith("{")) return null;
  const res = compactModelConfigFast(trimmed, maxChars);
  return res.ok ? res.compact : null;
}
