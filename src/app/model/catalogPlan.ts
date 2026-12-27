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
import {
  appendCatalogWorkbenchPlanParams,
  buildBuiltinCatalogWorkbenchHandoff,
  type CatalogDeploySettings,
  type CatalogWorkbenchHandoff,
  copySafeWikiContextParams,
  DEFAULT_CATALOG_VERSION,
  MAX_CATALOG_WORKBENCH_URL_CHARS,
  MAX_CUSTOM_CONFIG_BYTES,
  parseBoolParam,
  parsePositiveInt,
  resolveBuiltinCatalogModelFromParams,
  resolveCatalogDeployPlan,
  starterCatalogSettings,
} from "./catalogPlanLite";
import {
  buildHardwareDeployHrefV2,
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

export function resolveCatalogModelFromParams(params: URLSearchParams): {
  model: Model;
  error: string;
} {
  const customRaw = params.get("customModel")?.trim();
  if (customRaw) {
    try {
      return {
        model: importCustomCatalogModel(customRaw, params.get("name") ?? undefined),
        error: "",
      };
    } catch (err) {
      const fallback = getCatalogModel(DEFAULT_MODEL_ID) ?? catalog[0]!;
      return {
        model: fallback,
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
  const isCatalogModel = catalog.some((c) => c.id === m.id);
  if (isCatalogModel) {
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
  plan: DeployPlanReport,
  rank: number,
  preserveParams?: URLSearchParams,
): string {
  const s = plan.inputSummary;
  const totalRanks = Math.max(1, s.tpSize * s.ppSize * s.dpSize * s.pcpSize);
  const clampedRank = Math.max(0, Math.min(Math.trunc(rank), totalRanks - 1));
  const fallbackModel = CARD_TO_3D_HARDWARE_MAP[plan.card.id].hardwareModel;
  const fallback = `/hardware?vendor=ascend&model=${fallbackModel}&level=2&rank=${clampedRank}`;

  if (totalRanks > MAX_DEPLOY_OVERLAY_RANKS || s.tpSize > 64 || s.ppSize > 64 || s.dpSize > 64) {
    return fallback;
  }

  const modelKey = resolveOverlayModelKeyForCatalogModel(m);
  const customModelCompact = modelKey.startsWith("custom-")
    ? (m.source.compactConfigJson ??
      (m.raw && typeof m.raw === "object" ? JSON.stringify(extractStructuralHfConfig(m.raw)) : null))
    : null;

  try {
    const isCatalogModel = catalog.some((c) => c.id === m.id);
    const preservedBs = parsePositiveInt(preserveParams?.get("bs") ?? null, 16, 1024);
    const preservedHcclBuff = parsePositiveInt(preserveParams?.get("hcclBuff") ?? null, 1, 65_536);
    const preservedGraphMax = parsePositiveInt(preserveParams?.get("graphMax") ?? null, 1, 1_048_576);
    const preservedV2 = parseBoolParam(preserveParams?.get("v2") ?? null);
    const rawPolicy = preserveParams?.get("pdGatewayPolicy")?.trim();
    const preservedPolicy: DeployOverlayPdGatewayPolicy | undefined =
      rawPolicy === "round-robin-proxy" || rawPolicy === "motor-kv-aware" ? rawPolicy : undefined;
    const v2 = buildOverlayV2FromSinglePlan(plan, {
      modelKey,
      modelDisplayName: m.name,
      calc: {
        ...(isCatalogModel ? { presetId: m.id } : {}),
        weightPrecision: s.weightPrecision,
        kvCacheDtype: s.kvCacheDtype,
        weightNzMode: s.weightNzMode,
        ...(preservedBs !== null ? { blockSize: preservedBs } : {}),
        ...(preservedHcclBuff !== null ? { hcclBuffsizeMiB: preservedHcclBuff } : {}),
        maxModelLen: s.maxModelLen,
        maxNumBatchedTokens: s.maxNumBatchedTokens,
        maxNumSeqs: s.maxNumSeqs,
        cudagraphMode: s.cudagraphMode,
        ...(preservedGraphMax !== null ? { maxCudagraphCaptureSize: preservedGraphMax } : {}),
        ...(preservedV2 !== null ? { useV2ModelRunner: preservedV2 } : {}),
        ...(s.includeVisionEncoder ? { includeVisionEncoder: true } : {}),
        ...(preservedPolicy ? { pdGatewayPolicy: preservedPolicy } : {}),
        version: isAscendTargetVersion(plan.version) ? plan.version : DEFAULT_CATALOG_VERSION,
      },
    });
    const rawHref = buildHardwareDeployHrefV2(v2, preserveParams, customModelCompact);
    const routePath = rawHref.startsWith("#/") ? rawHref.slice(1) : rawHref;
    const idx = routePath.indexOf("?");
    const sp = new URLSearchParams(idx >= 0 ? routePath.slice(idx + 1) : "");
    if (!parseHardwareDeployOverlayAny(sp.get("deploy"))) return fallback;
    sp.set("level", "2");
    sp.set("rank", String(clampedRank));
    const loc = rankLocation(plan, clampedRank);
    if (loc.node > 0) sp.set("node", String(loc.node));
    return `/hardware?${sp.toString()}`;
  } catch {
    return fallback;
  }
}
