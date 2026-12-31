import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { besideStand, sceneryMarkers } from "../../sim/town/markers";
import {
  atStop,
  backdrop,
  bank,
  beachEdge,
  conduitDistance,
  inner,
  land,
  lookout,
  nearBridge,
  nearPlot,
  onWater,
  pathDistance,
  pavingDistance,
  plots,
  ridges,
  roads,
  sandEdge,
  seaDistance,
  shore,
  stops,
  trees,
  waterLine,
} from "../../sim/town/park";
import { GUILD_PAVILIONS, VILLAGE_FENCE_RUNS } from "../../sim/town/pavilions";
import {
  MOORED_TOUR_BOATS,
  STORYBOOK_LANDMARKS,
  VALLEY_ANGLER_SPOTS,
  VALLEY_FISH_SCHOOLS,
  VALLEY_VEGETABLE_GARDENS,
} from "../../sim/town/storybookWorld";
import { onWharf } from "../../sim/town/wharf";
import { cos, grove, meadowHeight, seeded, sin } from "../../sim/town/world";
import { blocksBuildingFront } from "./forest";
import { flumePiers, roundBench } from "./mechanisms";
import type { Kit } from "./scene";
import { lantern, outcrop } from "./terrain";
import { TEXELS_PER_METRE, workshops } from "./texels";

// Only physical archive dossier stands (A1, A2) occupy lawn ground; the 161 M/V
// catalog entries live inside Guild Bookhouses without scarring enclave lawns.
const visibleStandMarkers = sceneryMarkers.filter((m) => m.kind === "archive_board");

// Soft contact on the meadow around the feet of the props. Bake it at
// mesh vertices so even a long reading walk adds no draws or texture taps.
function footings() {
  const pads: { x: number; z: number; width: number; depth: number; round?: boolean }[] = [
    ...visibleStandMarkers,
    ...stops,
    ...trees.map((t) => ({ ...t, width: 0.53, depth: 0.48 })),
    ...ridges.map((t) => ({ ...t, width: t.w * 0.83, depth: t.d * 0.83 })),
    ...GUILD_PAVILIONS.map((p) => ({ x: p.x, z: p.z, width: p.width * 0.86, depth: p.depth * 0.72 })),
    ...STORYBOOK_LANDMARKS.filter((lm) => lm.kind !== "alpine_pine" && lm.kind !== "bamboo_lantern").map(
      (lm) => ({ x: lm.x, z: lm.z, width: lm.footprintW * 0.85, depth: lm.footprintD * 0.8 }),
    ),
  ];
  // Bake the contact onto the receiver, not a transparent sheet above it.
  // The open flume and the cape have discrete piers with daylight between
  // them. A rectangular footprint would darken the grass in those gaps.
  for (const plot of plots) {
    const { n, x, z, width, depth } = plot;
    if (n === 8) {
      for (const [u, v] of flumePiers)
        pads.push({ x: x + u, z: z + v, width: 1.23, depth: 1.23, round: true });
    } else if (n === 40) {
      for (const [x, z] of lookout) pads.push({ x, z, width: 1.66, depth: 1.66, round: true });
    } else if (roundBench(n)) {
      const d = Math.min(width, depth);
      pads.push({ x, z, width: d, depth: d, round: true });
    } else if (!onWater(n) && n !== 16) pads.push(plot);
  }
  return (west: number, north: number, side: number, rows: number, attr: T.BufferAttribute) => {
    for (const { x, z, width, depth, round } of pads) {
      const w = width * 0.5 + 0.58,
        d = depth * 0.5 + 0.51;
      if (x + w < west || x - w > west + 20 || z + d < north || z - d > north + 20) continue;
      const u = ((x - west) * side) / 20,
        v = ((z - north) * rows) / 20;
      for (let i = Math.max(0, Math.ceil(u - (w * side) / 20)); i <= Math.min(side, u + (w * side) / 20); i++)
        for (
          let j = Math.max(0, Math.ceil(v - (d * rows) / 20));
          j <= Math.min(rows, v + (d * rows) / 20);
          j++
        ) {
          const dx = Math.abs(((i - u) * 20) / side),
            dz = Math.abs(((j - v) * 20) / rows);
          const distance = round
            ? Math.hypot(dx, dz) - width * 0.486
            : Math.hypot(Math.max(0, dx - width * 0.486), Math.max(0, dz - depth * 0.486));
          const shade = 1 - T.MathUtils.smoothstep(distance, 0, 0.48);
          const id = j * (side + 1) + i;
          attr.setZ(id, Math.max(attr.getZ(id), shade));
        }
    }
  };
}
// A single separating plane must hold over the whole triangle. Taking the
// smallest of three vertex seams alone could cut across a meadow corner.
// Reserve half a texel for cellCentre. The underwater and crystal regions
// are both contained in the unexpanded [-24,24] x [-16,20] rectangle.
const outerMargin = 2.74 + 0.5 / TEXELS_PER_METRE;
function splitUpland(ridge: T.BufferGeometry, near: T.BufferGeometry[], far: T.BufferGeometry[]) {
  const p = ridge.getAttribute("position");
  const ids = ridge.getIndex()!;
  const inside: number[] = [],
    outside: number[] = [];
  for (let i = 0; i < ids.count; i += 3) {
    const a = ids.getX(i),
      b = ids.getX(i + 1),
      c = ids.getX(i + 2);
    const x0 = p.getX(a),
      x1 = p.getX(b),
      x2 = p.getX(c);
    const z0 = p.getZ(a),
      z1 = p.getZ(b),
      z2 = p.getZ(c);
    const seam = Math.max(
      Math.min(x0, x1, x2) - 24,
      -24 - Math.max(x0, x1, x2),
      Math.min(z0, z1, z2) - 20,
      -16 - Math.max(z0, z1, z2),
    );
    (seam > outerMargin ? outside : inside).push(a, b, c);
  }
  if (!inside.length) far.push(ridge);
  else if (!outside.length) near.push(ridge);
  else {
    // Split only the indices, after both sides contributed to the normals.
    const outer = new T.BufferGeometry();
    Object.assign(outer.attributes, ridge.attributes);
    near.push(ridge.setIndex(inside));
    far.push(outer.setIndex(outside));
  }
}
// Build a common bank section, bed and free surface on each 20 m patch.
// uv.x and uv.y hold signed distances (metres) to water and to the lane.
// The west-bank courses have their own fitted edge meshes and stay untouched.
export function watershed(k: Kit) {
  const surfaces: T.BufferGeometry[] = [];
  const contact = footings();
  // Bucket outer 20m tiles into 4 compass sectors (W/E/N/S) so off-screen flanks stay
  // frustum-culled in Stroll. Merge each paint separately within its sector.
  const uplandBuckets: T.BufferGeometry[][] = [[], [], [], []];
  const outerBuckets: T.BufferGeometry[][] = [[], [], [], []];
  const pebbleBuckets: T.BufferGeometry[][] = [[], [], [], []];
  const waterBuckets: T.BufferGeometry[][] = [[], [], [], []];
  const sectorOf = (west: number, north: number) => (west <= -40 ? 0 : west >= 20 ? 1 : north <= -20 ? 2 : 3);
  // Reusable tile scratch buffers so empty meadow/stream tiles allocate 0 BufferGeometries.
  // Uniform 25 rows across every tile and 25 columns across [-80..80] (10 on outer flanks)
  // divides [-24..24]x[-16..20] cleanly (4m = 5 cells) and guarantees 0 T-junction cracks.
  const maxVerts = 26 * 26;
  const ridgePos = new Float32Array(maxVerts * 3);
  const ridgeUv = new Float32Array(maxVerts * 2);
  const pavingScratch = new Float32Array(maxVerts * 3);
  const bottomPos = new Float32Array(maxVerts * 3);
  const waterPos = new Float32Array(maxVerts * 3);
  const waterUv = new Float32Array(maxVerts * 2);
  for (let north = -60; north < 60; north += 20)
    for (let west = -100; west < 100; west += 20) {
      const rows = 25,
        side = west < -80 || west >= 80 ? 10 : 25,
        stride = side + 1,
        vCount = stride * (rows + 1);
      const meadow: number[] = [],
        stream: number[] = [];
      for (let j = 0; j <= rows; j++)
        for (let i = 0; i <= side; i++) {
          const x = west + i * (20 / side),
            z = north + j * (20 / rows),
            id = i + stride * j;
          const b = bank(x, z),
            sea = seaDistance(x, z),
            foot = sandEdge(x, z);
          const level = waterLine(x, z);
          const seam = Math.max(Math.abs(x) - 24, -16 - z, z - 20);
          const join =
            z <= -16 ? (x < -13 ? 0.517 : x > 7 ? 0.822 : 0.425) : z >= 20 ? (x < 0 ? 0.386 : 0.424) : 0.648;
          const depth =
            T.MathUtils.lerp(
              join,
              0.44 + 0.76 * T.MathUtils.smoothstep(-b, 0.8, 3.6),
              T.MathUtils.smoothstep(seam, 0, 1.4),
            ) +
            Math.max(0, Math.min(1, sea * 0.165)) * 2.42;
          const surface = land(x, z);
          const y =
            surface +
            (level - surface - Math.max(depth + 0.14, 0.69)) * T.MathUtils.smoothstep(-b, -0.21, 0.45);
          const p3 = id * 3;
          const p2 = id * 2;
          ridgePos[p3] = x;
          ridgePos[p3 + 1] = y;
          ridgePos[p3 + 2] = z;
          ridgeUv[p2] = b;
          ridgeUv[p2 + 1] = foot;
          pavingScratch[p3] = pavingDistance(x, z);
          pavingScratch[p3 + 1] = beachEdge(x, z, sea);
          pavingScratch[p3 + 2] = 0;
          bottomPos[p3] = x;
          bottomPos[p3 + 1] = level - depth;
          bottomPos[p3 + 2] = z;
          waterPos[p3] = x;
          waterPos[p3 + 1] = level;
          waterPos[p3 + 2] = z;
          waterUv[p2] = Math.max(0, -b);
          waterUv[p2 + 1] = sea;
        }
      for (let j = 0; j < rows; j++)
        for (let i = 0; i < side; i++) {
          const x = west + i * (20 / side),
            z = north + j * (20 / rows);
          if (inner(x + 10 / side, z + 10 / rows)) continue;
          const id = i + stride * j;
          const b00 = ridgeUv[id * 2]!;
          const b10 = ridgeUv[(id + 1) * 2]!;
          const b01 = ridgeUv[(id + stride) * 2]!;
          const b11 = ridgeUv[(id + stride + 1) * 2]!;
          if (Math.max(b00, b10, b01, b11) > -0.94)
            meadow.push(id, id + stride, id + 1, id + stride, id + stride + 1, id + 1);
          if (Math.min(b00, b10, b01, b11) < 0.64)
            stream.push(id, id + stride, id + 1, id + stride, id + stride + 1, id + 1);
        }
      const sec = sectorOf(west, north);
      if (meadow.length) {
        const ridge = new T.BufferGeometry();
        const paving = new T.BufferAttribute(pavingScratch.slice(0, vCount * 3), 3);
        contact(west, north, side, rows, paving);
        ridge.setAttribute("position", new T.BufferAttribute(ridgePos.slice(0, vCount * 3), 3));
        ridge.setAttribute("uv", new T.BufferAttribute(ridgeUv.slice(0, vCount * 2), 2));
        ridge.setAttribute("paving", paving);
        ridge.setIndex(meadow);
        ridge.computeVertexNormals();
        splitUpland(ridge, uplandBuckets[sec]!, outerBuckets[sec]!);
      }
      if (stream.length) {
        const bottom = new T.BufferGeometry();
        bottom.setAttribute("position", new T.BufferAttribute(bottomPos.slice(0, vCount * 3), 3));
        bottom.setAttribute("uv", new T.BufferAttribute(ridgeUv.slice(0, vCount * 2), 2));
        bottom.setIndex(stream);
        bottom.computeVertexNormals();
        pebbleBuckets[sec]!.push(bottom);

        const water = new T.BufferGeometry();
        water.setAttribute("position", new T.BufferAttribute(waterPos.slice(0, vCount * 3), 3));
        water.setAttribute("uv", new T.BufferAttribute(waterUv.slice(0, vCount * 2), 2));
        water.setIndex(stream);
        waterBuckets[sec]!.push(water);
      }
    }
  const mergeAndDispose = (list: T.BufferGeometry[]) => {
    if (!list.length) return null;
    if (list.length === 1) return list[0]!;
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    return merged;
  };
  for (let s = 0; s < 4; s++) {
    const u = mergeAndDispose(uplandBuckets[s]!);
    if (u) k.add(u, "upland", 0xf5ffd9, 0, 0, 0, 1, 1, 1);
    const outer = mergeAndDispose(outerBuckets[s]!);
    if (outer) k.add(outer, "upland-outer", 0xf5ffd9, 0, 0, 0, 1, 1, 1);
    const p = mergeAndDispose(pebbleBuckets[s]!);
    if (p) k.add(p, "pebble", 0xd0ede7, 0, 0, 0, 1, 1, 1);
    const w = mergeAndDispose(waterBuckets[s]!);
    if (w) surfaces.push(w);
  }
  return surfaces;
}
export function copses(k: Kit) {
  const rnd = seeded(8251);
  const rocks = [k.outcropPool("rock:0", () => outcrop(71)), k.outcropPool("rock:1", () => outcrop(73))];
  for (const [i, { x, z, w, d, h }] of ridges.entries()) {
    const y = land(x, z);
    const root = Math.min(
      y - 0.864,
      land(x, z + d * 0.6) - 0.6,
      land(x + w * 0.6, z) - 0.6,
      land(x - w * 0.6, z) - 0.6,
    );
    k.add(
      rocks[i % rocks.length]!,
      "rock",
      [0xe2dec7, 0xf2e4c6, 0xe3e4d9, 0xd2d3c2][i % 4]!,
      x,
      root,
      z,
      w,
      y + h - root,
      d,
      0,
      Math.sin(i * 4) * 0.42,
    );
    if (i % 3 === 0 && !besideStand(x, z, 0.48)) {
      const f = Math.min(w * 0.74, 0.81);
      k.add(
        k.plane,
        i % 2 ? "fern" : "grass",
        0xd1e59c,
        x,
        y + h + f * 0.21,
        z,
        f,
        f * 0.87,
        f,
        -0.79,
        0.42 * Math.sin(i),
      );
    }
  }
  const patch = k.tuft;
  const saplings = seeded(291);
  // Only physical archive boards stand in the open meadow and trim nearby canopy branches.
  const signs = visibleStandMarkers.map(({ kind, x, z, width }) => {
    const bottom = z * sin - meadowHeight(x, z) * cos + 0.11;
    return { x, width, bottom, top: bottom - workshops.frames[kind].height };
  });
  for (const { x, z, h, type, sapling } of trees) {
    if (blocksBuildingFront(x, z)) continue;
    // Keep #01 southwest courtyard apron & study_scroll_table foreground clear of blocking canopy
    if (x >= -42.2 && x <= -39.0 && z >= -27.2 && z <= -24.5) continue;
    const y = land(x, z);
    // Thinner at high altitude, with a few white crowns along the headlands.
    const bloom = type > 0.961 && Math.abs(x) < 51 && z > -38;
    if (sapling) {
      const twist = saplings() * 0.35 - 0.178;
      k.rod("bark", 0xe3c697, x, y - 0.076, z, x + twist, y + h * 0.69, z, h * 0.103);
      for (const side of [-1, 1]) {
        k.rod(
          "bark",
          0xe0bc81,
          x + twist * 0.5,
          y + h * 0.32,
          z,
          x + side * h * 0.19,
          y + h * 0.618,
          z - 0.047,
          h * 0.059,
        );
      }
      k.add(patch, "bush", 0xe4f1be, x - twist, y + 0.159, z - 0.131, 0.772, 0.616, 0.7, -0.735, twist);
    } else k.cyl("bark", 0xdbc39e, x, y + 0.265 * h, z, 0.42, h * 0.59, 0.43);
    const random = sapling ? saplings : rnd;
    const count = bloom ? 5 : 4;
    for (let i = 0; i < count; i++) {
      const angle = i * 2.094 + type * 4.3,
        crown = (0.744 + random() * 0.124) * h;
      const dx = i === 3 ? 0 : Math.cos(angle) * 0.251 * h,
        dz = i === 3 ? 0 : Math.sin(angle) * 0.246 * h;
      // Shorten the outer branch over a stand. The bent leaf geometry
      // and the wind both extend past the projected trunk footprint.
      const cy = y + h * (i === 3 ? 0.97 : 0.69);
      const row = (z + dz) * sin - cy * cos;
      const reaches = signs.some(
        (m) =>
          Math.abs(x + dx - m.x) < m.width * 0.5 + 0.56 * crown &&
          row + 0.54 * crown > m.top - 0.097 &&
          row - 0.51 * crown < m.bottom + 0.07,
      );
      const w = reaches ? crown * (sapling ? 0.66 : 0.87) : crown;
      const kind = bloom ? "cherry" : (i === 3 || type < 0.56) && random() > 0.55 ? "lime" : "oak";
      k.add(
        sapling ? patch : k.plane,
        kind,
        bloom ? 0xfff7f1 : i < 3 ? 0xc9e3c1 : 0xe0f1c0,
        x + dx,
        cy,
        z + dz,
        w,
        0.877 * w,
        w,
        sapling ? -0.774 : -0.97,
        random() * 0.51 - 0.26,
        -0.14 + random() * 0.28,
      );
    }
  }
  for (const { x, z, h, type } of backdrop) {
    const y = land(x, z);
    k.cyl("bark", 0xe4d5aa, x, y + h * 0.362, z, 0.521, 0.721 * h, 0.516);
    k.add(
      k.plane,
      type > 0.265 ? "oak" : "lime",
      0xd6eece,
      x,
      y + h * 0.732,
      z,
      h * 1.286,
      h * 1.016,
      h,
      -0.982,
      type * 0.536 - 0.268,
    );
  }
  const nearFishOrBoat = (x: number, z: number): boolean => {
    for (const s of VALLEY_FISH_SCHOOLS) {
      const nx = (x - s.x) / (s.rx + 1.55);
      const nz = (z - s.z) / (s.rz + 1.45);
      if (nx * nx + nz * nz <= 1) return true;
    }
    for (const b of MOORED_TOUR_BOATS) {
      if (Math.hypot(x - b.x, z - b.z) < 2.35) return true;
    }
    return false;
  };
  // 2D spatial hash grid for O(1) village-prop clearance queries across 19,850 scatter probes.
  type PropCheck = (x: number, z: number) => boolean;
  const GRID_MIN_X = -60;
  const GRID_MIN_Z = -48;
  const GRID_CELL = 4;
  const GRID_COLS = 32;
  const GRID_ROWS = 24;
  const propGrid: (PropCheck[] | undefined)[] = new Array(GRID_COLS * GRID_ROWS);
  const insertProp = (minX: number, minZ: number, maxX: number, maxZ: number, check: PropCheck) => {
    const c0 = Math.max(0, Math.floor((minX - GRID_MIN_X) / GRID_CELL));
    const c1 = Math.min(GRID_COLS - 1, Math.floor((maxX - GRID_MIN_X) / GRID_CELL));
    const r0 = Math.max(0, Math.floor((minZ - GRID_MIN_Z) / GRID_CELL));
    const r1 = Math.min(GRID_ROWS - 1, Math.floor((maxZ - GRID_MIN_Z) / GRID_CELL));
    for (let r = r0; r <= r1; r++) {
      const rowOff = r * GRID_COLS;
      for (let c = c0; c <= c1; c++) {
        let bucket = propGrid[rowOff + c];
        if (!bucket) {
          bucket = [];
          propGrid[rowOff + c] = bucket;
        }
        bucket.push(check);
      }
    }
  };
  for (const p of GUILD_PAVILIONS) {
    const hw = p.width * 0.56 + 0.35;
    const hd = p.depth * 0.56 + 0.35;
    insertProp(
      p.x - hw,
      p.z - hd,
      p.x + hw,
      p.z + hd,
      (x, z) => Math.abs(x - p.x) < hw && Math.abs(z - p.z) < hd,
    );
  }
  for (const lm of STORYBOOK_LANDMARKS) {
    if (lm.kind === "alpine_pine" || lm.kind === "bamboo_lantern") continue;
    const hw = lm.footprintW * 0.54 + 0.35;
    const hd = lm.footprintD * 0.54 + 0.35;
    insertProp(
      lm.x - hw,
      lm.z - hd,
      lm.x + hw,
      lm.z + hd,
      (x, z) => Math.abs(x - lm.x) < hw && Math.abs(z - lm.z) < hd,
    );
  }
  for (const g of VALLEY_VEGETABLE_GARDENS) {
    const hw = g.w * 0.56 + 0.45;
    const hd = g.d * 0.56 + 0.45;
    insertProp(
      g.x - hw,
      g.z - hd,
      g.x + hw,
      g.z + hd,
      (x, z) => Math.abs(x - g.x) < hw && Math.abs(z - g.z) < hd,
    );
  }
  for (const a of VALLEY_ANGLER_SPOTS) {
    insertProp(
      a.bankX - 1.25,
      a.bankZ - 1.25,
      a.bankX + 1.25,
      a.bankZ + 1.25,
      (x, z) => Math.hypot(x - a.bankX, z - a.bankZ) < 1.25,
    );
  }
  for (const run of VILLAGE_FENCE_RUNS) {
    const [x0, z0] = run.from;
    const [x1, z1] = run.to;
    const dx = x1 - x0;
    const dz = z1 - z0;
    const lenSq = dx * dx + dz * dz;
    insertProp(
      Math.min(x0, x1) - 0.42,
      Math.min(z0, z1) - 0.42,
      Math.max(x0, x1) + 0.42,
      Math.max(z0, z1) + 0.42,
      (x, z) => {
        const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / lenSq)) : 0;
        return Math.hypot(x - (x0 + dx * t), z - (z0 + dz * t)) < 0.42;
      },
    );
  }
  const onVillageProp = (x: number, z: number): boolean => {
    const c = Math.floor((x - GRID_MIN_X) / GRID_CELL);
    const r = Math.floor((z - GRID_MIN_Z) / GRID_CELL);
    if (c < 0 || c >= GRID_COLS || r < 0 || r >= GRID_ROWS) return false;
    const bucket = propGrid[r * GRID_COLS + c];
    if (!bucket) return false;
    for (let i = 0; i < bucket.length; i++) {
      if (bucket[i]!(x, z)) return true;
    }
    return false;
  };
  // Deliberately break the cut edge with shallow ledges, low reeds and lilies.
  for (let i = 0; i < 19850; i++) {
    const x = rnd() * 116 - 54,
      z = rnd() * 81 - 42;
    if (inner(x, z) || nearBridge(x, z, 0.39)) continue;
    const edge = bank(x, z),
      lane = pathDistance(x, z);
    if (
      lane < 0.15 ||
      edge < -1.3 ||
      nearPlot(x, z, 0.65) ||
      pavingDistance(x, z) < 0.12 ||
      conduitDistance(x, z) < 0.12 ||
      atStop(x, z, 0.24) ||
      onVillageProp(x, z)
    )
      continue;
    const y = land(x, z),
      v = rnd();
    if (edge < -0.42) {
      if (v < 0.083 && z < shore(x) - 1.25 && Math.abs(land(x, z + 0.5) - land(x, z - 0.5)) < 0.09) {
        const w = 0.35 + rnd() * 0.46;
        k.add(
          k.plane,
          "lily",
          0xfff6dc,
          x,
          waterLine(x, z) + 0.062,
          z,
          w,
          w * 0.73,
          1,
          -1.21,
          rnd() * 0.33,
          0,
        );
      }
    } else if (edge < 0.09) {
      // Confine rocks to the non-walkable edge of the channel, clear of fish schools & moored boats.
      const w = 0.17 + rnd() * 0.39;
      const h = 0.34 + 0.23 * rnd(),
        angle = rnd() * 6.28;
      if (!onWharf(x, z, w * 0.61) && !nearFishOrBoat(x, z))
        k.add(
          rocks[i % rocks.length]!,
          "rock",
          0xd3dabc,
          x,
          waterLine(x, z) - 0.31,
          z,
          w,
          h,
          w * 0.83,
          0,
          angle,
        );
    } else if (v < 0.48 && beachEdge(x, z) > -0.21) {
      const w = 0.2 + 0.34 * rnd();
      const angle = rnd() - 0.5;
      if (!besideStand(x, z, w * 0.72) && !onWharf(x, z, w * 0.6)) {
        const isReed = edge >= 0.16 && edge < 0.58 && v < 0.14;
        if (isReed) {
          // Slender riverbank reed & cattail cluster along calm creeks
          for (let r = 0; r < 3; r++) {
            const rx = x + (r - 1) * 0.11;
            const rz = z + (r % 2 ? 0.07 : -0.06);
            const rh = 0.52 + rnd() * 0.28;
            k.cyl("plain", 0x628f44, rx, y + rh * 0.5, rz, 0.04, rh, 0.04, 0.08 * (r - 1));
            if (r === 1) k.cyl("plain", 0x6b4428, rx, y + rh - 0.06, rz, 0.075, 0.16, 0.075);
          }
        } else {
          const isWildflower = edge >= 0.4 && v < 0.18;
          const bloomTints = [0xfff8e2, 0xffe478, 0xf8c2d2] as const;
          k.add(
            k.plane,
            edge < 0.4 ? "grass" : isWildflower ? "flower" : "fern",
            isWildflower ? bloomTints[i % 3]! : 0xd8eab6,
            x,
            y + w * 0.256,
            z,
            w,
            w * 0.83,
            1,
            -0.79,
            angle,
          );
          if (isWildflower && v < 0.065) {
            // Crisp pixel wildflower blossom tuft beside meadow foliage
            k.add(
              k.plane,
              "flower",
              bloomTints[(i + 1) % 3]!,
              x + 0.08,
              y + 0.14,
              z + 0.04,
              0.28,
              0.24,
              1,
              -0.79,
              angle + 0.45,
            );
          }
        }
      }
    }
  }
  for (const { index, x, z, w, yaw } of grove.hedgerows)
    k.add(
      patch,
      "bush",
      index % 3 === 0 ? 0xe8edac : 0xc0d6ad,
      x,
      land(x, z) + 0.239 * w,
      z,
      w,
      0.816 * w,
      w,
      -0.721,
      yaw,
    );
  // Eddies catch reeds and small stones on the outside of a bend.
  // Work outwards from the wet centre so the timber rails, bearing
  // blocks and the full swept area of the four wheels remain clear.
  const shorePlants = seeded(497);
  for (const p of plots) {
    const outlet = p.n === 9 || p.n === 14 || p.n === 38;
    if (!outlet && p.n !== 5 && p.n !== 13 && p.n !== 30 && p.n !== 35) continue;
    for (const side of [-1, 1]) {
      for (let dz = -4.48; dz < 4.46; dz += 0.24 + shorePlants() * 0.435) {
        const z = p.z + dz;
        let x = p.x;
        if (bank(x, z) >= 0) continue;
        while (Math.abs(x - p.x) < 5 && bank(x, z) < 0) x += 0.043 * side;
        const width = Math.abs(x - p.x);
        if (
          width >= 5 ||
          (outlet && ((width < 1.89 && Math.abs(dz) < 1.59) || pathDistance(x, z) < 0.38)) ||
          nearBridge(x, z, 0.507) ||
          besideStand(x, z, 0.539) ||
          (p.n === 35 && Math.abs(dz) < (side > 0 ? 2.698 : 1.711)) ||
          (p.n === 13 && width < 1.46 && Math.abs(dz) < 2.842) ||
          (p.n === 30 && Math.hypot(width, dz) < 3.28) ||
          (p.n === 5 && Math.hypot(width, dz) < 2.01) ||
          (p.n === 5 && side > 0 && dz > 0 && dz < 1.96)
        )
          continue;
        const r = shorePlants(),
          a = x + side * 0.127;
        const size = 0.431 + 0.38 * shorePlants();
        if (r < 0.768)
          k.add(
            patch,
            r < 0.217 ? "bush" : "grass",
            r < 0.217 ? 0xcadb9c : 0xe4edae,
            a,
            land(a, z) + size * 0.217,
            z,
            size,
            size * 0.82,
            size,
            -0.847,
            side * 0.36,
          );
        const b = x - side * 0.232;
        if (r > 0.364 && bank(b, z) < -0.164 && (p.n !== 13 || width > 1.863) && !nearFishOrBoat(b, z)) {
          const w = 0.19 + 0.173 * shorePlants();
          k.add(
            rocks[Math.floor(shorePlants() * rocks.length)]!,
            "rock",
            0xd6d5a3,
            b,
            waterLine(b, z) - 0.237,
            z,
            w,
            0.378 + 0.145 * r,
            w * 0.941,
            0,
            side * r,
          );
        }
      }
    }
  }
  for (const { x, z, type } of stops) if (type === "lamp") pathLamp(k, x, z);
  const flags = [
    k.outcropPool("flat:0", () => outcrop(851, true)),
    k.outcropPool("flat:1", () => outcrop(853, true)),
  ];
  const stoneTints = [0xe8dcc2, 0xd8cbb0, 0xcbbea4, 0xe0d4ba] as const;
  for (const road of roads)
    for (let i = 1; i < road.length; i++) {
      const [x, z] = road[i - 1]!,
        [u, v] = road[i]!;
      const length = Math.hypot(u - x, v - z);
      for (let t = 0.2; t < length; t += 0.42 + rnd() * 0.28) {
        const shift = (rnd() - 0.5) * 0.62;
        const a = x + ((u - x) * t - (v - z) * shift) / length,
          b = z + ((v - z) * t + (u - x) * shift) / length;
        if (
          inner(a, b) ||
          bank(a, b) < 0.38 ||
          nearBridge(a, b, 0.16) ||
          nearPlot(a, b, 0.14) ||
          conduitDistance(a, b) < 0.24
        )
          continue;
        const y = land(a, b);
        const slope = Math.abs(land(a + 0.21, b + 0.2) - y);
        if (slope > 0.14) continue;
        // Flush storybook stepping flagstones across outer dirt roads (eliminating spray-painted stripes)
        k.add(
          flags[Math.floor(flags.length * rnd())]!,
          "flagstone",
          stoneTints[Math.floor(4 * rnd())]!,
          a,
          y + 0.008,
          b,
          0.36 + rnd() * 0.28,
          0.044,
          0.28 + rnd() * 0.2,
          0,
          rnd() * 3.14,
          0,
        );
        // Warm gravel border pebbles framing road edges
        if (rnd() < 0.58) {
          const edgeSide = rnd() < 0.5 ? -1 : 1;
          const edgeShift = edgeSide * (0.64 + rnd() * 0.26);
          const ea = x + ((u - x) * t - (v - z) * edgeShift) / length;
          const eb = z + ((v - z) * t + (u - x) * edgeShift) / length;
          if (!inner(ea, eb) && bank(ea, eb) > 0.32 && !nearBridge(ea, eb, 0.2) && !nearPlot(ea, eb, 0.2)) {
            const ey = land(ea, eb);
            k.add(
              flags[Math.floor(flags.length * rnd())]!,
              "slate",
              stoneTints[Math.floor(4 * rnd())]!,
              ea,
              ey + 0.012,
              eb,
              0.16 + rnd() * 0.14,
              0.048,
              0.14 + rnd() * 0.12,
              0,
              rnd() * 3.14,
              0,
            );
          }
        }
      }
    }
}

// Lights sit on the timber or on an explicitly blocked shore footing.
function pathLamp(k: Kit, x: number, z: number) {
  const y = land(x, z);
  k.box("harborSlate", 0xdbd5ba, x, y + 0.109, z, 0.38, 0.23, 0.38);
  lantern(k, x, y + 0.224, z);
}
