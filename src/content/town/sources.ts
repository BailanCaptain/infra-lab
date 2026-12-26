import type { EvidenceEntry, ReaderPageEvidence } from "../wiki/evidence-schema";

// Select an existing source pin, never build a repository URL from the name
// of a chapter. The reader version owns both the commit and its line range.
const symbols: Record<string, string> = {
  "paged-attention": "ref_cnt",
  "block-table": "compute_slot_mapping",
  "continuous-batching": "schedule",
  "prefix-caching": "find_longest_cache_hit",
  "chunked-prefill": "token_budget",
  "vllm-scheduler": "_preempt_request",
  "collective-communication": "tensor_model_parallel_all_reduce",
  "inference-troubleshooting": "capture_model",
  "inference-benchmarking": "calculate_metrics",
};
type Repository = Extract<EvidenceEntry, { kind: "repo" }>;
function implementation(item: EvidenceEntry | undefined): item is Repository {
  return item?.kind === "repo" && /\.(?:py|cpp|cc|c|cu|h|hpp|rs|sh)$/.test(item.path);
}
export function sourcesFor(data: ReaderPageEvidence) {
  const pins = data.diagrams.flatMap((g) => g.pins).filter((p) => implementation(data.entries[p.ref]));
  const hint = symbols[data.pageId];
  const pin = (hint && pins.find((p) => p.symbols.includes(hint))) || pins[0];
  const entries = Array.from(new Set([...data.pageSources, ...Object.keys(data.entries)]))
    .map((k) => data.entries[k])
    .filter((v): v is EvidenceEntry => !!v);
  const primary =
    (pin && data.entries[pin.ref]) ??
    entries.find(implementation) ??
    entries.find((item) => item.kind === "repo");
  const raw = entries.find((item) => item.kind === "raw" && item.status === "ok");
  const lead = primary ?? raw ?? entries[0];
  const symbol = hint && pin?.symbols.includes(hint) ? hint : pin?.symbols[0];
  return { lead, symbol, raw: raw !== lead ? raw : undefined, entries };
}
export function sourceHref(item: EvidenceEntry) {
  if (item.kind === "raw") return item.status === "ok" ? item.rawViewerHref : null;
  return item.externalHref;
}
export function sourceLabel(item: EvidenceEntry, mini = false) {
  if (item.kind === "repo") {
    const file = mini ? item.path.split("/").at(-1) : item.path;
    const range = item.lineStart && item.lineEnd ? ` · L${item.lineStart}–${item.lineEnd}` : "";
    return `${item.repo}@${item.commit} · ${file}${range}`;
  }
  if (item.kind === "raw" && item.status === "ok") return `本地快照 · L${item.lineStart}–${item.lineEnd}`;
  return item.ref;
}
