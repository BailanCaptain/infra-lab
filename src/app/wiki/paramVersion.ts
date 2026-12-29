import type { RegistryEntry } from "../../content/wiki/schema";
import type { UnifiedAscendParamEntry } from "../../sim/catalog/unifiedAscendCatalog";
import type { AscendTargetVersion } from "../../sim/rules/types";
import {
  isCatalogEntryMainOnly,
  type ParamVersionCatalogLookup,
  type ParsedServeCouplingHint,
  resolveParamRuleVersion,
} from "../../sim/shared/paramVersionResolver";

export interface UnifiedCatalogLookup extends ParamVersionCatalogLookup {
  readonly getUnifiedParamByWikiParamId: (id: string) => UnifiedAscendParamEntry | null;
  readonly getUnifiedParamByAdditionalConfigPath: (path: string) => UnifiedAscendParamEntry | null;
  readonly mainOnlyAdditionalSubkeys: ReadonlySet<string>;
}

let resolvedCatalog: UnifiedCatalogLookup | undefined;
let catalogTask: Promise<UnifiedCatalogLookup> | undefined;

/**
 * 惰性加载统一参数目录单源（`src/sim/catalog/unifiedAscendCatalog.ts`），
 * 避免在静态首页/普通知识页的首屏包里提前拉入目录数据，同时确保参数页与嵌套子键全部与目录 1:1 对齐。
 */
export function loadParamVersionCatalog(): Promise<UnifiedCatalogLookup> {
  if (resolvedCatalog) return Promise.resolve(resolvedCatalog);
  if (!catalogTask) {
    catalogTask = import("../../sim/catalog/unifiedAscendCatalog").then((mod) => {
      const supportedInV034Leaves = new Set<string>();
      const mainOnlyLeaves = new Set<string>();
      for (const entry of mod.UNIFIED_ASCEND_CATALOG) {
        if (entry.origin !== "additional_config" || !entry.additionalConfigPath) continue;
        const leaf = entry.additionalConfigPath.split(".").at(-1);
        if (!leaf) continue;
        if (entry.statusByVersion["v0.34.0"] === "supported") {
          supportedInV034Leaves.add(leaf);
        } else if (isCatalogEntryMainOnly(entry)) {
          mainOnlyLeaves.add(leaf);
        }
      }
      const mainOnlyAdditionalSubkeys = new Set<string>();
      for (const leaf of mainOnlyLeaves) {
        if (!supportedInV034Leaves.has(leaf)) {
          mainOnlyAdditionalSubkeys.add(leaf);
        }
      }
      resolvedCatalog = {
        getUnifiedParamByWikiParamId: mod.getUnifiedParamByWikiParamId,
        getUnifiedParamByAdditionalConfigPath: mod.getUnifiedParamByAdditionalConfigPath,
        mainOnlyAdditionalSubkeys,
      };
      return resolvedCatalog;
    });
  }
  return catalogTask;
}

export function getResolvedParamVersionCatalog(): UnifiedCatalogLookup | undefined {
  return resolvedCatalog;
}

if (import.meta.env.MODE === "test") {
  await loadParamVersionCatalog();
}

/** Shared path-aware fence version resolver delegating to `src/sim/shared/paramVersionResolver.ts`. */
export function resolveWikiFenceRuleVersion(
  commandText: string,
  page?:
    | (Pick<RegistryEntry, "id" | "type" | "verified"> & { readonly summary?: string | undefined })
    | undefined,
  coupling?: ParsedServeCouplingHint | undefined,
): AscendTargetVersion {
  return resolveParamRuleVersion({
    commandText,
    page,
    coupling,
    catalog: resolvedCatalog,
  }).version;
}

export function isMainOnlyParamPage(
  page: Pick<RegistryEntry, "id" | "type" | "verified"> & { readonly summary?: string | undefined },
): boolean {
  return resolveWikiFenceRuleVersion("", page) === "main";
}
