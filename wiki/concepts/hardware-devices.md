---
id: hardware-devices
title: 昇腾四族硬件体系：NPU、板卡、服务器与超节点
type: concept
origin: gap
summary: >-
  分清昇腾 NPU 裸片、加速板卡、服务器与超节点机柜四级物理结构及运行时逻辑 Device 边界，掌握 v0.34.0
  四族硬件能力档案（A2/A3/310P/A5）、主机内存与设备显存独立边界以及机内 HCCS/UB 与跨机 RoCE 带宽差距。
aliases:
  - NPU
  - 昇腾芯片
  - device
  - 卡
  - 单卡
  - 加速卡
  - 机器
  - 节点
  - 服务器
  - 单机
  - Atlas A2
  - Atlas A3
  - 超节点
  - SuperPoD
  - Atlas 900 A3 SuperPoD
  - 内存池化
  - MemFabric
  - MemCache
  - 910B
  - 910B3
  - 910C
  - Atlas 800T A2
  - Atlas 800I A2
  - Atlas 300I DUO
  - DUO
  - 310P
  - 310P Duo
  - NPUWorker310
  - HardwareProfile
  - SOC_VERSION
chapters:
  - '04'
order: 100
sources:
  - 'https://www.hiascend.com/developer/techArticles/20240914-1'
  - >-
    https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/910/others/acldevg/aclcppdevg_000537.html
  - >-
    https://www.hiascend.com/doc_center/source/zh/CANNCommunityEdition/900beta1/API/appdevgapi/aclcppdevg_03_0107.html
  - 'https://www.hiascend.com/developer/techArticles/20251203-5'
  - >-
    https://e.huawei.com/cn/documents/products/computing/b0b253c4d5da4e05ba80a39e3dc65fd2
  - 'https://e.huawei.com/cn/products/computing/ascend/atlas-800t-a2'
  - 'https://e.huawei.com/cn/products/computing/ascend/atlas-800i-a3'
  - 'https://e.huawei.com/cn/products/computing/ascend/atlas-800-inference-3000'
  - 'https://e.huawei.com/cn/products/computing/ascend/atlas-300i-duo'
  - 'vllm-ascend@4fdaeb39:docs/source/getting_started/installation/supported_hardware.inc.md#L1-L6'
  - 'vllm-ascend@4fdaeb39:docs/source/getting_started/quick_start/ascend_image/atlas-a3.inc.md#L26-L44'
  - 'vllm-ascend@4fdaeb39:docs/source/getting_started/quick_start/online/qwen3-0.6b-310p.inc.md#L2-L18'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/support_matrix/supported_models.md#L37-L76'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware.py#L16-L76'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L48-L591'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L397-L410'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/cpu_binding.py#L737-L745'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L153-L171'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L533-L697'
  - 'vllm@62d4bc3c:vllm/distributed/parallel_state.py#L1840-L2367'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1-L180'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/device_config.py#L29-L77'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/fp8_config.py#L24-L39'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: roofline-and-metrics
    kind: builds-on
    note: 承接算力屋顶与显存带宽斜坡，将抽象的 π_peak 与 β_HBM 落到昇腾四族芯片、板卡与互联链路上
  - to: hf-model-anatomy
    kind: builds-on
    note: 复用 Qwen3-8B 与 Qwen3-30B-A3B 的总参数、激活参数与精度口径，核算各族硬件的选卡边界
contradicts: []
updated: '2026-12-28'
legacyAnchors:
  怎么开: 选卡启动与硬件门禁报错排查
  v0300-四族昇腾硬件从-soc-识别到-hardwareprofile: v0340-四族昇腾硬件从-soc-识别到-hardwareprofile
  会报什么错: 选卡启动与硬件门禁报错排查
  开销和什么时候别开: 选卡启动与硬件门禁报错排查
  开箱硬件选卡启动配方与故障门禁: 选卡启动与硬件门禁报错排查
  生产边界与防坑速查表: 选卡启动与硬件门禁报错排查
  常见误解: 一张卡一颗裸片与一台服务器有什么区别
  主机内存和设备显存分别记什么账: 主机内存与设备显存各自管什么
  官方带宽规格能说明什么: 官方带宽规格与跨机并行分工
rawSources:
  - >-
    raw/sha256-4ad0a826ee278a8aae4b53a6b9dd14ca60685672bead700eda86212d11dd24a5.md
  - >-
    raw/sha256-9a71c5e275ab2ca3591da54fcaba5bb8a352680d097760b4adf5f7e8a6d65d13.md
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

## 一张“卡”、一颗裸片与一台服务器有什么区别？

排查部署问题时，先把物理模组、逻辑设备和 **Rank**（分布式进程组内分配给单个并行工作进程的全局编号）分开。机箱里的模组可以实际拆装，驱动向进程暴露**逻辑设备**（如 `/dev/davinci0`），并行策略再把 Rank 放到可见设备上。同一个模组可能对应多个设备。

在硬件 3D 示意图中，可以从 [42U 示例机柜](#/hardware?level=0) 进入 [A2 机箱内部](#/hardware?level=2) 和 [单个 NPU 模组](#/hardware?level=3)，再与 [A3 后部的三个抽屉](#/hardware?vendor=ascend&model=atlas-800i-a3&level=1&rear=1) 对照。要继续了解数据如何搬运，可阅读[存储层级与数据搬运](memory-hierarchy-and-data-movement.md)、[AI Core](ai-core.md)和[大规模推理集群基础设施](cluster-infrastructure-and-storage.md)。

```wiki-diagram
file: hardware-plate-cutaway-specimen
```

把物理装配映射回软件寻址，现场排障最关键的三条分界线如下：

1. **先查逻辑设备号，再定位模组。** Atlas A2 示例中，一个模组对应一个逻辑设备。Atlas 800I A3 有两个 NPU 抽屉，共 8 个模组、16 个逻辑设备。对使用 `DUAL_CHIP_CARD` 的设备档案，绑核代码按 `card_id = npu // 2`、`chip_id = npu % 2` 拆分编号。以宿主机默认顺序为例，`/dev/davinci5` 对应 `Card 2 / Chip 1`，和 `/dev/davinci4` 同属 ACU3，位于下方 A1 抽屉的 Slot 1。按 A3 容器部署文档挂载时，要核对同卡的两个设备节点。若容器或 `ASCEND_RT_VISIBLE_DEVICES` 重排了设备，先还原到宿主机编号。图中的计算区和 HBM 区域用于说明 [AI Core](ai-core.md) 如何访问显存，不能据此判断物理堆叠数。
2. **进程按 `ASCEND_RT_VISIBLE_DEVICES` 重映射本地编号**：宿主机虽有 `8` 或 `16` 个 `/dev/davinci*`，设置 `ASCEND_RT_VISIBLE_DEVICES=2,3` 后，当前进程只会看见重编号为本地 `0, 1` 的两个逻辑 `Device`。
3. **机内直连与跨机网络分属不同拓扑层级**：机内 NPU 之间经 **HCCS**（昇腾片间高速互联）或 **Unified Bus（UB）**[^ub-term] 多路直连（Atlas 800T A2 单卡聚合 `7` 条 HCCS 标称 `392 GB/s`），主机 CPU 经 **PCIe** 向设备下发控制与输入数据；一旦跨出机箱进入普通集群交换层，单卡对外走单口标称 `200 Gbit/s`（`25 GB/s` 线速）的 **RoCE**（以太网承载 RDMA）端口——注意 `392 GB/s` 是 `7` 路机内聚合口径、而 `25 GB/s` 是单口跨机线速，二者统计范围不同，不能直接做比值预测通信时延。

[^ub-term]: **两个同名缩写 `UB`**：硬件互联语境下的 **UB** 指昇腾新一代机内/超节点高速互联协议 **Unified Bus**；而算子与 [AI Core](ai-core.md) 语境下的 **UB** 指核内片上向量数据缓冲 **Unified Buffer**，阅读源码与文档时注意按层级区分。

## v0.34.0 四族昇腾硬件：从 SoC 识别到 HardwareProfile

`HardwareProfile` 把芯片分为四族。先用设备型号确定档案，再查 `WeightFormat` 和具体算子能力。常规推理由 MRV2 的 `NPUModelRunner` 执行，能用的指令和权重格式仍因卡而异。

- **编译期与运行期双校验锁卡**：构建阶段按 `SOC_VERSION` 写入编译期家族 `AscendDeviceType`（`A2`、`A3`、`_310P`、`A5`）；Worker 启动时调用 `check_ascend_device_type()` 比对 `torch_npu.npu.get_soc_version()`（`220..225` 为 `A2`、`250..256` 为 `A3`、`200..205` 为 `_310P`、`260` 为 `A5`）。**标准 `pip install vllm-ascend` 默认 wheel 仅面向 `A2`**，跨卡族混跑在启动期立即抛 `RuntimeError`。
- **语义契约驱动执行分路**：`get_current_hardware_profile()` 绑定当前家族档案，上层通过 `*Family / *Mode / *Policy` 与 `profile.supports(HardwareCapability.X)` 选择注意力后端、量化格式、绑核与图编译路径：

```wiki-diagram
file: hardware-fig-four-families
```

为 **`Qwen3-8B`**（稠密 GQA，`8.19B` 总参）与 **`Qwen3-30B-A3B`**（稀疏 MoE，`30.53B` 总参、每词激活 `3.35B`）选卡时，静态权重显存下界必须按**总参数量**计算（未激活专家同样常驻 HBM）：

$$W_{\text{GiB}} = \frac{N_{\text{params}} \times b_{\text{elem}}}{2^{30}}, \qquad W_{\text{Qwen3-8B, BF16}} \approx 15.26\text{ GiB}, \qquad W_{\text{Qwen3-30B-A3B, BF16}} \approx 56.87\text{ GiB}$$

| 硬件家族（`AscendDeviceType`） | 代表产品型号 | `Qwen3-8B`（`8.19B` 稠密）推荐形态 | `Qwen3-30B-A3B`（`30.53B` MoE）推荐形态 | 关键硬件与软件契约边界 |
| --- | --- | --- | --- | --- |
| **Atlas A2**（`A2`） | `Atlas 800T/I A2`、`900 A2 PoD`、`300T A2`（典型 `64 GB/卡`） | 单卡 `TP1` 直接跑 `BF16`（约 `15.26 GiB`）或 `W8A8` | `BF16` 权重 `56.87 GiB` 单卡留不出足够 KV，推荐 `2~4` 卡（如 `TP2` 每卡 `28.44 GiB`）或 `W8A8` | 标准 `NPUWorker`；与 A3 一样，加载原生分块 `FP8` 会抛 `NotImplementedError` |
| **Atlas A3**（`A3`） | `Atlas 800T/I A3`、`900/9000 A3 SuperPoD`（每逻辑核 `64 GB`） | 单逻辑设备可容纳，容器选取同卡两个逻辑设备 | 推荐 `1~2` 张物理卡（`1` 张双裸片物理卡即提供 `2` 个 `64 GB` 逻辑设备跑 `TP2`） | `DUAL_CHIP_CARD` 成对寻址；支持 `CANN_MEGAMOE` 与共享专家融合 |
| **Atlas 300I DUO**（`_310P`） | `Atlas 300I DUO`、`Atlas 200I Pro` | **不支持 `BF16`**；单芯 `TP1` 跑专用 `W8A8SC` 或小模型 `FP16`，必传 `--dtype float16` | **不支持 `BF16`**；用 `w8a8-QuaRot-310` 权重跑 `TP2` 并显式传 `--dtype float16`（上限 `16k`） | 走 `NPUWorker310` 与 `FORCE_NZ` 分形排布；无 `NPUGRAPH_EX`（禁扩展图后端与 `static/super_kernel`），禁装 `triton` |
| **昇腾 950PR / 950DT**（`A5`） | `950DT`、`950PR`（`96 / 112 / 128 / 144 GB` 档） | 按权重大小估算可放下 BF16 | 仅估算权重容量，FP8 配方须另核实 | `FP8_OPTIMIZED` 族；支持 `L0C→UB` **CV 融合**、原生 `FP8/HIF8/MXFP8/MXFP4` 与 **Unified Bus** 互联（见[昇腾 950 架构](ascend-950-architecture.md)） |

A5 档案允许加载自定义算子库（`RUNTIME_CUSTOM_OPS`），也声明了共享专家融合与 `requires_2d_nz_linear_input`。后者约束特定 NZ 线性投影的输入形状。选型时需区分“硬件指令能力”与“当前版本模型适配清单”：主基线 Qwen3 教程明确给出了 A2、A3 与 300I DUO（Dense 另列 TP 为 1 或 2 限制）的已验证范围，而昇腾 950（A5）的硬件支持项不能直接外推为两款 Qwen3 模型的 FP8 配方已实机验收。

对照三款整机时，注意中图朝向背面。按《Atlas 800I A3 超节点用户指南》09 版图 2-16 和表 2-3，上方 A2 抽屉容纳 ACU1、2、5、6，下方 A1 抽屉容纳 ACU3、4、7、8。这里的 A2 是抽屉编号。两侧整机朝向正面，右图是 3000 机箱的一种选配示例。

```wiki-diagram
file: hardware-plate-slot-die-cutaway
```

## 主机内存与设备显存各自管什么？

主机 CPU 内存（Host DRAM）与每颗逻辑 `Device` 的高带宽显存（HBM）物理隔离、各司其职（详见[设备内存](device-memory.md)）：Host DRAM 承载前端 `API Server`、`EngineCore`、分词结果、请求调度队列以及读取 `.safetensors` 时的主机中转缓冲；设备 HBM 则承载本卡模型权重分片、`KV cache`、前向激活峰值、集合通信缓冲与图捕获内存池。预算规划必须守住两条物理边界：

1. **Host DRAM 与邻卡 HBM 不能自动拼成免费显存池**：Host DRAM 再充裕，输入张量也须经 PCIe 拷入本卡 HBM 才能参与计算；每个 Worker 仅管理所绑定的那 `1` 个 `Device`，经绑定加载权重、`profile_run()` 实测峰值后将 `gpu_memory_utilization` 余量划为块池（见 [Worker 生命周期](npu-worker-lifecycle.md)与 [KV Cache 显存划定](kv-cache-memory-profiling.md)）。
2. **区分三笔显存口径：十进制标称 `GB`、板级二进制 `64.00 GiB` 与 OS 可见 `60.96 GiB`**：产品页常按十进制标注 `64 GB`（折合 $64 \times 10^9\text{ B} \approx 59.60\text{ GiB}$），不可与日志按 $2^{30}$ 换算的二进制 `GiB` 直接相减。以本站唯一真机实测卡型 **`Ascend 910B3`**（A2 代际，详见 [昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）为例：`npu-smi 25.5.0` 报告每卡板级总量为 **`65,536 MB`**（即二进制 **`64.00 GiB`**），而进程内 `acl.rt.get_mem_info` / `torch.npu.mem_get_info` 暴露给操作系统的总显存固定为 **`60.96 GiB`**；二者相差的 **`3.04 GiB`** 属于驱动、系统与设备底层预留（不单独归因于固件，且已从 OS 可见总量中扣除，不可拿 `60.96 GiB` 二次扣减）。两份环境采样相互独立：单卡容器记录显示 `lscpu` 暴露 `2` 槽 × `8` 核（`16 vCPU / 2 NUMA`），空载板级显存占 **`3,455 MB`**；八卡整机记录显示 `lscpu` 在虚拟化/ACPI 视图下报告 `8` 逻辑插槽 × `24` 核（`192 vCPU / 8 NUMA @ 2.4 GHz` 鲲鹏 `aarch64`，物理主板上为 4 颗鲲鹏双 Die CPU，每颗暴露 2 个 NUMA 节点），八卡空载板级显存占 **`3,426 ~ 3,442 MB`**（注：Atlas A3、`310P` 与昇腾 `950` 规格在本站均源自官方文档与源码契约，暂无本站真机吞吐实测）。

## 为什么多几张卡还会多出等待：机内 HCCS/UB 与跨机 RoCE

把模型切到多张卡后，局部中间结果必须跨物理链路同步才能进入下一步。软件并行维度与底层物理互联通过四层关系对齐：物理裸片/板卡/机柜 → `ASCEND_RT_VISIBLE_DEVICES` 过滤后的逻辑 `Device` → **HCCL**（昇腾集合通信软件库，见[集合通信原语](collective-communication.md)与 [CANN 与 HCCL](cann-hccl.md)）编排的全局 `rank` 通信组 → 上层 `TP / EP / DP / PP` 切分策略（HCCL 是上层通信软件库，底层自动走机内 `HCCS / UB` 或跨机 `RoCE`，在 Atlas 800T A2 等机型上 RoCE 网口可由 NPU 裸片直出而无需绕经主机 PCIe 网卡）。

### 官方带宽规格与跨机并行分工

据华为《Atlas 800T A2 训练服务器 技术白皮书》（第 16 版，同代系可追溯参照，峰值不等于推理应用层实测带宽）与产品页规格：

| 互联对象 | 官方标称理论峰值 | 统计口径与换算说明 | 推理并行切分准则 |
| --- | --- | --- | --- |
| **机内 HCCS** | **`392 GB/s`** | 每颗处理器的 **`7` 条 HCCS 链路聚合值**，`8` 路处理器两两直连组成 Full Mesh（白皮书未标注单/双向口径，不可当成单条双卡链路速率） | 承载每层两次高频同步的 **`TP All-Reduce`** 或机内高带宽 `EP` |
| **跨机 RoCE 端口** | **`200 Gbit/s` / 端口**（整机 `8` 个 `200GE QSFP` 光口） | 单网口线速，折合字节速率 $\frac{200\text{ Gbit/s}}{8} = \mathbf{25\text{ GB/s}}$（尚未扣除以太网与 RDMA 协议头） | 承载 `DP`、`PP` 或跨机远端 `EP` 激活派发，忌跨机切 `TP` |

`25 GB/s` 是单口线速，`392 GB/s` 是机内多链路聚合值。两者不能直接相除预测通信延迟。以 `2 × Atlas 800 A2`、`TP8 / DP2 / EP16` 为例，可以这样安排通信组。

```wiki-diagram
file: hardware-specimen-tp-ep
```

- **高频 `TP8` 锁在机内 `HCCS Full Mesh`**：两台机器本地 `0..7` 分别映射为全局 `rank 0..7` 与 `8..15`，各自的 TP 集合通信留在机内。实际通信次数取决于算子融合与并行方案（见[张量并行](tensor-parallel.md)与[专家并行](expert-parallel.md)）。
- **按目标专家分组时，跨机发送远端专家需要的激活并收回结果**：路由专家权重按 `EP16` 分散常驻 `16` 卡（两台 `DP` 机器**合起来**才持有一份完整的路由专家集合，空闲节点仍需协助对端计算远端专家）。若采用 All-Gather，收发范围会扩大。若换到单台 `16` 逻辑设备的 **Atlas A3** 或大显存 **昇腾 950DT**（原生 `MXFP8`），只有单节点放得下完整专家和运行期缓存，才可省下这段跨机传输（历史双机 16 卡异构全案见[GLM-5.3-Flash 双机并行与通信](glm-5-3-flash-parallel-comm.md#双机-16-卡通信域218-个同步边界与-hccl-缓冲账)）。

### 超节点与内存池化会改变这些边界吗？

`Atlas 900 / 9000 A3 SuperPoD` 超节点通过大规模高速互联织成紧耦合资源池，官方内存池化在此之上分出两层：**`MemFabric`**（跨节点、跨 HBM/DRAM 统一编址访问）与 **`MemCache`**（封装 `Put / Get` 对象缓存接口承载跨实例历史 KV 池，与执行集合张量运算的 `HCCL` 分属两层）。即便有统一编址，跨机复用历史 KV 仍需付出「**① 查找键值位置 → ② 校验前缀与块布局兼容性 → ③ 跨链搬运数据 → ④ 恢复本机算子可消费块布局**」四步物理开销（见 [Prefix Caching](prefix-caching.md) 与 [KV Pool](kv-pool.md)）。 部署前先核实硬件、驱动及运行库兼容性，再实测复用节省的计算时间能否抵消传输和管理开销。

## 选卡启动与硬件门禁报错排查

启动前按目标硅片家族匹配镜像与可见设备（单机容器挂载清单见[容器与起服务清单](ascend-env-and-serve.md)）：

1. **Atlas A2 单卡标准在线部署（`Qwen3-8B` BF16）**：

```bash
ASCEND_RT_VISIBLE_DEVICES=0 \
vllm serve /models/Qwen3-8B \
  --tensor-parallel-size 1 \
  --gpu-memory-utilization 0.85 \
  --max-model-len 32768
```

2. **Atlas 300I DUO（`310P`）兼容栈在线部署**（无论 FP16 或 `310P` 专用量化权重均须显式传 `--dtype float16`，禁用 `enable_npugraph_ex` 并限定解码图模式）：

```bash
ASCEND_RT_VISIBLE_DEVICES=0 \
vllm serve /models/Qwen3-0.6B \
  --dtype float16 \
  --tensor-parallel-size 1 \
  --gpu-memory-utilization 0.85 \
  --max-num-seqs 8 \
  --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY","cudagraph_capture_sizes":[1,2,4,8]}' \
  --additional-config '{"ascend_compilation_config": {"enable_npugraph_ex": false}}'
```

Worker 启动时依次经过 CANN `aclrtGetDeviceCount` 枚举、`NPUPlatform` 选定（见 [NPUPlatform](npu-platform.md)）、`NPUWorker._init_device()` 完成 DP 偏移与 `torch.npu.set_device()` 绑卡、`MemorySnapshot` 空闲显存门禁及 HCCL 建组：

```wiki-diagram
file: hardware-device-startup
```

现场最高发的四类硬件启动报错对照如下：

| 报错文案 / 现象 | 触发根因（`v0.34.0` 主基线） | 排查与处置 |
| --- | --- | --- |
| `RuntimeError: Current device type: ... does not match the installed version's device type` | `check_ascend_device_type()` 检测到现场 `get_soc_version()` 与安装包编译期硅片家族不符（如拿默认 `A2` 包跑 `A3 / 310P / A5`） | 切换对应硬件后缀镜像（如 `-a3` / `-310p`）或按目标 `SOC_VERSION` 重新编译安装 |
| `DP adjusted local rank ... is out of bounds for ... devices` | DP 本地偏移后的 `local_rank >= torch.npu.device_count()` | 核对容器挂载的 `/dev/davinci*`（A3 须成对挂载）、`ASCEND_RT_VISIBLE_DEVICES` 个数与本机 `DP × TP` 乘积 |
| `Free memory on device ... is less than desired GPU memory utilization` | `_init_device()` 空闲显存快照低于 `total_memory * gpu_memory_utilization`（即使显式设 `kv_cache_memory_bytes` 也会先过此门禁并跑 `profile_run()`） | 用 `npu-smi info` 查看同卡进程，确认归属后按作业管理流程释放资源，或适当下调 `--gpu-memory-utilization` |
| 跨机分布式建组长期挂起不报错 | 本机设备虽可枚举，但跨机 HCCL 握手不通 | 逐机核对 `HCCL_IF_IP`、`HCCL_SOCKET_IFNAME`、防火墙放行端口、全局 `rank` 与总 `world_size` |

## 对照源码

### 源码位置

- **主机、CANN 与超节点官方说明**：CANN 架构说明 [S1]、`aclrtGetDeviceCount` 与 HCCL 参与者文档 [S2]、`aclrtGetMemInfo` 查询与系统预留边界 [S3]、Atlas A3 内存池化 `MemFabric / MemCache` 实践 [S4]。
- **HCCS 与 RoCE 官方峰值及产品形态出处**：华为《Atlas 800T A2 训练服务器 技术白皮书》第 16 版 §5.1 表 5-1/5-2（每处理器 `64 GB`、7 条 HCCS 聚合理论峰值 `392 GB/s`、200GE RoCE）[S5]，以及 Atlas 800T A2（8 个 200GE QSFP 口）[S6]、Atlas 800I A3 [S7]、Atlas 800 3000 [S8] 与 Atlas 300I DUO [S9] 官方产品页；`Qwen3` 静态权重 `GiB` 与 `25 GB/s` 端口字节速率由参数量及位宽公式推导 [D]。
- **`v0.34.0` 文档与四族能力档案源码**：四大家族支持列表 [S10]、Atlas A3 双裸片容器选卡 `ASCEND_VISIBLE_DEVICES=0-1` [S11]、`310P` 必传 `--dtype float16` 快速开始 [S12] 及 `Qwen3` 模型硬件支持矩阵 [S13]；`device/hardware.py` 家族识别与 `device_config.py` `check_ascend_device_type` 校验 [C14][C22]、`HardwareProfile` 四族语义能力注册 [C15]、`NPUPlatform` 总显存守卫 [C16]、`DUAL_CHIP_CARD` `npu // 2` 寻址 [C17]、无 `NPUGRAPH_EX` 自动降级 [C18]、Worker 选卡与显存快照 [C19] 及上游分布式建组 [C20]。
- **运行器与量化**。`_make_model_runner()` 在 NPU 推理路径构造 MRV2 [C19]。原生 FP8 权重能力检查见 [C23]。
- **真机指纹与待核边界**：`Ascend 910B3`（A2 代际）单卡/八卡真机指纹（`npu-smi 25.5.0` `65,536 MB`、单卡空载 `3,455 MB` / 八卡空载 `3,426~3,442 MB` vs `acl.rt.get_mem_info` `60.96 GiB`、八卡 `lscpu` `192 vCPU / 8 NUMA @ 2.4 GHz`）见真机实测快照[M21]。待核：Atlas A3、Atlas 300I DUO（`310P`）与昇腾 950PR/950DT（`A5`）暂无本站真机实测吞吐；`392 GB/s` 未标注单向/双向统计口径，且尚缺同口径机内 HCCS 与跨机 RoCE 实测有效带宽曲线；`MemFabric / MemCache` 跨机复用收益须按目标软件版本与硬件配套独立验收 [I]。
