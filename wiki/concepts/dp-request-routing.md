---
id: dp-request-routing
title: DP 请求路由：新请求派给哪一个 DP 组
type: concept
legacyAnchors:
  放到-glm-双机node0-上一个前端给两台机器派活: 不走默认打分的几种情况
  复杂异构实战对照glm-双机上的-dp2-路由与场景-m-对照: 不走默认打分的几种情况
  双机-16-卡混合部署dp2-路由与场景-m-步宽对照: 不走默认打分的几种情况
  常见误解: 一条新请求进来派给哪一个-dp-组
  生产边界与防坑速查表: 部署模式约束与常见报错核对
summary: >-
  开启数据并行（DP）后，前端服务进程为每条新请求选定归属的 DP 组：请求头指定组号则直接派往并计入本前端在途数，否则综合在途请求兜底、队列条数与 KV 缓存占用率斜坡罚分挑出分数最小的组。本文基于 v0.30.0 主基线拆解选组优先级、计数同步滞后、偏斜代价、三种部署模式与运行边界。
aliases:
  - DP 请求路由
  - DP routing
  - DP 路由器
  - DP 负载均衡
  - DP load balancing
  - 选 DP 组
  - 前端路由
  - waiting × 4 + running
  - 流式会话亲和
  - streaming_reqs
  - get_core_engine_for_request
  - X-data-parallel-rank
  - data_parallel_hybrid_lb
  - external LB
  - hybrid LB
  - internal LB
  - DPAsyncMPClient
  - DPLBAsyncMPClient
  - lb_engines
  - engine_inflight
chapters:
  - '13'
order: 35
sources:
  - 'vllm@62d4bc3c:vllm/v1/engine/core_client.py#L111-L155'
  - 'vllm@ced6857a:vllm/v1/engine/core_client.py#L1350-L1490'
  - 'vllm@ced6857a:vllm/v1/engine/core_client.py#L1525-L1620'
  - 'vllm@ced6857a:vllm/entrypoints/generate/base/serving.py#L238-L256'
  - 'vllm@ced6857a:vllm/v1/engine/input_processor.py#L290-L315'
  - 'vllm@ced6857a:vllm/v1/engine/coordinator.py#L23-L56'
  - 'vllm@ced6857a:vllm/v1/engine/coordinator.py#L146-L176'
  - 'vllm@62d4bc3c:vllm/v1/engine/coordinator.py#L260-L292'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L1388-L1399'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L2154-L2200'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L2460-L2468'
  - 'vllm@62d4bc3c:vllm/v1/pool/late_interaction.py#L15-L36'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L174-L191'
  - 'vllm@ced6857a:vllm/config/parallel.py#L890-L905'
  - 'vllm@ced6857a:vllm/engine/arg_utils.py#L2160-L2285'
  - 'vllm@62d4bc3c:vllm/entrypoints/cli/serve.py#L80-L117'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1078-L1106'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: data-parallel
    kind: builds-on
    note: 理解 DP 组分工、各组独立调度器与 KV 缓存池、以及请求派定后终生不迁移的前提
  - to: prefix-caching
    kind: builds-on
    note: 前缀缓存只在单个 DP 组自己的 KV 池中命中，派到他组需要重算共享前缀
  - to: large-scale-ep
    kind: builds-on
    note: 大规模专家并行下单点内置路由易成瓶颈，需理解混合（hybrid）与外部（external）路由的演进动机
  - to: balance-scheduling
    kind: alternative-to
    note: DP 请求路由在入口按估计负载一次派定组别；Balance Scheduling 在派定后于组内准入侧通过全局闸门防止单组顶满滚雪球
contradicts: []
updated: '2026-12-03'
origin: gap
---

## 一条新请求进来，派给哪一个 DP 组？

单套服务拉起多个数据并行（DP）组后，外部流量统一进入前端 API server，每条新请求进门时都必须先确定落到哪一组执行。对普通文本生成请求，vLLM 默认前端先检查 HTTP 请求头是否显式写明了组号：写明了就直接派给那一组（同时计入本前端的在途计数）；没写明，就综合各组的本前端在途请求数、排队与在算条数以及 KV 缓存占用率算出一个负载分，派给分数最小的那一组。派定以后，这条请求从头到尾留在那一组。

先对齐四个前置概念：

- **DP 组与模型形态**：[数据并行（DP，Data Parallel）](data-parallel.md)把并发请求分摊给多组卡并行处理。稠密模型（如 `Qwen3-8B`）每组各自持有完整权重；[混合专家模型（MoE，Mixture of Experts）](moe.md)（如 `Qwen3-30B-A3B`）若叠加跨组专家并行（EP），路由专家会分散在所有卡上，各组合起来才是一份完整模型（单独开 DP 不等于跨组切分专家）。
- **EngineCore 与两条队列**：每个 DP 组各有一个独立的引擎核心进程（`EngineCore`）和调度器（`Scheduler`），手握两条队列——**running**（已经在算的请求）和 **waiting**（已经收进组内、正在等开算的请求）。
- **前端（API server）**：对外接收 HTTP 请求的服务进程，负责检查参数、套用对话模板、分词，再选定某一个 DP 组投递（进程分工见[七站分在三种进程里](request-call-chain.md#七站分在三种进程里)，入口预处理见[API server 入口](api-server-entry.md)）。
- **KV cache（键值缓存）**：存放每条请求已算过历史上下文的缓存池，按 DP 组各自独立管理，跨组不共享。

看一个最小例子（数为示意）：两组 `DP0`、`DP1`，单前端进程（$N_{\text{api}} = 1$），此刻 `DP0` 有 `6` 条请求正在算（`running = 6`，在途 `inflight = 6`），`DP1` 有 `3` 条正在算（`running = 3`，在途 `inflight = 3`），两组都没有排队请求（`waiting = 0`），KV 缓存占用率都不超过 `50%`。

- **请求 A** 的请求头写了 `X-data-parallel-rank: 0`。前端跳过负载打分和本地 `waiting` 补记，直接派给 `DP0`，同时把 `DP0` 的本地在途计数 `engine_inflight` 加 `1`（变成 `7`）。上游如果有自己的智能网关想把特定请求钉到某一组，走的就是这条路。
- **请求 B** 没有写组号。前端查自己的计数表给两组打分：`DP0` 得 `max(7, 0 + 6) = 7` 分，`DP1` 得 `3` 分，因此把 B 派给分数更小的 `DP1`。派出以后，前端先在本地给 `DP1` 的 `waiting` 加上前端个数（单前端即加 `1` 条），并把 `DP1` 的 `engine_inflight` 加 `1`（变成 `4`），用来补偿统计推送的间隔；这改的是前端本地估计，并不意味着请求已经进到目标引擎的真实队列里。

```wiki-diagram
file: dp-request-routing-specimen
```

上面的例子按请求头有没有组号分成两条路：写明组号的跳过打分与本地 `waiting` 补记，但仍记录在途占位；没写组号的普通生成请求才走打分选组。此外，做查询与文档匹配评分的池化模型请求（late interaction）另有一条按缓存键固定选组的规则（后文展开）。无论走哪条路，请求最终都通过进程间消息送入目标 `EngineCore` 的输入队列，等下一圈调度再收进该组的 `waiting`。

**派定以后终生不换组**（注意与 MoE 模型在每一层网络内部给每个 token 挑专家、可能发往外卡计算的层内 `router` 区分：DP 请求路由只在进门时给整条请求选定一次归属 DP 组）。请求所需的 KV cache 从归属组的显存池里分配，后续每一步生成都由该组调度器安排；组与组之间没有迁移在跑请求的机制，所以进门这一次选择决定了这条请求全生命周期的落点。

## 为什么要挑，挑偏了代价在哪？

**数据并行多出来的吞吐，来自多组卡同时各算各的请求；请求分得越均匀，每组排队越短，各组手上的工作量也越接近。一旦挑偏，代价会落在四个环节：排队放大、独立 KV 池抢占、MoE 每步对齐陪跑，以及前缀缓存失效。**

如果不挑、把流量都灌进 `DP0`，`DP1` 那组卡和权重就会闲置，整机并发退回单组水平。在跨组 MoE 部署里更糟：`DP1` 即使一条真实请求也没有，也得每一步造假批陪着跑（原因见[MoE 模型里，两组为什么不能各跑各的](data-parallel.md#moe-模型里两组为什么不能各跑各的)），卡在耗电空转却不产出。简单轮流派发（第 1 条给 `DP0`、第 2 条给 `DP1`……）同样不够：请求的长短差异极大，一组可能被几条长提示词或长生成请求占满，轮到它时它并不空闲。

因此默认前端按各组当前负载打分：综合本前端在途请求数 `inflight`、引擎上报的 `waiting + running` 队列总条数，以及 KV 缓存占用率超过 `50%` 后对排队请求的线性斜坡罚分——当某组显存紧张、排队消耗极慢时，新请求就会被强力推向显存更宽裕的组。

但前端打分只看得见请求条数与组级 KV 占用率，看不见新请求的提示词有多长、还要生成多少 token，手里的快照又有滞后，所以生产中仍会出现挑偏。挑偏的代价有四种：

1. **排队放大。** 每组能同时计算的请求条数有上限（见[请求数上限](vllm-scheduler.md#为什么按-token-设预算还要另设请求数上限)）。派进已满的那组，新请求只能在它的 `waiting` 里苦等；另一组即使有空位也接不走，首字等待时间（TTFT）拉长。
2. **独立 KV 池抢占。** 每组维护各自的 KV 块池。长请求扎堆在一组，该组 KV 块率先耗尽，后进来的请求被迫抢占重算（见[一组的请求共用一个池子](concurrent-requests.md#kv-块一组的请求共用一个池子不够时最后进来的让位)），而另一组的空闲显存帮不上忙。
3. **MoE 每步对齐与陪跑。** 跨组专家并行下，所有 DP 组每一步一起进出专家通信，并按最宽那组统一选路；在图模式、`ALLGATHER` 或 `MC2` 等满足补齐条件时各组步宽还会统一拉齐（见[再补到两组的最大值](concurrent-requests.md#再补到两组的最大值)；逐算子 eager `ALLTOALL` 路径下允许各组保留不等步宽）。负载扎堆拉高共同步宽或拖离快路径，轻载组被迫跟着拉宽甚至空转陪跑；即便步宽一致，历史上下文更重的那组读 KV 耗时更长，快组仍要在通信同步点干等（见[快的组要在通信点上等慢的组](balance-scheduling.md#为什么需要它快的组要在通信点上等慢的组)）。
4. **前缀缓存隔离。** [前缀缓存（Prefix Caching）](prefix-caching.md)把相同开头已经算好的 KV 块直接复用，但缓存索引只留在各组自己的池子里。两条开头完全相同的请求一旦被派到不同组，这段共同开头就要在两组各算一遍、各存一份。默认打分只看条数和组级 KV 占比，不检查提示词前缀。

用一组示意数字看第 4 种代价。设单个 KV 块装 `16` 个 token，前缀缓存只复用写满的整块；请求 P 与 Q 开头共用同一段 `2,048` token 的系统提示，后面各自跟 `100` token 的用户提问，P 已在 `DP0` 算完：

$$B_{\text{prefix}} = \frac{2{,}048}{16} = 128\text{ 块}, \qquad T_{\text{same}} = 2{,}148 - 128 \times 16 = 100\text{ 个 token}$$

| 派发去向（示意：共同前缀 2,048 token + 提问 100 token） | 算式 | Q 实际需计算的 token 数 | 前缀缓存块变化 |
| --- | --- | --- | --- |
| Q 与 P 落在同组（`DP0`） | $2{,}148 - 128 \times 16$ | **100 个 token** | 复用 `DP0` 已有 128 块 |
| Q 被派到另一组（`DP1`） | $2{,}048 + 100$ | **2,148 个 token** | `DP1` 额外另存 128 块 |

同组时 Q 只需算自己那 `100` 个 token；错派到另一组，整段 `2,148` 个 token 全部重算，白白多算了 `2,048` 个 token 的共同前缀。这一代价只在开启前缀缓存时出现；关闭时无论派给哪组都会完整重算。

## 怎么挑：把一次选组一步步算出来

**前端每派一条普通文本生成请求，按固定顺序走完四步：看请求头、逐组算分、本地补记、登记投递**（自 `v0.34.0` 起，最前面还会先查流式输入会话亲和 `streaming_reqs`，命中在途请求直接复用原组，详见文末四版本矩阵）。

1. **看请求头。** 前端从 HTTP 请求头 `X-data-parallel-rank` 中读取组号。值能解析成整数时，直接选中该组，跳过后面的逐组打分与本地 `waiting` 补记，但**仍会把该组的本地在途计数 `engine_inflight` 加 `1`**。值不是整数当作没写；是整数但超出 `0` 到「组数 − 1」范围时，请求在入口就被直接拒绝。
2. **逐组算分。** 从当前扫描起点 `eng_start_index` 依次往后比较，只有得分**严格小于**当前最小值才替换，平分时先比到的组胜出。每次选组结束后，起点自动往后旋转一组，避免多组平分时长期偏向 `DP0`：

$$\text{Score}(g) = \max\bigl(N_{\text{api}} \times \text{inflight}_g,\; \text{waiting}_g + \text{running}_g\bigr) + 6 \cdot \max\bigl(0,\; u_{\text{KV},g} - 0.5\bigr) \cdot \text{waiting}_g$$

这条公式拆成两项就很好懂：
- **基础项（在途兜底）**：取「本前端发给该组的在途请求数 × 前端总个数 $N_{\text{api}}$」与「协调器快照里的 `waiting + running`」两者的较大值。`engine_inflight` 只在本前端发出时加 `1`、收到完成回执时减 `1`，**不会被协调器发来的滞后快照清零**；突发流量涌入时，哪怕引擎还没来得及报数，前端也能把请求均匀摊开。
- **KV 压力斜坡罚分**：当某组 KV 缓存占用率 $u_{\text{KV}} \le 50\%$ 时，队列消耗较快，额外罚分为 `0`；一旦超过 `50%`，说明显存开始吃紧，每条 `waiting` 的额外罚分从 `0` 线性爬升，到 $u_{\text{KV}} = 100\%$ 时每条 `waiting` 额外加 `3` 分（当基础项由 `waiting + running` 决定、而非被 $N_{\text{api}} \times \text{inflight}$ 兜底顶住时，叠加基础项的 `1` 倍后总计 `4` 倍权重），强力把新请求推往显存更空的组。
3. **本地补记计数。** 给选中组的本地 `waiting` 加上前端总个数 $N_{\text{api}}$，同时将该组 `engine_inflight` 加 `1` 并旋转扫描起点。本地 `waiting` 只是两次推送之间的临时估计，协调器推来新快照时会整表覆盖 `waiting / running / u_KV`，但保留 `engine_inflight`。
4. **登记归属并投递。** 前端在 `reqs_in_flight` 字典里记下这条请求归属哪组（方便客户端取消时精准通知），再通过 **ZMQ**（ZeroMQ，轻量级进程间消息传输库）送入目标 `EngineCore` 的输入队列；若此时所有组都处于休眠状态，前端顺带发消息给 DP 协调器把各组一起唤醒（见[什么时候停，怎样再叫醒](data-parallel.md#什么时候停怎样再叫醒)）。

用一组示意数字手算连续到达的四条请求。设单前端 $N_{\text{api}} = 1$、初始扫描起点为 `DP0`；刚收到的快照显示 `DP0` 有 `0` 条 waiting、`6` 条 running（在途 `6`），`DP1` 有 `0` 条 waiting、`3` 条 running（在途 `3`），两组 KV 占用率均 $\le 50\%$。随后在 `100 ms` 推送窗口内依次来了 A、B、C、D 四条，只有 A 带着请求头组号 `0`：

| 到达请求（单前端 $N_{\text{api}} = 1$，$u_{\text{KV}} \le 50\%$，示意） | DP0 得分 | DP1 得分 | 派发去向 | 本地状态更新 |
| --- | --- | --- | --- | --- |
| 请求 A（带头组号 `0`） | 跳过打分 | 跳过打分 | **DP0** | DP0 `inflight` $6 \to 7$（不改 `waiting`） |
| 请求 B | $\max(7,\, 0+6) = 7$ | $\max(3,\, 0+3) = \mathbf{3}$ | **DP1** | DP1 `waiting=1`、`inflight=4`，起点转至 `DP1` |
| 请求 C | $\max(7,\, 0+6) = 7$ | $\max(4,\, 1+3) = \mathbf{4}$ | **DP1** | DP1 `waiting=2`、`inflight=5`，起点转至 `DP0` |
| 请求 D | $\max(7,\, 0+6) = 7$ | $\max(5,\, 2+3) = \mathbf{5}$ | **DP1** | DP1 `waiting=3`、`inflight=6`，起点转至 `DP1` |

可以看出 `engine_inflight` 的关键作用：请求 A 虽然绕过了打分与 `waiting` 补记，却把 `DP0` 的在途底线抬到了 `7`，避免后续请求低估 `DP0` 的真实占用。再看 KV 压力斜坡的作用：假设 `DP1` 的 KV 占用率此时飙升到 `100%`（$u_{\text{KV}} = 1.0$），面对请求 C 时 `DP1` 的 `waiting = 1` 会触发额外罚分 $1 \times 6 \times (1.0 - 0.5) = 3$ 分，总分瞬间涨到 $4 + 3 = 7$ 分；若 `DP1` 排队到 `2` 条，得分升至 $5 + 6 = 11$ 分，请求 D 就会立刻改派给显存充裕的 `DP0`（`7` 分）。

```wiki-diagram
file: dp-request-routing-fig-score-sync
```

## 计数表从哪来，为什么会过时？

**前端计数表里的队列数与 KV 占用率由各组引擎上报给 DP 协调器，协调器汇总后再推送给前端。引擎只在每一步的前后报数，协调器在数值变化时最快每 `100 ms` 推一次，因此前端拿到的快照总是略微滞后。**

```wiki-diagram
file: dp-request-routing-flow
```

1. **引擎报数。** 每个 DP 组的 `EngineCore` 按步循环运转（见[一圈按什么顺序走](vllm-engine-core.md#一圈按什么顺序走一条示意请求转两圈)）：步前把输入队列里新到的请求收进 `waiting`，报一次 `(running, waiting)` 与 KV 占用率；算完这一步，再报一次。仅当 `(running, waiting)` 条数变化时才重新采集并上报（单纯 `kv_cache_usage` 随长请求解码增长而不伴随条数变化时，引擎不会重新采集发送；协调器的 `5 s` 心跳仅重发已缓存的旧统计，无法刷新这类 KV 增长，须等到下一次条数变化触发引擎新上报）。其中 `waiting` 条数同时包含因资源条件暂未满足而被暂存到跳过队列（`skipped_waiting`）里的请求。
2. **协调器推送。** DP 协调器（`DPCoordinatorProc`）负责汇总全部 DP 组的状态。普通统计推送的默认最小间隔为 `100 ms`；轮询聚合逻辑使用约 `50 ms` 作为轮询最小超时下界（`min_timeout`，用于在间隔临近时收齐同一轮各组上报，并非在 `100 ms` 之上固定叠加 `50 ms`）。若各组数值长时间不变，协调器按 `5 s` 间隔重发一次心跳快照。
3. **前端换表。** 前端收到推送后，整张替换各组的 `(waiting, running, u_KV)` 快照，两次推送之间本地补记的 `waiting` 随之被引擎真实值接替；但本前端独立维护的 `engine_inflight` 不会被清空，依然守住负载下界。
4. **请求入队延迟。** 前端派出的请求先停留在目标 `EngineCore` 的进程间输入队列里。引擎正在执行当前步的前向计算时不收新请求，要等本步结束、下一圈开头才把它们收进 `waiting`，此时报出的计数里才会出现它们。

因此前端手里的快照通常落后「单步计算耗时 + 约 `100 ms` 量级」。当某组正在处理几千个 token 的长提示词预填充（prefill）时，这一步持续时间拉长，期间到达的新请求都还停在输入队列里；同时如果有旧请求算完腾出了空位，前端也要等到步末上报并推送后才知晓。

承接上一节的示意：假设 A 到 D 到达期间两组都在算一步，步末两组把输入队列里的请求收进 `waiting`，且 `DP1` 这一步恰好有 `2` 条旧请求算完（前端收到完成回执，将 `DP1` 的 `inflight` 从 `6` 减到 `4`）。新快照到达时（设两组 $u_{\text{KV}} \le 50\%$，A 到 D 均在 `waiting` 中尚未开算），新来一条请求 E：

| 组别（新快照到达后，示意） | 快照 `(waiting, running)` 与在途 `inflight` | 请求 E 打分算式 | 派发结果 |
| --- | --- | --- | --- |
| `DP0` | `(1, 6)`，`inflight = 7` | $\max(7,\, 1 + 6) = 7$ | 较重 |
| `DP1` | `(3, 1)`，`inflight = 4` | $\max(4,\, 3 + 1) = \mathbf{4}$ | **4 更小，E 去 DP1** |

反过来，如果协调器推来的仍是上一步的旧快照（比如某步特别长、触发了 `5 s` 重推），本地补记的 `waiting` 虽然会被旧快照覆盖掉，但 `engine_inflight` 兜底项依然保留着在途请求数，不会像早期纯计数方案那样让刚派出去的请求从统计记录里“瞬间消失”。

## 不走默认打分的几种情况

**默认打分管的是「前端看得到全部组」这一种部署形态。实际生产里还有四种常见情况会绕开或接管它：池化模型的 late interaction 固定键路由、多前端并行派发、混合或外部负载均衡模式，以及入组之后的组内调度补救。**

**池化模型的 late interaction 请求。** 池化模型（pooling model）输出的是特征向量而不是续写文字；late interaction（延迟交互打分）会先把查询编码成一组向量缓存在某组工作进程的本地内存里，再拿来和一批文档逐一比对。因此在未指定请求头组号时，带有非空 `query_key` 的 `CACHE_QUERY` 或 `SCORE_DOC` 请求会对该键的 UTF-8 字节计算 **CRC32**（32 位循环冗余校验）值并对候选组数取余，固定派到同一组以复用查询缓存。这条规则排在负载打分之前，也是默认前端里唯一一条「看缓存键选组」的规则，普通文本生成请求不走它。

**多个前端进程同时派发。** 单台服务器可以拉起多个 API server 前端进程分担 HTTP 解析与分词。每个前端各持一张本地计数表，协调器同时向所有前端广播快照；两次推送之间，各前端看不到别人刚派了什么，因此每派一条就给选中组的本地 `waiting` 加上前端总个数 $N_{\text{api}}$（按「别的前端大概也在以同样速率派发」做保守估计），并用 $N_{\text{api}} \times \text{inflight}$ 兜底。各前端初始扫描起点也按 $\lfloor \text{组数} \times \text{前端编号} \div N_{\text{api}} \rfloor$ 错开——例如 `4` 组配 `2` 个前端时，前端 0 从 `DP0` 比起，前端 1 从 `DP2` 比起，避免空载冷启动时扎堆冲向 `DP0`。未显式指定前端数时，默认 `internal` 模式拉起与 DP 组数相等的前端进程。

**三种负载均衡部署模式。** 前文讲的都是默认的 `internal` 模式；在大规模多机集群下（可对照[8 卡服务器主板 3D 拆解](#/hardware?level=2)理解单机多卡与跨机节点边界），另两种模式把跨组路由交回外部网关：

| 部署模式 | 谁给新请求挑 DP 组 | 触发方式与限制 |
| --- | --- | --- |
| `internal`（默认） | 能看到全部组的前端，按公式打分 | 不写额外模式开关；其余节点用 `--headless` 只起引擎 |
| `hybrid`（混合） | 每台机器的前端只在本机各组内打分；机器之间交给外部负载均衡器 | 显式传 `--data-parallel-hybrid-lb`，或非 `--headless` 节点在已确定 `data_parallel_size_local`（且 `1 < local < dp_size`）时显式指定 `--data-parallel-start-rank`（`start_rank is not None`，含 `0`；若 `local == 1` 自动切 `external`，`local == dp_size` 保持 `internal`） |
| `external`（外部） | 每个 DP 组配独立前端只管自己；全部跨组分配交给外部负载均衡器 | 显式传 `--data-parallel-external-lb` 或 `--data-parallel-rank`；**仅支持 MoE 模型** |

在 `external` 模式下，引擎不再向协调器上报队列条数，协调器仅转发各组启停状态；它还提供多端口变体（由一个监管进程为本机各组分别拉起监听不同端口的前端）。在 `hybrid` 模式下引擎照常报数，但每个前端从整张推送表中只截取本机所属那几组。外部网关如何实现前缀亲和或会话粘连，见[集群服务编排](cluster-serving.md#模式选型dp-外部拉起-vs-独立多实例代理)与[前缀感知路由](cluster-serving.md#kv-缓存与前缀感知路由别让轮询毁掉前缀命中率)。若某节点被推断为 `hybrid` 且本机仅有 `1` 个 DP 组，启动会自动降级为 `external` 并打印警告。

**派定之后的组内补救。** 前端路由只在进门时决定一次，派偏后 vLLM 不会跨组搬运请求。vllm-ascend 在组内准入侧另提供两种调节机制：[Balance Scheduling](balance-scheduling.md) 在 PD 混部（预填充与解码同实例混跑）下于某组顶满时让全部组暂停接纳 `waiting`；[DyntraLB](dyntra-lb.md) 在 PD 分离（预填充与解码拆池独立部署）的解码（D）节点按各组 KV 块占用暂停或接纳请求。两者都不改变新请求最初派到哪一组。

> **延伸对照（双机 16 卡历史混合部署）**：固定双机 `2×Atlas 800 A2`（`TP8 / DP2 / EP16`）下 `GLM-5.3-Flash` 的单前端 `internal` 分派、旧版 `waiting × 4 + running` 打分与场景 M 落点步宽（`6,048` vs `6,028`）完整推演，统一归档于 [GLM-5.3-Flash 分册四：双机 TP8/DP2/EP16 组网、通信明细与并行耦合](glm-5-3-flash-parallel-comm.md#机内-tp8-与-dp2-协同kda-与稀疏-mla-切分差异场景-m-与空闲陪跑)。

## 部署模式约束与常见报错核对

| 场景 / 常见坑点 | `v0.30.0` 主基线行为与限制 | 工程处置与核验要点 |
| --- | --- | --- |
| **请求头 `X-data-parallel-rank` 值越界或非整数** | 非整数静默当作未指定；整数越界 `[0, num_ranks)` 直接在入口抛 `ValueError` 拒收（`hybrid / external` 上限为本机组数） | 外部网关注入组号前须校验本机/全局组数上限，避免把全局 rank 错填给 `hybrid` 节点 |
| **稠密模型尝试开启 `external` 负载均衡** | 启动直接报 `ValueError: Non-MoE models do not support external data parallel mode.` | 稠密模型做外部负载均衡直接拉起多套独立 vLLM 实例加外部反向代理，不要传 `--data-parallel-*` |
| **`headless` 节点混配 `hybrid`，或单组节点推断成 `hybrid`** | `headless + hybrid` 触发断言失败；本机仅 `1` 组推断成 `hybrid` 时自动降级为 `external` 并打印 warning | 仅跑引擎的从节点务必加 `--headless` 且不开启 `-dph`；确认启动日志未意外切换为 `external` |
| **弹性 EP（Elastic EP）与 `hybrid / external` 同开** | 启动直接抛 `NotImplementedError`，因弹性扩缩容依赖单前端协调 | 启用 Elastic EP 时保持默认 `internal` 路由模式 |
| **高前缀复用业务直接用默认 `internal` 路由** | 默认打分只看条数和组级 KV 占用率，会把同前缀请求拆散到不同 DP 组导致重复预填充 | 长系统提示或多轮对话业务建议用前缀感知外部网关配合请求头指定或 `external` 模式 |
| **流式输入（streaming input）续传跨版本升级** | `v0.30.0 / v0.32.0rc` 无流式会话亲和；`v0.34.0+` 新增 `streaming_reqs` 优先复用原 DP 引擎 | 升级至 `v0.34.0+` 后流式会话自动粘连原组，核对长会话对单组 KV 池的水位影响 |

## 对照源码

### 怎么开

- **默认生效**：`--data-parallel-size > 1` 且未启用 `external` 时，前端自动实例化带负载均衡的 `DPLBAsyncMPClient`（`external` 时改用仅连单组的 `DPAsyncMPClient`），核心选组入口为 `get_core_engine_for_request`：

```bash
vllm serve Qwen/Qwen3-30B-A3B --tensor-parallel-size 4 --data-parallel-size 2 --enable-expert-parallel
```

- **请求头与模式开关**：OpenAI 兼容接口请求头写入 `X-data-parallel-rank: <rank>` 可直派该组并计入 `engine_inflight`；`--api-server-count N` 控制前端进程数（`internal` 默认等于 DP 总组数，`hybrid` 默认等于本机组数，`external` 默认 `1`）；混合/外部模式参数为 `--data-parallel-hybrid-lb`（`-dph`）、`--data-parallel-external-lb`（`-dpe`）、`--data-parallel-rank`（`-dpn`）与 `--data-parallel-multi-port-external-lb`（启动 rank 约束见[进程页参数参考](engine-processes.md#怎么开)）。

### 会报什么错

- 组号越界：`ValueError: data_parallel_rank <k> is out of range [0, <N>).`（`hybrid / external` 下上限为本机组数）。
- 非 MoE 模型开 `external`：`ValueError: Non-MoE models do not support external data parallel mode.`。
- 同时开 `hybrid` 与 `external`：`ValueError: Cannot use more than one data parallel load balancing mode.`；`headless` 配 `hybrid` 触发 `data_parallel_hybrid_lb is not applicable in headless mode`。
- 本机仅 `1` 组却推断成 `hybrid`：日志告警 `data_parallel_hybrid_lb is not eligible when data_parallel_size_local = 1, autoswitch to data_parallel_external_lb.`；Elastic EP 混配 `hybrid / external` 抛 `NotImplementedError`。

### 开销和什么时候别开

- 选组计算本身开销极低（线性扫描各组打分，源码注释注明超大 DP 规模计划改为随机二选一 P2C）。
- 快照天然滞后「单步耗时 + 约 `100 ms` 量级」，单步越长前端越依赖 `engine_inflight` 与本地 `waiting` 兜底 [D]；大并发多前端且需前缀亲和时，应改用 `hybrid / external` 交由外部前缀感知代理分发 [D]。

### 源码位置

| 职责 | `v0.30.0` 基线固定源码位置 |
| --- | --- |
| 客户端选类、快照替换与选组四步（在途兜底 + KV 斜坡） | `vllm@62d4bc3c:vllm/v1/engine/core_client.py#L111-L155`、`#L1350-L1490`、`#L1525-L1620` [C1][C2][C3] |
| 请求头读取 `X-data-parallel-rank` 与越界校验 | `vllm/entrypoints/generate/base/serving.py#L238-L256`、`vllm/v1/engine/input_processor.py#L290-L315` [C4][C5] |
| 协调器 `100 ms` 最小推送间隔、`50 ms` 聚合与 `5 s` 重推 | `vllm/v1/engine/coordinator.py#L23-L56`、`#L146-L176`、`#L254-L286` [C6][C7][C8] |
| 引擎每步前后上报计数及 `kv_cache_usage`；`waiting` 含 `skipped_waiting` | `vllm/v1/engine/core.py#L1074-L1085`、`#L2154-L2200`、`vllm/v1/core/sched/scheduler.py#L2460-L2468` [C9][C10][C11] |
| 池化 late interaction、部署模式约束与 Ascend 校验 | `vllm/v1/pool/late_interaction.py#L15-L36`、`parallel.py#L148-L165`、`#L890-L905`、`arg_utils.py#L2160-L2285`、`serve.py#L78-L115`、`platform.py#L1078-L1106` [C12][C13][C14][C15][C16][C17] |

**推导与待核边界。** 「快照落后单步耗时加 `100 ms` 量级」[D]、「前缀复用 `2,048` token 差额」[D]与「连续四条请求本地记账演变」[D]由源码推送节拍与分页块规则静态推导；多前端高并发下实机平均推送延迟 [I]、以及多前端并发下 late interaction 与 `engine_inflight` 的细粒度交互尚缺线上压测轨迹 [I]。
