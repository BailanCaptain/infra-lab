import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PendingChatAttachment } from "./chat-controller";

export const SELECTION_MIN_CHARS = 6;
export const SELECTION_MAX_CHARS = 280;
export const EXCLUDED_SELECTION_SELECTOR =
  '.wiki-scene, .wiki-scene-player, .wiki-scene-workbench, .lab-specimen, .ls-trench, [data-testid="lab-specimen-root"], pre, code, button, a, input, textarea, .wiki-sources, .wiki-next, .wiki-ask-dock-wrap';

export interface SelectionRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface ToolbarPosition {
  readonly left: number;
  readonly top: number;
  readonly caretX: number;
  readonly below: boolean;
}

export interface ProseSelectionPayload {
  readonly quote: string;
  readonly sectionTitle: string;
  readonly citationTitle: string;
  readonly sourceIndex: number;
  readonly matchedSourceBadge: string | null;
  readonly rect: SelectionRect;
}

export function buildSelectionQuoteAttachment(params: {
  quote: string;
  pageTitle: string;
  sectionTitle?: string | undefined;
}): PendingChatAttachment {
  const shortTitle = params.pageTitle.split(/[：:]/)[0]?.trim() || params.pageTitle;
  const section = params.sectionTitle?.trim();
  const title = section ? `引用自 §${section} · ${shortTitle}` : `引用自 ${shortTitle}`;
  return {
    title,
    summary: params.quote,
    sanitizedBlock: `> ${params.quote}\n（出处：${title}）`,
  };
}

export function computeToolbarPosition(
  rect: SelectionRect,
  toolbarWidth: number,
  toolbarHeight: number,
  viewportWidth: number,
  headerHeight = 44,
): ToolbarPosition {
  const margin = 12;
  const gap = 8;
  const centerX = rect.left + rect.width / 2;
  const clampedLeft = Math.max(
    margin,
    Math.min(viewportWidth - toolbarWidth - margin, centerX - toolbarWidth / 2),
  );
  const caretX = Math.max(18, Math.min(toolbarWidth - 18, centerX - clampedLeft));
  const below = rect.top - toolbarHeight - gap < headerHeight + 8;
  const top = below ? rect.bottom + gap : rect.top - toolbarHeight - gap;
  return {
    left: Math.round(clampedLeft),
    top: Math.round(top),
    caretX: Math.round(caretX),
    below,
  };
}

function elementFromNode(node: Node | null): Element | null {
  if (!node) return null;
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

export function findNearestPrecedingHeading(node: Node, bodyEl: HTMLElement): string {
  const headings = Array.from(bodyEl.querySelectorAll("h2"));
  let latest = "";
  for (const h of headings) {
    const rel = h.compareDocumentPosition(node);
    if ((rel & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 || (rel & Node.DOCUMENT_POSITION_CONTAINED_BY) !== 0) {
      latest = h.textContent?.trim() ?? "";
    } else {
      break;
    }
  }
  return latest;
}

export function findNearestSourceIndex(
  node: Node,
  sourcesCount: number,
): { sourceIndex: number; badge: string | null } {
  if (sourcesCount <= 0) return { sourceIndex: 0, badge: null };
  const el = elementFromNode(node);
  const block = el?.closest("p, li, blockquote, dd, td") ?? el;
  if (!block) return { sourceIndex: 0, badge: null };

  const badgeEl = block.querySelector<HTMLElement>(
    "[data-testid^='source-cite-'], .wiki-evidence, a.wiki-mark-link",
  );
  const candidateText = badgeEl?.textContent ?? block.textContent ?? "";
  const match = /\[([SCDAIM!])(\d+)\]/.exec(candidateText);
  if (match) {
    const idx = Math.max(0, Math.min(sourcesCount - 1, Number(match[2]) - 1));
    return { sourceIndex: idx, badge: `[${match[1]}${match[2]}]` };
  }
  return { sourceIndex: 0, badge: null };
}

export function extractValidProseSelection(
  selection: Selection | null,
  bodyEl: HTMLElement | null,
  pageTitle: string,
  sourcesCount: number,
): ProseSelectionPayload | null {
  if (!selection || !bodyEl || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const commonEl = elementFromNode(range.commonAncestorContainer);
  const startEl = elementFromNode(range.startContainer);
  const endEl = elementFromNode(range.endContainer);
  if (!commonEl || !startEl || !endEl) return null;
  if (!bodyEl.contains(commonEl) || !bodyEl.contains(startEl) || !bodyEl.contains(endEl)) return null;
  if (
    commonEl.closest(EXCLUDED_SELECTION_SELECTOR) ||
    startEl.closest(EXCLUDED_SELECTION_SELECTOR) ||
    endEl.closest(EXCLUDED_SELECTION_SELECTOR)
  ) {
    return null;
  }
  const quote = selection.toString().replace(/\s+/g, " ").trim();
  if (quote.length < SELECTION_MIN_CHARS || quote.length > SELECTION_MAX_CHARS) return null;

  const clientRects = Array.from(range.getClientRects()).filter((r) => r.width > 4 && r.height > 4);
  const rawRect = clientRects[0] ?? range.getBoundingClientRect();
  if (!rawRect || rawRect.width < 4 || rawRect.height < 4) return null;

  const sectionTitle = findNearestPrecedingHeading(range.startContainer, bodyEl);
  const shortTitle = pageTitle.split(/[：:]/)[0]?.trim() || pageTitle;
  const citationTitle = sectionTitle ? `引用自 §${sectionTitle} · ${shortTitle}` : `引用自 ${shortTitle}`;
  const { sourceIndex, badge } = findNearestSourceIndex(range.commonAncestorContainer, sourcesCount);

  return {
    quote,
    sectionTitle,
    citationTitle,
    sourceIndex,
    matchedSourceBadge: badge,
    rect: {
      left: rawRect.left,
      top: rawRect.top,
      right: rawRect.right,
      bottom: rawRect.bottom,
      width: rawRect.width,
      height: rawRect.height,
    },
  };
}

export interface WikiSelectionToolbarProps {
  bodyRef: RefObject<HTMLElement | null>;
  pageTitle: string;
  pageSourcesCount: number;
  disabled?: boolean | undefined;
  onActiveChange?: ((active: boolean) => void) | undefined;
  onAskSelection: (payload: {
    quote: string;
    sectionTitle: string;
    citationTitle: string;
    sourceIndex: number;
    attachment: PendingChatAttachment;
    trigger: HTMLElement | null;
  }) => void;
  onOpenSource: (sourceIndex: number, trigger: HTMLElement | null) => void;
}

export function WikiSelectionToolbar({
  bodyRef,
  pageTitle,
  pageSourcesCount,
  disabled = false,
  onActiveChange,
  onAskSelection,
  onOpenSource,
}: WikiSelectionToolbarProps) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<ProseSelectionPayload | null>(null);
  const activeRef = useRef<ProseSelectionPayload | null>(null);
  activeRef.current = active;
  const [pos, setPos] = useState<ToolbarPosition | null>(null);
  const [copied, setCopied] = useState(false);

  const clearSelection = useCallback(() => {
    setActive(null);
    setPos(null);
    setCopied(false);
  }, []);

  useEffect(() => {
    onActiveChange?.(Boolean(active));
  }, [active, onActiveChange]);

  useEffect(() => {
    if (disabled) {
      clearSelection();
      return;
    }
    let rafId = 0;
    const inspect = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const next = extractValidProseSelection(
          window.getSelection(),
          bodyRef.current,
          pageTitle,
          pageSourcesCount,
        );
        if (!next) {
          setActive((prev) => (prev ? null : prev));
          return;
        }
        setActive(next);
        setCopied(false);
      });
    };

    const onPointerDown = (event: PointerEvent) => {
      if (toolbarRef.current?.contains(event.target as Node)) return;
      setActive(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") clearSelection();
    };
    const onScrollOrResize = () => {
      if (!activeRef.current) return;
      const next = extractValidProseSelection(
        window.getSelection(),
        bodyRef.current,
        pageTitle,
        pageSourcesCount,
      );
      if (!next || next.rect.bottom < 48 || next.rect.top > window.innerHeight - 12) {
        setActive(null);
        return;
      }
      setActive(next);
    };

    document.addEventListener("pointerup", inspect);
    document.addEventListener("keyup", inspect);
    document.addEventListener("selectionchange", inspect);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScrollOrResize, { passive: true });
    window.addEventListener("resize", onScrollOrResize, { passive: true });

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener("pointerup", inspect);
      document.removeEventListener("keyup", inspect);
      document.removeEventListener("selectionchange", inspect);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScrollOrResize);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [bodyRef, pageTitle, pageSourcesCount, disabled, clearSelection]);

  useLayoutEffect(() => {
    if (!active) {
      setPos(null);
      return;
    }
    const barW = toolbarRef.current?.offsetWidth || 252;
    const barH = toolbarRef.current?.offsetHeight || 28;
    setPos(computeToolbarPosition(active.rect, barW, barH, window.innerWidth));
  }, [active]);

  if (!active) return null;

  const handleAsk = (event: React.MouseEvent<HTMLButtonElement>) => {
    const attachment = buildSelectionQuoteAttachment({
      quote: active.quote,
      pageTitle,
      sectionTitle: active.sectionTitle,
    });
    const payload = {
      quote: active.quote,
      sectionTitle: active.sectionTitle,
      citationTitle: active.citationTitle,
      sourceIndex: active.sourceIndex,
      attachment,
      trigger: event.currentTarget,
    };
    window.getSelection()?.removeAllRanges();
    clearSelection();
    onAskSelection(payload);
  };

  const handleCopy = () => {
    const formatted = `> ${active.quote}\n—— ${active.citationTitle}`;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(formatted).then(
        () => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        },
        () => {},
      );
    }
  };

  const handleSource = (event: React.MouseEvent<HTMLButtonElement>) => {
    const idx = active.sourceIndex;
    window.getSelection()?.removeAllRanges();
    clearSelection();
    onOpenSource(idx, event.currentTarget);
  };

  const style: React.CSSProperties & { "--wiki-sel-caret-x"?: string } = pos
    ? {
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        visibility: "visible",
        "--wiki-sel-caret-x": `${pos.caretX}px`,
      }
    : { left: "-9999px", top: "-9999px", visibility: "hidden" };

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="划词追问工具条"
      data-testid="wiki-selection-toolbar"
      className={`wiki-sel-toolbar${pos?.below ? " is-below" : ""}`}
      style={style}
      onMouseDown={(event) => event.preventDefault()}
    >
      <button
        type="button"
        className="wiki-sel-btn is-primary"
        data-testid="wiki-sel-ask"
        onClick={handleAsk}
      >
        <span className="wiki-sel-spark" aria-hidden="true">
          ✦
        </span>
        <span>问这段机制</span>
      </button>
      <span className="wiki-sel-sep" aria-hidden="true" />
      <button type="button" className="wiki-sel-btn" data-testid="wiki-sel-copy" onClick={handleCopy}>
        {copied ? "已复制 ✓" : "复制引用"}
      </button>
      {pageSourcesCount > 0 && (
        <>
          <span className="wiki-sel-sep" aria-hidden="true" />
          <button
            type="button"
            className="wiki-sel-btn is-source"
            data-testid="wiki-sel-source"
            onClick={handleSource}
          >
            {active.matchedSourceBadge ? `查源码 ${active.matchedSourceBadge}` : "查源码"}
          </button>
        </>
      )}
      <span className="wiki-sel-caret" aria-hidden="true" />
    </div>
  );
}
