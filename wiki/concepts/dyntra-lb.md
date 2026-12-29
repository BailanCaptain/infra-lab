---
id: dyntra-lb
title: DyntraLB：D 端各 DP 组按 KV 块数换人，少等最重的组
type: feature
legacyAnchors:
  两边都换不动时一笔写死的吞吐账: 何时值得暂停一条请求
  常见误解: 怎样验证均衡效果
  生产边界与防坑速查表: 核查解码节点的触发条件
  放到-glm-双机本部署没开也开不了: 混合注意力与多缓存组边界
  复杂异构实战对照glm-双机为何未启用与块尺偏差: 混合注意力与多缓存组边界
  混合注意力与多缓存组调度块长与触发阈值推演: 混合注意力与多缓存组边界
summary: >-
  DyntraLB 是 vllm-ascend 为 PD 分离解码节点提供的 DP 组间动态负载均衡：各组每步按请求 token 数估计 KV 块数并经 All-Gather 互报，在本地通过暂停或接纳调整参与者，减少跨组专家通信前的注意力等待。请求不跨组迁移、暂停不归还 KV 块。
aliases:
  - DyntraLB
  - DynTra
  - Dynamic Intra-Decoder Data-Parallel Load Balancing
  - dyntra_lb_config
  - DyntraLBScheduler
  - DyntraLBDPEngineCoreProc
  - 动态 DP 负载均衡
  - D 端 DP 负载均衡
  - KV 块数均衡
  - 暂停与抢占
  - bubble_threshold
  - long_req_block_threshold
  - lb_pause_request
chapters:
  - '12'
order: 70
sources:
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/dyntra_lb.md#L1-L163'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/dyntra_lb_scheduler.py#L45-L405'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_dyntra_lb_core.py#L121-L517'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_engine_core.py#L22-L43'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1426-L1454'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L2374-L2395'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1748-L1846'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L2557-L2579'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L2828-L2849'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L901-L918'
  - 'raw:sha256-3e07f4028502f4e2131e207ceedc843577a113f5e4d515cc6d16c782b6c39398.md#L1-L1125'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1795-L1845'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/dyntra_lb_scheduler.py#L1038-L1203'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L169-L174'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: kv-cache
    kind: builds-on
    note: 全注意力下 decode 步读取历史与 KV 块数正相关，这是 DyntraLB 按块数估计组间负载的前提
  - to: collective-communication
    kind: builds-on
    note: DyntraLB 依靠 All-Gather 汇集各组负载，其机制建立在集合通信的数据交换规则上
  - to: data-parallel
    kind: builds-on
    note: 各组为什么每一步要一起走、请求为什么一直留在派进去的那组
  - to: expert-parallel
    kind: builds-on
    note: dispatch 与 combine 把各组绑在一起；专家那一段的等待归 EPLB 管
  - to: dp-request-routing
    kind: builds-on
    note: 请求派进某 DP 组后终生不迁移，DyntraLB 在组内按步调整谁先上以缓解长短不均
  - to: pd-disaggregation
    kind: builds-on
    note: D 节点是什么，候选请求的 KV 怎样从 P 拉过来
  - to: balance-scheduling
    kind: alternative-to
    note: 同样防「等最重的组」但只数条数且仅用于 PD 混部，与本特性二选一互斥
  - to: eplb
    kind: alternative-to
    note: DyntraLB 在 dispatch 前按各组 KV 块数暂停/换人以压平注意力等待；EPLB 在 combine 前按热点重排专家以压平专家等待，两者管相邻两段
  - to: dynamic-chunked-pp
    kind: alternative-to
    note: 对照预填充分块与解码负载均衡，两者分别调节输入批量和各组运行队列
contradicts: []
updated: '2026-12-28'
origin: gap
rawSources:
  - >-
    raw/sha256-16c2ece421b5494c3468011118fda8b28b59e3a03ad29ba53c79243f56bf61de.md
  - >-
    raw/sha256-3e07f4028502f4e2131e207ceedc843577a113f5e4d515cc6d16c782b6c39398.md
---

## DyntraLB 是什么？

两组卡各处理一条请求，第一条只写了 100 个 token，第二条已经写了 16,384 个。下一步都只生成一个 token，为什么一组会等另一组？DyntraLB（Dynamic Intra-Decoder Data-Parallel Load Balancing）比较的是解码节点各组需要读取的历史长度。

先把几个前置概念对齐。[PD 分离](pd-disaggregation.md)把一条请求的 Prefill（预填充，处理输入提示词并建立缓存，可分块进行）和 Decode（解码，逐词续写输出）拆给两组机器：专做 Decode 的机器叫 **D 节点**，新请求带着 P 节点算好的 KV cache 过来。[DP](data-parallel.md) 把这个 D 实例划成多组，每组有自己的[调度器](vllm-scheduler.md)和几条队列：`running` 放正在算的请求，`waiting` 放已到达但尚未进入计算的请求。KV cache 按固定大小的物理块管理（见[缓存按块存放](kv-cache.md#缓存按块存放一个位置的-kv-写进哪一格)），序列越长占用的块越多。

看一个教学示意场景（每组最多同时跑 `4` 条，采用普通全注意力与等长历史块）。某一步结束时，DP0 正在跑 1 条很长的对话（按 `128` 块计）加 3 条 `1` 块的短问答；DP1 在跑 4 条 `1` 块的短问答，`waiting` 里还有 1 条已从 P 拉好 KV、按 `64` 块计的长请求。按请求条数看两组都是 `4` 条，但历史负载估计却是 DP0 的 `131` 块对 DP1 的 `4` 块。DyntraLB 让两组做一次 **All-Gather**（全收集集合通信：每组交出自己的数据，结束后每组拿到全体汇总），各自算出一致的计划：DP1 暂停 1 条 `1` 块的短问答，把 `64` 块长请求换进来；DP0 本步冻结，不再接新请求：

```wiki-diagram
file: dyntra-lb
```

换完之后，两组历史负载估计变为 `131` 块与 `67` 块。DP0 那条长对话原位不动；DP1 被暂停的短问答也留在 DP1，KV 块一块不还，等后续规划点到它再恢复。DyntraLB 唯一能动的旋钮，就是「下一步各组本地让谁上」。

这次换人的目标，是让 DP1 利用原本等待 DP0 的空窗顺便推进那条长请求。块数只是工作量估计而非设备耗时实测：规划器未逐项计时模型结构差异、投机解码草稿成本或算子波动。要验证是否真的减少了等待，须实测调整前后各组的计算完成时间、通信等待和被暂停请求的输出间隔（评测口径见[推理测量](inference-benchmarking.md)）。

## 为什么需要它：各组要在 MoE 通信点等最重的一组

**当 MoE（混合专家模型）的多个 DP 组共同参与跨组专家通信时，先算完本地注意力的组必须在通信点等最慢的组到齐。** 对于标准全注意力且执行条件相近的 Decode 请求，历史越长每步读取的 KV 越多，因此 KV 块数可近似代表注意力段负载；DyntraLB 通过调整本地参与者来压平这段等待。

在 [MoE](moe.md) 跨 DP 组的[专家并行（EP）](expert-parallel.md)里，每一层的注意力由各 DP 组在本组内部独立计算；到了专家层，各组必须一起进入 **dispatch**（把 token 派发到持有目标专家的卡）和 **combine**（把专家计算结果收回原卡）两轮集合通信（原因见[MoE 模型里两组为什么不能各跑各的](data-parallel.md#moe-模型里两组为什么不能各跑各的)）。下图画出两处可能出现组间气泡的位置：

```wiki-diagram
file: dyntra-lb-bubble
```

第一处等待在 `dispatch` 之前：标准全注意力每解码一个词都要通读该请求的全部历史（见[注意力读取开销](attention-cost.md#历史越来越长每一步注意力要读多少)），DP1 算完 4 条短问答后只能干等 DP0 读完长对话。第二处等待在 `combine` 之前：若某张卡持有的专家过于热门，其余组要等它算完交回（见[专家并行（EP）](expert-parallel.md)）。三套相邻均衡机制的分工如下：

| 机制 | 压平哪一处等待 | 调整动作 | 决策依据 |
| --- | --- | --- | --- |
| **DyntraLB** | `dispatch` 前：各组本地注意力段 | 各组下一步本地暂停或换入哪些请求 | 每条请求的估计 KV 块数 |
| **[Balance Scheduling](balance-scheduling.md)** | 同一处，侧重限制差距拉大 | 各组下一步还收不收新请求（仅 PD 混部） | 各组 `running` 的请求条数 |
| **[EPLB](eplb.md)**（专家负载均衡） | `combine` 前：专家计算段 | 调整专家在各卡的落位与热点副本 | 每个专家接到的 token 数 |

DyntraLB 与 Balance Scheduling 管同一段，启动检查强制二选一互斥；它与 EPLB 管相邻两段，源码中无互斥限制（二者叠加收益须按实机测量）。

启用 DyntraLB 要付三笔代价：一是**被暂停请求的时延拉长**且组内先来后到顺序被打乱，因此官方明确要求「Decode 吞吐比严格保持本地执行顺序更重要」；二是**每步额外多一次跨组集合通信**，并提前为候选请求从 P 预取 KV 占住本地块；三是**块数只是粗估**，不能直接等同于真实步长。

## 怎么算：数块、量失衡、组内换人

**规划器每步按三项口径衡量各组轻重并决定是否介入：**

- **单条请求的估计块数**：`ceil(请求全部 token 数 ÷ 配置的块长)`，每步重算（刚生成的新 token 纳入总长，独立于物理共享前缀或投机预留块）。按昇腾标准 `block_size = 128` 示意，`100` token 计 `1` 块，`8,192` token 计 `64` 块，`16,384` token 计 `128` 块。对比 [Balance Scheduling](balance-scheduling.md) 只数请求条数，`1` 块和 `128` 块在它眼里毫无区别，这是两者最根本的差异。
- **单个 DP 组的负载**：本组 `running` 队列里各条请求估计块数之和。
- **失衡度与触发阈值**：当门槛 `bubble_threshold >= 1` 时，量的是块数绝对差 $L_{\max} - \bar{L}$；当 `< 1` 时，量的是相对比例 $(L_{\max} - \bar{L}) \div L_{\max}$。默认值 `5.0` 表示 **`5` 块，不是 `5%`**。

把开头示例（门槛 `5` 块）代入绝对差公式：

$$\text{bubble} = L_{\max} - \bar{L}$$

| 阶段（示意，门槛 `5` 块） | 各组平均块数 $\bar{L}$ | 失衡度 $L_{\max} - \bar{L}$ |
| --- | --- | --- |
| 换人前（DP0 `131` 块，DP1 `4` 块） | $(131 + 4) \div 2 = 67.5$ 块 | $131 - 67.5 =$ **`63.5` 块** |
| 换人后（DP0 `131` 块，DP1 `67` 块） | $(131 + 67) \div 2 = 99$ 块 | $131 - 99 =$ **`32` 块** |

规划器启动时先做一次补空位（不受失衡门槛限制），再进入最多 `1,000` 轮迭代，直到失衡度低于门槛或本轮无动作可做：

1. **先补空位（循环外仅执行一次）**：哪个组 `running` 未满，按排队顺序把候选补进去。循环里不再补位，防止第 4 步刚暂停的请求立刻被补回。
2. **让最轻组变重**：在最轻组挑一对「`running` 里的一条 ↔ 候选里更重的一条」，选换完后离新均值最近的一对。示例里 DP1 用 `1` 块换 `64` 块，失衡从 `63.5` 降至 `32` 块。
3. **让最重组变轻**：在最重组同样尝试换成更轻候选。示例里 DP0 无候选可换。
4. **两组都无法替换请求**：比较暂停前后的估计吞吐量，决定是否暂时让最重组少跑一条。

循环结束后做两步收尾：同一组里块数相同的一出一进互相抵消；没有任何「进」动作的组标记为冻结（`freeze = True`），下一步不接新请求。

### 何时值得暂停一条请求

第 4 步按 `20000 + 19.2 × 最重组块数` 估计单步耗时，用运行请求总数除以耗时估计吞吐。暂停后分数更高就采纳。若分数相同，规划器优先撤回本轮刚补进来的请求，补位时写入的 `newly_added` 标记正是为此准备的。

两个常数没有物理单位，是代码里写死的启发式参数。代入换人后的状态（两组共 `8` 条，$L_{\max} = 131$），按每 $10^6$ 时间单位完成条数核算，停掉 DP0 任一条都会拉低吞吐估计：

$$\text{throughput} = \frac{N_{\text{running}}}{20000 + 19.2 \times L_{\max}}$$

| 候选方案（示意，每 $10^6$ 时间单位） | 算式 | 估计吞吐 |
| --- | --- | --- |
| 维持现状（`8` 条，$L_{\max} = 131$） | $8 \div (20000 + 19.2 \times 131) \times 10^6 = 8 \div 22{,}515.2 \times 10^6$ | **约 `355.3`** |
| 停掉 `128` 块那条（`7` 条，$L_{\max} = 67$） | $7 \div (20000 + 19.2 \times 67) \times 10^6 = 7 \div 21{,}286.4 \times 10^6$ | **约 `328.8`** |
| 停掉一条 `1` 块的（`7` 条，$L_{\max} = 130$） | $7 \div (20000 + 19.2 \times 130) \times 10^6 = 7 \div 22{,}496 \times 10^6$ | **约 `311.2`** |

注意不能把 `20000 ÷ 19.2 ≈ 1,042` 块当成固定暂停门槛：当总并发更高（如两组共 `100` 条、最重组 `249` 块含 1 条 `200` 块请求，另一组 `50` 块）时，停掉 `200` 块那条仅少 `1%` 并发却大幅压低 $L_{\max}$，公式吞吐上升便会触发暂停。

## 计划怎样落地：只传块数，下一步开头对号入座

**计划在当前步末尾生成、在下一步调度开头落地。跨组交换的只是一串定长整数块数，不包含任何请求编号；各组拿到自己那份计划后，在本地按块数匹配请求。**

每组引擎每步都会经过「全局是否仍有未完成请求」判断（空闲组陪跑机制见[在 vLLM 里，一个 DP 组由什么组成](data-parallel.md#在-vllm-里一个-dp-组由什么组成)）。只要全局还有任务且 DyntraLB 本步生效，各组执行三步闭环：

```wiki-diagram
file: dyntra-lb-flow
```

1. **准备候选**：先刷新 `waiting` 中被阻塞的请求，再尝试为尚未开始计算（`num_computed_tokens == 0`）的新请求预取远端 KV。单步最多考察 `2 × max_num_running_reqs − len(running)` 条未计算请求（失败尝试同样计入名额）。仍在异步拉取、连接器暂未给出结果、借不到块或超名额的请求排除在候选之外；被 DyntraLB 暂停且保留 KV 的请求直接进入候选。注意：连接器返回零远端命中或无需异步加载并不排除候选，因此「入选候选」不等于「全部历史 KV 已到齐」。
2. **All-Gather 互报**：每组把长度固定为 `2 × max_num_seqs + 2` 的 `int32` 向量广播汇总。前段依次填 `running` 各请求块数、候选各请求块数（不足补 `0`），倒数第二格写 `running` 条数作为分界，最后一格写本组是否见过超长新请求的标志。开头示例（上限 `4`）中 DP1 发出 `[1, 1, 1, 1, 64, 0, 0, 0, 4, 0]`。
3. **各自同跑规划**：所有组拿到完全相同的矩阵、运行同一份确定性算法，天然得出一致的本地计划 `{"out_blk", "in_blk", "freeze"}`，无需中心主控下令。

下一步调度开头先执行计划：拿 `out_blk` 在 `running` 中按块数匹配并暂停（同块数请求按队列先后顺序命中）；随后在持块等待队列 `kv_holding_waiting` 和普通 `waiting` 的准入循环中加一道闸门——计划生效时只放行 `in_blk` 点到的候选（若 `freeze = True` 则全部暂缓）。即便被计划点名，请求仍须通过 token 预算、并发上限、KV 块分配、LoRA（低秩适配器）与异步输出校验才能在当步真正执行。计划每步重算且仅用一次；每波请求的首步无上步计划，照常调度。

调度器先看持块等待队列，再看普通等待队列。入选后若有同步 KV 加载，就通过 `has_sync_kv_loads` 告知执行端。多模态请求还要安排编码输入，重复输入单独记账。

## 暂停、抢占、预取：三种状态怎么分

**DyntraLB 暂停只是这一步不让它算、KV 块全部留在显存；真正抢占是显存块不够时收回全部块并从头重算；预取是替尚未开跑且需远端加载的新请求先分块拉 KV。** 三者的对象、粒度和恢复方式完全不同：

| 机制 | 操作对象与粒度 | KV 块去向 | 恢复或进入候选条件 |
| --- | --- | --- | --- |
| **DyntraLB 暂停** | 一整条 `running` 请求，逐步决定 | **一块不还**，已算进度完整保留 | 排回 `kv_holding_waiting` 队首并列入候选；后续步骤计划点名或 DyntraLB 停用时直接续算，**免重算** |
| **真正抢占** | `running` 队尾（或按优先级）请求 | 全部收回，已算进度清零 | 排回 `waiting` 队首，重借块后从头重算（见[池子不够时](vllm-kv-block-allocation.md#池子不够时宁可抢占也不借一半)）；若开启重算调度则走[重算调度器](recompute-scheduler.md) |
| **候选预取** | `waiting` 中未开跑的新请求 | 需异步加载时先在本组借块、从 P 拉 KV | 异步拉取完成，或无需异步加载且未缺块、未超名额时进入候选，等待计划点名 |

排查日志时注意：被 DyntraLB 暂停的请求状态值同样设为 `PREEMPTED`，但会额外登记在 `_lb_paused_req_ids` 集合中；若后续触发真正抢占，调度器会先把它从暂停集合划掉，再释放其全部 KV 块。与 [RecomputeScheduler](recompute-scheduler.md) 同开时，系统会自动选用组合调度器类，暂停语义保持不变。这也划清了 DyntraLB 的边界：它**不能腾出显存**，也不负责把 KV 换出到主机内存（那是 [KV cache CPU offload](kv-cache-cpu-offload.md) 与 [Recompute CPU Offload](recompute-cpu-offload.md) 的职责）。

## 什么时候生效：两种模式与开启前提

**默认的 `dynamic` 模式平时休眠，直到某组收到一条估计块数严格大于 `700` 的新请求才唤醒，此后若连续 `256` 个有效规划步未见新的超长请求便重新休眠；`static` 模式在起止步区间内持续评估，官方仅建议排障时使用。两种模式默认都在每波第 `250` 步完成后的快照起生效。**

下图把步末定长 `int32` 互报向量、四步规划器、暂停与抢占边界，以及 `dynamic` 激活状态机与块长门槛的换算关系串在一起：

```wiki-diagram
file: dyntra-lb-fig-watermark-routing
```

- **`dynamic` 唤醒与休眠**：新请求入组时计算块数，严格大于 `long_req_block_threshold`（默认 `700`）即打标。休眠态下各组每步只做一次 `2` 个整数的 **All-Reduce**（全归约取最大值），只要有一组见过超长请求，所有组同步进入激活态；激活后只要任一组互报中的超长标志为真，就把 `256` 步倒计时清零。
- **步数起止口径**：`step_counter` 每波请求从零计数（所有组空闲结束一波时归零）；`start_step` 默认 `250`，`end_step` 默认 `-1`（不封顶）。`256` 步计数只在「已激活且处于起止区间内、实际汇总负载」的步骤递增。
- **门槛单位是「块」，不是 token**：在昇腾默认 `block_size = 128` 下，`700` 块对应 `89,600` token（需至少 `701` 块触发）；而对于单块很大的模型，例如每块 `2,048` token、上下文上限 `262,144` token 时，满长也只有 `128` 块（仅约红线的 `18.3%`），默认 `dynamic` 永不激活，必须调低 `long_req_block_threshold` 或改用 `static`。
- **超长请求只触发评估，不保证必暂停**：激活后是否换人或暂停仍完全取决于失衡度与吞吐公式判断。

启动检查包含四道硬门禁（不满足直接抛 `ValueError`），外加一道不报错的静默前提：

1. **必须是 PD 分离的 D 节点**：须配置 `--kv-transfer-config` 且 `kv_role == "kv_consumer"`；PD 混部与 P 节点均报错。
2. **DP 组数大于 `1`**：`data_parallel_size > 1`。
3. **调度器互斥**。关闭 `enable_balance_scheduling`。启用 DyntraLB 时平台还会自动关闭滑窗有界回放。`profiling_chunk_config` 已在 v0.34.0 移除，预填充分块见[动态分块](dynamic-chunked-pp.md)。
4. **单机部署前提**：官方要求该 D 实例的所有 DP 组位于同一台物理机。注意代码中的 `nnodes_within_dp > 1` 仅拦截「单个 DP 组跨多机」，若两台机各放一整组 DP，该公式算得 `1` 不会报错，但仍超出官方支持范围。
5. **不报错的暗门——模型必须是 MoE**：上游仅在「开 DP 且为 MoE」时构造 `DPEngineCoreProc`。稠密模型（如 `Qwen3-8B`）每个 DP rank 按独立引擎运行，配置校验全过、服务正常启动，但 DyntraLB 钩子**一次也不会被调用**；源码注释列出的验证模型为 `Qwen3-30B` 与 `Qwen3.5-35B` 等 MoE 架构。

## 混合注意力与多缓存组边界

**DyntraLB 用「总 token 数 ÷ 调度块长」估计注意力负载，这一近似在标准全注意力 MoE 上最准确，迁移到异构混合注意力模型时会受两重结构约束。**

- **线性状态层不随历史线性增重**：若模型多数层为定长递推状态（如 [线性注意力](linear-attention.md)），或稀疏注意力每步仅细读固定 `top-k` 位置，则每步耗时与总块数的线性相关性远弱于全注意力。
- **调度块长与多缓存组对齐粒度需区分**：DyntraLB 计算请求估计块数时读取 `scheduler.cache_config.block_size`（即各参与前缀缓存组中的**最小物理块长**），而多缓存组前缀对齐调度粒度则取各组块长的**最小公倍数（LCM）**——两者并不等同（例如全注意力块长 `128` 叠合线性状态组块长 `640` 时，`89,601` token 按 `block_size=128` 计 `701` 块可触发 `700` 块唤醒线，按 `LCM=640` 计仅 `141` 个对齐段；只有当底层 `block_size` 本身被放大到数百或数千 token 时，默认 `700` 块长请求阈值才会在上下文上限内永远触不到）。

关于双机 16 卡异构混合模型 `GLM-5.3-Flash`（`640` 块长下满长 `133,120` 仅占 `208` 块、单机多 DP 前提与 `67K` 抢占对比）的完整核算，请直接查阅[GLM-5.3-Flash 分册五：重算抢占与水位路由约束](glm-5-3-flash-pd-and-offload.md#重算抢占与水位路由在双机混合模型下的约束)。

## 怎样验证均衡效果

先确认阈值的单位。默认 `5.0` 表示相差 5 块，只有小于 `1` 才按 `(最重 − 平均) ÷ 最重` 计算。再对比各组步耗时、专家分发前的等待和暂停请求的尾延迟。块数只是工作量估计，专家计算本身的失衡则要看 [EPLB](eplb.md)。

请求仍归原来的组，暂停期间 KV 块继续保留，预取还可能提前占块。若目的是回收显存，应看抢占和[重算抢占卸载](recompute-cpu-offload.md)。

## 核查解码节点的触发条件

服务成功启动后还要确认实际使用的引擎进程。稠密模型不构造 `DPEngineCoreProc`，这条均衡路径不会触发。

| 症状 / 高频踩坑 | 真实根因与边界条件（`v0.34.0` 主基线） | 排查顺序与工程处置 |
| --- | --- | --- |
| **启动报未知键错误** | `dyntra_lb_config` **只认嵌套在 `scheduler_config` 内**，没有顶层兼容降级路径；顶层写同名键会被 `AscendConfig` 拒收 | 严格写成 `--additional-config '{"scheduler_config":{"dyntra_lb_config":{"enabled":true}}}'` |
| **服务正常启动却从未触发均衡** | ① 模型是稠密模型（非 MoE 不建 `DPEngineCoreProc`）；② 处于默认 `dynamic` 模式但无请求超 `700` 块，或未满 `start_step=250`；③ 块长很大导致上下文上限 `<= 700` 块 | 先核对是否为 MoE；排障阶段设 `mode="static"`、`start_step=0`、`enable_diagnostics=true` 短跑验证，压测前关掉诊断 |
| **启动直接抛 `ValueError`** | 违反四道检查之一：非 `kv_consumer`（混部或 P 节点）、`DP <= 1`、单 DP 组跨机（`nnodes_within_dp > 1`）、或同开 `enable_balance_scheduling` | 仅在单机多 DP 的 D 节点开启，并关闭互斥调度开关 |
| **短问答尾延迟毛刺明显变长** | `bubble_threshold` 设得过小导致频繁暂停、换人，打乱同组 **FIFO**（先进先出排队）顺序 | 适当调大 `bubble_threshold`，并确认业务确实以「D 端吞吐优先于单请求顺序」为目标 |
| **跨机两台各放 1 个 DP 组没报错但行为异常** | `nnodes_within_dp` 仅拦单组跨机，拦不住多组分多机，已超出官方单机解码实例支持范围 | 保持单个 D 实例的所有 DP 组在同一物理机内 |
| **与 `recompute_scheduler_enable` 同开担心互相覆盖** | 按重算和异步两项选择四种调度器之一，不会像其他调度器那样静默覆写 | 可安全同开；开启异步调度时自动切至 `AsyncDyntraLBRecomputeScheduler` |

## 对照源码

### 怎么开与调度器接入

仅在 D 节点配置，P 节点勿加[S1]：

```bash
vllm serve /path/to/moe-model \
  --data-parallel-size 2 \
  --kv-transfer-config '{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_consumer"}' \
  --additional-config '{"scheduler_config":{"dyntra_lb_config":{"enabled":true}}}'
```

- **配置默认值与嵌套约束**：`DyntraLBConfig` 全部默认值（`enabled=false`、`mode="dynamic"`、`start_step=250`、`end_step=-1`、`bubble_threshold=5.0`、`long_req_block_threshold=700`、`dynamic_max_step=256`、`enable_diagnostics=false`）、范围校验与仅认 `scheduler_config` 嵌套写法见 `ascend_config.py`[C7]。
- **调度器与引擎进程替换**：无重算调度时选 `DyntraLBScheduler` / `AsyncDyntraLBScheduler`，同开重算调度时选 `DyntraLBRecomputeScheduler` / `AsyncDyntraLBRecomputeScheduler`[C6]；引擎启动补丁将 `DPEngineCoreProc` 替换为 `DyntraLBDPEngineCoreProc`[C4]，而上游仅对 MoE 构造 `DPEngineCoreProc`[C8]。

### 源码位置与口径边界

- **块数估计、预取、落地与暂停**：单请求估计块数、候选预取上限、计划落地、准入闸门、`_lb_pause_request` 保留 KV 块与 `_preempt_request` 移出暂停集均位于 `dyntra_lb_scheduler.py`[C2]（上游抢占路径见 `scheduler.py`）。
- **四步规划、启发式吞吐与集合通信**：`_balance_load`、`calc_bubble`、`STEP_LATENCY_FIXED_OVERHEAD = 20000`、`STEP_LATENCY_PER_BLOCK = 19.2`、定长 `int32` 缓冲区、`run_balance_load`（挂于 `_has_global_unfinished_reqs` 后，不受 `dp_sync_interval=16` 限制[C9]）与 `_do_lb_allgather` 均位于 `patch_dyntra_lb_core.py`[C3]。
- **四道启动校验与节点口径**：`NPUPlatform` 四道 `ValueError` 校验见 `platform.py`[C5]，`nnodes_within_dp` 公式见上游 `parallel.py`[C10]，离线参考快照见[S11]。滑窗回放降级见[C12]，同步加载与编码输入见[C13]，同步间隔默认值见[C14]。
- **口径与待核项**：`4` 条并发 / `131` vs `4` 块与 `block=2,048` 门槛示例为教学设定[A]；失衡度 `63.5 → 32` 块、三档启发式吞吐 `355.3 / 328.8 / 311.2` 及「两组分两台算得 `nnodes_within_dp=1`」均由源码公式静态推出[D]；暂停不释放显存、`lb_newly_added` 生产路径未赋值致第一轮筛选为空属于源码推理[I]。待核：写死常数 `20000` 与 `19.2` 缺乏跨模型标定数据；与 EPLB、投机解码及异步调度组合的端到端尾延迟影响须按目标机型实测。
