import type { RpgPropPatch } from "../../sim/town/rpgStation";
import { cos, sin, wheel } from "../../sim/town/world";
import { controls } from "./controls";
import { cell, type Joinery, type Point, rise } from "./mapJoinery";

// Project the drum's two rims and the separate wooden blades about
// the same tilted axle as the WebGL mill. Painter order only changes
// when a blade passes behind the hub.
export function mapMill(j: Joinery) {
  const { foot, plate, poly, beam, face, rock, wood, brass, boss } = j;
  const { x, y, z, angle, r, width, rate } = wheel;
  const shaft = Math.cos(angle),
    skew = Math.sin(angle);
  const axle = z - y * rise;
  const span = width / 2 - 0.047;
  const blades = Array.from({ length: 18 }, (_, i) => ({ a: (i * Math.PI) / 9, depth: 0, index: i }));
  function at(u: number, theta: number, radius: number): Point {
    const v = radius * Math.cos(theta);
    return [x + u * shaft + v * skew, axle - u * skew + v * shaft - radius * Math.sin(theta) * rise];
  }
  const ends = [at(-0.824, 0, 0), at(0.824, 0, 0)];
  function rim(u: number, t: number) {
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6 - t;
      beam(...at(u, a, 0), ...at(u, a, 0.91), 0.098, "#814e32");
      beam(...at(u, a, 0), ...at(u, a, 0.91), 0.038, wood);
    }
    for (let i = 0; i < 36; i++) {
      const a = (i * Math.PI) / 18 - t,
        b = a + Math.PI / 18;
      const p = at(u, a, 0.904),
        q = at(u, b, 0.904);
      beam(...p, ...q, 0.132, "#633a26");
      beam(...p, ...q, 0.088, "#a96b40");
      if (i % 3 === 0) boss(...p, 0.033);
    }
    boss(...at(u, 0, 0), 0.142);
  }
  function paddle(a: number) {
    const u = width / 2;
    const p = at(-u, a, r),
      q = at(u, a, r);
    const face = [p, q, at(u, a, r - 0.27), at(-u, a, r - 0.27)];
    poly(face, wood);
    poly(face, Math.sin(a) < 0 ? "#3520269f" : "#6f321c59");
    beam(...p, ...q, 0.069, "#73452c");
    beam(...p, ...q, cell, brass);
  }
  return (time: number, propPatch?: RpgPropPatch) => {
    const act5Valve =
      propPatch && (propPatch.act === undefined || propPatch.act === 5) ? propPatch.valveIndex : undefined;
    const boost = act5Valve !== undefined ? 0.65 + act5Valve * 0.38 : 1;
    foot(x, z, 0.669, 1.139, "#22434673");
    const spin = time * rate * boost;
    for (const [u, v] of ends) {
      plate(u, v + 0.151, 0.393, 0.516, rock, 0.365);
      boss(u, v, 0.14);
    }
    beam(...ends[0]!, ...ends[1]!, 0.118, "#65432e");
    beam(...ends[0]!, ...ends[1]!, 0.054, brass);
    for (const part of blades) {
      const a = (part.index * Math.PI) / 9 - spin;
      part.a = a;
      part.depth = Math.sin(a) * sin + Math.cos(a) * shaft * cos;
    }
    blades.sort((a, b) => a.depth - b.depth);
    for (const b of blades) if (b.depth < 0) paddle(b.a);
    rim(span, spin);
    rim(-span, spin);
    for (const b of blades) if (b.depth >= 0) paddle(b.a);
    for (const b of blades) {
      if (Math.sin(b.a) > -0.64) continue;
      const [px, pz] = at(0, b.a, r);
      for (let f = 0; f < 5; f++) {
        const t = (time * 2 + f * 0.362 + b.index * 0.217) % 1;
        face(
          px + (f - 2) * 0.132,
          pz + 0.32 * t - 0.14 * Math.sin(t * Math.PI),
          cell * ((f % 3) + 1),
          2 * cell,
          "#d4ffffc7",
        );
      }
    }
    // The control stand shares the painted palm centres. A static overhead
    // operator holds the levers at their zero stroke instead of waving past.
    plate(-3.38, -2.144 - 0.61 * rise, 0.748, 0.559, brass, 0.139);
    face(-3.38, -2.144 - 0.61 * rise, 0.573, 0.388, "#3e4542");
    for (const lever of controls) {
      const { x, y, z, angle, length } = lever;
      const effectiveAngle = act5Valve !== undefined ? angle + (act5Valve - 1) * 0.34 : angle;
      const foot = z - y * rise,
        tip = x - length * Math.sin(effectiveAngle),
        top = foot - length * Math.cos(effectiveAngle) * rise;
      beam(x, foot, tip, top, 0.063, "#65391f");
      beam(x, foot, tip, top, 0.03, act5Valve !== undefined ? "#ffdf72" : "#f4bf68");
      boss(x, foot, 0.066);
      boss(tip, top, 0.056);
    }
  };
}
