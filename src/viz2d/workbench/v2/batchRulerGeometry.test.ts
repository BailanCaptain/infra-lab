import { expect, it } from "vitest";
import {
  batchRulerGeometry,
  STEP_TRACK_HEIGHT,
  stepRulerGeometry,
  TOKEN_TRACK_HEIGHT,
} from "./batchRulerGeometry";

it("retains narrow decode shares and free budget without inflation", () => {
  expect(TOKEN_TRACK_HEIGHT).toBe(12);
  const full = batchRulerGeometry(4096, 15, 4081);
  expect(full.split).toBe(15 / 4096);
  expect(full.prefill).toBe(4081 / 4096);
  expect(full.used).toBe(1);
  expect(batchRulerGeometry(8192, 1, 4095).free).toBe(0.5);
  expect(() => batchRulerGeometry(4096, 2, 4095)).toThrow(RangeError);
});
it("keeps both step tracks on one domain and measures extensions only", () => {
  expect(STEP_TRACK_HEIGHT).toBe(10);
  const ref = stepRulerGeometry(24, 89.2);
  expect(ref.domain).toBe(100);
  expect(ref.previous).toBe(0.24);
  expect(ref.extra).toBeCloseTo(0.652);
  expect(stepRulerGeometry(43.5, 1101).domain).toBe(1200);
  expect(stepRulerGeometry(128, 18).extra).toBe(0);
  expect(stepRulerGeometry(null, 21).delta).toBeNull();
});
