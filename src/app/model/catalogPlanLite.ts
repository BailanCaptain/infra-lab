import { catalog, DEFAULT_MODEL_ID, getCatalogModel, type Model } from "../../sim/modelspec/catalog";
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
import {
  formatLegacyPresetRedirectNotice,
  resolveLegacyPresetRedirect,
} from "../../sim/modelspec/legacyRedirects";
import type { PoolDeployInput } from "../../sim/modelspec/pdDeployCalculator";
import { KV_CACHE_DTYPES, type KvCacheDtype, WEIGHT_PRECISION_ID_SET } from "../../sim/modelspec/precisions";
import { ascendSupport } from "../../sim/modelspec/support";
import { type AscendTargetVersion, type CudaGraphMode, isAscendTargetVersion } from "../../sim/rules/types";
import {
  formatVersionProvenanceNotice,
  normalizeAscendTargetVersionInput,
} from "../../sim/shared/doctorTraitContract";
import { sanitizeAnchor } from "./experienceFrameLite";

const ALLOWED_CARD_IDS = ASCEND_CALC_CARD_ID_SET;
const ALLOWED_PRECISIONS = WEIGHT_PRECISION_ID_SET;
export const DEFAULT_CATALOG_VERSION: AscendTargetVersion = "v0.34.0";
export const MAX_CUSTOM_CONFIG_BYTES = 1024 * 1024;
export const MAX_CATALOG_WORKBENCH_URL_CHARS = 3600;
export const MAX_CATALOG_WORLD_SIZE = 1024;
const SAFE_WIKI_SLUG_RE = /^[a-z0-9][a-z0-9-_]{0,127}$/i;
const UNSAFE_ANCHOR_RE = /[\r\n\0/\\]/;

export const CARD_TO_FALLBACK_3D_HARDWARE: Record<AscendCalcCardId, string> = {
  "a3-die64g": "atlas-800i-a3",
  "a2-64g": "atlas-800t-a2",
  "a2-32g": "atlas-800t-a2",
  "310p-24g": "atlas-800-3000",
  "950dt-128g": "ascend-950dt",
  "950pr-128g": "ascend-950dt",
};

export interface CatalogDeploySettings {
  readonly cardId: AscendCalcCardId;
  readonly weightPrecision: WeightPrecision;
  readonly kvCacheDtype?: KvCacheDtype;
  readonly weightNzMode: 0 | 1 | 2;
  readonly blockSize?: number | undefined;
  readonly hcclBuffsizeMiB?: number | undefined;
  readonly tpSize: number;
  readonly ppSize: number;
  readonly dpSize: number;
  readonly pcpSize?: number | undefined;
  readonly dcpSize?: number | undefined;
  readonly enableEp: boolean;
  readonly enableSharedExpertDp?: boolean | undefined;
  readonly enableEplb?: boolean | undefined;
  readonly dynamicEplb?: boolean | undefined;
  readonly numRedundantExperts?: number | undefined;
  readonly numSpecTokens?: number | undefined;
  readonly speculativeMethod?: string | undefined;
  readonly cudagraphMode: CudaGraphMode;
  readonly maxCudagraphCaptureSize?: number | undefined;
  readonly useV2ModelRunner?: boolean | undefined;
  readonly maxModelLen: number;
  readonly includeVisionEncoder?: boolean | undefined;
  readonly version: AscendTargetVersion;
}

export interface CatalogWorkbenchHandoff {
  readonly href: string;
  readonly customModelOversized: boolean;
  readonly notice?: string | undefined;
}

export function parsePositiveInt(raw: string | null, min: number, max: number): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}

export function parseBoolParam(raw: string | null): boolean | null {
  const v = raw?.trim().toLowerCase();
  if (v === "1" || v === "true") return true;
  if (v === "0" || v === "false") return false;
  return null;
}

export function copySafeWikiContextParams(target: URLSearchParams, source?: URLSearchParams): void {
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

function toPoolInput(s: CatalogDeploySettings): PoolDeployInput {
  return {
    cardId: s.cardId,
    instanceCount: 1,
    weightPrecision: s.weightPrecision,
    kvCacheDtype: s.kvCacheDtype ?? "auto",
    tpSize: s.tpSize,
    ppSize: s.ppSize,
    dpSize: s.dpSize,
    pcpSize: s.pcpSize ?? 1,
    dcpSize: s.dcpSize ?? 1,
    enableEp: s.enableEp,
    ...(s.enableSharedExpertDp !== undefined ? { enableSharedExpertDp: s.enableSharedExpertDp } : {}),
    ...(s.enableEplb !== undefined ? { enableEplb: s.enableEplb } : {}),
    ...(s.dynamicEplb !== undefined ? { dynamicEplb: s.dynamicEplb } : {}),
    ...(s.numRedundantExperts !== undefined ? { numRedundantExperts: s.numRedundantExperts } : {}),
    ...(s.numSpecTokens !== undefined ? { numSpecTokens: s.numSpecTokens } : {}),
    ...(s.speculativeMethod ? { speculativeConfig: { method: s.speculativeMethod } } : {}),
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
    kvCacheDtype: s.kvCacheDtype ?? "auto",
    weightNzMode: s.weightNzMode,
    ...(s.blockSize !== undefined ? { blockSize: s.blockSize } : {}),
    ...(s.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: s.hcclBuffsizeMiB } : {}),
    tpSize: s.tpSize,
    ppSize: s.ppSize,
    dpSize: s.dpSize,
    pcpSize: s.pcpSize ?? 1,
    dcpSize: s.dcpSize ?? 1,
    enableEp: s.enableEp,
    ...(s.enableSharedExpertDp !== undefined ? { enableSharedExpertDp: s.enableSharedExpertDp } : {}),
    ...(s.enableEplb !== undefined ? { enableEplb: s.enableEplb } : {}),
    ...(s.dynamicEplb !== undefined ? { dynamicEplb: s.dynamicEplb } : {}),
    ...(s.numRedundantExperts !== undefined ? { numRedundantExperts: s.numRedundantExperts } : {}),
    ...(s.numSpecTokens !== undefined ? { numSpecTokens: s.numSpecTokens } : {}),
    ...(s.speculativeMethod ? { speculativeConfig: { method: s.speculativeMethod } } : {}),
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
    version: DEFAULT_CATALOG_VERSION,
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

export function resolveCatalogVersionNotice(params: URLSearchParams): string | null {
  const rawVersionRaw = params.get("version")?.trim();
  if (!rawVersionRaw) return null;
  const rawVersion = rawVersionRaw.replace(/^releases\//i, "");
  const normalized = normalizeAscendTargetVersionInput(rawVersion, { source: "url" });
  if (!normalized.ok) return null;
  return formatVersionProvenanceNotice({
    requestedVersion: rawVersionRaw,
    effectiveVersion: normalized.effectiveVersion,
    versionSource: normalized.versionSource,
    wasLegacyRedirect: normalized.wasLegacyRedirect,
  });
}

export function resolveCatalogDeployPlan(m: Model, params: URLSearchParams): DeployPlanReport {
  const starter = starterCatalogSettings(m);
  const rawCard = params.get("card")?.trim() as AscendCalcCardId | undefined;
  const kv = KV_CACHE_DTYPES.find((v) => v === params.get("kv"));
  const rawPrecision = params.get("precision")?.trim() as WeightPrecision | undefined;
  const rawVersionRaw = params.get("version")?.trim();
  const rawVersion = rawVersionRaw ? rawVersionRaw.replace(/^releases\//i, "") : undefined;
  const normalizedVersion = rawVersion
    ? normalizeAscendTargetVersionInput(rawVersion, { source: "url" })
    : null;
  const maxLen = parsePositiveInt(params.get("maxLen"), 32, 1_048_576);
  const rawNz = parsePositiveInt(params.get("nz"), 0, 2);
  const bs = parsePositiveInt(params.get("bs"), 16, 1024);
  const hcclBuff = parsePositiveInt(params.get("hcclBuff"), 1, 65_536);
  const graphMax = parsePositiveInt(params.get("graphMax"), 1, 1_048_576);
  const v2 = parseBoolParam(params.get("v2"));
  const tp = parsePositiveInt(params.get("tp"), 1, 64);
  const pp = parsePositiveInt(params.get("pp"), 1, 64);
  const dp = parsePositiveInt(params.get("dp"), 1, 64);
  const pcp = parsePositiveInt(params.get("pcp"), 1, 64);
  const dcp = parsePositiveInt(params.get("dcp"), 1, 64);
  const ep = parseBoolParam(params.get("ep"));
  const sharedExpertDp = parseBoolParam(params.get("sharedExpertDp") ?? params.get("sharedEpDp"));
  const eplb = parseBoolParam(params.get("eplb"));
  const dynamicEplb = parseBoolParam(params.get("dynamic"));
  const redundantExperts = parsePositiveInt(
    params.get("redundantExperts") ?? params.get("eplbRedundant"),
    0,
    4096,
  );
  const specTokens = parsePositiveInt(params.get("specTokens"), 0, 64);
  const rawSpecMethod = params.get("specMethod")?.trim();
  const specMethod = rawSpecMethod && /^[a-z0-9_-]{1,32}$/i.test(rawSpecMethod) ? rawSpecMethod : undefined;
  const vit = parseBoolParam(params.get("vit"));

  const candTp = tp ?? starter.tpSize;
  const candPp = pp ?? starter.ppSize;
  const candDp = dp ?? starter.dpSize;
  const candPcp = pcp ?? starter.pcpSize ?? 1;
  const candWorld = candTp * candPp * candDp * candPcp;
  const withinWorldCap =
    Number.isSafeInteger(candWorld) && candWorld >= 1 && candWorld <= MAX_CATALOG_WORLD_SIZE;

  const settings: CatalogDeploySettings = {
    ...starter,
    ...(kv ? { kvCacheDtype: kv } : {}),
    ...(rawCard && ALLOWED_CARD_IDS.has(rawCard) ? { cardId: rawCard } : {}),
    ...(rawPrecision && ALLOWED_PRECISIONS.has(rawPrecision) ? { weightPrecision: rawPrecision } : {}),
    ...(normalizedVersion?.ok ? { version: normalizedVersion.effectiveVersion } : {}),
    ...(rawNz !== null ? { weightNzMode: rawNz as 0 | 1 | 2 } : {}),
    ...(bs !== null ? { blockSize: bs } : {}),
    ...(hcclBuff !== null ? { hcclBuffsizeMiB: hcclBuff } : {}),
    ...(graphMax !== null ? { maxCudagraphCaptureSize: graphMax } : {}),
    ...(v2 !== null ? { useV2ModelRunner: v2 } : {}),
    ...(withinWorldCap && tp !== null ? { tpSize: tp } : {}),
    ...(withinWorldCap && pp !== null ? { ppSize: pp } : {}),
    ...(withinWorldCap && dp !== null ? { dpSize: dp } : {}),
    ...(withinWorldCap && pcp !== null ? { pcpSize: pcp } : {}),
    ...(dcp !== null ? { dcpSize: dcp } : {}),
    ...(ep !== null ? { enableEp: ep } : {}),
    ...(sharedExpertDp !== null ? { enableSharedExpertDp: sharedExpertDp } : {}),
    ...(eplb !== null ? { enableEplb: eplb } : {}),
    ...(dynamicEplb !== null ? { dynamicEplb } : {}),
    ...(redundantExperts !== null ? { numRedundantExperts: redundantExperts } : {}),
    ...(specTokens !== null ? { numSpecTokens: specTokens } : {}),
    ...(specMethod ? { speculativeMethod: specMethod } : {}),
    ...(maxLen !== null ? { maxModelLen: maxLen } : {}),
    ...(vit !== null ? { includeVisionEncoder: vit } : {}),
  };
  return evaluateDeployPlan(toDeployInput(m, settings));
}

export function resolveBuiltinCatalogModelFromParams(params: URLSearchParams): {
  model: Model;
  error: string;
} {
  const rawId = params.get("id")?.trim() || params.get("preset")?.trim() || DEFAULT_MODEL_ID;
  const redirect = resolveLegacyPresetRedirect(rawId, "catalog");
  const canonicalId =
    rawId === "qwen"
      ? DEFAULT_MODEL_ID
      : rawId === "deepseek"
        ? "deepseek-v3.2"
        : rawId === "glm"
          ? "glm-5-3-flash"
          : (redirect?.targetId ?? rawId);
  const rawVersionRaw = params.get("version")?.trim();
  const rawVersion = rawVersionRaw ? rawVersionRaw.replace(/^releases\//i, "") : undefined;
  const verNorm = rawVersion ? normalizeAscendTargetVersionInput(rawVersion, { source: "url" }) : null;
  const versionNotice =
    verNorm?.ok && verNorm.wasLegacyRedirect
      ? `URL 指定的历史版本 ${rawVersionRaw} 已自动归一至当前基线 ${verNorm.effectiveVersion}。`
      : "";
  const found = getCatalogModel(canonicalId);
  if (found) {
    const modelNotice = redirect ? formatLegacyPresetRedirectNotice(redirect) : "";
    return {
      model: found,
      error: [modelNotice, versionNotice].filter(Boolean).join(" "),
    };
  }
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

export function appendCatalogWorkbenchPlanParams(
  next: URLSearchParams,
  plan: DeployPlanReport,
  preserveParams?: URLSearchParams,
  rank?: number,
): void {
  const s = plan.inputSummary;
  next.set("card", plan.card.id);
  next.set("precision", s.weightPrecision);
  if (s.kvCacheDtype !== "auto") next.set("kv", s.kvCacheDtype);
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
  const preservedU = preserveParams?.get("u")?.trim();
  if (preservedU && /^\d+(?:\.\d+)?$/.test(preservedU)) {
    const numU = Number(preservedU);
    if (Number.isFinite(numU) && numU >= 0.1 && numU <= 1.0) next.set("u", preservedU);
  }
  const preservedHbm = preserveParams?.get("hbm")?.trim();
  if (preservedHbm && /^\d+(?:\.\d+)?$/.test(preservedHbm)) {
    const numHbm = Number(preservedHbm);
    if (Number.isFinite(numHbm) && numHbm > 0 && numHbm <= 1024) next.set("hbm", preservedHbm);
  }
  const preservedPcp = parsePositiveInt(preserveParams?.get("pcp") ?? null, 1, 64);
  if (preservedPcp !== null && preservedPcp > 1) next.set("pcp", String(preservedPcp));
  const preservedDcp = parsePositiveInt(preserveParams?.get("dcp") ?? null, 1, 64);
  if (preservedDcp !== null && preservedDcp > 1) next.set("dcp", String(preservedDcp));
  const preservedDpLocal = parsePositiveInt(preserveParams?.get("dpLocal") ?? null, 1, 64);
  if (preservedDpLocal !== null) next.set("dpLocal", String(preservedDpLocal));
  const preservedBatchTokens = parsePositiveInt(preserveParams?.get("batchTokens") ?? null, 1, 1_048_576);
  if (preservedBatchTokens !== null) next.set("batchTokens", String(preservedBatchTokens));
  const preservedMaxSeqs = parsePositiveInt(preserveParams?.get("maxSeqs") ?? null, 1, 65_536);
  if (preservedMaxSeqs !== null) next.set("maxSeqs", String(preservedMaxSeqs));
  const preservedSpecTokens = parsePositiveInt(preserveParams?.get("specTokens") ?? null, 0, 64);
  if (preservedSpecTokens !== null && preservedSpecTokens > 0) {
    next.set("specTokens", String(preservedSpecTokens));
  }
  const preservedSpecMethod = preserveParams?.get("specMethod")?.trim();
  if (preservedSpecMethod && /^[a-z0-9_-]{1,32}$/i.test(preservedSpecMethod)) {
    next.set("specMethod", preservedSpecMethod);
  }
  const preservedEager = parseBoolParam(preserveParams?.get("eager") ?? null);
  if (preservedEager !== null && !next.has("eager")) next.set("eager", preservedEager ? "1" : "0");
  const preservedSharedEpDp = parseBoolParam(
    preserveParams?.get("sharedExpertDp") ?? preserveParams?.get("sharedEpDp") ?? null,
  );
  if (preservedSharedEpDp) next.set("sharedExpertDp", "1");
  const preservedEplb = parseBoolParam(preserveParams?.get("eplb") ?? null);
  if (preservedEplb) next.set("eplb", "1");
  const preservedDynamic = parseBoolParam(preserveParams?.get("dynamic") ?? null);
  if (preservedDynamic) next.set("dynamic", "1");
  const preservedRedundant = parsePositiveInt(
    preserveParams?.get("redundantExperts") ?? preserveParams?.get("eplbRedundant") ?? null,
    1,
    4096,
  );
  if (preservedRedundant !== null) next.set("redundantExperts", String(preservedRedundant));
  const preservedMlapo = parseBoolParam(preserveParams?.get("mlapo") ?? null);
  if (preservedMlapo !== null) next.set("mlapo", preservedMlapo ? "1" : "0");
  const preservedTopo = preserveParams?.get("topology")?.trim().toLowerCase();
  if (preservedTopo === "pd") {
    next.set("topology", "pd");
    const preservedPCount = parsePositiveInt(preserveParams?.get("pCount") ?? null, 1, 256);
    if (preservedPCount !== null) next.set("pCount", String(preservedPCount));
    const preservedDCount = parsePositiveInt(preserveParams?.get("dCount") ?? null, 1, 256);
    if (preservedDCount !== null) next.set("dCount", String(preservedDCount));
    const preservedConn = preserveParams?.get("connector")?.trim();
    if (preservedConn && /^[A-Za-z0-9._-]{1,64}$/.test(preservedConn)) next.set("connector", preservedConn);
    const preservedApiRep = parsePositiveInt(preserveParams?.get("pdGatewayApiReplicas") ?? null, 1, 256);
    if (preservedApiRep !== null) next.set("pdGatewayApiReplicas", String(preservedApiRep));
    const preservedBw = preserveParams?.get("payloadGiBps")?.trim();
    if (preservedBw && /^\d+(?:\.\d+)?$/.test(preservedBw)) {
      const numBw = Number(preservedBw);
      if (Number.isFinite(numBw) && numBw > 0 && numBw <= 4096) next.set("payloadGiBps", preservedBw);
    }
    if (preserveParams) {
      for (const [k, v] of preserveParams.entries()) {
        if (k.startsWith("d.") && v.trim() !== "" && /^[A-Za-z0-9._-]{1,64}$/.test(v.trim())) {
          next.set(k, v.trim());
        }
      }
    }
  }
  const preservedBlockers = preserveParams?.get("wb.blockers")?.trim();
  if (preservedBlockers && preservedBlockers.length <= 2200) {
    try {
      const parsedBlockers: unknown = JSON.parse(preservedBlockers);
      if (
        Array.isArray(parsedBlockers) &&
        parsedBlockers.length > 0 &&
        parsedBlockers.every((item) => typeof item === "string" && item.trim().length > 0)
      ) {
        next.set("wb.blockers", JSON.stringify(parsedBlockers.slice(0, 8)));
      }
    } catch {
      next.set("wb.blockers", JSON.stringify(["来自工作台的导出阻断条件未能完整还原，已阻止生成部署包"]));
    }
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
}

export function buildBuiltinCatalogWorkbenchHandoff(
  m: Model,
  plan: DeployPlanReport,
  preserveParams?: URLSearchParams,
  rank?: number,
): CatalogWorkbenchHandoff {
  const next = new URLSearchParams();
  next.set("preset", m.id);
  appendCatalogWorkbenchPlanParams(next, plan, preserveParams, rank);
  return { href: `/tools?${next.toString()}`, customModelOversized: false };
}

export function buildCatalogHardwareFallbackHref(plan: DeployPlanReport, rank: number): string {
  const s = plan.inputSummary;
  const totalRanks = Math.max(1, s.tpSize * s.ppSize * s.dpSize * s.pcpSize);
  const clampedRank = Math.max(0, Math.min(Math.trunc(rank), totalRanks - 1));
  const hwModel = CARD_TO_FALLBACK_3D_HARDWARE[plan.card.id] ?? "atlas-800i-a3";
  return `/hardware?vendor=ascend&model=${hwModel}&level=2&rank=${clampedRank}`;
}
