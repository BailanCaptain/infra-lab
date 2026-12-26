import { expect, it } from "vitest";
import { matrixGeometry } from "./matrixGeometry";

it("八个局部积精确还原未分片的 16 通道点积", () => {
  const { sum, columns } = matrixGeometry();
  expect(columns.map((c) => c.partial)).toEqual([7, 5, 4, 3, 2, 2, 3, 6]);
  const x = columns.flatMap((c) => c.x),
    w = columns.flatMap((c) => c.w);
  expect(sum).toBe(x.reduce<number>((s, v, i) => s + v * w[i]!, 0));
  expect(sum).toBe(32);
});
