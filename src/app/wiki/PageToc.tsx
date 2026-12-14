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
 * 滚动时当前所在的小节。滚到页底时，末尾几节挤在最后一屏、顶不到视口上方：刚从目录点过去的那一节
 * 还在视口里就算它，否则算最后一节。
 */
export function useActiveHeading(headings: PageHeading[]): string | null {
  const [active, setActive] = useState<string | null>(null);
  const { hash } = useLocation();
  const jumped = fragmentId(hash);
  useEffect(() => {
    if (headings.length === 0) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const doc = document.documentElement;
      const atBottom = window.innerHeight + window.scrollY >= doc.scrollHeight - 2;
      let current: string | null = null;
      for (const h of headings) {
        const el = document.getElementById(h.id);
        if (!el || el.getClientRects().length === 0) continue;
        const line = Number.parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
        if (el.getBoundingClientRect().top <= line + ACTIVE_SLACK) current = h.id;
      }
      if (atBottom && current) {
        const target = headings.some((h) => h.id === jumped) ? document.getElementById(jumped) : null;
        const top = target && target.getClientRects().length > 0 ? target.getBoundingClientRect().top : -1;
        const lastVisible = [...headings].reverse().find((h) => {
          const node = document.getElementById(h.id);
          return node !== null && node.getClientRects().length > 0;
        });
        current = top >= 0 && top < window.innerHeight ? jumped : (lastVisible?.id ?? current);
      }
      setActive(current);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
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
