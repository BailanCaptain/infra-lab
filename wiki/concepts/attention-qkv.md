---
id: attention-qkv
title: Attention 与 Q/K/V：当前位置怎样从历史里取信息
type: concept
legacyAnchors:
  落到-glm-双机两类-attention-各改了哪一步: 标准主干走读qwen3-8b-的-32q8kv-gqa-与逐头-qk-norm
  复杂异构实战对照glm-稀疏-mla-与-kda-各改了哪一步: 标准主干走读qwen3-8b-的-32q8kv-gqa-与逐头-qk-norm
  异构注意力变体稀疏-mla-与线性-kda-各改了哪一步: 标准主干走读qwen3-8b-的-32q8kv-gqa-与逐头-qk-norm
  三种形式对照: 标准主干走读qwen3-8b-的-32q8kv-gqa-与逐头-qk-norm
  会报什么错: 昇腾算子执行契约与建层断言边界
  怎么开: 昇腾算子执行契约与建层断言边界
  昇腾执行契约与相邻页分工: 昇腾算子执行契约与建层断言边界
  生产边界与防坑速查表: 昇腾算子执行契约与建层断言边界
  常见误解: 多头同一个位置同时按几套方式去读
  attention-是什么: 为什么光有逐行线性变换读不到上下文
  qkv-从哪里来各管什么: qkv-从哪里来为什么要除以-d
summary: >-
  attention 让每个位置按内容相关度从自己和前面的位置取信息。本页先用 3 位置 4 维小例手算 Q/K/V 打分、1/√d 缩放、softmax、因果掩码与多头，
  再通过八位置二维交互机制图与标准 Qwen3-8B（32Q:8KV、head_dim=128、逐头 QK-Norm）走通全链路。
aliases:
  - 注意力
  - attention
  - 自注意力
  - self-attention
  - Q、K、V
  - QKV
  - Query/Key/Value
  - 查询
  - 键
  - 值
  - 注意力分数
  - attention score
  - softmax
  - 归一化指数
  - 缩放点积注意力
  - scaled dot-product attention
  - attention head
  - 因果掩码
  - causal mask
  - 头维度
  - head dim
  - head_size
  - attention scale
  - attention-scores
  - attention-weights
  - causal-mask
  - context-vector
  - dot-product
  - head-dim
  - query
  - key
  - value
  - output-projection
  - multi-head
  - QK
  - q_proj
  - k_proj
  - v_proj
  - q_norm
  - k_norm
chapters:
  - '01'
order: 50
sources:
  - 'https://arxiv.org/html/1706.03762v7'
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen3.py#L65-L173'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/attention/attention.py#L244-L280'
  - 'vllm@62d4bc3c:vllm/v1/attention/backend.py#L33-L42'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L633-L665'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/context_parallel/sfa_cp.py#L741-L758'
  - 'raw:sha256-7d2c441832b6dfd0350ca61862c6d7bd0be162c67d8d213eafe23d8cd5a0483d.md#L1-L845'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L1005-L1058'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L1258-L1368'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L294-L703'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/attention/attention.py#L488-L509'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L1084-L1168'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/context_parallel/sfa_cp.py#L955-L994'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: token
    kind: builds-on
    note: 每个 token 占据序列里的一个位置，attention 在这些位置之间建立上下文读取关系
  - to: embedding
    kind: builds-on
    note: 按编号查出的嵌入向量是第 1 层隐藏表示的起点，attention 从隐藏表示投影出 Q、K、V
  - to: matmul-and-weights
    kind: builds-on
    note: Q/K/V 线性投影、点积打分和输出投影都遵循矩阵乘与权重切分规则
contradicts: []
updated: "2026-12-28"
origin: gap
rawSources:
  - >-
    raw/sha256-3d6d4a9ab058b825bb78d7cab17c0079b051acbb2a61e64fc6a9648dc9758460.md
  - >-
    raw/sha256-7d2c441832b6dfd0350ca61862c6d7bd0be162c67d8d213eafe23d8cd5a0483d.md
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

## 为什么光有逐行线性变换读不到上下文？

前面两轮[嵌入（embedding）](embedding.md)分别查出了「我喜欢」与「猫」的 4 维向量，[矩阵乘与权重](matmul-and-weights.md)展示了线性层怎样把每一行内部的数字重新组合——现在把这 `3` 个位置并排放在纸上，另取一组 `4` 维的 `Q`、`K`、`V`（让缩放分母 $\sqrt{4}=2$ 恰好为整数），看看最后一个位置怎样读取前文。光有线性层与[前馈网络（MLP）](mlp-residual-norm.md)都是逐位置各算各的，位置与位置之间从不交换信息。

现实语言里，一个词指什么往往取决于前文：「小明把书借给小红，因为她……」里的「她」是谁，必须回头看到「小红」才能确定；「苹果」在「发布这款手机的公司是苹果」与「我吃了一个苹果」里指代完全不同。每个位置在层间维护一条[隐藏向量](layers-and-hidden.md)，**attention（注意力）** 就是标准 Transformer（《Attention Is All You Need》提出的架构）每一层里唯一跨位置取信息的一步——让「她」回头查看自己和前面的每个位置，按内容现算相关比重，把对应信息汇总进来，再经输出投影和残差连接加回原隐藏向量：

```wiki-diagram
file: attention-intuition
```

在自回归解码器模型（如 `Qwen3-8B`）中，当前位置只能看自己和前面的位置，因此图里「她」只看到自己为止。

## 为什么需要 attention，代价在哪？

在 Transformer 之前，主流序列模型是循环神经网络（RNN）：从左到右逐位置递推状态，既无法整段并行处理已知提示词，长距离信息也容易在多步传递中被冲淡。《Attention Is All You Need》第 4 节对比了最少串行步数与长距离路径长度：去掉循环改用 attention 后，任意两个位置之间一步直达，整段提示词可在 [Prefill](prefill.md) 阶段一次并排算完，且读取比重随输入内容动态变化。

这份灵活性有两项直接代价：

- **打分计算随序列长度平方增长**：`3` 个位置共打 $1 + 2 + 3 = 6$ 次分；一次处理 $T$ 个位置，每头要打 $T(T+1)/2 \approx T^2/2$ 次分并做加权汇合（`1,000` 个位置就是 $500{,}500$ 次/头/层）。硬件执行时，融合算子把分块打分、在线 Softmax 与加权汇合留在片上缓存完成，省去巨型中间分数矩阵读写高带宽显存（HBM），但平方乘加本身仍在（见 [Ascend FlashAttention](ascend-flash-attention.md)）。
- **历史状态必须跨步保留与通读**：Decode 阶段每生成一个新词，仍要与全部历史位置打分。历史 `K`、`V` 存入 [KV cache](kv-cache.md) 后占用随长度线性增长，且每步都要从 HBM 通读一遍。为此现代模型衍生出三类减负方向：减少独立 KV 头组数（[GQA](gqa.md)）、仅挑部分历史位置读取（[稀疏注意力](sparse-attention.md)），或把历史压入定长递推状态（[线性注意力](linear-attention.md)；定量对比见[四种注意力的代价](attention-cost.md)）。

## attention 怎么算？跟着一个位置走一遍

`q`（query，查询：我要找什么）、`k`（key，键：凭什么匹配）、`v`（value，值：匹配上后交出的内容）都不是输入里现成的三份数据，而是由同一份隐藏向量乘三套学到的权重矩阵现算出来的。沿用 `3` 位置、`4` 维向量的教学示意尺寸，追踪**位置 `2`**（类似前文的「她」，算完给位置 `0`「小红」的比重最大）如何算出输出 $o_2$：

```wiki-diagram
file: attention-qkv-flow
```

1. **乘三套权重得 `q`、`k`、`v`**：每个位置的隐藏向量分别乘 $4 \times 4$ 的 $W_Q$、$W_K$、$W_V$，各得 `4` 个数。位置 `2` 得到 $q_2 = [1, 2, 0, 1]$，位置 `0, 1` 也各有自己的 `q, k, v`。
2. **点积打分**：$q_2$ 与每个位置的 `k` 逐维相乘再求和。$q_2 \cdot k_0 = 1\times 2 + 2\times 1 + 0\times 0 + 1\times 0 = 4$；与 $k_1$、$k_2$ 的点积分别为 $2$ 和 $0$。
3. **除以 $\sqrt{d}$ 缩放并做 Softmax**：三个点积先除以单头点积宽度平方根 $\sqrt{4} = 2$ 得 $[2, 1, 0]$，再逐项取指数 $e^x$（$e \approx 2.718$）并除以总和，化为非负且和为 `1` 的权重 $[0.67, 0.24, 0.09]$。
4. **按权重加权汇合 `v`**：每条 `v` 乘对应权重后按列相加得 $o_2$。例如第 3 列为 $0.67\times 2 + 0.24\times 1 + 0.09\times 0 = 1.58$，四列算齐得 $o_2 = [0.76, 0.33, 1.58, 0.42]$：

```wiki-diagram
file: attention-qkv-zoom
```

把位置 `2` 的四步浓缩为单行公式并逐格核对（保留两位小数，指数和为 $11.11$，权重和恰好为 $1$）：

$$\text{score}_j = \frac{q_2 \cdot k_j}{\sqrt{4}}, \quad a_j = \frac{e^{\text{score}_j}}{\sum_{l=0}^{2} e^{\text{score}_l}}, \quad o_2 = \sum_{j=0}^{2} a_j v_j$$

| 计算步骤（位置 2 示意手算） | 对位置 0（$j=0$） | 对位置 1（$j=1$） | 对位置 2（$j=2$） | 汇总或输出 |
| --- | --- | --- | --- | --- |
| 点积 $q_2 \cdot k_j$ | $4$ | $2$ | $0$ | $[4, 2, 0]$ |
| 除以 $\sqrt{4} = 2$ 得分数 | $2$ | $1$ | $0$ | $[2, 1, 0]$ |
| 取指数 $e^{\text{score}_j}$ | $e^2 \approx 7.39$ | $e^1 \approx 2.72$ | $e^0 = 1.00$ | 总和 $11.11$ |
| Softmax 权重 $a_j$ | $7.39 \div 11.11 \approx 0.67$ | $2.72 \div 11.11 \approx 0.24$ | $1.00 \div 11.11 \approx 0.09$ | 权重和 $= 1$ |
| 加权汇合 $a_j v_j$ | $0.67 \times [1,0,2,0]$ | $0.24 \times [0,1,1,1]$ | $0.09 \times [1,1,0,2]$ | $o_2 = [0.76, 0.33, 1.58, 0.42]$ |

这里能直观看到 `k` 与 `v` 的分工：$k_0$ 与 $q_2$ 匹配决定位置 `0` 分到 $0.67$ 的权重，真正被搬进输出 $o_2$ 的则是 $v_0$ 里的数值——评分空间与内容空间彼此解耦。

## 所有位置一起算：写成矩阵

把各位置的 `q`、`k`、`v` 按行叠成矩阵 $Q, K, V$。单个头里，本轮有 $T$ 个查询、$S$ 对键和值。查询与键各有 $d_k$ 个数，值有 $d_v$ 个数。因此 $Q$ 的形状是 `[T, d_k]`，$K$ 是 `[S, d_k]`，$V$ 是 `[S, d_v]`。

原论文把缩放点积注意力写成 $\text{softmax}(QK^\top / \sqrt{d_k}) V$。其中 $QK^\top$ 是一张 `[T, S]` 的分数表，第 $i$ 行第 $j$ 列就是 $q_i \cdot k_j$。每行用可见位置的权重汇总 $V$，最终得到 `[T, d_v]` 的输出。

```wiki-diagram
file: attention-qkv-matrix
```

除以 $\sqrt{4}$ 后，右上角未来位置的分数被因果掩码置为 $-\infty$，随后每行独立沿键位置轴做 Softmax[^safe-softmax]：位置 `0` 为 $[1, 0, 0]$，位置 `1` 相等平分为 $[0.5, 0.5, 0]$，位置 `2` 为 $[0.67, 0.24, 0.09]$，最后乘 $V$ 得到各位置输出（位置 `0` 仅看自己，故 $o_0 = v_0$）。写成带掩码项 $m_{ij}$（可见取 $0$、屏蔽取 $-\infty$）的逐元素形式：

$$s_{ij} = \frac{q_i \cdot k_j}{\sqrt{d_k}} + m_{ij}, \quad a_{ij} = \frac{\exp(s_{ij})}{\sum_l \exp(s_{il})}, \quad o_i = \sum_j a_{ij} v_j$$

[^safe-softmax]: **防溢出的数值稳定 Softmax**：实际算子会先让整行分数减去该行最大值再取指数（如 $[2, 1, 0]$ 减 $2$ 变 $[0, -1, -2]$），分子分母同乘 $e^{-2}$ 最终比值分毫不变，却能彻底避免大正数取指数溢出。

注意区分两处同名 Softmax：这里的 Softmax 沿**可见位置轴**分配“从哪个位置读多少”；模型末尾采样前的 Softmax 则沿**词表轴**把 `logits` 换算成“下一个词选谁的概率”。四个相邻模块的分工一目了然：

| 模块 / 操作 | 负责什么 |
| --- | --- |
| **Attention** | 本步每个查询位置按内容从可见位置读取并融合信息 |
| **KV cache** | 跨步保留已算位置的 `K`、`V`（或其压缩潜向量），免去后续步骤重算 |
| **MLP** | 在每个位置内部单独做非线性特征变换，不跨位置通信 |
| **采样前 Softmax** | 在词表维度把 `logits` 转为下一个 token 的采样概率分布 |

下面把序列从 `3` 位置扩到**八位置（位置 `0–7`）、四通道**，让你在同一块画布上亲手拨动查询向量，并直接对照后文的分布式上下文切分。在下方**二维交互机制图**里，追踪**位置 `7`** 的查询 `Q₇ = [q, 0, 0, 0]`（默认 `q = 2`）走完四步：① 认清 `Q / K / V` 分工；② `Q` 与每行 `K` 点积并除以 $\sqrt{4}$，取指数得原始份数（`0.5` 或 `1.5`）；③ 八行合计总份数 `8`，逐行除以 `8` 得最终占比（`1/16` 或 `3/16`）；④ 每条 `V` 乘本行占比累加，合成四通道上下文向量 **`[25, 15, 12.5, 7.5]`**。不妨先预测把 `q` 拨到 `0` 时八行占比会怎样拉平（均匀各占 `1/8`，输出变成 `[20, 20, 10, 10]`），再切换顶部的 `q = 2 / 0 / −2` 三档预设或拖动滑杆，亲眼验证改变 `Q` 时注意力权重如何翻转而 `V` 本身纹丝不动（将同一组八行历史按奇偶分卡合并的对照见 [Context Parallel](context-parallel.md#scene-parallel-mechanism-3)，标准单层全流程另见[模型探索 3D 第 8 步](#/model?view=play&step=8)）：

```wiki-scene
inference-mechanism:0
```

## Q、K、V 从哪里来，为什么要除以 √d？

设单层输入矩阵为 $X$（小算例为 `3` 行 `4` 列），自注意力（self-attention）的 $Q, K, V$ 全部由同一份 $X$ 线性投影而来（编码器—解码器结构另有 $Q$ 与 $K/V$ 来自不同序列的交叉注意力，主流自回归大模型只用带因果掩码的自注意力）：

$$Q = X W_Q, \quad K = X W_K, \quad V = X W_V$$

因为乘的是不同矩阵，同一位置的 $q_2 = [1, 2, 0, 1]$ 与 $k_2 = [1, 0, 1, -1]$ 并不相同——小算例中 $q_2 \cdot k_2 = 0$，位置 `2` 分给自己的权重反而最小（`Q` 与 `K` 的列宽必须同为 $d_k$ 才能做点积，`V` 的列宽 $d_v$ 则可独立设定）。同时也要留意：在源码里看到投影出 `q, k, v` 三路张量，不代表一定是标准逐位置 Softmax 注意力——潜向量压缩（[MLA](mla.md)）或门控线性注意力（[KDA](linear-attention.md)）同样投影 `q, k, v`，但缓存形态与计算法则完全不同。

### 为什么要除以 √d？

如果位置 `2` 的点积 $[4, 2, 0]$ **不**除以 $\sqrt{4} = 2$ 就直接送进 Softmax，$e^4 \approx 54.6$ 会把权重直接拉偏到 $[0.87, 0.12, 0.02]$，最大项吃掉近九成比重。

维数越高，这种极化越剧烈。假设 `q`、`k` 每维均为均值 $0$、方差 $1$ 的独立随机变量，点积 $q \cdot k$ 是 $d$ 项独立乘积之和，方差累加为 $d$、标准差（典型波动幅度）放大为 $\sqrt{d}$。除以 $\sqrt{d}$ 正是为了把点积标准差重新拉回 $1$，防止指数放大后落入梯度趋零的 Softmax 饱和区或撑爆低精度动态范围：

```wiki-diagram
file: attn-qkv-fig-scale-softmax
```

$$\text{Var}(q \cdot k) = d \implies \text{Std}(q \cdot k) = \sqrt{d}, \quad \frac{\exp(s_{\text{high}})}{\exp(s_{\text{low}})} = \exp(\Delta s)$$

| 单头点积宽度 $d$ | 点积标准差 $\sqrt{d}$ | 未缩放时相差 $1$ 个标准差的指数比 | 乘 $1/\sqrt{d}$ 缩放后 | 直观后果 |
| --- | --- | --- | --- | --- |
| 小算例 $d = 4$ | $\sqrt{4} = 2$ | 点积 $[4, 2, 0] \to [0.87, 0.12, 0.02]$ | $[2, 1, 0] \to [0.67, 0.24, 0.09]$ | 避免最大项独占近九成权重 |
| 标准 `Qwen3-8B`（$d = 128$） | $\sqrt{128} \approx 11.31$ | $e^{11.31} \div e^0 \approx 81{,}634$ | $e^1 \div e^0 \approx 2.72$ | 缩放系数 $1/\sqrt{128} \approx 0.0884$，拉回单位方差 |
| 更宽单头 $d = 256$（如异构 [MLA](mla.md)） | $\sqrt{256} = 16$ | $e^{16} \div e^0 \approx 8{,}886{,}111$ | $e^1 \div e^0 \approx 2.72$ | 注意 $d$ 始终取逻辑点积宽（MLA 即便在 512 维潜空间内积也按逻辑宽定 `scale`） |

缩放系数是模型训练契约的一部分，推理时绝不可更改；其中的 $d$ 严格指**每个头内部 `q` 与 `k` 做点积的宽度 $d_k$**，不是整层隐藏宽度。

## 因果掩码限定每个位置能访问的历史

自回归训练中位置 $i$ 的任务是预测位置 $i+1$，一旦能读到位置 $i+1$ 就等于偷看答案。**causal mask（因果掩码）** 在 Softmax 之前把所有未来位置的分数设为 $-\infty$（因 $e^{-\infty} = 0$，对应权重严格归零）。拿小算例中位置 `1` 的缩放分数 $[0.5, 0.5, -0.5]$ 对照：

$$s_{1,:}^{\text{masked}} = [0.5,\; 0.5,\; -\infty], \quad \exp(s_{1,:}^{\text{masked}}) \approx [1.65,\; 1.65,\; 0] \implies a_{1,:} = [0.5,\; 0.5,\; 0]$$

| 位置 1（查询 $q_1$）处理方式 | 对位置 0、1、2 的分数 | 取指数 $\exp(s_{1,j})$ 与分母总和 | 最终权重 $a_{1,:}$ | 物理含义 |
| --- | --- | --- | --- | --- |
| 不加因果掩码（违规） | $[0.5, 0.5, -0.5]$ | $[1.65, 1.65, 0.61]$，总和 $3.91$ | $[0.42, 0.42, 0.16]$ | 偷看未来位置 2，读走 $16\%$ 内容 |
| 施加因果掩码（合规） | $[0.5, 0.5, -\infty]$ | $[1.65, 1.65, 0]$，总和 $3.30$ | $[0.5, 0.5, 0]$ | 未来权重归零，可见相等项平分 |

如果未来位置的分数最高呢？做个对照实验，只把位置 `2` 的缩放分数从 $-0.5$ 提到 $3$。不加掩码时，它的权重会从约 $16\%$ 升到约 $86\%$。加上掩码，两次送进 Softmax 的都是 $[0.5, 0.5, -\infty]$。**能不能读由位置决定，分数只在可见位置之间分配权重。**

在 [Prefill](prefill.md) 阶段，整段提示词已经到齐，位置 `1` 也只能读到自己和位置 `0`。下图左侧每行遮住的范围不同。这样，整段并行计算才能和逐步生成遵守同一条可见性规则[^dcp-sparse-zero]。

```wiki-diagram
file: attention-causal
```

[^dcp-sparse-zero]: **算子 `sparse_mode = 0` 不等于取消因果约束**：在解码上下文并行（[DCP](context-parallel.md)）稀疏路径中，前序索引器已完成因果筛选，坐标重映射后局部 KV 与全局查询不再按对角线对齐，故底层算子改传 `sparse_mode = 0` 关闭二次裁剪，查询依然无法访问未来位置。

左图为 Prefill 整段算位置 `0–2`（本轮查询数 $T = 3$、可见历史长 $S = 3$，末位产出位置 `3` 的词）；右图为 Decode 输入 Prefill 产出的位置 `3` 以预测位置 `4`（仅算 `1` 个新查询 $T = 1$、可见历史 $S = 4$，位置 `0–2` 的 `K, V` 直接从 [KV cache](kv-cache.md) 读取，位置 `3` 的 `k₃, v₃` 本步新算并追加写回，旧 `q` 用完即弃；投机解码单步验多词时 $T > 1$，各行间仍按因果顺序遮挡，多请求拼批隔离见[并发请求](concurrent-requests.md)）。

## 多头：同一个位置同时按几套方式去读

单头只能给出一组混合比例；**multi-head attention（多头注意力）** 把 `Q, K, V` 按通道切成 $h$ 个独立的头（attention head），让不同头在不同投影子空间里同时按各自标准读取历史（至于某个头学成什么完全由训练决定，并不保证对应人类可命名的语法角色），最后把各头输出拼回全宽再乘输出矩阵 $W_O$：

```wiki-diagram
file: attention-heads
```

$$\text{MultiHead}(X) = \text{Concat}(\text{head}_1, \dots, \text{head}_h) W_O, \quad \text{head}_i = \text{Attention}(X W_{Q,i},\; X W_{K,i},\; X W_{V,i})$$

设输入宽度为 $H$。按上式右乘，每头的查询和键投影矩阵形状都是 `[H, d_k]`，值投影矩阵是 `[H, d_v]`。把 $h$ 个头的输出拼在一起，宽度就是 `h × d_v`，再乘形状为 `[h × d_v, H]` 的 $W_O$，宽度就回到了 $H$。

把 `4` 维小算例切成 $h = 2$ 个头，每头仅 `2` 个数，缩放系数随之变为 $1/\sqrt{2}$（原论文基础模型取 $h = 8, d_k = d_v = 64$）：

| 头编号与切分通道 | 位置 2 对 $k_0, k_1, k_2$ 的点积 | 除以 $\sqrt{2}$ 后分数 | Softmax 权重 | 本头输出向量 |
| --- | --- | --- | --- | --- |
| 头 0（前 2 个数） | $[1\times 2+2\times 1,\; 1\times 0+2\times 1,\; 1\times 1+2\times 0] = [4, 2, 1]$ | $[2.83, 1.41, 0.71]$ | $[0.73, 0.18, 0.09]$ | $0.73[1,0] + 0.18[0,1] + 0.09[1,1] = [0.82, 0.27]$ |
| 头 1（后 2 个数） | $[0\times 0+1\times 0,\; 0\times 1+1\times 0,\; 0\times 1+1\times(-1)] = [0, 0, -1]$ | $[0, 0, -0.71]$ | $[0.40, 0.40, 0.20]$ | $0.40[2,0] + 0.40[1,1] + 0.20[0,2] = [1.20, 0.80]$ |
| 拼接回全宽（对照单头） | 单头全 4 维点积为 $[4, 2, 0]$ | 单头 $\div\sqrt{4}$ 为 $[2, 1, 0]$ | 单头为 $[0.67, 0.24, 0.09]$ | 两头拼成 $[0.82, 0.27, 1.20, 0.80]$，再乘 $4\times 4$ 的 $W_O$ |

两个头各算 `3` 个 `2` 维点积共 `12` 次乘法，与单头算 `3` 个 `4` 维点积总计算量相当。工程实现中会把各头的投影矩阵并排拼成一张 $[d_{\text{model}}, h \cdot d_k]$ 大矩阵一次乘完再切头；由于各头在乘 $W_O$ 之前互不通信，天然适合按头切分到多张加速卡做[张量并行（TP）](tensor-parallel.md#先过-attention各算自己的头再合回-hidden)。若进一步让多个 `Q` 头共读同一组 `K, V`，就是稍后会拆解的 [GQA](gqa.md)；在此之前，下一站先解决另一个关键问题：同样的词出现在不同位置，注意力靠什么分辨先后距离（见 [RoPE 旋转位置编码](rope.md)）？

## 标准主干走读：Qwen3-8B 的 `32Q:8KV` GQA 与逐头 QK-Norm

在 `v0.34.0` 主基线下，**`Qwen3-8B`** 全 `36` 层均采用标准 GQA，承接[矩阵乘与权重](matmul-and-weights.md#权重要占多少字节设备显存和主机内存怎么分开记)拆出的单层投影尺寸（`q_proj [4096, 4096]`、`k_proj / v_proj` 各 `[4096, 1024]`、`o_proj [4096, 4096]`，交互演示见[模型探索 3D 第 5 步：逐头 QK-Norm](#/model?view=play&step=5)）：

```wiki-diagram
file: attention-qkv-specimen-qwen3
```

- **无偏置合并投影**：隐藏宽 `4096`，`32` 个 Q 头共享 `8` 个 KV 头（`4:1` GQA），每头宽 $d_h = 128$，四处线性层均无偏置（`bias = false`）。vLLM 将三路输入投影合为一次 `QKVParallelLinear`（`qkv_proj`），末尾由 `RowParallelLinear`（`o_proj`）汇回隐藏宽并在 `TP > 1` 时触发跨卡 All-Reduce。
- **先逐头 QK-Norm、再 RoPE，`V` 旁路直通**：`Q`、`K` 投影后必须**先**各自做 `128` 维逐头均方根归一化（同层所有 Q 头共一套 `q_norm [128]` 增益，所有 K 头共另一套独立 `k_norm [128]` 增益，见 [Q/K Norm](mlp-residual-norm.md#qk-norm先按头归一化再加入位置)），**再**施加旋转位置编码 [RoPE](rope.md)；`V` 既不归一化也不旋转，直接落槽参与加权汇合。
- **缩放打分与昇腾 FIA 执行**：`scale` 固定为 $1/\sqrt{128} \approx 0.0884$；新 `K/V` 经 `reshape_and_cache` 写入 `128`-token 物理块池后，普通后端在纯解码（`DecodeOnly`）、没有滑动窗口且 `using_paged_attention` 判定通过时改走分页注意力（PA）。其余情形走融合路径。图中预填充示例调用融合推理注意力算子 **FIA**（`npu_fused_infer_attention_score`，见 [Ascend FlashAttention](ascend-flash-attention.md)）以右下对齐因果掩码 `sparse_mode = 3` 完成片上打分与汇合（首次整段无历史缓存的 `PrefillNoCache` 传入 `block_table=None` 不回读 KV 块表，仅在命中前缀缓存或分块预填充续跑时按 `block_table` 读取历史 KV）。

| `Qwen3-8B` 单层注意力步骤（`TP=1`，本步 $T$ 个 token） | 形状变化 | 关键设定 |
| --- | --- | --- |
| `Q / K / V` 无偏置合并投影（`qkv_proj`） | `[T, 4096]` → `Q [T, 32, 128]`、`K/V [T, 8, 128]` | `32` Q 头 : `8` KV 头（`4:1` GQA），无偏置 |
| 逐头 `q_norm` / `k_norm` + 全维 RoPE | `Q [T, 32, 128]`、`K [T, 8, 128]` | 先 128 维逐头 RMSNorm，后按位置旋转；`V` 旁路直通 |
| `reshape_and_cache` + FIA 缩放因果汇合 | 输出 `[T, 32, 128]` → 拼接 `[T, 4096]` | 缩放 $1/\sqrt{128} \approx 0.0884$，因果 `sparse_mode = 3` |
| 输出投影 `o_proj`（`TP > 1` 接 All-Reduce） | `[T, 4096]` → `[T, 4096]` | 无偏置，交回残差主干 |

历史真机剖析：在 `Ascend 910B3`（`Qwen3-8B`、`36` 层、`u=0.75`）的 Eager（即时逐算子执行）剖析中，统计范围包含一次 Prefill 和两步 Decode。36 层各执行 3 次，合计 `108` 次 **FIA** 核耗时 **`2.356 ms`**（详见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)；不同序列长度下 FIA / PA 的实机 HBM 流量与时延扫参曲线暂无本站 `910B3` 实测）。异构混合模型（如 `GLM-5.3-Flash` 的 `34` 层 KDA + `11` 层零维 NoPE 稀疏 MLA、缩放 $1/\sqrt{256}=0.0625$）详见[GLM-5.3-Flash 异构混合注意力全景](glm-5-3-flash-attention-and-dsa.md#异构混合注意力全景34-层-kda-与-11-层稀疏-mla-如何分工)。

## 昇腾算子执行契约与建层断言边界

attention 随模型前向自动执行、无独立 CLI 开关（并行度与图模式预检可用[推理工作台](#/tools)并对照[核心启动参数](core-cli-params.md)）。在新模型接入或阅读昇腾注意力源码时，重点核对以下四项建层契约，并按下方分工表进入后续专页：

- **缩放系数 `scale` 须显式传入**：上游通用 `Attention(num_heads, head_size, scale, ...)`（默认 `AttentionType.DECODER`）不会自动替模型计算 $1/\sqrt{d}$；`Qwen3Attention` 显式传 `self.head_dim ** -0.5`。漏传必填的 `scale` 会在构造时触发 `TypeError`。传入数值但大小不合适，可能没有运行时报错，却改变权重分布。
- **头数与 `TP` 整除断言**：建层强制校验 `total_num_heads % tp_size == 0`，且 `total_num_kv_heads` 和 `tp_size` 中较大者必须是较小者的整数倍（`>=` 时切分，`<` 时跨卡复制），违例在 `Qwen3Attention.__init__` 直接触发 `AssertionError`（`Qwen3-8B` `32Q:8KV` 常见配置有 `TP = 1 / 2 / 4 / 8`）。
- **逐头 QK-Norm 与 RoPE 顺序不可颠倒**：`q_norm` 与 `k_norm` 独立维护增益且必须在 `rotary_emb` 之前执行，`v` 不做归一化与旋转；顺序颠倒会造成隐蔽的精度漂移。
- **昇腾 `sparse_mode` 掩码编码约定**：`attention_v1.py` 将滑窗映射为 `sparse_mode = 4`、右下对齐因果映射为 `3`（本轮 $T$ 个查询对齐 $S$ 个键末尾，第 $r$ 行看 $0 \dots S-T+r$）、无掩码映射为 `0`。普通因果注意力在图捕获时保留 `3`，因为回放可能一次验证多个词。即时执行时，若解码段每条请求恰好一个查询，就能看见全部历史，可以省去显式掩码。`query_pre_quantized` 默认关闭，只有查询已经量化才应打开它，避免重复量化。

| 下一站注意力专页 | 解决的核心问题 |
| --- | --- |
| [RoPE](rope.md) | 点积本身不含词序，旋转位置编码怎样把相对距离注入 `Q, K` 点积 |
| [GQA](gqa.md) | `32Q:8KV` 怎样省下四分之三缓存，以及 `TP > n_kv` 触发跨卡复制的拐点 |
| [MLA](mla.md) | 低秩潜向量怎样进一步压缩历史 KV 并通过矩阵吸收省去解压展开 |
| [Ascend FlashAttention](ascend-flash-attention.md) | 昇腾 FIA 怎样在片上分块完成在线 Softmax、免除中间分数矩阵落 HBM |

## 对照源码

### 源码位置

看 DCP 为什么关闭第二次因果裁剪，可以在 `sfa_cp.py` 里沿 `topk_indices` 往下读。索引器已经筛掉未来位置，`_remap_sparse_indices` 又把索引换成了本地 KV 坐标。算子调用前的注释说明了为什么此时要传 `sparse_mode=0`。[C7][C14]

- **掩码与查询量化**。`Attention` 通过 `query_pre_quantized` 判断查询是否已量化。昇腾的 `_get_fia_mask_params` 和分段解码的 `decode_skips_mask` 分别决定图捕获与即时执行时的掩码。[C12][C6][C13]
- **论文与模型配置**：缩放点积公式、$\sqrt{d_k}$ 独立同分布方差论证、多头公式（$h=8, d_k=64$）与解码器 $-\infty$ 屏蔽见原论文第 3.1、3.2、4 节[S1]；`Qwen3-8B` 结构参数（`36` 层、`4096` 隐藏宽、`32Q:8KV`、`head_dim=128`）见官方配置[S2]；离线证据快照见[S8]。
- **核心代码入口（`v0.34.0` 基线 `vllm@62d4bc3c` + `vllm-ascend@4fdaeb39`）**：`Qwen3Attention` 构造（`QKVParallelLinear`、`RowParallelLinear`、`q_norm`/`k_norm`、`rotary_emb`）与前向顺序见 `qwen3.py`[C3]；通用 `Attention` 与 `AttentionType` 枚举见 `attention.py` 与 `backend.py`[C4][C5]；昇腾 `sparse_mode` 映射、FIA 主力调用、`reshape_and_cache` 写槽与 DCP 索引重映射见 `attention_v1.py` 与 `sfa_cp.py`[C6][C7][C9][C10]。
- **真机剖析、数值出处与待核边界**：`Ascend 910B3` Eager 预填充和两步解码合计 `108` 次 FIA 核合计 `2.356 ms` 采自真机剖析快照[M11]；3 位置 4 维手算向量、8 位置 4 通道二维交互算例（总份数 `8`、输出 `[25, 15, 12.5, 7.5]`）为教学设定[A]；$1/\sqrt{128} \approx 0.0884$、$e^{11.31} \approx 81{,}634$、$e^{16} \approx 8{,}886{,}111$ 与单层形状流转由模型配置与代数式推出[D]；不同序列长度下昇腾 FIA / PA 算子的实机 HBM 读写量与时延扫参曲线暂无本站 `910B3` 真机实测[I]。
