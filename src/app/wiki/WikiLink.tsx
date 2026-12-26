import type { ReactNode } from "react";
import { Link, useInRouterContext } from "react-router";
import { fragmentId } from "../../content/wiki/anchors";
import { findByAlias, resolvePageId } from "../../content/wiki/index";
import {
  isPlainPrimaryLinkClick,
  type LinkClickLike,
  rewriteRelativeLink,
  routePathOf,
} from "../../content/wiki/links";
import { pageDisplayTitle } from "../../content/wiki/param-display";

export { isPlainPrimaryLinkClick, type LinkClickLike };

/**
 * 为指向 3D 模型/硬件体验页或推理工作台（`/model`、`/hardware`、`/tools`）的站内链接补挂 `fromPage`
 * （及可选 `fromAnchor`）溯源参数，与 `qwen-frame.ts` / `workbenchHandoffStore.ts` 保持语义一致，
 * 避免 `AppShell`/`WikiLink`/`CompiledHastView` 静态引入 `qwen-frame` → `hardwareDeployOverlay` → `sim-*` 依赖链。
 */
export function appendFromPageToExperienceRoute(
  route: string,
  currentId?: string,
  fromAnchor?: string,
): string {
  if (!currentId) return route;
  const hasHashPrefix = route.startsWith("#/");
  const inner = hasHashPrefix ? route.slice(1) : route;
  const hashIdx = inner.indexOf("#");
  const withoutHash = hashIdx >= 0 ? inner.slice(0, hashIdx) : inner;
  const hashPart = hashIdx >= 0 ? inner.slice(hashIdx) : "";
  const queryIdx = withoutHash.indexOf("?");
  const pathname = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const queryPart = queryIdx >= 0 ? withoutHash.slice(queryIdx + 1) : "";

  if (pathname !== "/model" && pathname !== "/hardware" && pathname !== "/tools") return route;
  const sp = new URLSearchParams(queryPart);
  if (sp.has("fromPage")) return route;

  const extraParts = [`fromPage=${encodeURIComponent(currentId)}`];
  const cleanAnchor = fromAnchor?.trim().replace(/^#+/, "");
  if (cleanAnchor && !sp.has("fromAnchor")) {
    extraParts.push(`fromAnchor=${encodeURIComponent(cleanAnchor)}`);
  }
  const nextQuery = queryPart ? `${queryPart}&${extraParts.join("&")}` : extraParts.join("&");
  return `${hasHashPrefix ? "#" : ""}${pathname}?${nextQuery}${hashPart}`;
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
  const fallbackHref = to.startsWith("#/") ? appendFromPageToExperienceRoute(to, currentId) : to;
  return (
    <a
      href={fallbackHref}
      title={effectiveTitle}
      {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
    >
      {children}
    </a>
  );
}
