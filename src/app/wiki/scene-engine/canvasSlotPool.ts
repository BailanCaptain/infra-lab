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
const reservedSlots = new Map<string, () => void>();
const releasingSlots = new Set<string>();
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
  if (!snap || typeof document === "undefined" || !host.isConnected || !isHostGenerationCurrent(host, gen)) {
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

function evictEntry(victim: CanvasSlotEntry, synchronous = false): void {
  const gen = nextHostGeneration(victim.host);
  if (synchronous || !victim.host.isConnected) {
    // Synchronous eviction BEFORE a 5th WebGL context is allocated prevents context-limit thrashing.
    // Capture a lightweight 2D snapshot canvas synchronously when possible so no visual flash occurs.
    let syncSnap: HTMLCanvasElement | null = null;
    if (victim.host.isConnected && typeof document !== "undefined") {
      const src = victim.host.querySelector("canvas");
      if (src && src.width > 0 && src.height > 0) {
        try {
          const out = document.createElement("canvas");
          out.width = src.width;
          out.height = src.height;
          const ctx2d = out.getContext("2d");
          if (ctx2d) {
            ctx2d.drawImage(src, 0, 0);
            applySnapshotStyle(out);
            syncSnap = out;
          }
        } catch {
          syncSnap = null;
        }
      }
    }
    try {
      victim.evict();
    } finally {
      if (syncSnap && victim.host.isConnected && isHostGenerationCurrent(victim.host, gen)) {
        const existing = victim.host.querySelector<HTMLElement>(`[${SNAPSHOT_ATTR}="true"]`);
        if (existing) {
          const oldUrl = existing.getAttribute(SNAPSHOT_URL_ATTR);
          if (oldUrl) URL.revokeObjectURL(oldUrl);
          existing.remove();
        }
        victim.host.prepend(syncSnap);
      }
    }
    return;
  }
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

/**
 * Reserve headroom BEFORE creating a new WebGL context so live contexts never transiently hit MAX+1,
 * even when multiple WikiScene instances mount concurrently or an async release snapshot is in flight.
 */
export function reserveCanvasSlot(incomingId: string, onCancel?: () => void): void {
  if (activeSlots.has(incomingId) || reservedSlots.has(incomingId)) return;
  while (activeSlots.size + reservedSlots.size + releasingSlots.size >= MAX_ACTIVE_CANVAS_SLOTS) {
    let victim: CanvasSlotEntry | undefined;
    for (const candidate of activeSlots.values()) {
      if (candidate.id === incomingId || candidate.pinned) continue;
      victim = candidate;
      break;
    }
    if (victim) {
      activeSlots.delete(victim.id);
      evictEntry(victim, true);
      continue;
    }
    let pendingId: string | undefined;
    let cancelFn: (() => void) | undefined;
    for (const [id, cancel] of reservedSlots.entries()) {
      if (id === incomingId) continue;
      pendingId = id;
      cancelFn = cancel;
      break;
    }
    if (!pendingId) break;
    reservedSlots.delete(pendingId);
    cancelFn?.();
  }
  reservedSlots.set(incomingId, onCancel ?? (() => {}));
}

export function cancelCanvasSlotReservation(id: string): void {
  reservedSlots.delete(id);
}

export function getReservedCanvasSlotCount(): number {
  return reservedSlots.size;
}

export function getActiveCanvasSlotCount(): number {
  return activeSlots.size;
}

export function acquireCanvasSlot(entry: CanvasSlotEntry): void {
  clearFrozenSnapshot(entry.host);
  reservedSlots.delete(entry.id);
  if (activeSlots.has(entry.id)) {
    activeSlots.delete(entry.id);
  }
  activeSlots.set(entry.id, entry);

  while (activeSlots.size + reservedSlots.size + releasingSlots.size > MAX_ACTIVE_CANVAS_SLOTS) {
    let victim: CanvasSlotEntry | undefined;
    for (const candidate of activeSlots.values()) {
      if (candidate.id === entry.id || candidate.pinned) continue;
      victim = candidate;
      break;
    }
    if (!victim) break;
    activeSlots.delete(victim.id);
    evictEntry(victim, true);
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
  reservedSlots.delete(id);
  const existing = activeSlots.get(id);
  if (!existing) {
    onReleased?.();
    return;
  }
  activeSlots.delete(id);
  if (preserveSnapshot && existing.host.isConnected) {
    const gen = nextHostGeneration(existing.host);
    releasingSlots.add(id);
    void captureCanvasSnapshotAsync(existing.host)
      .then((snap) => {
        try {
          onReleased?.();
        } finally {
          releasingSlots.delete(id);
          stampCapturedSnapshot(existing.host, snap, gen);
        }
      })
      .catch(() => {
        try {
          onReleased?.();
        } finally {
          releasingSlots.delete(id);
        }
      });
    return;
  }
  clearFrozenSnapshot(existing.host);
  onReleased?.();
}
