import { type DeployPlanReport, GIB } from "../../modelspec/deployCalculator";
import { blocksAtLength } from "../../modelspec/kvAdmission";
import type { PdDeployPlanReport } from "../../modelspec/pdDeployCalculator";
import { pullBoundary } from "../../modelspec/pdPayload";
import { rankLocation } from "../../modelspec/placement";
import { rankMemoryBudget } from "../../modelspec/rankMemory";
import type { ModelSpec, QuantPrecisionMap } from "../../modelspec/types";
import { unsupportedClock } from "./clockSupport";
import type { Job } from "./events";
import { kernelRevision } from "./kernels";
import type {
  ParsedWorkbenchScript,
  ResolvedWorkbenchModel,
  WorkbenchDeploymentReport,
  WorkbenchMemoryCell,
  WorkbenchRankMemory,
} from "./trace/types";
import type {
  InstanceId,
  PdBoundaryCheck,
  PoolRole,
  RankBinding,
  RoleDeployment,
  RunIdentity,
} from "./workbenchContracts";

const FNV64_OFFSET = 0xcbf29ce484222325n;
const FNV64_PRIME = 0x100000001b3n;
const FNV64_MASK = 0xffffffffffffffffn;

export function fnv1a64Hex(input: string): string {
  let hash = FNV64_OFFSET;
  for (let i = 0; i < input.length; i++) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = (hash * FNV64_PRIME) & FNV64_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

function stableStringify(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    return Number.isFinite(value) ? JSON.stringify(Object.is(value, -0) ? 0 : value) : "null";
  }
  if (Array.isArray(value)) {
    const items = new Array<string>(value.length);
    for (let i = 0; i < value.length; i++) {
      const el = value[i];
      items[i] = el === undefined ? "null" : stableStringify(el);
    }
    return `[${items.join(",")}]`;
  }
  if (typeof value === "object") {
    const rec = value as Record<string, unknown>;
    const keys = Object.keys(rec).sort();
    const parts: string[] = [];
    for (const k of keys) {
      const v = rec[k];
      if (v === undefined) continue;
      parts.push(`${JSON.stringify(k)}:${stableStringify(v)}`);
    }
    return `{${parts.join(",")}}`;
  }
  return "null";
}

/**
 * Canonical structural hash of a ModelSpec covering all per-layer attention/MLP
 * dimensions, loop schedules, bundled draft specs, Engram/PLE tables, and vision specs.
 * Independent of JSON object key order and cosmetic display metadata.
 */
export function computeCanonicalSpecHash(spec: ModelSpec): string {
  const canonical = {
    modelType: spec.modelType,
    architectures: spec.architectures,
    hidden: spec.hidden,
    numLayers: spec.numLayers,
    numAttentionHeads: spec.numAttentionHeads ?? null,
    vocab: spec.vocab,
    tieWordEmbeddings: spec.tieWordEmbeddings,
    rmsNormEps: spec.rmsNormEps,
    dtype: spec.dtype,
    bytesPerParam: spec.bytesPerParam,
    maxPosition: spec.maxPosition,
    derivedMaxPosition: spec.derivedMaxPosition ?? null,
    autoDefaultMaxPosition: spec.autoDefaultMaxPosition ?? null,
    modelMaxLength: spec.modelMaxLength ?? null,
    hasRopeScaling: Boolean(spec.hasRopeScaling),
    layers: spec.layers,
    executionSchedule: spec.executionSchedule ?? null,
    topLevelExtraParams: spec.topLevelExtraParams ?? null,
    numMtpLayers: spec.numMtpLayers,
    bundledDspark: spec.bundledDspark ?? null,
    engram: spec.engram ?? null,
    isMultimodalTextOnly: Boolean(spec.isMultimodalTextOnly),
    visionConfigOmitted: Boolean(spec.visionConfigOmitted),
    visionSpec: spec.visionSpec ?? null,
  };
  return `spec:${fnv1a64Hex(stableStringify(canonical))}`;
}

/**
 * Canonical structural hash of a QuantPrecisionMap covering topLevel roles,
 * per-layer module precision assignments, expert layouts/counts, sparseIndexer,
 * conditionalTables, groupSize, and rotation. Key-order independent.
 */
export function computeCanonicalQuantMapHash(qm?: QuantPrecisionMap): string {
  if (!qm) return "no-qm";
  const canonical = {
    modelQuantType: qm.modelQuantType ?? null,
    groupSize: qm.groupSize ?? null,
    rotation: qm.rotation ?? null,
    topLevel: qm.topLevel,
    sparseIndexer: qm.sparseIndexer ?? null,
    conditionalTables: qm.conditionalTables ?? null,
    layers: qm.layers,
    mappedLayerCount: qm.mappedLayerCount,
    mappedModuleCount: qm.mappedModuleCount,
    floatModuleCount: qm.floatModuleCount,
    quantizedModuleCount: qm.quantizedModuleCount,
    floatFallbackLayers: [...qm.floatFallbackLayers].sort((a, b) => a - b),
    fullyFloatLayers: [...qm.fullyFloatLayers].sort((a, b) => a - b),
    quantTokens: [...qm.quantTokens].sort(),
  };
  return `qm:${fnv1a64Hex(stableStringify(canonical))}`;
}

export function computeModelIdentityKey(model: ResolvedWorkbenchModel): string {
  const specHash = computeCanonicalSpecHash(model.spec);
  const quantHash = computeCanonicalQuantMapHash(model.quantPrecisionMap);
  return `${model.id}:${fnv1a64Hex(`${model.id}|${specHash}|${quantHash}`)}`;
}

export function computeWorkloadIdentityKey(
  jobs: readonly {
    readonly input: number;
    readonly output: number;
    readonly arrivalMs?: number;
    readonly cachedTokens?: number;
  }[],
  options?: { readonly includeArrivalMs?: boolean },
): string {
  const includeArrivalMs = options?.includeArrivalMs ?? true;
  const parts = new Array<string>(jobs.length);
  for (let i = 0; i < jobs.length; i++) {
    const j = jobs[i]!;
    parts[i] = includeArrivalMs
      ? `${j.arrivalMs ?? 0},${j.input},${j.output},${j.cachedTokens ?? 0}`
      : `${j.input},${j.output},${j.cachedTokens ?? 0}`;
  }
  return `jobs${jobs.length}:${fnv1a64Hex(parts.join(";"))}`;
}

export function computeScriptIdentityKey(scriptAudit: ParsedWorkbenchScript | null): string {
  if (!scriptAudit) return "no-script";
  const normalized = scriptAudit.rawText.replace(/\r\n?/g, "\n").trim();
  return normalized ? `script:${fnv1a64Hex(normalized)}` : "no-script";
}

/**
 * Canonical experiment identity from resolved effective parameters, model, workload,
 * rule version, and kernel calibration version (Round 2 §1.4 Rule 10).
 * Explicit overrides that match effective defaults yield the exact same key.
 */
export function computeEffectiveInputKey(
  deployment: Pick<WorkbenchDeploymentReport, "model" | "effectiveConfig" | "jobs" | "kvCapacity">,
): string {
  const cfg = deployment.effectiveConfig;
  const srf = cfg.shortRequestFirst?.enabled
    ? {
        enabled: true,
        thresholdTokens: cfg.shortRequestFirst.thresholdTokens ?? 256,
        maxLongWaitMs: cfg.shortRequestFirst.maxLongWaitMs ?? 0,
      }
    : null;

  const common = {
    modelKey: computeModelIdentityKey(deployment.model),
    workloadKey: computeWorkloadIdentityKey(deployment.jobs),
    ruleVersion: cfg.version,
    kernelVersion: kernelRevision,
    topology: cfg.topology,
    cardId: cfg.cardId,
    weightPrecision: cfg.weightPrecision,
    activationDtype: cfg.activationDtype ?? "auto",
    kvCacheDtype: cfg.kvCacheDtype,
    blockSizeTokens: deployment.kvCapacity.blockSizeTokens,
    tpSize: cfg.tpSize,
    dpSize: cfg.dpSize,
    dpLocalSize: cfg.dpLocalSize ?? null,
    ppSize: cfg.ppSize,
    pcpSize: cfg.pcpSize,
    dcpSize: cfg.dcpSize,
    enableEp: cfg.enableEp,
    enableSharedExpertDp: Boolean(cfg.enableEp && cfg.enableSharedExpertDp),
    enableEplb: Boolean(cfg.enableEp && cfg.enableEplb),
    numRedundantExperts: cfg.enableEp && cfg.enableEplb ? (cfg.numRedundantExperts ?? 0) : 0,
    gpuMemoryUtilization: Number(cfg.gpuMemoryUtilization.toFixed(6)),
    maxModelLen: cfg.maxModelLen,
    maxNumBatchedTokens: cfg.maxNumBatchedTokens,
    maxNumSeqs: cfg.maxNumSeqs,
    cudagraphMode: cfg.cudagraphMode,
    maxCudagraphCaptureSize: cfg.cudagraphMode === "NONE" ? null : (cfg.maxCudagraphCaptureSize ?? null),
    weightNzMode: cfg.weightNzMode,
    enableMlapo: Boolean(cfg.enableMlapo),
    useV2ModelRunner: cfg.useV2ModelRunner ?? null,
    hcclBuffsizeMiB: cfg.hcclBuffsizeMiB ?? null,
    visibleDevices: cfg.visibleDevices ? cfg.visibleDevices.join(",") : null,
    shortRequestFirst: srf,
    ...(cfg.schedulingPolicy ? { schedulingPolicy: cfg.schedulingPolicy } : {}),
    ...(cfg.batchJobSchedEnabled ? { batchJobSchedEnabled: true } : {}),
    ...(cfg.kvRole ? { kvRole: cfg.kvRole } : {}),
    ...(cfg.includeVisionEncoder && deployment.model.spec.visionSpec ? { includeVisionEncoder: true } : {}),
    ...(cfg.totalDeviceGiB !== undefined ? { totalDeviceGiB: Number(cfg.totalDeviceGiB.toFixed(6)) } : {}),
    ...(cfg.weightRevision !== undefined ? { weightRevision: cfg.weightRevision } : {}),
  };

  const effDecodeCardId = cfg.decodeCardId ?? cfg.cardId;
  const inheritedDecodeTotalDeviceGiB = effDecodeCardId === cfg.cardId ? cfg.totalDeviceGiB : undefined;
  const effDecodeTotalDeviceGiB = cfg.decodeTotalDeviceGiB ?? inheritedDecodeTotalDeviceGiB;
  const effDecodeCudagraphMode = cfg.decodeEnforceEager
    ? "NONE"
    : (cfg.decodeCudagraphMode ?? cfg.cudagraphMode);
  const normalizeSpecSig = (
    tokens: number | undefined,
    specCfg: Readonly<Record<string, unknown>> | undefined,
  ) => {
    const resolvedTok =
      tokens !== undefined
        ? Math.max(0, Math.trunc(tokens))
        : typeof specCfg?.num_speculative_tokens === "number" &&
            Number.isFinite(specCfg.num_speculative_tokens)
          ? Math.max(0, Math.trunc(specCfg.num_speculative_tokens))
          : 0;
    if (resolvedTok <= 0 && !specCfg) return null;
    const method = typeof specCfg?.method === "string" ? specCfg.method : resolvedTok > 0 ? "mtp" : null;
    const draftTp =
      typeof specCfg?.draft_tensor_parallel_size === "number" ? specCfg.draft_tensor_parallel_size : null;
    const quant = typeof specCfg?.quantization === "string" ? specCfg.quantization : null;
    return { tokens: resolvedTok, method, ...(draftTp ? { draftTp } : {}), ...(quant ? { quant } : {}) };
  };
  const mixedSpecSig =
    cfg.topology !== "pd" ? normalizeSpecSig(cfg.numSpecTokens, cfg.speculativeConfig) : null;
  const decodeSpecSig =
    cfg.topology === "pd"
      ? cfg.decodeNumSpecTokens === 0
        ? null
        : normalizeSpecSig(
            cfg.decodeNumSpecTokens ?? cfg.numSpecTokens,
            cfg.decodeSpeculativeConfig ?? cfg.speculativeConfig,
          )
      : null;

  const canonical =
    cfg.topology === "pd"
      ? {
          ...common,
          prefillInstances: cfg.prefillInstances,
          decodeInstances: cfg.decodeInstances,
          payloadGiBps: Number(cfg.payloadGiBps.toFixed(6)),
          ...(cfg.kvConnector && cfg.kvConnector !== "MooncakeConnectorV1"
            ? { kvConnector: cfg.kvConnector }
            : {}),
          ...(cfg.decodeCardId && cfg.decodeCardId !== cfg.cardId ? { decodeCardId: cfg.decodeCardId } : {}),
          ...(cfg.decodeWeightPrecision && cfg.decodeWeightPrecision !== cfg.weightPrecision
            ? { decodeWeightPrecision: cfg.decodeWeightPrecision }
            : {}),
          ...(effDecodeTotalDeviceGiB !== undefined &&
          effDecodeTotalDeviceGiB !== inheritedDecodeTotalDeviceGiB
            ? { decodeTotalDeviceGiB: Number(effDecodeTotalDeviceGiB.toFixed(6)) }
            : {}),
          ...(effDecodeCudagraphMode !== cfg.cudagraphMode
            ? { decodeCudagraphMode: effDecodeCudagraphMode }
            : {}),
          ...(cfg.decodeEnforceEager !== undefined &&
          Boolean(cfg.decodeEnforceEager) !== Boolean(cfg.enforceEager)
            ? { decodeEnforceEager: Boolean(cfg.decodeEnforceEager) }
            : {}),
          ...(decodeSpecSig ? { decodeSpec: decodeSpecSig } : {}),
          ...(cfg.decodeTpSize !== undefined ||
          cfg.decodeDpSize !== undefined ||
          cfg.decodeDpLocalSize !== undefined ||
          cfg.decodePpSize !== undefined ||
          cfg.decodePcpSize !== undefined ||
          cfg.decodeDcpSize !== undefined ||
          cfg.decodeEnableEp !== undefined ||
          cfg.decodeVisibleDevices
            ? { decodeParallel: decodeParallelSignature(cfg) }
            : {}),
          decodeMaxModelLen: cfg.decodeMaxModelLen ?? cfg.maxModelLen,
          decodeMaxNumBatchedTokens: cfg.decodeMaxNumBatchedTokens ?? cfg.maxNumBatchedTokens,
          decodeMaxNumSeqs: cfg.decodeMaxNumSeqs ?? cfg.maxNumSeqs,
          decodeGpuMemoryUtilization: Number(
            (cfg.decodeGpuMemoryUtilization ?? cfg.gpuMemoryUtilization).toFixed(6),
          ),
          // Only present when a V23 gateway is selected, so legacy greedy keys stay byte-identical.
          ...(cfg.pdGatewayPolicy
            ? {
                pdGateway: {
                  policy: cfg.pdGatewayPolicy,
                  apiReplicas: Math.max(1, Math.floor(cfg.pdGatewayApiReplicas ?? 1)),
                },
              }
            : {}),
        }
      : {
          ...common,
          ...(mixedSpecSig ? { spec: mixedSpecSig } : {}),
          instanceCount: cfg.instanceCount,
        };

  return `eff:${fnv1a64Hex(JSON.stringify(canonical))}`;
}

function decodeParallelSignature(cfg: WorkbenchDeploymentReport["effectiveConfig"]) {
  return [
    cfg.decodeTpSize ?? cfg.tpSize,
    cfg.decodeDpSize ?? cfg.dpSize,
    cfg.decodeDpLocalSize ?? cfg.dpLocalSize ?? null,
    cfg.decodePpSize ?? cfg.ppSize,
    cfg.decodePcpSize ?? cfg.pcpSize,
    cfg.decodeDcpSize ?? cfg.dcpSize,
    cfg.decodeEnableEp ?? cfg.enableEp,
    cfg.decodeVisibleDevices ?? cfg.visibleDevices ?? null,
  ];
}

/** Human-readable topology signature (`2P1D`, `4P4D`, or `1×混部`) used to bind A/B pair identity. */
export function computeTopologySignature(
  cfg: Pick<
    WorkbenchDeploymentReport["effectiveConfig"],
    "topology" | "prefillInstances" | "decodeInstances" | "instanceCount"
  >,
): string {
  return cfg.topology === "pd"
    ? `${cfg.prefillInstances}P${cfg.decodeInstances}D`
    : `${cfg.instanceCount}×混部`;
}

/**
 * Policy-agnostic configuration identity (P1-01): covers model, workload, hardware, topology,
 * instance counts, and scheduler parameters while excluding `pdGatewayPolicy`, so A = Proxy and
 * B = Motor of the same configuration share one exact `configKey`.
 */
export function computeGatewayConfigKey(
  deployment: Pick<WorkbenchDeploymentReport, "model" | "effectiveConfig" | "jobs" | "kvCapacity">,
): string {
  const { pdGatewayPolicy: _omitPolicy, ...restCfg } = deployment.effectiveConfig;
  return computeEffectiveInputKey({
    model: deployment.model,
    jobs: deployment.jobs,
    kvCapacity: deployment.kvCapacity,
    effectiveConfig: restCfg as WorkbenchDeploymentReport["effectiveConfig"],
  });
}

export function buildRunIdentity(
  deployment: WorkbenchDeploymentReport,
  options?: {
    readonly sessionId?: string;
    readonly runId?: string;
    readonly revision?: number;
  },
): RunIdentity {
  const effectiveInputKey = computeEffectiveInputKey(deployment);
  const sessionId = options?.sessionId ?? "local-session";
  const revision = options?.revision ?? 0;
  const runId = options?.runId ?? `run:${sessionId}:r${revision}:${effectiveInputKey.slice(4, 16)}`;
  return Object.freeze({
    schemaVersion: 2,
    sessionId,
    runId,
    revision,
    effectiveInputKey,
    modelKey: computeModelIdentityKey(deployment.model),
    workloadKey: computeWorkloadIdentityKey(deployment.jobs),
    scriptKey: computeScriptIdentityKey(deployment.scriptAudit),
    ruleVersion: deployment.effectiveConfig.version,
    kernelVersion: kernelRevision,
  });
}

export function buildPlanRankMemories(
  plan: DeployPlanReport,
  buildCells: (
    hbmGiB: number,
    budgetGiB: number,
    weightGiB: number,
    runtimeGiB: number,
    kvGiB: number,
    overflowGiB: number,
  ) => readonly WorkbenchMemoryCell[],
): readonly WorkbenchRankMemory[] {
  const q2 = plan.fourQuestions.q2Capacity;
  const perNode = plan.placement.perNode;
  const diesPerCard = plan.card.diesPerPhysicalCard;
  const ranksPerInstance = q2.currentTotalCards;
  const ranks: WorkbenchRankMemory[] = [];
  for (let rank = 0; rank < ranksPerInstance; rank++) {
    const loc = rankLocation(plan, rank);
    const bytes = rankMemoryBudget(plan, loc.stage);
    const hbmGiB = plan.totalHbmBytes / GIB;
    const budgetGiB = plan.requestedBytes / GIB;
    const weightGiB = bytes.weight / GIB;
    const runtimeGiB = bytes.runtime / GIB;
    const kvGiB = bytes.kv / GIB;
    const overflowGiB = bytes.over / GIB;
    const unbudgetedReserveGiB = Math.max(0, hbmGiB - budgetGiB);
    const device = plan.placement.order?.[rank % perNode] ?? rank % perNode;
    ranks.push(
      Object.freeze({
        rank,
        device,
        node: Math.floor(rank / perNode),
        card: Math.floor(device / diesPerCard),
        die: device % diesPerCard,
        tp: loc.tp,
        dp: loc.dp,
        pp: loc.pp,
        ep: loc.ep,
        hbmGiB,
        budgetGiB,
        weightGiB,
        runtimeGiB,
        kvGiB,
        unbudgetedReserveGiB,
        overflowGiB,
        isBottleneckStage: Boolean(loc.stage?.isBottleneck),
        cells64: buildCells(hbmGiB, budgetGiB, weightGiB, runtimeGiB, kvGiB, overflowGiB),
      }),
    );
  }
  return Object.freeze(ranks);
}

function formatReqTag(id: number): string {
  return `#${String(id + 1).padStart(2, "0")}`;
}

export function maxBlocksAcrossPagedStages(
  q2: Pick<DeployPlanReport["fourQuestions"]["q2Capacity"], "ppStageSlices" | "effectiveBlockSize">,
  tokens: number,
): number {
  const slices = q2.ppStageSlices;
  if (!slices || slices.length === 0) {
    return Math.ceil(tokens / Math.max(1, q2.effectiveBlockSize));
  }
  let maxBlocks = 0;
  let sawPaged = false;
  for (const slice of slices) {
    const blocks = blocksAtLength(slice.layout, tokens);
    if (blocks > 0) {
      sawPaged = true;
      if (blocks > maxBlocks) maxBlocks = blocks;
    }
  }
  return sawPaged ? maxBlocks : blocksAtLength(slices[0]!.layout, tokens);
}

export function buildPdBoundaryChecks(
  pdPlan: PdDeployPlanReport,
  jobs: readonly Job[],
): readonly PdBoundaryCheck[] {
  const pPlan = pdPlan.prefillPlan;
  const dPlan = pdPlan.decodePlan;
  const pQ2 = pPlan.fourQuestions.q2Capacity;
  const dQ2 = dPlan.fourQuestions.q2Capacity;
  const pMaxLen = pPlan.inputSummary.maxModelLen;
  const dMaxLen = dPlan.inputSummary.maxModelLen;

  const pBlocksFor = (tokens: number): number => maxBlocksAcrossPagedStages(pQ2, tokens);
  const dBlocksFor = (tokens: number): number => maxBlocksAcrossPagedStages(dQ2, tokens);

  const isMooncakePull = pdPlan.connector === "MooncakeConnectorV1";
  const boundaryCache = new Map<number, ReturnType<typeof pullBoundary>>();
  const checks: PdBoundaryCheck[] = new Array(jobs.length);

  for (let reqId = 0; reqId < jobs.length; reqId++) {
    const job = jobs[reqId]!;
    let prefillTokens: number;
    let transferredPrefixTokens: number;
    if (isMooncakePull) {
      let boundary = boundaryCache.get(job.input);
      if (!boundary) {
        boundary = pullBoundary(pdPlan, job.input);
        boundaryCache.set(job.input, boundary);
      }
      prefillTokens = boundary.prefillTokens;
      transferredPrefixTokens = boundary.decodePrefix;
    } else {
      prefillTokens = job.input;
      transferredPrefixTokens = job.input;
    }
    const decodeContextTokens = job.input + job.output;
    const requiredSourceBlocks = pBlocksFor(prefillTokens);
    const requiredTargetBlocks = dBlocksFor(Math.max(1, decodeContextTokens - 1));

    let reason: string | null = null;
    if ((job.cachedTokens ?? 0) !== 0) {
      reason = `${formatReqTag(reqId)} 包含预热前缀缓存（${job.cachedTokens} Token），冷启动跨池拉取未建模`;
    } else if (job.input + 1 > pMaxLen) {
      reason = `P 池上下文不足：${formatReqTag(reqId)} 准入需 ${job.input + 1} Token（input + 1），超过 P 池 max-model-len (${pMaxLen})`;
    } else if (decodeContextTokens > dMaxLen) {
      reason = `D 池上下文不足：${formatReqTag(reqId)} 完整生成需 ${decodeContextTokens} Token（input + output），超过 D 池 max-model-len (${dMaxLen})`;
    } else if (requiredSourceBlocks > pQ2.usableBlocksPoint) {
      reason = `P 池 KV 块不足：${formatReqTag(reqId)} 预填需 ${requiredSourceBlocks} 块，超过 P 池单通道可用 ${pQ2.usableBlocksPoint} 块`;
    } else if (requiredTargetBlocks > dQ2.usableBlocksPoint) {
      reason = `D 池 KV 块不足：${formatReqTag(reqId)} 生成驻留需 ${requiredTargetBlocks} 块，超过 D 池单通道可用 ${dQ2.usableBlocksPoint} 块`;
    }

    checks[reqId] = Object.freeze({
      reqId,
      inputTokens: job.input,
      outputTokens: job.output,
      prefillTokens,
      transferredPrefixTokens,
      decodeContextTokens,
      requiredSourceBlocks,
      requiredTargetBlocks,
      valid: reason === null,
      reason,
    });
  }

  return Object.freeze(checks);
}

function deriveRoleBlocker(
  plan: DeployPlanReport,
  maxModelLen: number,
  longestJobTokensForRole: number,
  requiredBlocksForLongestJob: number,
  visibleDevicesCount: number | undefined,
  crossPoolBlocked: boolean,
  srfInvalid: boolean,
): {
  readonly canBoot: boolean;
  readonly canReplayUnconditionally: boolean;
  readonly blockerKind: WorkbenchDeploymentReport["blockerKind"];
} {
  const q2 = plan.fourQuestions.q2Capacity;
  const s = plan.inputSummary;
  const perNode = plan.placement.perNode;
  const neededVisible = Math.min(perNode, s.tpSize * s.dpSize * s.ppSize * s.pcpSize);
  if (
    srfInvalid ||
    plan.placement.invalid ||
    (visibleDevicesCount !== undefined && visibleDevicesCount < neededVisible)
  ) {
    return { canBoot: false, canReplayUnconditionally: false, blockerKind: "boot-config" };
  }
  if (
    q2.oomStatus === "weights_exceed_budget" ||
    q2.oomStatus === "weights_plus_activation_exceed_budget" ||
    q2.oomStatus === "non_kv_exceeds_budget"
  ) {
    return { canBoot: false, canReplayUnconditionally: false, blockerKind: "boot-oom" };
  }
  if (q2.oomStatus === "insufficient_for_single_max_len_seq") {
    return { canBoot: false, canReplayUnconditionally: false, blockerKind: "boot-single-seq-kv" };
  }
  if (plan.fourQuestions.q1Fit.verdict === "blocked" || crossPoolBlocked) {
    return { canBoot: false, canReplayUnconditionally: false, blockerKind: "boot-config" };
  }
  if (longestJobTokensForRole > maxModelLen || requiredBlocksForLongestJob > q2.usableBlocksPoint) {
    return { canBoot: true, canReplayUnconditionally: false, blockerKind: "traffic-exceeds-context" };
  }
  if (q2.oomStatus === "tight_budget_oom_risk") {
    return { canBoot: true, canReplayUnconditionally: false, blockerKind: "tight-budget-risk" };
  }
  if (unsupportedClock(plan)) {
    return { canBoot: true, canReplayUnconditionally: false, blockerKind: "unsupported-clock" };
  }
  return { canBoot: true, canReplayUnconditionally: true, blockerKind: null };
}

export function buildRoleDeployments(params: {
  readonly topology: "mixed" | "pd";
  readonly primaryPlan: DeployPlanReport;
  readonly primaryRanks: readonly WorkbenchRankMemory[];
  readonly decodePlan: DeployPlanReport | null;
  readonly decodeRanks: readonly WorkbenchRankMemory[] | null;
  readonly pdPlan: PdDeployPlanReport | null;
  readonly pdBoundaryChecks: readonly PdBoundaryCheck[];
  readonly effectiveConfig: WorkbenchDeploymentReport["effectiveConfig"];
  readonly longestMixedTokens: number;
  readonly longestMixedBlocks: number;
  readonly srfInvalid: boolean;
}): readonly RoleDeployment[] {
  const {
    topology,
    primaryPlan,
    primaryRanks,
    decodePlan,
    decodeRanks,
    pdPlan,
    pdBoundaryChecks,
    effectiveConfig,
    longestMixedTokens,
    longestMixedBlocks,
    srfInvalid,
  } = params;
  const visibleCount = effectiveConfig.visibleDevices?.length;
  const crossBlocked = pdPlan?.crossPoolChecks.verdict === "blocked";

  const makeRole = (
    role: PoolRole,
    prefix: "A" | "P" | "D",
    instanceCount: number,
    plan: DeployPlanReport,
    ranks: readonly WorkbenchRankMemory[],
    maxModelLen: number,
    maxNumBatchedTokens: number,
    maxNumSeqs: number,
    gpuMemoryUtilization: number,
    longestJobTokensForRole: number,
    requiredBlocksForLongestJob: number,
  ): RoleDeployment => {
    const q2 = plan.fourQuestions.q2Capacity;
    const instanceIds: InstanceId[] = Array.from(
      { length: instanceCount },
      (_, idx) => `${prefix}${String(idx + 1).padStart(2, "0")}`,
    );
    const status = deriveRoleBlocker(
      plan,
      maxModelLen,
      longestJobTokensForRole,
      requiredBlocksForLongestJob,
      role === "decode" ? (effectiveConfig.decodeVisibleDevices?.length ?? visibleCount) : visibleCount,
      Boolean(crossBlocked),
      srfInvalid,
    );
    return Object.freeze({
      role,
      instanceIds: Object.freeze(instanceIds),
      instanceCount,
      nodesPerInstance: plan.placement.nodes,
      cardsPerInstance: q2.currentPhysicalCards,
      tpSize: plan.inputSummary.tpSize,
      dpSize: plan.inputSummary.dpSize,
      ppSize: plan.inputSummary.ppSize,
      enableEp: plan.inputSummary.enableEp,
      maxModelLen,
      maxNumBatchedTokens,
      maxNumSeqs,
      gpuMemoryUtilization,
      blockSizeTokens: q2.effectiveBlockSize,
      kvBytesPerBlock: q2.kvBytesPerBlock,
      usableBlocksPerLane: q2.usableBlocksPoint,
      usableBlocksRange: q2.usableBlocksRange,
      requiredBlocksForMaxLen: q2.blocksPerMaxSeq,
      requiredBlocksForLongestJob,
      ranks,
      plan,
      canBoot: status.canBoot,
      canReplayUnconditionally: status.canReplayUnconditionally,
      blockerKind: status.blockerKind,
    });
  };

  if (topology === "pd" && decodePlan && decodeRanks) {
    const maxPrefillTokens = pdBoundaryChecks.reduce((mx, c) => Math.max(mx, c.inputTokens + 1), 0);
    const maxSourceBlocks = pdBoundaryChecks.reduce((mx, c) => Math.max(mx, c.requiredSourceBlocks), 0);
    const maxDecodeTokens = pdBoundaryChecks.reduce((mx, c) => Math.max(mx, c.decodeContextTokens), 0);
    const maxTargetBlocks = pdBoundaryChecks.reduce((mx, c) => Math.max(mx, c.requiredTargetBlocks), 0);

    const prefillRole = makeRole(
      "prefill",
      "P",
      effectiveConfig.prefillInstances,
      primaryPlan,
      primaryRanks,
      effectiveConfig.maxModelLen,
      effectiveConfig.maxNumBatchedTokens,
      effectiveConfig.maxNumSeqs,
      effectiveConfig.gpuMemoryUtilization,
      maxPrefillTokens,
      maxSourceBlocks,
    );
    const decodeRole = makeRole(
      "decode",
      "D",
      effectiveConfig.decodeInstances,
      decodePlan,
      decodeRanks,
      effectiveConfig.decodeMaxModelLen ?? effectiveConfig.maxModelLen,
      effectiveConfig.decodeMaxNumBatchedTokens ?? effectiveConfig.maxNumBatchedTokens,
      effectiveConfig.decodeMaxNumSeqs ?? effectiveConfig.maxNumSeqs,
      effectiveConfig.decodeGpuMemoryUtilization ?? effectiveConfig.gpuMemoryUtilization,
      maxDecodeTokens,
      maxTargetBlocks,
    );
    return Object.freeze([prefillRole, decodeRole]);
  }

  return Object.freeze([
    makeRole(
      "mixed",
      "A",
      effectiveConfig.instanceCount,
      primaryPlan,
      primaryRanks,
      effectiveConfig.maxModelLen,
      effectiveConfig.maxNumBatchedTokens,
      effectiveConfig.maxNumSeqs,
      effectiveConfig.gpuMemoryUtilization,
      longestMixedTokens,
      longestMixedBlocks,
    ),
  ]);
}

export function buildRankBindings(roles: readonly RoleDeployment[]): readonly RankBinding[] {
  const bindings: RankBinding[] = [];
  let globalHostCounter = 0;
  for (const roleDep of roles) {
    for (const instanceId of roleDep.instanceIds) {
      const hostBase = globalHostCounter;
      globalHostCounter += Math.max(1, roleDep.nodesPerInstance);
      for (const mem of roleDep.ranks) {
        const physicalHostId = `host-${String(hostBase + mem.node + 1).padStart(2, "0")}`;
        const pcp = roleDep.plan.inputSummary.pcpSize;
        const group = pcp > 1 ? `:pcp${Math.floor(mem.rank / roleDep.tpSize) % pcp}` : "";
        bindings.push(
          Object.freeze({
            instanceId,
            physicalHostId,
            role: roleDep.role,
            nodeIndex: mem.node,
            deviceIndex: mem.device,
            cardIndex: mem.card,
            dieIndex: mem.die,
            rank: mem.rank,
            dpLaneIndex: mem.dp,
            tpGroupId: `${instanceId}:pp${mem.pp}:dp${mem.dp}${group}:tp`,
            dpGroupId: `${instanceId}:pp${mem.pp}:tp${mem.tp}${group}:dp`,
            ppStageIndex: mem.pp,
            epGroupId: roleDep.enableEp ? `${instanceId}:pp${mem.pp}:ep` : null,
            memory: mem,
          }),
        );
      }
    }
  }
  return Object.freeze(bindings);
}
