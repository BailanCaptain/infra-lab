import { expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { evaluateDeployPlan } from "../../../sim/modelspec/deployCalculator";
import { loggedDeviceTotal, parseAscendStartupLog } from "../../../sim/modelspec/startupLogParser";
import { pack, unpack } from "./archive";
import { defaultLoad } from "./performance";
import { changePlan, solve, starter } from "./plan";
import { readPlan, settingsParams } from "./route";
import { runSearch } from "./search";

const m = getCatalogModel("qwen3-8b")!,
  s = starter(m);
const w = { ...defaultLoad, input: 1024, output: 32, concurrency: 8, budget: 3 };
const G = 2 ** 30;
it("uses the runtime total on one logical NPU, with published Ascend budget arithmetic", () => {
  for (const [totalDeviceGiB, gpuMemoryUtilization, requested] of [
    [61.27, 0.95, 58.21],
    [61.28, 0.92, 56.38],
  ] as const) {
    const base = solve(m, { ...s, gpuMemoryUtilization });
    const visible = solve(m, { ...s, totalDeviceGiB, gpuMemoryUtilization });
    const p = visible.plans[0]!;
    expect(p.card.hbmGiB).toBe(64);
    expect(p.card.physicalCardHbmGiB).toBe(128);
    expect(p.totalHbmBytes).toBe(Math.floor(totalDeviceGiB * G));
    expect(p.requestedBytes / G).toBeCloseTo(requested, 2);
    expect(p.unbudgetedHeadroomBytes + p.requestedBytes).toBe(p.totalHbmBytes);
    expect(p.stages[0]!.formula).toContain(String(totalDeviceGiB));
    expect(p.stages[2]!.pointEstimateBytes).toBe(base.plans[0]!.stages[2]!.pointEstimateBytes);
    expect(
      base.plans[0]!.fourQuestions.q2Capacity.kvPoolPointBytes - p.fourQuestions.q2Capacity.kvPoolPointBytes,
    ).toBe(base.plans[0]!.requestedBytes - p.requestedBytes);
    expect(visible.commands).toEqual(base.commands);
  }
});
it("preserves independent runtime totals across both pools and link / file restore", () => {
  const a = { ...s, split: true, totalDeviceGiB: 61.28, decode: { ...s.decode, totalDeviceGiB: 60.96 } };
  const param = settingsParams(a, w);
  const restored = unpack(pack({ m, s: a, w }, "memory")).s;
  for (const plan of [a, readPlan(m, param), restored]) {
    expect(solve(m, plan).plans.map((p) => p.inputSummary.totalDeviceGiB)).toEqual([61.28, 60.96]);
  }
  expect(changePlan(a, { cardId: "a2-32g" }).totalDeviceGiB).toBeUndefined();
  expect(changePlan(a, { decode: { ...a.decode, cardId: "a2-32g" } }).decode.totalDeviceGiB).toBeUndefined();
  expect(readPlan(m, settingsParams(s)).totalDeviceGiB).toBeUndefined();
});
it("rejects totals that cannot be a per-device budget", () => {
  for (const n of [0, -1, 65, 128, Number.NaN, Infinity]) {
    const report = evaluateDeployPlan({ cardId: s.cardId, model: m.spec, totalDeviceGiB: n });
    expect(report.fourQuestions.q1Fit.verdict).toBe("blocked");
    expect(() => readPlan(m, new URLSearchParams({ hbm: String(n) }))).toThrow(/显存/);
    expect(() => settingsParams({ ...s, totalDeviceGiB: n })).toThrow(/显存/);
  }
});
it("keeps search caches separate for nominal, profiled and mixed prefill / decode memory", () => {
  const base = { m, w, mode: "all", morePrecisions: false, concurrent: 8 } as const;
  const side = { ...s, split: true, totalDeviceGiB: 61.28, decode: { ...s.decode, totalDeviceGiB: 61.27 } };
  for (const plan of [s, side, s]) {
    const { rows } = runSearch({ ...base, s: plan });
    expect(rows.some((x) => x.next.split)).toBe(true);
    expect(rows.some((x) => !x.next.split)).toBe(true);
    for (const { next } of rows) {
      expect(next.totalDeviceGiB).toBe(plan.totalDeviceGiB);
      if (next.split) expect(next.decode.totalDeviceGiB).toBe(plan.decode.totalDeviceGiB);
    }
  }
});

it("uses only the denominator of the startup snapshot and flags conflicting totals", () => {
  const line = (free: number, total: number) =>
    "Free memory on device (" + free + "/" + total + " GiB) on startup.";
  const read = (...lines: string[]) => loggedDeviceTotal(parseAscendStartupLog(lines.join("\n")));
  expect(read(line(38.89, 61.27), line(60.89, 61.27))).toEqual({ value: 61.27 });
  expect(read(line(38.89, 61.27), line(60.89, 61.28))).toHaveProperty("error");
  expect(read(line(65, 61.28))).toHaveProperty("error");
  expect(read("Free memory was 61 GB")).toBeNull();
});

it("uses a conservative displayed total only for worker-scoped one-tick differences", () => {
  const a = "(Worker_DP0_TP0_EP0 pid=23) Free memory on device (61.13/61.28 GiB) on startup.";
  const b = "(Worker_DP0_TP1_EP1 pid=24) Free memory on device (61.12/61.27 GiB) on startup.";
  const read = (s: string) => loggedDeviceTotal(parseAscendStartupLog(a + "\n" + s));
  expect(read(b)).toEqual({ value: 61.27, upper: 61.28 });
  for (const line of [
    b.replace("61.27", "61.25"),
    b.slice(b.indexOf("Free memory")),
    a.replace("61.28", "61.27"),
    a.replace("pid=23", "pid=45"),
  ]) {
    expect(read(line)).toHaveProperty("error");
  }
});
