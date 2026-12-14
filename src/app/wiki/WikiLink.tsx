import type { ReactNode } from "react";
import { Link, useInRouterContext } from "react-router";
import { fragmentId } from "../../content/wiki/anchors";
import { findByAlias, resolvePageId, rewriteRelativeLink, routePathOf } from "../../content/wiki/index";
import { pageDisplayTitle } from "../../content/wiki/param-display";

/**
 * 为指向 3D 模型/硬件体验页的站内链接补挂 `fromPage` 溯源参数（与 `qwen-frame.ts` 保持语义完全一致，
 * 避免 `AppShell`/`WikiLink`/`CompiledHastView` 静态引入 `qwen-frame` → `hardwareDeployOverlay` → `sim-*` 799 KB 依赖链）。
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

export function expandAncestorDetails(target: Element): void {
  for (let el: Element | null = target; el; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement) el.open = true;
    if (el instanceof HTMLElement && el.classList.contains("wiki-sidenote")) {
      el.dataset.open = "true";
      const slug = el.dataset.sidenoteId;
      const root = el.closest(".wiki-body") ?? document;
      if (slug) {
        for (const btn of root.querySelectorAll<HTMLElement>(
          `.wiki-sidenote-ref[data-sidenote-id="${CSS.escape(slug)}"]`,
        )) {
          btn.setAttribute("aria-expanded", "true");
        }
      }
    }
  }
}

const anchorHighlightTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

/** 给锚点落地标题加上 1.8s 的暖色左栏高亮，重复对齐时不叠加旧计时器 */
function flashAnchorTarget(el: Element): void {
  const prev = anchorHighlightTimers.get(el);
  if (prev !== undefined) clearTimeout(prev);
  el.classList.add("is-anchor-target");
  const timer = setTimeout(() => {
    el.classList.remove("is-anchor-target");
    anchorHighlightTimers.delete(el);
  }, 1800);
  anchorHighlightTimers.set(el, timer);
}

/** 滚到 `#锚点` 对应的标题或批注角标所在段落；命中收起的折叠区时先自动展开 */
export function scrollToWikiFragment(hash: string, options?: { readonly highlight?: boolean }): boolean {
  const id = fragmentId(hash);
  if (!id) return false;
  const target = document.getElementById(id);
  if (!target) return false;
  expandAncestorDetails(target);
  const isSidenoteRef = target.classList.contains("wiki-sidenote-ref");
  const scrollTarget = isSidenoteRef
    ? (target.closest("p,li,blockquote,td,h1,h2,h3,h4,h5,h6") ?? target)
    : target.classList.contains("wiki-legacy-anchor")
      ? (target.closest("h1,h2,h3,h4,h5,h6") ?? target)
      : target;
  scrollTarget.scrollIntoView(isSidenoteRef ? { block: "center" } : { block: "start" });
  if (options?.highlight !== false) {
    flashAnchorTarget(scrollTarget);
    if (isSidenoteRef && scrollTarget !== target) {
      flashAnchorTarget(target);
    }
  }
  return true;
}

/** 仅当路由 ID 命中旧 ID 且与规范 ID 不同时生成 replace 跳转目标，原样保留 query 与中文/编码锚点 */
export function canonicalWikiRedirectTarget(
  routeId: string | undefined,
  canonicalId: string | undefined,
  location: { search: string; hash: string },
): { pathname: string; search: string; hash: string } | null {
  if (!routeId || !canonicalId || canonicalId === routeId) return null;
  return {
    pathname: `/wiki/${canonicalId}`,
    search: location.search,
    hash: location.hash,
  };
}

export interface LinkClickLike {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** 仅未阻止的普通主键激活（含键盘 Enter 合成的 button===0 无修饰点击）允许在当前窗口滚动或展开折叠区 */
export function isPlainPrimaryLinkClick(event: LinkClickLike): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export function WikiContentLink({
  href,
  currentId,
  title,
  children,
}: {
  href?: string | undefined;
  currentId?: string | undefined;
  title?: string | undefined;
  children?: ReactNode;
}) {
  const inRouter = useInRouterContext();
  const to = rewriteRelativeLink(href ?? "", currentId);
  const route = routePathOf(to);
  const effectiveRoute = route ? appendFromPageToExperienceRoute(route, currentId) : null;
  const routePageRawId = route?.startsWith("/wiki/")
    ? route.slice("/wiki/".length).split(/[?#]/)[0]
    : undefined;
  const resolvedTarget = routePageRawId
    ? findByAlias(resolvePageId(routePageRawId) ?? routePageRawId)
    : undefined;
  const effectiveTitle = title ?? (resolvedTarget ? pageDisplayTitle(resolvedTarget) : undefined);
  const fragmentIndex = to.startsWith("#/") ? to.indexOf("#", 1) : -1;
  const targetFragment = fragmentIndex > 0 ? to.slice(fragmentIndex) : "";
  if (effectiveRoute && inRouter) {
    return (
      <Link
        to={effectiveRoute}
        title={effectiveTitle}
        onClick={(event) => {
          if (!isPlainPrimaryLinkClick(event)) return;
          if (!targetFragment) {
            requestAnimationFrame(() => {
              document.getElementById("main-content")?.scrollTo?.({ top: 0 });
              window.scrollTo?.({ top: 0 });
            });
            return;
          }
          // 仅同页跳转（浏览器不触发跨页重载）时立即补展开与滚动；跨页跳转交给目标页 Article 在内容就绪后对齐
          const isSamePage =
            !routePageRawId || routePageRawId === currentId || resolvedTarget?.id === currentId;
          if (isSamePage) {
            requestAnimationFrame(() => {
              scrollToWikiFragment(targetFragment);
            });
          }
        }}
      >
        {children}
      </Link>
    );
  }
  const external = /^https?:/i.test(to) || to.startsWith("./wiki-raw/");
  return (
    <a href={to} title={effectiveTitle} {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>
      {children}
    </a>
  );
}
