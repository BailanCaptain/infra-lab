import * as T from "three";
import { posts } from "../../sim/town/community";
import type { Walker } from "../../sim/town/navigation";
import {
  bridgeAt,
  bridgeBeneath,
  cos,
  crossings,
  deck,
  east,
  height,
  incline,
  meadowHeight,
  point,
  sin,
  south,
  supportHeight,
  treadAt,
  UNIT,
} from "../../sim/town/world";
import { residentShader, spriteShader } from "./atlas";
import type { Frame } from "./canvas2d";
import { controls } from "./controls";
import { ferryWaterHeight } from "./ferry";
import {
  beatDistance,
  bootOffset,
  bubbleSpace,
  cursorPixels,
  emoteState,
  type FootPlant,
  footPlant,
  gait,
  iconSize,
  objects,
  plantBeats,
  type Station,
  stations,
} from "./poses";
import { companionDepth } from "./relief";
import type { Kit } from "./scene";
import {
  CHAR_TEXELS_PER_METRE,
  companions,
  type Emote,
  heelRows,
  type Pose,
  TEXELS_PER_METRE,
} from "./texels";

const frames = companions.frames;
function setFrame(
  uv: T.BufferAttribute | T.InterleavedBufferAttribute,
  base: T.BufferAttribute | T.InterleavedBufferAttribute,
  id: Pose | Emote,
  mirror = false,
) {
  const [x, y, w, h] = frames[id].rect;
  // The crop covers full texel edges. The shader alone applies the half-texel offset.
  for (let i = 0; i < uv.count; i++) {
    const a = 0.5 + base.getX(i) * (mirror ? -1 : 1);
    uv.setXY(i, (x + a * w) / companions.width, 1 - (y + (1 - base.getY(i)) * h) / companions.height);
  }
  uv.needsUpdate = true;
}
function bubble(k: Kit, map: T.Texture, head: T.Object3D, role: Station) {
  const id = stations[role].icon;
  const g = new T.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  g.name = `${role}:${id}`;
  setFrame(g.getAttribute("uv"), g.getAttribute("position"), id);
  const mat = new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, depthTest: true });
  mat.onBeforeCompile = (s) => {
    s.fragmentShader = spriteShader(s.fragmentShader);
  };
  k.effects.add(mat);
  const mark = k.pivot(0, 0, 0);
  mark.rotation.x = -incline;
  const { width, height } = frames[id];
  k.add(g, mat, 0xffffff, 0, 0, 0, width, height, 1, 0, 0, 0, mark);
  let previous: ReturnType<typeof emoteState> | undefined;
  let since = 0;
  // Registered after the character pose. No second clock or DOM overlay.
  k.motion.push(({ state, hovered, focus, reduced, view, study }) => {
    if (study) {
      mat.opacity = 0;
      mark.scale.setScalar(0.0001);
      return;
    }
    const hero = state.residents[0]!;
    const distance = Math.min(
      Math.hypot(east(hero) - head.position.x, south(hero) - head.position.z),
      role === "gramophone" ? Math.hypot(east(hero) - objects.cat.x, south(hero) - objects.cat.z) : Infinity,
    );
    const viewCenterX = east(view) + view.w / (2 * view.z * UNIT);
    const viewCenterY = south(view) + view.h / (2 * view.z * UNIT);
    const catScreenY = objects.cat.z * sin - objects.cat.y * cos;
    const nearCafeView = Math.hypot(viewCenterX - objects.cat.x, viewCenterY - catScreenY) < 9.5;
    const cafeFocus = role === "gramophone" && focus && (distance < 3.4 || nearCafeView);
    const active = hovered === role || distance < 2.8 || cafeFocus;
    const mode = emoteState(distance, hovered === role, cafeFocus);
    if (!active && mode === "idle") {
      mat.opacity = 0;
      mark.scale.setScalar(0.0001);
      return;
    }
    if (previous !== mode) {
      since = previous === undefined ? state.time - 1 : state.time;
      previous = mode;
    }
    const elapsed = state.time - since;
    const bounce = reduced || mode === "idle" ? 0 : Math.sin(Math.PI * Math.min(1, elapsed / 0.29));
    const spriteH = role === "scheduler" ? 0 : frames[role === "gramophone" ? "gramophone" : role].height;
    const offset =
      spriteH +
      0.075 +
      (reduced ? 0 : 0.019 * Math.sin(state.time * 2.75 + head.position.x)) +
      0.059 * bounce;
    mark.position.copy(head.position);
    mark.position.y += offset * cos;
    mark.position.z -= offset * sin;
    mark.scale.setScalar(iconSize(id, mode) / height + 0.12 * bounce);
    // The plane is anchored at the bottom centre. Fade the entire bubble
    // before any edge clips it, including the record player's note below #20.
    const tip = point(mark.position.x, mark.position.z * sin - mark.position.y * cos);
    const x = (tip.x - view.x) * view.z,
      y = (tip.y - view.y) * view.z,
      scale = mark.scale.y * UNIT * view.z;
    const margin = Math.min(Math.min(x, view.w - x) - (width * scale) / 2, y - height * scale, view.h - y);
    const clear = bubbleSpace(state.residents, mark.position.x, south(tip), width, height);
    const prox = hovered === role || mode !== "idle" ? 1 : T.MathUtils.smoothstep(2.8 - distance, 0, 0.75);
    mat.opacity = prox * T.MathUtils.smoothstep(margin, 0, 14) * clear;
    mat.color.setScalar(mode === "idle" ? 0.94 : 1.08);
  });
}

export function createContactOvalMaterial(alpha: number): T.ShaderMaterial {
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    uniforms: { uAlpha: { value: alpha } },
    vertexShader: `
      varying vec2 local;
      varying vec2 radius;
      void main(){
        radius=.5*${TEXELS_PER_METRE}.*vec2(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz));
        local=(uv-.5)*2.*radius;
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform float uAlpha;
      varying vec2 local;
      varying vec2 radius;
      void main(){
        vec2 q=floor(local+.5)/max(radius,vec2(.25));
        float r=dot(q,q);
        if(r>=1.)discard;
        gl_FragColor=vec4(.022,.012,.010,uAlpha*(1.-smoothstep(.04,1.,r)));
      }`,
  });
  mat.customProgramCacheKey = () => "town-contact-oval-v1";
  return mat;
}

// Keep the contact patch on the tangent of the arch, independent of the
// standing card and its directional shadow. The fragment grid is in world texels.
export function contacts(k: Kit) {
  const shade = createContactOvalMaterial(0.72);
  k.effects.add(shade);
  const normal = new T.Vector3(),
    vertical = new T.Vector3(0, 1, 0);
  return (prop?: "cat" | "gramophone" | "lockkeeper") => {
    const disc = k.pivot(0, 0, 0);
    k.add(
      k.plane,
      shade,
      0xffffff,
      0,
      0,
      0,
      28 / TEXELS_PER_METRE,
      13 / TEXELS_PER_METRE,
      1,
      -Math.PI / 2,
      0,
      0,
      disc,
    );
    if (prop === "cat") disc.scale.set(1.57, 1, 1.78);
    if (prop === "gramophone") disc.scale.set(1.38, 1, 1.82);
    if (prop === "lockkeeper") disc.scale.set(1.62, 1, 1.35);
    return (x: number, z: number, pressure?: number) => {
      if (pressure !== undefined) {
        disc.scale.set(0.37 * pressure, 1, 0.44 * pressure);
        if (!pressure) {
          disc.position.y = -5;
          return;
        }
      } else if (!prop) {
        disc.scale.set(1, 1, 1);
      }
      if (prop === "cat" || prop === "gramophone") {
        const record = prop === "gramophone";
        disc.position.set(
          x - (record ? 0.041 : 0),
          objects[prop].y + (record ? -0.002 : 0.007),
          z - (record ? 0.109 : 0.086),
        );
        return;
      }
      const shiftX = prop === "lockkeeper" ? -0.18 : 0;
      const gx = x + shiftX;
      const bridge = bridgeBeneath(gx, z);
      const platform = deck(gx, z) || treadAt(gx, z);
      if (bridge) {
        const slope = (-8 * bridge.rise * (bridge.across ? gx - bridge.x : z - bridge.z)) / bridge.span ** 2;
        normal.set(bridge.across ? -slope : 0, 1, bridge.across ? 0 : -slope).normalize();
        disc.quaternion.setFromUnitVectors(vertical, normal);
      } else if (platform) {
        // The north deck spans a sloping bank. Following the soil here would
        // sink one edge of the contact patch through the level planks.
        disc.quaternion.identity();
      } else {
        const dx = meadowHeight(gx + 0.1, z) - meadowHeight(gx - 0.1, z);
        const dz = meadowHeight(gx, z + 0.1) - meadowHeight(gx, z - 0.1);
        disc.quaternion.setFromUnitVectors(vertical, normal.set(-dx, 0.2, -dz).normalize());
      }
      disc.position.set(gx, height(gx, z) + (bridge || platform ? 0.009 : 0.017), z);
    };
  };
}

// One reusable, world-anchored puff per walker. A landing, not a render frame,
// starts its lifetime. The particles stay behind when the next step begins.
function footfall(
  k: Kit,
  index: number,
  role: "maker" | "scholar",
  press: (x: number, z: number, weight: number) => void,
) {
  const plant = footPlant(role);
  const dust = new T.MeshBasicMaterial({ transparent: true, depthWrite: false });
  k.effects.add(dust);
  const puff = k.pivot(0, -5, 0);
  const size = 1 / TEXELS_PER_METRE;
  for (let i = -1; i <= 1; i++)
    k.add(
      k.plane,
      dust,
      i ? 0xffdb99 : 0xffedc2,
      i * 0.049,
      Math.abs(i) * 0.031,
      i * 0.028,
      size,
      size,
      1,
      -incline,
      0,
      0,
      puff,
    );
  let born = -1,
    base = 0;
  return {
    update({ state, reduced }: Frame) {
      const p = state.residents[index]!;
      const anchor = plant(p);
      const { x, z, weight, landed } = anchor;
      press(x, z, weight);
      if (!reduced && landed) {
        base = height(x, z) + 0.027;
        puff.position.set(x, base, z);
        born = state.time;
      }
      const age = (state.time - born) / 0.24;
      dust.opacity = reduced || !p.walking ? 0 : 0.52 * Math.max(0, 1 - age);
      puff.position.y = dust.opacity > 0 ? base + Math.round(3 * age) * size : -5;
      return anchor;
    },
    hide() {
      press(0, 0, 0);
      dust.opacity = 0;
      puff.position.y = -5;
    },
  };
}

const kitCompanionsByKit = new WeakMap<Kit, HTMLImageElement>();
export function getKitCompanionsSheet(k: Kit): HTMLImageElement | undefined {
  return kitCompanionsByKit.get(k);
}

export interface PeopleOptions {
  /** True when createDynamicNpcStationRig owns station bubbles and #17/#21 NPC bodies. */
  hasNpcRig?: boolean;
}

export function people(k: Kit, sheet: HTMLImageElement, options?: PeopleOptions) {
  const hasNpcRig = Boolean(options?.hasNpcRig);
  kitCompanionsByKit.set(k, sheet);
  const contact = contacts(k);
  const map = k.sheetTexture(sheet, "companions");
  const paint = new T.MeshLambertMaterial({
    map,
    side: T.DoubleSide,
    depthWrite: true,
    depthTest: true,
    alphaTest: 0.42,
  });
  k.cutouts.add(paint);

  // Keep the thin painted outlines readable in the dappled canopy light.
  const [x, y, w, h] = frames.researcher.rect;
  paint.customProgramCacheKey = () => `town-resident-v1:${x},${y},${w},${h}`;
  paint.onBeforeCompile = (s) => {
    s.uniforms.dusk = k.env.dusk;
    // The card faces the camera for shading, but its sunlit face may be
    // the back. Let Three apply its ordinary shadow normal bias on that
    // side of the actual plane. Neither vertex positions nor Z are offset.
    s.vertexShader = `varying vec2 vCardPos;\n${s.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCardPos=position.xy;")
      .replace(
        "#include <shadowmap_vertex>",
        `
      #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
        vec3 sheetNormal=normalize(mat3(modelMatrix)*instanceMatrix[2].xyz);
        if ((directionalShadowMatrix[0]*vec4(sheetNormal,0.)).z>0.) sheetNormal=-sheetNormal;
        transformedNormal=mat3(viewMatrix)*sheetNormal;
      #endif
      #include <shadowmap_vertex>
    `,
      )}`;
    // Only the cyan circuitry on the researcher's board emits light. The
    // white coat, hands and the mechanic's paper keep their normal shading.
    residentShader(s);
    s.fragmentShader = `varying vec2 vCardPos;uniform float dusk;\n${s.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
     // Integrate 16-bit sprites into golden-hour sunset light: bottom 15% foot ground AO + warm peach-amber rim + non-black floor (>= 24/255 sRGB).
     float footAO=mix(.60,1.,smoothstep(0.,.17,vCardPos.y));
     float rim=smoothstep(.48,.96,vCardPos.y)*(1.-smoothstep(-.44,.38,vCardPos.x))*(1.-dusk*.82);
     vec3 skyBounce=diffuseColor.rgb*mix(vec3(.16,.14,.12),vec3(.13,.16,.22),dusk);
     outgoingLight=(outgoingLight*.96+skyBounce)*footAO+diffuseColor.rgb*vec3(.46,.28,.12)*rim;
     vec2 local=(vec2(vMapUv.x,1.-vMapUv.y)*vec2(textureSize(map,0))-vec2(${x}.,${y}.))/vec2(${w}.,${h}.);
     if(local.x>=0. && local.x<.35+.84*(local.y-.425) && local.y>.425 && local.y<.605){
       float circuit=smoothstep(.085,.43,diffuseColor.g-diffuseColor.r);
       outgoingLight+=vec3(.035,.56,.71)*circuit;
     }
     outgoingLight/=1.+.52*max(vec3(0.),outgoingLight-.83);
     // The compiler reserves pure white for single-texel catchlights.
     float spec=min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b));
     outgoingLight+=vec3(.65*smoothstep(.935,.998,spec));
     outgoingLight=max(outgoingLight,mix(vec3(.018,.015,.016),vec3(.014,.016,.024),dusk));
     #include <opaque_fragment>
     gl_FragColor.a=1.; // reserve the uninked tag for the painted silhouette
     `,
    )}`;
  };
  function card(initial: Pose, name: string = initial) {
    const root = k.pivot(0, 0, 0);
    const walking = name === "maker" || name === "scholar";
    // Lockkeeper, researcher, patcher and scholar_notes already stand upright at ~13.7 deg
    // via companionDepth() while preserving exact 76 texels/m orthographic projection;
    // stand up the flat operator card to 14 deg so it casts real 3D sun shadows too.
    const uprightOperator = name === "operator";
    const tilt = walking ? (8 * Math.PI) / 180 : uprightOperator ? (14 * Math.PI) / 180 : incline;
    const pitch = Math.cos(incline - tilt);
    root.rotation.x = -tilt;
    const g = new T.PlaneGeometry(1, 1, 12, initial === "operator" ? 48 : 16).translate(0, 0.5, 0);
    g.name = name;
    const count = walking ? 3 : 1;
    const step = new T.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    const ankle = new T.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    g.setAttribute("stance", step);
    g.setAttribute("ankle", ankle);
    const pos = g.getAttribute("position"),
      normal = g.getAttribute("normal"),
      uv = g.getAttribute("uv");
    const base = pos.clone(),
      vec = new T.Vector3();
    const facing = (Math.tan(incline - tilt) * frames[initial].height) / pitch;
    for (let i = 0; i < pos.count; i++) {
      pos.setZ(i, companionDepth(initial, base.getX(i), base.getY(i)));
      vec.set(1.15 * base.getX(i), facing + 0.63 * (base.getY(i) - 0.43), 1).normalize();
      normal.setXYZ(i, vec.x, vec.y, vec.z);
    }
    let current: Pose | undefined,
      flip = false;
    function show(id: Pose, mirror = false) {
      if (current === id && flip === mirror) return;
      if (walking) {
        const [x, y, w, h] = frames[id].rect;
        for (let i = 0; i < count; i++) {
          step.setXYZW(i, 0, x + w / 2, companions.height - y - h, 0);
          ankle.setXYZW(i, 0, 0, 0, w / 2);
        }
        step.needsUpdate = ankle.needsUpdate = true;
      }
      current = id;
      flip = mirror;
      root.scale.set(frames[id].width, frames[id].height / pitch, 1);
      setFrame(uv, base, id, mirror);
    }
    show(initial);
    k.add(g, paint, 0xffffff, 0, 0, 0, 1, 1, 1, 0, 0, 0, root);
    // The feet use the same atlas, geometry, draw call and shadow material.
    // Keep inactive instances beyond the far plane of both cameras.
    const hidden = -100;
    function lowerLeg() {
      if (!walking) return;
      const leg = k.pivot(0, hidden, 0);
      leg.rotation.x = -tilt;
      k.add(g, paint, 0xffffff, 0, 0, 0, 1, 1, 1, 0, 0, 0, leg);
      return leg;
    }
    const shoe = lowerLeg(),
      swinging = lowerLeg();
    // x, y, z are real coordinates. The shader maps only the cloth between
    // the rigid cuff and the common hip row, in both the lit and shadow passes.
    function placeLeg(
      leg: T.Object3D,
      index: number,
      x: number,
      y: number,
      z: number,
      hip: number,
      half: number,
      heel = 0,
    ) {
      leg.position.set(x, y, z);
      leg.scale.copy(root.scale);
      const rise = ((z - root.position.z) * sin - (y - root.position.y) * cos) * CHAR_TEXELS_PER_METRE;
      step.setX(index, (x - root.position.x) * (flip ? -1 : 1) * CHAR_TEXELS_PER_METRE);
      step.setW(index, hip);
      ankle.setXYZ(index, half, Math.max(1, Math.abs(hip) + rise), heel);
    }
    function support(p: Walker, id: Pose, foot: FootPlant) {
      if (!shoe || !swinging || !(name === "maker" || name === "scholar")) return;
      swinging.position.y = hidden;
      if (!p.walking) {
        shoe.position.y = hidden;
        return;
      }
      const beat = beatDistance(name);
      const q = p.stride / beat;
      const profile = p.face === "left" || p.face === "right";
      // Positive rows identify a profile. Negative rows identify a frontal
      // or rear view, whose boot cuff is lower in the source art.
      const hip = profile ? (name === "maker" ? 25 : 21) : name === "maker" ? -19 : -17;
      step.setW(0, hip);
      step.needsUpdate = ankle.needsUpdate = true;
      if (profile) {
        // Contact boots lie one beat to either side of centre in the
        // authored pose. On a diagonal each boot needs its own X and Z.
        const t = q % 2;
        const side = frames[id].rise ? 0 : t < 1 ? 1 : -1;
        const offset = (side * beat * (flip ? -1 : 1)) / UNIT;
        placeLeg(shoe, 1, foot.x - offset, supportHeight(foot.x, foot.z, 0.095), foot.z, hip, side);
        if (side) {
          const x = 2 * root.position.x - foot.x;
          const z = 2 * root.position.z - foot.z;
          const lift = (Math.min(t, 2 - t) * beat * 0.52) / (cos * UNIT);
          placeLeg(swinging, 2, x + offset, supportHeight(x, z, 0.095) + lift, z, hip, -side);
        }
        return;
      }
      const pair = Math.floor((q + 0.5 + 1e-9) / 2);
      const phase = q - pair * 2;
      const half = pair % 2 ? 1 : -1;
      // Roll the incoming heel along the path, then hold the ground point.
      const lead = ((plantBeats * 0.5 + 2.2 * phase) * beat) / UNIT;
      const z = phase < 0 ? root.position.z + foot.dz * lead : foot.z;
      const x = phase < 0 ? root.position.x + foot.dx * lead : foot.x - half * bootOffset;
      const y = supportHeight(x + half * bootOffset, z, 0.045);
      placeLeg(shoe, 1, x, y, z, hip, half, heelRows[id]);
      // Let the free knee turn out if the planted boot crosses the hip
      // centre on a tight diagonal. Preserve one boot width of clearance.
      const spread = Math.max(0, 12 / CHAR_TEXELS_PER_METRE - 2 * bootOffset + half * (root.position.x - x));
      placeLeg(swinging, 2, root.position.x - half * spread, root.position.y, root.position.z, hip, -half);
    }
    function hideSupport() {
      if (!shoe || !swinging) return;
      shoe.position.y = hidden;
      swinging.position.y = hidden;
      if (step.getW(0) !== 0) {
        step.setW(0, 0);
        step.needsUpdate = true;
      }
    }
    return { root, show, pos, base, support, hideSupport };
  }

  const hideHeroForBake =
    typeof window !== "undefined" && new URLSearchParams(window.location.search).has("bake");

  posts.forEach(({ role }, i) => {
    if (role === "maker" && hideHeroForBake) return;
    // In live WebGL town (hasNpcRig), #17 lockkeeper and #21 scholar_notes are owned by npcRig
    // (`npc-a5-lock` & `npc-a5-lotus`), eliminating duplicate twin bodies (P1-4).
    if (hasNpcRig && (role === "lockkeeper" || role === "scholar_notes")) return;
    function addResident() {
      const pose = role === "maker" ? "back_idle" : role === "scholar" ? "scholar_down_idle" : role;
      const h = frames[pose].height;
      const { root, show, base, pos, support, hideSupport } = card(pose, role);
      const ground = contact(role === "lockkeeper" ? "lockkeeper" : undefined);
      const footprint = role === "maker" || role === "scholar" ? footfall(k, i, role, contact()) : null;
      const marker = role === "maker" ? k.pivot(0, 0, 0) : null;
      if (marker)
        k.add(new T.OctahedronGeometry(0.064), k.glow, 0xffda79, 0, 0, 0, 1, 1.45, 0.85, 0, 0, 0, marker);
      let lastBreathStep = 0;
      let lastOperatorTime = Number.NaN;
      let lastOperatorValve: number | undefined;
      k.motion.push((frame) => {
        const { state, reduced } = frame;
        const p = state.residents[i]!,
          x = east(p),
          z = south(p);
        const { id, mirror } = gait(role, p);
        show(id, mirror);
        const aboard = role === "maker" && frame.ferryRide?.mode === "boat";
        if (aboard) ground(x, z, 0);
        else ground(x, z);
        const deckY = aboard
          ? ferryWaterHeight(x, z) + 0.16 + 0.015 * Math.sin(state.time * 4.2)
          : role === "maker" || role === "scholar"
            ? supportHeight(x, z)
            : height(x, z);
        // Pixel-pure 3.4s 1px upper-body-only breathing: legs/boots stay frozen (0 scale.y stretch!).
        const stationary = role !== "maker" && role !== "scholar";
        const breathStep =
          stationary && role !== "operator" && !reduced && state.time > 0
            ? Math.round(0.5 + 0.5 * Math.sin((state.time * 2 * Math.PI) / 3.4 + i * 2.09))
            : 0;
        root.position.set(x, deckY, z);
        if (stationary && role !== "operator" && breathStep !== lastBreathStep) {
          lastBreathStep = breathStep;
          const dy = breathStep / (frames[id].height * CHAR_TEXELS_PER_METRE);
          for (let j = 0; j < pos.count; j++) {
            const by = base.getY(j);
            pos.setY(j, by >= 0.42 ? by + dy : by);
          }
          pos.needsUpdate = true;
        }
        if (footprint) {
          if (aboard) {
            footprint.hide();
            hideSupport();
          } else {
            support(p, id, footprint.update(frame));
          }
        }
        const act5Valve =
          !frame.study && frame.propPatch && (frame.propPatch.act === undefined || frame.propPatch.act === 5)
            ? frame.propPatch.valveIndex
            : undefined;
        if (
          role === "operator" &&
          (Number.isNaN(lastOperatorTime) ||
            Math.abs(state.time - lastOperatorTime) > 1e-4 ||
            act5Valve !== lastOperatorValve)
        ) {
          lastOperatorTime = state.time;
          lastOperatorValve = act5Valve;
          // Bend only the outstretched forearms. Inverse-transform each
          // knob's world-space displacement into the tilted card.
          const first = controls[0]!,
            second = controls[1]!;
          const overrideDelta = act5Valve !== undefined ? (act5Valve - 1) * 0.34 : undefined;
          const upper = first.displacement(state.time, overrideDelta),
            lower = second.displacement(state.time, overrideDelta);
          for (let j = 0; j < pos.count; j++) {
            const a = base.getX(j),
              b = base.getY(j);
            const nearFirst = Math.abs(b - first.handY) < Math.abs(b - second.handY);
            const hand = nearFirst ? first : second;
            const w =
              (1 - T.MathUtils.smoothstep(Math.abs(a - hand.handX), 0.19, 0.56)) *
              (1 - T.MathUtils.smoothstep(Math.abs(b - hand.handY), 0.055, 0.12));
            const d = nearFirst ? upper : lower;
            pos.setXYZ(j, a + (w * d.x) / root.scale.x, b + (w * d.y * cos) / h, w * d.y * sin);
          }
          pos.needsUpdate = true;
        }
        if (marker) {
          const offset = frames[id].height + 0.146 + 0.022 * Math.sin(state.time * 2.49);
          marker.position.copy(root.position);
          marker.position.x = x;
          marker.position.y += offset * Math.cos(incline);
          marker.position.z -= offset * Math.sin(incline);
        }
      });
      if (!hasNpcRig && role !== "maker" && role !== "scholar") bubble(k, map, root, role);
    }
    if (role === "maker" || role === "scholar") addResident();
    else k.zone(stations[role].zone, addResident);
  });
  k.zone("cafe", () => {
    const cat = card("cat").root;
    cat.position.copy(objects.cat);
    contact("cat")(objects.cat.x, objects.cat.z);
    const player = card("gramophone").root;
    player.position.copy(objects.gramophone);
    contact("gramophone")(objects.gramophone.x, objects.gramophone.z);
    if (!hasNpcRig) bubble(k, map, player, "gramophone");
    // Transient purr-heart particles when petting Orange Cat in RPG dialogue (P2-7).
    const hearts = Array.from({ length: 3 }, (_, hi) => {
      const p = k.pivot(objects.cat.x, -24, objects.cat.z);
      k.box(k.glow, hi % 2 === 0 ? 0xff7b9c : 0xffb3c6, 0, 0, 0, 0.085, 0.085, 0.05, 0, 0, Math.PI / 4, p);
      return p;
    });
    let lastHeartCount = 0;
    let heartBorn = -99;
    k.motion.push(({ state, ambientTime, propPatch, activeNpcId, reduced }) => {
      const t = ambientTime ?? state.time;
      const count = activeNpcId === "npc-a5-cat" ? (propPatch?.purrHearts ?? 0) : 0;
      if (count > lastHeartCount) heartBorn = t;
      lastHeartCount = count;
      const age = t - heartBorn;
      const alive = count > 0 && age >= 0 && age < 1.35;
      for (let hi = 0; hi < hearts.length; hi++) {
        const hPivot = hearts[hi]!;
        if (!alive) {
          hPivot.position.y = -24;
          hPivot.scale.setScalar(0.0001);
          continue;
        }
        const u = Math.max(0, Math.min(1, (age - hi * 0.12) / 1.05));
        const vis = u > 0 && u < 1;
        hPivot.position.set(
          objects.cat.x + (hi - 1) * 0.16 + (reduced ? 0 : Math.sin(u * 6 + hi) * 0.04),
          objects.cat.y + 0.54 + u * 0.56,
          objects.cat.z,
        );
        hPivot.scale.setScalar(vis ? Math.sin(u * Math.PI) * 1.15 : 0.0001);
      }
    });
  });
  if (!hasNpcRig) {
    k.zone(22, () => {
      const crest = k.pivot(0, 0, 0);
      crest.position.copy(objects.scheduler);
      bubble(k, map, crest, "scheduler");
    });
  }
  for (const x of [-0.836, 9.208])
    k.zone(x > 0 ? "brook" : "middle", () => {
      const { root, show } = card("raised");
      k.motion.push(({ state, reduced }) => {
        // Flap 3 crisp beats (0.85s) -> glide smoothly with wings open (1.55s); zero Z-rotation subpixel shimmer.
        const cycleT = reduced ? 0 : (state.time + (x > 0 ? 1.15 : 0)) % 2.4;
        const flapping = !reduced && cycleT < 0.85;
        const up = flapping ? Math.sin((cycleT / 0.85) * Math.PI * 6) > 0 : true;
        show(up ? "raised" : "wings", x > 0);
        const offset = 0.286;
        const bob = reduced
          ? 0
          : Math.round(Math.sin((state.time * 2 * Math.PI) / 2.4 + x) * 2) / CHAR_TEXELS_PER_METRE;
        root.position.set(
          x,
          1.02 + bob - offset * Math.cos(incline),
          (x > 0 ? -0.696 : -1.346) + offset * Math.sin(incline),
        );
        root.rotation.z = 0;
      });
    });
  const cursor = k.pivot(0, 0, 0);
  for (const { x, z, width } of cursorPixels)
    k.add(k.plane, k.glow, 0xffdf96, x, 0, z, width, 1 / TEXELS_PER_METRE, 1, -Math.PI / 2, 0, 0, cursor);
  const dots = Array.from({ length: 42 }, () => {
    const dot = k.pivot(0, 0, 0);
    k.orb(k.glow, 0xffecac, 0, 0, 0, 0.061, 0.027, 0.061, 0, 0, 0, dot);
    return dot;
  });
  k.motion.push(({ state }) => {
    const target = state.hover;
    if (target) {
      const x = east(target),
        z = south(target);
      const b = crossings[bridgeAt(x, z)];
      const slope = b ? Math.atan((-8 * b.rise * (b.across ? x - b.x : z - b.z)) / (b.span * b.span)) : 0;
      cursor.rotation.set(b?.across ? 0 : -slope, 0, b?.across ? slope : 0);
      cursor.position.set(x, height(x, z) + 0.023, z);
    } else cursor.position.y = -5;
    // Walk the remaining polyline once, keeping the dots fixed to the ground.
    const hero = state.residents[0]!;
    let x = east(hero),
      z = south(hero),
      next = 0.43 - ((hero.stride / UNIT) % 0.36),
      i = 0;
    for (const p of hero.path) {
      const dx = east(p) - x,
        dz = south(p) - z,
        length = Math.hypot(dx, dz);
      while (next <= length && i < dots.length) {
        const a = x + (dx * next) / length,
          b = z + (dz * next) / length;
        dots[i++]!.position.set(a, height(a, b) + 0.035, b);
        next += 0.36;
      }
      if (i === dots.length) break;
      next -= length;
      x += dx;
      z += dz;
    }
    while (i < dots.length) dots[i++]!.position.y = -5;
  });
}
