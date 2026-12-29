import { getCatalogModel } from "../../../modelspec/catalog";
import {
  type DeployPlanInput,
  type DeployPlanReport,
  evaluateDeployPlanFast,
  GIB,
  type KvCacheDtype,
  type WeightPrecision,
} from "../../../modelspec/deployCalculator";
import {
  type AscendCalcCardId,
  getCardMaxRanksPerNode,
  validDeviceTotal,
} from "../../../modelspec/deployCards";
import { isModelslimLoaded } from "../../../modelspec/modelslim";
import { evaluatePdDeployPlan, type PdDeployPlanReport } from "../../../modelspec/pdDeployCalculator";
import { type AscendSupport, ascendSupport } from "../../../modelspec/support";
import type { AscendTargetVersion, CudaGraphMode, RuleVersion } from "../../../rules/types";
import { unsupportedClock } from "../clockSupport";
import { GLM52_BASELINE_SCRIPT, GLM52_SYNTHETIC_JOBS } from "../glm52ChallengePreset";
import type { PdBoundaryCheck } from "../workbenchContracts";
import {
  buildPdBoundaryChecks,
  buildPlanRankMemories,
  buildRankBindings,
  buildRoleDeployments,
  maxBlocksAcrossPagedStages,
} from "../workbenchV2Deployment";
import { parseWorkbenchScript, resolveWorkbenchModel } from "./scriptParser";
import { shortRequestFirstBlocker } from "./srfConstraints";
import {
  MAX_WORKBENCH_AGGREGATE_RANK_BINDINGS,
  MAX_WORKBENCH_INSTANCES_PER_ROLE,
  MAX_WORKBENCH_ROLE_WORLD_SIZE,
  type MemorySegmentRole,
  type ParsedWorkbenchScript,
  type ResolvedWorkbenchModel,
  type ScriptParamAuditEntry,
  UNSUPPORTED_KV_CONNECTOR_PREFIX,
  type WorkbenchConfigOverrides,
  WorkbenchDeploymentBoundsError,
  type WorkbenchDeploymentInput,
  type WorkbenchDeploymentReport,
  type WorkbenchMemoryCell,
  type WorkbenchMemoryCellSegment,
  type WorkbenchRecommendedAction,
} from "./types";

export function buildMemoryCells64(
  hbmGiB: number,
  budgetGiB: number,
  weightGiB: number,
  runtimeGiB: number,
  kvGiB: number,
  overflowGiB: number,
): readonly WorkbenchMemoryCell[] {
  const safeHbm = hbmGiB > 0 ? hbmGiB : 64;
  const cellCap = safeHbm / 64;
  const clampedWeight = Math.min(safeHbm, Math.max(0, weightGiB));
  const remAfterWeight = Math.max(0, safeHbm - clampedWeight);
  const inBudgetRuntime = Math.min(
    remAfterWeight,
    Math.max(0, Math.min(runtimeGiB, Math.max(0, budgetGiB - weightGiB))),
  );
  const remAfterRuntime = Math.max(0, remAfterWeight - inBudgetRuntime);
  const clampedOverflow = overflowGiB > 0 ? Math.min(remAfterRuntime, overflowGiB) : 0;
  const remAfterOverflow = Math.max(0, remAfterRuntime - clampedOverflow);
  const clampedKv = Math.min(remAfterOverflow, Math.max(0, kvGiB));
  const clampedReserve = Math.max(0, remAfterOverflow - clampedKv);

  const spans: { role: MemorySegmentRole; start: number; end: number }[] = [];
  let cursor = 0;
  const pushSpan = (role: MemorySegmentRole, len: number) => {
    if (len <= 1e-12) return;
    spans.push({ role, start: cursor, end: cursor + len });
    cursor += len;
  };
  pushSpan("weight", clampedWeight);
  pushSpan("runtime", inBudgetRuntime);
  pushSpan("overflow", clampedOverflow);
  pushSpan("kv", clampedKv);
  pushSpan("reserve", clampedReserve);
  if (cursor < safeHbm - 1e-9) {
    spans.push({ role: "reserve", start: cursor, end: safeHbm });
  }

  const cells: WorkbenchMemoryCell[] = [];
  for (let i = 0; i < 64; i++) {
    const cStart = i * cellCap;
    const cEnd = (i + 1) * cellCap;
    const segs: WorkbenchMemoryCellSegment[] = [];
    let bestRole: MemorySegmentRole = "reserve";
    let bestGib = -1;
    for (const sp of spans) {
      const overlap = Math.min(cEnd, sp.end) - Math.max(cStart, sp.start);
      if (overlap > 1e-9) {
        segs.push(
          Object.freeze({
            role: sp.role,
            gib: overlap,
            fraction: Math.min(1, Math.max(0, overlap / cellCap)),
          }),
        );
        if (overlap > bestGib) {
          bestGib = overlap;
          bestRole = sp.role;
        }
      }
    }
    if (segs.length === 0) {
      segs.push(Object.freeze({ role: "reserve", gib: cellCap, fraction: 1 }));
    }
    cells.push(
      Object.freeze({
        index: i,
        row: Math.floor(i / 8),
        col: i % 8,
        capacityGiB: cellCap,
        dominantRole: bestRole,
        segments: Object.freeze(segs),
      }),
    );
  }
  return Object.freeze(cells);
}

export function chooseDefaultPlacement(
  model: ResolvedWorkbenchModel,
  cardId: AscendCalcCardId,
  version: RuleVersion,
  precision: WeightPrecision,
  maxModelLen: number,
  maxNumBatchedTokens: number,
  maxNumSeqs: number,
  gpuMemoryUtilization: number,
  cudagraphMode: CudaGraphMode,
  totalDeviceGiB?: number,
  includeVisionEncoder?: boolean,
): { tpSize: number; dpSize: number; ppSize: number; enableEp: boolean } {
  const fullAttn = model.spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention;
  const maxPerNode = getCardMaxRanksPerNode(cardId);
  const tpCandidates = [1, 2, 4, 8, 16].filter(
    (tp) => tp <= maxPerNode && (!fullAttn || fullAttn.numHeads % tp === 0),
  );
  const quantMap =
    model.quantPrecisionMap &&
    (!model.quantHint?.suggestedPrecision || model.quantHint.suggestedPrecision === precision)
      ? model.quantPrecisionMap
      : undefined;
  // The operator replay clock is only calibrated on Atlas A3; decouple physical fit on other cards
  // so A2 / 310P / 950DT return immediately on the first physically fitting placement instead of OOM TP=1.
  const canClockReplayOnCard = cardId === "a3-die64g";
  const allowDp = model.isMoe || Boolean(model.spec.engram?.dpSharedMemory);
  let bestPhysicalFit: { tpSize: number; dpSize: number; ppSize: number; enableEp: boolean } | null = null;

  for (const world of [1, 2, 4, 8, 16, 32, 64, 128]) {
    for (const pp of [1, 2, 4, 8]) {
      if (pp > world || pp > model.spec.numLayers || world % pp !== 0) continue;
      const perPpWorld = world / pp;
      const tpsForWorld = tpCandidates
        .filter((tp) => tp <= perPpWorld && perPpWorld % tp === 0)
        .sort((a, b) => b - a);
      for (const tp of tpsForWorld) {
        const dp = perPpWorld / tp;
        if ((!allowDp && dp > 1) || dp > 16) continue;
        const epChoices = model.isMoe && tp * dp > 1 ? [true, false] : [false];
        for (const ep of epChoices) {
          const rep = evaluateDeployPlanFast({
            model: model.spec,
            cardId,
            version,
            weightPrecision: precision,
            kvCacheDtype: "auto",
            tpSize: tp,
            dpSize: dp,
            ppSize: pp,
            pcpSize: 1,
            dcpSize: 1,
            enableEp: ep,
            ...(totalDeviceGiB !== undefined ? { totalDeviceGiB } : {}),
            ...(includeVisionEncoder ? { includeVisionEncoder: true } : {}),
            gpuMemoryUtilization,
            maxModelLen,
            maxNumBatchedTokens,
            maxNumSeqs,
            cudagraphMode,
            weightNzMode: 1,
            quantPrecisionMap: quantMap,
          });
          if (
            rep.fourQuestions.q1Fit.verdict !== "blocked" &&
            rep.fourQuestions.q2Capacity.oomStatus === "fits"
          ) {
            const fit = { tpSize: tp, dpSize: dp, ppSize: pp, enableEp: ep };
            if (!bestPhysicalFit) bestPhysicalFit = fit;
            if (!canClockReplayOnCard || !unsupportedClock(rep)) {
              return fit;
            }
          }
        }
      }
    }
  }
  return bestPhysicalFit ?? { tpSize: tpCandidates[0] ?? 1, dpSize: 1, ppSize: 1, enableEp: false };
}

export function checkResolvedDeploymentDimensions(cfg: {
  readonly topology: "mixed" | "pd";
  readonly tpSize: number;
  readonly ppSize: number;
  readonly dpSize: number;
  readonly pcpSize: number;
  readonly decodeTpSize?: number | undefined;
  readonly decodePpSize?: number | undefined;
  readonly decodeDpSize?: number | undefined;
  readonly decodePcpSize?: number | undefined;
  readonly instanceCount: number;
  readonly prefillInstances: number;
  readonly decodeInstances: number;
}): string | null {
  const degrees: readonly [string, number | undefined][] = [
    ["tpSize", cfg.tpSize],
    ["ppSize", cfg.ppSize],
    ["dpSize", cfg.dpSize],
    ["pcpSize", cfg.pcpSize],
    ["decodeTpSize", cfg.decodeTpSize],
    ["decodePpSize", cfg.decodePpSize],
    ["decodeDpSize", cfg.decodeDpSize],
    ["decodePcpSize", cfg.decodePcpSize],
  ];
  for (const [k, v] of degrees) {
    if (v !== undefined && (!Number.isSafeInteger(v) || v < 1 || v > MAX_WORKBENCH_ROLE_WORLD_SIZE)) {
      return `并行度 ${k}=${String(v)} 超出工作台安全范围（1–${MAX_WORKBENCH_ROLE_WORLD_SIZE}）。`;
    }
  }
  const counts: readonly [string, number][] = [
    ["instanceCount", cfg.instanceCount],
    ["prefillInstances", cfg.prefillInstances],
    ["decodeInstances", cfg.decodeInstances],
  ];
  for (const [k, v] of counts) {
    if (!Number.isSafeInteger(v) || v < 1 || v > MAX_WORKBENCH_INSTANCES_PER_ROLE) {
      return `实例数量 ${k}=${String(v)} 超出工作台安全范围（1–${MAX_WORKBENCH_INSTANCES_PER_ROLE}）。`;
    }
  }
  const primaryWorld = cfg.tpSize * cfg.ppSize * cfg.dpSize * cfg.pcpSize;
  if (!Number.isSafeInteger(primaryWorld) || primaryWorld > MAX_WORKBENCH_ROLE_WORLD_SIZE) {
    return `单实例并行规模 TP(${cfg.tpSize})×PP(${cfg.ppSize})×DP(${cfg.dpSize})×PCP(${cfg.pcpSize})=${primaryWorld} 超过工作台上限 ${MAX_WORKBENCH_ROLE_WORLD_SIZE} Rank。`;
  }
  const dTp = cfg.decodeTpSize ?? cfg.tpSize;
  const dPp = cfg.decodePpSize ?? cfg.ppSize;
  const dDp = cfg.decodeDpSize ?? cfg.dpSize;
  const dPcp = cfg.decodePcpSize ?? cfg.pcpSize;
  const decodeWorld = dTp * dPp * dDp * dPcp;
  if (!Number.isSafeInteger(decodeWorld) || decodeWorld > MAX_WORKBENCH_ROLE_WORLD_SIZE) {
    return `Decode 池单实例并行规模 TP(${dTp})×PP(${dPp})×DP(${dDp})×PCP(${dPcp})=${decodeWorld} 超过工作台上限 ${MAX_WORKBENCH_ROLE_WORLD_SIZE} Rank。`;
  }
  const totalBindings =
    cfg.topology === "pd"
      ? primaryWorld * cfg.prefillInstances + decodeWorld * cfg.decodeInstances
      : primaryWorld * cfg.instanceCount;
  if (!Number.isSafeInteger(totalBindings) || totalBindings > MAX_WORKBENCH_AGGREGATE_RANK_BINDINGS) {
    return `总 Rank 绑定规模（${totalBindings}）超过工作台安全上限 ${MAX_WORKBENCH_AGGREGATE_RANK_BINDINGS}。`;
  }
  return null;
}

/**
 * Resolve implicit model/script/default placement dimensions and check P1-1 aggregate rank bounds
 * BEFORE allocating any rank memory arrays (safe to call from URL preflight, React memos, and workers).
 */
export function checkWorkbenchDeploymentBounds(input?: WorkbenchDeploymentInput): string | null {
  try {
    const model = resolveWorkbenchModel(input?.model);
    const rawScript =
      input?.scriptText !== undefined
        ? input.scriptText
        : model.isChallengePreset
          ? GLM52_BASELINE_SCRIPT
          : "";
    const scriptAudit = rawScript && rawScript.trim().length > 0 ? parseWorkbenchScript(rawScript) : null;
    const sc = scriptAudit?.extractedOverrides ?? {};
    const ov = input?.overrides ?? {};
    const cardId: AscendCalcCardId = ov.cardId ?? sc.cardId ?? "a3-die64g";
    const version: RuleVersion = ov.version ?? sc.version ?? "v0.34.0";
    const cat = getCatalogModel(model.id);
    const fallbackPrecision: WeightPrecision =
      model.quantHint?.suggestedPrecision ?? (cat && cat.backbone > 100e9 ? "w8a8_dynamic" : "bf16");
    const weightPrecision: WeightPrecision = ov.weightPrecision ?? sc.weightPrecision ?? fallbackPrecision;
    const enforceEager = ov.enforceEager ?? sc.enforceEager ?? false;
    const cudagraphMode: CudaGraphMode = enforceEager
      ? "NONE"
      : (ov.cudagraphMode ?? sc.cudagraphMode ?? "PIECEWISE");
    const gpuMemoryUtilization = ov.gpuMemoryUtilization ?? sc.gpuMemoryUtilization ?? 0.9;
    const maxModelLen = ov.maxModelLen ?? sc.maxModelLen ?? Math.min(16384, model.spec.maxPosition);
    const maxNumBatchedTokens = ov.maxNumBatchedTokens ?? sc.maxNumBatchedTokens ?? 8192;
    const maxNumSeqs = ov.maxNumSeqs ?? sc.maxNumSeqs ?? 64;
    const autoPlacement =
      ov.tpSize === undefined && sc.tpSize === undefined
        ? chooseDefaultPlacement(
            model,
            cardId,
            version,
            weightPrecision,
            maxModelLen,
            maxNumBatchedTokens,
            maxNumSeqs,
            gpuMemoryUtilization,
            cudagraphMode,
          )
        : null;
    return checkResolvedDeploymentDimensions({
      topology: ov.topology ?? sc.topology ?? "mixed",
      tpSize: ov.tpSize ?? sc.tpSize ?? autoPlacement!.tpSize,
      dpSize: ov.dpSize ?? sc.dpSize ?? autoPlacement?.dpSize ?? 1,
      ppSize: ov.ppSize ?? sc.ppSize ?? autoPlacement?.ppSize ?? 1,
      pcpSize: ov.pcpSize ?? sc.pcpSize ?? 1,
      decodeTpSize: ov.decodeTpSize ?? sc.decodeTpSize,
      decodeDpSize: ov.decodeDpSize ?? sc.decodeDpSize,
      decodePpSize: ov.decodePpSize ?? sc.decodePpSize,
      decodePcpSize: ov.decodePcpSize ?? sc.decodePcpSize,
      instanceCount: ov.instanceCount ?? sc.instanceCount ?? 1,
      prefillInstances: ov.prefillInstances ?? sc.prefillInstances ?? 1,
      decodeInstances: ov.decodeInstances ?? sc.decodeInstances ?? 1,
    });
  } catch (err) {
    return err instanceof Error ? err.message : "部署配置校验失败。";
  }
}

const MAX_WORKBENCH_DEPLOYMENT_CACHE = 48;
const workbenchDeploymentCache = new Map<string, WorkbenchDeploymentReport>();

function buildWorkbenchDeploymentCacheKey(input?: WorkbenchDeploymentInput): string | null {
  if (input?.model?.configJson && typeof input.model.configJson === "object") {
    return null;
  }
  try {
    const modelSig = input?.model
      ? {
          presetId: input.model.presetId ?? null,
          configJson: typeof input.model.configJson === "string" ? input.model.configJson : null,
          quantDescriptionJson: input.model.quantDescriptionJson ?? null,
          displayName: input.model.displayName ?? null,
          weightRevision: input.model.weightRevision ?? null,
        }
      : null;
    const jobsSig = input?.jobs
      ? input.jobs.map((j) => `${j.arrivalMs},${j.input},${j.output},${j.cachedTokens ?? 0}`).join(";")
      : "default";
    return JSON.stringify([
      isModelslimLoaded() ? 1 : 0,
      modelSig,
      input?.scriptText === undefined ? "__default__" : input.scriptText,
      input?.overrides ?? null,
      jobsSig,
    ]);
  } catch {
    return null;
  }
}

export function clearWorkbenchDeploymentCache(): void {
  workbenchDeploymentCache.clear();
}

export function evaluateWorkbenchDeployment(input?: WorkbenchDeploymentInput): WorkbenchDeploymentReport {
  const cacheKey = buildWorkbenchDeploymentCacheKey(input);
  if (cacheKey !== null) {
    const cached = workbenchDeploymentCache.get(cacheKey);
    if (cached !== undefined) {
      workbenchDeploymentCache.delete(cacheKey);
      workbenchDeploymentCache.set(cacheKey, cached);
      return cached;
    }
  }

  const ov = input?.overrides ?? {};
  const hasExplicitWeightRev = ov.weightRevision !== undefined || input?.model?.weightRevision !== undefined;
  const rawWeightRev = ov.weightRevision !== undefined ? ov.weightRevision : input?.model?.weightRevision;
  const requestedWeightRev =
    typeof rawWeightRev === "string" && rawWeightRev.trim().length > 0 ? rawWeightRev.trim() : undefined;
  const resolvedBaseModel = resolveWorkbenchModel(
    input?.model,
    hasExplicitWeightRev ? (requestedWeightRev ?? null) : undefined,
  );
  let model = resolvedBaseModel;
  const rawScript =
    input?.scriptText !== undefined ? input.scriptText : model.isChallengePreset ? GLM52_BASELINE_SCRIPT : "";
  const scriptAudit = rawScript && rawScript.trim().length > 0 ? parseWorkbenchScript(rawScript) : null;
  const jobs = Object.freeze(
    (input?.jobs && input.jobs.length > 0 ? input.jobs : GLM52_SYNTHETIC_JOBS).map((j) =>
      Object.freeze({ ...j }),
    ),
  );

  const sc = scriptAudit?.extractedOverrides ?? {};
  const cardId: AscendCalcCardId = ov.cardId ?? sc.cardId ?? "a3-die64g";
  const rawTotalDeviceGiB = ov.totalDeviceGiB ?? sc.totalDeviceGiB;
  const totalDeviceGiB =
    rawTotalDeviceGiB !== undefined && validDeviceTotal(cardId, rawTotalDeviceGiB)
      ? rawTotalDeviceGiB
      : undefined;
  const version: RuleVersion = ov.version ?? sc.version ?? "v0.34.0";
  const cat = getCatalogModel(model.id);
  const fallbackPrecision: WeightPrecision =
    model.quantHint?.suggestedPrecision ?? (cat && cat.backbone > 100e9 ? "w8a8_dynamic" : "bf16");
  const weightPrecision: WeightPrecision = ov.weightPrecision ?? sc.weightPrecision ?? fallbackPrecision;

  const enforceEager = ov.enforceEager ?? sc.enforceEager ?? false;
  const cudagraphMode: CudaGraphMode = enforceEager
    ? "NONE"
    : (ov.cudagraphMode ?? sc.cudagraphMode ?? "PIECEWISE");
  const rawGpuUtil = ov.gpuMemoryUtilization ?? sc.gpuMemoryUtilization ?? 0.9;
  const gpuUtilClampedFrom = rawGpuUtil > 0.99 ? rawGpuUtil : null;
  const gpuMemoryUtilization = Math.min(0.99, Math.max(0.1, rawGpuUtil));
  const rawDecodeGpuUtil = ov.decodeGpuMemoryUtilization ?? sc.decodeGpuMemoryUtilization;
  const decodeGpuUtilClampedFrom =
    rawDecodeGpuUtil !== undefined && rawDecodeGpuUtil > 0.99 ? rawDecodeGpuUtil : null;
  const decodeGpuMemoryUtilization =
    rawDecodeGpuUtil !== undefined ? Math.min(0.99, Math.max(0.1, rawDecodeGpuUtil)) : undefined;
  const maxModelLen = ov.maxModelLen ?? sc.maxModelLen ?? Math.min(16384, model.spec.maxPosition);
  const maxNumBatchedTokens = ov.maxNumBatchedTokens ?? sc.maxNumBatchedTokens ?? 8192;
  const maxNumSeqs = ov.maxNumSeqs ?? sc.maxNumSeqs ?? 64;

  const includeVisionEncoder = ov.includeVisionEncoder ?? sc.includeVisionEncoder;

  const autoPlacement =
    ov.tpSize === undefined && sc.tpSize === undefined
      ? chooseDefaultPlacement(
          model,
          cardId,
          version,
          weightPrecision,
          maxModelLen,
          maxNumBatchedTokens,
          maxNumSeqs,
          gpuMemoryUtilization,
          cudagraphMode,
          totalDeviceGiB,
          includeVisionEncoder,
        )
      : null;

  const tpSize = ov.tpSize ?? sc.tpSize ?? autoPlacement!.tpSize;
  const dpSize = ov.dpSize ?? sc.dpSize ?? autoPlacement?.dpSize ?? 1;
  const ppSize = ov.ppSize ?? sc.ppSize ?? autoPlacement?.ppSize ?? 1;
  const pcpSize = ov.pcpSize ?? sc.pcpSize ?? 1;
  const dcpSize = ov.dcpSize ?? sc.dcpSize ?? 1;
  const rawEnableEp =
    ov.enableEp ??
    sc.enableEp ??
    (scriptAudit ? false : (autoPlacement?.enableEp ?? (model.isMoe && tpSize * dpSize > 1)));
  const enableEp = model.isMoe ? rawEnableEp : false;
  const kvCacheDtype: KvCacheDtype = ov.kvCacheDtype ?? sc.kvCacheDtype ?? "auto";
  const weightNzMode: 0 | 1 | 2 = ov.weightNzMode ?? sc.weightNzMode ?? 1;
  const topology: "mixed" | "pd" = ov.topology ?? sc.topology ?? "mixed";
  const instanceCount = Math.max(1, ov.instanceCount ?? sc.instanceCount ?? 1);
  const prefillInstances = Math.max(1, ov.prefillInstances ?? sc.prefillInstances ?? 1);
  const decodeInstances = Math.max(1, ov.decodeInstances ?? sc.decodeInstances ?? 1);
  const payloadGiBps = ov.payloadGiBps ?? sc.payloadGiBps ?? 20;
  const shortRequestFirst = ov.shortRequestFirst ?? sc.shortRequestFirst;
  const rawDecodeWeightPrecision = ov.decodeWeightPrecision ?? sc.decodeWeightPrecision;
  const effectiveDecodePrecForCheckpoint =
    topology === "pd" ? (rawDecodeWeightPrecision ?? weightPrecision) : weightPrecision;
  const checkpointPrecisionApplicable = Boolean(
    resolvedBaseModel.quantPrecisionMap &&
      (!resolvedBaseModel.quantHint?.suggestedPrecision ||
        (resolvedBaseModel.quantHint.suggestedPrecision === weightPrecision &&
          resolvedBaseModel.quantHint.suggestedPrecision === effectiveDecodePrecForCheckpoint)),
  );
  const explicitCheckpointPrecisionMismatch = Boolean(
    requestedWeightRev &&
      resolvedBaseModel.weightRevision === requestedWeightRev &&
      !checkpointPrecisionApplicable,
  );
  if (resolvedBaseModel.quantPrecisionMap && !checkpointPrecisionApplicable) {
    const { quantPrecisionMap: _dropSourceMap, ...cleanSource } = resolvedBaseModel.source;
    const {
      quantPrecisionMap: _dropModelMap,
      weightRevision: _dropWeightRev,
      ...restModel
    } = resolvedBaseModel;
    model = Object.freeze({
      ...restModel,
      source: Object.freeze({ ...cleanSource, needsWeightConfirmation: true }),
      quantSource: "uniform-estimate" as const,
    });
  }
  const effectiveWeightRev = checkpointPrecisionApplicable
    ? (model.weightRevision ?? requestedWeightRev)
    : requestedWeightRev;
  const mergedExportBlockReasons = Array.from(
    new Set(
      [
        ...(sc.exportBlockReasons ?? []),
        ...(ov.exportBlockReasons ?? []),
        ...(explicitCheckpointPrecisionMismatch
          ? [
              `指定的 ModelSlim 权重检查点 ${requestedWeightRev!.slice(0, 12)} 精度为 ${resolvedBaseModel.quantHint?.suggestedPrecision ?? "已核验量化"}，与当前配置的精度（${weightPrecision}${effectiveDecodePrecForCheckpoint !== weightPrecision ? ` / Decode ${effectiveDecodePrecForCheckpoint}` : ""}）不兼容`,
            ]
          : []),
      ]
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    ),
  );
  const decodeCardIdForHbm: AscendCalcCardId = ov.decodeCardId ?? sc.decodeCardId ?? cardId;
  const rawDecodeTotalDeviceGiB = ov.decodeTotalDeviceGiB ?? sc.decodeTotalDeviceGiB;
  const decodeTotalDeviceGiB =
    rawDecodeTotalDeviceGiB !== undefined && validDeviceTotal(decodeCardIdForHbm, rawDecodeTotalDeviceGiB)
      ? rawDecodeTotalDeviceGiB
      : undefined;
  const {
    totalDeviceGiB: _omitScHbm,
    decodeTotalDeviceGiB: _omitScDecodeHbm,
    weightRevision: _omitScRev,
    exportBlockReasons: _omitScBlockers,
    ...scClean
  } = sc;
  const {
    totalDeviceGiB: _omitOvHbm,
    decodeTotalDeviceGiB: _omitOvDecodeHbm,
    weightRevision: _omitOvRev,
    exportBlockReasons: _omitOvBlockers,
    ...ovClean
  } = ov;

  const effectiveConfig = Object.freeze({
    ...scClean,
    ...ovClean,
    topology,
    version,
    cardId,
    weightPrecision,
    kvCacheDtype,
    tpSize,
    dpSize,
    ppSize,
    pcpSize,
    dcpSize,
    enableEp,
    enforceEager,
    cudagraphMode,
    gpuMemoryUtilization,
    ...(decodeGpuMemoryUtilization !== undefined ? { decodeGpuMemoryUtilization } : {}),
    ...(totalDeviceGiB !== undefined ? { totalDeviceGiB } : {}),
    ...(decodeTotalDeviceGiB !== undefined ? { decodeTotalDeviceGiB } : {}),
    ...(effectiveWeightRev !== undefined ? { weightRevision: effectiveWeightRev } : {}),
    ...(mergedExportBlockReasons.length > 0
      ? { exportBlockReasons: Object.freeze(mergedExportBlockReasons) }
      : {}),
    maxModelLen,
    maxNumBatchedTokens,
    maxNumSeqs,
    weightNzMode,
    instanceCount,
    prefillInstances,
    decodeInstances,
    payloadGiBps,
    ...(includeVisionEncoder !== undefined ? { includeVisionEncoder } : {}),
    ...(shortRequestFirst ? { shortRequestFirst } : {}),
  });

  const resolvedBoundsErr = checkResolvedDeploymentDimensions(effectiveConfig);
  if (resolvedBoundsErr) {
    throw new WorkbenchDeploymentBoundsError(resolvedBoundsErr);
  }

  const activeQuantMap = checkpointPrecisionApplicable ? resolvedBaseModel.quantPrecisionMap : undefined;

  const decodeEnableEp = model.isMoe && (effectiveConfig.decodeEnableEp ?? enableEp);
  const resolvedNumRedundantExperts =
    effectiveConfig.numRedundantExperts ?? effectiveConfig.eplbRedundantExperts;
  const resolvedDynamicEplb = effectiveConfig.dynamicEplb;
  const resolvedEnableEplb = Boolean(effectiveConfig.enableEplb || resolvedDynamicEplb);
  const resolvedSpecConfig = effectiveConfig.speculativeConfig;
  const resolvedNumSpecTokens =
    effectiveConfig.numSpecTokens ??
    (typeof resolvedSpecConfig?.num_speculative_tokens === "number" &&
    Number.isFinite(resolvedSpecConfig.num_speculative_tokens)
      ? Math.max(0, Math.trunc(resolvedSpecConfig.num_speculative_tokens))
      : undefined);
  const decodeSpecConfig = effectiveConfig.decodeSpeculativeConfig ?? resolvedSpecConfig;
  const decodeNumSpecTokens =
    effectiveConfig.decodeNumSpecTokens !== undefined
      ? Math.max(0, Math.trunc(effectiveConfig.decodeNumSpecTokens))
      : typeof decodeSpecConfig?.num_speculative_tokens === "number" &&
          Number.isFinite(decodeSpecConfig.num_speculative_tokens)
        ? Math.max(0, Math.trunc(decodeSpecConfig.num_speculative_tokens))
        : resolvedNumSpecTokens;

  const buildPoolInput = (
    poolInstances: number,
    poolBatch: number,
    poolSeqs: number,
    poolMem: number,
    poolMaxLen: number,
    decode = false,
  ) => {
    const poolCardId = decode ? (effectiveConfig.decodeCardId ?? cardId) : cardId;
    const poolPrecision = decode
      ? (effectiveConfig.decodeWeightPrecision ?? weightPrecision)
      : weightPrecision;
    const poolTotalDeviceGiB = decode
      ? (effectiveConfig.decodeTotalDeviceGiB ?? (poolCardId === cardId ? totalDeviceGiB : undefined))
      : totalDeviceGiB;
    const poolCudagraphMode = decode
      ? effectiveConfig.decodeEnforceEager
        ? "NONE"
        : (effectiveConfig.decodeCudagraphMode ?? cudagraphMode)
      : cudagraphMode;
    // R2 normalization: in PD mode, Prefill NEVER runs speculative draft verification;
    // only Decode (or Mixed) carries MTP/speculative draft weights & flags.
    const poolSpecTokens =
      topology === "pd"
        ? decode
          ? decodeNumSpecTokens && decodeNumSpecTokens > 0
            ? decodeNumSpecTokens
            : undefined
          : undefined
        : resolvedNumSpecTokens;
    const poolSpecConfig =
      topology === "pd"
        ? decode
          ? poolSpecTokens === undefined && effectiveConfig.decodeNumSpecTokens === 0
            ? undefined
            : decodeSpecConfig
          : undefined
        : resolvedSpecConfig;
    return {
      cardId: poolCardId,
      instanceCount: poolInstances,
      weightPrecision: poolPrecision,
      ...(effectiveConfig.activationDtype ? { activationDtype: effectiveConfig.activationDtype } : {}),
      kvCacheDtype,
      weightNzMode,
      ...(effectiveConfig.enableMlapo !== undefined ? { enableMlapo: effectiveConfig.enableMlapo } : {}),
      tpSize: decode ? (effectiveConfig.decodeTpSize ?? tpSize) : tpSize,
      ppSize: decode ? (effectiveConfig.decodePpSize ?? ppSize) : ppSize,
      dpSize: decode ? (effectiveConfig.decodeDpSize ?? dpSize) : dpSize,
      ...(decode && effectiveConfig.decodeDpLocalSize !== undefined
        ? { dpLocalSize: effectiveConfig.decodeDpLocalSize }
        : effectiveConfig.dpLocalSize !== undefined
          ? { dpLocalSize: effectiveConfig.dpLocalSize }
          : {}),
      pcpSize: decode ? (effectiveConfig.decodePcpSize ?? pcpSize) : pcpSize,
      dcpSize: decode ? (effectiveConfig.decodeDcpSize ?? dcpSize) : dcpSize,
      enableEp: decode ? decodeEnableEp : enableEp,
      ...((decode ? decodeEnableEp : enableEp) && effectiveConfig.enableSharedExpertDp
        ? { enableSharedExpertDp: true }
        : {}),
      ...((decode ? decodeEnableEp : enableEp) && resolvedEnableEplb
        ? {
            enableEplb: true,
            ...(resolvedDynamicEplb ? { dynamicEplb: true } : {}),
            numRedundantExperts: resolvedNumRedundantExperts ?? 0,
          }
        : {}),
      ...(poolTotalDeviceGiB !== undefined ? { totalDeviceGiB: poolTotalDeviceGiB } : {}),
      gpuMemoryUtilization: poolMem,
      maxModelLen: poolMaxLen,
      ...(effectiveConfig.allowLongMaxModelLen ? { allowLongMaxModelLen: true } : {}),
      maxNumBatchedTokens: poolBatch,
      maxNumSeqs: poolSeqs,
      cudagraphMode: poolCudagraphMode,
      enforceEager: poolCudagraphMode === "NONE",
      ...(effectiveConfig.maxCudagraphCaptureSize
        ? { maxCudagraphCaptureSize: effectiveConfig.maxCudagraphCaptureSize }
        : {}),
      ...(effectiveConfig.useV2ModelRunner !== undefined
        ? { useV2ModelRunner: effectiveConfig.useV2ModelRunner }
        : {}),
      ...(effectiveConfig.hcclBuffsizeMiB ? { hcclBuffsizeMiB: effectiveConfig.hcclBuffsizeMiB } : {}),
      ...(effectiveConfig.blockSize
        ? { blockSize: effectiveConfig.blockSize, userSpecifiedBlockSize: true }
        : {}),
      ...(poolSpecTokens !== undefined ? { numSpecTokens: poolSpecTokens } : {}),
      ...(poolSpecConfig ? { speculativeConfig: poolSpecConfig } : {}),
      ...(!decode && includeVisionEncoder ? { includeVisionEncoder: true } : {}),
      visibleDevices: decode
        ? effectiveConfig.decodeVisibleDevices !== undefined
          ? effectiveConfig.decodeVisibleDevices.length > 0
            ? effectiveConfig.decodeVisibleDevices
            : undefined
          : effectiveConfig.visibleDevices
        : effectiveConfig.visibleDevices,
    };
  };

  let primaryPlan: DeployPlanReport;
  let decodePlan: DeployPlanReport | null = null;
  let pdPlan: PdDeployPlanReport | null = null;
  let primaryPoolForSupport: ReturnType<typeof buildPoolInput>;
  let decodePoolForSupport: ReturnType<typeof buildPoolInput> | null = null;

  if (topology === "pd") {
    const prefillPool = buildPoolInput(
      prefillInstances,
      maxNumBatchedTokens,
      maxNumSeqs,
      gpuMemoryUtilization,
      maxModelLen,
    );
    const decodePool = buildPoolInput(
      decodeInstances,
      effectiveConfig.decodeMaxNumBatchedTokens ?? maxNumBatchedTokens,
      effectiveConfig.decodeMaxNumSeqs ?? maxNumSeqs,
      effectiveConfig.decodeGpuMemoryUtilization ?? gpuMemoryUtilization,
      effectiveConfig.decodeMaxModelLen ?? maxModelLen,
      true,
    );
    primaryPoolForSupport = prefillPool;
    decodePoolForSupport = decodePool;
    pdPlan = evaluatePdDeployPlan({
      model: model.source,
      version,
      connector: effectiveConfig.kvConnector ?? "MooncakeConnectorV1",
      prefill: prefillPool,
      decode: decodePool,
      skipRecommendation: true,
      ...(includeVisionEncoder ? { includeVisionEncoder: true } : {}),
      ...(activeQuantMap ? { quantPrecisionMap: activeQuantMap } : {}),
    });
    primaryPlan = pdPlan.prefillPlan;
    decodePlan = pdPlan.decodePlan;
  } else {
    const mixedPool = buildPoolInput(
      instanceCount,
      maxNumBatchedTokens,
      maxNumSeqs,
      gpuMemoryUtilization,
      maxModelLen,
    );
    primaryPoolForSupport = mixedPool;
    const singleInput: DeployPlanInput = {
      ...mixedPool,
      model: model.spec,
      version,
      cliModelName: scriptAudit?.rawModelArg ?? model.displayName,
      isCustomConfigJson: model.source.tier !== "preset",
      ...(activeQuantMap ? { quantPrecisionMap: activeQuantMap } : {}),
    };
    primaryPlan = evaluateDeployPlanFast(singleInput);
  }

  const supportVersion: AscendTargetVersion = version === "rfork" ? "main" : version;
  const primarySupport = cat
    ? ascendSupport(cat, supportVersion, primaryPoolForSupport, topology === "pd")
    : null;
  const decodeSupport =
    cat && decodePoolForSupport ? ascendSupport(cat, supportVersion, decodePoolForSupport, true) : null;
  const ascendSupportSummary = Object.freeze({
    primary: primarySupport,
    decode: decodeSupport,
  });

  const q2 = primaryPlan.fourQuestions.q2Capacity;
  const perNode = primaryPlan.placement.perNode;
  const diesPerCard = primaryPlan.card.diesPerPhysicalCard;
  const ranksPerInstance = q2.currentTotalCards;
  const ranks = buildPlanRankMemories(primaryPlan, buildMemoryCells64);
  const decodeRanks = decodePlan ? buildPlanRankMemories(decodePlan, buildMemoryCells64) : null;
  const pdBoundaryChecks: readonly PdBoundaryCheck[] = pdPlan
    ? buildPdBoundaryChecks(pdPlan, jobs)
    : Object.freeze([]);

  const blocksForTokens = (tokens: number): number => maxBlocksAcrossPagedStages(q2, tokens);
  const decodeQ2 = decodePlan?.fourQuestions.q2Capacity;

  const longestJobTokens = jobs.reduce((mx, j) => Math.max(mx, j.input + j.output), 0);
  const longestResidentTokens = jobs.reduce((mx, j) => Math.max(mx, j.input + j.output - 1), 0);
  const blocksNeededForLongestJob = longestResidentTokens > 0 ? blocksForTokens(longestResidentTokens) : 0;
  const decodeBlocksNeededForLongestJob =
    decodeQ2 !== undefined && longestResidentTokens > 0
      ? maxBlocksAcrossPagedStages(decodeQ2, longestResidentTokens)
      : 0;

  const visibleInsufficient =
    Boolean(effectiveConfig.visibleDevices) &&
    effectiveConfig.visibleDevices!.length < Math.min(perNode, tpSize * dpSize * ppSize * pcpSize);
  const primaryInsufficient = q2.oomStatus === "insufficient_for_single_max_len_seq";
  const decodeInsufficient = decodeQ2?.oomStatus === "insufficient_for_single_max_len_seq";
  const isOverBudgetOom = (status: typeof q2.oomStatus | undefined): boolean =>
    status === "weights_exceed_budget" ||
    status === "weights_plus_activation_exceed_budget" ||
    status === "non_kv_exceeds_budget";
  const primaryOverBudget = isOverBudgetOom(q2.oomStatus);
  const decodeOverBudget = isOverBudgetOom(decodeQ2?.oomStatus);
  const planBlocked =
    primaryPlan.fourQuestions.q1Fit.verdict === "blocked" ||
    decodePlan?.fourQuestions.q1Fit.verdict === "blocked" ||
    pdPlan?.crossPoolChecks.verdict === "blocked";

  const mapSeverity = (s: "error" | "warn"): "error" | "warning" => (s === "error" ? "error" : "warning");
  const findings: { severity: "error" | "warning" | "info"; title: string; message: string }[] = [];
  for (const f of [
    ...primaryPlan.fourQuestions.q1Fit.blockers,
    ...primaryPlan.fourQuestions.q1Fit.warnings,
    ...(decodePlan
      ? [...decodePlan.fourQuestions.q1Fit.blockers, ...decodePlan.fourQuestions.q1Fit.warnings]
      : []),
  ]) {
    if (!findings.some((e) => e.title === f.title)) {
      findings.push({ severity: mapSeverity(f.severity), title: f.title, message: f.message });
    }
  }
  if (pdPlan) {
    for (const f of pdPlan.crossPoolChecks.findings) {
      if (!findings.some((e) => e.title === f.title)) {
        findings.push({ severity: mapSeverity(f.severity), title: f.title, message: f.message });
      }
    }
  }
  if (model.unrecognizedFields.length > 0) {
    findings.push({
      severity: "info",
      title: `模型配置包含未纳入建模的字段（${model.unrecognizedFields.join(", ")}）`,
      message: `config.json 中的 ${model.unrecognizedFields.join(", ")} 不改变权重字节与算子主干形状，已按原样记录并如实披露。`,
    });
  }
  if (scriptAudit && scriptAudit.unmodeledParams.length > 0) {
    findings.push({
      severity: "warning",
      title: `启动脚本存在 ${scriptAudit.unmodeledParams.length} 项未建模参数`,
      message: scriptAudit.warnings.join(" "),
    });
  } else if (scriptAudit && scriptAudit.warnings.length > 0) {
    findings.push({
      severity: "warning",
      title: "启动脚本精度/参数边界提示",
      message: scriptAudit.warnings.join(" "),
    });
  }
  if (gpuUtilClampedFrom !== null || decodeGpuUtilClampedFrom !== null) {
    const clampedVal = gpuUtilClampedFrom ?? decodeGpuUtilClampedFrom!;
    findings.push({
      severity: "warning",
      title: `gpu_memory_utilization=${clampedVal} 已按上限钳位至 0.99`,
      message:
        "vLLM-Ascend 显存预算建模上限为 0.99（须保留至少 1% 预算外空间给驱动/ACLGraph），容量算账与导出脚本已统一使用 0.99。",
    });
  }
  if (explicitCheckpointPrecisionMismatch) {
    findings.push({
      severity: "error",
      title: `指定的 ModelSlim 权重检查点 ${requestedWeightRev!.slice(0, 12)} 与当前权重精度不兼容`,
      message: `检查点 ${requestedWeightRev!.slice(0, 12)} 为 ${resolvedBaseModel.quantHint?.suggestedPrecision ?? "固定量化"} 权重，无法按 ${weightPrecision}${effectiveDecodePrecForCheckpoint !== weightPrecision ? ` / Decode ${effectiveDecodePrecForCheckpoint}` : ""} 部署或导出；请对齐权重精度或清空 weightRevision 改按均匀量化估算。`,
    });
  } else if (effectiveWeightRev && model.weightRevision !== effectiveWeightRev) {
    findings.push({
      severity: "warning",
      title: isModelslimLoaded()
        ? `指定的 ModelSlim 权重检查点 ${effectiveWeightRev.slice(0, 12)} 未能绑定`
        : `正在加载 ModelSlim 权重检查点 ${effectiveWeightRev.slice(0, 12)}`,
      message: isModelslimLoaded()
        ? "未在已核验清单中匹配到该权重 revision，当前暂按均匀量化估算，已阻止导出可执行部署包。"
        : "modelslim.json 权重清单尚未完成加载，当前仅为均匀量化临时估算，加载完成后将自动刷新并核验导出资格。",
    });
  }
  if (mergedExportBlockReasons.length > 0) {
    findings.push({
      severity: "warning",
      title: "部署包导出受阻（存在未建模或跨池口径差异）",
      message: mergedExportBlockReasons.join("；"),
    });
  }
  const supportEntries: readonly (readonly [string, AscendSupport])[] = [
    ...(primarySupport ? ([[topology === "pd" ? "P 池" : "当前部署", primarySupport]] as const) : []),
    ...(decodeSupport ? ([["D 池", decodeSupport]] as const) : []),
  ];
  for (const [poolLabel, sup] of supportEntries) {
    if (sup.unsupported) {
      const badItems = [
        ...(sup.state === "no" ? [`模型 ${sup.model ?? model.displayName}`] : []),
        ...(sup.weightMark === "no" ? [`精度 ${sup.mode}`] : []),
        ...sup.features.filter((f) => f.state === "no").map((f) => f.key),
      ];
      findings.push({
        severity: "warning",
        title: `${poolLabel}在 vLLM-Ascend ${sup.version} 官方支持矩阵中标记为不支持`,
        message: `${sup.hardware} 上官方支持矩阵明确标示 ${badItems.join("、") || "当前组合"} 为 no；此处仍保留假设性容量估算，但已阻止导出可执行部署包。`,
      });
    } else if (sup.a2Restricted) {
      findings.push({
        severity: "info",
        title: `${poolLabel}在 vLLM-Ascend ${sup.version} 中仅对 Atlas A3 给出官方特性验证`,
        message:
          "Atlas A2 的特性矩阵列在当前版本标注为仅 A3 已验证（onlyA3），容量与算账可参考，实机特性请以版本说明为准。",
      });
    }
  }

  let blockerKind: WorkbenchDeploymentReport["blockerKind"] = null;
  let blockerHeadline: string | null = null;
  let canBoot = true;
  const srfBlocker = shortRequestFirstBlocker(effectiveConfig);
  const srfInvalid = srfBlocker !== null;
  if (srfInvalid) {
    canBoot = false;
    blockerKind = "boot-config";
    blockerHeadline = srfBlocker;
  } else if (visibleInsufficient) {
    canBoot = false;
    blockerKind = "boot-config";
    blockerHeadline = `无法启动：ASCEND_RT_VISIBLE_DEVICES 仅声明 ${effectiveConfig.visibleDevices!.length} 个逻辑设备，少于并行需求 ${tpSize * dpSize * ppSize * pcpSize} 个。`;
  } else if (primaryPlan.placement.invalid || decodePlan?.placement.invalid) {
    canBoot = false;
    blockerKind = "boot-config";
    blockerHeadline = "无法启动：设备列表存在重复、越界或不足，无法按当前并行配置落卡。";
  } else if (primaryOverBudget || decodeOverBudget) {
    canBoot = false;
    blockerKind = "boot-oom";
    const overflow = Math.max(...(primaryOverBudget ? ranks : (decodeRanks ?? [])).map((r) => r.overflowGiB));
    blockerHeadline = `无法启动：${pdPlan ? (primaryOverBudget ? "P 池" : "D 池") : ""}权重与运行时峰值已超出单 Die 预算（溢出 ${overflow.toFixed(2)} GiB），无法分配 KV 缓存。`;
  } else if (primaryInsufficient || decodeInsufficient) {
    canBoot = false;
    blockerKind = "boot-single-seq-kv";
    const badQ2 = primaryInsufficient ? q2 : decodeQ2!;
    const badMaxLen = primaryInsufficient ? maxModelLen : (effectiveConfig.decodeMaxModelLen ?? maxModelLen);
    const poolTag = pdPlan ? (primaryInsufficient ? "P 池" : "D 池") : "";
    blockerHeadline = `无法启动：${poolTag ? `${poolTag}` : ""}单条 ${badMaxLen.toLocaleString("en-US")} 上下文需 ${badQ2.blocksPerMaxSeq} 个 KV 块，当前每 DP 通道仅剩 ${badQ2.usableBlocksPoint} 块。`;
  } else if (planBlocked || explicitCheckpointPrecisionMismatch) {
    canBoot = false;
    blockerKind = "boot-config";
    const errTitles = findings.filter((f) => f.severity === "error").map((f) => f.title);
    blockerHeadline = `无法启动：${errTitles[0] ?? "部署拓扑或版本兼容约束未通过"}。`;
  }

  const unsupportedConnectorBlocker = mergedExportBlockReasons.find((r) =>
    r.startsWith(UNSUPPORTED_KV_CONNECTOR_PREFIX),
  );
  const unsupportedPdConnector = unsupportedConnectorBlocker
    ? unsupportedConnectorBlocker
    : pdPlan && pdPlan.connector !== "MooncakeConnectorV1"
      ? `逐层算子动态回放目前仅标定了 MooncakeConnectorV1 跨池拉取协议；${pdPlan.connector} 已完成静态容量与跨池规则核算，暂不支持动态时序回放`
      : undefined;
  const clockIssue =
    unsupportedPdConnector ??
    unsupportedClock(primaryPlan) ??
    (decodePlan ? unsupportedClock(decodePlan) : undefined);
  const tightBlocked =
    (q2.oomStatus === "tight_budget_oom_risk" || decodeQ2?.oomStatus === "tight_budget_oom_risk") &&
    !effectiveConfig.allowTightBudgetConditional;
  const traceExceedsLen = longestJobTokens > maxModelLen;
  const traceExceedsBlocks =
    blocksNeededForLongestJob > q2.usableBlocksPoint ||
    (decodeQ2 !== undefined && decodeBlocksNeededForLongestJob > decodeQ2.usableBlocksPoint);

  const unsupportedSupportEntry =
    (primarySupport?.unsupported ? primarySupport : null) ??
    (decodeSupport?.unsupported ? decodeSupport : null);
  const invalidPdCheck = pdPlan ? pdBoundaryChecks.find((c) => !c.valid) : undefined;
  let canSimulateLive = canBoot;
  if (canBoot) {
    if (pdPlan && invalidPdCheck) {
      canSimulateLive = false;
      blockerKind = "traffic-exceeds-context";
      blockerHeadline = `无法回放当前流量：${invalidPdCheck.reason ?? "跨池上下文或 KV 块边界未通过校验"}。`;
    } else if (!pdPlan && traceExceedsLen) {
      canSimulateLive = false;
      blockerKind = "traffic-exceeds-context";
      blockerHeadline = `无法回放当前流量：最长请求需 ${longestJobTokens} Token，超过 max-model-len (${maxModelLen})。`;
    } else if (!pdPlan && traceExceedsBlocks) {
      canSimulateLive = false;
      blockerKind = "traffic-exceeds-context";
      blockerHeadline = `无法回放当前流量：最长请求需 ${blocksNeededForLongestJob} 个 KV 块，超过单通道可用 ${q2.usableBlocksPoint} 块。`;
    } else if (tightBlocked) {
      canSimulateLive = false;
      blockerKind = "tight-budget-risk";
      blockerHeadline = "显存余量处于紧预算区间风险带；确认按点估条件进入或上调并行度后再进入推理现场。";
    } else if (unsupportedSupportEntry) {
      canSimulateLive = false;
      blockerKind = "boot-config";
      const badItems = [
        ...(unsupportedSupportEntry.state === "no"
          ? [`模型 ${unsupportedSupportEntry.model ?? model.displayName}`]
          : []),
        ...(unsupportedSupportEntry.weightMark === "no" ? [`精度 ${unsupportedSupportEntry.mode}`] : []),
        ...unsupportedSupportEntry.features.filter((f) => f.state === "no").map((f) => f.key),
      ];
      blockerHeadline = `vLLM-Ascend ${unsupportedSupportEntry.version} 官方支持矩阵在 ${unsupportedSupportEntry.hardware} 上标示不支持（${badItems.join("、") || "矩阵标记 no"}）；已保留静态容量估算，暂不可进入运行仿真或导出部署包。`;
    } else if (clockIssue) {
      canSimulateLive = false;
      blockerKind = "unsupported-clock";
      blockerHeadline = `无法进入逐层算子现场：${clockIssue}。`;
    }
  }

  let recommendedAction: WorkbenchRecommendedAction;
  if (canSimulateLive) {
    recommendedAction = Object.freeze({
      kind: "enter-live",
      label: "进入推理现场",
      rationale: `每 DP 通道可用 ${q2.usableBlocksPoint} 个 KV 块（单条满上下文需 ${q2.blocksPerMaxSeq} 块，最长请求需 ${blocksNeededForLongestJob} 块），可启动确定性事件推演。`,
    });
  } else if (primaryInsufficient || decodeInsufficient) {
    const decodeOnly = !primaryInsufficient && decodeInsufficient;
    const bothInsufficient = primaryInsufficient && decodeInsufficient;
    const badQ2 = decodeOnly ? decodeQ2! : q2;
    const failingMaxLen = decodeOnly ? (effectiveConfig.decodeMaxModelLen ?? maxModelLen) : maxModelLen;
    const fitsAllFailingPools = (len: number): boolean =>
      (!primaryInsufficient || maxBlocksAcrossPagedStages(q2, len) <= q2.usableBlocksPoint) &&
      (!decodeInsufficient || maxBlocksAcrossPagedStages(decodeQ2!, len) <= decodeQ2!.usableBlocksPoint);
    const badBlocksForTokens = (tokens: number): number => maxBlocksAcrossPagedStages(badQ2, tokens);
    const minValid = Math.max(2048, longestJobTokens);
    const candidateLens = [8192, 16384, 32768, 65536, 4096, 2048].filter(
      (len) => len >= minValid && len <= model.spec.maxPosition && fitsAllFailingPools(len),
    );
    const minPoolMaxLen = Math.min(
      primaryInsufficient ? Math.floor(q2.usableBlocksPoint * q2.effectiveBlockSize) : model.spec.maxPosition,
      decodeInsufficient
        ? Math.floor(decodeQ2!.usableBlocksPoint * decodeQ2!.effectiveBlockSize)
        : model.spec.maxPosition,
    );
    const recLen = candidateLens[0] ?? Math.min(model.spec.maxPosition, minPoolMaxLen);
    if (recLen >= longestJobTokens && fitsAllFailingPools(recLen)) {
      const lenPatch: Partial<WorkbenchConfigOverrides> = decodeOnly
        ? { decodeMaxModelLen: recLen }
        : bothInsufficient
          ? { maxModelLen: recLen, decodeMaxModelLen: recLen }
          : { maxModelLen: recLen };
      const poolPrefix = decodeOnly ? "Decode " : "";
      recommendedAction = Object.freeze({
        kind: "adjust-max-model-len",
        label: `改按 ${poolPrefix}${recLen.toLocaleString("en-US")} 上下文试算`,
        rationale: `当前 ${poolPrefix}${failingMaxLen.toLocaleString("en-US")} 上下文需 ${badQ2.blocksPerMaxSeq} 块 > 可用 ${badQ2.usableBlocksPoint} 块；流量最长请求仅 ${longestJobTokens} Token（${badBlocksForTokens(longestResidentTokens)} 块），下调 ${poolPrefix}--max-model-len 至 ${recLen}（需 ${badBlocksForTokens(recLen)} 块）即可通过准入校验。`,
        patch: Object.freeze(lenPatch),
      });
    } else {
      const buildPerPoolRepair = (
        pFail: boolean,
        dFail: boolean,
        kvMode: boolean,
      ): WorkbenchRecommendedAction => {
        const dOnly = !pFail && dFail;
        const currentDecodeTp = effectiveConfig.decodeTpSize ?? tpSize;
        const nextTp = Math.min(16, tpSize * 2);
        const nextDecodeTp = Math.min(16, currentDecodeTp * 2);
        const canGrowPrimary = nextTp > tpSize;
        const canGrowDecode = nextDecodeTp > currentDecodeTp;
        const primaryUnquant =
          effectiveConfig.weightPrecision === "bf16" || effectiveConfig.weightPrecision === "fp16";
        const decodeEffPrec = effectiveConfig.decodeWeightPrecision ?? effectiveConfig.weightPrecision;
        const decodeUnquant = decodeEffPrec === "bf16" || decodeEffPrec === "fp16";
        const pPatch: Partial<WorkbenchConfigOverrides> | null = !pFail
          ? {}
          : canGrowPrimary
            ? { tpSize: nextTp }
            : primaryUnquant
              ? effectiveConfig.topology === "pd" &&
                effectiveConfig.decodeWeightPrecision === undefined &&
                !decodeUnquant
                ? { weightPrecision: "w8a8_dynamic", decodeWeightPrecision: decodeEffPrec }
                : { weightPrecision: "w8a8_dynamic" }
              : null;
        const dPatch: Partial<WorkbenchConfigOverrides> | null = !dFail
          ? {}
          : canGrowDecode
            ? { decodeTpSize: nextDecodeTp }
            : decodeUnquant
              ? { decodeWeightPrecision: "w8a8_dynamic" }
              : null;
        if (pPatch !== null && dPatch !== null) {
          const patch = Object.freeze({ ...pPatch, ...dPatch });
          const allTp = (!pFail || canGrowPrimary) && (!dFail || canGrowDecode);
          const kvSuffix = kvMode ? " 扩容 KV 池" : "";
          const label = allTp
            ? dOnly
              ? `上调 Decode TP 至 ${nextDecodeTp}${kvSuffix}`
              : `上调 TP 至 ${nextTp}${kvSuffix}`
            : dOnly
              ? "Decode 切为 W8A8"
              : !dFail || (!canGrowPrimary && !canGrowDecode)
                ? "切为 W8A8"
                : canGrowPrimary
                  ? `上调 TP 至 ${nextTp} · Decode 切为 W8A8`
                  : `Prefill 切为 W8A8 · Decode TP 升至 ${nextDecodeTp}`;
          const rationale = allTp
            ? kvMode
              ? `当前${dOnly ? " Decode " : ""}单通道仅剩 ${badQ2.usableBlocksPoint} 块，不足以容纳目标上下文，请增加张量并行分摊常驻权重。`
              : `${dOnly ? "Decode " : ""}单 Die 常驻权重与激活峰值超出预算，需提高并行度切分权重。`
            : kvMode
              ? `当前${dOnly ? " Decode " : ""}单机 TP 已受限且仅剩 ${badQ2.usableBlocksPoint} 块 KV，按池切换为 W8A8 量化或扩容并行度可释放常驻权重显存。`
              : `${dOnly ? "Decode " : ""}单 Die 常驻权重与激活峰值超出预算，按池切换为 W8A8 量化或上调未满并行度可降低单芯权重占用。`;
          return Object.freeze({
            kind: allTp ? "adjust-parallelism" : "resolve-blocker",
            label,
            rationale,
            patch,
          });
        }
        return Object.freeze({
          kind: "resolve-blocker",
          label: kvMode ? "扩容跨机分片或下调上下文" : "扩容跨机分片或精简配置",
          rationale: kvMode
            ? `当前${dOnly ? " Decode " : ""}单机 TP 已达 16 上限且仅剩 ${badQ2.usableBlocksPoint} 块 KV，请启用跨机 EP/PP 分片或精简请求上下文。`
            : `${dOnly ? "Decode " : ""}单机 TP 已达 16 上限且单 Die 常驻权重与激活峰值仍超出预算，请启用跨机 EP/PP 分片或降低批次与上下文上限。`,
        });
      };
      recommendedAction = buildPerPoolRepair(primaryInsufficient, Boolean(decodeInsufficient), true);
    }
  } else if (primaryOverBudget || decodeOverBudget) {
    const dOnly = !primaryOverBudget && decodeOverBudget;
    const currentDecodeTp = effectiveConfig.decodeTpSize ?? tpSize;
    const nextTp = Math.min(16, tpSize * 2);
    const nextDecodeTp = Math.min(16, currentDecodeTp * 2);
    const canGrowPrimary = nextTp > tpSize;
    const canGrowDecode = nextDecodeTp > currentDecodeTp;
    const primaryUnquant =
      effectiveConfig.weightPrecision === "bf16" || effectiveConfig.weightPrecision === "fp16";
    const decodeEffPrec = effectiveConfig.decodeWeightPrecision ?? effectiveConfig.weightPrecision;
    const decodeUnquant = decodeEffPrec === "bf16" || decodeEffPrec === "fp16";
    const pPatch: Partial<WorkbenchConfigOverrides> | null = !primaryOverBudget
      ? {}
      : canGrowPrimary
        ? { tpSize: nextTp }
        : primaryUnquant
          ? effectiveConfig.topology === "pd" &&
            effectiveConfig.decodeWeightPrecision === undefined &&
            !decodeUnquant
            ? { weightPrecision: "w8a8_dynamic", decodeWeightPrecision: decodeEffPrec }
            : { weightPrecision: "w8a8_dynamic" }
          : null;
    const dPatch: Partial<WorkbenchConfigOverrides> | null = !decodeOverBudget
      ? {}
      : canGrowDecode
        ? { decodeTpSize: nextDecodeTp }
        : decodeUnquant
          ? { decodeWeightPrecision: "w8a8_dynamic" }
          : null;
    if (pPatch !== null && dPatch !== null) {
      const patch = Object.freeze({ ...pPatch, ...dPatch });
      const allTp = (!primaryOverBudget || canGrowPrimary) && (!decodeOverBudget || canGrowDecode);
      const label = allTp
        ? dOnly
          ? `上调 Decode TP 至 ${nextDecodeTp}`
          : `上调 TP 至 ${nextTp}`
        : dOnly
          ? "Decode 切为 W8A8"
          : !decodeOverBudget || (!canGrowPrimary && !canGrowDecode)
            ? "切为 W8A8"
            : canGrowPrimary
              ? `上调 TP 至 ${nextTp} · Decode 切为 W8A8`
              : `Prefill 切为 W8A8 · Decode TP 升至 ${nextDecodeTp}`;
      const rationale = allTp
        ? `${dOnly ? "Decode " : ""}单 Die 常驻权重与激活峰值超出预算，需提高并行度切分权重。`
        : `${dOnly ? "Decode " : ""}单 Die 常驻权重与激活峰值超出预算，按池切换为 W8A8 量化或上调未满并行度可降低单芯权重占用。`;
      recommendedAction = Object.freeze({
        kind: allTp ? "adjust-parallelism" : "resolve-blocker",
        label,
        rationale,
        patch,
      });
    } else {
      recommendedAction = Object.freeze({
        kind: "resolve-blocker",
        label: "扩容跨机分片或精简配置",
        rationale: `${dOnly ? "Decode " : ""}单机 TP 已达 16 上限且单 Die 常驻权重与激活峰值仍超出预算，请启用跨机 EP/PP 分片或降低批次与上下文上限。`,
      });
    }
  } else {
    recommendedAction = Object.freeze({
      kind: "resolve-blocker",
      label: "修正部署阻断项",
      rationale: blockerHeadline ?? "请先解决当前配置检查中的错误项。",
    });
  }

  const totalNodes = pdPlan ? pdPlan.clusterTotals.totalNodes : primaryPlan.placement.nodes * instanceCount;
  const totalPhysicalCards = pdPlan
    ? pdPlan.clusterTotals.totalPhysicalCards
    : q2.currentPhysicalCards * instanceCount;
  const totalRanks = pdPlan ? pdPlan.clusterTotals.totalRanks : ranksPerInstance * instanceCount;

  const reconciledScriptAudit = scriptAudit
    ? reconcileScriptAuditWithEffectiveConfig(scriptAudit, effectiveConfig, q2.effectiveBlockSize)
    : null;
  const unmodeledScriptParams: readonly string[] = Object.freeze(
    reconciledScriptAudit ? reconciledScriptAudit.unmodeledParams.map((p) => p.name) : [],
  );
  const singleSeqBlockDeficit = Math.max(0, q2.blocksPerMaxSeq - q2.usableBlocksPoint);
  const singleSeqByteDeficit = singleSeqBlockDeficit * q2.kvBytesPerBlock;
  const singleSeqGiBDeficit = singleSeqByteDeficit / GIB;
  const roles = buildRoleDeployments({
    topology,
    primaryPlan,
    primaryRanks: ranks,
    decodePlan,
    decodeRanks,
    pdPlan,
    pdBoundaryChecks,
    effectiveConfig,
    longestMixedTokens: longestJobTokens,
    longestMixedBlocks: blocksNeededForLongestJob,
    srfInvalid,
  });
  const rankBindings = buildRankBindings(roles);

  const report: WorkbenchDeploymentReport = Object.freeze({
    model,
    effectiveConfig,
    scriptAudit: reconciledScriptAudit,
    unmodeledScriptParams,
    jobs,
    primaryPlan,
    decodePlan,
    pdPlan,
    hardware: Object.freeze({
      cardId,
      cardName: primaryPlan.card.name,
      hbmGiB: primaryPlan.totalHbmBytes / GIB,
      diesPerCard,
      totalNodes,
      totalPhysicalCards,
      totalRanks,
      ranksPerInstance,
      ranks,
    }),
    kvCapacity: Object.freeze({
      blockSizeTokens: q2.effectiveBlockSize,
      kvBytesPerBlock: q2.kvBytesPerBlock,
      usableBlocksPerDpLane: q2.usableBlocksPoint,
      usableBlocksRange: q2.usableBlocksRange,
      blocksNeededForMaxModelLen: q2.blocksPerMaxSeq,
      singleSeqBlockDeficit,
      singleSeqByteDeficit,
      singleSeqGiBDeficit,
      blocksNeededForLongestJob,
      longestJobTokens,
      fullContextConcurrentSeqs:
        q2.blocksPerMaxSeq > 0 ? Math.floor(q2.usableBlocksPoint / q2.blocksPerMaxSeq) : 0,
    }),
    canBoot,
    canSimulateLive,
    blockerKind,
    blockerHeadline,
    findings: Object.freeze(findings),
    recommendedAction,
    roles,
    rankBindings,
    pdBoundaryChecks,
    ascendSupport: ascendSupportSummary,
  });

  if (cacheKey !== null) {
    if (workbenchDeploymentCache.size >= MAX_WORKBENCH_DEPLOYMENT_CACHE) {
      const oldest = workbenchDeploymentCache.keys().next().value;
      if (oldest !== undefined) workbenchDeploymentCache.delete(oldest);
    }
    workbenchDeploymentCache.set(cacheKey, report);
  }
  return report;
}

export function resolveEffectiveScriptEntryValue(
  entry: ScriptParamAuditEntry,
  cfg: WorkbenchDeploymentReport["effectiveConfig"],
  effectiveBlockSize: number,
): string | number | boolean | undefined {
  if (entry.tier === "unmodeled") return undefined;
  switch (entry.name) {
    case "--tensor-parallel-size":
      return cfg.tpSize;
    case "--data-parallel-size":
      return cfg.dpSize;
    case "--pipeline-parallel-size":
      return cfg.ppSize;
    case "--data-parallel-size-local":
      return cfg.dpLocalSize ?? entry.scriptValue;
    case "--prefill-context-parallel-size":
      return cfg.pcpSize;
    case "--decode-context-parallel-size":
      return cfg.dcpSize;
    case "--enable-expert-parallel":
      return cfg.enableEp;
    case "--max-model-len":
      return cfg.maxModelLen;
    case "--max-num-batched-tokens":
      return cfg.maxNumBatchedTokens;
    case "--max-num-seqs":
      return cfg.maxNumSeqs;
    case "--gpu-memory-utilization":
      return cfg.gpuMemoryUtilization;
    case "--block-size":
      return cfg.blockSize ?? effectiveBlockSize;
    case "--kv-cache-dtype":
      return cfg.kvCacheDtype;
    case "--dtype":
      return cfg.activationDtype ?? entry.scriptValue;
    case "--enforce-eager":
      return cfg.enforceEager ?? false;
    case "--compilation-config.cudagraph_mode":
      return cfg.cudagraphMode;
    case "--compilation-config.max_cudagraph_capture_size":
      return cfg.maxCudagraphCaptureSize ?? entry.scriptValue;
    case "--additional-config.weight_nz_mode":
      return cfg.weightNzMode;
    case "--additional-config.enable_shared_expert_dp":
      return cfg.enableSharedExpertDp ?? false;
    case "--additional-config.enable_mlapo":
      return cfg.enableMlapo ?? false;
    case "--additional-config.scheduler_config.short_request_first_config.enabled":
      return cfg.shortRequestFirst?.enabled ?? false;
    case "--additional-config.scheduler_config.short_request_first_config.threshold":
      return cfg.shortRequestFirst?.thresholdTokens ?? entry.scriptValue;
    case "--additional-config.scheduler_config.short_request_first_config.long_max_wait_ms":
      return cfg.shortRequestFirst?.maxLongWaitMs ?? entry.scriptValue;
    case "--enable-eplb":
      return cfg.enableEplb ?? false;
    case "--eplb-config.num_redundant_experts":
      return cfg.numRedundantExperts ?? cfg.eplbRedundantExperts ?? 0;
    case "--eplb-config.dynamic_eplb":
    case "--dynamic-eplb":
      return cfg.dynamicEplb ?? false;
    case "VLLM_ALLOW_LONG_MAX_MODEL_LEN":
      return cfg.allowLongMaxModelLen ?? entry.scriptValue;
    case "--num-speculative-tokens":
    case "--speculative-config.num_speculative_tokens":
      return cfg.numSpecTokens ?? entry.scriptValue;
    case "--speculative-config.method":
      return typeof cfg.speculativeConfig?.method === "string"
        ? cfg.speculativeConfig.method
        : entry.scriptValue;
    case "HCCL_BUFFSIZE":
      return cfg.hcclBuffsizeMiB ?? entry.scriptValue;
    case "--scheduling-policy":
      return cfg.schedulingPolicy ?? "fcfs";
    case "--additional-config.scheduler_config.batch_job_sched_config.enabled":
      return cfg.batchJobSchedEnabled ?? false;
    case "--kv-transfer-config.kv_role":
      return cfg.kvRole ?? entry.scriptValue;
    case "ASCEND_RT_VISIBLE_DEVICES":
      return cfg.visibleDevices ? cfg.visibleDevices.join(",") : entry.scriptValue;
    default:
      return entry.scriptValue;
  }
}

export function reconcileScriptAuditWithEffectiveConfig(
  audit: ParsedWorkbenchScript,
  cfg: WorkbenchDeploymentReport["effectiveConfig"],
  effectiveBlockSize: number,
): ParsedWorkbenchScript {
  const entries = audit.entries.map((entry): ScriptParamAuditEntry => {
    if (entry.tier === "unmodeled") {
      return Object.freeze({
        ...entry,
        isOverridden: false,
        overrideSource: "unmodeled" as const,
      });
    }
    const effectiveValue = resolveEffectiveScriptEntryValue(entry, cfg, effectiveBlockSize)!;
    const isOverridden = String(effectiveValue) !== String(entry.scriptValue);
    return Object.freeze({
      ...entry,
      effectiveValue,
      isOverridden,
      overrideSource: isOverridden ? ("experiment-override" as const) : ("script" as const),
    });
  });
  return Object.freeze({
    ...audit,
    entries: Object.freeze(entries),
    modeledParams: Object.freeze(entries.filter((e) => e.tier === "modeled")),
    checkedOnlyParams: Object.freeze(entries.filter((e) => e.tier === "checked-only")),
    unmodeledParams: Object.freeze(entries.filter((e) => e.tier === "unmodeled")),
  });
}
