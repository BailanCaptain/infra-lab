declare module "virtual:wiki-reader-snapshot" {
  const snapshot: import("./content/wiki/schema").ReaderManifest;
  export const buildRevision: string;
  export const loadPage: (
    id: string,
    revision?: string,
  ) => Promise<import("./content/wiki/schema").ReaderPage>;
  export const loadSearchIndex: (
    revision?: string,
  ) => Promise<import("./content/wiki/schema").ReaderSearchIndex>;
  export const loadSearchTier0: (
    revision?: string,
  ) => Promise<import("./content/wiki/tiered-index").Tier0SearchIndexPayload>;
  export const loadSearchShard: (
    bucketHex: string,
    revision?: string,
  ) => Promise<import("./content/wiki/tiered-index").Tier1SearchShardPayload>;
  export const loadPageEvidence: (
    id: string,
    revision: string,
  ) => Promise<import("./content/wiki/evidence-schema").ReaderPageEvidence>;
  export const loadWikiGraph: (revision?: string) => Promise<import("./content/wiki/schema").ReaderGraph>;
  export default snapshot;
}

declare module "virtual:wiki-reader-routes" {
  export const revision: string;
  export const initialMode: "build" | "local";
  export const canonicalByRouteId: Readonly<Record<string, string>>;
  export const pagesWithSources: ReadonlyArray<string>;
  export const defaultEvidencePageId: string | null;
}
