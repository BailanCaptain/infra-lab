---
id: structured-output
title: 结构化输出：文法怎样在采样前屏蔽不合法的 token
type: feature
legacyAnchors:
  放到-glm-双机一个带-json-schema-的请求走一步: 一个带-json-schema-的请求怎样走完五步
  复杂异构实战对照glm-双机下-json-schema-的五步走法与边界: 一个带-json-schema-的请求怎样走完五步
  投机验证怎样推进回滚并应用文法: 一个带-json-schema-的请求怎样走完五步
  思考阶段官方命令从第一个输出-token-起就约束: 思考阶段是否约束思考段由解析器与开关共同决定
  每张卡把-bitmask-作用到-logits: 4-每张卡把-bitmask-作用到-logits
  常见误解: 后端绑定与约束生效核对
  生产边界与防坑速查表: 后端绑定与约束生效核对
summary: >-
  结构化输出在打分和采样之间加一道关卡：文法状态机在 CPU 上算出下一步允许的 token 位图（bitmask），将非法候选的 logits 置为 −∞ 再采样。本页以 v0.30.0 主基线与 Qwen3-8B 为例，讲清五步流水线、昇腾 V1 CPU 往返与 V2 NPU 原地 Triton 快路径、思考阶段与异步调度边界，以及六类约束配置入口。
aliases:
  - 结构化输出
  - Structured Output
  - Guided Decoding
  - 引导解码
  - 受限解码
  - 约束解码
  - 文法掩码
  - guided_json
  - structured_outputs
  - StructuredOutputManager
  - grammar bitmask
  - 文法位图
  - apply_grammar_bitmask
  - xgrammar
  - FSM
  - PDA
  - 有限状态机
  - 下推自动机
  - EBNF
  - Lark
  - guidance
  - Outlines
  - LM-Format-Enforcer
  - JSON schema
  - response_format
  - structured_outputs.json
  - structured_outputs.json_object
  - structured_outputs.choice
  - structured_outputs.regex
  - structured_outputs.grammar
  - structured_outputs.structural_tag
  - structured_outputs.disable_any_whitespace
  - structured_outputs.disable_additional_properties
  - structured_outputs.whitespace_pattern
  - structured_outputs_config
  - structured-outputs-config
  - structured_outputs_config.backend
  - structured_outputs_config.disable_any_whitespace
  - structured_outputs_config.disable_additional_properties
  - structured_outputs_config.enable_in_reasoning
  - disable_any_whitespace
  - disable_additional_properties
  - whitespace_pattern
  - enable_in_reasoning
  - VLLM_XGRAMMAR_CACHE_MB
  - structural_tag
  - LegacyStructuralTag
  - LegacyStructuralTag.begin
  - LegacyStructuralTag.end
  - LegacyStructuralTag.structural_tag_schema
  - structural_tag_schema
  - structures.begin
  - structures.end
  - structures.schema
  - 结构化输出参数
  - tools.function.strict
  - tools[].function.strict
  - VLLM_ENFORCE_STRICT_TOOL_CALLING
  - 严格工具调用
chapters:
  - '17'
order: 60
sources:
  - 'vllm@ced6857a:vllm/v1/structured_output/__init__.py#L36-L218'
  - 'vllm@ced6857a:vllm/v1/structured_output/__init__.py#L220-L374'
  - 'vllm@ced6857a:vllm/v1/structured_output/__init__.py#L382-L427'
  - 'vllm@ced6857a:vllm/v1/structured_output/request.py#L42-L97'
  - 'vllm@ced6857a:vllm/v1/structured_output/backend_xgrammar.py#L37-L215'
  - 'vllm@ced6857a:vllm/v1/structured_output/backend_xgrammar.py#L329-L428'
  - 'vllm@ced6857a:vllm/v1/structured_output/backend_guidance.py#L37-L139'
  - 'vllm@ced6857a:vllm/v1/structured_output/backend_outlines.py#L74-L101'
  - 'vllm@ced6857a:vllm/v1/structured_output/backend_lm_format_enforcer.py#L102-L146'
  - 'vllm@ced6857a:vllm/v1/structured_output/utils.py#L100-L195'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L589-L745'
  - 'vllm@ced6857a:vllm/v1/core/sched/async_scheduler.py#L12-L40'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1850-L1885'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L2415-L2460'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/utils.py#L98-L134'
  - 'vllm@ced6857a:vllm/sampling_params.py#L88-L158'
  - 'vllm@ced6857a:vllm/sampling_params.py#L1074-L1251'
  - 'vllm@ced6857a:vllm/config/structured_outputs.py#L12-L74'
  - 'vllm@ced6857a:vllm/entrypoints/generate/base/protocol.py#L91-L261'
  - 'vllm@ced6857a:vllm/entrypoints/openai/chat_completion/protocol.py#L665-L795'
  - 'vllm@ced6857a:vllm/tool_parsers/abstract_tool_parser.py#L118-L184'
  - 'vllm@ced6857a:vllm/envs.py#L1619-L1755'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L2803-L2810'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L1322-L1332'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/triton/v2/apply_grammar_bitmask.py#L28-L133'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_structured_output.py#L20-L163'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_use_v2_model_runner.py#L18-L44'
  - 'vllm@65ada0c4:vllm/v1/engine/core.py#L775-L805'
  - 'vllm@65ada0c4:vllm/v1/structured_output/__init__.py#L473-L494'
  - 'vllm-ascend@d9945916:vllm_ascend/worker/v2/model_runner.py#L1390-L1414'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: sampling
    kind: builds-on
    note: 采样讲 logits 怎样变成一个 token；本页讲带格式约束的请求在采样前多出的一道合法候选屏蔽
  - to: token
    kind: builds-on
    note: 文法必须按分词器的多字节 token 切分判断合法性，且位图宽度对齐完整词表列数
  - to: speculative-decoding
    kind: builds-on
    note: 投机解码草稿位置各占一行 bitmask，违反文法的草稿在验证前即被截断
  - to: npu-model-runner
    kind: builds-on
    note: 前向与采样拆成两次调用，bitmask 在采样入口作用到 logits
  - to: async-scheduling
    kind: builds-on
    note: 开启异步调度后，受约束请求依赖上一步未确认占位 token 时会推迟整批采样
  - to: lm-head
    kind: builds-on
    note: 结构化输出以输出头算出的词表 logits 为输入，在采样前将非法候选置为 −∞
contradicts: []
updated: '2026-12-12'
origin: direct
---

## 结构化输出怎样让模型只写出合法格式？

模型每生成一个 token，先由输出头 `lm_head` 给词表里每个候选打一个原始分数（**logits**），再由**采样（Sampling）**挑出一个 token（流程见[采样入门](sampling.md)与[模型探索 3D 沙盘](#/model)）。

**结构化输出（Structured Output）在打分和采样之间加一道关卡：按请求指定的格式，算出下一步哪些 token 还能让输出保持合法，把其余候选的 logits 改成 $-\infty$，再交给采样。** 在本行确实施加了文法掩码（非未约束的思考段或终态全 `1` 行），且经惩罚与掩码处理后至少一个合法候选仍具有有限分数的前提下，被改成 $-\infty$ 的候选按概率算为 `0`，取最高分也轮不到它，因此不会被选中。

先用一组 8 词示意词表看清“采样前将非法位置 $-\infty$（而非先抽再拒）”的四步链路——**即便非法词在原始 logits 中得分最高，语法位图也会在 Softmax 与采样之前将其概率归零，让一次采样直接落在合法集合内**：

```wiki-diagram
file: structured-output-plate-grammar-gate
```

请求要求的格式可以是 **JSON Schema**（规定 JSON 里有哪些字段、每个字段是什么类型）、正则表达式、几个固定选项，或者一段形式语法（如 **EBNF**，Extended Backus-Naur Form，扩展巴科斯范式）。vLLM 先把它们编译成**文法**——一台记着“已经写到哪里”的自动机：

- 正则和固定选项等无嵌套格式只需要 **FSM**（Finite State Machine，有限状态机），凭有限个状态即可判断下一字符是否合法；
- JSON 对象/数组或上下文无关文法允许任意深度括号嵌套，需要 **PDA**（Pushdown Automaton，下推自动机）在状态机上多挂一个“栈”来记住当前嵌套层数。vLLM 默认首选后端 **XGrammar** 正是把 JSON Schema / EBNF 编译为高效 PDA，并结合词表索引加速每步掩码生成。

当前状态下允许的候选集合写成一行位图，叫 **bitmask（文法位图）**：词表里每个 token 编号占 `1` 位，`1` 表示允许，`0` 表示禁止。

```wiki-diagram
file: structured-output
```

图里是一个只有 `8` 个 token 的教学词表（编号 `0` 到 `7`），模型给出的 logits 是 `1, 4, 2, 6, 0, 3, 5, -1`。请求要求输出形如 `{"ok": 值}` 的 JSON，值只能是布尔或 `null`；已经写出 `{"ok":`，此时只有 `␣false`（编号 `1`）、`␣null`（编号 `4`）、`␣true`（编号 `6`）能接下去（`␣` 表示开头带空格）。屏蔽后的 logits 变为 $-\infty, 4, -\infty, -\infty, 0, -\infty, 5, -\infty$。按贪心取最高分，选中的是允许集合里分数最高的编号 `6`；模型原本最看好的编号 `3`「Sure」（`6` 分）已被排除。

**模型仍然负责打分，文法只决定哪些候选有资格被选。** 选出的 token 交回文法，状态推进到 `{"ok": true`，下一步允许的集合随之切换（例如轮到收尾的右花括号）。实际存储时，每 `32` 个编号的位打包成一个 `32` 位整数（`int32`），最低位对应最小编号：上例允许 `1, 4, 6` 打包为 $2^1 + 2^4 + 2^6 = 82$（二进制 `01010010`）；全部位为 `1`（有符号数 `-1`）表示该行不设限。

## 为什么需要它，代价在哪？

**只在提示词里要求“请输出 JSON”，模型照样会不时多写一句客套话、漏一个引号，或把数字写成字符串；事后校验失败只能整段重跑。** 结构化输出让每一步只有合法候选参与采样，只要请求正常写到结尾，受约束那段输出就严格符合编译出的文法。但它有两条硬边界：第一，**只保格式不保真假**（符合 schema 的日期、金额照样可能胡编）；第二，请求被取消、触达 `max_tokens` 或命中停止字符串时会半途截断，留下不完整的 JSON。

实现难点在于 **token 不等于字符**。现代大模型分词器拥有十几万条词项（如 `Qwen3-8B` 词表 `151,936` 项），多数是字节级 **BPE**（Byte Pair Encoding，按高频字节片段合并的分词算法）拼出的多字符片段。一个 token 里可以同时包含引号、冒号和半个单词，因此后端必须先结合整张词表把文法**编译**成词表级索引，再在每一步为整张词表填一行 bitmask。

代价集中在五处（编译每请求一次，其余四处每调度步一次，与模型层数无关）：

- **编译文法**：在引擎进程（`EngineCore`）CPU 线程池里异步编译，编好前请求停在等待状态；相同 schema 可命中编译缓存。
- **每步填 bitmask**：`EngineCore` 派发本步 NPU 前向后，趁 NPU 计算时在 CPU 上为受约束请求填表；填得比前向慢，采样就得等它。
- **把 bitmask 作用到 logits**：在昇腾 `v0.30.0` 主基线默认的第一代执行器 `MRV1`（`model_runner_v1`）下，会把整张 logits 拷回宿主机 CPU 改写再拷回 NPU；显式开启 `VLLM_USE_V2_MODEL_RUNNER=1`（`v0.32.0rc` 起昇腾默认切至 `MRV2`，`v0.34.0` 与 `main` 物理移除 `MRV1`）则改走 NPU 原地 **Triton** 融合核，零 logits 往返。
- **与投机解码配合**：[投机解码](speculative-decoding.md)草拟出的多个候选位置各占一行 bitmask；草稿本身不受文法约束，非法草稿会在验证前被截断。
- **异步调度推迟整批采样**：开启[异步调度](async-scheduling.md)后，只要本步批里有受约束请求依赖上一步未确认的占位 token，整批采样都会推迟等待上一步结果回传并填完 bitmask。

结构化输出与相邻机制的作用位置严格区分：

| 机制 | 作用位置 | 改变什么 |
| --- | --- | --- |
| 采样参数（温度、`top_k`、`top_p`） | 采样时 | 在有资格的候选里怎样挑 |
| **结构化输出** | **采样之前** | **哪些候选有资格被挑** |
| 停止条件（EOS 结束编号、停止字符串） | 采样之后 | 什么时候结束，不限制中间写什么 |
| `reasoning_parser` / `tool_call_parser` | 生成后的文本上 | 拆分思考段与工具调用；`reasoning_parser` 还决定文法何时开始生效 |

## 协议接受了 schema，是否就已经约束采样

还没有。在应用框架或路由层（例如各类客户端封装或配置模板）里，**“校验 JSON Schema 合法”、“把 schema 写进提示词”与“推理引擎在每步采样前屏蔽非法 token”是三件不同的事**。排查“要求整数字段却输出了字符串”时，先确认发给 vLLM 的最终请求体是否真的携带了 `response_format` / `structured_outputs`，以及服务后端是否成功编译并应用了文法，不能仅凭接口返回 `200` 就断定文法引擎失效。

## 工具调用能解析出来，就说明参数符合 schema 吗？

**不一定。工具解析器（`tool_call_parser`）把生成文本拆成函数名和参数，结构化输出则在生成过程中限制下一步能写什么。** 例如工具 `check` 要求布尔参数 `ok`，解析器能从文本里拆出 `{"ok":"yes"}`，并不表示字符串 `"yes"` 满足布尔类型；应用端仍须校验参数并自行执行函数。

当走通用工具调整路径且 `tool_choice` 为 `required` 或指定函数名时，框架会把工具 schema 转成 JSON 约束；采用专用标签格式的模型则通过 **structural tag（结构标签）** 在标签内外切换约束。注意区分两处 `strict` 字段：`response_format.json_schema.strict` 在入口协议层（`entrypoints/generate/base/protocol.py`）并不会透传给文法引擎，真正生效的是 `tools[].function.strict`——后者须同时满足：解析器声明支持的模型格式、环境变量 `VLLM_ENFORCE_STRICT_TOOL_CALLING` 为真（`v0.30.0` 默认 `True`）、带工具且 `tool_choice != "none"`（`auto` 另需启用 `--enable-auto-tool-choice` 且至少一个工具 `strict=true`）。模板、解析器与插件的分工见 [API 入口工具链](api-server-entry.md#工具模板解析器和插件分别接在哪一侧)。

## 一个带 JSON Schema 的请求怎样走完五步？

下面以 `v0.30.0` 主基线的 `Qwen3-8B`（词表宽度 `151,936`，`B = 32` 并发批）为例，拆解一条携带 `json_schema` 的请求从入口到采样推进的五个步骤。结构化输出按单条请求开启而非全局开关，整个流程不改同批无约束请求的常规采样路径：

### 1. 入口：API Server 校验请求、定下后端

请求在 `response_format` 中传 `json_schema`，或在 `structured_outputs` 扩展字段里传正则、固定选项、EBNF 文法或结构标签，API Server 校验其可编译性。vLLM 支持四个文法后端：`xgrammar`、`guidance`（基于 `llguidance` 库）、`outlines` 与 `lm-format-enforcer`，默认模式为 `auto`（先试 `xgrammar`，不支持再退 `guidance` / `outlines`；`lm-format-enforcer` 仅显式指定时使用）。四个后端产出相同打包格式的 bitmask。

**一个引擎只建一个后端对象，由首个带约束的请求定下。** 昇腾平台补丁会记住该后端：此后同一引擎内若有另一请求在 `auto` 下解析到不同后端，校验直接报错拒绝。多 schema 不等于多后端，但线上若混用复杂特性，建议启动时显式固定 `--structured-outputs-config '{"backend": "xgrammar"}'` 或 `"guidance"`。

### 2. `EngineCore`：异步编译文法，编好才调度

请求进入引擎核心进程 `EngineCore` 后，由 `StructuredOutputManager` 交给线程池异步编译（线程数取 `max(1, (cpu_count() + 1) // 2)`，至少 `1` 个；`xgrammar` 编译器内部最多另开 `8` 线程，并按 `VLLM_XGRAMMAR_CACHE_MB` 默认 `512 MiB` 缓存编译结果）。编好前请求停在 `WAITING_FOR_STRUCTURED_OUTPUT_GRAMMAR` 状态，调度器每轮最多等 `100 微秒` 检查完成状态（这是单次检查上限，不是编译耗时）。若是 `external_launcher`（外部多进程分布式启动模式，每个 TP rank 独立跑调度器），为避免各卡放行时刻错位，编译改为同步执行。

位图宽度严格对齐模型 logits 的列数。`Qwen3-8B` 词表 `151,936` 恰好是 `32` 的整数倍（$151{,}936 \div 32 = 4{,}748$ 个 `int32`），每行 bitmask 占 `18,992 B`（约 `18.55 KiB`）；满载 `B = 32` 条非投机请求的当步有效位图载荷为 $32 \times 18{,}992\text{ B} = 607{,}744\text{ B} \approx \mathbf{593.5\text{ KiB}}$（注意引擎预分配的 CPU 位图缓冲按 `max_num_seqs × (1 + num_spec_tokens)` 计，例如 `max_num_seqs = 256`、无投机时惰性分配约 `4.64 MiB`，与当步实际拷贝的 `B` 行载荷是两笔账）。

### 3. 每一步：趁前向时在 CPU 上填 bitmask

**bitmask 在 `EngineCore` 进程由 CPU 算出，时机是本步前向已派发、结果尚未返回。** 只有本步会产出 token 的受约束请求才填表（分块预填充中间块不填）。当并发上限 `max_num_seqs > 128` 且本步受约束请求超过 `128` 且未开启投机解码时，才启用并行填表线程池；其余情况在主线程串行填表。若开启了投机解码（如 MTP），每条请求需为已确认位置和每个草稿位逐行填表：按当前状态填第 1 行，再依次临时接受草稿填后续行，填完后回滚临时推进（遇文法终态、未约束思考段或非法草稿截断留下的 `-1` 占位后则填全 `1` 不设限）。

### 4. 每张卡：把 bitmask 作用到 logits

前向结束后，Worker 拿到完整词表 logits，先按请求 ID 将 bitmask 重排对齐本卡 logits 行序（同批无约束请求对应行填全 `1`）。在昇腾 `v0.30.0` 下存在两条截然不同的执行路径：

- **默认 `MRV1`（`model_runner_v1`）整张往返慢路径**：把当次调用的**整张 logits** 从 NPU 拷回宿主机 CPU（BF16，每数 `2 B`）、转成 FP32（每数 `4 B`）调 `xgrammar` CPU 函数改写 $-\infty$，再把整张 FP32 logits 拷回 NPU 转回 BF16。哪怕 `B = 32` 里只有 `1` 条请求带 schema，也要搬全部 `32` 行，且 TP 组内每张卡各自搬一遍：

$$V_{\text{roundtrip}} = \underbrace{32 \times 151{,}936 \times 2\text{ B}}_{\approx 9.27\text{ MiB (BF16)}} + \underbrace{32 \times 151{,}936 \times 4\text{ B}}_{\approx 18.55\text{ MiB (FP32)}} \approx 27.82\text{ MiB / 卡 / 步}$$

- **`V2` / `v0.32.0rc+` NPU 原地 Triton 快路径**：`v0.30.0` 显式设 `VLLM_USE_V2_MODEL_RUNNER=1`（`v0.32.0rc` 起昇腾默认切至 `MRV2`，`v0.34.0` 与 `main` 物理移除 `MRV1`）时，只向 NPU 单向拷贝受约束行的紧致位图与索引（单请求 `1` 行仅 `18.55 KiB`，满载 `32` 行当步载荷 `593.5 KiB`），由 NPU 原地 Triton 核 `_apply_grammar_bitmask_kernel_impl` 直接在 HBM 上按位改写 $-\infty$，实现 **`0 MiB` logits 往返**。

```wiki-diagram
file: structured-output-fig-bitmask-pipeline
```

### 5. 采样之后：推进文法，截断下一轮非法草稿

屏蔽后的 logits 进入常规[采样](sampling.md)与验证。采样结果交回 `EngineCore` 后，调度器喂给文法正式推进状态（若意外被文法拒绝，日志报错并终止该请求）。开启投机解码时，草稿阶段不看 bitmask，调度器再用 `validate_tokens` 只保留最长合法草稿前缀（异步调度下因前向已派发，非法后缀补 `-1` 占位以阻止被接受）。

## 思考阶段、异步调度与收尾有什么不同？

### 思考阶段：是否约束思考段由解析器与开关共同决定

对于 `Qwen3` 等会先输出 `<think>...</think>` 的推理模型，思考段受不受约束由三件事共同决定：是否配置 `--reasoning-parser`、`structured_outputs_config.enable_in_reasoning`（默认 `False`）以及当前请求的思考是否已结束：

| 配置组合 | 思考段是否填 bitmask | 何时开始推进文法 |
| --- | --- | --- |
| 未配 `--reasoning-parser` | 从第 `1` 个输出 token 起就约束 | 从第 `1` 个输出 token 起推进，模型写不出自由思考段 |
| 配 `--reasoning-parser qwen3` 且 `enable_in_reasoning=false` | 思考未结束时填全 `1`（不设限） | 看到思考结束标记的下一步才推进（开投机解码配 structural tag 时当步推进） |
| 配 `--reasoning-parser qwen3` 且 `enable_in_reasoning=true` | 思考段全程受约束 | 全程推进 |
| 配解析器且非 beam Chat 传 `include_reasoning=false` | 直接视作 `reasoning_ended=True` | 无需等到思考结束标记，提前开始约束答案 |

### 异步调度：批内有受约束占位时推迟整批采样

开启[异步调度](async-scheduling.md)后，受约束请求在 Decode 步排班时上一步 token 尚未确认。`EngineCore` 照常提前派发本步 NPU 前向，但因 bitmask 依赖上一步真实输出，`AsyncScheduler` 会给整批打上等待标记，**将整批采样（含同批无约束请求）推迟**到上一步输出回传、文法推进与填表全部完成后再发出（前向重叠仍保留，并非整条异步流水线失效）：

```wiki-diagram
file: structured-output-fig-async-sampling
```

从步间延迟视角看，这段推迟究竟会让 NPU 额外干等多久，取决于起步延迟 $d$ 与掩码生成 $t_{\text{mask}}$ 之和是否溢出前向窗口（三档数值对照见[异步调度暴露等待账](async-scheduling.md#异步调度--mtp-拒绝--文法掩码的暴露等待账)）：

$$T_{\text{exposed}} = \max(0,\; d + t_{\text{mask}} - t_{\text{fwd}})$$

当叠加投机解码（MTP，步宽 $K$）时，每条受约束请求的填表成本近似放大到 $K + 1$ 倍——CPU 必须先用上一轮回传的真实结果推进文法，对首个 `-1` 占位行填表后再对其余草稿行补全 `1`（在 `v0.30/v0.32` 由调度侧 `validate_tokens` 截断非法草稿，而 **`v0.34/main` 改为保留草稿槽位并交由设备端拒绝采样直接处置非法候选**），并对有效草稿逐一临时接受、填 bitmask 再回滚。一旦 $d + t_{\text{mask}}$ 超过 $t_{\text{fwd}}$，超出的时间就直接落成整批空等；而在昇腾侧，升级至 **MRV2**（`worker/v2/model_runner` 原地 Triton 核）尤为关键——它避免在 $T_{\text{exposed}}$ 之上再额外叠加 `MRV1` 每步 `27.82 MiB` 的整张 logits 主机往返耗时。

### 收尾：文法结束编号与引擎停止条件要对齐

文法未到合法结束位置时，bitmask 会屏蔽结束标记；到达文法终态后，该行填全 `1` 不再设限，再由引擎常规停止条件收尾。在 `v0.30.0` 主基线上，`StructuredOutputManager` 会把请求的全部停止编号（`all_stop_token_ids`）传给 `xgrammar` 覆盖 matcher 停止集合，防止额外停止符在字符串内部提前截断 JSON。但**请求取消、触达 `max_tokens` / 上下文上限、命中 `stop` 停止字符串或重复检测**均不经过文法，仍会在格式写完前截断输出。

> **双机异构实战全案**：若需查看 **GLM-5.3-Flash 双机部署下的 `154,880` 词表 `24` 个空槽、`128` 行 MTP 3 草稿位图开销明细（`2.36 MiB` / V1 往返 `113.4 MiB`）、`154820/154827/154829` 停止编号与旧 `glm45`/`glm47` 工具解析器例外**，请直接参阅 [GLM-5.3-Flash 结构化输出与异步 MTP 位掩码边界](glm-5-3-flash-mhc-and-moe.md#结构化输出与异步-mtp-位掩码边界)。

## 后端绑定与约束生效核对

在线上开启 JSON Schema、正则、语法或严格工具调用约束时，对照下表排查昇腾单后端限制、互斥校验、思考段起点与 V1 logits 往返问题：

| 边界项 / 常见配置项 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
|---|---|---|
| **昇腾单后端限制（`auto` 混用报错）** | 引擎首个受约束请求定了 `xgrammar`，后续请求因高级特性解析到 `guidance` | 昇腾补丁直接报 `V1 structured outputs only supports one backend per engine.`；启动时显式指定 `--structured-outputs-config '{"backend": "xgrammar"}'` 或 `"guidance"` |
| **六类约束互斥与错误关闭写法** | `structured_outputs` 六字段（`json` / `json_object` / `choice` / `regex` / `grammar` / `structural_tag`）全空、多选，或用 `json_object: false` / `choice: []` / `grammar: ""` 关闭 | 抛 `VLLMValidationError`；关闭约束应直接省略或传 `null`，并注意同传 `response_format` 与 `structured_outputs` 会按字段合并导致双约束冲突 |
| **服务级格式开关与后端兼容限制** | `disable_any_whitespace=true` 仅限显式 `xgrammar` / `guidance`；`disable_additional_properties=true` 仅限显式 `guidance`（含 `auto` 在内均拒） | 启动校验直接报错；`outlines` 无 `json_object`/`grammar`/`structural_tag` 分支，`lm-format-enforcer` 不支持正草稿数 |
| **请求级空白/额外属性开关静默无效** | 在单条请求 `structured_outputs` 中传 `disable_any_whitespace`、`disable_additional_properties` 或 `whitespace_pattern` | 这三项在 V1 链路中未送进编译器，不会逐请求生效；需禁空白或额外属性时须改配服务级 `--structured-outputs-config` 的 `disable_any_whitespace` / `disable_additional_properties`（服务级基线无 `whitespace_pattern` 字段），逐请求禁额外属性请写在 schema 的 `"additionalProperties": false` 中 |
| **思考模型未配 `--reasoning-parser`** | 如 `Qwen3-8B` 默认开启思考但启动命令未传 `--reasoning-parser qwen3` | 第 `1` 个输出词起即受 JSON 约束，无法自由输出 `<think>`；须配解析器且保持 `enable_in_reasoning=false` |
| **`v0.30.0` V1 大批 logits CPU 往返带宽打满** | `MRV1` 默认每步整批搬运 `32×151,936` logits 往返（约 `27.82 MiB/卡/步`） | 高并发开启约束时 Decode 时延骤增；可切 `VLLM_USE_V2_MODEL_RUNNER=1` 或升级至 `v0.32.0rc+`（默认 MRV2；`v0.34.0`/`main` 已移除 MRV1） |

## 对照源码

### 怎么开

在 `v0.30.0` 主基线部署 `Qwen/Qwen3-8B` 时，若希望模型先自由输出 `<think>...</think>` 思考段、仅对最终回答施加 JSON Schema 约束，启动命令如下（配置示意，未在设备实测）[C18]：

```bash
vllm serve Qwen/Qwen3-8B \
  --reasoning-parser qwen3 \
  --structured-outputs-config '{"backend": "xgrammar"}'
```

请求侧支持 `response_format`（Chat/Completion 均支持 `text` / `json_object` / `json_schema` / `structural_tag`）与扩展字段 `structured_outputs`（`json` / `json_object` / `choice` / `regex` / `grammar` / `structural_tag`，离线用 `SamplingParams(structured_outputs=StructuredOutputsParams(...))`），六者恰选其一[C16]。扩大 XGrammar 编译缓存可在启动前设 `export VLLM_XGRAMMAR_CACHE_MB=1024`（默认 `512` MiB）[C22]；启用工具 `tools[].function.strict` 需配合 `--enable-auto-tool-choice`、`--tool-call-parser` 与 `VLLM_ENFORCE_STRICT_TOOL_CALLING=1`（默认 `True`）[C21]。

### 源码位置

- **上游结构化输出管理器、后端编译与调度同步（`vllm@ced6857a`，来源 1–22）**：`StructuredOutputManager` 线程池、编译缓存、填表、停止集合 `all_stop_token_ids` 与思考起点见来源 1–4 [C1]；`xgrammar` / `guidance` / `outlines` / `lm-format-enforcer` 四后端能力与 `apply_grammar_bitmask` 见来源 5–10；`EngineCore` 派发与异步推迟、`AsyncScheduler` 整批等待标记、`Scheduler` 草稿截断 `validate_tokens` 与停止检查见来源 11–15；`StructuredOutputsParams` 校验、`StructuredOutputsConfig` 服务开关、HTTP 协议、工具严格模式与环境变量见来源 16–22。
- **昇腾 V1 CPU 往返、V2 NPU 原地 Triton 核与单后端补丁（`vllm-ascend@c09d3e20` / `main`，来源 23–30）**：`model_runner_v1` 慢路径、`worker/v2/model_runner` 与 `ops/triton/v2/apply_grammar_bitmask.py` 原地核见来源 23–25 [C25]；单后端拒绝与 `outlines` 补丁及 `VLLM_USE_V2_MODEL_RUNNER` 判定见来源 26–27；`main` 下异步延迟采样、MTP 逐行临时推进/回滚及昇腾 MRV2 掩码接线见来源 28–30。文中 `8` 词示例为教学示意[A]；`Qwen3-8B` 单行 `18.55 KiB`、32 行 `593.5 KiB`、$T_{\text{exposed}} = \max(0, d + t_{\text{mask}} - t_{\text{fwd}})$ 及 V1 往返 `9.27 + 18.55 = 27.82 MiB/卡/步` 按词表与精度静态推出[D]；待核：各并发档位下编译耗时、填表耗时与 V1/V2 实测时延差需在目标昇腾卡上做真机基准对比[I]。
