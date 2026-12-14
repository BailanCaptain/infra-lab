import { expect, it } from "vitest";
import { validateBenchmarks } from "./benchmarks";
import { corpus } from "./corpus";
import { queryCurve } from "./curve";
import { observedPeers } from "./observedPeers";
import { speculativeComparison } from "./speculativeComparison";

const get = (id: string) => corpus.series.find((s) => s.id === id)!;
it("does not pool different GLM builds, historical arms or frozen and natural traces", () => {
  const s = get("glm53-c4-0");
  expect(observedPeers(corpus.series, s, 4, "mean")).toBeUndefined();
  expect(get("glm52-mtp-30").cards).toBeNull();
  expect(get("glm52-mtp-99").cards).toBeNull();
  expect(get("glm52-mtp-186").cards).toBe(8);
  expect(get("glm53-pool-1").cards).toBeNull();
});
it("keeps speculative evidence on exact observations only", () => {
  const s = get("glm53-pool-0");
  expect(queryCurve(s, 16, "mean")).toMatchObject({
    kind: "observed",
    observations: [{ speculation: { rounds: 3, acceptedFraction: 0.6996 } }],
  });
  expect(queryCurve(s, 22, "mean")).not.toHaveProperty("observations");
});
it("validates the separately measured round counters and forbids relabelling a client interval", () => {
  const s = structuredClone(get("ds41-r91-d1"));
  const obs = s.points[0]!.speculation!;
  const check = () => validateBenchmarks({ ...corpus, series: [s] });
  check();
  obs.interval!.basis = "server";
  expect(check).toThrow(/统计窗口/);
  obs.interval!.basis = "aisbench";
  obs.fullRound!.accepted = 0;
  expect(check).toThrow(/整轮/);
});

const compare = (id: string, n = 4) => speculativeComparison(corpus.series, get(id), n)!;
it("separates faster steps from per-token regressions and stays within declared cohorts", () => {
  const a = compare("glm53-c4-0");
  expect(a.alternatives.map((r) => r.arm.id)).toEqual(["glm53-c4-1"]);
  const b = a.alternatives[0]!;
  expect(b.step!.intervalChangePct).toBeCloseTo(-1.844, 3);
  expect(b.changePct.tpot).toBeCloseTo(2.298, 3);
  expect(b.step!.sameLengthTpotMs).toBeCloseTo(198.6 / 3.723, 7);
  expect(b.step!.breakEvenLength).toBeCloseTo(198.6 / 54.39, 7);
  expect(b.arm.gapToTpotPct).toBeCloseTo(100 * (198.6 / 3.574 / 55.64 - 1), 7);
  expect(compare("glm53-c4-2").alternatives.map((x) => x.arm.id)).toEqual(["glm53-c4-3"]);
  expect(compare("glm52-mtp-30").alternatives.map((x) => x.arm.id)).toEqual(["glm52-mtp-31"]);
  expect(compare("glm52-mtp-30").alternatives[0]!.changePct.acceptedLength).toBe(0);
  expect(compare("glm52-mtp-185").alternatives).toHaveLength(2);
  expect(compare("glm52-mtp-30", 8)).toBeUndefined();
});
it("does not invent a server step from a client measurement or a fixed-output wave", () => {
  const b = compare("ds41-pool-0", 32);
  expect(b.alternatives[0]).toMatchObject({
    arm: { outputPerCard: null, acceptedLength: 4.673, meanE2eMs: 28950 },
    step: null,
  });
  const s = get("ds41-r91-d1");
  const d = compare(s.id, s.points[0]!.concurrency);
  expect(d.measurements).toHaveLength(2);
  expect(d.alternatives).toHaveLength(0);
  expect(d.measurements[0]!.interval!.basis).toBe("aisbench");
});
