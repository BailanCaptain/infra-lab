import * as T from "three";
import { cos, sin, UNIT, WORLD_H, WORLD_W } from "../../sim/town/world";
import { mountStageActors, type StageScriptResolver } from "./actors/stageActors";
import { type ArtSource, palette } from "./atlas";
import type { Backend, Frame } from "./canvas2d";
import { mountFerrySkiff } from "./ferry";
import { forest } from "./forest";
import { copses, watershed } from "./landscape";
import { faceNormal, labColor, uniforms } from "./lighting";
import { machines } from "./machines";
import { motes } from "./motes";
import {
  createDynamicNpcStationRig,
  type NpcStationsRuntimeHooks,
  type NpcVisualAnchor,
} from "./npcStations";
import { park } from "./park";
import { people } from "./people";
import { Kit, shadowFloor, sunOffset } from "./scene";
import { mountStorybookVillage } from "./storybookVillage";
import { terraces } from "./terraces";
import { terrain } from "./terrain";
import { TEXELS_PER_METRE } from "./texels";
import { mountVillageProps } from "./villageProps";
import { waters } from "./water";

const vertexShader = `varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`;
const copy = `uniform sampler2D colorMap,depthMap;
void main(){
 ivec2 pixel=ivec2(gl_FragCoord.xy);
 gl_FragDepth=texelFetch(depthMap,pixel,0).r;
 gl_FragColor=texelFetch(colorMap,pixel,0);
}`;
const optics = `varying vec2 v;uniform sampler2D colorMap,depthMap;
uniform vec2 dims;uniform vec4 lens;uniform float t,dusk;
void main(){
 float depth=texture2D(depthMap,v).r;
 vec3 bloom=vec3(0.);float occNear=0.,occFar=0.;
 // 12-tap dual-radius Octopath II depth-crevice SSAO + warm golden HDR Bloom.
 for(int i=0;i<12;i++){
  float fi=float(i);
  float a=fi*2.39996323;
  vec2 dir=vec2(cos(a),sin(a));
  vec2 nearUv=dir*(1.4+fi*.42)/dims;
  vec2 farUv=dir*(5.5+fi*1.18)/dims;
  vec3 col=texture2D(colorMap,v+farUv*1.22).rgb;
  float hi=clamp(max(col.r,max(col.g,col.b))-.62,0.,.95);
  bloom+=min(col,vec3(1.85))*hi*.046;
  float dNear=(depth-texture2D(depthMap,v+nearUv).r)*131.9;
  float dFar=(depth-texture2D(depthMap,v+farUv).r)*131.9;
  occNear+=smoothstep(.022,.16,dNear)*(1.-smoothstep(.28,1.15,dNear));
  occFar+=smoothstep(.08,.48,dFar)*(1.-smoothstep(.65,2.4,dFar));
 }
 float ao=clamp((occNear*.64+occFar*.36)/5.8,0.,1.);
 vec2 p=lens.xy+(v-.5)*lens.zw;
 float s=p.x+.613*p.y+3.065+.068*sin(.55*t);
 // Broad penumbra and overlapping Tyndall sunbeam gaps through the canopy.
 float shaft=.036+.125*exp(-1.11*(s+.27)*(s+.27))+.165*exp(-6.27*(s-.99)*(s-.99));
 shaft+=.082*exp(-7.41*(s+1.13)*(s+1.13))+.175*exp(-29.*(s+.391)*(s+.391))+.102*exp(-48.*(s-1.257)*(s-1.257));
 shaft*=.95+.05*sin(s*22.+.28*t);
 // Integrate shaft visibility up to the first surface in the orthographic depth buffer.
 float air=clamp(((.1+131.9*depth)-66.-p.y*.75355+5.6)*.255,.32,1.);
 float intensity=exp(-.135*s*s)*smoothstep(.65,5.6,p.y)*shaft*air;
 if(abs(p.x)>22.||abs(p.y)>14.){
   vec2 q=p-vec2(5.,1.);
   float lateral=q.x+.613*q.y;
   float tree=floor((lateral+8.)/16.);
   float gap=lateral-tree*16.+2.718*sin(tree*4.127+1.36);
   float aperture=(.24+.76*smoothstep(-.7,.72,sin(q.y*.443-q.x*.156+tree*2.14)))
      *smoothstep(-32.,-21.,p.y+1.24*sin(q.x*.344));
   float band=gap*(.925+.235*cos(tree*1.42))+.062*sin(t*.294);
   float ribbon=.068*exp(-.65*band*band)+.078*exp(-6.9*(band+.49)*(band+.49))
     +.048*exp(-12.9*(band-1.52)*(band-1.52))+.068*exp(-47.*(band-.37)*(band-.37));
   float boundary=smoothstep(0.,3.6,max(abs(p.x)-22.,abs(p.y)-14.));
   intensity+=ribbon*air*aperture*boundary;
 }
 vec3 tint=mix(vec3(1.68,1.06,.56),vec3(.165,.342,.6),dusk);
 float aoFactor=max(.46,1.-ao*mix(.48,.36,dusk));
 gl_FragColor=vec4(min(bloom,vec3(.88))+intensity*tint,aoFactor);
}`;
const final = `varying vec2 v;uniform sampler2D colorMap,softMap,depthMap,inkMap;
uniform vec2 dims;uniform vec4 lens;uniform float dusk,bokehTaps;
${faceNormal}
// Subtle micro-crevice depth grounding only (Octopath II relies on deep SSAO, not comic outlines).
float inkAt(ivec2 pixel,float alpha){
 if(alpha>.89)return 0.;
 float code=texelFetch(inkMap,pixel,0).a;
 if(code>.89)return 0.;
 vec3 face=unpackFace(code);
 float z=texelFetch(depthMap,pixel,0).x;
 float edge=0.;
 const ivec2 taps[4]=ivec2[4](ivec2(-1,0),ivec2(0,1),ivec2(1,0),ivec2(0,-1));
 ivec2 bound=textureSize(depthMap,0)-1;
 for(int i=0;i<4;++i){
   ivec2 q=clamp(pixel+taps[i],ivec2(0),bound);
   float dz=(texelFetch(depthMap,q,0).x-z)*131.9;
   float sil=smoothstep(.018,.085,dz);
   float look=texelFetch(inkMap,q,0).a;
   if(look>.89){
     edge=max(edge,sil*.65);
     continue;
   }
   float crease=smoothstep(.16,.68,1.-dot(face,unpackFace(look)));
   edge=max(edge,max(sil,crease*(i<2?.72:.32)));
 }
 return edge;
}
${labColor}
vec3 grade(vec3 rgb){
 vec3 lab=toLab(rgb);
 // Cozy 4:45 PM golden-hour sunset glow: warm peach-honey sunlit highlights, velvety warm plum-moss shadows.
 lab.yz*=mix(1.03,.945,dusk);
 float deepShade=1.-smoothstep(.06,.45,lab.x);
 lab.x+=mix(.016,.020,dusk)*deepShade;
 lab.y+=mix(.009,-.006,dusk)*(.45+.55*deepShade);
 lab.z+=mix(.018,0.,dusk);
 lab.x=lab.x*mix(1.025,1.003,dusk)-mix(.005,.003,dusk);
 float leafy=smoothstep(.006,.057,-lab.y);
 float cool=dusk*(1.-smoothstep(.522,.834,lab.x))*(1.-.88*smoothstep(.012,.063,lab.y+.27*lab.z));
 float ink=smoothstep(.015,.266,lab.x);
 lab.x*=1.-cool*(.036+.092*leafy);
 lab.yz=mix(lab.yz,vec2(.57*lab.y-.013*ink,.354*lab.z-(.039+.009*leafy)*ink),cool);
 return fromLab(lab);
}
void main(){
 vec4 effects=texture2D(softMap,v);
 ivec2 texSize=textureSize(colorMap,0);
 ivec2 pixel=clamp(ivec2(v*vec2(texSize)),ivec2(0),texSize-1);
 // True Optical Tilt-Shift Miniature Bokeh DoF:
 // Wide 66% center band v.y in [0.17, 0.83] stays 100% pixel-sharp (including tall towers & <Film/> hero);
 // smooth attenuation to 0 blur as viewMeters (lens.z) zooms out from 34m to 78m+ bird's-eye full view!
 float birdFade=1.-smoothstep(34.,78.,lens.z);
 float farBlur=smoothstep(.83,1.,v.y);
 float nearBlur=1.-smoothstep(0.,.17,v.y);
 float blur=max(farBlur,nearBlur)*birdFade;
 float effectiveBlur=bokehTaps>.5?blur:0.;
 vec4 original=texelFetch(colorMap,pixel,0);
 vec3 baseRgb=original.rgb;
 if(effectiveBlur>.002){
   float radiusPx=mix(0.,2.35,pow(effectiveBlur,1.15));
   vec2 texel=1./vec2(texSize);
   vec3 acc=vec3(0.);float wSum=0.;
   for(int i=0;i<16;i++){
     if(float(i)>=bokehTaps)break;
     float fi=float(i);
     float ang=fi*2.39996323;
     float rad=sqrt((fi+.5)/bokehTaps)*radiusPx;
     vec2 offset=vec2(cos(ang),sin(ang))*rad*texel;
     vec3 s=texture2D(colorMap,clamp(v+offset,vec2(.001),vec2(.999))).rgb;
     float luma=dot(s,vec3(.299,.587,.114));
     float w=1.+.92*smoothstep(.45,1.25,luma);
     acc+=s*w;wSum+=w;
   }
   baseRgb=mix(baseRgb,acc/max(wSum,.001),smoothstep(.0,.28,effectiveBlur));
 }
 float line=inkAt(pixel,original.a)*(1.-effectiveBlur);
 vec3 c=baseRgb*effects.a+effects.rgb;
 c=max(vec3(0.),grade(c));
 // Soft filmic highlight shoulder preserving luminous sunset-peach & warm candle highlights.
 vec3 shoulder=.87+.13*(1.-exp(-max(vec3(0.),c-.87)/.17));
 c=mix(c,shoulder,step(.87,c));
 // Subtle warm-umber micro-crevice depth grounding (~0.10 max, never comic outlines).
 vec3 umber=mix(vec3(.045,.020,.012),vec3(.024,.016,.022),dusk);
 float inkWeight=clamp(line*mix(.11,.08,dusk),0.,.12);
 c=mix(c,min(c,umber),inkWeight);
 // Cozy warm-dusk optical lens vignette (~23% at stroll/focus, softening to ~7% in 115m bird's-eye overview).
 vec2 vig=(v-.5)*vec2(1.14,1.04);
 float vigMask=smoothstep(.28,.95,dot(vig,vig));
 vec3 vigTint=mix(vec3(.22,.13,.11),vec3(.04,.06,.11),dusk);
 float vigStrength=mix(.07,mix(.23,.22,dusk),birdFade);
 c=mix(c,c*vigTint,vigMask*vigStrength);
 gl_FragColor=vec4(c,1.);
 #include <colorspace_fragment>
}`;
function target(hdr: boolean, depth: boolean) {
  const r = new T.WebGLRenderTarget(1, 1, {
    depthBuffer: depth,
    type: hdr ? T.HalfFloatType : T.UnsignedByteType,
  });
  if (depth) r.depthTexture = new T.DepthTexture(1, 1, T.UnsignedIntType);
  return r;
}

// Project the whole viewing prism, not just its footprint at y=0. A point
// at height y on the same camera ray lies y*cot(incline) further south.
export function sunWindow(sun: T.DirectionalLight, top: number) {
  const basis = new T.Matrix4().lookAt(sun.position, sun.target.position, sun.up);
  const right = new T.Vector3().setFromMatrixColumn(basis, 0);
  const up = new T.Vector3().setFromMatrixColumn(basis, 1);
  const riseU = right.y + right.z * (cos / sin);
  const riseV = up.y + up.z * (cos / sin);
  const mid = (top + shadowFloor) / 2,
    range = top - shadowFloor;
  const { camera, mapSize } = sun.shadow;
  return (x: number, z: number, w: number, h: number) => {
    // Leave room for leaf motion, normal bias, PCF taps and half a snap step.
    const du =
      (Math.abs(right.x) * w + Math.abs(right.z) * h + Math.abs(riseU) * range + 0.2) / (mapSize.x - 10);
    const dv = (Math.abs(up.x) * w + Math.abs(up.z) * h + Math.abs(riseV) * range + 0.2) / (mapSize.y - 10);
    const u = Math.round((x * right.x + z * right.z + mid * riseU) / du);
    const v = Math.round((x * up.x + z * up.z + mid * riseV) / dv);
    // The bilinear depth comparison reaches one tap beyond the sample
    // centre. Keep the penumbra within two painted cells when zooming out.
    sun.shadow.radius = T.MathUtils.clamp(2 / (TEXELS_PER_METRE * Math.max(du, dv)) - 1, 0.65, 2.19);
    camera.left = (u - mapSize.x / 2) * du;
    camera.right = (u + mapSize.x / 2) * du;
    camera.bottom = (v - mapSize.y / 2) * dv;
    camera.top = (v + mapSize.y / 2) * dv;
    camera.updateProjectionMatrix();
  };
}

export type WebglTier = "L0" | "L1" | "L2" | "L3";

export function tierProfile(tier: WebglTier) {
  if (tier === "L0") return { shadowSize: 2048, bokehTaps: 16, softDivisor: 0 } as const;
  if (tier === "L1") return { shadowSize: 1024, bokehTaps: 8, softDivisor: 0 } as const;
  return { shadowSize: 1024, bokehTaps: 0, softDivisor: 4 } as const;
}

export interface WebglOptions {
  tier?: WebglTier;
  resolveStageScript?: StageScriptResolver;
  onAtlasReady?: () => void;
  npcAnchors?: readonly NpcVisualAnchor[];
  npcHooks?: NpcStationsRuntimeHooks;
}

export function webgl(
  source: ArtSource,
  canvas: HTMLCanvasElement,
  context: WebGL2RenderingContext,
  options?: WebglOptions,
): Backend {
  let activeTier: WebglTier = options?.tier ?? "L0";
  let profile = tierProfile(activeTier);
  const renderer = new T.WebGLRenderer({ canvas, context, antialias: false, alpha: false });
  canvas.dataset.backend = "webgl2";
  renderer.autoClear = false;
  renderer.toneMapping = T.NoToneMapping;
  renderer.shadowMap.enabled = true;
  // The local PCF shader reads unfiltered depths to soften the comparison.
  renderer.shadowMap.type = T.BasicShadowMap;
  const env = uniforms(),
    kit = new Kit(palette(source), env);
  const scene = kit.solid,
    cam = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 132);
  const hemi = new T.HemisphereLight(0xfff6eb, 0x7e8976, 1.7);
  const sun = new T.DirectionalLight(0xffedd2, 3.25);
  sun.position.copy(sunOffset).multiplyScalar(3.4);
  sun.castShadow = true;
  const shadow = sun.shadow.camera;
  shadow.near = 0.2;
  shadow.far = 285;
  sun.shadow.mapSize.setScalar(profile.shadowSize);
  sun.shadow.bias = -0.0001;
  sun.shadow.normalBias = 0.022;
  scene.add(sun, hemi);
  terrain(kit);
  const rivers = watershed(kit);
  copses(kit);
  terraces(kit);
  const crystal = machines(kit);
  if (options?.resolveStageScript) {
    kit.zone("study", () => {
      mountStageActors(kit, crystal, options.resolveStageScript!);
    });
  }
  forest(kit);
  people(kit, source.companions, { hasNpcRig: Boolean(options?.npcAnchors?.length) });
  park(kit, source.workshops);
  mountVillageProps(kit, {
    ...(options?.onAtlasReady ? { onTextureReady: options.onAtlasReady } : {}),
    includeSettlement: true,
  });
  mountStorybookVillage(kit, {
    ...(options?.onAtlasReady ? { onAtlasReady: options.onAtlasReady } : {}),
  });
  mountFerrySkiff(kit);
  const npcRig = createDynamicNpcStationRig(
    kit,
    { companions: source.companions, workshops: source.workshops },
    options?.npcHooks,
  );
  if (options?.npcAnchors && options.npcAnchors.length > 0) {
    npcRig.setAnchors(options.npcAnchors);
  }
  const haloDepth = motes(kit, cam.far - cam.near);
  kit.finish();
  const fitShadow = sunWindow(sun, kit.shadowTop);
  const hdr = !!context.getExtension("EXT_color_buffer_float");
  const surfaces = () => ({
    background: target(hdr, true),
    main: target(hdr, true),
    soft: target(hdr, false),
  });
  const primary = surfaces();
  const { background, main, soft } = primary;
  const dims = new T.Vector2(),
    lens = new T.Vector4();
  const water = waters(env, background, dims, rivers);
  const quad = new T.PlaneGeometry(2, 2),
    full = new T.Scene(),
    identity = new T.Camera();
  function post(fragmentShader: string, rt: T.WebGLRenderTarget, write = false) {
    return new T.ShaderMaterial({
      vertexShader,
      fragmentShader,
      depthTest: write,
      depthWrite: write,
      depthFunc: T.AlwaysDepth,
      uniforms: {
        ...env,
        colorMap: { value: rt.texture },
        depthMap: { value: rt.depthTexture },
        softMap: { value: soft.texture },
        inkMap: { value: background.texture },
        dims: { value: dims },
        lens: { value: lens },
        bokehTaps: { value: profile.bokehTaps },
      },
    });
  }
  const blit = post(copy, background, true),
    atmosphere = post(optics, main),
    output = post(final, main);
  const screen = new T.Mesh(quad, blit);
  screen.frustumCulled = false;
  full.add(screen);
  let cold = true;

  // Non-blocking WebGL2 GPU frame timer query ring so gpuFuse detects GPU-bound integrated GPUs
  // without ever stalling the driver pipeline via gl.finish().
  const timerExt = context.getExtension("EXT_disjoint_timer_query_webgl2") as {
    readonly TIME_ELAPSED_EXT: number;
    readonly GPU_DISJOINT_EXT: number;
  } | null;
  const pendingTimerQueries: WebGLQuery[] = [];
  let latestGpuMs: number | null = null;
  function pollGpuTimers() {
    if (!timerExt || !pendingTimerQueries.length) return;
    if (context.getParameter(timerExt.GPU_DISJOINT_EXT)) {
      latestGpuMs = null;
      while (pendingTimerQueries.length) {
        const q = pendingTimerQueries.shift()!;
        context.deleteQuery(q);
      }
      return;
    }
    while (pendingTimerQueries.length) {
      const head = pendingTimerQueries[0]!;
      const available = context.getQueryParameter(head, context.QUERY_RESULT_AVAILABLE);
      if (!available) break;
      pendingTimerQueries.shift();
      const ns = Number(context.getQueryParameter(head, context.QUERY_RESULT));
      context.deleteQuery(head);
      if (Number.isFinite(ns) && ns > 0) latestGpuMs = ns / 1e6;
    }
  }

  function pass(rt: T.WebGLRenderTarget | null, m: T.ShaderMaterial) {
    renderer.setRenderTarget(rt);
    screen.material = m;
    renderer.render(full, identity);
  }
  function copyBackgroundToMain(width: number, height: number) {
    // Ensure Three.js has allocated main's underlying WebGLFramebuffer before native DMA blit.
    renderer.setRenderTarget(main);
    const bgProps = renderer.properties.get(background) as { __webglFramebuffer?: WebGLFramebuffer | null };
    const mainProps = renderer.properties.get(main) as { __webglFramebuffer?: WebGLFramebuffer | null };
    const srcFbo = bgProps.__webglFramebuffer;
    const dstFbo = mainProps.__webglFramebuffer;
    const stateWithBind = renderer.state as unknown as {
      bindFramebuffer?: (target: number, framebuffer: WebGLFramebuffer | null) => void;
    };
    if (srcFbo && dstFbo && typeof stateWithBind.bindFramebuffer === "function") {
      stateWithBind.bindFramebuffer(context.READ_FRAMEBUFFER, srcFbo);
      stateWithBind.bindFramebuffer(context.DRAW_FRAMEBUFFER, dstFbo);
      context.blitFramebuffer(
        0,
        0,
        width,
        height,
        0,
        0,
        width,
        height,
        context.COLOR_BUFFER_BIT | context.DEPTH_BUFFER_BIT,
        context.NEAREST,
      );
      stateWithBind.bindFramebuffer(context.READ_FRAMEBUFFER, dstFbo);
      stateWithBind.bindFramebuffer(context.FRAMEBUFFER, dstFbo);
      return;
    }
    pass(main, blit);
  }
  function fitTargets(
    { background, main, soft }: ReturnType<typeof surfaces>,
    width: number,
    height: number,
  ) {
    dims.set(width, height);
    const divisor = profile.softDivisor || (width * height > 2_500_000 ? 3 : 2);
    const softW = Math.ceil(width / divisor);
    const softH = Math.ceil(height / divisor);
    if (background.width !== width || background.height !== height) {
      background.setSize(width, height);
      main.setSize(width, height);
    }
    if (soft.width !== softW || soft.height !== softH) {
      soft.setSize(softW, softH);
    }
  }
  function panel(frame: Frame, origin: number, width: number, top = 0, height = canvas.height) {
    fitTargets(primary, width, height);
    if (cold) {
      // Issue all shader links together before the first draw waits for
      // uniforms. A trip upriver must not discover a new material mid-pan.
      renderer.setRenderTarget(background);
      renderer.compile(scene, cam);
      renderer.compile(kit.air, cam);
      renderer.compile(water.scene, cam);
      for (const effect of [blit, atmosphere, output]) {
        if (effect === output) renderer.setRenderTarget(null);
        screen.material = effect;
        renderer.compile(full, identity);
      }
      cold = false;
    }
    water.bind(background);
    haloDepth.value = background.depthTexture;
    for (const pass of [blit, atmosphere, output]) {
      const input = pass === blit ? background : main;
      pass.uniforms.colorMap!.value = input.texture;
      pass.uniforms.depthMap!.value = input.depthTexture;
      pass.uniforms.softMap!.value = soft.texture;
      pass.uniforms.inkMap!.value = background.texture;
    }
    const { view: v, night } = frame;
    const w = v.w / v.z / UNIT,
      h = v.h / v.z / UNIT;
    const x = (v.x - WORLD_W / 2) / UNIT + w / 2,
      z = ((v.y - WORLD_H / 2) / UNIT + h / 2) / sin;
    lens.set(x, -z * sin, w, h);
    cam.left = -w / 2;
    cam.right = w / 2;
    cam.top = h / 2;
    cam.bottom = -h / 2;
    // Translate in the image plane. Keeping the camera's depth fixed also
    // keeps the depth of every static face independent of north/south pans.
    const distance = 66 - z * cos;
    cam.position.set(x, distance * sin, z + distance * cos);
    cam.lookAt(x, 0, z);
    cam.updateProjectionMatrix();
    const sx = dims.x / w,
      sy = dims.y / h;
    const px = -x * sx,
      py = z * sin * sy;
    env.townGrid.value.set(sx, sy, px - Math.round(px), py - Math.round(py));
    env.townOrigin.value.set(Math.round(px), Math.round(py), 2 / dims.x, 2 / dims.y);
    fitShadow(x, z, w, h / sin);
    hemi.color.setHex(night ? 0x91afe2 : 0xffe4c6);
    hemi.groundColor.setHex(night ? 0x465889 : 0x624e4d);
    hemi.intensity = night ? 0.816 : 1.26;
    sun.color.setHex(night ? 0x9cbbeb : 0xffc88a);
    sun.intensity = night ? 1.05 : 3.42;
    kit.update(frame);
    renderer.setRenderTarget(background);
    renderer.setClearColor(0x20392f);
    renderer.clear();
    renderer.render(scene, cam);
    copyBackgroundToMain(width, height);
    renderer.render(water.scene, cam);
    renderer.render(kit.air, cam);
    pass(soft, atmosphere);
    // Render the complete depth/optics chain in panel-local coordinates.
    // Only the final composite shares the default framebuffer.
    renderer.setRenderTarget(null);
    renderer.setViewport(origin, top, width, height);
    renderer.setScissor(origin, top, Math.min(width, canvas.width - origin), height);
    renderer.setScissorTest(width !== canvas.width);
    screen.material = output;
    renderer.render(full, identity);
    renderer.setScissorTest(false);
  }
  return {
    canvas,
    resize(w, h, dpr) {
      const width = Math.max(1, Math.round(w * dpr)),
        height = Math.max(1, Math.round(h * dpr));
      if (width !== canvas.width || height !== canvas.height) renderer.setSize(width, height, false);
    },
    draw(frame, twin) {
      pollGpuTimers();
      let activeQuery: WebGLQuery | null = null;
      if (timerExt && !cold && pendingTimerQueries.length < 4) {
        activeQuery = context.createQuery();
        if (activeQuery) context.beginQuery(timerExt.TIME_ELAPSED_EXT, activeQuery);
      }
      const width = twin ? Math.ceil(canvas.width / 2) : canvas.width;
      panel(frame, 0, width);
      // An odd canvas leaves the right lens one pixel narrower. Clip its
      // last column instead of reallocating all targets twice per frame.
      if (twin) panel(twin, width, width);
      if (timerExt && activeQuery) {
        context.endQuery(timerExt.TIME_ELAPSED_EXT);
        pendingTimerQueries.push(activeQuery);
      }
    },
    lastGpuFrameMs: () => {
      const ms = latestGpuMs;
      latestGpuMs = null;
      return ms;
    },
    setTier(nextTier) {
      if (nextTier === activeTier) return;
      activeTier = nextTier;
      profile = tierProfile(nextTier);
      output.uniforms.bokehTaps!.value = profile.bokehTaps;
      if (sun.shadow.mapSize.x !== profile.shadowSize || sun.shadow.mapSize.y !== profile.shadowSize) {
        sun.shadow.mapSize.setScalar(profile.shadowSize);
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
    },
    setNpcAnchors(anchors) {
      npcRig.setAnchors(anchors);
    },
    dispose(lose = true) {
      while (pendingTimerQueries.length) {
        const q = pendingTimerQueries.shift()!;
        if (!context.isContextLost()) context.deleteQuery(q);
      }
      npcRig.dispose();
      water.dispose();
      kit.dispose();
      sun.shadow.dispose();
      for (const res of [blit, atmosphere, output, quad, ...Object.values(primary)]) res.dispose();
      renderer.dispose();
      if (lose) renderer.forceContextLoss();
      if (lose) canvas.width = canvas.height = 1;
    },
  };
}
