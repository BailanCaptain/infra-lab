import { z } from "zod";
import type { RuntimeLoad } from "./workbenchSnapshots";
import {
  evaluateWorkbenchDeployment,
  type WorkbenchConfigOverrides,
  type WorkbenchDeploymentReport,
  type WorkbenchModelInput,
} from "./workbenchTrace";

export const EXPERIMENT_FORMAT = "infra-lab/workbench-v2@1";
const bounded = (max: number) => z.number().int().positive().max(max);
const degree = bounded(128),
  length = bounded(16777216),
  ratio = z.number().positive().max(1);
const devices = z.array(z.number().int().min(0).max(1023)).max(128);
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
        topology: z.enum(["pd", "mixed"]),
        version: z.enum(["v0.30.0", "v0.32.0rc", "v0.34.0", "main", "rfork"]),
        cardId: z.enum(["a2-64g", "a2-32g", "a3-die64g", "310p-24g", "950dt-128g"]),
        weightPrecision: z.enum(["bf16", "fp16", "w8a8", "w8a8_dynamic", "w4a8", "fp8_block", "w8a8sc_310p"]),
        kvCacheDtype: z.enum(["auto", "int8", "mxfp8"]),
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
        numRedundantExperts: z.number().int().min(0).max(4096).optional(),
        eplbRedundantExperts: z.number().int().min(0).max(4096).optional(),
        gpuMemoryUtilization: ratio,
        maxModelLen: length,
        allowLongMaxModelLen: z.boolean().optional(),
        maxNumBatchedTokens: length,
        maxNumSeqs: bounded(65536),
        blockSize: bounded(65536).optional(),
        numSpecTokens: z.number().int().min(0).max(64).optional(),
        speculativeConfig: z.record(safeSpecKey, safeSpecVal).optional(),
        cudagraphMode: z.enum(["NONE", "PIECEWISE", "FULL_DECODE_ONLY", "FULL", "FULL_AND_PIECEWISE"]),
        enforceEager: z.boolean().optional(),
        maxCudagraphCaptureSize: length.optional(),
        hcclBuffsizeMiB: bounded(65536).optional(),
        weightNzMode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
        enableMlapo: z.boolean().optional(),
        useV2ModelRunner: z.boolean().optional(),
        activationDtype: z.enum(["float16", "bfloat16"]).optional(),
        visibleDevices: devices.optional(),
        instanceCount: degree,
        prefillInstances: degree,
        decodeInstances: degree,
        decodeTpSize: degree.optional(),
        decodeDpSize: degree.optional(),
        decodeDpLocalSize: degree.optional(),
        decodePpSize: degree.optional(),
        decodePcpSize: degree.optional(),
        decodeDcpSize: degree.optional(),
        decodeEnableEp: z.boolean().optional(),
        decodeVisibleDevices: devices.optional(),
        decodeMaxNumBatchedTokens: length.optional(),
        decodeMaxNumSeqs: bounded(65536).optional(),
        decodeGpuMemoryUtilization: ratio.optional(),
        decodeMaxModelLen: length.optional(),
        payloadGiBps: z.number().finite().positive(),
        shortRequestFirst: z
          .object({
            enabled: z.boolean(),
            thresholdTokens: z.number().nonnegative().optional(),
            maxLongWaitMs: z.number().nonnegative().optional(),
          })
          .optional(),
        pdGatewayPolicy: z.enum(["round-robin-proxy", "motor-kv-aware"]).optional(),
        pdGatewayApiReplicas: degree.optional(),
      })
      .strict(),
  })
  .strict();

export function saveExperiment(
  report: WorkbenchDeploymentReport,
  model: WorkbenchModelInput,
  load: RuntimeLoad,
  jobs?: WorkbenchDeploymentReport["jobs"],
) {
  const { allowTightBudgetConditional: _, ...overrides } = report.effectiveConfig;
  const value = experiment.parse({
    format: EXPERIMENT_FORMAT,
    model: {
      ...model,
      configJson: typeof model.configJson === "object" ? JSON.stringify(model.configJson) : model.configJson,
    },
    load,
    jobs,
    overrides,
  });
  return JSON.stringify(value, null, 2);
}

export function restoreExperiment(raw: unknown) {
  const result = experiment.safeParse(raw);
  if (!result.success) throw Error(`实验配置无效 · ${result.error.issues[0]!.path.join(".")}`);
  const { model, overrides: c, load, jobs } = result.data;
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
  };
  evaluateWorkbenchDeployment(selection);
  return selection;
}
export type RestoredExperiment = ReturnType<typeof restoreExperiment>;
