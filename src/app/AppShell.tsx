import { MessageSquareText, Search } from "lucide-react";
import {
  Component,
  type ComponentProps,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { Link, Outlet, ScrollRestoration, useLocation } from "react-router";
import { isPlainPrimaryLinkClick } from "../content/wiki/links";
import { DEFAULT_THEME, getTheme, subscribeTheme, toggleTheme } from "../design/theme";
import { SiteNav } from "./SiteNav";
import { useWikiAssistant, WikiAssistantProvider } from "./wiki/assistant-context";
import type { QuickSearchOpenRequest, WikiQuickSearch } from "./wiki/QuickSearch";
import {
  isQuickSearchShortcut,
  OPEN_QUICK_SEARCH_EVENT,
  type OpenQuickSearchDetail,
} from "./wiki/quickSearchEvents";
import type { WikiPanelProps } from "./wiki/WikiPanel";
import "../design/knowledge-reader.css";
import "../design/wiki.css";
import "../design/site.css";

const preloadQuickSearchModules = () =>
  Promise.all([import("./wiki/QuickSearch"), import("../content/wiki/index")]);

const LazyWikiQuickSearch = lazy(async () => {
  const [{ WikiQuickSearch: SearchComp }, { getReaderState, subscribeReader }] =
    await preloadQuickSearchModules();
  function ConnectedWikiQuickSearch(
    props: Omit<ComponentProps<typeof WikiQuickSearch>, "pages" | "revision">,
  ) {
    const { pages, revision } = useSyncExternalStore(subscribeReader, getReaderState, getReaderState);
    return <SearchComp {...props} pages={pages} revision={revision} />;
  }
  return { default: ConnectedWikiQuickSearch };
});

const preloadWikiPanelModules = () =>
  Promise.all([import("./wiki/WikiPanel"), import("../content/wiki/index")]);

function createLazyWikiPanel() {
  return lazy(async () => {
    const [{ WikiPanel: PanelComp }, { getReaderState, subscribeReader }] = await preloadWikiPanelModules();
    function ConnectedWikiPanel(props: Omit<WikiPanelProps, "revision" | "mode">) {
      const { revision, mode } = useSyncExternalStore(subscribeReader, getReaderState, getReaderState);
      return <PanelComp {...props} revision={revision} mode={mode} />;
    }
    return { default: ConnectedWikiPanel };
  });
}

const InitialLazyWikiPanel = createLazyWikiPanel();

interface WikiPanelErrorBoundaryProps {
  open: boolean;
  onClose: () => void;
  onRetry: () => void;
  children: ReactNode;
}

class WikiPanelErrorBoundary extends Component<WikiPanelErrorBoundaryProps, { hasError: boolean }> {
  override state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  override componentDidUpdate(prevProps: WikiPanelErrorBoundaryProps) {
    if (this.state.hasError && !prevProps.open && this.props.open) {
      this.setState({ hasError: false });
      this.props.onRetry();
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false });
    this.props.onRetry();
  };

  private handleClose = () => {
    this.props.onClose();
  };

  override render() {
    if (this.state.hasError) {
      if (!this.props.open) return null;
      return (
        <aside className="wiki-panel" data-testid="wiki-panel-error" aria-label="知识库助手">
          <header className="wiki-panel-head">
            <span className="w-mono">知识库助手</span>
            <div className="wiki-panel-head-actions">
              <button type="button" className="w-btn" onClick={this.handleClose}>
                关闭
              </button>
            </div>
          </header>
          <div className="w-pad w-col g12">
            <div className="w-card is-surface w-col g8">
              <p className="w-muted">助手抽屉加载失败，请检查网络连接后重试。</p>
              <div className="w-row g8">
                <button
                  type="button"
                  className="w-btn"
                  data-testid="wiki-panel-retry"
                  onClick={this.handleRetry}
                >
                  重试加载
                </button>
                <button type="button" className="w-btn" onClick={this.handleClose}>
                  关闭抽屉
                </button>
              </div>
            </div>
          </div>
        </aside>
      );
    }
    return this.props.children;
  }
}

function LazyQuickSearchHost({
  slot,
  onAfterNavigate,
}: {
  slot?: HTMLElement | null | undefined;
  onAfterNavigate?: (() => void) | undefined;
}) {
  const [activated, setActivated] = useState(false);
  const [openRequest, setOpenRequest] = useState<QuickSearchOpenRequest | null>(null);
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const nonceRef = useRef(0);

  useLayoutEffect(() => {
    setHeaderSlot(slot ?? document.getElementById("reader-quick-search-slot"));
  }, [slot]);

  const triggerOpen = useCallback((origin?: HTMLElement | null, query = "") => {
    nonceRef.current += 1;
    setOpenRequest({ origin: origin ?? null, query, nonce: nonceRef.current });
    setActivated(true);
  }, []);

  useEffect(() => {
    if (activated) return;
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (!isQuickSearchShortcut(event)) return;
      event.preventDefault();
      triggerOpen(document.activeElement instanceof HTMLElement ? document.activeElement : null);
    };
    const onOpenCustom = (event: Event) => {
      const detail = (event as CustomEvent<OpenQuickSearchDetail>).detail;
      triggerOpen(detail?.origin ?? null, typeof detail?.query === "string" ? detail.query.trim() : "");
    };
    window.addEventListener("keydown", onWindowKeyDown);
    window.addEventListener(OPEN_QUICK_SEARCH_EVENT, onOpenCustom);
    return () => {
      window.removeEventListener("keydown", onWindowKeyDown);
      window.removeEventListener(OPEN_QUICK_SEARCH_EVENT, onOpenCustom);
    };
  }, [activated, triggerOpen]);

  const shortcutHint =
    typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)
      ? "⌘K"
      : "Ctrl K";

  const triggerButton = (
    <button
      type="button"
      className="reader-quick-search-trigger optical-tool-btn optical-cmd-trigger"
      data-testid="wiki-quick-search-trigger"
      aria-label="打开全库快捷搜索"
      aria-haspopup="dialog"
      aria-expanded={false}
      onPointerEnter={() => void preloadQuickSearchModules()}
      onFocus={() => void preloadQuickSearchModules()}
      onClick={(event) => triggerOpen(event.currentTarget)}
    >
      <Search size={15} className="optical-narrow-icon" aria-hidden="true" />
      <span className="optical-cmd-placeholder">检索源码、参数、故障码…</span>
      <kbd className="optical-kbd">{shortcutHint}</kbd>
    </button>
  );

  const fallbackTrigger = headerSlot ? createPortal(triggerButton, headerSlot) : triggerButton;
  if (!activated) return fallbackTrigger;

  return (
    <Suspense fallback={fallbackTrigger}>
      <LazyWikiQuickSearch slot={slot} onAfterNavigate={onAfterNavigate} initialOpenRequest={openRequest} />
    </Suspense>
  );
}

function isHomePathname(pathname: string): boolean {
  return pathname === "/" || pathname === "/home" || pathname === "/archive/home";
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function isInspectorShortcut(event: KeyboardEvent): boolean {
  if (event.isComposing || event.keyCode === 229) return false;
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return false;
  if (isEditableTarget(event.target)) return false;
  return event.key.toLowerCase() === "i";
}

function AppShellView({ reader, isHome }: { reader: boolean; isHome: boolean }) {
  const { pathname, search } = useLocation();
  const assistant = useWikiAssistant();
  const theme = useSyncExternalStore(subscribeTheme, getTheme, () => DEFAULT_THEME);
  const isDark = theme === "basalt";
  const inspectorOpen = reader && assistant.panel !== "closed";
  const [panelEverOpened, setPanelEverOpened] = useState(false);
  const [panelRetryKey, setPanelRetryKey] = useState(0);
  const ActiveLazyWikiPanel = useMemo(
    () => (panelRetryKey === 0 ? InitialLazyWikiPanel : createLazyWikiPanel()),
    [panelRetryKey],
  );
  const handleRetryWikiPanel = useCallback(() => {
    setPanelRetryKey((prev) => prev + 1);
  }, []);
  useEffect(() => {
    if (inspectorOpen && !panelEverOpened) {
      setPanelEverOpened(true);
    }
  }, [inspectorOpen, panelEverOpened]);
  const handleToggleTheme = useCallback(() => {
    toggleTheme();
  }, []);
  const handleToggleInspector = useCallback(
    (trigger?: HTMLElement | null) => {
      assistant.toggleInspector(trigger);
    },
    [assistant],
  );
  const [quickSearchSlot, setQuickSearchSlot] = useState<HTMLDivElement | null>(null);
  const [homeScrolled, setHomeScrolled] = useState(false);

  useEffect(() => {
    if (!isHome) {
      setHomeScrolled(false);
      return;
    }
    const update = () => setHomeScrolled(window.scrollY > 24);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [isHome]);

  // Global Cmd+I / Ctrl+I shortcut toggles the right 420px Inspector drawer.
  useEffect(() => {
    if (!reader) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isInspectorShortcut(event)) return;
      event.preventDefault();
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      handleToggleInspector(active);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [reader, handleToggleInspector]);

  const showHeader = !reader && !isHome && !pathname.startsWith("/wiki") && !pathname.startsWith("/dev/");
  const panelClass = inspectorOpen ? ` is-panel-open is-panel-${assistant.panel}` : "";
  const homeClass = reader && isHome ? ` is-home-merged${homeScrolled ? " is-home-scrolled" : ""}` : "";
  const inspectorShortcut =
    typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)
      ? "⌘I"
      : "Ctrl I";

  return (
    <div
      className={`min-h-full bg-canvas text-ink${reader ? ` knowledge-reader${homeClass}${panelClass}` : showHeader ? " journey-shell" : ""}`}
      data-inspector={inspectorOpen ? "open" : undefined}
    >
      {/*
       * 换页时重置滚动位置。react-router 的 hash 路由不会自己做这件事：从一页的底部点链接
       * 跳到另一页，新页面沿用上一页的 scrollY，读者落在文章末尾。ScrollRestoration 在前进
       * （PUSH）时回到顶部，在后退（POP）时恢复原来的位置。
       * 带 `#锚点` 的链接由 WikiPage 的 useLocation 效果接着滚到对应标题。
       */}
      <ScrollRestoration />
      {reader && (
        <>
          <button
            type="button"
            className="reader-skip"
            onClick={() => document.getElementById("main-content")?.focus()}
          >
            跳到正文
          </button>
          <header className="reader-header is-optical">
            <Link
              className="reader-brand optical-brand"
              to="/"
              aria-label="大模型推理首页"
              onClick={(event) => {
                if (isHome && isPlainPrimaryLinkClick(event)) {
                  if (pathname === "/" && !search) {
                    event.preventDefault();
                  }
                  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
                  window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
                }
              }}
            >
              <svg className="optical-monogram" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                <rect
                  x="1.5"
                  y="1.5"
                  width="15"
                  height="15"
                  rx="2"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.25"
                />
                <rect x="4.5" y="4.5" width="4" height="4" fill="currentColor" />
                <rect
                  x="9.5"
                  y="4.5"
                  width="4"
                  height="4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1"
                />
                <rect
                  x="4.5"
                  y="9.5"
                  width="4"
                  height="4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1"
                />
                <rect x="9.5" y="9.5" width="4" height="4" fill="var(--color-accent)" />
              </svg>
              <span className="optical-brand-name">infra-lab</span>
              <span className="optical-brand-sep" aria-hidden="true">
                ·
              </span>
              <span className="optical-brand-ver">v0.30→main</span>
            </Link>

            <SiteNav />

            <div className="reader-header-end optical-header-tools">
              <div
                ref={setQuickSearchSlot}
                id="reader-quick-search-slot"
                className="reader-quick-search-slot"
              />
              <button
                type="button"
                className="reader-theme-toggle optical-tool-btn optical-theme-switch"
                data-testid="theme-toggle"
                aria-pressed={isDark}
                aria-label={isDark ? "切换为浅色日间模式" : "切换为深色夜间模式"}
                title={
                  isDark
                    ? "当前：深色夜间模式 · 点击切换浅色日间模式"
                    : "当前：浅色日间模式 · 点击切换深色夜间模式"
                }
                onClick={handleToggleTheme}
              >
                <span className="optical-cal-dot" aria-hidden="true" />
                <span className={`optical-cal-label${!isDark ? " is-active" : ""}`}>浅色</span>
                <span className="optical-cal-sep" aria-hidden="true">
                  ·
                </span>
                <span className={`optical-cal-label${isDark ? " is-active" : ""}`}>深色</span>
              </button>
              <button
                type="button"
                className={`optical-tool-btn optical-inspector-btn${inspectorOpen ? " is-active" : ""}`}
                data-testid="chat-open"
                aria-expanded={inspectorOpen}
                aria-label="打开源码与问答抽屉"
                title={`源码实证与知识库问答 (${inspectorShortcut})`}
                onPointerEnter={() => void preloadWikiPanelModules()}
                onFocus={() => void preloadWikiPanelModules()}
                onClick={(event) => handleToggleInspector(event.currentTarget)}
              >
                <MessageSquareText size={15} className="optical-narrow-icon" aria-hidden="true" />
                <span className="optical-inspector-label">源码与问答</span>
                <kbd className="optical-kbd">{inspectorShortcut}</kbd>
              </button>
            </div>
          </header>
        </>
      )}
      {showHeader && (
        <>
          <button
            type="button"
            className="site-skip"
            onClick={(event) => {
              event.preventDefault();
              const main = document.getElementById("main-content");
              main?.setAttribute("tabindex", "-1");
              main?.focus();
            }}
          >
            跳到正文
          </button>
          <header className="site-header">
            <Link className="site-brand" to="/">
              <span>
                大模型推理之旅<small>A JOURNEY INTO AI INFRA</small>
              </span>
            </Link>
            <span className="site-header-note">从模型计算，到系统执行</span>
          </header>
        </>
      )}
      <Outlet />
      {reader && (
        <>
          <LazyQuickSearchHost
            slot={quickSearchSlot}
            onAfterNavigate={() => assistant.wikiHost?.onQuickSearchNavigate?.()}
          />
          {(inspectorOpen || panelEverOpened) && (
            <WikiPanelErrorBoundary
              open={inspectorOpen}
              onClose={() => assistant.setPanel("closed")}
              onRetry={handleRetryWikiPanel}
            >
              <Suspense fallback={null}>
                <ActiveLazyWikiPanel
                  currentId={assistant.wikiHost?.currentId}
                  evidenceController={assistant.wikiHost?.evidenceController ?? assistant.evidenceController}
                  layout={assistant.panel}
                  lastTriggerRef={assistant.lastTriggerRef}
                  onLayout={assistant.setPanel}
                  onRefresh={() => assistant.refresh()}
                />
              </Suspense>
            </WikiPanelErrorBoundary>
          )}
        </>
      )}
    </div>
  );
}

export function AppShell() {
  const { pathname } = useLocation();
  const isHome = isHomePathname(pathname);
  const reader =
    isHome ||
    (import.meta.env.DEV && pathname === "/dev/water-town") ||
    pathname.startsWith("/wiki") ||
    pathname.startsWith("/journey") ||
    pathname.startsWith("/tools") ||
    ["/model", "/hardware"].includes(pathname);
  return (
    <WikiAssistantProvider active={reader}>
      <AppShellView reader={reader} isHome={isHome} />
    </WikiAssistantProvider>
  );
}
