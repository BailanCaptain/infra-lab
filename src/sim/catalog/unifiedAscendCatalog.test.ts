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
import { resolveParamRuleVersion } from "../shared/paramVersionResolver";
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
  UPSTREAM_KV_CACHE_DTYPES_BY_VERSION,
} from "./unifiedAscendCatalog";

const WIKI_PARAMS_DIR = resolve(process.cwd(), "wiki/params");

const EXPECTED_PARAM_IDS = [
  "absolute-balance-threshold-71578a0c428d",
  "ascend-compilation-config-96a1ca690f23",
  "ascend-warmup-config-67c96ed9ab5c",
  "combine-quant-mode-2a3f7cd47997",
  "cross-node-transfer-limit-06ee92260b7a",
  "enable-cpu-binding-f0fbd89fe35b",
  "enable-force-eplb-b7ec3661121f",
  "enable-fused-mc2-782bf6f2bf48",
  "enable-mlapo-e6204d2b22cd",
  "enable-npugraph-ex-ffc890dd7afe",
  "enable-pcp-embedding-lmhead-weight-sharding-91c5a17a08c9",
  "enable-pcp-o-proj-weight-sharding-8528cf5af9c6",
  "enable-prefill-mc2-82966213202e",
  "enable-shared-expert-dp-e8a35741ca23",
  "enable-static-kernel-0a7b93dc8b97",
  "enable-super-kernel-ce990e186bfa",
  "expert-offload-config-5bf72137ecdd",
  "expert-placement-path-0a04e2307bf9",
  "finegrained-tp-config-05b83fcdcf7d",
  "fp8-mode-cc9d1189e501",
  "fuse-norm-quant-65db0ee6a4f3",
  "gdn-internal-prefill-checkpoints-50f5ac80d583",
  "kv-pool-range-debug-83e8b165addd",
  "kv-trace-7927dd9521ca",
  "kvpp-config-0445bd352140",
  "load-risk-quantile-d89a080ba048",
  "load-window-bins-cc21068b082d",
  "mc2-comm-alg-c644846386be",
  "megamoe-shared-expert-fusion-5a99901d47e6",
  "mode-11ac6282423a",
  "multistream-engram-overlap-29113aa3f8fc",
  "multistream-overlap-shared-expert-8d7558953faf",
  "npu-op-timeout-seconds-b0b26172f243",
  "placement-search-backtrack-limit-82b03cef98b0",
  "quantized-all-reduce-config-3cc69e492011",
  "rank-transfer-limit-99529b37d91d",
  "relative-balance-threshold-bcbc40e7dc87",
  "replica-search-beam-size-6556d1650a62",
  "replica-search-num-stages-e4b10925ff97",
  "replica-search-radius-cd3118b5aae5",
  "rl-config-53bb8010d58c",
  "runtime-config-abb228bbf148",
  "runtime-config-hot-reload-9c9ab794933a",
  "runtime-config-path-e23e596c2a2e",
  "sfa-dcp-force-tmajor-restore-6d9c266d3ece",
  "shared-engram-31bf0d820403",
  "size-40a1c2ca47b8",
  "sparse-kv-offload-config-81220056e53e",
  "stair-config-cca9e594a052",
  "store-port-base-3f61bb2f7c15",
  "use-fused-overlap-75a180fff6ab",
  "use-layerwise-b475778cd352",
  "weight-nz-mode-b9cf06865b95",
  "xlite-graph-config-cd5386561912",
];

const catalogIds = UNIFIED_ASCEND_CATALOG.flatMap((e) => e.wikiParamPageId ?? []).sort();

function extractBracketJsonPath(ident: string): string | null {
  const parts = Array.from(ident.matchAll(/\["([^"]+)"\]/g), (m) => m[1]!).filter(Boolean);
  return parts.length > 0 ? parts.join(".") : null;
}

function parseVersionSupportFromWikiBody(body: string) {
  const rows = Array.from(body.matchAll(/^\|\s*(?:releases\/)?(v[\d.]+\w*|main)\s*\|\s*([有无])[^|]*\|/gm));
  return rows.map(([, version, status]) => [version, status === "有" ? "supported" : "absent"]);
}

describe("Single-Source Unified Ascend Parameter & Coupling Catalog", () => {
  it("passes full internal referential & Pydantic schema integrity audit with zero errors", () => {
    const report = auditUnifiedCatalogIntegrity();
    expect(report.errors, `Catalog integrity errors:\n${report.errors.join("\n")}`).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.wikiParamEntries).toBe(54);
    expect(catalogIds).toEqual(EXPECTED_PARAM_IDS);
    expect(UNIFIED_PARAM_VERSIONS).toEqual(["v0.34.0", "main"]);
    for (const entry of UNIFIED_ASCEND_CATALOG) {
      expect(Object.keys(entry.statusByVersion)).toEqual(UNIFIED_PARAM_VERSIONS);
      expect(Object.keys(entry.defaultByVersion)).toEqual(UNIFIED_PARAM_VERSIONS);
    }
    expect(report.knobBoundEntries).toBe(ASCEND_KNOB_CATALOG.length);
    expect(report.silentRewriteCount).toBeGreaterThanOrEqual(8);
    expect(report.couplingPredicateCount).toBeGreaterThanOrEqual(8);
  });

  it("reconciles 100% of wiki/params/*.md pages on disk (existence, JSON paths, defaults, and 2-version lineage)", () => {
    const mdFiles = readdirSync(WIKI_PARAMS_DIR)
      .filter((f) => f.endsWith(".md"))
      .sort();
    expect(mdFiles).toHaveLength(54);
    expect(mdFiles.map((file) => file.slice(0, -3))).toEqual(catalogIds);

    for (const file of mdFiles) {
      const raw = readFileSync(resolve(WIKI_PARAMS_DIR, file), "utf8");
      const parsed = matter(raw);
      const pageId = typeof parsed.data.id === "string" ? parsed.data.id.trim() : file.replace(/\.md$/, "");

      const entry = getUnifiedParamByWikiParamId(pageId);
      expect(entry, `Missing unified catalog entry for wiki/params/${file} (id=${pageId})`).not.toBeNull();
      if (!entry) continue;
      expect(pageId).toBe(file.slice(0, -3));

      // 1. Verify 2-version lineage table matches entry.statusByVersion 1-to-1
      expect(parseVersionSupportFromWikiBody(parsed.content), `Version drift for ${pageId}`).toEqual(
        UNIFIED_PARAM_VERSIONS.map((version) => [version, entry.statusByVersion[version]]),
      );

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

  it("reconciles 100% of ASCEND_KNOB_CATALOG (94/94 knobs) with zero version/path/flag drift", () => {
    expect(ASCEND_KNOB_CATALOG.length).toBe(94);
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
      "v0.34.0": "absent",
      main: "absent",
    });
  });

  it("drives knobConflictEngine KV cache dtype allowlists and aligns cross-knob coupling predicates", () => {
    // Referential identity proves single-source wiring
    expect(ENGINE_KV_DTYPES).toBe(UPSTREAM_KV_CACHE_DTYPES_BY_VERSION);
    expect(UPSTREAM_KV_CACHE_DTYPES_BY_VERSION.main.has("octave_k3v4")).toBe(true);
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

    // Super Kernel requires Static Kernel in both releases.
    const staticFindings = evaluateUnifiedCouplingPredicates({
      ...DEFAULT_SANDBOX_CONTEXT,
      ppSize: 1,
      selections: { cfg_enable_super_kernel: true, cfg_enable_static_kernel: false },
    });
    expect(staticFindings.some((f) => f.predicateId === "cp-super-kernel-requires-static")).toBe(true);
    const engineStatic = evaluateKnobRecipe(DEFAULT_SANDBOX_CONTEXT, {
      cfg_enable_super_kernel: true,
      cfg_enable_static_kernel: false,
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
    const kvTrace = getUnifiedParamByWikiParamId("kv-trace-7927dd9521ca");
    expect(kvTrace?.statusByVersion).toEqual({ "v0.34.0": "supported", main: "absent" });
    expect(getUnifiedParamsByVersion("v0.34.0")).toContain(kvTrace);
    expect(getUnifiedParamsByVersion("main")).not.toContain(kvTrace);
    expect(UNIFIED_ASCEND_CATALOG.length).toBeGreaterThanOrEqual(220);

    // Verify single-source catalog-derived schema invariants directly (legacy duplicate tables deleted)
    for (const ver of UNIFIED_PARAM_VERSIONS) {
      expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET[ver].size).toBeGreaterThanOrEqual(60);
      expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET[ver].has("ascend_compilation_config")).toBe(true);
      expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET[ver].has("weight_nz_mode")).toBe(true);
    }
    expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET.main.has("enable_mc2_hierarchy_comm")).toBe(false);
    expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET["v0.34.0"].has("enable_mc2_hierarchy_comm")).toBe(false);
    expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET["v0.34.0"].has("kv_trace")).toBe(true);
    expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET.main.has("operator_timeout_ms")).toBe(true);
    expect([...UNIFIED_MAIN_ONLY_TOP_LEVEL_KEYS].sort()).toEqual([
      "npu_op_timeout_seconds",
      "operator_timeout_ms",
    ]);
    expect(UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET["v0.34.0"].has("fp8_mode")).toBe(true);
    expect(Object.keys(UNIFIED_TOP_LEVEL_FIELD_TYPES)).toHaveLength(38);
    expect(UNIFIED_TOP_LEVEL_FIELD_TYPES.weight_nz_mode).toEqual({ intEnum: [0, 1, 2] });
    expect(UNIFIED_TOP_LEVEL_FIELD_TYPES.fp8_mode).toEqual(["mxfp8", "native"]);
    expect(Object.keys(UNIFIED_SUBCONFIG_FIELD_TYPES)).toHaveLength(16);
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
      graphMode: "NONE",
      selections: { cfg_enable_npugraph_ex: true },
    });
    expect(srMatches.some((m) => m.rule.id === "sr-npugraph-ex-graph-or-310p")).toBe(true);

    // WZ2 P3-01..P3-04 & P3-08 catalog & version-resolver regressions:
    // (a) Retired EPLB V1 controls marked retired; runtime_config_path typed as string; schema defaults populated
    expect(getUnifiedParamByKnobId("env_dynamic_eplb")?.statusByVersion).toEqual({
      "v0.34.0": "retired",
      main: "retired",
    });
    expect(getUnifiedParamByAdditionalConfigPath("eplb_config.expert_map_path")?.statusByVersion).toEqual({
      "v0.34.0": "retired",
      main: "retired",
    });
    expect(getUnifiedParamByCanonicalName("additional_config.runtime_config_path")?.valueType).toBe("string");
    expect(resolveUnifiedDefault("additional_config.multistream_dsv4_dsa_overlap", "v0.34.0")).toBe(true);
    expect(resolveUnifiedDefault("additional_config.operator_timeout_ms", "main")).toBe(0);

    // (b) mxfp4_mla is main-only in UPSTREAM_KV_CACHE_DTYPES_BY_VERSION; operator_timeout_ms resolves to main in resolveParamRuleVersion
    expect(UPSTREAM_KV_CACHE_DTYPES_BY_VERSION["v0.34.0"].has("mxfp4_mla")).toBe(false);
    expect(UPSTREAM_KV_CACHE_DTYPES_BY_VERSION.main.has("mxfp4_mla")).toBe(true);
    expect(
      resolveParamRuleVersion({
        commandText: `vllm serve Qwen/Qwen3-8B --additional-config '{"operator_timeout_ms":5000}'`,
      }).version,
    ).toBe("main");

    // (c) sr-kv-transfer-use-layerwise-forces-piecewise fires ONLY for AscendStoreConnector/MooncakeLayerwiseConnector under FULL / FULL_AND_PIECEWISE (never FULL_DECODE_ONLY or MooncakeConnectorV2)
    expect(
      evaluateUnifiedSilentRewrites({
        ...DEFAULT_SANDBOX_CONTEXT,
        ppSize: 1,
        graphMode: "FULL_AND_PIECEWISE",
        selections: {
          cli_kv_transfer_connector: "AscendStoreConnector",
          cli_kv_transfer_use_layerwise: true,
        },
      }).some((m) => m.rule.id === "sr-kv-transfer-use-layerwise-forces-piecewise"),
    ).toBe(true);
    expect(
      evaluateUnifiedSilentRewrites({
        ...DEFAULT_SANDBOX_CONTEXT,
        ppSize: 1,
        graphMode: "FULL_DECODE_ONLY",
        selections: {
          cli_kv_transfer_connector: "AscendStoreConnector",
          cli_kv_transfer_use_layerwise: true,
        },
      }).some((m) => m.rule.id === "sr-kv-transfer-use-layerwise-forces-piecewise"),
    ).toBe(false);
    expect(
      evaluateUnifiedSilentRewrites({
        ...DEFAULT_SANDBOX_CONTEXT,
        ppSize: 1,
        graphMode: "FULL",
        selections: {
          cli_kv_transfer_connector: "MooncakeConnectorV2",
          cli_kv_transfer_use_layerwise: true,
        },
      }).some((m) => m.rule.id === "sr-kv-transfer-use-layerwise-forces-piecewise"),
    ).toBe(false);
  });
});
