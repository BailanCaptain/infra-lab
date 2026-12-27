import * as T from "three";

/**
 * Silicon Monograph Continuous Chamfered Matrix Prism Shader.
 * Calibrated to `docs/DESIGN.md` §1.1 & `monographTokens.ts`:
 * - Matte mineral specular (`roughness: 0.72`, `metalness: 0.04`) with crisp isometric face separation.
 * - Calibrated architectural edge ink (`#111315` @ 0.22 Porcelain / `#F1F3F6` @ 0.24 Basalt).
 * - Screen-space `fwidth()` derivative gridlines that fade smoothly below 3.5 CSS px (zero moiré).
 * - Orthogonal completion state (`5`: closed corner frame) and focus state (`1`: crisp rim) that preserve base role colors.
 * - `toneMapped: false` + `#include <colorspace_fragment>` preserves exact calibrated sRGB hexes.
 */

// 0: idle, 1: active/selected, 2: in/out semantic flow, 3: container/stack, 4: hover, 5: done (closed corner frame)
export type PrismVisualState = 0 | 1 | 2 | 3 | 4 | 5;

export const MONOGRAPH_PRISM_ROUGHNESS = 0.72;
export const MONOGRAPH_PRISM_METALNESS = 0.04;
export const MONOGRAPH_EDGE_INK = {
  porcelain: "#111315",
  basalt: "#F1F3F6",
} as const;
export const MONOGRAPH_EDGE_OPACITY = {
  porcelain: 0.22,
  basalt: 0.24,
} as const;

const PRISM_VERT = /* glsl */ `
attribute vec3 aRimColor;
attribute vec3 aGrid;
attribute vec4 aMajor;

varying vec3 vLocalPos;
varying vec3 vLocalNormal;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vBaseLin;
varying vec3 vRimLin;
varying vec3 vGrid;
varying vec4 vMajor;

void main() {
  vLocalPos = position;
  vLocalNormal = normal;
  mat3 instMat = mat3(1.0);
  #ifdef USE_INSTANCING
    instMat = mat3(instanceMatrix);
  #endif
  vWorldNormal = normalize(mat3(modelMatrix) * instMat * normal);
  vBaseLin = vec3(1.0);
  #ifdef USE_INSTANCING_COLOR
    vBaseLin = instanceColor;
  #endif
  vRimLin = aRimColor;
  vGrid = aGrid;
  vMajor = aMajor;

  vec4 mvPosition = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mvPosition = instanceMatrix * mvPosition;
  #endif
  mvPosition = modelViewMatrix * mvPosition;
  vViewDir = normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const PRISM_FRAG = /* glsl */ `
uniform float uPixelRatio;
uniform vec3 uKeyDir;
uniform vec3 uEdgeInk;
uniform float uEdgeOpacity;
uniform float uRoughness;
uniform float uMetalness;
uniform float uIsDark;

varying vec3 vLocalPos;
varying vec3 vLocalNormal;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vBaseLin;
varying vec3 vRimLin;
varying vec3 vGrid;
varying vec4 vMajor;

float gridLine(float coord, float count, float cellCss, float widthCss, float minCellCss, float px) {
  if (count <= 1.05) return 0.0;
  float k = floor(coord + 0.5);
  if (k < 0.75 || k > count - 0.75) return 0.0;
  float distCss = abs(coord - k) * cellCss;
  float aa = 0.55 / max(px, 1.0);
  float mask = clamp(widthCss * 0.5 + aa - distCss, 0.0, 1.0) / max(aa * 1.6, 1e-4);
  return clamp(mask, 0.0, 1.0) * smoothstep(minCellCss - 0.4, minCellCss + 1.8, cellCss);
}

void main() {
  float px = max(uPixelRatio, 1.0);
  vec3 a = clamp(vLocalPos + 0.5, 0.0, 1.0);
  vec3 fw = max(fwidth(a), vec3(1e-5));
  vec3 spanCss = 1.0 / (fw * px);

  vec3 n = abs(vLocalNormal);
  int face = n.y >= n.x && n.y >= n.z ? 0 : (n.z >= n.x ? 1 : 2);

  // Map 2D face axes (u, v) from 3D prism axes (X = cols, Z = depth rows, Y = vertical strata)
  float u01 = face == 2 ? a.z : a.x;
  float v01 = face == 0 ? a.z : a.y;
  float spanU = face == 2 ? spanCss.z : spanCss.x;
  float spanV = face == 0 ? spanCss.z : spanCss.y;
  float divU = max(face == 2 ? vGrid.z : vGrid.x, 1.0);
  float divV = max(face == 0 ? vGrid.z : vGrid.y, 1.0);
  float majU = face == 2 ? vMajor.z : vMajor.x;
  float majV = face == 0 ? vMajor.z : vMajor.y;
  float state = vMajor.w;

  // Calibrated matte mineral face shading (roughness 0.72, metalness 0.04)
  vec3 worldN = normalize(vWorldNormal);
  float keyBias = dot(worldN, uKeyDir) * 0.022;
  vec3 halfVec = normalize(uKeyDir + normalize(vViewDir));
  float specPow = mix(6.0, 28.0, clamp(1.0 - uRoughness, 0.0, 1.0));
  float mineralSpec = pow(max(dot(worldN, halfVec), 0.0), specPow) * (1.0 - uRoughness) * (0.08 + uMetalness * 0.5);

  float topGain = uIsDark > 0.5 ? 1.06 : 1.012;
  float frontGain = uIsDark > 0.5 ? 0.89 : 0.928;
  float sideGain = uIsDark > 0.5 ? 0.79 : 0.858;
  float faceGain = face == 0
    ? (vLocalNormal.y > 0.0 ? topGain - 0.018 * a.z : 0.74)
    : face == 1
      ? (vLocalNormal.z > 0.0 ? frontGain - 0.014 * (1.0 - a.y) : 0.78)
      : (vLocalNormal.x < 0.0 ? sideGain + 0.018 : sideGain);
  if (state > 0.5 && state < 1.5 && face == 0 && vLocalNormal.y > 0.0) {
    faceGain += uIsDark > 0.5 ? 0.06 : 0.015;
  }

  vec3 col = vBaseLin * (faceGain + keyBias) + mix(vec3(1.0), vBaseLin, uMetalness) * mineralSpec;

  // Screen-space adaptive minor (~0.65px) and major (~1.12px) matrix gridlines
  bool isContainer = state > 2.5 && state < 3.5;
  if (!isContainer) {
    float cellU = spanU / divU;
    float cellV = spanV / divV;
    float minor = max(
      gridLine(u01 * divU, divU, cellU, 0.65, 3.5, px),
      gridLine(v01 * divV, divV, cellV, 0.65, 3.5, px)
    );
    float major = 0.0;
    if (majU > 1.05 && divU > majU + 0.5) {
      major = max(major, gridLine((u01 * divU) / majU, divU / majU, cellU * majU, 1.12, 4.2, px));
    }
    if (majV > 1.05 && divV > majV + 0.5) {
      major = max(major, gridLine((v01 * divV) / majV, divV / majV, cellV * majV, 1.12, 4.2, px));
    }
    vec3 minorTone = mix(uEdgeInk, vRimLin, 0.35);
    vec3 majorTone = mix(uEdgeInk, vRimLin, 0.58);
    col = mix(col, minorTone, minor * (uEdgeOpacity * 0.92));
    col = mix(col, majorTone, major * min(0.72, uEdgeOpacity * 1.9));
  }

  // Optical chamfer highlight + crisp Silicon Monograph architectural edge ink
  float minSpan = min(spanU, spanV);
  float showRim = smoothstep(2.4, 5.8, minSpan);
  if (showRim > 0.001) {
    float du = min(u01, 1.0 - u01) * spanU;
    float dv = min(v01, 1.0 - v01) * spanV;
    float edgeDist = min(du, dv);
    float sunlitCorner = min(u01 * spanU, (1.0 - v01) * spanV);
    float bevel = (1.0 - smoothstep(0.7, 2.0, sunlitCorner)) * showRim;
    col = mix(col, min(col * 1.06 + vec3(0.01), vec3(1.0)), bevel * 0.32);

    bool isActive = state > 0.5 && state < 1.5;
    bool isFlow = state > 1.5 && state < 2.5;
    bool isHover = state > 3.5 && state < 4.5;
    bool isDone = state > 4.5;

    float rimWidth = isActive ? 1.72 : (isHover ? 1.38 : (isFlow ? 1.32 : (isDone ? 1.18 : 0.96)));
    float rimMask = (1.0 - smoothstep(rimWidth * 0.45, rimWidth + 0.55, edgeDist)) * showRim;

    // Idle & container edges use calibrated architectural edge ink (0.22 Porcelain / 0.24 Basalt) blended with role ink
    vec3 idleRim = mix(uEdgeInk, vRimLin, 0.46);
    float idleStrength = min(0.68, uEdgeOpacity + 0.24);
    vec3 rimTone = (isActive || isHover || isFlow) ? vRimLin : (isDone ? vRimLin : idleRim);
    float rimStrength = isActive ? 0.96 : (isHover ? 0.84 : (isFlow ? 0.80 : (isDone ? 0.62 : idleStrength)));

    col = mix(col, rimTone, rimMask * rimStrength);

    // Closed architectural corner frame ticks for completed operators (keeps base role fill intact)
    if (isDone) {
      float cornerSpan = min(6.5, minSpan * 0.28);
      float inCorner = step(max(du, dv), cornerSpan) * (1.0 - smoothstep(1.1, 1.85, edgeDist)) * showRim;
      col = mix(col, vRimLin, inCorner * 0.88);
    }
  }

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  #include <colorspace_fragment>
}
`;

export interface MatrixPrismMaterial extends T.ShaderMaterial {
  uniforms: {
    uPixelRatio: { value: number };
    uKeyDir: { value: T.Vector3 };
    uEdgeInk: { value: T.Color };
    uEdgeOpacity: { value: number };
    uRoughness: { value: number };
    uMetalness: { value: number };
    uIsDark: { value: number };
  };
}

export function createMatrixPrismMaterial(pixelRatio = 1, isDark = false): MatrixPrismMaterial {
  return new T.ShaderMaterial({
    vertexShader: PRISM_VERT,
    fragmentShader: PRISM_FRAG,
    toneMapped: false,
    uniforms: {
      uPixelRatio: { value: pixelRatio },
      uKeyDir: { value: new T.Vector3(-5, 9, 7).normalize() },
      uEdgeInk: { value: new T.Color(isDark ? MONOGRAPH_EDGE_INK.basalt : MONOGRAPH_EDGE_INK.porcelain) },
      uEdgeOpacity: { value: isDark ? MONOGRAPH_EDGE_OPACITY.basalt : MONOGRAPH_EDGE_OPACITY.porcelain },
      uRoughness: { value: MONOGRAPH_PRISM_ROUGHNESS },
      uMetalness: { value: MONOGRAPH_PRISM_METALNESS },
      uIsDark: { value: isDark ? 1.0 : 0.0 },
    },
  }) as MatrixPrismMaterial;
}

export function syncMatrixPrismTheme(mat: MatrixPrismMaterial, isDark: boolean): void {
  mat.uniforms.uEdgeInk.value.set(isDark ? MONOGRAPH_EDGE_INK.basalt : MONOGRAPH_EDGE_INK.porcelain);
  mat.uniforms.uEdgeOpacity.value = isDark ? MONOGRAPH_EDGE_OPACITY.basalt : MONOGRAPH_EDGE_OPACITY.porcelain;
  mat.uniforms.uRoughness.value = MONOGRAPH_PRISM_ROUGHNESS;
  mat.uniforms.uMetalness.value = MONOGRAPH_PRISM_METALNESS;
  mat.uniforms.uIsDark.value = isDark ? 1.0 : 0.0;
}

export interface PrismInstanceAttributes {
  readonly rimAttr: T.InstancedBufferAttribute;
  readonly gridAttr: T.InstancedBufferAttribute;
  readonly majorAttr: T.InstancedBufferAttribute;
}

export function attachPrismAttributes(geometry: T.BufferGeometry, count: number): PrismInstanceAttributes {
  const rimAttr = new T.InstancedBufferAttribute(new Float32Array(count * 3), 3);
  const gridAttr = new T.InstancedBufferAttribute(new Float32Array(count * 3), 3);
  const majorAttr = new T.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  rimAttr.setUsage(T.DynamicDrawUsage);
  majorAttr.setUsage(T.DynamicDrawUsage);
  geometry.setAttribute("aRimColor", rimAttr);
  geometry.setAttribute("aGrid", gridAttr);
  geometry.setAttribute("aMajor", majorAttr);
  return { rimAttr, gridAttr, majorAttr };
}
