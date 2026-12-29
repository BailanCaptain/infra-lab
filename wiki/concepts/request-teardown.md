---
id: request-teardown
title: 请求收尾：一条请求结束或被中止后，它占的东西怎样一件件还回去
type: concept
origin: direct
legacyAnchors:
  落到-glm-双机r1-结束时三处各还了什么: 多-dp-组与-pd-分离下的收尾延迟还源块与在途保护
  复杂异构实战对照glm-双机-dp--多缓存组释放与-p-d-延迟还块: 多-dp-组与-pd-分离下的收尾延迟还源块与在途保护
  glm-双机dp2r1-长度到限时三处各还了什么: 多-dp-组与-pd-分离下的收尾延迟还源块与在途保护
  多-dp-组与多缓存组收尾r1-长度到限时三处各还了什么: 多-dp-组与-pd-分离下的收尾延迟还源块与在途保护
  常见误解: 断连未释放停止串延迟与缓存重置排查
  生产边界与防坑速查表: 断连未释放停止串延迟与缓存重置排查
summary: >-
  请求收尾是一条请求停下后，前端、引擎与 worker 各自删掉记录并归还 KV 块引用的过程：理清正常判停、停止串命中与客户端断连 abort
  的释放次序，分清还块（引用计数减 1）、抢占与清空前缀缓存，以及异步调度、多 DP 路由与 PD 分离延迟还块边界。
aliases:
  - 请求收尾
  - 请求结束
  - 请求释放
  - 请求中止
  - 中止请求
  - 取消请求
  - request teardown
  - abort
  - abort request
  - request abort
  - 客户端断开
  - client disconnect
  - finish_requests
  - _free_request
  - finished_req_ids
  - finish_reason
  - 结束原因
  - 释放 KV 块
  - 还块
  - reset_prefix_cache
  - 清空前缀缓存
  - LLM.reset_prefix_cache
  - LLM.reset_mm_cache
  - check_stop
  - stop
  - 停止字符串
  - stop_token_ids
  - stop token ids
  - 停止 token 编号
  - ignore_eos
  - ignore eos
  - 忽略 EOS
chapters:
  - '02'
order: 80
sources:
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1853-L1897'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L2301-L2349'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L3100-L3260'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L3324-L3383'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/utils.py#L98-L140'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L610-L639'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L713-L753'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L867-L892'
  - 'vllm@62d4bc3c:vllm/v1/engine/async_llm.py#L740-L813'
  - 'vllm@62d4bc3c:vllm/v1/engine/async_llm.py#L959-L999'
  - 'vllm@62d4bc3c:vllm/v1/engine/output_processor.py#L602-L697'
  - 'vllm@62d4bc3c:vllm/v1/engine/output_processor.py#L731-L940'
  - 'vllm@62d4bc3c:vllm/v1/engine/core_client.py#L1777-L1842'
  - 'vllm@62d4bc3c:vllm/entrypoints/serve/utils/api_utils.py#L68-L191'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_manager.py#L650-L719'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_coordinator.py#L397-L412'
  - 'vllm@62d4bc3c:vllm/v1/core/single_type_kv_cache_manager.py#L594-L617'
  - 'vllm@62d4bc3c:vllm/v1/core/block_pool.py#L801-L901'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1236-L1269'
  - 'vllm@62d4bc3c:vllm/entrypoints/llm.py#L416-L424'
  - 'vllm@62d4bc3c:vllm/entrypoints/llm.py#L842-L848'
  - 'vllm@62d4bc3c:vllm/v1/engine/llm_engine.py#L404-L419'
  - 'vllm@62d4bc3c:vllm/sampling_params.py#L285-L395'
  - 'vllm@62d4bc3c:vllm/sampling_params.py#L694-L777'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1837-L1854'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1749-L1804'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L163-L180'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: streaming-output
    kind: builds-on
    note: 停止字符串怎样被发现、最后一个片段怎样推出在那一页；本页接着讲发现之后怎样通知引擎、谁先还
  - to: sampling
    kind: builds-on
    note: 引擎侧判停（EOS、stop_token_ids、长度上限）与 min_tokens 规则由采样页定义
  - to: continuous-batching
    kind: builds-on
    note: 请求完结当步移出 running 队列并归还缓存块，与显存吃紧时的抢占机制分属两条流转路径
  - to: block-table
    kind: builds-on
    note: 引擎收尾倒序归还物理块引用计数，并由下一份调度清单通知 worker 清理批次块表行
contradicts: []
updated: "2026-12-28"
---

## 请求收尾是什么：一条请求停下以后，它占着的东西去哪了？

一条在途请求同时「住」在三类进程里：**前端**（`API server`）负责 HTTP、分词与反分词；**引擎**（`EngineCore`）负责排队、调度与块分配；**worker** 是在每张卡上跑模型的执行进程。当请求停止生成以后，服务把三处为它保留的资源逐一删掉并还回去——前端删记录与输出槽，引擎移出队列并归还 KV 块引用，worker 删掉批次表里的对应行——这一过程就是**请求收尾**，见下图。

```wiki-diagram
file: request-teardown-intuition
```

以标准单缓存组场景（如 `Qwen3-8B`）的示意数走一遍：请求 A 正在生成，B、C 也在运行。

- **前端**：为 A 保存一条反分词进度记录和一个单槽输出队列；引擎每步结果先放进输出槽，等 A 的 HTTP 任务取走。
- **引擎**：在请求表里给 A 留一条**请求表项**（记录算到哪、持有哪几块），并在 `running` 队列占一席。设 A 顺序持有 3 个已写满并登记前缀指纹的 KV 块：块 9 → 块 2 → 块 5。开启 [prefix caching](prefix-caching.md)（前缀缓存）时，块 9 存着 A 与 B 相同的开头，因此块 9 的引用计数为 `2`，块 2 与块 5 为 `1`。
- **worker**：每张卡的批次表里各给 A 留一行，保存块号表与已算位置。

A 停下后，三处按先后顺序收尾：

1. **引擎当步释放**：将 A 移出 `running` 队列，按**倒序**归还块引用（块 5 → 块 2 → 块 9）。块 5、块 2 计数归零，排回空闲队列队尾；块 9 计数由 `2` 降为 `1`，因 B 仍在使用而留在 B 手里。最后删掉 A 的请求表项。
2. **前端收到末份结果**：删掉 A 的反分词记录；输出槽把带结束原因的最后一份交给 HTTP 任务后随连接关闭。
3. **worker 晚一步删行**：等下一份调度清单写明「A 已结束」，各卡 worker 由 MRV2 的 `finish_requests` 通知草稿器，再用 `_remove_request` 清理模型状态、请求索引与提示词概率记录。原行随后可复用。

还回池子的块**不擦除显存数据**：只改引用计数与队列位置，直到下一条请求借走并写入时才原地覆盖旧数据。

## 为什么要收尾：不还会怎样，代价在哪？

**KV 块由所有请求共享，一条不还，后来者就借不到；客户端断开不通知引擎，引擎就会继续白算。收尾的状态清理本身很轻，真正昂贵的是收尾前后多算的那几步。**

沿用上图示意：空闲队列原有 4 块（3、4、6、7），等待队头的请求 D 需要 6 块才能进场。A 停下若不还块，D 只能干等；A 归还块 5、块 2 后空闲变为 6 块，D 下一步立刻排入（块 9 仍被 B 持有，不计入空闲）。

客户端断连同样必须收尾。设 A 上限 200 个 token，用户看到第 20 个就关掉页面。引擎只与前端建有 **ZMQ**（ZeroMQ，跨进程高速消息通道）、感知不到 HTTP 断开；若前端不发中止消息，引擎会白算完剩余 180 个 token，期间一直占着块与批位置。

收尾的代价集中在三处：

- **状态清理本身极轻**：仅在 CPU 上改计数、挪块号、删表项，不擦显存也不发卡间通信。
- **前端先发现会多算几步**：停止字符串和客户端断连需多走一次跨进程中止消息，消息到达前引擎照常推进。若开启异步调度（CPU 先排下一步再处理上步结果），引擎判停时下一步已发出，那一步的产出只能丢弃（见[异步调度那一节](#异步调度下判停的时候下一步已经排好了)）。
- **worker 晚一步删行**：在下一份调度清单到达前，批次表槽位仍被占着。

收尾容易与另外三个「还回去」动作混淆，四者边界如下：

| 动作 | KV 块引用 | 引擎请求表项 | 后续去向 |
| --- | --- | --- | --- |
| 收尾（结束或中止） | 全部减 1 | 删掉 | 不再被调度 |
| 抢占（preemption：空闲块不足时调度器抢占一条运行中请求） | 全部减 1 | 保留，已算位置清零 | 退回等待队首，后续重排恢复 |
| 默认清空前缀缓存（`reset_prefix_cache`） | 不动 | 不动 | 抹掉块指纹登记；若有块被持有则失败 |
| 投机候选被拒（如 **MTP** 多词元预测猜错） | 不动 | 保留，已算位置回退 | 下一步原地覆盖写入 |

前两行都还块，区别在于请求是否还在；第三行不还块，只清空前缀复用指纹（写满块的内容哈希）。下文先讲四条收尾路径，抢占与缓存重置在独立小节展开。

## 怎么收尾：四条结束的路，谁先发现、谁先动手

**一条请求有四种停法：引擎判停、停止字符串命中、客户端断开、运行出错。无论哪条路进来，最终都汇聚到引擎同一个释放动作；区别只在谁先发现、谁先清理自己那份状态。**

- **引擎判停（分采样屏蔽与调度判停两步）**：
  1. **采样端屏蔽停止 token**：生成词数未满 `min_tokens` 时，采样器先把序列结束符（**EOS**，End of Sequence）与 `stop_token_ids` 的分数置为 $-\infty$。
  2. **调度端 `check_stop` 逐枚判停**：先检查 EOS、`stop_token_ids`（记 `stop`）与长度上限（`max_tokens` 或模型总长上限，记 `length`），再用 `min_tokens` 门槛控制后续重复检测（记 `repetition`）。一旦命中，本步排在后面的 token 直接丢弃（见 [sampling](sampling.md#什么时候停下来)）。
- **停止字符串**：`stop` 按还原后的文本匹配，由持有反分词器的前端发现（扣字与截断见[流式输出](streaming-output.md#停止字符串先扣住结尾几个字)）。
- **客户端断开**：用户关页或调用方超时断连，仅前端连着客户端，因此由前端先发现。
- **运行出错**：引擎侧，结构化输出语法检查拒绝刚采出的 token（屏蔽表之外的兜底分支）会记 `error`；前端侧，取结果任务抛出意外异常时会先发中止再报错。

```wiki-diagram
file: request-teardown-flow
```

### 引擎先判停：同一步里先还块，再把结束原因发出去

沿用请求 A，本步采到结束 token：

1. 引擎更新结果时判停，结束原因记 `stop`。
2. 同一步立即释放 A：移出 `running` 队列，ID 记入「已结束」清单（`finished_req_ids`），倒序还块，删除请求表项。
3. 将本步新 token 与结束原因发回前端。
4. 前端还原末段文字、删除 A 的记录、将末份结果放入输出槽；HTTP 任务推出带结束原因的末片段（见[流式输出](streaming-output.md)），且因引擎已结束，前端不再发中止。
5. 下一步调度清单带上 A 的 ID，各卡 worker 删除批次表对应行。

也就是说，在前端把最后一段文字推给客户端之前，A 的块就已经回到块池了。

### 前端先发现：停止字符串和客户端断开

**停止字符串**：前端反分词后命中 `stop`（默认截掉，也可配置保留），将带 `stop` 的末份结果放入输出槽并删掉本地记录。若引擎同批结果尚未标记结束，前端把 A 的 ID 记入「待中止」名单，处理完本批后立刻发 `abort` 消息；引擎收到后再释放与还块。

**客户端断开**：非流式请求由服务并行跑生成函数并监听连接断开，谁先结束就取消另一方；流式请求由响应推送器监听连接，断连时取消推流任务。两条取消最终都落回取结果的生成函数：先在前端删除记录并放入 `abort` 结果，再向引擎发中止 ID（`n > 1` 时所有子请求一并中止）。

在这两条路上，中止消息到达引擎前，引擎照常推进。卡上正在为 A 算的那一步返回时，因 A 已被删除，结果直接丢弃不再发往前端。

### 停止文字、停止编号和忽略 EOS 怎样配合

**三项逐请求设置分别管文本、编号与模型默认结束信号。** `stop` 检查前端文本；`stop_token_ids` 检查引擎刚接到的单枚 token；`ignore_eos` 仅关闭模型自带 EOS 的自动判停（EOS 含义见[采样停止判断](sampling.md#什么时候停下来)）。

- **停止文字（`stop`）跨 token 拼串**：设 `stop = ["END"]`，模型连续吐出解码为 `E`、`N`、`D` 的三枚 token，前两枚未拼齐，第三枚才命中。匹配区分大小写、非正则、不扫提示词；跨步扣留尾字规则见[流式输出](streaming-output.md#停止字符串先扣住结尾几个字)。
- **停止编号（`stop_token_ids`）单枚触发**：若把 `E`、`N`、`D` 的示意编号 `10, 11, 12` 放入列表，含义是「任意一枚出现即停」——第一枚 `E` 就会结束，而非等三枚顺次出现。实际编号须从当前部署的分词器获取，不可用单独分词的尾编号代替停止串。

| 设置或组合 | 实际改变 | 仍然生效的结束条件 |
|---|---|---|
| 只设 `stop` | 文本拼出指定串时前端判停 | 模型 EOS、`stop_token_ids`、长度上限 |
| 手工设 `stop_token_ids` | 任意指定编号出现时引擎判停 | 模型 EOS、`stop`、长度上限 |
| `ignore_eos = true` | 关闭主 EOS 及生成配置中其他 EOS 的自动判停 | 手工 `stop_token_ids`、`stop`、长度上限与中止 |
| `ignore_eos = true` 且手工把 EOS 写入 `stop_token_ids` | 该编号仍按手工规则触发判停 | `ignore_eos` 不撤销手工规则 |

EOS 与手工编号同时受[最少输出数（`min_tokens`）采样屏蔽](sampling.md#最少输出数怎样挡住提前结束)约束，达标后解除屏蔽；`stop` 则在输出超过最少数后匹配新增文本。结束原因上，命中 EOS、手工编号或停止串均可返回 `finish_reason: "stop"`，靠 `stop_reason` 区分具体编号或字符串（主 EOS 通常为 `null`）；长度到限记 `length`。

### 中止消息晚到、重复到，都不出错

- **引擎双队列防漏防重**：中止消息同时入两个队列——专用中止队列在每步前向算完、结果更新前优先清空，尽早释放；普通消息队列按到达顺序排在「新增请求」之后，防止新增尚在排队时被提前漏掉。同一 ID 处理两次时，后一次查不到或已结束直接跳过。
- **前端仅发在途 ID**：本地已删记录的 ID 不再重发。多数据并行（DP）组场景由前端路由表定向发给对应组，引擎回报「本批已结束」后前端同步删表。
- **waiting 请求也能中止**：直接移出等待队列；无 KV connector 时未借过块，还块步骤为空操作。
- **引擎已挂不发中止**：前端直接报错，不向已退出进程发消息。

### 出错：结束原因记 error

引擎判错后与正常判停走同一释放链：同步还块、删表项、以 `error` 回传前端（语法拒收 token 另打 `Unexpected` 开头 error 日志；配 KV connector 时远端加载失败按默认策略亦记 `error`）。前端将其转为服务器内部错误：流式请求因 200 状态码已发出，只能往流里写错误片段（见[流式输出「怎么开与会报什么错」](streaming-output.md#怎么开与会报什么错)）。

## 还块：计数减到 0 才回池子，清空前缀缓存是另一回事

**还块只把本请求对每个块的引用计数减 1：归零的块排回空闲队列，显存数据与前缀缓存的指纹登记均保留。清空前缀缓存（`reset_prefix_cache`）则是独立动作：一次性抹掉所有块的指纹登记，让历史前缀不再可命中。**

每个块维护引用计数（借出 `0 → 1`，共享时 `> 1`，机制见 [KV 块分配](vllm-kv-block-allocation.md#请求要存-kv-时块从哪里来用完去哪里)）。设 A 借用的三块均已写满并登记前缀指纹，顺序为「块 9 → 块 2 → 块 5」，引擎收尾时按**倒序**交回（空闲队列由 `3, 4, 6, 7` 变为 `3, 4, 6, 7, 5, 2`，空闲数 $4 + 2 = 6$）：

```wiki-diagram
file: request-teardown-fig-reverse-free
```

| 倒序交回顺序 | 释放前计数 | 减 $1$ 后计数 | 去向 |
| --- | --- | --- | --- |
| 第 1 个：块 5 | $1$ | $1 - 1 = \mathbf{0}$ | 排回空闲队列队尾 |
| 第 2 个：块 2 | $1$ | $1 - 1 = \mathbf{0}$ | 排回空闲队列队尾 |
| 第 3 个：块 9 | $2$（A 与 B 共享） | $2 - 1 = \mathbf{1}$ | B 仍在使用，留在 B 手里 |

**为什么倒序归还、且不抹指纹？** 空闲队列从队头借出：倒序还块让序列尾巴先入队尾、前缀开头块留得最久，方便 [prefix caching](prefix-caching.md#池子的预算怎么分满了怎么办) 复用。归零后的块 5、块 2 仍保留内容指纹——被队头借走覆盖前，相同前缀的新请求仍可捡回它们；真正被借给别人覆写时旧指纹才被驱逐（见[共享登记与驱逐](vllm-kv-block-allocation.md#引用计数什么时候大于-1共享登记与驱逐)）。反之，任何**未登记前缀指纹的无哈希块**（包括未写满的尾块、关闭前缀缓存时的块以及滑动窗口缓存组的无指纹块）在引用归零后都直接插回**队头**优先复用。

**清空前缀缓存（`reset_prefix_cache`）** 用于权重热更新或冷前缀压测，要求除 `null` 占位块外全池空闲。上例中 B 仍持有块 9（计数为 1）时，默认调用返回失败并打警告，须等 B 结束或显式指定先抢占运行请求后再清。

## 收尾的最后两步：worker 删行，前端更新路由表

**引擎释放之后，还有两处状态要对齐：worker 批次表晚一步删行；多 DP 组场景下前端路由表与协调器计数同步减 1。**

- **worker 晚一步删行**：引擎每步给 worker 的调度清单包含「上步以来已结束请求」一栏。worker 准备输入时据此删除对应缓存状态（提示词、采样参数、块号表）并移出批次表。即便 A 是最后一条请求，只要「已结束」清单非空，引擎仍多跑一次空调度把清单送达 worker。
- **多 DP 组更新路由与负载计数**：前端维护「请求 ID → 所在 DP 组」路由表以便定向发送中止；引擎每批回传结果附带已结束 ID，前端据此删表，各组同时向 DP 协调器上报最新的 `running` / `waiting` 数量（见 [DP 选组计数表](dp-request-routing.md#计数表从哪来为什么会过时)）。

## 抢占不是收尾：块还了，请求还在

**抢占（preemption）调用同一个还块动作，但请求并未结束：表项保留、已算位置清零并退回等待队列，前端不收到结束通知，客户端仅感知到短暂顿挫。**

两者仅有「还块」相同，三处截然不同（策略细节见[KV 块分配与抢占](vllm-kv-block-allocation.md)）：请求表项和已生成编号保留（清零 `num_computed_tokens`，丢弃未验证草稿，增加抢占计数，标记 `PREEMPTED` 后重新排队）、不进「已结束」清单、前端记录与流式连接不断开。以无可用前缀缓存的示意场景推导：A 提示词 100 token、已生成 50 token，恢复时以这 150 个已知编号作为输入重建计算状态，**绝不会删掉已生成的 50 个编号重新采样，也不会重发给客户端**；若开启前缀缓存，重排时仍会先查可复用前缀块。

## 异步调度下：判停的时候，下一步已经排好了

**异步调度让 CPU 排程与设备计算重叠：卡上算第 $k$ 步时，引擎已提前排好第 $k+1$ 步。请求在第 $k$ 步结果里判停时，下一步替它算出的结果回来会被直接丢弃，worker 也再晚一步才删行。**

设 A 在第 $k$ 步采到结束 token（背景见 [async scheduling](async-scheduling.md#结果还没回来下一步怎么排先记输出占位)）：第 $k$ 步在卡上计算期间，调度器已提前排好第 $k+1$ 步；第 $k$ 步结果返回判停时，引擎当场释放 A 连同第 $k+1$ 步预借的块；第 $k+1$ 步结果回来因 A 已不在表内直接跳过；「A 已结束」清单则延到第 $k+2$ 步才送达 worker 删行。**长度到限是例外**：排下一步前若确认「就算在途步候选全被拒也已达 `max_tokens`」，引擎不再多排。

下图把前端断连/停止串经 ZMQ 双队列通知引擎、倒序还块到异步延步删行的时序，与收尾/抢占/清空缓存三者边界集中对照：

```wiki-diagram
file: request-teardown-fig-abort-lifecycle
```

## 离线脚本怎样重置缓存，再比较下一轮？

**离线 `LLM` 对象可直接调用缓存重置方法，无须打开 HTTP 开发模式，但须区分对象并检查返回值。** 做冷前缀对照时，应先等本轮生成完全结束，再调 `llm.reset_prefix_cache()`（默认 `reset_running_requests=False`、`reset_connector=False`，返回布尔值表示是否成功；只清索引，不擦显存也不释放块池显存）。

**媒体预处理缓存是另一份独立状态。** `llm.reset_mm_cache()` 清[多模态推理](multimodal-inference.md)的前处理与接收侧媒体缓存（返回 `None`），不等同于清 KV 前缀，也不等于清视觉编码器特征池 `EncoderCacheManager`（详见[多模态视觉特征缓存](multimodal-encoder-cache.md#encodercachemanager-如何独立于文本-prefix-caching-复用特征)）。存在在途请求时调用只打不同步警告、不阻塞等待，务必等当前请求完成后再重置。

## 多 DP 组与 PD 分离下的收尾：延迟还源块与在途保护

单机混部不配 KV connector 时，引擎在判停同一步即释放全部物理块。扩展到跨实例拓扑时需留意两条关键边界：

- **多 DP 组定向中止**：单前端通过 `DPLBAsyncMPClient` 路由表只向承载该请求的 DP 组发中止消息，其余 DP 组的 worker 全程不受影响。
- **[PD 分离](pd-disaggregation.md)下的延迟还源块与在途写保护（两条条件分支）**：① 挂载跨机传输 KV cache 的 **KV connector** 后，若 `kv_connector.request_finished` 返回 `delay_free_blocks=True`，prefill 节点在判停当步**同时保留请求表项与源物理块**，直到跨机 KV 传输完毕才真正还块并删请求表项；② **`deferred_frees`** 则是另一条在途写保护分支——仅当本节点为 KV consumer、`max_concurrent_batches > 1`（如异步/流水线多批并发）且该请求最后一次调度仍有在途写未越过同步点时，`_free_request` 立即删除请求表项，但将 `(fence, blocks)` 排入 `deferred_frees`，等在途写入越过对应栅栏（fence）后再回收物理块。

至于双机 16 卡异构混合模型 `GLM-5.3-Flash` 在 `R1` 长度到限（`197 → 200`）时引擎、Worker 与前端三处清理及 `16–17` 块按缓存组分流归还的完整实录，详见[GLM 双池状态与 MTP 分册](glm-5-3-flash-kv-and-mtp.md#mtp-自回归草拟异步占位销账与多词流式收尾)；服务级优雅下线与故障恢复见[容量与恢复](inference-capacity-and-reliability.md#计划下线与突然故障为什么不能走同一条恢复路)。

## 断连未释放、停止串延迟与缓存重置排查

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **前端点停止后 NPU 显存未下降** | 引擎启动时整池预分配 HBM，还块只改 CPU 空闲队列、不把显存退还 OS（即便关闭前缀缓存 `npu-smi` 显存占用也保持平稳）；此外反向代理吞掉断连信号会延迟 `abort`，开启前缀缓存时释放的满块也留在 **LRU** 复用池中 | 开启 `--enable-log-requests` 确认是否打出 `Request %s aborted.`；查看 vLLM 内部 KV 块使用率指标而非只盯 `npu-smi`，并区分在途占用与可驱逐前缀缓存 |
| **用 `stop` 文本停止串替代 `stop_token_ids`** | `stop` 需前端反分词与扣尾字再发跨进程 `abort`，且受 `VLLM_MAX_STOP_STRINGS`（默认 `4`）限制、不允许空串或配 `detokenize=false` | 引擎多算 1–2 步且流尾有扣字延迟；能用单枚 token 表达的结束条件优先配 `stop_token_ids` |
| **把 `ignore_eos=true` 当作“无上限自由生成”** | 仅屏蔽自动 EOS 判停，不撤销手工 `stop_token_ids`、`stop` 与 `max_tokens` | 务必配套合理 `max_tokens`，防止请求一路写满上下文上限吃光 KV 块 |
| **在线有请求在跑时调 `reset_prefix_cache()`** | 默认不抢占运行请求，只要任意块 `ref_cnt > 0` 即返回 `False` 并打 warning；设 `reset_running_requests=True` 会抢占所有在跑请求 | 冷前缀压测前等本轮请求全部结束并检查布尔返回值；切勿把 `reset_mm_cache()` 误当清 KV 或清视觉特征池 |
| **PD 分离场景观测到 `FINISHED_ABORTED` 块未立即归零** | KV connector 返回 `delay_free_blocks=True` 时会同时保留请求表项与源块至传输完成；KV consumer 且 `max_concurrent_batches > 1` 仍有在途写时走 `deferred_frees`（立即删表项、仅排队 `(fence, blocks)` 等过栅栏再还块） | 结合 connector 传输日志核对延迟回收，避免误判为块泄漏 |

## 对照源码

### 怎么开

收尾每条请求必经，相关控制入口包括 `--enable-log-requests`（打开后才打印中止与异常收尾日志）、`VLLM_SERVER_DEV_MODE=1`（开放 `POST /reset_prefix_cache`），以及逐请求停止字段 `stop`、`stop_token_ids`（`v0.34.0` 校验词表范围）、`ignore_eos` 与 `include_stop_str_in_output`[C23][C24]。例如向 `Qwen/Qwen3-8B` 服务发送禁用自动 EOS 但保留文本停止与 64 词上限的请求：

```json
{
  "model": "Qwen/Qwen3-8B",
  "messages": [{"role": "user", "content": "简短解释 KV cache，最后另起一行写 END。"}],
  "max_completion_tokens": 64,
  "stop": ["END"],
  "stop_token_ids": [],
  "ignore_eos": true,
  "include_stop_str_in_output": false
}
```

### 源码位置

- **引擎判停、释放与双队列中止（`v0.34.0`）**：`check_stop` 定义 EOS / `stop_token_ids` / 长度优先次序[C5]；`Scheduler.update_from_output`、`finish_requests`、`_free_request` 与 `deferred_frees` 汇聚全部结束路径并按写入进度决定何时还块[C3]；`EngineCore.abort_requests` 与 `_process_aborts_queue` 维护防漏防重双队列。
- **前端取消、DP 定向中止与 Worker 删行**：`AsyncLLM.generate` / `abort` 与 `with_cancellation` 监听断连，`OutputProcessor` 删状态并更新共享准入计数[C11]；`DPLBAsyncMPClient` 按路由表定向中止；昇腾 `NPUModelRunner` 复用上游 `finish_requests` 与 `_remove_request` 接清单释放行[C19][C25][C27]。
- **倒序还块、抢占与离线缓存重置**：`KVCacheManager.free`、`SingleTypeKVCacheManager.free` 与 `BlockPool.free_blocks` 实现倒序归还与已哈希回队尾、无哈希（未满尾块/关前缀缓存/滑窗）插队头[C18]；`_preempt_request` 保留请求清零进度；`LLM.reset_prefix_cache` / `reset_mm_cache` 与 `KVCacheCoordinator.reset_prefix_cache` 实现逐池清理[C4]。
- **算例口径与待核项**：A/B/C 与块 `9→2→5` 倒序归还为教学设定[A]，释放后队列演变及 `150` 词抢占恢复输入范围由规则推出[D]；停止字符串比停止 token 多算一两步由跨进程时序归纳[I]；高并发断连中止与异步多算一步的实际吞吐损耗仍待真机实测[I]。
