import type { Model } from "./catalog";

export type CatalogVisibilityTier = "primary" | "archive" | "hidden";

/** Curated active models shown by default in the workbench picker and embedded calculator (23). */
export const PRIMARY_CATALOG_MODEL_IDS = [
  // DeepSeek (3)
  "deepseek-v4-1-flash-1017",
  "deepseek-v4-flash-0731",
  "deepseek-v4-pro-0813",
  // Qwen (11)
  "qwen3-8b",
  "qwen3-30b-a3b",
  "qwen3.5-397b-a17b",
  "qwen3.8-flash-next",
  "qwen4-35b-a3b",
  "qwen3.6-35b-a3b",
  "qwen3.8-27b",
  "qwen3.6-27b",
  "qwen3.5-27b",
  "qwen3-32b",
  "qwen3-vl-30b-a3b-instruct",
  // GLM (4)
  "glm-5-3-flash",
  "glm-5.3",
  "glm-5.2",
  "glm-5.1",
  // Kimi (3)
  "kimi-k3.1-pro",
  "kimi-k3",
  "kimi-k2.6",
  // MiniMax (2)
  "minimax-m3.1-flash",
  "minimax-m3",
] as const;

/** Historical benchmarks, 310P edge sizes, and teaching smoke-test models revealed via archive toggle (14). */
export const ARCHIVE_CATALOG_MODEL_IDS = [
  "qwen3-0.6b",
  "deepseek-v3-mla",
  "deepseek-v3.2",
  "deepseek-r1",
  "deepseek-v3.1",
  "deepseek-v2-lite",
  "qwen3-235b-a22b",
  "qwen3-coder-30b-a3b-instruct",
  "qwen3.5-35b-a3b",
  "qwen3-4b",
  "qwen3.5-4b",
  "qwen3.5-9b",
  "qwen3-14b",
  "qwen3-vl-8b-instruct",
] as const;

/** Internal synthetic demos and unsuffixed duplicate checkpoints hidden from picker UI (6). */
export const HIDDEN_CATALOG_MODEL_IDS = [
  // Wave 4 synthetic architecture examples (3)
  "hybrid-kda-gqa",
  "csa2-sparse-mla",
  "engram-conditional",
  // Old unsuffixed DeepSeek V4 checkpoints superseded by dated ModelSlim-bound snapshots (3)
  "deepseek-v4-1-flash",
  "deepseek-v4-flash",
  "deepseek-v4-pro",
] as const;

const PRIMARY_SET = new Set<string>(PRIMARY_CATALOG_MODEL_IDS);
const PRIMARY_RANK = new Map<string, number>(PRIMARY_CATALOG_MODEL_IDS.map((id, idx) => [id, idx]));
const ARCHIVE_SET = new Set<string>(ARCHIVE_CATALOG_MODEL_IDS);
const HIDDEN_SET = new Set<string>(HIDDEN_CATALOG_MODEL_IDS);

export function getCatalogVisibilityTier(modelId: string): CatalogVisibilityTier {
  if (PRIMARY_SET.has(modelId)) return "primary";
  if (ARCHIVE_SET.has(modelId)) return "archive";
  if (HIDDEN_SET.has(modelId)) return "hidden";
  return "hidden";
}

export function getPrimaryCatalogRank(modelId: string): number | undefined {
  return PRIMARY_RANK.get(modelId);
}

export function isPrimaryCatalogModel(modelId: string): boolean {
  return PRIMARY_SET.has(modelId);
}

export function isArchiveCatalogModel(modelId: string): boolean {
  return ARCHIVE_SET.has(modelId);
}

export function selectVisibleCatalogModels(
  models: readonly Model[],
  options?: {
    readonly includeArchive?: boolean | undefined;
    readonly activeModelId?: string | undefined;
    readonly extraModelIds?: readonly (string | undefined)[] | undefined;
  },
): Model[] {
  const includeArchive = Boolean(options?.includeArchive);
  const pinnedIds = new Set<string>();
  if (options?.activeModelId) pinnedIds.add(options.activeModelId);
  if (options?.extraModelIds) {
    for (const id of options.extraModelIds) {
      if (id) pinnedIds.add(id);
    }
  }
  return models.filter((m) => {
    if (pinnedIds.has(m.id)) return true;
    const tier = getCatalogVisibilityTier(m.id);
    return tier === "primary" || (includeArchive && tier === "archive");
  });
}
