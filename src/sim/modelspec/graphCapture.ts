import { type CudaGraphMode, isV034OrMain, type RuleVersion } from "../rules/types";

export interface CaptureSettings {
  maxCudagraphCaptureSize?: number | undefined;
  cudagraphCaptureSizes?: readonly number[] | undefined;
}
export interface GraphCapture {
  source: "automatic" | "configured" | "count" | "disabled";
  /** Target runner, one LoRA-free case. Mixed and decode are distinct keys. */
  mixedTokens: number[];
  decodeTokens: number[];
  /** Effective legacy grid before clipping individual decode requests. */
  sharedTokenLimit?: number;
  count: number;
  error?: string;
}

export function captureSettings(input: CaptureSettings): CaptureSettings {
  return {
    ...(input.maxCudagraphCaptureSize !== undefined
      ? { maxCudagraphCaptureSize: input.maxCudagraphCaptureSize }
      : {}),
    ...(input.cudagraphCaptureSizes !== undefined
      ? { cudagraphCaptureSizes: input.cudagraphCaptureSizes }
      : {}),
  };
}
const unique = (values: number[]) => Array.from(new Set(values)).sort((a, b) => a - b);
const valid = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 1048576;
export function validCaptureSettings(mode: CudaGraphMode, settings: CaptureSettings) {
  const { maxCudagraphCaptureSize: limit, cudagraphCaptureSizes: sizes } = settings;
  return (
    ["NONE", "PIECEWISE", "FULL_DECODE_ONLY", "FULL", "FULL_AND_PIECEWISE"].includes(mode) &&
    (limit === undefined || valid(limit)) &&
    (sizes === undefined || (Array.isArray(sizes) && sizes.length > 0 && Array.from(sizes).every(valid)))
  );
}
/** Legacy token grid supported by Ascend v0.30–0.34. Default cap and final
 * bucket: vllm-ascend c09d3e20 platform.py:1272–1285,1512–1543. Upstream
 * ced6857a config/vllm.py:2311–2410, compilation.py:1547–1588, dispatcher
 * :207–222. MRv2 rounds decode only; from 62d4bc3c legacy sizes are converted
 * to request counts in config/vllm.py:2655–2672. Assumes no SP or LoRA,
 * adaptive verification, mixed-length decode or platform-specific pruning.
 */
export function planGraphCapture(
  x: CaptureSettings & {
    version: RuleVersion;
    mode: CudaGraphMode;
    budget: number;
    sequences: number;
    query: number;
    v2: boolean;
    count?: number | undefined;
  },
): GraphCapture {
  const empty = { mixedTokens: [], decodeTokens: [], count: 0 };
  if (x.mode === "NONE") return { ...empty, source: "disabled" };
  const limit = x.maxCudagraphCaptureSize,
    sizes = x.cudagraphCaptureSizes;
  const auto = sizes === undefined && limit === undefined;
  if (auto && x.count !== undefined && Number.isSafeInteger(x.count) && x.count > 0)
    return { ...empty, source: "count", count: x.count };
  const source = auto ? "automatic" : "configured";
  const fail = (error: string): GraphCapture => ({ ...empty, source, error });
  if (!validCaptureSettings(x.mode, x)) return fail("录图尺寸应为正整数，显式列表不能为空且模式必须有效");
  const q = x.query;
  const cap = Math.min(x.budget, limit ?? Math.min(512, x.sequences * q));
  const base: number[] = sizes ? unique(sizes.filter((n) => n <= x.budget)) : [];
  if (!sizes) {
    for (const n of [1, 2, 4]) if (n <= cap) base.push(n);
    for (let n = 8; n <= cap; n += n < 256 ? 8 : 16) base.push(n);
    if ((auto || cap === x.budget) && base.at(-1) !== cap) base.push(cap);
  }
  const last = base.at(-1);
  if (!last) return fail("录图尺寸全部超出批 token 预算");
  if (sizes && limit !== undefined && limit !== last) return fail("录图上限与有效尺寸最大值不一致");
  const rounded = unique(base.map((n) => Math.ceil(n / q) * q).filter((n) => n <= last));
  const separate = x.mode === "FULL_AND_PIECEWISE" || x.mode === "FULL_DECODE_ONLY";
  const mixedTokens = x.mode === "FULL_DECODE_ONLY" ? [] : !x.v2 && x.mode !== "PIECEWISE" ? rounded : base;
  const max = x.sequences * q;
  const decodeTokens = !separate
    ? []
    : isV034OrMain(x.version)
      ? unique(rounded.map((n) => Math.min(max, n)))
      : rounded.filter((n) => n <= max);
  if (!mixedTokens.length && !decodeTokens.length) return fail("没有可用于当前投机步数与序列上限的录图尺寸");
  // vllm-ascend@4fdaeb39 ascend_forward_context.py:261–292 uses the
  // larger target limit, including max_prefill_cudagraph_capture_tokens.
  // With the shared grid that remains the last bucket even if decode
  // requests were clipped or FULL_DECODE_ONLY captures no prefill graph.
  return {
    source,
    sharedTokenLimit: last,
    mixedTokens,
    decodeTokens,
    count: mixedTokens.length + decodeTokens.length,
  };
}

// 910B3 v0.30, docs/benchmarks/2026-11-23-ascend-910b3-measured-evidence.md.
// Qwen3-8B TP1/2/4/8 and Qwen3-30B TP4 with DP1/2. A separate TP1
// trace shows 35 mixed + 35 decode (wiki/raw/sha256-98d6d73…:1541–1711).
// Applying the same default grid to the six records is an assumption.
// The retained graph pool is shared; this is a coarse transfer of end-of-
// capture growth, not an estimate of allocation spikes or a per-layer sum.
export const graphPoolObservations = [2.59, 2.93, 3.1, 3.21, 2.3, 2.64] as const;
const sorted = [...graphPoolObservations].sort((a, b) => a - b);
const median = (sorted[2]! + sorted[3]!) / 2;
export function graphPoolTransfer(descriptors: number) {
  const rate = (descriptors * 2 ** 30) / 70;
  return {
    low: Math.round(rate * sorted[0]!),
    point: Math.round(rate * median),
    high: Math.round(rate * sorted.at(-1)!),
  };
}
