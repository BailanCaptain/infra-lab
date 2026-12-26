import { AdditiveBlending, type Bone, ShaderMaterial } from "three";
import { cos, sin } from "../../sim/town/world";
import type { Device } from "./device";
import type { Kit } from "./scene";
import { TEXELS_PER_METRE } from "./texels";
import { ferryLights, passage, type Vessel, vessels } from "./voyage";

// A small patch in the actual water plane per boat. It shares the hull's
// joint and depth test. Keeping the disturbance local also avoids iterating
// over every ship in the full river/sea fragment shader.
const patches = new WeakMap<Kit, ShaderMaterial>();
export function waterline(
  kit: Kit,
  hull: Bone,
  length: number,
  width: number,
  z: number,
  heading: number,
  y: number,
) {
  let patch = patches.get(kit);
  if (!patch) {
    patch = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { t: kit.env.t, dusk: kit.env.dusk },
      vertexShader: `
        varying vec2 axis;
        varying vec2 radius;
        void main(){
          axis=vec2(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz));
          radius=max(vec2(.01),axis*.5-.184);
          axis*=position.xy;
          gl_Position=projectionMatrix*viewMatrix*modelMatrix*instanceMatrix*vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec2 axis;
        varying vec2 radius;
        uniform float t,dusk;
        void main(){
          vec2 a=(floor(axis*${TEXELS_PER_METRE}.)+.5)/${TEXELS_PER_METRE}.;
          float w=sin(a.x*16.+a.y*11.-3.*t)+.53*cos(19.*a.y-8.*a.x+t);
          // Correct for curvature at the two ends. Scaling by the minor
          // radius alone makes the crest hit the edge of a long raft's quad.
          vec2 unit=a/radius;
          float r=length(unit);
          float d=(r-1.)*r/max(.001,length(unit/radius))+.019*w;
          float contact=1.-smoothstep(-.092,.145,d);
          float lace=(1.-smoothstep(.013,.042,abs(d-.066)))*smoothstep(-.62,.58,w);
          vec3 crest=mix(vec3(.66,1.,.941),vec3(.19,.61,.77),dusk);
          float alpha=floor(8.*(.593*contact+.663*lace)+.43)/8.;
          gl_FragColor=vec4(mix(vec3(.007,.065,.074),crest,lace),alpha);
        }`,
    });
    kit.effects.add(patch);
    patches.set(kit, patch);
  }
  kit.add(
    kit.plane,
    patch,
    0xffffff,
    0,
    y,
    z,
    length + 0.368,
    width + 0.368,
    1,
    -Math.PI / 2,
    0,
    heading,
    hull,
  );
}

const wakes = new WeakMap<Kit, ShaderMaterial>();
function sternFoam(kit: Kit) {
  let foam = wakes.get(kit);
  if (foam) return foam;
  foam = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { t: kit.env.t, dusk: kit.env.dusk },
    vertexShader: `
      varying vec2 span;
      varying vec2 offset;
      void main(){
        span=vec2(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz));
        offset=vec2(.5-position.x,position.y)*span;
        gl_Position=projectionMatrix*viewMatrix*modelMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 span;
      varying vec2 offset;
      uniform float t,dusk;
      void main(){
        vec2 a=(floor(offset*${TEXELS_PER_METRE}.)+.5)/${TEXELS_PER_METRE}.;
        float trail=a.x/max(.01,span.x);
        float u=a.x-t*.76;
        float curl=.019*sin(17.*u-9.*a.y)+.012*cos(41.*u+13.*a.y);
        float gap=abs(a.y+curl)-(.081*span.y+.29*a.x);
        float phase=.52+.28*cos(27.*u+11.*a.y)+.2*sin(44.*u-23.*a.y);
        float ridge=1.-smoothstep(.014,.048+.018*phase,abs(gap));
        float inside=1.-smoothstep(-.045,.025,gap);
        float cap=max(ridge*(.54+.46*phase),inside*smoothstep(.61,.89,phase));
        float fade=smoothstep(.0,.107,a.x)*(1.-smoothstep(.21,1.,trail));
        float alpha=floor(8.*fade*(.21*inside+.77*cap)+.5)/8.;
        vec3 glint=mix(vec3(.75,1.,.97),vec3(.13,.49,.64),dusk);
        gl_FragColor=vec4(mix(vec3(.019,.49,.432),glint,cap),alpha);
      }`,
  });
  kit.effects.add(foam);
  wakes.set(kit, foam);
  return foam;
}

// The two sources move with the ferry. The reflecting facets belong to
// the river's texel grid so they brighten and fade as the boat passes.
function reflectedCargo(kit: Kit, root: Bone) {
  const gleam = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { t: kit.env.t, dusk: kit.env.dusk },
    vertexShader: `
      varying vec2 water, origin;
      varying vec3 tint;
      void main(){
        mat4 pose=modelMatrix*instanceMatrix;
        vec4 point=pose*vec4(position,1.);
        water=point.xz;
        origin=pose[3].xz;
        tint=instanceColor;
        gl_Position=projectionMatrix*viewMatrix*point;
      }`,
    fragmentShader: `
      varying vec2 water, origin;
      varying vec3 tint;
      uniform float t,dusk;
      void main(){
        vec2 cell=(floor(water*${TEXELS_PER_METRE}.)+.5)/${TEXELS_PER_METRE}.;
        vec2 offset=cell-origin;
        float wave=sin(52.*cell.y+6.*cell.x+3.*t)+.46*cos(97.*cell.y-13.*cell.x-4.*t);
        offset.x+=.048*wave;
        vec2 q=offset*vec2(4.2,2.42);
        float light=1.-smoothstep(.04,1.,dot(q,q));
        float fleck=smoothstep(.28,1.07,wave);
        float strength=light*(.16+.72*fleck)*mix(.24,.78,dusk);
        gl_FragColor=vec4(tint,floor(24.*strength+.5)/24.);
      }`,
  });
  kit.effects.add(gleam);
  const lens = kit.pivot(0, 0, 0, root);
  for (const light of ferryLights)
    kit.add(kit.plane, gleam, light.tint, light.x, 0.018, light.z, 0.7, 0.92, 1, -Math.PI / 2, 0, 0, lens);
  return lens;
}

// Keep the two sheets at the water level as the artwork bobs. Reversing a
// replay or drawing a second viewport must never inherit another ship's wake.
export function launch(d: Device, id: Vessel) {
  const { card, scale, keel, stern } = vessels[id];
  const { k, plot } = d;
  const root = d.joint(0, 0, 0),
    craft = k.pivot(0, 0, 0, root);
  d.art(card, 0, 0, 0, scale, craft);
  waterline(k, root, keel[0], keel[1], keel[2], keel[3], 0.014);
  const light = id === "ferry" ? reflectedCargo(k, root) : undefined;
  const tail = k.pivot(stern[0], 0.016, stern[1], root);
  tail.rotation.y = -stern[2];
  k.add(k.plane, sternFoam(k), 0xffffff, -0.5, 0, 0, 1, stern[4], 1, -Math.PI / 2, 0, 0, tail);
  d.animate((p, s, f) => {
    if (id === "ferry" && f.arcadeState?.levelId === 4) {
      root.scale.setScalar(0.0001);
      tail.scale.x = 0.0001;
      return;
    }
    const ship = passage(id, s, p);
    root.position.set(plot.x + ship.x, plot.y, plot.z + ship.z);
    root.scale.setScalar(ship.visible ? 1 : 0.0001);
    craft.position.y = ship.y;
    if (light) light.position.z = (ship.y * cos) / sin;
    tail.scale.x = Math.max(0.0001, ship.wake);
  });
}
