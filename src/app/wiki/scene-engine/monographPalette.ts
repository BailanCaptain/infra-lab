import * as T from "three";
import { getMonographPalette, type MatrixRole } from "./monographTokens";

export {
  CLAY_SPECS,
  type ClayPartKey,
  type ClayPartSpec,
  classifyGlbClayPart,
  formatMathNumber,
  getMonographPalette,
  type MatrixRole,
  type MonographPalette,
  type RoleColors,
} from "./monographTokens";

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
