import { VERIFIED_COMMITS } from "../rules/types";
import {
  ALL_ASCEND_SOC_PROFILES,
  ascendFamilyToSocProfile,
  NPU_HIGH_END_SOCS,
  UNIFIED_PARAM_VERSIONS,
  type UnifiedCouplingEvalContext,
  type UnifiedCouplingFinding,
  type UnifiedCouplingPredicate,
  type UnifiedParamTargetVersion,
  type UnifiedSilentRewriteRule,
} from "./types";

const VA030 = VERIFIED_COMMITS.vllmAscendV030;
const VA034 = VERIFIED_COMMITS.vllmAscendV034;
const VAMAIN = VERIFIED_COMMITS.vllmAscendMain;

/**
 * Single-source upstream vLLM `--kv-cache-dtype` allowlists across the 4-version Ascend window.
 * Consumed directly by `knobConflictEngine.ts` and `unifiedAscendCatalog.ts`.
 */
export const BASE_KV_CACHE_DTYPES = [
  "auto",
  "float16",
  "bfloat16",
  "int8",
  "mxfp8",
  "fp8",
  "fp8_e4m3",
  "fp8_e5m2",
  "fp8_inc",
  "fp8_ds_mla",
  "nvfp4_ds_mla",
  "turboquant_k8v4",
  "turboquant_4bit_nc",
  "turboquant_k3v4_nc",
  "turboquant_3bit_nc",
  "int4_per_token_head",
  "int8_per_token_head",
  "fp8_per_token_head",
  "nvfp4",
  "nvfp4_4over6",
] as const;

const V034_MAIN_KV_CACHE_DTYPES: ReadonlySet<string> = new Set([
  ...BASE_KV_CACHE_DTYPES,
  "octave_k3v4",
  "octave_k3v3",
  "octave_k3v3_compact",
  "ultraquant_4bit",
]);

export const UPSTREAM_KV_CACHE_DTYPES_BY_VERSION: Readonly<
  Record<UnifiedParamTargetVersion, ReadonlySet<string>>
> = {
  "v0.30.0": new Set(BASE_KV_CACHE_DTYPES),
  "v0.32.0rc": new Set(BASE_KV_CACHE_DTYPES),
  "v0.34.0": V034_MAIN_KV_CACHE_DTYPES,
  main: V034_MAIN_KV_CACHE_DTYPES,
};

/** KV cache dtypes with concrete Ascend kernel implementations (not merely upstream CLI accepted). */
export const ASCEND_IMPLEMENTED_KV_CACHE_DTYPES: ReadonlySet<string> = new Set([
  "auto",
  "float16",
  "bfloat16",
  "int8",
  "fp8",
  "fp8_e4m3",
  "mxfp8",
  "turboquant_4bit_nc",
]);

function readBool(val: string | number | boolean | undefined): boolean | undefined {
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val === 1 ? true : val === 0 ? false : undefined;
  if (typeof val === "string") {
    const low = val.trim().toLowerCase();
    if (low === "true" || low === "1" || low === "yes") return true;
    if (low === "false" || low === "0" || low === "no") return false;
  }
  return undefined;
}

function readNum(val: string | number | boolean | undefined): number | undefined {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val.trim());
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

export const UNIFIED_SILENT_REWRITE_RULES: readonly UnifiedSilentRewriteRule[] = [
  {
    id: "sr-npugraph-ex-graph-or-310p",
    paramCanonicalName: "additional_config.ascend_compilation_config.enable_npugraph_ex",
    conditionSummary: "图模式为 PIECEWISE / FULL_AND_PIECEWISE / NONE，或硬件为 310P 时静默置 False",
    fromPattern: "true",
    toEffectiveValue: false,
    appliesToVersions: UNIFIED_PARAM_VERSIONS,
    appliesToSocs: ALL_ASCEND_SOC_PROFILES,
    predicate: (ctx) =>
      ctx.soc === "310P" ||
      ctx.graphMode === "PIECEWISE" ||
      ctx.graphMode === "FULL_AND_PIECEWISE" ||
      ctx.graphMode === "NONE",
    source: `vllm-ascend@${VA030}:vllm_ascend/platform.py#L1306-L1352`,
  },
  {
    id: "sr-static-kernel-cleared-without-full-graph",
    paramCanonicalName: "additional_config.ascend_compilation_config.enable_static_kernel",
    conditionSummary: "非全图模式或 310P 硬件上 enable_static_kernel 随 enable_npugraph_ex 一并静默置 False",
    fromPattern: "true",
    toEffectiveValue: false,
    appliesToVersions: UNIFIED_PARAM_VERSIONS,
    appliesToSocs: ALL_ASCEND_SOC_PROFILES,
    predicate: (ctx) => ctx.soc === "310P" || ctx.graphMode !== "FULL_DECODE_ONLY",
    source: `vllm-ascend@${VA030}:vllm_ascend/ascend_config.py#L149-L169`,
  },
  {
    id: "sr-super-kernel-inherits-static",
    paramCanonicalName: "additional_config.ascend_compilation_config.enable_super_kernel",
    conditionSummary: "未显式配置 enable_super_kernel 时自动继承 enable_static_kernel 的值",
    fromPattern: "omitted",
    toEffectiveValue: true,
    appliesToVersions: UNIFIED_PARAM_VERSIONS,
    appliesToSocs: NPU_HIGH_END_SOCS,
    predicate: (ctx) =>
      !Object.hasOwn(ctx.selections, "cfg_enable_super_kernel") &&
      readBool(ctx.selections.cfg_enable_static_kernel) === true,
    source: `vllm-ascend@${VA030}:vllm_ascend/ascend_config.py#L149-L169`,
  },
  {
    id: "sr-weight-nz-forced-zero-on-rl-or-batch-invariant",
    paramCanonicalName: "additional_config.weight_nz_mode",
    conditionSummary: "开启 rl_config.enabled 或 VLLM_BATCH_INVARIANT=1 时强制覆写 weight_nz_mode=0",
    fromPattern: "1 | 2",
    toEffectiveValue: 0,
    appliesToVersions: UNIFIED_PARAM_VERSIONS,
    appliesToSocs: ALL_ASCEND_SOC_PROFILES,
    predicate: (ctx) =>
      readBool(ctx.selections.cfg_rl_enabled) === true ||
      readBool(ctx.selections.env_vllm_batch_invariant) === true,
    source: `vllm-ascend@${VA030}:vllm_ascend/ascend_config.py#L615`,
  },
  {
    id: "sr-multistream-shared-expert-disabled-by-fused-mc2",
    paramCanonicalName: "additional_config.multistream_overlap_shared_expert",
    conditionSummary: "同时开启 enable_fused_mc2 > 0 时静默将 multistream_overlap_shared_expert 覆写为 False",
    fromPattern: "true",
    toEffectiveValue: false,
    appliesToVersions: UNIFIED_PARAM_VERSIONS,
    appliesToSocs: NPU_HIGH_END_SOCS,
    predicate: (ctx) =>
      readBool(ctx.selections.cfg_multistream_overlap_shared_expert) === true &&
      (readNum(ctx.selections.cfg_enable_fused_mc2) ?? 0) > 0,
    source: `vllm-ascend@${VA030}:vllm_ascend/ascend_config.py#L850-L854`,
  },
  {
    id: "sr-hccl-buffsize-uint16-overflow",
    paramCanonicalName: "env.HCCL_BUFFSIZE",
    conditionSummary:
      "DispatchFFNCombine C++ Tiling 以 uint16_t 解析 HCCL_BUFFSIZE，>65535 MiB 静默退回 200 MiB",
    fromPattern: "> 65535",
    toEffectiveValue: 200,
    appliesToVersions: UNIFIED_PARAM_VERSIONS,
    appliesToSocs: ALL_ASCEND_SOC_PROFILES,
    predicate: (ctx) => (readNum(ctx.selections.env_hccl_buffsize) ?? 0) > 65535,
    source: `vllm-ascend@${VA030}:csrc/mc2/dispatch_ffn_combine/op_host/dispatch_ffn_combine_tiling.cpp#L63-L84`,
  },
  {
    id: "sr-hccl-deterministic-batch-invariant",
    paramCanonicalName: "env.HCCL_DETERMINISTIC",
    conditionSummary: "VLLM_BATCH_INVARIANT=1 时自动强制覆写 HCCL_DETERMINISTIC=strict",
    fromPattern: "unset | 0",
    toEffectiveValue: "strict",
    appliesToVersions: UNIFIED_PARAM_VERSIONS,
    appliesToSocs: ALL_ASCEND_SOC_PROFILES,
    predicate: (ctx) => readBool(ctx.selections.env_vllm_batch_invariant) === true,
    source: `vllm-ascend@${VA030}:vllm_ascend/batch_invariant.py#L102-L115`,
  },
  {
    id: "sr-quantized-ar-disabled-by-flashcomm1",
    paramCanonicalName: "additional_config.quantized_all_reduce_config",
    conditionSummary:
      "MoE + EP 下开启 enable_flashcomm1 序列并行时静默关闭 quantized_all_reduce_config.enable",
    fromPattern: "enable: true",
    toEffectiveValue: false,
    appliesToVersions: ["v0.34.0", "main"],
    appliesToSocs: NPU_HIGH_END_SOCS,
    predicate: (ctx) =>
      (ctx.version === "v0.34.0" || ctx.version === "main") &&
      ctx.epEnabled &&
      readBool(ctx.selections.cfg_enable_flashcomm1) === true &&
      Object.hasOwn(ctx.selections, "cfg_quantized_all_reduce_config"),
    source: `vllm-ascend@${VA034}:vllm_ascend/ascend_config.py#L1180-L1200`,
  },
  {
    id: "sr-stair-transfer-limit-gloo-fallback",
    paramCanonicalName: "additional_config.eplb_config.stair_config.cross_node_transfer_limit",
    conditionSummary: "未显式指定通信器而回退 torch_gloo 时，未手写的限额自动收紧为 1",
    fromPattern: "-1 (default)",
    toEffectiveValue: 1,
    appliesToVersions: UNIFIED_PARAM_VERSIONS,
    appliesToSocs: NPU_HIGH_END_SOCS,
    source: `vllm-ascend@${VA030}:vllm_ascend/ascend_config.py#L221`,
  },
  {
    id: "sr-kv-transfer-use-layerwise-forces-piecewise",
    paramCanonicalName: "kv_transfer_config.kv_connector_extra_config.use_layerwise",
    conditionSummary: "AscendStoreConnector 开启 use_layerwise=true 后，全图模式会被降级改走 PIECEWISE",
    fromPattern: "FULL_DECODE_ONLY",
    toEffectiveValue: "PIECEWISE",
    appliesToVersions: UNIFIED_PARAM_VERSIONS,
    appliesToSocs: NPU_HIGH_END_SOCS,
    predicate: (ctx) =>
      readBool(ctx.selections.cli_kv_transfer_use_layerwise) === true && ctx.graphMode === "FULL_DECODE_ONLY",
    source: `vllm-ascend@${VA030}:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/yuanrong_backend.py#L20`,
  },
];

export const UNIFIED_COUPLING_PREDICATES: readonly UnifiedCouplingPredicate[] = [
  {
    id: "cp-npugraph-ex-downgrade",
    title: "enable_npugraph_ex 在非全图模式或 310P 上会被静默置 False",
    severity: "silent-reset",
    involvedCanonicalNames: ["additional_config.ascend_compilation_config.enable_npugraph_ex"],
    involvedKnobIds: ["cfg_enable_npugraph_ex"],
    versions: UNIFIED_PARAM_VERSIONS,
    socs: ALL_ASCEND_SOC_PROFILES,
    evaluate: (ctx) => {
      if (readBool(ctx.selections.cfg_enable_npugraph_ex) !== true) return null;
      if (ctx.soc !== "310P" && ctx.graphMode === "FULL_DECODE_ONLY") return null;
      return {
        predicateId: "cp-npugraph-ex-downgrade",
        severity: "silent-reset",
        title: "enable_npugraph_ex 将被静默重置为 False",
        detail:
          ctx.soc === "310P"
            ? "Atlas 310P 不具备 NPUGRAPH_EX 硬件能力，启动阶段将静默关闭 enable_npugraph_ex。"
            : `当前图模式为 ${ctx.graphMode}（非 FULL / FULL_DECODE_ONLY），platform.py 会将 enable_npugraph_ex 静默置 False。`,
        affectedCanonicalNames: ["additional_config.ascend_compilation_config.enable_npugraph_ex"],
        affectedKnobIds: ["cfg_enable_npugraph_ex"],
        effectiveOverride: { knobId: "cfg_enable_npugraph_ex", value: false },
        sources: [`vllm-ascend@${VA030}:vllm_ascend/platform.py#L1306-L1352`],
      };
    },
  },
  {
    id: "cp-static-kernel-requires-npugraph-ex",
    title: "enable_static_kernel=True 硬依赖 enable_npugraph_ex=True",
    severity: "blocker",
    involvedCanonicalNames: [
      "additional_config.ascend_compilation_config.enable_static_kernel",
      "additional_config.ascend_compilation_config.enable_npugraph_ex",
    ],
    involvedKnobIds: ["cfg_enable_static_kernel", "cfg_enable_npugraph_ex"],
    versions: UNIFIED_PARAM_VERSIONS,
    socs: ALL_ASCEND_SOC_PROFILES,
    evaluate: (ctx) => {
      if (readBool(ctx.selections.cfg_enable_static_kernel) !== true) return null;
      if (readBool(ctx.selections.cfg_enable_npugraph_ex) !== false) return null;
      return {
        predicateId: "cp-static-kernel-requires-npugraph-ex",
        severity: "blocker",
        title: "enable_static_kernel 开启时禁止关闭 enable_npugraph_ex",
        detail: "AscendCompilationConfig 内置断言 assert self.enable_npugraph_ex，否则冷启动直接失败。",
        affectedCanonicalNames: [
          "additional_config.ascend_compilation_config.enable_static_kernel",
          "additional_config.ascend_compilation_config.enable_npugraph_ex",
        ],
        affectedKnobIds: ["cfg_enable_static_kernel", "cfg_enable_npugraph_ex"],
        sources: [`vllm-ascend@${VA030}:vllm_ascend/ascend_config.py#L149-L169`],
      };
    },
  },
  {
    id: "cp-weight-nz-sleep-mode-conflict",
    title: "Sleep Mode 开启时须显式设置 weight_nz_mode=0",
    severity: "blocker",
    involvedCanonicalNames: ["additional_config.weight_nz_mode", "cli.--enable-sleep-mode"],
    involvedKnobIds: ["cfg_weight_nz_mode"],
    versions: UNIFIED_PARAM_VERSIONS,
    socs: ALL_ASCEND_SOC_PROFILES,
    evaluate: (ctx) => {
      if (!ctx.sleepMode) return null;
      const nz = readNum(ctx.selections.cfg_weight_nz_mode);
      if (nz === undefined || nz === 0) return null;
      if (readBool(ctx.selections.cfg_rl_enabled) === true) return null;
      return {
        predicateId: "cp-weight-nz-sleep-mode-conflict",
        severity: "blocker",
        title: "Sleep Mode 下 weight_nz_mode != 0 将导致唤醒失败",
        detail: "FRACTAL_NZ 权重在 Sleep Mode 显存卸载/重映射唤醒阶段不兼容，须显式设置 weight_nz_mode=0。",
        affectedCanonicalNames: ["additional_config.weight_nz_mode", "cli.--enable-sleep-mode"],
        affectedKnobIds: ["cfg_weight_nz_mode"],
        sources: [`vllm-ascend@${VA030}:vllm_ascend/ascend_config.py#L615`],
      };
    },
  },
  {
    id: "cp-fused-mc2-3-a5-only",
    title: "enable_fused_mc2=3（MegaMoE 共享专家融合）仅支持 v0.34.0+ 且限 Atlas A5 (MXFP) / A3 (INT8)",
    severity: "blocker",
    involvedCanonicalNames: ["additional_config.enable_fused_mc2", "derived.megamoe_shared_expert_fusion"],
    involvedKnobIds: ["cfg_enable_fused_mc2"],
    versions: UNIFIED_PARAM_VERSIONS,
    socs: ALL_ASCEND_SOC_PROFILES,
    evaluate: (ctx) => {
      const fused = readNum(ctx.selections.cfg_enable_fused_mc2);
      if (fused !== 3) return null;
      const unsupportedVersion = ctx.version === "v0.30.0" || ctx.version === "v0.32.0rc";
      const unsupportedSoc = ctx.soc !== "A5" && ctx.soc !== "A3";
      if (!unsupportedVersion && !unsupportedSoc) return null;
      return {
        predicateId: "cp-fused-mc2-3-a5-only",
        severity: "blocker",
        title: "enable_fused_mc2=3 要求 v0.34.0+/main 且硬件为 Atlas A5 (MXFP) 或 Atlas A3 (INT8)",
        detail: unsupportedVersion
          ? `${ctx.version} 不支持 enable_fused_mc2=3（仅 v0.34.0 / main 引入 MegaMoE 共享专家融合）。`
          : `当前芯片 ${ascendFamilyToSocProfile(ctx.soc)} 不支持 enable_fused_mc2=3（仅 Atlas A5 MXFP 与 Atlas A3 INT8 支持）。`,
        affectedCanonicalNames: [
          "additional_config.enable_fused_mc2",
          "derived.megamoe_shared_expert_fusion",
        ],
        affectedKnobIds: ["cfg_enable_fused_mc2"],
        sources: [`vllm-ascend@${VAMAIN}:vllm_ascend/ascend_config.py#L1146-L1176`],
      };
    },
  },
  {
    id: "cp-mc2-hierarchy-fused-mutex",
    title: "mc2_comm_alg='hierarchy'（或 enable_mc2_hierarchy_comm）与 enable_fused_mc2 互斥",
    severity: "blocker",
    involvedCanonicalNames: [
      "additional_config.mc2_comm_alg",
      "additional_config.enable_mc2_hierarchy_comm",
      "additional_config.enable_fused_mc2",
    ],
    involvedKnobIds: ["cfg_mc2_comm_alg", "cfg_enable_mc2_hierarchy_comm", "cfg_enable_fused_mc2"],
    versions: UNIFIED_PARAM_VERSIONS,
    socs: ALL_ASCEND_SOC_PROFILES,
    evaluate: (ctx) => {
      const hierarchy =
        ctx.selections.cfg_mc2_comm_alg === "hierarchy" ||
        readBool(ctx.selections.cfg_enable_mc2_hierarchy_comm) === true;
      const rawFused = ctx.selections.cfg_enable_fused_mc2;
      const fused = typeof rawFused === "boolean" ? (rawFused ? 1 : 0) : (readNum(rawFused) ?? 0);
      if (!hierarchy || fused <= 0) return null;
      return {
        predicateId: "cp-mc2-hierarchy-fused-mutex",
        knobRuleId: "rule-mc2-hierarchy-fused-mutex",
        severity: "blocker",
        title: "MC2 层次化通信（hierarchy）与 enable_fused_mc2 严格互斥（启动 ValueError）",
        detail: "_validate_mc2_comm_alg 禁止同时开启 hierarchy 通信与 Fused MC2。",
        affectedCanonicalNames: [
          "additional_config.mc2_comm_alg",
          "additional_config.enable_mc2_hierarchy_comm",
          "additional_config.enable_fused_mc2",
        ],
        affectedKnobIds: ["cfg_mc2_comm_alg", "cfg_enable_mc2_hierarchy_comm", "cfg_enable_fused_mc2"],
        fixAction: {
          label: "关闭 enable_fused_mc2=0 以保留 hierarchy 通信",
          nextSelections: { cfg_enable_fused_mc2: 0 },
        },
        sources: [`vllm-ascend@${VA030}:vllm_ascend/ascend_config.py#L1005-L1010`],
      };
    },
  },
  {
    id: "cp-multistream-shared-expert-mix-placement-mutex",
    title: "multistream_overlap_shared_expert 与 mix_placement 严格互斥",
    severity: "blocker",
    involvedCanonicalNames: [
      "additional_config.multistream_overlap_shared_expert",
      "additional_config.mix_placement",
    ],
    involvedKnobIds: ["cfg_multistream_overlap_shared_expert", "cfg_mix_placement"],
    versions: UNIFIED_PARAM_VERSIONS,
    socs: NPU_HIGH_END_SOCS,
    evaluate: (ctx) => {
      if (
        readBool(ctx.selections.cfg_multistream_overlap_shared_expert) !== true ||
        readBool(ctx.selections.cfg_mix_placement) !== true
      ) {
        return null;
      }
      return {
        predicateId: "cp-multistream-shared-expert-mix-placement-mutex",
        severity: "blocker",
        title: "multistream_overlap_shared_expert 与 mix_placement 不可同时开启",
        detail: "ascend_config.py#L1045-L1048 明确禁止共享专家多流重叠与混池放置并存，启动抛 ValueError。",
        affectedCanonicalNames: [
          "additional_config.multistream_overlap_shared_expert",
          "additional_config.mix_placement",
        ],
        affectedKnobIds: ["cfg_multistream_overlap_shared_expert", "cfg_mix_placement"],
        sources: [`vllm-ascend@${VA030}:vllm_ascend/ascend_config.py#L1045-L1048`],
      };
    },
  },
  {
    id: "cp-xlite-pp-blocker",
    title: "xlite_graph_config.enabled 要求 PP=1 且不兼容 turboquant_4bit_nc",
    severity: "blocker",
    involvedCanonicalNames: ["additional_config.xlite_graph_config.enabled", "cli.--kv-cache-dtype"],
    involvedKnobIds: ["cfg_xlite_enabled", "cli_kv_cache_dtype"],
    versions: UNIFIED_PARAM_VERSIONS,
    socs: NPU_HIGH_END_SOCS,
    evaluate: (ctx) => {
      if (readBool(ctx.selections.cfg_xlite_enabled) !== true) return null;
      const badPp = ctx.ppSize > 1;
      const badKv = ctx.selections.cli_kv_cache_dtype === "turboquant_4bit_nc";
      if (!badPp && !badKv) return null;
      return {
        predicateId: "cp-xlite-pp-blocker",
        severity: "blocker",
        title: badPp ? "xLite 图模式不支持 PP > 1" : "xLite 图模式与 turboquant_4bit_nc KV 缓存互斥",
        detail: badPp
          ? `当前 PP=${ctx.ppSize}，开启 xlite_graph_config.enabled 将在初始化阶段报错。`
          : "xLite 自定义图执行内核不支持 turboquant_4bit_nc KV 格式。",
        affectedCanonicalNames: ["additional_config.xlite_graph_config.enabled", "cli.--kv-cache-dtype"],
        affectedKnobIds: ["cfg_xlite_enabled", "cli_kv_cache_dtype"],
        sources: [`vllm-ascend@${VA030}:vllm_ascend/ascend_config.py#L780-L810`],
      };
    },
  },
  {
    id: "cp-balance-vs-recompute-pd-role",
    title: "enable_balance_scheduling 仅限混部；recompute_scheduler_enable 仅限 PD Decode 池",
    severity: "blocker",
    involvedCanonicalNames: [
      "additional_config.scheduler_config.enable_balance_scheduling",
      "additional_config.scheduler_config.recompute_scheduler_enable",
    ],
    involvedKnobIds: ["cfg_balance_scheduling", "cfg_recompute_scheduler"],
    versions: UNIFIED_PARAM_VERSIONS,
    socs: ALL_ASCEND_SOC_PROFILES,
    evaluate: (ctx) => {
      if (readBool(ctx.selections.cfg_balance_scheduling) === true && ctx.pdRole !== "none") {
        return {
          predicateId: "cp-balance-vs-recompute-pd-role",
          knobRuleId: "rule-balance-scheduling-pd-blocker",
          severity: "blocker",
          title: "enable_balance_scheduling 仅支持 PD 混部（在 PD 拆池 P/D 节点启动抛 ValueError）",
          detail: "platform.py#L1037-L1045 禁止在 kv_producer / kv_consumer 上启用均衡调度。",
          affectedCanonicalNames: ["additional_config.scheduler_config.enable_balance_scheduling"],
          affectedKnobIds: ["cfg_balance_scheduling"],
          fixAction: {
            label: "关闭 enable_balance_scheduling",
            nextSelections: { cfg_balance_scheduling: false },
          },
          sources: [`vllm-ascend@${VA030}:vllm_ascend/platform.py#L1037-L1045`],
        };
      }
      if (readBool(ctx.selections.cfg_recompute_scheduler) === true && ctx.pdRole !== "decode") {
        return {
          predicateId: "cp-balance-vs-recompute-pd-role",
          severity: "blocker",
          title: "recompute_scheduler_enable 仅允许 PD Decode（kv_consumer）角色开启",
          detail: `当前 pdRole=${ctx.pdRole}，非 PD Decode 角色开启将违反调度器契约。`,
          affectedCanonicalNames: ["additional_config.scheduler_config.recompute_scheduler_enable"],
          affectedKnobIds: ["cfg_recompute_scheduler"],
          sources: [`vllm-ascend@${VA030}:vllm_ascend/platform.py#L1037-L1055`],
        };
      }
      return null;
    },
  },
];

export interface UnifiedSilentRewriteMatch {
  readonly rule: UnifiedSilentRewriteRule;
  readonly knobId?: string;
}

const CANONICAL_TO_KNOB_ID: Readonly<Record<string, string>> = {
  "additional_config.ascend_compilation_config.enable_npugraph_ex": "cfg_enable_npugraph_ex",
  "additional_config.ascend_compilation_config.enable_static_kernel": "cfg_enable_static_kernel",
  "additional_config.ascend_compilation_config.enable_super_kernel": "cfg_enable_super_kernel",
  "additional_config.weight_nz_mode": "cfg_weight_nz_mode",
  "additional_config.multistream_overlap_shared_expert": "cfg_multistream_overlap_shared_expert",
  "env.HCCL_BUFFSIZE": "env_hccl_buffsize",
  "env.HCCL_DETERMINISTIC": "env_hccl_deterministic",
  "additional_config.quantized_all_reduce_config": "cfg_quantized_all_reduce_config",
  "additional_config.eplb_config.stair_config.cross_node_transfer_limit":
    "cfg_eplb_stair_cross_node_transfer_limit",
  "kv_transfer_config.kv_connector_extra_config.use_layerwise": "cli_kv_transfer_use_layerwise",
};

export function evaluateUnifiedSilentRewrites(
  ctx: UnifiedCouplingEvalContext,
): readonly UnifiedSilentRewriteMatch[] {
  const socProfile = ascendFamilyToSocProfile(ctx.soc);
  const matches: UnifiedSilentRewriteMatch[] = [];
  for (const rule of UNIFIED_SILENT_REWRITE_RULES) {
    if (!rule.predicate) continue;
    if (!rule.appliesToVersions.includes(ctx.version)) continue;
    if (!rule.appliesToSocs.includes(socProfile)) continue;
    if (!rule.predicate(ctx)) continue;
    const knobId = CANONICAL_TO_KNOB_ID[rule.paramCanonicalName];
    matches.push(knobId ? { rule, knobId } : { rule });
  }
  return matches;
}

export function evaluateUnifiedCouplingPredicates(
  ctx: UnifiedCouplingEvalContext,
): readonly UnifiedCouplingFinding[] {
  const socProfile = ascendFamilyToSocProfile(ctx.soc);
  const out: UnifiedCouplingFinding[] = [];
  for (const pred of UNIFIED_COUPLING_PREDICATES) {
    if (!pred.versions.includes(ctx.version)) continue;
    if (!pred.socs.includes(socProfile)) continue;
    const hit = pred.evaluate(ctx);
    if (hit) out.push(hit);
  }
  return out;
}
