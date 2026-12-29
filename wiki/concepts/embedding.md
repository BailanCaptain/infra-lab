---
id: embedding
legacyAnchors:
  复杂异构实战对照: 放到标准模型qwen3-8b-的词表核算与-tp2-查表
  放到-glm-双机8-张卡怎么查同一张表: 放到标准模型qwen3-8b-的词表核算与-tp2-查表
  双机双组词表并行怎样同查一张词表: 放到标准模型qwen3-8b-的词表核算与-tp2-查表
  放到标准模型qwen3-8b-的词表账与-tp2-查表: 放到标准模型qwen3-8b-的词表核算与-tp2-查表
  常见误解: 词表切分约束与运行期边界核对
  生产边界与防坑速查表: 词表切分约束与运行期边界核对
title: Embedding：按编号查表取出 token 的向量
type: concept
origin: gap
summary: >-
  Embedding（嵌入）把词表编号换成向量。编号决定去表里取哪一行，模型学到的那一行数，才是后面各层计算的起点。
aliases:
  - embedding
  - 词向量
  - 词嵌入
  - 嵌入向量
  - 嵌入层
  - embedding 表
  - 词嵌入表
  - embedding lookup
  - embed_tokens
chapters:
  - '01'
order: 30
sources:
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/vocab_parallel_embedding.py#L100-L226'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/vocab_parallel_embedding.py#L527-L570'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen3.py#L269-L344'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/vocab_parallel_embedding.py#L67-L174'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/vocab_parallel_embedding.py#L294-L450'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L684-L693'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1465-L1486'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1488-L1504'
  - 'raw:sha256-40ffa97b8ee22d51294851ef9b22a4d7f95e98de09cde6305eda542546010cfb.md#L1-L376'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1614-L1642'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen2.py#L321-L445'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L902-L907'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1454-L1476'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: token
    kind: builds-on
    note: 分词得到 token 编号，embedding 用这些编号直接按行查出初始浮点向量
contradicts: []
updated: "2026-12-28"
rawSources:
  - >-
    raw/sha256-40ffa97b8ee22d51294851ef9b22a4d7f95e98de09cde6305eda542546010cfb.md
  - >-
    raw/sha256-53a4570c99adc94f60889c7977fc909a162a887f47cf4b13bc0da8e538829c96.md
---

## embedding 是什么？

承接第一幕的六项示意小词表（`0`「我」、`1`「你」、`2`「喜欢」、`3`「猫」、`4`「看」、`5`「。」）：第一轮送进模型的是「我喜欢」，经过[分词器](token.md)得到编号 `[0, 2]`。模型先到嵌入表里取出第 `0` 行和第 `2` 行，等这一轮选出「猫」（`3` 号）以后，下一轮才会回来取第 `3` 行。

把这两轮先后取出的三行按序列位置排在一起，就能一次看清编号 `0、2、3` 怎样对应嵌入表的第 `0、2、3` 行（图中每行有 `4` 个数；实际运行时第 1 轮只送前两行 `[2, 4]`，第 2 轮只送最后一行 `[1, 4]`）：

```wiki-diagram
file: embedding-intuition
```

可以把嵌入表想成一本按编号排的字典：每个编号占一个词条，词条里写的不是文字解释，而是一排数。表的行从 0 开始编，第 0 行给 0 号，第 3 行给 3 号；「猫」是 3 号，就翻到第 3 行，把那一排数原样抄出来。同一个编号不管出现在哪句话里、哪个位置，查到的都是同一行。

取出来的向量从此代表这个 token，送进模型的第 1 层。模型由多层计算叠起来，每层读进这些向量、把它们改写成新的一排数，再交给下一层；不同层可以采用不同的注意力结构，见[层与隐藏表示](layers-and-hidden.md)。

在常规文本路径里，入口收到的是 token 编号，于是按表查出初始向量。

> **边界与例外（直接传入 `inputs_embeds` 绕过查表）**：若调用方在模型首个流水线成员入口已提供非空的输入向量（例如多模态路径拼好的 `inputs_embeds`），模型会直接把它当作隐藏表示往下传，本次不再按编号查表。该分支要求入口已收到合法可用的输入向量，不代表任意外部向量都能直接传入。


## 为什么需要 embedding，代价在哪？

**编号只说明「这是词表里的哪一项」，本身没有大小和远近的含义；模型里的计算绝大多数是乘法和加法，需要给每个 token 一排能参与计算、而且能被训练调整的数。代价是这张表很大，是模型权重里单块最大的表之一。**

编号只是座位号。在上面的例子里，「喜欢」是 2 号、「猫」是 3 号，两个编号挨着，不代表意思接近；3 比 0 大，也不代表「猫」比「我」更重要；把编号相加，2 + 3 = 5，而这张示意词表里 5 号是句号「。」，「喜欢」加「猫」等于句号，没有任何意义。真实词表里也一样：8 和 9 挨着、312 比 8 大，都只是排序上的先后。如果把编号本身当成一个数送进乘法，模型会把 3 号当成 1 号的三倍，平白多出一套并不存在的大小关系。

换成一排数就不一样了：

- **每个 token 各有一行，互不牵连。** 行和行之间没有编号那样的先后，「猫」那一行怎么取值，不受它排在第几号影响。
- **一排数能装下的信息远多于一个编号。** 一个编号只是一个数；一行却有几千个数，每个都能各自取值，后面的层有足够的空间把表示一步步改写。
- **这些数是训练出来的。** 表里的数不是人填的，而是和模型的其他权重一起在训练中调整，调到对预测下一个 token 有用为止，于是带上了对任务有用的统计关系。固定模型做普通推理时只读这张表，不再改动它。

为什么用一张表，而不是拿编号套个公式算出一排数？因为编号除了「是哪一项」之外不带任何信息，公式没有可用的输入；最直接的做法就是给每个编号单独留一行，让训练自己把这一行的数调好。

代价在于这张表的大小。每个编号一行、每行几千个数，整张表的元素数就是「词表项数 × 每行宽度」。真实模型的词表有十几万项，整张表就有数亿个参数；它与其他权重一样在服务期间常驻显存，每个 token 都从这里起步。下面先用小表走清查表过程，再到标准模型 `Qwen3-8B` 算清真实体积。

## embedding 怎么算？用一张 6 行的小表走一遍

**只有一件事：拿编号当行号，到表里取出那一行；一句话切成几个 token 就取几行，按原来的先后摞起来。**

为了把每个数都看清，下面换成一张缩到最小的嵌入表：词表只有 6 个 token，每行 4 个数，真实模型是十几万行、每行几千个数。表记作 E，表里的数是为演示编的，查法和真实模型完全相同：

```wiki-diagram
file: embedding
```

**① 拿到编号。** 在两轮生成中，第 1 轮输入提示词「我喜欢」的编号 `[0, 2]`（占位置 `0、1`），第 1 轮产出「猫」后，第 2 轮再送入新编号 `[3]`（占位置 `2`）。编号回答「是词表里的哪一项」，位置回答「排在第几个」，两者不是一回事。

**② 编号当行号，整行抄出来。** 位置 `0` 的编号是 `0`，取 $E$ 的第 `0` 行；位置 `1` 的编号是 `2`，取第 `2` 行；第 2 轮位置 `2` 的编号是 `3`，取第 `3` 行。取的时候一个数都不改，也不看别的行。

**③ 按轮次送入并对照汇总。** 把两轮先后查出的向量按序列位置排在一起，得到下面这张三个位置的查表记录（示意小表）：

| 实际查表时刻 | 序列位置 | token 编号 | 取出表 $E$ 的对应行（4 维向量） |
| --- | --- | --- | --- |
| 第 1 轮（Prefill） | 位置 0（「我」） | 0 | $E[0] = [0.2,\; -0.1,\; 0.5,\; 0.3]$ |
| 第 1 轮（Prefill） | 位置 1（「喜欢」） | 2 | $E[2] = [-0.3,\; 0.8,\; 0.1,\; 0.0]$ |
| 第 2 轮（Decode） | 位置 2（「猫」） | 3 | $E[3] = [0.7,\; 0.2,\; -0.4,\; 0.9]$ |

把两轮查出的向量按位置排在一起，得到一张 `[3, 4]` 的对照表。实际运行时，第一轮只送入前两行（`[2, 4]`），第二轮只送入最后一行（`[1, 4]`）。方括号是形状记号，本站各页都这样写：`[3, 4]` 读作「3 行、每行 4 个数」，第一个数是行数，第二个数是每行几个数（列数）。一次处理几个 token 就有几行，记作 $S$；每行几个数记作 $H$；所以 embedding 交出去的结果写成 `[S, H]`，这里第 1 轮 $S = 2$、第 2 轮 $S = 1$、两轮汇总对照共 $3$ 行，宽始终是 $H = 4$。嵌入表本身也用同一个记号：行数就是词表的项数，记作 $V$，每行同样是 $H$ 个数，形状写成 `[V, H]`，这张小表是 `[6, 4]`。编号 $t$ 取的就是第 $t$ 行。

**为什么说只查表、没有乘法？** 查表在数学上等价于一次矩阵乘：把编号写成 one-hot 向量（长度等于词表项数、只有编号位为 `1`、其余全为 `0`），再用它乘整张表 $E$。拿「喜欢」（编号 `2`，one-hot 为 $[0, 0, 1, 0, 0, 0]$）算第 1 维结果：

$$\text{结果}_0 = 0 \times 0.2 + 0 \times 0.1 + 1 \times (-0.3) + 0 \times 0.7 + 0 \times 0.5 + 0 \times 0.0 = -0.3$$

```wiki-diagram
file: embedding-fig-onehot-vs-lookup
```

| 维度 / 统计项 | 等价 one-hot 乘法结果 | 说明 |
| --- | --- | --- |
| 4 个维度的最终输出 | $[-0.3,\; 0.8,\; 0.1,\; 0.0]$ | 正好等于 $E$ 的第 2 行：只有乘 $1$ 的那一项留下，其余全乘 $0$ |
| 等价乘法次数 | $6\text{ 行} \times 4\text{ 列} = 24\text{ 次}$ | 其中 $20$ 次是无意义的乘 $0$ |

结果与直接取第 `2` 行完全一致，却白算了 `20` 次乘 `0`。真实词表有十几万行，实现里直接调用 PyTorch 查表算子（`F.embedding`）按行号直取，入口零乘法开销。

## 每行多宽、每步查几行？

**每行的宽度 H 叫 hidden size，token 带着这个宽度穿过所有层；每一步查几行，由这一步送进来几个 token 决定。**

每行有多少个数由模型定死，叫 hidden size（隐藏维度，每个位置用多少个数表示）。token 带着这个宽度从第 1 层走到最后一层，层与层的交界处宽度不变；层内部有些中间结果可以是别的宽度，比如线性投影和 [MoE](moe.md) 专家的中间维。取出来摞成的 `[S, H]` 是隐藏向量的起点，后面每一层再拿它做矩阵乘并跨位置交换信息。

每一步查几行，由本步送进来的 token 数 $S$ 决定。处理提示词的 [prefill](prefill.md) 阶段可以整段处理或分块，$S$ 是本步实际送入的位置数；普通 decode 阶段每条请求送入上一步刚生成的 `1` 个 token，查出 `[1, H]`（例如 `Qwen3-8B` 为 `[1, 4096]`）。若开启投机解码（先草拟候选，再一并验证），单步还会带上候选位置，查表行数随之增加。此前各层保存的[历史状态](kv-cache.md)供后续复用，不必每步重查整个前缀的嵌入；多条请求合批时，$S$ 行来自不同请求，归属由调度元数据维护。

同一个编号在一句话里出现两次，两处取出的初始向量完全相同，因为查表只看编号、不看位置。它们仍是序列里的两个不同位置，进入后面各层后，位置和上下文都会参与计算，两处的表示随之分开。

## 这张表占多少，查出来的数意味着什么？

**整张表有 V × H 个数，每个都要常驻存着；查出来的数只是起点，本身不带预先规定的含义，含义要靠后面的层算出来。模型出口还有一张方向相反的词表权重，别和它混在一起。**

表里的每一个数都要存。整张表有 $V \times H$ 个数，乘上单元素字节数就是显存占用：上面的小表是 `6 × 4 = 24` 个数，按 `2 B` 存占 `48 B`。词表里每一项都占一行，不只是普通词与子词，特殊控制标记也各有一行。

这些数本身不承诺什么。它不保证「猫」和「狗」的行在表里挨得最近，不保证两行相加减能得到指定的词，每一个位置上的数也没有预先指定的人类含义。这些性质要靠后面各层的计算和训练目标来体现，不是查表这一步给的。

模型出口还有一张同样带着词表维度的权重，叫 `lm_head`：它把最后一层的隐藏向量映射为词表每一项的分数，用来挑下一个 token。它和嵌入表方向相反，一个做「编号 → 向量」，一个做「向量 → 词表分数」。是否共享由 `config.json` 的 `tie_word_embeddings` 决定：例如 `Qwen3-8B` 设为 `false`（入口与出口各存一份），而 `Qwen3-0.6B` 设为 `true`（共用同一张表）。`lm_head` 的打分与多卡切分见 [lm_head](lm-head.md)。

## 多张卡分着存一张表：每张卡查一段，再加起来

**模型用多张卡一起跑时，可以把表按行切开分给各卡，每张卡只存、只查自己那一段；查不到的位置整行填 0，最后把各卡的结果逐格相加，每张卡就都拿到了完整的向量。**

大模型常把一层的权重切开，分给多张加速卡（NPU、GPU 这类专做矩阵运算的芯片）一起算，叫[张量并行](tensor-parallel.md)（tensor parallel，TP）。嵌入表按行切分，每张卡负责一段连续的编号区间。这样切的原因不一定是一张卡装不下整张表，而是整模型都按 TP 切分，嵌入表跟着一起切，顺带均摊每张卡的显存。沿用上面的小表切给 2 张卡：卡 0 存第 `0～2` 行，卡 1 存第 `3～5` 行。每张卡从 `0` 开始给自己手里的行编号，所以卡 1 手里的第 `0` 行对应整表第 `3` 行。

为了同时看清两张卡怎样处理命中和越界，下面把刚才三个位置的编号 `[0, 2, 3]` 合成一次独立的查表实验（词表、向量值和卡分片仍沿用前例；实际生成「猫。」时的两轮前向输入仍分别为第 1 轮 `[0, 2]` 与第 2 轮 `[3]`，每轮只归约本轮行数）。本例把 `[0, 2, 3]` 同时发给两张卡：切开的是表，编号每张卡拿到的都是同一份。每张卡逐个位置看：编号落在自己那段里，就从自己手里取出那一行；不在，就把这个位置整行填 0。

```wiki-diagram
file: embedding-split
```

两张卡各得到一块 `[3, 4]`，每个位置只有一张卡填了真值，另一张是 0。接着做一次 All-Reduce：每张卡交出一份 `[3, 4]`，结束时每张卡都拿到所有卡逐格相加的结果（见[集合通信](collective-communication.md#all-reduce)）。以位置 2（编号 3）为例（示意）：

| 卡号 / 合并步骤 | 位置 2 的本地向量 | 说明 |
| --- | --- | --- |
| 卡 0（持有第 0–2 行） | $[0,\; 0,\; 0,\; 0]$ | 编号 3 不在本地区间，整行填 $0$ |
| 卡 1（持有第 3–5 行） | $[0.7,\; 0.2,\; -0.4,\; 0.9]$ | 取出本地第 0 行（对应整表第 3 行） |
| All-Reduce 逐格相加 | $[0+0.7,\; 0+0.2,\; 0+(-0.4),\; 0+0.9] = [0.7,\; 0.2,\; -0.4,\; 0.9]$ | 与单卡直接查第 3 行一致；位置 0、1 的真值在卡 0，同样相加还原 |

每个位置恰好只有一张卡填了真值、其余都是 0，所以相加不会算错。这样切，省下的是每张卡的内存：$N$ 张卡各存 $1/N$ 的行；多付的是每次前向多一次 `All-Reduce`，每张卡交出 $S \times H$ 个数，随本步 token 数线性增长。

## 放到标准模型：Qwen3-8B 的词表核算与 TP2 查表

**在全站 `v0.34.0` 主基线的标准稠密模型 `Qwen3-8B` 上，嵌入表逻辑形状为 `[151,936, 4096]`（BF16 约 `1.16 GiB`），且与出口 `lm_head` 不共享（`tie_word_embeddings = false`）。`VocabParallelEmbedding` 在 `TP = 2` 下将其按词表维切为每卡 `75,968` 行，单步查表后经一次 `All-Reduce` 还原完整 `[T, 4096]`。**

先核对 `Qwen3-8B` 入口词表与多卡切分的各项静态开销（完整模型静态核算见 [HF 模型目录解剖](hf-model-anatomy.md#完整算账对照qwen3-8b-vs-qwen3-30b-a3b)，交互演示见[模型探索 3D 第 2 步：词嵌入查表](#/model?view=play&step=2)）：

| `Qwen3-8B` 嵌入层核算项（BF16，`2 B`/元素） | 算式 | 结果 |
| --- | --- | --- |
| 逻辑整表权重（`embed_tokens`） | $151{,}936 \times 4{,}096 \times 2\text{ B}$ | $1{,}244{,}659{,}712\text{ B} = 1{,}187.0\text{ MiB} \approx$ **`1.16 GiB`** |
| 入口 + 出口合计（`tie_word_embeddings = false`） | `embed_tokens` 与独立 `lm_head` 各占 `1.16 GiB` | 合计约 **`2.32 GiB`**（`Qwen3-0.6B` 绑定共享则省去一半） |
| `TP = 2` 每卡行数与词表对齐 | $151{,}936 \div 2 = 75{,}968$；$151{,}936 \bmod 64 = 0$ | **`75,968` 行 / 卡**（整除 64，无需补行） |
| `TP = 2` 每卡嵌入权重 | $75{,}968 \times 4{,}096 \times 2\text{ B}$ | $622{,}329{,}856\text{ B} =$ **`593.5 MiB / 卡`** |
| 单步 `All-Reduce` 逻辑载荷（`T` 个 token） | $T \times 4{,}096 \times 2\text{ B} = 8\text{ KiB} \times T$ | 单请求普通 Decode（`T = 1`）仅 **`8 KiB`**；`T = 2048` Prefill 为 **`16 MiB`** |

在 `vllm-ascend v0.34.0` 中，各卡进入嵌入层时已各自持有本步完整的 `input_ids`，`AscendVocabParallelEmbedding` 的标准 TP 路径（`_forward_standard`，内部不广播 `input_ids`）按四步执行：

1. 按本卡分片区间计算越界掩码，并将非本卡分片的编号映射到安全本地下标（如 `0`）；
2. 执行本地 `F.embedding` 查表；
3. 按掩码把越界位置对应的**输出向量行**清零；
4. 跨 TP 组执行一次 `All-Reduce` 求和，使每张卡拿到完全一致的 `[T, 4096]` 进入第 1 层。

细粒度嵌入并行默认取 `1`。只有 `embedding_tensor_parallel_size > 1` 才另外分组，普通 TP 查表不需要打开它。

下图串联了这套 `Qwen3-8B` `TP = 2` 查表流转与昇腾 `v0.34.0` 分支边界：

```wiki-diagram
file: embedding-fig-vocab-parallel-qwen3
```

每个编号只在一张卡上有非零贡献，这还带来一个便利。上游非融合路径遇到 FP8 输出，可以把每个字节当作 `int8` 归约，再恢复原类型。其他卡加进来的都是零，原有的位模式就保留下来。若两张卡都为同一位置贡献非零值，这个办法就不成立了。

需要注意两个工程细节：第一，词表表项常按 BF16（每数 2 字节）常驻显存；`Qwen3Model`（继承 `Qwen2Model`）建层时虽会把 `quant_config` 传入 `VocabParallelEmbedding`，但是否量化取决于最终解析到的 `quant_method` 与量化忽略规则，常规 W8A8 配置下嵌入表仍保留 BF16（哪些矩阵量化、哪些保留 BF16 见[量化](quantization.md#哪些矩阵是-8-位哪些保持-bf16)）；第二，这套「入口求和、出口拼接」的多卡分工详见[张量并行](tensor-parallel.md#词表入口求和出口拼接)。若需要查看双机 `DP2 × TP8` 下 `GLM-5.3-Flash`（`154,880` 词表、每卡 `19,360` 行 / `151.25 MiB`、示例请求 R1 `32 KiB` 入口归约及 MTP 每步 4 行查表）的完整算例，请直接看独立分册：[GLM-5.3-Flash 词表进出与分段采样](glm-5-3-flash-mhc-and-moe.md#词表进出与分段采样154880-词表并行共享-lm_head-与-mtp-验证)。

读完入口查表后，接着看[矩阵乘与权重](matmul-and-weights.md)，了解取出来的向量怎样被一层层投影成新的表示。

## 词表切分约束与运行期边界核对

排查词表分片时，先区分两种情况。合法编号可能落在另一张卡上，非法编号则超出整张词表的范围。

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **多卡输出全零向量** | 标准分片路径（`TP > 1`）把不属于本卡的行置零。若编号超出所有分片，求和后可能只得到零向量 | 由 [InputProcessor](token.md#会报什么错) 在入口拦截。`TP = 1` 直接查表，不保证越界时返回零 |
| **词表补齐（64 对齐）** | `pad_vocab_size` 将词表行数向上对齐到 `64` 的倍数再按 TP 均分 | `Qwen3-8B`（`151,936`）整除 `64` 无需补行；非 `64` 倍数词表规划显存时须按补齐后行数核算 |
| **预填充上下文并行（PCP）词表分片路径（`PCP > 1`）** | `enable_pcp_embedding_lmhead_weight_sharding` 默认 `True`；仅当预填充上下文并行（Prefill Context Parallel，PCP，把长提示词切给多张卡并行预填充）`> 1` 且模块匹配时改走 `TP × PCP` 切分（`_forward_with_token_exchange`） | 此时入口先在 PCP 组 All-Gather 编号，查表后经 PCP Reduce-Scatter 与 TP All-Reduce 还原；与细粒度 embedding TP 互斥 |
| **细粒度 `embedding_tensor_parallel_size` 门槛** | 默认 `1`，大于 `1` 才启用；仅适用于 MoE 模型，须满足 `data_parallel_size % module_tp_size == 0`、与实际激活的 PCP 词表分片（`PCP > 1` 且 `enable_pcp_embedding_lmhead_weight_sharding=True`）互斥，且本步 token 数不得超过静态交换缓冲容量（单独切嵌入表无需开启 `recompute_scheduler_enable`） | 违反 MoE/DP 整除或与实际激活的 PCP 词表分片同开时在启动期拦截；步内 token 超静态交换容量在 `_forward_with_token_exchange` 抛 `ValueError` |
| **多模态 `inputs_embeds` 绕过查表** | 仅在首个流水线成员入口收到非空 `inputs_embeds` 时跳过查表 | 仍受前序多模态处理器与形状类型契约约束，不能直接向任意入口塞裸外部向量 |

## 对照源码

### 怎么开

常规文本模型的入口层不需要额外开关：`Qwen3Model`（继承 `Qwen2Model`）按 `vocab_size`、`hidden_size` 与 `quant_config` 构建 `VocabParallelEmbedding`（实际加载精度取决于解析到的 `quant_method` 与忽略层配置，常见 W8A8 场景仍保留 BF16），昇腾平台自动注册替换为 `AscendVocabParallelEmbedding`。当 `TP = 1` 时直接执行本地 `F.embedding` 查表零通信；`TP > 1` 默认走 `_forward_standard` 执行「掩码索引 → 本地查表 → 越界清零 → TP `All-Reduce`」。

需要显式控制的两条扩展路径如下：

- **PCP 词表分片**：`enable_pcp_embedding_lmhead_weight_sharding` 默认 `True`，在 `PCP > 1` 且模块前缀匹配时进入 `_forward_with_token_exchange`（按 `TP × PCP` 切分，PCP 组交换编号与 Reduce-Scatter 归还后再做 TP All-Reduce）；`disable_tp` 优先回落整表复制。
- **细粒度 embedding TP**：`v0.34.0` 下 `embedding_tensor_parallel_size` 默认 `1`，设为 `> 1` 切换至 `VocabParallelMode.FINE_GRAINED`（同样走 `_forward_with_token_exchange`），须满足四项真实约束：目标模型为 MoE、`data_parallel_size % module_tp_size == 0`、与实际激活的 PCP 词表分片（`PCP > 1` 且 `enable_pcp_embedding_lmhead_weight_sharding=True`）互斥，且单步 token 数不超过静态交换缓冲容量。输出投影、MLP 和共享专家等依赖图执行的细粒度分组才要求 `recompute_scheduler_enable`。它只在 PD 分离的解码节点生效，预填充节点会忽略它，混部时开启会报错。[C8][C13][C14]

### 会报什么错

- **细粒度 TP 配置违例**：在非 MoE 模型上启用 `embedding_tensor_parallel_size`、未满足 `data_parallel_size % module_tp_size == 0`，或与实际激活的 PCP 词表分片（`PCP > 1` 且 `enable_pcp_embedding_lmhead_weight_sharding=True`）同时启用时，启动期在 `ascend_config.py` / `vocab_parallel_embedding.py` 抛 `AssertionError` 或 `ValueError`；切勿为此在非 PD 实例盲目追加 `recompute_scheduler_enable=true`（会触发 `platform.py` `ValueError`）。
- **超出静态交换容量**：细粒度路径按启动期计算的静态容量分配通信缓冲，本步 token 数超限时在 `_forward_with_token_exchange` 抛 `ValueError`（`fit the static capacity`）。
- **词表越界**。标准路径在 `TP > 1` 时按本卡分片掩码，`TP = 1` 直接查表。PCP 联合切分与细粒度 TP 在交换编号后也按分片掩码。入口仍须检查编号，见 [token 报错清单](token.md#会报什么错)。

### 源码位置

- **模型建表与 `inputs_embeds` 绕过分支**：`Qwen3-8B` 词表与不共享设定见配置 [S1]，建层与 `inputs_embeds` 分支见 `qwen3.py` 与 `Qwen2Model.forward`[C4][C12]。
- **上游词表并行与补齐**：`pad_vocab_size`、`VocabParallelEmbeddingShardIndices`、`get_masked_input_and_mask` 与 `VocabParallelEmbedding.forward`（含 TP > 1 非融合分支下 `is_fp8` 命中后按 int8 视图归约的逻辑）见 `vllm/model_executor/layers/vocab_parallel_embedding.py`（来源 2–3）[C2][C3]。
- **昇腾分派与四模式实现**：`VocabParallelMode`（`REPLICATED` / `PCP_X_TP` / `FINE_GRAINED` / `STANDARD`）、`_forward_standard`（固定 `torch.ops.vllm.all_reduce`，不再在入口改为 Reduce-Scatter）与 `_forward_with_token_exchange` 见 `vllm_ascend/ops/vocab_parallel_embedding.py`（来源 5–6）[C6]；配置开关与约束见 `vllm_ascend/ascend_config.py`（来源 7–9、11）[C7][C8][C9][C11]；离线核验快照见 [S10]（两个版本的对照见上方版本切片）。
- **数值出处与设定**：`Qwen3-8B` 的 `151,936 × 4,096`（`1.16 GiB`）、`TP = 2` 每卡 `75,968` 行（`593.5 MiB`）及 `8 KiB × T` 逻辑载荷均由模型配置与 BF16 字节宽严格推出[D]；“入口零乘法、多卡越界静默置零”由源码静态路径归纳得出[I]；6 行小表、`[0, 2, 3]` 编号及 2 卡切表数值为教学设定[A]。待核：不同批量下入口 `All-Reduce` 与 PCP 交换的实机通信耗时需在目标 NPU 拓扑实测。
