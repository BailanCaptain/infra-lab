---
id: prepare-inputs-flow
title: 准备输入：把一步的请求计划拼成模型能吃的几张表
type: concept
legacyAnchors:
  放到-glm-双机r1-这一步每张卡拼出什么: 多缓存组异构模型的输入扩展
  有多种缓存组时一步输入怎样配齐: 多缓存组异构模型的输入扩展
  常见误解: 重排阈值补齐断言与拷贝边界排查
  生产边界与防坑速查表: 重排阈值补齐断言与拷贝边界排查
summary: >-
  调度器每步只给「哪些请求、各算几个 token、新借了哪些块」；Worker 里的 model runner 把这些 token 首尾紧排成一维序列，逐个配上词表编号、请求内位置与 KV 写入槽位，再按请求记下边界、长度与选行并组装注意力元数据。批次行号、位置、槽位是三套不同的编号。
aliases:
  - prepare_inputs
  - _prepare_inputs
  - 输入准备
  - 准备输入
  - input_ids
  - positions
  - query_start_loc
  - seq_lens
  - slot_mapping
  - attn_state
  - 持久批次
  - persistent batch
  - 注意力元数据
  - attention metadata
  - DecodeOnly
  - SpecDecoding
  - AscendAttentionState
chapters:
  - '03'
order: 30
sources:
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L959-L1085'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1279-L1340'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1341-L1530'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1633-L1676'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1706-L1735'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L2227-L2315'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L3452-L3520'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L3730-L3760'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/block_table.py#L151-L194'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/sfa_v1.py#L525-L545'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_use_v2_model_runner.py#L18-L42'
  - 'vllm@ced6857a:vllm/v1/worker/gpu_model_runner.py#L1215-L1340'
  - 'vllm@ced6857a:vllm/v1/worker/gpu_model_runner.py#L1790-L1875'
  - 'vllm@ced6857a:vllm/v1/attention/backend.py#L576-L652'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/ModelRunner_prepare_inputs.md#L24-L64'
  - 'raw:sha256-e4f12a5796104845dfab8da750fe0d133bc33ed94c5605efb19d30b92df51244.md#L1-L1129'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: continuous-batching
    kind: builds-on
    note: 连续批处理在同一轮里混排不同长度的 Prefill 与 Decode 请求，因此必须首尾相接拍平并配身份表
  - to: paged-attention
    kind: builds-on
    note: 分页注意力按块存历史 KV，本页的 slot_mapping 正是把位置翻译成缓存池里的物理槽位号
  - to: block-table
    kind: builds-on
    note: 位置怎样经块表换成槽位、多组块表怎样维护，推导在块表页
  - to: chunked-prefill
    kind: builds-on
    note: 长提示词分块送入时只保留未完请求的 KV 并丢弃中间采样，决定选行与形态标签
  - to: request-call-chain
    kind: builds-on
    note: 准备输入对应请求调用链第 3 站，承接 EngineCore 下发的差量 SchedulerOutput 计划
contradicts: []
updated: '2026-12-03'
origin: gap
rawSources:
  - >-
    raw/sha256-53d3e72f2725fd66b66b7a4746cd771ba74b46fb5c5e86fa5678e6b07d42a7f8.md
  - >-
    raw/sha256-e4f12a5796104845dfab8da750fe0d133bc33ed94c5605efb19d30b92df51244.md
---

## 调度器只说「算谁、各算几个」，模型要的却是几张对齐的表：中间谁来翻译？

模型不直接接收高层的请求对象，而是要几张按行对齐的张量与附加寻址说明（**元数据**，metadata）。**准备输入（prepare inputs）** 就是每步前向之前的这层翻译：把调度器本步安排的所有切词单元（token）首尾相接排成一排，给每个 token 配上词表编号、请求内位置与键值缓存（[KV cache](kv-cache.md)）写入槽位，再另记几张短表标出每条请求占哪几行。

先把两侧职责分开。[调度器](vllm-scheduler.md)定本步进度：决定推进哪些请求、每条算几个位置，并替需要新空间的请求借好缓存块（见 [KV 块分配](vllm-kv-block-allocation.md)）。每张卡的设备执行角色（Worker）里，模型执行器（**model runner**）接过这份差量计划翻译成输入张量，借助块表（[block table](block-table.md)，把逻辑块序号映射到物理块号的索引表）换算出缓存槽位，再驱动前向与采样。

把多条请求拼起来能一起做矩阵计算，代价是每步都要重新配齐这些身份表，并从主机内存（Host）经 **H2D**（Host-to-Device，主机内存拷往芯片显存）异步搬运到设备显存（流水重叠见[昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md)）。几张表的长度一致还不够，行号与请求的对应关系也必须完全对齐，否则就会读写别人的历史。

看一个示意小例子（一轮就是一步）。请求 A 提示词长 4 个 token，已经跑了两轮：第一轮算完位置 0–3 生成 $a_4$，第二轮算位置 4 生成 $a_5$；现在是第三轮，A 已算 5 个位置，本步只算 $a_5$ 这 1 个 token。请求 C 是刚进来的新请求，提示词 3 个 token，本步全算。调度器本步计划只有三句话：A 算 1 个，C 算 3 个，C 新借到块 9。准备输入把它翻译成下图中间那张表：

```wiki-diagram
file: prepare-inputs-flow
```

读图时竖着看一列，一列就是一个要算的 token。第 0 列属于 A，是上一轮生成的 $a_5$，在 A 里的位置是 `5`（从 0 数起），算出的 KV 要写进缓存池第 `9` 个槽位（**slot**，池内单个 token 的物理格子，和 C 新借到的块 `9` 不是一回事）。第 1–3 列属于 C，是提示词 $c_0, c_1, c_2$，位置 `0, 1, 2`，写进第 `36, 37, 38` 格。四列在张量里是一行叠一行的，列号就叫**批次行号**。

下面三张短表按请求记，不按 token 记：**边界** `[0, 1, 4]` 标出 A 占第 0 行、C 占第 1–3 行；**长度** `[6, 3]` 记下本步算完后 A 有 6 个位置历史、C 有 3 个；**选行** `[0, 3]` 指明只有第 0 和第 3 行的隐藏向量送进词表输出头（预测下一个 token 的线性层）。右边是去处：`input_ids` 与位置进模型，边界、长度连同块表和槽位交给注意力，选行交给输出头（多模态请求还会在占位处合入视觉特征，见[多模态视觉编码与特征缓存](multimodal-encoder-cache.md)）。

同一个 token 身上有三套编号，千万别混：

- **批次行号**：它在这一步拼好的一排里排第几，每一步都会重新排。
- **位置**：它在自己那条请求里排第几，一条请求从 0 往后数、跨步累加。
- **槽位**（slot）：它的 KV 写进缓存池的第几格，由位置经块表换算得出。

A 的 token 行号 0、位置 5、槽位 9；C 的首 token 行号 1、位置 0、槽位 36。三个数各管各的，绝不能互相代替。

## 为什么要拼成一排再配表？代价在哪？

**因为把多行输入合成矩阵，能增加权重复用的机会，并摊薄算子调用开销。** 线性层把「若干行 × 隐藏维（每个 token 向量的宽度）」的输入乘上同一份权重。4 个 token 一起乘共用同一份权重；逐条调用则反复组织小矩阵计算。实际高带宽显存（HBM）读量与耗时仍取决于片上缓存、内核分块与输入形状，不能仅凭 4 行就断定只读一遍权重。

一起算有两种排法。排法一是每条请求占一行、按最长补齐：A 只有 1 个 token 也要补到 3 个（`2×3 = 6` 格白算 2 格）。混批时逐词生成（Decode，每步通常 1 个 token）一旦撞上提示词预填充（Prefill，一次数千 token），Decode 行就会白补几千格。vLLM 采用排法二：所有 token 首尾紧排成一维长条，4 个 token 就是 4 行，不做逐请求等长补齐（后续命中静态图档位或跨 DP 组宽度对齐时才另做末尾补齐）：

```wiki-diagram
file: prepare-inputs-flow-fig-ragged-vs-pad
```

排成一排的代价，是 token 丢了身份：光看第 2 行，模型不知道它属于谁、在自己请求里排第几、KV 该往哪写。准备输入配的四张表就是把身份补回来：

| 表 | 回答什么 | 谁用它 |
| --- | --- | --- |
| `input_ids`（词表编号） | 这一行对应词表条目的哪个整数编号 | 嵌入层（Embedding）据此取出该行向量 |
| `positions`（位置） | 它在自己请求里排第几 | 旋转位置编码（[RoPE](rope.md)，按位置给查询和键施加旋转角） |
| 边界与长度（`query_start_loc` / `seq_lens`） | 哪几行属于同一条请求，各有多长历史 | 注意力层只在本请求历史范围内打分读取 |
| `slot_mapping`（写入槽位） | 新算出的 KV 写进显存池哪一格 | 写 KV cache 的设备算子 |

选行（`logits_indices`）不影响前向本身：前向照常算完所有行、留下历史 KV，最后只有选中行去乘词表输出头。

这份翻译工作带来三处工程代价：

1. **每步必做且挡在前向之前。** 表内容每步都在变，前向必须等它们备齐才能启动。`v0.30.0` 默认的第一代模型运行器 **MRV1**（Model Runner V1）因此在两步之间保留一份**持久批次**（`input_batch`，persistent batch），跨步记着在跑请求坐第几行、各自全部 token 与块表，每步只增删改有变化的请求；块表拷贝（`commit_block_table`）也赶在开头正数断言通过后第一时间非阻塞发起，与后续 CPU 拼表重叠推进。开启[异步调度](async-scheduling.md)可把 CPU 准备与上一步设备计算重叠，但仍不保证完全免除主机到设备复制：当本轮有效输入扣掉可复用投机候选后仍大于可复用的上轮采样 token 数时，仍需把本轮 CPU 输入拷向设备。
2. **几张表必须严格对齐同一套行号。** 只要某张表仍按旧行序填写，A 的 token 就会带上 C 的位置、写进 C 的槽位、读到 C 的历史。若错位下标仍在合法范围内，程序不会报错，只会静默吐出乱码；越界才会触发索引或设备核报错。
3. **补齐出来的行必须显式标出。** 命中静态图（[ACL Graph](acl-graph.md)）回放档位或跨 DP 组宽度对齐时，总行数会向上补齐。补出来的行不是真请求，必须靠槽位填 `-1`、长度填 `0` 与边界规则将其隔离。

## A/C 第三轮如何拼接？

这一节把前图四列一格一格填出来，先看持久批次、本步 4 行紧排张量与按请求元数据的对应关系：

```wiki-diagram
file: prepare-inputs-flow-fig-ac-step3
```

填表原料有两份：调度器本步计划（每条请求算几个 token）和持久批次里保存的状态（每条请求已算位置、全部 token、块表）。设 A 坐持久批次第 0 行、C 坐第 1 行；二维 token 表每条请求占一行（按行宽 8 格示意），A 存 $a_0 \dots a_5$，C 存 $c_0 \dots c_2$。块长按 4 个位置示意，A 的块表是 `[7, 2]`，C 是 `[9]`：

$$\text{slot} = \text{block\_table}\!\left[r,\; \lfloor p / 4 \rfloor\right] \times 4 + (p \bmod 4), \qquad \text{token\_idx} = r \times 8 + p$$

| 推导字段（示意：本步 token 数 `[1, 3]`，行宽 8，块长 4） | 计算规则 | 本步结果 |
| --- | --- | --- |
| 每行属于谁（持久批次行号） | A 重复 1 次，C 重复 3 次 | `[0, 1, 1, 1]` |
| 组内序号 | 每条请求从 0 递增 | `[0, 0, 1, 2]` |
| 位置（`positions`） | 已算数 `[5, 0]` + 组内序号：`[5+0, 0+0, 0+1, 0+2]` | `[5, 0, 1, 2]` |
| token 表下标 / `input_ids` | `行号 × 8 + 位置 = [5, 8, 9, 10]` | `[a₅, c₀, c₁, c₂]` |
| 边界（`query_start_loc`） | 前缀和 `[0, 0+1, 0+1+3]` | `[0, 1, 4]` |
| 长度（`seq_lens`） | 已算数 + 本步 token 数 `[5+1, 0+3]` | `[6, 3]` |
| 块序号 / 块号 | $\lfloor p / 4 \rfloor = [1, 0, 0, 0]$；查 A 表 `[7, 2]`、C 表 `[9]` | 块号 `[2, 9, 9, 9]` |
| 槽位（`slot_mapping`） | `[2×4+1, 9×4+0, 9×4+1, 9×4+2]` | `[9, 36, 37, 38]` |
| 选行（`logits_indices`） | 每段末尾 `[1-1, 4-1]` | `[0, 3]` |

逐步核对七张表的因果关系：

1. **每行属于谁**：把每条请求在持久批次里的行号按本步 token 数重复，得到长度等于总行数的归属向量，后面按 token 填写的表都靠它查请求进度与历史。
2. **位置（`positions`）**：已算数（A 是 `5`、C 是 `0`）加上组内序号；A 续在旧位置后得到 `5`，C 从 `0` 起算。
3. **词表编号（`input_ids`）**：把二维 token 表压平，第 $r$ 行第 $p$ 个位置下标为 $r \times \text{行宽} + p$，按下标一次抓出 `[a₅, c₀, c₁, c₂]`。
4. **边界（`query_start_loc`）**：对本步 token 数做前缀和并在开头补 `0`，长度比请求数多 1；第 $k$ 条请求占 `[边界 k, 边界 k+1)`，A 占 `[0, 1)`，C 占 `[1, 4)`，末项 `4` 即总行数。
5. **长度（`seq_lens`）**：已算数加本步 token 数，即本步算完后每条请求的总历史长度（A 看全部 6 个位置，C 看 3 个位置）。
6. **槽位（`slot_mapping`）**：位置除以块长，商查块表得物理块号，余数为块内偏移（详见 [block table](block-table.md#表怎样随请求变化槽位每步怎样算)）。
7. **选行（`logits_indices`）**：常规无投机路径取 `query_start_loc[1:] - 1`，即 `[0, 3]`，仅这两行送进输出头。

拼在一起的只是本步新 token，历史依然彻底隔离：线性层和前馈网络（MLP）让 4 行共乘同一份权重，注意力层则按边界、长度与各自块表只读本请求历史——即便同为位置 `0`，不同请求也会落在不同物理槽位。

## 填表前后还有什么：持久批次、形态、元数据、选行与补齐

**准备输入夹在「同步持久批次」与「建注意力元数据」之间，三段合起来构成每步前向前的完整翻译链。** 在 `v0.30.0` 主基线的 **Qwen3-8B**（36 层同构分组查询注意力 GQA，单一全注意力规格 `FullAttentionSpec`，块长 `block_size = 128`）上，标准顺序最干净：拍平一维 `input_ids [T]`、`positions [T]`、`query_start_loc [B+1]` 与有效长度 `T` 的 `slot_mapping`，全 36 层共用 **1 份昇腾注意力元数据 `AscendMetadata`**：

```wiki-diagram
file: prepare-inputs-code-flow-qwen3
```

### 先同步持久批次：每步只改变了的那几行

拿到调度清单后，MRV1 的 model runner 在 `_update_states` 中按固定五步更新持久批次（`input_batch`）：

1. 删掉已结束请求以及本步未排上的请求（如被抢占请求），空出它们的行；
2. 对续跑请求更新已算数，把新借块号追加到块表末尾；对从抢占恢复的请求则用新下发块号**替换**旧块号再重新登记；
3. 把新请求和恢复请求填入最小空行；
4. 压紧中间空行，将最后一行整行搬入空位；
5. 若注意力后端声明了 Decode 重排阈值（`reorder_batch_threshold`），按四段规则重排：本步 token 数不超阈值且已在 Decode 的排最前，从位置 0 起算的新请求排最后，分段预填充的排中间。

因此**一条请求坐第几行不是终身的**，必须通过「请求 ID → 行号」映射表查找，绝不能记死行号。若本步计划 0 个 token，则不进常规输入准备，提前返回（开启 DP 或跨实例 KV 传输时仍可能先完成协作再返回）。新一代 MRV2 把长期状态行与本步计算顺序彻底解耦，改按索引收集，不再为排序搬运整行（详见 [Model Runner V2](model-runner-v2.md) 与 [V2 状态重组](npu-model-runner.md#model-runner-v2-为什么要重新组织状态)）。

### 再给这一步贴一个形态标签

准备输入开头调用 `_build_attn_state` 判断本步执行形态，返回局部 `attn_state` 供输入准备判断是否含 Prefill，同时写入 `self.attn_state` 供注意力后端选算子路径。按顺序命中即止：

- **`PrefillNoCache`**：本批请求均未算过任何位置，无历史可读；
- **`DecodeOnly`**：每条请求本步都只有 1 个 token（若开启多词预测 MTP 投机，则记为 `SpecDecoding`）；
- **`SpecDecoding`**：每条请求扣掉草稿 token 后都只剩 1 个（非 MTP 投机在返回局部 `SpecDecoding` 的同时，会把实例 `self.attn_state` 改记为 `ChunkedPrefill` 交给注意力元数据）；
- **`ChunkedPrefill` / `PrefillCacheHit`**：混合批或带历史 Prefill，开启[分块预填充](chunked-prefill.md)时记为前者，否则记为后者。

注意这些标签只描述“本步输入形态”，不等同于“请求处于生成阶段”：例如一条提示词的最后一个 1-token 分块同样满足“本步 1 个 token”，但它仍在完成提示词。

### 位置怎样找到缓存写入处

槽位遵循前文公式：位置除以块长取商查块表、取余为偏移。在标准 `Qwen3-8B` 这类非环形、未开解码上下文并行（DCP）的路径上，NPU 一次启动网格为 `(num_reqs + 1,)` 的核函数（前 `num_reqs` 路算各请求有效 token 的 `block_id × 128 + offset`，最后一路把预分配缓冲尾部填成 `-1`）；环形缓存组直接全填 `-1`，`DCP > 1` 走交错槽位核；只存固定大小状态的线性注意力（Mamba / **KDA**，即门控增量线性注意力）组不算逐位槽位。

### 注意力元数据：一份底稿，按缓存组换上各自的块表和槽位

边界、长度、请求数、token 数对所有层都相同，runner 先造一份公共底稿（`AscendCommonAttentionMetadata`）。`Qwen3-8B` 只有一个缓存组，直接构建全 36 层共用的 1 份 `AscendMetadata`；多缓存组异构模型则按缓存组复制底稿、换上该组块表与槽位，再交由各组元数据构建器整理（层分组方式见[注意力后端](attention-backend-family.md#runner-怎样把层归拢成组)）。

下图上半展示主机端**锁页内存（Pinned）**与 **DMA**（直接内存访问）非阻塞块表 H2D 拷贝如何与 CPU 展平重叠并汇入 NPU 槽位核；下半对比补齐行在 `slot_mapping`、常规/融合推理注意力（**FIA**）边界与线性注意力（**KDA / GDN**，`Gated DeltaNet`）专用边界里的格值：

```wiki-diagram
file: prepare-inputs-flow-fig-h2d-packing
```

### 哪几行送去输出头

无投机路径下每条请求只取最后 1 行（`query_start_loc[1:] - 1`），A/C 算例即 `[0, 3]`。两类常见例外：

- **提示词未算完（Chunked Prefill）**：若 C 提示词共 10 个 token、本步只排前 3 个，第 3 行仍走采样，但 runner 会把 C 记入丢弃名单（算完长度 3 小于总提示词长度 10），不向用户输出该步采样词。
- **开启投机验证**：带 $k$ 个草稿的请求需校验全部候选，因此取该请求最后 `1 + k` 行（同批无草稿的请求仍只取末行，见[投机解码](speculative-decoding.md)）。

### 补齐的行不是新请求

命中静态图档位或跨 DP 组宽度对齐时，总行数会向上补齐。补齐行在四张表里分别标记：槽位 `slot_mapping` 填 `-1`（不写 KV），长度 `seq_lens` 填 `0`；要求尾值等于补齐后总行数的常规 / FIA / 稀疏注意力（SFA）边界在末尾补上“假请求段”包住补齐行（`_pad_query_start_loc_for_fia`）；要求不含假请求的线性注意力（KDA / GDN）则使用专用边界 `gdn_query_start_loc`，补齐位仅重复最后一个真实边界值。因此数请求看真实请求数、数 token 看有效 token 数，绝不能直接看张量第一维。

## 多缓存组异构模型的输入扩展

在单机纯张量并行（TP，未开预填充上下文并行 **PCP** 或解码上下文并行 DCP）下，同组多张卡收到同一份调度计划、各自独立拼出完全相同的输入张量，差别仅在于各卡持有的权重分片；若开启上下文并行，位置与槽位则按卡交错切分。

当模型同时混合稀疏注意力、尾状态与线性状态（Mamba / KDA）等多套缓存规格时，输入准备会从单块表扩展为多套块表、多套槽位核与双份查询边界（常规补假请求边界 + 线性注意力零假请求边界），并在开启多步投机解码时把重排阈值抬高到 `1 + 草稿数`。双机 16 卡 5 组块表、3 套槽位方案与 `1 + 3 = 4` 重排门槛的完整明细已独立归档至[GLM-5.3-Flash 分册六：输入打包与两步步进](glm-5-3-flash-ascend-runtime.md#输入打包npumodelrunner-两步步进与逐层算子映射)。

## 重排阈值、补齐断言与拷贝边界排查

| 边界项 / 高频踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **启动报重排阈值不一致 `ValueError`** | 混合模型中不同注意力后端声明的 `reorder_batch_threshold` 不同（例如 SFA 取 `1 + spec_token_num` 与另一后端冲突） | 核对投机配置与各后端阈值规则；SFA 另要求 `1 + spec_token_num <= 16`，超限触发 `decode_threshold exceeded` 断言 |
| **MRV1 开启 `PCP > 1` 启动被拒** | `v0.30.0` 的 MRV1 仅保留 `DCP` 槽位分支，平台入口直接拒绝 MRV1 下开启预填充上下文并行（`PCP > 1`） | 导出 `VLLM_USE_V2_MODEL_RUNNER=1` 切换 MRV2（`v0.32.0rc+` 默认 MRV2） |
| **撞上 `_prepare_inputs` 开头正数断言** | 正常零 token 步在 `execute_model` 中提前返回，绝不应进入 `_prepare_inputs` 的 `assert total_num_scheduled_tokens > 0` / `num_reqs > 0` | 检查自定义补丁或调度输出是否破坏了零 token 早退分支与持久批次一致性 |
| **混合批触发 `_pad_query_start_loc_for_fia` 断言** | 全 Decode 补齐要求真实请求数 `<=` 补齐后请求数；混合批则要求两者严格相等 | 检查图档位补齐逻辑与 `attn_state` 判定是否把混合批误标成全 Decode |
| **误以为异步调度一定零 H2D 输入拷贝** | 当本轮总输入扣掉可复用投机候选后，余量仍大于可复用的上轮采样 token 数时，仍需复制本轮 CPU 输入到设备 | 排查 CPU 拼表与 H2D 瓶颈须看真实 profiler，不能凭开异步调度断定零搬运 |
| **把线性注意力层喂给补了假请求的常规边界** | 常规 / FIA 边界在末尾补假请求段凑齐补齐行数，但 KDA / GDN 要求不含假请求（仅重复末位真实边界） | 线性注意力元数据必须绑定 `gdn_query_start_loc`，禁止混用 FIA 补齐边界 |

## 对照源码

### 怎么开与开销边界

准备输入无独立开关，每步非零 token 前向前必走。核心分流由三处配置决定：`VLLM_USE_V2_MODEL_RUNNER` 控制 `v0.30.0` 走 MRV1（默认）还是 MRV2[C11]；`speculative_config` 控制选行公式与重排阈值[C10]；`enable_chunked_prefill` 控制混合批标签归为 `ChunkedPrefill` 还是 `PrefillCacheHit`[C5]。

主机侧计算随本步 token 数线性增长（`np.repeat`、前缀和与 `torch.index_select`），`commit_block_table` 在正数断言通过后立即发起非阻塞 H2D 拷贝与 CPU 拼表重叠[C2]；异步调度下设备侧通过 `_prepare_input_ids` 补入上轮留卡采样词，异步投机则先按全接受乐观算长度、再由设备侧校正 `num_computed_tokens`[C13]。

### 源码位置

- **持久批次同步、输入展平与元数据（`v0.30.0`）**：零 token 早退见 `execute_model`[C6]；持久批次同步 `_update_states`、FIA 补假请求 `_pad_query_start_loc_for_fia` 与上游同步主体见 `model_runner_v1.py` 与 `gpu_model_runner.py`[C1]；`_prepare_inputs`、无草稿/带草稿选行、`_build_attn_state`、`_build_attention_metadata` 与 `gdn_query_start_loc` 见 `model_runner_v1.py`[C4][C7]。
- **槽位核、重排阈值与设计文档**：环形组、DCP 与 `(num_reqs + 1,)` 融合槽位核见 `block_table.py`[C9]；SFA 重排阈值断言与上游 `AttentionMetadataBuilder` 见 `sfa_v1.py` 与 `backend.py`[C14]；官方设计说明见 `ModelRunner_prepare_inputs.md`[S15]，离线核验底稿见快照[S16]。
- **口径与待核项**：A/C 两条请求、行宽 8、块长 4 与块表 `[7, 2]` / `[9]` 为手算示意设定[A]；各表公式与异步拷贝触发条件由源码推出[D]；不同批宽下 CPU 展平与 H2D 真实微秒耗时需实机 profiler 实测确认[I]。
