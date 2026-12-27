import {
  type CSSProperties,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { DEFAULT_THEME, getTheme, subscribeTheme } from "../../design/theme";
import { DiagramPlayer } from "./DiagramPlayer";
import {
  allowedAttribute,
  captionOf,
  encodeScopeToken,
  LOCAL_ILLUSTRATION_HREF,
  sanitizeDiagram,
} from "./diagram-sanitize";
import { resolveInteractiveDiagram } from "./interactive-diagrams";
import { remapHexForObsidian, type SvgPaintRole, syncObsidianSvgDom } from "./svg-obsidian";
import { lookupBuildTrustedSvg, TRUSTED_SVG_SCOPE_PLACEHOLDER } from "./trusted-svg";
import { WikiEduSandboxErrorBoundary, WikiEduSandboxPlaceholder } from "./WikiEduSandboxShell";

export const PLATE_SETTLED_EVENT = "wiki:plate-settled";
export const MAX_PLATE_AUTO_RETRIES = 2;
const PLATE_RETRY_DELAYS_MS = [450, 1200] as const;

export type PlateLoadStatus = "loading" | "ok" | "error";

export interface PlateImageBoxPercent {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface SvgPlateImageInfo {
  readonly href: string;
  readonly boxPercent: PlateImageBoxPercent | null;
}

/** 从清洗后的 SVG 中提取同源 PLATE `<image href="./wiki-illustrations/...">` 路径与相对画布百分比框。 */
export function extractSvgPlateImages(svg: string | null | undefined): SvgPlateImageInfo[] {
  if (!svg || !/<image\b/i.test(svg)) return [];
  const openTag = svg.match(/<svg\b[^>]*>/i)?.[0] ?? "";
  const vbRaw = openTag.match(/\bviewBox=["']([^"']+)["']/i)?.[1];
  let vb: [number, number, number, number] | null = null;
  if (vbRaw) {
    const parts = vbRaw
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2]! > 0 && parts[3]! > 0) {
      vb = [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
    }
  }
  const results: SvgPlateImageInfo[] = [];
  const seen = new Set<string>();
  for (const match of svg.matchAll(/<image\b([^>]*)>/gi)) {
    const attrs = match[1] ?? "";
    const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1];
    if (!href || !LOCAL_ILLUSTRATION_HREF.test(href) || seen.has(href)) continue;
    seen.add(href);
    let boxPercent: PlateImageBoxPercent | null = null;
    if (vb) {
      const readNum = (name: string, fallback: number) => {
        const raw = attrs.match(new RegExp(`\\b${name}=["'](-?\\d+(?:\\.\\d+)?)["']`, "i"))?.[1];
        const parsed = raw !== undefined ? Number(raw) : fallback;
        return Number.isFinite(parsed) ? parsed : fallback;
      };
      const ix = readNum("x", vb[0]);
      const iy = readNum("y", vb[1]);
      const iw = readNum("width", vb[2]);
      const ih = readNum("height", vb[3]);
      if (iw > 0 && ih > 0) {
        const clamp = (v: number) => Math.max(0, Math.min(100, Number(v.toFixed(2))));
        boxPercent = {
          left: clamp(((ix - vb[0]) / vb[2]) * 100),
          top: clamp(((iy - vb[1]) / vb[3]) * 100),
          width: clamp((iw / vb[2]) * 100),
          height: clamp((ih / vb[3]) * 100),
        };
      }
    }
    results.push({ href, boxPercent });
  }
  return results;
}

/**
 * 复用已通过白名单清洗的 SVG 文本，仅按确定性前缀把作用域 id / url(#id) 重命名为新作用域，
 * 避免 Lightbox 打开时再跑一遍 DOMParser + 全树克隆 + XMLSerializer。
 */
export function reScopeSanitizedSvg(sanitizedSvg: string, fromScopeRaw: string, toScopeRaw: string): string {
  const fromPrefix = `wd-${encodeScopeToken(fromScopeRaw)}-`;
  const toPrefix = `wd-${encodeScopeToken(toScopeRaw)}-`;
  if (fromPrefix === toPrefix) return sanitizedSvg;
  return sanitizedSvg
    .replaceAll(`id="${fromPrefix}`, `id="${toPrefix}`)
    .replaceAll(`id='${fromPrefix}`, `id='${toPrefix}`)
    .replaceAll(`url(#${fromPrefix}`, `url(#${toPrefix}`);
}

/**
 * 将构建期可信 SVG 记录快速实例化到当前组件作用域（跳过浏览器 DOMParser + XMLSerializer）；
 * 任何未经构建插件签章的字符串一律回落到完整 `sanitizeDiagram`。
 */
export function resolveSafeDiagramSvg(svg: string | undefined, scopeRaw: string): string | null {
  if (!svg) return null;
  const trusted = lookupBuildTrustedSvg(svg);
  if (trusted) {
    if (!trusted.hasScopedIds) return trusted.trustedSvg;
    const prefix = `wd-${encodeScopeToken(scopeRaw)}-`;
    return trusted.trustedSvg.replaceAll(TRUSTED_SVG_SCOPE_PLACEHOLDER, prefix);
  }
  return sanitizeDiagram(svg, scopeRaw);
}

const loadedPlateHrefs = new Set<string>();
const preloadedLinkHrefs = new Set<string>();
let activePlateLoadCount = 0;
let plateAnimStyleInjected = false;

type DiagramVisibilityCb = (visible: boolean) => void;
const diagramNearCallbacks = new WeakMap<Element, DiagramVisibilityCb>();
let sharedDiagramNearObserver: IntersectionObserver | null = null;

function observeDiagramNearViewport(el: Element, onVisible: DiagramVisibilityCb): () => void {
  if (typeof IntersectionObserver !== "function") {
    onVisible(true);
    return () => {};
  }
  if (!sharedDiagramNearObserver) {
    sharedDiagramNearObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const cb = diagramNearCallbacks.get(entry.target);
          if (cb && entry.isIntersecting) {
            cb(true);
            sharedDiagramNearObserver?.unobserve(entry.target);
            diagramNearCallbacks.delete(entry.target);
          }
        }
      },
      { rootMargin: "600px 0px" },
    );
  }
  diagramNearCallbacks.set(el, onVisible);
  sharedDiagramNearObserver.observe(el);
  return () => {
    diagramNearCallbacks.delete(el);
    sharedDiagramNearObserver?.unobserve(el);
  };
}

function ensurePlateAnimStyle(): void {
  if (plateAnimStyleInjected || typeof document === "undefined" || !document.head) return;
  if (document.head.querySelector('style[data-wiki-plate-anim="1"]')) {
    plateAnimStyleInjected = true;
    return;
  }
  const style = document.createElement("style");
  style.dataset.wikiPlateAnim = "1";
  style.textContent =
    "@keyframes wikiPlateShimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}";
  document.head.appendChild(style);
  plateAnimStyleInjected = true;
}

function injectHighPriorityPreload(href: string): void {
  if (typeof document === "undefined" || !document.head || preloadedLinkHrefs.has(href)) return;
  preloadedLinkHrefs.add(href);
  const link = document.createElement("link");
  link.rel = "preload";
  link.as = "image";
  link.href = href;
  link.setAttribute("fetchpriority", "high");
  document.head.appendChild(link);
}

function beginPlateLoadTrack(): () => void {
  activePlateLoadCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activePlateLoadCount = Math.max(0, activePlateLoadCount - 1);
    if (activePlateLoadCount === 0 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(PLATE_SETTLED_EVENT));
    }
  };
}

function withRetryQuery(href: string, retryCount: number, nonce: number): string {
  if (retryCount <= 0 && nonce <= 0) return href;
  const sep = href.includes("?") ? "&" : "?";
  return `${href}${sep}retry=${retryCount}-${nonce}`;
}

function usePlateImageStatus(
  plateImages: readonly SvgPlateImageInfo[],
  hostRef: RefObject<HTMLDivElement | null>,
  opts?: { readonly nearViewport?: boolean; readonly priorityPreload?: boolean },
): {
  readonly status: PlateLoadStatus;
  readonly retryAttempt: number;
  readonly retry: () => void;
} {
  const nearViewport = opts?.nearViewport ?? true;
  const priorityPreload = opts?.priorityPreload ?? false;
  const plateKey = useMemo(() => plateImages.map((item) => item.href).join("|"), [plateImages]);
  const allKnownLoaded =
    plateImages.length === 0 ||
    typeof window === "undefined" ||
    plateImages.every((item) => loadedPlateHrefs.has(item.href));

  const [status, setStatus] = useState<PlateLoadStatus>(() => (allKnownLoaded ? "ok" : "loading"));
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [manualNonce, setManualNonce] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: plateKey captures the exact set of plate hrefs
  useEffect(() => {
    if (plateImages.length === 0) {
      setStatus("ok");
      return;
    }
    if (plateImages.every((item) => loadedPlateHrefs.has(item.href))) {
      setStatus("ok");
      return;
    }
    // Defer offscreen below-the-fold plate image scheduling until approaching the viewport (600px margin).
    if (!nearViewport && !priorityPreload) {
      return;
    }

    ensurePlateAnimStyle();
    setStatus("loading");

    let cancelled = false;
    let attempt = 0;
    let retryTimer: number | undefined;
    const activeImages: HTMLImageElement[] = [];
    const domCleanups: Array<() => void> = [];
    const releaseTrack = beginPlateLoadTrack();

    const syncLiveSvgImages = (retryNum: number, nonce: number) => {
      const host = hostRef.current;
      if (!host) return;
      const svgImages = host.querySelectorAll<SVGImageElement>("svg image");
      for (const el of svgImages) {
        const origHref = el.dataset.origHref ?? el.getAttribute("href") ?? "";
        if (!origHref || !LOCAL_ILLUSTRATION_HREF.test(origHref)) continue;
        if (!el.dataset.origHref) el.dataset.origHref = origHref;
        const targetHref = withRetryQuery(origHref, retryNum, nonce);
        if (el.getAttribute("href") !== targetHref) {
          el.setAttribute("href", targetHref);
        }
      }
    };

    const runAttempt = (currentAttempt: number) => {
      if (cancelled) return;
      setRetryAttempt(currentAttempt);
      if (currentAttempt > 0 || manualNonce > 0) {
        syncLiveSvgImages(currentAttempt, manualNonce);
      }

      const pending = new Set(plateImages.map((item) => item.href).filter((h) => !loadedPlateHrefs.has(h)));
      if (pending.size === 0) {
        releaseTrack();
        setStatus("ok");
        return;
      }

      let failedThisAttempt = false;
      const onAssetLoaded = (href: string) => {
        if (cancelled) return;
        loadedPlateHrefs.add(href);
        pending.delete(href);
        if (pending.size === 0) {
          releaseTrack();
          setStatus("ok");
        }
      };

      const onAssetFailed = () => {
        if (cancelled || failedThisAttempt) return;
        failedThisAttempt = true;
        if (currentAttempt < MAX_PLATE_AUTO_RETRIES) {
          const delay = PLATE_RETRY_DELAYS_MS[currentAttempt] ?? 1200;
          attempt = currentAttempt + 1;
          retryTimer = window.setTimeout(() => runAttempt(attempt), delay);
        } else {
          releaseTrack();
          setStatus("error");
        }
      };

      for (const item of plateImages) {
        if (loadedPlateHrefs.has(item.href)) continue;
        const requestHref = withRetryQuery(item.href, currentAttempt, manualNonce);
        if (priorityPreload && currentAttempt === 0 && manualNonce === 0) {
          injectHighPriorityPreload(item.href);
        }
        const img = new window.Image();
        img.decoding = "async";
        if (priorityPreload) {
          try {
            (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = "high";
          } catch {
            // Ignore browsers without fetchPriority property support.
          }
        }
        img.onload = () => onAssetLoaded(item.href);
        img.onerror = onAssetFailed;
        img.src = requestHref;
        activeImages.push(img);
        if (img.complete && img.naturalWidth > 0) {
          onAssetLoaded(item.href);
        }
      }

      // Also hook live SVG <image> elements so browser decode completions reflect immediately.
      const host = hostRef.current;
      if (host) {
        for (const svgImg of host.querySelectorAll<SVGImageElement>("svg image")) {
          const origHref = svgImg.dataset.origHref ?? svgImg.getAttribute("href") ?? "";
          if (!origHref || !pending.has(origHref)) continue;
          const handleSvgLoad = () => onAssetLoaded(origHref);
          svgImg.addEventListener("load", handleSvgLoad, { once: true });
          domCleanups.push(() => svgImg.removeEventListener("load", handleSvgLoad));
        }
      }
    };

    runAttempt(0);

    return () => {
      cancelled = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      for (const img of activeImages) {
        img.onload = null;
        img.onerror = null;
      }
      for (const cleanup of domCleanups) cleanup();
      releaseTrack();
    };
  }, [plateKey, manualNonce, hostRef, nearViewport, priorityPreload]);

  const retry = useCallback(() => {
    for (const item of plateImages) loadedPlateHrefs.delete(item.href);
    setRetryAttempt(0);
    setStatus("loading");
    setManualNonce((n) => n + 1);
  }, [plateImages]);

  return { status, retryAttempt, retry };
}

export {
  allowedAttribute,
  captionOf,
  remapHexForObsidian,
  type SvgPaintRole,
  sanitizeDiagram,
  syncObsidianSvgDom,
};

export interface ScrollHintState {
  readonly scrollable: boolean;
  readonly atEnd: boolean;
}

export interface ScrollHintHostLike {
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly scrollLeft: number;
  readonly children: ArrayLike<Element>;
}

export interface ResizeObserverLike {
  observe(target: Element): void;
  disconnect(): void;
}

const IDLE_SCROLL_HINT: ScrollHintState = { scrollable: false, atEnd: false };

function defaultResizeObserverFactory(callback: () => void): ResizeObserverLike | null {
  return typeof ResizeObserver === "function" ? new ResizeObserver(callback) : null;
}

/**
 * 以实际滚动宿主 DOM 节点为观察生命周期：
 * 交互分支与静态分支切换（或同宿主内部替换 SVG 子节点）时，立即断开旧节点、重测新宿主并绑定新观察器。
 */
export function createScrollHintController<THost extends ScrollHintHostLike = HTMLDivElement>(
  createObserver: (callback: () => void) => ResizeObserverLike | null = defaultResizeObserverFactory,
) {
  let host: THost | null = null;
  let observer: ResizeObserverLike | null = null;
  let state: ScrollHintState = IDLE_SCROLL_HINT;
  const listeners = new Set<() => void>();
  const hostRef: { current: THost | null } = { current: null };

  const setNextState = (next: ScrollHintState) => {
    if (state.scrollable === next.scrollable && state.atEnd === next.atEnd) return;
    state = next;
    for (const listener of listeners) listener();
  };

  const measure = () => {
    if (!host) {
      setNextState(IDLE_SCROLL_HINT);
      return;
    }
    const slack = host.scrollWidth - host.clientWidth;
    setNextState({
      scrollable: slack > 1,
      atEnd: slack > 1 && host.scrollLeft >= slack - 1,
    });
  };

  const disconnect = () => {
    if (!observer) return;
    observer.disconnect();
    observer = null;
  };

  const rebind = () => {
    disconnect();
    measure();
    if (!host) return;
    const nextObserver = createObserver(measure);
    if (!nextObserver) return;
    observer = nextObserver;
    nextObserver.observe(host as unknown as Element);
    for (let i = 0; i < host.children.length; i++) {
      const child = host.children[i];
      if (child) nextObserver.observe(child);
    }
  };

  const ref = (node: THost | null): void => {
    if (host === node) return;
    host = node;
    hostRef.current = node;
    rebind();
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const getSnapshot = () => state;

  return {
    ref,
    hostRef,
    measure,
    rebind,
    subscribe,
    getSnapshot,
  };
}

/**
 * 画布放不下整张图时要让读者知道能横拖：手机上图按 1:1 显示（缩到容器宽只有 316px，
 * 图里的字会掉到 4 px 左右，根本读不了），放不下的部分留在画布里横向滚。
 * 是否真的放不下要量出来——窄图在手机上也放得下，不该挂提示。
 */
function useScrollHint(safe: string | null, enabled: boolean) {
  const controllerRef = useRef<ReturnType<typeof createScrollHintController<HTMLDivElement>> | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createScrollHintController<HTMLDivElement>();
  }
  const controller = controllerRef.current;
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const ref = useCallback(
    (node: HTMLDivElement | null) => {
      if (enabledRef.current) {
        controller.ref(node);
      } else {
        controller.hostRef.current = node;
      }
    },
    [controller],
  );

  // 同一宿主内 safe 变化或进入可视预热区（600px margin）时再测量并绑定观察器，避免屏外图破坏 content-visibility: auto。
  // biome-ignore lint/correctness/useExhaustiveDependencies: safe 与 enabled 变更驱动重绑观察器
  useLayoutEffect(() => {
    if (!enabled) return;
    if (controller.hostRef.current) {
      controller.ref(controller.hostRef.current);
      controller.rebind();
    }
  }, [controller, safe, enabled]);

  useEffect(() => () => controller.ref(null), [controller]);

  return {
    ref,
    hostRef: controller.hostRef,
    ...state,
    onScroll: controller.measure,
  };
}

export interface LightboxView {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

export interface LightboxBounds {
  readonly stageWidth: number;
  readonly stageHeight: number;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
}

export function clampLightboxScale(next: number): number {
  return Math.min(4, Math.max(0.5, Math.round(next * 1000) / 1000));
}

/** 按舞台与画布尺寸夹紧平移边界，防止拖拽或偏心缩出时将整张 SVG 移出视口。 */
export function clampLightboxView(view: LightboxView, bounds?: LightboxBounds | null): LightboxView {
  const scale = clampLightboxScale(view.scale);
  if (
    !bounds ||
    bounds.stageWidth <= 0 ||
    bounds.stageHeight <= 0 ||
    bounds.canvasWidth <= 0 ||
    bounds.canvasHeight <= 0
  ) {
    return { scale, x: view.x, y: view.y };
  }
  const scaledW = bounds.canvasWidth * scale;
  const scaledH = bounds.canvasHeight * scale;
  const slackX = Math.min(80, bounds.stageWidth * 0.12);
  const slackY = Math.min(80, bounds.stageHeight * 0.12);
  const maxPanX =
    scaledW > bounds.stageWidth
      ? (scaledW - bounds.stageWidth) / 2 + slackX
      : Math.max(0, (bounds.stageWidth - scaledW) / 2);
  const maxPanY =
    scaledH > bounds.stageHeight
      ? (scaledH - bounds.stageHeight) / 2 + slackY
      : Math.max(0, (bounds.stageHeight - scaledH) / 2);
  return {
    scale,
    x: Math.round(Math.min(maxPanX, Math.max(-maxPanX, view.x)) * 100) / 100,
    y: Math.round(Math.min(maxPanY, Math.max(-maxPanY, view.y)) * 100) / 100,
  };
}

/** 以鼠标光标为锚点的指数光学缩放，确保缩放前后光标下方画布点位零漂移并受边界夹紧保护。 */
export function zoomLightboxAroundPoint(
  view: LightboxView,
  rawNextScale: number,
  cursorX: number,
  cursorY: number,
  centerX: number,
  centerY: number,
  bounds?: LightboxBounds | null,
): LightboxView {
  const nextScale = clampLightboxScale(rawNextScale);
  if (nextScale === view.scale) return clampLightboxView(view, bounds);
  const ratio = nextScale / view.scale;
  const px = cursorX - centerX;
  const py = cursorY - centerY;
  return clampLightboxView(
    {
      scale: nextScale,
      x: Math.round((px - (px - view.x) * ratio) * 100) / 100,
      y: Math.round((py - (py - view.y) * ratio) * 100) / 100,
    },
    bounds,
  );
}

function svgIntrinsicDimensions(svg: string | undefined): { width: number; height: number | null } | null {
  if (!svg) return null;
  const openTag = svg.match(/<svg\b[^>]*>/i)?.[0];
  if (!openTag) return null;
  const vb = openTag.match(/\bviewBox=["']([^"']+)["']/i)?.[1];
  if (vb) {
    const parts = vb
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4 && Number.isFinite(parts[2]) && parts[2]! > 0) {
      const h = Number.isFinite(parts[3]) && parts[3]! > 0 ? parts[3]! : null;
      return { width: parts[2]!, height: h };
    }
  }
  const w = openTag.match(/\bwidth=["']([0-9.]+)(?:px)?["']/i)?.[1];
  if (w) {
    const num = Number(w);
    if (Number.isFinite(num) && num > 0) {
      const hRaw = openTag.match(/\bheight=["']([0-9.]+)(?:px)?["']/i)?.[1];
      const hNum = hRaw ? Number(hRaw) : Number.NaN;
      return { width: num, height: Number.isFinite(hNum) && hNum > 0 ? hNum : null };
    }
  }
  return null;
}

function DiagramLightbox({
  id,
  caption,
  svg,
  safeSvg,
  scopeId,
  onClose,
}: {
  id: string;
  caption: string;
  svg: string;
  safeSvg?: string | null | undefined;
  scopeId: string;
  onClose: () => void;
}) {
  const [view, setView] = useState<LightboxView>({ scale: 1, x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const safeLightbox = useMemo(
    () =>
      safeSvg
        ? reScopeSanitizedSvg(safeSvg, `${id}::${scopeId}`, `${id}::${scopeId}-lb`)
        : resolveSafeDiagramSvg(svg, `${id}::${scopeId}-lb`),
    [safeSvg, svg, id, scopeId],
  );
  const html = useMemo(() => ({ __html: safeLightbox ?? "" }), [safeLightbox]);
  const theme = useSyncExternalStore(subscribeTheme, getTheme, () => DEFAULT_THEME);
  const isDark = theme === "basalt";

  // biome-ignore lint/correctness/useExhaustiveDependencies: safeLightbox updates injected SVG DOM before dark theme remapping
  useLayoutEffect(() => {
    syncObsidianSvgDom(canvasRef.current, isDark);
  }, [safeLightbox, isDark]);

  const measureBounds = useCallback((): LightboxBounds | null => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return null;
    return {
      stageWidth: stage.clientWidth,
      stageHeight: stage.clientHeight,
      canvasWidth: canvas.offsetWidth,
      canvasHeight: canvas.offsetHeight,
    };
  }, []);

  useLayoutEffect(() => {
    const bounds = measureBounds();
    if (!bounds?.canvasWidth || !bounds.canvasHeight) return;
    const scale = Math.min(
      1,
      bounds.stageWidth / bounds.canvasWidth,
      bounds.stageHeight / bounds.canvasHeight,
    );
    if (scale < 1) setView({ scale: clampLightboxScale(scale), x: 0, y: 0 });
  }, [measureBounds]);

  const zoomAtCenter = (factor: number) => {
    const bounds = measureBounds();
    setView((prev) => zoomLightboxAroundPoint(prev, prev.scale * factor, 0, 0, 0, 0, bounds));
  };

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rawDelta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 240 : e.deltaY;
      const clampedDelta = Math.max(-220, Math.min(220, rawDelta));
      const factor = Math.exp(-clampedDelta * 0.0022);
      const rect = stage.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const canvas = canvasRef.current;
      const bounds: LightboxBounds | null = canvas
        ? {
            stageWidth: rect.width,
            stageHeight: rect.height,
            canvasWidth: canvas.offsetWidth,
            canvasHeight: canvas.offsetHeight,
          }
        : null;
      setView((prev) =>
        zoomLightboxAroundPoint(prev, prev.scale * factor, e.clientX, e.clientY, centerX, centerY, bounds),
      );
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    closeBtnRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      const stage = stageRef.current;
      const canvas = canvasRef.current;
      const bounds: LightboxBounds | null =
        stage && canvas
          ? {
              stageWidth: stage.clientWidth,
              stageHeight: stage.clientHeight,
              canvasWidth: canvas.offsetWidth,
              canvasHeight: canvas.offsetHeight,
            }
          : null;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setView((prev) => zoomLightboxAroundPoint(prev, prev.scale * 1.25, 0, 0, 0, 0, bounds));
      } else if (e.key === "-") {
        e.preventDefault();
        setView((prev) => zoomLightboxAroundPoint(prev, prev.scale / 1.25, 0, 0, 0, 0, bounds));
      } else if (e.key === "0") {
        e.preventDefault();
        setView({ scale: 1, x: 0, y: 0 });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  if (typeof document === "undefined" || !safeLightbox) return null;

  return createPortal(
    <div
      className="wiki-diagram-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={caption || id}
      data-testid={`diagram-lightbox-${id}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="w-bar wiki-diagram-lightbox-hud">
        <p className="w-title w-trunc">{caption || id}</p>
        <div className="w-row">
          <button type="button" className="w-btn" aria-label="缩小" onClick={() => zoomAtCenter(1 / 1.25)}>
            −
          </button>
          <button
            type="button"
            className="w-btn"
            aria-label="重置为 1:1"
            onClick={() => setView({ scale: 1, x: 0, y: 0 })}
          >
            {Math.round(view.scale * 100)}%
          </button>
          <button type="button" className="w-btn" aria-label="放大" onClick={() => zoomAtCenter(1.25)}>
            +
          </button>
          <button
            ref={closeBtnRef}
            type="button"
            className="w-btn"
            aria-label="关闭大图预览"
            onClick={onClose}
          >
            ✕ 关闭
          </button>
        </div>
      </div>
      <div
        ref={stageRef}
        role="application"
        aria-label="可缩放拖拽的大图画布"
        className="wiki-diagram-lightbox-stage"
        data-dragging={dragging || undefined}
        onDoubleClick={(e) => {
          const stage = stageRef.current;
          if (!stage) return;
          if (view.scale > 1.08) {
            setView({ scale: 1, x: 0, y: 0 });
            return;
          }
          const rect = stage.getBoundingClientRect();
          const bounds = measureBounds();
          setView((prev) =>
            zoomLightboxAroundPoint(
              prev,
              2,
              e.clientX,
              e.clientY,
              rect.left + rect.width / 2,
              rect.top + rect.height / 2,
              bounds,
            ),
          );
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
          dragStartRef.current = { x: e.clientX, y: e.clientY, ox: view.x, oy: view.y };
        }}
        onPointerMove={(e) => {
          const start = dragStartRef.current;
          if (!start) return;
          const nextX = start.ox + (e.clientX - start.x);
          const nextY = start.oy + (e.clientY - start.y);
          const bounds = measureBounds();
          setView((prev) => clampLightboxView({ ...prev, x: nextX, y: nextY }, bounds));
        }}
        onPointerUp={(e) => {
          if (dragStartRef.current) {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            dragStartRef.current = null;
            setDragging(false);
          }
        }}
        onPointerCancel={() => {
          dragStartRef.current = null;
          setDragging(false);
        }}
      >
        <div
          ref={canvasRef}
          className="wiki-diagram-lightbox-canvas"
          style={{
            transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`,
            transformOrigin: "center center",
            willChange: dragging ? "transform" : undefined,
          }}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitizeDiagram 按白名单重建并隔离作用域 id
          dangerouslySetInnerHTML={html}
        />
      </div>
      <p className="wiki-diagram-lightbox-tip">滚轮光标锚定缩放 · 双击 2× · 按住拖拽平移 · Esc 关闭</p>
    </div>,
    document.body,
  );
}

export function WikiDiagram({
  id,
  svg,
  allowInteractive = false,
  priority = false,
  onOpenEvidence,
}: {
  id: string;
  svg: string | undefined;
  /** 默认关闭；仅正式知识阅读页显式开启，且须匹配注册表审定 SVG 版本指纹 */
  allowInteractive?: boolean | undefined;
  /** 首张图或首屏插图标记：仅首图注入高优先级 WebP preload，其余屏外插图交由浏览器原生调度 */
  priority?: boolean | undefined;
  /** 仅正式知识阅读页显式传入；Review 等未发布预览不传此入口，不显示证据动作 */
  onOpenEvidence?: ((diagramId: string, trigger: HTMLElement | null) => void) | undefined;
}) {
  const instanceId = useId();
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const figureRef = useRef<HTMLElement | null>(null);
  const zoomTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [nearViewport, setNearViewport] = useState<boolean>(
    () => priority || typeof IntersectionObserver !== "function",
  );
  useEffect(() => {
    if (nearViewport) return;
    const el = figureRef.current;
    if (!el) return;
    return observeDiagramNearViewport(el, () => setNearViewport(true));
  }, [nearViewport]);
  const theme = useSyncExternalStore(subscribeTheme, getTheme, () => DEFAULT_THEME);
  const isDark = theme === "basalt";
  const safe = useMemo(() => resolveSafeDiagramSvg(svg, `${id}::${instanceId}`), [svg, id, instanceId]);
  const plateImages = useMemo(() => extractSvgPlateImages(safe), [safe]);
  const hasRasterPlate = plateImages.length > 0;
  const interactive = useMemo(
    () => resolveInteractiveDiagram({ id, svg, allowInteractive }),
    [id, svg, allowInteractive],
  );
  // React 19 只要 {__html} 换了个对象就重写 innerHTML：滚动提示的状态一变，整张 SVG 就被重新注入，
  // 分镜播放器裁好的画布和飞到一半的块都会被冲掉。对象跟着 safe 走，图没变就不重写。
  const html = useMemo(() => ({ __html: safe ?? "" }), [safe]);
  const intrinsicDims = useMemo(() => svgIntrinsicDimensions(svg), [svg]);
  const intrinsicWidth = intrinsicDims?.width ?? null;
  const intrinsicHeight = intrinsicDims?.height ?? null;
  const caption = svg ? captionOf(svg) : "";
  const hint = useScrollHint(safe, nearViewport || Boolean(interactive));
  const plateState = usePlateImageStatus(plateImages, hint.hostRef, {
    nearViewport,
    priorityPreload: priority,
  });
  const InteractiveComponent = interactive?.Component;

  // Apply non-destructive Obsidian Night paint remapping to static SVGs while keeping <image> plates 100% un-inverted.
  // Offscreen diagrams stay untouched (preserving content-visibility: auto) until approaching within 600px of viewport.
  // biome-ignore lint/correctness/useExhaustiveDependencies: safe & InteractiveComponent determine when SVG host DOM changes
  useLayoutEffect(() => {
    if (InteractiveComponent || !nearViewport) return;
    syncObsidianSvgDom(hint.hostRef.current, isDark);
  }, [safe, isDark, InteractiveComponent, hint.hostRef, nearViewport]);

  if (!safe) {
    // 图缺了要看得出来，不能静静地少一张图
    return (
      <figure className="wiki-diagram wiki-diagram-failed" data-diagram={id}>
        <figcaption>这张图（{id}）没能渲染。</figcaption>
      </figure>
    );
  }
  const minReadableWidth =
    intrinsicWidth !== null && intrinsicWidth > 0
      ? Math.min(Math.ceil(intrinsicWidth), Math.round(intrinsicWidth * 0.84))
      : null;
  const figureStyle =
    !InteractiveComponent && intrinsicWidth !== null && intrinsicWidth > 0 && minReadableWidth !== null
      ? ({
          "--diagram-svg-width": `${Math.ceil(intrinsicWidth)}px`,
          "--diagram-min-width": `${minReadableWidth}px`,
          "--diagram-frame-width": `${Math.max(680, Math.ceil(intrinsicWidth))}px`,
          contentVisibility: "auto",
          ...(intrinsicHeight !== null && intrinsicHeight > 0
            ? { containIntrinsicSize: `auto ${Math.ceil(intrinsicHeight + 76)}px` }
            : {}),
        } as CSSProperties)
      : undefined;
  const closeLightbox = () => {
    setLightboxOpen(false);
    zoomTriggerRef.current?.focus();
  };
  const primaryPlateBox = plateImages[0]?.boxPercent ?? null;
  const overlayBoxStyle: CSSProperties = primaryPlateBox
    ? {
        position: "absolute",
        left: `${primaryPlateBox.left}%`,
        top: `${primaryPlateBox.top}%`,
        width: `${primaryPlateBox.width}%`,
        height: `${primaryPlateBox.height}%`,
      }
    : {
        position: "absolute",
        inset: "18% 8% 22% 8%",
      };
  return (
    <figure
      ref={figureRef}
      className="wiki-diagram"
      style={figureStyle}
      data-diagram={id}
      data-status={hasRasterPlate ? plateState.status : "ok"}
      data-plate={hasRasterPlate ? "true" : undefined}
      data-plate-loading={
        hasRasterPlate && (nearViewport || priority) && plateState.status === "loading" ? "true" : undefined
      }
      data-interactive={InteractiveComponent ? "true" : undefined}
      data-scrollable={hint.scrollable || undefined}
      data-at-end={hint.atEnd || undefined}
    >
      {hint.scrollable && (
        // 提示放在画布上方：读者先看到它，才不会以为图被裁了
        <p className="w-tag is-border wiki-diagram-hint" data-testid="diagram-scroll-hint">
          <span aria-hidden="true">⇄</span> 图比屏幕宽，左右滑动看全图
        </p>
      )}
      {interactive && InteractiveComponent ? (
        <WikiEduSandboxErrorBoundary
          id={id}
          safeSvg={safe}
          fallback={
            <WikiEduSandboxPlaceholder
              entry={interactive}
              safeSvg={safe}
              caption={caption}
              scrollRef={hint.ref}
              scrollable={hint.scrollable}
              onScroll={hint.onScroll}
              loadFailed
            />
          }
        >
          <Suspense
            fallback={
              <WikiEduSandboxPlaceholder
                entry={interactive}
                safeSvg={safe}
                caption={caption}
                scrollRef={hint.ref}
                scrollable={hint.scrollable}
                onScroll={hint.onScroll}
              />
            }
          >
            <InteractiveComponent
              id={id}
              safeSvg={safe}
              caption={caption}
              scrollRef={hint.ref}
              scrollable={hint.scrollable}
              onScroll={hint.onScroll}
            />
          </Suspense>
        </WikiEduSandboxErrorBoundary>
      ) : (
        <>
          {/* 画布外再包一层：右边缘那道渐隐挂在这一层上，只压住画布，不盖提示和图说明 */}
          <div className="wiki-diagram-canvas">
            <div
              className="wiki-diagram-svg"
              ref={hint.ref}
              onScroll={hint.onScroll}
              style={
                hasRasterPlate
                  ? {
                      opacity: plateState.status === "loading" ? 0.35 : 1,
                      transition: "opacity 220ms ease",
                    }
                  : undefined
              }
              // 画布能横滚时它就是一个可聚焦的滚动区：键盘用户也要能左右看
              {...(hint.scrollable ? { tabIndex: 0, role: "group", "aria-label": caption || id } : {})}
              // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitizeDiagram 按白名单重建，只留几何与排版
              dangerouslySetInnerHTML={html}
            />
            {hasRasterPlate && plateState.status === "loading" && (
              <div
                className="wiki-diagram-plate-skeleton"
                role="status"
                aria-live="polite"
                data-testid={`diagram-plate-loading-${id}`}
                style={{
                  ...overlayBoxStyle,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  borderRadius: 8,
                  border: "1px dashed var(--color-line, rgba(128,128,128,0.28))",
                  background:
                    "linear-gradient(90deg, var(--color-surface, rgba(128,128,128,0.08)) 25%, var(--color-surface-elevated, rgba(128,128,128,0.16)) 50%, var(--color-surface, rgba(128,128,128,0.08)) 75%)",
                  backgroundSize: "200% 100%",
                  animation: "wikiPlateShimmer 1.4s ease-in-out infinite",
                  pointerEvents: "none",
                }}
              >
                <span
                  style={{
                    fontSize: "var(--text-caption, 13px)",
                    color: "var(--color-ink-muted, #66716d)",
                    background: "var(--color-canvas, #f7f6f2)",
                    padding: "4px 10px",
                    borderRadius: 999,
                    border: "1px solid var(--color-line, rgba(128,128,128,0.22))",
                  }}
                >
                  {plateState.retryAttempt > 0
                    ? `插图加载较慢，正在重试 (${plateState.retryAttempt}/${MAX_PLATE_AUTO_RETRIES})…`
                    : "插图加载中…"}
                </span>
              </div>
            )}
            {hasRasterPlate && plateState.status === "error" && (
              <div
                className="wiki-diagram-plate-error"
                role="alert"
                data-testid={`diagram-plate-error-${id}`}
                style={{
                  ...overlayBoxStyle,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 10,
                  padding: 16,
                  borderRadius: 8,
                  border: "1px solid var(--color-line-strong, rgba(181,66,55,0.4))",
                  background: "color-mix(in srgb, var(--color-surface, #f7f6f2) 92%, transparent)",
                  textAlign: "center",
                }}
              >
                <span style={{ fontSize: "var(--text-compact, 14px)", color: "var(--color-ink, inherit)" }}>
                  插图加载失败（网络波动或连接中断）
                </span>
                <button
                  type="button"
                  className="w-btn"
                  data-testid={`diagram-retry-${id}`}
                  onClick={plateState.retry}
                >
                  点击重试
                </button>
              </div>
            )}
          </div>
          {/* 分镜图（exchanges）一次显示一格、块沿箭头飞；普通图这里什么也不渲染 */}
          <DiagramPlayer id={id} host={hint.hostRef} svg={safe} />
        </>
      )}
      {caption ? <figcaption>{caption}</figcaption> : null}
      {(!InteractiveComponent || onOpenEvidence) && (
        <div className="w-bar wiki-diagram-foot">
          {!InteractiveComponent && (
            <button
              ref={zoomTriggerRef}
              type="button"
              className="w-btn"
              data-testid={`diagram-zoom-${id}`}
              onClick={() => setLightboxOpen(true)}
            >
              <span aria-hidden="true">⤢</span> 放大看全图
            </button>
          )}
          {onOpenEvidence && (
            <button
              type="button"
              className="w-btn"
              data-testid={`diagram-evidence-${id}`}
              onClick={(event) => onOpenEvidence(id, event.currentTarget)}
            >
              对照源码
            </button>
          )}
        </div>
      )}
      {lightboxOpen && svg && !InteractiveComponent ? (
        <DiagramLightbox
          id={id}
          caption={caption}
          svg={svg}
          safeSvg={safe}
          scopeId={instanceId}
          onClose={closeLightbox}
        />
      ) : null}
    </figure>
  );
}
