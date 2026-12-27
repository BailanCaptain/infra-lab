import { repoSourceUrl } from "./evidence-controller";
import { inlineRawSourceHref, type RepoRef, rawSourceHref } from "./refs";

export function pageHref(id: string): string {
  return `#/wiki/${id}`;
}

/** `repo@commit:path#L起-L止` → GitHub blob 链接；未知仓库返回 null。 */
export function sourceUrl(ref: RepoRef): string | null {
  return repoSourceUrl(ref);
}

/**
 * 正文里的相对 markdown 链接改写成 hash 路由，`#锚点` 跟着带过去（锚点规则见 anchors.ts）。
 * 站点是 hash 路由，页内的裸 `#锚点` 会被当成路径；传了当前页 id 就挂到当前页上。
 * 外链、站内路由与绝对路径原样返回。
 */
export function rewriteRelativeLink(href: string, currentId?: string): string {
  if (href.startsWith("raw:")) return inlineRawSourceHref(href) ?? "";
  if (/^[a-z]+:/i.test(href) || href.startsWith("#/") || href.startsWith("/")) return href;
  if (href.startsWith("#")) return currentId ? `${pageHref(currentId)}${href}` : href;
  const cut = href.indexOf("#");
  const path = cut < 0 ? href : href.slice(0, cut);
  const fragment = cut < 0 ? "" : href.slice(cut);
  const rawMatch = /(?:^|\/)raw\/(sha256-[a-f0-9]{64}\.md)$/.exec(path);
  if (rawMatch) {
    const mapped = rawSourceHref(`raw:${rawMatch[1]}${fragment || "#L1"}`);
    if (mapped) return mapped;
  }
  if (!path.endsWith(".md")) return href;
  const file = path.slice(path.lastIndexOf("/") + 1, -".md".length);
  return `${pageHref(file)}${fragment}`;
}

/**
 * `#/wiki/x#frag` → `/wiki/x#frag`：react-router `<Link to>` 要的是路由路径，不带 hash 路由的 `#`。
 * 不是站内路由（外链、纯页内锚点）就返回 null，调用方照常渲染原生 <a>。
 */
export function routePathOf(href: string): string | null {
  return href.startsWith("#/") ? href.slice(1) : null;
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
