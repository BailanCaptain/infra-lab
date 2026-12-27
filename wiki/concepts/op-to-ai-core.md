---
id: op-to-ai-core
title: 从算子到 AI Core：分工、融合与分块
type: concept
summary: >-
  逐层前向中，算子怎样拆成矩阵（Cube）与向量（Vector）执行段、主机侧（Host）怎样制定分块规划（tiling）、设备核怎样搬入计算并写回；以 v0.30.0 标准 Qwen3-8B 残差融合均方根归一化对照单参归一化路径说明。
legacyAnchors:
  复杂异构实战对照glm-双机的-rmsnorm-与算子执行链路: 残差在哪里相加决定能否用融合归一化
  glm-实际从哪里调用-rmsnorm: 残差在哪里相加决定能否用融合归一化
  常见误解: 残差在哪里相加决定能否用融合归一化
  生产边界与防坑速查表: 融合扩展与-host-tiling-排障核对
aliases:
  - 算子链路
  - AscendRMSNorm
  - AscendGemmaRMSNorm
  - npu_add_rms_norm_bias
  - AscendC
  - op_kernel
  - op_host
  - tiling
  - tiling key
  - UB
  - 算子四层
chapters:
  - '16'
order: 20
sources:
  - 'vllm@ced6857a:vllm/model_executor/custom_op.py#L103-L210'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L544-L588'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L819-L955'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/layernorm.py#L81-L124'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L250-L382'
  - 'vllm-ascend@c09d3e20:csrc/moe/add_rms_norm_bias/add_rms_norm_bias_torch_adpt.h#L21-L53'
  - 'vllm-ascend@c09d3e20:csrc/moe/add_rms_norm_bias/op_host/add_rms_norm_bias_tiling.cpp#L19-L108'
  - 'vllm-ascend@c09d3e20:csrc/moe/add_rms_norm_bias/op_host/add_rms_norm_bias_tiling.cpp#L208-L355'
  - 'vllm-ascend@c09d3e20:csrc/moe/add_rms_norm_bias/op_host/add_rms_norm_bias_tiling.cpp#L373-L420'
  - 'vllm-ascend@c09d3e20:csrc/moe/add_rms_norm_bias/op_kernel/add_rms_norm_bias.cpp#L23-L71'
  - 'vllm-ascend@c09d3e20:csrc/moe/add_rms_norm_bias/op_kernel/add_rms_norm_bias.h#L96-L208'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/methods/w8a8/w8a8_dynamic.py#L94-L140'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/device_op.py#L332-L355'
  - 'https://www.hiascend.com/doc_center/source/zh/canncommercial/80RC2/developmentguide/opdevg/Ascendcopdevg/atlas_ascendc_10_0008.html'
  - 'https://arxiv.org/abs/1910.07467'
  - >-
    raw:sha256-aff81f9c6042e3957465a5c11de61e00df90aaeb7fb0374c9e78093ed5f01635.md#L1-L1057
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: ops-and-kernels
    kind: builds-on
    note: 先区分算子接口与设备核函数
  - to: mlp-residual-norm
    kind: builds-on
    note: RMSNorm 的数学定义与残差结构
  - to: device-memory
    kind: builds-on
    note: 全局内存（GM）与片上缓冲（UB）之间的往返流量决定融合与分块收益
  - to: tensor-layout
    kind: builds-on
    note: 矩阵乘与向量算子在片上分块搬运时受张量排布与对齐约束
  - to: prepare-inputs-flow
    kind: builds-on
    note: 往前追踪准备输入阶段的块表、槽位和注意力元数据
  - to: ai-core
    kind: builds-on
    note: 算子执行段的分工、分块与交接建立在 AI Core 的计算单元和存储搬运机制之上
contradicts: []
updated: '2026-12-12'
origin: gap
rawSources:
  - >-
    raw/sha256-9cd315276f36a94063a7beec730fc38d97d240379e7e59507b5df5afb6850116.md
  - >-
    raw/sha256-aff81f9c6042e3957465a5c11de61e00df90aaeb7fb0374c9e78093ed5f01635.md
---

## 一次算子调用，卡里究竟谁在干活？

算子规定要算什么，kernel（核函数）是设备上执行它的程序；[AI Core](ai-core.md) 是昇腾 NPU 芯片中承担主力计算的硬件核心。把算子落到 AI Core，就是把数学运算拆成契合硬件的执行段，由片上搬运引擎（**MTE**）把数据搬入多级片上缓冲（矩阵通路经 **L1 → L0A/L0B** 输入、累加结果落入 **L0C** 再经 **FixPipe** 写回；向量通路直连片上统一缓存 **UB**），按依赖顺序接力完成：

```wiki-diagram
file: op-to-aicore-plate-cutaway
```

例如「矩阵乘后接激活」：输入 `[1, 2]` 乘权重 `[[1, -1], [2, 0]]` 先在 **Cube（矩阵计算单元）** 算出 `[5, -1]`，再交给 **Vector（向量计算单元）** 执行 **ReLU** 得到 `[5, 0]`。而 **RMSNorm**（均方根归一化）先求一行数的均方、加防除零小常数 $\varepsilon$ 后取倒数平方根再乘逐通道权重——如下方旁轨示意，输入 `[3, 4]` 全程在 **Vector** 内完成整行归约（$r \approx 0.283$）与逐元素缩放（`[0.85, 1.13]`），根本不经过 Cube：

```wiki-diagram
file: op-to-ai-core-intuition
```

本页接续[算子与 kernel](ops-and-kernels.md)的第五层（注意一次 Python 算子调用可能拆出多个设备 kernel，不能用“每层 2 个 RMSNorm × 层数”直接猜整网 kernel 总数），追踪执行段在片上怎样分块、交接与写回。

## 为什么要分块和融合，代价在哪？

设备全局内存 **GM** 保存完整大张量，而片上统一缓存 **UB** 容量有限，输入过宽或行数过多时必须分块循环搬运。这里划分的是单卡内的工作，跨卡分工另见[张量并行](tensor-parallel.md)和[专家并行](expert-parallel.md)。**融合**改变的是相邻运算的组织方式：原本先做残差相加写出 GM、再读回做归一化，融合后同一核函数直接在片上消费刚算出的残差和（数学定义见[MLP、残差和归一化](mlp-residual-norm.md)）。

不过**融合并不代表所有中间结果都只留片上不写回**：仓库中的 C++ 残差融合扩展实际预分配并返回 **3 份张量**（归一化输出 `y`、每行倒数平方根统计量 `rstd`、更新后的残差 `s`），其中 `s` 在片上相加后立刻写回 GM 供后续层复用，Python 包装层 `AscendRMSNorm` 再返回 `(y, s)`。

## 融合分支改变的是执行组织

设每行隐藏维宽为 $H$，$\varepsilon$ 为小正数，同时传入当前子层输出 `x` 与残差 `residual` 时的计算关系为：

```text
s = x + residual
r = 1 / sqrt(sum(s[j]²) / H + ε)
y[j] = s[j] × r × γ[j] + bias[j]   # 没有 bias 时省去末项
C++ 扩展返回 (y, rstd, s)，Python 包装层返回 (y, s)
```

若**不传 `residual`**，则令 $s = x$ 直调单参分支 `torch_npu.npu_rms_norm`，只返回单个张量 `y`。用两元素示意向量 $x = [1, 3]$、$\text{residual} = [1, -1]$、$\gamma = [1, 1]$（无 bias，为便于心算在 $s = [2, 2] \neq 0$ 前提下暂取 $\varepsilon = 0$，真实模型始终使用正数 $\varepsilon$）走一遍数据去向：

$$s = x + \text{residual} = [2, 2] \neq 0,\quad \varepsilon = 0 \implies r = \frac{1}{\sqrt{(2^2 + 2^2)/2 + 0}} = 0.5,\quad y = s \cdot r \cdot \gamma = [1, 1]$$

| 步骤（示意，无 bias，$\varepsilon = 0$） | 算式 | 结果 | 数据去向 |
| --- | --- | --- | --- |
| 更新后残差 $s$ | $[1 + 1,\; 3 - 1]$ | **`[2, 2]`** | 写回全局内存供后续层复用 |
| 整行均方 | $(2^2 + 2^2) \div 2$ | **$4$** | 片上中间标量 |
| 缩放因子 $r$ | $1 \div \sqrt{4}$ | **$0.5$** | 片上中间标量 |
| 归一化输出 $y$ | $[2 \times 0.5 \times 1,\; 2 \times 0.5 \times 1]$ | **`[1, 1]`** | 交给下一算子 |

在 `v0.30.0` 主基线下，`AscendRMSNorm` 带 `residual` 分支调用 `enable_custom_op()` 后直调自编译扩展 `npu_add_rms_norm_bias`（尚未用返回值做 `if` 回退，`v0.34.0+` 恢复 `if enable_custom_op()` 自动回退 `torch_npu.npu_add_rms_norm`，见文末「对照源码 · [版本差异](#版本差异)」）。

## Host tiling：把张量任务划给设备

主机侧 **Host tiling（分块规划）** 按输入形状与可用硬件资源把当前算子的行块划给多核并定出单轮 UB 搬运大小（注意它只切分当前算子的片上循环，与[准备输入阶段](prepare-inputs-flow.md)给注意力算子构造的 KV 块表完全无关；下发空泡排查见[昇腾运行时调优](ascend-runtime-and-tuning.md#为什么推理时延常卡在-host-cpu-下发空泡而非-ai-core-计算)）：

```wiki-diagram
file: op-to-ai-core-fig-execution-pipe
```

Python 包装层进入 C++ 适配层预分配 `(y, rstd, s)`，经 `EXEC_NPU_CMD(aclnnAddRmsNormBias, ...)` 衔接主机侧 `op_host` 与设备侧 `op_kernel`。`op_host` 读取可用向量核数与 UB 容量并从中扣掉预留空间，按精度（FP16 / FP32 / BF16）、行宽及是否带 `bias` 选定模板编码为 **`tiling key`**（元素总数相同但换精度或加 bias 也可能切换模板；且“每核分几行”与“单核每轮往 UB 搬几行、末轮算余行”是两次独立划分，源码空间阈值仅代表该算子分块安排而非整颗 NPU 硬件上限）。以 `10` 行、`4` 个可用向量核为例：

$$\text{former} = \lceil 10 \div 4 \rceil = 3\text{ 行}, \qquad \text{used\_cores} = \lceil 10 \div 3 \rceil = 4, \qquad \text{tail} = 10 - 3 \times (4 - 1) = 1\text{ 行}$$

| 分核参数（示意：10 行，4 个可用向量核） | 计算公式 | 结果 | 说明 |
| --- | --- | --- | --- |
| 普通核行配额 | $\lceil 10 \div 4 \rceil$ | **3 行** | 前 3 核依次算第 0–2、3–5、6–8 行 |
| 实际使用核数 | $\lceil 10 \div 3 \rceil$ | **4 个核** | 若仅 2 行分 4 核则配额为 1、只启 2 核（`BlockDim = 2`） |
| 尾核行数 | $10 - 3 \times (4 - 1)$ | **1 行** | 第 4 核处理第 9 行 |

## 设备侧：搬入、归约、缩放、写回

设备核按 `tiling key` 处理每一批行，下面跟着一行看。

1. **CopyIn** 把 `x` 和 `residual` 从全局内存（GM）搬进核内缓冲（UB），相加得到 `s` 并写回 GM。
2. **Compute** 对这一行的 `s` 求平方和，除以行宽，加上 $\varepsilon$ 再求倒数平方根 `rstd`。FP16/BF16 模板在 UB 中使用 FP32 临时量。向量流水用 `PipeBarrier` 保证运算顺序，向量与标量单元通过 `V_S`、`S_V` 事件交接，等归约结果就绪才能缩放整行。
3. **CopyOut** 输出逐元素计算的 `y = s × rstd × γ`（有偏置时再加 `bias`），末尾单独保存每行的 `rstd`。核间分工见 [AI Core 交接路径](ai-core.md#一块数据怎样经过矩阵计算和逐项计算)。

## 残差在哪里相加，决定能否用融合归一化

模型含有残差连接，不代表每一次归一化都进入融合分支——**是否进融合分支取决于调用时是否传入了 `residual` 实参**（首层输入归一化，或像 `GLM-5.3-Flash` 在进层前已把多路残差 `mHC` 混成单路张量时，只传单参直调 `torch_npu.npu_rms_norm`，见 [GLM 昇腾运行时分册](glm-5-3-flash-ascend-runtime.md#输入打包npumodelrunner-两步步进与逐层算子映射)）：

```wiki-diagram
file: op-to-ai-core
```

### 归一化之后，矩阵和向量执行段怎样接上

- **标准稠密前馈网络（`Qwen3-8B` 共 36 层，`hidden_size = 4,096`、`intermediate_size = 12,288`，Cube → Vector → Cube）**：`post_attention_layernorm(x, residual)` 产出 `[N, 4096]` 归一化 `y` → `gate_up_proj` 由 **Cube** 做矩阵乘（单卡 `TP = 1` 时单行输出 `[1, 24576]`）→ **Vector** 执行 **SwiGLU**，把两个等宽分支逐项组合成 `SiLU(gate) × up`，压回 `[1, 12288]` → **Cube** 跑 `down_proj` 回到 `[1, 4096]`。
- **动态 W8A8 量化线性层**：Vector 先做动态量化产出 INT8 与逐 token 缩放系数，再交 Cube 做整数矩阵乘，在算子内反量化，按原激活类型输出，本例为 BF16。未量化层仍用浮点矩阵乘（部分权重加载策略会把线性层拆成两次矩阵乘再拼接，不可只数一次 Python 调用就断言只启动了一个 kernel）。
- **混合专家 MoE 分组矩阵乘（如 `Qwen3-30B-A3B`）**：派发后按专家把输入行分组，一次分组矩阵乘就能让各组乘各自的专家权重。若派发算子已带回量化结果则直接复用、不再重复量化；在 MC2 且首组权重无额外缩放偏置与偏移时，首跳分组矩阵乘与 SwiGLU 激活量化可走融合算子 `npu_grouped_matmul_swiglu_quant`。

### 一行中间结果，写出再读回是多少

取 `Qwen3-8B` 隐藏宽 `4,096`、BF16 每数 `2 B`，单 token 一行为 $M_{\text{row}} = 4{,}096 \times 2\text{ B} = 8\text{ KiB}$（完整写加读往返为 `16 KiB`）：

| 逻辑访问项（单 token，隐藏宽 `4,096`，BF16） | 算式 | 逻辑数据量 | 残差融合扩展实际情况 |
| --- | --- | --- | --- |
| 单行残差和写出 GM | $4{,}096 \times 2\text{ B}$ | **8 KiB** | 仍须写回 GM 供后续层复用（不可省） |
| 归一化重读残差和 | $4{,}096 \times 2\text{ B}$ | **8 KiB** | **融合后直接消费片上数据，省去这趟逻辑读取** |
| 无后续消费者时的理想往返上限 | $8\text{ KiB} + 8\text{ KiB}$ | **16 KiB** | 仅中间张量完全无需写回 GM 时才可全额省掉 |

## 融合扩展与 Host Tiling 排障核对

| 症状 / 边界场景 | 真实根因与边界条件（`v0.30.0` 主基线） | 排查顺序与处置方式 |
| --- | --- | --- |
| **`v0.30.0` 开 `VLLM_BATCH_INVARIANT` 或缺自编译扩展时带残差归一化报错** | `AscendRMSNorm.forward_oot` 带残差分支调 `enable_custom_op()` 后未做 `if` 分支，继续直调 `vllm_ascend_C` 的 `npu_add_rms_norm_bias` | 确认镜像内自编译扩展加载正常；需批不变或自动回退 `torch_npu.npu_add_rms_norm` 时升级至 `v0.34.0+` |
| **形状非法或负 $\varepsilon$ 致核函数初始化失败** | `op_host` 校验形状非法打日志 `Input shape invalid.`，负 $\varepsilon$ 打 `Epsilon less than zero, please check.` 并返回失败 | 核查输入张量维度对齐与 `rms_norm_eps >= 0` |
| **小批 Decode 下融合算子端到端提速不明显** | `2` 行分 `4` 核实际仅启 `2` 核（`BlockDim = 2`），且小批受 Host 下发与同步主导 | 用 profiling 区分 Host 空泡与设备耗时，结合 [ACLGraph](acl-graph.md) 压低下发开销 |
| **同元素总数换精度或加 bias 后性能突变** | UB 预留与模板阈值随精度、行宽与 `bias` 切换不同 `tiling key` | 在 profiling 中核对实际命中的 `tiling key` 与单轮搬入行数 |
| **误以为源码有融合分支在线必命中** | `CustomOp` 注册、构造期方法绑定、运行期扩展加载与调用实参（是否带 `residual`）四关缺一不可 | 先查实际调用实参与 profiling 算子名 |

## 对照源码

### 怎么开

- `vllm-ascend` 启动时将 `RMSNorm` 登记为 `AscendRMSNorm`，上游 `CustomOp` 在构造期绑定 `forward_oot` 或 `forward_native` 供后续前向直调 [C1][C3]。
- `AscendRMSNorm.forward_oot` 按调用方是否传入 `residual` 分流：不传 `residual` 直调 `torch_npu.npu_rms_norm`；传入 `residual` 在 `v0.30.0` 下经 `npu_add_rms_norm_bias` 进入三输出 C++ 扩展（扩展门控 `enable_custom_op()` 由 `VLLM_BATCH_INVARIANT` 与 `HardwareCapability.RUNTIME_CUSTOM_OPS` 控制）[C2][C4][C5]。

### 会报什么错

- 扩展加载失败时 `enable_custom_op()` 记录 `Failed to register custom ops, all custom ops will be disabled.`；在 `v0.30.0` 下带 `residual` 分支因无 `if` 回退会继续调 `vllm_ascend_C` 报错（`v0.34.0+` 恢复 `torch_npu.npu_add_rms_norm` 回退）。
- `op_host` 在 `Tiling4AddRmsNormBias` 中校验输入输出形状非法时打日志 `Input shape invalid.` [C9]，在 `GetEpsilonParameter` 中检测到负 $\varepsilon$ 时打日志 `Epsilon less than zero, please check.` 并返回失败 [C8]。

### 开销和什么时候别开

- 核对顺序为「数值误差 → 精度与排布 → 实际分派与 tiling → profiling 设备耗时与访存」；低精度模板在 UB 内做 FP32 中间转换会放大片上占用，小批下发与同步也可能掩盖融合收益 [I]。
- C++ 适配层经 `EXEC_NPU_CMD(aclnnAddRmsNormBias, ...)` 下发只标定执行入口，不提供实测 kernel 数量、带宽占用或加速比 [C6]。

### 源码位置

- **架构与数学基础**：AI Core 矩阵/向量分工与内存层级见 CANN 开发指南 [S14]；RMSNorm 均方缩放定义见原论文 [S15]；离线核验底稿见快照 [S16]。
- **Python 注册与分派（`ced6857a` / `c09d3e20`）**：`CustomOp` 构造绑定见 `custom_op.py`（来源 1），扩展门控、注册与硬件档案见 `utils.py`、`hardware_profile.py`（来源 2–3、5），`AscendRMSNorm` 与 `AscendGemmaRMSNorm` 见 `layernorm.py`（来源 4）。
- **C++ 适配、Host Tiling 与设备核（`c09d3e20`）**：三输出预分配与 `aclnnAddRmsNormBias` 下发见 `add_rms_norm_bias_torch_adpt.h`（来源 6）；常量预留、资源读取、`CalculateBlockParameters` 分核配额与 `BlockDim` 设置见 `add_rms_norm_bias_tiling.cpp`（来源 7–9）；`tiling key` 入口与 `CopyIn / Compute / CopyOutY` 片上流水见 `add_rms_norm_bias.cpp` 与 `add_rms_norm_bias.h`（来源 10–11）[C8][C11]。
- **量化与 MoE 衔接（`c09d3e20`）**：动态 W8A8 线性层见 `w8a8_dynamic.py`（来源 12），分组矩阵乘接 SwiGLU 量化见 `device_op.py`（来源 13）。
- **推导与待核边界**：10 行分 4 核与单行 `8 KiB / 16 KiB` 逻辑访存量由 Host tiling 公式与 `Qwen3-8B` 形状静态推导 [D]；两元素 `[1,3]` 算例为教学示意 [D]；实际设备的 kernel 数量、总线流量与加速幅度仍缺 NPU profiling [I]。
