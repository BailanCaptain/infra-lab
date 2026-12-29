import { doesAll2AllBackendSupportMoeSp } from "./domain1Parallelism";
import {
  type CouplingCheckInput,
  type CouplingRule,
  DEFAULT_RULE_VERSION,
  isVersionSupported,
  type RuleMatch,
  type RuleVersion,
  VERIFIED_COMMITS,
} from "./types";

const DEFAULT_MAX_NUM_BATCHED_TOKENS = 2048;
const DEFAULT_MAX_NUM_BATCHED_TOKENS_FOR_BATCHED_DP = 256;
const DEFAULT_MAX_NUM_SEQS = 128;

export interface BatchTokensResolution {
  version: RuleVersion;
  deviceMemoryBytes: number;
  deviceMemoryFallbackTriggered: boolean;
  initialBatchedTokens: number;
  afterBatchedDpMoe: number;
  afterThroughputMode: number;
  afterChunkedPrefillFloor: number;
  afterMultimodalFloor: number;
  afterModelLimitCap: number;
  beforeSpPcpMaxNumBatchedTokens: number;
  logicalMaxNumScheduledTokens?: number;
  finalMaxNumBatchedTokens: number;
  finalMaxNumSeqs: number;
  spPcpRounded: boolean;
  tpSpPadded?: boolean;
  spPcpDivisor: number | null;
  sources: readonly string[];
}

function cdiv(a: number, b: number): number {
  return Math.floor((a + b - 1) / b);
}

function isBatchedDpMoeActive(input: CouplingCheckInput, version: RuleVersion): boolean {
  if (input.useBatchedDpMoe !== undefined) return input.useBatchedDpMoe;
  if (!input.enableExpertParallel || (input.dpSize ?? 1) <= 1) return false;
  const backend = input.all2allBackend;
  if (backend === "deepep_low_latency" || backend === "nixl_ep") return true;
  if (version === "main" && backend === "alltoall_batched") return true;
  return false;
}

function isSpActiveForBatchTokens(input: CouplingCheckInput, version: RuleVersion): boolean {
  const tp = Math.max(1, input.tpSize ?? 1);
  const pp = Math.max(1, input.ppSize ?? 1);
  if (tp <= 1) return false;
  if (version === "rfork") {
    return Boolean(input.enableFlashcomm1);
  }
  const effectiveFlashcomm = Boolean(input.enableFlashcomm1);
  const moeSpActive =
    Boolean(input.isMoe) &&
    Boolean(input.enableExpertParallel) &&
    input.useSequenceParallelMoe !== false &&
    doesAll2AllBackendSupportMoeSp(input.all2allBackend) &&
    (Boolean(input.useSequenceParallelMoe) || effectiveFlashcomm);
  const denseSpActive = pp === 1 && Boolean(input.isQwen35Dense) && Boolean(input.enableFlashcomm1);
  return moeSpActive || denseSpActive;
}

function getBatchTokenSources(version: RuleVersion): readonly string[] {
  if (version === "main") {
    return [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L435-L447`,
      `vllm@${VERIFIED_COMMITS.vllmMainVerified}:vllm/engine/arg_utils.py#L2967-L3071`,
      `vllm@${VERIFIED_COMMITS.vllmMainVerified}:vllm/engine/arg_utils.py#L3178-L3267`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L906-L918`,
    ];
  }
  if (version === "rfork") {
    return [
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/platform.py#L274-L280`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/engine/arg_utils.py#L2981-L3076`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/engine/arg_utils.py#L3188-L3271`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L138-L152`,
    ];
  }
  return [
    `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L397-L410`,
    `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/engine/arg_utils.py#L2981-L3076`,
    `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/engine/arg_utils.py#L3188-L3271`,
    `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L888-L900`,
  ];
}

/**
 * Exact upstream decision tree for `max_num_batched_tokens` & `max_num_seqs` on Ascend
 * (`platform.py` + `arg_utils.py` + `ascend_config.py`).
 */
export function resolveDefaultBatchTokens(
  input: CouplingCheckInput,
  version: RuleVersion = DEFAULT_RULE_VERSION,
): BatchTokensResolution {
  const usageContext = input.usageContext ?? "vllm_serve";
  const rawMaxModelLen = input.maxModelLen ?? 32768;
  const hasValidModelLen = rawMaxModelLen > 0;

  // 1. NPUPlatform.get_device_total_memory() raises NotImplementedError before torch_npu init -> device_memory = 0
  const fallbackTriggered = !input.torchNpuInitializedBeforeArgs;
  const gib = 1024 * 1024 * 1024;
  const deviceMemoryBytes = fallbackTriggered ? 0 : (input.deviceMemoryGiB ?? 0) * gib;

  let defaultBatchedMap: Record<"llm_class" | "vllm_serve", number>;
  let defaultSeqsMap: Record<"llm_class" | "vllm_serve", number>;

  if (deviceMemoryBytes >= 160 * gib) {
    defaultBatchedMap = { llm_class: 16384, vllm_serve: 16384 };
    defaultSeqsMap = { llm_class: 1024, vllm_serve: 1024 };
  } else if (deviceMemoryBytes >= 70 * gib && !input.isA100Device && !input.isGb10Device) {
    defaultBatchedMap = { llm_class: 16384, vllm_serve: 8192 };
    defaultSeqsMap = { llm_class: 1024, vllm_serve: 1024 };
  } else {
    defaultBatchedMap = { llm_class: 8192, vllm_serve: 2048 };
    defaultSeqsMap = { llm_class: 256, vllm_serve: 256 };
  }

  const origBatched = input.maxNumBatchedTokens;
  const origSeqs = input.maxNumSeqs;

  const initialBatchedTokens =
    origBatched ?? defaultBatchedMap[usageContext] ?? DEFAULT_MAX_NUM_BATCHED_TOKENS;

  let curBatched: number;
  if (origBatched !== undefined) {
    curBatched = origBatched;
  } else if (isBatchedDpMoeActive(input, version)) {
    curBatched = DEFAULT_MAX_NUM_BATCHED_TOKENS_FOR_BATCHED_DP;
  } else {
    curBatched = initialBatchedTokens;
  }
  const afterBatchedDpMoe = curBatched;

  let curSeqs = origSeqs ?? defaultSeqsMap[usageContext] ?? DEFAULT_MAX_NUM_SEQS;

  if (input.performanceMode === "throughput") {
    if (origBatched === undefined) curBatched *= 2;
    if (origSeqs === undefined) curSeqs *= 2;
  }
  const afterThroughputMode = curBatched;

  let afterChunkedPrefillFloor = curBatched;
  let afterMultimodalFloor = curBatched;
  let afterModelLimitCap = curBatched;

  if (origBatched === undefined) {
    if (input.enableChunkedPrefill === false && hasValidModelLen) {
      curBatched = Math.max(rawMaxModelLen, curBatched);
    }
    afterChunkedPrefillFloor = curBatched;

    if (
      input.isMultimodalModel &&
      input.isMmPrefixLm &&
      input.minMmBatchedTokens !== undefined &&
      input.minMmBatchedTokens > curBatched
    ) {
      curBatched = input.minMmBatchedTokens;
    }
    afterMultimodalFloor = curBatched;

    if (hasValidModelLen) {
      curBatched = Math.min(curSeqs * rawMaxModelLen, curBatched);
    }
    afterModelLimitCap = curBatched;
  }

  if (origSeqs === undefined) {
    curSeqs = Math.min(curSeqs, curBatched);
  }

  const beforeSpPcpMaxNumBatchedTokens = curBatched;

  // AscendConfig silent SP + PCP ceiling writeback & NPUPlatform.pad_num_tokens (PCP == 1)
  const tp = Math.max(1, input.tpSize ?? 1);
  const pcp = Math.max(1, input.pcpSize ?? 1);
  let spPcpRounded = false;
  let tpSpPadded = false;
  let logicalMaxNumScheduledTokens: number | undefined;
  let spPcpDivisor: number | null = null;
  const spActive = isSpActiveForBatchTokens(input, version);
  const effectiveSedp = Boolean(input.enableSharedExpertDp && input.enableExpertParallel && tp > 1);
  if (pcp > 1 && spActive) {
    const tpPcpSize = tp * pcp;
    spPcpDivisor = tpPcpSize;
    if (curBatched % tpPcpSize !== 0) {
      curBatched = cdiv(curBatched, tpPcpSize) * tpPcpSize;
      spPcpRounded = true;
    }
  } else if (version !== "rfork" && pcp === 1 && tp > 1 && (spActive || effectiveSedp)) {
    spPcpDivisor = tp;
    if (curBatched % tp !== 0) {
      logicalMaxNumScheduledTokens = curBatched;
      curBatched = cdiv(curBatched, tp) * tp;
      tpSpPadded = true;
    }
  }

  return {
    version,
    deviceMemoryBytes,
    deviceMemoryFallbackTriggered: fallbackTriggered,
    initialBatchedTokens,
    afterBatchedDpMoe,
    afterThroughputMode,
    afterChunkedPrefillFloor,
    afterMultimodalFloor,
    afterModelLimitCap,
    beforeSpPcpMaxNumBatchedTokens,
    ...(logicalMaxNumScheduledTokens !== undefined ? { logicalMaxNumScheduledTokens } : {}),
    finalMaxNumBatchedTokens: curBatched,
    finalMaxNumSeqs: curSeqs,
    spPcpRounded,
    ...(tpSpPadded ? { tpSpPadded } : {}),
    spPcpDivisor,
    sources: getBatchTokenSources(version),
  };
}

export const domain2Rules: readonly CouplingRule[] = [
  {
    id: "d2-default-batch-tokens-early-fallback",
    domain: "batch-tokens",
    title: "昇腾 max_num_batched_tokens 启动早期探测回落 2048/8192 基线",
    judgment: "warn",
    evidenceLevel: "I",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L397-L410`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/engine/arg_utils.py#L2991-L3043`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/engine/arg_utils.py#L3188-L3271`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/scheduler.py#L40-L42`,
    ],
    description:
      "NPUPlatform.get_device_total_memory() 在 torch_npu 初始化前抛出 NotImplementedError 使 device_memory=0，全系列昇腾卡（含 950DT）默认回落 2048 (vllm serve) 或 8192 (LLM 类)。",
    rationale:
      "源码实证 NotImplementedError -> device_memory=0 -> 2048/8192 [C]；启动器是否提前初始化 torch_npu 需核对运行日志 'Defaulting max_num_batched_tokens...' [I]。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.maxNumBatchedTokens !== undefined) return null;
      const resolved = resolveDefaultBatchTokens(input, version);
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: resolved.sources,
        message: `未显式传 --max-num-batched-tokens：因 torch_npu 尚未初始化导致 device_memory=${resolved.deviceMemoryBytes} 回落，${input.hardwareFamily ?? "Ascend"} (${input.usageContext ?? "vllm_serve"}) 自动推导为 max_num_batched_tokens=${resolved.finalMaxNumBatchedTokens}（max_num_seqs=${resolved.finalMaxNumSeqs}）。实机请核对调试日志 'Defaulting max_num_batched_tokens...'。`,
        effectiveMutation: {
          maxNumBatchedTokens: resolved.finalMaxNumBatchedTokens,
          maxNumSeqs: resolved.finalMaxNumSeqs,
        },
      };
    },
  },
  {
    id: "d2-sp-pcp-batch-tokens-ceiling",
    domain: "batch-tokens",
    title: "SP + PCP 静默将 max_num_batched_tokens 向上取整至 tp * pcp 整数倍",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L848-L874`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L888-L900`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/utils.py#L1102-L1132`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/patch/platform/patch_parallel_config.py#L7-L28`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/parallel.py#L229`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L877-L918`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/utils.py#L1133-L1163`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/patch/platform/patch_parallel_config.py#L7-L28`,
      `vllm@${VERIFIED_COMMITS.vllmMainVerified}:vllm/config/parallel.py#L128-L146`,
      `vllm@${VERIFIED_COMMITS.vllmMainVerified}:vllm/config/parallel.py#L332`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L138-L152`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/utils.py#L861-L889`,
    ],
    description:
      "当 prefill_context_parallel_size > 1 且开启 SP 时，AscendConfig 静默将 max_num_batched_tokens 向上取整为 tp_size * pcp_size 的整数倍。",
    rationale: "序列并行与 Prefill 上下文并行要求每步 token 分片在 tp*pcp 张卡间均分。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const resolved = resolveDefaultBatchTokens(input, version);
      if ((!resolved.spPcpRounded && !resolved.tpSpPadded) || resolved.spPcpDivisor === null) return null;
      const versionSource =
        version === "main"
          ? [
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L877-L918`,
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L1762-L1769`,
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/utils.py#L1133-L1163`,
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/patch/platform/patch_parallel_config.py#L7-L28`,
              `vllm@${VERIFIED_COMMITS.vllmMainVerified}:vllm/config/parallel.py#L128-L146`,
              `vllm@${VERIFIED_COMMITS.vllmMainVerified}:vllm/config/parallel.py#L332`,
            ]
          : version === "rfork"
            ? [
                `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L138-L152`,
                `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/utils.py#L861-L889`,
              ]
            : [
                `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L848-L874`,
                `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L888-L900`,
                `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1691-L1698`,
                `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/utils.py#L1102-L1145`,
                `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/patch/platform/patch_parallel_config.py#L7-L28`,
                `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/parallel.py#L229`,
              ];
      if (resolved.tpSpPadded) {
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: this.judgment,
          evidenceLevel: this.evidenceLevel,
          sources: versionSource,
          message: `SP / enable_shared_expert_dp 在 TP=${resolved.spPcpDivisor} (PCP=1) 下通过 pad_num_tokens 将物理 max_num_batched_tokens 从 ${resolved.beforeSpPcpMaxNumBatchedTokens} 向上对齐至 ${resolved.finalMaxNumBatchedTokens}（逻辑调度上限 max_num_scheduled_tokens 保持 ${resolved.beforeSpPcpMaxNumBatchedTokens}）。`,
          effectiveMutation: {
            maxNumBatchedTokens: resolved.finalMaxNumBatchedTokens,
            maxNumScheduledTokens: resolved.beforeSpPcpMaxNumBatchedTokens,
          },
        };
      }
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: versionSource,
        message: `SP 与 PCP>1 叠加时，AscendConfig 已静默将 max_num_batched_tokens 向上取整至 ${resolved.finalMaxNumBatchedTokens}（tp*pcp=${resolved.spPcpDivisor} 的整数倍）。`,
        effectiveMutation: {
          maxNumBatchedTokens: resolved.finalMaxNumBatchedTokens,
        },
      };
    },
  },
  {
    id: "d2-chunked-prefill-decode-budget",
    domain: "batch-tokens",
    title: "Chunked Prefill 每步先扣除在跑 Decode 请求的 Token 预算",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/v1/core/sched/scheduler.py#L735-L738`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/v1/core/sched/scheduler.py#L855-L864`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/v1/core/sched/scheduler.py#L1017-L1019`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/v1/request.py#L337-L338`,
    ],
    description:
      "V1 调度器每步初始化 token_budget=max_num_batched_tokens，先为每条运行中 Decode 请求扣除 1（或 1 + num_spec_tokens）个 token，剩余预算才用于 Prefill 分块。",
    rationale: "高并发 Decode 或大投机步数会显著压缩单步剩余 Prefill 分块容量。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.enableChunkedPrefill === false) return null;
      if (input.numSpecTokens === undefined && input.maxNumBatchedTokens === undefined) return null;
      const spec = input.numSpecTokens ?? 0;
      const perDecodeCost = 1 + spec;
      const resolved = resolveDefaultBatchTokens(input, version);
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `Chunked Prefill 单步总预算 ${resolved.finalMaxNumBatchedTokens} 会先按每条在跑 Decode 请求扣除 ${perDecodeCost} 个 token（1 + ${spec} 个投机 token），剩余额度再分配给 Prefill 分块。`,
        effectiveMutation: { perDecodeTokenDeduction: perDecodeCost },
      };
    },
  },
  {
    id: "d2-pp-non-last-stage-memory-reduction",
    domain: "batch-tokens",
    title: "PP>1 切分层与 KV，且非末段免除 lm_head / logits 峰值显存",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/distributed/utils.py#L211-L244`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/model_executor/models/qwen3.py#L306-L316`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/user_guide/feature_guide/pipeline_parallel.md#L170-L247`,
    ],
    description:
      "PP>1 通过 get_pp_indices 切分 Transformer 层与 KV，并在非末阶段将 lm_head 替换为 PPMissingLayer。",
    rationale: "非末卡单卡权重、KV 与 logits 峰值下降，可承载更高的 max_num_batched_tokens。",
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
        message: `PP=${pp} 将层与 KV 切分至各阶段，并在阶段 0..${pp - 2} 以 PPMissingLayer 替换 lm_head，消除非末卡 logits/采样显存峰值。`,
      };
    },
  },
  {
    id: "d2-cpp-requires-pp-gt-1",
    domain: "batch-tokens",
    title: "动态分块流水线 CPP（profiling_chunk_config）要求 PP > 1（rfork）",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["rfork"],
    sources: [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L87-L98`],
    description:
      "在 rfork 中，pipeline_parallel_size <= 1 时开启 profiling_chunk_config 启动即抛 ValueError。",
    rationale: "动态分块流水线并行（CPP）专用于均衡多 PP 阶段耗时。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const pp = Math.max(1, input.ppSize ?? 1);
      if (!input.profilingChunkEnabled || pp > 1) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: "ValueError: profiling_chunk_config 要求启用流水线并行（pp > 1）。",
        remediation: "设置 --pipeline-parallel-size >= 2，或关闭 profiling_chunk_config。",
      };
    },
  },
  {
    id: "d2-cpp-balance-mutex",
    domain: "batch-tokens",
    title: "CPP 与 enable_balance_scheduling 互斥（rfork）",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["rfork"],
    sources: [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L87-L98`],
    description: "rfork 同时开启 profiling_chunk_config 与 enable_balance_scheduling 抛 ValueError。",
    rationale: "两套策略独立改写分块与调度逻辑，存在冲突。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.profilingChunkEnabled || !input.enableBalanceScheduling) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: "ValueError: profiling_chunk_config 与 enable_balance_scheduling 不可同时开启。",
        remediation: "关闭 profiling_chunk_config 或 enable_balance_scheduling 之一。",
      };
    },
  },
  {
    id: "d2-cpp-min-chunk-clamp",
    domain: "batch-tokens",
    title: "CPP min_chunk 超过 max_num_batched_tokens 时静默截断（rfork）",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["rfork"],
    sources: [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L87-L98`],
    description:
      "在 SP+PCP 回写之前，若 max_num_batched_tokens < profiling_chunk_config.min_chunk，AscendConfig 告警并将 min_chunk 静默截断至 max_num_batched_tokens。",
    rationale: "避免最小分块超过调度器单步 token 上限。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.profilingChunkEnabled || input.profilingMinChunk === undefined) return null;
      const resolved = resolveDefaultBatchTokens(input, version);
      const preSpBatched = resolved.beforeSpPcpMaxNumBatchedTokens;
      if (preSpBatched >= input.profilingMinChunk) return null;
      const sources = this.sources;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources,
        message: `max_num_batched_tokens (${preSpBatched}) < profiling_chunk_config.min_chunk (${input.profilingMinChunk})，框架已将 min_chunk 静默截断为 ${preSpBatched}。`,
        effectiveMutation: { profilingMinChunk: preSpBatched },
      };
    },
  },
  {
    id: "d2-cpp-removed-in-main",
    domain: "batch-tokens",
    title: "profiling_chunk_config 已从 AscendConfig 与 SchedulerConfig 移除",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1798-L1802`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1844-L1847`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L1824-L1828`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L1870-L1873`,
    ],
    description: "v0.34.0 与 main 已移除 profiling_chunk_config 及其所有子键。",
    rationale: '未知调度器字段转发给 Pydantic，由 extra="forbid" 拒收。',
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.profilingChunkEnabled && !input.profilingChunkConfigured) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `ValidationError: ${version} 已移除 profiling_chunk_config 及其所有子键，Pydantic extra="forbid" 拒收该配置。`,
        remediation: "从 additional_config 顶层及 scheduler_config 中删除整个 profiling_chunk_config。",
      };
    },
  },
  {
    id: "d2-batched-tokens-lt-max-seqs",
    domain: "batch-tokens",
    title: "max_num_batched_tokens 小于 max_num_seqs 触发 SchedulerConfig 校验报错",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/scheduler.py#L375-L380`],
    description:
      "vLLM SchedulerConfig 要求单步有效 max_num_batched_tokens >= max_num_seqs，否则无法为全部在途序列每步至少调度 1 个 decode token。",
    rationale: "若 max_num_batched_tokens < max_num_seqs，启动即抛 ValueError。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const resolved = resolveDefaultBatchTokens(input, version);
      if (resolved.beforeSpPcpMaxNumBatchedTokens >= resolved.finalMaxNumSeqs) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `ValueError: SchedulerConfig 初始化校验（先于 SP/PCP 对齐回写执行）要求 max_num_batched_tokens (${resolved.beforeSpPcpMaxNumBatchedTokens}) >= max_num_seqs (${resolved.finalMaxNumSeqs})，将直接拒绝启动。`,
        remediation: `将 --max-num-batched-tokens 调高至 >= ${resolved.finalMaxNumSeqs}，或将 --max-num-seqs 调低至 <= ${resolved.beforeSpPcpMaxNumBatchedTokens}。`,
      };
    },
  },
  {
    id: "d2-batched-tokens-lt-max-model-len-no-chunked",
    domain: "batch-tokens",
    title: "关闭 Chunked Prefill 时 max_num_batched_tokens 小于 max_model_len 抛 ValueError",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/scheduler.py#L361-L373`],
    description:
      "当 enable_chunked_prefill=False 时，SchedulerConfig 校验（先于 SP/PCP 对齐回写）要求 max_num_batched_tokens >= max_model_len，否则单条最长提示词无法在一次非分块步内完成调度。",
    rationale: "非分块 Prefill 要求单步 token 预算完整容纳整条 max_model_len 序列。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.enableChunkedPrefill !== false) return null;
      if (input.maxModelLen === undefined || input.maxModelLen <= 0) return null;
      const resolved = resolveDefaultBatchTokens(input, version);
      if (resolved.beforeSpPcpMaxNumBatchedTokens >= input.maxModelLen) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `ValueError: 已关闭 Chunked Prefill（--no-enable-chunked-prefill），但 max_num_batched_tokens (${resolved.beforeSpPcpMaxNumBatchedTokens}) 小于 max_model_len (${input.maxModelLen})，SchedulerConfig 初始化直接抛 ValueError。`,
        remediation: `开启 Chunked Prefill（默认），或将 --max-num-batched-tokens 调高至 >= ${input.maxModelLen}。`,
      };
    },
  },
];

export function evaluateDomain2Rules(
  input: CouplingCheckInput,
  version: RuleVersion = DEFAULT_RULE_VERSION,
): readonly RuleMatch[] {
  const matches: RuleMatch[] = [];
  for (const rule of domain2Rules) {
    const match = rule.evaluate(input, version);
    if (match) matches.push(match);
  }
  return matches;
}
