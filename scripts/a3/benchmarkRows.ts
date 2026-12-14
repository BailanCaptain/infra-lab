import type { BenchmarkPoint, Role } from "../../src/sim/pareto/a3/benchmarks";
export const row = (lines: string[], idx: number, n: number) => {
  const c = lines[idx]
    ?.trim()
    .replace(/^\||\|$/g, "")
    .replace(/[*,`]/g, "")
    .split("|")
    .map((x) => x.trim());
  if (c?.length !== n) throw Error("原表列数不符 L" + (idx + 1) + " " + lines[idx]);
  return c;
};
export const metric = (value: string | undefined) => {
  if (!value || !/^\d+(?:\.\d+)?$/.test(value)) throw Error("非数值单元格 " + value);
  return Number(value);
};
export const either = (cell: string, i: number) => metric(cell.split(/\s*→\s*/)[i]?.split(" ")[0]);
export const pair = (cell: string, i: number) => metric(cell.split(/\s*\/\s*/)[i]);
export const ms = (s: number) => Math.round(s * 1e6) / 1e3;
export const span = (start: number, n: number) => Array.from({ length: n }, (_, i) => start + i);
export const point = (
  idx: number,
  concurrency: number,
  ttftMs: number,
  tpotMs: number,
  outputTps: number,
  extra?: Partial<BenchmarkPoint>,
): BenchmarkPoint => ({
  line: idx + 1,
  concurrency,
  ttftMs,
  tpotMs,
  outputTps,
  ...extra,
});
export const common = {
  platform: "A3",
  engine: "vllm-ascend",
  window: "full",
  statistic: "mean",
  inputKind: "fixed",
  prefix: "unspecified",
} as const;
export const combined = (mixed: Role) => ({ mixed });
export const split = (prefill: Role, decode: Role) => ({ prefill, decode });
