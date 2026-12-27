import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyTheme,
  getThemePalette,
  normalizeThemeColor,
  subscribeTheme,
  THEME_CHANGE_EVENT,
  THEME_META_COLORS,
} from "./theme";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("theme optical truth source & Three.js hex guard", () => {
  it("normalizes short hex, full hex, and rgb() into lowercase #rrggbb", () => {
    expect(normalizeThemeColor("#ABC", "#000000")).toBe("#aabbcc");
    expect(normalizeThemeColor(" #F7F6F2 ", "#000000")).toBe("#f7f6f2");
    expect(normalizeThemeColor("rgb(17, 19, 21)", "#000000")).toBe("#111315");
    expect(normalizeThemeColor("rgba(224, 79, 38, 0.9)", "#000000")).toBe("#e04f26");
  });

  it("never leaks CSS Color 4 lab()/oklch()/color-mix() strings into Three.js", () => {
    expect(normalizeThemeColor("oklch(0.935 0.011 92)", "#efece6")).toBe("#efece6");
    expect(normalizeThemeColor("lab(54% -12 8)", "#111315")).toBe("#111315");
    expect(normalizeThemeColor("oklab(0.6 -0.1 0.05)", "#111315")).toBe("#111315");
    expect(normalizeThemeColor("color-mix(in oklab, #111315 80%, transparent)", "#f7f6f2")).toBe("#f7f6f2");
  });

  it("returns pure Archival Alabaster hex palette by default (zero hospital green)", () => {
    const palette = getThemePalette();
    expect(palette.theme).toBe("porcelain");
    expect(palette.canvas).toBe("#f7f6f2");
    expect(palette.surface).toBe("#fcfbf9");
    expect(palette.ink).toBe("#111315");
    expect(palette.readerAccent).toBe("#111315");
    expect(palette.accent).toBe("#e04f26");
    expect(palette.readerAccent).not.toBe("#286151");
    expect(THEME_META_COLORS.porcelain).toBe("#f7f6f2");
  });

  it("returns 4-stratum Anodized Basalt hex palette and syncs #0f1117 theme-color meta", () => {
    let createdMeta: { name: string; content: string } | null = null;
    const fakeDoc = {
      documentElement: {
        dataset: {} as Record<string, string>,
        style: { colorScheme: "" },
      },
      head: {
        appendChild: (node: { name: string; content: string }) => {
          createdMeta = node;
          return node;
        },
      },
      querySelector: (sel: string) => (sel === 'meta[name="theme-color"]' ? createdMeta : null),
      createElement: () => ({ name: "", content: "" }),
    };
    vi.stubGlobal("document", fakeDoc);

    applyTheme("basalt", { persist: false, emit: false });
    expect(fakeDoc.documentElement.dataset.theme).toBe("basalt");
    expect(fakeDoc.documentElement.style.colorScheme).toBe("dark");
    expect(createdMeta).toEqual({ name: "theme-color", content: "#0f1117" });

    const palette = getThemePalette();
    expect(palette.theme).toBe("basalt");
    expect(palette.surfaceSunken).toBe("#0b0d11");
    expect(palette.canvas).toBe("#0f1117");
    expect(palette.surface).toBe("#161a23");
    expect(palette.surfaceElevated).toBe("#1c212c");
    expect(palette.ink).toBe("#e6e8ec");
    expect(palette.inkMuted).toBe("#939ba8");
    expect(palette.inkFaint).toBe("#666f7d");
    expect(palette.line).toBe("#272e3b");
    expect(palette.accent).toBe("#ff6842");
    expect(THEME_META_COLORS.basalt).toBe("#0f1117");

    applyTheme("porcelain", { persist: false, emit: false });
    expect(createdMeta).toEqual({ name: "theme-color", content: "#f7f6f2" });
  });

  it("P3-3: subscribeTheme deduplicates CustomEvent + MutationObserver notifications to 1 call per actual theme change", () => {
    const winListeners = new Map<string, Set<EventListener>>();
    const observerHolder: { fire: (() => void) | null } = { fire: null };
    const dataset: Record<string, string> = { theme: "porcelain" };
    const fakeRoot = {
      dataset,
      style: { colorScheme: "light" },
      classList: { add: () => {}, remove: () => {} },
      dispatchEvent: (ev: Event) => {
        for (const fn of winListeners.get(ev.type) ?? []) fn(ev);
        return true;
      },
    };
    class FakeMutationObserver {
      constructor(cb: () => void) {
        observerHolder.fire = cb;
      }
      observe() {}
      disconnect() {
        observerHolder.fire = null;
      }
    }
    vi.stubGlobal("document", {
      documentElement: fakeRoot,
      querySelector: () => null,
      head: null,
    });
    vi.stubGlobal("MutationObserver", FakeMutationObserver);
    vi.stubGlobal("window", {
      localStorage: { getItem: () => null, setItem: () => {} },
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      },
      addEventListener: (type: string, fn: EventListener) => {
        let set = winListeners.get(type);
        if (!set) {
          set = new Set();
          winListeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        winListeners.get(type)?.delete(fn);
      },
      dispatchEvent: (ev: Event) => {
        for (const fn of winListeners.get(ev.type) ?? []) fn(ev);
        return true;
      },
    });

    let calls = 0;
    const unsubscribe = subscribeTheme(() => {
      calls += 1;
    });

    // Toggle porcelain -> basalt fires BOTH THEME_CHANGE_EVENT and data-theme MutationObserver:
    // listener must fire ONCE, not twice!
    applyTheme("basalt", { persist: false, emit: true });
    expect(winListeners.get(THEME_CHANGE_EVENT)?.size).toBe(1);
    observerHolder.fire?.();
    expect(calls).toBe(1);

    // Re-applying identical theme ("basalt") fires 0 notifications
    applyTheme("basalt", { persist: false, emit: true });
    observerHolder.fire?.();
    expect(calls).toBe(1);

    // Toggle basalt -> porcelain fires exactly 1 more notification
    applyTheme("porcelain", { persist: false, emit: true });
    observerHolder.fire?.();
    expect(calls).toBe(2);

    unsubscribe();
  });
});
