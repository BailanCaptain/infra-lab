// Integer [left, top, width, height] in the master (source) and WebP (rect).
export type Rect = readonly [number, number, number, number];
export const TEXELS_PER_METRE = 38;
export const CHAR_TEXELS_PER_METRE = 2 * TEXELS_PER_METRE;

// Each 512² quadrant has 128² painted cells. Reserve one wrapping texel per side.
function tile(column: number, row: number) {
  const source: Rect = [512 * column, 512 * row, 512, 512];
  const rect: Rect = [130 * column + 1, 130 * row + 1, 128, 128];
  return { source, rect, wrap: true };
}
export const surfaces = {
  width: 260,
  height: 260,
  frames: { cedar: tile(0, 0), stone: tile(1, 0), meadow: tile(0, 1), pebble: tile(1, 1) },
};
export const tech = {
  width: 260,
  height: 260,
  frames: {
    brassPlate: tile(0, 0),
    harborSlate: tile(1, 0),
    copperTile: tile(0, 1),
    glassLattice: tile(1, 1),
  },
};
export const ground = {
  width: 260,
  height: 260,
  frames: { cliffRock: tile(0, 0), warmSandTrail: tile(1, 0), flagstone: tile(0, 1), forestMoss: tile(1, 1) },
};

// Keyed sheets keep the native pixel grid. The space between measured silhouettes
// accommodates independent guards, including the three petals and isolated blades.
function sprite(source: Rect, wrap = false) {
  return { source, rect: source, wrap };
}
export const foliage = {
  width: 1024,
  height: 1024,
  frames: {
    oak: sprite([15, 124, 319, 279]),
    lime: sprite([354, 124, 318, 272]),
    cherry: sprite([690, 123, 321, 279]),
    fern: sprite([20, 546, 220, 193]),
    bush: sprite([294, 564, 180, 158]),
    flower: sprite([538, 557, 203, 168]),
    bark: sprite([820, 512, 152, 256], true),
    lily: sprite([59, 852, 137, 95]),
    grass: sprite([314, 834, 138, 118]),
    petal: sprite([593, 856, 89, 86]),
    moss: sprite([832, 848, 129, 100]),
  },
};

// Character art is registered to a grid twice as fine as the floor. Each
// half-step rises two rows at the knee; the last opaque row remains planted.
export type Master =
  | "companions"
  | "companions-stage1"
  | "walkers"
  | "artisans-acts"
  | "contraptions-north"
  | "contraptions-east-south";
function portrait(source: Rect, h: number, master: Master = "companions", anchor = source[2] / 2, rise = 0) {
  const span = Math.max(anchor, source[2] - anchor);
  // A centred, even crop leaves room for the full opposing arm swing.
  const w =
    master === "walkers" ? 2 * Math.ceil((span * h) / source[3]) : Math.round((2 * span * h) / source[3]);
  const rect: Rect = [0, 0, w, h + rise];
  return {
    source,
    rect,
    master,
    anchor,
    rise,
    wrap: false,
    width: w / CHAR_TEXELS_PER_METRE,
    height: (h + rise) / CHAR_TEXELS_PER_METRE,
  };
}
function cel(source: Rect, head: number, rows: number, passing = false, minimumWidth = 0) {
  const frame = portrait(source, rows, "walkers", head, passing ? 2 : 0);
  if (frame.rect[2] < minimumWidth) {
    frame.rect = [0, 0, minimumWidth, frame.rect[3]];
    frame.width = minimumWidth / CHAR_TEXELS_PER_METRE;
  }
  return frame;
}
function pack<T extends Record<string, ReturnType<typeof portrait>>>(frames: T) {
  const width = 512;
  let x = 0,
    y = 0,
    row = 0;
  for (const frame of Object.values(frames).sort((a, b) => b.rect[3] - a.rect[3])) {
    const [, , w, h] = frame.rect;
    if (x + w + 2 > width) {
      x = 0;
      y += row;
      row = 0;
    }
    frame.rect = [x + 1, y + 1, w, h];
    x += w + 2;
    row = Math.max(row, h + 2);
  }
  return { width, height: y + row, frames };
}
export const companions = pack({
  down_idle: cel([133, 13, 75, 154], 38, 102),
  down_L: cel([295, 13, 85, 153], 46.5, 102),
  down_passL: cel([474, 13, 76, 153], 38, 102, true),
  down_R: cel([644, 13, 85, 154], 39, 102),
  down_passR: cel([816, 13, 75, 153], 37, 102, true),
  side_idle: cel([131, 184, 75, 152], 41, 102),
  sideA: cel([302, 184, 80, 152], 40, 102),
  sidePassA: cel([473, 185, 75, 151], 40.5, 102, true),
  sideB: cel([642, 184, 82, 151], 42, 102, false, 66),
  sidePassB: cel([814, 184, 74, 152], 40, 102, true),
  back_idle: cel([133, 355, 75, 151], 38, 102),
  up_L: cel([295, 355, 84, 151], 46.5, 102),
  up_passL: cel([474, 355, 75, 151], 38.5, 102, true),
  up_R: cel([645, 355, 84, 151], 38, 102),
  up_passR: cel([816, 355, 75, 151], 37, 102, true),
  scholar_down_idle: cel([134, 526, 73, 153], 36.5, 94),
  scholar_downA: cel([299, 526, 79, 153], 43, 94),
  scholar_downPassA: cel([476, 526, 74, 153], 36, 94, true),
  scholar_downB: cel([646, 526, 79, 153], 36.5, 94),
  scholar_downPassB: cel([816, 526, 73, 152], 37, 94, true),
  scholar_side_idle: cel([135, 698, 67, 151], 33.5, 94),
  scholar_sideA: cel([303, 698, 79, 150], 36.5, 94),
  scholar_sidePassA: cel([477, 698, 67, 151], 33.5, 94, true),
  scholar_sideB: cel([642, 698, 82, 150], 39.5, 94),
  scholar_sidePassB: cel([818, 698, 67, 151], 33.5, 94, true),
  scholar_up_idle: cel([134, 868, 73, 151], 36.5, 94),
  scholar_upA: cel([298, 868, 79, 152], 43.5, 94),
  scholar_upPassA: cel([476, 868, 72, 151], 36, 94, true),
  scholar_upB: cel([647, 868, 80, 151], 35.5, 94),
  scholar_upPassB: cel([818, 868, 72, 151], 35, 94, true),
  lockkeeper: portrait([827, 314, 145, 239], 104),
  operator: portrait([35, 422, 165, 324], 104, "companions-stage1"),
  researcher: portrait([268, 570, 99, 245], 102),
  patcher: portrait([438, 569, 143, 246], 102),
  scholar_notes: portrait([658, 580, 112, 234], 100),
  gramophone: portrait([827, 623, 153, 192], 78),
  bolt: portrait([29, 856, 73, 82], 42),
  bulb: portrait([122, 852, 70, 84], 44),
  cat: portrait([222, 860, 162, 98], 42),
  wings: portrait([428, 825, 173, 130], 50),
  raised: portrait([637, 825, 170, 131], 50),
  music: portrait([836, 856, 69, 82], 42),
  gear: portrait([926, 856, 70, 82], 42),
});
const artisan = (rect: Rect, h = 103) => portrait(rect, h, "artisans-acts");
const north = (rect: Rect, h: number) => portrait(rect, h, "contraptions-north");
const coast = (rect: Rect, h: number) => portrait(rect, h, "contraptions-east-south");
// Connected foreground at the JPEG half-matte, including the two detached
// smoke flecks. Match the two tower bodies, not the variable height of smoke.
export const workshops = pack({
  carver: artisan([52, 100, 197, 307]),
  optician: artisan([282, 104, 214, 303]),
  sampler: artisan([526, 101, 189, 306]),
  timekeeper: artisan([764, 102, 187, 305]),
  forgesmith: artisan([38, 467, 204, 307]),
  ferryman: artisan([295, 466, 201, 308]),
  harbormaster: artisan([537, 466, 189, 308]),
  watchkeeper: artisan([761, 466, 205, 308]),
  probe: artisan([77, 836, 117, 120], 42),
  scale: artisan([228, 836, 117, 120], 42),
  game: artisan([378, 836, 118, 120], 42),
  ferry: artisan([528, 836, 118, 120], 42),
  alert: artisan([679, 836, 117, 120], 42),
  book: artisan([829, 836, 118, 120], 42),
  typeBlocks: north([60, 102, 223, 164], 82),
  prism: north([388, 59, 239, 234], 125),
  mirror: north([753, 70, 201, 226], 136),
  splitter: north([40, 420, 261, 204], 134),
  pipes: north([392, 385, 247, 268], 150),
  thermostat: north([754, 393, 198, 247], 111),
  bells: north([74, 726, 192, 253], 145),
  raft: north([352, 764, 320, 189], 75),
  canoe: north([725, 750, 255, 201], 66),
  bucket: coast([103, 0, 134, 300], 119),
  press: coast([390, 39, 242, 288], 165),
  cooler: coast([711, 84, 283, 202], 112),
  crossing: coast([31, 420, 280, 206], 95),
  lighthouse: coast([374, 371, 140, 297], 181),
  outage: coast([594, 340, 140, 327], 199),
  gauge: coast([836, 370, 117, 299], 158),
  wiki_lectern: coast([76, 729, 198, 273], 68),
  param_valve: coast([434, 747, 156, 245], 80),
  archive_board: coast([726, 700, 249, 303], 111),
});
export type Craft = keyof typeof workshops.frames;
export type Leaves = keyof typeof foliage.frames;
export type Finish = keyof typeof surfaces.frames | keyof typeof ground.frames | keyof typeof tech.frames;
export type Emote = "bolt" | "bulb" | "music" | "gear";
export type Pose = Exclude<keyof typeof companions.frames, Emote>;

export const walkCycles = {
  maker: {
    down: ["down_idle", "down_L", "down_passL", "down_R", "down_passR"],
    side: ["side_idle", "sideA", "sidePassA", "sideB", "sidePassB"],
    up: ["back_idle", "up_L", "up_passL", "up_R", "up_passR"],
  },
  scholar: {
    down: ["scholar_down_idle", "scholar_downA", "scholar_downPassA", "scholar_downB", "scholar_downPassB"],
    side: ["scholar_side_idle", "scholar_sideA", "scholar_sidePassA", "scholar_sideB", "scholar_sidePassB"],
    up: ["scholar_up_idle", "scholar_upA", "scholar_upPassA", "scholar_upB", "scholar_upPassB"],
  },
} as const satisfies Record<string, Record<string, readonly [Pose, Pose, Pose, Pose, Pose]>>;

// Rows between the far heel and the raised, near toe on rear contact.
// The raised toe in the source image reaches below the planted heel.
export const heelRows: Partial<Record<Pose, number>> = { up_L: 4, up_R: 5, scholar_upA: 5, scholar_upB: 4 };

// Centres of the two visible palms in the packed, downsampled operator cel.
const [opX, opY] = companions.frames.operator.rect;
export const palms = [
  [opX + 6.5, opY + 43.5],
  [opX + 7.5, opY + 52.5],
] as const;
