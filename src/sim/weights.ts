/**
 * 惰性权重：不存储、不下载。每个元素由 (张量 id, 行, 列) 哈希决定，任何位置随机访问都一致，
 * matmul 与画面显示读到的是同一个数。
 *
 * [A01] 教学假设：权重取均匀分布 U(−√3σ, √3σ)（方差 σ²，σ = initializer_range，HF 用 N(0, σ²) 初始化）。
 *       形状是真实模型，数值不是 checkpoint 输出，只用于观察机制。
 * 数学约定：W 的形状写作 [in, out]，y = x · W；HF 的 nn.Linear 存储为 [out, in]（转置），页面会同时标注。
 */
import { hashString, mixSeed } from "./rng";

export interface LazyWeight {
  id: string;
  /** [in, out] */
  shape: [number, number];
  dims: [string, string];
  std: number;
  seed: number;
}

export function lazyWeight(
  id: string,
  shape: [number, number],
  dims: [string, string],
  std: number,
): LazyWeight {
  return { id, shape, dims, std, seed: hashString(id) };
}

const SQRT3 = Math.sqrt(3);
const INV_2_31 = 1 / 2147483648;
const rowSeedsCache = new WeakMap<
  LazyWeight,
  { readonly seed: number; readonly rows: number; readonly cols: number; readonly seeds: Uint32Array }
>();

function mixRowSeed(seed: number, row: number, cols: number): number {
  return mixSeed(seed, row ^ Math.imul(cols, 0x9e3779b1));
}

function getRowSeeds(w: LazyWeight): Uint32Array {
  const rows = w.shape[0];
  const cols = w.shape[1];
  const seed = w.seed;
  const cached = rowSeedsCache.get(w);
  if (cached && cached.seed === seed && cached.rows === rows && cached.cols === cols) {
    return cached.seeds;
  }
  const colSalt = Math.imul(cols, 0x9e3779b1);
  const seeds = new Uint32Array(rows);
  for (let i = 0; i < rows; i++) {
    seeds[i] = mixSeed(seed, i ^ colSalt);
  }
  rowSeedsCache.set(w, { seed, rows, cols, seeds });
  return seeds;
}

/** 元素 (i, j)，i∈[0,in)，j∈[0,out) */
export function weightAt(w: LazyWeight, i: number, j: number): number {
  const cols = w.shape[1];
  const h = mixSeed(mixRowSeed(w.seed, i, cols), j);
  // 32 位 → [−1, 1) → 乘 √3σ
  return ((h * INV_2_31 - 1) * SQRT3 * w.std) as number;
}

/** 填充第 j 列（长度 in），供 matmul 逐列计算复用 */
export function weightColumn(w: LazyWeight, j: number, out: Float32Array): void {
  const rows = w.shape[0];
  const rowSeeds = getRowSeeds(w);
  const jMix = Math.imul(j + 0x9e3779b9, 0x85ebca6b);
  const k = SQRT3 * w.std;
  for (let i = 0; i < rows; i++) {
    let x = (rowSeeds[i]! ^ jMix) >>> 0;
    x ^= x >>> 16;
    x = Math.imul(x, 0x7feb352d) >>> 0;
    x ^= x >>> 15;
    x = Math.imul(x, 0x846ca68b) >>> 0;
    x ^= x >>> 16;
    const h = x >>> 0 || 0x1234567;
    out[i] = (h * INV_2_31 - 1) * k;
  }
}

/** 填充第 i 行（长度 out），供 embedding gather 使用 */
export function weightRow(w: LazyWeight, i: number, out: Float32Array): void {
  const cols = w.shape[1];
  const rowSeed = mixRowSeed(w.seed, i, cols);
  const k = SQRT3 * w.std;
  for (let j = 0; j < cols; j++) {
    const h = mixSeed(rowSeed, j);
    out[j] = (h / 2147483648 - 1) * k;
  }
}

/** 下采样缩略图：最多 maxRows×maxCols，按 stride 取样（供全幅纹理平面） */
export function weightThumb(
  w: LazyWeight,
  maxRows = 96,
  maxCols = 96,
): { rows: number; cols: number; data: Float32Array } {
  const [R, C] = w.shape;
  const rows = Math.min(R, maxRows);
  const cols = Math.min(C, maxCols);
  const data = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const i = Math.floor((r * R) / rows);
    for (let c = 0; c < cols; c++) {
      const j = Math.floor((c * C) / cols);
      data[r * cols + c] = weightAt(w, i, j);
    }
  }
  return { rows, cols, data };
}
