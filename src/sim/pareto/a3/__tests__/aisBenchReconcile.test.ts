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
it("P2-03: matches telemetry weight_precision mxfp8 against canonical mxfp8 deployment without matching fp8_block", () => {
  const makeCtx = (weightPrecision: string) => ({
    ...context,
    deploymentParams: {
      topology: "pd",
      weightPrecision,
      kvCacheDtype: "auto",
      cudagraphMode: "PIECEWISE",
      weightNzMode: 1,
      pdGatewayPolicy: null,
      pdGatewayApiReplicas: null,
      roles: [
        {
          role: "decode" as const,
          weightPrecision,
          instanceCount: 1,
          nodesPerInstance: 1,
          tpSize: 8,
          epSize: 8,
          dpSize: 1,
          ppSize: 1,
          pcpSize: 1,
          dcpSize: 1,
          maxModelLen: 32768,
          maxNumBatchedTokens: 2048,
          maxNumSeqs: 256,
          blockSizeTokens: 128,
          gpuMemoryUtilization: 0.9,
          enableEplb: false,
          eplbRedundantExperts: 0,
          dynamicEplb: false,
          numSpecTokens: 0,
          allowLongMaxModelLen: false,
        },
      ],
    },
  });

  const mxfp8Ctx = makeCtx("mxfp8");
  const fp8BlockCtx = makeCtx("fp8_block");
  const sim = readMeasurement(raw(2.2), "sim.json", context);

  const realMxfp8OnMxfp8 = readMeasurement(raw(2, { weight_precision: "mxfp8" }), "mxfp8.json", mxfp8Ctx);
  expect(realMxfp8OnMxfp8.issues).toEqual([]);
  const recOk = reconcile(sim.report, realMxfp8OnMxfp8, mxfp8Ctx);
  expect(recOk.issues).toEqual([]);
  expect(recOk.rows.find((r) => r.metric === "TTFT")?.relativeDeltaPct).toBe(10);

  const realMxHyphenOnMxfp8 = readMeasurement(raw(2, { weight_precision: "mx-fp8" }), "mxfp8.json", mxfp8Ctx);
  expect(realMxHyphenOnMxfp8.issues).toEqual([]);

  const realMxfp8OnFp8Block = readMeasurement(
    raw(2, { weight_precision: "mxfp8" }),
    "mxfp8.json",
    fp8BlockCtx,
  );
  expect(realMxfp8OnFp8Block.issues).toContain("权重精度 mxfp8 与当前部署（fp8_block）不同");
  const recMismatch = reconcile(sim.report, realMxfp8OnFp8Block, fp8BlockCtx);
  expect(recMismatch.rows.every((r) => r.relativeDeltaPct === null)).toBe(true);

  const realFp8OnFp8Block = readMeasurement(raw(2, { weight_precision: "fp8" }), "fp8.json", fp8BlockCtx);
  expect(realFp8OnFp8Block.issues).toEqual([]);
});
