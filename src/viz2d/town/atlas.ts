import * as T from "three";
import { type Finish, foliage, ground, type Leaves, surfaces, TEXELS_PER_METRE, tech } from "./texels";

export type ArtSource = {
  surfaces: HTMLImageElement;
  foliage: HTMLImageElement;
  ground: HTMLImageElement;
  companions: HTMLImageElement;
  tech: HTMLImageElement;
  workshops: HTMLImageElement;
  villageProps?: HTMLImageElement;
};
export function surface(width: number, height = width) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c.getContext("2d")!;
}
const patches = { ...surfaces.frames, ...ground.frames, ...tech.frames, ...foliage.frames };
// Precomputed 14-step tone-curve LUTs for 1x1 and 2x2 pixelized tiles
// (eliminates millions of per-pixel floating-point powers on first load).
const QUANT_LUT = new Uint8Array(256);
const QUANT_SUM4_LUT = new Uint8Array(1021);
{
  const clamp = new Uint8ClampedArray(1);
  const evalQuant = (v: number) => {
    const n = v / 255;
    const curved = Math.max(
      0,
      Math.min(1, n < 0.5 ? 0.5 * (n * 2) ** 1.22 : 1 - 0.5 * ((1 - n) * 2) ** 1.08),
    );
    clamp[0] = Math.round(curved * 13) * (255 / 13);
    return clamp[0]!;
  };
  for (let i = 0; i < 256; i++) QUANT_LUT[i] = evalQuant(i);
  for (let s = 0; s <= 1020; s++) QUANT_SUM4_LUT[s] = evalQuant(s * 0.25);
}
// Quantize 3D tiled material surfaces onto a crisp 16-bit 2x2 coarse pixel grid
// (~19 texels/m) with deepened mortar/grain contrast so rocks, stone steps and
// cedar planks read as tactile Octopath-style pixel art rather than soft photos.
function pixelizeData(d: Uint8ClampedArray, w: number, h: number) {
  const block = w >= 128 && h >= 128 ? 2 : 1;
  if (block === 1) {
    for (let i = 0; i < d.length; i += 4) {
      d[i] = QUANT_LUT[d[i]!]!;
      d[i + 1] = QUANT_LUT[d[i + 1]!]!;
      d[i + 2] = QUANT_LUT[d[i + 2]!]!;
    }
    return;
  }
  const rowStride = w * 4;
  const evenW = w & ~1;
  const evenH = h & ~1;
  for (let by = 0; by < evenH; by += 2) {
    const row0 = by * rowStride;
    const row1 = row0 + rowStride;
    for (let bx = 0; bx < evenW; bx += 2) {
      const i0 = row0 + bx * 4;
      const i1 = i0 + 4;
      const i2 = row1 + bx * 4;
      const i3 = i2 + 4;
      const qr = QUANT_SUM4_LUT[d[i0]! + d[i1]! + d[i2]! + d[i3]!]!;
      const qg = QUANT_SUM4_LUT[d[i0 + 1]! + d[i1 + 1]! + d[i2 + 1]! + d[i3 + 1]!]!;
      const qb = QUANT_SUM4_LUT[d[i0 + 2]! + d[i1 + 2]! + d[i2 + 2]! + d[i3 + 2]!]!;
      const qa = (d[i0 + 3]! + d[i1 + 3]! + d[i2 + 3]! + d[i3 + 3]! + 2) >> 2;
      d[i0] = d[i1] = d[i2] = d[i3] = qr;
      d[i0 + 1] = d[i1 + 1] = d[i2 + 1] = d[i3 + 1] = qg;
      d[i0 + 2] = d[i1 + 2] = d[i2 + 2] = d[i3 + 2] = qb;
      d[i0 + 3] = d[i1 + 3] = d[i2 + 3] = d[i3 + 3] = qa;
    }
    if (evenW < w) {
      const i0 = row0 + evenW * 4;
      const i2 = row1 + evenW * 4;
      const qr = QUANT_LUT[(d[i0]! + d[i2]! + 1) >> 1]!;
      const qg = QUANT_LUT[(d[i0 + 1]! + d[i2 + 1]! + 1) >> 1]!;
      const qb = QUANT_LUT[(d[i0 + 2]! + d[i2 + 2]! + 1) >> 1]!;
      const qa = (d[i0 + 3]! + d[i2 + 3]! + 1) >> 1;
      d[i0] = d[i2] = qr;
      d[i0 + 1] = d[i2 + 1] = qg;
      d[i0 + 2] = d[i2 + 2] = qb;
      d[i0 + 3] = d[i2 + 3] = qa;
    }
  }
  if (evenH < h) {
    const row0 = evenH * rowStride;
    for (let bx = 0; bx < w; bx += 2) {
      const i0 = row0 + bx * 4;
      if (bx + 1 < w) {
        const i1 = i0 + 4;
        const qr = QUANT_LUT[(d[i0]! + d[i1]! + 1) >> 1]!;
        const qg = QUANT_LUT[(d[i0 + 1]! + d[i1 + 1]! + 1) >> 1]!;
        const qb = QUANT_LUT[(d[i0 + 2]! + d[i1 + 2]! + 1) >> 1]!;
        const qa = (d[i0 + 3]! + d[i1 + 3]! + 1) >> 1;
        d[i0] = d[i1] = qr;
        d[i0 + 1] = d[i1 + 1] = qg;
        d[i0 + 2] = d[i1 + 2] = qb;
        d[i0 + 3] = d[i1 + 3] = qa;
      } else {
        d[i0] = QUANT_LUT[d[i0]!]!;
        d[i0 + 1] = QUANT_LUT[d[i0 + 1]!]!;
        d[i0 + 2] = QUANT_LUT[d[i0 + 2]!]!;
      }
    }
  }
}
function sampleTile(source: ArtSource, id: Leaves | Finish) {
  const {
    rect: [x, y, w, h],
    wrap,
  } = patches[id];
  const sheet =
    id in foliage.frames
      ? source.foliage
      : id in tech.frames
        ? source.tech
        : id in ground.frames
          ? source.ground
          : source.surfaces;
  const g = surface(w, h);
  // Isolate the tile at 1:1 before enabling hardware repeat. No adjacent
  // material can participate in a seam sample, including the relief pass.
  g.drawImage(sheet, x, y, w, h, 0, 0, w, h);
  let pixels: Uint8ClampedArray | null = null;
  if (wrap) {
    const img = g.getImageData(0, 0, w, h);
    pixelizeData(img.data, w, h);
    g.putImageData(img, 0, 0);
    pixels = img.data;
  }
  return { g, pixels };
}
export function sample(source: ArtSource, id: Leaves | Finish) {
  return sampleTile(source, id).g;
}

// Differentiate continuous coordinates, before floor or hardware wrap. A
// texel centre maps exactly to itself. Only its edge spans one screen pixel.
export const aaTexel = `
vec2 edgeWeight(vec2 p){
 vec2 f=fract(p);
 vec2 fw=clamp(fwidth(p),vec2(1e-4),vec2(1.));
 return clamp((f-.5)/fw+.5,0.,1.);
}
vec2 snappedUv(sampler2D imageMap,vec2 grid){
 vec2 p=grid-.5;
 return (floor(p)+edgeWeight(p)+.5)/vec2(textureSize(imageMap,0));
}
vec4 tileAt(sampler2D imageMap,vec2 grid){
 return texture2D(imageMap,snappedUv(imageMap,grid));
}
vec4 spriteSample(sampler2D imageMap,vec2 p,vec2 size,vec2 footprint){
 // Tight 16-bit pixel edge reconstruction for crisp Octopath HD-2D sprites.
 vec2 band=footprint*mix(vec2(.30),vec2(.62),smoothstep(vec2(.55),vec2(.88),footprint));
 vec2 edge=clamp((fract(p)-.5)/band+.5,0.,1.);
 return texture2D(imageMap,(floor(p)+edge+.5)/size);
}
vec4 spriteAt(sampler2D imageMap,vec2 uv){
 vec2 size=vec2(textureSize(imageMap,0)), p=uv*size-.5;
 return spriteSample(imageMap,p,size,clamp(fwidth(p),vec2(1e-4),vec2(1.)));
}
vec4 cutout(vec4 c){
 return vec4(c.rgb/max(c.a,.001),c.a);
}
`;
// Cards vary from a fallen petal to a full crown. Reconstruct just the four
// neighbouring logical samples from the palette, independently of atlas size.
// Both shadow and colour shaders call this with the same instance dimensions.
export const leafGridVertex = `
 leafGrid=max(vec2(1.),round(vec2(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz))*${TEXELS_PER_METRE}.));
`;
export const leafSampling = `
varying vec2 leafGrid;
vec4 leafAt(sampler2D sheet,vec2 uv){
 vec2 p=uv*leafGrid-.5;
 vec2 w=edgeWeight(p);
 ivec2 size=textureSize(sheet,0);
 vec2 scale=vec2(size)/leafGrid;
 ivec2 lo=clamp(ivec2((floor(p)+.5)*scale),ivec2(0),size-1);
 ivec2 hi=clamp(ivec2((floor(p)+1.5)*scale),ivec2(0),size-1);
 // Only exact endpoints discard a row or column. Keep the original
 // horizontal-then-vertical interpolation throughout the filter band.
 // Some drivers lower mix(a,b,w) to a+(b-a)*w. At w=1 this can
 // lose bits of b. Probe that lowering with the actual weights and
 // keep both samples if it would change the four-fetch reference.
 bvec2 exactHigh=equal(mix(vec2(.75),vec2(.1),w),vec2(.1));
 bool singleRow=w.y==0.||w.y==1.&&(exactHigh.y||lo.y==hi.y);
 int y=w.y==0.?lo.y:hi.y;
 vec4 color=vec4(0.);
 if(w.x==0.||w.x==1.&&(exactHigh.x||lo.x==hi.x)){
  int x=w.x==0.?lo.x:hi.x;
  if(singleRow)color=texelFetch(sheet,ivec2(x,y),0);
  else color=mix(texelFetch(sheet,ivec2(x,lo.y),0),texelFetch(sheet,ivec2(x,hi.y),0),w.y);
 }else if(singleRow){
  color=mix(texelFetch(sheet,ivec2(lo.x,y),0),texelFetch(sheet,ivec2(hi.x,y),0),w.x);
 }else{
  color=mix(mix(texelFetch(sheet,lo,0),texelFetch(sheet,ivec2(hi.x,lo.y),0),w.x),
            mix(texelFetch(sheet,ivec2(lo.x,hi.y),0),texelFetch(sheet,hi,0),w.x),w.y);
 }
 return color;
}
`;
export function spriteShader(fragment: string) {
  return aaTexel + fragment.replace("#include <map_fragment>", "diffuseColor*=cutout(spriteAt(map,vMapUv));");
}
// Sample the same authored step for the lit pass and its cutout shadow.
// Stance = horizontal offset, atlas origin (centre, bottom), signed hip row.
// Ankle = selected half of the cel, projected seam, heel inset, half width.
// The body and each boot sit at their own world positions. Only the shin
// between two joints is reprojected, never the shoe, geometry or depth.
export function residentShader(s: { vertexShader: string; fragmentShader: string }) {
  s.vertexShader = `
    attribute vec4 stance;
    attribute vec4 ankle;
    varying vec4 leg;
    varying vec4 boot;
  ${s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nleg=stance;boot=ankle;")}`;
  s.fragmentShader =
    aaTexel +
    `
varying vec4 leg;
varying vec4 boot;
vec4 residentAt(sampler2D sheet,vec2 uv){
 vec2 size=vec2(textureSize(sheet,0)), p=uv*size-.5;
 vec2 footprint=clamp(fwidth(p),vec2(1e-4),vec2(1.));
 vec2 local=p+.5-leg.yz;
 float hip=abs(leg.w), coverage=1.;
 if(hip>0.){
   if(boot.y==0.) coverage=step(hip,local.y);
   else {
     float cuff=min(leg.w<0.?7.:boot.x==0.?12.:13.,boot.y-2.);
     float along=clamp((local.y-cuff)/(boot.y-cuff),0.,1.);
     p+=vec2(leg.x*along,mix(boot.z,hip-boot.y,along));
     float x=p.x+.5-leg.y;
     coverage=local.y<boot.y && abs(x)<boot.w && boot.x*x>=0.?1.:0.;
   }
 }
 return spriteSample(sheet,p,size,footprint)*coverage;
}
` +
    s.fragmentShader.replace("#include <map_fragment>", "diffuseColor*=cutout(residentAt(map,vMapUv));");
}
export function pixelFilter(tex: T.Texture) {
  tex.generateMipmaps = false;
  tex.minFilter = tex.magFilter = T.LinearFilter;
  tex.needsUpdate = true;
}

// Differentiate the quantized grid on a torus, including non-square and
// non-power-of-two materials. Alpha stores the stepped cavity response.
export function reliefFromPixels(src: Uint8ClampedArray, w: number, h: number) {
  const lum = new Float32Array(w * h);
  for (let i = 0; i < lum.length; i++) lum[i] = (src[4 * i]! + src[4 * i + 1]! * 2 + src[4 * i + 2]!) / 1020;
  const step = w >= 128 && h >= 128 ? 2 : 1;
  const at = (x: number, y: number) => lum[((x + w) % w) + ((y + h) % h) * w]!;
  // Write via Uint8ClampedArray so float-to-byte clamping/rounding matches ImageData.data bit-for-bit.
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (x + w * y),
        a = at(x - step, y) - at(x + step, y),
        b = at(x, y + step) - at(x, y - step);
      const n = 1 / Math.hypot(a, b, 0.36);
      out[i] = 127.5 * (1 + a * n);
      out[i + 1] = 127.5 * (1 + b * n);
      out[i + 2] = 127.5 * (1 + 0.36 * n);
      const local = 0.25 * (at(x + step, y) + at(x - step, y) + at(x, y + step) + at(x, y - step));
      out[i + 3] = 17 * Math.round(15 * Math.max(0.18, Math.min(1, 0.94 + 1.95 * (at(x, y) - local))));
    }
  const map = new T.DataTexture(new Uint8Array(out.buffer), w, h);
  map.flipY = true;
  return map;
}
export function palette(art: ArtSource) {
  const cache = new Map<string, T.Texture>();
  const sampled = new Map<
    Leaves | Finish,
    { g: CanvasRenderingContext2D; pixels: Uint8ClampedArray | null }
  >();
  function getSample(id: Leaves | Finish) {
    let entry = sampled.get(id);
    if (!entry) {
      entry = sampleTile(art, id);
      sampled.set(id, entry);
    }
    return entry;
  }
  const owned = new Set<T.Texture>();
  function get(id: Leaves | Finish, normal = false) {
    const key = id + (normal ? "-relief" : "");
    let tex = cache.get(key);
    if (!tex) {
      const entry = getSample(id);
      if (normal) {
        const { width: w, height: h } = entry.g.canvas;
        const pixels = entry.pixels ?? entry.g.getImageData(0, 0, w, h).data;
        tex = reliefFromPixels(pixels, w, h);
        // Relief texture is cached; release temporary CPU pixel array once consumed.
        entry.pixels = null;
      } else {
        tex = new T.CanvasTexture(entry.g.canvas);
        tex.colorSpace = T.SRGBColorSpace;
      }
      if (patches[id].wrap) tex.wrapS = tex.wrapT = T.RepeatWrapping;
      pixelFilter(tex);
      cache.set(key, tex);
      owned.add(tex);
    }
    return tex;
  }
  return {
    get,
    owns(tex: T.Texture) {
      return owned.has(tex);
    },
    dispose() {
      for (const t of cache.values()) {
        t.dispose();
        if (typeof HTMLCanvasElement !== "undefined" && t.image instanceof HTMLCanvasElement) {
          t.image.width = 0;
        }
      }
      cache.clear();
      owned.clear();
      for (const entry of sampled.values()) {
        entry.g.canvas.width = 0;
        entry.pixels = null;
      }
      sampled.clear();
    },
  };
}
