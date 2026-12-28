import { checkMrv2SpeculativeSupport, validateSpeculativeConfigSemantics } from "../../doctor/cliParser";
import { evaluateDomain3Rules } from "../../rules/domain3Quantization";
import { evaluateCpTopologyRules } from "../../rules/domain4CpPd";
import { type CudaGraphMode, isV034OrMain, type RuleVersion, VERIFIED_COMMITS } from "../../rules/types";
import { packedScaleBytes, QSFA_TILE } from "../analyze";
import { conditionalMemory } from "../conditionalMemory";
import { fullExpertCoverage } from "../expertLayout";
import { linearShards } from "../hybridCache";
import { qsaRing } from "../qwenFlashNext";
import type { ModelSpec, QuantPrecisionMap } from "../types";
import {
  evaluateWave3ModelGate,
  getContiguousPpStages,
  getMoeInfo,
  isExplicitDsparkMethod,
  isExplicitMtpMethod,
  isGlmKpoolHybridSpec,
} from "./presetsGate";
import type {
  AscendCalcCardSpec,
  DeployPlanFinding,
  HeadroomStatus,
  KvCacheDtype,
  KvOomStatus,
  SilentRewriteItem,
  WeightPrecision,
} from "./types";

export function collectQ1Findings(params: {
  quantPrecisionMap?: QuantPrecisionMap | undefined;
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  version: RuleVersion;
  weightPrecision: WeightPrecision;
  activationDtype?: "bfloat16" | "float16";
  kvCacheDtype: KvCacheDtype;
  requestedBlockSize: number;
  effectiveBlockSize: number;
  userSpecifiedBlockSize: boolean;
  weightNzMode: 0 | 1 | 2;
  tpSize: number;
  ppSize: number;
  dpSize: number;
  pcpSize: number;
  dcpSize: number;
  epWorldSize: number;
  enableEp: boolean;
  enableEplb?: boolean;
  dynamicEplb?: boolean;
  numRedundantExperts?: number;
  engramCpuOffload: boolean;
  engramDpSharedMemoryDerived: boolean;
  tablePrecisions?: QuantPrecisionMap["conditionalTables"];
  localDp?: number | undefined;
  useV2ModelRunner: boolean;
  userSpecifiedUseV2ModelRunner?: boolean;
  gpuMemoryUtilization: number;
  maxModelLen?: number | undefined;
  isAutoMaxModelLen?: boolean | undefined;
  maxNumBatchedTokens?: number | undefined;
  maxNumSeqs?: number | undefined;
  allowLongMaxModelLen?: boolean | undefined;
  invalidPlanInputReason?: string | undefined;
  cudagraphMode: CudaGraphMode;
  enforceEager: boolean;
  oomStatus: KvOomStatus;
  headroomStatus: HeadroomStatus;
  hasMla: boolean;
  hasCsa2: boolean;
  hasKda: boolean;
  numSpecTokens?: number;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  rawSpeculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  speculativeMethod?: string | undefined;
  rawSpeculativeMethod?: string | undefined;
}): {
  blockers: DeployPlanFinding[];
  silentRewrites: SilentRewriteItem[];
  warnings: DeployPlanFinding[];
} {
  const {
    spec,
    card,
    version,
    weightPrecision,
    activationDtype,
    kvCacheDtype,
    requestedBlockSize,
    effectiveBlockSize,
    userSpecifiedBlockSize,
    weightNzMode,
    tpSize,
    ppSize,
    dpSize,
    pcpSize,
    dcpSize,
    epWorldSize,
    enableEp,
    enableEplb = false,
    dynamicEplb = false,
    numRedundantExperts = 0,
    engramCpuOffload,
    engramDpSharedMemoryDerived,
    useV2ModelRunner,
    userSpecifiedUseV2ModelRunner,
    gpuMemoryUtilization,
    maxModelLen,
    isAutoMaxModelLen,
    maxNumBatchedTokens,
    maxNumSeqs,
    allowLongMaxModelLen,
    invalidPlanInputReason,
    cudagraphMode,
    enforceEager,
    oomStatus,
    headroomStatus,
    hasMla,
    hasCsa2,
    hasKda: _hasKda,
    numSpecTokens = 0,
    speculativeConfig,
    rawSpeculativeConfig,
    speculativeMethod,
    rawSpeculativeMethod,
  } = params;

  const blockers: DeployPlanFinding[] = [];
  const silentRewrites: SilentRewriteItem[] = [];
  const warnings: DeployPlanFinding[] = [];
  if (params.quantPrecisionMap) {
    const entries = params.quantPrecisionMap.layers;
    const incomplete = spec.layers.filter((l) => {
      if (l.mlp.kind !== "moe") return false;
      const grid = entries[l.index]?.expertLayout;
      return grid && !fullExpertCoverage(grid, l.mlp.numExperts);
    });
    if (incomplete.length)
      warnings.push({
        id: "calc-expert-layout-incomplete",
        severity: "warn",
        title: "部分专家投影缺少精度记录",
        message:
          incomplete.length +
          " 层的专家描述不完整。未声明的投影沿用方案精度" +
          (enableEp ? "，按专家均分估计每个 rank，实际峰值和专家放置有关。" : "。"),
        remediation: "请补全量化描述中每个专家的 gate、up、down 投影。",
        sources: ["quant_model_description.json"],
      });
  }
  const firstAttn = spec.layers[0]!.attention;
  const fullAttn = spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention ?? firstAttn;
  const moe = getMoeInfo(spec);

  if (spec.engram?.enabled) {
    const layout = conditionalMemory({
      spec,
      card,
      tp: tpSize,
      pp: ppSize,
      dp: dpSize,
      pcp: pcpSize,
      localDp: params.localDp,
      cpuOffload: engramCpuOffload,
      share: spec.engram.dpSharedMemory || engramDpSharedMemoryDerived,
      tables: params.tablePrecisions,
    });
    if (layout?.issues.length)
      blockers.push({
        id: "calc-conditional-table-layout",
        severity: "error",
        title: "条件嵌入表的精度或分片不兼容",
        message: layout.issues.join("。"),
        remediation: "核对词表分片的量化描述和 TP、DP 配置。",
        sources: [
          spec.engram.kind === "ple"
            ? "vllm-ascend@4fdaeb39:vllm_ascend/models/qwen4_exp/ple_quant.py#L96-L116"
            : "vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/embedding.py#L150-L192",
        ],
      });
  }
  if (invalidPlanInputReason) {
    blockers.push({
      id: "calc-invalid-plan-input",
      severity: "error",
      title: "部署计划输入参数超出合法有限数值范围",
      message: `${invalidPlanInputReason}，vLLM 参数校验会直接拒绝启动。`,
      remediation: "请将 gpuMemoryUtilization 设为 (0, 1] 有限浮点数，并将长度与批大小设为正整数。",
      sources: [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/cache.py#L103-L126`],
    });
  }
  const specCfgToValidate = speculativeConfig ?? rawSpeculativeConfig;
  if (specCfgToValidate !== undefined) {
    const serializedSpecBytes = JSON.stringify(specCfgToValidate).length;
    const specConfigErr =
      serializedSpecBytes > 2048
        ? `ValueError: --speculative-config 合并后的 JSON 长度 ${serializedSpecBytes} 字节超出上限 2048 字节，无法无损透传至 CLI 与分享链接。`
        : validateSpeculativeConfigSemantics(specCfgToValidate, {
            targetTpSize: tpSize,
            version,
            draftVocabSize: spec.vocab,
          });
    if (specConfigErr) {
      blockers.push({
        id: "calc-invalid-speculative-config",
        severity: "error",
        title: "投机解码配置 --speculative-config 参数越界或矛盾",
        message: specConfigErr,
        remediation:
          "确保 method 区分大小写合法、num_speculative_tokens >= 1，且 prompt_lookup_min/max >= 1 且 min <= max。",
        sources: [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/speculative.py#L1102-L1205`],
      });
    } else if (rawSpeculativeConfig !== undefined && !speculativeConfig) {
      blockers.push({
        id: "calc-invalid-speculative-config",
        severity: "error",
        title: "投机解码配置 --speculative-config 结构非法或为空",
        message: "--speculative-config 须为非空合法 JSON 键值对象且包含有效投机参数。",
        remediation: "提供包含有效 method 与 num_speculative_tokens 的非空 JSON 对象。",
        sources: [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/speculative.py#L1102-L1205`],
      });
    }
  }
  if (specCfgToValidate !== undefined || numSpecTokens > 0) {
    const effectiveSpecMethod =
      speculativeMethod ?? (numSpecTokens > 0 ? (spec.numMtpLayers > 0 ? "mtp" : "ngram") : undefined);
    const mrv2SpecErr = checkMrv2SpeculativeSupport({
      version,
      useV2ModelRunner,
      effectiveMethod: effectiveSpecMethod,
      rawMethod: rawSpeculativeMethod,
    });
    if (mrv2SpecErr) {
      const mrv2Anchor =
        version === "v0.30.0"
          ? `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/v2/spec_decode/__init__.py#L25-L78`
          : `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/worker/v2/spec_decode/__init__.py#L25-L84`;
      blockers.push({
        id: "calc-mrv2-spec-method-unsupported",
        severity: "error",
        title: `Model Runner V2 在 ${version} 基线下暂不支持投机解码方法 ${mrv2SpecErr.methodLabel}`,
        message: `vllm_ascend/worker/v2/spec_decode/__init__.py 在启用 MRV2 时对 method=${mrv2SpecErr.methodLabel} 直接抛出 NotImplementedError。`,
        remediation:
          version === "v0.30.0"
            ? "在 v0.30.0 下关闭 VLLM_USE_V2_MODEL_RUNNER=1（回退 MRV1），或改用 mtp / eagle / eagle3 / dspark / dflash / extract_hidden_states，或升级至 main 基线。"
            : "改用 MRV2 已支持的 mtp / eagle / eagle3 / ngram / ngram_gpu / draft_model / dspark / dflash / extract_hidden_states。",
        sources: [mrv2Anchor, "wiki:model-runner-v2"],
      });
    }
  }
  if (firstAttn.v4 && ![32, 64, 128].includes(effectiveBlockSize)) {
    blockers.push({
      id: "calc-v4-block-size",
      severity: "error",
      title: "DeepSeek V4 块大小无对应的昇腾缓存布局",
      message: `当前 block_size=${effectiveBlockSize}，已核对的滑窗和压缩状态页仅覆盖 32、64、128。`,
      remediation: "将 block_size 设为 128 或移除显式设置。",
      sources: ["vllm-ascend@4fdaeb39:vllm_ascend/models/layer/attention/layer.py#L33-L65"],
    });
  }
  if (firstAttn.v4 && dcpSize > 1) {
    blockers.push({
      id: "calc-v4-window-dcp",
      severity: "error",
      title: "DeepSeek V4 滑窗缓存要求 DCP=1",
      message: "滑窗准入计算不支持跨 DCP 分片。",
      remediation: "将 decode_context_parallel_size 设为 1。",
      sources: ["vllm@ced6857a:vllm/v1/kv_cache_interface.py#L816-L840"],
    });
  }
  if (fullAttn.qsa) {
    const legacyPle = version === "v0.30.0" || version === "v0.32.0rc";
    const core =
      version === "v0.30.0"
        ? VERIFIED_COMMITS.vllmV030
        : version === "v0.32.0rc"
          ? VERIFIED_COMMITS.vllmV032
          : VERIFIED_COMMITS.vllmV034;
    const configSource = `vllm@${core}:vllm/model_executor/models/config.py:Qwen4ExpForConditionalGenerationConfig`;
    const layoutSource = "vllm-ascend@4fdaeb39:vllm_ascend/models/qwen4_exp/cache_config.py#L234-L319";
    if (legacyPle && ppSize > 1)
      blockers.push({
        id: "calc-ple-pp",
        severity: "error",
        title: `${version} 的 PLE 查表要求 PP=1`,
        message: "流水线后续阶段无法获得 PLE 所需的原始输入 token ID。",
        remediation: "将 pipeline_parallel_size 设为 1。",
        sources: [configSource],
      });
    if (ppSize > 1 && !legacyPle) {
      const missing = getContiguousPpStages(spec, ppSize).find(
        (stage) =>
          !stage.layers.some((l) => l.attention.linearVariant === "gdn") ||
          (!stage.layers.some((l) => l.attention.qsa) &&
            !(
              stage.stageIndex === stage.stageCount - 1 &&
              numSpecTokens > 0 &&
              spec.numMtpLayers > 0 &&
              isExplicitMtpMethod(speculativeMethod)
            )),
      );
      if (missing)
        blockers.push({
          id: "calc-qsa-pp-layout",
          severity: "error",
          title: "流水段超出已验证的 QSA 布局",
          message: `第 ${missing.stageIndex + 1} 段不能同时提供 QSA 和 GDN 状态，当前无法核实该段的物理页。`,
          remediation: "减少流水段数量，让每段至少包含一层 QSA 和一层 GDN。",
          sources: ["vllm-ascend@4fdaeb39:vllm_ascend/models/qwen4_exp/cache_config.py#L203-L214"],
        });
    }
    const method = speculativeMethod ?? (spec.numMtpLayers ? "mtp" : "ngram");
    if (numSpecTokens > 0 && !["mtp", "ngram", "ngram_gpu"].includes(method))
      blockers.push({
        id: "calc-qsa-spec",
        severity: "error",
        title: "QSA 不支持所选投机方法",
        message: `当前方法为 ${method}。`,
        remediation: "使用原生 MTP、ngram 或 ngram_gpu。",
        sources: [configSource],
      });
    if (pcpSize > 1 || dcpSize > 1 || kvCacheDtype !== "auto")
      blockers.push({
        id: "calc-qsa-pool-domain",
        severity: "error",
        title: "超出当前可核算的 QSA 缓存布局",
        message: "本计算器只验证了未切分上下文的 BF16 主缓存，当前结果不能用作部署依据。",
        remediation: "使用 PCP=1、DCP=1 和自动缓存类型，或另行核实此版本的物理页布局。",
        sources: [layoutSource],
      });
    const ring = qsaRing(fullAttn.qsa, numSpecTokens);
    if (effectiveBlockSize % ring.tokens)
      blockers.push({
        id: "calc-qsa-ring",
        severity: "error",
        title: "QSA 环形缓存长度无法整除逻辑块",
        message: `逻辑块为 ${effectiveBlockSize}，投机窗口需要 ${ring.tokens} 个 token 的环形缓存。`,
        remediation: "减少投机长度，或选取满足环长与 128 对齐的逻辑块。",
        sources: [`vllm@${core}:vllm/models/qwen4_exp/common/${legacyPle ? "qsa_cache" : "qsa_indexer"}.py`],
      });
    if (userSpecifiedBlockSize && effectiveBlockSize !== requestedBlockSize)
      silentRewrites.push({
        id: "calc-qsa-block-size",
        title: "按 GDN 状态页对齐 QSA 逻辑块",
        param: "block_size",
        fromValue: String(requestedBlockSize),
        toValue: String(effectiveBlockSize),
        message: `本次每个逻辑块按 ${effectiveBlockSize} 个 token 估算，底层以 128 个 token 为一页。`,
        sources: [layoutSource, "vllm@ced6857a:vllm/platforms/interface.py"],
      });
  }
  if (
    userSpecifiedBlockSize &&
    effectiveBlockSize > requestedBlockSize &&
    !fullAttn.qsa &&
    spec.layers.some((l) => l.attention.linearVariant === "gdn")
  ) {
    silentRewrites.push({
      id: "calc-gdn-block-size",
      title: "按 GDN 状态页对齐全注意力逻辑块",
      param: "block_size",
      fromValue: String(requestedBlockSize),
      toValue: String(effectiveBlockSize),
      message: `按单层状态页宽度将逻辑块对齐至 ${effectiveBlockSize} 个 token，底层内核页为 128 个 token。`,
      sources: [
        "vllm@ced6857a:vllm/platforms/interface.py#L881-L937",
        "vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L141-L142",
      ],
    });
  }
  if (ppSize > 1) {
    const stages = getContiguousPpStages(spec, ppSize);
    const cut = stages
      .map((s) => s.layers[0])
      .find((l) => l?.attention.reusedIndexFrom !== undefined);
    if (cut)
      blockers.push({
        id: "calc-index-cache-pp",
        severity: "error",
        title: "分段起点依赖前一段的索引结果",
        message: `L${cut.index} 需要 L${cut.attention.reusedIndexFrom} 筛选的位置。本布局无法保证跨流水段传递这份索引。`,
        remediation: "使用 PP=1 或让每一段从独立索引层开始。",
        sources: ["vllm@ced6857a:vllm/model_executor/models/deepseek_v2.py#L1136-L1187"],
      });
    const ds = spec.bundledDspark;
    if (
      (numSpecTokens ?? 0) > 0 &&
      isExplicitDsparkMethod(speculativeMethod) &&
      ds?.kind === "dfly" &&
      ds.targetLayerIds?.length
    ) {
      const lastStart = stages.at(-1)?.layers[0]?.index ?? 0;
      const crossStageTargets = ds.targetLayerIds.filter((id) => id < lastStart);
      if (crossStageTargets.length > 0) {
        blockers.push({
          id: "calc-dfly-target-pp",
          severity: "error",
          title: "DFLY 草稿目标层跨 PP 段分布，当前不支持跨段状态/KV 依赖",
          message: `DFLY 草稿驻留末段（起始于 L${lastStart}），但其 target KV/隐状态来源包含前段层 ${crossStageTargets.map((i) => `L${i}`).join("、")}，无法在当前 PP=${ppSize} 下直接核算跨段复用。`,
          remediation: "改用 PP=1（通过增大 TP/DP 或使用量化满足单段显存），或关闭 DSpark/DFLY 投机解码。",
          sources: ["vllm-ascend@main:vllm_ascend/spec_decode/"],
        });
      }
    }
  }
  if (
    userSpecifiedBlockSize &&
    effectiveBlockSize > requestedBlockSize &&
    (isGlmKpoolHybridSpec(spec) || spec.layers[0]?.attentionResidual)
  ) {
    silentRewrites.push({
      id: spec.layers[0]?.attentionResidual
        ? "calc-kimi-hybrid-block-size-rewrite"
        : "calc-glm-hybrid-block-size-rewrite",
      title: "混合 MLA + KDA 模型自动上调 block_size 以容纳单请求线性状态页",
      param: "block_size",
      fromValue: String(requestedBlockSize),
      toValue: String(effectiveBlockSize),
      message: `vLLM _align_hybrid_block_size 要求单逻辑块的注意力页容量不小于单请求 KDA 状态页，已将 block_size 从 ${requestedBlockSize} 上调至 ${effectiveBlockSize}。`,
      sources: spec.layers[0]?.attentionResidual
        ? ["vllm@v0.34.0:vllm/platforms/interface.py#L1080-L1141"]
        : [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/platforms/interface.py#L920-L944`],
    });
  }
  if (spec.startupConfigErrors && spec.startupConfigErrors.length > 0) {
    for (const err of spec.startupConfigErrors) {
      blockers.push({
        id: err.id,
        severity: "error",
        title: err.title,
        message: err.message,
        remediation: err.remediation,
        sources: [err.source],
      });
    }
  }
  if (maxNumBatchedTokens !== undefined && maxNumSeqs !== undefined && maxNumBatchedTokens < maxNumSeqs) {
    blockers.push({
      id: "calc-batched-tokens-lt-max-seqs",
      severity: "error",
      title: "max_num_batched_tokens 小于 max_num_seqs 触发 SchedulerConfig 报错",
      message: `当前 max_num_batched_tokens=${maxNumBatchedTokens} < max_num_seqs=${maxNumSeqs}，vLLM SchedulerConfig 要求每步至少可为所有并发序列调度 1 个 token。`,
      remediation: `将 max_num_batched_tokens 调高至 >= ${maxNumSeqs}，或将 max_num_seqs 调低至 <= ${maxNumBatchedTokens}。`,
      sources: [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/scheduler.py#L309-L314`],
    });
  }
  const specExt = spec as ModelSpec & {
    derivedMaxPosition?: number | undefined;
    modelMaxLength?: number | undefined;
  };
  const effectiveMaxPosBound =
    specExt.derivedMaxPosition !== undefined
      ? Math.max(specExt.derivedMaxPosition, specExt.modelMaxLength ?? 0)
      : !spec.hasRopeScaling
        ? Math.max(spec.maxPosition, specExt.modelMaxLength ?? 0)
        : undefined;
  if (
    !isAutoMaxModelLen &&
    maxModelLen !== undefined &&
    !allowLongMaxModelLen &&
    effectiveMaxPosBound !== undefined &&
    effectiveMaxPosBound > 0 &&
    maxModelLen > effectiveMaxPosBound
  ) {
    blockers.push({
      id: "calc-max-model-len-exceeds-pos-embeddings",
      severity: "error",
      title: "目标上下文长度超过模型派生位置编码上限",
      message: `当前 max_model_len=${maxModelLen} 超过模型有效位置编码上限 derived_max_model_len=${effectiveMaxPosBound}（max_position_embeddings=${spec.maxPosition}${spec.hasRopeScaling ? "，含 rope_scaling 派生上限" : ""}），vLLM _get_and_verify_max_len 校验会直接抛 ValueError。`,
      remediation: `将 max_model_len 调回 <= ${effectiveMaxPosBound}，或在确认风险后显式设置 VLLM_ALLOW_LONG_MAX_MODEL_LEN=1。`,
      sources: [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/model.py#L2446-L2542`],
    });
  }
  const indivisibleDenseLayer = spec.layers.find(
    (l) => l.mlp.kind === "dense" && l.mlp.intermediate % tpSize !== 0,
  );
  if (indivisibleDenseLayer && indivisibleDenseLayer.mlp.kind === "dense") {
    blockers.push({
      id: "calc-tp-intermediate-indivisible",
      severity: "error",
      title: "稠密 FFN intermediate_size 不能被 TP 整除",
      message: `intermediate_size=${indivisibleDenseLayer.mlp.intermediate} 无法被 TP=${tpSize} 整除，ColumnParallelLinear / MergedColumnParallelLinear 初始化即报错。`,
      remediation: "选择能整除 intermediate_size 的 TP 并行度。",
      sources: ["wiki:tensor-parallel"],
    });
  }
  const kpoolAttn = spec.layers.find((l) => l.attention.indexKpool !== undefined)?.attention;
  const isGlmNextModel = (spec.modelType ?? "").toLowerCase().startsWith("glm5_next");
  const kdaShards = linearShards(spec, version, tpSize, pcpSize);
  const kimiKda =
    spec.layers[0]?.attentionResidual &&
    spec.layers.find((l) => l.attention.kind === "linear_kda")?.attention;
  if (kimiKda && kimiKda.numHeads % kdaShards !== 0)
    blockers.push({
      id: "calc-kimi-kda-heads",
      severity: "error",
      title: "KDA 头数无法均分",
      message: `KDA 的 ${kimiKda.numHeads} 个头无法均分到 ${kdaShards} 个并行分片。`,
      remediation: "调整 TP 和 PCP，使头数可以均分。",
      sources: ["vllm-ascend@4fdaeb39:vllm_ascend/ops/head_parallel.py#L14-L30"],
    });
  if (isGlmNextModel) {
    const glmKdaAttn = spec.layers.find((l) => l.attention.kind === "linear_kda")?.attention;
    if (glmKdaAttn) {
      const kdaSrc = `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/glm5next/kda.py#L148-L162`;
      const kdaHeads = glmKdaAttn.linearNumKeyHeads ?? glmKdaAttn.numHeads;
      if (kdaHeads % kdaShards !== 0) {
        blockers.push({
          id: "calc-glm-kda-heads-tp-indivisible",
          severity: "error",
          title: "GLM-5.3 KDA linear_num_heads 无法均分",
          message: `Glm5NextLinearAttention 断言失败：linear_num_heads=${kdaHeads} 无法均分到 ${kdaShards} 个并行分片。`,
          remediation: "调整 TP 和 PCP，使 KDA 头数可以均分。",
          sources: [kdaSrc],
        });
      }
      if (
        weightPrecision === "fp16" ||
        activationDtype === "float16" ||
        (activationDtype !== "bfloat16" && spec.dtype !== "bfloat16") ||
        card.family === "310P"
      ) {
        blockers.push({
          id: "calc-glm-kda-requires-bf16",
          severity: "error",
          title: "GLM-5.3 AscendC KDA 算子要求 BF16 激活",
          message:
            "Glm5NextLinearAttention 校验：GLM AscendC KDA 要求 model_config.dtype=bfloat16 且 head_dim=128，不支持 FP16 激活。",
          remediation: "切换到支持 BF16 的 A2/A3/A5 卡型并保持 BF16 或 W8A8/FP8（BF16 激活）方案。",
          sources: [kdaSrc],
        });
      }
      if (numSpecTokens > 7) {
        blockers.push({
          id: "calc-glm-kda-spec-tokens-limit",
          severity: "error",
          title: "GLM-5.3 AscendC KDA 投机步数上限为 7",
          message: `Glm5NextLinearAttention 校验：num_speculative_tokens=${numSpecTokens} 超过上限 7（num_spec + 1 <= 8）。`,
          remediation: "将 num_speculative_tokens 调低至 <= 7。",
          sources: [kdaSrc],
        });
      }
      if (numSpecTokens > 0 && (glmKdaAttn.linearConvKernelDim ?? 4) !== 4) {
        blockers.push({
          id: "calc-glm-kda-mtp-conv4",
          severity: "error",
          title: "GLM-5.3 KDA 开启 MTP 投机解码时要求卷积核宽度为 4",
          message: `Glm5NextLinearAttention 校验：开启投机解码（num_spec=${numSpecTokens}）时要求 linear_conv_kernel_dim=4，当前为 ${glmKdaAttn.linearConvKernelDim ?? 4}。`,
          remediation: "将 linear_conv_kernel_dim 恢复为 4，或关闭投机解码。",
          sources: [kdaSrc],
        });
      }
    }
  }
  const hasKpoolCompressBlocker = Boolean(
    spec.startupConfigErrors?.some((e) => e.id === "calc-glm-kpool-compress-required"),
  );
  if (
    isGlmNextModel &&
    hasCsa2 &&
    !hasKpoolCompressBlocker &&
    (kpoolAttn?.indexKpool === undefined || kpoolAttn.indexKpool <= 1)
  ) {
    blockers.push({
      id: "calc-glm-kpool-invalid-ratio",
      severity: "error",
      title: "GLM-Next 索引压缩比 index_kpool 必须大于 1",
      message: `当前 index_kpool=${kpoolAttn?.indexKpool ?? "未设置"}，GLM-Next 索引缓存初始化要求 compress_ratio > 1，否则直接抛 ValueError。`,
      remediation: "将 index_kpool 设为大于 1 且能整除 block_size 与 index_topk 的整数（如 4）。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/glm5next/kv_cache.py#L86-L91`,
      ],
    });
  } else if (kpoolAttn?.indexKpool !== undefined && kpoolAttn.indexKpool > 1) {
    const kpool = kpoolAttn.indexKpool;
    if (requestedBlockSize % kpool !== 0 || effectiveBlockSize % kpool !== 0) {
      const failingBlockSize = requestedBlockSize % kpool !== 0 ? requestedBlockSize : effectiveBlockSize;
      blockers.push({
        id: "calc-glm-kpool-block-size-indivisible",
        severity: "error",
        title: "block_size 不能被 index_kpool 整除触发 GLM-Next ValueError",
        message: `当前 block_size=${failingBlockSize}（初始=${requestedBlockSize}，混合对齐后=${effectiveBlockSize}）无法被 index_kpool=${kpool} 整除，vllm_ascend/models/glm5next/kv_cache.py 启动即抛出 ValueError。`,
        remediation:
          "调整 index_kpool（如 2 / 4 / 8）或显式指定 block_size，使模型初始化与混合对齐后的 block_size 均能被 index_kpool 整除。",
        sources: [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/glm5next/kv_cache.py#L86-L91`,
        ],
      });
    }
    if (kpoolAttn.sparseTopK !== undefined && kpoolAttn.sparseTopK % kpool !== 0) {
      blockers.push({
        id: "calc-glm-kpool-topk-indivisible",
        severity: "error",
        title: "index_topk 不能被 index_kpool 整除触发稀疏索引器 ValueError",
        message: `当前 index_topk=${kpoolAttn.sparseTopK} 无法被 index_kpool=${kpool} 整除，sparse_attn_indexer_kpool 初始化直接报错。`,
        remediation: `调整 index_topk 使其为 index_kpool=${kpool} 的正整数倍。`,
        sources: [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/glm5next/sparse_attn_indexer_kpool.py#L88-L90`,
        ],
      });
    }
  }
  const cedSourceLayers = spec.layers.filter((l) => l.attention.isKvSource === true);
  if (cedSourceLayers.length > 0) {
    const badRatioLayer = cedSourceLayers.find(
      (l) => effectiveBlockSize % Math.max(1, l.attention.kvCompressRatio ?? 1) !== 0,
    );
    if (badRatioLayer) {
      const badR = Math.max(1, badRatioLayer.attention.kvCompressRatio ?? 1);
      blockers.push({
        id: "calc-ced-block-size-indivisible",
        severity: "error",
        title: "block_size 不能被 CED kvCompressRatio 整除",
        message: `当前 block_size=${effectiveBlockSize} 无法被层 #${badRatioLayer.index} 的 compress_ratio=${badR} 整除，CED storage_block_size 对齐失败。`,
        remediation: `将 block_size 设为 ${badR}（A5 需同时为 8）的整数倍（如 128）。`,
        sources: [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/deepseek_v41/cache_config.py#L65-L116`,
        ],
      });
    }
    if (card.family === "A5") {
      if (effectiveBlockSize % 8 !== 0) {
        blockers.push({
          id: "calc-ced-a5-folded-block-size",
          severity: "error",
          title: "Ascend 950 (A5) CED 折叠索引页要求 block_size 为 8 的倍数",
          message: `当前 block_size=${effectiveBlockSize} 不是 8 的倍数，make_folded_index_cache_spec 会抛 ValueError: A5 folded index page must contain full 8-token groups。`,
          remediation: "将 block_size 设为 8 的整数倍（推荐 128）。",
          sources: [
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/deepseek_v41/cache_config.py#L106-L116`,
          ],
        });
      }
      const sampleCed = cedSourceLayers[0]!.attention;
      const cedHeadDim = sampleCed.kvHeadDim ?? sampleCed.kvLoraRank ?? 512;
      const cedIdxDim = sampleCed.indexHeadDim ?? 128;
      if (cedHeadDim !== 512 || cedIdxDim !== 128) {
        blockers.push({
          id: "calc-ced-a5-packed-head-dim",
          severity: "error",
          title: "Ascend 950 (A5) CED 打包缓存仅支持固定维度 (512 / 128)",
          message: `当前 CED 主 KV 维度=${cedHeadDim}、索引维度=${cedIdxDim}；A5 硬件打包缓存要求 MLA_HEAD_DIM=512 且 INDEX_HEAD_DIM=128，否则抛 ValueError。`,
          remediation: "在 A5 上保持标准 512/128 维度，或切换到 A2/A3 通用缓存布局。",
          sources: [
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/deepseek_v41/cache_config.py#L64-L90`,
          ],
        });
      }
    }
  }

  // 1. 310P BF16 blocker & v0.34.0 / main MRV1-removed blocker
  if (isV034OrMain(version) && userSpecifiedUseV2ModelRunner && !useV2ModelRunner) {
    blockers.push({
      id: "calc-main-mrv1-removed",
      severity: "error",
      title: `${version} 基线已移除 Model Runner V1（禁止显式设 VLLM_USE_V2_MODEL_RUNNER=0）`,
      message: `vllm-ascend@${version} 已物理移除 Model Runner V1，显式传入 VLLM_USE_V2_MODEL_RUNNER=0 无法回退 MRV1（在旧过渡提交上直接抛 ValueError，在 v0.34.0 / main 中 worker.py 无条件构造 MRV2 且 vllm/envs.py 已删除该环境变量）。`,
      remediation: "移除 VLLM_USE_V2_MODEL_RUNNER=0（默认运行 MRV2），或切换回 v0.30.0 / v0.32.0rc 基线。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/mrv2_utils.py#L28-L82`,
        "wiki:model-runner-v2",
      ],
    });
  }
  if (card.family === "310P" && weightPrecision === "bf16") {
    blockers.push({
      id: "calc-310p-no-bf16",
      severity: "error",
      title: "Atlas 300I DUO (310P) 不支持 BF16",
      message: "310P 硬件仅支持 FP16 / ModelSlim INT8（如 W8A8SC），不能运行 BF16 权重。",
      remediation: "改选 fp16 或 w8a8sc_310p，并在 vllm serve 中显式传入 --dtype float16。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/device/hardware_profile.py#L310-L332`,
        "wiki:hardware-devices",
      ],
    });
  }

  if (
    weightPrecision === "w4a8" &&
    (params.quantPrecisionMap?.groupSize ?? 0) > 0 &&
    (card.family === "A2" || card.family === "A3")
  ) {
    blockers.push({
      id: "calc-w4a8-group-size",
      severity: "error",
      title: "W4A8 权重采用了分组量化",
      message: `量化描述声明 group_size=${params.quantPrecisionMap?.groupSize}，当前版本的昇腾 INT4 路径要求按通道量化。`,
      remediation: "选择按通道的 W4A8 权重并核对量化描述。仅修改 group_size 字段不会转换权重。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/quantization/methods/w4a8/w4a8.py#L122-L131`,
        "vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w4a8/w4a8.py#L127-L138",
      ],
    });
  }
  // 2. Domain 3 quantization rules (FP8 block & MXFP8 KV block_size)
  const d3Matches = evaluateDomain3Rules(
    {
      hardwareFamily: card.family,
      ...(weightPrecision === "fp8_block"
        ? {
            quantMethod: "fp8",
            hasWeightBlockSize: true,
            activationScheme: "dynamic",
          }
        : {}),
      modelDtype: card.family === "310P" ? "float16" : "bfloat16",
      inFeatures: spec.hidden,
      ...(kvCacheDtype === "mxfp8" ? { cacheDtype: "mxfp8" } : {}),
      blockSize: requestedBlockSize,
      userSpecifiedBlockSize,
    },
    version,
  );
  for (const m of d3Matches) {
    if (m.judgment === "error") {
      const finding: DeployPlanFinding = {
        id: m.ruleId,
        severity: "error",
        title: m.title,
        message: m.message,
        sources: m.sources,
      };
      if (m.remediation !== undefined) finding.remediation = m.remediation;
      blockers.push(finding);
    } else if (m.judgment === "silent-rewrite") {
      silentRewrites.push({
        id: m.ruleId,
        title: m.title,
        param: m.ruleId.includes("block-size") ? "block_size" : "weight_format",
        fromValue: m.ruleId.includes("block-size") ? String(requestedBlockSize) : weightPrecision,
        toValue: m.ruleId.includes("block-size")
          ? String(effectiveBlockSize)
          : String(m.effectiveMutation?.resolvedWeightFormat ?? "bfloat16"),
        message: m.message,
        sources: m.sources,
      });
    } else if (m.judgment === "warn") {
      warnings.push({
        id: m.ruleId,
        severity: "warn",
        title: m.title,
        message: m.message,
        sources: m.sources,
      });
    }
  }

  if (kvCacheDtype === "int8") {
    const invalid = spec.layers.find(
      ({ attention: a }) => packedScaleBytes(a, 1) > 0 && a.kvLoraRank! % QSFA_TILE !== 0,
    );
    if (invalid)
      blockers.push({
        id: "calc-sparse-c8-tile",
        severity: "error",
        title: "稀疏 C8 不支持当前潜向量宽度",
        message: `第 ${invalid.index} 层的 kv_lora_rank=${invalid.attention.kvLoraRank}，无法按 ${QSFA_TILE} 元素分组。显存数值仅用于诊断。`,
        remediation: "将 KV 精度切换为 auto。",
        sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/attention/utils.py#L275-L286`],
      });
  }
  // 3. GQA + INT8 (C8) checkpoint requirement
  const hasModelSlimWeights =
    weightPrecision === "w8a8" ||
    weightPrecision === "w8a8_dynamic" ||
    weightPrecision === "w4a8" ||
    weightPrecision === "w8a8sc_310p";
  if (kvCacheDtype === "int8" && !hasModelSlimWeights && !hasMla) {
    blockers.push({
      id: "calc-gqa-c8-requires-quant-weights",
      severity: "error",
      title: "GQA/MHA INT8 (C8) KV Cache 需要 ModelSlim 量化权重包",
      message:
        "attention_v1.py 校验：标准 GQA/MHA 开启 --kv-cache-dtype int8 必须配合包含 C8 scale 的 ModelSlim 量化权重（w8a8 / w8a8_dynamic / w4a8 / w8a8sc_310p），不能直接用于纯 BF16/FP16 权重。",
      remediation: "将权重精度切换为 ModelSlim 量化方案（含 C8 描述文件），或将 KV 精度保持 auto。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/attention/attention_v1.py#L570-L587`,
      ],
    });
  }
  if (kvCacheDtype === "int8" && effectiveBlockSize % 32 !== 0) {
    warnings.push({
      id: "calc-c8-block-size-32",
      severity: "warn",
      title: "C8 INT8 KV Cache 要求 block_size 为 32 的倍数",
      message: `当前 block_size=${effectiveBlockSize} 不是 32 的倍数，C8 分页 Decode 核函数要求 32 对齐。`,
      remediation: "将 block_size 设为 128（昇腾默认）或 32 的整数倍。",
      sources: ["wiki:kv-cache-quantization"],
    });
  }

  // 4. MXFP8 KV hardware & MLA/DSA attention check
  if (kvCacheDtype === "mxfp8" && card.family !== "A5") {
    blockers.push({
      id: "calc-mxfp8-kv-requires-a5",
      severity: "error",
      title: "MXFP8 (C8_MXFP) KV Cache 仅支持 Ascend 950 (A5)",
      message: `当前卡型 ${card.shortName} (${card.family}) 不支持硬件原生 MXFP8 KV Cache。`,
      remediation: "切换到 Ascend 950DT，或在 A2/A3 上改用 auto / int8 (C8)。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/quantization/methods/kv_cache/mxfp_c8.py#L51-L103`,
      ],
    });
  }
  if (kvCacheDtype === "mxfp8" && hasMla) {
    if (hasCsa2) {
      blockers.push({
        id: "calc-mxfp8-kv-unsupported-dsa",
        severity: "error",
        title: "DSA / CSA2 稀疏 MLA 不支持 MXFP8 KV Cache",
        message:
          "vllm-ascend 的 C8-MXFP (33/32 B/elem) 仅限非 MLA 全注意力 (FullAttentionSpec)；DSA 后端的 supported_kv_cache_dtypes 明确排除 mxfp8，因此本账本不按 33/32 B 计价（仍按模型 dtype 2 B/elem 估算）。",
        remediation: "将 KV 精度切换为 auto / bfloat16，或按 DSA 硬件能力选用 fp8 (A5) / int8 (A3)。",
        sources: [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/model_runner_v1.py#L4699-L4700`,
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/attention/dsa_v1.py#L252-L282`,
          "wiki:kv-cache-quantization",
        ],
      });
    } else {
      silentRewrites.push({
        id: "calc-mxfp8-kv-mla-fallback",
        title: "MXFP8 (C8_MXFP) 仅适用非 MLA 全注意力，MLA 潜向量 KV 回退模型 dtype",
        param: "kv_cache_dtype",
        fromValue: "mxfp8",
        toValue: `${card.family === "310P" ? "float16" : "bfloat16"} (2 B/elem)`,
        message:
          "model_runner_v1.py 仅对 FullAttentionSpec 启用 C8-MXFP (33/32 B/elem)，MLA 潜向量不满足该分支，mla_v1.py 会回退到 model_config.dtype (2 B/elem)；本账本已按 2 B/elem 计价。",
        sources: [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/model_runner_v1.py#L4699-L4700`,
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/attention/mla_v1.py#L1044-L1049`,
          "wiki:kv-cache-quantization",
          "wiki:mla",
        ],
      });
    }
  }

  // 5. TP / PP / CP (PCP+DCP) topology legality & Wave 4 MLA/CSA2/KDA/Engram architecture checks
  const outputGroups = (firstAttn.v4 ?? firstAttn.v41)?.groups;
  if (outputGroups !== undefined && outputGroups % tpSize !== 0) {
    blockers.push({
      id: firstAttn.v4 ? "calc-v4-output-groups" : "calc-v41-output-groups",
      severity: "error",
      title: "分组输出投影无法按当前 TP 切分",
      message: `o_groups=${outputGroups} 无法被 TP=${tpSize} 整除。每个 Rank 需要完整的输出投影组。`,
      remediation: "选择能整除 o_groups 的 TP，并复核 DP 和专家并行规模。",
      sources: [
        firstAttn.v4
          ? "vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v4/model.py"
          : "vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/model.py#L434-L495",
      ],
    });
  }
  if (ppSize > spec.numLayers) {
    blockers.push({
      id: "calc-pp-exceeds-layers",
      severity: "error",
      title: "流水线并行 PP 段数超过模型总层数",
      message: `PP=${ppSize} 超过模型总层数 num_hidden_layers=${spec.numLayers}，会产生无层驻留的空流水段，vLLM get_pp_indices 要求每个 PP 段至少分配 1 层。`,
      remediation: `将 PP 调小至 <= ${spec.numLayers}。`,
      sources: ["wiki:pipeline-parallel"],
    });
  }
  const badQHeadCount =
    firstAttn.numHeads % tpSize !== 0
      ? firstAttn.numHeads
      : fullAttn.kind !== "linear_kda" && fullAttn.numHeads % tpSize !== 0
        ? fullAttn.numHeads
        : isGlmNextModel && spec.numAttentionHeads !== undefined && spec.numAttentionHeads % tpSize !== 0
          ? spec.numAttentionHeads
          : undefined;
  if (badQHeadCount !== undefined) {
    blockers.push({
      id: "calc-tp-q-heads-indivisible",
      severity: "error",
      title: "Q 头数不能被 TP 整除",
      message: `num_attention_heads=${badQHeadCount} 无法被 TP=${tpSize} 整除，模型或 ColumnParallelLinear 切分断言报错。`,
      remediation: "选择能整除 num_attention_heads 的 TP 大小（如 1/2/4/8）。",
      sources: isGlmNextModel
        ? [
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/glm5next/model.py#L625-L626`,
            "wiki:tensor-parallel",
          ]
        : ["wiki:tensor-parallel"],
    });
  }
  if (!hasMla && fullAttn.kind !== "linear_kda") {
    const kvHeadValid =
      fullAttn.numKvHeads >= tpSize ? fullAttn.numKvHeads % tpSize === 0 : tpSize % fullAttn.numKvHeads === 0;
    if (!kvHeadValid) {
      blockers.push({
        id: "calc-tp-kv-heads-indivisible",
        severity: "error",
        title: "KV 头数与 TP 无法对齐",
        message: `num_key_value_heads=${fullAttn.numKvHeads} 与 TP=${tpSize} 既不整除也不能按整数倍复制。`,
        remediation: "调整 TP 使其整除 KV 头数或为 KV 头数的整数倍。",
        sources: ["wiki:tensor-parallel"],
      });
    }
  }

  // Shared Domain 4 CP / DCP / PCP topology legality rules (d4-pcp-requires-mrv2, d4-pcp-dcp-sizing & d4-pcp-full-cudagraph-unsupported)
  const cpMatches = evaluateCpTopologyRules(
    {
      hardwareFamily: card.family,
      tpSize,
      pcpSize,
      dcpSize,
      useV2ModelRunner,
      cudagraphMode,
      useMla: hasMla,
      sfaDcpReplicatedIndexer: hasCsa2 && hasMla && dcpSize > 1,
      ...(fullAttn.kind !== "linear_kda"
        ? {
            numAttentionHeads: fullAttn.numHeads,
            numKvHeads: fullAttn.numKvHeads,
          }
        : {}),
    },
    version,
  );
  for (const m of cpMatches) {
    if (m.judgment === "error") {
      const finding: DeployPlanFinding = {
        id: m.ruleId,
        severity: "error",
        title: m.title,
        message: m.message,
        sources: m.sources,
      };
      if (m.remediation !== undefined) finding.remediation = m.remediation;
      blockers.push(finding);
    } else if (m.judgment === "warn") {
      warnings.push({
        id: m.ruleId,
        severity: "warn",
        title: m.title,
        message: m.message,
        sources: m.sources,
      });
    }
  }

  if (hasMla && tpSize > 1 && dcpSize === 1) {
    const mlaLayer = spec.layers.find((l) => l.attention.kvLoraRank !== undefined)?.attention ?? firstAttn;
    const kvLora = mlaLayer.kvLoraRank ?? 512;
    const qkRope = mlaLayer.qkRopeHeadDim ?? 64;
    warnings.push({
      id: "calc-mla-tp-kv-replicated",
      severity: "warn",
      title: `MLA 潜向量 KV 在 TP=${tpSize} 下全量复制（TP 无法切分单潜向量头）`,
      message:
        `MLA 将 KV 压缩为单一共享潜向量头（num_kv_heads_effective=1，每层每 token 占 (${kvLora}+${qkRope}) 维），` +
        `因此 TP=${tpSize} 不能分摊潜向量 KV 显存，每张 TP 卡均保存 1 份完整潜向量副本；如需沿序列轴切分请启用 DCP>1（--decode-context-parallel-size）。`,
      remediation: "超长上下文场景可启用 DCP=2/4 沿序列轴切分潜向量 KV，或配合 DP+EP 扩展并发。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/attention/mla_v1.py#L126-L154`,
        "wiki:mla",
      ],
    });
  }
  if (hasCsa2 && card.family === "310P") {
    warnings.push({
      id: "calc-csa2-310p-caution",
      severity: "warn",
      title: "CSA2 / SFA 稀疏注意力主要面向 Atlas A2/A3/A5",
      message:
        "310P 缺少 SparseFlashMla / npu_mla_prolog_v3 稀疏融合算子，建议在 Atlas A2/A3/950 上部署 CSA2/DSA 模型。",
      sources: ["wiki:sparse-attention"],
    });
  }
  if (engramDpSharedMemoryDerived) {
    const isV030 = version === "v0.30.0";
    silentRewrites.push({
      id: "calc-engram-mrv2-auto-dp-shared",
      title: "昇腾 MRV2 自动启用 Engram 节点内共享（dp_shared_memory=true）",
      param: "engram_config.dp_shared_memory",
      fromValue: "false",
      toValue: "true",
      message: !isV030
        ? `AscendConfig.derive_and_validate 在 MRV2 + cpu_offload=true 且 DP×PCP=${dpSize * pcpSize} > 1 时自动置 dp_shared_memory=True，同机共享 1 份 Host DRAM 表。`
        : engramCpuOffload
          ? `v0.30.0 的 AscendConfig.derive_and_validate 在 MRV2 且 DP×PCP=${dpSize * pcpSize} > 1 时自动置 dp_shared_memory=True，同机共享 1 份 Host DRAM 表。`
          : `v0.30.0 的 AscendConfig.derive_and_validate 未检查 cpu_offload，在 MRV2 且 DP×PCP=${dpSize * pcpSize} > 1 时仍自动把 dp_shared_memory 改写为 True，随后触发 cpu_offload=True 校验冲突（main 已补齐 cpu_offload 前提）。`,
      sources: [
        !isV030
          ? `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L810-L818`
          : `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/ascend_config.py#L681-L689`,
        "wiki:engram-conditional-memory",
      ],
    });
  }
  const effectiveQ1EngramDpShared = Boolean(
    spec.engram?.enabled && (spec.engram.dpSharedMemory || engramDpSharedMemoryDerived),
  );
  if (effectiveQ1EngramDpShared && !engramCpuOffload) {
    const v030WouldAutoDerive = version === "v0.30.0" && useV2ModelRunner && (dpSize > 1 || pcpSize > 1);
    const explicitlyRequestedShare = Boolean(spec.engram?.dpSharedMemory);
    blockers.push({
      id: "calc-engram-dp-shared-requires-cpu-offload",
      severity: "error",
      title: "engram_dp_shared_memory=true 必须同时开启 engram_cpu_offload=true",
      message: engramDpSharedMemoryDerived
        ? "v0.30.0 在 MRV2 + DP/PCP>1 下未检查 cpu_offload 即把 dp_shared_memory 改写为 True，与 EngramConfig 的 dp_shared_memory requires cpu_offload=True 校验冲突报错阻断（main@8d6180e2 已修复该推导条件）。"
        : "vllm/config/engram.py 与 embedding.py 校验：dp_shared_memory 通过 /dev/shm 在同节点共享 Host DRAM 词表，禁止在 cpu_offload=false（NPU HBM 常驻）时启用。",
      remediation: v030WouldAutoDerive
        ? explicitlyRequestedShare
          ? pcpSize > 1
            ? "开启 engram_cpu_offload=true，或切至 main 基线并同时将 engram_dp_shared_memory 设为 false（PCP>1 强制要求 MRV2，v0.30.0 下仅关闭 dp_shared_memory 仍会被自动改回 true）。"
            : "开启 engram_cpu_offload=true，或同时将 engram_dp_shared_memory 设为 false 并关闭 MRV2（或切至 main 基线，v0.30.0 在 MRV2+DP>1 下仅关闭 dp_shared_memory 仍会被自动改回 true）。"
          : pcpSize > 1
            ? "开启 engram_cpu_offload=true，或切至 main 基线（PCP>1 强制要求 MRV2，v0.30.0 下关闭 dp_shared_memory 仍会被自动改回 true）。"
            : "开启 engram_cpu_offload=true，或关闭 MRV2（VLLM_USE_V2_MODEL_RUNNER=0）/ 切至 main 基线（v0.30.0 在 MRV2+DP>1 下关闭 dp_shared_memory 仍会被自动改回 true）。"
        : "开启 engram_cpu_offload=true，或关闭 engram_dp_shared_memory。",
      sources: [
        `vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/engram.py#L51-L86`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/ascend_config.py#L681-L689`,
        "wiki:engram-conditional-memory",
      ],
    });
  } else if (spec.engram?.enabled && spec.engram.dpSharedMemory && dpSize * pcpSize <= 1) {
    blockers.push({
      id: "calc-engram-dp-shared-mem-dp1",
      severity: "error",
      title: "engram_dp_shared_memory=true 禁止单成员共享组（DP×PCP=1）",
      message:
        "vllm/config/engram.py 与 embedding.py 校验：显式启用 dp_shared_memory 时要求共享组大小 DP×PCP > 1，单成员共享组启动期直接报错阻断。",
      remediation: "将 DP 或 PCP 调整为 2 或更大，或关闭 engram_dp_shared_memory。",
      sources: [
        `vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/engram.py#L51-L86`,
        "wiki:engram-conditional-memory",
      ],
    });
  }

  // 6. MoE / 310P / OOM / Headroom checks
  if (moe.isMoe && !enableEp) {
    const expertSliceDiv = tpSize * dpSize * pcpSize;
    const badMoeLayer = spec.layers.find(
      (l) => l.mlp.kind === "moe" && l.mlp.moeIntermediate % expertSliceDiv !== 0,
    );
    if (badMoeLayer && badMoeLayer.mlp.kind === "moe") {
      blockers.push({
        id: "calc-moe-no-ep-intermediate-indivisible",
        severity: "error",
        title: "MoE 关闭 EP 时 moe_intermediate_size 无法被 TP×DP×PCP 整除",
        message: `EP=off 时 FusedMoEConfig 将专家按 TP×DP×PCP = ${tpSize}×${dpSize}×${pcpSize} = ${expertSliceDiv} 展平切分，层 ${badMoeLayer.index} 的 moe_intermediate_size=${badMoeLayer.mlp.moeIntermediate} 无法整除（${(badMoeLayer.mlp.moeIntermediate / expertSliceDiv).toFixed(2)}），启动期断言报错。`,
        remediation: `调整 TP/DP/PCP 使乘积整除 ${badMoeLayer.mlp.moeIntermediate}，或开启 --enable-expert-parallel。`,
        sources: ["wiki:expert-parallel", "wiki:moe"],
      });
    }
  }
  if (moe.isMoe && enableEp && epWorldSize > moe.numExperts) {
    blockers.push({
      id: "calc-ep-exceeds-experts",
      severity: "error",
      title: "EP 并行度超过路由专家总数",
      message: `EP=${epWorldSize} > num_experts=${moe.numExperts}。`,
      remediation: "降低 DP/TP 或关闭 EP。",
      sources: ["wiki:expert-parallel"],
    });
  } else if (moe.isMoe && enableEp && moe.numExperts % epWorldSize !== 0) {
    warnings.push({
      id: "calc-ep-uneven-experts",
      severity: "warn",
      title: "专家数不能被 EP 整除",
      message: `${moe.numExperts} 个路由专家分配到 EP=${epWorldSize} 时各卡专家数不均，显存按最重卡 ceil 计算。`,
      sources: ["wiki:expert-parallel"],
    });
  }
  const safeRedundant = Math.max(0, Math.trunc(numRedundantExperts));
  if (moe.isMoe && safeRedundant > 0) {
    if (!enableEplb && !dynamicEplb) {
      blockers.push({
        id: "calc-eplb-redundant-without-eplb",
        severity: "error",
        title: "配置了冗余专家数但未开启 EPLB",
        message: `num_redundant_experts=${safeRedundant} > 0，但未开启 --enable-eplb（或 dynamic_eplb），上游启动校验直接报错。`,
        remediation: "添加 --enable-eplb，或将 num_redundant_experts 设为 0。",
        sources: ["wiki:eplb", `vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/parallel.py#L525-L565`],
      });
    }
    if (!enableEp) {
      blockers.push({
        id: "calc-eplb-redundant-without-ep",
        severity: "error",
        title: "EPLB 冗余专家要求开启专家并行（EP）",
        message: `num_redundant_experts=${safeRedundant} > 0 时必须启用 --enable-expert-parallel。`,
        remediation: "添加 --enable-expert-parallel，或将 num_redundant_experts 设为 0。",
        sources: ["wiki:eplb"],
      });
    }
    if (card.family === "A2" || card.family === "310P") {
      blockers.push({
        id: "calc-eplb-redundant-unsupported-hardware",
        severity: "error",
        title: `${card.shortName} 不支持 EPLB 冗余专家副本`,
        message: `官方文档明确规定 Atlas A2 与 310P 不支持冗余专家（num_redundant_experts=${safeRedundant} 仅 Atlas A3 / 昇腾 950 支持）。`,
        remediation: "将 num_redundant_experts 改为 0（仅做专家换位均衡），或切换至 Atlas A3 / Ascend 950。",
        sources: [
          "wiki:eplb",
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L24-L90`,
        ],
      });
    }
    if (enableEp && (moe.numExperts + safeRedundant) % epWorldSize !== 0) {
      blockers.push({
        id: "calc-eplb-redundant-indivisible",
        severity: "error",
        title: "EPLB 总物理专家槽位无法被 EP 整除",
        message: `(num_experts=${moe.numExperts} + num_redundant_experts=${safeRedundant}) = ${moe.numExperts + safeRedundant} 无法被 EP=${epWorldSize} 整除，启动期断言 (n_expert + n_redundant) % ep_size == 0 失败。`,
        remediation: `将 num_redundant_experts 调整为满足 (${moe.numExperts} + n) % ${epWorldSize} == 0 的值。`,
        sources: [
          "wiki:eplb",
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/eplb/core/eplb_utils.py#L50-L162`,
        ],
      });
    }
  }
  if (moe.isMoe && weightPrecision === "w8a8") {
    warnings.push({
      id: "calc-static-w8a8-linear-only",
      severity: "warn",
      title: "v0.30.0 静态 W8A8 仅覆盖线性层，不含 MoE 专家",
      message: "MoE 路由专家在 v0.30.0 通常使用 W8A8_DYNAMIC；静态 W8A8 仅注册在 linear 层。",
      remediation: "MoE 模型推荐选用 w8a8_dynamic。",
      sources: ["wiki:quantization"],
    });
  }
  if (card.family !== "310P" && weightPrecision === "w8a8sc_310p") {
    warnings.push({
      id: "calc-w8a8sc-310p-only",
      severity: "warn",
      title: "W8A8SC 面向 Atlas 300I DUO (310P)",
      message: `当前卡型为 ${card.shortName}，推荐使用 w8a8_dynamic 而非 310P 专用 W8A8SC 权重包。`,
      sources: ["wiki:hardware-devices"],
    });
  }
  if (card.family === "310P") {
    if (weightNzMode !== 2) {
      silentRewrites.push({
        id: "calc-310p-force-nz",
        title: "310P 自动启用 FORCE_NZ 且 KV 预算减半",
        param: "weight_nz_mode / kv_budget",
        fromValue: `nz=${weightNzMode}, kv=100%`,
        toValue: "FORCE_NZ, kv=available//2",
        message: "Atlas 300I DUO 强制 FRACTAL_NZ，且 worker_310p.py 将可用 KV 显存除以 2 留作算子工作区。",
        sources: [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/_310p/worker_310p.py#L140-L153`,
        ],
      });
    }
    if (!enforceEager && cudagraphMode !== "NONE") {
      warnings.push({
        id: "calc-310p-no-npugraph-ex",
        severity: "warn",
        title: "310P 不支持 NPUGRAPH_EX",
        message: "310P 自动禁用 npugraph_ex / static_kernel / super_kernel，生产常直接开启 --enforce-eager。",
        sources: ["wiki:hardware-devices"],
      });
    }
  }
  if (moe.isMoe && ppSize > 1 && dpSize > 1) {
    warnings.push({
      id: "calc-moe-pp-dp-caution",
      severity: "warn",
      title: "MoE 同时开启 PP>1 与 DP>1 存在并行约束",
      message: "vllm-ascend 多版本中 MoE 同时启用 PP>1 与 DP>1 受限于通信组编排，建议优先 TP+EP 或 DP+EP。",
      sources: ["wiki:expert-parallel"],
    });
  }
  if (gpuMemoryUtilization >= 0.95) {
    warnings.push({
      id: "calc-high-gpu-util",
      severity: "warn",
      title: `gpu_memory_utilization=${gpuMemoryUtilization.toFixed(2)} 过高`,
      message: "预算外 1−u 余量过薄，切完 KV 后的 ACLGraph capture_model() 与运行期延迟缓冲极易 OOM。",
      remediation: "建议保持默认 0.92，大批量或长上下文部署保守降至 0.90 或 0.85。",
      sources: ["wiki:kv-cache-memory-profiling"],
    });
  }

  if (oomStatus === "weights_exceed_budget") {
    blockers.push({
      id: "calc-oom-stage3-weights",
      severity: "error",
      title: "第 3 级权重超出单卡显存预算（加载期 OOM）",
      message: "仅常驻模型权重就超过 total_memory × u，无法完成 load_model()。",
      remediation: "增加 TP/PP/EP 卡数，或改用 W8A8 / W4A8 量化权重。",
      sources: ["wiki:kv-cache-memory-profiling"],
    });
  } else if (oomStatus === "weights_plus_activation_exceed_budget" || oomStatus === "non_kv_exceeds_budget") {
    blockers.push({
      id: "calc-oom-stage45-profile",
      severity: "error",
      title:
        oomStatus === "weights_plus_activation_exceed_budget"
          ? "第 4 级试跑激活峰值打爆单卡预算（profile_run OOM）"
          : "第 5 级非 Torch 增量（含 HCCL）叠加后打爆单卡预算",
      message: "权重 + 试跑激活峰值 + 非 Torch 增量已耗尽 total_memory × u，无可用 KV 显存。",
      remediation: "增加卡数、降低 max_num_batched_tokens 或采用权重量化。",
      sources: ["wiki:kv-cache-memory-profiling"],
    });
  } else if (oomStatus === "insufficient_for_single_max_len_seq") {
    blockers.push({
      id: "calc-oom-stage6-single-seq",
      severity: "error",
      title: "第 6 级 KV 池不足以容纳 1 条 max_model_len 请求",
      message: "扣除 1 个 null block 后剩余 KV 块数不足 1 条满长上下文，vLLM 准入校验将直接报错退出。",
      remediation: "调小 --max-model-len、开启 C8 KV 量化或增加卡数。",
      sources: ["wiki:kv-cache-memory-profiling"],
    });
  } else if (oomStatus === "tight_budget_oom_risk") {
    warnings.push({
      id: "calc-tight-kv-budget",
      severity: "warn",
      title: "显存预算偏紧：上界开销存在 OOM 风险",
      message: "按点估计可切出 KV 块，但若实机激活/非 Torch 落到区间上界可能触发 OOM。",
      remediation: "建议用 Mode B 启动日志实测复核或预留更多卡数。",
      sources: ["wiki:kv-cache-memory-profiling"],
    });
  }

  if (headroomStatus === "overflow") {
    blockers.push({
      id: "calc-stage7-headroom-overflow",
      severity: "error",
      title: "第 7 级 ACLGraph + 150 MiB 裕度超出预算外 1−u 余量",
      message: "切完 KV 后录图阶段（capture_model）下界需求已超过 M_total × (1 − u)，大概率录图 OOM。",
      remediation:
        "降低 gpu_memory_utilization（如 0.88/0.85）、减少 cudagraph 录制档数或启用 --enforce-eager。",
      sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/worker.py#L907-L949`],
    });
  } else if (headroomStatus === "risk") {
    warnings.push({
      id: "calc-stage7-headroom-risk",
      severity: "warn",
      title: "第 7 级 ACLGraph 上界接近或超出预算外 1−u 余量",
      message: "若同卡有少量启动前占用或录图偏大，可能击穿 1−u 预算外余量。",
      remediation: "可将 gpu_memory_utilization 降至 0.90，或通过 Mode B 核对实际 NPU graph memory。",
      sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/worker.py#L907-L949`],
    });
  }

  return { blockers, silentRewrites, warnings };
}

import {
  DEPLOY_TOOL_NUMERIC_BOUNDS,
  DOCTOR_MODEL_TRAIT_BOUNDS,
  DOCTOR_MODEL_TRAIT_JSON_SCHEMA_PROPERTIES,
  DOCTOR_MODEL_TRAIT_KEYS,
  type DoctorModelTraitKey,
  type DoctorModelTraitOverride,
} from "../../shared/doctorTraitContract";

export {
  DEPLOY_TOOL_NUMERIC_BOUNDS,
  DOCTOR_MODEL_TRAIT_BOUNDS,
  DOCTOR_MODEL_TRAIT_JSON_SCHEMA_PROPERTIES,
  DOCTOR_MODEL_TRAIT_KEYS,
  type DoctorModelTraitKey,
  type DoctorModelTraitOverride,
};

export function extractDoctorModelTraitsFromSpec(spec: ModelSpec): DoctorModelTraitOverride {
  const moe = getMoeInfo(spec);
  const fullAttn =
    spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention ?? spec.layers[0]?.attention;
  const kdaAttn = spec.layers.find((l) => l.attention.kind === "linear_kda")?.attention;
  const hasMla = spec.layers.some(
    (l) => l.attention.kind === "mla" || (l.attention.kind === "dsa" && l.attention.kvLoraRank !== undefined),
  );
  const isGlmNext = (spec.modelType ?? "").toLowerCase().startsWith("glm5_next");
  const resolvedNumAttnHeads = isGlmNext
    ? (spec.numAttentionHeads ?? fullAttn?.numHeads)
    : fullAttn?.numHeads;
  return {
    isMoe: moe.isMoe,
    useMla: hasMla,
    hasKda: Boolean(kdaAttn),
    ...(spec.modelType ? { modelType: spec.modelType } : {}),
    ...(kdaAttn ? { linearNumHeads: kdaAttn.linearNumKeyHeads ?? kdaAttn.numHeads } : {}),
    ...(moe.isMoe ? { numExperts: moe.numExperts, numExpertsPerTok: moe.topK } : {}),
    ...(fullAttn
      ? {
          ...(resolvedNumAttnHeads !== undefined ? { numAttentionHeads: resolvedNumAttnHeads } : {}),
          numKvHeads: fullAttn.numKvHeads,
          headDim: fullAttn.headDim,
        }
      : {}),
  };
}

export function resolveDoctorModelTraits(
  modelId?: string,
  override?: { [K in keyof DoctorModelTraitOverride]?: DoctorModelTraitOverride[K] | undefined },
): DoctorModelTraitOverride | undefined {
  let base: DoctorModelTraitOverride | undefined;
  const trimmed = modelId?.trim();
  if (trimmed && trimmed.toLowerCase() !== "auto") {
    const gate = evaluateWave3ModelGate(trimmed);
    if (gate.ok && gate.supportedInWave3) {
      base = extractDoctorModelTraitsFromSpec(gate.spec);
    }
  }
  const merged: Record<string, unknown> = {};
  if (base) {
    for (const [k, v] of Object.entries(base)) {
      if (v !== undefined) merged[k] = v;
    }
  }
  if (override) {
    for (const [k, v] of Object.entries(override)) {
      if (v !== undefined) merged[k] = v;
    }
    if (override.hasKda === false && override.linearNumHeads === undefined) {
      delete merged.linearNumHeads;
    }
  }
  return Object.keys(merged).length > 0 ? (merged as DoctorModelTraitOverride) : undefined;
}
