import { expect, it } from "vitest";
import { readMeasurement, reconcile } from "../aisBenchReconcile";
import { defaultRuntimeLoad } from "../workbenchSnapshots";

const context = { model: "GLM-5.2", topology: "pd", load: defaultRuntimeLoad("pd") };
const raw = (value: number, extra = {}) =>
  JSON.stringify({
    model: "GLM-5.2",
    topology: "pd",
    boundary: "client",
    quantile: "linear",
    calculator: "default_perf",
    concurrency: 32,
    summary: { TTFT: { Avg: value, unit: "s" }, TPOT: { P95: 0 } },
    ...extra,
  });
it("全程、同模型同负载，统一到毫秒后以实测为分母", () => {
  const real = readMeasurement(raw(2), "a.json", context);
  const sim = readMeasurement(raw(2.2), "b.json", context);
  const { rows, issues } = reconcile(sim.report, real, context);
  expect(issues).toEqual([]);
  expect(rows.find((r) => r.metric === "TTFT")).toMatchObject({ importedValue: 2000, relativeDeltaPct: 10 });
  expect(rows.find((r) => r.metric === "TPOT")?.relativeDeltaPct).toBeNull();
});
it("CSV 汇总缺字段与相冲突的统计边界均禁止对齐", () => {
  const sample = "Performance Parameters,Stage,Average,P95,N\nTTFT,total,1.25 s,2.50 s,72";
  const csv = readMeasurement(sample, "a.csv", context);
  expect(csv.report.sampleRows.TTFT.cells.P95.value).toBe(2500);
  expect(csv.issues.length).toBeGreaterThan(0);
  expect(readMeasurement(sample, "a.csv", context, true).issues).toEqual([]);
  const mismatch = readMeasurement(
    raw(1, { window: "steady", model: "Qwen", concurrency: 64, quantile: "nearest" }),
    "b.json",
    context,
    true,
  );
  const result = reconcile(csv.report, mismatch, context);
  expect(result.issues.length).toBeGreaterThanOrEqual(4);
  expect(result.rows.every((r) => r.relativeDeltaPct === null)).toBe(true);
  expect(() => readMeasurement("{}", "a.json", context)).toThrow();
});
