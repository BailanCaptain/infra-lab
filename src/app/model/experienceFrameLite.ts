/**
 * Lightweight experience URL/route helpers with ZERO `sim-*`, ZERO `hardwareDeployOverlay`,
 * and ZERO `wiki-snapshot` imports. Imported by `ExperiencePage.tsx` so `/#/model` and
 * non-deploy `/#/hardware` never pull ~1.5 MB of unused simulation or snapshot bundles.
 */
import { resolveKnownWikiRouteId } from "../../content/wiki/reader-bootstrap";
import { copyExternalLoad, readDeviceOrder, safeWeightRevision } from "./catalogContext";

export type ModelEdition = "qwen3-8b" | "glm-5-3-flash";
export type QwenVariant = "8b" | "30b-a3b";
export type ModelViewId = "play" | "model" | "layer" | "arch";
export type HardwareLevelParam = 0 | 1 | 2 | 3 | 4 | "cluster" | "pd-overview";

export interface ExperienceBackTarget {
  to: string;
  label: string;
  deploymentNotice?: string;
  secondary?: { to: string; label: string } | undefined;
}

export interface ExperienceWikiContextLink {
  to: string;
  pageId: string;
  label: string;
}

/** 合法的 GLM 旧深链段号（1..40 整数） */
export function parseLegacyGlmSegment(params: URLSearchParams): number | null {
  const raw = params.get("segment")?.trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 40 ? n : null;
}

/** 合法的 Qwen3 计算演示步骤号（1..16 整数，对应 qwen-spec.js QWEN_SEGMENTS[].n；0 为默认整模型总览不透传） */
export function parseQwenStep(params: URLSearchParams): number | null {
  const raw = params.get("step")?.trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 16 ? n : null;
}

/**
 * 解析当前 `/model` 或历史课程 `/chapters/:id?experience=1` 路由的模型版本：
 * 1. 显式 `model=glm-5-3-flash` / `model=qwen3-8b` → 按显式参数
 * 2. 未显式传 `model`，但带合法旧深链 `segment`（1..40 整数）或历史课程 `experience=1`（「打开 GLM 计算演示」）→ `"glm-5-3-flash"`
 * 3. 其余默认 → `"qwen3-8b"`
 */
export function resolveModelEdition(params: URLSearchParams): ModelEdition {
  const explicit = params.get("model");
  if (explicit === "glm-5-3-flash") return "glm-5-3-flash";
  if (explicit === "qwen3-8b") return "qwen3-8b";
  if (!params.has("model") && (parseLegacyGlmSegment(params) !== null || params.get("experience") === "1")) {
    return "glm-5-3-flash";
  }
  return "qwen3-8b";
}

/** 解析 Qwen3 内部规格变体（稠密 8B 或 30B-A3B MoE 对照） */
export function resolveQwenVariant(params: URLSearchParams): QwenVariant {
  return params.get("variant") === "30b-a3b" ? "30b-a3b" : "8b";
}

/** 清洗锚点字符串：剥离首部 `#` 与 ASCII 控制字符 */
export function sanitizeAnchor(raw: string | null | undefined): string {
  if (!raw) return "";
  let cleaned = "";
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code !== 0x7f) cleaned += ch;
  }
  return cleaned.trim().replace(/^#+/, "").trim();
}

/** 构建原生模型体验模块的干净参数对象（用于 `mountQwenExperience` / `mountGlmExperience`） */
export function buildModelExperienceParams({
  edition,
  variant,
  viewId,
  segment,
  step,
  layer,
}: {
  edition: ModelEdition;
  variant: QwenVariant;
  viewId: ModelViewId;
  segment?: number | null | undefined;
  step?: number | null | undefined;
  layer?: string | null | undefined;
}): URLSearchParams {
  const next = new URLSearchParams();
  next.set("site", "1");
  if (edition === "glm-5-3-flash") {
    if (
      viewId === "play" &&
      typeof segment === "number" &&
      Number.isInteger(segment) &&
      segment >= 1 &&
      segment <= 40
    ) {
      next.set("segment", String(segment));
    }
    if (viewId === "layer" && layer && /^(0|3|4|45)$/.test(layer)) {
      next.set("layer", layer);
    }
    return next;
  }
  next.set("view", viewId);
  next.set("variant", variant);
  if (viewId === "play" && typeof step === "number" && Number.isInteger(step) && step >= 1 && step <= 16) {
    next.set("step", String(step));
  }
  return next;
}

/** 构建无 `?deploy=` 时的干净硬件 3D 模块参数对象（零 `hardwareDeployOverlay` 依赖） */
export function buildHardwareNonDeployParams(params: URLSearchParams): URLSearchParams {
  const hardwareModule = params.get("view") === "npu";
  const vendor = params.get("vendor") === "nvidia" ? "nvidia" : "ascend";
  const rawModel = params.get("model");
  const effectiveModel = rawModel && /^[a-z0-9-]+$/.test(rawModel) ? rawModel : null;
  let level: 0 | 1 | 2 | 3 | 4 = hardwareModule ? 3 : 0;
  if (params.has("level")) {
    const raw = params.get("level")?.trim();
    const n = raw ? Number(raw) : NaN;
    level = Number.isInteger(n) && n >= 0 && n <= 4 ? (n as 0 | 1 | 2 | 3 | 4) : 0;
  }
  const rearAllowed = level <= 2;
  const rawFlow = params.get("flow");

  const next = new URLSearchParams();
  next.set("site", "1");
  next.set("vendor", vendor);
  next.set("level", String(level));
  if (params.get("rear") === "1" && rearAllowed) {
    next.set("rear", "1");
  }
  if (level === 4 && (rawFlow === "decode" || rawFlow === "l2" || rawFlow === "interconnect")) {
    next.set("flow", rawFlow);
  }
  if (effectiveModel) {
    next.set("model", effectiveModel);
  }
  return next;
}

const SAFE_CATALOG_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const SAFE_LABEL = /^[\p{L}\p{N} ._+()（）-]{1,80}$/u;
const NATIVE_VIEW_IDS = ["model", "layer", "arch", "play"] as const;
export const NATIVE_MODEL_IDS = new Set(["glm-5-3-flash", "qwen3-30b-a3b", "qwen3-8b"]);

function parseBoundedCatalogInt(raw: string | null, min: number, max: number): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= min && n <= max ? String(n) : null;
}

function parseCatalogBoolFlag(raw: string | null): string | null {
  const v = raw?.trim().toLowerCase();
  if (v === "1" || v === "true") return "1";
  if (v === "0" || v === "false") return "0";
  return null;
}

/** Transport only bounded JSON. The catalog validates the model and resolves deployment settings on return. */
function safeContextJson(raw: string | undefined, max: number, list = false): string | null {
  if (!raw || raw.length > max) return null;
  try {
    const parsed: unknown = JSON.parse(raw, (key, value: unknown) => {
      if (
        /^(?:__proto__|prototype|constructor|token|_name_or_path)$|password|secret|credential|api[_-]?key|access[_-]?token|authorization/i.test(
          key,
        ) ||
        (typeof value === "string" && /[\r\n]|:\/\/|^(?:sk-|hf_|Bearer )/i.test(value)) ||
        (typeof value === "number" && !Number.isFinite(value))
      ) {
        throw new Error("Invalid context");
      }
      return value;
    });
    if (list) {
      return Array.isArray(parsed) && parsed.length <= 8 && parsed.every((v) => typeof v === "string")
        ? raw
        : null;
    }
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? raw : null;
  } catch {
    return null;
  }
}

/** Both pools use the same allowlist. Never forward arbitrary URL keys to the native stage. */
export function copyValidatedCatalogContextParams(target: URLSearchParams, source: URLSearchParams): void {
  const put = (key: string, value: string | null) => {
    if (value !== null) target.set(key, value);
  };
  const match = (key: string, pattern: RegExp) => {
    const raw = source.get(key)?.trim();
    if (raw && pattern.test(raw)) target.set(key, raw);
  };
  const integer = (key: string, min: number, max: number) =>
    put(key, parseBoundedCatalogInt(source.get(key), min, max));
  const decimal = (key: string, min: number, max: number) => {
    const raw = source.get(key)?.trim();
    if (raw && /^\d+(?:\.\d+)?$/.test(raw) && Number(raw) >= min && Number(raw) <= max) target.set(key, raw);
  };
  for (const prefix of ["", "d."]) {
    match(`${prefix}card`, /^[a-z0-9-]{1,32}$/i);
    for (const key of ["precision", "kv", "actDtype", "cudagraph", "specMethod"]) {
      match(prefix + key, /^[a-z0-9_-]{1,32}$/i);
    }
    for (const key of ["tp", "pp", "dp", "dpLocal", "pcp", "dcp"]) integer(prefix + key, 1, 128);
    for (const key of [
      "ep",
      "sharedExpertDp",
      "sharedEpDp",
      "eplb",
      "dynamic",
      "mlapo",
      "v2",
      "vit",
      "eager",
      "allowLongLen",
    ]) {
      put(prefix + key, parseCatalogBoolFlag(source.get(prefix + key)));
    }
    integer(`${prefix}nz`, 0, 2);
    integer(`${prefix}bs`, 16, 1024);
    integer(`${prefix}hcclBuff`, 1, 65_536);
    integer(`${prefix}maxSeqs`, 1, 65_536);
    integer(`${prefix}batchTokens`, 1, 1_048_576);
    integer(`${prefix}graphMax`, 1, 1_048_576);
    integer(`${prefix}redundantExperts`, 0, 4096);
    integer(`${prefix}eplbRedundant`, 0, 4096);
    integer(`${prefix}specTokens`, 0, 64);
    const length = `${prefix}maxLen`;
    if (source.get(length) === "auto") target.set(length, "auto");
    else integer(length, 32, 1_048_576);
    decimal(`${prefix}u`, 0.1, 1);
    decimal(`${prefix}hbm`, Number.MIN_VALUE, 1024);
    put(`${prefix}weightRev`, safeWeightRevision(source.get(`${prefix}weightRev`)) ?? null);
    const devices = source.get(`${prefix}visibleDevices`);
    const order = prefix && devices === "" ? [] : readDeviceOrder(devices);
    if (order) target.set(`${prefix}visibleDevices`, order.join(","));
    put(`${prefix}specConfig`, safeContextJson(source.get(`${prefix}specConfig`)?.trim(), 2048));
  }
  integer("rank", 0, 4095);
  copyExternalLoad(target, source);
  match("topology", /^(pd|single|mixed|colocated)$/);
  match("pool", /^(decode|prefill|mixed)$/);
  for (const key of ["pCount", "dCount", "replicas", "pdGatewayApiReplicas"]) integer(key, 1, 256);
  match("connector", /^[a-z0-9._-]{1,64}$/i);
  match("pdGatewayPolicy", /^(round-robin-proxy|motor-kv-aware)$/);
  decimal("payloadGiBps", Number.MIN_VALUE, 4096);
  match("version", /^(?:releases\/)?[a-z0-9._-]{1,64}$/i);
  put("wb.blockers", safeContextJson(source.get("wb.blockers")?.trim(), 4096, true));
  match("compare", SAFE_CATALOG_ID_RE);
  match("compareCard", /^[a-z0-9-]{1,32}$/i);
  const returnCatalogId = source.get("returnCatalogId")?.trim();
  if (returnCatalogId && SAFE_CATALOG_ID_RE.test(returnCatalogId) && !returnCatalogId.startsWith("local-")) {
    target.set("returnCatalogId", returnCatalogId);
    match("returnName", SAFE_LABEL);
    if (returnCatalogId === "custom-hf-config") {
      put("customModel", safeContextJson(source.get("customModel")?.trim(), 3200));
      match("name", SAFE_LABEL);
    }
  }
  integer("returnLayer", 0, 512);
  match("fromPage", /^[a-z0-9][a-z0-9_-]{0,127}$/i);
  const anchor = sanitizeAnchor(source.get("fromAnchor"));
  if (anchor && !/[/\\]/.test(anchor)) target.set("fromAnchor", anchor);
}

function preserveContextParams(
  target: URLSearchParams,
  params: URLSearchParams,
  chapterId?: string | undefined,
  routeId?: string | undefined,
): void {
  if (routeId) {
    target.set("experience", "1");
  } else if (chapterId) {
    target.set("chapter", chapterId);
  }
  copyValidatedCatalogContextParams(target, params);
}

/** The catalog supplies the structural facts so the shared shell never imports the model registry. */
interface TeachingModel {
  id: string;
  name: string;
  moe: boolean;
  spec: { layers: readonly { attention: { kind: string; kvLoraRank?: number | undefined } }[] };
  source?: { compactConfigJson?: string | undefined };
}

export function buildNativeTeachingHref(
  model: TeachingModel,
  focus: { layer: number; view: number },
  params = new URLSearchParams(),
): string {
  const { id, name, moe, spec } = model;
  const native = NATIVE_MODEL_IDS.has(id);
  const glm =
    id === "glm-5-3-flash" ||
    (!native &&
      spec.layers.some(
        ({ attention }) =>
          attention.kind === "mla" || attention.kind === "dsa" || attention.kvLoraRank !== undefined,
      ));
  const view =
    id === "glm-5-3-flash" && focus.layer === 45 ? "layer" : (NATIVE_VIEW_IDS[focus.view] ?? "play");
  const next = new URLSearchParams({ model: glm ? "glm-5-3-flash" : "qwen3-8b" });
  if (!glm) next.set("variant", moe ? "30b-a3b" : "8b");
  next.set("view", view);
  if (id === "glm-5-3-flash" && view === "layer" && [0, 3, 4, 45].includes(focus.layer)) {
    next.set("layer", String(focus.layer));
  }
  copyValidatedCatalogContextParams(next, params);
  // Derive the return path from the actual selection, never stale return fields on a pasted URL.
  for (const key of ["returnCatalogId", "returnLayer", "returnName", "customModel", "name"]) next.delete(key);
  const local = id.startsWith("local-");
  if (SAFE_CATALOG_ID_RE.test(id)) next.set("returnCatalogId", local ? "custom-hf-config" : id);
  if (SAFE_LABEL.test(name)) next.set("returnName", name);
  next.set("returnLayer", String(focus.layer));
  if (local) {
    const compact = safeContextJson(model.source?.compactConfigJson, 3200);
    if (compact) next.set("customModel", compact);
    if (SAFE_LABEL.test(name)) next.set("name", name);
  }
  return `/model?${next}`;
}

/** Native scenes emit bare /model links when drilling into a specific layer or playback step. */
export function withModelStageContext(href: string, params: URLSearchParams): string {
  if (!href.startsWith("/model?")) return href;
  const next = new URLSearchParams(href.slice("/model?".length));
  copyValidatedCatalogContextParams(next, params);
  return `/model?${next}`;
}

/** 构造演示视图 Tab 链接，完整保留模型、变体、GLM 段号与 Wiki 原路返回参数 */
export function buildModelTabTo({
  base,
  viewId,
  edition,
  params,
  chapterId,
  routeId,
}: {
  base: string;
  viewId: ModelViewId;
  edition: ModelEdition;
  params: URLSearchParams;
  chapterId?: string | undefined;
  routeId?: string | undefined;
}): string {
  const next = new URLSearchParams();
  next.set("view", viewId);
  if (edition === "glm-5-3-flash") {
    next.set("model", "glm-5-3-flash");
    const seg = parseLegacyGlmSegment(params);
    if (seg !== null) next.set("segment", String(seg));
    const layer = params.get("layer")?.trim();
    if (layer && /^(0|3|4|45)$/.test(layer)) next.set("layer", layer);
  } else {
    if (params.get("model") === "qwen3-8b") next.set("model", "qwen3-8b");
    const variant = resolveQwenVariant(params);
    if (variant !== "8b" || params.has("variant")) next.set("variant", variant);
    const step = parseQwenStep(params);
    if (step !== null) next.set("step", String(step));
  }
  preserveContextParams(next, params, chapterId, routeId);
  return `${base}?${next.toString()}`;
}

/** 构造顶栏模型架构切换链接，完整保留当前视图与 Wiki 原路返回参数 */
export function buildModelSwitchTo({
  base,
  targetEdition,
  targetVariant,
  viewId,
  params,
  chapterId,
  routeId,
}: {
  base: string;
  targetEdition: ModelEdition;
  targetVariant?: QwenVariant | undefined;
  viewId: ModelViewId;
  params: URLSearchParams;
  chapterId?: string | undefined;
  routeId?: string | undefined;
}): string {
  const next = new URLSearchParams();
  next.set("view", viewId);
  if (targetEdition === "glm-5-3-flash") {
    next.set("model", "glm-5-3-flash");
    const seg = parseLegacyGlmSegment(params);
    if (seg !== null) next.set("segment", String(seg));
  } else {
    if (routeId || params.get("experience") === "1") next.set("model", "qwen3-8b");
    const variant = targetVariant ?? resolveQwenVariant(params);
    if (variant !== "8b") next.set("variant", variant);
    const step = parseQwenStep(params);
    if (step !== null) next.set("step", String(step));
  }
  preserveContextParams(next, params, chapterId, routeId);
  return `${base}?${next.toString()}`;
}

interface NativeContext {
  edition: ModelEdition;
  variant: QwenVariant;
  params: URLSearchParams;
}

/** Build the label and link from the same validated return context. */
export function resolveCatalogReturn({ edition, variant, params }: NativeContext) {
  const next = new URLSearchParams();
  next.set("catalog", "1");
  const stageId =
    edition === "glm-5-3-flash" ? edition : variant === "30b-a3b" ? "qwen3-30b-a3b" : "qwen3-8b";
  next.set("id", stageId);
  copyValidatedCatalogContextParams(next, params);
  const returnCatalogId = next.get("returnCatalogId");
  const name = next.get("returnName") ?? returnCatalogId;
  if (returnCatalogId) next.set("id", returnCatalogId);
  next.delete("returnCatalogId");
  next.delete("returnName");
  const rawReturnLayer = next.get("returnLayer");
  next.delete("returnLayer");
  const rawLayer = parseBoundedCatalogInt(params.get("layer"), 0, 512);
  const resolvedLayer = returnCatalogId ? rawReturnLayer : (rawReturnLayer ?? rawLayer);
  if (resolvedLayer !== null) {
    next.set("layer", resolvedLayer);
  }
  const returnLabel =
    returnCatalogId && returnCatalogId !== stageId
      ? `${name}${resolvedLayer !== null ? ` · L${resolvedLayer}` : ""}`
      : null;
  return { catalogHref: `/model?${next}`, returnLabel };
}

export function buildCatalogHrefFromNative(context: NativeContext): string {
  return resolveCatalogReturn(context).catalogHref;
}

/** 将舞台内部切换的 Qwen3 变体写回父页查询参数（保留其余上下文参数） */
export function syncQwenVariantSearchParams(params: URLSearchParams, variant: QwenVariant): URLSearchParams {
  const next = new URLSearchParams(params);
  if (variant === "8b" && !params.has("variant")) {
    next.delete("variant");
  } else {
    next.set("variant", variant);
  }
  return next;
}

/** 将舞台内部切换的 Qwen3 步骤（1..16，或 null/0 回到整模型总览）原地同步回父页查询参数 */
export function syncQwenStepSearchParams(
  params: URLSearchParams,
  step: number | null | undefined,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (typeof step === "number" && Number.isInteger(step) && step >= 1 && step <= 16) {
    next.set("step", String(step));
  } else {
    next.delete("step");
  }
  return next;
}

/** 将 GLM-5.3-Flash 计算演示段号（1..40 或 null）原地同步回父页查询参数 */
export function syncGlmSegmentSearchParams(
  params: URLSearchParams,
  segment: number | null | undefined,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (typeof segment === "number" && Number.isInteger(segment) && segment >= 1 && segment <= 40) {
    next.set("segment", String(segment));
  } else {
    next.delete("segment");
  }
  return next;
}

export function resolveQwenStepWikiCandidates(
  step: number,
  variant: QwenVariant,
): Array<{ pageId: string; shortTitle: string }> {
  switch (step) {
    case 1:
      return [{ pageId: "token", shortTitle: "Token 与分词" }];
    case 2:
      return [{ pageId: "embedding", shortTitle: "词嵌入 Embedding" }];
    case 3:
      return [{ pageId: "mlp-residual-norm", shortTitle: "Pre-RMSNorm 与残差" }];
    case 4:
      return [
        { pageId: "gqa", shortTitle: "GQA 分组投影" },
        { pageId: "attention-qkv", shortTitle: "Attention 与 QKV" },
      ];
    case 5:
      return [{ pageId: "attention-qkv", shortTitle: "逐头 QK-Norm 与注意力" }];
    case 6:
      return [{ pageId: "rope", shortTitle: "RoPE 旋转位置编码" }];
    case 7:
      return [{ pageId: "kv-cache", shortTitle: "KV Cache 显存账" }];
    case 8:
      return [
        { pageId: "attention-qkv", shortTitle: "注意力打分与因果掩码" },
        { pageId: "gqa", shortTitle: "GQA 分组查询注意力" },
      ];
    case 9:
      return [{ pageId: "attention-qkv", shortTitle: "Softmax 与加权合头" }];
    case 10:
      return [{ pageId: "matmul-and-weights", shortTitle: "输出投影与矩阵乘" }];
    case 11:
      return [{ pageId: "mlp-residual-norm", shortTitle: "前馈前 RMSNorm" }];
    case 12:
      return variant === "30b-a3b"
        ? [{ pageId: "moe", shortTitle: "MoE 混合专家" }]
        : [{ pageId: "mlp-residual-norm", shortTitle: "SwiGLU 稠密前馈" }];
    case 13:
      return [{ pageId: "mlp-residual-norm", shortTitle: "残差连接与单层输出" }];
    case 14:
      return [{ pageId: "layers-and-hidden", shortTitle: "层与隐藏表示" }];
    case 15:
      return [{ pageId: "lm-head", shortTitle: "独立输出头 lm_head" }];
    case 16:
      return [{ pageId: "sampling", shortTitle: "Sampling 采样选词" }];
    default:
      return [];
  }
}

/** 轻量顶栏返回解析（无 `deploy` 时不加载 `hardwareDeployOverlay` 或 `wiki-snapshot`） */
export function resolveLiteExperienceBackTarget(
  params: URLSearchParams,
  resolvedFromPageTitle?: string | null,
): ExperienceBackTarget {
  const fromPageRaw = params.get("fromPage")?.trim();
  if (fromPageRaw) {
    const canonical = resolveKnownWikiRouteId(fromPageRaw);
    if (canonical) {
      const anchor = sanitizeAnchor(params.get("fromAnchor"));
      return {
        to: `/wiki/${canonical}${anchor ? `#${anchor}` : ""}`,
        label: resolvedFromPageTitle ? `返回「${resolvedFromPageTitle}」` : "返回原章节",
      };
    }
  }
  return { to: "/wiki", label: "返回主章节" };
}

/** 轻量原理页快捷入口解析（基于 `virtual:wiki-reader-routes`，零 `wiki-snapshot` / `sim-*` 依赖） */
export function resolveLiteExperienceWikiContextLink({
  kind,
  params,
  backTarget,
}: {
  kind: "model" | "hardware";
  params: URLSearchParams;
  backTarget?: ExperienceBackTarget | null | undefined;
}): ExperienceWikiContextLink | null {
  const candidates: Array<{ pageId: string; shortTitle: string }> = [];

  if (kind === "model") {
    const edition = resolveModelEdition(params);
    if (edition === "glm-5-3-flash") {
      candidates.push(
        { pageId: "glm-5-3-flash", shortTitle: "GLM-5.3-Flash 架构" },
        { pageId: "mla", shortTitle: "MLA 低秩注意力" },
      );
    } else {
      const variant = resolveQwenVariant(params);
      const view = params.get("view");
      const step = parseQwenStep(params);
      if (step !== null && (!view || view === "play")) {
        candidates.push(...resolveQwenStepWikiCandidates(step, variant));
      }
      if (variant === "30b-a3b") {
        candidates.push(
          { pageId: "moe", shortTitle: "MoE 混合专家" },
          { pageId: "request-overview", shortTitle: "请求完整旅程" },
        );
      } else if (view === "layer") {
        candidates.push(
          { pageId: "attention-qkv", shortTitle: "Attention 与 QKV" },
          { pageId: "request-overview", shortTitle: "请求完整旅程" },
        );
      } else {
        candidates.push(
          { pageId: "request-overview", shortTitle: "请求完整旅程" },
          { pageId: "gqa", shortTitle: "GQA 分组查询注意力" },
        );
      }
    }
  } else if (
    params.get("level") === "4" &&
    ["decode", "l2", "interconnect"].includes((params.get("flow") ?? "").trim().toLowerCase())
  ) {
    candidates.push(
      { pageId: "memory-hierarchy-and-data-movement", shortTitle: "五级存储与数据搬运" },
      { pageId: "ai-core", shortTitle: "AI Core 计算与搬运" },
    );
  } else if (params.get("view") === "npu" || params.get("level") === "4") {
    candidates.push(
      { pageId: "ai-core", shortTitle: "AI Core 计算与搬运" },
      { pageId: "memory-hierarchy-and-data-movement", shortTitle: "五级存储与数据搬运" },
      { pageId: "hardware-devices", shortTitle: "NPU、板卡与机柜" },
    );
  } else if (params.get("rear") === "1" && (!params.get("level") || params.get("level") === "0")) {
    candidates.push(
      { pageId: "cluster-infrastructure-and-storage", shortTitle: "机柜、网络与共享存储" },
      { pageId: "hardware-devices", shortTitle: "NPU、板卡与机柜" },
    );
  } else if (params.get("model") === "ascend-950dt") {
    candidates.push(
      { pageId: "ascend-950-architecture", shortTitle: "昇腾 950 架构" },
      { pageId: "hardware-devices", shortTitle: "NPU、板卡与机柜" },
    );
  } else {
    candidates.push(
      { pageId: "hardware-devices", shortTitle: "NPU、板卡与机柜" },
      { pageId: "tensor-parallel", shortTitle: "张量并行 TP" },
    );
  }

  const coveredTargets = new Set<string>();
  for (const existing of [backTarget?.to, backTarget?.secondary?.to]) {
    if (!existing) continue;
    const withoutHash = existing.split("#")[0] ?? existing;
    coveredTargets.add(withoutHash);
  }

  for (const candidate of candidates) {
    const canonical = resolveKnownWikiRouteId(candidate.pageId);
    if (!canonical) continue;
    const to = `/wiki/${canonical}`;
    if (coveredTargets.has(to)) continue;
    return {
      to,
      pageId: canonical,
      label: `原理：${candidate.shortTitle}`,
    };
  }
  return null;
}
