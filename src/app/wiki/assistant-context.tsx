import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createEvidenceViewController } from "../../content/wiki/evidence-controller";
import {
  getBootstrapReaderMeta,
  markBootstrapLocalSessionOnline,
  resolveBootstrapFallbackEvidencePageId,
} from "../../content/wiki/reader-bootstrap";
import type { RegistryEntry } from "../../content/wiki/schema";
import {
  type BackendAvailability,
  getBackendAvailability,
  isStaticOfflineError,
  setBackendAvailability,
  subscribeBackendAvailability,
} from "./backend-availability";

/**
 * 纯静态线上部署（如 GitHub Pages / `vite preview` 构建产物）无后端 `/api/wiki/*` 服务，
 * 跳过首屏必然 404 的自动探测并直接收敛为 `"offline"`；本地 `pnpm dev` 与 `vitest` 保持完整探测行为。
 */
export function isPureStaticDeployment(): boolean {
  return !import.meta.env.DEV && import.meta.env.MODE !== "test";
}

import {
  bindPageHideFlush,
  type ChatController,
  type ChatState,
  createChatController,
  type PendingChatAttachment,
} from "./chat-controller";
import type { EvidenceViewController } from "./EvidencePane";
import type { WikiPanelTab } from "./panel-types";

export interface OpenChatOptions {
  prompt?: string | undefined;
  pendingAttachment?: PendingChatAttachment | undefined;
  submit?: boolean | undefined;
  trigger?: HTMLElement | null | undefined;
}

export interface WikiHostRegistration {
  currentId?: string | undefined;
  evidenceController?: EvidenceViewController | undefined;
  onQuickSearchNavigate?: (() => void) | undefined;
}

export const DEFAULT_EVIDENCE_PAGE_ID = "kv-cache-memory-profiling";

/**
 * Single source of truth for whether live `/api/wiki/chat` submission can proceed immediately.
 * Returns `false` for both pure static builds (`"offline"` / `readerMode === "build"`) and local
 * Vite sessions where the companion backend server is down (`"service-down"`, P2-4).
 * Before the initial probe settles (`"unknown"` in `"local"` mode), live ask affordances remain enabled.
 */
export function canSubmitLiveWikiChat(
  backendAvailable: BackendAvailability | undefined,
  readerMode?: "build" | "local" | undefined,
): boolean {
  if (readerMode === "build") return false;
  return backendAvailable !== "offline" && backendAvailable !== "service-down";
}

/**
 * Resolve default tab when toggling the global 420px Inspector drawer:
 * - Static/offline builds, `"service-down"` dev sessions without backend, or an already-loaded AST pin
 *   open straight to "evidence" (never an inert offline chat box).
 * - Local authoring sessions with live backend and no pinned evidence default to "chat".
 */
export function resolveDefaultInspectorTab(opts: {
  backendAvailable: BackendAvailability;
  hasLoadedEvidence: boolean;
  readerMode?: "build" | "local" | undefined;
}): "evidence" | "chat" {
  if (!canSubmitLiveWikiChat(opts.backendAvailable, opts.readerMode) || opts.hasLoadedEvidence) {
    return "evidence";
  }
  return "chat";
}

/** Pick the best available page with AST sources for cold-opening EvidencePane on any route. */
export function resolveFallbackEvidencePageId(
  pages: ReadonlyArray<Pick<RegistryEntry, "id" | "sources">>,
  currentId?: string,
): string | null {
  if (currentId) {
    const active = pages.find((p) => p.id === currentId && p.sources.length > 0);
    if (active) return active.id;
  }
  const canonical = pages.find((p) => p.id === DEFAULT_EVIDENCE_PAGE_ID && p.sources.length > 0);
  if (canonical) return canonical.id;
  return pages.find((p) => p.sources.length > 0)?.id ?? null;
}

export interface WikiAssistantActionsValue {
  setPanel: (panel: "closed" | WikiPanelTab) => void;
  setSnapshotError: (message: string) => void;
  refresh: (signal?: AbortSignal) => Promise<boolean>;
  openChat: (options?: OpenChatOptions) => void;
  openEvidence: (trigger?: HTMLElement | null) => void;
  openEvidenceForPage: (preferredPageId?: string, trigger?: HTMLElement | null) => void;
  toggleInspector: (trigger?: HTMLElement | null) => void;
  preloadDefaultEvidence: (preferredPageId?: string) => void;
  evidenceController: EvidenceViewController;
  registerWikiHost: (host: WikiHostRegistration | null) => () => void;
  lastTriggerRef: RefObject<HTMLElement | null>;
  setPendingAttachment: (attachment: PendingChatAttachment | null) => void;
  stopChat: () => void;
}

export interface WikiAssistantSessionValue {
  panel: "closed" | WikiPanelTab;
  backendAvailable: BackendAvailability;
  snapshotError: string;
  wikiHost: WikiHostRegistration | null;
}

export interface WikiAssistantContextValue extends WikiAssistantActionsValue, WikiAssistantSessionValue {}

const SNAPSHOT_ERROR_MSG = "未能更新，仍显示以上版本。连接问答服务后可重试刷新。";
const getServerBackendAvailability = (): BackendAvailability => "unknown";

const WikiAssistantActionsContext = createContext<WikiAssistantActionsValue | null>(null);
const WikiAssistantSessionContext = createContext<WikiAssistantSessionValue | null>(null);
const WikiChatStoreContext = createContext<ChatController | null>(null);
const WikiAssistantContext = createContext<WikiAssistantContextValue | null>(null);

export interface WikiAssistantControllerState {
  panel: "closed" | WikiPanelTab;
}

export function createWikiAssistantController(deps: {
  active?: boolean | undefined;
  getChat: () => Pick<ChatState, "busy" | "send" | "setInput" | "setPendingAttachment"> & {
    readonly input?: string | undefined;
  };
  getBackendAvailable?: (() => BackendAvailability) | undefined;
  getReaderMode?: (() => "build" | "local") | undefined;
  hasLoadedEvidence?: (() => boolean) | undefined;
  onPreloadEvidence?: (() => void) | undefined;
  lastTriggerRef?: RefObject<HTMLElement | null> | undefined;
}) {
  let active = deps.active ?? true;
  let state: WikiAssistantControllerState = { panel: "closed" };
  const listeners = new Set<() => void>();
  const lastTriggerRef: RefObject<HTMLElement | null> = deps.lastTriggerRef ?? { current: null };

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const setPanel = (nextPanel: "closed" | WikiPanelTab) => {
    const resolved = active ? nextPanel : "closed";
    if (state.panel === resolved) return;
    state = { panel: resolved };
    notify();
  };

  const setActive = (nextActive: boolean) => {
    active = nextActive;
    if (!active && state.panel !== "closed") {
      state = { panel: "closed" };
      notify();
    }
  };

  const openChat = (options?: OpenChatOptions) => {
    if (options?.trigger !== undefined) {
      lastTriggerRef.current = options.trigger ?? null;
    }
    if (active) setPanel("chat");
    const chat = deps.getChat();
    if (options?.pendingAttachment && chat.setPendingAttachment) {
      chat.setPendingAttachment(options.pendingAttachment);
      if (options.prompt !== undefined) {
        chat.setInput(options.prompt);
      }
      if (options.submit && !chat.busy) {
        void chat.send();
      }
      return;
    }
    if (options?.prompt) {
      if (options.submit && !chat.busy) {
        void chat.send(options.prompt);
      } else {
        const existing = chat.input?.trim() ?? "";
        const incoming = options.prompt.trim();
        if (existing && incoming) {
          if (!existing.includes(incoming)) {
            chat.setInput(`${existing}\n${options.prompt}`);
          }
        } else {
          chat.setInput(options.prompt);
        }
      }
    }
  };

  const openEvidence = (trigger?: HTMLElement | null) => {
    if (trigger !== undefined) {
      lastTriggerRef.current = trigger ?? null;
    }
    if (active) setPanel("evidence");
  };

  const toggleInspector = (trigger?: HTMLElement | null) => {
    if (trigger !== undefined) {
      lastTriggerRef.current = trigger ?? null;
    }
    if (!active) return;
    if (state.panel !== "closed") {
      setPanel("closed");
      return;
    }
    const target = resolveDefaultInspectorTab({
      backendAvailable: deps.getBackendAvailable?.() ?? "unknown",
      readerMode: deps.getReaderMode?.(),
      hasLoadedEvidence: deps.hasLoadedEvidence?.() ?? false,
    });
    if (target === "evidence") {
      deps.onPreloadEvidence?.();
    }
    setPanel(target);
  };

  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setActive,
    setPanel,
    openChat,
    openEvidence,
    toggleInspector,
    lastTriggerRef,
  };
}

let eagerRequestReaderSnapshot: typeof import("./api").requestReaderSnapshot | null = null;
if (import.meta.env.MODE === "test") {
  eagerRequestReaderSnapshot = (await import("./api")).requestReaderSnapshot;
}

export async function runAssistantSnapshotRefresh(
  signal?: AbortSignal,
  onSnapshotError: (message: string) => void = () => {},
): Promise<boolean> {
  if (signal?.aborted) return false;
  const requestReaderSnapshot = eagerRequestReaderSnapshot ?? (await import("./api")).requestReaderSnapshot;
  if (signal?.aborted) return false;
  const snapshotPromise = requestReaderSnapshot(getBootstrapReaderMeta().revision);
  snapshotPromise.catch(() => {});
  try {
    const { refreshReaderSnapshot } = await import("../../content/wiki/index");
    if (signal?.aborted) return false;
    const updated = await refreshReaderSnapshot(() => snapshotPromise, signal);
    if (updated) onSnapshotError("");
    return updated;
  } catch (error) {
    if (isStaticOfflineError(error)) {
      if (!signal?.aborted) onSnapshotError("");
      return false;
    }
    if (!signal?.aborted) onSnapshotError(SNAPSHOT_ERROR_MSG);
    throw error;
  }
}

export function WikiAssistantProvider({
  active = true,
  chatStore: externalChatStore,
  children,
}: {
  active?: boolean | undefined;
  chatStore?: ChatController | undefined;
  children: ReactNode;
}) {
  const [internalChatStore] = useState<ChatController>(() => externalChatStore ?? createChatController());
  const chatStore = externalChatStore ?? internalChatStore;
  useEffect(() => {
    if (externalChatStore) return;
    return bindPageHideFlush(window, chatStore);
  }, [chatStore, externalChatStore]);

  const backendAvailable = useSyncExternalStore(
    subscribeBackendAvailability,
    getBackendAvailability,
    getServerBackendAvailability,
  );
  const [snapshotError, setSnapshotError] = useState("");
  const [wikiHost, setWikiHost] = useState<WikiHostRegistration | null>(null);
  const wikiHostRef = useRef<WikiHostRegistration | null>(null);
  wikiHostRef.current = wikiHost;
  const backendRef = useRef<BackendAvailability>(backendAvailable);
  backendRef.current = backendAvailable;
  const [evidenceController] = useState<EvidenceViewController>(() =>
    createEvidenceViewController({
      loadPageEvidence: (pageId) =>
        import("../../content/wiki/index").then((mod) => mod.ensurePageEvidence(pageId)),
    }),
  );
  const preloadDefaultEvidence = useCallback(
    (preferredPageId?: string) => {
      const st = evidenceController.getState();
      if (st.target && st.status !== "idle") return;
      const meta = getBootstrapReaderMeta();
      const targetId = resolveBootstrapFallbackEvidencePageId(
        preferredPageId ?? wikiHostRef.current?.currentId,
      );
      if (targetId) {
        void evidenceController.openForSource(targetId, meta.revision, 0);
      }
    },
    [evidenceController],
  );
  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const chatStoreRef = useRef(chatStore);
  chatStoreRef.current = chatStore;
  const [controller] = useState(() =>
    createWikiAssistantController({
      active,
      getChat: () => chatStoreRef.current.getState(),
      getBackendAvailable: () => backendRef.current,
      getReaderMode: () => getBootstrapReaderMeta().mode,
      hasLoadedEvidence: () => {
        const st = evidenceController.getState();
        return Boolean(st.target && st.status !== "idle");
      },
      onPreloadEvidence: () => preloadDefaultEvidence(),
      lastTriggerRef,
    }),
  );
  const openEvidenceForPage = useCallback(
    (preferredPageId?: string, trigger?: HTMLElement | null) => {
      const meta = getBootstrapReaderMeta();
      const targetId = resolveBootstrapFallbackEvidencePageId(
        preferredPageId ?? wikiHostRef.current?.currentId,
      );
      if (targetId) {
        const st = evidenceController.getState();
        const sameLoadedTarget =
          st.status !== "idle" &&
          st.pageId === targetId &&
          st.target?.kind === "source" &&
          st.target.sourceIndex === 0;
        if (!sameLoadedTarget) {
          void evidenceController.openForSource(targetId, meta.revision, 0);
        }
      }
      controller.openEvidence(trigger);
    },
    [controller, evidenceController],
  );
  const { panel } = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);

  useEffect(() => {
    controller.setActive(active);
  }, [active, controller]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    return runAssistantSnapshotRefresh(signal, setSnapshotError);
  }, []);

  const snapshotRefreshedRef = useRef(false);
  const refreshAttemptRef = useRef(0);
  const needsFullSnapshot = wikiHost !== null || panel !== "closed";

  useEffect(() => {
    if (!active) return;
    if (isPureStaticDeployment()) {
      if (getBackendAvailability() === "unknown") {
        setBackendAvailability("offline");
      }
      return;
    }
    const abortController = new AbortController();
    if (needsFullSnapshot) {
      if (!snapshotRefreshedRef.current) {
        const attempt = ++refreshAttemptRef.current;
        snapshotRefreshedRef.current = true;
        let completed = false;
        void refresh(abortController.signal)
          .then((ok) => {
            if (refreshAttemptRef.current !== attempt) return;
            if (!abortController.signal.aborted && ok) {
              completed = true;
            } else {
              snapshotRefreshedRef.current = false;
            }
          })
          .catch(() => {
            if (refreshAttemptRef.current === attempt) {
              snapshotRefreshedRef.current = false;
            }
          });
        return () => {
          abortController.abort();
          if (!completed && refreshAttemptRef.current === attempt) {
            snapshotRefreshedRef.current = false;
          }
        };
      }
    } else if (!snapshotRefreshedRef.current) {
      void import("./api")
        .then(({ probeBackendHealth }) =>
          abortController.signal.aborted
            ? undefined
            : probeBackendHealth(fetch, undefined, abortController.signal),
        )
        .then((verdict) => {
          if (!abortController.signal.aborted && verdict === "online") {
            markBootstrapLocalSessionOnline();
          }
        });
    }
    return () => abortController.abort();
  }, [active, needsFullSnapshot, refresh]);

  useEffect(() => {
    if (!active) return;
    const onChanged = () => void refresh().catch(() => window.location.reload());
    import.meta.hot?.on("wiki:changed", onChanged);
    return () => import.meta.hot?.off("wiki:changed", onChanged);
  }, [active, refresh]);

  const registerWikiHost = useCallback((host: WikiHostRegistration | null) => {
    setWikiHost(host);
    return () => {
      setWikiHost((prev) => (prev === host ? null : prev));
    };
  }, []);

  const setPendingAttachment = useCallback((attachment: PendingChatAttachment | null) => {
    chatStoreRef.current.setPendingAttachment(attachment);
  }, []);

  const stopChat = useCallback(() => {
    chatStoreRef.current.stop();
  }, []);

  const actions = useMemo<WikiAssistantActionsValue>(
    () => ({
      setPanel: controller.setPanel,
      setSnapshotError,
      refresh,
      openChat: controller.openChat,
      openEvidence: controller.openEvidence,
      openEvidenceForPage,
      toggleInspector: controller.toggleInspector,
      preloadDefaultEvidence,
      evidenceController,
      registerWikiHost,
      lastTriggerRef,
      setPendingAttachment,
      stopChat,
    }),
    [
      controller,
      refresh,
      openEvidenceForPage,
      preloadDefaultEvidence,
      evidenceController,
      registerWikiHost,
      setPendingAttachment,
      stopChat,
    ],
  );

  const session = useMemo<WikiAssistantSessionValue>(
    () => ({
      panel,
      backendAvailable,
      snapshotError,
      wikiHost,
    }),
    [panel, backendAvailable, snapshotError, wikiHost],
  );

  const value = useMemo<WikiAssistantContextValue>(
    () => ({
      ...actions,
      ...session,
    }),
    [actions, session],
  );

  return (
    <WikiChatStoreContext.Provider value={chatStore}>
      <WikiAssistantActionsContext.Provider value={actions}>
        <WikiAssistantSessionContext.Provider value={session}>
          <WikiAssistantContext.Provider value={value}>{children}</WikiAssistantContext.Provider>
        </WikiAssistantSessionContext.Provider>
      </WikiAssistantActionsContext.Provider>
    </WikiChatStoreContext.Provider>
  );
}

export function useOptionalWikiAssistantActions(): WikiAssistantActionsValue | null {
  return useContext(WikiAssistantActionsContext);
}

export function useWikiAssistantActions(): WikiAssistantActionsValue {
  const ctx = useContext(WikiAssistantActionsContext);
  if (!ctx) throw new Error("useWikiAssistantActions 必须在 WikiAssistantProvider 内调用");
  return ctx;
}

export function useOptionalWikiAssistantSession(): WikiAssistantSessionValue | null {
  return useContext(WikiAssistantSessionContext);
}

export function useOptionalWikiChatStore(): ChatController | null {
  return useContext(WikiChatStoreContext);
}

export function useWikiChatStore(): ChatController {
  const store = useContext(WikiChatStoreContext);
  if (!store) throw new Error("useWikiChatStore 必须在 WikiAssistantProvider 内调用");
  return store;
}

export function useOptionalWikiAssistant(): WikiAssistantContextValue | null {
  return useContext(WikiAssistantContext);
}

export function useWikiAssistant(): WikiAssistantContextValue {
  const ctx = useContext(WikiAssistantContext);
  if (!ctx) throw new Error("useWikiAssistant 必须在 WikiAssistantProvider 内调用");
  return ctx;
}
