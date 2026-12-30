import * as T from "three";
import { createShibaClock, evaluateShibaCompanion, SHIBA_GREET_COORD } from "../../sim/town/shibaCompanion";
import type { SeatAnchor } from "../../sim/town/storybookWorld";
import { cos, east, height, incline, sin, south } from "../../sim/town/world";
import { pixelFilter, spriteShader } from "./atlas";
import { lambertLamps, lampUniforms } from "./lanterns";
import { packPaperdollAtlas } from "./npcPaperdoll";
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

const SEAT_W = 56;
const SEAT_H = 92;
const SEAT_STRIP_W = SEAT_W * 4;
const SEAT_HIP_FROM_BOTTOM = 24;
const SEAT_HIP_Y_TOP = SEAT_H - 1 - SEAT_HIP_FROM_BOTTOM; // row 67 = 3D seatTopY (dy === 0)

/**
 * Shared 76-texel/m seated angler rod-grip socket in metres relative to `(seat.hipX, seat.hipY, seat.hipZ)`
 * along the 53-deg orthographic camera basis (`right`, `up`, `front`), keeping 3D bamboo rods locked
 * directly through the angler's hands across east, west, and diagonal piers.
 */
export const ANGLER_ROD_GRIP = {
  forwardDxM: (43.5 - SEAT_W * 0.5) / CHAR_TEXELS_PER_METRE,
  riseDyM: (SEAT_HIP_Y_TOP - 50) / CHAR_TEXELS_PER_METRE,
  depthBiasM: 0.18,
} as const;

const SEAT_INK: readonly [number, number, number] = [36, 26, 24];

const SEAT_TUNICS: readonly (readonly [
  readonly [number, number, number],
  readonly [number, number, number],
])[] = [
  [
    [84, 132, 98],
    [60, 98, 72],
  ], // sage herb
  [
    [72, 106, 154],
    [50, 76, 116],
  ], // royal cobalt
  [
    [174, 90, 66],
    [132, 66, 48],
  ], // terracotta
  [
    [188, 138, 62],
    [146, 104, 44],
  ], // warm ochre
  [
    [118, 82, 124],
    [88, 58, 94],
  ], // dusk plum
  [
    [62, 118, 118],
    [44, 88, 90],
  ], // pine teal
];

const SEAT_TROUSERS: readonly (readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
])[] = [
  [
    [102, 86, 72],
    [78, 64, 54],
    [58, 47, 40],
  ],
  [
    [78, 92, 112],
    [58, 70, 88],
    [44, 53, 68],
  ],
  [
    [116, 98, 74],
    [90, 74, 56],
    [66, 54, 42],
  ],
  [
    [86, 82, 76],
    [66, 62, 58],
    [49, 46, 43],
  ],
];

function clampSeatByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function liftSeatNonBlack(r: number, g: number, b: number): readonly [number, number, number] {
  const m = Math.max(r, g, b);
  if (m >= 26) return [r, g, b];
  const d = 26 - m;
  return [clampSeatByte(r + d + 2), clampSeatByte(g + d), clampSeatByte(b + d + 1)];
}

function hexToSeatRgb(hex: number): readonly [number, number, number] {
  return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
}

function isSeatSkinPixel(r: number, g: number, b: number): boolean {
  return r >= 148 && g >= 102 && b >= 68 && r > g + 16 && g > b + 8 && b / Math.max(1, r) > 0.36;
}

function dyeSeatCloth(
  r: number,
  g: number,
  b: number,
  targetRgb: readonly [number, number, number],
  mix: number,
): readonly [number, number, number] {
  const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const qLuma = Math.max(0.18, Math.round(luma * 5) / 5);
  const tLuma = Math.max(0.22, (0.299 * targetRgb[0] + 0.587 * targetRgb[1] + 0.114 * targetRgb[2]) / 255);
  const gain = qLuma / tLuma;
  const hi = Math.max(0, (qLuma - tLuma * 1.05) * 90);
  const dr = clampSeatByte(targetRgb[0] * gain + hi);
  const dg = clampSeatByte(targetRgb[1] * gain + hi);
  const db = clampSeatByte(targetRgb[2] * gain + hi);
  return liftSeatNonBlack(
    clampSeatByte(r * (1 - mix) + dr * mix),
    clampSeatByte(g * (1 - mix) + dg * mix),
    clampSeatByte(b * (1 - mix) + db * mix),
  );
}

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

function outlineRegionBuffer(buf: Uint8ClampedArray, yMin = 1, yMax = SEAT_H - 2): void {
  const copy = new Uint8ClampedArray(buf);
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const;
  const lo = Math.max(1, yMin);
  const hi = Math.min(SEAT_H - 2, yMax);
  for (let y = lo; y <= hi; y++) {
    for (let x = 1; x < SEAT_W - 1; x++) {
      const i = (y * SEAT_W + x) * 4;
      if (copy[i + 3]! > 0) continue;
      for (const [dx, dy] of dirs) {
        if (copy[((y + dy) * SEAT_W + (x + dx)) * 4 + 3]! > 0) {
          buf[i] = SEAT_INK[0];
          buf[i + 1] = SEAT_INK[1];
          buf[i + 2] = SEAT_INK[2];
          buf[i + 3] = 255;
          break;
        }
      }
    }
  }
}

const ANGLER_STRAW_HAT_ROWS = [
  ".......OOOOOOOOOO.......",
  ".....OOHHHHHHHHHHOO.....",
  "....OHHHSSSSSSSSHHHO....",
  "....OHHSSSSSSSSSSHHO....",
  "....ORRRRRRRRRRRRRRO....",
  ".OOOHHHHHHHHHHHHHHHHOOO.",
  "OHHHHHSSSSSSSSSSSSHHHHHO",
  "OOOOOOOOOOOOOOOOOOOOOOOO",
] as const;

function stampStrawHat(buf: Uint8ClampedArray, centerX: number, crownTopY: number, ribbonAlt: boolean): void {
  const pal: Record<string, readonly [number, number, number]> = {
    O: SEAT_INK,
    H: [242, 206, 128],
    S: [214, 168, 88],
    R: ribbonAlt ? [62, 112, 134] : [188, 74, 54],
  };
  const sw = ANGLER_STRAW_HAT_ROWS[0]!.length;
  const ox = Math.round(centerX - sw * 0.5);
  for (let ry = 0; ry < ANGLER_STRAW_HAT_ROWS.length; ry++) {
    const py = crownTopY + ry;
    if (py < 1 || py >= SEAT_H - 1) continue;
    const row = ANGLER_STRAW_HAT_ROWS[ry]!;
    for (let rx = 0; rx < sw; rx++) {
      const ch = row[rx]!;
      if (ch === ".") continue;
      const px = ox + rx;
      if (px < 1 || px >= SEAT_W - 1) continue;
      const col = pal[ch]!;
      const di = (py * SEAT_W + px) * 4;
      buf[di] = col[0];
      buf[di + 1] = col[1];
      buf[di + 2] = col[2];
      buf[di + 3] = 255;
    }
  }
}

interface CompanionPixelSheet {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

const seatedSheetCache = new WeakMap<HTMLImageElement | HTMLCanvasElement, CompanionPixelSheet>();

function readCompanionSheetPixels(source: HTMLImageElement | HTMLCanvasElement): CompanionPixelSheet | null {
  const cached = seatedSheetCache.get(source);
  if (cached) return cached;
  const sw = source.width;
  const sh = source.height;
  if (!(sw > 0 && sh > 0) || typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;
  canvas.width = 0;
  canvas.height = 0;
  const built: CompanionPixelSheet = { data, width: sw, height: sh };
  seatedSheetCache.set(source, built);
  return built;
}

function paintSeatedLowerAndArms(
  buf: Uint8ClampedArray,
  seat: SeatAnchor,
  tunicHi: readonly [number, number, number],
  tunicLo: readonly [number, number, number],
  trouser: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ],
  skin: readonly [number, number, number],
  skinLo: readonly [number, number, number],
  breathUp: number,
  action: boolean,
): void {
  const [pantsHi, pantsMid, pantsLo] = trouser;
  const bootHi: readonly [number, number, number] = [108, 76, 56];
  const bootMid: readonly [number, number, number] = [78, 54, 42];
  const bootSole: readonly [number, number, number] = [48, 35, 31];
  const cuffCol: readonly [number, number, number] = [142, 126, 104];

  if (seat.activity === "angler") {
    // 1. 3/4 far leg (offset +2px forward & -1px higher so both seated legs read cleanly)
    fillBox(buf, SEAT_W, SEAT_H, 27, 60, 16, 6, pantsLo);
    fillBox(buf, SEAT_W, SEAT_H, 40, 65, 4, 14, pantsLo);
    fillBox(buf, SEAT_W, SEAT_H, 40, 79, 6, 4, bootSole);

    // 2. Seated hip/pelvis planted on stool top (row 67) + horizontal forward thigh + 90-deg knee
    fillBox(buf, SEAT_W, SEAT_H, 20, 61, 21, 7, pantsMid);
    fillBox(buf, SEAT_W, SEAT_H, 22, 61, 19, 2, pantsHi);
    fillBox(buf, SEAT_W, SEAT_H, 20, 67, 15, 2, pantsLo);
    fillBox(buf, SEAT_W, SEAT_H, 36, 62, 6, 8, pantsMid);
    fillBox(buf, SEAT_W, SEAT_H, 37, 62, 4, 3, pantsHi);

    // 3. Vertical lower shin + rolled trouser cuff + angler leather boot hanging above pier deck
    fillBox(buf, SEAT_W, SEAT_H, 36, 69, 5, 11, pantsMid);
    fillBox(buf, SEAT_W, SEAT_H, 38, 69, 3, 10, pantsHi);
    fillBox(buf, SEAT_W, SEAT_H, 35, 79, 7, 2, cuffCol);
    fillBox(buf, SEAT_W, SEAT_H, 36, 81, 9, 4, bootMid);
    fillBox(buf, SEAT_W, SEAT_H, 39, 82, 5, 2, bootHi);
    fillBox(buf, SEAT_W, SEAT_H, 36, 85, 9, 1, bootSole);

    // 4. Belt & tunic lap hem
    fillBox(buf, SEAT_W, SEAT_H, 20, 59 + breathUp, 12, 3, tunicLo);
    fillBox(buf, SEAT_W, SEAT_H, 20, 61 + breathUp, 12, 2, [118, 76, 46]);
    fillBox(buf, SEAT_W, SEAT_H, 28, 61 + breathUp, 2, 2, [224, 180, 92]);

    // 5. Extended sleeve + elbow + forearm + two hands locked onto ANGLER_ROD_GRIP (43.5, 50)
    const armShift = action ? -1 : 0;
    fillBox(buf, SEAT_W, SEAT_H, 24, 44 + breathUp, 5, 6, tunicLo);
    fillBox(buf, SEAT_W, SEAT_H, 27, 47 + breathUp, 6, 5, tunicHi);
    fillBox(buf, SEAT_W, SEAT_H, 32, 49 + armShift, 6, 4, tunicHi);
    fillBox(buf, SEAT_W, SEAT_H, 32, 52 + armShift, 5, 1, tunicLo);
    // Rear supporting hand + front rod-gripping fist around (43.5, 50)
    fillBox(buf, SEAT_W, SEAT_H, 36, 51 + armShift, 4, 3, skinLo);
    fillBox(buf, SEAT_W, SEAT_H, 41, 48, 4, 4, skin);
    fillBox(buf, SEAT_W, SEAT_H, 41, 51, 4, 1, skinLo);
    return;
  }

  // Front-seated cozy south-facing posture (`tea` / `read`)
  fillBox(buf, SEAT_W, SEAT_H, 20, 62, 16, 6, pantsLo);
  // Left & right forward-foreshortened thighs with sunlit bent knees
  fillBox(buf, SEAT_W, SEAT_H, 19, 63, 8, 9, pantsMid);
  fillBox(buf, SEAT_W, SEAT_H, 30, 63, 8, 9, pantsMid);
  fillBox(buf, SEAT_W, SEAT_H, 20, 65, 6, 4, pantsHi);
  fillBox(buf, SEAT_W, SEAT_H, 31, 65, 6, 4, pantsHi);
  // Left & right vertical shins + rolled cuffs
  fillBox(buf, SEAT_W, SEAT_H, 20, 72, 6, 9, pantsMid);
  fillBox(buf, SEAT_W, SEAT_H, 31, 72, 6, 9, pantsMid);
  fillBox(buf, SEAT_W, SEAT_H, 19, 81, 7, 2, cuffCol);
  fillBox(buf, SEAT_W, SEAT_H, 30, 81, 7, 2, cuffCol);
  // Left & right boots planted cleanly forward
  fillBox(buf, SEAT_W, SEAT_H, 19, 83, 7, 4, bootMid);
  fillBox(buf, SEAT_W, SEAT_H, 31, 83, 7, 4, bootMid);
  fillBox(buf, SEAT_W, SEAT_H, 20, 84, 5, 2, bootHi);
  fillBox(buf, SEAT_W, SEAT_H, 32, 84, 5, 2, bootHi);
  fillBox(buf, SEAT_W, SEAT_H, 19, 87, 7, 1, bootSole);
  fillBox(buf, SEAT_W, SEAT_H, 31, 87, 7, 1, bootSole);

  // Belt & tunic lap drape
  fillBox(buf, SEAT_W, SEAT_H, 20, 59 + breathUp, 16, 3, tunicLo);
  fillBox(buf, SEAT_W, SEAT_H, 20, 61 + breathUp, 16, 2, [118, 76, 46]);
  fillBox(buf, SEAT_W, SEAT_H, 27, 61 + breathUp, 2, 2, [224, 180, 92]);

  // Inward-bent sleeves & cozy handheld prop
  fillBox(buf, SEAT_W, SEAT_H, 17, 45 + breathUp, 4, 9, tunicLo);
  fillBox(buf, SEAT_W, SEAT_H, 35, 45 + breathUp, 4, 9, tunicHi);
  if (seat.activity === "tea") {
    const cy = (action ? 47 : 51) + breathUp;
    fillBox(buf, SEAT_W, SEAT_H, 22, cy + 2, 4, 3, skin);
    fillBox(buf, SEAT_W, SEAT_H, 30, cy + 2, 4, 3, skin);
    fillBox(buf, SEAT_W, SEAT_H, 25, cy - 2, 6, 6, [248, 242, 228]);
    fillBox(buf, SEAT_W, SEAT_H, 26, cy - 1, 4, 2, [98, 182, 124]);
    fillBox(buf, SEAT_W, SEAT_H, 27, cy - 5, 1, 2, [246, 244, 236]);
    fillBox(buf, SEAT_W, SEAT_H, 29, cy - (action ? 7 : 6), 1, 2, [246, 244, 236]);
  } else {
    const by = (action ? 50 : 52) + breathUp;
    fillBox(buf, SEAT_W, SEAT_H, 21, by, 14, 7, [126, 76, 48]);
    fillBox(buf, SEAT_W, SEAT_H, 22, by + 1, 6, 5, [246, 238, 216]);
    fillBox(buf, SEAT_W, SEAT_H, 28, by + (action ? 0 : 1), 6, 5, [252, 246, 228]);
    fillBox(buf, SEAT_W, SEAT_H, 23, by + 3, 4, 1, [148, 122, 96]);
    fillBox(buf, SEAT_W, SEAT_H, 29, by + 3, 4, 1, [148, 122, 96]);
    fillBox(buf, SEAT_W, SEAT_H, 19, by + 2, 3, 3, skin);
    fillBox(buf, SEAT_W, SEAT_H, 34, by + 2, 3, 3, skin);
  }
}

function buildSeatedVillagerPixels(
  k: Kit,
  seat: SeatAnchor,
  idx: number,
): { pixels: Uint8Array; stripW: number; cellW: number; cellH: number; widthM: number; heightM: number } {
  const [fallbackTunicHi, fallbackTunicLo] = SEAT_TUNICS[idx % SEAT_TUNICS.length]!;
  const trouser = SEAT_TROUSERS[idx % SEAT_TROUSERS.length]!;
  const skinBase: readonly [number, number, number] = idx % 2 === 0 ? [238, 194, 160] : [230, 182, 146];
  const skinShade: readonly [number, number, number] = [206, 158, 126];
  const spineX = seat.activity === "angler" ? 26 : 28;
  const wearStrawHat = seat.activity === "angler" || seat.id === "seat-a3-pergola-tea";

  const compSheet = getKitCompanionsSheet(k);
  const sheet = compSheet && compSheet.width > 0 ? readCompanionSheetPixels(compSheet) : null;
  if (sheet) {
    const poseKey =
      seat.activity === "angler"
        ? "scholar_side_idle"
        : seat.activity === "read" && idx % 2 === 0
          ? "scholar_notes"
          : "scholar_down_idle";
    const [rx, ry, rw, rh] = companions.frames[poseKey].rect;
    const palette = NPC_OUTFIT_PALETTES[(idx + 1) % NPC_OUTFIT_PALETTES.length]!;
    const tunicRgb = palette.mix > 0.01 ? hexToSeatRgb(palette.tunicHex) : fallbackTunicHi;
    const accentRgb = palette.mix > 0.01 ? hexToSeatRgb(palette.accentHex) : fallbackTunicLo;
    const dyeMix = Math.max(0.68, palette.mix);
    const [skR, skG, skB] = palette.skinShift;
    const dyedTunicHi = dyeSeatCloth(196, 196, 196, tunicRgb, 0.92);
    const dyedTunicLo = dyeSeatCloth(132, 132, 132, tunicRgb, 0.92);
    const dyedSkin = liftSeatNonBlack(
      clampSeatByte(skinBase[0] * skR),
      clampSeatByte(skinBase[1] * skG),
      clampSeatByte(skinBase[2] * skB),
    );
    const dyedSkinLo = liftSeatNonBlack(
      clampSeatByte(skinShade[0] * skR),
      clampSeatByte(skinShade[1] * skG),
      clampSeatByte(skinShade[2] * skB),
    );

    let topSy = rh - 1;
    let botSy = 0;
    for (let sy = 0; sy < rh; sy++) {
      const srcY = ry + sy;
      if (srcY < 0 || srcY >= sheet.height) continue;
      for (let sx = 0; sx < rw; sx++) {
        const srcX = rx + sx;
        if (srcX < 0 || srcX >= sheet.width) continue;
        if (sheet.data[(srcY * sheet.width + srcX) * 4 + 3]! >= 116) {
          if (sy < topSy) topSy = sy;
          if (sy > botSy) botSy = sy;
        }
      }
    }
    const bodySpan = Math.max(24, botSy - topSy + 1);
    const waistSy = Math.min(botSy, topSy + Math.round(bodySpan * 0.58));
    let sumX = 0;
    let countX = 0;
    for (let sy = topSy; sy <= waistSy; sy++) {
      const srcY = ry + sy;
      for (let sx = 0; sx < rw; sx++) {
        const srcX = rx + sx;
        if (sheet.data[(srcY * sheet.width + srcX) * 4 + 3]! >= 116) {
          sumX += sx;
          countX++;
        }
      }
    }
    const srcCenterX = countX > 0 ? Math.round(sumX / countX) : Math.floor(rw * 0.5);
    const targetWaistY = SEAT_HIP_Y_TOP - 4; // row 63

    const upperBase = new Uint8ClampedArray(SEAT_W * SEAT_H * 4);
    const skinMask = new Uint8Array(SEAT_W * SEAT_H);
    let topPlacedY = SEAT_H - 1;

    for (let sy = topSy; sy <= waistSy; sy++) {
      const dy = targetWaistY - (waistSy - sy);
      if (dy < 3 || dy >= SEAT_H - 2) continue;
      const srcY = ry + sy;
      const relTorso = (sy - topSy) / Math.max(1, waistSy - topSy);
      for (let sx = 0; sx < rw; sx++) {
        const dx = spineX + (sx - srcCenterX);
        if (dx < 2 || dx >= SEAT_W - 2) continue;
        // Trim hanging standing-pose side arms on lower torso before painting seated arms
        if (seat.activity === "angler" && relTorso > 0.58 && (dx > spineX + 5 || dx < spineX - 6)) {
          continue;
        }
        if (seat.activity !== "angler" && relTorso > 0.64 && Math.abs(dx - spineX) > 7) {
          continue;
        }
        const si = (srcY * sheet.width + (rx + sx)) * 4;
        if (sheet.data[si + 3]! < 116) continue;
        if (dy < topPlacedY) topPlacedY = dy;

        let r = sheet.data[si]!;
        let g = sheet.data[si + 1]!;
        let b = sheet.data[si + 2]!;
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const di = dy * SEAT_W + dx;
        if (isSeatSkinPixel(r, g, b)) {
          skinMask[di] = 1;
          r = clampSeatByte(r * skR);
          g = clampSeatByte(g * skG);
          b = clampSeatByte(b * skB);
        } else if (maxC > 60 && minC < 228) {
          if (relTorso >= 0.52) {
            [r, g, b] = dyeSeatCloth(r, g, b, tunicRgb, dyeMix);
          } else if (relTorso <= 0.24 && !wearStrawHat) {
            [r, g, b] = dyeSeatCloth(r, g, b, accentRgb, dyeMix * 0.45);
          }
        }
        [r, g, b] = liftSeatNonBlack(r, g, b);
        const oi = di * 4;
        upperBase[oi] = r;
        upperBase[oi + 1] = g;
        upperBase[oi + 2] = b;
        upperBase[oi + 3] = 255;
      }
    }

    if (wearStrawHat && topPlacedY < SEAT_H - 10) {
      stampStrawHat(
        upperBase,
        spineX + (seat.activity === "angler" ? 1 : 0),
        Math.max(3, topPlacedY - 2),
        idx % 2 === 1,
      );
    }

    const eyeIndices: number[] = [];
    const eyeTop = Math.max(4, topPlacedY + 6);
    const eyeBot = Math.min(SEAT_HIP_Y_TOP - 14, topPlacedY + 28);
    for (let y = eyeTop; y <= eyeBot; y++) {
      for (let x = Math.max(2, spineX - 11); x <= Math.min(SEAT_W - 3, spineX + 12); x++) {
        const idxCell = y * SEAT_W + x;
        const p = idxCell * 4;
        if (upperBase[p + 3]! < 200 || skinMask[idxCell]) continue;
        const maxC = Math.max(upperBase[p]!, upperBase[p + 1]!, upperBase[p + 2]!);
        const minC = Math.min(upperBase[p]!, upperBase[p + 1]!, upperBase[p + 2]!);
        if (maxC >= 88 && minC <= 220) continue;
        if (
          skinMask[idxCell - 1] ||
          skinMask[idxCell + 1] ||
          skinMask[idxCell + SEAT_W] ||
          skinMask[idxCell - SEAT_W]
        ) {
          eyeIndices.push(idxCell);
        }
      }
    }

    const out = new Uint8Array(SEAT_STRIP_W * SEAT_H * 4);
    for (let f = 0; f < 4; f++) {
      const cell = new Uint8ClampedArray(SEAT_W * SEAT_H * 4);
      const breathUp = f === 1 || f === 3 ? -1 : 0;
      const blink = f === 2;
      const action = f === 3;

      for (let y = 1; y < SEAT_H - 1; y++) {
        const dstY = y + breathUp;
        if (dstY < 1 || dstY >= SEAT_H - 1) continue;
        const srcOff = y * SEAT_W * 4;
        const dstOff = dstY * SEAT_W * 4;
        cell.set(upperBase.subarray(srcOff, srcOff + SEAT_W * 4), dstOff);
      }

      if (blink) {
        for (const ei of eyeIndices) {
          const p = (ei + breathUp * SEAT_W) * 4;
          const lower = skinMask[ei + SEAT_W] === 1;
          cell[p] = lower ? 78 : dyedSkin[0];
          cell[p + 1] = lower ? 52 : dyedSkin[1];
          cell[p + 2] = lower ? 44 : dyedSkin[2];
          cell[p + 3] = 255;
        }
      }

      // Paint crisp seated thighs, bent knees, vertical shins, boots & active arms, then cel-outline
      const limbBuf = new Uint8ClampedArray(SEAT_W * SEAT_H * 4);
      paintSeatedLowerAndArms(
        limbBuf,
        seat,
        dyedTunicHi,
        dyedTunicLo,
        trouser,
        dyedSkin,
        dyedSkinLo,
        breathUp,
        action,
      );
      outlineRegionBuffer(limbBuf, 40, SEAT_H - 2);
      for (let i = 0; i < limbBuf.length; i += 4) {
        if (limbBuf[i + 3]! > 0) {
          cell[i] = limbBuf[i]!;
          cell[i + 1] = limbBuf[i + 1]!;
          cell[i + 2] = limbBuf[i + 2]!;
          cell[i + 3] = 255;
        }
      }

      for (let yTop = 0; yTop < SEAT_H; yTop++) {
        const outRow = SEAT_H - 1 - yTop;
        out.set(
          cell.subarray(yTop * SEAT_W * 4, (yTop + 1) * SEAT_W * 4),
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

  // Headless / procedural fallback matching identical 56x92 hip-anchored seated proportions
  const hair: readonly [number, number, number] = idx % 3 === 0 ? [92, 58, 40] : [68, 48, 38];
  const out = new Uint8Array(SEAT_STRIP_W * SEAT_H * 4);

  for (let f = 0; f < 4; f++) {
    const buf = new Uint8ClampedArray(SEAT_W * SEAT_H * 4);
    const breathUp = f === 1 || f === 3 ? -1 : 0;
    const blink = f === 2;
    const action = f === 3;
    const sideProfile = seat.activity === "angler";

    const ty = 43 + breathUp;
    fillBox(buf, SEAT_W, SEAT_H, spineX - 6, ty, 12, 17, fallbackTunicHi);
    fillBox(buf, SEAT_W, SEAT_H, spineX - 6, ty + 11, 12, 6, fallbackTunicLo);

    const hy = 27 + breathUp;
    fillBox(buf, SEAT_W, SEAT_H, spineX - 6, hy, 13, 15, skinBase);
    fillBox(buf, SEAT_W, SEAT_H, spineX - 7, hy - 3, 15, 5, hair);
    fillBox(buf, SEAT_W, SEAT_H, spineX - 7, hy + 1, 3, 10, hair);
    if (!sideProfile) fillBox(buf, SEAT_W, SEAT_H, spineX + 5, hy + 1, 3, 10, hair);

    if (blink) {
      fillBox(buf, SEAT_W, SEAT_H, sideProfile ? spineX + 2 : spineX - 4, hy + 8, 3, 1, [68, 46, 40]);
      if (!sideProfile) fillBox(buf, SEAT_W, SEAT_H, spineX + 2, hy + 8, 3, 1, [68, 46, 40]);
    } else if (sideProfile) {
      fillBox(buf, SEAT_W, SEAT_H, spineX + 3, hy + 6, 2, 3, [42, 29, 28]);
      fillBox(buf, SEAT_W, SEAT_H, spineX + 3, hy + 6, 1, 1, [255, 252, 245]);
    } else {
      for (const ex of [spineX - 4, spineX + 2]) {
        fillBox(buf, SEAT_W, SEAT_H, ex, hy + 6, 2, 3, [42, 29, 28]);
        fillBox(buf, SEAT_W, SEAT_H, ex, hy + 6, 1, 1, [255, 252, 245]);
      }
    }

    paintSeatedLowerAndArms(
      buf,
      seat,
      fallbackTunicHi,
      fallbackTunicLo,
      trouser,
      skinBase,
      skinShade,
      breathUp,
      action,
    );
    outlineRegionBuffer(buf, 1, SEAT_H - 2);
    if (wearStrawHat) {
      stampStrawHat(buf, spineX + (sideProfile ? 1 : 0), hy - 6, idx % 2 === 1);
    }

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
  const template = new T.PlaneGeometry(1, 1, 4, 8).translate(0, 0.5, 0);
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

  const hipV = SEAT_HIP_FROM_BOTTOM / SEAT_H;
  for (let idx = 0; idx < count; idx++) {
    const seat = seats[idx]!;
    const strip = builtStrips[idx]!;
    const rect = atlas.rects[idx]!;
    const mirror = seat.facing === "west" ? 1 : 0;
    const depthBias = seat.kind === "pier_stool" ? ANGLER_ROD_GRIP.depthBiasM : 0.24;
    const vBase = idx * vPerSeat;

    for (let i = 0; i < vPerSeat; i++) {
      const bx = tPos.getX(i);
      const v = tPos.getY(i);
      // Place vertices in the 53-deg orthographic camera basis (`right=(1,0,0)`, `up=(0,cos,-sin)`,
      // `front=(0,sin,cos)`): projected `(X, Y)` stays locked to `(seat.hipX, seat.hipY, seat.hipZ)`
      // at `v === hipV` (0.000px drift), while `depthBias` clears the stool/chair seat top cleanly.
      const dx = bx * strip.widthM;
      const dy = (v - hipV) * strip.heightM;
      const vi = vBase + i;
      positions[vi * 3] = seat.hipX + dx;
      positions[vi * 3 + 1] = seat.hipY + dy * cos + depthBias * sin;
      positions[vi * 3 + 2] = seat.hipZ - dy * sin + depthBias * cos;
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
