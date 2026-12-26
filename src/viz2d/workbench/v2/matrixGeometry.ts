/** One row and one column of the small, eight-way teaching projection.
 * They are independent of the selected model's real tensor dimensions. */
const input = [
  [2, 1],
  [1, 3],
  [4, 0],
  [1, 2],
  [2, 2],
  [0, 1],
  [1, 1],
  [3, 0],
] as const;
const weights = [
  [3, 1],
  [2, 1],
  [1, 2],
  [1, 1],
  [1, 0],
  [3, 2],
  [2, 1],
  [2, 1],
] as const;
export function matrixGeometry() {
  const columns = input.map((x, i) => {
    const w = weights[i]!;
    const products = [x[0] * w[0], x[1] * w[1]] as const;
    return { x, w, products, partial: products[0] + products[1], channel: i * 2 };
  });
  const sum = columns.reduce((s, c) => s + c.partial, 0);
  return { columns, sum };
}
