/** A load point is elapsed time for a whole serialized handoff, including
 * its setup. These public microbenchmarks are alternative assumptions, never
 * measurements of the selected service, its connector or its aggregate link. */
export type TransferSample = { bytes: number; ms: number };
const blockBytes = 61 * (128 + 16) * 1024;
export const memfabricReport = {
  url: "https://github.com/Ascend/memfabric_hybrid/blob/004d9317289fe99bd6bf13def0500b3fa3795ccc/README.md",
  figure:
    "https://github.com/Ascend/memfabric_hybrid/blob/004d9317289fe99bd6bf13def0500b3fa3795ccc/doc/source/a3_latency.png",
  blockBytes,
  addresses: 122,
  blocks: [8, 16, 24, 32, 40],
  getUs: [5019, 9965, 15802, 22409, 26556],
  putUs: [5203, 10776, 17125, 22556, 28278],
} as const;

export const transferReferences = {
  "memfabric-get": {
    label: "MemFabric · get",
    source: memfabricReport.figure,
    conditions:
      "昇腾 A3 双机内存池接入 Mooncake TE。模拟 R1，每块 8784 KiB，122 个离散地址，按一次 get 总量对照。",
    samples: memfabricReport.blocks.map((n, i) => ({
      bytes: n * blockBytes,
      ms: memfabricReport.getUs[i]! / 1000,
    })),
  },
  "hccl-p2d": {
    label: "HCCL · P → D",
    source:
      "https://github.com/yaleyoou/prefill-/blob/e05bf9f73977149d4fa3bae84e16af06d77bd44e/results/iter00_hw_microbench.json",
    conditions: "社区 910C 双机 HCCL 传输中位数。按一条传输的总量对照，未测量 vLLM 连接器。",
    samples: [0.0625, 1, 4, 8, 64, 256].map((mib, i) => ({
      bytes: mib * 2 ** 20,
      ms: [0.194, 0.208, 0.216, 0.254, 0.743, 2.419][i]!,
    })),
  },
} as const;
export type TransferReference = keyof typeof transferReferences;
export type TransferProfile = TransferReference | readonly TransferSample[];
export interface TransferSettings {
  payloadGiBps?: number;
  overheadMs?: number;
  transferProfile?: TransferProfile;
}

export function transferData(profile: TransferProfile) {
  if (typeof profile === "string") {
    if (!Object.hasOwn(transferReferences, profile)) throw Error("未知传输参考");
    return { id: profile, ...transferReferences[profile] };
  }
  if (!Array.isArray(profile) || profile.length < 2 || profile.length > 4096)
    throw Error("传输曲线需包含 2 到 4096 个采样点");
  let prior = 0;
  for (const [i, p] of profile.entries()) {
    if (
      !p ||
      typeof p !== "object" ||
      !Number.isSafeInteger(p.bytes) ||
      p.bytes <= prior ||
      !Number.isFinite(p.ms) ||
      p.ms <= 0 ||
      Object.keys(p).some((k) => k !== "bytes" && k !== "ms")
    )
      throw Error(`传输曲线第 ${i + 1} 点无效。只接受严格递增的正整数字节数 bytes 和正数耗时 ms。`);
    prior = p.bytes;
  }
  return {
    id: "local" as const,
    label: "本地交接曲线",
    source: null,
    conditions: "按每请求整体传输用时计，含固定开销。请核对链路方向、并行方式和争用。",
    samples: profile,
  };
}
export function readTransferProfile(text: string) {
  let points: unknown;
  try {
    points = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("请使用 UTF-8 JSON 传输曲线数组。");
  }
  if (!Array.isArray(points)) throw Error("请提供传输曲线数组");
  return transferData(points).samples;
}

export function checkTransferSettings(s: TransferSettings) {
  if (s.transferProfile === undefined) return;
  if (s.payloadGiBps !== undefined || s.overheadMs !== undefined)
    throw Error("传输曲线已含固定开销，不能再指定带宽或交接开销");
  transferData(s.transferProfile);
}

export function lookupTransfer(points: readonly TransferSample[], bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes < points[0]!.bytes || bytes > points.at(-1)!.bytes) return;
  let lo = 0,
    hi = points.length - 1;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (points[i]!.bytes < bytes) lo = i + 1;
    else hi = i;
  }
  const b = points[lo]!;
  if (b.bytes === bytes) return { ms: b.ms, exact: true };
  const a = points[lo - 1]!;
  return { ms: a.ms + ((b.ms - a.ms) * (bytes - a.bytes)) / (b.bytes - a.bytes), exact: false };
}

/** Only the total volume / busy time is an effective rate. Averaging the
 * per-job rates would give short and long requests equal weight. Preserve
 * each latency separately, even when two workloads have the same totals. */
export function priceTransfers(profile: TransferProfile, jobs: readonly { payloadBytes: number }[]) {
  const { id, label, source, conditions, samples } = transferData(profile);
  const latencies = new Map<number, number>();
  let totalBytes = 0,
    totalMs = 0,
    exact = 0;
  const minBytes = samples[0]!.bytes,
    maxBytes = samples.at(-1)!.bytes;
  const mib = (bytes: number) => Number((bytes / 2 ** 20).toFixed(4));
  for (const [i, { payloadBytes }] of jobs.entries()) {
    const value = lookupTransfer(samples, payloadBytes);
    if (!value)
      throw Error(
        `请求 #${i + 1} 交接量 ${mib(payloadBytes)} MiB 超出${label}覆盖范围 ${mib(minBytes)}–${mib(maxBytes)} MiB。未外推。`,
      );
    latencies.set(payloadBytes, value.ms);
    totalMs += value.ms;
    totalBytes += payloadBytes;
    exact += Number(value.exact);
  }
  const payloadGiBps = totalBytes / 2 ** 30 / (totalMs / 1000);
  if (!(payloadGiBps > 0 && Number.isFinite(payloadGiBps))) throw Error("无法计算传输曲线的有效带宽");
  return {
    latencies,
    payloadGiBps,
    summary: {
      id,
      label,
      source,
      conditions,
      minBytes,
      maxBytes,
      exact,
      interpolated: jobs.length - exact,
      totalMs,
    },
  };
}
