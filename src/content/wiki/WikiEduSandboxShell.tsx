import type { CSSProperties, KeyboardEvent, ReactNode, Ref } from "react";
import { Component, useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import "../../design/lab-specimen.css";
import { DEFAULT_THEME, getTheme, subscribeTheme } from "../../design/theme";
import { syncObsidianSvgDom } from "./svg-obsidian";

export type EduSandboxMode = "sandbox" | "svg";
export type EduBadgeTone = "default" | "accent" | "warn" | "danger";

export interface InteractiveDiagramProps {
  readonly id: string;
  readonly safeSvg: string;
  readonly caption: string;
  readonly scrollRef: Ref<HTMLDivElement>;
  readonly scrollable: boolean;
  readonly onScroll: () => void;
}

const RANGE_NATIVE_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

export function shouldPassKeyToRangeInput(target: unknown, key: string): boolean {
  const isInput =
    (typeof HTMLInputElement !== "undefined" && target instanceof HTMLInputElement) ||
    (typeof target === "object" &&
      target !== null &&
      "tagName" in target &&
      (target as { tagName?: string }).tagName === "INPUT");
  return isInput && RANGE_NATIVE_KEYS.has(key);
}

export interface WikiEduSandboxShellProps {
  readonly id: string;
  readonly caption: string;
  readonly safeSvg: string;
  readonly mode: EduSandboxMode;
  readonly onToggleMode: (next: EduSandboxMode) => void;
  readonly scrollRef: Ref<HTMLDivElement>;
  readonly scrollable: boolean;
  readonly onScroll: () => void;
  readonly kickerTag: string;
  readonly kickerTitle: string;
  readonly question: ReactNode;
  readonly toolbarLabel: string;
  readonly onToolbarKeyDown?: ((event: KeyboardEvent<HTMLElement>) => void) | undefined;
  readonly toolbar: ReactNode;
  readonly children: ReactNode;
  readonly takeawayBadge: string;
  readonly takeawayTone?: EduBadgeTone | undefined;
  readonly takeaway: ReactNode;
  readonly kpi: string;
  readonly detailsSummary: string;
  readonly detailsContent: ReactNode;
  readonly extraRootAttrs?: Readonly<Record<string, string | number | undefined>> | undefined;
  readonly useTokenVariables?: boolean | undefined;
}

const STATIC_BTN_IDLE_TOKEN_STYLE = {
  background: "var(--color-surface-elevated)",
  borderColor: "var(--color-line)",
  color: "var(--color-ink)",
} as const;

const STATIC_BTN_ACTIVE_TOKEN_STYLE = {
  background: "var(--color-ink)",
  borderColor: "var(--color-ink)",
  color: "var(--color-ink-inverse)",
} as const;

export function eduBtnStyle(active: boolean, kind: "dark" | "teal" | "accent" = "teal") {
  if (!active) {
    return STATIC_BTN_IDLE_TOKEN_STYLE;
  }
  const bg =
    kind === "dark"
      ? "var(--color-ink)"
      : kind === "accent"
        ? "var(--color-accent)"
        : "var(--color-reader-accent)";
  return { background: bg, borderColor: bg, color: "var(--color-ink-inverse)" } as const;
}

const NON_TEXT_INPUT_TYPES = new Set(["range", "button", "checkbox", "radio", "reset", "submit"]);

export function isTextEntryTarget(target: unknown): boolean {
  if (typeof target !== "object" || target === null) return false;
  const el = target as { tagName?: string; type?: string; isContentEditable?: boolean };
  if (el.isContentEditable === true) return true;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const inputType = typeof el.type === "string" ? el.type.toLowerCase() : "text";
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  return false;
}

/** 剥离组件内部研发编号前缀（如「母版 A · 」「母版 B · 」），对外只保留面向读者的机制分类标签。 */
export function formatSandboxKickerTag(tag: string): string {
  const cleaned = tag.replace(/^母版\s*[A-Za-z/]+\s*[·•]\s*/, "").trim();
  return cleaned || tag;
}

export function WikiEduSandboxShell({
  id,
  caption,
  safeSvg,
  mode,
  onToggleMode,
  scrollRef,
  scrollable,
  onScroll,
  kickerTag,
  kickerTitle,
  question,
  toolbarLabel,
  onToolbarKeyDown,
  toolbar,
  children,
  takeawayBadge,
  takeawayTone = "default",
  takeaway,
  kpi,
  detailsSummary,
  detailsContent,
  extraRootAttrs,
  useTokenVariables = true,
}: WikiEduSandboxShellProps) {
  const html = useMemo(() => ({ __html: safeSvg }), [safeSvg]);
  const isSvg = mode === "svg";
  const theme = useSyncExternalStore(subscribeTheme, getTheme, () => DEFAULT_THEME);
  const isDark = theme === "basalt";
  const staticHostRef = useRef<HTMLDivElement | null>(null);
  const assignStaticHostRef = useCallback(
    (node: HTMLDivElement | null) => {
      staticHostRef.current = node;
      if (typeof scrollRef === "function") {
        scrollRef(node);
      } else if (scrollRef && typeof scrollRef === "object") {
        (scrollRef as { current: HTMLDivElement | null }).current = node;
      }
    },
    [scrollRef],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: safeSvg and isSvg dictate when static SVG DOM remounts
  useLayoutEffect(() => {
    if (!isSvg) return;
    syncObsidianSvgDom(staticHostRef.current, isDark);
  }, [isSvg, safeSvg, isDark]);
  const idleBtnStyle = STATIC_BTN_IDLE_TOKEN_STYLE;
  const activeBtnStyle = STATIC_BTN_ACTIVE_TOKEN_STYLE;
  void useTokenVariables;

  const handleRootKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTextEntryTarget(event.target)) return;
    if (event.key === "0" || event.key === "Escape") {
      event.preventDefault();
      onToggleMode("svg");
    }
  };

  return (
    <section
      aria-label={kickerTitle}
      className="w-card is-flush is-surface w-col wiki-diagram-interactive wiki-edu-card"
      data-testid="interactive-diagram-root"
      data-diagram-id={id}
      data-mode={mode}
      onKeyDown={handleRootKeyDown}
      {...extraRootAttrs}
    >
      <div className="w-head w-bar is-surface">
        <div className="w-col wiki-edu-head-left">
          <div className="w-row w-note w-bold">
            <span className="w-tag is-border">{formatSandboxKickerTag(kickerTag)}</span>
            <span>{kickerTitle}</span>
          </div>
          <p className="wiki-edu-question">{question}</p>
        </div>
        <div className="w-row">
          {isSvg && (
            <button
              type="button"
              className="w-btn"
              data-testid="diagram-mode-sandbox"
              aria-pressed={!isSvg}
              style={idleBtnStyle}
              onClick={() => onToggleMode("sandbox")}
            >
              返回交互版
            </button>
          )}
          <button
            type="button"
            className="w-btn"
            data-testid="diagram-mode-svg"
            aria-pressed={isSvg}
            style={isSvg ? activeBtnStyle : idleBtnStyle}
            onClick={() => onToggleMode(isSvg ? "sandbox" : "svg")}
          >
            {isSvg ? "正在看原静态图（点此回交互版）" : "查看原静态图"}
          </button>
        </div>
      </div>

      {!isSvg && (
        <div
          className="w-bar wiki-diagram-toolbar wiki-edu-controls"
          role="toolbar"
          aria-label={toolbarLabel}
          onKeyDown={onToolbarKeyDown}
        >
          {toolbar}
        </div>
      )}

      <div className="wiki-edu-stage">
        {isSvg ? (
          <div
            key="svg"
            className="wiki-diagram-svg"
            ref={assignStaticHostRef}
            onScroll={onScroll}
            {...(scrollable ? { tabIndex: 0, role: "group", "aria-label": caption || id } : {})}
            // biome-ignore lint/security/noDangerouslySetInnerHtml: safeSvg 已由共用 sanitizeDiagram 白名单清洗并按实例隔离内部 id
            dangerouslySetInnerHTML={html}
          />
        ) : (
          <div key="sandbox" className="wiki-edu-sandbox-body">
            {children}
          </div>
        )}
      </div>

      <output className="w-col g8 wiki-edu-footer" data-testid="diagram-step-readout" aria-live="polite">
        {isSvg ? (
          <div className="w-bar">
            <div className="w-row wiki-edu-takeaway-main">
              <span className="w-tag is-border">原静态图</span>
              <span>当前展示审定静态矢量原图；点右上角「返回交互版」可恢复步骤与参数联动。</span>
            </div>
          </div>
        ) : (
          <div className="w-bar">
            <div className="w-row wiki-edu-takeaway-main">
              <span
                className={`w-tag ${
                  takeawayTone === "accent"
                    ? "is-act"
                    : takeawayTone === "warn"
                      ? "is-wt"
                      : takeawayTone === "danger"
                        ? "is-bad"
                        : "is-tok"
                }`}
              >
                {takeawayBadge}
              </span>
              <span>{takeaway}</span>
            </div>
            <span className="w-tag is-mono is-border">{kpi}</span>
          </div>
        )}
        {!isSvg && (
          <details className="wiki-edu-details">
            <summary>{detailsSummary}</summary>
            <div className="w-card w-note wiki-edu-details-body">{detailsContent}</div>
          </details>
        )}
      </output>
    </section>
  );
}

export interface WikiEduSandboxPlaceholderEntry {
  readonly id: string;
  readonly kickerTag: string;
  readonly kickerTitle: string;
  readonly question: string;
  readonly toolbarLabel: string;
  readonly stageAspectRatio: string;
}

export interface WikiEduSandboxPlaceholderProps {
  readonly entry: WikiEduSandboxPlaceholderEntry;
  readonly safeSvg: string;
  readonly caption?: string | undefined;
  readonly scrollRef?: Ref<HTMLDivElement> | undefined;
  readonly scrollable?: boolean | undefined;
  readonly onScroll?: (() => void) | undefined;
  readonly loadFailed?: boolean | undefined;
}

const PLACEHOLDER_STAGE_SVG_STYLE: CSSProperties = {
  position: "absolute",
  inset: 0,
  padding: "12px 14px",
  boxSizing: "border-box",
  alignItems: "center",
  overflow: "auto",
};

/**
 * 9 座 2D 交互沙盘懒加载过渡态与离线回退壳：
 * 复用完全一致的四段式 `.wiki-edu-card` 骨架与精确 `aspectRatio: entry.stageAspectRatio`，
 * 同时直接渲染已在内存中的审定静态 `safeSvg` 原图 + 禁用态顶栏控件骨架，
 * 实现 0ms 有图可读、替换 CLS < 0.002，以及 chunk 加载失败时的无损静态图降级。
 */
export function WikiEduSandboxPlaceholder({
  entry,
  safeSvg,
  caption,
  scrollRef,
  scrollable = false,
  onScroll,
  loadFailed = false,
}: WikiEduSandboxPlaceholderProps) {
  const html = useMemo(() => ({ __html: safeSvg }), [safeSvg]);
  const theme = useSyncExternalStore(subscribeTheme, getTheme, () => DEFAULT_THEME);
  const isDark = theme === "basalt";
  const staticHostRef = useRef<HTMLDivElement | null>(null);
  const assignStaticHostRef = useCallback(
    (node: HTMLDivElement | null) => {
      staticHostRef.current = node;
      if (typeof scrollRef === "function") {
        scrollRef(node);
      } else if (scrollRef && typeof scrollRef === "object") {
        (scrollRef as { current: HTMLDivElement | null }).current = node;
      }
    },
    [scrollRef],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: safeSvg determines when static SVG DOM remounts
  useLayoutEffect(() => {
    syncObsidianSvgDom(staticHostRef.current, isDark);
  }, [safeSvg, isDark]);

  const stageStyle: CSSProperties = loadFailed
    ? { width: "100%" }
    : {
        position: "relative",
        width: "100%",
        aspectRatio: entry.stageAspectRatio,
        overflow: "hidden",
      };

  return (
    <section
      aria-label={entry.kickerTitle}
      className="w-card is-flush is-surface w-col wiki-diagram-interactive wiki-edu-card"
      data-testid="interactive-diagram-root"
      data-diagram-id={entry.id}
      data-mode="svg"
      data-sandbox-loading={loadFailed ? undefined : "true"}
      data-sandbox-fallback={loadFailed ? "true" : undefined}
    >
      <div className="w-head w-bar is-surface">
        <div className="w-col wiki-edu-head-left">
          <div className="w-row w-note w-bold">
            <span className="w-tag is-border">{formatSandboxKickerTag(entry.kickerTag)}</span>
            <span>{entry.kickerTitle}</span>
          </div>
          <p className="wiki-edu-question">{entry.question}</p>
        </div>
        <div className="w-row">
          <button
            type="button"
            className="w-btn"
            data-testid="diagram-mode-svg"
            aria-pressed={true}
            disabled
            style={STATIC_BTN_IDLE_TOKEN_STYLE}
          >
            {loadFailed ? "正在看原静态图" : "查看原静态图"}
          </button>
        </div>
      </div>

      <div
        className="w-bar wiki-diagram-toolbar wiki-edu-controls"
        role="toolbar"
        aria-label={entry.toolbarLabel}
        {...(loadFailed ? {} : { "aria-busy": true as const })}
      >
        <div className="wiki-edu-btn-row" aria-hidden="true">
          <button type="button" className="wiki-edu-btn" disabled style={STATIC_BTN_IDLE_TOKEN_STYLE}>
            {loadFailed ? "交互控件暂不可用" : "交互控件加载中…"}
          </button>
          <button type="button" className="wiki-edu-btn" disabled style={STATIC_BTN_IDLE_TOKEN_STYLE}>
            静态原图已就绪
          </button>
        </div>
      </div>

      <div className="wiki-edu-stage" style={stageStyle}>
        <div
          className="wiki-diagram-svg"
          ref={assignStaticHostRef}
          style={loadFailed ? undefined : PLACEHOLDER_STAGE_SVG_STYLE}
          {...(onScroll ? { onScroll } : {})}
          {...(scrollable ? { tabIndex: 0, role: "group", "aria-label": caption || entry.id } : {})}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: safeSvg 已由共用 sanitizeDiagram 白名单清洗并按实例隔离内部 id
          dangerouslySetInnerHTML={html}
        />
      </div>

      <output className="w-col g8 wiki-edu-footer" data-testid="diagram-step-readout" aria-live="polite">
        <div className="w-bar">
          <div className="w-row wiki-edu-takeaway-main">
            <span className="w-tag is-tok">{loadFailed ? "静态原图" : "交互沙盘加载中"}</span>
            <span>
              {loadFailed
                ? "交互模块加载失败，已无损回退至审定高清静态原图。"
                : "已先行呈现静态原图，交互控件就绪后自动激活。"}
            </span>
          </div>
          <span className="w-tag is-mono is-border">{loadFailed ? "STATIC SVG" : "LOADING"}</span>
        </div>
        <details className="wiki-edu-details">
          <summary>{loadFailed ? "查看静态图回退说明" : "正在准备工程与源码细节…"}</summary>
          <div className="w-card w-note wiki-edu-details-body">
            {loadFailed
              ? "当前展示内容来自随页面同步下发的审定静态 SVG，刷新页面或恢复网络后即可重新激活交互沙盘。"
              : "交互沙盘脚本正在按需加载，加载期间可直接阅读上方审定静态原图。"}
          </div>
        </details>
      </output>
    </section>
  );
}

export interface WikiEduSandboxErrorBoundaryProps {
  readonly id: string;
  readonly safeSvg: string;
  readonly fallback: ReactNode;
  readonly children: ReactNode;
}

interface WikiEduSandboxErrorBoundaryState {
  readonly hasError: boolean;
}

export class WikiEduSandboxErrorBoundary extends Component<
  WikiEduSandboxErrorBoundaryProps,
  WikiEduSandboxErrorBoundaryState
> {
  override state: WikiEduSandboxErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): WikiEduSandboxErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidUpdate(prevProps: WikiEduSandboxErrorBoundaryProps): void {
    if (this.state.hasError && (prevProps.id !== this.props.id || prevProps.safeSvg !== this.props.safeSvg)) {
      this.setState({ hasError: false });
    }
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}
