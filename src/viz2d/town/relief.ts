import { BufferAttribute, BufferGeometry } from "three";
import { cos, sin } from "../../sim/town/world";
import { type Craft, companions, CHAR_TEXELS_PER_METRE as density, type Pose, workshops } from "./texels";

// The masters are already in axonometric projection. Measure columns from
// the left and rows UP from the bottom edge. A visible point satisfies
// row = y cos(53°) - z sin(53°). Specify the height of the actual surface,
// then solve for z. Both render passes see the same unmodified 3D position.
function bevel(x: number) {
  return Math.min(1, Math.max(0, x));
}
function arch(x: number) {
  return 1 - Math.sqrt(Math.max(0, 1 - x * x));
}
// The near lip is vertical up to the shoulder, then the top recedes.
function rim(row: number, foot: number, shoulder: number, slope = 0.14) {
  const v = Math.max(0, row - foot);
  return Math.min(v / cos, shoulder + Math.max(0, v - shoulder * cos) * slope);
}

function shoulderHeight(x: number, v: number) {
  const shoulder = bevel(v / 24) * bevel((109 - v) / 27);
  return (v * 0.806 - shoulder * 6 * x * x) / cos;
}

// The cat and gramophone sit on level surfaces. Form the curled back,
// case and flared horn in depth, preserving every painted edge on screen.
// In the local coordinates of the resident rig, z points toward the eye.
export function companionDepth(name: Pose, x: number, y: number) {
  const [, , width, height] = companions.frames[name].rect;
  const u = (x + 0.5) * width,
    v = y * height;
  let rise: number;
  switch (name) {
    case "cat": {
      const paws = 3 * bevel((32 - u) * 0.25);
      const back = arch((u - 35) / 35);
      rise = rim(v, paws + 6 * back, 24 - 4 * back, 0.196);
      break;
    }
    case "gramophone": {
      const foot = Math.max((34 - u) * 0.22, (u - 34) * 0.55);
      const base = rim(v, foot, 29, 0.11);
      const bell = Math.hypot((u - 22) / 13, (v - 63) / 15);
      const throat = rim(v, 11 + 6 * (1 - bevel(bell * bell)), 94, 0.18);
      rise = Math.max(base, throat);
      break;
    }
    case "lockkeeper":
    case "researcher":
    case "patcher":
    case "scholar_notes":
      rise = shoulderHeight(2 * x, v);
      break;
    default:
      // Walkers use their upright rig. The operator's forearms follow
      // individual control axes, and the two wings use a different pose.
      return 0;
  }
  return (rise - v * cos) / (density * sin);
}
export function surfaceHeight(name: Craft, u: number, v: number) {
  const w = workshops.frames[name].rect[2],
    x = u - w / 2;
  switch (name) {
    case "lighthouse":
    case "outage": {
      // Both tower poses use the same foundation and lens. The extra
      // eighteen rows on the failed lamp only extend the rising smoke.
      const taper = bevel(v / 96);
      const gallery = bevel((v - 73) / 10) * bevel((103 - v) / 9);
      const lantern = bevel((v - 95) / 16);
      const roof = bevel((v - 135) / 8) * bevel((170 - v) / 21);
      const radius = 42 - 10 * taper + 11 * gallery - 13 * lantern + 10 * roof;
      const setBack = 7 * taper - 10 * gallery + 11 * lantern - 9 * roof;
      return rim(v, setBack + 16 * arch(x / radius), 218, 0.66);
    }
    case "pipes": {
      // The stile at column 6 is 42 rows behind the one at 112. The
      // tubes project from the rack and curve away on either side.
      const base = ((112 - u) * 42) / 106;
      const axis = 29 + 18.65 * Math.round((u - 29) / 18.65);
      const tube = bevel((v - base - 13) / 9) * bevel((u - 17) / 6) * bevel((117 - u) / 6);
      const glass = arch((u - axis) / 8);
      return rim(v, Math.max(0, base) + tube * (6 + 5 * glass), 151, 0.32);
    }
    case "mirror": {
      // The pivot sits between two shoes, with a concave dish above it.
      const side = u > 86 ? (u - 86) * 0.48 : (86 - u) * 0.37;
      const r = Math.hypot((u - 58) / 41, (v - 86) / 46);
      const dish = bevel((v - 42) / 17) * bevel((1.18 - r) * 5);
      const bowl = 16 + 6 * (1 - bevel(r * r)) + 0.41 * (v - 86);
      return rim(v, side + dish * (bowl - side), 156, 0.49);
    }
    case "splitter": {
      // Shallow octagonal plate, eight radial wooden channels and hub.
      const edge = Math.max(0, Math.abs(x) - 30) * 0.59;
      const z = (v - 67) * 1.28;
      const radius = Math.hypot(x, z);
      const hub = bevel((16 - radius) * 0.25);
      const spoke = bevel((Math.cos(8 * Math.atan2(z, x)) - 0.28) * 1.8);
      return rim(v, edge, 16 + hub * 8 + spoke * 5, 0.037);
    }
    case "typeBlocks": {
      const foot = u < 47 ? 8 + Math.abs(u - 19) * 0.37 : u > 65 ? Math.abs(u - 91) * 0.35 : 33;
      return rim(v, foot, 43, 0.81);
    }
    case "prism": {
      const edge = Math.min(22, Math.abs(u - 67) * 0.48);
      const stand = rim(v, edge, 20, 0.14);
      const prism = rim(v, 22 + Math.abs(x) * 0.34, 120, 0.24);
      return Math.max(stand, prism);
    }
    case "thermostat":
      return rim(v, 0.49 * Math.abs(u - 46) + bevel((v - 19) / 14) * 5, 120, 0.22);
    case "bells": {
      // The two bells are hung at different depths. Form their crowns
      // and flared skirts symmetrically around the actual suspension pins.
      const rail = 0.424 * Math.abs(u - 75) + bevel((v - 17) / 22) * 13;
      const [axis, pin] = u < 51 ? hangers.firstBell : hangers.secondBell;
      const drop = pin - v;
      const radius = 9 + 11 * bevel((drop - 10) / 24);
      const distance = Math.abs(u - axis);
      const body = bevel(drop / 9) * bevel((48 - drop) / 6) * bevel((24 - distance) / 4);
      const depth = 0.424 * Math.abs(axis - 75) + 13 - 0.5 * radius * (1 - arch(distance / radius));
      return rim(v, rail + body * (depth - rail), 157, 0.33);
    }
    case "press": {
      const frame = Math.abs(u - 74) * 0.48;
      const post = rim(v, frame + bevel((v - 25) / 25) * 10, 174, 0.33);
      // Flatten the stationary anvil top. The column on its right remains
      // in front of the moving platen, all the way down to the work face.
      if (u < 31 || u > 87 || v < 25 || v > 91) return post;
      const face = Math.min(hammer.anvil, Math.max(0, v - 10 - Math.abs(u - 63) * 0.46) / cos);
      const overlap = bevel((v - 25) / 10) * bevel((91 - v) / 21);
      return post + (face - post) * overlap;
    }
    case "cooler": {
      const edge = Math.max((u - 57) * 0.48, (34 - u) * 0.45, 0);
      return rim(v, edge, 51, 0.122);
    }
    case "bucket": {
      const bowl = 14 * arch(x / 26);
      // Half a metre of round wood, the bail, then a straight lift cable.
      return Math.max(0, v - (bowl + (14 - bowl) * bevel((v - 28) / 20))) / cos;
    }
    case "gauge": {
      const plinth = Math.abs(u - 30) * 0.49;
      const shoulder = bevel((v - 17) / 16);
      return rim(v, plinth * (1 - shoulder) + shoulder * (10 + 12 * arch(x / 15)), 190, 0.38);
    }
    case "canoe":
    case "crossing":
    case "raft": {
      // The bow rises to the right. The craft sit low in the water;
      // the lid of each crate sits above the deck, never below the keel.
      const raft = name === "raft";
      const keel = raft
        ? 0.51 * Math.abs(u - 36)
        : name === "canoe"
          ? 0.0069 * (u - 14) ** 2
          : 0.0046 * (u - 30) ** 2;
      const angle = v - keel;
      const hull = rim(v, keel, raft ? 9 : 21, 0.148);
      const cargo = bevel((angle - 24) / 13) * bevel((u - 9) / 16) * bevel((w - u - 6) / 15);
      return hull + cargo * (raft ? 18 : 22);
    }
    case "archive_board": {
      const recede = ((u - 20) * 24) / 51;
      const awning = bevel((v - recede - 62) / 9);
      return rim(v, recede - 11 * awning, 110, 0.08);
    }
    case "wiki_lectern": {
      const foot = 0.42 * Math.abs(u - 23);
      const page = bevel((v - 31) / 9);
      return rim(v, foot * (1 - page) + page * (5 + 0.43 * u), 65, 0.16);
    }
    case "param_valve": {
      const foot = Math.abs(x) * 0.47;
      const stem = bevel((v - 9) / 11);
      return rim(v, foot * (1 - stem) + stem * (7 + 5 * arch(x / 9)), 93, 0.2);
    }
    default: {
      // The keeper's lantern and ferryman's cargo light use this same
      // profile. Only the white speech bubbles are camera-facing.
      return shoulderHeight((2 * x) / w, v);
    }
  }
}

// Local position of an authored attachment (lamp, pivot or chain).
export function attachment(name: Craft, col: number, row: number, scale = 1) {
  const y = surfaceHeight(name, col, row);
  return {
    x: ((col - workshops.frames[name].rect[2] / 2) * scale) / density,
    y: (y * scale) / density,
    z: ((y * cos - row) * scale) / (sin * density),
  };
}

// The two hanging lines already occupy the top row of the original
// bucket. Only the variable length above that row needs to be modelled.
const hookScale = 0.967;
const [, , hookWidth, hookHeight] = workshops.frames.bucket.rect;
const tip = attachment("bucket", hookWidth / 2, hookHeight, hookScale);
export const hoist = {
  scale: hookScale,
  tip,
  topZ: 0.128,
  rail: tip.y + 0.432 + 0.445 + 0.136,
  at(u: number) {
    return { x: -0.798 + 1.596 * u, lift: 0.432 + 0.445 * Math.sin(Math.PI * u) };
  },
};

export type BellPart = "firstBell" | "secondBell";
export const hangers = { firstBell: [24.5, 125], secondBell: [87, 105] } as const;

// Cut along the two narrow necks and through the transparent gaps
// between each skirt and the gear train. Coordinates are texel edges.
// Each triangle belongs to exactly one rigid part, including in shadow.
// At rows 58..84 the right bell touches the gear and the top course
// of the base. Follow the actual left contour of its lip and clapper.
const lip = [
  71, 71, 71, 70, 69, 68, 68, 68, 67, 66, 67, 67, 67, 67, 67, 68, 68, 70, 70, 71, 72, 76, 79, 82, 83, 84, 86,
];
export function chime(col: number, top: number): BellPart | undefined {
  if (top >= 20 && top < 64 && col < (top < 30 ? 40 : top < 56 ? 46 : 42)) return "firstBell";
  if (top >= 40 && top < 58 + lip.length && col >= (top < 58 ? 72 : lip[top - 58]!)) return "secondBell";
}

// The second tool is the small copper press alongside the 4 x 4 die.
// Scanline edges, left inclusive and right exclusive, in the 139 x 165
// master. Keep the piston cap, wooden uprights and lower anvil fixed.
const firstRow = 70;
const platen = [
  [56, 69],
  [54, 69],
  [52, 71],
  [50, 73],
  [48, 75],
  [46, 77],
  [44, 79],
  [42, 81],
  [40, 83],
  [38, 86],
  [36, 86],
  [34, 86],
  [32, 86],
  [32, 86],
  [32, 86],
  [32, 86],
  [32, 86],
  [32, 86],
  [32, 86],
  [32, 86],
  [32, 86],
  [32, 86],
  [33, 86],
  [35, 86],
  [37, 86],
  [39, 86],
  [41, 85],
  [43, 84],
  [45, 82],
  [47, 80],
  [49, 78],
  [51, 76],
  [53, 74],
  [55, 72],
  [57, 70],
  [59, 68],
  [61, 66],
];
export type MovingPart = BellPart | "ram";
export function movingPart(name: Craft, col: number, top: number): MovingPart | undefined {
  if (name === "bells") return chime(col, top);
  if (name === "press") {
    const run = platen[top - firstRow];
    if (run && run[0]! <= col && col < run[1]!) return "ram";
  }
}

export const hammer = { x: -0.703, y: 0.124, z: 0.703, scale: 1.021, anvil: 44, stroke: 22 };
export const hammerPitch = hammer.scale / density;
export const ramStroke = (strike: number) => (hammer.stroke * hammerPitch * strike) / cos;
// Extrude a cross-section from the original post and piston. The ram
// uncovers them on the downstroke. Keep their grain vertical all the
// way to the join, including in the overhead renderer.
export const backings = [
  { name: "timber", col: 31, top: 72, bottom: 100, width: 16, z: -0.606, row: 71 },
  { name: "rod", col: 56, top: 69, bottom: 92, width: 13, z: -0.542, row: 72 },
] as const;
type Backing = (typeof backings)[number];
export type Part = MovingPart | Backing["name"];
function extension({ name, col, top, bottom, width, z, row }: Backing) {
  const [left, first, w, h] = workshops.frames.press.rect;
  const positions = [],
    uv = [],
    indices = [];
  for (let i = 0; i <= width; i++) {
    const depth = z / hammer.scale - (i / width - 0.5) ** 2 * (name === "rod" ? 0.15 : 0.06);
    for (const t of [bottom, top]) {
      positions.push((col + i - w / 2) / density, ((h - t) / density + depth * sin) / cos, depth);
      uv.push((left + col + i) / workshops.width, 1 - (first + row + 0.5) / workshops.height);
    }
    const a = i * 2;
    if (i < width) indices.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
  }
  const mesh = new BufferGeometry();
  mesh.name = name;
  mesh.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  mesh.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  return mesh;
}
function ramHeight(u: number, v: number) {
  // Lower and upper diamond faces meet along the bevelled front rim.
  const front = 58 + Math.abs(u - 63) * 0.476;
  const above = Math.max(0, v - front);
  const stem = Math.max(0, v - 83) * bevel(1 - Math.max(0, Math.abs(u - 62) - 6) / 5);
  return hammer.anvil + (hammer.stroke + Math.min(9, above) + stem) / cos + 0.117 * Math.max(0, above - 9);
}

function ticks(extent: number, step: number, seams?: number[]) {
  if (!seams)
    return Array.from({ length: Math.ceil(extent / step) + 1 }, (_, i) => Math.min(extent, step * i));
  const nodes = new Set(seams);
  for (let n = 0; n < extent; n += step) nodes.add(n);
  return [...nodes.add(extent)].sort((a, b) => a - b);
}

export function workshopMesh(name: Craft, mode: "default" | "left" | "icon" | Part = "default") {
  if (mode === "timber" || mode === "rod") return extension(mode === "timber" ? backings[0] : backings[1]);
  const mirror = mode === "left",
    icon = mode === "icon";
  const part = mode === "firstBell" || mode === "secondBell" || mode === "ram" ? mode : undefined;
  const [left, top, w, h] = workshops.frames[name].rect;
  // Repeated signs share their geometry. Preserve the finer curves and
  // narrow rims of the individual optical and hydraulic instruments.
  const step = icon
    ? Math.max(w, h)
    : name === "pipes" || name === "bells"
      ? 3
      : name === "lighthouse" || name === "outage"
        ? 4
        : 6;
  const cols = ticks(
    w,
    step,
    name === "press" ? platen.flat() : name === "bells" ? [40, 46, 42, 72, ...lip] : undefined,
  );
  const rows = ticks(
    h,
    step,
    name === "press"
      ? Array.from({ length: platen.length + 1 }, (_, i) => h - firstRow - i)
      : name === "bells"
        ? [20, 30, 40, 56, ...Array.from({ length: lip.length + 1 }, (_, i) => 58 + i)].map((n) => h - n)
        : undefined,
  );
  const nx = cols.length - 1,
    ny = rows.length - 1;
  const stride = nx + 1;
  const positions = new Float32Array(stride * (ny + 1) * 3);
  const uv = new Float32Array(stride * (ny + 1) * 2);
  const indices = [];
  for (let j = 0; j <= ny; j++) {
    const v = rows[j]!;
    for (let i = 0; i <= nx; i++) {
      const u = cols[i]!,
        col = mirror ? w - u : u;
      const a = j * stride + i;
      const y = icon ? v * cos : part === "ram" ? ramHeight(col, v) : surfaceHeight(name, col, v);
      positions[3 * a] = (u - w / 2) / density;
      positions[3 * a + 1] = y / density;
      positions[3 * a + 2] = (y * cos - v) / (density * sin);
      uv[2 * a] = (left + col) / workshops.width;
      uv[2 * a + 1] = 1 - (top + h - v) / workshops.height;
      if (i < nx && j < ny && movingPart(name, u, h - v - 1) === part)
        indices.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride);
    }
  }
  const mesh = new BufferGeometry();
  mesh.name = part ?? name;
  mesh.setAttribute("position", new BufferAttribute(positions, 3));
  mesh.setAttribute("uv", new BufferAttribute(uv, 2));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  return mesh;
}
