---
id: lm-head
title: lm_head：把最后的隐藏向量变成每个 token 的分数
type: concept
legacyAnchors:
  放到-glm-双机154880-个词的分数怎样算出来: 放到标准模型qwen3-8b-的末层归一化词表切分与出口流转
  复杂异构实战对照: 放到标准模型qwen3-8b-的末层归一化词表切分与出口流转
  输出评分扩展双机-tp8-分段打分与-mtp-共享输出头: 放到标准模型qwen3-8b-的末层归一化词表切分与出口流转
  两个默认关着的开关: 出口通信变体与架构扩展边界
  输出头通信变体与历史开关边界: 出口通信变体与架构扩展边界
  每张卡存-19360-个词算出来的就是最终分数: 放到标准模型qwen3-8b-的末层归一化词表切分与出口流转
  all-gather-把-8-段拼回-154880-个分数: 放到标准模型qwen3-8b-的末层归一化词表切分与出口流转
  为什么这一步算得少读得多: 放到标准模型qwen3-8b-的末层归一化词表切分与出口流转
  mtp-用的是同一张-lm_head: 出口通信变体与架构扩展边界
  常见误解: 词表投影调用契约与工程边界核对
  生产边界与防坑速查表: 词表投影调用契约与工程边界核对
summary: >-
  lm_head 把末层隐藏向量投影到词表空间得到 logits。本页沿用全廊统一的 6 词教学词表与「我喜欢 → 猫」算例演示点积打分与 Softmax，
  再落到标准主基线 Qwen3-8B 的末层 RMSNorm、独立 lm_head [4096, 151936]、TP2 列切打分与 All-Gather 拼齐，最后交代多卡通信变体边界。
aliases:
  - lm_head
  - LM head
  - 输出头
  - 语言模型头
  - 词表投影
  - 输出投影
  - logits
  - ParallelLMHead
  - unembedding
chapters:
  - '01'
order: 100
sources:
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen3.py#L280-L329'
  - 'vllm@ced6857a:vllm/model_executor/layers/vocab_parallel_embedding.py#L569-L629'
  - 'vllm@ced6857a:vllm/model_executor/layers/logits_processor.py#L58-L202'
  - 'vllm@ced6857a:vllm/platforms/interface.py#L1120-L1135'
  - 'vllm@ced6857a:vllm/v1/sample/sampler.py#L244-L304'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/vocab_parallel_embedding.py#L459-L631'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L958-L964'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1419-L1434'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1638-L1680'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L2630-L2650'
  - >-
    raw:sha256-7ce8d42352868661ff2d05ff5aca7b71feaa468f0ae4556e91a3b0af79dbddef.md#L1-L645
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/vocab_parallel_embedding.py#L115-L131'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: layers-and-hidden
    kind: builds-on
    note: lm_head 接在最后一层之后，吃的是那一层交出并做完最终归一化的隐藏向量
  - to: matmul-and-weights
    kind: builds-on
    note: 打分就是一次「隐藏向量 × 词表权重矩阵」，每个词的分数都是一次点积
  - to: embedding
    kind: builds-on
    note: 嵌入表在入口按编号取行，lm_head 在出口用同样形状的表给每个词打分，方向相反
contradicts: []
updated: '2026-12-02'
origin: gap
rawSources:
  - >-
    raw/sha256-5a2db3d2ca32498a221b69cef8b6affb7c7c673fcf35a4b9247f983c606a50ab.md
  - >-
    raw/sha256-7ce8d42352868661ff2d05ff5aca7b71feaa468f0ae4556e91a3b0af79dbddef.md
  - >-
    raw/sha256-c4146199ac95311b01a241b68419c6632a6ebe330455efa62eaa15fcfe41954c.md
---

## lm_head 是什么？

前面[层与隐藏表示](layers-and-hidden.md)把输入沿着几十层残差流一路改写完毕（稀疏架构还会用 [MoE](moe.md) 替换稠密前馈），但最后一层交出来的仍然是一排对人不可读的浮点数（`hidden`）。**`lm_head`**（language model head，语言模型输出头，也称词表投影）作为整座模型最后一步的一次矩阵乘法，把最后一层交出并归一化后的隐藏向量，乘一张「每个词占一列」的权重矩阵，给词表里的每一个 token 各打一个分——分数越高，模型越看好这个词接在后面。

沿用[穿过模型全景](request-overview.md)与[嵌入页](embedding.md)同一张 6 词教学词表：0「我」、1「你」、2「喜欢」、3「猫」、4「看」、5「。」（隐藏维度取 `4`，仅作示意）。提示词「我喜欢」走完所有层，末位「喜欢」交出一条 4 维隐藏向量 `h`；`lm_head` 给 6 个词各算一个分：

```wiki-diagram
file: lm-head-intuition
```

输出权重里每个词占一列、每列 4 个数，与 `h` 等长。把 `h` 和某一列对应相乘再相加，得到的就是那个词的分数；6 列各算一遍，得到一排 6 个数 `[-0.4, -0.5, 0.2, 2.1, 0.8, 1.0]`，其中 3 号「猫」得分 `2.1` 最高。

这排未归一化的实数分数叫 **`logits`**：它们可正可负、总和不必为 `1`，还不是概率。大小次序直接决定贪心选词，分数之间的差距则决定换成概率后的拉开程度。把 `logits` 变成最终选中的编号交给下一站 [Sampling](sampling.md)，选出的编号再由分词器还原成文字（见 [token](token.md#生成的编号怎样变回文字)）。

## 为什么需要 lm_head，代价在哪？

**模型内部全程只有向量，而生成任务必须从几十万候选词里挑出一个确定编号；`lm_head` 给每个词打出可比较的分数，采样才有依据可挑。它的核心代价是体量与词表同宽、且每步往往只给寥寥几行打分却要扫过整张大表。**

- **不是嵌入查表的逆运算。** 即使某些小模型让输入嵌入表与输出 `lm_head` 共享同一份权重，两者做的也是截然不同的事：入口是按编号直接抄一行，出口是拿融合了全句上下文的隐藏向量与词表每一行做点积，目的是预测**下一个**词，而非还原刚输入的编号。
- **点积怎样打分。** 两排数对应相乘再求和。固定隐藏向量 `h = (1, 0)`，与 `(1, 0)` 点积得 1，与 `(2, 2)` 点积却得 2。方向和长度都影响分数。只有各列等长时，越接近 `h` 的方向才一定得分越高。训练会调整前面各层与 `lm_head`，提高真实下一词的相对得分。
- **只挑真正需要的位置打分。** 普通生成且未要求返回提示词对数概率（[logprobs](sampling-advanced.md)）时，无论提示词多长，执行侧都先按索引 `logits_indices` 只抽出每条请求最后一个位置的隐藏向量再过 `lm_head`——前文位置的作用是往 `KV cache` 写入历史，不必给十几万个候选词逐个打分。以 Qwen3-8B 为例，每次点积的维度是 4,096。若请求提示词 logprobs 或开启投机解码验证，待打分行数会相应增加。
- **容量与带宽代价。** 整张表含 $V \times H$ 个元素（十几万词 × 数千维就是数亿参数），同精度下与嵌入表一样大并常驻显存。单请求 Decode 每步只打 `1` 行分却可能要读完整段词表权重，批内复用极少、典型对显存带宽敏感（详见[矩阵乘与权重复用](matmul-and-weights.md#同一片权重为什么能处理多行输入)）。

## lm_head 怎么算？用 4 维、6 个词走一遍

**一个词的分数就是隐藏向量和该词权重列的点积（对应位相乘再求和）；6 个词各做一次，合起来是一次 `[1, 4] × [4, 6] → [1, 6]` 的矩阵乘法。** 当批次里有 $N$ 个待打分位置时，输入排成 `[N, H]`，共用同一张权重得到 `[N, V]`。

下面代入具体示意数走一遍（与[穿过模型全景](request-overview.md#第-3-件事用最后一行给词表打分选出第一个输出编号)第 1 轮分数完全一致）：

```wiki-diagram
file: lm-head-score
```

1. **拿到归一化后的隐藏向量**：提示词「我喜欢」末位向量经最终 [RMSNorm](mlp-residual-norm.md#rmsnorm-怎样调整向量尺度) 得到 $h = [1.0,\; 0.5,\; -1.0,\; 2.0]$。
2. **与「猫」那一列逐位相乘再求和**：「猫」权重列为 $[0.6,\; 0.2,\; -0.4,\; 0.5]$，逐位相乘得 $[0.6,\; 0.1,\; 0.4,\; 1.0]$，相加得 **`2.1`**。
3. **其余 5 列同理**：6 个词依次得到 `logits` $= [-0.4,\; -0.5,\; 0.2,\; 2.1,\; 0.8,\; 1.0]$，对应 0「我」、1「你」、2「喜欢」、3「猫」、4「看」、5「。」：

| 候选词 | 与隐藏向量 $h = [1.0,\; 0.5,\; -1.0,\; 2.0]$ 的点积算式 | 得分（`logit`） |
| --- | --- | --- |
| 3「猫」 | $1.0 \times 0.6 + 0.5 \times 0.2 + (-1.0) \times (-0.4) + 2.0 \times 0.5$ | **`2.1`** |
| 0「我」 | $1.0 \times 0.2 + 0.5 \times (-0.4) + (-1.0) \times 0.6 + 2.0 \times 0.1$ | **`-0.4`** |

按乘加各计 1 次，处理 $N$ 行打分的逻辑计算量约为 $2 N V H$，而权重体积恒为 $V \times H$；并发合批增大 $N$ 即可提高权重在片上的复用机会（见[矩阵乘与权重](matmul-and-weights.md#同一片权重为什么能处理多行输入)）。注意图中为了配合矩阵乘法把权重画成「每词一列 `[H, V]`」，而在实际代码与显存里这张表按「每词一行 `[V, H]`」存储（与嵌入表同形），乘法时按转置读取，本质是同一组数。

## 分数之后：softmax 与采样怎样挑出一个 token？

**`logits` 只是未归一化的实数分数，接下来由下一站 [Sampling](sampling.md) 把它变成确定的词编号：贪心（greedy）直接取最大分；随机采样先经 `softmax`（归一化指数：每项取 $e$ 的幂再除以总和）转成和为 `1` 的概率再抽签。**

把上面「我喜欢」的 6 个分数（温度 $T = 1$）代进 `softmax`，即可与[穿过模型全景](request-overview.md#第-3-件事用最后一行给词表打分选出第一个输出编号)的概率数字一一对上：

$$Z = e^{-0.4} + e^{-0.5} + e^{0.2} + e^{2.1} + e^{0.8} + e^{1.0} = 0.670 + 0.607 + 1.221 + 8.166 + 2.226 + 2.718 = 15.608$$

| 候选词（指数值保留 3 位小数） | 指数值与归一化算式 | $T = 1$ 概率 |
| --- | --- | --- |
| 3「猫」 | $8.166 \div 15.608$ | $\approx$ **`52.3%`** |
| 5「。」 | $2.718 \div 15.608$ | $\approx$ **`17.4%`** |
| 4「看」 | $2.226 \div 15.608$ | $\approx$ **`14.3%`** |
| 其余 3 词（「我」「你」「喜欢」）合计 | $(0.670 + 0.607 + 1.221) \div 15.608$ | $\approx$ **`16.0%`** |

取指数会把负分变成正数并放大领先优势：「猫」只比「。」高 `1.1` 分，概率却约是它的 `3` 倍。因为指数函数严格递增，贪心解码不必真算 `softmax`，直接在 `logits` 上取最大值即可（多卡下即便只收集每卡最大值与词编号也能选出全局最大，但标准路径默认先拼齐完整 `logits` 以统一支持随机采样与对数概率返回）。

## lm_head 和 embedding 是同一张表吗？

**两张表形状完全相同（`[V, H]`），但分工相反：入口按编号查一行，出口拿隐藏向量跟所有行做点积。是否共用同一份权重（tied embeddings，权重共享）在训练前就由模型配置 `tie_word_embeddings` 定死，推理期不能随意切换。**

在 vLLM 实现中，`ParallelLMHead` 本身继承自词表并行嵌入层类，切分与存储格式完全一致：当 `tie_word_embeddings: true`（如小参数模型 `Qwen3-0.6B`）时，输出头直接指向入口嵌入表权重，省下一整份 $V \times H$ 显存；而标准主基线 **`Qwen3-8B`** 设为 **`false`**，磁盘独立保存 `lm_head.weight`，入口与出口在 BF16 下各占约 **`1.16 GiB`**。

## 放到标准模型：Qwen3-8B 的末层归一化、词表切分与出口流转

**在 `v0.30.0` 主基线的 `Qwen3-8B`（词表 `151,936`、隐藏宽度 `4096`、`tie_word_embeddings = false`）上，单残差流走出第 `35` 层后先经最终 `model.norm`，再按 `logits_indices` 抽出末位打分行，经独立 `lm_head` 产出完整词表分数（交互演示见[模型探索 3D 第 15 步：末层 RMSNorm 与独立 LM Head](#/model?view=play&step=15)）。**

与入口嵌入表核算（见 [embedding 的 Qwen3-8B 词表核算](embedding.md#放到标准模型qwen3-8b-的词表账与-tp2-查表)）首尾呼应，先核对 `Qwen3-8B` 出口在单卡 `TP = 1` 与双卡 `TP = 2` 下的静态开销（全模型显存口径见 [HF 模型目录解剖](hf-model-anatomy.md#完整算账对照qwen3-8b-vs-qwen3-30b-a3b)）：

$$M_{\text{lm\_head}} = 151{,}936 \times 4{,}096 \times 2\text{ B} = 1{,}244{,}659{,}712\text{ B} = 1{,}187.0\text{ MiB} \approx 1.16\text{ GiB}$$

| `Qwen3-8B` 出口 `lm_head` 核算项（BF16，`tie_word_embeddings = false`） | 算式 | 结果 |
| --- | --- | --- |
| 整表权重体积 | $151{,}936 \times 4{,}096 \times 2\text{ B}$ | **`1,187.0 MiB`**（约 **`1.16 GiB`**） |
| `TP = 2` 每卡分片（沿词表列切） | $151{,}936 \div 2 = 75{,}968$；$151{,}936 \bmod 64 = 0$ | **`75,968` 行 / 卡**（整除 `64` 零补列），每卡 **`593.5 MiB`** |
| 单请求末位 1 行打分（`TP = 2`） | `[1, 4096] × [4096, 75968]` | 每卡约 **`0.62 GFLOP`**，理想单次读权重口径仅 **`1 FLOP/B`** |
| `TP = 2` 出口 `All-Gather` 载荷（1 行） | 每卡发 `[1, 75968]` BF16，拼齐 `[1, 151936]` | 每卡发 **`148.4 KiB`**，拼齐 **`296.8 KiB`**（`TP = 1` 零通信） |

下面沿 `Qwen3-8B`（`TP = 2`）看清从末层归一化、精选打分行到双卡列切与拼接的全链路：

```wiki-diagram
file: lm-head-flow-qwen3
```

1. **末层 RMSNorm 与精选打分行**：第 `35` 层输出 `[T, 4096]` 经 `model.norm` 后，执行侧按 `logits_indices` 只抽需采样的行——例如无提示词 logprobs 时，长度 `2048` 的 Prefill 也只抽末位 `1` 行 `[1, 4096]`，省去前 `2047` 行的词表点积。
2. **为什么出口用 All-Gather 而不是 All-Reduce？** 每个词的整行权重（全部 `4096` 维）完整落在同一张卡上，各卡拿着同一份 `[1, 4096]` 算出来的就是这 `75,968` 个词的**最终真值分数**，不是需要跨卡相加的部分和！因此出口只需一次 **All-Gather**（全收集：每卡交出本段分数，按卡号顺序首尾拼回 `[1, 151936]`），且昇腾沿用平台默认 `use_all_gather = True`，使 TP 组内每张卡（而非仅 `0` 号卡）都拿到同一份完整词表分数，各自执行相同采样。入口查表切的是输入维所以做 All-Reduce 求和，出口打分切的是输出词表维所以做 All-Gather 拼接（见[张量并行词表一节](tensor-parallel.md#词表入口求和出口拼接)）。
3. **单行算术强度低**：单请求仅打 `1` 行分时每卡要搬 `593.5 MiB` 权重却只算 `0.62 GFLOP`（理想仅 `1 FLOP/B`），典型对显存带宽敏感（小批延迟仍需以实际执行轨迹核对）；在线并发把打分行凑到 $N$ 行后，整段权重被 $N$ 行共享复用，算术强度同比例抬升。

## 出口通信变体与架构扩展边界

在标准「`logits_indices` 选行 → 本卡列切打分 → TP All-Gather 拼齐 → 按 `org_vocab_size` 去补齐列」之外，`v0.30.0` 昇腾实现还围绕长上下文与高并发扩展了三条可选分支：

```wiki-diagram
file: lm-head-fig-gather-and-myths
```

- **长上下文词表分片（`PCP > 1`）**：开启预填充上下文并行（Prefill Context Parallel，简称 PCP，把超长提示词切给多张卡分摊预填充计算）且 `enable_pcp_embedding_lmhead_weight_sharding = True`（默认开启，须 `PCP > 1` 才生效）时，词表沿 `PCP × TP` 联合切分，出口先做一次 PCP 词表 All-Gather，再做 TP All-Gather，最后裁剪补齐列。
- **细粒度输出头 TP（`lmhead_tensor_parallel_size`）**：面向纯数据并行（DP）下 MoE 模型的单卡省显存方案——把输出头单独拉进独立分组切分，先交换隐藏向量、分段打分，再用 `lmhead_all_to_all` 把每行分数送回所属卡（仅允许 MoE 模型、规模须整除 DP 数，且与 PCP 词表分片、MRV2［Model Runner V2，`vllm-ascend` 新一代设备侧模型运行器］批分片采样互斥，详见[细粒度 TP](fine-grained-tp.md#不同模块需要不同通信)）。
- **`skip_gather` 早退与异构旗舰全案**：当上层仅需本卡局部词表分片时，传入 `skip_gather = True` 会跳过跨卡收集与 `org_vocab_size` 裁剪、直接返回含补齐列的本地结果。至于 `GLM-5.3-Flash` 双机 TP8 的 `154,880` 词表分段打分（每卡 `19,360` 行 / `151.25 MiB`）、R1 `1.18 MiB` 收集载荷以及第 `45` 层 MTP 复用主模型 `lm_head` 省去双份显存的完整核算，已归档于 [GLM 词表进出与分段采样分册](glm-5-3-flash-mhc-and-moe.md#词表进出与分段采样154880-词表并行共享-lm_head-与-mtp-验证)。

拿齐完整 `[N, V]` 词表分数后，请求进入单轮选词的最后一站 [Sampling](sampling.md)，按温度与截断规则定下真正的输出 token 编号。

## 词表投影调用契约与工程边界核对

在昇腾上配置词表切分、细粒度输出头 TP 或调用 `compute_logits` 出口路径时，需重点规避以下四类工程踩坑：

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **直接调用 `ParallelLMHead.forward`** | `ParallelLMHead` 只作为权重容器供 `LogitsProcessor` 内部量化乘法调用 | 直接调用抛出 `RuntimeError: LMHead's weights should be used in the sampler.`；新模型适配应走 `compute_logits` |
| **`skip_gather = True` 跳过词表裁剪** | 传入 `skip_gather = True` 时在收集前提前返回本卡结果，同时绕过末尾 `org_vocab_size` 裁剪 | 返回张量仍含为 64 对齐补出的空词表列，调用方必须自行屏蔽补齐列后再做归约 |
| **细粒度 `lmhead_tp` 互斥与版本默认变化** | 仅限 MoE 模型且规模整除 DP 数；与 PCP 词表分片及 MRV2 `batch_sharded_sampling` 互斥；`v0.30.0` 默认 `0`，`v0.32.0rc+` 默认 `1`（`> 1` 启用） | 违反约束在启动校验抛 `AssertionError` / `ValueError`；升级 `v0.32.0rc+` 后自动化脚本须按 `> 1` 判断是否开启 |
| **误传已移除的 `enable_reduce_sample`** | 早期历史实验开关在现役 `v0.30.0–main` 四版本均已彻底删除 | 在 `additional_config` 中保留该旧键会触发配置校验失败，应从启动命令中移除 |

## 对照源码

### 怎么开

`lm_head` 随模型结构自动创建，无需手动开关（以 `Qwen3-8B` 为例：`vocab_size = 151936`、`hidden_size = 4096`、`tie_word_embeddings = false`）[S1]。模型只在流水线并行末段实例化 `ParallelLMHead` 与 `LogitsProcessor`[C2]；当 `tie_word_embeddings = true` 时通过 `tie_weights` 绑定或直接返回嵌入层[C3]。昇腾在算子注册表将其替换为 `AscendParallelLMHead` 与 `AscendLogitsProcessor`[C7]。

### 会报什么错

- `RuntimeError: LMHead's weights should be used in the sampler.`：误将 `ParallelLMHead` 当普通线性层直接前向调用[C3]。
- `AssertionError`（细粒度输出头 TP 仅限 MoE 且须整除 DP 数）与 `ValueError`（与 PCP 词表分片或 MRV2 批分片采样互斥）：均在启动配置校验拦截[C8][C9]。

### 开销和什么时候别开

`lm_head` 不可关闭：`Qwen3-8B` 独立 `lm_head` 在 BF16 下常驻 `1,187.0 MiB`（`TP = 2` 每卡 `593.5 MiB`），1 行打分对应 `TP = 2` All-Gather 载荷 `296.8 KiB`、单行算术强度理想值 `1 FLOP/B`[D]。纯 DP 场景下可选开 `lmhead_tensor_parallel_size` 分摊大词表常驻显存，但在已开普通 TP 的部署上再开细粒度头会多出隐藏态收集与 `lmhead_all_to_all` 通信，反而得不偿失[C7]。

### 源码位置

- **模型出口与并行输出头**：`vllm/model_executor/models/qwen3.py`（`Qwen3ForCausalLM` 构造 `lm_head` 与 `compute_logits`）[C2]；`vocab_parallel_embedding.py`（`ParallelLMHead`、`tie_weights` 与 `forward` 保护报错）与 `logits_processor.py` / `platforms/interface.py`（`_get_logits`、`skip_gather`、`_gather_logits` 及默认 `use_all_gather`）[C4]；下游衔接见 `v1/sample/sampler.py`。
- **昇腾词表切分与选行调用**：`vllm_ascend/ops/vocab_parallel_embedding.py`（PCP/细粒度分片模式判定 `#L106-L122`、`AscendParallelLMHead`、`lmhead_all_to_all` 与 `AscendLogitsProcessor` `#L578-L594` 三路径）[C7][C13]；`ascend_config.py`（PCP 词表分片 `#L958-L964` 与 `lmhead_tensor_parallel_size` 校验 `#L1419-L1434`）及 `worker/model_runner_v1.py`（构造 `logits_indices` 仅挑末行并调 `compute_logits`；MRV2 中标准打分通过 `super().sample` 委派上游 `compute_sample_logits`，见上方版本切片）[C10]。
- **推导与实测边界**：6 词教学词表、隐藏向量 $h$ 与权重列均为教学设定[A]，Softmax 概率与 `Qwen3-8B` 显存/通信/算术强度由配置与 BF16 精度静态推导[D]，实际带宽占比与耗时需以实机轨迹确认[I]。
