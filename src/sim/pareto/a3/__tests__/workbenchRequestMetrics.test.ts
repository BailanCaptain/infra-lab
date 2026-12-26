import { expect, it } from "vitest";
import { clientSamplesFromPlayableSource, extractSampleItlIntervals } from "../aisBenchMetrics";
import { requestMetrics, samplePosition } from "../workbenchRequestMetrics";
import { runtimeFacts } from "../workbenchRuntime";
import { runtimeFixture } from "./runtimeFixture";

it.each(["pd", "mixed"] as const)(
  "%s 每条请求的分段、首词、逐词间隔和末词与客户端账本闭合",
  (topology) => {
    const src = runtimeFixture(topology);
    const samples = clientSamplesFromPlayableSource(src);
    let mixed = 0;
    for (const r of src.requests) {
      const m = requestMetrics(src, r),
        s = samples[r.id]!;
      const itls = extractSampleItlIntervals(s);
      expect(m.parts.reduce((a, b) => a + b.ms, 0)).toBeCloseTo(s.firstMs! - s.sentMs!, 7);
      expect(m.parts.filter((s) => s.kind === "other" && s.ms > 0.0001)).toHaveLength(0);
      expect(m.e2e).toBeCloseTo(m.ttft + m.decode, 8);
      expect(m.ttft).toBeCloseTo(r.ttftMs, 6);
      expect(m.intervals).toHaveLength(r.outputTokens - 1);
      expect(itls.reduce((a, b) => a + b.dtMs, 0)).toBeCloseTo(m.decode, 6);
      if (m.tpot !== null) expect(m.tpot).toBeCloseTo(m.decode / (r.outputTokens - 1), 8);
      if (m.peak) {
        expect(m.peak.ms).toBeCloseTo(Math.max(...itls.map((d) => d.dtMs)), 7);
        if (m.peak.mixed) {
          mixed++;
          expect(runtimeFacts(src, m.peak.seekMs).lanes[0]?.step?.stepIndex).toBe(m.peak.stepIndex);
        }
      }
    }
    if (topology === "mixed") expect(mixed).toBeGreaterThan(0);
    const r = src.requests[0]!;
    expect(
      requestMetrics(src, {
        ...r,
        outputTokens: 1,
        endMs: r.firstTokenMs,
        writeEvents: r.writeEvents.slice(0, 1),
      }).tpot,
    ).toBeNull();
  },
  30000,
);
it("分布标尺扩展超界值，平手取中位名次，单词无 TPOT", () => {
  expect(samplePosition([1, 2, 3, 4], 1, 2.5, 3.97)?.median).toBeGreaterThan(0);
  expect(samplePosition([1, 1, 1], 1, 1, 1)?.percentile).toBe(50);
  expect(samplePosition([1, null, 3], null, 2, 2.98)).toBeNull();
});
