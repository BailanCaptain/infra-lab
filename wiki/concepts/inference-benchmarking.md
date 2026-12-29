---
id: inference-benchmarking
title: 推理测量：怎样知道服务真的变快了
type: concept
origin: direct
legacyAnchors:
  放到-glm-双机怎样安排这份记录: 多执行组与多候选解码时，还要补记哪些计数
  常见误解: 压测口径与验收高频误判核对
  生产边界与防坑速查表: 压测口径与验收高频误判核对
summary: >-
  同一次请求，服务器报出首词、客户端收到数据和读者看见第一个字，可能相隔很久。先选好计时起点和终点，再用相同负载比较延迟、吞吐和达标请求数。
aliases:
  - 推理压测
  - 推理基准测试
  - TTFT
  - TTFB
  - TTFC
  - TTFVT
  - TTFA
  - ITL
  - TPOT
  - E2EL
  - P95
  - P99
  - goodput
  - 达标吞吐
  - 吞吐量
  - 开环压测
  - 闭环压测
  - Open-loop
  - Closed-loop
  - vllm bench
  - vllm bench serve
  - 冷启动测量
  - 性能指标
  - 服务内部计时
  - 首次排队时间
  - 输出事件间隔
chapters:
  - '08'
order: 2
sources:
  - 'vllm@62d4bc3c:vllm/benchmarks/serve.py#L602-L693'
  - 'vllm@62d4bc3c:vllm/benchmarks/serve.py#L431-L509'
  - 'vllm@62d4bc3c:vllm/benchmarks/lib/endpoint_request_func.py#L398-L514'
  - 'vllm@62d4bc3c:vllm/v1/metrics/stats.py#L477-L642'
  - 'vllm@62d4bc3c:vllm/v1/engine/output_processor.py#L731-L803'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1608-L1627'
  - 'vllm@62d4bc3c:vllm/v1/metrics/loggers.py#L930-L1024'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L1330-L1366'
  - 'https://docs.vllm.ai/en/latest/benchmarking/cli/'
  - 'https://docs.vllm.ai/en/latest/usage/metrics/'
  - 'https://github.com/deepseek-ai/DeepInfer/blob/774ce244b87cc0eb8d4b94ab9f5de2ab22049f01/examples/README.md'
  - 'raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L1164-L1610'
  - 'vllm@62d4bc3c:vllm/v1/engine/async_llm.py#L892-L924'
  - 'vllm@62d4bc3c:vllm/benchmarks/serve.py#L1238-L1331'
  - 'vllm@62d4bc3c:vllm/config/observability.py#L72-L82'
relations:
  - to: request-journey
    kind: builds-on
    note: 严格对齐在线请求五站旅程中的 TTFB、推理引擎 TTFT、客户端 TTFT、TTFC/TTFVT 与 TTFA 指标边界
  - to: inference-performance-walkthrough
    kind: builds-on
    note: 承接停顿样例的 A/B 预算对照，把单条请求的取舍放进整组并发压测里用 Goodput 验收
  - to: streaming-output
    kind: builds-on
    note: 理解一个流式片段为何能合并多个 token，以及首个可见字符为何晚于引擎产出首词
  - to: roofline-and-metrics
    kind: builds-on
    note: 理解算力墙、带宽墙与延迟/吞吐权衡的物理边界，再解读压测饱和拐点
  - to: core-cli-params
    kind: builds-on
    note: 压测 A/B 对照常围绕显存水位、最大并发与每步批预算等核心启动参数展开
  - to: prefix-caching
    kind: builds-on
    note: 开启自动前缀缓存时重复提示词会压低（虚低）TTFT 并虚高吞吐，设计压测负载须区分冷暖缓存状态
verified:
  - releases/v0.34.0
evidence: I
contradicts: []
updated: '2026-12-30'
---

在[停顿贯穿样例](inference-performance-walkthrough.md#同一组请求比较两种设置)里，把长提示词切块以后，正在吐字的请求 D 中途卡顿减半，新请求 N 却晚了 40 ms 才拿到首词——这项改动算优化吗？

## 每秒回答更多，为什么用起来反而更慢

模型处理文字的基本单位叫 **token（词元）**，把多条请求拼进同一轮算叫做一个**批次（batch）**。**吞吐**数的是整台机器一秒钟总共干了多少活，**延迟**问的是具体某一个用户等了多久。对照下面这张示意：如果只有 **2 条活跃并发请求**（例如单步耗时 `10 ms`，每条在跑请求 `10 ms/tok`，整机总吞吐 `200 tok/s`），换成 **4 条并发请求一口气全拉进同一批**（例如单步耗时拉长到 `15 ms`，每条请求 `15 ms/tok`，整机总吞吐升到 `267 tok/s`），把更多请求拼进同一轮确实能让整机吞吐上升（`+33%`），但单步耗时也会跟着拉长，每条在跑用户等下一个字的时间（`TPOT`）随之从 `10 ms` 慢到 `15 ms`；而若共有 4 条请求却把单步批上限压在 2，本步没选上车的那两条只能在车下排队等待，同样要计入端到端延迟与服务目标：

```wiki-diagram
file: inference-benchmarking-intuition
```

因此离线批量跑数盯着总吞吐看没毛病，但在在线对话服务里，必须同时守住“第一个字什么时候出来”和“后面的字流不流畅”。先定清业务红线，再选尺子，才不会拿吞吐指标去替延迟背书。

## 先把一个请求的几种等待分开

排查“首字慢”最容易闹乌龙的地方，是产品、前端、压测脚本和推理引擎四拨人嘴里都在说“首字延迟”，**量的却是五段层层嵌套的不同路程**。下面这张表与[敲下回车之后](request-journey.md#第一程敲下回车到首字上屏ttfb--ttft--ttfc--ttfa-各量哪一段)完全对齐，团队拉齐报表前务必先把口径钉死：

| 业界指标 | 起点 → 终点 | 真实覆盖的环节与极易混淆的边界 |
| --- | --- | --- |
| **`TTFB`**（首字节时延） | 客户端发出 HTTP 请求 → 客户端收到 HTTP 响应的第一个字节 | 建立连接后还要等响应。代理或服务可能先发响应头，此时模型可能还在计算 Prefill |
| **推理服务端 `TTFT`**（`vllm:time_to_first_token_seconds`） | `API Server` 收到请求开始渲染 → 前端收到包含首个输出 token 的批次 | 推理引擎标准的 **TTFT（Time to First Token，首词元时延）**：覆盖模板分词、首次排队与 NPU 预填充出首词；**早于反分词、SSE 打包与网络回传**，不含公网/外部业务网关 RTT |
| **压测客户端 `TTFT`**（`vllm bench serve` / `AISBench`） | 压测端实际发出请求 → 收到首个计入首词的 SSE 片段 | 在服务端 `TTFT` 之上叠加机房内网收发、增量反分词与 SSE 发送。`vllm bench serve` 的 Chat 分支跳过纯 `role` 首包和心跳，用首个符合 `_choice_has_streamed_output` 的增量停表 |
| **`TTFC` / `TTFVT`**（首可见字符时延） | 用户敲下回车 → 屏幕渲染出第 1 个非空可见字符 | 在客户端 `TTFT` 之外，跳过仅声明 `role` 的空首包、等齐多字节 UTF-8 汉字字节，并叠加公网/业务网关 RTT 与前端页面渲染耗时 |
| **`TTFA`**（首答案时延） | 用户敲下回车 → 屏幕出现第 1 个正式回答可见词 | 面向 `Qwen3`、`DeepSeek` 等思考模型：即便 `TTFT` 与 `TTFC` 已很快停表并开始输出 `<think>...</think>`，用户看到正文答案仍要等到思考结束的 `TTFA`（语音输出另看首段音频可播时延） |

把“首响”理顺之后，整条请求剩下的三把尺子就清晰了：

| 后续阶段指标 | 精确定义 | 用来回答什么问题 |
| --- | --- | --- |
| **`ITL`**（Inter-Token Latency，词间间隔） | 同一条请求里，相邻两个输出事件或流式片段到达时刻之差 | 吐字中途有没有突然卡顿或长停顿（抓毛刺） |
| **请求级 `TPOT`**（Time Per Output Token，每输出词平均耗时） | 首个到末个输出 token 之间的总时长，除以 `输出词数 - 1` | 这条回答首字之后平均推进得有多快 |
| **`E2E`**（End-to-End，端到端总时延） | 从请求发出到整条回答完成事件 | 用户什么时候能拿到完整的一整段回答 |

工程落地时还有两处细节必须盯紧：

- **流式分包与空首包边界**：线上走 **SSE**（服务端单向流式推送）时，单个 `data:` 包可能合并了多个 token，拿不到逐 token 时刻时应诚实标注为“有效文本片段间隔”（见 [流式输出](streaming-output.md)）。Chat 客户端还接受不带 `role` 的 `content=""`，因为特殊词元可能解码成空串。思考、工具和函数调用增量也算输出，因此客户端 TTFT 可能早于屏幕上首个正文字符。
- **尾部 `usage` 包与单字回答边界**：`vllm bench serve` 只让带有效输出片的包推进结束时间，忽略末尾纯 `usage` 统计包；若第三方脚本拿整条 HTTP 连接关闭时刻减 `TTFT` 算 `TPOT`，会把 `TPOT` 平白拉高。此外，当回答只有 `1` 个词时不存在后续词间隔，`vllm bench serve` 的普通 `TPOT` 列表会排除这类样本，而 Goodput 达标判定则把它的 `TPOT` 按 `0` 处理。

## 服务里的同名指标，和客户端在量同一段吗

**不是同一段。** 客户端视角回答“用户到底等了多久”，而推理引擎内部监控回答“时间卡在引擎哪一道工序”。模型在 NPU 上刚把第 1 个 token 算出来，前端进程还要把它反分词成 UTF-8 文字、拼成 SSE 帧并穿过网络送回客户端——这段开销全算在客户端等待里，却不在服务端内部指标里。

把五层首响的精确停表位置，与一条教学示意请求在 **`EngineCore`**（负责排班与驱动计算的引擎核心进程）单调时钟上的完整生命周期拼到同一张双栏时序图里：假设请求在 `0 ms` 进队列、`20 ms` 首次被排上车、`100 ms` 吐出第 1 个词；紧接着在 `120 ms` 因显存块吃紧被**抢占**（暂停并收回缓存块），`180 ms` 恢复上车，最后在 `200 ms` 一次性交回剩下的 `3` 个词（一共 `4` 个词）：

```wiki-diagram
file: inference-specimen-events
```

按 `vLLM` 内部统计口径，同一组事件会算出下面六个数字（以下均按上述教学事件推导）：

$$\text{TPOT}_{\text{req}} = \frac{200 - 100}{4 - 1} \approx 33.33\text{ ms}, \qquad \Delta t_{\text{event}} = 200 - 100 = 100\text{ ms}$$

| 引擎内部指标（同一份事件·教学示意） | 算式 | 数值结果 |
| --- | --- | --- |
| 首次排队时间（`request_queue_time`） | $20 - 0$ | **20 ms** |
| Prefill 阶段时间（`request_prefill_time`） | $100 - 20$ | **80 ms** |
| Decode 阶段时间（`request_decode_time`，含抢占等待） | $200 - 100$ | **100 ms** |
| 引擎总推断时间（`request_inference_time`） | $200 - 20$ | **180 ms** |
| 输出事件间隔（`inter_token_latency` 样本） | $200 - 100$ | **100 ms** |
| 请求级每词均耗（`request_time_per_output_token`） | $100 \div (4 - 1)$ | **$\approx 33.33\text{ ms}$** |

盯紧这张表背后**三条极易踩坑的源码边界**：

1. **输出事件间隔 $\neq$ 请求均摊 `TPOT`**：同一次 `100 ms` 间隔里一口气交回了 `3` 个词，`vllm:inter_token_latency_seconds` 按“每次后续输出事件记一笔”直接记下 **`100 ms`**，不会除以 `3`；只有请求结束时算的 `mean_time_per_output_token` 才会除以 `4 - 1 = 3` 得到 **`33.33 ms`**（不足两词时记 `0`）。
2. **排队指标只量“首次入队到首次上车”**：首词之后被抢占丢回队列等的 `60 ms` **不会**加回 `request_queue_time_seconds`，而是全部算进 `request_decode_time_seconds`；若抢占发生在出首词之前，则拉长 `request_prefill_time_seconds`。因此 `inference_time` 同样包含抢占等待，绝不能把它当成纯 NPU 算子耗时。
3. **前端墙上时钟与核心单调时钟不能跨套相减**：`vllm:time_to_first_token_seconds` 与 `vllm:e2e_request_latency_seconds` 用的是 `API Server` 前端进程里的**墙上时钟**（前端收到整批结果时取时，再由 `OutputProcessor.process_outputs` 分批更新请求统计、反分词和发包），而排队、Prefill、Decode 阶段差值用的是 `EngineCore` 里的**单调时钟**。两套时钟基准不同，原始时间戳不能直接相减（监控面板聚合与读取见 [性能分析监控节](inference-performance-analysis.md#先读监控面板再选择一条慢请求)）。

## 吞吐提高了多少，要先说清数了什么

把[停顿贯穿样例](inference-performance-walkthrough.md#同一组请求比较两种设置)里的设置 A（大预算）和设置 B（分块预算）放进一个 `10 秒` 压测窗口里正式验收。假设发出 `24` 条长短混合请求，每条要求输出 `100` 个 token，业务 **SLO（服务等级目标）** 约定：请求成功完成、客户端 `TTFT <= 350 ms`、单次最长 `ITL <= 150 ms` 且答题质量达标（以下为教学示意；`vllm bench serve --goodput` 原生直接按 `ttft`、`tpot`、`e2el` 过滤，若业务额外卡最长 `ITL` 或质量，需开启明细保存另算）：

| 同一 10 秒窗口记录（教学示意） | 设置 A | 设置 B |
| --- | --- | --- |
| 发出的总请求数 | `24` | `24` |
| 成功完成（每条 100 token） | `20` | `20` |
| 已失败 / 窗口结束时未完成 | `2 / 2` | `2 / 2` |
| 成功且同时满足全部 SLO 红线 | `16` | `18` |

按“成功完成请求的完整输出”来算，A 和 B 的总吞吐一模一样，都是 `20 × 100 ÷ 10 = 200 token/秒`。但用户体感并不一样——B 把满足红线的请求从 `16` 条提到了 `18` 条。这就引出了线上验收的核心尺子——**`Goodput`（达标有效吞吐）**：只数单位时间内**既成功完成、又满足全部时延与质量红线**的请求数（单位：请求/秒）：

$$\text{Goodput}_A = \frac{16}{10} = 1.6\text{ 请求/秒}, \qquad \text{Goodput}_B = \frac{18}{10} = 1.8\text{ 请求/秒}, \qquad \text{最高可能成功率} = \frac{20 + 2}{24} \approx 91.67\%$$

| 报告必留口径（10 秒窗口·示意） | 算式 | 数值结果 |
| --- | --- | --- |
| 成功请求吞吐 | $20 \div 10$ | **2 请求/秒** |
| 成功输出总吞吐 | $(20 \times 100) \div 10$ | **200 token/秒** |
| 达标有效吞吐（Goodput） | $16 \div 10$ vs $18 \div 10$ | **1.6 vs 1.8 请求/秒**（B 多交付 2 条） |
| 已知失败比例 / 窗口末未完成 | $2 \div 24$ / $24 - 20 - 2$ | **8.33%** / **2 条** |
| 本批最高可能成功率 | $(20 + 2) \div 24$ | **$\approx 91.67\%$**（未达 99% 门禁） |

这两组数字同时说明两件事：第一，**总吞吐没涨不等于优化白干**，B 在同等工作量下多交出了 `12.5%` 的达标请求；第二，**局部指标变好不等于整批验收通过**——两组已经各有 `2` 条失败，就算未完成的那 `2` 条最后全成功，最高成功率也只有 `91.67%`，远低于线上常见的 `99%` 门禁。另需留意：`vllm bench serve` 未传 `--goodput` 阈值时，控制台会省略 Goodput 汇总行，保存的结果 JSON 中 `request_goodput` 记为 `null`（不会打印 `0`），不要误以为全军覆没或统计丢失。

## 平均不慢，为什么总有人等很久

除了达标率，压测报表里还有两处最容易被平均值掩盖的失真。

第一处是**尾部延迟（P95 / P99）**。把全部请求的延迟从小到大排列，**P95** 盯的是最慢的那 `5%`（例如 20 条里按最近秩排第 19 条；不同工具的插值方式略有差异，需在报告注明）。对比两组配置前务必按短问答和长文档**分组统计**——混在一起算总 P95，哪怕只改动了长短请求比例，尾延迟也会剧烈跳动。

第二处更隐蔽——**样本权重不同，同一批数据能算出截然不同的均值**。假设测试里只有两条回答：短回答只有 `1` 个后续词间隔，耗时 `100 ms`；长回答有 `9` 个后续词间隔，每个 `20 ms`。按“每条请求各投 1 票”算请求级 **TPOT 均值**，结果是 `60 ms`；把全部 `10` 个间隔倒进同一个池子算**全间隔 ITL 均值**，长回答一人独占 `9` 票，直接把均值拉低到 `28 ms`：

$$\overline{\text{TPOT}}_{\text{req}} = \frac{100 + 20}{2} = 60\text{ ms}, \qquad \overline{\text{ITL}}_{\text{all}} = \frac{100 + 9 \times 20}{10} = 28\text{ ms}$$

下面这张双拼图把 24 请求 Goodput 拆解和两请求权重差并排画了出来，两套口径为何给出不同结论一眼看穿：

```wiki-diagram
file: inference-benchmarking-fig-goodput-weighting
```

## 怎样让两次压测真正可比

先对齐统计口径。服务端可通过 `--custom-histogram-buckets` 按指标族设置直方图桶上界。合并多个实例的分位数前，先确认桶边界一致，再合并各桶的计数。需要定位设备耗时时，提前配置剖析器。MRV2 的 Worker 在首次启动采集时创建剖析器，可用 `delay_iterations` 跳过预热，用 `max_iterations` 限定采集步数。正式压测时关闭采集。

很多时候两份压测报告互相打架，并不是引擎行为变了，而是**压测端自己的发压方式把真实排队藏起来了**。这在性能工程里叫做 **Coordinated Omission（协调遗漏）**：

- **闭环压测（固定并发，极易踩中协调遗漏）**：压测端固定维持比如 10 个协程，每个协程必须等上一条请求返回才发下一条。一旦服务端卡顿 2 秒，这 10 个协程就跟着停发 2 秒——**压测端替服务削了峰**，原本该涌进来的真实流量压根没发出去，报表里的 P95 / P99 自然漂亮得失真。
- **开环压测（固定到达速率 `request_rate`）**：不管上一条有没有算完，压测端按时间表（可叠加突发度 `burstiness`：`1.0` 为泊松到达、`< 1` 更扎堆、`> 1` 更均匀）准点发单。服务一旦变慢，新请求照常到达、队列肉眼可见地堆高，真实长尾立刻现形。

哪怕开了开环压测，还有一颗极易漏记的暗雷：**如果压测机自身 CPU、网络或额外传入的 `--max-concurrency` 上限扛不住，导致请求“计划 0 ms 发出，实际 200 ms 才发出去”，随后 `100 ms` 收到首字，那么从实际发送起算的压测端 `TTFT` 只有 `100 ms`，而用户实际已经等了 `300 ms`。** 因此务必同时留存**计划发送、实际发送、收到首词**三个时刻，并覆盖服务端内部「入口调度 → 模型执行 → 反分词与流式发送」及后续每条有效片段的结局记录（主机资源边界见 [主机内存与大页](host-memory-and-hugepages.md)）。把闭环/开环时序对照、压测端迟发 200 ms 陷阱和压测三段隔离收在同一张全景图里：

```wiki-diagram
file: inference-benchmarking-fig-arrival-warmup
```

想让 A、B 两次压测结论经得起推敲，必须守住图底部的**三道隔离防线**：

1. **隔离预热与冷暖缓存**：先跑一轮预热并丢弃数据，消化首次图编译与算子缓存等一次性开销；同时锁死**文本前缀缓存**与**多模态特征缓存**（见 [多模态特征缓存](multimodal-encoder-cache.md)）的冷暖状态。若拿同一组提示词先测 A 再紧接着测 B，B 凭空吃到满前缀命中，成绩全是虚的。
2. **固定负载、交错复测与同接口同分布对比**：按 A → B → A → B 交错跑多轮，确认差值显著大于单次波动；严禁跨接口、跨输入长度混作单变量归因。以 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)（`releases/v0.34.0`、`CANN 9.3.0`）为例，单卡 `TP=1` 至八卡 `TP=2 → 4 → 8` 全部统一在同机、同一 `/v1/completions` 接口与均值 `408` 词输入（`128` 词输出）下实测，`c=1` `TPOT` 从 `25.12 → 26.96 → 28.00 → 32.74 ms`、`c=16` 总吞吐从 `550.37 → 514.62 → 508.22 → 474.28 tok/s` 全程可直接作单变量对照（反观早期历史快照曾把单卡 `/v1/chat/completions` 短输入与多卡 `/v1/completions` 长输入拼在同一表里，那时就绝不能拿两组 `TTFT` 直接做单变量 A/B）。
3. **正式压测与剖析采集严格分跑**：正式测速时关闭 Profiler 与 `DEBUG` 日志，等拿到干净基准后再开短窗剖析定位原因，最后关掉采集复测。在 `910B3` `v0.34.0` 同机受控对照中，仅误留 `VLLM_LOGGING_LEVEL=DEBUG` 就把八卡 `TP=8` 单并发 `TTFT` 从 `113.31 ms` 拖到 `131.70 ms`（`+16.2%`），`c=16` 总吞吐从 `474.28` 压到 `425.46 tok/s`（**`-10.3%`**）。

**可直接复用的开环压测配方（`vllm bench serve`）**

下面的开环命令可用于快速做单机同口径 A/B 验收（复制即跑，不含行尾注释；需要昇腾多工具生态压测与精度评测时，衔接 [AISBench 与 EvalScope 实战](aisbench-and-evalscope.md)）：

```bash
vllm bench serve \
    --backend openai-chat \
    --base-url http://127.0.0.1:8000 \
    --endpoint /v1/chat/completions \
    --model /path/to/Qwen3-8B \
    --served-model-name qwen3-8b \
    --dataset-name random \
    --random-input-len 512 \
    --random-output-len 128 \
    --num-prompts 200 \
    --request-rate 4 \
    --burstiness 1.0 \
    --goodput ttft:1000 tpot:85 \
    --percentile-metrics ttft,tpot,itl,e2el \
    --metric-percentiles 50,95,99 \
    --save-result \
    --save-detailed \
    --result-filename bench_run_a.json
```

- **为什么这样配**：用 `--request-rate 4 --burstiness 1.0` 走泊松开环发压，且不加可能反向限速的 `--max-concurrency`，避免触发协调遗漏；显式传入 `--goodput ttft:1000 tpot:85`（单位 ms），否则控制台不会输出 Goodput 汇总且结果 JSON 中 `request_goodput` 为 `null`；加 `--save-detailed` 保留逐请求的输入输出长度、首词与词间耗时、响应文本、错误信息以及客户端排队迟发记录，方便事后按长度分组、重算自定义最长 `ITL` 达标率并核对实际输出长度是否短于目标值。注意 `vllm bench serve` 本身不会把 `finish_reason` 写进结果 JSON，要核验是否正常结束还是异常截断，须另查原始 SSE 流、服务端日志或采集 `choices[0].finish_reason` 的压测套件。正式记录前先用小样本预热一轮并丢弃结果，再按 A/B/A/B 交错跑完；确认收益稳定后逐级抬高 `--request-rate`，找到队列积压或跌破 SLO 的拐点，直接作为[容量与恢复规划](inference-capacity-and-reliability.md#先说明够用是什么意思再测一个实例)的输入。

## 读 DeepInfer 的性能图，先弄清哪些工作被计入

阅读第三方离线基准报告（以 DeepInfer 官方示例为例）时，带着同一把尺子先问三件事：**草稿候选有没有真的被接受？时间线是不是连续的？哪些线上开销被剔除了？**

第一，离线报告常测 **Decode 步速（每秒跑多少轮）**。在投机解码（一轮同时验证多个草稿候选词）下，若按“全部候选 100% 接受”换算吞吐，数字会远高于真实交付。例如单卡每轮跑 2 条请求、每秒 100 轮、每条带 3 个草稿候选：按全接受算每条每轮产出 `1 + 3 = 4` 个词，合 **`800 token/秒`**；若真实平均每条只接受交付 `2` 个词，实际有效输出只有 **`400 token/秒`**（草稿验证机理见 [DSpark](dspark.md)）：

$$\text{TPS}_{\text{全接受}} = 100 \times 2 \times (1 + 3) = 800\text{ token/秒}, \qquad \text{TPS}_{\text{实交付}} = 100 \times 2 \times 2 = 400\text{ token/秒}$$

第二，示例导出的设备轨迹（**trace**）往往是把 Prefill 采样段与 Decode 采样段分别抓取后再首尾拼接，中间的预热和交接空档被剪掉了——绝不能对着拼接图量在线 `TTFT` 或宣称“零交接等待”。第三，部分微基准为了看纯计算上限，会主动剔除周期性专家负载统计汇集耗时；这些离线数字适合评估算子极限，不能直接替代包含排队、失败与长尾的在线客户端压测。

## 多执行组与多候选解码时，还要补记哪些计数

上述 `TTFT / ITL / TPOT / Goodput` 体系适用于有流式输出事件的文本生成接口（嵌入、池化或非流式接口须按各自完整响应事件单列）。一旦进入**多数据并行组（DP）**或**投机解码（如 MTP 多词元预测）**部署，除了全站总吞吐，务必补记两项明细：

- **分 DP 组明细**：分别记录每个 DP 组的等待队列深度与本步有效 token 数，防止某一组严重偏斜却被全站均值掩盖。
- **四层交付明细**：把**设备执行步数、本步送验候选数、引擎实际接受的输出 token 数、客户端收到的有效 SSE 片段数**严格拆开命名（双机 16 卡多候选计数的完整算例见 [多请求并发调度](concurrent-requests.md#第-2-站-调度一步-8192-个-token-怎样分给-13-条请求)）。

## 压测口径与验收高频误判核对

| 常见误判 / 压测陷阱 | 真实根因与边界条件 | 正确测量与验收动作 |
| --- | --- | --- |
| **把网关 `TTFB` 或引擎内部 `TTFT` 直接当成用户屏幕首字** | `TTFB` 仅代表收到 HTTP 响应首字节；引擎 `TTFT` 取首词所在批次到达前端的时刻，不含反分词、网络往返与渲染（`TTFC`），更不等同思考模型正文 `TTFA` | 报告明确标注口径层（`TTFB` / 引擎 `TTFT` / 压测 `TTFT` / `TTFC` / `TTFA`），横向对比跨版本时锁死同一版压测客户端 |
| **用闭环固定并发测线上长尾 P99，结果上线就崩** | 触发 **Coordinated Omission（协调遗漏）**：服务一慢，压测端就自动停发，把本该堆积的排队全藏掉了（叠加 `--max-concurrency` 同样可能限速迟发） | 在线容量验收改用开环固定到达率（`--request-rate`），并同时记录计划发送与实际发送时刻 |
| **只统计成功请求、丢掉超时与未完成请求** | 剔除慢请求和失败请求会让延迟曲线虚假变好看，同时掩盖可靠性跌破 99% 门禁 | 报告必须以“发出的全部请求”为分母，并列展示成功率、失败数、窗口未完成数与 Goodput |
| **拿重复提示词连跑两遍测优化收益** | 开启 Prefix Caching 后第二遍直接命中前缀缓存，把缓存收益误算成新配置的算力收益 | 锁死冷缓存或让 A/B 两组保持完全一致的缓存命中率，按 A/B/A/B 交错同接口复测 |
| **开着 `VLLM_LOGGING_LEVEL=DEBUG` 或 Profiler 录最终成绩** | 调试日志与剖析采集自带明显 CPU/图校验开销（`910B3` `v0.34.0` 实测拉高 `TP=8` 单并发 `TTFT` `+16.2%`、`c=16` 吞吐 `-10.3%`） | 正式压测与短窗定位剖析严格分跑，验收成绩必须在 `INFO` 干净态下测得 |
| **看到 JSON 中 `request_goodput` 为 `null`、控制台未打印 Goodput 或报无有效块异常** | 未传 `--goodput` 阈值时不输出控制台 Goodput 汇总并在 JSON 中记 `request_goodput: null`；未收到符合客户端契约的流式块会直接标记请求失败 | 显式传入 SLO 阈值；遇无有效块报错先保留 HTTP 状态码与原始流，并结合原始 SSE 帧或服务端日志核查 `finish_reason` |

## 对照源码

### 源码位置

两版都用 MRV2 执行模型。先选定客户端时钟或引擎时钟，再对照相应的事件。

- **压测客户端发压、计时与聚合统计**：`calculate_metrics` 负责成功样本筛选、普通 TPOT（要求输出 `>1`）与 Goodput 达标判定（未配 `goodput_config_dict` 时不输出控制台 Goodput 行、JSON 记 `request_goodput: null`，见 `serve.py#L1238-L1331`）[C1][C14]；`get_request` 实现开环 `request_rate` 与 `burstiness`（`1.0` 泊松 / Gamma 分布）到达排期[C2]；`async_request_openai_chat_completions` 用 `_choice_has_streamed_output(choices[0])` 推进流式计时（忽略尾部纯 `usage` 块），无有效块时抛出 `Never received a valid chunk to calculate TTFT.` 并记失败[C3]。
- **服务内部事件与指标定义**：`Scheduler` 在每次调度（含抢占恢复）时发出 `SCHEDULED` 单调事件（并分别发出 `QUEUED` 与 `PREEMPTED` 事件）[C6]；`IterationStats.update_from_events` 通过 `scheduled_ts == 0.0` 过滤仅保留首次调度时刻，并据此推导排队、Prefill、Decode、Inference 与请求级 `mean_time_per_output_token`（不足两词记 `0`）[C4]；前端收到整批输出时先记录墙上时钟 `iteration_timestamp`，再拆批交给 `OutputProcessor`[C13][C5]。服务端 TTFT 和 E2E 分别用首词批次和完成批次的时间减去 `arrival_time`[C4]；`loggers.py` 注册 Prometheus `time_to_first_token_seconds`、`inter_token_latency_seconds` 与 `request_num_preemptions` 直方图[C7]，自定义桶见 [C15]；昇腾设备侧剖析入口位于 `NPUWorker.profile`[C8]。
- **外部基准、实测与示意边界**：官方压测与指标文档见 CLI 基准指南[S9]与指标说明[S10]，DeepInfer 离线分段采样、全接受步速换算与排除负载统计窗口约定见固定快照[S11]，`Ascend 910B3`（`v0.34.0` / `CANN 9.3.0`）同机同接口 `TP=1→2→4→8` 实测与 `TP=8` `DEBUG` 受控对照（`c=1` `TTFT +16.2%`、`c=16` 吞吐 `-10.3%`）见实测基线[M12]。正文中 24 条请求 10 秒窗口、两请求 TPOT/ITL 权重对比、引擎 `0/20/100/120/180/200 ms` 事件轴与 `800/400` 步速例均为教学示意[A]，算式是在指定统计口径下的精确推导[D]，压测三段隔离与对比框架为本站工程方法[I]。

### 压测排查与口径核对要点

在目标环境下运行前，先用 `vllm bench serve --help` 核对当前版本的参数名；输出长度优先采用服务端可信 token 计数，若退回客户端重分词须在报告中注明。压测报出 `Never received a valid chunk to calculate TTFT.` 时，先留存 HTTP 状态码、错误体与原始 SSE 流；由于 `vllm bench serve` 的结果 JSON 不保存 `finish_reason`，即便返回 HTTP 200 且收到有效块，也须通过原始 SSE 流、服务端日志或保留 `finish_reason` 的评测套件确认正常结束，绝不能把异常截断的请求从分母中删除。
