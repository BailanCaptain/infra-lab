---
id: sampling-advanced
title: 高阶采样、惩罚项、Beam Search 与 Logprobs：vLLM V1 采样流水线与昇腾快慢路径
type: concept
origin: direct
legacyAnchors:
  samplerforward-为什么严格区分不可保序与可保序: 同一排分数先加偏置还是先罚重复
  昇腾-npu-采样快慢路径剖析v0300: 昇腾-npu-采样快慢路径剖析
  常见误解: 采样参数校验与快路径核对
  生产边界与防坑速查表: 采样参数校验与快路径核对
summary: >-
  从六个候选词出发，看看改分顺序、截断和思考预算怎样改变下一词，再用对数概率比较束搜索的多条路径。
aliases:
  - 高阶采样
  - Beam Search
  - 束搜索
  - BeamSearchParams
  - min_p
  - min-p
  - presence_penalty
  - frequency_penalty
  - repetition_penalty
  - 重复惩罚
  - 频率惩罚
  - 存在惩罚
  - logit_bias
  - 分数偏置
  - allowed_token_ids
  - token 白名单
  - bad_words
  - 禁词
  - thinking_token_budget
  - 思考预算
  - logits_processors
  - LogitsContext
  - vllm_xargs
  - logprobs
  - top_logprobs
  - flat_logprobs
  - logprobs_mode
  - max_logprobs
  - logprob_token_ids
  - 对数概率
  - AscendSampler
  - AscendTopKTopPSampler
chapters:
  - '05'
order: 80
sources:
  - 'https://arxiv.org/abs/1904.09751'
  - 'https://arxiv.org/abs/2407.01082'
  - 'vllm@62d4bc3c:docs/features/custom_logitsprocs.md#L1-L130'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/logits_processor/interface.py#L64-L151'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/sampler.py#L42-L119'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/sampler.py#L131-L222'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/sampler.py#L223-L357'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/logit_bias.py#L20-L115'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/penalties.py#L26-L188'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/logit_bias.py#L190-L300'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/logits_processor/loader.py#L137-L208'
  - 'vllm@62d4bc3c:vllm/sampling_params.py#L325-L430'
  - 'vllm@62d4bc3c:vllm/sampling_params.py#L560-L773'
  - 'vllm@62d4bc3c:vllm/sampling_params.py#L809-L1200'
  - 'vllm@62d4bc3c:vllm/config/reasoning.py#L1-L125'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/thinking_budget.py#L22-L365'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/bad_words.py#L21-L98'
  - 'vllm@62d4bc3c:vllm/entrypoints/generate/beam_search/offline.py#L57-L211'
  - 'vllm@62d4bc3c:vllm/entrypoints/generate/beam_search/online.py#L33-L226'
  - 'vllm@62d4bc3c:vllm/entrypoints/generate/beam_search/utils.py#L140-L157'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/chat_completion/protocol.py#L709-L825'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/completion/protocol.py#L316-L435'
  - 'vllm@62d4bc3c:vllm/logprobs.py#L11-L209'
  - 'vllm@62d4bc3c:vllm/v1/sample/ops/topk_topp_sampler.py#L198-L268'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/bad_words.py#L102-L168'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/sample/apply_top_k_top_p.py#L1-L38'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/sample/penalties.py#L36-L164'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/sample/logprob.py#L111-L189'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/spec_decode/rejection_sampler.py#L207-L287'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/worker/patch_triton.py#L108-L150'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/_310p/worker/v2/sample/__init__.py#L4-L22'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/triton/sample/categorical_sample.py#L148-L306'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: sampling
    kind: builds-on
    note: 先掌握基础温度缩放、Softmax 与贪心解码概念，再深入高阶过滤、惩罚与昇腾快慢路径
  - to: lm-head
    kind: builds-on
    note: 采样器直接消费 lm_head 投影产出的全词表原始 logits 张量 [batch_size, vocab_size]
  - to: prefix-caching
    kind: builds-on
    note: V1 外置 Beam Search 每轮以 max_tokens=1 扩展候选束，极度依赖前缀缓存复用共同历史 KV
contradicts: []
updated: "2026-12-28"
---

基础的[采样入门](sampling.md)（也可在[模型探索 3D 沙盘](#/model)末尾直观查看输出头到选词的衔接）已经讲清了单个温度参数和贪心解码怎样工作。但在真实线上推理中，只调温度往往管不住模型：低温度容易陷入复读机死循环，高温度又会在低概率词上胡言乱语；评测和生成式打分任务需要拿回精确的候选对数概率（`Logprobs`，候选概率取自然对数）；而机器翻译或结构化摘要有时需要同时维护多条高概率候选路径。

**单步选词**关注这一行分数怎样改、哪些词还能参与抽样，以及输出的对数概率取自哪一步。**束搜索（Beam Search）**在入口层反复调用单步生成，比较多条候选路径的累计得分。先把一行分数跟到底，再看多条路径如何竞争。

## 同一排分数，先加偏置还是先罚重复？

「猫」原本得 `3` 分，给它加 `1` 分偏置，再施加 `2` 倍重复惩罚，结果是 `(3 + 1) / 2 = 2`。若先罚后加，就会得到 `2.5`。把两步调换，甚至可能让另一个词胜出。下面按 `Sampler` 的执行顺序拆开看。

```wiki-diagram
file: sampling-adv-fig-pipeline
```

`temperature < 1e-5` 判断的是 `SamplingParams` 预处理后的温度。合法的正温度若小于 `0.01` 会先升到 `0.01`。要走贪心分支，应显式传 `0`。这会影响下列处理步骤。

1. **改分**。文法掩码先于采样器生效。需要处理时，采样器复制一份 FP32 分数，先处理白名单、偏置与最少输出数，再施加三类重复惩罚，随后处理禁词和自定义规则。
2. **控制思考与候选范围**。思考预算用尽时，采样器抬高结束标记的分数。随后才做温度缩放、`min_p` 与 Top-k / Top-p 筛选。零温行跳过温度除法，前面的改分仍然有效。
3. **选词和记录**。昇腾 Triton 核按行选择贪心结果或随机样本。需要返回概率时，`raw` 模式读取采样器入口分数，`processed` 模式读取处理后的分数。两者都能记录本次选中的编号。

## 白名单、禁词与分数偏置：改偏好 vs 删候选

在温度缩放之前，请求可以用三种工具直接改写或屏蔽指定词的分数：**分数偏置调偏好，白名单与禁词删候选**。所有编号必须来自当前服务使用的分词器，不能把显示文字直接当编号或照抄其他模型的编号。

| 参数 | 请求交给它什么 | 每一步做什么 | 与 MTP / 投机解码兼容性 |
|---|---|---|---|
| `logit_bias`（分数偏置） | `token_id -> float` 映射 | 指定编号的 logit 加上对应值，不看历史次数；`-100` 也不是硬性禁用（若其余分数更低仍会胜出） | **不兼容**：开启 `speculative_config` 时任何非空映射（即便值全为 `0`）均被拒；设 `temperature=0` 也无法绕过 |
| `allowed_token_ids`（白名单） | 非空 `token_id` 列表 | 列表外一律置 $-\infty$，列表内保留原分；只限单步候选集，不约束多 token 顺序 | 兼容：MTP（多 token 预测投机解码）每条候选验证行套用白名单；但不约束草拟阶段提议 |
| `bad_words`（禁词） | 字符串列表，由服务分词 | 仅当本次**已生成输出**的末尾即将补齐禁用串时，才把该串的**最后一枚 token** 置 $-\infty$ | 兼容：MTP 验证时把前序候选暂接到输出历史后再做后缀匹配 |

沿用[采样入门](sampling.md)的 6 词示意分数（猫 `3`、你 `2`、看 `1`、「。」`0`、我 `-1`、喜欢 `-2`）：

- **分数偏置**：给猫 `-2`（变 `1`）、给你 `+0.5`（变 `2.5`），贪心采样立刻从猫改选你；随机路径还要再走温度、截断和 Softmax，因此 `+0.5` 不是“概率加 `0.5`”。
- **白名单**。只允许猫和你时，其余四项都被屏蔽。`T=1` 时猫约占 `0.731`，你约占 `0.269`。白名单只存允许的编号，不会缩小输出头的词表宽度。
- **禁词的分词与匹配边界**：服务对每个禁词做两次不带特殊标记的分词——去前导空白后直接编码，以及前面补 1 个空格再编码（仅在首编号不同且长度相同时保留空格变体）。若禁「喜欢猫」（两枚 token），生成「喜欢」时尚不拦截，直到末尾已有「喜欢」才屏蔽下一枚「猫」；单 token 禁词则每步屏蔽。匹配**不跨提示词与输出边界**，也不做大小写或同义词审查。
- **多限制叠加冲突**：执行顺序是白名单 → 偏置 → 最少长度 → 罚分 → 禁词。$-\infty$ 加任何有限偏置仍是 $-\infty$，正偏置救不回被屏蔽的词；偏置改变正负号还会影响后续 `repetition_penalty` 的乘/除分支。若白名单、禁词、`min_tokens` 或结构化输出交集为空（全 $-\infty$），或白名单未放行 EOS，生成会异常退化或一直跑满 `max_tokens`（注：`LogitBiasState` 与结构化输出联用时，若屏蔽停止词导致全行无合法候选，会临时放行原本分数有限的停止词以避开死锁）。

## 三类重复惩罚：公式差别与小算例

为了防止模型反复吐出同一个词，vLLM 严格按 **`repetition_penalty` → `frequency_penalty` → `presence_penalty`** 顺序施加三种惩罚（按 token 编号统计，不判语义重复，也不修改权重）。设某词原始打分为 $z_v$，提示词出现掩码为 $m^{\text{prompt}}_v \in \{0, 1\}$；在已生成输出中出现次数为 $c^{\text{out}}_v \ge 0$，出现掩码为 $m^{\text{out}}_v = \mathbb{I}(c^{\text{out}}_v > 0)$：

$$z'_v = \begin{cases} z_v / \alpha_{\text{rep}}, & z_v > 0,\text{已出现} \\ z_v \cdot \alpha_{\text{rep}}, & z_v \le 0,\text{已出现} \\ z_v, & \text{未出现} \end{cases}$$

$$z''_v = z'_v - \beta_{\text{freq}} \cdot c^{\text{out}}_v - \beta_{\text{pres}} \cdot m^{\text{out}}_v$$

用一组示意数验证先后顺序为何不可颠倒：设提示词含「我 喜欢 看」，已生成输出为「猫 。 猫 我 喜欢」（猫出现 `2` 次，其余已输出词各 `1` 次，看仅在提示词，你未出现），启用 $\alpha_{\text{rep}} = 2$、$\beta_{\text{freq}} = 0.5$、$\beta_{\text{pres}} = 0.5$：

| 候选词与原始打分（示意） | `repetition_penalty`（$\alpha=2$） | `frequency_penalty`（$\beta=0.5$） | `presence_penalty`（$\beta=0.5$） | 最终打分 $z''$ | 关键边界 |
|---|---|---|---|---|---|
| 猫（$z=+3$，输出 `2` 次） | $3 \div 2 = +1.5$ | $-0.5 \times 2 = -1.0$ | $-0.5 \times 1 = -0.5$ | **$0.0$** | 若颠倒顺序先扣再除会错算成 $(3-1.5)\div 2 = 0.75$ |
| 我（$z=-1$，输出 `1` 次） | $-1 \times 2 = -2.0$ | $-0.5 \times 1 = -0.5$ | $-0.5 \times 1 = -0.5$ | **$-3.0$** | 负分必须乘 $\alpha$，除以 $>1$ 反而抬高分数 |
| 「。」（$z=0$，输出 `1` 次） | $0 \times 2 = 0.0$ | $-0.5 \times 1 = -0.5$ | $-0.5 \times 1 = -0.5$ | **$-1.0$** | 零分经 `repetition` 仍为零 |
| 看（$z=+1$，仅在提示词） | $1 \div 2 = +0.5$ | $0$ | $0$ | **$+0.5$** | 仅 `repetition` 计入提示词（含多轮对话中的历史 assistant 轮） |
| 你（$z=+2$，两处均未出现） | $+2.0$ | $0$ | $0$ | **$+2.0$** | 相对胜出，打破贪心复读循环 |

下图把五词在 `[-3, +3]` 数轴上的位移，以及下文自定义处理器面临的连续批次行重排画在一起：

```wiki-diagram
file: sampling-adv-fig-penalties-shift
```

工程边界：`presence_penalty` 与 `frequency_penalty` 取负值（$[-2, 0)$）、`repetition_penalty` 取 $(0, 1)$ 时反过来**鼓励重复**；**不能用 `0` 关闭 `repetition_penalty`**（关闭值为 `1.0`）。在 MTP / 投机解码验证中，验证第 1、2、3 个候选时须把前序候选暂接到输出历史（例如已有 `[猫]`、候选 `[猫, 你, 看]`，三行依次按 `[猫]`、`[猫, 猫]`、`[猫, 猫, 你]` 计数，未接受候选不会提前成为正式输出）。

## 自定义 `LogitsProcessor`：批次状态同步与两阶段接入

自定义处理器继承 `vllm.v1.worker.gpu.sample.logits_processor.LogitsProcessor`。接入时要同时回答两个问题。请求以后可能排到另一行，怎样找回它的状态？批里不是每条请求都需要这条规则，怎样只改目标行？

- **请求入批时**。先用 `validate_params` 检查参数，再在 `add_request(req_idx, sampling_params)` 里初始化请求槽。槽可以复用，必须清除上一位请求留下的状态。需要传到设备的改动在 `apply_staged_writes()` 中提交。
- **每步改分时**。`apply(logits, ctx)` 收到整个批次。图中 `[A, B, C, D]` 变成 `[B, E, D]` 后，B 从第 2 行移到第 1 行。用 `ctx.expanded_idx_mapping` 查请求槽，就不会把 A 的设置套给 B。自定义处理器在禁词之后、思考预算之前执行，须保留文法已经屏蔽的位置。
- **加载边界**。加载器先处理 `vllm.logits_processors` 插件，再处理显式注册的类。池化不走选词流程，显式配置自定义处理器会报错。

## Top-k、Top-p 与 `min_p`：静态门槛、动态门槛与并列/重归一差异

温度缩放后，为砍掉长尾噪声词，采样器严格按 **`min_p` → `top_k` → `top_p`** 顺序过滤，把落选位置的 logits 原地置为 $-\infty$。三项关闭值分别为 `min_p=0`、`top_k=0` 或 `-1`、`top_p=1`；当 `top_k > vocab_size` 时，输入批次路径按词表大小截断。

- **`min_p`（相对峰值门槛）**：按概率理解，先找出本步最高概率 $p_{\max} = \max_v p_v$，凡 $p_v < \text{min\_p} \cdot p_{\max}$ 的候选一律剔除。分布尖峰时（如 $p_{\max} = 0.90$、$\text{min\_p} = 0.1$）门槛拉高到 `0.09` 迅速收紧；分布平坦时（$p_{\max} = 0.20$）门槛放宽到 `0.02` 保留多样性。因 $p_{\max} \ge \text{min\_p} \cdot p_{\max}$，最高分项不会被 `min_p` 屏蔽。**投机解码限制**：在 `v0.34.0` 中，非贪心且归一化后的有效 `min_p > 1e-5` 时与 `speculative_config` 互斥被拒（贪心请求 `temperature=0` 会先将合法 `min_p` 归零再进检查，因此 `temperature=0, min_p=0.1` 放行，而非法 `min_p=1.1` 在归零前就会报错）。
- **`top_k`（固定名次门槛与同分并列）**：只保留最高的前 $k$ 档。上游 PyTorch 排序掩码路径以第 $k$ 大分数为门槛，仅屏蔽**严格低于**门槛的词。若示意分数为 `[5, 4, 4, 1]` 且 `k=2`，并列的两项 `4` 会一并保留（共留 `3` 项）。
- **`top_p` 与重归一**。PyTorch 参考路径先把落选的分数置为负无穷，再对剩下的词做 Softmax。若误用整张词表作分母，得到的候选数可能不同。

用 6 词分数（猫 `3`、你 `2`、看 `1`、「。」`0`、我 `-1`、喜欢 `-2`），取 `T=1, k=2, p=0.7`。图中第二条轨道是故意算错分母的反例。

```wiki-diagram
file: sampling-adv-fig-topk-topp-renorm
```

| 排序实现路径 | 判断 `top_p=0.7` 时「猫」的概率 | 过门槛保留的候选 | 最终抽取分布 |
|---|---:|---|---|
| 上游 PyTorch（`top_k` 后重归一） | `0.731` | 猫一项已达 `0.7` | **猫 `1.0`** |
| 反例（误用过滤前的全词表分母） | `0.634` | 猫 + 你（累计 `0.867`） | **猫 `0.731`，你 `0.269`** |

## 思考预算（`thinking_token_budget`）：怎样推动模型从思考转向回答？

`thinking_token_budget` 是面向推理模型的逐请求顶层字段（Chat / Completions / `SamplingParams` 均支持），默认 `None`。HTTP 省略、`null` 或 `-1` 表示不限制，非负整数有效（含 `0`），用于限制**思考段最多继续生成多少 token**。它与 `max_tokens`（到达直接截断整条请求）、模板 `reasoning_effort`（提示模型少思考）以及流式隐藏思考字段（仅改返回格式，见[流式输出](streaming-output.md#隐藏思考少思考和不思考是同一个开关吗)）分属不同层次。

- **机制与预算计数**：服务需通过 `--reasoning-parser` 或 `--reasoning-config`（指定 `reasoning_start_str` / `reasoning_end_str`，由服务分词）建立起止边界。若提示词已带未闭合的思考段，开始标记后的已有位置也计入预算。一旦模型未提前结束且用满预算，采样器会在重复惩罚**之后**、温度缩放**之前**，按结束串的 token 序列逐枚抬高对应分数（结束串可含过渡文字，不是发 EOS 或前端截断），迫使模型闭合思考并进入正文回答。
- **总长度预留与约束边界**：设预算为 `4` 枚、结束标记占 `2` 枚；若把 `max_tokens` 也设成 `4`，请求会先因长度截断，连结束标记都写不完，更无答案空间。总输出上限必须覆盖「预算 + 结束标记 + 答案」。强制改分不能与白名单或结构化输出禁止结束编号相冲突；`thinking_token_budget=0` 也不等价于模型模板的 `enable_thinking=false`。投机验证还要把前面的候选位置计入，避免一步越过预算。

## Logprobs 四模式、扁平容器与指定编号查询

```wiki-diagram
file: sampling-adv-fig-beam-logprobs
```

对数概率是条件概率 $p$ 的自然对数 $\ln(p) \le 0$，越接近 `0` 概率越高，取 $\exp(\text{logprob})$ 可还原概率。沿用 6 词示意，同一枚「猫」在不同抓取口径下的数值完全不同：原始分布 $p \approx 0.634$ 对应 $\ln(0.634) \approx -0.456$；经 $T=1, k=3, p=0.8$ 截断后的分布 $p \approx 0.731$ 对应 $\ln(0.731) \approx -0.313$。只返回前 $k$ 名时它们之和通常小于 `1`，不可直接再归一冒充全词表概率。整句累计对数概率等价于各步条件概率连乘，既不是事实正确率，也不能直接作为不同长度回答的公平评分。

- **四种服务级模式（`--logprobs-mode`）**：`raw_logprobs`（默认）在采样器入口抓取，早于罚分、温度与截断；`processed_logprobs` 抓取处理后分布（纯贪心路径不做随机温度与截断，不会把所选词强变成概率 `1`）。`raw_logits` 与 `processed_logits` 返回未归一化打分，可为正数，不可取 $\exp$ 当概率，但内部字段名仍叫 `logprob` 且累计字段仍直接相加。HTTP 普通返回会把低于 `-9999` 的值（含 $-\infty$）夹到 `-9999`。提示词的 `prompt_logprobs` 见 [Prefill](prefill.md#提示词已经给定为什么还要算它的概率)。
- **前 $k$ 名 vs 指定编号（`logprob_token_ids`）**：在引擎内部结果字典里请求前 $k$ 名时，若实际抽中的词不在前 $k$ 名里也会一并附上，因此至多返回 $k+1$ 个不同编号；而在 HTTP Chat 响应中，`top_logprobs` 数组最多返回 $k$ 项（实际抽中的词单独放在外层 `token` / `logprob` 字段中）。逐请求设 `0` 仍记录所选词、仅 `None`/`false` 关闭；请求级传 `-1` 在协议上合法（Chat 需同时设 `logprobs=true`）并按全词表大小参与校验，在默认 `--max-logprobs 20` 下会被容量上限拒绝，仅当服务启动时显式放宽 `--max-logprobs -1` 才允许返回全词表。传入 `logprob_token_ids`（最多 `128` 项，`0 <= id < vocab_size`）走 `compute_topk_scores` 定向采集，只观察这些编号而不限制生成；返回的指定编号顺序不能当成真实词表排名。
- **容器与 HTTP 格式**：Python 开启 `flat_logprobs=True`（HTTP 未暴露）时，改用 `FlatLogprobs` 把 `token_ids`、`logprobs`、`ranks`、`decoded_tokens` 存在四条连续数组里，按半开区间 `[start_indices[i], end_indices[i])` 定位每步以降低 Python 小对象垃圾回收（**GC**）开销（所选词命中前 $k$ 时底层数组存两份，按索引取字典时合并）。HTTP Chat 在 `choices[i].logprobs.content` 逐 token 返回 `token / logprob / bytes / top_logprobs`（`bytes` 为 UTF-8）；Completion 返回 `tokens / token_logprobs / top_logprobs / text_offset` 四条并行列表。带 `return_tokens_as_token_ids=true` 可用 `token_id:<id>` 避免同名文本键合并。
- **投机解码**。目标模型验证草稿时会用到多行打分。上游拒绝采样器也把 `logprob_token_ids_state` 传给 `compute_topk_scores`。分析时应按最终接受的输出位置对齐，不能把草稿的接受率当成目标模型给某个词的概率。

## V1 外置 Beam Search：多路径扩展与含提示词长度惩罚

为不让束搜索状态污染连续批处理引擎，vLLM V1 把 **Beam Search（束搜索）**移至入口层（`BeamSearchOfflineMixin` / 在线 `beam_search`）。每步把活跃的 $W$ 条候选束当成普通请求，下发 `SamplingParams(max_tokens=1, logprobs=2 * beam_width)`；拿回每条束概率最高的 $2W$ 个后续词后在宿主机（Host）侧展开、累加对数概率并剪枝，只留前 $W$ 条进入下一轮（已结束候选另存，最终一起比对）。

```wiki-diagram
file: sampling-beam-search
```

用宽度 $W=2$ 的两步示意说明为何它不同于随机多样本：第 1 步保留 A（`0.6`）与 B（`0.4`）；第 2 步 A 后接 C/D 的条件概率为 `0.4 / 0.35`，B 后接 C/D 为 `0.9 / 0.05`。按联合概率筛选：B→C（`0.4×0.9=0.36`）与 A→C（`0.6×0.4=0.24`）留存，A→D（`0.21`）与 B→D（`0.02`）剪枝。首步落后的 B 可以在次步反超，保留的两条束也可来自同一父束；但被剪枝的路径永不回头，故不保证全局最优。

**长度惩罚分母包含提示词长度**：对比不同长度候选时，vLLM 按如下公式打分（与前文修改 logits 的三类重复惩罚完全无关）：

$$\text{score}(y) = \frac{\sum_{t} \log p(y_t \mid x, y_{<t})}{\max(L_{\text{eff}}, 1)^{\,\gamma}}, \qquad L_{\text{eff}} = \begin{cases} |x| + |y| - 1, & y_{\text{last}} = \text{EOS} \\ |x| + |y|, & \text{否则} \end{cases}$$

其中 $\gamma$ 为 `length_penalty`：**分子只累加已生成部分的对数概率，分母却使用包含提示词 $|x|$ 在内的完整编号长度**（且带 $\max(\cdot, 1)$ 防除零）。设提示词长 `4`、$\gamma=1$：候选 A 新增 `2` 枚（扣末 EOS 后）累计 `-2`，得分为 $-2 \div (4+2) \approx \mathbf{-0.3333}$；候选 B 新增 `4` 枚累计 `-3`，得分为 $-3 \div (4+4) = -0.375$，A 排前。若误用仅新增长度当分母，会错算成 A `-1` vs B `-0.75` 导致排序翻转。

**在线 HTTP 与离线 Python 的关键差异**：

- **参数与解码**：离线用 `BeamSearchParams(beam_width, max_tokens)`，默认 `temperature=0`、`length_penalty=1.0`、`ignore_eos=False`，返回 `text` 包含提示词全文。HTTP 在 Chat/Completions 传 `use_beam_search=true`，由 **`n` 充当 `beam_width`**（默认 `1`），温度继承请求或模型默认（不套 Python 的 `0`），只传递 beam 相关字段（`top_k`/`top_p`/罚分/`structured_outputs` 不进入搜索），返回文本仅解码新增部分。
- **流式、文法与缓存**：HTTP Completion 拒绝 `use_beam_search=true` + `stream=true`；Chat **SSE**（Server-Sent Events，服务端推送事件流）正常到搜索完全结束才交出结果；独立 Chat render 也拒绝 beam。离线 beam 支持逐束重建文法状态并过滤候选（合法集合过大时仅过滤已返回候选，带 CPU 开销），但不扩展至 HTTP。因 $W$ 条束共享完整提示词与长前缀，必须配合[前缀缓存（APC）](prefix-caching.md)避免每步重算 Prefill。

## 昇腾 NPU 采样快慢路径剖析

在 `v0.34.0` 上，先看设备是否支持融合截断，再看采样核怎样在保留的候选中选出一个编号。下面按启用了 Triton 补丁的常规路径走读，并单列 `310P` 的截断实现。

| 采样环节 | 昇腾实现 | 核对要点 |
|---|---|---|
| **三类惩罚** | `_penalties_kernel` 先按正负号处理重复惩罚，再扣频次罚分和出现罚分 | 提示词影响重复惩罚，另外两项只看输出历史 |
| **Top-k / Top-p** | 支持 `NPU_TOP_K_TOP_P` 的设备可调用 `torch_npu.npu_top_k_top_p` | 基线 `310P` 使用上游 PyTorch 参考实现，先做 Top-k 再用保留集归一化 |
| **选词** | `categorical_sample` 对随机行按块累计权重，用一个随机落点逐级找到词；贪心行取最大值 | 请求种子和位置共同决定随机数。不能仅凭上游调用名 `gumbel_sample` 推断实际设备算法 |

## 采样参数校验与快路径核对

线上组合使用高阶采样参数、投机解码、Logprobs、Beam Search 与昇腾快路径时，以下六类校验与退化陷阱最需要前置核对：

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
|---|---|---|
| **惩罚参数范围与关闭值混淆** | `presence_penalty` / `frequency_penalty` 超出 `[-2, 2]`；`repetition_penalty <= 0`（误传 `0` 关闭）或非有限数 | 入口校验直接报错；关闭 `repetition_penalty` 必须传 `1.0`（HTTP 省略会先继承 `generation_config.json`） |
| **投机解码与请求参数** | 基线拒绝有效 `min_p > 1e-5` 或非空 `logit_bias`，包括值全为零的映射 | 校验失败时先检查归一化后的采样参数 |
| **白名单 / 禁词 / 偏置校验越界** | 非整数偏置键、越界 token ID、`allowed_token_ids=[]`、`bad_words` 含空串或超 `VLLM_MAX_NUM_BAD_WORDS`（默认 `128`） | 报 `out-of-vocab token ids`、`allowed_token_ids is not None and empty!` 或 `Too many bad words`；先用 `/tokenize` 核对单枚编号 |
| **Logprobs 与 Beam 上限** | Chat 的 `top_logprobs` 要求 `logprobs=true`，指定编号最多 `128` 项 | 束搜索每步申请 `2 * beam_width` 项，注意服务的 `max_logprobs` 上限 |
| **请求槽被复用** | `add_request` 未重置旧状态，或在 `apply` 中把行号当请求槽 | 用新请求替换批内首项，检查无关行的分数是否被改写 |
| **Beam Search 入口组合限制** | 传入预计算嵌入、开启水印、Completion `stream=true` 或独立 Chat render 配合 `use_beam_search=true` | 抛 `NotImplementedError` 或参数拒绝；Completion 流式与 HTTP beam 文法均不支持 |

## 对照源码

### 怎么开

- **三类惩罚（逐请求顶层字段，不放进 Ascend `additional_config`）**：`presence_penalty` 与 `frequency_penalty` 默认 `0.0`、范围 `[-2, 2]`；`repetition_penalty` 默认 `1.0`、须为有限正数（普通 HTTP 省略/null 先继承服务生成默认，显式 `1.0` 才覆盖关闭；兼容 SDK 放 `extra_body`）[C12]。
- **偏置、白名单与禁词**：`logit_bias`（HTTP 键为整数字符串，`from_optional` 自动转整数并截到 `[-100, 100]`；直接构造 `SamplingParams` 用整数键不截断）；`allowed_token_ids`（非空整数列表，`None`/`null` 关闭）；`bad_words`（字符串列表，`[]` 关闭，受 `VLLM_MAX_NUM_BAD_WORDS` 默认 `128` 限制）。先用 `/tokenize`（`add_special_tokens=false`）确认单枚 token 编号[C13]。
- **自定义 `LogitsProcessor`**：启动时通过 CLI `--logits-processors your.module:YourProcessor`、Python `logits_processors=[YourProcessor]` 或安装声明 `vllm.logits_processors` entry point 的插件加载；单条请求用 HTTP `vllm_xargs` 或 `SamplingParams(extra_args=...)` 传参[S3]。
- **思考预算**：服务侧配置 `--reasoning-parser` 与/或 `--reasoning-config`（`reasoning_start_str` / `reasoning_end_str`）；请求顶层传 `"thinking_token_budget": 32` 与足够的 `"max_completion_tokens": 256`[C16]。
- **Logprobs 参数与 Beam Search**：服务级设 `--logprobs-mode`（默认 `raw_logprobs`）与 `--max-logprobs`（默认 `20`，`-1` 放宽到词表大小）。Chat 传 `logprobs: true` + `top_logprobs: k`；Python 另支持 `logprob_token_ids`（最多 `128` 项）与 `flat_logprobs=True`[C5][C23]。离线 Beam 用 `LLM.beam_search(prompts, BeamSearchParams(beam_width=4, max_tokens=128))`；HTTP 传 `use_beam_search=true` 与 `n=4`[C18]。
- **昇腾截断**。检查 `NPU_TOP_K_TOP_P` 硬件能力和 `310P` 的采样入口。[C26][C31]

### 源码位置

- **示意与推导**。核采样和 `min_p` 的依据见 [S1][S2]。六词词表、罚分位移、分母反例及两步束搜索按示意分数推导。[A][D]
- **单步采样**。`Sampler` 初始化处理器列表，`apply_sampling_params` 执行改分与筛选，`compute_topk_scores` 按模式取分。[C5][C7][C6][C28] 自定义接口和加载顺序见 [C4][C11]，投机校验与指定编号采集见 [C14][C29]。
- **昇腾算子替换**。`patch_triton` 绑定惩罚核、Top-k / Top-p 过滤与 `categorical_sample`。[C30] 三种罚分依次应用，抽样核按块求累计权重。[C27][C32]
