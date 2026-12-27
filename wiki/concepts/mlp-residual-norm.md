---
id: mlp-residual-norm
title: MLP、residual 与 RMSNorm：一个子层怎样更新 hidden
type: concept
legacyAnchors:
  到-glm-双机r1-的一个-token-怎样走过这三件东西: 边界与架构变体限幅-swiglu多流残差-mhc-与稀疏专家
  复杂异构实战对照glm-双机-mhc-四流残差与限幅-swiglu: 边界与架构变体限幅-swiglu多流残差-mhc-与稀疏专家
  多流残差扩展mhc-四流混合与限幅-swiglu: 边界与架构变体限幅-swiglu多流残差-mhc-与稀疏专家
  哪几层和一般走法不一样: 边界与架构变体限幅-swiglu多流残差-mhc-与稀疏专家
  常见误解: 算子融合注册与并行切分边界核对
  生产边界与防坑速查表: 算子融合注册与并行切分边界核对
summary: >-
  以单条残差连接、Pre-RMSNorm 与 SwiGLU 为主线，讲清「旁路保留输入 + 支路计算改变量 + 两路相加」。本页先用 2→4→2
  手算建立直觉，再在标准主基线 Qwen3-8B（eps=1e-6、4096 → 12288 → 4096 无偏置 SwiGLU）中用交互 3D 走通全链路，最后对照
  LayerNorm/Post-Norm 与异构架构变体。
aliases:
  - MLP
  - FFN
  - 前馈网络
  - 前馈
  - 残差
  - residual
  - 残差连接
  - 归一化
  - LayerNorm
  - RMSNorm
  - 均方根归一化
  - Pre-Norm
  - post-norm
  - SwiGLU
  - SiLU
  - 门控前馈
  - 门控 MLP
  - swiglu_limit
  - 限幅
  - 中间宽度
  - intermediate_size
  - gate_up_proj
  - gate_up
  - down_proj
  - input_layernorm
  - post_attention_layernorm
  - down-projection
  - qk-norm
  - Q/K Norm
  - QK归一化
chapters:
  - '01'
order: 80
sources:
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'https://arxiv.org/abs/1512.03385'
  - 'https://arxiv.org/abs/1706.03762'
  - 'https://arxiv.org/abs/2002.04745'
  - 'https://arxiv.org/abs/1910.07467'
  - 'https://arxiv.org/abs/2002.05202'
  - 'vllm@ced6857a:vllm/model_executor/models/qwen3.py#L65-L250'
  - 'vllm@ced6857a:vllm/model_executor/models/qwen2.py#L81-L120'
  - 'vllm@ced6857a:vllm/model_executor/layers/layernorm.py#L37-L115'
  - 'vllm@ced6857a:vllm/model_executor/layers/activation.py#L116-L240'
  - 'vllm@ced6857a:vllm/model_executor/models/gpt2.py#L155-L250'
  - 'vllm@ced6857a:vllm/model_executor/models/opt.py#L140-L200'
  - 'vllm@ced6857a:vllm/model_executor/custom_op.py#L84-L185'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/layernorm.py#L47-L125'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/activation.py#L22-L55'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L865-L895'
  - >-
    raw:sha256-4ab7e73c387e02fa495bfbe220b05cd5f6cc95516c5ddbc1ec4aa358c22ff820.md#L1-L859
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: matmul-and-weights
    kind: builds-on
    note: gate、up、down 三个投影怎样做矩阵乘、为什么去掉偏置以及多卡切分规则
  - to: embedding
    kind: builds-on
    note: 嵌入表查出的初始隐藏向量沿着残差流进入各层的归一化与前馈子层
  - to: attention-qkv
    kind: builds-on
    note: 注意力子层在跨位置汇总前文后，与本页的 MLP 子层共享同一套 Pre-RMSNorm 与残差加回骨架
contradicts: []
updated: '2026-12-02'
origin: gap
rawSources:
  - >-
    raw/sha256-453fdb48c994a96c6b4491804bc60fc5843f28e98d22cbbc3104e5f675b3ed30.md
  - >-
    raw/sha256-4ab7e73c387e02fa495bfbe220b05cd5f6cc95516c5ddbc1ec4aa358c22ff820.md
  - >-
    raw/sha256-893cf753fd3eee39fe5fdc4f2aa6b2c8c385f9f6fa98ce035b2ce514a432809d.md
---

## 一个子层怎样更新 hidden，又不丢掉原来的输入？

紧接前文[注意力与 Q/K/V](attention-qkv.md)与 [GQA](gqa.md)：注意力已经让当前位置从前文取回所需信息，接下来即使不再看别的位置，模型还要把这一行隐藏向量（**hidden**，宽度记作 $H$，见[层与隐藏表示](layers-and-hidden.md)）进一步加工出更抽象的特征。

在 `Qwen3-8B` 的一层里，注意力与前馈网络（**MLP**，也叫 FFN）各有一条独立的残差旁路：两条支路都在入口先做归一化稳住数值尺度，由支路算出改变量，再把改变量加回原输入，避免连叠几十层后早期信息丢失或幅值漂移。区别在于，注意力跨位置搬运信息，MLP 只在每个位置内部做「升宽 → 非线性筛选 → 降回原宽」的变换。下图以 MLP 子层为例拆开这三步：

```wiki-diagram
file: mlp-residual-layer
```

顺着图看三步：

1. **分两路。** 上面的 residual 旁路不乘任何权重，输入 $x$ 原样走到出口。下面的支路才做计算，而且只在支路入口做 RMSNorm；旁路上的 $x$ 不被归一化。这种把归一化放在支路入口的排法叫 **pre-norm**。
2. **支路算改变量。** `gate`（门控）和 `up`（内容升维）两个投影把 $H$ 维升到更宽的中间维度 $F$；`gate` 这一路过 **SiLU**（一种平滑的非线性激活函数），再和 `up` 逐元素相乘；`down`（降维）投影把结果降回 $H$ 维，得到改变量 $\Delta$。
3. **相加。** $y = x + \Delta$。两路逐元素相加要求形状完全一致，所以支路最后一定回到 $H$ 维。

MLP 对每个位置各算一遍，所有位置共用同一套权重，位置之间不交换信息；在位置之间搬运信息是注意力子层的工作。MLP 的输入已经带着注意力汇总来的上下文，所以它加工的是「这个位置在上下文里的表示」。一层 Transformer 由两个这样的子层串成：先注意力子层，再 MLP 子层，两段共用同一套「旁路 + 入口归一化 + 支路计算 + 出口相加」骨架。

## 为什么要这条旁路和归一化，代价在哪？

**旁路让几十上百层的深网络训得动，归一化让每个子层看到的输入尺度稳定；两者在推理时只花很少的计算，但都是模型结构本身，删不掉。**

### 残差连接保留一条输入路径

单条残差流的 pre-norm 子层写成 **$Y = X + F(\text{Norm}(X))$**：$F$ 是注意力或 MLP，$\text{Norm}$ 是归一化（`Qwen3-8B` 用 RMSNorm，GPT-2 用 LayerNorm），$X$ 同时沿旁路直接参与出口相加。

- **为什么深网络需要它。** ResNet（残差网络）的研究发现，没有旁路时一味加深网络，连训练误差都会变高——不是过拟合，而是深层本身难以优化。改成让每层只学「在输入上改多少」（$F(x) = \text{目标} - x$），再把输入加回来，几十上百层也能稳定训练。从梯度（训练时从输出反向传回前层、指示权重修改方向的信号）看，$Y = X + F(N(X))$ 对 $X$ 的雅可比导数是 $I + J_F(N(X))\,J_N(X)$（单位矩阵 + 经归一化复合后的支路导数），单位矩阵那一项让梯度可以绕过重重权重直传前层。
- **为什么推理时不能去掉。** 每个子层训练出来的就是「改变量」，不是一份完整的新表示。拿掉加法，子层输出就不再是训练时的函数，结果会彻底出错。residual 和训练期临时启用的 dropout（随机丢弃部分神经元防过拟合）不同，它是推理期也必须执行的计算结构。
- **边界与代价。** 相加要求两路同宽，因此支路末尾必须压回 $H$ 维；加法本身不限制改变量大小，下一层拿到的是相加后的 $y$，而不是一成不变的原始输入。单条残差每个子层只多一次逐元素加法，以及在支路计算期间暂存一份 $x$（每位置 $H$ 个数），相对 MLP 矩阵乘开销极小。

### RMSNorm 怎样调整向量尺度

**RMSNorm（Root Mean Square Layer Normalization，均方根归一化）把单个位置的 $H$ 维向量除以自身的均方根，再逐维乘可学习增益 $\gamma$；与 LayerNorm 的核心区别是省去了「减均值」的中心化步骤。** 下面展示主流无偏移写法，是否另带偏移由具体模型实现决定。

层层把改变量加到残差流上，向量幅值会随深度漂移；归一化让每个子层入口看到的输入落在可控尺度上。LayerNorm 对同一位置各维先减均值、再除以标准差、再乘 $\gamma$ 加偏移；RMSNorm 认为真正起稳定作用的是按幅值缩放而非减均值，于是去掉中心化，只按均方根缩放——在多种模型上效果与 LayerNorm 相当且少做一次均值归约。对单位置向量 $x \in \mathbb{R}^{H}$：

$$r = \sqrt{\frac{1}{H}\sum_{i=0}^{H-1} x_i^2 + \varepsilon}, \qquad y_i = \gamma_i \cdot \frac{x_i}{r}$$

其中 $\varepsilon$ 是极小常数，防止全零向量导致分母为零。这个运算**只在同一个位置的 $H$ 维内部求平方均值**，绝不跨 token 求平均，输出形状不变；所有维除以同一个 $r$ 保留了各维相对比例，而 $\gamma$ 每维各学一个。拿二维示意向量 $x = [3, 4]$ 对照两者（取 $\gamma = 1$、偏移与 $\varepsilon$ 为 $0$）：

| 归一化方式（示意：$x = [3, 4]$，$\gamma = 1, \varepsilon = 0$） | 统计量计算 | 逐维输出 |
| --- | --- | --- |
| **RMSNorm** | 均方根 $r = \sqrt{(3^2 + 4^2) \div 2} = \sqrt{12.5} \approx 3.536$ | $[3 \div 3.536,\; 4 \div 3.536] \approx$ **`[0.849, 1.131]`** |
| **LayerNorm** | 均值 $\mu = 3.5$；标准差 $\sigma = 0.5$ | $[(3 - 3.5) \div 0.5,\; (4 - 3.5) \div 0.5] =$ **`[-1, 1]`** |

RMSNorm 的输出仍保持 `3 : 4` 的射线方向，只把均方根拉到 `1`；LayerNorm 扣掉均值 `3.5` 后被平移到 `[-1, 1]`。下图把这三处核心几何与结构对照收在一张画布上：左栏看 RMSNorm 与 LayerNorm 的二维向量变化，中栏看 Pre-Norm 与 Post-Norm 的残差轨位置，右栏看 `Qwen3-8B` 的逐头 Q/K Norm 与共享增益顺序：

```wiki-diagram
file: mlp-fig-norm-placement-and-qknorm
```

### 归一化为什么放在支路入口

**pre-norm 只归一化支路输入，旁路从头到尾保持恒等；原始 Transformer 则把归一化放在相加之后，叫 post-norm。**

原始 Transformer 的子层写成 $\text{Norm}(x + F(x))$：先相加，再对和做归一化。理论与实验分析显示，post-norm 靠近输出层的梯度偏大，直接用大学习率容易不稳定（学习率「预热」指训练初期先小步更新再逐步增大）；在指定翻译与 BERT（双向编码器预训练模型）实验中改用 pre-norm（$x + F(\text{Norm}(x))$）可省去预热并稳定训练（不过使用 RAdam［自适应修正动量优化器］时 post-norm 也能不预热收敛，不能把预热说成仅由归一化位置决定的必要条件）。此外，pre-norm 只决定归一化的**位置**，不绑定 RMSNorm 还是 LayerNorm：

| 比较项 | post-norm（原始 Transformer / 部分 OPT 早期开源自回归模型） | pre-norm（Qwen3-8B / GPT-2 等主流） |
| --- | --- | --- |
| 归一化的位置 | 两路相加之后 | 支路入口 |
| 旁路上的 hidden | 每个子层都被归一化一次 | 从第 1 层到最后一层都不经归一化 |
| 整叠层末尾（常见设计） | 末层相加后已经归一化 | 通常在最后一层外另补 1 次最终归一化，再送入 `lm_head` |

因为 pre-norm 的旁路一路累加且未经归一化，主流模型都会在整叠层之后补做一次最终归一化再交给词表输出头——具体用哪种仍由模型结构定死（例如 GPT-2 末尾用 LayerNorm，`Qwen3-8B` 末尾用 RMSNorm）。

### Q/K Norm：先按头归一化，再加入位置

**Q/K Norm 在注意力内部约束查询向量 Q 与键向量 K 的尺度：每个 token 的每个注意力头，分别在单个头宽度 $d_h$ 内独立做 RMSNorm。** 在 `v0.30.0` 主基线的 `Qwen3-8B` 中，Q、K 线性投影之后先做逐头 `q_norm` / `k_norm`，再施加 [RoPE](rope.md)（旋转位置编码）；内容向量 V 不做归一化也不旋转（见[注意力与 Q/K/V](attention-qkv.md)）。

为什么要在注意力内部再调一次尺度？Q 与 K 经各自权重投影后幅值可能拉大，而点积分数同时受方向与模长影响；逐头 RMSNorm 先把每个头的尺度拉稳再乘可学习增益，防止深层注意力分数溢出。这是模型训练时定死的结构，不可给未带 Q/K Norm 的普通模型随意开启：

| 比较项 | 子层入口的 Pre-RMSNorm | 注意力内部的 Q/K Norm（Qwen3-8B） |
| --- | --- | --- |
| 处理哪条向量 | 每个 token 的整条隐藏向量 `hidden` | 每个 token 的每个 Q 头、每个 K 头 |
| 求均方根的范围 | 隐藏宽度 $H$（`4096`） | 单个头宽度 $d_h$（`128`） |
| 所在位置 | Q/K/V 投影之前 | Q/K 投影之后、RoPE 旋转之前（V 不做） |

沿用前面的二维示意数：某个头的 $q = [3, 4]$（$\gamma = 1, \varepsilon = 0$）归一得 $[0.849, 1.131]$；另一头的 $[6, 8]$ 用自己的均方根 $7.071$ 同样得到 $[0.849, 1.131]$——各头独立求均方根，绝不把所有头拼一起算。注意这里只是把均方根缩到 `1`（向量长度是 $\sqrt{2}$），加上可学习 $\gamma$ 与非零 $\varepsilon$ 后更不是单位长度归一化。形状上（批大小 $B$、长度 $T$、头数 $n_q$ / $n_{kv}$），Q 为 $[B, T, n_q, d_h]$、K 为 $[B, T, n_{kv}, d_h]$，只在最后一维 $d_h$ 内归约，不混合 token 或头；**计算按头独立，但增益参数在同一层内跨头共享**：所有 Q 头共用 1 套长度 $d_h$ 的 `q_norm` 权重，所有 K 头共用另一套长度 $d_h$ 的 `k_norm` 权重（每层共 $2 d_h$ 个参数）。

### MLP 为什么值得占一半子层

注意力子层按相关度把其他位置的信息搬运过来，MLP 子层则对每个位置内部的所有维度做非线性重组。在标准稠密 Transformer（如 `Qwen3-8B`）中，MLP 往往占据超过三分之二的主干权重参数与乘加计算量。主流 SwiGLU 有 `gate`、`up`、`down` 三个逻辑投影；工程实现会把输入相同的 `gate` 与 `up` 拼成一次大矩阵乘（`gate_up_proj`），再接一次 `down_proj`。在多卡**张量并行（TP，把大矩阵切到多张卡协同计算）**下，遵循「先列切 `gate/up` → 本卡做逐元素激活 → 再行切 `down` → 出口做一次 All-Reduce 求和」以省掉激活前的跨卡通信（详见[张量并行](tensor-parallel.md#再过稠密-mlp本地升维和门控降维后再合齐)）。

## 前馈网络怎样变换一个位置的特征

**MLP 对每个位置单独执行「升宽 → 非线性变换 → 降回原宽」；现代主流大模型采用的门控前馈 SwiGLU 多出一条门控投影，由输入自己决定中间每一维该放大多少还是压低。**

### 普通两投影 MLP：非线性不能省

原始 Transformer 的 MLP 由两次线性投影夹一次逐元素激活构成：$Y = \phi(X W_1) W_2$（原论文带偏置并采用 ReLU 激活，而 `Qwen3-8B` 等现代大模型去掉了三个投影的全部偏置）。如果拿掉中间的非线性函数 $\phi$，连续两次矩阵乘 $X W_1 W_2$ 在数学上等价于乘一个合并后的单矩阵，叠再多参数也只能表达线性变换；非线性让更宽的中间维度 $F$ 得以组合出「某些特征同时出现才触发」的复杂判断。

### 门控 MLP：SwiGLU

**门控（gating）把同一个归一化输入送进两路投影：一路算「内容（`up`）」，一路算「每一维开多大（`gate`）」，两路逐元素相乘后再降回原宽。** 普通 ReLU 把负数直接砍零，「放不放行」和「传什么内容」绑在同一个数上；SwiGLU 用独立权重专门学门控系数，在等参数量、等计算量对照下普遍优于普通两投影 MLP。

对单个位置输入 $X \in \mathbb{R}^{1 \times H}$ 与中间宽度 $F$：

$$g = X W_{\text{gate}},\quad u = X W_{\text{up}} \;\;(\in \mathbb{R}^{1 \times F}), \qquad z = \operatorname{SiLU}(g) \odot u, \qquad Y = z W_{\text{down}} \;\;(\in \mathbb{R}^{1 \times H})$$

其中 $\operatorname{SiLU}(g) = g \cdot \sigma(g) = \frac{g}{1 + e^{-g}}$（$\sigma$ 即 sigmoid 函数，把任意实数平滑压到 `(0, 1)`）。承接前文 $x = [3, 4]$（$H = 2$），设中间宽度 $F = 4$ 与一组教学小整数权重，把一个 SwiGLU 子层完整手算一遍：

```wiki-diagram
file: mlp-swiglu-calc
```

| 手算步骤（示意：$H = 2 \to F = 4 \to H = 2$，保留两位小数） | 权重列 / 算式 | 结果向量 |
| --- | --- | --- |
| ① 入口归一化 $n$ | $\text{RMSNorm}([3, 4])$（前文 $[0.849, 1.131]$ 取两位） | $[0.85, 1.13]$ |
| ② 门控投影 $g = n W_{\text{gate}}$ | $W_{\text{gate}}$ 四列 $[1, 1]$、$[-1, -3]$、$[-1, 1]$、$[0, 1]$ | $[1.98, -4.24, 0.28, 1.13]$ |
| ③ 内容投影 $u = n W_{\text{up}}$ | $W_{\text{up}}$ 四列 $[0, 1]$、$[1, 1]$、$[-2, 0]$、$[1, -2]$ | $[1.13, 1.98, -1.70, -1.41]$ |
| ④ 门系数 $\text{SiLU}(g)$ | $\sigma(g) = [0.879, 0.014, 0.570, 0.756]$ 逐维乘 $g$ | $[1.74, -0.06, 0.16, 0.85]$ |
| ⑤ 逐维门控相乘 $z = \text{SiLU}(g) \odot u$ | $[1.74 \times 1.13,\; -0.06 \times 1.98,\; 0.16 \times (-1.70),\; 0.85 \times (-1.41)]$ | $[1.97, -0.12, -0.27, -1.20]$ |
| ⑥ 降维投影 $\Delta = z W_{\text{down}}$ | $W_{\text{down}}$ 两列 $[1, 1, -1, 1]$、$[0, 1, 1, -1]$ | $[0.92, 0.81]$ |
| ⑦ 残差加回 $y = x + \Delta$ | $[3 + 0.92,\; 4 + 0.81]$ | **`[3.92, 4.81]`** |

四列一对比就能看懂门控威力：内容最大的是第 1 维（`1.98`），但它的门控值 $g = -4.24$ 经 SiLU 压成了 `-0.06`，乘完只剩 `-0.12`（几乎关掉）；而第 0 维门系数 `1.74` 把 `1.13` 放大到 `1.97`。注意 SiLU 是连续函数，门控给出的是连续缩放系数而非 0/1 离散开关；且 SwiGLU 是训练期定死的三投影结构，不是推理期可以给普通两投影 MLP 随手打开的开关。

### 中间宽度 F

**中间宽度 $F$（`intermediate_size`）决定了前馈网络的参数量与算力占比。** 原始两投影 Transformer 常取 $F = 4H$；SwiGLU 多了一个投影矩阵，为了保持总参数与计算量齐平，原论文将 $F$ 缩至原来的 $2/3$（约 $8H/3$）。实际大模型还会向上取整到硬件分块友好的倍数（如 `128` 或 `256` 的整数倍）：在 `v0.30.0` 主基线的 **`Qwen3-8B`** 中，隐藏宽度 $H = 4096$，稠密 SwiGLU 取 **$F = 12288 = 3H$**，既接近 $8H/3$ 的配比，又能被 `128` 以及 `TP = 2 / 4 / 8` 整除。

## 标准主干走读：Qwen3-8B 的单残差流 Pre-RMSNorm 与 SwiGLU

**在 `v0.30.0` 标准主基线下，`Qwen3-8B` 全 36 层结构完全同构，是最干净的「单残差流 Pre-RMSNorm + 无偏置 SwiGLU」标尺：** 每层由 Attention 与 MLP 两个子层组成，入口均做 $\varepsilon = 10^{-6}$ 的 Pre-RMSNorm；MLP 将 `gate_proj` 与 `up_proj` 合并为一次 `gate_up_proj` 输出 `[T, 24576]`，再由 `AscendSiluAndMul`（调用 `npu_swiglu`）拆半计算无截断 $\text{SiLU}(\text{gate}) \odot \text{up}$ 得到 `[T, 12288]`，最后经 `down_proj` 压回 `[T, 4096]` 加回单残差流。昇腾 NPU 会把「上一子层的残差相加 + 下一子层入口 RMSNorm」融合为单次融合算子（`v0.30.0/v0.32.0rc` 中 `AscendRMSNorm` 调用 `_C_ascend.npu_add_rms_norm_bias`，`v0.34.0+` 按参数分派 `_bias` 与 `npu_add_rms_norm`），省去一次中间 HBM（高带宽显存）读写：

| Qwen3-8B MLP 子层步骤（单卡 TP=1，T 个 token，BF16） | 输入形状 | 权重或运算 | 输出形状 |
| --- | --- | --- | --- |
| 入口 Pre-RMSNorm（`rms_norm_eps = 1e-6`） | `[T, 4096]` | 增益 $\gamma\;[4096]$（带残差时在 `v0.30.0` 融合为 `npu_add_rms_norm_bias`） | `[T, 4096]` |
| 合并门控投影 `gate_up_proj` | `[T, 4096]` | `[4096, 24576]`（无偏置；`TP = 2` 按输出列切各 `[4096, 12288]`） | `[T, 24576]` |
| 门控融合激活 `AscendSiluAndMul` | `[T, 24576]` | 拆半本地算 $\text{SiLU}(\text{gate}) \odot \text{up}$（无 `swiglu_limit`） | `[T, 12288]` |
| 降维投影 `down_proj` | `[T, 12288]` | `[12288, 4096]`（无偏置；`TP = 2` 按输入行切各 `[6144, 4096]`） | `[T, 4096]` |
| 单流残差加回 | `[T, 4096] + [T, 4096]` | 逐元素相加（`TP > 1` 先做一次 All-Reduce 合齐部分和） | `[T, 4096]` |

单层 `Qwen3-8B` 稠密 MLP 三投影合计 $3 \times 4{,}096 \times 12{,}288 = 150{,}994{,}944$ 个参数（BF16 占 `288 MiB`）。下面的交互 3D 场景采用一组独立的 **`4 → 6 → 4` 三投影 + 门控支路教学算例**（专门演练「`gate/up` 升维 → 逐通道门控 → `down` 降维得到增量 $\Delta$」这一段完整计算；与上文 `2 → 4 → 2` 手算表及 `Qwen3-8B` `4096 → 12288 → 4096` 尺寸各自独立，不含外部残差相加步骤），让你在三维空间里逐格看清每一列乘加与门控放大、压小、变号：

- 入口归一化后的 4 维向量 $n = [0.85,\; 1.13,\; 0.5,\; -0.75]$，分别乘两组 `4 × 6` 权重生成六通道的 `gate` 与 `up`（所有权重格均保留在图中，当前计算列高亮展开四项乘加，可切换通道核对）。
- 门控将六个通道按列对齐：上排是 `up` 原值，中排是 `SiLU(gate)` 系数，下排是逐元素相乘结果（不跨列相加）；空心轮廓标示原值、实体深度对照缩放与变号，得到六通道 `[3.73, −0.07, −0.06, 0.01, −0.99, −0.29]`。
- 最后用 `6 × 4` 的 `down` 权重合并全部六个通道，算出四维支路增量 $\Delta = [3.44, −1.13, 4.38, −4.49]$ 准备交回残差流（数值按图中精度逐步取舍；想在三维空间里对照 `Qwen3-8B` 完整前馈计算与残差加回，可切入 [模型探索 3D 第 12 步：SwiGLU 稠密前馈](#/model?view=play&step=12)）。

```wiki-scene
model-compute:2
```

走完单层 MLP 之后，整座模型怎样把 36 个这样的同构层首尾串联成一条贯通全网的残差高速路，将在下一站[层与隐藏表示](layers-and-hidden.md)展开。

## 边界与架构变体：限幅 SwiGLU、多流残差 mHC 与稀疏专家

在 `Qwen3-8B` 的标准单残差流与无截断 SwiGLU 之外，生产中常见的三类前馈与残差扩展各有清晰边界：

- **限幅 SwiGLU（`swiglu_limit`）**：部分特定架构模型在训练时就在 SiLU 之前对两路输入加了静态限幅（属于模型结构超参，而非 `Qwen3-8B` 这类无截断模型的运行期开关）——`gate` 只限上界（因为 SiLU 在负半轴天然趋近 `0`，最小值约 `-0.28`，无需限下界），`up` 双侧截断在 `[-limit, +limit]`，防止大激活乘积失控（例如历史 GLM 案例中 `limit = 10` 时将中间每维幅值压在约 `100` 以内；若模型未在配置里声明 `swiglu_limit` 则始终走无截断路径）。完整截断算例与昇腾融合边界见 [GLM 限幅 SwiGLU 与前 3 层稠密前馈分册](glm-5-3-flash-mhc-and-moe.md#限幅-swiglu-与前-3-层稠密前馈gate-上界与-up-双侧限幅)。
- **多流残差（mHC）与特殊层归一化**：当模型在层间同时维护多条并行残差流时，子层相加由多流写回混合接管，子层前 RMSNorm 无法直接与残差相加融合，且首尾层或投机草拟层（MTP）还会增设额外归一化；详见该分册及[层与隐藏表示的架构变体](layers-and-hidden.md#边界与架构变体多流残差-mhc稀疏-moe-与异构层堆叠)。
- **稀疏混合专家（MoE）**：如 `Qwen3-30B-A3B` 将每层单个宽稠密 MLP 换为多个更窄的 SwiGLU 专家，每个 token 仅经路由选中少数专家并联计算，详见 [MoE 混合专家](moe.md)。

## 算子融合注册与并行切分边界核对

在昇腾上适配或排障 MLP、RMSNorm 与 Q/K Norm 时，最常见的四类版本与算子边界汇总如下：

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **带限幅 SwiGLU 在 `v0.30.0` 静默回退** | `v0.30.0` 将 `AscendSiluAndMulWithClamp` 误注为 `SiluAndMulClamp`，与上游类名 `SiluAndMulWithClamp` 不一致 | 静态查表未命中昇腾加速分支，自动回落上游原生 PyTorch 逐元素实现；升级 `v0.32.0rc+` 已修正注册键 |
| **残差融合 RMSNorm 与确定性补丁** | 单流标准子层（含末层 `self.norm(hidden_states, residual)`）传入 `residual` 时，在 `v0.30.0/v0.32.0rc` 下 `AscendRMSNorm` 调用 `_C_ascend.npu_add_rms_norm_bias`（`torch_npu.npu_add_rms_norm` 位于 `AscendGemmaRMSNorm`）；`v0.34.0+` 改为按条件在两者间分派；不带残差（如首层首步或独立 `q/k_norm`）走 `npu_rms_norm` | 排查算子耗时须区分融合与非融合 kernel；`v0.34.0+` 开启 `VLLM_BATCH_INVARIANT`（批大小无关的确定性计算开关）时 `npu_add_rms_norm` 走确定性补丁路径 |
| **TP 切分与序列并行（SP）归约变化** | 普通 TP 下 `gate_up_proj` 列切、`down_proj` 行切并在出口做 All-Reduce；开启序列并行时改按 token 切分且归约方式变化 | 不可把普通 TP 的出口 All-Reduce 开销盲套到 SP 部署；带偏置行切层若误配 `reduce_results=False` 且未跳偏置会抛错 |
| **Q/K Norm 与 RoPE 顺序不可颠倒** | `Qwen3` 严格遵循「Q/K 投影 → 逐头 RMSNorm → RoPE」，且 V 不做归一化与旋转 | 二次开发或自定义算子融合若调换顺序或误对 V 施加归一化，会直接破坏精度 |

## 对照源码

### 怎么开

MLP、残差连接、Pre-RMSNorm 与 Q/K Norm 均由模型 `config.json` 决定，无独立推理开关（以 `Qwen3-8B` 为例）[S1]：`hidden_size = 4096`、`intermediate_size = 12288`、`hidden_act = "silu"`、`rms_norm_eps = 1e-6`、`head_dim = 128`；三投影 `gate_proj / up_proj / down_proj` 均无偏置（`bias = false`）。TP/SP 与量化仅改变权重切分与存储格式，不改变数学结构。

### 会报什么错

- 若自定义模型或适配代码传入未实现的 `hidden_act`（如 `Glm5NextMLP` 检查非 `"silu"`），构造阶段直接抛出 `ValueError: Unsupported activation`。
- 投影层并行切分与偏置防重加报错（`reduce_results=False` 与 `bias` 冲突）见[矩阵乘与权重](matmul-and-weights.md#对照源码)。

### 开销和什么时候别开

三者皆为模型本体结构不可关闭：RMSNorm 计算量随 $H$ 线性增长，昇腾带残差时通过 `npu_add_rms_norm_bias`（`v0.34.0+` 按需分派 `npu_add_rms_norm`）融合省去一次 HBM 往返[C14]；单流残差仅多一次逐元素加法与暂存 `[T, H]`；稠密 SwiGLU 是单层参数与矩阵乘的主体（`Qwen3-8B` 每层 `288 MiB` BF16 权重）[D]，多卡部署下遵循先列后行切分并仅在 `down_proj` 出口做一次 All-Reduce（见[张量并行](tensor-parallel.md)）。

### 源码位置

- **标准模型与前馈骨架**：`vllm/model_executor/models/qwen3.py`（`Qwen3Attention` 逐头共享 `q_norm / k_norm` 及 `Qwen3DecoderLayer` 双 Pre-RMSNorm + 残差顺序）[C7]；`vllm/model_executor/models/qwen2.py`（`Qwen2MLP` 的 `gate_up_proj`、`SiluAndMul` 与 `down_proj`）[C8]；`gpt2.py` 与 `opt.py` 为 LayerNorm 及 Pre/Post-Norm 对照实现[C11]。
- **上游算子与昇腾 NPU 实现**：上游 `layernorm.py`（`RMSNorm`）、`activation.py`（`SiluAndMul` / `SiluAndMulWithClamp`）与 `custom_op.py`（按类名查表分派）[C9][C13]；昇腾 `vllm_ascend/ops/layernorm.py`（`v0.30.0` `AscendRMSNorm` 带残差调用 `_C_ascend.npu_add_rms_norm_bias`、无残差调用 `npu_rms_norm`；`AscendGemmaRMSNorm` 带残差在 `enable_custom_op()` 为真时分派 `npu_add_rms_norm_bias`、否则走 `npu_add_rms_norm`，无残差调用 `npu_gemma_rms_norm`）、`ops/activation.py`（`npu_swiglu`）与 `vllm_ascend/utils.py`（自定义算子注册表）[C14][C16]。
- **原始论文与推导说明**：残差退化（ResNet）[S2]、原始 Transformer Post-Norm 与 `4H`[S3]、Pre-Norm 梯度分析与 RAdam 反例[S4]、RMSNorm[S5] 与 SwiGLU[S6]；文中 `2 → 4 → 2` 手算表、3D `4 → 6 → 4` 算例与 `Qwen3-8B` 每层 `288 MiB` 为教学设定与静态推导[A][D]，不含实机 NPU kernel 耗时实测[I]。
