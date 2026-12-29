---
id: attention-cost
title: 注意力代价：容量、计算与访存
type: concept
legacyAnchors:
  三类注意力在-glm-里各有什么特殊之处: 逻辑容量实际占用与异构混合模型边界
  放到-glm-双机一个-token-走过两类层各存多少读多少: 逻辑容量实际占用与异构混合模型边界
  单卡逐层走读34-层-kda-与-11-层稀疏-mla-各存多少读多少: 逻辑容量实际占用与异构混合模型边界
  稀疏-mla一层挂三份缓存只有主潜向量被主-attention-读: 为什么要分开算代价落在哪里
  账面容量实际占用与异构混合模型边界: 逻辑容量实际占用与异构混合模型边界
  常见误解: 容量与性能核算边界核对
  生产边界与防坑速查表: 容量与性能核算边界核对
summary: >-
  历史变长时，密集注意力每步读取随长度线性增长，内容选取型稀疏注意力主读封顶但打分与缓存仍线性增长，滑动窗口与线性固定状态则把读写封在常数上界；以 Qwen3-8B 与 Qwen3-30B-A3B 核算四项开销与 Roofline 算术强度。
aliases:
  - 注意力代价
  - attention cost
  - KV 容量
  - 注意力复杂度
  - 注意力访存
  - 注意力显存账
  - indexer 扫描量
  - KDA 状态容量
chapters:
  - '04'
order: 40
sources:
  - 'https://arxiv.org/abs/1706.03762'
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'https://huggingface.co/Qwen/Qwen3-30B-A3B/raw/main/config.json'
  - 'vllm@62d4bc3c:vllm/v1/kv_cache_interface.py#L559-L655'
  - 'vllm@62d4bc3c:vllm/v1/kv_cache_interface.py#L741-L782'
  - 'vllm@62d4bc3c:vllm/v1/kv_cache_interface.py#L915-L960'
  - 'vllm@62d4bc3c:vllm/v1/kv_cache_interface.py#L1121-L1168'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L102-L118'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/mla_v1.py#L145-L167'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_v1.py#L437-L500'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/sparse_attn_indexer_kpool.py#L26-L51'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/cache_config.py#L199-L406'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_mamba_config.py#L45-L135'
  - >-
    raw:sha256-38a65b581627f888276a010e4a2ce44ee228f3afdc773f4eff0cc5c4e5465d29.md#L1-L716
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: mla
    kind: builds-on
    note: 潜向量压缩如何缩小每位置缓存字节，矩阵吸收如何在潜空间直接打分和汇合
  - to: linear-attention
    kind: builds-on
    note: 线性固定状态的递推矩阵、短卷积状态与定长页预留的来源
  - to: sparse-attention
    kind: builds-on
    note: 内容选取型索引器、固定滑窗与稀疏预算封顶的具体机制
  - to: ai-core
    kind: builds-on
    note: 注意力代价页区分逻辑读取量与实际显存流量，建立在 AI Core 分块搬运和片上复用机制之上
  - to: attention-qkv
    kind: builds-on
    note: 注意力代价分析以 Q/K/V 历史打分与加权汇合为基础，讨论历史增长时的计算、读取和缓存开销
  - to: block-table
    kind: builds-on
    note: 分页注意力与稀疏读取均依赖块表把逻辑位置映射到物理缓存块
  - to: gqa
    kind: builds-on
    note: GQA 按 KV 头数缩减逐位置缓存容量，并抬高 Decode 单步的算术强度
contradicts: []
updated: '2026-12-28'
origin: gap
rawSources:
  - >-
    raw/sha256-3546b79c11f7e8b54ab8b06d363e19587cefa17f9d19966ede7251cdfb130b10.md
  - >-
    raw/sha256-38a65b581627f888276a010e4a2ce44ee228f3afdc773f4eff0cc5c4e5465d29.md
---

## 历史越来越长，每一步注意力要读多少？

在[注意力机制（Attention）](attention-qkv.md)里，一个新位置（token）拿自己的查询向量 `query` 和全部历史位置的键 `key` 打分，再按分数把历史的值 `value` 加权汇合起来。历史每长一个位置，要保存、读取和计算的工作量会不会跟着多一份，取决于注意力的结构。

**注意力代价，是一个新位置做注意力时要保存多少历史、读多少历史、做多少运算。** 常见的三类结构——**密集注意力（Dense Attention）**、**稀疏注意力（Sparse Attention）**和用固定状态的**线性注意力（Linear Attention）**——本质差别就在这三项开销随历史长度怎样增长。

```wiki-diagram
file: attention-cost
```

图里每一格表示一个历史位置的数据。**密集注意力**的新查询使用全部可见历史：历史从 `4` 份涨到 `12` 份，读取依赖也从 `4` 份涨到 `12` 份。图中的**内容选取型稀疏注意力**先由轻量 `indexer`（负责给全部历史打分筛选的轻量索引器）给可见历史评分，再让主注意力只读取选中的几份；主读取到预算就封顶，但 `indexer` 扫描量与可重新选中的历史缓存仍随长度线性增长。**固定状态**（例如 **GDN** 门控增量网、**KDA** 按通道门控增量注意力等线性注意力）每来一个位置就原地更新一块形状固定的状态，之后不再逐个回看历史。注意本图比较的是逻辑数据规模，不代表每份数据实际恰好从设备高带宽显存 **HBM**（High Bandwidth Memory）读取一次；纯**滑动窗口（SWA，Sliding Window Attention）**等局部稀疏模式会直接淘汰滑出窗口的旧历史，不适用图中的全历史留存结论。

## 为什么要分开算，代价落在哪里？

说一种注意力「省」，先要说清省的是哪一项开销。工程上有四项互相相关却绝不能混为一谈的代价：

| 代价口径 | 怎样得到 | 说明什么 |
|---|---|---|
| **逻辑容量** | 元素个数 × 每个元素的字节数 | 状态或缓存数据本身有多大 |
| **分配容量** | 缓存组、页大小、页数、块补齐预留与跨卡复制 | 运行时在显存池里实际占了多少空间 |
| **运算量（FLOPs）** | 按实际走的数学路径逐项计数 | 投影、打分、汇合、索引或递推各做了多少浮点运算 |
| **实际访存和耗时** | 针对目标芯片、内核、并发批次和序列长度实测 | 真正的硬件瓶颈在哪、用户实际等多久 |

例如缓存里存着 `4 MiB`，并不等于某个内核恰好从 HBM 读了 `4 MiB`：算子分块（tiling）、重复加载、片上二级缓存（L2）与核内高速缓冲复用、临时工作区张量都会改变真实物理流量。本页推导前三项逻辑开销（读量口径均为逻辑数据量）；真实总线流量、首词延迟（TTFT）、逐词间隔（TPOT）与吞吐（token/s）无法单靠维度、页取整或算术强度公式推出，必须带着目标芯片、软件版本、并发批次和输入输出长度实测。

1. **密集注意力：Decode 每步线性，Prefill 整段按二次项主导增长。** 不压缩的标准多头或分组查询缓存，在长度 $n$ 下的逻辑容量为 $n \times n_{\text{kv}} \times (d_k + d_v) \times b$（$n_{\text{kv}}$ 为键/值头数，$d_k, d_v$ 为头维，$b$ 为单元素字节数）。**Decode（逐词解码）**的新查询要读全部可见历史，每步读取与打分随 $n$ 线性增长；**Prefill（预填充）**一次处理 $n$ 个查询，在因果掩码（只能看自己与更早位置）下共有 $n(n+1)/2 = \frac{1}{2}n^2 + \frac{1}{2}n$ 个查询–历史对（同时含二次项与线性项，渐近阶为 $\Theta(n^2)$，工程上常简记为 $O(n^2)$）。务必记住：**二次主导项只属于打分与汇合这一段**，线性投影、多层感知机 **MLP** 与混合专家 **MoE** 的运算量仍随 token 数线性增长，不能说整个模型都按 $n^2$ 增长。**GQA**（Grouped-Query Attention，分组查询注意力）减少 KV 头数，**MLA**（Multi-head Latent Attention，多头潜向量注意力）把每位置压成一条共享潜向量，两者改变的都是「每个位置存多少字节」，仍属于按历史线性增长。
2. **内容选取型稀疏注意力：主读取封顶，索引打分和持久缓存仍线性增长。** 每个查询只在挑中的位置上做主注意力打分、Softmax 归一化与 V 汇合（滑动窗口等其他稀疏模式见[稀疏注意力](sparse-attention.md)）。按内容动态挑选历史时，有三项开销必须分开统计：
   - **保留全部可重新选中的历史**：这一次没选中的位置，下一个查询仍可能选回，因此必须留住全部候选历史并额外保存索引 key 与定长尾状态；主注意力读得少，不等于持久显存缩小（只有纯滑动窗口等淘汰滑出窗口旧历史的模式才会缩减持久显存）。
   - **挑选本身要扫全部历史**：`indexer` 必须给所有可见历史（或压缩池）打分，这部分扫描量与算力仍随 $n$ 线性增长；当上下文极长时，`indexer` 扫过的字节甚至会反超封顶后的主注意力。
   - **结果只由选中位置决定**：Softmax 分母只含选中项，输出与密集注意力不同，要求模型训练时即采用相同选择机制。
3. **固定状态（线性注意力）：每步常数，整段线性。** 线性注意力把历史 K/V 压缩进每头固定形状的 $d_k \times d_v$ 矩阵状态（常配合短卷积状态保存最近几步局部上下文）。新位置信息以外积增量形式**加**进原矩阵而不是在末尾**追加**新行，状态大小只取决于头数与头宽，与历史长度 $n$ 无关。Prefill 走分块并行（总算力 $O(n)$），Decode 走逐位递推（单步读写 $O(1)$），具体五步更新见[线性注意力](linear-attention.md)。代价在于状态会被原地衰减与覆盖：旧信息无法按精确位置回看，且在未启用块边界状态快照（如对齐块前缀缓存检查点 `mamba_cache_mode="align"`）时，一旦请求被调度器抢占收回缓存块，就只能从头重算整段提示词。

## 五类注意力横向对比与 Qwen3 标准算例

把主流五类注意力机制放进同一张显存、算力与 **TP**（Tensor Parallelism，张量并行）切分对照表横向对比：

| 注意力路线与专章 | 每层逻辑缓存（长度 $n$） | Decode 单步逻辑访存 | Prefill 打分/汇合算力 | TP 切分对单卡缓存的影响 |
| --- | --- | --- | --- | --- |
| [MHA（标准多头）](attention-qkv.md) | $n \cdot n_q (d_k + d_v) \cdot b$ | $O(n)$ 随长度线性增长 | $O(n^2)$ 平方增长 | 随 `TP` 均分（$n_q / \text{TP}$） |
| [GQA（分组查询）](gqa.md) | $n \cdot n_{\text{kv}} (d_k + d_v) \cdot b$ | $O(n)$，按 $n_{\text{kv}}/n_q$ 比例缩小 | $O(n^2)$（每 Q 头仍与可见历史打分） | $n_{\text{kv}} \ge \text{TP}$ 时均分；超过后每卡保底 `1` 头并跨卡复制 |
| [MLA（多头潜向量）](mla.md) | $n \cdot (d_c + d_r) \cdot b$（每位置压缩成潜向量） | $O(n)$，矩阵吸收后直接读潜向量 | $O(n^2)$（潜空间打分汇合） | 共享潜向量不随 `TP` 缩小，每卡存完整副本（除非开 **DCP** 解码上下文并行） |
| [内容选取稀疏 MLA](sparse-attention.md) | $n \cdot \bigl((d_c + d_r) b_{\text{main}} + \frac{d_{\text{idx}}}{p} b_{\text{idx}}\bigr) + \text{定长尾状态}$（$d_r$ 为 RoPE 维，$p$ 为索引池化步长，主潜向量与索引键可取不同位宽） | 主注意力封顶 $O(K_{\text{top}})$；`indexer` 仍 $O(n)$ | 主注意力 $O(n \cdot K_{\text{top}})$；`indexer` 仍 $O(n^2/p)$ | 潜向量与索引器逐卡复制，仅头展开投影随 `TP` 切分 |
| [线性固定状态（GDN / KDA）](linear-attention.md) | 固定 $n_h \cdot d_k d_v \cdot b_s + \text{短卷积状态}$ | $O(1)$ 与历史长度 $n$ 无关 | $O(n)$（Prefill 分块并行，Decode 逐位递推） | 状态随头按 `TP` 均分，跨卡不交换状态 |

下图左侧对比五类注意力的 Decode 单步逻辑读取增长阶，右侧则以 `v0.34.0` 主基线标尺 **`Qwen3-8B`** 与 **`Qwen3-30B-A3B`**（**BF16**，16 位脑浮点，每元素 `2 B`）对比同等 `36` 层规模的 `32` 头 **MHA**（`10.7K` 即冲破 `6 GiB`、`32K` 达 `18 GiB`）、同 `36` 层 `576` 维潜向量 **MLA**（`32K` 仅约 `1.27 GiB`）与线性固定状态的单请求容量增长：

```wiki-diagram
file: attention-cost-fig-family-scaling
```

以 `Qwen3-8B`（`36` 层、`32` 个 Q 头、`8` 个 KV 头、头宽 `128`，GQA `4:1`）和 `Qwen3-30B-A3B`（`48` 层、`32` 个 Q 头、`4` 个 KV 头、头宽 `128`，GQA `8:1`）在单条请求 `BF16` 下的核心核算为例（单卡 / 整模口径，完整逐层字节推导见 [KV cache](kv-cache.md#多个-kv-头与-qwen3-标准模型实算)）：

$$\text{AI}_{\text{decode, GQA}} = \frac{2 \times (n_q / n_{\text{kv}}) \text{ FLOP}}{b_{\text{dtype}}\text{ B}} \quad\Longrightarrow\quad \text{Qwen3-8B: } \frac{2 \times 4}{2} = 4.0\text{ FLOP/B}, \qquad \text{Qwen3-30B-A3B: } \frac{2 \times 8}{2} = 8.0\text{ FLOP/B}$$

| 指标（单条请求 `BF16`，整模口径，不含投影与 MLP/MoE） | `Qwen3-8B`（`36` 层，GQA `4:1`） | `Qwen3-30B-A3B`（`48` 层，GQA `8:1`） |
| --- | --- | --- |
| 每 token 全模型逻辑 KV 容量 | **`144 KiB/tok`**（`4 KiB/层`） | **`96 KiB/tok`**（`2 KiB/层`；`TP=4` 每卡 `24 KiB/tok`） |
| `n = 4,096` 单步 Decode 逻辑读取量 | **`576 MiB`** | **`384 MiB`**（`TP=4` 每卡 `96 MiB`） |
| `n = 32,768` 单步 Decode 逻辑读取量 | **`4.50 GiB`** | **`3.00 GiB`**（`TP=4` 每卡 `0.75 GiB`） |
| `n = 32,768` 单步 Decode 打分+汇合算力（$L \cdot 4 n_q n d_h$） | **`19.33 GFLOP`** | **`25.77 GFLOP`** |
| Decode 注意力算术强度（Batch=1，与长度 $n$ 无关） | **`4.0 FLOP/B`**（深度内存带宽受限） | **`8.0 FLOP/B`**（每份 KV 被 8 个 Q 头复用，翻倍） |

这个公式直接解释了为什么大模型长文本 Decode 阶段几乎必然卡在显存带宽（详见 [Roofline 屋顶线模型](roofline-and-metrics.md)）：对 GQA 而言，长度 $n$ 在分子（运算量）与分母（读取字节）里同时约掉——无论上下文是 `4K` 还是 `32K`，`Qwen3-8B` 每从 HBM 搬来 `2 B` 缓存元素只做 `4` 次乘加（`8 FLOP`），算术强度被锁死在 **`4.0 FLOP/B`**，远低于昇腾芯片上百 `FLOP/B` 的算力屋顶脊点。还要注意两处极易算错的并行与批处理边界：

- **独立拼批抬不高 Decode 注意力的算术强度**：线性投影中拼批 $B$ 条请求共享同一份权重，所以算术强度随 $B$ 线性抬升；但 $B$ 条互不共享前缀的请求各自读自己的私有 KV 历史，总运算量与总读取字节同乘 $B$ 而约掉，每条请求的 Decode 注意力强度仍锁在 `4.0 / 8.0 FLOP/B`（提高 $B$ 靠的是把线性和注意力的固定启动开销与权重读取摊薄，而非提高注意力算术强度）。
- **`TP > n_kv` 跨卡复制会把单卡注意力算术强度腰斩**：`Qwen3-30B-A3B` 只有 `4` 个 KV 头。在 `TP=4` 下，每卡持 `1` 个 KV 头配 `8` 个 Q 头，单卡 Decode 强度保持 **`8.0 FLOP/B`**；一旦扩到 `TP=8`，KV 头被迫复制到每卡仍保底 `1` 个 KV 头，而 Q 头却从每卡 `8` 个减半为 `4` 个，每份 KV 在本卡只服务 `4` 个 Q 头——不仅单卡 KV 容量不再减半（仍 `24 KiB/tok`），**单卡 Decode 注意力算术强度也从 `8.0 FLOP/B` 腰斩至 `4.0 FLOP/B`**。把 `BF16` 压成 `INT8 / FP8`（`1 B` 主体）、控制 `TP <= n_kv` 避免复制或换用更高 HBM 带宽硬件，才是抬高长上下文 Decode 效率的直接抓手。

## 逻辑容量、实际占用与异构混合模型边界

逻辑容量算清楚后，落到 vLLM 显存池时还会出现四类「逻辑容量与实占差额」，绝不能直接拿逻辑字节除以卡数当实际剩余显存：

1. **分页向上取整与空槽浪费**：对标准单组分页缓存，每块装 $B$ 个位置（昇腾默认块长 `128`），长度为 $n$ 的序列占用 $\lceil n / B \rceil$ 块，末块未填满的槽位空置。一条请求如何借块与归还，见 [KV 块分配](vllm-kv-block-allocation.md)。
2. **混合模型缓存组对齐与补齐填充**：当一座模型同时包含密集/稀疏注意力层与固定状态线性层时，统一物理页管理器需要按较大页尺寸向上对齐（如 `MambaSpec` 的 `page_size_padded` 与 `patch_mamba_config` 对齐补丁），并可能为投机解码草稿步额外预留多页状态，使运行时**分配页容量**显著高于**原始状态净载荷**。以 `glm5next` 为例，草稿层另列在 `draft_groups`。核算一个物理块时，要把每个草稿组的页字节乘该组层数再求和。只数主模型的注意力和线性状态会漏掉这部分。
3. **跨卡切分不能统一除以卡数**：如前表所示，标准 MHA、GQA（当 $n_{\text{kv}} \ge \text{TP}$）与线性固定状态随头按 `TP` 均分；而 **MLA** 的共享潜向量以及未切分的索引器缓存，在默认 `TP` 组内每张卡都保存完整副本（除非启用 **DCP** 解码上下文并行），估算每卡占用前必须逐类核对是「切分」还是「复制」。
4. **常驻工作区、临时分数张量与多层复用**：
   - **索引清单占位与常驻工作区**：内容选取型稀疏注意力在历史不足预算或存在未评分尾位时，会在位置清单里填 `-1` 占位，估算有效工作量须区分有效索引与占位；同时清单缓冲区作为常驻工作区单独占显存，不能漏记。
   - **索引器临时分数分块**：索引器打分的临时 **FP32**（32 位单精度浮点）分数矩阵若不分块，体积为 `num_tokens × max_pool_seq_len × 4 B`；实现按查询行分块申请以压低瞬时峰值，但并未省掉全部分数计算，也不能仅凭单个临时张量反推整次前向峰值。
   - **多层复用同一份 KV 历史**：若模型允许部分层共享来源层的 KV 缓存，不能直接拿单层容量乘总层数；[DeepSeek 模型案例](deepseek-v4-1-flash.md#一块历史到底存多少而不是40-层乘一遍)演示了先溯源实际缓存层再算分页载荷的做法。
   - **前缀共享与系统预留**：开启前缀缓存（Prefix Caching）会让多条请求共享公共历史块，而开启投机解码、图捕获（ACLGraph）或主机卸载则会增加额外缓冲，最终必须以启动日志中的[显存分析](kv-cache-memory-profiling.md)实测值为准。

> **异构混合架构全案对照（GLM-5.3-Flash）**：想看真实双机 16 卡混合模型（`34` 层 KDA 线性状态 + `11+1` 层零维 NoPE 稀疏 MLA）在 `133,120` 满长下的完整三项开销——包括主注意力封顶 `22.0 MiB` 与 `indexer` 线性反超至 `89.4 MiB`（同长度密集对照 `1.40 GiB`）、KDA 三口径 `18.2 / 85.0 / 95.6 MiB` 与 `6,827` token 短长容量交点，以及 `640` 块长补齐与 `132.1 MiB` 位置清单工作区——请直接查阅 [GLM-5.3-Flash 稀疏 MLA 与 KDA 分册](glm-5-3-flash-attention-and-dsa.md#133k-满长访存账与注意力后端三条目注册)。

## 容量与性能核算边界核对

| 场景 / 常见坑点 | 真实根因与边界条件（`v0.34.0` 主基线） | 核验与处置建议 |
|---|---|---|
| **长文本 Decode 算力利用率极低、加卡也提速慢** | `Qwen3-8B`（GQA 4:1, BF16）单序列 Decode 注意力算术强度锁死在 `4.0 FLOP/B`，且独立请求拼批无法复用彼此 KV | 优先启用 KV 量化（如 **C8**，压低读取字节）、避免无谓扩大 `TP` 复制，或换用更高显存带宽芯片（如 `950DT`）；提高并发主要摊薄权重读与固定开销 |
| **`Qwen3-30B-A3B` 开 `TP=8` 后单卡 KV 容量没再减半且注意力更吃带宽** | 该模型仅 `4` 个 KV 头，`TP=8 > n_kv=4` 触发跨卡复制，每卡仍存 `1` 个 KV 头（`24 KiB/tok`），但本地 Q 头从 `8` 减半至 `4`，单卡 Decode 注意力强度从 **`8.0` 腰斩至 `4.0 FLOP/B`** | 结合 `FullAttentionSpec` 与模型 `num_key_value_heads` 选型 `TP`（常规优先 `TP=4` 或配合 `DP`） |
| **混合线性+注意力模型分配显存远大于手算净状态** | 统一分页管理需经 `page_size_padded` 对齐到注意力大页，且投机解码每多 `1` 个草稿步多留 `1` 份状态页 | 分别核算「净状态」「补齐页」「块号独占」三项口径，并用启动期 `kv-cache-memory-profiling` 日志核实 |
| **稀疏注意力长文本提速不如预期** | 历史短于预算（如 `< 2048`）时退化为全读；历史极长时 `indexer` 线性扫描反而吃掉大头带宽 | 先核对实际序列长度是否超过 `K_top`，再借助 profiler 拆分 `indexer` 与主稀疏内核各自耗时 |
| **混合/MLA 模型多卡启动报页对齐或块长错** | 稀疏内核要求逻辑块能被内核块（如 `128`）整除，混合模型对齐失败会触发 `patch_mamba_config` 报错 | 留由平台自动计算块长，避免手传与内核块不整除的 `--block-size` |

## 对照源码

### 怎么开

注意力代价不由单一开关控制，而是由模型结构配置（`config.json` 中的 `num_hidden_layers`、`num_attention_heads`、`num_key_value_heads`、`head_dim`、MLA/SFA/线性状态字段）[S2][S3]与部署参数（`--max-model-len`、`--tensor-parallel-size`、`--kv-cache-dtype`、`--max-num-seqs`、`--speculative-config`）共同决定。

### 源码位置

- **标准定义与 `Qwen3` 模型规格**：密集因果注意力定义见原始 Transformer 论文[S1]；`Qwen3-8B`（`36` 层、`32` Q 头、`8` KV 头、`128` 维）与 `Qwen3-30B-A3B`（`48` 层、`32` Q 头、`4` KV 头、`128` 维）结构参数分别见官方配置[S2][S3]。
- **上游缓存规格抽象（`vllm@62d4bc3c`）**：`AttentionSpec.page_size_bytes` 与 `FullAttentionSpec` 见 `kv_cache_interface.py`[C4]；`MLAAttentionSpec`（单潜向量无独立 V、`head_size_v=0` 与对齐填充）见同文件[C5]；`SlidingWindowSpec` 见同文件[C6]；`MambaSpec`（`state_content_size_bytes` 与 `page_size_padded`、投机状态块预留）见同文件[C7]。
- **昇腾后端形状与混合模型对齐（`vllm-ascend@4fdaeb39`）**：标准 GQA/MHA、MLA 与稀疏 SFA 的 `get_kv_cache_shape` 分别见 `attention_v1.py`[C8]、`mla_v1.py`[C9] 与 `sfa_v1.py`[C10]；内容选取型索引器因果补尾与 `-1` 占位宽度见 `sparse_attn_indexer_kpool.py`[C11]；混合物理页与 `draft_groups` 分组与 Mamba/注意力块对齐补丁分别见 `cache_config.py`[C12] 与 `patch_mamba_config.py`[C13]；离线核验快照见[S14]。
- **口径说明**：文中 `Qwen3-8B`（`144 KiB/tok`、`4.50 GiB @ 32K`、`19.33 GFLOP`、`4.0 FLOP/B`）与 `Qwen3-30B-A3B`（`96 KiB/tok`、`3.00 GiB @ 32K`、`25.77 GFLOP`、`8.0 FLOP/B`）由模型规格与算式静态推算[D]；真实物理 HBM 流量、L2 复用与端到端延迟须结合目标硬件实测[I]。
