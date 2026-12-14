import { type ProxyHit, smallMatrices } from "./kernels";
import { linearFallbackUs } from "./roofline";

type Kind = "mm16" | "mm8";
type Sample = ReturnType<typeof smallMatrices>[number];
type Width = {
  k: number;
  n: number;
  factor: number;
  first: number;
  last: number;
};
function median(values: number[]) {
  values.sort((a, b) => a - b);
  const i = values.length >> 1;
  return values.length % 2 ? values[i]! : (values[i - 1]! + values[i]!) / 2;
}
/** One vote per width, within one table. A dense M-axis cannot outvote
 * sparsely sampled widths. Ratios use the same fallback as the step bill. */
export function widthBank(kind: Kind, samples: readonly Sample[]) {
  const sourceGroups = new Map<number, Map<string, Sample[]>>();
  const bytes = kind === "mm8" ? 1 : 2;
  for (const row of samples) {
    if (row.rows > 16 || row.rows < 1 || !Number.isFinite(row.us) || row.us <= 0) continue;
    const widths = sourceGroups.get(row.source) ?? new Map<string, Sample[]>();
    sourceGroups.set(row.source, widths);
    const key = row.k + "/" + row.n;
    const points = widths.get(key) ?? [];
    points.push(row);
    widths.set(key, points);
  }
  return [...sourceGroups]
    .sort(([a], [b]) => a - b)
    .map(([source, widths]) => ({
      source,
      entries: [...widths.values()].map((points): Width => {
        const { k, n } = points[0]!;
        const ms = points.map((p) => p.rows);
        return {
          k,
          n,
          first: Math.min(...ms),
          last: Math.max(...ms),
          factor: median(points.map((p) => p.us / linearFallbackUs(p.rows, k, n, bytes))),
        };
      }),
    }));
}
/** No reuse of the target K,N, even at a different M or in another
 * release. Choose by dimensions before checking agreement. No search
 * for a more convenient triplet in the same table after disagreement. */
export function nearbyWidths(bank: ReturnType<typeof widthBank>, k: number, n: number) {
  if (!Number.isSafeInteger(k) || !Number.isSafeInteger(n) || k <= 0 || n <= 0) return;
  for (const { source, entries } of bank) {
    const candidates: { point: Width; distance: number }[] = [];
    for (const point of entries) {
      if (k === point.k && n === point.n) continue;
      const x = Math.abs(Math.log2(point.k / k)),
        y = Math.abs(Math.log2(point.n / n));
      if (x <= 0.5 && y <= 0.5) candidates.push({ point, distance: x + y });
    }
    if (candidates.length < 3) continue;
    candidates.sort((a, b) => a.distance - b.distance || a.point.k - b.point.k || a.point.n - b.point.n);
    const donors = candidates.slice(0, 3).map((c) => c.point);
    const values = donors.map((d) => d.factor);
    const spread = Math.max(...values) / Math.min(...values);
    if (spread > 1.5) continue;
    return { source, factor: median(values), spread, donors };
  }
}
let nz: ReturnType<typeof widthBank> | undefined;
const cached = new Map<string, ReturnType<typeof nearbyWidths>>();
/** W8A8 dynamic QuantBatchMatmulV3 with FRACTAL_NZ weights. A proxy
 * only. Never treat nearby shapes as direct hits or as a time bound. */
export function smallInt8Proxy(k: number, n: number, rows: number): ProxyHit | undefined {
  if (!Number.isSafeInteger(rows) || rows < 1 || rows > 16) return;
  nz ??= widthBank("mm8", smallMatrices("mm8"));
  const key = k + "/" + n;
  if (!cached.has(key)) {
    if (cached.size >= 1024) cached.clear();
    cached.set(key, nearbyWidths(nz, k, n));
  }
  const hit = cached.get(key);
  if (!hit) return;
  const { donors, source, factor } = hit;
  const dims = donors.map((x) => x.k + "×" + x.n).join("、");
  return {
    source,
    us: linearFallbackUs(rows, k, n, 1) * factor,
    lower: Math.min(...donors.map((p) => p.first)),
    upper: Math.max(...donors.map((p) => p.last)),
    reason: "小批次 INT8 NZ，按 QuantBatchMatmulV3 同表 " + dims + " 的实测与解析耗时比值中位数折算。",
  };
}
