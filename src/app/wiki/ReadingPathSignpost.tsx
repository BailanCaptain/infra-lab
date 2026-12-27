import { ArrowLeft, ArrowRight } from "lucide-react";
import { type RefObject, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { getBootstrapReaderMeta } from "../../content/wiki/reader-bootstrap";
import type { ReadingStopContext } from "../../content/wiki/reading-paths";
import "../../design/reading-path.css";

function getLiveWikiPageCount(): number {
  return new Set(Object.values(getBootstrapReaderMeta().canonicalByRouteId)).size;
}

/** 页面 ID → 展示标题；缺省时退回页面 ID，保证路标在目录数据未到位时仍可读 */
export type ReadingTitleOf = (pageId: string) => string;

const fallbackTitle: ReadingTitleOf = (pageId) => pageId;
const SOURCE_SECTION_ID = "对照源码";

/** 唯一出口路标插在哪个 H2 之前：显式 `extensionStart`，缺省时为「对照源码」 */
export function resolveExitAnchorId(context: ReadingStopContext): string {
  return context.stop.extensionStart ?? SOURCE_SECTION_ID;
}

function stopHref(pageId: string): string {
  return `/wiki/${pageId}`;
}

/** 顺读主干 40 站正文顶部的发丝线上下文条：幕次、站序与上一站/下一站 */
export function ReadingPathRibbon({
  context,
  titleOf = fallbackTitle,
}: {
  context: ReadingStopContext;
  titleOf?: ReadingTitleOf | undefined;
}) {
  const { act, index, total, prev, next } = context;
  return (
    <nav className="reading-path-ribbon" data-testid="reading-path-ribbon" aria-label="顺读主干位置">
      <span className="reading-path-ribbon-pos">
        <span className="reading-path-ribbon-act">第 {act.number} 幕</span>
        <span aria-hidden="true">·</span>
        <span>
          顺读 {index + 1} / {total}
        </span>
      </span>
      <span className="reading-path-ribbon-links">
        {prev ? (
          <Link to={stopHref(prev.id)} title={titleOf(prev.id)} data-testid="reading-path-prev">
            <ArrowLeft size={12} aria-hidden="true" /> 上一站
          </Link>
        ) : (
          <span className="reading-path-ribbon-muted">起点</span>
        )}
        {next ? (
          <Link to={stopHref(next.id)} title={titleOf(next.id)} data-testid="reading-path-next">
            下一站 <ArrowRight size={12} aria-hidden="true" />
          </Link>
        ) : (
          <span className="reading-path-ribbon-muted">终点</span>
        )}
      </span>
    </nav>
  );
}

export function findExitAnchor(body: HTMLElement, headingId: string): HTMLElement | null {
  const heading = [...body.querySelectorAll<HTMLHeadingElement>("h2[id]")].find((h) => h.id === headingId);
  if (!heading) return null;
  // 「对照源码」等默认折叠区的 H2 可能位于 <details> 摘要内：路标放在整个折叠块之前，不插进摘要里。
  const folded = heading.closest("details");
  return folded && body.contains(folded) && folded !== body ? folded : heading;
}

export interface ExitObserverLike {
  observe(target: Node, options?: MutationObserverInit): void;
  disconnect(): void;
}

/**
 * 将出口路标宿主节点插入目标 H2（或其外层 `<details>`）之前，并同时监听子树结构与 `id` 属性变化。
 * 返回宿主节点与幂等清理函数。
 */
export function mountExitSignpostHost(
  body: HTMLElement,
  anchorId: string,
  createHost: () => HTMLElement = () => document.createElement("div"),
  createObserver: (cb: () => void) => ExitObserverLike = (cb) => new MutationObserver(cb),
): { host: HTMLElement; dispose: () => void } {
  const el = createHost();
  el.className = "reading-path-exit-host";
  const place = () => {
    const anchor = findExitAnchor(body, anchorId);
    if (!anchor?.parentNode) {
      if (el.isConnected) el.remove();
      return;
    }
    if (el.nextSibling === anchor && el.parentNode === anchor.parentNode) return;
    anchor.parentNode.insertBefore(el, anchor);
  };
  place();
  const observer = createObserver(place);
  observer.observe(body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["id"],
  });
  return {
    host: el,
    dispose: () => {
      observer.disconnect();
      el.remove();
    },
  };
}

/** 出口路标纯展示卡片（由 Portal 挂载到目标 H2 之前） */
export function ReadingPathExitCard({
  context,
  titleOf = fallbackTitle,
}: {
  context: ReadingStopContext;
  titleOf?: ReadingTitleOf | undefined;
}) {
  const { stop, next, index, total } = context;
  const anchorId = resolveExitAnchorId(context);
  const isFinal = !next;
  return (
    <aside
      className={`reading-path-exit${isFinal ? " is-final" : ""}`}
      data-testid="reading-path-exit"
      data-exit-anchor={anchorId}
      aria-label={isFinal ? "顺读主干完成" : "核心问题已闭环"}
    >
      <p className="reading-path-exit-eyebrow">
        {isFinal ? `八幕 ${total} 站顺读完成` : `核心问题已闭环（第 ${index + 1} / ${total} 站）`}
      </p>
      <p className="reading-path-exit-question">{stop.question}</p>
      {next ? (
        <Link className="reading-path-exit-next" to={stopHref(next.id)} data-testid="reading-path-exit-next">
          顺读下一站：{titleOf(next.id)} <ArrowRight size={14} aria-hidden="true" />
        </Link>
      ) : (
        <Link
          className="reading-path-exit-next"
          to="/?section=toc&mode=all"
          data-testid="reading-path-exit-next"
        >
          回到全书目录，按 {getLiveWikiPageCount()} 篇图鉴继续深读 <ArrowRight size={14} aria-hidden="true" />
        </Link>
      )}
      <p className="reading-path-exit-note">
        {isFinal
          ? "以下为源码对照与证据出处，按需展开核对"
          : "以下为工程变体与部署延伸，顺读者可直接前往下一站，或继续深读"}
      </p>
    </aside>
  );
}

/**
 * 核心问题闭环后的唯一温和出口：在 `extensionStart` 指向的 H2（末站为「对照源码」）之前插入一条
 * 上下发丝线路标。只插入导航，不折叠、不隐藏其后的工程延伸正文，Ctrl+F 与深链保持原样。
 */
export function ReadingPathExitSignpost({
  context,
  bodyRef,
  titleOf = fallbackTitle,
}: {
  context: ReadingStopContext;
  bodyRef: RefObject<HTMLElement | null>;
  titleOf?: ReadingTitleOf | undefined;
}) {
  const anchorId = resolveExitAnchorId(context);
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const { host: el, dispose } = mountExitSignpostHost(body, anchorId);
    setHost(el);
    return () => {
      dispose();
      setHost(null);
    };
  }, [bodyRef, anchorId]);

  if (!host) return null;
  return createPortal(<ReadingPathExitCard context={context} titleOf={titleOf} />, host);
}
