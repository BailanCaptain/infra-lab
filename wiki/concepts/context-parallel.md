---
id: context-parallel
title: 上下文并行（CP）：怎样分位置，又怎样算完整 attention
type: feature
legacyAnchors:
  放到-glm-双机这套部署开了-cp-吗: pcp-与-dcp-组合部署约束与报错核对
  异构混合模型边界glm-稀疏-mla-的-dcp-收益与三道门槛: pcp-与-dcp-组合部署约束与报错核对
  稀疏-mla-与-kda-混合层dcp-容量推演与三道门槛: pcp-与-dcp-组合部署约束与报错核对
  常见误解: cpsp-和-chunked-prefill-分别改变什么
  生产边界与防坑速查表: pcp-与-dcp-组合部署约束与报错核对
summary: >-
  长序列怎样分给多张卡，为什么会头尾配对；用同一组位置追踪 All-Gather、Ring Attention 和 Ulysses，演算局部结果怎样按 LSE 恢复完整
  attention，再对照 v0.30.0 至 main 的 Ascend PCP/DCP 三条路径、权重切分与耦合边界。
aliases:
  - Context Parallel
  - 上下文并行
  - CP
  - PCP
  - DCP
  - Prefill Context Parallel
  - Decode Context Parallel
  - 前缀上下文并行
  - 解码上下文并行
  - prefill_context_parallel_size
  - decode_context_parallel_size
  - cp_kv_cache_interleave_size
  - enable_cp
  - enable_dcp
  - enable_pcp
  - DSA-CP
  - Hierarchical CP
  - 层次 CP
  - log-sum-exp
  - AscendAttentionCPImpl
  - AscendMlaCPImpl
  - AscendAttentionDCPImpl
  - Ring Attention
  - Ulysses
  - zigzag
  - 头尾配对
chapters:
  - '15'
order: 20
sources:
  - 'https://docs.nvidia.com/megatron-core/developer-guide/latest/user_guide/features/context_parallel.html'
  - 'https://arxiv.org/abs/2310.01889'
  - 'https://arxiv.org/abs/2309.14509'
  - 'https://docs.nvidia.com/nemo/megatron-bridge/nightly/training/hierarchical-context-parallel.html'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/context_parallel.md#L1-L133'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/context_parallel.md#L1-L202'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1650-L1712'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/pcp_manager.py#L225-L250'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/block_table.py#L251-L275'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/utils.py#L320-L329'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/context_parallel/common_cp.py#L241-L290'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/indexer_kpool.py#L491-L505'
  - 'vllm@ced6857a:vllm/config/parallel.py#L120-L550'
  - 'vllm@ced6857a:vllm/distributed/parallel_state.py#L1580-L1595'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_coordinator.py#L492-L565'
  - 'raw:sha256-d05316afd5f863583efbb497ab7e97f2e4720e590792b0b2c6a475111ba97982.md#L1-L765'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L576-L829'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/vocab_parallel_embedding.py#L107-L137'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: attention-qkv
    kind: builds-on
    note: 先理解完整的评分、softmax 与 V 汇合
  - to: ascend-flash-attention
    kind: builds-on
    note: 在线 Softmax 与 LSE（log-sum-exp）分块合并的代数恒等式是 CP 跨卡汇聚局部 attention 输出的数学基础
  - to: collective-communication
    kind: builds-on
    note: 理解交换、收集与归约
  - to: block-table
    kind: builds-on
    note: 理解逻辑位置与物理存储槽位
  - to: sequence-parallel
    kind: alternative-to
    note: Megatron SP 在 TP 组内按 token 切分归一化与残差激活，attention 前须收齐；CP 则沿序列位置跨卡切分 attention 计算或 KV 历史，两者正交可叠加
contradicts: []
updated: '2026-12-07'
origin: direct
---

## 上下文并行是什么？

单条序列拉长到数万乃至十余万个位置时，单张加速卡既难以容纳整条序列的中间向量与历史缓存，也要独自承受随长度成倍攀升的注意力计算。**context parallelism**（CP，上下文并行）让多张卡分担同一条长序列的不同位置，并通过通信完成这些位置之间的 attention（让一个位置按相关程度读取其他位置的信息）。文本会切成 token，一个 token 对应模型中的一行向量；计算途中产生的这些向量称为激活。按位置分工，可以减少每张加速卡负责的 token 数及相应存储。

例如一篇输入分成 8 个 token，编号 0～7（示意）。先把前 4 个位置交给卡 0，后 4 个交给卡 1。向量乘权重矩阵叫线性投影，调整自身数值尺度叫归一化，多次投影与逐元素的非线性变换组成前馈网络（MLP）；这些都可以用本位置的数据计算。到了 attention，卡 1 上的位置 7 还需要读取卡 0 的位置 0～3，通信就发生在这里。

```wiki-diagram
file: context-parallel-overview
```

attention 中，每个位置先得到三个向量：Q（query，当前查询）、K（key，供查询匹配）和 V（value，被取回的内容）。查询与允许访问的 K 打分，经 softmax 转成总和为 1 的权重，再对 V 加权相加。普通因果自注意力规定位置 i 只能读位置 0～i，包括自己。切到不同卡以后，这个规则和计算目标保持不变。

这里分的是同一条请求的位置；[DP（数据并行）](data-parallel.md)主要把不同请求或样本分给不同执行组，[TP（张量并行）](tensor-parallel.md)主要分权重的通道。CP 可以和 TP 组合；单独使用 CP 的教学图中，各位置仍经过同一个模型的各层，权重没有因位置分片而少一部分。

在[一条请求的逐层前向](one-request.md#第-4-站-逐层前向每张卡上的形状通信和字节)里，prefill（预填充）是计算输入 prompt 的位置，decode（解码）是继续生成新位置。训练或 prefill 可以分摊一批查询；普通逐 token decode 每条请求通常只有一个新查询，主要需要分摊它要读取的长历史。后文分别解释通用算法与 Ascend 的 PCP（预填充上下文并行）/ DCP（解码上下文并行），避免把某个推理实现当成所有 CP 的定义。

## 为什么需要它，代价是什么？

长序列增加了计算量和存储量。对于长度 T 的普通密集因果 attention，合法的查询—键组合有 T(T+1)/2 对，T 加倍时这部分工作量约增至四倍。线性投影、MLP 的位置数也增加，但它们按 T 线性增长。首次回答要等待这些前向步骤完成，瓶颈随模型和长度变化。

每层的激活要存放，推理还要把算好的 K/V 留作后续生成使用，这叫 [KV cache](kv-cache.md)。有些 TP 布局还会复制相同 KV，例如 [MLA（多头潜在注意力）](mla.md) 把 K/V 压缩后缓存，采用逐卡复制布局时，这份历史就在各 TP 卡上重复保存。CP 可以分摊位置对应的计算和存储；单张卡不必长期持有整条序列的全部位置数据。

代价是每层 attention 要取得远端位置的信息。可以收集 K/V、分块轮换 K/V，或先移动查询再合并局部输出；对应的峰值缓冲、通信次数和等待方式不同。使用等长分块时，长度不能整除就要补齐；重排位置还要保存恢复下标。短序列、小批次尤其要比较通信开销与节省的计算时间，才能判断收益。

## prefill 的位置怎么分才公平？

[因果掩码](attention-qkv.md#因果掩码限定每个位置能访问的历史)让每个位置的工作量都不一样：位置 0 只有 1 个可见的键，位置 7 有 8 个。总合法查询—键组合为 $\sum_{i=1}^{8} i = 36$ 对，所以按前后对半分，两张卡的活差得很远，而头尾配对刚好均分：

| 切分方式（长度 8 的因果序列） | 分到位置与合法查询–键组合算式 | 每卡合法组合数 |
| --- | --- | --- |
| 对半切 · 卡 0 | 位置 0–3：$1 + 2 + 3 + 4$ | **10 对** |
| 对半切 · 卡 1 | 位置 4–7：$5 + 6 + 7 + 8$ | **26 对** |
| **头尾配对 · 卡 0** | 位置 0、1、6、7：$1 + 2 + 7 + 8$ | **18 对** |
| **头尾配对 · 卡 1** | 位置 2、3、4、5：$3 + 4 + 5 + 6$ | **18 对** |

下面的 PCP 交互机制图先用等权算例看位置分工：每个能读到的位置都占 1 份。位置 7 读取 8 行，第 0 通道为 1、3、5、7、9、11、13、15，加起来是 64，再除以 8 份，得到平均值 8。权重不等时为什么也要除以权重总和，放在 Ring 之前单独讲；Ring、DCP 图使用那里两块权重不等的算例。

```wiki-scene
parallel-mechanism:2
```

Prefill 的输入位置已知，各卡可并行投影本层 Q、K、V。后段查询需要前段的 K、V，无须等前一张卡算完本层输出。因此连续分配也能算对。头尾配对改变的是负载分布：较早的查询需要读取的位置少，较晚的查询需要读取的位置多，两者放在一张卡上可以平衡这部分工作。上面的 18/18 统计的是合法组合数，实际内核还受分块、补齐、访存和通信影响，不意味着耗时严格相等。

若同样 8 个位置分给 **4 张卡**，就得到“卡 0 为什么负责位置 7”的情形：卡 0 负责 0、7，卡 1 负责 1、6，卡 2 负责 2、5，卡 3 负责 3、4，每卡都是 9 对合法组合。连续分成 0～1、2～3、4～5、6～7 时，则分别是 3、7、11、15 对。卡号只是执行归属，序列位置仍保留原编号。

在 prefill 中，输入 prompt 的 token 已经全部给出，同一层各位置的 Q/K/V 可以从该层输入计算。位置 7 不需要等待位置 0 的本层 attention 输出；它需要的是本层位置 0～7 的 K/V。**位置 7 放在卡 0，仍然读取 0～7，不会读取未来位置。**通信提供远端 K/V，位置编号用于应用正确的因果掩码。

昇腾的 PCP 正是采用这种头尾配对（Zigzag / DualChunkSwap 分段）：序列先按 $2 \times \text{PCP}$ 切块，第 `r` 张卡领第 `r` 块与第 `2×PCP−1−r` 块，并在 `AscendPCPManager` 中记录恢复下标 `hidden_restore_idx` 供末段归序；decode 请求则按 `decode_ordinal % pcp_world_size` 轮询分派。这个配对方式可以与不同的 attention 通信算法结合，CP 本身不要求所有实现都使用它。

## 分开以后，attention 怎样拿到远端 K/V？

仍用上面的两卡头尾布局：卡 0 负责查询 0、1、6、7，卡 1 负责查询 2、3、4、5，并先从本卡输入计算对应的 Q/K/V。以卡 0 的 Q₇ 为例，本地已有 K/V₀、₁、₆、₇，缺少 K/V₂、₃、₄、₅。

一种直接做法是 **[All-Gather](collective-communication.md#all-gather) K/V**：两卡交换自己的 K/V，按原始位置拼成完整集合，再分别计算本卡 Q 对允许位置的 attention。Q₇ 此时能够读取 0～7；Q₁ 虽然也拿到了后面的 K/V，因果掩码仍只允许它读取 0、1。算完后，卡 0 持有输出 0、1、6、7，卡 1 持有输出 2、3、4、5，输出继续交给这些位置的后续投影和 MLP。

这里完整 K/V 可以只是本层计算期间的临时缓冲，输出仍按位置分工。它容易理解，代价是通信完成前的等待和收齐 K/V 的峰值空间。另一种做法是分块到达、分块计算：Ring Attention 就采用这个思路。分块以后每次只读到一部分历史，所以先弄清一个问题：读回的内容为什么还要除以权重总和。

## 为什么取回的内容还要除以权重总和？

**attention 要得到的是“按相关程度混合后的一份内容”。** V 是历史位置提供的内容向量，Q 与 K 的匹配决定各行 V 在结果里占多大比例。输出仍是一行向量，随后进入本层输出投影、残差和后续层，更新当前 token 的表示；它不是把历史文字直接拼成一段回答。

先只看一个通道：同一个查询读历史块 A，得到局部结果 **10**，权重合计 **2**；读历史块 B，得到局部结果 **30**，权重合计 **6**。这里的权重还没换成占比，B 应占 A 的三倍。下面把每个权重单位画成一格，看看除法前后有什么不同。

```wiki-diagram
file: context-parallel-merge
```

**除以 8，就是把“2 份 A 加 6 份 B”变成“¼ 份 A 加 ¾ 份 B”。** 图中 200 是带着全部权重累积的内容；25 才是按占比混合后的一份输出。两块各有 4 个位置，却不各占一半：决定占比的是权重，而不是位置数。这里权重和恰好为 8，换一组匹配评分就可能是别的数。

直接算 **10 + 30 = 40**，等于两块各取一整份；直接平均 **(10 + 30) ÷ 2 = 20**，等于两块各取一半。两种做法都丢掉了图中的 **2∶6**。正确结果 **25** 更靠近权重较大的 B。

### 图中的 10、30 和权重 2、6 从哪里来？

匹配评分取指数后，得到大于零的**未归一化权重**；每个权重除以所有合法位置的权重总和，才得到总和为 1 的**占比**。这个“取指数，再除以总和”的过程就是 softmax。上图先把同一历史块的贡献合在一起，下面展开到每个位置。

下面贯穿同一个两块历史的算例。只看位置 7 的查询 Q₇、一个 attention 头（独立的一套查询匹配与 V 汇合）、V 的一个通道；真实 V 有多个通道，对每个通道使用相同的占比。Q₇ 能读取全部 8 个位置。所有数字都是教学示意，不是词语的真实相关程度。

| 历史块 | 原始位置 | 每个位置的未归一化权重 | V 的这个通道 |
|---|---|---|---|
| A | 0、1、6、7 | 0.5 | 4、8、12、16 |
| B | 2、3、4、5 | 1.5 | 24、28、32、36 |

**A 的四行各带 0.5，合计权重 2；B 的四行各带 1.5，合计权重 6。** 后面交互图里的“权重总份额”指这个权重和；“份”不是 token 数或通道数。

可以先把各行 V 乘未归一化权重，再把它们加起来，最后统一除以总权重。这和先算每行占比再乘 V 完全等价，因为每一项的分母相同。图里的“内容总和”就是这个**还没除以总权重的加权和**：它是中间量，不是要交出去的上下文。下式以 $U$ 记加权内容之和、$Z$ 记未归一化权重之和、$O$ 记除法之后的输出（图中用中文表示同一组量，数为示意）：

$$O = \frac{U_0 + U_1}{Z_0 + Z_1} = \frac{20 + 180}{2 + 6} = 25 = \frac{1}{4}\times 10 + \frac{3}{4}\times 30$$

| 计算阶段（从两块历史得到一份上下文，示意） | 算式 | 结果 |
| --- | --- | --- |
| 历史块 A（位置 0、1、6、7） | $Z_0 = 4 \times 0.5 = 2$；$U_0 = 0.5 \times (4 + 8 + 12 + 16) = 20$ | 局部输出 $O_0 = 20 \div 2 =$ **10** |
| 历史块 B（位置 2、3、4、5） | $Z_1 = 4 \times 1.5 = 6$；$U_1 = 1.5 \times (24 + 28 + 32 + 36) = 180$ | 局部输出 $O_1 = 180 \div 6 =$ **30** |
| 两块合并（按全局权重总和或两块占比） | $(20 + 180) \div (2 + 6) = \tfrac{1}{4}\times 10 + \tfrac{3}{4}\times 30$ | 完整输出 $O =$ **25** |

**为什么不能直接交出 200？** 它包含了 8 份权重的内容，除以 8 才得到按比例混合的一份。一个检验办法是把所有未归一化权重同时乘 2：两块的相对重要程度仍是 1∶3，加权内容却从 200 变成 400，总权重从 8 变成 16；400÷16 仍是 25。省掉除法，输出会仅因权重的共同尺度改变而翻倍。这里说的是把取指数后的权重一起缩放，不是把 QK 评分乘 2。

表里的 0.5 和 1.5 就是匹配评分取指数后的值；示意故意取成好算的数，任何评分都按同样的方式变成权重。

这也解释了 CP 为什么不能只保存一个局部平均值：只看到 10，不知道它对应多少权重，就无法决定新块到来后它还应占多少。逐块读取时要保留加权内容与权重和；跨卡合并局部输出时还要交换相应的归一化统计。下面看 Ring 怎样随通信逐块更新这两个量。

想先看清整张八行注意力表的原始份数、总份数 $Z=8$ 与完整输出 $[25, 15, 12.5, 7.5]$ 怎样逐行算出，可以先播放 [Attention 的逐行贡献](attention-qkv.md#scene-inference-mechanism-0)；后文 [DCP 交互图解](#scene-parallel-mechanism-3)再把同一组八行按奇偶位置分给两张卡，核对跨卡合并仍得到完全相同的输出。

## Ring Attention 每一轮在交换和计算什么？

**Ring Attention 让本卡 Q 留在原地，把不同位置的 K/V 块沿逻辑环传给相邻卡。** 每轮计算当前收到的一块，同时尽量发送本块并接收下一块；各块的计算贡献逐步合并。逻辑环是通信顺序，物理机器不必真的连成一个圆。

```wiki-diagram
file: context-parallel-ring
```

图中 A 是位置 0、1、6、7 的 K/V，B 是位置 2、3、4、5 的 K/V；块名不改变其中 token 的原始位置。两卡的完整前向可按三步理解：

1. **先算本块。** 卡 0 的 Q 与 A 配对，卡 1 的 Q 与 B 配对；每个查询分别应用因果掩码，只累计合法位置的贡献。比如 Q₇ 在本轮只算了四个位置，还不是完整答案。
2. **交换 K/V，再算另一块。** 卡 0 收到 B，卡 1 收到 A。Q 不换卡，已有累计值也留在本卡；新增贡献并入同一个查询的累计结果。Q₀ 对 B 没有任何合法位置，这个空贡献应跳过或按零权重处理。
3. **全部合法位置覆盖后输出。** Q₇ 已读过 A 和 B，得到与完整 K/V 一次计算相同的 attention 结果；Q₀ 仍只取位置 0。输出保持在负责该查询的卡上，交给后续计算。

一般 N 卡的概念流程是本地块加 N−1 个远端块，经历 N 轮块计算；若某个块中的位置全部在查询的未来，因果掩码会将该块完全遮住，实现可以跳过这部分无效计算。头尾配对负责平衡查询负载，Ring 负责组织 K/V 的传输与分块计算，两者是可以组合的不同选择。

**累计时要同时维护归一化统计。** 后来的块会改变 softmax 的总分母，已经得到的局部输出也要随之重新加权。下一节把前面 Q₇ 的算例对应到两轮通信。Ring 不需要把完整 K/V 或整张注意力分数矩阵一次性存到每张卡，但会传输远端 K/V；只有块计算足够长、传输能够与其重叠时，通信等待才可能被大幅隐藏。它与使用 ring 拓扑实现的 All-Gather 也不等同：关键区别是边收到块边完成 attention、维护累计结果，而非仅把完整数据收齐。

## 每张卡只有一段历史，结果怎么合成一份？

沿用[为什么要除以权重总和](#为什么取回的内容还要除以权重总和)里的 Q₇ 算例：A 的局部输出为 10、权重和为 2，B 的局部输出为 30、权重和为 6。完整结果为 25。下面把同一计算放回两张卡的通信过程；多个 attention 头分别完成各自的合并。

在 Ring 的两轮中，Q₇ 先看 A 时累计 U=20、Z=2，暂时输出为 10；B 到来后累计 U=200、Z=8，完整输出变成 25。若让两张卡各自计算一个块，也可以把各自的局部输出与归一化统计送到一起，按同样数学关系合并。前者移动 K/V，后者移动局部结果，通信对象不同。

实际评分可能很大，直接计算 exp 会溢出。常用两种等价的稳定表示：

- **在线累计最大值、分母、分子。** 维护已处理评分的最大值 m、按 exp(s−m) 缩放的分母 ℓ 和分子 u。新块使最大值变成 m′ 时，旧 ℓ、u 都先乘 exp(m−m′)，再加入新块按 m′ 缩放的贡献，最终输出 u/ℓ。旧贡献因此与新贡献保持同一尺度。
- **局部输出加 LSE。** LSE 是 log-sum-exp，即 Lᵣ=log Zᵣ。先算全局 L=log(Σ exp(Lᵣ))，再用 exp(Lᵣ−L) 给局部输出 Oᵣ 加权。例子中 L₀=log2、L₁=log6，权重就是 1/4、3/4；LSE 本身不能直接相加。

合并的前提是同一个查询、同一个头、同样的评分和掩码，所有分区覆盖它应读取的全部位置且不重不漏。完全被掩码挡住的块贡献为零；并行实现可能改变浮点相加顺序，数学等价不要求浮点结果逐位相同。

## Ulysses 怎样把位置分工换成头分工？

多个 attention 头分别计算，最后把输出通道拼在一起。**Ulysses 用 [All-to-All](collective-communication.md#all-to-all) 交换“由谁负责哪些位置、哪些头”**，让每张卡在 attention 内部拥有完整序列的一部分头，算完再恢复位置分片。All-to-All 表示每卡把不同的数据块分别发给它们对应的目标卡。

为看清交换维度，回到 8 个位置连续分半的布局，并设 4 个普通多头 attention 头、每头 d 个数（示意）。卡 0 最初持有位置 0～3 的全部 4 个头，卡 1 持有位置 4～7 的全部 4 个头，各卡 Q/K/V 的形状都是 [4, 4, d]，三维依次为位置、头、头内通道。

```wiki-diagram
file: context-parallel-ulysses
```

交换时，卡 0 把本地位置的头 2、3 发给卡 1，卡 1 把本地位置的头 0、1 发给卡 0，本来就归自己负责的头留在本卡。交换后，卡 0 有全部 8 个位置的头 0、1，卡 1 有全部 8 个位置的头 2、3：每卡形状变成 [8, 2, d]，数据量没有因交换翻倍。

现在每卡能独立完成自己两个头的完整 attention，并按原始位置应用因果掩码。输出再做一次反向的 All-to-All：卡 0 收回位置 0～3 的头 2、3，卡 1 收回位置 4～7 的头 0、1，恢复 [4, 4, d] 的位置分片，继续本卡这些位置的后续计算。交换的是激活，不需要在这里移动模型权重。

基本的均分方案要求头数能被并行度整除。[GQA（分组查询注意力）](gqa.md)的多个 Q 头共享较少的 KV 头，实际实现还会受 KV 头数约束：例如标准稠密模型 `Qwen3-8B` 有 32 个 Q 头、8 个 KV 头，不做 KV 头复制时按头均分最多切到 8 路；MoE 模型 `Qwen3-30B-A3B` 有 32 个 Q 头、4 个 KV 头，不复制 KV 头时上限只有 4 路。而 [MLA](mla.md) 把全部头的历史压成 **1 条共用潜向量**，按头重排时直接撞上“单潜头无法跨卡切分”的墙壁。Ring 按 K/V 位置块轮换，Ulysses 按头重排，两者也能在不同子组组合；Megatron 的层次 CP 就提供组内 All-to-All、组间 Ring 的方式。具体约束取决于后端及 TP 分片，不能只看序列长度选卡数。

## CP、SP 和 chunked prefill 分别改变什么？

同样出现“分成几段”或“序列并行”，对应的执行含义不同（Megatron **SP** 指序列并行 Sequence Parallel，在 TP 组内把归一化与残差按 token 切分；Ulysses 在原论文中也沿用 SP 名称，实际重排整个 attention 的位置与头布局）：

| 机制 | 分工发生在哪里 | attention 如何保持完整 |
|---|---|---|
| Megatron SP | TP 组内归一化、残差等区域按 token 行分工 | 在对应 TP 投影前恢复组内行集合；可另外叠加 CP |
| CP | 同一序列的位置计算或历史存储分给不同设备 | 交换 K/V、重排头/位置，或合并带归一化统计的结果 |
| chunked prefill | 调度器把 prompt 拆到多次执行迭代 | 后续块仍读取前面块已经留下的 KV cache |

[chunked prefill](chunked-prefill.md)主要改变“这一轮处理多少输入”，不自动增加参与同一请求的卡数；CP 改变多张卡如何合作处理位置。两者可以组合：调度器先选本轮要算的 prompt 块，执行时再做 CP 分工，并处理之前轮次留下的历史。SP 与 CP 的组内/组间布局例子见 [SP 页](sequence-parallel.md#spcpulysses-是什么关系)。

## Ascend 的 PCP 与 DCP 分别走哪条计算路径？

落到 `v0.30.0` 主基线的昇腾执行侧实现，上下文并行拆成两个职责不同的开关（对应 8 卡主机与多机互联拓扑可对照[硬件 3D 互联透视](#/hardware?level=2)）：

- **PCP（Prefill Context Parallel，前缀上下文并行）**：在 TP 与流水线并行（PP）之外新增一个并行维度（单 DP 组设备数 `= PP × TP × PCP`），主要让多组卡分担长 prompt 的 prefill 查询位置；单开 `PCP > 1` 且保持 `DCP = 1` 时，MLA 仍会在组内收齐并逐卡复制常驻 KV，**并不会自动缩小单卡 KV 驻留**，需叠加 `DCP > 1` 才把历史 KV 按位置跨卡分摊。
- **DCP（Decode Context Parallel，解码上下文并行）**：复用已有并行组设备，不额外加卡，把原本逐卡重复保存的 KV 历史按位置交错分存到多张卡上，除 decode 外也作用于分块 prefill 与前缀缓存复用 prefill。

在 `v0.30.0` 中，DCP 的公共元数据与通信逻辑通过 `common_cp.py` 的混入类（mixin）复用注意力后端，GQA、MLA 与**稀疏快速注意力（SFA，通过索引器只挑最相关的 `top-k` 历史块计算）**只覆盖各自有差异的阶段。不同模型架构能开多大的 DCP，取决于手头本来有没有重复的 KV 历史：以 GQA 模型为例，`Qwen3-8B`（8 个 KV 头）在 `TP=8` 时每张卡恰好分到 1 个不同 KV 头、没有重复副本，`PCP=1` 时 `DCP` 上限为 $8 \div 8 = 1$；`Qwen3-30B-A3B`（4 个 KV 头）在 `TP=8` 时每对卡复制同一份 KV 头，`PCP=1` 时 `DCP` 可取 `2`（若 GQA 同时开启 `PCP > 1` 与 `DCP > 1`，`v0.30.0` 要求 `PCP == DCP`）。而稀疏 SFA 复制索引路径每张卡都保存相同的主潜向量，因此 `v0.30.0` 允许 `DCP` 取 `PCP` 或 `TP × PCP`（跨版本演变见文末「对照源码 · [版本差异](#版本差异)」）。

| 这一轮在做什么 | 主要交换什么 | 后续怎么计算 |
|---|---|---|
| PCP 普通、非分块 prefill | 本层 K/V 的 All-Gather | 本卡 Q 读取收齐的 K/V；临时缓冲用完释放 |
| 分块 prefill，GQA 后端 | 按头收齐 Q；交换局部输出与 LSE | 各卡读取本地历史，按全局归一化合并 |
| 分块 prefill，MLA 后端 | 上下文 K/V；稀疏路径只取所选块 | 收到 K/V 后计算，不走本表的 Q 收集与 O/LSE 合并路径 |
| decode 的局部历史路径 | 按头收齐 Q；交换局部输出与 LSE | 本地历史算部分 attention，再合并同一查询/头的结果 |

MLA 是把 K/V 压缩后缓存的 attention 形式，见 [MLA](mla.md)；GQA 是多个 Q 头共享一组 K/V 头，见 [GQA](gqa.md)。同样叫 CP，搬动 K/V 还是局部结果，取决于执行阶段和后端。下图串起 `AscendPCPManager` 双阶段切分、交错 KV 块表与三条注意力跨卡路径：

```wiki-diagram
file: context-parallel-paths
```

走局部结果路径时，Ascend 实现通过 `_process_attn_out_lse` 把局部输出 O 和归一化对数统计量 LSE 沿末维拼在一起：DCP 轴经 `all_to_all_single` 交换、PCP 轴按需 All-Gather，再由 `npu_attention_update` 按[局部结果合并公式](#每张卡只有一段历史结果怎么合成一份)完成在线重归一化。下面的交互图对应这个“查询读取分存历史、合并输出”的路径，图里的局部结果和 LSE 应一起理解。

下面另取一组**两卡交错分存的四通道示意数据**，沿用前例的首通道局部结果 10、30 和归一化量 2、6。偶数位置 0、2、4、6 的 V 首通道为 4、8、12、16，奇数位置 1、3、5、7 为 24、28、32、36；它与前面 Ring 的位置分组及位置对应数值不同。若首通道为 v，整行 V 取 `[v,40−v,v/2,20−v/2]`。同一个 Q=`[2,0,0,0]` 读取两卡的 K：偶数行取 `[ln(0.5),0,1,−1]`，奇数行取 `[ln(1.5),0,1,−1]`，因此 Q·K/√4 的指数分别为 0.5、1.5，四行累计得到 Z₀=2、Z₁=6。

图中 K 第一通道近似显示为 −0.69、0.41，计算仍使用 ln(0.5)、ln(1.5) 的精确值。本例刻意令 Q 后三项为 0，所以评分只由 K 第一通道决定；K 中的 0、1、−1 是另外三个通道的示意值，不是位置编号。卡 0、卡 1 的局部 O 分别为 `[10,30,5,15]`、`[30,10,15,5]`。四列共用分区权重 ¼、¾，逐列合并得到 `[25,15,12.5,7.5]`。图中 O 后面单独一格的 Z 是 exp(LSE)，用于看清归一化量，不是第五个输出通道；实际交换的是 O 与 LSE。

```wiki-scene
parallel-mechanism:3
```

昇腾设计文档在评估开发复杂度与计算/通信重叠收益后，选择了收集/交换与合并方案而未采用 Ring Attention。这是该实现的工程取舍，不能据此断言 Ring 对其他模型、硬件或长序列训练无效。把前面讲过的三条路线与 Ascend 在 `v0.30.0` 至 `main` 上的组合门槛放在一张对照板里看：

```wiki-diagram
file: context-parallel-fig-matrix
```

**落到 `v0.30.0` 主基线，组合部署前需要核对五类门槛与开关：**

- **执行器与图模式门槛**：`PCP > 1` 在平台层强制要求第二代模型执行器（Model Runner V2，简称 MRV2，否则抛 `ValueError`）；进入 `AscendPCPManager.validate_config` 后进一步对编解码（encoder-decoder）模型、低秩微调适配器（LoRA）、`FULL` 全图模式以及白名单之外的投机解码抛 `NotImplementedError`（`v0.30.0` 白名单限 `mtp / eagle3 / dspark`，`v0.34.0+` 扩至 `dflash` 并拒绝 DeepSeek V4.1 自适应验证，详见文末「对照源码 · [版本差异](#版本差异)」）。
- **DCP 组大小与架构门槛**：上游 `parallel.py` 对 `PCP > 1` 统一规定 `DCP ∈ {1, PCP, TP × PCP}`（例如 `TP=4, PCP=2` 时只允许 `DCP ∈ {1, 2, 8}`，设 `DCP=4` 会在启动校验直接报错）；在此基础上，稀疏 SFA 复制索引路径允许 `DCP` 取 `1`、`PCP` 或 `TP × PCP`，GQA / **MQA（多查询注意力，全部查询头共享单个 KV 头）**在 `v0.30.0` 同开 PCP+DCP 时要求 `PCP == DCP`（`v0.32.0rc` 弃用告警，`v0.34.0+` 已改为启动硬拒绝）。
- **虚拟块公式与 KPool 索引器边界**：交错缓存的虚拟块大小按 `physical_block_size × dcp_world_size` 计算，不再重复乘 PCP；稀疏分块聚合的 KPool 索引器在 `v0.30.0` 明确拒绝 PCP 与 DCP（`v0.32.0rc+` 起开放 PCP、仍拒 DCP）。
- **`additional_config` PCP 权重切分与 SFA 视图开关**：`enable_pcp_o_proj_weight_sharding`（默认 `True`）在 SFA-PCP 与 DSA-PCP（`wo_a`/`wo_b`）路径把 `o_proj` 输入轴权重沿 PCP 组再切分（不整除或不支持时打印一次告警并回退未切分，且与同模块的 `finegrained_tp_config` 互斥）；`enable_pcp_embedding_lmhead_weight_sharding`（默认 `True`）在 `PCP > 1` 时把 `embed_tokens` 与 `lm_head` 沿 `TP × PCP` 网格切分，若与 `finegrained_tp_config` 的词表/输出头切分同开会直接抛 `ValueError`；[`sfa_dcp_force_tmajor_restore`](../params/sfa-dcp-force-tmajor-restore-6d9c266d3ece.md)（默认 `False`）在 SFA+DCP 纯解码步默认保持零拷贝步长视图，设为 `true` 可强制物化 `[T, H, D]` 布局用于精度排查。
- **与 KVPP / DSA-CP / SP 的耦合规则**：`enable_kvpp` 与 `DCP > 1` 严格互斥（抛 `ValueError`，但 `DCP = 1` 时可与 PCP 共用 `TP × PCP` 复制域）；旧版 `enable_dsa_cp` 不能与 `PCP > 1` 或 MRV2 同开；同时开启序列并行（SP）与 `PCP > 1` 时，引擎会自动把 `max_num_batched_tokens` 向上对齐为 `TP × PCP` 的整数倍。

## 历史位置怎么分着存？

**输入位置由谁计算，与计算出的 K/V 最终存到哪里，是两套布局。** 前面的头尾配对分配 prefill 的查询；Ascend 的 CP 缓存则按位置交错落槽（轮换粒度默认是 `1`）。下面把交错落槽、虚拟块防重算公式、轮换粒度与复用 TP 显存边界画在一张图里：

```wiki-diagram
file: context-parallel-fig-interleave-slots
```

以 `DCP = 2`、轮换粒度 `= 1` 为例，逻辑位置 `0..7` 交错落进两张卡的本地块槽位：

| 缓存持有卡（`DCP = 2`、粒度 `= 1`） | 逻辑序列位置归属 | 本卡本地槽位 `0..3` 对应位置（不归本卡填 `−1` 跳过写入） |
| --- | --- | --- |
| 卡 0（偶数槽） | `0, 2, 4, 6` | `[0] → pos 0`, `[1] → pos 2`, `[2] → pos 4`, `[3] → pos 6` |
| 卡 1（奇数槽） | `1, 3, 5, 7` | `[0] → pos 1`, `[1] → pos 3`, `[2] → pos 5`, `[3] → pos 7` |

在 `v0.30.0` 主基线中，[块表](block-table.md)把同一个 DCP 缓存组内各卡的本地块拼成虚拟块，大小固定按 `physical_block_size × dcp_world_size` 计算（单开 `PCP > 1` 而 `DCP = 1` 时，`dcp_world_size = 1`，单卡仍保留完整常驻 KV 而不缩减），再按轮换粒度确定持有者和本地偏移；不归本卡的位置填 `−1` 跳过写入，此前取得 K/V 的计算路径要保证持有者能写入自己的部分。

**为什么不能再额外乘一次 PCP？因为 `v0.30.0` 的 `dcp_world_size` 可能已经包含 PCP 维度。** 例如稀疏复制索引路径允许 `TP = 2`、`PCP = 2`、`DCP = 4`（总卡数 $2 \times 2 = 4$，DCP 复用全部 4 张设备）。假设每个本地物理块装 `16` 个位置（示意），虚拟块就是 $16 \times 4 = 64$ 个位置；若误套旧式「本地块大小 × PCP × DCP」公式，再乘一次 `PCP = 2` 算出 `128` 就重复计数了。究竟哪些 rank 属于同一个缓存组，必须读对应版本的建组与块表代码。

轮换粒度（`cp_kv_cache_interleave_size`）必须能整除本地块大小，也可以直接设为一整块。需要整块传输 KV 的场景（如 [PD 分离](pd-disaggregation.md)和 KV 池）须设为整块大小；`v0.30.0` 稀疏复制索引路径则放宽为整除块大小即可。

## 复用 TP 的卡，为什么还要建通信组？

DCP 借的是 TP 或 PCP 已有的卡，参与的总卡数不变，但仍然要照常建一个通信组：一个并行域被拆成若干个 DCP 组，交换局部结果走的就是这个组。复用设备不等于省掉通信组；TP 里的第几张卡、DCP 里的第几张卡、物理上的第几张卡，也是三个不同的下标，读日志和配置时不能混着看。

还有一点常被想当然：**不能把一张卡上的所有缓存统一除以 DCP 的卡数。** 按位置切的只是那部分随长度增长的历史；稀疏路径的索引状态、线性注意力（如 [KDA](linear-attention.md) 那种固定大小的递推状态）以及临时缓冲，各有各的复制或分片方式，有的反而是每张卡各留一整份。若需对照异构混合模型（GLM-5.3-Flash 稀疏 MLA + KDA）的双机 `DCP = 8` 容量推演（满长 `1.619 GiB → 292.5 MiB/卡`）与 KDA / KPool / 混合协调器三道拦截门槛，请直接查阅 [GLM-5.3-Flash 分册四](glm-5-3-flash-parallel-comm.md#高阶并行耦合边界sp细粒度-tppp-段间交接与-dcp-与-kvpp)。

## 常见场景的 CP 启动配方（复制即跑）

在 `v0.30.0` 主基线上启动长上下文 MLA / SFA 模型的 PCP + DCP 最小参考配方如下（`v0.30.0` 默认使用第一代执行器，须先导出 `VLLM_USE_V2_MODEL_RUNNER=1` 切到 MRV2，`v0.32.0rc+` 起默认已切至 MRV2；同时显式使用 `FULL_DECODE_ONLY` 或 `--enforce-eager` 避开 MRV2 PCP 对 `FULL` 全图的拦截；注意上游要求 `PCP > 1` 时 `DCP ∈ {1, PCP, TP × PCP}`，因此 `TP=4, PCP=2` 应配 `DCP=8` 或 `DCP=2`，切勿填非法的 `DCP=4`；若需 PD 分离整块传输，把 `--cp-kv-cache-interleave-size` 改为等于 `block_size`）：

```bash
export VLLM_USE_V2_MODEL_RUNNER=1
vllm serve <MLA/SFA 模型路径> \
  --tensor-parallel-size 4 \
  --prefill-context-parallel-size 2 \
  --decode-context-parallel-size 8 \
  --cp-kv-cache-interleave-size 1 \
  --compilation-config '{"cudagraph_mode": "FULL_DECODE_ONLY"}'
```

参考昇腾早期官方指南历史快照中收录的长输入实测（`DeepSeek-R1-W8A8`、64 卡 Atlas A3、PD 分离、128K 输入）：将 P 端从 `(DP2/TP8/EP16)×2` 调整为 `(PCP2/TP8/DCP8/EP16)×2`（D 端不变），首字延迟 TTFT 由 **`73.2 s` 降至 `46.0 s`**，逐字时延 `82 ms → 83 ms` 基本持平（该项暂无本站 `Ascend 910B3` 真机实测，上线前须在目标机型与真实长上下文负载下闭环实跑验证）。反之，对于短提示词与小批次请求，序列补齐、跨卡交换与还原下标的固定开销往往高于计算分摊收益，应保持 `PCP = DCP = 1`。

## PCP 与 DCP 组合部署约束与报错核对

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **`PCP > 1` 执行器与功能禁开项** | 平台层强制要求第二代执行器 MRV2（否则 `ValueError`）；`pcp_manager.validate_config` 抛 `NotImplementedError` 拒编解码模型、LoRA、`FULL` 全图模式；投机白名单限 `mtp / eagle3 / dspark`（`v0.34.0+` 扩至 `dflash`） | 启动直接抛 `ValueError` 或 `NotImplementedError`；`v0.30.0` 务必先设 `VLLM_USE_V2_MODEL_RUNNER=1`，图模式选用 `eager` 或 `FULL_DECODE_ONLY` |
| **GQA / MQA 与 SFA 的 DCP 组大小约束** | `PCP > 1` 时上游统一要求 `DCP ∈ {1, PCP, TP×PCP}`；GQA 在 `PCP=1` 须 `(tp // kv_heads) >= dcp` 且整除（`Qwen3-8B TP=8` 上限 `1`、`Qwen3-30B-A3B TP=8` 上限 `2`），同开 PCP+DCP 须 `PCP == DCP`；SFA 复制索引允许 `DCP ∈ {1, PCP, TP×PCP}` | 越界或未整除（如 `TP=4, PCP=2, DCP=4`）启动抛 `ValueError` / `AssertionError`；注意 `v0.34.0+` 起 GQA/MQA 开 `DCP > 1` 已改为启动硬拒绝（见上方[版本差异](#版本差异)） |
| **PCP 权重切分与 DSA-CP / SP 耦合** | `enable_pcp_embedding_lmhead_weight_sharding` 与 `enable_pcp_o_proj_weight_sharding` 均默认 `True` 且互斥同模块 `finegrained_tp_config`（注意 `v0.30.0` 下细粒度 TP 字段显式写 `1` 亦可能触发 `> 0` 冲突判定）；`enable_dsa_cp` 互斥 `PCP > 1` 与 MRV2；`SP + PCP` 自动将 `max_num_batched_tokens` 对齐 `TP × PCP` | 同开同模块细粒度 TP 或 `enable_dsa_cp` 启动抛 `ValueError`（或不兼容）；需混用细粒度 TP 时显式关掉对应 PCP 权重切分开关（`v0.30.0` 下未启用细粒度 TP 的字段保持默认 `0`） |
| **虚拟块防重乘与轮换粒度对齐** | 虚拟块固定按 `physical_block_size × dcp_world_size` 计算，不可再乘 PCP；`cp_kv_cache_interleave_size` 须整除块大小（PD 分离 / KV 池整块传输须等于块大小） | 照抄旧公式会多算幽灵槽位；未对齐整块传输会触发断言或就地改写告警 |
| **异构混合模型与 KPool 索引器边界** | `v0.30.0` KPool 索引器拒绝 PCP 与 DCP（`v0.32.0rc+` 开放 PCP 仍禁 DCP）；开启前缀缓存的混合多组缓存协调器要求 `PCP = DCP = 1`；`main` 为 `kimi_linear`/`kimi_k31` 增分片索引器 | 启动抛 `NotImplementedError` 或 `AssertionError`；GLM-5.3-Flash 稀疏 MLA + KDA 三道门槛明细见[分册四](glm-5-3-flash-parallel-comm.md#高阶并行耦合边界sp细粒度-tppp-段间交接与-dcp-与-kvpp) |
| **与 `KVPP` 互斥及短序列反效果** | `decode_context_parallel_size > 1` 与 `enable_kvpp` 严格互斥；短序列/小批次的补齐、交换与合并固定开销高于收益 | 同开 KVPP 启动直接抛 `ValueError`；短请求场景保持 `PCP = DCP = 1` |

## 对照源码

### 源码位置

本页以 `v0.30.0`（`vllm@ced6857a` + `vllm-ascend@c09d3e20`）为主基线，四版本（`v0.30.0 / v0.32.0rc / v0.34.0 / main`）完整演进矩阵与跨版源码锚点见上方版本切片：

- **通用算法与官方设计/实测**：通用 CP 与 SP/TP 组合见 Megatron Core 说明 [S1]；Ring Attention、Ulysses 与层次组合分别见原论文与 Megatron Bridge 文档 [S2][S3][S4]；昇腾 PCP/DCP 阶段路径取舍（未采用 Ring）见设计文档 [S5]；现行 `v0.30.0` 兼容矩阵、MRV2 启动开关、PCP `o_proj`/词表权重切分与拓扑约束见用户指南 [S6]；文中 DeepSeek-R1-W8A8 64 卡 Atlas A3 128K 输入历史实测（TTFT `73.2 s → 46.0 s`、TPOT `82 ms → 83 ms`）取自昇腾早期官方指南离线归档快照 [S16]。
- **核心开关、校验、权重切分与耦合**：`--prefill-context-parallel-size`、`--decode-context-parallel-size` 与 `--cp-kv-cache-interleave-size`（默认均为 `1`，单 DP 设备数 `PP × TP × PCP`）见上游 `parallel.py` [C13] 与建组 `parallel_state.py` [C14]；MRV2 强制检查、GQA/SFA 组大小与 `KVPPConfig` 互斥调用见 `platform.py` [C7]（投机解码草稿模型的独立 DCP 上限校验另见 [Ascend 平台校验](npu-platform.md)）；`AscendPCPManager` 头尾切分、轮询与 `validate_config`（抛 `NotImplementedError` 拒编解码 / LoRA / `FULL` 全图与非白名单投机）见 `v2/pcp_manager.py` [C8]；`enable_pcp_o_proj_weight_sharding` / `enable_pcp_embedding_lmhead_weight_sharding` / `sfa_dcp_force_tmajor_restore` 默认值、`enable_dsa_cp` 互斥与 `SP + PCP` 批宽对齐见 `ascend_config.py` [C17]；词表与 `lm_head` `TP × PCP` 切分及 `finegrained_tp_config` 互斥校验见 `vocab_parallel_embedding.py` [C18]。
- **交错块表、局部 `(O, LSE)` 合并与拦截边界**：虚拟块 `physical_block_size × dcp_world_size` 与槽位交错映射见 `block_table.py` [C9]；开关判定见 `attention/utils.py` [C10]；`_process_attn_out_lse` 与 `npu_attention_update` 合并见 `common_cp.py` [C11]；KPool 索引器拦截见 `indexer_kpool.py` [C12]；混合多组前缀缓存协调器断言 `dcp_world_size == 1` 与 `pcp_world_size == 1` 见 `kv_cache_coordinator.py` [C15]。
- **教学设定、推导与待核边界**：长度 8 序列、两卡 `10/26` vs `18/18`、四卡 `3/7/11/15` vs `9/9/9/9`、以及 `Q₇` 局部输出 `10/30` 与权重 `2/6 → 25` 属教学设定与代数推导 [A][D]；`Qwen3-8B`（`TP=8` 上限 `DCP=1`）、`Qwen3-30B-A3B`（`TP=8` 上限 `DCP=2`）与 `TP=2, PCP=2, DCP=4` 虚拟块 `64` 槽由源码公式直接推出。待核：不同序列长度下 GQA/MLA 局部 `(O, LSE)` 合并与 Ring 重叠收益的同硬件实测对照尚缺现场 trace [I]。
