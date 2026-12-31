import {
  catalog,
  DEFAULT_MODEL_ID,
  describeModel,
  getCatalogModel,
  type Model,
} from "../../sim/modelspec/catalog";
import { resolveModelFromHfConfigJson } from "../../sim/modelspec/customConfigResolution";
import type { DeployPlanReport } from "../../sim/modelspec/deployCalculator";
import {
  extractStructuralHfConfig,
  sanitizeCompactCustomModelJson,
} from "../../sim/modelspec/extractStructuralHfConfig";
import { EXTENDED_MODEL_PRESETS } from "../../sim/modelspec/modelResolution";
import { rankLocation } from "../../sim/modelspec/placement";
import { isAscendTargetVersion } from "../../sim/rules/types";
import { copyExternalLoad } from "./catalogContext";
import { type CatalogPlan, deploymentDiagnostics, safeSpeculativeConfig } from "./catalogDeploymentParams";
import {
  appendCatalogWorkbenchPlanParams,
  buildBuiltinCatalogWorkbenchHandoff,
  type CatalogDeploySettings,
  type CatalogModelResolution,
  type CatalogWorkbenchHandoff,
  catalogReturnOptions,
  copySafeWikiContextParams,
  DEFAULT_CATALOG_VERSION,
  isBuiltinCatalogModel,
  MAX_CATALOG_WORKBENCH_URL_CHARS,
  MAX_CUSTOM_CONFIG_BYTES,
  parsePositiveInt,
  resolveBuiltinCatalogModelFromParams,
  resolveCatalogDeployPlan,
  starterCatalogSettings,
} from "./catalogPlanLite";
import {
  buildHardwareDeployHrefV2,
  buildOverlayV2FromPdReport,
  buildOverlayV2FromSinglePlan,
  CARD_TO_3D_HARDWARE_MAP,
  type DeployOverlayModelKey,
  type DeployOverlayPdGatewayPolicy,
  MAX_DEPLOY_OVERLAY_RANKS,
  parseHardwareDeployOverlayAny,
} from "./hardwareDeployOverlay";

export {
  type CatalogDeploySettings,
  type CatalogWorkbenchHandoff,
  MAX_CATALOG_WORKBENCH_URL_CHARS,
  MAX_CUSTOM_CONFIG_BYTES,
  resolveCatalogDeployPlan,
  starterCatalogSettings,
};

export function importCustomCatalogModel(rawText: string, customName?: string): Model {
  if (new TextEncoder().encode(rawText).byteLength > MAX_CUSTOM_CONFIG_BYTES) {
    throw new Error("配置文件超过 1 MiB 上限，请仅提供模型 config.json。");
  }
  const result = resolveModelFromHfConfigJson(rawText, {
    displayName: customName?.trim() || undefined,
  });
  if (!result.ok) {
    throw new Error(result.error);
  }
  const rawObj: unknown = JSON.parse(rawText);
  const id = `local-${Date.now().toString(36)}`;
  return describeModel(id, result.resolved, { kind: "local" }, rawObj);
}

export function resolveCatalogModelFromParams(params: URLSearchParams): CatalogModelResolution {
  const customRaw = params.get("customModel")?.trim();
  if (params.has("customModel")) {
    try {
      if (!customRaw) throw new Error("链接中的自定义配置为空，请重新导入 config.json。");
      if (new TextEncoder().encode(customRaw).byteLength > 64 * 1024) {
        throw new Error("链接中的自定义配置超过 64 KiB，请重新导入 config.json。");
      }
      return {
        model: importCustomCatalogModel(customRaw, params.get("name") ?? undefined),
        error: "",
      };
    } catch (err) {
      const fallback = getCatalogModel(DEFAULT_MODEL_ID) ?? catalog[0]!;
      return {
        model: fallback,
        blocked: true,
        error: err instanceof Error ? err.message : "链接中的自定义 config.json 无效。",
      };
    }
  }
  return resolveBuiltinCatalogModelFromParams(params);
}

/**
 * 根据当前目录模型与生效的 `DeployPlanReport` 构造无损的「带入工作台」链接：
 * - 目录预设模型写 `preset=${m.id}` + 全量生效部署参数；
 * - 本地导入自定义模型在 3,600 字符安全预算内写 `customModel=${compactConfigJson}` + 全量生效部署参数；
 * - 超出 URL 预算时诚实回退 `/tools` 并返回提示说明，避免静默落到错误默认模型。
 */
export function buildCatalogWorkbenchHandoff(
  m: Model,
  plan: DeployPlanReport,
  preserveParams?: URLSearchParams,
  rank?: number,
): CatalogWorkbenchHandoff {
  if (isBuiltinCatalogModel(m)) {
    return buildBuiltinCatalogWorkbenchHandoff(m, plan, preserveParams, rank);
  }

  const next = new URLSearchParams();
  const rawCompact =
    m.source.compactConfigJson ??
    (m.raw && typeof m.raw === "object" ? JSON.stringify(extractStructuralHfConfig(m.raw)) : null);
  const safeCustom = sanitizeCompactCustomModelJson(rawCompact);
  if (!safeCustom) {
    const fallbackParams = new URLSearchParams();
    copySafeWikiContextParams(fallbackParams, preserveParams);
    const qs = fallbackParams.toString();
    return {
      href: qs ? `/tools?${qs}` : "/tools",
      customModelOversized: true,
      notice: "当前自定义模型 config.json 超过链接长度上限，进入工作台后需重新粘贴或导入配置。",
    };
  }
  next.set("customModel", safeCustom);
  const trimmedName = m.name.trim().slice(0, 80);
  if (trimmedName) next.set("name", trimmedName);
  appendCatalogWorkbenchPlanParams(next, plan, preserveParams, rank);

  const href = `/tools?${next.toString()}`;
  if (href.length > MAX_CATALOG_WORKBENCH_URL_CHARS) {
    next.delete("name");
    const trimmedHref = `/tools?${next.toString()}`;
    if (trimmedHref.length <= MAX_CATALOG_WORKBENCH_URL_CHARS) {
      return { href: trimmedHref, customModelOversized: false };
    }
    const fallbackParams = new URLSearchParams();
    copySafeWikiContextParams(fallbackParams, preserveParams);
    const qs = fallbackParams.toString();
    return {
      href: qs ? `/tools?${qs}` : "/tools",
      customModelOversized: true,
      notice: "当前自定义模型 config.json 超过 3,600 字符链接上限，进入工作台后需重新粘贴或导入配置。",
    };
  }

  return { href, customModelOversized: false };
}

function resolveOverlayModelKeyForCatalogModel(m: Model): DeployOverlayModelKey {
  const extended = EXTENDED_MODEL_PRESETS.find((p) => p.id === m.id);
  if (extended) return extended.overlayModelKey;
  if (m.spec.layers.some((l) => l.attention.kind === "linear_kda")) return "custom-kda";
  if (m.spec.layers.some((l) => l.attention.kvLoraRank)) return "custom-mla";
  return m.moe ? "custom-moe" : "custom-dense";
}

/**
 * 为目录 Rank 定位器构建带完整部署透视与选中 Rank 的 3D 硬件舞台链接（`/hardware?...&level=2&rank=...`）。
 */
export function buildCatalogHardwareHref(
  m: Model,
  plan: CatalogPlan,
  rank: number,
  preserveParams?: URLSearchParams,
): string | null {
  const s = plan.inputSummary;
  const totalRanks = Math.max(1, s.tpSize * s.ppSize * s.dpSize * s.pcpSize);
  const clampedRank = Math.max(0, Math.min(Math.trunc(rank), totalRanks - 1));
  const fallbackModel = CARD_TO_3D_HARDWARE_MAP[plan.card.id].hardwareModel;

  if (totalRanks > MAX_DEPLOY_OVERLAY_RANKS || s.tpSize > 64 || s.ppSize > 64 || s.dpSize > 64) {
    return null;
  }

  const modelKey = resolveOverlayModelKeyForCatalogModel(m);
  const isCatalogModel = isBuiltinCatalogModel(m);
  if (!isCatalogModel && buildCatalogWorkbenchHandoff(m, plan, preserveParams, rank).customModelOversized)
    return null;
  const customModelCompact = !isCatalogModel
    ? (m.source.compactConfigJson ??
      (m.raw && typeof m.raw === "object" ? JSON.stringify(extractStructuralHfConfig(m.raw)) : null))
    : null;

  try {
    const primary = plan.pdPlan?.prefillPlan ?? plan;
    const p = primary.inputSummary;
    const d = plan.pdPlan?.decodePlan.inputSummary;
    const preservedBs = parsePositiveInt(preserveParams?.get("bs") ?? null, 16, 1024);
    const preservedHcclBuff = parsePositiveInt(preserveParams?.get("hcclBuff") ?? null, 1, 65_536);
    const preservedGraphMax = parsePositiveInt(preserveParams?.get("graphMax") ?? null, 1, 1_048_576);
    const context = catalogReturnOptions(preserveParams);
    const preservedV2 = context.useV2ModelRunner;
    const rawPolicy = context.pdGatewayPolicy;
    const preservedPolicy: DeployOverlayPdGatewayPolicy | undefined =
      rawPolicy === "round-robin-proxy" || rawPolicy === "motor-kv-aware" ? rawPolicy : undefined;
    const options = {
      modelKey,
      modelDisplayName: m.name,
      calc: {
        ...(isCatalogModel ? { presetId: m.id } : {}),
        weightPrecision: p.weightPrecision,
        kvCacheDtype: p.kvCacheDtype,
        weightNzMode: p.weightNzMode,
        ...deploymentDiagnostics(context.connector, context.blockers),
        allowLongMaxModelLen: p.allowLongMaxModelLen,
        pdGatewayApiReplicas: context.pdGatewayApiReplicas,
        payloadGiBps: context.payloadGiBps,
        weightRevision: context.weightRevision,
        totalDeviceGiB: p.totalDeviceGiB,
        activationDtype: p.activationDtype,
        pcp: p.pcpSize,
        dcp: p.dcpSize,
        dpLocal: p.dpLocalSize,
        enableSharedExpertDp: p.enableSharedExpertDp || d?.enableSharedExpertDp,
        enableEplb: p.enableEplb || d?.enableEplb,
        dynamicEplb: context.dynamicEplb,
        numRedundantExperts: p.numRedundantExperts ?? d?.numRedundantExperts,
        enableMlapo: p.enableMlapo,
        numSpecTokens: d ? undefined : p.numSpecTokens,
        speculativeConfig:
          (d ?? p).numSpecTokens > 0 ? safeSpeculativeConfig((d ?? p).speculativeConfig) : undefined,
        ...(preservedBs !== null ? { blockSize: preservedBs } : {}),
        ...(preservedHcclBuff !== null ? { hcclBuffsizeMiB: preservedHcclBuff } : {}),
        maxModelLen: p.maxModelLen,
        maxNumBatchedTokens: p.maxNumBatchedTokens,
        maxNumSeqs: p.maxNumSeqs,
        cudagraphMode: p.cudagraphMode,
        enforceEager: p.enforceEager,
        ...(preservedGraphMax !== null ? { maxCudagraphCaptureSize: preservedGraphMax } : {}),
        ...(preservedV2 !== undefined ? { useV2ModelRunner: preservedV2 } : {}),
        ...(p.includeVisionEncoder ? { includeVisionEncoder: true } : {}),
        ...(preservedPolicy ? { pdGatewayPolicy: preservedPolicy } : {}),
        version: isAscendTargetVersion(plan.version) ? plan.version : DEFAULT_CATALOG_VERSION,
      },
    };
    const v2 = plan.pdPlan
      ? buildOverlayV2FromPdReport(plan.pdPlan, { ...options, decodeNumSpecTokens: d?.numSpecTokens })
      : buildOverlayV2FromSinglePlan(plan, { ...options, instanceCount: context.instanceCount });
    // The catalog's solved overlay owns the return path. A stale wb.cfg would override it via studio.
    const hardwareContext = new URLSearchParams();
    copySafeWikiContextParams(hardwareContext, preserveParams);
    copyExternalLoad(hardwareContext, preserveParams);
    const rawHref = buildHardwareDeployHrefV2(v2, hardwareContext, customModelCompact);
    const routePath = rawHref.startsWith("#/") ? rawHref.slice(1) : rawHref;
    const idx = routePath.indexOf("?");
    const sp = new URLSearchParams(idx >= 0 ? routePath.slice(idx + 1) : "");
    if (!parseHardwareDeployOverlayAny(sp.get("deploy")) || (!isCatalogModel && !sp.has("customModel")))
      return null;
    sp.set("level", "2");
    sp.set("rank", String(clampedRank));
    if (plan.selectedPool) {
      sp.set("pool", plan.selectedPool);
      sp.set("model", fallbackModel);
    }
    const loc = rankLocation(plan, clampedRank);
    if (loc.node > 0) sp.set("node", String(loc.node));
    return `/hardware?${sp.toString()}`;
  } catch (error) {
    if (error instanceof Error && error.message.includes("exceeds 4096-char budget")) return null;
    throw error;
  }
}
