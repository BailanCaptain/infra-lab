---
id: low-precision-formats
title: BF16、INT8、FP8 与 FP4：位数一样，数值为什么不一样
type: concept
origin: gap
summary: >-
  从 FP32、FP16、BF16 与 INT8 出发，拆解 FP8、HiF8、NF4、MXFP8、MXFP4 与 NVFP4
  的位域分配和块级缩放；区分权重文件精度、加载后 HBM 驻留格式与 Cube 实际计算类型，对照 vllm-ascend v0.34.0 下
  A2/A3、310P 与 Ascend 950 的四族选路边界。
aliases:
  - FP32
  - FP16
  - BF16
  - bfloat16
  - INT4
  - NF4
  - NormalFloat
  - FP8
  - FP4
  - MXFP
  - MXFP8
  - MXFP4
  - NVFP4
  - HiF8
  - HiFloat8
  - E4M3
  - E5M2
  - E2M1
  - E8M0
  - 指数
  - 尾数
  - 低精度格式
  - 分组缩放
  - 浮点量化
  - Ascend910B
  - Ascend910C
  - 昇腾910B
  - 昇腾910C
  - A2精度
  - A3精度
  - 昇腾推理精度
  - FP8模型加载
  - 原生FP8
  - BF16推理
  - FP16推理
legacyAnchors:
  怎么开: 检查点加载选路与报错边界
  会报什么错: 检查点加载选路与报错边界
  开销和什么时候别开: 检查点加载选路与报错边界
  开箱部署配方报错拦截与开销取舍: 检查点加载选路与报错边界
  生产边界与防坑速查表: 检查点加载选路与报错边界
  常见误解: 昇腾-910b910c-只能跑-fp8-推理吗
  真正节省多少缩放系数也要算进字节账: 真正节省多少缩放系数也要计入有效字节
chapters:
  - '04'
order: 10
sources:
  - >-
    https://www.opencompute.org/documents/ocp-microscaling-formats-mx-v1-0-spec-final-pdf
  - >-
    https://docs.nvidia.com/deeplearning/transformer-engine-releases/release-2.8/user-guide/examples/fp8_primer.html
  - >-
    https://developer.nvidia.com/blog/introducing-nvfp4-for-efficient-and-accurate-low-precision-inference/
  - 'https://arxiv.org/abs/2409.16626'
  - >-
    https://public-download.obs.cn-east-2.myhuaweicloud.com/ascend/%E6%98%87%E8%85%BE950%20NPU%E6%9E%B6%E6%9E%84%E7%99%BD%E7%9A%AE%E4%B9%A6.pdf#page=17
  - 'https://arxiv.org/html/2609.19969v1'
  - >-
    https://github.com/deepseek-ai/DeepInfer/blob/774ce244b87cc0eb8d4b94ab9f5de2ab22049f01/deepinfer/model_executor/layers/tilelang_ops/asc/kv_quant.py
  - >-
    https://www.hiascend.com/doc_center/source/en/canncommercial/850/API/aolapi/context/ops-nn/aclnnMatmul.md
  - 'https://arxiv.org/html/1905.12322v3'
  - 'https://arxiv.org/html/2209.05433v2'
  - 'https://arxiv.org/abs/2305.14314'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/quantization.md#L75-L137'
  - 'vllm-ascend@4fdaeb39:docs/source/getting_started/quick_start/online/qwen3-0.6b-310p.inc.md#L2-L16'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/fp8_config.py#L24-L193'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/fp8_block.py#L17-L665'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L568-L576'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L428-L571'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_mxfp8.py#L57-L96'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w4a4/w4a4_mxfp4.py#L73-L118'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/kv_cache/mxfp_c8.py#L51-L103'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_pdmix.py#L36-L93'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/kv_cache/hif8_c8.py#L17-L90'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1544-L1559'
relations:
  - to: hardware-devices
    kind: builds-on
    note: 先按完整产品型号分清 A2/A3、310P 与 Ascend 950，再核对量化后端与算子精度
  - to: ai-core
    kind: builds-on
    note: 区分格式可存储、加载期可转换与 Cube/Vector 计算单元能直接原生执行
verified: [releases/v0.34.0]
evidence: C
contradicts: []
updated: '2026-12-28'
rawSources:
  - >-
    raw/sha256-8a13605a3f78792aa6388de030d5716f3f3b9a70111131c3c3983706b9876e1b.md
  - >-
    raw/sha256-8be59806c72e15777245016e3f54cbfc1399ecea07a6a6a354b7c462d9d2b54f.md
---

## 一个数占四位，为什么还要带一把尺子

`4` 个二进制位一共只有 $2^4 = 16$ 种编码，装不下任意连续小数。**FP4** 指 4 位非均匀浮点元素（切勿等同于格距均匀的 4 位整数 `INT4`）；**scale** 是缩放系数，用来把这 `16` 个离散格拉升或压缩到当前数据的真实幅度区间。写入时先把原值除以 `scale` 再就近落到最近的可表示格，读取时再把格上的值乘回 `scale`。

拿教学示意数 `2.8` 和系数 `0.5` 走一遍：`2.8 ÷ 0.5 = 5.6`，在四位 `E2M1` 规则里没有 `5.6`，只能落到最近的 `6`。显存里实际保存的是 `6` 对应的四位编码以及同组系数 `0.5`；读取时算 $6 \times 0.5 = 3$——每个元素省下了存储空间，代价是 `2.8` 舍入成了 `3`：

```wiki-diagram
file: low-precision-intuition
```

数值载荷和同组 `scale` 是不可拆散的一对：一旦分片、转置或缓存换入打乱了对应关系，读回值就会整体漂移（这属于格式错配，而非量化固有的舍入误差）。在[请求全旅程](request-journey.md)与[请求全景](request-overview.md)中，权重从磁盘加载进 **HBM**、激活进入 [AI Core](ai-core.md) 的 **Cube / Vector** 单元、历史状态写入 **KV cache**，三者各有独立的格式约定，且矩阵乘累加器还会使用更宽的 `INT32` 或 `FP32`（完整的四步量化乘加与选路见下一站[量化总览](quantization.md)）。

## FP32、FP16、BF16 与整数：范围和分辨率怎样取舍

在二进制科学计数法中，非零规格化浮点数的绝对值记为 $1.x \times 2^n$（小数点前的隐含 `1` 不占存储位）：**指数位 $n$** 决定能跨多大的数量级（动态范围），**尾数位 $x$** 决定同一数量级区间里能切多细（局部分辨率）：

| 元素格式 | 每元素位数 | 符号 / 指数 / 尾数位 | 核心数值特征与取舍 |
| --- | --- | --- | --- |
| `FP32` | 32 位（4 B） | `1 / 8 / 23` | 动态范围宽、分辨率细，存储与带宽开销最大 |
| `FP16` | 16 位（2 B） | `1 / 5 / 10` | 比 `BF16` 多 `3` 位尾数（局部细 `8` 倍），但 `5` 位指数范围窄（最大有限值 `65504`） |
| `BF16`（Brain Floating Point） | 16 位（2 B） | `1 / 8 / 7` | 保留 `FP32` 完整 `8` 位指数跨度、抗溢出强，牺牲 `3` 位尾数分辨率 |
| `INT8 / INT4` | 8 位 / 4 位 | 均匀整数，无指数尾数 | 格距均匀，完全依赖外部 `scale`（及可选零点 `zero-point`）还原幅度 |
| `NF4`（4-bit NormalFloat） | 4 位 | 正态分布分位数 16 值查表 | 源自 QLoRA 微调，配合分组缩放与双重量化（见[量化方法](quantization-methods.md)），非硬件原生 FP4 |
| `FP8`（`E4M3 / E5M2`） | 8 位（1 B） | `1 / 4 / 3` 或 `1 / 5 / 2` | `E4M3` 最大有限值 `448`（更细），`E5M2` 最大有限值 `57344`（更宽），特殊值编码不同 |
| `HiF8`（HiFloat8） | 8 位（1 B） | `1` + 可变 `Dot` + 可变 `E / M` | 字节内靠 `Dot` 标记动态调配指数与尾数位宽，绝非 `E4M3` 别名 |

```wiki-diagram
file: low-prec-specimen-bits
```

拿区间 $[1, 2)$（指数固定 $n = 0$）验证分辨率：`FP16` 的 `10` 位尾数切成 $2^{10} = 1024$ 份（间距 $2^{-10} \approx 0.0009766$），`BF16` 的 `7` 位尾数仅切成 $2^7 = 128$ 份（间距 $2^{-7} = 0.0078125$）。此外，即便 `FP8` 自带指数位，单字节指数跨度依然有限，工程权重量化、分块 `fp8_block`（文件内权重按 `1 B` `float8_e4m3fn` 存储、每 `weight_block_size` 分块配一个 `float32` `weight_scale_inv`，默认重定量路径在 `process_weights_after_loading` 还原尺度后释放 `weight_scale_inv`）、`MXFP8` 与 `C8-MXFP` 缓存**普遍仍须配套外部块级、通道级或逐 token `scale`**；并且同一 FP8 检查点可在 `ignored_layers` / `modules_to_not_convert`（如多模态 `visual.merger.*`）中保留未量化浮点层，不可假定整目录全层同一精度。

## FP4 的误差怎样进入一次计算，离群值又怎样拉粗整把尺子

四位浮点 **`E2M1`**（`1` 位符号、`2` 位指数、`1` 位尾数）共 `16` 种编码，含 `+0` 与 `-0` 两个零编码，对应 **`15` 个不同有限值**——其中 `8` 个非负编码对应 `0, 0.5, 1, 1.5, 2, 3, 4, 6`（负数对称）。取向量 $x = (0.3, 1.2, 2.8)$ 与高精度 $w = (1, -1, 2)$ 做点积，对比正常共用 $s = 0.5$ 与同组闯入一个离群大值 `24`（被迫将整组系数拉粗到 $s = 4$）时的结果：

| 推演步骤（教学示意数） | 正常同组（共用 $s = 0.5$） | 同组混入离群大值 `24`（被迫改用 $s = 4$） |
| --- | --- | --- |
| 1. 原值除以 `scale` | $(0.3, 1.2, 2.8) \div 0.5 = (0.6, 2.4, 5.6)$ | 前三项除以 $4$ 得 $(0.075, 0.3, 0.7)$（`24 ÷ 4 = 6` 恰好不溢出） |
| 2. 舍入到最近的 `E2M1` 格 | 落到 $(0.5, 2, 6)$ | 前三项被挤到 $(0, 0.5, 0.5)$ |
| 3. 乘回 `scale` 得读回值 $\hat{x}$ | $(0.5, 2, 6) \times 0.5 = (0.25, 1, 3)$ | $(0, 0.5, 0.5) \times 4 = (0, 2, 2)$，小数细节塌缩 |
| 4. 与 $w = (1, -1, 2)$ 做点积 | 精算 $y = 4.7$；量化后 $\hat{y} = 5.25$（差 $+0.55$） | 前三项子点积跌至 $0 \times 1 + 2 \times (-1) + 2 \times 2 = 2.0$ |

$$y = 0.3 \times 1 + 1.2 \times (-1) + 2.8 \times 2 = 4.7, \qquad \hat{y}_{s=0.5} = 0.25 \times 1 + 1 \times (-1) + 3 \times 2 = 5.25$$

右列直接点破了低比特量化的核心矛盾：**只要同一个缩放组里闯入一个异常大值（outlier），整把尺子就被迫拉粗，组内原本占多数的小数纷纷塌向 `0` 或粗格**。缩小分组长度（微缩放）以及在量化前做平滑或旋转变换，正是为了把离群值的破坏半径关进小笼子。

## FP8、HiF8、MX 与 NVFP4 各在定哪一层规则

阅读规范与源码时，先把**单元素位域编码**与**小组共享缩放尺（MX，Microscaling 微缩放）**拆成两层。同样一串 8 位比特 `00111100`，换一套位域规则就会读出完全不同的数：

| 解读格式 | 符号 / 指数 / 尾数切分 | 偏置与阶码还原 | 尾数还原 $(1 + m)$ | 读出的十进制值 |
| --- | --- | --- | --- | --- |
| 按 `FP8 E4M3`（偏置 `7`）读 `00111100` | `0` / `0111` / `100` | $7 - 7 = 0 \Rightarrow 2^0 = 1$ | $1 + 2^{-1} = 1.5$ | **`1.5`** |
| 按 `FP8 E5M2`（偏置 `15`）读 `00111100` | `0` / `01111` / `00` | $15 - 15 = 0 \Rightarrow 2^0 = 1$ | $1 + 0 = 1.0$ | **`1.0`** |

```wiki-diagram
file: low-prec-fig-outlier-and-decode
```

在分组缩放层，主流微缩放方案的分组粒度与尺度类型各不相同，**同叫 `E2M1` 绝不代表张量能直接互喂内核**：

| 名称 | 元素编码与块缩放规则 | 兼容性核对要点 |
| --- | --- | --- |
| `FP8 E4M3 / E5M2` | 8 位单元素，指数/尾数与 `NaN / Inf` 变体（如 `e4m3fn`）不同 | 须精确对齐具体变体名 |
| `HiF8` | 8 位单元素，含符号、`Dot` 标记位与可变指数/尾数 | 字节不可与 `E4M3` 混读 |
| `FP4 E2M1` | 4 位单元素（物理常两元素打包进 `uint8`），尚未绑定外部缩放粒度 | 仅声明 `E2M1` 不足以确定张量布局 |
| **OCP `MXFP8`** | 沿归约维每 **`32` 个 `FP8`（常 `E4M3`）** 共享 `1 B` **`E8M0`**（纯 $2^k$ 指数尺） | 离群值仅影响所属 `32` 元素微块；每元素有效占 `1.03125 B` |
| **OCP `MXFP4`** | 每 **`32` 个 `E2M1`** 共享 `1 B` **`E8M0`** scale | `E2M1` + `32` 项分组 + `E8M0` 三者绑定 |
| **NVIDIA `NVFP4`** | 每 **`16` 个 `E2M1`** 配 `1 B` `E4M3` 局部 scale + 整张量 `FP32` 全局 scale | 双层缩放且 `16` 项一组，不可与 `MXFP4` 混喂内核 |

## 真正节省多少，缩放系数也要计入有效字节

以 `32` 元素微块为基准：`BF16` 占 $32 \times 2 = 64\text{ B}$；`MXFP8` 含 $32\text{ B}$ 载荷加 $1\text{ B}$ `E8M0` 共 $33\text{ B}$；`MXFP4` 含 $16\text{ B}$ 载荷加 $1\text{ B}$ `E8M0` 共 $17\text{ B}$：

$$\text{Bytes}_{\text{MXFP8}} = \frac{32 + 1}{32} = 1.03125\text{ B/elem}, \qquad \text{Bytes}_{\text{MXFP4}} = \frac{16 + 1}{32} = 0.53125\text{ B/elem} \quad (\text{较 BF16 省 } 73.4375\%)$$

落到 **`Qwen3-8B`** 单层 `o_proj`（`4096 × 4096 = 16.78M` 元素）与 **`Qwen3-30B-A3B`** 全 `48` 层路由专家（每层 `128` 专家 × `3 × 2048 × 768`，共 `28.99B` 元素）：

| 格式方案 | 32 元素微块（每元素有效字节） | `Qwen3-8B` 单层 `o_proj` | `Qwen3-30B-A3B` 48 层路由专家总计 | 较 `BF16` 比例 |
| --- | --- | --- | --- | --- |
| `BF16` 基线 | `64 B`（`2.00000 B`） | `32.00 MiB` | `54.00000 GiB` | `100.00%` |
| `INT8`（逐输出通道 `BF16` scale+offset） | 载荷 `32 B` + 通道级摊销 | `16.00 MiB + 16 KiB` | `27.00 GiB` + `84 MiB` | `50.05% / 50.15%` |
| `MXFP8`（`32×E4M3 + 1B E8M0`） | `33 B`（`1.03125 B`） | `16.00 + 0.50 = 16.50 MiB` | `27.00 + 0.84375 = 27.84375 GiB` | `51.5625%` |
| `MXFP4`（`32×E2M1 + 1B E8M0`） | `17 B`（`0.53125 B`） | `8.00 + 0.50 = 8.50 MiB` | `13.50 + 0.84375 = 14.34375 GiB` | `26.5625%` |
| `NVFP4`（`16×E2M1 + 1B E4M3` + 张量 `FP32`） | `18 B`（`0.56250 B`）+ `4 B`/张量 | `8.00 + 1.00 = 9.00 MiB`（`+4 B`） | `13.50 + 1.6875 = 15.1875 GiB`（`+4 B`/张量） | `≈ 28.13%` |

```wiki-diagram
file: low-prec-fig-qwen3-weight-bars
```

注意上表尚未计入 `FRACTAL_NZ` 分形对齐填充、在线激活量化缓冲、未量化嵌入/门控层与算子工作区；且**位数减半绝不等于端到端推理速度自动翻倍**（在线量化/反量化、重排与通信共同决定实测时延）。

### DeepSeek 为什么几种缓存不用同一种 FP4

同一模型内部不同历史状态对舍入误差的敏感度不同。以 DeepSeek V4.1 三类缓存为例（完整分页规模见 [DeepSeek-V4.1-Flash](deepseek-v4-1-flash.md#一块历史到底存多少而不是40-层乘一遍)）：**分页主 KV** 借用 `NVFP4` 的 `16` 项 `E2M1 + E4M3` 细粒度分组但省去全局 `FP32` scale（依赖训练期 QAT 量化感知训练受控动态范围，读出反量化后算注意力）；**索引 K** 采用标准 `32` 项 `E2M1 + E8M0` 的 `MXFP4`；**近期 SWA 滑窗 KV** 则保留 `8` 位 `MXFP8` 照顾近期精度（专家权重另走独立加载器核对 `quant_method / expert_dtype / weight_block_size / scale_fmt`）。

### 数值异常或没有提速，按哪几层比较

```wiki-diagram
file: low-precision-flow
```

载荷与 `scale` 索引错位或位域误读**通常不会抛类型异常**，而是静默输出乱码或局部突刺（如首节载荷 `(0.5, 2, 6)` 若在换入后错配另一组的 `scale = 4`，会读出 `(2, 8, 24)`）。排查时先按[正确性诊断](inference-correctness-troubleshooting.md)固定模板与贪心采样，再按四类现象分层对照：

| 现场现象 | 最小对照实验 | 验收判据 |
| --- | --- | --- |
| 仅部分分组数值突刺 | 用保存的 `scale` 与参考重算 `scale` 分别还原同一载荷，核对转置/分片后索引 | 修正系数索引映射后首次分歧消失 |
| 大幅度激活附近误差陡增 | 固定输入，对比饱和截断比例、组内极差与均方误差 | 结合下游评测集验收，不单看张量均值 |
| 降为低比特后端到端更慢 | 拆出取数、在线量化/反量化、Cube 乘加与同步四段耗时 | 同并发核对 `TPOT / TTFT` 与吞吐，计入转换开销 |
| 单算子正常、开缓存复用后异常 | 对比写入、换出、换入三处的载荷与尺度块号映射 | 载荷张量与尺度张量按同一块号成套恢复 |

## 昇腾 910B、910C 只能跑 FP8 推理吗？

**不是。Atlas A2（910B）与 Atlas A3（910C）的主力推理路径是 `BF16` 与 ModelSlim `INT8 W8A8`，CANN 矩阵乘接口（`aclnnMatmul`）亦原生支持 `FP16`。** 切勿把 `W8A8`（8 位权重 + 8 位激活，ModelSlim 默认是 `INT8`）混称为 `FP8`。选型时必须把**① 磁盘文件类型**、**② 加载后 HBM 驻留格式**、**③ 送入 Cube 执行矩阵乘的类型**三段拆开看：

```wiki-diagram
file: low-prec-specimen-matrix
```

| 昇腾硬件家族 | 常规主力精度与量化路径 | 加载原生分块 `FP8` 检查点（`quant_method: "fp8"`）的实际行为 |
| --- | --- | --- |
| **Atlas A2 / A3**（910B / 910C，`STANDARD`） | 整模型支持 `BF16` 与 ModelSlim `INT8 W8A8`；CANN 矩阵乘支持 `FP16` | 缺少 `WeightFormat.FP8`，原生分块 FP8 在启动时抛出 `NotImplementedError` |
| **Ascend 950**（A5，950PR / 950DT，设备适配族 `FP8_OPTIMIZED`，量化后端 `STANDARD`） | 原生支持 `BF16 / FP8 / HiF8 / MXFP8 / MXFP4` 及 Cube 回写转换 | 默认 `fp8_mode="mxfp8"`，调 `resolve_block_scales` 先反量化回 `model_dtype`，再经 `_mx_quantize` **重定量**为 **`MXFP8`（`1.03125 B/元素`）** 走 `npu_quant_matmul`（引入二次量化误差，并非无损重打包）；被 MLA/SFA 吸收的 `kv_b_proj`、归约维 `in_features % 32 != 0` 的层及 `ignored_layers` 仍保留 `2 B` `model_dtype` |
| **Atlas 300I DUO**（`310P`，`COMPATIBILITY`） | **仅支持 `FP16`（`--dtype float16`）与 ModelSlim `INT8`**；不支持 `BF16` | 仅注册 `AscendModelSlimConfig310`，**不注册 `AscendFp8Config`**，无原生 FP8 执行路径 |

若检查点的块是 `128×128`，可设 `fp8_mode="native"` 让 G-B 矩阵乘直接读原始 FP8 块和尺度，省去第二次舍入。动态 EPLB 必须关闭，MoE 另须设 `enable_fused_mc2=0`。被注意力吸收的 `kv_b_proj` 仍保留浮点。

实测边界说明：单卡 `Ascend 910B3` 微基准（`M=2048, K=N=4096`，Stream-47 Steps 2–4，见[昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）测得 `BF16` 算子 Duration 之和 `320.19 µs` 对 `INT8 W8A8` 动态量化 `292.45 µs`（纯矩阵乘 `1.312×`，三算子之和 `1.095×`；若按同流端到端跨度计入 Eager 核间 `Wait Time`，则为 `388.26 µs` vs `457.90 µs` 即 `0.848×`，详见 [Roofline 与性能三角](roofline-and-metrics.md)）；各 `FP8 / MXFP8 / MXFP4 / C8-MXFP` 方案在 `910B3` 或 `Ascend 950` 上的端到端吞吐与评测分差暂无本站真机实测。

## 检查点加载选路与报错边界

部署前先看模型目录元数据再匹配硬件家族（完整量化选路见[量化总览](quantization.md)）：

- **ModelSlim 量化目录（含 `quant_model_description.json`）**：传 `--quantization ascend`（PD 分离混合方案在描述文件中注册名为 `"W8A8_MIX"`，定义于 `w8a8_pdmix.py`，非 `"W8A8_PDMIX"`）。
- **原生分块 FP8 目录**要同时声明 `weight_block_size` 和 `activation_scheme: "dynamic"`。已有块配置而激活非动态时，上游父类先抛 `ValueError`。缺少块配置时，昇腾的 `_verify_block_quantization()` 抛 `NotImplementedError`。需要重新导出匹配格式的权重[^c8-mxfp-note]。

[^c8-mxfp-note]: **`C8-MXFP` KV 缓存独立计量**：`--kv-cache-dtype mxfp8` 仅面向 Ascend 950 上的标准全注意力，与权重 `fp8_block / W8A8_MXFP8` 独立配置；其 K 按每个 token 内的分组动态配 `E8M0`，V 依赖静态逐通道 `v_cache_scale`——若权重目录不含 MXFP8 KV 配方（`modelslim_config.py` 打印告警）或某通道全零，V 尺度回落为中性默认值 `127`。

昇腾 950PR/950DT 的稀疏 MLA 可用 `--kv-cache-dtype hif8`。模型须带 ModelSlim `QK_HIF8_PER_TENSOR` 配方，PCP 和 DCP 都须为 1。吸收投影后的 Q 和潜在 KV 各用一把尺度，主缓存每个词元存 `kv_lora_rank` 字节。这里的 `uint8` 只是存放 HiF8 位串的容器，解码时要按 HiF8 解释。

1. **Atlas A2 / A3 启动 ModelSlim `INT8 W8A8` 量化包**：

```bash
vllm serve /path/to/Qwen3-8B-w8a8 \
  --dtype bfloat16 \
  --quantization ascend \
  --gpu-memory-utilization 0.85
```

2. **Atlas 300I DUO（`310P`）启动 ModelSlim `INT8` 量化包（按 310P 官方指南须锁定 `--dtype float16`、限档并关闭 `enable_npugraph_ex`）**：

```bash
vllm serve /path/to/Qwen3-8B-w8a8 \
  --dtype float16 \
  --quantization ascend \
  --gpu-memory-utilization 0.85 \
  --max-num-seqs 8 \
  --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY","cudagraph_capture_sizes":[1,2,4,8]}' \
  --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":false}}'
```

## 对照源码

### 源码位置

- **核验精度与回退**。单步误差在后续生成中可能相互抵消，也可能放大。保持模型版本、输入、并发和采样参数相同，同时保存精度结果、时延与吞吐、显存峰值、实际算子与回退日志。普通 FP8 和微缩放格式分别采集，未测峰值不能用权重大小代替。若质量越过验收线、触发不支持的算子或容量没有余量，退回已验证配置复测。

| 模块与文件（`v0.34.0`） | 核对内容 |
| --- | --- |
| `quantization/configs/fp8_config.py` | `AscendFp8Config`：`weight_block_size`、`activation_scheme == "dynamic"` 与 `ignored_layers` 跳过逻辑 |
| `quantization/methods/w8a8/fp8_block.py` | `AscendFp8BlockLinearMethod` 重定量与 `AscendNativeFp8BlockLinearMethod` 原生分块矩阵乘 |
| `platform.py` 与 `device/hardware_profile.py` | `STANDARD` 后端注册 `AscendFp8Config`；`_310P` 归入 `COMPATIBILITY` 仅注册 `AscendModelSlimConfig310`；`A5` 的 `device_adaptor_family` 为 `FP8_OPTIMIZED`，`quantization_backend_family` 仍为 `STANDARD` |
| `quantization/methods/w8a8/w8a8_mxfp8.py` 与 `methods/w4a4/w4a4_mxfp4.py` | `group_size = 32`、`float8_e4m3fn`、`float4_e2m1fn_x2` 两元素打包 `uint8` 与 `E8M0` `weight_scale` |
| `quantization/methods/kv_cache/mxfp_c8.py` 与 `methods/w8a8/w8a8_pdmix.py` | `C8-MXFP` 的 `E4M3` 缓存 + `E8M0` `v_cache_scale` 中性值 `127`；`W8A8_MIX` 在 `v0.34.0` 仅注册 `linear` |

**来源与结论对应：**

- 开放计算项目 OCP `MXFP8` / `MXFP4` 的 32 元素微块、`E8M0` 共享指数与 `E2M1` 有限值集合见 OCP 规范 [S1]；`FP8` 与 `MXFP8` 对比见 Transformer Engine 说明 [S2]；`NVFP4` 的 16 元素 `E4M3` 局部尺度加 `FP32` 全局尺度见 NVIDIA 技术博客 [S3]。
- `HiF8` 的 `Dot` 字段与可变指数/尾数分配见原论文 [S4]；Ascend 950 对 `HiF8`、`FP8`、`MXFP8`、`MXFP4` 及 Cube 回写数值转换的硬件说明见架构白皮书第 17–20 页 [S5]。
- DeepSeek V4.1 主 KV、索引 K 与 SWA 窗口采用不同精度的动机及量化感知训练说明见技术报告 §2.4.4 [S6]；分页字节布局与尺度计算对照 DeepInfer 固定源码 [S7]。
- CANN `aclnnMatmul` 对 `FP16`/`BF16`/`INT8` 的算子支持见官方文档 [S8]；`FP32`/`FP16`/`BF16`、`FP8`（`E4M3` `448` vs `E5M2` `57344`）与 `NF4` 定义分别见 BFLOAT16、FP8 与 QLoRA 原论文 [S9][S10][S11]。
- `v0.34.0` 量化指南与 310P `--dtype float16` 启动示例见官方文档 [S12][S13]；`AscendFp8Config` 块尺度、硬件与原生模式校验 [C14]、`fp8_block.py` 950 重组 `MXFP8` 与原生分块两条实现 [C15]、`platform.py` 与 `hardware_profile.py` 的 `STANDARD` / `COMPATIBILITY`（`310P`） / `FP8_OPTIMIZED` 硬件后端隔离 [C16][C17]、`W8A8_MXFP8` 与 `W4A4_MXFP4` 32 元素组及 `uint8` 打包 [C18][C19]、`C8-MXFP` 缓存尺度 [C20] 与 `W8A8_MIX` 仅注册 `linear` [C21] 均见基线实现。HiF8 配方和缓存开关见 [C22][C23]。
- $[1, 2)$ 间距、`00111100` 双格式解码、`MXFP8` `1.03125 B/elem`、`MXFP4` `0.53125 B/elem`（较 `BF16` 省 `73.4375%`），以及 `Qwen3-8B` 单层 `o_proj` 与 `Qwen3-30B-A3B` 48 层路由专家字节对比由格式定义与模型配置推导 [D]；点积向量与离群值 `24` 为教学示意假设 [A]。OCP MX v1.0、NVIDIA 文档与 DeepInfer `774ce244` 仅作通用规范与对照快照。

**待核：** 910B/910C 底层全量指令级数值类型清单、各 FP8/FP4 变体的逐算子兼容矩阵，以及 `Qwen3-8B` / `Qwen3-30B-A3B` 在指定昇腾镜像上开启 `MXFP8` / `MXFP4` / `C8-MXFP` 后的实测吞吐、显存峰值与评测分差。
