import { expect, it } from "vitest";
import { expertDispatch } from "../workbenchExpertDispatch";

it.each([
  [4096, 256, 8, 16],
  [7, 23, 3, 8],
  [1, 5, 5, 8],
  [0, 5, 1, 1],
] as const)("N=%i、E=%i、Top-%i、EP%i 整数守恒", (n, e, k, r) => {
  const d = expertDispatch(n, e, k, r, 42);
  expect(d.total).toBe(n * k);
  expect(d.bins.reduce((s, b) => s + b.count, 0)).toBe(e);
  expect(Math.max(...d.counts)).toBeLessThanOrEqual(n);
  expect(d.counts.reduce((s, v) => s + v, 0)).toBe(n * k);
  for (const b of d.bins) expect(b.from.reduce((s, v) => s + v, 0)).toBe(b.total);
  expect(d.counts).toEqual(expertDispatch(n, e, k, r, 42).counts);
});
it("换种子只改分布，拒绝大于专家数的 Top-k", () => {
  expect(expertDispatch(200, 64, 4, 8, 12).counts).not.toEqual(expertDispatch(200, 64, 4, 8, 13).counts);
  expect(() => expertDispatch(1, 4, 5, 8, 1)).toThrow();
});
