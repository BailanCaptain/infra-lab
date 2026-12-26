export const DISTRIBUTION_HEIGHT = 8;
export function distributionGeometry(improved: number, unchanged: number, regressed: number) {
  const counts = [improved, unchanged, regressed];
  if (!counts.every((n) => Number.isSafeInteger(n) && n >= 0)) throw new RangeError("请求数须为非负整数");
  const total = improved + unchanged + regressed;
  let cursor = 0;
  return counts.map((count) => {
    const start = total ? cursor / total : 0;
    cursor += count;
    return { count, start, width: total ? cursor / total - start : 0 };
  });
}
