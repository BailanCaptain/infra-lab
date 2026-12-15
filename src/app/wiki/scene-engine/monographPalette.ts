import * as T from "three";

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

const CELL_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalLocal;
void main() {
  vUv = uv;
  vNormalLocal = normal;
  vec4 local = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    local = instanceMatrix * local;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * local;
}
`;

const CELL_FRAG = /* glsl */ `
uniform vec3 uFaceColor;
uniform vec3 uPaperColor;
uniform vec3 uGridInk;
uniform vec3 uRoleInk;
uniform vec3 uEmptySlotInk;
uniform vec3 uFocusInk;
uniform float uWritten;
uniform float uOpacity;
uniform float uFocused;
uniform float uIsEmpty;
uniform float uPixelRatio;
varying vec2 vUv;
varying vec3 vNormalLocal;

void main() {
  // Side bevels get subtle architectural depth darkening without PBR washout.
  float isFront = step(0.5, vNormalLocal.z);
  vec3 baseFace = mix(uPaperColor, uFaceColor, smoothstep(0.05, 0.95, uWritten) * (1.0 - uIsEmpty));
  if (isFront < 0.5) {
    vec3 sideColor = mix(baseFace, uGridInk, 0.28);
    gl_FragColor = vec4(sideColor, uOpacity);
    #include <colorspace_fragment>
    return;
  }

  // Compensate fwidth() by device pixel ratio so gridlines & focus rings measure exact CSS pixels.
  vec2 uvDeriv = max(fwidth(vUv), vec2(0.0005)) * max(uPixelRatio, 1.0);
  vec2 edgeDistPx = min(vUv, 1.0 - vUv) / uvDeriv;
  float minEdgePx = min(edgeDistPx.x, edgeDistPx.y);

  vec3 color = baseFace;

  if (uIsEmpty > 0.5 || uWritten < 0.08) {
    // Open 4-corner blueprint receiver bracket for uncomputed / empty slots.
    vec2 cornerLen = step(vec2(0.74), max(vUv, 1.0 - vUv));
    float inCornerArm = max(
      (1.0 - smoothstep(0.6, 1.4, edgeDistPx.x)) * cornerLen.y,
      (1.0 - smoothstep(0.6, 1.4, edgeDistPx.y)) * cornerLen.x
    );
    color = mix(uPaperColor, uEmptySlotInk, inCornerArm * 0.88);
  } else {
    // Crisp 1 CSS px internal gridline.
    float gridMask = 1.0 - smoothstep(0.45, 1.15, minEdgePx);
    color = mix(color, uGridInk, gridMask * 0.48);

    // Writing pulse rim while transitioning in.
    if (uWritten < 0.98) {
      float pulseMask = 1.0 - smoothstep(1.1, 2.0, minEdgePx);
      color = mix(color, uRoleInk, pulseMask * 0.72);
    }
  }

  // 2 CSS px vermilion focus ring inset by 1px gap so role identity remains intact.
  if (uFocused > 0.5) {
    float focusRing = smoothstep(0.5, 1.1, minEdgePx) * (1.0 - smoothstep(2.6, 3.3, minEdgePx));
    color = mix(color, uFocusInk, focusRing);
  }

  gl_FragColor = vec4(color, uOpacity);
  #include <colorspace_fragment>
}
`;

export interface MatrixCellUniforms {
  uFaceColor: { value: T.Color };
  uPaperColor: { value: T.Color };
  uGridInk: { value: T.Color };
  uRoleInk: { value: T.Color };
  uEmptySlotInk: { value: T.Color };
  uFocusInk: { value: T.Color };
  uWritten: { value: number };
  uOpacity: { value: number };
  uFocused: { value: number };
  uIsEmpty: { value: number };
  uPixelRatio: { value: number };
}

export type MatrixCellMaterial = T.ShaderMaterial & {
  uniforms: MatrixCellUniforms;
  /** Compatibility shim so existing opacity/color assignments remain safe. */
  userData: {
    isMatrixCellShader: true;
    role: MatrixRole;
    monographColor?: string;
  };
};

/** Create a crisp fwidth 1px-gridline matrix cell shader material immune to PBR washout. */
export function createMatrixCellMaterial(
  role: MatrixRole,
  isBasalt: boolean,
  pixelRatio = 1,
): MatrixCellMaterial {
  const pal = getMonographPalette(isBasalt);
  const rc = pal.roles[role];
  const mat = new T.ShaderMaterial({
    vertexShader: CELL_VERT,
    fragmentShader: CELL_FRAG,
    transparent: true,
    toneMapped: false,
    uniforms: {
      uFaceColor: { value: new T.Color(rc.fill) },
      uPaperColor: { value: new T.Color(pal.paper) },
      uGridInk: { value: new T.Color(pal.gridInk) },
      uRoleInk: { value: new T.Color(rc.ink) },
      uEmptySlotInk: { value: new T.Color(pal.emptySlot) },
      uFocusInk: { value: new T.Color(pal.focus) },
      uWritten: { value: 1 },
      uOpacity: { value: 1 },
      uFocused: { value: 0 },
      uIsEmpty: { value: 0 },
      uPixelRatio: { value: pixelRatio },
    },
  }) as MatrixCellMaterial;
  mat.userData = { isMatrixCellShader: true, role };
  return mat;
}

export function syncMatrixCellMaterial(
  mat: MatrixCellMaterial,
  role: MatrixRole,
  isBasalt: boolean,
  opts: {
    written: number;
    opacity: number;
    focused?: boolean;
    empty?: boolean;
    pixelRatio?: number;
    customFill?: string;
    customInk?: string;
  },
): void {
  const pal = getMonographPalette(isBasalt);
  const rc = pal.roles[role];
  mat.uniforms.uFaceColor.value.set(opts.customFill ?? rc.fill);
  mat.uniforms.uPaperColor.value.set(pal.paper);
  mat.uniforms.uGridInk.value.set(pal.gridInk);
  mat.uniforms.uRoleInk.value.set(opts.customInk ?? rc.ink);
  mat.uniforms.uEmptySlotInk.value.set(pal.emptySlot);
  mat.uniforms.uFocusInk.value.set(pal.focus);
  mat.uniforms.uWritten.value = opts.written;
  mat.uniforms.uOpacity.value = opts.opacity;
  mat.uniforms.uFocused.value = opts.focused ? 1 : 0;
  mat.uniforms.uIsEmpty.value = opts.empty ? 1 : 0;
  if (opts.pixelRatio !== undefined) mat.uniforms.uPixelRatio.value = opts.pixelRatio;
  mat.userData.role = role;
}
