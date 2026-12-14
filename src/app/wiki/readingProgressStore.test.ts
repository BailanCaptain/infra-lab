import { describe, expect, it, vi } from "vitest";
import {
  createLastReadPageStore,
  createReadingProgressStore,
  LAST_READ_STORAGE_KEY,
  READING_PROGRESS_STORAGE_KEY,
  type ReadingProgressStorageLike,
} from "./readingProgressStore";

function createMemoryStorage(initial?: Record<string, string>): {
  storage: ReadingProgressStorageLike;
  raw: Map<string, string>;
} {
  const raw = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    raw,
    storage: {
      getItem: (key) => raw.get(key) ?? null,
      setItem: (key, value) => {
        raw.set(key, value);
      },
      removeItem: (key) => {
        raw.delete(key);
      },
    },
  };
}

describe("readingProgressStore", () => {
  it("P3-5: 在无订阅期间 storage 被外部更新后，首个订阅者重新接入时立即同步最新存储", () => {
    const { storage, raw } = createMemoryStorage({
      [READING_PROGRESS_STORAGE_KEY]: JSON.stringify(["page-a"]),
    });
    const store = createReadingProgressStore(() => storage);

    expect([...store.getSnapshot()]).toEqual(["page-a"]);

    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    expect([...store.getSnapshot()]).toEqual(["page-a"]);

    // 取消最后一个订阅者后，监听器集合归零
    unsubscribe();

    // 在无订阅期间，外部标签页或其他写入方更新了底层 storage
    raw.set(READING_PROGRESS_STORAGE_KEY, JSON.stringify(["page-a", "page-b"]));

    // 重新接入首个订阅者（0 -> 1）时，立即从 storage 同步最新快照
    const listener2 = vi.fn();
    const unsubscribe2 = store.subscribe(listener2);
    expect([...store.getSnapshot()].sort()).toEqual(["page-a", "page-b"]);
    expect(listener2).not.toHaveBeenCalled();

    // 若无变化，重新订阅保持快照引用稳定
    unsubscribe2();
    const snapshotBefore = store.getSnapshot();
    const unsubscribe3 = store.subscribe(() => {});
    expect(store.getSnapshot()).toBe(snapshotBefore);
    unsubscribe3();
  });

  it("支持 markRead / markUnread / toggleRead 与 legacyIds 归一化", () => {
    const pages = [
      { id: "kv-cache", legacyIds: ["kv-old"] },
      { id: "paged-attention", legacyIds: [] },
    ];
    const { storage } = createMemoryStorage({
      [READING_PROGRESS_STORAGE_KEY]: JSON.stringify(["kv-old"]),
    });
    const store = createReadingProgressStore(() => storage);

    expect(store.isRead("kv-cache", pages)).toBe(true);
    expect(store.toggleRead("paged-attention", pages)).toBe(true);
    expect([...store.getSnapshot()].sort()).toEqual(["kv-cache", "paged-attention"]);

    store.markUnread("kv-cache", pages);
    expect([...store.getSnapshot()]).toEqual(["paged-attention"]);
    expect(store.isRead("kv-old", pages)).toBe(false);
  });

  it("storage 不可用时回退内存态，且重新订阅不丢失内存进度", () => {
    const store = createReadingProgressStore(() => null);
    store.markRead("page-mem");
    expect([...store.getSnapshot()]).toEqual(["page-mem"]);

    const unsubscribe = store.subscribe(() => {});
    expect([...store.getSnapshot()]).toEqual(["page-mem"]);
    unsubscribe();
  });
});

describe("lastReadPageStore", () => {
  it("持久化最近阅读页、归一化 legacyIds 并过滤未知/跳过页", () => {
    const pages = [
      { id: "kv-cache", legacyIds: ["kv-old"] },
      { id: "block-table", legacyIds: [] },
    ];
    const skipped = new Set(["broken-page"]);
    const { storage, raw } = createMemoryStorage();
    const store = createLastReadPageStore(() => storage);

    expect(store.getSnapshot()).toBeNull();

    const listener = vi.fn();
    const unsub = store.subscribe(listener);

    store.setLastRead("kv-old", pages, skipped);
    expect(store.getSnapshot()).toBe("kv-cache");
    expect(raw.get(LAST_READ_STORAGE_KEY)).toBe("kv-cache");
    expect(listener).toHaveBeenCalledTimes(1);

    // 重复写入同一规范页不触发多余通知
    store.setLastRead("kv-cache", pages, skipped);
    expect(listener).toHaveBeenCalledTimes(1);

    // 空白、未知或已跳过页面不会污染最近阅读记录
    store.setLastRead("   ", pages, skipped);
    store.setLastRead("nonexistent", pages, skipped);
    store.setLastRead("broken-page", pages, skipped);
    expect(store.getSnapshot()).toBe("kv-cache");
    expect(listener).toHaveBeenCalledTimes(1);

    // 无订阅期间外部更新 storage，重新订阅时立即同步
    unsub();
    raw.set(LAST_READ_STORAGE_KEY, "block-table");
    const unsub2 = store.subscribe(() => {});
    expect(store.getSnapshot()).toBe("block-table");
    unsub2();
  });

  it("storage 缺失或写入抛错时安全回退内存态，重订阅不丢失最近阅读页", () => {
    const nullStore = createLastReadPageStore(() => null);
    nullStore.setLastRead("kv-cache");
    expect(nullStore.getSnapshot()).toBe("kv-cache");
    const unsubNull = nullStore.subscribe(() => {});
    expect(nullStore.getSnapshot()).toBe("kv-cache");
    unsubNull();

    const throwingWriteStorage: ReadingProgressStorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    const quotaStore = createLastReadPageStore(() => throwingWriteStorage);
    quotaStore.setLastRead("paged-attention");
    expect(quotaStore.getSnapshot()).toBe("paged-attention");
    const unsubQuota = quotaStore.subscribe(() => {});
    expect(quotaStore.getSnapshot()).toBe("paged-attention");
    unsubQuota();
  });
});
