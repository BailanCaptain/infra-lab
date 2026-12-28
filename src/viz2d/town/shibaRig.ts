import * as T from "three";
import { createShibaClock, evaluateShibaCompanion, SHIBA_GREET_COORD } from "../../sim/town/shibaCompanion";
import type { SeatAnchor } from "../../sim/town/storybookWorld";
import { cos, east, height, incline, sin, south } from "../../sim/town/world";
import { pixelFilter, spriteShader } from "./atlas";
import { lambertLamps, lampUniforms } from "./lanterns";
import { buildNpcPaperdollPixels, packPaperdollAtlas } from "./npcPaperdoll";
import { NPC_OUTFIT_PALETTES } from "./npcStations";
import { createContactOvalMaterial, getKitCompanionsSheet } from "./people";
import type { Kit } from "./scene";
import { CHAR_TEXELS_PER_METRE, companions, TEXELS_PER_METRE } from "./texels";

const CELL_W = 46;
const CELL_H = 42;
const FRAME_COUNT = 9;
const STRIP_W = CELL_W * FRAME_COUNT;

const PAL: Readonly<Record<string, readonly [number, number, number]>> = {
  O: [40, 28, 25], // warm dark umber outline (>= 25/255, zero dead black)
  F: [222, 134, 62], // cinnamon Shiba fur
  D: [186, 102, 44], // shaded flank fur
  H: [242, 166, 92], // sunlit fur highlight
  C: [250, 240, 218], // cream urajiro belly, cheeks, muzzle, tail tip & paws
  E: [42, 29, 28], // dark berry eye
  W: [255, 252, 245], // 1px eye catchlight
  N: [48, 34, 32], // nose tip
  R: [198, 68, 52], // red collar
  G: [246, 202, 92], // brass collar bell
};

function putRect(
  buf: Uint8ClampedArray,
  x0: number,
  y0: number,
  w: number,
  h: number,
  col: readonly [number, number, number],
): void {
  for (let y = y0; y < y0 + h; y++) {
    if (y < 0 || y >= CELL_H) continue;
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || x >= CELL_W) continue;
      const i = (y * CELL_W + x) * 4;
      buf[i] = col[0];
      buf[i + 1] = col[1];
      buf[i + 2] = col[2];
      buf[i + 3] = 255;
    }
  }
}

function outlineSilhouette(buf: Uint8ClampedArray): void {
  const copy = new Uint8ClampedArray(buf);
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const;
  for (let y = 1; y < CELL_H - 1; y++) {
    for (let x = 1; x < CELL_W - 1; x++) {
      const i = (y * CELL_W + x) * 4;
      if (copy[i + 3]! > 0) continue;
      for (const [dx, dy] of dirs) {
        if (copy[((y + dy) * CELL_W + (x + dx)) * 4 + 3]! > 0) {
          buf[i] = PAL.O![0];
          buf[i + 1] = PAL.O![1];
          buf[i + 2] = PAL.O![2];
          buf[i + 3] = 255;
          break;
        }
      }
    }
  }
}

function putOval(
  buf: Uint8ClampedArray,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  col: readonly [number, number, number],
): void {
  const x0 = Math.floor(cx - rx);
  const x1 = Math.ceil(cx + rx);
  const y0 = Math.floor(cy - ry);
  const y1 = Math.ceil(cy + ry);
  for (let y = y0; y <= y1; y++) {
    if (y < 1 || y >= CELL_H - 1) continue;
    for (let x = x0; x <= x1; x++) {
      if (x < 1 || x >= CELL_W - 1) continue;
      const nx = (x - cx) / Math.max(0.5, rx);
      const ny = (y - cy) / Math.max(0.5, ry);
      if (nx * nx + ny * ny <= 1.0) {
        const i = (y * CELL_W + x) * 4;
        buf[i] = col[0];
        buf[i + 1] = col[1];
        buf[i + 2] = col[2];
        buf[i + 3] = 255;
      }
    }
  }
}

/**
 * Draws 1 of 9 expressive 76-texels/m (46x42px = 0.61m x 0.55m) organic chibi Shiba Inu frames:
 * 0..3: 4-beat lateral walk (`RH -> RF -> LH -> LF`), 4: sniff nose-down,
 * 5: seated/greet wag-A, 6: seated/greet head-tilt wag-B,
 * 7: standing closed-eye blink, 8: seated closed-eye blink.
 */
function drawShibaFrame(frameIdx: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(CELL_W * CELL_H * 4);
  const sitting = frameIdx === 5 || frameIdx === 6 || frameIdx === 8;
  const sniffing = frameIdx === 4;
  const blinking = frameIdx === 7 || frameIdx === 8;
  const wagAlt = frameIdx === 1 || frameIdx === 3 || frameIdx === 6;
  const headOffY = sniffing ? 4 : frameIdx === 6 ? -1 : 0;
  const headOffX = sniffing ? 2 : 0;

  // Donut-curled fluffy Shiba tail with cream tip
  const tx = sitting ? 10 : 9;
  const ty = sitting ? (wagAlt ? 20 : 22) : wagAlt ? 14 : 16;
  putOval(buf, tx, ty, 4.2, 4.2, PAL.F!);
  putOval(buf, tx - (wagAlt ? 1 : 0), ty - 1.5, 2.5, 2.0, PAL.C!);
  putRect(buf, tx, ty, 1, 1, PAL.D!);

  if (sitting) {
    putOval(buf, 18, 28, 7.5, 7.5, PAL.F!);
    putOval(buf, 16, 30, 5.2, 5.2, PAL.D!);
    putOval(buf, 24, 25, 5.5, 6.8, PAL.F!);
    putOval(buf, 26, 26, 3.8, 5.5, PAL.C!);
    putRect(buf, 15, 35, 6, 3, PAL.C!);
    putRect(buf, 24, 31, 4, 7, PAL.F!);
    putRect(buf, 24, 36, 5, 3, PAL.C!);
  } else {
    const legLift = [
      frameIdx === 0 ? 3 : 0, // RH
      frameIdx === 2 ? 3 : 0, // LH
      frameIdx === 1 ? 3 : 0, // RF
      frameIdx === 3 ? 3 : 0, // LF
    ];
    const legX = [12, 16, 25, 29];
    for (let l = 0; l < 4; l++) {
      const lx = legX[l]! + (frameIdx < 4 && l % 2 === frameIdx % 2 ? 1 : 0);
      const ly = 28 - legLift[l]!;
      putRect(buf, lx, ly, 4, 8, l % 2 === 1 ? PAL.D! : PAL.F!);
      putRect(buf, lx, ly + 8, 4, 3, PAL.C!);
    }
    const bodyY = frameIdx === 1 || frameIdx === 3 ? 21 : 22;
    putOval(buf, 21, bodyY, 10.5, 6.2, PAL.F!);
    putOval(buf, 21, bodyY - 2.8, 8.5, 2.2, PAL.H!);
    putOval(buf, 22, bodyY + 3.2, 8.2, 2.8, PAL.C!);
  }

  // Rounded Shiba head, pointed triangular ears, red bell collar, chubby cream cheeks & 3x3 sparkling eyes
  const hx = 28 + headOffX;
  const hy = (sitting ? 13 : 15) + headOffY;
  putRect(buf, hx - 4, hy + 6, 9, 2, PAL.R!);
  putRect(buf, hx + 2, hy + 7, 3, 3, PAL.G!);

  // Pointed triangular ears
  for (let ey = 0; ey < 5; ey++) {
    putRect(buf, hx - 5 + Math.floor(ey * 0.3), hy - 9 + ey, 2 + Math.floor(ey * 0.6), 1, PAL.D!);
    putRect(buf, hx + 1 - Math.floor(ey * 0.3), hy - 9 + ey, 2 + Math.floor(ey * 0.6), 1, PAL.F!);
  }
  putRect(buf, hx + 2, hy - 7, 2, 2, PAL.C!);

  putOval(buf, hx, hy, 7.2, 6.2, PAL.F!);
  putOval(buf, hx - 1, hy - 3.2, 5.2, 2.0, PAL.H!);
  putOval(buf, hx + 3.5, hy + 2.2, 5.2, 3.6, PAL.C!);
  putRect(buf, hx + 7, hy + 1, 2, 2, PAL.N!);
  putRect(buf, hx + 1, hy - 2, 2, 1, PAL.C!); // cute Shiba brow pip

  if (blinking) {
    putRect(buf, hx + 1, hy + 1, 4, 1, PAL.O!);
  } else {
    putRect(buf, hx + 2, hy - 1, 3, 3, PAL.E!);
    putRect(buf, hx + 2, hy - 1, 1, 1, PAL.W!);
  }

  outlineSilhouette(buf);
  return buf;
}

function buildShibaStripTexture(): T.DataTexture {
  const out = new Uint8Array(STRIP_W * CELL_H * 4);
  for (let f = 0; f < FRAME_COUNT; f++) {
    const cell = drawShibaFrame(f);
    for (let yTop = 0; yTop < CELL_H; yTop++) {
      const outRow = CELL_H - 1 - yTop;
      const srcOff = yTop * CELL_W * 4;
      const dstOff = (outRow * STRIP_W + f * CELL_W) * 4;
      out.set(cell.subarray(srcOff, srcOff + CELL_W * 4), dstOff);
    }
  }
  const tex = new T.DataTexture(out, STRIP_W, CELL_H, T.RGBAFormat);
  tex.colorSpace = T.SRGBColorSpace;
  pixelFilter(tex);
  return tex;
}

const shibaSteadyPCF = `#include <shadowmap_pars_fragment>
#if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_BASIC) && !defined(getShadow)
float shibaShadow(sampler2D depths, vec2 size, float intensity, float bias, float radius, vec4 coord){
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
#define getShadow shibaShadow
#endif
`;

const MAX_SEATED_SLOTS = 32;

function createSeatedAtlasMaterials(
  k: Kit,
  map: T.Texture,
  uSeatFrames: { value: Float32Array },
  lampTexUniform: { value: T.DataTexture },
) {
  const bodyMat = new T.MeshLambertMaterial({
    map,
    side: T.DoubleSide,
    depthWrite: true,
    depthTest: true,
    alphaTest: 0.46,
  });
  bodyMat.customProgramCacheKey = () => "seated-atlas-hd2d-v2";
  bodyMat.onBeforeCompile = (s) => {
    s.uniforms.dusk = k.env.dusk;
    s.uniforms.townGrid = k.env.townGrid;
    s.uniforms.townOrigin = k.env.townOrigin;
    s.uniforms.townLamps = lampTexUniform;
    s.uniforms.lampTime = k.env.t;
    s.uniforms.lampNight = k.env.dusk;
    s.uniforms.uSeatFrames = uSeatFrames;
    s.vertexShader =
      `attribute vec4 aSeatRect;\nattribute vec2 aSeatMeta;\nvarying vec2 vSeatUv;\nvarying vec4 vSeatRect;\nvarying vec2 vSeatAnim;\nvarying vec3 lampPoint;\nuniform vec4 townGrid,townOrigin;\nuniform float uSeatFrames[${MAX_SEATED_SLOTS}];\n` +
      s.vertexShader
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
           vSeatUv=uv;
           vSeatRect=aSeatRect;
           float rawF=uSeatFrames[int(aSeatMeta.x+0.5)];
           float flip=rawF<-.5?1.:aSeatMeta.y;
           float fIdx=rawF<-.5?(-rawF-1.):rawF;
           vSeatAnim=vec2(fIdx,flip);`,
        )
        .replace(
          "#include <normal_vertex>",
          "#include <normal_vertex>\nvNormal=normalize(mix(vec3(0.,0.,1.),vNormal,.36));",
        )
        .replace(
          "#include <shadowmap_vertex>",
          `#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
             vec3 sunN=inverseTransformDirection(transformedNormal,viewMatrix);
             if ((directionalShadowMatrix[0]*vec4(sunN,0.)).z>0.) sunN=-sunN;
             transformedNormal=mat3(viewMatrix)*sunN;
           #endif
           #include <shadowmap_vertex>`,
        )
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
           vec3 seatW=(modelMatrix*vec4(transformed,1.)).xyz;
           lampPoint=seatW;
           if(townOrigin.z>0.){
             vec2 p=(mat3(viewMatrix)*seatW).xy*townGrid.xy+townGrid.zw;
             gl_Position.xy=(round(p*256.)/256.+townOrigin.xy)*townOrigin.zw;
           }`,
        );
    const mapped = spriteShader(s.fragmentShader).replace(
      "diffuseColor*=cutout(spriteAt(map,vMapUv));",
      `float cx=vSeatAnim.y>.5?(1.-vSeatUv.x):vSeatUv.x;
       vec2 atlasUv=vec2(vSeatRect.x+(vSeatAnim.x+cx)*vSeatRect.z,vSeatRect.y+vSeatUv.y*vSeatRect.w);
       diffuseColor*=cutout(spriteAt(map,atlasUv));`,
    );
    s.fragmentShader =
      `uniform float dusk;\nvarying vec2 vSeatUv;\nvarying vec4 vSeatRect;\nvarying vec2 vSeatAnim;\n${lampUniforms}\n` +
      mapped
        .replace("#include <shadowmap_pars_fragment>", shibaSteadyPCF)
        .replace("#include <lights_fragment_begin>", lambertLamps)
        .replace(
          "#include <opaque_fragment>",
          `float footAO=mix(.68,1.,smoothstep(0.,.22,vSeatUv.y));
           vec3 skyBounce=diffuseColor.rgb*mix(vec3(.22,.19,.16),vec3(.16,.20,.28),dusk);
           outgoingLight=(outgoingLight*.96+skyBounce)*footAO;
           outgoingLight/=1.+.50*max(vec3(0.),outgoingLight-.86);
           outgoingLight=max(outgoingLight,mix(vec3(.020,.017,.018),vec3(.015,.018,.026),dusk));
           #include <opaque_fragment>
           gl_FragColor.a=1.;`,
        );
  };

  const depthMat = new T.MeshDepthMaterial({
    depthPacking: T.RGBADepthPacking,
    side: T.DoubleSide,
    map,
    alphaTest: 0.46,
  });
  depthMat.customProgramCacheKey = () => "seated-atlas-hd2d-depth-v2";
  depthMat.onBeforeCompile = (s) => {
    s.uniforms.uSeatFrames = uSeatFrames;
    s.vertexShader =
      `attribute vec4 aSeatRect;\nattribute vec2 aSeatMeta;\nvarying vec2 vSeatUv;\nvarying vec4 vSeatRect;\nvarying vec2 vSeatAnim;\nuniform float uSeatFrames[${MAX_SEATED_SLOTS}];\n` +
      s.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         vSeatUv=uv;
         vSeatRect=aSeatRect;
         float rawF=uSeatFrames[int(aSeatMeta.x+0.5)];
         float flip=rawF<-.5?1.:aSeatMeta.y;
         float fIdx=rawF<-.5?(-rawF-1.):rawF;
         vSeatAnim=vec2(fIdx,flip);`,
      );
    s.fragmentShader =
      "varying vec2 vSeatUv;\nvarying vec4 vSeatRect;\nvarying vec2 vSeatAnim;\n" +
      spriteShader(s.fragmentShader).replace(
        "diffuseColor*=cutout(spriteAt(map,vMapUv));",
        `float cx=vSeatAnim.y>.5?(1.-vSeatUv.x):vSeatUv.x;
         vec2 atlasUv=vec2(vSeatRect.x+(vSeatAnim.x+cx)*vSeatRect.z,vSeatRect.y+vSeatUv.y*vSeatRect.w);
         diffuseColor.a*=spriteAt(map,atlasUv).a;`,
      );
  };
  return { bodyMat, depthMat };
}

export function mountShibaCompanion3D(k: Kit): void {
  const stripTex = buildShibaStripTexture();
  const lampTexUniform = { value: k.getLampTextureOrFallback() };
  const localClock = createShibaClock();

  const shibaFrames = new Float32Array(MAX_SEATED_SLOTS);
  const uSeatFrames = { value: shibaFrames };
  const invFrames = 1 / FRAME_COUNT;

  const geo = new T.PlaneGeometry(1, 1, 6, 8).translate(0, 0.5, 0);
  geo.name = "npc:shiba_xiao_chai";
  const uv = geo.getAttribute("uv");
  const pos = geo.getAttribute("position");
  const seatRects = new Float32Array(uv.count * 4);
  const seatMeta = new Float32Array(uv.count * 2);
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, pos.getX(i) + 0.5, pos.getY(i));
    seatRects[i * 4] = 0;
    seatRects[i * 4 + 1] = 0;
    seatRects[i * 4 + 2] = invFrames;
    seatRects[i * 4 + 3] = 1;
    seatMeta[i * 2] = 0;
    seatMeta[i * 2 + 1] = 0;
  }
  uv.needsUpdate = true;
  geo.setAttribute("aSeatRect", new T.BufferAttribute(seatRects, 4));
  geo.setAttribute("aSeatMeta", new T.BufferAttribute(seatMeta, 2));

  const { bodyMat, depthMat } = createSeatedAtlasMaterials(k, stripTex, uSeatFrames, lampTexUniform);

  const widthM = CELL_W / CHAR_TEXELS_PER_METRE;
  const heightM = CELL_H / CHAR_TEXELS_PER_METRE;
  const baseY = height(SHIBA_GREET_COORD.x, SHIBA_GREET_COORD.z);
  const mesh = new T.Mesh(geo, bodyMat);
  mesh.customDepthMaterial = depthMat;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.rotation.set(-incline, 0, 0);
  mesh.scale.set(widthM, heightM, 1);
  mesh.position.set(SHIBA_GREET_COORD.x, baseY, SHIBA_GREET_COORD.z);
  k.solid.add(mesh);

  const contactGeo = new T.PlaneGeometry(1, 1);
  const contactMat = createContactOvalMaterial(0.64);
  const contactDisc = new T.InstancedMesh(contactGeo, contactMat, 1);
  contactDisc.matrixAutoUpdate = contactDisc.matrixWorldAutoUpdate = false;
  contactDisc.frustumCulled = false;
  const contactDummy = new T.Object3D();
  contactDummy.rotation.x = -Math.PI / 2;
  contactDummy.scale.set(26 / TEXELS_PER_METRE, 12 / TEXELS_PER_METRE, 1);
  contactDummy.position.set(SHIBA_GREET_COORD.x, baseY + 0.014, SHIBA_GREET_COORD.z);
  contactDummy.updateMatrix();
  contactDisc.setMatrixAt(0, contactDummy.matrix);
  contactDisc.instanceMatrix.setUsage(T.DynamicDrawUsage);
  contactDisc.instanceMatrix.needsUpdate = true;
  k.air.add(contactDisc);

  // Floating pixel purr-hearts when petting Xiao Chai in RPG dialogue (P2-7).
  const heartPivots = Array.from({ length: 3 }, (_, hi) => {
    const p = k.pivot(SHIBA_GREET_COORD.x, -24, SHIBA_GREET_COORD.z);
    k.box(k.glow, hi % 2 === 0 ? 0xff7b9c : 0xffb3c6, 0, 0, 0, 0.08, 0.08, 0.05, 0, 0, Math.PI / 4, p);
    return p;
  });
  let lastHeartCount = 0;
  let heartBorn = -99;
  let lastContactX: number = SHIBA_GREET_COORD.x;
  let lastContactY: number = baseY + 0.014;
  let lastContactZ: number = SHIBA_GREET_COORD.z;

  k.motion.push(({ state, reduced, shiba, ambientTime, propPatch, activeNpcId }) => {
    const sharedLamps = k.getLampTexture();
    if (sharedLamps) lampTexUniform.value = sharedLamps;
    const t = ambientTime ?? state.time;
    const hero = state.residents[0]!;
    const sample = shiba ?? evaluateShibaCompanion(reduced ? 0 : t, east(hero), south(hero), localClock);
    mesh.position.set(sample.x, sample.y, sample.z);
    mesh.rotation.set(-incline, 0, 0);
    const cy = sample.y + 0.014;
    if (
      Math.abs(sample.x - lastContactX) > 1e-4 ||
      Math.abs(cy - lastContactY) > 1e-4 ||
      Math.abs(sample.z - lastContactZ) > 1e-4
    ) {
      contactDummy.position.set(sample.x, cy, sample.z);
      contactDummy.updateMatrix();
      contactDisc.setMatrixAt(0, contactDummy.matrix);
      contactDisc.instanceMatrix.needsUpdate = true;
      lastContactX = sample.x;
      lastContactY = cy;
      lastContactZ = sample.z;
    }

    const seatedBehavior = sample.behavior === "sit_wag" || sample.behavior === "greet";
    let frame = 0;
    if (sample.blinkClosed) {
      frame = seatedBehavior ? 8 : 7;
    } else if (sample.behavior === "trot") {
      frame = sample.gaitFrame;
    } else if (sample.behavior === "sniff") {
      frame = sample.sniffStep > 0 ? 4 : 0;
    } else {
      const wagBit = sample.tailWagPhase >= 0.5 || sample.headTiltStep > 0;
      frame = wagBit ? 6 : 5;
    }
    shibaFrames[0] = sample.facing === "left" ? -(frame + 1) : frame;

    const hearts = activeNpcId === "npc-a5-shiba" ? (propPatch?.purrHearts ?? 0) : 0;
    if (hearts > lastHeartCount) heartBorn = t;
    lastHeartCount = hearts;
    const age = t - heartBorn;
    const alive = hearts > 0 && age >= 0 && age < 1.35;
    for (let hi = 0; hi < heartPivots.length; hi++) {
      const hp = heartPivots[hi]!;
      if (!alive) {
        hp.position.y = -24;
        hp.scale.setScalar(0.0001);
        continue;
      }
      const u = Math.max(0, Math.min(1, (age - hi * 0.12) / 1.05));
      const vis = u > 0 && u < 1;
      hp.position.set(
        sample.x + (hi - 1) * 0.14 + (reduced ? 0 : Math.sin(u * 6 + hi) * 0.035),
        sample.y + 0.52 + u * 0.52,
        sample.z,
      );
      hp.scale.setScalar(vis ? Math.sin(u * Math.PI) * 1.1 : 0.0001);
    }
  });

  k.onDispose(() => {
    k.solid.remove(mesh);
    k.air.remove(contactDisc);
    contactDisc.dispose();
    geo.dispose();
    bodyMat.dispose();
    depthMat.dispose();
    stripTex.dispose();
    contactGeo.dispose();
    contactMat.dispose();
  });
}

const SEAT_W = 36;
const SEAT_H = 58;
const SEAT_STRIP_W = SEAT_W * 4;

const SEAT_TUNICS: readonly (readonly [
  readonly [number, number, number],
  readonly [number, number, number],
])[] = [
  [
    [76, 124, 92],
    [56, 94, 70],
  ], // sage herb
  [
    [66, 98, 146],
    [48, 72, 112],
  ], // royal cobalt
  [
    [168, 84, 62],
    [128, 62, 46],
  ], // terracotta
  [
    [182, 134, 58],
    [142, 102, 42],
  ], // warm ochre
  [
    [112, 78, 118],
    [84, 56, 90],
  ], // dusk plum
  [
    [58, 112, 112],
    [42, 84, 86],
  ], // pine teal
];

function fillBox(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  bw: number,
  bh: number,
  col: readonly [number, number, number],
): void {
  for (let y = y0; y < y0 + bh; y++) {
    if (y < 0 || y >= h) continue;
    for (let x = x0; x < x0 + bw; x++) {
      if (x < 0 || x >= w) continue;
      const i = (y * w + x) * 4;
      buf[i] = col[0];
      buf[i + 1] = col[1];
      buf[i + 2] = col[2];
      buf[i + 3] = 255;
    }
  }
}

function outlineSeatBuffer(buf: Uint8ClampedArray): void {
  const copy = new Uint8ClampedArray(buf);
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const;
  for (let y = 1; y < SEAT_H - 1; y++) {
    for (let x = 1; x < SEAT_W - 1; x++) {
      const i = (y * SEAT_W + x) * 4;
      if (copy[i + 3]! > 0) continue;
      for (const [dx, dy] of dirs) {
        if (copy[((y + dy) * SEAT_W + (x + dx)) * 4 + 3]! > 0) {
          buf[i] = 38;
          buf[i + 1] = 27;
          buf[i + 2] = 24;
          buf[i + 3] = 255;
          break;
        }
      }
    }
  }
}

function buildSeatedVillagerPixels(
  k: Kit,
  seat: SeatAnchor,
  idx: number,
): { pixels: Uint8Array; stripW: number; cellW: number; cellH: number; widthM: number; heightM: number } {
  const compSheet = getKitCompanionsSheet(k);
  if (compSheet && compSheet.width > 0) {
    const poseKey =
      seat.activity === "angler"
        ? idx % 2 === 0
          ? "side_idle"
          : "scholar_side_idle"
        : seat.activity === "read"
          ? idx % 2 === 0
            ? "scholar_notes"
            : "scholar_down_idle"
          : idx % 2 === 0
            ? "scholar_down_idle"
            : "down_idle";
    const frame = companions.frames[poseKey];
    const palette = NPC_OUTFIT_PALETTES[(idx + 1) % NPC_OUTFIT_PALETTES.length]!;
    const headgear =
      seat.activity === "angler" || seat.id === "seat-a3-pergola-tea"
        ? "straw_hat"
        : seat.activity === "tea"
          ? "scarf"
          : "none";
    const handProp = seat.activity === "tea" ? "teacup" : seat.activity === "read" ? "ledger" : "none";
    const recipe = seat.activity === "tea" ? "tea" : seat.activity === "read" ? "read" : "watch";
    const built = buildNpcPaperdollPixels({
      source: compSheet,
      rect: frame.rect,
      mirror: false,
      dye: palette,
      headgear,
      handProp,
      recipe,
    });
    return {
      pixels: built.pixels,
      stripW: built.stripW,
      cellW: built.cellW,
      cellH: built.cellH,
      widthM: built.widthMetres,
      heightM: built.heightMetres,
    };
  }

  const [tunicHi, tunicLo] = SEAT_TUNICS[idx % SEAT_TUNICS.length]!;
  const skin: readonly [number, number, number] = idx % 2 === 0 ? [238, 194, 160] : [230, 182, 146];
  const hair: readonly [number, number, number] = idx % 3 === 0 ? [92, 58, 40] : [68, 48, 38];
  const pants: readonly [number, number, number] = [74, 62, 54];
  const boot: readonly [number, number, number] = [52, 38, 32];
  const out = new Uint8Array(SEAT_STRIP_W * SEAT_H * 4);

  for (let f = 0; f < 4; f++) {
    const buf = new Uint8ClampedArray(SEAT_W * SEAT_H * 4);
    const breathUp = f === 1 || f === 3 ? -1 : 0;
    const blink = f === 2;
    const action = f === 3;
    const sideProfile = seat.activity === "angler";

    fillBox(buf, SEAT_W, SEAT_H, 13, 45, 4, 9, pants);
    fillBox(buf, SEAT_W, SEAT_H, 19, 45, 4, 9, pants);
    fillBox(buf, SEAT_W, SEAT_H, 13, 53, 4, 3, boot);
    fillBox(buf, SEAT_W, SEAT_H, 19, 53, 4, 3, boot);
    fillBox(buf, SEAT_W, SEAT_H, 12, 35, 12, 10, pants);

    const ty = 21 + breathUp;
    fillBox(buf, SEAT_W, SEAT_H, 12, ty, 12, 14, tunicHi);
    fillBox(buf, SEAT_W, SEAT_H, 12, ty + 9, 12, 5, tunicLo);
    fillBox(buf, SEAT_W, SEAT_H, 12, ty + 11, 12, 2, [118, 76, 46]);
    fillBox(buf, SEAT_W, SEAT_H, 10, ty + 2, 3, 9, tunicLo);
    fillBox(buf, SEAT_W, SEAT_H, 23, ty + 2, 3, 9, tunicHi);

    const hy = 9 + breathUp;
    fillBox(buf, SEAT_W, SEAT_H, 12, hy, 12, 11, skin);
    fillBox(buf, SEAT_W, SEAT_H, 11, hy - 2, 14, 4, hair);
    fillBox(buf, SEAT_W, SEAT_H, 11, hy + 1, 2, 7, hair);
    fillBox(buf, SEAT_W, SEAT_H, 23, hy + 1, 2, 7, hair);

    if (blink) {
      fillBox(buf, SEAT_W, SEAT_H, sideProfile ? 19 : 14, hy + 6, 3, 1, [68, 46, 40]);
      if (!sideProfile) fillBox(buf, SEAT_W, SEAT_H, 20, hy + 6, 3, 1, [68, 46, 40]);
    } else if (sideProfile) {
      fillBox(buf, SEAT_W, SEAT_H, 20, hy + 4, 2, 3, [42, 29, 28]);
      fillBox(buf, SEAT_W, SEAT_H, 20, hy + 4, 1, 1, [255, 252, 245]);
    } else {
      for (const ex of [14, 20]) {
        fillBox(buf, SEAT_W, SEAT_H, ex, hy + 4, 2, 3, [42, 29, 28]);
        fillBox(buf, SEAT_W, SEAT_H, ex, hy + 4, 1, 1, [255, 252, 245]);
      }
    }

    if (seat.activity === "angler" || seat.id === "seat-a3-pergola-tea") {
      fillBox(buf, SEAT_W, SEAT_H, 11, hy - 4, 14, 3, [224, 182, 102]);
      fillBox(buf, SEAT_W, SEAT_H, 12, hy - 2, 12, 1, [186, 74, 54]);
      fillBox(buf, SEAT_W, SEAT_H, 7, hy - 1, 22, 2, [238, 202, 122]);
    }

    if (seat.activity === "tea") {
      const cy = action ? hy + 8 : ty + 6;
      fillBox(buf, SEAT_W, SEAT_H, 15, cy + 2, 6, 3, skin);
      fillBox(buf, SEAT_W, SEAT_H, 15, cy - 2, 6, 5, [248, 242, 228]);
      fillBox(buf, SEAT_W, SEAT_H, 16, cy - 2, 4, 2, [96, 182, 124]);
      fillBox(buf, SEAT_W, SEAT_H, 17, cy - 5, 1, 2, [246, 244, 236]);
      if (action) fillBox(buf, SEAT_W, SEAT_H, 19, cy - 7, 1, 2, [246, 244, 236]);
    } else if (seat.activity === "read") {
      const by = action ? ty + 5 : ty + 7;
      fillBox(buf, SEAT_W, SEAT_H, 12, by, 12, 6, [126, 76, 48]);
      fillBox(buf, SEAT_W, SEAT_H, 13, by + 1, 5, 4, [246, 238, 216]);
      fillBox(buf, SEAT_W, SEAT_H, 18, by + (action ? 0 : 1), 5, 4, [252, 246, 228]);
      fillBox(buf, SEAT_W, SEAT_H, 11, by + 2, 2, 3, skin);
      fillBox(buf, SEAT_W, SEAT_H, 23, by + 2, 2, 3, skin);
    } else {
      const gy = action ? ty + 5 : ty + 7;
      fillBox(buf, SEAT_W, SEAT_H, 22, gy, 5, 3, skin);
    }

    outlineSeatBuffer(buf);
    for (let yTop = 0; yTop < SEAT_H; yTop++) {
      const outRow = SEAT_H - 1 - yTop;
      out.set(
        buf.subarray(yTop * SEAT_W * 4, (yTop + 1) * SEAT_W * 4),
        (outRow * SEAT_STRIP_W + f * SEAT_W) * 4,
      );
    }
  }

  return {
    pixels: out,
    stripW: SEAT_STRIP_W,
    cellW: SEAT_W,
    cellH: SEAT_H,
    widthM: SEAT_W / CHAR_TEXELS_PER_METRE,
    heightM: SEAT_H / CHAR_TEXELS_PER_METRE,
  };
}

/**
 * Packs ALL seated residents & anglers into ONE shared DataTexture atlas + ONE merged L-bent
 * BufferGeometry + ONE MeshLambertMaterial + ONE MeshDepthMaterial (2 draws total instead of ~32).
 */
export function mountSeatedResidentsAndAnglers3D(k: Kit, seats: readonly SeatAnchor[]): void {
  if (!seats.length) return;
  const count = Math.min(seats.length, MAX_SEATED_SLOTS);
  const lampTexUniform = { value: k.getLampTextureOrFallback() };

  const builtStrips = seats.slice(0, count).map((seat, idx) => {
    if (seat.needsBenchMesh) {
      const by = seat.footY;
      const seatPlankY = seat.hipY - 0.025;
      const backZ = seat.backrestZ ?? seat.hipZ - 0.21;
      for (const sx of [-0.52, 0.52]) {
        k.box("trim", 0x5c3c24, seat.hipX + sx, by + 0.19, seat.hipZ - 0.04, 0.08, 0.38, 0.38);
        k.box("trim", 0x5c3c24, seat.hipX + sx, by + 0.42, backZ, 0.075, 0.48, 0.075);
      }
      k.box("cedar", 0xdca466, seat.hipX, seatPlankY, seat.hipZ - 0.02, 1.24, 0.05, 0.42);
      k.box("cedar", 0xc99256, seat.hipX, seat.hipY + 0.24, backZ, 1.22, 0.18, 0.065);
    }
    return buildSeatedVillagerPixels(k, seat, idx);
  });

  const atlas = packPaperdollAtlas(builtStrips, 1024);
  const template = new T.PlaneGeometry(1, 1, 8, 18).translate(0, 0.5, 0);
  const tPos = template.getAttribute("position");
  const tIdx = template.getIndex()!;
  const vPerSeat = tPos.count;
  const iPerSeat = tIdx.count;

  const positions = new Float32Array(count * vPerSeat * 3);
  const normals = new Float32Array(count * vPerSeat * 3);
  const uvs = new Float32Array(count * vPerSeat * 2);
  const seatRects = new Float32Array(count * vPerSeat * 4);
  const seatMeta = new Float32Array(count * vPerSeat * 2); // [seatIndex, mirror]
  const indices = new Uint32Array(count * iPerSeat);

  const lapDrop = 0.065;
  for (let idx = 0; idx < count; idx++) {
    const seat = seats[idx]!;
    const strip = builtStrips[idx]!;
    const rect = atlas.rects[idx]!;
    const torsoH = strip.heightM * 0.64;
    const footDrop = Math.max(-0.42, Math.min(-0.18, seat.footY - seat.hipY + 0.015));
    const fwdX = Math.sin(seat.yaw) * seat.kneeForwardM;
    const fwdZ = Math.cos(seat.yaw) * seat.kneeForwardM;
    const mirror = seat.facing === "west" ? 1 : 0;
    const vBase = idx * vPerSeat;

    for (let i = 0; i < vPerSeat; i++) {
      const bx = tPos.getX(i);
      const v = tPos.getY(i);
      let x = bx * strip.widthM;
      let y = 0;
      let z = 0;
      if (v >= 0.36) {
        const s = (v - 0.36) / 0.64;
        z = -0.04 * s;
        y = 0.012 + (s * (torsoH - 0.04 * sin)) / cos;
      } else if (v >= 0.18) {
        const s = (0.36 - v) / 0.18;
        y = 0.012 - lapDrop * s;
        z = fwdZ * s;
        x += fwdX * s;
      } else {
        const s = (0.18 - v) / 0.18;
        y = 0.012 - lapDrop + (footDrop + lapDrop) * s;
        z = fwdZ;
        x += fwdX;
      }
      const vi = vBase + i;
      positions[vi * 3] = seat.hipX + x;
      positions[vi * 3 + 1] = seat.hipY + y;
      positions[vi * 3 + 2] = seat.hipZ + z;
      normals[vi * 3] = 0;
      normals[vi * 3 + 1] = sin;
      normals[vi * 3 + 2] = cos;
      uvs[vi * 2] = bx + 0.5;
      uvs[vi * 2 + 1] = v;
      seatRects[vi * 4] = rect.u0;
      seatRects[vi * 4 + 1] = rect.v0;
      seatRects[vi * 4 + 2] = rect.cellU;
      seatRects[vi * 4 + 3] = rect.cellV;
      seatMeta[vi * 2] = idx;
      seatMeta[vi * 2 + 1] = mirror;
    }

    const iBase = idx * iPerSeat;
    for (let j = 0; j < iPerSeat; j++) {
      indices[iBase + j] = vBase + tIdx.getX(j);
    }
  }
  template.dispose();

  const mergedGeo = new T.BufferGeometry();
  mergedGeo.name = "seats:merged_atlas";
  mergedGeo.setAttribute("position", new T.BufferAttribute(positions, 3));
  mergedGeo.setAttribute("normal", new T.BufferAttribute(normals, 3));
  mergedGeo.setAttribute("uv", new T.BufferAttribute(uvs, 2));
  mergedGeo.setAttribute("aSeatRect", new T.BufferAttribute(seatRects, 4));
  mergedGeo.setAttribute("aSeatMeta", new T.BufferAttribute(seatMeta, 2));
  mergedGeo.setIndex(new T.BufferAttribute(indices, 1));
  mergedGeo.computeBoundingSphere();

  const seatFrames = new Float32Array(MAX_SEATED_SLOTS);
  const uSeatFrames = { value: seatFrames };
  const { bodyMat, depthMat } = createSeatedAtlasMaterials(k, atlas.texture, uSeatFrames, lampTexUniform);

  const mesh = new T.Mesh(mergedGeo, bodyMat);
  mesh.customDepthMaterial = depthMat;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.matrixWorldAutoUpdate = false;
  k.solid.add(mesh);

  k.motion.push(({ state, reduced, ambientTime }) => {
    const sharedLamps = k.getLampTexture();
    if (sharedLamps) lampTexUniform.value = sharedLamps;
    const t = ambientTime ?? state.time;
    if (reduced || t <= 0) {
      seatFrames.fill(0);
      return;
    }
    for (let idx = 0; idx < count; idx++) {
      const seat = seats[idx]!;
      const seed = idx * 1.73 + 0.41;
      const blinkSeed = idx * 2.31 + 1.17;
      if ((t + blinkSeed) % 4.3 < 0.13) {
        seatFrames[idx] = 2;
      } else if (seat.activity === "tea" && (t + seed) % 6.8 >= 2.4 && (t + seed) % 6.8 < 3.6) {
        seatFrames[idx] = 3;
      } else if (seat.activity === "read" && (t + seed) % 6.4 >= 2.6 && (t + seed) % 6.4 < 3.5) {
        seatFrames[idx] = 3;
      } else if (
        seat.activity === "angler" &&
        Math.sin((t + ((seat.hipX * 0.37 + seat.hipZ * 0.23) % (Math.PI * 2))) * 2.1) > 0.85
      ) {
        seatFrames[idx] = 3;
      } else {
        seatFrames[idx] = Math.sin(((t + seed) * 2 * Math.PI) / 3.4) > 0 ? 1 : 0;
      }
    }
  });

  k.onDispose(() => {
    k.solid.remove(mesh);
    mergedGeo.dispose();
    bodyMat.dispose();
    depthMat.dispose();
    atlas.texture.dispose();
  });
}
