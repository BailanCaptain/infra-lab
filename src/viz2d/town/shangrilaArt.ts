import * as T from "three";
import { waterLine } from "../../sim/town/park";
import { meadowHeight } from "../../sim/town/world";
import { pixelFilter, spriteShader } from "./atlas";
import type { Kit } from "./scene";
import {
  applyShangrilaReliefUv,
  buildShangrilaReliefGeometry,
  type ShangrilaReliefKind,
} from "./shangrilaRelief";
import { SHANGRILA_ATLAS, type ShangrilaSpriteId } from "./shangrilaTexels";
import { TEXELS_PER_METRE } from "./texels";

export interface ShangrilaContactShadowSpec {
  rx: number;
  rz: number;
  alpha?: number;
}

export interface ShangrilaPlaceOptions {
  width?: number;
  height?: number;
  flipX?: boolean;
  tiltRad?: number;
  yaw?: number;
  parent?: T.Object3D;
  tint?: number;
  pass?: "lit" | "effect";
  contactShadow?: boolean | ShangrilaContactShadowSpec;
  waterContact?: ShangrilaContactShadowSpec;
}

export interface ShangrilaAnimatedCard {
  readonly root: T.Bone;
  readonly meshGeometry: T.BufferGeometry;
  setFrame: (id: ShangrilaSpriteId, flipX?: boolean) => void;
}

export interface ShangrilaArt {
  place: (id: ShangrilaSpriteId, x: number, y: number, z: number, opts?: ShangrilaPlaceOptions) => void;
  card: (
    initialId: ShangrilaSpriteId,
    x: number,
    y: number,
    z: number,
    opts?: ShangrilaPlaceOptions,
  ) => ShangrilaAnimatedCard;
}

const artByKit = new WeakMap<Kit, ShangrilaArt>();

function resolveProjDimensions(id: ShangrilaSpriteId, width?: number, height?: number) {
  const {
    rect: [, , fw, fh],
    aspect,
  } = SHANGRILA_ATLAS.frames[id];
  if (width !== undefined && height !== undefined) return { projW: width, projH: height };
  if (width !== undefined) return { projW: width, projH: width / aspect };
  if (height !== undefined) return { projW: height * aspect, projH: height };
  return { projW: fw / TEXELS_PER_METRE, projH: fh / TEXELS_PER_METRE };
}

function encodeLinearAlphaColor(alpha: number): number {
  const clamped = Math.max(0.05, Math.min(1, alpha));
  const v = Math.round(clamped ** (1 / 2.2) * 255);
  return (v << 16) | (v << 8) | v;
}

function defaultGroundShadow(
  id: ShangrilaSpriteId,
  kind: ShangrilaReliefKind,
  projW: number,
  projH: number,
): { rx: number; rz: number; alpha: number; zOff: number; twin?: number } | null {
  if (id === "cozy_duck_pair" || id === "fishing_bobber") return null;
  switch (kind) {
    case "gable_building":
      return { rx: projW * 0.48, rz: Math.max(0.55, projW * 0.28), alpha: 0.5, zOff: -projW * 0.1 };
    case "cylinder_dome":
      return { rx: projW * 0.46, rz: projW * 0.28, alpha: 0.5, zOff: -projW * 0.08 };
    case "arch_gateway":
      return { rx: projW * 0.16, rz: 0.3, alpha: 0.48, zOff: -0.02, twin: projW * 0.34 };
    case "masonry_wall":
      return { rx: projW * 0.48, rz: 0.26, alpha: 0.42, zOff: -0.04 };
    case "ground_planter":
      return { rx: projW * 0.48, rz: projH * 0.38, alpha: 0.46, zOff: -projH * 0.28 };
    case "character":
      return { rx: Math.max(0.28, projW * 0.38), rz: 0.2, alpha: 0.56, zOff: -0.04 };
    case "boat_hull":
    case "ground_flat":
    case "camera_flat":
      return null;
  }
}

export function getShangrilaArt(
  kit: Kit,
  image: HTMLImageElement | HTMLCanvasElement | ImageBitmap,
): ShangrilaArt {
  const cached = artByKit.get(kit);
  if (cached) return cached;

  const map = new T.Texture(image);
  map.colorSpace = T.SRGBColorSpace;
  pixelFilter(map);
  kit.textures.push(map);

  const litMat = new T.MeshLambertMaterial({ map, side: T.DoubleSide, alphaTest: 0.5 });
  litMat.customProgramCacheKey = () => "shangrila-lit-v6";
  kit.cutPaper.add(litMat);
  litMat.onBeforeCompile = (s) => {
    s.uniforms.dusk = kit.env.dusk;
    s.vertexShader = `attribute vec2 reliefUv;varying vec2 vReliefUv;\n${s.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvReliefUv=reliefUv;")
      .replace(
        "#include <normal_vertex>",
        `
      #include <normal_vertex>
      vec3 biasView=normalize(mat3(viewMatrix)*vec3(0.,0.42,0.91));
      vNormal=normalize(mix(biasView,vNormal,.74));
    `,
      )
      .replace(
        "#include <shadowmap_vertex>",
        `
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      vec3 normalToPage=inverseTransformDirection(transformedNormal,viewMatrix);
      if ((directionalShadowMatrix[0]*vec4(normalToPage,0.)).z>0.)normalToPage=-normalToPage;
      transformedNormal=mat3(viewMatrix)*normalToPage;
    #endif
    #include <shadowmap_vertex>`,
      )}`;
    s.fragmentShader = `uniform float dusk;varying vec2 vReliefUv;\n${spriteShader(s.fragmentShader).replace(
      "#include <opaque_fragment>",
      `
    // Ground contact AO near bottom 18% + warm meadow ambient bounce + golden-hour rim light.
    float baseAO=mix(.54,1.,smoothstep(0.,.18,vReliefUv.y));
    float meadowBounce=(1.-smoothstep(0.,.24,vReliefUv.y))*(1.-dusk*.75);
    float craftRim=smoothstep(.42,.96,vReliefUv.y)*(1.-smoothstep(-.45,.35,vReliefUv.x))*(1.-dusk*.82);
    vec3 bounceCol=vec3(.065,.078,.036)*meadowBounce*diffuseColor.rgb;
    outgoingLight=(.95*outgoingLight+.055*diffuseColor.rgb)*baseAO+bounceCol+diffuseColor.rgb*vec3(.28,.20,.09)*craftRim;
    outgoingLight/=1.+.48*max(vec3(0.),outgoingLight-.88);
    float lightMark=min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b));
    outgoingLight+=vec3(.42*smoothstep(.94,.999,lightMark));
    #include <opaque_fragment>
    gl_FragColor.a=1.;`,
    )}`;
  };

  const effectMat = new T.MeshBasicMaterial({
    map,
    side: T.DoubleSide,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });
  effectMat.customProgramCacheKey = () => "shangrila-effect-v6";
  effectMat.onBeforeCompile = (s) => {
    s.fragmentShader = spriteShader(s.fragmentShader);
  };
  kit.effects.add(effectMat);

  const groundShadowMat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `
      varying vec2 local;
      varying vec2 radius;
      varying float vAlpha;
      void main(){
        radius=.5*${TEXELS_PER_METRE}.*vec2(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz));
        local=(uv-.5)*2.*radius;
        #ifdef USE_INSTANCING_COLOR
          vAlpha=instanceColor.r;
        #else
          vAlpha=.52;
        #endif
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 local;
      varying vec2 radius;
      varying float vAlpha;
      void main(){
        vec2 q=floor(local+.5)/max(radius,vec2(.25));
        float r=dot(q,q);
        if(r>=1.)discard;
        gl_FragColor=vec4(.032,.018,.012,vAlpha*(1.-smoothstep(.08,1.,r)));
      }`,
  });
  kit.effects.add(groundShadowMat);

  const waterShadowMat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { t: kit.env.t, dusk: kit.env.dusk },
    vertexShader: `
      varying vec2 local;
      varying vec2 radius;
      varying float vAlpha;
      void main(){
        radius=.5*${TEXELS_PER_METRE}.*vec2(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz));
        local=(uv-.5)*2.*radius;
        #ifdef USE_INSTANCING_COLOR
          vAlpha=instanceColor.r;
        #else
          vAlpha=.54;
        #endif
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform float t;
      uniform float dusk;
      varying vec2 local;
      varying vec2 radius;
      varying float vAlpha;
      void main(){
        vec2 q=floor(local+.5)/max(radius,vec2(.25));
        float r=dot(q,q);
        if(r>=1.16)discard;
        float hull=(1.-smoothstep(.04,.88,r))*vAlpha;
        float ripple=(1.-smoothstep(0.,.16,abs(r-.96-.05*sin(t*2.4+q.x*5.))))*.32*(1.-.65*dusk);
        vec3 col=mix(vec3(.012,.062,.068),vec3(.78,.94,.90),ripple/(hull+ripple+1e-4));
        gl_FragColor=vec4(col,clamp(hull+ripple,0.,.78));
      }`,
  });
  kit.effects.add(waterShadowMat);

  function addContactDiscs(
    id: ShangrilaSpriteId,
    kind: ShangrilaReliefKind,
    projW: number,
    projH: number,
    wx: number,
    wy: number,
    wz: number,
    yaw: number,
    opts?: ShangrilaPlaceOptions,
    parent?: T.Object3D,
    animRoot?: T.Bone,
  ): void {
    const localCoords = Boolean(parent);
    if (opts?.waterContact) {
      const { rx, rz, alpha = 0.54 } = opts.waterContact;
      if (animRoot) {
        // Mount on an independent water-level pivot so bobbing/rolling boats never dip shadow under waves
        const wNode = kit.pivot(wx, waterLine(wx, wz) + 0.022, wz, opts?.parent);
        kit.add(
          kit.plane,
          waterShadowMat,
          encodeLinearAlphaColor(alpha),
          0,
          0,
          -rz * 0.16,
          rx * 2,
          rz * 2,
          1,
          -Math.PI / 2,
          yaw,
          0,
          wNode,
        );
        kit.motion.push(() => {
          const rxPos = animRoot.position.x;
          const rzPos = animRoot.position.z;
          wNode.position.set(rxPos, waterLine(rxPos, rzPos) + 0.022, rzPos);
          wNode.scale.setScalar(animRoot.scale.x < 0.01 ? 0.0001 : 1);
        });
      } else {
        const sx = localCoords ? 0 : wx;
        const sz = localCoords ? -rz * 0.16 : wz - rz * 0.16;
        const sy = localCoords ? waterLine(wx, wz) - wy + 0.022 : waterLine(wx, wz - rz * 0.16) + 0.022;
        kit.add(
          kit.plane,
          waterShadowMat,
          encodeLinearAlphaColor(alpha),
          sx,
          sy,
          sz,
          rx * 2,
          rz * 2,
          1,
          -Math.PI / 2,
          yaw,
          0,
          parent,
        );
      }
      if (opts.contactShadow !== true && typeof opts.contactShadow !== "object") return;
    }

    if (opts?.contactShadow === false || opts?.pass === "effect") return;
    if (typeof opts?.contactShadow === "object") {
      const { rx, rz, alpha = 0.56 } = opts.contactShadow;
      const sx = localCoords ? 0 : wx;
      const sz = localCoords ? -rz * 0.16 : wz - rz * 0.16;
      const sy = localCoords
        ? Math.max(0.024, meadowHeight(wx, wz) - wy + 0.024)
        : meadowHeight(wx, wz - rz * 0.16) + 0.024;
      kit.add(
        kit.plane,
        groundShadowMat,
        encodeLinearAlphaColor(alpha),
        sx,
        sy,
        sz,
        rx * 2,
        rz * 2,
        1,
        -Math.PI / 2,
        yaw,
        0,
        parent,
      );
      return;
    }

    const auto = defaultGroundShadow(id, kind, projW, projH);
    if (!auto) return;
    const color = encodeLinearAlphaColor(auto.alpha);
    if (auto.twin !== undefined) {
      for (const s of [-1, 1]) {
        const tx = wx + s * auto.twin;
        const tz = wz + auto.zOff;
        const sy = localCoords
          ? Math.max(0.024, meadowHeight(tx, tz) - wy + 0.024)
          : meadowHeight(tx, tz) + 0.024;
        kit.add(
          kit.plane,
          groundShadowMat,
          color,
          localCoords ? s * auto.twin : tx,
          sy,
          localCoords ? auto.zOff : tz,
          auto.rx * 2,
          auto.rz * 2,
          1,
          -Math.PI / 2,
          yaw,
          0,
          parent,
        );
      }
      return;
    }
    const tz = wz + auto.zOff;
    const sy = localCoords
      ? Math.max(0.024, meadowHeight(wx, tz) - wy + 0.024)
      : meadowHeight(wx, tz) + 0.024;
    kit.add(
      kit.plane,
      groundShadowMat,
      color,
      localCoords ? 0 : wx,
      sy,
      localCoords ? auto.zOff : tz,
      auto.rx * 2,
      auto.rz * 2,
      1,
      -Math.PI / 2,
      yaw,
      0,
      parent,
    );
  }

  const staticGeos = new Map<
    string,
    { geometry: T.BufferGeometry; maxY: number; kind: ShangrilaReliefKind }
  >();

  function getStaticRelief(id: ShangrilaSpriteId, projW: number, projH: number, flipX: boolean) {
    const key = `${id}:${flipX ? 1 : 0}:${Math.round(projW * 100)}:${Math.round(projH * 100)}`;
    let entry = staticGeos.get(key);
    if (!entry) {
      const built = buildShangrilaReliefGeometry(id, projW, projH, flipX);
      entry = { geometry: built.geometry, maxY: built.maxY, kind: built.kind };
      staticGeos.set(key, entry);
    }
    return entry;
  }

  function place(id: ShangrilaSpriteId, x: number, y: number, z: number, opts?: ShangrilaPlaceOptions): void {
    const flipX = opts?.flipX ?? false;
    const yaw = opts?.yaw ?? 0;
    const tint = opts?.tint ?? 0xffffff;
    const mat = opts?.pass === "effect" ? effectMat : litMat;
    const { projW, projH } = resolveProjDimensions(id, opts?.width, opts?.height);
    const { geometry, maxY, kind } = getStaticRelief(id, projW, projH, flipX);

    if (kind !== "ground_flat") {
      kit.shadowTop = Math.max(kit.shadowTop, y + maxY + 0.5);
    }

    if (yaw !== 0) {
      const pivot = kit.pivot(x, y, z, opts?.parent);
      pivot.rotation.y = yaw;
      kit.add(geometry, mat, tint, 0, 0, 0, 1, 1, 1, 0, 0, 0, pivot);
      addContactDiscs(id, kind, projW, projH, x, y, z, 0, opts, pivot);
    } else {
      kit.add(geometry, mat, tint, x, y, z, 1, 1, 1, 0, 0, 0, opts?.parent);
      addContactDiscs(id, kind, projW, projH, x, y, z, 0, opts, opts?.parent);
    }
  }

  function card(
    initialId: ShangrilaSpriteId,
    x: number,
    y: number,
    z: number,
    opts?: ShangrilaPlaceOptions,
  ): ShangrilaAnimatedCard {
    const initialFlipX = opts?.flipX ?? false;
    const yaw = opts?.yaw ?? 0;
    const tint = opts?.tint ?? 0xffffff;
    const mat = opts?.pass === "effect" ? effectMat : litMat;

    const { projW: baseProjW, projH: baseProjH } = resolveProjDimensions(
      initialId,
      opts?.width,
      opts?.height,
    );
    const built = buildShangrilaReliefGeometry(initialId, baseProjW, baseProjH, initialFlipX);
    const uvAttr = built.geometry.getAttribute("uv");

    const root = kit.pivot(x, y, z, opts?.parent);
    if (yaw !== 0) root.rotation.y = yaw;

    const scaleNode = kit.pivot(0, 0, 0, root);
    if (built.kind !== "ground_flat") {
      kit.shadowTop = Math.max(kit.shadowTop, y + built.maxY + 0.5);
    }
    kit.add(built.geometry, mat, tint, 0, 0, 0, 1, 1, 1, 0, 0, 0, scaleNode);
    addContactDiscs(initialId, built.kind, baseProjW, baseProjH, x, y, z, 0, opts, root, root);

    let currentId: ShangrilaSpriteId = initialId;
    let currentFlipX = initialFlipX;

    function setFrame(nextId: ShangrilaSpriteId, nextFlipX = false): void {
      if (currentId === nextId && currentFlipX === nextFlipX) return;
      currentId = nextId;
      currentFlipX = nextFlipX;
      applyShangrilaReliefUv(uvAttr, built.nx, built.ny, nextId, nextFlipX);
      const next = resolveProjDimensions(nextId, opts?.width, opts?.height);
      const sy = baseProjH > 1e-4 ? next.projH / baseProjH : 1;
      scaleNode.scale.set(baseProjW > 1e-4 ? next.projW / baseProjW : 1, sy, sy);
    }

    return {
      root,
      meshGeometry: built.geometry,
      setFrame,
    };
  }

  const art: ShangrilaArt = { place, card };
  artByKit.set(kit, art);
  return art;
}
