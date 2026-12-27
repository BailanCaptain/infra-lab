import * as T from "three";
import { cos, sin } from "../../sim/town/world";
import { SHANGRILA_ATLAS, type ShangrilaSpriteId } from "./shangrilaTexels";

export type ShangrilaReliefKind =
  | "gable_building"
  | "cylinder_dome"
  | "boat_hull"
  | "arch_gateway"
  | "masonry_wall"
  | "ground_planter"
  | "ground_flat"
  | "character"
  | "camera_flat";

export const SHANGRILA_RELIEF_KIND: Readonly<Record<ShangrilaSpriteId, ShangrilaReliefKind>> = {
  // Gable & framed buildings / garden wonders
  bookhouse_act1_log_loft: "gable_building",
  bookhouse_act3_bamboo_tea: "gable_building",
  bookhouse_act5_brick_clock: "gable_building",
  bookhouse_act6_copper_gear: "gable_building",
  bookhouse_act7_covered_bridge: "gable_building",
  cottage_storybook_inn: "gable_building",
  cottage_sawmill_cabin: "gable_building",
  cottage_foundry_smithy: "gable_building",
  cottage_harbor_boathouse: "gable_building",
  pavilion_thatched_island: "gable_building",
  wonder_wisteria_pergola: "gable_building",
  wonder_tea_book_cart: "gable_building",
  wonder_forge_carpenter: "gable_building",
  wonder_harbor_telescope: "gable_building",
  // Cylindrical towers & domes
  bookhouse_act2_glass_dome: "cylinder_dome",
  bookhouse_act8_lighthouse: "cylinder_dome",
  wonder_observatory_dome: "cylinder_dome",
  // Curved timber boat hulls + striped canopies
  bookhouse_act4_book_barge: "boat_hull",
  tour_boat_horizontal: "boat_hull",
  tour_boat_diagonal: "boat_hull",
  // Courtyard entrance arches
  gate_red_brick_arch: "arch_gateway",
  gate_timber_stone_arch: "arch_gateway",
  // Courtyard walls, piers, vertical N-S walls, L-corners & hedges
  wall_mossy_stone_ew: "masonry_wall",
  wall_red_brick_ew: "masonry_wall",
  wall_limestone_rose_ew: "masonry_wall",
  wall_mossy_stone_ns: "masonry_wall",
  wall_red_brick_ns: "masonry_wall",
  wall_limestone_rose_ns: "masonry_wall",
  wall_corner_stone_nw: "masonry_wall",
  wall_corner_stone_sw: "masonry_wall",
  wall_corner_brick_nw: "masonry_wall",
  wall_corner_brick_sw: "masonry_wall",
  wall_stone_pillar: "masonry_wall",
  flowering_hedge_strip: "masonry_wall",
  // Horizontal ground-hugging planters, study table, racks & rock ledges
  crop_bed_cabbage_pumpkin: "ground_planter",
  crop_bed_carrots: "ground_planter",
  crop_bed_sunflowers: "ground_planter",
  barrel_scroll_rack: "ground_planter",
  waterfall_rock_ledge: "ground_planter",
  study_scroll_table: "ground_planter",
  // Flat ground-lying stone cobbles
  paver_cobble_strip: "ground_flat",
  // Volumetric characters, waterfowl & signposts
  farmer_watering: "character",
  angler_seated: "character",
  wood_signpost_lantern: "character",
  cozy_duck_pair: "character",
  fishing_bobber: "character",
  // Lightweight camera-facing sprites (underwater koi, butterflies, smoke)
  koi_red_white: "camera_flat",
  koi_gold_calico: "camera_flat",
  butterfly_gold_open: "camera_flat",
  butterfly_gold_fold: "camera_flat",
  butterfly_blue: "camera_flat",
  butterfly_coral: "camera_flat",
  smoke_puff_large: "camera_flat",
  smoke_puff_small: "camera_flat",
};

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function reliefGridDivisions(kind: ShangrilaReliefKind): readonly [nx: number, ny: number] {
  switch (kind) {
    case "gable_building":
    case "cylinder_dome":
    case "boat_hull":
    case "arch_gateway":
    case "masonry_wall":
    case "ground_planter":
      return [20, 20];
    case "character":
      return [10, 10];
    case "ground_flat":
    case "camera_flat":
      return [2, 2];
  }
}

function isDepthSpanWall(id: ShangrilaSpriteId): boolean {
  return (
    id === "wall_mossy_stone_ns" ||
    id === "wall_red_brick_ns" ||
    id === "wall_limestone_rose_ns" ||
    id === "wall_corner_stone_nw" ||
    id === "wall_corner_stone_sw" ||
    id === "wall_corner_brick_nw" ||
    id === "wall_corner_brick_sw"
  );
}

function profileZ(
  id: ShangrilaSpriteId,
  kind: ShangrilaReliefKind,
  u: number,
  v: number,
  projW: number,
  projH: number,
): number {
  const absU = Math.abs(u);
  const foot = smoothstep(0, 0.08, v);
  if (isDepthSpanWall(id)) {
    // True 53-deg axonometric North-South / L-corner wall: front end-cap rises to physical
    // wall height (~0.64m), then the stone/brick top coping runs north along -Z at constant height.
    const S = v * projH;
    const wallH = Math.min(0.64, projH / (cos * 1.4));
    const crown = wallH + 0.035 * (1 - 4 * u * u) * Math.sin(v * Math.PI);
    const yTarget = Math.min(S / cos, crown);
    return (yTarget * cos - S) / sin;
  }
  switch (kind) {
    case "gable_building": {
      const sideWrap = -0.34 * smoothstep(0.3, 0.5, absU) * foot * (1 - smoothstep(0.48, 0.58, v));
      const eaveBump =
        0.15 *
        smoothstep(0.44, 0.52, v) *
        (1 - smoothstep(0.54, 0.64, v)) *
        (1 - 0.35 * smoothstep(0.36, 0.5, absU));
      const roofSlope = smoothstep(0.5, 1, v);
      const ridgeConvex = 0.14 * (1 - 2 * absU) * smoothstep(0.5, 0.84, v);
      const roofRecede = -Math.max(0.95, projH * 0.48) * roofSlope * (0.68 + 0.32 * (absU * 2));
      return sideWrap + eaveBump + ridgeConvex + roofRecede;
    }
    case "cylinder_dome": {
      const cyl = Math.sqrt(Math.max(0, 1 - Math.min(1, 3.4 * u * u)));
      const radial = Math.max(-0.26, Math.min(0.16, 0.24 * projW * (cyl - 0.65)));
      return foot * (radial - Math.max(0.65, projH * 0.38) * v);
    }
    case "boat_hull": {
      const belly = 0.22 * (1 - 3.6 * u * u) * Math.sin(Math.min(1, v / 0.45) * Math.PI);
      const cabin = -0.14 * Math.sin(Math.max(0, Math.min(1, (v - 0.38) / 0.22)) * Math.PI);
      const canopy =
        0.18 * smoothstep(0.54, 0.66, v) * (1 - 0.4 * smoothstep(0.32, 0.5, absU)) -
        0.26 * smoothstep(0.66, 1, v);
      return belly + cabin + canopy;
    }
    case "arch_gateway": {
      const pier = smoothstep(0.24, 0.34, absU);
      const topBeam = smoothstep(0.58, 0.68, v);
      const openingRecess = -0.1 * (1 - pier) * (1 - topBeam) * foot;
      return (
        foot * (0.18 * pier + 0.18 * topBeam * (1 - 0.35 * pier) - 0.22 * smoothstep(0.74, 1, v)) +
        openingRecess
      );
    }
    case "masonry_wall": {
      const wallRecede = -0.14 * v;
      const roundBelly = 0.045 * (1 - 3.2 * u * u) * Math.sin(v * Math.PI);
      const copingLip = 0.08 * smoothstep(0.74, 0.84, v) - 0.16 * smoothstep(0.86, 1, v);
      return foot * (wallRecede + roundBelly + copingLip);
    }
    case "ground_planter":
      // Keep raised beds, tables & rock ledges low and horizontally sprawled across the meadow
      return -v * projH * 0.92 + 0.06 * (1 - 4 * u * u) * Math.sin(v * Math.PI);
    case "character":
      return foot * (0.09 * (1 - 4 * u * u) * Math.sin(v * Math.PI) - 0.14 * v);
    case "camera_flat":
      return -v * projH * sin;
    case "ground_flat":
      return 0;
  }
}

export function applyShangrilaReliefUv(
  uv: T.BufferAttribute | T.InterleavedBufferAttribute,
  nx: number,
  ny: number,
  id: ShangrilaSpriteId,
  flipX = false,
): void {
  const [fx, fy, fw, fh] = SHANGRILA_ATLAS.frames[id].rect;
  const u0 = fx / SHANGRILA_ATLAS.width;
  const u1 = (fx + fw) / SHANGRILA_ATLAS.width;
  const vTop = 1 - fy / SHANGRILA_ATLAS.height;
  const vBot = 1 - (fy + fh) / SHANGRILA_ATLAS.height;
  const leftU = flipX ? u1 : u0;
  const rightU = flipX ? u0 : u1;

  let idx = 0;
  for (let j = 0; j <= ny; j++) {
    const ty = j / ny;
    const vCoord = vBot + ty * (vTop - vBot);
    for (let i = 0; i <= nx; i++) {
      const tx = i / nx;
      uv.setXY(idx++, leftU + tx * (rightU - leftU), vCoord);
    }
  }
  uv.needsUpdate = true;
}

export interface ShangrilaReliefBuildResult {
  geometry: T.BufferGeometry;
  maxY: number;
  nx: number;
  ny: number;
  kind: ShangrilaReliefKind;
}

/**
 * Build a true 3D relief BufferGeometry whose 53-deg axonometric screen projection
 * preserves every Banana3 sprite pixel with zero distortion (Y*cos - Z*sin === v*projH),
 * while producing genuine 3D surface normals, roof/eave depth steps, and SSAO relief.
 */
export function buildShangrilaReliefGeometry(
  id: ShangrilaSpriteId,
  projW: number,
  projH: number,
  flipX = false,
): ShangrilaReliefBuildResult {
  const kind = SHANGRILA_RELIEF_KIND[id];
  const [nx, ny] = reliefGridDivisions(kind);
  const stride = nx + 1;
  const vertCount = stride * (ny + 1);

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const reliefUvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  let maxY = 0;
  for (let j = 0; j <= ny; j++) {
    const v = j / ny;
    const S = v * projH;
    for (let i = 0; i <= nx; i++) {
      const u = i / nx - 0.5;
      const a = j * stride + i;

      let x: number;
      let y: number;
      let z: number;

      if (kind === "ground_flat") {
        x = u * projW;
        y = 0.014;
        z = (0.5 - v) * (projH / sin);
        reliefUvs[2 * a] = 0;
        reliefUvs[2 * a + 1] = 0.92;
      } else if (kind === "camera_flat") {
        x = u * projW;
        y = S * cos;
        z = -S * sin;
        reliefUvs[2 * a] = u;
        reliefUvs[2 * a + 1] = v;
      } else {
        const rawZ = profileZ(id, kind, u, v, projW, projH);
        // Clamp Z >= -S / sin so Y >= 0 everywhere while preserving Y*cos - Z*sin === S identically.
        z = Math.max(-S / sin, rawZ);
        y = (S + z * sin) / cos;
        x = u * projW;
        reliefUvs[2 * a] = u;
        reliefUvs[2 * a + 1] = v;
      }

      positions[3 * a] = x;
      positions[3 * a + 1] = y;
      positions[3 * a + 2] = z;
      if (y > maxY) maxY = y;

      if (i < nx && j < ny) {
        indices.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride);
      }
    }
  }

  const geometry = new T.BufferGeometry();
  geometry.name = `shangrila:${id}:${flipX ? 1 : 0}`;
  geometry.setAttribute("position", new T.BufferAttribute(positions, 3));
  const uvAttr = new T.BufferAttribute(uvs, 2);
  geometry.setAttribute("uv", uvAttr);
  geometry.setAttribute("reliefUv", new T.BufferAttribute(reliefUvs, 2));
  geometry.setIndex(indices);
  applyShangrilaReliefUv(uvAttr, nx, ny, id, flipX);
  geometry.computeVertexNormals();

  return { geometry, maxY, nx, ny, kind };
}
