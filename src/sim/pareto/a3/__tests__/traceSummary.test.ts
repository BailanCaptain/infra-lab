import { describe, expect, it, vi } from "vitest";
import { MAX_TRACE_BYTES, normalizeTraceSummary, parseTraceSummary, readTraceSummary } from "../traceSummary";

describe("compact profile imports", () => {
  const row = { name: " Op ", count: 2, totalUs: 3.5 };
  it("checks bytes before IO, allows exactly 5 MiB and checks UTF-8 in text input", async () => {
    const text = vi.fn(async () => JSON.stringify([row]));
    await expect(readTraceSummary({ size: MAX_TRACE_BYTES + 1, text })).rejects.toThrow(
      /5 MB.*summarize-trace/,
    );
    expect(text).not.toHaveBeenCalled();
    const atLimit = JSON.stringify([row]).padEnd(MAX_TRACE_BYTES);
    expect(parseTraceSummary(atLimit).topKernels).toEqual([{ ...row, name: "Op" }]);
    expect(() => parseTraceSummary("测".repeat(MAX_TRACE_BYTES / 2))).toThrow(/summarize-trace/);
  });
  it("normalizes JSON summaries and plain Top-Kernel arrays without losing zero", async () => {
    const topKernels = [{ ...row, name: "Zero", totalUs: 0 }, row];
    const parsed = await readTraceSummary(
      new Blob([JSON.stringify({ version: 1, topKernels, omittedKernels: 4 })]),
    );
    expect(parsed.topKernels.map((k) => k.totalUs)).toEqual([3.5, 0]);
    expect(parsed.omittedKernels).toBe(4);
    expect(parseTraceSummary(`\uFEFF${JSON.stringify(topKernels)}`)).toEqual({
      ...parsed,
      omittedKernels: 0,
    });
  });
  it("rejects raw, empty, forged, duplicate and nonfinite summaries", () => {
    expect(() => parseTraceSummary("bad json")).toThrow(/JSON/);
    for (const invalid of [
      null,
      {},
      [],
      { traceEvents: [] },
      { version: 2, topKernels: [row] },
      { topKernels: [row], provenance: "M" },
      { topKernels: [row], omittedKernels: -1 },
      [row, row],
      [null],
      ...[
        { name: " " },
        { name: "x".repeat(513) },
        { count: "1" },
        { count: 0 },
        { count: 1.2 },
        { totalUs: -1 },
        { totalUs: null },
        { totalUs: Infinity },
        { totalUs: NaN },
      ].map((patch) => [{ ...row, ...patch }]),
    ])
      expect(() => normalizeTraceSummary(invalid)).toThrow();
  });
});
