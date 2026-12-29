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

const VA034 = VERIFIED_COMMITS.vllmAscendV034;
const VAMAIN = VERIFIED_COMMITS.vllmAscendMain;

const BOTH: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>> = {
  "v0.34.0": "supported",
  main: "supported",
};
const RELEASE_ONLY: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>> = {
  "v0.34.0": "supported",
  main: "absent",
};
const MAIN_ONLY: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>> = {
  "v0.34.0": "absent",
  main: "supported",
};
const RETIRED: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>> = {
  "v0.34.0": "retired",
  main: "retired",
};

function dVer(
  status: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>>,
  val: UnifiedParamDefaultValue,
): Readonly<Record<UnifiedParamTargetVersion, UnifiedParamDefaultValue>> {
  return {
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
  opts?: { readonly internal?: boolean; readonly defaultVal?: UnifiedParamDefaultValue },
];

const TOP_LEVEL_SCHEMA_TUPLES: readonly TopSchemaTuple[] = [
  // Factory _NON_USER_INPUT_KEYS & internal derived selectors
  ["refresh", BOTH, "bool", "重建 AscendConfig 实例时是否强制刷新缓存。", { defaultVal: false }],
  ["gdn_prefill_backend", BOTH, undefined, "GDN Prefill 后端选择内部键。", { internal: true }],
  ["kda_prefill_backend", BOTH, undefined, "KDA Prefill 后端选择内部键。", { internal: true }],
  ["scheduler_config", BOTH, undefined, "调度器扩展子配置对象（SchedulerConfig）。"],
  ["dump_config", BOTH, "optDict", "算子精度 Dump 内联配置字典。"],
  ["dump_config_path", BOTH, "optStr", "算子精度 Dump 配置文件路径。"],
  ["enable_sparse_li_c4", BOTH, undefined, "Lightning Indexer C4 稀疏量化内部派生开关。", { internal: true }],
  ["enable_sparse_sfa_turboquant", BOTH, undefined, "SFA TurboQuant 内部派生开关。", { internal: true }],
  ["enable_sp_by_pass", BOTH, undefined, "序列并行旁路内部派生标志。", { internal: true }],
  ["pd_tp_ratio", BOTH, undefined, "PD 跨池 TP 比率内部派生字段。", { internal: true }],
  ["pd_head_ratio", BOTH, undefined, "PD 跨池 KV 头比率内部派生字段。", { internal: true }],
  ["num_head_replica", BOTH, undefined, "单卡 KV 头复制倍数内部派生字段。", { internal: true }],
  ["_sparse_li_c8_layer_ids", BOTH, undefined, "内部派生：LI C8 层号列表。", { internal: true }],
  ["_sparse_li_c8_layer_names", BOTH, undefined, "内部派生：LI C8 层名列表。", { internal: true }],
  ["_sparse_li_c4_layer_ids", BOTH, undefined, "内部派生：LI C4 层号列表。", { internal: true }],
  ["_sparse_li_c4_layer_names", BOTH, undefined, "内部派生：LI C4 层名列表。", { internal: true }],
  ["_sparse_li_layer_filter_enabled", BOTH, undefined, "内部派生：LI 层过滤标志。", { internal: true }],
  // Legacy top-level scheduler keys stripped/resolved by factory
  ["enable_balance_scheduling", BOTH, undefined, "旧顶层均衡调度键（兼容路由至 scheduler_config）。"],
  ["recompute_scheduler_enable", BOTH, undefined, "旧顶层重算调度键（兼容路由至 scheduler_config）。"],
  ["short_request_first_config", BOTH, undefined, "短请求优先调度子配置对象。"],
  ["batch_job_sched_config", BOTH, undefined, "批处理作业调度子配置对象。"],
  // AscendConfig user switches & sub-config containers
  ["multistream_dsv4_dsa_overlap", BOTH, "bool", "DeepSeek-V4 DSA 多流重叠开关。", { defaultVal: true }],
  ["pa_shape_list", BOTH, "list", "PagedAttention 预定义形状白名单。"],
  [
    "ascend_log_path",
    BOTH,
    "str",
    "vLLM-Ascend 自定义日志输出目录。",
    { defaultVal: "~/ascend/log/vllm_ascend" },
  ],
  ["msmonitor_use_daemon", BOTH, "bool", "msMonitor 守护进程采集开关。", { defaultVal: false }],
  ["enable_transpose_kv_cache_by_block", BOTH, "bool", "按块转置 KV Cache 布局开关。", { defaultVal: true }],
  ["ascend_fusion_config", BOTH, undefined, "自定义大算子融合子配置对象（AscendFusionConfig）。"],
  ["eplb_config", BOTH, undefined, "专家负载均衡子配置对象（EplbConfig）。"],
  ["rejection_sampler_config", BOTH, undefined, "投机解码拒绝采样器子配置对象。"],
  ["enable_sparse_sfa_c8", BOTH, "bool", "SFA 稀疏注意力 C8 量化开关。", { defaultVal: false }],
  ["enable_sparse_li_c8", BOTH, "bool", "Lightning Indexer C8 量化开关。", { defaultVal: false }],
  // Version-gated top-level keys
  ["runtime_report_dir", BOTH, "optStr", "Runtime Guard 诊断报告输出目录。"],
  ["runtime_dump_dir", BOTH, "optStr", "Runtime Guard 异常现场 Dump 目录。"],
  ["operator_timeout_ms", MAIN_ONLY, "int", "main 分支算子超时毫秒阈值（0 表示禁用）。", { defaultVal: 0 }],
];

type SubFieldTuple = readonly [
  subConfig: string,
  field: string,
  status: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>>,
  schemaFieldSpec: AscendFieldPrimitiveSpec,
  summaryZh: string,
  defaultVal?: UnifiedParamDefaultValue,
];

const SUBCONFIG_SCHEMA_TUPLES: readonly SubFieldTuple[] = [
  ["ascend_warmup_config", "enable_early_kernel_warmup", BOTH, "bool", "启动期提前预热核函数。", false],
  [
    "eplb_config",
    "expert_map_path",
    RETIRED,
    "optStr",
    "已退役 EPLB V1 专家映射 JSON 路径（MRV2 过滤忽略）。",
  ],
  [
    "eplb_config",
    "expert_heat_collection_interval",
    RETIRED,
    "int",
    "已退役 EPLB V1 热力采集步间隔（MRV2 过滤忽略）。",
  ],
  [
    "eplb_config",
    "algorithm_execution_interval",
    RETIRED,
    "int",
    "已退役 EPLB V1 重排执行步间隔（MRV2 过滤忽略）。",
  ],
  ["eplb_config", "num_redundant_experts", RETIRED, "int", "已退役 EPLB V1 冗余专家数（MRV2 过滤忽略）。"],
  [
    "eplb_config",
    "eplb_policy_type",
    RETIRED,
    { intEnum: [0, 1, 2, 3] },
    "已退役 EPLB V1 策略编号（MRV2 过滤忽略）。",
  ],
  [
    "eplb_config",
    "eplb_heat_collection_stage",
    RETIRED,
    ["all", "prefill", "decode"],
    "已退役 EPLB V1 热力采集阶段（MRV2 过滤忽略）。",
  ],
  [
    "eplb_config",
    "load_collection_phase",
    BOTH,
    ["all", "prefill", "decode"],
    "EPLB V2 负载采集阶段。",
    "all",
  ],
  ["expert_offload_config", "enabled", BOTH, "bool", "启用单卡 MoE 专家卸载。", false],
  ["expert_offload_config", "num_device_experts", BOTH, "optInt", "驻留 NPU 设备的专家数量。"],
  ["expert_offload_config", "protected_positions", BOTH, "optInt", "受保护的常驻专家槽位数。"],
  ["expert_offload_config", "suffix_experts", BOTH, "optInt", "后缀常驻专家数量。"],
  ["rejection_sampler_config", "enable_block_verify", BOTH, "bool", "开启块级拒绝采样验证。", false],
  ["rejection_sampler_config", "enable_entropy_verify", BOTH, "bool", "开启熵门控验证。", false],
  ["rejection_sampler_config", "posterior_threshold", BOTH, "float", "后验概率接收阈值。", 0.09],
  ["rejection_sampler_config", "posterior_alpha", BOTH, "float", "后验熵缩放系数 alpha。", 0.3],
  ["rl_config", "enable_training_consistency", BOTH, "bool", "RL 训推一致性开关。", false],
  ["rl_config", "enable_batch_invariant", BOTH, "bool", "RL 批量不变性开关。", false],
  ["finegrained_tp_config", "lmhead_tensor_parallel_size", BOTH, "int", "细粒度 lm_head TP 切分数。", 1],
  ["finegrained_tp_config", "embedding_tensor_parallel_size", BOTH, "int", "细粒度 embedding TP 切分数。", 1],
  [
    "finegrained_tp_config",
    "shared_expert_tensor_parallel_size",
    BOTH,
    "int",
    "v0.34+ 细粒度共享专家 TP 切分数。",
    1,
  ],
  ["finegrained_tp_config", "gproj_tensor_parallel_size", BOTH, "int", "v0.34+ 细粒度 gproj TP 切分数。", 1],
  ["kv_trace", "enabled", RELEASE_ONLY, "strictBool", "v0.34.0 KV Trace 开关（严格 bool）。", false],
  ["kv_trace", "action", RELEASE_ONLY, ["log", "raise"], "v0.34.0 KV Trace 触发动作（log / raise）。", "log"],
  ["sparse_kv_offload_config", "dram_size_per_dp_GB", BOTH, "int", "每 DP 组主机 DRAM 卸载容量（GB）。", 64],
  ["batch_job_sched_config", "enabled", BOTH, "bool", "启用批处理作业调度器。", false],
  ["batch_job_sched_config", "max_jobs", BOTH, "int", "并发批处理作业数上限。", 0],
  ["batch_job_sched_config", "reserve_margin_blocks", BOTH, "int", "批调度预留 KV 边际块数。", 8],
  ["batch_job_sched_config", "reserve_max_blocks", BOTH, "int", "批调度预留 KV 最大块数。", 2048],
  ["batch_job_sched_config", "low_available_tokens_threshold", BOTH, "int", "低可用 token 告警阈值。", 512],
  ["batch_job_sched_config", "short_decode_token_threshold", BOTH, "int", "短解码请求 token 阈值。", 1024],
  ["short_request_first_config", "enabled", BOTH, "bool", "启用短请求优先调度。", false],
  ["short_request_first_config", "threshold", BOTH, "int", "短请求长度判定阈值。", 0],
  ["short_request_first_config", "long_max_wait_ms", BOTH, "float", "长请求防饿死最大等待毫秒数。", 0],
  ["dyntra_lb_config", "enabled", BOTH, "bool", "启用 DynTra 负载均衡。", false],
  ["dyntra_lb_config", "enable_diagnostics", BOTH, "bool", "开启 DynTra 诊断日志。", false],
  [
    "dyntra_lb_config",
    "mode",
    BOTH,
    ["static", "dynamic"],
    "DynTra 均衡模式（static / dynamic）。",
    "dynamic",
  ],
  ["dyntra_lb_config", "start_step", BOTH, "int", "DynTra 生效起始步。", 250],
  ["dyntra_lb_config", "end_step", BOTH, "int", "DynTra 生效结束步。", -1],
  ["dyntra_lb_config", "bubble_threshold", BOTH, "float", "DynTra 流水气泡触发阈值。", 0.15],
  ["dyntra_lb_config", "long_req_block_threshold", BOTH, "int", "DynTra 长请求块数阈值。", 8],
  ["dyntra_lb_config", "dynamic_max_step", BOTH, "int", "DynTra 动态最大调节步数。", 16],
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
      defaultByVersion: dVer(statusByVersion, opts?.defaultVal ?? null),
      supportedSocs: ALL_ASCEND_SOC_PROFILES,
      silentRewriteIds: [],
      couplingPredicateIds: [],
      summaryZh,
      sources: [
        `vllm-ascend@${VA034}:vllm_ascend/ascend_config.py`,
        `vllm-ascend@${VAMAIN}:vllm_ascend/ascend_config.py`,
      ],
    }),
  ),
  ...SUBCONFIG_SCHEMA_TUPLES.map(
    ([
      subConfig,
      field,
      statusByVersion,
      schemaFieldSpec,
      summaryZh,
      defaultVal,
    ]): UnifiedAscendParamEntry => {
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
        defaultByVersion: dVer(statusByVersion, defaultVal ?? null),
        supportedSocs: NPU_HIGH_END_SOCS,
        silentRewriteIds: [],
        couplingPredicateIds: [],
        summaryZh,
        sources: [`vllm-ascend@${VA034}:vllm_ascend/ascend_config.py`],
      };
    },
  ),
];
