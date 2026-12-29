/* ==========================================================================
   Silicon Monograph Publication-Grade Export Theme & Formatting Primitives
   Pure TypeScript: zero React / DOM / CSS variable dependencies.
   Every token resolves to an explicit #RRGGBB hex literal matching docs/DESIGN.md.
   ========================================================================== */

export type ChartExportTheme = "porcelain" | "basalt";
export type ChartExportLayout = "rfc-wide" | "blog-single";
export type ProvenanceKind = "measured" | "simulated" | "analytical";

export interface MonographExportPalette {
  readonly theme: ChartExportTheme;
  readonly canvas: string;
  readonly surface: string;
  readonly surfaceElevated: string;
  readonly surfaceSunken: string;
  readonly line: string;
  readonly lineStrong: string;
  readonly grid: string;
  readonly ink: string;
  readonly ink2: string;
  readonly inkMuted: string;
  readonly inkFaint: string;
  readonly inkInverse: string;
  readonly accent: string;
  readonly accentSoft: string;
  readonly token: string;
  readonly tokenInk: string;
  readonly tokenSoft: string;
  readonly weight: string;
  readonly weightInk: string;
  readonly weightSoft: string;
  readonly kv: string;
  readonly kvInk: string;
  readonly kvSoft: string;
  readonly comm: string;
  readonly commInk: string;
  readonly commSoft: string;
  readonly runtime: string;
  readonly runtimeSoft: string;
  readonly reserve: string;
  readonly danger: string;
  readonly dangerInk: string;
  readonly dangerSoft: string;
  readonly seriesA: string;
  readonly seriesB: string;
}

export const MONOGRAPH_PALETTES: Readonly<Record<ChartExportTheme, MonographExportPalette>> = Object.freeze({
  porcelain: Object.freeze({
    theme: "porcelain",
    canvas: "#f7f6f2",
    surface: "#fcfbf9",
    surfaceElevated: "#ffffff",
    surfaceSunken: "#efece6",
    line: "#e2e0da",
    lineStrong: "#c9c6be",
    grid: "#e6e4de",
    ink: "#111315",
    ink2: "#2c3137",
    inkMuted: "#4e555e",
    inkFaint: "#848c96",
    inkInverse: "#fcfbf9",
    accent: "#e04f26",
    accentSoft: "#fcece7",
    token: "#0b877d",
    tokenInk: "#07635b",
    tokenSoft: "#e6f5f3",
    weight: "#c07a10",
    weightInk: "#8e5808",
    weightSoft: "#fdf4e3",
    kv: "#3658d8",
    kvInk: "#243fa6",
    kvSoft: "#ebeef9",
    comm: "#8f3ab8",
    commInk: "#6a278c",
    commSoft: "#f5ecfa",
    runtime: "#586270",
    runtimeSoft: "#eef0f3",
    reserve: "#d8d4cb",
    danger: "#c92a2a",
    dangerInk: "#9b1c1c",
    dangerSoft: "#fcecec",
    seriesA: "#3658d8",
    seriesB: "#0b877d",
  }),
  basalt: Object.freeze({
    theme: "basalt",
    canvas: "#0f1117",
    surface: "#161a23",
    surfaceElevated: "#1c212c",
    surfaceSunken: "#0b0d11",
    line: "#272e3b",
    lineStrong: "#394254",
    grid: "#222836",
    ink: "#e6e8ec",
    ink2: "#c3c9d2",
    inkMuted: "#939ba8",
    inkFaint: "#666f7d",
    inkInverse: "#0f1117",
    accent: "#ff6842",
    accentSoft: "#311a14",
    token: "#38d6c4",
    tokenInk: "#7ce8dc",
    tokenSoft: "#102b29",
    weight: "#f0b24a",
    weightInk: "#f8ce82",
    weightSoft: "#2d2312",
    kv: "#7293ff",
    kvInk: "#a3b8ff",
    kvSoft: "#161e38",
    comm: "#cc7aff",
    commInk: "#e1acff",
    commSoft: "#2a1836",
    runtime: "#8b95a5",
    runtimeSoft: "#1c212c",
    reserve: "#2b3342",
    danger: "#ff5c5c",
    dangerInk: "#ff9494",
    dangerSoft: "#331618",
    seriesA: "#7293ff",
    seriesB: "#38d6c4",
  }),
});

export function getMonographPalette(theme: ChartExportTheme): MonographExportPalette {
  return MONOGRAPH_PALETTES[theme];
}

/** Offline-safe editorial font stacks (zero remote CDN dependencies). */
export const MONOGRAPH_SANS_FONT =
  "Inter, 'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', system-ui, -apple-system, sans-serif";
export const MONOGRAPH_MONO_FONT =
  "'JetBrains Mono', ui-monospace, SFMono-Regular, Consolas, 'Liberation Mono', Menlo, monospace";

export const LAYOUT_METRICS: Readonly<
  Record<ChartExportLayout, { readonly width: number; readonly padX: number; readonly innerWidth: number }>
> = Object.freeze({
  "rfc-wide": Object.freeze({ width: 1120, padX: 36, innerWidth: 1048 }),
  "blog-single": Object.freeze({ width: 820, padX: 28, innerWidth: 764 }),
});

/** Strip XML 1.0 illegal control characters and replace lone UTF-16 surrogates with U+FFFD. */
export function sanitizeXmlText(raw: string): string {
  const wellFormed =
    typeof (raw as string & { toWellFormed?: () => string }).toWellFormed === "function"
      ? (raw as string & { toWellFormed: () => string }).toWellFormed()
      : raw.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional XML 1.0 invalid control char stripping
  return wellFormed.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g, "");
}

export function escapeXml(raw: string): string {
  return sanitizeXmlText(raw)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Format finite coordinates safely; substitutes fallback to prevent NaN / Infinity in SVG attributes. */
export function safeCoord(value: number, fallback = 0, digits = 2): string {
  if (!Number.isFinite(value)) return fallback.toFixed(digits);
  return Number(value.toFixed(digits)).toString();
}

export function formatNumber(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const rounded =
    abs >= 1000
      ? Math.round(value).toLocaleString("en-US")
      : Number(value.toFixed(digits)).toLocaleString("en-US", {
          maximumFractionDigits: digits,
        });
  return rounded.replaceAll("-", "−");
}

/** Truncate by Unicode code points (never splitting surrogate pairs such as emoji). */
export function truncateText(text: string, maxChars: number): string {
  const cps = Array.from(sanitizeXmlText(text));
  if (cps.length <= maxChars) return cps.join("");
  return `${cps.slice(0, Math.max(1, maxChars - 1)).join("")}…`;
}
