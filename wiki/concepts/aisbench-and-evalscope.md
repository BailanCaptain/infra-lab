---
id: aisbench-and-evalscope
title: AISBench 与 EvalScope 实战：压测模式、指标口径对齐与精度基线评测
type: concept
origin: direct
legacyAnchors:
  常见误解: 压测与精度评测高频误判核对
  生产边界与防坑速查表: 压测与精度评测高频误判核对
summary: >-
  昇腾 vLLM Ascend 上用 AISBench、EvalScope 与 vllm bench serve 做性能压测与精度验收的实战指南：讲清三套工具分工、闭环与开环发压差异、双端 TTFT/TPOT/ITL 对齐、四类污染隔离与四类精度掉点排查。
aliases:
  - AISBench
  - EvalScope
  - ais_bench
  - evalscope eval
  - evalscope perf
  - evalscope[perf]
  - 并发模式与到达率模式
  - TTFT TPOT ITL 口径对齐
  - TTFB TTFT TTFC TTFA 对齐
  - 数据集精度基线
  - Coordinated Omission
  - 协调遗漏
chapters:
  - '08'
order: 4
sources:
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/evaluation/using_ais_bench.md#L1-L332'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/evaluation/using_evalscope.md#L1-L175'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/performance_and_debug/performance_benchmark.md#L70-L285'
  - 'vllm@ced6857a:vllm/benchmarks/serve.py#L403-L466'
  - 'vllm@ced6857a:vllm/benchmarks/serve.py#L568-L640'
  - 'vllm@ced6857a:vllm/benchmarks/serve.py#L1642-L1755'
  - 'vllm@ced6857a:vllm/benchmarks/lib/endpoint_request_func.py#L360-L435'
  - 'vllm@ced6857a:vllm/v1/metrics/stats.py#L438-L475'
  - 'vllm@ced6857a:vllm/v1/metrics/stats.py#L540-L580'
  - 'vllm@ced6857a:vllm/v1/metrics/loggers.py#L811-L839'
  - 'vllm@ced6857a:vllm/v1/metrics/loggers.py#L1133-L1175'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L950'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: request-journey
    kind: builds-on
    note: 严格对齐在线请求旅程中的 TTFB、推理引擎 TTFT、压测客户端 TTFT、TTFC/TTFVT 与 TTFA 五层首响边界
  - to: inference-benchmarking
    kind: builds-on
    note: 承接吞吐、尾延迟、Goodput 与协调遗漏的一般测量原则，落地到昇腾常用工具实操
  - to: inference-capacity-and-reliability
    kind: builds-on
    note: 结合 Prometheus /metrics 指标与运行点曲线，把工具压测结果换算成线上并发容量
  - to: prefix-caching
    kind: builds-on
    note: 压测重复提示词时自动前缀缓存会虚高吞吐，理解块级前缀复用机制可避免测试污染
  - to: core-cli-params
    kind: builds-on
    note: 评测长思维链数据集时需联动调大 --max-model-len 与批预算，避免答案被截断
contradicts: []
updated: '2026-12-12'
---

在昇腾 NPU 上把 `vllm serve` 拉起来、跑通第一条 `curl` 对话，只算过了“能跑”的门槛。真正切线上流量前，团队必须给出两份可复现的验收证据：这套部署能扛住多大流量与尾延迟？换成量化权重或升级版本后，模型答题有没有变笨？

[推理测量](inference-benchmarking.md)和[容量与恢复](inference-capacity-and-reliability.md)已经讲清测量公式与容量换算，这里聚焦昇腾生态最常用的三套工具——**AISBench**、**EvalScope** 与 **`vllm bench serve`**。实战里最常卡住团队的，往往不是工具装不上，而是测同一台机器却跑出两份打架的报告：客户端报的首字延迟比监控高出一截，压测期 **P99**（99% 请求不超过的尾部时延）漂亮但上线即排长队，或者同一份权重换个脚本跑 **`GSM8K`**（小学数学应用题推理评测集）分数直接腰斩。这些分歧绝大多数来自发压节奏、量尺起止点、缓存污染与评测配置，而不是引擎本身。

## 三套工具怎么分工：AISBench、EvalScope 与 `vllm bench serve`

三套工具都像真实业务网关一样，通过标准 OpenAI 兼容 HTTP 接口（`/v1/completions` 或 `/v1/chat/completions`）向正在运行的 `vllm serve` 发请求，再据此计算速度或批改得分。它们并非互斥替代，而是按验收阶段分工：

| 工具 | 核心定位 | 典型命令入口 | 最适合什么时候用 |
|---|---|---|---|
| **AISBench** | 昇腾官方主推的精度 + 性能一体化套件 | `ais_bench --models vllm_api_general_chat --datasets ... --mode all` | 正式验收与发版回归：内置七大评测集配置（`C-Eval`、`MMLU`、`GPQA`、`MATH-500`、`LiveCodeBench`、`AIME 2024`、`GSM8K`），原生配思维链剥离后处理器（`extract_non_reasoning_content`）、逐题落盘（`--dump-eval-details`）、性能模式（`--summarizer default_perf --mode perf`）与多模态 `TextVQA` 压测 |
| **EvalScope** | 轻量上手的精度评测（`eval`）与流式压测（`perf`） | `evalscope eval --eval-type server ...` / `evalscope perf --parallel ... --stream` | 开发期快速摸底与冒烟：`pip install evalscope[perf]` 即装即用，一行命令跑完 `--datasets gsm8k --limit 10` 连通校验，或 `--dataset openqa --parallel 5 --number 20` 试跑流式压测 |
| **`vllm bench serve`** | vLLM 上游内置的服务压测脚本 | `vllm bench serve --backend openai-chat --request-rate ...` | 线上容量拐点与 **SLO**（服务等级目标）达标测试：与引擎同仓演进，精细控制开环到达率（`--request-rate` + `--burstiness`）、热身请求数（`--num-warmups`）、合成/多模态/前缀重复/Embedding 负载，以及原生 **Goodput**（单位时间内既成功完成又全部满足延迟红线的请求数）统计 |

选型可以记成一句口诀：**开发调参随手冒烟用 `EvalScope`，测线上到达率与达标吞吐用 `vllm bench serve`，做昇腾全量精度基线与正式验收用 `AISBench`**。

## 闭环并发 vs 开环到达率：为什么测完吞吐还要测到达率？

压测工具向服务端发请求，背后其实是两种完全不同的发包节奏。打个比方：一家拉面馆门口如果站着迎宾员，规定店内最多同时坐 `16` 桌，吃空一桌才放下一桌进门，那么后厨卡顿多久，店里看起来都不会爆满；但到了真实午高峰，外面每分钟照常涌进来固定客流，偶尔还整车来旅游团，后厨慢半拍就会立刻排起长龙。

推理压测的两种模式正是如此：

1. **闭环固定并发（Closed-loop）**：对应 AISBench 配置 `batch_size` 且 `request_rate = 0`、EvalScope 的 `--parallel N`、以及 `vllm bench serve --max-concurrency N`。客户端把同时在途的请求数固定在 `N` 条，完成一条才补发下一条。它适合**摸清机器吃饱时的最大输出吞吐拐点**，例如把并发从 `1 → 4 → 16 → 64 → 128` 逐档拉高，观察总输出速率在哪一档见顶。但它存在 **Coordinated Omission（协调遗漏）** 盲区：一旦某批长提示词预填充或显存块抢占拖慢了服务，客户端会顺势等旧请求返回再发新请求，无意中替服务端削掉波峰，测出的 P99 延迟会比真实上线好看得多。
2. **开环到达率（Open-loop）**：对应 `vllm bench serve --request-rate R --burstiness B`，或在 AISBench 中配置非零 `request_rate`。无论服务端快慢，客户端都按预定时间表以平均每秒 `R` 条的速率发单。突发度参数 `burstiness` 控制请求间隔分布：`1.0` 为指数间隔的标准泊松随机到达（限定总条数时在有限窗口内重缩放）；`0 < burstiness < 1` 模拟扎堆涌入的流量尖刺；`burstiness > 1` 趋近均匀等间隔。开环模式专门用来**划出线上安全承载上限**：在给定 SLO 下，机器能稳稳接住多少 **QPS**（每秒请求到达率）与 **Goodput**（完整口径见[推理测量](inference-benchmarking.md#吞吐提高了多少要先说清数了什么)）。

注意一个容易被忽略的组合边界：如果在 `vllm bench serve` 里同时指定 `--request-rate` 与 `--max-concurrency`，当服务端处理跟不上到达速率时，并发信号量会强行压低实际发包速率，把原本想跑的开环压测悄悄变回闭环。做开环容量摸底时，应撤掉 `--max-concurrency` 或将其设得远高于预期在途峰值。

## 双端口径对齐：压测客户端与服务端 `/metrics` 为什么对不上？

拿同一轮压测报告核对时，如果客户端和监控数值差了一截，十有八九不是脚本算错，而是**两套尺子的起点与终点本来就不重合**。

沿用[敲下回车之后](request-journey.md#第一程敲下回车到首字上屏ttfb--ttft--ttfc--ttfa-各量哪一段)与[推理测量](inference-benchmarking.md#先把一个请求的几种等待分开)钉死的五层首响边界，从发出请求到用户读到正式回答，时间是一层套一层叠加的：

| 首响指标层 | 起点 → 终点 | 真实覆盖的环节与混用边界 |
|---|---|---|
| **`TTFB`**（首字节时延） | 客户端发出 HTTP 请求 → 收到 HTTP 响应首字节 | 响应头可能早于模型输出。客户端记录的首个 SSE 事件也可能只有角色信息 |
| **推理引擎 `TTFT`**（`vllm:time_to_first_token_seconds`） | `API Server` 收到请求 → 前端收到含首词的批次时取时，随后拆批记账 | 推理引擎标准 **TTFT**（首词元时延）：覆盖模板分词、首次排队与 NPU 预填充出首词；**早于增量反分词、SSE 打包与网络回传**，不含外部网关往返 |
| **压测客户端 `TTFT`**（`vllm bench serve` / `AISBench` / `EvalScope`） | 压测端发出请求 → 收到首个有效流式 SSE 片段 | 在引擎 `TTFT` 之上叠加内网/反代传输、增量反分词与首包回传；在 `v0.30.0` 上游 Chat 压测端，收到首个非空 `choices` 片段即停表（即使 `delta` 只含角色而 `content` 为空），新版本已收紧过滤空增量首包（见文末版本切片） |
| **`TTFC` / `TTFVT`**（首可见字符时延） | 用户敲回车 → 屏幕渲染出第 1 个非空可见字符 | 在压测客户端 `TTFT` 之外，还要跳过仅写角色的空首包、凑齐多字节 UTF-8 汉字，并叠加公网/业务网关与前端渲染耗时 |
| **`TTFA`**（首答案时延） | 用户敲回车 → 屏幕出现第 1 个正式回答正文词 | 针对 `Qwen3`、`DeepSeek` 等思考模型：即便 `TTFT` 与 `TTFC` 很快进入 `<think>...</think>` 思考段，用户看到最终答案仍要等到 `TTFA` |

看清五层首响后，再把压测客户端与服务端 Prometheus `/metrics`（指标字典见[容量与恢复](inference-capacity-and-reliability.md)）的 **TTFT**、**TPOT**（首字后每个输出词平均耗时）与 **ITL**（相邻两次输出的间隔）铺到同一条时间轴上，偏差出在哪一段一目了然：

```wiki-diagram
file: aisbench-specimen-metrics
```

日常核对直接对照下表逐行核查差异来源：

| 指标 | 压测客户端口径（以 `vllm bench serve` 为例） | 服务端 Prometheus `/metrics` 口径 | 常见偏差来源 |
|---|---|---|---|
| **TTFT**（首词元时延） | 收到首个有效流式片段时刻减 HTTP 发包时刻（`v0.30.0` OpenAI Chat 压测端在首个非空 `choices` 片段停表） | `vllm:time_to_first_token_seconds`：API 前端记 `iteration_timestamp - arrival_time`，覆盖入队、预填充与回传前端，**早于反分词和发包** | 客户端多出序列化、TCP/TLS 建连、反代转发、反分词与首包回传；在 `evalscope perf` 中若漏加 `--stream` 跑成非流式，客户端会把整段 **E2E**（端到端总耗时）记成 TTFT |
| **TPOT**（单输出词均耗） | 输出词数 $N_{\text{out}} > 1$ 时按 $\frac{\text{E2E} - \text{TTFT}}{N_{\text{out}} - 1}$ 计算 | `vllm:request_time_per_output_token_seconds`：请求完成后记 $\frac{\text{decode\_time}}{N_{\text{gen}} - 1} = \frac{\text{last\_token\_ts} - \text{first\_token\_ts}}{N_{\text{gen}} - 1}$（$N_{\text{gen}} \le 1$ 记 `0`，止于末次出词，不含 SSE 回传） | 流式单包合并多词，或服务端未返回 `usage` 迫使客户端用本地分词器重算 $N_{\text{out}}$ 时，分母可能与引擎真实 `num_generation_tokens` 差出 1 到数个词 |
| **ITL**（相邻输出间隔） | 相邻两个有效 SSE 片段到达客户端的时间差列表 | `vllm:inter_token_latency_seconds`：首输出后每次引擎向前端交付输出事件的间隔（投机解码或多步合并时单次事件可能含 $>1$ 个 token） | 网络抖动或反向代理未关闭缓冲（如 Nginx 未关 `proxy_buffering`）会把多个 token 攒成一包发出，制造“先长停顿再 `0 ms` 连发”的假毛刺 |

即便公式完全对齐，**环境没隔离干净，同一套配置仍会跑出两份截然不同的成绩**。压测前必须守住四条防污染红线：

1. **热态稳态先预热并丢弃首轮**：哪怕服务启动时已完成图捕获和基础预热（见[NPUWorker 启动](npu-worker-lifecycle.md)），首批真实请求仍会触发 **ATB**（Ascend Transformer Boost，昇腾加速库）矩阵乘缓存写入、首轮动态形状分支与 TCP 长连接建连（机理见[昇腾运行时与调优](ascend-runtime-and-tuning.md)）。`vllm bench serve` 默认 `--num-warmups 0`，正式采样前应显式配 `--num-warmups` 或先打一轮热身流量并丢弃。
2. **区分“复用磁盘编译缓存”与“纯冷态启动”**：宿主机磁盘或挂载目录里若残留上次运行的图编译缓存，测到的是“热盘重启”耗时；评估纯冷启动必须清空缓存目录单独起测并注明。
3. **剔除前缀缓存与多模态视觉缓存的免费加速**：只要开启自动前缀缓存（[Prefix Caching](prefix-caching.md)）或多模态编码缓存（[多模态特征缓存](multimodal-encoder-cache.md)），报告就须标明冷缓存还是命中态。测稳态算力时不能拿同一条提示词反复打压：文本路径可拼随机前缀绕开前缀缓存；**多模态路径只改文本前缀无效**，因为视觉编码缓存按媒体内容哈希索引，必须更换不同图片或视频样本。
4. **锁死日志级别与跨接口对比口径**：正式压测禁止长期挂着 `VLLM_LOGGING_LEVEL=DEBUG`。在 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md) 的 `TP=8 c=1` 单样本对照中，开启 `DEBUG` 触发每步显存查询与图输入校验，使 `TTFT` 从 `139.07 ms` 升至 `193.98 ms`（`+39.48%`）。同样地，跨拓扑对比须统一接口、输入长度和统计口径——该基线明确拆开了单卡 `/v1/chat/completions`（输入 `24 ~ 40` 词，中位数）与八卡 `/v1/completions`（均值 `262` 词，均值），二者可对照稳态 `TPOT`，但受输入长度直接支配的 `TTFT` 不可混作单变量 A/B。

## 精度基线评测与四类高频掉点陷阱

换成 **W8A8**（权重与激活均量化为 8 比特）权重或升级版本后，拿 AISBench 或 EvalScope 跑完精度集却发现分数掉了一截，先别急着把锅扣给昇腾算子，也不要凭直觉断言“肯定不是算子问题”。缺少跨模型、跨数据集的统一归因比例样本时，最稳妥的排障顺序是：**先把下面四类常见且易叠加的评测配置陷阱逐一排干**，确认评测链路清白后再下沉到算子层对齐：

```wiki-diagram
file: aisbench-fig-accuracy-pitfalls
```

1. **输出长度设短了，长思维链还没写到答案就被截断**：官方 AISBench 指南建议服务端 `--max-model-len` 大于 `35000`（`v0.34.0+` 文档收紧为大于等于 `35000`），且客户端 `max_out_len`（常规取 `32768`）加上输入词数必须小于服务端 `--max-model-len`。跑 `MATH-500`、`AIME 2024`、`GPQA` 这类长 **CoT**（思维链）题集时，如果顺手把 `max_out_len` 留在 `1024` 或 `2048`，模型还在草稿阶段就会撞顶停产；打开 `--dump-eval-details` 落盘明细看到大片 `finish_reason == "length"`，提取器自然抓不到最终答案。
2. **漏配思维链剥离后处理器，判分正则误抓中间试错数**：`Qwen3` 思考模式或 `DeepSeek` 推理模型会先把推导过程写在 `<think>...</think>` 里，最后才输出正式结论。AISBench 的 `VLLMCustomAPIChat` 模板默认配置 `pred_postprocessor=dict(type=extract_non_reasoning_content)` 用于剥离思考段；若自写配置漏掉这一项，判分正则很容易从思考段里抓出中间算错的数字判零分。
3. **小样本集没锁采样参数，随机起伏伪装成“版本掉点”**：对比两次基线时若保留高温随机采样且 `seed=None`，小样本数据集本身就会剧烈抖动。例如 `AIME 2024` 总共只有 `30` 道题，多对或少对 `1` 题就会带来约 `3.33` 个百分点的涨跌。做量化、调参或升级回归时，务必先锁 `temperature=0`（贪婪解码）或固定多组随机种子取均值；只有在对齐公开榜单分数时，才切回模型推荐采样参数（如 `temperature=0.6, top_p=0.95`）。
4. **镜像环境变量各管各的路，混用照样卡在数据集拉取**：`VLLM_USE_MODELSCOPE=True` 只控制 vLLM 加载模型权重与分词器，**不会**把 HuggingFace 数据集下载切到 ModelScope；通过 `huggingface_hub` 或 `datasets` 拉数据集须配 `HF_ENDPOINT`；而脚本里直接写死的 `wget` 或 `git clone` 链接更不受 `HF_ENDPOINT` 改写，必须手动替换源地址。此外，按指南拉取多模态 `TextVQA` 数据集后，若服务端报 HTTP 400（提示 `image_url` 不是合法字典而拿到相对路径 `data/textvqa/train_images/...`），需把 `textvqa_val.json` 中的相对图片路径替换为容器内实际绝对路径。

四类配置陷阱全排清后如果依然显著掉点，先用[配置体检器](#/tools?tab=doctor)核对启动参数有无版本冲突，再挑出单条稳定复现的错题送入 [msprobe 逐层精度对齐](msprobe-accuracy-debug.md) 定位首处分歧算子；若伴随多卡异常报错，可直接进[排障工作台](#/tools?tab=troubleshoot)定位首错卡。

## 昇腾实战配方：开箱即用的评测与压测命令

下面四组配方覆盖日常上线验收的主干动作，均基于单机 `8000` 端口的在线服务，可直接按需复制调整模型名与路径。

### 1. 启动被测服务（预留长 CoT 上下文与干净日志）

```bash
export VLLM_USE_MODELSCOPE=True
vllm serve /path/to/Qwen3-8B \
    --served-model-name qwen3-8b \
    --host 0.0.0.0 --port 8000 \
    --max-model-len 40960 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'
```

- **为什么这样配**：`--max-model-len 40960` 留足 `> 35000` 余量，装得下 `max_out_len=32768` 加输入提示词；`--gpu-memory-utilization 0.85` 避开 `v0.30.0` 默认 `0.92` 在录图期触发显存耗尽的风险（按 `910B3` 单卡 `32K` 实测参考，同水位下可用 KV 池为 `264,192` tokens，改配 `40960` 时以实机启动日志为准）；`FULL_DECODE_ONLY` 保持与 `npugraph_ex` 兼容；不开启 `VLLM_LOGGING_LEVEL=DEBUG`，避免每步显存查询拖慢 `TTFT`。

### 2. AISBench 正式精度验收与性能汇总

先在 `ais_bench/benchmark/configs/models/vllm_api/vllm_api_general_chat.py` 中确认核心字段：
- `attr="service"`、`type=VLLMCustomAPIChat`，`path` 与 `model` 对齐被测权重和服务注册名；
- `max_out_len = 32768`，配合合理的 `batch_size`（做固定并发吞吐时 `request_rate = 0`，做开环压测时设非零 `request_rate`）；
- `pred_postprocessor = dict(type=extract_non_reasoning_content)`，工程回归时将 `generation_kwargs` 中的 `temperature` 锁为 `0`。

再按需执行全量精度或性能模式：

```bash
# 全量精度验收：落盘逐题详情便于核查 finish_reason 与正则提取
ais_bench --models vllm_api_general_chat \
    --datasets gsm8k_gen_0_shot_cot_chat_prompt.py \
    --mode all --dump-eval-details --merge-ds

# 文本性能模式（七大集通用入口；GSM8K 性能模板后缀为 _str_perf.py）
ais_bench --models vllm_api_general_chat \
    --datasets gsm8k_gen_0_shot_cot_str_perf.py \
    --summarizer default_perf --mode perf

# 多模态性能模式（TextVQA，使用流式模型模板并确认图片路径已改绝对路径）
ais_bench --models vllm_api_stream_chat \
    --datasets textvqa_gen_base64 \
    --summarizer default_perf --mode perf
```

### 3. EvalScope 开发期快速冒烟与流式压测

```bash
# 1–2 分钟连通性精度冒烟（仅作链路验证，不替代全量签发）
evalscope eval \
    --model qwen3-8b \
    --api-url http://localhost:8000/v1 \
    --api-key EMPTY \
    --eval-type server \
    --datasets gsm8k \
    --limit 10

# 固定并发流式压测（必须显式带 --stream 才能测出真实 TTFT）
evalscope perf \
    --url "http://localhost:8000/v1/chat/completions" \
    --parallel 16 \
    --number 200 \
    --model qwen3-8b \
    --api openai \
    --dataset openqa \
    --stream
```

### 4. `vllm bench serve` 开环到达率压测与 Prometheus 双端核对

```bash
# 开环泊松到达率压测：显式预热 10 条，不加 --max-concurrency 避免退化为闭环
vllm bench serve \
    --backend openai-chat \
    --base-url http://127.0.0.1:8000 \
    --endpoint /v1/chat/completions \
    --model qwen3-8b \
    --dataset-name random \
    --random-input-len 512 \
    --random-output-len 256 \
    --num-warmups 10 \
    --num-prompts 200 \
    --request-rate 4 \
    --burstiness 1.0 \
    --goodput ttft:2000 tpot:50

# 同步抓取服务端 Prometheus 三大时延直方图做双端核对
curl -s http://127.0.0.1:8000/metrics | grep -E "time_to_first_token|inter_token_latency|time_per_output_token"
```

- **为什么这样配**：`openai-chat` 后端在源码中默认开启流式与 `include_usage: true`，无需额外传 `--stream`；`--num-warmups 10` 用来消化首轮 ATB 缓存与建连抖动；通过 `--goodput` 直接读出满足 SLO 红线的有效吞吐，并与 `/metrics` 对照剥离网络与反代开销。

## 压测与精度评测高频误判核对

| 高频误判 / 线上踩坑现象 | 真实根因与边界条件 | 正确验收与排障动作 |
|---|---|---|
| **“用 `evalscope perf --parallel 16` 测出 P99 TTFT 只有 400 ms，线上每秒来 16 个请求肯定稳”** | `--parallel 16` 是固定并发闭环压测（并非 `16 req/s` 到达率），服务一慢客户端就停发，触发协调遗漏掩盖排队放大 | 上线容量评审必须补跑开环到达率压测（如 `vllm bench serve --request-rate` + `--burstiness`，不混用过小的 `--max-concurrency`）并核对 Goodput 拐点 |
| **“压测客户端 TTFT 比 `/metrics` 高 30 ms，是不是 vLLM 漏记了排队时间？”** | 服务端 `vllm:time_to_first_token_seconds` 从 API 前端收到请求计到首输出批记录，已覆盖排队、预填充与回传前端；多出的 30 ms 是内网/反代、反分词与首包回传 | 按 `TTFB` → 引擎 `TTFT` → 压测 `TTFT` → `TTFC`/`TTFVT` → `TTFA` 分层对齐，先查网络与反代再查引擎 |
| **“`evalscope perf` 漏加 `--stream`，怎么 TTFT 跟总耗时一模一样？”** | 非流式请求下服务端必须等整条回答全部生成完毕才一次返回 JSON，客户端无从区分首词与末词 | 压测在线对话服务在 `evalscope perf` 务必显式传 `--stream`，并确认反向代理关闭 `proxy_buffering` 避免攒包制造假 ITL 毛刺 |
| **“开着 `VLLM_LOGGING_LEVEL=DEBUG` 跑压测，为什么首字时延莫名慢了一截？”** | `DEBUG` 级别会在每步执行显存查询与图输入指针校验；910B3 `TP=8 c=1` 实测单样本 `TTFT` 劣化 `+39.48%` | 正式压测一律切回默认 `INFO` 日志级别，切勿在开启 `DEBUG` 或全量 Profiler 时采出基准报告 |
| **“多模态压测给提示词加了随机文本前缀，吞吐还是高得反常”** | 多模态视觉编码缓存按媒体内容哈希索引，仅改文本前缀无法绕过已命中的图像/视频编码结果 | 测多模态稳态算力时须更换不同图片或视频样本，并与文本前缀缓存冷暖状态分别记录 |
| **“`evalscope eval --datasets gsm8k --limit 10` 跑出 0.8，可以直接签发量化上线”** | `--limit 10` 只是 1–2 分钟的连通性冒烟测试，样本量极小不具备统计代表性 | 正式验收须跑全量 `GSM8K` / `C-Eval` / `MMLU` / `MATH-500` 等对应业务集；排除四类配置陷阱后仍掉点，再进 [msprobe 逐层精度对齐](msprobe-accuracy-debug.md) |
| **“换了思考模型跑 `MATH-500` 或 `AIME 2024` 分数腰斩”** | 常见于 `max_out_len` 过短截断思维链（`finish_reason == "length"`），或未启用 `extract_non_reasoning_content` 导致正则误抓 `<think>` 中间数 | 将 `--max-model-len` 设至 `> 35000`、`max_out_len` 设至 `32768`，启用思维链剥离后处理器，并锁 `temperature=0` 做回归对照 |
| **“AISBench 跑多模态 `TextVQA` 报 HTTP 400 `image_url Input should be a valid dictionary`”** | 按默认步骤下载的 `textvqa_val.json` 中保留了相对路径 `data/textvqa/train_images/...`，服务端校验不通过 | 用 `sed` 将 `textvqa_val.json` 中的相对图片前缀批量替换为容器内实际绝对路径后重跑 |

## 对照源码

### 源码位置

本页正文以 `v0.30.0`（`vllm-ascend@c09d3e20` + `vllm@ced6857a`）为默认主基线，`v0.30.0 / v0.32.0rc / v0.34.0 / main` 四版本演进差异见上方版本切片：

- **AISBench、EvalScope 与昇腾官方评测规范**：`using_ais_bench.md` 规定了服务端 `--max-model-len > 35000` 建议、`VLLMCustomAPIChat` 配置模板（含 `request_rate`、`batch_size`、`max_out_len` 与 `extract_non_reasoning_content` 思维链后处理）、七大标准数据集（`C-Eval`、`MMLU`、`GPQA`、`MATH-500`、`LiveCodeBench`、`AIME 2024`、`GSM8K`）精度命令、`--summarizer default_perf --mode perf` 性能入口、多模态 `textvqa_gen_base64` 及相对路径 HTTP 400 排查[S1]；`using_evalscope.md` 给出 `evalscope eval --eval-type server` 与 `evalscope perf --parallel --stream` 标准用法[S2]；`performance_benchmark.md` 明确区分 `VLLM_USE_MODELSCOPE=True` 与 `HF_ENDPOINT` 的作用域，说明 `wget`/`git clone` 静态链接不受改写，并给出在线、离线、多模态与 Embedding 四类基线示例[S3]。
- **客户端发压与时延聚合公式**：`vllm/benchmarks/serve.py` 按 `request_rate` 与 `burstiness`（`1.0` 为泊松，`<1` 更突发，`>1` 更均匀）生成开环到达间隔[C4]；`calculate_metrics()` 对 `output_len > 1` 按 `(latency - ttft) / (output_len - 1)` 推导 TPOT，并在缺少 `output_tokens` 时退回本地分词器回算（注释提示可能轻微虚增）[C5]；CLI 解析段明确说明 `--max-concurrency` 与 `--request-rate` 联用时在服务端跟不上时会压低实际发包率，且 `--num-warmups` 默认 `0`[C6]；`endpoint_request_func.py` 在 `v0.30.0` 的 OpenAI Chat 流式分支默认发送 `"stream": True` 与 `include_usage: True`，以首个非空 `choices` 分片停表记录客户端 TTFT 并忽略尾部纯 `usage` 分片[C7]。
- **服务端 Prometheus `/metrics` 拆段记账**：`stats.py` 记录迭代级 `time_to_first_tokens_iter`[C8]，并将完成请求拆分为 `queued_time`、`prefill_time`、`decode_time`，以 `decode_time / (num_generation_tokens - 1)` 计算 `mean_time_per_output_token`（不足两词记 `0`）[C9]；`loggers.py` 注册并写入 `vllm:time_to_first_token_seconds`、`vllm:inter_token_latency_seconds` 与 `vllm:request_time_per_output_token_seconds` 三个核心时延直方图[C10][C11]。
- **真机实测与数值边界**：`VLLM_LOGGING_LEVEL=DEBUG` 在 910B3 `TP=8 c=1` 下带来 `TTFT` `+39.48%` 开销，以及单卡 `/v1/chat/completions` 与八卡 `/v1/completions` 的输入长度/口径不可混比边界，来自 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)[M12]；`AIME 2024` 共 `30` 题故单题权重 `1/30 ≈ 3.33` 个百分点为精确算术推导[D]；具体集群的 QPS 拐点、延迟数值与精度分数取决于硬件卡型、权重版本与输入分布，须以目标集群实测为准[I]。
