import { mkdtempSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateBenchmarks } from "../../src/sim/pareto/a3/benchmarks";
import { corpus } from "../../src/sim/pareto/a3/corpus";
import { availableStatistics, queryCurve } from "../../src/sim/pareto/a3/curve";
import { productSweep, validateSweep } from "./holdout";
import { extractLabReport, readPublishedText } from "./labReports";

const rows = (key: string) => corpus.series.filter((x) => x.source === key);
describe("fixed lab publications", () => {
  it("keeps all runs of the same 48-prompt decode fixture isolated by executable and graph", () => {
    const all = [...rows("qwen35-paper"), ...rows("qwen35-sglang")];
    expect(all).toHaveLength(6);
    expect(new Set(all.map((x) => x.engine))).toEqual(new Set(["vllm-ascend", "xllm", "sglang"]));
    for (const s of all) {
      expect(s).toMatchObject({
        input: 2034,
        inputKind: "approximate",
        output: 2048,
        cards: 1,
        platform: "A3",
        prefix: "disabled",
      });
      expect(availableStatistics(s)).toEqual(["mean", "p50", "p90", "p95", "p99"]);
      expect(s.points.map((p) => p.repeat)).toEqual([1, 2, 3]);
      for (const p of s.points) {
        expect(p.concurrency).toBe(16);
        expect(p.requests).toBe(48);
        expect(p.timingsMs).toHaveLength(48);
        expect(p.timingsMs!.every((x) => x.length === 2 && x.every((y) => Number.isFinite(y) && y > 0))).toBe(
          true,
        );
        expect(p.durationSeconds! * p.outputTps).toBeCloseTo(98304, 8);
        expect(p.actualConcurrency).toBeLessThanOrEqual(16);
      }
    }
    const v = all.find((s) => s.engine === "vllm-ascend")!;
    expect(v.points.reduce((sum, p) => sum + p.outputTps / 3, 0)).toBeCloseTo(951.61, 2);
    for (const action of ["drop", "missing", "change", "extra"]) {
      const copy = structuredClone(v);
      const p = copy.points[0]!;
      if (action === "drop") p.timingsMs!.pop();
      if (action === "missing") delete p.timingsMs;
      if (action === "change") p.timingsMs![0]![0] += 1;
      if (action === "extra") p.timingsMs![0]!.push(0);
      expect(() => validateBenchmarks({ ...corpus, series: [copy] })).toThrow(/逐请求/);
    }
    const bad = structuredClone(v);
    bad.points[0]!.p95!.ttftMs = bad.points[0]!.p90!.ttftMs - 1;
    expect(() => validateBenchmarks({ ...corpus, series: [bad] })).toThrow(/分位数/);
  });
  it("does not pool DSpark seeds, silently pair different latency statistics or claim a full node", () => {
    const lab = rows("dspark-a3");
    expect(lab).toHaveLength(2);
    for (const s of lab) {
      expect(s.cards).toBe(1);
      expect(s.points).toHaveLength(8);
      expect(productSweep(s)).toBe(false);
      expect(validateSweep(corpus, s, 3, "all", "queue")).toEqual([]);
    }
    expect(queryCurve(lab[1]!, 16, "p95/mean")).toMatchObject({
      kind: "observed",
      observations: [
        { repeat: 2, outputTps: 409.81, acceptedLength: 2.445 },
        { repeat: 3, outputTps: 554.72, acceptedLength: 3.489 },
      ],
    });
    expect(queryCurve(lab[1]!, 16, "p95").kind).toBe("unavailable");
  });
  it("uses generation throughput and the archive's unrounded fields instead of total tok/s", () => {
    const lab = rows("glm52-matrix");
    expect(lab.map((x) => x.input)).toEqual([1024, 4096, 16384, 65536]);
    for (const s of lab) {
      expect(s.cards).toBe(8);
      expect(s.points.map((p) => p.repeat)).toEqual([2, 3, 4]);
      for (const p of s.points) {
        expect(p.requests).toBe(256);
        expect(p.outputTps * p.durationSeconds!).toBeCloseTo(262144, 6);
        expect(p.p50).toBeDefined();
        expect(p.p99).toBeDefined();
      }
    }
    expect(lab[0]!.points[0]!.outputTps).toBeCloseTo(599.0685564327791, 8);
  });
  it("keeps the declared baseline launch separate from missing runtime settings", () => {
    const series = rows("glm52-baseline");
    expect(series.map((s) => s.input)).toEqual([1024, 4096, 16384, 65536]);
    for (const s of series) {
      expect(s.deployment.mixed).toMatchObject({ tp: 16, dp: 1 });
      expect(s.launch?.maxTokens).toBeUndefined();
      expect(s.launch?.maxSeqs).toBeUndefined();
      expect(s.points.map((x) => x.repeat)).toEqual([2, 3, 4]);
      expect(s.points.every((p) => p.p50 && p.p99 && p.medianItlMs && p.requests === 256)).toBe(true);
    }
    expect(series[0]!.points[0]).toMatchObject({
      ttftMs: 21641.42,
      tpotMs: 153.47,
      outputTps: 337.58,
      line: 111,
    });
    const invalid = { ...series[0]!, points: series[0]!.points.map((p) => ({ ...p, medianItlMs: 0 })) };
    expect(() => validateBenchmarks({ ...corpus, series: [invalid] })).toThrow("相邻");
  });
  it("keeps retries, tail warnings and per-run metrics", () => {
    const x = rows("qwen36-serving");
    const all = x.flatMap((s) => s.points);
    expect(x).toHaveLength(18);
    expect(all.filter((p) => p.tailWarning)).toHaveLength(72);
    expect(all.filter((p) => p.attempt === 2)).toHaveLength(20);
    expect(all.every((p) => p.requests === 5 * p.concurrency && p.ttftP95Ms && !p.p95)).toBe(true);
    expect(all[0]!.queueMeanMs).toBeGreaterThan(0);
    const s = x[0]!;
    const p = s.points[0]!;
    for (const bad of [
      { ...p, p99: { ttftMs: 1, tpotMs: 1 } },
      { ...p, attempt: 0 },
      { ...p, queueMeanMs: -1 },
    ]) {
      expect(() => validateBenchmarks({ ...corpus, series: [{ ...s, points: [bad] }] })).toThrow();
    }
  });
  it("rejects an unpinned file, altered publication pair", async () => {
    const pin = corpus.sources["glm52-matrix"]!;
    const changed = { ...pin, attachment: corpus.sources["dspark-a3"]!.attachment! };
    expect(() =>
      validateBenchmarks({ ...corpus, sources: { ...corpus.sources, "glm52-matrix": changed } }),
    ).toThrow("实测附件");
    const d = mkdtempSync(join(tmpdir(), "infra-report-"));
    const bad = join(d, "glm52-matrix.json");
    try {
      writeFileSync(bad, "{}");
      await expect(readPublishedText(pin, "glm52-matrix.json", d)).rejects.toThrow("摘要");
      await expect(extractLabReport("glm52-matrix", d)).rejects.toThrow("摘要");
      await expect(extractLabReport("other", d)).rejects.toThrow("未知来源");
    } finally {
      rmSync(bad);
      rmdirSync(d);
    }
  });
});
