import { getTheme, subscribeTheme, type ThemeMode } from "../../design/theme";

const BASALT_DEFAULTS = {
  paper: "#0F1117",
  canvas: "#0F1117",
  ink: "#E6E8EC",
  muted: "#939BA8",
  line: "#272E3B",
  data: "#7293FF",
  result: "#38D6C4",
  board: "#1C212C",
  metal: "#272E3B",
  chip: "#1E3A36",
  memory: "#4666D8",
  weight: "#F0B24A",
  weightSoft: "#2D2312",
  wire: "#666F7D",
  resid: ["#7293FF", "#161E38"] as [string, string],
  norm: ["#38D6C4", "#102B29"] as [string, string],
  kda: ["#CC7AFF", "#2A1836"] as [string, string],
  dense: ["#F0B24A", "#2D2312"] as [string, string],
  embed: ["#F0B24A", "#2D2312"] as [string, string],
};

const PORCELAIN_DEFAULTS = {
  paper: "#F7F6F2",
  canvas: "#F7F6F2",
  ink: "#111315",
  muted: "#4E555E",
  line: "#DAD8D0",
  data: "#3658D8",
  result: "#0B877D",
  board: "#EFECE6",
  metal: "#D6D8DC",
  chip: "#1E3A36",
  memory: "#3658D8",
  weight: "#C07A10",
  weightSoft: "#FDF4E3",
  wire: "#6E7681",
  resid: ["#3658D8", "#EBEEF9"] as [string, string],
  norm: ["#0B877D", "#E6F5F3"] as [string, string],
  kda: ["#8F3AB8", "#F5ECFA"] as [string, string],
  dense: ["#C07A10", "#FDF4E3"] as [string, string],
  embed: ["#C07A10", "#FDF4E3"] as [string, string],
};

/** Only allow pure #RRGGBB / rgb() CSS values into Three.js Color constructors (never lab()/oklch()). */
const THREE_SAFE_COLOR_RE = /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{6})|rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\))$/i;

const STALE_LIGHT_HEXES = new Set(["#fbfaf6", "#f5f2ea", "#f7f6f2", "#fcfbf9", "#17211f", "#111315"]);

/** CSS tokens are the single source for the article's 2D and 3D colors, with Alabaster/Obsidian parity. */
export function scenePalette(host: HTMLElement) {
  const theme: ThemeMode = getTheme();
  const isBasalt = theme === "basalt";
  const defaults = isBasalt ? BASALT_DEFAULTS : PORCELAIN_DEFAULTS;
  const css = typeof getComputedStyle === "function" ? getComputedStyle(host) : null;
  const sanitize = (raw: string | undefined, fallback: string) => {
    const val = raw?.trim();
    if (!val || !THREE_SAFE_COLOR_RE.test(val)) return fallback;
    if (isBasalt && STALE_LIGHT_HEXES.has(val.toLowerCase())) return fallback;
    return val;
  };
  const read = (name: string, fallback: string) =>
    sanitize(css?.getPropertyValue(`--scene-${name}`), fallback);
  return {
    theme,
    isBasalt,
    paper: read("paper", defaults.paper),
    canvas: sanitize(css?.getPropertyValue("--color-canvas"), defaults.canvas),
    ink: read("ink", defaults.ink),
    muted: read("muted", defaults.muted),
    line: read("line", defaults.line),
    data: read("data", defaults.data),
    result: read("result", defaults.result),
    board: read("board", defaults.board),
    metal: read("metal", defaults.metal),
    chip: read("chip", defaults.chip),
    memory: read("memory", defaults.memory),
    weight: read("weight", defaults.weight),
    weightSoft: read("weight-soft", defaults.weightSoft),
    wire: read("wire", defaults.wire),
    resid: [read("resid", defaults.resid[0]), read("resid-soft", defaults.resid[1])] as [string, string],
    norm: [read("norm", defaults.norm[0]), read("norm-soft", defaults.norm[1])] as [string, string],
    kda: [read("kda", defaults.kda[0]), read("kda-soft", defaults.kda[1])] as [string, string],
    dense: [read("dense", defaults.dense[0]), read("dense-soft", defaults.dense[1])] as [string, string],
    embed: [read("embed", defaults.embed[0]), read("embed-soft", defaults.embed[1])] as [string, string],
  };
}

/** Subscribe a 3D scene to live porcelain <-> basalt theme switches (event + data-theme observer). */
export function subscribeSceneTheme(onChange: (theme: ThemeMode) => void): () => void {
  let current = getTheme();
  const notify = () => {
    const next = getTheme();
    if (next === current) return;
    current = next;
    onChange(next);
  };
  const unsub = subscribeTheme(notify);
  let observer: MutationObserver | null = null;
  if (
    typeof MutationObserver !== "undefined" &&
    typeof document !== "undefined" &&
    document.documentElement
  ) {
    observer = new MutationObserver(notify);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
  }
  return () => {
    unsub();
    observer?.disconnect();
  };
}
