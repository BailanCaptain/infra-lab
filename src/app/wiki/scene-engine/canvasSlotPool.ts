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

interface ReleasingSlotEntry {
  readonly id: string;
  readonly host: HTMLElement;
  readonly finalizeNow: () => void;
}

const activeSlots = new Map<string, CanvasSlotEntry>();
const reservedSlots = new Map<string, () => void>();
const releasingSlots = new Map<string, ReleasingSlotEntry>();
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

function captureSync2DSnapshotCanvas(host: HTMLElement): HTMLCanvasElement | null {
  if (!host.isConnected || typeof document === "undefined") return null;
  const src = host.querySelector("canvas");
  if (!src || src.width === 0 || src.height === 0) return null;
  try {
    const out = document.createElement("canvas");
    out.width = src.width;
    out.height = src.height;
    const ctx2d = out.getContext("2d");
    if (!ctx2d) return null;
    ctx2d.drawImage(src, 0, 0);
    applySnapshotStyle(out);
    return out;
  } catch {
    return null;
  }
}

function attachSyncSnapshot(host: HTMLElement, syncSnap: HTMLCanvasElement | null, gen: number): void {
  if (!syncSnap || !host.isConnected || !isHostGenerationCurrent(host, gen)) return;
  const existing = host.querySelector<HTMLElement>(`[${SNAPSHOT_ATTR}="true"]`);
  if (existing) {
    const oldUrl = existing.getAttribute(SNAPSHOT_URL_ATTR);
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    existing.remove();
  }
  host.prepend(syncSnap);
}

function evictEntry(victim: CanvasSlotEntry, synchronous = false): void {
  const gen = nextHostGeneration(victim.host);
  if (synchronous || !victim.host.isConnected) {
    // Synchronous eviction BEFORE a 5th WebGL context is allocated prevents context-limit thrashing.
    // Capture a lightweight 2D snapshot canvas synchronously when possible so no visual flash occurs.
    const syncSnap = captureSync2DSnapshotCanvas(victim.host);
    try {
      victim.evict();
    } finally {
      attachSyncSnapshot(victim.host, syncSnap, gen);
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

function evictOneToMakeRoom(excludeId: string): boolean {
  for (const candidate of activeSlots.values()) {
    if (candidate.id === excludeId || candidate.pinned) continue;
    activeSlots.delete(candidate.id);
    evictEntry(candidate, true);
    return true;
  }
  for (const [id, cancel] of reservedSlots.entries()) {
    if (id === excludeId) continue;
    reservedSlots.delete(id);
    cancel();
    return true;
  }
  // Hard capacity guarantee: synchronously finalize the oldest in-flight async `toBlob`/bitmap release
  // so releasing slots never cause live WebGL contexts to overflow MAX_ACTIVE_CANVAS_SLOTS (4 -> 5).
  const oldestReleasing = releasingSlots.values().next().value;
  if (oldestReleasing) {
    oldestReleasing.finalizeNow();
    return true;
  }
  // All-pinned fallback guard: never allow unbounded WebGL slot insertion beyond MAX_ACTIVE_CANVAS_SLOTS
  // when every active slot is marked `pinned`. Prefer detached hosts first, then oldest pinned LRU entry.
  for (const candidate of activeSlots.values()) {
    if (candidate.id === excludeId || candidate.host.isConnected) continue;
    activeSlots.delete(candidate.id);
    evictEntry(candidate, true);
    return true;
  }
  for (const candidate of activeSlots.values()) {
    if (candidate.id === excludeId) continue;
    activeSlots.delete(candidate.id);
    evictEntry(candidate, true);
    return true;
  }
  return false;
}

/**
 * Reserve headroom BEFORE creating a new WebGL context so live contexts never transiently hit MAX+1,
 * even when multiple WikiScene instances mount concurrently or all 4 slots are in async release.
 */
export function reserveCanvasSlot(incomingId: string, onCancel?: () => void): void {
  if (activeSlots.has(incomingId) || reservedSlots.has(incomingId)) return;
  const sameIdReleasing = releasingSlots.get(incomingId);
  if (sameIdReleasing) {
    sameIdReleasing.finalizeNow();
  }
  while (activeSlots.size + reservedSlots.size + releasingSlots.size >= MAX_ACTIVE_CANVAS_SLOTS) {
    if (!evictOneToMakeRoom(incomingId)) break;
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

export function getReleasingCanvasSlotCount(): number {
  return releasingSlots.size;
}

export function acquireCanvasSlot(entry: CanvasSlotEntry): void {
  const sameIdReleasing = releasingSlots.get(entry.id);
  if (sameIdReleasing) {
    sameIdReleasing.finalizeNow();
  }
  clearFrozenSnapshot(entry.host);
  reservedSlots.delete(entry.id);
  if (activeSlots.has(entry.id)) {
    activeSlots.delete(entry.id);
  }

  while (activeSlots.size + reservedSlots.size + releasingSlots.size >= MAX_ACTIVE_CANVAS_SLOTS) {
    if (!evictOneToMakeRoom(entry.id)) break;
  }
  activeSlots.set(entry.id, entry);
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
    const pendingRelease = releasingSlots.get(id);
    if (pendingRelease) {
      pendingRelease.finalizeNow();
    }
    onReleased?.();
    return;
  }
  activeSlots.delete(id);
  if (preserveSnapshot && existing.host.isConnected) {
    const host = existing.host;
    const asyncGen = nextHostGeneration(host);
    let finalized = false;
    const entry: ReleasingSlotEntry = {
      id,
      host,
      finalizeNow: () => {
        if (finalized) return;
        finalized = true;
        releasingSlots.delete(id);
        const syncGen = nextHostGeneration(host);
        const syncSnap = captureSync2DSnapshotCanvas(host);
        try {
          onReleased?.();
        } finally {
          attachSyncSnapshot(host, syncSnap, syncGen);
        }
      },
    };
    releasingSlots.set(id, entry);
    void captureCanvasSnapshotAsync(host)
      .then((snap) => {
        if (finalized) {
          disposeSnapshot(snap);
          return;
        }
        finalized = true;
        releasingSlots.delete(id);
        try {
          onReleased?.();
        } finally {
          stampCapturedSnapshot(host, snap, asyncGen);
        }
      })
      .catch(() => {
        if (finalized) return;
        finalized = true;
        releasingSlots.delete(id);
        onReleased?.();
      });
    return;
  }
  clearFrozenSnapshot(existing.host);
  onReleased?.();
}
