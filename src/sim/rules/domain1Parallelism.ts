import { isFusedMc2SilentlyReset, selectMoeCommMethod } from "./moeComm";
import {
  type CouplingCheckInput,
  type CouplingRule,
  DEFAULT_RULE_VERSION,
  isVersionSupported,
  type RuleMatch,
  type RuleVersion,
  VERIFIED_COMMITS,
} from "./types";

const MOE_SP_COMPATIBLE_ALL2ALL_BACKENDS = new Set([
  "allgather_reducescatter",
  "deepep_high_throughput",
  "deepep_low_latency",
  "deepep_v2",
  "flashinfer_nvlink_one_sided",
  "mori_high_throughput",
  "mori_low_latency",
  "nixl_ep",
]);

export function doesAll2AllBackendSupportMoeSp(all2allBackend: string | undefined): boolean {
  if (all2allBackend === undefined) return true;
  return MOE_SP_COMPATIBLE_ALL2ALL_BACKENDS.has(all2allBackend);
}

function isAscendSpRequested(input: CouplingCheckInput, version: RuleVersion): boolean {
  if (version === "rfork") {
    return Boolean(input.enableFlashcomm1);
  }
  return Boolean(input.enableFlashcomm1 || input.useSequenceParallelMoe);
}

function isFlashcomm1Supported(input: CouplingCheckInput): boolean {
  const tp = Math.max(1, input.tpSize ?? 1);
  const pp = Math.max(1, input.ppSize ?? 1);
  const moeSp = Boolean(
    input.isMoe &&
      input.enableExpertParallel &&
      tp > 1 &&
      input.useSequenceParallelMoe !== false &&
      doesAll2AllBackendSupportMoeSp(input.all2allBackend),
  );
  const denseSp = Boolean(input.isQwen35Dense && tp > 1 && pp === 1);
  return moeSp || denseSp;
}

export const domain1Rules: readonly CouplingRule[] = [
  {
    id: "d1-tp-collective-pattern",
    domain: "parallelism-moe",
    title: "张量并行（TP）All-Reduce / All-Gather 依赖机内 HCCS/UB 互联",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/model_executor/layers/linear.py#L628-L630`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/model_executor/layers/linear.py#L1850-L1851`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/model_executor/layers/vocab_parallel_embedding.py#L562-L568`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/model_executor/layers/logits_processor.py#L124-L134`,
    ],
    description:
      "ColumnParallel/RowParallel 层每层触发 2 次阻塞式 All-Reduce，并伴随词表与 logits All-Gather，要求高带宽机内 HCCS/UB 互联。",
    rationale: "每层高频集合通信在跨机 RoCE 下会立即成为瓶颈，TP 应收敛在单机或超节点 HCCS/UB 域内。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const tp = Math.max(1, input.tpSize ?? 1);
      if (tp <= 1) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `TP=${tp} 每层触发 2 次阻塞式 All-Reduce 及词表/logits All-Gather，请将 TP 通信域收敛在机内 HCCS/UB 高速互联内。`,
      };
    },
  },
  {
    id: "d1-pp-async-send-recv",
    domain: "parallelism-moe",
    title: "流水线并行（PP）采用异步 P2P Send/Recv 级间通信",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm@${VERIFIED_COMMITS.vllmV034}:vllm/distributed/parallel_state.py#L1087-L1366`],
    description:
      "Pipeline Parallelism 通过非阻塞 torch.distributed isend/irecv 张量字典在相邻 stage 间传递激活。",
    rationale: "P2P 级间通信比 TP All-Reduce 更耐受跨机 RoCE，但需要合理调优微批与分块以抑制流水线气泡。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const pp = Math.max(1, input.ppSize ?? 1);
      if (pp <= 1) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `PP=${pp} 阶段间通过异步 isend_tensor_dict/irecv_tensor_dict 传输激活（适合跨机拓扑，但需留意流水线气泡）。`,
      };
    },
  },
  {
    id: "d1-sp-pp-removed-in-main",
    domain: "parallelism-moe",
    title: "上游 PassConfig.enable_sp 已移除",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm@${VERIFIED_COMMITS.vllmMainVerified}:vllm/config/compilation.py#L238-L271`,
      `vllm@${VERIFIED_COMMITS.vllmMainVerified}:vllm/config/parallel.py#L979-L990`,
    ],
    description:
      "上游已移除 PassConfig.enable_sp 与 SequenceParallelismPass，仅保留 parallel_config.use_sequence_parallel_moe 与昇腾 FlashComm1。",
    rationale: "原有 +rms_norm 注入规则已不再适用。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.enableSp) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message:
          "上游 vLLM 已移除 PassConfig.enable_sp 及 PP>1 下的 '+rms_norm' 改写，请改用 use_sequence_parallel_moe 或昇腾 FlashComm1。",
      };
    },
  },
  {
    id: "d1-ascend-sp-tp-gt-1",
    domain: "parallelism-moe",
    title: "昇腾序列并行（SP）要求 tp_size > 1",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L2009-L2011`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/utils.py#L1102-L1132`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L2083-L2085`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/utils.py#L1133-L1163`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/platform.py#L758-L761`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/utils.py#L861-L889`,
    ],
    description:
      "当启用序列并行且 tp_size <= 1 时，NPUPlatform.check_and_update_config 直接抛出 AssertionError。",
    rationale: "Reduce-Scatter 与 All-Gather 序列并行无法在单张 TP 卡上切分。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const tp = Math.max(1, input.tpSize ?? 1);
      const spRequested = isAscendSpRequested(input, version);
      if (!spRequested || tp > 1) return null;
      if (
        version !== "rfork" &&
        input.enableFlashcomm1 &&
        !input.useSequenceParallelMoe &&
        !isFlashcomm1Supported(input)
      ) {
        // FlashComm1 alone logs warning and disables itself when unsupported in v0.34.0/main.
        return null;
      }
      const sources =
        version === "main"
          ? [
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L2083-L2085`,
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/utils.py#L1133-L1163`,
            ]
          : version === "rfork"
            ? [
                `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/platform.py#L758-L761`,
                `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/utils.py#L861-L889`,
              ]
            : [
                `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L2009-L2011`,
                `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/utils.py#L1102-L1132`,
              ];
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources,
        message: "AssertionError: 序列并行（SP）仅支持 tp_size > 1。",
        remediation: "将 --tensor-parallel-size 设为 >= 2，或关闭序列并行。",
      };
    },
  },
  {
    id: "d1-ascend-sp-moe-requires-ep",
    domain: "parallelism-moe",
    title: "MoE 模型开启昇腾序列并行要求 enable_expert_parallel=True",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L2013-L2014`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/utils.py#L1102-L1132`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L2087-L2088`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/utils.py#L1133-L1163`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/platform.py#L763-L765`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/utils.py#L861-L889`,
    ],
    description: "MoE 模型开启序列并行但未传 --enable-expert-parallel 时，NPUPlatform 抛 AssertionError。",
    rationale: "MoE 序列并行需要在 EP 通信域边界对齐专家派发与 Reduce-Scatter。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const tp = Math.max(1, input.tpSize ?? 1);
      if (!input.isMoe || input.enableExpertParallel || tp <= 1) return null;
      const spActive =
        version === "rfork" ? Boolean(input.enableFlashcomm1) : Boolean(input.useSequenceParallelMoe);
      if (!spActive) return null;
      const sources =
        version === "main"
          ? [
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L2087-L2088`,
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/utils.py#L1133-L1163`,
            ]
          : version === "rfork"
            ? [
                `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/platform.py#L763-L765`,
                `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/utils.py#L861-L889`,
              ]
            : [
                `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L2013-L2014`,
                `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/utils.py#L1102-L1132`,
              ];
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources,
        message: "AssertionError: MoE 模型启用序列并行要求开启 enable_expert_parallel=True。",
        remediation: "添加 --enable-expert-parallel，或关闭序列并行。",
      };
    },
  },
  {
    id: "d1-flashcomm1-unsupported-disable",
    domain: "parallelism-moe",
    title: "FlashComm1 不满足拓扑条件时告警并静默关闭",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L859-L874`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/patch/worker/patch_qwen3_5.py#L76-L116`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L877-L892`,
    ],
    description:
      "FlashComm1 仅在 MoE+EP (tp_size > 1，不限 pp_size) 或 Qwen3.5 Dense (tp_size > 1 且 pp_size == 1) 生效；否则告警并静默关闭。",
    rationale: "防止不支持的稠密模型或 Qwen3.5 Dense PP>1 拓扑误入 FlashComm1 路径。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.enableFlashcomm1 || isFlashcomm1Supported(input)) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message:
          "当前配置不支持 FlashComm1（需满足 MoE+EP 且 tp>1 [不限 pp]，或 Qwen3.5 Dense 且 tp>1、pp==1），已告警并静默关闭。",
        effectiveMutation: { flashcomm1Active: false },
      };
    },
  },
  {
    id: "d1-flashcomm1-disables-quantized-ar",
    domain: "parallelism-moe",
    title: "FlashComm1/SP 静默关闭 quantized_all_reduce_config",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L876-L887`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L877-L905`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/patch/platform/patch_parallel_config.py#L7-L28`,
      `vllm@${VERIFIED_COMMITS.vllmMainVerified}:vllm/config/parallel.py#L128-L146`,
      `vllm@${VERIFIED_COMMITS.vllmMainVerified}:vllm/config/parallel.py#L332`,
    ],
    description:
      "v0.34.0 与 main 下激活 FlashComm1 + use_sequence_parallel_moe（含 DP=1，不限 pp_size）会静默将 quantized_all_reduce_config.enable 置为 False。",
    rationale:
      "序列并行以 Reduce-Scatter/All-Gather 取代 TP All-Reduce，int8 量化 All-Reduce 包装器不会被触发。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const tp = Math.max(1, input.tpSize ?? 1);
      const moeSpActive = Boolean(
        input.enableFlashcomm1 &&
          input.useSequenceParallelMoe !== false &&
          doesAll2AllBackendSupportMoeSp(input.all2allBackend) &&
          input.isMoe &&
          input.enableExpertParallel &&
          tp > 1,
      );
      if (!moeSpActive || !input.quantizedAllReduceEnabled) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: "FlashComm1/SP 已静默将 additional_config.quantized_all_reduce_config.enable 置为 False。",
        effectiveMutation: { quantizedAllReduceEnabled: false },
      };
    },
  },
  {
    id: "d1-roce-pp-dp-moe-exclusion",
    domain: "parallelism-moe",
    title: "跨机 RoCE 下 MoE 禁止同时开启 PP>1 与 DP>1（无启动校验）",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/user_guide/feature_guide/pipeline_parallel.md#L421-L423`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:docs/source/user_guide/feature_guide/pipeline_parallel.md#L421-L423`,
    ],
    description:
      "跨机 RoCE 部署 MoE 时，MoeDistributeDispatch 不支持同时开启 PP > 1 与 DP > 1，且无 Python 启动期校验。",
    rationale:
      "pipeline_parallel.md 明确限制但 platform.py / ascend_config.py 缺少启动断言，存在静默挂死风险。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const pp = Math.max(1, input.ppSize ?? 1);
      const dp = Math.max(1, input.dpSize ?? 1);
      if (!input.isMoe || pp <= 1 || dp <= 1 || input.crossNodeRoce === false) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: input.crossNodeRoce === true ? "error" : "warn",
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message:
          input.crossNodeRoce === true
            ? `跨机 RoCE MoE 部署中 PP=${pp} > 1 与 DP=${dp} > 1 不受 MoeDistributeDispatch 支持（且无 Python 启动校验）。`
            : `MoE 同时开启 PP=${pp} > 1 与 DP=${dp} > 1 在跨机 RoCE 下不受支持（无 Python 启动校验，请确认是否为机内互联）。`,
        remediation: "跨机 RoCE MoE 部署请将 PP 或 DP 之一设为 1。",
      };
    },
  },
  {
    id: "d1-fused-mc2-silent-reset",
    domain: "parallelism-moe",
    title: "MegaMoe 配置不满足约束时 `enable_fused_mc2` 静默重置为 0",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L781-L798`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L931-L935`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_forward_context.py#L87-L97`,
    ],
    description:
      "当请求 MegaMoe（enable_fused_mc2=2 或 3）且硬件支持 is_mega_moe_supported()，但 _is_megamoe_supported_by_config(vc) 为 False 时，AscendConfig 静默将 enable_fused_mc2 重置为 0。",
    rationale: "在不兼容配置形态下静默回退 MegaMoe 融合 MC2，避免直接触发启动报错。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!isFusedMc2SilentlyReset(input, version)) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `已请求 MegaMoe（enable_fused_mc2=${input.enableFusedMc2}），但当前配置不满足 _is_megamoe_supported_by_config 约束，AscendConfig 已静默将 enable_fused_mc2 重置为 0。`,
        effectiveMutation: { enableFusedMc2: 0 },
      };
    },
  },
  {
    id: "d1-dp-ep-moe-comm-strategy",
    domain: "parallelism-moe",
    title: "DP + EP 四族昇腾硬件 MoE 通信策略分派",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/device/hardware_profile.py#L428-L519`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_forward_context.py#L240-L455`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_forward_context.py#L240-L455`,
    ],
    description:
      "按硬件族（A2 / A3 / 310P / A5）、LoRA 覆写、动态 MC2 容量上限与版本差异选择 ALLGATHER / MC2 / FUSED_MC2 / ALLTOALL。",
    rationale:
      "rfork 的 A5 误用含 PP 的 world_size_across_dp，社区版已修正为 world_size_across_dp // pp_size。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.isMoe) return null;
      const result = selectMoeCommMethod(input, version);
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: result.sources,
        message: result.usedWorldSizeAcrossDpBug
          ? `${result.reason}（注意：rfork A5 误用含 PP 的 world_size_across_dp；社区版已修正为 world_size_across_dp // pp_size。）`
          : result.reason,
        effectiveMutation: {
          moeCommMethod: result.method,
          mc2TokensCapacity: result.mc2TokensCapacity,
        },
      };
    },
  },
  {
    id: "d1-idle-dp-dummy-batch",
    domain: "parallelism-moe",
    title: "空闲 DP 组须执行 Dummy Batch 集合通信同步",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/v1/engine/core.py#L2774-L2797`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/parallel.py#L951-L959`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/worker/worker.py#L1398-L1403`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/developer_guide/Design_Documents/balance_schedule_refactor.md#L198-L201`,
    ],
    description:
      "dp_size > 1 且任一 DP 组存在未完成请求时，空闲 DP rank 必须执行 execute_dummy_batch() (_dummy_run) 以防止 EP/DP 集合通信死锁。",
    rationale: "DPEngineCoreProc.run_busy_loop 与 external_launcher 通过 all-reduce MAX 协调全组步调。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const dp = Math.max(1, input.dpSize ?? 1);
      if (dp <= 1) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `DP=${dp} > 1：任一 DP 组存在在途请求时，空闲 DP rank 会自动执行 execute_dummy_batch() (_dummy_run) 保持集合通信同步。`,
      };
    },
  },
  {
    id: "d1-quantized-ar-constraints",
    domain: "parallelism-moe",
    title: "量化 All-Reduce 的设备、TP 规模与 min_numel 约束",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L401-L451`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L2166`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L402-L452`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/device_communicators/int8_all_reduce.py#L106-L113`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/distributed/device_communicators/int8_all_reduce.py#L166-L173`,
    ],
    description:
      "QuantizedAllReduceConfig 要求 min_numel >= 1，int8 模式要求 TP <= 8，MXFP8 模式要求 Atlas A5。",
    rationale:
      "对称 int8 规约防溢出量化预算为 max_q = 127 // world_size（TP>8 动态范围不足），且收支平衡仅在 Atlas A2 HCCS 上完成标定。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const errors: string[] = [];
      if (input.quantizedAllReduceInvalidReason) {
        errors.push(input.quantizedAllReduceInvalidReason);
      }
      if (input.quantizedAllReduceMinNumel !== undefined && input.quantizedAllReduceMinNumel < 1) {
        errors.push(
          `ValueError: additional_config.quantized_all_reduce_config.min_numel 必须 >= 1（当前为 ${input.quantizedAllReduceMinNumel}）`,
        );
      }
      if (input.quantizedAllReduceEnabled) {
        const tp = Math.max(1, input.tpSize ?? 1);
        const moeSpSilentlyDisables = Boolean(
          input.enableFlashcomm1 &&
            input.useSequenceParallelMoe !== false &&
            doesAll2AllBackendSupportMoeSp(input.all2allBackend) &&
            input.isMoe &&
            input.enableExpertParallel &&
            tp > 1,
        );
        if (!moeSpSilentlyDisables) {
          const dtype = input.quantizedAllReduceDtype ?? (input.hardwareFamily === "A5" ? "mxfp8" : "int8");
          if (dtype === "mxfp8") {
            if (input.hardwareFamily && input.hardwareFamily !== "A5") {
              errors.push("ValueError: quant_dtype='mxfp8' 要求 Atlas A5");
            }
            if (![1, 2, 4, 8].includes(tp)) errors.push(`ValueError: MXFP8 要求 TP=1/2/4/8（当前 TP=${tp}）`);
          } else {
            if (tp > 8) errors.push(`ValueError: int8 要求 tensor_parallel_size <= 8（当前 TP=${tp}）`);
            if (input.hardwareFamily === "A5" && input.quantizedAllReduceMinNumel === undefined) {
              errors.push("ValueError: Atlas A5 的 int8 模式要求显式设置 min_numel");
            }
            if (input.hardwareFamily && !["A2", "A5"].includes(input.hardwareFamily)) {
              errors.push(
                `RuntimeError: int8 量化规约仅支持 Atlas A2/A5，当前硬件族为 ${input.hardwareFamily}`,
              );
            }
          }
        }
      }
      if (errors.length === 0) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: "error",
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `${errors.join("；")}。`,
        remediation: "请按硬件选择量化类型与 TP 规模，或关闭 quantized_all_reduce_config.enable。",
      };
    },
  },
  {
    id: "d1-megamoe-shared-expert-fusion-constraints",
    domain: "parallelism-moe",
    title:
      "MegaMoE 共享专家融合（enable_fused_mc2=3）仅限 Atlas A5 (MXFP) / A3 (INT8) 非 Latent-MoE 且 TP>1 需复制共享权重（v0.34.0+/main）",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L733`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L1056`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L1140-L1177`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ops/fused_moe/shared_experts.py#L270-L297`,
    ],
    description:
      "enable_fused_mc2=3 先将 megamoe_shared_expert_fusion 置为 True（enable_fused_mc2=2 则将其覆写回 False），在不支持 CANN_MEGAMOE_SHARED_EXPERT_FUSION 的硬件（Atlas A2 / 310P）或含 routed_expert_hidden_size 的 Latent-MoE 上（即使缺少 cann_ops_transformer）仍直接抛 NotImplementedError；在 A5 (MXFP) / A3 (INT8) 且 TP>1 未开 enable_shared_expert_dp 时回退独立共享专家前向。",
    rationale:
      "CANN MegaMoE 共享专家并入契约绑定 A5 MXFP / A3 INT8 算子与同残差宽度，且算子内部不做跨 TP 规约。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.enableFusedMc2 === 2 && input.megamoeSharedExpertFusion === true) {
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: "silent-rewrite",
          evidenceLevel: this.evidenceLevel,
          sources: this.sources,
          message:
            "enable_fused_mc2=2 会在 _validate_user_input_ranges 中按 enable_fused_mc2 == 3 将手写的 megamoe_shared_expert_fusion=true 静默覆写回 False。",
          effectiveMutation: { megamoeSharedExpertFusion: false },
          remediation:
            "移除手写的 megamoe_shared_expert_fusion；若需共享专家融合（限 Atlas A5 MXFP / Atlas A3 INT8），请改用 enable_fused_mc2=3。",
        };
      }

      const effectiveSef =
        input.enableFusedMc2 === 3 ||
        (input.megamoeSharedExpertFusion === true && input.enableFusedMc2 !== 2);
      if (!effectiveSef) return null;

      if (
        input.hardwareFamily !== undefined &&
        input.hardwareFamily !== "A5" &&
        input.hardwareFamily !== "A3"
      ) {
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: "error",
          evidenceLevel: this.evidenceLevel,
          sources: this.sources,
          message: `NotImplementedError: enable_fused_mc2=3（megamoe_shared_expert_fusion）仅支持 Atlas A5 (MXFP) 或 Atlas A3 (INT8)，当前硬件族 ${input.hardwareFamily} 启动校验直接报错。`,
          remediation:
            "在 Atlas A2 / 310P 设备上请将 additional_config.enable_fused_mc2 设为 0、1 或 2，并移除手写的 megamoe_shared_expert_fusion。",
        };
      }
      if (input.hasRoutedExpertHiddenSize) {
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: "error",
          evidenceLevel: this.evidenceLevel,
          sources: this.sources,
          message:
            "NotImplementedError: Latent-MoE 模型（含 routed_expert_hidden_size）不支持 enable_fused_mc2=3 共享专家融合。",
          remediation: "改用 enable_fused_mc2=2（保持独立共享专家前向）或关闭融合 MC2。",
        };
      }
      if (input.enableFusedMc2 === 3 && input.cannOpsTransformerAvailable === false) {
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: "silent-rewrite",
          evidenceLevel: this.evidenceLevel,
          sources: this.sources,
          message:
            "当前环境缺少 cann_ops_transformer 包：enable_fused_mc2=3 已告警降级为 enable_fused_mc2=1，运行期不会启用 MegaMoE 及其共享专家融合。",
          effectiveMutation: { enableFusedMc2: 1 },
          remediation: "安装匹配的 cann_ops_transformer 包以启用 MegaMoE 共享专家融合。",
        };
      }
      if (input.enableFusedMc2 !== 3) {
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: "warn",
          evidenceLevel: this.evidenceLevel,
          sources: this.sources,
          message:
            "megamoe_shared_expert_fusion 是由 enable_fused_mc2=3 派生的内部标志；未设置 enable_fused_mc2=3 时手写该键不会激活 MegaMoE 共享专家融合。",
          remediation: `请移除手写的 megamoe_shared_expert_fusion，改用 --additional-config '{"enable_fused_mc2": 3, "enable_shared_expert_dp": true}'。`,
        };
      }
      const tp = Math.max(1, input.tpSize ?? 1);
      if (tp > 1 && input.enableSharedExpertDp !== true) {
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: "warn",
          evidenceLevel: this.evidenceLevel,
          sources: this.sources,
          message: `已请求 enable_fused_mc2=3 且 TP=${tp} > 1，但未开启 enable_shared_expert_dp=true；MegaMoE 算子内不做跨卡规约，共享专家层将自动回退独立前向。`,
          remediation: `在 --additional-config 中同时传入 "enable_shared_expert_dp": true 以在每卡复制共享专家权重。`,
        };
      }
      return null;
    },
  },
  {
    id: "d1-force-eplb-destroys-accuracy",
    domain: "parallelism-moe",
    title: "enable_force_eplb=True 使用均匀伪造专家路由，仅限通信压测且会彻底破坏生成精度",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L656-L660`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ops/fused_moe/moe_mlp.py#L220-L246`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L670-L674`,
    ],
    description:
      "开启 additional_config.enable_force_eplb=True 会在 MoE 门控后用均匀随机/伪造专家索引覆盖真实 top-k 路由，专用于模拟理想均衡通信吞吐，在线服务开启会导致输出乱码。",
    rationale: "伪造均匀专家派发绕过真实语义路由，非阻塞但必须在生产部署体检中显式告警。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.enableForceEplb !== true) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message:
          "已开启 additional_config.enable_force_eplb=true：运行期会用均匀伪造路由覆盖真实门控 top-k 专家分配（仅限通信/负载均衡极限压测），会直接破坏模型输出精度。",
        remediation:
          "生产在线推理请移除 enable_force_eplb（或置为 false），改用 --enable-eplb 开启真实动态专家负载均衡。",
      };
    },
  },
  {
    id: "d1-eplb-requires-expert-parallel",
    domain: "parallelism-moe",
    title: "--enable-eplb 必须同时开启 --enable-expert-parallel",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/parallel.py#L512-L524`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1282-L1304`,
    ],
    description:
      "开启 --enable-eplb 时，ParallelConfig 强制要求 enable_expert_parallel=True，否则启动直接抛 ValueError: EPLB must used in expert parallelism。",
    rationale: "专家负载均衡重排与副本周期表建立在 EP 跨卡专家分布之上，未开启专家并行时无法构建 EPLB 拓扑。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.enableEplb !== true || input.enableExpertParallel === true) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message:
          "ValueError: EPLB must used in expert parallelism（已开启 --enable-eplb 但未传 --enable-expert-parallel / -ep）。",
        remediation: "同时添加 --enable-expert-parallel（或简写 -ep），或移除 --enable-eplb。",
      };
    },
  },
];

export function evaluateDomain1Rules(
  input: CouplingCheckInput,
  version: RuleVersion = DEFAULT_RULE_VERSION,
): readonly RuleMatch[] {
  const matches: RuleMatch[] = [];
  for (const rule of domain1Rules) {
    const match = rule.evaluate(input, version);
    if (match) matches.push(match);
  }
  return matches;
}
