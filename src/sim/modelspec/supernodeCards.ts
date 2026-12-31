/** Scale-up endpoint budgets only. A link peak cannot certify an operator runtime. */
export const CLOUDMATRIX_384 = {
  id: "cloudmatrix-384",
  name: "CloudMatrix 384",
  provenance: "analytical",
  architecture: "Atlas A3 / 910C",
  physicalPackages: 384,
  physicalComputeDies: 768,
  // Legacy comparator size. Full-system inventory is recorded above.
  logicalDies: 384,
  maxComparatorRanks: 384,
  // EP degree of the paper's decode instance (20 nodes).
  maxEp: 320,
  fabric: "HCCS / UB-Mesh",
  bidirectionalGBs: 392,
  hbmGiBPerDie: 64,
  hbmBandwidthGBs: 1600,
} as const;

export const ASCEND_950_SUPERPOD = {
  id: "ascend-950-superpod",
  name: "Ascend 950 SuperPoD (UB 2.0)",
  provenance: "analytical",
  fabric: "Unified Bus 2.0",
  ports: 18,
  lanes: 72,
  laneGbps: 112,
  bidirectionalGBs: (72 * 112 * 2) / 8,
  sharedPorts: [
    { interface: "UBoE 2×400 Gbps", ports: 2 },
    { interface: "PCIe 5.0×16 128 GB/s", ports: 4 },
  ],
  capabilities: ["URMA", "UB Memory", "CCU 卸载", "UB On-Chip Switch"],
  devices: [
    { name: "Ascend 950PR", role: "Prefill", memory: "HiBL", gb: 128, gib: 119.21, hbmBandwidthGBs: 1600 },
    { name: "Ascend 950DT", role: "Decode", memory: "HiZQ", gb: 144, gib: 134.11, hbmBandwidthGBs: 4000 },
  ],
} as const;

export const SUPERNODE_CARDS = [CLOUDMATRIX_384, ASCEND_950_SUPERPOD] as const;
export type SupernodeCard = (typeof SUPERNODE_CARDS)[number];
export type CollectiveKind = "all-reduce" | "all-gather" | "reduce-scatter" | "all-to-all";
const caveats = [
  "双向峰值不等于单向持续带宽。按对称全双工折半，假设端口全部可用。",
  "共享物理端口的带宽不可叠加。未计启动、拥塞、出框光模块与跨域瓶颈。",
  "无实测算子回放，传输下界不能用于推断 P95 或 P99。",
] as const;

/** Payload is the full per-rank tensor (output for AllGather, input otherwise).
 * Uniform all-to-all excludes the local slice. Ring AllReduce needs two passes.
 * Ranks span one comparison domain, not a link joining the two products. */
export function computeSupernodeEnvelope(
  payloadMiB: number,
  collectiveKind: CollectiveKind,
  activeRanks: number,
) {
  if (
    !Number.isFinite(payloadMiB) ||
    payloadMiB < 0 ||
    !Number.isSafeInteger(activeRanks) ||
    activeRanks < 1 ||
    activeRanks > CLOUDMATRIX_384.maxComparatorRanks
  ) {
    throw new RangeError(
      `载荷必须为非负有限数，参与 Rank 数为 1–${CLOUDMATRIX_384.maxComparatorRanks} 的整数`,
    );
  }
  const passes = collectiveKind === "all-reduce" ? 2 : 1;
  const bytesPerRank = payloadMiB * 2 ** 20 * passes * ((activeRanks - 1) / activeRanks);
  return {
    provenance: "analytical" as const,
    payloadMiB,
    collectiveKind,
    activeRanks,
    bytesPerRank,
    passes,
    caveats,
    domains: SUPERNODE_CARDS.map((card) => {
      const oneWayGBs = card.bidirectionalGBs / 2;
      return {
        card,
        provenance: card.provenance,
        oneWayGBs,
        idealTransferFloorMs: bytesPerRank / (oneWayGBs * 1e6),
      };
    }),
  };
}
