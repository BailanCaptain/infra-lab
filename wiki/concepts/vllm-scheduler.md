---
id: vllm-scheduler
title: Scheduler：每一步给哪些请求算几个 token
type: concept
legacyAnchors:
  调度器怎样排一步还差几个--截断--借块--记账: 从请求进度到本步的块分配
  常见误解: 请求还在排队为什么预算没用完
  生产边界与防坑速查表: 调度受限时先检查哪个参数
  放到-glm-双机一个-dp-组里的-r1: 混合缓存与投机占位怎样消耗一步预算
  多条请求时已有请求都在-decode余量怎样给新提示词: 混合缓存与投机占位怎样消耗一步预算
  复杂异构实战对照glm-双机-5-缓存组与-mtp-13-占位: 混合缓存与投机占位怎样消耗一步预算
  怎么开: 开箱启动配方与参数排障速查
  会报什么错: 开箱启动配方与参数排障速查
  开销和什么时候别开: 开箱启动配方与参数排障速查
summary: >-
  Scheduler 在 EngineCore 每步开头按「应算位置 − 已算位置」统一混排 prefill 与 decode：先在双预算、请求数上限和空闲 KV 块内续排 running 并处理抢占，再用余量接纳 waiting、打包增量 SchedulerOutput 并在步末更新进度并归还空闲块。
aliases:
  - 调度器
  - Scheduler
  - schedule
  - token budget
  - token 预算
  - token 名额
  - 名额
  - 调度一步
  - max_num_batched_tokens
  - max-num-batched-tokens
  - max_num_seqs
  - max-num-seqs
  - enable_chunked_prefill
  - enable-chunked-prefill
  - max_num_partial_prefills
  - max-num-partial-prefills
  - max_long_partial_prefills
  - max-long-partial-prefills
  - scheduler_cls
  - scheduler-cls
  - scheduler_reserve_full_isl
  - scheduler-reserve-full-isl
  - scheduling_policy
  - scheduling-policy
  - num_computed_tokens
  - num_scheduled_tokens
  - num_tokens_with_spec
  - long_prefill_token_threshold
  - long-prefill-token-threshold
  - waiting
  - running
  - prefill_schedule_interval
  - prefill-schedule-interval
  - Preemption
  - Recomputation
  - 抢占重算
chapters:
  - '12'
order: 10
sources:
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'raw:sha256-38af36d411736054fb629b1d478b30d72eca081e299a63fd8e66839045b8f6fb.md#L1-L857'
  - 'vllm@62d4bc3c:docs/configuration/optimization.md#L1-L158'
  - 'vllm-ascend@4fdaeb39:docs/source/developer_guide/Design_Documents/balance_schedule_refactor.md#L1-L84'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/batch_job_aware_scheduler.md#L1-L60'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L716-L1029'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1768-L1924'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L2301-L2479'
  - 'vllm@62d4bc3c:vllm/config/scheduler.py#L40-L406'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L2990-L3048'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_manager.py#L539-L580'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L2574-L2748'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1400-L1484'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_balance_schedule.py#L952-L971'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1713-L1731'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1991-L2024'
  - 'vllm@62d4bc3c:vllm/v1/engine/output_processor.py#L826-L857'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L3215-L3250'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L393-L420'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1089-L1118'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1619-L1630'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1777-L1794'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L398-L411'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: vllm-engine-core
    kind: builds-on
    note: 调度器是 EngineCore 每一步开头做的第一件事；谁在什么时候调它，写在那一页
  - to: kv-cache
    kind: builds-on
    note: 请求能不能推进，还要看有没有空闲 KV 块存下它的历史
  - to: continuous-batching
    kind: builds-on
    note: 每步动态重选批次、请求结束立刻补进新请求，是调度器统一混排的基础
  - to: chunked-prefill
    kind: builds-on
    note: 分块预填充把长提示词按剩余预算切段，避免单条长输入独占整步并拖慢 decode
  - to: prefix-caching
    kind: builds-on
    note: 前缀缓存命中时直接复用已算块，影响 waiting 准入差额与被抢占后的重算代价
  - to: async-scheduling
    kind: builds-on
    note: 开启异步调度时，调度器为在途结果追加输出占位，并在回调更新时按实际产出对账
contradicts: []
updated: "2026-12-28"
origin: gap
rawSources:
  - >-
    raw/sha256-38af36d411736054fb629b1d478b30d72eca081e299a63fd8e66839045b8f6fb.md
  - >-
    raw/sha256-6b43f1dfe0cea2d4bfb372bac99ee60cc28b9a3c5e26ad46cfc900ef07a0cbba.md
---

## 一步要算哪些请求、各算几个 token，谁来定？

一条新请求带着四个 token 进入[引擎循环](vllm-engine-core.md)，另一条请求还在生成。下一步能否让两条请求一起计算？`EngineCore` 中的 Scheduler 按输入位置分配预算。四个 token 占位置 `0..3`，即使本步把这四个位置都算完，也不代表能交回四个输出 token。

调度器用同一道位置减法统一安排 prefill（首轮提示词编码，可分多步完成）与 decode（逐轮继续生成新 token）。它对每条请求只盯两个数：

- **应该算到第几个位置**：提示词、已生成 token，加上开启投机解码时的待验证候选 token（异步调度下还计入在途输出占位）。
- **已经算到第几个位置**（`num_computed_tokens`）：调度器账本里记为已推进的位置进度。同步模式下对应已提交计算的 [KV cache](kv-cache.md)（注意力键值缓存）进度；经 `_update_after_schedule()` 提前推进或开启异步调度重叠后，该计数允许领先设备实际写完进度（步末回调再按真实接受数与在途占位对账回退）。

两者相减就是这条请求还差的工作量，每一步在预算内尽量补齐。刚到的请求整段提示词都没算；标准单缓存组请求（如 `Qwen3-8B`）在普通 decode 阶段只差上一步刚产出的 `1` 个输入位置。因为两者算的是同一道减法，prefill 和 decode 可以直接混排进同一步（至于计划送到 Worker 后，底层算子或图模式是否区分两阶段，属于 Worker 自决边界）。

统一调度需要承担三类代价：先续已在运行的请求（`running` 队列），新请求（`waiting` 队列）会多等几步；长提示词被预算切段后，首个输出 token 出现更晚；KV 块不足时会抢占（暂停并收回块）部分在跑请求，留待后续补算。

下面这张单步闭环架构蓝图把调度器一圈干的四件事全部铺开：上区是 `schedule()` 的双阶段排班（先给 `running` 续跑与按策略抢占、再用余量接纳 `waiting`，并嵌入 A/B/C/D `20` 位置预算的教学示意条）与右侧常驻队列与块池状态；下区是打包增量 `SchedulerOutput` 发给 Worker 执行，并在步末由 `update_from_output()` 回写进度、判停和归还 KV 块：

```wiki-diagram
file: scheduler-specimen-budget
```

沿用[分块预填充](chunked-prefill.md)先续老请求、再分剩余预算的规则，换一组独立请求看图里的 `20` 位置单步示意（假设并发名额与缓存块充足、不启用投机草拟 `draft_slots = 0`，四条请求均无已命中的可复用前缀）：A、B 已经在跑（`running`），各差 `1` 个位置；C、D 刚到（`waiting`），其中 C 带来 `27` 个尚未计算的提示词位置，D 排在它后面。调度器先给 `running` 续上差额（A、B 各用 `1` 个），再把剩余 `18` 个位置交给 C 算出首段提示词（C 余下 `9` 个位置留给下一步）；预算耗尽后，D 本步只能等待。

每排入一条请求，还必须确保本步及预留槽位跨过块边界时能借到足够的 KV 块。KV 块是显存里预先切好的固定格子（一块装多个连续位置）：手头已借块仍有空位时直接续写，跨过块边界需要新格子时才向空闲池申请；无外部传输连接器的常规场景下，块不足时 `running` 一侧通过抢占腾空间，`waiting` 一侧则顺延到下一步。

## 为什么按 token 设预算，还要另设请求数上限？

一条正在 decode 的请求，每一步通常只差 1 个位置。如果每步只算这一条，单次前向的权重读取、逐层调度与 NPU 算子下发成本都由这 1 个 token 独自承担。把多条请求凑成一批，可以让同一轮读取的权重服务更多输入、摊薄固定开销（具体是否受带宽或算子受限需以实测为准）。调度器每一步动态重选批次，某条请求结束、下一步立刻补进新请求，无需等整批同时完成——这种机制叫 **continuous batching（连续批处理）**。

只按请求条数封顶无法管住单步计算量与激活显存，因为不同请求的步长差距极大。以 `v0.34.0` 主基线上的标准稠密模型 `Qwen3-8B` 为例：一条 decode 请求一步只送入 `1` 个新位置，而一条新到达的 `2,000` token 提示词一步要送入 `2,000` 个位置，输入位置数相差 `2,000` 倍（实际前向耗时还受注意力读取的历史上下文长度影响）。因此调度器同时卡住静态上限与动态 KV 块池。下表列出 `v0.34.0` 昇腾常规 `vllm serve` 的默认档位（前提：CLI 早期探测阶段未初始化设备显存而落入 `< 70 GiB` 默认档、开启分块预填充、非 `throughput` 性能模式、非专用 batched-DP 批量数据并行且长度封顶未进一步收紧）：

| 约束维度 | 管控对象 | `v0.34.0` 常规 `serve` 默认值 | 越界时的行为 |
| --- | --- | --- | --- |
| 双 token 预算 | **调度位置预算**（`max_num_scheduled_tokens`）与**输入容量预算**（`max_num_batched_tokens`，有投机草拟时每条额外预扣 `draft_slots`） | `2048`（离线 `LLM` 类为 `8192`） | 截断长提示词，余量留给下一步 |
| 请求数上限 | 同时活跃的请求槽位数（`max_num_seqs`） | `256` | 常规请求满额即停止从 `waiting` 接纳新计算 |
| 空闲 KV 块 | 本步及前瞻预留位置所需的显存块余量 | 由显存量测后的块池决定，见[块分配](vllm-kv-block-allocation.md) | 常规无连接器下 `running` 触发抢占，`waiting` 暂缓接纳 |

这种双上限加块池的安排带来三处权衡：

1. **新请求排队变长**：优先保障 `running` 推进，高并发下新请求在 `waiting` 停留更久。
2. **长提示词首字变晚**：超过余量的提示词被拆成多步，首 token 延后，换来已有 `running` 请求不被单条长输入整步卡死。
3. **块荒时发生抢占（Preemption / Recomputation）**：当空闲 KV 块耗尽时，暂停部分正在运行的请求、收回其全部 KV 块，已算进度归零并退回 `waiting`，待稍后重新匹配前缀缓存再补算（重算）缺失段。抢占保留已生成的 token 编号，与请求收尾的区别见[抢占不是收尾](request-teardown.md#抢占不是收尾块还了请求还在)。

## 从请求进度到本步的块分配

在 `v0.34.0` 主基线下，每步开头同时设置两项上限：**调度位置预算** `token_budget`（初值 `max_num_scheduled_tokens`）与**输入容量预算** `input_budget`（初值 `max_num_batched_tokens`；开启投机草拟时每排一条请求还需额外预留 `draft_slots` 个草拟槽位，不开投机时 `draft_slots = 0`）。调度器先扫 `running` 队列，再扫 `waiting` 队列，每条请求依次过四关：

1. **算差额（还差几个位置）**。用「应算位置 − 已算位置」求本步需求。`running` 请求计入待验证候选 token，开启 async scheduling（异步调度：不等上步结果就先排下一步）时再计入在途输出占位；`waiting` 请求首次准入前会先查[前缀缓存](prefix-caching.md)，把命中的完整块计入「已算位置」，再拿全部已有 token 减去它作为待算差额（被抢占退回者还含已生成部分）。拿上图 `20` 位置预算做一次单变量对照：假设采用 `4` 格示意块、不开投机且完整输入容量预检通过，若 C 的 `27` 个位置中前 `12` 个恰好命中 `3` 个完整前缀块，它的待算差额就从 `27` 降为 `15`——A、B 用去 `2` 格后，C 这一步便能一次算完，还会留下 `3` 格预算给排在后面的 D（若 D 也满足并发上限与容量预检即可顺势接纳）。**前缀命中改变的是单条请求的待算差额，`20` 格总预算本身不变。**
2. **按双预算与阈值截断**。先检查剩余 `input_budget` 是否还装得下 `draft_slots`，再依次受正的单条上限阈值、`token_budget`、`input_budget - draft_slots` 与单请求最大长度约束。`running` 截到 `0` 时跳过当前条；`waiting` 若关闭分块且超剩余预算，或多模态视觉编码预算（见[多模态视觉编码与特征缓存](multimodal-encoder-cache.md#encodercachemanager-如何独立于文本-prefix-caching-复用特征)）/状态对齐使其归零，则直接终止本轮常规接纳。
3. **借 KV 块**。按「已算 + 本步要算 + 前瞻预留（lookahead）」折算所需块数。`Qwen3-8B` 这类纯注意力单缓存组模型（`FullAttentionSpec`）只核对 1 组块池；混合缓存组模型（Hybrid KV Cache Groups，例如同时含按位置线性增块的 `AttentionSpec` 与按请求定额留块的线性递推状态 `MambaSpec`）则在各组分别折算、总数不超空闲池时一次借齐（详见 [KV cache 规格](kv-cache-spec.md)）。
4. **扣双预算、发增量清单与步末更新进度**。安排 $n$ 个新位置后，`token_budget` 扣 $n$，`input_budget` 扣 $n + \text{draft\_slots}$。整步排完后，调度器先打包增量 `SchedulerOutput`（新请求进入 `scheduled_new_reqs`，连续运行的请求通过 `scheduled_cached_reqs` 传增量。抢占恢复时旧状态已撤销，随新请求一起发全量），随后不等 Worker 算完就调用 `_update_after_schedule()` 提前前移各请求的「已算位置」。待 Worker 执行完毕交回 `ModelRunnerOutput`，调度器再执行 `update_from_output()`：按投机拒稿数回退 `num_computed_tokens` 与异步占位、检查结束词元（EOS）、停止词元 ID 和长度上限（停止字符串由前端 `OutputProcessor` 在反分词时匹配），并对结束请求调用 `_free_request()` 归还物理块（同时排空延迟释放队列与处理外部 KV 加载失败清单）。

把单步四关放进 `v0.34.0` 双预算体系里看，`running → waiting` 漏斗无需按 prefill / decode 切阶段（是否走 ACLGraph 昇腾静态计算图回放留给 Worker 决定），同时协调草拟槽位预算（源码里 `draft_slots` 即 `new_slots_for_drafting`：例如输入容量剩 `10`、排 `4` 新位置配 `2` 草拟槽时，调度位置余 `6` 而输入容量仅余 `4`）、抢占止损，以及下方三节将依次展开的 `256/2048 = 12.5%` 纯 decode 占比、跨 DP 组 prefill 间隔节流与昇腾 `BalanceScheduler` 覆写链：

```wiki-diagram
file: vllm-scheduler-fig-dual-budget
```

### 边界与例外

`waiting` 与 `running` 两条队列的退路并不对称，几类改变执行路径的关键边界如下：

- **waiting 准入门槛**：在无外部 KV 传输连接器的标准 `v0.34.0` 下，同时满足「本步未发生抢占」「引擎未暂停」「活跃条数未满且双预算有余」时才接纳 `waiting`。关闭 [chunked prefill](chunked-prefill.md) 且单条上限为 `0` 时，队头新请求只要超剩余预算就直接 `break` 挡住后续请求。

  有远端 KV 时还要看 `loads_only`。即使活跃槽位已满或调度预算耗尽，未暂停的引擎仍可从异步队列先发起拉取，到货前不占运行槽或本步 token。`PAUSED_NEW` 时优先处理已持有 KV 的等待请求，不能据此继续接纳普通新请求。
- **完整输入容量预检（`scheduler_reserve_full_isl`，ISL 即 Input Sequence Length 输入序列长度）**：默认对 `waiting` 开启。第 3 关先检验「整条完整输入折算后的块数」能否装下，防止刚接进来就在后续分块缺块触发抢占。**预检容量与当场借块是两件事**：预检通过后仍只借本步所需与候选预留块，不会提前为未知输出预留全部空间。
- **running 缺块抢占与连接器止损（`fcfs` vs `priority`）**：`running` 借不到块时，在 `v0.34.0` 中会先检查两道止损条件——若外部 KV connector 仍有待异步释放的块（`has_pending_block_frees()`），或拟抢占对象的块无法立即释放（`_request_blocks_can_be_freed` 为假），本轮直接停止抢占跳出，避免白白踢掉请求却拿不到块。通过检查后，`fcfs`（先来先服务）挑 `running` 队尾，`priority` 挑「优先级数值、到达时间」最大者；被抢占者归还块、已算进度清零、清空候选并调用 `waiting.prepend_request()` 放回等待队列（`fcfs` 策略下插回队首；`priority` 策略下 `PriorityRequestQueue.prepend_request` 按 `(priority, arrival_time)` 重新入堆，不保证下次调度必居队首；本步若已排入还会退回 `token_budget` 与 `input_budget`）。**只要本步发生过抢占，就不再接纳任何 `waiting`**。
- **排入位置数 ≠ 产出 token 数**：截断会使安排量小于差额；分块 prefill 前几步只消化输入、无新输出；投机解码按实际接受数一次确认多个 token。余下预算无需强行填满，无符合条件请求时单步可远低于上限。

## 多个 DP 组怎样对齐 prefill 的节奏？

多 DP（数据并行）组各自独立调度，但跨组集合通信（如 MoE EP 混合专家并行）要求各组同步推进。如果某一组频繁混入长提示词，其余只跑 decode 的组就会反复空等。vLLM 支持按固定步数间隔对齐 prefill（`--prefill-schedule-interval`）：它只改变「哪一步放行 prefill」，不改变提示词长度，也不替代单步 token 预算。

先分清非放行步何时挡住新请求、何时暂缓已经在跑的 prefill：当引擎在非间隔步发出暂缓信号，且同时满足**“上次放行步没有留下未接纳的 `waiting` 请求”**与**“当前 `running` 中至少有一条非 prefill 请求（如 decode）可继续推进”**这两项前提时：

1. **挡住 `waiting` 新请求**：扫描 `waiting` 遇到待算位置多于 `1` 个的提示词请求时，立即停止接纳本地新请求，排在后面的请求一并顺延（异步拉取远端 KV 的分支先处理，不受这道本地计算闸门拦截）；
2. **暂缓 `running` 中的未完 prefill**：扫描 `running` 时，提示词尚未算完的分块 prefill 请求也会在本步暂停一轮，只让已在 decode 的请求继续生成。

下表给出间隔为 3 时的示意：第 0 步放行后 `waiting` 清空，`running` 含正在 decode 的 A 和未完 prefill 的 P；新请求 N 在第 0 步后到达。

| 引擎步号 | 本步调度策略 | 对请求 A / P / N 的影响 |
| --- | --- | --- |
| `0` | 放行 prefill（仍受预算与块池限制） | P 推进一段，A 正常 decode |
| `1、2` | 暂缓条件成立：仅续 decode，延后本地 prefill | A 继续生成；P 下一段与 N 首段暂停等待 |
| `3` | 再次放行 prefill，按正常队列与预算排程 | P、N 重新参与分配（不保证一步算完） |

这项节流自带四条护栏：纯 prefill 负载无 decode 可续时不空转；上次放行步仍有积压 `waiting` 未排空（容量受限）时自动停止暂缓；引擎从闲置恢复时步计数归 `0` 立即放行；普通单组（非 DP）引擎不发出该 **DP 跨组节流信号**。代价是部分提示词首字变晚，收益须在同一负载下实测权衡。

单组也能控制节奏。基线在 `data_parallel_size == 1` 时把间隔写入 `local_prefill_interval`，本地按实际执行步计数，首次立即放行。独立运行的稠密 DP 副本也各自计数。多组 MoE 由引擎协调，避免重复限流。

## 混合缓存与投机占位怎样消耗一步预算

先看前图第 3 栏的真实比例条：以 `v0.34.0` 常规 `vllm serve` 的默认预算（`max_num_batched_tokens = 2048`、`max_num_seqs = 256`）部署 **Qwen3-8B** 且不开投机解码为例。即使 `running` 跑满 `256` 条纯 decode 请求，每条本步仅消耗 `1` 个位置，整步也只占总预算的一小块：

$$\text{ratio}_{\text{decode}} = \frac{256 \times 1}{2048} = \mathbf{12.5\%}$$

| 指标（`v0.34.0` 常规默认：`2048` 预算 / `256` 条上限） | 算式 | 数值 | 工程含义 |
| --- | --- | --- | --- |
| 纯 decode 满载消耗 | $256 \times 1$ | **`256` token** | 先撞上 `256` 条请求上限，预算留白并非浪费 |
| 预算占用比例 | $256 \div 2048$ | **`12.5%`** | 剩余 `1,792`（`87.5%`）在未满条数时留给新提示词分块 |
| 255 条 decode + 1 条新请求 | $2048 - 255$ | 剩余 **`1,793` token** | 超过此长度的新提示词才触发分块预填充 |

当模型叠加**多步投机解码**（每步验证 $1 + k$ 个位置）或**混合缓存组**（同时包含全注意力与定长线性递推状态）时，调度四关的减法不变，但预算与借块出现三处放大效应：

1. **输入容量与草拟槽位双扣减**：安排 $n$ 个新位置时，调度位置预算 `token_budget` 扣 $n$，输入容量预算 `input_budget` 还要额外预扣本请求草拟槽位 `draft_slots`（如示意输入容量剩 `10`、排 `4` 新位置配 `2` 草拟槽，调度位置余 `6`、输入容量只余 `4`），防止草拟阶段挤爆 runner 缓冲（注意 `draft_slots` 不同于 KV 管理器前瞻 `lookahead`）。
2. **多缓存组一次汇总借齐**：混合模型每排入一条请求，需把所有缓存组的新增块缺口汇总后再与空闲池比一次，且线性状态层在 `mamba_cache_mode == "align"` 下触发 `_mamba_block_aligned_split` 对齐切分；否则预算切块不强行对齐 KV 逻辑块长。
3. **无前缀缓存复用时的昂贵抢占**：若关闭前缀缓存或状态层不可部分复用，被抢占请求的所有缓存组（包括线性递推状态）都会一并释放、进度清零并重走整段重算。

需要查看双机 16 卡混合模型 **GLM-5.3-Flash**（单组 `8192` 预算、`32` 条上限、MTP 多词预测 `1+3` 占位满载占 `128 / 8192 ≈ 1.6%`、5 组借块与 `20,000` token 分块尾状态脉冲）的逐项实算，请直接前往[GLM 双池状态与 MTP 分册](glm-5-3-flash-kv-and-mtp.md#混合模型批调度偏差与-kv-量化重定块推演)。

## 昇腾上跑的是哪个调度器

标准部署直接使用上游 V1 调度参数。向 `--additional-config` 传入已经移除的 `ascend_scheduler_config` 或 `profiling_chunk_config` 会触发未知键校验。

现在 `vllm-ascend` 在导入阶段通过平台补丁把上游 `Scheduler` 类包装为 `BalanceScheduler`（跨 DP 均衡调度包装类）。均衡开关默认关闭：`v0.34.0` 在关闭时直接调用 `super().schedule()` 透传回上游 V1 统一调度逻辑。开启 async scheduling 后，引擎在平台补丁之后懒导入上游 `AsyncScheduler`（继承替换后的类），关闭均衡时同样落回上游主循环（开启均衡闸门后的行为见 [Balance Scheduling](balance-scheduling.md)）。

昇腾另提供四类按场景开启的可选调度器变体（默认均不开启）：

| 调度器变体 | 适用场景与约束（`v0.34.0` 主基线） |
| --- | --- |
| [Recompute Scheduler](recompute-scheduler.md) | 仅限 PD（预填充/解码）分离的 decode 节点生效；P 节点告警并自动关闭，混合部署或无角色直接抛错 |
| [Short Request First](short-request-first.md) | 短提示词优先插队（要求 `fcfs` 且仅限 P 节点或 PD 混合节点，与批作业调度器互斥） |
| [Batch Job Aware Scheduler](batch-job-aware-scheduler.md) | 按批任务与长度层级排程（与短请求优先互斥） |
| DyntraLB | 动态负载均衡，未开启重计算调度时按异步配置选类 |

## 请求还在排队为什么预算没用完

预填和解码共用同一道位置减法，分路与图模式判定在 Worker 侧。纯解码时，并发条数可能先达到 `max_num_seqs`，多余的位置预算可供后续分块预填使用。若 KV 块已用完，即使先排 `running`，`fcfs` 仍可能抢占队尾，`priority` 则结合优先级和到达时间选择请求。

调大位置预算会增加试跑激活峰值，可能挤压 KV 池并拉长混排步的解码时延。只提高并发上限又可能使抢占更频繁。`v0.34.0` 默认使用上游 V1 调度器，不要再向 `--additional-config` 写入已移除的 `ascend_scheduler_config`。

## 开箱启动配方与参数排障速查

### 常用单命令启动配方（复制即跑）

长短提示词混部、希望限制单条长输入对在跑 decode 步的干扰时，可以在常规 `2048` 预算下叠加上限阈值 `--long-prefill-token-threshold`（`v0.34.0` 可直接复制运行）：

```bash
vllm serve Qwen/Qwen3-8B \
  --tensor-parallel-size 2 \
  --max-num-batched-tokens 2048 \
  --max-num-seqs 128 \
  --long-prefill-token-threshold 1024
```

多 DP 组配合 MoE 或高并发混部、希望按步数节律对齐各组 prefill 并启用优先级排队时，使用以下单命令配方：

```bash
vllm serve Qwen/Qwen3-30B-A3B \
  --data-parallel-size 2 \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --gpu-memory-utilization 0.85 \
  --prefill-schedule-interval 2 \
  --scheduling-policy priority
```

### 核心参数与自动预算派生

调度器没有总开关，每步必跑；以下启动参数作用于单个 DP 执行组（Python `EngineArgs`/`LLM` 用下划线名，CLI 用连字符名）：

| 参数与 CLI | 默认与合法范围（`v0.34.0`） | 关键生效规则 |
| --- | --- | --- |
| `--max-num-batched-tokens` | CLI 缺省 `None`（常规 `serve` 落 `2048`，离线 `LLM` 落 `8192`）；正整数 `>=1` | 单步输入容量上限，亦决定试跑峰值与缓冲尺寸；未设 `max_num_scheduled_tokens` 时两者相等 |
| `--max-num-seqs` | CLI 缺省 `None`（常规落 `256`）；正整数 `>=1` | `running` 并发槽上限，不限 `waiting` 队列长度 |
| `--enable-chunked-prefill` / `--no-enable-chunked-prefill` | 输入 `None` 按模型支持自动决定（除生成式 encoder-decoder 外默认 `True`） | 关闭时要求预算 `>= max_model_len`，且超余量新请求直接 `break` 阻塞后续 `waiting` |
| `--long-prefill-token-threshold` | `int`，默认 `0`（`0 <= v <= max_model_len`） | 大于 `0` 时截断单条请求本步位置数（`running` 与 `waiting` 均生效） |
| `--scheduling-policy` | `fcfs`（默认）或 `priority` | 写入 `SchedulerConfig.policy`；`priority` 按数值升序（数值越小越优先）、同值比到达时间 |
| `--scheduler-reserve-full-isl` / `--no-...` | `bool`，默认 `True` | `waiting` 准入先检查完整输入所需总块数，检查与实际当步借块分开 |
| `--prefill-schedule-interval` | 正整数，默认 1 | 基线单组由调度器本地计数，多组由引擎协调 |
| `--async-scheduling` / `--no-async-scheduling` | `bool \| None`，默认 `None` 自动判定 | 详见 [异步调度](async-scheduling.md#怎么开) |
| `--scheduler-cls` | 默认 `None` | 留空才按异步开关自动选类；显式指定类名会跳过自动切换 |

**预算与条数的自动派生顺序**：未显式传参时，先按硬件显存分档取默认表（`≥160 GiB` 为 `16384/1024`，`≥70 GiB` 非 A100 为 `serve 8192 / LLM 16384` 配 `1024`，其余为 `serve 2048 / LLM 8192` 配 `256`；`v0.34.0` 昇腾在 CLI 早期 `torch.npu` 未初始化时查询抛 `NotImplementedError` 落入默认 `<70 GiB` 档）；若 `performance_mode="throughput"` 则仅将未显式指定的项翻倍；随后封顶为 `条数 × max_model_len`，未显式传条数时再取 `min(条数, 最终预算)`。

### 报错信号与取舍边界

- **配置拦截**：预算/条数为 `0`、预算小于条数、关闭分块时预算小于 `max_model_len` 均抛 `ValueError`；混合模型 `mamba_cache_mode == "align"` 关分块触断言 `Chunked prefill is required for mamba cache mode 'align'.`。
- **抢占时的状态变化**：抢占不报错；`_preempt_request` 将状态置 `PREEMPTED`、`num_computed_tokens = 0`、`num_preemptions += 1` 并调用 `waiting.prepend_request()` 放回 `waiting`（`fcfs` 插回队首，`priority` 按 `(priority, arrival_time)` 重入堆），排查须看抢占指标与 `PREEMPTED` 事件。
- **权衡取舍**：先扫 `running` 保护在跑请求的代价是高负载下新请求排队更久；调小 `long_prefill_token_threshold` 可让更多新请求同批进入，代价是长提示词拆成更多步、首字更晚；增大 `max_num_batched_tokens` 会抬高启动试跑激活峰值、压缩 KV 块池并拉长混排步 decode 时延。

## 调度受限时先检查哪个参数

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **传入已移除的调度配置** | `AscendConfig` 严格拒收未知键 | 删去旧键，按调度目标选择上游参数 |
| **关闭分块预填充却未抬高 `max_num_batched_tokens`** | 关闭 `--no-enable-chunked-prefill` 时，要求单步预算至少等于 `max_model_len`，且生成式模型会打官方警告 | 启动期直接抛 `ValueError`；盲目抬高预算还会大幅推高试跑激活峰值、挤压 KV 块数 |
| **显式传 `max_num_batched_tokens < max_num_seqs`** | 两者同时显式给定且预算小于条数时，不会自动把条数调小 | 启动直接抛 `ValueError`；需确保预算 `>= max_num_seqs`（仅省略条数时才会自动收缩） |
| **误把 `max_num_seqs` 当成 HTTP 拒绝上限** | `max_num_seqs` 仅限引擎内 `running` 并发条数，不拦 `waiting` 排队长度 | 控制入口在途拒绝请配置前端准入控制（见 [API server 入口](api-server-entry.md)） |
| **混用 `short-request-first` 与 `batch-job-aware`** | 两者在 `NPUPlatform` 选类阶段严格互斥；短请求优先另要求 `policy='fcfs'` 且禁用于纯 D 节点 | 启动期直接抛 `ValueError`；按业务 SLA（服务等级目标）二选一 |
| **在混合部署或 P 节点误开 `recompute_scheduler_enable`** | Recompute Scheduler 仅支持 PD 分离的 `kv_consumer`（D 节点） | `kv_producer` 打 warning 忽略，PD 混合或无角色直接抛 `ValueError` |
| **误传 `scheduler_cls` 绕过自动 `AsyncScheduler`** | `scheduler_cls` 非空时直接加载指定类，即使 `async_scheduling=True` 也不会自动切 `AsyncScheduler` | 正常部署请留空 `scheduler_cls=None` 交由框架按异步开关选类 |

## 对照源码

### 源码位置

以下分别核对预算、进度更新和昇腾选类。

- **模型维度、底稿与官方设计文档**：`Qwen3-8B` 单组结构维度取自官方 `config.json`[S1]；调度器离线整理底稿见快照[S2]；上游优化与预算配置指南见 `optimization.md`[S3]；昇腾 `BalanceScheduler` 覆写设计与批作业感知调度器说明见官方文档[S4][S5]。
- **统一排步、增量输出、抢占止损与步末更新进度（`v0.34.0`）**：`schedule()` 双预算初始化与 `running`/`waiting` 双循环见 `scheduler.py`[C6]；`SchedulerOutput`（`scheduled_new_reqs` / `scheduled_cached_reqs`）、`_preempt_request()` 与 `_update_after_schedule()` 见 `scheduler.py`[C7]；`update_from_output()` 投机拒稿回退、停止判定与延迟释放队列排空见 `scheduler.py`[C8]；完整输入容量预检 `allocate_slots(..., full_sequence_must_fit=True)` 见 `kv_cache_manager.py`[C11]。
- **配置默认表、DP 节流与昇腾选类**：`SchedulerConfig` 校验与默认值见 `config/scheduler.py`[C9]；自动预算硬件分档与 `throughput` 翻倍见 `engine/arg_utils.py`[C10]；`DPEngineCoreProc` 步计数节流见 `engine/core.py`[C12]；昇腾扩展调度器互斥选类与 `BalanceScheduler` 覆写链见 `vllm_ascend/platform.py`[C13] 与 `patch_balance_schedule.py`[C14]。
- **推导与实测边界**：文中 A/B/C/D `20` 位置预算分配、DP 间隔 `3` 步排程与 `input_budget=10` 草拟扣减为教学示意[A]；`Qwen3-8B` 默认 `2048/256` 下满载 decode 占 `12.5%`、单步留白 `1,792` 与先扫 `running` 排队代价由源码规则推出[D]；本站 `Ascend 910B3` 真机实测基线暂未收录不同 `--max-num-batched-tokens`、`--long-prefill-token-threshold` 或 `--prefill-schedule-interval` 参数组合下的调度 CPU 耗时与混排尾延迟对照实测，相关权衡须在目标负载下实测确认[I]。
