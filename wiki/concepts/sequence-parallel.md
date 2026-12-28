---
id: sequence-parallel
title: 序列并行（SP）：让局部激活按 token 分片
type: feature
legacyAnchors:
  常见误解: 哪些数据仍然需要每卡保存
  生产边界与防坑速查表: 如何核对序列切分后的通信与显存
  放到-glm-双机这套部署开了-sp-吗: vllm-ascend-里的-sp-是怎样接进去的
  异构混合模型边界glm-双机三路开关与四路残差行切: vllm-ascend-里的-sp-是怎样接进去的
  双机-16-卡混合部署三路-sp-开关4-至-8-行补齐与四路残差行切: vllm-ascend-里的-sp-是怎样接进去的
  历史镜像-db701c1f-路径与共享专家moe-接法: vllm-ascend-里的-sp-是怎样接进去的
summary: >-
  Megatron SP 配合张量并行（TP），把归一化和残差区域从各卡重复计算改为按 token 分片；沿同一组数看清部分和归约、本卡逐行计算与收集衔接，并讲清与
  CP、Ulysses 的区别及 v0.30.0 FlashComm1 接线约束。
aliases:
  - Sequence Parallel
  - 序列并行
  - SP
  - Megatron SP
  - DeepSpeed Ulysses
  - FlashComm
  - FlashComm1
  - FlashComm V1
  - enable_flashcomm1
  - enable_sp
  - enable_dense_sp
  - enable_dsa_cp
  - sp_min_token_num
  - maybe_pad_and_reduce
  - SequenceRowParallelOp
  - use_sequence_parallel_moe
chapters:
  - '15'
order: 10
sources:
  - 'https://arxiv.org/abs/2205.05198v1'
  - 'https://arxiv.org/abs/2309.14509v1'
  - 'https://docs.nvidia.com/megatron-core/developer-guide/latest/user-guide/features/context_parallel.html'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L739-L828'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L1031-L1090'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L2009-L2015'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/register_custom_ops.py#L56-L150'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/fused_moe/prepare_finalize.py#L351-L420'
  - 'vllm@ced6857a:vllm/config/parallel.py#L715-L742'
  - 'vllm@ced6857a:vllm/config/vllm.py#L1877-L1898'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: tensor-parallel
    kind: builds-on
    note: 先理解列切与行切后的完整归约结果和部分和
  - to: collective-communication
    kind: builds-on
    note: 掌握 Reduce-Scatter 和 All-Gather 的数据流与 ring 发送量
  - to: mlp-residual-norm
    kind: builds-on
    note: 理解逐 token 独立的 RMSNorm 归一化与残差相加
  - to: context-parallel
    kind: alternative-to
    note: Megatron SP 在 TP 组内按 token 切分归一化与残差激活，attention 前须 All-Gather 收齐；CP 则把长序列位置分到多卡并在 attention 内部跨卡交换 K/V 或合并 O/LSE，两者正交可叠加
contradicts: []
updated: '2026-12-03'
origin: direct
---

## 序列并行是什么？

张量并行（TP）已经把权重矩阵分给多张卡。到了两次矩阵乘之间，如果每张卡拿到同一份输出，又各自做一遍归一化，工作就重复了。Megatron 序列并行（SP）让这组卡分担归一化与残差计算，每卡只处理其中几行。

一个 token（词元，文本切分后的最小计算单位）在模型里用一行向量表示。$T$ 个 token、每行 $H$ 个数，排成 $[T, H]$ 的矩阵；$H$ 叫 hidden size（隐藏维宽度）。SP 沿 $T$ 这一维按行切开，每张卡拿到的行仍保有完整的 $H$ 个数。推理批次里的 token 可以来自多条请求，按行切分不会打乱请求归属；attention（注意力，按相关性汇总前文信息的核心算子）仍严格遵守各请求自己的可见范围。

例如把「今天 / 天气 / 很 / 好」当作 4 个示意 token。归一化按每一行自己的数值调整尺度，**RMSNorm**（均方根归一化，用每行元素的均方根来缩放该行向量）逐行独立；残差相加把子层输入加回输出，同样逐行独立。只用 TP 时，两张卡各算一遍全部 4 行；加上 SP 后，卡 0 只算前两行、卡 1 只算后两行，等下一次需要各卡处理全部行的 TP 投影之前再收集拼齐。

```wiki-diagram
file: sequence-parallel
```

图中的 **All-Reduce** 表示“把各卡的贡献按位置相加，并且每张卡都拿到整份结果”；**Reduce-Scatter** 表示“按位置相加后，每张卡只拿走属于自己的那几行”；**All-Gather** 表示“各卡交换自己那几行，拼回完整的全部行”。下半幅把本地逐行计算夹在后两种通信之间。

同名的 **DeepSpeed Ulysses** 也叫 sequence parallelism，但它解决的是长序列 attention 的分布式计算，通信位置与换维方向不同，见[SP、CP、Ulysses 是什么关系](#spcpulysses-是什么关系)。本站讲 SP 时默认指 Megatron SP；在 `vllm-ascend`（昇腾推理插件）中，对应的执行路径叫 **FlashComm1**。

沿着[请求全景](request-overview.md)进入逐层前向，借 `Qwen3-8B` 的隐藏宽度 $H = 4096$（BF16 半精度浮点每行 `8 KiB`）做形状示意：在 `TP = 2` 或 `TP = 4` 下，SP 发生在每层 attention、**MLP**（多层感知机，逐 token 的前馈网络）与 RMSNorm / 残差之间，把 $[T, 4096]$ 按行切成每卡 $[T/\text{TP}, 4096]$，并不发生在客户端拆词或调度排队阶段。

## 为什么需要它：TP 之后每张卡都在重复同一份活？

先简要回顾 TP 的成对切分（逐数推演见[张量并行页](tensor-parallel.md#两种切法各算一遍拼起来还是加起来)）。一层里的矩阵乘成对出现：第一个矩阵**按列切**，每张卡算出输出通道的一段；第二个矩阵**按行切**，每张卡只用自己那段输入和对应的几行权重，算出一份**部分和**——形状与完整结果一致，但每个元素只含本卡贡献，必须把各卡的部分和按位置相加才是真值。因此普通 TP 在行切之后做一次 [All-Reduce](collective-communication.md#all-reduce)，每张卡都拿到一整份 $[T, H]$ 结果。

问题出在紧随其后的残差相加与 RMSNorm。这两步完全逐行独立，不需要读取别的 token，可每张卡手里都攥着一模一样的 $[T, H]$，造成两重浪费：

- **计算重复**：$N$ 张卡（$N$ 是参与同一组 TP 的卡数）各自把同样的 $T$ 行归一化一遍，其中 $N - 1$ 份完全白算；
- **存储重复**：这一段的中间结果（称作激活，activation）每张卡都存一整份，$N$ 张卡存了 $N$ 份相同数据。

第一张图上半幅里，两张卡各算了 4 行；下半幅每张卡只算 $T/N$ 行。这个改写成立靠两条性质：

1. **逐行独立**：卡 0 算 token 0、1 的残差与 RMSNorm 时，用不到 token 2、3 的任何一个数；
2. **All-Reduce 可拆成两半**：[Reduce-Scatter](collective-communication.md#reduce-scatter)（求和并按行分片）接 [All-Gather](collective-communication.md#all-gather)（交换分片拼回整份），两步合起来恰好等价于一次 All-Reduce（逐块推演见[集合通信页](collective-communication.md#all-reduce)）。

SP 把这两半拉开：行切后只做 Reduce-Scatter，每张卡拿到 $T/N$ 行完整值，逐 token 步骤只算这几行；等下一对矩阵开始、其列切投影需要全部 $T$ 行输入时，再做 All-Gather 拼回整份。**中间区域一直保持按 token 分片，到了需要完整行集合的投影前才收集。**

标准 attention + 稠密 MLP（所有 token 都经过的常规前馈网络）的前向每层有两处这样的边界，两次 All-Reduce 变成两次 Reduce-Scatter 加两次 All-Gather。论文提出 SP 最初面向训练场景：训练需把归一化等激活保留到反向传播，按序列维切开能大幅压低激活显存。本页讲的是推理前向布局，不能直接把训练显存收益照搬成推理实测结论。

## 怎么做：一次 All-Reduce 拆成两半，中间只算自己的行？

用一个能手算的数学例子（数值为教学示意，算式严格成立）：2 张卡，4 个 token（「今天 / 天气 / 很 / 好」），隐藏维 $H = 2$。刚做完行切矩阵乘，两张卡各自持有 4 行 × 2 列的部分和：

| token | 卡 0 的部分和 | 卡 1 的部分和 | 两者相加（真值） |
| --- | --- | --- | --- |
| token 0 | `[1, 3]` | `[0, 4]` | `[1, 7]` |
| token 1 | `[3, 1]` | `[4, 0]` | `[7, 1]` |
| token 2 | `[2, 2]` | `[3, 3]` | `[5, 5]` |
| token 3 | `[8, 15]` | `[9, 16]` | `[17, 31]` |

每一行的真值都要两张卡的部分和相加才能得到。接下来对每个 token 做 RMSNorm：为聚焦 SP 本身，先略去残差相加，并设可学习缩放系数 $\gamma = 1$、防除零常数 $\varepsilon = 0$（完整公式见[前馈与归一化页](mlp-residual-norm.md#rmsnorm-怎样调整向量尺度)）。

下方交互图用**四通道的扩展示例**保留完整矩阵：把表中的每行 `[a,b]` 扩为 `[a,b,b,a]`，两卡的部分和都按这个规则扩展。例如“今天”先得到 `[1,3,3,1]+[0,4,4,0]=[1,7,7,1]`，RMS=5，归一化结果为 `[0.2,1.4,1.4,0.2]`。切分仍按行，每张卡暂时持有 2×4；All-Gather 后各持有完整 4×4。末段另用一个 4→2 的示意投影：两卡分别持有权重列 `[1,2,−1,1]` 和 `[3,1,1,−1]`，各读取全部四个输入通道。“今天”得到输出 1.8、3.2，合起来是两个不同的输出通道，不再相加。

```wiki-scene
parallel-mechanism:1
```

下方静态分格图和手算继续使用表中的两通道例子，方便逐格核对两张卡之间发送的每一块数值：

```wiki-diagram
file: sequence-parallel-steps
```

**第 1 步 Reduce-Scatter：只把属于自己的行加齐。** 约定 token 0、1 归卡 0，token 2、3 归卡 1。卡 1 把 token 0、1 的部分和 `[0, 4]`、`[4, 0]` 发给卡 0，卡 0 加进自己的 `[1, 3]`、`[3, 1]` 得 `[1, 7]`、`[7, 1]`；同时卡 0 把 token 2、3 的 `[2, 2]`、`[8, 15]` 发给卡 1，卡 1 加出 `[5, 5]`、`[17, 31]`。此后每张卡只保留 2 行完整值。

**第 2 步 本卡计算：各自只算自己的两行。** 以卡 0 的 token 0 为例（$\gamma = 1,\; \varepsilon = 0$，示意）：

$$\text{RMS}(x_0) = \sqrt{\frac{1^2 + 7^2}{2}} = \sqrt{25} = 5, \qquad \text{RMSNorm}(x_0) = \frac{[1,\, 7]}{5} = [0.2,\, 1.4]$$

| 步骤（卡 0 · token 0，示意） | 算式 | 结果 |
| --- | --- | --- |
| 完整值（Reduce-Scatter 后） | $[1,\, 3] + [0,\, 4]$ | **$[1,\, 7]$** |
| 平方的平均 | $(1^2 + 7^2) \div 2 = 50 \div 2$ | **$25$** |
| 均方根 | $\sqrt{25}$ | **$5$** |
| 归一化结果 | $[1 \div 5,\, 7 \div 5]$ | **$[0.2,\, 1.4]$** |

同理，卡 0 算出 token 1 为 `[1.4, 0.2]`；卡 1 算出 token 2 为 `[1, 1]`（均方根 5）、token 3 为 `[0.68, 1.24]`（均方根 25）。这一步两卡之间零通信。

**第 3 步 All-Gather：拼回完整的 4 行。** 两卡互发算好的 2 行并按顺序拼齐，双方都得到完整的 4 行归一化结果，与普通 TP 下 All-Reduce 后各自算 4 行在数学上完全一致（工程上因浮点归约顺序与算子融合差异，不保证逐 bit 相同）。同时须注意两件事：**每行 $H$ 维必须保持完整**，若把 $H$ 维拆开就得跨卡合并平方和统计量；且**残差必须按相同行边界切分**，避免错加到别的 token 上。

## 下一次矩阵乘为什么又要收齐输入？

沿用 token 0 的归一化结果 `[0.2, 1.4]`，看它交给下一次列切投影后发生什么。设这次完整权重为两列：第 0 列 `[1, 2]` 在卡 0，第 1 列 `[3, 1]` 在卡 1。每张卡要为全部 4 个 token 计算自己负责的输出列。

All-Gather 之前，token 0 的这一行只在卡 0，卡 1 缺少计算第 1 列的输入；token 2、3 则相反。收集后，两卡都有全部 4 行，但各自仍只存自己的权重列（每卡得到自己负责的完整输出列，此处无需把两列相加，也不必立刻拼在同一张卡；数值为示意）：

| 参与卡（token 0 接入下一次列切投影） | 本地权重列与点积算式 | 本地输出列 |
| --- | --- | --- |
| 卡 0（第 0 列） | $0.2 \times 1 + 1.4 \times 2$ | **$3.0$** |
| 卡 1（第 1 列） | $0.2 \times 3 + 1.4 \times 1$ | **$2.0$** |
| 两卡共同表示的输出行 | 逻辑拼接（无须立刻求和或收集） | **$[3.0,\, 2.0]$** |

**收齐行，是这套 TP 权重分工的要求。** 单独看线性投影或 MLP，它们也能逐 token 计算；但这里各卡只存部分权重，必须拿到全部输入行才能算出完整的输出通道。真正需要跨位置读取历史的是 attention 的查询打分与加权汇合（Q 是当前查询，K 供匹配，V 是被汇合的内容）；Megatron SP 在 TP 投影前已恢复组内行集合，不把 attention 内部按查询位置拆给 SP 卡，跨位置分布式 attention 交由[上下文并行（CP）](context-parallel.md)处理。

## 放回完整一层，哪里按行分工、哪里按通道分工？

以常规的「attention 子层 + 稠密 MLP 子层」为例：attention 的不同头天然可按列分工，MLP 在列切升维后逐通道激活、再行切降维得到部分和。沿同一个 token 追踪完整一层，数据布局如下交替：

| 走到哪里 | 每张卡持有什么 | 下一步如何衔接 |
| --- | --- | --- |
| 子层入口的残差、RMSNorm | 部分 token 行，完整 $H$ 维 | All-Gather 收齐组内 token 行 |
| attention 的 Q/K/V 投影或 MLP 升维 | 全部组内 token，本卡负责的头或通道 | 本地 attention 或逐通道激活 |
| attention 输出投影或 MLP 降维 | 全部组内 token 的 $H$ 维部分和 | Reduce-Scatter 相加并重按行分片 |
| 下一子层的残差、RMSNorm | 部分 token 行，完整 $H$ 维 | 保持行分片，直到下一次列切投影前再收集 |

标准前向每层有两处这样的边界（attention 出口接 MLP 入口、MLP 出口接下一层 attention 入口），对应两次 Reduce-Scatter 加两次 All-Gather，替换原本的两次 All-Reduce。表中的“全部组内 token”指当前 TP 组处理的行集合；若与 CP 叠加，它只是全序列的一段。

```wiki-diagram
file: sequence-parallel-layer
```

图中沿纵向走完一个子层再回到相同的 SP 入口布局：token 身份不变，权重分片不动，切换的只是激活按行分还是按通道分。

## 省下了什么，又要付出什么？

**在形状、数据类型相同且不额外补齐时，一次 TP 边界的理想发送载荷完全相等。** 用上面的小算例验证：卡数 $N = 2$，每卡完整张量 $M = 4 \text{ 行} \times 2 = 8$ 个数（ring 通信量口径见[集合通信页](collective-communication.md#通信量里的-n-和-m-到底数什么)）：

$$\text{Send}_{\text{RS}} + \text{Send}_{\text{AG}} = \frac{N - 1}{N} M + \frac{N - 1}{N} M = \frac{2(N - 1)}{N} M = \text{Send}_{\text{All-Reduce (ring)}}$$

| 做法与阶段（$N = 2,\; M = 8$ 个数，示意） | 每卡发出算式 | 每卡发出数与内容 |
| --- | --- | --- |
| SP · Reduce-Scatter | $(N - 1) \times M \div N = 1 \times 8 \div 2$ | **4 个数**（卡 0 发出 token 2、3 的部分和） |
| SP · All-Gather | $(N - 1) \times M \div N = 1 \times 8 \div 2$ | **4 个数**（卡 0 发出 token 0、1 的归一化结果） |
| **SP 合计** | $4 + 4$ | **8 个数** |
| **All-Reduce（ring）** | $2 \times (N - 1) \times M \div N = 2 \times 1 \times 8 \div 2$ | **8 个数** |

**省下的是分片区域的激活显存和重复计算。** 借 `Qwen3-8B`（$H = 4096$，BF16 每数 2 字节，每行 `8 KiB`）做单张量形状示意：面对一段 $T = 2048$ 个 token 的批输入，完整激活 `[2048, 4096]` 占 **`16 MiB`**；按 `TP = 4` 加 SP 切成每卡 `[512, 4096]` 后，该段归一化与残差激活降为 **`4 MiB`**（同时省去 3/4 重复逐行计算）。但标准 Megatron SP 不改 TP 权重分片，也不自动缩小 [KV cache](kv-cache.md)（键值缓存，保存历史 K/V 的显存池），整卡显存不会简单除以卡数。

**必须权衡的三笔代价：**

- **调用次数翻倍，载荷相等不等于耗时相等**：一次 All-Reduce 拆成 Reduce-Scatter 与 All-Gather 两次集合通信，各有启动与同步开销；小批次下固定延迟容易盖过省下的逐行计算。
- **行数不整除必须补齐（padding）**：Reduce-Scatter 要求 $T$ 能被 $N$ 整除，不整除时须补齐空行（补齐行数 $(N - T \bmod N) \bmod N$，如 $T = 5, N = 2$ 补到 6 行）再通信，All-Gather 后裁掉；多 [DP](data-parallel.md)（数据并行，多副本独立调度请求）组下还要先把各组行数对齐到最大值的 $N$ 倍数。
- **分开衡量四项指标**：评估收益时，应把分片区激活占用、通信输入精度与形状、实际链路流量和端到端时延分开实测，不能只凭其中一项外推其余项。

## SP、CP、Ulysses 是什么关系？

Megatron SP 消除 TP 组内归一化与残差激活重复；[CP（Context Parallelism，上下文并行）](context-parallel.md)把长序列的不同位置分到多张卡，并在 attention 内跨卡交换远端 K/V 或合并分段输出与归一化分母对数和（LSE）；**DeepSpeed Ulysses** 则在 attention 前后用 All-to-All 在「位置切分」与「头切分」之间转置布局。下图把 4 卡 `TP2 × CP2` 正交网格与 Ulysses 换维并排对照：

```wiki-diagram
file: sp-fig-sp-cp-ulysses-grid
```

- **Megatron SP 与 CP 正交组合**：如图左（4 卡、8 token 示意），卡 0、1 构成 TP 组 0（负责前 4 个位置），卡 2、3 构成 TP 组 1（负责后 4 个位置）。SP 只在水平 TP 组内工作——归一化时每卡 2 行，组内 All-Gather 后每卡拿回本组 4 行（绝不收齐全序列 8 行）；CP 沿垂直组 `{0, 2}`、`{1, 3}` 在 attention 内部交换远端 K/V。
- **DeepSpeed Ulysses（同名 SP，机制不同）**：如图右，Ulysses 用一次 All-to-All 把 `[T/2, 全部头]` 转置为 `[完整 T, 头/2]`，各卡本地算完所负责头的全序列 attention 后，再用逆向 All-to-All 切回（与 Ring Attention 组合细节见[CP 页的 Ulysses 一节](context-parallel.md#ulysses-怎样把位置分工换成头分工)）。

## vllm-ascend 里的 SP 是怎样接进去的？

在 `v0.30.0` 主基线中，**FlashComm1** 是昇腾侧开启 SP 的统一开关（`--additional-config '{"enable_flashcomm1": true}'` 或环境变量 `VLLM_ASCEND_ENABLE_FLASHCOMM1=1`，默认关闭）。下图汇总 TP 边界拆分与 `vllm-ascend` 的四条关键工程约束：

```wiki-diagram
file: sequence-parallel-fig-rs-ag-pcp
```

`v0.30.0` 把 SP 接线收敛为四条清晰规则（四版本演进矩阵见文末折叠核验区）：

1. **统一判定 `enable_sp()`**：不再使用旧版稠密 `1000` token 经验门槛与 `SequenceRowParallelOp`，改为 `use_sequence_parallel_moe or enable_dense_sp`。其中 **MoE（混合专家）序列并行**由 `use_sequence_parallel_moe` 决定——上游原版默认要求开启[专家并行（EP）](expert-parallel.md)、`TP > 1` 且 `DP > 1`，但 `vllm-ascend` 通过并行配置补丁（`patch_parallel_config.py`）放宽了限制：只要开启 FlashComm1、EP 与 `TP > 1`，**单组 `DP = 1` 同样支持 MoE 序列并行**（关闭 FlashComm1 时，昇腾会把 `all2all_backend` 改写为 `flashinfer_all2allv` 来禁用该路径）；**昇腾稠密 SP**（`enable_dense_sp`）当前仅覆盖已核对的 `Qwen3.5` 稠密族，要求 `TP > 1`、流水线并行 `PP == 1` 且显式打开 FlashComm1（`PP > 1` 时告警回退）。
2. **MoE 入口与共享专家布局**：在 MoE 走 **AllGather** 路径且启用 SP 时，`PrepareAndFinalizeWithAllGather._prepare_with_ep_group` 在 EP 组收集 token 行与路由分数（W8A8［权重与激活均 8 位整数量化］动态量化路径先量化为 INT8 连同逐 token 尺度一起收集，出口 Reduce-Scatter 仍输出 BF16）；走 **MC2**（通算协同快路径）时，各卡已持有分片行，跳过入口补齐切分。在 `v0.30.0` 中，**单纯开启 SP 不会把共享专家权重改为逐卡复制**——共享专家切分与 SP 解耦，默认仍按 TP 切分；只有显式开启共享专家 DP（`enable_shared_expert_dp`、`shared_expert_dp_enabled()`）时，共享专家才改为**每卡常驻一整份权重**、只算本卡分片行并省去末尾 TP All-Reduce（见[TP 页特殊层边界](tensor-parallel.md#特殊注意力的切分边界gqa-复制mla-潜向量与线性注意力)）。
3. **`SP + PCP > 1` 批长倍数对齐**：同时开启 SP 与预填充上下文并行（PCP > 1）时，`max_num_batched_tokens`（单步最大 token 预算）必须能被 `tp_size × pcp_size` 整除；若不整除，配置初始化会告警并自动向上补齐至该倍数（属于容量对齐，不增加真实输入 token）。
4. **`SP + PP > 1` 的 `+rms_norm` 注入**：`v0.30.0` 若经上游图编译改写 `PassConfig.enable_sp` 同开 `SP + PP > 1` 且未显式禁用 `-rms_norm`，上游会自动向 `custom_ops` 追加 `+rms_norm` 以避开追踪报错（`v0.32.0rc+` 上游已移除 `PassConfig.enable_sp`）。

关于异构混合模型在双机 16 卡（TP8/DP2/EP16）下为何默认关闭三路 SP 开关，以及强开后 4→8 行补齐与四路残差（mHC，多流超连接）按行切分的静态推演，已归档至独立全案分册：[GLM-5.3-Flash 并行与通信分册](glm-5-3-flash-parallel-comm.md#高阶并行耦合边界sp细粒度-tppp-段间交接与-dcp-与-kvpp)。

## 哪些数据仍然需要每卡保存

RMSNorm 要用一整行的平方和。按 token 行分工，每卡仍有完整的 $H$ 维，可以在本地完成归一化。若切开 $H$ 维，就要跨卡汇总。下一次 TP 投影前又会收齐各行；跨位置切分注意力则属于 CP 或 Ulysses。

SP 主要节省分片区的激活，KV cache 和普通 TP 权重不会随之等比例缩小。在 `v0.30.0` 中单纯开启 SP 也不会触发共享专家权重复制；只有额外开启共享专家数据并行复制（`enable_shared_expert_dp`）时，共享专家才会由 TP 分片改为每卡常驻一整份。

## 如何核对序列切分后的通信与显存

理想 ring 的发送量可与 All-Reduce 相同，但调用次数、补齐行、算子融合和通信重叠都会改变时延。W8A8 下，MoE AllGather 入口激活可以按 INT8 收集，路由分数、缩放系数和行切出口的 BF16 Reduce-Scatter 仍须单独计算。

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **稠密模型盲目开 FlashComm1** | `enable_dense_sp` 仅对 `Qwen3.5` 稠密族且 `TP > 1, PP == 1` 生效；其他稠密模型不走稠密 SP | 配置阶段打告警并回退常规 TP；勿误以为传入 `enable_flashcomm1` 就对任意稠密模型生效 |
| **MoE 开了 FlashComm1 但未生效** | 昇腾补丁允许 `DP = 1`（仅需 `EP` 开启、`TP > 1` 与 FlashComm1），但未开 EP 或 `TP == 1` 时 `use_sequence_parallel_moe` 仍为假 | 不满足时告警 `does not support sp MoE. Disabling`；检查 `--enable-expert-parallel` 与 `TP > 1` |
| **`SP + PCP > 1` 批长被静默上调** | `max_num_batched_tokens` 不能被 `tp_size × pcp_size` 整除 | 启动打印 warning 并向上取整，可能抬高显存探测峰值；建议手动设为 `tp_size × pcp_size` 倍数 |
| **小批 Decode 开 SP 负优化** | $T$ 远小于或不能整除 `TP` 时，空行补齐与两次集合调用固定开销占主导 | 结合真实批次分别测量激活显存、链路字节与端到端时延，纯小批场景慎开 |
| **共享专家权重反增（仅限 `enable_shared_expert_dp`）** | `v0.30.0` 中单纯开启 SP 不复制共享专家权重；仅在额外开启 `enable_shared_expert_dp` 后，共享专家才由 TP 切分改为每卡整份 | 开启共享专家 DP 时按每卡整份共享专家规划显存，避免挤压 KV 池 |
| **跨版本开关变更（`v0.32.0rc+` / `v0.34.0+`）** | `v0.32.0rc+` 移除上游 `PassConfig.enable_sp` 与 `enable_dsa_cp`；`v0.34.0+` 与 `quantized_all_reduce_config` 互斥 | 升级前清理旧图改写配置；与量化归约同开时后者会被告警关闭 |

## 对照源码

### 怎么开与开销边界

- **FlashComm1 入口**：通过 `--additional-config '{"enable_flashcomm1": true}'` 或环境变量 `VLLM_ASCEND_ENABLE_FLASHCOMM1=1` 开启，默认关闭；`v0.30.0` 下若开启 `enable_dsa_cp`（动态稀疏注意力上下文并行开关）会联动打开 FlashComm1[C4]。
- **上游派生属性与昇腾补丁**：上游原版 `ParallelConfig.use_sequence_parallel_moe` 要求 EP、`TP > 1`、`DP > 1` 且兼容 `all2all_backend`[C9]，昇腾 `patch_parallel_config.py` 放宽为开启 FlashComm1 时 `DP = 1` 亦支持；共享专家仅在 `shared_expert_dp_enabled()` 时逐卡复制（与 SP 解耦，见 `ops/linear_op.py#L432-L441`）；`v0.30.0` 仍保留上游 `PassConfig.enable_sp`（同开 `PP > 1` 时自动追加 `+rms_norm`）[C10]，`v0.32.0rc+` 上游已移除该字段。
- **校验与日志**：开启 `SP` 时 `platform.py` 校验 `tp_size > 1` 与 MoE 须开 EP[C6]；不满足条件时告警回退，满足 `PCP > 1` 且批长不整除时告警上调 `max_num_batched_tokens`[C4]。

### 源码位置

- **论文与概念定义**：Megatron SP 的层内边界与前向通信载荷等价关系见 Korthikanti et al. 2022 §4.2.2[S1]；DeepSpeed Ulysses 的 All-to-All 换维见其论文图 2[S2]；SP 与 CP 的正交组合规范见 Megatron-Core CP 文档[S3]。
- **`v0.30.0` 开关、判定与对齐**：`ascend_config.py` 解析 `enable_flashcomm1`、禁用时改写 `all2all_backend` 并执行 `SP + PCP > 1` 批长向上补齐[C4]；`utils.py` 实现 `enable_dense_sp` 与 `enable_sp()` 统一判定[C5]；`platform.py` 负责前置校验[C6]。
- **集合通信封装与 MoE 入口**：`register_custom_ops.py` 提供 `_maybe_all_gather_and_maybe_unpad_impl`、`_maybe_pad_and_reduce_impl` 及共享专家归约分支[C7]；`prepare_finalize.py` 实现 AllGather 路径在 SP 下的 `_prepare_with_ep_group`[C8]。
- **推演与待核边界**：4 token / 2 通道与 3D 4 通道手算、$\gamma=1, \varepsilon=0$ 及 `Qwen3-8B` 单张量 `16 MiB → 4 MiB` 形状示意为教学设定与推导[A][D]；推理场景不保存反向激活，不能照搬训练论文的显存节省比例，实际端到端耗时收益须在目标卡型和真实批次上实测[I]。
