/**
 * 本页目录：长页（H2 ≥ 4）在正文右侧提供 sticky 大纲导航，短页不渲染。
 *
 * 标题和 id 从渲染好的正文里读：id 只由 anchors.ts 生成一次，这里不再算第二遍。
 * 跳转走和正文锚点链接同一条路：改 hash，由阅读页的 hash 副作用滚过去。
 */
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { fragmentId } from "../../content/wiki/anchors";

export type PageHeading = { id: string; text: string; level: 2 | 3 };

/** H2 不到这个数的短页不显示导航 */
export const TOC_MIN_H2 = 4;

/**
 * 当前小节：标题顶边到了它的 scroll-margin-top（点目录跳过去时停的位置，wiki.css 定）再往下
 * 这么多像素以内，就算进入了这一节。以前是固定的 96px：点「对照源码」跳过去后，紧跟在下面的
 * H3「版本差异」也在 96px 以内，高亮落到了 H3 上。
 */
const ACTIVE_SLACK = 8;

export interface CachedHeadingThreshold {
  readonly id: string;
  readonly docTop: number;
  readonly threshold: number;
}

export interface HeadingThresholdSnapshot {
  readonly entries: readonly CachedHeadingThreshold[];
  readonly byId: ReadonlyMap<string, CachedHeadingThreshold>;
  readonly isMonotonic: boolean;
  readonly docScrollHeight: number;
  readonly viewportHeight: number;
}

/**
 * Pure O(log H) binary search over cached document-space heading thresholds (0 DOM reads on scroll).
 * Preserves exact scroll-margin-top + bottom-of-page + clicked-anchor semantics.
 */
export function resolveActiveHeadingFromSnapshot(
  snapshot: HeadingThresholdSnapshot,
  scrollY: number,
  jumped: string,
): string | null {
  const { entries, byId, isMonotonic, docScrollHeight, viewportHeight } = snapshot;
  if (entries.length === 0) return null;

  let current: string | null = null;
  if (isMonotonic) {
    let lo = 0;
    let hi = entries.length - 1;
    let matchIdx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (scrollY >= entries[mid]!.threshold) {
        matchIdx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (matchIdx >= 0) current = entries[matchIdx]!.id;
  } else {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!;
      if (scrollY >= entry.threshold) current = entry.id;
    }
  }

  const atBottom = viewportHeight + scrollY >= docScrollHeight - 2;
  if (atBottom && current) {
    const jumpedEntry = jumped ? byId.get(jumped) : undefined;
    const jumpedViewportTop = jumpedEntry ? jumpedEntry.docTop - scrollY : -1;
    const lastVisible = entries[entries.length - 1];
    current =
      jumpedViewportTop >= 0 && jumpedViewportTop < viewportHeight ? jumped : (lastVisible?.id ?? current);
  }
  return current;
}

function measureHeadingThresholds(headings: readonly PageHeading[]): HeadingThresholdSnapshot {
  const scrollY = window.scrollY;
  const entries: CachedHeadingThreshold[] = [];
  const byId = new Map<string, CachedHeadingThreshold>();
  let isMonotonic = true;
  let prevThreshold = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < headings.length; i++) {
    const h = headings[i]!;
    const el = document.getElementById(h.id);
    if (!el || el.getClientRects().length === 0) continue;
    const line = Number.parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    const docTop = el.getBoundingClientRect().top + scrollY;
    const threshold = docTop - line - ACTIVE_SLACK;
    if (threshold < prevThreshold) isMonotonic = false;
    prevThreshold = threshold;
    const entry: CachedHeadingThreshold = { id: h.id, docTop, threshold };
    entries.push(entry);
    byId.set(h.id, entry);
  }

  return {
    entries,
    byId,
    isMonotonic,
    docScrollHeight: document.documentElement.scrollHeight,
    viewportHeight: window.innerHeight,
  };
}

/** 从渲染好的正文里取带 id 的 H2/H3；证据角标不算标题文字 */
export function readHeadings(body: HTMLElement): PageHeading[] {
  return [...body.querySelectorAll<HTMLHeadingElement>("h2[id], h3[id]")].map((h) => {
    const copy = h.cloneNode(true) as HTMLElement;
    for (const mark of copy.querySelectorAll(".wiki-evidence, .wiki-mark-link, abbr")) mark.remove();
    return { id: h.id, text: (copy.textContent ?? "").trim(), level: h.tagName === "H2" ? 2 : 3 };
  });
}

export function hasPageToc(headings: PageHeading[]): boolean {
  return headings.filter((h) => h.level === 2).length >= TOC_MIN_H2;
}

/**
 * 滚动时当前所在的小节：缓存每个可见标题的文档坐标阈值，滚屏 rAF 内仅 O(log H) 二分查表（0 次 DOM 布局读取）。
 * 并在正文变更、字体就绪、窗口尺寸变更、details 折叠展开、图片/场景撑开（ResizeObserver）时全量失效重测。
 */
export function useActiveHeading(headings: PageHeading[]): string | null {
  const [active, setActive] = useState<string | null>(null);
  const { hash } = useLocation();
  const jumped = fragmentId(hash);
  useEffect(() => {
    if (headings.length === 0) {
      setActive(null);
      return;
    }
    let alive = true;
    let raf = 0;
    let snapshot: HeadingThresholdSnapshot | null = null;
    let dirty = true;

    const evaluate = () => {
      raf = 0;
      if (!alive) return;
      if (dirty || !snapshot) {
        snapshot = measureHeadingThresholds(headings);
        dirty = false;
      }
      const next = resolveActiveHeadingFromSnapshot(snapshot, window.scrollY, jumped);
      setActive((prev) => (prev === next ? prev : next));
    };

    const scheduleScroll = () => {
      if (!raf) raf = requestAnimationFrame(evaluate);
    };

    const invalidateAndSchedule = () => {
      dirty = true;
      if (!raf) raf = requestAnimationFrame(evaluate);
    };

    evaluate();
    window.addEventListener("scroll", scheduleScroll, { passive: true });
    window.addEventListener("resize", invalidateAndSchedule);
    document.addEventListener("toggle", invalidateAndSchedule, true);

    const bodyEl = document.querySelector<HTMLElement>('[data-testid="wiki-body"]');
    bodyEl?.addEventListener("load", invalidateAndSchedule, true);
    const resizeObserver =
      bodyEl && typeof ResizeObserver === "function" ? new ResizeObserver(invalidateAndSchedule) : null;
    if (bodyEl && resizeObserver) {
      resizeObserver.observe(bodyEl);
    }

    void document.fonts?.ready.then(() => {
      if (alive) invalidateAndSchedule();
    });

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", scheduleScroll);
      window.removeEventListener("resize", invalidateAndSchedule);
      document.removeEventListener("toggle", invalidateAndSchedule, true);
      bodyEl?.removeEventListener("load", invalidateAndSchedule, true);
      resizeObserver?.disconnect();
    };
  }, [headings, jumped]);
  return active;
}

type ListProps = {
  pageId: string;
  pathname?: string;
  headings: PageHeading[];
  active: string | null;
  scrollTo: (hash: string) => void;
  onPick?: () => void;
};

function TocList({ pageId, pathname, headings, active, scrollTo, onPick }: ListProps) {
  const { search, hash } = useLocation();
  return (
    <ol className="wiki-pagetoc-list">
      {headings.map((h) => (
        <li key={h.id} className={`is-h${h.level}`}>
          <Link
            to={{ pathname: pathname ?? `/wiki/${pageId}`, search, hash: `#${h.id}` }}
            className={h.id === active ? "wiki-pagetoc-link is-active" : "wiki-pagetoc-link"}
            aria-current={h.id === active ? "location" : undefined}
            onClick={() => {
              // hash 没变时路由不更新，阅读页的滚动副作用不会再跑：自己滚回去
              if (fragmentId(hash) === h.id) scrollTo(`#${h.id}`);
              onPick?.();
            }}
          >
            {h.text}
          </Link>
        </li>
      ))}
    </ol>
  );
}

type Props = {
  pageId: string;
  pathname?: string;
  headings: PageHeading[];
  scrollTo: (hash: string) => void;
};

/** 宽屏：正文右侧 sticky 导航 */
export function PageTocSide(props: Props) {
  const active = useActiveHeading(props.headings);
  return (
    <nav className="wiki-pagetoc-side" aria-label="本页目录" data-testid="pagetoc-side">
      <div className="wiki-pagetoc-title">本页目录</div>
      <TocList {...props} active={active} />
    </nav>
  );
}
