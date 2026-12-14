import * as T from "three";

/**
 * Continuous Chamfered Matrix Prism Shader (ModelStructure V2).
 * Adapts the repo's flagship `flow-look.js` deterministic prism face hierarchy and
 * screen-space `fwidth()` derivative gridlines to `InstancedMesh`:
 * - Controlled face luminance: top ~1.025, front ~0.915, side ~0.825 (8%–18% separation).
 * - Minor cell gridlines (~0.65 CSS px) fade smoothly below 3.5 CSS px per cell (zero moiré).
 * - Major partition lines (~1.12 CSS px) stay legible across medium/compact scales.
 * - Crisp optical bevel & perimeter rim (~0.9–1.55 CSS px) with zero random surface noise.
 * - `toneMapped: false` + `#include <colorspace_fragment>` preserves exact calibrated sRGB hexes.
 */

export type PrismVisualState = 0 | 1 | 2 | 3 | 4; // 0: idle/done, 1: active, 2: in/out, 3: container, 4: hover

const PRISM_VERT = /* glsl */ `
attribute vec3 aRimColor;
attribute vec3 aGrid;
attribute vec4 aMajor;

varying vec3 vLocalPos;
varying vec3 vLocalNormal;
varying vec3 vWorldNormal;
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
  gl_Position = projectionMatrix * mvPosition;
}
`;

const PRISM_FRAG = /* glsl */ `
uniform float uPixelRatio;
uniform vec3 uKeyDir;

varying vec3 vLocalPos;
varying vec3 vLocalNormal;
varying vec3 vWorldNormal;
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

  // Deterministic prism face shading (top ~1.025, front ~0.915, side ~0.825) + subtle key bias
  float keyBias = dot(normalize(vWorldNormal), uKeyDir) * 0.025;
  float faceGain = face == 0
    ? (vLocalNormal.y > 0.0 ? 1.024 - 0.024 * a.z : 0.76)
    : face == 1
      ? (vLocalNormal.z > 0.0 ? 0.918 - 0.018 * (1.0 - a.y) : 0.79)
      : (vLocalNormal.x < 0.0 ? 0.842 : 0.812);
  if (state > 0.5 && state < 1.5 && face == 0 && vLocalNormal.y > 0.0) {
    faceGain += 0.028;
  }

  vec3 col = vBaseLin * (faceGain + keyBias);

  //Screen-space adaptive minor (~0.65px) and major (~1.12px) matrix gridlines
  if (state < 2.5 || state > 3.5) {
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
    vec3 minorTone = mix(col * 0.76, vRimLin, 0.34);
    vec3 majorTone = mix(col * 0.62, vRimLin, 0.58);
    col = mix(col, minorTone, minor * 0.58);
    col = mix(col, majorTone, major * 0.82);
  }

  // Optical chamfer highlight + crisp perimeter outline
  float minSpan = min(spanU, spanV);
  float showRim = smoothstep(2.4, 5.8, minSpan);
  if (showRim > 0.001) {
    float du = min(u01, 1.0 - u01) * spanU;
    float dv = min(v01, 1.0 - v01) * spanV;
    float edgeDist = min(du, dv);
    float sunlitCorner = min(u01 * spanU, (1.0 - v01) * spanV);
    float bevel = (1.0 - smoothstep(0.7, 2.1, sunlitCorner)) * showRim;
    col = mix(col, min(col * 1.09 + vec3(0.012), vec3(1.0)), bevel * 0.45);

    bool isActive = state > 0.5 && state < 1.5;
    bool isFlow = state > 1.5 && state < 2.5;
    bool isHover = state > 3.5;
    float rimWidth = isActive ? 1.56 : (isHover ? 1.32 : (isFlow ? 1.18 : 0.88));
    float rimStrength = isActive ? 0.94 : (isHover ? 0.82 : (isFlow ? 0.74 : 0.54));
    float rimMask = (1.0 - smoothstep(rimWidth * 0.45, rimWidth + 0.55, edgeDist)) * showRim;
    vec3 rimTone = (isActive || isHover) ? vRimLin : mix(col * 0.66, vRimLin, 0.56);
    col = mix(col, rimTone, rimMask * rimStrength);
  }

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  #include <colorspace_fragment>
}
`;

export interface MatrixPrismMaterial extends T.ShaderMaterial {
  uniforms: {
    uPixelRatio: { value: number };
    uKeyDir: { value: T.Vector3 };
  };
}

export function createMatrixPrismMaterial(pixelRatio = 1): MatrixPrismMaterial {
  return new T.ShaderMaterial({
    vertexShader: PRISM_VERT,
    fragmentShader: PRISM_FRAG,
    toneMapped: false,
    uniforms: {
      uPixelRatio: { value: pixelRatio },
      uKeyDir: { value: new T.Vector3(-5, 9, 7).normalize() },
    },
  }) as MatrixPrismMaterial;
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
