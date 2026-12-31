import type { Study } from "../../sim/town/demonstration";
import { buoyX, districtPhase, pressureAt } from "../../sim/town/equipment";
import { markers } from "../../sim/town/markers";
import { attendants, land, lookout, plotAt, plots } from "../../sim/town/park";
import { TOTAL_CHAPTERS } from "../../sim/town/progression";
import { SLO_MS } from "../../sim/town/samples";
import {
  cos,
  east,
  lotus,
  meadowHeight,
  type Point,
  point,
  pool,
  sideSockets,
  sin,
  sockets,
  south,
  UNIT,
  wheel,
} from "../../sim/town/world";
import { sill, toe } from "./markers";
import {
  benchHeight,
  boat,
  buoy,
  buoyLight,
  buoyRise,
  comb,
  gateX,
  gateZ,
  lanes,
  mill,
  millRows,
  orrery,
  pins,
  portCentre,
  rack,
  roundBench,
  splitterPorts,
} from "./mechanisms";
import { bubbleSpace } from "./poses";
import { CHAR_TEXELS_PER_METRE, type Craft, workshops } from "./texels";

export type ProbeKind =
  | "court"
  | "crystal"
  | "boat"
  | "interval"
  | "gate"
  | "anchor"
  | "tower"
  | "side"
  | "attendant"
  | "expert"
  | "mill"
  | "buoy";
export interface Probe {
  kind: ProbeKind;
  chapter: number;
  index: number;
  position: Point;
}
export function projectAt(x: number, y: number, z: number) {
  return point(x, z * sin - y * cos);
}
const lock = projectAt(-17.93, 0, -2.74);
export const towers = lookout.map(([x, z, rise, size]) => {
  const lens = projectAt(x, land(x, z) + 0.404 + rise, z + 0.441);
  lens.y -= workshops.frames.lighthouse.height * size * 0.69 * UNIT;
  return lens;
});
const primary: Record<number, Point> = {
  ...Object.fromEntries(plots.map((v) => [v.n, projectAt(v.x, v.y + 1, v.z)])),
  17: lock,
  18: projectAt(4.38, -0.42, 1.415),
  19: projectAt(6.58, 1.05, 4.99),
  20: projectAt(wheel.x, wheel.y, wheel.z),
  21: projectAt(lotus.x, 0.67, lotus.z),
  22: projectAt(gateX[1], 1.32, gateZ),
};
export function instrument(chapter: number) {
  return primary[chapter]!;
}
export function probePoint(p: Probe, time: number, study?: Study) {
  if (p.kind === "buoy") {
    const s = study?.act === 8 ? study : undefined;
    const value = pressureAt(s, s?.progress ?? districtPhase(8, time), p.index);
    return value ? lightPosition(p.index, value) : primary[39]!;
  }
  if (p.kind === "interval") {
    const pin = pins(study)?.[p.index];
    return pin ? projectAt(comb.x + pin.x, comb.y + pin.height + 0.1, comb.z) : primary[20]!;
  }
  if (p.kind !== "boat") return p.position;
  const lane = Math.floor(p.index / 3);
  return projectAt(lanes[lane]!, 0.16, boat(lane, p.index % 3, time, study).z);
}
export const landmarks = markers.map(({ kind, x, z, chapter, index }) => {
  const { height, width } = workshops.frames[kind];
  const position = projectAt(x, meadowHeight(x, z) + sill, z + toe(kind));
  position.y -= UNIT * height * 0.5;
  return {
    kind: "anchor" as const,
    markerKind: kind,
    chapter,
    index,
    position,
    dx: width * 0.5 + 0.047,
    dy: height * 0.5 + 0.06,
  };
});
// Heads, icons and instruments are projected with the same pitch as the
// colour pass. The printed frame heights are in camera-plane metres.
export const hosts = attendants.map(([chapter, role, icon, x, z], index) => {
  const body = workshops.frames[role],
    bubble = workshops.frames[icon];
  const h = body.height + bubble.height * 1.16 + 0.132;
  const position = projectAt(x, land(x, z), z);
  position.y -= (UNIT * h) / 2;
  return {
    chapter,
    index,
    kind: "attendant" as const,
    position,
    tip: z * sin - land(x, z) * cos - body.height - 0.08,
    bubble,
    dx: Math.max(0.318, body.width / 2),
    dy: h / 2,
  };
});
export function hostAt(p: Point, walkers?: readonly Point[]) {
  return hosts.find((l) => {
    if (Math.abs(p.x - l.position.x) >= UNIT * l.dx || Math.abs(p.y - l.position.y) >= UNIT * l.dy)
      return false;
    return (
      !walkers ||
      south(p) >= l.tip ||
      bubbleSpace(walkers, east(l.position), l.tip, l.bubble.width, l.bubble.height) > 0.1
    );
  });
}
export const extensions = sideSockets.map(({ x, z }, index) => ({
  kind: "side" as const,
  index,
  chapter: 18,
  position: projectAt(x, 0.567, z),
}));
const ferry = plotAt(35)!;
const vessel = plotAt(37)!;
export const mooring = projectAt(ferry.x + 2.802, ferry.y + 0.285, ferry.z + 1.759);
export const gauge = projectAt(vessel.x + 1.112, vessel.y + 1.09, vessel.z + 0.789);
const dial = projectAt(-20.12, 1.896, -2.93);
export const lockClock = projectAt(-20.54, 1.896, -2.93);

// The probe and camera use the centre of each machine. The explanatory
// leader instead lands on a fixed fitting on the side of the caption.
// This keeps it clear of moving cargo, glass scales, faces and light paths.
function fitting(n: number, x: number, y: number, z: number, onBench = true) {
  const plot = plotAt(n)!;
  return projectAt(plot.x + x, (onBench ? benchHeight(plot) : plot.y) + y, plot.z + z);
}
function painted(
  n: number,
  name: Craft,
  x: number,
  y: number,
  z: number,
  scale: number,
  col: number,
  row: number,
) {
  const pin = fitting(
    n,
    x + (scale * (col - workshops.frames[name].rect[2] / 2)) / CHAR_TEXELS_PER_METRE,
    y,
    z,
  );
  pin.y -= (UNIT * row * scale) / CHAR_TEXELS_PER_METRE;
  return pin;
}
const fittings: Partial<Record<number, Point>> = {
  1: fitting(1, -1.24, 1.63, -0.93), // camshaft bearing
  2: painted(2, "typeBlocks", -0.689, 0.154, 0.884, 0.922, 14, 48),
  3: painted(3, "prism", 0, 0.24, 0.579, 1.023, 10, 106),
  4: fitting(4, -1.289, 1.742, -0.864),
  5: fitting(5, -1.299, 0.293, -0.954, false),
  6: fitting(6, -orrery.arch, orrery.height, 0),
  7: fitting(7, -3.5 * 0.304, 1.052, -0.536),
  8: fitting(8, -1.204, 1.07, -0.158),
  9: fitting(9, -1.178, 1.112, -0.741),
  11: painted(11, "pipes", 0, rack.seat, rack.z, rack.scale, 11, 118), // fixed end of the brass crossbar
  12: painted(12, "thermostat", -0.72, 0.041, 0.586, 1.036, 28, 67),
  13: fitting(13, -1.173, 1.411, -1.481, false),
  14: fitting(14, -1.39, 1.296, 0.061),
  15: painted(15, "bells", -0.506, 0.128, 0.624, 1, 24.5, 125),
  16: fitting(16, -0.164, 1.82, -0.451, false),
  17: lockClock,
  18: projectAt(pool.x - 2 * pool.step, 0.315, pool.z - 2 * pool.step),
  20: projectAt(wheel.x - 0.824 * Math.cos(wheel.angle), wheel.y, wheel.z + 0.824 * Math.sin(wheel.angle)),
  21: projectAt(lotus.x - 0.49, 0.315, lotus.z - 0.307),
  22: projectAt(gateX[0], 1.426, gateZ + 0.22),
  23: fitting(23, -0.813, 1.51, -0.819),
  24: fitting(24, -0.756, 1.479, -0.194),
  26: fitting(26, -0.609, 0.834, -0.049),
  27: fitting(27, -1.156, 2.49, -0.247), // west upright, clear of the travelling hook
  28: painted(28, "press", -0.703, 0.124, 0.703, 1.021, 20, 145),
  29: painted(29, "cooler", -0.284, 0.146, 0.533, 1.043, 22, 62),
  30: fitting(30, -2.234, 0.504, 0, false),
  31: fitting(31, -0.449, 1.69, -0.12),
  32: fitting(32, -1.04, 1.327, -0.959),
  33: fitting(33, -1.387, 0.723, 0.322),
  34: fitting(34, -0.705, 1.33, -0.377),
  35: fitting(35, -1.379, 1.812, -0.372, false),
  36: fitting(36, -1.267, 1.572, -0.673),
  37: fitting(37, -1.364, 2.662, 0.864),
  38: fitting(38, -0.855, 1.647, 0.075),
  39: fitting(39, -1.209, buoy.zero + buoy.cap + buoyRise(SLO_MS), -0.668),
  40: towers[0]!,
};
export function guidePoint(chapter: number) {
  return fittings[chapter] ?? instrument(chapter);
}
const guideEnds = Array.from({ length: TOTAL_CHAPTERS }, (_, i) => ({
  chapter: i + 1,
  position: guidePoint(i + 1),
}));

// A vertical cylinder projects to an ellipse swept along its height.
export function insideProjectedCylinder(
  dx: number,
  rise: number,
  w: number,
  d: number,
  bottom: number,
  top: number,
) {
  return (dx / w) ** 2 + ((rise - Math.max(bottom, Math.min(top, rise))) / d) ** 2 <= 1;
}

const pressure = plotAt(39)!;
function lightPosition(index: number, { count, ttft }: { count: number; ttft: number }) {
  return projectAt(
    pressure.x + buoyX(index, count),
    benchHeight(pressure) + buoyLight(ttft),
    pressure.z + buoy.z,
  );
}
const router = plotAt(10)!;
const foundry = plotAt(25)!;
export const experts = splitterPorts
  .slice(0, 6)
  .map(({ x, z }) => projectAt(router.x + x, benchHeight(router) + portCentre, router.z + z));
export const mills = millRows.map((z) =>
  projectAt(foundry.x + mill.x, benchHeight(foundry) + mill.y, foundry.z + z + mill.z),
);
export function inspect(
  p: Point,
  time: number,
  study?: Study,
  walkers?: readonly Point[],
  skipAttendants = false,
): Probe | null {
  const x = east(p),
    y = south(p);
  const close = (target: Point, dx: number, dy: number) =>
    Math.abs(x - east(target)) < dx && Math.abs(y - south(target)) < dy;
  for (const l of landmarks) if (l.markerKind === "archive_board" && close(l.position, l.dx, l.dy)) return l;
  if (!skipAttendants) {
    const host = hostAt(p, walkers);
    if (host) return host;
  }
  if (Math.abs(x - router.x) < 1.55) {
    const index = experts.findIndex((q) => close(q, 0.235, 0.255));
    if (index >= 0) return { kind: "expert", chapter: 10, index, position: experts[index]! };
  }
  if (Math.abs(x - foundry.x - mill.x) < 0.329) {
    const index = mills.findIndex((q) => close(q, 0.329, 0.307));
    if (index >= 0) return { kind: "mill", chapter: 25, index, position: mills[index]! };
  }
  for (const ext of extensions) if (close(ext.position, 0.294, 0.311)) return ext;
  if (close(primary[18]!, 1.65, 1.28)) {
    for (const [index, s] of sockets.entries()) {
      const position = projectAt(s.x, s.y, s.z);
      if (close(position, 0.39, 0.32)) return { chapter: 18, index, kind: "crystal", position };
    }
    return { chapter: 18, index: 0, position: primary[18]!, kind: "court" };
  }
  if (Math.abs(x - east(lock)) < 6.0 && Math.abs(y - south(lock)) < 7.5) {
    for (const [i, u] of lanes.entries())
      for (let j = 0; j < 3; j++) {
        const b = boat(i, j, time, study);
        if (!b.present) continue;
        const position = projectAt(u, 0.16, b.z);
        if (close(position, 0.49, 0.36 + 0.14 * b.cargo))
          return { chapter: 17, index: i * 3 + j, position, kind: "boat" };
      }
    if (
      close(lock, 1.45, 1.55) ||
      close(dial, 0.53, 0.55) ||
      close(projectAt(-20.12, 0.98, -2.84), 0.52, 0.43)
    )
      return { kind: "court", chapter: 17, index: 0, position: lock };
  }
  if (Math.abs(x - east(primary[22]!)) < 4.8 && Math.abs(y - south(primary[22]!)) < 4.8)
    for (const [index, gx] of gateX.entries()) {
      const position = projectAt(gx, 1.26, gateZ);
      if (close(position, 0.74, 1.12)) return { chapter: 22, index, kind: "gate", position };
    }
  if (Math.abs(x - comb.x) < comb.width * 0.5 && y > -0.91 && y < -0.08) {
    const strip = pins(study);
    if (strip) {
      const index = Math.floor(((x - comb.x) / comb.width + 0.5) * strip.length);
      const pin = strip[index];
      if (pin) {
        const position = projectAt(comb.x + pin.x, comb.y + pin.height + 0.1, comb.z);
        if (y >= south(position) - 0.08) return { kind: "interval", chapter: 20, index, position };
      }
    }
  }
  for (const chapter of [19, 20, 21]) {
    const position = primary[chapter]!;
    if (
      close(
        position,
        chapter === 21 ? 1.05 : chapter === 19 ? 0.76 : 0.88,
        chapter === 20 ? 1.05 : chapter === 19 ? 0.78 : 0.86,
      )
    )
      return { chapter, position, index: 0, kind: "court" };
  }
  for (const [i, position] of towers.entries()) {
    const h = workshops.frames.lighthouse.height * lookout[i]![3];
    const dy = y - south(position);
    if (Math.abs(x - east(position)) < 0.72 && dy >= -0.31 * h && dy <= 0.69 * h + 0.13)
      return { chapter: 40, index: i, position, kind: "tower" };
  }
  if (close(primary[39]!, 1.246, 1.26)) {
    const s = study?.act === 8 ? study : undefined;
    const phase = s?.progress ?? districtPhase(8, time);
    for (let i = 0; i < 12; i++) {
      const m = pressureAt(s, phase, i);
      if (!m) break;
      const u = pressure.x + buoyX(i, m.count);
      if (Math.abs(x - u) > Math.min(0.18, 1.174 / m.count)) continue;
      const position = lightPosition(i, m);
      if (y > south(position) - 0.174 && y < south(primary[39]!) + 0.461)
        return { kind: "buoy", chapter: 39, index: i, position };
    }
  }
  for (const c of plots) {
    const dx = x - c.x,
      dz = (y + c.y * cos) / sin - c.z;
    if (
      (c.n === 5 && dx * dx + dz * dz < 1.85 ** 2) ||
      (c.n === 13 && Math.abs(dx) < 1.1 && Math.abs(dz) < 1.85) ||
      (c.n === 30 && dx * dx + dz * dz < 2.15 ** 2) ||
      (c.n === 35 && Math.abs(dx) < 2.45 && Math.abs(dz) < 0.92)
    ) {
      return { kind: "court", chapter: c.n, index: 0, position: p };
    }
    const position = primary[c.n]!;
    // Act 8 #40 lighthouses are individually picked via towers[] above; keep the bluestone square walkable
    // while preserving a tight center-console pick at instrument(40).
    if (c.n === 40) {
      if (close(position, 0.45, 0.45)) return { chapter: 40, index: 0, position, kind: "court" };
      continue;
    }
    if (!close(position, Math.min(c.width * 0.44, 1.45), c.n === 37 ? 1.25 : 0.92)) continue;
    if (
      roundBench(c.n) &&
      !insideProjectedCylinder(dx, c.z * sin - c.y * cos - y, c.depth / 2, (c.depth * sin) / 2, 0.18, 0.65)
    )
      continue;
    return { chapter: c.n, index: 0, position, kind: "court" };
  }
  // Some leaders end outside the machine silhouette, e.g. the #01 upper bearing.
  // Keep these small targets behind specific readouts and leave the gaps walkable.
  for (const { chapter, position } of guideEnds) {
    if ((position.x - p.x) ** 2 + (position.y - p.y) ** 2 < (UNIT * 0.15) ** 2)
      return { chapter, index: 0, position: instrument(chapter), kind: "court" };
  }
  return null;
}
