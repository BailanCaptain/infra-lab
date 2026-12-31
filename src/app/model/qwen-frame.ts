import { findByAlias, resolvePageId } from "../../content/wiki/index";
import { pageDisplayTitle } from "../../content/wiki/param-display";
import { normalizeSupportedPdConnector } from "../../sim/pareto/a3/trace/types";
import {
  type ExperienceBackTarget,
  type ExperienceWikiContextLink,
  type HardwareLevelParam,
  parseQwenStep,
  resolveModelEdition,
  resolveQwenStepWikiCandidates,
  resolveQwenVariant,
  sanitizeAnchor,
} from "./experienceFrameLite";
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

export {
  buildCatalogHrefFromNative,
  buildHardwareNonDeployParams,
  buildModelExperienceParams,
  buildModelSwitchTo,
  buildModelTabTo,
  type ExperienceBackTarget,
  type ExperienceWikiContextLink,
  type HardwareLevelParam,
  type ModelEdition,
  type ModelViewId,
  parseLegacyGlmSegment,
  parseQwenStep,
  type QwenVariant,
  resolveModelEdition,
  resolveQwenVariant,
  sanitizeAnchor,
  syncGlmSegmentSearchParams,
  syncQwenStepSearchParams,
  syncQwenVariantSearchParams,
} from "./experienceFrameLite";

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

/**
 * 解析顶栏「原路返回」目标：
 * 1. 若处于课程章节上下文 → 返回对应章节
 * 2. 若携带合法 `deploy` 部署透视参数 → 返回推理工作台还原微调参数（若同时带合法 `fromPage`，提供旁侧入口并透传回工作台）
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
    const requested = primaryOverlay.calc?.rawConnector;
    const notice =
      isHardwareDeployOverlayV2(deployOverlay) &&
      deployOverlay.mode === "pd" &&
      requested &&
      !normalizeSupportedPdConnector(requested)
        ? { deploymentNotice: `${requested} 不受支持，仿真与导出已阻断。图中连接仅作示意。` }
        : {};
    const exactModelRestored = canRestoreDeployModelOnReturn(primaryOverlay, params);
    const calcReturnBase = buildCalculatorReturnToFromDeployAny(deployOverlay, params);
    const rank = params.get("rank");
    const validRank = rank && /^\d{1,4}$/.test(rank) ? rank : null;
    const rawPool = params.get("pool")?.trim().toLowerCase();
    const validPool = rawPool === "prefill" || rawPool === "decode" ? rawPool : null;
    const calcReturnTo = (() => {
      if (!validRank && !validPool) return calcReturnBase;
      const idx = calcReturnBase.indexOf("?");
      const next = new URLSearchParams(idx >= 0 ? calcReturnBase.slice(idx + 1) : "");
      if (validRank && !next.has("rank")) next.set("rank", validRank);
      if (validPool) next.set("pool", validPool);
      return `/tools?${next.toString()}`;
    })();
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
      // Ignore legacy `studio=local=1` markers so they never clobber lossless `deploy` return URLs.
      const hasMeaningfulStudioParams = [...q.keys()].some((k) => k !== "local");
      if (hasMeaningfulStudioParams) {
        if (!q.has("preset")) {
          const custom = sanitizeCompactCustomModelParam(params.get("customModel"));
          if (custom) q.set("customModel", custom);
        }
        if (validRank) q.set("rank", validRank);
        if (validPool) q.set("pool", validPool);
        return {
          to: `/tools?${q.toString()}`,
          label: "返回推理工作台",
          ...notice,
          ...(wikiTarget ? { secondary: wikiTarget } : {}),
        };
      }
    }
    return {
      to: calcReturnTo,
      ...notice,
      label: exactModelRestored ? "返回推理工作台" : "返回推理工作台（超长自定义模型需重新粘贴）",
      ...(wikiTarget ? { secondary: wikiTarget } : {}),
    };
  }
  if (wikiTarget) return wikiTarget;
  return { to: "/wiki", label: "返回主章节" };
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
