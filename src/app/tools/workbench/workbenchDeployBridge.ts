import { catalog } from "../../../sim/modelspec/catalog";
import {
  sanitizeSpeculativeConfigRecord,
  type WeightPrecision,
} from "../../../sim/modelspec/deployCalculator";
import { ASCEND_CALC_CARDS, getAscendCalcCard, validDeviceTotal } from "../../../sim/modelspec/deployCards";
import { classifyAttentionRecipe } from "../../../sim/modelspec/inferenceFingerprint";
import { blocksAtLength } from "../../../sim/modelspec/kvAdmission";
import { EXTENDED_MODEL_PRESETS } from "../../../sim/modelspec/modelResolution";
import {
  GLM52_BASELINE_SCRIPT,
  GLM52_CHALLENGE_ID,
  GLM52_MODEL_SPEC,
  GLM52_SYNTHETIC_TRACE_CSV,
} from "../../../sim/pareto/a3/glm52ChallengePreset";
import { buildPoolPatch, type PdPoolRole, type PoolEditablePatch } from "../../../sim/pareto/a3/pdPoolConfig";
import {
  checkWorkbenchDeploymentBounds,
  clearWorkbenchDeploymentCache,
  evaluateWorkbenchDeployment,
} from "../../../sim/pareto/a3/trace/deploymentEvaluator";
import { parseWorkbenchScript, parseWorkbenchTrafficCsv } from "../../../sim/pareto/a3/trace/scriptParser";
import type { WorkbenchConfigOverrides, WorkbenchDeploymentReport } from "../../../sim/pareto/a3/trace/types";
import { isAscendTargetVersion } from "../../../sim/rules/types";
import {
  hasSpeculativeConfigCredential,
  sanitizeDiagnosticBlockerReasonFast,
  sanitizeDiagnosticConnectorLabel,
} from "../../../sim/shared/fastCredentialRedactor";
import {
  appendDeploymentParams,
  copySafeWikiContextParams,
  MAX_CATALOG_WORKBENCH_URL_CHARS,
  MAX_CUSTOM_CONFIG_BYTES,
} from "../../model/catalogDeploymentParams";
import {
  buildHardwareDeployHrefV2,
  buildOverlayV2FromPdReport,
  buildOverlayV2FromSinglePlan,
  type DeployOverlayModelKey,
  MAX_DEPLOY_OVERLAY_RANKS,
  parseHardwareDeployOverlayV2,
} from "../../model/hardwareDeployOverlay";
import type { ClassifiedScriptParam, WorkbenchTopologyMode } from "./types";
import { serializeCustomModelForShareFast } from "./workbenchHandoffLite";

export {
  ASCEND_CALC_CARDS,
  checkWorkbenchDeploymentBounds,
  clearWorkbenchDeploymentCache,
  evaluateWorkbenchDeployment,
  GLM52_BASELINE_SCRIPT,
  GLM52_CHALLENGE_ID,
  GLM52_SYNTHETIC_TRACE_CSV,
  parseWorkbenchScript,
  parseWorkbenchTrafficCsv,
};

export interface WorkbenchModelPresetOption {
  readonly id: string;
  readonly displayName: string;
  readonly badge: string;
  readonly numLayers: number;
  readonly isMoe: boolean;
  readonly visionConfigOmitted: boolean;
}

export function listWorkbenchModelPresets(): readonly WorkbenchModelPresetOption[] {
  const challenge: WorkbenchModelPresetOption = {
    id: GLM52_CHALLENGE_ID,
    displayName: "GLM-5.2 (W8A8 实测基线包)",
    badge: `${GLM52_MODEL_SPEC.numLayers}L · ${classifyAttentionRecipe(GLM52_MODEL_SPEC)}+MoE`,
    numLayers: GLM52_MODEL_SPEC.numLayers,
    isMoe: true,
    visionConfigOmitted: false,
  };
  const fromCatalog: WorkbenchModelPresetOption[] = catalog.map((m) => {
    const attTag = classifyAttentionRecipe(m.spec);
    const vlm = Boolean(m.spec.visionConfigOmitted);
    return {
      id: m.id,
      displayName: m.name,
      badge: `${m.spec.numLayers}L · ${attTag}${m.moe ? "+MoE" : ""}${vlm ? " · 仅文本主干" : ""}`,
      numLayers: m.spec.numLayers,
      isMoe: m.moe,
      visionConfigOmitted: vlm,
    };
  });
  return [challenge, ...fromCatalog];
}

export function formatPrecisionLabel(precision: WeightPrecision): string {
  switch (precision) {
    case "w8a8_dynamic":
      return "W8A8 Dynamic";
    case "w8a8":
      return "W8A8";
    case "w8a8sc_310p":
      return "W8A8SC";
    case "w4a8":
      return "W4A8";
    case "hif8":
      return "HiF8";
    case "fp8_block":
      return "FP8 Block";
    case "fp16":
      return "FP16";
    case "bf16":
      return "BF16";
    default:
      return String(precision).toUpperCase();
  }
}

export function buildClassifiedScriptParams(
  report: WorkbenchDeploymentReport,
): readonly ClassifiedScriptParam[] {
  const entries = report.scriptAudit?.entries ?? [];
  return entries.map((entry, idx) => ({
    key: `${entry.name}-${entry.line}-${idx}`,
    rawFlagOrEnv: entry.name,
    rawValue: entry.rawValue,
    scriptValue: entry.scriptValue,
    ...(entry.effectiveValue !== undefined ? { effectiveValue: entry.effectiveValue } : {}),
    ...(entry.isOverridden ? { isOverridden: true } : {}),
    tier: entry.tier,
    summary: `${entry.impact}：${entry.explanation}`,
  }));
}

export function buildPdGatewayAbOverrides(
  current: WorkbenchConfigOverrides,
  apiReplicas = 1,
): { readonly a: WorkbenchConfigOverrides; readonly b: WorkbenchConfigOverrides } {
  const shared: WorkbenchConfigOverrides = {
    ...current,
    topology: "pd",
    pdGatewayApiReplicas: Math.max(1, Math.floor(apiReplicas)),
  };
  return {
    a: { ...shared, pdGatewayPolicy: "round-robin-proxy" },
    b: { ...shared, pdGatewayPolicy: "motor-kv-aware" },
  };
}

/**
 * Pool-isolated patch wrapper that preserves Decode's effective visible HBM when Prefill
 * changes `cardId` while `decodeTotalDeviceGiB` was previously implicit (`undefined`).
 */
export function buildIsolatedPoolPatch(
  report: WorkbenchDeploymentReport,
  role: PdPoolRole,
  patch: PoolEditablePatch,
): Partial<WorkbenchConfigOverrides> {
  const base = buildPoolPatch(report, role, patch);
  const cfg = report.effectiveConfig;
  if (
    cfg.topology === "pd" &&
    role === "prefill" &&
    patch.cardId !== undefined &&
    cfg.decodeTotalDeviceGiB === undefined &&
    cfg.totalDeviceGiB !== undefined
  ) {
    const decodeCardId = cfg.decodeCardId ?? cfg.cardId;
    const prevEffectiveDecodeGiB =
      report.decodePlan?.inputSummary.totalDeviceGiB ??
      (decodeCardId === cfg.cardId
        ? cfg.totalDeviceGiB
        : (report.decodePlan?.card.hbmGiB ?? getAscendCalcCard(decodeCardId).hbmGiB));
    if (validDeviceTotal(decodeCardId, prevEffectiveDecodeGiB)) {
      return {
        ...base,
        decodeTotalDeviceGiB: prevEffectiveDecodeGiB,
      };
    }
  }
  return base;
}

export function buildCleanPdChallengeOverrides(
  variant: "2P1D" | "1P2D",
  currentOverrides?: WorkbenchConfigOverrides,
): WorkbenchConfigOverrides {
  return {
    ...(currentOverrides?.cardId ? { cardId: currentOverrides.cardId } : {}),
    topology: "pd",
    maxModelLen: 8192,
    maxNumBatchedTokens: 8192,
    maxNumSeqs: 4,
    prefillInstances: variant === "2P1D" ? 2 : 1,
    decodeInstances: variant === "2P1D" ? 1 : 2,
    payloadGiBps: 20,
    pdGatewayPolicy: "round-robin-proxy",
    pdGatewayApiReplicas: 1,
  };
}

export function extractCleanPdPoolOverrides(
  overrides?: WorkbenchConfigOverrides,
): Partial<WorkbenchConfigOverrides> {
  if (!overrides) return {};
  return {
    ...(overrides.prefillInstances !== undefined ? { prefillInstances: overrides.prefillInstances } : {}),
    ...(overrides.decodeInstances !== undefined ? { decodeInstances: overrides.decodeInstances } : {}),
    ...(overrides.decodeCardId !== undefined ? { decodeCardId: overrides.decodeCardId } : {}),
    ...(overrides.decodeWeightPrecision !== undefined
      ? { decodeWeightPrecision: overrides.decodeWeightPrecision }
      : {}),
    ...(overrides.decodeTotalDeviceGiB !== undefined
      ? { decodeTotalDeviceGiB: overrides.decodeTotalDeviceGiB }
      : {}),
    ...(overrides.decodeTpSize !== undefined ? { decodeTpSize: overrides.decodeTpSize } : {}),
    ...(overrides.decodeDpSize !== undefined ? { decodeDpSize: overrides.decodeDpSize } : {}),
    ...(overrides.decodeDpLocalSize !== undefined ? { decodeDpLocalSize: overrides.decodeDpLocalSize } : {}),
    ...(overrides.decodePpSize !== undefined ? { decodePpSize: overrides.decodePpSize } : {}),
    ...(overrides.decodePcpSize !== undefined ? { decodePcpSize: overrides.decodePcpSize } : {}),
    ...(overrides.decodeDcpSize !== undefined ? { decodeDcpSize: overrides.decodeDcpSize } : {}),
    ...(overrides.decodeEnableEp !== undefined ? { decodeEnableEp: overrides.decodeEnableEp } : {}),
    ...(overrides.decodeVisibleDevices !== undefined
      ? { decodeVisibleDevices: overrides.decodeVisibleDevices }
      : {}),
    ...(overrides.decodeMaxNumBatchedTokens !== undefined
      ? { decodeMaxNumBatchedTokens: overrides.decodeMaxNumBatchedTokens }
      : {}),
    ...(overrides.decodeMaxNumSeqs !== undefined ? { decodeMaxNumSeqs: overrides.decodeMaxNumSeqs } : {}),
    ...(overrides.decodeGpuMemoryUtilization !== undefined
      ? { decodeGpuMemoryUtilization: overrides.decodeGpuMemoryUtilization }
      : {}),
    ...(overrides.decodeMaxModelLen !== undefined ? { decodeMaxModelLen: overrides.decodeMaxModelLen } : {}),
    ...(overrides.decodeCudagraphMode !== undefined
      ? { decodeCudagraphMode: overrides.decodeCudagraphMode }
      : {}),
    ...(overrides.decodeEnforceEager !== undefined
      ? { decodeEnforceEager: overrides.decodeEnforceEager }
      : {}),
    ...(overrides.decodeNumSpecTokens !== undefined
      ? { decodeNumSpecTokens: overrides.decodeNumSpecTokens }
      : {}),
    ...(overrides.decodeSpeculativeConfig !== undefined
      ? { decodeSpeculativeConfig: overrides.decodeSpeculativeConfig }
      : {}),
    ...(overrides.kvConnector !== undefined ? { kvConnector: overrides.kvConnector } : {}),
    ...(overrides.payloadGiBps !== undefined ? { payloadGiBps: overrides.payloadGiBps } : {}),
    ...(overrides.pdGatewayPolicy !== undefined ? { pdGatewayPolicy: overrides.pdGatewayPolicy } : {}),
    ...(overrides.pdGatewayApiReplicas !== undefined
      ? { pdGatewayApiReplicas: overrides.pdGatewayApiReplicas }
      : {}),
    ...(overrides.maxNumSeqs !== undefined ? { maxNumSeqs: overrides.maxNumSeqs } : {}),
  };
}

export function buildCleanTopologySwitchOverrides(
  nextTopo: WorkbenchTopologyMode,
  safeMaxModelLen: number,
  currentOverrides?: WorkbenchConfigOverrides,
  savedPdPool?: Partial<WorkbenchConfigOverrides>,
): WorkbenchConfigOverrides {
  const {
    instanceCount,
    prefillInstances,
    decodeInstances,
    decodeCardId: _dCard,
    decodeWeightPrecision: _dPrec,
    decodeTotalDeviceGiB: _dHbm,
    decodeTpSize: _dTp,
    decodeDpSize: _dDp,
    decodeDpLocalSize: _dDpLocal,
    decodePpSize: _dPp,
    decodePcpSize: _dPcp,
    decodeDcpSize: _dDcp,
    decodeEnableEp: _dEp,
    decodeVisibleDevices: _dVis,
    decodeMaxNumBatchedTokens: _dBatch,
    decodeMaxNumSeqs: _dSeqs,
    decodeGpuMemoryUtilization: _dMem,
    decodeMaxModelLen: _dMaxLen,
    decodeCudagraphMode: _dCg,
    decodeEnforceEager: _dEager,
    decodeNumSpecTokens: _dSpecTok,
    decodeSpeculativeConfig: _dSpecCfg,
    payloadGiBps,
    kvConnector: _kvConn,
    pdGatewayPolicy,
    pdGatewayApiReplicas,
    topology: prevTopo,
    maxNumBatchedTokens,
    maxNumSeqs,
    ...shared
  } = currentOverrides ?? {};

  if (nextTopo === "pd") {
    if (savedPdPool && Object.keys(savedPdPool).length > 0) {
      return {
        ...shared,
        ...savedPdPool,
        topology: "pd",
        maxModelLen: safeMaxModelLen,
        ...(maxNumBatchedTokens !== undefined ? { maxNumBatchedTokens } : {}),
      };
    }
    return {
      ...shared,
      topology: "pd",
      maxModelLen: safeMaxModelLen,
      maxNumBatchedTokens: maxNumBatchedTokens ?? 8192,
      maxNumSeqs: prevTopo === "mixed" && maxNumSeqs === 64 ? 4 : (maxNumSeqs ?? 4),
      prefillInstances: prefillInstances ?? 2,
      decodeInstances: decodeInstances ?? 1,
      payloadGiBps: payloadGiBps ?? 20,
      pdGatewayPolicy: pdGatewayPolicy ?? "round-robin-proxy",
      pdGatewayApiReplicas: pdGatewayApiReplicas ?? 1,
    };
  }
  const nextMixedMaxNumSeqs = prevTopo === "pd" && maxNumSeqs === 4 ? 64 : maxNumSeqs;
  return {
    ...shared,
    topology: "mixed",
    instanceCount: instanceCount ?? 1,
    maxModelLen: safeMaxModelLen,
    ...(maxNumBatchedTokens !== undefined ? { maxNumBatchedTokens } : {}),
    ...(nextMixedMaxNumSeqs !== undefined ? { maxNumSeqs: nextMixedMaxNumSeqs } : {}),
  };
}

export function computePeakWorkloadKvBlocks(report: WorkbenchDeploymentReport): number {
  const q2 = report.primaryPlan.fourQuestions.q2Capacity;
  const blocksForTokens = (tokens: number): number => {
    const slices = q2.ppStageSlices;
    if (!slices || slices.length === 0) return Math.ceil(tokens / Math.max(1, q2.effectiveBlockSize));
    let maxBlocks = 0;
    let sawPaged = false;
    for (const slice of slices) {
      const b = blocksAtLength(slice.layout, tokens);
      if (b > 0) {
        sawPaged = true;
        if (b > maxBlocks) maxBlocks = b;
      }
    }
    return sawPaged ? maxBlocks : blocksAtLength(slices[0]!.layout, tokens);
  };
  return report.jobs.reduce((sum, job) => sum + blocksForTokens(Math.max(1, job.input + job.output)), 0);
}

/** Pass the actual selected die and both solved pools, including explicit single-rank dimensions. */
export function buildModelCatalogHref(
  report: WorkbenchDeploymentReport,
  options: {
    readonly preserveParams?: URLSearchParams | undefined;
    readonly selectedPool?: "prefill" | "decode" | undefined;
    readonly selectedRank?: number | undefined;
  } = {},
): string {
  const { model, effectiveConfig: c, primaryPlan, pdPlan } = report;
  const next = new URLSearchParams({ catalog: "1", id: model.id });
  const source = options.preserveParams;
  const rawRank = source?.get("rank");
  appendDeploymentParams(next, primaryPlan, pdPlan, {
    selectedPool: options.selectedPool ?? (source?.get("pool") === "decode" ? "decode" : "prefill"),
    selectedRank:
      options.selectedRank ?? (rawRank && /^\d{1,4}$/.test(rawRank) ? Number(rawRank) : undefined),
    weightRevision: c.weightRevision ?? model.weightRevision,
    dynamicEplb: c.dynamicEplb,
    useV2ModelRunner: c.useV2ModelRunner,
    instanceCount: c.instanceCount,
    connector: source?.get("connector") || c.kvConnector,
    pdGatewayPolicy: c.pdGatewayPolicy,
    pdGatewayApiReplicas: c.pdGatewayApiReplicas,
    payloadGiBps: c.payloadGiBps,
    blockers: c.exportBlockReasons,
  });
  copySafeWikiContextParams(next, source);
  const layer = source?.get("layer");
  if (layer && /^\d{1,5}$/.test(layer)) next.set("layer", layer);
  if (model.id === "custom-hf-config") {
    const raw = model.source.rawConfigJson ?? model.source.compactConfigJson;
    const compact =
      raw && new TextEncoder().encode(raw).byteLength <= MAX_CUSTOM_CONFIG_BYTES
        ? serializeCustomModelForShareFast(raw)
        : null;
    if (compact?.ok) {
      next.set("customModel", compact.compact);
      next.set("name", model.displayName.trim().slice(0, 80));
      if (`/model?${next}`.length > MAX_CATALOG_WORKBENCH_URL_CHARS) next.delete("name");
      if (`/model?${next}`.length <= MAX_CATALOG_WORKBENCH_URL_CHARS) return `/model?${next}`;
    }
    // A missing custom payload is a blocked handoff, never a request for the default preset.
    return "/model?catalog=1&id=custom-hf-config";
  }
  return `/model?${next}`;
}

export function buildNativeHardwareOverlayParams(
  report: WorkbenchDeploymentReport,
  options?: {
    readonly defaultLevel?: "1" | "2" | "auto";
    readonly preserveParams?: URLSearchParams | undefined;
    readonly selectedPool?: "prefill" | "decode" | undefined;
    readonly selectedRank?: number | undefined;
  },
): string | null {
  if (report.hardware.totalRanks > MAX_DEPLOY_OVERLAY_RANKS) {
    return null;
  }
  if (
    report.decodePlan &&
    report.decodePlan.fourQuestions.q2Capacity.currentTotalCards > MAX_DEPLOY_OVERLAY_RANKS
  ) {
    return null;
  }
  try {
    const modelKey: DeployOverlayModelKey =
      EXTENDED_MODEL_PRESETS.find((p) => p.id === report.model.id)?.overlayModelKey ??
      (report.model.spec.layers.some((l) => l.attention.kind === "linear_kda")
        ? "custom-kda"
        : report.model.spec.layers.some((l) => l.attention.kvLoraRank)
          ? "custom-mla"
          : report.model.isMoe
            ? "custom-moe"
            : "custom-dense");

    const cfg = report.effectiveConfig;
    const preserveConnector = options?.preserveParams?.get("connector")?.trim();
    const unsupportedConnMatch = cfg.exportBlockReasons
      ?.map((r) => /^不支持的 P\/D KV 连接器 "([^"]+)"/.exec(r)?.[1])
      .find((x): x is string => Boolean(x));
    const rawConnectorCandidate = unsupportedConnMatch ?? preserveConnector;
    const rawConnector = rawConnectorCandidate
      ? sanitizeDiagnosticConnectorLabel(rawConnectorCandidate)
      : undefined;
    const sanitizedBlockReasons = cfg.exportBlockReasons
      ?.map((r) => sanitizeDiagnosticBlockerReasonFast(r, 240))
      .filter((r): r is string => Boolean(r));
    const uniqueBlockReasons = sanitizedBlockReasons
      ? Array.from(new Set(sanitizedBlockReasons)).slice(0, 8)
      : undefined;
    const decodeSpecActive =
      cfg.topology === "pd" && (report.decodePlan?.inputSummary.numSpecTokens ?? 0) > 0;
    const mixedSpecActive =
      cfg.topology !== "pd" &&
      ((report.primaryPlan.inputSummary.numSpecTokens ?? 0) > 0 || Boolean(cfg.speculativeConfig));
    const rawSpecConfigForShare = decodeSpecActive
      ? (cfg.decodeSpeculativeConfig ?? cfg.speculativeConfig)
      : mixedSpecActive
        ? cfg.speculativeConfig
        : undefined;
    if (rawSpecConfigForShare !== undefined) {
      if (hasSpeculativeConfigCredential(rawSpecConfigForShare)) {
        return null;
      }
      const sanitizedSc = sanitizeSpeculativeConfigRecord(rawSpecConfigForShare);
      if (!sanitizedSc || hasSpeculativeConfigCredential(sanitizedSc)) {
        return null;
      }
    }
    const effectiveSpecConfig = rawSpecConfigForShare
      ? sanitizeSpeculativeConfigRecord(rawSpecConfigForShare)
      : undefined;
    const effectiveNumSpecTokens = cfg.topology === "pd" ? undefined : cfg.numSpecTokens;
    const calcRoundTrip = {
      ...(report.model.id && report.model.id !== "custom-hf-config" ? { presetId: report.model.id } : {}),
      cardId: cfg.cardId,
      ...(cfg.totalDeviceGiB !== undefined ? { totalDeviceGiB: cfg.totalDeviceGiB } : {}),
      ...(cfg.weightRevision ? { weightRevision: cfg.weightRevision } : {}),
      tpSize: cfg.tpSize,
      ppSize: cfg.ppSize,
      dpSize: cfg.dpSize,
      pcp: cfg.pcpSize,
      dcp: cfg.dcpSize,
      enableEp: cfg.enableEp,
      ...(cfg.dpLocalSize !== undefined ? { dpLocal: cfg.dpLocalSize } : {}),
      ...(cfg.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
      ...(cfg.enableEplb ? { enableEplb: true } : {}),
      ...(cfg.dynamicEplb ? { dynamicEplb: true } : {}),
      ...(cfg.numRedundantExperts ? { numRedundantExperts: cfg.numRedundantExperts } : {}),
      ...(cfg.enableMlapo !== undefined ? { enableMlapo: cfg.enableMlapo } : {}),
      weightPrecision: cfg.weightPrecision,
      ...(cfg.activationDtype ? { activationDtype: cfg.activationDtype } : {}),
      kvCacheDtype: cfg.kvCacheDtype,
      ...(cfg.weightNzMode !== undefined ? { weightNzMode: cfg.weightNzMode } : {}),
      ...(cfg.blockSize !== undefined ? { blockSize: cfg.blockSize } : {}),
      ...(effectiveNumSpecTokens !== undefined && effectiveNumSpecTokens > 0
        ? { numSpecTokens: effectiveNumSpecTokens }
        : {}),
      ...(effectiveSpecConfig ? { speculativeConfig: effectiveSpecConfig } : {}),
      ...(cfg.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: cfg.hcclBuffsizeMiB } : {}),
      ...(cfg.useV2ModelRunner !== undefined ? { useV2ModelRunner: cfg.useV2ModelRunner } : {}),
      ...(cfg.includeVisionEncoder ? { includeVisionEncoder: true } : {}),
      ...(cfg.allowLongMaxModelLen ? { allowLongMaxModelLen: true } : {}),
      ...(cfg.maxCudagraphCaptureSize !== undefined
        ? { maxCudagraphCaptureSize: cfg.maxCudagraphCaptureSize }
        : {}),
      ...(cfg.pdGatewayPolicy ? { pdGatewayPolicy: cfg.pdGatewayPolicy } : {}),
      ...(cfg.pdGatewayApiReplicas !== undefined && cfg.pdGatewayApiReplicas > 1
        ? { pdGatewayApiReplicas: cfg.pdGatewayApiReplicas }
        : {}),
      ...(cfg.topology === "pd" && cfg.payloadGiBps !== undefined && cfg.payloadGiBps !== 20
        ? { payloadGiBps: cfg.payloadGiBps }
        : {}),
      ...(rawConnector ? { rawConnector } : {}),
      ...(uniqueBlockReasons && uniqueBlockReasons.length > 0
        ? { exportBlockReasons: uniqueBlockReasons }
        : {}),
      gpuMemoryUtilization: cfg.gpuMemoryUtilization,
      maxModelLen: cfg.maxModelLen,
      maxNumBatchedTokens: cfg.maxNumBatchedTokens,
      maxNumSeqs: cfg.maxNumSeqs,
      ...(cfg.cudagraphMode ? { cudagraphMode: cfg.cudagraphMode } : {}),
      ...(cfg.enforceEager ? { enforceEager: true } : {}),
      ...(isAscendTargetVersion(cfg.version) ? { version: cfg.version } : {}),
    };

    const payload = report.pdPlan
      ? buildOverlayV2FromPdReport(report.pdPlan, {
          modelKey,
          modelDisplayName: report.model.displayName,
          prefillVisibleDevices: report.primaryPlan.placement.order,
          decodeVisibleDevices: report.decodePlan?.placement.order,
          calc: calcRoundTrip,
        })
      : buildOverlayV2FromSinglePlan(report.primaryPlan, {
          modelKey,
          modelDisplayName: report.model.displayName,
          instanceCount: cfg.instanceCount,
          visibleDevices: report.primaryPlan.placement.order,
          calc: calcRoundTrip,
        });

    const compact = report.model.source.compactConfigJson
      ? serializeCustomModelForShareFast(report.model.source.compactConfigJson)
      : null;
    const link = buildHardwareDeployHrefV2(
      payload,
      options?.preserveParams,
      compact?.ok ? compact.compact : null,
    );
    const queryPart = link.split("?")[1];
    if (!queryPart) return null;
    const params = new URLSearchParams(queryPart);
    const verified = parseHardwareDeployOverlayV2(params.get("deploy"));
    if (!verified) return null;
    if (
      uniqueBlockReasons &&
      uniqueBlockReasons.length > 0 &&
      !(verified.calc?.exportBlockReasons && verified.calc.exportBlockReasons.length > 0)
    ) {
      return null;
    }
    if (rawConnector && verified.calc?.rawConnector !== rawConnector) {
      return null;
    }
    if (cfg.weightRevision && verified.calc?.weightRevision !== cfg.weightRevision) {
      return null;
    }
    if (cfg.totalDeviceGiB !== undefined) {
      const actualPrimaryHbm =
        verified.mode === "pd" ? verified.prefill?.totalDeviceGiB : verified.pool?.totalDeviceGiB;
      if (actualPrimaryHbm === undefined || Math.abs(actualPrimaryHbm - cfg.totalDeviceGiB) > 1e-3) {
        return null;
      }
    }
    if (report.pdPlan && verified.mode === "pd") {
      const expectedDecodeCard = cfg.decodeCardId ?? cfg.cardId;
      if (verified.decode?.cardId !== expectedDecodeCard) return null;
      const expectedDecodeHbm =
        cfg.decodeTotalDeviceGiB ?? (expectedDecodeCard === cfg.cardId ? cfg.totalDeviceGiB : undefined);
      if (expectedDecodeHbm !== undefined) {
        const actualDecodeHbm = verified.decode?.totalDeviceGiB;
        if (actualDecodeHbm === undefined || Math.abs(actualDecodeHbm - expectedDecodeHbm) > 1e-3) {
          return null;
        }
      }
    }
    if (report.pdPlan) {
      const requestedPool =
        options?.selectedPool ??
        (options?.preserveParams?.get("pool")?.trim().toLowerCase() === "decode" ? "decode" : "prefill");
      params.set("pool", requestedPool);
      const targetPoolPlan = requestedPool === "decode" ? report.decodePlan : report.primaryPlan;
      const poolTotalRanks = Math.max(
        1,
        targetPoolPlan?.fourQuestions.q2Capacity.currentTotalCards ??
          report.primaryPlan.fourQuestions.q2Capacity.currentTotalCards,
      );
      const rawRank =
        options?.selectedRank ??
        (() => {
          const r = options?.preserveParams?.get("rank")?.trim();
          return r && /^\d{1,4}$/.test(r) ? Number(r) : undefined;
        })();
      if (
        rawRank !== undefined &&
        Number.isSafeInteger(rawRank) &&
        rawRank >= 0 &&
        rawRank < poolTotalRanks
      ) {
        params.set("rank", String(rawRank));
      }
    }
    const desiredLevel = options?.defaultLevel ?? "auto";
    if (!report.pdPlan && report.hardware.totalNodes <= 1 && desiredLevel !== "auto") {
      params.set("level", desiredLevel);
    }
    return params.toString();
  } catch {
    return null;
  }
}
