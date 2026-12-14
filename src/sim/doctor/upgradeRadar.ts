import { UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET } from "../catalog/unifiedAscendCatalog";
import { type EvidenceLevel, isV032OrLater, isV034OrMain } from "../rules/types";
import {
  type UpgradeTargetVersion,
  VALID_ASCEND_COMPILATION_KEYS,
  VALID_ASCEND_FUSION_KEYS,
  VALID_ASCEND_WARMUP_KEYS,
  VALID_B1_PAGED_VERIFY_KEYS,
  VALID_BATCH_JOB_SCHED_KEYS,
  VALID_DYNAMIC_SPEC_KEYS,
  VALID_DYNTRA_LB_KEYS,
  VALID_EPLB_KEYS,
  VALID_EPLB_KEYS_BY_TARGET,
  VALID_EPLB_V2_KEYS,
  VALID_EXPERT_OFFLOAD_KEYS,
  VALID_FINEGRAINED_TP_KEYS_BY_TARGET,
  VALID_KV_TRACE_KEYS,
  VALID_KVPP_KEYS,
  VALID_PROFILING_CHUNK_KEYS,
  VALID_QUANTIZED_ALL_REDUCE_KEYS,
  VALID_REJECTION_SAMPLER_KEYS,
  VALID_RL_KEYS,
  VALID_SCHEDULER_KEYS_BY_TARGET,
  VALID_SHARED_ENGRAM_KEYS,
  VALID_SHARED_ENGRAM_KEYS_BY_TARGET,
  VALID_SHORT_REQUEST_FIRST_KEYS,
  VALID_SPARSE_KV_OFFLOAD_KEYS_BY_TARGET,
  VALID_STAIR_KEYS,
  VALID_XLITE_GRAPH_KEYS,
} from "./ascendConfigSchemaKeys";
import {
  cloneRecordWithUnsafeInts,
  copyUnsafeJsonInt,
  normalizeShellContinuations,
  type ParsedVllmServeCommand,
  parseVllmServeCommand,
  type ShellAstStatement,
  splitShellAstStatements,
  stringifyJsonWithUnsafeInts,
} from "./cliParser";

export type UpgradeFromVersion = "v0.23.0" | "v0.26.0rc" | "v0.30.0" | "v0.32.0rc";
export {
  type UpgradeTargetVersion,
  VALID_ASCEND_COMPILATION_KEYS,
  VALID_ASCEND_FUSION_KEYS,
  VALID_ASCEND_WARMUP_KEYS,
  VALID_B1_PAGED_VERIFY_KEYS,
  VALID_BATCH_JOB_SCHED_KEYS,
  VALID_DYNAMIC_SPEC_KEYS,
  VALID_DYNTRA_LB_KEYS,
  VALID_EPLB_KEYS,
  VALID_EPLB_KEYS_BY_TARGET,
  VALID_EPLB_V2_KEYS,
  VALID_EXPERT_OFFLOAD_KEYS,
  VALID_FINEGRAINED_TP_KEYS_BY_TARGET,
  VALID_KV_TRACE_KEYS,
  VALID_KVPP_KEYS,
  VALID_PROFILING_CHUNK_KEYS,
  VALID_QUANTIZED_ALL_REDUCE_KEYS,
  VALID_REJECTION_SAMPLER_KEYS,
  VALID_RL_KEYS,
  VALID_SCHEDULER_KEYS_BY_TARGET,
  VALID_SHARED_ENGRAM_KEYS,
  VALID_SHARED_ENGRAM_KEYS_BY_TARGET,
  VALID_SHORT_REQUEST_FIRST_KEYS,
  VALID_SPARSE_KV_OFFLOAD_KEYS_BY_TARGET,
  VALID_STAIR_KEYS,
  VALID_XLITE_GRAPH_KEYS,
};

export type UpgradeImpactSeverity =
  | "breaking-error"
  | "silent-noop"
  | "behavior-changed"
  | "legacy-counterproductive";

export type UpgradeRadarScope = "single" | "prefill" | "decode";

export const UPGRADE_RADAR_COMMITS: Readonly<Record<UpgradeFromVersion | UpgradeTargetVersion, string>> = {
  "v0.23.0": "2c59ff10",
  "v0.26.0rc": "2ed6cbba",
  "v0.30.0": "c09d3e20",
  "v0.32.0rc": "8b228fa5",
  "v0.34.0": "7f89bbb5",
  main: "9228f19e",
};

/**
 * One-click realistic v0.30.0 -> v0.34.0/main migration sample hitting:
 * - MRV1 removal (VLLM_USE_V2_MODEL_RUNNER=0)
 * - Env var removals (VLLM_ASCEND_KVPOOL_RANGE_DEBUG, DYNAMIC_EPLB)
 * - EPLB V1 -> V2 removed sub-keys (eplb_config.dynamic_eplb, num_redundant_experts)
 * - Removed top-level/scheduler keys (profiling_chunk_config, enable_mc2_hierarchy_comm)
 */
export const V030_TO_V034_MIGRATION_SAMPLE_CMD = [
  "export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3",
  "export VLLM_USE_V2_MODEL_RUNNER=0",
  "export VLLM_ASCEND_KVPOOL_RANGE_DEBUG=1",
  "export DYNAMIC_EPLB=1",
  "vllm serve /models/Qwen3-30B-A3B-W8A8 \\",
  "  --served-model-name qwen3-30b-a3b \\",
  "  --tensor-parallel-size 4 \\",
  "  --enable-expert-parallel \\",
  "  --quantization ascend \\",
  '  --additional-config \'{"enable_mc2_hierarchy_comm":true,"eplb_config":{"dynamic_eplb":true,"num_redundant_experts":32},"scheduler_config":{"profiling_chunk_config":{"enabled":true}}}\'',
].join("\n");

/**
 * One-click realistic v0.23.0 startup script hitting all 4 migration shockwave categories:
 * - breaking-error: weight_prefetch_config rejected by Pydantic extra="forbid"
 * - silent-noop: VLLM_ASCEND_ENABLE_NZ=0 & VLLM_ASCEND_ENABLE_MLAPO=0 have 0 reads
 * - behavior-changed: VLLM_ASCEND_ENABLE_FLASHCOMM1=1 + JSON enable_flashcomm1:false precedence flip,
 *   plus top-level enable_balance_scheduling migrated to scheduler_config
 * - legacy-counterproductive: --enforce-eager disables ACLGraph + npugraph_ex static replay
 */
export const LEGACY_V023_MIGRATION_SAMPLE_CMD = [
  "export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3",
  "export VLLM_ASCEND_ENABLE_NZ=0",
  "export VLLM_ASCEND_ENABLE_MLAPO=0",
  "export VLLM_ASCEND_ENABLE_FLASHCOMM1=1",
  "vllm serve /models/Qwen3-30B-A3B-W8A8 \\",
  "  --served-model-name qwen3-30b-a3b \\",
  "  --tensor-parallel-size 4 \\",
  "  --enable-expert-parallel \\",
  "  --quantization ascend \\",
  "  --enforce-eager \\",
  '  --additional-config \'{"weight_prefetch_config":{"enabled":true},"enable_flashcomm1":false,"enable_balance_scheduling":true}\'',
].join("\n");

export const UPGRADE_RADAR_HONEST_BOUNDARY_NOTE =
  "本雷达仅基于锁定提交（v0.23.0@2c59ff10 / v0.26.0rc@2ed6cbba / v0.30.0@c09d3e20 / v0.32.0rc@8b228fa5 → v0.30.0@c09d3e20 / v0.32.0rc@8b228fa5 / v0.34.0@7f89bbb5 / main@9228f19e）对粘贴命令中的 --additional-config 键名与层级、EPLB V1→V2 键迁移、MRV1 移除、已退役插件环境变量、FlashComm1 优先级及 Eager 绕过开关做静态源码比对；无法核验容器镜像暗注的外部环境变量、是否安装 vllm_omni 触发未知顶层键告警过滤、CANN/驱动/torch_npu 五维二进制配套以及量化权重目录格式变更，上线前仍须在目标 NPU 实机核对启动日志与 /v1/chat/completions 冒烟结果。" as const;

export interface UpgradeRadarItem {
  id: string;
  scope: UpgradeRadarScope;
  severity: UpgradeImpactSeverity;
  subject: string;
  title: string;
  legacyBehavior: string;
  targetBehavior: string;
  remediation: string;
  evidenceLevel: EvidenceLevel;
  sources: readonly string[];
  wikiPageIds: readonly string[];
}

export interface UpgradeRadarCounts {
  total: number;
  breakingError: number;
  silentNoop: number;
  behaviorChanged: number;
  legacyCounterproductive: number;
}

export interface UpgradeRadarPdRecommendedCommands {
  prefillCommand: string;
  decodeCommand: string;
}

export interface UpgradeRadarReport {
  topology: "single" | "pd";
  fromVersion: UpgradeFromVersion;
  toVersion: UpgradeTargetVersion;
  fromCommit: string;
  toCommit: string;
  items: readonly UpgradeRadarItem[];
  counts: UpgradeRadarCounts;
  hasBreakingErrors: boolean;
  relatedWikiIds: readonly string[];
  honestBoundaryNote: string;
  recommendedSingleCommand?: string;
  recommendedPdCommands?: UpgradeRadarPdRecommendedCommands;
}

const VLLM_OMNI_TOP_LEVEL_FILTER_NOTE =
  "（例外边界：仅当运行环境安装了 vllm_omni 时，init_ascend_config 会对未知顶层键先打 warning 再过滤，但旧功能仍不会恢复；标准 vllm-ascend 环境直接抛 ValidationError 中止启动）";

interface RemovedJsonKeySpec {
  id: string;
  targets: readonly UpgradeTargetVersion[];
  title: string;
  legacyByFrom: Readonly<Partial<Record<UpgradeFromVersion, string>>>;
  remediation: string;
  legacySourcesByFrom: Readonly<Partial<Record<UpgradeFromVersion, readonly string[]>>>;
  wikiPageIds: readonly string[];
}

function resolveLegacyNote(
  map: Readonly<Partial<Record<UpgradeFromVersion, string>>>,
  fromVersion: UpgradeFromVersion,
): string {
  return (
    map[fromVersion] ??
    map["v0.30.0"] ??
    map["v0.26.0rc"] ??
    map["v0.23.0"] ??
    `${fromVersion} (${UPGRADE_RADAR_COMMITS[fromVersion]}) 曾允许该配置项。`
  );
}

function resolveLegacySources(
  map: Readonly<Partial<Record<UpgradeFromVersion, readonly string[]>>>,
  fromVersion: UpgradeFromVersion,
): readonly string[] {
  return map[fromVersion] ?? map["v0.30.0"] ?? map["v0.26.0rc"] ?? map["v0.23.0"] ?? [];
}

const ALL_FOUR_TARGETS: readonly UpgradeTargetVersion[] = ["v0.30.0", "v0.32.0rc", "v0.34.0", "main"];
const V032_PLUS_TARGETS: readonly UpgradeTargetVersion[] = ["v0.32.0rc", "v0.34.0", "main"];
const V034_MAIN_TARGETS: readonly UpgradeTargetVersion[] = ["v0.34.0", "main"];

const KNOWN_REMOVED_TOP_LEVEL_KEYS: Readonly<Record<string, RemovedJsonKeySpec>> = {
  weight_prefetch_config: {
    id: "radar-removed-key-weight-prefetch-config",
    targets: ALL_FOUR_TARGETS,
    title: "已删子配置 weight_prefetch_config 在严格校验下触发启动报错",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 解析为 WeightPrefetchConfig，在独立流上提前将线性层权重搬入 L2 cache。",
      "v0.26.0rc":
        "v0.26.0rc (2ed6cbba) 虽已随 PR #11949 删除权重预取模块，但 AscendConfig 逐键 .get() 静默忽略该残留键，服务仍能启动。",
    },
    remediation:
      "从 --additional-config 中删除 weight_prefetch_config（HBM→L2 权重预取已彻底下线且无同义替代参数）。",
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/ascend_config.py#L52-L53"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/ascend_config.py#L56-L73"],
    },
    wikiPageIds: ["ascend-config-system"],
  },
  layer_sharding: {
    id: "radar-removed-key-layer-sharding",
    targets: ALL_FOUR_TARGETS,
    title: "已删顶层键 layer_sharding 在严格校验下触发启动报错",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 在 PD P 节点上按层轮放线性层权重并在前向异步 Broadcast。",
      "v0.26.0rc":
        "v0.26.0rc (2ed6cbba) 已随 PR #11953 删除按层轮放实现，但逐键 .get() 静默忽略该残留键而不报错。",
    },
    remediation:
      "从 --additional-config 中删除 layer_sharding（注意新版 enable_pcp_o_proj_weight_sharding 切分同层 PCP 权重，非按层轮放替代）。",
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/ascend_config.py#L105-L112"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/ascend_config.py#L56-L359"],
    },
    wikiPageIds: ["ascend-config-system", "pd-disaggregation"],
  },
  enable_reduce_sample: {
    id: "radar-removed-key-enable-reduce-sample",
    targets: ALL_FOUR_TARGETS,
    title: "已删顶层键 enable_reduce_sample 在严格校验下触发启动报错",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 读取实验性采样归约开关 enable_reduce_sample（默认 False）。",
      "v0.26.0rc": "v0.26.0rc (2ed6cbba) 仍通过 .get() 读取或容忍 enable_reduce_sample。",
    },
    remediation: "从 --additional-config 中删除 enable_reduce_sample（已从 AscendConfig 输入 schema 移除）。",
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/ascend_config.py#L317-L335"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/ascend_config.py#L56-L359"],
    },
    wikiPageIds: ["ascend-config-system"],
  },
};

const EXTRA_REMOVED_TOP_LEVEL_KEYS: Readonly<Record<string, RemovedJsonKeySpec>> = {
  dynamic_spec_config: {
    id: "radar-removed-key-dynamic-spec-config",
    targets: V034_MAIN_TARGETS,
    title: "升级 v0.34.0 / main 时已删子配置 dynamic_spec_config 触发严格校验报错",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 逐键 .get() 忽略未知顶层键，不会阻断启动。",
      "v0.26.0rc":
        "v0.26.0rc (2ed6cbba) 尚未引入 dynamic_spec_config，但 AscendConfig.__init__ 逐键 .get() 静默忽略该未知顶层键而不报错（v0.30.0 / v0.32.0rc 曾支持该子配置）。",
      "v0.30.0": "v0.30.0 (c09d3e20) 顶层支持 DynamicSpecConfig（method / method_params）。",
      "v0.32.0rc": "v0.32.0rc (8b228fa5) 顶层仍保留 DynamicSpecConfig，v0.34.0 起彻底移除。",
    },
    remediation: "升级至 v0.34.0 / main 时请从 --additional-config 删除 dynamic_spec_config。",
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/ascend_config.py#L27-L94"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/ascend_config.py#L56-L359"],
      "v0.30.0": ["vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1294-L1318"],
      "v0.32.0rc": ["vllm-ascend@8b228fa5:vllm_ascend/ascend_config.py#L1292-L1316"],
    },
    wikiPageIds: ["ascend-config-system"],
  },
  profiling_chunk_config: {
    id: "radar-removed-key-profiling-chunk-config-main",
    targets: V034_MAIN_TARGETS,
    title: "升级 v0.34.0 / main 时顶层 profiling_chunk_config 已移除并触发严格校验报错",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 在顶层直接解析 ProfilingChunkConfig 启动拟合分块曲线。",
      "v0.26.0rc":
        "v0.26.0rc (2ed6cbba) 将 profiling_chunk_config 迁入 scheduler_config，顶层写法仅打 deprecated 警告仍可解析。",
      "v0.30.0":
        "v0.30.0 (c09d3e20) 仍在 _NON_USER_INPUT_KEYS 与 SchedulerConfig 中保留 profiling_chunk_config。",
      "v0.32.0rc": "v0.32.0rc (8b228fa5) 仍保留 profiling_chunk_config，v0.34.0 起整体移除。",
    },
    remediation:
      "v0.34.0 / main 已从 _NON_USER_INPUT_KEYS 与 SchedulerConfig 中整体移除 profiling_chunk_config，请删除该配置。",
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/ascend_config.py#L54-L94"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/ascend_config.py#L968-L1040"],
      "v0.30.0": ["vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1478-L1513"],
      "v0.32.0rc": ["vllm-ascend@8b228fa5:vllm_ascend/ascend_config.py#L1480-L1515"],
    },
    wikiPageIds: ["ascend-config-system", "dynamic-chunked-pp"],
  },
  enable_dsa_cp: {
    id: "radar-removed-key-enable-dsa-cp",
    targets: V032_PLUS_TARGETS,
    title: "已删顶层键 enable_dsa_cp 自 v0.32.0rc 起触发严格校验报错",
    legacyByFrom: {
      "v0.30.0": "v0.30.0 (c09d3e20) 在 AscendConfig 顶层提供 enable_dsa_cp 开关。",
      "v0.26.0rc": "v0.26.0rc (2ed6cbba) 逐键 .get() 忽略未知顶层键。",
    },
    remediation:
      "自 v0.32.0rc 起已移除 enable_dsa_cp，请改用上游标准 --prefill-context-parallel-size / --decode-context-parallel-size 并删除该键。",
    legacySourcesByFrom: {
      "v0.30.0": ["vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L397-L440"],
    },
    wikiPageIds: ["ascend-config-system", "context-parallel"],
  },
  enable_mc2_hierarchy_comm: {
    id: "radar-removed-key-enable-mc2-hierarchy-comm",
    targets: V034_MAIN_TARGETS,
    title: "已删顶层键 enable_mc2_hierarchy_comm 在 v0.34.0 / main 触发严格校验报错",
    legacyByFrom: {
      "v0.30.0": "v0.30.0 (c09d3e20) 在 AscendConfig 顶层提供布尔开关 enable_mc2_hierarchy_comm。",
      "v0.32.0rc":
        "v0.32.0rc (8b228fa5) 仍保留 enable_mc2_hierarchy_comm，v0.34.0 起移除并统一由 mc2_comm_alg 控制。",
    },
    remediation:
      '删除 enable_mc2_hierarchy_comm，改用 --additional-config \'{"mc2_comm_alg":"hierarchy"}\'。',
    legacySourcesByFrom: {
      "v0.30.0": ["vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L397-L440"],
      "v0.32.0rc": ["vllm-ascend@8b228fa5:vllm_ascend/ascend_config.py#L417-L460"],
    },
    wikiPageIds: ["ascend-config-system", "expert-parallel"],
  },
  draft_window_size: {
    id: "radar-removed-key-draft-window-size",
    targets: V034_MAIN_TARGETS,
    title: "已删顶层键 draft_window_size 在 v0.34.0 / main 触发严格校验报错",
    legacyByFrom: {
      "v0.30.0": "v0.30.0 (c09d3e20) 顶层支持 draft_window_size（optInt）。",
      "v0.32.0rc": "v0.32.0rc (8b228fa5) 仍保留 draft_window_size，v0.34.0 起移除。",
    },
    remediation: "从 --additional-config 中删除 draft_window_size。",
    legacySourcesByFrom: {
      "v0.30.0": ["vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L397-L450"],
      "v0.32.0rc": ["vllm-ascend@8b228fa5:vllm_ascend/ascend_config.py#L417-L470"],
    },
    wikiPageIds: ["ascend-config-system"],
  },
  b1_paged_verify_config: {
    id: "radar-removed-key-b1-paged-verify-config",
    targets: ["v0.30.0", "v0.34.0", "main"],
    title: "仅 v0.32.0rc 短暂存在的 b1_paged_verify_config 在目标版本触发严格校验报错",
    legacyByFrom: {
      "v0.32.0rc":
        "v0.32.0rc (8b228fa5) 曾短暂引入 B1PagedVerifyConfig（enabled: bool）用于 head_dim=512 MTP 分页校验图捕获，v0.34.0 / main 已彻底移除。",
      "v0.30.0": "v0.30.0 (c09d3e20) 与 v0.34.0 / main 均不含 b1_paged_verify_config（仅 v0.32.0rc 存在）。",
    },
    remediation:
      "升级至 v0.34.0 / main（或回退 v0.30.0）时请从 --additional-config 中删除 b1_paged_verify_config。",
    legacySourcesByFrom: {
      "v0.32.0rc": ["vllm-ascend@8b228fa5:vllm_ascend/ascend_config.py#L403-L414"],
      "v0.30.0": ["vllm-ascend@8b228fa5:vllm_ascend/ascend_config.py#L403-L414"],
    },
    wikiPageIds: ["ascend-config-system"],
  },
  enable_matmul_allreduce: {
    id: "radar-removed-key-enable-matmul-allreduce",
    targets: ALL_FOUR_TARGETS,
    title: "已删顶层键 enable_matmul_allreduce 在严格校验下触发启动报错",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 控制 RowParallelLinear 切换 npu_mm_all_reduce_base 通算融合。",
      "v0.26.0rc": "v0.26.0rc (2ed6cbba) 已随 PR #12119 移除该功能，但 .get() 静默忽略顶层旧键。",
    },
    remediation: "从 --additional-config 中删除 enable_matmul_allreduce。",
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/ascend_config.py#L167-L172"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/ascend_config.py#L56-L359"],
    },
    wikiPageIds: ["ascend-config-system", "tensor-parallel"],
  },
  enable_sleep_mode_extra_cleanup: {
    id: "radar-removed-key-sleep-mode-extra-cleanup",
    targets: ALL_FOUR_TARGETS,
    title: "旧顶层键 enable_sleep_mode_extra_cleanup 已迁入 rl_config 并触发报错",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 从顶层读取 enable_sleep_mode_extra_cleanup。",
      "v0.26.0rc": "v0.26.0rc (2ed6cbba) 从顶层读取 enable_sleep_mode_extra_cleanup。",
    },
    remediation:
      '删除顶层键，改写为 --additional-config \'{"rl_config":{"sleep_mode_extra_cleanup":true}}\'。',
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/ascend_config.py#L162-L256"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/ascend_config.py#L56-L359"],
    },
    wikiPageIds: ["ascend-config-system", "vllm-ascend-for-rl"],
  },
};

const ALL_KNOWN_REMOVED_TOP_LEVEL_KEYS: Readonly<Record<string, RemovedJsonKeySpec>> = {
  ...KNOWN_REMOVED_TOP_LEVEL_KEYS,
  ...EXTRA_REMOVED_TOP_LEVEL_KEYS,
};

interface RetiredEnvRadarSpec {
  id: string;
  targets?: readonly UpgradeTargetVersion[];
  title: string;
  legacyByFrom: Readonly<Partial<Record<UpgradeFromVersion, string>>>;
  targetSummary: (rawVal: string, toVersion: UpgradeTargetVersion) => string;
  remediation: (rawVal: string, toVersion: UpgradeTargetVersion) => string;
  legacySourcesByFrom: Readonly<Partial<Record<UpgradeFromVersion, readonly string[]>>>;
  wikiPageIds: readonly string[];
}

function parseBoolEnvFlag(rawVal: string, fallback: boolean): boolean {
  const trimmed = rawVal.trim().toLowerCase();
  if (trimmed === "0" || trimmed === "false") return false;
  if (trimmed === "1" || trimmed === "true") return true;
  return fallback;
}

const RETIRED_ENV_RADAR_SPECS: Readonly<Record<string, RetiredEnvRadarSpec>> = {
  VLLM_ASCEND_ENABLE_NZ: {
    id: "radar-retired-env-nz",
    title: "环境变量 VLLM_ASCEND_ENABLE_NZ 已下线（0 处读取，须迁至 weight_nz_mode）",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 在 envs.py 读取并作为 weight_nz_mode (0/1/2) 的兼容回退。",
      "v0.26.0rc": "v0.26.0rc (2ed6cbba) 仍在 envs.py 读取并参与 weight_nz_mode 双轨映射。",
    },
    targetSummary: (raw, toVer) =>
      `${toVer} (${UPGRADE_RADAR_COMMITS[toVer]}) 已从 envs.py 彻底移除该变量（仓内 0 读取），导出 VLLM_ASCEND_ENABLE_NZ=${raw} 不报错但完全无效，默认仍按 weight_nz_mode=1 运行。`,
    remediation: (raw) => {
      const n = Number.parseInt(raw.trim(), 10);
      const mode = n === 0 || n === 1 || n === 2 ? n : 0;
      return `删除 export VLLM_ASCEND_ENABLE_NZ，改传 --additional-config '{"weight_nz_mode": ${mode}}'（0=关闭, 1=仅量化转 NZ[默认], 2=浮点尽量转 NZ）。`;
    },
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/envs.py#L90-L93"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/envs.py#L85-L88"],
    },
    wikiPageIds: ["ascend-env-and-serve", "ascend-config-system", "tensor-layout"],
  },
  VLLM_ASCEND_ENABLE_MLAPO: {
    id: "radar-retired-env-mlapo",
    title: "环境变量 VLLM_ASCEND_ENABLE_MLAPO 已下线（0 处读取，须迁至 enable_mlapo）",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 在 envs.py 读取（默认 '1'）并回退驱动 AscendConfig.enable_mlapo。",
      "v0.26.0rc": "v0.26.0rc (2ed6cbba) 在 envs.py 读取并回退驱动 AscendConfig.enable_mlapo。",
    },
    targetSummary: (raw, toVer) =>
      `${toVer} (${UPGRADE_RADAR_COMMITS[toVer]}) 已从 envs.py 删除该变量（0 读取），导出 VLLM_ASCEND_ENABLE_MLAPO=${raw} 静默失效（enable_mlapo 默认保持 true）。`,
    remediation: (raw) =>
      `删除 export VLLM_ASCEND_ENABLE_MLAPO，改传 --additional-config '{"enable_mlapo": ${parseBoolEnvFlag(raw, true)}}'。`,
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/envs.py#L84-L89"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/envs.py#L75-L80"],
    },
    wikiPageIds: ["ascend-env-and-serve", "ascend-config-system"],
  },
  VLLM_ASCEND_ENABLE_FUSED_MC2: {
    id: "radar-retired-env-fused-mc2",
    title: "环境变量 VLLM_ASCEND_ENABLE_FUSED_MC2 已下线（0 处读取，须迁至 enable_fused_mc2）",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 在 envs.py 读取整数模式（0/1/2）驱动融合 MC2 算子选择。",
      "v0.26.0rc": "v0.26.0rc (2ed6cbba) 在 envs.py 读取整数模式回退给 AscendConfig.enable_fused_mc2。",
    },
    targetSummary: (raw, toVer) =>
      `${toVer} (${UPGRADE_RADAR_COMMITS[toVer]}) 已移除该环境变量（0 读取），导出 VLLM_ASCEND_ENABLE_FUSED_MC2=${raw} 静默失效（默认退回 enable_fused_mc2=0）。`,
    remediation: (raw, toVer) => {
      const n = Number.parseInt(raw.trim(), 10);
      const maxAllowed = isV034OrMain(toVer) ? 3 : 2;
      const mode = Number.isInteger(n) && n >= 0 && n <= maxAllowed ? n : 1;
      return `删除 export VLLM_ASCEND_ENABLE_FUSED_MC2，改传 --additional-config '{"enable_fused_mc2": ${mode}}'。`;
    },
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/envs.py#L96-L103"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/envs.py#L91-L97"],
    },
    wikiPageIds: ["ascend-env-and-serve", "ascend-config-system", "expert-parallel"],
  },
};

const EXTRA_RETIRED_ENV_RADAR_SPECS: Readonly<Record<string, RetiredEnvRadarSpec>> = {
  MSMONITOR_USE_DAEMON: {
    id: "radar-retired-env-msmonitor",
    title: "环境变量 MSMONITOR_USE_DAEMON 已下线（0 处读取，须迁至 msmonitor_use_daemon）",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 在 envs.py 读取并回退驱动 AscendConfig.msmonitor_use_daemon。",
      "v0.26.0rc": "v0.26.0rc (2ed6cbba) 在 envs.py 读取并回退驱动 AscendConfig.msmonitor_use_daemon。",
    },
    targetSummary: (raw, toVer) =>
      `${toVer} (${UPGRADE_RADAR_COMMITS[toVer]}) 已从 envs.py 移除 MSMONITOR_USE_DAEMON（0 读取），导出 ${raw} 静默无效。`,
    remediation: (raw) =>
      `删除 export MSMONITOR_USE_DAEMON，改传 --additional-config '{"msmonitor_use_daemon": ${parseBoolEnvFlag(raw, true)}}'。`,
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/envs.py#L82-L83"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/envs.py#L73-L74"],
    },
    wikiPageIds: ["ascend-env-and-serve", "ascend-config-system"],
  },
  VLLM_ASCEND_BALANCE_SCHEDULING: {
    id: "radar-retired-env-balance-scheduling",
    title: "环境变量 VLLM_ASCEND_BALANCE_SCHEDULING 已下线（0 处读取，须迁至 scheduler_config）",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 在 envs.py 读取并回退驱动 enable_balance_scheduling。",
      "v0.26.0rc": "v0.26.0rc (2ed6cbba) 在 envs.py 读取并作为 SchedulerConfig 均衡调度默认值。",
    },
    targetSummary: (raw, toVer) =>
      `${toVer} (${UPGRADE_RADAR_COMMITS[toVer]}) 已彻底删除 VLLM_ASCEND_BALANCE_SCHEDULING（0 读取），导出 ${raw} 不会开启均衡调度。`,
    remediation: (raw) =>
      `删除 export VLLM_ASCEND_BALANCE_SCHEDULING，改传 --additional-config '{"scheduler_config":{"enable_balance_scheduling":${parseBoolEnvFlag(raw, true)}}}'。`,
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/envs.py#L104-L106"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/envs.py#L98-L100"],
    },
    wikiPageIds: ["ascend-env-and-serve", "ascend-config-system", "balance-scheduling"],
  },
  VLLM_ASCEND_FUSION_OP_TRANSPOSE_KV_CACHE_BY_BLOCK: {
    id: "radar-retired-env-transpose-kv",
    title: "环境变量 VLLM_ASCEND_FUSION_OP_TRANSPOSE_KV_CACHE_BY_BLOCK 已下线（0 处读取）",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 在 envs.py 读取并映射至 enable_transpose_kv_cache_by_block。",
      "v0.26.0rc": "v0.26.0rc (2ed6cbba) 在 envs.py 读取并映射至 enable_transpose_kv_cache_by_block。",
    },
    targetSummary: (raw, toVer) =>
      `${toVer} (${UPGRADE_RADAR_COMMITS[toVer]}) 已从 envs.py 移除该变量（0 读取），导出 ${raw} 静默无效。`,
    remediation: (raw) =>
      `删除该环境变量，改传 --additional-config '{"enable_transpose_kv_cache_by_block": ${parseBoolEnvFlag(raw, true)}}'。`,
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/envs.py#L107-L110"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/envs.py#L101-L104"],
    },
    wikiPageIds: ["ascend-env-and-serve", "ascend-config-system"],
  },
  VLLM_ASCEND_ENABLE_MATMUL_ALLREDUCE: {
    id: "radar-retired-env-matmul-allreduce",
    title: "环境变量 VLLM_ASCEND_ENABLE_MATMUL_ALLREDUCE 已移除（v0.26.0rc 起 0 读取）",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 在 envs.py 读取并开启 RowParallelLinear MatmulAllReduce 融合。",
      "v0.26.0rc": "自 v0.25.1rc1 / v0.26.0rc (2ed6cbba) 起已随 PR #12119 从 envs.py 移除。",
    },
    targetSummary: (raw, toVer) =>
      `${toVer} (${UPGRADE_RADAR_COMMITS[toVer]}) 仓内 0 处读取 VLLM_ASCEND_ENABLE_MATMUL_ALLREDUCE=${raw}，静默无效且对应 JSON 键也已删除。`,
    remediation: () => "删除 export VLLM_ASCEND_ENABLE_MATMUL_ALLREDUCE（旧版行并行融合包装已下线）。",
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/envs.py#L69-L71"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/envs.py#L30-L107"],
    },
    wikiPageIds: ["ascend-env-and-serve", "ascend-config-system", "tensor-parallel"],
  },
  VLLM_ASCEND_FLASHCOMM2_PARALLEL_SIZE: {
    id: "radar-retired-env-flashcomm2",
    title: "环境变量 VLLM_ASCEND_FLASHCOMM2_PARALLEL_SIZE 已移除（v0.26.0rc 起 0 读取）",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 在 envs.py 读取 O 矩阵 FlashComm2 并行组规模。",
      "v0.26.0rc": "v0.26.0rc (2ed6cbba) 已随 FlashComm2 下线从 envs.py 移除。",
    },
    targetSummary: (raw, toVer) =>
      `${toVer} (${UPGRADE_RADAR_COMMITS[toVer]}) 仓内 0 处读取 VLLM_ASCEND_FLASHCOMM2_PARALLEL_SIZE=${raw}，静默无效。`,
    remediation: () =>
      "删除 export VLLM_ASCEND_FLASHCOMM2_PARALLEL_SIZE；如需序列并行请评估 enable_flashcomm1 或 PCP/DCP。",
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/envs.py#L76-L81"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/envs.py#L30-L107"],
    },
    wikiPageIds: ["ascend-env-and-serve", "ascend-config-system", "sequence-parallel"],
  },
  VLLM_ASCEND_MLA_FIA_SPLIT: {
    id: "radar-retired-env-mla-fia-split",
    title: "环境变量 VLLM_ASCEND_MLA_FIA_SPLIT 已在 v0.30.0 移除（0 处读取）",
    legacyByFrom: {
      "v0.23.0": "v0.23.0 (2c59ff10) 尚未引入该开关（仅 v0.26.0rc 曾短暂提供实验性 A5 MLA FIA 切分）。",
      "v0.26.0rc": "v0.26.0rc (2ed6cbba) 在 envs.py 读取以开启实验性 A5 MLA FIA 块表切分。",
    },
    targetSummary: (raw, toVer) =>
      `${toVer} (${UPGRADE_RADAR_COMMITS[toVer]}) 已从 envs.py 移除 VLLM_ASCEND_MLA_FIA_SPLIT（0 读取），导出 ${raw} 静默无效。`,
    remediation: () => "从启动脚本中删除 export VLLM_ASCEND_MLA_FIA_SPLIT。",
    legacySourcesByFrom: {
      "v0.23.0": ["vllm-ascend@2c59ff10:vllm_ascend/envs.py#L30-L113"],
      "v0.26.0rc": ["vllm-ascend@2ed6cbba:vllm_ascend/envs.py#L81-L84"],
    },
    wikiPageIds: ["ascend-env-and-serve", "ascend-config-system"],
  },
  VLLM_ASCEND_KVPOOL_RANGE_DEBUG: {
    id: "radar-retired-env-kvpool-range-debug",
    targets: V032_PLUS_TARGETS,
    title: "环境变量 VLLM_ASCEND_KVPOOL_RANGE_DEBUG 自 v0.32.0rc 起移除（须迁至 kv_pool_range_debug）",
    legacyByFrom: {
      "v0.30.0":
        "v0.30.0 (c09d3e20) 在 envs.py 读取 VLLM_ASCEND_KVPOOL_RANGE_DEBUG 控制 Mooncake KVPool 区间审计日志。",
    },
    targetSummary: (raw, toVer) =>
      `${toVer} (${UPGRADE_RADAR_COMMITS[toVer]}) 已从 envs.py 删除 VLLM_ASCEND_KVPOOL_RANGE_DEBUG（0 读取），导出 ${raw} 静默无效。`,
    remediation: (raw) =>
      `删除 export VLLM_ASCEND_KVPOOL_RANGE_DEBUG，改传 --additional-config '{"kv_pool_range_debug": ${parseBoolEnvFlag(raw, true)}}'。`,
    legacySourcesByFrom: {
      "v0.30.0": ["vllm-ascend@c09d3e20:vllm_ascend/envs.py#L84"],
    },
    wikiPageIds: ["ascend-env-and-serve", "ascend-config-system"],
  },
  VLLM_ASCEND_ROPE_UB_SIZE_KB: {
    id: "radar-retired-env-rope-ub-size-kb",
    targets: V032_PLUS_TARGETS,
    title: "环境变量 VLLM_ASCEND_ROPE_UB_SIZE_KB 自 v0.32.0rc 起移除（0 处读取）",
    legacyByFrom: {
      "v0.30.0": "v0.30.0 (c09d3e20) 在 envs.py 读取 VLLM_ASCEND_ROPE_UB_SIZE_KB 手动覆盖 RoPE UB 分块。",
    },
    targetSummary: (raw, toVer) =>
      `${toVer} (${UPGRADE_RADAR_COMMITS[toVer]}) 已从 envs.py 删除 VLLM_ASCEND_ROPE_UB_SIZE_KB（0 读取），导出 ${raw} 静默无效。`,
    remediation: () => "从启动脚本中删除 export VLLM_ASCEND_ROPE_UB_SIZE_KB（新版已改为自动 UB 探测）。",
    legacySourcesByFrom: {
      "v0.30.0": ["vllm-ascend@c09d3e20:vllm_ascend/envs.py#L85-L89"],
    },
    wikiPageIds: ["ascend-env-and-serve", "rope"],
  },
  DYNAMIC_EPLB: {
    id: "radar-retired-env-dynamic-eplb",
    targets: V034_MAIN_TARGETS,
    title: "环境变量 DYNAMIC_EPLB 随 EPLB V2 在 v0.34.0 / main 移除（0 处读取）",
    legacyByFrom: {
      "v0.30.0": "v0.30.0 (c09d3e20) 在 envs.py 读取 DYNAMIC_EPLB 配合 EPLB V1 开启动态专家负载均衡。",
      "v0.32.0rc": "v0.32.0rc (8b228fa5) 仍保留 DYNAMIC_EPLB（V1 EPLB 兼容），v0.34.0 起随 EPLB V2 移除。",
    },
    targetSummary: (raw, toVer) =>
      `${toVer} (${UPGRADE_RADAR_COMMITS[toVer]}) 已从 envs.py 移除 DYNAMIC_EPLB（0 读取），导出 ${raw} 不会启用动态 EPLB。`,
    remediation: () =>
      `删除 export DYNAMIC_EPLB，改用上游 --enable-eplb 并按需配置 --additional-config '{"eplb_config":{"mode":"dynamic"}}'。`,
    legacySourcesByFrom: {
      "v0.30.0": ["vllm-ascend@c09d3e20:vllm_ascend/envs.py#L78"],
      "v0.32.0rc": ["vllm-ascend@8b228fa5:vllm_ascend/envs.py#L64-L75"],
    },
    wikiPageIds: ["ascend-env-and-serve", "expert-parallel"],
  },
  EXPERT_MAP_RECORD: {
    id: "radar-retired-env-expert-map-record",
    targets: V034_MAIN_TARGETS,
    title: "环境变量 EXPERT_MAP_RECORD 随 EPLB V1 在 v0.34.0 / main 移除（0 处读取）",
    legacyByFrom: {
      "v0.30.0": "v0.30.0 (c09d3e20) 在 MRv1 下配合 eplb_config.expert_map_record_path 导出专家映射。",
      "v0.32.0rc": "v0.32.0rc (8b228fa5) 仅作 V1 EPLB 兼容保留，v0.34.0 起随 EPLB V1 整体下线。",
    },
    targetSummary: (raw, toVer) =>
      `${toVer} (${UPGRADE_RADAR_COMMITS[toVer]}) 已下线 EPLB V1 路径，导出 EXPERT_MAP_RECORD=${raw} 静默无效。`,
    remediation: () =>
      "删除 export EXPERT_MAP_RECORD，迁移至 EPLB V2（--enable-eplb 与 eplb_config.mode / expert_placement_path）。",
    legacySourcesByFrom: {
      "v0.30.0": ["vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L276-L334"],
      "v0.32.0rc": ["vllm-ascend@8b228fa5:vllm_ascend/ascend_config.py#L283-L341"],
    },
    wikiPageIds: ["ascend-env-and-serve", "expert-parallel"],
  },
};

const ALL_RETIRED_ENV_RADAR_SPECS: Readonly<Record<string, RetiredEnvRadarSpec>> = {
  ...RETIRED_ENV_RADAR_SPECS,
  ...EXTRA_RETIRED_ENV_RADAR_SPECS,
};

function isRetiredEnvForTarget(spec: RetiredEnvRadarSpec, toVersion: UpgradeTargetVersion): boolean {
  return spec.targets ? spec.targets.includes(toVersion) : true;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function getStrictSchemaSources(toVersion: UpgradeTargetVersion): readonly string[] {
  if (toVersion === "v0.32.0rc") {
    return [
      "vllm-ascend@8b228fa5:vllm_ascend/ascend_config.py#L585",
      "vllm-ascend@8b228fa5:vllm_ascend/ascend_config.py#L1920-L1935",
    ];
  }
  if (toVersion === "v0.34.0") {
    return [
      "vllm-ascend@7f89bbb5:vllm_ascend/ascend_config.py#L664",
      "vllm-ascend@7f89bbb5:vllm_ascend/ascend_config.py#L2111-L2120",
    ];
  }
  if (toVersion === "main") {
    return [
      "vllm-ascend@9228f19e:vllm_ascend/ascend_config.py#L664",
      "vllm-ascend@9228f19e:vllm_ascend/ascend_config.py#L2111-L2120",
    ];
  }
  return [
    "vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L562",
    "vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1890-L1907",
  ];
}

function getTargetEnvsSource(toVersion: UpgradeTargetVersion): string {
  if (toVersion === "v0.32.0rc") return "vllm-ascend@8b228fa5:vllm_ascend/envs.py#L31-L75";
  if (toVersion === "v0.34.0") return "vllm-ascend@7f89bbb5:vllm_ascend/envs.py#L51-L93";
  if (toVersion === "main") return "vllm-ascend@9228f19e:vllm_ascend/envs.py#L51-L93";
  return "vllm-ascend@c09d3e20:vllm_ascend/envs.py#L38-L90";
}

const LEGACY_SCHEDULER_WIKI_MAP: Readonly<Record<string, readonly string[]>> = {
  enable_balance_scheduling: ["ascend-config-system", "balance-scheduling"],
  recompute_scheduler_enable: ["ascend-config-system", "recompute-scheduler"],
  short_request_first_config: ["ascend-config-system", "short-request-first"],
  profiling_chunk_config: ["ascend-config-system", "dynamic-chunked-pp"],
  batch_job_sched_config: ["ascend-config-system", "batch-job-aware-scheduler"],
};

function evaluateAdditionalConfigItems(
  additionalConfig: Readonly<Record<string, unknown>>,
  scope: UpgradeRadarScope,
  fromVersion: UpgradeFromVersion,
  toVersion: UpgradeTargetVersion,
  out: UpgradeRadarItem[],
): void {
  const validTopLevel = UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET[toVersion];
  const strictSources = getStrictSchemaSources(toVersion);
  const fromCommit = UPGRADE_RADAR_COMMITS[fromVersion];
  const toCommit = UPGRADE_RADAR_COMMITS[toVersion];
  const nestedSched = isPlainObject(additionalConfig.scheduler_config)
    ? additionalConfig.scheduler_config
    : null;

  for (const key of Object.keys(additionalConfig)) {
    const knownRemoved = Object.hasOwn(ALL_KNOWN_REMOVED_TOP_LEVEL_KEYS, key)
      ? ALL_KNOWN_REMOVED_TOP_LEVEL_KEYS[key]
      : undefined;
    if (knownRemoved?.targets.includes(toVersion)) {
      out.push({
        id: knownRemoved.id,
        scope,
        severity: "breaking-error",
        subject: `additional_config.${key}`,
        title: knownRemoved.title,
        legacyBehavior: resolveLegacyNote(knownRemoved.legacyByFrom, fromVersion),
        targetBehavior: `${toVersion} (${toCommit}) AscendConfig 采用 Pydantic ConfigDict(extra="forbid")，传入已删键 "${key}" 立即启动失败${VLLM_OMNI_TOP_LEVEL_FILTER_NOTE}。`,
        remediation: knownRemoved.remediation,
        evidenceLevel: "C",
        sources: [...resolveLegacySources(knownRemoved.legacySourcesByFrom, fromVersion), ...strictSources],
        wikiPageIds: knownRemoved.wikiPageIds,
      });
      continue;
    }

    if (!validTopLevel.has(key)) {
      const legacySrc =
        fromVersion === "v0.32.0rc"
          ? "vllm-ascend@8b228fa5:vllm_ascend/ascend_config.py#L417-L680"
          : fromVersion === "v0.30.0"
            ? "vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L397-L660"
            : fromVersion === "v0.26.0rc"
              ? "vllm-ascend@2ed6cbba:vllm_ascend/ascend_config.py#L56-L359"
              : "vllm-ascend@2c59ff10:vllm_ascend/ascend_config.py#L27-L256";
      out.push({
        id: `radar-unknown-top-key-${key}`,
        scope,
        severity: "breaking-error",
        subject: `additional_config.${key}`,
        title: `未知或已下线顶层键 "${key}" 被 extra="forbid" 当场拒收`,
        legacyBehavior: `${fromVersion} (${fromCommit}) 顶层未按 ${toVersion} 新 schema 拒收该键（旧版逐键 .get() 或历史版本曾定义 "${key}"）。`,
        targetBehavior: `${toVersion} (${toCommit}) 启用 Pydantic ConfigDict(extra="forbid") 强类型校验，未知顶层键 "${key}" 启动即抛 ValidationError${VLLM_OMNI_TOP_LEVEL_FILTER_NOTE}。`,
        remediation: `核对 "${key}" 是否存在拼写错误或已在 ${toVersion} 移除，从 --additional-config 顶层清理该键。`,
        evidenceLevel: "C",
        sources: [legacySrc, ...strictSources],
        wikiPageIds: ["ascend-config-system"],
      });
    }
  }

  const isLegacyV030OrV032Target = !isV034OrMain(toVersion);
  const EPLB_V1_REMOVED_KEYS = new Set([
    "dynamic_eplb",
    "expert_map_path",
    "expert_heat_collection_interval",
    "algorithm_execution_interval",
    "expert_map_record_path",
    "num_redundant_experts",
    "eplb_policy_type",
    "eplb_heat_collection_stage",
  ]);

  // Check nested sub-configs that switched from **kwargs / .get() to @config(extra="forbid")
  const subChecks: ReadonlyArray<{
    field: string;
    rawSub: unknown;
    validKeys: ReadonlySet<string>;
    legacyNote: string;
  }> = [
    {
      field: "ascend_compilation_config",
      rawSub: additionalConfig.ascend_compilation_config,
      validKeys: VALID_ASCEND_COMPILATION_KEYS,
      legacyNote: `${fromVersion} (${fromCommit}) AscendCompilationConfig 接收 **kwargs 兜底，未知或已删子键会被静默忽略。`,
    },
    {
      field: "ascend_fusion_config",
      rawSub: additionalConfig.ascend_fusion_config,
      validKeys: VALID_ASCEND_FUSION_KEYS,
      legacyNote: `${fromVersion} (${fromCommit}) AscendFusionConfig 接收 **kwargs 兜底，未知子键会被静默忽略。`,
    },
    {
      field: "ascend_warmup_config",
      rawSub: additionalConfig.ascend_warmup_config,
      validKeys: VALID_ASCEND_WARMUP_KEYS,
      legacyNote: `${fromVersion} (${fromCommit}) 未对 ascend_warmup_config 未知子键做 Pydantic extra="forbid" 严格校验。`,
    },
    {
      field: "eplb_config",
      rawSub: additionalConfig.eplb_config,
      validKeys: VALID_EPLB_KEYS_BY_TARGET[toVersion],
      legacyNote: isV034OrMain(toVersion)
        ? `${fromVersion} (${fromCommit}) EplbConfig 采用 EPLB V1（包含 dynamic_eplb / num_redundant_experts 等 8 个旧键）；${toVersion} 已切换至 EPLB V2（仅保留 load_collection_phase / mode / stair_config / expert_placement_path）。`
        : `${fromVersion} (${fromCommit}) EplbConfig 仅在手写遍历处检查部分键，${toVersion} 全面切换为 @config(extra="forbid") 强校验（stair_config 同理）。`,
    },
    ...(isPlainObject(additionalConfig.eplb_config)
      ? [
          {
            field: "eplb_config.stair_config",
            rawSub: additionalConfig.eplb_config.stair_config,
            validKeys: VALID_STAIR_KEYS,
            legacyNote: `${fromVersion} (${fromCommit}) 尚未全面对 stair_config 启用 Pydantic extra="forbid" 严格校验。`,
          },
        ]
      : []),
    {
      field: "rejection_sampler_config",
      rawSub: additionalConfig.rejection_sampler_config,
      validKeys: VALID_REJECTION_SAMPLER_KEYS,
      legacyNote: `${fromVersion} (${fromCommit}) RejectionSamplerConfig 逐键 .get() 读取，未知子键会被静默忽略。`,
    },
    {
      field: "rl_config",
      rawSub: additionalConfig.rl_config,
      validKeys: VALID_RL_KEYS,
      legacyNote: `${fromVersion} (${fromCommit}) rl_config 未启用 Pydantic extra="forbid"，未知子键会被静默忽略。`,
    },
    {
      field: "xlite_graph_config",
      rawSub: additionalConfig.xlite_graph_config,
      validKeys: VALID_XLITE_GRAPH_KEYS,
      legacyNote: `${fromVersion} (${fromCommit}) XliteGraphConfig 逐键 .get() 读取，未知子键会被静默忽略。`,
    },
    {
      field: "finegrained_tp_config",
      rawSub: additionalConfig.finegrained_tp_config,
      validKeys: VALID_FINEGRAINED_TP_KEYS_BY_TARGET[toVersion],
      legacyNote: `${fromVersion} (${fromCommit}) FinegrainedTPConfig 逐键 .get() 读取，未知子键会被静默忽略。`,
    },
    {
      field: "sparse_kv_offload_config",
      rawSub: additionalConfig.sparse_kv_offload_config,
      validKeys: VALID_SPARSE_KV_OFFLOAD_KEYS_BY_TARGET[toVersion],
      legacyNote: `${fromVersion} (${fromCommit}) SparseKVOffloadConfig 未全面切换 @config(extra="forbid")。`,
    },
    {
      field: "scheduler_config",
      rawSub: additionalConfig.scheduler_config,
      validKeys: VALID_SCHEDULER_KEYS_BY_TARGET[toVersion],
      legacyNote: `${fromVersion} (${fromCommit}) 旧版调度配置未启用 extra="forbid"（或尚允许 profiling_chunk_config）。`,
    },
    ...(nestedSched !== null
      ? [
          {
            field: "scheduler_config.short_request_first_config",
            rawSub: nestedSched.short_request_first_config,
            validKeys: VALID_SHORT_REQUEST_FIRST_KEYS,
            legacyNote: `${fromVersion} (${fromCommit}) short_request_first_config 未启用 Pydantic extra="forbid"。`,
          },
          {
            field: "scheduler_config.batch_job_sched_config",
            rawSub: nestedSched.batch_job_sched_config,
            validKeys: VALID_BATCH_JOB_SCHED_KEYS,
            legacyNote: `${fromVersion} (${fromCommit}) batch_job_sched_config 逐键 .get() 读取，未知子键会被静默忽略。`,
          },
          {
            field: "scheduler_config.dyntra_lb_config",
            rawSub: nestedSched.dyntra_lb_config,
            validKeys: VALID_DYNTRA_LB_KEYS,
            legacyNote: `${fromVersion} (${fromCommit}) dyntra_lb_config 未启用 Pydantic extra="forbid"。`,
          },
          ...(isLegacyV030OrV032Target
            ? [
                {
                  field: "scheduler_config.profiling_chunk_config",
                  rawSub: nestedSched.profiling_chunk_config,
                  validKeys: VALID_PROFILING_CHUNK_KEYS,
                  legacyNote: `${fromVersion} (${fromCommit}) ProfilingChunkConfig 逐键 .get() 读取，未知子键会被静默忽略。`,
                },
              ]
            : []),
        ]
      : []),
    ...(nestedSched === null || !Object.hasOwn(nestedSched, "short_request_first_config")
      ? [
          {
            field: "short_request_first_config",
            rawSub: additionalConfig.short_request_first_config,
            validKeys: VALID_SHORT_REQUEST_FIRST_KEYS,
            legacyNote: `${fromVersion} (${fromCommit}) 顶层 short_request_first_config 未知子键在非严格路径可能被忽略。`,
          },
        ]
      : []),
    ...(nestedSched === null || !Object.hasOwn(nestedSched, "batch_job_sched_config")
      ? [
          {
            field: "batch_job_sched_config",
            rawSub: additionalConfig.batch_job_sched_config,
            validKeys: VALID_BATCH_JOB_SCHED_KEYS,
            legacyNote: `${fromVersion} (${fromCommit}) 顶层 batch_job_sched_config 逐键 .get() 忽略未知子键。`,
          },
        ]
      : []),
    ...(isLegacyV030OrV032Target
      ? [
          ...(nestedSched === null || !Object.hasOwn(nestedSched, "profiling_chunk_config")
            ? [
                {
                  field: "profiling_chunk_config",
                  rawSub: additionalConfig.profiling_chunk_config,
                  validKeys: VALID_PROFILING_CHUNK_KEYS,
                  legacyNote: `${fromVersion} (${fromCommit}) ProfilingChunkConfig 逐键 .get() 忽略未知子键。`,
                },
              ]
            : []),
          {
            field: "dynamic_spec_config",
            rawSub: additionalConfig.dynamic_spec_config,
            validKeys: VALID_DYNAMIC_SPEC_KEYS,
            legacyNote: `${fromVersion} (${fromCommit}) 尚未为 dynamic_spec_config 启用 Pydantic extra="forbid"。`,
          },
        ]
      : []),
    ...(toVersion === "v0.32.0rc"
      ? [
          {
            field: "b1_paged_verify_config",
            rawSub: additionalConfig.b1_paged_verify_config,
            validKeys: VALID_B1_PAGED_VERIFY_KEYS,
            legacyNote: `${fromVersion} (${fromCommit}) 尚未引入 v0.32.0rc 专属 B1PagedVerifyConfig。`,
          },
        ]
      : []),
    ...(isV034OrMain(toVersion)
      ? [
          {
            field: "quantized_all_reduce_config",
            rawSub: additionalConfig.quantized_all_reduce_config,
            validKeys: VALID_QUANTIZED_ALL_REDUCE_KEYS,
            legacyNote: `${fromVersion} (${fromCommit}) 尚未引入 QuantizedAllReduceConfig 严格校验。`,
          },
          {
            field: "shared_engram",
            rawSub: additionalConfig.shared_engram,
            validKeys: VALID_SHARED_ENGRAM_KEYS_BY_TARGET[toVersion],
            legacyNote: `${fromVersion} (${fromCommit}) 尚未引入 SharedEngramConfig 严格校验。`,
          },
          ...(toVersion === "v0.34.0"
            ? [
                {
                  field: "kv_trace",
                  rawSub: additionalConfig.kv_trace,
                  validKeys: VALID_KV_TRACE_KEYS,
                  legacyNote: `${fromVersion} (${fromCommit}) 尚未引入 KVTraceConfig 严格校验。`,
                },
              ]
            : []),
          {
            field: "expert_offload_config",
            rawSub: additionalConfig.expert_offload_config,
            validKeys: VALID_EXPERT_OFFLOAD_KEYS,
            legacyNote: `${fromVersion} (${fromCommit}) 尚未引入 ExpertOffloadConfig 严格校验。`,
          },
        ]
      : []),
  ];

  for (const sub of subChecks) {
    if (!isPlainObject(sub.rawSub)) continue;
    for (const subKey of Object.keys(sub.rawSub)) {
      if (sub.validKeys.has(subKey)) continue;
      const isMainRemovedProfChunk =
        isV034OrMain(toVersion) && sub.field === "scheduler_config" && subKey === "profiling_chunk_config";
      const isEplbV1Removed =
        isV034OrMain(toVersion) && sub.field === "eplb_config" && EPLB_V1_REMOVED_KEYS.has(subKey);
      out.push({
        id: isMainRemovedProfChunk
          ? "radar-removed-nested-profiling-chunk-main"
          : isEplbV1Removed
            ? `radar-eplb-v1-to-v2-${subKey}`
            : `radar-unknown-subkey-${sub.field}-${subKey}`,
        scope,
        severity: "breaking-error",
        subject: `additional_config.${sub.field}.${subKey}`,
        title: isMainRemovedProfChunk
          ? `升级 ${toVersion} 时 scheduler_config.profiling_chunk_config 已移除并触发报错`
          : isEplbV1Removed
            ? `EPLB V1→V2 破坏性变更：eplb_config.${subKey} 已在 ${toVersion} 移除`
            : `子配置 ${sub.field} 含未知或已删键 "${subKey}" 触发启动报错`,
        legacyBehavior: sub.legacyNote,
        targetBehavior: isEplbV1Removed
          ? `${toVersion} (${toCommit}) EplbConfig 已重构为 EPLB V2，仅接受 load_collection_phase / mode / stair_config / expert_placement_path，传入旧 V1 键 "${subKey}" 立即抛 ValidationError。`
          : `${toVersion} (${toCommit}) 子配置采用 @config (extra="forbid")，"${sub.field}.${subKey}" 立即抛 ValidationError（注意：即使安装了 vllm_omni 也仅过滤顶层未知键，嵌套未知子键一律硬报错）。`,
        remediation: isEplbV1Removed
          ? `删除 eplb_config.${subKey}，改用上游 --enable-eplb / --eplb-config 与 EPLB V2 键（mode: "dynamic"|"static"、expert_placement_path、load_collection_phase、stair_config）。`
          : `从 additional_config.${sub.field} 中删除或修正 "${subKey}"。`,
        evidenceLevel: "C",
        sources: isEplbV1Removed
          ? [`vllm-ascend@${toCommit}:vllm_ascend/ascend_config.py#L291-L309`, ...strictSources]
          : strictSources,
        wikiPageIds: isMainRemovedProfChunk
          ? ["ascend-config-system", "dynamic-chunked-pp"]
          : isEplbV1Removed
            ? ["ascend-config-system", "expert-parallel"]
            : ["ascend-config-system"],
      });
    }
  }

  // Legacy top-level scheduler keys migrated to scheduler_config (behavior-changed)
  const legacySchedKeys = isLegacyV030OrV032Target
    ? ([
        "enable_balance_scheduling",
        "recompute_scheduler_enable",
        "short_request_first_config",
        "profiling_chunk_config",
        "batch_job_sched_config",
      ] as const)
    : ([
        "enable_balance_scheduling",
        "recompute_scheduler_enable",
        "short_request_first_config",
        "batch_job_sched_config",
      ] as const);

  const schedTargetSrc = isV034OrMain(toVersion)
    ? `vllm-ascend@${toCommit}:vllm_ascend/ascend_config.py#L1805-L1850`
    : toVersion === "v0.32.0rc"
      ? "vllm-ascend@8b228fa5:vllm_ascend/ascend_config.py#L1639-L1682"
      : "vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1626-L1677";
  const schedLegacySrc =
    fromVersion === "v0.32.0rc"
      ? "vllm-ascend@8b228fa5:vllm_ascend/ascend_config.py#L1639-L1682"
      : fromVersion === "v0.30.0"
        ? "vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1626-L1677"
        : fromVersion === "v0.26.0rc"
          ? "vllm-ascend@2ed6cbba:vllm_ascend/ascend_config.py#L968-L1040"
          : "vllm-ascend@2c59ff10:vllm_ascend/ascend_config.py#L54-L160";

  for (const sKey of legacySchedKeys) {
    if (!Object.hasOwn(additionalConfig, sKey)) continue;
    const shadowedByNested = nestedSched !== null && Object.hasOwn(nestedSched, sKey);
    out.push({
      id: `radar-scheduler-top-level-${sKey}`,
      scope,
      severity: "behavior-changed",
      subject: `additional_config.${sKey}`,
      title: shadowedByNested
        ? `顶层调度键 ${sKey} 被嵌套 scheduler_config.${sKey} 覆盖忽略`
        : `顶层旧调度键 ${sKey} 已收归 scheduler_config（触发弃用剥离）`,
      legacyBehavior:
        fromVersion === "v0.23.0"
          ? `v0.23.0 (${fromCommit}) 仅支持在 additional_config 顶层书写 "${sKey}"。`
          : `v0.26.0rc (${fromCommit}) 引入 scheduler_config，顶层 "${sKey}" 已标 deprecated（两处同写时以嵌套为准）。`,
      targetBehavior: shadowedByNested
        ? `${toVersion} (${toCommit}) SchedulerConfig.from_additional_config 优先采用 scheduler_config.${sKey}，顶层 "${sKey}" 打告警后直接忽略。`
        : `${toVersion} (${toCommit}) init_ascend_config 先从顶层剥离 "${sKey}" 并打印弃用告警，再转交 scheduler_config.${sKey} 构造。`,
      remediation: `将 "${sKey}" 迁入 --additional-config '{"scheduler_config":{"${sKey}":...}}' 并删掉顶层同名键。`,
      evidenceLevel: "C",
      sources: [schedLegacySrc, schedTargetSrc],
      wikiPageIds: Object.hasOwn(LEGACY_SCHEDULER_WIKI_MAP, sKey)
        ? (LEGACY_SCHEDULER_WIKI_MAP[sKey] ?? ["ascend-config-system"])
        : ["ascend-config-system"],
    });
  }
}

function isExplicitFalseLike(val: unknown): boolean {
  if (val === false || val === 0) return true;
  if (typeof val === "string") {
    const lower = val.trim().toLowerCase();
    return lower === "false" || lower === "0";
  }
  return false;
}

function isEnvTruthyOneOrTrue(val: string | undefined): boolean {
  if (val === undefined) return false;
  const lower = val.trim().toLowerCase();
  return lower === "1" || lower === "true";
}

function evaluateParsedCommandItems(
  parsed: ParsedVllmServeCommand,
  scope: UpgradeRadarScope,
  fromVersion: UpgradeFromVersion,
  toVersion: UpgradeTargetVersion,
): UpgradeRadarItem[] {
  const out: UpgradeRadarItem[] = [];
  const fromCommit = UPGRADE_RADAR_COMMITS[fromVersion];
  const toCommit = UPGRADE_RADAR_COMMITS[toVersion];

  // 1. Additional-config breaking-error & top-level scheduler behavior-changed
  if (parsed.additionalConfig) {
    evaluateAdditionalConfigItems(parsed.additionalConfig, scope, fromVersion, toVersion, out);
    const targetDiagParsed = parseVllmServeCommand(parsed.rawText, { version: toVersion });
    const strictSources = getStrictSchemaSources(toVersion);
    for (const diag of targetDiagParsed.parseDiagnostics) {
      if (diag.severity !== "error" || !diag.flag?.startsWith("additional_config.")) continue;
      const flag = diag.flag;
      const alreadyCovered = out.some(
        (it) =>
          it.severity === "breaking-error" && (it.subject === flag || flag.startsWith(`${it.subject}.`)),
      );
      if (alreadyCovered) continue;
      out.push({
        id: `radar-schema-type-${flag}`,
        scope,
        severity: "breaking-error",
        subject: flag,
        title: `${flag} 字段类型或子路径与 ${toVersion} 严格 Schema 冲突`,
        legacyBehavior: `${fromVersion} (${fromCommit}) 旧版配置按宽松字典读取，未对 ${flag} 执行 Pydantic 类型校验。`,
        targetBehavior: `${toVersion} (${toCommit}) 启用严格字段校验：${diag.message}`,
        remediation: diag.remediation ?? `请修正或移除非法的 ${flag} 配置项。`,
        evidenceLevel: "C",
        sources: strictSources,
        wikiPageIds: ["ascend-config-system"],
      });
    }
  }

  // 2. Retired 0-read environment variables (silent-noop)
  const targetEnvSrc = getTargetEnvsSource(toVersion);
  for (const [envName, rawVal] of Object.entries(parsed.envVars)) {
    const spec = Object.hasOwn(ALL_RETIRED_ENV_RADAR_SPECS, envName)
      ? ALL_RETIRED_ENV_RADAR_SPECS[envName]
      : undefined;
    if (!spec || !isRetiredEnvForTarget(spec, toVersion)) continue;
    out.push({
      id: spec.id,
      scope,
      severity: "silent-noop",
      subject: envName,
      title: spec.title,
      legacyBehavior: resolveLegacyNote(spec.legacyByFrom, fromVersion),
      targetBehavior: spec.targetSummary(rawVal, toVersion),
      remediation: spec.remediation(rawVal, toVersion),
      evidenceLevel: "C",
      sources: [...resolveLegacySources(spec.legacySourcesByFrom, fromVersion), targetEnvSrc],
      wikiPageIds: spec.wikiPageIds,
    });
  }

  // 2.5. Model Runner V1 -> V2 transition & MRV1 physical deletion (v0.32.0rc / v0.34.0 / main)
  const rawMrv2Env = parsed.envVars.VLLM_USE_V2_MODEL_RUNNER;
  if (rawMrv2Env !== undefined) {
    const wantsMrv1 = isExplicitFalseLike(rawMrv2Env);
    if (isV034OrMain(toVersion)) {
      const workerSrc = `vllm-ascend@${toCommit}:vllm_ascend/worker/worker.py#L682-L697`;
      const vllmEnvSrc =
        toVersion === "v0.34.0" ? "vllm@62d4bc3c:vllm/envs.py#L1-L60" : "vllm@c410543d:vllm/envs.py#L1-L60";
      if (wantsMrv1) {
        out.push({
          id: "radar-mrv1-removed-v034",
          scope,
          severity: "breaking-error",
          subject: `VLLM_USE_V2_MODEL_RUNNER=${rawMrv2Env}`,
          title: `Model Runner V1 已在 ${toVersion} 物理删除，无法通过 VLLM_USE_V2_MODEL_RUNNER=0 回退`,
          legacyBehavior:
            fromVersion === "v0.32.0rc"
              ? "v0.32.0rc (8b228fa5) 默认运行 MRV2，但仍保留 worker/v1/model_runner.py 作为 VLLM_USE_V2_MODEL_RUNNER=0 回退兜底。"
              : "v0.30.0 (c09d3e20) 保留 worker/model_runner_v1.py，允许通过 VLLM_USE_V2_MODEL_RUNNER=0 强制运行 MRV1。",
          targetBehavior: `${toVersion} (${toCommit}) 已彻底删除 model_runner_v1.py（worker.py#L682-L697 无条件构造 v2.model_runner.NPUModelRunner），且上游 vllm/envs.py 已移除 VLLM_USE_V2_MODEL_RUNNER，设 0 无法回退 V1。`,
          remediation:
            "删除 VLLM_USE_V2_MODEL_RUNNER=0 并迁移依赖 MRV1 的旧特性（如 V1 EPLB 迁至 --enable-eplb + EPLB V2），直接在 MRV2 上验证启动。",
          evidenceLevel: "C",
          sources: [workerSrc, vllmEnvSrc],
          wikiPageIds: ["model-runner-v2", "ascend-env-and-serve"],
        });
      } else {
        out.push({
          id: "radar-mrv2-env-redundant-v034",
          scope,
          severity: "silent-noop",
          subject: `VLLM_USE_V2_MODEL_RUNNER=${rawMrv2Env}`,
          title: `环境变量 VLLM_USE_V2_MODEL_RUNNER 已在 ${toVersion} 下线（默认唯一 MRV2）`,
          legacyBehavior: `${fromVersion} (${fromCommit}) 阶段需通过 VLLM_USE_V2_MODEL_RUNNER=1 显式启用或锁定 Model Runner V2。`,
          targetBehavior: `${toVersion} (${toCommit}) 已物理删除 MRV1 并从 vllm/envs.py 移除 VLLM_USE_V2_MODEL_RUNNER，导出 ${rawMrv2Env} 不再被读取（冗余无效果）。`,
          remediation: "从启动脚本中删除多余的 export VLLM_USE_V2_MODEL_RUNNER=1。",
          evidenceLevel: "C",
          sources: [workerSrc, vllmEnvSrc],
          wikiPageIds: ["model-runner-v2", "ascend-env-and-serve"],
        });
      }
    } else if (toVersion === "v0.32.0rc" && wantsMrv1) {
      out.push({
        id: "radar-mrv1-fallback-deprecated-v032",
        scope,
        severity: "behavior-changed",
        subject: `VLLM_USE_V2_MODEL_RUNNER=${rawMrv2Env}`,
        title: "v0.32.0rc 默认已切换为 MRV2，显式 VLLM_USE_V2_MODEL_RUNNER=0 仅作临时兜底（v0.34.0 删除）",
        legacyBehavior: "v0.30.0 (c09d3e20) 默认运行 MRV1，设 0 与默认行为一致。",
        targetBehavior:
          "v0.32.0rc (8b228fa5) mrv2_utils.py#L124-L149 已将默认执行器切至 MRV2，显式设 0 会绕过默认 MRV2 并依赖即将于 v0.34.0 物理删除的 V1 路径。",
        remediation:
          "建议尽早移除 VLLM_USE_V2_MODEL_RUNNER=0 在 MRV2 下完成冒烟验证，避免升级 v0.34.0 时断崖受阻。",
        evidenceLevel: "C",
        sources: [
          "vllm-ascend@8b228fa5:vllm_ascend/mrv2_utils.py#L124-L149",
          "vllm-ascend@7f89bbb5:vllm_ascend/worker/worker.py#L682-L697",
        ],
        wikiPageIds: ["model-runner-v2"],
      });
    }
  }

  // 3. FlashComm1 env=1 + JSON false precedence flip (behavior-changed)
  const envFc1 = parsed.envVars.VLLM_ASCEND_ENABLE_FLASHCOMM1;
  const hasJsonFc1 =
    parsed.additionalConfig !== null && Object.hasOwn(parsed.additionalConfig, "enable_flashcomm1");
  if (
    isEnvTruthyOneOrTrue(envFc1) &&
    hasJsonFc1 &&
    isExplicitFalseLike(parsed.additionalConfig?.enable_flashcomm1)
  ) {
    const legacyFc1Src =
      fromVersion === "v0.26.0rc"
        ? "vllm-ascend@2ed6cbba:vllm_ascend/ascend_config.py#L345-L359"
        : "vllm-ascend@2c59ff10:vllm_ascend/ascend_config.py#L353-L365";
    const targetFc1Src =
      toVersion === "main"
        ? "vllm-ascend@8d6180e2:vllm_ascend/ascend_config.py#L845-L855"
        : "vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L745-L756";
    out.push({
      id: "radar-flashcomm1-precedence-inversion",
      scope,
      severity: "behavior-changed",
      subject: "VLLM_ASCEND_ENABLE_FLASHCOMM1 + additional_config.enable_flashcomm1=false",
      title: "FlashComm1 双入口优先级反转：JSON false 不再能盖掉环境变量 1",
      legacyBehavior: `${fromVersion} (${fromCommit}) _get_config_value 按「JSON 键出现即优先」裁决，显式写 "enable_flashcomm1": false 会覆盖 VLLM_ASCEND_ENABLE_FLASHCOMM1=${envFc1}，最终为关闭。`,
      targetBehavior: `${toVersion} (${toCommit}) derive_and_validate 将 JSON enable_flashcomm1 与环境变量做逻辑或 (or) 合并，环境开启时 JSON false 盖不掉它，最终反转为开启！`,
      remediation:
        "彻底取消环境变量（unset VLLM_ASCEND_ENABLE_FLASHCOMM1），统一仅用 --additional-config '{\"enable_flashcomm1\": false}' 控制。",
      evidenceLevel: "C",
      sources: [legacyFc1Src, targetFc1Src],
      wikiPageIds: ["ascend-config-system", "sequence-parallel"],
    });
  }

  // 3.5. v0.26.0rc -> v0.30.0 / main enable_shared_expert_dp default flip (behavior-changed)
  const isMoeOrEpTarget =
    parsed.inferredHints.isMoe !== false &&
    parsed.couplingInput.enableExpertParallel === true &&
    (parsed.couplingInput.tpSize ?? 1) > 1;
  const hasExplicitSharedExpertDp =
    parsed.additionalConfig !== null && Object.hasOwn(parsed.additionalConfig, "enable_shared_expert_dp");
  const jsonFc1Val =
    parsed.additionalConfig !== null && Object.hasOwn(parsed.additionalConfig, "enable_flashcomm1")
      ? parsed.additionalConfig.enable_flashcomm1
      : undefined;
  const flashcomm1EnabledInV026 =
    jsonFc1Val !== undefined
      ? !isExplicitFalseLike(jsonFc1Val) && Boolean(jsonFc1Val)
      : isEnvTruthyOneOrTrue(envFc1);
  if (
    fromVersion === "v0.26.0rc" &&
    isMoeOrEpTarget &&
    flashcomm1EnabledInV026 &&
    !hasExplicitSharedExpertDp
  ) {
    const targetSharedExpertDpSrc =
      toVersion === "main"
        ? "vllm-ascend@8d6180e2:vllm_ascend/ascend_config.py#L652-L737"
        : "vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L562-L635";
    out.push({
      id: "radar-shared-expert-dp-default-flip",
      scope,
      severity: "behavior-changed",
      subject: "additional_config.enable_shared_expert_dp",
      title: "v0.26.0rc 省略 enable_shared_expert_dp 时默认跟随 FlashComm1 开启，升级后静默变为 False",
      legacyBehavior:
        "v0.26.0rc (2ed6cbba) ascend_config.py 在 MoE + EP + TP > 1 下，省略 enable_shared_expert_dp 时默认取 self.enable_flashcomm1（当前为 True），自动启用共享专家 DP。",
      targetBehavior: `${toVersion} (${toCommit}) AscendConfig 将 enable_shared_expert_dp 默认值改为 False（不再跟随 FlashComm1），升级后若未显式传入将静默关闭共享专家 DP。`,
      remediation:
        "若需延续 v0.26.0rc 开启共享专家 DP 的行为，请显式补齐 --additional-config '{\"enable_shared_expert_dp\": true}'（有意关闭可显式写 false 锁定）。",
      evidenceLevel: "C",
      sources: ["vllm-ascend@2ed6cbba:vllm_ascend/ascend_config.py#L83-L135", targetSharedExpertDpSrc],
      wikiPageIds: ["ascend-config-system", "sequence-parallel"],
    });
  }

  // 4. Legacy workaround --enforce-eager or cudagraph_mode="NONE" (legacy-counterproductive)
  const rawGraphMode = parsed.compilationConfig?.cudagraph_mode;
  const hasExplicitGraphNone =
    typeof rawGraphMode === "string" && rawGraphMode.trim().toUpperCase() === "NONE";
  if (parsed.enforceEager || hasExplicitGraphNone) {
    const triggerFlags = [
      ...(parsed.enforceEager ? ["--enforce-eager"] : []),
      ...(hasExplicitGraphNone ? ['compilation_config.cudagraph_mode="NONE"'] : []),
    ].join(" + ");
    const legacyGraphSrc =
      fromVersion === "v0.26.0rc"
        ? "vllm-ascend@2ed6cbba:vllm_ascend/compilation/acl_graph.py#L215-L235"
        : "vllm-ascend@2c59ff10:vllm_ascend/compilation/acl_graph.py#L28-L106";
    const targetGraphSrcs =
      toVersion === "main"
        ? [
            "vllm-ascend@8d6180e2:vllm_ascend/compilation/acl_graph.py#L66-L255",
            "vllm-ascend@8d6180e2:vllm_ascend/platform.py#L1518-L1558",
          ]
        : [
            "vllm-ascend@c09d3e20:vllm_ascend/compilation/acl_graph.py#L66-L250",
            "vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1313-L1352",
          ];
    out.push({
      id: "radar-legacy-eager-disables-aclgraph",
      scope,
      severity: "legacy-counterproductive",
      subject: triggerFlags,
      title: "历史排障绕过开关关闭 ACLGraph 静态图回放，反噬 Decode 吞吐",
      legacyBehavior: `${fromVersion} (${fromCommit}) 时期常通过 ${triggerFlags} 临时绕过早期图捕获兼容问题。`,
      targetBehavior: `${toVersion} (${toCommit}) ACLGraph (FULL_DECODE_ONLY) 与 npugraph_ex 已成熟；保留 ${triggerFlags} 会强制退回逐算子 Host 下发并静默清零 enable_npugraph_ex，在小批 Decode 阶段显著拉高 TPOT、反噬吞吐。`,
      remediation:
        '移除 --enforce-eager 及 cudagraph_mode="NONE"，在 A2/A3/A5 上推荐改传 --compilation-config \'{"cudagraph_mode":"FULL_DECODE_ONLY"}\'（FA3 / KVPP / 310P 受限场景按需选 PIECEWISE）。',
      evidenceLevel: "C",
      sources: [legacyGraphSrc, ...targetGraphSrcs],
      wikiPageIds: ["acl-graph", "npugraph-ex"],
    });
  }

  return out;
}

export interface RawShellToken {
  readonly value: string;
  readonly raw: string;
}

export function quoteShellArg(arg: string): string {
  if (arg.length === 0) return "''";
  if (/^[A-Za-z0-9_./:=,@+-]+$/.test(arg)) return arg;
  if (/\$[A-Za-z_{]/.test(arg) && !/[`\r\n]|\$\(/.test(arg) && !/[;|&<>()]/.test(arg)) {
    return `"${arg.replace(/([\\"])/g, "\\$1")}"`;
  }
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

export interface PreambleStatement {
  readonly leadingConj: "" | "&&" | "||";
  readonly terminator: "" | "\n" | ";" | "&";
  readonly kind: "export" | "assign" | "other";
  readonly rawStmt: string;
  readonly tokens: readonly RawShellToken[];
}

export function tokenizeFirstServeCommand(
  rawText: string,
  preferredStmtIdx?: number | undefined,
): {
  hasServeStmt: boolean;
  prefix: readonly string[];
  serveArgs: readonly RawShellToken[];
  preambleStmts: readonly PreambleStatement[];
  serveLeadingConj: "" | "&&" | "||";
  serveTerminator: "" | "\n" | ";" | "&";
  servePrefixAssigns: readonly RawShellToken[];
  serveLaunchWrapperTokens: readonly RawShellToken[];
  serveEnvWrapperTokens: readonly RawShellToken[];
  trailingStmts: readonly ShellAstStatement[];
} {
  const astStmts = splitShellAstStatements(normalizeShellContinuations(rawText));

  const tokenizeOne = (stmt: string): RawShellToken[] => {
    const tokens: RawShellToken[] = [];
    let tok = "";
    let raw = "";
    let hasTok = false;
    let q: "'" | '"' | null = null;
    for (let i = 0; i < stmt.length; i += 1) {
      const ch = stmt[i] ?? "";
      const next = stmt[i + 1] ?? "";
      if (q === "'") {
        raw += ch;
        if (ch === "'") q = null;
        else tok += ch;
        continue;
      }
      if (q === '"') {
        if (ch === '"') {
          raw += ch;
          q = null;
        } else if (ch === "\\" && (next === '"' || next === "\\" || next === "$" || next === "`")) {
          raw += ch + next;
          tok += next;
          i += 1;
        } else {
          raw += ch;
          tok += ch;
        }
        continue;
      }
      if (/\s/.test(ch)) {
        if (hasTok) {
          tokens.push({ value: tok, raw });
          tok = "";
          raw = "";
          hasTok = false;
        }
        continue;
      }
      if (ch === "'" || ch === '"') {
        q = ch;
        raw += ch;
        hasTok = true;
        continue;
      }
      if (ch === "\\" && i + 1 < stmt.length) {
        raw += ch + next;
        tok += next;
        hasTok = true;
        i += 1;
        continue;
      }
      raw += ch;
      tok += ch;
      hasTok = true;
    }
    if (hasTok) tokens.push({ value: tok, raw });
    while (tokens.length > 0 && tokens[tokens.length - 1]?.value === "&") tokens.pop();
    return tokens;
  };

  interface CandidateServeMatch {
    stmtIdx: number;
    prefix: string[];
    serveArgs: RawShellToken[];
    leadingConj: "" | "&&" | "||";
    terminator: "" | "\n" | ";" | "&";
    prefixAssigns: RawShellToken[];
    launchWrappers: RawShellToken[];
    envWrapper: RawShellToken[];
  }
  const tokenizedStmts = astStmts.map((seg) => ({ ...seg, tokens: tokenizeOne(seg.raw) }));
  let lastMatch: CandidateServeMatch | null = null;

  for (let sIdx = 0; preferredStmtIdx !== -1 && sIdx < tokenizedStmts.length; sIdx += 1) {
    const seg = tokenizedStmts[sIdx]!;
    const tokens = seg.tokens;
    if (tokens.length === 0 || tokens[0]?.value === "export") continue;
    if (tokens.every((tok) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(tok.value))) continue;

    let idx = 0;
    const stmtPrefixAssigns: RawShellToken[] = [];
    const stmtLaunchWrappers: RawShellToken[] = [];
    const stmtEnvWrapper: RawShellToken[] = [];
    while (idx < tokens.length) {
      const entry = tokens[idx]!;
      const t = entry.value;
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) {
        stmtPrefixAssigns.push(entry);
        idx += 1;
        continue;
      }
      if (t === "nohup") {
        stmtLaunchWrappers.push(entry);
        idx += 1;
        if (tokens[idx]?.value === "--") {
          stmtLaunchWrappers.push(tokens[idx]!);
          idx += 1;
        }
        continue;
      }
      if (t === "setsid") {
        stmtLaunchWrappers.push(entry);
        idx += 1;
        while (idx < tokens.length) {
          const sw = tokens[idx]!.value;
          if (sw === "--") {
            stmtLaunchWrappers.push(tokens[idx]!);
            idx += 1;
            break;
          }
          if (/^-[cfw]+$/.test(sw) || sw === "--ctty" || sw === "--fork" || sw === "--wait") {
            stmtLaunchWrappers.push(tokens[idx]!);
            idx += 1;
            continue;
          }
          break;
        }
        continue;
      }
      if (t === "env") {
        stmtEnvWrapper.push(entry);
        idx += 1;
        let parsingOpts = true;
        while (idx < tokens.length) {
          const et = tokens[idx]!.value;
          if (parsingOpts && (et === "-i" || et === "--ignore-environment" || et === "-")) {
            stmtEnvWrapper.push(tokens[idx]!);
            idx += 1;
            continue;
          }
          if (parsingOpts && et === "-u" && idx + 1 < tokens.length) {
            stmtEnvWrapper.push(tokens[idx]!, tokens[idx + 1]!);
            idx += 2;
            continue;
          }
          if (parsingOpts && et.startsWith("--unset=")) {
            stmtEnvWrapper.push(tokens[idx]!);
            idx += 1;
            continue;
          }
          if (parsingOpts && et === "--") {
            stmtEnvWrapper.push(tokens[idx]!);
            parsingOpts = false;
            idx += 1;
            continue;
          }
          if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(et)) {
            stmtEnvWrapper.push(tokens[idx]!);
            idx += 1;
            continue;
          }
          break;
        }
        continue;
      }
      break;
    }
    const isExactPreferred =
      preferredStmtIdx !== undefined && preferredStmtIdx >= 0 && sIdx === preferredStmtIdx;
    if (isExactPreferred) {
      let scan = idx;
      while (scan < tokens.length) {
        const curV = tokens[scan]?.value ?? "";
        const nextV = tokens[scan + 1]?.value ?? "";
        const thirdV = tokens[scan + 2]?.value ?? "";
        if (
          (curV === "vllm" && nextV === "serve") ||
          nextV === "serve" ||
          ((curV === "python" || curV === "python3") &&
            nextV === "-m" &&
            (thirdV === "vllm.entrypoints.openai.api_server" || thirdV === "vllm.entrypoints.cli.main"))
        ) {
          while (idx < scan) {
            stmtLaunchWrappers.push(tokens[idx]!);
            idx += 1;
          }
          break;
        }
        scan += 1;
      }
    }
    const rest = tokens.slice(idx);
    const h = rest[0]?.value ?? "";
    const s = rest[1]?.value ?? "";
    if ((h === "vllm" && s === "serve") || (isExactPreferred && s === "serve")) {
      lastMatch = {
        stmtIdx: sIdx,
        prefix: [rest[0]?.raw ?? "vllm", rest[1]?.raw ?? "serve"],
        serveArgs: rest.slice(2),
        leadingConj: seg.leadingConj,
        terminator: seg.terminator,
        prefixAssigns: stmtPrefixAssigns,
        launchWrappers: stmtLaunchWrappers,
        envWrapper: stmtEnvWrapper,
      };
      if (isExactPreferred) break;
    } else if (
      (h === "python" || h === "python3" || isExactPreferred) &&
      s === "-m" &&
      (rest[2]?.value === "vllm.entrypoints.openai.api_server" ||
        rest[2]?.value === "vllm.entrypoints.cli.main")
    ) {
      const pfx =
        rest[2]?.value === "vllm.entrypoints.cli.main" && rest[3]?.value === "serve"
          ? [rest[0]!.raw, "-m", rest[2].raw, "serve"]
          : [rest[0]!.raw, "-m", rest[2]!.raw];
      const args =
        rest[2]?.value === "vllm.entrypoints.cli.main" && rest[3]?.value === "serve"
          ? rest.slice(4)
          : rest.slice(3);
      lastMatch = {
        stmtIdx: sIdx,
        prefix: pfx,
        serveArgs: args,
        leadingConj: seg.leadingConj,
        terminator: seg.terminator,
        prefixAssigns: stmtPrefixAssigns,
        launchWrappers: stmtLaunchWrappers,
        envWrapper: stmtEnvWrapper,
      };
      if (isExactPreferred) break;
    } else if (h.startsWith("-")) {
      lastMatch = {
        stmtIdx: sIdx,
        prefix: ["vllm", "serve"],
        serveArgs: rest,
        leadingConj: seg.leadingConj,
        terminator: seg.terminator,
        prefixAssigns: stmtPrefixAssigns,
        launchWrappers: stmtLaunchWrappers,
        envWrapper: stmtEnvWrapper,
      };
      if (isExactPreferred) break;
    }
  }

  const preambleStmts: PreambleStatement[] = [];
  const trailingStmts: ShellAstStatement[] = [];
  const targetIdx = lastMatch?.stmtIdx ?? tokenizedStmts.length;

  for (let sIdx = 0; sIdx < tokenizedStmts.length; sIdx += 1) {
    if (sIdx === targetIdx) continue;
    const seg = tokenizedStmts[sIdx]!;
    if (sIdx > targetIdx) {
      trailingStmts.push({
        leadingConj: seg.leadingConj,
        terminator: seg.terminator,
        raw: seg.raw,
      });
      continue;
    }
    const tokens = seg.tokens;
    if (tokens.length === 0) continue;
    if (tokens[0]?.value === "export") {
      preambleStmts.push({
        leadingConj: seg.leadingConj,
        terminator: seg.terminator,
        kind: "export",
        rawStmt: seg.raw,
        tokens,
      });
    } else if (tokens.every((tok) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(tok.value))) {
      preambleStmts.push({
        leadingConj: seg.leadingConj,
        terminator: seg.terminator,
        kind: "assign",
        rawStmt: seg.raw,
        tokens,
      });
    } else {
      preambleStmts.push({
        leadingConj: seg.leadingConj,
        terminator: seg.terminator,
        kind: "other",
        rawStmt: seg.raw,
        tokens,
      });
    }
  }

  return {
    hasServeStmt: lastMatch !== null,
    prefix: lastMatch?.prefix ?? ["vllm", "serve"],
    serveArgs: lastMatch?.serveArgs ?? [],
    preambleStmts,
    serveLeadingConj: lastMatch?.leadingConj ?? "",
    serveTerminator: lastMatch?.terminator ?? "",
    servePrefixAssigns: lastMatch?.prefixAssigns ?? [],
    serveLaunchWrapperTokens: lastMatch?.launchWrappers ?? [],
    serveEnvWrapperTokens: lastMatch?.envWrapper ?? [],
    trailingStmts,
  };
}

function cleanNestedObjectKeys(
  obj: Record<string, unknown>,
  validKeys: ReadonlySet<string>,
  nestedValidators?: Readonly<Record<string, ReadonlySet<string>>>,
  flagPrefix?: string,
  invalidFlags?: ReadonlySet<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!validKeys.has(k)) continue;
    const childFlag = flagPrefix ? `${flagPrefix}.${k}` : undefined;
    if (nestedValidators?.[k] && isPlainObject(v)) {
      const cleanedChild = cleanNestedObjectKeys(v, nestedValidators[k]!, undefined, childFlag, invalidFlags);
      if (Object.keys(cleanedChild).length > 0) out[k] = cleanedChild;
    } else {
      if (childFlag && invalidFlags?.has(childFlag)) continue;
      out[k] = v;
      copyUnsafeJsonInt(obj, out, k);
    }
  }
  return out;
}

function buildRecommendedCommand(
  parsed: ParsedVllmServeCommand,
  items: readonly UpgradeRadarItem[],
  toVersion: UpgradeTargetVersion,
): string | undefined {
  const itemIds = new Set(items.map((i) => i.id));
  const preamblePieces: ShellAstStatement[] = [];
  const removeEnvFc1 = itemIds.has("radar-flashcomm1-precedence-inversion");
  const removeEnvMrv2 =
    itemIds.has("radar-mrv1-removed-v034") || itemIds.has("radar-mrv2-env-redundant-v034");
  const {
    hasServeStmt,
    prefix,
    serveArgs,
    preambleStmts,
    serveLeadingConj,
    serveTerminator,
    servePrefixAssigns,
    serveLaunchWrapperTokens,
    serveEnvWrapperTokens,
    trailingStmts,
  } = tokenizeFirstServeCommand(parsed.rawText, parsed.matchedStatementIndex);
  if (!hasServeStmt) return undefined;

  const shouldDropEnvKey = (name: string): boolean => {
    if (name === "VLLM_ASCEND_ENABLE_FLASHCOMM1" && removeEnvFc1) return true;
    if (name === "VLLM_USE_V2_MODEL_RUNNER" && removeEnvMrv2) return true;
    if (Object.hasOwn(ALL_RETIRED_ENV_RADAR_SPECS, name)) {
      const spec = ALL_RETIRED_ENV_RADAR_SPECS[name];
      return spec ? isRetiredEnvForTarget(spec, toVersion) : false;
    }
    return false;
  };

  const isShellVarReferenced = (name: string): boolean =>
    new RegExp(`\\$(?:\\{[#!]?|\\b)${name}\\b`).test(parsed.rawText);

  const nextAdditional: Record<string, unknown> = parsed.additionalConfig
    ? cloneRecordWithUnsafeInts(parsed.additionalConfig)
    : {};

  const ensureSubDict = (parent: Record<string, unknown>, key: string): Record<string, unknown> => {
    const existing = parent[key];
    if (isPlainObject(existing)) return existing;
    const created: Record<string, unknown> = {};
    parent[key] = created;
    copyUnsafeJsonInt({}, parent, key);
    return created;
  };

  let allexportActive = false;
  let preambleExitStatus: 0 | 1 | null = 0;
  const combinePreambleExit = (
    conj: "" | "&&" | "||",
    term: "" | "\n" | ";" | "&",
    stmtStatus: 0 | 1 | null,
  ): 0 | 1 | null => {
    if (term === "&") return 0;
    if (conj === "&&" && preambleExitStatus === null) return stmtStatus === 1 ? 1 : null;
    if (conj === "||" && preambleExitStatus === null) return stmtStatus === 0 ? 0 : null;
    return stmtStatus;
  };
  const pushDemotedLocal = (
    assignsRaw: string,
    conj: "" | "&&" | "||",
    term: "" | "\n" | ";" | "&",
  ): void => {
    if (allexportActive) {
      preamblePieces.push({ leadingConj: conj, terminator: "", raw: "set +a" });
      preamblePieces.push({ leadingConj: "&&", terminator: "", raw: assignsRaw });
      preamblePieces.push({ leadingConj: "&&", terminator: term, raw: "set -a" });
    } else {
      preamblePieces.push({ leadingConj: conj, terminator: term, raw: assignsRaw });
    }
  };

  for (let pIdx = 0; pIdx < preambleStmts.length; pIdx += 1) {
    const stmt = preambleStmts[pIdx]!;
    const nextConj =
      pIdx + 1 < preambleStmts.length ? preambleStmts[pIdx + 1]!.leadingConj : serveLeadingConj;
    const effConj: "" | "&&" | "||" = preamblePieces.length === 0 ? "" : stmt.leadingConj;
    const inAndOrList = stmt.leadingConj !== "" || nextConj !== "";
    if (
      (stmt.leadingConj === "&&" && preambleExitStatus === 1) ||
      (stmt.leadingConj === "||" && preambleExitStatus === 0)
    ) {
      preamblePieces.push({ leadingConj: effConj, terminator: stmt.terminator, raw: stmt.rawStmt });
      if (stmt.terminator === "&") preambleExitStatus = 0;
      continue;
    }
    if (stmt.kind === "export") {
      const keptArgs: string[] = [];
      const demotedLocalAssigns: string[] = [];
      for (let k = 1; k < stmt.tokens.length; k += 1) {
        const tok = stmt.tokens[k]!;
        const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(tok.value);
        const ident = m?.[1] ?? (/^[A-Za-z_][A-Za-z0-9_]*$/.test(tok.value) ? tok.value : null);
        if (ident && shouldDropEnvKey(ident)) {
          if (m?.[1] && isShellVarReferenced(ident)) {
            demotedLocalAssigns.push(tok.raw);
          }
          continue;
        }
        keptArgs.push(tok.raw);
      }
      if (keptArgs.length > 0 && demotedLocalAssigns.length > 0) {
        pushDemotedLocal(demotedLocalAssigns.join(" "), effConj, "");
        preamblePieces.push({
          leadingConj: "&&",
          terminator: stmt.terminator,
          raw: `export ${keptArgs.join(" ")}`,
        });
      } else if (keptArgs.length > 0) {
        preamblePieces.push({
          leadingConj: effConj,
          terminator: stmt.terminator,
          raw: `export ${keptArgs.join(" ")}`,
        });
      } else if (demotedLocalAssigns.length > 0) {
        pushDemotedLocal(demotedLocalAssigns.join(" "), effConj, stmt.terminator);
      } else if (inAndOrList) {
        preamblePieces.push({ leadingConj: effConj, terminator: stmt.terminator, raw: ":" });
      }
      preambleExitStatus = combinePreambleExit(stmt.leadingConj, stmt.terminator, 0);
    } else if (stmt.kind === "assign") {
      const keptAssigns = stmt.tokens.filter((tok) => {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(tok.value);
        return !(m?.[1] && shouldDropEnvKey(m[1]) && !isShellVarReferenced(m[1]));
      });
      if (keptAssigns.length > 0) {
        preamblePieces.push({
          leadingConj: effConj,
          terminator: stmt.terminator,
          raw: keptAssigns.map((t) => t.raw).join(" "),
        });
      } else if (inAndOrList) {
        preamblePieces.push({ leadingConj: effConj, terminator: stmt.terminator, raw: ":" });
      }
      preambleExitStatus = combinePreambleExit(stmt.leadingConj, stmt.terminator, 0);
    } else {
      const headCmd = stmt.tokens[0]?.value ?? "";
      if (headCmd === "set") {
        for (let si = 1; si < stmt.tokens.length; si += 1) {
          const arg = stmt.tokens[si]!.value;
          if (arg === "--" || arg === "-" || arg === "+") break;
          if (/^[-+][A-Za-z]+$/.test(arg)) {
            const enable = arg[0] === "-";
            for (let ci = 1; ci < arg.length; ci += 1) {
              if (arg[ci] === "a") allexportActive = enable;
              else if (arg[ci] === "o" && si + 1 < stmt.tokens.length) {
                if (stmt.tokens[si + 1]!.value === "allexport") allexportActive = enable;
                si += 1;
              }
            }
            continue;
          }
          break;
        }
        preambleExitStatus = combinePreambleExit(stmt.leadingConj, stmt.terminator, 0);
      } else if (headCmd === "false") {
        preambleExitStatus = combinePreambleExit(stmt.leadingConj, stmt.terminator, 1);
      } else if (headCmd === "true" || headCmd === ":" || headCmd === "unset") {
        preambleExitStatus = combinePreambleExit(stmt.leadingConj, stmt.terminator, 0);
      } else {
        preambleExitStatus = combinePreambleExit(stmt.leadingConj, stmt.terminator, null);
      }
      preamblePieces.push({ leadingConj: effConj, terminator: stmt.terminator, raw: stmt.rawStmt });
    }
  }

  const migratedNestedKeys: { parent: string; child: string }[] = [];

  // Migrate explicit additional_config keys FIRST so explicit config beats legacy env vars
  if (Object.hasOwn(nextAdditional, "enable_sleep_mode_extra_cleanup")) {
    const val = nextAdditional.enable_sleep_mode_extra_cleanup;
    const rl = ensureSubDict(nextAdditional, "rl_config");
    if (!Object.hasOwn(rl, "sleep_mode_extra_cleanup")) {
      rl.sleep_mode_extra_cleanup = typeof val === "boolean" ? val : Boolean(val);
      migratedNestedKeys.push({ parent: "rl_config", child: "sleep_mode_extra_cleanup" });
    }
    delete nextAdditional.enable_sleep_mode_extra_cleanup;
  }

  const legacySchedKeys =
    toVersion === "v0.30.0"
      ? [
          "enable_balance_scheduling",
          "recompute_scheduler_enable",
          "short_request_first_config",
          "profiling_chunk_config",
          "batch_job_sched_config",
        ]
      : [
          "enable_balance_scheduling",
          "recompute_scheduler_enable",
          "short_request_first_config",
          "batch_job_sched_config",
        ];
  for (const sKey of legacySchedKeys) {
    if (!Object.hasOwn(nextAdditional, sKey)) continue;
    const sched = ensureSubDict(nextAdditional, "scheduler_config");
    if (!Object.hasOwn(sched, sKey)) {
      sched[sKey] = nextAdditional[sKey];
      migratedNestedKeys.push({ parent: "scheduler_config", child: sKey });
    }
    delete nextAdditional[sKey];
  }

  for (const [envName, rawVal] of Object.entries(parsed.envVars)) {
    if (envName === "VLLM_ASCEND_ENABLE_FLASHCOMM1" && removeEnvFc1) continue;
    if (Object.hasOwn(ALL_RETIRED_ENV_RADAR_SPECS, envName)) {
      const envSpec = ALL_RETIRED_ENV_RADAR_SPECS[envName];
      if (!envSpec || !isRetiredEnvForTarget(envSpec, toVersion)) continue;
      if (envName === "VLLM_ASCEND_ENABLE_NZ" && !Object.hasOwn(nextAdditional, "weight_nz_mode")) {
        const n = Number.parseInt(rawVal.trim(), 10);
        nextAdditional.weight_nz_mode = n === 0 || n === 1 || n === 2 ? n : 0;
      } else if (envName === "VLLM_ASCEND_ENABLE_MLAPO" && !Object.hasOwn(nextAdditional, "enable_mlapo")) {
        nextAdditional.enable_mlapo = parseBoolEnvFlag(rawVal, true);
      } else if (
        envName === "VLLM_ASCEND_ENABLE_FUSED_MC2" &&
        !Object.hasOwn(nextAdditional, "enable_fused_mc2")
      ) {
        const n = Number.parseInt(rawVal.trim(), 10);
        const maxAllowed = isV034OrMain(toVersion) ? 3 : 2;
        nextAdditional.enable_fused_mc2 = Number.isInteger(n) && n >= 0 && n <= maxAllowed ? n : 1;
      } else if (
        envName === "MSMONITOR_USE_DAEMON" &&
        !Object.hasOwn(nextAdditional, "msmonitor_use_daemon")
      ) {
        nextAdditional.msmonitor_use_daemon = parseBoolEnvFlag(rawVal, true);
      } else if (envName === "VLLM_ASCEND_BALANCE_SCHEDULING") {
        const sched = ensureSubDict(nextAdditional, "scheduler_config");
        if (!Object.hasOwn(sched, "enable_balance_scheduling")) {
          sched.enable_balance_scheduling = parseBoolEnvFlag(rawVal, true);
          migratedNestedKeys.push({ parent: "scheduler_config", child: "enable_balance_scheduling" });
        }
      } else if (
        envName === "VLLM_ASCEND_FUSION_OP_TRANSPOSE_KV_CACHE_BY_BLOCK" &&
        !Object.hasOwn(nextAdditional, "enable_transpose_kv_cache_by_block")
      ) {
        nextAdditional.enable_transpose_kv_cache_by_block = parseBoolEnvFlag(rawVal, true);
      } else if (
        envName === "VLLM_ASCEND_KVPOOL_RANGE_DEBUG" &&
        isV032OrLater(toVersion) &&
        !Object.hasOwn(nextAdditional, "kv_pool_range_debug")
      ) {
        nextAdditional.kv_pool_range_debug = parseBoolEnvFlag(rawVal, true);
      }
    }
  }

  // Migrate enable_mc2_hierarchy_comm -> mc2_comm_alg: "hierarchy" on v0.34.0 / main
  if (
    isV034OrMain(toVersion) &&
    Object.hasOwn(nextAdditional, "enable_mc2_hierarchy_comm") &&
    !isExplicitFalseLike(nextAdditional.enable_mc2_hierarchy_comm) &&
    nextAdditional.enable_mc2_hierarchy_comm &&
    !Object.hasOwn(nextAdditional, "mc2_comm_alg")
  ) {
    nextAdditional.mc2_comm_alg = "hierarchy";
  }

  // Keep command-local prefix assignments inline so word expansion on vllm serve args preserves POSIX §2.9.1 scope
  const keptServePrefixAssigns: string[] = [];
  for (const tok of servePrefixAssigns) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(tok.value);
    if (m?.[1] && shouldDropEnvKey(m[1])) continue;
    keptServePrefixAssigns.push(tok.raw);
  }

  const keptEnvWrapper: string[] = [];
  for (const tok of serveEnvWrapperTokens) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(tok.value);
    if (m?.[1] && shouldDropEnvKey(m[1])) continue;
    keptEnvWrapper.push(tok.raw);
  }
  if (keptEnvWrapper.length === 1 && keptEnvWrapper[0] === "env") {
    keptEnvWrapper.length = 0;
  }

  // Strip removed & unknown top-level keys
  const validTopLevel = UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET[toVersion];
  for (const k of Object.keys(nextAdditional)) {
    const knownRemoved = Object.hasOwn(ALL_KNOWN_REMOVED_TOP_LEVEL_KEYS, k)
      ? ALL_KNOWN_REMOVED_TOP_LEVEL_KEYS[k]
      : undefined;
    if (knownRemoved?.targets.includes(toVersion) || !validTopLevel.has(k)) {
      delete nextAdditional[k];
    }
  }

  // Reconstruct CLI tokens preserving existing flags, left-to-right shell expansion order, and original quoting
  const targetParsed = parseVllmServeCommand(parsed.rawText, { version: toVersion });
  const invalidTargetAdditionalFlags = new Set<string>();
  for (const d of targetParsed.parseDiagnostics) {
    if (d.severity !== "error" || !d.flag?.startsWith("additional_config")) continue;
    invalidTargetAdditionalFlags.add(d.flag);
    for (const sKey of legacySchedKeys) {
      const topPrefix = `additional_config.${sKey}`;
      if (d.flag === topPrefix || d.flag.startsWith(`${topPrefix}.`)) {
        invalidTargetAdditionalFlags.add(
          `additional_config.scheduler_config.${d.flag.slice("additional_config.".length)}`,
        );
      }
    }
  }

  // Clean unknown or type-invalid nested sub-config keys
  const isLegacyV030OrV032 = !isV034OrMain(toVersion);
  const nestedSchemaMap: Record<
    string,
    { validKeys: ReadonlySet<string>; childValidators?: Readonly<Record<string, ReadonlySet<string>>> }
  > = {
    ascend_compilation_config: { validKeys: VALID_ASCEND_COMPILATION_KEYS },
    ascend_fusion_config: { validKeys: VALID_ASCEND_FUSION_KEYS },
    ascend_warmup_config: { validKeys: VALID_ASCEND_WARMUP_KEYS },
    eplb_config: {
      validKeys: VALID_EPLB_KEYS_BY_TARGET[toVersion],
      childValidators: { stair_config: VALID_STAIR_KEYS },
    },
    rejection_sampler_config: { validKeys: VALID_REJECTION_SAMPLER_KEYS },
    rl_config: { validKeys: VALID_RL_KEYS },
    xlite_graph_config: { validKeys: VALID_XLITE_GRAPH_KEYS },
    finegrained_tp_config: { validKeys: VALID_FINEGRAINED_TP_KEYS_BY_TARGET[toVersion] },
    sparse_kv_offload_config: { validKeys: VALID_SPARSE_KV_OFFLOAD_KEYS_BY_TARGET[toVersion] },
    scheduler_config: {
      validKeys: VALID_SCHEDULER_KEYS_BY_TARGET[toVersion],
      childValidators: {
        short_request_first_config: VALID_SHORT_REQUEST_FIRST_KEYS,
        batch_job_sched_config: VALID_BATCH_JOB_SCHED_KEYS,
        dyntra_lb_config: VALID_DYNTRA_LB_KEYS,
        ...(isLegacyV030OrV032 ? { profiling_chunk_config: VALID_PROFILING_CHUNK_KEYS } : {}),
      },
    },
    ...(isLegacyV030OrV032 ? { dynamic_spec_config: { validKeys: VALID_DYNAMIC_SPEC_KEYS } } : {}),
    ...(toVersion === "v0.32.0rc"
      ? { b1_paged_verify_config: { validKeys: VALID_B1_PAGED_VERIFY_KEYS } }
      : {}),
    ...(isV034OrMain(toVersion)
      ? {
          quantized_all_reduce_config: { validKeys: VALID_QUANTIZED_ALL_REDUCE_KEYS },
          shared_engram: { validKeys: VALID_SHARED_ENGRAM_KEYS_BY_TARGET[toVersion] },
          ...(toVersion === "v0.34.0" ? { kv_trace: { validKeys: VALID_KV_TRACE_KEYS } } : {}),
          expert_offload_config: { validKeys: VALID_EXPERT_OFFLOAD_KEYS },
        }
      : {}),
  };
  for (const [subKey, schema] of Object.entries(nestedSchemaMap)) {
    const rawSub = nextAdditional[subKey];
    if (!isPlainObject(rawSub)) {
      if (invalidTargetAdditionalFlags.has(`additional_config.${subKey}`)) delete nextAdditional[subKey];
      continue;
    }
    const cleaned = cleanNestedObjectKeys(
      rawSub,
      schema.validKeys,
      schema.childValidators,
      `additional_config.${subKey}`,
      invalidTargetAdditionalFlags,
    );
    if (Object.keys(cleaned).length === 0) {
      delete nextAdditional[subKey];
    } else {
      nextAdditional[subKey] = cleaned;
    }
  }

  // Backfill enable_shared_expert_dp when v0.26.0rc default flip triggered
  if (itemIds.has("radar-shared-expert-dp-default-flip")) {
    nextAdditional.enable_shared_expert_dp = true;
  }

  // Rewrite compilation_config when --enforce-eager or cudagraph_mode="NONE" triggered
  const hasEagerBypass = itemIds.has("radar-legacy-eager-disables-aclgraph");
  const nextCompilation: Record<string, unknown> | null = parsed.compilationConfig
    ? cloneRecordWithUnsafeInts(parsed.compilationConfig)
    : hasEagerBypass
      ? {}
      : null;
  if (hasEagerBypass && nextCompilation) {
    nextCompilation.cudagraph_mode = "FULL_DECODE_ONLY";
  }

  for (const k of Object.keys(nextAdditional)) {
    if (!Object.hasOwn(nestedSchemaMap, k) && invalidTargetAdditionalFlags.has(`additional_config.${k}`)) {
      delete nextAdditional[k];
    }
  }

  const mkSynthToken = (v: string): RawShellToken => ({ value: v, raw: quoteShellArg(v) });
  const rewrittenArgs: RawShellToken[] = [];
  const preservedDottedStartIndices = new Set<number>();
  let emittedSynthAdditional = false;
  let sawCompilationFlag = false;
  const migratedTopKeys = new Set<string>(["enable_sleep_mode_extra_cleanup", ...legacySchedKeys]);

  const isValidTargetDottedPath = (segments: readonly string[]): boolean => {
    const top = segments[0];
    if (!top) return false;
    if (segments.some((s) => s === "__proto__" || s === "constructor" || s === "prototype")) return false;
    if (migratedTopKeys.has(top)) return false;
    const knownRemoved = Object.hasOwn(ALL_KNOWN_REMOVED_TOP_LEVEL_KEYS, top)
      ? ALL_KNOWN_REMOVED_TOP_LEVEL_KEYS[top]
      : undefined;
    if (knownRemoved?.targets.includes(toVersion) || !validTopLevel.has(top)) return false;
    const subSchema = Object.hasOwn(nestedSchemaMap, top) ? nestedSchemaMap[top] : undefined;
    if (subSchema) {
      if (segments.length >= 2) {
        const subKey = segments[1]!;
        if (!subSchema.validKeys.has(subKey)) return false;
        const grandValidator =
          subSchema.childValidators && Object.hasOwn(subSchema.childValidators, subKey)
            ? subSchema.childValidators[subKey]
            : undefined;
        if (segments.length >= 3) {
          if (!grandValidator || !grandValidator.has(segments[2]!) || segments.length > 3) return false;
        }
      }
      return true;
    }
    if (top === "dump_config" || top === "runtime_config") {
      return true;
    }
    return segments.length === 1;
  };

  const isPreservableDottedFlag = (segments: readonly string[]): boolean => {
    if (!isValidTargetDottedPath(segments)) return false;
    const fullSubject = `additional_config.${segments.join(".")}`;
    if (items.some((it) => it.subject === fullSubject || it.subject.startsWith(`${fullSubject}.`))) {
      return false;
    }
    for (const df of invalidTargetAdditionalFlags) {
      if (df === fullSubject || df.startsWith(`${fullSubject}.`) || fullSubject.startsWith(`${df}.`)) {
        return false;
      }
    }
    return true;
  };

  const deletePathFromAdditional = (obj: Record<string, unknown>, segments: readonly string[]): void => {
    if (segments.length === 0) return;
    if (segments.length === 1) {
      delete obj[segments[0]!];
      return;
    }
    const child = obj[segments[0]!];
    if (isPlainObject(child)) {
      deletePathFromAdditional(child, segments.slice(1));
      if (Object.keys(child).length === 0) delete obj[segments[0]!];
    }
  };

  const postPreservedMigratedTokens: RawShellToken[] = [];

  // Pre-scan dotted --additional-config.<path> flags so valid target flags stay in-place in serveArgs
  for (let i = 0; i < serveArgs.length; i += 1) {
    const entry = serveArgs[i]!;
    const tok = entry.value;
    const eqIdx = tok.indexOf("=");
    const rawFlag = tok.startsWith("-") && eqIdx > 0 ? tok.slice(0, eqIdx) : tok;
    const normFlag = rawFlag.startsWith("--")
      ? (() => {
          const body = rawFlag.slice(2);
          const dotIdx = body.indexOf(".");
          return dotIdx >= 0
            ? `--${body.slice(0, dotIdx).replace(/_/g, "-")}${body.slice(dotIdx)}`
            : `--${body.replace(/_/g, "-")}`;
        })()
      : rawFlag;
    if (!normFlag.startsWith("--additional-config.")) continue;
    const flagIdx = i;
    let dottedPath = normFlag.slice("--additional-config.".length);
    if (dottedPath.endsWith("+")) dottedPath = dottedPath.slice(0, -1);
    const segs = dottedPath.split(".");
    const valTok = eqIdx < 0 && i + 1 < serveArgs.length ? serveArgs[i + 1] : undefined;
    const rawValText = eqIdx >= 0 ? tok.slice(eqIdx + 1) : valTok?.value;
    if (eqIdx < 0 && valTok) i += 1;
    if (isPreservableDottedFlag(segs)) {
      preservedDottedStartIndices.add(flagIdx);
      if (segs.length === 1) {
        const parentKey = segs[0]!;
        let userExplicitObj: Record<string, unknown> | null = null;
        if (rawValText !== undefined) {
          try {
            const p = JSON.parse(rawValText.trim()) as unknown;
            if (isPlainObject(p)) userExplicitObj = p;
          } catch {
            // Non-JSON or dynamic shell expression
          }
        }
        const cleanedParent = nextAdditional[parentKey];
        if (isPlainObject(cleanedParent)) {
          for (const mp of migratedNestedKeys) {
            if (
              mp.parent === parentKey &&
              Object.hasOwn(cleanedParent, mp.child) &&
              !(userExplicitObj && Object.hasOwn(userExplicitObj, mp.child))
            ) {
              postPreservedMigratedTokens.push(
                mkSynthToken(`--additional-config.${mp.parent}.${mp.child}`),
                mkSynthToken(stringifyJsonWithUnsafeInts(cleanedParent[mp.child])),
              );
            }
          }
        }
      }
      deletePathFromAdditional(nextAdditional, segs);
    }
  }

  const synthAdditionalTokens: RawShellToken[] = [];
  if (Object.keys(nextAdditional).length > 0) {
    if (preservedDottedStartIndices.size === 0 && postPreservedMigratedTokens.length === 0) {
      synthAdditionalTokens.push(
        mkSynthToken("--additional-config"),
        mkSynthToken(stringifyJsonWithUnsafeInts(nextAdditional)),
      );
    } else {
      for (const [k, v] of Object.entries(nextAdditional)) {
        synthAdditionalTokens.push(
          mkSynthToken(`--additional-config.${k}`),
          mkSynthToken(stringifyJsonWithUnsafeInts(v)),
        );
      }
    }
  }
  const hasNextCompilation = nextCompilation !== null && Object.keys(nextCompilation).length > 0;

  for (let i = 0; i < serveArgs.length; i += 1) {
    const entry = serveArgs[i]!;
    const tok = entry.value;
    const eqIdx = tok.indexOf("=");
    const rawFlag = tok.startsWith("-") && eqIdx > 0 ? tok.slice(0, eqIdx) : tok;
    const normFlag = rawFlag.startsWith("--")
      ? (() => {
          const body = rawFlag.slice(2);
          const dotIdx = body.indexOf(".");
          return dotIdx >= 0
            ? `--${body.slice(0, dotIdx).replace(/_/g, "-")}${body.slice(dotIdx)}`
            : `--${body.replace(/_/g, "-")}`;
        })()
      : rawFlag;

    if (hasEagerBypass && normFlag === "--enforce-eager") {
      continue;
    }
    if (preservedDottedStartIndices.has(i)) {
      if (!emittedSynthAdditional && synthAdditionalTokens.length > 0) {
        rewrittenArgs.push(...synthAdditionalTokens);
        emittedSynthAdditional = true;
      }
      rewrittenArgs.push(entry);
      if (eqIdx < 0 && i + 1 < serveArgs.length) {
        rewrittenArgs.push(serveArgs[i + 1]!);
        i += 1;
      }
      continue;
    }
    if (normFlag === "--additional-config" || normFlag.startsWith("--additional-config.")) {
      if (eqIdx < 0 && i + 1 < serveArgs.length) i += 1;
      if (!emittedSynthAdditional && synthAdditionalTokens.length > 0) {
        rewrittenArgs.push(...synthAdditionalTokens);
        emittedSynthAdditional = true;
      }
      continue;
    }
    if (normFlag === "--compilation-config" || normFlag === "-cc") {
      const nextTok = eqIdx < 0 && i + 1 < serveArgs.length ? serveArgs[i + 1] : undefined;
      if (eqIdx < 0 && nextTok) i += 1;
      sawCompilationFlag = true;
      if (hasNextCompilation) {
        rewrittenArgs.push(
          mkSynthToken("--compilation-config"),
          mkSynthToken(stringifyJsonWithUnsafeInts(nextCompilation)),
        );
      } else if (!hasEagerBypass) {
        // Preserve unresolved shell variable argument (e.g. --compilation-config "$GRAPH") untouched
        rewrittenArgs.push(entry);
        if (eqIdx < 0 && nextTok) rewrittenArgs.push(nextTok);
      }
      continue;
    }
    rewrittenArgs.push(entry);
  }

  if (!sawCompilationFlag && hasNextCompilation) {
    rewrittenArgs.push(
      mkSynthToken("--compilation-config"),
      mkSynthToken(stringifyJsonWithUnsafeInts(nextCompilation)),
    );
  }
  if (!emittedSynthAdditional && synthAdditionalTokens.length > 0) {
    rewrittenArgs.push(...synthAdditionalTokens);
  }
  if (postPreservedMigratedTokens.length > 0) {
    rewrittenArgs.push(...postPreservedMigratedTokens);
  }

  const stripMigratedDockerWrapperEnv = (tokens: readonly RawShellToken[]): string[] => {
    const dockerIdx = tokens.findIndex(
      (t, idx) =>
        t.value === "docker" && (tokens[idx + 1]?.value === "run" || tokens[idx + 1]?.value === "exec"),
    );
    if (dockerIdx < 0) return tokens.map((t) => t.raw);

    const dockerValFlags = new Set([
      "--name",
      "--shm-size",
      "--memory",
      "-m",
      "--ipc",
      "-v",
      "--volume",
      "-p",
      "--publish",
      "--network",
      "--net",
      "--device",
      "--gpus",
      "-w",
      "--workdir",
      "-u",
      "--user",
      "--entrypoint",
      "--cpus",
      "--cpuset-cpus",
      "--ulimit",
      "--security-opt",
      "--cap-add",
      "--pid",
      "--uts",
      "-l",
      "--label",
      "--env-file",
      "--restart",
    ]);

    const extractEnvIdent = (spec: string): string | null => {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(spec);
      if (m?.[1]) return m[1];
      return /^[A-Za-z_][A-Za-z0-9_]*$/.test(spec) ? spec : null;
    };

    const out: string[] = tokens.slice(0, dockerIdx + 2).map((t) => t.raw);
    let i = dockerIdx + 2;
    let inDockerFlags = true;
    let imageSeen = false;
    let imageOutIdx = -1;
    let strippedInnerEnvAssign = false;
    while (i < tokens.length) {
      const cur = tokens[i]!;
      const v = cur.value;
      if (!imageSeen) {
        if (inDockerFlags) {
          if (v === "--") {
            out.push(cur.raw);
            inDockerFlags = false;
            i += 1;
            continue;
          }
          if ((v === "-e" || v === "--env") && i + 1 < tokens.length) {
            const spec = tokens[i + 1]!.value;
            const ident = extractEnvIdent(spec);
            if (ident && shouldDropEnvKey(ident)) {
              i += 2;
              continue;
            }
            out.push(cur.raw, tokens[i + 1]!.raw);
            i += 2;
            continue;
          }
          if (v.startsWith("--env=") || (v.startsWith("-e") && v.length > 2 && !v.startsWith("--"))) {
            const spec = v.startsWith("--env=") ? v.slice(6) : v[2] === "=" ? v.slice(3) : v.slice(2);
            const ident = extractEnvIdent(spec);
            if (ident && shouldDropEnvKey(ident)) {
              i += 1;
              continue;
            }
            out.push(cur.raw);
            i += 1;
            continue;
          }
          if (dockerValFlags.has(v) && i + 1 < tokens.length) {
            out.push(cur.raw, tokens[i + 1]!.raw);
            i += 2;
            continue;
          }
          if (v.startsWith("-")) {
            out.push(cur.raw);
            i += 1;
            continue;
          }
        }
        // First positional operand (or token immediately after `--`) is ALWAYS IMAGE / CONTAINER
        out.push(cur.raw);
        imageOutIdx = out.length - 1;
        imageSeen = true;
        inDockerFlags = false;
        i += 1;
        continue;
      }
      // After image/container: strip retired `KEY=VAL` inside an inner `env` wrapper if present
      const em = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(v);
      if (em?.[1] && shouldDropEnvKey(em[1])) {
        strippedInnerEnvAssign = true;
        i += 1;
        continue;
      }
      out.push(cur.raw);
      i += 1;
    }
    if (
      strippedInnerEnvAssign &&
      imageSeen &&
      out.length - 1 > imageOutIdx &&
      out[out.length - 1] === "env"
    ) {
      out.pop();
    }
    return out;
  };

  // Group --flag value pairs onto readable continuation lines when there are multiple flags
  const segments: string[] = [];
  const keptLaunchWrappers = stripMigratedDockerWrapperEnv(serveLaunchWrapperTokens);
  const headParts = [...keptServePrefixAssigns, ...keptLaunchWrappers, ...keptEnvWrapper, ...prefix];
  let idx = 0;
  if (rewrittenArgs[0] && !rewrittenArgs[0].value.startsWith("-")) {
    headParts.push(rewrittenArgs[0].raw);
    idx = 1;
  }
  segments.push(headParts.join(" "));
  while (idx < rewrittenArgs.length) {
    const curTok = rewrittenArgs[idx]!;
    const nextTok = rewrittenArgs[idx + 1];
    if (
      curTok.value.startsWith("-") &&
      !curTok.value.includes("=") &&
      nextTok !== undefined &&
      !nextTok.value.startsWith("-")
    ) {
      segments.push(`  ${curTok.raw} ${nextTok.raw}`);
      idx += 2;
    } else {
      segments.push(`  ${curTok.raw}`);
      idx += 1;
    }
  }

  const serveCmd = segments.length > 2 ? segments.join(" \\\n") : segments.map((s) => s.trim()).join(" ");
  const allOutStmts: ShellAstStatement[] = [
    ...preamblePieces,
    {
      leadingConj: preamblePieces.length === 0 ? "" : serveLeadingConj,
      terminator: serveTerminator,
      raw: serveCmd,
    },
    ...trailingStmts,
  ];
  let out = "";
  for (let sIdx = 0; sIdx < allOutStmts.length; sIdx += 1) {
    const curStmt = allOutStmts[sIdx]!;
    if (sIdx > 0) {
      const prevStmt = allOutStmts[sIdx - 1]!;
      if (curStmt.leadingConj === "&&") out += " && ";
      else if (curStmt.leadingConj === "||") out += " || ";
      else if (prevStmt.terminator === "&") out += " & ";
      else if (prevStmt.terminator === ";") out += "; ";
      else out += "\n";
    }
    out += curStmt.raw;
  }
  const finalStmt = allOutStmts[allOutStmts.length - 1];
  if (finalStmt?.terminator === "&") {
    out += " &";
  }
  return out;
}

const SEVERITY_ORDER: Readonly<Record<UpgradeImpactSeverity, number>> = {
  "breaking-error": 0,
  "silent-noop": 1,
  "behavior-changed": 2,
  "legacy-counterproductive": 3,
};

function finalizeRadarReport(
  topology: "single" | "pd",
  fromVersion: UpgradeFromVersion,
  toVersion: UpgradeTargetVersion,
  rawItems: readonly UpgradeRadarItem[],
  recommendedCommands?: {
    recommendedSingleCommand?: string;
    recommendedPdCommands?: UpgradeRadarPdRecommendedCommands;
  },
): UpgradeRadarReport {
  const items = [...rawItems].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const counts: UpgradeRadarCounts = {
    total: items.length,
    breakingError: items.filter((i) => i.severity === "breaking-error").length,
    silentNoop: items.filter((i) => i.severity === "silent-noop").length,
    behaviorChanged: items.filter((i) => i.severity === "behavior-changed").length,
    legacyCounterproductive: items.filter((i) => i.severity === "legacy-counterproductive").length,
  };
  const wikiSet = new Set<string>();
  for (const item of items) {
    for (const pid of item.wikiPageIds) wikiSet.add(pid);
  }
  return {
    topology,
    fromVersion,
    toVersion,
    fromCommit: UPGRADE_RADAR_COMMITS[fromVersion],
    toCommit: UPGRADE_RADAR_COMMITS[toVersion],
    items,
    counts,
    hasBreakingErrors: counts.breakingError > 0,
    relatedWikiIds: [...wikiSet],
    honestBoundaryNote: UPGRADE_RADAR_HONEST_BOUNDARY_NOTE,
    ...(recommendedCommands?.recommendedSingleCommand !== undefined
      ? { recommendedSingleCommand: recommendedCommands.recommendedSingleCommand }
      : {}),
    ...(recommendedCommands?.recommendedPdCommands !== undefined
      ? { recommendedPdCommands: recommendedCommands.recommendedPdCommands }
      : {}),
  };
}

export function analyzeSingleUpgradeRadar(
  commandOrParsed: string | ParsedVllmServeCommand,
  opts: {
    fromVersion: UpgradeFromVersion;
    toVersion: UpgradeTargetVersion;
    scope?: UpgradeRadarScope | undefined;
  },
): UpgradeRadarReport {
  const parsed =
    typeof commandOrParsed === "string" ? parseVllmServeCommand(commandOrParsed) : commandOrParsed;
  const items = evaluateParsedCommandItems(parsed, opts.scope ?? "single", opts.fromVersion, opts.toVersion);
  const recommendedSingleCommand =
    items.length > 0 ? buildRecommendedCommand(parsed, items, opts.toVersion) : undefined;
  return finalizeRadarReport(
    "single",
    opts.fromVersion,
    opts.toVersion,
    items,
    recommendedSingleCommand !== undefined ? { recommendedSingleCommand } : undefined,
  );
}

export function analyzePdUpgradeRadar(
  prefillCommandOrParsed: string | ParsedVllmServeCommand,
  decodeCommandOrParsed: string | ParsedVllmServeCommand,
  opts: {
    fromVersion: UpgradeFromVersion;
    toVersion: UpgradeTargetVersion;
  },
): UpgradeRadarReport {
  const prefillParsed =
    typeof prefillCommandOrParsed === "string"
      ? parseVllmServeCommand(prefillCommandOrParsed)
      : prefillCommandOrParsed;
  const decodeParsed =
    typeof decodeCommandOrParsed === "string"
      ? parseVllmServeCommand(decodeCommandOrParsed)
      : decodeCommandOrParsed;
  const prefillItems = evaluateParsedCommandItems(prefillParsed, "prefill", opts.fromVersion, opts.toVersion);
  const decodeItems = evaluateParsedCommandItems(decodeParsed, "decode", opts.fromVersion, opts.toVersion);
  const allItems = [...prefillItems, ...decodeItems];
  const recommendedPdCommands =
    allItems.length > 0
      ? {
          prefillCommand:
            buildRecommendedCommand(prefillParsed, prefillItems, opts.toVersion) ?? prefillParsed.rawText,
          decodeCommand:
            buildRecommendedCommand(decodeParsed, decodeItems, opts.toVersion) ?? decodeParsed.rawText,
        }
      : undefined;
  return finalizeRadarReport(
    "pd",
    opts.fromVersion,
    opts.toVersion,
    allItems,
    recommendedPdCommands !== undefined ? { recommendedPdCommands } : undefined,
  );
}
