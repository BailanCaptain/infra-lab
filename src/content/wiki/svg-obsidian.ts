export type SvgPaintRole = "fill-shape" | "fill-text" | "stroke";

const OBSIDIAN_SHAPE_FILL_MAP: Readonly<Record<string, string>> = {
  // Paper / neutral & warm archival surfaces -> Anodized Obsidian strata
  "#ffffff": "#111418",
  "#fbfaf6": "#111418",
  "#faf8f3": "#111418",
  "#f7f6f2": "#111418",
  "#f7f5ef": "#111418",
  "#f7f5ee": "#111418",
  "#f5f2ea": "#111418",
  "#f5efe6": "#161A20",
  "#f4efe6": "#161A20",
  "#f3f2ea": "#111418",
  "#efe9db": "#181C23",
  "#ece9df": "#181C23",
  "#efece6": "#181C23",
  "#f2efe6": "#181C23",
  "#ede6d8": "#1A1F28",
  "#eae4d8": "#1A1F28",
  "#eadcc9": "#222731",
  "#e6e0d4": "#1E232D",
  "#d8d8cf": "#232830",
  "#b8bcb5": "#2B323D",
  // Dark ink arrowheads / dots -> Alabaster ink
  "#17211f": "#ECEFF3",
  "#111315": "#ECEFF3",
  "#000000": "#ECEFF3",
  "#4d5652": "#9AA3AE",
  "#66716d": "#848C96",
  // Semantic washes -> calibrated Obsidian dark washes
  "#ddf4ef": "#102B29",
  "#b8efe4": "#133532",
  "#cbe9e2": "#12322F",
  "#e5f4f1": "#102B29",
  "#e6f5f3": "#102B29",
  "#e8edff": "#161E38",
  "#dce4fc": "#1B2545",
  "#d7e0fb": "#1B2545",
  "#f4f6fb": "#141A2C",
  "#ebeef9": "#161E38",
  "#fff4cf": "#2D2312",
  "#fde598": "#362A15",
  "#f6dca0": "#362A15",
  "#faeab8": "#332714",
  "#fdf4e3": "#2D2312",
  "#f7e7f2": "#2A1836",
  "#f5ecfa": "#2A1836",
  "#fff0e9": "#331618",
  "#fae1d8": "#3A1A1C",
  "#fcecec": "#331618",
  // Saturated semantic shapes / badge discs
  "#087f73": "#0F877B",
  "#065f56": "#0F877B",
  "#286151": "#147A6F",
  "#3c7d51": "#1B7F62",
  "#4c65b6": "#3D5CC9",
  "#3a4f93": "#3D5CC9",
  "#c78300": "#B87512",
  "#936300": "#A86B10",
  "#9a4b86": "#8F3FB0",
  "#7a3a6a": "#8F3FB0",
  "#c95b3c": "#D94E2A",
  "#b54237": "#CC3F35",
  "#e85b32": "#E04F26",
  "#d88c82": "#B85348",
};

const OBSIDIAN_TEXT_FILL_MAP: Readonly<Record<string, string>> = {
  // Light text inside saturated badges stays crisp light ink
  "#ffffff": "#FCFBF9",
  "#fbfaf6": "#FCFBF9",
  // Neutral dark text -> Obsidian ink hierarchy
  "#17211f": "#ECEFF3",
  "#111315": "#ECEFF3",
  "#000000": "#ECEFF3",
  "#4d5652": "#B4BDC8",
  "#53605c": "#B4BDC8",
  "#5b6763": "#AAB4C0",
  "#626d68": "#9AA3AE",
  "#66716d": "#949EA9",
  "#8a928f": "#848C96",
  "#9aa39f": "#848C96",
  // Semantic dark ink -> calibrated high-contrast Obsidian ink
  "#065f56": "#5EE2D2",
  "#087f73": "#48DAC8",
  "#286151": "#5EE2D2",
  "#3c7d51": "#66D99E",
  "#3a4f93": "#96B3FF",
  "#32478c": "#96B3FF",
  "#4c65b6": "#82A3FF",
  "#936300": "#F5C469",
  "#7a5100": "#F5C469",
  "#c78300": "#F0B24A",
  "#7a3a6a": "#DFA0FF",
  "#9a4b86": "#D590FF",
  "#8f3229": "#FF9282",
  "#b54237": "#FF8070",
  "#c95b3c": "#FF8566",
  "#e85b32": "#FF7A56",
};

const OBSIDIAN_STROKE_MAP: Readonly<Record<string, string>> = {
  // Light text halos / paper cutouts -> Obsidian surface halo
  "#ffffff": "#111418",
  "#fbfaf6": "#111418",
  "#faf8f3": "#111418",
  "#f7f6f2": "#111418",
  "#f5f2ea": "#111418",
  "#d8d8cf": "#262C36",
  "#dcd8ce": "#262C36",
  "#b8bcb5": "#323A46",
  "#9aa39f": "#4A5462",
  "#8a928f": "#636C77",
  "#66716d": "#848C96",
  "#4d5652": "#9AA3AE",
  "#17211f": "#DCE2EA",
  "#111315": "#DCE2EA",
  "#000000": "#DCE2EA",
  "#087f73": "#38D6C4",
  "#065f56": "#38D6C4",
  "#286151": "#38D6C4",
  "#79aaa1": "#38D6C4",
  "#3c7d51": "#48C988",
  "#4c65b6": "#7293FF",
  "#3a4f93": "#7293FF",
  "#32478c": "#7293FF",
  "#c78300": "#F0B24A",
  "#936300": "#F0B24A",
  "#7a5100": "#F0B24A",
  "#9a4b86": "#CC7AFF",
  "#7a3a6a": "#CC7AFF",
  "#b54237": "#FF685C",
  "#8f3229": "#FF685C",
  "#c95b3c": "#FF6842",
  "#e85b32": "#FF6842",
  "#d88c82": "#E07B70",
};

function normalizeHex6(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  const rgbMatch = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(s);
  if (rgbMatch) {
    const toHex = (n: string) =>
      Math.max(0, Math.min(255, Number.parseInt(n, 10)))
        .toString(16)
        .padStart(2, "0");
    return `#${toHex(rgbMatch[1]!)}${toHex(rgbMatch[2]!)}${toHex(rgbMatch[3]!)}`;
  }
  return null;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return [h * 360, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hp < 1) [r1, g1, b1] = [c, x, 0];
  else if (hp < 2) [r1, g1, b1] = [x, c, 0];
  else if (hp < 3) [r1, g1, b1] = [0, c, x];
  else if (hp < 4) [r1, g1, b1] = [0, x, c];
  else if (hp < 5) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  const m = l - c / 2;
  const toHex = (v: number) =>
    Math.round(Math.max(0, Math.min(1, v + m)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`.toUpperCase();
}

export function remapHexForObsidian(raw: string, role: SvgPaintRole): string | null {
  const hex = normalizeHex6(raw);
  if (!hex) return null;
  if (role === "fill-shape" && OBSIDIAN_SHAPE_FILL_MAP[hex]) return OBSIDIAN_SHAPE_FILL_MAP[hex]!;
  if (role === "fill-text" && OBSIDIAN_TEXT_FILL_MAP[hex]) return OBSIDIAN_TEXT_FILL_MAP[hex]!;
  if (role === "stroke" && OBSIDIAN_STROKE_MAP[hex]) return OBSIDIAN_STROKE_MAP[hex]!;

  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  const [h, s, l] = rgbToHsl(r, g, b);

  if (role === "fill-text") {
    if (l >= 0.65) return null;
    const nextL = s < 0.12 ? Math.min(0.92, 0.96 - l * 0.6) : Math.min(0.78, Math.max(0.64, 1 - l * 0.65));
    return hslToHex(h, Math.min(0.85, s * 1.05), nextL);
  }
  if (role === "fill-shape") {
    if (l >= 0.8) {
      if (s < 0.14) return l > 0.94 ? "#111418" : "#181C23";
      return hslToHex(h, Math.min(0.42, Math.max(0.2, s * 0.5)), 0.16);
    }
    if (l <= 0.22 && s < 0.14) return "#ECEFF3";
    return null;
  }
  // stroke
  if (s < 0.14) {
    if (l >= 0.7) return "#2B323D";
    if (l <= 0.35) return "#B4BDC8";
    return "#6E7784";
  }
  if (l < 0.52) return hslToHex(h, Math.min(0.88, s * 1.08), Math.max(0.62, l + 0.22));
  return null;
}

const SVG_VECTOR_SELECTOR = "g, rect, path, circle, ellipse, polygon, polyline, line, text, tspan";
const SHAPE_DESCENDANT_SELECTOR = "rect, path, circle, ellipse, polygon, polyline, line";

function hasAncestorFill(el: SVGElement, svgRoot: SVGSVGElement): boolean {
  let cur: Element | null = el.parentElement;
  while (cur && cur !== svgRoot) {
    if (cur.getAttribute("fill") || (cur as SVGElement).style?.fill) {
      return true;
    }
    cur = cur.parentElement;
  }
  return Boolean(svgRoot.getAttribute("fill"));
}

function readPaintSource(
  el: SVGElement,
  prop: "fill" | "stroke",
  origKey: "obsidianOrigFill" | "obsidianOrigStroke",
): string {
  const stored = el.dataset[origKey];
  if (stored !== undefined) return stored;
  const inlineVal = el.style.getPropertyValue(prop).trim();
  if (inlineVal) return inlineVal;
  return (el.getAttribute(prop) ?? "").trim();
}

function restoreInlinePaint(
  el: SVGElement,
  prop: "fill" | "stroke",
  flagKey: "obsidianFill" | "obsidianStroke",
  origKey: "obsidianOrigFill" | "obsidianOrigStroke",
): void {
  if (!el.dataset[flagKey]) return;
  const orig = el.dataset[origKey];
  if (orig) el.style.setProperty(prop, orig);
  else el.style.removeProperty(prop);
  delete el.dataset[flagKey];
  delete el.dataset[origKey];
}

function syncCutawayPlateMats(svg: SVGSVGElement): void {
  // All 48 wiki plate WebPs (both -cutaway.webp and -scene.webp) are now native zero-halo RGBA
  // illustrations with zero floating baked typography, so they float seamlessly on Basalt Night
  // without a bright parchment mat rectangle. Remove any legacy mats if present.
  for (const stale of svg.querySelectorAll('[data-obsidian-plate-mat="1"]')) {
    stale.remove();
  }
}

function groupFillServesTextOnly(el: SVGElement): boolean {
  if (!el.querySelector("text, tspan")) return false;
  const shapes = el.querySelectorAll<SVGElement>(SHAPE_DESCENDANT_SELECTOR);
  for (const s of shapes) {
    if (!s.getAttribute("fill") && !s.style?.getPropertyValue("fill")?.trim()) {
      return false;
    }
  }
  return true;
}

export function syncObsidianSvgDom(container: HTMLElement | null, isDark: boolean): void {
  if (!container) return;
  const svg = container.querySelector("svg");
  if (!svg) return;

  syncCutawayPlateMats(svg);

  // Remap/restore root <svg fill="..."> (used by diagrams like token-template-positions.svg)
  // so descendant <text> nodes inheriting from root <svg> lift cleanly in Basalt Night.
  if (!isDark) {
    restoreInlinePaint(svg, "fill", "obsidianFill", "obsidianOrigFill");
  } else {
    const rootFillRaw = readPaintSource(svg, "fill", "obsidianOrigFill");
    if (rootFillRaw && (rootFillRaw.startsWith("#") || rootFillRaw.toLowerCase().startsWith("rgb("))) {
      const mappedRoot = remapHexForObsidian(rootFillRaw, "fill-text");
      if (mappedRoot) {
        if (!svg.dataset.obsidianFill) {
          svg.dataset.obsidianOrigFill = svg.style.getPropertyValue("fill").trim();
        }
        svg.style.fill = mappedRoot;
        svg.dataset.obsidianFill = "1";
      }
    }
  }

  const nodes = svg.querySelectorAll<SVGElement>(SVG_VECTOR_SELECTOR);
  for (const el of nodes) {
    // Preserve warm museum parchment mats inserted behind cutaway.webp plates by syncCutawayPlateMats.
    if (el.getAttribute("data-obsidian-plate-mat") === "1" || el.dataset.obsidianPlateMat === "1") {
      continue;
    }
    const tag = el.tagName.toLowerCase();
    if (!isDark) {
      restoreInlinePaint(el, "fill", "obsidianFill", "obsidianOrigFill");
      restoreInlinePaint(el, "stroke", "obsidianStroke", "obsidianOrigStroke");
      continue;
    }

    const isText = tag === "text" || tag === "tspan";
    const isGroupTextOnly = tag === "g" && groupFillServesTextOnly(el);
    const fillRole: SvgPaintRole = isText || isGroupTextOnly ? "fill-text" : "fill-shape";

    const fillRaw = readPaintSource(el, "fill", "obsidianOrigFill");
    if (fillRaw && (fillRaw.startsWith("#") || fillRaw.toLowerCase().startsWith("rgb("))) {
      const mapped = remapHexForObsidian(fillRaw, fillRole);
      if (mapped) {
        if (!el.dataset.obsidianFill) {
          el.dataset.obsidianOrigFill = el.style.getPropertyValue("fill").trim();
        }
        el.style.fill = mapped;
        el.dataset.obsidianFill = "1";
      }
    } else if (tag === "text" && !fillRaw && !hasAncestorFill(el, svg)) {
      // Unspecified top-level <text> defaults to black (#000) in browsers -> lift cleanly to Obsidian primary ink.
      // Never force #ECEFF3 onto fill-less <tspan> children so they inherit parent <text>/<g> semantic colors!
      if (!el.dataset.obsidianFill) {
        el.dataset.obsidianOrigFill = el.style.getPropertyValue("fill").trim();
      }
      el.style.fill = "#ECEFF3";
      el.dataset.obsidianFill = "1";
    }

    const strokeRaw = readPaintSource(el, "stroke", "obsidianOrigStroke");
    if (strokeRaw && (strokeRaw.startsWith("#") || strokeRaw.toLowerCase().startsWith("rgb("))) {
      const mapped = remapHexForObsidian(strokeRaw, "stroke");
      if (mapped) {
        if (!el.dataset.obsidianStroke) {
          el.dataset.obsidianOrigStroke = el.style.getPropertyValue("stroke").trim();
        }
        el.style.stroke = mapped;
        el.dataset.obsidianStroke = "1";
      }
    }
  }
}
