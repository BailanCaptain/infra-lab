export const fmt = (n: number, digits = 2) =>
  n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
export const floorRate = (n: number) => fmt(Math.ceil(n * 100 - Number.EPSILON * n * 200) / 100);
export const compactNumber = (n: number, decimals = 2) =>
  n.toLocaleString("en-US", { maximumFractionDigits: decimals });
export function duration(ms: number | null | undefined) {
  if (ms == null) return "—";
  if (ms >= 1000) return compactNumber(ms / 1000, 3) + " s";
  return compactNumber(ms, ms < 1 ? 3 : 2) + " ms";
}
