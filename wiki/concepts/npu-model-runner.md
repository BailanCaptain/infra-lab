---
id: npu-model-runner
title: NPUModelRunner：每张卡上把一步计划跑成 token 的执行者
type: concept
legacyAnchors:
  常用启动配方与切换对照复制即跑: 常用启动配方与调用核验
  放到-glm-双机16-个-runnerr1-的两步各做了什么: 投机验证怎样在两次调用间交接
  怎么开与开销边界: 常用启动配方与调用核验
  常见误解: 采样阈值步内同步与双调用状态边界
  生产边界与防坑速查表: 采样阈值步内同步与双调用状态边界
  源码位置: 对照源码
summary: >-
  每张卡的 NPUModelRunner 把调度计划翻译成输入，跑完前向后留住隐藏向量。第二次调用按索引挑出需要预测的行，计算词表分数并把采样结果交回引擎。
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
  - num_rejected
  - 接受数
chapters:
  - '03'
order: 40
sources:
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L682-L697'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L962-L1030'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L787-L848'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1826-L1938'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L2118-L2212'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L2547-L2557'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L411-L438'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L2216-L2279'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1704-L1757'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L2298-L2408'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L1300-L1345'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_states/mamba_hybrid.py#L60-L136'
  - 'vllm@62d4bc3c:vllm/sampling_params.py#L562-L623'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L713-L810'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/sample/rejection_greedy.py#L14-L40'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/spec_decode/rejection_sampler_utils.py#L124-L166'
  - 'vllm@62d4bc3c:vllm/platforms/interface.py#L1476-L1491'
  - 'raw:sha256-08b2629ad53c5d2df4de57ac7458ea4a818913d4a5f5922312985de50f6fed55.md#L1-L1241'
verified: [releases/v0.34.0, main]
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
updated: "2026-12-28"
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

[EngineCore](vllm-engine-core.md) 给每张卡发同一份计划。假设这一步算了四个位置，却只有两条请求等着下一个词。**四行都要经过模型，普通生成只需两行经过词表输出头。** 谁来记住是哪两行？

Worker 中的 `NPUModelRunner` 把选行索引随本步批次保留下来。它继承上游 `GPUModelRunner` 的执行流程，在昇腾上用常驻设备缓冲拼输入，并接入本机的注意力与图回放实现。

先把三个相邻角色划清：[调度器](vllm-scheduler.md)住在引擎核心 [EngineCore](vllm-engine-core.md) 里，只管排步与借块，不碰模型；**`Worker`** 管单张昇腾芯片的设备上下文、通信域和启动顺序（单卡 `UniProcExecutor` 下建在引擎进程内，多卡 `MultiprocExecutor` 下每卡独立子进程，见 [Worker 生命周期](npu-worker-lifecycle.md)），并持有一个 model runner；**模型与注意力后端**只认识按行对齐的张量，不知道哪几行属于哪条请求。

沿用[准备输入](prepare-inputs-flow.md)的示意批次。A 已算 5 个位置，这步只算 $a_5$。新请求 C 一次算完 $c_0,c_1,c_2$。从图上沿两次调用往下读，留意第 0、3 行何时真正被取出。

```wiki-diagram
file: model-runner-layout
```

第一次调用 `execute_model` 更新请求记录与[块表](block-table.md)，在输入缓冲上构造本步 `InputBatch`。四行前向写入 [KV cache](kv-cache.md)。在流水线末段，runner 把隐藏向量、批次与注意力元数据放入 `ExecuteModelState`，普通生成返回 `None`。

第二次调用 `sample_tokens` 取出状态，清空持有它的槽位。此时才按 `logits_indices = [0, 3]` 取出两行，送入输出头计算 logits（每个候选词的未归一化分数）。按需应用语法掩码并采样，A 得 $a_6$，C 得 $c_3$。

## 为什么需要它，代价在哪？

**因为调度计划谈的是「请求」，模型认的是「张量行」，两者之间的翻译、跨步状态维护与两次调用交接必须由一个长寿命对象承接。** 没有 runner 会立刻卡在三处：

- **计划只传增量**：调度器每步只给新请求发全量，给续跑请求只发增量（新借块号、本步算几个 token）。卡上必须有跨步存活的对象保存完整请求记录。
- **输出是行不是请求**：前向产出 4 行隐藏向量，只有 runner 持有行号与请求的对照表，能把第 0 行和第 3 行的采样结果拆回 A 与 C。
- **采样前需留出文法掩码窗口**：要求输出合法 JSON 等[结构化输出](structured-output.md)时，引擎在芯片跑前向的同时于 CPU 编译允许词表掩码，随第二次调用下发并在采样前压掉不合规词。

复用状态省掉了逐步重建历史的开销，也使缓冲的寿命成为正确性条件。前向和采样之间必须保留对应的批次视图。自定义调用循环若先写入下一批，就可能覆盖仍需读取的数据。

| 角色 | 管什么 | 不管什么 |
| --- | --- | --- |
| 调度器（`Scheduler`） | 本步算哪些请求、各算几个、借哪些块 | 不执行模型前向与张量计算 |
| `NPUWorker` | 单卡设备、通信域、冷启动顺序；转交两次调用 | 不拼输入、不拆请求结果 |
| `NPUModelRunner` | 组织输入、图分派、前向与采样 | 不决定跨请求排班策略 |
| 模型与注意力后端 | 各层矩阵与注意力算子如何执行 | 不认识请求 ID 与队列 |

## 一步怎么走：A、C 这一步，runner 手里的数怎么变？

用 5 词词表走一遍普通贪心[采样](sampling.md)，设 `temperature = 0`。下面的分数都是教学示意，输出头把每行隐藏向量投影为五个候选分数。

```wiki-diagram
file: npu-model-runner-fig-logits-select
```

$$\text{logits\_count} = 2\text{ 行} \times 5\text{ 词} = 10 \quad (\text{全过输出头需 } 4 \times 5 = 20)$$

| 步骤与对象 | 示意数值（5 词表，下标 `0..4`，教学示意） | 选词与去向 |
| --- | --- | --- |
| 前向输出 | 4 行（第 0 行属 A，第 1–3 行属 C） | 仅选第 `0, 3` 行过 `lm_head` |
| A（第 0 行 logits） | `[0.3, 2.1, -0.5, 1.4, 0.2]` | $\text{argmax} = 1$（即 $a_6$） |
| C（第 3 行 logits） | `[1.2, -0.3, 0.8, 3.0, 0.1]` | $\text{argmax} = 3$（即 $c_3$） |
| 交回 | 第二次调用产生 10 个分数，按行取最大值 | `{A: 第 1 词, C: 第 3 词}` |

第 1、2 行不过输出头，是因为它们分别预测提示词里早已给出的 $c_1, c_2$；但它们照常跑完了前向，把 $c_0, c_1$ 的历史写进了 KV cache。词表越宽（如 `Qwen3-8B` 词表 `151,936` 词），只投末行省下的计算量越可观。两类常见例外：一是[分块预填充](chunked-prefill.md)未完段末行仍会采样但随后被丢弃；二是[投机解码](speculative-decoding.md)每条带 $k$ 个草稿的请求须选最后 `1 + k` 行进输出头。

## 两次调用各走哪几段，在哪里分岔？

启动时，`NPUWorker._make_model_runner` 对纯多模态编码器服务选择 `MMEncoderModelRunner`，其余创建 `worker/v2/model_runner.py` 中的 `NPUModelRunner`。下图追踪生成请求。池化模型走 `pool` 取向量，无须选下一个词。

```wiki-diagram
file: npu-model-runner-code-flow
```

1. **更新状态。** 释放结束请求的行，插入新请求，提交增量块号。零 token 步可能直接走连接器返回。
2. **确定执行形状。** `dispatch_cg_and_sync_dp` 协调数据并行组的图档与步宽。昇腾会检查能否跳过跨组同步，输出头张量并行需要同步时还要服从这项限制。
3. **拼装与前向。** `prepare_inputs` 写入编号和位置，`prepare_attn` 收集块表并算槽位。`model_state` 组织各层元数据。根据分派结果回放整图、运行分段图或直接调用模型。
4. **分清流水线角色。** 非末段把中间张量交给下一段，第二次调用接收末段广播的采样结果并推进本地状态。末段负责采样。预填充上下文并行时先恢复全局行序。
5. **交回结果。** 结果异步回拷可与后处理和下一轮草拟重叠。多卡执行器只收指定输出 rank 的普通回执，这不能用来推断其余卡跳过了计算。

## 两次调用之间，执行状态里存了什么？

两次调用靠一个状态槽交接。槽内保留能定位输入与前向结果的引用。取走引用后立即清空槽，局部变量仍可供本轮采样使用。

```wiki-diagram
file: npu-model-runner-fig-step-lifecycle
```

| 状态中的字段 | 用途 |
| --- | --- |
| `input_batch`、`hidden_states` | 找到需要投影的行 |
| `attn_metadata`、`slot_mappings_by_layer` | 把层和缓存地址对应起来 |
| `aux_hidden_states`、`num_spec_tokens_to_schedule` | 为草拟提供辅助特征与本步数量 |
| `dp_sync_state`、`cudagraph_stats` | 保留跨组形状与图统计 |
| `finished_req_ids`、`ec_connector_output` | 传递结束请求与编码缓存连接器结果 |

如果槽为空，上游 `sample_tokens` 直接返回 `None`。排障时先查本轮是否真的跑了生成前向，再看调用顺序。

## 哪些东西跨步留着，哪些每步重来？

**在不做运行期换权重的普通在线推理中，runner 里的对象按寿命严格分为三层**（训推联动换权重或 `sleep/wake` 属额外生命周期操作，见[训推联动](vllm-ascend-for-rl.md)）：

| 寿命层次 | 包含哪些对象 | 何时建、何时改 |
| --- | --- | --- |
| **整个服务期** | 模型权重、物理 KV 缓存池、已录 ACL 图、各层注意力后端分组 | 冷启动按固定顺序建一次（见 [Worker 生命周期](npu-worker-lifecycle.md)） |
| **跨步增量改** | 固定行请求记录、块表、上步采样词及常驻输入缓冲 | 追加变更，按步刷新有效区 |
| **步内 / 两次 RPC 间** | 批次视图、层间激活、单槽 `ExecuteModelState` | 采样入口取走本步状态 |

显存探测和录图也会经过 `_dummy_run`。诊断时先看是否为试跑，再用请求 ID 将真实前向与采样配对。

## Model Runner V2 为什么要重新组织状态？

换个行序示意。A 固定在第 7 行，C 固定在第 2 行。本步若先算 C，再算 A，只需按 `[2, 7]` 收集，历史记录无需搬家。增量写入和异步索引上传仍要遵守设备读取次序。

```wiki-diagram
file: npu-model-runner-fig-v2-gather
```

固定状态行、共享主机视图与并行模块的分工见 [Model Runner V2](model-runner-v2.md)。

## 标准主干走读：Qwen3-8B 单组推理的两次调用

沿用四个位置、两条请求，假设无投机、无提示词打分。Qwen3-8B 的 36 层同构注意力可共用一组元数据。第一次调用留下四行隐藏向量。第二次调用取两行，按 151,936 词投影得到逻辑形状 `[2, 151936]`。按词表切分时还需拼合分片，按批分片采样则要交换词表分片，具体通信取决于并行配置。

## 投机验证怎样在两次调用间交接

带两个草稿的普通验证请求需要三行候选分数。若第一个草稿就被拒绝，第二个也不能计入已确认历史。`sample` 返回采样数和拒绝数，`postprocess_sampled` 据此更新进度。混合模型还要借助 `model_states` 维护线性状态。启用草拟器时，`speculator.propose` 生成下一轮草稿，按固定行写回。贪心验证与概率拒绝的实现分别可沿 `sample/` 与 `spec_decode/` 追踪。

## 常用启动配方与调用核验

```bash
vllm serve /path/to/Qwen3-8B --tensor-parallel-size 1 --max-model-len 4096
```

用同一条短提示词生成两步，先核对首轮提示词长度和第二轮单词输入，再用 `--enforce-eager` 对照图回放。无需选择运行器代际。旧脚本若仍传入环境变量 `VLLM_USE_V2_MODEL_RUNNER`，值为 `1` 会打印多余告警，其他值直接触发 `ValueError`，应从启动脚本中移除。

## 采样阈值、步内同步与双调用状态边界

| 现象 | 先检查什么 |
| --- | --- |
| 极小温度依然随机 | 正温度低于 0.01 会先抬升到 0.01，贪心阈值是 $10^{-5}$，要确定性选最大值就传 0 |
| 结构化输出变慢 | 分开测引擎准备掩码和采样侧应用掩码的时间，核对非空分数行 |
| 关闭图后仍等待 | 检查数据并行同步条件与输出头并行需求 |
| 输出头并行时提示词打分报错 | 昇腾此分支会对采样行补齐再裁回，拒绝未补齐的提示词对数概率与固定词打分 |
| 下一步进度多算 | 对照草稿拒绝数与回写后的设备进度，别把主机乐观计数当作确认值 |

## 对照源码

- Worker 选类与转交见 [C1][C2]。前向入口与主循环见两端的 `execute_model`（来源 3–4），状态发布与十个字段见 [C5][C6]。
- 取槽、选行、掩码、异步回拷和草拟顺序见 [C7][C8][C9][C10]。输出头并行例外见 [C11]，温度校验见 [C13]，旧变量校验见 [C17]。
- 两条请求与五词分数为示意 [A]。选两行得到十个分数是静态推导 [D]，实际节省时间需在目标并行配置测量 [I]。
