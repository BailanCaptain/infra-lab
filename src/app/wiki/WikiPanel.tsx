import "../../design/wiki.css";
import { RefreshCw, X } from "lucide-react";
import {
  type KeyboardEvent,
  lazy,
  type ReactNode,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createEvidenceViewController, ensurePageEvidence, getReaderState } from "../../content/wiki/index";
import {
  type BackendAvailability,
  getBackendAvailability,
  isStaticOfflineError,
  probeBackendHealth,
  subscribeBackendAvailability,
  wikiRequest,
} from "./api";
import {
  isPureStaticDeployment,
  resolveFallbackEvidencePageId,
  useOptionalWikiAssistant,
  useOptionalWikiChatStore,
} from "./assistant-context";
import {
  bindPageHideFlush,
  type ChatController,
  type ChatState,
  createChatController,
} from "./chat-controller";
import type { EvidenceViewController } from "./EvidencePane";
import type { WikiPanelTab } from "./panel-types";
import { ReaderResizeHandle } from "./ReaderResizeHandle";
import type { ReviewSummary } from "./ReviewPane";
import { tabIndexAfterKey } from "./tablist";

export type { WikiPanelTab };

const loadChatPane = async () => ({ default: (await import("./ChatDrawer")).ChatPane });
const loadEvidencePane = async () => ({ default: (await import("./EvidencePane")).EvidencePane });
const ChatPane = lazy(loadChatPane);
const EvidencePane = lazy(loadEvidencePane);
const DropPane = lazy(async () => ({ default: (await import("./DropPane")).DropPane }));
const ReviewPane = lazy(async () => ({ default: (await import("./ReviewPane")).ReviewPane }));
const StatusPane = lazy(async () => ({ default: (await import("./StatusPane")).StatusPane }));

const TABS: {
  id: WikiPanelTab;
  label: string;
  ariaLabel?: string;
  backendOnly?: boolean;
  authoring?: boolean;
}[] = [
  { id: "chat", label: "问答" },
  { id: "evidence", label: "证据" },
  { id: "drop", label: "投喂", ariaLabel: "Drop", backendOnly: true, authoring: true },
  { id: "review", label: "审阅", backendOnly: true, authoring: true },
  { id: "status", label: "状态", backendOnly: true, authoring: true },
];
const tabIdOf = (tab: WikiPanelTab) => `wiki-panel-tab-${tab}`;
const panelIdOf = (tab: WikiPanelTab) => `wiki-panel-${tab}`;

function PanelSkeleton({ id, hidden, label }: { id: string; hidden: boolean; label: string }) {
  return (
    <div
      id={id}
      role="tabpanel"
      aria-label={label}
      hidden={hidden}
      className="w-col g12 w-pad"
      data-testid={`${id}-loading`}
    >
      <div className="w-card is-surface w-col g8">
        <div className="wiki-panel-skeleton-bar" style={{ width: "38%" }} />
        <div className="wiki-panel-skeleton-bar" />
        <div className="wiki-panel-skeleton-bar" style={{ width: "68%" }} />
      </div>
      <div className="w-card is-surface w-col g8">
        <div className="wiki-panel-skeleton-bar" style={{ width: "68%" }} />
        <div className="wiki-panel-skeleton-bar" />
      </div>
    </div>
  );
}

export function shouldStopChatOnPanelClose(tab: WikiPanelTab): boolean {
  return tab === "chat";
}

/**
 * 知识库的全部操作收在一个侧栏里：问答、审阅、刷新，外加一页只读的运行状态。
 * 两个页签常驻渲染、只切显隐——对话记录、滚动位置和读到一半的 diff 都不因切换而丢。
 */
export interface WikiPanelProps {
  revision: string;
  mode: "build" | "local";
  backendAvailable?: BackendAvailability | undefined;
  currentId?: string | undefined;
  chat?: ChatState | undefined;
  chatStore?: ChatController | undefined;
  evidenceController?: EvidenceViewController | undefined;
  layout?: "closed" | WikiPanelTab | undefined;
  lastTriggerRef?: RefObject<HTMLElement | null> | undefined;
  /** 返回 true 表示读者快照已更新到最新发布版本 */
  onRefresh: () => Promise<boolean>;
  /** 外层要知道面板开没开、在哪个页签（浮层开着时「本页目录」按钮要挪到它左边） */
  onLayout: (layout: "closed" | WikiPanelTab) => void;
}

export function WikiPanel(props: WikiPanelProps) {
  const contextChatStore = useOptionalWikiChatStore();
  if (props.chat) {
    return <WikiPanelView {...props} chat={props.chat} />;
  }
  const activeStore = props.chatStore ?? contextChatStore;
  if (activeStore) {
    return <WikiPanelView {...props} chatStore={activeStore} />;
  }
  return <WikiPanelStandalone {...props} />;
}

function WikiPanelStandalone(props: WikiPanelProps) {
  const [localStore] = useState<ChatController>(() => createChatController());
  useEffect(() => bindPageHideFlush(window, localStore), [localStore]);
  return <WikiPanelView {...props} chatStore={localStore} />;
}

function WikiPanelView({
  revision,
  mode,
  backendAvailable: backendAvailableProp,
  currentId,
  chat,
  chatStore,
  evidenceController,
  layout,
  lastTriggerRef,
  onRefresh,
  onLayout,
}: WikiPanelProps) {
  const storeBackendAvailable = useSyncExternalStore(
    subscribeBackendAvailability,
    getBackendAvailability,
    getBackendAvailability,
  );
  const effectiveBackend = backendAvailableProp ?? storeBackendAvailable;
  const isOffline = effectiveBackend === "offline";
  const isServiceDown = effectiveBackend === "service-down";
  const isBackendUnavailable = isOffline || isServiceDown;
  const visibleTabs = isBackendUnavailable ? TABS.filter((t) => !t.backendOnly) : TABS;

  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [lastTab, setLastTab] = useState<WikiPanelTab>("chat");
  const controlled = layout !== undefined;
  const open = controlled ? layout !== "closed" : uncontrolledOpen;
  const rawTab = controlled && layout !== "closed" ? layout : lastTab;
  const tab: WikiPanelTab =
    isBackendUnavailable && (rawTab === "drop" || rawTab === "review" || rawTab === "status")
      ? "chat"
      : rawTab;

  const [openedTabs, setOpenedTabs] = useState<ReadonlySet<WikiPanelTab>>(() =>
    open ? new Set([tab]) : new Set(),
  );
  if (!open && openedTabs.size > 0) {
    setOpenedTabs(new Set());
  } else if (open && !openedTabs.has(tab)) {
    const next = new Set(openedTabs);
    next.add(tab);
    setOpenedTabs(next);
  }
  const [reviews, setReviews] = useState<ReviewSummary[]>([]);
  const [listError, setListError] = useState("");
  const [selected, setSelected] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const reconnectingRef = useRef(false);
  const assistant = useOptionalWikiAssistant();
  const [fallbackEvidence] = useState(() =>
    createEvidenceViewController({ loadPageEvidence: ensurePageEvidence }),
  );
  const activeEvidence = evidenceController ?? assistant?.evidenceController ?? fallbackEvidence;
  const tabRefs = useRef<Partial<Record<WikiPanelTab, HTMLButtonElement | null>>>({});
  const currentTab = useRef(tab);
  currentTab.current = tab;
  const wasOpen = useRef(false);

  const loadReviews = useCallback(
    async (force = false) => {
      if (!force && isBackendUnavailable) {
        setReviews([]);
        setListError("");
        return;
      }
      try {
        setReviews((await wikiRequest<{ reviews: ReviewSummary[] }>("reviews")).reviews);
        setListError("");
      } catch (e) {
        if (isStaticOfflineError(e) || getBackendAvailability() === "service-down") {
          setReviews([]);
          setListError("");
          return;
        }
        setListError((e as Error).message);
      }
    },
    [isBackendUnavailable],
  );

  const handleReconnect = useCallback(async () => {
    if (reconnectingRef.current) return;
    reconnectingRef.current = true;
    setReconnecting(true);
    try {
      const status = await probeBackendHealth();
      if (status === "online") {
        await Promise.all([onRefresh().catch(() => false), loadReviews(true)]);
      }
    } finally {
      reconnectingRef.current = false;
      setReconnecting(false);
    }
  }, [loadReviews, onRefresh]);

  // 待审数要挂在入口上，所以本地开发模式下先取一次；纯静态部署跳过必然 404 的 /api/wiki/reviews 探测。
  // 问答与证据分片延后到首屏 load 后的空闲窗口再预热，避免首屏争抢带宽。
  useEffect(() => {
    if (!isPureStaticDeployment()) {
      void loadReviews();
    }
    const warmReaderPanes = () => {
      const availability = getBackendAvailability();
      if (!isPureStaticDeployment() && availability !== "offline" && availability !== "service-down") {
        void loadChatPane().catch(() => {});
      }
      void loadEvidencePane().catch(() => {});
    };
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    let idleId: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleWarm = () => {
      if (typeof win.requestIdleCallback === "function") {
        idleId = win.requestIdleCallback(warmReaderPanes, { timeout: 2500 });
      } else {
        timer = setTimeout(warmReaderPanes, 1200);
      }
    };
    if (typeof document !== "undefined" && document.readyState !== "complete") {
      window.addEventListener("load", scheduleWarm, { once: true });
      return () => {
        window.removeEventListener("load", scheduleWarm);
        if (idleId !== undefined) win.cancelIdleCallback?.(idleId);
        if (timer !== undefined) clearTimeout(timer);
      };
    }
    scheduleWarm();
    return () => {
      if (idleId !== undefined) win.cancelIdleCallback?.(idleId);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [loadReviews]);
  useEffect(() => {
    if (open && tab === "review" && !isBackendUnavailable) void loadReviews();
  }, [open, tab, isBackendUnavailable, loadReviews]);
  useEffect(() => {
    if (!open || tab !== "evidence") return;
    const st = activeEvidence.getState();
    if (st.target && st.status !== "idle") return;
    const readerState = getReaderState();
    const targetPageId = resolveFallbackEvidencePageId(readerState.pages, currentId);
    if (targetPageId) {
      void activeEvidence.openForSource(targetPageId, revision, 0);
    }
  }, [open, tab, activeEvidence, currentId, revision]);
  useEffect(() => {
    if (layout && layout !== "closed") setLastTab(layout);
  }, [layout]);
  useEffect(() => {
    if (!controlled) onLayout(!open ? "closed" : tab);
  }, [controlled, open, tab, onLayout]);
  // 打开时焦点到当前页签，关上时优先回到触发来源，否则回到「问知识库」按钮；首次渲染不抢焦点
  useEffect(() => {
    if (open === wasOpen.current) return;
    wasOpen.current = open;
    if (open) {
      tabRefs.current[currentTab.current]?.focus({ preventScroll: true });
      return;
    }
    const trigger = lastTriggerRef?.current;
    if (trigger?.isConnected) {
      lastTriggerRef!.current = null;
      trigger.focus({ preventScroll: true });
    } else {
      document.querySelector<HTMLElement>('[data-testid="chat-open"]')?.focus({ preventScroll: true });
    }
  }, [open, lastTriggerRef]);

  const pending = isBackendUnavailable
    ? 0
    : reviews.filter((r) => r.state === "pending" || r.state === "publishing").length;

  const openPanel = useCallback(
    (nextTab?: WikiPanelTab) => {
      const candidate = nextTab ?? currentTab.current;
      const target: WikiPanelTab =
        isBackendUnavailable && (candidate === "drop" || candidate === "review" || candidate === "status")
          ? "chat"
          : candidate;
      setLastTab(target);
      if (controlled) onLayout(target);
      else setUncontrolledOpen(true);
    },
    [controlled, isBackendUnavailable, onLayout],
  );

  const closePanel = useCallback(() => {
    if (controlled) onLayout("closed");
    else setUncontrolledOpen(false);
  }, [controlled, onLayout]);

  const openReview = useCallback(
    (id: string) => {
      if (isBackendUnavailable) return;
      void loadReviews();
      setSelected(id);
      openPanel("review");
    },
    [isBackendUnavailable, loadReviews, openPanel],
  );

  function onTabKey(e: KeyboardEvent) {
    const index = tabIndexAfterKey(
      e.key,
      visibleTabs.findIndex((t) => t.id === tab),
      visibleTabs.length,
    );
    const next = index === undefined ? undefined : visibleTabs[index];
    if (!next) return;
    e.preventDefault();
    openPanel(next.id);
    tabRefs.current[next.id]?.focus();
  }

  // Zero permanent bottom-right circular FABs: drawer opens from header Inspector (⌘I) or source pins.
  if (!open) {
    return null;
  }

  const panel = (
    <aside className={`wiki-panel is-${tab}`} data-testid="chat-drawer" aria-label="知识库助手">
      <ReaderResizeHandle side="assistant" />
      <header className="wiki-panel-head">
        <div className="wiki-panel-tabs" role="tablist" aria-label="知识库助手" onKeyDown={onTabKey}>
          <div className="wiki-panel-tab-group" data-group="reader">
            {visibleTabs
              .filter((t) => !t.authoring)
              .map((t) => (
                <button
                  key={t.id}
                  ref={(el) => {
                    tabRefs.current[t.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={tabIdOf(t.id)}
                  data-tier="reader"
                  aria-controls={panelIdOf(t.id)}
                  aria-selected={tab === t.id}
                  tabIndex={tab === t.id ? 0 : -1}
                  onClick={() => openPanel(t.id)}
                >
                  {t.label}
                </button>
              ))}
          </div>
          {visibleTabs.some((t) => t.authoring) && (
            <div className="wiki-panel-tab-group" data-group="authoring">
              {visibleTabs
                .filter((t) => t.authoring)
                .map((t) => (
                  <button
                    key={t.id}
                    ref={(el) => {
                      tabRefs.current[t.id] = el;
                    }}
                    type="button"
                    role="tab"
                    id={tabIdOf(t.id)}
                    aria-label={t.ariaLabel}
                    data-tier="authoring"
                    aria-controls={panelIdOf(t.id)}
                    aria-selected={tab === t.id}
                    tabIndex={tab === t.id ? 0 : -1}
                    onClick={() => openPanel(t.id)}
                  >
                    {t.label}
                    {t.id === "review" && pending > 0 && (
                      <span className="w-tag is-mono wiki-panel-badge num">{pending}</span>
                    )}
                  </button>
                ))}
            </div>
          )}
        </div>
        <div className="wiki-panel-head-actions">
          {!isBackendUnavailable && (
            <button
              type="button"
              className="wiki-panel-icon"
              aria-label="刷新知识库"
              data-testid="wiki-refresh-btn"
              title={`${mode === "build" ? "构建版本" : "知识版本"} ${revision.slice(0, 12)} · 点击刷新知识库`}
              disabled={refreshing}
              onClick={() => {
                setRefreshing(true);
                void onRefresh()
                  .catch(() => false)
                  .finally(() => setRefreshing(false));
                void loadReviews(true);
              }}
            >
              <RefreshCw size={14} aria-hidden="true" className={refreshing ? "is-spinning" : undefined} />
            </button>
          )}
          <button
            type="button"
            className="wiki-panel-icon"
            aria-label="关闭"
            data-testid="chat-close"
            onClick={() => {
              if (shouldStopChatOnPanelClose(tab)) {
                if (chat) chat.stop();
                else chatStore?.stop();
              }
              closePanel();
            }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </header>

      {(isOffline || isServiceDown) && (
        <div className="w-bar wiki-panel-status">
          <span className="w-mono" title={revision}>
            {mode === "build" ? "构建快照" : "本地快照"} <code>{revision.slice(0, 10)}</code>
          </span>
          {isOffline ? (
            <span className="w-tag is-border" data-testid="wiki-static-mode-pill">
              纯静态离线浏览
            </span>
          ) : (
            <span className="w-row" data-testid="wiki-service-down-banner">
              <span className="w-tag is-border" data-testid="wiki-service-down-pill">
                问答服务未启动
              </span>
              <button
                type="button"
                className="w-btn"
                data-testid="wiki-reconnect-btn"
                disabled={reconnecting}
                onClick={() => void handleReconnect()}
              >
                <RefreshCw size={11} className={reconnecting ? "is-spinning" : undefined} />
                重新连接
              </button>
            </span>
          )}
        </div>
      )}

      {openedTabs.has("chat") ? (
        <Suspense fallback={<PanelSkeleton id={panelIdOf("chat")} label="问答" hidden={tab !== "chat"} />}>
          <ChatPane
            id={panelIdOf("chat")}
            chat={chat}
            chatStore={chatStore}
            backendAvailable={effectiveBackend}
            currentId={currentId}
            hidden={tab !== "chat"}
            onReview={openReview}
            onOpenEvidence={() => openPanel("evidence")}
          />
        </Suspense>
      ) : (
        <div id={panelIdOf("chat")} role="tabpanel" hidden />
      )}
      {openedTabs.has("evidence") ? (
        <Suspense
          fallback={<PanelSkeleton id={panelIdOf("evidence")} label="证据" hidden={tab !== "evidence"} />}
        >
          <EvidencePane
            id={panelIdOf("evidence")}
            hidden={tab !== "evidence"}
            controller={activeEvidence}
            revision={revision}
          />
        </Suspense>
      ) : (
        <div id={panelIdOf("evidence")} role="tabpanel" hidden />
      )}
      {!isBackendUnavailable &&
        (openedTabs.has("drop") ? (
          <Suspense
            fallback={<PanelSkeleton id={panelIdOf("drop")} label="Drop 资料" hidden={tab !== "drop"} />}
          >
            <DropPane
              id={panelIdOf("drop")}
              backendAvailable={effectiveBackend}
              hidden={tab !== "drop"}
              onReview={openReview}
            />
          </Suspense>
        ) : (
          <div id={panelIdOf("drop")} role="tabpanel" hidden />
        ))}
      {!isBackendUnavailable &&
        (openedTabs.has("review") ? (
          <Suspense
            fallback={<PanelSkeleton id={panelIdOf("review")} label="审阅" hidden={tab !== "review"} />}
          >
            <ReviewPane
              id={panelIdOf("review")}
              hidden={tab !== "review"}
              reviews={reviews}
              listError={listError}
              selected={selected}
              onSelect={setSelected}
              onChanged={(r) => setReviews((items) => items.map((x) => (x.id === r.id ? { ...x, ...r } : x)))}
              onPublished={async () => {
                // false means a newer refresh superseded this one; actual read failures reject.
                // Reload the list too: a batch publishes its parent receipt as well as its children.
                await Promise.all([onRefresh(), loadReviews(true)]);
              }}
            />
          </Suspense>
        ) : (
          <div id={panelIdOf("review")} role="tabpanel" hidden />
        ))}
      {!isBackendUnavailable &&
        (openedTabs.has("status") ? (
          <Suspense
            fallback={<PanelSkeleton id={panelIdOf("status")} label="状态" hidden={tab !== "status"} />}
          >
            <StatusPane
              id={panelIdOf("status")}
              hidden={tab !== "status"}
              onOpenReview={() => openPanel("review")}
            />
          </Suspense>
        ) : (
          <div id={panelIdOf("status")} role="tabpanel" hidden />
        ))}
    </aside>
  );
  return <InspectorLayer close={closePanel}>{panel}</InspectorLayer>;
}

// A native modal makes the rest of the document inert regardless of z-index.
// When invoked inside one, keep its draft and put the inspector above it.
function InspectorLayer({ children, close }: { children: ReactNode; close: () => void }) {
  const [nested] = useState(
    () => typeof document !== "undefined" && !!document.querySelector("dialog:modal"),
  );
  const layer = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = layer.current;
    if (!el) return;
    el.showModal();
    return () => el.close();
  }, []);
  if (!nested) return children;
  return (
    <dialog
      ref={layer}
      aria-label="源码与问答"
      className="reader-inspector-layer"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      {children}
    </dialog>
  );
}
