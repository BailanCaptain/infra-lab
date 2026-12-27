---
id: npu-model-runner
title: NPUModelRunner：每张卡上把一步计划跑成 token 的执行者
type: concept
legacyAnchors:
  放到-glm-双机16-个-runnerr1-的两步各做了什么: 投机验证怎样在两次调用间交接
  怎么开与开销边界: 常用启动配方与切换对照复制即跑
  常见误解: 采样阈值步内同步与双调用状态边界
  生产边界与防坑速查表: 采样阈值步内同步与双调用状态边界
summary: >-
  model runner（昇腾 v0.30.0 默认为 MRV1 的 NPUModelRunner）是每张卡 Worker 内执行一步的核心对象：先对照持久批次拼好本步输入并跑前向，只取需预测的行算出词表分数暂存进单槽位执行状态，引擎第二次调用时再取出完成采样与按需草拟。
aliases:
  - NPUModelRunner
  - model runner
  - ModelRunner
  - GPUModelRunner
  - execute_model
  - sample_tokens
  - logits_indices
  - ExecuteModelState
  - 执行状态
  - 两次调用
  - 前向与采样交接
  - need_accepted_tokens
  - 接受数
  - MRV1
  - Model Runner V1
chapters:
  - '03'
order: 40
sources:
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L498-L521'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L774-L860'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_use_v2_model_runner.py#L18-L42'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L353-L385'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L823-L856'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L2227-L2315'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L2540-L2720'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L2763-L2910'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L3328-L3440'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L4583-L4625'
  - 'vllm@ced6857a:vllm/v1/worker/gpu_model_runner.py#L1215-L1340'
  - 'vllm@ced6857a:vllm/model_executor/layers/logits_processor.py#L90-L140'
  - 'vllm@ced6857a:vllm/sampling_params.py#L487-L539'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L589-L730'
  - 'vllm@ced6857a:vllm/v1/executor/multiproc_executor.py#L345-L448'
  - 'vllm@ced6857a:docs/design/model_runner_v2.md#L1-L206'
  - 'raw:sha256-08b2629ad53c5d2df4de57ac7458ea4a818913d4a5f5922312985de50f6fed55.md#L1-L1241'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: npu-worker-lifecycle
    kind: builds-on
    note: runner 在启动时何时建好、装权重、建缓存池、录图
  - to: request-call-chain
    kind: builds-on
    note: EngineCore 每步对 Worker 发起 execute_model 与 sample_tokens 两次调用的跨进程时序见该页
  - to: prepare-inputs-flow
    kind: builds-on
    note: 状态核对之后怎样拼出 token id、位置、槽位和选行，逐行算法在那一页
  - to: sampling
    kind: builds-on
    note: 第二次调用 sample_tokens 按温度、top-p 与贪心规则从词表分数中选出下一个 token
  - to: async-scheduling
    kind: builds-on
    note: 异步调度让下一轮前向与本轮采样回拷重叠，也要求 runner 在前向后补记乐观进度记录
contradicts: []
updated: '2026-12-07'
origin: gap
rawSources:
  - >-
    raw/sha256-08b2629ad53c5d2df4de57ac7458ea4a818913d4a5f5922312985de50f6fed55.md
  - >-
    raw/sha256-685c3b63ded8756226cf666453ca6d9b98befd8d2d8fac481f3340f589f43953.md
  - >-
    raw/sha256-a547875ecafc880d24081e0098a918b75e51c650b206006073998e5a2a2e317c.md
---

## 每张卡上，是谁把「这一步算谁」跑成「这一步出了哪些 token」？

在 `v0.30.0` 默认的第一代模型运行器（MRV1，即 Model Runner V1）路径中，**`NPUModelRunner`** 是设备执行角色 `Worker` 内真正跑完一步推理的核心对象。它接过调度器本步计划，对照跨步保留的请求记录拼出输入张量并跑完逐层前向，然后只挑需要预测的末行算出词表分数（**logits**，词表每个候选切词单元 token 的未归一化得分），暂存进单槽执行状态；等引擎发起第二次调用时再取出分数完成采样，把新 token 按请求拆回。

它让连续多步复用请求记录并省去非末行输出头乘法；代价是每步前向前要在主机端（CPU）整理状态与输入，且两次调用之间必须留住暂存张量直到采样与按需草拟结束。

先把三个相邻角色划清：[调度器](vllm-scheduler.md)住在引擎核心 [EngineCore](vllm-engine-core.md) 里，只管排步与借块，不碰模型；**`Worker`** 管单张昇腾芯片的设备上下文、通信域和启动顺序（单卡 `UniProcExecutor` 下建在引擎进程内，多卡 `MultiprocExecutor` 下每卡独立子进程，见 [Worker 生命周期](npu-worker-lifecycle.md)），并持有一个 model runner；**模型与注意力后端**只认识按行对齐的张量，不知道哪几行属于哪条请求。

沿用[准备输入](prepare-inputs-flow.md)的示意例子 A、C（数字为教学示意）：A 已算 5 个位置，本步算 1 个新词 $a_5$；C 是新请求，本步算 3 个提示词 $c_0, c_1, c_2$。先通过下面这张全景架构图看清四层协作：**顶层**是卡上跨步常驻的四块 STATE（持久批次 `InputBatch`、物理 KV 池、权重与 ACLGraph 静态缓冲、异步进度记录与接受数表）；**中上**是第一次调用 `execute_model()`（同步请求状态、拼输入与跨 DP `gloo` `cpu_group` 步宽对齐、前向计算、只选末行 `[0, 3]` 过 `lm_head` 并返回 `None`）；**中间带**并排承接单槽暂存 `ExecuteModelState`、引擎趁前向并行编译的允许词表掩码窗口，以及四版本 MRV2 演进标尺；**底层**是第二次调用 `sample_tokens()` 完成取出清空、掩码采样、按需草拟与结果交回：

```wiki-diagram
file: model-runner-layout
```

第一次调用带着计划「A 算 1 个，C 算 3 个」进来。runner 先**同步请求状态**（步骤 1）：更新跨步维护的**持久批次**（`input_batch`，记录在跑请求、所占行号、已算位置与[块表](block-table.md)），给新请求 C 分配一行。接着**拼输入与对齐**（步骤 2）排成 4 行，在 `set_ascend_forward_context` 中**跑模型**（步骤 3）把 4 个位置的历史写入[KV cache](kv-cache.md)，最后**选行**（步骤 4）：只有第 0 行（A 末行）和第 3 行（C 末行）要预测下一个 token，只把这 2 行送进词表输出头（`lm_head`，把隐藏向量投影成词表分数的线性层）。

此时 runner 不立刻采样，而是把 2 行词表分数、调度计划与隐藏向量打包写进**执行状态**（`ExecuteModelState`），第一次调用返回 `None`。第二次调用到达后，runner **取出并清空**执行状态（步骤 5），按需套上引擎并行算好的允许词表掩码并执行**采样**（步骤 6），整理结果与按需草拟（步骤 7），再**按请求拆回**（步骤 8）：A 得 $a_6$，C 得 $c_3$。

## 为什么需要它，代价在哪？

**因为调度计划谈的是「请求」，模型认的是「张量行」，两者之间的翻译、跨步状态维护与两次调用交接必须由一个长寿命对象承接。** 没有 runner 会立刻卡在三处：

- **计划只传增量**：调度器每步只给新请求发全量，给续跑请求只发增量（新借块号、本步算几个 token）。卡上必须有跨步存活的对象保存完整请求记录。
- **输出是行不是请求**：前向产出 4 行隐藏向量，只有 runner 持有行号与请求的对照表，能把第 0 行和第 3 行的采样结果拆回 A 与 C。
- **采样前需留出文法掩码窗口**：要求输出合法 JSON 等[结构化输出](structured-output.md)时，引擎在芯片跑前向的同时于 CPU 编译允许词表掩码，随第二次调用下发并在采样前压掉不合规词。

代价同样有三处：一是 CPU 侧状态同步与拼表挡在前向之前；二是单槽执行状态要求两次调用严格交替，漏取即报错；三是 `v0.30.0` 的 MRV1 单文件 `model_runner_v1.py` 长达 `6,771` 行且继承上游 `GPUModelRunner`，把冷启动初始化与步内热路径混在同一类里，阅读前需先分清对象寿命三层。

| 角色 | 管什么 | 不管什么 |
| --- | --- | --- |
| 调度器（`Scheduler`） | 本步算哪些请求、各算几个、借哪些块 | 不执行模型前向与张量计算 |
| `NPUWorker` | 单卡设备、通信域、冷启动顺序；转交两次调用 | 不拼输入、不拆请求结果 |
| `NPUModelRunner` | 同步请求状态、拼输入、定图模式、跑前向、选行暂存、采样交接 | 不决定跨请求排班策略 |
| 模型与注意力后端 | 各层矩阵与注意力算子如何执行 | 不认识请求 ID 与队列 |

## 一步怎么走：A、C 这一步，runner 手里的数怎么变？

**第一次调用算到「每条请求一行词表分数」即停，第二次调用再把分数变成 token。** 用 5 词示意词表走一遍 A、C 这一步（教学示意）；设温度 `temperature = 0`（上游会先把 $0 < T < 0.01$ 的极小正温度抬至 `0.01`，再按有效温度 $< 10^{-5}$ 判贪心 greedy，所以只有真正的 `0` 才走贪心，详见[采样](sampling.md)）：

```wiki-diagram
file: npu-model-runner-fig-logits-select
```

$$\text{logits\_count} = 2\text{ 行} \times 5\text{ 词} = 10 \quad (\text{全过输出头需 } 4 \times 5 = 20)$$

| 步骤与对象 | 示意数值（5 词表，下标 `0..4`，教学示意） | 选词与去向 |
| --- | --- | --- |
| 前向输出 | 4 行（第 0 行属 A，第 1–3 行属 C） | 仅选第 `0, 3` 行过 `lm_head` |
| A（第 0 行 logits） | `[0.3, 2.1, -0.5, 1.4, 0.2]` | $\text{argmax} = 1$（即 $a_6$） |
| C（第 3 行 logits） | `[1.2, -0.3, 0.8, 3.0, 0.1]` | $\text{argmax} = 3$（即 $c_3$） |
| 暂存与交回 | 10 个分数暂存在执行状态，第二次调用按请求拆回 | `{A: 第 1 词, C: 第 3 词}` |

第 1、2 行不过输出头，是因为它们分别预测提示词里早已给出的 $c_1, c_2$；但它们照常跑完了前向，把 $c_0, c_1$ 的历史写进了 KV cache。词表越宽（如 `Qwen3-8B` 词表 `151,936` 词），只投末行省下的计算量越可观。两类常见例外：一是[分块预填充](chunked-prefill.md)未完段末行仍会采样但随后被丢弃；二是[投机解码](speculative-decoding.md)每条带 $k$ 个草稿的请求须选最后 `1 + k` 行进输出头。

## 两次调用各走哪几段，在哪里分岔？

**两次调用各沿一条固定主路推进（主模型只在 `execute_model` 跑一遍，`sample_tokens` 只做采样与按需轻量草拟），中途留有若干提前返回的出口。** 下图把 `execute_model`（左列）与 `sample_tokens`（右列）并排展开：

```wiki-diagram
file: npu-model-runner-code-flow
```

左列里「准备输入」的逐行规则已在[准备输入](prepare-inputs-flow.md)展开，runner 在它前后还要完成五件关键事：

- **入口顺序闸**：先检查 `execute_model_state` 是否为空；上一份尚未被采样取走就直接抛 `State error`。
- **异步投机防护与零 token 早退**：开着[异步调度](async-scheduling.md)与投机解码时，状态同步前会把两类请求的 `prev_num_draft_len`（上一步草稿数）清零——上一步被丢弃的请求以及因 KV 加载失败须重算的请求，避免父类补记进度时找不到行。若本步安排 0 个 token，则提前返回（开启外置启动器配 DP 或跨实例 KV 传输时仍先完成对应协作）。
- **定执行方式、补齐宽度与跨 DP `cpu_group` 对齐**：由 `_determine_batch_execution_and_padding` 判定本步走静态图回放（[ACL Graph](acl-graph.md)）还是逐算子即时执行（eager）、补齐到哪一档宽度。在多数据并行（`dp_size > 1`）且需要跨组对齐的 MoE 路径上，`_sync_metadata_across_dp` 把本组 `num_tokens` 与 `cudagraph_mode.value` 打成 `[2, dp_size]` 的 CPU `int32` 张量，经 `get_dp_group().cpu_group`（`gloo` 通信域）做 `all_reduce` 对齐步宽、图模式与 MoE 通信方式（`ALLGATHER` / `MC2` / `FUSED_MC2`）。注意早期 `dp_allreduce_on_npu` 选项已在 `v0.30.0` 前移除，且源码明确标注单靠 `--enforce-eager` 不能跳过同步。稠密模型和部分分离部署的解码端可由 `should_skip_allreduce_across_dp_group` 判定跳过，见[跳过条件](data-parallel.md#2-条件补齐与跳过门控)。注意 `uniform_decode` 整图档位看的是输入形态（各条 `num_computed > 0` 且查询宽一致，例如 129 token 提示词命中 128 缓存仅剩 1 token 亦可满足）；仅在投机解码等需要严格区分阶段的路径上，才另按「已算位置数 $\ge$ 提示词长度」防止单 token 提示词尾块误入投机 Decode 分支。
- **在前向上下文跑模型**：通过 `set_ascend_forward_context` 把宽度、图模式、MC2/SP 开关与按「后端类名 + 缓存规格」归组构建好的注意力元数据写进前向上下文，驱动 `_model_forward` 逐层前向。
- **特殊出口与事后进度修正**：[流水线并行](pipeline-parallel.md)（PP）非末段在未开 `broadcast_pp_output` 时直接交出中间张量返回；句向量等池化模型直接交出池化结果，均不写执行状态。常规生成路径存好执行状态后，异步调度下再调用延迟修正函数补上一步的真实进度。

右列 `sample_tokens` 依次做五步：① **取出并清空执行状态**；② **套允许词表掩码**（昇腾 MRV1 的 `apply_grammar_bitmask` 把整张 logits 拷回 CPU 转 FP32 修改后再拷回 NPU，不同于 GPU 原地修改）；③ **采样或拒绝验证**（无草稿走普通采样，有草稿逐位核对）；④ **整理结果与按需草拟**（丢弃未完提示词分块的采样结果；常规路径先 `_bookkeeping_sync` 再调 `propose_draft_token_ids`，唯独 `v0.30.0` 同时命中 PP 投机、同步调度与补齐草稿批 `early_pp_padded_drafter` 时才提前到整理前草拟；若输入不适配草稿器则跳过）；⑤ **统计接受数并交回引擎**（混合线性注意力模型在独立侧流等待采样事件并记录接受数，异步调度下交回待拷贝句柄）。

## 两次调用之间，执行状态里存了什么？

**执行状态（`ExecuteModelState`）是一个只装一份的单槽位暂存格。** 它既不是 KV cache，也不是持久批次，寿命仅限于 `execute_model` 与 `sample_tokens` 两次远程调用（RPC）之间。下图上半是它的状态机与覆写红线，下半是 runner 全部对象的三层寿命标尺：

```wiki-diagram
file: npu-model-runner-fig-step-lifecycle
```

`v0.30.0` MRV1 的 `ExecuteModelState` 共含 12 个字段，按用途分为六组：

| 暂存内容 | 第二次调用拿它做什么 |
| --- | --- |
| 本步调度计划（`scheduler_output`） | 对应每行归属请求、识别须丢弃的未完提示词请求 |
| 选中行词表分数（`logits`） | 套结构化语法掩码、执行采样或拒绝验证 |
| 投机元数据（`spec_decode_metadata` 等） | 决定普通采样还是逐位验证，以及草稿从哪一行续猜 |
| 全部行与选中行隐藏向量、位置、注意力元数据 | 开启投机解码时作为草稿层输入 |
| 本步补齐描述符（`batch_desc`）与图统计 | 草拟沿用步内尺寸，图统计随输出回传 |
| 辅助隐藏向量与多模态编码传输结果 | 仅对应特性开启时非空 |

执行状态只存张量引用、不做额外拷贝，但因此延长了这批张量的寿命。图模式回放时尤为关键：回放输出落在录图固定的静态缓冲区上，下一次回放会原地覆写它，所以第二次调用必须赶在下一次前向之前把隐藏向量消费完毕。

## 哪些东西跨步留着，哪些每步重来？

**在不做运行期换权重的普通在线推理中，runner 里的对象按寿命严格分为三层**（训推联动换权重或 `sleep/wake` 属额外生命周期操作，见[训推联动](vllm-ascend-for-rl.md)）：

| 寿命层次 | 包含哪些对象 | 何时建、何时改 |
| --- | --- | --- |
| **整个服务期** | 模型权重、物理 KV 缓存池、已录 ACL 图、各层注意力后端分组 | 冷启动按固定顺序建一次（见 [Worker 生命周期](npu-worker-lifecycle.md)） |
| **跨步增量改** | 持久批次（请求记录、块表、已算位置）、接受数表、异步留卡上步 token | 每步只增删改有变化的请求 |
| **步内 / 两次 RPC 间** | 拼装输入缓冲、层间激活、单槽 `ExecuteModelState` | 每步覆写；执行状态在第二次调用入口即置 `None` |

阅读 `6,771` 行 `model_runner_v1.py` 时，切勿按文件行号从头顺序通读，应先区分四类代码切片，再从 `execute_model` 与 `sample_tokens` 两个入口顺着调用链追：冷启动初始化、在线双 RPC 热路径、假批试跑 `_dummy_run`（服务显存探测、录图与空闲 DP 组陪跑），以及专项特性分支（PP、上下文并行 **CP**、多模态、pooling）。

## Model Runner V2 为什么要重新组织状态？

新一代 **Model Runner V2（MRV2）** 用三项设计彻底改写了状态组织方式：一是**固定请求行 + 本步索引收集**（请求存活期占固定行，例如 A 住第 7 行、C 住第 2 行，本步按 `[2, 7]` 收集，省去为排序搬动整行）；二是**临时锁页内存（pinned）快照**（防止 CPU 改写与设备异步读取串数据）；三是 **`StagedWriteTensor` 增量块表写入**（设备常驻基表，CPU 只打包变更块号交设备核写回）：

```wiki-diagram
file: npu-model-runner-fig-v2-gather
```

按四版本演进路径看：`v0.30.0` 默认走本页讲述的 MRV1（设 `VLLM_USE_V2_MODEL_RUNNER=1` 可选切 MRV2）；`v0.32.0rc` 切为默认 MRV2 并保留 `worker/v1/model_runner.py` 兜底；`v0.34.0` 与 `main` 已彻底物理删除 MRV1，全面统一至 `worker/v2/model_runner.py`（逐版本代码行号与差异见**文末「对照源码 · [版本差异](#版本差异)」**，架构详述见 [Model Runner V2 专页](model-runner-v2.md#v0300-按需开启-vs-main-彻底统一)）。

## 标准主干走读：Qwen3-8B 单组推理的两次调用

在 `v0.30.0` 主基线下，**Qwen3-8B**（36 层同构分组查询注意力 GQA、词表 `151,936`、默认不开投机）走最干净的一条主干：

1. **`execute_model`**：检查状态槽为空并同步 `input_batch`，拍平 `input_ids [T]`、`positions [T]` 与 `slot_mapping [T]`；满足 `uniform_decode` 形态（各条 `num_computed > 0` 且查询宽一致，含前缀命中仅剩 1 词的提示词尾块）且命中捕获档位时回放 `ACL Graph`，其余含 Prefill 批次走 eager 或分段图；构建全 36 层共用的 **1 份 `AscendMetadata`** 跑完前向后，只取每条请求末行过 `lm_head`（多卡张量并行 **TP** 下由 `LogitsProcessor` 经全收集通信 **All-Gather** 拼齐 `[B, 151936]`），写入 `ExecuteModelState` 并返回 `None`。
2. **`sample_tokens`**：取出并清空状态槽，按需叠加语法掩码后由 `AscendSampler` 为每条请求选出 1 个 `next_token_id`，过滤未完分块预填充请求后交回引擎（`TP > 1` 时并非只有 0 号卡在采样——同组各卡在 All-Gather 拿到完整 logits 后各自同步采样，执行器只是在回程仅收取 `output_rank`、即单段流水线 0 号卡那一路结果）。因无投机与线性注意力层，不触发草拟也不统计接受数。

## 投机验证怎样在两次调用间交接

开启投机解码（如多词预测 MTP）时，两轮调用的交接会明显变宽：Prefill 步末行采样出首词后，草稿层接着读执行状态里的隐藏向量与元数据猜出 $k$ 个候选；下一轮 Decode 步把「1 个确定词 + $k$ 个候选」共 `1 + k` 行全部送过前向与 `lm_head`，由拒绝采样器逐位核验（单步可产出 `1` 到 `1 + k` 个确定词）。若模型还包含固定状态的线性注意力层（如门控增量线性注意力 **KDA**），runner 会在第二次调用的侧流中把本步实际接受数写进接受数表，供下一步精准挑选对应候选状态续算。双机 16 卡异构模型 `R1` 的 `1.24 MiB` 三张量逻辑体积、8 卡 `19,360` 词表切分与 DP1 陪跑完整实录已独立归档至[GLM-5.3-Flash 分册六：两步步进与 R1 交接实录](glm-5-3-flash-ascend-runtime.md#输入打包npumodelrunner-两步步进与逐层算子映射)。

## 常用启动配方与切换对照（复制即跑）

每个 `NPUWorker` 在 `init_device` 选定设备后必然创建一个 model runner，没有关闭开关。在 `v0.30.0` 主基线下，`patch_use_v2_model_runner.py` 令 `use_v2_model_runner` 纯读环境变量 `VLLM_USE_V2_MODEL_RUNNER`（未设默认 `False` 走 MRV1）：

**配方 1：`v0.30.0` 默认 MRV1 启动标准单卡模型（自动启用 `NPUModelRunner` V1）**

```bash
vllm serve /models/Qwen3-8B \
  --tensor-parallel-size 1 \
  --gpu-memory-utilization 0.85
```

**配方 2：`v0.30.0` 显式切至 MRV2 做对照验证（`v0.34.0+` 已移除该环境变量）**

```bash
VLLM_USE_V2_MODEL_RUNNER=1 vllm serve /models/Qwen3-8B \
  --tensor-parallel-size 1 \
  --gpu-memory-utilization 0.85
```

> 核心开销边界有三处：前向前的主机端状态同步与拼表可由[异步调度](async-scheduling.md)隐藏；只让选中行过 `lm_head` 省去非末行大词表投影（但省不掉前向本身），多卡默认经 `LogitsProcessor` 的 All-Gather 汇总；结构化输出在昇腾 MRV1 上须把整张 logits 往返 CPU 做 FP32 掩码。需要核对跨版本开关迁移或组合约束时，可用 [推理工作台](#/tools) 并对照 [昇腾附加配置体系](ascend-config-system.md)。

## 采样阈值、步内同步与双调用状态边界

按排查优先级从「静默行为与吞吐代价」→「时序与同步边界」→「运行期与跨版本硬拦截」排序：

| 边界项 / 高频踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **把 `temperature=1e-6` 当成确定性贪心采样** | 上游先将 `0 < temperature < 0.01` 抬高至 `0.01`，再按 `< 1e-5` 判贪心，仅严格设 `0` 才走贪心 | 出现非确定随机抽签；需要确定性贪心时必须显式传 `temperature=0` |
| **高并发开启结构化输出时 CPU 变慢** | 昇腾 MRV1 的 `apply_grammar_bitmask` 把整张 logits 拷回 CPU 转 FP32 修改后再拷回 NPU | 批量大、词表宽时来回拷贝显著增重，需结合批大小评估吞吐代价（见[结构化输出](structured-output.md)） |
| **多 DP 组在 Eager 下仍有 CPU `gloo` 步内同步** | `dp_size > 1` 且未命中跳过条件时 `_sync_metadata_across_dp` 经 `get_dp_group().cpu_group` 同步 `num_tokens` 与图模式；`dp_allreduce_on_npu` 已移除 | 不能靠 `--enforce-eager` 跳过该通信；排查步内 CPU 等待时关注主机网络与 `gloo` 抖动 |
| **开启 `profiling_chunk_config` 时步间出现额外同步** | `need_timing` 为真时在 `execute_model` 开头与 `sample_tokens` 结尾插入设备同步做计时校准 | 仅在校准窗口内打断异步流水，校准结束后通过调度清单 `disable_profiling_timing` 自动关闭（`v0.34.0+` 已移除该特性） |
| **误判 MRV1 与 MRV2 的 `has_mamba_layers` / 接受数路径** | `v0.30.0` 直接读 `kv_cache_config.has_mamba_layers` 决定 `need_accepted_tokens`，不再扫描分组首规格 | 排查混合模型接受数统计异常时核对 `kv_cache_config` 标志及侧流事件同步 |
| **抛出 `State error: sample_tokens() must be called...`** | 上一步 `ExecuteModelState` 尚未被 `sample_tokens` 清空，调用方又发起下一次 `execute_model` | 排查自定义执行循环或异常恢复路径是否破坏了两次 RPC 的严格交替 |
| **升级 `v0.34.0+` 后沿用旧脚本 `VLLM_USE_V2_MODEL_RUNNER=0`** | `v0.34.0` 与本文 main 已删除 V1 路径，旧变量值为 `0` 会触发 `ValueError`，`1` 会提示多余 | 清理旧环境变量，按 [Model Runner V2](model-runner-v2.md) 完成配置迁移 |

## 对照源码

### 源码位置

- **四版本演进对照**：`v0.30.0`（默认 MRV1 `6,771` 行）→ `v0.32.0rc`（默认 MRV2，V1 迁至 `worker/v1/model_runner.py` 兜底）→ `v0.34.0`（物理删除 `worker/v1/` 与 `VLLM_USE_V2_MODEL_RUNNER`，收敛至 `worker/v2/model_runner.py` `1,816` 行）→ `main`（`1,885` 行）的逐项变化见**上方版本切片**。
- **Worker 入口与双 RPC 骨架（`vllm-ascend@c09d3e20`）**：runner 实例化与 `execute_model` / `sample_tokens` 转交见 `vllm_ascend/worker/worker.py#L774-L860`[C2]；`VLLM_USE_V2_MODEL_RUNNER` 默认走 V1 的补丁见 `vllm_ascend/patch/platform/patch_use_v2_model_runner.py#L18-L42`[C3]；12 项 `ExecuteModelState` 与跨 DP `gloo` `cpu_group` 同步 `_sync_metadata_across_dp` 见 `vllm_ascend/worker/model_runner_v1.py#L353-L385` 与 `#L823-L856`[C4][C5]；`execute_model` 与 `State error` 护栏见 `#L2227-L2315`[C6]，前向上下文与选行暂存见 `#L2540-L2720`[C7]，`sample_tokens` 与 `early_pp_padded_drafter` 草拟顺序见 `#L2763-L2910`[C8]。
- **上游继承基类、贪心阈值与 MRV2 设计（`vllm@ced6857a`）**：多卡词表 All-Gather 见 `vllm/model_executor/layers/logits_processor.py#L90-L140`[C12]；温度 `< 0.01` 抬升规则见 `vllm/sampling_params.py#L487-L539`[C13]；引擎双 RPC 与单卡回复见 `vllm/v1/engine/core.py#L589-L730` 与 `multiproc_executor.py#L345-L448`[C14]；MRV2 固定状态行与 `StagedWriteTensor` 原始设计见上游设计文档[S16]，离线核验底稿见快照[S17]。
- **口径与实测边界**：A/C 4 行选 2 行与 5 词表为教学示意设定[A]；`10` vs `20` 词表分数差额与「主模型只跑一遍」由源码严格推出[D]；本站 `Ascend 910B3` 真机实测基线暂未收录 MRV1 与 MRV2 单步准备耗时或端到端吞吐 A/B 对照实测，`hidden_states[logits_indices]` 在设备分配器的物理峰值与异步调度隐藏收益须结合运行日志与设备 trace 实测评估[I]。
