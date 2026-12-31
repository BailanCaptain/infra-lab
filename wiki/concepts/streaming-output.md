---
id: streaming-output
title: 流式输出：token 编号怎样变成一段段推给客户端的文字
type: concept
origin: direct
legacyAnchors:
  落到-glm-双机r1-的编号怎样变成片段: 隐藏思考少思考和不思考是同一个开关吗
  复杂异构实战对照glm-双机思考标签与-mtp-多词流式: 隐藏思考少思考和不思考是同一个开关吗
  双-dp-组回传mtp-多词与思考标签怎样流式输出: 隐藏思考少思考和不思考是同一个开关吗
  一个前端进程接两个-dp-组的结果: 隐藏思考少思考和不思考是同一个开关吗
  r1-前三圈每个片段由几个-token-还原: 隐藏思考少思考和不思考是同一个开关吗
  glm-的分词器和思考标记: 隐藏思考少思考和不思考是同一个开关吗
  收尾长度到限再归还块号: 边界与例外
  会报什么错: 怎么开与会报什么错
  常见误解: 流式保活与参数校验核对
  生产边界与防坑速查表: 流式保活与参数校验核对
summary: >-
  流式输出让客户端边生成边看到文字：引擎每步交回新 token 编号，前端 OutputProcessor 先停表记录（服务端 TTFT），再经增量反分词补齐 UTF-8
  字节、按停止串扣字并由单槽收集器拼成 SSE 帧推出；理清 TTFB/TTFT/TTFC/TTFA 与 ITL/TPOT 指标边界及思考过滤副作用。
aliases:
  - 流式输出
  - 流式返回
  - 流式响应
  - streaming
  - streaming output
  - stream
  - SSE
  - sse_keep_alive_interval
  - sse-keep-alive-interval
  - SSE 注释保活
  - server-sent events
  - 服务器推送事件
  - 增量反分词
  - incremental detokenization
  - detokenizer
  - IncrementalDetokenizer
  - OutputProcessor
  - RequestOutputCollector
  - 文本增量
  - delta
  - stream_interval
  - stream_options
  - include_usage
  - detokenize
  - include_stop_str_in_output
  - SamplingParams.n
  - 请求 n
  - 多候选回答
  - output_kind
  - RequestOutputKind
  - skip_special_tokens
  - spaces_between_special_tokens
  - continuous_usage_stats
  - stream_options.include_usage
  - stream_options.continuous_usage_stats
  - '--stream-interval'
  - '[DONE]'
chapters:
  - '02'
order: 70
sources:
  - 'https://github.com/deepseek-ai/deepseek-recipe/blob/935817c66f5d6e64838f419692545f06787e485f/docs/tokenizer.md'
  - 'https://github.com/deepseek-ai/deepseek-recipe/blob/935817c66f5d6e64838f419692545f06787e485f/docs/streaming.md'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L2502-L2905'
  - 'vllm@62d4bc3c:vllm/v1/engine/async_llm.py#L740-L919'
  - 'vllm@62d4bc3c:vllm/v1/engine/output_processor.py#L54-L104'
  - 'vllm@62d4bc3c:vllm/v1/engine/output_processor.py#L286-L404'
  - 'vllm@62d4bc3c:vllm/v1/engine/output_processor.py#L731-L872'
  - 'vllm@62d4bc3c:vllm/v1/engine/detokenizer.py#L32-L258'
  - 'vllm@62d4bc3c:vllm/v1/engine/detokenizer.py#L325-L377'
  - 'vllm@62d4bc3c:vllm/tokenizers/detokenizer_utils.py#L17-L60'
  - 'vllm@62d4bc3c:vllm/config/scheduler.py#L251-L255'
  - 'vllm@62d4bc3c:vllm/envs.py#L1209-L1211'
  - 'vllm@62d4bc3c:vllm/sampling_params.py#L49-L62'
  - 'vllm@62d4bc3c:vllm/sampling_params.py#L285-L395'
  - 'vllm@62d4bc3c:vllm/sampling_params.py#L694-L777'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/chat_completion/api_router.py#L23-L86'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/chat_completion/protocol.py#L237-L261'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/chat_completion/protocol.py#L553-L562'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/chat_completion/serving.py#L245-L266'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/chat_completion/serving.py#L473-L572'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/chat_completion/serving.py#L729-L823'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/chat_completion/serving.py#L473-L522'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/completion/api_router.py#L72-L77'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/completion/protocol.py#L287-L428'
  - 'vllm@62d4bc3c:vllm/entrypoints/serve/utils/sse_keep_alive.py#L1-L65'
  - 'vllm@62d4bc3c:vllm/entrypoints/serve/utils/api_utils.py#L273-L286'
  - 'vllm@62d4bc3c:vllm/v1/engine/parallel_sampling.py#L13-L117'
  - 'vllm@62d4bc3c:vllm/v1/structured_output/__init__.py#L422-L491'
  - 'vllm@62d4bc3c:vllm/parser/abstract_parser.py#L1008-L1017'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/__init__.py#L18-L47'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/chat_completion/protocol.py#L626-L643'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: api-server-entry
    kind: builds-on
    note: 请求先经 API server 入口建好单槽输出队列与 SSE 200 状态码边界，再由本页的增量反分词与流式推送把结果逐段送回客户端
  - to: token
    kind: builds-on
    note: 字节级 BPE 和「推理」「犇」两个例子在那一页；本页讲增量反分词怎样一步步还原并推送
  - to: sampling
    kind: builds-on
    note: 结束 token、停止 token 和长度上限在引擎侧判断，见那一页；本页只讲前端的停止字符串
contradicts: []
updated: "2026-12-28"
---

## 流式输出是什么：模型一个个吐出编号，用户怎样一段段看到文字？

在线对话界面里文字一段段往外蹦，背后靠的就是流式输出（streaming output）：不必等整篇回答生成完毕再一次性交回，服务把每步新生成的 token 编号还原成文字，分批推给客户端。默认每步都会处理新编号，但不保证每步都能显示新字——这里必须分清两样东西：模型产出的是 **token 编号**（词表里的整数索引，见 [token](token.md)），客户端看到的是 **文本增量**（这一段比上一段多出的文字），两者之间隔着**增量反分词**与**判停**两道工序。

推送协议叫 **SSE**（Server-Sent Events，服务端单向长连接推送）。以聊天接口为例，内层生成器先产出角色、文字或结束原因等原始增量。外层保持连接打开，把每个片段写成一行 `data:` 开头的 JSON 文本，再空一行。客户端可以边收边显示。发完结束原因（`finish_reason`）和可选的用量统计后，外层用 `data: [DONE]` 收束这条流。

流式通常能让用户更早看到开头。代价是前端需要反复序列化 JSON、写连接并维护长连接；若 UTF-8 字节尚未凑齐或字符被停止字符串缓冲区扣住，已有 token 仍暂时不显示——因此「生成了一枚」不等于「立刻看见一个字」。

以一个标准单流小例建立直觉：请求依次生成「推理」、少见字「犇」，然后结束。沿用 [token 页](token.md#生成的编号怎样变回文字)设定：「推理」占 1 个 token；「犇」的 UTF-8 字节 `E7 8A 87` 被切成 2 个 token（前一个含 `E7 8A`，后一个含 `87`）。

```wiki-diagram
file: streaming-output-intuition
```

图中按默认反分词与停止设置，每列对应一步：

- **第 1 步**：引擎交回编号 `9123`，还原出 6 个完整字节，推出「推理」。
- **第 2 步**：引擎交回半个字的字节 `E7 8A`，凑不成合法字符，反分词器暂存字节，本步片段无新文字。
- **第 3 步**：新字节 `87` 与暂存的 `E7 8A` 拼齐，推出「犇」。
- **第 4 步**：抽到结束 token（控制用特殊编号，默认不还原成文字）；判停成立，末片段仅写结束原因，随后发 `data: [DONE]`。

因此「一步」「一个 token」「一个字」「一个片段」之间没有固定的一一对应。上例生成 3 个普通 token 加 1 个结束 token，屏幕文字只更新 2 次，客户端收到 5 个 JSON 数据片段（开头 1 个角色声明帧 + 4 个步进帧）和 1 行 `data: [DONE]`。三者对应关系如下：

| 概念 | 产生位置 | 图例中的对应内容 |
| --- | --- | --- |
| token 编号 | 引擎每步交回（标准单流每步 1 枚，投机解码可多枚） | `9123`、`a`、`b`、结束 token |
| 文本增量 | 前端增量反分词后比上步多出的文字（可为空） | 「推理」、空、「犇」 |
| SSE 片段 | HTTP 长连接上的一行 `data:` JSON | 5 个 JSON 帧（角色帧 + 4 步）+ `[DONE]` |

## 为什么要流式：先看到第一段，以及 TTFB / TTFT / TTFC / ITL 各自量什么

**不流式时，客户端要等整段生成结束；流式时，服务边算边交，用户通常更早看到开头。** 流式并不减少总生成步数，额外 JSON 打包甚至会略微增加前端 CPU 耗时。以标准单流（如 `Qwen3-8B` 每步产出 1 个可见 token）的示意数为界：设 Prefill 耗时 $200\text{ ms}$，之后每步 Decode $30\text{ ms}$，共生成 $200$ 个 token（忽略缓冲与网络差异）：

| 交付方式（200 token 示意） | 首段可见时刻 | 后续推送节奏 | 整段完成时刻 |
| --- | --- | --- | --- |
| 不流式（`stream: false`） | **$6{,}170\text{ ms}$**（$200 + 199 \times 30$） | 一次性返回 | $6{,}170\text{ ms}$ |
| 流式（`stream: true`） | **$200\text{ ms}$** | 约每 $30\text{ ms}$ 推一段 | 约 $6{,}170\text{ ms}$ |

排查流式体感延迟时，必须与[敲下回车之后](request-journey.md#第一程敲下回车到首字上屏ttfb--ttft--ttfc--ttfa-各量哪一段)的业界指标口径完全对齐，绝不能把首字节、服务端指标计时与屏幕首字混为一谈：

| 指标口径 | 停表落点与在流式链路中的真实边界 |
| --- | --- |
| **`TTFB`**（首字节时延） | 客户端收到 `200 text/event-stream` 响应头或首个 `: keep-alive` 注释保活帧即停表——此时 Prefill 往往尚未算完，**绝不能拿 `TTFB` 或保活注释当首词产出** |
| **推理服务端 `TTFT`**（`vllm:time_to_first_token_seconds`） | 起表在 `API Server` 收到请求（晚于客户端 `TTFB` 起表），停表取整批引擎输出抵达前端时打下的 `iteration_timestamp`（随后传入 `_update_stats_from_output` 记账）——因此同批前面请求的反分词耗时不计入后面请求，且**严格早于 `detokenizer.update`、停止串扣字、解析器缓冲与 SSE 序列化** |
| **压测客户端 `TTFT`** | `vllm bench serve` 压测 `/v1/chat/completions` 时，从发出请求计到首个有效输出片段，包含请求上行、增量反分词、SSE 打包和响应下行。它跳过保活注释和只有 `role="assistant"`、`content=""` 的首帧。本例遇到首段非空 `content`「推理」才停表。若先收到非空思考文本 `reasoning`，则在那一帧停表 |
| **`TTFC` / `TTFVT`**（首可见字符） | 客户端发出请求至屏幕渲染出第 1 个非空可见字符。如果首个有效片段没有可见文字，客户端还要等后续片段送来完整的 UTF-8 字符或停止串暂扣的文字，再由页面渲染。同一起点下不重复加网络往返时间，`TTFB ≤ 客户端 TTFT ≤ TTFC/TTFVT ≤ TTFA` |
| **`TTFA`**（首答案时延） | 面向 `Qwen3` 等思考模型：跳过 `<think>...</think>` 思考过程，屏幕出现第 1 个正式回答可见字 |
| **`ITL` 与 `TPOT`** | **`ITL`**（词间间隔）量相邻两次输出事件的时间差；**`TPOT`**（单输出词平均耗时）量首词到末词均摊到每个后续输出词的耗时（前端积压并帧或投机多词交付时，SSE 片段间隔不等于单 token 步时） |

流式的额外开销全落在前端进程：每步构造结果对象、拼 JSON 并写连接占 CPU；停止串扣字会暂扣尾字；首片段发出后 HTTP 状态码已锁定 `200`，中途异常只能写入流内错误帧；客户端断开时前端必须发中止消息，否则引擎继续白算并占住 KV 块。

## 怎么做：一步交回的编号要走过哪几道工序？

**一步的结果先在引擎进程里追加、判停，再经 ZMQ（ZeroMQ，跨进程高速消息通道）送到前端进程；前端后台任务先更新耗时与吞吐统计，再统一完成增量反分词、停止字符串检查与增量计算，每条请求各自的 HTTP 任务再把增量拼成 SSE 片段写进连接。**

vLLM 服务由两类进程协同完成这条链路（见[调用链](request-call-chain.md#七站分在三种进程里)）：接 HTTP 请求的前端进程 `API server` 与调度推理的引擎进程 `EngineCore`。普通文本生成在前端做分词与反分词，两进程经 ZMQ 收发 token 编号和控制结果。请求进门时的登记见 [API server 入口](api-server-entry.md)，本节沿结果回程往下走。

```wiki-diagram
file: streaming-output-flow
```

### 引擎侧：逐个追加、判停，有东西才发

在标准单流 decode 路径中，引擎每步为每条请求拿到 1 枚确定的新 token（开启投机解码如 **MTP**（多词元预测）时，单步可能交回多枚，且被拒草稿绝不离开引擎、前端不存在「先显示再撤回」）。引擎将本步 token **逐个**追加到请求上，每追加一枚就检查三项引擎侧停止条件：是否命中结束 token、是否命中请求指定的停止 token、输出长度是否达到上限（规则见 [sampling](sampling.md#什么时候停下来)）。一旦命中，同一步排在后面的其余 token 直接丢弃，不发往前端。

对普通文本生成而言，只有「本步产出新 token」或「请求刚结束」时，引擎才为该请求打包结果；长提示词分块 prefill 的前几步没有输出，因此不发此类生成结果。引擎将本步各请求的结果装成一批，经 ZMQ 发往前端。

### 增量反分词：只解新来的编号，凑不齐就等

**反分词器为每条请求各自维护一份状态：已到字节与已还原文字。新编号抵达时只接在尾部解码，凑齐完整字符才吐出，半个字则留在缓冲区。**

字节级分词器（见 [token](token.md#字节级-bpe-怎样一步步切出-token)）的一枚 token 可能只含半个汉字的字节，单独解码会变成乱码；若每步把全文重解再做差值，随着输出变长，重复开销持续膨胀。增量反分词避免全量重解码（不过后续若挂载需要扫描历史的解析器，仍有各自额外开销，不能等同于整条返回链恒定 $O(1)$）。vLLM 提供快、慢两套实现：

- **快速解码流（`FastIncrementalDetokenizer`）**：分词器属于 `TokenizersBackend` 且 `tokenizers >= 0.22` 时，开流先喂入提示词编号，此后每来一枚步进一次，字节凑齐才返回文字，否则返回空串；若遇罕见非法 UTF-8 前缀打乱状态，自动重置解码流后继续。
- **慢速纯 Python 路径**：其余分词器走慢速实现，记录已解偏移，每次只解末尾一小段，结尾是不完整字符时同样暂存。

这一步顺带处理两项显示规则：因结束 token 或停止 token 结束时，默认不把最后一枚送去解码；特殊控制 token 是否显示由 `skip_special_tokens`（默认 `true`）决定，未标为特殊的词表项照常还原。

### 停止字符串：先扣住结尾几个字

**请求配置了 `stop`（停止字符串）时，前端在反分词后的文字里匹配它。默认输出不包含停止字符串，而它可能跨步拼齐，因此每次推送都扣住结尾「最长停止字符串长度 − 1」个字符，确认安全再推；命中后截断到停止串之前，结束原因记为 `stop`。**

停止字符串按文本匹配，只能放在持有反分词器的前端检查。每次仅扫描新增文字及其紧邻前缀，无需重扫全文；当单步交回多个 token 且同时命中多个停止串时，`v0.34.0` 选取文字中**最先完成**的停止串（并列时按列表顺序）。

设 `stop = ["###"]`（默认不包含停止串）。若某步末尾刚出现 `#`，前端还不知道下一步会不会凑成 `###`；一旦提前推出就撤不回来。因此每步固定扣留结尾 $3 - 1 = 2$ 个字符，直到请求结束才一次释放余字（示意）：

| 步次（停止串 `###`，扣留 $3 - 1 = 2$ 字） | 当前累计文本 | 可推字数算式 | 本步推出增量 |
| --- | --- | --- | --- |
| 第 1 步 | 「答案」 | $2 - 2 = 0$ | `""`（空增量帧，全扣留） |
| 第 2 步 | 「答案是42」 | $5 - 2 = 3$ | 「答案是」 |
| 第 3 步 | 「答案是42#」 | $6 - 2 = 4$ | 「4」 |
| 第 4 步（命中 `###` 并截掉，已结束） | 截后剩「答案是42」 | $5 - 0 = 5$ | 「2」 |

第 4 步截断时，引擎并不知道已命中文本停止串。前端因此立即向引擎发送中止消息（流程图右下「终止」线），引擎收到后回收 KV 块（交接细节见[请求收尾](request-teardown.md#前端先发现停止字符串和客户端断开)）。若请求设 `include_stop_str_in_output = true`，则不扣尾字并将截断点移到停止串之后。

### 拼成 SSE：一条请求从头到尾收到什么

**请求带 `stream: true` 时，前端按增量模式交付：内部输出对象携带本次新增文字与编号，而 HTTP SSE 默认仅向客户端下发文本增量 `content`（须显式传 `return_token_ids: true` 才附带编号）。HTTP 任务先发一条声明角色的片段，随后每拿到一份增量发一段，末段带结束原因，再发 `data: [DONE]`。**

不带 `stream` 时，前端中途不交结果，只在结束时返回整份 JSON。带 `stream: true` 时，首屏小例在 Chat 接口收到的 SSE 帧如下（省略 `id`、模型名等公共字段）：

```text
data: {"choices":[{"index":0,"delta":{"role":"assistant","content":""}}]}

data: {"choices":[{"index":0,"delta":{"content":"推理"}}]}

data: {"choices":[{"index":0,"delta":{"content":""}}]}

data: {"choices":[{"index":0,"delta":{"content":"犇"}}]}

data: {"choices":[{"index":0,"delta":{"content":""},"finish_reason":"stop"}]}

data: [DONE]
```

第一帧虽然有 `choices`，却只声明角色。只记首个 SSE 数据帧、不检查文本是否非空的基础 HTTP 计时器会在这里停表。`vllm bench serve` 的 Chat 分支会等到第二帧。第三帧也有 `content=""`，但它不带 `role`，可能对应已生成的词元，因此计入输出片段。工具和函数调用增量也会计入，详见[推理测量基准](inference-benchmarking.md)。

### 前端跟不上时：几步的文字并成一段

**后台输出任务与 HTTP 任务之间，每条请求只有一个单槽收集器（`RequestOutputCollector`）。HTTP 任务尚未取走上份增量时，新一份直接并入同一格——此时单个片段装着多步文字，不丢字也不乱序。**

两类任务在同一个前端进程内通过 Python `asyncio` 协作轮转。后台任务每分片处理一批（环境变量 `VLLM_V1_OUTPUT_PROC_CHUNK_SIZE` 默认 `128` 条请求）就让出一次调度权，让 HTTP 任务把算好的增量写进连接。高负载下 HTTP 任务若来不及每步读取，收集器会把连续多步的文字与编号拼在一起一并交出，因此客户端收到的片段数少于模型步数属于正常现象。

### 边界与例外

标准单流 SSE 推送之外，以下几类边界会改变片段数量、内容或元数据行为：

- **空增量片段与无字结束片段**：本步产出新编号但尚无可推文字（半字缓冲或停止串扣字），仍发 `content: ""` 片段；结束 token 默认不解码，末段可仅携带 `finish_reason`（结束/停止 token 与停止串记 `stop`，长度到限记 `length`）。
- **可选用量片段**：`stream_options.include_usage = true` 在 `data: [DONE]` 前追加一条 `choices: []` 的汇总用量帧；叠加 `continuous_usage_stats = true` 才在中途帧附带当前累计值（若服务端开 `enable_force_include_usage`，请求侧无法关闭）。多候选（`n > 1`）并行时，中途只计当前候选、末尾才汇总全部候选，切勿把中途累计值逐帧相加。
- **中途异常走流内错误帧**：首段推出后 HTTP 状态码已定为 `200`，生成中途异常只能向流内写入错误片段，随后仍发 `data: [DONE]`。
- **有意攒批（`--stream-interval` 与请求级 `stream_interval`）**：默认 `1`。HTTP 流式增量模式下设为 $N$ 时（若请求也传了 `stream_interval`，取请求值与服务端设置的较大者），除首份和最终份外，每攒够 $N$ 个新 token 才交出一次（数的是 token，不是毫秒或步数）。例：设间隔 `3`、每步 `1` token、共 `6` 步结束，会在第 `1、4、6` 步交付。
- **长等待 SSE 保活（`--sse-keep-alive-interval`）**：默认 `0` 关闭；设为正整数秒后，连续这么久无新片段时发送 `: keep-alive` SSE 注释帧，防止反向代理按读超时提前掐断连接（该注释不是模型输出，绝不可用于计算 `TTFT`）。
- **Python `output_kind` 差异**：Python 直连引擎除增量模式（`DELTA`）外，还有累计模式（`CUMULATIVE`，默认，不按 `stream_interval` 限频）与最终模式（`FINAL_ONLY`，仅结束时交一次）。

把前端三道闸门（UTF-8 半字缓冲、停止串尾字扣留、单槽合并与间隔）、跨进程判停分工及思考隐藏副作用收在一张图里对照：

```wiki-diagram
file: streaming-output-fig-holdback-buffer
```

## 思考段、工具调用和断开连接：流里还会出现什么？

**挂载解析器后，同一段输出文字会被分拣到不同 JSON 字段；客户端断连时，前端按停止串相同的通道通知引擎中止。**

- **思考段**：`Qwen3` 等推理模型先写 `<think>...</think>` 思考再写正式答案。服务端配置 `--reasoning-parser`（思考内容解析器）后，思考文字落入 `reasoning` 字段、答案落入 `content`；未配置时全部混在 `content` 里，非特殊 token 的思考标记也按正文输出。
- **工具调用**：配置 `--tool-call-parser` 且请求带工具定义时，调用结构被拆进 `tool_calls` 字段逐段推出；解析器尚未认出完整结构的前几步可能不发任何片段。普通 Chat 中，`auto` 或 `required` 实际发出工具调用时结束原因改为 `tool_calls`；指定函数名（named）调用则保留引擎原结束原因（`stop` 或 `length`）。
- **多候选（`n > 1`）**：每个候选作为独立子请求并行推送，按 `index` 对号追加（贪心采样 `temperature=0` 要求 `n = 1`）。
- **客户端断开**：对应 HTTP 任务被取消，前端立即向引擎发中止消息（详见[请求收尾](request-teardown.md#前端先发现停止字符串和客户端断开)）。

## 隐藏思考、少思考和不思考，是同一个开关吗？

**隐藏已生成的思考文字只改变返回内容；要求模型少思考或不思考，必须改动输入模板或采样执行链。** 三类开关位置不同，不能互替：

| 控制目标 | 生效阶段 | 核心入口与核验重点 |
| --- | --- | --- |
| 不把思考段发给客户端 | 输出解析与返回 | 请求顶层 `include_reasoning=false`（默认 `true`），依赖服务端已配置对应 `reasoning_parser` |
| 请求指定思考强度或关闭思考 | 输入聊天模板 | `reasoning_effort`（`none`/`minimal`/`low`/`medium`/`high`/`xhigh`/`max`）或 `chat_template_kwargs.enable_thinking` |
| 限制思考最多生成多少 token | 引擎与采样执行链 | 请求顶层 `thinking_token_budget`（见[采样进阶](sampling-advanced.md)） |

若模型先输出思考再输出「巴黎」，只有在解析器能拆分两部分时，传 `include_reasoning=false` 才会隐藏思考字段，**已执行的思考计算并未撤销**。还需留意两项联动副作用：

- **答案元数据同步被清空**：普通 Chat 解析分支在存在解析器且 `include_reasoning=false` 时，会连带清空整段逐 token `logprobs` 并停止返回 `token_ids`，**答案段同样受影响**。
- **与结构化输出联动改计算起点**：请求同时带结构化输出时，普通 Chat 入口通过 `resolve_reasoning_ended` 判断约束起点。若设 `include_reasoning=false`，入口会向引擎传入 `reasoning_ended = True`，文法约束随即从第 `1` 个输出 token 生效（见[结构化输出](structured-output.md)）。

至于双机 当前昇腾平台沿用上游流式解析，不再加载 `patch_glm53_reasoning`。历史 16 卡异构部署（`GLM-5.3-Flash`）中单前端接双 **DP**（数据并行）组、MTP 确认推送 `1–4` 词以及思考标记/历史工具拆帧补丁的实录，详见[GLM 双池状态与 MTP 分册](glm-5-3-flash-kv-and-mtp.md#mtp-自回归草拟异步占位销账与多词流式收尾)。

## DeepSeek Recipe：编号流与文本流的边界不同

DeepSeek Recipe 的流处理器既能接 token 编号，也能接已经还原好的文本。接编号时必须绑定匹配的 tokenizer；一个字符尚未凑齐时会先缓冲。显式特殊 token 会被单独标记，供解析器识别思考段、工具调用等边界；普通 token 拼出相同字面内容时，仍按正文处理。接文本时已经没有 token 边界，标记只能按文字匹配。

因此，同一份输出“看起来一样”，两条接入路径仍可能得到不同字段。遇到思考段切错、工具参数混进正文，先记录输入块到底是编号还是文本、特殊标记是否保留，再比较解析事件；且 Python 接入按块处理后必须调用结束方法交出剩余尾部事件。通用取证顺序见[输出异常排查](inference-correctness-troubleshooting.md)。

## 流式保活与参数校验核对

| 边界项 / 常见配置项 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **反向代理在长 Prefill 期间掐断 SSE 连接** | 长提示词尚未产出首词前无正文帧，触发 Nginx / 网关读超时 | 服务端配置 `--sse-keep-alive-interval 10`（允许 `0` 关闭，正整数秒）定期推 `: keep-alive` 保活注释 |
| **非流式请求带非空 `stream_options` 或 `n > 1` 配贪心** | `stream_options` 非空要求 `stream=true`；`temperature=0` 贪心采样要求 `n=1`；`detokenize=false` 禁止非空 `stop` | 校验直接拒绝（`Stream options can only be defined when stream=True.` / `n must be 1 when using greedy sampling` / `stop strings are only supported when detokenize is True.`） |
| **只开 `continuous_usage_stats` 却没看到中途用量** | 必须与 `include_usage=true` 同时开启才生效；且中途用量是当前候选累计值而非增量 | 两者同开；客户端切勿把中途 `completion_tokens` 逐帧相加，以末帧 `choices: []` 汇总为准 |
| **`include_reasoning=false` 顺带抹掉答案 `logprobs`** | 有 `reasoning_parser` 时关闭思考返回，普通 Chat 分支会清空整段 `logprobs` 与 `token_ids` | 需要答案段 `logprobs` 时不要用 `include_reasoning=false` 隐藏思考，或改由客户端过滤 |
| **把 `--stream-interval` 设为 `0` 试图禁用攒批** | `stream_interval` 下界为 `1`（默认 `1`），与允许 `0` 关闭的 `--sse-keep-alive-interval` 不同 | 传 `< 1` 直接报 `stream_interval must be at least 1`；不攒批保持默认 `1` 即可 |

## 对照源码

### 怎么开与会报什么错

HTTP `/v1/chat/completions` 与 `/v1/completions` 通过顶层 `stream` 切换 SSE 流式（映射 `DELTA`）或整包返回（映射 `FINAL_ONLY`），`stream_options` 控制用量帧，`--stream-interval`（请求级与之取大）与 `--sse-keep-alive-interval` 控制交付攒批与保活注释[C25]；`detokenize` 与 `output_kind` 仅属 Python `SamplingParams`，HTTP 不直接暴露[C13]。典型运行期日志包括解码流重置告警 `Encountered invalid prefix detokenization error`、流内异常 `Error in chat completion stream generator.`（HTTP 状态码已定 `200`，仍发 `[DONE]`）及引擎错误 `Request %s failed with an internal error during generation`[C20]。

### 源码位置

- **Chat 压测计时**。[`async_request_openai_chat_completions`](https://github.com/vllm-project/vllm/blob/62d4bc3c7e33b1b6c906e233e6af2d3506c482ca/vllm/benchmarks/lib/endpoint_request_func.py#L398-L514) 用 `_choice_has_streamed_output(choices[0])` 判断是否计入输出。首个有效片段确定 TTFT，后续有效片段用于计算间隔。
- **引擎判停打包与前端输出总链路（`v0.34.0`）**：`Scheduler.update_from_output` 逐枚追加判停并仅在有新 token 或结束时打包结果[C3]；`AsyncLLM._run_output_handler` 与 `generate` 驱动分片让出（默认 `128`）与断连中止[C4]；整批输出抵达时记录 `iteration_timestamp`，`OutputProcessor.process_outputs` 先将该时间戳传入 `_update_stats_from_output` 结算服务端 `TTFT`、再调 `detokenizer.update` 并入 `RequestOutputCollector` 单槽收集器[C7]。
- **增量反分词、SSE 拼帧与思考/工具解析**：`IncrementalDetokenizer` / `FastIncrementalDetokenizer` 与 `check_stop_strings` 实现 UTF-8 缓冲、扣字与最先完成停止串选取[C9]；`chat_completion_stream_generator_raw` 先产生原始增量，`chat_completion_stream_generator`、`with_sse_keep_alive` 与 `abstract_parser` 负责角色首帧、用量帧、`[DONE]` 及 `include_reasoning` 过滤与 `reasoning_ended` 传递[C19][C20][C29][C31]；DeepSeek Recipe 编号/文本流边界见官方文档[S1][S2]。
- **算例口径与待核项**：`200 ms + 199 × 30 ms` 与 `stop = ["###"]` 四步扣字表为教学推演[A][D]；高并发单前端反分词与不同 `--stream-interval` 下的端到端 CPU/TTFT 实测曲线仍待真机采集[I]。
