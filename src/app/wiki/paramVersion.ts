import type { RegistryEntry } from "../../content/wiki/schema";

/**
 * 在 v0.30.0 尚不存在、仅自 v0.32.0rc / v0.34.0 / main 起引入的参数页清单。
 *
 * 全站 45 篇参数页均在四条源码分支（含 releases/v0.30.0）上做过存在性核验，因此 frontmatter 的
 * `verified` 字段普遍包含 `"releases/v0.30.0"`（代表“已在 v0.30.0 核实其不存在/行为”），不能再单靠
 * `!verified.includes("releases/v0.30.0")` 判断参数是否仅在后续版本可用。
 */
export const POST_V030_PARAM_PAGE_IDS: ReadonlySet<string> = new Set([
  "shared-engram-31bf0d820403",
  "quantized-all-reduce-config-3cc69e492011",
  "kv-pool-range-debug-83e8b165addd",
  "runtime-config-abb228bbf148",
  "runtime-config-hot-reload-9c9ab794933a",
  "megamoe-shared-expert-fusion-5a99901d47e6",
  "gdn-internal-prefill-checkpoints-50f5ac80d583",
  "store-port-base-3f61bb2f7c15",
  "expert-offload-config-5bf72137ecdd",
  "expert-placement-path-0a04e2307bf9",
  "fp8-mode-cc9d1189e501",
  "mode-11ac6282423a",
]);

/** 匹配参数页摘要开头的“v0.32.0rc 起 / v0.34.0 起 / v0.34.0 与 main 新增 / main 分支新增”声明。 */
const POST_V030_SUMMARY_RE = /^(?:main\s*分支新增|v0\.3[2-9](?:\.\d+)?(?:rc)?\s*(?:起|与\s*main\s*新增))/i;

/** 匹配仅 v0.34.0 / main 才支持的嵌套子键（`cliParser` 的顶层 `mainOnlyAdditionalConfigKeys` 不含此类子键）。 */
export const POST_V030_COMMAND_SUBKEY_RE =
  /["'](?:store_port_base|use_fused_overlap|expert_offload_config|expert_placement_path|fp8_mode)["']\s*:/;

export function isPostV030ParamPage(
  page: Pick<RegistryEntry, "id" | "type" | "verified"> & { readonly summary?: string | undefined },
): boolean {
  if (page.verified.includes("main") && !page.verified.includes("releases/v0.30.0")) {
    return true;
  }
  if (POST_V030_PARAM_PAGE_IDS.has(page.id)) {
    return true;
  }
  if (page.type === "param" && page.summary && POST_V030_SUMMARY_RE.test(page.summary.trim())) {
    return true;
  }
  return false;
}
