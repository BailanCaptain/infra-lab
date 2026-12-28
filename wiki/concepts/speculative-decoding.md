---
id: speculative-decoding
title: Speculative decoding：先猜几个 token，再让主模型一次验完
type: feature
legacyAnchors:
  落到-glm-双机每步-1--3-个位置mtp-层连跑-3-遍: 落到-qwen3-与昇腾执行链预算图补齐与多组状态
  glm-双机上多条请求时补齐和陪跑跟着放大: 落到-qwen3-与昇腾执行链预算图补齐与多组状态
  混合注意力配自回归-mtp每步-1--3-个位置草稿层连跑-3-遍: 落到-qwen3-与昇腾执行链预算图补齐与多组状态
  多请求与双-dp-组并发图尺寸补齐和空闲组陪跑怎样放大: 落到-qwen3-与昇腾执行链预算图补齐与多组状态
  常见误解: 参数约束与并行联动核对
  生产边界与防坑速查表: 参数约束与并行联动核对
summary: >-
  Speculative decoding（投机解码）先用低成本草稿猜出后面 K 个候选 token，再由主模型一次前向并行验证 1 + K
  个位置：猜对的留下、首个分歧处改写主模型答案、其余作废。讲清贪心与拒绝采样保分布证明、三类草稿路线、被拒 KV 与递推状态收场、吞吐盈亏边界及昇腾执行链约束与开箱配置。
aliases:
  - Speculative Decoding
  - 投机解码
  - 推测解码
  - MTP
  - Multi-Token Prediction
  - EAGLE
  - EAGLE-3
  - ngram
  - suffix
  - Draft Model
  - 草稿模型
  - 草稿 token
  - draft token
  - 候选 token
  - bonus token
  - num_speculative_tokens
  - num-speculative-tokens
  - speculative_config
  - speculative-config
  - speculative_config.method
  - speculative-config.method
  - spec-method
  - speculative_config.model
  - speculative-config.model
  - spec-model
  - spec-tokens
  - speculative_config.enforce_eager
  - speculative-config.enforce-eager
  - 草稿 enforce_eager
  - 拒绝采样
  - rejection sampling
  - 接受率
  - prompt_lookup_min
  - prompt_lookup_max
  - suffix_decoding_max_tree_depth
  - suffix_decoding_max_cached_requests
  - suffix_decoding_max_spec_factor
  - suffix_decoding_min_token_prob
  - parallel_drafting
  - extract_hidden_states
  - use_heterogeneous_vocab
  - per_request_spec_decode_metrics
  - per-request-spec-decode-metrics
chapters:
  - '17'
order: 30
sources:
  - 'https://arxiv.org/abs/2211.17192'
  - 'https://arxiv.org/abs/2302.01318'
  - 'https://arxiv.org/abs/2401.15077v3'
  - 'https://arxiv.org/abs/2406.16858'
  - 'https://arxiv.org/abs/2503.01840'
  - 'https://docs.vllm.ai/en/latest/features/spec_decode/'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/speculative_decoding.md#L1-L85'
  - 'vllm@ced6857a:vllm/v1/sample/rejection_sampler.py#L719-L860'
  - 'vllm@ced6857a:vllm/v1/sample/rejection_sampler.py#L997-L1050'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L2391-L2417'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_manager.py#L370-L410'
  - 'vllm@ced6857a:vllm/config/speculative.py#L375-L540'
  - 'vllm@ced6857a:vllm/config/vllm.py#L588-L650'
  - 'vllm@62d4bc3c:vllm/config/vllm.py#L1031-L1050'
  - 'vllm@ced6857a:vllm/config/compilation.py#L1545-L1575'
  - 'vllm@62d4bc3c:vllm/config/observability.py#L52-L62'
  - 'vllm-ascend@c09d3e20:vllm_ascend/spec_decode/__init__.py#L41-L70'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/spec_decode/__init__.py#L25-L78'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1105-L1119'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1758-L1795'
  - 'vllm-ascend@c09d3e20:vllm_ascend/sample/rejection_sampler.py#L430-L465'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_v1.py#L632-L641'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L263-L272'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/gdn_attn_builder.py#L495-L520'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L344-L355'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: prefill
    kind: builds-on
    note: 在普通逐个生成的路径上多出候选起草与一次并行验证两段
  - to: kv-cache
    kind: builds-on
    note: 被拒位置写过的 KV 不擦除，靠退回已算位置后在下一步原地覆盖
  - to: sampling
    kind: builds-on
    note: 随机采样下的拒绝采样与补抽分布建立在主模型温度与概率分布之上
  - to: continuous-batching
    kind: builds-on
    note: 候选占用每步 token 预算，预算紧张时优先截短候选数而非推迟整条请求
contradicts: []
updated: '2026-12-12'
origin: direct
---

## Speculative decoding 是什么：先猜几个 token，再让主模型一次验完？

大模型生成回答，是一个 [token](token.md)（词元，模型读写文字的最小切分单位）接一个 token 往外吐的。这个逐词续写阶段叫 **Decode**（解码）：每一步把上一步刚定下的 token 送回模型，算出下一个。第 2 个 token 必须等第 1 个算完才知道，所以普通解码一步只能往前推进一格。

**Speculative decoding（投机解码）换了一条思路**：先用便宜得多的办法把后面 $K$ 个 token **猜**出来（称为**候选**或草稿，draft），再把「1 个已确定 token + $K$ 个候选」共 $1 + K$ 个位置一起交给大模型（**主模型**）做一次并行前向验证。主模型在每个位置都给出它认为的下一格答案，再从左往右和候选逐格核对：对上的留下；第一个对不上的位置改写主模型自己的答案；后面的候选全部作废。

先看一张立体拆解图建立物理直觉——左侧轻量草稿头（以 **MTP**，Multi-Token Prediction 多词预测头为例）猜出 `D1..D3`，中央主模型一次前向并排验完 `T0 + D1..D3` 共 $1 + K$ 格；右侧输出盘留下 2 枚蓝色通过词（`D1, D2`）加 1 枚陶红替代词（`RESAMPLED`），本轮共写下 3 个新输出 token：

```wiki-diagram
file: speculative-plate-mtp-cutaway
```

再拿具体词级算例，在下面的交互图里走一遍「并排验 $1 + K$ 格」如何错开一格比对。这里先按每步取最高分词的 **greedy**（贪心解码）讲解，随机采样下的概率接受规则见后文：

```wiki-diagram
file: speculative-decoding
```

图里为方便阅读把一个词当作一个 token：已确定的末词是「猫」，草稿猜后面是「坐 在 床」。主模型一次算 4 个位置，**每个位置预测的都是它后面那一格**：读到「猫」时预测下一格是「坐」，读到「猫 坐」时预测「在」，读到「猫 坐 在」时预测「垫子」。候选在输入里恰好晚一格出现，因此第 1 格的预测和第 1 个候选比、第 2 格和第 2 个比，依次错开一格。

前两个对上了；第 3 格主模型给出「垫子」，候选却猜了「床」，于是在位置 8 写下主模型的保底修正词「垫子」并就此停止。第 4 格的预测是读着错误的「床」算出来的，必须作废。本轮一共写下「坐 在 垫子」3 个 token（2 个通过的草稿词 + 1 个保底修正词；若 3 个草稿全对，第 4 格预测就会成为额外多送的 **bonus token** 奖励词）。随后草稿从「垫子」接着再猜 3 个，循环推进。

由此得出两条铁律：

- **候选只决定一轮能写下几个，写下什么永远由主模型做主。** 通过的候选本来就是主模型的答案；首个分歧处写下的也是主模型的答案。
- **每一轮至少写下 1 个 token，最多写下 $K + 1$ 个。** 哪怕第 1 个候选就猜错，第 1 格的预测照样有效，它就是不开投机时这一步本来会算出的词。

## 为什么需要它：让一次权重读取服务更多候选位置

主模型每步都要从显存读取**权重**（模型学到的参数矩阵，见[权重与矩阵乘](matmul-and-weights.md)）。普通 Decode 在低并发下每条请求只送进 1 行输入，读取整份权重只服务寥寥几行，硬件算力大量闲置在等显存搬运权重上。对于 [MoE](moe.md) 混合专家模型，每步读取的是本步激活专家的权重，而非全量专家。

只要算子能在批内复用已读入片上缓存的权重，把 1 个确定位置和 $K$ 个候选拼成 $1 + K$ 行一次乘完，就能摊薄权重读取代价。猜得越准，生成相同长度所需的总步数越少（下文以生成 `200` 个回答 token、`1` 步 Prefill 产出首词 + `199` 个 Decode 输出词、$K = 3$ 教学示意）：

$$\text{Steps}_{\text{best}} = 1 + \left\lceil \frac{199}{1 + K} \right\rceil = 1 + \left\lceil \frac{199}{4} \right\rceil = 51\text{ 步}$$

| 情景（`200` 词回答 = `1` 步 Prefill + `199` 后续词，示意，$K = 3$） | 每步 Decode 写下 token 数 | 总前向步数算式与结果 |
| --- | --- | --- |
| 不开投机解码 | 1 个 | $1 + 199 \div 1 = \mathbf{200\text{ 步}}$ |
| 每轮 3 个候选全对 | $3 + 1 = 4$ 个 | $1 + \lceil 199 \div 4 \rceil = \mathbf{51\text{ 步}}$（其中 Decode `50` 步） |
| 每轮第 1 个候选就错 | 1 个（仅主模型保底词） | $1 + 199 \div 1 = \mathbf{200\text{ 步}}$ |

步数虽不会比不开更多，但每一步都多出四项开销：**草稿自身计算**（自回归草稿要串行跑 $K$ 遍）、**主模型多算 $K$ 行**（高并发下算力吃紧，多出的行不再免费）、**猜错后的无效计算**，以及**多留显存槽位**（候选也要写 [KV cache](kv-cache.md) 键值缓存和递推状态）。它与多请求批处理的分工区别如下：

| 做法 | 一次读权重服务几行 | 这些行从哪来 |
| --- | --- | --- |
| 普通 Decode（1 条请求） | 1 行 | 这条请求最新的 1 个 token |
| 多条请求并发（[连续批处理](continuous-batching.md)） | 每条请求 1 行 | 不同的并发请求，各算各的 |
| Speculative decoding | 每条请求 $1 + K$ 行 | 同一条请求往后的 $K$ 个猜测 |

还要牢记单步之内的严格顺序：**先验证，再猜下一轮。** 草稿必须从本轮最后写下的确定 token（以及主模型本轮产出的隐藏状态）往后猜，因此一步 Decode 的真实顺序是「主模型前向 → 逐位接受 → 草稿起草下一轮」，本轮验证的是上一轮末尾猜出的候选。

下图把这一单步协议与状态回退落到引擎四部件上。左栏汇总贪心错位比对与四条状态收场速查梯；右栏沿 `Scheduler`、主模型前向、拒绝采样器与草稿器四条生命线，提前总览后文逐节拆开的概率拒绝采样、KV 原地覆写与递推层（KDA / Mamba）$K+1$ 选槽、草稿 `lookahead` 预留及昇腾融合注意力 $1+K \le 16$ 上限——首遍阅读先抓「**先验上轮草稿 → 再起草下轮 → 按拒绝数退回进度**」这条主线即可：

```wiki-diagram
file: speculative-decoding-fig-protocol-seq
```

## Greedy 验证与随机采样分开理解

上面的「一样就留、不同就停」只适用于 **greedy**（每步选最高分词）。开启随机采样（`temperature > 0`，按概率抽词，见[采样](sampling.md)）时，主模型在每一格给出的是一份**概率分布**，此时改用 **rejection sampling（拒绝采样）**，确保每一格最终输出各个词的概率分布**与主模型直接采样严格等价**。

记主模型在当前格给词 $x$ 的目标概率为 $p(x)$，草稿概率为 $q(x)$：

- **接受**：草稿抽到 $x$ 时，以 $\min(1,\; p(x) / q(x))$ 的概率留下它。只要主模型比草稿更看好 $x$（$p \ge q$），一定留下；没那么看好，就按比例留下。
- **补抽**：一旦被拒，从归一化残差分布 $\max(0,\; p - q)$ 里补抽一个词写在这一格并停止——这份分布只保留「主模型比草稿更看好」的概率质量。

用 3 个词的教学示意例子把概率流转算清楚（主模型 $p$：猫 `0.6`、你 `0.3`、看 `0.1`；草稿 $q$：猫 `0.8`、你 `0.1`、看 `0.1`）：

```wiki-diagram
file: speculative-fig-rejection-sampling
```

$$P_{\text{accept}}(x) = \min\!\left(1,\; \frac{p(x)}{q(x)}\right), \qquad p'(x) = \frac{\max(0,\; p(x) - q(x))}{\sum_y \max(0,\; p(y) - q(y))}$$

| 核算步骤（3 词教学示意） | 算式 | 结果 |
| --- | --- | --- |
| 草稿抽到「猫」时留下的概率 | $\min(1,\; 0.6 \div 0.8)$ | **0.75** |
| 这一格被拒的总概率 | $0.8 \times (1 - 0.75) + 0.1 \times 0 + 0.1 \times 0$ | **0.20** |
| 补抽分布 $\max(0, p - q)$ 归一化 | $(0,\; 0.2,\; 0) \to (0,\; 1,\; 0)$ | 补抽必出「你」 |
| 最终输出「猫 / 你 / 看」的总概率 | $0.8 \times 0.75$；$0.1 + 0.2$；$0.1$ | **0.6 / 0.3 / 0.1**（与 $p$ 严格相等） |

如果草稿本身采用贪心取词（$q(x) = 1$），规则进一步化简为：直接以主模型概率 $p(x)$ 留下候选，被拒时从去掉该候选词后的主模型分布里补抽。需要提醒的是，「输出分布严格不变」是数学结论；工程上批次变宽会改变浮点累加顺序，临界位置仍可能因末位舍入出现微弱分歧（见[批不变性](batch-invariance.md)）。

### block verify 和 entropy verify 还能套用无偏证明吗？

**不能。** 昇腾 `additional_config.rejection_sampler_config` 下的两个可选开关默认均关闭：`enable_entropy_verify`（熵阈值验证）依据主模型分布的不确定度放宽随机接受门槛；`enable_block_verify`（整块累积验证，仅存于 `v0.30.0` / `v0.32.0rc` 的 **MRV1** 第一代模型运行器中，自 `v0.34.0` 起开启直接报错）在 $K \ge 3$ 时按累积概率比找出最后一个通过的位置，把前面原本未通过的候选一并拉过关。两者直接改写了接受判法，都会拉偏输出分布（如上图下半区两词反例：A、B 目标概率各 `0.5`、草稿恒猜 A，在 $K=3$ 下 `block verify` 会将首词 A 的真实输出概率抬高至超过 `0.6733`），不能套用无偏等价结论。

## 候选从哪来：文本匹配、小模型，或复用主模型特征的预测头

草稿只管猜得快、猜得准。先看一张结构对照图，区分三类主流草稿路线的权重开销、串行结构与单层多步调用逻辑：

```wiki-diagram
file: speculative-fig-draft-families
```

1. **无草稿权重的文本匹配（`ngram`、`suffix`）**：直接从已有序列里找重复续写。`ngram` 只搜当前请求的提示词与已生成文本（配置 `prompt_lookup_min` / `prompt_lookup_max` 均省略时实际补成 `5`）；`suffix` 额外在主机内存维护跨请求历史响应后缀树（默认 `suffix_decoding_max_tree_depth=24`、最多缓存 `10,000` 条历史响应按先入先出淘汰，需配套 `arctic-inference` 依赖）。零草稿权重与零草稿 KV，在代码改写、抽取、固定模板场景尤佳；找不到匹配时自动退回普通 Decode。
2. **独立小模型（`draft_model`）与并行草稿（`parallel_drafting`）**：另挂一个小权重模型维护独立 KV cache。常规小模型自回归串行猜 $K$ 步；经过专门训练的并行草稿（如 **PARD**，并行自回归草稿模型）在未来位置填入掩码占位符，配合 `parallel_drafting=true` 一次前向吐出 $K$ 个候选（不能对普通自回归草稿硬开该开关）。另有一类块扩散并行草稿（**DFlash / DSpark**）见[下一站 DSpark 专页](dspark.md)。
3. **复用主模型隐藏特征（`mtp`、`eagle` / `eagle3`）**：不从头重读文本，而是把主模型刚算出的[隐藏向量](layers-and-hidden.md)加错位一位的确定词喂给超轻量预测头。**EAGLE-1** 回归主模型顶层特征；**EAGLE-2** 叠加置信度动态草稿树；**EAGLE-3** 取消特征回归约束，融合主模型低/中/高多层辅助隐藏特征并直接预测目标词，大幅提升多步接受长度。**MTP**（Multi-Token Prediction）则在训练期随主干联合训练预测层；如果模型只有 `1` 个预测层而设 $K = 3$，引擎会把这一层串行连跑 `3` 遍（结构层数与每轮调用次数是两回事）。

把三条模型级草稿路线并排对照，选型边界一目了然：

| 对比维度 | Draft Model（独立草稿小模型） | MTP（内置多词预测头） | EAGLE / EAGLE-3（特征级外挂头） |
| --- | --- | --- | --- |
| **草稿输入来源** | 从 token 文本独立自回归前向，维护独立 KV cache | 主模型隐藏向量 + 错位 token（常与主干共享词表头，也有 Gemma4 等独立 assistant 检查点例外） | 外挂超轻量预测头，复用主模型隐藏特征 + 错位 token（EAGLE-3 融合多层辅助特征） |
| **训练与配对约束** | 同词表小模型配对；`draft_tensor_parallel_size` 仅支持 `1` 或与主模型 TP 一致（`v0.30.0` MRV1 要求与主模型 TP 相同） | 主干预训练/后训练期联合训练，多随主模型同检查点加载 | 冻结主模型后单独训练轻量头，适合未原生带 MTP 的主干（如 `Qwen3-8B` / `Qwen3-30B-A3B`） |
| **显存与多步开销** | 额外占一份完整小模型权重与全层 KV | 仅增 `1` 或数层预测头权重与缓存；单层猜 $K$ 步时需串行跑 $K$ 遍 | 预测头极轻，EAGLE-3 取消特征回归后长步接受率更高 |
| **vLLM 对应方法名** | `draft_model` | `mtp`（兼容 `deepseek_mtp` 等旧名自动归一） | `eagle` / `eagle3` |

此外，配置容器还支持两项训练生态入口：`extract_hidden_states`（固定 $K = 1$，通过连接器导出 `[位置数, 提取层数, hidden_size]` 隐藏状态供训练草稿，**不是推理提速开关**）与 **Speculators** 短命令（识别草稿仓库配置中的主模型验证器 `verifier` 与草稿方法自动展开）。合法方法名清单中的 `mlp_speculator` 在昇腾工厂并无对应执行分支；且在 `v0.30.0` 下若手动切到新一代运行器 **MRV2**，仅支持 `extract_hidden_states`、`dspark`、`dflash`/`dflash2`、标准 `mtp` 与 `eagle`/`eagle3`（`ngram`、`suffix`、`draft_model`、`medusa` 仍走默认 MRV1，至 `v0.34.0` 才全面收敛到 MRV2 注册表）。

## 验证完，被拒的位置怎么收场

主模型并行验证 $1 + K$ 个位置时，已经顺手把这些位置的 KV 写进显存了。候选被拒后怎么善后？按层类型分为两种完全不同的机制：

- **标准按位置 KV（如 `Qwen3-8B` / `Qwen3-30B-A3B` 的 GQA）：不擦除，下一步原地覆盖。** 调度器排步时先乐观地把已算进度加上 $1 + K$；验证回来后，按 `num_rejected = num_draft_tokens - num_accepted` 把 `num_computed_tokens` 退回对应格数（异步调度同步扣减 `num_output_placeholders`）。下一步从退回后的位置号重新查[块表](block-table.md)写槽位，正好落回上一步被拒的那几格，旧内容自动被新词覆写。以「猫」在位置 5（此前 0–4 已算完）、$K = 3$ 接受 2 个为例：排步先记 $5 + 4 = 9$，位置 8 的「床」被拒后退回 $9 - 1 = 8$（有效 KV 历史止于位置 7「在」），下一步从位置 8 起写入「垫子」及新候选，直接覆盖旧槽位。注意**有效历史不等于可复用前缀块**：[Prefix caching](prefix-caching.md) 仅在已验证确定位置凑满整块（默认块长 `128` 时须满 `128` 格，如上例 `0..7` 共 `8` 格对应可登记满块数为 `0`）时登记复用，未验证草稿与当步尚未写 KV 的替换词绝不会提前登记暴露给其他请求。
- **线性注意力 / 递推状态层（如 KDA / Mamba）：无法按位置覆写，事先多留 $K + 1$ 份状态槽。** 递推状态被错误候选推过一步就无法倒推还原，因此引擎为每条请求准备 $K + 1$ 份状态槽记录每格推进后的状态（前方短卷积缓存也同步多留 $K$ 格），下一轮直接根据本轮接受的有效词数挑出最后一个有效位置的状态槽续算。
- **草稿自身的 KV 预留（lookahead）**：模型类草稿本身也要写候选缓存，调度器分配槽位时会在本步位置外额外预留 `num_lookahead_tokens`——标准 EAGLE / MTP / Draft Model 为 $K$ 格，块扩散 **DFlash** 因首格锚点占查询位需多留 $K + 1$ 格，文本匹配草稿（`ngram` / `suffix`）不跑模型则为 `0`。

```wiki-diagram
file: speculative-decoding-fig-budget-verify
```

上图把「按位置 KV 原地覆盖 vs 递推层 $K+1$ 选槽」与「昇腾融合注意力 `1 + K <= 16` 上限及图补齐放大效应」合在同一视图里。

## 为什么也可能变慢，以及日志里的“接受率”怎么读

设在前面候选均已通过的条件下，每格的条件接受概率均为 $\alpha$（且未触发提前停止），每轮猜 $K$ 个的期望产出与折合加速比（设开启后每步耗时是不开时的 $c_{\text{step}}$ 倍）为：

$$E[\text{tokens}] = \frac{1 - \alpha^{K+1}}{1 - \alpha}, \qquad \text{Speedup} = \frac{E[\text{tokens}]}{c_{\text{step}}}$$

| 接受率 $\alpha$（教学示意，$K = 3$，$c_{\text{step}} = 1.3$） | 每轮平均写下 token 数 | 折合加速比 |
| --- | --- | --- |
| $\alpha = 0.6$ | $(1 - 0.6^4) \div (1 - 0.6) \approx \mathbf{2.18\text{ 个}}$ | $2.18 \div 1.3 \approx \mathbf{1.68\text{ 倍}}$ |
| $\alpha = 0.2$ | $(1 - 0.2^4) \div (1 - 0.2) \approx \mathbf{1.25\text{ 个}}$ | $1.25 \div 1.3 \approx \mathbf{0.96\text{ 倍}}$（反比不开慢） |

因此「每步至少出 1 个词，最差也不会变慢」并不成立：高并发下权重访存已被多请求分摊、回答开放度高或温度高导致接受率偏低、$K$ 过大拉长串行起草、或计算图补齐放大空跑时，开启投机解码反而会变慢。本站 `Ascend 910B3` 真机基线档案目前尚未收录投机解码实测，上述表格仅为公式推导与教学示意；上线前务必在目标卡与真实业务分布下做开环 A/B 实跑验证（验收方法见[推理测量](inference-benchmarking.md)）。若想根据草稿置信度动态削减低收益尾部验证长度，请继续阅读下一站 [DSpark 动态验证预算](dspark.md)。

**读监控日志时务必区分三个计数**：验证总轮数 $R$、提出候选总数 $D$、接受候选总数 $A$（不含保底修正词和 bonus token）。草稿接受率是 $A / D$，而日志里的**平均接受长度（Mean Acceptance Length）**是 $1 + A / R$（计入了每轮保底的那 1 个词）：

- 例如 $K = 3$ 跑两轮（$R = 2, D = 6$），第 1 轮接受 `0` 个、第 2 轮接受 `2` 个（$A = 2$），则草稿接受率为 `33.3%`，平均接受长度为 `2.0` 个；第 1、2、3 位置按总轮数归一的接受占比为 `50% / 50% / 0%`，注意这不能直接当作条件接受率 $\alpha$（第 1 格通过的那一轮里，第 2 格条件接受率实为 `100%`）。
- 调度统计发生在处理结束符 **EOS**（End of Sequence）、停止词和长度截断之前，因此单轮验证产出数不等于最终发给客户端的流式字数。

## 落到 Qwen3 与昇腾执行链：预算、图补齐与多组状态

在 `v0.30.0` 标准基线（以 `Qwen3-8B` 单卡或 `Qwen3-30B-A3B` 多卡配 EAGLE-3 / ngram、$K = 3$ 为例）上，每条 Decode 请求每步宽度从 `1` 变为 $1 + K = 4$，直接牵动执行链上的六处协同规则：

1. **调度预算先砍候选，不推迟整条请求。** 调度器每步按总 token 预算先给请求分配额度，额度不够时优先截短本步送验的候选数，而不是把整条请求踢出本步。
2. **计算图（[ACLGraph](acl-graph.md)）尺寸按 $1 + K$ 凑整，补齐空跑同倍放大。** 录图档位会自动向上凑成 $1 + K$ 的整数倍（若最大档小于 $1 + K$ 启动直接报错）。在 `FULL_DECODE_ONLY` 下，只有全批均已有历史、在 `DCP` 或混合模型下已算完提示词、每条恰为 `uniform_decode_query_len`（即 $1 + K$ 格）且总数不超最大档（且多数据并行 **DP** 组全部整齐）时才满足 `uniform_decode` 并回放整图（常规非混合模型关闭 DCP 时，已有历史且宽度恰好一致的多位置续算批也可能满足 `uniform_decode`，并非一律退回 **eager mode**；非 MTP 投机验证时 `self.attn_state` 可为 `ChunkedPrefill`，但 `_build_attn_state` 返回的局部状态仍为 `SpecDecoding` 且 `with_prefill=False`）。与此同时，在按二次幂分档的录图阶梯下（默认档位表可能直接包含 `48` 等中间档），批次补齐（padding）也会放大 $1 + K$ 倍——例如 `12` 条 Decode 请求不开投机时 `12 → 16` 仅空跑 `4` 格，开启 $K = 3$ 后若下一档为 `64`，便变成 `48 → 64` 空跑 `16` 格；双 DP 组下空闲组或较小组也须按较大宽度对齐陪跑。
3. **昇腾融合注意力硬上限 $1 + K \le 16$。** 昇腾融合注意力算子（`npu_fused_infer_attention_score` 的 **TND 布局**，即 Token-Head-Dim，把同批变长序列首尾拍平拼接的三维张量排布）在 Decode 验证时单请求每轮最多处理 `16` 个位置，因此 $K$ 最大只能设到 `15`（超限启动断言失败）；开启投机解码后也不再走普通注意力里的 PagedAttention 算子分支。
4. **草稿量化自动继承主模型，多维并行存在显式边界。** 在昇腾平台，如果在 `speculative_config` 中显式设置 `quantization`，引擎会打告警并将其重置为 `None`，自动沿用主模型的量化方式。开启解码上下文并行（**DCP**，`decode_context_parallel_size > 1`）时，禁止同时使用动态投机表 `num_speculative_tokens_per_batch_size`（启动抛 `ValueError`）；多数据并行（**DP**，`data_parallel_size > 1`）下该动态表则会被静默关闭并退回静态 `num_speculative_tokens`。此外，在 [PD 分离](pd-disaggregation.md)部署下，官方建议混合 Mamba 模型（如 Qwen3.5 系列）让 P/D 节点配置相等的 `num_speculative_tokens`，其余模型则 P 节点设为 `1`、D 节点设 `>= 1`。
5. **与[异步调度](async-scheduling.md)及流水线并行（PP）的联动。** 默认自动判定下，`mtp` / `eagle` / `eagle3` / `dflash` / `dspark` / `draft_model` 与 GPU `ngram` 可保留异步调度（先按候选全接受乐观排下一步，结果回来再回退修正）；CPU `ngram` 或显式设置 `disable_padded_drafter_batch=true` 会使异步自动退回同步（且后者叠加 FULL 草稿图启动即报错）。此外，`v0.30.0` 默认 MRV1 下异步调度仅支持 `pp_size <= 1`，切至 MRV2 后方支持 `pp_size + 1` 并发批次。
6. **异构多组混合模型（如 GLM-5.3-Flash 双机 `1+3` MTP）特例。** 当模型同时混有 `34` 层 KDA 线性状态、`12` 层稀疏 MLA 潜向量并把单层 MTP 串行跑 `3` 遍（每步 `45 + 3 = 48` 层、满载 `32 × 4 = 128` 档、KDA 按有效输出数 `a - 1` 选状态槽及历史强制草稿 eager）时，完整推演明细已独立归档至 [GLM-5.3-Flash 分册三：MTP 自回归草拟](glm-5-3-flash-kv-and-mtp.md#mtp-自回归草拟异步占位销账与多词流式收尾)。

### 开箱启动配方（`v0.30.0` 主基线）

配置入口支持 `--speculative-config` JSON 字符串、短选项 **`-sc`** 及点号缩写（例如 `-sc.num_speculative_tokens=3`），也提供快捷选项 `--spec-method` / `--spec-model` / `--spec-tokens`（同一字段不可在 JSON 与快捷选项中重复传递）。若希望保留主模型的 ACLGraph 整图回放、仅单独关闭草稿侧计算图，可在配置中设置 **`speculative_config.enforce_eager`** 为 `true`。

**场景 A · 零额外权重入门（`Qwen3-8B` + `ngram` 文本匹配，适合代码改写与信息抽取）**

```bash
vllm serve /path/to/Qwen3-8B \
  --tensor-parallel-size 1 \
  --gpu-memory-utilization 0.85 \
  --speculative-config '{"method": "ngram", "num_speculative_tokens": 5, "prompt_lookup_max": 4}' \
  --per-request-spec-decode-metrics summary
```

- **为什么这样配**：`ngram` 不需要额外草稿权重和草稿 KV，单卡即可直接验证链路；`prompt_lookup_max: 4` 与 `num_speculative_tokens: 5` 复用官方推荐起步组合，`--per-request-spec-decode-metrics summary` 便于结合 `stream_options.include_usage=true` 查看每条请求的真实接受率（注意 CPU `ngram` 会自动退回同步调度）。

**场景 B · 特征级外挂头低延迟加速（`Qwen3-8B` + `eagle3`，显式给出 $K = 3$）**

```bash
vllm serve /path/to/Qwen3-8B \
  --tensor-parallel-size 1 \
  --gpu-memory-utilization 0.85 \
  --speculative-config '{"method": "eagle3", "model": "/path/to/Qwen3-8B-EAGLE3", "num_speculative_tokens": 3}' \
  --per-request-spec-decode-metrics summary
```

- **为什么这样配**：`Qwen3-8B` 原生不含内置 MTP 层，选用外挂 `eagle3` 草稿头可复用主模型多层隐藏特征并保留异步调度与 ACLGraph 整图回放；$K = 3$ 让单步宽度落在 `4`（远低于昇腾 `1 + K <= 16` 上限且图补齐代价温和）；JSON 入口与 `--spec-*` 快捷项不可混传同一字段。

## 参数约束与并行联动核对

| 边界项 / 常见配置项 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **静默失效 · 为草稿单独配 `speculative_config.quantization`** | 昇腾平台会自动忽略草稿独立量化项，打告警后重置为 `None` 并沿用主模型量化 | 不报错但静默回退主模型量化策略；勿依赖草稿独立量化配置 |
| **静默失效 · 在多 DP 组下配 `num_speculative_tokens_per_batch_size`** | `data_parallel_size > 1` 时上游自动禁用动态投机表并回退静态 `num_speculative_tokens` | 仅打日志告警、动态分档不生效；多 DP 下直接按静态 $K$ 调优 |
| **运行期/启动拦截 · DCP 叠加动态投机表** | `decode_context_parallel_size > 1` 且配置了 `num_speculative_tokens_per_batch_size` | 昇腾平台启动直接抛 `ValueError`；移除动态表或设 `decode_context_parallel_size=1` |
| **启动拦截 · 昇腾单轮宽度超过 `16`** | 昇腾融合注意力算子强制约束 `decode_threshold = 1 + K <= 16`（即 `K <= 15`） | `K >= 16` 启动触发 `AssertionError`；将 `num_speculative_tokens` 限制在 `1..15` |
| **启动拦截 · 用 `{}` 或 `K = 0` 关闭投机解码** | `speculative_config` 传空对象 `{}` 会触发构造校验；`K` 约束 `gt=0` | 直接抛 `ValueError`；关闭投机必须彻底移除 `--speculative-config` 及 `--spec-*` 快捷项 |
| **启动拦截 · JSON 与快捷参数重复传同一字段** | 同时在 `--speculative-config` 与 `--spec-method` / `--spec-model` / `--spec-tokens` 给同一字段（哪怕值相同） | 立即报 `ValueError`（`mutually exclusive`）；每个字段只保留一个入口 |
| **启动拦截 · 关草稿补齐却开 FULL 图模式** | `disable_padded_drafter_batch=true` 且草稿允许录 FULL 图 | 启动抛 `NotImplementedError`；需要草稿图时保持 `disable_padded_drafter_batch=false`（默认） |
| **启动拦截 · 误用 `use_heterogeneous_vocab` 或 `mlp_speculator`** | 昇腾 `v0.30.0` MRV1 独立草稿未接异词表映射且工厂无 `mlp_speculator` 分支 | 词表校验报错或 `Unknown speculative decoding method`；核对昇腾对应版本草稿支持矩阵再配 |
| **启动拦截 · 显式传 MTP 模型却省略 `K`** | 源码先判断 `K > 1` 打印复用提醒，后执行回填分支 | 触发 `None > 1` 的 `TypeError`；始终显式传入正整数 `num_speculative_tokens` |
| **可观测性遗漏 · 开请求级统计却看不到字段** | `--per-request-spec-decode-metrics`（`summary`/`detailed`）仅对 `n=1` 生效，流式需 `stream_options.include_usage=true` | 流式未带 `include_usage` 时响应里无 `metrics.speculative_decoding`；按需开启 usage 末帧 |

## 对照源码

### 源码位置

本节汇总 `v0.30.0` 主基线（`vllm@ced6857a` + `vllm-ascend@c09d3e20`）中对应拒绝采样、进度回退、录图对齐与昇腾平台守卫的入口（`v0.30.0` 到 `main` 的 MRV1→MRV2 注册表与 `enable_block_verify` 移除演进见上方版本切片）：

- **论文与官方文档**：原始投机解码与无偏拒绝采样证明见 Leviathan 等与 Chen 等论文[S1][S2]；EAGLE-1 / EAGLE-2 / EAGLE-3 特征级草稿与多层融合见三篇原论文[S3][S4][S5]；vLLM 上游配置指南与昇腾官方 `speculative_decoding.md`（含 PD 分离 `num_speculative_tokens` 与 `draft_tensor_parallel_size` 规则）见官方文档[S6][S7]。
- **验证内核、进度回退、预留槽位与录图对齐**：上游贪心/随机拒绝采样与残差补抽核位于 `rejection_sampler.py`[C8]；调度器 `num_rejected = num_draft_tokens - num_accepted` 回退 `num_computed_tokens` 与异步 `num_output_placeholders` 见 `scheduler.py`[C10]；`SpeculativeConfig` 参数容器、异步 PP 并发批上限与 `num_lookahead_tokens`（DFlash `K+1`）及多 DP 禁用动态投机表见 `speculative.py` 与 `vllm.py`[C12][C13]；录图尺寸按 `1 + K` 凑整见 `compilation.py`[C15]。
- **昇腾分派、平台守卫与硬件上限**：`v0.30.0` MRV1 与 MRV2 双轨分派分别位于 `vllm_ascend/spec_decode/__init__.py` 与 `worker/v2/spec_decode/__init__.py`[C17][C18]；草稿量化自动重置与 DCP 禁止动态投机表守卫位于 `platform.py`[C19][C20]；融合注意力 `decode_threshold <= 16` 断言见 `attention_v1.py` 与 `sfa_v1.py`[C22][C23]；昇腾可选 `enable_block_verify` / `enable_entropy_verify` 配置见 `ascend_config.py`[C25]。
- **口径与待核项**：`200` 词步数、3 词拒绝采样算例、$c_{\text{step}} = 1.3$ 盈亏表与 `12 → 16` / `48 → 64` 补齐对照均为教学设定与公式严格推导[A][D]；本站 `Ascend 910B3` 真机基线档案目前尚未收录投机解码实测，真实条件接受率、草稿单步耗时及开启前后 TTFT/TPOT 收益须在目标硬件上同负载实跑验证[I][!]。
