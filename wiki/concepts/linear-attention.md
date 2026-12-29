---
id: linear-attention
title: 线性注意力与门控增量法则：用定长矩阵状态替代逐词 KV 历史
type: concept
legacyAnchors:
  kda-是什么历史怎样装进一个固定大小的状态: 为什么-softmax-锁死了历史核映射结合律怎样把历史压进定长状态
  为什么去掉-softmax-就能从平方降到线性: 为什么-softmax-锁死了历史核映射结合律怎样把历史压进定长状态
  只做累加会写坏状态delta-规则遗忘门按通道衰减: 四代递推规则演化从纯累加串味到-gated-deltanet-与-kda
  放到-glm-双机34-层-kda-的状态有多大: 双状态规格显存核算与-glm-案例入口
  混合模型里的定长状态账34-层-kda-占多少显存与块号: 双状态规格显存核算与-glm-案例入口
  矩阵状态之外还有短卷积历史: 双状态规格显存核算与-glm-案例入口
  状态怎么占到块号上: 双状态规格显存核算与-glm-案例入口
  常见误解: 算子分派与状态池工程边界核对
  生产边界与防坑速查表: 算子分派与状态池工程边界核对
summary: >-
  线性注意力去掉逐位置 Softmax，借核特征映射与矩阵乘法结合律把历史压进固定形状的状态矩阵，在 Prefill 走分块并行、Decode 走逐词递推。本页用同一套二维算例推演纯累加、DeltaNet 误差擦写、Qwen3-Next 的 Gated DeltaNet 到 KDA，并核算 MambaSpec 双状态规格与显存边界。
aliases:
  - 线性注意力
  - Linear Attention
  - KDA
  - Kimi Delta Attention
  - GDN
  - Gated DeltaNet
  - 门控增量法则
  - AscendGatedDeltaNet
  - DeltaNet
  - 递推状态
  - recurrent state
  - 矩阵状态
  - chunked 计算
  - Chunkwise 并行
chapters:
  - '02'
order: 35
sources:
  - 'https://arxiv.org/abs/2006.16236'
  - 'https://arxiv.org/abs/2102.11174'
  - 'https://arxiv.org/html/2406.06484v3'
  - 'https://arxiv.org/html/2412.06464v3'
  - 'https://arxiv.org/html/2510.26692v1'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/lightning_attn.py#L652-L674'
  - 'vllm@62d4bc3c:vllm/third_party/flash_linear_attention/ops/fused_recurrent.py#L123-L150'
  - 'vllm@62d4bc3c:vllm/third_party/flash_linear_attention/ops/chunk.py#L23-L84'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen3_next.py#L505-L553'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen3_next.py#L520-L537'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/mamba/gdn/qwen_gdn_linear_attn.py#L319-L348'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/mamba/mamba_utils.py#L106-L326'
  - 'vllm@62d4bc3c:vllm/v1/kv_cache_interface.py#L1121-L1192'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/gdn.py#L370-L440'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/gdn.py#L948-L1068'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/kda.py#L9-L112'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/kda.py#L340-L465'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_mamba_config.py#L42-L175'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/gdn_checkpoint.py#L23-L52'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/gdn_attn_builder.py#L1195-L1216'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/gdn.py#L671-L713'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/_310p/attention/gdn_310.py#L92-L112'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: attention-qkv
    kind: builds-on
    note: 那页讲标准 attention 的 q/k/v 与逐位置 softmax；本页去掉逐位置 softmax，用定长递推状态替代
  - to: kv-cache
    kind: builds-on
    note: 线性注意力不按位置增长 KV cache，而是为每条请求维护固定大小的状态矩阵与短卷积缓存
  - to: gqa
    kind: alternative-to
    note: GQA 仍保留逐位置 K/V 历史仅减少 KV 头数；线性注意力把历史压缩成 O(1) 定长状态
  - to: mla
    kind: alternative-to
    note: MLA 压缩每位置潜向量但仍随长度线性增长；线性注意力状态大小恒定，常与 MLA 交替混排
  - to: sparse-attention
    kind: alternative-to
    note: 内容稀疏注意力保留全历史按 top-k 召回；线性注意力通过衰减与 delta 纠错原地更新定长状态
  - to: swa-bounded-replay
    kind: alternative-to
    note: 滑动窗口保留最近 W 格精确历史；线性注意力把任意长度的历史持续压缩进定长矩阵状态
contradicts: []
updated: "2026-12-28"
origin: gap
---

## 为什么 Softmax 锁死了历史，核映射结合律怎样把历史压进定长状态？

Linear Attention（线性注意力）去掉逐位置的 Softmax 指数耦合，改用可分离特征映射并借助矩阵乘法结合律，把任意长度的历史压缩进一个固定形状的状态矩阵：每来一个新 token，先用它的键和值原地更新这块矩阵，再用当前查询一次乘出本层输出，从此解码（Decode，逐词生成）单步访存不再随上下文长度膨胀，也不再重扫整段 [KV cache](kv-cache.md)（键值缓存）。

在[标准注意力](attention-qkv.md)中，第 $t$ 个位置的隐藏向量投影出查询 $Q_t$、键 $K_t \in \mathbb{R}^{1 \times d_k}$ 与值 $V_t \in \mathbb{R}^{1 \times d_v}$。计算和访存之所以随上下文变长而暴涨，根源在于逐元素指数函数 $\exp(Q_t K_i^\top / \sqrt{d_k})$ 与全局归一化分母把当前查询 $Q_t$ 和每一个历史键 $K_i$ 死死绑在一起。即便 [FlashAttention](ascend-flash-attention.md) 省去了显存里的 $n \times n$ 中间分数表，数学上仍无法把历史 $K_{1:t}$ 与 $V_{1:t}$ 预先合并成与 $Q_t$ 无关的定长矩阵——整段预填充算力仍是 $O(n^2 d)$，解码每走一步仍须从 HBM（高带宽显存）扫遍全部 $t$ 个历史位置。

核特征映射拆开了这把锁：把不可拆分的 $\exp(Q_t K_i^\top)$ 换成对 $Q_t$、$K_i$ 各自独立作用的特征映射内积 $\phi(Q_t)\phi(K_i)^\top$。一旦去掉套在外层的 Softmax，矩阵乘法结合律允许直接交换括号顺序：

$$\sum_{i=1}^{t} \big(\phi(Q_t)\phi(K_i)^\top\big) V_i = \phi(Q_t) \left(\sum_{i=1}^{t} \phi(K_i)^\top V_i\right) = \phi(Q_t) \tilde{S}_t, \quad \tilde{S}_t = \tilde{S}_{t-1} + \phi(K_t)^\top V_t \in \mathbb{R}^{d_k \times d_v}$$

（配图与 vLLM 内核实现常取其转置的 value-first 形式 $S_t = \tilde{S}_t^\top = \sum_{i=1}^{t} v_i \phi(k_i)^\top \in \mathbb{R}^{d_v \times d_k}$，列向量读出写为 $o_t = S_t \phi(q_t)$，二者仅差一次行列转置。）早期核线性注意力还会同步累加键特征向量作显式分母；现代工业模型（如 `Qwen3-Next` 的 Gated DeltaNet 与 `Kimi Linear` / `GLM-5.3-Flash` 的 KDA）省去显式分母，改在 $Q_t, K_t$ 过因果短卷积后做 **L2 归一化**（把向量除以其欧氏长度，将模长稳在 `1`），并在读出端接 **RMSNorm**（均方根归一化）稳定数值尺度。

用 $d_k = 2, d_v = 2$ 的极简算例（教学示意）核对括号重排：设位置 `1` 的 $\phi(K_1) = (1, 0),\; V_1 = (2, 1)$，位置 `2` 的 $\phi(K_2) = (0, 1),\; V_2 = (0, 3)$，当前查询 $\phi(Q_2) = (1, 0.5)$：

- **按位置扫描 $(\phi(Q_2)\phi(K_{1:2})^\top) V_{1:2}$**：先逐位置打分得 $(1,\; 0.5)$，再加权求和 $1 \cdot (2, 1) + 0.5 \cdot (0, 3) = (2,\; 2.5)$，必须保留全部历史行；
- **合成定长矩阵状态**：按配图 value-first 形式叠入 $2 \times 2$ 状态 $S_2 = \begin{bmatrix}2\\1\end{bmatrix}\begin{bmatrix}1 & 0\end{bmatrix} + \begin{bmatrix}0\\3\end{bmatrix}\begin{bmatrix}0 & 1\end{bmatrix} = \begin{bmatrix}2 & 0\\1 & 3\end{bmatrix}$，再用列向量查询一次乘出 $S_2 \phi(q_2) = (2,\; 2.5)^\top$。结果完全相同，哪怕写到十几万 token，保留下来的依然只是这一个 $d_v \times d_k$ 矩阵。

```wiki-diagram
file: linear-attention-intuition
```

上图右下同时对照了两种读出口径：现代工业模型省去显式分母、直接读出 $o_t = S_t \phi(q_t)$（配图示意值 `6`），而早期归一化核线性注意力会额外维护键累加向量 $z_t = \sum \phi(k_i)$ 作分母，按 $S_t \phi(q_t) / (z_t^\top \phi(q_t))$ 归一（配图示意 `6 ÷ 3 = 2`）。「线性」指整段处理 $n$ 个 token 的计算量从 $O(n^2)$ 降为 $O(n)$（解码单步访存从 $O(t)$ 降为 $O(1)$），不代表层内没有非线性门控，也不代表输出数值与 Softmax 注意力等价。省下带宽的代价是有限容量：

| 对比维度 | 标准 Softmax 注意力 | 线性注意力定长状态（$S_t \in \mathbb{R}^{d_v \times d_k}$） |
| --- | --- | --- |
| 解码每步读多少历史 | 全部 $t$ 个可见位置的 `K`、`V`（线性膨胀） | 仅读本请求固定形状的状态矩阵 $S_{t-1}$ |
| 处理 $n$ 个 token 的总算力 | $O(n^2 d)$ | $O(n d_k d_v)$（头宽固定时线性增长） |
| 能否独立无损留存并按位检索旧 token | 能，各位置 `K`、`V` 独立无损留存，可按位直接检索 | 受限，多位置外积叠入同一有限秩矩阵 |
| 容量天花板受什么制约 | 物理显存池能切多少 KV 块 | 单头矩阵 $d_k \times d_v$ 的通道容量与遗忘策略 |

## 四代递推规则演化：从纯累加串味到 Gated DeltaNet 与 KDA

沿用源码与配图的 value-first 布局 $S_t \in \mathbb{R}^{d_v \times d_k}$（列向量 $q_t, k_t \in \mathbb{R}^{d_k}$、$v_t \in \mathbb{R}^{d_v}$，读出 $o_t = S_t q_t$）。把历史装进定长矩阵后，真正的工程难点在于**有限格子怎么写入才不会旧值堆爆、互相串味**。用同一套二维算例（初始 $S_0 = 0$，先后对同一个键 $k = (1, 0)^\top$ 写入旧值 $v_1 = (2, 0)^\top$ 与新值 $v_2 = (5, 0)^\top$）看清四代规则的演进：

1. **纯累加式与固定斜率衰减（易饱和串味）**：朴素核线性注意力直接累加外积 $S_t = \lambda S_{t-1} + v_t k_t^\top$（纯加法取 $\lambda = 1$；Lightning Attention 按头固定斜率取 $\lambda = e^{-\text{slope}_h}$）。取 $\lambda = 1$ 时，位置 `2` 想把同一键的值改写成 `(5, 0)`，结果却叠成 `(2, 0) + (5, 0) = (7, 0)`——旧值擦不掉，相近键反复写入会互相串味并撑爆数值。
2. **DeltaNet（按预测误差定向擦写）**：写入前先用当前键探出旧状态「以为存的值」$\hat{v}_t = S_{t-1} k_t$，再只把预测误差 $e_t = v_t - S_{t-1} k_t$ 按写入门 $\beta_t \in (0, 1]$ 写入：$S_t = S_{t-1} + \beta_t e_t k_t^\top$。算例取 $\beta_t = 1$：位置 `2` 读出 $\hat{v}_2 = (2, 0)^\top$，算出误差 $e_2 = (3, 0)^\top$，更新后第 `1` 列精准覆写为 `(5, 0)`，且不污染正交的第 `2` 列。
3. **Gated DeltaNet（简称 GDN，`Qwen3-Next` 主力：每头标量遗忘门 + 误差擦写）**：DeltaNet 只能修改当前命中的键方向；一旦对话切换话题，不再访问的旧键仍霸占容量。GDN 在误差修正前先给整头旧状态乘一个随输入动态生成的标量衰减门 $\alpha_{t,h} = e^{g_{t,h}} \in (0, 1)$：
   $$\bar{S}_t = \alpha_{t,h} S_{t-1}, \quad e_t = v_t - \bar{S}_t k_t, \quad S_t = \bar{S}_t + \beta_t e_t k_t^\top, \quad o_t = S_t (q_t \cdot \text{scale})$$
   在 `Qwen3-Next` 中，默认每 `4` 层排 `3` 层 `QwenGatedDeltaNetAttention`（昇腾对应 `AscendGatedDeltaNetAttention`）配 `1` 层全注意力（默认 `key_heads=16, value_heads=32, head_dim=128`、短卷积核宽 `4`）。衰减门先把旧背景按比例冲淡腾出空间，误差项再精准写入当前键。
4. **KDA（Kimi Delta Attention，`Kimi Linear` / `GLM-5.3-Flash` 进阶：逐键通道对角衰减）**：标量门迫使同一头的全部 `128` 个键通道同速遗忘。KDA 将标量衰减升级为右乘对角矩阵 $D_t = \operatorname{diag}(\alpha_{t,h,:})$，令 $\bar{S}_t = S_{t-1} D_t$，让不同键特征列拥有各自独立的半衰期——部分列 $\alpha \approx 1$ 长期保留文档锚点，另一批列取小值快速清掉局部语法。

```wiki-diagram
file: kda-evolution
```

留意上图下半区并排展示的外积增量 $\Delta S = \beta e k^\top$ 列更新规律（示意取 $\beta = 1, e = (1, 2)^\top$）：只有当键是坐标基向量 $k = (0, 1)^\top$ 时才退化为单列擦写（仅更新第 `2` 列）；对一般单位键 $k = (0.6, 0.8)^\top$，所有非零分量对应的列都会按各自权重 $k_j$ 同步更新（两列增量分别为 `(0.6, 1.2)` 与 `(0.8, 1.6)`）。

| 递推代际 | 单步状态更新（$S_t \in \mathbb{R}^{d_v \times d_k}$ 布局） | 解决的核心痛点 | 典型模型与算子入口 |
| --- | --- | --- | --- |
| 纯累加 / Lightning | $S_t = \lambda S_{t-1} + v_t k_t^\top$ | 消除 $O(t)$ KV 增长，但同键覆写串味 | TransNormerLLM / `lightning_attn` |
| DeltaNet | $S_t = S_{t-1} + \beta_t (v_t - S_{t-1} k_t) k_t^\top$ | 按预测误差精准覆写当前键方向 | DeltaNet（快速权重记忆） |
| Gated DeltaNet（GDN） | $\bar{S}_t = \alpha_{t,h} S_{t-1},\; S_t = \bar{S}_t + \beta_t (v_t - \bar{S}_t k_t) k_t^\top$ | 每头标量门冲淡过期背景，配合误差覆写 | `Qwen3-Next`（`npu_chunk` / `recurrent_gated_delta_rule`） |
| KDA | $\bar{S}_t = S_{t-1}\operatorname{diag}(\alpha_{t,h,:}),\; S_t = \bar{S}_t + \beta_t (v_t - \bar{S}_t k_t) k_t^\top$ | 同一头内不同键通道按各自半衰期独立遗忘 | `Kimi Linear`、`GLM-5.3-Flash`（`chunk_kda_fwd` / `recurrent_kda`） |

压缩长上下文还有另外两条正交路线：[MLA](mla.md) 压窄每位置潜向量，[稀疏注意力](sparse-attention.md)按查询动态挑 top-$k$ 历史。工业界常以「`3` 层线性注意力（GDN 或 KDA）+ `1` 层精确注意力」交替混排，兼顾常数级开销与精确细节召回。

## KDA 一步完整的更新和读出

Gated DeltaNet 与 KDA 共享完全相同的五步递推骨架，唯一区别在于第一步衰减矩阵 $D$ 取标量门 $\alpha_{t,h} I$（GDN）还是对角矩阵 $\operatorname{diag}(\alpha_{t,h,:})$（KDA）。沿用 $S_t \in \mathbb{R}^{d_v \times d_k}$ 布局与列向量 $q, k, v$，单步计算依次为：

$$\bar{S} = S_{t-1} D, \quad \hat{v} = \bar{S} k, \quad e = v - \hat{v}, \quad S_t = \bar{S} + \beta e k^\top, \quad o = S_t q$$

把 $e = v - \bar{S} k$ 代入第四步可合并成 $S_t = S_{t-1} D (I - \beta k k^\top) + \beta v k^\top$。真实一层先从隐藏向量投影出 `q`、`k`、`v`、写入门 $\beta$ 与衰减门，对 `q`、`k`、`v` 过核宽为 `4` 的因果短卷积（`causal_conv1d`，混合当前与前 `3` 个相邻位置以补足局部词序），再对 `q`、`k` 做 L2 归一化确保收缩因子 $(I - \beta k k^\top)$ 不放大状态范数；读出结果经输出门、RMSNorm 与行并行投影回到隐藏维度。在二维上走一遍五步（教学示意：取 $S_{t-1} = I$、$D = \operatorname{diag}(0.5, 1)$、$k = q = (1, 0)^\top$、$v = (3, 2)^\top$、$\beta = 0.5$）：

| 步骤 | 算式 | 结果 |
| --- | --- | --- |
| 1. 衰减 $\bar{S}$ | $S_{t-1} D = I \cdot \operatorname{diag}(0.5, 1)$ | $\begin{bmatrix}0.5 & 0 \\ 0 & 1\end{bmatrix}$ |
| 2. 预测 $\hat{v}$ | $\bar{S} k$ | $(0.5,\; 0)^\top$ |
| 3. 误差 $e$ | $v - \hat{v} = (3, 2)^\top - (0.5, 0)^\top$ | $(2.5,\; 2)^\top$ |
| 4. 更新 $S_t$ | $\bar{S} + 0.5\, e k^\top$ | $\begin{bmatrix}1.75 & 0 \\ 1 & 1\end{bmatrix}$ |
| 5. 读出 $o$ | $S_t q$ | $(1.75,\; 1)^\top$ |

每步改写的只是当前请求独享的设备状态槽，模型投影权重纹丝不动；状态一旦被原地覆写或随抢占回收，就无法像逐词 KV 那样局部回退，只能从头或最近保存的状态检查点重算。想在三维空间里观察张量流向，可打开[模型探索：KDA 状态更新与读出](#/model?view=play&segment=14)。

## Prefill 用 chunked 计算，decode 逐位置推进

**同一套门控增量递推在推理引擎里拆成两条硬件路径：Prefill（预填充）走分块并行（Chunkwise）吃满昇腾 [AI Core](ai-core.md) 的 Cube 矩阵计算核，Decode 走逐词递推（Recurrent）压低 HBM 访存带宽。**

```wiki-diagram
file: linear-attention-state
```

如果把 `4,096` 个提示词按 $t = 1 \dots 4096$ 串行递推，四千多次细碎的矩阵乘向量会让 Cube 单元严重饥饿。**Chunkwise 分块并行**（如昇腾 `fla_npu`、`npu_chunk_gated_delta_rule` 与段长 $C = 64$ 的 `chunk_kda_fwd`）把输入切成长为 $C$ 的连续小段：每段输出由「**跨块项**（读入上段终态 $S_{c-1}$ 经衰减投影得到）+ **块内下三角项**（本段内部的高密度矩阵乘加）」两路相加汇合而成，一次性算出整段输出与段末增量；段与段之间再把前段终态 $S_0 \to S_1 \to S_2$ 按序传入下一段，段末写回最终递推状态与短卷积尾窗。它只用结合律重排计算顺序，与逐词递推数学等价（仅差浮点累加顺序），[分块预填充](chunked-prefill.md#历史状态必须跨段延续)跨轮续算时同样直接读取上轮留下的状态。

在昇腾上追踪这两条计算路径时，先确认设备型号。常规 GDN 层由 `AscendGatedDeltaNetAttention` 分派，310P 则有独立实现 `AscendGatedDeltaNetAttention310`。

**Decode 逐词递推**（单步推进 `1` 个位置，或[投机解码](speculative-decoding.md)验证 $1 + K$ 个位置，对应 `recurrent_gated_delta_rule` / `recurrent_kda`）则完全不必拼段内大矩阵：算子把本请求的状态槽读入片上缓存，核内融合完成归一化、门控衰减、误差更新与读出后原地写回，单步访存恒定 $O(d_k d_v)$。同一批次混有 Prefill、Decode 与投机验证请求时，昇腾 GDN 实现（`attention/gdn.py`）先在短卷积 `causal_conv1d` **之前**依据 `has_spec_decode` 和两组 token 索引将投机验证行和普通行拆开，各自独立过短卷积；仅在普通非投机子批（`has_spec_decode` 为假）过完短卷积后，若同时包含 Prefill 与 Decode 才触发 `split_non_spec` 将两者分流计算（存在投机验证行时 `split_non_spec` 为 `False`），最后按原行序拼回（KDA 走独立分派路径）；试跑或空闲数据并行（DP）组陪跑不含注意力元数据时，则直接跳过短卷积与递推，仅走外层投影与输出门控：

```wiki-diagram
file: linear-attention-flow
```

## 双状态规格、显存核算与 GLM 案例入口

在 vLLM V1 中，这里讨论的 GDN 和 KDA 层通过 `MambaSpec` 使用分页块池[^kda-backend]。每条请求在每层跨步保留**两份状态**。它们的形状和用途不同，精度可以相同，例如 GDN 的两份状态都可以用 BF16。

[^kda-backend]: **后端抽象复用与实际算子分派**：昇腾 KDA 虽复用了带 `GatedDeltaNet` / Mamba 命名的后端抽象接口，但实际计算并不跑标量门 GDN，仍按模型层类型独立分派至 `chunk_kda_fwd` / `recurrent_kda`，且这里两种层的双状态均纳入统一分页块池管理。

- **短卷积缓存（`conv_state`）**：保留最近 $w - 1 + K$ 个位置的输入特征（$w$ 为卷积核宽，默认 `4`；$K$ 为投机解码草稿步数）。在 **TP（张量并行）** 切分下，GDN 每卡宽 $(2 H_k d_k + H_v d_v) / \text{TP}$（$H_k, d_k$ 为查询/键头数与维度，$H_v, d_v$ 为值头数与维度）；KDA 每卡宽 $(H d + 2 H_k d_k) / \text{TP}$（$H, d$ 为值/输出头数与维度，$H_k, d_k$ 为查询/键头数与维度；当两者相等时简写为 $3 H d / \text{TP}$）。
- **递推状态矩阵（`recurrent_state`）**：保存压缩历史矩阵，GDN 每卡形状 `[H_v/TP, d_v, d_k]`，KDA 每卡形状 `[H/TP, d, d]`（KDA 默认 **FP32（32 位单精度浮点）** 精度，GDN 默认随短卷积精度，也可单独设 `mamba_ssm_cache_dtype`）。

以 `Qwen3-Next` GDN 单层标准默认维度（`key_heads=16, value_heads=32, head_dim=128, conv_kernel=4`，未开投机 $K=0$，**BF16（16 位脑浮点）** 每数 `2 B`）核算单请求每层的净状态大小（无论提示词是 `4` 词还是 `128K` 词，完全恒定）：

| `Qwen3-Next` GDN 单层状态分项（$K=0$，`BF16`） | 整模（`TP = 1`） | `TP = 4` 每卡口径 |
| --- | --- | --- |
| 短卷积缓存（`3 × (2×16×128 + 32×128) × 2 B`） | `49,152 B`（`48 KiB`） | `12 KiB / 卡` |
| 递推矩阵状态（`32 × 128 × 128 × 2 B`） | `1,048,576 B`（`1,024 KiB`） | `256 KiB / 卡`（若设 `FP32` 为 `512 KiB`） |
| **单层单请求净状态合计** | **`1,072 KiB`（约 `1.05 MiB`）** | **`268 KiB / 卡`** |

状态天然跟着注意力头沿 TP 均分，各卡只维护本地头的状态矩阵，计算全程**零跨卡交换状态**，全层仅在行并行输出投影后做一次 TP All-Reduce。实际占用块数还受两项放大影响：① 混合模型与注意力层共用物理块池时，小页通过 `page_size_padded` 向大页补齐（见 [KV cache 规格](kv-cache-spec.md)）；② 每条请求预留的状态页上界随 `mamba_cache_mode` 变化——`none` 占 $1 + N_s$ 页（$N_s$ 为投机额外状态页），`align` 占 $2 + N_s + N_{\text{ckpt}}$ 页（$N_{\text{ckpt}}$ 为前缀缓存沿途块边界保留的状态检查点页数）。`v0.34.0` 由前缀缓存驱动状态对齐，`--mamba-cache-mode` 已废弃，传值也不起作用。`gdn_internal_prefill_checkpoints` 开启后还要计入沿途留档的页。

当混合模型把 `34` 层 KDA（`FP32` 递推 + `BF16` 卷积）、`12` 层稀疏 MLA 与 **MTP（多词预测投机草稿）** `1+3` 草稿装进同一个双机块池时，单请求净载荷 `18.2 MiB` 经页补齐、4 份投机页与 12 个块号独占放大至 `85.0 MiB` 页容量与 `95.6 MiB` 块号配额。拿 **`85.0 MiB` 的补齐页容量**与 MLA 逐 token 增长的载荷比较，两者在约 `6,827` token 时相等。低于这个长度，定长状态反而占用更多显存。三种口径与双机空闲组的计算见[GLM-5.3-Flash 分册一：34 层 KDA 线性注意力](glm-5-3-flash-attention-and-dsa.md#34-层-kda-线性注意力门控增量更新短卷积与定长状态账)。

## 算子分派与状态池工程边界核对

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **头数不能被 TP 整除** | 建层校验 `assert num_heads % tp_size == 0`（如 GDN `key_heads=16`、KDA `64` 头） | 启动期断言失败；TP 大小须同时整除 `key_heads` 与 `value_heads` |
| **抢占回收状态不可局部回退** | 显存池满触发请求抢占收回状态块号后，被覆盖的递推状态与短卷积无处恢复 | 恢复该请求时只能从头（或最近 `align` / Prefill 检查点）重扫整段提示词，开销高于逐词 KV |
| **投机解码显著放大线性状态页数** | 未启用 **RecoverSSM（状态空间模型单槽恢复机制）** 时，开启 $K$ 步投机需为每个候选步预留独立递推状态页（每层每请求 $1 + K$ 页）并多留 $K$ 格短卷积 | 高并发 + 投机下按 `MambaSpec` 实际页数重新核算块池并发上限（GLM 构造期另校验草稿数 $\le 7$、卷积宽 `4`） |
| **融合 Chunk 算子探测与回退边界** | `AscendGatedDeltaNetAttention` 在首层对 `torch_npu.npu_chunk_gated_delta_rule` 做烟雾探测（要求 $d_k = d_v = 128$、`Nv % Nk == 0` 等） | 探测失败自动回退 **Triton（Python 分块核函数编译器）** chunk 路径；排查长 Prefill 性能突降时优先核对日志是否触发回退 |
| **`[dv, dk]` 与 `[dk, dv]` 轴序混淆** | 当 $d_k = d_v = 128$ 时，缓存布局与分段算子输入若存在转置约定，张量形状数字完全相同 | 排查数值精度错乱或自研算子对接时必须核对各轴语义，不可只看 `shape` 数字相等 |

## 对照源码

### 怎么开

线性注意力由模型配置文件里的层类型名单直接决定（非外挂 CLI 开关）：`Qwen3-Next` 在 `Qwen3NextDecoderLayer` 中按 `linear_attention` / `full_attention` 构造（默认每 `4` 层排 `3` 层 GDN + `1` 层全注意力）[C9]；昇腾侧由 `AscendGatedDeltaNetAttention`（`attention/gdn.py`，310P 另走 `_310p/attention/gdn_310.py`[C22]）[C14] 接管算子分派。KDA 经 `ops/kda.py` 调用递推算子[C16]，投机元数据经 `attention/gdn_attn_builder.py` 传入[C20]。状态精度由 `--mamba-ssm-cache-dtype` 控制。

### 源码位置

- **机制论文出处**：核线性注意力结合律来自 Katharopoulos 等人[S1]；Delta 误差擦写与分块并行分别见 Schlag 等人与 Yang 等人[S2][S3]；标量遗忘门 GDN 见 Gated DeltaNet 论文[S4]；逐通道对角衰减 KDA、段长 `64` 与 `3:1` 混排比例见 Kimi Linear 论文[S5]。
- **上游 `vllm` 核心实现（`vllm@62d4bc3c`）**：固定斜率衰减、融合逐词递推与分块并行实现见 `lightning_attn.py` 与 `third_party/flash_linear_attention/ops/`（`fused_recurrent.py`、`chunk.py`）[C6][C7][C8]；`Qwen3-Next` 默认层排布与 `QwenGatedDeltaNetAttention` 门控见 `configs/qwen3_next.py`、`models/qwen3_next.py` 与 `qwen_gdn_linear_attn.py`[C10][C11]；双状态形状计算与 `MambaSpec` 页数界定见 `mamba_utils.py` 与 `kv_cache_interface.py`[C12][C13]。
- **昇腾 `vllm-ascend` 实现（`vllm-ascend@4fdaeb39`）**：`AscendGatedDeltaNetAttention` 融合探测、混合批次三路分流与逐词递推见 `attention/gdn.py`[C14][C21][C15]；KDA 共享算子封装、合并投影 `in_proj_qkvbfg_a` 与混合块长补丁见 `ops/kda.py`、`models/glm5next/kda.py` 与 `patch_mamba_config.py`[C16][C17][C18]。内部检查点要求 `MambaSpec` 提供 `num_prefill_checkpoint_blocks`[C13][C19]。
- **推导、示意与待核边界**：`2 × 2` 核线性算例与五步递推数字为教学示意设定[A]；`Qwen3-Next` 单层净状态 `48 KiB + 1,024 KiB = 1,072 KiB`（`TP=4` 每卡 `268 KiB`）为依据配置与 `MambaStateShapeCalculator` 的严格推导[D]；融合 `fla_npu` / `npu_chunk_gated_delta_rule` 与 Triton 回退路径在不同批大小和序列长度下的真实算子耗时需实机采集验证[I]。
