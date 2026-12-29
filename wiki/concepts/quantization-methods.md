---
id: quantization-methods
title: 量化方法与校准：PTQ、QAT、AWQ、GPTQ 怎样选择
type: concept
origin: direct
legacyAnchors:
  常见误解: 如何比较两个同为低位的模型包
  生产边界与防坑速查表: 从文件格式查到实际算子
  从方法到-glm-双机中间还差哪些环节: 从方法到算子执行，中间还差哪些环节？
  复杂异构实战对照glm-双机-w8a8-包的落地边界: 从方法到算子执行，中间还差哪些环节？
summary: >-
  从权重、激活、键值缓存分别量化出发，解释 W4A16、W8A8、分组粒度和校准，再比较 PTQ、QAT、RTN、AWQ、GPTQ、SmoothQuant
  的目标与代价；用等价缩放手算例串联算法、ModelSlim 离线制包与 v0.34.0 昇腾加载契约，并厘清加载时量化、工具导出格式与 GGUF/bitsandbytes 插件边界。
aliases:
  - PTQ
  - Post-Training Quantization
  - QAT
  - Quantization-Aware Training
  - AWQ
  - Activation-aware Weight Quantization
  - GPTQ
  - SmoothQuant
  - RTN
  - Round-to-nearest
  - QLoRA
  - 量化方法
  - 训练后量化
  - 量化感知训练
  - 校准
  - calibration
  - 校准集
  - W4A16
  - W8A16
  - W4A8
  - weight-only
  - per-tensor
  - per-channel
  - per-token
  - per-group
  - group_size
  - 混合精度
  - 量化回退
  - online quantization
  - 加载时量化
  - GGUF
  - bitsandbytes
  - AutoRound
  - ModelOpt
  - Quark
  - TorchAO
  - quantization_config
  - LLM-Compressor
  - compressed-tensors
  - AutoAWQ
  - GPTQModel
  - MindIE
chapters:
  - '04'
order: 20
sources:
  - 'https://pytorch.org/blog/quantization-in-practice/'
  - 'https://pytorch.org/blog/quantization-aware-training/'
  - 'https://arxiv.org/html/2211.10438v6'
  - 'https://arxiv.org/html/2306.00978v4'
  - 'https://arxiv.org/html/2210.17323v2'
  - 'https://arxiv.org/html/2305.14314v1'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/quantization.md#L1-L137'
  - 'https://github.com/Ascend/msmodelslim/blob/3b3f5151521f0b2a0c1f29937fc735ba4938db43/example/Qwen3-MOE/quant_qwen_moe_w8a8.py#L47-L195'
  - 'vllm@62d4bc3c:docs/features/quantization/README.md#L1-L119'
  - 'vllm@62d4bc3c:docs/features/quantization/online.md#L1-L231'
  - 'vllm@62d4bc3c:docs/features/quantization/gguf.md#L1-L73'
  - 'vllm@62d4bc3c:docs/features/quantization/bnb.md#L1-L44'
  - 'vllm@62d4bc3c:vllm/config/quantization.py#L94-L336'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/quantization/online/fp8.py#L131-L211'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_pdmix.py#L36-L56'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_static.py#L33-L43'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_dynamic.py#L60-L150'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/fp8_block.py#L17-L36'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/modelslim_config.py#L994-L1036'
  - 'https://arxiv.org/abs/2404.00456'
  - 'https://arxiv.org/abs/2405.16406'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/quantization/input_hadamard.py#L25-L42'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/quantization/input_hadamard.py#L129-L150'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/quantization/online/base.py#L106-L317'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w4a8/w4a8.py#L52-L618'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/qwen4_exp/ple_quant.py#L3-L115'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/fp8_config.py#L24-L80'
  - 'vllm@65ada0c4:vllm/model_executor/layers/quantization/input_hadamard.py#L152-L174'
relations:
  - to: quantization
    kind: builds-on
    note: 先理解 scale、zero-point、舍入和整数矩阵乘，再选择怎样得到量化参数
  - to: low-precision-formats
    kind: builds-on
    note: 方法名不指定全部数值编码；FP8、FP4 与分组缩放由格式页解释
  - to: tensor-layout
    kind: builds-on
    note: 离线方法产出的打包权重在加载后还须按算子要求转置与转换 ND/NZ 分块排布
verified: [releases/v0.34.0]
evidence: S
contradicts: []
updated: '2026-12-28'
---

## 一份量化方案究竟决定哪些事？

下载一个标着 4 位的模型，先看这 4 位用在哪里。 大模型推理里有三种彼此独立的张量对象：权重（Weight）是训练完成后常驻高带宽显存（HBM）的模型参数；激活（Activation）是当前请求穿过各层时瞬时算出的中间向量；键值缓存（KV cache）是留给后续生成步骤反复回读的历史注意力状态。这三个对象可以分别选择精度，互不绑死。

```wiki-diagram
file: quantization-methods-intuition
```

上图中的缩放系数（`scale`）负责把压缩后的低位编码还原回接近原来的数值幅度，基本舍入与整数乘加过程见 [W8A8 与 Ascend 量化](quantization.md)。各种量化方法真正操心的事，就是挑出最合适的缩放尺与预处理变换，尽量把低位近似带来的回答掉点压到最低；而部署后能不能真正提速，还要看昇腾神经网络处理器（NPU）上的底层算子能否直接吃下这套产物。

行业里常用简写标明各对象的位数：**`W` 代表权重（Weight），`A` 代表激活（Activation），后面的数字就是位宽。** 例如 `W4A16` 表示权重压成 4 位、激活保持 16 位浮点（常见于只量化权重的 `weight-only` 方案）；`W8A8` 则把权重和激活两边都压到 8 位；`W8A16`、`W4A8` 同理。注意，位宽标签并没有说清底层到底是整数（如 8 位整数 `INT8`、4 位整数 `INT4`）还是浮点（如 8 位浮点 `FP8`），也没有交代怎样分组或内部累加器用什么精度——同样写着 `W8A8`，既可能是昇腾主力 `INT8` 路径，也可能是 `FP8` 路径，拿到模型包后必须核对配套元数据。

有些部署名还会追加 `C8`，这里的 `C` 指缓存（Cache），表示把 KV cache 也压到 8 位。**模型目录名里写着 `W8A8` 绝不会自动把 KV cache 变成 `C8`**；缓存量化需要独立开关与算子支持，详见 [KV cache 量化](kv-cache-quantization.md)。

## 为什么同样四位，有的模型误差更大？

**同一个张量里不同元素的幅度悬殊，输入激活对不同权重误差的敏感度也天差地别。** 最朴素的做法叫最近舍入（`RTN`，Round-to-nearest）：完全不看模型实际跑什么数据，只把每个权重就近四舍五入到离它最近的离散格点。实现最省事，但它只盯着“单个权重差了多少”，完全忽略了这个权重在乘加里会被多大的输入放大。

举一个直观的教学示意：两个权重同样产生了 `0.01` 的舍入误差，如果第一个权重碰上的输入激活是 `100`，它会给点积结果砸出 `1.0` 的大偏差；而第二个权重碰上的输入只有 `0.1`，引起的偏差仅仅是 `0.001`。真实大模型里还存在正负误差抵消与通道相关性，所以光看权重本身的平均误差，很容易漏掉真正毁掉输出的“关键通道”。

想把低位误差压下来，工程上有四条核心思路：缩小共用一把缩放尺的分组大小、量化前先做等价变换压平异常尖刺、量化前面权重时顺手补偿后面的权重，或者干脆在训练里提前模拟量化误差让模型自己适应。下图以 `[0.4, 0.8, 1.2, 14.0]` 映射到 `INT4` 正半轴 `[0..7]` 为例，直观展示“离群值撑废全局缩放尺”与按组独立细尺（Per-Group）的刻度差异——整张张量共用一把粗尺时，单个离群值就把比例拉到顶，多个不同普通小值被迫舍入到同一最低格而失去区分度；按小组独立定尺才能保住有效刻度：

```wiki-diagram
file: quantization-methods-plate-outlier-ruler
```

## per-tensor、per-channel、per-token、per-group 差在哪？

这四个词回答的都是同一件事：**到底哪些元素共用同一把缩放尺（一套量化参数）。** 新手最容易栽跟头的地方，是把数学公式里权重矩阵的方向、磁盘权重检查点（checkpoint）转置存储的方向，以及激活矩阵的行列搅在一起——先对照下图把坐标轴立住：

```wiki-diagram
file: quantization-methods-fig-granularity-and-bytes
```

看懂上面这张图，只需牢记两条读轴规矩：
- **权重矩阵 $W[\text{in}, \text{out}]$（整张 / 按列 / 组内）**：`per-tensor` 整张矩阵共用 1 把尺；`per-output-channel`（常简称 `per-channel`）给每个输出通道（数学上的每一列）各配 1 把尺；`per-group` 再把一列沿归约轴（输入维 `in`）切成更短的小组（如 `group_size = 128` 或 `32`），每组独立配尺。**千万留神：磁盘检查点通常按转置形状 `[out, in]` 保存，因此文件里的「每一行」对应的恰恰是数学上的「每一列」**，记录分组大小时必须同时写明逻辑轴、存储形状与切分方向。
- **激活矩阵 $X[\text{token}, \text{hidden}]$（按行）**：`per-token` 给每个词元（token）的整条隐藏向量单独配 1 套缩放系数。不同词元的激活幅度起伏很大，因此动态激活量化通常按行现算。

分组越细，离群大值就越难影响相邻通道，但付出的代价是额外存储更多缩放系数，而且硬件算子必须原生支持这种分组读取。取上图下半部同一列 `256` 个 `INT4` 权重（教学示意：每组配 1 个 16 位半精度浮点 `FP16` 缩放系数占 `2 B`，未计零点 `zero-point` 与布局补齐）核比较总字节数：

$$B_{\text{total}}(g) = \frac{256 \times 4}{8} + \frac{256}{g} \times 2\text{ B}, \qquad b_{\text{avg}}(32) = \frac{144 \times 8}{256} = 4.5\text{ bit}$$

| 分组方案（256 个 INT4 权重，每组 1 个 FP16 scale 示意） | 权重本体 + 系数算式 | 总字节 | 每权重平均位数 |
| --- | --- | --- | --- |
| 纯 4 位载荷（不含系数） | $256 \times 4 \div 8$ | **128 B** | $4.0\text{ bit}$ |
| 每 128 项一组（$g = 128$） | $128\text{ B} + (256 \div 128) \times 2\text{ B}$ | **132 B** | $4.125\text{ bit}$ |
| 每 32 项一组（$g = 32$） | $128\text{ B} + (256 \div 32) \times 2\text{ B}$ | **144 B** | **4.5 bit** |

这就是所谓的“4 位模型”实际平均每权重一定大于 4 位的原因。如果真实权重包还带有非对称零点（`zero-point`，标定实数零落在哪个整数格上）、保留 16 位脑浮点（`BF16`）的敏感层、打包对齐，或昇腾片上矩阵计算单元（Cube）所需的分形块排布（[ND/NZ 布局](tensor-layout.md)）补齐，这些开销都要逐项叠加。

## 校准是在做什么，动态量化还需要吗？

**校准（calibration）是用一批有代表性的样本让模型跑前向，提前摸清各层数值的分布规律，再据此确定缩放系数或预处理变换。** 不同算法拿观测数据做的事并不一样：有的用来量出最大最小范围，有的用来决定该不该截掉最极端的少数尖刺，有的用来搜索最佳通道缩放因子，还有的用来估计哪些层对量化误差最敏感。最简单的最大最小法（min-max）把所有观测值全包进来；百分位法或误差最小化则愿意牺牲极少数极端尖刺，换取绝大多数普通数值拿到更细密的刻度——截不截、截多少，最终要由独立业务评估拍板。

校准样本必须贴近上线后真正要服务的语言、任务、长度与输入形态。如果只拿几十条短英文问答去校准，很难摸准长中文文档、代码推理或多模态输入里的激活尖刺。对于混合专家模型（`MoE`，Mixture of Experts——每个词元只动态路由到少数专家子网计算），校准样本要是根本没把某些冷门专家激活过，这些专家就拿不到充分的统计证据。另外，务必把校准集与验收测试集彻底隔离，绝不能拿校准集上的分数当上线保证。

静态激活量化在部署前就把激活缩放系数定死；动态激活量化则是在推理运行时根据当前这批输入现场算出缩放系数。**务必分清：「动态」只回答“本次激活缩放系数何时产生”，绝不等于整个量化流程不需要校准。** 比如动态 `W8A8` 离线压平离群值、`AWQ` 搜索通道保护系数，或 `GPTQ` 做逐块误差补偿，依然往往需要离线校准样本。

每次做完校准，至少要随包留存数据版本、抽样方式、对话模板与分词器（`tokenizer`）、样本数与长度分布、量化工具版本与配方参数，以及各层量化后的实际精度。不存在不看具体模型和任务就能通吃的“万能样本数”。

## PTQ 和 QAT 怎样得到可部署的模型？

**训练后量化（`PTQ`，Post-Training Quantization）直接从已经训练好的浮点模型出发**，通过统计分布、搜索缩放系数或逐层重构算出量化参数，不需要把原模型重新训练一遍。后面要讲的 `RTN`、`AWQ`、`GPTQ`、`SmoothQuant` 都属于训练后量化家族；不过“不用重训”不等于零成本，大参数模型做逐层重构和离群值搜索同样消耗可观的显存与机时。

**量化感知训练（`QAT`，Quantization-Aware Training）则把量化误差提前放进训练或微调过程。** 训练期间在前向里插入“先量化再还原”的伪量化（`fake quantization`）步骤，让反向传播的梯度能感知舍入误差并自行调整权重去适应它；注意伪量化阶段张量通常仍用浮点承载舍入后的近似值，训练结束后必须再经过转换与导出，生成目标推理算子真正认得的低位权重包。

`QAT` 需要额外投入训练算力与语料，而且训练时模拟的位宽和分组必须与最终部署格式严丝合缝。同时记住两组正交分类：`PTQ` / `QAT` 区分的是“怎么得到量化参数”，静态 / 动态区分的是“推理时激活系数何时计算”，两者可以自由组合。另一个常被混为一谈的名字是 **`QLoRA`**：它的本质是冻结已经量化的基座权重，只把梯度传给旁路可训练的低秩适配器来省显存微调，不能因为名字里带“Q”就把它等同于全量权重参与适应的 `QAT`。

## AWQ、GPTQ、SmoothQuant 分别改变什么？

**激活感知权重量化（`AWQ`，Activation-aware Weight Quantization）**借助离线激活统计找出对输出影响最大的关键输入通道，在量化前用通道缩放把这些关键权重按比例放大，使它们在低位整数格里分到更高的有效精度。它主要面向低位仅权重量化（如 `W4A16`）——名字里的“activation-aware”指的是“参考了激活幅度分布”，**并不是把激活也压成了 4 位**；而且原方法靠等价通道缩放保护重点，不能错解成“永远把最重要的 1% 权重硬留成 16 位浮点”。

**`GPTQ`**（源于论文 *GPTQ: Accurate Post-Training Quantization for Generative Pre-trained Transformers*）利用校准输入算出近似二阶误差信息（衡量改动某个权重会对层输出损失造成多大冲击），按列分块逐步量化权重：每量化完一块，就顺手微调后面还没量化的权重，把前面刚产生的舍入误差尽量抵消掉，从而压低整层输出的重构误差。工程上通过分块批量更新控制计算开销；它只做逐层权重重构、不会重新训练整个语言模型，且原论文聚焦权重量化，本身不承诺同时量化激活。

**`SmoothQuant`** 专门为 `W8A8`（权重和激活双 8 位）解决“激活离群尖刺太难量化、而权重分布相对平滑”的矛盾：它在量化之前做一次数学结果完全不变的等价变换，把激活里极难压扁的尖峰按通道分摊一部分到权重身上，让两边一起变得好量化。它没有发明新的底层数值编码；如果平滑转移的力度拉得太猛，又会把权重撑出尖刺，因此需要在激活与权重之间找到平衡点。

这三种方法主攻的痛点各不相同，原论文测试的模型、硬件和加速比也不能直接照搬到昇腾 NPU 上。下图上半部把三者的几何动作拆开对照，下半部则并排列出 `v0.34.0` `vLLM Ascend` 注册表的层覆盖范围与原生分块 8 位浮点（`FP8_BLOCK`）硬件分流：

```wiki-diagram
file: quantization-methods-fig-family-map
```

## 等价缩放为什么能改变量化难度？

拿一个最精简的点积算例，就能亲眼看懂 `SmoothQuant` 背后的数学魔法。设输入激活向量 $x = (20, 1)$，权重向量 $w = (0.1, 1)$。把第 0 个输入通道的激活除以 $10$，同时把对应的权重乘以 $10$（这里取 $10$ 仅作教学示意，并非真实校准所得的最优迁移系数）：

$$x \cdot w = (x D^{-1}) \cdot (D w) = 20 \times 0.1 + 1 \times 1 = 2 \times 1 + 1 \times 1 = 3$$

| 变换对比（通道 0 缩放因子 $s_0 = 10$ 示意） | 激活向量 $x$ | 权重向量 $w$ | 点积 $x \cdot w$ | 激活最大绝对值 $\max \lvert x \rvert$ |
| --- | --- | --- | --- | --- |
| 变换前 | $(20,\; 1)$ | $(0.1,\; 1)$ | $20 \times 0.1 + 1 \times 1 = \mathbf{3}$ | **20** |
| 变换后（$x_0 \div 10,\; w_0 \times 10$） | $(2,\; 1)$ | $(1,\; 1)$ | $2 \times 1 + 1 \times 1 = \mathbf{3}$ | **2** |

如果用对称 `INT8`（范围 `-127..127`）的最大绝对值定缩放尺，变换前激活步长高达 `20 / 127 ≈ 0.157`，小数 `1` 只占到 `6` 格（舍入分辨率粗糙）；变换后激活步长瞬间缩细 10 倍变成 `2 / 127 ≈ 0.0157`（`1` 扩展到 `64` 格），而权重这边恰好从 `(0.1, 1)` 变成 `(1, 1)` 反而更均匀了。写成一般矩阵形式就是 $X W = (X D^{-1})(D W)$，其中 $D$ 是对角线上摆着各通道缩放因子的对角矩阵。不过务必记住：**数学等价只在量化前的精确计算里成立**；一旦两边各自四舍五入，最终精度有没有变好仍须实测，而且不能把权重侧撑爆。

`AWQ` 同样借助了通道缩放的代数外壳，但它的目标是在仅量化权重的前提下护住关键通道，和 `SmoothQuant` 解决的问题与量化对象不同；不能看到同样的乘除形式就把两者混成同一算法，至于 `GPTQ` 的核心则是逐块误差补偿。

## 旋转等价变换：Hadamard、QuaRot 与 SpinQuant 怎样把尖刺摊平？

`SmoothQuant` 靠对角缩放矩阵 $D$ 把激活尖刺挪一部分给权重；但一旦权重也压到 4 位（如 `W4A4`、`MXFP4`），权重侧自己已没有富余动态范围接住尖峰。**正交旋转变换**走了另一条路：对任意正交矩阵 $H$（满足 $H^\top H = I$），恒有：

$$X W = (X H^\top)(H W)$$

它不再把尖刺从激活推给权重，而是借助具备均匀能量分散性的正交矩阵（注意一般正交性仅保证能量与内积守恒——例如单位阵 $I$ 同样正交却完全不分散离群值）把集中在单个通道上的巨大离群值**均匀摊薄到整块全部通道**里。**QuaRot** 直接选用各元素等幅（$\pm 1/\sqrt{n}$）、无需浮点乘法（仅做加减蝶形与缩放）的归一化 **Walsh-Hadamard 矩阵** $H_n$；**SpinQuant** 则在相同不变性框架下，把正交矩阵进一步换成在 Stiefel 流形上离线学出的旋转矩阵，以换取更低的 4 位量化重构误差。

拿一个 4 维向量 $x = (8, 1, 0, 0)$ 手算一次 $4\times 4$ 归一化 Hadamard 变换，能同时看清它的威力与一条容易被忽略的格点反例：

$$H_4 = \frac{1}{2}\begin{pmatrix} 1 & 1 & 1 & 1 \\ 1 & -1 & 1 & -1 \\ 1 & 1 & -1 & -1 \\ 1 & -1 & -1 & 1 \end{pmatrix}, \qquad x' = H_4 x = (4.5,\; 3.5,\; 4.5,\; 3.5)$$

旋转严格守恒能量（$\|x\|_2^2 = 8^2 + 1^2 = 65 = 4.5^2 + 3.5^2 + 4.5^2 + 3.5^2 = \|x'\|_2^2$），而最大绝对值从 `8` 降到 `4.5`（峰值压低 **`1.78×`**，对称量化步长同步缩小 `1.78×`）。用同一套向量分别做对称 `INT3`（`[-3, 3]`）与 `INT4`（`[-7, 7]`）量化对照：

| 位宽与状态（$x=(8,1,0,0) \to x'=(4.5,3.5,4.5,3.5)$） | 对称步长 $s$ | 量化码与反量化结果 | $L_2^2$ 平方误差 |
| --- | ---: | --- | ---: |
| `INT3` 旋转前 | $8/3 \approx 2.667$ | $q=(3,0,0,0) \Rightarrow \hat{x}=(8,0,0,0)$（`1` 被归零） | **`1.000`** |
| `INT3` 旋转后 | $4.5/3 = 1.500$ | $q'=(3,2,3,2) \Rightarrow H_4\hat{x}'=(7.5,1.5,0,0)$ | **`0.500`**（误差减半） |
| `INT4` 旋转前 | $8/7 \approx 1.143$ | $q=(7,1,0,0) \Rightarrow \hat{x}=(8,\, 8/7,\, 0,\, 0)$ | **`0.020`**（$1/49$） |
| `INT4` 旋转后 | $4.5/7 \approx 0.643$ | $q'=(7,5,7,5) \Rightarrow H_4\hat{x}'=(54/7,\, 9/7,\, 0,\, 0)$ | **`0.163`**（$8/49$，小维稀疏反例） |

表里故意保留了 `INT4` 这组“峰值降了 `1.78×`、误差反而从 $1/49$ 升到 $8/49$”的反例：在只有 2 个非零维的 4 维极稀疏玩具向量里，旋转把原本精确为 `0` 的两个维也卷进了半格舍入相位（$3.5 / (4.5/7) = 5.444$ 恰好靠近半格中点）。而在真实大模型的高维稠密块（如 `group_size = 128` 几乎全非零）和极限低位宽下，绝大多数通道本就非零，单个巨型离群值撑爆全局步长 $\Delta$ 才是主矛盾，此时 Hadamard 把最坏步长压低数倍才兑现出显著的整体精度收益。

**离线融合 vs 在线旋转，以及昇腾 Cube/Vector 融合代价**：

- **静态可吸收的旋转零推理成本**：残差流两端和权重矩阵 $W' = H W$ 在离线导出时即可一次性融进权重文件（如 `ModelSlim` 配方中的 `--rot` 开关），推理前向不增加任何算子。
- **无法静态吸收的位置必须在线旋转**：遇到非线性逐元素门控（如 `SwiGLU` 之后进 `down_proj`）或注意力输出侧时，必须在推理期在线计算 $x' = x H^\top$。上游 `vLLM` 的在线 MXFP4 线性层可设置 `hadamard_size`。基线的 `block_hadamard_rotate` 按块以 FP32 做矩阵乘，再转回输入类型。
- **昇腾芯片的融合与访存代价边界**：若在线 Hadamard 旋转未融进前置 RMSNorm 或后置动态量化的同一个片上缓冲核（无论是通用小块矩阵乘还是专用快速 Hadamard 蝶形核），在 **Atlas A2 / A3（昇腾 910B/910C）** 上多出的一趟 `GM ↔ 片上缓冲` 访存很容易吃掉低比特矩阵乘省下的时间；因此工程上既用小分块（`hadamard_size` 块对角矩阵）控住片上缓冲占用，也更依赖 **Ascend 950** 更紧密的 Cube–Vector 融合通路（`L0C → UB` / `L1 ↔ UB`）把旋转与量化压进同一流水段。

## 文件已经量化、加载时量化、每步量化，各发生在什么时候？

**判断一份部署到底在干什么，必须把“权重何时转换”与“激活何时转换”彻底拆开。** 社区文档里常见的 `online quantization`（加载时在线转权），指的是推理引擎启动读取原精度浮点模型时当场把权重压缩成低位格式，**并不是“只有启动 HTTP 在线服务才能量化”**——用 Python 离线批处理引擎跑推理同样会走同一条加载路径；它和每次前向实时计算激活缩放系数也是两件完全独立的事。

```wiki-diagram
file: quantization-methods-fig-three-timings
```

| 环节 | 输入与核心工作 | 向下一步交付什么 |
| --- | --- | --- |
| 部署前制作量化包 | 离线工具读取浮点模型，按配方校准或直接舍入，决定哪些敏感层留作浮点 | 低位权重、缩放系数、量化配置、模型配置与分词器文件 |
| 引擎启动加载 | 读取已量化模型包，或在支持的加载期在线路径把浮点权重当场压缩，并按算子要求重排布局 | 模型各层实际驻留在显存中的低位权重与执行方法 |
| 每次前向计算 | 动态激活方案按当前输入词元实时算缩放系数；静态方案直接套用离线固定的激活系数 | 当前层计算结果，交给下一层继续前向 |

看两个真实配方就能避开命名陷阱：在 `vLLM` 社区的 `LLM-Compressor` 工具里，`FP8_DYNAMIC` 配方对权重只做离线最近舍入（完全不需要校准数据），只在推理前向按词元动态量化激活；而另一份 `INT8 W8A8` 配方先拿校准样本做 `SmoothQuant` 压刺、再跑 `GPTQ` 补偿权重，激活同样是动态逐词元量化，但最终导出的产物格式叫做 `compressed-tensors`（压缩张量统一格式）。**因此，看到文件名带 `Dynamic` 绝不能断定它没用校准集，看到脚本调了 `GPTQ` 也绝不能把导出包错认成旧版 GPTQ 文件格式。**

还要留意启动期的显存峰值：加载时在线量化除了拉长启动耗时，还会带来额外的临时内存波动。以上游 `vLLM` 的加载期 `FP8` 线性层（`OnlineLinearBase`）为例，它先在元设备（`meta`）占位、读取浮点权重时分块做缩放与低位转换，生成 `FP8` 权重和缩放系数后再释放临时浮点缓冲。因此**磁盘文件大小、加载瞬间峰值与稳态显存驻留须分别测量**，绝不能把“权重从 2 字节压成 1 字节”直接当成启动峰值减半。

## 官方列了这么多工具，怎样辨认它们产生的模型？

想不被五花八门的社区模型包绕晕，先把**算法方法、工具链、导出格式和运行时加载器**四层分开。同一套工具往往内置多种算法，而同一种算法也能导出成不同格式。下表梳理主流上游量化工具的职责与核对重点（最后一列是拿到模型包时的验货清单，不代表昇腾直接兼容）：

| 工具或入口 | 常见承担的工作 | 拿到模型包与部署时必须核对什么 |
| --- | --- | --- |
| `LLM-Compressor` | 用 `RTN`、`GPTQ`、`SmoothQuant`、`AWQ` 等配方制作 `FP8`、`W4A16`、`W4A8`、`W8A8` 模型 | `compressed-tensors` 配置里的目标层、位宽、分组、激活方案与忽略层；同为 8 位仍须区分 `INT8` 与 `FP8` |
| `AutoAWQ`、`GPTQModel` | 制作或读取 `AWQ` / `GPTQ` 系列低位权重量化模型 | 量化配置、权重打包顺序、分组大小（`group_size`）、零点与逐层覆盖；仅看算法名不保证融合层能正常加载 |
| `AutoRound` / Intel Neural Compressor | 搜索并优化量化参数，再按需选择导出格式 | `scheme` 决定数值方案，`format` 决定产物格式；例如导出成 AutoAWQ 格式并不等于执行了 `AWQ` 缩放算法 |
| NVIDIA Model Optimizer（`ModelOpt`） | 校准、量化并导出微缩放或浮点模型 | `hf_quant_config.json` 或模型配置里的 `quant_algo` 与忽略层；`FP8`、英伟达 4 位微缩放浮点（`NVFP4`）与微缩放 8 位浮点（`MXFP8`）不能靠文件后缀区分 |
| AMD `Quark` | 配置权重、激活及可选键值缓存方案，校准冻结后导出 | 导出配置里的权重/缩放/零点与 `export` 信息；键值缓存方案须与运行时 `--kv-cache-dtype` 对接 |
| `TorchAO` | 按 PyTorch 量化配置导出低位张量，或在加载后转换权重 | 序列化配置结构、`TorchAO` 版本与底层张量排布；导出环境与推理加载环境必须版本对齐 |
| `bitsandbytes` | 经独立外部插件读取预量化包，或在加载期现场把浮点模型压成 4 位 | 在 `v0.34.0` 上游已迁出为独立插件 `vllm-bnb-plugin`，预量化与加载期转权两条路径的并行与硬件条件各不相同 |

需要留意：`AutoAWQ` 工具库已被上游官方标记弃用，新制作 `AWQ` 模型已统一转向 `LLM-Compressor`；工具库停更不代表 `AWQ` 算法失效。

此外，每份上游工具教程背后都有各自的硬件前提。例如上游 `W4A8` 教程面向 Arm CPU 的 KleidiAI（Arm 端侧低比特矩阵加速库）路径，`ModelOpt` 与 `Quark` 分别主要对应 NVIDIA 与 AMD GPU。这些资料帮助你辨认“社区包是怎么来的”；落到昇腾 NPU 上实际能跑哪些层与算子，一律以 [W8A8 与 Ascend 量化](quantization.md#怎么开)为准。

拿到陌生量化包时，可以先做一次“不加载权重”的静态体检：逐项核对 `config.json` 中的量化字段、`quant_model_description.json` / `hf_quant_config.json`、权重张量名与形状，以及制包工具版本。引擎会据此挑选量化方法并复核平台与层类型；**`--dtype bfloat16` 只管普通浮点层，绝不会把不兼容的 4 位文件自动转换成另一种量化包。**

混合精度还要小心**推理层的权重融合边界**。原模型源码里往往把注意力里的 `Q`、`K`、`V` 投影写成三个独立模块，而推理加载器会把它们拼成一个融合的 `QKV` 线性层；如果离线配方只把 `Q` 留成浮点、却把 `K/V` 压成 4 位，融合层很可能直接拒绝加载。`GPTQModel` 的逐模块覆盖文档专门提醒了这一限制；顺带一提，它配置里的 `dynamic` 指的是“按模块覆写不同精度”，和推理时逐词元动态算激活系数完全不是一回事。

## 用 ModelSlim 制作模型时，哪些材料要一起交给推理端？

**面向昇腾部署，推荐先选对应模型的 `ModelSlim`（昇腾离线模型压缩工具）专用配方，再把量化权重、逐层描述与原模型配置整套交付。** `ModelSlim` 负责离线产出模型包，`vLLM Ascend` 负责上线加载执行，两边的环境与版本要分开核对。离线制包阶段必须完整读入原版浮点模型并跑校准样本，因此对主机内存、NPU 显存与磁盘剩余空间都有硬要求。

以 `v0.34.0` 官方量化指南给出的 `Qwen3-MoE`（如 `Qwen3-30B-A3B`）`W8A8` 混合精度配方为例，离线流程分成清晰的三步：先加载浮点权重与分词器，用第一组反离群样本（`anti_dataset`）做平滑预处理把难压的尖刺压平，再用第二组校准样本（`calib_dataset`）算出量化参数，最后写出低位权重、逐层量化描述并复制原模型配置与分词器。这两组数据各有分工，看到结果里 MoE 是动态量化也绝对不能省掉前面的样本预处理。

逐层嵌入表（PLE）只需还原查中的行。`qwen4_exp` 的 ModelSlim 路径按 32 列分组，`INT8_SYM` 配 FP32 尺度，`W8A8_MXFP8` 配 E8M0 尺度。分片宽度须能被 32 整除。上游锁页预取与该格式不兼容，应选昇腾量化主机查表或关闭 Engram CPU 卸载。

这份配方还给出了一个典型的混合精度样本：注意力线性层采用静态 `W8A8`，混合专家层采用动态 `W8A8`，而负责给词元挑选专家的路由门控（`gate`）则保留高精度浮点。**同一个目录里就已经同时装着多种精度规则**，因此推理端必须读取逐层描述文件，不能把目录名里的 `W8A8` 当作全模型统一格式。另外，制包脚本里的卡号与多卡设置只服务于离线压缩过程，真正上线服务的张量并行（`TP`）与数据并行（`DP`）拓扑要按模型显存、芯片型号与吞吐目标另行规划。

交付给推理团队时，请把原模型版本、`ModelSlim` 提交号、配方脚本、两组样本及分词器一并归档，并检查输出目录中的权重分片、`quant_model_description.json`、`config.json` 与分词器文件是否齐全。上线前先验加载与逐层算子命中，再在独立评测集上对照精度、显存与稳态速度，完整验收步骤见 [量化验收](quantization-evaluation.md)。

## GGUF 为什么还要配置分词器或安装插件？

**`GGUF` 本质上是一种面向本地推理的模型容器文件格式，里面可以封装不同位宽的量化权重**，但它并不会自动替你解决模型架构映射、大词表分词器转换或目标硬件算子兼容问题。上游 `vLLM` 既支持本地 `.gguf` 文件，也支持按 `仓库名:量化类型` 直接拉取；官方建议显式传入原模型的 `--tokenizer`（避开从 GGUF 转换超大词表时的耗时与兼容隐患），若元数据无法自动还原模型配置，还须补充 `--hf-config-path`。

在 `v0.34.0` 主基线中，`GGUF` 与 `bitsandbytes` 都已从 `vLLM` 主仓库迁出为独立按需安装的树外插件（`OOT` 插件：`vllm-gguf-plugin` 与 `vllm-bnb-plugin`），安装后由插件负责向引擎注册量化方法、加载器与配置解析（注册机制见 [平台与插件注册入口](platform-plugin-registration.md)）。**务必注意：这些上游插件面向英伟达 `CUDA` 或 AMD `ROCm` 等 GPU 平台，不能直接用来替代昇腾 NPU 上的 `--quantization ascend` 部署命令。**

`TorchAO` 同样存在“能保存不代表任意环境能重读”的边界：PyTorch 社区不同版本的 `TorchAO` 序列化结构与设备相关 `INT4` 排布存在演进差异，复用旧教程参数前必须同步核对目标 `vLLM` 版本实际支持的反序列化与重打包分支。

## 从方法到算子执行，中间还差哪些环节？

**量化算法只负责产出低位模型包；真正跑起来之前，加载器必须读懂元数据，底层 NPU 算子也必须原生支持这套编码与排布。** `ModelSlim` 和 `LLM-Compressor` 是离线压缩工具链，`AWQ` / `GPTQ` / `SmoothQuant` 是压缩算法，`W8A8` 是位宽标签，三者分属不同层次，不能混为一谈。

```wiki-diagram
file: quantization-methods-flow
```

一份合格的量化模型包至少要交代清楚：低位权重本身、缩放系数与零点等元数据，以及哪些敏感层保持浮点。若文件里的维度方向或打包顺序与算子要求不一致，加载器还需在启动期完成转置、重打包或转换成昇腾分形块排布（[ND/NZ 布局](tensor-layout.md)）。**只改配置文件里的精度标签既不会凭空生成量化数据，也无法把已舍入丢失的精度“变回”浮点**——想要把敏感层回退到高精度，必须重新导出或换回真实的高精度权重文件。同样，逐层描述文件（如 `quant_model_description.json`）只记录每层最终采用的精度标签，无法反推出离线制包时究竟用了哪种校准集或平滑算法（历史双机异构模型的两版描述快照对照见 [GLM 昇腾运行器与量化分册](glm-5-3-flash-ascend-runtime.md#双机-w8a8-逐层量化范围与-2058-vs-2081-gib-配方对照)）。

在 `v0.34.0` `vLLM Ascend` 主基线上，从方法名落到昇腾算子还有两条必须核对的硬边界：
- **静态与 PD 混合 `W8A8` 仅覆盖普通线性层**：静态 `W8A8` 与面向预填充/解码（`PD`）分离的 `W8A8_MIX` 都只注册了普通线性层（`linear`），不覆盖混合专家层；同时支持线性层与混合专家层（`moe`）的昇腾主力方案包括 `W8A8_DYNAMIC` 和 `W4A8_DYNAMIC`。
- **分块 FP8 按芯片和配方选路**。同一个分块 FP8 包，在昇腾 950 上用默认的 `fp8_mode="mxfp8"` 会多一次重定量，每 32 个元素共用一个尺度。选 `"native"` 可保留原有 `128×128` 块的尺度，须关闭动态 EPLB，MoE 还要求 `enable_fused_mc2=0`。A2/A3 在加载时抛出 `NotImplementedError`。被注意力吸收的 `kv_b_proj` 保留浮点，默认重定量还跳过归约维非 32 倍数的矩阵。

## 如何比较两个同为低位的模型包

看见 AWQ 中的 Activation-aware，要区分**用什么选通道**和**压缩什么**。原方法参考激活分布来保护重要通道，可以只压权重，例如 `W4A16`。PTQ 与 QAT 区分量化是否参与训练，动态与静态则看激活缩放系数何时产生。

同为 `W8A8`，还要比较 INT8 或 FP8 编码、分组方向、校准数据和保留浮点的层。更小的 `group_size` 需要更多缩放系数。换包后应重新做[量化验收](quantization-evaluation.md)。

## 从文件格式查到实际算子

即使芯片支持 INT4，也要确认打包格式、加载器和目标算子的分组读取方式一致。

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **把 `W8A8` 静态或 `W8A8_MIX` 标给 MoE 层** | `v0.34.0` 中 `W8A8` 与 `W8A8_MIX` 仅注册 `linear`，未注册 `moe` | 加载直接抛 `NotImplementedError`；混合专家层须改用 `W8A8_DYNAMIC` 或保持 `"FLOAT"` |
| **A2/A3 加载分块 FP8 包** | 缺少 FP8 矩阵乘能力，启动抛 `NotImplementedError` | 改用 ModelSlim INT8 包或 BF16 原包 |
| **融合层分片在描述文件里精度不一致** | 离线配方只给 `q_proj` 留浮点，但推理器把 `q/k/v` 融合成单个 `qkv_proj` | 加载期直接报分片精度不一致错误；同组融合投影必须保持一致的精度策略 |
| **拿校准集充当验收集或省去反离群样本** | 看到动态 `W8A8` 就跳过 `anti_dataset`，或用同一批校准 prompt 报评测分 | 离群尖刺未压平导致严重掉点，或验收虚高掩盖线上退化；坚持双集隔离与独立业务评测 |
| **把上游 `online` / `GGUF` / `bnb` 命令套到昇腾** | `vllm-gguf-plugin`、`vllm-bnb-plugin` 与上游 `online` 主要面向 GPU 生态 | 昇腾加载失败或落入不支持路径；昇腾优先以 ModelSlim 导出 `ascendV1` 配 `--quantization ascend` |
| **误用 `mindie_format` 或只导出前几层调试包** | ModelSlim 脚本默认导出 `ascendV1`，设 `mindie_format` 会切换描述文件名；`layer_count=0` 才处理全部层 | 文件后缀虽同为 `safetensors` 却无法按常规加载或半截未量化；交付前核对全层导出与描述文件 |

## 对照源码

### 怎么开

昇腾官方量化指南推荐将 `ModelSlim`（指南对应 `26.0.0`）产物通过 `--quantization ascend` 接入，`LLM-Compressor` 产物通过自带 `compressed-tensors` 配置识别；逐层选路细节见 [W8A8 与 Ascend 量化源码区](quantization.md#怎么开)。以 `Qwen3-30B-A3B` 的 `W8A8` 混合精度配方为例，在 `example/Qwen3-MOE` 目录执行离线制包（默认导出 `ascendV1` 与 `quant_model_description.json`，`layer_count=0` 处理全部层；若切到 `Qwen3-235B-A22B` 需按指南另加 `--rot` 开启旋转预处理，切到 `mindie_format` 会生成面向旧版昇腾 MindIE 推理引擎的描述文件名）：

```bash
python3 quant_qwen_moe_w8a8.py \
  --model_path /path/to/float-model \
  --save_path /path/to/quantized-model \
  --anti_dataset ../common/qwen3-moe_anti_prompt_50.json \
  --calib_dataset ../common/qwen3-moe_calib_prompt_50.json \
  --trust_remote_code True
```

若在上游支持的 GPU 平台上使用**加载时在线量化**，`--quantization` 选预设（如 `fp8_per_tensor`、`fp8_per_block`、`mxfp8`、`mxfp4` 或 `online`），`--quantization-config` 按 `linear`、`moe`、`ignore`（支持精确名、`re:` 正则与 `fnmatch` 通配）或逐层 `targets`（与 `linear`/`moe` 互斥）精细指定：

```bash
--quantization online \
--quantization-config '{"linear":{"weight":"fp8_per_tensor_static"},"ignore":["lm_head"]}'
```

`QuantSpec` 用 `_UNSET` 区分省略和显式空值。省略激活配置时继承预设，`activation: null` 则明确要求不量化激活。`hadamard_size` 须为 2 的幂。已量化检查点也可叠加 `--quantization-config` 为未量化层补做加载期压缩或覆盖激活格式。注意上游与昇腾插件允许按同名覆盖配置类（如 `mxfp8` / `modelopt_mxfp8`），且 `C8-MXFP` 仅适用于标准全注意力层并须显式传 `--kv-cache-dtype mxfp8`，不可仅凭参数字符串套用跨平台假设。

### 会报什么错

缺逐层描述键、融合分片精度不一致、`(quant_type, layer_type)` 组合未注册（如把 `W8A8`/`W8A8_MIX` 标到 `moe`），以及 `targets` 与 `linear`/`moe` 同时传参，都会在加载期直接报错；排查按“模型包元数据 → 方法识别 → 配置解析 → 层与融合分片 → 目标芯片算子”五步顺序定位最快。

### 开销和什么时候别开

`PTQ` 要承担离线校准、平滑搜索或逐块重构成本，`QAT` 还需完整微调资源；推理期有系数存储、动态量化、反量化与 `FRACTAL_NZ` 布局转换开销。缺少目标硬件算子支持、代表性校准覆盖或精度预算余量时，应先保留高精度基线，再按敏感度逐层缩小量化范围。

### 源码位置

- **通用量化、校准与算法论文**：校准流程与粒度定义见 PyTorch 量化实践指南 [S1]，`QAT` 伪量化与导出成本见 PyTorch QAT 说明 [S2]；`SmoothQuant` 等价缩放见论文 §4 [S3]，`AWQ` 通道保护与仅权重量化边界见论文 §3 [S4]，`GPTQ` 近似二阶信息与分块补偿见论文 §3–4 [S5]，`QLoRA` 冻结量化基座与低秩适配器见原论文 [S6]；`QuaRot` Hadamard 正交旋转与 `SpinQuant` 可学习旋转分别见原论文 [S20][S21]。
- **在线 Hadamard**。基线 `input_hadamard.py` 执行分块旋转 [C22][C23]，`online/base.py` 对 MXFP4 线性层开放该选项 [C24]。`main` 还会检查 `input_hadamard_fused`，由算子完成时跳过独立旋转 [C28]。
- **昇腾离线制包与注册实现（`v0.34.0`）**：`ModelSlim 26.0.0` 与 `LLM-Compressor` 官方指南见 `quantization.md` [S7]，`Qwen3-MoE` 双样本混合精度脚本见 `quant_qwen_moe_w8a8.py` [S8]；昇腾 `W8A8_MIX` 与静态 `W8A8` 仅注册 `linear` 见 `w8a8_pdmix.py` [C15] 与 `w8a8_static.py` [C16]，`W8A8_DYNAMIC` 覆盖 `linear` 与 `moe` 见 `w8a8_dynamic.py` [C17]，`W4A8_DYNAMIC` 双注册与 PLE 分组见 [C25][C26]，FP8 两种计算模式与硬件校验见 [C18][C27]，`C8-MXFP` 仅限标准全注意力层与 `--kv-cache-dtype mxfp8` 开关见 `modelslim_config.py` [C19]。
- **上游工具生态、加载期量化与独立插件（`v0.34.0`）**：上游量化工具与硬件兼容矩阵总览见 `docs/features/quantization/README.md` [S9]，加载期 `online` 量化配置、`targets`/`ignore` 与已量化包组合见 `online.md` [S10] 及 `vllm/config/quantization.py` [C13]，加载期 `meta` 设备占位与分块转权见 `online/fp8.py` [C14]；独立外部插件 `vllm-gguf-plugin` 与 `vllm-bnb-plugin` 入口见 `gguf.md` [S11] 与 `bnb.md` [S12]。
- **教学设定与推导边界**：`0.01` 误差传播、`256` 项 `INT4` 分组账、$x=(20,1)$ 通道缩放与 $x=(8,1,0,0) \to (4.5,3.5,4.5,3.5)$ 的 `INT3`/`INT4` Hadamard 量化对照采用教学示意数据 [A]，相应字节、步长与 $L_2^2$ 算术为静态推导 [D]；实际部署收益与质量掉点须按目标 NPU 与业务集实测确认。
