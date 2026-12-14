import type { HcclMemoryEstimate } from "../rules/hcclAccounting";
import type { AscendFamily } from "../rules/types";
import { singleDeviceNonTorchGiB } from "./deviceMemory";

export interface ProfilePaths {
  mc2: boolean;
  allToAll: boolean;
}

/** Residency scenario, separate from the PG configuration/reuse ledger.
 * Assumptions for ordinary TP/DP/EP replicas: world only coordinates, singleton
 * groups have no peer, and MC2 uses a separate domain. CANN HCCL_BUFFSIZE
 * accounts for one direction. See vllm-ascend c09d3e20 utils.py:1259–1289
 * and Ascend HCCL envref_07_0080. Allocation is lazy and runtime dependent.
 */
export function profileDomains(
  family: AscendFamily,
  hccl: HcclMemoryEstimate,
  paths: ProfilePaths | undefined,
  mc2MiB: number,
) {
  if (!paths || (family !== "A2" && family !== "A3")) return;
  const domains: string[] = [];
  let primary = 0,
    exchange = 0;
  for (const g of hccl.logicalGroups) {
    if ((g.rankCount ?? 1) <= 1) continue;
    switch (g.groupName) {
      case "world":
      case "mc2":
        continue;
      case "dp":
      case "tp":
        primary += g.bufferSizeMiB ?? 0;
        break;
      case "ep":
        if (!paths.allToAll) continue;
        exchange += g.bufferSizeMiB ?? 0;
        break;
      default:
        return; // PP, CP, EPLB or conditional memory: use generic range
    }
    domains.push(`${g.groupName.toUpperCase()} ${g.bufferSizeMiB}`);
  }
  if (paths.mc2) domains.push(`MC2 ${mc2MiB}`);
  const runtimeGiB = singleDeviceNonTorchGiB[family];
  const extra = paths.mc2 ? mc2MiB : 0;
  const pointMiB = (primary + exchange + extra) * 2;
  const formula = domains.length
    ? `2 × (${domains.join(" + ")}) MiB + ${runtimeGiB} GiB`
    : `${runtimeGiB} GiB`;
  const bytes = (mib: number, gib: number) => Math.round(mib * 2 ** 20 + gib * 2 ** 30);
  return {
    pointBytes: bytes(pointMiB, runtimeGiB),
    // Sensitivity: deferred EP/MC2 vs. distinct active multi-rank PGs including world.
    lowBytes: bytes(primary * 2, 0),
    highBytes: bytes(2 * (hccl.activeMultiRankConfiguredMiB + extra), 0.65),
    formula,
    note:
      "试跑通信域假设 [I]。收发各计一份，按 TP、DP 和选路启用的专家通信域估算。单成员组和仅协调的 world 未单独计入。运行时参考" +
      (family === "A3" ? " A3 单卡日志 #21134" : " 910B3 单卡实测") +
      "，跨模型与版本有偏差。区间另考虑延迟分配和独立建域。",
  };
}
