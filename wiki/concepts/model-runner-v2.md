---
id: model-runner-v2
title: Model Runner V2：常驻设备缓冲、异步调度与从可选到统一的执行引擎演进
type: concept
legacyAnchors:
  v0300-按需开启-vs-main-彻底统一: 四版本演进从-v0300-可选v0320rc-默认到-v0340-彻底统一
  怎么开与如何核验: 启动配方与日志核验
  常见误解: 特性门控旧变量冲突与跨版升级核对
  生产边界与防坑速查表: 特性门控旧变量冲突与跨版升级核对
summary: >-
  Model Runner V2 把每步状态从主机重排迁往固定请求行与常驻设备缓冲：以 AscendInputBuffers 预留步内切片空间、用 UVA 承载请求历史 token 编号并按索引异步收集，模块化承接 PCP 与上游控面 EPLB；v0.30.0 按环境变量开启，v0.32.0rc 切为默认并留 V1 兜底，v0.34.0 起物理移除 V1 统一为唯一路径。
aliases:
  - MRV2
  - NPUModelRunnerV2
  - VLLM_USE_V2_MODEL_RUNNER
  - AscendInputBuffers
  - AscendRequestState
  - AscendPCPManager
  - AscendEPLBController
  - apply_v2_model_runner_config_patch
chapters:
  - '03'
order: 42
sources:
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L193-L195'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L509-L517'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L698-L735'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_use_v2_model_runner.py#L18-L49'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/model_runner.py#L135-L170'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/model_runner.py#L349-L393'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/model_runner.py#L789-L845'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/input_batch.py#L29-L85'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/states.py#L24-L46'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/block_table.py#L29-L60'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/pcp_manager.py#L44-L70'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/eplb.py#L20-L70'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_eplb.py#L214-L249'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L952-L1017'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1075-L1085'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1636-L1658'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L371-L375'
  - 'vllm@ced6857a:vllm/config/vllm.py#L674-L724'
  - 'vllm@ced6857a:vllm/v1/worker/gpu/input_batch.py#L19-L41'
  - 'vllm@ced6857a:vllm/v1/worker/gpu/states.py#L9-L51'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/model_runner_v2_eplb.md#L16-L90'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/release_notes.md#L219-L220'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: npu-model-runner
    kind: variant-of
    note: MRV2 是第一代单体 NPUModelRunner（MRV1）的模块化换代实现，用常驻设备缓冲替代每步宿主重排，v0.34.0+ 已彻底收敛至本页架构
  - to: prepare-inputs-flow
    kind: builds-on
    note: V1 在宿主侧组装输入批与注意力元数据的逐项步骤见该页，本页展开 V2 常驻缓冲的替代路径
  - to: async-scheduling
    kind: builds-on
    note: 异步调度让主机提前准备下一步，本页说明为什么动态分块流水并行配异步调度必须建立在 MRV2 之上
  - to: context-parallel
    kind: builds-on
    note: 理解 PCP 预填充上下文并行的序列切分原理后，回看本页的 AscendPCPManager 局部与全局批映射
  - to: eplb
    kind: builds-on
    note: 专家负载均衡策略与搬迁参数见该页，本页划清 MRV1 环境变量控面与 MRV2 上游控制面的互斥边界
contradicts: []
updated: '2026-12-07'
---

**Model Runner V2（简称 MRV2）**是 vLLM 与 `vllm-ascend` 新一代**单卡模型运行器**，用来替代把全部职责塞进单个大文件的第一代运行器（Model Runner V1，简称 MRV1）。它住在每张昇腾芯片（NPU）的设备执行角色 `Worker` 里，专门负责拼输入、跑前向与采样（不同于引擎核心 `EngineCore` 里跨卡广播计划的 `Executor`）。高并发把单步计算压到毫秒级后，旧版每步仍要在主机 CPU 的持久批次上维护紧凑行序并串行组装输入数组拷往 NPU，这部分主机准备耗时很容易反超计算本身。MRV2 改走**「固定状态行、预留常驻缓冲、按索引取行」**：请求在存活期内占住固定行（例如请求 A 住第 7 行、C 住第 2 行，见 [V2 索引收集示意](npu-model-runner.md#model-runner-v2-为什么要重新组织状态)），每步只需按实际顺序索引（如 `[2, 7]`）读取并写入预分配好的设备缓冲。

用一个单机张量并行（TP，把单层矩阵按列/行切给多张卡协同计算）`TP=4` 跑 **`Qwen3-8B`** 的教学示意例子体会差别：假设 4 条在途请求进入逐词生成（Decode）阶段，本步各算 1 个切词单元（token），共 4 个输入位置。旧版 MRV1 虽已用持久批次做增量更新、异步复用与块表重叠拷贝，但仍要在 CPU 上维护紧凑行序并串行组装本步 4 个位置的编号、位置与增量块表视图经主机到设备（**H2D**）拷贝送往 NPU。换成 MRV2 后，输入张量与块表基表在启动期就已常驻 NPU：CPU 每步只更新变动的序列长度计数、把本步请求行映射索引（`idx_mapping`）经 `async_copy_to_gpu` 异步拷上卡，再由设备侧轻量核就地填好前 4 格有效区间；只要满足静态图（[ACL Graph](acl-graph.md)）回放门控，就能直接沿固定显存地址回放。注意：**V1 与 V2 端到端吞吐、延迟与准备耗时对比暂无本站 `Ascend 910B3` 真机实测**（[Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)仅收录了 PD 传输器 **`MooncakeConnectorV2`** 拒绝 `kv_both` 双角色的报错标本，请勿把传输器 V2 与本页模型运行器 MRV2 混为一谈）。

## 为什么需要从 MRV1 演进到 MRV2？

先对照同一轮生成步在两代运行器里的工程分工。在 [NPUModelRunner](npu-model-runner.md)（MRV1）中，数千行逻辑集中在单体文件 `vllm_ascend/worker/model_runner_v1.py`：`NPUModelRunner` 先通过自身的 `_update_states` 增量同步 CPU 侧持久批次 `NPUInputBatch`（V1 主机侧持久批次表），再在 `_prepare_inputs` 组装本步输入编号、位置并按需拷贝块表增量视图送往 NPU（见[准备输入](prepare-inputs-flow.md)）。一旦叠加预填充上下文并行（**PCP**，把长提示词切到多卡并行预填充）、专家并行负载均衡（**EPLB**，按专家热度动态搬迁混合专家 MoE 权重副本）或混合状态模型，所有特判都得挤进同一个巨型类。

MRV2 为缩小与上游两仓的代码分叉，把这条路径拆成职责清晰的模块目录 `vllm_ascend/worker/v2/`，直接继承上游 vLLM 的 V2 `GPUModelRunner` 并经 `torch_cuda_wrapper` 复用状态更新、图管理与采样编排，只在昇腾硬件语义不同的边界做薄层子类覆写。下图对比了两代运行器从主机准备到设备常驻缓冲的完整架构分水岭：

```wiki-diagram
file: mrv2-fig-v1-vs-v2
```

对照上图，两代运行器在五个工程维度上的分工变化收束如下：

| 对比维度 | MRV1（`model_runner_v1.py`） | MRV2（`worker/v2/`）与工程收益 |
| --- | --- | --- |
| 代码组织与对齐 | 单体大类，大量方法整段复制自上游 V1 并做昇腾改写 | 拆分为 `states`、`input_batch`、`block_table`、`pcp_manager`、`eplb`、`aclgraph_utils`、`spec_decode` 等子模块薄继承上游 V2 |
| 请求状态存放 | CPU 侧 `NPUInputBatch` 维护全量请求元数据与历史 token | `AscendRequestState` 继承上游用 **UVA**（统一虚拟寻址，允许设备按虚拟地址直读锁页主机内存）承载 `[max_num_reqs, max_model_len]` 请求历史编号表 `all_token_ids`，并以 `torch.from_numpy` 暴露共享底层存储的 `num_computed_tokens_cpu` 视图 |
| 输入缓冲与块表 | 每步在 CPU 整理 NumPy 数组再做 H2D 拷贝 | `AscendInputBuffers` 在 NPU 预分配常驻缓冲，`AscendBlockTables` 用 **Triton**（Python 侧设备核编程语言）核在设备侧算 `slot_mapping`，契合固定地址图回放 |
| KV Cache 共池边界 | 声明 `supports_standardized_shared_kv_backing = True` 承接紧凑布局 `Attention + Mamba`，其余多组保留私有分配 | 同声明共享底板能力，并额外解锁合格全注意力与滑动窗口注意力共池（`can_share_full_and_sliding_kv_cache`），按昇腾连续 K/V 与 `2 MiB` 对齐切出视图，缓解多组碎片 |
| 扩展能力边界 | 仅留旧 `DYNAMIC_EPLB`；不支持 PCP、路由专家回传与动态分块流水并行配异步调度 | 原生接入 `AscendPCPManager`、`AscendEPLBController`、统一投机解码目录与跨实例键值传输器（`kv_connector`），承接高阶并行主干 |

## 常驻设备缓冲与异步调度怎样配合？

MRV2 能压低每步 CPU 准备耗时并配合 [ACL Graph](acl-graph.md) 录图回放，关键在 `AscendInputBuffers` 的“启动预分配、步内就地切片”机制。上游基类 `InputBuffers` 在启动期一次性在设备侧分配好最大容量张量，包括 `input_ids`（长 `max_num_tokens`）、`positions`、`is_padding`、`query_start_loc`、`seq_lens` 与 `dcp_local_seq_lens`。每步不再重新分配显存，只需更新 CPU 侧序列长度、异步搬入映射索引并由设备核就地填好有效区间；满足图门控时即可沿固定显存地址回放（常驻缓冲与 Host 下发流水的配合见[昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md)）。

昇腾在此基础上做了三处精准适配，而不是另起炉灶：

- **为 FIA `FULL` 图模式预留补齐边界格**：`AscendInputBuffers` 释放基类长度为 `max_num_reqs + 1` 的 `query_start_loc`，重分配为 `max_num_reqs + 2`。多出的 1 格专门给昇腾融合推理注意力算子（**FIA**）在整图（`FULL`）尾端补齐边界时使用，确保不越界。
- **共享内存 CPU 视图桥接注意力后端**：当前昇腾注意力元数据构造仍需在 CPU 读取序列长度与已算 token 数。`AscendInputBuffers` 分配 `seq_lens_cpu` 并以 `.numpy()` 暴露共享底层内存的 `seq_lens_np`（每步由 `_update_seq_lens_cpu` 刷新）；`AscendRequestState` 则用 `torch.from_numpy` 包装 `num_computed_tokens_np` 成 CPU 张量视图，免去同一份计数在 NumPy 与 Tensor 之间二次复制。
- **与[异步调度](async-scheduling.md)协同**：开启异步调度时，调度器不等上一轮采样结果完全回 CPU 就先排下一轮。MRV2 在 `prepare_inputs` 里用 `async_copy_to_gpu` 异步搬运请求行映射索引 `idx_mapping`，并结合批次执行描述符（`BatchExecutionDescriptor`，记录本步图模式、档位请求数与 token 数的结构）对齐补齐宽度与有效草稿数。在 `v0.30.0` 上，同时开启基于画像的动态分块流水并行（**CPP**，即 `profiling_chunk_config`，见 [Dynamic Chunked PP](dynamic-chunked-pp.md)）与 `async_scheduling` 时，平台校验会直接拦截 MRV1 并要求启用 MRV2。

## PCP 与 EPLB 如何在 MRV2 中边界清晰地集成？

在 MRV1 时代，上下文并行与专家负载均衡直接插桩在执行器内部，极易引发维护冲突；MRV2 将这两项高耦合特性抽离成独立管理器，严格划定「上游控面 vs 昇腾数据面」边界：

```wiki-diagram
file: mrv2-fig-pcp-eplb
```

1. **PCP 预填充上下文并行（`AscendPCPManager`）**：开启 **PCP**（`prefill_context_parallel_size > 1`）时，长提示词被切分到多个 PCP 通信进程（rank）并行做 Prefill。`AscendPCPManager` 先经 `get_global_graph_num_reqs` 算出跨 rank 一致的图档位，再构建冻结对象 `AscendPCPAttentionContext`，成对保存全局批 `global_batch` / `global_slot_mappings` 与本卡局部切片及还原索引 `hidden_restore_idx`。到了 `sample_tokens` 阶段，只要 `execute_model_state` 非空，即便当前卡处于流水线并行（PP）非末段（`not self.is_last_pp_rank`），runner 也会先把 `execute_model_state.input_batch` 切回 `pcp_manager.global_batch`，保证跨段接收与后处理沿用全局行序。`v0.30.0` 下 MRV1 不支持 PCP，未开 MRV2 而设 `prefill_context_parallel_size > 1` 会在启动期抛 `ValueError`。
2. **EPLB 专家负载均衡（`AscendEPLBController`）**：MRV2 直接继承上游 `EPLBController` 复用窗口统计、策略求解与后台异步重排，仅在三个边界做昇腾适配：
   - **搬迁面**：若用户显式指定 `eplb_config.communicator` 则直接使用；仅在自动选择路径下，才在所有专家并行（EP）rank 之间对绑定一致性求共识——全员解析出同一类昇腾高速互联（**HIXL**，零拷贝单边读通信库）绑定时选 `hixl`，任一 rank 缺失或绑定类别不一致则回退 `torch_gloo` CPU 中转。
   - **控制面**：批首按 `load_collection_phase`（`all` / `prefill` / `decode`，供 `STAIR` 分级搬迁策略过滤）决定本批是否记录专家负载统计。
   - **数据面**：每层 MoE 经路由适配器将逻辑专家 ID 映射为本地物理专家 ID，后台搬完后于主线程步间原地刷新专家状态容器 `AscendEplbState`。相应地，MRV2 独立拦截旧 `DYNAMIC_EPLB` / `EXPERT_MAP_RECORD` 环境变量、非白名单 `eplb_config` 字段及弹性 EP 混用。

## 四版本演进：从 v0.30.0 可选、v0.32.0rc 默认到 v0.34.0+ 彻底统一

很多人读了上游 vLLM 源码后容易误判昇腾默认开的究竟是 V1 还是 V2（四版本完整矩阵见文末「对照源码 · [版本差异](#版本差异)」）。下表把昇腾在 `v0.30.0`、`v0.32.0rc` 与 `v0.34.0 / main` 三阶段的真实决策放在一起对照：

| 演进阶段 | 默认运行器（未设环境变量） | `VLLM_USE_V2_MODEL_RUNNER` 行为 | 源码落点与回退边界 |
| --- | --- | --- | --- |
| **`v0.30.0`（正式主基线）** | **MRV1**（一代运行器） | 补丁屏蔽上游自动开启；仅显式设 `=1` 才切入 MRV2 | `patch_use_v2_model_runner.py` 强制默认返回 `False`；下文 5 类硬性特性未设 `=1` 启动报错 |
| **`v0.32.0rc`（过渡默认二代）** | **MRV2**（二代运行器） | 设 `=0` 可兜底回退一代运行器路径 | `mrv2_utils.py` 默认启用 V2，命中 7 类黑名单自动回退至 `worker/v1/model_runner.py` |
| **`v0.34.0` / `main`（仅留二代）** | **MRV2**（唯一路径） | 旧开关变量已移除；残留 `=0` 抛 `ValueError`，`=1` 打冗余告警 | 物理删除 `worker/v1/` 与 `mrv2_utils.py`，`NPUWorker._make_model_runner` 直建 V2（纯编码器走 `MMEncoderModelRunner`） |

- **为什么上游 `vLLM v0.30.0` 自动开，昇腾 `v0.30.0` 却默认关？** 上游 `VllmConfig.use_v2_model_runner` 在未设环境变量时会结合 `HAS_TRITON` 与不支持特性清单自动返回 `True`；而 `vllm-ascend` `v0.30.0` 的 `patch_use_v2_model_runner.py` 覆写了该属性——**仅读 `VLLM_USE_V2_MODEL_RUNNER`，未设时显式返回 `False`（默认 MRV1，即使环境已安装 `triton-ascend` 也不会自动切换）**。只有导出 `VLLM_USE_V2_MODEL_RUNNER=1`，`NPUWorker` 才实例化 `worker/v2/model_runner.py`。
- **过渡期 `v0.32.0rc` 切为默认 MRV2 并留兜底**：`mrv2_utils.py` 将默认切为 MRV2，若命中 7 类黑名单特性（如 `ngram`/`suffix`/`draft_model` 投机、多模态视觉语言 **VL** 编码图、`p-eagle` 等）自动退回 `worker/v1/model_runner.py`，用户也可显式导出 `VLLM_USE_V2_MODEL_RUNNER=0` 强制回退。
- **`v0.34.0` 与 `main` 彻底物理删除 V1**：`worker/v1/`、`mrv2_utils.py` 与旧上游 `gpu_model_runner.py` 物理移除，旧开关 `VLLM_USE_V2_MODEL_RUNNER` 已从有效切换路径中退出（上游仍保留防呆检查：设为 `1` 打冗余告警、设为含 `0` 的其他值抛 `ValueError`），`NPUWorker._make_model_runner` 无条件实例化 `worker/v2/model_runner.py`（纯多模态编码器模型另走 `MMEncoderModelRunner`，见[多模态视觉编码与特征缓存](multimodal-encoder-cache.md)）。

在 `v0.30.0` 主基线下，为 **`Qwen3-30B-A3B`** 等模型开启以下五类特性时已硬性要求导出 `VLLM_USE_V2_MODEL_RUNNER=1`，否则启动直接抛 `ValueError`：

1. 开启预填充上下文并行（`prefill_context_parallel_size > 1`）；
2. 在昇腾 950（A5）上运行 `DeepseekV41ForCausalLM` 或 `DeepseekV41DSparkModel`（细节见 [DeepSeek-V4.1-Flash](deepseek-v4-1-flash.md)）；
3. 开启路由专家回传（`--enable-return-routed-experts`，即训推联动路由专家回放 **R3**）；
4. 同时开启动态分块流水线 `profiling_chunk_config` 与异步调度 `async_scheduling`；
5. 使用 MRV2 新控面 EPLB（`--enable-eplb` 配 `load_collection_phase` / `stair_config`）。

## 启动配方与日志核验

在 `v0.30.0` 主基线上显式启用 Model Runner V2 并搭配上游控面 EPLB（以 4 卡 `Qwen3-30B-A3B` 为例，水位设 `0.85` 留足录图显存余量；升级至 `v0.34.0+` 后须移除 `export VLLM_USE_V2_MODEL_RUNNER=1`）：

```bash
export VLLM_USE_V2_MODEL_RUNNER=1
vllm serve /path/to/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --enable-eplb \
  --gpu-memory-utilization 0.85 \
  --additional-config '{"eplb_config":{"load_collection_phase":"decode"}}'
```

起服后用下面一条只读命令检查日志；`v0.30.0` 下若出现 `npu model runner v2 is in developing, some features doesn't work for now.` 告警，说明 `NPUWorker` 已进入 V2 分支。告警出现在构造执行器之前，还需检查随后的初始化和服务就绪日志：

```bash
grep -F "npu model runner v2" serve.log
```

## 特性门控、旧变量冲突与跨版升级核对

| 症状 / 高频踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **开 `--prefill-context-parallel-size > 1` 启动报错** | `v0.30.0` 默认 MRV1 不支持 PCP | 导出 `VLLM_USE_V2_MODEL_RUNNER=1` 切入 MRV2（`v0.32.0rc+` 默认已开） |
| **开 A5 DeepSeek V4.1 或 `--enable-return-routed-experts` 被拒** | 两项特性及 `CPP + async_scheduling` 在 `v0.30.0` 均强制绑定 MRV2 | 导出 `VLLM_USE_V2_MODEL_RUNNER=1` 后重启 |
| **切 MRV2 后保留 `DYNAMIC_EPLB=1` / `EXPERT_MAP_RECORD=1`** | `_validate_eplb_config` 明确拦截旧 MRV1 环境变量，抛 `ValueError` | 清除这两个旧变量，改用 `--enable-eplb` 与白名单 `eplb_config` |
| **向 `additional_config.eplb_config` 传非白名单字段** | `v0.30.0` MRV2 仅放行 `load_collection_phase` 与 `stair_config`（`v0.34.0+` 扩展至 4 项） | 精简 `eplb_config` 字段至当前版本白名单内 |
| **升级到 `v0.34.0` 或本文 main 后仍设置 `VLLM_USE_V2_MODEL_RUNNER`** | 已移除 V1 回退路径。上游仍检查旧变量，值为 `1` 时警告设置已多余，其他值（包括 `0`）触发 `ValueError` | 从启动环境删除该变量，具体检查位置见版本差异 |
| **多组 EP 自动选 EPLB 搬迁面却回退到 CPU `torch_gloo`** | 自动选择路径要求全部 EP rank 解析出一致的 HIXL 绑定，任一 rank 缺失即整体回退 | 核查各节点 HIXL 绑定一致性，或按需显式指定 `eplb_config.communicator` |

## 对照源码

### 源码位置

四版本（`v0.30.0` → `v0.32.0rc` → `v0.34.0` → `main`）执行器默认翻转、7 类黑名单回退、物理删除 `worker/v1/` 与 `eplb_config` 白名单扩展演进见本节上方「版本差异」；下述基线源码均核验自 `v0.30.0`：

- **切换分流与启动告警（`v0.30.0`）**：`NPUWorker.__init__` 缓存 `use_v2_model_runner` 并在 `init_device()` 分流实例化 `worker/v2/model_runner.py`（打印 `npu model runner v2 is in developing...`）[C2]；`patch_use_v2_model_runner.py` 将属性覆写为纯读环境变量，屏蔽上游自动开启逻辑[C4]，官方发布说明亦明确 `v0.30.0` 默认 V1[S22]。
- **常驻缓冲、UVA 状态与 Triton 块表（`v0.30.0`）**：`AscendInputBuffers`（`query_start_loc` 扩至 `max_num_reqs + 2` 与共享内存 `seq_lens_cpu`/`seq_lens_np`）见 `worker/v2/input_batch.py`[C8]；`AscendRequestState`（UVA `all_token_ids` 与 `torch.from_numpy` 视图）见 `worker/v2/states.py`[C9]；`AscendBlockTables` Triton 槽位核见 `worker/v2/block_table.py`[C10]。
- **PCP、EPLB 与五类强制门控（`v0.30.0`）**：`AscendPCPManager` 与 `sample_tokens` 全局批还原见 `v2/pcp_manager.py` 与 `v2/model_runner.py`[C6]；`AscendEPLBController`、`patch_eplb.py` 跨 rank HIXL 共识与三平面设计文档见 `v2/eplb.py` 与 `model_runner_v2_eplb.md`[C12][S21]；五类强制 MRV2 门控见 `platform.py`[C14]。
- **口径与待核项**：`TP=4` 下 4 条请求各 1 token 共 4 个输入位置与 `[2, 7]` 索引收集为教学示意[A]；`query_start_loc` 多预留 1 格边界由 `max_num_reqs + 2` 源码定义推出[D]；MRV2 相对 MRV1 的端到端吞吐、延迟与 CPU 准备耗时降幅目前暂无本站 `Ascend 910B3` 真机实测，须以同配置实机 profiling 核验[I]。
