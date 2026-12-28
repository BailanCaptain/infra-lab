import { footprint, groveTrees, seeded } from "./fixtures";
import { besideStand, sceneryMarkers } from "./markers";
import { atStop, bank, conduitDistance, inner, nearBridge, nearPlot, passage, pathDistance } from "./park";

// Survey the old forest once. With the paths open on the far sides of it,
// even a trunk just outside the old perimeter can impede a walker. Consume
// the seed before thinning so that clearing one step does not move a grove.
interface Site {
  headwater: Channel;
  pools: readonly Channel[];
  lockStream: Channel;
  eastBrook: Channel;
  lotusStream: Channel;
  footbridge: { z: number };
  bridgeFootprint(x: number, z: number): boolean;
  treads: readonly { x: number; z: number; width: number; depth: number }[];
  wet(x: number, z: number): boolean;
  deck(x: number, z: number): number;
}
interface Channel {
  contains(x: number, z: number, pad?: number): boolean;
}
type Shoot = {
  x: number;
  z: number;
  w: number;
  h: number;
  twist: number;
  tilt: number;
  angle: number;
  lime: boolean;
};
type Tree = { x: number; z: number; h: number; white: boolean; off: number; shoots: Shoot[] };
export function surveyGrove({
  headwater,
  pools,
  lockStream,
  lotusStream,
  eastBrook,
  footbridge,
  treads,
  deck,
  wet,
  bridgeFootprint,
}: Site) {
  const f = seeded(2701);
  const trunks: Tree[] = [];
  function tree(x: number, z: number, height: number, white = false) {
    let h = height;
    if (!inner(x, z) || passage(x, z) || (z < -10 && nearBridge(x, z - h * 0.697, h * 0.716))) return;
    // Keep the line of sight from the customs quay to the cargo at #23.
    if (z < -6.5 && x > 20) x = Math.min(x, 24.48 - h * 0.794);
    // The reading path to the foundry cuts across the former forest edge.
    // Keep coppice in front of a lectern below its sight line, even at
    // full leaf. Shorten the actual tree including its stem and shadow.
    if (x > 18 && !white) {
      for (const m of sceneryMarkers) {
        const gap = z - m.z;
        if (gap > 1.5 && Math.abs(x - m.x) < height * 0.8 + 0.42)
          h = Math.min(h, Math.max(1.03, gap * 0.472));
      }
    }
    const off = f() * 0.36 - 0.18;
    const shoots = Array.from({ length: 6 }, (_, i) => {
      const a = i * 2.4 + off * 4;
      const w = h * (0.596 + f() * 0.21) * (white ? 0.813 : 1);
      const radius = h * (i === 5 ? 0.036 : 0.262 + f() * 0.081) * (white ? 0.904 : 1);
      return {
        x: x + Math.cos(a) * radius,
        z: z + Math.sin(a) * radius * (white ? 0.603 : 0.872),
        w,
        h: h * ((white ? 0.891 : 0.832) + i * 0.061),
        lime: !white && f() > 0.712,
        tilt: -0.763 + f() * 0.46,
        angle: f() * 0.89 - 0.45,
        twist: off + f() * 0.43 - 0.21,
      };
    });
    if (pools.some((pool) => pool.contains(x, z, 1.04) || pool.contains(x, z - h * 0.61, 0.39))) return;
    if (!white && (z < -7 || z > 10.8) && Math.sin(x * 0.89 + z * 0.6) + Math.cos(z * 0.74 - x * 0.33) > 0.71)
      return;
    trunks.push({ x, z, h, white, off, shoots });
  }
  for (let i = 0; i < 5; i++)
    for (let x = -29; x < 29; x += 2.48 + f() * 1.29) {
      const z = -7.48 - i * 3.06 + f() * 1.37;
      if (Math.abs(x - 6.6) < 1.48 || headwater.contains(x, z, 1.46) || lockStream.contains(x, z, 1.19))
        continue;
      tree(x, z, 3.11 + f() * 2.26);
    }
  for (const side of [-1, 1])
    for (let row = 0; row < 3; row++)
      for (let z = -6.7; z < 23; z += 2.1 + f() * 2.18) {
        if (side < 0 && (Math.abs(z - 1.55) < 1.62 || Math.abs(z - 8.18) < 1.95)) continue;
        tree(side * (23.53 + 2.58 * row + f() * 0.94), z, 3.21 + f() * 1.68);
      }
  for (let x = -23; x < 23; x += 2.16 + f() * 1.36) {
    const z = 18.7 + f() * 2.35;
    if ((x < 10.45 || x > 21.38) && !lotusStream.contains(x, z, 1.44) && !eastBrook.contains(x, z, 1.1))
      tree(x, z, 3.5 + f() * 1.45);
  }
  for (const [x, z, h] of groveTrees) tree(x, z, h);
  tree(-10.577, 7.387, 3.978, true);
  tree(-11.64, -3.32, 4.41);
  tree(11.931, -4.922, 3.892);
  tree(1.26, -6.14, 4.25);
  tree(-0.177, -3.921, 4.232);
  tree(-11.281, -2.566, 4.89);
  tree(12.106, -1.891, 4.571);

  const drifts = Array.from({ length: 22 }, () => [f(), f(), f()] as const);
  const clearSteps = (x: number, z: number, rx: number, rz: number) =>
    !treads.some((t) => Math.abs(t.x - x) < t.width / 2 + rx && Math.abs(t.z - z) < t.depth / 2 + rz);
  const shrubs: { x: number; z: number; w: number; yaw: number }[] = [];
  const bush = (x: number, z: number, w: number) => {
    const yaw = f() * 0.68 - 0.33;
    if (
      pools.some((pool) => pool.contains(x, z, w * 0.49)) ||
      besideStand(x, z, w * 0.7) ||
      !clearSteps(x, z, w * 0.5, w * 0.32)
    )
      return;
    for (const s of [-0.5, 0.5]) if (bridgeFootprint(x + s * w, z) || bridgeFootprint(x, z + s * w)) return;
    shrubs.push({ x, z, w, yaw });
  };
  for (const [x, z] of [
    [-6.38, -1.124],
    [-1.426, 4.53],
    [-0.888, -0.054],
    [1.84, 6.88],
    [6.372, 6.663],
    [7.098, 6.394],
    [11.63, -2.72],
    [8.404, -5.424],
    [-8.96, -0.28],
    [-10.17, 5.242],
    [-0.28, 8.07],
    [-10.691, -0.611],
    [-11.908, -0.016],
    [-8.416, -1.292],
    [1.163, -3.899],
    [2.208, -5.039],
    [8.036, -6.24],
    [12.94, -1.54],
    [-1.219, -3.724],
  ] as const)
    bush(x, z, 1.08);

  const petals: { x: number; z: number; size: number; yaw: number }[] = [];
  const herbs: { i: number; x: number; z: number; h: number; thicket: boolean; tilt: number; yaw: number }[] =
    [];
  for (let i = 0; i < 4500; i++) {
    const x = f() * 56 - 28,
      z = f() * 38 - 19;
    if (
      !inner(x, z) ||
      passage(x, z) ||
      wet(x, z) ||
      lockStream.contains(x, z, 0.09) ||
      lotusStream.contains(x, z, 0.08) ||
      (Math.abs(x + 14.34) < 0.82 && z > -5.45 && z < 9.6) ||
      (x < -4.4 && x > -24.5 && Math.abs(z - 3.46) < 0.92) ||
      (x > 11.8 && x < 20.1 && Math.abs(z - 2.26 - (x - 11.9) * 0.36) < 0.79) ||
      (z >= 5 && z <= 16.8 && Math.abs(x - 20.13) < 0.81) ||
      (x > 4.3 && x < 14.1 && Math.abs(z - 10.23 - (x - 4.56) * 0.31) < 0.81) ||
      (z > 12.89 && z < 16.58 && Math.abs(x - 13.92) < 1.06) ||
      (z > 6.5 && z < 8.15 && Math.abs(x + 14.52) < 1.15) ||
      deck(x, z) ||
      Math.abs(x - 4.31 + Math.min(0, z + 2.42) * 0.54) < 0.934 ||
      Math.abs(x + 3.68) < 1.1 ||
      (x < 2.3 && Math.abs(z - 1.57) < 1.36) ||
      (x > 8.34 && Math.abs(z - footbridge.z) < 1.02) ||
      (z < footbridge.z && z > -4.53 && Math.abs(x - 11.97 - (z - footbridge.z) * 0.376) < 0.826) ||
      eastBrook.contains(x, z, 0.14) ||
      headwater.contains(x, z, 0.13)
    )
      continue;
    const thicket =
      z < -5.68 || Math.abs(x) > 21.62 || z > 16.38 || (x > 12.76 && z < 2.1) || (x < -9.5 && z > 8.9);
    if (!thicket && i % 9 === 0) {
      const size = 0.16 + 0.07 * f();
      const yaw = f() * Math.PI;
      if (clearSteps(x, z, size * 0.5, size * 0.5)) petals.push({ x, z, size, yaw });
    }
    if (thicket && i % 5 === 0) {
      bush(x, z, 0.75 + f() * 0.89);
      continue;
    }
    const h = (0.188 + f() * 0.33) * (thicket ? 1.69 : 0.83);
    const tilt = -0.63 + f() * 0.31,
      yaw = f() * 1.5 - 0.75;
    if (!besideStand(x, z, h * 0.85) && clearSteps(x, z, h * 0.67, h * 0.43))
      herbs.push({ i, x, z, h, thicket, tilt, yaw });
  }

  const hedgerows: { index: number; x: number; z: number; w: number; yaw: number }[] = [];
  // Shrubs taper into the clearings. Allow for the crown itself on
  // both sides of the path, including on the diagonal of a lectern.
  const hedges = seeded(309);
  for (const { index, kind, x, z, width, depth } of sceneryMarkers) {
    if (inner(x, z) || hedges() > (kind === "param_valve" ? 0.874 : 0.586)) continue;
    const w = 0.593 + 0.423 * hedges();
    const side = hedges() > 0.5 ? 1 : -1;
    for (const flank of [side, -side]) {
      const a = x + flank * (0.5 * width + 0.566 * w),
        b = z - depth * 0.671;
      if (
        pathDistance(a, b) < w * 0.266 ||
        atStop(a, b, w * 0.52) ||
        conduitDistance(a, b) < w * 0.5 ||
        bank(a, b) < 0.27 ||
        nearBridge(a, b, 0.496) ||
        nearPlot(a, b, 0.457) ||
        besideStand(a, b, w * 0.56) ||
        sceneryMarkers.some(
          ({ landing: [u, v] }) => Math.max(Math.abs(u - a), Math.abs(v - b)) < w * 0.51 + 0.846,
        )
      )
        continue;
      hedgerows.push({ index, x: a, z: b, w, yaw: flank * 0.131 });
      break;
    }
  }

  const bounds = [
    ...trunks.map(({ x, z }) => footprint(x, z, 1, 1)),
    ...[...shrubs, ...hedgerows].map(({ x, z, w }) => footprint(x, z, w * 0.82, w * 0.82)),
  ];
  return { trunks, drifts, clearSteps, shrubs, herbs, petals, hedgerows, bounds };
}
