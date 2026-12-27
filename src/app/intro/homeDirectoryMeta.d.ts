declare module "virtual:wiki-home-directory-meta" {
  import type { EvidenceLevel, PageOrigin, PageType, TocPlacement } from "../../content/wiki/refs";

  export interface HomeDirectoryMetaEntry {
    readonly id: string;
    readonly title: string;
    readonly shortTitle?: string | undefined;
    readonly displayTitle?: string | undefined;
    readonly type: PageType;
    readonly origin: PageOrigin;
    readonly evidence: EvidenceLevel;
    readonly order: number;
    readonly toc?: TocPlacement | undefined;
    readonly legacyIds?: string[] | undefined;
  }

  export const revision: string;
  export const pages: readonly HomeDirectoryMetaEntry[];
  export const skippedIds: readonly string[];
}
