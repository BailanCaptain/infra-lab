import {
  deployAnalysisInputSchema,
  redactSensitiveText,
  runDeployToolEvidenceWithPlan,
  runDeployToolEvidenceWithProvenance,
  type ToolEvidenceMetricValue,
} from "../../../server/tool-evidence";
import { describeModel, getCatalogModel, type Model } from "../../../src/sim/modelspec/catalog";
import { tryGetWeightCatalog } from "../../../src/sim/modelspec/modelslim";
import {
  type DeployPlanInput,
  type DeployPlanReport,
  evaluateDeployPlan,
  GIB,
  MIB,
  sanitizeSpeculativeConfigRecord,
} from "../../../src/sim/modelspec/deployCalculator";
import { buildPdServeCliCommands, type PoolDeployInput } from "../../../src/sim/modelspec/pdDeployCalculator";
import type { AscendSupport } from "../../../src/sim/modelspec/support";
import type { ClockSupportDiagnosis } from "../../../src/sim/pareto/a3/clockSupport";
import {
  GLM52_CHALLENGE_ID,
  GLM52_MODEL_SPEC,
  GLM52_QUANT_HINT,
  GLM52_QUANT_PRECISION_MAP,
  GLM52_RAW_CONFIG,
  GLM52_RAW_CONFIG_JSON,
} from "../../../src/sim/pareto/a3/glm52ChallengePreset";
import type {
  WorkbenchConfigOverrides,
  WorkbenchDeploymentInput,
  WorkbenchDeploymentReport,
  WorkbenchModelInput,
  WorkbenchRankMemory,
} from "../../../src/sim/pareto/a3/workbenchTrace";
import { isCredentialKey } from "../../../src/sim/shared/yamlRedactor";
import { ASCEND_TARGET_VERSIONS, type AscendTargetVersion } from "../../../src/sim/rules/types";
import {
  normalizeVersionInput,
  type VersionProvenance,
} from "../../../src/sim/rules/versionNormalization";
import {
  CATALOG_PRESET_ID_SET,
  GLM52_CHALLENGE_ALIAS_ID,
  LEGACY_TOOL_EVIDENCE_PRESET_IDS,
  WORKBENCH_PRESET_ID_SET,
  workbenchEvalInputSchema,
} from "./workbench-schema";

export interface WorkbenchEngine {
  readonly evaluateWorkbenchDeployment: (input?: WorkbenchDeploymentInput) => WorkbenchDeploymentReport;
  readonly deployPackTar: (report: WorkbenchDeploymentReport) => Uint8Array;
  readonly buildRoleServeCommand: (
    report: WorkbenchDeploymentReport,
    role: WorkbenchDeploymentReport["roles"][number],
  ) => string;
  readonly ascendSupport: (
    model: Model,
    version: AscendTargetVersion,
    pool: PoolDeployInput,
    split: boolean,
  ) => AscendSupport;
  readonly diagnoseClockSupport: (stack: DeployPlanReport) => ClockSupportDiagnosis | null;
}

let registeredWorkbenchEngine: WorkbenchEngine | null = null;
let fallbackEngineResolver: (() => WorkbenchEngine | null) | null = null;

export function registerWorkbenchEngine(engine: WorkbenchEngine): void {
  registeredWorkbenchEngine = engine;
}

export function registerWorkbenchFallbackResolver(resolver: () => WorkbenchEngine | null): void {
  fallbackEngineResolver = resolver;
}

export function getWorkbenchEngine(): WorkbenchEngine {
  if (registeredWorkbenchEngine) return registeredWorkbenchEngine;
  if (fallbackEngineResolver) {
    const resolved = fallbackEngineResolver();
    if (resolved) {
      registeredWorkbenchEngine = resolved;
      return resolved;
    }
  }
  throw new Error(
    "Workbench engine is not initialized in this runtime. Call preloadWorkbenchEngine() or use the standalone @infra-lab/mcp CLI.",
  );
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const MAX_SPEC_CONFIG_DEPTH = 6;
const MAX_SPEC_CONFIG_NODES = 128;

function sanitizeExtendedSpecValue(
  val: unknown,
  depth: number,
  budget: { nodes: number },
): unknown {
  if (depth > MAX_SPEC_CONFIG_DEPTH) {
    throw new Error("speculativeConfig exceeds nesting depth limit (6).");
  }
  budget.nodes += 1;
  if (budget.nodes > MAX_SPEC_CONFIG_NODES) {
    throw new Error("speculativeConfig exceeds node budget (128).");
  }
  if (val === null || typeof val === "boolean") return val;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (typeof val === "string") return redactSensitiveText(val);
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeExtendedSpecValue(item, depth + 1, budget));
  }
  if (typeof val === "object") {
    const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      const safeKey = redactSensitiveText(k) || "[REDACTED]";
      out[safeKey] = isCredentialKey(k)
        ? "[REDACTED]"
        : sanitizeExtendedSpecValue(v, depth + 1, budget);
    }
    return { ...out };
  }
  return redactSensitiveText(String(val));
}

function sanitizeExtendedSpeculativeConfig(
  raw: Record<string, unknown>,
): Record<string, unknown> {
  if (Buffer.byteLength(JSON.stringify(raw), "utf8") > 2_048) {
    throw new Error("speculativeConfig exceeds byte budget (2048 bytes).");
  }
  const clean = sanitizeExtendedSpecValue(raw, 0, { nodes: 0 }) as Record<string, unknown>;
  if (Buffer.byteLength(JSON.stringify(clean), "utf8") > 2_048) {
    throw new Error("speculativeConfig exceeds byte budget (2048 bytes).");
  }
  return sanitizeSpeculativeConfigRecord(clean) ?? clean;
}

export function resolveExtendedDeployPlan(
  rawArgs: Record<string, unknown>,
  opts?: { readonly activeWindow?: readonly string[] },
): {
  evidence: { summary: string; keyMetrics: Record<string, ToolEvidenceMetricValue> };
  plan: DeployPlanReport;
  versionProvenance: VersionProvenance;
} {
  const rawModel = rawArgs.model;
  if (typeof rawModel === "string") {
    const presetId = rawModel.trim();
    if (!CATALOG_PRESET_ID_SET.has(presetId)) {
      throw new Error(
        `未知模型预设；请使用内置目录中的 ${CATALOG_PRESET_ID_SET.size} 款预设 ID 或传入合法 config.json 对象`,
      );
    }
    if (LEGACY_TOOL_EVIDENCE_PRESET_IDS.has(presetId)) {
      const res = runDeployToolEvidenceWithProvenance(rawArgs, opts);
      return {
        plan: res.plan,
        evidence: {
          summary: res.evidence.summary,
          keyMetrics: { ...res.evidence.keyMetrics, modelId: presetId },
        },
        versionProvenance: res.versionProvenance,
      };
    }
    // Reuse exact server Zod bounds/strict validation via a valid legacy placeholder,
    // then evaluate the actual catalog ModelSpec directly with speculativeConfig sanitized.
    const checked = deployAnalysisInputSchema.parse({
      kind: "deploy",
      ...rawArgs,
      model: "qwen3-8b",
    });
    const cat = getCatalogModel(presetId);
    if (!cat) {
      throw new Error("Unknown model preset; pass a catalog preset ID or HuggingFace config.json object.");
    }
    const { kind: _k, model: _m, cardId, speculativeConfig: rawSpecCfg, version: rawVersion, ...rest } = checked;
    const verNorm =
      rawVersion !== undefined
        ? normalizeVersionInput(rawVersion, {
            allowRfork: true,
            source: "mcp-wire",
            ...(opts?.activeWindow ? { activeWindow: opts.activeWindow } : {}),
          })
        : null;
    if (verNorm && !verNorm.ok) {
      throw new Error(`Unsupported rule version: ${rawVersion}`);
    }
    const sanitizedSpecCfg =
      rawSpecCfg !== undefined ? sanitizeExtendedSpeculativeConfig(rawSpecCfg) : undefined;
    const definedRest = Object.fromEntries(
      Object.entries({
        ...rest,
        ...(verNorm?.ok ? { version: verNorm.effectiveVersion } : {}),
        ...(sanitizedSpecCfg !== undefined ? { speculativeConfig: sanitizedSpecCfg } : {}),
      }).filter(([, v]) => v !== undefined),
    ) as Omit<DeployPlanInput, "model" | "cardId">;
    const plan = evaluateDeployPlan({
      ...definedRest,
      cardId,
      model: cat.source.spec,
      cliModelName: cat.origin.repo ?? cat.name,
      ...(cat.source.quantPrecisionMap ? { quantPrecisionMap: cat.source.quantPrecisionMap } : {}),
    });
    const versionProvenance: VersionProvenance = verNorm?.ok
      ? {
          requestedVersion: verNorm.requestedVersion,
          effectiveVersion: verNorm.effectiveVersion,
          versionSource: verNorm.versionSource,
          wasLegacyRedirect: verNorm.wasLegacyRedirect,
        }
      : {
          requestedVersion: plan.version,
          effectiveVersion: plan.version,
          versionSource: "default",
          wasLegacyRedirect: false,
        };
    const weightsStage = plan.stages[2];
    const q1 = plan.fourQuestions.q1Fit;
    const q2 = plan.fourQuestions.q2Capacity;
    const q3 = plan.fourQuestions.q3Roofline;
    const q4 = plan.fourQuestions.q4Recommendation;
    const keyMetrics: Record<string, ToolEvidenceMetricValue> = {
      modelId: cat.id,
      cardId: plan.card.id,
      ruleVersion: plan.version,
      tpSize: plan.inputSummary.tpSize,
      ppSize: plan.inputSummary.ppSize,
      dpSize: plan.inputSummary.dpSize,
      effectiveWeightPrecision: plan.inputSummary.effectiveWeightPrecision,
      q1Verdict: q1.verdict,
      blockerCount: q1.blockers.length,
      silentRewriteCount: q1.silentRewrites.length,
      warningCount: q1.warnings.length,
      oomStatus: q2.oomStatus,
      headroomStatus: plan.headroomStatus,
      totalHbmGiB: round2(plan.totalHbmBytes / GIB),
      weightsPerRankGiB: round2(weightsStage.pointEstimateBytes / GIB),
      kvPoolPointGiB: round2(q2.kvPoolPointBytes / GIB),
      kvBytesPerTokenPerRank: Math.round(q2.kvBytesPerTokenPerRank),
      kvMiBPerBlock: round2(q2.kvBytesPerBlock / MIB),
      usableBlocksPoint: q2.usableBlocksPoint,
      maxConcurrencyPoint: q2.maxConcurrencyPoint,
      minCardsRecommended: q2.minCardsRecommended,
      primaryBottleneck: q3.primaryBottleneck,
      ridgePointFlopsPerByte: round2(q3.roofline.ridgePointFlopsPerByte),
      prefillIntensityFlopsPerByte: round2(q3.roofline.prefillIntensityFlopsPerByte),
      decodeLinearIntensityFlopsPerByte: round2(q3.roofline.decodeLinearIntensityFlopsPerByte),
      recommendedTp: q4.recommendedTp,
      recommendedPp: q4.recommendedPp,
      recommendedPrecision: q4.recommendedPrecision,
    };
    const summary = [
      `[Deterministic Deploy Plan] ${cat.name} (${cat.id}) @ ${plan.card.shortName} `,
      `(TP=${plan.inputSummary.tpSize}, PP=${plan.inputSummary.ppSize}, DP=${plan.inputSummary.dpSize}, `,
      `precision=${plan.inputSummary.effectiveWeightPrecision}, version=${plan.version}): `,
      `Q1=${q1.verdict} (blockers=${q1.blockers.length}, rewrites=${q1.silentRewrites.length}, warnings=${q1.warnings.length}); `,
      `Q2=${q2.oomStatus} (weights=${keyMetrics.weightsPerRankGiB} GiB/rank, kvPool=${keyMetrics.kvPoolPointGiB} GiB, `,
      `blocks=${q2.usableBlocksPoint}, minCards=${q2.minCardsRecommended}); `,
      `Q3 bottleneck=${q3.primaryBottleneck}. Static analytical estimate (non-hardware measurement).`,
    ].join("");
    return { evidence: { summary, keyMetrics }, plan, versionProvenance };
  }
  return runDeployToolEvidenceWithProvenance(rawArgs, opts);
}

function summarizeRankLedger(
  ranks: readonly WorkbenchRankMemory[],
  role: "mixed" | "prefill" | "decode",
  instanceCount: number,
) {
  const MAX_RANKS_OUT = 16;
  const instances = Math.max(1, Math.trunc(instanceCount));
  const toEntry = (r: WorkbenchRankMemory) => ({
    role,
    rank: r.rank,
    node: r.node,
    card: r.card,
    die: r.die,
    tp: r.tp,
    dp: r.dp,
    pp: r.pp,
    ep: r.ep,
    hbmGiB: round2(r.hbmGiB),
    budgetGiB: round2(r.budgetGiB),
    weightGiB: round2(r.weightGiB),
    activationAndRuntimeGiB: round2(r.runtimeGiB),
    kvGiB: round2(r.kvGiB),
    reserveGiB: round2(r.unbudgetedReserveGiB),
    overflowGiB: round2(r.overflowGiB),
    isBottleneckStage: r.isBottleneckStage,
  });
  const selected =
    ranks.length <= MAX_RANKS_OUT
      ? ranks
      : [
          ...ranks.slice(0, MAX_RANKS_OUT - 1),
          ranks.find((r) => r.isBottleneckStage && r.rank >= MAX_RANKS_OUT - 1) ?? ranks[ranks.length - 1]!,
        ];
  return {
    instancesInRole: instances,
    ranksPerInstance: ranks.length,
    totalRanksInRole: ranks.length * instances,
    truncated: ranks.length > MAX_RANKS_OUT,
    ranks: selected.map(toEntry),
  };
}

function summarizePlanStages(plan: DeployPlanReport) {
  const byId = new Map(plan.stages.map((st) => [st.id, st.pointEstimateBytes]));
  const totalHbmGiB = round2(plan.totalHbmBytes / GIB);
  const budgetBytes = byId.get("budget_split") ?? plan.totalHbmBytes * plan.inputSummary.gpuMemoryUtilization;
  const budgetGiB = round2(budgetBytes / GIB);
  const weightsGiB = round2((byId.get("weights_per_rank") ?? plan.stages[2].pointEstimateBytes) / GIB);
  const activationPeakGiB = round2(
    (byId.get("profile_run_torch_peak") ?? plan.stages[3].pointEstimateBytes) / GIB,
  );
  const nonTorchRuntimeGiB = round2(
    (byId.get("non_torch_increase") ?? plan.stages[4].pointEstimateBytes) / GIB,
  );
  const kvPoolGiB = round2((byId.get("kv_cache_pool") ?? plan.fourQuestions.q2Capacity.kvPoolPointBytes) / GIB);
  const postKvAclgraphAndHeadroomGiB = round2(
    (byId.get("post_kv_aclgraph_and_headroom") ?? plan.stages[6].pointEstimateBytes) / GIB,
  );
  const reserveGiB = round2(Math.max(0, plan.totalHbmBytes - budgetBytes) / GIB);
  return {
    totalHbmGiB,
    budgetGiB,
    weightsGiB,
    activationPeakGiB,
    nonTorchRuntimeGiB,
    kvPoolGiB,
    reserveGiB,
    postKvAclgraphAndHeadroomGiB,
    oomStatus: plan.fourQuestions.q2Capacity.oomStatus,
    headroomStatus: plan.headroomStatus,
  };
}

function buildPoolForSupport(
  cfg: WorkbenchDeploymentReport["effectiveConfig"],
  plan: DeployPlanReport,
  decode: boolean,
): PoolDeployInput {
  const s = plan.inputSummary;
  const poolCudagraphMode = decode
    ? cfg.decodeEnforceEager || s.enforceEager
      ? "NONE"
      : (s.cudagraphMode ?? cfg.decodeCudagraphMode ?? cfg.cudagraphMode)
    : cfg.enforceEager || s.enforceEager
      ? "NONE"
      : (s.cudagraphMode ?? cfg.cudagraphMode);
  const poolEnforceEager = Boolean(
    (decode ? cfg.decodeEnforceEager : cfg.enforceEager) || s.enforceEager || poolCudagraphMode === "NONE",
  );
  const poolNumSpecTokens = decode
    ? cfg.decodeNumSpecTokens === 0
      ? undefined
      : (s.numSpecTokens ?? cfg.decodeNumSpecTokens ?? cfg.numSpecTokens)
    : cfg.topology === "pd"
      ? undefined
      : (s.numSpecTokens ?? cfg.numSpecTokens);
  const poolTotalDeviceGiB = decode ? (cfg.decodeTotalDeviceGiB ?? cfg.totalDeviceGiB) : cfg.totalDeviceGiB;
  return {
    cardId: plan.card.id,
    instanceCount: decode
      ? cfg.decodeInstances
      : cfg.topology === "pd"
        ? cfg.prefillInstances
        : cfg.instanceCount,
    weightPrecision: s.weightPrecision,
    kvCacheDtype: s.kvCacheDtype,
    tpSize: s.tpSize,
    ppSize: s.ppSize,
    dpSize: s.dpSize,
    ...(s.dpLocalSize !== undefined ? { dpLocalSize: s.dpLocalSize } : {}),
    pcpSize: s.pcpSize,
    dcpSize: s.dcpSize,
    enableEp: s.enableEp,
    ...(s.enableEp && cfg.enableEplb ? { enableEplb: true } : {}),
    ...(s.enableEp && cfg.dynamicEplb ? { dynamicEplb: true } : {}),
    ...(poolTotalDeviceGiB !== undefined ? { totalDeviceGiB: poolTotalDeviceGiB } : {}),
    gpuMemoryUtilization: decode
      ? (cfg.decodeGpuMemoryUtilization ?? cfg.gpuMemoryUtilization)
      : cfg.gpuMemoryUtilization,
    maxModelLen: decode ? (cfg.decodeMaxModelLen ?? cfg.maxModelLen) : cfg.maxModelLen,
    maxNumBatchedTokens: decode
      ? (cfg.decodeMaxNumBatchedTokens ?? cfg.maxNumBatchedTokens)
      : cfg.maxNumBatchedTokens,
    maxNumSeqs: decode ? (cfg.decodeMaxNumSeqs ?? cfg.maxNumSeqs) : cfg.maxNumSeqs,
    cudagraphMode: poolCudagraphMode,
    enforceEager: poolEnforceEager,
    ...(poolNumSpecTokens !== undefined && poolNumSpecTokens > 0
      ? { numSpecTokens: poolNumSpecTokens }
      : {}),
  };
}

function formatSupportEntry(sup: AscendSupport) {
  return {
    version: sup.version,
    hardware: sup.hardware,
    model: sup.model ?? null,
    state: sup.state,
    mode: sup.mode,
    weightMark: sup.weightMark,
    unsupported: sup.unsupported,
    a2Restricted: sup.a2Restricted,
    features: sup.features,
    guide: sup.guide ?? null,
    source: sup.source,
    env: { vllm: sup.env.vllm, cann: sup.env.cann, torch: sup.env.torch, npu: sup.env.npu },
  };
}

const GLM52_SUPPORT_MODEL: Model = describeModel(
  GLM52_CHALLENGE_ID,
  {
    tier: "preset",
    spec: GLM52_MODEL_SPEC,
    displayName: "GLM-5.2",
    confidence: "exact-config",
    presetId: GLM52_CHALLENGE_ID,
    rawConfigJson: GLM52_RAW_CONFIG_JSON,
    quantHint: GLM52_QUANT_HINT,
    quantPrecisionMap: GLM52_QUANT_PRECISION_MAP,
    needsWeightConfirmation: false,
  },
  {
    kind: "snapshot",
    repo: "zai-org/GLM-5.2",
    revision: "cf457fa734ab149ffef225f80893eb38c6ff5cdc",
    checked: "2026-12-12",
  },
  GLM52_RAW_CONFIG,
);

export function evaluateWorkbenchMcpTool(
  rawArgs: Record<string, unknown>,
  opts?: { readonly activeWindow?: readonly string[] },
): Record<string, unknown> {
  const checked = workbenchEvalInputSchema.parse(rawArgs);
  const engine = getWorkbenchEngine();
  // Hydrate bundled modelslim.json synchronously in Node so weightRevision binds verified checkpoints.
  try {
    tryGetWeightCatalog();
  } catch {
    // Graceful fallback when modelslim dataset is unavailable in custom harnesses.
  }

  let modelInput: WorkbenchModelInput;
  let catalogModel: Model | undefined;
  if (typeof checked.model === "string") {
    const rawPresetId = checked.model.trim();
    const presetId = rawPresetId === GLM52_CHALLENGE_ALIAS_ID ? GLM52_CHALLENGE_ID : rawPresetId;
    if (!WORKBENCH_PRESET_ID_SET.has(presetId)) {
      throw new Error(
        `Unknown model preset; pass one of the ${CATALOG_PRESET_ID_SET.size} catalog presets (or ${GLM52_CHALLENGE_ID}) or a HuggingFace config.json object.`,
      );
    }
    modelInput = {
      presetId,
      ...(checked.weightRevision !== undefined ? { weightRevision: checked.weightRevision } : {}),
    };
    catalogModel =
      getCatalogModel(presetId) ?? (presetId === GLM52_CHALLENGE_ID ? GLM52_SUPPORT_MODEL : undefined);
  } else {
    // Run custom HF config.json through tool-evidence's strict budget & credential sanitizer first.
    const { evidence } = runDeployToolEvidenceWithPlan({
      model: checked.model,
      cardId: checked.cardId,
    });
    modelInput = { configJson: evidence.sanitizedInput.model as Record<string, unknown> };
  }

  const { model: _m, includeVisionEncoder: rawIncludeVision, version: rawVersion, ...restOverrides } = checked;
  const verNorm =
    rawVersion !== undefined
      ? normalizeVersionInput(rawVersion, {
          allowRfork: true,
          source: "mcp-wire",
          ...(opts?.activeWindow ? { activeWindow: opts.activeWindow } : {}),
        })
      : null;
  if (verNorm && !verNorm.ok) {
    throw new Error(`Unsupported rule version: ${rawVersion}`);
  }
  const overrides = Object.fromEntries(
    Object.entries({
      ...restOverrides,
      ...(verNorm?.ok ? { version: verNorm.effectiveVersion } : {}),
      ...(rawIncludeVision === true ? { includeVisionEncoder: true } : {}),
    }).filter(([, v]) => v !== undefined),
  ) as WorkbenchConfigOverrides;

  const report = engine.evaluateWorkbenchDeployment({ model: modelInput, overrides });
  const cfg = report.effectiveConfig;
  const isPd = cfg.topology === "pd";
  const versionProvenance: VersionProvenance = verNorm?.ok
    ? {
        requestedVersion: verNorm.requestedVersion,
        effectiveVersion: verNorm.effectiveVersion,
        versionSource: verNorm.versionSource,
        wasLegacyRedirect: verNorm.wasLegacyRedirect,
      }
    : {
        requestedVersion: cfg.version,
        effectiveVersion: cfg.version,
        versionSource: "default",
        wasLegacyRedirect: false,
      };

  // 2-version ascendSupport() compatibility matrix (v0.34.0/main)
  const primaryPool = buildPoolForSupport(cfg, report.primaryPlan, false);
  const decodePool = isPd && report.decodePlan ? buildPoolForSupport(cfg, report.decodePlan, true) : null;
  const ascendSupportByVersion = catalogModel
    ? Object.fromEntries(
        ASCEND_TARGET_VERSIONS.map((ver) => [
          ver,
          {
            primary: formatSupportEntry(engine.ascendSupport(catalogModel, ver, primaryPool, isPd)),
            ...(decodePool
              ? { decode: formatSupportEntry(engine.ascendSupport(catalogModel, ver, decodePool, true)) }
              : {}),
          },
        ]),
      )
    : null;

  // Export blockers via exact Workbench deployPackTar gate + CLI generation
  const exportBlockers: string[] = [];
  let canExportDeployPack = false;
  try {
    engine.deployPackTar(report);
    canExportDeployPack = true;
  } catch (err) {
    exportBlockers.push(redactSensitiveText(err instanceof Error ? err.message : String(err)));
  }

  const cliCommands: { mixed?: string; prefill?: string; decode?: string } = {};
  if (report.pdPlan) {
    const pRole = report.roles.find((r) => r.role === "prefill");
    const dRole = report.roles.find((r) => r.role === "decode");
    const pS = report.pdPlan.prefillPlan.inputSummary;
    const dS = report.pdPlan.decodePlan.inputSummary;
    const extraConfig = {
      prefill: { dp_size: pS.dpSize, tp_size: pS.tpSize },
      decode: { dp_size: dS.dpSize, tp_size: dS.tpSize },
    };
    const pTransfer = JSON.stringify({
      kv_connector: report.pdPlan.connector,
      kv_role: "kv_producer",
      kv_port: 30000,
      kv_connector_extra_config: extraConfig,
    });
    const dTransfer = JSON.stringify({
      kv_connector: report.pdPlan.connector,
      kv_role: "kv_consumer",
      kv_port: 31000,
      kv_connector_extra_config: extraConfig,
    });
    const excludeVisionBudget =
      (Boolean(report.model.spec.visionSpec) && !cfg.includeVisionEncoder) ||
      report.primaryPlan.visionEncoderLedger?.includedInBudget === false;
    const appendExcludeMm = (cmd: string): string =>
      excludeVisionBudget && !cmd.includes("--limit-mm-per-prompt")
        ? `${cmd} --limit-mm-per-prompt '{"image":0,"video":0}'`
        : cmd;
    if (pRole && dRole) {
      try {
        const pBase = engine.buildRoleServeCommand(report, pRole);
        const dBase = engine.buildRoleServeCommand(report, dRole);
        cliCommands.prefill = redactSensitiveText(
          appendExcludeMm(`${pBase} --port 8100 --kv-transfer-config '${pTransfer}'`),
        );
        cliCommands.decode = redactSensitiveText(
          appendExcludeMm(`${dBase} --port 8200 --kv-transfer-config '${dTransfer}'`),
        );
      } catch (err) {
        exportBlockers.push(redactSensitiveText(err instanceof Error ? err.message : String(err)));
        const pdCmds = buildPdServeCliCommands(report.pdPlan);
        cliCommands.prefill = redactSensitiveText(appendExcludeMm(pdCmds.prefillCommand));
        cliCommands.decode = redactSensitiveText(appendExcludeMm(pdCmds.decodeCommand));
      }
    } else {
      const pdCmds = buildPdServeCliCommands(report.pdPlan);
      cliCommands.prefill = redactSensitiveText(appendExcludeMm(pdCmds.prefillCommand));
      cliCommands.decode = redactSensitiveText(appendExcludeMm(pdCmds.decodeCommand));
    }
  } else if (report.roles[0]) {
    try {
      cliCommands.mixed = redactSensitiveText(engine.buildRoleServeCommand(report, report.roles[0]));
    } catch (err) {
      exportBlockers.push(redactSensitiveText(err instanceof Error ? err.message : String(err)));
    }
  }

  const primaryDiag = engine.diagnoseClockSupport(report.primaryPlan);
  const decodeDiag = report.decodePlan ? engine.diagnoseClockSupport(report.decodePlan) : null;

  const primaryRole = report.roles.find((r) => r.role === (isPd ? "prefill" : "mixed"));
  const decodeRole = isPd ? report.roles.find((r) => r.role === "decode") : undefined;

  return {
    effectiveVersion: cfg.version,
    versionProvenance,
    model: {
      id: report.model.id,
      displayName: redactSensitiveText(report.model.displayName),
      isMoe: report.model.isMoe,
      originRepo: report.model.originRepo ?? null,
      originRevision: report.model.originRevision ?? null,
      weightRevision: report.model.weightRevision ?? null,
      quantSource: report.model.quantSource ?? "uniform-estimate",
    },
    effectiveConfig: {
      topology: cfg.topology,
      version: cfg.version,
      cardId: cfg.cardId,
      weightPrecision: cfg.weightPrecision,
      kvCacheDtype: cfg.kvCacheDtype,
      tpSize: cfg.tpSize,
      ppSize: cfg.ppSize,
      dpSize: cfg.dpSize,
      pcpSize: cfg.pcpSize,
      dcpSize: cfg.dcpSize,
      enableEp: report.primaryPlan.inputSummary.enableEp,
      gpuMemoryUtilization: cfg.gpuMemoryUtilization,
      maxModelLen: cfg.maxModelLen,
      maxNumBatchedTokens: cfg.maxNumBatchedTokens,
      maxNumSeqs: cfg.maxNumSeqs,
      cudagraphMode: cfg.cudagraphMode,
      ...(isPd
        ? {
            prefillInstances: cfg.prefillInstances,
            decodeInstances: cfg.decodeInstances,
            kvConnector: cfg.kvConnector ?? "MooncakeConnectorV1",
            decodeCardId: report.decodePlan?.card.id ?? cfg.decodeCardId ?? cfg.cardId,
            decodeWeightPrecision:
              report.decodePlan?.inputSummary.weightPrecision ??
              cfg.decodeWeightPrecision ??
              cfg.weightPrecision,
            ...((cfg.decodeTotalDeviceGiB !== undefined || checked.decodeTotalDeviceGiB !== undefined) &&
            report.decodePlan
              ? { decodeTotalDeviceGiB: round2(report.decodePlan.totalHbmBytes / GIB) }
              : {}),
            decodeTpSize: cfg.decodeTpSize ?? cfg.tpSize,
            decodeDpSize: cfg.decodeDpSize ?? cfg.dpSize,
            ...(report.decodePlan?.inputSummary.dpLocalSize !== undefined
              ? { decodeDpLocalSize: report.decodePlan.inputSummary.dpLocalSize }
              : {}),
            decodePpSize: cfg.decodePpSize ?? cfg.ppSize,
            decodeEnableEp: report.decodePlan?.inputSummary.enableEp ?? false,
            decodeCudagraphMode: decodePool?.cudagraphMode ?? cfg.decodeCudagraphMode ?? cfg.cudagraphMode,
            decodeEnforceEager: decodePool?.enforceEager ?? Boolean(cfg.decodeEnforceEager),
            ...(decodePool?.numSpecTokens !== undefined
              ? { decodeNumSpecTokens: decodePool.numSpecTokens }
              : {}),
          }
        : { instanceCount: cfg.instanceCount }),
    },
    hardware: {
      cardId: report.hardware.cardId,
      cardName: report.hardware.cardName,
      hbmGiB: round2(report.hardware.hbmGiB),
      diesPerCard: report.hardware.diesPerCard,
      totalNodes: report.hardware.totalNodes,
      totalPhysicalCards: report.hardware.totalPhysicalCards,
      totalRanks: report.hardware.totalRanks,
      ranksPerInstance: report.hardware.ranksPerInstance,
    },
    perRankHbmLedger: {
      primaryStageBreakdownGiB: summarizePlanStages(report.primaryPlan),
      primary: summarizeRankLedger(
        primaryRole?.ranks ?? report.hardware.ranks,
        isPd ? "prefill" : "mixed",
        primaryRole?.instanceCount ?? (isPd ? cfg.prefillInstances : cfg.instanceCount),
      ),
      ...(report.decodePlan && decodeRole
        ? {
            decodeStageBreakdownGiB: summarizePlanStages(report.decodePlan),
            decode: summarizeRankLedger(decodeRole.ranks, "decode", decodeRole.instanceCount),
          }
        : {}),
    },
    kvCapacity: {
      blockSizeTokens: report.kvCapacity.blockSizeTokens,
      kvBytesPerBlock: Math.round(report.kvCapacity.kvBytesPerBlock),
      usableBlocksPerDpLane: report.kvCapacity.usableBlocksPerDpLane,
      usableBlocksRange: report.kvCapacity.usableBlocksRange,
      blocksNeededForMaxModelLen: report.kvCapacity.blocksNeededForMaxModelLen,
      singleSeqBlockDeficit: report.kvCapacity.singleSeqBlockDeficit,
      fullContextConcurrentSeqs: report.kvCapacity.fullContextConcurrentSeqs,
    },
    ...(report.primaryPlan.visionEncoderLedger
      ? {
          visionEncoder: {
            available: report.primaryPlan.visionEncoderAvailable,
            includedInBudget: report.primaryPlan.visionEncoderLedger.includedInBudget,
            weightsPerRankGiB: round2(report.primaryPlan.visionEncoderLedger.weightsPerRankBytes / GIB),
            activationPeakGiB: round2(report.primaryPlan.visionEncoderLedger.activationPeakBytes / GIB),
            ecCachePoolGiB: round2(report.primaryPlan.visionEncoderLedger.ecCachePoolBytes / GIB),
            totalPerRankHbmDeltaGiB: round2(
              report.primaryPlan.visionEncoderLedger.totalPerRankHbmDeltaBytes / GIB,
            ),
            visualTokensPerImage: report.primaryPlan.visionEncoderLedger.visualTokensPerImage,
          },
        }
      : {}),
    ascendSupportByVersion,
    simulationEligibility: {
      canBoot: report.canBoot,
      canSimulateLive: report.canSimulateLive,
      blockerKind: report.blockerKind,
      blockerHeadline: report.blockerHeadline ? redactSensitiveText(report.blockerHeadline) : null,
      clockDiagnosis: primaryDiag
        ? { category: primaryDiag.category, summary: primaryDiag.summary, headline: primaryDiag.headline }
        : decodeDiag
          ? { category: decodeDiag.category, summary: decodeDiag.summary, headline: decodeDiag.headline }
          : null,
      recommendedAction: {
        kind: report.recommendedAction.kind,
        label: report.recommendedAction.label,
        rationale: redactSensitiveText(report.recommendedAction.rationale),
      },
    },
    cliAndExport: {
      canExportDeployPack,
      exportBlockers: Array.from(new Set(exportBlockers)),
      cliCommands,
    },
    findings: report.findings.map((f) => ({
      severity: f.severity,
      title: redactSensitiveText(f.title),
      message: redactSensitiveText(f.message),
    })),
    ...(isPd
      ? {
          pdBoundaryChecks: report.pdBoundaryChecks.map((c) => ({
            reqId: c.reqId,
            valid: c.valid,
            requiredSourceBlocks: c.requiredSourceBlocks,
            requiredTargetBlocks: c.requiredTargetBlocks,
            ...(c.reason ? { reason: redactSensitiveText(c.reason) } : {}),
          })),
        }
      : {}),
  };
}
