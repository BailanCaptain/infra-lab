---
id: ascend-config-system
title: Ascend 配置：三个地方能写，哪个值真的生效
type: feature
legacyAnchors:
  落到-glm-双机一个-json-键都没传: 省略-json-时怎样核对最终生效值
  复杂异构实战对照glm-双机为何一个-json-键都没传: 省略-json-时怎样核对最终生效值
  v0340-与-main-的严格校验与环境变量收口: 解析完还会被改写生效值不是你写的值
  v0300-与-main-的严格校验与环境变量收口: 解析完还会被改写生效值不是你写的值
  怎么开: 常用部署配方与排障入口
  常见误解: 配置覆写与启动校验报错核对
  生产边界与防坑速查表: 配置覆写与启动校验报错核对
  现役-45-篇参数导览与退市键提醒: 现役-54-篇参数导览与退市键提醒
summary: >-
  追踪命令行、JSON 与环境变量怎样汇合，分清配置解析、进程单例发布和平台按角色改写这三个时刻。
aliases:
  - AscendConfig
  - additional_config
  - additional-config
  - init_ascend_config
  - get_ascend_config
  - clear_ascend_config
  - envs.py
  - multistream_overlap_shared_expert
  - AscendConfig 配置系统
chapters:
  - '07'
order: 100
sources:
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L1929-L1935'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L2898-L2923'
  - 'vllm@62d4bc3c:vllm/config/vllm.py#L455-L550'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L648-L895'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1991-L2174'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/envs.py#L26-L106'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L530-L840'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1454-L1484'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L202-L231'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1102-L1180'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/__init__.py#L15-L51'
  - >-
    raw:sha256-e33d10f727ae241a4c63517340397bd46f2b5da6eed35c991c5eb541a6ca79a9.md#L1-L1264
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/release_notes.md#L2088-L2100'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/release_notes.md#L609-L615'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L291-L309'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: engine-processes
    kind: builds-on
    note: 配置缓存是进程里的一个变量，进程边界决定它属于谁
  - to: npu-platform
    kind: builds-on
    note: NPUPlatform.check_and_update_config 在前置校验后触发 init_ascend_config 并按角色改写开关
  - to: ascend-patch-system
    kind: builds-on
    note: patch 换的是名字指向谁，发生得比配置更早
contradicts: []
updated: '2026-12-29'
origin: gap
rawSources:
  - >-
    raw/sha256-1d32b572cfa7effcf6bc2b6876b3b8d672a41e7c59caf52ef95d8903f1aa02f7.md
  - >-
    raw/sha256-e33d10f727ae241a4c63517340397bd46f2b5da6eed35c991c5eb541a6ca79a9.md
---

启动一条 `vllm serve` 命令时，同一个昇腾特性往往看似能在命令行参数、`--additional-config` JSON 或操作系统环境变量中配置。进程内实际供 Worker、调度器和算子读取的是 `AscendConfig` 对象：它借助 Pydantic 把 JSON 拆成多组强类型子配置并写入进程级单例缓存，随后还要穿过派生校验、平台角色改写与下游消费者判断，才能定下运行时真正生效的值。

## 同一个开关，为什么有三个地方可以写

启动命令要交代跑什么模型、开多大并行、每步处理多少 token 及显存占用比例。在 `v0.34.0` 主基线下，三路输入各走各的通道：

- **命令行通用参数**：上游 vLLM 正式声明的选项（如 `--tensor-parallel-size`、`--gpu-memory-utilization`），解析后写入 `VllmConfig` 的各子配置；拼错参数名会当场启动失败。平台钩子 `pre_register_and_update` 还会把 `ascend` 注入 `--quantization` 的合法候选。
- **`--additional-config` JSON 容器**：上游留给硬件插件的不透明字典——上游不解释里面的昇腾键，只在计算编译缓存摘要（`compile_factors`）时把非空字典整段纳入，少数后端选择键（如 GDN / KDA 预填充与解码后端键）也由上游写入。以 `Qwen3-8B` / `Qwen3-30B-A3B` 开启序列并行通信（`enable_flashcomm1` 默认关）或静态内核（`enable_static_kernel` 默认关，而同组归一化量化融合 `fuse_norm_quant` 默认已开）为例：
  ```bash
  --additional-config '{"ascend_compilation_config":{"enable_static_kernel":true},"enable_flashcomm1":true}'
  ```
- **环境变量**：`envs.py` 登记 11 项，`__getattr__` 在访问时读取，唯一带 `VLLM_ASCEND_` 前缀的是 `VLLM_ASCEND_ENABLE_BATCH_MEMCPY`。FlashComm1 则在派生配置时直接读环境。TorchNPU 和 CANN 也会自行读取[运行时变量](ascend-runtime-and-tuning.md)。

进入逐层拆解前，先用下面这张全链路架构图总览三段主干：**顶部**是 CLI、JSON 与环境变量三路入口；**下左**是 `init_ascend_config` 工厂剥离旧键、Pydantic `extra="forbid"` 严检、`derive_and_validate` 派生与退市键拦截；**下右**是原子发布的进程级单例 `_ASCEND_CONFIG` 与 `NPUPlatform.check_and_update_config` 的 PD 角色改写：

```wiki-diagram
file: ascend-config-system-fig-pydantic-flow
```

顺着上图可以看到清晰的演进方向：`vllm-ascend` 持续把零散环境变量收口回 `--additional-config` 强类型 schema，让拼写错误在构造期就被当场拦下；而直接读环境变量的路径绕过 `AscendConfig`，排查时要顺着具体消费者找。

## 为什么不合成一路，代价是什么

昇腾开关不全部做成上游 CLI 参数，是为了在不修改 vLLM 参数解析器的前提下独立发版。代价是**平台键的嵌套层级与组合约束都必须由插件自己把关**，且 JSON 内容仍须可序列化、可算哈希。保留环境变量则源于两项时机约束：一是全局 patch 在解析 CLI 参数阶段就已导入，早于 `AscendConfig` 构造（见[进程边界与补丁](engine-processes.md#进程怎么摆直接决定要打哪些补丁)）；二是算子编译期的构建开关与在线服务无关。

| 入口 | 谁负责解释键名 | 拼错名字会怎样（`v0.34.0` 主基线） |
| --- | --- | --- |
| **命令行通用参数** | 上游 vLLM 解析器 | 直接报错，服务无法启动 |
| **`--additional-config` JSON** | `vllm-ascend`（少数键归上游） | 进入重新构造且未被工厂提前消费或 `vllm_omni` 过滤的未知键，由 Pydantic `extra="forbid"` 当场拒收 |
| **环境变量** | 具体消费者或配置兜底逻辑 | 拼错通常无统一报错，且可能存在表外直读 |

需要分清两件事：`extra="forbid"` 只拒绝未声明的键名，并不禁止 Pydantic 的常规类型转换（布尔字段仍由 `TypeAdapter(bool).validate_python` 解析兼容值）；并且如果同一 `VllmConfig` 命中了进程内单例缓存（未触发 `refresh` 或 `rl_config.enabled` 重建），工厂会直接复用旧实例，不会重跑校验。

三路并存还有两项隐性成本：一是**非空 `--additional-config` 整段参与编译缓存 hash**，改动看似无关的键也可能让默认编译缓存目录换名（不会主动删旧产物）；二是**旧环境变量持续退役**，分形排布（NZ）、融合注意力投影（MLAPO）、矩阵乘通信融合（MC2）与监控守护等旧变量均已收归 JSON，只留少数例外兜底。

## JSON 进来以后被拆成什么

在 `v0.34.0` 中，`init_ascend_config` 工厂会先剥离 `4` 个兼容的顶层旧调度键（`enable_balance_scheduling`、`recompute_scheduler_enable`、`short_request_first_config`、`batch_job_sched_config`）转交 `scheduler_config`，并消费控制标志 `refresh`；若环境装有 `vllm_omni`，未知顶层键会先打告警再被过滤（子配置内错键照样报错）。余项送入带 `extra="forbid"` 的 Pydantic 数据类，按职责拆成 **16 组子配置字段**与若干顶层开关：

| 子配置字段名 | 负责什么 |
| --- | --- |
| `ascend_compilation_config` | 图编译期融合 pass（如将归一化与量化融合成单算子，默认开启） |
| `ascend_fusion_config` | 运行期融合算子开关（如 MoE 分组矩阵乘、SwiGLU 激活与量化融合） |
| `ascend_warmup_config` | `enable_early_nz_warmup` 控制读盘期 NZ 预热；`enable_early_kernel_warmup` 只兼容旧输入，JIT 预热由注册表管理 |
| `scheduler_config` | 昇腾扩展调度配置（收拢均衡调度、重算调度、短请求优先与批作业） |
| `finegrained_tp_config` | 细粒度张量并行，为输出投影、词嵌入与 `lm_head` 单独设并行度（见[细粒度 TP](fine-grained-tp.md)） |
| `eplb_config` | 专家负载均衡，统计专家热度并调整分布（见 [EPLB](eplb.md)） |
| `xlite_graph_config` | Xlite 轻量整图执行引擎配置 |
| `rejection_sampler_config` | 投机解码拒绝采样选项（见[投机解码](speculative-decoding.md)） |
| `rl_config` | 强化学习权重同步与训推一致性 |
| `shared_engram` / `expert_offload_config` | 共享 Engram 存储与专家卸载 |
| `kv_trace` / `runtime_config` | KV 跟踪与运行期观测 |
| `quantized_all_reduce_config` | 量化归约通信，需校验设备与并行条件 |
| `sparse_kv_offload_config` / `kvpp_config` | 稀疏 KV 卸载（注解 `Any`、工厂预构造）与 [KVPP](kvpp.md)（用户写顶层 `enable_kvpp`，工厂派生） |

**层级决定谁能读到。** 子配置只读取属于自己那一层的字典：把子配置键误写在顶层会被 `extra="forbid"` 当场拦下，顶层键与子配置同名键也不等价。拆解结果缓存在进程级模块变量 `_ASCEND_CONFIG` 中：`spawn` 拉起的新进程各自初始化，`fork` 虽继承分叉瞬间状态但后续修改互不可见（边界见[引擎三进程边界](engine-processes.md#补丁和配置为什么要每个进程各做一遍)）。[Patch 系统](ascend-patch-system.md)改的是模块符号指向，发生得比配置构造更早，两件事不能混为一谈。

## 三路撞在一起时，谁说话

同样写 `enable_flashcomm1: false`，为什么两个实例的表现不同？只改变一个条件，分别让 `VLLM_ASCEND_ENABLE_FLASHCOMM1` 未设置和等于 `1`，比较进入平台改写前的派生值。

```wiki-diagram
file: ascend-config-fig-two-gen-precedence
```

在 `v0.34.0` 主基线下，用户输入按三条规则收敛：

1. **绝大多数开关只认 `--additional-config` JSON**：进入重新构造时写则取值、缺省走默认，未声明键名直接由 `extra="forbid"` 拦截。
2. **唯一保留的环境变量兜底（`VLLM_ASCEND_ENABLE_FLASHCOMM1`）**：派生函数 `derive_and_validate` 校验 JSON 的 `enable_flashcomm1` 后，再与该环境变量（去空白转小写后仅 `"1"` / `"true"` 为真）做**逻辑或（`or`）**合并。环境变量已开启时，JSON 写 `false` 盖不掉它。开关生效后还要检查并行拓扑与模型类型。启用专家并行的 MoE 和稠密 Qwen3.5 各有判定路径；若 MoE 已启用序列并行，平台会关闭不再需要的量化全归约。
3. **无 JSON 对应键的环境变量**由消费者直接读取，例如编译自定义算子时的构建选项。

**缓存与懒读的时机边界**：写入 `_ASCEND_CONFIG` 的字段在构造完成那一刻定型；`envs.py` 则在每次属性访问时现读当前进程的 `os.environ`。在终端重新 `export` 环境变量不会改动已运行的进程，修改配置必须重启服务并核对启动日志。

## 解析完还会被改写：生效值不是你写的值

拿到解析后的字段值，还不等于运行时真正生效的值——落地前还要穿过两道关卡（校验收尾阶段平台还会补写 `PYTORCH_NPU_ALLOC_CONF` 等底层环境变量，见[昇腾运行时调优](ascend-runtime-and-tuning.md)）：

**第一道：派生校验后更新进程单例（`init_ascend_config`）**

Pydantic 构造完成后，工厂顺序执行 `derive_and_validate` 以及前置条件校验（`rl_config.apply`、`finegrained_tp_config`、`xlite_graph_config`）。全部通过且满足初始化完整性检查后，才顺序更新进程内 `_ASCEND_CONFIG` 与 `_INIT_VLLM_CONFIG`，并调用 `clear_enable_sp()` 清理派生的序列并行判断缓存。中途报错不会覆盖旧 `_ASCEND_CONFIG`，但派生步骤可能已经修改了传入的 `vllm_config`。运行中 `get_ascend_config()` 读取单例，`clear_ascend_config()` 清空单例并连带清空 SP 缓存；主初始化入口位于 `NPUPlatform.check_and_update_config` 与 `NPUWorker.__init__`。

例如序列并行已经接管 MoE 通信时，量化 All-Reduce 不会被调用，派生阶段会关闭 `quantized_all_reduce_config.enable`。工厂在应用 `rl_config` 前还会检查量化归约的前置条件。要配置流水线分块，见[动态分块流水线并行](dynamic-chunked-pp.md)。

**第二道：平台前置校验与角色改写（`NPUPlatform.check_and_update_config`）**

平台先规范睡眠后端，检查目标 DCP、DeepSeek V4.1 自适应验证等约束，完成量化检查与兼容修正后再调用 `init_ascend_config`。工厂返回后还会校验直接重载，再按[预填充与解码分离](pd-disaggregation.md)角色调整配置（见[NPU 平台](npu-platform.md#校验与改写怎样影响执行)）。

- **PD 分离角色改写**：在预填充节点（`kv_producer`）上开启 `recompute_scheduler_enable` 会被忽略并打告警——平台将 `False` 写回嵌套字典 `vllm_config.additional_config["scheduler_config"]["recompute_scheduler_enable"]`，供后续拉起的 Worker 重建配置时读到关闭值（不直接修改当前进程已建好的 `AscendConfig` 实例）；非 `producer` / `consumer` 角色开启则直接抛 `ValueError`。
- **进程内单例复用守卫**：同一进程再次调用 `init_ascend_config` 时，若已有完整单例、绑定同一 `vllm_config` 对象且 `refresh` 为假，就会直接复用旧实例、跳过重新构造（`rl_config.enabled` 为真或 `rl_config` 非字典会强制置 `refresh=True`）。仅原地修改 `additional_config` 字典而不传 `refresh=True` 不会触发重解析；取配置时单例为空或缺守卫属性则直接抛 `RuntimeError`。
- **可观测性热重载控制面**：工厂会在进入 Pydantic 前额外剥离 `5` 个 `runtime_*` 控制面键（`runtime_config`、`runtime_config_path`、`runtime_config_hot_reload`、`runtime_report_dir`、`runtime_dump_dir`）。其中 `runtime_config_hot_reload` 仅接受布尔值或 `0`/`1`（设为 `true` 时按固定 `3` 秒间隔轮询 `runtime_config.json`，传入旧版秒数等其他整数会抛 `ValueError`），它专服务运行期可观测守卫控制面，**不会热更 `AscendConfig` 主业务配置**。

## 现役 54 篇参数导览与退市键提醒

全站已按真实源码收敛出 **54 篇现役 `wiki/params/` 参数词条**，覆盖 `--additional-config` 各子域的核心旋钮，可按排查方向直达：

| 参数子域 | 典型现役参数词条（共 54 篇） | 主要适用场景 |
| --- | --- | --- |
| **图编译、融合与排布** | [ascend_compilation_config](../params/ascend-compilation-config-96a1ca690f23.md)、[xlite_graph_config](../params/xlite-graph-config-cd5386561912.md)、[ascend_warmup_config](../params/ascend-warmup-config-67c96ed9ab5c.md)、[enable_static_kernel](../params/enable-static-kernel-0a7b93dc8b97.md)、[fuse_norm_quant](../params/fuse-norm-quant-65db0ee6a4f3.md)、[enable_npugraph_ex](../params/enable-npugraph-ex-ffc890dd7afe.md)、[enable_super_kernel](../params/enable-super-kernel-ce990e186bfa.md)、[weight_nz_mode](../params/weight-nz-mode-b9cf06865b95.md)、[enable_mlapo](../params/enable-mlapo-e6204d2b22cd.md) | 静态图优化、Xlite 整图引擎、预热、归一化量化融合、权重分形 NZ 与 MLA 融合前处理 |
| **MoE、EPLB 与专家卸载** | [enable_force_eplb](../params/enable-force-eplb-b7ec3661121f.md)、[expert_offload_config](../params/expert-offload-config-5bf72137ecdd.md)、[enable_fused_mc2](../params/enable-fused-mc2-782bf6f2bf48.md)、[mc2_comm_alg](../params/mc2-comm-alg-c644846386be.md)、[enable_prefill_mc2](../params/enable-prefill-mc2-82966213202e.md)、[enable_shared_expert_dp](../params/enable-shared-expert-dp-e8a35741ca23.md)、[multistream_overlap_shared_expert](../params/multistream-overlap-shared-expert-8d7558953faf.md)、[combine_quant_mode](../params/combine-quant-mode-2a3f7cd47997.md) | 专家负载均衡、热点搜排、共享专家 DP、多流掩盖与 MC2 融合通信 |
| **KV 缓存、量化与外池** | [kvpp_config](../params/kvpp-config-0445bd352140.md)、[kv_trace](../params/kv-trace-7927dd9521ca.md)、[sparse_kv_offload_config](../params/sparse-kv-offload-config-81220056e53e.md)、[fp8_mode](../params/fp8-mode-cc9d1189e501.md)、[use_layerwise](../params/use-layerwise-b475778cd352.md)、[kv_pool_range_debug](../params/kv-pool-range-debug-83e8b165addd.md)、[store_port_base](../params/store-port-base-3f61bb2f7c15.md) | KV 池化、运行期访问跟踪、稀疏 KV 卸载、逐层传输与 FP8 模式切换 |
| **细粒度并行与通信量化** | [finegrained_tp_config](../params/finegrained-tp-config-05b83fcdcf7d.md)、[quantized_all_reduce_config](../params/quantized-all-reduce-config-3cc69e492011.md)、[enable_pcp_o_proj_weight_sharding](../params/enable-pcp-o-proj-weight-sharding-8528cf5af9c6.md)、[sfa_dcp_force_tmajor_restore](../params/sfa-dcp-force-tmajor-restore-6d9c266d3ece.md) | 细粒度 TP、AllReduce 通信量化与 PCP/DCP 权重切分 |
| **绑核、热重载与容错超时** | [enable_cpu_binding](../params/enable-cpu-binding-f0fbd89fe35b.md)、[rl_config](../params/rl-config-53bb8010d58c.md)、[runtime_config](../params/runtime-config-abb228bbf148.md)、[runtime_config_path](../params/runtime-config-path-e23e596c2a2e.md)、[runtime_config_hot_reload](../params/runtime-config-hot-reload-9c9ab794933a.md)、[npu_op_timeout_seconds](../params/npu-op-timeout-seconds-b0b26172f243.md)、[shared_engram](../params/shared-engram-31bf0d820403.md) | 绑核调度、RL 训推同步、可观测性 3 秒热重载、算子超时与 Engram 协同 |

> 常规环境中，`torchair_graph_config`、`ascend_scheduler`、`dp_allreduce_on_npu`、`profiling_chunk_config`、`dynamic_spec_config` 和 `b1_paged_verify_config` 都会被当作未知键拒收。不要把旧调度字段放到任意嵌套层级。

## 省略 JSON 时，怎样核对最终生效值

启动命令省略 `--additional-config` 仅表示未从 CLI JSON 显式传参，仍须逐级核对默认派生、环境兜底、平台角色改写与下游消费者条件（例如共享专家数据并行会刷新序列并行 `enable_sp` 判定，PD 角色会改写重算调度）。历史 GLM 双机教程未传 JSON 时的默认派生分支与通用 CLI 参数对照见[双机关键参数各管哪一步](glm-5-3-flash-two-node.md#关键参数各管哪一步)。

不确定某个开关该写进环境变量还是 `--additional-config`、或担心组合后被静默重置时，可将完整启动命令带入 [推理工作台](#/tools?preset=qwen3-30b-a3b&tp=4&ep=1) 实时校验 `extra="forbid"` 拒收、退役环境变量与平台静默覆写，也可结合 [核心启动参数](core-cli-params.md) 核对优先级与排雷清单。

## 常用部署配方与排障入口

以下两条单条 `vllm serve` 命令展示了符合 `v0.34.0` 强类型嵌套层级的规范写法（生产使用请替换为实际模型路径与并行度）：

**配方 1：标准 MoE 模型开启专家并行、兼容图模式与编译融合子配置**

```bash
vllm serve /models/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --gpu-memory-utilization 0.85 \
  --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
  --additional-config '{"ascend_compilation_config":{"enable_static_kernel":true,"fuse_norm_quant":true},"enable_cpu_binding":true,"weight_nz_mode":1}'
```

**配方 2：多卡 MoE 显式关闭 FlashComm1（先清空潜在环境变量兜底）并传入 Prefill MC2 与 EPLB 子配置**

```bash
unset VLLM_ASCEND_ENABLE_FLASHCOMM1 && vllm serve /models/Qwen3-30B-A3B \
  --tensor-parallel-size 8 \
  --enable-expert-parallel \
  --gpu-memory-utilization 0.85 \
  --additional-config '{"enable_flashcomm1":false,"enable_prefill_mc2":true,"eplb_config":{"load_collection_phase":"all"}}'
```

> 上述两条配方针对 `Qwen3-30B-A3B`（仅含路由专家、无共享专家）取 `--gpu-memory-utilization 0.85` 与 `--enable-expert-parallel` 以避开 `v0.34.0` 默认水位 `0.92` 下的图捕获期 OOM 风险；配方 1 同步显式传入 `--compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'`，将整图回放限于解码。分段模式会保留静态核设置。若部署含共享专家的 MoE 模型（如 DeepSeek-V2/V3 系列），再按需叠加 `"multistream_overlap_shared_expert":true`。

上线前可用 [推理工作台](#/tools) 一键扫描 `--additional-config` 嵌套层级与版本退市键冲突；遇到「开关写了却没效果」或升级回归时，按进程保留最终配置、安装路径与实际执行路径核对（配置已开启、功能实际触发、指标改善是三次独立核对，详见[版本与配置回归](inference-troubleshooting.md#版本与配置回归同一命令不等于同一路径)）。

## 配置覆写与启动校验报错核对

按「静默生效与角色覆写 → 进程缓存与哈希时机 → 启动期异常硬拦截」的排查顺序，高频配置问题与处置方式汇总如下：

| 症状 / 高频踩坑 | 真实根因与边界条件（`v0.34.0` 主基线） | 排查顺序与处置方式 |
| --- | --- | --- |
| **写了 `enable_flashcomm1: false` 依然生效** | 容器或终端遗留 `VLLM_ASCEND_ENABLE_FLASHCOMM1=1` / `true`，`derive_and_validate` 对两路做逻辑或（`or`） | 先检查进程实际 `env`，`unset` 该环境变量后重启服务 |
| **传了旧环境变量（如 `VLLM_ASCEND_ENABLE_NZ`）毫无效果** | 旧版兼容环境变量已从 `envs.py` 退役并收归 `--additional-config` JSON 字段 | 改为在 JSON 中传对应键（如 `weight_nz_mode`、`enable_mlapo`、`enable_fused_mc2`、`msmonitor_use_daemon`） |
| **在 P 节点开重算调度无效果** | `NPUPlatform` 对 `kv_producer` 打告警并把字典里 `recompute_scheduler_enable` 静默写回 `False` | 仅在 PD 分离的 D 节点（`kv_consumer`）开启重算调度 |
| **修改终端 `export` 或原地改字典后配置没变** | `_ASCEND_CONFIG` 构造完即定型；同一 `VllmConfig` 命中缓存会跳过重建 | 重启服务，或在编程调用中传 `refresh=True` 强制重解析 |
| **改了一个无关 JSON 键后首次启动变慢** | 非空 `--additional-config` 整段参与 `VllmConfig.compile_factors()`，触发默认编译缓存换目录（不删旧产物） | 属预期行为，固定生产 JSON 键集合以复用编译缓存 |
| **启动报 `Extra inputs are not permitted`（`ValidationError`）** | 子配置键误放到顶层、拼错键名或传了退市键（`torchair_graph_config` / `ascend_scheduler` / `dp_allreduce_on_npu` 或 `v0.34+` 的 `profiling_chunk_config`），被 `extra="forbid"` 拒收 | 对照当前版本 `ascend_config.py` 核对嵌套层级；注意装有 `vllm_omni` 时未知顶层键仅打告警不报错 |
| **抛出 `RuntimeError: Ascend config is not initialized`** | 调用 `get_ascend_config()` 时进程内单例为空或未通过完整性守卫 | 属进程初始化时机错误（并非 JSON 语法或字段错），确认已先执行 `init_ascend_config` |
| **派生或平台阶段抛 `ValueError`** | 角色不支持重算调度、MoE 直接重载与融合 MC2 冲突，或热重载开关传了非 0/1 整数 | 按错误信息核对角色、加载方式与字段类型 |

## 对照源码

### 源码位置

- 上游传入的非空 `additional_config` 字典进入 `compile_factors` [C3]。
- `AscendConfig` 声明字段、校验 FlashComm1 并处理序列并行互斥[C4]。工厂过滤运行期控制键和四个兼容键，成功后才发布单例并清除缓存[C5]。环境表和消费者分别见[C6][C10]。
- 核对平台调用顺序[C7]、PD 角色改写[C8]。`EplbConfig` 的采集阶段只接受 `all`、`prefill` 和 `decode` [C15]。
