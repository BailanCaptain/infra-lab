import {
  canonicalByRouteId as buildCanonicalByRouteId,
  defaultEvidencePageId as buildDefaultEvidencePageId,
  initialMode as buildInitialMode,
  pagesWithSources as buildPagesWithSources,
  revision as buildRevision,
} from "virtual:wiki-reader-routes";

export { buildRevision };

export interface BootstrapReaderMeta {
  readonly revision: string;
  readonly mode: "build" | "local";
  readonly liveSyncEpoch: number;
  readonly canonicalByRouteId: Readonly<Record<string, string>>;
  readonly pagesWithSources: ReadonlySet<string>;
  readonly defaultEvidencePageId: string | null;
}

const DEFAULT_FALLBACK_EVIDENCE_ID = "kv-cache-memory-profiling";

let currentMeta: BootstrapReaderMeta = {
  revision: buildRevision,
  mode: buildInitialMode,
  liveSyncEpoch: 0,
  canonicalByRouteId: buildCanonicalByRouteId,
  pagesWithSources: new Set(buildPagesWithSources),
  defaultEvidencePageId: buildDefaultEvidencePageId,
};

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function getBootstrapReaderMeta(): BootstrapReaderMeta {
  return currentMeta;
}

export function subscribeBootstrapReaderMeta(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resolveKnownWikiRouteId(rawId: string | null | undefined): string | undefined {
  const clean = rawId?.trim();
  if (!clean) return undefined;
  return currentMeta.canonicalByRouteId[clean];
}

export function resolveBootstrapFallbackEvidencePageId(preferredPageId?: string): string | null {
  const { canonicalByRouteId, pagesWithSources, defaultEvidencePageId } = currentMeta;
  if (preferredPageId) {
    const canonical = canonicalByRouteId[preferredPageId.trim()] ?? preferredPageId.trim();
    if (pagesWithSources.has(canonical)) return canonical;
  }
  if (defaultEvidencePageId && pagesWithSources.has(defaultEvidencePageId)) {
    return defaultEvidencePageId;
  }
  if (pagesWithSources.has(DEFAULT_FALLBACK_EVIDENCE_ID)) {
    return DEFAULT_FALLBACK_EVIDENCE_ID;
  }
  const first = pagesWithSources.values().next();
  return first.done ? null : first.value;
}

export function markBootstrapLocalSessionOnline(): void {
  if (currentMeta.mode === "local") return;
  currentMeta = { ...currentMeta, mode: "local" };
  notify();
}

export function syncBootstrapReaderMeta(state: {
  readonly revision: string;
  readonly mode: "build" | "local";
  readonly liveSyncEpoch?: number | undefined;
  readonly pages: ReadonlyArray<{
    readonly id: string;
    readonly legacyIds?: ReadonlyArray<string> | undefined;
    readonly hasSources?: boolean | undefined;
    readonly sources?: ReadonlyArray<unknown> | undefined;
  }>;
  readonly skipped?: ReadonlySet<string> | undefined;
}): void {
  const canonical: Record<string, string> = {};
  const withSources = new Set<string>();
  const skipped = state.skipped;
  for (const page of state.pages) {
    canonical[page.id] = page.id;
    for (const legacyId of page.legacyIds ?? []) {
      if (!skipped?.has(legacyId)) {
        canonical[legacyId] = page.id;
      }
    }
    const pageHasSources =
      typeof page.hasSources === "boolean" ? page.hasSources : (page.sources?.length ?? 0) > 0;
    if (pageHasSources) {
      withSources.add(page.id);
    }
  }
  let nextDefaultEvidence: string | null = null;
  if (withSources.has(DEFAULT_FALLBACK_EVIDENCE_ID)) {
    nextDefaultEvidence = DEFAULT_FALLBACK_EVIDENCE_ID;
  } else {
    const first = withSources.values().next();
    nextDefaultEvidence = first.done ? null : first.value;
  }
  currentMeta = {
    revision: state.revision,
    mode: state.mode,
    liveSyncEpoch: state.liveSyncEpoch ?? currentMeta.liveSyncEpoch,
    canonicalByRouteId: canonical,
    pagesWithSources: withSources,
    defaultEvidencePageId: nextDefaultEvidence,
  };
  notify();
}
