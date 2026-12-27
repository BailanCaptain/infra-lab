---
id: cann-hccl
title: CANN 与 HCCL：计算、通信和物理链路
type: concept
origin: gap
legacyAnchors:
  放到-glm-双机先建组再沿一个-token-看交接: 多机通信域分工与跨节点组网
  异构旗舰对照glm-双机跨节点通信域与调用统计: 多机通信域分工与跨节点组网
  双机-16-卡跨节点通信域与调用统计: 多机通信域分工与跨节点组网
  怎么开: 开箱环境核验启动配方与建链排障
  会报什么错: 开箱环境核验启动配方与建链排障
  常见误解: 一张卡上的通信请求怎样到达另一张卡
  生产边界与防坑速查表: 跨代际适配与运行期边界核对
  源码位置与待核边界: 源码位置
summary: >-
  CANN 提供昇腾计算软件能力，HCCL 负责组内集合通信；先沿单机 Qwen3-8B TP=2 的 All-Reduce 走通框架请求、通信库与物理链路四层，再系统拆解四层软件栈配套、多机多通信域分工、四步设备网络预检、HIXL 端点资源与 AI QoS 流量调度边界。
aliases:
  - CANN
  - 昇腾软件栈
  - HCCL
  - 集合通信库
  - Huawei Collective Communication Library
  - HCCS
  - RoCE
  - RDMA
  - HIXL LocalCommRes
  - LocalCommRes
  - hccn_tool
  - NNAL
  - ATB
  - TorchNPU
  - Triton Ascend
  - Gloo
  - torch_gloo
  - 通信域
  - ACL
  - AscendCL
  - Ascend Computing Language
  - EI0004
  - EI0009
  - EJ0001
  - RaSocketConnect
  - RaSocket
  - LinkEstablish
  - Getting socket times out
  - HCCL 建链失败
  - p2p timeout
chapters:
  - '05'
order: 130
sources:
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/910/index/index.html'
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/910/others/acldevg/aclcppdevg_000537.html'
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/900/API/hcclug/hcclug_000025.html'
  - 'https://www.hiascend.com/document/detail/en/canncommercial/800/hcclug/hcclug/hcclug_000039.html'
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/900/maintenref/troubleshooting/atlaserrorcode_15_0381.html'
  - 'https://gitcode.com/cann/hixl/wiki/A5%20LocalCommRes%E9%85%8D%E7%BD%AE%E6%8C%87%E5%8D%97.md'
  - 'https://gitcode.com/cann/hixl/blob/dcf0027ffb4408446bb3ae5b810e44f20f19cc3c/scripts/tools/hixl_tool/readme.md#L1-L275'
  - 'https://gitcode.com/cann/hixl/blob/dcf0027ffb4408446bb3ae5b810e44f20f19cc3c/docs/zh/api/cpp/HIXL-interface.md#L487-L665'
  - 'vllm@ced6857a:vllm/model_executor/layers/linear.py#L1765-L1784'
  - 'vllm@ced6857a:vllm/distributed/device_communicators/base_device_communicator.py#L231-L290'
  - 'vllm@ced6857a:vllm/distributed/parallel_state.py#L2283-L2310'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L1283-L1305'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/parallel_state.py#L62-L120'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/device_communicators/npu_communicator.py#L40-L60'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/fused_moe/moe_utils.py#L63-L100'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/device_op.py#L1250-L1273'
  - 'vllm-ascend@c09d3e20:tools/ai_qos.py#L453-L473'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/Ai_QoS_introduction_en.md#L1-L54'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/utils/utils.py#L18-L47'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/memcache_backend.py#L172-L195'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/installation.md#L112-L225'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L935-L950'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: hardware-devices
    kind: builds-on
    note: 先认识参与计算的设备与机内 HCCS、跨机 RoCE 物理链路规格
  - to: device-memory
    kind: builds-on
    note: 通信输入张量与 HCCL 缓冲同驻设备显存，须分清张量载荷与通信库预留
  - to: ai-qos
    kind: builds-on
    note: 共享 UB 链路出口发生集合通信与 KV 搬运争用时，需借助虚拟通道与优先级调度
  - to: collective-communication
    kind: builds-on
    note: 先掌握 rank、通信组与 All-Reduce 等集合通信语义，再对照 CANN/HCCL 软件栈与链路实现
contradicts: []
updated: '2026-12-07'
rawSources:
  - 'raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md'
---

## 一张卡上的通信请求，怎样到达另一张卡？

多卡推理既要在单卡上执行矩阵运算，又要按并行约定在多张卡之间交换中间张量。在昇腾软件栈中，**CANN**（Compute Architecture for Neural Networks，昇腾计算软件架构）连接推理框架与底层设备，向上提供算子（矩阵乘、归一化等具体设备运算）、运行时（通过 **ACL**，即 **AscendCL / Ascend Computing Language** 底层运行时接口管理设备执行、显存与任务流）和图执行能力；**HCCL**（Huawei Collective Communication Library，华为集合通信库）是其中负责组织多卡数据交换的通信库，物理链路承载实际字节传输；vLLM 负责推理调度，vllm-ascend 把计算与通信接到昇腾接口上。

下图以两张卡为例，各自以一个 [rank](collective-communication.md#两张卡交换以后各自手里多了什么)（分布式参与者编号）参加一次 [All-Reduce](collective-communication.md#all-reduce)(SUM)：做完后两张卡都拿到对应位置之和。

```wiki-diagram
file: cann-hccl
```

沿实线箭头向下看：框架交出张量、参与的组和求和约定，CANN 里的 HCCL 安排收发与归约，设备通过物理链路交换字节；虚线箭头表示结果就绪后交回各自的后续计算。两侧都要参加同一操作。图中软件框代表各端的职责，省略中间适配层和传输轮次；卡图标表示逻辑设备。HCCL 既支持同组共同参与的[集合通信](collective-communication.md#两张卡交换以后各自手里多了什么)，也支持指定两端之间的点对点收发，适用于单机和多机。

## 为什么本地算完，还要等通信？

**把计算分到多卡，也把一次计算需要的输入和结果分散了。** 例如矩阵按输入维切分（`RowParallelLinear`）后，每张卡只算出形状完整、数值不全的部分和，后面的归一化与残差相加必须等各卡贡献合齐。

用单机两卡的 **`Qwen3-8B`（`TP=2`，`BF16` 精度：每个浮点数占 16 位即 `2 B`）** 端到端走一遍一次 `All-Reduce` 的完整链路（记本步并行处理的 token 行数为 `T`，例如单请求 decode 时 `T = 1`）：

1. **框架层给出部分和与通信组**：本层 `RowParallelLinear`（注意力的 `o_proj` 或 MLP 的 `down_proj`）在每卡算出 `[T, 4096]` `BF16` 部分和，交给 `vllm` 的 TP 通信组（`device_group`）与 `torch.distributed`。
2. **HCCL 组织集合归约**：Worker 启动时已指定 `hccl` 后端；HCCL 接管这次 `All-Reduce(SUM)`，安排两张卡分片收发并逐元素相加。
3. **机内物理链路搬运字节**：同一台服务器内的两张卡通过机内高速互联（如 **HCCS** 芯片间高速总线或 **Unified Bus** 统一互联总线）交换字节，归约完成后把完整 `[T, 4096]` 交回各自的后续算子。

在 `Qwen3-8B` 这类标准稠密模型按常规 TP（`TP >= 2`，未启用融合降维通信替代常规归约）运行时，每层有 `2` 处 `RowParallelLinear`——attention 输出投影后一次、**SwiGLU**（门控线性前馈激活）MLP 降维后一次。整座 `36` 层主干一次前向固定触发 **`2 × 36 = 72` 次** `All-Reduce`（层外词表入口与 `lm_head` 出口另计）。计算只在需要远端结果的依赖处等待，并非每次调用都让无关进程做全局屏障；一次通信要付出发起、传输、归约及等待时间，还需要设备缓冲（见 [HCCL 缓冲](hccl-buffer.md)）。

先分清相邻的四层职责，才能判断该检查哪里：

| 层次 | 决定什么 | 单机 `Qwen3-8B TP=2` 对应项 |
|---|---|---|
| 并行计算 | 谁保存、计算哪一片 | [TP](tensor-parallel.md) 分矩阵（MoE 还可叠加 [EP](expert-parallel.md) 与 [DP](data-parallel.md)） |
| 通信操作 | 结束后每个参与者拿到什么 | `All-Reduce(SUM)` 合齐部分和（出口用 [All-Gather](collective-communication.md#all-gather) 拼词表） |
| 框架接口与通信库 | 怎样提交并组织这次操作 | `RowParallelLinear` → `vllm` 通信组 / `torch.distributed` → HCCL |
| 物理链路 | 字节沿什么连接搬运 | 机内 HCCS / Unified Bus（跨机部署另走 RoCE，主机侧走 PCIe） |

**HCCS** 是昇腾芯片间高速互联总线（注意区分软件集合通信库 **HCCL** 与硬件总线 **HCCS**：HCCL 除 HCCS 外还可运行在 RoCE 与 Unified Bus 等链路上），**RoCE**（RDMA over Converged Ethernet）是基于以太网的远程直接内存访问网络，**PCIe** 连接宿主机 CPU 与加速卡，**Unified Bus（UB）**是新一代统一互联总线。网线或总线的名称无法决定应该拼接还是求和。在 `Ascend 910B3`（运行于 `CANN 9.1.0`；`v0.30.0` 发布镜像栈钉 `CANN 9.2.0`）的独立 `TP=4` HCCS `All-Reduce` 微基准中，单次 `16 MiB` 归约按累计 HCCS 链路传输时长（`1.4208 ms`，大于算子墙钟）折算的单链均速为 `17.71 ~ 17.74 GB/s`（`25.165824 MB / 1.4208 ms`），单次算子墙钟耗时 `0.5251 ms / 522.66 µs`（按墙钟折算逻辑流转约 `47.93 GB/s`；二者均不可与 7 条 HCCS 链并行理论峰值 `392 GB/s` 直接相除对比利用率），完整链路数据见[通信基础 910B3 真机标尺](collective-communication.md#ascend-910b3-真机标尺tp4-hccs-all-reduce-微基准与理论峰值落差)与 [Ascend 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)。

放大到双机 16 卡部署时，机内高速总线与跨机网络构成两级物理通路——下图用双节点立体剖面直标机内 `HCCS`、跨机 `RoCE` 网口与中央交换机，并与逻辑上的 TP、DP、EP 通信域一一对应（整座机房的三平面网络隔离与 RoCEv2 无损机制详见 [大规模推理集群基础设施](cluster-infrastructure-and-storage.md)；也可直接切到 [Atlas 800T A2 机内 HCCS 3D 拆机视角](#/hardware?level=2)、[芯片互联数据流 3D 视角](#/hardware?level=4&flow=interconnect) 或 [42U 机柜背面 RoCE 光纤理线 3D 视角](#/hardware?level=0&rear=1) 观察实体接口与走线）：

```wiki-diagram
file: cann-hccl-plate-two-node
```

对照源码追调用链时，须把“建组”与“选链路”分开看：Worker 启动时先选 `hccl` 后端，模型并行初始化沿用该后端创建各设备通信组，再把选定组交给设备通信器；这条调用链只证明通信组归属，不能反推每次通信经过哪条物理链路。普通张量通信走 `torch.distributed`，而主机 CPU 的 **Gloo**（PyTorch 面向 CPU 进程间通信的集合通信后端）控制组与 **MC2**（通算融合算子）派发/收回等专用入口有各自独立调用路径，仍须分开核对。


## 数据精度和本地计算，怎样影响通信？

**计算决定要交接的张量，张量的数据类型决定每个元素占多少字节。** `BF16`（16 位脑浮点）每元素 `2 B`，`INT8`（8 位整数）每元素 `1 B`。在单机 `Qwen3-8B` `TP=2`（`BF16`，隐藏宽度 `H = 4096`）上，每次 `All-Reduce` 交出 `[T, 4096]` `BF16` 部分和：单 token decode（`T = 1`）的逻辑载荷是 `4,096 × 2 B = 8 KiB`，`512` token prefill 则是 `4 MiB`。

开启 **W8A8** 量化（可量化层的权重与激活用 8 位整数计算，再用缩放参数恢复为 `BF16`）后，**并不意味着层间隐藏向量一律按 `INT8` 传输**——通信字节数取决于实际交给通信算子的张量类型：

| 通信阶段 | 实际交给通信的张量类型 | 单元素／单副本逻辑载荷 |
|---|---|---|
| 标准 `BF16` TP 归约（如 `Qwen3-8B TP=2`） | `BF16` 部分和 | 每元素 **`2 B`**（`H=4096` 单 token `8 KiB`） |
| `W8A8` 量化模型 TP 归约 | 恢复后的 `BF16` 部分和 | 每元素 **`2 B`**（并未因 W8A8 减半） |
| `W8A8` **MoE**（混合专家）派发 dispatch（`MC2` 或 SP W8A8 动态量化路径） | 先动态量化再发：`INT8` 隐藏向量 + 每 token 一个 `FP32` 缩放系数（非 SP 常规 DP `AllGather` 分支仍按 `BF16` 收集） | `H × 1 B + 4 B`（`H=4096` 时 `4,100 B/副本`） |
| `W8A8` MoE 收回 combine | `BF16` 专家结果 | 每元素 **`2 B`** |

量化细节见[量化](quantization.md)，矩阵如何产生部分和见[矩阵乘与权重](matmul-and-weights.md)。除了数据类型，All-Reduce 还须约定归约操作（`SUM` 求和，也可按接口选择乘积、最大值或最小值）；所有参与者的类型、元素数、操作与调用次序必须一致。

## 装了 CANN，为什么还不能直接运行模型？

**驱动让系统使用设备，CANN 提供设备侧计算能力，框架和推理引擎再把模型接到这些能力上。** 容器主要封装用户空间软件；宿主机仍须安装与硬件匹配的驱动与固件，并把所用设备节点、驱动库与管理工具挂载进容器。

从下往上核对四层责任：
1. **宿主机底座**：驱动、固件与容器设备节点映射（例如 Atlas A3 每颗处理器含两个裸片 DIE，容器须映射两个设备节点；**950DT**［昇腾下一代推理芯片 Ascend 950DT］另须映射专属设备节点）。
2. **昇腾计算栈**：**CANN Toolkit**（运行与开发套件）、对应硬件的 **Ops**（算子包）、**NNAL**（神经网络加速库，提供 **ATB** 即 Ascend Transformer Boost 昇腾大模型算子加速库）以及 **HCCL**。
3. **框架适配层**：**PyTorch**、**TorchNPU**（将 PyTorch 算子接入 NPU 的插件）、**Triton Ascend**（将 Triton 核函数编译到 NPU）与按硬件匹配的 **FLA NPU**（卷积与线性注意力算子包）。
4. **推理引擎层**：**vLLM** 与 **vllm-ascend**（负责请求调度、Worker 选 `hccl` 建组与算子/通信入口）。

选择安装路径时，先看起点已经包含什么：

| 起点 | 已经提供什么 | 还要完成什么 |
|---|---|---|
| 完整 vLLM Ascend 推理镜像 | 配套 CANN（`v0.30.0` 发布栈钉 `9.2.0`）、框架、推理引擎与插件 | 核宿主机驱动配套、映射所用设备，再跑推理验证 |
| CANN 镜像或已有 CANN 环境 | Toolkit、硬件对应 Ops、NNAL；已有环境须逐项确认 | 安装配套框架、引擎、插件与该硬件所需算子包 |
| 基础 Linux 环境 | 操作系统与自行准备的 Python 环境 | 先装 CANN 各组件，再完成上一行的软件安装 |

例如，容器内能查到 NPU 设备，却因未挂载宿主机 `driver/lib64` 下的 `libascend_hal.so`（硬件抽象层驱动库）或缺少 NNAL 动态库而加载失败，应先检查挂载与 `set_env.sh` 环境脚本（容器挂载细节见[昇腾运行时与调优](ascend-runtime-and-tuning.md)）；同理，其他 Python 包重装社区 Triton 后会覆盖共享路径里的 Triton Ascend 文件，重填并行参数解决不了这一层问题。

## 多机通信域分工与跨节点组网

**一个 `rank` 可以同时属于多个通信组，每次通信调用必须选对组。** 下面把四层软件栈、双机 16 卡（`Node 0` 持全局 `rank 0–7`，`Node 1` 持 `rank 8–15`）三类基础通信域及 `v0.30.0` 扩展域收在一张总览图里：

```wiki-diagram
file: cann-hccl-fig-stack-and-domains
```

- **机内 TP 组**（如 `{0…7}` 与 `{8…15}`）：成员全部在同一台机器内，通过机内 HCCS / UB 合算矩阵部分和与词表分片，避免把逐层同步拖上跨机网络。
- **跨机 DP 设备组**（如 `{0,8}、{1,9}…{7,15}`）与 **CPU Gloo 控制组**：多组并行时，跨机同号卡配对组成 DP 设备通信组（经 RoCE 交换大模型 MoE 激活）；引擎之间同步“是否还有未完成请求 / 是否暂停”的两个 `int32` 控制标志则默认走宿主机 CPU 的 **Gloo** 通道，与 HCCL 承载的设备张量分开。
- **全集群 EP / MC2 组**（如 `{0…15}`）：当 MoE 专家分布在全部 16 卡时，跨全组完成专家派发与收回。
- **`v0.30.0` 扩展通信域**：在 `TP / DP / EP / MC2 / dynamic_eplb / 细粒度 TP` 之外，`init_ascend_model_parallel` 新增了 `edp`（Engram `DP × PCP` 组，其中 **PCP** 指预填充上下文并行，开启主机共享时走 `gloo` 否则 `hccl`）与 `kvpp`（`TP × PCP` KV 流水广播组）；睡眠模式额外清理还引入 `1 MiB` 的 `sleep_lifecycle_anchor` 锚点防止误拆活跃组（见 [Sleep mode](sleep-mode.md)）。

> **延伸对照（双机 16 卡 GLM-5.3-Flash 通信明细）**：固定双机 `2×Atlas 800 A2`（`TP8 / DP2 / EP16`、`W8A8`）下 `GLM-5.3-Flash` 的 `218` 个主干通信调用边界、R1 `32 KiB/卡` 载荷及 MC2 / AllGather 选路明细，统一归档于 [GLM-5.3-Flash 分册四](glm-5-3-flash-parallel-comm.md#双机-16-卡通信域218-个同步边界与-hccl-缓冲账)。

## HCCL 调用链、算子展开模式与三层超时边界

把启动建组、前向分流、算子展开、物理链路与超时护栏放到同一张全景蓝图里，可以一眼看清“代码入口、运行期状态与物理承载”之间的解耦关系：

```wiki-diagram
file: cann-hccl-flow
```

沿图从上到下把握四个关键决策点：

1. **启动期三步建组与常驻 STATE 分离**：Worker 在 `_init_worker_distributed_environment` 先完成批不变性环境检查（开启批不变模式时自动置 `HCCL_DETERMINISTIC=strict`）并选定 `hccl` 后端，接着调用 `ensure_model_parallel_initialized` 切分上游 `TP / PP / DP / EP / CP` 设备组与宿主机 `cpu_group`（Gloo），最后由 `init_ascend_model_parallel` 补建昇腾扩展域（`edp`、`kvpp`、`mc2` 及睡眠清理保护锚点；`v0.32.0rc+` 新增专家 `_ETP` 重建、`v0.34.0+` 第二代模型运行器显式配置 `pp_broadcast`，完整演进见文末「对照源码 · [版本差异](#版本差异)」）。
2. **`HCCL_OP_EXPANSION_MODE` 算子展开分流**：该环境变量控制集合通信算子在芯片上的展开执行位置——`AIV` 展开至向量核以缓解 AI CPU 调度瓶颈（官方性能调优指南及部分模型的 ACL Graph 捕获路径默认推荐）；`AI_CPU` 为通用默认路径（如 `npu_mm_reduce_scatter_base` 默认 `comm_mode="ai_cpu"`）；`HOST` 走宿主机侧展开；若设为 `CCU_SCHED`，`device_op` 会将 `npu_mm_reduce_scatter_base` 切至 `comm_mode="ccu"`。生产中应按具体模型基线选择，而非对所有混部或单机负载一刀切套用 `AIV`。
3. **三层超时守卫与 `main` 容错覆写**：建链握手阶段受 `HCCL_CONNECT_TIMEOUT` 约束，前向集合算子执行等待受 `HCCL_EXEC_TIMEOUT` 约束，跨流事件等待受 `HCCL_EVENT_TIMEOUT` 约束。`v0.30.0`～`v0.34.0` 上三者均由环境变量显式传入；到了 `main` 分支，一旦开启容错模式，框架会依据 `additional_config.npu_op_timeout_seconds`（默认 `60s`）主动覆写 `HCCL_EXEC_TIMEOUT = T` 与 `HCCL_EVENT_TIMEOUT = T + 1`（并在 `TP > 1` 时置 `TORCH_HCCL_ASYNC_ERROR_HANDLING=0`），手工导出的后两项超时会被覆盖并打印告警（见文末「对照源码 · [版本差异](#版本差异)」）。
4. **显存分工与本站 `Ascend 910B3` 实测边界**：每建一个 HCCL 设备通信域都会在 `libhccl.so` 侧预留独立通信缓冲；启动日志中的 `non_torch` 显存（`910B3` 实测单卡约 `0.03 GiB`、多卡约 `0.43 ~ 0.55 GiB`）**同时包含 HCCL 通信域缓冲与 CANN/运行时上下文，不可把整笔增量全数归因于 HCCL 缓冲**，其扣减口径与 MC2 `GetMaxWindowSize` 窗口计算统一归入 [HCCL 缓冲](hccl-buffer.md)。在实测口径上，本站目前仅保留 `Ascend 910B3` 单机 `TP=4` HCCS `16 MiB` 微基准数据（`MatMulV3 70.48 ~ 70.66 µs`、`hcom_allReduce_ 522.66 ~ 525.10 µs`、采样窗口内 4 次 `MatMulV3` 累计 `Computing 283.18 µs` 对 2 次未重叠归约合计 `1,047.76 µs` 零重叠、单链边样本 `17.63 ~ 17.93 GB/s`）；**跨机 RoCE 实测带宽、`HCCL_OP_EXPANSION_MODE`（`AIV` 与 `AI_CPU`）A/B 加速比、HIXL 端点生成与 A3 交换机 AI QoS 收益目前均暂无本站 `Ascend 910B3` 真机实测**，调优收益须以目标集群现场测量为准。

## 启动多机前，先检查哪一层网络？

**先确认设备之间能到达，再检查推理进程能否按约定一起工作。** 宿主机 IP 供 SSH 登录、服务 API 与进程协调使用；每张 NPU 还有自己独立的设备网络地址。主机能互访、API 端口可达，都不能证明设备数据面互通。

以两台机器为例，先分别查询设备地址，再从机器 0 的 NPU 0 探测机器 1 的目标 NPU 并交换方向；实际部署应覆盖所有参与的设备对与双向路径。按四层顺序排查，可以避免把物理链路问题与程序逻辑问题混为一谈：

| 检查对象 | 得到什么证据 | 结果异常时先查什么 |
|---|---|---|
| 本机设备、光模块和端口 | 设备可见，`link status: UP`，健康检查 `Success` | 驱动、设备状态、物理接线及交换机端口 |
| 设备网络地址与路由设置 | 两边 NPU 地址、网关、对端端口与集群规划一致 | 设备 IP、接线与 `/etc/hccn.conf` 是否对应 |
| 所用 NPU 对之间的双向探测 | 收发包数相同、零丢包 | 失败方向的源设备、目标设备地址及交换链路 |
| 推理进程的连接与共同执行 | 各角色端口可达，组员到齐并完成匹配调用 | 监听地址、网卡、端口、rank、形状与调用次序 |

连通后若仍出现建链超时或算子等待，需结合全组首错日志排查（取证流程见[推理排障](inference-troubleshooting.md#分布式通信区分交换慢和有人没到)，运行期网卡选路与超时调优见 [HCCL 关键运行期调优](ascend-runtime-and-tuning.md#hccl-关键运行期调优aiv-直驱-roce链路-qos-与双超时机制)）。

**PD 分离**（Prefill/Decode 预填充与解码拆池部署）方案采用 **HIXL**（Huawei Xfer Library，昇腾面向内存直连与高速数据面搬运的传输库）时，由 **LocalCommRes** 描述本进程可用的通信端点（位于主机还是设备、协议类型、地址与直连对端）。CANN 9.1.0 依赖静态拓扑与路由脚本生成端点文件，CANN 9.2.0 起支持自动生成或使用配套 `hixl_tool local_comm_res` 预生成（注意该工具面向 A5 架构，且与旧脚本单编号输出文件名不同，接入 Mooncake 时须核对消费者版本）。

## AI QoS 怎样处理共享链路上的争用？

**AI QoS 让支持的交换网络按流量类别安排服务先后，解决的是出口拥塞时谁先走。** 例如计算正等集合通信结果，而 KV cache（历史键值缓存）正在主机与设备间搬运；两类流量同时冲向同一出口超过处理能力时就会排队。

在支持的 **Unified Bus（UB，统一互联总线）**拓扑中，**Virtual Lane（VL，虚拟通道）**把流量分到不同逻辑通道，再按 **strict priority（SP，严格优先级）**调度：高优先级队列先发送以压低关键通信排队，低优先级则相应延后。总带宽仍由物理硬件决定，请求调度仍归推理引擎。

下表把两套最容易混淆的 QoS 机制（整机交换机 `tools/ai_qos.py` 与引擎内 KV 传输 `qos_priority`）并排对照（多机 4 层设备网络预检步骤已列于上一节）：

| 对比维度 | 整机交换机 AI QoS（`python -m tools.ai_qos`） | 引擎内 KV 传输 `qos_priority`（`v0.30.0` 主基线） |
| --- | --- | --- |
| **适用范围** | Atlas A3 超节点（统一总线 UB 虚拟通道调度） | 预填充/解码 PD 分离 Mooncake 连接器与 KV 池 |
| **配置键与取值** | `--AIV` / `--SDMA` / `--PCIEDMA`（`high` / `middle` / `low`，默认 `high / low / high`） | `kv_connector_extra_config.qos_priority`（`v0.30.0` 严限整数 `0–4`、布尔报错，PD 默认 `1`；`v0.32.0rc+` 扩至 `0–7` 且未填跳过注入） |
| **落地与生命周期** | 脚本写本机端点并打印交换机 `remap` 命令，须手动登交换机执行；进程退出后持续生效，须 `unset` + `undo` 清理 | `inject_qos` 合并顶层键 `comm_resource_config.qos` 至 `ASCEND_GLOBAL_RESOURCE_CONFIG`（KV 池 Memcache 写 `MF_DEVICE_UB_QOS`），随进程生命周期生效 |
| **关键限制 / 规则** | 仅限 Atlas A3 SuperPoD；受驱动限制 `AIV` 项当前未生效 | 直连库 HIXL 客户端/服务端按发起端取值（`pull` 取 D 侧，`push` 取 P 侧） |

使用前务必分清三个关键边界：
- **硬件、两步生效与生命周期范围**：整机 AI QoS 限定于 Atlas 800T A3 / Atlas 900 A3 SuperPoD，需特权容器与配套驱动/UB 交换机固件；在 `v0.30.0` 基线上统一经 `python -m tools.ai_qos` 配置 **AIV / SDMA / PCIEDMA** 三键（分别对应向量计算核、系统直接内存搬运与主机总线直接内存搬运，默认 `high / low / high`），且受驱动限制 `AIV` 项当前不生效。该脚本只写本机端点并打印 `hccs qos remap` 等交换机命令，仍须登录交换机手工执行，且推理进程退出后配置持续生效，直至执行端点 `unset` 与交换机 `undo`。
- **两套 QoS 互不等同**：引擎内 `kv_connector_extra_config.qos_priority`（`v0.30.0` 严格接受整数 `0–4`、PD 默认 `1`）通过 `inject_qos` 写入环境变量 `ASCEND_GLOBAL_RESOURCE_CONFIG` 的顶层键 `comm_resource_config.qos`（KV 池 Memcache 后端写 `MF_DEVICE_UB_QOS`），与交换机 AI QoS 的 `high/middle/low` 和 VL 编号不是同一套体系；在 HIXL Client/Server 传输中采用发起端取值（`pull` 用 decode 侧，`push` 用 prefill 侧）。
- **同名缩写辨析与延伸**：本节 **UB** 是 Unified Bus（[AI Core](ai-core.md) 中的 UB 是片上 Unified Buffer）；**SP** 是 strict priority（与[序列并行](sequence-parallel.md)重名）。虚拟通道映射机制详析见 [AI QoS](ai-qos.md)；面向昇腾 950 的任务调度与互联拆解见[昇腾 950 的任务执行与互联](ascend-950-execution-interconnect.md)。

## 开箱环境核验、启动配方与建链排障

**1. 容器环境与 NNAL 快速核验**：在已有 CANN 环境的目标 shell 中按顺序确认驱动与加速库就绪（`v0.30.0` 发布栈钉住 `CANN 9.2.0`，`v0.32.0rc+` 升至 `9.2.1`）：

```bash
ls /usr/local/Ascend/nnal/atb/set_env.sh
find /usr/local/Ascend/nnal/atb -name 'libatb.so'
source /usr/local/Ascend/ascend-toolkit/set_env.sh
source /usr/local/Ascend/nnal/atb/set_env.sh
python -m pip check
```

**2. 单机多卡 HCCL 启动参考配方**：以下以单机 `TP=4` 部署 `Qwen3-8B` 为例，显式开启 `HCCL_OP_EXPANSION_MODE="AIV"` 并设置建链与执行超时（多机部署另按现场网卡补齐 `HCCL_IF_IP` / `HCCL_SOCKET_IFNAME` / `GLOO_SOCKET_IFNAME`）：

```bash
HCCL_OP_EXPANSION_MODE="AIV" \
HCCL_CONNECT_TIMEOUT=1800 \
HCCL_EXEC_TIMEOUT=1800 \
vllm serve /models/Qwen3-8B \
  --tensor-parallel-size 4 \
  --gpu-memory-utilization 0.85 \
  --max-model-len 8192
```

**3. 多机设备网络四步预检**：Atlas A2 遍历 `0..7` 检查 RoCE 端口与 `-ping -g address`；Atlas A3 超节点有 16 个逻辑设备（`hccn_tool -i` 遍历 `0..15`，查 `-vnic -g` 与跨机 HCCS `-hccs_ping -g sdid <对端SDID>`；`npu-smi info -t spod-info -i <0..7> -c <0|1>` 核对物理卡号与双裸片 `sdid`/`superpodid`，纯超节点 HCCS 组网下未接线的 RoCE 端口显示 `DOWN` 属正常）；若目标设备为 Ascend 950DT，`v0.34.0+` 起迁移至 UB 网络预检命令 `urma_admin show` 与 `urma_ping -I <local-eid> <remote-eid>`（见文末「对照源码 · [版本差异](#版本差异)」）：

```bash
# Atlas A2（0..7）RoCE 预检示例
for i in {0..7}; do hccn_tool -i "$i" -link -g; done
for i in {0..7}; do hccn_tool -i "$i" -net_health -g; done
for i in {0..7}; do hccn_tool -i "$i" -ip -g; done
for i in {0..7}; do hccn_tool -i "$i" -lldp -g; done
for i in {0..7}; do hccn_tool -i "$i" -netdetect -g; done
for i in {0..7}; do hccn_tool -i "$i" -gateway -g; done
cat /etc/hccn.conf
hccn_tool -i 0 -ping -g address x.x.x.x
```

**4. AI QoS 与 KV `qos_priority` 开关分工**：A3 集群上通过 `python -m tools.ai_qos`（`--AIV` / `--SDMA` / `--PCIEDMA`，默认 `high / low / high`；`unset` 恢复端点并打印交换机 `undo`）配置整机 VL 调度；引擎内 KV 传输通过 `kv_connector_extra_config.qos_priority` 交由 `inject_qos` 写入 `ASCEND_GLOBAL_RESOURCE_CONFIG` 的顶层键 `comm_resource_config.qos`（`v0.30.0` 严限 `0–4` 且 PD 默认 `1`；`v0.32.0rc+` 扩至 `0–7` 且未填跳过注入，见文末「对照源码 · [版本差异](#版本差异)」；KV 池 Memcache 后端写入 `MF_DEVICE_UB_QOS`）。

**5. HCCL 建组、传输初始化与建链高频错误码速查**：

| 错误码或套接字报错特征 | 所属阶段与直接含义 | 优先核查项 |
|---|---|---|
| `EI0004`（ranktable 读取、路径或字段配置失败） | 通信组初始化配置阶段 | 核对 ranktable 路径权限、JSON 字段完整性与节点/设备映射 |
| `EI0014`（集群信息校验失败） | 通信域初始化集群校验阶段 | 核对 `cat /etc/hccn.conf` 实际设备 IP、TLS 证书与全局唯一 `superDeviceId` / `rank_id` |
| `EI0009`（`Device ... transport init error`） | 传输初始化阶段 | 先看具体 `Reason` 是否指向端口、链路或通道资源，勿无证据断言物理断链 |
| `EJ0001`（HCCP 启动或初始化失败） | HCCP 通信服务初始化阶段 | 核对 HCCP 进程、证书、端口与设备网络配置 |
| `EI0006`（`Getting socket times out` / `[Wait][LinkEstablish]`） | 建链握手等待阶段（区别于执行期 Notify 超时 `EI0002`） | 先合并全组日志排除对端早退首错 Rank，再排查网卡、路由与端口；执行期 `EI0002` 转[推理排障](inference-troubleshooting.md) |
| `RaSocketConnect` `bind`/`connect` 失败或 `p2p timeout` | 本机绑定、路由不可达或对端建链超时 | 核对 `HCCL_IF_IP`（root info 建域时优先于 `HCCL_SOCKET_IFNAME`）、`GLOO_SOCKET_IFNAME` 与 `hccn_tool` 端口状态 |

## 跨代际适配与运行期边界核对

| 场景 / 常见坑点 | `v0.30.0` 主基线边界与行为 | 工程处置与核验要点 |
| --- | --- | --- |
| **主机可 SSH / API 可达，但 HCCL 建链超时（`EI0006` / `RaSocketConnect`）** | 宿主机管理 IP 与 NPU 设备数据面网络完全分离；对端 Rank 早退也会引发次生建链超时 | 先合并全组日志排除早退首错 Rank，再用 `hccn_tool` 逐卡核对 `UP / Success` 与跨机双向探测，核对 `HCCL_IF_IP` / `HCCL_SOCKET_IFNAME` |
| **容器装好 CANN 仍报错或社区 Triton 覆盖 Ascend 实现** | 容器未挂载 `driver/lib64/libascend_hal.so`、漏 `source` NNAL 脚本，或 `pip` 重装覆盖 Triton 共享目录 | 按「驱动挂载 → `set_env.sh` → `pip check` → Quick Start 推理」四步验收；`CPU-only build verification` 仅验打包不验推理 |
| **在 950DT 或 A3 超节点上混用 A2 的 RoCE `hccn_tool` 子命令** | A2（`0..7`）走 RoCE `hccn_tool -ping -g address`；A3 超节点（`0..15` 逻辑设备 / `npu-smi` 物理卡 `0..7 × -c 0/1`）跨机 HCCS 走 `-hccs_ping -g sdid` 且未接线 RoCE 口可为 `DOWN`；950DT 演进为 UB 网络，`v0.34.0+` 指南明示需改用 `urma_admin` / `urma_ping` | 按目标硬件代际查配套安装指南，勿把 A2 的 RoCE 预检脚本直接套到 A3 超节点 HCCS 或 950DT |
| **混淆整机交换机 AI QoS 与引擎内 KV `qos_priority`** | `python -m tools.ai_qos` 仅限 A3 SuperPoD（三键 `AIV/SDMA/PCIEDMA`，`AIV` 当前不生效）；KV `qos_priority` 在 `v0.30.0` 严限整数 `0–4`（PD 默认 `1`） | 交换机拥塞隔离调 `tools.ai_qos`（记着手工执行 `remap/undo`）；PD/KV 池走 `kv_connector_extra_config.qos_priority`（传布尔值或非法 JSON 直接抛 `ValueError`） |
| **盲目照抄 `HCCL_OP_EXPANSION_MODE` 或在 `main` 容错模式下手调超时无效** | `v0.30.0`～`v0.34.0` 由环境透传 `HCCL_EXEC_TIMEOUT` / `HCCL_EVENT_TIMEOUT`；`CCU_SCHED` 仅在 `device_op` 中切换 `npu_mm_reduce_scatter_base` 的 `comm_mode`；`main` 容错开启后强制由 `npu_op_timeout_seconds` 覆写后两项超时 | 切换 `AIV` / `AI_CPU` / `CCU_SCHED` 前按模型基线做 A/B 验证；`main` 容错部署统一改 `additional_config.npu_op_timeout_seconds`（勿依赖外部导出被覆盖） |
| **HIXL `LocalCommRes` 跨 CANN 9.1 / 9.2 混用** | CANN 9.1 依赖静态路由脚本生成单编号端点；CANN 9.2 支持自动生成或 `hixl_tool local_comm_res`（双编号输出） | 核对 `libcann_hixl.so` 与工具同版本配套，勿仅靠改文件名敷衍接入 Mooncake |

## 对照源码

### 源码位置

- **CANN / HCCL / HIXL 官方文档**：CANN 9.1 计算栈职责、ACL 接口与 HCCL All-Reduce 归约定义见华为官方文档[S1][S2]；建组、传输初始化与建链高频错误码（`EI0004` / `EI0014` / `EI0009` / `EJ0001` / `EI0006`）见 CANN 8.0 / 9.0 官方错误码与排障文档[S3][S4][S5]；HIXL `LocalCommRes` CANN 9.1 / 9.2 生成机制与 `hixl_tool` 接口说明见 HIXL 仓库文档[S6][S7][S8]。
- **`v0.30.0` 建组与常规通信路径**：`RowParallelLinear` 行并行归约入口见 `vllm@ced6857a` `linear.py`[C9]，基础设备通信器 `all_reduce / all_gather` 与上游模型并行建组见 `base_device_communicator.py` 与 `parallel_state.py`[C10][C11]；昇腾 Worker 在 `_init_worker_distributed_environment` 选定 `hccl` 后端、调用 `init_ascend_model_parallel` 扩展 `edp / kvpp / mc2` 域并挂载 `NPUCommunicator`、MoE 变长 `async_all_to_all` 与 `HCCL_OP_EXPANSION_MODE=CCU_SCHED` 切 `comm_mode="ccu"` 的实现见 `worker.py`、`parallel_state.py`、`npu_communicator.py`、`moe_utils.py` 与 `device_op.py`[C12][C13][C14][C15][C16]。
- **安装、AI QoS 与 KV `qos_priority` 路径**：CANN 9.2.0 发布栈与 A2/A3 设备网络预检命令见官方安装指南[S21]；A3 整机交换机 `tools/ai_qos.py` 与特性说明见[C17][S18]；引擎内 `inject_qos` 写入 `ASCEND_GLOBAL_RESOURCE_CONFIG` 与 Memcache 后端写入 `MF_DEVICE_UB_QOS` 的校验逻辑见 `utils.py` 与 `memcache_backend.py`[C19][C20]。
- **跨四版本演进（`v0.30.0` → `v0.32.0rc` → `v0.34.0` → `main`）**：CANN 栈升级至 `9.2.1`、`_ETP` 通信域重建、`inject_qos` 放宽至 `0–7` 且未填跳过注入、第二代模型运行器（MRV2）`pp_broadcast`、950DT 切换 UB `urma_admin` / `urma_ping` 预检以及 `main` 新增 `npu_op_timeout_seconds` 容错超时覆写的完整源码差异详见上方版本切片。
- **真机实测与待核边界**：`Ascend 910B3`（`CANN 9.1.0`）单机 `TP=4` HCCS `16 MiB` 微基准数据（`MatMulV3 70.48 ~ 70.66 µs`、`hcom_allReduce_ 522.66 ~ 525.10 µs`、窗口内 4 次 `MatMulV3` 累计 `Computing 283.18 µs` 对 2 次未重叠归约合计 `1,047.76 µs` 零重叠、单链边样本 `17.63 ~ 17.93 GB/s`、累计 transit 折算单链均速 `17.71 ~ 17.74 GB/s`［墙钟折算约 `47.93 GB/s`］）见真机实测摘录[M22]。待核：跨机 RoCE 实测带宽、`HCCL_OP_EXPANSION_MODE`（`AIV` vs `AI_CPU`）A/B 加速比、多机网络预检、HIXL 端点生成与 A3 交换机 AI QoS 收益尚未在本项目真机环境实测，具体 EID、网卡地址与拓扑须以现场设备为准[I]。
