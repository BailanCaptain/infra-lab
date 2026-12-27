import type { RegistryEntry } from "../../content/wiki/schema";
import type { UnifiedAscendParamEntry } from "../../sim/catalog/unifiedAscendCatalog";

type UnifiedCatalogLookup = {
  readonly getUnifiedParamByWikiParamId: (id: string) => UnifiedAscendParamEntry | null;
  readonly getUnifiedParamByAdditionalConfigPath: (path: string) => UnifiedAscendParamEntry | null;
  readonly postV030AdditionalSubkeys: ReadonlySet<string>;
};

let resolvedCatalog: UnifiedCatalogLookup | undefined;
let catalogTask: Promise<UnifiedCatalogLookup> | undefined;

function isCatalogEntryPostV030(entry: UnifiedAscendParamEntry): boolean {
  return (
    entry.statusByVersion["v0.30.0"] !== "supported" &&
    (entry.statusByVersion["v0.32.0rc"] === "supported" ||
      entry.statusByVersion["v0.34.0"] === "supported" ||
      entry.statusByVersion.main === "supported")
  );
}

/**
 * 惰性加载统一参数目录单源（`src/sim/catalog/unifiedAscendCatalog.ts`），
 * 避免在静态首页/普通知识页的首屏包里提前拉入目录数据，同时确保 45 篇参数页与嵌套子键全部与目录 1:1 对齐。
 */
export function loadParamVersionCatalog(): Promise<UnifiedCatalogLookup> {
  if (resolvedCatalog) return Promise.resolve(resolvedCatalog);
  if (!catalogTask) {
    catalogTask = import("../../sim/catalog/unifiedAscendCatalog").then((mod) => {
      const supportedInV030Leaves = new Set<string>();
      const postV030Leaves = new Set<string>();
      for (const entry of mod.UNIFIED_ASCEND_CATALOG) {
        if (entry.origin !== "additional_config" || !entry.additionalConfigPath) continue;
        const leaf = entry.additionalConfigPath.split(".").at(-1);
        if (!leaf) continue;
        if (entry.statusByVersion["v0.30.0"] === "supported") {
          supportedInV030Leaves.add(leaf);
        } else if (isCatalogEntryPostV030(entry)) {
          postV030Leaves.add(leaf);
        }
      }
      const postV030AdditionalSubkeys = new Set<string>();
      for (const leaf of postV030Leaves) {
        if (!supportedInV030Leaves.has(leaf)) {
          postV030AdditionalSubkeys.add(leaf);
        }
      }
      resolvedCatalog = {
        getUnifiedParamByWikiParamId: mod.getUnifiedParamByWikiParamId,
        getUnifiedParamByAdditionalConfigPath: mod.getUnifiedParamByAdditionalConfigPath,
        postV030AdditionalSubkeys,
      };
      return resolvedCatalog;
    });
  }
  return catalogTask;
}

if (import.meta.env.MODE === "test") {
  await loadParamVersionCatalog();
}

/** 匹配参数页摘要开头的“v0.32.0rc 起 / v0.34.0 起 / v0.34.0 与 main 新增 / main 分支新增”声明（仅作未加载目录前的同步兜底）。 */
const POST_V030_SUMMARY_RE = /^(?:main\s*分支新增|v0\.3[2-9](?:\.\d+)?(?:rc)?\s*(?:起|与\s*main\s*新增))/i;

/** 匹配仅 v0.34.0 / main 才支持的嵌套子键（目录未完成懒加载时的兜底；不含 v0.30.0 已支持的 `use_fused_overlap`）。 */
export const POST_V030_COMMAND_SUBKEY_RE =
  /["'](?:store_port_base|expert_offload_config|expert_placement_path|fp8_mode|npu_op_timeout_seconds)["']\s*:/;

const JSON_PROP_KEY_RE = /["']([a-zA-Z_][a-zA-Z0-9_.]*)["']\s*:/g;

/** 判断命令文本中的 `--additional-config` JSON 是否包含仅在 v0.30.0 之后版本才支持的键或嵌套子键。 */
export function hasPostV030AdditionalConfigSubkey(commandText: string): boolean {
  if (!resolvedCatalog) {
    return POST_V030_COMMAND_SUBKEY_RE.test(commandText);
  }
  JSON_PROP_KEY_RE.lastIndex = 0;
  let match = JSON_PROP_KEY_RE.exec(commandText);
  while (match !== null) {
    const key = match[1]!;
    const exact = resolvedCatalog.getUnifiedParamByAdditionalConfigPath(key);
    if (exact) {
      if (isCatalogEntryPostV030(exact)) return true;
    } else if (resolvedCatalog.postV030AdditionalSubkeys.has(key)) {
      return true;
    }
    match = JSON_PROP_KEY_RE.exec(commandText);
  }
  return false;
}

export function isPostV030ParamPage(
  page: Pick<RegistryEntry, "id" | "type" | "verified"> & { readonly summary?: string | undefined },
): boolean {
  if (resolvedCatalog) {
    const entry = resolvedCatalog.getUnifiedParamByWikiParamId(page.id);
    if (entry) {
      return isCatalogEntryPostV030(entry);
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
