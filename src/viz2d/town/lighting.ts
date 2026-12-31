import * as T from "three";
import { trails } from "../../sim/town/trails";
import { footbridge } from "../../sim/town/world";
import { aaTexel, leafGridVertex, leafSampling, type palette, residentShader } from "./atlas";
import { batchedLamps, lampUniforms } from "./lanterns";
import { orderedSplat } from "./terrain";
import { type Finish, type Leaves, TEXELS_PER_METRE } from "./texels";

// One comparison per unique texel, before the original five interpolations.
// Keep every swizzle literal: indexing a matrix by a varying pixel coordinate
// spills to scratch memory on some D3D11 drivers.
function depthWindow(width: 3 | 4) {
  const indices = Array.from({ length: width }, (_, i) => i);
  return indices
    .map((y) => {
      const row = indices.map((x) => `texelFetchOffset(depths,base,0,ivec2(${x},${y})).r`);
      return `vec${width} r${y}=clamp((vec${width}(${row.join(",")})-(p.z+bias))*77800.+.5,0.,1.);`;
    })
    .join("\n");
}

// A screen-rotated kernel sparkles when the camera pans. Keep the same five
// disk taps fixed in light space. Compare raw depths over a 1 mm interval
// (77.8 m shadow frustum) so an interpolation ULP cannot flip an entire tap.
export const steadyPCF = `#include <shadowmap_pars_fragment>
#if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_BASIC) && !defined(getShadow)
float shadowTap(vec4 lit,vec2 xy){
 vec2 uv=fract(xy);
 return mix(mix(lit.x,lit.y,uv.x),mix(lit.z,lit.w,uv.x),uv.y);
}
vec4 windowTap(vec3 a,vec3 b,vec3 c,ivec2 k){
 vec3 top=k.y==0?a:b, bottom=k.y==0?b:c;
 return k.x==0?vec4(top.xy,bottom.xy):vec4(top.yz,bottom.yz);
}
float townShadow(sampler2D depths, vec2 size, float intensity, float bias, float radius, vec4 coord){
 vec3 p=coord.xyz/coord.w;
 if(any(lessThan(p,vec3(0.))) || any(greaterThan(p,vec3(1.))))return 1.;
 vec2 taps[5];
 #pragma unroll_loop_start
 for(int i=0;i<5;i++){
  {
   float angle=float(UNROLLED_LOOP_INDEX)*2.39996323;
   vec2 offset=sqrt((float(UNROLLED_LOOP_INDEX)+.5)/5.)*vec2(cos(angle),sin(angle));
   taps[i]=p.xy*size-.5+radius*offset;
  }
 }
 #pragma unroll_loop_end
 float light=0.;
 if(radius<=1.48){
  ivec2 a=ivec2(floor(taps[0])), b=ivec2(floor(taps[1])), c=ivec2(floor(taps[2]));
  ivec2 d=ivec2(floor(taps[3])), e=ivec2(floor(taps[4]));
  // Tap 4 is leftmost, 2 is lowest and 3 reaches both maxima. Check
  // the far bilinear corner too: radius alone is insufficient near a seam.
  ivec2 base=ivec2(e.x,c.y);
  if(radius<=.72 && all(lessThanEqual(d-base,ivec2(1))) &&
     all(greaterThanEqual(base,ivec2(0))) && all(lessThanEqual(base+3,ivec2(size)))){
   ${depthWindow(3)}
   if(all(equal(min(min(r0,r1),r2),vec3(1.))))return 1.;
   if(all(equal(max(max(r0,r1),r2),vec3(0.))))return mix(1.,0.,intensity);
   light+=shadowTap(windowTap(r0,r1,r2,a-base),taps[0]);
   light+=shadowTap(windowTap(r0,r1,r2,b-base),taps[1]);
   light+=shadowTap(windowTap(r0,r1,r2,c-base),taps[2]);
   light+=shadowTap(windowTap(r0,r1,r2,d-base),taps[3]);
   light+=shadowTap(windowTap(r0,r1,r2,e-base),taps[4]);
   return mix(1.,light*.2,intensity);
  }
  // Align each tap to a fixed 3x3 subwindow. Up to radius 1.48 the
  // X gaps (1-4,3-2) and Y gaps (4-2,3-0) are all < 1 texel.
  base=min(base,ivec2(c.x,a.y)-1);
  if(all(lessThanEqual(d-base,ivec2(2))) &&
     all(greaterThanEqual(base,ivec2(0))) && all(lessThanEqual(base+4,ivec2(size)))){
   ${depthWindow(4)}
   if(all(equal(min(min(r0,r1),min(r2,r3)),vec4(1.))))return 1.;
   if(all(equal(max(max(r0,r1),max(r2,r3)),vec4(0.))))return mix(1.,0.,intensity);
   light+=shadowTap(windowTap(r1.yzw,r2.yzw,r3.yzw,a-base-1),taps[0]);
   light+=shadowTap(windowTap(r1.xyz,r2.xyz,r3.xyz,b-base-ivec2(0,1)),taps[1]);
   light+=shadowTap(windowTap(r0.yzw,r1.yzw,r2.yzw,c-base-ivec2(1,0)),taps[2]);
   light+=shadowTap(windowTap(r1.yzw,r2.yzw,r3.yzw,d-base-1),taps[3]);
   light+=shadowTap(windowTap(r0.xyz,r1.xyz,r2.xyz,e-base),taps[4]);
   return mix(1.,light*.2,intensity);
  }
 }
 #pragma unroll_loop_start
 for(int i=0;i<5;i++){
  {
   vec2 xy=taps[i];
   ivec2 lo=ivec2(floor(xy));
   vec4 z=vec4(texelFetch(depths,lo,0).r,texelFetchOffset(depths,lo,0,ivec2(1,0)).r,
               texelFetchOffset(depths,lo,0,ivec2(0,1)).r,texelFetchOffset(depths,lo,0,ivec2(1,1)).r);
   vec4 lit=clamp((z-(p.z+bias))*77800.+.5,0.,1.);
   light+=shadowTap(lit,xy);
  }
 }
 #pragma unroll_loop_end
 return mix(1.,light*.2,intensity);
}
// Lambert's lights_fragment_begin sets geometryNormal after normal mapping.
#define getShadow(depths,size,intensity,bias,radius,coord) (dot(geometryNormal,directLight.direction)<=0. ? 1. : townShadow(depths,size,intensity,bias,radius,coord))
#endif
`;
// Apply the whole-pixel pan after rounding in world space. A different
// subpixel rounding of one vertex can flip a leaf's alpha test or expose a
// crystal's core through its shell. Preserve the normal depth projection.
const projectSurface = `${T.ShaderChunk.project_vertex}
 vec3 surface=(modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;
 lampPoint=surface;
 vec2 projected=(mat3(viewMatrix)*surface).xy*townGrid.xy+townGrid.zw;
 gl_Position.xy=(round(projected*256.)/256.+townOrigin.xy)*townOrigin.zw;
`;
export function stabilizePaint(material: T.MeshLambertMaterial, env: Sun, lamps: T.DataTexture) {
  const lampEnabled = { value: 1 };
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `town-pcf-${key}`;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    // The exposed crystal invokes the core's compile hook first.
    if (!shader.vertexShader.includes("#include <project_vertex>")) return;
    shader.uniforms.townGrid = env.townGrid;
    shader.uniforms.townOrigin = env.townOrigin;
    shader.vertexShader =
      "varying vec3 lampPoint;uniform vec4 townGrid,townOrigin;\n" +
      shader.vertexShader.replace("#include <project_vertex>", projectSurface);
    shader.uniforms.townLamps = { value: lamps };
    shader.uniforms.lampEnabled = lampEnabled;
    shader.uniforms.lampTime = env.t;
    shader.uniforms.lampNight = env.dusk;
    shader.fragmentShader =
      lampUniforms +
      "uniform float lampEnabled;\n" +
      shader.fragmentShader
        .replace("#include <shadowmap_pars_fragment>", steadyPCF)
        .replace("#include <lights_fragment_begin>", batchedLamps);
  };
  return lampEnabled;
}

// View-space macro normal packed into the opaque pass' alpha channel.
export const faceNormal = `vec3 unpackFace(float tag){
 float bits=floor(tag*255.+.5)-1.;
 vec2 xy=(vec2(mod(bits,15.),floor(bits/15.))-7.)/7.;
 return vec3(xy,sqrt(max(0.,1.-dot(xy,xy))));
}`;
export const labColor = `
vec3 toLab(vec3 rgb){
 vec3 c=pow(max(vec3(0.),mat3(.41222147,.2119035,.08830246,.53633254,.68069955,.28171884,.05144599,.10739696,.6299787)*rgb),vec3(.333333));
 vec3 lab=mat3(.21045426,1.9779985,.02590404,.7936178,-2.4285922,.78277177,-.00407205,.4505937,-.80867577)*c;
 return lab;
}
vec3 fromLab(vec3 lab){
 vec3 lms=mat3(1.,1.,1.,.39633778,-.105561346,-.08948418,.21580376,-.06385417,-1.29148555)*lab;
 return mat3(4.07674166,-1.268438,.00419609,-3.3077116,2.6097574,-.70341861,.2309699,-.34131938,1.7076147)*(lms*lms*lms);
}`;
const cellCentre = `
vec2 cellCentre(vec2 p){return (floor(p*${TEXELS_PER_METRE}.)+.5)/${TEXELS_PER_METRE}.;}
`;
export const waterSteps = `${cellCentre}
float fourSteps(float x){return floor(clamp(x,0.,1.)*3.+.5)/3.;}
`;
const crystalField = `
uniform float cells[16];
vec3 cellColor(int id){
 bool amber=id==1||id==3||id==4||id==6||id==8||id==11||id==13||id==15;
 return amber?vec3(1.,.61,.125):vec3(.035,.82,1.);
}
vec3 crystalLight(vec3 pos){
 vec2 uv=(pos.xz-vec2(4.38,1.415))/.87+1.5;
 if(max(abs(uv.x-1.5),abs(uv.y-1.5))>3.2)return vec3(0.);
 ivec2 start=clamp(ivec2(floor(uv)),ivec2(0),ivec2(2));
 vec3 total=vec3(0.);
 for(int i=0;i<4;i++){
  ivec2 ij=start+ivec2(i%2,i/2);
  int id=ij.x+ij.y*4;
  vec3 delta=vec3((vec2(ij)-uv)*.87,pos.y+.51);
  float d2=dot(delta,delta);
  total+=cellColor(id)*cells[id]*(1.+.055*sin(1.8*t+float(id)))*max(0.,1.-d2/2.1)/(.16+4.8*d2);
 }
 return total;
}
`;
const latticeField = `
float lattice(vec2 p){
 vec2 q=p*8.;
 q+=vec2(.54*sin(q.y*.6+t),.42*cos(q.x*.61-.77*t));
 float a=sin(q.x+.73*sin(.48*q.y)+.5*t)+.81*cos(q.y+1.56*sin(q.x*.65-.47*t))+.56*sin(.91*q.x+.77*q.y-.53*t);
 return exp(-23.*a*a);
}`;
const fieldUniforms = "uniform float dusk, t;\n";
export const field = fieldUniforms + waterSteps + crystalField + latticeField;
// Distance to a terrace or a bank in metres. Edge noise only displaces
// material boundaries, so a path cannot change navigation or foot height.
const TRAIL_SDF_X0 = -70;
const TRAIL_SDF_Z0 = -58;
const TRAIL_SDF_SPAN_X = 140;
const TRAIL_SDF_SPAN_Z = 116;
const TRAIL_SDF_W = 350;
const TRAIL_SDF_H = 290;
const TRAIL_SDF_MAX_D = 3.0;

let cachedTrailSdfBytes: Uint8Array | null = null;
function getTrailSdfBytes(): Uint8Array {
  if (cachedTrailSdfBytes) return cachedTrailSdfBytes;
  const buf = new Uint8Array(TRAIL_SDF_W * TRAIL_SDF_H).fill(255);
  const col = (x: number) => ((x - TRAIL_SDF_X0) / TRAIL_SDF_SPAN_X) * TRAIL_SDF_W - 0.5;
  const row = (z: number) => ((z - TRAIL_SDF_Z0) / TRAIL_SDF_SPAN_Z) * TRAIL_SDF_H - 0.5;
  for (const [ax, az, bx, bz, inset] of trails) {
    // Outside this expanded segment box even the nearest point saturates.
    const reach = TRAIL_SDF_MAX_D - inset;
    if (reach <= 0) continue;
    const x0 = Math.max(0, Math.ceil(col(Math.min(ax, bx) - reach)));
    const x1 = Math.min(TRAIL_SDF_W - 1, Math.floor(col(Math.max(ax, bx) + reach)));
    const z0 = Math.max(0, Math.ceil(row(Math.min(az, bz) - reach)));
    const z1 = Math.min(TRAIL_SDF_H - 1, Math.floor(row(Math.max(az, bz) + reach)));
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = Math.max(1e-8, dx * dx + dz * dz);
    for (let iy = z0; iy <= z1; iy++) {
      const uz = TRAIL_SDF_Z0 + ((iy + 0.5) / TRAIL_SDF_H) * TRAIL_SDF_SPAN_Z - az;
      for (let ix = x0; ix <= x1; ix++) {
        const ux = TRAIL_SDF_X0 + ((ix + 0.5) / TRAIL_SDF_W) * TRAIL_SDF_SPAN_X - ax;
        const t = Math.max(0, Math.min(1, (ux * dx + uz * dz) / len2));
        const d = inset + Math.hypot(ux - dx * t, uz - dz * t);
        const i = iy * TRAIL_SDF_W + ix;
        // Quantization is monotone, so the minimum can be taken in bytes.
        buf[i] = Math.min(buf[i]!, Math.max(0, Math.round((d / TRAIL_SDF_MAX_D) * 255)));
      }
    }
  }
  cachedTrailSdfBytes = buf;
  return buf;
}

function createTrailSdfTexture(): T.DataTexture {
  const tex = new T.DataTexture(getTrailSdfBytes(), TRAIL_SDF_W, TRAIL_SDF_H, T.RedFormat);
  tex.minFilter = T.LinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.wrapS = T.ClampToEdgeWrapping;
  tex.wrapT = T.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const groundSplat = `
uniform sampler2D pathMap,pathRelief,trailSdfMap;
float boxDistance(vec2 p, vec2 c,vec2 halfSize){
 vec2 q=abs(p-c)-halfSize;
 return length(max(q,vec2(0.)))+min(max(q.x,q.y),0.);
}`;
// pixelFilter gives each colour/relief pair the same dimensions and a
// single linear level. Resolve all derivatives before testing blend weights.
const rotatedTiles = `
 vec2 baseUv=snappedUv(map,q),otherUv=snappedUv(map,other);
 vec3 baseColor=vec3(0.),altColor=vec3(0.);
 vec4 baseRelief=vec4(0.),alt=vec4(0.);
 if(mixfield!=1.){
  baseColor=textureLod(map,baseUv,0.).rgb;
  baseRelief=textureLod(normalMap,baseUv,0.);
 }
 if(mixfield>0.){
  altColor=textureLod(map,otherUv,0.).rgb;
  alt=textureLod(normalMap,otherUv,0.);
  alt.xy=vec2(1.-alt.y,alt.x);
 }
 relief=mix(baseRelief,alt,mixfield);
 vec3 blended=mix(baseColor,altColor,mixfield);
`;
const groundColor = `
 vec2 v=cellCentre(vTown.xz);
 vec2 q=vMapUv, other=vec2(q.y,-q.x)+37.;
 vec2 pathUv=snappedUv(pathMap,q),mossUv=snappedUv(mossMap,q);
 vec2 sandWeight=edgeWeight(q-.5),forestWeight=edgeWeight(q+vec2(1.,2.)-.5);
 vec2 trailUv=(v-vec2(${TRAIL_SDF_X0}.,${TRAIL_SDF_Z0}.))/vec2(${TRAIL_SDF_SPAN_X}.,${TRAIL_SDF_SPAN_Z}.);
 float d=texture2D(trailSdfMap,trailUv).r*${TRAIL_SDF_MAX_D.toFixed(1)};
 float mixfield=smoothstep(-.63,.68,sin(v.x*1.97+v.y*1.14)+sin(v.y*1.54-v.x*.54));
 vec4 relief;
 ${rotatedTiles}
 vec3 grass=blended;
 float scatter=.089*sin(v.x*6.1+v.y*3.)+.076*cos(v.y*7.9-v.x*1.23)+.93*(grass.g-.24);
 float sand=splatWeighted(1.-smoothstep(.423,1.448,d+scatter),q,sandWeight);
 float clearing=smoothstep(2.,6.5,v.x)*(1.-smoothstep(9.8,12.5,v.x));
 float forest=smoothstep(.06,2.64,max(max(abs(v.x)-20.,-v.y-4.18-1.84*clearing),v.y-14.3)+scatter*1.77)*(1.-sand*.92);
 forest=splatWeighted(forest,q+vec2(1.,2.),forestWeight);
 vec3 soil=grass*mix(vec3(.95,.92,.56),vec3(.996,1.13,1.251),dusk)+mix(vec3(.018,.014,.003),vec3(.024,.035,.018),dusk);
 if(sand>0.){
  vec3 earth=textureLod(pathMap,pathUv,0.).rgb;
  soil=mix(soil,earth*mix(vec3(1.08,.94,.72),vec3(.967,1.042,1.145),dusk),sand);
  relief=mix(relief,textureLod(pathRelief,pathUv,0.),sand);
 }
 if(forest>0.){
  soil=mix(soil,textureLod(mossMap,mossUv,0.).rgb*mix(vec3(.76,.79,.49),vec3(.716,.898,1.08),dusk),forest);
  relief=mix(relief,textureLod(mossRelief,mossUv,0.),forest);
 }
 float contact=min(boxDistance(v,vec2(4.27,1.77),vec2(4.28,4.32)),
 min(boxDistance(v,vec2(-5.54,6.73),vec2(3.66,2.65)),boxDistance(v,vec2(-2.825,-1.845),vec2(1.355,.805))));
 contact=min(contact,min(boxDistance(v,vec2(-3.68,1.56),vec2(1.06,2.175)),boxDistance(v,vec2(${footbridge.x},${footbridge.z}),vec2(${footbridge.span / 2},${footbridge.width / 2}))));
 if(v.x<1.93)contact=min(contact,abs(abs(v.y-1.55)-1.176));
 float groundAO=.48+.52*smoothstep(-.067,.316,contact);
 // Cozy 4:45 PM golden-hour canopy shade: warm dusk-plum-moss instead of muddy black.
 vec2 canopy=v+vec2(.06*sin(t*.52),.042*cos(t*.76));
 float light=sin(canopy.x*2.48+1.7*cos(canopy.y*1.5))+cos(canopy.y*3.06+sin(canopy.x*2.3))+scatter*3.;
 float shade=smoothstep(.15,2.0,light)*smoothstep(2.5,5.5,max(-v.y,abs(v.x)-6.4))*(1.-sand*.73);
 soil*=mix(vec3(1.),mix(vec3(.50,.48,.40),vec3(.394,.594,.749),dusk),shade);
 float glade=smoothstep(.66,3.65,max(-v.x-7.33,max(-v.y-2.13,abs(v.x)-9.12))+.51*scatter);
 soil*=mix(vec3(1.),mix(vec3(.58,.56,.44),vec3(.487,.636,.728),dusk),glade*(1.-sand*.68));
 diffuseColor.rgb*=soil*(.991+.078*sin(v.y*1.62+v.x*.62));
`;
const cliffColor = `
 vec3 wn=inverseTransformDirection(normalize(vNormal),viewMatrix);
 vec3 axis=pow(abs(wn),vec3(5.));
 axis/=max(.001,axis.x+axis.y+axis.z);
 vec3 grid=vTown*${TEXELS_PER_METRE}.;
 vec3 p=(floor(grid)+.5)*(.376/${TEXELS_PER_METRE}.);
 vec2 uvX=snappedUv(map,grid.zy),uvY=snappedUv(map,grid.xz),uvZ=snappedUv(map,grid.xy);
 vec2 mossUv=snappedUv(mossMap,grid.xz);
 vec2 capWeight=edgeWeight(grid.xz-.5);
 float upward=smoothstep(.51,.954,wn.y);
 vec3 moss=vec3(0.);
 if(upward>0.)moss=textureLod(mossMap,mossUv,0.).rgb;
 float patchiness=.057*sin(13.*p.z+.89*sin(6.*p.x))+.051*cos(19.*p.x+2.7*p.y);
 float cap=splatWeighted(upward*smoothstep(.0,.191,moss.g+patchiness+.112),grid.xz,capWeight);
 vec3 sx=vec3(0.),sy=vec3(0.),sz=vec3(0.);
 vec4 rx=vec4(0.),ry=vec4(0.),rz=vec4(0.),mossN=vec4(0.);
 if(axis.x>0.){
  sx=textureLod(map,uvX,0.).rgb;
  rx=textureLod(normalMap,uvX,0.);
 }
 if(axis.y>0.){
  sy=textureLod(map,uvY,0.).rgb;
  ry=textureLod(normalMap,uvY,0.);
 }
 if(axis.z>0.){
  sz=textureLod(map,uvZ,0.).rgb;
  rz=textureLod(normalMap,uvZ,0.);
 }
 if(cap>0.)mossN=textureLod(mossRelief,mossUv,0.);
 vec3 slate=axis.x*sx+axis.y*sy+axis.z*sz;
 vec4 relief=mix(axis.x*rx+axis.y*ry+axis.z*rz,mossN,cap);
 // Convert the three tangent perturbations back to their projected world axes.
 vec3 slope=axis.x*vec3(0.,rx.yx-.5)+axis.y*vec3(ry.x-.5,0.,ry.y-.5)+axis.z*vec3(rz.xy-.5,0.);
 slope=mix(slope,vec3(mossN.x-.5,0.,mossN.y-.5),cap);
 vec3 tips=mix(vec3(.19,.24,.07),vec3(.62,.66,.26),smoothstep(.003,.262,moss.g+patchiness));
 vec3 lichen=mix(tips,moss*vec3(1.75,1.58,.72),.26);
 diffuseColor.rgb*=mix(slate*mix(vec3(1.04,.95,.82),vec3(.98,1.026,1.042),dusk),lichen,cap*.946);
`;
export const wind = `
vec3 world=(modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;
float bend=uv.y*uv.y;
transformed.x+=bend*(.024*sin(t*1.25+world.z*.9+world.x*.21)+.009*sin(t*3.55+world.x*3.));
transformed.y+=.008*bend*sin(t*2.4+world.z*4.); `;
// The upper terraces encode the bank/path distances in the land mesh. As
// for the original meadow, dither transitions on the 38/m surface grid.
function uplandColor(outer: boolean) {
  const inner = (source: string) => (outer ? "" : source);
  const mossTint = outer
    ? "mix(vec3(.76,.80,.50),vec3(.91,1.04,1.11),dusk)"
    : "mix(mix(vec3(.76,.80,.50),vec3(.72,.76,.48),innerShade),mix(vec3(.91,1.04,1.11),vec3(.716,.898,1.08),innerShade),dusk)";
  return `
 vec2 v=cellCentre(vTown.xz),q=vMapUv;
 vec2 turned=vec2(q.y,-q.x);
 vec2 baseUv=snappedUv(map,q);
 vec2 pathUv=snappedUv(pathMap,q),mossUv=snappedUv(mossMap,q);
 vec2 copperUv=snappedUv(copper,q),quayUv=snappedUv(quay,turned);
 vec2 pavingWeight=edgeWeight(q-.5),beachWeight=edgeWeight(q+3.-.5),mossWeight=edgeWeight(q+2.-.5);
 ${inner("vec2 otherUv=snappedUv(map,turned+37.),groveWeight=edgeWeight(q+vec2(1.,2.)-.5);")}
 vec3 grass=textureLod(map,baseUv,0.).rgb;
 float speck=.048*sin(v.y*9.+v.x*7.)+.044*cos(v.x*5.-v.y*11.)+.65*(grass.g-.25);
 ${inner(`
 // 2.59 + .145 bounds the displaced edge even at the trough of both waves.
 float seam=max(abs(v.x)-24.,max(-16.-v.y,v.y-20.));
 float innerShade=0.;
 if(seam<=2.735){
  innerShade=1.-smoothstep(.035,2.59,seam+.145*sin(v.x*3.3)*sin(v.y*3.3));
  float alternate=smoothstep(-.63,.68,sin(v.x*1.97+v.y*1.14)+sin(v.y*1.54-v.x*.54));
  float grassWeight=alternate*innerShade;
  if(grassWeight>0.)grass=mix(grass,textureLod(map,otherUv,0.).rgb,grassWeight);
 }`)}
 float scatter=.089*sin(v.x*6.1+v.y*3.)+.076*cos(v.y*7.9-v.x*1.23)+.93*(grass.g-.24);
 float trailCoverage=1.-smoothstep(-.31,.29,blade+speck);
 ${inner("if(innerShade>0.)trailCoverage=mix(trailCoverage,1.-smoothstep(-.5125,.5125,blade+scatter),innerShade);")}
 float sand=splatWeighted(trailCoverage,q,pavingWeight);
 float beach=splatWeighted(1.-smoothstep(-.48,.43,apron.y+scatter),q+3.,beachWeight);
 sand=max(sand,beach);
 float leaf=smoothstep(.8,2.86,blade+speck);
 float moss=splatWeighted(leaf*(1.-beach)*smoothstep(-.72,1.49,sin(v.x*2.5+v.y)+cos(v.y*1.6+v.x*.52)+speck*4.),q+2.,mossWeight);
 ${inner("if(innerShade>0.)moss=mix(moss,splatWeighted(1.-sand*.92,q+vec2(1.,2.),groveWeight),innerShade);")}
 // Cozy 4:45 PM golden-hour sunset biome palette by day, preserving dusk palettes.
 float spring=smoothstep(18.,31.,-v.y);
 float rust=smoothstep(23.,32.,v.x)*(1.-smoothstep(14.,23.,abs(v.y+12.)))*(1.-smoothstep(18.,24.,-v.y));
 float estuary=smoothstep(16.,29.,v.y);
 vec3 heath=grass*mix(vec3(.93,.90,.55),vec3(.903,1.051,1.139),dusk)+mix(vec3(.016,.013,.003),vec3(.018,.024,.013),dusk);
 heath*=mix(vec3(1.),mix(vec3(.88,.98,.79),vec3(.728,.897,1.24),dusk),spring);
 heath*=mix(vec3(1.),mix(vec3(1.16,.86,.62),vec3(1.126,.811,.736),dusk),rust);
 heath*=mix(vec3(1.),mix(vec3(.95,.96,.82),vec3(.871,.893,1.349),dusk),estuary);
 vec3 soil=heath;
 vec4 relief=textureLod(normalMap,baseUv,0.);
 if(sand>0.){
  vec3 earth=textureLod(pathMap,pathUv,0.).rgb;
  vec3 trail=earth*mix(vec3(1.07,.93,.72),vec3(.878,.936,.988),dusk);
  vec3 dunewash=earth*mix(mix(vec3(.78,.72,.58),vec3(.59,.734,.86),dusk),mix(vec3(1.12,.98,.76),vec3(1.02,1.052,1.17),dusk),smoothstep(-.05,.69,bank+speck));
  soil=mix(soil,mix(trail,dunewash,beach),sand);
  relief=mix(relief,textureLod(pathRelief,pathUv,0.),sand);
 }
 if(moss>0.){
  soil=mix(soil,textureLod(mossMap,mossUv,0.).rgb*${mossTint},moss);
  relief=mix(relief,textureLod(mossRelief,mossUv,0.),moss);
 }
 float groundAO=.44+.56*smoothstep(-.17,.19,bank);
 // Flush, worn aprons on the two industrial terraces. Break the edge on
 // actual brick boundaries, preserving each paver even at the trail.
 if(apron.x<.48){
   bool hot=v.x>22. && v.y<-.8 && v.y> -20.;
   vec2 pavingUV=hot?q:turned;
   float j=floor(pavingUV.y/9.);
   float chip=fract(sin(dot(vec2(floor(pavingUV.x/17.+.5*mod(j,2.)),j),vec2(1.139,3.7)))*137.);
   float laid=splatWeighted(1.-smoothstep(-.23,.18,apron.x+speck*.81+.39*(chip-.41)),q,pavingWeight)*smoothstep(.0,.18,bank);
   if(laid>0.){
    vec3 floorTint=hot ? textureLod(copper,copperUv,0.).rgb*vec3(1.03,.93,.84) : textureLod(quay,quayUv,0.).rgb*vec3(1.03,1.,.94);
    soil=mix(soil,floorTint,laid);
    vec4 pavedN=hot ? textureLod(copperN,copperUv,0.) : textureLod(quayN,quayUv,0.);
    if(!hot) pavedN.xy=vec2(1.-pavedN.y,pavedN.x);
    relief=mix(relief,pavedN,laid);
    leaf*=1.-laid;
   }
 }
 float shade=sin(v.x*1.55+1.5*cos(v.y*3.19))+cos(v.y*2.5+sin(v.x*1.7))+speck*3.;
 soil*=mix(vec3(1.),vec3(.54,.56,.51),smoothstep(.04,.99,apron.z+.24*speck));
 vec3 leafShade=mix(vec3(1.),mix(vec3(.62,.75,.52),vec3(.514,.683,.725),dusk),leaf*(.42+.58*smoothstep(.48,2.,shade)));
 ${inner(`if(innerShade>0.){
 vec2 canopy=v+vec2(.06*sin(t*.52),.042*cos(t*.76));
 float light=sin(canopy.x*2.48+1.7*cos(canopy.y*1.5))+cos(canopy.y*3.06+sin(canopy.x*2.3))+scatter*3.;
 float glade=smoothstep(.66,3.65,max(-v.x-7.33,max(-v.y-2.13,abs(v.x)-9.12))+.51*scatter);
 vec3 grove=mix(vec3(1.),mix(vec3(.50,.48,.40),vec3(.394,.594,.749),dusk),smoothstep(.15,2.0,light)*smoothstep(2.5,5.5,max(-v.y,abs(v.x)-6.4))*(1.-sand*.73));
 grove*=mix(vec3(1.),mix(vec3(.62,.74,.5),vec3(.487,.636,.728),dusk),glade*(1.-sand*.68))*(.991+.078*sin(v.y*1.62+v.x*.62));
 leafShade=mix(leafShade,grove,innerShade);
 }`)}
 diffuseColor.rgb*=soil*leafShade;
`;
}
// Turned brass uses the same hammer marks as the flat plates. On a
// spindle or a moving hoop, planar UVs stretch and world UVs slide.
// Blend three object-space samples at the physical size of each instance.
const metalVaryings = "varying vec3 metalGrid, metalAxis;\n";
const turnedBrass = `
 vec3 weight=metalAxis*metalAxis;
 weight*=weight;
 weight/=max(1.e-5,dot(weight,vec3(1.)));
 float grain=dot(weight,vec3(tileAt(map,metalGrid.zy).g,
                             tileAt(map,metalGrid.xz).g,
                             tileAt(map,metalGrid.xy).g));
 float hammer=clamp(grain-.38,-.24,.27);
 diffuseColor.rgb*=vec3(.96,.93,.88)+vec3(1.37,1.58,1.76)*hammer;
`;
const metalGlint = `
 float glint=pow(max(0.,dot(normal,normalize(vec3(-.46,.53,.95)))),14.);
 // Break up broad white gradients. The thresholds straddle one
 // screen pixel on small, rotating parts, not a fixed resolution.
 glint=clamp(glint*(1.+2.1*hammer),0.,1.);
 float band=glint*4.;
 float fw=clamp(fwidth(band),.09,1.);
 float sheen=(floor(band)+smoothstep(.5-.5*fw,.5+.5*fw,fract(band)))*.25;
 outgoingLight*=mix(vec3(.47,.33,.31),vec3(1.),smoothstep(.045,.54,abs(normal.z)));
 // Keep a few full steps on the little rings, even in a wide sunlit
 // facet. Use the hammer marks to break up the specular bands.
 float value=max(.01,max(outgoingLight.r,max(outgoingLight.g,outgoingLight.b)));
 float shade=sqrt(value)*7.;
 float feather=clamp(fwidth(shade),.08,1.);
 float stepLight=(floor(shade)+smoothstep(.5-.5*feather,.5+.5*feather,fract(shade)))/7.;
 outgoingLight*=mix(1.,stepLight*stepLight/value,.54-.35*dusk);
 outgoingLight+=vec3(.58,.348,.15)*sheen*(1.-dusk*.76);
`;
export type Kind =
  | "sluice"
  | "upland"
  | "upland-outer"
  | "turf"
  | Finish
  | Leaves
  | "plain"
  | "brass"
  | "trim"
  | "slate"
  | "wetWood"
  | "rock";
export function uniforms() {
  return {
    t: { value: 0 },
    stampT: { value: 0 },
    dusk: { value: 0 },
    lotusRefs: { value: 2 },
    cells: { value: new Float32Array(16).fill(1) },
    townGrid: { value: new T.Vector4() },
    townOrigin: { value: new T.Vector4() },
  };
}
export type Sun = ReturnType<typeof uniforms>;
/**
 * Deduplicate GLSL program cache keys across solid/leaf/plain paints using
 * uniform-driven variants so identical GLSL programs are compiled once (31 -> 11).
 */
export function paintProgramKey(kind: Kind): string {
  switch (kind) {
    case "slate":
    case "stone":
    case "copperTile":
    case "brassPlate":
    case "harborSlate":
    case "warmSandTrail":
    case "forestMoss":
    case "glassLattice":
    case "cedar":
    case "trim":
    case "wetWood":
    case "cliffRock":
      return "solid-box";
    case "flagstone":
    case "turf":
    case "pebble":
      return "solid-xz";
    case "fern":
    case "grass":
    case "lily":
    case "petal":
    case "oak":
    case "lime":
    case "bush":
    case "flower":
    case "cherry":
      return "leaf-all";
    case "plain":
    case "sluice":
      return "plain-base";
    default:
      return kind;
  }
}
export type LeafField = "none" | "crystal" | "water" | "both";
export function makePaint(
  kind: Kind,
  art: ReturnType<typeof palette>,
  env: Sun,
  leafField: LeafField = "none",
) {
  const outer = kind === "upland-outer";
  const upland = kind === "upland" || outer;
  const texture =
    kind === "sluice"
      ? "plain"
      : upland || kind === "turf"
        ? "meadow"
        : kind === "wetWood" || kind === "trim"
          ? "cedar"
          : kind === "slate"
            ? "stone"
            : kind === "rock"
              ? "cliffRock"
              : kind;
  const plain = texture === "plain" || texture === "brass";
  const metal = kind === "brass";
  const solid = [
    "stone",
    "pebble",
    "meadow",
    "cedar",
    "cliffRock",
    "warmSandTrail",
    "flagstone",
    "forestMoss",
    "brassPlate",
    "harborSlate",
    "copperTile",
    "glassLattice",
  ].includes(texture);
  const leaf = !solid && !plain && texture !== "bark";
  const ground = kind === "meadow" || upland;
  const cliff = kind === "rock";
  const ink = [
    "wetWood",
    "cedar",
    "trim",
    "slate",
    "stone",
    "flagstone",
    "rock",
    "brass",
    "harborSlate",
    "brassPlate",
    "copperTile",
    "bark",
  ].includes(kind);
  const m = new T.MeshLambertMaterial({
    side: leaf ? T.DoubleSide : T.FrontSide,
    map: metal ? art.get("brassPlate") : plain ? null : art.get(texture),
    normalMap: solid ? art.get(texture as Finish, true) : null,
    alphaTest: leaf ? 0.27 : 0,
  });
  m.normalScale.setScalar(kind === "pebble" ? 0.96 : kind === "cedar" ? 0.48 : 0.86);
  // Tile UVs below are continuous logical texels. Never differentiate a
  // wrapped coordinate or a snapped coordinate when constructing the TBN.
  const worldXZ = ground || kind === "turf" || cliff || kind === "pebble" || kind === "flagstone";
  const programKey = paintProgramKey(kind);
  const solidBox = programKey === "solid-box";
  const solidXz = programKey === "solid-xz";
  const leafAll = programKey === "leaf-all";
  const water = !outer && (!leafAll || leafField === "water" || leafField === "both");
  const crystal = !outer && (!leafAll || leafField === "crystal" || leafField === "both");
  const lightingField =
    (water || crystal ? fieldUniforms : "uniform float dusk;\n") +
    (water ? waterSteps + latticeField : outer ? cellCentre : "") +
    (crystal ? crystalField : "");
  const plainBase = programKey === "plain-base";
  const leafMode =
    kind === "oak" || kind === "lime" || kind === "bush"
      ? 1
      : kind === "flower"
        ? 2
        : kind === "cherry"
          ? 3
          : 0;
  const grid = metal
    ? `metalGrid=position*dims*density+vec3(15.,21.,42.);
     metalAxis=normal/max(dims,vec3(1.e-5));metalAxis=normalize(metalAxis);`
    : worldXZ
      ? "vMapUv=vTown.xz*density;"
      : kind === "bark"
        ? "vMapUv=uv*vec2(3.141593*dims.x,dims.y)*density;"
        : `
    vec2 rect=abs(normal.y)>.58?dims.xz:(abs(normal.x)>.58?dims.zy:dims.xy);
    vec2 shift=uWetWood>.5?vec2(.37,.24):fract(instanceMatrix[3].xz*vec2(1.25,3.151));
    vec2 origin=uCedarUv>.5?vec2(floor(shift.x*64.),2.+16.*floor(shift.y*8.)):floor(shift*127.);
    vMapUv=uv*rect*density+origin;`;
  const mapFragment = metal
    ? turnedBrass
    : cliff
      ? cliffColor
      : ground
        ? upland
          ? uplandColor(outer)
          : groundColor
        : solidXz
          ? `vec4 relief;
 if(uPebble>.5){
  vec2 p=cellCentre(vTown.xz);
  vec2 q=vMapUv,other=vec2(q.y,-q.x)+38.;
  float mixfield=smoothstep(.115,.388,sin(p.x*2.92+.86*cos(p.y*3.))+cos(p.y*2.32+.66*sin(p.x)));
  ${rotatedTiles}
  diffuseColor.rgb*=blended*vec3(.888,.987,1.091);
 }else{
  diffuseColor*=tileAt(map,vMapUv);
  relief=tileAt(normalMap,vMapUv);
 }`
          : solid
            ? "diffuseColor*=tileAt(map,vMapUv); vec4 relief=tileAt(normalMap,vMapUv);"
            : leaf
              ? "diffuseColor*=cutout(leafAt(map,vMapUv));"
              : plain
                ? ""
                : "diffuseColor*=tileAt(map,vMapUv);";
  m.customProgramCacheKey = () => (leafAll && leafField !== "none" ? `leaf-all-${leafField}` : programKey);
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, env);
    if (solidBox) {
      s.uniforms.uInk = { value: ink ? 1 : 0 };
      s.uniforms.uCedarUv = { value: texture === "cedar" ? 1 : 0 };
      s.uniforms.uCedarGlow = { value: kind === "cedar" || kind === "trim" ? 1 : 0 };
      s.uniforms.uWetWood = { value: kind === "wetWood" ? 1 : 0 };
    } else if (solidXz) {
      s.uniforms.uInk = { value: ink ? 1 : 0 };
      s.uniforms.uTurf = { value: kind === "turf" ? 1 : 0 };
      s.uniforms.uPebble = { value: kind === "pebble" ? 1 : 0 };
    } else if (leafAll) {
      s.uniforms.uLeafMode = { value: leafMode };
    } else if (plainBase) {
      s.uniforms.uSluice = { value: kind === "sluice" ? 1 : 0 };
    }
    if (ground || cliff) {
      s.uniforms.mossMap = { value: art.get("forestMoss") };
      s.uniforms.mossRelief = { value: art.get("forestMoss", true) };
    }
    if (ground) {
      s.uniforms.pathMap = { value: art.get("warmSandTrail") };
      s.uniforms.pathRelief = { value: art.get("warmSandTrail", true) };
      if (kind === "meadow") {
        const trailTex = createTrailSdfTexture();
        s.uniforms.trailSdfMap = { value: trailTex };
        const onDispose = () => {
          m.removeEventListener("dispose", onDispose);
          trailTex.dispose();
        };
        m.addEventListener("dispose", onDispose);
      }
    }
    if (upland) {
      s.uniforms.copper = { value: art.get("copperTile") };
      s.uniforms.copperN = { value: art.get("copperTile", true) };
      s.uniforms.quay = { value: art.get("harborSlate") };
      s.uniforms.quayN = { value: art.get("harborSlate", true) };
    }
    s.vertexShader =
      (metal ? metalVaryings : "") +
      (solidBox ? "uniform float uCedarUv,uWetWood;" : "") +
      (upland ? "attribute vec3 paving;varying vec3 apron;" : "") +
      (leaf ? "varying vec2 leafGrid;" : "") +
      "uniform float t;varying vec3 vTown;varying float blade,bank;\n" +
      s.vertexShader.replace(
        "#include <begin_vertex>",
        `
   #include <begin_vertex>
   ${leaf ? wind + leafGridVertex : ""}
   vTown=(modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;
   blade=uv.y;bank=uv.x;
   ${upland ? "apron=paving;" : ""}
   ${
     solid || kind === "bark" || metal
       ? `
    const float density=${TEXELS_PER_METRE}.;
    vec3 dims=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
    ${grid}
    ${solid ? "vNormalMapUv=vMapUv;" : ""}`
       : ""
}
  `,
      );
    s.fragmentShader =
      (metal ? metalVaryings : "") +
      (solidBox ? "uniform float uInk,uCedarGlow,uWetWood;" : "") +
      (solidXz ? "uniform float uInk,uTurf,uPebble;" : "") +
      (leafAll ? "uniform float uLeafMode;" : "") +
      (plainBase ? "uniform float uSluice;" : "") +
      (upland ? "uniform sampler2D copper,copperN,quay,quayN;varying vec3 apron;" : "") +
      aaTexel +
      (leaf ? leafSampling : "") +
      (cliff || ground ? `${orderedSplat}uniform sampler2D mossMap,mossRelief;` : "") +
      (ground ? groundSplat : "") +
      lightingField +
      "\nvarying vec3 vTown;varying float blade,bank;\n" +
      s.fragmentShader
        .replace("#include <map_fragment>", mapFragment)
        .replace(
          "#include <normal_fragment_maps>",
          cliff
            ? "normal=normalize(normal+mat3(viewMatrix)*(slope*2.)*normalScale.x);"
            : solid
              ? `
         vec3 mapN=relief.xyz*2.-1.;
         mapN.xy*=normalScale;
         normal=normalize(tbn*mapN);`
              : "",
        )
        .replace(
          "#include <opaque_fragment>",
          `
     ${
       solid
         ? `
      float cavity=relief.a;
      float rough=round(16.*clamp(.91-dot(diffuseColor.rgb,vec3(.18))+.22*(1.-cavity),.42,.96))/16.;
      outgoingLight=outgoingLight*(.22+.78*cavity)+${cliff ? ".018" : ".046"}*(1.-rough)*pow(max(.0,1.-abs(normal.z)),2.8);
     `
         : ""
}
     ${
       leaf
         ? `outgoingLight*=mix(mix(vec3(.56,.56,.40),vec3(.59,.75,.77),dusk),mix(vec3(1.18,1.04,.72),vec3(1.17,1.13,.95),dusk),blade);
       outgoingLight+=diffuseColor.rgb*(.04+.12*pow(1.-abs(normal.z),2.))*(1.-.89*dusk);`
         : ""
}
     ${
       solidBox
         ? `if(uCedarGlow>.5){
     vec3 bounce=diffuseColor.rgb*vec3(.13,.11,.07);
     outgoingLight=mix(outgoingLight,outgoingLight*vec3(.96,.90,.78)+bounce,1.-dusk);
     }
     if(uWetWood>.5){
     outgoingLight*=.48+.52*smoothstep(-.028,.47+.43*smoothstep(-2.71,-1.67,vTown.z),vTown.y);
     }`
         : ""
}
     ${metal ? metalGlint : ""}
     ${
       leafAll
         ? `if(uLeafMode>2.5){
      vec3 petal=diffuseColor.rgb;
      float paper=smoothstep(.035,.355,petal.g+.065*blade);
      vec3 bounced=mix(vec3(.36,.19,.16),vec3(1.,.91,.86),paper);
      vec3 lit=mix(petal*vec3(1.04,.94,.91),bounced,.14+.29*paper);
      vec3 silk=lit*(.82+.09*blade)+min(outgoingLight,vec3(1.04))*.221;
      outgoingLight=mix(silk,outgoingLight*.611+lit*vec3(.145,.172,.18),dusk);
     }else if(uLeafMode>1.5){
      outgoingLight+=vec3(.241,.239,.208)*smoothstep(.12,.48,diffuseColor.g)*smoothstep(.083,.39,diffuseColor.r)*(1.-dusk*.89);
     }else if(uLeafMode>.5){
      float crownT=smoothstep(1.45,5.0,vTown.y);
      outgoingLight*=mix(mix(vec3(.54,.55,.39),vec3(1.18,1.02,.68),crownT),mix(vec3(.625,.794,1.001),vec3(.913,.965,1.009),crownT),dusk);
     }`
         : ""
}
     ${ground ? "outgoingLight*=groundAO;" : ""}
     ${
       solidXz
         ? `if(uTurf>.5){
       vec2 c=cellCentre(vTown.xz);
       float mottling=sin(c.x*4.83+c.y*2.43)+sin(c.y*4.3-c.x*1.58)+.39*cos(c.y*13.+c.x*11.3);
       float dapple=smoothstep(-.41,1.54,mottling+.62-3.*(diffuseColor.g-.25));
       outgoingLight*=mix(mix(vec3(1.1,1.08,.76),vec3(1.064,1.019,1.),dusk),mix(vec3(.65,.78,.5),vec3(.543,.739,.797),dusk),dapple);
     }`
         : ""
}
     ${
       plainBase
         ? `if(uSluice>.5){
     vec2 cell=cellCentre(vTown.xz);
     float shine=fourSteps(lattice(cell*1.73)+.19*lattice(cell*2.81));
     float wave=fourSteps(.43+.41*sin(cell.y*19.+sin(cell.x*4.+t)*1.33+t*1.35));
     vec3 poolLight=vec3(.009,.167,.195)+vec3(.058,.19,.209)*shine+vec3(.062,.187,.178)*wave;
     outgoingLight=outgoingLight*.56+poolLight*(1.-.627*dusk);
     }`
         : ""
}
     ${
       water
         ? `if(${solidXz ? "uPebble>.5 || (vTown.y<-.001 && abs(vTown.x)<=24. && vTown.z<=20. && vTown.z>=-16.)" : "vTown.y<-.001 && abs(vTown.x)<=24. && vTown.z<=20. && vTown.z>=-16."}){
       outgoingLight*=vec3(.81,.97,.958)+vec3(.634,.939,.912)*fourSteps(lattice(cellCentre(vTown.xz)+floor(vTown.y*${TEXELS_PER_METRE}.)*(.653/${TEXELS_PER_METRE}.)));
     }`
         : ""
}
     ${
       crystal
         ? `if(vTown.y<.56 && vTown.x>1.5 && vTown.x<7.2 && vTown.z>-.9 && vTown.z<4.6)
       outgoingLight+=crystalLight(vTown)*(.255+dusk*.256)*(.58+diffuseColor.rgb);`
         : ""
}
     if(vTown.y>.0) outgoingLight+=dusk*vec3(.008,.016,.032)*(.35+.65*max(normal.y,0.));
     #include <opaque_fragment>
     ${
       solidBox || solidXz
         ? `if(uInk>.5){
     vec2 bin=floor(clamp(normalize(vNormal).xy*7.+7.5,vec2(0.),vec2(14.)));
     gl_FragColor.a=(1.+bin.x+bin.y*15.)/255.;
     }`
         : ink
           ? `
     // The solid target has no coverage alpha. Reserve 255 for non-ink
     // surfaces and pack the front hemisphere into 15 x 15 normal bins.
     vec2 bin=floor(clamp(normalize(vNormal).xy*7.+7.5,vec2(0.),vec2(14.)));
     gl_FragColor.a=(1.+bin.x+bin.y*15.)/255.;`
           : ""
}
   `,
        );
  };
  return m;
}
export function cutoutDepth(paint: T.MeshLambertMaterial, env: Sun, resident: boolean, fixed = false) {
  const m = new T.MeshDepthMaterial({
    depthPacking: T.RGBADepthPacking,
    side: T.DoubleSide,
    map: paint.map,
    alphaTest: paint.alphaTest,
  });
  m.customProgramCacheKey = () => (fixed ? "workshop-depth" : resident ? "resident-depth" : "leaf-depth");
  m.onBeforeCompile = (s) => {
    if (fixed) {
      s.fragmentShader =
        aaTexel +
        s.fragmentShader.replace("#include <map_fragment>", "diffuseColor.a*=spriteAt(map,vMapUv).a;");
      return;
    }
    if (resident) {
      residentShader(s);
      return;
    }
    s.uniforms.t = env.t;
    s.vertexShader =
      "uniform float t;varying vec2 leafGrid;\n" +
      s.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>\n${wind}${leafGridVertex}`);
    s.fragmentShader =
      aaTexel +
      leafSampling +
      s.fragmentShader.replace("#include <map_fragment>", "diffuseColor.a*=leafAt(map,vMapUv).a;");
  };
  return m;
}
