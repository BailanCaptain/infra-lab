import type { RegistryEntry } from "../../content/wiki/schema";
import type { UnifiedAscendParamEntry } from "../../sim/catalog/unifiedAscendCatalog";
import type { AscendTargetVersion } from "../../sim/rules/types";
import {
  isCatalogEntryMainOnly,
  isCatalogEntryV034Plus,
  type ParamVersionCatalogLookup,
  type ParsedServeCouplingHint,
  resolveParamRuleVersion,
} from "../../sim/shared/paramVersionResolver";

export interface UnifiedCatalogLookup extends ParamVersionCatalogLookup {
  readonly getUnifiedParamByWikiParamId: (id: string) => UnifiedAscendParamEntry | null;
  readonly getUnifiedParamByAdditionalConfigPath: (path: string) => UnifiedAscendParamEntry | null;
  readonly postV030AdditionalSubkeys: ReadonlySet<string>;
  readonly postBaselineAdditionalSubkeys: ReadonlySet<string>;
  readonly mainOnlyAdditionalSubkeys: ReadonlySet<string>;
}

let resolvedCatalog: UnifiedCatalogLookup | undefined;
let catalogTask: Promise<UnifiedCatalogLookup> | undefined;

function isCatalogEntryPostV030(entry: UnifiedAscendParamEntry): boolean {
  const statusMap = entry.statusByVersion as Readonly<Record<string, string | undefined>>;
  return (
    statusMap["v0.30.0"] !== "supported" &&
    (statusMap["v0.32.0rc"] === "supported" ||
      statusMap["v0.34.0"] === "supported" ||
      statusMap.main === "supported")
  );
}

/**
 * 惰性加载统一参数目录单源（`src/sim/catalog/unifiedAscendCatalog.ts`），
 * 避免在静态首页/普通知识页的首屏包里提前拉入目录数据，同时确保参数页与嵌套子键全部与目录 1:1 对齐。
 */
export function loadParamVersionCatalog(): Promise<UnifiedCatalogLookup> {
  if (resolvedCatalog) return Promise.resolve(resolvedCatalog);
  if (!catalogTask) {
    catalogTask = import("../../sim/catalog/unifiedAscendCatalog").then((mod) => {
      const supportedInV030Leaves = new Set<string>();
      const supportedInV034Leaves = new Set<string>();
      const postV030Leaves = new Set<string>();
      const mainOnlyLeaves = new Set<string>();
      for (const entry of mod.UNIFIED_ASCEND_CATALOG) {
        if (entry.origin !== "additional_config" || !entry.additionalConfigPath) continue;
        const leaf = entry.additionalConfigPath.split(".").at(-1);
        if (!leaf) continue;
        const statusMap = entry.statusByVersion as Readonly<Record<string, string | undefined>>;
        if (statusMap["v0.30.0"] === "supported") {
          supportedInV030Leaves.add(leaf);
        } else if (isCatalogEntryPostV030(entry)) {
          postV030Leaves.add(leaf);
        }
        if (statusMap["v0.34.0"] === "supported") {
          supportedInV034Leaves.add(leaf);
        } else if (isCatalogEntryMainOnly(entry)) {
          mainOnlyLeaves.add(leaf);
        }
      }
      const postV030AdditionalSubkeys = new Set<string>();
      for (const leaf of postV030Leaves) {
        if (!supportedInV030Leaves.has(leaf)) {
          postV030AdditionalSubkeys.add(leaf);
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
        postV030AdditionalSubkeys,
        postBaselineAdditionalSubkeys: postV030AdditionalSubkeys,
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

/** 匹配参数页摘要开头的“v0.32.0rc 起 / v0.34.0 起 / v0.34.0 与 main 新增 / main 分支新增”声明（仅作未加载目录前的同步兜底）。 */
const POST_V030_SUMMARY_RE = /^(?:main\s*分支新增|v0\.3[2-9](?:\.\d+)?(?:rc)?\s*(?:起|与\s*main\s*新增))/i;

/** 匹配仅 v0.34.0 / main 才支持的嵌套子键（目录未完成懒加载时的兜底；不含 v0.30.0 已支持的 `use_fused_overlap`）。 */
export const POST_V030_COMMAND_SUBKEY_RE =
  /["'](?:store_port_base|expert_offload_config|expert_placement_path|fp8_mode|npu_op_timeout_seconds|kv_trace|shared_engram)["']\s*:/;

/** Shared path-aware fence version resolver delegating to `src/sim/rules/paramVersionResolver.ts`. */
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

/** 判断命令文本中的 `--additional-config` JSON 是否包含仅在 v0.30.0 之后版本才支持的键或嵌套子键。 */
export function hasPostV030AdditionalConfigSubkey(commandText: string): boolean {
  if (!resolvedCatalog) {
    return POST_V030_COMMAND_SUBKEY_RE.test(commandText);
  }
  const resolved = resolveParamRuleVersion({
    commandText,
    catalog: resolvedCatalog,
    activeWindow: ["v0.30.0", "v0.32.0rc", "v0.34.0", "main"],
  });
  return (resolved.version as string) !== "v0.30.0";
}

export function isPostV030ParamPage(
  page: Pick<RegistryEntry, "id" | "type" | "verified"> & { readonly summary?: string | undefined },
): boolean {
  if (resolvedCatalog) {
    const entry = resolvedCatalog.getUnifiedParamByWikiParamId(page.id);
    if (entry) {
      return isCatalogEntryPostV030(entry) || isCatalogEntryV034Plus(entry);
    }
  }
  if (page.verified.includes("main") && !page.verified.includes("releases/v0.30.0")) {
    return true;
  }
  if (page.type === "param" && page.summary && POST_V030_SUMMARY_RE.test(page.summary.trim())) {
    return true;
  }
  return false;
}
