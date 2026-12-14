import { expect, it } from "vitest";
import { transferReferences } from "../../src/sim/pareto/a3/transferProfile";
import { linkAudits, transferHoldout, verifyHccl } from "./transferEvidence";

it("keeps public transports separate, omits both boundary sizes and prices each held-out point without it", () => {
  const sets = linkAudits();
  expect(sets.map((a) => [a.tests.length, a.within])).toEqual([
    [3, 1],
    [3, 2],
    [4, 2],
  ]);
  expect(sets[0]!.tests[0]!.predictedMs).toBeCloseTo((5.019 + 15.802) / 2, 10);
  for (const [i, a] of sets.entries()) {
    expect(a.mean).toBeCloseTo([4.132, 2.309, 2.695][i]!, 3);
    expect(a.worst).toBeCloseTo([5.489, 3.601, 5.423][i]!, 3);
  }
  expect(() =>
    transferHoldout([
      { bytes: 1, ms: 1 },
      { bytes: 2, ms: 2 },
    ]),
  ).toThrow(/三个/);
});
it("independently cross-checks the payload scale against rounded GB per second and milliseconds", () => {
  const rows = transferReferences["hccl-p2d"].samples.map(({ bytes, ms }, i) => ({
    payload_mb: bytes / 2 ** 20,
    median_ms: ms,
    bw_gbps: [0.34, 5.04, 19.38, 32.98, 90.32, 110.99][i]!,
  }));
  verifyHccl(rows);
  expect(() => verifyHccl(rows.map((r) => ({ ...r, bw_gbps: r.bw_gbps / 8 })))).toThrow(/单位/);
  expect(() => verifyHccl(rows.slice(1))).toThrow(/不完整/);
  rows[5]!.bw_gbps = 111.1;
  expect(() => verifyHccl(rows)).toThrow(/行 6/);
});
