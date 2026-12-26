import * as T from "three";
import { UNIT, WORLD_H, WORLD_W } from "../../sim/town/world";

const side = 2;
const cols = Math.ceil(WORLD_W / (UNIT * side));
const rows = Math.ceil(WORLD_H / (UNIT * side));

// All lamp origins are fixed, including the lenses on the four lighthouses.
// A two-metre square needs only the lights whose spheres can reach it.
// List every intersection, so panning cannot change a board's illumination.
export function lanternGrid(lamps: readonly T.PointLight[]) {
  const cells = Array.from({ length: cols * rows }, () => [] as T.PointLight[]);
  let slots = 1;
  const switches = new Map<T.PointLight, number[]>();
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
        if (dx * dx + dz * dz <= r * r) slots = Math.max(slots, cells[row * cols + col]!.push(lamp));
      }
    if (lamp.userData.switched) switches.set(lamp, []);
  }
  // Two RGBA texels per entry. A zero radius terminates a partially filled cell.
  const data = new Float32Array(cols * rows * slots * 8);
  const map = new T.DataTexture(data, cols * slots * 2, rows, T.RGBAFormat, T.FloatType);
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
  return {
    map,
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
export const lambertLamps = `
#include <lights_fragment_begin>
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
   vec4 light=texelFetchOffset(townLamps,loc,0,ivec2(1,0));
   if(light.w==0.)continue;
   float flicker=1.+.034*sin(origin.z+lampTime*4.2);
   float power=light.w*flicker*mix(.30,1.,lampNight);
   directLight.color=light.rgb*power*getDistanceAttenuation(d,origin.w,1.33);
   directLight.direction=mat3(viewMatrix)*delta/max(.0001,d);
   directLight.visible=true;
   RE_Direct(directLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
 }
}
`;
