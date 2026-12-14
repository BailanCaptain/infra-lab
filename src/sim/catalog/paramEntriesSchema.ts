import type { AscendFieldPrimitiveSpec } from "../doctor/ascendConfigSchemaKeys";
import { VERIFIED_COMMITS } from "../rules/types";
import {
  ALL_ASCEND_SOC_PROFILES,
  NPU_HIGH_END_SOCS,
  type UnifiedAscendParamEntry,
  type UnifiedParamDefaultValue,
  type UnifiedParamTargetVersion,
  type UnifiedParamVersionSupport,
} from "./types";

const VA030 = VERIFIED_COMMITS.vllmAscendV030;
const VA032 = VERIFIED_COMMITS.vllmAscendV032;
const VA034 = VERIFIED_COMMITS.vllmAscendV034;
const VAMAIN = VERIFIED_COMMITS.vllmAscendMain;

const V_1111: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>> = {
  "v0.30.0": "supported",
  "v0.32.0rc": "supported",
  "v0.34.0": "supported",
  main: "supported",
};
const V_1100: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>> = {
  "v0.30.0": "supported",
  "v0.32.0rc": "supported",
  "v0.34.0": "absent",
  main: "absent",
};
const V_1000: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>> = {
  "v0.30.0": "supported",
  "v0.32.0rc": "absent",
  "v0.34.0": "absent",
  main: "absent",
};
const V_0100: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>> = {
  "v0.30.0": "absent",
  "v0.32.0rc": "supported",
  "v0.34.0": "absent",
  main: "absent",
};
const V_0111: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>> = {
  "v0.30.0": "absent",
  "v0.32.0rc": "supported",
  "v0.34.0": "supported",
  main: "supported",
};
const V_0010: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>> = {
  "v0.30.0": "absent",
  "v0.32.0rc": "absent",
  "v0.34.0": "supported",
  main: "absent",
};
const V_0011: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>> = {
  "v0.30.0": "absent",
  "v0.32.0rc": "absent",
  "v0.34.0": "supported",
  main: "supported",
};
const V_0001: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>> = {
  "v0.30.0": "absent",
  "v0.32.0rc": "absent",
  "v0.34.0": "absent",
  main: "supported",
};

function dVer(
  status: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>>,
  val: UnifiedParamDefaultValue,
): Readonly<Record<UnifiedParamTargetVersion, UnifiedParamDefaultValue>> {
  return {
    "v0.30.0": status["v0.30.0"] === "supported" ? val : null,
    "v0.32.0rc": status["v0.32.0rc"] === "supported" ? val : null,
    "v0.34.0": status["v0.34.0"] === "supported" ? val : null,
    main: status.main === "supported" ? val : null,
  };
}

function inferValueType(spec: AscendFieldPrimitiveSpec | undefined): UnifiedAscendParamEntry["valueType"] {
  if (!spec) return "json";
  if (typeof spec === "string") {
    if (spec === "bool" || spec === "strictBool" || spec === "optBool") return "bool";
    if (spec === "int" || spec === "noBoolInt" || spec === "optInt") return "int";
    if (spec === "float" || spec === "noBoolFloat") return "float";
    if (spec === "str" || spec === "optStr") return "string";
    return "json";
  }
  return "enum";
}

type TopSchemaTuple = readonly [
  key: string,
  status: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>>,
  schemaFieldSpec: AscendFieldPrimitiveSpec | undefined,
  summaryZh: string,
  opts?: { readonly internal?: boolean },
];

const TOP_LEVEL_SCHEMA_TUPLES: readonly TopSchemaTuple[] = [
  // Factory _NON_USER_INPUT_KEYS & internal derived selectors
  ["refresh", V_1111, "bool", "重建 AscendConfig 实例时是否强制刷新缓存。"],
  ["gdn_prefill_backend", V_1111, undefined, "GDN Prefill 后端选择内部键。", { internal: true }],
  ["kda_prefill_backend", V_1111, undefined, "KDA Prefill 后端选择内部键。", { internal: true }],
  ["scheduler_config", V_1111, undefined, "调度器扩展子配置对象（SchedulerConfig）。"],
  ["sparse_kv_offload_config", V_1111, undefined, "稀疏注意力 KV 主机卸载子配置对象。"],
  ["dump_config", V_1111, "optDict", "算子精度 Dump 内联配置字典。"],
  ["dump_config_path", V_1111, "optStr", "算子精度 Dump 配置文件路径。"],
  [
    "enable_sparse_li_c4",
    V_1111,
    undefined,
    "Lightning Indexer C4 稀疏量化内部派生开关。",
    { internal: true },
  ],
  ["enable_sparse_sfa_turboquant", V_1111, undefined, "SFA TurboQuant 内部派生开关。", { internal: true }],
  ["enable_sp_by_pass", V_1111, undefined, "序列并行旁路内部派生标志。", { internal: true }],
  ["pd_tp_ratio", V_1111, undefined, "PD 跨池 TP 比率内部派生字段。", { internal: true }],
  ["pd_head_ratio", V_1111, undefined, "PD 跨池 KV 头比率内部派生字段。", { internal: true }],
  ["num_head_replica", V_1111, undefined, "单卡 KV 头复制倍数内部派生字段。", { internal: true }],
  ["_sparse_li_c8_layer_ids", V_1111, undefined, "内部派生：LI C8 层号列表。", { internal: true }],
  ["_sparse_li_c8_layer_names", V_1111, undefined, "内部派生：LI C8 层名列表。", { internal: true }],
  ["_sparse_li_c4_layer_ids", V_1111, undefined, "内部派生：LI C4 层号列表。", { internal: true }],
  ["_sparse_li_c4_layer_names", V_1111, undefined, "内部派生：LI C4 层名列表。", { internal: true }],
  ["_sparse_li_layer_filter_enabled", V_1111, undefined, "内部派生：LI 层过滤标志。", { internal: true }],
  // Legacy top-level scheduler keys stripped/resolved by factory
  ["enable_balance_scheduling", V_1111, undefined, "旧顶层均衡调度键（兼容路由至 scheduler_config）。"],
  ["recompute_scheduler_enable", V_1111, undefined, "旧顶层重算调度键（兼容路由至 scheduler_config）。"],
  ["short_request_first_config", V_1111, undefined, "短请求优先调度子配置对象。"],
  ["batch_job_sched_config", V_1111, undefined, "批处理作业调度子配置对象。"],
  // AscendConfig user switches & sub-config containers
  ["multistream_dsv4_dsa_overlap", V_1111, "bool", "DeepSeek-V4 DSA 多流重叠开关。"],
  ["pa_shape_list", V_1111, "list", "PagedAttention 预定义形状白名单。"],
  ["ascend_log_path", V_1111, "str", "vLLM-Ascend 自定义日志输出目录。"],
  ["msmonitor_use_daemon", V_1111, "bool", "msMonitor 守护进程采集开关。"],
  ["enable_transpose_kv_cache_by_block", V_1111, "bool", "按块转置 KV Cache 布局开关。"],
  ["ascend_compilation_config", V_1111, undefined, "图编译与 FX 融合子配置对象（AscendCompilationConfig）。"],
  ["ascend_fusion_config", V_1111, undefined, "自定义大算子融合子配置对象（AscendFusionConfig）。"],
  ["ascend_warmup_config", V_1111, undefined, "启动期预热子配置对象（AscendWarmupConfig）。"],
  ["eplb_config", V_1111, undefined, "专家负载均衡子配置对象（EplbConfig）。"],
  ["rejection_sampler_config", V_1111, undefined, "投机解码拒绝采样器子配置对象。"],
  ["rl_config", V_1111, undefined, "强化学习推理模式子配置对象（RLConfig）。"],
  ["xlite_graph_config", V_1111, undefined, "xLite 轻量计算图子配置对象（XliteGraphConfig）。"],
  ["enable_sparse_sfa_c8", V_1111, "bool", "SFA 稀疏注意力 C8 量化开关。"],
  ["enable_sparse_li_c8", V_1111, "bool", "Lightning Indexer C8 量化开关。"],
  // Version-gated top-level keys
  ["dynamic_spec_config", V_1100, undefined, "v0.30/v0.32 动态投机解码配置（v0.34+ 移除）。"],
  ["profiling_chunk_config", V_1100, undefined, "v0.30/v0.32 顶层动态切块子配置（v0.34+ 移除）。"],
  ["enable_dsa_cp", V_1000, "bool", "v0.30 专属 DSA 上下文并行开关。"],
  ["draft_window_size", V_1100, "optInt", "v0.30/v0.32 投机草稿窗口大小。"],
  ["b1_paged_verify_config", V_0100, undefined, "v0.32.0rc 专属 B1 分页验证子配置。"],
  ["runtime_config_path", V_0111, undefined, "v0.32.0rc+ Runtime Guard 配置文件路径。"],
  ["runtime_report_dir", V_0111, "optStr", "v0.32.0rc+ Runtime Guard 诊断报告输出目录。"],
  ["runtime_dump_dir", V_0111, "optStr", "v0.32.0rc+ Runtime Guard 异常现场 Dump 目录。"],
  ["kv_trace", V_0010, undefined, "v0.34.0 专属 KV Trace 诊断子配置。"],
  ["operator_timeout_ms", V_0001, "int", "main 分支算子超时毫秒阈值。"],
];

type SubFieldTuple = readonly [
  subConfig: string,
  field: string,
  status: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>>,
  schemaFieldSpec: AscendFieldPrimitiveSpec,
  summaryZh: string,
];

const SUBCONFIG_SCHEMA_TUPLES: readonly SubFieldTuple[] = [
  ["ascend_warmup_config", "enable_early_kernel_warmup", V_1111, "bool", "启动期提前预热核函数。"],
  ["eplb_config", "expert_map_path", V_1111, "optStr", "静态/初始专家映射 JSON 文件路径。"],
  ["eplb_config", "expert_heat_collection_interval", V_1111, "int", "专家热力采集间隔步数。"],
  ["eplb_config", "algorithm_execution_interval", V_1111, "int", "EPLB 重排算法执行间隔步数。"],
  ["eplb_config", "num_redundant_experts", V_1111, "int", "EPLB 冗余专家副本数。"],
  ["eplb_config", "eplb_policy_type", V_1111, { intEnum: [0, 1, 2, 3] }, "EPLB 均衡策略编号（0–3）。"],
  ["eplb_config", "eplb_heat_collection_stage", V_1111, ["all", "prefill", "decode"], "EPLB 热力采集阶段。"],
  ["eplb_config", "load_collection_phase", V_1111, ["all", "prefill", "decode"], "EPLB 负载采集阶段。"],
  ["b1_paged_verify_config", "enabled", V_0100, "bool", "启用 B1 分页验证。"],
  ["expert_offload_config", "enabled", V_0011, "bool", "启用单卡 MoE 专家卸载。"],
  ["expert_offload_config", "num_device_experts", V_0011, "optInt", "驻留 NPU 设备的专家数量。"],
  ["expert_offload_config", "protected_positions", V_0011, "optInt", "受保护的常驻专家槽位数。"],
  ["expert_offload_config", "suffix_experts", V_0011, "optInt", "后缀常驻专家数量。"],
  ["rejection_sampler_config", "enable_block_verify", V_1111, "bool", "开启块级拒绝采样验证。"],
  ["rejection_sampler_config", "enable_entropy_verify", V_1111, "bool", "开启熵门控验证。"],
  ["rejection_sampler_config", "posterior_threshold", V_1111, "float", "后验概率接收阈值。"],
  ["rejection_sampler_config", "posterior_alpha", V_1111, "float", "后验熵缩放系数 alpha。"],
  ["rl_config", "enable_training_consistency", V_1111, "bool", "RL 训推一致性开关。"],
  ["rl_config", "enable_batch_invariant", V_1111, "bool", "RL 批量不变性开关。"],
  ["finegrained_tp_config", "lmhead_tensor_parallel_size", V_1111, "int", "细粒度 lm_head TP 切分数。"],
  ["finegrained_tp_config", "embedding_tensor_parallel_size", V_1111, "int", "细粒度 embedding TP 切分数。"],
  [
    "finegrained_tp_config",
    "shared_expert_tensor_parallel_size",
    V_0011,
    "int",
    "v0.34+ 细粒度共享专家 TP 切分数。",
  ],
  ["finegrained_tp_config", "gproj_tensor_parallel_size", V_0011, "int", "v0.34+ 细粒度 gproj TP 切分数。"],
  [
    "dynamic_spec_config",
    "method",
    V_1100,
    { optStrEnum: ["dspark", "dflash"] },
    "动态投机方法（dspark / dflash）。",
  ],
  ["dynamic_spec_config", "method_params", V_1100, "dict", "动态投机方法参数字典。"],
  ["kv_trace", "enabled", V_0010, "strictBool", "v0.34.0 KV Trace 开关（严格 bool）。"],
  ["kv_trace", "action", V_0010, ["log", "raise"], "v0.34.0 KV Trace 触发动作（log / raise）。"],
  ["sparse_kv_offload_config", "dram_size_per_dp_GB", V_1111, "int", "每 DP 组主机 DRAM 卸载容量（GB）。"],
  ["profiling_chunk_config", "enabled", V_1100, "bool", "启用动态切块（v0.30/v0.32）。"],
  ["profiling_chunk_config", "smooth_factor", V_1100, "float", "动态切块延迟曲线平滑因子。"],
  ["profiling_chunk_config", "min_chunk", V_1100, "int", "动态切块最小分块 token 数。"],
  ["profiling_chunk_config", "need_timing", V_1100, "optBool", "是否采集切块计时遥测。"],
  ["profiling_chunk_config", "max_fit_chunk", V_1100, "int", "动态切块最大拟合分块大小。"],
  ["batch_job_sched_config", "enabled", V_1111, "bool", "启用批处理作业调度器。"],
  ["batch_job_sched_config", "max_jobs", V_1111, "int", "并发批处理作业数上限。"],
  ["batch_job_sched_config", "reserve_margin_blocks", V_1111, "int", "批调度预留 KV 边际块数。"],
  ["batch_job_sched_config", "reserve_max_blocks", V_1111, "int", "批调度预留 KV 最大块数。"],
  ["batch_job_sched_config", "low_available_tokens_threshold", V_1111, "int", "低可用 token 告警阈值。"],
  ["batch_job_sched_config", "short_decode_token_threshold", V_1111, "int", "短解码请求 token 阈值。"],
  ["short_request_first_config", "enabled", V_1111, "bool", "启用短请求优先调度。"],
  ["short_request_first_config", "threshold", V_1111, "int", "短请求长度判定阈值。"],
  ["short_request_first_config", "long_max_wait_ms", V_1111, "float", "长请求防饿死最大等待毫秒数。"],
  ["dyntra_lb_config", "enabled", V_1111, "bool", "启用 DynTra 负载均衡。"],
  ["dyntra_lb_config", "enable_diagnostics", V_1111, "bool", "开启 DynTra 诊断日志。"],
  ["dyntra_lb_config", "mode", V_1111, ["static", "dynamic"], "DynTra 均衡模式（static / dynamic）。"],
  ["dyntra_lb_config", "start_step", V_1111, "int", "DynTra 生效起始步。"],
  ["dyntra_lb_config", "end_step", V_1111, "int", "DynTra 生效结束步。"],
  ["dyntra_lb_config", "bubble_threshold", V_1111, "float", "DynTra 流水气泡触发阈值。"],
  ["dyntra_lb_config", "long_req_block_threshold", V_1111, "int", "DynTra 长请求块数阈值。"],
  ["dyntra_lb_config", "dynamic_max_step", V_1111, "int", "DynTra 动态最大调节步数。"],
];

/**
 * Remaining AscendConfig Pydantic schema top-level keys & sub-config fields so
 * `UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET`, `UNIFIED_MAIN_ONLY_TOP_LEVEL_KEYS`,
 * `UNIFIED_TOP_LEVEL_FIELD_TYPES`, and `UNIFIED_SUBCONFIG_FIELD_TYPES` are
 * genuinely derived from `UNIFIED_ASCEND_CATALOG` with zero pass-through re-exports.
 */
export const SCHEMA_COMPLEMENT_PARAM_ENTRIES: readonly UnifiedAscendParamEntry[] = [
  ...TOP_LEVEL_SCHEMA_TUPLES.map(
    ([key, statusByVersion, schemaFieldSpec, summaryZh, opts]): UnifiedAscendParamEntry => ({
      canonicalName: `additional_config.${key}`,
      name: key,
      origin: opts?.internal ? "derived_internal" : "additional_config",
      wikiPageId: "ascend-config-system",
      additionalConfigPath: key,
      ownerClass: "AscendConfig",
      ...(opts?.internal ? { isInternalDerived: true } : {}),
      valueType: inferValueType(schemaFieldSpec),
      ...(schemaFieldSpec !== undefined ? { schemaFieldSpec } : {}),
      statusByVersion,
      defaultByVersion: dVer(statusByVersion, null),
      supportedSocs: ALL_ASCEND_SOC_PROFILES,
      silentRewriteIds: [],
      couplingPredicateIds: [],
      summaryZh,
      sources: [
        `vllm-ascend@${VA030}:vllm_ascend/ascend_config.py`,
        `vllm-ascend@${VA032}:vllm_ascend/ascend_config.py`,
        `vllm-ascend@${VA034}:vllm_ascend/ascend_config.py`,
        `vllm-ascend@${VAMAIN}:vllm_ascend/ascend_config.py`,
      ],
    }),
  ),
  ...SUBCONFIG_SCHEMA_TUPLES.map(
    ([subConfig, field, statusByVersion, schemaFieldSpec, summaryZh]): UnifiedAscendParamEntry => {
      const fullPath =
        subConfig === "dyntra_lb_config"
          ? `scheduler_config.dyntra_lb_config.${field}`
          : `${subConfig}.${field}`;
      return {
        canonicalName: `additional_config.${fullPath}`,
        name: field,
        origin: "additional_config",
        wikiPageId: "ascend-config-system",
        additionalConfigPath: fullPath,
        ownerClass: subConfig,
        valueType: inferValueType(schemaFieldSpec),
        schemaFieldSpec,
        statusByVersion,
        defaultByVersion: dVer(statusByVersion, null),
        supportedSocs: NPU_HIGH_END_SOCS,
        silentRewriteIds: [],
        couplingPredicateIds: [],
        summaryZh,
        sources: [`vllm-ascend@${VA030}:vllm_ascend/ascend_config.py`],
      };
    },
  ),
];
