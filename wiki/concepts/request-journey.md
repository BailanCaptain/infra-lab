---
id: request-journey
title: 敲下回车之后：一条真实聊天请求怎样穿过 API Server、并发排班与显存池流式回到屏幕
type: concept
origin: direct
legacyAnchors:
  落到-qwen3-8b一次真实对话的资源与时钟账: 落到-qwen3-8b一次真实对话的显存块与时钟明细
  常见误解: 在线对话首响慢吐字卡顿与断连排查
  生产边界与防坑速查表: 在线对话首响慢吐字卡顿与断连排查
summary: >-
  把单条请求放进真实在线并发推理服务：追踪一次 POST /v1/chat/completions 如何依次穿过 vLLM API Server、排班队列、分页 KV 显存池、同车逐词解码与 SSE 流式回传，理清 TTFB、TTFT、TTFC/TTFVT 与 TTFA 口径及四大并发痛点。
aliases:
  - 敲下回车之后
  - 请求旅程
  - 在线推理全链路
  - request journey
  - 首字时延
  - 逐字时延
  - SSE 流式请求
chapters:
  - '02'
order: 5
sources:
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/chat_completion/api_router.py#L59-L85'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/chat_completion/serving.py#L473-L572'
  - 'vllm@62d4bc3c:vllm/v1/engine/async_llm.py#L740-L798'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L713-L753'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L716-L765'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L2514-L2589'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L3100-L3143'
  - 'vllm@62d4bc3c:vllm/v1/engine/output_processor.py#L731-L897'
  - 'vllm@62d4bc3c:vllm/v1/metrics/loggers.py#L930-L1024'
  - 'vllm@62d4bc3c:vllm/benchmarks/lib/endpoint_request_func.py#L783-L818'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L787-L870'
  - 'vllm@62d4bc3c:vllm/v1/engine/async_llm.py#L892-L924'
  - 'vllm@62d4bc3c:vllm/v1/metrics/stats.py#L477-L598'
  - 'vllm@62d4bc3c:vllm/v1/metrics/loggers.py#L821-L842'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: request-overview
    kind: builds-on
    note: 承接单条请求穿过模型的「两轮四件事」，将其放进真实的在线 API Server、排班队列与共享显存池环境
  - to: prefill
    kind: builds-on
    note: 请求在第三站经历整段预填充算首词、在第四站进入逐词解码，两阶段性格差异直接决定 TTFT 与 ITL
  - to: kv-cache
    kind: builds-on
    note: 每条在途请求必须在显存池里留住历史状态，才能在第四站每步只算 1 个新词并与其他请求同车拼批
contradicts: []
updated: "2026-12-28"
---

你在聊天窗口敲下回车，到屏幕上逐字滚出整段回答，背后并不是“模型专心只为你算完这一句”，而是一条 HTTP 请求在多用户共享的推理服务里，接连穿过 API Server 接入、排队排班、分页借块、同车逐词吐字与判停还块五个站点。

先分清一个常被混叫的边界：**外部网关（Nginx、Envoy、业务 API 网关或集群路由）**挡在 `vllm serve` 外面，只负责鉴权、限流、转发和连接保活，**不套聊天模板、不做引擎分词，也不计入推理服务端 TTFT**；本文所说的第一站是 `vllm serve` 自己拉起的 **`API Server` 前端进程**，后面的排班在 `EngineCore` 进程，实际算矩阵在昇腾 NPU 的 `Worker`（单卡默认下 `Worker` 直接运行在 `EngineCore` 进程内）。

前面[穿过模型全景](request-overview.md)已经用 6 词小词表讲清了一句提示词怎样在模型内部走完「两轮、四件事」。一旦把模型部署成线上服务，同时涌进来几十条长短悬殊的对话，单机推理系统立刻面对四件事：请求怎么进门、显存块怎么借、谁先上车同算、字怎么实时送回屏幕。

先把一条标准流式聊天请求（`stream=true`）从敲下回车到字块流回屏幕的完整立体工厂俯瞰一遍：

```wiki-diagram
file: request-journey-plate-enter-to-screen
```

顺着剖面图的六站引线 ① → ⑥，一条请求如何从键盘进 `API Server`、和其他请求同车排班、在分页 KV 块柜借格、经昇腾 NPU 算完再沿 SSE 传送带逐字落回屏幕，空间关系一眼立住。下面我们把这趟旅程拆成「首字上屏」和「逐字流式吐完」两程细看。

## 第一程：敲下回车到首字上屏，TTFB / TTFT / TTFC / TTFA 各量哪一段？

**从浏览器敲下回车到屏幕真正冒出答案正文，业界按观测落点拆成四把层层嵌套的首响指标——排查“首字慢”时，必须先对齐大家嘴里说的是哪一把尺子，绝不能把引擎内部的 `vllm:time_to_first_token_seconds` 直接等同于屏幕首字或首答案。注意单调递增关系 `TTFB ≤ 压测客户端 TTFT ≤ TTFC/TTFVT ≤ TTFA` 仅在客户端同一起表时钟下成立；推理服务端 `TTFT` 在 `API Server` 收到请求时才起表，且在反分词与网络回传前就停表，起点晚于客户端 `TTFB`、终点早于客户端 `TTFT`，不可与客户端 `TTFB` 直接比大小：**

| 业界指标 | 起点 → 终点 | 包含哪些环节（以及关键边界） |
| --- | --- | --- |
| **`TTFB`**（Time to First Byte，首字节时延） | 客户端发出 HTTP 请求 → 收到 HTTP 响应的第一个字节 | 在 SSE 流式接口下，`API Server` 渲染完请求就会建立 `200 text/event-stream` 流式响应（外层代理亦可能先转发响应头或保活注释帧）——此时模型往往还没算完 Prefill，**`TTFB` 快不代表首词已产出** |
| **推理服务端 `TTFT`**（`vllm:time_to_first_token_seconds`） | `API Server` 收到请求开始渲染 → 前端收到含首个输出 token 的那批结果（`iteration_timestamp`） | 覆盖聊天模板渲染、分词、`waiting` 首次排队与 NPU Prefill 产出第 1 个输出 token；**早于反分词、SSE 打包与网络回传**，不含请求上行、响应下行与前端渲染 |
| **压测客户端 `TTFT`**（`vllm bench serve` / `AISBench`） | 客户端发出 HTTP 请求 → 收到首个有效输出片段 | 包含请求上行、增量反分词、SSE 打包与响应下行。`vllm bench serve` 压测 `/v1/chat/completions` 时，跳过保活注释和只声明 `role="assistant"`、`content=""` 的首帧。普通文本流中，首段非空正文 `content` 或思考文本 `reasoning` 都能让计时器停表 |
| **`TTFC` / `TTFVT`**（Time to First Character / First Visible Token，首可见字符时延） | 客户端发出 HTTP 请求（用户端常从点击发送/敲下回车计）→ 屏幕渲染出第 1 个非空可见字符 | 与客户端 `TTFT` 从同一次发包算起时，无需重复加网络往返时间。若首个有效片段没有可见文字，还要等后续片段凑齐 UTF-8 字符，再由页面渲染。若从敲回车起表，另含发包前的本地准备耗时 |
| **`TTFA`**（Time to First Answer，首答案时延） | 客户端发出 HTTP 请求（用户端常从敲下回车计）→ 屏幕出现第 1 个正式回答可见 token | 面向 `Qwen3`、`DeepSeek` 等思考模型（thinking models）：即便 `TTFT` 与 `TTFC` 已很快停表并开始输出 `<think>...</think>` 思考过程，用户真正看到正式答案仍需等到思考结束后的 `TTFA` |

举个流式聊天的例子。发出请求后，`18 ms` 收到纯角色帧，`142 ms` 收到第一个句号。只看首个 SSE 数据帧、不检查文本是否非空的基础 HTTP 计时器会记下 `18 ms`。`vllm bench serve` 在收到句号时才记下 `TTFT = 142 ms`。工具调用或空字符串的特殊情况见[推理测量基准](inference-benchmarking.md)。

顺着服务端主链路拆开前三个站点，就能看清服务端 `TTFT` 内部的时间都花在哪：

1. **① `API Server` 接入（前端 Host CPU）**：客户端向 `/v1/chat/completions` 发来一段 JSON 消息列表（若有外部网关，仅负责转发到这里）。`API Server` 路由先校验模型名与采样参数并打下服务端 `TTFT` 起表时间戳，随后套用模型的聊天模板（`chat_template`）把多轮对话拼成完整文本、交给分词器切成整数编号序列，再由输入校验核对总长度不超过 `max_model_len` 且编号未越界。接着 `AsyncLLM` 在前端进程里为这条请求建一个专属的异步输出队列，再把打包好的引擎请求发给后端 `EngineCore`。
2. **② 排队入班（`waiting` 队列）**：新请求并不会立刻冲上 NPU，而是先进入调度器的 `waiting` 队列。每一步循环开头，调度器核对两把闸门：当前同时在跑的请求数有没有达到 `max_num_seqs`，本步还能分出去多少计算额度 `max_num_batched_tokens`。如果此刻显存池块数吃紧或并发已满，请求就在这里排队，这段首次入队到首次调度的等待计入 `vllm:request_queue_time_seconds`。
3. **③ 分页借块与 Prefill 出首词（算力主导）**：轮到这条请求上车后，缓存管理器按固定块长（昇腾 NPU 默认每块 `128` 个 token）从共享显存池借出物理块，写进请求专属的块表（Block Table）。接下来由昇腾的第二代模型执行器（MRV2）组织前向和采样。假设本步预算足够，NPU 可以并行算完提示词全部位置，把每一层的 `K`、`V` 历史写入刚借来的槽位，并直接拿最后一个位置的隐藏向量打分采样，选出**第 1 个输出 token**。

前端收到引擎的一批输出时，先给整批记一个到达时刻，再拆开处理。假如你的请求排在批内最后一条，前面各条的反分词耗时也不会加进这次服务端 TTFT。`OutputProcessor` 先用这个时刻更新首词统计，再调用 `detokenizer.update` 还原文本。聊天接口先生成角色、文字等原始增量，外层再按 SSE（Server-Sent Events，服务端持续推送事件）协议打包成 `data: {...}` 帧，最后发出 `data: [DONE]`。若要比较两套服务的首词长尾，还要核对 Prometheus 直方图的分桶边界。`custom_histogram_buckets` 可以单独覆盖首词和词间时延的分桶。两端的计时差异见[推理测量基准](inference-benchmarking.md#服务里的同名指标和客户端在量同一段吗)。

如果提示词很长（例如数万字文档），一次全算完会霸占 NPU 太久，把同车其他正在吐字的请求卡死。此时引擎默认启用 [Chunked Prefill](chunked-prefill.md)（分块预填充），把长提示词拆成几步小块穿插着算；直到最后一块算完，才产出第 1 个输出词。

## 第二程：首字之后到全文结束，为什么有时会卡顿？

**第 1 个输出 token 交回后，请求留在 `running` 队列进入逐词生成（Decode）；相邻两次输出事件的时间间隔叫 ITL（Inter-Token Latency，词间间隔），首个到末个输出 token 均摊到每步后续词的平均耗时叫请求级 TPOT（Time Per Output Token）。**

4. **④ 同车 Decode 与流式吐字（带宽主导）**：接下来每一轮，这条请求只需把刚生成的 `1` 个新 token 送进模型，直接从已借好的 [KV cache](kv-cache.md) 读出前文历史，不必重算提示词。为了不让 NPU 的算力浪费在单条请求的显存搬运上，调度器在每一步都会通过 [Continuous Batching](continuous-batching.md)（连续批处理）把所有在跑请求的新 token 紧致拼成一维长条同算。每算完一步，新编号传回前端先更新引擎统计，再做增量反分词，凑齐完整 UTF-8 字符后推出下一条 SSE `data:` 帧。
5. **⑤ 判停与还块（释放资源）**：判停分两处完成。先在引擎侧，`EngineCore` 的调度器每步检查 `eos_token_id`、`stop_token_ids`、`max_tokens` 与上下文长度上限——只要命中任意一条，`Scheduler.update_from_output` 就在本步内立即把请求移出 `running` 并调用 `_free_request` 把占用的 KV 物理块引用计数减 `1` 归还空闲池（异步 KV 传输连接器显式延后释放的除外），再把带 `finish_reason` 的最后一片输出交回 `API Server`；`API Server` 记下 `vllm:e2e_request_latency_seconds` 后发出终止标记 `data: [DONE]`。而请求里传入的**文本停止字符串**（`stop=["..."]`）由 `API Server` 的 `OutputProcessor` 在增量反分词时检出，随后回传中止指令通知 `EngineCore` 调用 `finish_requests` 释放块号。如果用户在生成中途点击“停止生成”或关闭浏览器，`API Server` 监测到 HTTP 连接断开，同样会主动向 `EngineCore` 发送中止指令，立刻终止计算并回收块号。

在高峰期，用户有时会看到文字滚动到一半突然“定住一两秒”。这通常不是网络断了，而是后台发生两件事之一：要么一大段未拆分的新提示词插队拉长了本步耗时，要么显存池块数告急、调度器被迫**抢占**（preempt）了后来的在跑请求——先收回它的 KV 块让前面的请求跑完，等空出块后再退回队列重算（实时抢占尖峰看累计计数器 `vllm:num_preemptions_total`，单条请求完结后的抢占次数分布看 `vllm:request_num_preemptions`；注意首词之后发生的抢占等待计入 `request_decode_time_seconds`，不会追加到 `request_queue_time_seconds`）。

## 落到 Qwen3-8B：一次真实对话的显存块与时钟明细

把上面五站串联起推理服务端指标与业界首响指标（`TTFB` / `TTFT` / `TTFC` / `TTFA`），口径与时钟边界一一对齐如下：

```wiki-diagram
file: request-journey-fig-lifecycle
```

再放进 `v0.34.0` 标准主基线的单卡 `Qwen3-8B`（BF16 权重，每 token 全层 KV 占 `144 KiB`，每物理块 `128` token 占 `18 MiB`）看一组具体数字。假设用户发来 `1,024` token 提示词，模型流式回答 `256` token：

| 请求阶段 | 发生的关键动作 | 占用 KV 块与显存（实算） | 对应的推理服务端指标（不含院外网络与渲染） |
| --- | --- | --- | --- |
| **进门与首次排队** | 模板渲染、分词校验、进入 `waiting` 等首次调度 | 尚未借块（`0 MiB`） | `vllm:request_queue_time_seconds`（仅量首次入队至首次调度） |
| **Prefill 出首词** | 一次或分块算完 `1,024` 词并交回第 1 个输出 token | 借入 $\lceil 1024 / 128 \rceil = 8$ 块（`144 MiB`） | `vllm:request_prefill_time_seconds`、`vllm:time_to_first_token_seconds`（首词所在批次到达前端） |
| **255 步 Decode** | 每步送入 `1` 个新词、同批拼车、统计后反分词推 SSE | 有效位置增至 `1,024 + 255 = 1,279`，共占 `10` 块（`180 MiB`） | `vllm:request_decode_time_seconds`、`vllm:inter_token_latency_seconds`、`vllm:request_time_per_output_token_seconds` |
| **判停与还块** | 第 `256` 词触达上限不再进前向；引擎先释放块引用，前端更新统计后发 `[DONE]` | 释放 `10` 块回空闲池（HBM 原地不清零） | `vllm:e2e_request_latency_seconds`（完成输出所在批次到达前端） |

注意一个小细节：整段对话总共有 `1,024 + 256 = 1,280` 个 token，但第 `256` 个输出词刚被采样出来就命中上限停止了，不会再进入下一步前向，因此真正写入 KV 缓存的是 `1,279` 个位置，恰好落进 `10` 个 `128`-token 物理块（总槽位 `1,280` 格，末块留空 `1` 格）。

## 单卡并发的四大痛点与本章阅读路线

真实服务之所以不能只靠“一个大 `for` 循环”撑起来，是因为多用户并发会立刻暴露四类瓶颈。第 `02` 章接下来的八篇主线页，正是一一拆解这四个痛点的答案：

| 你在线上遇到的痛点 | 根因落在哪一站 | 对应主线机制页 |
| --- | --- | --- |
| 首字快但越往后越慢，或单卡装不下长上下文 | 历史重算与显存随长度线性膨胀、Prefill/Decode 瓶颈性格相反 | [Prefill 与 Decode](prefill.md) → [KV Cache](kv-cache.md) |
| 明明还有剩余显存，新请求却频繁排队或报显存不足 | 连续预分配导致严重外部碎片，必须按固定块分页映射 | [PagedAttention](paged-attention.md) → [Block Table](block-table.md) |
| 一条长回答拖慢整批请求，或长提示词插队卡住吐字 | 静态整批同进同出，或单步计算被超长 Prefill 独占 | [Continuous Batching](continuous-batching.md) → [Chunked Prefill](chunked-prefill.md) |
| 屏幕半天不出字、中文乱码或点停止后显存不释放 | 多字节增量反分词缓冲、SSE 帧推送与断连中止收尾链路 | [流式输出](streaming-output.md) → [请求收尾](request-teardown.md) |

读完这一章的机制闭环后，如果想掀开机盖看三进程通信、`Scheduler` 代码和昇腾 `NPUModelRunner` 怎样把这些机制真正跑起来，紧接着进入第 `03` 章（[vLLM V1 循环全景](vllm-v1-shape.md)与[API Server 入口](api-server-entry.md)）。

## 在线对话首响慢、吐字卡顿与断连排查

| 高频现象 / 线上痛点 | 真实根因与边界条件 | 首选核查项与处置方向 |
| --- | --- | --- |
| **用户抱怨“卡了十秒才出字”，但算力利用率并不高** | 未开流式（`stream=false`）时服务端必须等全部回答生成完毕才返回整包 HTTP JSON，把整段 E2E 伪装成了首字等待；或请求在 `waiting` 队列排长队 | 聊天交互默认开启 `stream=true`；对照 `request_queue_time` 与 `request_prefill_time` 区分排队慢还是算得慢 |
| **吐字中途周期性卡顿 1–2 秒** | 超长提示词一次占用过多 `max_num_batched_tokens` 预算，或 KV 块池满触发抢占重算 | 实时盯 `vllm:num_preemptions_total` 是否跃升（请求完结后再对照直方图 `vllm:request_num_preemptions`）；核对 Chunked Prefill 预算与显存水位（见[核心参数调优](core-cli-params.md)） |
| **长提示词在反向代理（Nginx / 网关）处提前断连** | Prefill 耗时长于代理读超时，期间尚无正文 SSE 帧发出 | 配置 `--sse-keep-alive-interval` 定期发送 SSE 注释保活帧（详见[流式输出](streaming-output.md)） |
| **前端点击停止或超时断开，但 NPU 显存未立即下降** | 引擎启动时已按整池预分配 HBM，请求结束归还块号回空闲队列不会把显存退还操作系统（即便关闭前缀缓存，`npu-smi` 显存占用也保持平稳）；此外外部代理吞掉断连信号会延迟 `abort`，开启前缀缓存时释放的满块也会留在 LRU 复用池里 | 核对外部代理的断连透传行为；看 vLLM 内部 KV 块使用率指标而非只盯 `npu-smi`，并区分“在途块占用”与“可驱逐前缀缓存块”（详见[请求收尾](request-teardown.md)） |
| **监控里 `vllm:time_to_first_token_seconds` 很快，用户却说首字/首答案很慢** | 服务端 `TTFT` 取首词所在批次到达前端的时间，不含公网/外部网关单程网络耗时、多字节攒字与渲染（`TTFC`/`TTFVT`）；思考模型还在输出 `<think>` 阶段时 `TTFA` 尚未到达；反之 `TTFB` 仅代表收到 HTTP 响应首字节 | 按客户端口径 `TTFB ≤ 客户端 TTFT ≤ TTFC/TTFVT ≤ TTFA` 与服务端 `TTFT` 分段排查，区分网络慢、推理慢还是思考耗时（见[推理测量基准](inference-benchmarking.md#服务里的同名指标和客户端在量同一段吗)） |
| **提示词完全重复，TTFT 仍不为零** | Prefix Caching 全命中上限锁在 `num_tokens - 1`，至少保留最后一个 token 重算以产出 `logits`（词表打分向量）；另需走完 `API Server` 模板分词与排队 | 属引擎设计硬约束，不要误判为前缀缓存完全失效（详见 [Prefix Caching](prefix-caching.md)） |

## 对照源码

沿一条请求核对 `v0.34.0` 的五站。流式接口分两层，`chat_completion_stream_generator_raw` 产出增量，外层负责 SSE 封装与结束帧。

- **① `API Server` 接入与 SSE 包装**：`create_chat_completion` 接收 `/v1/chat/completions` 请求并在流式路径用 `StreamingResponse(..., media_type="text/event-stream")` 与 `with_sse_keep_alive` 包装输出流[C1]；`OpenAIServingChat` 负责模板渲染、请求下发与 `data: [DONE]` 尾帧[C2]；`AsyncLLM.generate` / `add_request` 登记前端异步队列并送往引擎核心[C3]。
- **②–③ 排班循环与前向执行**：`EngineCore.step` 串起单步「`scheduler.schedule` → `model_executor.execute_model` → `model_executor.sample_tokens`（在分离采样模式下于前向之后独立执行采样）→ `scheduler.update_from_output`」[C4]；`Scheduler.schedule` 统一按 `num_computed_tokens` 与 `token_budget` 分配步内预算[C5]；昇腾的第二代模型执行器（MRV2）由 `NPUModelRunner.execute_model` 与 `sample_tokens` 协作完成卡上前向与采样[C11]。
- **④–⑤ 统计记账、反分词、判停还块与指标定义**：`AsyncLLM` 收到输出后在拆批前记录 `iteration_timestamp`[C12]。服务端 TTFT 和 E2E 分别使用首词批次和完成批次的这一时刻减去 `arrival_time`[C13]。`OutputProcessor.process_outputs` 先执行 `_update_stats_from_output`，随后调用 `detokenizer.update` 还原文本并检出停止字符串（若命中且引擎未完结则加入 `reqs_to_abort` 通知引擎中止）[C8]；`Scheduler.update_from_output` 在引擎判停当步即调用 `_free_request` 归还 KV 块引用[C6]，外部中止路径走 `finish_requests`[C7]；Prometheus 时延直方图及自定义分桶见 `vllm/v1/metrics/loggers.py`[C9][C14]。
- **压测客户端**。[Chat 流式分支](https://github.com/vllm-project/vllm/blob/62d4bc3c7e33b1b6c906e233e6af2d3506c482ca/vllm/benchmarks/lib/endpoint_request_func.py#L398-L514)首次满足 `_choice_has_streamed_output(choices[0])` 时记录 TTFT。工具或函数调用增量也算输出。特殊词元可能解码为空串，因此不带 `role` 的 `content=""` 也计入。同一文件中按首个非空 `choices` 计时的代码属于音频接口[C10]。`18 ms` 和 `142 ms` 为示意时刻[A]。
- **每个位置占多少显存**。按单卡 `Qwen3-8B`、BF16 计算，36 层 × 2 份键值 × 8 个 KV 头 × 128 维 × 2 字节 = 144 KiB。每块 128 个位置，占 18 MiB [D]。
- **最后一块写了多少**。假设一次输入 1,024 个词元，生成 256 个词元，不共享前缀、不做投机验证 [A]。最后一个输出没有再次送回模型，因此写入 `1,024 + 256 − 1 = 1,279` 个位置。前 9 块写满，末块写 127 个位置，合计占用 `10 × 18 = 180 MiB` [D]。
- **计时边界**。以上容量推导不能给出用户看到首字的时间。网关转发、客户端解码和渲染耗时仍需在对应端点分别测量 [I]。
