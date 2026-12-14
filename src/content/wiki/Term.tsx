import { type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { findByAlias } from "./index";
import { pageDisplayTitle } from "./param-display";

/**
 * 七档证据等级（与 wiki/HANDBOOK.md「读页约定」一致），是全站唯一展示定义。
 */
export const EVIDENCE_LEVELS_INFO = [
  { level: "S", short: "官方文档", long: "官方文档或论文直接支持" },
  { level: "C", short: "源码实证", long: "钉住 commit 的源码行为，可点来源角标核对" },
  { level: "D", short: "推导", long: "由公式、张量形状或并行规则推导得出" },
  { level: "A", short: "教学假设", long: "为讲清楚而作的简化假设，不是上游事实" },
  { level: "I", short: "推断", long: "未被一手来源直接证实，谨慎采信" },
  { level: "M", short: "实测", long: "离线可复现脚本的实测结果" },
  { level: "!", short: "有冲突", long: "版本冲突、实验状态或当前禁配" },
] as const;

const EVIDENCE_LABEL: Record<string, string> = Object.fromEntries(
  EVIDENCE_LEVELS_INFO.map((e) => [e.level, e.long]),
);
const EVIDENCE_SHORT: Record<string, string> = Object.fromEntries(
  EVIDENCE_LEVELS_INFO.map((e) => [e.level, e.short]),
);

const HOVER_ENTER_MS = 140;
const HOVER_LEAVE_GRACE_MS = 80;

/**
 * 术语悬停卡：
 * - 140ms Hover Intent 防阅读误触闪屏；
 * - 80ms 移入卡片宽限期，鼠标从词条移到卡片内阅读绝不瞬间消失；
 * - 视口上下/左右边缘碰撞自动翻转，杜绝裁切；Esc 立即关闭。
 */
export function Term({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title?: string | undefined;
  note?: string | undefined;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [flipTop, setFlipTop] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const cardRef = useRef<HTMLSpanElement | null>(null);
  const enterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cardId = useId();
  const page = findByAlias(id);

  const clearTimers = useCallback(() => {
    if (enterTimerRef.current !== null) {
      clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const scheduleOpen = useCallback(() => {
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    if (open) return;
    if (enterTimerRef.current !== null) clearTimeout(enterTimerRef.current);
    enterTimerRef.current = setTimeout(() => {
      enterTimerRef.current = null;
      setOpen(true);
    }, HOVER_ENTER_MS);
  }, [open]);

  const scheduleClose = useCallback(() => {
    if (enterTimerRef.current !== null) {
      clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
    if (leaveTimerRef.current !== null) clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null;
      setOpen(false);
    }, HOVER_LEAVE_GRACE_MS);
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        clearTimers();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, clearTimers]);

  useLayoutEffect(() => {
    if (!open || !wrapRef.current || typeof window === "undefined") return;
    const rect = wrapRef.current.getBoundingClientRect();
    const cardHeight = cardRef.current?.offsetHeight ?? 150;
    const cardWidth = cardRef.current?.offsetWidth ?? 288;
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    setFlipTop(spaceBelow < cardHeight + 16 && spaceAbove > spaceBelow);
    setAlignRight(rect.left + cardWidth > window.innerWidth - 16 && rect.right > cardWidth);
  }, [open]);

  if (!page) {
    if (import.meta.env.DEV) console.warn(`<Term> 未知 id：${id}`);
    return <>{children ?? id}</>;
  }

  const cardClass = ["wiki-term-card", flipTop ? "is-flip-top" : "", alignRight ? "is-align-right" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <span ref={wrapRef} className="wiki-term-wrap">
      <Link
        className="wiki-term"
        to={`/wiki/${page.id}`}
        title={title}
        aria-describedby={open ? cardId : undefined}
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        onFocus={() => {
          clearTimers();
          setOpen(true);
        }}
        onBlur={scheduleClose}
      >
        {children ?? pageDisplayTitle(page)}
      </Link>
      {open && (
        <span
          ref={cardRef}
          className={cardClass}
          role="tooltip"
          id={cardId}
          onMouseEnter={() => {
            if (leaveTimerRef.current !== null) {
              clearTimeout(leaveTimerRef.current);
              leaveTimerRef.current = null;
            }
          }}
          onMouseLeave={scheduleClose}
        >
          <span className="wiki-term-card-head">
            <strong>{pageDisplayTitle(page)}</strong>
            <EvidenceBadge level={page.evidence} />
          </span>
          {note && <span className="wiki-term-card-note">{note}</span>}
          <span className="wiki-term-card-summary">{page.summary}</span>
        </span>
      )}
    </span>
  );
}

/**
 * 证据角标。`variant="full"` 在字母后带中文短语，用于有空间的地方；
 * 默认只有字母，靠 tooltip 补全（触屏上看不到 tooltip，所以能用 full 就用 full）。
 */
export function EvidenceBadge({ level, variant = "letter" }: { level: string; variant?: "letter" | "full" }) {
  const long = EVIDENCE_LABEL[level] ?? level;
  if (variant === "full") {
    return (
      <span className="wiki-evidence-full" data-level={level} title={long}>
        <span className="wiki-evidence" data-level={level}>
          {level}
        </span>
        {EVIDENCE_SHORT[level] ?? level}
      </span>
    );
  }
  return (
    <span className="wiki-evidence" data-level={level} title={long}>
      {level}
    </span>
  );
}

/** 七档图例。放在知识库首页，让学习者进门先建立这套认知。 */
export function EvidenceLegend() {
  return (
    <dl className="wiki-evidence-legend" data-testid="evidence-legend">
      {EVIDENCE_LEVELS_INFO.map((e) => (
        <div key={e.level}>
          <dt>
            <span className="wiki-evidence" data-level={e.level}>
              {e.level}
            </span>
            {e.short}
          </dt>
          <dd>{e.long}</dd>
        </div>
      ))}
    </dl>
  );
}
