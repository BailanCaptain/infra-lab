import { type Bounds, fixtures } from "../../src/sim/town/fixtures";
import { markers } from "../../src/sim/town/markers";
import {
  beachEdge,
  conduitDistance,
  inner,
  obstructions,
  pavingDistance,
  plotAt,
  sandEdge,
} from "../../src/sim/town/park";
import { beds, onTrail } from "../../src/sim/town/trails";
import { dinghies, onWharf } from "../../src/sim/town/wharf";
import {
  at,
  bridgeFootprint,
  COLS,
  deck,
  east,
  index,
  ROWS,
  south,
  steppingStones,
  TILE,
  treadAt,
  wet,
  wheel,
} from "../../src/sim/town/world";
import { comb } from "../../src/viz2d/town/mechanisms";

// Count grass-set stepping stones as separate slabs and raised bridges as structures.
// Site coverage is sampled from the same metre plan as navigation, without a screenshot.
export function coverage() {
  const natural = new Uint8Array(COLS * ROWS),
    paving = natural.slice();
  const slabs = steppingStones();
  const mirrorPlot = plotAt(5)!;
  const startLockPlot = plotAt(13)!;
  const relayPlot = plotAt(30)!;
  const ferryPlot = plotAt(35)!;

  const built = (x: number, z: number) => {
    if (
      onWharf(x, z) ||
      (z > 32 &&
        dinghies.some(
          (d) => Math.abs(x - d.x) < 1.56 * d.scale && Math.abs(z - d.z) < (d.yaw > 0.2 ? 1.4 : 0.61),
        ))
    )
      return true;
    if (obstructions.some(([a, b, r, d]) => x >= a && x <= r && z >= b && z <= d)) return true;
    if (!inner(x, z) && sandEdge(x, z) < 0.093) return true;
    const relay = Math.hypot(x - relayPlot.x, z - relayPlot.z);
    return (
      (Math.abs(x - mirrorPlot.x) < 2.31 && Math.abs(z - mirrorPlot.z) < 1.98) ||
      (Math.abs(x - startLockPlot.x) < 1.22 && Math.abs(z - startLockPlot.z) < 2.26) ||
      relay < 0.75 ||
      Math.abs(relay - 1.43) < 0.09 ||
      Math.abs(relay - 2.81) < 0.16 ||
      (Math.abs(relay - 2.21) < 0.51 &&
        Math.min(Math.abs(x - relayPlot.x), Math.abs(z - relayPlot.z)) < 0.68) ||
      (Math.abs(x - ferryPlot.x) < 0.92 && Math.abs(z - ferryPlot.z) < 0.51)
    );
  };
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      const p = at(x, y),
        a = east(p),
        b = south(p),
        i = index(x, y);
      if (
        (b >= -5.18 &&
          b <= -0.38 &&
          Math.abs(a + 17.8) < 1.89 &&
          Math.abs(a + 17.8 - Math.round((a + 17.8) / 1.59) * 1.59) < 0.17) ||
        (Math.abs(a - wheel.x) < 0.71 && Math.abs(b - wheel.z) < wheel.r) ||
        (Math.abs(a - comb.x) < comb.width * 0.5 + 0.114 && Math.abs(b - comb.z) < 0.099) ||
        Math.hypot(a + 18.23, b - 6.99) < 0.72 ||
        (a > 14.23 && a < 19.43 && b > 11.95 && b < 12.95)
      )
        continue;
      if (built(a, b) || bridgeFootprint(a, b) || treadAt(a, b)) continue;
      if (deck(a, b)) {
        const inside = ([x, z, u, v]: Bounds) => a >= x && a < u && b >= z && b < v;
        if (beds.some(inside) && !fixtures.some(inside)) natural[i] = TILE * TILE;
        continue;
      }
      if (wet(a, b)) {
        natural[i] = TILE * TILE;
        continue;
      }
      const slab = slabs.find((s) => Math.abs(a - s.x) < s.w * 0.5 && Math.abs(b - s.z) < s.d * 0.5);
      if (slab) {
        const w = Math.min(0.2, slab.w * 0.5 + 0.1 - Math.abs(a - slab.x));
        const h = Math.min(0.2, slab.d * 0.5 + 0.1 - Math.abs(b - slab.z));
        paving[i] = Math.round(w * h * 2500);
        natural[i] = TILE * TILE - paving[i]!;
      } else natural[i] = TILE * TILE;
      if (
        onTrail(a, b) ||
        pavingDistance(a, b) < 0.12 ||
        conduitDistance(a, b) < 0 ||
        (!inner(a, b) && beachEdge(a, b) < 0.08)
      )
        natural[i] = 0;
    }
  // Only visible physical dossier boards (A1, A2) occupy ground area; 161 M/V entries are archived inside G1..G8.
  for (const {
    kind,
    bounds: [l, t, r, b],
  } of markers) {
    if (kind !== "archive_board") continue;
    for (let i = Math.floor(COLS / 2 + l * 5); i <= Math.floor(COLS / 2 + r * 5); i++)
      for (let j = Math.floor(ROWS / 2 + t * 5); j <= Math.floor(ROWS / 2 + b * 5); j++)
        natural[index(i, j)] = 0;
  }
  return { natural, paving };
}
export function survey(map = coverage(), width = 129, height = 87, minShare = 0.48) {
  if (map.natural.length !== COLS * ROWS || map.paving.length !== COLS * ROWS)
    throw Error("几何覆盖审计尺寸不匹配");
  if (width > COLS || height > ROWS) throw Error("窗口超出地图");
  let minimum = 1,
    windows = 0,
    widest = 0,
    tallest = 0;
  const columns = new Uint16Array(COLS),
    integral = new Uint32Array((COLS + 1) * (ROWS + 1));
  const sum = (x: number, y: number) => integral[(COLS + 1) * y + x]!;
  for (let y = 0; y < ROWS; y++) {
    let run = 0;
    for (let x = 0; x < COLS; x++) {
      const i = index(x, y),
        stone = map.paving[i]! >= TILE * TILE * 0.8;
      columns[x] = stone ? columns[x]! + 1 : 0;
      run = stone ? run + 1 : 0;
      widest = Math.max(widest, run);
      tallest = Math.max(tallest, columns[x]!);
      integral[(y + 1) * (COLS + 1) + x + 1] =
        sum(x + 1, y) + sum(x, y + 1) - sum(x, y) + Number(map.natural[i]! >= (TILE * TILE) / 2);
    }
  }
  for (let y = 0; y <= ROWS - height; y++)
    for (let x = 0; x <= COLS - width; x++) {
      const share =
        (sum(x + width, y + height) - sum(x, y + height) - sum(x + width, y) + sum(x, y)) / (width * height);
      minimum = Math.min(minimum, share);
      windows++;
      if (share < minShare)
        throw Error(
          `窗口 (${x},${y}) 绿植活水 ${(share * 100).toFixed(2)}% < ${(minShare * 100).toFixed(0)}%`,
        );
    }
  if (widest > 5 || tallest > 5) throw Error(`硬石连续跨度 ${widest}×${tallest} > 5×5`);
  return { windows, minimum, widest, tallest };
}
if (process.argv[1]?.endsWith("audit.ts")) {
  const map = coverage();
  const total = survey(map, COLS, ROWS, 0.8).minimum;
  if (total < 0.8) throw Error("全图绿植活水低于 80%");
  console.log({
    total,
    focus: survey(map, 83, 56, 0.35),
    stroll: survey(map, 129, 87, 0.44),
    neighborhood: survey(map, 158, 107, 0.48),
    pan: survey(map, 250, 169, 0.48),
    overview: survey(map, 610, 414, 0.48),
  });
}
