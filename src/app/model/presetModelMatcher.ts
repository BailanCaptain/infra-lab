export type DeployOverlayModelKey =
  | "qwen3-0.6b"
  | "qwen3-8b"
  | "qwen3-30b-a3b"
  | "qwen3-32b"
  | "qwen3-235b-a22b"
  | "deepseek-v3-mla"
  | "deepseek-v4-1-flash"
  | "glm-5-3-flash"
  | "hybrid-kda-gqa"
  | "csa2-sparse-mla"
  | "engram-conditional"
  | "custom-dense"
  | "custom-moe"
  | "custom-mla"
  | "custom-kda";

const PRESET_SEGMENT_RULES: ReadonlyArray<{
  readonly key: DeployOverlayModelKey;
  readonly match: RegExp;
  readonly reject?: RegExp;
  readonly shortOnly?: true;
}> = [
  { key: "qwen3-0.6b", match: /(?:^|[^a-z0-9])qwen3[-_.\s]?0\.6b(?![0-9a-z])/ },
  { key: "qwen3-30b-a3b", match: /(?:^|[^a-z0-9])qwen3[-_.\s]?30b[-_.\s]?a3b(?![0-9a-z])/ },
  { key: "qwen3-30b-a3b", match: /(?:^|[^a-z0-9])qwen3[-_.\s]?30b(?![0-9a-z])/, shortOnly: true },
  { key: "qwen3-235b-a22b", match: /(?:^|[^a-z0-9])qwen3[-_.\s]?235b[-_.\s]?a22b(?![0-9a-z])/ },
  { key: "qwen3-235b-a22b", match: /(?:^|[^a-z0-9])qwen3[-_.\s]?235b(?![0-9a-z])/, shortOnly: true },
  { key: "qwen3-32b", match: /(?:^|[^a-z0-9])qwen3[-_.\s]?32b(?![0-9a-z])/ },
  { key: "qwen3-8b", match: /(?:^|[^a-z0-9])qwen3[-_.\s]?8b(?![0-9a-z])/ },
  {
    key: "deepseek-v4-1-flash",
    match:
      /(?:^|[^a-z0-9])deepseek[-_.\s]?v4[._-]1[-_.\s]?flash(?:[-_.]1017)?(?=$|[-_.](?:w[48]a|fp|bf|int)\d)/,
  },
  {
    key: "deepseek-v3-mla",
    match: /(?:^|[^a-z0-9])deepseek[-_.\s]?v3(?=$|[-_.](?:mla|w[48]a|fp|bf|int))/,
    reject: /(?:^|[^a-z0-9])(?:qwen\d*|llama\d*|deepseek[-_.\s]?v[24])(?![0-9a-z])/,
  },
  {
    key: "glm-5-3-flash",
    match: /(?:^|[^a-z0-9])(?:glm[-_.\s]?5[-_.]3[-_.\s]?flash|glm5[-_]?next(?:[-_]text)?)(?![0-9a-z])/,
  },
];

function matchSingleDeployPresetSegment(
  segLower: string,
  allowShortMoeAlias: boolean,
): DeployOverlayModelKey | null {
  for (const rule of PRESET_SEGMENT_RULES) {
    if (rule.shortOnly && !allowShortMoeAlias) continue;
    if (rule.reject?.test(segLower)) continue;
    if (rule.match.test(segLower)) return rule.key;
  }
  return null;
}

/**
 * 严格匹配受支持的预设模型标识（与 `QuickSearch.tsx` 及 `ConfigDoctorView.tsx` 共享同一套边界规则）：
 * 明确拒绝蒸馏版（如 `DeepSeek-R1-Distill-Qwen-32B`、`0528-Qwen3`）、多模态 VL/Audio/Omni、Lite/V2、占位符 `<model>`、未展开变量 `$VAR`，
 * 以及不同路径段出现不同预设身份（如 `/srv/Qwen3-32B/Qwen3-8B`）的歧义路径。
 */
const NEUTRAL_CHECKPOINT_LEAF_SEGMENT_RE =
  /^(?:snapshots|[0-9a-f]{7,64}|main|master|latest|v\d+(?:\.\d+)*|checkpoint(?:[-_]\d+)?|step[-_]\d+|epoch[-_]\d+|weights|safetensors|pytorch|hf|model|models)$/i;

export function matchDeployPresetModelKey(
  modelText: string | null | undefined,
  options?: { readonly allowShortMoeAlias?: boolean | undefined },
): DeployOverlayModelKey | null {
  if (!modelText) return null;
  const trimmed = modelText.trim();
  if (!trimmed || trimmed.includes("<") || trimmed.includes(">") || trimmed.includes("$")) return null;
  const s = trimmed.toLowerCase();
  if (
    /(?:^|[^a-z0-9])(?:distill|distilled|vl|audio|omni|embedding|reranker|coder[-_.\s]?v2|lite)(?:$|[^a-z0-9])/.test(
      s,
    )
  ) {
    return null;
  }
  if (/0528[-_.\s]?qwen|r1[-_.\s]?qwen|r1[-_.\s]?llama/.test(s)) return null;

  const allowShort = Boolean(options?.allowShortMoeAlias);
  const segments = s.split(/[\\/]+/).filter((seg) => seg.length > 0);
  if (segments.length === 0) return null;
  let effectiveCheckpointSeg = segments[segments.length - 1]!;
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const cand = segments[i]!;
    if (!NEUTRAL_CHECKPOINT_LEAF_SEGMENT_RE.test(cand)) {
      effectiveCheckpointSeg = cand;
      break;
    }
  }
  const leafHit = matchSingleDeployPresetSegment(effectiveCheckpointSeg, allowShort);
  if (!leafHit) return null;
  for (const seg of segments) {
    const segHit = matchSingleDeployPresetSegment(seg, allowShort);
    if (segHit && segHit !== leafHit) return null;
  }
  return leafHit;
}
