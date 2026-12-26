import { expect, it } from "vitest";
import { rankTimes } from "@/sim/pareto/a3/workbenchOperatorFacts";
import { barrierGeometry, barrierLabels } from "./barrierGeometry";

it("计算和空等以整数纳秒与渲染像素双重闭合", () => {
  const t = rankTimes([1, 2, 3, 4, 0, 11, 4, 1], 3.123456);
  const g = barrierGeometry(
    t.map((v) => v.computeNs),
    89.25,
  );
  for (const r of g) {
    expect(r.compute + r.wait).toBe(3123456);
    expect(r.filled + r.empty).toBeCloseTo(89.25, 10);
  }
  expect(g[5]!.wait).toBe(0);
  expect(g[4]!.filled).toBe(0);
});
it("显示精度下的两段也严格加回同步线", () => {
  for (const limit of [773313, 10666, 0, 11_923_456]) {
    const a = barrierLabels(Math.floor(limit * 0.59), limit);
    expect(Number(a.compute) + Number(a.wait)).toBeCloseTo(Number(a.limit), 10);
  }
});
