---
id: prepare-inputs-flow
title: 准备输入：把一步的请求计划拼成模型能吃的几张表
type: concept
legacyAnchors:
  填表前后还有什么持久批次形态元数据选行与补齐: 填表前后还有什么常驻请求行形态元数据选行与补齐
  先同步持久批次每步只改变了的那几行: 先更新常驻请求行再建立本步映射
  放到-glm-双机r1-这一步每张卡拼出什么: 多缓存组异构模型的输入扩展
  有多种缓存组时一步输入怎样配齐: 多缓存组异构模型的输入扩展
  常见误解: 重排阈值补齐断言与拷贝边界排查
  生产边界与防坑速查表: 重排阈值补齐断言与拷贝边界排查
  怎么开与开销边界: 重排阈值补齐断言与拷贝边界排查
  源码位置: 对照源码
summary: >-
  调度器每步只给「哪些请求、各算几个 token、新借了哪些块」；Worker 里的 model runner 把这些 token 首尾紧排成一维序列，逐个配上词表编号、请求内位置与 KV 写入槽位，再按请求记下边界、长度与选行并组装注意力元数据。批次行号、位置、槽位是三套不同的编号。
aliases:
  - prepare_inputs
  - _prepare_inputs_impl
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
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L682-L697'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1826-L1938'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L974-L1086'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L1134-L1268'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/input_batch.py#L29-L83'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L1619-L1672'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/attn_utils.py#L638-L668'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/block_table.py#L83-L127'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1665-L1694'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/attn_utils.py#L1347-L1400'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/pcp_manager.py#L421-L512'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/states.py#L9-L125'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1376-L1456'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/attn_utils.py#L338-L417'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L1596-L1618'
  - 'raw:sha256-e4f12a5796104845dfab8da750fe0d133bc33ed94c5605efb19d30b92df51244.md#L1-L1129'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_states/default.py#L489-L513'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_states/default.py#L654-L675'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/triton/block_table/compute_slot_mappings.py#L13-L55'
verified: [releases/v0.34.0, main]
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
updated: "2026-12-28"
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

每一步都会换行序，但请求历史可以留在原处。主机把行号映射和边界等小表异步送上卡（H2D），设备按索引写入常驻缓冲。几张表的长度一致还不够，行号与请求也必须对应，否则就会读写别人的历史。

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

1. **前向要等输入就绪。** 请求记录与块表常驻，每步只提交变化，再按本步顺序收集。即使开启[异步调度](async-scheduling.md)，新提示词、增量块号与行映射仍有搬运成本。上一步采出的词可以在设备上直接接入下一步。
2. **几张表必须严格对齐同一套行号。** 只要某张表仍按旧行序填写，A 的 token 就会带上 C 的位置、写进 C 的槽位、读到 C 的历史。若错位下标仍在合法范围内，程序不会报错，只会静默吐出乱码；越界才会触发索引或设备核报错。
3. **补齐出来的行必须显式标出。** 命中静态图（[ACL Graph](acl-graph.md)）回放档位或跨 DP 组宽度对齐时，总行数会向上补齐。补出来的行不是真请求，必须靠槽位填 `-1`、长度填 `0` 与边界规则将其隔离。

## A/C 第三轮如何拼接？

这一节把前图四列一格一格填出来，先看常驻请求行、本步 4 行紧排张量与按请求元数据的对应关系：

```wiki-diagram
file: prepare-inputs-flow-fig-ac-step3
```

填表原料有两份：调度器本步计划（每条请求算几个 token）和常驻请求行里的状态（每条请求已算位置、全部 token、块表）。设 A 占状态表第 0 行、C 坐第 1 行；二维 token 表每条请求占一行（按行宽 8 格示意），A 存 $a_0 \dots a_5$，C 存 $c_0 \dots c_2$。块长按 4 个位置示意，A 的块表是 `[7, 2]`，C 是 `[9]`：

$$\text{slot} = \text{block\_table}\!\left[r,\; \lfloor p / 4 \rfloor\right] \times 4 + (p \bmod 4), \qquad \text{token\_idx} = r \times 8 + p$$

| 推导字段（示意：本步 token 数 `[1, 3]`，行宽 8，块长 4） | 计算规则 | 本步结果 |
| --- | --- | --- |
| 每行属于谁（请求状态行号） | A 重复 1 次，C 重复 3 次 | `[0, 1, 1, 1]` |
| 组内序号 | 每条请求从 0 递增 | `[0, 0, 1, 2]` |
| 位置（`positions`） | 已算数 `[5, 0]` + 组内序号：`[5+0, 0+0, 0+1, 0+2]` | `[5, 0, 1, 2]` |
| token 表下标 / `input_ids` | `行号 × 8 + 位置 = [5, 8, 9, 10]` | `[a₅, c₀, c₁, c₂]` |
| 边界（`query_start_loc`） | 前缀和 `[0, 0+1, 0+1+3]` | `[0, 1, 4]` |
| 长度（`seq_lens`） | 已算数 + 本步 token 数 `[5+1, 0+3]` | `[6, 3]` |
| 块序号 / 块号 | $\lfloor p / 4 \rfloor = [1, 0, 0, 0]$；查 A 表 `[7, 2]`、C 表 `[9]` | 块号 `[2, 9, 9, 9]` |
| 槽位（`slot_mapping`） | `[2×4+1, 9×4+0, 9×4+1, 9×4+2]` | `[9, 36, 37, 38]` |
| 选行（`logits_indices`） | 每段末尾 `[1-1, 4-1]` | `[0, 3]` |

逐步核对七张表的因果关系：

1. **每行属于谁**：表里的重复行号用来手算归属。设备核可从边界与请求映射定位原行，无须主机逐格展开。
2. **位置（`positions`）**：已算数（A 是 `5`、C 是 `0`）加上组内序号；A 续在旧位置后得到 `5`，C 从 `0` 起算。
3. **词表编号（`input_ids`）**：表下标演示把历史铺平后的等价地址。实际由设备从提示词表取 C 的三个词，A 直接复用上轮采样的 $a_5$。
4. **边界（`query_start_loc`）**：对本步 token 数做前缀和并在开头补 `0`，长度比请求数多 1；第 $k$ 条请求占 `[边界 k, 边界 k+1)`，A 占 `[0, 1)`，C 占 `[1, 4)`，末项 `4` 即总行数。
5. **长度（`seq_lens`）**：已算数加本步 token 数，即本步算完后每条请求的总历史长度（A 看全部 6 个位置，C 看 3 个位置）。
6. **槽位（`slot_mapping`）**：位置除以块长，商查块表得物理块号，余数为块内偏移（详见 [block table](block-table.md#表怎样随请求变化槽位每步怎样算)）。
7. **选行（`logits_indices`）**：常规无投机路径取 `query_start_loc[1:] - 1`，即 `[0, 3]`，仅这两行送进输出头。

拼在一起的只是本步新 token，历史依然彻底隔离：线性层和前馈网络（MLP）让 4 行共乘同一份权重，注意力层则按边界、长度与各自块表只读本请求历史——即便同为位置 `0`，不同请求也会落在不同物理槽位。

## 填表前后还有什么：常驻请求行、形态、元数据、选行与补齐

现在把示意块长 4 换成 [Qwen3-8B](request-overview.md) 的 128 个位置。设普通文本、单一全注意力规格，36 层使用相同后端与头数。每步有效 token 数为 $T$、请求数为 $B$，输入和位置各占 $T$ 格，真实边界占 $B+1$ 格，单个缓存组提供一行槽位。块长改变了槽位的算术，前缀和与选行规律照旧。

```wiki-diagram
file: prepare-inputs-code-flow-qwen3
```

### 先更新常驻请求行，再建立本步映射

`NPUWorker._make_model_runner` 在纯多模态编码器服务中创建 `MMEncoderModelRunner`。普通生成从 `worker/v2/model_runner.py` 进入。`NPUModelRunner.execute_model` 复用上游 `GPUModelRunner` 的执行顺序，先清理结束请求、释放旧状态，再加入新请求、把本步新增块号攒进暂存区并通过 `apply_staged_writes` 一次性提交进设备块表。零 token 步仍可能有缓存传输任务。

请求存活期间占用固定状态行。本步的 `InputBatch` 则按执行顺序组织。比如 A 仍在第 7 行，C 在第 2 行，若本步顺序为 A、C，`idx_mapping` 就是 `[7, 2]`。换序只换索引。昇腾子类 `AscendInputBatch` 引用 `AscendInputBuffers` 的本步切片，下步会改写这些缓冲，不能把切片当历史快照。

### 再给这一步贴一个形态标签

`prepare_inputs` 进入 `_prepare_inputs_impl` 后更新主机长度镜像，异步上传行映射。`build_attn_state` 为普通生成批次按以下顺序判定，先命中先返回。

| 条件 | 给后端的形态 |
| --- | --- |
| 每条总长度都等于本步调度量 | `PrefillNoCache`，全是新上下文 |
| 否则每条只调度一个位置 | `DecodeOnly`，也可能包含最后一个提示词 |
| 否则扣除草稿后每条剩一个位置，或启用分块预填充 | `ChunkedPrefill` |
| 其余带历史的预填充 | `PrefillCacheHit` |

A/C 的长度是 `[6, 3]`，本步是 `[1, 3]`。开分块预填充时命中第三行。图分派和输入来源要分开判断。即使提示词末尾按解码形状回放，`prepare_prefill_inputs` 仍按实际进度从 `all_token_ids` 取词。随后 `prepare_pos_seq_lens` 写入位置与长度，`combine_sampled_and_draft_tokens` 接入上次采样及草稿并给出选行。

### 位置怎样找到缓存写入处

`prepare_attn` 按行映射收集块表，`AscendBlockTables.compute_slot_mappings` 按 `(num_groups, num_reqs + 1)` 启动二维 Triton 网格：前 `num_reqs` 路按请求计算真实写入槽位，末尾多留的那一路（`batch_idx == num_reqs`）专门把 `actual_num_tokens..max_num_tokens` 之间的尾部补齐槽位统一写成 `PAD_ID = -1`，防止后续写 KV 时误写进真实缓存块。普通单组未开上下文并行时，商查块号、余数给偏移。换到解码上下文并行（DCP）时要再看交错粒度和本卡归属，不能把全局位置直接当作本地偏移。

### 注意力元数据：一份底稿，按缓存组换上各自的块表和槽位

每个缓存组内按后端完整类名、缓存规格与头数归拢层。前面的 36 层能共享同组元数据。混合模型要逐组核对块表、槽位与构造器，详见[注意力后端](attention-backend-family.md#runner-怎样把层归拢成组)。

### 哪几行送去输出头

选行在准备输入时算好。普通生成在第二次调用 `sample_tokens` 中才用它从隐藏向量取行。未完成的提示词分块不能向用户发词。带 $k$ 个草稿的普通投机验证要比较连续候选，连同末尾预测共需 $k+1$ 行，详见 [NPUModelRunner](npu-model-runner.md)。

### 补齐的行不是新请求

主机先计算真实前缀和，再按图描述符处理融合推理注意力（FIA）的尾部。下图把“增量提交块号 → 异步上传行映射 → 设备槽位核填 `PAD_ID = -1`”与 A/C 四个真实位置补齐到宽度 `6` 时三张表的标法连在一起：

```wiki-diagram
file: prepare-inputs-flow-fig-h2d-packing
```

等宽且匹配图形状时，每条补齐请求沿用同一查询宽度。混批走虚拟请求分支时，如上图把 A/C 四个位置补齐到宽度 `6`，边界从 `[0, 1, 4]` 变为 `[0, 1, 4, 6]`（补一条虚拟请求单独包住末尾两个填充位）。若直接改成 `[0, 1, 6]`，C 就会多读两个填充位置。这也是边界缓冲预留 `max_num_reqs + 2` 格的原因。

## 多缓存组异构模型的输入扩展

`worker/v2/block_table.py` 负责按组算槽位，`model_states/` 下的模型实现再准备注意力元数据。线性注意力的状态按模型实现处理，不能套用每个 token 都写一对 KV 的公式。预填充上下文并行（PCP）由 `pcp_manager.py` 把全局批切成本卡局部批，重算局部长度，保存还原索引。进入采样前恢复全局顺序，详见[常驻缓冲与并行](model-runner-v2.md)。

## 重排阈值、补齐断言与拷贝边界排查

| 现象 | 先对哪两份数据 |
| --- | --- |
| 换批后输出串请求 | 对照排序后的请求 ID 与状态行映射，再用同一行检查块号 |
| 补齐断言失败 | 比较真实请求数、图描述符请求数和查询宽度。混批追加虚拟请求前两数必须相等 |
| 投机后长度偏大 | 区分主机乐观进度与拒绝草稿后的设备进度，检查回写时机 |
| 有异步拷贝仍在等 | 分开观察索引上传与设备核依赖，核对自适应验证下 FIA 长度回读 |

## 对照源码

- Worker 分流与主循环见 [C1][C2]。固定行与批次排序见 [C12][C13]。
- 输入拼装见 `_prepare_inputs_impl` [C3][C4]。常驻缓冲的 `AscendInputBuffers` 和补齐函数 `_pad_query_start_loc_for_fia` 见来源 5–6。注意力形态与分组见 [C7][C10]，槽位与 Triton `+1` 路 `PAD_ID = -1` 尾部填充见 [C8][C19]，上下文切分见 [C11]，默认模型的元数据入口见 `AscendModelState.prepare_attn`（来源 17–18）。
- A/C 行宽 8、块长 4 是示意设定 [A]，槽位与选行由公式推得 [D]。实际拷贝重叠比例需在目标设备采样 [I]。
