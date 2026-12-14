import type { AscendTargetVersion } from "../rules/types";

export type UpgradeTargetVersion = AscendTargetVersion;

export const VALID_ASCEND_COMPILATION_KEYS: ReadonlySet<string> = new Set([
  "enable_npugraph_ex",
  "enable_static_kernel",
  "enable_super_kernel",
  "fuse_norm_quant",
  "fuse_qknorm_rope",
  "fuse_muls_add",
]);

export const VALID_ASCEND_FUSION_KEYS: ReadonlySet<string> = new Set(["fusion_ops_gmmswigluquant"]);

export const VALID_ASCEND_WARMUP_KEYS: ReadonlySet<string> = new Set([
  "enable_early_kernel_warmup",
  "enable_early_nz_warmup",
]);

export const VALID_STAIR_KEYS: ReadonlySet<string> = new Set([
  "load_window_bins",
  "load_risk_quantile",
  "relative_balance_threshold",
  "absolute_balance_threshold",
  "rank_transfer_limit",
  "cross_node_transfer_limit",
  "replica_search_num_stages",
  "replica_search_radius",
  "replica_search_beam_size",
  "placement_search_backtrack_limit",
]);

export const VALID_EPLB_KEYS: ReadonlySet<string> = new Set([
  "dynamic_eplb",
  "expert_map_path",
  "expert_heat_collection_interval",
  "algorithm_execution_interval",
  "expert_map_record_path",
  "num_redundant_experts",
  "eplb_policy_type",
  "eplb_heat_collection_stage",
  "load_collection_phase",
  "stair_config",
]);

export const VALID_EPLB_V2_KEYS: ReadonlySet<string> = new Set([
  "load_collection_phase",
  "mode",
  "stair_config",
  "expert_placement_path",
]);

export const VALID_EPLB_KEYS_BY_TARGET: Readonly<Record<UpgradeTargetVersion, ReadonlySet<string>>> = {
  "v0.30.0": VALID_EPLB_KEYS,
  "v0.32.0rc": VALID_EPLB_KEYS,
  "v0.34.0": VALID_EPLB_V2_KEYS,
  main: VALID_EPLB_V2_KEYS,
};

export const VALID_B1_PAGED_VERIFY_KEYS: ReadonlySet<string> = new Set(["enabled"]);

export const VALID_EXPERT_OFFLOAD_KEYS: ReadonlySet<string> = new Set([
  "enabled",
  "num_device_experts",
  "protected_positions",
  "suffix_experts",
]);

export const VALID_RFORK_EPLB_KEYS: ReadonlySet<string> = new Set([
  "dynamic_eplb",
  "expert_map_path",
  "expert_heat_collection_interval",
  "algorithm_execution_interval",
  "expert_map_record_path",
  "num_redundant_experts",
  "eplb_policy_type",
  "eplb_heat_collection_stage",
]);

export const VALID_REJECTION_SAMPLER_KEYS: ReadonlySet<string> = new Set([
  "enable_block_verify",
  "enable_entropy_verify",
  "posterior_threshold",
  "posterior_alpha",
]);

export const VALID_RL_KEYS: ReadonlySet<string> = new Set([
  "enabled",
  "sleep_mode_extra_cleanup",
  "enable_training_consistency",
  "enable_batch_invariant",
]);

export const VALID_XLITE_GRAPH_KEYS: ReadonlySet<string> = new Set(["enabled", "full_mode"]);

const FINEGRAINED_TP_V030_KEYS = new Set([
  "oproj_tensor_parallel_size",
  "lmhead_tensor_parallel_size",
  "embedding_tensor_parallel_size",
  "mlp_tensor_parallel_size",
]);

const FINEGRAINED_TP_V034_KEYS = new Set([
  "oproj_tensor_parallel_size",
  "lmhead_tensor_parallel_size",
  "embedding_tensor_parallel_size",
  "mlp_tensor_parallel_size",
  "shared_expert_tensor_parallel_size",
  "qkv_iproj_tensor_parallel_size",
  "gproj_tensor_parallel_size",
]);

export const VALID_FINEGRAINED_TP_KEYS_BY_TARGET: Readonly<
  Record<UpgradeTargetVersion, ReadonlySet<string>>
> = {
  "v0.30.0": FINEGRAINED_TP_V030_KEYS,
  "v0.32.0rc": FINEGRAINED_TP_V030_KEYS,
  "v0.34.0": FINEGRAINED_TP_V034_KEYS,
  main: FINEGRAINED_TP_V034_KEYS,
};

const SPARSE_KV_OFFLOAD_V030_KEYS = new Set([
  "enabled",
  "topk_buffer_size",
  "dram_size_per_dp_GB",
  "keep_device_kv_cache",
  "use_fused_overlap",
]);

const SPARSE_KV_OFFLOAD_V034_KEYS = new Set([
  "enabled",
  "topk_buffer_size",
  "dram_size_per_dp_GB",
  "keep_device_kv_cache",
  "store_port_base",
  "use_fused_overlap",
]);

export const VALID_SPARSE_KV_OFFLOAD_KEYS_BY_TARGET: Readonly<
  Record<UpgradeTargetVersion, ReadonlySet<string>>
> = {
  "v0.30.0": SPARSE_KV_OFFLOAD_V030_KEYS,
  "v0.32.0rc": SPARSE_KV_OFFLOAD_V030_KEYS,
  "v0.34.0": SPARSE_KV_OFFLOAD_V034_KEYS,
  main: SPARSE_KV_OFFLOAD_V034_KEYS,
};

export const VALID_SHORT_REQUEST_FIRST_KEYS: ReadonlySet<string> = new Set([
  "enabled",
  "threshold",
  "long_max_wait_ms",
]);

export const VALID_PROFILING_CHUNK_KEYS: ReadonlySet<string> = new Set([
  "enabled",
  "smooth_factor",
  "min_chunk",
  "need_timing",
  "max_fit_chunk",
]);

export const VALID_BATCH_JOB_SCHED_KEYS: ReadonlySet<string> = new Set([
  "enabled",
  "max_jobs",
  "reserve_margin_blocks",
  "reserve_max_blocks",
  "low_available_tokens_threshold",
  "short_decode_token_threshold",
]);

export const VALID_DYNTRA_LB_KEYS: ReadonlySet<string> = new Set([
  "enabled",
  "enable_diagnostics",
  "mode",
  "start_step",
  "end_step",
  "bubble_threshold",
  "long_req_block_threshold",
  "dynamic_max_step",
]);

export const VALID_DYNAMIC_SPEC_KEYS: ReadonlySet<string> = new Set(["method", "method_params"]);
export const VALID_KVPP_KEYS: ReadonlySet<string> = new Set(["size"]);
export const VALID_QUANTIZED_ALL_REDUCE_KEYS: ReadonlySet<string> = new Set([
  "enable",
  "min_numel",
  "quant_dtype",
]);
const SHARED_ENGRAM_V034_KEYS: ReadonlySet<string> = new Set([
  "backend",
  "endpoint",
  "capacity",
  "library_path",
  "listen_port",
  "local_comm_res",
]);

const SHARED_ENGRAM_MAIN_KEYS: ReadonlySet<string> = new Set([
  "backend",
  "endpoint",
  "endpoints",
  "capacity",
  "library_path",
  "listen_port",
  "local_comm_res",
]);

export const VALID_SHARED_ENGRAM_KEYS: ReadonlySet<string> = SHARED_ENGRAM_V034_KEYS;

export const VALID_SHARED_ENGRAM_KEYS_BY_TARGET: Readonly<Record<UpgradeTargetVersion, ReadonlySet<string>>> =
  {
    "v0.30.0": SHARED_ENGRAM_V034_KEYS,
    "v0.32.0rc": SHARED_ENGRAM_V034_KEYS,
    "v0.34.0": SHARED_ENGRAM_V034_KEYS,
    main: SHARED_ENGRAM_MAIN_KEYS,
  };
export const VALID_KV_TRACE_KEYS: ReadonlySet<string> = new Set(["enabled", "action"]);

const SCHEDULER_V030_KEYS = new Set([
  "enable_balance_scheduling",
  "recompute_scheduler_enable",
  "short_request_first_config",
  "profiling_chunk_config",
  "batch_job_sched_config",
  "dyntra_lb_config",
]);

const SCHEDULER_V034_KEYS = new Set([
  "enable_balance_scheduling",
  "recompute_scheduler_enable",
  "short_request_first_config",
  "batch_job_sched_config",
  "dyntra_lb_config",
]);

export const VALID_SCHEDULER_KEYS_BY_TARGET: Readonly<Record<UpgradeTargetVersion, ReadonlySet<string>>> = {
  "v0.30.0": SCHEDULER_V030_KEYS,
  "v0.32.0rc": SCHEDULER_V030_KEYS,
  "v0.34.0": SCHEDULER_V034_KEYS,
  main: SCHEDULER_V034_KEYS,
};

export type AscendFieldPrimitiveSpec =
  | "bool"
  | "strictBool"
  | "optBool"
  | "int"
  | "noBoolInt"
  | "optInt"
  | "float"
  | "noBoolFloat"
  | "str"
  | "optStr"
  | "list"
  | "dict"
  | "optDict"
  | { readonly intEnum: readonly number[] }
  | { readonly optStrEnum: readonly string[] }
  | readonly (string | number)[];
