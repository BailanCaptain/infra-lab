/**
 * Canonical redirect table for deleted legacy presets & synthetic demos (Point 6.2a).
 *
 * Surface split:
 * - `"catalog"` (`/#/model`): MUST only resolve to valid built-in catalog IDs (never challenge presets).
 * - `"workbench"` (`/#/tools`): maps `glm-5.2` to `glm-5.2-w8a8-challenge`; all other deleted IDs redirect
 *   to their active Q4 2026 / teaching-ruler successor.
 *
 * Never use this table to mutate a pasted CLI `--model` checkpoint identity — redirects apply ONLY to
 * URL query presets (`?id=`, `?preset=`, `?hint=`, `?mid=`), persisted ruler selections, and hardware wire keys.
 */
export type LegacyRedirectSurface = "catalog" | "workbench";

export const LEGACY_PRESET_REDIRECTS: Readonly<Record<string, string>> = Object.freeze({
  // DeepSeek obsolete snapshots
  "deepseek-v2-lite": "deepseek-v3-mla",
  "deepseek-r1": "deepseek-v3-mla",
  "deepseek-v3.1": "deepseek-v3.2",
  "deepseek-v4-flash": "deepseek-v4-1-flash-1214",
  "deepseek-v4-pro": "deepseek-v4-1-flash-1214",
  "deepseek-v4-flash-0731": "deepseek-v4-1-flash-1214",
  "deepseek-v4-pro-0813": "deepseek-v4-1-flash-1214",

  // Qwen3 / 3.5 / 3.6 / 3.8 obsolete snapshots
  "qwen3-4b": "qwen3-8b",
  "qwen3-14b": "qwen3-8b",
  "qwen3-235b-a22b": "qwen3-30b-a3b",
  "qwen3-coder-30b-a3b-instruct": "qwen3-30b-a3b",
  "qwen3-vl-30b-a3b-instruct": "qwen3-vl-8b-instruct",
  "qwen3.5-4b": "qwen3-8b",
  "qwen3.5-9b": "qwen3-8b",
  "qwen3.5-27b": "qwen4-35b-a3b",
  "qwen3.5-35b-a3b": "qwen4-35b-a3b",
  "qwen3.6-27b": "qwen4-35b-a3b",
  "qwen3.6-35b-a3b": "qwen4-35b-a3b",
  "qwen3.8-27b": "qwen4-35b-a3b",
  "qwen3.8-flash-next": "qwen4-35b-a3b",

  // GLM / Kimi / MiniMax obsolete snapshots
  "glm-5.1": "glm-5.4",
  "glm-5.2": "glm-5.4",
  "glm-5.3": "glm-5.4",
  "kimi-k2.6": "kimi-k3.1-pro",
  "kimi-k3": "kimi-k3.1-pro",
  "minimax-m3": "minimax-m3.1-flash",

  // Removed synthetic demos
  "hybrid-kda-gqa": "glm-5-3-flash",
  "csa2-sparse-mla": "glm-5-3-flash",
  "engram-conditional": "deepseek-v4-1-flash",
});

const WORKBENCH_REDIRECT_OVERRIDES: Readonly<Record<string, string>> = Object.freeze({
  "glm-5.2": "glm-5.2-w8a8-challenge",
});

export interface LegacyPresetRedirectMatch {
  readonly fromId: string;
  readonly targetId: string;
  readonly surface: LegacyRedirectSurface;
}

export function resolveLegacyPresetRedirect(
  rawId: string | null | undefined,
  surface: LegacyRedirectSurface,
): LegacyPresetRedirectMatch | null {
  if (!rawId) return null;
  const trimmed = rawId.trim();
  if (!trimmed) return null;
  const key = trimmed.toLowerCase();
  if (surface === "workbench" && Object.hasOwn(WORKBENCH_REDIRECT_OVERRIDES, key)) {
    return { fromId: trimmed, targetId: WORKBENCH_REDIRECT_OVERRIDES[key]!, surface };
  }
  if (Object.hasOwn(LEGACY_PRESET_REDIRECTS, key)) {
    return { fromId: trimmed, targetId: LEGACY_PRESET_REDIRECTS[key]!, surface };
  }
  return null;
}

export function formatLegacyPresetRedirectNotice(match: LegacyPresetRedirectMatch): string {
  return `历史预设「${match.fromId}」已从目录移除，已自动重定向到「${match.targetId}」并按目标模型重新试算。`;
}
