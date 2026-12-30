import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { pageDisplayTitle } from "../../content/wiki/param-display";
import type { RegistryEntry } from "../../content/wiki/schema";
import type { BackendAvailability } from "./api";
import { canSubmitLiveWikiChat, type OpenChatOptions } from "./assistant-context";
import { requestOpenQuickSearch } from "./quickSearchEvents";

export const YIELD_TARGET_SELECTOR =
  '.wiki-scene-player, .wiki-scene-workbench, .ls-trench, [data-testid="lab-specimen-root"], .lab-specimen, .wiki-diagram';

export type AskDockPage = Pick<RegistryEntry, "id" | "type" | "title" | "aliases" | "sources">;

export interface AskDockExample {
  readonly chipLabel: string;
  readonly prompt: string;
}

const CURATED_DOCK_EXAMPLES: Record<string, AskDockExample> = {
  "kv-cache-memory-profiling": {
    chipLabel: "为什么 1-u 会挤爆 ACLGraph？",
    prompt: "为什么 gpu_memory_utilization (u) 过高时，预算外 1-u 余量不足会挤爆 ACLGraph 静态图捕获？",
  },
  "acl-graph": {
    chipLabel: "FULL 与 PIECEWISE 差多少显存？",
    prompt: "ACLGraph 的 FULL 与 PIECEWISE 模式在显存占用与捕获稳定性上有哪些关键差异？",
  },
  "paged-attention": {
    chipLabel: "为什么必须扣留 Block #0？",
    prompt: "PagedAttention 物理块池为什么必须扣留 Block #0，以及多卡木桶对齐是怎么算的？",
  },
  "device-memory": {
    chipLabel: "为什么 64G 卡可见只有 60.96G？",
    prompt: "昇腾 910B3 标称 64 GiB HBM，为什么 acl.rt 可见总显存只有约 60.96 GiB？",
  },
  "tensor-parallel": {
    chipLabel: "TP=8 为何反推高图显存？",
    prompt: "为什么固定 u 把 TP 从 1 扩到 8 后，ACLGraph 静态图显存反而会逆向增长？",
  },
  "collective-communication": {
    chipLabel: "HCCL 缓冲为何不能二次扣减？",
    prompt: "为什么 HCCL 通信域缓冲已经计入 non_torch_increase，估算显存时不能二次扣减？",
  },
};

function clipSubject(text: string, maxChars: number): string {
  const clean = text.replace(/^--/, "").trim();
  return clean.length > maxChars ? `${clean.slice(0, maxChars - 1)}…` : clean;
}

export function pickAskDockExample(page: AskDockPage): AskDockExample {
  const curated = CURATED_DOCK_EXAMPLES[page.id];
  if (curated) return curated;
  const fullTitle = pageDisplayTitle(page);
  const shortTitle = fullTitle.split(/[：:]/)[0]?.trim() || fullTitle;
  if (page.type === "param") {
    return {
      chipLabel: `${clipSubject(shortTitle, 14)} 调参边界？`,
      prompt: `${fullTitle} 的默认行为、调参边界与常见误用风险是什么？`,
    };
  }
  if (page.type === "feature") {
    return {
      chipLabel: `${clipSubject(shortTitle, 13)} 的代价与限制？`,
      prompt: `在昇腾部署中开启「${shortTitle}」省下了什么开销，有哪些前置条件或版本限制？`,
    };
  }
  return {
    chipLabel: `${clipSubject(shortTitle, 14)} 的核心机制？`,
    prompt: `结合源码讲清「${shortTitle}」的核心机制、显存/吞吐代价与常见踩坑点。`,
  };
}

export function isOfflineAskMode(
  backendAvailable: BackendAvailability,
  readerMode: "build" | "local",
): boolean {
  return !canSubmitLiveWikiChat(backendAvailable, readerMode);
}

export function shouldIgnoreSlashShortcut(target: EventTarget | null, hasModalOpen = false): boolean {
  if (hasModalOpen) return true;
  if (!target || typeof (target as { tagName?: unknown }).tagName !== "string") return false;
  const el = target as HTMLElement;
  const tag = el.tagName.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === "function" && el.closest('[contenteditable="true"], [role="spinbutton"]')) {
    return true;
  }
  return false;
}

export function resolveAskDockFocusOrigin<T>(trigger: T | null, yielding: boolean): T | null {
  return yielding ? null : trigger;
}

export function blurFocusedElementInside(
  container: { contains(node: unknown): boolean } | null,
  activeElement: unknown,
): boolean {
  if (!container || !activeElement) return false;
  const focusable = activeElement as { blur?: unknown };
  if (typeof focusable.blur !== "function") return false;
  if (!container.contains(activeElement)) return false;
  (focusable as { blur(): void }).blur();
  return true;
}

interface YieldObserverHost {
  readonly bodyEl: Pick<Element, "querySelectorAll">;
  readonly onYieldChange: (yielding: boolean) => void;
  readonly getViewportHeight?: () => number;
  readonly createIntersectionObserver?: (
    callback: (entries: ReadonlyArray<{ target: Element; isIntersecting: boolean }>) => void,
    options: IntersectionObserverInit,
  ) => Pick<IntersectionObserver, "observe" | "unobserve" | "disconnect">;
  readonly createMutationObserver?: (
    callback: MutationCallback,
  ) => Pick<MutationObserver, "observe" | "disconnect"> | null;
  readonly addResizeListener?: (listener: () => void) => void;
  readonly removeResizeListener?: (listener: () => void) => void;
}

export function attachYieldObserver({
  bodyEl,
  onYieldChange,
  getViewportHeight = () => window.innerHeight,
  createIntersectionObserver = (cb, opts) => new IntersectionObserver(cb, opts),
  createMutationObserver = (cb) =>
    typeof MutationObserver !== "undefined" ? new MutationObserver(cb) : null,
  addResizeListener = (fn) => window.addEventListener("resize", fn, { passive: true }),
  removeResizeListener = (fn) => window.removeEventListener("resize", fn),
}: YieldObserverHost): () => void {
  let observer: Pick<IntersectionObserver, "observe" | "unobserve" | "disconnect"> | null = null;
  const observed = new Set<Element>();
  const intersecting = new Set<Element>();
  let currentTopInset = -1;

  const createObserverForInset = (topInset: number) => {
    observer?.disconnect();
    intersecting.clear();
    currentTopInset = topInset;
    observer = createIntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            intersecting.add(entry.target);
          } else {
            intersecting.delete(entry.target);
          }
        }
        onYieldChange(intersecting.size > 0);
      },
      { root: null, rootMargin: `-${topInset}px 0px 0px 0px`, threshold: 0 },
    );
    for (const el of [...observed]) {
      if (!el.isConnected) {
        observed.delete(el);
        continue;
      }
      observer.observe(el);
    }
    if (observed.size === 0) {
      onYieldChange(false);
    }
  };

  const registerTargetsInSubtree = (node: Node) => {
    if (node.nodeType !== 1) return;
    const rootEl = node as Element;
    if (rootEl.matches(YIELD_TARGET_SELECTOR) && !observed.has(rootEl)) {
      observed.add(rootEl);
      observer?.observe(rootEl);
    }
    for (const child of rootEl.querySelectorAll(YIELD_TARGET_SELECTOR)) {
      if (!observed.has(child)) {
        observed.add(child);
        observer?.observe(child);
      }
    }
  };

  for (const el of bodyEl.querySelectorAll(YIELD_TARGET_SELECTOR)) {
    observed.add(el);
  }
  createObserverForInset(Math.max(0, getViewportHeight() - 96));

  const mutationObserver = createMutationObserver((records) => {
    let hadRemovals = false;
    for (const record of records) {
      for (const added of record.addedNodes) {
        registerTargetsInSubtree(added);
      }
      for (const removed of record.removedNodes) {
        if (removed.nodeType === 1) hadRemovals = true;
      }
    }
    if (hadRemovals && observed.size > 0) {
      let intersectingChanged = false;
      for (const tracked of [...observed]) {
        if (!tracked.isConnected) {
          observer?.unobserve(tracked);
          observed.delete(tracked);
          if (intersecting.delete(tracked)) intersectingChanged = true;
        }
      }
      if (intersectingChanged) {
        onYieldChange(intersecting.size > 0);
      }
    }
  });
  mutationObserver?.observe(bodyEl as unknown as Node, { childList: true, subtree: true });

  const onResize = () => {
    const nextTopInset = Math.max(0, getViewportHeight() - 96);
    if (nextTopInset === currentTopInset) return;
    createObserverForInset(nextTopInset);
  };
  addResizeListener(onResize);

  return () => {
    observer?.disconnect();
    mutationObserver?.disconnect();
    removeResizeListener(onResize);
  };
}

export interface WikiAskDockProps {
  page: AskDockPage;
  hidden?: boolean | undefined;
  dimmed?: boolean | undefined;
  backendAvailable: BackendAvailability;
  readerMode: "build" | "local";
  bodyRef: RefObject<HTMLElement | null>;
  onOpenChat: (options?: OpenChatOptions) => void;
  onOpenEvidence: (trigger?: HTMLElement | null) => void;
}

export function WikiAskDock({
  page,
  hidden = false,
  dimmed = false,
  backendAvailable,
  readerMode,
  bodyRef,
  onOpenChat,
  onOpenEvidence,
}: WikiAskDockProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [yielding, setYielding] = useState(false);
  const offline = isOfflineAskMode(backendAvailable, readerMode);
  const example = useMemo(() => pickAskDockExample(page), [page]);

  // Blur any focused control inside the dock when it yields or hides so focus never stays on a hidden control.
  useEffect(() => {
    if (!hidden && !yielding) return;
    blurFocusedElementInside(wrapRef.current, document.activeElement);
  }, [hidden, yielding]);

  // Global `/` shortcut on /wiki/* articles (guarded against editable fields, IME & open dialogs)
  useEffect(() => {
    if (hidden) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      const modalOpen = Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
      if (shouldIgnoreSlashShortcut(event.target, modalOpen)) return;
      event.preventDefault();
      const focusOrigin = resolveAskDockFocusOrigin(triggerRef.current, yielding);
      if (offline) {
        requestOpenQuickSearch({ origin: focusOrigin });
      } else {
        onOpenChat({ trigger: focusOrigin });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hidden, offline, onOpenChat, yielding]);

  // Yield smoothly whenever a 3D scene player, caliper specimen, or wiki diagram figure occupies
  // the bottom 96px viewport band. Maintains observed yield targets incrementally across DOM
  // mutations instead of disconnecting and re-querying the entire article body on every tick.
  useEffect(() => {
    if (hidden) {
      setYielding(false);
      return;
    }
    const bodyEl = bodyRef.current;
    if (!bodyEl || typeof IntersectionObserver === "undefined") return;
    return attachYieldObserver({ bodyEl, onYieldChange: setYielding });
  }, [hidden, bodyRef]);

  const wrapClass = [
    "wiki-ask-dock-wrap",
    hidden ? "is-hidden" : "",
    yielding ? "is-yielding" : "",
    dimmed ? "is-dimmed" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={wrapRef}
      className={wrapClass}
      data-testid="wiki-ask-dock"
      data-mode={offline ? "offline" : "online"}
      data-yielding={yielding ? "true" : undefined}
      aria-hidden={hidden || yielding || undefined}
    >
      <section className="wiki-ask-dock" aria-label={offline ? "全库检索与源码证据" : "对照本篇追问"}>
        {offline ? (
          <>
            <button
              ref={triggerRef}
              type="button"
              className="wiki-ask-dock-trigger"
              data-testid="wiki-ask-dock-trigger"
              tabIndex={hidden || yielding ? -1 : 0}
              onClick={(event) => requestOpenQuickSearch({ origin: event.currentTarget })}
            >
              <span className="wiki-ask-dock-spark" aria-hidden="true">
                ✦
              </span>
              <span className="wiki-ask-dock-placeholder">检索全库或直查本页 AST 源码 (Ctrl+K)</span>
            </button>
            {page.sources.length > 0 && (
              <>
                <span className="wiki-ask-dock-sep" aria-hidden="true" />
                <button
                  type="button"
                  className="wiki-ask-dock-chip"
                  data-testid="wiki-ask-dock-evidence"
                  tabIndex={hidden || yielding ? -1 : 0}
                  onClick={(event) => onOpenEvidence(event.currentTarget)}
                >
                  查本页源码证据
                </button>
              </>
            )}
          </>
        ) : (
          <>
            <button
              ref={triggerRef}
              type="button"
              className="wiki-ask-dock-trigger"
              data-testid="wiki-ask-dock-trigger"
              tabIndex={hidden || yielding ? -1 : 0}
              onClick={(event) => onOpenChat({ trigger: event.currentTarget })}
            >
              <span className="wiki-ask-dock-spark" aria-hidden="true">
                ✦
              </span>
              <span className="wiki-ask-dock-placeholder">对照本篇与源码追问…</span>
            </button>
            <button
              type="button"
              className="wiki-ask-dock-chip"
              data-testid="wiki-ask-dock-chip"
              title={example.prompt}
              tabIndex={hidden || yielding ? -1 : 0}
              onClick={(event) =>
                onOpenChat({ prompt: example.prompt, submit: true, trigger: event.currentTarget })
              }
            >
              例：{example.chipLabel}
            </button>
            <span className="wiki-ask-dock-sep" aria-hidden="true" />
            <button
              type="button"
              className="wiki-ask-dock-submit"
              data-testid="wiki-ask-dock-submit"
              title="按 / 发起追问"
              tabIndex={hidden || yielding ? -1 : 0}
              onClick={(event) => onOpenChat({ trigger: event.currentTarget })}
            >
              <kbd className="wiki-kbd-chip">/</kbd>
              <span>提问</span>
              <kbd className="wiki-kbd-chip">↵</kbd>
            </button>
          </>
        )}
      </section>
    </div>
  );
}
