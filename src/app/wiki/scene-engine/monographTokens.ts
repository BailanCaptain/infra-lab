/**
 * Pure TypeScript monograph palette tokens & architectural clay specs (ZERO Three.js imports).
 * Shared by both 2D Canvas/SVG teaching stages and 3D WebGL renderers so pure-2D wiki pages
 * never pull the 681 KB `three-vendor` bundle.
 */

export type MatrixRole = "input" | "weight" | "scalar" | "partial" | "output" | "kv" | "pad";

export interface RoleColors {
  readonly ink: string;
  readonly fill: string;
}

export interface MonographPalette {
  readonly isBasalt: boolean;
  readonly paper: string;
  readonly ink: string;
  readonly comm: string;
  readonly focus: string;
  readonly structLine: string;
  readonly secondary: string;
  readonly emptySlot: string;
  readonly outlineInk: string;
  readonly gridInk: string;
  readonly roles: Record<MatrixRole, RoleColors>;
}

const PORCELAIN_MONOGRAPH: MonographPalette = {
  isBasalt: false,
  paper: "#FCFBF9",
  ink: "#111315",
  comm: "#8036A7",
  focus: "#C04420",
  structLine: "#B9BEC5",
  secondary: "#505A66",
  emptySlot: "#777F89",
  outlineInk: "#646B70",
  gridInk: "#8F98A3",
  roles: {
    input: { ink: "#A63860", fill: "#F8E8EE" },
    weight: { ink: "#965600", fill: "#FBF0D9" },
    scalar: { ink: "#965600", fill: "#FBF0D9" },
    partial: { ink: "#596577", fill: "#F0F1F3" },
    output: { ink: "#08786F", fill: "#DDF3ED" },
    kv: { ink: "#3658D8", fill: "#EBEEF9" },
    pad: { ink: "#777F89", fill: "#ECEAE4" },
  },
};

const BASALT_MONOGRAPH: MonographPalette = {
  isBasalt: true,
  paper: "#0F1117",
  ink: "#E6E8EC",
  comm: "#CD9AF4",
  focus: "#FF936E",
  structLine: "#485364",
  secondary: "#B0BAC9",
  emptySlot: "#8895A8",
  outlineInk: "#8491A0",
  gridInk: "#525F73",
  roles: {
    input: { ink: "#FF98BD", fill: "#37212D" },
    weight: { ink: "#F4BA55", fill: "#342916" },
    scalar: { ink: "#F4BA55", fill: "#342916" },
    partial: { ink: "#B7C2D2", fill: "#232A35" },
    output: { ink: "#38D6C4", fill: "#103731" },
    kv: { ink: "#8EA9FF", fill: "#161E38" },
    pad: { ink: "#8895A8", fill: "#1B212B" },
  },
};

export function getMonographPalette(isBasalt: boolean): MonographPalette {
  return isBasalt ? BASALT_MONOGRAPH : PORCELAIN_MONOGRAPH;
}

/** Format numbers with true Unicode minus (U+2212) and explicit zero. */
export function formatMathNumber(value: number | string): string {
  if (typeof value === "string") {
    return value.replace(/^-(\d)/, "−$1");
  }
  const rounded = +value.toFixed(2);
  if (Object.is(rounded, -0) || rounded === 0) return "0";
  return rounded < 0 ? `−${Math.abs(rounded)}` : String(rounded);
}

/** 8-part Architectural Clay (Porcelain) / Anodized Basalt (Night) hardware material spec. */
export type ClayPartKey =
  | "chassis"
  | "pcb"
  | "substrate"
  | "die"
  | "hbm"
  | "heatsink"
  | "contacts"
  | "recess";

export interface ClayPartSpec {
  readonly porcelain: string;
  readonly basalt: string;
  readonly roughness: number;
  readonly metalness: number;
}

export const CLAY_SPECS: Record<ClayPartKey, ClayPartSpec> = {
  chassis: { porcelain: "#F2F0EA", basalt: "#161A22", roughness: 0.78, metalness: 0.04 },
  pcb: { porcelain: "#E3E0D6", basalt: "#202632", roughness: 0.84, metalness: 0.02 },
  substrate: { porcelain: "#C5CCD3", basalt: "#2E3746", roughness: 0.68, metalness: 0.08 },
  die: { porcelain: "#46505D", basalt: "#687990", roughness: 0.34, metalness: 0.28 },
  hbm: { porcelain: "#7B8593", basalt: "#49566A", roughness: 0.48, metalness: 0.16 },
  heatsink: { porcelain: "#ECEAE3", basalt: "#2B3340", roughness: 0.7, metalness: 0.08 },
  contacts: { porcelain: "#B89658", basalt: "#9A7E4B", roughness: 0.44, metalness: 0.32 },
  recess: { porcelain: "#6C737D", basalt: "#0D1015", roughness: 0.86, metalness: 0.02 },
};

/** Classify an atlas-800t-a2.glb material + mesh name into the 8 architectural clay parts.
 * Note: Silicon / mirror die contains both the central SoC die (|x|<0.115) and illustrative flanking HBM regions (|x|>=0.115),
 * which are geometrically separated by splitSiliconDieAndHbm() in scene-parallel-hardware.ts. */
export function classifyGlbClayPart(materialName: string, nodeName = ""): ClayPartKey {
  const mat = materialName.toLowerCase();
  const node = nodeName.toLowerCase();
  if (mat.includes("pcb") || mat.includes("jade")) return "pcb";
  if (mat.includes("substrate") || mat.includes("olive")) return "substrate";
  if (node.includes("hbm") || node.includes("memory")) return "hbm";
  if (mat.includes("silicon") || mat.includes("die")) return "die";
  if (mat.includes("copper") && node.includes("npu") && !node.includes("cooler")) return "hbm";
  if (
    mat.includes("charcoal") ||
    mat.includes("recess") ||
    mat.includes("shadow") ||
    mat.includes("lettering")
  ) {
    return "recess";
  }
  if (
    mat.includes("contact") ||
    mat.includes("brass") ||
    mat.includes("copper") ||
    mat.includes("champagne")
  ) {
    return "contacts";
  }
  if (mat.includes("silver") || mat.includes("lid") || mat.includes("porcelain") || node.includes("ihs")) {
    return "heatsink";
  }
  return "chassis";
}
