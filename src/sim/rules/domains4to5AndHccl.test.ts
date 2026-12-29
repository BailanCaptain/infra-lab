import { describe, expect, it } from "vitest";
import {
  calculateDpBufferSizeMiB,
  classifyEnvVar,
  DOCS_ONLY_UNKNOWN_ASCEND_VARS,
  DOCS_ONLY_UNKNOWN_HCCL_VARS,
  estimateHcclDomainMemory,
  evaluateDomain4Rules,
  evaluateDomain5Rules,
  HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB,
  resolveReuseDomain,
} from "./index";

describe("Domain 4: CP Three Routes & PD Disaggregation Constraints", () => {
  it("flags Ulysses/Ring as architectural only and enforces PCP FULL cudagraph exclusion", () => {
    const ulysses = evaluateDomain4Rules({ cpRoute: "ulysses" }, "v0.34.0");
    expect(ulysses.some((m) => m.ruleId === "d4-ulysses-ring-no-runtime-flags")).toBe(true);

    const pcpNoMrv2 = evaluateDomain4Rules(
      { pcpSize: 2, useV2ModelRunner: false, cudagraphMode: "FULL" },
      "v0.34.0",
    );
    expect(pcpNoMrv2.some((m) => m.message.includes("VLLM_USE_V2_MODEL_RUNNER"))).toBe(false);
    expect(
      pcpNoMrv2.some((m) => m.ruleId === "d4-pcp-full-cudagraph-unsupported" && m.judgment === "error"),
    ).toBe(true);
  });

  it.each(["v0.34.0", "main"] as const)("has no legacy DSA-CP runner gate on %s", (version) => {
    expect(evaluateDomain4Rules({ enableDsaCp: true, useV2ModelRunner: true }, version)).toEqual([]);
  });

  it("enforces PCP + DCP sizing and GQA/MQA divisibility", () => {
    const badGqa = evaluateDomain4Rules(
      { tpSize: 4, pcpSize: 2, dcpSize: 4, useV2ModelRunner: true, useMla: false, numKvHeads: 2 },
      "v0.34.0",
    );
    expect(badGqa.some((m) => m.ruleId === "d4-pcp-dcp-sizing" && m.judgment === "error")).toBe(true);

    const validMla = evaluateDomain4Rules(
      { tpSize: 4, pcpSize: 2, dcpSize: 8, useV2ModelRunner: true, useMla: true },
      "v0.34.0",
    );
    expect(validMla.some((m) => m.ruleId === "d4-pcp-dcp-sizing")).toBe(false);

    // v0.34.0 & main: _validate_target_dcp_config rejects DCP > 1 for ALL GQA/MQA models (even when TP % numKvHeads == 0 & kvReplicas % dcp == 0)
    for (const ver of ["v0.34.0", "main"] as const) {
      const gqaDcp2 = evaluateDomain4Rules(
        { tpSize: 8, pcpSize: 1, dcpSize: 2, useMla: false, numAttentionHeads: 32, numKvHeads: 4 },
        ver,
      );
      expect(gqaDcp2.some((m) => m.ruleId === "d4-pcp-dcp-sizing" && m.judgment === "error")).toBe(true);
      expect(gqaDcp2.some((m) => m.message.includes("MLA") && m.message.includes("SFA"))).toBe(true);

      const sfaDcp2 = evaluateDomain4Rules(
        {
          tpSize: 8,
          pcpSize: 1,
          dcpSize: 2,
          useMla: false,
          usesSfaSparse: true,
          numAttentionHeads: 32,
          numKvHeads: 4,
        },
        ver,
      );
      expect(sfaDcp2.some((m) => m.ruleId === "d4-pcp-dcp-sizing")).toBe(false);
    }

    // GQA (tp // numKvHeads) % dcp !== 0: 48Q / 4KV at TP=24 (kvReplicas=6) with DCP=4 -> 6 % 4 !== 0 -> error
    const nonDivisibleKvReplica = evaluateDomain4Rules(
      { tpSize: 24, pcpSize: 1, dcpSize: 4, useMla: false, numAttentionHeads: 48, numKvHeads: 4 },
      "v0.34.0",
    );
    expect(
      nonDivisibleKvReplica.some((m) => m.ruleId === "d4-pcp-dcp-sizing" && m.judgment === "error"),
    ).toBe(true);

    // Non-divisible Q heads & KV heads BEFORE floor(tp / numKvHeads):
    // Qwen3-30B-A3B (32 Q / 4 KV) at TP=10, DCP=2 MUST be caught as an error instead of masked by floor(10/4)=2!
    const qwen30bTp10Dcp2 = evaluateDomain4Rules(
      { tpSize: 10, pcpSize: 1, dcpSize: 2, useMla: false, numAttentionHeads: 32, numKvHeads: 4 },
      "v0.34.0",
    );
    expect(qwen30bTp10Dcp2.some((m) => m.ruleId === "d4-pcp-dcp-sizing" && m.judgment === "error")).toBe(
      true,
    );

    // Even when Q heads divide TP (40 Q / 4 KV at TP=10, DCP=2), 10 % 4 !== 0 must STILL be caught before floor(10/4)=2!
    const kvNonDivisibleTp10 = evaluateDomain4Rules(
      { tpSize: 10, pcpSize: 1, dcpSize: 2, useMla: false, numAttentionHeads: 40, numKvHeads: 4 },
      "v0.34.0",
    );
    expect(kvNonDivisibleTp10.some((m) => m.ruleId === "d4-pcp-dcp-sizing" && m.judgment === "error")).toBe(
      true,
    );

    // Conversely when KV heads divide TP (40 Q / 4 KV at TP=16, DCP=2), 40 % 16 !== 0 must ALSO be caught!
    const qNonDivisibleTp16 = evaluateDomain4Rules(
      { tpSize: 16, pcpSize: 1, dcpSize: 2, useMla: false, numAttentionHeads: 40, numKvHeads: 4 },
      "v0.34.0",
    );
    expect(qNonDivisibleTp16.some((m) => m.ruleId === "d4-pcp-dcp-sizing" && m.judgment === "error")).toBe(
      true,
    );

    // R2.4: KV head indivisibility (24 Q / 3 KV at TP=4, PCP=2, DCP=1 with MRV2) MUST be caught even when dcp === 1!
    const kvIndivisibleDcp1 = evaluateDomain4Rules(
      {
        tpSize: 4,
        pcpSize: 2,
        dcpSize: 1,
        useV2ModelRunner: true,
        useMla: false,
        numAttentionHeads: 24,
        numKvHeads: 3,
      },
      "v0.34.0",
    );
    expect(kvIndivisibleDcp1.some((m) => m.ruleId === "d4-pcp-dcp-sizing" && m.judgment === "error")).toBe(
      true,
    );

    // Missing mandatory kv_role when kv_connector is set -> error citing L135-L145
    const missingRole = evaluateDomain4Rules({ kvConnector: "MooncakeConnectorV1" }, "v0.34.0");
    const missingRoleMatch = missingRole.find(
      (m) => m.ruleId === "d4-kv-connector-missing-kv-role" && m.judgment === "error",
    );
    expect(missingRoleMatch).toBeDefined();
    expect(missingRoleMatch?.sources).toContain("vllm@62d4bc3c:vllm/config/kv_transfer.py#L135-L145");

    // Case-sensitive kv_role literal check: uppercase "KV_PRODUCER" must also error citing L135-L145
    const upperRole = evaluateDomain4Rules(
      { kvConnector: "MooncakeConnectorV1", kvRole: "KV_PRODUCER" as unknown as "kv_producer" },
      "v0.34.0",
    );
    const upperRoleMatch = upperRole.find(
      (m) => m.ruleId === "d4-kv-connector-missing-kv-role" && m.judgment === "error",
    );
    expect(upperRoleMatch).toBeDefined();
    expect(upperRoleMatch?.sources).toContain("vllm@62d4bc3c:vllm/config/kv_transfer.py#L135-L145");
  });

  it("enforces MooncakeConnectorV1 D-node PP=1, PCP=1, TP_P%TP_D==0, and GQA+C8 rules", () => {
    const dNodeBad = evaluateDomain4Rules(
      {
        kvConnector: "MooncakeConnectorV1",
        kvRole: "kv_consumer",
        ppSize: 2,
        pcpSize: 2,
        useV2ModelRunner: true,
        prefillTpSize: 8,
        decodeTpSize: 3,
        enableC8Quant: true,
        useMla: false,
      },
      "v0.34.0",
    );
    expect(dNodeBad.some((m) => m.ruleId === "d4-mooncake-decode-pp-eq-1")).toBe(true);
    expect(dNodeBad.some((m) => m.ruleId === "d4-mooncake-decode-pcp-eq-1")).toBe(true);
    expect(dNodeBad.some((m) => m.ruleId === "d4-mooncake-pp-pcp-mutex")).toBe(true);
    expect(dNodeBad.some((m) => m.ruleId === "d4-mooncake-tp-p-divisible-tp-d")).toBe(true);
    expect(dNodeBad.some((m) => m.ruleId === "d4-mooncake-gqa-c8-forbidden")).toBe(true);

    const layerwiseOk = evaluateDomain4Rules(
      {
        kvConnector: "MooncakeLayerwiseConnector",
        kvRole: "kv_consumer",
        ppSize: 1,
        pcpSize: 1,
        prefillTpSize: 8,
        decodeTpSize: 4,
        enableC8Quant: true,
        useMla: false,
      },
      "v0.34.0",
    );
    expect(layerwiseOk.length).toBe(0);
  });

  it("enforces recompute_scheduler_enable and sparse_kv_offload_config D-node rules", () => {
    const pNode = evaluateDomain4Rules({ recomputeSchedulerEnable: true, kvRole: "kv_producer" }, "v0.34.0");
    expect(
      pNode.some(
        (m) => m.ruleId === "d4-recompute-scheduler-p-node-disable" && m.judgment === "silent-rewrite",
      ),
    ).toBe(true);

    const kvBoth = evaluateDomain4Rules({ recomputeSchedulerEnable: true, kvRole: "kv_both" }, "v0.34.0");
    expect(
      kvBoth.some((m) => m.ruleId === "d4-recompute-scheduler-non-d-node-error" && m.judgment === "error"),
    ).toBe(true);

    const fgTp = evaluateDomain4Rules(
      { oprojTensorParallelSize: 2, recomputeSchedulerEnable: false },
      "v0.34.0",
    );
    expect(fgTp.some((m) => m.ruleId === "d4-finegrained-tp-requires-recompute")).toBe(true);

    const sparseOffload = evaluateDomain4Rules(
      { sparseKvOffloadEnabled: true, hardwareFamily: "A5", ppSize: 2, kvRole: "kv_producer" },
      "v0.34.0",
    );
    expect(
      sparseOffload.some((m) => m.ruleId === "d4-sparse-kv-offload-constraints" && m.judgment === "error"),
    ).toBe(true);
  });
});

describe("Domain 5: Graph Compilation, Scheduler Overrides, RLConfig & P1-4 #2 Env Vars", () => {
  it("enforces FA3 PIECEWISE requirement and 950 custom_ops version diff", () => {
    const fa3 = evaluateDomain5Rules(
      { attentionBackend: "FA3", cudagraphMode: "FULL_DECODE_ONLY" },
      "v0.34.0",
    );
    expect(fa3.some((m) => m.ruleId === "d5-fa3-full-decode-only-error" && m.judgment === "error")).toBe(
      true,
    );

    const a5V034 = evaluateDomain5Rules({ hardwareFamily: "A5" }, "v0.34.0");
    expect(
      a5V034.find((m) => m.ruleId === "d5-950-custom-ops-enabled-main")?.effectiveMutation
        ?.runtimeCustomOpsEnabled,
    ).toBe(true);

    const a5Main = evaluateDomain5Rules({ hardwareFamily: "A5" }, "main");
    expect(
      a5Main.find((m) => m.ruleId === "d5-950-custom-ops-enabled-main")?.effectiveMutation
        ?.runtimeCustomOpsEnabled,
    ).toBe(true);
  });

  it("models static_kernel / super_kernel / npugraph_ex interactions across chips and graph modes", () => {
    const omittedSuper = evaluateDomain5Rules(
      {
        hardwareFamily: "A3",
        enableNpugraphEx: true,
        enableStaticKernel: true,
        cudagraphMode: "FULL_DECODE_ONLY",
      },
      "v0.34.0",
    );
    expect(
      omittedSuper.find((m) => m.ruleId === "d5-static-kernel-defaults-super-kernel")?.effectiveMutation
        ?.enableSuperKernel,
    ).toBe(true);
    expect(omittedSuper.some((m) => m.ruleId === "d5-graph-mode-resets-npugraph-ex")).toBe(false);

    const downgrade310P = evaluateDomain5Rules(
      { hardwareFamily: "310P", enableNpugraphEx: true, enableStaticKernel: true },
      "v0.34.0",
    );
    expect(
      downgrade310P.some(
        (m) => m.ruleId === "d5-310p-npugraph-ex-downgrade" && m.judgment === "silent-rewrite",
      ),
    ).toBe(true);

    const soloSuper = evaluateDomain5Rules(
      { hardwareFamily: "A3", enableNpugraphEx: true, enableStaticKernel: false, enableSuperKernel: true },
      "v0.34.0",
    );
    expect(
      soloSuper.some((m) => m.ruleId === "d5-solo-super-or-static-kernel-error" && m.judgment === "error"),
    ).toBe(true);

    const piecewisePreserved = evaluateDomain5Rules(
      {
        hardwareFamily: "A3",
        enableNpugraphEx: true,
        enableStaticKernel: true,
        enableSuperKernel: true,
        cudagraphMode: "FULL_AND_PIECEWISE",
      },
      "v0.34.0",
    );
    expect(piecewisePreserved.some((m) => m.ruleId === "d5-graph-mode-resets-npugraph-ex")).toBe(false);

    const noneReset = evaluateDomain5Rules(
      {
        hardwareFamily: "A3",
        enableNpugraphEx: true,
        enableStaticKernel: true,
        enableSuperKernel: true,
        cudagraphMode: "NONE",
      },
      "v0.34.0",
    );
    expect(noneReset.some((m) => m.ruleId === "d5-graph-mode-resets-npugraph-ex")).toBe(true);

    const fullPreserved = evaluateDomain5Rules(
      {
        hardwareFamily: "A3",
        enableNpugraphEx: true,
        enableStaticKernel: true,
        enableSuperKernel: true,
        cudagraphMode: "FULL",
      },
      "v0.34.0",
    );
    expect(fullPreserved.some((m) => m.ruleId === "d5-graph-mode-resets-npugraph-ex")).toBe(false);
  });

  it("models scheduler override chain and RLConfig allocator/NZ mutations", () => {
    const schedV034 = evaluateDomain5Rules(
      {
        kvRole: "kv_consumer",
        recomputeSchedulerEnable: true,
        batchJobSchedEnabled: true,
      },
      "v0.34.0",
    );
    expect(
      schedV034.find((m) => m.ruleId === "d5-scheduler-override-chain-main")?.effectiveMutation
        ?.effectiveSchedulerCls,
    ).toBe("BatchJobAwareScheduler");

    // rfork: no dyntra_lb in platform.py#L671-L719, so dyntraLbEnabled does not trigger override chain
    expect(
      evaluateDomain5Rules({ dyntraLbEnabled: true, batchJobSchedEnabled: true }, "rfork").some(
        (m) => m.ruleId === "d5-scheduler-override-chain-v030",
      ),
    ).toBe(false);
    expect(
      evaluateDomain5Rules({ dyntraLbEnabled: true, profilingChunkEnabled: true }, "rfork").some(
        (m) => m.ruleId === "d5-scheduler-override-chain-v030",
      ),
    ).toBe(false);

    const schedRfork = evaluateDomain5Rules(
      {
        kvRole: "kv_consumer",
        recomputeSchedulerEnable: true,
        profilingChunkEnabled: true,
        batchJobSchedEnabled: true,
      },
      "rfork",
    );
    const schedRforkMatch = schedRfork.find((m) => m.ruleId === "d5-scheduler-override-chain-v030");
    expect(schedRforkMatch?.effectiveMutation?.effectiveSchedulerCls).toBe("BatchJobAwareScheduler");
    expect(schedRforkMatch?.sources).toEqual(["rfork@3284850b:vllm_ascend/platform.py#L671-L719"]);

    const schedDyntraV034 = evaluateDomain5Rules(
      { dyntraLbEnabled: true, batchJobSchedEnabled: true },
      "v0.34.0",
    );
    const schedDyntraV034Match = schedDyntraV034.find((m) => m.ruleId === "d5-scheduler-override-chain-main");
    expect(schedDyntraV034Match).toBeDefined();
    expect(schedDyntraV034Match?.sources.every((s) => s.startsWith("vllm-ascend@4fdaeb39:"))).toBe(true);

    const schedMain = evaluateDomain5Rules(
      {
        kvRole: "kv_consumer",
        recomputeSchedulerEnable: true,
        batchJobSchedEnabled: true,
      },
      "main",
    );
    expect(
      schedMain.find((m) => m.ruleId === "d5-scheduler-override-chain-main")?.effectiveMutation
        ?.effectiveSchedulerCls,
    ).toBe("BatchJobAwareScheduler");

    const rl = evaluateDomain5Rules(
      {
        rlEnabled: true,
        enableSleepMode: true,
        weightNzMode: 1,
        pytorchNpuAllocConf: "page_size:1g,expandable_segments:True",
      },
      "v0.34.0",
    );
    const rlMatch = rl.find((m) => m.ruleId === "d5-rl-config-disables-nz-and-expandable-segments");
    expect(rlMatch?.effectiveMutation?.weightNzMode).toBe(0);
    expect(rlMatch?.effectiveMutation?.pytorchNpuAllocConf).toBe("page_size:1g");
  });

  it("P1-4 #2: classifies HCCL_BUFFSIZE_EP and all docs-only HCCL/ASCEND vars as 'unknown' (never 'error')", () => {
    const buffsizeEp = classifyEnvVar("HCCL_BUFFSIZE_EP", "v0.34.0");
    expect(buffsizeEp.judgment).toBe("unknown");
    expect(buffsizeEp.ruleJudgment).toBe("unknown");
    expect(buffsizeEp.evidenceLevel).toBe("I");

    for (const v of [...DOCS_ONLY_UNKNOWN_HCCL_VARS, ...DOCS_ONLY_UNKNOWN_ASCEND_VARS]) {
      const res = classifyEnvVar(v, "v0.34.0");
      expect(res.ruleJudgment).toBe("unknown");
      expect(res.evidenceLevel).toBe("I");
    }

    expect(classifyEnvVar("ASCEND_BUFFER_POOL", "v0.34.0").judgment).toBe("known-read");
    expect(classifyEnvVar("ASCEND_BUFFER_POOL", "main").judgment).toBe("known-read");
    expect(classifyEnvVar("HCCL_BUFFSIZE", "v0.34.0").judgment).toBe("known-read");

    const envMatches = evaluateDomain5Rules({ envVars: { HCCL_BUFFSIZE_EP: "2048" } }, "v0.34.0");
    expect(envMatches).toHaveLength(1);
    expect(envMatches[0]?.judgment).toBe("unknown");
    expect(envMatches[0]?.evidenceLevel).toBe("I");
  });
});

describe("P1-4 #3: Full HCCL Domain Accounting & profile_run Overlap", () => {
  it("computes DP buffer formula max(ceil((dp+1)*4 / 1MiB), 50) and reuse domains", () => {
    expect(calculateDpBufferSizeMiB(1)).toBe(50);
    expect(calculateDpBufferSizeMiB(128)).toBe(50);
    expect(calculateDpBufferSizeMiB(20_000_000)).toBe(77);

    expect(resolveReuseDomain("mc2")).toBe("mc2");
    expect(resolveReuseDomain("eplb")).toBe("eplb");
    expect(resolveReuseDomain("dynamic_eplb")).toBe("dynamic_eplb");
    expect(resolveReuseDomain("tp:0")).toBe("shared");
  });

  it("deduplicates shared HCCL groups, includes 100/1 MiB & main domains, and documents profile_run overlap", () => {
    // When tp=8, pp=1, dp=1, pcp=1, dcp=1: world/tp/ep share identical ranks [0..7] -> deduplicated
    const singleNodeMoE = estimateHcclDomainMemory(
      { tpSize: 8, ppSize: 1, dpSize: 1, isMoe: true, dynamicEplb: true, sleepModeExtraCleanup: true },
      "v0.34.0",
    );
    expect(singleNodeMoE.deduplicatedGroupCount).toBeGreaterThan(0);
    expect(singleNodeMoE.logicalGroups.find((g) => g.groupName === "tp")?.deduplicatedInto).toBe("world");
    expect(singleNodeMoE.logicalGroups.find((g) => g.groupName === "mc2")?.bufferSizeMiB).toBeNull();
    expect(singleNodeMoE.logicalGroups.some((g) => g.groupName === "dynamic_eplb")).toBe(false);
    const fork = estimateHcclDomainMemory({ dynamicEplb: true }, "rfork");
    expect(fork.logicalGroups.find((g) => g.groupName === "dynamic_eplb")?.bufferSizeMiB).toBe(100);
    expect(
      singleNodeMoE.logicalGroups.find((g) => g.groupName === "sleep_lifecycle_anchor")?.bufferSizeMiB,
    ).toBe(1);
    expect(singleNodeMoE.mc2GovernedByCannBuffsize).toBe(true);
    expect(singleNodeMoE.profileRunOverlap.alreadyIncludedInProfileRun).toBe(true);
    expect(singleNodeMoE.profileRunOverlap.initSnapshotPrecedesDistributedInit).toBe(true);
    expect(singleNodeMoE.profileRunOverlap.underestimationSafetyBufferMiB).toBe(
      HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB,
    );
    expect(
      singleNodeMoE.profileRunOverlap.anchors.some((a) => a.includes("vllm_ascend/_310p/worker_310p.py")),
    ).toBe(true);

    const releasePp = estimateHcclDomainMemory({ tpSize: 8, ppSize: 2 }, "v0.34.0");
    expect(releasePp.logicalGroups.find((g) => g.groupName === "pp_broadcast")?.source).toContain(
      "4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L226",
    );
    expect(releasePp.logicalGroups.some((g) => g.groupName === "pp_single_stage")).toBe(false);
    const mainPp = estimateHcclDomainMemory(
      { tpSize: 8, ppSize: 2, dpSize: 2, isMoe: true, qkvIprojTensorParallelSize: 4 },
      "main",
    );
    expect(mainPp.logicalGroups.some((g) => g.groupName === "pp_broadcast")).toBe(true);
    expect(mainPp.logicalGroups.some((g) => g.groupName === "pp_single_stage")).toBe(true);
    expect(mainPp.logicalGroups.some((g) => g.groupName === "qkv_iproj_tp")).toBe(true);
    expect(mainPp.logicalGroups.find((g) => g.groupName === "world")?.source).toContain(
      "65ada0c4:vllm/distributed/parallel_state.py#L1876",
    );
    expect(mainPp.logicalGroups.find((g) => g.groupName === "tp")?.source).toContain(
      "65ada0c4:vllm/distributed/parallel_state.py#L2232",
    );
    expect(mainPp.logicalGroups.find((g) => g.groupName === "mc2")?.source).toContain(
      "d9945916:vllm_ascend/distributed/parallel_state.py#L196",
    );
  });

  it("remediates P1/P2/P3 findings in Domain 4, Domain 5, and HCCL rank-set deduplication", () => {
    // HCCL dedup 1: single-rank [0] groups pp/pcp/dcp deduplicate under shared -> 451 MiB
    const singleRankDedup = estimateHcclDomainMemory(
      {
        tpSize: 8,
        ppSize: 1,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        isMoe: true,
        dynamicEplb: true,
        sleepModeExtraCleanup: true,
      },
      "v0.34.0",
    );
    expect(singleRankDedup.logicalGroups.find((g) => g.groupName === "dcp")?.ranksSignature).toBe("[0]");
    expect(singleRankDedup.logicalGroups.find((g) => g.groupName === "pcp")?.deduplicatedInto).toBe("dcp");
    expect(singleRankDedup.logicalGroups.find((g) => g.groupName === "pp")?.deduplicatedInto).toBe("dcp");
    expect(singleRankDedup.totalMaterializedMiB).toBe(451);

    // HCCL dedup 2: dcp == tp deduplicates into tp
    const dcpEqTp = estimateHcclDomainMemory(
      { tpSize: 2, ppSize: 1, dpSize: 4, pcpSize: 1, dcpSize: 2 },
      "v0.34.0",
    );
    expect(dcpEqTp.logicalGroups.find((g) => g.groupName === "dcp")?.ranksSignature).toBe("[0,1]");
    expect(dcpEqTp.logicalGroups.find((g) => g.groupName === "dcp")?.deduplicatedInto).toBe("tp");

    // HCCL dedup 3: fine-grained DP-axis otp uses [0, 2] and does NOT deduplicate into tp [0, 1]
    const otpDpStride = estimateHcclDomainMemory(
      { tpSize: 2, ppSize: 1, dpSize: 2, oprojTensorParallelSize: 2 },
      "v0.34.0",
    );
    const otpGroup = otpDpStride.logicalGroups.find((g) => g.groupName === "otp");
    expect(otpGroup?.ranksSignature).toBe("[0,2]");
    expect(otpGroup?.deduplicatedInto).toBeUndefined();

    // Domain 4 P1/P2/P3: rfork & main DSA-CP scope, rfork finegrained_tp, pcp==1 SFA indexer, numKvHeads=0, MHA C8, DSpark/topk
    expect(
      evaluateDomain4Rules({ enableDsaCp: true, pcpSize: 2, useV2ModelRunner: true }, "main"),
    ).toHaveLength(0);
    expect(
      evaluateDomain4Rules({ enableDsaCp: true, pcpSize: 2, useV2ModelRunner: true }, "rfork").some(
        (m) => m.ruleId === "d4-dsa-cp-mrv2-v030" || m.ruleId === "d4-dsa-cp-pcp-mutex",
      ),
    ).toBe(false);

    const rforkEmbedTp = evaluateDomain4Rules(
      { embeddingTensorParallelSize: 2, recomputeSchedulerEnable: false },
      "rfork",
    );
    expect(rforkEmbedTp.some((m) => m.ruleId === "d4-finegrained-tp-requires-recompute")).toBe(true);
    expect(
      evaluateDomain4Rules({ mlpTensorParallelSize: 2, recomputeSchedulerEnable: false }, "rfork"),
    ).toHaveLength(0);

    const sfaPcp1 = evaluateDomain4Rules(
      { tpSize: 8, pcpSize: 1, dcpSize: 4, useMla: true, sfaDcpReplicatedIndexer: true },
      "v0.34.0",
    );
    expect(sfaPcp1.some((m) => m.ruleId === "d4-pcp-dcp-sizing" && m.judgment === "error")).toBe(true);

    const zeroKvHeads = evaluateDomain4Rules(
      { tpSize: 4, dcpSize: 2, useMla: false, numKvHeads: 0 },
      "v0.34.0",
    );
    expect(zeroKvHeads.find((m) => m.ruleId === "d4-pcp-dcp-sizing")?.message).not.toContain("Infinity");

    const mhaMooncake = evaluateDomain4Rules(
      {
        kvConnector: "MooncakeConnectorV1",
        enableC8Quant: true,
        useMla: false,
        numAttentionHeads: 32,
        numKvHeads: 32,
      },
      "v0.34.0",
    );
    expect(mhaMooncake.some((m) => m.ruleId === "d4-mooncake-gqa-c8-forbidden")).toBe(false);

    const sparseDsparkTopk = evaluateDomain4Rules(
      {
        sparseKvOffloadEnabled: true,
        kvRole: "kv_consumer",
        indexTopk: 2048,
        topkBufferSize: 1024,
        speculativeMethod: "dspark",
        useV2ModelRunner: false,
      },
      "v0.34.0",
    );
    const sparseMsg =
      sparseDsparkTopk.find((m) => m.ruleId === "d4-sparse-kv-offload-constraints")?.message ?? "";
    expect(sparseMsg).not.toContain("use_v2_model_runner");
    expect(sparseMsg).toContain("topk_buffer_size");

    // Domain 5 P1/P2/Minor: rfork parity, short_request_first ValueError mutex, static_kernel contradiction, RL no-op
    expect(evaluateDomain5Rules({ rlEnabled: true }, "rfork")).toHaveLength(0);
    expect(evaluateDomain5Rules({ enableStaticKernel: true, enableNpugraphEx: false }, "rfork")).toHaveLength(
      0,
    );
    expect(evaluateDomain5Rules({ rlEnabled: true, weightNzMode: 0 }, "v0.34.0")).toHaveLength(0);

    const staticPiecewise = evaluateDomain5Rules(
      { hardwareFamily: "A3", enableNpugraphEx: true, enableStaticKernel: true, cudagraphMode: "PIECEWISE" },
      "v0.34.0",
    );
    expect(staticPiecewise.some((m) => m.ruleId === "d5-static-kernel-defaults-super-kernel")).toBe(true);
    expect(staticPiecewise.some((m) => m.ruleId === "d5-graph-mode-resets-npugraph-ex")).toBe(false);

    const staticNone = evaluateDomain5Rules(
      { hardwareFamily: "A3", enableNpugraphEx: true, enableStaticKernel: true, cudagraphMode: "NONE" },
      "v0.34.0",
    );
    expect(staticNone.some((m) => m.ruleId === "d5-static-kernel-defaults-super-kernel")).toBe(false);
    expect(staticNone.some((m) => m.ruleId === "d5-graph-mode-resets-npugraph-ex")).toBe(true);

    const srfBatchConflict = evaluateDomain5Rules(
      { shortRequestFirstEnabled: true, batchJobSchedEnabled: true },
      "v0.34.0",
    );
    expect(
      srfBatchConflict.some(
        (m) => m.ruleId === "d5-short-request-first-scheduler-mutex" && m.judgment === "error",
      ),
    ).toBe(true);
    expect(srfBatchConflict.some((m) => m.ruleId === "d5-scheduler-override-chain-v030")).toBe(false);

    const srfCppRfork = evaluateDomain5Rules(
      { shortRequestFirstEnabled: true, profilingChunkEnabled: true },
      "rfork",
    );
    expect(
      srfCppRfork.some(
        (m) => m.ruleId === "d5-short-request-first-scheduler-mutex" && m.judgment === "error",
      ),
    ).toBe(true);
    expect(srfCppRfork.some((m) => m.ruleId === "d5-scheduler-override-chain-v030")).toBe(false);

    // CPP removal is a schema error in Domain 2, independent of dyntra_lb.
    expect(evaluateDomain5Rules({ dyntraLbEnabled: true, profilingChunkEnabled: true }, "v0.34.0")).toEqual(
      [],
    );
    expect(
      evaluateDomain5Rules({ dyntraLbEnabled: true, profilingChunkEnabled: true }, "main").some(
        (m) => m.ruleId === "d5-scheduler-override-chain-main",
      ),
    ).toBe(false);

    // P3-1 (ANOMALY_SRF_D_NODE_V034): short_request_first + kv_role='kv_consumer' raises ValueError across all 3 versions
    const expectedSrfSources = {
      "v0.34.0": ["vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1403-L1420"],
      main: ["vllm-ascend@d9945916:vllm_ascend/platform.py#L1474-L1491"],
      rfork: ["rfork@3284850b:vllm_ascend/platform.py#L648-L670"],
    } as const;
    for (const version of ["v0.34.0", "main", "rfork"] as const) {
      const srfDNode = evaluateDomain5Rules(
        { shortRequestFirstEnabled: true, profilingChunkEnabled: true, kvRole: "kv_consumer" },
        version,
      );
      const srfErr = srfDNode.find((m) => m.ruleId === "d5-short-request-first-scheduler-mutex");
      expect(srfErr?.judgment).toBe("error");
      expect(srfErr?.sources).toEqual(expectedSrfSources[version]);
      expect(
        srfDNode.some(
          (m) =>
            m.ruleId === "d5-scheduler-override-chain-v030" ||
            m.ruleId === "d5-scheduler-override-chain-main",
        ),
      ).toBe(false);
    }

    const srfRecomputeChain = evaluateDomain5Rules(
      {
        shortRequestFirstEnabled: true,
        recomputeSchedulerEnable: true,
        profilingChunkEnabled: true,
        kvRole: "kv_consumer",
      },
      "v0.34.0",
    );
    expect(
      srfRecomputeChain.some(
        (m) => m.ruleId === "d5-short-request-first-scheduler-mutex" && m.judgment === "error",
      ),
    ).toBe(true);
    expect(
      srfRecomputeChain.find((m) => m.ruleId === "d5-scheduler-override-chain-v030")?.message ?? "",
    ).not.toContain("short_request_first");
  });

  it("Audit Wave 6 regressions: RLConfig Step 10 re-appends expandable_segments when !enableSleepMode, and fused_mc2 hint mentions 3 (main)", () => {
    // Bug 2: enableSleepMode=true keeps expandable_segments stripped
    const rlWithSleep = evaluateDomain5Rules(
      {
        rlEnabled: true,
        enableSleepMode: true,
        weightNzMode: 1,
        pytorchNpuAllocConf: "page_size:1g,expandable_segments:True",
      },
      "v0.34.0",
    );
    const matchSleep = rlWithSleep.find(
      (m) => m.ruleId === "d5-rl-config-disables-nz-and-expandable-segments",
    );
    expect(matchSleep?.effectiveMutation?.weightNzMode).toBe(0);
    expect(matchSleep?.effectiveMutation?.pytorchNpuAllocConf).toBe("page_size:1g");

    // Bug 2: enableSleepMode=false -> Step 10 _set_pytorch_npu_alloc_env() re-appends expandable_segments:True
    const rlNoSleep = evaluateDomain5Rules(
      {
        rlEnabled: true,
        enableSleepMode: false,
        weightNzMode: 1,
        pytorchNpuAllocConf: "page_size:1g,expandable_segments:True",
      },
      "v0.34.0",
    );
    const matchNoSleep = rlNoSleep.find(
      (m) => m.ruleId === "d5-rl-config-disables-nz-and-expandable-segments",
    );
    expect(matchNoSleep?.effectiveMutation?.weightNzMode).toBe(0);
    expect(matchNoSleep?.effectiveMutation?.pytorchNpuAllocConf).toBe(
      "page_size:1g,expandable_segments:True",
    );
    expect(matchNoSleep?.message).toContain("_set_pytorch_npu_alloc_env");

    // Bug 3: retired VLLM_ASCEND_ENABLE_FUSED_MC2 hint includes 3 (main)
    const retiredFused = classifyEnvVar("VLLM_ASCEND_ENABLE_FUSED_MC2", "v0.34.0");
    expect(retiredFused.replacement).toContain("3");
    expect(retiredFused.replacement).toContain("v0.34.0 / main");
  });

  it("covers WZ2 Domain 4/5 & HCCL regressions: A5 hierarchy MC2, BreakableACLGraph, standalone static_kernel, scheduler blockers, xlite/KVPP, MooncakeV1 kv_both, fine-grained TP & HCCL group sizing", () => {
    // 1. P2-12: Atlas A5 supports mc2_comm_alg='hierarchy' (<=512 experts, enable_fused_mc2=0), while 310P rejects it
    expect(
      evaluateDomain4Rules(
        { hardwareFamily: "A5", mc2CommAlg: "hierarchy", numExperts: 256, enableFusedMc2: 0 },
        "v0.34.0",
      ),
    ).toEqual([]);
    expect(
      evaluateDomain4Rules({ hardwareFamily: "310P", mc2CommAlg: "hierarchy" }, "v0.34.0").some(
        (m) => m.ruleId === "d4-ascend-config-pd-mla-preconditions" && m.judgment === "error",
      ),
    ).toBe(true);

    // 2. P2-11: enable_static_kernel=true with enable_npugraph_ex=false is allowed; BreakableACLGraph resets ONLY enableNpugraphEx
    expect(
      evaluateDomain5Rules(
        {
          hardwareFamily: "A3",
          enableNpugraphEx: false,
          enableStaticKernel: true,
          enableSuperKernel: false,
          cudagraphMode: "PIECEWISE",
        },
        "v0.34.0",
      ).filter((m) => m.judgment === "error"),
    ).toEqual([]);

    const breakable = evaluateDomain5Rules(
      {
        hardwareFamily: "A3",
        breakableCudagraph: true,
        enableNpugraphEx: true,
        enableStaticKernel: true,
        enableSuperKernel: true,
        cudagraphMode: "PIECEWISE",
      },
      "v0.34.0",
    );
    const brMatch = breakable.find((m) => m.ruleId === "d5-graph-mode-resets-npugraph-ex");
    expect(brMatch?.effectiveMutation).toEqual({ enableNpugraphEx: false });

    // 3. P2-19: short_request_first + priority, dyntra_lb + DP=1, balance_scheduling + kv_producer
    expect(
      evaluateDomain5Rules({ shortRequestFirstEnabled: true, schedulingPolicy: "priority" }, "v0.34.0").some(
        (m) => m.ruleId === "d5-short-request-first-scheduler-mutex",
      ),
    ).toBe(true);
    expect(
      evaluateDomain5Rules(
        { dyntraLbEnabled: true, dpSize: 1, kvConnector: "MooncakeConnectorV1", kvRole: "kv_consumer" },
        "v0.34.0",
      ).some((m) => m.ruleId === "d5-dyntra-lb-constraints"),
    ).toBe(true);
    expect(
      evaluateDomain5Rules(
        { enableBalanceScheduling: true, kvConnector: "MooncakeConnectorV1", kvRole: "kv_producer" },
        "v0.34.0",
      ).some((m) => m.ruleId === "d5-balance-scheduling-pd-disagg-error"),
    ).toBe(true);

    // 4. P2-20 & P2-21: xlite PP>1 & ngram errors + full_mode -> NONE; KVPP constraints; MooncakeV1 kv_both & non-MLA AscendStore TP_P % TP_D
    expect(
      evaluateDomain5Rules({ xliteEnabled: true, ppSize: 2, speculativeMethod: "ngram" }, "v0.34.0").some(
        (m) => m.ruleId === "d5-xlite-graph-constraints",
      ),
    ).toBe(true);
    expect(
      evaluateDomain5Rules(
        { xliteEnabled: true, xliteFullMode: true, cudagraphMode: "FULL_DECODE_ONLY" },
        "v0.34.0",
      ).find((m) => m.ruleId === "d5-xlite-full-mode-forces-eager")?.effectiveMutation,
    ).toEqual({ cudagraphMode: "NONE", enforceEager: true });
    expect(
      evaluateDomain4Rules(
        {
          enableKvpp: true,
          tpSize: 4,
          dcpSize: 2,
          useMla: false,
          cudagraphMode: "FULL_DECODE_ONLY",
          kvConnector: "MooncakeConnectorV2",
          kvRole: "kv_consumer",
        },
        "v0.34.0",
      ).some((m) => m.ruleId === "d4-kvpp-constraints"),
    ).toBe(true);
    expect(
      evaluateDomain4Rules({ kvConnector: "MooncakeConnectorV1", kvRole: "kv_both" }, "v0.34.0").some(
        (m) => m.ruleId === "d4-mooncake-v1-kv-both-forbidden",
      ),
    ).toBe(true);
    expect(
      evaluateDomain4Rules(
        { kvConnector: "AscendStoreConnector", useMla: false, prefillTpSize: 4, decodeTpSize: 3 },
        "v0.34.0",
      ).some((m) => m.ruleId === "d4-mooncake-tp-p-divisible-tp-d"),
    ).toBe(true);

    // 5. P2-18 & P3-09: HCCL p_tp_0 sub_tp size (TP=8, TP_D=2, H_kv=8 -> [0..3] rankCount=4), size-keyed _group_cache across 7 fine-grained TP fields, and Engram etp==tp alias
    const pdHccl = estimateHcclDomainMemory(
      { tpSize: 8, decodeTpSize: 2, numKvHeads: 8, kvRole: "kv_producer" },
      "v0.34.0",
    );
    const pTp0 = pdHccl.logicalGroups.find((g) => g.groupName === "p_tp_0");
    expect(pTp0?.rankCount).toBe(4);
    expect(pTp0?.ranksSignature).toBe("[0..3]");
    expect(pdHccl.conditionalReuseFloorMiB).toBe(pdHccl.conditionalReuseLowerBoundMiB);

    const fgHccl = estimateHcclDomainMemory(
      {
        tpSize: 1,
        dpSize: 8,
        oprojTensorParallelSize: 2,
        lmheadTensorParallelSize: 2, // same size=2 -> cached in Python _group_cache, NOT pushed twice
        embeddingTensorParallelSize: 4,
        sharedExpertTensorParallelSize: 8,
        gprojTensorParallelSize: 4, // same size=4 -> cached in Python _group_cache
      },
      "v0.34.0",
    );
    const fgNames = fgHccl.logicalGroups.map((g) => g.groupName);
    expect(fgNames).toContain("otp");
    expect(fgNames).toContain("emtp");
    expect(fgNames).toContain("shared_expert_tp");
    expect(fgNames).not.toContain("lmheadtp");
    expect(fgNames).not.toContain("gproj_tp");

    const engramSameTp = estimateHcclDomainMemory(
      {
        tpSize: 4,
        dpSize: 1,
        pcpSize: 1,
        engramEnabled: true,
        etpSize: 4,
        preserveNestedGroupNameInKey: true,
      },
      "v0.34.0",
    );
    const aliasedEtp = engramSameTp.logicalGroups.find((g) => g.groupName === "etp");
    expect(aliasedEtp?.bufferSizeMiB).toBeNull();
    expect(aliasedEtp?.deduplicatedInto).toBe("tp");
    expect(engramSameTp.logicalGroups.some((g) => g.groupName === "edp")).toBe(false);
    // Even with preserveNestedGroupNameInKey=true, aliased _ETP = _TP adds 0 MiB and 0 configured PGs
    const baseNoEngram = estimateHcclDomainMemory(
      { tpSize: 4, dpSize: 1, pcpSize: 1, preserveNestedGroupNameInKey: true },
      "v0.34.0",
    );
    expect(engramSameTp.configuredGroupCount).toBe(baseNoEngram.configuredGroupCount);
    expect(engramSameTp.totalConfiguredMiB).toBe(baseNoEngram.totalConfiguredMiB);
    expect(engramSameTp.totalMaterializedMiB).toBe(baseNoEngram.totalMaterializedMiB);
  });
});
