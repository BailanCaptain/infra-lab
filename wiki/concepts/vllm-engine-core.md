---
id: vllm-engine-core
title: EngineCore：vLLM 里一圈一圈推着请求往前走的循环
type: concept
summary: >-
  EngineCore 是 vLLM 里驱动请求不断往前推进的主循环，归属同一实例的请求共用这一个循环。本页先按同步两圈示意拆解「收消息 → 调度 → 交出执行 →
  更新」的四步骨架，再对照单实例 Qwen3-8B 与跨组 MoE 部署讲清批次队列重叠、单步产出数与空闲组陪跑通信。
legacyAnchors:
  复杂异构实战对照glm-双机中的双-enginecore-与异步批次队列: 两个调度组怎样推进，空闲组为何也参加通信
  落到-glm-双机两个-enginecore-各转各的圈: 两个调度组怎样推进，空闲组为何也参加通信
  常见误解: 步数统计异步批次队列与空转排障核对
  生产边界与防坑速查表: 步数统计异步批次队列与空转排障核对
aliases:
  - busy loop
  - 忙循环
  - 引擎循环
  - 引擎核心
  - engine step
  - EngineCoreProc
  - run_busy_loop
  - step
  - step_with_batch_queue
  - batch queue
  - 批次队列
  - EngineCore 主循环
chapters:
  - '10'
order: 20
sources:
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'raw:sha256-3a52087c588e5a77b6d45b6cfdc4ea40ca0f179c50f352fa0a3ce4824042b3e2.md#L1-L848'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L108-L240'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L584-L744'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L975-L1065'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L1403-L1477'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L1745-L1795'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L2181-L2226'
  - 'vllm@ced6857a:vllm/config/vllm.py#L589-L610'
  - 'vllm@ced6857a:vllm/config/vllm.py#L1396-L1487'
  - 'vllm@ced6857a:vllm/v1/core/sched/output.py#L130-L260'
  - 'vllm@ced6857a:vllm/v1/engine/__init__.py#L107-L265'
  - 'vllm@ced6857a:vllm/v1/core/sched/async_scheduler.py#L12-L70'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L2107-L2156'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_engine_core.py#L31-L74'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: vllm-v1-shape
    kind: builds-on
    note: 组件分工和两道边界上每一圈交接什么在那一页，本页只展开 EngineCore 这个循环本身
  - to: request-call-chain
    kind: builds-on
    note: 进程、类、函数调用链与每步两次 RPC 只在那一页展开，本页只讲循环的顺序和分支
  - to: async-scheduling
    kind: builds-on
    note: 批次队列打开后占位怎样记录与回填、时间上怎样叠
  - to: continuous-batching
    kind: builds-on
    note: 所有归属同一引擎的请求共用一个循环并动态拼批，核心动因来自连续批处理
  - to: chunked-prefill
    kind: builds-on
    note: 长提示词拆段与 decode 混排进同一循环圈，决定了「转一圈未必交回新 token」
contradicts: []
updated: '2026-12-12'
origin: gap
rawSources:
  - >-
    raw/sha256-3a52087c588e5a77b6d45b6cfdc4ea40ca0f179c50f352fa0a3ce4824042b3e2.md
  - >-
    raw/sha256-95d5af7e0acf264a6d2c150ad45f823fc21dad0e1f5cd55177169e3f73f7398e.md
---

## EngineCore 是什么：谁在一圈一圈地推着请求往前走？

EngineCore 是 vLLM（大模型推理服务引擎）里专门跑主循环的核心组件，默认独占一个 CPU 进程。在最基础的同步模式下，它每转一圈（一次步函数调用）依次完成四件事：收下新到的消息、让调度器排出本步计划、交给计算设备上的 Worker（负责驱动卡上模型运算的执行端，多卡部署常每卡一个进程）跑一次模型，最后按结果更新每条请求并送回前端。归属同一个 EngineCore 的生成请求全都共用这一个循环（启用异步批次队列时，提交新批次与收回旧结果会在相邻两圈之间错开，见后文「批次队列」）。

大模型写回答是一点一点往后写的：算一次模型，每条请求新长出若干个 token（词元编号），再拿新写出的 token 接着往后算。一条回答要反复算很多次，而同一时刻往往有很多条请求都写到一半。总得有个角色不停地转：看看谁在排队、谁还没写完，安排这一次算谁，算完把结果分回各条请求。EngineCore 就是这个转圈的角色。

共用循环可以把多条请求拼成一批同算，也让前端收发与后端计算各自推进。代价是各处要通过消息交接、分别维护请求状态；新请求不能插进已经发出的那一批计算，取消也要等当前在算批次跑完再丢弃结果。

```wiki-diagram
file: engine-core-loop
```

图里 EngineCore 进程中的四格就是同步一圈的标准路径：

1. **收消息。** 前端（API server：对外接 HTTP 网络请求、把文字切成 token 编号的进程）送来的新请求，进入调度器的等待队列（`waiting`）；用户断连之类的取消消息与其他控制消息也在这里收下。
2. **调度。** Scheduler（调度器）决定这一步让哪些请求上场、每条算几个位置、这些位置的 [KV cache](kv-cache.md)（注意力历史键值缓存）写进哪些物理块，汇总成一份调度计划。物理块张量留在加速卡显存里，调度器手里只记整数块号。
3. **交出执行、等结果。** 计划交给各卡 Worker 准备输入、跑模型前向并采样出新 token；同步路径下 EngineCore 等它们交回本批新 token 编号。
4. **按结果更新。** 把新 token 接到各条请求末尾，检查谁碰到了结束条件（如最大生成长度或结束词元编号）；结束的请求归还块号。新 token 编号送回前端还原成文字、匹配停止字符串后推给用户。

举个同步两圈的例子。你问了一句短话，切成 3 个 token，这条请求记作 R；模型的回答共 2 个 token，第 2 个就是结束记号。第 1 圈，调度器让 R 把 3 个提示词位置一次算完，交回回答的第 1 个 token；第 2 圈只算 1 个位置（上一圈刚交回的那个 token），交回结束记号，R 完成。循环为它转了 2 圈。

本例第 1 圈把提示词一次算完，属于 [prefill](prefill.md)（预填充）阶段；更长的提示词可以分多圈完成。之后逐轮往后生成的阶段叫 decode（解码）。循环本身不区分这两种阶段：每一圈走的都是同样的骨架，差别只在调度器这一圈给每条请求排了几个位置，见 [Scheduler](vllm-scheduler.md#一步要算哪些请求各算几个-token谁来定)。

假如在 R 跑第 1 圈计算的半途中又来了一条新请求，它不会另开一个循环，而是在第 2 圈开头被收下，与尚未结束的 R 拼进同一批一起算。所有请求共用一个循环，是理解 EngineCore 最要紧的一点。

## 为什么要一个共用的循环，还单独放进一个进程？

这是两个问题，分开回答。

**为什么请求共用一个循环。** 算一次模型有一些可以由多条请求分摊的成本，例如框架调用、算子下发与权重读取。4 条请求各差 1 个位置时，放进同一圈可让 4 行输入共用同一张权重，增加批内复用机会；分 4 次调用则重复组织计算。实际 HBM（高带宽显存）读取次数取决于片上缓存与内核分块，MoE（混合专家模型）还只涉及本轮选中的专家，不能按“整份模型每轮读一次”计实流量。vLLM 让同一 EngineCore 的调度器每圈把能一起算的请求凑成一批；为何还要限制一圈最多几条请求，见 [Scheduler](vllm-scheduler.md#为什么按-token-设预算还要另设请求数上限)。

**为什么放进单独的进程。** 服务里除了算模型，还有很多 CPU 上的杂活：接 HTTP 连接、套聊天模板、分词、把新 token 还原成文字、一段一段推给用户。进程是操作系统里独立运行的一份程序，有自己的内存，也各自占用 CPU 时间。杂活放在前端进程里做，EngineCore 进程只转那个循环，两边就能同时干活：

- 卡上正在算 A、B 这一圈的时候，C 到了。前端马上接住、分好词，把请求消息发给 EngineCore；EngineCore 进程里一个专管收消息的后台线程把它放进输入队列。这一圈结束、下一圈开头，EngineCore 从队列里取出 C，下一圈就能排上它。
- 同一时间，前端正把 A 上一圈拿到的新 token 还原成文字，推给用户。

如果收发请求和算模型挤在同一个循环里，每一圈都得先等这些杂活做完，卡就空着；反过来，一圈没算完，新请求也没人接。拆开以后，前端收发和后端算模型互不阻塞。代价是交接要打包成消息、请求状态分三处维护（详见[拆成几个进程，换来什么、付出什么](engine-processes.md#拆成几个进程换来什么付出什么)）。

EngineCore 和它的几个邻居容易混，按职责分开（跨边界消息见 [vLLM V1 的形状](vllm-v1-shape.md#两道边界上每一圈交接什么)）：

| 谁 | 管什么 | 不管什么 |
| --- | --- | --- |
| 前端（API server） | 收发 HTTP、分词、反分词、匹配停止字符串、流式推送 | 这一步算哪些请求 |
| EngineCore | 转循环：收消息、叫调度器排计划、交出执行、按结果更新（只传 token 编号，不传文字） | 张量怎么摆、卡上怎么算 |
| Scheduler（在 EngineCore 里） | 每一步算谁、各几个位置、借哪些块 | 把计划送到卡上 |
| Executor 与 Worker | Executor 把计划送给各 Worker 并收回结果；Worker 里的 model runner 拼输入（见[准备输入](prepare-inputs-flow.md)、[NPUModelRunner](npu-model-runner.md)）、跑前向与采样 | 决定这一步算谁 |

## 一圈按什么顺序走？一条示意请求转两圈

一圈里的先后顺序是固定的，就是直觉图里的 ①–④，外加一道「有没有活」的门，每一格都有它的理由：

- **① 收消息：先把输入队列里已经到的消息全部收下。** 新请求进等待队列，取消的请求从调度器里删掉。收完才开始排这一圈，所以一条请求最早在它到达之后的那一圈开头被看到，不会插进一圈的半中间。
- **看有没有活。** 没有请求要算，就停下来等消息，见后面「源码里的一圈」一节。
- **② 调度。** 调度器排出这一圈的计划：每条请求算几个位置、新借了哪些块号；第一次上场的请求，计划里带着它的完整资料（提示词编号、采样参数等），以后每圈只带变化的部分。
- **③ 交出执行、等结果（同步普通生成示例）。** 计划经执行器（Executor）发给 Worker 的 `execute_model`，EngineCore 先拿到一张结果未就绪的异步回执（`future`）。趁 Worker 在算前向，EngineCore 在 CPU 上准备[结构化输出](structured-output.md)所需的允许词表位掩码（`grammar_bitmask`，限制下一个 token 只能落进合法 JSON 等语法集合），随后等待前向回执：若 `execute_model` 返回 `None`（常规两阶段生成路径），再调第二次 `sample_tokens` 把掩码送去采样并取回输出（若池化任务或特殊路径在第一次调用已直接返回结果则不发第二次，详见[一步之内：EngineCore 给 worker 发两次调用](request-call-chain.md#一步之内enginecore-给-worker-发两次调用)）。
- **④ 先处理取消，再按结果更新。** 结果回来以后，先把算的这段时间里新到的取消处理掉，再把新 token 接到各条请求上、检查结束条件、让结束的请求还块。顺序不能反：反过来就会给一条用户已经取消的请求记上新 token。最后每条请求这一圈的新 token 编号放进输出队列，由另一个后台线程发回前端。

下面把第一节那条请求 R 在两圈里的交接按圈画出来，一圈一格：提示词 3 个 token，回答 2 个 token（示意提示词编号 `7、2、9`，回答编号 `5、8`），整个服务里只有它一条请求。每格三行依次是前端、EngineCore、Worker 手里的编号，格子上面是位置，圆圈 1–4 对应 ①–④：

```wiki-diagram
file: engine-core-rounds
```

两圈里走的四格完全一样，差别在计划里装了什么。第 1 圈 R 第一次上场，计划带着它的 3 个提示词编号，Worker 把这份资料缓存在自己进程里。第 2 圈计划里只剩「R 这一步算 1 个位置」和需要时新借的块号：第 1 圈选出的 5 本来就是 Worker 自己采样出来的，它手里已经有，不用 EngineCore 再发一遍。R 结束后，EngineCore 在下一份计划里带上「R 已结束」，Worker 才删掉自己那份缓存。

在不分块、不复用已算前缀、不开投机解码的前提下，示意请求 R 共算 4 个位置、循环转 2 圈（回答 $n$ 个 token 即转 $n$ 圈）：

$$N_{\text{pos}} = 3 + 1 = 4\text{ 个位置}, \qquad N_{\text{steps}} = 2 \div 1 = 2\text{ 圈}$$

| 示意请求 R 的执行圈 | 本圈算的位置 | 本圈交回 |
| --- | --- | --- |
| 第 1 圈（完整 prefill） | 3 个（整段提示词） | 回答的第 1 个 token |
| 第 2 圈（普通 decode） | 1 个（第 1 圈交回的 token） | 第 2 个 token（结束记号） |
| **两圈合计** | **4 个位置** | **2 个 token（2 圈）** |

## 一圈交回几个 token？看这一圈安排的是什么活

上面的例子里每圈正好交回 1 个 token，这只在最简单的情况下成立。一圈交回什么，取决于调度器这一圈给每条请求安排的是什么活（注意普通 `step()` 返回的布尔值只表示本轮调度的 token 总数是否大于零，不代表每条请求都产出了新词）：

| 这一圈给这条请求安排的活 | 这一圈交回的新 token |
| --- | --- |
| 完整的 prefill：提示词剩下的位置一次算完 | 算到提示词末尾，交回回答的第 1 个 token |
| prefill 的中间一段：长提示词分几圈算，这一圈还没到末尾 | 没有，这一段只写 KV cache |
| 普通 decode：接着上一个 token 往后算 1 个位置 | `1` 个 |
| 带候选的 decode：投机解码先猜几个候选，这一圈一起验证 | 接受 $k$ 个候选就交回 $k + 1$ 个，首个候选被拒时交回 `1` 个 |
| 这一圈没排上，或者刚被取消 | 没有 |

表里第 2 行说的是 [chunked prefill](chunked-prefill.md)（分块预填充：一圈能算的位置有上限，长提示词分几圈算完）；第 4 行说的是[投机解码](speculative-decoding.md)（先用便宜的办法猜后面几个 token，再让主模型一次验证）。

多条请求时，一圈的结果按请求分开记录。同一批里，A 这一圈交回 1 个 token，B 这一圈还在算提示词的中间一段、什么也不交回；调度器按各自的结果推进各自的进度，批里有谁也每圈动态变化。所以不能拿回答长度直接换算引擎转了几圈，更不能直接换算耗时。

## 源码里的一圈：等活、选分支、交回结果

把上面的顺序对到源码上，`EngineCoreProc` 进程的主线程只跑一个不停转的**忙循环**（busy loop），而前端通信交给后台收发线程处理。它有两处关键分支：没活时去等，有活时按有没有建「批次队列」走两条路之一。下面这张图把队列解耦、同步 `step()` 与带队列 `step_with_batch_queue()` 的执行差异，以及多卡 DP 陪跑与昇腾入口补丁收在一处：

```wiki-diagram
file: vllm-engine-core-fig-queue-loop
```

**没活的时候停下来等。** 「有活吗」看三样：调度器里还有未完成请求；批次队列里还有已发出、未取结果的在途批；开了数据并行（DP）时，别的组仍在跑。
- **三样都没有时**：循环直接阻塞在 `input_queue` 上让出 CPU，来消息才醒；醒来先处理这条消息，确认有活后再把已到消息一并收下，不会空转提交空计算。只有弹性 EP（专家并行运行期扩缩容）进行时，才临时改成非阻塞看一眼就走。
- **本轮未执行模型（`not model_executed`）但调度器仍持有请求（`scheduler.has_requests()`）时**：主循环休眠 `1 ms` 让出 Python 全局锁（GIL），供后台线程推进等待远端 KV cache 传入（`WAITING_FOR_REMOTE_KVS`）或延迟释放等工作（`1 ms` 只是单次让出时间片，并非请求总时延）。

**取消怎样插进来。** 收消息的后台线程收到取消后，会同时写入 `input_queue`（保证与新请求的先后次序）与独立取消队列 `aborts_queue`（每圈在 ④ 更新前清空一次）。更新时，调度器见到请求已结束就跳过它本圈的结果——因此**取消不打断卡上正在算的那一批**，只是结果被丢弃不推给用户。调度器的中止操作幂等，消息经过双队列也不会重复改状态。

**新请求在哪里变成调度器认识的样子。** 前端发来的消息包含请求编号、提示词 token 编号与采样参数。收消息后台线程当场将其转成调度器请求对象（需要结构化输出的顺带启动语法准备），再送入 `input_queue`；主线程只负责收下并挂进 `waiting` 队列。

**开了数据并行时多一个分支。** 数据并行（DP）下每组一个 EngineCore、各转各的圈，每条请求固定归属其中一组。MoE（混合专家模型）的专家权重分散在全部卡上；当 DP 忙循环发现本轮未实际执行模型（`not executed`），而本地仍有未完成请求（`local_unfinished_reqs`）或全组仍有引擎在跑（`engines_running`）时，本组会触发一次空批次（dummy batch）陪跑，以凑齐跨卡集合通信。各组还会定期同步活跃状态，全都空闲才一起停下（调用路径见[同一条请求，第 1 步和第 2 步走的分支不同](request-call-chain.md#同一条请求第-1-步和第-2-步走的分支不同)）。

## 批次队列：下一圈的调度和这一圈的计算叠起来

同步分支 `step()` 也能重叠一部分 CPU 与设备工作：③ 发出前向拿到回执后，CPU 顺手准备结构化输出允许词表位掩码（`bitmask`），与本轮前向并行。但它必须等本轮结果回来并完成更新，才能调度下一圈；上图 A 轨里那段斜纹空档正是由此产生。

要消掉跨步空档，就需要让 EngineCore 不等本批结果就先排下一批。最多允许几批同时在途由配置决定：在 `v0.30.0` 下，开启异步调度且不开流水线并行（PP）时，默认 MRV1（第一代模型运行器）为 `2`；采用 MRV2（第二代模型运行器）时为 `pp_size + 1`；关闭异步调度时为 `pp_size`。只要上限大于 `1`，EngineCore 就启用批次队列 `batch_queue`，走上图 B 轨 `step_with_batch_queue()` 的逻辑：

1. **先填新批**：若调度出计算位置，先发出前向；普通两阶段生成若结构化输出依赖上一批尚未回来的 token，则先把本批记为延迟采样（`deferred_scheduler_output`），否则直接把采样调用或单阶段池化回执压入 `batch_queue`（本步未执行模型且队列为空时直接返回 `None`）。
2. **判断能否提前返回**：若本批无须延迟采样、入队后队列仍未满，且本步执行了模型或调度器仍有请求，直接返回 `None` 进入下一圈，不等旧结果。
3. **取最老一批并补发延迟采样**：队列已满或需排空时，弹出最老的一批等待结果（若 `sample_tokens` 返回 `None` 说明原 `execute_model` 异常，重抛原前向异常），先清取消再更新；若刚提交的新批在等延迟采样，此时拿到所需 token 后计算语法掩码、补发 `sample_tokens` 并挂进队列。

因此，不开 PP 的异步调度下，EngineCore 最多领先 Worker **一步**（两步调用怎样对上批次，见[一步之内：EngineCore 给 worker 发两次调用](request-call-chain.md#一步之内enginecore-给-worker-发两次调用)）。代价落在进度追踪上：排下一批时前一批新 token 尚未回来，调度器只能先记录占位，等结果回来再核对校准；依赖前一批 token 的结构化输出掩码也要推迟到前一批更新后再发（详见[异步调度](async-scheduling.md)）。

以 `v0.30.0` 单机标准部署 **`Qwen3-8B`**（`TP=4`、`DP=1`、`PP=1`，不开投机解码）为例：整个服务只有 **1 个 `EngineCore` 进程**统管 4 个 Worker，不存在跨 DP 空闲组陪跑。异步调度默认自动开启（`batch_queue = 2`）：第 1 圈填满队列前先返回空输出；进入稳态纯 decode 后，`EngineCore` 趁 4 张卡算第 `k` 步时提前排好第 `k+1` 步（每条在跑请求记 `1` 个输出占位），每个成功完成的普通 decode 批次为每条在跑请求稳定交回 `1` 个新 token。

## 两个调度组怎样推进，空闲组为何也参加通信

当 MoE 模型采用多组 DP + EP 部署（例如 `Qwen3-30B-A3B` 跑 `DP=2 × TP=4 / EP=8`，两台或单机 8 卡拆成 `DP0`、`DP1` 两组）时，单实例循环会扩成多组协同推进（进程间 ZMQ 与本地共享内存队列的宿主机资源约束见[宿主机内存底座与静态大页](host-memory-and-hugepages.md#容器---shm-sizedevshmmemlock-与宿主机内核稳态四件套)）：

- **每个 DP 组一个 EngineCore，各转各的圈**：`EngineCore_DP0` 与 `EngineCore_DP1` 各自拥有独立调度器、独立 KV 块池与独立批次队列（容量上限 `2` 批）。
- **异步队列逐圈错位一拍**：以一条短请求落入 `DP0` 为例，第 1 圈发出首步计划后队列未满直接返回；第 2 圈趁第 1 步在卡上计算先排第 2 步（记 `1` 个输出占位），队列满后弹出并更新第 1 步结果推给前端；稳态下每圈交错「发第 $k+1$ 步 + 收第 $k$ 步」；命中停止条件后在当前圈释放块号，并在下一份 `SchedulerOutput` 带上 `finished_req_ids` 通知本组 Worker 清缓存。
- **空闲组为何必须陪跑**：当 `DP1` 零请求而 `DP0` 仍在跑时，MoE 的路由专家分散在全部卡上，`DP0` 的 token 需经 EP 集合通信发往 `DP1` 的卡计算，因此 `DP1` 每步调 `execute_dummy_batch` 一起进出集合通信（机制见[空闲的 DP 组为什么还要陪跑](concurrent-requests.md#空闲的-dp-组为什么还要陪跑变体-m)）。
- **开启投机解码后单步产出区间放宽**：若开启 $k$ 步草稿（如 `MTP` 多词元预测），单组满载 $N$ 条 decode 请求且均完整验证未截断时，单步产出落入 $[N,\; N(1+k)]$ 区间——全拒时出 $N$ 枚、全接受时出 $N(1+k)$ 枚，转一圈产出的 token 数最多可差 $(1+k)$ 倍。

双机 16 卡历史混合案例 **GLM-5.3-Flash**（`TP8 / DP2 / EP16`、`3` 步 MTP 满载 `32` 条单步产出 `32–128` token 与异步占位核对细则）的完整实录，请直接查看[GLM 双池状态与 MTP 分册](glm-5-3-flash-kv-and-mtp.md#mtp-自回归草拟异步占位销账与多词流式收尾)。

## 步数统计、异步批次队列与空转排障核对

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **拿回答 token 数推算引擎步数或耗时** | 分块 prefill 多圈无输出、投机解码单圈出 $1..1+k$ 词、叠加排队与抢占重算 | 性能拆解须看每步 `SchedulerStats` 与端到端分段指标，切勿按输出词数硬算步数 |
| **排查调度进度时忽略异步错位一拍** | `v0.30.0` 默认自动开启异步调度（`batch_queue = 2`），当圈更新的是上一批结果、调度记录含在途占位 | 定位调度/占位异常时，单段流水线（`PP = 1`）可临时加 `--no-async-scheduling` 切回同步 `step()`；若 `PP > 1`，关闭异步仍有 `max_concurrent_batches = pp_size > 1`，仍走 `step_with_batch_queue()`（切记关闭异步不代表生产吞吐） |
| **显式 `--async-scheduling` 撞不兼容组合启动失败** | `v0.30.0` 显式开启不做降级：遇非放行投机方法、`disable_padded_drafter_batch=True` 或不支持执行器直接抛 `ValueError` | 省略该参数走默认 `None` 自动判定，或先核对所选投机方法与 Runner 代际兼容性 |
| **结构化输出叠加异步调度出现延迟采样** | 当语法状态机依赖前一批尚未回来的采样 token 时，新批会被挂起为 `deferred_scheduler_output` 等旧批更新后再发 `sample_tokens` | 属正常保正确性行为；纯结构化输出压测下跨步重叠收益可能低于普通文本 |
| **空转排查误把 `1 ms` 休眠当成整条请求卡死** | 本轮未执行模型但调度器仍有请求（如等待远端 KV 传入或延迟释放）时，主循环单次 `sleep(1 ms)` 让出 GIL | 出现持续低利用率应排查 PD（预填充与解码分离）远端 KV 传输队列或延迟释放积压，而非主循环本身 |

## 对照源码

### 怎么开

- **循环与步函数选择**：EngineCore 进程启动即进入 `EngineCoreProc.run_busy_loop`；初始化按 `batch_queue_size = vllm_config.max_concurrent_batches` 选定 `step`（`=1`）或 `step_with_batch_queue`（`>1`）。
- **并发批数公式**：开启异步调度时，MRV1 且 `PP=1` 返回 `2`，MRV2 返回 `pp_size + 1`；关闭异步调度返回 `pp_size`。
- **异步调度开关**：`--async-scheduling` / `--no-async-scheduling`（`SchedulerConfig.async_scheduling` 默认 `None` 自动判定）。`v0.30.0` 自动判定排除 pooling 模型、非 `EAGLE`/`MTP`/`NGram GPU`/`draft_model`/`dspark` 投机方法、`disable_padded_drafter_batch=True`、ROCm DeepEP 高吞吐 DBO 与不支持的执行器，其余自动置 `True`。
- **昇腾入口包装**：`v0.30.0` 在 `patch_engine_core.py` 无条件安装入口包装器，先调 `init_ascend_config`，按需分派 `DyntraLBDPEngineCoreProc`、`BalanceDPEngineCoreProc`、`profiling_chunk` 或 `pp_mtp` 后处理；未命中开关时直接转调上游原实现。

### 会报什么错

- 显式 `--async-scheduling` 撞不兼容组合直接抛 `ValueError`（如 `Currently, async scheduling is only supported with ...`、`Async scheduling is not compatible with disable_padded_drafter_batch=True.` 或 ``<backend> does not support async scheduling yet.``）；默认 `None` 仅打 warning 并关闭。
- 空闲与唤醒日志 `EngineCore waiting for work.` / `EngineCore loop active.` 及批次队列建起日志 `Batch queue is enabled with size 2` 均在 `DEBUG` 级别打印。Worker 崩溃与 RPC 超时见[请求调用链](request-call-chain.md#会报什么错)。

### 开销和什么时候别开

同步分支在 decode 步较短时跨步 CPU 空档更显眼，开启批次队列可重叠调度与前向，代价是记占位、延迟依赖前批的结构化输出采样以及增加排错时的错拍理解成本；定位调度或记账 bug 时可临时 `--no-async-scheduling`。空闲等待直接阻塞在队列上，几乎不占 CPU。

### 源码位置

- **模型配置与离线底稿**：`Qwen3-8B` 单机部署参数取自官方配置 [S1]；EngineCore 离线整理底稿见快照 [S2]。
- **主循环、两类步函数与双队列（`v0.30.0`）**：`EngineCore.__init__` 建队列选 `step_fn` [C3]；`step()` 与 `step_with_batch_queue()`（含延迟采样与异常重抛）见 `core.py` [C4]；`run_busy_loop()` 空闲阻塞、`_process_engine_step()` 的 `1 ms` 休眠与收消息线程预处理/双写取消队列见 `core.py` [C6]；DP 空批陪跑见 `DPEngineCoreProc.run_busy_loop` [C8]。
- **并发批数、异步占位与昇腾包装**：`max_concurrent_batches` 与 `async_scheduling` 自动判定见 `config/vllm.py` [C9]；`AsyncScheduler` 输出占位增减见 `async_scheduler.py` [C13]；昇腾 `patch_engine_core.py` 入口包装见 `vllm-ascend@c09d3e20` [C15]。
- **推导口径与待核项**：示意请求 R 转 2 圈与 $N$ 条 $k$ 步投机请求单步产出区间 $[N, N(1+k)]$ 在不分块、无截断假设下由循环与验证规则推出 [D][D]；取消不打断在算批次由双队列与更新前清取消逻辑推出 [D]；进程拆分令前后端互不阻塞为架构分工归纳 [A]；同步与异步分支在不同负载下的真实吞吐/时延差及每圈 CPU 耗时占比需真机实测确认 [I]。待核：不同批宽下 `step()` 与 `step_with_batch_queue()` 的端到端时延分解实测。
