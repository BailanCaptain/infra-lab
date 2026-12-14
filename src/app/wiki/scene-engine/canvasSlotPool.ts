/**
 * Hard-capped LRU pool of live in-place WebGL canvas slots (max <= 4 active contexts).
 * Evicted / offscreen slots capture a static snapshot asynchronously via `createImageBitmap`
 * or `canvas.toBlob` (never synchronous `canvas.toDataURL` PNG encoding on the main thread),
 * preventing scroll jank and WebGL context exhaustion across multi-scene articles.
 */
export const MAX_ACTIVE_CANVAS_SLOTS = 4;

const SNAPSHOT_ATTR = "data-frozen-snapshot";
const SNAPSHOT_URL_ATTR = "data-frozen-blob-url";

export interface CanvasSlotEntry {
  readonly id: string;
  readonly host: HTMLElement;
  pinned?: boolean;
  evict: () => void;
}

type CapturedSnapshot =
  | { kind: "bitmap"; bitmap: ImageBitmap; width: number; height: number }
  | { kind: "blob"; url: string };

const activeSlots = new Map<string, CanvasSlotEntry>();
const hostGeneration = new WeakMap<HTMLElement, number>();

function nextHostGeneration(host: HTMLElement): number {
  const next = (hostGeneration.get(host) ?? 0) + 1;
  hostGeneration.set(host, next);
  return next;
}

function isHostGenerationCurrent(host: HTMLElement, gen: number): boolean {
  return (hostGeneration.get(host) ?? 0) === gen;
}

function disposeSnapshot(snap: CapturedSnapshot | null): void {
  if (!snap) return;
  if (snap.kind === "bitmap") {
    try {
      snap.bitmap.close();
    } catch {
      // Ignore already-closed bitmap.
    }
  } else {
    URL.revokeObjectURL(snap.url);
  }
}

export function clearFrozenSnapshot(host: HTMLElement): void {
  nextHostGeneration(host);
  const existing = host.querySelector<HTMLElement>(`[${SNAPSHOT_ATTR}="true"]`);
  if (!existing) return;
  const blobUrl = existing.getAttribute(SNAPSHOT_URL_ATTR);
  if (blobUrl) URL.revokeObjectURL(blobUrl);
  existing.remove();
}

function applySnapshotStyle(el: HTMLElement): void {
  el.setAttribute(SNAPSHOT_ATTR, "true");
  el.setAttribute("aria-hidden", "true");
  el.style.position = "absolute";
  el.style.inset = "0";
  el.style.width = "100%";
  el.style.height = "100%";
  el.style.objectFit = "contain";
  el.style.pointerEvents = "none";
  el.style.zIndex = "0";
}

function stampCapturedSnapshot(host: HTMLElement, snap: CapturedSnapshot | null, gen: number): void {
  if (!snap || typeof document === "undefined" || !isHostGenerationCurrent(host, gen)) {
    disposeSnapshot(snap);
    return;
  }
  const existing = host.querySelector<HTMLElement>(`[${SNAPSHOT_ATTR}="true"]`);
  if (existing) {
    const oldUrl = existing.getAttribute(SNAPSHOT_URL_ATTR);
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    existing.remove();
  }
  if (snap.kind === "bitmap") {
    const out = document.createElement("canvas");
    out.width = snap.width;
    out.height = snap.height;
    applySnapshotStyle(out);
    const bitmapCtx = out.getContext("bitmaprenderer");
    if (bitmapCtx) {
      bitmapCtx.transferFromImageBitmap(snap.bitmap);
      host.prepend(out);
      return;
    }
    const ctx2d = out.getContext("2d");
    if (ctx2d) {
      ctx2d.drawImage(snap.bitmap, 0, 0);
      disposeSnapshot(snap);
      host.prepend(out);
      return;
    }
    disposeSnapshot(snap);
    return;
  }

  const img = document.createElement("img");
  img.alt = "";
  img.src = snap.url;
  img.setAttribute(SNAPSHOT_URL_ATTR, snap.url);
  applySnapshotStyle(img);
  host.prepend(img);
}

/**
 * Capture a WebGL canvas off the main-thread PNG encoder path.
 * Prefers GPU-backed `createImageBitmap`; falls back to async `canvas.toBlob`.
 */
export async function captureCanvasSnapshotAsync(host: HTMLElement): Promise<CapturedSnapshot | null> {
  const canvas = host.querySelector("canvas");
  if (!canvas || canvas.width === 0 || canvas.height === 0) return null;
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(canvas);
      return { kind: "bitmap", bitmap, width: canvas.width, height: canvas.height };
    } catch {
      // Fall through to async toBlob if bitmap creation fails.
    }
  }
  if (
    typeof canvas.toBlob === "function" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function"
  ) {
    return await new Promise<CapturedSnapshot | null>((resolve) => {
      try {
        canvas.toBlob((blob) => {
          if (!blob) {
            resolve(null);
            return;
          }
          resolve({ kind: "blob", url: URL.createObjectURL(blob) });
        }, "image/png");
      } catch {
        resolve(null);
      }
    });
  }
  return null;
}

function evictEntryAsync(victim: CanvasSlotEntry): void {
  const gen = nextHostGeneration(victim.host);
  void captureCanvasSnapshotAsync(victim.host)
    .then((snap) => {
      if (!isHostGenerationCurrent(victim.host, gen)) {
        disposeSnapshot(snap);
        return;
      }
      try {
        victim.evict();
      } finally {
        stampCapturedSnapshot(victim.host, snap, gen);
      }
    })
    .catch(() => {
      if (isHostGenerationCurrent(victim.host, gen)) {
        victim.evict();
      }
    });
}

export function acquireCanvasSlot(entry: CanvasSlotEntry): void {
  clearFrozenSnapshot(entry.host);
  if (activeSlots.has(entry.id)) {
    activeSlots.delete(entry.id);
  }
  activeSlots.set(entry.id, entry);

  while (activeSlots.size > MAX_ACTIVE_CANVAS_SLOTS) {
    let victim: CanvasSlotEntry | undefined;
    for (const candidate of activeSlots.values()) {
      if (candidate.id === entry.id || candidate.pinned) continue;
      victim = candidate;
      break;
    }
    if (!victim) break;
    activeSlots.delete(victim.id);
    evictEntryAsync(victim);
  }
}

export function touchCanvasSlot(id: string): void {
  const existing = activeSlots.get(id);
  if (!existing) return;
  activeSlots.delete(id);
  activeSlots.set(id, existing);
}

export function setCanvasSlotPinned(id: string, pinned: boolean): void {
  const existing = activeSlots.get(id);
  if (existing) existing.pinned = pinned;
}

export function releaseCanvasSlot(id: string, preserveSnapshot = false, onReleased?: () => void): void {
  const existing = activeSlots.get(id);
  if (!existing) {
    onReleased?.();
    return;
  }
  activeSlots.delete(id);
  if (preserveSnapshot) {
    const gen = nextHostGeneration(existing.host);
    void captureCanvasSnapshotAsync(existing.host)
      .then((snap) => {
        try {
          onReleased?.();
        } finally {
          stampCapturedSnapshot(existing.host, snap, gen);
        }
      })
      .catch(() => {
        onReleased?.();
      });
    return;
  }
  clearFrozenSnapshot(existing.host);
  onReleased?.();
}
