import { describe, expect, it } from "vitest";
import { catalog, getCatalogModel } from "./catalog";
import {
  ARCHIVE_CATALOG_MODEL_IDS,
  getCatalogVisibilityTier,
  HIDDEN_CATALOG_MODEL_IDS,
  PRIMARY_CATALOG_MODEL_IDS,
  selectVisibleCatalogModels,
} from "./catalogTier";
import { ascendSupport } from "./support";
import { matrixRepos } from "./support/identity";

describe("catalogTier — 23 + 14 + 6 = 43 strict visibility partition", () => {
  it("partitions the entire 43-model catalog into mutually exclusive primary/archive/hidden tiers", () => {
    expect(PRIMARY_CATALOG_MODEL_IDS).toHaveLength(23);
    expect(ARCHIVE_CATALOG_MODEL_IDS).toHaveLength(14);
    expect(HIDDEN_CATALOG_MODEL_IDS).toHaveLength(6);
    expect(
      PRIMARY_CATALOG_MODEL_IDS.length + ARCHIVE_CATALOG_MODEL_IDS.length + HIDDEN_CATALOG_MODEL_IDS.length,
    ).toBe(43);
    expect(catalog).toHaveLength(43);

    const allTierIds = [
      ...PRIMARY_CATALOG_MODEL_IDS,
      ...ARCHIVE_CATALOG_MODEL_IDS,
      ...HIDDEN_CATALOG_MODEL_IDS,
    ];
    const uniqueTierIds = new Set<string>(allTierIds);
    expect(uniqueTierIds.size).toBe(43);

    const catalogIds = new Set(catalog.map((m) => m.id));
    for (const id of catalogIds) {
      expect(uniqueTierIds.has(id), `catalog model ${id} missing from catalogTier`).toBe(true);
    }
    for (const id of uniqueTierIds) {
      expect(catalogIds.has(id), `tier model ${id} not found in catalog`).toBe(true);
    }

    for (const id of PRIMARY_CATALOG_MODEL_IDS) {
      expect(getCatalogVisibilityTier(id)).toBe("primary");
    }
    for (const id of ARCHIVE_CATALOG_MODEL_IDS) {
      expect(getCatalogVisibilityTier(id)).toBe("archive");
    }
    for (const id of HIDDEN_CATALOG_MODEL_IDS) {
      expect(getCatalogVisibilityTier(id)).toBe("hidden");
    }
  });

  it("exposes primary models by default, reveals archive when toggled, and always retains activeModelId", () => {
    const primaryOnly = selectVisibleCatalogModels(catalog);
    expect(primaryOnly).toHaveLength(23);
    expect(primaryOnly.some((m) => m.id === "deepseek-v4-1-flash-1017")).toBe(true);
    expect(primaryOnly.some((m) => m.id === "deepseek-v4-1-flash")).toBe(false);
    expect(primaryOnly.some((m) => m.id === "qwen3-0.6b")).toBe(false);
    expect(primaryOnly.some((m) => m.id === "engram-conditional")).toBe(false);

    const withArchive = selectVisibleCatalogModels(catalog, { includeArchive: true });
    expect(withArchive).toHaveLength(37);
    expect(withArchive.some((m) => m.id === "qwen3-0.6b")).toBe(true);
    expect(withArchive.some((m) => m.id === "deepseek-v3.2")).toBe(true);
    expect(withArchive.some((m) => m.id === "engram-conditional")).toBe(false);

    const withHiddenActive = selectVisibleCatalogModels(catalog, {
      includeArchive: false,
      activeModelId: "deepseek-v4-1-flash",
    });
    expect(withHiddenActive).toHaveLength(24);
    expect(withHiddenActive.some((m) => m.id === "deepseek-v4-1-flash")).toBe(true);

    // Switching away from an initial deep-linked archive/hidden model retains both initial and active IDs
    const withInitialAndActive = selectVisibleCatalogModels(catalog, {
      includeArchive: false,
      activeModelId: "qwen3-8b",
      extraModelIds: ["qwen3-0.6b", "qwen3-8b", undefined],
    });
    expect(withInitialAndActive).toHaveLength(24);
    expect(withInitialAndActive.some((m) => m.id === "qwen3-0.6b")).toBe(true);
    expect(withInitialAndActive.some((m) => m.id === "qwen3-8b")).toBe(true);
  });

  it("matches Qwen4-35B-A3B (Experimental) in support matrix on main for A3 and 950DT", () => {
    expect(matrixRepos("Qwen4-35B-A3B (Experimental)")).toEqual(["Qwen/Qwen4-35B-A3B"]);
    expect(matrixRepos("Hy4-preview (Experimental)")).toEqual([]);

    const qwen4 = getCatalogModel("qwen4-35b-a3b")!;
    expect(qwen4).toBeDefined();
    const basePool = {
      cardId: "a3-die64g" as const,
      instanceCount: 1,
      weightPrecision: "bf16" as const,
      kvCacheDtype: "auto" as const,
      tpSize: 4,
      ppSize: 1,
      dpSize: 1,
      pcpSize: 1,
      dcpSize: 1,
      enableEp: true,
      gpuMemoryUtilization: 0.9,
      maxModelLen: 16384,
      maxNumBatchedTokens: 8192,
      maxNumSeqs: 64,
      cudagraphMode: "PIECEWISE" as const,
    };
    expect(ascendSupport(qwen4, "main", basePool, false).state).toBe("experimental");
    expect(ascendSupport(qwen4, "main", { ...basePool, cardId: "950dt-128g" }, false).state).toBe(
      "experimental",
    );
    expect(ascendSupport(qwen4, "v0.34.0", basePool, false).state).toBe("unknown");
  });
});
