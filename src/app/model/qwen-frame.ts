import { findByAlias, resolvePageId } from "../../content/wiki/index";
import { pageDisplayTitle } from "../../content/wiki/param-display";
import {
  buildCalculatorReturnToFromDeployAny,
  canRestoreDeployModelOnReturn,
  encodeHardwareDeployOverlayAny,
  extractPrimaryOverlayPayload,
  getHardwareModelMapping,
  type HardwareDeployOverlayAny,
  isHardwareDeployOverlayV2,
  parseHardwareDeployOverlayAny,
  sanitizeCompactCustomModelParam,
} from "./hardwareDeployOverlay";

export type ModelEdition = "qwen3-8b" | "glm-5-3-flash";
export type QwenVariant = "8b" | "30b-a3b";
export type ModelViewId = "play" | "model" | "layer" | "arch";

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

export type HardwareLevelParam = 0 | 1 | 2 | 3 | 4 | "cluster" | "pd-overview";

function computeSinglePoolNodeCount(overlay: HardwareDeployOverlayAny): number {
  const primary = extractPrimaryOverlayPayload(overlay);
  const mapping = getHardwareModelMapping(primary.cardId);
  const pcp = primary.calc?.pcp ?? 1;
  const ranksPerNode =
    primary.calc?.dpLocal !== undefined
      ? Math.min(mapping.ranksPerNode, primary.calc.dpLocal * primary.tp * primary.pp * pcp)
      : mapping.ranksPerNode;
  return Math.max(1, Math.ceil(primary.totalRanks / ranksPerNode));
}

/**
 * 严格校验硬件 3D 的 `level` 参数（0..4，以及配合合法部署透视的 `cluster` / `pd-overview`）：
 * 若传入小数、负数、越界、NaN 或与当前部署模式不匹配的宏层级，一律回退 0，杜绝脏参数穿透进硬件模块；
 * 未显式指定 `level` 时：合法 PD v2 默认 `"pd-overview"`、多机单池 v2 默认 `"cluster"`、其余合法 `deploy` 默认 `2`。
 */
export function parseHardwareLevel(
  params: URLSearchParams,
  hardwareModule: boolean,
  hasValidDeploy?: boolean,
  parsedOverlay?: HardwareDeployOverlayAny | null,
): HardwareLevelParam {
  const overlay =
    parsedOverlay !== undefined ? parsedOverlay : parseHardwareDeployOverlayAny(params.get("deploy"));
  const validDeploy = hasValidDeploy ?? overlay !== null;
  if (!params.has("level")) {
    if (hardwareModule) return 3;
    if (overlay && isHardwareDeployOverlayV2(overlay)) {
      if (overlay.mode === "pd") return "pd-overview";
      if (computeSinglePoolNodeCount(overlay) > 1) return "cluster";
      return 2;
    }
    return validDeploy ? 2 : 0;
  }
  const raw = params.get("level")?.trim();
  if (!raw) return 0;
  if (raw === "pd-overview") {
    return overlay && isHardwareDeployOverlayV2(overlay) && overlay.mode === "pd" ? "pd-overview" : 0;
  }
  if (raw === "cluster") {
    return overlay &&
      (!isHardwareDeployOverlayV2(overlay) || overlay.mode === "single") &&
      computeSinglePoolNodeCount(overlay) > 1
      ? "cluster"
      : 0;
  }
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 4 ? (n as 0 | 1 | 2 | 3 | 4) : 0;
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

export interface ExperienceBackTarget {
  to: string;
  label: string;
  secondary?: { to: string; label: string } | undefined;
}

/**
 * 解析顶栏「原路返回」目标：
 * 1. 若处于课程章节上下文 → 返回对应章节
 * 2. 若携带合法 `deploy` 部署透视参数 → 返回部署算账台还原微调参数（若同时带合法 `fromPage`，提供旁侧入口并透传回算账台）
 * 3. 若携带经知识库索引验证的 `fromPage`（及可选 `fromAnchor`）→ 返回该 Wiki 页面对应位置
 * 4. 否则兜底回 `/wiki` 主章节
 */
export function resolveExperienceBackTarget(
  params: URLSearchParams,
  chapter?: { id: string } | null,
): ExperienceBackTarget {
  if (chapter) {
    return {
      to: `/chapters/${chapter.id}`,
      label: `返回第 ${chapter.id} 章`,
    };
  }
  let wikiTarget: { to: string; label: string } | undefined;
  const fromPageRaw = params.get("fromPage")?.trim();
  if (fromPageRaw) {
    const canonical = resolvePageId(fromPageRaw) ?? fromPageRaw;
    const page = findByAlias(canonical);
    if (page) {
      const anchor = sanitizeAnchor(params.get("fromAnchor"));
      wikiTarget = {
        to: `/wiki/${page.id}${anchor ? `#${anchor}` : ""}`,
        label: `返回「${pageDisplayTitle(page)}」`,
      };
    }
  }
  const deployOverlay = parseHardwareDeployOverlayAny(params.get("deploy"));
  if (deployOverlay) {
    const primaryOverlay = extractPrimaryOverlayPayload(deployOverlay);
    const exactModelRestored = canRestoreDeployModelOnReturn(primaryOverlay, params);
    const calcReturnTo = buildCalculatorReturnToFromDeployAny(deployOverlay, params);
    const studio = params.get("studio");
    if (studio && studio.length <= 4096) {
      const q = new URLSearchParams(studio);
      // Keep return navigation inside the workbench. A transport envelope never opens a task or command.
      for (const k of [
        "view",
        "tab",
        "panel",
        "task",
        "case",
        "customModel",
        "id",
        "fromPage",
        "fromAnchor",
        "modelName",
      ])
        q.delete(k);
      if (!q.has("preset")) {
        const custom = sanitizeCompactCustomModelParam(params.get("customModel"));
        if (custom) q.set("customModel", custom);
        else q.set("local", "1");
      }
      const rank = params.get("rank");
      if (rank && /^\d{1,4}$/.test(rank)) q.set("rank", rank);
      return { to: "/tools?" + q, label: "返回推理工作台", ...(wikiTarget ? { secondary: wikiTarget } : {}) };
    }
    if (params.get("fromTools") === "doctor") {
      const doctorQuery = new URLSearchParams();
      doctorQuery.set("tab", "doctor");
      doctorQuery.set("resume", "hardware");
      if (fromPageRaw && /^[a-z0-9][a-z0-9-_]{0,127}$/i.test(fromPageRaw)) {
        doctorQuery.set("fromPage", fromPageRaw);
        const anchor = sanitizeAnchor(params.get("fromAnchor"));
        if (anchor) doctorQuery.set("fromAnchor", anchor);
      }
      return {
        to: `/tools?${doctorQuery.toString()}`,
        label: "返回配置体检台",
        secondary: wikiTarget ?? {
          to: calcReturnTo,
          label: "去部署算账台微调",
        },
      };
    }
    return {
      to: calcReturnTo,
      label: exactModelRestored ? "返回部署算账台微调" : "返回部署算账台（超长自定义模型需重新粘贴）",
      ...(wikiTarget ? { secondary: wikiTarget } : {}),
    };
  }
  if (wikiTarget) return wikiTarget;
  return { to: "/wiki", label: "返回主章节" };
}

export interface ExperienceWikiContextLink {
  to: string;
  pageId: string;
  label: string;
}

function resolveQwenStepWikiCandidates(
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

/**
 * 解析 `/model` 与 `/hardware` 顶栏对应的核心 Wiki 原理页快捷入口：
 * - 不改变 `resolveExperienceBackTarget` 原路返回契约；
 * - 若 `backTarget` 已直接指向同一篇 Wiki 页面，则自动切换至互补核心页或去重，避免顶栏重复。
 */
export function resolveExperienceWikiContextLink({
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
        const stepCandidates = resolveQwenStepWikiCandidates(step, variant);
        candidates.push(...stepCandidates);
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
  } else {
    const deployOverlay = parseHardwareDeployOverlayAny(params.get("deploy"));
    if (deployOverlay) {
      const primaryOverlay = extractPrimaryOverlayPayload(deployOverlay);
      if (isHardwareDeployOverlayV2(deployOverlay) && deployOverlay.mode === "pd") {
        candidates.push(
          { pageId: "pd-disaggregation", shortTitle: "PD 分离" },
          { pageId: "tensor-parallel", shortTitle: "张量并行 TP" },
        );
      } else if (primaryOverlay.ep && primaryOverlay.tp * primaryOverlay.dp > 1) {
        candidates.push(
          { pageId: "expert-parallel", shortTitle: "专家并行 EP" },
          { pageId: "tensor-parallel", shortTitle: "张量并行 TP" },
        );
      } else if (primaryOverlay.pp > 1) {
        candidates.push(
          { pageId: "pipeline-parallel", shortTitle: "流水线并行 PP" },
          { pageId: "tensor-parallel", shortTitle: "张量并行 TP" },
        );
      } else if (primaryOverlay.tp > 1) {
        candidates.push(
          { pageId: "tensor-parallel", shortTitle: "张量并行 TP" },
          { pageId: "hardware-devices", shortTitle: "NPU、板卡与机柜" },
        );
      } else {
        candidates.push(
          { pageId: "kv-cache-memory-profiling", shortTitle: "显存七段账本" },
          { pageId: "hardware-devices", shortTitle: "NPU、板卡与机柜" },
        );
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
  }

  const coveredTargets = new Set<string>();
  for (const existing of [backTarget?.to, backTarget?.secondary?.to]) {
    if (!existing) continue;
    const withoutHash = existing.split("#")[0] ?? existing;
    coveredTargets.add(withoutHash);
  }

  for (const candidate of candidates) {
    const resolved = resolvePageId(candidate.pageId) ?? candidate.pageId;
    const page = findByAlias(resolved);
    if (!page) continue;
    const to = `/wiki/${page.id}`;
    if (coveredTargets.has(to)) continue;
    return {
      to,
      pageId: page.id,
      label: `原理：${candidate.shortTitle}`,
    };
  }
  return null;
}

/**
 * 为 Wiki 正文内指向 `/model` 或 `/hardware` 的站内路由自动附加 `fromPage=${currentId}`，
 * 完整保留原有 query 参数顺序（如 `view=play&segment=28`）与锚点。
 */
export function appendFromPageToExperienceRoute(route: string, currentId?: string): string {
  if (!currentId) return route;
  const hashIdx = route.indexOf("#");
  const withoutHash = hashIdx >= 0 ? route.slice(0, hashIdx) : route;
  const hashPart = hashIdx >= 0 ? route.slice(hashIdx) : "";
  const queryIdx = withoutHash.indexOf("?");
  const pathname = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const queryPart = queryIdx >= 0 ? withoutHash.slice(queryIdx + 1) : "";

  if (pathname !== "/model" && pathname !== "/hardware") return route;
  const sp = new URLSearchParams(queryPart);
  if (sp.has("fromPage")) return route;

  const suffix = `fromPage=${encodeURIComponent(currentId)}`;
  const nextQuery = queryPart ? `${queryPart}&${suffix}` : suffix;
  return `${pathname}?${nextQuery}${hashPart}`;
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
    if (viewId === "layer" && layer && /^(0|3|4)$/.test(layer)) {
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

/** 校验并构建原生硬件 3D 模块的干净参数对象（用于 `mountHardwareExperience`） */
export function buildHardwareExperienceParams(params: URLSearchParams): URLSearchParams {
  const deployOverlay = parseHardwareDeployOverlayAny(params.get("deploy"));
  const primaryOverlay = deployOverlay ? extractPrimaryOverlayPayload(deployOverlay) : null;
  const hardwareModule = params.get("view") === "npu";
  const vendor = params.get("vendor") === "nvidia" ? "nvidia" : "ascend";
  const rawPool = params.get("pool");
  const isPdDecodePool =
    Boolean(deployOverlay && isHardwareDeployOverlayV2(deployOverlay) && deployOverlay.mode === "pd") &&
    rawPool === "decode";
  const selectedCardId =
    isPdDecodePool && deployOverlay && isHardwareDeployOverlayV2(deployOverlay) && deployOverlay.decode
      ? deployOverlay.decode.cardId
      : primaryOverlay?.cardId;
  const rawModel = params.get("model");
  const effectiveModel =
    rawModel && /^[a-z0-9-]+$/.test(rawModel)
      ? rawModel
      : selectedCardId && vendor === "ascend"
        ? getHardwareModelMapping(selectedCardId).hardwareModel
        : null;
  const level = parseHardwareLevel(params, hardwareModule, deployOverlay !== null, deployOverlay);
  const rearAllowed =
    level === "cluster" || level === "pd-overview" || (typeof level === "number" && level <= 2);
  const rawFlow = params.get("flow");
  const rawNode = params.get("node")?.trim();
  const parsedNode = rawNode && /^\d+$/.test(rawNode) ? Number(rawNode) : -1;
  const safeCustomModel =
    primaryOverlay && primaryOverlay.modelKey.startsWith("custom-")
      ? sanitizeCompactCustomModelParam(params.get("customModel"))
      : null;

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
  if (
    deployOverlay &&
    isHardwareDeployOverlayV2(deployOverlay) &&
    deployOverlay.mode === "pd" &&
    (rawPool === "prefill" || rawPool === "decode")
  ) {
    next.set("pool", rawPool);
  }
  if (deployOverlay && Number.isSafeInteger(parsedNode) && parsedNode >= 0 && parsedNode <= 511) {
    next.set("node", String(parsedNode));
  }
  if (deployOverlay) {
    next.set("deploy", encodeHardwareDeployOverlayAny(deployOverlay));
  }
  const rank = params.get("rank");
  if (primaryOverlay && rank && /^\d{1,4}$/.test(rank)) next.set("rank", rank);
  if (safeCustomModel) {
    next.set("customModel", safeCustomModel);
  }
  return next;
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
  const fromPage = params.get("fromPage")?.trim();
  if (fromPage) target.set("fromPage", fromPage);
  const fromAnchor = sanitizeAnchor(params.get("fromAnchor"));
  if (fromAnchor) target.set("fromAnchor", fromAnchor);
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
