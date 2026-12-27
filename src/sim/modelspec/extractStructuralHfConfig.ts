import { sanitizeDiagnosticText } from "../shared/diagnosticSanitizer";
import { extractStructuralHfConfigWithSanitizer } from "./extractStructuralHfConfigFast";

export const DEFAULT_MAX_CUSTOM_MODEL_SHARE_CHARS = 3200;

function hasNonFiniteJsonValue(val: unknown): boolean {
  if (typeof val === "number") return !Number.isFinite(val);
  if (Array.isArray(val)) return val.some(hasNonFiniteJsonValue);
  if (val && typeof val === "object") return Object.values(val).some(hasNonFiniteJsonValue);
  return false;
}

/**
 * 提取仅含模型结构与量化维度的最小安全 HF 配置对象，剥离 token / _name_or_path 等无关或敏感字段。
 * 所有用户输入/分享链接/持久化路径必须经过此完整版 `extractStructuralHfConfig`（含 `sanitizeDiagnosticText`）。
 */
export function extractStructuralHfConfig(raw: unknown): Record<string, unknown> {
  return extractStructuralHfConfigWithSanitizer(
    raw,
    (candidate) => sanitizeDiagnosticText(candidate).redactionCount > 0,
  );
}

/**
 * 校验并压缩用户导入或 URL 中的 `customModel` JSON 字符串（完整经过 `extractStructuralHfConfig` + `sanitizeDiagnosticText`）。
 */
export function sanitizeCompactCustomModelJson(
  raw: string | null | undefined,
  maxChars = DEFAULT_MAX_CUSTOM_MODEL_SHARE_CHARS,
): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed.length > maxChars || !trimmed.startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (hasNonFiniteJsonValue(parsed)) return null;
    const clean = extractStructuralHfConfig(parsed);
    const compact = JSON.stringify(clean);
    return compact.length <= maxChars ? compact : null;
  } catch {
    return null;
  }
}
