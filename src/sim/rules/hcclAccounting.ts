import {
  type CouplingCheckInput,
  DEFAULT_RULE_VERSION,
  isV034OrMain,
  type RuleVersion,
  VERIFIED_COMMITS,
} from "./types";

export const HCCL_DEFAULT_BUFFER_SIZE_MIB = 200;
export const HCCL_MIN_DP_BUFFER_SIZE_MIB = 50;
export const HCCL_DYNAMIC_EPLB_BUFFER_SIZE_MIB = 100;
export const HCCL_SLEEP_LIFECYCLE_ANCHOR_BUFFER_SIZE_MIB = 1;
export const HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB = 150;

export interface HcclAccountingInput extends CouplingCheckInput {
  hasInternalDpGroups?: boolean;
  engramEnabled?: boolean;
  engramDpSharedMemory?: boolean;
  etpSize?: number;
  enableEplb?: boolean;
  dynamicEplb?: boolean;
  pdHeadRatio?: number;
  qkvIprojTensorParallelSize?: number;
  sleepModeExtraCleanup?: boolean;
  netloaderEnabled?: boolean;
  netloaderDraftEnabled?: boolean;
  /**
   * `create_hccl_pg_options(group_name)` writes `hccl_config = {"group_name": group_name, ...}`,
   * which `_hccl_pg_registry.py` freezes into `options_key` unless stripped.
   */
  preserveNestedGroupNameInKey?: boolean;
}

export interface HcclDomainEntry {
  groupName: string;
  bufferSizeMiB: number | null;
  reuseDomain: string;
  ranksSignature: string;
  rankCount?: number;
  deduplicatedInto?: string;
  source: string;
  notes: string;
}

export interface ProfileRunOverlapInfo {
  alreadyIncludedInProfileRun: true;
  initSnapshotPrecedesDistributedInit: true;
  underestimationSafetyBufferMiB: number;
  nonTorchMemoryNote: string;
  anchors: readonly string[];
}

export interface HcclMemoryEstimate {
  version: RuleVersion;
  dpBufferSizeMiB: number;
  logicalGroups: readonly HcclDomainEntry[];
  uniqueMaterializedGroups: readonly HcclDomainEntry[];
  deduplicatedGroupCount: number;
  /** Configured explicit `hccl_buffer_size` group count (retaining nested `hccl_config.group_name`). */
  configuredGroupCount: number;
  /** Configured Python `hccl_buffer_size` sum across all explicit groups (e.g. 7 groups -> 1,250 MiB). */
  totalConfiguredMiB: number;
  /** Sum of configured `hccl_buffer_size` across multi-rank (`rankCount > 1`) groups. */
  activeMultiRankConfiguredMiB: number;
  /** Counterfactual lower bound when nested `hccl_config.group_name` differences are stripped. */
  conditionalReuseLowerBoundMiB: number;
  /** Alias of `conditionalReuseLowerBoundMiB` explicitly distinguishing the conditional reuse floor from `totalConfiguredMiB`. */
  conditionalReuseFloorMiB: number;
  nestedGroupNamePreventsCrossNameReuse: boolean;
  /**
   * Deduplicated HCCL buffer sum under the selected registry key mode (`preserveNestedGroupNameInKey`).
   * Defaults to the cross-name reuse floor (`conditionalReuseFloorMiB`); use `totalConfiguredMiB` for the un-stripped Python PG total.
   */
  totalMaterializedMiB: number;
  mc2GovernedByCannBuffsize: boolean;
  profileRunOverlap: ProfileRunOverlapInfo;
}

/**
 * `calculate_dp_buffer_size()` from `vllm_ascend/utils.py`:
 * `max(math.ceil((dp_size + 1) * 4 / (1024 * 1024)), 50)` MiB.
 */
export function calculateDpBufferSizeMiB(dpSize: number): number {
  const safeDp = Math.max(1, dpSize);
  const int32Bytes = 4;
  const computed = Math.ceil(((safeDp + 1) * int32Bytes) / (1024 * 1024));
  return Math.max(computed, HCCL_MIN_DP_BUFFER_SIZE_MIB);
}

/**
 * `_resolve_reuse_domain(group_name)` from `patch_distributed.py`.
 */
export function resolveReuseDomain(groupName: string): string {
  const groupBaseName = groupName.split(":")[0] ?? groupName;
  if (groupBaseName.includes("eplb") || groupBaseName === "mc2") {
    return groupBaseName;
  }
  return "shared";
}

function makeKey(
  ranksSignature: string,
  bufferSizeMiB: number | null,
  reuseDomain: string,
  nestedGroupName?: string,
): string {
  if (nestedGroupName !== undefined) {
    return `hccl|${ranksSignature}|${bufferSizeMiB ?? "none"}|${reuseDomain}|group_name=${nestedGroupName}`;
  }
  return `hccl|${ranksSignature}|${bufferSizeMiB ?? "none"}|${reuseDomain}`;
}

function formatRanksSignature(ranks: readonly number[]): string {
  if (ranks.length === 0) return "[]";
  const first = ranks[0] ?? 0;
  let contiguous = ranks.length >= 3;
  if (contiguous) {
    for (let i = 1; i < ranks.length; i += 1) {
      if (ranks[i] !== first + i) {
        contiguous = false;
        break;
      }
    }
  }
  if (contiguous) {
    return `[${first}..${ranks[ranks.length - 1]}]`;
  }
  return `[${ranks.join(",")}]`;
}

interface VllmParallelStateLines {
  world: string;
  innerDpWorld: string;
  tp: string;
  etp: string;
  edp: string;
  dcp: string;
  pcp: string;
  pp: string;
  dp: string;
  ep: string;
  eplb: string;
}

const VLLM_PARALLEL_STATE_LINES: Record<"v034" | "main", VllmParallelStateLines> = {
  v034: {
    world: "L1830",
    innerDpWorld: "L2041",
    tp: "L2186",
    etp: "L2197-L2209",
    edp: "L2246",
    dcp: "L2272",
    pcp: "L2291",
    pp: "L2309",
    dp: "L2327",
    ep: "L2364",
    eplb: "L2389",
  },
  main: {
    world: "L1876",
    innerDpWorld: "L2087",
    tp: "L2232",
    etp: "L2242-L2255",
    edp: "L2302",
    dcp: "L2328",
    pcp: "L2347",
    pp: "L2365",
    dp: "L2394",
    ep: "L2431",
    eplb: "L2456",
  },
};

function getProfileRunOverlapAnchors(version: RuleVersion): readonly string[] {
  if (version === "main") {
    const c = VERIFIED_COMMITS.vllmAscendMain;
    return [
      `vllm-ascend@${c}:vllm_ascend/utils.py#L78-L81`,
      `vllm-ascend@${c}:vllm_ascend/utils.py#L1347-L1393`,
      `vllm-ascend@${c}:vllm_ascend/patch/worker/patch_distributed.py#L40-L187`,
      `vllm-ascend@${c}:vllm_ascend/worker/worker.py#L632-L661`,
      `vllm-ascend@${c}:vllm_ascend/worker/worker.py#L816-L846`,
      `vllm-ascend@${c}:vllm_ascend/worker/worker.py#L1130-L1134`,
      `vllm-ascend@${c}:vllm_ascend/worker/worker.py#L1462-L1483`,
      `vllm-ascend@${c}:vllm_ascend/_310p/worker_310p.py#L99-L112`,
      `vllm-ascend@${c}:vllm_ascend/_310p/worker_310p.py#L158-L190`,
    ];
  }
  if (version === "rfork") {
    const c = VERIFIED_COMMITS.rforkMain;
    return [
      `rfork@${c}:vllm_ascend/utils.py#L64-L68`,
      `rfork@${c}:vllm_ascend/utils.py#L1034-L1079`,
      `rfork@${c}:vllm_ascend/patch/worker/patch_distributed.py#L39-L179`,
      `rfork@${c}:vllm_ascend/worker/worker.py#L452-L481`,
      `rfork@${c}:vllm_ascend/worker/worker.py#L543-L570`,
      `rfork@${c}:vllm_ascend/worker/worker.py#L784-L798`,
      `rfork@${c}:vllm_ascend/_310p/worker_310p.py#L76-L97`,
      `rfork@${c}:vllm_ascend/_310p/worker_310p.py#L141-L152`,
    ];
  }
  const c = VERIFIED_COMMITS.vllmAscendV034;
  return [
    `vllm-ascend@${c}:vllm_ascend/utils.py#L78-L81`,
    `vllm-ascend@${c}:vllm_ascend/utils.py#L1316-L1362`,
    `vllm-ascend@${c}:vllm_ascend/patch/worker/patch_distributed.py#L40-L188`,
    `vllm-ascend@${c}:vllm_ascend/worker/worker.py#L610-L639`,
    `vllm-ascend@${c}:vllm_ascend/worker/worker.py#L792-L822`,
    `vllm-ascend@${c}:vllm_ascend/worker/worker.py#L1107-L1111`,
    `vllm-ascend@${c}:vllm_ascend/worker/worker.py#L1405-L1426`,
    `vllm-ascend@${c}:vllm_ascend/_310p/worker_310p.py#L99-L112`,
    `vllm-ascend@${c}:vllm_ascend/_310p/worker_310p.py#L158-L190`,
  ];
}

export function estimateHcclDomainMemory(
  input: HcclAccountingInput,
  version: RuleVersion = DEFAULT_RULE_VERSION,
): HcclMemoryEstimate {
  const tp = Math.max(1, input.tpSize ?? 1);
  const pp = Math.max(1, input.ppSize ?? 1);
  const dp = Math.max(1, input.dpSize ?? 1);
  const pcp = Math.max(1, input.pcpSize ?? 1);
  const dcp = Math.max(1, input.dcpSize ?? 1);
  const kvpp = Math.max(1, input.kvppSize ?? (input.enableKvpp ? tp * pcp : 1));
  const worldSize = tp * pp * dp * pcp;

  const isMain = version === "main";
  const vllmCommit = isMain ? VERIFIED_COMMITS.vllmMainVerified : VERIFIED_COMMITS.vllmV034;
  const vllmLines = isMain ? VLLM_PARALLEL_STATE_LINES.main : VLLM_PARALLEL_STATE_LINES.v034;
  const ascendRepoPrefix =
    version === "rfork"
      ? `rfork@${VERIFIED_COMMITS.rforkMain}`
      : `vllm-ascend@${isMain ? VERIFIED_COMMITS.vllmAscendMain : VERIFIED_COMMITS.vllmAscendV034}`;

  const dpBufferSizeMiB = calculateDpBufferSizeMiB(dp);
  const candidateGroups: HcclDomainEntry[] = [];

  const pushGroup = (
    groupName: string,
    bufferSizeMiB: number | null,
    ranks: readonly number[],
    source: string,
    notes: string,
    deduplicatedInto?: string,
  ): void => {
    candidateGroups.push({
      groupName,
      bufferSizeMiB,
      reuseDomain: resolveReuseDomain(groupName),
      ranksSignature: formatRanksSignature(ranks),
      rankCount: ranks.length,
      ...(deduplicatedInto !== undefined ? { deduplicatedInto } : {}),
      source,
      notes,
    });
  };

  // Canonical coordinate mapping matching vllm all_ranks shape (1, dp, pp, pcp, tp)
  const rankAt = (d: number, p: number, c: number, t: number): number => ((d * pp + p) * pcp + c) * tp + t;

  const worldRanks = Array.from({ length: worldSize }, (_, i) => i);
  const innerDpWorldRanks = Array.from({ length: tp * pp * pcp }, (_, i) => i);
  const tpRanks = Array.from({ length: tp }, (_, t) => rankAt(0, 0, 0, t));
  const ppRanks = Array.from({ length: pp }, (_, p) => rankAt(0, p, 0, 0));
  const dpRanks = Array.from({ length: dp }, (_, d) => rankAt(d, 0, 0, 0));
  const pcpRanks = Array.from({ length: pcp }, (_, c) => rankAt(0, 0, c, 0));

  const dcpRanks: number[] = [];
  if (dcp === 1) {
    dcpRanks.push(0);
  } else {
    // all_ranks.transpose(-1, -2).reshape(-1, dcp)[0] -> iterates tp first, then pcp
    const limit = Math.min(dcp, tp * pcp);
    for (let k = 0; k < limit; k += 1) {
      const t = Math.floor(k / pcp);
      const c = k % pcp;
      dcpRanks.push(rankAt(0, 0, c, t));
    }
    if (isV034OrMain(version)) {
      dcpRanks.sort((a, b) => a - b);
    }
  }

  const epRanks: number[] = [];
  for (let d = 0; d < dp; d += 1) {
    for (let c = 0; c < pcp; c += 1) {
      for (let t = 0; t < tp; t += 1) {
        epRanks.push(rankAt(d, 0, c, t));
      }
    }
  }

  pushGroup(
    "world",
    HCCL_DEFAULT_BUFFER_SIZE_MIB,
    worldRanks,
    `vllm@${vllmCommit}:vllm/distributed/parallel_state.py#${vllmLines.world}`,
    "Global world group",
  );

  if (input.hasInternalDpGroups) {
    pushGroup(
      "inner_dp_world",
      HCCL_DEFAULT_BUFFER_SIZE_MIB,
      innerDpWorldRanks,
      `vllm@${vllmCommit}:vllm/distributed/parallel_state.py#${vllmLines.innerDpWorld}`,
      "External DP / multi-DP-group inner world",
    );
  }

  pushGroup(
    "tp",
    HCCL_DEFAULT_BUFFER_SIZE_MIB,
    tpRanks,
    `vllm@${vllmCommit}:vllm/distributed/parallel_state.py#${vllmLines.tp}`,
    "Tensor parallel group",
  );

  if (input.engramEnabled) {
    const etpSize = Math.max(1, input.etpSize ?? tp);
    if (isV034OrMain(version) && etpSize === tp) {
      pushGroup(
        "etp",
        null,
        tpRanks,
        `${ascendRepoPrefix}:vllm_ascend/distributed/parallel_state.py#L106`,
        "Engram TP group (aliased directly to _TP when etp_size == tp_size; 0 additional HCCL PG)",
        "tp",
      );
    } else {
      const etpRanks: number[] = [];
      if (etpSize === tp) {
        etpRanks.push(...tpRanks);
      } else {
        const limit = Math.min(etpSize, dp * tp);
        for (let k = 0; k < limit; k += 1) {
          const d = Math.floor(k / tp);
          const t = k % tp;
          etpRanks.push(rankAt(d, 0, 0, t));
        }
      }
      const etpSource =
        isV034OrMain(version) && etpSize !== tp
          ? `${ascendRepoPrefix}:vllm_ascend/distributed/parallel_state.py#L108`
          : `vllm@${vllmCommit}:vllm/distributed/parallel_state.py#${vllmLines.etp}`;
      pushGroup("etp", HCCL_DEFAULT_BUFFER_SIZE_MIB, etpRanks, etpSource, "Engram TP group");
    }

    if (!input.engramDpSharedMemory && (!isV034OrMain(version) || dp * pcp > 1)) {
      const edpRanks: number[] = [];
      if (pcp > 1) {
        for (let d = 0; d < dp; d += 1) {
          for (let c = 0; c < pcp; c += 1) {
            edpRanks.push(rankAt(d, 0, c, 0));
          }
        }
      } else {
        edpRanks.push(...dpRanks);
      }
      const edpSource =
        version !== "rfork" && pcp > 1
          ? `${ascendRepoPrefix}:vllm_ascend/distributed/parallel_state.py#${isV034OrMain(version) ? "L135" : "L104"}`
          : `vllm@${vllmCommit}:vllm/distributed/parallel_state.py#${vllmLines.edp}`;
      pushGroup(
        "edp",
        HCCL_DEFAULT_BUFFER_SIZE_MIB,
        edpRanks,
        edpSource,
        "Engram DP group (uses gloo when dp_shared_memory=True)",
      );
    }
  }

  pushGroup(
    "dcp",
    HCCL_DEFAULT_BUFFER_SIZE_MIB,
    dcpRanks,
    `vllm@${vllmCommit}:vllm/distributed/parallel_state.py#${vllmLines.dcp}`,
    "Decode context parallel group",
  );

  pushGroup(
    "pcp",
    HCCL_DEFAULT_BUFFER_SIZE_MIB,
    pcpRanks,
    `vllm@${vllmCommit}:vllm/distributed/parallel_state.py#${vllmLines.pcp}`,
    "Prefill context parallel group",
  );

  pushGroup(
    "pp",
    HCCL_DEFAULT_BUFFER_SIZE_MIB,
    ppRanks,
    `vllm@${vllmCommit}:vllm/distributed/parallel_state.py#${vllmLines.pp}`,
    "Pipeline parallel group",
  );

  if (isMain && pp > 1) {
    pushGroup(
      "pp_single_stage",
      HCCL_DEFAULT_BUFFER_SIZE_MIB,
      [0],
      `vllm@${VERIFIED_COMMITS.vllmMainVerified}:vllm/distributed/parallel_state.py#L2376`,
      "Main-only single-rank PP stage group",
    );
  }
  if (isV034OrMain(version) && pp > 1) {
    pushGroup(
      "pp_broadcast",
      HCCL_DEFAULT_BUFFER_SIZE_MIB,
      ppRanks,
      `${ascendRepoPrefix}:vllm_ascend/worker/v2/model_runner.py#${isMain ? "L234" : "L226"}`,
      "MRV2 HCCL PP broadcast group",
    );
  }

  pushGroup(
    "dp",
    dpBufferSizeMiB,
    dpRanks,
    `vllm@${vllmCommit}:vllm/distributed/parallel_state.py#${vllmLines.dp}`,
    `DP group uses max(ceil((dp+1)*4/1MiB), 50) = ${dpBufferSizeMiB} MiB`,
  );

  if (input.isMoe) {
    pushGroup(
      "ep",
      HCCL_DEFAULT_BUFFER_SIZE_MIB,
      epRanks,
      `vllm@${vllmCommit}:vllm/distributed/parallel_state.py#${vllmLines.ep}`,
      "Expert parallel group (dp * pcp * tp)",
    );
  }

  if (input.enableEplb) {
    pushGroup(
      "eplb",
      HCCL_DEFAULT_BUFFER_SIZE_MIB,
      epRanks,
      `vllm@${vllmCommit}:vllm/distributed/parallel_state.py#${vllmLines.eplb}`,
      "EPLB group (reuse_domain='eplb', not shared)",
    );
  }

  const mc2Line = version === "rfork" ? "L87" : "L196";
  pushGroup(
    "mc2",
    null,
    epRanks,
    `${ascendRepoPrefix}:vllm_ascend/distributed/parallel_state.py#${mc2Line}`,
    "MC2 group returns pg_options=None and is governed by CANN HCCL_BUFFSIZE",
  );

  if (version === "rfork" && input.dynamicEplb) {
    pushGroup(
      "dynamic_eplb",
      HCCL_DYNAMIC_EPLB_BUFFER_SIZE_MIB,
      epRanks,
      `${ascendRepoPrefix}:vllm_ascend/distributed/parallel_state.py#L91`,
      "Dynamic EPLB group (100 MiB, reuse_domain='dynamic_eplb')",
    );
  }

  if (kvpp > 1 && version !== "rfork") {
    const kvppRanks = Array.from({ length: Math.min(kvpp, pcp * tp) }, (_, i) => i);
    pushGroup(
      "kvpp",
      HCCL_DEFAULT_BUFFER_SIZE_MIB,
      kvppRanks,
      `${ascendRepoPrefix}:vllm_ascend/distributed/parallel_state.py#L151`,
      "KV layer parallel group",
    );
  }

  if (input.kvRole === "kv_producer") {
    let pTp0Ranks: number[] | null = null;
    if (
      input.decodeTpSize !== undefined &&
      input.decodeTpSize > 0 &&
      tp > input.decodeTpSize &&
      tp % input.decodeTpSize === 0
    ) {
      const decodeTp = input.decodeTpSize;
      const pdTpRatio = Math.floor(tp / decodeTp);
      const hKv = input.numKvHeads && input.numKvHeads > 0 ? input.numKvHeads : tp;
      const numHeadReplica = tp >= hKv ? Math.floor(tp / hKv) : 1;
      const pdHeadRatio = Math.floor(Math.min(tp, hKv) / Math.min(decodeTp, hKv));
      if (pdHeadRatio > 1) {
        if (numHeadReplica <= 1) {
          pTp0Ranks = Array.from({ length: pdTpRatio }, (_, i) => i);
        } else {
          const remoteTpSize = Math.max(1, Math.floor(tp / pdTpRatio));
          const alltoallGroupSize = Math.max(1, Math.floor(tp / numHeadReplica / remoteTpSize));
          pTp0Ranks = Array.from({ length: alltoallGroupSize }, (_, i) => i * numHeadReplica);
        }
      }
    } else if ((input.pdHeadRatio ?? 1) > 1) {
      const subTp = Math.max(1, Math.min(tp, Math.floor(input.pdHeadRatio ?? 1)));
      pTp0Ranks = Array.from({ length: subTp }, (_, i) => i);
    }
    if (pTp0Ranks && pTp0Ranks.length > 0) {
      const pTpLine = version === "rfork" ? "L73" : "L182";
      pushGroup(
        "p_tp_0",
        HCCL_DEFAULT_BUFFER_SIZE_MIB,
        pTp0Ranks,
        `${ascendRepoPrefix}:vllm_ascend/distributed/parallel_state.py#${pTpLine}`,
        "PD producer sub-TP group",
      );
    }
  }

  // Fine-grained TP slices along DP axis: stage_ranks[0:group_size, 0] -> stride pcp * tp
  // Upstream caches fine-grained TP process groups by `group_size` (`_group_cache`), so same-sized
  // module TP fields reuse the first created PG without calling `init_model_parallel_group` again.
  const buildFineGrainedDpAxisRanks = (size: number): number[] => {
    const clamped = Math.max(1, Math.min(dp, size));
    return Array.from({ length: clamped }, (_, d) => rankAt(d, 0, 0, 0));
  };

  if (isV034OrMain(version)) {
    const seenFineGrainedSizes = new Set<number>();
    const fineGrainedSpecs: readonly [number | undefined, string, string, string][] = [
      [input.oprojTensorParallelSize, "otp", "L229-L230", "Fine-grained o_proj TP group (DP-axis slice)"],
      [
        input.lmheadTensorParallelSize,
        "lmheadtp",
        "L231-L232",
        "Fine-grained lm_head TP group (DP-axis slice)",
      ],
      [
        input.embeddingTensorParallelSize,
        "emtp",
        "L233-L234",
        "Fine-grained embedding TP group (DP-axis slice)",
      ],
      [input.mlpTensorParallelSize, "mlptp", "L235-L236", "Fine-grained MLP TP group (DP-axis slice)"],
      [
        input.sharedExpertTensorParallelSize,
        "shared_expert_tp",
        "L237-L238",
        "Fine-grained shared-expert TP group (DP-axis slice)",
      ],
      [
        input.qkvIprojTensorParallelSize,
        "qkv_iproj_tp",
        "L239-L240",
        "Fine-grained QKV/iproj TP group (DP-axis slice)",
      ],
      [
        input.gprojTensorParallelSize,
        "gproj_tp",
        "L241-L242",
        "Fine-grained g_proj TP group (DP-axis slice)",
      ],
    ];
    for (const [rawSize, groupName, lineRef, notes] of fineGrainedSpecs) {
      const size = rawSize ?? 0;
      if (size > 1 && !seenFineGrainedSizes.has(size)) {
        seenFineGrainedSizes.add(size);
        pushGroup(
          groupName,
          HCCL_DEFAULT_BUFFER_SIZE_MIB,
          buildFineGrainedDpAxisRanks(size),
          `${ascendRepoPrefix}:vllm_ascend/distributed/parallel_state.py#${lineRef}`,
          notes,
        );
      }
    }
  } else {
    if ((input.oprojTensorParallelSize ?? 0) > 0) {
      pushGroup(
        "otp",
        HCCL_DEFAULT_BUFFER_SIZE_MIB,
        buildFineGrainedDpAxisRanks(input.oprojTensorParallelSize ?? 1),
        `${ascendRepoPrefix}:vllm_ascend/distributed/parallel_state.py#L127-L128`,
        "Fine-grained o_proj TP group (DP-axis slice)",
      );
    }
    if ((input.mlpTensorParallelSize ?? 0) > 0) {
      pushGroup(
        "mlptp",
        HCCL_DEFAULT_BUFFER_SIZE_MIB,
        buildFineGrainedDpAxisRanks(input.mlpTensorParallelSize ?? 1),
        `${ascendRepoPrefix}:vllm_ascend/distributed/parallel_state.py#L133-L134`,
        "Fine-grained MLP TP group (DP-axis slice)",
      );
    }
  }

  if (worldSize > 1 && input.sleepModeExtraCleanup && version !== "rfork") {
    pushGroup(
      "sleep_lifecycle_anchor",
      HCCL_SLEEP_LIFECYCLE_ANCHOR_BUFFER_SIZE_MIB,
      worldRanks,
      `${ascendRepoPrefix}:vllm_ascend/device_allocator/sleep_mem_optimized.py#L171-L176`,
      "Lazy sleep lifecycle anchor group (1 MiB)",
    );
  }

  const netloaderLine = version === "rfork" ? "L282" : "L563";
  if (input.netloaderEnabled) {
    pushGroup(
      "netloader",
      HCCL_DEFAULT_BUFFER_SIZE_MIB,
      worldRanks,
      `${ascendRepoPrefix}:vllm_ascend/model_loader/netloader/netloader.py#${netloaderLine}`,
      "NetLoader weight streaming group",
    );
  }
  if (input.netloaderDraftEnabled) {
    pushGroup(
      "netloader_draft",
      HCCL_DEFAULT_BUFFER_SIZE_MIB,
      worldRanks,
      `${ascendRepoPrefix}:vllm_ascend/model_loader/netloader/netloader.py#${netloaderLine}`,
      "NetLoader draft weight streaming group",
    );
  }

  // Deduplicate via _HCCL_PG_REGISTRY key:
  // Note: create_hccl_pg_options(group_name) writes nested Options.hccl_config["group_name"],
  // which _hccl_pg_registry.py freezes into options_key unless stripped.
  const preserveGroupName = Boolean(input.preserveNestedGroupNameInKey);
  const seen = new Map<string, HcclDomainEntry>();
  const seenConditionalReuse = new Map<string, HcclDomainEntry>();
  const logicalGroups: HcclDomainEntry[] = [];
  const uniqueMaterializedGroups: HcclDomainEntry[] = [];
  let configuredGroupCount = 0;
  let totalConfiguredMiB = 0;
  let activeMultiRankConfiguredMiB = 0;
  let conditionalReuseLowerBoundMiB = 0;

  for (const entry of candidateGroups) {
    if (entry.bufferSizeMiB === null) {
      logicalGroups.push(entry);
      continue;
    }
    configuredGroupCount += 1;
    totalConfiguredMiB += entry.bufferSizeMiB;
    if ((entry.rankCount ?? 1) > 1) {
      activeMultiRankConfiguredMiB += entry.bufferSizeMiB;
    }

    const condKey = makeKey(entry.ranksSignature, entry.bufferSizeMiB, entry.reuseDomain);
    if (!seenConditionalReuse.has(condKey) || entry.groupName === "pp_broadcast") {
      seenConditionalReuse.set(condKey, entry);
      conditionalReuseLowerBoundMiB += entry.bufferSizeMiB;
    }

    const key = makeKey(
      entry.ranksSignature,
      entry.bufferSizeMiB,
      entry.reuseDomain,
      preserveGroupName ? entry.groupName : undefined,
    );
    const existing = seen.get(key);
    if (existing && entry.groupName !== "pp_broadcast") {
      logicalGroups.push({
        ...entry,
        deduplicatedInto: existing.groupName,
      });
    } else {
      seen.set(key, entry);
      logicalGroups.push(entry);
      uniqueMaterializedGroups.push(entry);
    }
  }

  const totalMaterializedMiB = uniqueMaterializedGroups.reduce((sum, g) => sum + (g.bufferSizeMiB ?? 0), 0);

  return {
    version,
    dpBufferSizeMiB,
    logicalGroups,
    uniqueMaterializedGroups,
    deduplicatedGroupCount: logicalGroups.filter((g) => g.deduplicatedInto !== undefined).length,
    configuredGroupCount,
    totalConfiguredMiB,
    activeMultiRankConfiguredMiB,
    conditionalReuseLowerBoundMiB,
    conditionalReuseFloorMiB: conditionalReuseLowerBoundMiB,
    nestedGroupNamePreventsCrossNameReuse: totalConfiguredMiB > conditionalReuseLowerBoundMiB,
    totalMaterializedMiB,
    mc2GovernedByCannBuffsize: true,
    profileRunOverlap: {
      alreadyIncludedInProfileRun: true,
      initSnapshotPrecedesDistributedInit: true,
      underestimationSafetyBufferMiB: HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB,
      nonTorchMemoryNote:
        "NPUWorker._init_device captures init_snapshot BEFORE _init_worker_distributed_environment(), and profile_run() runs dummy forward passes (plus MC2 warmup) to materialize HCCL buffers; create_hccl_pg_options writes nested hccl_config.group_name (so Python configured fields sum higher than the conditional cross-name reuse lower bound), and measured residency ALREADY lands inside profile_result.non_kv_cache_memory (never double-count in log reconciliation; worker.py also reserves 150 MiB safety buffer).",
      anchors: getProfileRunOverlapAnchors(version),
    },
  };
}
