---
id: gqa
legacyAnchors:
  变体边界glm-双机的稀疏-mla-与-kda-为什么不是-gqa: 昇腾-fia-原生直读与并行配置边界
  异构压缩路线对照稀疏-mla-与线性-kda-为什么不是-gqa: 昇腾-fia-原生直读与并行配置边界
  昇腾算子执行与变体边界fiamooncake-c8-与-mla--kda: 昇腾-fia-原生直读与并行配置边界
  昇腾算子执行与生产边界fiamooncakec8-与上下文并行: 昇腾-fia-原生直读与并行配置边界
  怎么开: 昇腾-fia-原生直读与并行配置边界
  拓扑选型与启动核验配方: 昇腾-fia-原生直读与并行配置边界
  生产边界与防坑速查表: 昇腾-fia-原生直读与并行配置边界
  常见误解: 张量并行时kv-头不够分就要复制
title: GQA：几个查询头共读一组 K、V，省下什么、付出什么
type: concept
summary: >-
  GQA 把查询头等分成若干组共读同一组 K、V，使 K/V 投影与 KV cache 按头数比同比例缩小，而逐头打分、汇合与输出投影不变；本页结合 Qwen3-8B（4:1）与 Qwen3-30B-A3B（8:1 及 TP=8 复制拐点）算清开销，并拆解昇腾 FIA 直读与 Mooncake+C8 边界。
aliases:
  - GQA
  - Grouped-Query Attention
  - 分组查询注意力
  - 分组查询
  - MQA
  - Multi-Query Attention
  - 多查询注意力
  - MHA
  - Multi-Head Attention
  - 多头注意力
  - num_key_value_heads
  - num_kv_heads
  - num_queries_per_kv
  - num_kv_head_replicas
  - KV 头数
  - 注意力头
  - head
  - 多头
  - Q 头
  - KV 头
chapters:
  - '01'
order: 70
sources:
  - 'https://arxiv.org/html/2305.13245v3'
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'https://huggingface.co/Qwen/Qwen3-30B-A3B/raw/main/config.json'
  - 'vllm@ced6857a:vllm/model_executor/models/qwen3.py#L85-L125'
  - 'vllm@ced6857a:vllm/model_executor/models/qwen3_moe.py#L258-L305'
  - 'vllm@ced6857a:vllm/model_executor/models/llama.py#L139-L170'
  - 'vllm@ced6857a:vllm/model_executor/layers/linear.py#L1040-L1065'
  - 'vllm@ced6857a:vllm/model_executor/layers/linear.py#L1295-L1308'
  - 'vllm@ced6857a:vllm/distributed/utils.py#L52-L63'
  - 'vllm@ced6857a:vllm/model_executor/layers/attention/attention.py#L315-L338'
  - 'vllm@ced6857a:vllm/model_executor/layers/attention/attention.py#L525-L580'
  - 'vllm@ced6857a:vllm/v1/kv_cache_interface.py#L478-L535'
  - 'vllm@ced6857a:vllm/model_executor/layers/attention/mm_encoder_attention.py#L548-L558'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L550-L575'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L970-L1018'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1019-L1043'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_layerwise_connector.py#L420-L490'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1688-L1827'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/context_parallel.md#L50-L60'
  - 'raw:sha256-96369723e69c470d91ca318d4e4d5324d91cb9d72c37ce9b045a7596a6aad1bf.md#L1-L490'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L1030'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: attention-qkv
    kind: builds-on
    note: 多头各自打分与汇合在那里讲；本页展开查询头怎样分组共读 K、V 并省下投影与缓存
  - to: rope
    kind: builds-on
    note: Q、K 按头完成 QK-Norm 与 RoPE 旋转后，GQA 让同组多个 Q 头共读同一组已旋转的 K 与原样 V
  - to: mla
    kind: alternative-to
    note: MLA 缓存压缩潜向量 c_KV 与解耦 k_pe，解码靠矩阵吸收免逐头解压，而不是减少 K、V 的组数
  - to: linear-attention
    kind: alternative-to
    note: 线性注意力不存逐位置的 K、V，而把历史累积进固定大小的递推状态
  - to: sparse-attention
    kind: alternative-to
    note: 稀疏注意力通过索引器只挑少量关键历史位置来读，而不是靠多查询头共读来减少 KV 份数
contradicts: []
updated: '2026-12-12'
origin: gap
rawSources:
  - >-
    raw/sha256-88aad6e2c87b2b55e02c8d48d87f34f1dc39543c6eef52e0db3e6532d6466ee5.md
  - >-
    raw/sha256-96369723e69c470d91ca318d4e4d5324d91cb9d72c37ce9b045a7596a6aad1bf.md
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

前两站已经走完了单层 [Attention](attention-qkv.md) 的投影、逐头 QK-Norm 与 [RoPE](rope.md) 位置旋转。传统多头注意力 MHA（Multi-Head Attention）把 `Q`、`K`、`V` 各切成 $n_q$ 个头（见[多头](attention-qkv.md#多头同一个位置同时按几套方式去读)）；为了在 Decode 阶段免去历史重算，每一层都要把每个已算位置的全部 `K`、`V` 头存进 [KV cache](kv-cache.md) 并在每步从高带宽显存（HBM）通读一遍。当模型层数深、查询头多、上下文拉到几万词时，缓存容量与每步读取带宽同时撞墙——能不能不减少查询头，只把要存要读的 `K`、`V` 份数降下来？

## 几个查询头能不能共读一组 K、V？

看下面这张从下往上读的结构对照图：底部是一组组 `K`、`V`，箭头指向读取它的查询头，顶部每个查询头各自产出一份输出。三栏的查询头数都是 `4`，唯一变化的是 `K`、`V` 的组数：

```wiki-diagram
file: gqa
```

MHA、**GQA（Grouped-Query Attention，分组查询注意力）** 与 MQA（Multi-Query Attention，多查询注意力）并不是三种截然不同的算法，而是同一个分组参数 `num_key_value_heads`（记为 $n_{\text{kv}}$）在不同刻度上的称呼：

| 注意力结构 | `K, V` 组数 $n_{\text{kv}}$ | 每组共读的查询头数 $g = n_q / n_{\text{kv}}$ | 产出的查询头输出份数 |
| --- | --- | --- | --- |
| **MHA**（多头注意力） | $n_{\text{kv}} = n_q$（一对一独占） | $1$ 个 | $n_q$ 份 |
| **GQA**（分组查询注意力） | $1 < n_{\text{kv}} < n_q$（按组共读） | $n_q \div n_{\text{kv}}$ 个 | $n_q$ 份 |
| **MQA**（多查询注意力） | $n_{\text{kv}} = 1$（全员共读一组） | 全部 $n_q$ 个 | $n_q$ 份 |

Ainslie 等人（2023）把分成 $G$ 组的做法记作 `GQA-G`（$G = 1$ 即 MQA，$G = n_q$ 即 MHA）。因为查询头必须等分进各组，**`num_attention_heads` 必须是 `num_key_value_heads` 的整数倍**（违例在 `Attention.__init__` 直接触发 `AssertionError`）。同时注意：**GQA 没有合并查询头**（$n_q$ 个头仍各拿自己的 $Q_h$ 打分并产出 $n_q$ 份输出），且**这种共享只发生在单条请求内部同一层、同一位置的多头之间**，绝不会把不同请求的历史混在一起（跨请求复用相同前缀块属于 [Prefix Caching](prefix-caching.md#哪些块能被共享)）。

## 为什么要省 K、V，代价在哪？

减少 $n_{\text{kv}}$ 直接缓解两道推理瓶颈：**显存容量墙**与 **Decode 显存带宽墙**。拿 `32` 层、`32` 个 Q 头、`head_dim = 128`、BF16（`2 B`）的常见尺寸计算，单条 `4,096` token 请求在 MHA 下占 `2 GiB` 缓存；换成 `8` 个 KV 头（`4:1` GQA）立刻降到 `512 MiB`（编码器自注意力因全序列并行、带宽并非主瓶颈，原论文未在 encoder 层改用 GQA）。

为什么不直接一步到位用只留 `1` 组的 MQA？原论文发现把所有查询头硬压到 `1` 组 `K, V` 会引起生成质量下滑甚至训练不稳定；改用 `8` 组（`GQA-8`，如 T5-XXL 实验）则能在生成质量紧贴 MHA 的同时获得接近 MQA 的解码速度。

用 GQA 缩减 `K, V` 对应三项工程约束与代价：

1. **表达子空间折中**：组数越少，同一段上下文能被投影成的独立键值视角越少，本质是用少量键值多样性换取容量与带宽。
2. **分组比由训练权重形状固化，推理期不可硬改 `config.json`**：`num_key_value_heads` 直接决定 $W_K, W_V$ 权重列宽，手改配置会导致权重加载报错或输出错乱[^uptraining]。
3. **只省 $W_K, W_V$ 投影与缓存，不省逐头打分、汇合与输出投影**：固定隐藏宽 $H$、查询头数 $n_q$ 与头宽 $d_k, d_v$，一层注意力四步的开销变化如下：

[^uptraining]: **MHA 检查点转 GQA（Uptraining）**：原论文将已有 MHA 权重转成 GQA 时，先对同组各头的 $W_K, W_V$ 列取均值池化（mean pooling）合为一个 KV 头，再补充约原预训练 `5%` 计算量的继续训练恢复精度。

| 计算与存储环节 | 代数规模（单位置读 $S$ 个可见历史，忽略偏置） | 仅将 KV 头从 $n_q$ 减至 $n_{\text{kv}}$ 时是否缩减？ |
| --- | --- | --- |
| **$Q$ 投影与输出投影 $W_O$** | 参数量 $H \cdot n_q d_k + n_q d_v \cdot H$ | **完全不省**（进出均按全部 $n_q$ 个查询头算） |
| **$K, V$ 线性投影 $W_K, W_V$** | 参数量与单 token 乘加数均为 $H \cdot n_{\text{kv}} (d_k + d_v)$ | **按 $n_{\text{kv}} / n_q$ 同比例缩小** |
| **逐位置打分 $QK^\top$ 与汇合 $PV$** | 乘加数约 $n_q \cdot S \cdot d_k + n_q \cdot S \cdot d_v$ | **完全不省**（每个 Q 头照样对 $S$ 个位置打分汇合） |
| **KV cache 容量与逻辑读取量** | 每位置每层 $n_{\text{kv}} (d_k + d_v) \times \text{bytes}$ | **按 $n_{\text{kv}} / n_q$ 同比例缩小** |

因此，“GQA 只省显存、不省任何计算”并不准确（$W_K, W_V$ 投影乘加确实省了）；反过来，也不能因缓存缩了 `4` 倍就断言端到端吞吐必快 `4` 倍。

## 同组的查询头怎样共读一组 K、V？算一遍

下图左侧演示同组两个查询头如何共读第 `0` 组 `K/V` 算出不同注意力分布，右侧对比 `4:1` GQA 的四项开销切分：

```wiki-diagram
file: gqa-fig-shared-kv-cost-split
```

把第 $h$ 个查询头映射到所属 KV 组号 $g(h) = \lfloor h / (n_q / n_{\text{kv}}) \rfloor$，单头输出为：

$$o_h = \text{softmax}\!\left(\frac{Q_h K_{g(h)}^\top}{\sqrt{d_k}}\right) V_{g(h)}$$

沿用 [Attention 页多头算例](attention-qkv.md#多头同一个位置同时按几套方式去读)第 `0` 头的 `3` 位置、`2` 维数值（`4` 个查询头分 `2` 组，$Q_0, Q_1$ 共读 $K_0 = [[2,1], [0,1], [1,0]]$ 与 $V_0 = [[1,0], [0,1], [1,1]]$）。在位置 `2` 上，设 $Q_0 = [1, 2]$、$Q_1 = [0, 1]$，各自点积、除以 $\sqrt{2}$（见[为什么要除以 √d](attention-qkv.md#为什么要除以-d)）并做 Softmax：

| 演算步骤（位置 2，共读第 0 组 $K_0, V_0$） | 查询头 $Q_0 = [1, 2]$ | 查询头 $Q_1 = [0, 1]$ |
| --- | --- | --- |
| ① 与 `[k₀, k₁, k₂]` 逐位置点积 | $[1{\times}2+2{\times}1,\; 1{\times}0+2{\times}1,\; 1{\times}1+2{\times}0] = [4, 2, 1]$ | $[0{\times}2+1{\times}1,\; 0{\times}0+1{\times}1,\; 0{\times}1+1{\times}0] = [1, 1, 0]$ |
| ② 除以 $\sqrt{2}$ 并做 Softmax 得权重 | $\text{softmax}([2.83, 1.41, 0.71]) \approx [0.73, 0.18, 0.09]$ | $\text{softmax}([0.71, 0.71, 0]) \approx [0.40, 0.40, 0.20]$ |
| ③ 按各自权重汇合同一组 `[v₀, v₁, v₂]` | $0.73[1,0] + 0.18[0,1] + 0.09[1,1] = \mathbf{[0.82, 0.27]}$ | $0.40[1,0] + 0.40[0,1] + 0.20[1,1] = \mathbf{[0.60, 0.60]}$ |

面对同一张 `3` 行 `K/V` 表，$Q_0$ 把 `0.73` 投给位置 `0`，$Q_1$ 在位置 `0, 1` 平分，产出两份截然不同的输出（而在 MHA 下 $Q_1$ 读专属 $V_1$ 输出为 `[1.20, 0.80]`，直观体现了减少独立 $V$ 子空间的影响）。若设 $H = 8$，三种结构在位置 `2` 上的逐头打分 $QK^\top$（$4 \times 3 \times 2 = 24$ 次乘法）与加权汇合 $PV$（$4 \times 3 \times 2 = 24$ 次乘法）**各恒为 `24` 次、合计 `48` 次**，唯独 $K, V$ 投影参数与单位置乘法按 `128 → 64 → 32` 线性减半。

## 缓存容量按 KV 头数计算

标准注意力的单 token 单层缓存字节数只取决于 $n_{\text{kv}}$、头宽与精度，**查询头数 $n_q$ 不出现在公式里**：

$$\text{KV}_{\text{token,layer}} = n_{\text{kv}} \times (d_k + d_v) \times \text{bytes}, \qquad \frac{\text{KV}_{\text{GQA}}}{\text{KV}_{\text{MHA}}} = \frac{n_{\text{kv}}}{n_q}$$

```wiki-diagram
file: gqa-specimen
```

按 `BF16`（`2 B`）把 `3` 位置小算例、`32` 层参考基准，以及 `v0.30.0` 主基线的 **`Qwen3-8B`**（`4:1` GQA）与 **`Qwen3-30B-A3B`**（`8:1` GQA）并列对照：

| 算例与模型标尺 | 头配置（$n_q : n_{\text{kv}}$，单头 $d_h$） | 单层投影形状 $W_Q$ vs $W_K, W_V$ | 单 token 单层 KV | 单 token 全层 KV（及 `4,096` token 请求总计） |
| --- | --- | --- | --- | --- |
| **3 位置小例子**（示意） | `4Q : 4KV / 2KV / 1KV`，$d_h = 2$ | `[8,8]` vs `[8,8]` / `[8,4]` / `[8,2]` | `16` / `8` / `4` 个数 | 3 位置合计 `48` → **`24`（1/2）** → **`12`（1/4）** 个数 |
| **32 层对照基准**（示意） | `32Q : 32KV / 8KV / 1KV`，$d_h = 128$ | `[4096,4096]` vs `[4096,4096/1024/128]` | `16,384` / `4,096` / `512 B` | 全层 `512` / `128` / `16 KiB`；4K 请求：`2 GiB` → **`512 MiB`** → `64 MiB` |
| **`Qwen3-8B`**（36 层稠密，$H=4096$） | **`32Q : 8KV`（`4:1` GQA）**，$d_h = 128$ | `[4096, 4096]` vs **`[4096, 1024]`** | `4,096 B`（`4 KiB`） | 36 层 **`144.0 KiB/tok`**（比同宽 MHA 省 `4×`）；4K 请求 `576 MiB` |
| **`Qwen3-30B-A3B`**（48 层 MoE，$H=2048$） | **`32Q : 4KV`（`8:1` GQA）**，显式 $d_h = 128$ | `[2048, 4096]` vs **`[2048, 512]`** | `2,048 B`（`2 KiB`） | 48 层 **`96.0 KiB/tok`**（比同宽 MHA 省 `8×`）；4K 请求 `384 MiB` |

留意 `Qwen3-30B-A3B` 的显式头宽（详见 [config.json 解剖](hf-model-anatomy.md#核心尺寸与-gqahead_dim-不一定等于-hidden_size--num_attention_heads)）：其 `hidden_size = 2048`，但显式指定 `"head_dim": 128`，故 $W_Q$ 列宽仍为 $32 \times 128 = 4096$，而 $W_K, W_V$ 按 `8:1` 缩至 `512`，令 `48` 层每个位置的逻辑 KV 量反而比 `36` 层 `Qwen3-8B` 省三分之一（交互演示见[模型探索 3D 第 4 步](#/model?view=play&step=4)）。在 [PagedAttention](paged-attention.md) 下，单层单块字节数为 $2 \times \text{block\_size} \times n_{\text{kv,local}} \times d_h \times \text{bytes}$（`8` 头、`d_h = 128`、BF16 下，`block_size = 16` 为 `64 KiB`/层/块，昇腾默认 `block_size = 128` 为 `512 KiB`/层/块；物理池取决于启动预算，另须考虑尾块利用率和捕获图所需余量，见 [KV 显存划定](kv-cache-memory-profiling.md)）。

## 张量并行时，KV 头不够分就要复制

[张量并行（TP）](tensor-parallel.md#先过-attention各算自己的头再合回-hidden)把查询头平分到多张卡，因此查询头数必须能被 TP 整除。常规行并行输出投影还要通过 All-Reduce 汇总各卡的局部结果。在合并投影层 `QKVParallelLinear` 中，$n_{\text{kv}}$ 与 `TP` 中较大的数必须是较小的数的整数倍，并按大小关系走两条分支：

$$n_{\text{kv,local}} = \max\!\bigl(1,\; n_{\text{kv}} / \text{TP}\bigr), \qquad \text{replicas} = \max\!\bigl(1,\; \text{TP} / n_{\text{kv}}\bigr), \qquad \text{shard\_rank} = \lfloor r / \text{replicas} \rfloor$$

- **够分就切（$n_{\text{kv}} \ge \text{TP}$）**：`n_kv % TP == 0`，`replicas = 1`，每卡分得 $n_{\text{kv}} / \text{TP}$ 个不重叠 KV 头。
- **不够分就复制（$n_{\text{kv}} < \text{TP}$）**：`TP % n_kv == 0`，每卡保底留 `1` 个 KV 头，同一 KV 头跨 `num_kv_head_replicas = TP // n_kv` 张卡各存一份副本，第 $r$ 号卡按 `r // replicas` 加载对应头权重。

```wiki-diagram
file: gqa-specimen-shapes
```

| 模型或示意设定 | 并行度 `TP` | 每卡头数（$n_{q,\text{local}} : n_{\text{kv,local}}$） | 复制份数 `replicas` | 单卡每位置每层 KV | 全组 `TP` 卡合计驻留 |
| --- | --- | --- | --- | --- | --- |
| **小例子 `4Q : 2KV`**（$d_h=2$，示意） | `TP = 1` / `TP = 2` | `4Q:2KV` / `2Q:1KV` | `1` | `8` 个数 / `4` 个数 | 合计均为 `8` 个数（零复制） |
| **小例子 `4Q : 2KV`**（$d_h=2$，示意） | `TP = 4`（超头数） | `1Q : 1KV` | **`2`** | 保底 `4` 个数（不再减半） | 4 卡合计 **`16` 个数**（每头 2 份副本，绝非退回 MHA） |
| **`Qwen3-8B`**（`32Q : 8KV`，$d_h=128$） | `TP = 8` | `4Q : 1KV` | `1` | `512 B`（全层 `18 KiB`） | 8 卡合计 `4,096 B`（刚好切完，零复制） |
| **`Qwen3-30B-A3B`**（`32Q : 4KV`，$d_h=128$） | `TP = 4` → **`TP = 8`** | `8Q:1KV` → **`4Q:1KV`** | `1` → **`2`** | 两档均为 **`512 B`**（全层 `24 KiB`） | `TP=4` 合计 `2,048 B`；**`TP=8` 翻倍至 `4,096 B`** |

一旦越过 `TP > n_kv`（如 `Qwen3-30B-A3B` 跑 `TP = 8`），单卡每词 KV（`24 KiB`）与单卡 $W_K, W_V$ 权重（`[2048, 128]`）即触底不再随加卡缩小。在 `Ascend 910B3`（`v0.30.0`、`CANN 9.1.0`，见[实测基线](../sources/ascend-910b3-measured-baseline.md)）无复制区间内：`Qwen3-8B`（`u=0.85`）在 `TP = 1 / 2 / 4 / 8` 每卡可用 KV 池实测依次为 `36.29 GiB`（`264,192` tok）/ `43.52 GiB`（`633,728` tok）/ `47.35 GiB`（`1,379,200` tok）/ `49.27 GiB`（`2,869,888` tok）；`Qwen3-30B-A3B`（`u=0.88`）在 `TP = 4 + EP = 4` 下每卡恰分 `1` 个独立 KV 头，可用池实测 `38.73 GiB`（`1,692,032` tok；同模型 MHA vs GQA 端到端速度对比暂无本站 `910B3` 实测）。

```wiki-tool
tool: formula-ruler
mode: gqa-ratio
model: qwen3-8b
title: 随文活体算例标尺 · GQA 压缩比与 TP 复制拐点
summary: 切换 Qwen3-8B（4:1）或 Qwen3-30B-A3B（8:1）并调节 TP 并行度，对照同头宽 MHA 压缩比与 TP > n_kv 时的 KV 头跨卡复制边界。
```

## 昇腾 FIA 原生直读与并行配置边界

早期朴素实现常在注意力算子前调 `repeat_kv` 把 `K, V` 在 HBM 里复制展开成 $n_q$ 份；在 `vllm-ascend`（`v0.30.0` 主基线）中，**调用算子前绝不在 HBM 复制展开 `K, V`**，部署核对并行、量化传输与上下文并行时聚焦以下三条规则：

- **昇腾主力算子 `FIA` 原生直读双头数**：`AscendAttentionBackendImpl` 记录 `num_queries_per_kv = num_heads // num_kv_heads`，调用 **FIA**（`npu_fused_infer_attention_score`，见 [Ascend FlashAttention](ascend-flash-attention.md)）时直接传入本卡查询头数、KV 头数、变长布局 `input_layout="TND"` 与 `block_table`，同组共读在核内完成[^phase-split]（通用 PyTorch SDPA 路径则通过 `enable_gqa = (num_heads > num_kv_heads)` 开启内部广播）。
- **`Mooncake + GQA + C8` 的 PD 分离传输约束**：GQA 模型开启 `C8`（`INT8`）KV 量化（`enable_c8_quant=True`，见 [KV cache 量化](kv-cache-quantization.md)）并配合 [PD 分离](pd-disaggregation.md)时，P 端存 `BF16` 而 D 端分 `INT8`。若误选整块裸字节直传的 [MooncakeConnector](mooncake-connector.md)，`_check_mooncake_c8_kv_cache_quant` 会在启动期直接抛 `ValueError` 拦截；必须改用发送前逐层量化的 **`MooncakeLayerwiseConnector`** 或关闭 `C8`。
- **GQA 叠加上下文并行（`PCP / DCP`）的版本收紧**：`v0.30.0` 中 GQA/MQA 同时开 `PCP > 1` 与 `DCP > 1` 强制要求 `PCP == DCP`（投机草稿单开 `DCP > 1` 另要求 `TP > total_num_kv_heads`、`DCP <= TP // total_num_kv_heads` 且 `(Q // KV) % DCP == 0`）；**自 `v0.34.0` 起昇腾直接禁止目标 GQA/MQA 模型开启 `DCP`**（见文末「对照源码 · [版本差异](#版本差异)」），跨版升级切勿保留 `--decode-context-parallel-size > 1`。

[^phase-split]: **混合批分阶段拆段调用**：当开启确定性批不变开关 `VLLM_BATCH_INVARIANT` 或硬件具备 `CHUNKED_PREFILL_PHASE_SPLIT` 能力且当前状态为 `ChunkedPrefill` 时，混合批会拆为两段 `FIA` 调用；这只改变算子调用次数与 trace 剖面，不改变 GQA 的头分组与缓存排布。

在规划拓扑时，优先选取满足 `TP <= num_key_value_heads` 且整除的零复制配置（如 `Qwen3-8B` 选 `--tensor-parallel-size 4` 每卡 `2` 个 KV 头，`Qwen3-30B-A3B` 选 `--tensor-parallel-size 4 --enable-expert-parallel` 每卡 `1` 个 KV 头避开 `TP=8` 复制拐点）。此外，潜向量压缩（[MLA](mla.md)）、定长状态（[线性注意力](linear-attention.md)）与挑块读取（[稀疏注意力](sparse-attention.md)）属于非 GQA 路线（如 `GLM-5.3-Flash` 的 `config.json` 虽标 `64:64` 实为零层 GQA，见 [GLM-5.3-Flash 稀疏 MLA](glm-5-3-flash-attention-and-dsa.md#稀疏-mla-与零维-nope潜向量压缩矩阵吸收与非-gqa-路线)）。离开注意力层后，向量进入逐位置独立加工的门控前馈网络与归一化，详见下一站 [MLP、残差与归一化](mlp-residual-norm.md)。

分组比例由模型确定。下面两条命令各自独立运行，均用四卡，第二条同时启用专家并行。

```bash
export VLLM_USE_MODELSCOPE=True
vllm serve Qwen/Qwen3-8B --tensor-parallel-size 4 --gpu-memory-utilization 0.85
```

```bash
export VLLM_USE_MODELSCOPE=True
vllm serve Qwen/Qwen3-30B-A3B --tensor-parallel-size 4 --enable-expert-parallel --gpu-memory-utilization 0.85
```

启动后分别核对 `Available KV cache memory` 和 `NPU KV cache size`。若初始化中止，先查头数整除断言。启用相关功能时再查 `_check_mooncake_c8_kv_cache_quant` 与 `_validate_model_pcp_dcp_config`（`v0.34.0+` 拆出 `_validate_target_dcp_config`）。

## 对照源码

### 源码位置

- **四版本演进对照**：`v0.30.0`、`v0.32.0rc`、`v0.34.0` 与 `main` 四个窗口内的 `QKVParallelLinear` 改继承 `StackedColumnParallelLinear`、昇腾 FIA 封装 `_get_fia_mask_params` 与目标 GQA/MQA 拒启 `DCP`（`_validate_target_dcp_config`）演进详见**上方版本切片**。
- **论文、配置与真机实测快照**：`GQA-G` 定义、均值池化 + `5%` uptraining 与 `GQA-8` 结论见 Ainslie 等论文 [S1]；`Qwen3-8B`（`32Q:8KV`）与 `Qwen3-30B-A3B`（`32Q:4KV`、显式 `head_dim=128`）见官方配置 [S2][S3]；离线证据快照见 [S20]；`Ascend 910B3`（`v0.30.0`）`Qwen3-8B`（`TP=1/2/4/8`）与 `Qwen3-30B-A3B`（`TP=4+EP=4`）可用 KV 容量实测见真机快照 [M21]。
- **模型加载与 `QKVParallelLinear` 切分/复制（`v0.30.0`）**：`Qwen3Attention`、`Qwen3MoeAttention` 与 `LlamaAttention` 按 `max(1, total_num_kv_heads // tp_size)` 确定本卡 KV 头数 [C4][C5]；`QKVParallelLinear` 经 `divide` 计算 `num_kv_head_replicas` 并按 `shard_rank = tp_rank // num_kv_head_replicas` 加载权重 [C7][C8]。
- **注意力层与分页规格**：通用 `Attention` 校验 `num_heads % num_kv_heads == 0` 并整形 `query`/`key`/`value` [C10]；`AttentionSpec` 按本卡 `num_kv_heads` 计算未填充页字节 `unpadded_page_size_bytes`（别名 `real_page_size_bytes`）[C12]；PyTorch SDPA 路径（`mm_encoder_attention.py`）以 `enable_gqa = (num_heads > num_kv_heads)` 开启广播 [C13]。
- **昇腾 `FIA`、`Mooncake+C8` 与 `PCP/DCP` 校验**：`AscendAttentionBackendImpl` 计算 `num_queries_per_kv` 并向 `npu_fused_infer_attention_score` 直传双头数 [C14][C15]；`AscendConfig._check_mooncake_c8_kv_cache_quant` 与 `MooncakeLayerwiseConnector` 守护 GQA+C8 传输 [C16]；`platform.py:_validate_model_pcp_dcp_config` 校验 `v0.30.0` 下的 GQA `PCP==DCP` 与草稿 `DCP` 约束 [C18][S19]（`v0.34.0+` 改为拒启 GQA `DCP`，完整四版本矩阵见上方版本切片）。
- **推导与待核边界**：`Qwen3-8B`（`144.0 KiB/tok`、`4:1`）、`Qwen3-30B-A3B`（`96.0 KiB/tok`、`8:1`、`TP=8` 下 `replicas=2`）与单层乘加对照由配置与代数定义严格推出 [D]；3 位置 `4Q:2KV` 手算为教学设定 [A]。待核：昇腾 `FIA` 核内片上缓存是否把同组查询头合并为单次物理 K/V 读取、同模型 MHA vs GQA 在 `910B3` 上的端到端加速实测，以及不同单头宽度/分组比的完整 CANN 支持矩阵，需结合对应 CANN 版本手册与实机 trace 核验。
