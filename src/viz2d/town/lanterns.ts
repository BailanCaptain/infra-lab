import * as T from "three";
import { UNIT, WORLD_H, WORLD_W } from "../../sim/town/world";

const side = 2;
const cols = Math.ceil(WORLD_W / (UNIT * side));
const rows = Math.ceil(WORLD_H / (UNIT * side));

// WebGL accepts null to unbind a program. Route through Three's state
// cache as well, or consecutive draws using one material skip the upload.
function unbindProgram({ useProgram: bindProgram }: { useProgram(program: WebGLProgram | null): boolean }) {
  bindProgram(null);
}

// All lamp origins are fixed, including the lenses on the four lighthouses.
// A two-metre square needs only the lights whose spheres can reach it.
// List every intersection, so panning cannot change a board's illumination.
export function lanternGrid(initialLamps: readonly T.PointLight[]) {
  let slots = 1;
  let data = new Float32Array(cols * rows * 8);
  const map = new T.DataTexture(data, cols * 2, rows, T.RGBAFormat, T.FloatType);
  const switches = new Map<T.PointLight, number[]>();
  const receivers: { bounds: T.Box3; part: T.InstancedMesh }[] = [];
  function classify(lamps: readonly T.PointLight[]) {
    // Include switched-off lights: their radius doesn't change when they
    // turn back on. Bounds already include the maximum leaf displacement.
    for (const { bounds, part } of receivers) {
      part.userData.lampEnabled = lamps.some(
        (lamp) => bounds.distanceToPoint(lamp.position) <= lamp.distance,
      );
    }
  }

  function rebuild(lamps: readonly T.PointLight[]) {
    const cells = Array.from({ length: cols * rows }, () => [] as T.PointLight[]);
    let nextSlots = 1;
    switches.clear();
    for (const lamp of lamps) {
      lamp.intensity = lamp.distance > 3 ? 5.81 : lamp.userData.carried ? 0.57 : 2.68;
      const { x, z } = lamp.position,
        r = lamp.distance;
      const left = Math.max(0, Math.floor((x - r) / side + cols / 2));
      const back = Math.max(0, Math.floor((z - r) / side + rows / 2));
      const right = Math.min(cols - 1, Math.floor((x + r) / side + cols / 2));
      const front = Math.min(rows - 1, Math.floor((z + r) / side + rows / 2));
      for (let row = back; row <= front; row++)
        for (let col = left; col <= right; col++) {
          const dx = Math.max(0, Math.abs((col + 0.5 - cols / 2) * side - x) - side / 2);
          const dz = Math.max(0, Math.abs((row + 0.5 - rows / 2) * side - z) - side / 2);
          if (dx * dx + dz * dz <= r * r)
            nextSlots = Math.max(nextSlots, cells[row * cols + col]!.push(lamp));
        }
      if (lamp.userData.switched) switches.set(lamp, []);
    }
    // Keep the existing backing DataTexture dimensions when slots fit to avoid texture reallocations;
    // when growing, dispose the old immutable WebGL2 storage handle so Three.js reallocates texStorage2D.
    if (nextSlots > slots || data.length !== cols * rows * slots * 8) {
      slots = Math.max(slots, nextSlots);
      data = new Float32Array(cols * rows * slots * 8);
      map.dispose();
      map.image = { data, width: cols * slots * 2, height: rows };
    } else {
      data.fill(0);
    }
    cells.forEach((cell, i) => {
      for (const [j, lamp] of cell.entries()) {
        const offset = (i * slots + j) * 8;
        lamp.position.toArray(data, offset);
        data[offset + 3] = lamp.distance;
        lamp.color.toArray(data, offset + 4);
        data[offset + 7] = lamp.visible ? lamp.intensity : 0;
        switches.get(lamp)?.push(offset + 7);
      }
    });
    map.needsUpdate = true;
    classify(lamps);
  }

  rebuild(initialLamps);
  return {
    map,
    rebuild,
    bind(mesh: T.InstancedMesh, parts: T.InstancedMesh[], enabled: { value: number }) {
      const moving = mesh.instanceMatrix.usage === T.DynamicDrawUsage;
      if (!moving) {
        const matrix = new T.Matrix4();
        for (const part of parts) {
          if (!part.boundingBox) part.computeBoundingBox();
          let pad = 0.001;
          if (part.customDepthMaterial) {
            for (let i = 0; i < part.count; i++) {
              part.getMatrixAt(i, matrix);
              pad = Math.max(pad, 0.001 + 0.035 * matrix.getMaxScaleOnAxis());
            }
          }
          receivers.push({ bounds: part.boundingBox!.clone().expandByScalar(pad), part });
        }
      }
      const before = mesh.onBeforeRender;
      mesh.onBeforeRender = function (renderer, scene, camera, geometry, material, group) {
        before.call(this, renderer, scene, camera, geometry, material, group);
        const next = Number(moving || parts.some((part) => part.visible && part.userData.lampEnabled));
        if (enabled.value === next) return;
        enabled.value = next;
        unbindProgram(renderer.state);
      };
    },
    classify,
    update() {
      for (const [lamp, entries] of switches) {
        if (!entries.length || Boolean(data[entries[0]!]) === lamp.visible) continue;
        for (const index of entries) data[index] = lamp.visible ? lamp.intensity : 0;
        map.needsUpdate = true;
      }
    },
  };
}

export const lampUniforms = `
varying vec3 lampPoint;
uniform highp sampler2D townLamps;
uniform float lampTime, lampNight;
`;
const lampLoop = `
ivec2 tile=ivec2(floor(lampPoint.xz/${side}.+vec2(${cols}.,${rows}.)*.5));
if(all(greaterThanEqual(tile,ivec2(0)))&&all(lessThan(tile,ivec2(${cols},${rows})))){
 int stride=textureSize(townLamps,0).x/${cols};
 for(int j=0;j<stride;j+=2){
   ivec2 loc=ivec2(tile.x*stride+j,tile.y);
   vec4 origin=texelFetch(townLamps,loc,0);
   if(origin.w==0.)break;
   vec3 delta=origin.xyz-lampPoint;
   float d=length(delta);
   if(d>=origin.w)continue;
   directLight.direction=mat3(viewMatrix)*delta/max(.0001,d);
   if(dot(geometryNormal,directLight.direction)<=0.)continue;
   vec4 light=texelFetchOffset(townLamps,loc,0,ivec2(1,0));
   if(light.w==0.)continue;
   float flicker=1.+.034*sin(origin.z+lampTime*4.2);
   float power=light.w*flicker*mix(.30,1.,lampNight);
   directLight.color=light.rgb*power*getDistanceAttenuation(d,origin.w,1.33);
   directLight.visible=true;
   RE_Direct(directLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
 }
}
`;
// Independently mounted NPC sheets share the loop but don't bind a batch flag.
export const lambertLamps = `#include <lights_fragment_begin>
${lampLoop}`;
export const batchedLamps = `#include <lights_fragment_begin>
if(lampEnabled>.5){${lampLoop}}`;
