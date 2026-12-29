import { z } from "zod";
import { ASCEND_CALC_CARD_IDS } from "../../modelspec/deployCards";
import { WEIGHT_PRECISION_IDS } from "../../modelspec/precisions";
import { CUDA_GRAPH_MODES } from "../../rules/types";
import {
  normalizeVersionInput,
  type VersionProvenance,
  WIRE_RULE_VERSIONS,
} from "../../rules/versionNormalization";
import {
  ACTIVATION_DTYPES,
  EXPERIMENT_FIELD_LIMITS,
  EXPERIMENT_FORMAT,
  KV_CACHE_DTYPES,
  PD_GATEWAY_POLICIES,
  SUPPORTED_PD_CONNECTORS,
  WORKBENCH_TOPOLOGIES,
} from "./experimentFieldRegistry";
import type { RuntimeLoad } from "./workbenchSnapshots";
import {
  evaluateWorkbenchDeployment,
  type WorkbenchConfigOverrides,
  type WorkbenchDeploymentReport,
  type WorkbenchModelInput,
} from "./workbenchTrace";

export { EXPERIMENT_FORMAT };

const bounded = (max: number) => z.number().int().positive().max(max);
const degree = bounded(EXPERIMENT_FIELD_LIMITS.maxDegree),
  length = bounded(EXPERIMENT_FIELD_LIMITS.maxLength),
  ratio = z.number().positive().max(EXPERIMENT_FIELD_LIMITS.maxGpuMemoryUtilization);
const devices = z
  .array(z.number().int().min(0).max(EXPERIMENT_FIELD_LIMITS.maxDeviceId))
  .max(EXPERIMENT_FIELD_LIMITS.maxDevicesArrayLength);
const limit = z.number().finite().nonnegative().nullable();
const safeSpecKey = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const safeSpecVal = z.union([z.boolean(), z.number().finite(), z.string().regex(/^[A-Za-z0-9._-]{1,64}$/)]);
const experiment = z
  .object({
    format: z.literal(EXPERIMENT_FORMAT),
    model: z
      .object({
        presetId: z.string().max(256).optional(),
        displayName: z.string().max(512).optional(),
        configJson: z.string().optional(),
        quantDescriptionJson: z.string().optional(),
        weightRevision: z.string().max(128).optional(),
      })
      .strict(),
    load: z.object({
      kind: z.enum(["open", "closed"]),
      concurrency: bounded(65536),
      qps: z.number().positive().max(100000),
      slo: z.object({
        ttftMs: limit,
        tpotMs: limit,
        e2elMs: limit,
        maxItlMs: limit,
        singleToken: z.enum(["zeroForSlo", "exclude", "fail"]),
        requireUntruncated: z.boolean(),
      }),
    }),
    jobs: z
      .array(
        z.object({
          arrivalMs: z.number().finite().nonnegative(),
          input: length,
          output: length,
          cachedTokens: z.number().int().nonnegative().optional(),
        }),
      )
      .min(1)
      .max(4096)
      .optional(),
    overrides: z
      .object({
        topology: z.enum(WORKBENCH_TOPOLOGIES),
        version: z.enum(WIRE_RULE_VERSIONS),
        requestedVersion: z.enum(WIRE_RULE_VERSIONS).optional(),
        cardId: z.enum(ASCEND_CALC_CARD_IDS),
        weightPrecision: z.enum(WEIGHT_PRECISION_IDS),
        kvCacheDtype: z.enum(KV_CACHE_DTYPES),
        tpSize: degree,
        dpSize: degree,
        ppSize: degree,
        pcpSize: degree,
        dcpSize: degree,
        dpLocalSize: degree.optional(),
        enableEp: z.boolean(),
        enableSharedExpertDp: z.boolean().optional(),
        enableEplb: z.boolean().optional(),
        dynamicEplb: z.boolean().optional(),
        numRedundantExperts: z
          .number()
          .int()
          .min(0)
          .max(EXPERIMENT_FIELD_LIMITS.maxRedundantExperts)
          .optional(),
        eplbRedundantExperts: z
          .number()
          .int()
          .min(0)
          .max(EXPERIMENT_FIELD_LIMITS.maxRedundantExperts)
          .optional(),
        gpuMemoryUtilization: ratio,
        maxModelLen: length,
        allowLongMaxModelLen: z.boolean().optional(),
        maxNumBatchedTokens: length,
        maxNumSeqs: bounded(EXPERIMENT_FIELD_LIMITS.maxNumSeqs),
        blockSize: bounded(EXPERIMENT_FIELD_LIMITS.maxBlockSize).optional(),
        numSpecTokens: z.number().int().min(0).max(EXPERIMENT_FIELD_LIMITS.maxNumSpecTokens).optional(),
        speculativeConfig: z.record(safeSpecKey, safeSpecVal).optional(),
        cudagraphMode: z.enum(CUDA_GRAPH_MODES),
        enforceEager: z.boolean().optional(),
        maxCudagraphCaptureSize: length.optional(),
        hcclBuffsizeMiB: bounded(EXPERIMENT_FIELD_LIMITS.maxHcclBuffsizeMiB).optional(),
        weightNzMode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
        enableMlapo: z.boolean().optional(),
        batchJobSchedEnabled: z.boolean().optional(),
        schedulingPolicy: z.string().max(64).optional(),
        kvRole: z.enum(["kv_producer", "kv_consumer", "kv_both"]).optional(),
        useV2ModelRunner: z.boolean().optional(),
        activationDtype: z.enum(ACTIVATION_DTYPES).optional(),
        visibleDevices: devices.optional(),
        instanceCount: degree,
        prefillInstances: degree,
        decodeInstances: degree,
        decodeCardId: z.enum(ASCEND_CALC_CARD_IDS).optional(),
        decodeWeightPrecision: z.enum(WEIGHT_PRECISION_IDS).optional(),
        decodeTotalDeviceGiB: z
          .number()
          .finite()
          .positive()
          .max(EXPERIMENT_FIELD_LIMITS.maxDeviceGiB)
          .optional(),
        decodeTpSize: degree.optional(),
        decodeDpSize: degree.optional(),
        decodeDpLocalSize: degree.optional(),
        decodePpSize: degree.optional(),
        decodePcpSize: degree.optional(),
        decodeDcpSize: degree.optional(),
        decodeEnableEp: z.boolean().optional(),
        decodeVisibleDevices: devices.optional(),
        decodeMaxNumBatchedTokens: length.optional(),
        decodeMaxNumSeqs: bounded(EXPERIMENT_FIELD_LIMITS.maxNumSeqs).optional(),
        decodeGpuMemoryUtilization: ratio.optional(),
        decodeMaxModelLen: length.optional(),
        decodeCudagraphMode: z.enum(CUDA_GRAPH_MODES).optional(),
        decodeEnforceEager: z.boolean().optional(),
        decodeNumSpecTokens: z.number().int().min(0).max(EXPERIMENT_FIELD_LIMITS.maxNumSpecTokens).optional(),
        decodeSpeculativeConfig: z.record(safeSpecKey, safeSpecVal).optional(),
        payloadGiBps: z.number().finite().positive(),
        kvConnector: z.enum(SUPPORTED_PD_CONNECTORS).optional(),
        totalDeviceGiB: z.number().finite().positive().max(EXPERIMENT_FIELD_LIMITS.maxDeviceGiB).optional(),
        weightRevision: z.string().max(EXPERIMENT_FIELD_LIMITS.maxWeightRevisionLength).optional(),
        exportBlockReasons: z
          .array(z.string().min(1).max(EXPERIMENT_FIELD_LIMITS.maxExportBlockReasonLength))
          .min(1)
          .max(EXPERIMENT_FIELD_LIMITS.maxExportBlockReasons)
          .optional(),
        shortRequestFirst: z
          .object({
            enabled: z.boolean(),
            thresholdTokens: z.number().nonnegative().optional(),
            maxLongWaitMs: z.number().nonnegative().optional(),
          })
          .optional(),
        pdGatewayPolicy: z.enum(PD_GATEWAY_POLICIES).optional(),
        pdGatewayApiReplicas: degree.optional(),
        includeVisionEncoder: z.boolean().optional(),
      })
      .strict(),
  })
  .strict();

export function saveExperiment(
  report: WorkbenchDeploymentReport,
  model: WorkbenchModelInput,
  load: RuntimeLoad,
  jobs?: WorkbenchDeploymentReport["jobs"],
  provenance?: VersionProvenance | null,
) {
  const { allowTightBudgetConditional: _, ...rawOverrides } = report.effectiveConfig;
  const unmodeledParams =
    report.unmodeledScriptParams.length > 0
      ? report.unmodeledScriptParams
      : (report.scriptAudit?.unmodeledParams.map((p) => p.name) ?? []);
  const existingBlockers = rawOverrides.exportBlockReasons ?? [];
  const mergedBlockers = Array.from(
    new Set([
      ...existingBlockers,
      ...(unmodeledParams.length > 0 ? [`启动脚本包含未建模执行参数（${unmodeledParams.join("、")}）`] : []),
    ]),
  ).slice(0, 8);
  const normalizedRequestedVer = provenance?.requestedVersion?.trim().replace(/^releases\//i, "");
  const preserveRequestedVersion =
    provenance &&
    provenance.wasLegacyRedirect &&
    provenance.effectiveVersion === rawOverrides.version &&
    normalizedRequestedVer &&
    (WIRE_RULE_VERSIONS as readonly string[]).includes(normalizedRequestedVer)
      ? (normalizedRequestedVer as (typeof WIRE_RULE_VERSIONS)[number])
      : undefined;
  const overrides = {
    ...rawOverrides,
    ...(preserveRequestedVersion ? { requestedVersion: preserveRequestedVersion } : {}),
    ...(mergedBlockers.length > 0 ? { exportBlockReasons: mergedBlockers } : {}),
  };
  const cleanModel = {
    ...model,
    configJson: typeof model.configJson === "object" ? JSON.stringify(model.configJson) : model.configJson,
  };
  if (overrides.weightRevision === undefined) {
    delete cleanModel.weightRevision;
  }
  const value = experiment.parse({
    format: EXPERIMENT_FORMAT,
    model: cleanModel,
    load,
    jobs,
    overrides,
  });
  return JSON.stringify(value, null, 2);
}

export function restoreExperiment(raw: unknown, opts?: { readonly activeWindow?: readonly string[] }) {
  const result = experiment.safeParse(raw);
  if (!result.success) throw Error(`实验配置无效 · ${result.error.issues[0]!.path.join(".")}`);
  const { model, overrides: rawOverridesWithMeta, load, jobs } = result.data;
  const { requestedVersion: savedRequestedVersion, ...rawOverrides } = rawOverridesWithMeta;
  const versionInputForNorm = savedRequestedVersion ?? rawOverrides.version;
  const verNorm = normalizeVersionInput(versionInputForNorm, {
    allowRfork: true,
    source: "experiment-import",
    ...(opts?.activeWindow ? { activeWindow: opts.activeWindow } : {}),
  });
  if (!verNorm.ok) throw Error(`实验配置无效 · overrides.version`);
  const effectiveNorm =
    savedRequestedVersion && rawOverrides.version !== savedRequestedVersion
      ? normalizeVersionInput(rawOverrides.version, {
          allowRfork: true,
          source: "experiment-import",
          ...(opts?.activeWindow ? { activeWindow: opts.activeWindow } : {}),
        })
      : verNorm;
  if (!effectiveNorm.ok) throw Error(`实验配置无效 · overrides.version`);
  const versionProvenance: VersionProvenance = {
    requestedVersion: verNorm.requestedVersion,
    effectiveVersion: effectiveNorm.effectiveVersion,
    versionSource: verNorm.wasLegacyRedirect ? "legacy-redirect" : effectiveNorm.versionSource,
    wasLegacyRedirect: verNorm.wasLegacyRedirect,
  };
  const c = { ...rawOverrides, version: effectiveNorm.effectiveVersion };
  const ranks = c.tpSize * c.dpSize * c.ppSize * c.pcpSize;
  const decode =
    (c.decodeTpSize ?? c.tpSize) *
    (c.decodeDpSize ?? c.dpSize) *
    (c.decodePpSize ?? c.ppSize) *
    (c.decodePcpSize ?? c.pcpSize);
  if (
    ranks > 128 ||
    decode > 128 ||
    (c.topology === "mixed"
      ? ranks * c.instanceCount
      : ranks * c.prefillInstances + decode * c.decodeInstances) > 2048
  )
    throw Error("实验规模超出工作台范围");
  // Restoring never grants conditional-memory consent or replays shell input.
  // Normalize omitted pdGatewayPolicy on P/D experiments to a single explicit policy
  // so simulation, UI display, and Motor deployment export stay 100% identical.
  const normalizedOverrides: WorkbenchConfigOverrides =
    c.topology === "pd" && c.pdGatewayPolicy === undefined
      ? { ...(c as WorkbenchConfigOverrides), pdGatewayPolicy: "motor-kv-aware" }
      : (c as WorkbenchConfigOverrides);
  const selection = {
    model,
    scriptText: "",
    overrides: normalizedOverrides,
    load,
    jobs: jobs as WorkbenchDeploymentReport["jobs"] | undefined,
    versionProvenance,
  };
  evaluateWorkbenchDeployment(selection);
  return selection;
}
export type RestoredExperiment = ReturnType<typeof restoreExperiment>;
