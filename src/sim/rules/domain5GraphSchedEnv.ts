import {
  type CouplingCheckInput,
  type CouplingRule,
  DEFAULT_RULE_VERSION,
  type EvidenceLevel,
  isVersionSupported,
  type RuleJudgment,
  type RuleMatch,
  type RuleVersion,
  VERIFIED_COMMITS,
} from "./types";

export interface EnvVarClassification {
  name: string;
  version: RuleVersion;
  judgment: "known-read" | "retired" | "deprecated-fallback" | "unknown";
  ruleJudgment: RuleJudgment;
  evidenceLevel: EvidenceLevel;
  sources: readonly string[];
  reason: string;
  replacement?: string | undefined;
}

export interface KnownEnvSpec {
  versions: readonly RuleVersion[];
  sources: readonly string[];
  note: string;
}

export interface RetiredEnvSpec {
  versions: readonly RuleVersion[];
  sourcesByVersion: Partial<Record<RuleVersion, readonly string[]>>;
  replacement: string;
  note: string;
}

export interface DeprecatedFallbackEnvSpec {
  versions: readonly RuleVersion[];
  sourcesByVersion: Partial<Record<RuleVersion, readonly string[]>>;
  replacement: string;
  note: string;
}

export const KNOWN_READ_ENV_SPECS: Readonly<Record<string, KnownEnvSpec>> = {
  HCCL_SO_PATH: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L82`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/utils.py#L690`,
    ],
    note: "定义于 vllm_ascend/envs.py，在 utils.py 中读取。",
  },
  HCCL_BUFFSIZE: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:csrc/mc2/dispatch_ffn_combine/op_host/dispatch_ffn_combine_tiling.cpp#L28-L66`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/utils.py#L1334-L1339`,
    ],
    note: "在 MC2 C++ tiling 中读取，控制 MC2 通信域缓冲区大小。",
  },
  HCCL_OP_EXPANSION_MODE: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/device/device_op.py#L1317`],
    note: "在 device_op.py 与 patch_minimax_m2_config.py 中读写。",
  },
  HCCL_DETERMINISTIC: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/batch_invariant.py#L133`],
    note: "在 batch_invariant 确定性模式下会被设为 'strict'。",
  },
  HCCL_RDMA_TIMEOUT: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/kv_transfer/utils/utils.py#L113`,
    ],
    note: "由 KV 传输工具模块读取。",
  },
  HCCL_RDMA_RETRY_CNT: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/kv_transfer/utils/utils.py#L114`,
    ],
    note: "由 KV 传输工具模块读取。",
  },
  ASCEND_HOME_PATH: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L79`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/worker/worker.py#L330`,
    ],
    note: "定义于 envs.py，在 worker.py / hixl_compat.py 中读取。",
  },
  ASCEND_RT_VISIBLE_DEVICES: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/cpu_binding.py#L25`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/weight_transfer/npu_ipc_engine.py#L79`,
    ],
    note: "由 vllm 与 vllm-ascend 读取，用于设备可见性与 CPU 绑核。",
  },
  ASCEND_CUSTOM_OPP_PATH: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:csrc/aclnn_torch_adapter/op_api_common.h#L194`],
    note: "由 C++ 自定义算子加载器读取。",
  },
  ASCEND_OPP_PATH: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:csrc/aclnn_torch_adapter/op_api_common.h#L216`],
    note: "由 C++ op_api_common.h 读取。",
  },
  ASCEND_GLOBAL_RESOURCE_CONFIG: {
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/kv_transfer/utils/utils.py#L43`,
    ],
    note: "由 Mooncake / KV 传输工具模块读取。",
  },
  ASCEND_ENABLE_USE_FABRIC_MEM: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/mooncake_backend.py#L429`,
    ],
    note: "由 Mooncake 后端读取，用于开启 Fabric 内存。",
  },
  ASCEND_TRANSFER_TIMEOUT: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/kv_transfer/utils/utils.py#L110`,
    ],
    note: "在 Mooncake 与 SFA PD Worker 中读写。",
  },
  ASCEND_LOCAL_COMM_RES: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/utils.py#L798`],
    note: "在 vllm_ascend/utils.py 中写入。",
  },
  ASCEND_BUFFER_POOL: {
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/ec_transfer/ec_connector/mooncake/store_backend.py#L128-L129`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/distributed/ec_transfer/ec_connector/mooncake/store_backend.py#L128-L129`,
    ],
    note: "ec_transfer 的 store_backend.py 显式读取该变量。",
  },
  PYTORCH_NPU_ALLOC_CONF: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L2017-L2053`],
    note: "由 NPUPlatform._set_pytorch_npu_alloc_env() 读写（未开启 sleep mode 且无冲突选项时自动追加 expandable_segments:True）。",
  },
  VLLM_USE_MODELSCOPE: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm@${VERIFIED_COMMITS.vllmV034}:vllm/envs.py#L779-L781`],
    note: "由 vllm/envs.py 读取，改从 ModelScope 而非 Hugging Face Hub 拉取权重。",
  },
  VLLM_WORKER_MULTIPROC_METHOD: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm@${VERIFIED_COMMITS.vllmV034}:vllm/envs.py#L989-L991`],
    note: "由 vllm/envs.py 读取（'spawn' 或 'fork'），控制 MultiprocExecutor 启动方式。",
  },
  VLLM_HOST_IP: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm@${VERIFIED_COMMITS.vllmV034}:vllm/envs.py#L767`],
    note: "由 vllm/envs.py 读取，用于分布式主机 IP 绑定。",
  },
  VLLM_PORT: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm@${VERIFIED_COMMITS.vllmV034}:vllm/envs.py#L772`],
    note: "由 vllm/envs.py 读取（须为整数端口；Kubernetes 注入 tcp:// URI 会抛 ValueError）。",
  },
  VLLM_LOGGING_LEVEL: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm@${VERIFIED_COMMITS.vllmV034}:vllm/envs.py#L911`],
    note: "由 vllm/envs.py 读取，控制 vLLM 日志级别（如 DEBUG）。",
  },
  VLLM_ALLOW_LONG_MAX_MODEL_LEN: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm@${VERIFIED_COMMITS.vllmV034}:vllm/envs.py#L1177-L1178`],
    note: "由 vllm/envs.py 读取，允许 --max-model-len 超出 config.json 原生上限。",
  },
  VLLM_PP_LAYER_PARTITION: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm@${VERIFIED_COMMITS.vllmV034}:vllm/envs.py#L943`],
    note: "由 vllm/envs.py 读取，自定义各 PP 阶段分配的模型层数。",
  },
  VLLM_BATCH_INVARIANT: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm@${VERIFIED_COMMITS.vllmV034}:vllm/envs.py#L681`],
    note: "由 vllm/envs.py 与 vllm_ascend/batch_invariant.py 读取，开启批不变确定性推理。",
  },
  VLLM_USE_BREAKABLE_CUDAGRAPH: {
    versions: ["v0.34.0", "main"],
    sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1058-L1063`],
    note: "开启 BreakableACLGraph 时，AscendConfig 自动关闭 enable_npugraph_ex 以便在图预热阶段编译静态算子。",
  },
  VLLM_VERSION: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L89`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/utils.py#L803-L822`,
    ],
    note: "定义于 vllm_ascend/envs.py，由 vllm_version_is() 读取以覆写非标准源码构建版本号。",
  },
  TASK_QUEUE_ENABLE: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:Dockerfile#L66-L68`],
    note: "官方 vllm-ascend Dockerfile 默认设为 1，开启 torch_npu 异步下发队列。",
  },
  OMP_NUM_THREADS: {
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:Dockerfile#L66-L68`],
    note: "官方 vllm-ascend Dockerfile 默认设为 1，避免多 Worker 间 OpenMP 线程争抢。",
  },
};

export const RETIRED_ENV_SPECS: Readonly<Record<string, RetiredEnvSpec>> = {
  VLLM_ASCEND_ENABLE_NZ: {
    versions: ["v0.34.0", "main"],
    sourcesByVersion: {
      "v0.34.0": [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/user_guide/configuration/additional_config.md#L68`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L51-L95`,
      ],
      main: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:docs/source/user_guide/configuration/additional_config.md#L67`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/envs.py#L46-L95`,
      ],
    },
    replacement: `--additional-config '{"weight_nz_mode": 0}'（0=关闭, 1=仅量化权重[默认], 2=量化+浮点）`,
    note: "VLLM_ASCEND_ENABLE_NZ 在两个现役版本中均已移除（源码 0 处读取），继续导出会静默无效；请迁移到 additional_config.weight_nz_mode。",
  },
  VLLM_ASCEND_ENABLE_MLAPO: {
    versions: ["v0.34.0", "main"],
    sourcesByVersion: {
      "v0.34.0": [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/user_guide/configuration/additional_config.md#L66`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L51-L95`,
      ],
      main: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:docs/source/user_guide/configuration/additional_config.md#L65`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/envs.py#L46-L95`,
      ],
    },
    replacement: `--additional-config '{"enable_mlapo": true}'`,
    note: "VLLM_ASCEND_ENABLE_MLAPO 在两个现役版本中均已移除（源码 0 处读取），继续导出会静默无效；请迁移到 additional_config.enable_mlapo。",
  },
  VLLM_ASCEND_ENABLE_FUSED_MC2: {
    versions: ["v0.34.0", "main"],
    sourcesByVersion: {
      "v0.34.0": [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/user_guide/configuration/additional_config.md#L70`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L51-L95`,
      ],
      main: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:docs/source/user_guide/configuration/additional_config.md#L69`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/envs.py#L46-L95`,
      ],
    },
    replacement: `--additional-config '{"enable_fused_mc2": 1}' (0=关闭, 1=dispatch_ffn_combine, 2=MegaMoe, 3=MegaMoe+共享专家融合，v0.34.0 / main 均支持)`,
    note: "VLLM_ASCEND_ENABLE_FUSED_MC2 在两个现役版本中均已移除（源码 0 处读取），继续导出会静默无效；请迁移到 additional_config.enable_fused_mc2。",
  },
  MSMONITOR_USE_DAEMON: {
    versions: ["v0.34.0", "main"],
    sourcesByVersion: {
      "v0.34.0": [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/user_guide/configuration/additional_config.md#L65`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L51-L95`,
      ],
      main: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:docs/source/user_guide/configuration/additional_config.md#L64`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/envs.py#L46-L95`,
      ],
    },
    replacement: `--additional-config '{"msmonitor_use_daemon": true}'`,
    note: "MSMONITOR_USE_DAEMON 在两个现役版本中均已移除（源码 0 处读取），继续导出会静默无效；请迁移到 additional_config.msmonitor_use_daemon。",
  },
  VLLM_ASCEND_FUSION_OP_TRANSPOSE_KV_CACHE_BY_BLOCK: {
    versions: ["v0.34.0", "main"],
    sourcesByVersion: {
      "v0.34.0": [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/user_guide/configuration/additional_config.md#L71`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L51-L95`,
      ],
      main: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:docs/source/user_guide/configuration/additional_config.md#L70`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/envs.py#L46-L95`,
      ],
    },
    replacement: `--additional-config '{"enable_transpose_kv_cache_by_block": true}'`,
    note: "VLLM_ASCEND_FUSION_OP_TRANSPOSE_KV_CACHE_BY_BLOCK 在两个现役版本中均已移除（源码 0 处读取）；请迁移到 additional_config.enable_transpose_kv_cache_by_block。",
  },
  VLLM_ASCEND_KVPOOL_RANGE_DEBUG: {
    versions: ["v0.34.0", "main"],
    sourcesByVersion: {
      "v0.34.0": [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L51-L93`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L682`,
      ],
      main: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:docs/source/user_guide/configuration/additional_config.md#L60`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L696`,
      ],
    },
    replacement: `--additional-config '{"kv_pool_range_debug": true}'`,
    note: "VLLM_ASCEND_KVPOOL_RANGE_DEBUG 已在 v0.34.0 / main 移除（源码 0 处读取），继续导出将静默失效；请迁移到 additional_config.kv_pool_range_debug。",
  },
  VLLM_ASCEND_ROPE_UB_SIZE_KB: {
    versions: ["v0.34.0", "main"],
    sourcesByVersion: {
      "v0.34.0": [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L51-L93`],
      main: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/envs.py#L51-L93`],
    },
    replacement: "从启动脚本中删除 export VLLM_ASCEND_ROPE_UB_SIZE_KB（已下线，0 处读取）",
    note: "VLLM_ASCEND_ROPE_UB_SIZE_KB 已在 v0.34.0 / main 从 vllm_ascend/envs.py 移除（0 处读取），继续导出静默无效。",
  },
  DYNAMIC_EPLB: {
    versions: ["v0.34.0", "main"],
    sourcesByVersion: {
      "v0.34.0": [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L51-L93`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L291-L309`,
      ],
      main: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/envs.py#L51-L93`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L290-L308`,
      ],
    },
    replacement: `--enable-eplb --additional-config '{"eplb_config":{"mode":"dynamic"}}'`,
    note: "DYNAMIC_EPLB 环境变量已随 EPLB V2 在 v0.34.0 / main 移除（0 处读取）；请改用上游 --enable-eplb 与 eplb_config.mode。",
  },
};

export const DEPRECATED_FALLBACK_ENV_SPECS: Readonly<Record<string, DeprecatedFallbackEnvSpec>> = {
  VLLM_ASCEND_ENABLE_FLASHCOMM1: {
    versions: ["v0.34.0", "main"],
    sourcesByVersion: {
      "v0.34.0": [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L849-L851`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/patch/worker/patch_qwen3_5.py#L56-L67`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/user_guide/configuration/additional_config.md#L72`,
      ],
      main: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L866-L869`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/patch/worker/patch_qwen3_5.py#L61-L67`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:docs/source/user_guide/configuration/additional_config.md#L71`,
      ],
    },
    replacement: `--additional-config '{"enable_flashcomm1": true}'`,
    note: "VLLM_ASCEND_ENABLE_FLASHCOMM1 已从 vllm_ascend/envs.py 移除，但在 ascend_config.py 与 patch_qwen3_5.py 中仍保留 os.getenv 兼容兜底；建议迁移至 additional_config.enable_flashcomm1。",
  },
  VLLM_ASCEND_ENABLE_FUSED_MC2: {
    versions: ["rfork"],
    sourcesByVersion: {
      rfork: [
        `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/envs.py#L96`,
        `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L179-L185`,
      ],
    },
    replacement: `--additional-config '{"enable_fused_mc2": 1}'`,
    note: "rfork 下 VLLM_ASCEND_ENABLE_FUSED_MC2 由 vllm_ascend/envs.py 与 AscendConfig._get_config_value 读取作为兼容兜底，建议迁移至 additional_config.enable_fused_mc2。",
  },
};

export const DOCS_ONLY_UNKNOWN_HCCL_VARS: readonly string[] = [
  "HCCL_BUFFSIZE_EP",
  "HCCL_ALGO",
  "HCCL_BUFFERSIZE",
  "HCCL_CONNECT_TIMEOUT",
  "HCCL_DFS_CONFIG",
  "HCCL_EXEC_TIMEOUT",
  "HCCL_HOST_SOCKET_PORT_RANGE",
  "HCCL_IF_IP",
  "HCCL_INTRA_PCIE_ENABLE",
  "HCCL_INTRA_ROCE_ENABLE",
  "HCCL_NPU_SOCKET_PORT_RANGE",
  "HCCL_RDMA_SL",
  "HCCL_RDMA_TC",
  "HCCL_SOCKET_IFNAME",
  "HCCL_TRANSFER_TIMEOUT",
];

export const DOCS_ONLY_UNKNOWN_ASCEND_VARS: readonly string[] = [
  "ASCEND_CONNECT_TIMEOUT",
  "ASCEND_DIRECT",
  "ASCEND_DP_ALLREDUCE_ON_NPU",
  "ASCEND_ENABLE_CONTEXT_PARALLEL",
  "ASCEND_ENABLE_DBO",
  "ASCEND_ENABLE_DENSE_OPTIMIZE",
  "ASCEND_ENABLE_FLASHCOMM",
  "ASCEND_ENABLE_FUSED_MC2",
  "ASCEND_ENABLE_MATMUL_ALLREDUCE",
  "ASCEND_ENABLE_MLAPO",
  "ASCEND_ENABLE_MLP_OPTIMIZE",
  "ASCEND_ENABLE_MOE_ALL2ALL_SEQ",
  "ASCEND_ENABLE_NZ",
  "ASCEND_ENABLE_PREFETCH_MLP",
  "ASCEND_ENABLE_QSA_E3V",
  "ASCEND_ENABLE_QSA_LIGHTNING_INDEXER",
  "ASCEND_ENABLE_TOPK_TOPP_OPTIMIZATION",
  "ASCEND_EXTERNAL_DP_LB_ENABLED",
  "ASCEND_FORCE_QSA_REFERENCE",
  "ASCEND_FUSION_OP_TRANSPOSE_KV_CACHE_BY_BLOCK",
  "ASCEND_LLMDD_RPC_PORT",
  "ASCEND_LOCAL_COMM_RES_PATH",
  "ASCEND_MLA_PA",
  "ASCEND_MLA_PARALLEL",
  "ASCEND_MODEL_EXECUTE_TIME_OBSERVE",
  "ASCEND_PATH",
  "ASCEND_PROCESS_LOG_PATH",
  "ASCEND_PROFILER_OUTPUT",
  "ASCEND_TOOLKIT_HOME",
  "ASCEND_TOTAL_MEMORY_GB",
  "ASCEND_VISIBLE_DEVICES",
];

/**
 * Classifies `HCCL_*` and `ASCEND_*` environment variables (P1-4 #2).
 * Any variable with zero in-repo Python/C++ reads (e.g. `HCCL_BUFFSIZE_EP`) MUST
 * evaluate to `ruleJudgment: "unknown"` and `evidenceLevel: "I"`, NEVER `"error"`.
 */
export function classifyEnvVar(
  name: string,
  version: RuleVersion = DEFAULT_RULE_VERSION,
): EnvVarClassification {
  if (Object.hasOwn(KNOWN_READ_ENV_SPECS, name)) {
    const spec = KNOWN_READ_ENV_SPECS[name];
    if (spec?.versions.includes(version)) {
      return {
        name,
        version,
        judgment: "known-read",
        ruleJudgment: "warn",
        evidenceLevel: "C",
        sources: spec.sources,
        reason: spec.note,
      };
    }
  }

  if (Object.hasOwn(RETIRED_ENV_SPECS, name)) {
    const spec = RETIRED_ENV_SPECS[name];
    if (spec?.versions.includes(version)) {
      const sources = spec.sourcesByVersion[version] ?? [];
      return {
        name,
        version,
        judgment: "retired",
        ruleJudgment: "warn",
        evidenceLevel: "C",
        sources,
        reason: spec.note,
        replacement: spec.replacement,
      };
    }
  }

  if (Object.hasOwn(DEPRECATED_FALLBACK_ENV_SPECS, name)) {
    const spec = DEPRECATED_FALLBACK_ENV_SPECS[name];
    if (spec?.versions.includes(version)) {
      const sources = spec.sourcesByVersion[version] ?? [];
      return {
        name,
        version,
        judgment: "deprecated-fallback",
        ruleJudgment: "warn",
        evidenceLevel: "C",
        sources,
        reason: spec.note,
        replacement: spec.replacement,
      };
    }
  }

  if (name === "HCCL_BUFFSIZE_EP") {
    const sources =
      version === "rfork"
        ? [
            `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/envs.py#L1-L120`,
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/tutorials/models/Qwen3.8-2.4T-A95B.md#L169-L392`,
          ]
        : [
            `vllm-ascend@${version === "main" ? VERIFIED_COMMITS.vllmAscendMain : VERIFIED_COMMITS.vllmAscendV034}:docs/source/tutorials/models/Qwen3.8-2.4T-A95B.md#L169-L392`,
          ];
    return {
      name,
      version,
      judgment: "unknown",
      ruleJudgment: "unknown",
      evidenceLevel: "I",
      sources,
      reason:
        "HCCL_BUFFSIZE_EP 在 vllm 与 vllm-ascend Python/C++ 源码中 0 处读取，仅见于教程文档；无锁定 CANN 文档前无法证实或证伪 CANN/HCCL 消费，故标为 unknown。",
    };
  }

  const unknownSource =
    version === "rfork"
      ? `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/envs.py#L1-L120`
      : `vllm-ascend@${version === "main" ? VERIFIED_COMMITS.vllmAscendMain : VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L51-L95`;
  return {
    name,
    version,
    judgment: "unknown",
    ruleJudgment: "unknown",
    evidenceLevel: "I",
    sources: [unknownSource],
    reason: `${name} 在 ${version} 锁定的 vllm / vllm-ascend Python/C++ 源码中无已证实读取点；无法排除 CANN / 底层运行时消费，必须归类为 unknown。`,
  };
}

function ascendSourcesForVersion(sources: readonly string[], version: RuleVersion): string[] {
  const commit = version === "main" ? VERIFIED_COMMITS.vllmAscendMain : VERIFIED_COMMITS.vllmAscendV034;
  return sources.filter((source) => source.startsWith(`vllm-ascend@${commit}:`));
}

export const domain5Rules: readonly CouplingRule[] = [
  {
    id: "d5-fused-mc2-clears-overlap-shared-expert",
    domain: "graph-sched-env",
    title: "enable_fused_mc2=1 时静默关闭 multistream_overlap_shared_expert",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L925-L929`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L943-L947`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L194-L199`,
    ],
    description:
      "当 enable_fused_mc2 == 1（或 rfork 下 VLLM_ASCEND_ENABLE_FUSED_MC2=1）且 multistream_overlap_shared_expert=True 时，AscendConfig 打印告警并将 multistream_overlap_shared_expert 静默改写为 False。",
    rationale: "Fused MC2 融合通信与多流共享专家掩盖不能同时开启。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const fusedMc2ClearsOverlap =
        version === "rfork" ? input.enableFusedMc2 === 1 : (input.enableFusedMc2 ?? 0) > 0;
      if (!fusedMc2ClearsOverlap || input.multistreamOverlapSharedExpert !== true) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message:
          "enable_fused_mc2=1 与 multistream_overlap_shared_expert=True 冲突，AscendConfig 已将 multistream_overlap_shared_expert 静默改写为 False。",
        effectiveMutation: { multistreamOverlapSharedExpert: false },
      };
    },
  },
  {
    id: "d5-fa3-full-decode-only-error",
    domain: "graph-sched-env",
    title: "FA3 拒绝 FULL_DECODE_ONLY（要求 PIECEWISE）",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/attention/fa3_v1.py#L51-L65`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L2271-L2296`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/user_guide/feature_guide/flash_attention.md#L43-L142`,
    ],
    description:
      "AscendFAImpl (FA3) 在 cudagraph_mode == FULL_DECODE_ONLY 时直接抛 ValueError，文档与源码均要求 PIECEWISE 编译模式。",
    rationale: "flash_attn_with_kvcache 的 tiling 位于 Host 侧，不支持完整 ACLGraph 捕获。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const fa3Active =
        input.attentionBackend === "FA3" || Boolean(input.rlEnabled && input.rlTrainingConsistency);
      if (!fa3Active || input.cudagraphMode !== "FULL_DECODE_ONLY") return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message:
          "ValueError: AscendFAImpl (FA3) 不支持 FULL_DECODE_ONLY 模式下的 ACLGraph 捕获，请改用 PIECEWISE。",
        remediation: "将 compilation_config.cudagraph_mode 设为 'PIECEWISE'。",
      };
    },
  },
  {
    id: "d5-950-custom-ops-disabled-v030",
    domain: "graph-sched-env",
    title: "Ascend 950 静默关闭 vllm_ascend_C 自定义算子（rfork）",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["rfork"],
    sources: [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/utils.py#L418-L420`],
    description: "rfork 在 Ascend 950 上关闭 vllm_ascend_C 自定义算子。",
    rationale: "950 上的自定义算子编译/执行在当时被临时关闭（#7157）。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.hardwareFamily !== "A5") return null;
      const sources = this.sources;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources,
        message: "rfork 下 Ascend 950 (A5) 通过 AscendDeviceType.A5 判断直接禁用 vllm_ascend_C 自定义算子。",
        effectiveMutation: { runtimeCustomOpsEnabled: false },
      };
    },
  },
  {
    id: "d5-950-custom-ops-enabled-main",
    domain: "graph-sched-env",
    title: "Ascend 950 已启用 vllm_ascend_C 自定义算子",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/device/hardware_profile.py#L562`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/utils.py#L636-L640`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/device/hardware_profile.py#L563`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/utils.py#L638-L645`,
    ],
    description:
      "v0.34.0 与 main 为 AscendDeviceType.A5 补回 RUNTIME_CUSTOM_OPS，移除了 950 禁自定义算子绕过（除非设置 VLLM_BATCH_INVARIANT）。",
    rationale: "A5 的硬件能力表已包含 RUNTIME_CUSTOM_OPS。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.hardwareFamily !== "A5") return null;
      const enabled = !input.vllmBatchInvariant;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: ascendSourcesForVersion(this.sources, version),
        message: enabled
          ? "Ascend 950 (A5) 已包含 RUNTIME_CUSTOM_OPS，vllm_ascend_C 自定义算子默认启用。"
          : "已设置 VLLM_BATCH_INVARIANT，Ascend 950 上仍会关闭 vllm_ascend_C 自定义算子。",
        effectiveMutation: { runtimeCustomOpsEnabled: enabled },
      };
    },
  },
  {
    id: "d5-static-kernel-defaults-super-kernel",
    domain: "graph-sched-env",
    title: "开启 enable_static_kernel=True 且省略 enable_super_kernel 时会静默默认开启后者",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L139-L151`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L138-L150`,
    ],
    description:
      "在 ascend_compilation_config 中启用 enable_static_kernel 且未显式传入 enable_super_kernel（且未被 310P 或 CUDAGraphMode.NONE 清零）时，_default_super_kernel_to_static_kernel 静默将 enable_super_kernel 置为 True（PIECEWISE 与 FULL_AND_PIECEWISE 在 v0.34.0+ 同样保留该开关）。",
    rationale: "未显式指定时将 static_kernel 与 super_kernel 联动开启。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.enableStaticKernel !== true || input.enableSuperKernel !== undefined) return null;
      if (input.hardwareFamily === "310P") return null;
      const mode = input.cudagraphMode;
      if (mode === "NONE" || input.enforceEager === true) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message:
          "开启 enable_static_kernel=True 且未显式指定 enable_super_kernel 时，静默默认 enable_super_kernel=True。",
        effectiveMutation: { enableSuperKernel: true },
      };
    },
  },
  {
    id: "d5-310p-npugraph-ex-downgrade",
    domain: "graph-sched-env",
    title: "Ascend 310P 静默关闭 npugraph_ex、static_kernel 与 super_kernel",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L153-L167`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L152-L166`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L631-L640`,
    ],
    description:
      "缺少 HardwareCapability.NPUGRAPH_EX / is_310p() 的设备（Ascend 310P）会打印告警并静默将 enable_npugraph_ex、enable_static_kernel（v0.34.0/main 还包括 enable_super_kernel）置为 False。",
    rationale: "310P 不具备 NPUGRAPH_EX 能力，相关图编译开关会自动降级关闭。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.hardwareFamily !== "310P") return null;
      if (version === "rfork") {
        if (!input.enableNpugraphEx && !input.enableStaticKernel) return null;
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: this.judgment,
          evidenceLevel: this.evidenceLevel,
          sources: [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L631-L640`],
          message: "Ascend 310P（rfork）静默将 enable_npugraph_ex 与 enable_static_kernel 重置为 False。",
          effectiveMutation: {
            enableNpugraphEx: false,
            enableStaticKernel: false,
          },
        };
      }
      if (!input.enableNpugraphEx && !input.enableStaticKernel && !input.enableSuperKernel) return null;
      const versionSource =
        version === "main"
          ? [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L152-L166`]
          : [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L153-L167`];
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: versionSource,
        message:
          "Ascend 310P 缺少 NPUGRAPH_EX 能力，静默将 enable_npugraph_ex、enable_static_kernel 与 enable_super_kernel 重置为 False。",
        effectiveMutation: {
          enableNpugraphEx: false,
          enableStaticKernel: false,
          enableSuperKernel: false,
        },
      };
    },
  },
  {
    id: "d5-solo-super-or-static-kernel-error",
    domain: "graph-sched-env",
    title: "未开启 enable_static_kernel=True 时单独开启 enable_super_kernel 会抛 AssertionError",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L168-L170`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/patch/worker/patch_v2_static_kernel.py#L30-L49`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L167-L169`,
    ],
    description:
      "在 A2/A3/950 上，未开启 enable_static_kernel=True 时启用 enable_super_kernel 会直接抛 AssertionError（而 enable_static_kernel=True 配合 enable_npugraph_ex=False 在 v0.34.0+ 是受支持的独立图预热静态算子编译路径）。",
    rationale:
      "super_kernel 融合依赖 static_kernel 静态编译产物；static_kernel 本身可脱离 npugraph_ex 在图预热期独立编译。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.hardwareFamily === "310P") return null;
      const staticKernel = input.enableStaticKernel ?? false;
      const superKernel = input.enableSuperKernel !== undefined ? input.enableSuperKernel : staticKernel;
      if (!superKernel || staticKernel) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: "AssertionError: 启用 super_kernel 必须先开启 static_kernel。",
        remediation: '同时开启 "enable_static_kernel": true，或关闭 "enable_super_kernel": false。',
      };
    },
  },
  {
    id: "d5-graph-mode-resets-npugraph-ex",
    domain: "graph-sched-env",
    title: "CUDAGraphMode.NONE 重置全部图编译开关；BreakableACLGraph 仅静默关闭 enable_npugraph_ex",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1708-L1752`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1058-L1063`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L1779-L1823`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/platform.py#L550-L586`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/compilation.py#L153-L167`,
    ],
    description:
      "v0.34.0 与 main 中，PIECEWISE 与 FULL_AND_PIECEWISE 保留 ascend_compilation_config 各开关；仅 CUDAGraphMode.NONE（Eager）将 enable_npugraph_ex / enable_static_kernel / enable_super_kernel 全部重置为 False，而开启 BreakableACLGraph 时仅将 enable_npugraph_ex 静默关闭为 False。",
    rationale: "v0.34.0+ 支持分段图（PIECEWISE）下的 npugraph_ex 与静态算子预热编译。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.hardwareFamily === "310P") return null;
      const mode = input.cudagraphMode;
      if (version === "rfork") {
        if (mode !== "NONE" && mode !== "PIECEWISE" && mode !== "FULL_AND_PIECEWISE") return null;
        if (!input.enableNpugraphEx && !input.enableStaticKernel) return null;
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: this.judgment,
          evidenceLevel: this.evidenceLevel,
          sources: [
            `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/platform.py#L550-L586`,
            `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/compilation.py#L153-L167`,
          ],
          message: `cudagraph_mode=${mode}（rfork）会静默将 enable_npugraph_ex 与 enable_static_kernel 重置为 False。`,
          effectiveMutation: {
            enableNpugraphEx: false,
            enableStaticKernel: false,
          },
        };
      }
      const isNoneMode = mode === "NONE" || input.enforceEager === true;
      if (isNoneMode) {
        const anyEnabled = Boolean(
          input.enableNpugraphEx || input.enableStaticKernel || input.enableSuperKernel,
        );
        if (!anyEnabled) return null;
        const versionSources =
          version === "main"
            ? [
                `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L1779-L1823`,
                `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/compilation.py#L153-L167`,
              ]
            : [
                `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1708-L1752`,
                `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/compilation.py#L153-L167`,
              ];
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: this.judgment,
          evidenceLevel: this.evidenceLevel,
          sources: versionSources,
          message:
            "cudagraph_mode=NONE（或 --enforce-eager）会静默将 enable_npugraph_ex、enable_static_kernel 与 enable_super_kernel 全部重置为 False（v0.34.0+ 下 PIECEWISE / FULL_AND_PIECEWISE / FULL / FULL_DECODE_ONLY 均会保留）。",
          effectiveMutation: {
            enableNpugraphEx: false,
            enableStaticKernel: false,
            enableSuperKernel: false,
          },
        };
      }
      if (input.breakableCudagraph === true && input.enableNpugraphEx !== false) {
        const breakableSource =
          version === "main"
            ? [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L1076-L1081`]
            : [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1058-L1063`];
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: this.judgment,
          evidenceLevel: this.evidenceLevel,
          sources: breakableSource,
          message:
            "已启用 BreakableACLGraph（use_breakable_cudagraph / VLLM_USE_BREAKABLE_CUDAGRAPH）：AscendConfig 静默将 enable_npugraph_ex 置为 False（保留 enable_static_kernel / enable_super_kernel 用于图预热期编译）。",
          effectiveMutation: {
            enableNpugraphEx: false,
          },
        };
      }
      return null;
    },
  },
  {
    id: "d5-short-request-first-scheduler-mutex",
    domain: "graph-sched-env",
    title:
      "short_request_first_config 与 batch_job_sched、D 节点（kv_consumer）及 rfork profiling_chunk 互斥",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1403-L1420`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L1474-L1491`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/platform.py#L648-L670`,
    ],
    description:
      "在调度器覆写前，short_request_first_config 若与 batch_job_sched_config 同开、运行在 PD D 节点（kv_role='kv_consumer'），或在 rfork 中与 profiling_chunk_config 同开，启动即抛 ValueError。",
    rationale: "ShortRequestFirst 明确拒绝不兼容的批任务调度器、Decode 消费节点及 rfork 分块采样调度器。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.shortRequestFirstEnabled) return null;
      const conflicts: string[] = [];
      if (input.batchJobSchedEnabled) conflicts.push("batch_job_sched_config");
      if (version === "rfork" && input.profilingChunkEnabled) conflicts.push("profiling_chunk_config");
      if (input.kvRole === "kv_consumer") conflicts.push("kv_role='kv_consumer'");
      if (version !== "rfork" && input.schedulingPolicy !== undefined && input.schedulingPolicy !== "fcfs") {
        conflicts.push(`scheduling_policy='${input.schedulingPolicy}'（要求 'fcfs'）`);
      }
      if (conflicts.length === 0) return null;
      const sources =
        version === "main"
          ? [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L1474-L1491`]
          : version === "rfork"
            ? [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/platform.py#L648-L670`]
            : [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1403-L1420`];
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources,
        message: `ValueError: ShortRequestFirst 调度不能与 ${conflicts.join(" / ")} 同时启用。`,
        remediation: `关闭 short_request_first_config，或移除冲突项：${conflicts.join(" / ")}。`,
      };
    },
  },
  {
    id: "d5-scheduler-override-chain-v030",
    domain: "graph-sched-env",
    title: "调度器覆写链：profiling_chunk 与 batch_job_sched 静默覆盖前置调度器（rfork）",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["rfork"],
    sources: [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/platform.py#L671-L719`],
    description:
      "rfork 的 _setup_worker_and_scheduler 顺序覆写 scheduler_cls：profiling_chunk_config 覆盖 recompute_scheduler / short_request_first，batch_job_sched_config 作为最后写入者覆盖前者（未触发互斥 ValueError 时）。",
    rationale: "对 vllm_config.scheduler_config.scheduler_cls 按顺序无条件赋值，后者生效。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const srfBlockedByValueError =
        Boolean(input.shortRequestFirstEnabled) &&
        (Boolean(input.batchJobSchedEnabled) ||
          input.kvRole === "kv_consumer" ||
          (version === "rfork" && Boolean(input.profilingChunkEnabled)));
      const active: string[] = [];
      if (input.shortRequestFirstEnabled && !srfBlockedByValueError) active.push("short_request_first");
      if (input.recomputeSchedulerEnable && input.kvRole === "kv_consumer")
        active.push("recompute_scheduler");
      if (input.profilingChunkEnabled) active.push("profiling_chunk_config");
      if (input.batchJobSchedEnabled) active.push("batch_job_sched_config");
      if (active.length <= 1) return null;
      if (!input.profilingChunkEnabled && !input.batchJobSchedEnabled) return null;
      const winner = input.batchJobSchedEnabled ? "BatchJobAwareScheduler" : "ProfilingChunkScheduler";
      const sources = this.sources;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources,
        message: `同时启用了多个调度器（${active.join(" -> ")}）；按最后写入生效原则，scheduler_cls 被静默覆写为 ${winner}。`,
        effectiveMutation: { effectiveSchedulerCls: winner },
      };
    },
  },
  {
    id: "d5-scheduler-override-chain-main",
    domain: "graph-sched-env",
    title: "调度器覆写链：batch_job_sched 静默覆盖前置调度器",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1778-L1793`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L1849-L1864`,
    ],
    description:
      "v0.34.0 与 main 中，batch_job_sched_config 仍会作为最后写入者无条件覆盖 recompute_scheduler / dyntra_lb（与 short_request_first 同开则抛 ValueError）。",
    rationale: "_setup_worker_and_scheduler 按顺序直接覆写 scheduler_cls。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.batchJobSchedEnabled) return null;
      const earlier: string[] = [];
      if (input.recomputeSchedulerEnable && input.kvRole === "kv_consumer") {
        earlier.push("recompute_scheduler");
      }
      if (input.dyntraLbEnabled && !input.recomputeSchedulerEnable) earlier.push("dyntra_lb");
      if (earlier.length === 0) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: ascendSourcesForVersion(this.sources, version),
        message: `batch_job_sched_config 静默覆盖了 ${earlier.join("、")}，最终生效 BatchJobAwareScheduler。`,
        effectiveMutation: { effectiveSchedulerCls: "BatchJobAwareScheduler" },
      };
    },
  },
  {
    id: "d5-rl-config-disables-nz-and-expandable-segments",
    domain: "graph-sched-env",
    title: "RLConfig 强制 weight_nz_mode=0 并受 Step 10 expandable_segments 回写影响",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L355-L373`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L842-L843`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L2022-L2053`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L354-L372`,
    ],
    description:
      "当 rl_config.enabled=True 时，Step 5 的 RLConfig.apply() 会强制 weight_nz_mode=0、剥离 PYTORCH_NPU_ALLOC_CONF 中的 expandable_segments:* 并设置 VLLM_SERVER_DEV_MODE=1；但若未开启 enable_sleep_mode，Step 10 的 _set_pytorch_npu_alloc_env() 在无 max_split_size_mb 或 garbage_collection_threshold 时会重新追加 expandable_segments:True。",
    rationale: "RL 权重切换 / sleep mode 需要 ND 权重排布并禁用可扩展 NPU 内存段。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.rlEnabled) return null;
      const allocConf = input.pytorchNpuAllocConf ?? input.envVars?.PYTORCH_NPU_ALLOC_CONF ?? "";
      const hasExpandable = allocConf.includes("expandable_segments:");
      const nzNeedsForce = input.weightNzMode !== 0;
      if (!nzNeedsForce && !hasExpandable) return null;
      const nzChanged = input.weightNzMode !== undefined && input.weightNzMode !== 0;
      const strippedAlloc = allocConf
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !s.startsWith("expandable_segments:"))
        .join(",");
      const hasConflictingAllocOpt =
        strippedAlloc.includes("max_split_size_mb") || strippedAlloc.includes("garbage_collection_threshold");
      const step10Reappends = input.enableSleepMode !== true && !hasConflictingAllocOpt;
      const effectiveAlloc = step10Reappends
        ? strippedAlloc
          ? `${strippedAlloc},expandable_segments:True`
          : "expandable_segments:True"
        : strippedAlloc;
      const message = step10Reappends
        ? `Step 5 RLConfig.apply() 强制将 weight_nz_mode 置为 0${nzChanged ? `（原值 ${input.weightNzMode}）` : ""}并剥离 expandable_segments；但因未开启 --enable-sleep-mode，Step 10 _set_pytorch_npu_alloc_env() 会重新追加 expandable_segments:True，最终生效 PYTORCH_NPU_ALLOC_CONF='${effectiveAlloc}'。`
        : `RLConfig.apply() 强制将 weight_nz_mode 置为 0${nzChanged ? `（原值 ${input.weightNzMode}）` : ""}并从 PYTORCH_NPU_ALLOC_CONF 剥离 expandable_segments${hasExpandable ? `（'${allocConf}' -> '${strippedAlloc}'）` : ""}（已启用 --enable-sleep-mode 或存在互斥分配器选项，Step 10 不再回写）。`;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message,
        ...(step10Reappends
          ? {
              remediation:
                "如需在 RL 权重切换/睡眠卸载场景下保持关闭 expandable_segments，请显式传入 --enable-sleep-mode。",
            }
          : {}),
        effectiveMutation: {
          weightNzMode: 0,
          pytorchNpuAllocConf: effectiveAlloc,
        },
      };
    },
  },
  {
    id: "d5-cann-env-var-classification",
    domain: "graph-sched-env",
    title: "HCCL_* / ASCEND_* 环境变量读取点与未证实分类",
    judgment: "unknown",
    evidenceLevel: "I",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/tutorials/models/Qwen3.8-2.4T-A95B.md#L169-L392`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L79-L82`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/distributed/ec_transfer/ec_connector/mooncake/store_backend.py#L128-L129`,
    ],
    description:
      "对 HCCL_* 与 ASCEND_* 环境变量分类：在 vllm/vllm-ascend Python/C++ 源码中 0 处读取的变量（含 HCCL_BUFFSIZE_EP 等 45+ 仅见文档变量，以及 其他未确认变量）必须标为 unknown（证据级别 I），不得误判为 error。",
    rationale: "仓内 Python/C++ 未读取并不能证伪 CANN / libhccl.so 底层消费。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.envVars) return null;
      const unknownVars: string[] = [];
      const knownVars: string[] = [];
      const collectedSources = new Set<string>();

      for (const name of Object.keys(input.envVars)) {
        if (!name.startsWith("HCCL_") && !name.startsWith("ASCEND_")) continue;
        const classified = classifyEnvVar(name, version);
        for (const s of classified.sources) collectedSources.add(s);
        if (classified.judgment === "unknown") {
          unknownVars.push(name);
        } else {
          knownVars.push(name);
        }
      }

      if (unknownVars.length === 0) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: "unknown",
        evidenceLevel: "I",
        sources: [...collectedSources],
        message: `未在 ${version} 锁定的 vllm / vllm-ascend 源码中查到读取点的 CANN/HCCL 环境变量：${unknownVars.join("、")}。待 CANN 官方文档核实前归类为 unknown（非 error）。${knownVars.length > 0 ? `（同时检测到已证实读取的变量：${knownVars.join("、")}。）` : ""}`,
      };
    },
  },
  {
    id: "d5-retired-ascend-env-var",
    domain: "graph-sched-env",
    title: "已退役的 vllm-ascend 环境变量在 v0.34.0+ 无读取点（已迁移至 --additional-config）",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/user_guide/configuration/additional_config.md#L65-L71`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/envs.py#L51-L95`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:docs/source/user_guide/configuration/additional_config.md#L64-L70`,
    ],
    description:
      "VLLM_ASCEND_ENABLE_NZ、VLLM_ASCEND_ENABLE_MLAPO、VLLM_ASCEND_ENABLE_FUSED_MC2、MSMONITOR_USE_DAEMON 与 VLLM_ASCEND_FUSION_OP_TRANSPOSE_KV_CACHE_BY_BLOCK 在 v0.34.0 与 main 中均已 0 处读取，继续导出会静默无效，必须改用 --additional-config。",
    rationale:
      "这些 v0.23/v0.26 旧环境变量已从 vllm_ascend/envs.py 移除并统一收口至 AscendConfig additional_config。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.envVars) return null;
      const hits: EnvVarClassification[] = [];
      const collectedSources = new Set<string>();
      for (const name of Object.keys(input.envVars)) {
        if (!Object.hasOwn(RETIRED_ENV_SPECS, name)) continue;
        const classified = classifyEnvVar(name, version);
        if (classified.judgment === "retired") {
          hits.push(classified);
          for (const s of classified.sources) collectedSources.add(s);
        }
      }
      if (hits.length === 0) return null;
      const details = hits.map((h) => `${h.name} -> ${h.replacement}`).join("；");
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: [...collectedSources],
        message: `以下已退役环境变量在 ${version} 中 0 处读取（继续导出将静默忽略）：${hits.map((h) => h.name).join("、")}。`,
        remediation: `请改用 --additional-config：${details}。`,
      };
    },
  },
  {
    id: "d5-deprecated-flashcomm1-env-fallback",
    domain: "graph-sched-env",
    title: "VLLM_ASCEND_ENABLE_FLASHCOMM1 已弃用并走 os.getenv 兼容兜底（建议迁移至 additional_config）",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L849-L851`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/patch/worker/patch_qwen3_5.py#L56-L67`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L866-L869`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/patch/worker/patch_qwen3_5.py#L61-L67`,
    ],
    description:
      "VLLM_ASCEND_ENABLE_FLASHCOMM1 已从 vllm_ascend/envs.py 移除，但 ascend_config.py 与 patch_qwen3_5.py仍保留 os.getenv 兼容兜底读取，属于已弃用而非 0 读取失效。",
    rationale:
      "区分仍生效的 os.getenv 兼容兜底与彻底失效的 0 读取退役变量，同时引导迁移至 additional_config.enable_flashcomm1。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.envVars || !Object.hasOwn(input.envVars, "VLLM_ASCEND_ENABLE_FLASHCOMM1")) return null;
      const classified = classifyEnvVar("VLLM_ASCEND_ENABLE_FLASHCOMM1", version);
      if (classified.judgment !== "deprecated-fallback") return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: classified.sources,
        message:
          "VLLM_ASCEND_ENABLE_FLASHCOMM1 已从 vllm_ascend/envs.py 移除，但在 ascend_config.py / patch_qwen3_5.py 中仍通过 os.getenv 兼容兜底生效（并非 0 读取失效）。",
        remediation: `建议迁移至 ${classified.replacement ?? `--additional-config '{"enable_flashcomm1": true}'`}。`,
      };
    },
  },
  {
    id: "d5-main-only-additional-config-keys",
    domain: "graph-sched-env",
    title: "rfork 忽略不支持的 additional_config 顶层键",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["rfork"],
    sources: [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L56-L70`],
    description: "rfork 仅按需读取已知配置，忽略社区版本新增的配置项。",
    rationale: "避免将未生效的扩展键计入模拟结果。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const keys = new Set<string>(input.mainOnlyAdditionalConfigKeys ?? []);
      if (input.sharedEngramConfigured) keys.add("shared_engram");
      if (
        input.quantizedAllReduceEnabled ||
        input.quantizedAllReduceMinNumel !== undefined ||
        input.quantizedAllReduceInvalidReason !== undefined
      ) {
        keys.add("quantized_all_reduce_config");
      }
      if (input.runtimeConfigConfigured || input.runtimeConfigInvalidType !== undefined) {
        keys.add("runtime_config");
      }
      if (
        input.runtimeConfigHotReload !== undefined ||
        input.runtimeConfigHotReloadInvalidValue !== undefined
      ) {
        keys.add("runtime_config_hot_reload");
      }
      if (input.runtimeConfigPathConfigured || input.runtimeConfigPathInvalidType !== undefined) {
        keys.add("runtime_config_path");
      }
      if (input.kvPoolRangeDebug !== undefined) keys.add("kv_pool_range_debug");
      if (input.gdnInternalPrefillCheckpoints !== undefined) keys.add("gdn_internal_prefill_checkpoints");
      if (input.megamoeSharedExpertFusion !== undefined) keys.add("megamoe_shared_expert_fusion");
      if (keys.size === 0) return null;
      const list = [...keys].sort();
      const strippedMutation = Object.fromEntries(list.map((k) => [k, null]));

      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: "silent-rewrite",
        evidenceLevel: this.evidenceLevel,
        sources: [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L56-L70`],
        message: `rfork 的 AscendConfig 通过 additional_config.get(...) 按需读取已知键，以下社区版配置键会被静默忽略且不生效：${list.join("、")}。`,
        effectiveMutation: strippedMutation,
        remediation: `在 rfork 分支上请移除无效的 ${list.join("、")}，避免误以为对应特性已启用。`,
      };
    },
  },
  {
    id: "d5-shared-engram-constraints",
    domain: "graph-sched-env",
    title: "shared_engram 子键范围、并行拓扑、A3/A2/A5 后端边界与进程停机租约校验",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L456-L489`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L810-L820`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/models/deepseek_v41/model.py#L1268-L1278`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/models/deepseek_v41/engram/parallel.py#L27-L28`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L2436-L2445`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L455-L505`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L828-L838`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/models/deepseek_v41/model.py#L1311-L1321`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/models/deepseek_v41/engram/parallel.py#L27-L28`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L2510-L2519`,
    ],
    description:
      "校验 SharedEngramConfig 子键范围与昇腾 Engram 并行约束（TP ∈ {1,2,4,8} 且 PP=DCP=1），区分 A3（MemFabric BM，禁传 A2/A5 专属键）与 A2/A5（HIXL RDMA/UB，需 --shutdown-timeout > 0、DP×PCP > 1 本地 DP 共享与惰性 safetensors）。",
    rationale: "在配置体检阶段提前拦截平台层、SharedEngramConfig 与模型挂载阶段的 ValueError。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.sharedEngramConfigured) return null;
      const errors: string[] = [];
      if (input.sharedEngramInvalidReason) {
        errors.push(input.sharedEngramInvalidReason);
      }
      const tp = Math.max(1, input.tpSize ?? 1);
      const pp = Math.max(1, input.ppSize ?? 1);
      const dcp = Math.max(1, input.dcpSize ?? 1);
      if ((tp !== 1 && tp !== 2 && tp !== 4 && tp !== 8) || pp !== 1 || dcp !== 1) {
        errors.push(
          `Ascend Engram 要求 tensor_parallel_size ∈ {1, 2, 4, 8} 且 PP=1、DCP=1（当前 TP=${tp}, PP=${pp}, DCP=${dcp}）`,
        );
      }
      const backend = input.sharedEngramBackend;
      if (backend !== "a2" && backend !== "a3" && backend !== "a5") {
        errors.push(`shared_engram.backend 必须为 "a2"、"a3" 或 "a5"（当前为 ${JSON.stringify(backend)}）`);
      }
      const isValidHostPort = (candidate: string): boolean => {
        const sep = candidate.lastIndexOf(":");
        const host = sep > 0 ? candidate.slice(0, sep) : "";
        const portStr = sep > 0 ? candidate.slice(sep + 1) : "";
        const portNum = /^\d+$/.test(portStr) ? Number.parseInt(portStr, 10) : Number.NaN;
        return Boolean(host) && Number.isInteger(portNum) && portNum > 0 && portNum < 65536;
      };
      if (input.sharedEngramEndpoint !== undefined && input.sharedEngramEndpoints !== undefined) {
        errors.push("shared_engram.endpoint 与 shared_engram.endpoints 不能同时指定");
      } else if (input.sharedEngramEndpoints !== undefined) {
        if (input.sharedEngramEndpoints.length === 0) {
          errors.push("shared_engram.endpoints 不能为空列表");
        } else {
          if (new Set(input.sharedEngramEndpoints).size !== input.sharedEngramEndpoints.length) {
            errors.push("shared_engram.endpoints 不能包含重复地址");
          }
          for (const ep of input.sharedEngramEndpoints) {
            if (!isValidHostPort(ep)) {
              errors.push(
                `shared_engram.endpoints 包含非法 host:port（1..65535，收到 ${JSON.stringify(ep)}）`,
              );
            }
          }
        }
      } else {
        const ep = input.sharedEngramEndpoint ?? "";
        if (!isValidHostPort(ep)) {
          errors.push(
            `shared_engram.endpoint 必须为合法 host:port（1..65535，当前为 ${JSON.stringify(ep)}）`,
          );
        }
      }
      const cap = input.sharedEngramCapacity;
      if (cap !== undefined && (cap < 1 || cap > 262144)) {
        errors.push(`shared_engram.capacity 必须在 [1, 262144] 范围内（当前为 ${cap}）`);
      }
      const lp = input.sharedEngramListenPort;
      if (lp !== undefined && (lp < 1 || lp >= 65536)) {
        errors.push(`shared_engram.listen_port 必须在 [1, 65535] 范围内（当前为 ${lp}）`);
      }
      if (lp !== undefined && input.sharedEngramLocalCommRes) {
        errors.push("shared_engram.listen_port 与 local_comm_res 严格互斥，不能同时设置");
      }
      if (backend === "a3") {
        if (
          (cap !== undefined && cap !== 65536) ||
          input.sharedEngramLibraryPath !== undefined ||
          lp !== undefined ||
          input.sharedEngramLocalCommRes !== undefined
        ) {
          errors.push(
            "A3 后端不接受非默认的 A2/A5 专属子键（capacity / library_path / listen_port / local_comm_res）",
          );
        }
        if (input.enableSleepMode === true || input.loadFormat === "dummy") {
          errors.push("shared_engram backend='a3' 不支持 --enable-sleep-mode 或 --load-format dummy");
        }
      } else if (backend === "a2" || backend === "a5") {
        const effectiveShutdownTimeout =
          input.shutdownTimeout ?? (input.usageContext === "vllm_serve" ? 0 : undefined);
        if (effectiveShutdownTimeout !== undefined && effectiveShutdownTimeout <= 0) {
          errors.push(
            "shared_engram backend='a2'/'a5' 要求显式设置 --shutdown-timeout > 0（vllm serve 默认为 0）以回收远端读者租约",
          );
        }
        const hasExplicitDpOrPcp =
          input.usageContext === "vllm_serve" || input.dpSize !== undefined || input.pcpSize !== undefined;
        const edpSize = Math.max(1, input.dpSize ?? 1) * Math.max(1, input.pcpSize ?? 1);
        if (hasExplicitDpOrPcp && edpSize <= 1) {
          errors.push(
            `shared_engram backend='a2'/'a5' 要求本地 DP 共享激活（DP × PCP > 1，当前 DP=${input.dpSize ?? 1}, PCP=${input.pcpSize ?? 1}）`,
          );
        }
        if (
          input.loadFormat !== undefined &&
          input.loadFormat !== "auto" &&
          input.loadFormat !== "safetensors"
        ) {
          errors.push(`shared_engram 要求惰性 safetensors 加载，不支持 --load-format ${input.loadFormat}`);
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
        sources: ascendSourcesForVersion(this.sources, version),
        message: `ValueError: ${errors.join("；")}。`,
        remediation:
          "确保 TP ∈ {1,2,4,8} 且 PP=DCP=1，核对 shared_engram 必填键（backend + host:port endpoint）；A3 去掉 A2/A5 子键，A2/A5 需满足 DP×PCP > 1 且显式设置 --shutdown-timeout > 0。",
      };
    },
  },
  {
    id: "d5-multistream-engram-overlap-cudagraph-gate",
    domain: "graph-sched-env",
    title: "multistream_engram_overlap 在 PIECEWISE 分段图步进下自动回退主流串行",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L670-L679`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/models/deepseek_v41/model.py#L1834`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/models/deepseek_v41/model.py#L1883`,
    ],
    description:
      "prepare_engram_inputs 在单步 cg_mode in (CUDAGraphMode.NONE, CUDAGraphMode.FULL) 时激活辅助流重叠（FULL_DECODE_ONLY 展开为 FULL 与 NONE 均可生效）；PIECEWISE 模式或 FULL_AND_PIECEWISE 的分段步会自动退回主流串行。",
    rationale: "分段图边界破坏整图跨流外部事件链，只有 NONE 与 FULL 单步能保持跨流外部事件同步。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.multistreamEngramOverlap !== true) return null;
      const mode = input.cudagraphMode;
      if (mode !== "PIECEWISE" && mode !== "FULL_AND_PIECEWISE") return null;
      const message =
        mode === "FULL_AND_PIECEWISE"
          ? "已显式开启 multistream_engram_overlap=true 且 cudagraph_mode=FULL_AND_PIECEWISE：纯 Decode 的 FULL 步仍启用辅助流重叠，但分段图 PIECEWISE 的 Prefill/混合步会自动退回主流串行。"
          : "已显式开启 multistream_engram_overlap=true，但当前 cudagraph_mode=PIECEWISE；源码仅在单步 cg_mode 为 NONE 或 FULL（含 FULL_DECODE_ONLY）时启用辅助流重叠，所有分段步均会退回主流串行。";
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: "warn",
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message,
        remediation: `若需启用 Engram 辅助流重叠，请改用 -cc '{"cudagraph_mode":"FULL"}' 或 '{"cudagraph_mode":"FULL_DECODE_ONLY"}'。`,
      };
    },
  },
  {
    id: "d5-gdn-prefill-checkpoints-constraints",
    domain: "graph-sched-env",
    title:
      "gdn_internal_prefill_checkpoints 依赖 mamba_cache_mode='align'、BF16、PCP=1、未开 DBO 且无 KV 传输",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L772`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ops/gdn_checkpoint.py#L27-L56`,
    ],
    description:
      "开启 gdn_internal_prefill_checkpoints=True 时，若 mamba_cache_mode != 'align'、PCP > 1、dtype != bfloat16、use_ubatching (--enable-dbo) 或启用了 kv_transfer_config，initialize_gdn_checkpoints 将跳过或告警回退常规切分调度。",
    rationale: "64-token Triton 分块检查点要求对齐页模式、单 PCP、BF16、非微批流水以及一致的块边界规划。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.gdnInternalPrefillCheckpoints !== true) return null;
      const reasons: string[] = [];
      if (input.mambaCacheMode !== undefined && input.mambaCacheMode !== "align") {
        reasons.push(`--mamba-cache-mode='${input.mambaCacheMode}'（需为 'align'）`);
      }
      if ((input.pcpSize ?? 1) > 1) {
        reasons.push(`prefill_context_parallel_size=${input.pcpSize}（需为 1）`);
      }
      if (input.modelDtype !== undefined && input.modelDtype !== "bfloat16") {
        reasons.push(`dtype=${input.modelDtype}（需为 bfloat16）`);
      }
      if (input.useUbatching === true) {
        if (input.enableDbo === true && (input.ubatchSize ?? 0) > 1) {
          reasons.push(
            `已同时开启 --enable-dbo 与 --ubatch-size=${input.ubatchSize}（use_ubatching=True，与 GDN 内部检查点互斥）`,
          );
        } else if (input.enableDbo !== true && (input.ubatchSize ?? 0) > 1) {
          reasons.push(
            `已设置 --ubatch-size=${input.ubatchSize}（>1 会触发 use_ubatching=True，与 GDN 内部检查点互斥）`,
          );
        } else {
          reasons.push("已开启 --enable-dbo（use_ubatching=True，与 GDN 内部检查点互斥）");
        }
      }
      if (input.kvConnector !== undefined || input.kvRole !== undefined) {
        reasons.push("已启用 kv_transfer_config（P/D 分离下连接器边界与检查点规划器不兼容，会告警回退）");
      }
      if (reasons.length === 0) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: "warn",
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `gdn_internal_prefill_checkpoints=true 因以下条件不满足将被跳过并回退常规 Prefill 调度：${reasons.join("；")}。`,
        remediation:
          "请确保开启 --mamba-cache-mode align、--dtype bfloat16、PCP=1、关闭微批流水（不传 --enable-dbo 且 --ubatch-size <= 1），且不在 P/D 分离实例上强求 GDN 内部检查点导出。",
      };
    },
  },
  {
    id: "d5-runtime-config-constraints",
    domain: "graph-sched-env",
    title: "Runtime Guard 启动参数类型校验与热重载前置检查（v0.34.0 / main）",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L722-L726`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/observability/runtime_config/__init__.py#L46-L82`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/observability/runtime_config/config.py#L537-L566`,
    ],
    description:
      "校验 runtime_config（须为 dict 且不含仅启动键 runtime_config_hot_reload）、runtime_config_path（须为 str）与 runtime_config_hot_reload（仅认 bool 或 0/1，传轮询秒数抛 ValueError），并提示手动 dump 依赖热重载。",
    rationale: "build_runtime_config_from_additional 在构造 AscendConfig 前对类型与布尔取值做严格校验。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const errors: string[] = [];
      if (input.runtimeConfigInvalidType !== undefined) {
        errors.push(
          `additional_config.runtime_config 必须为 JSON 对象（dict），实际为 ${input.runtimeConfigInvalidType}`,
        );
      }
      if (input.runtimeConfigPathInvalidType !== undefined) {
        errors.push(
          `additional_config.runtime_config_path 必须为字符串，实际为 ${input.runtimeConfigPathInvalidType}`,
        );
      }
      if (input.runtimeConfigHotReloadInvalidValue !== undefined) {
        errors.push(
          `additional_config.runtime_config_hot_reload 仅接受 bool 或整数 0/1（周期固定 3.0s，不可传 ${JSON.stringify(input.runtimeConfigHotReloadInvalidValue)}）`,
        );
      }
      if (errors.length > 0) {
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: "error",
          evidenceLevel: this.evidenceLevel,
          sources: this.sources,
          message: `ValueError: ${errors.join("；")}。`,
          remediation:
            "将 runtime_config_hot_reload 设为 true/false（不要传秒数），runtime_config 设为合法字典，runtime_config_path 设为字符串路径。",
        };
      }
      const warnings: string[] = [];
      if (input.runtimeConfigHasNestedHotReload) {
        warnings.push(
          "runtime_config 字典内部包含 runtime_config_hot_reload；该键仅能写在 additional_config 顶层，写在内部会导致启动覆盖层校验失败并回退默认配置",
        );
      }
      if (input.runtimeConfigManualDumpSet && input.runtimeConfigHotReload !== true) {
        warnings.push(
          "在 runtime_config.dump 中配置了 manual_dump 但未开启顶层 runtime_config_hot_reload=true，后续在线推进水位线不会生效",
        );
      }
      if (warnings.length === 0) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: "warn",
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `${warnings.join("；")}。`,
        remediation:
          "将 runtime_config_hot_reload: true 放在 --additional-config 顶层，并在服务启动后再按 1 -> 2 -> 3 递增编辑磁盘 runtime_config.json。",
      };
    },
  },
  {
    id: "d5-sleep-mode-requires-nz-disabled",
    domain: "graph-sched-env",
    title: "--enable-sleep-mode 唤醒要求生效 weight_nz_mode=0（关闭 FRACTAL_NZ）",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/worker/worker.py#L419-L464`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L729`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/batch_invariant.py#L127-L134`,
    ],
    description:
      "NPUWorker.wake_up() / _check_nz_disabled() 读取 get_ascend_config().weight_nz_mode，非 0 时直接抛 ValueError；v0.34.0 默认 weight_nz_mode=1，除非显式传 weight_nz_mode=0、启用 rl_config.enabled=true，或由 VLLM_BATCH_INVARIANT 在运行期将 weight_nz_mode 覆写为 0，否则唤醒阶段必然报错阻断。",
    rationale:
      "CaMemAllocator 睡眠池挂起与重载权重时，FRACTAL_NZ 格式会导致参数还原精度错乱，源码唤醒守卫强制拦截。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.enableSleepMode !== true) return null;
      const effectiveNzMode =
        input.rlEnabled === true || input.vllmBatchInvariant === true ? 0 : (input.weightNzMode ?? 1);
      if (effectiveNzMode === 0) {
        if (input.hardwareFamily === "310P") {
          return {
            ruleId: this.id,
            domain: this.domain,
            title: "Atlas 300I DUO (310P) 硬件档案 FORCE_NZ 与 --enable-sleep-mode 存在布局冲突风险",
            version,
            judgment: "warn",
            evidenceLevel: "C",
            sources: [
              ...this.sources,
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/device/hardware_profile.py#L484`,
            ],
            message:
              input.weightNzMode === 0
                ? "已显式将 weight_nz_mode 置为 0（可通过 wake_up() 配置值守卫），但 310P 硬件档案启用 WeightLayoutPolicy.FORCE_NZ 优先于 weight_nz_mode=0 转换普通权重布局，睡眠挂起/唤醒尚未验证可靠性。"
                : "当前配置（如 VLLM_BATCH_INVARIANT 或 rl_config）已将生效 weight_nz_mode 覆写为 0（可通过 wake_up() 配置值守卫），但 310P 硬件档案启用 WeightLayoutPolicy.FORCE_NZ 仍会转换普通权重布局，睡眠挂起/唤醒尚未验证可靠性。",
            remediation: "建议在 310P 上避免开启 --enable-sleep-mode，或在真机实测唤醒前后输出精度后再投产。",
          };
        }
        return null;
      }
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: "error",
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `ValueError: 已开启 --enable-sleep-mode，但当前生效 weight_nz_mode=${effectiveNzMode}（默认值为 1）；调用 wake_up() 时将触发 "FRACTAL_NZ mode is enabled... Please set weight_nz_mode=0 via --additional-config" 报错。`,
        remediation: `请追加 --additional-config '{"weight_nz_mode":0}'（或在 RL 场景启用 '{"rl_config":{"enabled":true}}' 自动关闭 NZ）。`,
      };
    },
  },
  {
    id: "d5-dyntra-lb-constraints",
    domain: "graph-sched-env",
    title: "dyntra_lb 要求 DP > 1、PD Decode 节点（kv_consumer）且与 enable_balance_scheduling 互斥",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1422-L1452`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L1493-L1523`,
    ],
    description:
      "开启 additional_config.dyntra_lb.enabled=True 时，NPUPlatform 强制校验未开启 enable_balance_scheduling、已配置 PD Decode 消费节点（kv_role='kv_consumer'）且 data_parallel_size > 1。",
    rationale: "DyntraLB 动态负载均衡专为多 DP 分组下的 PD 分离 Decode 实例设计。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.dyntraLbEnabled !== true) return null;
      const errors: string[] = [];
      if (input.enableBalanceScheduling === true) {
        errors.push("不能与 enable_balance_scheduling 同时启用");
      }
      if (
        input.usageContext === "vllm_serve" ||
        input.kvRole !== undefined ||
        input.kvConnector !== undefined
      ) {
        if (!input.kvConnector || input.kvRole !== "kv_consumer") {
          errors.push("仅支持已配置连接器的 PD 分离 Decode 节点（kv_role='kv_consumer'）");
        }
      }
      if (input.usageContext === "vllm_serve" || input.dpSize !== undefined) {
        const dp = input.dpSize ?? 1;
        if (dp <= 1) {
          errors.push(`要求 data_parallel_size > 1（当前 DP=${dp}）`);
        }
      }
      if (errors.length === 0) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: ascendSourcesForVersion(this.sources, version),
        message: `ValueError: DyntraLB 校验失败：${errors.join("；")}。`,
        remediation:
          "在 PD Decode 节点（kv_role='kv_consumer'）上设置 --data-parallel-size >= 2 并关闭 enable_balance_scheduling，或关闭 dyntra_lb。",
      };
    },
  },
  {
    id: "d5-balance-scheduling-pd-disagg-error",
    domain: "graph-sched-env",
    title: "enable_balance_scheduling 不支持 PD 分离架构（禁止 kv_producer 与 kv_consumer）",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1386-L1401`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L1457-L1472`,
    ],
    description:
      "NPUPlatform 在启用 enable_balance_scheduling=True 且配置了非 kv_both 的 PD 分离实例（kv_producer 或 kv_consumer）时直接抛 ValueError。",
    rationale: "均衡调度器依赖单实例内联合协调 Prefill 与 Decode token 预算，无法在 P/D 分离实例上运作。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.enableBalanceScheduling !== true) return null;
      if (input.kvConnector === undefined && input.kvRole === undefined) return null;
      if (input.kvRole === "kv_both") return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: ascendSourcesForVersion(this.sources, version),
        message: `ValueError: enable_balance_scheduling 不支持 PD 分离实例（同时禁止 kv_producer 与 kv_consumer，当前 kv_role=${input.kvRole ?? "None"}）。`,
        remediation: "在 PD 分离部署中关闭 enable_balance_scheduling。",
      };
    },
  },
  {
    id: "d5-xlite-graph-constraints",
    domain: "graph-sched-env",
    title: "xlite_graph_config 禁止 PP > 1 与非模型型投机方法（如 ngram / suffix）",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1659-L1677`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L1685-L1703`,
    ],
    description:
      "开启 additional_config.xlite_graph_config.enabled=True 时，若 pipeline_parallel_size > 1 或启用了不在白名单内的投机采样方法（如 ngram、ngram_gpu、suffix），启动即抛 RuntimeError。",
    rationale:
      "Xlite 图下沉仅适配单阶段流水线与基于草稿头/草稿模型的投机解码（mtp / eagle3 / draft_model / dflash / dspark）。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.xliteEnabled !== true) return null;
      const errors: string[] = [];
      if ((input.ppSize ?? 1) > 1) {
        errors.push(`不支持 pipeline_parallel_size > 1（当前 PP=${input.ppSize}）`);
      }
      const allowedSpecMethods = new Set([
        "mtp",
        "eagle",
        "eagle3",
        "extract_hidden_states",
        "dflash",
        "dspark",
        "draft_model",
      ]);
      if (input.speculativeMethod !== undefined && !allowedSpecMethods.has(input.speculativeMethod)) {
        errors.push(`不支持投机解码方法 '${input.speculativeMethod}'`);
      }
      if (errors.length === 0) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: ascendSourcesForVersion(this.sources, version),
        message: `RuntimeError: xlite_graph_config 校验失败：${errors.join("；")}。`,
        remediation:
          "将 --pipeline-parallel-size 设为 1 并移除 ngram/suffix 投机配置，或关闭 xlite_graph_config.enabled。",
      };
    },
  },
  {
    id: "d5-xlite-full-mode-forces-eager",
    domain: "graph-sched-env",
    title: "xlite_graph_config 开启 full_mode（或搭配 FULL_DECODE_ONLY）时静默将 cudagraph_mode 置为 NONE",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1568-L1585`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L1639-L1656`,
    ],
    description:
      "xlite_graph_config.full_mode=True 时由 Xlite 自行接管整图执行，NPUPlatform 静默将 compilation_config.cudagraph_mode 改写为 NONE 并置 enforce_eager=True；full_mode=False（仅接管 Decode）在原模式为 FULL_DECODE_ONLY 时同样会将混合与解码模式均降为 NONE。",
    rationale: "避免 vLLM ACLGraph 与 Xlite 自有图捕获双重复合录制。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.xliteEnabled !== true) return null;
      if (input.xliteFullMode === true) {
        if (input.cudagraphMode === "NONE" && input.enforceEager === true) return null;
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: this.judgment,
          evidenceLevel: this.evidenceLevel,
          sources: ascendSourcesForVersion(this.sources, version),
          message:
            "已开启 xlite_graph_config.full_mode=true：由 Xlite 接管全图执行，NPUPlatform 已静默将 compilation_config.cudagraph_mode 改写为 NONE 并置 enforce_eager=True。",
          effectiveMutation: {
            cudagraphMode: "NONE",
            enforceEager: true,
          },
        };
      }
      if (input.cudagraphMode === "FULL_DECODE_ONLY") {
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: this.judgment,
          evidenceLevel: this.evidenceLevel,
          sources: ascendSourcesForVersion(this.sources, version),
          message:
            "已开启 xlite_graph_config.enabled=true（full_mode=false 接管 Decode）且原 cudagraph_mode=FULL_DECODE_ONLY：NPUPlatform 清除 ACLGraph Decode 捕获后将 cudagraph_mode 静默改写为 NONE（enforce_eager=True）。",
          effectiveMutation: {
            cudagraphMode: "NONE",
            enforceEager: true,
          },
        };
      }
      return null;
    },
  },
];

export function evaluateDomain5Rules(
  input: CouplingCheckInput,
  version: RuleVersion = DEFAULT_RULE_VERSION,
): readonly RuleMatch[] {
  const matches: RuleMatch[] = [];
  for (const rule of domain5Rules) {
    const match = rule.evaluate(input, version);
    if (match) matches.push(match);
  }
  return matches;
}
