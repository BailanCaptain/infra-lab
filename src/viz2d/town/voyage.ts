import { fraction, type Study } from "../../sim/town/demonstration";
import { berthAt, ferryPresent, streamTravel } from "../../sim/town/equipment";
import { cos, sin } from "../../sim/town/world";
import { attachment } from "./relief";
import { workshops } from "./texels";

// The slant of the waterline comes from the original cel. The stern wake
// follows the direction of *travel* in the canal, independent of that slant.
// All offsets are in metres from the centre of the bottom edge of the cel.
export const vessels = {
  prefill: {
    card: "raft",
    start: [-0.585, -1.452],
    delta: [0, 4.066],
    scale: 0.575,
    keel: [0.97, 0.349, -0.231, 0.558],
    stern: [0, -0.451, Math.PI / 2, 0.723, 0.773],
  },
  decode: {
    card: "canoe",
    scale: 0.741,
    start: [0.584, -1.452],
    delta: [0, 4.066],
    keel: [0.832, 0.315, -0.219, 0.558],
    stern: [0.024, -0.424, Math.PI / 2, 0.995, 0.727],
  },
  stream: {
    card: "canoe",
    scale: 0.91,
    start: [-4.585, -0.249],
    delta: [3.991, 0.477],
    keel: [1.034, 0.375, -0.272, 0.58],
    stern: [-0.237, -0.101, Math.atan2(0.477, 3.991), 0.856, 0.761],
  },
  ferry: {
    card: "crossing",
    start: [-1.436, 0.669],
    delta: [2.872, 0],
    scale: 1.064,
    keel: [1.953, 0.685, -0.492, 0.526],
    stern: [-0.504, -0.173, 0, 1.269, 1.321],
  },
} as const;
export type Vessel = keyof typeof vessels;

// Two painted lamps in the cargo, in texels from the atlas crop's top left.
// Reflect the actual point across the stream, then intersect its view ray
// with the water plane. Only the ripple spreads beyond the reflected point.
function cargoLight(col: number, row: number, tint: number) {
  const h = workshops.frames.crossing.rect[3];
  const point = attachment("crossing", col, h - row, vessels.ferry.scale);
  const rise = (point.y * cos) / sin;
  return { col, row, tint, x: point.x, z: point.z + rise, source: point.z - rise };
}
export const ferryLights = [cargoLight(60, 50, 0x78ffff), cargoLight(84, 40, 0xffc16b)] as const;

export const fastLane = (p: number) => (3 * p + 0.423) % 1;
export const gateTilt = (t: number) => 1.296 * fraction((t - 0.42) * 9);
export const hookHeight = (p: number) => 0.503 + 0.347 * (0.5 + 0.5 * Math.sin(8 * Math.PI * p));

export const pier = { centre: 2.799, top: 1.642, row: -0.508 };

// Keep the receiving crane parked while the ferry is away or bypassed.
// A waiting shipment belongs to the upstream berth until transfer ends.
export function davitOffset(side: number, s: Study | undefined, p: number) {
  const berth = berthAt(s, p);
  const near = ferryPresent(s) ? fraction(1 - (side === 1 ? 1 - berth : berth) * 2.5) : 0;
  const travel = near * near * (3 - 2 * near);
  return {
    x: side * (pier.centre - 0.18 - 1.043 * travel),
    length: 0.299 + 0.51 * travel * travel,
  };
}

export function cargoAt(side: number, s: Study | undefined, p: number) {
  if (s?.game?.id === 4) return !!(side === 1 ? s.game.tick.running : s.game.tick.sourceHeld);
  return side === 1 ? berthAt(s, p) >= 1 : berthAt(s, p) < 1;
}

export function passage(id: Vessel, s: Study | undefined, p: number) {
  const { start, delta, stern } = vessels[id];
  let t = p,
    visible = true,
    holding = false;
  if (id === "stream") ({ t, holding } = streamTravel(s, p));
  if (id === "ferry") {
    t = berthAt(s, p);
    visible = ferryPresent(s);
  }
  if (id === "decode") {
    t = fastLane(p);
    visible = s?.chapter !== 13 || p >= 0.32;
  }
  const x = start[0] + delta[0] * t;
  const z = start[1] + delta[1] * t + (id === "ferry" ? 0.051 * Math.sin(p * Math.PI * 2) : 0);
  // Float the visible keel inside the capillary fringe, even at the crest.
  const y = 0.003 + 0.009 * Math.sin((id === "stream" ? 8 : 6) * Math.PI * p);
  const length = Math.min(t * Math.hypot(...delta), stern[3]);
  const wake = !visible || holding ? 0 : length * fraction((1 - t) * 7);
  return { x, y, z, t, visible, wake };
}
