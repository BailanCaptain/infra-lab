import { useLayoutEffect, useRef, useState } from "react";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ResizeSessionOptions {
  readonly side: "directory" | "assistant";
  readonly storageKey: string;
  readonly getStorage?: () => StorageLike | null;
  readonly applyCandidateWidth: (requestedWidth: number) => number | null;
  /** 拖拽过程仅写入目标 CSS 宽度，不做同步强制回流测量；松手时再由 commitWidth 统一量取真实落点。 */
  readonly previewCandidateWidth?: (requestedWidth: number) => void;
  readonly commitWidth?: (requestedWidth: number) => number | null;
  readonly resetStyleWidth: () => void;
  readonly setResizingClass?: (active: boolean) => void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * 分隔条调整会话：仅当方向键或指针拖拽实际改变了列宽时才持久化测量后的真实最终宽度；
 * 无关按键、原地点击、触边未发生宽度变化的操作绝不写入偏好，键盘失焦时自动落盘未提交的有效微调。
 */
export function createResizeSession({
  side,
  storageKey,
  getStorage = defaultStorage,
  applyCandidateWidth,
  previewCandidateWidth,
  commitWidth,
  resetStyleWidth,
  setResizingClass,
}: ResizeSessionOptions) {
  const direction = side === "directory" ? 1 : -1;
  let drag: {
    startX: number;
    startWidth: number;
    startRounded: number;
    latestRounded: number;
    latestRequested: number;
    moved: boolean;
  } | null = null;
  let keyPendingWidth: number | null = null;

  const persistWidth = (value: number) => {
    try {
      getStorage()?.setItem(storageKey, String(value));
    } catch {
      /* Keep the current layout when storage is unavailable. */
    }
  };

  const flushKeySave = () => {
    if (keyPendingWidth === null) return;
    const value = keyPendingWidth;
    keyPendingWidth = null;
    persistWidth(value);
  };

  return {
    pointerDown(button: number, clientX: number, currentWidth: number): boolean {
      if (button !== 0) return false;
      flushKeySave();
      const rounded = Math.round(currentWidth);
      drag = {
        startX: clientX,
        startWidth: currentWidth,
        startRounded: rounded,
        latestRounded: rounded,
        latestRequested: currentWidth,
        moved: false,
      };
      setResizingClass?.(true);
      return true;
    },
    pointerMove(clientX: number): number | null {
      if (!drag) return null;
      const requested = drag.startWidth + (clientX - drag.startX) * direction;
      drag.latestRequested = requested;
      drag.moved = true;
      if (previewCandidateWidth) {
        previewCandidateWidth(requested);
        return null;
      }
      const actual = applyCandidateWidth(requested);
      if (actual !== null) drag.latestRounded = actual;
      return actual;
    },
    pointerFinish(): void {
      if (!drag) {
        setResizingClass?.(false);
        return;
      }
      const finished = drag;
      drag = null;
      if (finished.moved && commitWidth) {
        const committed = commitWidth(finished.latestRequested);
        if (committed !== null) finished.latestRounded = committed;
      }
      setResizingClass?.(false);
      if (finished.latestRounded === finished.startRounded) return;
      persistWidth(finished.latestRounded);
    },
    keyDown(key: string, currentWidth: number): boolean {
      if (key !== "ArrowLeft" && key !== "ArrowRight") return false;
      const before = Math.round(currentWidth);
      const delta = (key === "ArrowRight" ? 16 : -16) * direction;
      const actual = applyCandidateWidth(currentWidth + delta);
      if (actual !== null && actual !== before) {
        keyPendingWidth = actual;
      }
      return true;
    },
    keyUp(key: string): void {
      if (key !== "ArrowLeft" && key !== "ArrowRight") return;
      flushKeySave();
    },
    blur(): void {
      flushKeySave();
    },
    doubleClick(): void {
      drag = null;
      keyPendingWidth = null;
      setResizingClass?.(false);
      resetStyleWidth();
      try {
        getStorage()?.removeItem(storageKey);
      } catch {
        /* Default width still applies. */
      }
    },
  };
}

/** Resize the existing column without remounting the article, chat or 3D canvases. */
export function ReaderResizeHandle({ side }: { side: "directory" | "assistant" }) {
  const handle = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(side === "directory" ? 224 : 420);
  const variable = `--reader-${side}-width`;
  const storageKey = `infra-reader-${side}-width`;
  const columnSelector = side === "directory" ? ".reader-directory" : ".wiki-panel";

  // 两侧 CSS 变量 --reader-directory-size 与 --reader-assistant-size 都在 .knowledge-reader 上求值，
  // 必须统一写到 .knowledge-reader，否则写到子级 .wiki-shell 无法驱动 --reader-directory-size。
  const scopeSelector = ".knowledge-reader";
  const resolveContainer = () =>
    handle.current?.closest<HTMLElement>(scopeSelector) ??
    handle.current?.closest<HTMLElement>(".wiki-shell");

  const rafRef = useRef<number | null>(null);
  const pendingPreviewRef = useRef<number | null>(null);
  const dragStartInlineRef = useRef<string>("");
  const dragStartWidthRef = useRef<number>(0);
  const dragBoundsRef = useRef<{ min: number; max: number }>({
    min: side === "directory" ? 180 : 320,
    max: side === "directory" ? 420 : 1100,
  });

  const cancelPendingPreview = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pendingPreviewRef.current = null;
  };

  const computeDragBounds = (shell: HTMLElement): { min: number; max: number } => {
    const vw = typeof window !== "undefined" ? window.innerWidth : shell.clientWidth || 1440;
    if (side === "directory") {
      return { min: 180, max: Math.max(180, Math.min(420, Math.floor(vw * 0.3))) };
    }
    if (vw <= 1179) {
      return { min: 320, max: Math.max(320, vw) };
    }
    const dirEl = shell.querySelector<HTMLElement>(".reader-directory");
    const dirW = dirEl ? dirEl.getBoundingClientRect().width : 224;
    const shellW = shell.clientWidth || vw;
    // 与 knowledge-reader.css 的 --reader-assistant-size 上限一致（保留至少 520px 正文 + 留白）
    const maxDocked = Math.max(340, Math.min(820, Math.floor(shellW - dirW - 560)));
    return { min: 340, max: maxDocked };
  };

  const sessionRef = useRef<ReturnType<typeof createResizeSession> | null>(null);
  if (!sessionRef.current) {
    const measureAndClamp = (value: number, prevInline: string, prevWidth: number) => {
      const shell = resolveContainer();
      const column = handle.current?.closest<HTMLElement>(columnSelector);
      if (!shell || !column) return null;
      // CSS owns the limits for docked columns versus overlay drawers.
      shell.style.setProperty(variable, `${Math.round(value)}px`);
      const actual = Math.round(column.getBoundingClientRect().width);
      if (actual === prevWidth && !prevInline) {
        shell.style.removeProperty(variable);
      } else {
        shell.style.setProperty(variable, `${actual}px`);
      }
      setWidth(actual);
      return actual;
    };

    sessionRef.current = createResizeSession({
      side,
      storageKey,
      applyCandidateWidth(value) {
        const shell = resolveContainer();
        const column = handle.current?.closest<HTMLElement>(columnSelector);
        if (!shell || !column) return null;
        return measureAndClamp(
          value,
          shell.style.getPropertyValue(variable),
          Math.round(column.getBoundingClientRect().width),
        );
      },
      previewCandidateWidth(value) {
        // 拖拽过程只更新被拖栏自身的 inline width（零整篇长文重排、零强制回流测量、零 React 重渲染），
        // 松手时再一次性写入 .knowledge-reader 变量触发最终三栏对齐，保持 60fps+ 跟手。
        const { min, max } = dragBoundsRef.current;
        pendingPreviewRef.current = Math.min(max, Math.max(min, Math.round(value)));
        if (rafRef.current !== null) return;
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          const next = pendingPreviewRef.current;
          pendingPreviewRef.current = null;
          if (next === null) return;
          const column = handle.current?.closest<HTMLElement>(columnSelector);
          if (column) column.style.width = `${next}px`;
        });
      },
      commitWidth(value) {
        cancelPendingPreview();
        const column = handle.current?.closest<HTMLElement>(columnSelector);
        if (column) column.style.removeProperty("width");
        return measureAndClamp(value, dragStartInlineRef.current, dragStartWidthRef.current);
      },
      resetStyleWidth() {
        cancelPendingPreview();
        const column = handle.current?.closest<HTMLElement>(columnSelector);
        if (column) column.style.removeProperty("width");
        resolveContainer()?.style.removeProperty(variable);
        if (column) setWidth(Math.round(column.getBoundingClientRect().width));
      },
      setResizingClass(active) {
        const shell = resolveContainer();
        if (!shell) return;
        if (active) {
          dragStartInlineRef.current = shell.style.getPropertyValue(variable);
          const col = handle.current?.closest<HTMLElement>(columnSelector);
          dragStartWidthRef.current = col ? Math.round(col.getBoundingClientRect().width) : 0;
          dragBoundsRef.current = computeDragBounds(shell);
        }
        shell.classList.toggle("is-resizing", active);
        shell.classList.toggle(`is-resizing-${side}`, active);
      },
    });
  }
  const session = sessionRef.current;

  useLayoutEffect(() => {
    const shell =
      handle.current?.closest<HTMLElement>(scopeSelector) ??
      handle.current?.closest<HTMLElement>(".wiki-shell");
    const column = handle.current?.closest<HTMLElement>(columnSelector);
    if (!shell || !column) return;
    try {
      const saved = Number(localStorage.getItem(storageKey));
      // The panel announces its grid column after mounting; do not measure that intermediate layout.
      if (saved > 0 && Number.isFinite(saved)) shell.style.setProperty(variable, `${saved}px`);
    } catch {
      /* Storage can be unavailable in private browsing. */
    }
    const observer = new ResizeObserver(() => {
      if (shell.classList.contains("is-resizing")) return;
      setWidth(Math.round(column.getBoundingClientRect().width));
    });
    observer.observe(column);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      pendingPreviewRef.current = null;
      column.style.removeProperty("width");
      observer.disconnect();
      shell.classList.remove("is-resizing", `is-resizing-${side}`);
    };
  }, [columnSelector, side, storageKey, variable]);

  return (
    // biome-ignore lint/a11y/useSemanticElements: an adjustable separator needs value and keyboard interaction.
    <div
      ref={handle}
      className={`reader-resize-handle is-${side}`}
      role="separator"
      tabIndex={0}
      aria-label={side === "directory" ? "调整目录与正文宽度" : "调整问答与正文宽度"}
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={side === "directory" ? 180 : 320}
      aria-valuemax={side === "directory" ? 420 : 1100}
      title="左右拖动调整宽度 · 方向键微调 · 双击复位"
      onPointerDown={(event) => {
        const column = event.currentTarget.closest<HTMLElement>(columnSelector);
        if (!column) return;
        if (!session.pointerDown(event.button, event.clientX, column.getBoundingClientRect().width)) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        session.pointerMove(event.clientX);
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        session.pointerFinish();
      }}
      onPointerCancel={() => {
        session.pointerFinish();
      }}
      onDoubleClick={() => {
        session.doubleClick();
      }}
      onKeyDown={(event) => {
        const column = event.currentTarget.closest<HTMLElement>(columnSelector);
        if (!column) return;
        if (session.keyDown(event.key, column.getBoundingClientRect().width)) {
          event.preventDefault();
        }
      }}
      onKeyUp={(event) => {
        session.keyUp(event.key);
      }}
      onBlur={() => {
        session.blur();
      }}
    >
      <span aria-hidden="true" />
    </div>
  );
}
