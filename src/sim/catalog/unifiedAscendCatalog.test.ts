/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import matter from "gray-matter";
import { describe, expect, it } from "vitest";
import { parseVllmServeCommand } from "../doctor/cliParser";
import { ASCEND_KNOB_CATALOG } from "../knobs/ascendKnobCatalog";
import {
  UPSTREAM_KV_CACHE_DTYPES_BY_VERSION as ENGINE_KV_DTYPES,
  evaluateKnobRecipe,
} from "../knobs/knobConflictEngine";
import { DEFAULT_SANDBOX_CONTEXT } from "../knobs/types";
import {
  ALL_ASCEND_SOC_PROFILES,
  ascendFamilyToSocProfile,
  auditUnifiedCatalogIntegrity,
  evaluateUnifiedCouplingPredicates,
  evaluateUnifiedSilentRewrites,
  getUnifiedParamByAdditionalConfigPath,
  getUnifiedParamByCanonicalName,
  getUnifiedParamByCliFlag,
  getUnifiedParamByEnvVar,
  getUnifiedParamByKnobId,
  getUnifiedParamByWikiParamId,
  getUnifiedParamsBySoc,
  getUnifiedParamsByVersion,
  getUnifiedSilentRewritesForParam,
  resolveUnifiedDefault,
  socProfileToAscendFamily,
  UNIFIED_ASCEND_CATALOG,
  UNIFIED_KNOWN_NO_ARG_BOOL_FLAGS,
  UNIFIED_MAIN_ONLY_TOP_LEVEL_KEYS,
  UNIFIED_PARAM_VERSIONS,
  UNIFIED_SUBCONFIG_FIELD_TYPES,
  UNIFIED_TOP_LEVEL_FIELD_TYPES,
  UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET,
  type UnifiedParamTargetVersion,
  UPSTREAM_KV_CACHE_DTYPES_BY_VERSION,
} from "./unifiedAscendCatalog";

const WIKI_PARAMS_DIR = resolve(process.cwd(), "wiki/params");

function extractBracketJsonPath(ident: string): string | null {
  const parts = Array.from(ident.matchAll(/\["([^"]+)"\]/g), (m) => m[1]!).filter(Boolean);
  return parts.length > 0 ? parts.join(".") : null;
}

function parseVersionSupportFromWikiBody(
  body: string,
): Partial<Record<UnifiedParamTargetVersion, "supported" | "absent">> {
  const out: Partial<Record<UnifiedParamTargetVersion, "supported" | "absent">> = {};
  for (const version of UNIFIED_PARAM_VERSIONS) {
    const label = version === "main" ? "main" : `releases/${version}`;
    const escaped = label.replace(/[./]/g, "\\$&");
    const m = new RegExp(`\\|\\s*${escaped}\\s*\\|\\s*([^|]+)\\|`).exec(body);
    if (!m?.[1]) continue;
    const cell = m[1].trim();
    if (cell.startsWith("有")) out[version] = "supported";
    else if (cell.startsWith("无")) out[version] = "absent";
  }
  return out;
}

describe("Single-Source Unified Ascend Parameter & Coupling Catalog", () => {
  it("passes full internal referential & Pydantic schema integrity audit with zero errors", () => {
    const report = auditUnifiedCatalogIntegrity();
    expect(report.errors, `Catalog integrity errors:\n${report.errors.join("\n")}`).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.wikiParamEntries).toBeGreaterThanOrEqual(45);
    expect(report.knobBoundEntries).toBe(ASCEND_KNOB_CATALOG.length);
    expect(report.silentRewriteCount).toBeGreaterThanOrEqual(8);
    expect(report.couplingPredicateCount).toBeGreaterThanOrEqual(8);
  });

  it("reconciles 100% of wiki/params/*.md pages on disk (existence, JSON paths, defaults, and 4-version lineage)", () => {
    const mdFiles = readdirSync(WIKI_PARAMS_DIR)
      .filter((f) => f.endsWith(".md"))
      .sort();
    expect(mdFiles.length).toBeGreaterThanOrEqual(45);

    for (const file of mdFiles) {
      const raw = readFileSync(resolve(WIKI_PARAMS_DIR, file), "utf8");
      const parsed = matter(raw);
      const pageId = typeof parsed.data.id === "string" ? parsed.data.id.trim() : file.replace(/\.md$/, "");

      const entry = getUnifiedParamByWikiParamId(pageId);
      expect(entry, `Missing unified catalog entry for wiki/params/${file} (id=${pageId})`).not.toBeNull();
      if (!entry) continue;

      // 1. Verify 4-version lineage table matches entry.statusByVersion 1-to-1
      const wikiVersions = parseVersionSupportFromWikiBody(parsed.content);
      for (const ver of UNIFIED_PARAM_VERSIONS) {
        const expected = wikiVersions[ver];
        if (!expected) continue;
        expect(
          entry.statusByVersion[ver],
          `Version drift for ${pageId} @ ${ver}: wiki=${expected}, catalog=${entry.statusByVersion[ver]}`,
        ).toBe(expected);
      }

      // 2. Verify additional_config JSON path matches wiki `标识` cell when declared
      const identMatch = /\|\s*标识\s*\|\s*`([^`]+)`/.exec(parsed.content);
      if (identMatch?.[1] && identMatch[1].startsWith("additional_config[")) {
        const expectedDot = extractBracketJsonPath(identMatch[1]);
        expect(entry.additionalConfigPath, `additional_config path drift for ${pageId}`).toBe(expectedDot);
      }

      // 3. Verify static scalar default expression aligns when declared on a supported version
      const defMatch = /\|\s*默认表达式\s*\|\s*`([^`]+)`/.exec(parsed.content);
      if (defMatch?.[1]) {
        const rawDef = defMatch[1].trim();
        const firstSupported = UNIFIED_PARAM_VERSIONS.find((v) => entry.statusByVersion[v] === "supported");
        if (firstSupported) {
          const catDef = resolveUnifiedDefault(entry.canonicalName, firstSupported);
          if (rawDef === "True") expect(catDef).toBe(true);
          else if (rawDef === "False") expect(catDef).toBe(false);
          else if (rawDef === "None") expect(catDef).toBeNull();
          else if (/^-?\d+(?:\.\d+)?$/.test(rawDef)) expect(catDef).toBe(Number(rawDef));
          else if (/^'[^']+'$/.test(rawDef)) expect(catDef).toBe(rawDef.slice(1, -1));
        }
      }
    }
  });

  it("reconciles all active bindings in wiki/params/identities.json", () => {
    const raw = readFileSync(resolve(WIKI_PARAMS_DIR, "identities.json"), "utf8");
    const doc = JSON.parse(raw) as {
      bindings: readonly { pageId?: string; role: string; json_path: string }[];
    };
    const activeBindings = doc.bindings.filter((b) => b.role !== "not-param" && typeof b.pageId === "string");
    expect(activeBindings.length).toBeGreaterThanOrEqual(20);

    for (const binding of activeBindings) {
      const entry = getUnifiedParamByWikiParamId(binding.pageId!);
      expect(
        entry,
        `identities.json binding ${binding.json_path} -> ${binding.pageId} missing in unified catalog`,
      ).not.toBeNull();
    }
  });

  it("reconciles 100% of ASCEND_KNOB_CATALOG (95/95 knobs) with zero version/path/flag drift", () => {
    expect(ASCEND_KNOB_CATALOG.length).toBe(95);
    for (const knob of ASCEND_KNOB_CATALOG) {
      const unified = getUnifiedParamByKnobId(knob.id);
      expect(unified, `KnobRadar entry ${knob.id} missing in UNIFIED_ASCEND_CATALOG`).not.toBeNull();
      if (!unified) continue;
      expect(knob.statusByVersion).toEqual(unified.statusByVersion);
      if (unified.origin === "additional_config" && unified.additionalConfigPath) {
        expect(knob.jsonPath).toBe(unified.additionalConfigPath);
      }
      if (unified.cliFlag) {
        expect(knob.cliFlag).toBe(unified.cliFlag);
      }
    }

    // Regression guard: enable_mc2_hierarchy_comm removed in v0.34.0/main (aligned with ascendConfigSchemaKeys)
    const mc2Hier = getUnifiedParamByKnobId("cfg_enable_mc2_hierarchy_comm");
    expect(mc2Hier?.statusByVersion).toEqual({
      "v0.30.0": "supported",
      "v0.32.0rc": "supported",
      "v0.34.0": "absent",
      main: "absent",
    });
  });

  it("drives knobConflictEngine KV cache dtype allowlists and aligns cross-knob coupling predicates", () => {
    // Referential identity proves single-source wiring
    expect(ENGINE_KV_DTYPES).toBe(UPSTREAM_KV_CACHE_DTYPES_BY_VERSION);
    expect(UPSTREAM_KV_CACHE_DTYPES_BY_VERSION["v0.30.0"].has("octave_k3v4")).toBe(false);
    expect(UPSTREAM_KV_CACHE_DTYPES_BY_VERSION["v0.34.0"].has("octave_k3v4")).toBe(true);

    // Cross-knob predicate parity: enable_npugraph_ex silent downgrade on 310P & PIECEWISE
    const npuFindings = evaluateUnifiedCouplingPredicates({
      ...DEFAULT_SANDBOX_CONTEXT,
      ppSize: 1,
      soc: "310P",
      graphMode: "FULL_DECODE_ONLY",
      selections: { cfg_enable_npugraph_ex: true },
    });
    expect(npuFindings.some((f) => f.predicateId === "cp-npugraph-ex-downgrade")).toBe(true);
    const engineNpu = evaluateKnobRecipe(
      { ...DEFAULT_SANDBOX_CONTEXT, soc: "310P", graphMode: "FULL_DECODE_ONLY" },
      { cfg_enable_npugraph_ex: true },
    );
    expect(engineNpu.silentResets.length).toBeGreaterThan(0);

    // Cross-knob predicate parity: enable_static_kernel=true + enable_npugraph_ex=false -> blocker
    const staticFindings = evaluateUnifiedCouplingPredicates({
      ...DEFAULT_SANDBOX_CONTEXT,
      ppSize: 1,
      selections: { cfg_enable_static_kernel: true, cfg_enable_npugraph_ex: false },
    });
    expect(staticFindings.some((f) => f.predicateId === "cp-static-kernel-requires-npugraph-ex")).toBe(true);
    const engineStatic = evaluateKnobRecipe(DEFAULT_SANDBOX_CONTEXT, {
      cfg_enable_static_kernel: true,
      cfg_enable_npugraph_ex: false,
    });
    expect(engineStatic.blockers.length).toBeGreaterThan(0);

    // Cross-knob predicate parity: enable_fused_mc2=3 on A2 v0.34.0 -> blocker; A3 v0.34.0 -> allowed
    const mc2FindingsA2 = evaluateUnifiedCouplingPredicates({
      ...DEFAULT_SANDBOX_CONTEXT,
      ppSize: 1,
      version: "v0.34.0",
      soc: "A2",
      selections: { cfg_enable_fused_mc2: 3 },
    });
    expect(mc2FindingsA2.some((f) => f.predicateId === "cp-fused-mc2-3-a5-only")).toBe(true);

    const mc2FindingsA3 = evaluateUnifiedCouplingPredicates({
      ...DEFAULT_SANDBOX_CONTEXT,
      ppSize: 1,
      version: "v0.34.0",
      soc: "A3",
      selections: { cfg_enable_fused_mc2: 3 },
    });
    expect(mc2FindingsA3.some((f) => f.predicateId === "cp-fused-mc2-3-a5-only")).toBe(false);

    // Cross-knob predicate parity: enable_balance_scheduling on PD decode -> blocker
    const pdFindings = evaluateUnifiedCouplingPredicates({
      ...DEFAULT_SANDBOX_CONTEXT,
      ppSize: 1,
      pdRole: "decode",
      selections: { cfg_balance_scheduling: true },
    });
    expect(pdFindings.some((f) => f.predicateId === "cp-balance-vs-recompute-pd-role")).toBe(true);
  });

  it("drives cliParser no-arg boolean flags and exposes fast O(1) catalog lookups across SoCs & versions", () => {
    expect(UNIFIED_KNOWN_NO_ARG_BOOL_FLAGS.has("--enable-eplb")).toBe(true);
    expect(UNIFIED_KNOWN_NO_ARG_BOOL_FLAGS.has("--async-scheduling")).toBe(true);
    expect(UNIFIED_KNOWN_NO_ARG_BOOL_FLAGS.has("--disable-log-requests")).toBe(true);

    const parsed = parseVllmServeCommand(
      `vllm serve Qwen/Qwen3-30B-A3B --tensor-parallel-size 4 --enable-expert-parallel --enable-eplb --async-scheduling --additional-config '{"fp8_mode":"mxfp8"}'`,
      { version: "v0.34.0" },
    );
    expect(parsed.parseDiagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(parsed.couplingInput.tpSize).toBe(4);
    expect(parsed.couplingInput.enableExpertParallel).toBe(true);

    // Verify SoC mapping & lookups
    for (const soc of ALL_ASCEND_SOC_PROFILES) {
      const fam = socProfileToAscendFamily(soc);
      expect(ascendFamilyToSocProfile(fam)).toBe(soc);
      expect(getUnifiedParamsBySoc(soc).length).toBeGreaterThan(20);
    }
    expect(getUnifiedParamByEnvVar("HCCL_BUFFSIZE")?.canonicalName).toBe("env.HCCL_BUFFSIZE");
    expect(getUnifiedParamByCliFlag("--kv-cache-dtype")?.knobId).toBe("cli_kv_cache_dtype");
    expect(
      getUnifiedParamByAdditionalConfigPath("ascend_compilation_config.enable_npugraph_ex")?.wikiParamPageId,
    ).toBe("enable-npugraph-ex-ffc890dd7afe");
    expect(
      getUnifiedSilentRewritesForParam("additional_config.weight_nz_mode").length,
    ).toBeGreaterThanOrEqual(1);
    expect(getUnifiedParamByCanonicalName("additional_config.fp8_mode")?.supportedSocs).toEqual(["950DT"]);
    expect(getUnifiedParamsByVersion("main").length).toBeGreaterThan(
      getUnifiedParamsByVersion("v0.30.0").length,
    );
    expect(UNIFIED_ASCEND_CATALOG.length).toBeGreaterThanOrEqual(220);

    // Verify single-source catalog-derived schema invariants directly (legacy duplicate tables deleted)
    for (const ver of UNIFIED_PARAM_VERSIONS) {
      expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET[ver].size).toBeGreaterThanOrEqual(60);
      expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET[ver].has("ascend_compilation_config")).toBe(true);
      expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET[ver].has("weight_nz_mode")).toBe(true);
    }
    expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET["v0.30.0"].has("enable_mc2_hierarchy_comm")).toBe(true);
    expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET["v0.34.0"].has("enable_mc2_hierarchy_comm")).toBe(false);
    expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET["v0.34.0"].has("kv_trace")).toBe(true);
    expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET.main.has("operator_timeout_ms")).toBe(true);
    expect(UNIFIED_MAIN_ONLY_TOP_LEVEL_KEYS).toContain("fp8_mode");
    expect(UNIFIED_MAIN_ONLY_TOP_LEVEL_KEYS).toContain("operator_timeout_ms");
    expect(UNIFIED_MAIN_ONLY_TOP_LEVEL_KEYS.length).toBeGreaterThanOrEqual(12);
    expect(Object.keys(UNIFIED_TOP_LEVEL_FIELD_TYPES).length).toBeGreaterThanOrEqual(40);
    expect(UNIFIED_TOP_LEVEL_FIELD_TYPES.weight_nz_mode).toEqual({ intEnum: [0, 1, 2] });
    expect(UNIFIED_TOP_LEVEL_FIELD_TYPES.fp8_mode).toEqual(["mxfp8", "native"]);
    expect(Object.keys(UNIFIED_SUBCONFIG_FIELD_TYPES).length).toBeGreaterThanOrEqual(18);
    expect(UNIFIED_SUBCONFIG_FIELD_TYPES.ascend_compilation_config?.enable_npugraph_ex).toBe("bool");
    expect(UNIFIED_SUBCONFIG_FIELD_TYPES.dyntra_lb_config?.mode).toEqual(["static", "dynamic"]);

    // Verify production delegation of unified coupling & silent-rewrite rules + widened KnobSandboxContext topology
    const wideRes = evaluateKnobRecipe(
      { ...DEFAULT_SANDBOX_CONTEXT, tpSize: 32, dpSize: 16, ppSize: 8, pdRole: "decode" },
      { cfg_balance_scheduling: true, cfg_mc2_comm_alg: "hierarchy", cfg_enable_fused_mc2: 1 },
    );
    expect(wideRes.blockers.map((b) => b.id)).toContain("rule-mc2-hierarchy-fused-mutex");
    expect(wideRes.blockers.map((b) => b.id)).toContain("rule-balance-scheduling-pd-blocker");
    const srMatches = evaluateUnifiedSilentRewrites({
      ...DEFAULT_SANDBOX_CONTEXT,
      ppSize: 1,
      graphMode: "PIECEWISE",
      selections: { cfg_enable_npugraph_ex: true },
    });
    expect(srMatches.some((m) => m.rule.id === "sr-npugraph-ex-graph-or-310p")).toBe(true);
  });
});
