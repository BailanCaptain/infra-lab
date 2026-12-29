---
id: continuous-batching
title: Continuous Batching：每步退旧补新、一维紧拼，打破静态批等待
type: concept
origin: direct
summary: >-
  摒弃整批对齐补零与慢请求锁死，按单步迭代动态挑选请求、一维无填充拼接 token，并在每步末尾对完结请求即退即释块；配合 waiting 与
  running 两队列、三道预算闸门及 LIFO 抢占重算，撑起高吞吐低延迟在线服务。
aliases:
  - Continuous Batching
  - 连续批处理
  - 迭代级调度
  - iteration-level scheduling
  - in-flight batching
  - 静态批处理
  - static batching
  - 随退随补
  - 两队列调度
  - ragged batching
  - FCFS
  - First-Come First-Served
  - 凑批
  - 动态攒批
chapters:
  - '02'
sources:
  - 'https://arxiv.org/abs/2309.06180'
  - 'https://arxiv.org/abs/2401.08671'
  - 'vllm@62d4bc3c:docs/configuration/optimization.md#L65-L118'
  - 'vllm@62d4bc3c:docs/design/arch_overview.md#L79-L90'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L34-L53'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/preempt_offload_connector.md#L5-L39'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L713-L748'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L716-L1115'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L929-L1024'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1497-L1524'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1853-L1898'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L2534-L2612'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/utils.py#L98-L140'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L2977-L3044'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L397-L411'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1401-L1794'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L1619-L1672'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L974-L1085'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L718-L751'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1778-L1819'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/cudagraph_utils.py#L558-L604'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L128-L144'
  - 'vllm@62d4bc3c:vllm/config/scheduler.py#L382-L391'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: prefill
    kind: builds-on
    note: 单条请求拆成 Prefill（提示词并行建历史）与 Decode（逐词续写）两阶段，是同一步跨请求混排的基础
  - to: kv-cache
    kind: builds-on
    note: 已算位置的历史状态留在显存复用，才允许每步只把新增 token 紧致拼入前向并在完结当步释放缓存
  - to: request-overview
    kind: builds-on
    note: 沿用单次引擎迭代的「调度 → 前向 → 采样 → 停止检查」四步闭环，将其扩展到多请求动态进出
contradicts: []
updated: "2026-12-28"
legacyAnchors:
  静态批处理为什么会白烧算力三笔硬浪费与单步迭代破局: 静态整批等待浪费在哪里每步怎样退旧补新
  qwen3-8b-算账推演三道调度硬闸门与-lifo-抢占重算: qwen3-8b-推演三道调度硬闸门与-lifo-抢占重算
  怎么开与核心观测旋钮: 在线启动调优与常见配置边界
  开箱启动配方与核心观测旋钮: 在线启动调优与常见配置边界
  生产边界与防坑速查表: 在线启动调优与常见配置边界
  常见误解: 两队列状态机waiting-与-running-怎样在同一条公式下流转
---

前面几站已经拆清了单条请求与历史复用的底层规律：[Prefill 与 Decode](prefill.md) 把生成拆成「并行处理提示词」与「逐词续写」两段，[KV cache](kv-cache.md) 把已算位置留在显存（HBM，高带宽显存）里免去重算（如何把这片显存切成定长块防碎片，见 [PagedAttention](paged-attention.md)）。但线上服务面对的是源源不断、长短悬殊的并发请求：单跑一条 Decode 请求时，每步只算 `1` 个新位置，却要把十几 GiB 权重从 HBM 完整读一遍，芯片矩阵算力大半空等带宽。把多条请求合进同一批（Batching）分摊一次权重读取，是提升单卡吞吐最直接的核心手段之一——问题在于，各条请求的提示词长度与回答长度千差万别，这一批到底该怎么凑？

先把两种凑批方式想成餐厅翻台——**锁死整桌等最慢食客吃完才翻台 vs 回转吧台步末退场、下一步按余量补新客**：

```wiki-diagram
file: continuous-batching-plate-revolving-bar
```

## 静态整批等待浪费在哪里，每步怎样退旧补新？

传统分类模型采用**静态批处理（Static Batching）**：凑齐一批请求后锁进一张 `[batch_size, seq_len]` 二维矩形张量，整批同进同出，直到**最慢**的那条请求命中结束符（`eos_token_id`）或长度上限，才统一释放显存并放下一批进场。在自回归生成场景下，这会同时制造三处空耗：

```wiki-diagram
file: continuous-batching-static-vs-iter
```

本节与下一节共用下面这组三条教学请求，共同前提是同步调度、FCFS、缓存块充足，关闭投机、前缀命中与额外预留。动态调度设单步有效预算 `token_budget = 8` 且并发槽位上限 `max_num_seqs = 2`；静态对照采用整批锁定，并在首轮允许矩形补齐到 `2×5`：

| 请求 | 到达时刻 | 提示词长度 | 实际生成长度 | 停止原因 |
| --- | --- | ---: | ---: | --- |
| **`R1`** | `t=1` 调度前 | `2` | `2` | 第 `2` 个输出命中结束符 `EOS` |
| **`R2`** | `t=1` 调度前 | `5` | `4` | 达到长度上限 `max_tokens = 4` |
| **`R3`** | `t=2` 调度前 | `3` | `2` | 达到长度上限 `max_tokens = 2` |

对照上图上栏的等比例时间轴，静态批处理拖了整整 `6` 步：

1. **短提示词补 `<pad>` 白跑乘加**：为凑齐二维矩形宽度，`R1` 在 `t=1` 被塞入 `3` 个无意义的 `<pad>` 向 `R2` 对齐，白占显存并在无效位置上空耗矩阵算力。
2. **短请求撞上 `EOS` 后陪跑空转**：`R1` 在 `t=2` 命中 `eos_token_id` 后早已写完，却因二维批次锁死无法离场，只能在 `t=3`、`t=4` 陪跑空转，占住的 `KV cache` 也退不回池子。
3. **新请求队头阻塞（Head-of-Line Blocking）**：`R3` 在 `t=2` 就已到达门口，明明 `R1` 已经停笔，却不得不等到 `t=4` 末 `R2` 跑完才在 `t=5` 随第二批入场，首词延迟（TTFT）被慢请求硬拖长。

由 Orca（OSDI'22）提出并成为 vLLM 执行底座的 **Continuous Batching**（连续批处理，论文亦称 iteration-level scheduling，迭代级调度），正是如上图下栏那样把重组粒度细化到每一次 `EngineCore.step()`——**每步末尾退旧、下一步按余量补新**，配合**一维无填充拼接（1D Ragged Batching）**，把同样的三条请求压缩到 `4` 步收尾：

- **步首动态选人，步末即退即释块**：`Scheduler.schedule` 每步只决定「本步让哪些请求各算几个 token」（记入 `num_scheduled_tokens`）。`t=2` 步末，`update_from_output` 调 `check_stop` 发现 `R1` 命中 `eos_token_id`，当场归还 `R1` 的缓存块并移出在跑列表；`t=3` 步首，新请求 `R3` 立即补位，与正在续写的 `R2` 同批混跑，并在 `t=4` 末双双释块离场（注意 `6` 步与 `4` 步对比的是迭代步数，不能直接等同于端到端延迟降低三分之一，因为不同批次的单步耗时随拼批宽度与历史长度变化）。
- **一维紧致拼接（零 `<pad>` 拼批）**：Worker 不再构造 `[batch_size, max_seq_len]` 二维矩阵，而在 `_prepare_inputs_impl` 里把本步入选请求的待算 token 头尾紧接，拍平成长度为 `total_num_scheduled_tokens` 的一维序列。如图下栏底轨：`t=1` 把 `R1(2)` 与 `R2(5)` 拼成长 `[7]`（`query_start_loc = [0, 2, 7]`）；`t=3` 把 `R2` 的 `1` 个生成词与 `R3` 的 `3` 个提示词拼成长 `[4]`（`query_start_loc = [0, 1, 4]`）。线性层与前馈网络（MLP）对紧凑行做一次大矩阵乘，注意力算子按 `query_start_loc` 与 `positions` 切回各自请求、只读各自历史缓存。

| 对比维度 | 静态批处理（Static Batching） | 连续批处理（Continuous Batching，vLLM V1） |
| --- | --- | --- |
| **调度重排粒度** | 请求级（整批同进同出，等最慢请求跑完才换批） | **迭代级（Step-level）**：每次前向 `step()` 重新选人与分额 |
| **输入张量形态** | 二维矩形 `[batch_size, max_seq_len]`，短序列补 `<pad>` | 一维紧致拼接 `[total_num_scheduled_tokens, hidden]` + `query_start_loc` 边界 |
| **完结退场时机** | 早完结请求锁在张量内空转，整批结束才释放显存 | `check_stop` 命中 `eos_token_id` 或 `max_tokens` **本步结束后归还已完成请求的块与槽位，下步调度时检查预算、并发槽和物理块后补位** |
| **新请求准入延迟** | 被批内长生成请求挡在门外，首字延迟剧烈抖动 | 通过预算、序列名额和默认的整段容量检查后，无需等在跑请求结束即可插空混跑 |

## 两队列状态机：waiting 与 running 怎样在同一条公式下流转

打开 `vllm/v1/core/sched/scheduler.py` 会发现：**vLLM V1 调度器内部并没有「纯 Prefill 轮」与「纯 Decode 轮」的切换开关**。它只维护一前一后两个容器与一条统一的进度差公式：

- **`waiting` 队列（待准入队列）**：存放刚到达尚未排上首轮、或中途因缺块被退回的请求（状态为 `WAITING` 或 `PREEMPTED`），默认按先来先服务（`FCFS`）双端队列排队，也可切为优先级（`PRIORITY`）堆。已持有 KV 块的等待请求单列到 `kv_holding_waiting`，有计算余量时优先接回。只等文法编译、还没算过一个位置的新请求仍在普通队列，暂时不能运行时记入 `deferred_waiting`。
- **`running` 列表（在跑活跃列表）**：存放已领到缓存块、正在逐轮推进的请求（状态为 `RUNNING`），执行器最多容纳 `max_num_seqs` 条。调度器默认按这个数接纳请求，也可用 `max_num_active_seqs` 设更低的在跑上限。下例沿用默认。

在同步、无占位且暂不考虑其他上限时，用 `num_tokens_with_spec` 表示提示、已生成词和草稿的总位置数。减去已排入计算的进度 `num_computed_tokens`，就能估算本步还要追赶多少位置。调度器可能提前更新进度，不能据此断定设备已写完缓存。

$$\Delta n_i = \min\!\big(\text{num\_tokens\_with\_spec}_i - \text{num\_computed\_tokens}_i,\ \text{token\_budget}\big)$$

异步调度还要把 `num_output_placeholders` 加入待算差额。

先后秩序完全由 `Scheduler.schedule()` 每步固定的**两趟扫描顺序——先保 `running`，再用余量接 `waiting`** 决定：

1. **第一趟扫 `running`**：优先给在跑老请求各分续写所需位置，保住流式吐字间隔（ITL）不卡顿。
2. **第二趟接 `waiting`**：仅当第一趟**未发生抢占**（`preempted_reqs` 为空），且 `token_budget`、并发槽位与空闲块仍有富余时，才在 `waiting` 和可异步加载 KV 的 `async_kv_waiting` 中按策略选请求。默认还要检查整段能否放得下，通过后再并入同一批次混跑；若 `waiting` 请求自身缺块，调度器直接 `break` 等待下一步，**排队再久的新请求也绝不会抢占正在生成的老请求**。

```wiki-diagram
file: continuous-batching-two-queues-trace
```

现在顺着上图逐步跟踪刚才这三条请求，看看每次调度结束时，谁留在队列里、谁拿到了下一个词：

| 迭代步 | 步首 `running` / `waiting` | 本步调度分配与剩余预算 | 一维拼批宽度与 `query_start_loc` | 步末 `update_from_output` 与 `check_stop` |
| --- | --- | --- | --- | --- |
| **`t=1`** | 空 / `R1、R2` | 接纳 `R1(+2)`、`R2(+5)` 入 `running`，剩预算 `8 - 7 = 1` | 纯提示词 `[7]`，边界 `[0, 2, 7]` | `R1`、`R2` 各得第 1 个生成词（已算/当前总长进度变为 `2/3` 与 `5/6`） |
| **`t=2`** | `R1、R2` / `R3` | ① 先续 `running`：`R1(+1)`、`R2(+1)`，剩预算 `6`；② 槽位 `2/2` 已满，挡住 `R3` | 纯解码 `[2]`，边界 `[0, 1, 2]` | `R1` 第 2 词命中 `EOS`，当场释块并由 `remove_all` 移出 `running`；`R2` 得第 2 词 |
| **`t=3`** | `R2` / `R3` | ① 先续 `R2(+1)`；② 槽位空出，从 `waiting` 接纳 `R3(+3)`，剩预算 `4` | **Prefill/Decode（P/D）混跑 `[4]`**，边界 `[0, 1, 4]` | `R2` 得第 3 词；`R3` 得首词 |
| **`t=4`** | `R2、R3` / 空 | 续跑 `R2(+1)`、`R3(+1)`，剩预算 `6` | 纯解码 `[2]`，边界 `[0, 1, 2]` | `R2`（满 `4` 词）与 `R3`（满 `2` 词）同批命中停止条件，双双释块退场 |

这里值得停下来核对一个关键问题：**第 `2` 步明明还剩 `6` 个 token 的预算，`R3` 的提示词只有 `3` 个 token，为什么仍然不能进来？** 因为本例设了 `max_num_seqs = 2`，两条并发序列名额已被 `R1、R2` 占满（另外，本步调度完成后步中新到达的请求，最早也要等到下一步 `schedule()` 才参与排队）；直到 `t=2` 步末 `R1` 命中 `EOS` 退场，`t=3` 才有空位让 `R3` 插空混跑。

再做一次只改单个变量的反事实对照：**只把 `max_num_seqs` 从 `2` 放宽到 `3`（其余设定不变），结果会怎样？** `R3` 会在 `t=2` 立即加入，三条请求本步分别计算 `1、1、3` 个位置，拼批宽度变为 `[5]`、边界变为 `[0, 1, 2, 5]`（余预算 `3`），四步宽度变为 `7、5、2、1`。`R3` 提前一步拿到首词，但 `R2` 仍需生成 `4` 个词——**新请求可以更早得到响应，整批工作负载却未必更早结束。**

## Qwen3-8B 推演：三道调度硬闸门与 LIFO 抢占重算

线上每一步调度都同时受三道硬闸门约束：① **单步 token 总预算 `max_num_batched_tokens`**（控制激活峰值与单步耗时，超长提示词自动走 [Chunked Prefill](chunked-prefill.md) 切分）；② **在跑上限**（默认取 `max_num_seqs`，满员即暂停接新单）；③ **物理 KV 块池余量 `allocate_slots`**（分页块池与寻址见 [PagedAttention](paged-attention.md) 与 [Block Table](block-table.md)）。

前两道闸门在步首即可静态判定，唯独第三道存在动态碰撞：**`running` 里的多条请求每步各长 `1` 个词，一旦空闲池被耗尽，某条在跑请求跨过整块边界借不到新块怎么办？**

```wiki-diagram
file: continuous-batching-specimen-preempt
```

为了看清生产块长下的显存抢占，下面切到 `v0.34.0` 主基线的 **`Qwen3-8B`**（`36` 层、`8` 个 KV 头、`head_dim = 128`，BF16 下每 token `144 KiB`；昇腾默认 `block_size = 128`，**每块固定占 $128 \times 144\text{ KiB} = 18\text{ MiB}$**），构造一个独立的 **`20` 块（`2,560` 个位置，合 `360 MiB`）** 微缩教学块池（已扣除永久保留的 `0` 号 `null_block`，单步预算 `2,048`）。按先后入场且均在 `running` 中的三条新请求记为 **`A`、`B`、`C`**：

这里的 `20` 块都是可分配数据块。假设同步调度、没有额外预留，`A` 在本步之后剩下的 `5` 格内结束。`C` 已算 `700` 个位置，另有一枚刚采样、尚未送回模型的词。恢复时若前缀完全未命中，才要重算全部 `701` 个位置。

| 演变时刻 | 三条请求的位置数与占块分布（`128` 词/块） | `allocate_slots` 判定与调度器动作 | 块池余量与后续恢复 |
| --- | --- | --- | --- |
| **步前稳态** | `A` 已算 `890`（占 $\lceil 890/128\rceil = 7$ 块，余 `6` 槽）；`B` 已算 `896`（占满 `7` 块，**余 `0` 槽**）；队尾 `C` 已算 `700`（占 `6` 块） | $7 + 7 + 6 = 20$ 块恰好占满池子 | 空闲块 `= 0` |
| **本步扫 `A`** | `A` 推进第 `891` 个位置，直接写进第 `7` 块剩余空槽 | 无需新块，`A(+1)` 顺利排入本批 | 空闲块 `= 0` |
| **本步扫 `B`** | `B` 推进第 `897` 个位置，跨过 `128` 边界需新借 `1` 块，`allocate_slots` 返回 `None` | 触发 **LIFO（后进先出）抢占**[^priority-preempt]：`self.running.pop()` 弹出队尾 `C`，调 `_preempt_request` 释放其 `6` 块（`108 MiB`），置 `PREEMPTED`、`num_computed_tokens = 0`，并由 `prepend_request` 插回 `waiting` **队首** | `B` 领走 `1` 块升至 `8` 块续跑；池内剩 `5` 块；因 `preempted_reqs` 非空，本步**停收 `waiting`** |
| **完结后恢复** | 若干步后 `A` 完结退场，归还所持有的 `7` 块 | 空闲块变为 $5 + 7 = 12 \ge 6$；排在 `waiting` 队首的 `C` 把「原提示词 + 已生成词」合并成 `701` 个位置（$\le 2048$）做一次宽 Prefill **重算（`RECOMPUTE`）** | `C` 重领 `6` 块从断点无缝续写，用户侧仅感知一次吐字停顿 |

[^priority-preempt]: **`PRIORITY` 策略下的抢占目标**：切换为优先级调度时，`priority` 整数越小优先级越高；抢占不再固定弹队尾，而按 `max(self.running, key=lambda r: (r.priority, r.arrival_time))` 驱逐优先级最低（同级最晚到达）的请求。

两个关键设计取舍需要分清：

- **为什么默认挑队尾（LIFO）驱逐？** `FCFS` 下队尾请求最晚入场、已生成词数往往最少，但提示长度和可复用前缀也会影响重算损耗，因此无法保证它的代价最小，同时保住队首老请求尽快完结腾出整片块。这也解释了**为什么 `--max-num-seqs` 不是越大越好**：盲目放大并发槽位会让过多请求涌入 `running` 每步 `+1` 吞噬块池，一旦撞破池容量就会陷入「缺块抢占 → 释放 → 重算 Prefill」的连环抖动，有效吞吐反倒断崖下跌。
- **为什么 vLLM V1 默认走 `RECOMPUTE`（释放重算）而非早期 V0 的 CPU `SWAP`？** 已生成词的 token 编号本来就留在 CPU 请求对象里；恢复时拼成一段连续序列在 Cube 矩阵核上扫一遍宽 Prefill，省掉经 PCIe 换出再换回 `18 MiB` 块的传输。哪种更快还要对照重算长度和实际总线带宽（若需把抢占 KV 暂存主机内存，须显式配置 `KVConnector`，见下表 `PreemptOffloadConnector`）。

## 落到昇腾部署：2048 默认批预算、ACLGraph 补齐与扩展调度器边界

把连续批处理搬上昇腾 NPU 时，`vllm serve` 的 `2048` 默认预算与 `ACLGraph` 档位补齐是两条最常遇到的问题：

```wiki-diagram
file: continuous-batching-specimen-padding
```

1. **为什么 `64 GiB` 昇腾卡跑 `vllm serve` 默认只给 `max_num_batched_tokens = 2048`？** 上游 `EngineArgs.get_batch_defaults` 按 `get_device_total_memory()` 分档（在线至少 `160 GiB` 时默认 `16384`，`70` 至不足 `160 GiB` 且非 A100 时默认 `8192`）；但解析命令行时 Worker 尚未启动，`NPUPlatform.get_device_total_memory()` 为防止在主进程提前触发单次全局 `torch_npu` 初始化而主动抛出 `NotImplementedError`，使外层落入 `device_memory = 0` 分支，在线 `vllm serve` 因此默认拿到 `2048` / `max_num_seqs = 256`（离线 `LLM` 为 `8192` / `256`；加 `--performance-mode throughput` 只翻倍未指定的默认值，见 [vllm serve 核心参数](core-cli-params.md)）。
2. **`ACLGraph` 档位补齐（Padding）会不会把连续批处理打回静态批处理？** **不会。** 在昇腾默认 **ACLGraph** 模式下，`dispatch` 选取兼容的图，`_pad_query_start_loc_for_fia` 调整请求边界。两者配合，把本步 `total_num_scheduled_tokens`（及纯 Decode 图下的 `num_reqs`）向上补齐到最近捕获档位（如 `19 → 24` 或 `32`），并将补齐尾部的 `slot_mapping` 填为 `-1` 以免污染物理 KV 块。补齐**只发生在单步算子回放层**；谁在步末 `EOS` 退场、谁在下一步从 `waiting` 补入、物理块何时借还，依然完全按步动态流转（多机 **DP** / **MoE** 陪跑见[多条请求同时跑](concurrent-requests.md)）。
3. **昇腾 `additional_config["scheduler_config"]` 四类扩展调度器的启用边界**：

| 扩展配置项（位于 `additional_config.scheduler_config`） | 替换的目标调度器类 | 适用拓扑与互斥边界（`v0.34.0` 主基线） |
| --- | --- | --- |
| **`recompute_scheduler_enable: true`** | [`RecomputeScheduler`](recompute-scheduler.md) / `AsyncRecomputeScheduler` | **仅限 P/D 分离的 D 节点**（`kv_role="kv_consumer"`）；混部节点开启直接抛 `ValueError`，P 节点告警忽略。可配 [`PreemptOffloadConnector`](recompute-cpu-offload.md) 将被抢占 KV 暂存主机内存免重算 |
| **`batch_job_sched_config.enabled: true`** | [`BatchJobAwareScheduler`](batch-job-aware-scheduler.md) / `BatchJobAwareAsyncScheduler` | 面向大批量并发防抢占抖动：限制活跃作业数 `max_jobs` 并预留安全块水位 `reserve_margin_blocks`；与 [`short_request_first_config`](short-request-first.md) 互斥（同开抛 `ValueError`） |
| **`short_request_first_config.enabled: true`** | [短请求优先](short-request-first.md) | 异步调度下给普通等待队列分车道。限 FCFS，排除 PD 分离的解码节点和批作业调度器。 |
| **`dyntra_lb_config.enabled: true`** | [动态负载均衡](dyntra-lb.md) | 用于 PD 分离的解码节点。与重算同开时先由平台选择组合实现。 |

在流水线并行部署中，先用 `--max-num-batched-tokens` 控制每步工作量。旧方案的耗时预测思路见[动态分块流水线](dynamic-chunked-pp.md)，当前平台已移除该调度器。

### Ascend 910B3 并发扩展实测标尺与相邻机制分工

在 `Ascend 910B3`（`CANN 9.1.0`、`Qwen3-8B` `TP=1`、`--gpu-memory-utilization 0.85`、`max_model_len=32768`、`INFO` 干净态）上，连续批处理分摊权重读取带宽的实测扩展曲线如下（完整八组实录见 [Ascend 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）：

| 并发请求数 (`c`) | 总输出吞吐 (`tok/s`) | 相对 `c=1` 吞吐倍数 | 中位 TTFT (`ms`) | 中位 TPOT (`ms`) | 单用户速率 (`tok/s`) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `c=1` | `12.73` | `1.00×` | `73.24` | `78.54` | `12.73` |
| `c=4` | `50.04` | `3.93×` | `161.14` | `79.28` | `12.61` |
| **`c=16`** | **`195.28`** | **`15.34×`** | `222.17` | **`80.77`** (`+2.84%`) | `12.38` |

并发从 `1` 扩到 `16` 时，16 条请求同批分摊同一份常驻已加载权重（`15.29 GiB` 实测驻留显存）的逐层读取，单用户中位 TPOT 仅微增 `+2.23 ms`（`+2.84%`），整卡输出吞吐跃升 **`15.34×`**（注：上述为 vLLM V1 连续批处理多并发实测，静态批处理与连续批处理的同机 A/B 对比暂无本站 `Ascend 910B3` 实测；前文 `R1/R2/R3` 6 步对 4 步与 `20` 块池均为机制教学示意）。

本页与四篇相邻机制页的分工边界如下：

| 相邻页面 | 负责的核心问题 | 与本页的分工界线 |
| --- | --- | --- |
| [Scheduler](vllm-scheduler.md) | 调度器类结构、预算闭环钩子与状态机源码 | 本页聚焦按步退旧补新、一维紧拼与抢占直觉，不重拆全量方法树 |
| [Chunked Prefill](chunked-prefill.md) | 长提示词跨步切块策略与 TTFT / ITL 权衡 | 单条新请求提示词超出 `max_num_batched_tokens` 时由分块预填充多步接力 |
| [PagedAttention](paged-attention.md) | 物理块分页、块表寻址与防碎片 | 本页聚焦完结释块与缺块抢占，物理池寻址与 FIA 算子归分页专页 |
| [异步调度](async-scheduling.md) | 主机 CPU 排步与 NPU 计算流跨步重叠 | 本页拆单步内的选人与拼批，跨步隐藏 CPU 调度气泡归异步调度专页 |

## 在线启动调优与常见配置边界

连续批处理与一维无填充拼批常驻开启、无独立开关；线上主要按显存余量与延迟目标显式设定 `--max-num-batched-tokens` 与 `--max-num-seqs`。

1. **大显存昇腾卡在线高吞吐基线**（显式覆盖初始化前守卫落回的 `2048` 默认预算）：

```bash
vllm serve /models/Qwen3-8B \
  --max-num-batched-tokens 8192 \
  --max-num-seqs 256 \
  --gpu-memory-utilization 0.85 \
  --max-model-len 32768
```

2. **稳态低 ITL 与防抢占保守基线**（收紧单步批预算与并发槽位，避免长输出同批跨块耗尽块池）：

```bash
vllm serve /models/Qwen3-8B \
  --max-num-batched-tokens 2048 \
  --max-num-seqs 64 \
  --gpu-memory-utilization 0.85 \
  --max-model-len 16384
```

运行期重点监控 `vllm:num_requests_running`（当前在跑数）、`vllm:num_requests_waiting`（排队深度）以及 `vllm:num_preemptions`（累计抢占次数）。`vllm:request_num_preemptions` 则是已完成请求各自遭遇抢占次数的直方图：若在跑数长期打满且抢占计数持续抬升，优先压低 `--max-num-seqs` 或抬高 `--gpu-memory-utilization`，再视前缀重复度配合 [Prefix Caching](prefix-caching.md) 减压；观测到 `num_tokens_padded` 大于实际调度词数时属 `ACLGraph` 单步档位对齐，无需为此关闭图模式。

## 对照源码

### 源码位置

- **论文与官方设计依据**：vLLM SOSP'23 论文结合分页块消除 `<pad>` 与外部碎片[S1]；Sarathi-Serve 阐述 Decode 优先与分块 Prefill 同批混跑折中[S2]；上游优化与架构文档定义 `RECOMPUTE` 抢占与 V1 统一调度循环[S3][S4]；昇腾文档说明 `ACLGraph` 图回放与 `PreemptOffloadConnector` 抢占卸载[S5][S6]。
- **V1 核心调度、抢占与步末停机回收（`v0.34.0`）**：`EngineCore.step` 驱动单步迭代闭环[C7]；`Scheduler.schedule` 先扫 `running` 续跑、再按余量接纳 `waiting`[C8]，接纳上限 `max_num_active_reqs` 的取值见[C22][C23]，`running` 缺块 LIFO 弹出并调 `_preempt_request` 置 `PREEMPTED` 退回队首[C9][C11]，`waiting` 缺块 `break` 不抢老单[C10]；步末 `update_from_output` 调 `check_stop` 判终态并立即归还 KV 块[C12][C13]。
- **昇腾默认预算、扩展调度器与一维图补齐**：`get_batch_defaults` 与 `NPUPlatform.get_device_total_memory` 初始化前 `NotImplementedError` 守卫决定在线 `2048` / `256` 默认值[C14][C15]；`NPUPlatform` 与 `AscendConfig` 校验互斥并装配可插拔 `scheduler_config` 扩展调度器[C16][C20]；`NPUModelRunner` 完成一维无填充拼批、`query_start_loc` 边界构造与 `ACLGraph` 档位补齐（尾部 `slot_mapping = -1`）[C17][C18]。解码图与通用图的选择顺序见 `dispatch`[C21]。
- **真机实测与算例口径**：`Ascend 910B3`（`Qwen3-8B` `TP=1`、`u=0.85`、`INFO` 干净态）在 `c=1 / 4 / 16` 并发下的实测吞吐与延迟（`12.73 → 50.04 → 195.28 tok/s`，`TPOT` `78.54 → 80.77 ms`）见真机实测摘录[M19]。`Qwen3-8B` 每 token `144 KiB`、每块 `18 MiB`（`20` 块 `360 MiB`）由模型配置精确推出[D]；`R1/R2/R3` 6 步对 4 步统一主算例（`token_budget = 8, max_num_seqs = 2`）、单变量放宽 `max_num_seqs = 3` 四步反事实与 `A/B/C` `20` 块抢占池均为机制教学示意[A]；静态批处理与连续批处理的同机 A/B 对比暂无本站 `Ascend 910B3` 真机实测，过高 `max_num_seqs` 诱发抢占抖动属工程归纳[I]。
