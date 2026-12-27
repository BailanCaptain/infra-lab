import {
  catalog,
  DEFAULT_MODEL_ID,
  describeModel,
  getCatalogModel,
  type Model,
} from "../../sim/modelspec/catalog";
import {
  type DeployPlanInput,
  type DeployPlanReport,
  evaluateDeployFit,
  evaluateDeployPlan,
  type WeightPrecision,
} from "../../sim/modelspec/deployCalculator";
import {
  ASCEND_CALC_CARD_ID_SET,
  type AscendCalcCardId,
  getCardMaxRanksPerNode,
} from "../../sim/modelspec/deployCards";
import { EXTENDED_MODEL_PRESETS, resolveModelFromHfConfigJson } from "../../sim/modelspec/modelResolution";
import { extractStructuralHfConfig } from "../../sim/modelspec/parseHfConfig";
import type { PoolDeployInput } from "../../sim/modelspec/pdDeployCalculator";
import { rankLocation } from "../../sim/modelspec/placement";
import { WEIGHT_PRECISION_ID_SET } from "../../sim/modelspec/precisions";
import { ascendSupport } from "../../sim/modelspec/support";
import { type AscendTargetVersion, type CudaGraphMode, isAscendTargetVersion } from "../../sim/rules/types";
import {
  buildHardwareDeployHrefV2,
  buildOverlayV2FromSinglePlan,
  CARD_TO_3D_HARDWARE_MAP,
  type DeployOverlayModelKey,
  type DeployOverlayPdGatewayPolicy,
  MAX_DEPLOY_OVERLAY_RANKS,
  parseHardwareDeployOverlayAny,
  sanitizeCompactCustomModelParam,
} from "./hardwareDeployOverlay";
import { sanitizeAnchor } from "./qwen-frame";

const ALLOWED_CARD_IDS = ASCEND_CALC_CARD_ID_SET;
const ALLOWED_PRECISIONS = WEIGHT_PRECISION_ID_SET;
const DEFAULT_VERSION: AscendTargetVersion = "v0.34.0";
export const MAX_CUSTOM_CONFIG_BYTES = 1024 * 1024;
export const MAX_CATALOG_WORKBENCH_URL_CHARS = 3600;
const SAFE_WIKI_SLUG_RE = /^[a-z0-9][a-z0-9-_]{0,127}$/i;
const UNSAFE_ANCHOR_RE = /[\r\n\0/\\]/;

export interface CatalogDeploySettings {
  readonly cardId: AscendCalcCardId;
  readonly weightPrecision: WeightPrecision;
  readonly weightNzMode: 0 | 1 | 2;
  readonly blockSize?: number | undefined;
  readonly hcclBuffsizeMiB?: number | undefined;
  readonly tpSize: number;
  readonly ppSize: number;
  readonly dpSize: number;
  readonly enableEp: boolean;
  readonly cudagraphMode: CudaGraphMode;
  readonly maxCudagraphCaptureSize?: number | undefined;
  readonly useV2ModelRunner?: boolean | undefined;
  readonly maxModelLen: number;
  readonly includeVisionEncoder?: boolean | undefined;
  readonly version: AscendTargetVersion;
}

function parsePositiveInt(raw: string | null, min: number, max: number): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}

function parseBoolParam(raw: string | null): boolean | null {
  const v = raw?.trim().toLowerCase();
  if (v === "1" || v === "true") return true;
  if (v === "0" || v === "false") return false;
  return null;
}

function toPoolInput(s: CatalogDeploySettings): PoolDeployInput {
  return {
    cardId: s.cardId,
    instanceCount: 1,
    weightPrecision: s.weightPrecision,
    kvCacheDtype: "auto",
    tpSize: s.tpSize,
    ppSize: s.ppSize,
    dpSize: s.dpSize,
    pcpSize: 1,
    dcpSize: 1,
    enableEp: s.enableEp,
    gpuMemoryUtilization: 0.9,
    maxModelLen: s.maxModelLen,
    maxNumBatchedTokens: 8192,
    maxNumSeqs: 64,
    cudagraphMode: s.cudagraphMode,
    enforceEager: s.cudagraphMode === "NONE",
  };
}

function toDeployInput(m: Model, s: CatalogDeploySettings): DeployPlanInput {
  const matchQuant =
    Boolean(m.source.quantPrecisionMap) && m.source.quantHint?.suggestedPrecision === s.weightPrecision;
  return {
    model: m.spec,
    cliModelName: "MODEL_PATH",
    isCustomConfigJson: m.source.tier !== "preset",
    quantPrecisionMap: matchQuant ? m.source.quantPrecisionMap : undefined,
    cardId: s.cardId,
    weightPrecision: s.weightPrecision,
    kvCacheDtype: "auto",
    weightNzMode: s.weightNzMode,
    ...(s.blockSize !== undefined ? { blockSize: s.blockSize } : {}),
    ...(s.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: s.hcclBuffsizeMiB } : {}),
    tpSize: s.tpSize,
    ppSize: s.ppSize,
    dpSize: s.dpSize,
    pcpSize: 1,
    dcpSize: 1,
    enableEp: s.enableEp,
    gpuMemoryUtilization: 0.9,
    maxModelLen: s.maxModelLen,
    maxNumBatchedTokens: 8192,
    maxNumSeqs: 64,
    cudagraphMode: s.cudagraphMode,
    ...(s.maxCudagraphCaptureSize !== undefined
      ? { maxCudagraphCaptureSize: s.maxCudagraphCaptureSize }
      : {}),
    ...(s.useV2ModelRunner !== undefined ? { useV2ModelRunner: s.useV2ModelRunner } : {}),
    ...(s.includeVisionEncoder !== undefined ? { includeVisionEncoder: s.includeVisionEncoder } : {}),
    version: s.version,
  };
}

export function starterCatalogSettings(m: Model): CatalogDeploySettings {
  const isDefaultQwen = m.id === DEFAULT_MODEL_ID;
  const isV41 = Boolean(m.spec.layers[0]?.attention.v41);
  const large = m.backbone > 150e9;
  let weightPrecision: WeightPrecision =
    m.source.quantHint?.suggestedPrecision ??
    (isDefaultQwen || isV41 ? "w4a8" : large ? "w8a8_dynamic" : "bf16");
  let cudagraphMode: CudaGraphMode = "PIECEWISE";
  const base: CatalogDeploySettings = {
    cardId: "a3-die64g",
    weightPrecision,
    weightNzMode: 1,
    tpSize: isDefaultQwen || isV41 ? 4 : large ? 16 : m.backbone > 60e9 ? 4 : m.backbone > 20e9 ? 2 : 1,
    ppSize: 1,
    dpSize: isV41 ? 4 : isDefaultQwen ? 2 : 1,
    enableEp: m.moe,
    cudagraphMode,
    maxModelLen: Math.min(16384, m.spec.maxPosition),
    version: DEFAULT_VERSION,
  };

  const support = ascendSupport(m, base.version, toPoolInput(base), false);
  const modes = support.matching.filter((x) => x.sameCheckpoint).map((x) => x.precision);
  if (!m.source.quantHint && !modes.includes(support.mode)) {
    if (modes.includes("W8A8") && m.backbone >= 100e9) weightPrecision = "w8a8_dynamic";
    else if (modes.includes("W4A8") && m.backbone >= 100e9) weightPrecision = "w4a8";
  }
  if (support.features.some((f) => f.key === cudagraphMode && f.state === "no")) {
    cudagraphMode = "FULL_DECODE_ONLY";
    const nextSupport = ascendSupport(
      m,
      base.version,
      toPoolInput({ ...base, weightPrecision, cudagraphMode }),
      false,
    );
    if (nextSupport.features.some((f) => f.key === cudagraphMode && f.state === "no")) {
      cudagraphMode = "NONE";
    }
  }

  const adjustedBase: CatalogDeploySettings = { ...base, weightPrecision, cudagraphMode };
  const make = (tpSize: number, dpSize: number, ppSize: number): CatalogDeploySettings => ({
    ...adjustedBase,
    tpSize,
    dpSize,
    ppSize,
    enableEp: m.moe && tpSize * dpSize > 1,
  });
  const eligible = (s: CatalogDeploySettings) => {
    if (ascendSupport(m, s.version, toPoolInput(s), false).unsupported) return false;
    const fit = evaluateDeployFit(toDeployInput(m, s));
    return fit.verdict !== "blocked" && fit.oomStatus === "fits" && fit.headroomStatus !== "overflow";
  };

  const first = make(adjustedBase.tpSize, adjustedBase.dpSize, adjustedBase.ppSize);
  if (eligible(first)) return first;

  const perNode = getCardMaxRanksPerNode(adjustedBase.cardId);
  const useDp = m.moe || Boolean(m.spec.engram?.dpSharedMemory);
  const full = m.spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention;
  const tpOptions = [16, 8, 4, 2, 1].filter((tp) => tp <= perNode && (!full || full.numHeads % tp === 0));
  for (let world = 1; world <= 128; world *= 2) {
    for (const pp of [1, 2, 4, 8]) {
      if (pp > world || pp > m.spec.numLayers) continue;
      for (const tp of tpOptions) {
        const dp = world / (pp * tp);
        if (!Number.isInteger(dp) || (!useDp && dp !== 1) || dp > 16) continue;
        if (tp === adjustedBase.tpSize && dp === adjustedBase.dpSize && pp === adjustedBase.ppSize) continue;
        const candidate = make(tp, dp, pp);
        if (eligible(candidate)) return candidate;
      }
    }
  }
  return first;
}

export function resolveCatalogDeployPlan(m: Model, params: URLSearchParams): DeployPlanReport {
  const starter = starterCatalogSettings(m);
  const rawCard = params.get("card")?.trim() as AscendCalcCardId | undefined;
  const rawPrecision = params.get("precision")?.trim() as WeightPrecision | undefined;
  const rawVersion = params.get("version")?.trim();
  const rawNz = parsePositiveInt(params.get("nz"), 0, 2);
  const bs = parsePositiveInt(params.get("bs"), 16, 1024);
  const hcclBuff = parsePositiveInt(params.get("hcclBuff"), 1, 65_536);
  const graphMax = parsePositiveInt(params.get("graphMax"), 1, 1_048_576);
  const v2 = parseBoolParam(params.get("v2"));
  const tp = parsePositiveInt(params.get("tp"), 1, 64);
  const pp = parsePositiveInt(params.get("pp"), 1, 64);
  const dp = parsePositiveInt(params.get("dp"), 1, 64);
  const ep = parseBoolParam(params.get("ep"));
  const vit = parseBoolParam(params.get("vit"));
  const settings: CatalogDeploySettings = {
    ...starter,
    ...(rawCard && ALLOWED_CARD_IDS.has(rawCard) ? { cardId: rawCard } : {}),
    ...(rawPrecision && ALLOWED_PRECISIONS.has(rawPrecision) ? { weightPrecision: rawPrecision } : {}),
    ...(rawVersion && isAscendTargetVersion(rawVersion) ? { version: rawVersion } : {}),
    ...(rawNz !== null ? { weightNzMode: rawNz as 0 | 1 | 2 } : {}),
    ...(bs !== null ? { blockSize: bs } : {}),
    ...(hcclBuff !== null ? { hcclBuffsizeMiB: hcclBuff } : {}),
    ...(graphMax !== null ? { maxCudagraphCaptureSize: graphMax } : {}),
    ...(v2 !== null ? { useV2ModelRunner: v2 } : {}),
    ...(tp !== null ? { tpSize: tp } : {}),
    ...(pp !== null ? { ppSize: pp } : {}),
    ...(dp !== null ? { dpSize: dp } : {}),
    ...(ep !== null ? { enableEp: ep } : {}),
    ...(vit !== null ? { includeVisionEncoder: vit } : {}),
  };
  return evaluateDeployPlan(toDeployInput(m, settings));
}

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
  const rawId = params.get("id")?.trim() || params.get("preset")?.trim() || DEFAULT_MODEL_ID;
  const canonicalId =
    rawId === "qwen"
      ? DEFAULT_MODEL_ID
      : rawId === "deepseek"
        ? "deepseek-v3.2"
        : rawId === "glm"
          ? "glm-5-3-flash"
          : rawId;
  const found = getCatalogModel(canonicalId);
  if (found) return { model: found, error: "" };
  const fallback = getCatalogModel(DEFAULT_MODEL_ID) ?? catalog[0]!;
  if (rawId.startsWith("local-")) {
    return {
      model: fallback,
      error: `该链接引用了仅存于原会话的本地导入模型（${rawId}），请重新导入 config.json；当前暂显示默认模型 ${fallback.name}。`,
    };
  }
  return {
    model: fallback,
    error: `未在模型目录中找到「${rawId}」，已切换到默认模型 ${fallback.name}。`,
  };
}

function copySafeWikiContextParams(target: URLSearchParams, source?: URLSearchParams): void {
  if (!source) return;
  const fromPage = source.get("fromPage")?.trim();
  if (fromPage && SAFE_WIKI_SLUG_RE.test(fromPage)) {
    target.set("fromPage", fromPage);
  }
  const fromAnchor = sanitizeAnchor(source.get("fromAnchor"));
  if (fromAnchor && !UNSAFE_ANCHOR_RE.test(fromAnchor)) {
    target.set("fromAnchor", fromAnchor);
  }
}

export interface CatalogWorkbenchHandoff {
  readonly href: string;
  readonly customModelOversized: boolean;
  readonly notice?: string | undefined;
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
  const next = new URLSearchParams();
  const s = plan.inputSummary;

  if (isCatalogModel) {
    next.set("preset", m.id);
  } else {
    const rawCompact =
      m.source.compactConfigJson ??
      (m.raw && typeof m.raw === "object" ? JSON.stringify(extractStructuralHfConfig(m.raw)) : null);
    const safeCustom = sanitizeCompactCustomModelParam(rawCompact);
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
  }

  next.set("card", plan.card.id);
  next.set("precision", s.weightPrecision);
  if (s.weightNzMode !== 1) next.set("nz", String(s.weightNzMode));
  const preservedBs = parsePositiveInt(preserveParams?.get("bs") ?? null, 16, 1024);
  if (preservedBs !== null) next.set("bs", String(preservedBs));
  const preservedHcclBuff = parsePositiveInt(preserveParams?.get("hcclBuff") ?? null, 1, 65_536);
  if (preservedHcclBuff !== null) next.set("hcclBuff", String(preservedHcclBuff));
  next.set("tp", String(s.tpSize));
  next.set("pp", String(s.ppSize));
  next.set("dp", String(s.dpSize));
  next.set("ep", s.enableEp ? "1" : "0");
  next.set("maxLen", String(s.maxModelLen));
  if (s.cudagraphMode) {
    next.set("cudagraph", s.cudagraphMode);
    if (s.cudagraphMode === "NONE") next.set("eager", "1");
  }
  const preservedGraphMax = parsePositiveInt(preserveParams?.get("graphMax") ?? null, 1, 1_048_576);
  if (preservedGraphMax !== null) next.set("graphMax", String(preservedGraphMax));
  const preservedV2 = parseBoolParam(preserveParams?.get("v2") ?? null);
  if (preservedV2 !== null) next.set("v2", preservedV2 ? "1" : "0");
  const preservedPolicy = preserveParams?.get("pdGatewayPolicy")?.trim();
  if (preservedPolicy === "round-robin-proxy" || preservedPolicy === "motor-kv-aware") {
    next.set("pdGatewayPolicy", preservedPolicy);
  }
  if (isAscendTargetVersion(plan.version)) {
    next.set("version", plan.version);
  }
  if (s.includeVisionEncoder) {
    next.set("vit", "1");
  }
  if (typeof rank === "number" && Number.isSafeInteger(rank) && rank > 0) {
    next.set("rank", String(rank));
  }
  copySafeWikiContextParams(next, preserveParams);

  const href = `/tools?${next.toString()}`;
  if (!isCatalogModel && href.length > MAX_CATALOG_WORKBENCH_URL_CHARS) {
    // Try omitting optional display name before falling back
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
        ...(preservedPolicy ? { pdGatewayPolicy: preservedPolicy } : {}),
        version: isAscendTargetVersion(plan.version) ? plan.version : DEFAULT_VERSION,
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
