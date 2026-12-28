import type { Bounds } from "./fixtures";

export type EnclaveActId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type EnclavePoint = { x: number; y: number };
export type EnclaveBridgeStyle = "stone" | "cedar" | "truss" | "quay" | "rope";

// Match world.ts coordinate frame (50 units/m, 620x480 tiles of 10 units = 6200x4800) without circular imports.
const ENCLAVE_UNIT = 50;
const ENCLAVE_HALF_W = 3100;
const ENCLAVE_HALF_H = 2400;
const ENCLAVE_INCLINE = (53 * Math.PI) / 180;
const ENCLAVE_SIN = Math.sin(ENCLAVE_INCLINE);
const ENCLAVE_COS = Math.cos(ENCLAVE_INCLINE);

function toWorldPt(x: number, z: number): EnclavePoint {
  return { x: ENCLAVE_HALF_W + x * ENCLAVE_UNIT, y: ENCLAVE_HALF_H + z * ENCLAVE_UNIT };
}

function toProjectedFocus(x: number, z: number, elevation: number): EnclavePoint {
  return toWorldPt(x, z * ENCLAVE_SIN - (elevation + 0.72) * ENCLAVE_COS);
}

export interface EnclaveBridgeSpec {
  readonly id: string;
  readonly fromAct: EnclaveActId;
  readonly toAct: EnclaveActId;
  readonly x: number;
  readonly z: number;
  readonly span: number;
  readonly style: EnclaveBridgeStyle;
}

export interface ActEnclaveSpec {
  readonly act: EnclaveActId;
  readonly name: string;
  readonly center: readonly [x: number, z: number];
  readonly elevation: number;
  readonly plazaBounds: Bounds;
  readonly cameraFocusPoint: EnclavePoint;
  readonly primaryChapter: number;
  readonly centerpieceChapters: readonly number[];
  readonly chapters: readonly number[];
  readonly arrivalCoord: readonly [x: number, z: number];
  readonly arrivalLanding: EnclavePoint;
  readonly pavilionId: "G1" | "G2" | "G3" | "G4" | "G5" | "G6" | "G7" | "G8";
  readonly waypointId: "W1" | "W2" | "W3" | "W4" | "W5" | "W6" | "W7" | "W8";
  readonly bridgeToNext?: EnclaveBridgeSpec;
}

/**
 * 7 iconic bridges along the sequential S-Ribbon (B1/B2/B6/B7 sit directly on E-W Act boundaries;
 * B3/B4/B5 are nearby visual waterway landmarks, while dry-land inter-Act transitions live in
 * `districts.ts` `GATEWAYS` for banner hysteresis).
 */
export const ENCLAVE_BRIDGES: readonly EnclaveBridgeSpec[] = [
  { id: "B1", fromAct: 1, toAct: 2, x: -11.0, z: -25.6, span: 5.2, style: "cedar" },
  { id: "B2", fromAct: 2, toAct: 3, x: 18.8, z: -24.5, span: 5.2, style: "cedar" },
  { id: "B3", fromAct: 3, toAct: 4, x: 38.6, z: -11.8, span: 5.2, style: "cedar" },
  { id: "B4", fromAct: 4, toAct: 5, x: 9.89, z: 2.26, span: 3.18, style: "cedar" },
  { id: "B5", fromAct: 5, toAct: 6, x: -18.45, z: 8.18, span: 7.3, style: "cedar" },
  { id: "B6", fromAct: 6, toAct: 7, x: -15.8, z: 26.8, span: 5.0, style: "quay" },
  { id: "B7", fromAct: 7, toAct: 8, x: 15.2, z: 26.8, span: 5.0, style: "truss" },
];

function makeEnclave(spec: {
  act: EnclaveActId;
  name: string;
  center: readonly [number, number];
  elevation: number;
  halfW: number;
  halfD: number;
  bounds?: Bounds;
  primaryChapter: number;
  centerpieceChapters: readonly number[];
  chapters: readonly number[];
  arrivalCoord: readonly [number, number];
  pavilionId: ActEnclaveSpec["pavilionId"];
  waypointId: ActEnclaveSpec["waypointId"];
  bridgeToNext?: EnclaveBridgeSpec;
}): ActEnclaveSpec {
  const [cx, cz] = spec.center;
  return {
    act: spec.act,
    name: spec.name,
    center: spec.center,
    elevation: spec.elevation,
    plazaBounds: spec.bounds ?? [cx - spec.halfW, cz - spec.halfD, cx + spec.halfW, cz + spec.halfD],
    cameraFocusPoint: toProjectedFocus(cx, cz, spec.elevation),
    primaryChapter: spec.primaryChapter,
    centerpieceChapters: spec.centerpieceChapters,
    chapters: spec.chapters,
    arrivalCoord: spec.arrivalCoord,
    arrivalLanding: toWorldPt(spec.arrivalCoord[0], spec.arrivalCoord[1]),
    pavilionId: spec.pavilionId,
    waypointId: spec.waypointId,
    ...(spec.bridgeToNext ? { bridgeToNext: spec.bridgeToNext } : {}),
  };
}

/**
 * 8 Sequential Single-Glance Act Enclaves locked to the full-map `3 · 2 · 3` S-Ribbon:
 * - Top Row (3 Horizontal, W -> E): ①(-33.0, -26.0, +2.84) -> ②(-1.0, -26.0, +2.35) -> ③(+29.0, -24.5, +1.85)
 * - Middle Valley (2 Vertical, Right -> Left-Center): ④(+28.5, -5.0, +0.75) -> ⑤(+1.0, +2.5, 0.00)
 * - Bottom Harbor (3 Horizontal, W -> E): ⑥(-26.0, +25.5, -1.36) -> ⑦(+4.5, +27.0, -1.85) -> ⑧(+29.5, +27.0, -2.52)
 */
export const ACT_ENCLAVES: readonly ActEnclaveSpec[] = [
  makeEnclave({
    act: 1,
    name: "北林字坊",
    center: [-33.0, -26.0],
    elevation: 2.84,
    halfW: 6.5,
    halfD: 4.8,
    bounds: [-38.8, -32.8, -27.2, -20.0],
    primaryChapter: 2,
    centerpieceChapters: [2, 3],
    chapters: [1, 2, 3, 4],
    arrivalCoord: [-33.0, -23.5],
    pavilionId: "G1",
    waypointId: "W1",
    bridgeToNext: ENCLAVE_BRIDGES[0]!,
  }),
  makeEnclave({
    act: 2,
    name: "镜台观星",
    center: [-1.0, -26.0],
    elevation: 2.35,
    halfW: 6.6,
    halfD: 4.8,
    bounds: [-7.2, -32.2, 10.8, -21.0],
    primaryChapter: 5,
    centerpieceChapters: [5, 10],
    chapters: [5, 6, 7, 8, 9, 10],
    arrivalCoord: [-1.0, -24.4],
    pavilionId: "G2",
    waypointId: "W2",
    bridgeToNext: ENCLAVE_BRIDGES[1]!,
  }),
  makeEnclave({
    act: 3,
    name: "翠竹水琴",
    center: [29.0, -24.5],
    elevation: 1.85,
    halfW: 6.4,
    halfD: 4.6,
    bounds: [24.8, -30.8, 33.4, -21.8],
    primaryChapter: 12,
    centerpieceChapters: [11, 12],
    chapters: [11, 12],
    arrivalCoord: [29.0, -22.2],
    pavilionId: "G3",
    waypointId: "W3",
    bridgeToNext: ENCLAVE_BRIDGES[2]!,
  }),
  makeEnclave({
    act: 4,
    name: "上埠双钟",
    center: [28.5, -5.0],
    elevation: 0.75,
    halfW: 6.5,
    halfD: 4.8,
    bounds: [26.0, -12.6, 36.2, 0.2],
    primaryChapter: 13,
    centerpieceChapters: [13, 15],
    chapters: [13, 14, 15, 16],
    arrivalCoord: [31.6, -5.0],
    pavilionId: "G4",
    waypointId: "W4",
    bridgeToNext: ENCLAVE_BRIDGES[3]!,
  }),
  makeEnclave({
    act: 5,
    name: "西岸晶格",
    center: [1.0, 2.5],
    elevation: 0.0,
    halfW: 6.8,
    halfD: 4.8,
    bounds: [-7.6, -3.8, 9.6, 11.6],
    primaryChapter: 18,
    centerpieceChapters: [18, 19],
    chapters: [17, 18, 19, 20, 21, 22],
    arrivalCoord: [3.5, -1.3],
    pavilionId: "G5",
    waypointId: "W5",
    bridgeToNext: ENCLAVE_BRIDGES[4]!,
  }),
  makeEnclave({
    act: 6,
    name: "铜坊锻台",
    center: [-26.0, 25.5],
    elevation: -1.36,
    halfW: 6.6,
    halfD: 4.6,
    bounds: [-36.4, 22.8, -19.8, 30.4],
    primaryChapter: 28,
    centerpieceChapters: [27, 28, 29],
    chapters: [23, 24, 25, 26, 27, 28, 29],
    arrivalCoord: [-25.6, 26.5],
    pavilionId: "G6",
    waypointId: "W6",
    bridgeToNext: ENCLAVE_BRIDGES[5]!,
  }),
  makeEnclave({
    act: 7,
    name: "环洲摆渡",
    center: [4.5, 27.0],
    elevation: -1.85,
    halfW: 6.6,
    halfD: 4.6,
    bounds: [-7.5, 22.6, 10.6, 31.4],
    primaryChapter: 30,
    centerpieceChapters: [30, 35],
    chapters: [30, 31, 32, 33, 34, 35],
    arrivalCoord: [4.6, 27.0],
    pavilionId: "G7",
    waypointId: "W7",
    bridgeToNext: ENCLAVE_BRIDGES[6]!,
  }),
  makeEnclave({
    act: 8,
    name: "南湾灯塔",
    center: [29.5, 27.0],
    elevation: -2.52,
    halfW: 6.8,
    halfD: 4.6,
    bounds: [19.5, 22.4, 39.1, 31.0],
    primaryChapter: 37,
    centerpieceChapters: [37, 40],
    chapters: [36, 37, 38, 39, 40],
    arrivalCoord: [25.1, 26.8],
    pavilionId: "G8",
    waypointId: "W8",
  }),
];

export const ENCLAVES_BY_ACT: Readonly<Record<EnclaveActId, ActEnclaveSpec>> = {
  1: ACT_ENCLAVES[0]!,
  2: ACT_ENCLAVES[1]!,
  3: ACT_ENCLAVES[2]!,
  4: ACT_ENCLAVES[3]!,
  5: ACT_ENCLAVES[4]!,
  6: ACT_ENCLAVES[5]!,
  7: ACT_ENCLAVES[6]!,
  8: ACT_ENCLAVES[7]!,
};

export function enclaveForAct(act: EnclaveActId): ActEnclaveSpec {
  return ENCLAVES_BY_ACT[act];
}

export function enclaveForChapter(chapter: number): ActEnclaveSpec {
  const act: EnclaveActId =
    chapter <= 4
      ? 1
      : chapter <= 10
        ? 2
        : chapter <= 12
          ? 3
          : chapter <= 16
            ? 4
            : chapter <= 22
              ? 5
              : chapter <= 29
                ? 6
                : chapter <= 35
                  ? 7
                  : 8;
  return ENCLAVES_BY_ACT[act];
}
