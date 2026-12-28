---
id: ascend-runtime-and-tuning
title: 昇腾算子下发流水与运行时调优：TASK_QUEUE_ENABLE、跨流显存复用与容器设备栈
type: concept
origin: direct
legacyAnchors:
  为什么推理时延常卡在-host-cpu-下发空泡而非-ai-core-计算: 为什么推理时延常卡在-cpu-喂活而不是芯片算得慢
  task_queue_enable0--1--2-二级异步下发流水线与两大边界: 算子下发队列与编译缓存让-cpu-喂活追上芯片节奏
  pytorch_npu_alloc_conf跨流显存提前复用-vs-禁切大块: 显存分配器把碎块拼成虚拟段并让通信流提前归还
  昇腾容器设备栈四件套与-npu-smi-info-实战判读: 容器怎么连上物理卡以及-npu-smi-info-该盯哪四个数
  hccl-关键运行期调优aiv-直驱-roce链路-qos-与双超时机制: 多卡通信怎么选展开位置配网络优先级与防超时误杀
  常见误解: 运行时调优硬边界与报错核对
  生产边界与防坑速查表: 运行时调优硬边界与报错核对
summary: >-
  按五层系统栈拆解昇腾 Python 层之下的运行时调优：宿主机内核、容器设备栈与 npu-smi 判读、算子下发队列与 910B3 冷启动实测、NPU 显存分配器时序，以及 HCCL 展开与三层超时边界。
aliases:
  - TASK_QUEUE_ENABLE
  - 'TASK_QUEUE_ENABLE=2'
  - 二级流水
  - 二级下发流水
  - 二级异步下发流水线
  - 算子下发流水
  - Host-bound
  - 下发空泡
  - CPU_AFFINITY_CONF
  - 'expandable_segments:True'
  - max_split_size_mb
  - garbage_collection_threshold
  - 跨流显存复用
  - ACL_OP_INIT_MODE
  - npu-smi
  - npu-smi info
  - davinci_manager
  - /dev/davinci_manager
  - devmm_svm
  - hisi_hdc
  - /dev/davinci
  - libascend_hal.so
  - ascend_hal.so
  - drvGetDevInfo
  - '507008'
  - ACL_ERROR_RT_SOC_VERSION
  - '107002'
  - ACL_ERROR_RT_CONTEXT_NULL
  - aclrtGetPhyDevIdByUserDevId
  - DP adjusted local rank
  - 容器挂卡失败
  - 'HCCL_OP_EXPANSION_MODE=AIV'
  - HCCL_INTRA_ROCE_ENABLE
  - HCCL_RDMA_TC
  - HCCL_RDMA_SL
chapters:
  - '08'
order: 125
sources:
  - 'vllm-ascend@c09d3e20:Dockerfile#L53-L68'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L515-L543'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1259-L1267'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L2017-L2053'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/device_op.py#L1315-L1321'
  - 'vllm-ascend@4fdaeb39:csrc/mc2/dispatch_ffn_combine/op_host/dispatch_ffn_combine_tiling.cpp#L28-L66'
  - 'vllm-ascend@c09d3e20:vllm_ascend/envs.py#L31-L103'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L420-L488'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L615-L760'
  - 'vllm@ced6857a:vllm/config/cache.py#L100-L108'
  - 'vllm@ced6857a:vllm/envs.py#L240-L245'
  - 'https://github.com/Ascend/pytorch/blob/8751b36d5d6959e499e6bf6530c1928060ced030/torch_npu/csrc/core/npu/NPUCachingAllocator.cpp'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/performance_and_debug/optimization_and_tuning.md#L64-L224'
  - 'vllm-ascend@c09d3e20:docs/source/tutorials/models/GLM5.2.md#L869-L880'
  - 'vllm-ascend@c09d3e20:docs/source/tutorials/models/Dots3-Note.md#L130-L205'
  - 'vllm-ascend@c09d3e20:docs/source/tutorials/models/Kimi-K3.md#L800-L812'
  - 'vllm-ascend@c09d3e20:docs/source/tutorials/models/DeepSeek-V4-Flash.md#L975-L988'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/installation.md#L49-L71'
  - 'https://www.hiascend.com/doc_center/source/zh/canncommercial/900/API/hcclug/hcclenvref_07_0009.html'
  - 'https://www.hiascend.com/document/detail/zh/CANNCommunityEdition/900beta2/commlib/hcclug/hcclenvref_07_0003.html'
  - 'https://www.hiascend.com/document/detail/en/CANNCommunityEdition/850/commlib/hcclug/hcclug_000073.html'
  - 'https://www.hiascend.com/doc_center/source/zh/CANNCommunityEdition/910beta1/API/hcclug/hcclcpp_07_0047.html'
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/910/API/runtimeapi/aclcppdevg_03_1345.html'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: op-to-ai-core
    kind: builds-on
    note: 先理解单个算子如何经主机分块落到计算核，再看连续几百个算子如何流水下发
  - to: acl-graph
    kind: alternative-to
    note: 静态图录播把整串算子录成单次重放，异步下发队列在单算子路径重叠主机准备；开启图捕获时须保持队列档位为 1 或 0
  - to: cpu-binding
    kind: builds-on
    note: vLLM-Ascend 的绑核开关与底层 TorchNPU 的亲和变量共同压制主机跨核调度抖动
  - to: cann-hccl
    kind: builds-on
    note: 承接 CANN 与 HCCL 通信体系，深入展开位置、网卡流量等级与建链/执行双超时调优
  - to: device-memory
    kind: builds-on
    note: 承接 NPU 显存缓存分配器基础，展开虚拟地址段跨流提前复用与睡眠模式互斥边界
  - to: core-cli-params
    kind: builds-on
    note: CLI 参数与显存/批预算决策见那一页，本页聚焦 Python 层之下的五层系统与运行时调优
  - to: ascend-env-and-serve
    kind: builds-on
    note: 环境安装与 vllm_ascend/envs.py 变量表在那一页讲，本页深入底层 CANN/TorchNPU/HCCL 与内核调优
contradicts: []
updated: '2026-12-12'
---

服务已经跑通，命令行参数也按规范配齐了，但压测时依然可能撞上三类怪现象：监控里 `AICore(%)` 不满却拖慢延迟、变长请求或多流重叠莫名触发显存溢出、多卡集群在冷启动或高负载下偶发卡死超时。

这些问题都发生在 `vllm-ascend` Python 业务层之下——命令行显存与批预算调参归[核心参数调优](core-cli-params.md)，基础环境准备与插件变量表归[环境与起服务](ascend-env-and-serve.md)，而本页聚焦**五层底层系统与运行时栈**的真实机制、`Ascend 910B3` 真机证据与排雷边界。上线前想一键核查脚本有没有撞上这些底层互斥规则，直接打开[推理工作台](#/tools)并对照[昇腾附加配置体系](ascend-config-system.md)。

## 五层昇腾运行时栈：从宿主机内核到多卡 HCCL 全景地图

调优底层运行时，不能只盯着一两个环境变量乱试。把从宿主机操作系统到多卡通信的完整控制面按自下而上排开，五层各自管什么、出问题先查哪一层一目了然：

| 运行时层级 | 谁在执行与消费配置 | 核心调优入口 | 解决什么问题 / 深入专页 |
|---|---|---|---|
| **① 宿主机 OS 内核与主机分配器** | 宿主机 Linux 内核（须宿主机 root 设置，跨容器共享）+ 服务进程用户态动态链接器（容器内导出 `LD_PRELOAD`，不跨容器透传） | 宿主机：`scaling_governor=performance`、`vm.swappiness=0`、`kernel.numa_balancing=0`、`kernel.sched_migration_cost_ns`；容器进程：`LD_PRELOAD=libtcmalloc.so` | 压制 ARM 多路服务器降频、Swap 抖动、跨 NUMA 页迁移与主机多线程分配锁竞争；主机大页详参[主机内存与大页](host-memory-and-hugepages.md) |
| **② 容器设备栈与驱动 HAL** | Docker/K8s 设备透传 + 宿主机驱动库 `libascend_hal.so` | `/dev/davinci*`、`/dev/davinci_manager`、`/dev/devmm_svm`、`/dev/hisi_hdc`、`npu-smi info` | 打通容器与物理卡、核对可见显存差额与僵尸进程、区分 Runtime 返回码 |
| **③ Host→Device 算子下发与缓存** | `torch_npu` 下发线程、CANN Runtime 与 `NPUWorker` | `TASK_QUEUE_ENABLE`、`CPU_AFFINITY_CONF`、`ACL_OP_INIT_MODE`、`VLLM_LOGGING_LEVEL=INFO`、`.pyc` 预编译 | 消除小批 Decode 的 CPU 喂活气泡、压低冷启动懒加载耗时、杜绝 `DEBUG` 热路径开销；绑核详参[CPU 绑核](cpu-binding.md) |
| **④ 设备 HBM 缓存分配器** | `torch_npu` `NPUCachingAllocator`（设备侧） | `PYTORCH_NPU_ALLOC_CONF`（`expandable_segments:True` vs `max_split_size_mb`） | 解决变长 Prefill 碎块与双流提前归还，避开睡眠模式与 RL 剥离顺序坑；基础见[设备显存](device-memory.md) |
| **⑤ 多卡 HCCL 通信与三层超时** | `libhccl.so`、芯片向量核/通信核与多进程 RPC | `HCCL_OP_EXPANSION_MODE`、`HCCL_BUFFSIZE`、`HCCL_INTRA_ROCE_ENABLE`、`HCCL_RDMA_TC/SL`、三层超时变量 | 选对通信展开核、对齐交换机无损队列、分清 RPC/建链/执行三套闹钟；详参[CANN 与 HCCL](cann-hccl.md)与[HCCL 缓冲](hccl-buffer.md) |

下面这张五层运行时全景蓝图把各层的进程边界、无状态控制逻辑与常驻显存/缓冲状态（`STATE`），以及每个关键环境变量和三套超时闹钟的真实落点画在同一视野里：

```wiki-diagram
file: ascend-runtime-five-layer-arch
```

## 为什么推理时延常卡在 CPU 喂活，而不是芯片算得慢

承接[CPU 绑核](cpu-binding.md)中介绍的主机喂活瓶颈，沿[从算子到 AI Core](op-to-ai-core.md)走完一次调用就能看清**算子下发流水（Operator Dispatch Pipeline）**的真实卡点：AI Core 看不懂 Python，每跑一个算子，主机 CPU 都必须先跑完四步——解释 Python 调用 → 核对张量形状并计算分块方案（`tiling`，把大矩阵切成能塞进片上缓存的小砖块）→ 组装昇腾运行时接口（**AscendCL / ACL**）任务描述 → 推进设备的硬件执行流（**Stream**，芯片上按顺序排队干活的流水通道）。多模态模型并发处理小尺寸图片跑视觉编码器时，也会撞上同样的逐算子发射开销（见[多模态特征缓存与视觉图](multimodal-encoder-cache.md)）。

为什么长提示词预填充（**Prefill**）时感觉不到这个问题，一到逐词生成（**Decode**）就暴露无遗？
- **Prefill 阶段**：一次塞进几千个 token 拼成巨型矩阵，大厨炒这一锅要几百微秒甚至几毫秒（例如 `Ascend 910B3` 真机微基准里，BF16 `MatMulV3` 在 `M=2048, K=N=4096` 下实测耗时 `256.61 µs`、矩阵利用率 `96.82%~97.01%`），主机十几微秒的备单时间完全被盖过去了。
- **小批量 Decode 阶段**：每步每条请求只算 `1` 个新词，矩阵瞬间缩水。像 `36` 层的 `Qwen3-8B` 或 `48` 层的 `Qwen3-30B-A3B` 一轮前向要连续发几百个小算子，单个小算子在 AI Core 上往往只需 **`5`–`15 µs`**；可主机 CPU 组装一单却要 **`20`–`30 µs`**。在常见的禁睿频 ARM 宿主机上（如 [910B3 真机基线](../sources/ascend-910b3-measured-baseline.md) 的 `TaishanV110` 8 路 `2.4 GHz` 固定主频），逐算子 Eager 发射的拖累尤为明显。

在“单条硬件执行流顺序下发且顺序执行、无其他并发流填缝”的理想基线下，整步推理耗时下界由“CPU 备单总耗时”与“芯片算完总耗时”两者里的较大值决定：

$$T_{\text{step}} \ge \max\!\left(\sum_{i=1}^{M} T_{\text{host},i},\; \sum_{i=1}^{M} T_{\text{device},i}\right)$$

拿一个教学示意算例就能看清有多亏：假设一步解码包含 $M = 300$ 个均匀小算子，芯片算一个只要 $8\text{ }\mu\text{s}$（纯计算合计 $2.4\text{ ms}$），CPU 备单却要 $20\text{ }\mu\text{s}$（总下发 $6.0\text{ ms}$）。稳态下芯片每算完一单，都得白白空等 $12\text{ }\mu\text{s}$ 的**下发气泡（Host-bound 断流）**，整步时间被直接拉长到 $6.0\text{ ms}$——超过一半时间芯片都在空等。

打破这个僵局只有两条路：第一优先用 [ACL Graph 静态图录播](acl-graph.md)，把整串算子提前录成一盘录像带，解码时 CPU 只喊一嗓子“重放”；第二是在无法录图或单算子（Eager）路径上，靠宿主机内核稳定主频与后台异步队列把 CPU 喂活追上芯片节奏。

## 算子下发队列与编译缓存：让 CPU 喂活追上芯片节奏

想让服务员不耽误大厨，最自然的做法是在传菜口放一条**传送带**：Python 主线程只管飞快登记“下一道菜叫什么、张量在哪”，登记完立刻转头准备再下一道；真正的菜单排版和递单交给后台线程异步送进芯片。`torch_npu` 正是用环境变量 **`TASK_QUEUE_ENABLE`** 来控制这条传送带的级数：

| 档位 | 主机侧实际发生了什么 | 适合什么时候用 | 必须盯紧的代价与硬红线 |
|---|---|---|---|
| **`0`** | **撤掉传送带**：Python 主线程亲自做完分块计算与底层接口下发（芯片执行本身仍是异步的） | 线上出算子崩溃时，配合 `ASCEND_LAUNCH_BLOCKING=1` 强迫每步等芯片算完，精准揪出报错 Python 行号；另注意 `main` 分支开启 `--enable-fault-tolerance` 时平台会强设 `0` | 彻底失去主机后台重叠，吞吐暴跌，**非容错模式严禁留在生产压测脚本里** |
| **`1`** | **一级异步队列（官方镜像默认）**：主线程把算子塞进队列就返回，后台线程专门负责调用 **ACLNN**（AscendCL Neural Network，昇腾新一代单算子接口）下发 | 绝大多数线上部署的稳态基线，**完全兼容 [ACL Graph](acl-graph.md) 静态图录播** | 若模型算子极碎且未录图，后台消费速度仍追不上芯片时偶尔残留少量空等气泡 |
| **`2`** | **二级异步下发流水线**：在一级队列之上加了两级线程负载均衡与线程唤醒优化，在受支持的二进制算子路径上压榨多核 CPU 喂活吞吐 | 纯单算子模式（`--enforce-eager`）、显存余量宽裕、且剖析确认严重卡在 CPU 下发的场景（净收益须按真实业务压测核验） | **① `torch_npu` 在 NPU 图捕获期间硬拒绝档位 `2`，会直接抛 `RuntimeError`（`v0.34.0` 调优指南已明文记录）；② 超前积压拉长在途激活显存寿命，显存紧张时反致频繁回收或显存溢出（OOM）** |

在全景蓝图之下，下面这张机制图把最容易踩坑的三条核心运行期链路拉近对照——三档算子下发队列的微观时序泳道、虚拟段跨流显存复用与多卡通信展开选路：

```wiki-diagram
file: ascend-task-queue-pipeline
```

很多人容易把 `TASK_QUEUE_ENABLE=2` 当成“免费性能开关”，结果踩出两类截然不同的坑：
- **显存为何会跟着涨？** 异步队列跑得太超前时，Python 代码早已执行完 `y = op(x)` 并顺手 `del x` 释放了变量名，但芯片上的 `op` 其实还在传送带后半段排队没轮到算。显存分配器绝不敢把 `x` 的地盘回收覆盖，只能一边死守旧激活、一边给后面超前入队的算子划新地盘。队列越深，同时“活着”的中间张量就越多，一旦撞上显存天花板触发同步回收等待，吞吐不仅没涨反而暴跌。
- **为什么和静态图录播打架？** 静态图捕获需要精准截获主线程提交到指定硬件流的每一条底层指令；开启二级负载均衡流水后，下发时机与线程调度被打散，因此在开启 NPU 图捕获（ACL Graph）时 `torch_npu` 会直接抛出 `RuntimeError` 叫停，必须保持 `1` 或 `0`。

除了稳态下发，线上还有两类高频 Host 侧暗损与冷启动停顿，在 [Ascend 910B3 真机基线](../sources/ascend-910b3-measured-baseline.md) 中都有明确实测证据：
- **算子编译与首次格式转换懒加载**：昇腾底层同时运行基于 **TBE（Tensor Boost Engine，昇腾算子开发与编译引擎）** 的二进制算子与面向动态形状的 **ACLNN** 两阶段算子库。910B3 真机测得：八进程并发导入预编译 `.pyc` 字节码可把导入耗时从 **`24.311s` 压到 `12.598s`**（省 `11.713s`）；首次调用 `npu_format_cast(NZ)` 懒加载耗 **`7.1618s`**，第二次仅 **`0.0007s`**。
- **热路径 `VLLM_LOGGING_LEVEL=DEBUG` 拖慢**：`DEBUG` 日志会在 `NPUWorker` 与 `acl_graph` 热路径每步查询 `memory_reserved` / `memory_allocated`（`TP=8` 打出 `3,312` 行）并遍历校验图输入指针，导致 910B3 `TP=8 c=1` 的 `TTFT` 从 **`139.07 ms` 恶化到 `193.98 ms`（`+39.48%`）**。压测与生产务必保持 `INFO`。

在官方模型食谱与系统调优指南里，通常还会配齐两组不在 `vllm_ascend/envs.py` 中、由底层 `torch_npu` / CANN / Linux 内核直接消费的 Host 侧调优项：
- **用户态运行时变量**：`ACL_OP_INIT_MODE=1`（开启昇腾算子初始化与编译加速模式，配合持久化缓存减少冷启动停顿）、`CPU_AFFINITY_CONF=1`（打开 `torch_npu` 底层粗粒度 CPU 亲和绑定，把下发线程钉在离目标 NPU 最近的 NUMA 节点，与 `vllm-ascend` 的 `enable_cpu_binding` 互补；见[CPU 绑核](cpu-binding.md)），以及主机侧内存分配器 `LD_PRELOAD` 加载 `libtcmalloc.so`（降低多线程锁竞争；注意官方系统调优指南在 `v0.30.0` 起就仅推荐 `TCMalloc` 而不再推荐 `jemalloc`，个别旧模型教程里残留的 `libjemalloc.so.2` 也在 `v0.32.0rc` 起清理完毕）。
- **宿主机 OS 内核 4 项稳态配置**（须在宿主机 root 权限下执行，不能在容器内设置）：

```bash
echo performance | tee /sys/devices/system/cpu/cpu*/cpufreq/scaling_governor
sysctl -w vm.swappiness=0
sysctl -w kernel.numa_balancing=0
sysctl -w kernel.sched_migration_cost_ns=50000
```

这四条分别锁定 CPU 最高主频防降频、抑制内存换页抖动、关闭内核自动跨 NUMA 迁移（避免与显式绑核打架），以及提高线程跨核迁移门槛（典型推荐 `50000–100000 ns`）以保住 CPU 缓存局部性。

## 显存分配器：把碎块拼成虚拟段，并让通信流提前归还

解决完 CPU 喂活问题，多卡推理里还藏着第二道常见坎：**明明算下来显存还剩不少，一到并发变长提示词或通算重叠，就突然显存吃紧甚至溢出。** 这归设备侧缓存分配器 `NPUCachingAllocator`（在 `torch_npu` 内）管辖，专门管理片上高带宽显存（**HBM**），和上面宿主机侧的 `TCMalloc` 各管各的（宿主机大页与 IPC 见[主机内存与大页](host-memory-and-hugepages.md)）。

把 NPU 显存想象成一排连号仓库，同时有两支施工队借场地：**计算流（Compute Stream）**做矩阵运算，**通信流（Communication Stream）**做跨卡搬运。传统分配器为了安全，哪怕通信流早就读完某块临时缓冲，也得死等整条通信依赖链全部收尾才归还给计算流；加上长短请求反复借还把物理块切碎，新来一个大张量只能再找驱动要新显存。

`torch_npu` 通过环境变量 **`PYTORCH_NPU_ALLOC_CONF`** 提供了两条互相排斥的治碎思路：

1. **虚拟地址段与跨流提前复用（`expandable_segments:True`，非睡眠模式默认）**：借底层虚拟内存映射把零散物理块拼成可动态伸缩的连续虚拟段，并支持**多流显存提前复用**——通信流读完对应缓冲立刻还给计算流，大幅缓解变长 Prefill 碎片和双流并发显存虚高。未开[睡眠模式（Sleep Mode）](sleep-mode.md)时，`vllm-ascend` 在配置收尾自动检测该变量：只要没写 `expandable_segments` 也没写互斥项，框架就自动注入或追加 `expandable_segments:True`。
2. **大块防切保护（`max_split_size_mb:<N>`，如官方示例 `max_split_size_mb:250`）**：传统静态块池下的保底办法，硬性禁止把大于 `250 MiB` 的整块空闲显存拆碎给小张量，适合无法使用虚拟段的场景。

动这个开关时，有三条代码级硬边界绝不能踩：
- **互斥项不能混写**：`expandable_segments:True` 与 `max_split_size_mb`、`garbage_collection_threshold` 底层完全互斥，不可同写进 `PYTORCH_NPU_ALLOC_CONF`。只要显式写了 `expandable_segments:False` 或任一互斥项，框架都会原样尊重，不再追加 `True`。
- **单开睡眠模式不会帮你清残留**：[睡眠模式](sleep-mode.md)的 `CaMemAllocator` 需要接管底层虚实映射句柄，与可扩展虚拟段天生冲突。**单开 `--enable-sleep-mode` 时框架只会跳过自动注入**——如果你在 shell 里手工残留了 `expandable_segments:True`，它会直接撞上睡眠分配器断言失败。
- **RL 剥离与非睡眠重注的执行顺序**：在 `NPUPlatform.check_and_update_config` 中，第 5 步 `init_ascend_config` 若检测到 `rl_config.enabled=true` 会先调 `_disable_expandable_segments()` 主动剥离已有项；但紧接着第 10 步 `_set_pytorch_npu_alloc_env` 仍会检查 `not enable_sleep_mode`——如果只开了 `rl_config` 却没开 `--enable-sleep-mode`（且未设互斥项），第 10 步又会把 `expandable_segments:True` 补回来。

## 容器怎么连上物理卡，以及 `npu-smi info` 该盯哪四个数

模型服务跑在 Docker 或 Kubernetes 容器里，用户态 CANN 动态库（`libascendcl.so`）本身不能直接驱动硬件，必须通过设备透传与驱动库只读挂载把宿主机内核驱动的四类通道递进容器（可打开[Atlas 800T A2 的 3D 拆解图](#/hardware?level=2)；完整起服模板见[环境与起服务清单](ascend-env-and-serve.md)）：

| 容器透传项 | 角色分类 | 真实作用与漏挂后的常见症状 |
|---|---|---|
| **`/dev/davinci0..N`** | 逻辑计算设备节点 | 对应容器可见的每颗逻辑 NPU。Atlas A2 整机 8 张单芯卡按直连（`DIRECT`）对应 `davinci0`–`davinci7`；**Atlas A3 双裸片**单张物理卡对应一对节点，整机 8 张物理卡展开为 `davinci0`–`davinci15`，须成对挂载 |
| **`/dev/davinci_manager`** | 全局设备管理节点 | 枚举卡号、查询芯片拓扑与下发驱动控制指令；漏挂则容器内查不到任何 NPU |
| **`/dev/devmm_svm`** | 共享虚拟内存管理（SVM） | 支撑主机与设备共享虚拟地址映射、锁页内存及 `expandable_segments` 虚拟段管理（注：`950DT` 架构不同，容器快速入门省去该节点并加挂 `hccn_tool`） |
| **`/dev/hisi_hdc`** | 主机–设备通信通道（HDC） | 宿主机与 NPU 控制核之间的高速控制、日志与健康状态传输管道 |
| **宿主机驱动库与工具（`-v`）** | `driver/lib64`、`dcmi`、`npu-smi`、`version.info`、`ascend_install.info` | 把与宿主机内核严格配对的硬件抽象层（HAL）库 `libascend_hal.so` 及管理工具挂进容器，防止用户态 CANN 与内核驱动版本错位 |

进容器拉起服务前后，第一顺手的体检命令是 **`npu-smi info`**（具体列名会随芯片型号与驱动版本略有差异）。现场盯盘优先看清四个数：

1. **`Health` 与温度/功耗**：正常须为 `OK`。若出现 `Warning` 或 `Alarm`，先跑 `npu-smi info -t health -i <id>` 排除光模块故障或过热降频，别在软件参数里白费功夫。
2. **`AICore(%)`**：芯片计算核瞬时忙碌度。如果压测吞吐上不去，同时百分比长期偏低且呈锯齿抖动，十有八九卡在 **CPU 喂活断流（Host-bound 气泡）** 或多卡通信卡等。
3. **`HBM-Usage(MB)`（或 `Memory-Usage`）**：驱动层真实划出去的板级设备显存。注意它和 vLLM 算预算用的基数不同——910B3 真机上 `npu-smi 25.5.0` 报板级总量 **`65,536 MB`**（按二进制 MiB 计，即 $65{,}536 \div 1024 = 64.00\text{ GiB}$；空载已被底层占走 `3,426~3,453 MB`），而 `acl.rt.get_mem_info` 返回给进程的可用总量是 **`60.96 GiB`**（两者相差 `3.04 GiB` 底层预留差额）。vLLM V1 冷启动试跑后，会按 `--gpu-memory-utilization`（`v0.30.0` 默认 `0.92`，实战常设 `0.85~0.90`）总预算先扣掉 `non_kv_cache_memory`（含权重、激活峰值与非 PyTorch 占用），再把余额提前划成固定 KV cache 分页池[^kv-multi-group]；因此空闲时稳稳占在 `90%` 上下属正常池化预留而非显存泄漏，真实剩余请求容量要看引擎启动日志的 KV token 槽位数与实时块使用率指标。
4. **底部 `Process` 进程表**：专门查有没有上一次强杀（`kill -9`）留下的僵尸 Worker 进程还死占显存，导致新服务启动就报显存不足。

[^kv-multi-group]: **多组 KV 布局缩减分支**：遇到多组 KV 布局且未命中 `DeepSeek V4` 或共享底层存储豁免时，还会先经 `_scale_kv_cache_memory_for_multi_group` 按最大组页字节占总页字节的比例缩减预算后再划池。

## 多卡通信怎么选展开位置、配网络优先级与防超时误杀

服务在单卡跑稳后，扩成多卡**张量并行（TP）**或**专家并行（EP）**时，每算完一层都要做跨卡集合通信（910B3 四卡 `TP=4` 微基准里，单层行并行 `MatMulV3` 降到 `70.57 µs`，紧随的机内 HCCS `hcom_allReduce_` 算子墙钟耗时 `Elapse Time` 实测达 **`522.66~525.10 µs`**；该次 `16 MiB` 输出张量在三路并行 HCCS 链路 `0-1 / 0-2 / 0-3` 上累计通信 `25.17 MB`［每路 `8.39 MB`］，剖析器按三路累加传输时长 `~1.42 ms` 折算的单链路带宽为 `17.63~17.93 GB/s`，而按墙钟 `523~525 µs` 折算的三路聚合吞吐约 `48 GB/s`）。[HCCL（昇腾集合通信库）](cann-hccl.md)在运行期要敲定三件最关键的事——**谁来展开通信任务、走哪条链路配多大缓冲、以及哪套闹钟先报警**，对应三组核心环境变量：

1. **谁把集合通信算子拆成底层任务（`HCCL_OP_EXPANSION_MODE`）**：
   多卡发一次集合通信，底层要按环路或树形拆出几十步收发指令。默认由谁展开**随芯片代际与 CANN 版本变化**——CANN 9.0 文档明确规定 Atlas A2 默认在 **`HOST`（宿主机侧）**展开，部分型号与版本由片上控制核 **`AI_CPU`** 负责，切勿默认“不设就走 AI CPU”。
   - 设为 **`"AIV"`** 时，把通信展开搬到片上 **AI Vector Core（向量核）** 直驱，省去主机与控制核中转延迟，特别契合小包高频 Decode 通信；但它对多机跨节点拓扑、静态图录播和具体集合通信算子均有版本与范围限制，**严禁跨机型或跨阶段盲抄**。
   - 对照官方模型食谱可见代际差异：`Kimi-K3` 在 Atlas A3 上分离式部署时，Prefill 侧留空走默认展开，仅 Decode 侧配 `HCCL_OP_EXPANSION_MODE=AIV`（两侧 `HCCL_BUFFSIZE=1024`）；到了 `950DT`，混部留空，分离式 Prefill / Decode 两侧统一改配 **`CCU_SCHED`**（触发 `device_op.py` 中矩阵乘与归约散播融合算子 `npu_mm_reduce_scatter_base` 切为 `comm_mode="ccu"`，交由专用通信核调度）配 `HCCL_BUFFSIZE=800`。
2. **中转仓大小、机内选路与网卡优先级（QoS）**：
   - **`HCCL_BUFFSIZE`**：设定任意两颗 NPU 之间共享通信中转缓冲区大小（单位 MiB）。MoE 矩阵计算与通信融合算子（**MC2**）在 C++ `tiling` 阶段也会直接读取该值，MoE 场景常按食谱设 `256`、`800` 或 `1024`（完整双向显存占用算法见 [HCCL 缓冲](hccl-buffer.md)）。
   - **`HCCL_INTRA_ROCE_ENABLE`**：在特定双 `8P` 网状（Mesh）互联机器上，把默认系统直接内存访问（**SDMA**）链路切换为以太网远程直接内存访问（**RoCE / RDMA**）链路。
   - **`HCCL_RDMA_TC` 与 `HCCL_RDMA_SL`**：分别指定 RDMA 网卡数据包的**流量类别（Traffic Class，如 CANN 文档示例 `132`）**与**服务等级（Service Level，如示例 `4`）**，必须与机房交换机无损以太网的 **PFC（基于优先级的流控）** / **ECN（显式拥塞通知）** 队列严格对齐，配错任意一项都会在跨机大包时引发丢包重传与尾延迟暴涨。
3. **三套各自独立计时的超时闹钟防误杀**：
   排查集群卡死或超时报错时，必须先分清**三层独立超时**（完整调用链见[请求调用链「超时参数、崩溃冒泡与线上排障边界」](request-call-chain.md#超时参数崩溃冒泡与线上排障边界)）：
   - **主机多进程 RPC 超时（`VLLM_EXECUTE_MODEL_TIMEOUT_SECONDS`）**：上游 `vllm` 默认 `300` 秒；昇腾平台在初始化校验中发现其 `< 1836` 秒时，会自动把 Python 模块属性抬升至 **`3000` 秒**，防止主机 RPC 抢在 HCCL 默认执行超时之前误杀 Worker。
   - **HCCL 启动建链超时（`HCCL_CONNECT_TIMEOUT`，秒）**：管启动阶段各节点用 Socket 握手建通信组的最长等待，CANN 常见默认 `120` 秒；超大模型多机冷启动读盘快慢不均时，`DeepSeek-V4-Flash` 等食谱会放宽到 `1200` 秒，避免把慢热节点当失联误杀。
   - **HCCL 运行期执行超时（`HCCL_EXEC_TIMEOUT`，秒）**：管运行期硬件执行流死等对端通信同步的最长秒数，默认值随 CANN 版本、卡型与展开模式变化（例如 A3 在特定版本下 AICPU 默认 `1836` 秒、AIV 默认 `1091` 秒）；`DeepSeek-V4-Flash` 快速失败配方会将其收紧到 `204` 秒，让真正掉线的卡尽早暴露。另外在 `main` 分支开启 `--enable-fault-tolerance` 容错模式时，平台会统一读取 [`npu_op_timeout_seconds`](../params/npu-op-timeout-seconds-b0b26172f243.md)（默认 `60` 秒），主动覆盖 `HCCL_EXEC_TIMEOUT=T` 与 `HCCL_EVENT_TIMEOUT=T+1`（并强设 `TASK_QUEUE_ENABLE=0`）。

## 运行时调优硬边界与报错核对

把启动脚本推上生产前，先用[推理工作台](#/tools)扫一遍跨版本冲突，并对照[昇腾附加配置体系](ascend-config-system.md)与下表按危害从高到低排雷：

| 危害等级 | 触发条件与硬边界 | 典型报错或退化现象 | 推荐排查与处置动作 |
|---|---|---|---|
| **静默拖慢（热路径）** | 压测或线上残留 `VLLM_LOGGING_LEVEL=DEBUG`，或宿主机未关自动 NUMA 迁移 / 未锁 `performance` 调频 | `910B3` `TP=8 c=1` `TTFT` 实测恶化 `+39.48%`（`139.07 → 193.98 ms`），或高并发尾延迟锯齿抖动 | 压测与生产严格保持 `INFO`；宿主机应用 4 项内核稳态调优并检查 CPU 绑核策略 |
| **静默覆写（配置顺序）** | 只开 `rl_config.enabled=true` 未开 `--enable-sleep-mode`；或在 `main` 开启 `--enable-fault-tolerance` 同时手写 `TASK_QUEUE_ENABLE=1` / `HCCL_EXEC_TIMEOUT` | 前者第 5 步剥离后会在第 10 步被重注回 `expandable_segments:True`；后者平台强设 `TASK_QUEUE_ENABLE=0` 并按 `npu_op_timeout_seconds` 覆盖 HCCL 双超时 | RL 需物理卸载显存时显式配 `--enable-sleep-mode`；容错模式统一用 `npu_op_timeout_seconds` 管理超时 |
| **运行期炸雷（显存与超时）** | 显存紧平衡时开 `TASK_QUEUE_ENABLE=2`，或超大模型多机冷启动读盘慢于 `HCCL_CONNECT_TIMEOUT`（常见默认 `120s`） | 前者拉长在途激活寿命触发频繁回收或 `NPU out of memory`；后者启动通信组握手超时退出 | 回退 `TASK_QUEUE_ENABLE=1`；多机冷启动按食谱放宽 `HCCL_CONNECT_TIMEOUT`（如 `1200` 秒）并查慢盘节点 |
| **启动期硬拦截（图捕获与分配器）** | 开启 ACL Graph 图捕获遇 `TASK_QUEUE_ENABLE=2`；`PYTORCH_NPU_ALLOC_CONF` 混写互斥项；或单开 `--enable-sleep-mode` 时 shell 残留 `expandable_segments:True` | 图捕获抛 `RuntimeError: Do not support TASK_QUEUE_ENABLE = 2 during NPU graph capture, please export TASK_QUEUE_ENABLE=1/0.`；睡眠模式在分配器处断言失败 | 图模式保持 `TASK_QUEUE_ENABLE=1`（排障同步切 `0`）；单开睡眠前清空手工导出的 `expandable_segments:True` |
| **启动期硬拦截（容器设备与 HAL）** | 漏挂 `/dev/davinci_manager`、`/dev/davinci0..N`（A3 需成对挂 `0..15`）或宿主机 `driver/lib64`（`libascend_hal.so`） | `No such file or directory` / `Permission denied`、`libascend_hal.so: cannot open shared object file` 或 `undefined symbol` | 补齐四件套设备透传与驱动只读挂载，确保宿主机驱动与容器 CANN 版本匹配 |
| **诊断误判防坑（Runtime 返回码）** | `drvGetDevInfo`、`aclrtSetDevice`、`rtSetDevice` 或 `aclrtGetPhyDevIdByUserDevId` 调用失败 | 返回 `507008`（`ACL_ERROR_RT_SOC_VERSION`，取芯片型号失败）或 `107002`（`ACL_ERROR_RT_CONTEXT_NULL`，当前上下文为空） | **切勿单凭这两个返回码直接断定容器漏挂卡**：遇 `107002` 先查 API 阶段与 `aclrtSetCurrentContext` / `aclrtSetDevice` 绑定，遇 `507008` 先核驱动版本与初始化状态，再查设备节点与 HAL |
| **启动期硬拦截（Worker 设备越界）** | 详见[NPUWorker 启动](npu-worker-lifecycle.md)：① 预分配物理卡列表越界；② 逻辑序号超可见卡数；③ 非 Ray / 非 `external_launcher` 且 `nnodes_within_dp == 1` 的多 DP 下 `local_world_size` 超可见卡数 | 分别报 `local_rank ... is out of bounds for assigned_physical_gpu_ids` / `local_world_size (...) exceeds assigned_physical_gpu_ids count`、`DP adjusted local rank ... is out of bounds for ... devices.` 与 `local_world_size (...) must be less than or equal to the number of visible devices` | 核对容器 `ASCEND_RT_VISIBLE_DEVICES` 实挂卡数、预分配物理卡列表与本机单 DP 组 `local_world_size` 是否匹配 |

## 对照源码

### 怎么开与机制入口

本页以 `v0.30.0`（`vllm@ced6857a` + `vllm-ascend@c09d3e20`）为默认主基线，四版本演进差异由上方版本切片自动合并呈现：

- **下发队列、主机亲和与内核调优**：官方 `Dockerfile` 默认写入 `TASK_QUEUE_ENABLE=1` 与 `OMP_NUM_THREADS=1`[C1]；底层变量（`TASK_QUEUE_ENABLE`、`CPU_AFFINITY_CONF`、`ACL_OP_INIT_MODE`）不登记在 `vllm_ascend/envs.py` 插件表中，由 `torch_npu` 与 CANN 直读[C7]。`TCMalloc`、`PYTORCH_NPU_ALLOC_CONF` 互斥提示、`TASK_QUEUE_ENABLE=2` 显存提示与宿主机 4 项内核调优见官方调优指南[S13]；`CPU_AFFINITY_CONF=1`、`ACL_OP_INIT_MODE=1`、A3 `davinci0..15` 容器透传与标准安装挂载口径见官方模型食谱与安装指南[S14][S18]。
- **显存分配器注入与剥离顺序**：`NPUPlatform.check_and_update_config` 第 5 步 `init_ascend_config`（RL 路径调 `_disable_expandable_segments()`）早于第 10 步 `_set_pytorch_npu_alloc_env()`（非睡眠模式自动注入/追加 `expandable_segments:True` 且避开 `max_split_size_mb` 与 `garbage_collection_threshold`）[C2][C4]；底层设备缓存分配器实现见 `torch_npu` `NPUCachingAllocator.cpp`[C12]。上游 `--gpu-memory-utilization` 默认 `0.92` 定义于 `cache.py`[C10]；`VLLM_EXECUTE_MODEL_TIMEOUT_SECONDS` 上游默认 `300` 秒见 `vllm/envs.py`[C11]，昇腾平台 `< 1836` 秒自动抬至 `3000` 秒见 `platform.py#L942-L950`[C3]。
- **多卡通信展开、缓冲与双超时**：`device_op.py` 读取 `HCCL_OP_EXPANSION_MODE=="CCU_SCHED"` 切换 `comm_mode="ccu"`[C5]，MC2 融合算子 C++ `tiling` 读取 `HCCL_BUFFSIZE`[C6]。`Kimi-K3` A3 / `950DT` 分阶段配方与 `DeepSeek-V4-Flash` `1200s` / `204s` 双超时配方见[S16][S17]；CANN 官方文档关于 `HCCL_OP_EXPANSION_MODE` 分卡型默认与限制、`HCCL_CONNECT_TIMEOUT`、`HCCL_EXEC_TIMEOUT` 及 RDMA `TC/SL` 见同页来源索引[S19][S21]。

### 源码位置与实测边界

- **Worker 越界守卫、显存预留扣减与返回码**：Worker 三段可见设备边界校验位于 `worker.py#L420-L436` 与 `#L475-L488`[C8]；总预算、`non_kv_cache_memory` 扣减及 `_scale_kv_cache_memory_for_multi_group` 位于 `worker.py#L615-L760`[C9]；CANN 9.1.0 Runtime 返回码 `507008` 与 `107002` 见官方 API 参考[S23]。
- **实测与推演边界**：`Ascend 910B3` 可见显存 `60.96 GiB`（对比 `npu-smi` `65,536 MB`）、`MatMulV3` `256.61 µs`、`TP=4` HCCS `hcom_allReduce_` `522.66~525.10 µs`、`.pyc` 导入 `24.311s → 12.598s`、`npu_format_cast(NZ)` `7.1618s → 0.0007s` 与 `DEBUG` 热路径 `+39.48%` 实测均采自[Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)；文中 $M = 300$ 步单步耗时下界公式属单硬件流顺序下发/执行下的教学示意推算[D]；闭源 `libhccl.so` 在特定固件/驱动组合下的未公开默认参数仍须结合现场日志核验[I]。
