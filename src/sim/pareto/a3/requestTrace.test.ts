import { expect, it } from "vitest";
import { maxReplayRequests, readRequestTrace, traceStats, validateJobs } from "./requestTrace";

it("preserves mixed lengths, ties and file order but reports the busiest half-open second", () => {
  const jobs = [
    { input: 12, output: 1, arrivalMs: 1000 },
    { input: 32, output: 4, arrivalMs: 0, cachedTokens: 16 },
    { input: 16, output: 6, arrivalMs: 999.9 },
    { input: 8, output: 32, arrivalMs: 0 },
    { input: 1, output: 6, arrivalMs: 2000 },
  ];
  const data = readRequestTrace("\uFEFF" + JSON.stringify(jobs));
  expect(traceStats(data)).toMatchObject({
    requests: 5,
    spanMs: 2000,
    peakInSecond: 3,
    maxContext: 40,
    cachedTokens: 16,
    input: { p50: 12 },
    output: { p50: 6 },
  });
  expect(data).toEqual(jobs);
  expect(traceStats([jobs[0]!])).toMatchObject({ peakInSecond: 1, spanMs: 0 });
});
it("rejects non-numeric, unsafe or implausible inputs without echoing original text", () => {
  const j = { input: 16, output: 1, arrivalMs: 0 };
  for (const obj of [
    { input: "16" },
    { arrivalMs: -0.1 },
    { output: 0.9 },
    { arrivalMs: Infinity },
    { cachedTokens: 16 },
    { cachedTokens: -1 },
    { input: Number.MAX_SAFE_INTEGER },
    { prompt: "private-content" },
    { user: "private-content" },
  ]) {
    expect(() => validateJobs([j, { ...j, ...obj }])).toThrow(/第 2 条/);
  }
  for (const text of ['[{"private-content"', JSON.stringify([{ ...j, prompt: "private-content" }])]) {
    expect(() => readRequestTrace(text)).toThrow(/^((?!private-content).)*$/);
  }
  for (const value of [null, {}, [], Array(maxReplayRequests + 1), Array(3)])
    expect(() => validateJobs(value)).toThrow(/轨迹/);
});
