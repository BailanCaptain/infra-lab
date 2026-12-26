import { expect, it } from "vitest";
import { DISTRIBUTION_HEIGHT, distributionGeometry } from "./distributionGeometry";

it("8px 累积比例尺共边，无样本不填色", () => {
  expect(DISTRIBUTION_HEIGHT).toBe(8);
  const [a, b, c] = distributionGeometry(22, 6, 4);
  expect(a!.width).toBe(22 / 32);
  expect(b!.start + b!.width).toBe(c!.start);
  expect(c!.start + c!.width).toBe(1);
  expect(distributionGeometry(0, 0, 0).every((x) => !x.width)).toBe(true);
  expect(() => distributionGeometry(1, 0, -1)).toThrow();
});
