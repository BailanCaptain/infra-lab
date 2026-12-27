---
id: sampling
title: Sampling：从词表分数里定下一个 token
type: concept
legacyAnchors:
  beam-search为什么同时保留几条没写完的候选: 高阶采样beamlogprobs-与生成式评分延伸导览
  对数概率怎样读为什么不是置信度百分比: 高阶采样beamlogprobs-与生成式评分延伸导览
  记录的是处理前还是处理后怎样装进返回值: 高阶采样beamlogprobs-与生成式评分延伸导览
  思考预算怎样让模型转去回答: 高阶采样beamlogprobs-与生成式评分延伸导览
  生成式评分用下一个-token-的概率比较候选: 高阶采样beamlogprobs-与生成式评分延伸导览
  分数在进-softmax-之前还会被哪些设置改动: 高阶采样beamlogprobs-与生成式评分延伸导览
  内置规则不够时怎样接入自己的改分规则: 高阶采样beamlogprobs-与生成式评分延伸导览
  返回的概率记录怎样对应这次选词: 高阶采样beamlogprobs-与生成式评分延伸导览
  放到-glm-双机采样在哪一步谁来做: 标准主干走读qwen3-8b-的-b-151936-单-token-采样
  双机-tp8-与-mtp-候选下采样在哪一步谁来做: 标准主干走读qwen3-8b-的-b-151936-单-token-采样
  停止判断和长度上限: 什么时候停下来
  有-mtp-候选时采样变成验证: 标准主干走读qwen3-8b-的-b-151936-单-token-采样
  常见误解: 采样参数校验与运行期边界核对
  生产边界与防坑速查表: 采样参数校验与运行期边界核对
summary: >-
  模型给词表里每个词打完分，sampling（采样）按请求设置从中定下一个 token。本页沿用全廊统一的 6 词教学词表手算
  temperature、softmax、top-k、top-p 与设备端指数噪声抽取，走通标准主基线 Qwen3-8B（[B, 151936]）单 token
  采样、参数覆盖优先级与停止判停全链路。
aliases:
  - sampling
  - 采样
  - 采样器
  - Sampler
  - temperature
  - 温度
  - top-p
  - nucleus sampling
  - 核采样
  - greedy
  - 贪心
  - 贪心解码
  - SamplingParams
  - 采样参数
  - 停止条件
  - EOS
  - argmax
  - top_p
  - top_k
  - top-k 采样
  - seed
  - 请求随机种子
  - 全局随机种子
  - generation_config
  - generation-config
  - 生成配置
  - override_generation_config
  - override-generation-config
  - 生成配置覆盖
  - min_tokens
  - min tokens
  - 最少输出 token 数
  - 最少输出数
chapters:
  - '01'
order: 110
sources:
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/generation_config.json'
  - 'https://arxiv.org/abs/1904.09751'
  - 'https://numpy.org/doc/stable/reference/random/legacy.html'
  - 'vllm@ced6857a:vllm/v1/sample/sampler.py#L21-L58'
  - 'vllm@ced6857a:vllm/v1/sample/sampler.py#L229-L304'
  - 'vllm@ced6857a:vllm/v1/sample/ops/topk_topp_sampler.py#L220-L370'
  - 'vllm@ced6857a:vllm/sampling_params.py#L480-L630'
  - 'vllm@ced6857a:vllm/config/model.py#L1693-L1755'
  - 'vllm@ced6857a:vllm/entrypoints/openai/chat_completion/protocol.py#L230-L280'
  - 'vllm@ced6857a:vllm/v1/core/sched/utils.py#L94-L136'
  - 'vllm@ced6857a:vllm/v1/sample/logits_processor/builtin.py#L165-L370'
  - 'vllm@ced6857a:vllm/v1/engine/detokenizer.py#L96-L135'
  - 'vllm@ced6857a:vllm/v1/executor/multiproc_executor.py#L540-L555'
  - 'vllm-ascend@c09d3e20:vllm_ascend/sample/sampler.py#L18-L115'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L2790-L2825'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: lm-head
    kind: builds-on
    note: 采样吃的那排词表分数 logits 由 lm_head 算出，多卡切分与 All-Gather 拼齐见 lm_head 页
  - to: token
    kind: builds-on
    note: 采样选出的是整数 token 编号，需交由分词器增量还原成可读文字并识别结束符
  - to: attention-qkv
    kind: builds-on
    note: softmax 与「先缩放再归一」在注意力里先讲过，本页把它用到整张词表上
contradicts: []
updated: '2026-12-02'
origin: gap
---

## Sampling 是什么：分数出来了，下一个 token 怎么定？

**Sampling（采样）**是单轮生成的最后一步：上一站 [`lm_head`](lm-head.md) 为词表里每个词打出一排分数（`logits`），采样按请求参数把这排分数变成一个确定的整数 `token` 编号——既可以直接选最高分（`greedy`，贪心），也可以把分数换成概率分布，在头部候选中按概率抽签。

在普通自回归生成里，请求先走 Prefill（预填充）读完提示词并把历史写进 `KV cache`，再逐轮 Decode（每次只输入上一轮新选出的 `1` 个编号，复用历史状态续算）。采样正好夹在两轮前向计算之间：本轮前向交出一排词表分数，采样定下新编号，这个编号一方面由[分词器](token.md#生成的编号怎样变回文字)还原成文字发给用户，另一方面若未触停就成为下一轮前向的新输入。

继续沿用[穿过模型全景](request-overview.md)、[嵌入页](embedding.md)与 [`lm_head`](lm-head.md) 同一张 **6 词教学词表**：0「我」、1「你」、2「喜欢」、3「猫」、4「看」、5「。」。前文 `lm_head` 演示点积时为「我喜欢」算出了一组小数分数；本页为了让你一眼看清温度缩放与 `softmax` 的指数倍比规律，把接在「我喜欢」后面的 6 个候选分数换成相邻恰好差 `1` 的整数（示意）：猫 `3`、你 `2`、看 `1`、「。」`0`、我 `-1`、喜欢 `-2`。下一个词选谁？

```wiki-diagram
file: sampling-intuition
```

图里有两条路：**greedy（贪心）**一路最干脆，不管概率，永远选最高分「猫」；**随机采样**一路走四步——先把分数除以温度 `temperature` 调节拉开程度，再经 `softmax` 换成概率并配合 `top_k`（按排名留前几个）与 `top_p`（按累计概率留头部）截断重归一，最后按概率抽签（中列示出全词表 `T = 1` 概率 `0.634 / 0.233 / 0.086`，与昇腾 `v0.30.0` 全词表 Softmax 口径一致；上游 PyTorch 排序路径会先按 `top_k = 3` 掩码重归一为 `0.665 / 0.245 / 0.090` 再判 `top_p`，在 `top_p = 0.8` 下两者同样只留「猫」`73.1%` 和「你」`26.9%`）。

## 为什么不总是选分数最高的词？

**贪心解码在分数一致时每次产出固定文本，但容易写得平淡甚至陷入死循环重复；反过来，直接在十几万词的原始概率上乱抽，又容易偶尔撞进尾部胡言乱语的词。`temperature`、`top_k`、`top_p` 就是在这两头之间拉平衡。**

- **纯贪心的短板**：每步只贪眼下最高分，整段文字容易单调，甚至出现「我喜欢猫。我喜欢猫。……」的复读循环（核采样原论文称之为神经文本退化），也无法对同一问题提供多样化候选。
- **全词表直抽的短板**：真实词表有十几万词，每个尾部词概率虽极小，但十几万个小概率加起来相当可观；一旦抽错一个词，后续每一步都只能顺着这个错词继续偏航。
- **三个核心旋钮**：
  - **`temperature`（温度 $T$）**：调节分布尖锐程度——$T < 1$ 拉大分差、头部更稳；$T > 1$ 压平分布、更有随机性；$T = 0$ 退化为贪心。
  - **`top_k`**：只保留得分最高的前 $k$ 个词，其余概率归零。
  - **`top_p`（nucleus sampling，核采样）**：按概率从高到低累加，留下刚好跨过门槛 $p$ 的最小集合；模型笃定时自动只留一两个词，拿不准时多留几个。

开启随机截断的代价是每步要对十几万维全词表做除法、`softmax` 与排序（并发批次越大越耗时），且结果不再默认固定；做标准答案评测时通常把 `temperature` 设为 `0` 关闭随机抽签。

## 怎么算：6 个词从分数走到一个 token

**下面沿上游排序掩码路径手算四步：分数除以 `temperature` → 按 `top_k` 留前 $k$ 项 → 在保留集上做 `softmax` 并按 `top_p` 截断 → 重归一后抽签。** 贪心解码（`T = 0`）直接跳过这四步取最大分；`top_k + top_p` 在并列与跨后端重归一上的细节见[采样进阶](sampling-advanced.md#top-ktop-p-与-min_p静态门槛动态门槛与并列重归一差异)。

继续使用上面 6 词分数：猫 `3`、你 `2`、看 `1`、「。」`0`、我 `-1`、喜欢 `-2`（示意）。

### ① softmax：把分数换成概率

**`softmax` 把每个分数变成 $e$ 的该分数次方（$e \approx 2.718$），再除以总和：负分变正数、所有项加起来等于 `1`，且只看分数之差（全员同时加 `10` 概率完全不变）。** 先取 $T = 1$（分数每差 `1`，概率相差约 `2.7` 倍）：

$$Z = e^3 + e^2 + e^1 + e^0 + e^{-1} + e^{-2} \approx 20.09 + 7.39 + 2.72 + 1 + 0.37 + 0.14 = 31.71$$

（精确和约为 `31.70`，上式逐项保留两位小数求和得 `31.71`。）

| 候选词 | 分数 $z_i$ | $e^{z_i}$ | $T = 1$ 概率（$e^{z_i} \div 31.71$，舍入和为 `1.001`） |
| --- | --- | --- | --- |
| 猫 | `3` | `20.09` | $\approx$ `0.634` |
| 你 | `2` | `7.39` | $\approx$ `0.233` |
| 看 | `1` | `2.72` | $\approx$ `0.086` |
| 「。」 | `0` | `1.00` | $\approx$ `0.032` |
| 我 | `-1` | `0.37` | $\approx$ `0.012` |
| 喜欢 | `-2` | `0.14` | $\approx$ `0.004` |

### ② temperature：先除，再 softmax

**每个分数先除以温度 $T$ 再算 `softmax`，任意两词的概率比等于 $e^{\Delta z / T}$：$T$ 越小分布越尖，$T$ 越大尾部越厚，且绝不改变词的排名先后（因此贪心结果与温度无关）。** 下图上半部分对比了 `T = 0.5 / 1 / 2` 对这 6 个词的分布重塑，下半部分对照第 ④ 步的区间数轴抽签与加速卡真实执行的指数噪声法：

```wiki-diagram
file: sampling-fig-temp-and-axis
```

| 候选词 | 原始分数 | `T = 0.5` | `T = 1` | `T = 2` |
| --- | ---: | ---: | ---: | ---: |
| 猫 | `3` | `0.865` | `0.634` | `0.414` |
| 你 | `2` | `0.117` | `0.233` | `0.251` |
| 看 | `1` | `0.016` | `0.086` | `0.152` |
| 「。」 | `0` | `0.002` | `0.032` | `0.092` |
| 我 | `-1` | `0.0003` | `0.012` | `0.056` |
| 喜欢 | `-2` | `0.00004` | `0.004` | `0.034` |

`SamplingParams` 先检查正温度。如果 `0 < T < 0.01`，它会发出告警，把温度提高到 `0.01`，避免除以极小数引起数值问题。随后才用调整后的 `T < 1e-5` 判断是否走贪心路径。因此，合法输入中只有 `T = 0` 会跳过温度缩放，并自动关闭 `top_k`、`top_p` 和 `min_p`。

### ③ top-k 和 top-p：只留排在前面的词

**`top_k` 按最高分留前 $k$ 个词，`top_p` 从高到低累加概率，把刚好跨过 $p$ 的那一项也留下来；其余词置为 $-\infty$ 后重新归一。** 取 `T = 1`、`top_k = 3`、`top_p = 0.8` 按上游 PyTorch 先 `top_k` 重归一（$Z_k = 30.20$，保留集上猫 `0.665`、你 `0.245`）再判 `top_p` 手算（`top_p` 后 $Z_p = 27.48$；若按昇腾 `v0.30.0` 或上方直觉图的全词表 Softmax 分母 `31.71`，猫 `0.634 < 0.8`、猫+你 `0.867 >= 0.8`，此例仍留同两词，边界差异见[采样进阶](sampling-advanced.md#top-ktop-p-与-min_p静态门槛动态门槛与并列重归一差异)）：

| 候选词 | `top_k = 3` 重归一概率 | 累计概率（对比 $p = 0.8$） | `top_p = 0.8` 最终概率 |
| --- | --- | --- | --- |
| 猫 | $20.09 \div 30.20 \approx 0.665$ | `0.665 < 0.8`（继续） | $20.09 \div 27.48 \approx$ **`0.731`** |
| 你 | $7.39 \div 30.20 \approx 0.245$ | `0.665 + 0.245 = 0.910 >= 0.8`（留下） | $7.39 \div 27.48 \approx$ **`0.269`** |
| 看 | $2.72 \div 30.20 \approx 0.090$ | 前序已达 `0.8`（截掉） | `0` |

因为温度改变概率尖锐度，同样 `top_k = 3, top_p = 0.8` 换作 `T = 0.5` 时，单凭「猫」一项（`0.867`）就已跨过 `0.8`，只剩「猫」一词。三种截断的关闭值分别为 `top_k = 0`（或 `-1`）、`top_p = 1`、`min_p = 0`。

### ④ 按概率抽一个，和 greedy 对照

如上图左下所示，把留下的概率排在 `[0, 1]` 数轴上（猫 `[0, 0.731)`，你 `[0.731, 1)`），抽一个均匀随机数 `u` 落进哪段就选哪词（`u = 0.42 → 猫`，`u = 0.85 → 你`）。批处理时需区分单条贪心与整批贪心：只有整批全部请求均为贪心（`all_greedy`）才直接早退；只要混入 `1` 条随机请求，整批就须跑完随机管线，最后按每条请求各自的 `temperature` 逐行挑回结果。

## 真实实现怎样「按概率抽」？

**如上图右下所示，昇腾与上游 PyTorch 路径并不是在设备上查累计区间表，而是给每个词生成独立的指数分布随机数 $q_i \sim \text{Exp}(1)$，计算 $p_i \div q_i$ 后直接取 `argmax`。**

为什么绕开 `torch.multinomial`（PyTorch 内置的多项分布抽样函数）？在 NPU 上调用 `torch.multinomial` 往往触发设备到主机同步（CPU 被迫停等 NPU），而「$\max_i (p_i / q_i)$」在数学上严格等价于「$\min_i (q_i / p_i)$」，根据指数分布性质第 $i$ 项胜出的概率恰好等于 $p_i / \sum_j p_j$；被截掉的词 $p_i = 0$，绝不会胜出。

**全局 `--seed` 与请求 `seed` 控制两条独立随机流**：全局 `--seed` 在 Worker 启动时初始化并随所有不带种子的请求共享推进，因此到达顺序或合批变化都会改变拿到的随机数；请求自带有效 `seed`（`0` 有效，`-1` 视为未指定）时会使用独立发生器，但也只固定随机数起点——若并行归约或批次构成造成 logits 微小浮点差异，结果仍可能分叉（详见 [batch invariance](batch-invariance.md)）。

## 采样参数从哪来？

**每条请求的采样规则打包在 `SamplingParams` 中，在[API 入口](api-server-entry.md#怎么做从-json-到一串编号①-到-④)按「请求显式值 → 启动覆盖 `--override-generation-config` → 模型 `generation_config.json` → vLLM 中性默认」四级优先级定案，采样阶段只负责照单执行。**

vLLM 中性默认值为 `temperature = 1.0`、`top_p = 1.0`、`top_k = 0`、`min_p = 0.0` 且罚分全关；启动参数 `--generation-config` 默认为 `auto`，会从模型目录读取 `generation_config.json` 并提取其中常规采样默认项（`temperature`、`top_p`、`top_k`、`min_p`、`repetition_penalty`）替换服务默认（想强制回归中性默认须设 `--generation-config vllm`）。注意输出长度上限不走普通默认值覆盖表：最终 `max_tokens` 是对请求值、服务覆盖上限与剩余上下文预算取最小值 `min(...)` 硬封顶。以一组示意配置演示四级采样默认覆盖：

| 生效层级 | `temperature` | `top_p` | `top_k` |
| --- | ---: | ---: | ---: |
| 模型 `generation_config.json` | `0.6` | `0.95` | `20` |
| 启动 `--override-generation-config`（改 `temperature = 0.8`） | `0.8` | `0.95` | `20` |
| 请求只显式传 `top_p = 0.8`（其余省略） | **`0.8`** | **`0.8`** | **`20`** |

注意两点常见陷阱：请求若想关闭服务继承来的 `top_k / top_p`，必须**显式传入关闭值**（`0` / `1.0`）而非删掉字段；离线 Python 直接 `SamplingParams(...)` 不会经过 HTTP 合并层，如需继承模型默认应先调用 `llm.get_default_sampling_params()` 再新建覆盖对象（直接修改旧对象属性不会重跑校验与 `T = 0` 归一化）。

## 什么时候停下来？

**请求何时收笔，由「NPU 采样端屏蔽过早停止词」与「CPU 引擎端 `check_stop` 逐词判停」两步接力完成：**

1. **采样端先挡住过早停止**：若已生成 token 数尚未达到 `min_tokens`，采样前先把结束符（EOS，End of Sequence）与 `stop_token_ids` 的分数置为 $-\infty$，从选词源头禁止提前结束。
2. **引擎端逐枚检查停止闸门**：采样结果传回 Host CPU 侧的引擎核心（[EngineCore](vllm-engine-core.md)）后，`check_stop` 按顺序检查是否命中模型结束符（如 `Qwen3-8B` 的 `eos_token_id = 151645`）、请求指定的 `stop_token_ids`（命中记 `finish_reason = "stop"`），或已达 `max_tokens` / 模型总长度上限（命中记 `finish_reason = "length"`），再用 `min_tokens` 门槛控制后续的循环重复检测。
3. **前端进程判停止字符串**：请求传入的文本停止串（`stop`）必须等增量反分词器把编号还原成文字后才能比对，因此放在前端进程判断（见[流式输出](streaming-output.md#停止字符串先扣住结尾几个字)）。设置 `ignore_eos = true` 只屏蔽自动 EOS 判停，手工 `stop_token_ids`、`stop` 字符串与长度上限依然生效（见[请求收尾](request-teardown.md#停止文字停止编号和忽略-eos-怎样配合)）。

### 最少输出数怎样挡住提前结束

**`min_tokens` 限制的是「最早何时允许结束」，而不是强迫模型凑字数。** 已输出 token 数（不含提示词）未达门槛前，采样器把 EOS 与 `stop_token_ids` 分数屏蔽为 $-\infty$（贪心与 `ignore_eos` 同样受保护），满门槛后解除屏蔽；唯一例外是在与[结构化输出](structured-output.md)联用时，若屏蔽导致全行无合法候选，会恢复原本分数有限的停止词以免死锁。以 `min_tokens = 2, max_tokens = 4` 为例：

| 即将选择 | 已有输出数 | EOS / 停止编号能否参选 | 示意结果 |
| --- | --- | --- | --- |
| 第 1 个 token | `0`（`< 2`） | 屏蔽（$-\infty$） | 「猫」 |
| 第 2 个 token | `1`（`< 2`） | 仍屏蔽（$-\infty$） | 「。」 |
| 第 3 个 token | `2`（已达门槛） | 解除屏蔽 | 选中 EOS，结束生成 |

## 标准主干走读：Qwen3-8B 的 `[B, 151936]` 单 token 采样

**在 `v0.30.0` 主基线的 `Qwen3-8B`（词表 `151,936`，默认不启投机解码）上，每步为批次里 $B$ 条请求各自定下 `1` 个 `next_token_id`（交互演示见[模型探索 3D 第 16 步：Softmax 选词与 Decode 循环](#/model?view=play&step=16)），整条设备侧与主机侧闭环如下：**

```wiki-diagram
file: sampling-flow-qwen3
```

1. **拿到完整词表分数**：[`lm_head`](lm-head.md) 产出 `[B, 151936]` 的 `logits`（`TP = 1` 本地直出，`TP > 1` 经一次 All-Gather 拼齐，各卡完全一致）。
2. **可选语法掩码与惩罚缩放**：若带 JSON/正则结构化输出约束，先由 `apply_grammar_bitmask` 把非法词位置为 $-\infty$；再由 `AscendSampler` 施加重复/频率惩罚，并对随机路径除以 `temperature`。
3. **双路选词**：`T = 0` 直接 `argmax`；随机路径经 Top-k / Top-p 截断、Softmax 与指数噪声除法后 `argmax`，产出 `[B, 1]`。多卡 TP 共享同一起点全局随机流，各卡选出相同编号。
4. **仅 `output_rank` 单卡回传与 CPU 判停**：多卡下仅 `output_rank`（TP 内主卡）把 `[B, 1]` 传回 `EngineCore`（省去多余跨进程通信 IPC），由 CPU 侧 `check_stop` 依据 `eos_token_id = 151645`、`stop_token_ids` 与 `max_tokens` 决定继续下轮 Decode 还是释放 KV 块收尾。

> **架构扩展（多卡同步采样与投机解码验证）**：当服务开启 MTP（多 token 预测）等投机解码时，Decode 步每条请求不再只采 `1` 行，而是用多行分数依次验证草稿候选并在全通过时多采 `1` 枚。双机 TP8 下 `8` 卡各采一遍（同设 `--seed 1024`）留本地供 MTP 草拟、仅 `0` 号卡交回引擎及 `1+3` 验证明细已归档于 [GLM 词表进出与分段采样分册](glm-5-3-flash-mhc-and-moe.md#词表进出与分段采样154880-词表并行共享-lm_head-与-mtp-验证)（通用算法见[投机解码](speculative-decoding.md)）。

单轮选词到此走通。按顺读主线下一站进入 [Prefill 与 Decode](prefill.md)，拆清首轮并排预填充与后续逐词续写的分工（若按目录继续浏览模型结构与高阶变体，可接着看 [MoE](moe.md) 与[采样进阶](sampling-advanced.md)；全链路服务视图另见 [敲下回车之后](request-journey.md)）。

## 高阶采样、Beam、Logprobs 与生成式评分延伸导览

当基础 `temperature`、`top_k`、`top_p` 与停止条件不够用时，完整公式、反例与四版本边界集中在两篇专页：

- **白名单、禁词与分数偏置**：`allowed_token_ids`、`bad_words` 与 `logit_bias`（与投机解码互斥）见[白名单、禁词与分数偏置](sampling-advanced.md#白名单禁词与分数偏置改偏好-vs-删候选)。
- **三类重复惩罚、自定义处理器与 `min_p`**：执行顺序、批级状态同步与昇腾排序分岔见[三类重复惩罚](sampling-advanced.md#三类重复惩罚公式差别与小算例)、[自定义 LogitsProcessor](sampling-advanced.md#自定义-logitsprocessor批次状态同步与两阶段接入)与 [Top-k/Top-p/min_p 差异](sampling-advanced.md#top-ktop-p-与-min_p静态门槛动态门槛与并列重归一差异)。
- **思考预算、Logprobs、Beam Search 与昇腾快慢路径**：见[思考预算](sampling-advanced.md#思考预算thinking_token_budget怎样推动模型从思考转向回答)、[Logprobs 专题](sampling-advanced.md#logprobs-四模式扁平容器与指定编号查询)、[V1 外置 Beam Search](sampling-advanced.md#v1-外置-beam-search多路径扩展与含提示词长度惩罚)与[昇腾 NPU 采样快慢路径](sampling-advanced.md#昇腾-npu-采样快慢路径剖析v0300)。
- **生成式评分（`/generative_scoring`）**：见[Pooling 与非自回归](pooling-and-non-ar.md#生成式评分generative_scoring与-pooling-score-的边界及概率比较)。

## 采样参数校验与运行期边界核对

线上配置采样参数、排查输出随机性漂移或跨版本升级 MRV2 采样管线时，最易踩中的五条边界如下：

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **模型 `generation_config.json` 静默覆盖中性默认** | `--generation-config` 默认 `auto`，自动读取模型六项采样参数覆盖 vLLM 中性默认 | 请求省略 `top_p / top_k` 时意外继承模型截断；需中性默认时启动加 `--generation-config vllm`，或请求侧显式传关闭值 |
| **采样参数越界与 `0 < T < 0.01` 抬升** | `temperature` 须有限且在 `[0, 2]`、`top_p ∈ (0, 1]`、`top_k >= -1`、`min_p ∈ [0, 1]`、`0 <= min_tokens <= max_tokens` | 越界在入口直接抛 `VLLMValidationError` 拒绝；`0 < T < 0.01` 抬至 `0.01` 并打印告警（想贪心须精确传 `0`） |
| **混合批次破坏贪心早退** | 仅当整批全部请求均为贪心（`all_greedy`）才走 `argmax` 快路 | 只要混入 `1` 条随机请求，整批即失去全贪心早退；当批内同时启用 `top_k` 或 `top_p` 时还会触发全词表排序管线（两者均关闭时跳过排序） |
| **离线 Python 直接改属性不重跑校验** | 直接修改已有 `SamplingParams` 对象的 `.temperature` 等字段会绕过 `__post_init__` | 不会重置 `top_p / top_k` 或检查非法值；应基于 `llm.get_default_sampling_params()` 重新构造新对象 |
| **全局 `--seed` 32 位上限与 MRV2 迁移** | 全局 `--seed` 交由 NumPy 旧接口初始化，须落在 `[0, 2^32 - 1]`；`v0.34.0+` 物理删除旧代 MRV1（Model Runner V1）的 `vllm_ascend/sample/sampler.py`，统一收口至新一代 MRV2（Model Runner V2，`vllm-ascend` 设备侧模型运行器） | 越界种子启动即失败；升级 `v0.34.0+` 须移除任何直接引用旧 MRV1 `sample/sampler.py` 的外部代码 |

## 对照源码

### 怎么开

核心采样参数为逐请求 `SamplingParams` 字段（离线与在线均不放入 Ascend `additional_config`）[C7][C9]；启动级控制使用 `--generation-config`（默认 `auto`）、`--override-generation-config`（默认 `{}`）与全局 `--seed`（默认 `0`，须满足 `0 <= seed < 2^32`）[S3][C8]。在线 `/v1/chat/completions` 请求示例：

```json
{
  "model": "Qwen3-8B",
  "messages": [{"role": "user", "content": "用一句话描述一只正在休息的猫。"}],
  "max_completion_tokens": 64,
  "temperature": 0.8,
  "top_p": 0.8,
  "top_k": 20,
  "min_p": 0.0,
  "min_tokens": 16,
  "seed": 2026
}
```

### 会报什么错

- `VLLMValidationError`（`temperature must be in [0, 2]` / `must be non-negative` / `must be a finite number`、`top_p must be in (0, 1]`、`min_tokens must be less than or equal to ...`）：入口参数校验直接拒绝[C7]。
- `The min_p and logit_bias sampling parameters are not yet supported with speculative decoding.`：开启投机解码时同时传 `min_p > 1e-5` 或非空 `logit_bias` 被拒绝[C7]。

### 开销和什么时候别开

采样的主要开销是每步将 `[B, V]` 转 `FP32`；当批内启用 `top_k` 或 `top_p` 时，还会对十几万维全词表做排序截断（两者均关闭时可跳过排序）[D]。评测与确定性回归优先设 `temperature = 0` 并配合 [batch invariance](batch-invariance.md)；无需复现时避免给每条随机请求分配独立 `seed`（省去逐条填充设备发生器的额外调度）；无强制最短回复需求时保持 `min_tokens = 0`。

### 源码位置

- **上游采样、参数校验与停止判断**：`vllm/v1/sample/sampler.py`（`Sampler.sample`、`all_greedy` 与温度缩放）[C5]；`v1/sample/ops/topk_topp_sampler.py`（`top_k/top_p` 截断与指数噪声抽取）[C6]；`sampling_params.py`、`config/model.py` 与 `chat_completion/protocol.py`（默认值、`0.01` 抬升、四级覆盖与校验）[C7][C8]；`v1/core/sched/utils.py`、`logits_processor/builtin.py`、`detokenizer.py` 与 `multiproc_executor.py`（`check_stop`、`MinTokensLogitsProcessor`、增量反分词与 `output_rank` 单卡回传）[C10][C11]。
- **昇腾设备侧采样**：`vllm_ascend/sample/sampler.py`（`AscendSampler` 与 `random_sample` 指数噪声抽取）[C14] 及 `worker/model_runner_v1.py`（语法掩码后调用采样）[C15]。
- **论文与推导说明**：`Qwen3-8B` 生成配置[S1]、核采样与贪心退化分析（Holtzman 2020）[S2] 与 NumPy 种子上限[S3]；文中 6 词整数分数与温度/截断概率表为教学设定与公式推导[A][D]，不含实机 NPU 采样耗时实测[I]。
