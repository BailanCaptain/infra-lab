import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  EXPERIMENT_ALLOWED_OVERRIDE_KEYS,
  EXPERIMENT_FIELD_DESCRIPTORS,
  EXPERIMENT_FORMAT,
  sanitizeOverrideFieldValue,
  URL_CFG_ALLOWED_KEYS,
} from "../pareto/a3/experimentFieldRegistry";
import { EXPERIMENT_FORMAT as WORKBENCH_EXPERIMENT_FORMAT } from "../pareto/a3/workbenchExperiment";
import * as traceBarrel from "../pareto/a3/workbenchTrace";
import * as deployBarrel from "./deployCalculator";
import {
  ASCEND_CALC_CARD_ID_SET,
  ASCEND_CALC_CARD_IDS,
  ASCEND_CALC_CARDS,
  getAscendCalcCard,
  getCardMaxRanksPerNode,
  getDefaultCardIdForFamily,
  isAscendCalcCardId,
  normalizeAscendCalcCardAlias,
} from "./deployCards";
import {
  getWeightPrecisionSpec,
  inferWeightPrecisionFromPath,
  isWeightPrecision,
  normalizeWeightPrecisionAlias,
  RULER_WEIGHT_PRECISION_IDS,
  SUPPORT_MATRIX_PRECISION_LABEL,
  WEIGHT_PRECISION_ID_SET,
  WEIGHT_PRECISION_IDS,
  WEIGHT_PRECISION_REGISTRY,
} from "./precisions";

describe("Single-Source Declarative Registries & Zero-Breakage Barrels", () => {
  it("WEIGHT_PRECISION_REGISTRY derives IDs, aliases, path inference, and support labels consistently", () => {
    expect(WEIGHT_PRECISION_REGISTRY.length).toBe(10);
    expect(WEIGHT_PRECISION_IDS.length).toBe(WEIGHT_PRECISION_REGISTRY.length);
    expect(WEIGHT_PRECISION_ID_SET.size).toBe(WEIGHT_PRECISION_REGISTRY.length);
    expect(RULER_WEIGHT_PRECISION_IDS).toEqual([
      "bf16",
      "fp16",
      "w8a8",
      "w8a8_dynamic",
      "w8a8sc_310p",
      "hif8",
      "mxfp8",
      "mxfp4",
    ]);

    for (const entry of WEIGHT_PRECISION_REGISTRY) {
      expect(isWeightPrecision(entry.id)).toBe(true);
      expect(getWeightPrecisionSpec(entry.id)).toBe(entry);
      expect(SUPPORT_MATRIX_PRECISION_LABEL[entry.id]).toBe(entry.supportMatrixKey);
      expect(normalizeWeightPrecisionAlias(entry.id)).toBe(entry.id);
      for (const alias of entry.cliAliases) {
        expect(normalizeWeightPrecisionAlias(alias)).toBe(entry.id);
        expect(normalizeWeightPrecisionAlias(alias.toUpperCase())).toBe(entry.id);
      }
    }

    expect(isWeightPrecision("int4_fake")).toBe(false);
    expect(normalizeWeightPrecisionAlias("w8a8-dynamic")).toBe("w8a8_dynamic");
    expect(normalizeWeightPrecisionAlias("mxfp8")).toBe("mxfp8");
    expect(normalizeWeightPrecisionAlias("mx-fp8")).toBe("mxfp8");
    expect(normalizeWeightPrecisionAlias("fp8")).toBe("fp8_block");
    expect(normalizeWeightPrecisionAlias("fp8_block")).toBe("fp8_block");
    expect(getWeightPrecisionSpec("mxfp8").bytesPerParam).toBe(33 / 32);
    expect(inferWeightPrecisionFromPath("/models/Qwen3-30B-A3B-W8A8", { isMoe: true })).toBe("w8a8_dynamic");
    expect(inferWeightPrecisionFromPath("/models/Qwen3-30B-A3B-W8A8-Static", { isMoe: true })).toBe("w8a8");
    expect(inferWeightPrecisionFromPath("/models/Qwen3-30B-A3B-w8a8_static", { isMoe: true })).toBe("w8a8");
    expect(inferWeightPrecisionFromPath("/models/Qwen3-8B-W8A8", { isMoe: false })).toBe("w8a8");
    expect(inferWeightPrecisionFromPath("/models/DeepSeek-V3-W4A8-Dynamic")).toBe("w4a8");
    expect(inferWeightPrecisionFromPath("/models/Qwen3-8B-W8A8SC")).toBe("w8a8sc_310p");
    expect(inferWeightPrecisionFromPath("/models/GLM-5.3-FP8")).toBe("fp8_block");
    expect(inferWeightPrecisionFromPath("/models/Qwen3-8B-MXFP8")).toBe("mxfp8");
    expect(inferWeightPrecisionFromPath("checkpoint-mxfp8")).toBe("mxfp8");
  });

  it("ASCEND_CALC_CARDS carries complete SKU descriptors, aliases, visible HBM, and A3/950DT invariants", () => {
    expect(ASCEND_CALC_CARDS.length).toBe(6);
    expect(ASCEND_CALC_CARD_IDS.length).toBe(6);
    expect(ASCEND_CALC_CARD_ID_SET.size).toBe(6);

    for (const card of ASCEND_CALC_CARDS) {
      expect(isAscendCalcCardId(card.id)).toBe(true);
      expect(getAscendCalcCard(card.id)).toBe(card);
      expect(card.nominalHbmGiB).toBe(card.hbmGiB);
      expect(card.typicalVisibleHbmGiB).toBeGreaterThan(0);
      expect(card.typicalVisibleHbmGiB).toBeLessThan(card.nominalHbmGiB);
      expect(card.intraNodeLinkGBs).toBeGreaterThan(0);
      expect(card.enName.length).toBeGreaterThan(4);
      expect(getCardMaxRanksPerNode(card.id)).toBe(card.maxRanksPerNode);
      for (const alias of card.aliases) {
        expect(normalizeAscendCalcCardAlias(alias)).toBe(card.id);
      }
    }

    // Preserved canonical IDs & physical limits
    expect(getCardMaxRanksPerNode("a3-die64g")).toBe(16);
    expect(getAscendCalcCard("950dt-128g").hbmGiB).toBe(144);
    expect(normalizeAscendCalcCardAlias("950dt")).toBe("950dt-128g");
    expect(normalizeAscendCalcCardAlias("950dt-144g")).toBe("950dt-128g");
    expect(normalizeAscendCalcCardAlias("a5")).toBe("950dt-128g");
    expect(normalizeAscendCalcCardAlias("910b")).toBe("a2-64g");
    expect(normalizeAscendCalcCardAlias("910c")).toBe("a3-die64g");
    expect(getDefaultCardIdForFamily("A2")).toBe("a2-64g");
    expect(getDefaultCardIdForFamily("A3")).toBe("a3-die64g");
    expect(getDefaultCardIdForFamily("310P")).toBe("310p-24g");
    expect(getDefaultCardIdForFamily("A5")).toBe("950dt-128g");
  });

  it("experimentFieldRegistry stays zero-Zod, matches EXPERIMENT_FORMAT, and validates includeVisionEncoder + enums", () => {
    expect(EXPERIMENT_FORMAT).toBe(WORKBENCH_EXPERIMENT_FORMAT);
    expect(URL_CFG_ALLOWED_KEYS.has("includeVisionEncoder")).toBe(true);
    expect(EXPERIMENT_ALLOWED_OVERRIDE_KEYS.has("includeVisionEncoder")).toBe(true);
    expect(EXPERIMENT_FIELD_DESCRIPTORS.length).toBeGreaterThanOrEqual(45);

    expect(sanitizeOverrideFieldValue("cardId", "950dt-128g")).toEqual({ ok: true, value: "950dt-128g" });
    expect(sanitizeOverrideFieldValue("cardId", "bad-card").ok).toBe(false);
    expect(sanitizeOverrideFieldValue("weightPrecision", "w8a8_dynamic")).toEqual({
      ok: true,
      value: "w8a8_dynamic",
    });
    expect(sanitizeOverrideFieldValue("includeVisionEncoder", true)).toEqual({ ok: true, value: true });
    expect(sanitizeOverrideFieldValue("includeVisionEncoder", "yes").ok).toBe(false);
    expect(sanitizeOverrideFieldValue("tpSize", 256)).toMatchObject({
      ok: false,
      code: "DEPLOYMENT_BOUNDS_EXCEEDED",
    });

    // Zero-Zod guard on experimentFieldRegistry.ts
    const regSrc = fs.readFileSync(
      path.join(process.cwd(), "src/sim/pareto/a3/experimentFieldRegistry.ts"),
      "utf8",
    );
    expect(regSrc).not.toMatch(/from\s+["']zod["']/);
  });

  it("deployCalculator.ts barrel preserves 100% of legacy runtime exports", () => {
    const expectedRuntimeExports = [
      "KIB",
      "MIB",
      "GIB",
      "DEFAULT_GPU_MEMORY_UTILIZATION",
      "DEFAULT_BLOCK_SIZE",
      "DEFAULT_MAX_NUM_BATCHED_TOKENS",
      "DEFAULT_MAX_NUM_SEQS",
      "ASCEND_CALC_CARDS",
      "getAscendCalcCard",
      "getCardMaxRanksPerNode",
      "getPerRankKvHeadLayout",
      "WAVE4_DEMO_PRESETS",
      "evaluateWave3ModelGate",
      "extractDoctorModelTraitsFromSpec",
      "resolveDoctorModelTraits",
      "sanitizeCliModelName",
      "sanitizeSpeculativeConfigRecord",
      "buildCurrentPlanCliHint",
      "evaluateDeployFit",
      "evaluateDeployPlan",
      "evaluateDeployPlanFast",
      "clearEvaluateDeployPlanFastCache",
      "getEvaluateDeployPlanFastCacheSize",
      "solveMinimalViableColocatedPlan",
      "getSmartColocatedStarterDefaults",
    ];
    for (const sym of expectedRuntimeExports) {
      expect(Object.hasOwn(deployBarrel, sym), `deployCalculator missing export: ${sym}`).toBe(true);
    }
  });

  it("workbenchTrace.ts barrel preserves 100% of legacy runtime exports (direct + wildcard re-exports)", () => {
    const expectedDirectRuntimeExports = [
      "normalizeSupportedPdConnector",
      "formatUnsupportedPdConnectorBlocker",
      "formatRequestLabel",
      "parseWorkbenchTrafficCsv",
      "parseWorkbenchScript",
      "resolveWorkbenchModel",
      "buildMemoryCells64",
      "MAX_WORKBENCH_ROLE_WORLD_SIZE",
      "MAX_WORKBENCH_INSTANCES_PER_ROLE",
      "MAX_WORKBENCH_AGGREGATE_RANK_BINDINGS",
      "WorkbenchDeploymentBoundsError",
      "checkWorkbenchDeploymentBounds",
      "clearWorkbenchDeploymentCache",
      "evaluateWorkbenchDeployment",
      "runWorkbenchSimulationSync",
      "runWorkbenchSimulation",
      "queryWorkbenchStageAt",
      "compareWorkbenchRuns",
      "exportVerificationPlanMarkdown",
      "compareWorkbenchRunsV2",
      // Spot-check all 6 wildcard re-export modules
      "buildComparisonReportV2",
      "buildRoleDeployments",
      "getOrBuildWorkbenchV2Ledger",
      "createPlayableSourceFromLedger",
      "createWorkbenchWorkerEngine",
      "createSweepWorkerEngine",
      "runPdGatewayAbComparisonSync",
    ];
    for (const sym of expectedDirectRuntimeExports) {
      expect(Object.hasOwn(traceBarrel, sym), `workbenchTrace missing export: ${sym}`).toBe(true);
    }
    expect(Object.keys(deployBarrel).length).toBeGreaterThanOrEqual(25);
    expect(Object.keys(traceBarrel).length).toBeGreaterThanOrEqual(79);
  });

  it("has zero runtime circular imports across deploy/* and trace/* + workbenchV2*/worker/sweep modules", () => {
    const root = process.cwd();
    const files = [
      ...fs
        .readdirSync(path.join(root, "src/sim/modelspec/deploy"))
        .map((f) => `src/sim/modelspec/deploy/${f}`),
      "src/sim/modelspec/deployCalculator.ts",
      ...fs
        .readdirSync(path.join(root, "src/sim/pareto/a3/trace"))
        .map((f) => `src/sim/pareto/a3/trace/${f}`),
      "src/sim/pareto/a3/workbenchTrace.ts",
      "src/sim/pareto/a3/workbenchContracts.ts",
      "src/sim/pareto/a3/workbenchV2Deployment.ts",
      "src/sim/pareto/a3/workbenchV2Ledger.ts",
      "src/sim/pareto/a3/workbenchV2Query.ts",
      "src/sim/pareto/a3/workbenchV2Compare.ts",
      "src/sim/pareto/a3/workbenchWorkerRuntime.ts",
      "src/sim/pareto/a3/workloadSweepEngine.ts",
    ].filter((f) => f.endsWith(".ts"));

    const fileSet = new Set(files);
    const graph = new Map<string, string[]>();
    const runtimeImportRe = /^(?:import|export)\s+(?!type\b)[^'"]*?from\s+["']([^"']+)["']/gm;

    for (const rel of files) {
      const src = fs.readFileSync(path.join(root, rel), "utf8");
      const deps: string[] = [];
      for (const m of src.matchAll(runtimeImportRe)) {
        const spec = m[1]!;
        if (!spec.startsWith(".")) continue;
        let resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
        if (!resolved.endsWith(".ts")) resolved += ".ts";
        if (fileSet.has(resolved)) deps.push(resolved);
      }
      graph.set(rel, deps);
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const cycles: string[] = [];
    const dfs = (node: string, stack: string[]) => {
      visiting.add(node);
      for (const next of graph.get(node) ?? []) {
        if (visiting.has(next)) {
          cycles.push([...stack.slice(stack.indexOf(next)), next].join(" -> "));
        } else if (!visited.has(next)) {
          dfs(next, [...stack, next]);
        }
      }
      visiting.delete(node);
      visited.add(node);
    };
    for (const f of files) {
      if (!visited.has(f)) dfs(f, [f]);
    }
    expect(cycles).toEqual([]);
  });
});
