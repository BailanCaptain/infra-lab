import * as T from "three";
import { cos, sin } from "../../sim/town/world";
import { field, type Sun } from "./lighting";
import { TEXELS_PER_METRE } from "./texels";

export const FLOW_X = 160,
  FLOW_Z = 120;
const MIN_PIXELS = 1.6;
const MAX_WIDTH = 48;

// Both passes and the inline path use the same phase, wave and caustic expressions.
export const waterField = `
${field}
uniform sampler2D flow;
uniform ivec2 gridOrigin;
vec2 flowUV(vec2 point){return point/vec2(${FLOW_X}.,${FLOW_Z}.)+.5;}
float wave(vec2 p){
 return sin(p.x*9.+sin(p.y*7.9+t*.5)+t*1.83)+.55*sin(19.*p.y+.77*cos(9.*p.x-t)+t*3.);
}
// Cross-fade two bounded advected coordinates. An unbounded t * flow
// eventually shears every corner of a bend into longitudinal streaks.
vec2 swells(vec2 p){
 return vec2(wave(p)+.43*wave(p.yx*2.07),wave(p.yx-1.2))*.486;
}
vec2 driftWaves(vec2 p,vec2 direction,vec2 phases,float blend){
 return mix(swells(p+direction*phases.x),swells(p+direction*phases.y),blend);
}
void wavePhase(out vec2 phases,out float blend){
 phases=fract(vec2(.5,0.)+t*.125);
 blend=smoothstep(0.,.5,abs(phases.x-.5));
 phases=(phases-.5)*1.04;
}
vec3 cellWaves(vec2 cell,vec2 drift,vec2 phases,float blend,vec2 a){
 vec2 n=driftWaves(cell,drift,phases,blend);
 float caustic=fourSteps(lattice(a*.926)+.44*lattice(a*1.29+9.));
 return vec3(n,caustic);
}`;

const gridShader = `
${waterField}
uniform sampler2D waterMask;
uniform vec2 maskOrigin;
void main(){
 ivec2 index=gridOrigin+ivec2(gl_FragCoord.xy);
 vec2 cell=(vec2(index)+.5)/${TEXELS_PER_METRE}.;
 vec2 uv=(cell*2.-maskOrigin)/vec2(textureSize(waterMask,0));
 if(textureLod(waterMask,uv,0.).r==0.){
   gl_FragColor=vec4(0.);
   return;
 }
 vec2 phases;
 float blend;
 wavePhase(phases,blend);
 vec2 drift=textureLod(flow,flowUV(cell),0.).rg*2.-1.;
 vec2 a=cell+drift*.21*sin(.59*t);
 gl_FragColor=vec4(cellWaves(cell,drift,phases,blend,a),1.);
}`;

// Skip dry land in the prepass. Cover every static XZ triangle by half-metre bins,
// expanded to include cells whose centre lies just outside the water geometry.
function waterCoverage(surfaces: T.BufferGeometry[]) {
  const box = new T.Box3();
  for (const surface of surfaces) {
    surface.computeBoundingBox();
    box.union(surface.boundingBox!);
  }
  const x = Math.floor(box.min.x * 2) - 1,
    z = Math.floor(box.min.z * 2) - 1;
  const width = Math.ceil(box.max.x * 2) - x + 1,
    height = Math.ceil(box.max.z * 2) - z + 1;
  const mask = new Uint8Array(width * height);
  const guard = 1 / TEXELS_PER_METRE;
  for (const surface of surfaces) {
    const p = surface.getAttribute("position");
    const index = surface.index;
    for (let i = 0; i < (index?.count ?? p.count); i += 3) {
      const a = index ? index.getX(i) : i;
      const b = index ? index.getX(i + 1) : i + 1;
      const c = index ? index.getX(i + 2) : i + 2;
      const left = Math.floor((Math.min(p.getX(a), p.getX(b), p.getX(c)) - guard) * 2) - x;
      const right = Math.floor((Math.max(p.getX(a), p.getX(b), p.getX(c)) + guard) * 2) - x;
      const north = Math.floor((Math.min(p.getZ(a), p.getZ(b), p.getZ(c)) - guard) * 2) - z;
      const south = Math.floor((Math.max(p.getZ(a), p.getZ(b), p.getZ(c)) + guard) * 2) - z;
      for (let j = north; j <= south; j++) mask.fill(255, j * width + left, j * width + right + 1);
    }
  }
  const texture = new T.DataTexture(mask, width, height, T.RedFormat);
  texture.needsUpdate = true;
  return { texture, origin: new T.Vector2(x, z), box };
}

export function waterGrid(
  env: Sun,
  flow: T.DataTexture,
  dims: T.Vector2,
  surfaces: T.BufferGeometry[],
  floatTargets: boolean,
) {
  const mask = floatTargets ? waterCoverage(surfaces) : null;
  const target = new T.WebGLRenderTarget(1, 1, {
    depthBuffer: false,
    type: T.FloatType,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
  });
  const gridOrigin = { value: new T.Vector2() };
  const useGrid = { value: false };
  const grid = new T.ShaderMaterial({
    vertexShader: "void main(){gl_Position=vec4(position.xy,0.,1.);}",
    fragmentShader: gridShader,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      t: env.t,
      flow: { value: flow },
      gridOrigin,
      waterMask: { value: mask?.texture },
      maskOrigin: { value: mask?.origin },
    },
  });
  // A point at water height y projects y*cot(incline) farther south. Include
  // the full vertex displacement of the moving surface at both extremes.
  const first = ((mask?.box.min.y ?? 0) - 0.009) * (cos / sin);
  const last = ((mask?.box.max.y ?? 0) + 0.009) * (cos / sin);
  const rise = last - first;
  function reserve(maxTextureSize: number, requiredWidth = 0, requiredHeight = 0) {
    // Maximum footprint at the zoom threshold. Leave a few cells for snapped
    // edges and odd-sized panels, then vary only the viewport while zooming.
    const scale = Math.sqrt(sin / MIN_PIXELS);
    const span = Math.min(MAX_WIDTH * TEXELS_PER_METRE, dims.x * scale);
    const width = Math.ceil(span) + 6;
    const height = Math.ceil((span * dims.y) / (dims.x * sin) + rise * TEXELS_PER_METRE) + 6;
    target.setSize(
      Math.min(Math.max(width, requiredWidth), maxTextureSize),
      Math.min(Math.max(height, requiredHeight), maxTextureSize),
    );
    return target;
  }
  return {
    grid,
    reserve,
    uniforms: { gridOrigin, useGrid, waveGrid: { value: floatTargets ? target.texture : null } },
    prepare(
      x: number,
      z: number,
      w: number,
      h: number,
      pass: (rt: T.WebGLRenderTarget, material: T.ShaderMaterial) => void,
      maxTextureSize: number,
    ) {
      useGrid.value = false;
      const pixels = (dims.x * dims.y * sin) / (w * h * TEXELS_PER_METRE ** 2);
      if (!floatTargets || w > MAX_WIDTH || pixels <= MIN_PIXELS) return;
      const width = Math.ceil(w * TEXELS_PER_METRE) + 3;
      const height = Math.ceil((h / sin + rise) * TEXELS_PER_METRE) + 3;
      if (width > maxTextureSize || height > maxTextureSize) return;
      if (width > target.width || height > target.height) reserve(maxTextureSize, width, height);
      gridOrigin.value.set(
        Math.floor((x - w / 2) * TEXELS_PER_METRE) - 1,
        Math.floor((z - h / (2 * sin) + first) * TEXELS_PER_METRE) - 1,
      );
      target.viewport.set(0, 0, width, height);
      pass(target, grid);
      useGrid.value = true;
    },
    dispose() {
      grid.dispose();
      target.dispose();
      mask?.texture.dispose();
    },
  };
}
