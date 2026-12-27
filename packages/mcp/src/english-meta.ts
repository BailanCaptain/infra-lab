/**
 * Deterministic English metadata helpers for MCP wiki discovery (`asciiAliases` & `enSummary`).
 * Zero LLM calls and zero bulk machine translation: derives structured English hints directly
 * from canonical page IDs, titles, aliases, chapter topics, evidence levels, and verified refs.
 */

export interface EnglishMetaSource {
  readonly id: string;
  readonly type?: string | undefined;
  readonly title: string;
  readonly displayTitle?: string | undefined;
  readonly aliases?: readonly string[] | undefined;
  readonly chapters?: readonly string[] | undefined;
  readonly evidence: string;
  readonly verified?: readonly string[] | undefined;
}

const CHAPTER_EN_TOPICS: Readonly<Record<string, string>> = {
  "00": "inference-overview",
  "01": "tokenization-embedding",
  "02": "matmul-tensor-shapes",
  "03": "transformer-layer",
  "04": "attention-mechanisms",
  "05": "prefill-decode",
  "06": "moe-routing",
  "07": "ascend-npu-architecture",
  "08": "server-interconnect",
  "09": "request-lifecycle",
  "10": "engine-plugin-architecture",
  "11": "kv-cache-memory",
  "12": "scheduler-batching",
  "13": "parallelism-tp-pp-dp",
  "14": "parallelism-ep-eplb",
  "15": "parallelism-sp-cp",
  "16": "graph-mode-kernels",
  "17": "quantization-speculative",
  "18": "pd-epd-disaggregation",
  "19": "performance-profiling",
  "20": "source-walkthrough",
  "21": "pr-impact-analysis",
};

const EVIDENCE_EN_LABELS: Readonly<Record<string, string>> = {
  C: "source-pinned",
  S: "official-spec",
  M: "measured",
  D: "derived",
  I: "inferred",
  A: "assumption",
};

const ASCII_TOKEN_RE = /[A-Za-z0-9_./:-]+(?:\s+[A-Za-z0-9_./:-]+)*/g;
const PURE_NUMERIC_RE = /^\d+(?:\.\d+)?$/;
const HASH_SUFFIX_RE = /-[0-9a-f]{12}$/;

function cleanAsciiCandidate(raw: string): string {
  return raw
    .replace(/^[:\-.,/()[\]\s]+|[:\-.,/()[\]\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isUsefulAsciiAlias(candidate: string): boolean {
  if (candidate.length < 2 || candidate.length > 96) return false;
  if (!/[A-Za-z]/.test(candidate)) return false;
  if (PURE_NUMERIC_RE.test(candidate)) return false;
  return true;
}

function humanizeKebabId(id: string): string {
  const stripped = id.replace(HASH_SUFFIX_RE, "");
  return stripped.replace(/-/g, " ").trim();
}

/**
 * Extracts deduplicated ASCII/English aliases (IDs, CLI flags, config keys, acronyms,
 * error codes, and English title phrases) so English-prompted coding agents discover pages easily.
 */
export function extractAsciiAliases(page: EnglishMetaSource, maxItems = 12): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const push = (raw: string) => {
    const cleaned = cleanAsciiCandidate(raw);
    if (!isUsefulAsciiAlias(cleaned)) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(cleaned);
  };

  push(page.id);
  if (page.displayTitle) push(page.displayTitle);

  for (const field of [page.title, ...(page.aliases ?? [])]) {
    if (!field) continue;
    if (/^[\x20-\x7e]+$/.test(field.trim())) {
      push(field);
      continue;
    }
    for (const match of field.matchAll(ASCII_TOKEN_RE)) {
      push(match[0]);
    }
  }

  const humanized = humanizeKebabId(page.id);
  if (humanized && humanized !== page.id) push(humanized);

  return out.slice(0, maxItems);
}

function shortVersionTag(ref: string): string {
  return ref.startsWith("releases/") ? ref.slice("releases/".length) : ref;
}

/**
 * Deterministic single-line English metadata digest for MCP `wiki_search` and `wiki_get_page`.
 */
export function buildEnglishSummary(page: EnglishMetaSource, asciiAliases?: readonly string[]): string {
  const aliases = asciiAliases ?? extractAsciiAliases(page);
  const primaryName =
    (page.displayTitle && /^[\x20-\x7e]+$/.test(page.displayTitle) ? page.displayTitle : undefined) ??
    aliases.find((a) => a !== page.id) ??
    humanizeKebabId(page.id) ??
    page.id;
  const topics = (page.chapters ?? [])
    .map((ch) => CHAPTER_EN_TOPICS[ch])
    .filter((t): t is string => Boolean(t));
  const topicText = topics.length > 0 ? topics.slice(0, 2).join(", ") : "vllm-ascend";
  const pageKind = page.type ?? "wiki";
  const evidenceLabel = EVIDENCE_EN_LABELS[page.evidence] ?? page.evidence;
  const verified = (page.verified ?? []).map(shortVersionTag);
  const verifiedText = verified.length > 0 ? verified.join(", ") : "unmarked";
  const hintAliases = aliases.filter((a) => a.toLowerCase() !== primaryName.toLowerCase()).slice(0, 5);
  const aliasTail = hintAliases.length > 0 ? `; keywords: ${hintAliases.join(", ")}` : "";
  return `[${pageKind} | ${topicText}] ${primaryName} (evidence: ${page.evidence}/${evidenceLabel}; verified: ${verifiedText}${aliasTail})`;
}
