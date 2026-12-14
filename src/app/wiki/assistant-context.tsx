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
import {
  createEvidenceViewController,
  ensurePageEvidence,
  getReaderState,
  refreshReaderSnapshot,
} from "../../content/wiki/index";
import type { RegistryEntry } from "../../content/wiki/schema";
import {
  type BackendAvailability,
  getBackendAvailability,
  isStaticOfflineError,
  requestReaderSnapshot,
  setBackendAvailability,
  subscribeBackendAvailability,
} from "./api";

/**
 * 纯静态线上部署（如 GitHub Pages / `vite preview` 构建产物）无后端 `/api/wiki/*` 服务，
 * 跳过首屏必然 404 的自动探测并直接收敛为 `"offline"`；本地 `pnpm dev` 与 `vitest` 保持完整探测行为。
 */
export function isPureStaticDeployment(): boolean {
  return !import.meta.env.DEV && import.meta.env.MODE !== "test";
}

import { type ChatState, type PendingChatAttachment, useChat } from "./chat-controller";
import type { EvidenceViewController } from "./EvidencePane";
import type { WikiPanelTab } from "./WikiPanel";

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
 * Resolve default tab when toggling the global 420px Inspector drawer:
 * - Static/offline builds or an already-loaded AST pin open straight to "evidence" (never an inert offline chat box).
 * - Local authoring sessions with no pinned evidence default to "chat".
 */
export function resolveDefaultInspectorTab(opts: {
  backendAvailable: BackendAvailability;
  hasLoadedEvidence: boolean;
  readerMode?: "build" | "local" | undefined;
}): "evidence" | "chat" {
  if (opts.backendAvailable === "offline" || opts.readerMode === "build" || opts.hasLoadedEvidence) {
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

export interface WikiAssistantContextValue {
  panel: "closed" | WikiPanelTab;
  setPanel: (panel: "closed" | WikiPanelTab) => void;
  backendAvailable: BackendAvailability;
  snapshotError: string;
  setSnapshotError: (message: string) => void;
  refresh: (signal?: AbortSignal) => Promise<boolean>;
  openChat: (options?: OpenChatOptions) => void;
  openEvidence: (trigger?: HTMLElement | null) => void;
  toggleInspector: (trigger?: HTMLElement | null) => void;
  preloadDefaultEvidence: (preferredPageId?: string) => void;
  evidenceController: EvidenceViewController;
  registerWikiHost: (host: WikiHostRegistration | null) => () => void;
  wikiHost: WikiHostRegistration | null;
  chat: ChatState;
  lastTriggerRef: RefObject<HTMLElement | null>;
}

const SNAPSHOT_ERROR_MSG = "未能更新，仍显示以上版本。连接问答服务后可重试刷新。";
const getServerBackendAvailability = (): BackendAvailability => "unknown";

const WikiAssistantContext = createContext<WikiAssistantContextValue | null>(null);

export interface WikiAssistantControllerState {
  panel: "closed" | WikiPanelTab;
}

export function createWikiAssistantController(deps: {
  active?: boolean | undefined;
  getChat: () => Pick<ChatState, "busy" | "send" | "setInput" | "setPendingAttachment">;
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
        chat.setInput(options.prompt);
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

export async function runAssistantSnapshotRefresh(
  signal?: AbortSignal,
  onSnapshotError: (message: string) => void = () => {},
): Promise<boolean> {
  try {
    const updated = await refreshReaderSnapshot(
      () => requestReaderSnapshot(getReaderState().revision),
      signal,
    );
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
  children,
}: {
  active?: boolean | undefined;
  children: ReactNode;
}) {
  const chat = useChat();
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
    createEvidenceViewController({ loadPageEvidence: ensurePageEvidence }),
  );
  const preloadDefaultEvidence = useCallback(
    (preferredPageId?: string) => {
      const st = evidenceController.getState();
      if (st.target && st.status !== "idle") return;
      const reader = getReaderState();
      const targetId = resolveFallbackEvidencePageId(
        reader.pages,
        preferredPageId ?? wikiHostRef.current?.currentId,
      );
      if (targetId) {
        void evidenceController.openForSource(targetId, reader.revision, 0);
      }
    },
    [evidenceController],
  );
  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const chatRef = useRef(chat);
  chatRef.current = chat;
  const [controller] = useState(() =>
    createWikiAssistantController({
      active,
      getChat: () => chatRef.current,
      getBackendAvailable: () => backendRef.current,
      getReaderMode: () => getReaderState().mode,
      hasLoadedEvidence: () => {
        const st = evidenceController.getState();
        return Boolean(st.target && st.status !== "idle");
      },
      onPreloadEvidence: () => preloadDefaultEvidence(),
      lastTriggerRef,
    }),
  );
  const { panel } = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);

  useEffect(() => {
    controller.setActive(active);
  }, [active, controller]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    return runAssistantSnapshotRefresh(signal, setSnapshotError);
  }, []);

  useEffect(() => {
    if (!active) return;
    if (isPureStaticDeployment()) {
      if (getBackendAvailability() === "unknown") {
        setBackendAvailability("offline");
      }
      return;
    }
    const controller = new AbortController();
    void refresh(controller.signal).catch(() => {});
    return () => controller.abort();
  }, [active, refresh]);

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

  const value = useMemo<WikiAssistantContextValue>(
    () => ({
      panel,
      setPanel: controller.setPanel,
      backendAvailable,
      snapshotError,
      setSnapshotError,
      refresh,
      openChat: controller.openChat,
      openEvidence: controller.openEvidence,
      toggleInspector: controller.toggleInspector,
      preloadDefaultEvidence,
      evidenceController,
      registerWikiHost,
      wikiHost,
      chat,
      lastTriggerRef,
    }),
    [
      panel,
      controller,
      backendAvailable,
      snapshotError,
      refresh,
      preloadDefaultEvidence,
      evidenceController,
      registerWikiHost,
      wikiHost,
      chat,
    ],
  );

  return <WikiAssistantContext.Provider value={value}>{children}</WikiAssistantContext.Provider>;
}

export function useOptionalWikiAssistant(): WikiAssistantContextValue | null {
  return useContext(WikiAssistantContext);
}

export function useWikiAssistant(): WikiAssistantContextValue {
  const ctx = useContext(WikiAssistantContext);
  if (!ctx) throw new Error("useWikiAssistant 必须在 WikiAssistantProvider 内调用");
  return ctx;
}
