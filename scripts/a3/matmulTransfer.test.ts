import { expect, it } from "vitest";
import { kernelSources, smallMatrices } from "../../src/sim/pareto/a3/kernels";
import { nearbyWidths, smallInt8Proxy, widthBank } from "../../src/sim/pareto/a3/smallMatmul";
import { kpoolHoldout, matrixTransfer } from "./matmulTransfer";

it("does not use a target width at any M, rejects dispersed support and never pools two releases", () => {
  const fake = (source: number, k: number, us: number) => ({ source, k, n: 128, rows: 1, us });
  const input = [fake(0, 3968, 9), fake(0, 3584, 8), fake(0, 4096, 40), fake(7, 4608, 10)];
  const probe = (samples: typeof input) => nearbyWidths(widthBank("mm16", samples), 4096, 128);
  expect(probe(input)).toBeUndefined();
  expect(probe([...input, fake(0, 4608, 45)])).toBeUndefined();
  const three = [...input, fake(0, 4608, 10)];
  const v = probe(three)!;
  expect(v.donors.map((x) => x.k)).toEqual([3968, 4608, 3584]);
  expect(probe(three.reverse())).toEqual(v);
  expect(probe([...three, { ...fake(0, 4096, 500), rows: 3 }])).toEqual(v);
  expect(nearbyWidths(widthBank("mm16", three), 8192, 128)).toBeUndefined();
  expect(smallInt8Proxy(4096, 4608, 17)).toBeUndefined();
  expect(smallInt8Proxy(4096, 4608, 0)).toBeUndefined();
});
it("holds out new K,N widths, including missing coverage in the denominator and testing earlier releases only", () => {
  const batch = smallMatrices("mm8");
  const a = matrixTransfer("mm8", "all", batch);
  expect(a.baseline.n).toBe(469);
  expect(a.candidate.n).toBe(a.baseline.n);
  expect(a.candidate.mean).toBeLessThan(a.baseline.mean);
  expect(a.rows.every((r) => r.dimensions.every(([k, n]) => k !== r.k || n !== r.n))).toBe(true);
  expect(a.rows.filter((r) => r.proxy === null).every((r) => r.estimate === r.base)).toBe(true);
  const later = matrixTransfer("mm8", "vllm0.27.1", batch);
  expect(later.rows).toHaveLength(26);
  expect(later.rows.every((r) => r.proxy === null || kernelSources[r.proxy]!.version !== "vllm0.27.1")).toBe(
    true,
  );
  const withChanges = matrixTransfer(
    "mm8",
    "vllm0.27.1",
    batch.map((p) => (kernelSources[p.source]!.version === "vllm0.27.1" ? { ...p, us: p.us * 10 } : p)),
  );
  expect(withChanges.rows.map((x) => x.estimate)).toEqual(later.rows.map((x) => x.estimate));
  expect(withChanges.candidate.mean).not.toBe(later.candidate.mean);
});
it("rechecks a separate MTP shape without inserting observed timings into the kernel bank", () => {
  const r = kpoolHoldout();
  expect(r.prior.observedMatmulDeltaUs).toBeCloseTo(-163.35, 6);
  expect(r.split.estimated).toBeCloseTo(7.59, 6);
  expect(r.fused.estimated).toBeCloseTo(5.28, 6);
  expect(r.delta).toBeCloseTo(-108.9, 6);
  expect(r.errorPercent).toBeCloseTo(-33.333, 3);
});
