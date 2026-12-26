import { describe, expect, it } from "vitest";
import { capacityLedger, capacityVolumes, GIB } from "./workbenchCapacity";

const GiB = (n: number) => n * GIB;
const sample = {
  hbm: GiB(64),
  budget: GiB(57.6),
  weight: GiB(54.2),
  runtime: GiB(3.4),
  kv: 0,
  minimumKv: GiB(12.8),
  availableBlocks: 0,
  requiredBlocks: 1066,
  bytesPerBlock: 12582912,
};
describe("per-Die capacity ledger", () => {
  it("keeps budget, physical overflow and integer block shortfall separate", () => {
    const c = capacityLedger(sample);
    expect(c.demand / GIB).toBeCloseTo(70.4);
    expect(c.budgetGap / GIB).toBeCloseTo(12.8);
    expect(c.physicalOverflow / GIB).toBeCloseTo(6.4);
    expect(c.missingBlockBytes).toBe(1066 * sample.bytesPerBlock);
    expect(c.missingBlockBytes).not.toBe(c.budgetGap);
  });
  it("does not draw a cage when only the reservation is breached", () => {
    const c = capacityLedger({ ...sample, minimumKv: GiB(2) });
    expect(c.physicalOverflow).toBe(0);
    expect(c.budgetGap / GIB).toBeCloseTo(2);
  });
  it("leaves 10% unfilled and clips at the physical case", () => {
    const normal = capacityLedger({
      ...sample,
      weight: GiB(47.54),
      runtime: GiB(1.6),
      kv: GiB(8.46),
      minimumKv: 1,
    });
    const [w, r, k] = capacityVolumes(normal);
    expect(w!.height).toBeCloseTo(47.54 / 64);
    expect(r!.bottom).toBe(w!.height);
    expect(k!.bottom + k!.height).toBeCloseTo(0.9);
    const clipped = capacityVolumes(capacityLedger({ ...sample, weight: GiB(69) }));
    expect(clipped.map((v) => v.height)).toEqual([1, 0, 0]);
  });
});
