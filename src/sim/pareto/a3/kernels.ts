import {
  createSimJsonLoader,
  createSyncedArrayBinding,
  type SimJsonLoaderOptions,
} from "../../shared/simJsonLoader";
import profile from "./profile.json";

export type Kernel =
  | "mm16"
  | "mm8"
  | "group4"
  | "group8"
  | "swiglu8"
  | "recurrent"
  | "chunk"
  | "conv"
  | "topK"
  | "duplicate"
  | "combine"
  | "permute8"
  | "unpermute"
  | "RmsNorm"
  | "DynamicQuant"
  | "SwiGlu"
  | "allReduce"
  | "alltoallv"
  | "allGather"
  | "reduceScatter";
export type Curve = [source: number, sizes: number[], timesUs: number[]];
export type KernelSource = {
  version: string;
  operator: string;
  points: number;
  profilingOnly?: boolean;
};

interface Table {
  schema: number;
  revision: string;
  sources: KernelSource[];
  mc2: Record<number, Record<"dispatch" | "combine", { source: number; us: number }>>;
  curves: Record<string, Curve[]>;
}

const kernelsAssetUrl = new URL("./kernels.json", import.meta.url);

export const kernelsLoader = createSimJsonLoader<Table>("kernels", kernelsAssetUrl, (raw) => {
  const bank = raw as unknown as Table;
  if (!bank || bank.schema !== 2 || bank.revision !== profile.revision) {
    throw Error("A3 算子表版本不一致");
  }
  return bank;
});

function getBank(): Table {
  return kernelsLoader.getOrThrow();
}

export const ensureKernelsLoaded = (opts?: SimJsonLoaderOptions): Promise<Table> =>
  kernelsLoader.ensureLoaded(opts);
export const isKernelsLoaded = (): boolean => kernelsLoader.isLoaded();
export const tryGetKernels = (opts?: SimJsonLoaderOptions): Table | null => kernelsLoader.tryGet(opts);
export const getKernelSources = (opts?: SimJsonLoaderOptions): readonly KernelSource[] =>
  kernelsLoader.tryGet(opts)?.sources ?? [];

export const kernelRevision = profile.revision;
export const kernelSources: readonly KernelSource[] = createSyncedArrayBinding(kernelsLoader, () =>
  getKernelSources(),
);

export interface KernelHit {
  source: number;
  us: number;
  lower: number;
  upper: number;
}

/** Exact axis values take precedence. For interpolation require neighbours
 * within a factor of two. Break ties by source order, never by latency.
 * Do not read a different rank count, dtype, width or sequence grouping. */
export function resolveCurve(curves: readonly Curve[], rows: number, maxRatio = 2): KernelHit | undefined {
  if (!Number.isFinite(rows) || rows <= 0) return;
  let best: KernelHit | undefined;
  for (const [source, x, y] of curves) {
    if (rows < x[0]! || rows > x[x.length - 1]!) continue;
    let lo = 0,
      hi = x.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (x[mid]! < rows) lo = mid + 1;
      else hi = mid;
    }
    const upper = x[lo]!;
    if (upper === rows) return { source, us: y[lo]!, lower: upper, upper };
    const lower = x[lo - 1]!;
    if (upper > maxRatio * lower || (best && upper / lower >= best.upper / best.lower)) continue;
    const us = y[lo - 1]! + ((y[lo]! - y[lo - 1]!) * (rows - lower)) / (upper - lower);
    best = { source, us, lower, upper };
  }
  return best;
}

export function lookupKernel(kernel: Kernel, dims: readonly number[], rows: number): KernelHit | undefined {
  const curves = getBank().curves[kernel + ":" + dims.join(":")];
  return curves && resolveCurve(curves, rows);
}

export type ProxyHit = KernelHit & { reason: string };
/** HcPre_run replays npu_hc_pre_v2. Its norm epsilon, stack and graph
 * differ from GLM. Keep wide brackets, especially 4 → 256, visible in
 * the proxy record instead of calling them narrow interpolation. */
export function hcProxy(
  op: "hcPre" | "hcPost",
  streams: number,
  hidden: number,
  rows: number,
): ProxyHit | undefined {
  const curves = getBank().curves[[op, streams, hidden].join(":")];
  const hit = curves && resolveCurve(curves, rows, Infinity);
  if (!hit) return;
  const range = hit.upper > 2 * hit.lower ? `，跨 ${hit.lower}～${hit.upper} 行宽区间` : "";
  return {
    ...hit,
    reason:
      "DeepSeek-V4 同形状微基准，跨软件栈与图模式" + (op === "hcPre" ? "，归一化 ε 可能不同" : "") + range,
  };
}

/** A3 MC2 has no standalone microbench for this stack. These are one-token
 * profiles from a different software version and expert configuration.
 * Keep their baseline latency and add only the traffic delta for larger
 * messages. Do not treat this as per-row throughput or as AllToAllV. */
export function mc2Proxy(
  kind: "dispatch" | "combine",
  ranks: number,
  transportUs: number,
  referenceUs: number,
): ProxyHit | undefined {
  const row = getBank().mc2[ranks]?.[kind];
  if (!row) return;
  return {
    source: row.source,
    us: row.us + Math.max(0, transportUs - referenceUs),
    lower: 1,
    upper: 1,
    reason:
      "Profiling 代理，按每 rank 1 token、6144 维、Top 8、256 专家估算固定耗时，由同组 HCCL 曲线补充传输差额",
  };
}

type SparseKernel = "indexPrefill" | "indexDecode" | "sparsePrefill" | "sparseDecode";

/** A sparse table does not disclose actual cache length, KPool, or the
 * target's layout and precision. Never promote it to a shape hit. */
export function sparseProxy(
  kernel: SparseKernel,
  dims: number[],
  m: number,
  pooling = 1,
  regrouped = false,
): ProxyHit | undefined {
  const curves = getBank().curves[kernel + ":" + dims.join(":")];
  const hit = curves && resolveCurve(curves, m);
  if (!hit) return;
  const pooled = pooling > 1;
  return {
    ...hit,
    us: pooled ? hit.us / pooling : hit.us,
    reason:
      (regrouped ? "多序列沿用单序列张量规模。" : "") +
      (pooled ? "索引按压缩比折算，活动 KV 长度未知" : "同头数与稀疏预算，活动 KV 长度、布局和精度未对齐"),
  };
}

/** Interpolate only across adjacent head counts of the same KDA family,
 * state dimension and sequence count. Never use a KDA row for GDN. */
export function kdaProxy(kernel: "recurrent" | "chunk", dims: number[], m: number): ProxyHit | undefined {
  const heads = dims[0]!;
  const neighbours = [3, 6, 12, 24, 48, 96];
  const j = neighbours.findIndex((h) => h >= heads);
  if (j < 0 || heads < neighbours[0]!) return;
  const high = neighbours[j]!,
    low = high === heads ? high : neighbours[j - 1]!;
  function cost(h: number) {
    const curves = getBank().curves[kernel + ":" + [h, ...dims.slice(1)].join(":")];
    return curves && resolveCurve(curves, m, 4);
  }
  const a = cost(low),
    b = cost(high);
  if (!a || !b || a.source !== b.source) return;
  return {
    source: a.source,
    us: low === high ? a.us : a.us + ((b.us - a.us) * (heads - low)) / (high - low),
    lower: Math.min(a.lower, b.lower),
    upper: Math.max(a.upper, b.upper),
    reason: low === high ? "KDA 同维度宽间隔插值" : `KDA 按 ${low} 和 ${high} 个本地头插值`,
  };
}

/** Large convolution steps are bandwidth dominated. This rescales the
 * channel workload from the only published width, not a direct match. */
export function convProxy(width: number, taps: number, m: number): ProxyHit | undefined {
  if (taps !== 4 || m < 128) return;
  const hit = lookupKernel("conv", [2304, 4, 2], m);
  return hit && { ...hit, us: (hit.us * width) / 2304, reason: "按 2 序列、2304 通道的预填充耗时折算" };
}

/** Keep the same sources and axis values as the direct lookup, without
 * exposing the mutable bank or mixing operator layouts. */
export function smallMatrices(kernel: "mm8" | "mm16") {
  const result: { source: number; k: number; n: number; rows: number; us: number }[] = [];
  for (const [signature, curves] of Object.entries(getBank().curves)) {
    if (!signature.startsWith(kernel + ":")) continue;
    const [, inner, width] = signature.split(":");
    const k = Number(inner),
      n = Number(width);
    for (const [source, rows, times] of curves)
      for (const [index, m] of rows.entries()) {
        if (m > 16) break;
        result.push({ source, k, n, rows: m, us: times[index]! });
      }
  }
  return result;
}
