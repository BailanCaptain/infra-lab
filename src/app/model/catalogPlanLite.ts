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
  validDeviceTotal,
} from "../../sim/modelspec/deployCards";
import {
  formatLegacyPresetRedirectNotice,
  resolveLegacyPresetRedirect,
} from "../../sim/modelspec/legacyRedirects";
import { bindCheckpoint, ensureModelslimLoaded, isModelslimLoaded } from "../../sim/modelspec/modelslim";
import { evaluatePdDeployPlan, type PoolDeployInput } from "../../sim/modelspec/pdDeployCalculator";
import { KV_CACHE_DTYPES, WEIGHT_PRECISION_ID_SET } from "../../sim/modelspec/precisions";
import { ascendSupport } from "../../sim/modelspec/support";
import {
  GLM52_CHALLENGE_ID,
  GLM52_CHALLENGE_SOURCE_META,
  GLM52_MODEL_SPEC,
  GLM52_QUANT_HINT,
  GLM52_QUANT_PRECISION_MAP,
  GLM52_RAW_CONFIG,
  GLM52_RAW_CONFIG_JSON,
} from "../../sim/pareto/a3/glm52ChallengePreset";
import { normalizeSupportedPdConnector } from "../../sim/pareto/a3/trace/types";
import { type AscendTargetVersion, CUDA_GRAPH_MODES, type CudaGraphMode } from "../../sim/rules/types";
import {
  formatVersionProvenanceNotice,
  normalizeAscendTargetVersionInput,
} from "../../sim/shared/doctorTraitContract";
import { copyExternalLoad, readDeviceOrder, safeWeightRevision } from "./catalogContext";
import {
  appendDeploymentParams,
  type CatalogPlan,
  copySafeWikiContextParams,
  safeSpeculativeConfig,
} from "./catalogDeploymentParams";

const ALLOWED_CARD_IDS = ASCEND_CALC_CARD_ID_SET;
const ALLOWED_PRECISIONS = WEIGHT_PRECISION_ID_SET;
export const DEFAULT_CATALOG_VERSION: AscendTargetVersion = "v0.34.0";
export {
  copySafeWikiContextParams,
  MAX_CATALOG_WORKBENCH_URL_CHARS,
  MAX_CUSTOM_CONFIG_BYTES,
} from "./catalogDeploymentParams";
export const MAX_CATALOG_WORLD_SIZE = 1024;

export const CARD_TO_FALLBACK_3D_HARDWARE: Record<AscendCalcCardId, string> = {
  "a3-die64g": "atlas-800i-a3",
  "a2-64g": "atlas-800t-a2",
  "a2-32g": "atlas-800t-a2",
  "310p-24g": "atlas-800-3000",
  "950dt-128g": "ascend-950dt",
  "950pr-128g": "ascend-950dt",
};

export interface CatalogDeploySettings extends Omit<DeployPlanInput, "model" | "version"> {
  readonly weightPrecision: WeightPrecision;
  readonly weightNzMode: 0 | 1 | 2;
  readonly tpSize: number;
  readonly ppSize: number;
  readonly dpSize: number;
  readonly enableEp: boolean;
  readonly cudagraphMode: CudaGraphMode;
  readonly maxModelLen: number;
  readonly gpuMemoryUtilization: number;
  readonly maxNumBatchedTokens: number;
  readonly maxNumSeqs: number;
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

function toPoolInput(s: CatalogDeploySettings): PoolDeployInput {
  return {
    ...s,
    instanceCount: 1,
    kvCacheDtype: s.kvCacheDtype ?? "auto",
    pcpSize: s.pcpSize ?? 1,
    dcpSize: s.dcpSize ?? 1,
    enforceEager: s.cudagraphMode === "NONE",
  };
}

function toDeployInput(m: Model, s: CatalogDeploySettings): DeployPlanInput {
  const matchQuant = m.source.quantHint?.suggestedPrecision === s.weightPrecision;
  return {
    ...s,
    model: m.spec,
    cliModelName: "MODEL_PATH",
    isCustomConfigJson: m.source.tier !== "preset",
    quantPrecisionMap: matchQuant ? m.source.quantPrecisionMap : undefined,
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
    gpuMemoryUtilization: 0.9,
    maxNumBatchedTokens: 8192,
    maxNumSeqs: 64,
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

function readSpecConfig(params: URLSearchParams, prefix: "" | "d.") {
  const json = params.get(`${prefix}specConfig`)?.trim();
  if (json) {
    if (json.length > 2048) return undefined;
    try {
      return safeSpeculativeConfig(JSON.parse(json));
    } catch {
      return undefined;
    }
  }
  const method = params.get(`${prefix}specMethod`)?.trim();
  return method && /^[a-z0-9_-]{1,32}$/i.test(method) ? { method } : undefined;
}

function decimal(raw: string | null, min: number, max: number) {
  if (!raw || !/^(?:\d+\.?\d*|\.\d+)$/.test(raw.trim())) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

function readPool(
  params: URLSearchParams,
  base: CatalogDeploySettings,
  prefix: "" | "d.",
): CatalogDeploySettings {
  const get = (key: string) => params.get(prefix + key);
  const int = (key: string, min: number, max: number) => parsePositiveInt(get(key), min, max);
  const card = get("card")?.trim() as AscendCalcCardId | undefined;
  const cardId = card && ALLOWED_CARD_IDS.has(card) ? card : base.cardId;
  const precision = get("precision")?.trim() as WeightPrecision | undefined;
  const hbm = decimal(get("hbm"), 0, 1024);
  const u = decimal(get("u"), 0.1, 1);
  const tp = int("tp", 1, 128);
  // A workbench link with an explicit primary TP used to omit degree 1. Only a missing
  // primary placement asks for recommendations. Decode inherits the solved primary pool.
  const explicitPlacement = !prefix && tp !== null;
  const tpSize = tp ?? base.tpSize;
  const ppSize = int("pp", 1, 128) ?? (explicitPlacement ? 1 : base.ppSize);
  const dpSize = int("dp", 1, 128) ?? (explicitPlacement ? 1 : base.dpSize);
  const pcpSize = int("pcp", 1, 128) ?? base.pcpSize ?? 1;
  const dpLocal = int("dpLocal", 1, 128);
  const graph = CUDA_GRAPH_MODES.find((mode) => mode === get("cudagraph")?.trim()) ?? base.cudagraphMode;
  const cudagraphMode = parseBoolParam(get("eager")) ? "NONE" : graph;
  const specTokens = int("specTokens", 0, 64);
  const speculativeConfig = readSpecConfig(params, prefix);
  const devices = get("visibleDevices");
  return {
    ...base,
    cardId,
    visibleDevices:
      prefix && devices === ""
        ? undefined
        : (readDeviceOrder(devices, getCardMaxRanksPerNode(cardId)) ?? base.visibleDevices),
    totalDeviceGiB:
      hbm !== undefined && validDeviceTotal(cardId, hbm)
        ? Number(hbm.toFixed(4))
        : cardId === base.cardId
          ? base.totalDeviceGiB
          : undefined,
    weightPrecision: precision && ALLOWED_PRECISIONS.has(precision) ? precision : base.weightPrecision,
    ...(tpSize * ppSize * dpSize * pcpSize <= MAX_CATALOG_WORLD_SIZE
      ? { tpSize, ppSize, dpSize, pcpSize }
      : {}),
    ...(dpLocal !== null ? { dpLocalSize: dpLocal } : {}),
    dcpSize: int("dcp", 1, 128) ?? base.dcpSize ?? 1,
    enableEp: parseBoolParam(get("ep")) ?? base.enableEp,
    gpuMemoryUtilization: u === undefined ? base.gpuMemoryUtilization : Math.min(0.99, Number(u.toFixed(4))),
    maxModelLen: int("maxLen", 32, 1_048_576) ?? base.maxModelLen,
    maxNumBatchedTokens: int("batchTokens", 1, 1_048_576) ?? base.maxNumBatchedTokens,
    maxNumSeqs: int("maxSeqs", 1, 65_536) ?? base.maxNumSeqs,
    cudagraphMode,
    enforceEager: cudagraphMode === "NONE",
    ...(specTokens !== null ? { numSpecTokens: specTokens } : {}),
    ...(speculativeConfig ? { speculativeConfig } : {}),
  };
}

/** UI-only changes should not trigger the topology search. Include new deployment fields by default. */
export function catalogDeployPlanKey(params: URLSearchParams): string {
  const key = new URLSearchParams(params);
  for (const field of ["layer", "rank", "compare", "view", "section", "fromPage", "fromAnchor"])
    key.delete(field);
  return key.toString();
}

export function resolveCatalogDeployPlan(m: Model, params: URLSearchParams): CatalogPlan {
  const starter = starterCatalogSettings(m);
  const kv = KV_CACHE_DTYPES.find((v) => v === params.get("kv"));
  const rawVersion = params
    .get("version")
    ?.trim()
    .replace(/^releases\//i, "");
  const normalizedVersion = rawVersion
    ? normalizeAscendTargetVersionInput(rawVersion, { source: "url" })
    : null;
  const rawNz = parsePositiveInt(params.get("nz"), 0, 2);
  const bs = parsePositiveInt(params.get("bs"), 16, 1024);
  const hcclBuff = parsePositiveInt(params.get("hcclBuff"), 1, 65_536);
  const graphMax = parsePositiveInt(params.get("graphMax"), 1, 1_048_576);
  const v2 = parseBoolParam(params.get("v2"));
  const sharedExpertDp = parseBoolParam(params.get("sharedExpertDp") ?? params.get("sharedEpDp"));
  const eplb = parseBoolParam(params.get("eplb"));
  const dynamicEplb = parseBoolParam(params.get("dynamic"));
  const redundantExperts = parsePositiveInt(
    params.get("redundantExperts") ?? params.get("eplbRedundant"),
    0,
    4096,
  );
  const mlapo = parseBoolParam(params.get("mlapo"));
  const act = params.get("actDtype");
  const activationDtype =
    act === "bf16" || act === "bfloat16"
      ? "bfloat16"
      : act === "fp16" || act === "float16"
        ? "float16"
        : null;
  const settings = readPool(
    params,
    {
      ...starter,
      ...(kv ? { kvCacheDtype: kv } : {}),
      ...(activationDtype ? { activationDtype } : {}),
      ...(normalizedVersion?.ok ? { version: normalizedVersion.effectiveVersion } : {}),
      ...(rawNz !== null ? { weightNzMode: rawNz as 0 | 1 | 2 } : {}),
      ...(bs !== null ? { blockSize: bs, userSpecifiedBlockSize: true } : {}),
      ...(hcclBuff !== null ? { hcclBuffsizeMiB: hcclBuff } : {}),
      ...(graphMax !== null ? { maxCudagraphCaptureSize: graphMax } : {}),
      ...(v2 !== null ? { useV2ModelRunner: v2 } : {}),
      ...(mlapo !== null ? { enableMlapo: mlapo } : {}),
      ...(sharedExpertDp !== null ? { enableSharedExpertDp: sharedExpertDp } : {}),
      enableEplb: Boolean(eplb || dynamicEplb),
      ...(dynamicEplb !== null ? { dynamicEplb } : {}),
      ...(redundantExperts !== null ? { numRedundantExperts: redundantExperts } : {}),
      includeVisionEncoder: Boolean(parseBoolParam(params.get("vit"))),
      allowLongMaxModelLen: Boolean(parseBoolParam(params.get("allowLongLen"))),
    },
    "",
  );
  if (params.get("topology")?.trim().toLowerCase() !== "pd") {
    const input = toDeployInput(m, settings);
    if (input.numSpecTokens === 0) delete input.speculativeConfig;
    return evaluateDeployPlan(input);
  }

  // Inherit P settings before applying D overrides. Speculation belongs to D, vision to P.
  const prefill = toPoolInput(settings);
  prefill.instanceCount = parsePositiveInt(params.get("pCount"), 1, 16) ?? 2;
  delete prefill.speculativeConfig;
  delete prefill.numSpecTokens;
  const decode = toPoolInput(readPool(params, settings, "d."));
  decode.instanceCount = parsePositiveInt(params.get("dCount"), 1, 16) ?? 1;
  decode.includeVisionEncoder = false;
  if (decode.numSpecTokens === 0) delete decode.speculativeConfig;
  const connector = params.get("connector");
  const pdPlan = evaluatePdDeployPlan({
    model: m.source,
    version: settings.version,
    // Use a supported layout for the diagram only. catalogReturnOptions retains the request.
    connector: normalizeSupportedPdConnector(connector) ?? "MooncakeConnectorV1",
    prefill,
    decode,
    skipRecommendation: true,
  });
  const selectedPool = params.get("pool") === "decode" ? "decode" : "prefill";
  const active = selectedPool === "decode" ? pdPlan.decodePlan : pdPlan.prefillPlan;
  return { ...active, pdPlan, selectedPool };
}

export function isBuiltinCatalogModel(model: Model): boolean {
  return model.id === GLM52_CHALLENGE_ID || Boolean(getCatalogModel(model.id));
}

function challengeModel(revision?: string): Model {
  const { displayName, repo, revision: fixedRevision } = GLM52_CHALLENGE_SOURCE_META;
  const verified = revision === undefined || revision === fixedRevision;
  return describeModel(
    GLM52_CHALLENGE_ID,
    {
      tier: "hf-config-json",
      spec: GLM52_MODEL_SPEC,
      displayName,
      confidence: "exact-config",
      presetId: GLM52_CHALLENGE_ID,
      rawConfigJson: GLM52_RAW_CONFIG_JSON,
      quantHint: verified ? GLM52_QUANT_HINT : { ...GLM52_QUANT_HINT, precisionMap: undefined },
      ...(verified ? { quantPrecisionMap: GLM52_QUANT_PRECISION_MAP } : {}),
      needsWeightConfirmation: !verified,
    },
    { kind: "snapshot", repo, revision: fixedRevision },
    GLM52_RAW_CONFIG,
  );
}

export interface CatalogModelResolution {
  model: Model;
  error: string;
  blocked?: true;
}

// Older workbench links omitted both id and customModel for imported configs.
// Recognize their full deployment payload without changing bare catalog URLs.
const legacyDeploymentFields = ["card", "precision", "tp", "ep", "maxLen", "batchTokens", "maxSeqs", "u"];

export function loadCatalogCheckpoint(revision: string | null) {
  if (safeWeightRevision(revision) && !isModelslimLoaded()) return ensureModelslimLoaded();
}

export function resolveBuiltinCatalogModelFromParams(
  params: URLSearchParams,
  checkpointReady = isModelslimLoaded(),
): CatalogModelResolution {
  const identity = params.get("id")?.trim() || params.get("preset")?.trim();
  const fallback = getCatalogModel(DEFAULT_MODEL_ID) ?? catalog[0]!;
  // The explorer gates model content until the lazy config parser has resolved this payload.
  if (params.get("customModel")?.trim()) return { model: fallback, error: "" };
  if (!identity && legacyDeploymentFields.every((key) => params.has(key))) {
    return {
      model: fallback,
      blocked: true,
      error: "部署链接缺少模型身份和配置。请重新选择原模型，或导入原始 config.json。",
    };
  }
  const rawId = identity || DEFAULT_MODEL_ID;
  if (params.has("customModel") || rawId.startsWith("local-") || rawId === "custom-hf-config") {
    return {
      model: fallback,
      blocked: true,
      error: "自定义模型配置未能完整交接，可能已超过链接长度上限或原会话已失效。请重新导入 config.json。",
    };
  }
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
  const revision = redirect ? undefined : safeWeightRevision(params.get("weightRev"));
  let found = canonicalId === GLM52_CHALLENGE_ID ? challengeModel(revision) : getCatalogModel(canonicalId);
  if (found && revision && canonicalId !== GLM52_CHALLENGE_ID && checkpointReady) {
    try {
      found = bindCheckpoint(found, revision);
    } catch {
      // Unverified revisions stay in the URL for the workbench, without fabricating a precision map.
    }
  }
  if (found) {
    const modelNotice = redirect ? formatLegacyPresetRedirectNotice(redirect) : "";
    return {
      model: found,
      error: [modelNotice, versionNotice].filter(Boolean).join(" "),
    };
  }
  return {
    model: fallback,
    error: `未在模型目录中找到「${rawId}」，已切换到默认模型 ${fallback.name}。`,
  };
}

function readBlockers(raw: string | null): string[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = raw.length <= 2200 ? JSON.parse(raw) : null;
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string" && item.trim())) {
      return parsed;
    }
  } catch {
    // Fail closed when the original diagnostic cannot be reconstructed.
  }
  return ["来自工作台的导出阻断条件未能完整还原，已阻止生成部署包"];
}

export function catalogReturnOptions(preserveParams?: URLSearchParams) {
  const get = (name: string) => preserveParams?.get(name) ?? null;
  const rawId = get("id") || get("preset");
  return {
    weightRevision:
      rawId && resolveLegacyPresetRedirect(rawId, "catalog")
        ? undefined
        : safeWeightRevision(get("weightRev")),
    dynamicEplb: parseBoolParam(get("dynamic")) ?? undefined,
    useV2ModelRunner: parseBoolParam(get("v2")) ?? undefined,
    instanceCount: parsePositiveInt(get("replicas"), 1, 16) ?? undefined,
    connector: get("connector"),
    pdGatewayPolicy: get("pdGatewayPolicy"),
    pdGatewayApiReplicas: parsePositiveInt(get("pdGatewayApiReplicas"), 1, 16) ?? undefined,
    payloadGiBps: decimal(get("payloadGiBps"), Number.MIN_VALUE, 4096),
    blockers: readBlockers(get("wb.blockers")),
  };
}

export function appendCatalogWorkbenchPlanParams(
  next: URLSearchParams,
  plan: CatalogPlan,
  preserveParams?: URLSearchParams,
  rank?: number,
): void {
  const get = (name: string) => preserveParams?.get(name) ?? null;
  appendDeploymentParams(next, plan.pdPlan?.prefillPlan ?? plan, plan.pdPlan, {
    ...catalogReturnOptions(preserveParams),
    selectedPool: plan.selectedPool,
    selectedRank: rank ?? parsePositiveInt(get("rank"), 0, MAX_CATALOG_WORLD_SIZE - 1) ?? undefined,
  });
  copyExternalLoad(next, preserveParams);
  const layer = parsePositiveInt(get("layer"), 0, 1_048_576);
  if (layer !== null) next.set("layer", String(layer));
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
