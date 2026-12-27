export type ThemeMode = "porcelain" | "basalt";

export const THEME_STORAGE_KEY = "infra-lab-theme";
const LEGACY_THEME_STORAGE_KEY = "infer-lab-theme";
export const THEME_CHANGE_EVENT = "infer-theme-change";
export const DEFAULT_THEME: ThemeMode = "porcelain";

export const THEME_META_COLORS: Readonly<Record<ThemeMode, string>> = {
  porcelain: "#f7f6f2",
  basalt: "#0f1117",
};

export interface ThemePalette {
  readonly theme: ThemeMode;
  readonly canvas: string;
  readonly surface: string;
  readonly surfaceSunken: string;
  readonly surfaceElevated: string;
  readonly ink: string;
  readonly inkMuted: string;
  readonly inkFaint: string;
  readonly line: string;
  readonly readerAccent: string;
  readonly accent: string;
}

const FALLBACK_PALETTES: Readonly<Record<ThemeMode, Omit<ThemePalette, "theme">>> = {
  // Archival Alabaster (Day)
  porcelain: {
    canvas: "#f7f6f2",
    surface: "#fcfbf9",
    surfaceSunken: "#efece6",
    surfaceElevated: "#ffffff",
    ink: "#111315",
    inkMuted: "#4e555e",
    inkFaint: "#848c96",
    line: "#e2e0da",
    readerAccent: "#111315",
    accent: "#e04f26",
  },
  // 4-Stratum Anodized Basalt (Night)
  basalt: {
    canvas: "#0f1117",
    surface: "#161a23",
    surfaceSunken: "#0b0d11",
    surfaceElevated: "#1c212c",
    ink: "#e6e8ec",
    inkMuted: "#939ba8",
    inkFaint: "#666f7d",
    line: "#272e3b",
    readerAccent: "#e6e8ec",
    accent: "#ff6842",
  },
};

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB_COLOR_RE = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})/i;
const CSS_COLOR4_RE = /^(oklch|oklab|lab|lch|color-mix|color)\(/i;

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex(r: number, g: number, b: number): string {
  const hex = (v: number) => clampByte(v).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

let colorProbeCtx: CanvasRenderingContext2D | null | undefined;

function getColorProbeContext(): CanvasRenderingContext2D | null {
  if (colorProbeCtx !== undefined) return colorProbeCtx;
  if (typeof document === "undefined") {
    colorProbeCtx = null;
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    colorProbeCtx = canvas.getContext("2d");
  } catch {
    colorProbeCtx = null;
  }
  return colorProbeCtx;
}

/**
 * Guarantees a Three.js-safe `#rrggbb` string: rejects/normalizes CSS Color 4
 * (`lab()`, `oklch()`, `oklab()`, `color-mix()`) that crashes `new THREE.Color(...)`.
 */
export function normalizeThemeColor(raw: string, fallback = ""): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (HEX_COLOR_RE.test(trimmed)) {
    if (trimmed.length === 4) {
      const r = trimmed[1];
      const g = trimmed[2];
      const b = trimmed[3];
      return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    return trimmed.toLowerCase();
  }
  const rgbMatch = RGB_COLOR_RE.exec(trimmed);
  if (rgbMatch) {
    return rgbToHex(Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3]));
  }
  if (CSS_COLOR4_RE.test(trimmed)) {
    const ctx = getColorProbeContext();
    if (ctx) {
      ctx.fillStyle = "#000000";
      ctx.fillStyle = trimmed;
      const serialized = ctx.fillStyle.trim();
      if (HEX_COLOR_RE.test(serialized)) {
        return serialized.toLowerCase();
      }
      const probeRgb = RGB_COLOR_RE.exec(serialized);
      if (probeRgb) {
        return rgbToHex(Number(probeRgb[1]), Number(probeRgb[2]), Number(probeRgb[3]));
      }
    }
    return fallback;
  }
  return fallback || trimmed;
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "porcelain" || value === "basalt";
}

function readStoredTheme(): ThemeMode | null {
  if (typeof window === "undefined") return null;
  try {
    const raw =
      window.localStorage.getItem(THEME_STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_THEME_STORAGE_KEY);
    return isThemeMode(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function getTheme(): ThemeMode {
  if (typeof document === "undefined") return DEFAULT_THEME;
  const attr = document.documentElement?.dataset?.theme;
  if (isThemeMode(attr)) return attr;
  return readStoredTheme() ?? DEFAULT_THEME;
}

export function applyTheme(theme: ThemeMode, options?: { persist?: boolean; emit?: boolean }): ThemeMode {
  const next: ThemeMode = isThemeMode(theme) ? theme : DEFAULT_THEME;
  const persist = options?.persist ?? true;
  const emit = options?.emit ?? true;

  if (typeof document !== "undefined" && document.documentElement) {
    const root = document.documentElement;
    const prev = root.dataset.theme;
    const shouldSuppressTransitions = emit && isThemeMode(prev) && prev !== next;
    if (shouldSuppressTransitions && root.classList) {
      root.classList.add("is-theme-switching");
    }
    root.dataset.theme = next;
    if (root.style) {
      root.style.colorScheme = next === "basalt" ? "dark" : "light";
    }
    if (shouldSuppressTransitions && typeof window !== "undefined") {
      const clear = () => root.classList?.remove("is-theme-switching");
      if (typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(() => window.requestAnimationFrame(clear));
      } else {
        setTimeout(clear, 0);
      }
    }
    const metaColor = THEME_META_COLORS[next];
    if (typeof document.querySelector === "function") {
      let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (!meta && document.head && typeof document.createElement === "function") {
        meta = document.createElement("meta");
        meta.name = "theme-color";
        document.head.appendChild(meta);
      }
      if (meta) meta.content = metaColor;
    }
  }

  if (persist && typeof window !== "undefined") {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage quota / private-mode restrictions.
    }
  }

  if (emit && typeof window !== "undefined" && typeof CustomEvent === "function") {
    const event = new CustomEvent(THEME_CHANGE_EVENT, {
      bubbles: true,
      detail: { theme: next },
    });
    if (typeof document !== "undefined" && typeof document.documentElement?.dispatchEvent === "function") {
      document.documentElement.dispatchEvent(event);
    } else if (typeof window.dispatchEvent === "function") {
      window.dispatchEvent(event);
    }
  }

  return next;
}

export function initTheme(): ThemeMode {
  const initial = getTheme();
  return applyTheme(initial, { persist: false, emit: false });
}

export function toggleTheme(): ThemeMode {
  const next: ThemeMode = getTheme() === "basalt" ? "porcelain" : "basalt";
  return applyTheme(next);
}

export function subscribeTheme(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};

  let lastNotified: ThemeMode = getTheme();
  const notifyIfChanged = () => {
    const current = getTheme();
    if (current === lastNotified) return;
    lastNotified = current;
    listener();
  };

  const onThemeEvent = () => notifyIfChanged();
  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    const synced = isThemeMode(event.newValue) ? event.newValue : DEFAULT_THEME;
    applyTheme(synced, { persist: false, emit: false });
    notifyIfChanged();
  };

  window.addEventListener(THEME_CHANGE_EVENT, onThemeEvent);
  window.addEventListener("storage", onStorage);

  let observer: MutationObserver | null = null;
  if (typeof MutationObserver === "function" && typeof document !== "undefined" && document.documentElement) {
    observer = new MutationObserver(() => notifyIfChanged());
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
  }

  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, onThemeEvent);
    window.removeEventListener("storage", onStorage);
    observer?.disconnect();
  };
}

export function readThemeColor(cssVarName: string, fallback = ""): string {
  if (typeof window === "undefined" || typeof document === "undefined" || !document.documentElement) {
    return fallback;
  }
  const normalized = cssVarName.startsWith("--") ? cssVarName : `--${cssVarName}`;
  const value = window.getComputedStyle(document.documentElement).getPropertyValue(normalized).trim();
  return normalizeThemeColor(value, fallback);
}

export function getThemePalette(explicitTheme?: ThemeMode): ThemePalette {
  const theme = explicitTheme && isThemeMode(explicitTheme) ? explicitTheme : getTheme();
  const fb = FALLBACK_PALETTES[theme];
  const useDom = !explicitTheme || explicitTheme === getTheme();
  const read = (cssVar: string, fallback: string) => (useDom ? readThemeColor(cssVar, fallback) : fallback);
  return {
    theme,
    canvas: read("--color-canvas", fb.canvas),
    surface: read("--color-surface", fb.surface),
    surfaceSunken: read("--color-surface-sunken", fb.surfaceSunken),
    surfaceElevated: read("--color-surface-elevated", fb.surfaceElevated),
    ink: read("--color-ink", fb.ink),
    inkMuted: read("--color-ink-muted", fb.inkMuted),
    inkFaint: read("--color-ink-faint", fb.inkFaint),
    line: read("--color-line", fb.line),
    readerAccent: read("--color-reader-accent", fb.readerAccent),
    accent: read("--color-accent", fb.accent),
  };
}
