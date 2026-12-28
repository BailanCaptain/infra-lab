import * as T from "three";
import { attendants, land } from "../../sim/town/park";
import { cos, east, sin, south } from "../../sim/town/world";
import { spriteShader } from "./atlas";
import { placeCraft3D } from "./crafts3d";
import { contacts } from "./people";
import { bubbleSpace } from "./poses";
import { attachment, type Part, workshopMesh } from "./relief";
import type { Kit } from "./scene";
import { CHAR_TEXELS_PER_METRE, type Craft, workshops } from "./texels";

// Grounded 2D pixel artisans + proximity emote icons live on the workshop sheet,
// while all 19 non-character mechanisms, signboards, vessels, and lighthouses
// are built as true 3D Kit pixel-material structures in crafts3d.ts.
export function workshopArt(k: Kit, sheet: HTMLImageElement) {
  let paper: T.MeshLambertMaterial | undefined;
  let speech: T.MeshBasicMaterial | undefined;
  const ensureMaterials = () => {
    if (paper && speech) return { paper, speech };
    const map = k.sheetTexture(sheet, "workshops");
    paper = new T.MeshLambertMaterial({ map, side: T.DoubleSide, alphaTest: 0.5 });
    k.cutPaper.add(paper);
    paper.onBeforeCompile = (s) => {
      s.uniforms.dusk = k.env.dusk;
      s.vertexShader = `varying vec2 vCraftPos;\n${s.vertexShader
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCraftPos=position.xy;")
        .replace(
          "#include <normal_vertex>",
          `
      #include <normal_vertex>
      vNormal=normalize(mix(vec3(0.,0.,1.),vNormal,.38));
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
      s.fragmentShader = `uniform float dusk;varying vec2 vCraftPos;\n${spriteShader(
        s.fragmentShader,
      ).replace(
        "#include <opaque_fragment>",
        `
    // Ground contact AO near bottom 25cm + warm golden-hour top-left rim light.
    float baseAO=mix(.64,1.,smoothstep(0.,.26,vCraftPos.y));
    float craftRim=smoothstep(.45,1.25,vCraftPos.y)*(1.-smoothstep(-.45,.35,vCraftPos.x))*(1.-dusk*.82);
    outgoingLight=(.96*outgoingLight+.058*diffuseColor.rgb)*baseAO+diffuseColor.rgb*vec3(.34,.24,.11)*craftRim;
    outgoingLight/=1.+.51*max(vec3(0.),outgoingLight-.877);
    float lightMark=min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b));
    outgoingLight+=vec3(.52*smoothstep(.94,.999,lightMark));
    #include <opaque_fragment>
    gl_FragColor.a=1.;`,
      )}`;
    };
    speech = new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
    speech.onBeforeCompile = (s) => {
      s.fragmentShader = spriteShader(s.fragmentShader);
    };
    k.effects.add(speech);
    return { paper, speech };
  };
  const shapes = new Map<string, T.BufferGeometry>();
  function place(
    name: Craft,
    x: number,
    y: number,
    z: number,
    scale = 1,
    parent?: T.Object3D,
    mode: "default" | "icon" | "left" | Part = "default",
  ) {
    if (mode !== "icon" && placeCraft3D(k, name, x, y, z, scale, parent, mode)) return;
    const mats = ensureMaterials();
    const id = `${name}-${mode}`;
    let shape = shapes.get(id);
    if (!shape) {
      shape = workshopMesh(name, mode);
      shapes.set(id, shape);
    }
    k.add(
      shape,
      mode === "icon" ? mats.speech : mats.paper,
      0xffffff,
      x,
      y,
      z,
      scale,
      scale,
      scale,
      0,
      0,
      0,
      parent,
    );
  }
  const contact = contacts(k);
  // In the full town scene (`people()` has already registered `k.cutouts.size > 0`), all 8 outer
  // artisans are embodied by `createDynamicNpcStationRig` (`NPC_STATIONS`), so skipping this legacy
  // loop avoids allocating unused paper/speech materials and eliminates duplicate twin bodies
  // while preserving standalone `workshopArt(kit, ...)` relief-registration unit tests.
  if (k.cutouts.size === 0) {
    for (const [n, role, icon, x, z] of attendants)
      k.zone(n, () => {
        const y = land(x, z) + 0.002;
        const body = k.pivot(x, y, z);
        place(role, 0, 0, 0, 1, body);
        if (role === "watchkeeper" || role === "ferryman") {
          const high = role === "watchkeeper";
          const hand = attachment(
            role,
            workshops.frames[role].rect[2] / 2 + (high ? -25 : 18),
            high ? 42 : 16,
          );
          const lamp = new T.PointLight(high ? 0xffb659 : 0x47ecec, 0, 1.51, 1.33);
          lamp.position.set(x + hand.x, y + hand.y + 0.195, z + hand.z + 0.105);
          lamp.userData.carried = true;
          k.lamps.push(lamp);
        }
        contact()(x, z);
        const mark = k.pivot(x, y, z);
        place(icon, 0, 0, 0, 1, mark, "icon");
        const roleH = workshops.frames[role].height;
        k.motion.push(({ state, study, reduced, hostChapter }) => {
          const breath =
            reduced || state.time <= 0
              ? 0
              : Math.round(0.5 + 0.5 * Math.sin((state.time * 2 * Math.PI) / 3.4 + n * 1.3));
          body.scale.set(1, 1 + (breath * 1.1) / (roleH * CHAR_TEXELS_PER_METRE), 1);

          if (study) {
            mark.scale.setScalar(0.0001);
            return;
          }
          const hero = state.residents[0]!;
          const dist = Math.hypot(east(hero) - x, south(hero) - z);
          const showBubble = dist < 2.8 || hostChapter === n;
          if (!showBubble) {
            mark.scale.setScalar(0.0001);
            return;
          }
          const d = roleH + 0.08 + (reduced ? 0 : 0.025 * Math.sin(x + state.time * 2.46));
          mark.position.set(x, y + cos * d, z - sin * d);
          const badge = workshops.frames[icon];
          const space = bubbleSpace(state.residents, x, z * sin - y * cos - d, badge.width, badge.height);
          const prox = hostChapter === n ? 1 : T.MathUtils.smoothstep(2.8 - dist, 0, 0.75);
          const scale = hostChapter === n ? 1.16 : 1.06;
          mark.scale.setScalar(Math.max(0.0001, space * scale * prox));
        });
      });
  }
  return place;
}
export type Place = ReturnType<typeof workshopArt>;
