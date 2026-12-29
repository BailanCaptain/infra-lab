---
id: ai-core
title: AI Core：计算单元与数据搬运
type: concept
origin: direct
legacyAnchors:
  放到-glm-双机一个-token-在卡上经历什么: 混合专家单卡接力一个-token-在-vector-与-cube-间怎样交替
  异构-moe-单卡接力一个-token-在-vector-与-cube-间怎样交替: 混合专家单卡接力一个-token-在-vector-与-cube-间怎样交替
  怎么开与开销边界: 算子选路契约与相邻页分工
  算子选路开销边界与相邻页分工: 算子选路契约与相邻页分工
  生产边界与防坑速查表: 算子选路契约与相邻页分工
  常见误解: 耦合与分离架构改变了哪一处交接
summary: >-
  昇腾 AI Core 怎样算完一层？先把输入和权重搬到芯片上的缓冲区，矩阵单元做乘加，向量单元逐项处理结果。两者怎样交接，决定了多少搬运时间能被计算覆盖。
aliases:
  - AI Core
  - AICore
  - Cube
  - Vector
  - Scalar
  - AIC
  - AIV
  - AI Cube
  - AI Vector
  - AI 核心
  - 计算单元与数据搬运
  - MTE
  - MTE1
  - MTE2
  - MTE3
  - L1
  - L0A
  - L0B
  - L0C
  - Unified Buffer
  - FixPipe
  - double buffer
  - 双缓冲
  - 矩阵核
  - 向量核
  - 片上缓冲
  - 片上缓存
  - 搬运引擎
  - 流水线重叠
chapters:
  - '04'
order: 120
sources:
  - >-
    https://www.hiascend.com/doc_center/source/zh/canncommercial/80RC2/developmentguide/opdevg/Ascendcopdevg/atlas_ascendc_10_0008.html
  - 'https://www.hiascend.com/developer/techArticles/20240819-1'
  - >-
    https://public-download.obs.cn-east-2.myhuaweicloud.com/ascend/%E6%98%87%E8%85%BE950%20NPU%E6%9E%B6%E6%9E%84%E7%99%BD%E7%9A%AE%E4%B9%A6.pdf
  - >-
    vllm-ascend@4fdaeb39:csrc/moe/add_rms_norm_bias/op_kernel/add_rms_norm_bias.h#L96-L347
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L196-L571'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/device_config.py#L65-L77'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L624-L665'
  - >-
    vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_dynamic.py#L60-L155
  - >-
    vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_dynamic.py#L274-L561
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/shared_experts.py#L1067-L1159'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/moe_utils.py#L336-L355'
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L260-L292
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L294-L703
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/shared_experts.py#L179-L239'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: matmul-and-weights
    kind: builds-on
    note: 认识线性投影矩阵乘所需的输入行、权重列与乘加次数
  - to: mlp-residual-norm
    kind: builds-on
    note: 对照 RMSNorm 归约、残差相加与 SwiGLU 逐项门控怎样与矩阵乘交替出现
  - to: roofline-and-metrics
    kind: builds-on
    note: 用算术强度与 Roofline 屋顶判断当前阶段受限于 HBM 搬运带宽还是 Cube 峰值算力
  - to: hardware-devices
    kind: builds-on
    note: 先分清 NPU 裸片、板卡、服务器与四族硬件档案（A2/A3/310P/A5），再进入核内单元
  - to: memory-hierarchy-and-data-movement
    kind: builds-on
    note: 承接 HBM、片上共享 L2 与核内 Scratchpad SRAM 的物理权衡，解释 AI Core 为何必须靠 MTE 分块双缓冲掩盖访存延迟
  - to: device-memory
    kind: builds-on
    note: 区分主机内存与设备侧 HBM（GM）的容量及带宽边界
contradicts: []
updated: '2026-12-28'
---

沿着[算子与核函数](ops-and-kernels.md)往下看，[线性投影](matmul-and-weights.md)要做矩阵乘法，[残差连接](mlp-residual-norm.md)则要把对应元素相加。两种运算都要先把数据从[设备显存 HBM](device-memory.md)分块搬进片上缓冲。下面跟着一块数据，看它怎样经过计算单元。

一颗 NPU 裸片上有多个 AI Core，此外还集成了 HBM 控制器、核外共享的 L2 缓存、AI CPU 和片间互联端口。

## AI Core 怎样把矩阵乘变成设备上的计算？

大模型前向最常见的组合是“先把输入向量和权重矩阵做密集乘加，再对结果做逐元素激活或整行归约”。昇腾分离架构按 `AIC : AIV = 1 : 2` 配比（如 `Ascend 910B3` 为 `20` 个矩阵核 **AIC** 配 `40` 个向量核 **AIV**，两侧各带独立的 **Scalar** 控制单元与指令流）把两类任务拆给独立核心。下图把核外全局显存 `GM` 与共享 `L2`、异步搬运通道、三级片上缓冲及 `910B3` 真机实测放在同一画布对照（方框仅表功能分工，不代表晶粒物理面积）：

```wiki-diagram
file: ai-core
```

| 硬件部件 / 存储层级 | 所在位置与职责 | 典型处理的运算或流向 | 关键硬件边界 |
| --- | --- | --- | --- |
| **GM（Global Memory）与核外 L2** | 单卡设备侧全局内存空间（对应物理 HBM）及核外共享二级缓存，存放输入、权重、KV 缓存与算子输出 | 算子读入源头与输出写回终点 | `GM` 是**单颗 NPU 内部**的本地地址空间，绝非跨卡通信网络 |
| **Cube 与 L1 / L0A / L0B / L0C** | 矩阵侧核心：操作数入 `L1` 暂存，按 `16×16` 分形排布拆入 `L0A`（左）与 `L0B`（右）喂给 **Cube**（`16×16×16` 矩阵乘阵列，注意 Cube 只是核内一个执行单元而非整颗 AI Core），累加值落入 `L0C` | 线性层 `GEMM`、专家分组矩阵乘 `Grouped MatMul`、注意力打分与加权乘 | `L0C` 以更宽位宽（`FP32` 或 `INT32`）保存累加和，防低比特乘加溢出 |
| **FixPipe** | 紧接 `L0C` 的随路后处理与写出引擎，执行量化尺度折算、类型转换与布局搬运 | 将 `L0C` 结果写回 `GM`（或可选写回矩阵侧 `L1`） | 在 910B 分离核下，写回 `AIC` 的 `L1` **不等于**进入 `AIV` 的 `UB` |
| **Vector 与 UB（Unified Buffer）** | 向量侧核心：数据装入片上缓冲 **UB**[^ub-disambig] 后由 **Vector** 原地执行向量指令 | 逐项激活（ReLU / SiLU）、类型转换、动态量化，以及**整行求和/求最大值归约** | Vector 绝不仅做逐项计算，RMSNorm 均方统计与 Softmax 行归约全靠它完成 |
| **Scalar 与 MTE1 / MTE2 / MTE3** | **Scalar** 负责标量地址计算与循环分支；**MTE**（Memory Transfer Engine）异步搬运数据块 | `MTE2`：`GM/L2 → L1/UB`；`MTE1`：`L1 → L0A/L0B`；`MTE3`：`UB → GM/L2` | 计算单元只消费片上就绪数据，等 `MTE` 搬运的时间同样计入算子真实耗时 |

[^ub-disambig]: **同名缩写 `UB` 辨析**：算子与核内微架构中的 **UB** 指向量侧 KB 级片上缓冲 **Unified Buffer**；而 A3 / 950 超节点跨卡通信与 [AI QoS](cann-hccl.md#ai-qos-怎样处理共享链路上的争用) 中的 **UB** 指高速互联协议 **Unified Bus**。

## 为什么既要计算单元，也要片上缓冲？

这直接对应 [存储层级与数据搬运](memory-hierarchy-and-data-movement.md) 的物理权衡与 [Roofline 模型](roofline-and-metrics.md) 的带宽墙：HBM 容量达数十 GB 但跨核外总线取数延迟高；片上 **SRAM** 容量仅百 KB 级，却紧贴计算阵列、能减少反复访问 HBM 的开销，实际带宽取决于具体层级与访问模式（可打开 [昇腾芯片晶粒 3D 视角（解码数据流）](#/hardware?level=4&flow=decode) 直观查看搬运路径）。

当权重已在加载期转为契合 `16×16` Cube 分块的 `FRACTAL_NZ` 排布（见[张量排布](tensor-layout.md)）并驻留在 `L1 / L0B` 时，多行输入向量（如 Prefill 或拼批请求）可反复复用同一块权重；同时因片上缓冲只有百 KB 级，软件必须做 **Tiling（分块）** 接力处理（注意 Python 侧一个 `matmul` 函数名只表达数学语义，实际切给多少个 `AIC / AIV` 核心、单块多大，全由 Host Tiling 与设备 kernel 决定，须查运行 trace 才能确认）。衡量算子真实开销必须同时看 **FLOPs、核外访存字节数、片上缓冲占用以及搬运与计算的重叠程度**；并且这些 `GM ↔ L1 / UB` 搬运全在单颗 NPU 内闭环，跨卡归约与专家派发走机内 `HCCS` 与 [CANN 与 HCCL](cann-hccl.md)。

## 一块数据怎样经过矩阵计算和逐项计算？

### 矩阵结果如何交给向量侧？

取一组便于心算的教学示意数追踪 910B 分离路径：设输入行向量 $x = [1, 2]$，权重矩阵 $W$ 两行为 $[1, -1]$ 与 $[2, -2]$，矩阵乘后接逐项 $\text{ReLU}$。这里选用 ReLU，方便直接看出哪个数被改写。Qwen3 的前馈网络采用 SwiGLU，还要处理另一条投影分支和逐通道相乘，两者都可以用来观察矩阵计算与逐项计算怎样交接：

$$\mathbf{z} = xW = [1 \times 1 + 2 \times 2,\; 1 \times (-1) + 2 \times (-2)] = [5,\; -5], \qquad \mathbf{y} = [\max(5, 0),\; \max(-5, 0)] = [5,\; 0]$$

| 流水步序 | 经手部件与存储落点 | 当前数据块数值（示意） | 硬件动作说明 |
| --- | --- | --- | --- |
| **① 矩阵侧备料** | `GM` $\xrightarrow{\text{MTE2}}$ `AIC L1` $\xrightarrow{\text{MTE1}}$ `L0A / L0B` | $x = [1, 2]$，$W = \begin{bmatrix}1 & -1 \\ 2 & -2\end{bmatrix}$ | 输入与权重分块搬入 `L1`，再拆进 `L0A, L0B`（真实 Cube 指令按 `16×16×16` 粒度吞吐） |
| **② 矩阵乘加** | `L0A / L0B` $\rightarrow$ **Cube** $\rightarrow$ `L0C` | `[5, -5]` | **Cube** 完成行列乘加，`L0C` 接住累加结果 |
| **③ 跨侧交接** | `L0C` $\xrightarrow{\text{FixPipe}}$ `GM 中间区` $\xrightarrow{\text{MTE2}}$ `AIV UB` | 中间结果 `[5, -5]` | 910B 分离架构下 **FixPipe** 写出至 `GM / L2` 中间缓冲，再由 `AIV` 经 `MTE2` 搬入 **UB** |
| **④ 逐项激活与写回** | `UB` $\leftrightarrow$ **Vector** $\xrightarrow{\text{MTE3}}$ `GM 输出` | `[5, 0]` | **Vector** 在 `UB` 内执行 $\text{ReLU}$，经 `MTE3` 写回 `GM` |

```wiki-diagram
file: aicore-handoff-walkthrough
```

### 一块向量的搬运与计算怎样配合？

哪怕逐项算术本身极轻，数据也得一进一出跨越 `UB`。若向量侧处理 `4` 个 `FP32` 元素（每元素 `4 B`）并写回 `4` 个 `FP32` 元素，单块逻辑流量为：

$$\text{Bytes}_{\text{logical}} = \underbrace{4 \times 4\text{ B}}_{\text{CopyIn } 16\text{ B}} + \underbrace{4 \times 4\text{ B}}_{\text{CopyOut } 16\text{ B}} = 32\text{ B}$$

真实耗时不能简单拿 `32 B` 除以峰值带宽，因为它受最小突发对齐粒度、核外 `L2` 命中率与指令启动开销支配。**Ascend C** 编程模型把向量流水拆为 `CopyIn / Compute / CopyOut` 三段，用片上缓冲队列 `TQue` 与屏障 `PipeBarrier` 同步（逐行源码走读见[从算子到 AI Core](op-to-ai-core.md)）。开启**双缓冲（`double buffer` / Ping-Pong）**后，计算单元处理 `Ping` 槽第 $k$ 块时，`MTE2` 同步往 `Pong` 槽预取第 $k+1$ 块：

```wiki-diagram
file: aicore-specimen-pipeline
```

稳态拍 `T3` 能让三段并行推进的前提是输入队列 `VECIN` 与输出队列 `VECOUT` 各自持有独立的 `Ping / Pong` 槽位（若复用同一槽位则由 `TQue` 与硬件事件严格保证“块 `0` 写出释放”先于“块 `2` 覆写”）。双缓冲与算子融合有两条物理边界：① **单槽片上空间减半**，若分块被迫切得过碎或寄存器/缓冲溢出，指令与同步开销反而抬头；② **只掩盖串行气泡、不翻倍峰值算力**，当某段流水已被计算或带宽本身占满时，继续堆叠融合未必更快，一切以同输入实测时延为准。

## 耦合与分离架构，改变了哪一处交接？

早期**耦合架构**把 Cube 与 Vector 收在同一颗核心内组织；**分离架构**（如 910B Atlas A2 与同源组织的 Atlas A3）则拆成物理隔离的 `AIC` 与 `AIV`，各自拥有独立 Scalar 与指令流，跨侧交接须经核外 `GM / L2` 并做跨核同步；到了新一代**昇腾 950（`AscendDeviceType.A5`）**，单个 AI 子系统集成 `1` 个 Cube 与 `2` 个 Vector，直接打通了 **`L0C → UB` 片上直通通路**（可随路完成类型与排布转换）及 `L1 ↔ UB` 交换（晶粒结构见 [昇腾 950DT 四晶粒 3D 视角](#/hardware?model=ascend-950dt&level=4)）：

```wiki-diagram
file: aicore-specimen-compare
```

以 `1024` 个 `FP32` 元素（`4096 B`）的示意中间块对照两代微架构与 `v0.34.0` `HardwareProfile` 契约：

| 对比维度 | 910B / Atlas A2 & A3（分离 `AIC + AIV`） | 昇腾 950 / A5（矩阵向量融合子系统） | 工程核对边界 |
| --- | --- | --- | --- |
| **子系统组织与片上缓冲** | `AIC` 与 `AIV` 独立取指；具体核数随产品型号档位变化 | 单子系统含 `1 Cube + 2 Vector`；白皮书标明 `L1 512 KB`、`L0A/L0B` 各 `64 KB`、`L0C 256 KB`、双 `UB` 各 `256 KB`（共 `512 KB`） | 开放核数按具体机型核对，见[硬件设备](hardware-devices.md)与[昇腾 950 架构](ascend-950-architecture.md) |
| **Cube → Vector 中间交接** | `L0C → FixPipe → GM / L2 → MTE2 → UB`；`4096 B` 块产生 `8192 B` 逻辑 `GM` 读写 | `L0C → UB` 片上直通，省去 `8192 B` 核外逻辑往返 | 若原路径命中核外 `L2`，逻辑 `GM` 流量不等于外部 HBM 事务 |
| **同步机制与原生低比特** | 显式流水事件标志同步；原生主力低比特为 `INT8 / W4A8` | 引入 `Buffer ID`（`get_buf / rel_buf`）按生命周期同步；Cube 原生新增 `FP8 / HiF8 / MXFP8 / MXFP4` | 低比特位域与块尺度核对见[低精度格式](low-precision-formats.md) |
| **`v0.34.0` 框架档案选路** | `STANDARD` 族，开启 `RUNTIME_CUSTOM_OPS` 加载 `vllm_ascend_C` 自定义库（`310P` 归 `COMPATIBILITY` 亦开启） | `FP8_OPTIMIZED` 族；允许加载自定义算子库，`WeightFormat` 还列出 `FP8/HIF8/MXFP8/MXFP4` | 镜像编译目标代际与物理卡失配时在 `check_ascend_device_type` 抛 `RuntimeError: Current device type ... does not match the installed version's device type` |

## 落到标准部署：Qwen3-8B 在 Ascend 910B3 上的一层算子实测走读

在单卡 **`Ascend 910B3`** 上追踪 **`Qwen3-8B`**（`36` 层稠密模型，$H = 4096$）一段 $M = 2048$ 词的 Prefill 激活 `[2048, 4096]`（`BF16`）穿过“层前归一化 → 线性投影矩阵乘”的真机微基准（详见 [昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）：

1. **层前融合残差与归一化（`40` 个 `AIV` 核主导）**：`AddRmsNorm`（CANN `aclnnAddRmsNorm` 算子）处理两份 `[2048, 4096]` 输入，逐通道缩放向量为 `[4096]`，平均耗时 **`63.58 µs`**，向量计算占比 `aiv_vec_ratio` 达 **`74.3% ~ 75.2%`**，`MTE2` 搬入占 `18.0% ~ 18.9%`、`MTE3` 写出占 `26.8% ~ 27.0%`（自研 Ascend C 向量归约流水的逐行实现可另见下文源码区的 `add_rms_norm_bias.h` 示例）。
2. **`BF16` 线性投影矩阵乘（`20` 个 `AIC` 核 + `MTE1/MTE2` 高度重叠）**：以 `q_proj`、`o_proj` 这类方阵投影的形状为例，`MatMulV3`（`[2048, 4096] × [4096, 4096]^T`）平均耗时 **`256.61 µs`**，`cube_utilization` 达 **`96.82% ~ 97.01%`**；核内泳道 `aic_mac_ratio = 95.4%`、`aic_mte2_ratio = 82.4%`、`aic_mte1_ratio = 82.0%`、`FixPipe = 14.9%`——仅乘加与搬入相加即达 `177.8% > 100%`，说明乘加与数据搬运有重叠，单凭百分比还不能确定用了几组缓冲区。
3. **切到 `W8A8` 动态量化路径**：此例的输入尚未量化，`AscendW8A8DynamicLinearMethod.apply` 先由 `40` 个 `AIV` 核跑 `DynamicQuant`（**`31.79 µs`**，`aiv_vec_ratio 78.0% ~ 81.6%`，含向量量化计算与额外 `GM` 读写）写出 `INT8` 激活与 `FP32 pertoken_scale` 回 `GM`，再由 `20` 个 `MIX_AIC` 块（CANN 混合调度的 `20 AIC + 20 AIV` 协同块）跑 `QuantBatchMatmulV3`（**`195.61 µs`**，`cube_utilization 91.17% ~ 92.85%`）：

| `Qwen3-8B` 线性段实测对比（`[2048, 4096] × [4096, 4096]^T`，910B3 Stream-47 Steps 2–4） | `BF16` 路径均值 | `W8A8` 动态量化路径均值 | 实测比值与硬件原因 |
| --- | --- | --- | --- |
| **纯矩阵乘算子 Duration** | `256.61 µs`（`MatMulV3`） | `195.61 µs`（`QuantBatchMatmulV3`） | **`1.312×`**：`INT8` 乘加峰值更高、权重搬运减半 |
| **线性层两算子 Duration 之和**（含独立动态量化） | `256.61 µs` | `227.41 µs`（`31.793 + 195.613`） | **`1.128×`**：未融合 `DynamicQuant` 的向量计算与 `GM` 往返吃掉部分收益 |
| **连同 AddRmsNorm 算子 Duration 之和** | `320.19 µs`（`63.58 + 256.61`） | `292.45 µs`（`65.040 + 31.793 + 195.613`） | **`1.095×`**：未变动的向量归一化按阿姆达尔定律稀释纯执行提速 |
| **同流端到端跨度（`t_end,last − t_start,first`，含核间 `Wait Time`）** | **`388.26 µs`**（`376.44~395.08`） | **`457.90 µs`**（`453.10~461.18`） | **`0.848×`**：Eager 下多出 1 次算子切分，仅 `QuantBatchMatmulV3` 前即多出 `127.95~135.97 µs` 核间等待，反推整段更慢 |

反面实证同样鲜明：在 `Qwen3-8B`（`36` 层、`u=0.75`、`1,678` 块）`3` 步 Eager 剖析（`1` 步 Prefill + `2` 步 Decode）中，每层的 KV 缓存按“页交错”方式把同一页的 K 与 V 紧挨着摆放（K 切片跨页步长呈 `(0, 2H, 4H, ...)` 跳跃、内存视图不连续），导致 `2` 步 Eager Decode 共触发了 `144` 次整池连续化 `Slice` 核（`36` 层 × `K/V` 两张非连续视图 × `2` 步 Decode，耗时 **`92.3106 ms`**，占设备算子总时间 **`62.220%`**，每步 Decode 最低读写 `58.992 GiB`），而全 `3` 步真正执行注意力的 `108` 次 **FIA**（`FusedInferAttentionScore` 融合注意力核，`36` 层 × `3` 步）合计仅 **`2.356 ms`**（完整根因与 `FULL` 图模式区分见下一站[FlashAttention 与昇腾注意力算子族](ascend-flash-attention.md#实测劣化剖析页交错-kv-布局为何在-fia-内部触发整池连续化)）——数据排布不连续引发的 HBM 往返足以淹没再高的 Cube 峰值（注：核内 SRAM 绝对带宽、核外 L2 实时命中率及多机 MoE 融合线上命中率暂无本站 `910B3` 实测）。

## 混合专家单卡接力：一个 token 在 Vector 与 Cube 间怎样交替？

落到 `W8A8` 混合专家（**MoE**，如 `Qwen3-30B-A3B` 每词 `128` 选 `8`）前向层时，单个 token 在卡上按四步交替穿过 Vector 与 Cube：

1. **层前归一化、路由选专家与量化准备（Vector + 路由投影）**：先由 `AIV` 完成 `RMSNorm` 归约缩放，路由器投影与 Softmax Top-8 选出本词命中的 `8` 个专家与权重，并经 `npu_dynamic_quant` 生成 `INT8` 激活与 `pertoken_scale`（带共享专家的 MoE 可在 `shared_experts.py` 借 `prepare_input_for_overlap` 构造 `PreparedLinearInput`，在辅助流提前完成这段 `AIV` 量化以重叠等待；注意普通稠密线性层不会无条件提前量化）。
2. **派发与专家第一跳（Dispatch → Cube `gmm1`）**：经跨卡/本地派发将 `INT8` 激活按目标专家重排，与加载期已转成 `FRACTAL_NZ` 的专家 `INT8` 权重一起送入 `AIC`，调 `apply_gmm1_act_quant` 执行首次分组矩阵乘（`gmm1`；分组清单由 `cumsum_group_list` 校验 `group_list_type in [0, 1, 2]`，非法值直接抛 `ValueError: group_list_type should be in [0, 1, 2]`）。
3. **门控激活与二次动态量化（Vector）**：`AIV` 对 `gmm1` 输出执行 `SwiGLU` 逐项门控，并立刻做二次动态量化生成第二跳所需的 `INT8` 激活与尺度（融合 MC2 路径下与 `gmm1` 合并在 `grouped_matmul_swiglu_quant_weight_nz` 内完成）。
4. **专家第二跳与加权合并（Cube `gmm2` → Vector Combine）**：`AIC` 调 `apply_gmm2` 恢复隐藏维度，最后经 `combine` 汇总并由 `AIV` 按 Top-8 路由权重加权求和回到残差主干（完整单卡算子链见[从算子到 AI Core](op-to-ai-core.md#归一化之后矩阵和向量执行段怎样接上)，历史双机实录见 [GLM-5.3-Flash 昇腾运行器分册](glm-5-3-flash-ascend-runtime.md)）。

## 算子选路契约与相邻页分工

AI Core 属于芯片物理资源，无独立 CLI 开关（量化与图模式兼容预检可用[推理工作台](#/tools)并对照[昇腾附加配置体系](ascend-config-system.md)）。阅读昇腾算子选路源码时把握两项加载期与运行期边界：

- **权重和激活在不同阶段转换**。加载动态 W8A8 权重时，普通线性层转置后仅在激活量化类型为 `int8` 时由 `maybe_trans_nz` 决定是否转换为 NZ 格式。专家层直接调用 `npu_format_cast` 转 NZ 并展平尺度。前向时，已有 `PreparedLinearInput` 就复用量化结果，否则先做 `torch_npu.npu_dynamic_quant`。随后 `torch_npu.npu_quant_matmul` 使用 INT32 累加，按尺度转换到 `output_dtype`，本例输出 BF16。
- **自定义算子库 `vllm_ascend_C` 能力门控**：`enable_custom_op()` 通过 `HardwareProfile.supports(RUNTIME_CUSTOM_OPS)` 按硬件家族按需加载自定义 C++ 算子库。
- **共享专家能否一起算**。A3 与 A5 均声明 `CANN_MEGAMOE_SHARED_EXPERT_FUSION`。在 CANN MegaMoE 路径上，`enable_fused_mc2=3` 才会尝试合并共享专家，`2` 仍单独计算。A3 使用 INT8 权重布局，A5 使用 MXFP 布局。

| 相邻概念页 | 聚焦边界 |
| --- | --- |
| [张量排布](tensor-layout.md) | `ND` 与 `16×16` `FRACTAL_NZ` 分形内存排布、加载期 `maybe_trans_nz` 条件与 `weight_nz_mode` |
| [算子与 kernel 分层](ops-and-kernels.md) | 从 Python 算子到 `aclnn` / 自定义 C++ 扩展、kernel 发射与多核分块的软件栈 |
| [从算子到 AI Core](op-to-ai-core.md) | 逐行走读 `add_rms_norm_bias` Host Tiling 与 `CopyIn / Compute / CopyOut` Ascend C 核函数 |
| [存储层级与数据搬运](memory-hierarchy-and-data-movement.md) | HBM、核外共享 L2 与核内 SRAM 的容量/带宽物理权衡 |

## 对照源码

### 源码位置

- **官方文档与硬件架构依据**：CANN 8.0.RC2「基本架构」给出 Cube/Vector/Scalar 职责、耦合与分离架构、`AIC/AIV` 经 `GM` 交接及 `FixPipe` 写回 `GM` 或 `L1` 的路径（`aicore-handoff-walkthrough` 据此绘制）[S1]；昇腾官方「流水优化」给出 `CopyIn/Compute/CopyOut` 三段流水、队列同步与 `double buffer` 的片上空间边界[S2]；《昇腾 950 NPU 架构白皮书》给出 `1 Cube + 2 Vector` 子系统、`L1/L0/UB` 容量、`L0C → UB` 随路转换直通与 `Buffer ID` 同步机制[S3]。
- **核内向量流水与硬件档案（`v0.34.0`）**：`add_rms_norm_bias.h` 逐行调用 `CopyIn`、`Compute`、`CopyOutY`，配合 `TQue`、`PipeBarrier` 与硬件事件实现片上搬运与同步[C4]；`hardware_profile.py` 与 `utils.py` 实现四族硬件档案与 `enable_custom_op()` 的 `RUNTIME_CUSTOM_OPS` 门控[C5][C7]；`device_config.py` 的 `check_ascend_device_type` 负责芯片代际不匹配 `RuntimeError` 校验[C6]。
- **`W8A8` 线性层、专家分组乘与共享专家重叠（`v0.34.0`）**：`w8a8_dynamic.py` 实现稠密线性入口、`PreparedLinearInput`、加载后 `maybe_trans_nz` 以及专家侧直接 `npu_format_cast` 与 `apply_gmm1_act_quant` / `apply_gmm2`[C8][C9]；`shared_experts.py` 在辅助流复用线性层预处理结果 [C10]，输入类型 `PreparedLinearInput` 见 [C8]，`MegamoeSharedExpertFusion` 条件见 [C14]；`moe_utils.py` 的 `cumsum_group_list` 校验 `group_list_type`[C11]。
- **910B3 真机实测、数值推导与待核项**：单卡 `Ascend 910B3` 上 `[2048, 4096] × [4096, 4096]^T` 的 AddRmsNorm、`MatMulV3`、DynamicQuant 与 `QuantBatchMatmulV3` 实测耗时与核内泳道占比取自真机微基准归档[M12]；Eager Decode `144` 次整池 Slice（`92.3106 ms`、`62.220%`）对 `108` 次 `FIA`（`2.356 ms`）剖析取自同一实测档案[M13]；三组加速比 `1.312×` / `1.128×` / `1.095×` 及 `32 B` / `8192 B` 逻辑流量由设定直接算出[D]；`x = [1, 2]` 算例及 `4` / `1024` 个 `FP32` 块为教学示意设定[A]；核内 SRAM 绝对带宽、核外 `L2` 命中率与多机 MoE 融合命中率暂无本站 `910B3` 真机实测[I]。
