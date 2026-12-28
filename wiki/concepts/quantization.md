---
id: quantization
title: W8A8 与 Ascend 量化：怎样压到 8 位、按层与硬件怎么选路
type: feature
legacyAnchors:
  常见误解: 从权重文件到运行时还要检查什么
  生产边界与防坑速查表: 按硬件和量化格式定位加载失败
  量化是什么: 量化到底动了什么昇腾四族硬件选路全景
  为什么需要量化: 为什么需要量化显存带宽与真机提速真相
  怎么开: 昇腾量化上线命令配方与参数入口
summary: >-
  W8A8 把矩阵乘的权重和激活压到 8 位。实际显存和速度还取决于哪些层参与量化、芯片支持哪些算子，以及运行时是否要还原成浮点数。
aliases:
  - 量化
  - Quantization
  - W8A8
  - W8A8_DYNAMIC
  - W8A8_MIX
  - w8a8_pdmix
  - INT8
  - ModelSlim
  - AscendModelSlimConfig
  - AscendFp8Config
  - fp8_block
  - quant_model_description.json
  - 动态量化
  - 静态量化
  - 缩放系数
  - scale
  - zero-point
  - 零点
  - 对称量化
  - 非对称量化
  - 舍入
  - clipping
  - 截断
  - 反量化
  - dequantization
  - dtype
  - '--dtype'
  - '--quantization'
  - 模型计算精度
  - W4A8_DYNAMIC
  - W8A8_MXFP8
  - W4A4_MXFP4
  - pertoken_scale
  - deq_scale
  - quant_mode
  - model_dtype
chapters:
  - '04'
sources:
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/quantization.md#L1-L179'
  - >-
    https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/910/API/aolapi/context/ops-nn/aclnnDynamicQuant.md
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/quick_start/online/qwen3-0.6b-310p.inc.md#L1-L15'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L101-L349'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/utils.py#L140-L265'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/configs/modelslim_config.py#L253-L771'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/registry.py#L20-L62'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/configs/fp8_config.py#L26-L144'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/methods/w8a8/fp8_block.py#L124-L297'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/methods/w8a8/w8a8_dynamic.py#L60-L502'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_static.py#L33-L145'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_pdmix.py#L36-L93'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L281-L343'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/fused_moe/token_dispatcher.py#L162-L315'
  - 'vllm@62d4bc3c:vllm/config/model.py#L1403-L1505'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen3.py#L106-L121'
  - 'vllm@ced6857a:vllm/model_executor/models/qwen3_moe.py#L167-L213'
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L260-L292
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1584-L1590'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/methods/kv_cache/turboquant/config.py#L15-L110'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: matmul-and-weights
    kind: builds-on
    note: 矩阵乘讲清 Y=XW 与权重的存法，本页讲操作数换成低精度后多了哪两步
  - to: low-precision-formats
    kind: builds-on
    note: 先分清 BF16、INT8、FP8 与 MXFP 的底层编码和分组缩放，再看昇腾 W8A8 四步矩阵乘与逐层选路
  - to: device-memory
    kind: builds-on
    note: 权重常驻显存与 HBM 搬运带宽是启用量化的直接工程动因
  - to: moe
    kind: builds-on
    note: 稀疏 MoE 专家权重分片与路由激活是 W8A8_DYNAMIC 在专家层落地的直接对象
contradicts: []
updated: '2026-12-27'
origin: gap
rawSources:
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

同一份 `FP8` 权重文件，为什么在 Atlas 910B3 上加载后，显存占用可能与 BF16 接近？换成 INT8 的 W8A8，吞吐又为什么没有翻倍？

先把三个问题分开。文件里的数怎样编码，加载后用什么格式存，矩阵乘时又交给哪个算子？这三步可以用不同的精度。

## 量化到底动了什么？昇腾四族硬件选路全景

**量化（quantization）把一个张量换成位数更少的格式，同时保存一组缩放系数（scale），算完后再用它把少位数的数换回原来的数值范围。** 张量是模型里成批的数：权重是训练好、长期驻留的参数；激活（activation）是当前这批输入走到某一层时算出的中间结果。

BF16 是 16 位浮点格式，每个数占 2 字节；INT8 是 8 位整数，每个数占 1 字节，一共只能表示 -128 到 127 这 256 个值。从 BF16 换成 INT8，每个元素就从 2 字节变成 1 字节。下图先用真实数轴映射建立直觉——上方连续的 BF16 浮点值经共用缩放系数 `s = 0.1` 压入下方离散的 INT8 整数格（存储减半），超出上限的大数在 `+127` 边界处被硬截断，同时标明矩阵乘累加器、缩放尺与层间残差仍保留高精度：

```wiki-diagram
file: quantization-plate-scale-hook
```

动手选包之前，先对照下面这张**昇腾四族硬件选路总表**（基于全站默认 `vllm-ascend v0.30.0` 基线），把硬件能跑的路线和会踩的坑一次认清：

| 硬件代际与后端家族 | 推荐权重路线（`--quantization`） | 原生分块 `FP8`（`fp8_block`）实况 | 关键硬件前提与专页入口 |
|---|---|---|---|
| **Atlas A2（910B）** · `STANDARD` | **ModelSlim**（`--quantization ascend`）：`W8A8_DYNAMIC` / `W8A8` / `W8A8_MIX` / `W4A8` | **`v0.30.0` 静默反量化回 BF16（2× 显存零节省）**；`v0.34.0+` 启动直接抛 `NotImplementedError` | 常规配 `--dtype bfloat16`；无硬件 FP8 矩阵乘，勿直接部署社区 FP8 包 |
| **Atlas A3（910C）** · `STANDARD` | **ModelSlim**（`--quantization ascend`）：`W8A8_DYNAMIC` / `W8A8` / `W8A8_MIX` / `W4A8` | 同 A2：**`v0.30.0` 静默反量化回 BF16**；`v0.34.0+` 直接抛 `NotImplementedError` | 常规配 `--dtype bfloat16`；MoE 优先走融合通信 `FUSED_MC2` |
| **Atlas 300I DUO（310P）** · `COMPATIBILITY` | 兼容版 **ModelSlim**（`AscendModelSlimConfig310`） | **全程不支持**（平台不注册 `AscendFp8Config`，无 Ascend 执行路径） | 必须显式配 `--dtype float16`；MoE 通信固定走 `ALLGATHER` |
| **Ascend 950（A5）** · `STANDARD` | **ModelSlim**（含 `MXFP8`/`MXFP4`）或 **原生分块 `FP8`**（`--quantization fp8`） | `v0.30.0` 加载期经反量化再 `_mx_quantize` 重定量为 `MXFP8`（约 `1.031 B/元素`，引入二次量化）；`v0.34.0+` 新增 [`fp8_mode`](../params/fp8-mode-cc9d1189e501.md) 可选 `"native"` 原生 128×128 分块路径 | `kv_b_proj` 与 `in_features % 32 != 0` 的层仍保持模型浮点 |

认准硬件后，还要分清 **W8A8 的准确含义**：W 和 A 后的数字只交代这一层的权重（W）和参与矩阵乘的激活（A）都用 8 位表示，具体是 INT8 还是 8 位浮点（FP8 / MXFP8）取决于所选方案——例如 ModelSlim 的 `W8A8_DYNAMIC`、`W8A8` 与 `W8A8_MIX` 用 INT8，而原生分块 `fp8_block` 与 `W8A8_MXFP8` 用 8 位浮点。它也不等于模型里所有张量都变成 8 位：矩阵乘内部的累加器、缩放系数以及层间传递的隐藏向量（每个 [token](token.md)，即文本切出的离散编号对应的向量）仍保留高精度格式。

整组量化文档按工程决策拆成六篇，各守边界、互不重复：本页聚焦**缩放/零点/W8A8 四步矩阵乘原理与昇腾 `vllm-ascend` 按层、按硬件的选路和落地**；[低精度数值格式](low-precision-formats.md)拆解 BF16、FP16、INT8、FP8、FP4 与 MXFP8 的位域与分组编码；[量化方法与校准](quantization-methods.md)比较 PTQ/QAT、AWQ/GPTQ/SmoothQuant 与 ModelSlim 离线制包命令；[ND 与 NZ](tensor-layout.md)解释数值不变时怎样重排矩阵存储；[KV cache 量化](kv-cache-quantization.md)专讲历史 K/V 缓存的 `C8`/`mxfp8`/`TurboQuant` 压缩；[量化验收](quantization-evaluation.md)把数值误差、任务质量、四类显存开销与达标吞吐放到同一次对照里。

## 为什么需要量化？显存、带宽与真机提速真相

**在权重常驻显存的部署中，模型权重放在计算卡的内存里，执行时从内存层次读进计算单元；同一批元素存得越宽，权重载荷就越大。** 权重卸载是另一种部署方式，不能把常驻要求扩大到所有推理实现。

先看容量。大模型动辄几百亿、上千亿个参数：按 BF16 每个 2 字节算，1,000 亿个参数（示意）光权重就是 200 GB，单卡根本装不下。卡上的[设备内存](device-memory.md)（显存）除了权重，还要装 [KV cache](kv-cache.md)——生成文本时，模型把前面每个位置在每一层算出的 `k`、`v` 历史存下来，下一步直接读而不重算。权重占得越多，留给 KV cache 的就越少，并发请求数和最大上下文长度也跟着缩水。

再看带宽。普通自回归 Decode（逐词生成）里，每条请求通常只为一个新位置做前向，却要反复把本步用到的权重从显存搬进计算核（混合专家模型 **MoE** 只执行路由选中的专家，不能算成每步读取所有专家）。批次很小时，同一份权重服务的输入行很少，性能更容易卡在显存带宽上；而批内复用、缓存命中、算子分块与投机解码（一次前向验证多个位置）共同决定真实搬运流量。

把 16 位压成 8 位，同样权重元素的静态字节正好减半；在读取集合与次数相同的比较里，这部分搬运字节也减半。代价是近似误差、额外的缩放系数与动态量化开销，以及严格的硬件兼容边界。下面先把一个数怎么压、怎么还原算清楚，再装进一次完整的 W8A8 矩阵乘。

## 一个数怎样压下去、再还原回来

整数装不下 `0.26` 这样的小数，所以先定一个缩放系数 $s$，让每个数只记「它大约是 $s$ 的几倍」。先看最简单的**对称量化**：零点（下文说的整数偏移）固定为 0，只用一个正的缩放系数 $s$。量化与还原分别是：

$$q = \text{clamp}(\text{round}(x / s), -128, 127), \qquad \hat{x} = s \times q$$

先除以 $s$，$\text{round}$ 舍入到最近的整数，$\text{clamp}$ 把超出 $-128 \dots 127$ 的数截到边上；还原时乘回 $s$。恰好落在半格上的取整规则由具体算子规定，下面的示意数不涉及这种平局。

取 $s = 0.1$（示意），把四个数放进去算一遍：`0.26` 除以 `0.1` 是 `2.6`，舍入得到 `q = 3`，还原成 `0.3`，差的 `0.04` 是**舍入误差**；`1.04` 记成 `10`，`-0.18` 记成 `-2`；而 `13` 算出 `130`，超出了 INT8 的上限 `127`，只能硬截成 `127`，还原成 `12.7`，这 `0.3` 是**截断误差**。一批数共用一个缩放系数（整个张量一个，或每行、每列、每组各一个），多存的只是少量系数，大头的元素都从 2 字节压成 1 字节：

```wiki-diagram
file: quantization
```

**$s$ 取多大，本身是一笔取舍。** 没有截断、且先忽略浮点表示误差时，舍入误差最多半格（$s / 2$）；能存下的范围是 $-128s$ 到 $127s$。$s$ 取小，格子细但范围窄，大数容易截断；$s$ 取大，范围宽但格子粗。对包含非零有限值的一批数，常见对称取法是 $s = \max |x| / 127$，让最大绝对值正好落在 `127`（全零输入由算子单独处理）。图里四个数的最大绝对值是 `13`，按这个取法 $s = 13 / 127 \approx 0.102$，`13` 不再截断；但前三个数仍挤在 `3`、`10`、`-2` 上，格子很粗。**一个特别大的离群值会把 $s$ 拉大，拖累共用同一个 $s$ 的其余所有数**，下一节讲系数粒度时还会回到这一点。

**对称方案还有一处浪费：`0` 被锁在格子正中，$-128 \dots -1$ 这一半专给负数。** 如果一批数全是非负的（例如落在 `0` 到 `25.5` 之间），负半边 128 格就全空着；$s = 0.1$ 时正数只够到 `12.7`，`13` 直接被截断。**非对称方案**多存一个整数偏移 $z$，叫**零点（zero-point）**——实数 `0` 被记成哪个整数，$z$ 就是几：

$$q = \text{clamp}(\text{round}(x / s) + z, -128, 127), \qquad \hat{x} = s \times (q - z)$$

还原时多一次减法。取 $z = -128$，`0` 记成 `-128`，`25.5` 记成 `127`，256 格全归正数。下图把两种零点设定在全正数区间上的格位利用率和源码落点并排对照：

```wiki-diagram
file: quantization-fig-zero-point
```

用同样 $s = 0.1$ 对比两者的结果（示意数）：

| 原始数 $x$ | 对称量化（$z = 0$） | 非对称量化（$z = -128$：压成整数 $q \to$ 乘回还原 $\hat{x}$） |
|---|---|---|
| `13` | $q = 127$（`130` 超上限被截断）$\to \hat{x} = 12.7$ | $q = \text{round}(13 / 0.1) + (-128) = 130 - 128 = 2 \to \hat{x} = 0.1 \times (2 - (-128)) = 0.1 \times 130 = 13.0$ |
| `0.26` | $q = 3 \to \hat{x} = 0.3$ | $q = \text{round}(0.26 / 0.1) + (-128) = 3 - 128 = -125 \to \hat{x} = 0.1 \times (-125 - (-128)) = 0.1 \times 3 = 0.3$ |

`0.26` 的舍入误差和对称时一样是 `0.04`，`13` 这次原样还原。在 `vllm-ascend v0.30.0` 的 `W8A8_DYNAMIC` 实现（`AscendW8A8DynamicLinearMethod` 与 `AscendW8A8DynamicFusedMoEMethod`）中，激活按 token 对称量化，不存激活零点；权重文件里每个输出通道虽然也带了一个 `weight_offset` 参数，动态矩阵乘内核并不使用它，因此后文公式可以忽略零点。真正用上激活偏移的，是静态 `W8A8` 给整张激活张量存的那一份 `input_offset`。

## 放进一次矩阵乘：W8A8 的四步

线性层做的是矩阵乘：输出里的每个数，是一行激活和一列权重逐个相乘再相加的结果，见[矩阵乘与权重](matmul-and-weights.md)。INT8 W8A8 把两边都按上一节的办法压成 INT8，用整数做乘加，最后再把系数乘回来：

```wiki-diagram
file: quantization-intuition
```

图里的四步就是 W8A8 的全过程：

1. **权重按输出通道压。** 输出通道指权重矩阵在输出维度上的一列，这一列负责算出输出向量里的一个位置。每列自己求一个缩放系数，整列的数除以它，再舍入、截断到 INT8 的范围。这一步在部署前离线做完，存进权重文件。
2. **激活按 token 压。** 每次前向都要做一次：激活矩阵里一行是一个 token 的向量，每行自己求一个缩放系数。
3. **整数乘加。** 两份 8 位整数相乘相加，中间结果用更宽的整数累加，降低溢出风险；具体累加类型和可承受的求和长度仍受算子约束。
4. **乘回两个缩放系数。** 一个输出元素来自「这一行激活 × 这一列权重」，所以还原时乘的就是这一行的系数乘这一列的系数，输出重新变回 BF16。

把四步合起来看一个输出元素：忽略零点时 $\hat{y} = s_x \times s_w \times \sum_i q_{x,i}\, q_{w,i}$，$\sum$ 表示把每个位置 $i$ 上的两个整数之积全部加起来。整数部分先全部加完，两个系数最后一起乘上去；能这样提到外面，是因为同一行激活共用一个 $s_x$，同一列权重共用一个 $s_w$。

下面用一组与软件版本无关的 3 通道数值算例建立手算直觉（其中 `12 B` 与 `6 B` 仅计 6 个元素本身，不含缩放系数与累加器，不代表后文 `Qwen3-8B` / `Qwen3-30B-A3B` 的真实层维度）。按「最大绝对值 ÷ 127」取系数走一遍：

```wiki-diagram
file: quantization-dot
```

对照上图逐步核对四个环节的数值（历史 3 通道玩具教学示意数）：

| 步骤 | 算式与结果 | 时机与说明 |
|---|---|---|
| 1. 权重按列压成 INT8 | $w = [0.40, -2.54, 0.86]$，$s_w = 2.54 / 127 = 0.02$，$q_w = \text{round}(w / 0.02) = [20, -127, 43]$ | 部署前离线做好，存进权重文件 |
| 2. 激活按行压成 INT8 | $x = [0.523, -0.31, 1.27]$，$s_x = 1.27 / 127 = 0.01$，$q_x = \text{round}(x / 0.01) = \text{round}([52.3, -31, 127]) = [52, -31, 127]$ | 每次前向按当前输入现算 |
| 3. 宽整数乘加 | $52 \times 20 + (-31) \times (-127) + 127 \times 43 = 1040 + 3937 + 5461 = 10438$ | 3 项已超 INT8 上限 `127`，须用更宽整数累加 |
| 4. 乘回系数与原数对照 | $\hat{y} = 0.01 \times 0.02 \times 10438 = 2.0876$；直接用原数算 $y = 0.523 \times 0.40 + (-0.31) \times (-2.54) + 1.27 \times 0.86 = 2.0888$ | 反量化恢复数值范围，与精算值 `2.0888` 仅差 `0.0012` |

$$\hat{y} = 0.01 \times 0.02 \times (52 \times 20 + (-31) \times (-127) + 127 \times 43) = 0.0002 \times 10438 = 2.0876$$

两个结果只差 `0.0012`，来源是 `0.523` 被舍入成了 `0.52`（`0.003 × 0.40 = 0.0012`），其余几个数正好落在格子上；图中 `2.0876` 是乘回系数后的数学值，最终存成 BF16 时还要按该类型舍入。注意第 3 步：3 项就加到 `10438`，早就超出 INT8 的 `127`；真实的一行有几千项，所以累加要用更宽的整数。

缩放系数不参与整数乘加，只在第 4 步用上。数值范围完全靠它恢复，所以系数本身必须用较高精度保存，也必须跟着权重一起搬。

**系数的粒度是一笔取舍。** 整个张量共用一个系数最省元数据（系数这类跟着数据一起存的附加信息），但一个离群值就会把系数拉大，其余的数被挤到很少的几个整数上。按输出通道、按行或按更小的分组（例如 32 个元素一组）各给一个系数，可以把离群值的影响限制在更小范围，代价是增加元数据；最终误差仍取决于数据与量化规则，还要看算子支持哪种粒度。

## 省下什么，付出什么

按 INT8 存权重，同一批矩阵元素本身的字节数正好是 BF16 的一半。拿 `v0.30.0` 主基线标准模型 `Qwen3-8B`（`hidden_size = 4096`，32 个注意力头、每头 128 维，共 36 层）里单层注意力输出投影 `o_proj` 的完整矩阵形状 `4096 × 4096` 算一笔，系数和偏移按每个输出通道各一个计：

| 统计项（`Qwen3-8B` 单层 `o_proj`：`4096 × 4096 = 16,777,216` 个元素） | 算式 | 字节数与折算 | 占 BF16 比例 |
|---|---|---|---|
| 按 BF16 存权重 | `16,777,216 × 2 B` | `33,554,432 B = 32,768 KiB = 32 MiB` | `100%` |
| 按 INT8 存权重主体 | `16,777,216 × 1 B` | `16,777,216 B = 16,384 KiB = 16 MiB` | `50.00%` |
| 逐输出通道系数与偏移（按模型参数类型 BF16 各 `2 B` 计） | `4096 × 2 × 2 B` | `16,384 B = 16 KiB`（加载后动态路径另存一份 FP32 scale 副本） | `≈ 0.05%` |
| **INT8 连同系数与偏移合计** | `(16,384 KiB + 16 KiB) ÷ 32,768 KiB` | **`16 MiB + 16 KiB`** | **`≈ 50.05%`** |

把镜头拉到整层与整模型，节省同样直观：

- **`Qwen3-8B` 稠密多层感知机（MLP，`intermediate_size = 12288`）**：包含 `gate_proj`、`up_proj`（各 `[12288, 4096]`）与 `down_proj`（`[4096, 12288]`）三个各含 `12288 × 4096` 个元素的权重矩阵。单层 BF16 占 `288 MiB`，36 层合计 `10.125 GiB`；换成 INT8 后权重主体降到单层 `144 MiB`、36 层合计 `5.0625 GiB`，系数和偏移仅占千分之一量级。
- **`Qwen3-30B-A3B` 稀疏专家层（48 层、每层 128 个路由专家、`hidden_size = 2048`、`moe_intermediate_size = 768`）**：128 个专家每层共 `603,979,776` 个权重元素。BF16 单层 `1,152 MiB`、48 层专家部分 `54 GiB`；换成 INT8 后单层 `576 MiB`、48 层合计 `27 GiB`（多卡专家并行的单卡占用见后文）。

**但“权重减半”绝不等于“速度翻倍”。** 拿本站 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md) 中 `M=2048, K=4096, N=4096` 的 Stream-47 Steps 2–4 实测算子微基准一拆，就能看清多出来的动态量化核与 Eager 核间等待是如何稀释甚至反转纸面提速的：

| 算子链路（Ascend 910B3 Stream-47，`M=2048, K=4096, N=4096`） | BF16 均值（核心 / 利用率） | W8A8 动态均值（核心 / 利用率） | 相对 BF16 比值 |
|---|---|---|---|
| **纯矩阵乘算子 Duration** | `MatMulV3`：**`256.61 µs`**（`AI_CORE / 20`，`96.82%–97.01%`） | `QuantBatchMatmulV3`：**`195.61 µs`**（`MIX_AIC / 20+20`，`91.17%–92.85%`） | **`1.312×`** |
| **叠加独立动态量化核 Duration 之和**（未与前序归一化融合） | `256.61 µs` | DynamicQuant（`AIV / 40`，`31.79 µs`）+ `195.61 µs` = **`227.41 µs`** | **`1.128×`** |
| **连同前序 AddRmsNorm 算子 Duration 之和** | `63.58 + 256.61` = **`320.19 µs`** | `65.04 + 31.79 + 195.61` = **`292.45 µs`** | **`1.095×`** |
| **同流端到端跨度（`t_end,last − t_start,first`，含核间 `Wait Time`）** | **`388.26 µs`**（`376.44–395.08 µs`） | **`457.90 µs`**（`453.10–461.18 µs`） | **`0.848×`** |

纯矩阵乘 Duration 确实快了 `1.312×`，但一旦独立的 DynamicQuant（含向量量化计算与一次额外 HBM 往返）没有和前序归一化融合，两算子 Duration 之和的提速就缩至 `1.128×`，再算上前序 `AddRmsNorm` 仅剩 **`1.095×`**；而在未开图模式消解算子间调度等待的 Eager 单流回放中，W8A8 链路多出 1 次算子切分带来的核间 `Wait Time`（仅 `QuantBatchMatmulV3` 启动前即达 `127.95–135.97 µs`）直接把 Stream-47 端到端跨度反推至 `457.90 µs`（**`0.848×`**）。这也解释了为什么量化后能否真正提速，高度依赖**是否处于带宽受限区间**、**量化步能否被算子融合吃掉**以及**图模式是否收紧核间下发间隙**。

除算子融合外，落地前还要算清三笔真实代价：

- **近似误差**：舍入误差和截断误差都会进入该层输出并逐层累积；每次更换权重精度或离线导出配方，都必须重新跑[量化验收](quantization-evaluation.md)。
- **辅助参数、布局转换与跨硬件回退**：缩放系数和偏移随权重一起常驻；加载后权重还要转置，并按策略转为昇腾偏好的分形块布局（`FRACTAL_NZ`，简称 NZ，见 [ND 与 NZ](tensor-layout.md)），动态方案还会为权重系数多建一份 `FP32` 副本。更危险的是硬件失配：在 `v0.30.0` 中，把原生分块 FP8（`fp8_block`）权重放到 Atlas A2 / A3 上，加载期会**静默反量化回 `model_dtype`**（通常是 BF16，`2 B/元素`），等于 0 节省；从 `v0.34.0` 起直接在 A2 / A3 抛 `NotImplementedError` 拒绝启动。至于 Atlas 300I DUO（`310P`），它走 `COMPATIBILITY` 兼容后端，平台只注册 `AscendModelSlimConfig310`、不注册 `AscendFp8Config`，且 `model_dtype` 为 FP16，全程不支持原生 FP8。
- **只有被量化的层才省**：精度按层生效，代码写死或描述文件保留为高精度的投影（如路由器门控、部分注意力分支、词表输出头）不会缩小。

| 存同一个权重矩阵 | 权重元素 | 另外要存与实际落点 |
|---|---|---|
| BF16 | 2 字节 | 无 |
| INT8（`W8A8_DYNAMIC` / `W8A8`） | 1 字节 | 每输出通道 `weight_scale` 与 `weight_offset`（动态方案加载后另建 `weight_scale_fp32` 副本；静态方案另存整张量标量 `input_scale`、`input_offset`，以及**逐输出通道** `quant_bias`（`int32`）与 `deq_scale`（BF16 下 `fp32`、FP16 下 `int64`，`4096` 通道 BF16 合计 `32 KiB`）） |
| 原生 FP8（`fp8_block`）在 Ascend 950 | `v0.30.0` 经反量化再 `_mx_quantize` 重定量为 `MXFP8` 1 字节；`v0.34.0+` 可借 [`fp8_mode`](../params/fp8-mode-cc9d1189e501.md) 切 `"native"` 原生 128×128 分块 | `mxfp8` 路径每 32 个归约元素配 1 字节 `uint8`/E8M0 缩放（约 `1.031 B/元素`），`kv_b_proj` 与 `in_features % 32 != 0` 的层退回 2 字节浮点 |
| 原生 FP8（`fp8_block`）在 A2 / A3（`v0.30.0`） | 加载后静默展开为 `model_dtype`（通常 BF16，2 字节） | 原 `weight_scale_inv` 解析后释放，但权重本身占 2 字节（`v0.34.0+` 与 `main` 启动即抛 `NotImplementedError`） |
| 原生 FP8（`fp8_block`）在 300I DUO（310P） | 无 Ascend 执行路径（不支持） | `COMPATIBILITY` 后端不注册 `AscendFp8Config`（仅注册 `AscendModelSlimConfig310`），`model_dtype` 为 FP16 |

最后提醒一句：权重省下的字节不会一比一变成 KV cache 额度。设备还要为 NZ 补齐、激活量化张量和算子工作区留出空间，实际可用容量必须以启动后的[显存探测](kv-cache-memory-profiling.md)为准。

## 动态量化、静态量化与 PD 混合（`W8A8_MIX`）

`vllm-ascend` `v0.30.0` 里的 INT8 W8A8 有三套最常碰到的线性层方案，全都以 INT8 保存权重并按输出通道配权重系数，区别在于**激活系数什么时候确定**，以及**在预填充与解码分离（PD 分离，Prefill-Decode disaggregation）部署里怎么按节点角色切分**：

| 方案名 | 激活系数何时定 | 激活系数粒度 | 覆盖层类型（`v0.30.0`） | 适用场景与代价 |
|---|---|---|---|---|
| `W8A8_DYNAMIC` | 每次前向按当前输入现算 | 每个 token 一个（对称量化） | `linear` + `moe` | 跟着当前输入范围走，免去激活校准；运行时多一步动态量化算子（可被共享专家预量化或融合算子吸收） |
| `W8A8`（静态） | 部署前校准定好，写进权重文件 | 激活整张量 `input_scale` / `input_offset`；逐输出通道 `quant_bias` / `deq_scale` | **仅 `linear`**（无 `moe`） | 前向省掉求激活系数那一步；真实输入偏离校准分布时截断误差风险更高 |
| `W8A8_MIX` | 加载静态缓冲区；前向按节点角色选 | `kv_consumer`（解码端 / `kv_both` 混部端）走静态，预填充端与普通混部走动态 | **仅 `linear`**（已移除 `moe`） | 同一份带静态参数的权重在 PD 分离时让解码端吃静态低开销、预填充端保动态精度；注册名是 `W8A8_MIX`，不是 `W8A8_PDMIX` |

动态方法只建 INT8 权重和逐输出通道的 `weight_scale`、`weight_offset`。静态方法在建参数时除了为激活留出整张量共享的标量 `input_scale`、`input_offset` 外，还按**每个输出通道**建了 `quant_bias`（`int32`，把偏置预先换成整数加进累加器）和 `deq_scale`（BF16 下 `float32`、FP16 下 `int64`，把整数乘加结果乘回输出范围的反量化系数）。`W8A8_MIX` 写在 `w8a8_pdmix.py` 里，同时持有一份静态方法对象和一份动态方法对象。加载权重时按静态路径把全套系数装进显存，执行时读取 `kv_transfer_config.is_kv_consumer`：在 PD 分离的 decode（解码）节点或 `kv_both` 上走静态 `AscendW8A8LinearMethod`，在 prefill（预填充）节点或未开 PD 分离的混部实例上走动态 `AscendW8A8DynamicLinearMethod`。下图拆出了这套组合对象与 PD 角色分派路径：

```wiki-diagram
file: quantization-fig-w8a8-mix-pd
```

除了这三套 INT8 方案，`v0.30.0` 的 Ascend 注册表与配置系统还覆盖了更高压缩率或浮点低精度的方案家族（各种数值表示细节见[低精度格式](low-precision-formats.md)，离线算法与工具导出见[量化方法](quantization-methods.md)）：

| 方案家族 | 注册 scheme 名与支持层类型（`v0.30.0`） | 核心特征与边界 |
|---|---|---|
| 原生分块 FP8 | `fp8`（`linear`, `moe`），`deepseek_v4_fp8` 配置（查 `("fp8", "ds_linear" / "ds_w4a8_moe")`） | `AscendFp8Config` 仅在标准后端（`STANDARD`）注册，强制要求 `weight_block_size` 且 `activation_scheme == "dynamic"`；950 上转为 MXFP8，A2 / A3 在 `v0.30.0` 静默反量化回 `model_dtype`（通常是 BF16）；310P 为 `COMPATIBILITY` 兼容后端，不注册 `AscendFp8Config`、不支持原生 FP8 |
| FP8 / MXFP8 方案 | `W8A8_MXFP8`（`linear`, `moe`）、`W8A8FP8_DYNAMIC`（`linear`, `moe`） | 使用 8 位浮点 `E4M3` 元素或每 32 项共用 1 字节 `E8M0` 指数块缩放；另有独立配置入口 `mxfp8` / `modelopt_mxfp8` |
| W4A8 方案 | `W4A8_DYNAMIC`（`v0.30.0` **仅 `moe`**，`v0.32.0rc+` 补齐 `linear`）、`W4A8_MXFP`（`linear`, `moe`） | 4 位整数/MXFP4 权重配 8 位动态激活，把权重再减半 |
| W4A4 / 仅量化权重（Weight-Only） | `W4A4_MXFP4`（`linear`, `moe`）、`W4A4_DYNAMIC` / `W4A4_FLATQUANT_DYNAMIC` / `W4A4_MXFP4_FLATQUANT`（`linear`）；`W4A16` / `W4A16_MXFP4`（`moe`）、`W8A16`（`linear`） | `W4A4` 把线性层激活也压到 4 位；`W4A16`/`W8A16` 只压权重、计算前反量化回 16 位 |
| KV Cache 量化（另行配置） | `C8` / `FAKQuant` / `INT8_DYNAMIC` / `C8-MXFP` / `turboquant_4bit_nc` | 压历史 K/V 或潜向量而非权重；`C8-MXFP` 要求 `block_size % 512 == 0`，`TurboQuant` 限 BF16 + A2/A3，详见 [KV cache 量化](kv-cache-quantization.md) |

“动态”没有承诺整个量化流程都不需要数据。若离线权重处理还用到异常值平滑、裁剪搜索或输出误差优化，仍可能需要代表性样本；详见[量化方法中的校准](quantization-methods.md#校准是在做什么动态量化还需要吗)。

## 放到 `v0.30.0` 标准部署：两个 8 位分别从哪来

把视野放回 `v0.30.0` 主基线的标准模型：稠密代表 `Qwen3-8B`（张量并行 **TP** 部署）与稀疏 MoE 代表 `Qwen3-30B-A3B`（128 个路由专家；按 8 卡专家并行 **EP8** 分到 8 张卡时，每卡放 16 个专家）。加载 ModelSlim 导出的 `W8A8_DYNAMIC` 权重包时，权重和激活两条 8 位轨道各自这样走过：

**权重侧是离线产物，加载后完成转置、布局重排与辅助缩放构造：**

- **普通线性层（`AscendW8A8DynamicLinearMethod`）**：加载期按「输出维 × 输入维」建 INT8 `weight` 与逐输出通道 `weight_scale`、`weight_offset`。装完后在 `process_weights_after_loading` 中将矩阵转置为 `[输入维, 输出维]` 并连续化；当 `act_quant_type == torch.int8` 时按策略转为昇腾分形块布局 `FRACTAL_NZ`，同时压平 `weight_scale` 并多存一份 `FP32` 副本 `weight_scale_fp32`（转置方向与数学形状的对应见[矩阵乘与权重](matmul-and-weights.md#开销和什么时候别开)）。
- **稀疏 MoE 层（`AscendW8A8DynamicFusedMoEMethod`）**：每卡本地专家合成两块三维大权重 `w13_weight`（合并 gate 与 up）和 `w2_weight`（down），加载后同样转置为算子方向。当 `quant_type == QuantType.W8A8` 时，直接调 `torch_npu.npu_format_cast(..., ACL_FORMAT_FRACTAL_NZ)` 转成 NZ 布局，并构造 `w13_weight_scale_fp32`。注意常规路径下 `w2_weight_scale` **不**额外复制 FP32 副本；只有开启融合通信计算算子 `enable_fused_mc2 == 1` 时，才把 `w13_weight_scale` 与 `w2_weight_scale` 一起打包为 INT64 的 `fused_w1_scale` / `fused_w2_scale`。

**激活侧在每次前向现算，或沿预量化与融合算子直接复用：**

- **稠密 Linear 轨道**：拿到 BF16 输入后，先调 `npu_dynamic_quant` 按 token 算出 INT8 激活与每行一个 FP32 `pertoken_scale`，再送入 `npu_quant_matmul` 乘加并恢复 BF16 输出。在支持通信计算重叠的路径（例如共享专家）里，`prepare_input_for_overlap` 会把提前量化的结果打成 `PreparedLinearInput`，线性层直接消费，省掉重复量化。
- **稀疏 MoE 轨道**：若前一步 **dispatch**（把 token 向量派发到持有选中专家的卡）已经带着 `quant_mode=2` 传回了 INT8 激活和 `dynamic_scale`，专家入口直接复用。进入 `apply_gmm1_act_quant` 后，开启 `fusion` 的通信计算融合（**MC2**）路径调用 `grouped_matmul_swiglu_quant_weight_nz`，一次完成第一段分组矩阵乘、门控线性单元激活（**SwiGLU**）与再量化；非融合 MC2 路径则先跑 INT32 输出的 `npu_grouped_matmul`，再接 `npu_dequant_swiglu_quant`；Prefill 阶段按条件走 `swiglu_quant` 或 `npu_swiglu` + `npu_dynamic_quant`。下图把两条执行轨道并排对照：

```wiki-diagram
file: quantization-fig-linear-moe-pipeline
```

拿 `Qwen3-30B-A3B` 按 EP8（每卡 16 个专家，`hidden_size = 2048`，`moe_intermediate_size = 768`）算一笔单卡单层 MoE 权重与缩放系数的比例：

| 张量项（`Qwen3-30B-A3B` EP8 每卡 16 专家，单层） | 元素数与算式 | 单卡单层字节数 | 全模型 48 层与占比 |
|---|---|---|---|
| `w13` + `w2` INT8 权重主体 | `w13`: `16 × (2 × 768) × 2048 = 50,331,648`；`w2`: `16 × 2048 × 768 = 25,165,824`；合计 `75,497,472 × 1 B` | `73,728 KiB = 72.0 MiB`（BF16 为 `144 MiB`） | **48 层 INT8 主体 `48 × 72 MiB = 3.375 GiB`**（BF16 为 `6.75 GiB`） |
| `w13` 系数与偏移（BF16） | `16 × 1536 × (2 B + 2 B)` | `98,304 B = 96.0 KiB` | 随离线权重加载 |
| `w2` 系数与偏移（BF16） | `16 × 2048 × (2 B + 2 B)` | `131,072 B = 128.0 KiB` | 随离线权重加载 |
| 加载后另存 `w13_weight_scale_fp32` | `16 × 1536 × 4 B` | `98,304 B = 96.0 KiB` | 动态路径加载后构造 FP32 副本 |
| **辅助缩放参数合计** | `(96.0 + 128.0 + 96.0) KiB = 320.0 KiB` | **`320.0 KiB`** | **`320.0 KiB ÷ 73,728.0 KiB ≈ 0.43%`** |

辅助参数只有千分之四量级，真正占显存的是权重主体。但加载后的 NZ 对齐填充、运行时量化输出和工作区另占显存，实际可用容量仍以显存探测为准。历史双机 16 卡异构模型 `GLM-5.3-Flash` 的 `42` 层 MoE 专家权重（`17.72 GiB/卡`）与 `20.58` vs `20.81 GiB` 两版量化配方明细已归档至[GLM 昇腾运行时分册](glm-5-3-flash-ascend-runtime.md#双机-w8a8-逐层量化范围与-2058-vs-2081-gib-配方对照)。

### 哪些矩阵是 8 位，哪些保持 BF16

**量化不是全模型一键开关，而是「模型建层是否接配置」与「配置类逐层查表/硬件适配」两道门共同决定的。** 下图画出了 `v0.30.0` 下 `AscendModelSlimConfig`（ModelSlim 路线）与 `AscendFp8Config`（原生 block-wise FP8 路线）两套主流配置的完整分流路径：

```wiki-diagram
file: quantization-flow
```

走 ModelSlim 路线（`AscendModelSlimConfig`）时，每层按名字去查权重目录里的 `quant_model_description.json`，核心规则分两类：

- **融合分片模块（位于 `packed_modules_mapping`，如 `qkv_proj`、`gate_up_proj`、`experts`）**：必须逐片查 `quant_description[shard_key]`。任意子分片缺失键名直接抛 `KeyError`（仅 Gemma4 `k_eq_v` 省略 `v_proj` 属例外）；同组各分片标了不同精度直接抛 `ValueError` 拦截。
- **非融合模块（如 `o_proj`、`down_proj`、`gate`、`lm_head` 与 `VocabParallelEmbedding` `embed_tokens`）**：通过 `quant_description.get(prefix + ".weight")` 查表。查到 `"FLOAT"` 或键名缺失时统一返回 `None`，不抛 `KeyError`，分别回退为 `AscendUnquantizedLinearMethod`、`AscendUnquantizedFusedMoEMethod` 或 `UnquantizedEmbeddingMethod` 按浮点加载；查到具体方案名时再拿 `(quant_type, layer_type)` 去方法注册表取实现类。

走原生分块 FP8 路线（`AscendFp8Config`）时，除了遵循 `ignored_layers` 跳过名单外，在 Ascend 950 上重排为 MXFP8 还有两类自动回退：被多头潜注意力（MLA）或稀疏融合注意力（SFA）后端吸收的 `kv_b_proj`（`layer.prefix` 以 `kv_b_proj` 结尾），以及输入归约维 `in_features` 不能被 `32` 整除的层，均保持 `model_dtype` 浮点而不转成 MXFP8。从 `v0.34.0` 起，Ascend 950 还新增了 [`fp8_mode`](../params/fp8-mode-cc9d1189e501.md) 开关（默认 `"mxfp8"`，显式设为 `"native"` 可直跑原生 `128 × 128` 分块 FP8 矩阵乘），而 Atlas A2/A3 则直接启动拒载，不再静默展开。

落到 `v0.30.0` 主基线代表模型 **`Qwen3-8B` 与 `Qwen3-30B-A3B`** 上（具体哪一层压成 8 位、哪一层标 `"FLOAT"`，仍以实际部署权重包里的 `quant_model_description.json` 为准）：

| 模型与模块 | 建层时是否传入 `quant_config` | `AscendModelSlimConfig` 常见落点（取决于权重包描述） |
|---|---|---|
| `Qwen3-8B` 注意力与 MLP（`qkv_proj`、`o_proj`、`gate_up_proj`、`down_proj`） | 是 | 查 `quant_model_description.json`：标 `W8A8_DYNAMIC` / `W8A8` 等走量化方法，标 `"FLOAT"` 保持模型浮点 |
| `Qwen3-8B` `embed_tokens` 与 `lm_head` | 是 | `embed_tokens` 缺条目或标 `"FLOAT"` 均走 `UnquantizedEmbeddingMethod`；`lm_head` 常规配方通常标 `"FLOAT"` 保持 BF16 |
| `Qwen3-30B-A3B` 注意力线性投影（`qkv_proj`、`o_proj`）与共享专家变体 `shared_expert` | 是 | 属于 `linear` 层类型：常规配方可设为 `W8A8_DYNAMIC`、静态 `W8A8` 或 `W8A8_MIX`，或标 `"FLOAT"` |
| `Qwen3-30B-A3B` 路由专家 `experts`（`moe` 层类型） | 是 | **静态 `W8A8` 与 `W8A8_MIX` 仅注册 `linear`，标到 `experts` 会直接抛 `NotImplementedError`**；常规 MoE 专家须标 `W8A8_DYNAMIC`（或 `W4A8_DYNAMIC` / `"FLOAT"`） |
| `Qwen3-30B-A3B` 路由器 `gate`（及带共享专家变体的 `shared_expert_gate`） | `gate` 传 `quant_config`；配置 `shared_expert_intermediate_size > 0` 时 `shared_expert_gate` 传 `None` | `Qwen3-30B-A3B` 无共享专家，带共享专家的同构变体中 `shared_expert_gate` 代码写死不量化；路由器 `gate`（全卡复制线性层 `ReplicatedLinear`）常规配方标 `"FLOAT"` 保留高精度打分 |

当异构混合模型混入线性注意力、多路残差与多模态视觉塔时（如双机 `GLM-5.3-Flash` 两版历史描述快照的逐部件锁浮点清单），完整核查表见[GLM 昇腾运行时分册](glm-5-3-flash-ascend-runtime.md#双机-w8a8-逐层量化范围与-2058-vs-2081-gib-配方对照)。历史状态的降精度对象是 KV cache，收益和误差都另算，见 [KV cache 量化](kv-cache-quantization.md)。

### 为什么 EP dispatch 搬的是 int8

MoE 的 **dispatch** 要把每个 token 的隐藏向量发到持有它选中专家的卡上。在 `v0.30.0` 里，MoE 走哪条通信路径由硬件家族的 `moe_comm_policy` 决定（开启低秩微调适配器 **LoRA** 叠加 EP 时例外走全对全 `ALLTOALL`）：

- **Atlas A2**（`CAPACITY_AND_EXPERT_DENSITY`）：同时满足「每卡专家数 $\le 24$、EP $\ge 16$、本轮 token 数 $\le$ `mc2_tokens_capacity`」时选通信计算融合 [MC2](collective-communication.md#mc2)，否则走全收集 `ALLGATHER`。
- **Atlas A3**（`FUSED_OR_CAPACITY`）：按条件优先选融合版 `FUSED_MC2`，其次 `MC2` 或全对全 `ALLTOALL`。
- **Ascend 950 / A5**（`CAPACITY_AND_WORLD_SIZE`）：在 `FUSED_MC2`、`MC2`、`ALLGATHER`、`ALLTOALL` 之间按容量与规模选路。
- **Atlas 300I DUO（310P）**：固定走 `ALLGATHER`。

进入 MC2 路径后，通信量化按去程与返程分别决策：

- **去程 dispatch**：对于 `QuantType.W8A8` 与 `QuantType.W4A8` 这类整数方案，`dispatch_with_quant` 为真；未显式覆盖 `comm_quant_mode` 时固定传 **`quant_mode = 2`**，在发送前把隐藏向量就地压成 **INT8** 并附带每 token 一个 4 字节 FP32 `dynamic_scale`。这样既把派发张量载荷砍半，又省掉专家端入口重复做一次动态量化。在 Ascend 950 的微缩放 MXFP 方案上，dispatch 则使用 **`quant_mode = 4`**（FP8 E4M3FN / MXFP4 + E8M0 缩放）。
- **返程 combine**：专家算完后输出回到 BF16，汇总回源卡默认 **`quant_mode = 0`**（不压缩通信），仅 `W8A8MXFP` 默认走 `4`，或由用户显式覆盖 `combine_quant_mode` / `comm_quant_mode`。注意 `W8A8FP8` 与 `MXFP` 有各自的目标类型，不能仅凭「8 位」推断所有方案的 dispatch 都传 INT8；普通整数方案下 combine 默认不量化的原因，源码注释未作说明。

下图把四族策略选路、去程 INT8 dispatch、专家端直接复用与返程 BF16 combine 串在同一张立体拆解图上：

```wiki-diagram
file: quantization-plate-mc2-dispatch
```

以 `Qwen3-30B-A3B`（`hidden_size = 2048`）与常规宽隐层（`hidden_size = 4096`，示意）为例，对比单个 `(token, 专家)` 副本在 MC2 dispatch 时的纯张量载荷（实际链路字节还需加上路由索引、对齐填充与通信元数据，整次通信量见[通信库 · 数据精度和本地计算](cann-hccl.md#数据精度和本地计算怎样影响通信)，路径见[专家并行](expert-parallel.md)）：

| 隐藏维设定 | BF16 单 `(token, 专家)` 载荷 | `quant_mode = 2`（INT8 激活 + FP32 `dynamic_scale`） | 压缩后占比 |
|---|---|---|---|
| `Qwen3-30B-A3B`（`H = 2048`） | `2048 × 2 B = 4,096 B` | `2048 × 1 B + 4 B = 2,052 B` | **`≈ 50.10%`** |
| 常规宽隐层（`H = 4096`，示意） | `4096 × 2 B = 8,192 B` | `4096 × 1 B + 4 B = 4,100 B` | **`≈ 50.05%`** |

把静态权重压缩、原生 `fp8_block` 在不同昇腾芯片上的实际落点，以及此处 MoE `MC2 dispatch` 的单副本通信载荷合在一张比例图里对照，可以直接看清哪些环节按预期减半、哪些环节因缩放元数据或硬件回退产生偏移：

```wiki-diagram
file: quantization-savings-and-dispatch
```

## 昇腾量化上线命令配方与参数入口

上线前先把三个常被混用的加载参数彻底分清，不要用同一个“精度参数”一锅煮：

| 参数 | 默认值 | 实际控制什么 |
|---|---|---|
| `--dtype` | `"auto"` | 配置模型的浮点权重/激活类型（`auto`、`half`/`float16`、`bfloat16`、`float`/`float32`）；`auto` 会按平台与架构能力过滤（FP32 会降到平台偏好类型，pooling 在允许 FP16 时优先 FP16）。不会改掉代码写死 FP32 的 router，也不会把 INT8 权重还原成浮点 |
| `--quantization` | `None` | 选择与权重包匹配的量化配置；**`None` 只表示未显式传参，绝不是关闭模型自带量化** |
| `--load-format` | `"auto"` | 选择权重加载器与文件读取路径，详见 [Worker 加载入口](npu-worker-lifecycle.md#怎么开) |

在 `v0.30.0` 中，`NPUPlatform.supported_quantization` 共开放 **6 项**入口：`ascend`、`compressed-tensors`、`fp8`、`deepseek_v4_fp8`、`modelopt_mxfp8` 与 `mxfp8`。其中 `ascend` 对应 ModelSlim（`AscendModelSlimConfig`），而 `W8A8_DYNAMIC`、`W8A8`、`W8A8_MIX` 等逐层方案写在权重目录的 `quant_model_description.json` 内，**不直接填在 `--quantization` 上**；社区原生分块 FP8 权重包则对应 `fp8`（`AscendFp8Config`）。如果看到上游教程写 `--quantization online`、`bitsandbytes` 或 `GGUF`，参见[量化发生在哪个环节](quantization-methods.md#文件已经量化加载时量化每步量化各发生在什么时候)，切勿把 CUDA 入口直接套回昇腾。

量化识别分两层顺序完成：第一层由上游 `ModelConfig._verify_quantization` 读模型 `config.json` 的量化标记、校验平台支持及与显式参数的冲突（冲突直接抛错）；第二层由 `NPUPlatform` 调用 `maybe_auto_detect_quantization` 补充探测——`v0.30.0` 按顺序查 `quant_model_description.json`（→ `ascend`）、`config.json` 中的 `compressed-tensors` 与 `fp8`（自 `v0.32.0rc` 起收敛为**仅探测 `quant_model_description.json`**，其余归口上游第一层）。**仅在这第二层**，若用户已显式传了不同方法名，会打印 warning 并保留用户值；未传参时才写回探测结果并重建 `quant_config`。

下面给出四套昇腾生产中可直接复制运行的命令配方（每段独立一条 `vllm serve`，无行尾干扰注释）：

**配方 A：Atlas A2 / A3 四卡 MoE ModelSlim `W8A8_DYNAMIC`（生产主力）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
vllm serve /models/Qwen3-30B-A3B-W8A8 \
    --served-model-name qwen3-30b-a3b \
    --dtype bfloat16 \
    --quantization ascend \
    --tensor-parallel-size 4 \
    --enable-expert-parallel \
    --gpu-memory-utilization 0.88 \
    --max-model-len 16384
```

- **为什么这样配**：权重目录内已含 `quant_model_description.json`（专家层与投影标为 `W8A8_DYNAMIC`），通过 `--quantization ascend` 进入 `AscendModelSlimConfig` 逐层查表；A2/A3 保持 `--dtype bfloat16`，避开原生 FP8 静默展开坑；水位留到 `0.88` 为 NZ 转换、FP32 缩放副本与录图留足预算外余量。

**配方 B：PD 分离 Decode 端 `W8A8_MIX`（D 端静态低开销、P 端动态保精度）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3
export VLLM_LOGGING_LEVEL=INFO
vllm serve /models/Qwen3-8B-W8A8-MIX \
    --dtype bfloat16 \
    --quantization ascend \
    --tensor-parallel-size 4 \
    --gpu-memory-utilization 0.85 \
    --kv-transfer-config '{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_consumer","kv_port":"30000","kv_connector_extra_config":{"prefill":{"dp_size":1,"tp_size":4},"decode":{"dp_size":1,"tp_size":4}}}'
```

- **为什么这样配**：权重包描述文件将线性层标为 `"W8A8_MIX"`（**不是** `"W8A8_PDMIX"`）并携带完整静态参数；Decode 实例声明 `kv_role: "kv_consumer"`（或混部 `kv_both`）时前向自动命中静态 `AscendW8A8LinearMethod`，同时配齐 `kv_port` 与 `prefill`/`decode` 拓扑参数以满足 Mooncake 握手。Prefill 实例使用同一份权重包、只需把 `kv_role` 改为 `"kv_producer"` 即可自动走动态 `AscendW8A8DynamicLinearMethod`（注意 `W8A8_MIX` 仅注册 `linear`，MoE 专家层仍须标 `W8A8_DYNAMIC` 或 `"FLOAT"`）。

**配方 C：Atlas 300I DUO（`310P`）兼容后端 `W8A8`（强制 `FP16` + 关 `npugraph_ex`）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0
export VLLM_LOGGING_LEVEL=INFO
vllm serve /models/Qwen3-8B-W8A8 \
    --dtype float16 \
    --quantization ascend \
    --tensor-parallel-size 1 \
    --max-num-seqs 8 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY","cudagraph_capture_sizes":[1,2,4,8]}' \
    --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":false}}'
```

- **为什么这样配**：310P 走 `COMPATIBILITY` 兼容后端，平台仅注册 `AscendModelSlimConfig310` 而不注册 `AscendFp8Config`；按官方 310P 指南必须显式指定 `--dtype float16`，并配合 `FULL_DECODE_ONLY` 小档位捕获与关闭 `enable_npugraph_ex`。

**配方 D：Ascend 950 原生分块 `FP8`（`v0.30.0` 默认重排 `MXFP8`；`v0.34.0+` 可切换原生分块）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3,4,5,6,7
export VLLM_LOGGING_LEVEL=INFO
vllm serve /models/DeepSeek-R1-FP8 \
    --dtype bfloat16 \
    --quantization fp8 \
    --tensor-parallel-size 8 \
    --enable-expert-parallel \
    --gpu-memory-utilization 0.88
```

- **为什么这样配**：在 `v0.30.0` 的 Ascend 950 上，加载带 `weight_block_size` 且 `activation_scheme == "dynamic"` 的原生分块 FP8 检查点会自动重排为 `MXFP8`；若升级到 `v0.34.0+` 且需保留原始 `128 × 128` 分块缩放直算，可在该命令追加 `--additional-config '{"fp8_mode":"native"}'`（需同时满足无 `--enable-eplb` 且 MoE 关闭 `enable_fused_mc2`，详见 [`fp8_mode`](../params/fp8-mode-cc9d1189e501.md)）。

**叠加 KV cache 量化与「什么时候别开」：**

- 若要在标准全注意力层启用 ModelSlim 的 `C8-MXFP` 缓存量化，必须显式传入 `--kv-cache-dtype mxfp8`（权重包虽带 `fa_v.scale` 等配方，不传参仅告警不生效；若同时声明 `fa_quant_type` 则 `FAKQuant` 让位给 `C8-MXFP`），并确保 `--block-size` 为 `512` 的倍数（不传时静默改写为 `512`）。`TurboQuant` 则对应 `--kv-cache-dtype turboquant_4bit_nc`（详见 [KV cache 量化](kv-cache-quantization.md)）。
- **什么时候别开量化**：手头没有配套量化权重包与描述文件时；调试阶段需要与 BF16 浮点实现严格逐位对齐时；目标 `(quant_type, layer_type)` 尚未注册时；或在 A2/A3（`v0.30.0` 静默展开 2× 显存、`v0.34.0+` 报错）与 310P（不注册 `AscendFp8Config`）上直接部署原生 `fp8_block` 包时。已量化的层若要退回浮点，必须换用真实的浮点权重，**只改 JSON 标签或 `--dtype` 无法找回离线丢失的精度**。每次切换精度配方时，务必连带记录 checkpoint 版本、描述文件、`vllm-ascend` / `vllm` 版本、芯片型号与端到端评测结果。

## 从权重文件到运行时还要检查什么

以 `fp8_block` 为例，Atlas A2 / A3 在 `v0.30.0` 加载时会还原为 `model_dtype`，通常是每元素 2 字节的 BF16。到 `v0.34.0` 和 `main`，同一组合会抛出 `NotImplementedError`。300I DUO（310P）的 `COMPATIBILITY` 后端只注册 `AscendModelSlimConfig310`，模型类型为 FP16，不支持原生 FP8。

嵌入表、路由器、标为 `FLOAT` 的输出头，以及模型明确排除的线性注意力或视觉塔，可能保留 BF16 或 FP32。查[各层选路](#哪些矩阵是-8-位哪些保持-bf16)时，还要把矩阵乘与周围的算子分开。归一化、SwiGLU、路由打分与 combine 加权仍需浮点运算。MC2 分发可以发送 INT8 数据和 FP32 系数，普通 TP 部分和与默认 `quant_mode=0` 的 combine 仍用 BF16。

静态量化省去现场求激活系数的步骤，动态量化可跟随输入范围。比较时使用同一组输入和校准条件，分别测精度、吞吐和[可用 KV 空间](kv-cache-memory-profiling.md)。布局填充、FP32 缩放系数副本、`W8A8_MIX` 双缓冲和工作区都会改变结果。

## 按硬件和量化格式定位加载失败

按线上排查难度从高到低（**静默失效与显存翻倍 → 加载与运行期拦截 → 缓存量化与配置红线**）收束高频边界：

| 风险层级与症状 | 真实根因与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
|---|---|---|
| **静默展开 · 原生 `fp8_block` 放到 A2 / A3 显存翻倍（`v0.34.0+` 改为硬拦截）** | A2/A3 无硬件 FP8 矩阵乘；310P 为 `COMPATIBILITY` 后端不注册 `AscendFp8Config`；950 上 `kv_b_proj` 与 `in_features % 32 != 0` 回退浮点 | `v0.30.0`/`v0.32.0rc` 在 A2/A3 静默反量化回 `2 B` BF16（易 OOM），`v0.34.0+` 直接抛 `NotImplementedError`；A2/A3 请用 ModelSlim `INT8 W8A8` |
| **静默失效 · `C8-MXFP` 权重包未传参或未显式设 `--block-size`** | 权重包带 `fa_v.scale` 等配方但未传 `--kv-cache-dtype mxfp8` 仅告警不生效；未显式传 `--block-size` 静默改写为 `512`，显式传非 512 倍数抛 `ValueError` | 必须显式传 `--kv-cache-dtype mxfp8` 且保证 `--block-size` 为 `512` 倍数 |
| **运行期拦截 · MoE 专家数不匹配（`Number of global experts mismatch`）** | `W8A8_DYNAMIC` MoE 运行时检测到 router 列数与逻辑专家数不符（如 `Qwen3-30B-A3B` 应为 `128` 列） | 核对权重文件、config 专家数与描述文件一致性；MoE 通信排查见 [EP 会报什么错](expert-parallel.md#会报什么错) |
| **加载期硬拦截 · `W8A8_MIX` 拼错名或把 `W8A8`/`W8A8_MIX` 标到 `moe`** | PD 混合方案注册名为 `"W8A8_MIX"`（非 `"W8A8_PDMIX"`），且与静态 `"W8A8"` 均**仅注册 `linear`**（已移除 `moe`） | 抛 `NotImplementedError: Currently, vLLM Ascend doesn't support quant_type=%s for layer_type=%s`；MoE 专家层改用 `W8A8_DYNAMIC` 或 `"FLOAT"` |
| **加载期硬拦截 · 融合层分片不一致、缺键或空值** | 融合模块（`qkv_proj`、`gate_up_proj`）各子分片精度不同抛 `ValueError: Not all shards...`；未命中跳过条件且缺权重键抛 `KeyError`（Embedding 缺键回退浮点不报错）；键值为空抛 `ValueError: Could not determine quantization type` | 校验 `quant_model_description.json` 同组分片一致性及后补 MTP 层键名完整性 |
| **加载期硬拦截 · 原生 FP8 缺分块或非动态激活、参数名拼错** | 已有 `weight_block_size` 但 `activation_scheme != "dynamic"` 时上游父类 `Fp8Config` 先抛 `ValueError`；缺 `weight_block_size` 时昇腾 `_verify_block_quantization()` 抛 `NotImplementedError`；`--dtype` / `--quantization` 拼错或与 `config.json` 冲突报 `Unknown dtype` / `Unknown quantization method` / `does not match` | 仅用带 `weight_block_size` 且 `dynamic` 的分块 FP8 包，并核对 CLI 参数与权重目录描述 |
| **启动期硬拦截 · `TurboQuant` 硬件与运行器门槛** | `--kv-cache-dtype turboquant_4bit_nc` 限 BF16 + A2/A3；Route A（SFA）禁混开 `enable_sparse_sfa_c8` / `xlite_graph_config`；Route B（DeepSeek V4）在 `v0.30.0` 须配 `VLLM_USE_V2_MODEL_RUNNER=1`，禁开 CP / KVPP / PD 传输且须具备 `NnopbaseSupportTensorV2` | 缺前提直接抛 `ValueError`，逐项核对模型类型、硬件、并行开关与运行器版本 |
| **配置红线 · 误改 JSON 标签企图“恢复浮点”** | 把已量化 INT8 权重在描述文件里的标签改成 `"FLOAT"` 或仅改 `--dtype` | 无法找回离线量化已丢弃的精度，且易触发张量类型不匹配；退回浮点必须提供真实浮点权重 |

## 对照源码

### 源码位置

本节锚定 `v0.30.0` 默认主基线（`vllm@ced6857a` + `vllm-ascend@c09d3e20`），`v0.32.0rc`、`v0.34.0` 与 `main` 的四版本演进对比见上方版本切片：

- **官方量化文档与硬件指南**：ModelSlim、LLM-Compressor 与原生分块 FP8 官方入口及 950 vs 非 950 差异见官方量化指南 [S1]；CANN `aclnnDynamicQuant` 逐 token 对称量化与按行绝对最大值求 scale 公式见 CANN 文档 [S2]；Atlas 300I DUO（310P）必配 `--dtype float16`、限档与关闭 `npugraph_ex` 见官方 310P 快速上手 [S3]。
- **昇腾量化注册、探测与 ModelSlim 分派（`vllm-ascend@c09d3e20`）**：6 项 `supported_quantization`、仅 `STANDARD` 后端注册 `AscendFp8Config` 与 310P `COMPATIBILITY` 仅注册 `AscendModelSlimConfig310` 见 `platform.py` [C4]；自动探测顺序与 warning 规则见 `quantization/utils.py` [C5]；`AscendModelSlimConfig` 逐层查表、融合分片一致性、`"FLOAT"` 跳过、`VocabParallelEmbedding` 缺键回退与 `C8-MXFP` 映射见 `modelslim_config.py` [C6]；`(quant_type, layer_type)` 方案注册表见 `registry.py` [C7]；`C8-MXFP` `block_size % 512 == 0` 守卫与 `TurboQuant` Route A/B 校验见 `utils.py` 与 `turboquant/config.py`（来源 19–20）。
- **昇腾原生 FP8、W8A8 实现与 EP 通信量化（`vllm-ascend@c09d3e20`）**：原生 FP8 的 `weight_block_size` 与 `activation_scheme == "dynamic"` 强制校验见 `fp8_config.py` [C8]；`fp8_block.py` 在 950 上重排 MXFP8（`kv_b_proj` 与 `in_features % 32 != 0` 回退浮点）及 A2/A3 静默反量化回 `model_dtype` 见 `fp8_block.py` [C9]；`W8A8_DYNAMIC` 线性与 MoE 后处理、专家数校验、`FRACTAL_NZ`、`weight_scale_fp32` / `fused_w1_scale`、`PreparedLinearInput` 及融合算子分支见 `w8a8_dynamic.py` [C10]，静态 `W8A8` 整张量激活参数见 `w8a8_static.py`（来源 11），`W8A8_MIX` 仅注册 `linear` 并按 `is_kv_consumer` 分派静/动态见 `w8a8_pdmix.py` [C12]；四族硬件策略与 EP dispatch `quant_mode=2/4` / combine 默认 `0` 见 `hardware_profile.py`（来源 13）与 `token_dispatcher.py` [C14]。
- **上游配置校验与模型建层（`vllm@ced6857a`）**：`dtype`/`quantization` 默认与 `_verify_quantization` 冲突拦截见 `vllm/config/model.py` [C15]；`Qwen3-8B` 与 `Qwen3-30B-A3B` 各子模块 `quant_config` 传参及 `shared_expert_gate` 写死 `None` 见 `qwen3.py` 与 `qwen3_moe.py`（来源 16–17）。
- **真机实测、推导与待核边界**：`Ascend 910B3`（`M=2048, K=4096, N=4096`）实测 BF16 `AddRmsNorm`（`63.58 µs`）+ `MatMulV3`（`256.61 µs`）对比未融合 W8A8 `DynamicQuant`（`31.79 µs`）+ `QuantBatchMatmulV3`（`195.61 µs`）微基准见 910B3 实测基线 [M18]；半格舍入/截断误差界、`Qwen3-8B`（`o_proj` `50.05%`、MLP `10.125 → 5.0625 GiB`）、`Qwen3-30B-A3B`（EP8 `72 MiB/层` 与 `320 KiB ≈ 0.43%` 辅助账）及 MC2 dispatch 单副本载荷（`4,096 → 2,052 B`、`8,192 → 4,100 B`）由结构参数推导 [D]；四数量化与 3 通道点积为教学示意设定 [A]；具体离线权重包 `quant_model_description.json` 逐层配方、NZ 填充与工作区峰值、各精度端到端任务评测分差及整数 combine 默认 `quant_mode=0` 的设计动因仍须结合目标权重包实测核定 [I]。
