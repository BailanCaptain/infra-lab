---
id: rope
title: RoPE：用旋转编码位置，让位置影响只取决于相隔多远
type: concept
legacyAnchors:
  放到-glm-双机哪里本该转为什么没转: 标准主干走读qwen3-8b-的全维-128-维-rope
  复杂异构实战对照mla-解耦段与-glm-双机-nope: 标准主干走读qwen3-8b-的全维-128-维-rope
  异构位置编码分叉mla-解耦位置段与零维-nope: 标准主干走读qwen3-8b-的全维-128-维-rope
  常见误解: 旋转参数校验与长上下文边界核对
  生产边界与防坑速查表: 旋转参数校验与长上下文边界核对
summary: >-
  RoPE 在 q、k 点积前按各自位置编号旋转二维分量对；固定内容向量时，位置对点积的影响只取决于两者相隔多远，频率基数与 YaRN
  等缩放决定可覆盖的长度范围。本页结合标准主基线 Qwen3-8B（128 维全维旋转、rope_theta = 1,000,000）讲清旋转原理、写缓存边界与长上下文扩展。
aliases:
  - 旋转位置编码
  - 旋转位置嵌入
  - Rotary Position Embedding
  - rotary embedding
  - 位置编码
  - partial rotary
  - 部分旋转
  - rope_theta
  - 旋转基数
  - 频率基数
  - YaRN
  - NoPE
  - qk_rope_head_dim
  - 位置插值
  - position
chapters:
  - '01'
order: 60
sources:
  - 'https://arxiv.org/html/2104.09864v5'
  - 'https://arxiv.org/html/2309.00071v2'
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'vllm@ced6857a:vllm/model_executor/layers/rotary_embedding/__init__.py#L32-L71'
  - 'vllm@ced6857a:vllm/model_executor/layers/rotary_embedding/__init__.py#L240-L348'
  - 'vllm@ced6857a:vllm/model_executor/layers/rotary_embedding/base.py#L80-L103'
  - 'vllm@ced6857a:vllm/model_executor/layers/rotary_embedding/base.py#L203-L245'
  - 'vllm@ced6857a:vllm/model_executor/layers/rotary_embedding/common.py#L138-L180'
  - 'vllm@ced6857a:vllm/config/model.py#L2510-L2544'
  - 'vllm@ced6857a:vllm/model_executor/models/qwen3.py#L150-L170'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/rotary_embedding.py#L155-L185'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/rotary_embedding.py#L257-L426'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/rotary_embedding.py#L601-L740'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1324-L1335'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L852-L925'
  - 'raw:sha256-28929cb7b2a4745396c1f36957c5aaac5593597043f254cf6da2540d943f4ae9.md#L1-L556'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: attention-qkv
    kind: builds-on
    note: RoPE 改的是 q、k 点积打分这一步；打分、softmax、因果掩码本身在那一页
contradicts: []
updated: '2026-12-02'
origin: gap
rawSources:
  - >-
    raw/sha256-0eb270a31420ce82b08585d1565715149aeb5be0c7246312b0fc3c1e45e24ac8.md
  - >-
    raw/sha256-28929cb7b2a4745396c1f36957c5aaac5593597043f254cf6da2540d943f4ae9.md
---

## 注意力怎样知道两个 token 相隔多远？

在上一站 [attention 与 Q/K/V](attention-qkv.md#attention-怎么算跟着一个位置走一遍) 中，当前位置的查询向量 `q` 与历史位置的键向量 `k` 做点积（对应分量相乘再求和），用来决定从该位置读取多少信息。`q` 和 `k` 直接由各自位置的[隐藏向量](layers-and-hidden.md)投影得到，本身不含位置编号。固定两个词的 `q`、`k` 内容向量不变，无论它们紧挨着还是隔开一百格，原始点积都完全相同。

**RoPE（Rotary Position Embedding，旋转位置编码）**在点积前按各自的位置编号把 `q` 和 `k` 各转一个角度：固定 `q`、`k` 内容与旋转频率时，两者相乘后转角相减，位置对打分的影响只取决于它们相隔几个位置。

这一性质的前提是 `q` 和 `k` 采用相同的旋转频率与分量配对约定；内容向量本身仍直接参与点积，因此相同距离的不同词仍会得到不同分数。此外，RoPE 只改写这一步的打分表达式，整模型的最终输出还同时取决于因果掩码、历史范围与后续各层的计算，不能把输出简化成「只由距离决定」。

```wiki-diagram
file: rope
```

图只画 `q`、`k` 里的一对分量：两个数当成平面上的一支箭头，每前进一个位置转 20°。左边是旋转前，`q` 和 `k` 由各自 token 的内容算出，夹角 30°。中间 `k` 在位置 3、`q` 在位置 5，`k` 转 60°，`q` 转 100°，夹角变成 30° + 40° = 70°。右边两个位置都往后挪 100，两支箭头各多转 2000°，夹角仍是 70°。

点积等于两支箭头的长度相乘，再乘夹角的余弦。旋转不改长度，所以两组位置得到同一个分数：它只随位置差 2 变化，与位置本身是 5 还是 105 无关。旋转前的 30° 仍由内容决定，换一对 token，同样相隔 2 个位置也会得到不同分数。只有 `q` 和 `k` 旋转；`v`（值，被读走的内容）不转。

在 `v0.30.0` 主基线 **`Qwen3-8B`**（每头宽 `head_dim = 128`、旋转频率基数 `rope_theta = 1,000,000`）中，每层投影出 `q`、`k` 并完成逐头 QK-Norm（对每个头的 `q` 和 `k` 分别做均方根归一化）之后、进入注意力打分之前，会对全部 128 维（64 对半维分量）施加 RoPE 旋转。

## 为什么需要位置编码，代价在哪？

**attention 的打分公式里没有「位置」这一项。** 把历史里两个 token 对调，只要它们的向量不变，各自拿到的分数就不变，按分数加权得到的输出也不变。首次提出 RoPE 的 RoFormer 论文开篇就指出，自注意力结构本身对位置是无感的，必须另外把位置信息放进去。[因果掩码](attention-qkv.md#因果掩码限定每个位置能访问的历史)只规定一个位置能看哪些位置（自己和之前的），不告诉模型隔了多远；「我喜欢猫」和「猫喜欢我」用的是同一组词，意思却相反，靠的就是先后位置。

早期做法是**绝对位置编码**：给每个位置准备一条位置向量，加到词向量上再送进模型。RoPE 换了一种做法：不加向量，而是**乘上一个旋转**。每条 `q`、`k` 按自己的绝对位置编号转，点积里却只剩两者的位置差，所以它同时带有绝对位置和相对位置的性质。论文还分析了「远程衰减」：把点积上界拆成内容因子和频率求和因子，后者在默认频率下呈现长距离衰减趋势。这个因子仍会振荡，不能理解为距离每增加一步，上界就必然下降；实际注意力分数更不保证远处一定小。

代价分三处：

- **计算。** 每层给 `q`、`k` 中参与旋转的分量各做一次逐元素的乘加，没有要学习的权重。
- **显存。** 一张按位置预先算好的 `cos`、`sin` 表；频率固定时，`K` 以转好的值写进 [KV cache](kv-cache.md)（键值缓存：把历史位置算好的 `k`、`v` 存起来，后面的 token 直接读，不再重算），以后不必再转。若扩展方法会随长度改变频率，历史 `K` 的缓存处理也须与之配套，不能直接复用旧角度。
- **长度。** 训练时没见过的位置可能转出没见过的角度，模型未必会用；想跑更长，需要评估下文的频率缩放、是否续训以及实际长文本质量。

对多头潜注意力 [MLA](mla.md#rope-为什么要另存一段)（Multi-head Latent Attention：缓存里只存压缩潜向量 `c_KV` 与解耦键位置向量 `k_pe`，解码时靠矩阵吸收直接在潜空间打分、免去逐头显式解压）还有一笔额外代价：旋转矩阵随位置变化，夹在 `q` 的投影和 `k` 的上投影矩阵之间，两者无法提前合并。因此常规 MLA 让 RoPE 只作用在单独留出的一小段解耦位置向量 `q_pe`/`k_pe` 上，缓存中仅将已旋转的 `k_pe`（不存 `q_pe`）与潜向量 `c_KV` 并排写入；部分异构混合模型（如后文提到的 `GLM-5.3-Flash`）则直接设为 0 维无旋转（NoPE，No Position Embedding）。

几个容易混在一起的「位置」：

| 概念 | 回答的问题 |
|---|---|
| 位置编号 | 这个 token 在本请求里排第几，从 0 起 |
| 因果掩码 | 这个位置能看哪些位置 |
| [block table](block-table.md) | 这个位置的 KV 存在缓存池的哪一块物理页 |
| RoPE | 两个位置相隔多远怎样进入分数 |

## 一条高维向量怎样转：拆成许多二维分量对

图里只转了一个平面。真实的 `q`、`k` 有几十到几百维，RoPE 把其中参与旋转的 $d_r$ 维（须为偶数）两两配成 $d_r/2$ 对，每一对 $(x_1, x_2)$ 在位置 $p$ 转过角度 $p\cdot\omega_i$（$i$ 为分量对编号）：

$$x_1' = x_1\cos(p\omega_i) - x_2\sin(p\omega_i), \qquad x_2' = x_1\sin(p\omega_i) + x_2\cos(p\omega_i)$$

工程上不做块对角矩阵乘，而是预先算好每个位置、每一对的 `cos/sin` 表，前向直接按 `[x_1, x_2] ⊙ cos + [-x_2, x_1] ⊙ sin` 做两次逐元素乘加。同时，一个高维头怎样把相邻或半区分量配对、不同对怎样按「秒针到时针」的多频转速分工、以及部分旋转（`partial_rotary_factor < 1`）如何让尾部维度原样旁路直通，一目了然落在下面这张三合一结构图里：

```wiki-diagram
file: rope-fig-pairing-freq-partial
```

**三处结构细节对照上图核清：**

1. **两种配对布局（训练定死，推理绝不能互换）**：以参与旋转的 4 个分量为例，原论文采用**相邻配对**（GPT-J 风格，`(x₀, x₁)/(x₂, x₃)`，`is_neox_style = False`）；`Qwen3` 等主流模型采用**前后半区配对**（GPT-NeoX 风格，`(x₀, x₂)/(x₁, x₃)`，`is_neox_style = True`）。两者数学性质相同，但权重排布与之绑定，vLLM 通过布尔开关选择。
2. **多频转速（快对像秒针、慢对像时针）**：论文取 $\omega_i = \theta^{-2i/d_r}$（$i = 0 \dots d_r/2 - 1$，$\theta$ 即配置里的 `rope_theta`，缺省为 `10000`）。以 $d_r = 8, \theta = 10000$ 为例：第 0 对 $\omega_0 = 1$（约 `6.3` 位置一圈），第 1–3 对依次慢 10 倍为 `0.1`（`≈ 63`）、`0.01`（`≈ 628`）与 `0.001`（`≈ 6,283` 位置一圈）。调大 `rope_theta` 会让慢对转得更慢、单圈覆盖更长上下文。
3. **部分旋转（partial rotary）**：允许只转头里的前 $d_r$ 维（按 `(0, 1]` 比例或指定维数截取，如 8 维头只转前 4 维），其余维度原样直通再拼回，`q`、`k` 同步处理。

## 为什么点积里只剩位置差？

下面把首图的旋转与点积一次算清（示意设定：单位长度箭头每位置转 $20^\circ \approx 0.35\text{ rad}$；旋转前 `k` 指向 $20^\circ$ 即 $(0.940, 0.342)$、`q` 指向 $50^\circ$ 即 $(0.643, 0.766)$，内容夹角 $30^\circ$，保留三位小数）：

- **单次旋转核验（`k` 在位置 3 转 $60^\circ$）**：$\cos 60^\circ = 0.500,\; \sin 60^\circ = 0.866$。按逐元素写法，`[0.940, 0.342] ⊙ 0.500 + [-0.342, 0.940] ⊙ 0.866 = (0.470 - 0.296,\; 0.171 + 0.814) = (0.174, 0.985)`，正好等于 $(\cos 80^\circ, \sin 80^\circ)$，模长保持 $\sqrt{0.174^2 + 0.985^2} \approx 1.00$。同理 `q` 在位置 5 转 $5 \times 20^\circ = 100^\circ$ 指向 $150^\circ$，得 $(-0.866, 0.500)$。
- **整体平移 100 格再算点积**：`k` 到位置 103 转 $2{,}060^\circ$（5 整圈余 $260^\circ$，停在 $280^\circ$），`q` 到位置 105 转 $2{,}100^\circ$（5 整圈余 $300^\circ$，停在 $350^\circ$）。三组场景点积对照如下：

| 场景 | `k` 与 `q` 分量 | 点积算式 | 结果与夹角 |
| --- | --- | --- | --- |
| 旋转前 | $k=(0.940,\; 0.342)$，$q=(0.643,\; 0.766)$ | $0.940 \times 0.643 + 0.342 \times 0.766 = 0.604 + 0.262$ | **$0.866$**（夹角 $30^\circ$，$\cos 30^\circ = 0.866$） |
| `k` 在 3、`q` 在 5 | $k=(0.174,\; 0.985)$，$q=(-0.866,\; 0.500)$ | $0.174 \times (-0.866) + 0.985 \times 0.500 = -0.151 + 0.493$ | **$0.342$**（夹角 $70^\circ$，$\cos 70^\circ = 0.342$） |
| `k` 在 103、`q` 在 105 | $k=(0.174,\; -0.985)$，$q=(0.985,\; -0.174)$ | $0.174 \times 0.985 + (-0.985) \times (-0.174) = 0.171 + 0.171$ | **$0.342$**（夹角仍为 $70^\circ$） |

可见旋转只改方向、不改模长：两个位置同时平移 100 格，分量数值全变，点积仍精确守恒于 `0.342`（固定内容向量、频率与配对约定不变）。原因在于旋转矩阵满足正交可逆 $R(p)^\top = R(-p)$ 且连转角度相加，故位置 $p$ 的 `q` 与位置 $r$ 的 `k` 做点积只剩相对位置差 $r - p$：

$$(R(p)q)^\top (R(r)k) = q^\top R(p)^\top R(r) k = q^\top R(r - p) k$$

右边只含 $r - p$。按分量对拆开看更直观：记第 $i$ 对的原始有向夹角为 $\Delta\phi_i = \arg q_i - \arg k_i$，则该对的点积贡献等于两段箭头的长度相乘，再乘 $\cos(\Delta\phi_i + (p - r)\cdot\omega_i)$；首图里 $q$ 在 $50^\circ$、$k$ 在 $20^\circ$，有向角 $\Delta\phi = 50^\circ - 20^\circ = +30^\circ$，$p - r = 5 - 3 = 2$，正是 $1 \times 1 \times \cos(30^\circ + 2 \times 20^\circ) = \cos 70^\circ = 0.342$。内容有向夹角 $\Delta\phi_i$ 由 `q`、`k` 本身的数值决定，位置只通过 $p - r$ 进入。

这个等式有三条边界：

- **内容依赖保留。** 相同距离上的不同内容，仍可以得到不同分数；RoPE 只是把距离写进了分数，没有让距离取代内容。
- **只管打分这一步。** 旋转保持每对分量的长度，但这不等于整个模型的输出、语义或长文本质量不受位置影响；因果掩码、内容表示和其他层的计算都会影响结果。
- **不限于 softmax attention。** [线性注意力](linear-attention.md)（linear attention）不对分数做 softmax，而是先把 `q`、`k` 各过一个只输出非负数的函数再相乘，把历史累加进定长状态，权重再除以总和（分母）归一化。RoFormer 论文第 3.3 节给出的用法是：旋转只乘在分子里过了非负函数之后的 `q`、`k` 上，分母不转——因为转过之后的点积可能是负数，分母若跟着转可能相加为 0 导致除以零。

## 频率基数与长上下文：YaRN 这类方法改的是什么？

模型训练时只见过一定长度以内的位置。超过这个长度，慢的那几对分量（转一圈要走的位置数比训练长度还多）可能转到训练中从未出现的角度，质量可能下降。长上下文扩展方法会改写「位置 → 角度」的对照关系，减少直接外推带来的问题；是否需要续训取决于方法和目标质量（YaRN 论文既讨论配合续训的位置插值 PI，也报告 NTK-aware、Dynamic NTK 与 YaRN 在不续训条件下的扩展结果）。几种方法的区别如下：

| 方法 | 改了什么 |
|---|---|
| **PI**（Position Interpolation，位置插值） | 把位置编号按比例 $s$ 整体压缩，把长序列挤回训练长度 |
| **NTK-aware**（神经正切核感知基数缩放） | 不压位置编号，直接调大频率基数 $\theta$，把压缩分摊到各对分量 |
| **NTK-by-parts**（分频段缩放） | 一圈远短于训练长度的快对不动，一圈超过训练长度的慢对插值，中间平滑过渡 |
| **YaRN**（Yet another RoPE extensioN） | NTK-by-parts 再加注意力温度缩放；论文对 LLaMA/Llama 2 推荐 `q`、`k` 同乘 $0.1\ln(s) + 1$ |

沿用上文 $d_r = 8$、基数 `10000` 的示意配置算一次：设模型训练时最长见过 `4,096` 个位置，现在想把长度翻倍（$s = 2$），让相隔 `6,000` 个位置的两个 token 也能正常打分：

$$\theta_{\text{NTK}} = 10000 \times 2^{8/6} \approx 25{,}198, \qquad t_{\text{YaRN}} = 0.1 \ln s + 1 = 0.1 \ln 2 + 1 \approx 1.07$$

| 扩展方法（训练长 `4,096`，相隔 `6,000`，$s = 2$） | 关键分量对转角 / 转速算式 | 结果与含义 |
| --- | --- | --- |
| 训练内基准（快对：第 0 对） | $4{,}096 \times 1 \div 2\pi \approx 652\text{ 圈}$ | $0$ 到 $2\pi$ 的角度早已遍历 |
| 训练内基准（慢对：第 3 对） | $4{,}096 \times 0.001 \approx 4.1\text{ 弧度}$ | 不到一圈（$2\pi \approx 6.283$），$4.1\text{–}6.283$ 弧度未见过 |
| 直接外推（不缩放） | 第 3 对：$6{,}000 \times 0.001 = 6.0\text{ 弧度}$ | 落入训练未见区间 |
| **PI（位置插值）** | 相隔压成 $6{,}000 \div 2 = 3{,}000$；第 3 对 $3.0\text{ 弧度} \le 4.1$ | 慢对安全，但第 0 对相邻差减半为 $0.5$ 弧度 |
| **NTK-aware** | 新基数 $\approx 25{,}198$；第 3 对转速 $0.0005$，转角 $3.0\text{ 弧度}$ | 第 0 对转速 $1$ 不变；第 1、2 对分别慢 $1.26$ 倍、$1.59$ 倍 |
| **YaRN 温度系数** | $0.1 \times \ln 2 + 1$ | $\approx \mathbf{1.07}$（直接并入 `cos`/`sin` 缩放表） |

PI 把所有分量对一起压：慢对落回见过的范围，快对分辨相邻位置的本事也跟着减半。NTK-aware 改基数，最快的一对不动，最慢的一对正好慢 $s$ 倍。NTK-by-parts 再按圈数阈值细分（如论文示例 $\alpha=1, \beta=32$）：第 0、1 对不动，第 3 对照 PI 插值，第 2 对平滑过渡。YaRN 的温度也直接乘进 `cos`、`sin` 表实现，不必改注意力核代码（论文报告比此前方法少用约 10 倍续训 token 与 2.5 倍步数）。下图把三种缩放曲线与 NeoX / GPT-J 配对布局、多模态 M-RoPE 及零维 NoPE 边界放在同一张图里对照：

```wiki-diagram
file: rope-fig-scaling-and-mrope
```

在 vLLM 里，这些参数由模型配置的 `rope_parameters` 读取，同时推导允许的最大上下文长度（如 YaRN 按原始训练长度乘缩放倍数）。部署指定的 `--max-model-len` 超出推导上限且无独立 `model_max_length` 放行时会直接报错（同时设备显存也须装得下对应长度的 KV cache）；虽然环境变量 `VLLM_ALLOW_LONG_MAX_MODEL_LEN=1` 可强制放行，但官方警告 RoPE 超限可能产出 `NaN`（非数数值异常），绝不能把放行当成效果保证。

## 在推理引擎里，旋转发生在哪一步？

对一个使用固定频率 RoPE 的普通 attention 层，单步前向按三步衔接：

1. **位置编号在进层之前就算好。** 准备本步输入时，Model Runner（vLLM 在每张加速卡上组装输入张量并驱动模型前向的执行层）为每个 token 算出绝对位置编号：`本请求已算 token 数 + 本步内序号`。沿用第一幕的小词表请求「我喜欢 → 猫」：第 1 轮 Prefill 处理「我」「喜欢」时位置编号是 `0, 1`；第 2 轮 Decode 送入新词「猫」时位置编号是 `2`。
2. **投影出 `q`、`k`、`v`（并完成可选 QK-Norm）之后旋转 `q` 和 `k`。** 按位置编号从预计算 `cos`/`sin` 表取行，只转参与旋转的维度，`v` 保持原样。
3. **把转好的 `k` 写进 KV cache，再打分。** 缓存里存的是已经按各自位置旋转过的 `k`；后续 Decode 每步只旋转新 token 的 `q` 和 `k`，历史 `k` 直接从缓存读取复用，无需随生成推进重复旋转。

位置编号和缓存物理地址是两回事：位置编号记录 token 在逻辑序列里排第几，[block table](block-table.md)（块表）记录它的 KV 存在哪一块显存物理页。同一逻辑位置的缓存搬到别的物理块，其 RoPE 位置不变；多条请求并发时各自从位置 `0` 起算，互不干扰。

在昇腾上，vLLM 的通用旋转模块——包括基础 RoPE、YaRN 缩放、DeepSeek 式缩放、Gemma4 零填充旋转与[多模态 M-RoPE](multimodal-inference.md#m-rope怎样把二维空间与视频时间编进注意力旋转角)（按时间 `T`、图像高度 `H`、宽度 `W` 三轴切分旋转通道，昇腾侧经 `AscendMRotaryEmbedding` 调用 `triton_mrope` 三轴旋转内核）——在 `vllm-ascend` 启动时统一替换为 Ascend 子类并调用 NPU 旋转算子，数学定义保持不变。

## 标准主干走读：Qwen3-8B 的全维 128 维 RoPE

在全站 `v0.30.0` 标准主基线下，**`Qwen3-8B`** 全 `36` 层同构，走最标准的全维 RoPE 路径：无部分旋转截断（`partial_rotary_factor = 1`），无默认 YaRN 缩放，依靠大频率基数 `rope_theta = 1,000,000` 支撑原生 `32,768` 上下文。`config.json` 里的 `max_position_embeddings = 40,960` 是为输入加输出预留的上限配置值（不等同于原生训练长度）；超过 `32,768` 的超长场景可按需配合 YaRN 扩展至 `131,072`（交互演示见[模型探索 3D 第 6 步：RoPE 旋转位置编码](#/model?view=play&step=6)）。

- **执行顺序（逐头 QK-Norm 严格在 RoPE 之前）**：单卡 `TP=1`、本步 $T$ 个 token 经 `qkv_proj` 得到 `q [T, 32, 128]`、`k [T, 8, 128]`、`v [T, 8, 128]` 后，先对每个 `128` 维头独立执行 `q_norm` 与 `k_norm`（`eps = 1e-6` 的 RMSNorm），**再**对归一化后的 `q`、`k` 施加全维 `128` 维 RoPE，`v` 保持不转；随后把已旋转的 `k` 与原样 `v` 写入 KV cache。
- **半维配对与转速（64 对 `[-x_2, x_1]`）**：`Qwen3-8B` 采用 GPT-NeoX 前后半区配对（`is_neox_style = True`），把每个头的 `128` 维拆成前半 `x_1`（前 64 维）与后半 `x_2`（后 64 维）共 `64` 对。第 0 对转速 $\omega_0 = 1\text{ rad/位置}$（约 `6.3` 位置一圈），最慢的第 63 对转速 $\omega_{63} = (10^6)^{-126/128} \approx 1.24 \times 10^{-6}\text{ rad/位置}$（转满一圈约 `506` 万位置）。

| `Qwen3-8B` 单层 RoPE 关键步骤（`TP=1`，本步 $T$ 个 token） | 张量形状 | 说明 |
| --- | --- | --- |
| `qkv_proj` 拆出 `q` / `k` / `v` | `q [T, 32, 128]`、`k/v [T, 8, 128]` | GQA `32Q : 8KV`，头宽 $d_h = 128$ |
| 逐头 QK-Norm（`q_norm` / `k_norm`） | 形状不变 | 在 RoPE 之前对每条 128 维头独立做 RMSNorm |
| 全维 128 维 RoPE（64 对半维旋转） | `q [T, 32, 128]`、`k [T, 8, 128]` | `rope_theta = 1,000,000`，`is_neox_style = True`，`v` 不转 |
| 写 KV cache 与 GQA 打分 | 缓存每层存旋转后 `k` 与原样 `v` | 后续 Decode 直接复用已旋转历史 `k` |

对于采用多头潜注意力（[MLA](mla.md#rope-为什么要另存一段)）的模型，常规方案会把每个头拆成不旋转的内容段（提前做矩阵吸收）与独立旋转的位置段 `q_pe`/`k_pe`；而以 `GLM-5.3-Flash` 为代表的异构混合架构则进一步把位置段设为 `0` 维彻底不转（零维 NoPE），改由因果掩码、KDA 因果短卷积/递推与索引器池内槽位偏置提供词序感——该完整异构案例已归档至[GLM-5.3-Flash 分册一：稀疏 MLA 与零维 NoPE](glm-5-3-flash-attention-and-dsa.md#稀疏-mla-与零维-nope潜向量压缩矩阵吸收与非-gqa-路线)。

理清 `q` 和 `k` 怎样带上相对位置信息后，回到 `Qwen3-8B` 单层形状里最醒目的比例——为什么 `q` 有 `32` 个头、`k` 和 `v` 却只有 `8` 个头？下一站 [GQA](gqa.md) 拆清这 `4:1` 分组共读到底省下什么、又在哪里触及多卡复制拐点。

## 旋转参数校验与长上下文边界核对

在生产环境调整 RoPE 频率基数、长上下文缩放或升级昇腾旋转算子路径时，以下五类约束最容易触发启动拦截或精度漂移：

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **`partial_rotary_factor` 越界或未知 `rope_type`** | `get_rope` 要求 `partial_rotary_factor` 位于 `(0.0, 1.0]`，`rope_type` 须在支持列表内（如 `default`/`linear`/`dynamic`/`yarn`/`deepseek_yarn`） | 启动建层抛 `ValueError`；通过 `--hf-overrides` 改长上下文缩放前务必核对字段名与合法枚举 |
| **`--max-model-len` 超出 RoPE 推导上限** | 启动长度大于配置（及缩放倍数）推导上限，且无独立 `model_max_length` 放行 | 引擎校验直接拒绝启动；设 `VLLM_ALLOW_LONG_MAX_MODEL_LEN=1` 虽可绕过但存在 `NaN` 与长文劣化风险，须实测验证 |
| **相邻配对（`is_neox_style=False`）硬件算子分派** | 昇腾按硬件能力 `FUSED_ROTARY_MUL_INTERLEAVE` 分派交错旋转实现 | 严禁把 NeoX 半区配对套给 GPT-J/交错布局权重，排查精度异常时先核对 `is_neox_style` |
| **动态频率扩展与历史 KV 缓存复用冲突** | 固定频率下历史 `k` 旋转后即可写入 KV cache 长期复用；若扩展策略随总长度动态改变频率，旧角度失效 | 切换动态缩放策略时须确认引擎缓存复用逻辑与位置重算边界，不可默认旧缓存永远有效 |
| **二级休眠（`Sleep Level 2`）唤醒与静态图（`ACLGraph`）地址稳定** | MLA 与稀疏融合注意力（SFA）派生的 `cos`/`sin` 登记为非持久模块缓冲（`persistent=False` buffer），确保二级休眠显存卸载时的主机备份可见，且昇腾静态计算图（ACLGraph）捕获的张量地址不变 | 定制 RoPE 缓存切勿用普通 Python 全局裸张量绕过模块 buffer 登记，以免休眠唤醒或静态图重放失效 |

## 对照源码

### 怎么开

RoPE 是模型架构固有组件，由 Hugging Face 模型配置的 `rope_parameters`（`rope_theta`、`rope_type`、`factor`、`original_max_position_embeddings`、`partial_rotary_factor`）决定，缺省基数 `10000`、类型 `default`、比例 `1.0`；需调整长上下文缩放时可通过 `--hf-overrides` 传入合法配置，并通过 `--max-model-len` 控制服务上限。

### 源码位置

- **论文与模型配置**：RoPE 二维旋转公式、相对位置性质、远程衰减与线性注意力用法见 RoFormer 论文 [S1]；PI / NTK-aware / NTK-by-parts / YaRN 温度公式与续训收益见 YaRN 论文 [S2]；`Qwen3-8B` 全维 128 维与 `rope_theta = 1,000,000` 见官方配置 [S3]，离线核验快照见 [S16]。
- **上游 `vllm` 核心实现（`vllm@ced6857a`）**：`get_rope` 参数校验与缩放类型分派见 `rotary_embedding/__init__.py#L32-L71, #L240-L348` [C4][C5]；`inv_freq`、`cos_sin_cache` 预计算与部分旋转前向见 `base.py#L80-L103, #L203-L245` [C6][C7]；NeoX 与 GPT-J 双配对见 `common.py#L138-L180` [C8]；`Qwen3Attention` 先 QK-Norm 后 RoPE 见 `qwen3.py#L150-L170` [C10]；`max_model_len` 推导校验与 `VLLM_ALLOW_LONG_MAX_MODEL_LEN` 见 `config/model.py#L2510-L2544` [C9]。
- **昇腾 `vllm-ascend` 实现（`vllm-ascend@c09d3e20`）**：启动期替换 5 类 Ascend 旋转子类见 `utils.py#L852-L925` [C15]；派生 `cos`/`sin` 非持久 buffer 登记、各类旋转算子及 `FUSED_ROTARY_MUL_INTERLEAVE` 分派见 `ops/rotary_embedding.py#L155-L185, #L257-L426, #L601-L740` [C11][C12][C13]；`positions` 位置编号构造见 `worker/model_runner_v1.py#L1324-L1335` [C14]（四版本 MRV2 迁移与行号对照见上方版本切片）。
- **推导、示意与待核边界**：每位置 `20°` 平面旋转、$d_r=8$ 多频表与 $s=2$ 缩放演算为教学示意设定 [A]；`Qwen3-8B` 64 对半维配对、$\omega_{63} \approx 1.24 \times 10^{-6}\text{ rad/位置}$ 与 $R(p)^\top R(r)=R(r-p)$ 为严格代数推导（仅表达理想实数等式，不保证有限精度逐位一致）[D]。待核：不同批大小下 NPU 旋转算子的实机耗时及超长上下文实际质量需结合目标硬件与评测集实测。
