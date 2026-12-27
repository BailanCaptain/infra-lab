---
id: layers-and-hidden
title: 层与隐藏表示：hidden 如何沿残差流穿过每一层
type: concept
legacyAnchors:
  放到-glm-双机hidden-怎样穿过-45-层: 边界与架构变体多流残差-mhc稀疏-moe-与异构层堆叠
  复杂异构实战对照glm-双机-45-层异构与-mhc-四流残差: 边界与架构变体多流残差-mhc稀疏-moe-与异构层堆叠
  glm-双机下的-45-层异构走读: 边界与架构变体多流残差-mhc稀疏-moe-与异构层堆叠
  多流异构堆叠45-层交替层型与-mhc-四流残差: 边界与架构变体多流残差-mhc稀疏-moe-与异构层堆叠
  一层接过什么交出什么glm-为什么在层间传四条: 边界与架构变体多流残差-mhc稀疏-moe-与异构层堆叠
  为什么要四条流sinkhorn-又管什么代价在哪: 边界与架构变体多流残差-mhc稀疏-moe-与异构层堆叠
  r1-的-hidden-一路走下来: 标准主干走读qwen3-8b-的-36-层同构单流残差
  mhc-在-glm-上多花了什么: 边界与架构变体多流残差-mhc稀疏-moe-与异构层堆叠
  常见误解: 多层残差与异构堆叠工程边界核对
  生产边界与防坑速查表: 多层残差与异构堆叠工程边界核对
summary: >-
  hidden 是模型为每个输入位置维护、逐层改写的向量。本页先讲清多层串联与残差累加机制，用 4 维手算走完单层两段计算，再落到标准主基线
  Qwen3-8B 的 36 层同构单流残差（[T, 4096]、73 次主干 RMSNorm + 72 次残差相加），分清本轮 hidden、KV cache 与权重的边界。
aliases:
  - 层
  - layer
  - Transformer 层
  - Decoder 层
  - 隐藏向量
  - 隐藏态
  - hidden state
  - hidden
  - 隐藏维度
  - 残差流
  - 四条残差流
  - 多路残差
  - mHC
  - Manifold-Constrained Hyper-Connections
  - Hyper-Connections
  - Sinkhorn
  - 双随机矩阵
  - hidden-size
chapters:
  - '01'
order: 90
sources:
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'https://arxiv.org/abs/1512.03385'
  - 'https://arxiv.org/html/2512.24880v1'
  - 'vllm@ced6857a:vllm/model_executor/models/qwen3.py#L173-L320'
  - 'vllm@ced6857a:vllm/model_executor/models/qwen2.py#L323-L460'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/layernorm.py#L47-L125'
  - 'vllm-ascend@c09d3e20:vllm_ascend/models/glm5next/model.py#L495-L555'
  - 'vllm-ascend@c09d3e20:csrc/torch_binding.cpp#L3246-L3271'
  - >-
    raw:sha256-9bd739efeca4cc7a543d79131d25b6675d1982cce907832e9b614c3e4f9262e7.md#L1-L594
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: embedding
    kind: builds-on
    note: embedding 查出的初始隐藏向量 [T, H] 是整条残差流的起点
  - to: attention-qkv
    kind: builds-on
    note: 每层的注意力子层负责跨位置汇总上下文并产出第一段残差改变量
  - to: mlp-residual-norm
    kind: builds-on
    note: 每层借 Pre-RMSNorm、单条残差连接与 SwiGLU 前馈子层逐层更新隐藏表示
contradicts: []
updated: '2026-12-02'
origin: gap
rawSources:
  - >-
    raw/sha256-313056eb0a08bb3904002c3f2d858e44cc1fd9b37e9f55ab8d4170326afaa022.md
  - >-
    raw/sha256-9bd739efeca4cc7a543d79131d25b6675d1982cce907832e9b614c3e4f9262e7.md
---

## hidden 是什么，一层又在做什么？

在标准单残差流 Transformer 中，模型为每个输入位置维护一排连续浮点数——即 `hidden`（隐藏向量，也称 hidden state），用来逐层汇总该位置从上下文获得的信息：每一层读入本步全部位置的 `hidden`，分别算出注意力与前馈两段改变量并加回原向量，再把更新后的同形状向量交给下一层。

在[穿过模型全景](request-overview.md)与[嵌入页](embedding.md)里，我们用只有 6 个词的词表和例句「我喜欢 → 猫。」看清了查表与打分；而要直观看到**为什么非得把几十层首尾叠起来**，需要一句带两跳指代的话：「小明把书借给小红，因为她……」。模型先由[分词器](token.md)把文字切成 token，再经 [Embedding](embedding.md) 按编号查出每个位置的初始 `hidden`（向量长度叫 `hidden_size`，记作 $H$；一次处理 $T$ 个位置就拼成 `[T, H]` 矩阵，下图取 4 维示意）。刚查完表时，「她」的 `hidden` 只认得这个字本身；往上每过一层，它就多带进一层上下文，走到最后一层才攒够线索去预测下一个词：

```wiki-diagram
file: layers-what
```

图里每一层都由两个子层串联而成：

- **Attention 段（注意力）**：让每个位置去看上下文里的其他位置，按相关度把信息搬过来。自回归生成模型（如 `Qwen3-8B`）只用 Transformer 解码器（decoder）结构，每个位置只能看自己和前面的位置，所以这一整层也叫 Decoder 层；它是层内唯一允许跨位置交换信息的步骤（见[注意力与 Q/K/V](attention-qkv.md)）。
- **MLP 段（前馈网络）**：对每个位置各自做「升宽 → 非线性门控 → 降回原宽」的特征重组，位置之间不通信，专门加工注意力刚汇聚来的上下文表示（见[MLP、residual 与 RMSNorm](mlp-residual-norm.md#前馈网络怎样变换一个位置的特征)）。

两段算出的都不是推倒重来的新向量，而是「在原向量上改多少」。因为层与层交界处的 `hidden` 宽度恒为 $H$，任何一层的输出都能无缝接给下一层；层内部的矩阵投影可以临时变宽（例如 `Qwen3-8B` MLP 升到 `12288`），出子层前必然缩回 $H$。走完最后一层后，末位隐藏向量再交给输出头 [lm_head](lm-head.md) 为词表打分。

## 为什么要叠很多层，又为什么是「加回」？

**单层只能完成一次跨位置读取与逐位置加工，多跳指代依赖多层串联传递；每段只算改变量并加回原向量，则为输入留出直达末层的恒等通路，让深层网络稳定可训。** 注意逐维相加仍会改写或抵消旧分量，并不保证早期信息原封不动。

- **为什么一层不够。** 同一层内，所有位置读到的都是上一层交出的 `hidden`。看回首图：第 1 层里「小红」读到「借给」，交出的 `hidden` 才带上「借到书」的信息；可同在第 1 层里「她」去读「小红」时，读到的仍是刚查表得来的裸词「小红」。必须等到第 2 层，「她」再读「小红」，才能接上「小红刚借到了书」。每多一层，信息就多传递一跳，模型的组合表达能力也随之逐层加深。
- **叠加层数的代价。** 每一层都有独立权重，层数越多权重显存越大，每个 token 的计算量也成倍增长；且同一批 token 必须按第 $0 \to 1 \to \dots \to L-1$ 层严格串行计算，不能把第 2 层提前到第 1 层之前。
- **为什么是加回而不是换掉。** 若每层都输出一条全新向量，前面攒下的线索就得靠后续每层重抄一遍，任何一层失手都会丢失信息。改成「旁路原样送出 + 支路只算改变量再相加」（**residual，残差连接**）后，不需要改动的维度只要改变量接近 `0` 就能无损穿过，同时也让几十上百层的深网络得以稳定训练（见[残差连接](mlp-residual-norm.md#残差连接保留一条输入路径)）。

## 一层怎么算？跟着一条 hidden 走一遍

**一层的两段执行同一套动作：把 `hidden` 复制一份送进支路，先做 RMSNorm（均方根归一化，把向量除以自身均方根再乘可学习增益，详见 [RMSNorm](mlp-residual-norm.md#rmsnorm-怎样调整向量尺度)），再送进 Attention 或 MLP 算出改变量；原来的 `hidden` 沿旁路直达出口，与改变量逐维相加。先做 Attention 段，再做 MLP 段。**

下面紧接首图里「她」的 4 维起点 $x = [2, 1, 2, 0]$，取增益 $\gamma = 1$、稳定项 $\varepsilon = 0$（便于手算；数值为示意，算法与 `Qwen3-8B` 完全一致），走完第 1 层：

```wiki-diagram
file: layers-one-layer
```

1. **支路做 RMSNorm**：$x$ 的均方根为 $\sqrt{(2^2 + 1^2 + 2^2 + 0^2) \div 4} = 1.5$，逐维除以 `1.5` 得到 `[1.33, 0.67, 1.33, 0]`；旁路上的原始 $x$ 不做归一化，原样等待相加（即 **pre-norm**）。
2. **Attention 算出改变量**：归一化后的向量与其他位置一起过注意力，按相关度汇总前文后经输出投影回到 4 维，得到改变量 $\Delta_1 = [1.2, 0.6, -0.4, 0.8]$（示意）。
3. **残差加回**：拿旁路未归一化的 $x$ 逐维加上 $\Delta_1$，得到 $x' = [3.2, 1.6, 1.6, 0.8]$。逐维相加要求两边长度一致，因此注意力输出必须回到 $H$ 维。
4. **MLP 段再来一遍**：$x'$ 的均方根正好为 `2`，归一化得 `[1.6, 0.8, 0.8, 0.4]`；经 MLP 产出改变量 $\Delta_2 = [-0.4, 0.3, 0.5, -0.2]$（示意），加回 $x'$ 得到 $x'' = [2.8, 1.9, 2.1, 0.6]$ 交给下一层：

| 单层内步骤（Pre-Norm 示意数） | 算式 | 结果 |
| --- | --- | --- |
| $x$ 的均方根 | $\sqrt{(2^2 + 1^2 + 2^2 + 0^2) \div 4} = \sqrt{2.25}$ | `1.5`（支路缩放，旁路不变） |
| Attention 段残差加回 $x'$ | $[2,\; 1,\; 2,\; 0] + [1.2,\; 0.6,\; -0.4,\; 0.8]$ | `[3.2, 1.6, 1.6, 0.8]` |
| $x'$ 的均方根 | $\sqrt{(3.2^2 + 1.6^2 + 1.6^2 + 0.8^2) \div 4} = \sqrt{4}$ | `2`（支路缩放，旁路不变） |
| MLP 段残差加回 $x''$ | $[3.2,\; 1.6,\; 1.6,\; 0.8] + [-0.4,\; 0.3,\; 0.5,\; -0.2]$ | **`[2.8, 1.9, 2.1, 0.6]`** |

一次处理 $T$ 个位置时，`hidden` 是 `[T, H]` 矩阵（每行对应一个位置）。RMSNorm、MLP 与残差相加都是逐行独立完成，只有 Attention 一步允许行与行互相读取；整层权重被这 $T$ 个位置共用。

## 很多层叠起来，hidden 怎样从头走到尾？

**`embedding` 交出初始 `hidden`；之后每一层都把上一层的输出当作输入，重复一遍 Attention 与 MLP 两段加回；最后一层输出先做一次最终 RMSNorm，再交由 `lm_head` 给词表打分。整条一路叠加改变量的主干线叫残差流（residual stream）。**

把 $L$ 层的逐段相加全部展开，末层输出等于初始向量累加沿途 $2L$ 个子层的改变量（每层各有独立权重，绝非同一层权重复用 $L$ 次）：

$$h_{\text{final}} = x_0 + \Delta_1 + \Delta_2 + \Delta_3 + \dots + \Delta_{2L}$$

前面任何一层写进残差流的线索，后续所有层都能读到；而每一层也都只能往这条公共干线上叠写改变量。走出第 $L-1$ 层后，整条残差流从未在主干上做过归一化，因此主流 Pre-Norm 模型都会在最后补一次最终 RMSNorm，再交给输出头 [lm_head](lm-head.md) 算出词表分数。

## 标准主干走读：Qwen3-8B 的 36 层同构单流残差

**在 `v0.30.0` 标准主基线下，`Qwen3-8B` 是最纯粹的同构单流 Transformer：36 层（编号 `0–35`）结构 100% 相同，全程只维护一条 `[T, 4096]` 残差高速路，不存在跨层层型切换，也不做多流混合。**

```wiki-diagram
file: layers-stack-qwen3
```

沿图从左到右走完一次前向（本步 $T$ 个 token、BF16 每数 `2 B`）：

1. **词表查表建起点**：`embed_tokens`（`[151936, 4096]`）为 $T$ 个输入 token 查出初始单流 `hidden`，形状 `[T, 4096]`。
2. **36 层同构串联**：第 `0–35` 层固定执行「`input_layernorm` → GQA（分组查询注意力，`32Q : 8KV`、头宽 `128`、逐头 QK-Norm 与 RoPE 旋转位置编码）→ 残差相加 → `post_attention_layernorm` → SwiGLU（门控前馈网络，`4096 → 12288 → 4096`）→ 残差相加」。层交界处形状恒为 `[T, 4096]`，每 token 仅占 `8 KiB`（按 BF16 16 位脑浮点、每数 `2 B` 计）。第 `0` 层交出的 `hidden` 进入第 `1` 层时，会先过第 `1` 层自己的 `input_layernorm`，再乘第 `1` 层独立的 $W_K, W_V$ 投影出该层的 `K、V`；同一个位置在不同层输入的表示与权重都已不同，因此每层都必须各自保存一份历史 `K、V`，绝不能拿上一层的缓存直接替代。
3. **末层收口交输出头**：出第 `35` 层后经最终 `model.norm`（RMSNorm）稳定尺度，再由执行侧按 `logits_indices` 精选需打分的行送入输出头 `lm_head`（`[4096, 151936]`，见 [lm_head](lm-head.md)）。

| `Qwen3-8B` 逐层栈关键指标（BF16，单步 $T$ 个 token） | 数值 | 说明 |
| --- | --- | --- |
| 层数与层型切换 | `36` 层，0 次切换 | 第 `0–35` 层全部为同构 GQA + SwiGLU |
| 层间残差流规格 | 单条 `[T, 4096]` | 每 token 残差占 $4{,}096 \times 2\text{ B} = 8{,}192\text{ B}$（`8 KiB`） |
| 主干 RMSNorm 次数 | 合计 `73` 次 | `36 × 2` 子层入口 Pre-RMSNorm + `1` 次最终 `model.norm`（不含注意力内部逐头 `q/k_norm`） |
| 主干残差相加次数 | `72` 次（`36 × 2`） | 昇腾侧常与下一处入口 RMSNorm 融合（`v0.30.0` `AscendRMSNorm` 调用 `npu_add_rms_norm_bias`，`v0.34.0+` 按需分派 `_bias` 与 `npu_add_rms_norm`） |

稀疏 MoE 同构标尺 **`Qwen3-30B-A3B`**（48 层、`hidden_size = 2048`）依然保持同一条单残差流 `[T, 2048]`，仅将每层稠密 SwiGLU 替换为 128 选 8 的 MoE 路由专家（见 [MoE](moe.md)）。

## 本轮 hidden、历史状态与权重各管什么

**`hidden` 是单步前向计算中的临时表示，与跨轮保存上下文历史的 `KV cache`、常驻显存的模型权重三者分工截然不同。** Prefill（预填充整段提示词）与 Decode（逐词生成）都要完整走过全部 `36` 层，变化的是本步输入位置数 $T$ 和可读历史长度，而不是跳层：

| 数据类别 | 存放位置 | 生命周期与核心职责 |
| --- | --- | --- |
| **层内 `hidden` 与残差流** | NPU 前向临时激活张量 | 本轮逐层传递改写，用完即可释放或复用显存缓冲（若开启投机解码草拟，末层主模型输出 `hidden` 会暂存至草稿输入缓冲供草拟模块消费） |
| **各层注意力历史（`KV cache`）** | NPU 分页显存池（按块管理） | 跟随整条请求跨轮读写：Decode 每轮每请求只送 `1` 个新位置，但每层注意力都会读取此前存下的历史 K/V，详见 [KV cache](kv-cache.md) |
| **模型权重** | NPU 显存常驻区 | 加载后只读并由所有并发请求共享（休眠、卸载或权重更新另有生命周期） |

走完末层并经最终归一化后，输出的仍是连续浮点向量而非词编号；模型随后把它交给 [lm_head](lm-head.md) 投影为词表分数、再由 [Sampling](sampling.md) 选词。在追到输出头之前，下一站先拆开一种主流层内变体：如果每个位置只激活少数几个前馈专家，会怎样（见 [MoE](moe.md)；想在三维空间里直观看清 36 层同构堆叠如何接力传递残差流，也可切入 [模型探索 3D 第 14 步：同构深层堆叠](#/model?view=play&step=14)）？

## 边界与架构变体：多流残差 mHC、稀疏 MoE 与异构层堆叠

标准单流同构模型之外，前沿大模型常在「层间流数」与「层型组合」上做两类扩展：

- **多流残差连接与 Sinkhorn 双随机混合（mHC）**：单条残差会把早先线索和后期改动混在同一条向量里；超连接（Hyper-Connections）将层间残差扩宽为 $n$ 条并行流，但在几十层串行连乘下若混合矩阵未受约束，幅值会迅速爆炸或衰减归零（例如 $1.1^{90} \approx 5{,}313$、$0.9^{90} \approx 0.000076$）。**mHC**（流形约束超连接）通过 20 轮 Sinkhorn-Knopp 迭代把 $n \times n$ 混合矩阵约束为行列和均趋近 `1` 的非负双随机矩阵，将层间旁路稳住为加权平均。`GLM-5.3-Flash` 的 45 层 KDA/稀疏 MLA 交替堆叠、四流残差（`4 → 1 → 4`）、20 轮 Sinkhorn 手算与每卡 `135 MiB` 参数开销已完整归档于 [GLM mHC 四流残差与 45 层异构分册](glm-5-3-flash-mhc-and-moe.md#mhc-四流残差与-sinkhorn-混合45-层异构主干如何稳定传递表示)（其异构双池历史状态见 [GLM 双池状态与 MTP 分册](glm-5-3-flash-kv-and-mtp.md#混合模型到底要保留哪几类状态)）。
- **跨卡并行对层间状态的影响**：在普通张量并行（TP）下每卡持有完整 `[T, H]` 残差流；一旦开启**序列并行（SP）**，层间残差按 token 行切分到各卡以省激活显存（见[序列并行](sequence-parallel.md)）；开启**流水线并行（PP）**时，层间 `hidden`（以及多流模型的延迟混合状态）须按阶段跨卡交接（见[流水线并行](pipeline-parallel.md)）。

## 多层残差与异构堆叠工程边界核对

排查多层残差传递、显存预算与投机草稿缓冲时，最常踩到的四条层间工程边界如下：

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **漏做末层 `model.norm` 或误改层序** | Pre-Norm 主干旁路从未归一化，必须在最后一层外补 `1` 次最终 RMSNorm 再送 `lm_head` | 自定义模型适配若漏调 `model.norm`，输出 logits 幅值漂移导致乱码 |
| **多流 mHC 模型缺 AscendC 扩展** | 异构 mHC 模型依赖基于 AscendC（昇腾自定义算子 C++ 编程语言）编译的 `npu_hc_pre_v2 / npu_hc_post` 融合算子 | 安装包未编入自定义算子扩展时，首次前向在查找算子处报错；不可擅自把 `mhc` 改假，否则等价于换掉模型结构 |
| **把单流残差体积盲套到多流或 SP/PP** | 标准单流每 token 残差占 `2H` 字节（`Qwen3-8B` BF16 为 `8 KiB`）；mHC 四流翻至 4 倍，SP 按卡切行，PP 按阶段跨卡传递 | 估算激活显存与跨卡通信量前，必须先核对是否开启 SP/PP 以及模型是否为多流残差 |
| **误以为末层 `hidden` 用完即焚** | 开启投机解码（如 EAGLE / MTP）时，主模型末层 `hidden` 需写入草稿缓冲供草拟模块读取 | 二次开发或显存复写优化不可在草拟消费前就地覆盖 `target_hidden_states` |

## 对照源码

### 怎么开

层数、隐藏宽度与归一化精度由模型目录 `config.json` 决定，无需额外启动开关（以 `Qwen3-8B` 为例）[S1]：`num_hidden_layers = 36`、`hidden_size = 4096`、`rms_norm_eps = 1e-6`。异构多流配置（如 `mhc`、`hc_mult`）同样源自模型配置，不可在推理期关闭以充当等价加速。

### 会报什么错

- 标准同构 `Qwen3Model` 在层间循环本身不设额外配置异常；若权重维度与 `hidden_size` 不匹配会在权重加载期报错。
- 异构多流 mHC 模型若环境中缺失 `vllm_ascend` C++ 扩展（`npu_hc_pre_v2` / `npu_hc_post`）[C8]，会在首次前向查找自定义算子时失败。

### 开销和什么时候别开

层数与 `hidden_size` 为模型本体决定，不能在推理期削减。`Qwen3-8B` 单条残差流每 token 占 `8 KiB`（BF16），整栈 `72` 次残差相加在昇腾上与下一处 Pre-RMSNorm 融合执行（`v0.30.0` 走 `_C_ascend.npu_add_rms_norm_bias`，`v0.34.0+` 按需分派 `_bias` 与 `npu_add_rms_norm`），降低中间激活访存[C6][D]。当显存或通信成为瓶颈时，应通过张量并行、序列并行或流水线并行分摊，而非改变残差结构。

### 源码位置

- **标准单流堆叠与逐层循环**：`vllm/model_executor/models/qwen3.py`（`Qwen3DecoderLayer` 两段 Pre-RMSNorm 与残差更新，`v0.30.0`–`v0.34.0` 中 `Qwen3Model` 继承 `Qwen2Model`，`main` 合并独立于 `qwen3.py`）[C4]；`vllm/model_executor/models/qwen2.py`（`v0.30.0` 逐层循环传递 `hidden_states, residual` 及末层最终 `self.norm(hidden_states, residual)`）[C5]。
- **昇腾残差融合与多流扩展**：`vllm_ascend/ops/layernorm.py`（`v0.30.0` `AscendRMSNorm` 带残差调用 `_C_ascend.npu_add_rms_norm_bias`，`v0.34.0+` 分派 `_bias` 与 `npu_add_rms_norm`）[C6]；异构多流 `hc_post_pre` 与 AscendC 算子注册位于 `vllm_ascend/models/glm5next/model.py`[C7] 与 `csrc/torch_binding.cpp`[C8]。
- **论文与推导说明**：深度残差恒等映射（ResNet）[S2]、流形约束超连接与 Sinkhorn 双随机稳定分析（mHC）[S3]；文中 4 维手算示例（`[2, 1, 2, 0] → [2.8, 1.9, 2.1, 0.6]`）为教学设定[A]，`Qwen3-8B` `73` 次主干 RMSNorm、`72` 次残差相加与每 token `8 KiB` 由配置与 BF16 推导得出[D]，不含 NPU 实机耗时实测[I]。
