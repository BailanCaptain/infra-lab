// Surveyed archive lots for the 173 extended knowledge nodes (117 M + 54 V + 2 A).
// M1..M117 and V1..V54 are archived cleanly inside their Act's G1..G8 Guild Bookhouse;
// only A1 (Act 6) and A2 (Act 8) render as physical in-world dossier boards.
import { footprint } from "./fixtures";

const CHAPTER_BY_LOT = {
  M1: 3,
  M2: 7,
  M3: 12,
  M4: 12,
  M5: 4,
  M6: 22,
  M7: 18,
  M8: 7,
  M9: 5,
  M10: 7,
  M11: 14,
  M12: 14,
  M13: 16,
  M14: 22,
  M15: 17,
  M16: 17,
  M17: 1,
  M18: 13,
  M19: 1,
  M20: 22,
  M21: 19,
  M22: 1,
  M23: 4,
  M24: 26,
  M25: 26,
  M26: 5,
  M27: 26,
  M28: 27,
  M29: 36,
  M30: 37,
  M31: 38,
  M32: 23,
  M33: 28,
  M34: 24,
  M35: 24,
  M36: 14,
  M37: 24,
  M38: 23,
  M39: 5,
  M40: 26,
  M41: 30,
  M42: 25,
  M43: 30,
  M44: 36,
  M45: 31,
  M46: 31,
  M47: 32,
  M48: 30,
  M49: 34,
  M50: 34,
  M51: 31,
  M52: 32,
  M53: 33,
  M54: 33,
  M55: 34,
  M56: 18,
  M57: 19,
  M58: 14,
  M59: 35,
  M60: 35,
  M61: 35,
  M62: 22,
  M63: 18,
  M64: 21,
  M65: 21,
  M66: 21,
  M67: 36,
  M68: 1,
  M69: 36,
  M70: 36,
  M71: 26,
  M72: 36,
  M73: 38,
  M74: 1,
  M75: 1,
  M76: 28,
  M77: 38,
  M78: 38,
  M79: 26,
  M80: 26,
  M81: 39,
  M82: 39,
  M83: 39,
  M84: 25,
  M85: 40,
  M86: 12,
  M87: 40,
  M88: 40,
  M89: 33,
  M90: 3,
  M91: 23,
  M92: 13,
  M93: 35,
  M94: 10,
  M95: 31,
  M96: 13,
  M97: 17,
  M98: 5,
  M99: 10,
  M100: 14,
  M101: 30,
  M102: 35,
  M103: 26,
  M104: 36,
  M105: 10,
  M106: 3,
  M107: 21,
  M108: 36,
  M109: 21,
  M110: 19,
  M111: 35,
  M112: 21,
  M113: 38,
  M114: 40,
  M115: 38,
  V1: 38,
  V2: 26,
  V3: 26,
  V4: 24,
  V5: 28,
  V6: 24,
  V7: 31,
  V8: 14,
  V9: 28,
  V10: 24,
  V11: 34,
  V12: 10,
  V13: 34,
  V14: 34,
  V15: 34,
  V16: 34,
  V17: 34,
  V18: 33,
  V19: 33,
  V20: 34,
  V21: 34,
  V22: 30,
  V23: 30,
  V24: 34,
  V25: 34,
  V26: 34,
  V27: 34,
  V28: 34,
  V29: 3,
  V30: 3,
  V31: 30,
  V32: 31,
  V33: 30,
  V34: 35,
  V35: 31,
  V36: 31,
  V37: 32,
  V38: 32,
  V39: 19,
  V40: 21,
  V41: 36,
  V42: 26,
  V43: 40,
  V44: 38,
  V45: 38,
  V46: 26,
  V47: 26,
  V48: 34,
  V49: 34,
  V50: 33,
  V51: 19,
  V52: 18,
  V53: 38,
  V54: 36,
  A1: 25,
  A2: 39,
  M116: 34,
  M117: 18,
} as const;

export type Lot = keyof typeof CHAPTER_BY_LOT;

function actForChapterNum(n: number): 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 {
  return n <= 4 ? 1 : n <= 10 ? 2 : n <= 12 ? 3 : n <= 16 ? 4 : n <= 22 ? 5 : n <= 29 ? 6 : n <= 35 ? 7 : 8;
}

// Flat, dry rear-archive terrace & walkable bookhouse porch landing coordinates per Act (G1..G8).
const ARCHIVE_TERRACES: Record<
  1 | 2 | 3 | 4 | 5 | 6 | 7 | 8,
  { shelfX: number; shelfZ: number; landX: number; landZ: number }
> = {
  1: { shelfX: -31.0, shelfZ: -32.2, landX: -31.1, landZ: -29.1 },
  2: { shelfX: 9.1, shelfZ: -30.7, landX: 9.1, landZ: -27.9 },
  3: { shelfX: 29.1, shelfZ: -30.1, landX: 29.1, landZ: -27.1 },
  4: { shelfX: 28.6, shelfZ: -11.9, landX: 28.5, landZ: -9.1 },
  5: { shelfX: 4.5, shelfZ: 10.0, landX: 4.5, landZ: 11.9 },
  6: { shelfX: -25.9, shelfZ: 23.6, landX: -25.9, landZ: 26.3 },
  7: { shelfX: -5.6, shelfZ: 24.0, landX: -5.7, landZ: 26.7 },
  8: { shelfX: 29.6, shelfZ: 23.9, landX: 29.7, landZ: 26.7 },
};

const actCounters = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 };

export const markers = (Object.keys(CHAPTER_BY_LOT) as Lot[]).map((key, index) => {
  const chapter = CHAPTER_BY_LOT[key];
  const archive = key[0] === "A";
  const valve = key[0] === "V";
  const kind = archive
    ? ("archive_board" as const)
    : valve
      ? ("param_valve" as const)
      : ("wiki_lectern" as const);
  const width = (archive ? 1230 : valve ? 693 : 733) / 1000;
  const depth = archive ? 0.61 : 0.51;

  let x: number;
  let z: number;
  let landX: number;
  let landZ: number;

  if (key === "A1") {
    // Visible Act 6 Ascend 910B3 Benchmark Dossier Board on Act 6 south copper plaza
    x = -23.8;
    z = 30.8;
    landX = -23.7;
    landZ = 29.9;
  } else if (key === "A2") {
    // Visible Act 8 GLM-5.3-Flash Harbor Dossier Board beside G8 Lighthouse Bookhouse
    x = 32.6;
    z = 24.6;
    landX = 32.5;
    landZ = 26.7;
  } else {
    const act = actForChapterNum(chapter);
    const slotIdx = actCounters[act]++;
    const t = ARCHIVE_TERRACES[act];
    // Unclamped 8-column archive grid on flat rear bookhouse shelf (213/213 distinct probe positions, slope ~ 0.000m)
    const col = (slotIdx % 8) - 3.5;
    const row = Math.floor(slotIdx / 8);
    x = Number((t.shelfX + col * 0.24).toFixed(2));
    z = Number((t.shelfZ - row * 0.18).toFixed(2));
    landX = Number((t.landX + ((slotIdx % 3) - 1) * 0.2).toFixed(2));
    landZ = t.landZ;
  }

  return {
    key,
    index,
    kind,
    chapter,
    x,
    z,
    landing: [landX, landZ] as const,
    width,
    depth,
    bounds: footprint(x, z, width, depth),
  };
});

export type Marker = (typeof markers)[number];

export const sceneryMarkers = markers.filter((m) => m.key !== "M116" && m.key !== "M117");

// Level copper inspection conduits embedded on flat dry enclave shelves (Acts 6, 7, 8).
export const conduits: readonly (readonly (readonly [number, number])[])[] = [
  [
    [-28.0, 26.4],
    [-26.2, 26.4],
    [-24.4, 26.4],
  ],
  [
    [-2.0, 27.0],
    [1.8, 27.0],
  ],
  [
    [26.6, 26.8],
    [29.4, 26.8],
  ],
];

// Only physical visible stands (archive_board A1/A2) reserve plinth clearance against low foliage.
export function besideStand(x: number, z: number, r: number) {
  return sceneryMarkers.some(
    (m) =>
      m.kind === "archive_board" &&
      Math.abs(x - m.x) < m.width * 0.5 + r &&
      Math.abs(z - m.z - 0.11) < m.depth * 0.5 + r,
  );
}
