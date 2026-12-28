---
id: ascend-config-system
title: Ascend 配置：三个地方能写，哪个值真的生效
type: feature
legacyAnchors:
  落到-glm-双机一个-json-键都没传: 省略-json-时怎样核对最终生效值
  复杂异构实战对照glm-双机为何一个-json-键都没传: 省略-json-时怎样核对最终生效值
  v0300-与-main-的严格校验与环境变量收口: 解析完还会被改写生效值不是你写的值
  怎么开: 常用部署配方与排障入口
  常见误解: 配置覆写与启动校验报错核对
  生产边界与防坑速查表: 配置覆写与启动校验报错核对
summary: >-
  昇腾推理开关分散在通用命令行参数、--additional-config JSON 与环境变量三个入口，本页以 v0.30.0 主基线讲清 Pydantic 严格解析、进程单例缓存、平台角色改写与四版本收口演进。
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
  - 'vllm@ced6857a:vllm/config/vllm.py#L430-L569'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L562-L763'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1795-L1951'
  - 'vllm-ascend@c09d3e20:vllm_ascend/envs.py#L38-L103'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L307-L540'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1454-L1484'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L140-L165'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L1071-L1105'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/__init__.py#L35-L55'
  - >-
    raw:sha256-e33d10f727ae241a4c63517340397bd46f2b5da6eed35c991c5eb541a6ca79a9.md#L1-L1264
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/release_notes.md#L2088-L2100'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/release_notes.md#L609-L615'
verified:
  - releases/v0.30.0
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
updated: '2026-12-12'
origin: gap
rawSources:
  - >-
    raw/sha256-1d32b572cfa7effcf6bc2b6876b3b8d672a41e7c59caf52ef95d8903f1aa02f7.md
  - >-
    raw/sha256-e33d10f727ae241a4c63517340397bd46f2b5da6eed35c991c5eb541a6ca79a9.md
---

启动一条 `vllm serve` 命令时，同一个昇腾特性往往看似能在命令行参数、`--additional-config` JSON 或操作系统环境变量中配置。进程内实际供 Worker、调度器和算子读取的是 `AscendConfig` 对象：它借助 Pydantic 把 JSON 拆成多组强类型子配置并写入进程级单例缓存，随后还要穿过派生校验、平台角色改写与下游消费者判断，才能定下运行时真正生效的值。

## 同一个开关，为什么有三个地方可以写

启动命令要交代跑什么模型、开多大并行、每步处理多少 token 及显存占用比例。在 `v0.30.0` 主基线下，三路输入各走各的通道：

- **命令行通用参数**：上游 vLLM 正式声明的选项（如 `--tensor-parallel-size`、`--gpu-memory-utilization`），解析后写入 `VllmConfig` 的各子配置；拼错参数名会当场启动失败。平台钩子 `pre_register_and_update` 还会把 `ascend` 注入 `--quantization` 的合法候选。
- **`--additional-config` JSON 容器**：上游留给硬件插件的不透明字典——上游不解释里面的昇腾键，只在计算编译缓存摘要（`compute_hash`）时把非空字典整段纳入，少数后端选择键（如 GDN / KDA 预填充与解码后端键）也由上游写入。以 `Qwen3-8B` / `Qwen3-30B-A3B` 开启序列并行通信（`enable_flashcomm1` 默认关）或静态内核（`enable_static_kernel` 默认关，而同组归一化量化融合 `fuse_norm_quant` 默认已开）为例：
  ```bash
  --additional-config '{"ascend_compilation_config":{"enable_static_kernel":true},"enable_flashcomm1":true}'
  ```
- **环境变量**：`vllm_ascend/envs.py` 在 `v0.30.0` 维护着 `14` 条环境变量表（含 `DYNAMIC_EPLB`，直到 `v0.34.0` 才移出该表），每次属性访问都会经 `__getattr__` 现读当前进程的 `os.environ`。此外还有极早期代码（如 `patch/platform/__init__.py`）在 `AscendConfig` 尚未初始化前直接调 `os.getenv` 读取表外变量（如 `EXPERT_MAP_RECORD`）或抢先直读 `DYNAMIC_EPLB`，以及由底层 TorchNPU / CANN 直接消费的任务队列与内存分配变量（详见[昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md)）。

进入逐层拆解前，先用下面这张全链路架构图总览三段主干：**顶部**是 CLI、JSON 与环境变量三路入口；**下左**是 `init_ascend_config` 工厂剥离旧键、Pydantic `extra="forbid"` 严检、`derive_and_validate` 派生与退市键拦截；**下右**是原子发布的进程级单例 `_ASCEND_CONFIG` 与 `NPUPlatform.check_and_update_config` 的 PD 角色改写：

```wiki-diagram
file: ascend-config-system-fig-pydantic-flow
```

顺着上图可以看到清晰的演进方向：`vllm-ascend` 持续把零散环境变量收口回 `--additional-config` 强类型 schema，让拼写错误在构造期就被当场拦下；而直接读环境变量的路径绕过 `AscendConfig`，排查时要顺着具体消费者找。

## 为什么不合成一路，代价是什么

昇腾开关不全部做成上游 CLI 参数，是为了在不修改 vLLM 参数解析器的前提下独立发版。代价是**平台键的嵌套层级与组合约束都必须由插件自己把关**，且 JSON 内容仍须可序列化、可算哈希。保留环境变量则源于两项时机约束：一是全局 patch 在解析 CLI 参数阶段就已导入，早于 `AscendConfig` 构造（如动态 EPLB 必须靠环境变量触发，见[进程边界与补丁](engine-processes.md#进程怎么摆直接决定要打哪些补丁)）；二是算子编译期的构建开关与在线服务无关。

| 入口 | 谁负责解释键名 | 拼错名字会怎样（`v0.30.0` 主基线） |
| --- | --- | --- |
| **命令行通用参数** | 上游 vLLM 解析器 | 直接报错，服务无法启动 |
| **`--additional-config` JSON** | `vllm-ascend`（少数键归上游） | 进入重新构造且未被工厂提前消费或 `vllm_omni` 过滤的未知键，由 Pydantic `extra="forbid"` 当场拒收 |
| **环境变量** | 具体消费者或配置兜底逻辑 | 拼错通常无统一报错，且可能存在表外直读 |

需要分清两件事：`extra="forbid"` 只拒绝未声明的键名，并不禁止 Pydantic 的常规类型转换（布尔字段仍由 `TypeAdapter(bool).validate_python` 解析兼容值）；并且如果同一 `VllmConfig` 命中了进程内单例缓存（未触发 `refresh` 或 `rl_config.enabled` 重建），工厂会直接复用旧实例，不会重跑校验。

三路并存还有两项隐性成本：一是**非空 `--additional-config` 整段参与编译缓存 hash**，改动看似无关的键也可能让默认编译缓存目录换名（不会主动删旧产物）；二是**旧环境变量持续退役**，分形排布（NZ）、融合注意力投影（MLAPO）、矩阵乘通信融合（MC2）与监控守护等旧变量均已收归 JSON，只留少数例外兜底。

## JSON 进来以后被拆成什么

在 `v0.30.0` 中，`init_ascend_config` 工厂会先剥离 `5` 个兼容的顶层旧调度键（`enable_balance_scheduling`、`recompute_scheduler_enable`、`short_request_first_config`、`profiling_chunk_config`、`batch_job_sched_config`）转交 `scheduler_config`，并消费控制标志 `refresh`；若环境装有 `vllm_omni`，未知顶层键会先打告警再被过滤（子配置内错键照样报错）。余项送入带 `extra="forbid"` 的 Pydantic 数据类，按职责拆成 **12 组子配置字段**与若干顶层开关：

| 子配置字段名 | 负责什么 |
| --- | --- |
| `ascend_compilation_config` | 图编译期融合 pass（如将归一化与量化融合成单算子，默认开启） |
| `ascend_fusion_config` | 运行期融合算子开关（如 MoE 分组矩阵乘、SwiGLU 激活与量化融合） |
| `ascend_warmup_config` | 启动预热开关（`v0.30.0` 两项默认 `false`） |
| `scheduler_config` | 昇腾扩展调度配置（收拢均衡调度、重算调度、短请求优先、批作业与 profiling 分块） |
| `finegrained_tp_config` | 细粒度张量并行，为输出投影、词嵌入与 `lm_head` 单独设并行度（见[细粒度 TP](fine-grained-tp.md)） |
| `eplb_config` | 专家负载均衡，统计专家热度并调整分布（见 [EPLB](eplb.md)） |
| `xlite_graph_config` | Xlite 轻量整图执行引擎配置 |
| `rejection_sampler_config` | 投机解码拒绝采样选项（见[投机解码](speculative-decoding.md)） |
| `rl_config` / `dynamic_spec_config` | 强化学习权重同步与训推一致性、动态投机解码配置 |
| `sparse_kv_offload_config` / `kvpp_config` | 稀疏 KV 卸载（注解 `Any`、工厂预构造）与 [KVPP](kvpp.md)（用户写顶层 `enable_kvpp`，工厂派生） |

**层级决定谁能读到。** 子配置只读取属于自己那一层的字典：把子配置键误写在顶层会被 `extra="forbid"` 当场拦下，顶层键与子配置同名键也不等价。拆解结果缓存在进程级模块变量 `_ASCEND_CONFIG` 中：`spawn` 拉起的新进程各自初始化，`fork` 虽继承分叉瞬间状态但后续修改互不可见（边界见[引擎三进程边界](engine-processes.md#补丁和配置为什么要每个进程各做一遍)）。[Patch 系统](ascend-patch-system.md)改的是模块符号指向，发生得比配置构造更早，两件事不能混为一谈。

## 三路撞在一起时，谁说话

同一开关同时出现在 JSON 与环境变量里时，早期手写版本与 `v0.30.0+` 会给出**截然相反的结果**。把同一组冲突输入 `JSON=false` 与 `VLLM_ASCEND_ENABLE_FLASHCOMM1=1` 送入两代解析流水线，再追到单例发布、平台改写与消费者判定，全链路如下：

```wiki-diagram
file: ascend-config-fig-two-gen-precedence
```

在 `v0.30.0` 主基线下，用户输入按三条规则收敛：

1. **绝大多数开关只认 `--additional-config` JSON**：进入重新构造时写则取值、缺省走默认，未声明键名直接由 `extra="forbid"` 拦截。
2. **唯一保留的环境变量兜底（`VLLM_ASCEND_ENABLE_FLASHCOMM1`）**：派生函数 `derive_and_validate` 校验 JSON 的 `enable_flashcomm1` 后，再与该环境变量（去空白转小写后仅 `"1"` / `"true"` 为真）做**逻辑或（`or`）**合并，并联动 DSA-CP、SP MoE 与稠密模型序列并行判定。环境变量已开启时，JSON 写 `false` 盖不掉它。
3. **无 JSON 对应键的环境变量**：直接由对应消费者读取（如构建期变量或全局 patch 阶段的 EPLB 变量）。

**缓存与懒读的时机边界**：写入 `_ASCEND_CONFIG` 的字段在构造完成那一刻定型；`envs.py` 则在每次属性访问时现读当前进程的 `os.environ`。在终端重新 `export` 环境变量不会改动已运行的进程，修改配置必须重启服务并核对启动日志。

## 解析完还会被改写：生效值不是你写的值

拿到解析后的字段值，还不等于运行时真正生效的值——落地前还要穿过两道关卡（校验收尾阶段平台还会补写 `PYTORCH_NPU_ALLOC_CONF` 等底层环境变量，见[昇腾运行时调优](ascend-runtime-and-tuning.md)）：

**第一道：派生校验后更新进程单例（`init_ascend_config`）**

Pydantic 构造完成后，工厂顺序执行 `derive_and_validate` 以及前置条件校验（`rl_config.apply`、`finegrained_tp_config`、`xlite_graph_config`）。全部通过且满足初始化完整性检查后，才顺序更新进程内 `_ASCEND_CONFIG` 与 `_INIT_VLLM_CONFIG`，并调用 `clear_enable_sp()` 清理派生的序列并行判断缓存。中途报错不会覆盖旧 `_ASCEND_CONFIG`，但派生步骤可能已经修改了传入的 `vllm_config`。运行中 `get_ascend_config()` 读取单例，`clear_ascend_config()` 清空单例并连带清空 SP 缓存；主初始化入口位于 `NPUPlatform.check_and_update_config` 与 `NPUWorker.__init__`。

以 `profiling_chunk_config` 为例：在 `v0.30.0` 开启要求流水线并行 `PP > 1` 且与均衡调度互斥；最小块大于每步 token 预算时会被自动裁至预算值；即便未开启，传入的 `min_chunk`、`smooth_factor`、`max_fit_chunk` 仍须通过范围检查（`v0.34.0+` 已彻底移除该配置项，详见**文末「对照源码 · [版本差异](#版本差异)」**）。

**第二道：平台前置校验与角色改写（`NPUPlatform.check_and_update_config`）**

平台先运行 `7` 个前置校验（runner、indexer-PP、routing replay、PCP/DCP、draft DCP、parallel、engram）以及量化检查与 `_fix_incompatible_config`，再调 `init_ascend_config`，随后按 [PD 分离](pd-disaggregation.md)角色改写部分开关（完整校验族见 [NPU 平台](npu-platform.md#校验与改写怎样影响执行)）：

- **PD 分离角色改写**：在预填充节点（`kv_producer`）上开启 `recompute_scheduler_enable` 会被忽略并打告警——平台将 `False` 写回嵌套字典 `vllm_config.additional_config["scheduler_config"]["recompute_scheduler_enable"]`，供后续拉起的 Worker 重建配置时读到关闭值（不直接修改当前进程已建好的 `AscendConfig` 实例）；非 `producer` / `consumer` 角色开启则直接抛 `ValueError`。
- **进程内单例复用守卫**：同一进程再次调用 `init_ascend_config` 时，若已有完整单例、绑定同一 `vllm_config` 对象且 `refresh` 为假，就会直接复用旧实例、跳过重新构造（`rl_config.enabled` 为真或 `rl_config` 非字典会强制置 `refresh=True`）。仅原地修改 `additional_config` 字典而不传 `refresh=True` 不会触发重解析；取配置时单例为空或缺守卫属性则直接抛 `RuntimeError`。
- **可观测性热重载控制面（`v0.32.0rc+`）**：从 `v0.32.0rc` 起，工厂会在进入 Pydantic 前额外剥离 `5` 个 `runtime_*` 控制面键（`runtime_config`、`runtime_config_path`、`runtime_config_hot_reload`、`runtime_report_dir`、`runtime_dump_dir`）。其中 `runtime_config_hot_reload` 仅接受布尔值或 `0`/`1`（设为 `true` 时按固定 `3` 秒间隔轮询 `runtime_config.json`，传入旧版秒数等其他整数会抛 `ValueError`），它专服务运行期可观测守卫控制面，**不会热更 `AscendConfig` 主业务配置**。四版本子配置扩张与 `envs.py` 减法节奏详见**上方版本切片**。

## 现役 45 篇参数导览与退市键提醒

全站已按真实源码收敛出 **45 篇现役 `wiki/params/` 参数词条**，覆盖 `--additional-config` 各子域的核心旋钮，可按排查方向直达：

| 参数子域 | 典型现役参数词条（共 45 篇） | 主要适用场景 |
| --- | --- | --- |
| **图编译、融合与排布** | [enable_static_kernel](../params/enable-static-kernel-0a7b93dc8b97.md)、[fuse_norm_quant](../params/fuse-norm-quant-65db0ee6a4f3.md)、[enable_npugraph_ex](../params/enable-npugraph-ex-ffc890dd7afe.md)、[enable_super_kernel](../params/enable-super-kernel-ce990e186bfa.md)、[weight_nz_mode](../params/weight-nz-mode-b9cf06865b95.md)、[enable_mlapo](../params/enable-mlapo-e6204d2b22cd.md) | 静态图优化、归一化量化融合、权重分形 NZ 与 MLA 融合前处理 |
| **MoE、EPLB 与专家卸载** | [enable_force_eplb](../params/enable-force-eplb-b7ec3661121f.md)、[expert_offload_config](../params/expert-offload-config-5bf72137ecdd.md)、[enable_fused_mc2](../params/enable-fused-mc2-782bf6f2bf48.md)、[multistream_overlap_shared_expert](../params/multistream-overlap-shared-expert-8d7558953faf.md)、[combine_quant_mode](../params/combine-quant-mode-2a3f7cd47997.md) | 专家负载均衡、热点搜排、多流掩盖与 MC2 融合通信 |
| **KV 缓存、量化与外池** | [kvpp_config](../params/kvpp-config-0445bd352140.md)、[fp8_mode](../params/fp8-mode-cc9d1189e501.md)、[use_layerwise](../params/use-layerwise-b475778cd352.md)、[kv_pool_range_debug](../params/kv-pool-range-debug-83e8b165addd.md)、[store_port_base](../params/store-port-base-3f61bb2f7c15.md) | KV 池化、逐层传输、FP8 模式切换与范围传输审计 |
| **细粒度并行与通信量化** | [finegrained_tp_config](../params/finegrained-tp-config-05b83fcdcf7d.md)、[quantized_all_reduce_config](../params/quantized-all-reduce-config-3cc69e492011.md)、[enable_pcp_o_proj_weight_sharding](../params/enable-pcp-o-proj-weight-sharding-8528cf5af9c6.md)、[sfa_dcp_force_tmajor_restore](../params/sfa-dcp-force-tmajor-restore-6d9c266d3ece.md) | 细粒度 TP、AllReduce 通信量化与 PCP/DCP 权重切分 |
| **绑核、热重载与容错超时** | [enable_cpu_binding](../params/enable-cpu-binding-f0fbd89fe35b.md)、[runtime_config](../params/runtime-config-abb228bbf148.md)、[runtime_config_hot_reload](../params/runtime-config-hot-reload-9c9ab794933a.md)、[npu_op_timeout_seconds](../params/npu-op-timeout-seconds-b0b26172f243.md)、[shared_engram](../params/shared-engram-31bf0d820403.md) | 绑核调度、可观测性 3 秒热重载、算子超时与 Engram 协同 |

> **历史退市键提醒**：早期脚本中常见的 `torchair_graph_config`（已由 `aclgraph` 替代）、`ascend_scheduler`（已由 `scheduler_config` 收拢）以及 `dp_allreduce_on_npu` 均已在 `v0.30.0` 前彻底移除；`profiling_chunk_config` 与 `dynamic_spec_config` 亦在 `v0.34.0+` 移出。把这些旧键继续传进 `--additional-config` 会被 Pydantic `extra="forbid"` 在启动期当场拦截。

## 省略 JSON 时，怎样核对最终生效值

启动命令省略 `--additional-config` 仅表示未从 CLI JSON 显式传参，仍须逐级核对默认派生、环境兜底、平台角色改写与下游消费者条件（例如共享专家数据并行会刷新序列并行 `enable_sp` 判定，PD 角色会改写重算调度）。历史 GLM 双机教程未传 JSON 时的默认派生分支与通用 CLI 参数对照见[双机关键参数各管哪一步](glm-5-3-flash-two-node.md#关键参数各管哪一步)。

不确定某个开关该写进环境变量还是 `--additional-config`、或担心组合后被静默重置时，可将完整启动命令带入 [推理工作台](#/tools?preset=qwen3-30b-a3b&tp=4&ep=1) 实时校验 `extra="forbid"` 拒收、退役环境变量与平台静默覆写，也可结合 [核心启动参数](core-cli-params.md) 核对优先级与排雷清单。

## 常用部署配方与排障入口

以下两条单条 `vllm serve` 命令展示了符合 `v0.30.0` 强类型嵌套层级的规范写法（生产使用请替换为实际模型路径与并行度）：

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
  --additional-config '{"enable_flashcomm1":false,"enable_prefill_mc2":true,"eplb_config":{"dynamic_eplb":false}}'
```

> 上述两条配方针对 `Qwen3-30B-A3B`（仅含路由专家、无共享专家）取 `--gpu-memory-utilization 0.85` 与 `--enable-expert-parallel` 以避开 `v0.30.0` 默认水位 `0.92` 下的图捕获期 OOM 风险；配方 1 同步显式传入 `--compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'`（或 `PIECEWISE`），是因为默认 `FULL_AND_PIECEWISE` 会在 `platform.py` 中静默关闭 `enable_static_kernel`。若部署含共享专家的 MoE 模型（如 DeepSeek-V2/V3 系列），再按需叠加 `"multistream_overlap_shared_expert":true`。

上线前可用 [推理工作台](#/tools) 一键扫描 `--additional-config` 嵌套层级与版本退市键冲突；遇到「开关写了却没效果」或升级回归时，按进程保留最终配置、安装路径与实际执行路径核对（配置已开启、功能实际触发、指标改善是三次独立核对，详见[版本与配置回归](inference-troubleshooting.md#版本与配置回归同一命令不等于同一路径)）。

## 配置覆写与启动校验报错核对

按「静默生效与角色覆写 → 进程缓存与哈希时机 → 启动期异常硬拦截」的排查顺序，高频配置问题与处置方式汇总如下：

| 症状 / 高频踩坑 | 真实根因与边界条件（`v0.30.0` 主基线） | 排查顺序与处置方式 |
| --- | --- | --- |
| **写了 `enable_flashcomm1: false` 依然生效** | 容器或终端遗留 `VLLM_ASCEND_ENABLE_FLASHCOMM1=1` / `true`，`derive_and_validate` 对两路做逻辑或（`or`） | 先检查进程实际 `env`，`unset` 该环境变量后重启服务 |
| **传了旧环境变量（如 `VLLM_ASCEND_ENABLE_NZ`）毫无效果** | 旧版兼容环境变量已从 `envs.py` 退役并收归 `--additional-config` JSON 字段 | 改为在 JSON 中传对应键（如 `weight_nz_mode`、`enable_mlapo`、`enable_fused_mc2`、`msmonitor_use_daemon`） |
| **在 P 节点开重算调度无效果** | `NPUPlatform` 对 `kv_producer` 打告警并把字典里 `recompute_scheduler_enable` 静默写回 `False` | 仅在 PD 分离的 D 节点（`kv_consumer`）开启重算调度 |
| **修改终端 `export` 或原地改字典后配置没变** | `_ASCEND_CONFIG` 构造完即定型；同一 `VllmConfig` 命中缓存会跳过重建 | 重启服务，或在编程调用中传 `refresh=True` 强制重解析 |
| **改了一个无关 JSON 键后首次启动变慢** | 非空 `--additional-config` 整段参与 `VllmConfig.compute_hash()`，触发默认编译缓存换目录（不删旧产物） | 属预期行为，固定生产 JSON 键集合以复用编译缓存 |
| **启动报 `Extra inputs are not permitted`（`ValidationError`）** | 子配置键误放到顶层、拼错键名或传了退市键（`torchair_graph_config` / `ascend_scheduler` / `dp_allreduce_on_npu` 或 `v0.34+` 的 `profiling_chunk_config`），被 `extra="forbid"` 拒收 | 对照当前版本 `ascend_config.py` 核对嵌套层级；注意装有 `vllm_omni` 时未知顶层键仅打告警不报错 |
| **抛出 `RuntimeError: Ascend config is not initialized`** | 调用 `get_ascend_config()` 时进程内单例为空或未通过完整性守卫 | 属进程初始化时机错误（并非 JSON 语法或字段错），确认已先执行 `init_ascend_config` |
| **派生或平台阶段直接抛 `ValueError`** | `profiling_chunk_config` 不满足 `PP > 1` / 与均衡调度互斥 / 越界；非 PD 角色开启 `recompute_scheduler_enable`；或 `v0.32.0rc+` 给 `runtime_config_hot_reload` 传非 `0/1` 整数 | 按异常信息修正角色、并行度或字段类型后再启动 |

## 对照源码

### 源码位置

- **四版本演进对照**：`v0.30.0` → `v0.32.0rc`（`envs.py` 减至 `12` 条、新增 `runtime_config` 热重载控制面与 `b1_paged_verify_config`）→ `v0.34.0`（移出 `DYNAMIC_EPLB` 至 `11` 条、移出 `profiling_chunk_config` / `dynamic_spec_config`、新增 `quantized_all_reduce_config` / `expert_offload_config` / `shared_engram`）→ `main`（收口 `15` 项子配置、新增 `operator_timeout_ms` / `npu_op_timeout_seconds`）的逐项变化见**上方版本切片**。
- **上游容器与 Hash（`vllm@ced6857a`）**：`--additional-config` CLI 注册与内部写键见 `vllm/engine/arg_utils.py#L1730-L1736`[C1]（内部写键见同文件 `#L2625-L2650`）；不透明容器与 `compute_hash` 纳入规则见 `vllm/config/vllm.py#L430-L569`[C3]。
- **Pydantic 解析、派生与进程单例（`vllm-ascend@c09d3e20`）**：`AscendConfig` `ConfigDict(extra="forbid")`、`12` 组子配置与 `derive_and_validate`（`VLLM_ASCEND_ENABLE_FLASHCOMM1` 逻辑或兜底）见 `vllm_ascend/ascend_config.py#L562-L763`[C4]；`init_ascend_config` 工厂剥离旧键、`vllm_omni` 顶层过滤、`_ASCEND_CONFIG` 单例守卫（未初始化抛 `RuntimeError`[!]）、`get_ascend_config` 与 `clear_ascend_config` 见 `vllm_ascend/ascend_config.py#L1795-L1951`[C5]；`enable_sp` 消费者覆写见 `vllm_ascend/utils.py#L1071-L1105`[C10]。
- **环境变量表、平台改写与退市记录（`vllm-ascend@c09d3e20`）**：`envs.py` `14` 条环境变量表（`3` 条带 `VLLM_ASCEND_` 前缀）与懒读 `__getattr__` 见 `vllm_ascend/envs.py#L38-L103`[C6]；平台注入 `ascend` 量化候选与 `check_and_update_config` 7 项前置校验顺序见 `vllm_ascend/platform.py#L307-L540`[C7]；PD `kv_producer` 重算调度改写与非 PD 抛 `ValueError` 见 `vllm_ascend/platform.py#L1116-L1146`[C8]；全局平台 patch 直读 `os.getenv`（含表外 `EXPERT_MAP_RECORD` 及早期抢先直读 `DYNAMIC_EPLB`，后者直至 `v0.34.0` 才移出 `envs.py`）见 `vllm_ascend/patch/platform/__init__.py#L35-L55`[C11]；Worker 侧 `init_ascend_config` 调用见 `vllm_ascend/worker/worker.py#L140-L165`。离线核验底稿见快照[S12]；`torchair_graph_config`、`ascend_scheduler` 与 `dp_allreduce_on_npu` 退市记录见官方发布说明[S13][S14]。
- **口径与实测边界**：子配置 `12` 组、环境变量 `14` 条（`3` 条带前缀）、`7` 个前置校验及全站现役 `45` 篇参数词条均按 `v0.30.0` 钉死源码与当前仓内页面实点[D]；省略 JSON 仅证明未从 CLI 覆盖，本页不涉及也未编造 `Ascend 910B3` 端到端性能实测，最终生效值与收益仍须结合目标模型启动日志与实机压测核对[I]。
