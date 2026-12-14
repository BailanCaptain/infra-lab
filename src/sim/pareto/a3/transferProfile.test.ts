import { expect, it } from "vitest";
import {
  checkTransferSettings,
  lookupTransfer,
  memfabricReport,
  priceTransfers,
  readTransferProfile,
  transferReferences,
} from "./transferProfile";

it("matches the published get points in binary KiB and microseconds without treating PUT as a read", () => {
  const points = transferReferences["memfabric-get"].samples;
  expect(points[0]).toEqual({ bytes: 8 * 8784 * 1024, ms: 5.019 });
  expect(points[0]!.ms).not.toBe(memfabricReport.putUs[0] / 1000);
  expect(lookupTransfer(points, 8 * 8784 * 1024)).toEqual({ ms: 5.019, exact: true });
  const between = lookupTransfer(points, 12 * 8784 * 1024);
  expect(between?.exact).toBe(false);
  expect(between?.ms).toBeCloseTo((5.019 + 9.965) / 2);
  expect(lookupTransfer(points, points[0]!.bytes - 1)).toBeUndefined();
  expect(lookupTransfer(points, points.at(-1)!.bytes + 1)).toBeUndefined();
});
it("prices each request separately and volume-weights the reported rate", () => {
  const points = readTransferProfile('\uFEFF[{"bytes":1048576,"ms":2},{"bytes":3145728,"ms":8}]');
  const priced = priceTransfers(
    points,
    [1, 2, 1, 3].map((n) => ({ payloadBytes: n * 2 ** 20 })),
  );
  expect(priced.payloadGiBps).toBeCloseTo(7 / 1024 / 0.017, 10);
  expect(priced.summary).toMatchObject({ totalMs: 17, exact: 3, interpolated: 1, id: "local" });
  expect(priced.latencies.get(2 ** 21)).toBe(5);
  expect(() => priceTransfers(points, [{ payloadBytes: 2 ** 21 }, { payloadBytes: 4 * 2 ** 20 }])).toThrow(
    /#2.*范围/,
  );
});
it("does not guess the units or combine measured total time with a second overhead", () => {
  const p = { bytes: 1024, ms: 1 },
    q = { bytes: 2048, ms: 2 };
  for (const x of [
    null,
    [],
    [p],
    [q, p],
    [p, p],
    [p, { ...q, ms: 0 }],
    [p, { ...q, bytes: 2000.1 }],
    [p, { ...q, latency: 0.2 }],
    Array(4097).fill(p),
  ])
    expect(() => readTransferProfile(JSON.stringify(x))).toThrow(/传输/);
  expect(() => checkTransferSettings({ transferProfile: "memfabric-get", overheadMs: 0 })).toThrow(
    /固定开销/,
  );
  expect(() => checkTransferSettings({ transferProfile: [p, q], payloadGiBps: 10 })).toThrow(/固定开销/);
  expect(() => checkTransferSettings({ transferProfile: "bogus" as "hccl-p2d" })).toThrow(/未知/);
});
