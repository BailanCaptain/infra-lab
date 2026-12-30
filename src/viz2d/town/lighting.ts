import * as T from "three";
import { trails } from "../../sim/town/trails";
import { footbridge } from "../../sim/town/world";
import { aaTexel, leafGridVertex, leafSampling, type palette, residentShader } from "./atlas";
import { lambertLamps, lampUniforms } from "./lanterns";
import { orderedSplat } from "./terrain";
import { type Finish, type Leaves, TEXELS_PER_METRE } from "./texels";

// A screen-rotated kernel sparkles when the camera pans. Keep the same five
// disk taps fixed in light space. Compare raw depths over a 1 mm interval
// (77.8 m shadow frustum) so an interpolation ULP cannot flip an entire tap.
const steadyPCF = `#include <shadowmap_pars_fragment>
#if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_BASIC) && !defined(getShadow)
float townShadow(sampler2D depths, vec2 size, float intensity, float bias, float radius, vec4 coord){
 vec3 p=coord.xyz/coord.w;
 if(any(lessThan(p,vec3(0.))) || any(greaterThan(p,vec3(1.))))return 1.;
 float light=0.;
 for(int i=0;i<5;i++){
  float angle=float(i)*2.39996323;
  vec2 offset=sqrt((float(i)+.5)/5.)*vec2(cos(angle),sin(angle));
  vec2 xy=p.xy*size-.5+radius*offset;
  ivec2 lo=ivec2(floor(xy));
  vec2 uv=fract(xy);
  vec4 z=vec4(texelFetch(depths,lo,0).r,texelFetchOffset(depths,lo,0,ivec2(1,0)).r,
              texelFetchOffset(depths,lo,0,ivec2(0,1)).r,texelFetchOffset(depths,lo,0,ivec2(1,1)).r);
  vec4 lit=clamp((z-(p.z+bias))*77800.+.5,0.,1.);
  light+=mix(mix(lit.x,lit.y,uv.x),mix(lit.z,lit.w,uv.x),uv.y);
 }
 return mix(1.,light*.2,intensity);
}
#define getShadow townShadow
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
    shader.uniforms.lampTime = env.t;
    shader.uniforms.lampNight = env.dusk;
    shader.fragmentShader =
      lampUniforms +
      shader.fragmentShader
        .replace("#include <shadowmap_pars_fragment>", steadyPCF)
        .replace("#include <lights_fragment_begin>", lambertLamps);
  };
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
export const waterSteps = `
vec2 cellCentre(vec2 p){return (floor(p*${TEXELS_PER_METRE}.)+.5)/${TEXELS_PER_METRE}.;}
float fourSteps(float x){return floor(clamp(x,0.,1.)*3.+.5)/3.;}
`;
export const field = `
${waterSteps}
uniform float cells[16];
uniform float dusk, t;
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
float lattice(vec2 p){
 vec2 q=p*8.;
 q+=vec2(.54*sin(q.y*.6+t),.42*cos(q.x*.61-.77*t));
 float a=sin(q.x+.73*sin(.48*q.y)+.5*t)+.81*cos(q.y+1.56*sin(q.x*.65-.47*t))+.56*sin(.91*q.x+.77*q.y-.53*t);
 return exp(-23.*a*a);
}`;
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
  const buf = new Uint8Array(TRAIL_SDF_W * TRAIL_SDF_H);
  const segs = trails.map(([ax, az, bx, bz, inset]) => {
    const dx = bx - ax;
    const dz = bz - az;
    return { ax, az, dx, dz, len2: Math.max(1e-8, dx * dx + dz * dz), inset };
  });
  for (let iy = 0; iy < TRAIL_SDF_H; iy++) {
    const pz = TRAIL_SDF_Z0 + ((iy + 0.5) / TRAIL_SDF_H) * TRAIL_SDF_SPAN_Z;
    for (let ix = 0; ix < TRAIL_SDF_W; ix++) {
      const px = TRAIL_SDF_X0 + ((ix + 0.5) / TRAIL_SDF_W) * TRAIL_SDF_SPAN_X;
      let minD = TRAIL_SDF_MAX_D;
      for (let s = 0; s < segs.length; s++) {
        const seg = segs[s]!;
        const ux = px - seg.ax;
        const uz = pz - seg.az;
        const t = Math.max(0, Math.min(1, (ux * seg.dx + uz * seg.dz) / seg.len2));
        const d = seg.inset + Math.hypot(ux - seg.dx * t, uz - seg.dz * t);
        if (d < minD) minD = d;
      }
      buf[iy * TRAIL_SDF_W + ix] = Math.max(0, Math.min(255, Math.round((minD / TRAIL_SDF_MAX_D) * 255)));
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
const groundColor = `
 vec2 v=cellCentre(vTown.xz);
 vec2 q=vMapUv, other=vec2(q.y,-q.x)+37.;
 float mixfield=smoothstep(-.63,.68,sin(v.x*1.97+v.y*1.14)+sin(v.y*1.54-v.x*.54));
 vec3 grass=mix(tileAt(map,q).rgb,tileAt(map,other).rgb,mixfield);
 vec4 alt=tileAt(normalMap,other);
 alt.xy=vec2(1.-alt.y,alt.x);
 vec4 relief=mix(tileAt(normalMap,q),alt,mixfield);
 float scatter=.089*sin(v.x*6.1+v.y*3.)+.076*cos(v.y*7.9-v.x*1.23)+.93*(grass.g-.24);
 vec2 trailUv=(v-vec2(${TRAIL_SDF_X0}.,${TRAIL_SDF_Z0}.))/vec2(${TRAIL_SDF_SPAN_X}.,${TRAIL_SDF_SPAN_Z}.);
 float d=texture2D(trailSdfMap,trailUv).r*${TRAIL_SDF_MAX_D.toFixed(1)};
 float sand=splat(1.-smoothstep(.423,1.448,d+scatter),q);
 float clearing=smoothstep(2.,6.5,v.x)*(1.-smoothstep(9.8,12.5,v.x));
 float forest=smoothstep(.06,2.64,max(max(abs(v.x)-20.,-v.y-4.18-1.84*clearing),v.y-14.3)+scatter*1.77)*(1.-sand*.92);
 forest=splat(forest,q+vec2(1.,2.));
 vec4 debris=tileAt(pathRelief,q),mossy=tileAt(mossRelief,q);
 vec3 earth=tileAt(pathMap,q).rgb;
 grass=grass*mix(vec3(.95,.92,.56),vec3(.996,1.13,1.251),dusk)+mix(vec3(.018,.014,.003),vec3(.024,.035,.018),dusk);
 vec3 soil=mix(grass,earth*mix(vec3(1.08,.94,.72),vec3(.967,1.042,1.145),dusk),sand);
 soil=mix(soil,tileAt(mossMap,q).rgb*mix(vec3(.76,.79,.49),vec3(.716,.898,1.08),dusk),forest);
 relief=mix(mix(relief,debris,sand),mossy,forest);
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
 vec3 slate=axis.x*tileAt(map,grid.zy).rgb+axis.y*tileAt(map,grid.xz).rgb+axis.z*tileAt(map,grid.xy).rgb;
 vec4 rx=tileAt(normalMap,grid.zy),ry=tileAt(normalMap,grid.xz),rz=tileAt(normalMap,grid.xy);
 vec3 moss=tileAt(mossMap,grid.xz).rgb;
 vec4 mossN=tileAt(mossRelief,grid.xz);
 float patchiness=.057*sin(13.*p.z+.89*sin(6.*p.x))+.051*cos(19.*p.x+2.7*p.y);
 float cap=splat(smoothstep(.51,.954,wn.y)*smoothstep(.0,.191,moss.g+patchiness+.112),grid.xz);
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
const uplandColor = `
 vec2 v=cellCentre(vTown.xz),q=vMapUv;
 vec3 grass=tileAt(map,q).rgb;
 float speck=.048*sin(v.y*9.+v.x*7.)+.044*cos(v.x*5.-v.y*11.)+.65*(grass.g-.25);
 // Feather the forest floor over the fitted meadow boundaries. The same
 // path width, scatter, moss and tree shade meet on either side of the seam.
 float seam=max(abs(v.x)-24.,max(-16.-v.y,v.y-20.));
 float innerShade=1.-smoothstep(.035,2.59,seam+.145*sin(v.x*3.3)*sin(v.y*3.3));
 vec2 other=vec2(q.y,-q.x)+37.;
 float alternate=smoothstep(-.63,.68,sin(v.x*1.97+v.y*1.14)+sin(v.y*1.54-v.x*.54));
 grass=mix(grass,tileAt(map,other).rgb,alternate*innerShade);
 float scatter=.089*sin(v.x*6.1+v.y*3.)+.076*cos(v.y*7.9-v.x*1.23)+.93*(grass.g-.24);
 float sand=splat(mix(1.-smoothstep(-.31,.29,blade+speck),1.-smoothstep(-.5125,.5125,blade+scatter),innerShade),q);
 float beach=splat(1.-smoothstep(-.48,.43,apron.y+scatter),q+3.);
 sand=max(sand,beach);
 float leaf=smoothstep(.8,2.86,blade+speck);
 float moss=splat(leaf*(1.-beach)*smoothstep(-.72,1.49,sin(v.x*2.5+v.y)+cos(v.y*1.6+v.x*.52)+speck*4.),q+2.);
 moss=mix(moss,splat(1.-sand*.92,q+vec2(1.,2.)),innerShade);
 vec3 earth=tileAt(pathMap,q).rgb;
 // Cozy 4:45 PM golden-hour sunset biome palette by day, preserving dusk palettes.
 float spring=smoothstep(18.,31.,-v.y);
 float rust=smoothstep(23.,32.,v.x)*(1.-smoothstep(14.,23.,abs(v.y+12.)))*(1.-smoothstep(18.,24.,-v.y));
 float estuary=smoothstep(16.,29.,v.y);
 vec3 heath=grass*mix(vec3(.93,.90,.55),vec3(.903,1.051,1.139),dusk)+mix(vec3(.016,.013,.003),vec3(.018,.024,.013),dusk);
 heath*=mix(vec3(1.),mix(vec3(.88,.98,.79),vec3(.728,.897,1.24),dusk),spring);
 heath*=mix(vec3(1.),mix(vec3(1.16,.86,.62),vec3(1.126,.811,.736),dusk),rust);
 heath*=mix(vec3(1.),mix(vec3(.95,.96,.82),vec3(.871,.893,1.349),dusk),estuary);
 vec3 trail=earth*mix(vec3(1.07,.93,.72),vec3(.878,.936,.988),dusk);
 vec3 dunewash=earth*mix(mix(vec3(.78,.72,.58),vec3(.59,.734,.86),dusk),mix(vec3(1.12,.98,.76),vec3(1.02,1.052,1.17),dusk),smoothstep(-.05,.69,bank+speck));
 vec3 soil=mix(heath,mix(trail,dunewash,beach),sand);
 soil=mix(soil,tileAt(mossMap,q).rgb*mix(mix(vec3(.76,.80,.50),vec3(.72,.76,.48),innerShade),mix(vec3(.91,1.04,1.11),vec3(.716,.898,1.08),innerShade),dusk),moss);
 float groundAO=.44+.56*smoothstep(-.17,.19,bank);
 vec4 relief=mix(mix(tileAt(normalMap,q),tileAt(pathRelief,q),sand),tileAt(mossRelief,q),moss);
 // Flush, worn aprons on the two industrial terraces. Break the edge on
 // actual brick boundaries, preserving each paver even at the trail.
 if(apron.x<.48){
   bool hot=v.x>22. && v.y<-.8 && v.y> -20.;
   vec2 pavingUV=hot?q:vec2(q.y,-q.x);
   float j=floor(pavingUV.y/9.);
   float chip=fract(sin(dot(vec2(floor(pavingUV.x/17.+.5*mod(j,2.)),j),vec2(1.139,3.7)))*137.);
   float laid=splat(1.-smoothstep(-.23,.18,apron.x+speck*.81+.39*(chip-.41)),q)*smoothstep(.0,.18,bank);
   vec3 floorTint=hot ? tileAt(copper,q).rgb*vec3(1.03,.93,.84) : tileAt(quay,pavingUV).rgb*vec3(1.03,1.,.94);
   soil=mix(soil,floorTint,laid);
   vec4 pavedN=hot ? tileAt(copperN,q) : tileAt(quayN,pavingUV);
   if(!hot) pavedN.xy=vec2(1.-pavedN.y,pavedN.x);
   relief=mix(relief,pavedN,laid);
   leaf*=1.-laid;
 }
 float shade=sin(v.x*1.55+1.5*cos(v.y*3.19))+cos(v.y*2.5+sin(v.x*1.7))+speck*3.;
 soil*=mix(vec3(1.),vec3(.54,.56,.51),smoothstep(.04,.99,apron.z+.24*speck));
 vec2 canopy=v+vec2(.06*sin(t*.52),.042*cos(t*.76));
 float light=sin(canopy.x*2.48+1.7*cos(canopy.y*1.5))+cos(canopy.y*3.06+sin(canopy.x*2.3))+scatter*3.;
 float glade=smoothstep(.66,3.65,max(-v.x-7.33,max(-v.y-2.13,abs(v.x)-9.12))+.51*scatter);
 vec3 grove=mix(vec3(1.),mix(vec3(.50,.48,.40),vec3(.394,.594,.749),dusk),smoothstep(.15,2.0,light)*smoothstep(2.5,5.5,max(-v.y,abs(v.x)-6.4))*(1.-sand*.73));
 grove*=mix(vec3(1.),mix(vec3(.62,.74,.5),vec3(.487,.636,.728),dusk),glade*(1.-sand*.68))*(.991+.078*sin(v.y*1.62+v.x*.62));
 diffuseColor.rgb*=soil*mix(mix(vec3(1.),mix(vec3(.62,.75,.52),vec3(.514,.683,.725),dusk),leaf*(.42+.58*smoothstep(.48,2.,shade))),grove,innerShade);
`;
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
export function makePaint(kind: Kind, art: ReturnType<typeof palette>, env: Sun) {
  const texture =
    kind === "sluice"
      ? "plain"
      : kind === "upland" || kind === "turf"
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
  const ground = kind === "meadow" || kind === "upland";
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
        ? kind === "upland"
          ? uplandColor
          : groundColor
        : solidXz
          ? `vec4 relief;
 if(uPebble>.5){
  vec2 p=cellCentre(vTown.xz);
  vec2 q=vMapUv,other=vec2(q.y,-q.x)+38.;
  float w=smoothstep(.115,.388,sin(p.x*2.92+.86*cos(p.y*3.))+cos(p.y*2.32+.66*sin(p.x)));
  vec3 pebbles=mix(tileAt(map,q).rgb,tileAt(map,other).rgb,w);
  vec4 alt=tileAt(normalMap,other);
  alt.xy=vec2(1.-alt.y,alt.x);
  relief=mix(tileAt(normalMap,q),alt,w);
  diffuseColor.rgb*=pebbles*vec3(.888,.987,1.091);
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
  m.customProgramCacheKey = () => programKey;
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
    if (kind === "upland") {
      s.uniforms.copper = { value: art.get("copperTile") };
      s.uniforms.copperN = { value: art.get("copperTile", true) };
      s.uniforms.quay = { value: art.get("harborSlate") };
      s.uniforms.quayN = { value: art.get("harborSlate", true) };
    }
    s.vertexShader =
      (metal ? metalVaryings : "") +
      (solidBox ? "uniform float uCedarUv,uWetWood;" : "") +
      (kind === "upland" ? "attribute vec3 paving;varying vec3 apron;" : "") +
      (leaf ? "varying vec2 leafGrid;" : "") +
      "uniform float t;varying vec3 vTown;varying float blade,bank;\n" +
      s.vertexShader.replace(
        "#include <begin_vertex>",
        `
   #include <begin_vertex>
   ${leaf ? wind + leafGridVertex : ""}
   vTown=(modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;
   blade=uv.y;bank=uv.x;
   ${kind === "upland" ? "apron=paving;" : ""}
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
      (kind === "upland" ? "uniform sampler2D copper,copperN,quay,quayN;varying vec3 apron;" : "") +
      aaTexel +
      (leaf ? leafSampling : "") +
      (cliff || ground ? `${orderedSplat}uniform sampler2D mossMap,mossRelief;` : "") +
      (ground ? groundSplat : "") +
      field +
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
     if(${solidXz ? "uPebble>.5 || (vTown.y<-.001 && abs(vTown.x)<=24. && vTown.z<=20. && vTown.z>=-16.)" : "vTown.y<-.001 && abs(vTown.x)<=24. && vTown.z<=20. && vTown.z>=-16."}){
       outgoingLight*=vec3(.81,.97,.958)+vec3(.634,.939,.912)*fourSteps(lattice(cellCentre(vTown.xz)+floor(vTown.y*${TEXELS_PER_METRE}.)*(.653/${TEXELS_PER_METRE}.)));
     }
     if(vTown.y<.56 && vTown.x>1.5 && vTown.x<7.2 && vTown.z>-.9 && vTown.z<4.6)
       outgoingLight+=crystalLight(vTown)*(.255+dusk*.256)*(.58+diffuseColor.rgb);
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
