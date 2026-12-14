import raw from "./forwardWindows.json";

export type SliceBudget = {
  work: number;
  communication: number;
  overlap: number;
  aiCpu: number;
  unobserved: number;
};
type Micro = {
  operator: string;
  version: string;
  us: number;
  input: string;
  seqEnds?: string;
  kvEnds?: string;
};
export interface ForwardTrace {
  model: string;
  phase: "prefill" | "decode";
  tokens: number;
  file: string;
  sha256: string;
  anchor: string;
  marks: number;
  layerNs: number[];
  leaders: { op: string; ns: number }[][];
  special: Record<string, Record<string, number>>;
  breakdown: { commNs: number[]; overlapNs: number[]; aiCpuOnlyNs: number[]; blankNs: number[] };
  beforeNs: number;
  afterNs: number;
  spanNs: number;
  commRows: number;
  distinctComm: number;
  rawCommNs: number;
  commNs: number;
  nonCommNs: number;
  overlapNs: number;
  uncoveredNs: number;
  aiCpuNs: number;
  aiCpuOnlyNs: number;
  blankNs: number;
  groupsNs?: Record<string, number>;
  counts?: Record<string, number>;
  micro?: Partial<Record<"attention" | "norm" | "rope" | "cache", Micro>>;
}
export const forwardRevision = raw.revision;
export const forwardSource = `https://github.com/Ascend/msmodeling/blob/${forwardRevision}/docs/perf_database/forward_pass_traces/`;
const sum = (xs: number[]) => xs.reduce((n, v) => n + v, 0);
const natural = (v: number) => Number.isSafeInteger(v) && v >= 0;

// AI_CPU may overlap either engine. Only its exclusive time is a fifth part of wall time.
// "unobserved" includes gaps in the export. It says nothing about host-side idleness.
function split(wall: number, comm: number, both: number, cpuOnly: number, gap: number): SliceBudget {
  const parts = {
    work: wall - comm - cpuOnly - gap,
    communication: comm - both,
    overlap: both,
    aiCpu: cpuOnly,
    unobserved: gap,
  };
  if (!natural(wall) || !wall || !Object.values(parts).every(natural)) throw Error("无效的设备区间分解");
  return parts;
}
export function traceStats(t: ForwardTrace) {
  const n = t.layerNs.length;
  if (
    !n ||
    n + 1 !== t.marks ||
    !natural(t.tokens) ||
    !t.tokens ||
    sum(t.layerNs) !== t.spanNs ||
    t.uncoveredNs !== t.aiCpuOnlyNs + t.blankNs ||
    t.aiCpuNs < t.aiCpuOnlyNs ||
    t.aiCpuNs > t.spanNs - t.blankNs ||
    t.rawCommNs < t.commNs ||
    t.distinctComm > t.commRows ||
    t.nonCommNs + t.commNs - t.overlapNs + t.uncoveredNs !== t.spanNs ||
    ![t.beforeNs, t.afterNs, t.commRows, t.distinctComm, t.rawCommNs, t.nonCommNs, t.aiCpuNs].every(natural)
  )
    throw Error("设备区间统计不一致");
  if (
    t.leaders.length !== n ||
    t.leaders.some(
      (row, i) => !row.length || row.some(({ op, ns }) => !op || !natural(ns) || ns > t.layerNs[i]!),
    )
  )
    throw Error("算子时间不在当前片段内");
  const breakdown = t.breakdown;
  for (const key of ["commNs", "overlapNs", "aiCpuOnlyNs", "blankNs"] as const) {
    if (breakdown[key].length !== n || sum(breakdown[key]) !== t[key]) throw Error("分段时间与总计不一致");
  }
  const budget = split(t.spanNs, t.commNs, t.overlapNs, t.aiCpuOnlyNs, t.blankNs);
  const startsNs = [0];
  for (const ns of t.layerNs.slice(0, -1)) startsNs.push(startsNs[startsNs.length - 1]! + ns);
  const slices = t.layerNs.map((ns, i) =>
    split(
      ns,
      breakdown.commNs[i]!,
      breakdown.overlapNs[i]!,
      breakdown.aiCpuOnlyNs[i]!,
      breakdown.blankNs[i]!,
    ),
  );
  const sorted = t.layerNs.slice().sort((a, b) => a - b);
  return {
    n,
    budget,
    slices,
    startsNs,
    mean: t.spanNs / n,
    median: (sorted[Math.floor((n - 1) / 2)]! + sorted[Math.floor(n / 2)]!) / 2,
    max: sorted[n - 1]!,
    slowest: t.layerNs.indexOf(sorted[n - 1]!),
  };
}
export const forwardTraces: readonly ForwardTrace[] = raw.traces as ForwardTrace[];
