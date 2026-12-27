import type { AscendFamily, AscendTargetVersion } from "../../sim/rules";
import { needsYamlAstRedaction, sanitizeDiagnosticTextFast } from "../../sim/shared/fastCredentialRedactor";
import {
  measureMaxCharOrUtf8Bytes,
  measurePostNeutralizationLength,
  stripBoundedHtmlComments,
  stripDiagnosticControlAndInvisibleChars,
  stripTerminalControlSequences,
} from "../../sim/shared/redactorCore";
import { preserveWikiBackParams } from "./workbenchHandoffStore";

export const MAX_WORKBENCH_SHARE_URL_CHARS = 4096;
export const MAX_DOCTOR_COMMAND_CHARS = 8 * 1024;

export type LegacyUpgradeFromVersion = "v0.23.0" | "v0.26.0rc" | "v0.30.0" | "v0.32.0rc";

export type DoctorModelHintKey =
  | "auto"
  | "qwen3-0.6b"
  | "qwen3-8b"
  | "qwen3-30b-a3b"
  | "qwen3-32b"
  | "qwen3-235b-a22b"
  | "deepseek-v4-1-flash"
  | "glm-5-3-flash";

/** True when `str` contains an unpaired UTF-16 surrogate code unit (0xD800–0xDFFF). */
export function hasLoneSurrogate(str: string): boolean {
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
export function hasInvalidDoctorCommandChars(str: string): boolean {
  return str.includes("\0") || hasLoneSurrogate(str);
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlToBytes(encoded: string): Uint8Array | null {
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

export interface DoctorCommandValidationMessages {
  emptyRaw: string;
  invalidRaw: string;
  overMaxRaw: (len: number) => string;
  emptySanitized?: string;
  invalidSanitized: string;
  overMaxSanitized: (len: number) => string;
}

export function validateAndSanitizeDoctorCommands(
  rawInputs: readonly string[],
  opts: {
    trimSanitized?: boolean;
    checkPostNeutralization?: boolean;
    sanitize?: ((raw: string) => { sanitized: string; redactionCount: number }) | undefined;
    messages: DoctorCommandValidationMessages;
  },
): { ok: true; sanitized: string[]; redactionCount: number } | { ok: false; reason: string } {
  const { messages, trimSanitized = false, checkPostNeutralization = false, sanitize } = opts;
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
  if (!sanitize) {
    for (const raw of stripped) {
      if (needsYamlAstRedaction(raw)) {
        return {
          ok: false,
          reason: "检测到多行 / YAML 结构，需经完整 YAML AST 安全脱敏后再生成分享链接。",
        };
      }
    }
  }
  const sanitizeFn = sanitize ?? sanitizeDiagnosticTextFast;
  const results = stripped.map((raw) => sanitizeFn(raw));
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

/**
 * Lightweight single-node Config Doctor share-link builder for QuickSearch (`⌘K`).
 * Enforces the exact same redaction, character-policy, 8192-char command limit,
 * and 4096-char URL budget as `buildDoctorShareLink` without importing `sim/modelspec` or `sim/doctor`.
 */
export function buildQuickDoctorSingleShareRoute(
  input: {
    hardwareFamily: AscendFamily;
    version: AscendTargetVersion;
    modelHint: DoctorModelHintKey;
    commandText: string;
  },
  preserve?: URLSearchParams,
  baseToolsUrl = "http://localhost/#/tools",
  sanitize?: ((raw: string) => { sanitized: string; redactionCount: number }) | undefined,
): DoctorShareLinkResult {
  const validated = validateAndSanitizeDoctorCommands([input.commandText], {
    sanitize,
    messages: {
      emptyRaw: "当前启动命令为空，请先输入 vllm serve 命令后再复制体检分享链接。",
      invalidRaw: "当前启动命令包含非法控制字符（NUL 或孤立 UTF-16 代理项），已拒绝生成分享链接。",
      overMaxRaw: (len) =>
        `当前命令长度为 ${len}，超过单次体检上限（${MAX_DOCTOR_COMMAND_CHARS}），拒绝截断生成链接。`,
      invalidSanitized: "脱敏后命令包含非法控制字符（NUL 或孤立 UTF-16 代理项），已拒绝生成分享链接。",
      overMaxSanitized: () => `脱敏后命令超过上限（${MAX_DOCTOR_COMMAND_CHARS} 字符），已拒绝生成分享链接。`,
    },
  });
  if (!validated.ok) return validated;

  const params = new URLSearchParams();
  params.set("stage", "deploy");
  preserveWikiBackParams(params, preserve);
  params.set("topology", "single");
  params.set("hw", input.hardwareFamily);
  params.set("ver", input.version);
  params.set("hint", input.modelHint);
  params.set("cmd", encodeDoctorCommandParam(validated.sanitized[0]!));

  const query = params.toString();
  const url = `${baseToolsUrl}?${query}`;
  if (url.length > MAX_WORKBENCH_SHARE_URL_CHARS || query.length > MAX_WORKBENCH_SHARE_URL_CHARS) {
    return {
      ok: false,
      reason: `分享链接总长为 ${url.length} 字符，超过地址安全上限（${MAX_WORKBENCH_SHARE_URL_CHARS} 字符）；为避免静默截断改变体检结论，已拒绝生成链接。`,
    };
  }
  return {
    ok: true,
    url,
    params,
    redactionCount: validated.redactionCount,
    usesPresetOnly: false,
  };
}
