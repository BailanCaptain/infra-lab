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
// Quantize 3D tiled material surfaces onto a crisp 16-bit 2x2 coarse pixel grid
// (~19 texels/m) with deepened mortar/grain contrast so rocks, stone steps and
// cedar planks read as tactile Octopath-style pixel art rather than soft photos.
function pixelizeTile(g: CanvasRenderingContext2D) {
  const { width: w, height: h } = g.canvas;
  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  const block = w >= 128 && h >= 128 ? 2 : 1;
  const quant = (v: number) => {
    // Deepen crevices slightly while keeping sunlit highlights crisp (14-step palette).
    const n = v / 255;
    const curved = Math.max(
      0,
      Math.min(1, n < 0.5 ? 0.5 * (n * 2) ** 1.22 : 1 - 0.5 * ((1 - n) * 2) ** 1.08),
    );
    return Math.round(curved * 13) * (255 / 13);
  };
  for (let by = 0; by < h; by += block) {
    for (let bx = 0; bx < w; bx += block) {
      let r = 0,
        gr = 0,
        b = 0,
        a = 0,
        cnt = 0;
      for (let dy = 0; dy < block && by + dy < h; dy++) {
        for (let dx = 0; dx < block && bx + dx < w; dx++) {
          const i = 4 * (bx + dx + (by + dy) * w);
          r += d[i]!;
          gr += d[i + 1]!;
          b += d[i + 2]!;
          a += d[i + 3]!;
          cnt++;
        }
      }
      const qr = quant(r / cnt);
      const qg = quant(gr / cnt);
      const qb = quant(b / cnt);
      const qa = Math.round(a / cnt);
      for (let dy = 0; dy < block && by + dy < h; dy++) {
        for (let dx = 0; dx < block && bx + dx < w; dx++) {
          const i = 4 * (bx + dx + (by + dy) * w);
          d[i] = qr;
          d[i + 1] = qg;
          d[i + 2] = qb;
          d[i + 3] = qa;
        }
      }
    }
  }
  g.putImageData(img, 0, 0);
}
export function sample(source: ArtSource, id: Leaves | Finish) {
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
  if (wrap) pixelizeTile(g);
  return g;
}

// Differentiate continuous coordinates, before floor or hardware wrap. A
// texel centre maps exactly to itself. Only its edge spans one screen pixel.
export const aaTexel = `
vec2 edgeWeight(vec2 p){
 vec2 f=fract(p);
 vec2 fw=clamp(fwidth(p),vec2(1e-4),vec2(1.));
 return clamp((f-.5)/fw+.5,0.,1.);
}
vec2 snappedUv(vec2 grid,vec2 texSize){
 vec2 p=grid-.5;
 return (floor(p)+edgeWeight(p)+.5)/texSize;
}
vec4 tileAt(sampler2D imageMap,vec2 grid){
 return texture2D(imageMap,snappedUv(grid,vec2(textureSize(imageMap,0))));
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
 return mix(mix(texelFetch(sheet,lo,0),texelFetch(sheet,ivec2(hi.x,lo.y),0),w.x),
            mix(texelFetch(sheet,ivec2(lo.x,hi.y),0),texelFetch(sheet,hi,0),w.x),w.y);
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
function relief(g: CanvasRenderingContext2D) {
  const { width: w, height: h } = g.canvas;
  const p = g.getImageData(0, 0, w, h).data,
    lum = new Float32Array(w * h);
  for (let i = 0; i < lum.length; i++) lum[i] = (p[4 * i]! + p[4 * i + 1]! * 2 + p[4 * i + 2]!) / 1020;
  const step = w >= 128 && h >= 128 ? 2 : 1;
  const at = (x: number, y: number) => lum[((x + w) % w) + ((y + h) % h) * w]!;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (x + w * y),
        a = at(x - step, y) - at(x + step, y),
        b = at(x, y + step) - at(x, y - step);
      const n = 1 / Math.hypot(a, b, 0.36);
      p[i] = 127.5 * (1 + a * n);
      p[i + 1] = 127.5 * (1 + b * n);
      p[i + 2] = 127.5 * (1 + 0.36 * n);
      const local = 0.25 * (at(x + step, y) + at(x - step, y) + at(x, y + step) + at(x, y - step));
      p[i + 3] = 17 * Math.round(15 * Math.max(0.18, Math.min(1, 0.94 + 1.95 * (at(x, y) - local))));
    }
  const map = new T.DataTexture(new Uint8Array(p.buffer), w, h);
  map.flipY = true;
  return map;
}
export function palette(art: ArtSource) {
  const cache = new Map<string, T.Texture>();
  function get(id: Leaves | Finish, normal = false) {
    const key = id + (normal ? "-relief" : "");
    let tex = cache.get(key);
    if (!tex) {
      const g = sample(art, id);
      tex = normal ? relief(g) : new T.CanvasTexture(g.canvas);
      if (!normal) tex.colorSpace = T.SRGBColorSpace;
      if (patches[id].wrap) tex.wrapS = tex.wrapT = T.RepeatWrapping;
      pixelFilter(tex);
      cache.set(key, tex);
    }
    return tex;
  }
  return {
    get,
    dispose() {
      for (const t of cache.values()) {
        t.dispose();
        if (t.image instanceof HTMLCanvasElement) t.image.width = 0;
      }
      cache.clear();
    },
  };
}
