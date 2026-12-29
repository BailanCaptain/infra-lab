---
id: memory-hierarchy-and-data-movement
title: 存储层级与数据搬运：从 SSD、DRAM、HBM 到 L2 与片上 SRAM
type: concept
origin: direct
summary: >-
  从容量–带宽–延迟物理权衡出发，讲透 NVMe SSD、主机 DDR DRAM、片旁 3D 堆叠 HBM、片上共享 L2 Cache 与核内 Scratchpad SRAM 的工作原理，追踪模型冷启动（Page Cache / Pinned Memory / PCIe DMA）与单步前向（GM / L2 / MTE 双缓冲 / Cube-Vector）两条完整数据搬运链路。
legacyAnchors:
  链路-b单步前向计算hbm-gm--l2--mte2--l1ub--cubevector--fixpipe--hbm: 链路-b单步前向计算从-hbm-搬入矩阵结果经-fixpipe向量结果经-mte3-写回
  存储层级常见误解对照: 存储链路约束与排障核对
  常见误解: 存储链路约束与排障核对
  生产边界与防坑速查表: 存储链路约束与排障核对
  3-片上共享-l2-cache跨核共享的硬件透明缓冲: 3-片上共享-l2-cache-vs-4-核内-scratchpad-sram
  4-核内-scratchpad-sram为什么加速卡不用硬件-cache而要软件显式搬运: 3-片上共享-l2-cache-vs-4-核内-scratchpad-sram
  链路-a冷启动权重加载nvme-ssd--page-cache-dram--pcie-dma-h2d主机拷入设备--npu-hbm: 链路-a冷启动权重加载nvme-ssd--page-cache-dram--pcie-dma-h2d--npu-hbm
aliases:
  - 存储层级
  - 内存层级
  - Memory Hierarchy
  - DRAM
  - DDR
  - DDR4
  - DDR5
  - SRAM
  - Scratchpad
  - L2 Cache
  - L2 缓存
  - HBM2e
  - HBM3
  - HBM3E
  - TSV
  - 硅通孔
  - Interposer
  - 硅中介层
  - DMA
  - PCIe DMA
  - Pinned Memory
  - 锁页内存
  - pin_memory
  - Pageable Memory
  - Page Cache
  - 数据搬运
chapters:
  - '04'
order: 105
sources:
  - 'vllm@62d4bc3c:vllm/utils/platform_utils.py#L44-L54'
  - 'vllm@62d4bc3c:vllm/model_executor/model_loader/utils.py#L239-L261'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L303-L307'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L744-L948'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L1023-L1046'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware.py#L16-L35'
  - 'https://public-download.obs.cn-east-2.myhuaweicloud.com/ascend/%E6%98%87%E8%85%BE950%20NPU%E6%9E%B6%E6%9E%84%E7%99%BD%E7%9A%AE%E4%B9%A6.pdf'
  - 'https://www.hiascend.com/doc_center/source/zh/canncommercial/80RC2/developmentguide/opdevg/Ascendcopdevg/atlas_ascendc_10_0008.html'
  - 'https://developer.nvidia.com/blog/nvidia-hopper-architecture-in-depth/'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/triton/triton_utils.py#L11-L22'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L501-L571'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: hardware-devices
    kind: builds-on
    note: 先认清芯片、板卡、整机与机柜的物理装配，再在本页拆解同一台机器内部五级存储介质与数据通路
  - to: roofline-and-metrics
    kind: builds-on
    note: 承接算力屋顶与带宽斜坡，从五级存储的物理容量–带宽–延迟权衡解释搬运墙的根源
contradicts: []
updated: '2026-12-28'
---

前面的 [Roofline](roofline-and-metrics.md) 已经说明带宽会锁住计算速度；初学者常接着问：“既然片上 SRAM 读写那么快，为什么不干脆把整张加速卡都做成 `64 GB` SRAM？”弄清这道物理约束（以及主机与设备空间如何分界，详另见[设备内存](device-memory.md)），才能接上后续 [AI Core](ai-core.md) 的片上流水线与 [FlashAttention](ascend-flash-attention.md) 的分块搬运：

```wiki-diagram
file: memory-hierarchy-plate-kitchen
```

把推理服务器想成一间高并发后厨：炒锅（**Cube / Vector 计算核**）翻炒极快，但灶台面积只有巴掌大，摆不下整座冷库的食材。想要锅不停火，就只能按**离灶越近、台面越小但取用越快**的阶梯排布五级存储介质。

## 为什么不能只用一种内存？容量、带宽与延迟的物理三角

决定一种存储介质能做多大、跑多快的，是它存储 `1` 比特所用的晶体管电路与物理走线距离：

- **SRAM（静态随机存储器）**：通常用 **`6` 颗晶体管（6T）** 组成双稳态锁存器存 `1` 比特，通电稳态保持无需刷新，读写仅需几个时钟周期，但面积与漏电成本极高，单颗芯片只能放下几十至上百 MB（共享 L2）及每核几百 KB（L1 / 向量统一缓冲 **UB** / Shared Memory）。
- **DRAM（动态随机存储器）**：仅用 **`1` 颗晶体管 + `1` 颗微小电容（1T1C）** 存 `1` 比特，密度高出一个数量级以上，可轻松做成几十 GB 到数 TB，但电容漏电须周期性充电刷新（Refresh），切换内存行时需行激活与预充电（命中已打开的行缓冲 Row Buffer 可跳过重新激活直接列选通），访问延迟在数十至数百纳秒级。
- **NAND Flash（NVMe SSD）**：利用浮栅/电荷陷阱晶体管持久化存电荷，断电不丢、单盘数 TB 至数十 TB，但按页读写、按块擦除，访问延迟达数十微秒量级。

```wiki-diagram
file: memory-hierarchy-fig-ladder
```

从存储走向片上缓冲，容量通常变小，带宽通常增大。相邻两级的比值取决于具体设备和测量口径。

1. **为什么模型权重不能直接从主机 DRAM 或 SSD 现读现算？** 单向 PCIe 4.0×16 理论有效带宽约 `31.5 GB/s`（PCIe 5.0×16 约 `63 GB/s`），而单卡 HBM 带宽在 `1.6 TB/s` 到 `8 TB/s` 之间——相差 **`25` 倍到 `100` 倍以上**。常规常驻显存推理时，权重与 KV 均在 HBM 内循环，Decode 受限于 HBM 带宽而非 PCIe（升级 PCIe 5.0 主要加速冷启动加载、CPU KV 卸载与多模态大图拷贝，并不会让常驻 Decode 生成速度翻倍）。
2. **为什么连 HBM 都不够快，还要在片上再塞 L2 和几百 KB 的 UB / L1？** 现代加速卡的 **BF16 / FP16** 矩阵峰值高达数百 TFLOPS 级，若每次乘加都跨片外总线读写 HBM，TB/s 级显存也会瞬间饱和；唯有把数据留在几百 KB 核内 SRAM 反复复用完再写回，才能喂饱计算阵列。

## 四类核心存储介质：物理结构与工作原理

顺着下面的立体剖面把 **主机 DRAM、设备 HBM、共享 L2 Cache、核内 Scratchpad** 逐一拆清（也可进入 3D 硬件舞台查看[整机主板 32 槽 DDR 与 8 卡 HBM 位置](#/hardware?level=2)与[晶粒级片上 L2 与核内 UB 数据流](#/hardware?level=4&flow=l2)）：

```wiki-diagram
file: memory-hierarchy-plate-cutaway
```

### 1. 主机 DDR4 / DDR5 DRAM：大容量中转仓与 NUMA 边界

插在主板 CPU 两侧插槽里的内存条（DIMM）即 **主机 DDR DRAM**。单条 DDR 通道数据位宽为 **64-bit（`8 B`）**（DDR5 单条拆为两条独立 32-bit 子通道，总宽仍为 64-bit）：

$$\text{DDR4-3200 单通道} = 3200\text{ MT/s} \times 8\text{ B} = 25.6\text{ GB/s}, \qquad \text{DDR5-4800 单通道} = 4800\text{ MT/s} \times 8\text{ B} = 38.4\text{ GB/s}$$

`8` 通道 DDR5-4800 单颗 CPU 理论带宽约 `307.2 GB/s`（`12` 通道约 `460.8 GB/s`），但线程若跨 CPU 片间总线访问远端内存，就会触发 **NUMA** 延迟上升与带宽滑坡（详见 [CPU 绑核与 NUMA 亲和](cpu-binding.md)）。主机 DRAM 主要承担分词调度队列、冷启动权重中转缓冲与 [本机 DRAM KV 卸载](kv-cache-cpu-offload.md)。

### 2. 片旁 3D 堆叠 HBM：本质仍是 DRAM，靠极宽总线换 TB/s 带宽

**HBM（High Bandwidth Memory）底层绝不是 SRAM，它同样是 1T1C 电容型 DRAM，需要刷新，延迟也并未比 DDR 低一个数量级。** 它能跑出 TB/s 级带宽，靠的是两项封装革新：① **3D 垂直堆叠 + TSV（硅通孔）**；② **2.5D 硅中介层（Silicon Interposer）超宽布线**，把单个 HBM 堆栈接口直接拉宽到 **1024-bit（`128 B`）**：

$$\text{单栈 HBM3（6.4 Gbps/pin 满速率）} = \frac{6.4 \times 10^9\text{ bit/s} \times 1024}{8} = 819.2\text{ GB/s}$$

（实际产品按选用的引脚速率缩放，例如下方对照表中 H100 SXM5 实跑约 `5.234 Gbps/pin`，因此 `5` 栈合计为 `3.35 TB/s`。）

| 硬件平台 / 模组 | 封装显存形态与容量 | 标称显存带宽 | 公开片上共享 L2 口径 |
| --- | --- | --- | --- |
| **华为 Atlas 800T A2（910B）** | 单模组 `64 GB` HBM（片旁 4 栈） | `~1.6 TB/s`（单 Die） | 数十至百 MB 级共享片上 L2 |
| **华为 Atlas 800I A3（双芯模组）** | 单模组 `128 GB` HBM（双 Die 合封，8 栈） | `3.2 TB/s`（整模组） | 随双 Die 各自片上 L2 域组织 |
| **华为昇腾 950DT（白皮书）** | 4×高速内存模块，`144 / 96 GB` | `4 TB/s`（整模组） | **`128 MB`** 全芯片共享 L2（950PR 为 `128 / 112 MB`） |
| **NVIDIA H100 SXM5（对照）** | `80 GB` HBM3（5 栈，5120-bit） | `3.35 TB/s` | **`50 MB`** 统一片上 L2 Cache |
| **NVIDIA B200（对照）** | `180 GB` HBM3e（8 栈，8192-bit） | `8 TB/s` | 双光罩统一 L2 架构 |

昇腾文档中将整颗芯片共享的 HBM 全局显存简称为 **GM（Global Memory）**（可对照 [Atlas 800T A2 Decode 读权重 3D 演示](#/hardware?vendor=ascend&model=atlas-800t-a2&level=4&flow=decode) 与 [昇腾 950DT 四晶粒 L2/CV 直通 3D 演示](#/hardware?vendor=ascend&model=ascend-950dt&level=4&flow=l2)）。

### 3. 片上共享 L2 Cache vs 4. 核内 Scratchpad SRAM

HBM 和计算核之间有全芯片共享的 **L2 缓存**。多核重复读同一块权重或前缀 KV，数据仍在 L2 时就能少访问一次 HBM。910B 上矩阵核（Cube）与向量核（Vector）也能经由全局内存地址交接，实际数据可能留在 L2。

核内的临时存储由软件显式安排。以昇腾 950 为例，L1 为 512 KB，L0A、L0B 各 64 KB，L0C 为 256 KB，每个向量核的统一缓冲区（UB）为 256 KB。在 `vllm-ascend` 的 Triton 算子辅助层（`triton_utils.py`）中，A2/A3 仅在没有显式覆盖且取不到有效硬件属性时，才按 192 KiB 估算 UB。这里的 UB 与超节点互联总线 Unified Bus 同名。NVIDIA H100 的每个 SM 也可从 256 KB 合并池中划出最多 228 KB 共享内存。

这些空间装不下长序列完整的注意力分数表。[FlashAttention](ascend-flash-attention.md) 每次搬一小块，更新每行最大值、归一化分母和输出累积量，免去把整张 $N \times N$ 分数表写回 HBM。

| 对比维度 | 片上共享 L2 Cache（硬件透明缓存） | 核内 Scratchpad SRAM（L1 / UB / Shared Memory） |
| --- | --- | --- |
| **谁决定放什么数据** | 硬件缓存控制器按地址标签（Tag）和替换策略自动换入换出 | 算子代码（AscendC / Triton / CUDA）通过分块（Tiling）显式指定搬哪一块 |
| **会不会发生 Cache Miss** | 会：工作集超容量时被驱逐，触发延迟抖动 | **不会发生不可预测的 Miss**：搬运时机与地址完全确定 |
| **芯片面积利用率** | 需额外硬件保存 Tag 阵列与一致性电路 | 省去复杂 Tag 逻辑，几乎全部 SRAM 面积用于存有效张量 |
| **延迟掩盖方式** | 靠硬件预取器与并发线程切换掩盖 | 靠 **显式双缓冲（Double Buffer）**（昇腾 MTE / NVIDIA TMA 预取下一块的同时算当前块） |

## 两条端到端数据搬运链路：冷启动加载与单步前向计算

MRV2 通过 `load_model()` 装载模型，再由 `determine_available_memory()` 试跑并核算 KV 预算。对逐层分配缓存的多组模型，Worker 还会按组修正预算。A5 支持低比特权重和共享专家融合，实际搬运量取决于各层采用的格式。

```wiki-diagram
file: memory-hierarchy-specimen-dma
```

### 链路 A（冷启动权重加载）：`NVMe SSD → Page Cache (DRAM) → PCIe DMA (H2D) → NPU HBM`

1. **读盘入 Linux Page Cache**：通过 `mmap` 映射 `.safetensors` 时，`open` 仅打开文件，`mmap` 才建立地址映射。首次访问尚未映入内存的页会触发缺页，内核按需从页缓存取页，未命中时再读存储；主机内存充足时同机热重启可直接命中 Page Cache 跳过慢速 SSD I/O（集群共享存储选型见 [大规模推理集群基础设施](cluster-infrastructure-and-storage.md)）。
2. **跨 PCIe 总线 H2D 带宽**：按 128b/130b 编码效率换算单向理论有效载荷带宽（可在 [3D 整机爆炸图](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2) 中直观对比主板与载板的跨板走线距离）：

$$\text{PCIe 4.0}\times 16\text{ 单向} = 16\text{ GT/s} \times \frac{128}{130} \div 8 \times 16 \approx 31.5\text{ GB/s}, \qquad \text{PCIe 5.0}\times 16\text{ 单向} \approx 63.0\text{ GB/s}$$

3. **预先分配锁页缓冲可以减少中转**。驱动可能先把普通可分页内存中的内容复制到锁页缓冲，再发起 DMA。若数据直接写进可复用的锁页区，可省掉这次复制。事后把现有数据转为锁页内存仍有拷贝成本。`NPUPlatform.is_pin_memory_available()` 返回 `True` 只表示支持，主机内存或锁页额度不足仍会失败，见[宿主机内存底座与静态大页](host-memory-and-hugepages.md)。

### 链路 B（单步前向计算）：从 HBM 搬入，矩阵结果经 FixPipe、向量结果经 MTE3 写回

以单卡 `Qwen3-8B` BF16 权重（二进制 `15.26 GiB`，约 `16.4 GB`，取 `16 GB` 示意）在 `1.6 TB/s` 有效带宽下跑 `batch = 1` 单步 Decode 为例，仅通读一遍权重的理想时间下界为：

$$t_{\text{weight-read}} = \frac{16\text{ GB}}{1600\text{ GB/s}} = 10\text{ ms / token}$$

在此期间，`MTE2` 从 GM/L2 分块搬入 `L1/UB`、`MTE1` 拆入 `L0A/L0B` 喂给 Cube 累加至 `L0C`、双缓冲同步预取下一块、`FixPipe` 写回 L2/GM（或昇腾 950 直通 `UB`），详见 [AI Core](ai-core.md)。

## 存储链路约束与排障核对

| 边界项 | 触发条件与精确约束（`v0.34.0` 主基线） | 表现与工程处置 |
| --- | --- | --- |
| **锁页内存配额撞上容器限制** | `NPUPlatform.is_pin_memory_available()` 恒为 `True`；大权重卸载或高频异步传输锁定物理页不可被 OS 回收 | 容器 `ulimit -l`（`memlock`）不足时报错；先核实宿主机余量和锁页额度。`VLLM_WEIGHT_OFFLOADING_DISABLE_PIN_MEMORY=1` 只影响权重卸载与恢复，不能控制输入元数据 |
| **跨 NUMA 节点访存拉低主机带宽** | 多路服务器未做亲和绑核，Worker 跨片间总线读远端内存槽 | 冷启动读盘、CPU 卸载与输入打包带宽跌落；按 [CPU 绑核](cpu-binding.md)绑定近端核与内存 |
| **把逻辑 GM 读写直接当片外 HBM 流量** | 910B 分离核 `Cube → GM → Vector` 中间块尚未被驱逐时可以命中共享 L2 Cache | 不可拿逻辑 GM 字节直除 HBM 峰值带宽当实测耗时，须查 profiler 真实 HBM 事务 |
| **误用 PCIe 升级预期常驻 Decode 翻倍** | 稳态推理时权重与 KV 常驻 HBM，Decode 瓶颈在 HBM 带宽与片上复用 | PCIe 带宽收益集中在冷启动权重加载、CPU KV 卸载与多模态大图传输 |

## 对照源码

### 源码位置

- **锁页内存与权重卸载入口**：上游 `is_pin_memory_available()` 与 `is_uva_available()` 查询当前平台能力 [C1]；权重 CPU 卸载/恢复路径结合 `VLLM_WEIGHT_OFFLOADING_DISABLE_PIN_MEMORY` 分配锁页内存 [C2]；昇腾 `NPUPlatform.is_pin_memory_available()` 恒返回 `True` [C3]。
- **显存探测、加载与硬件档案**：`NPUWorker.determine_available_memory` 与 `load_model` 负责显存探测与权重 H2D 装载 [C4][C5]；四族硬件类型 `AscendDeviceType` 收口于 `device/hardware.py` [C6]，A5 的格式与融合能力见 [C11]。
- **硬件架构规格一手出处**：《昇腾 950 NPU 架构白皮书》给出 4×高速内存模块（`144/96 GB`、`4 TB/s`）、全芯片 `128 MB`（950PR `128/112 MB`）L2 与核内 L1/L0/UB 规格 [S7]；CANN Ascend C 开发文档定义 GM、L1、L0A/B/C、UB 与 MTE 分工 [S8]；NVIDIA Hopper 官方架构博客提供 H100 SXM5 `80 GB` HBM3（`3.35 TB/s`）、`50 MB` L2 与 SM `256 KB` 合并池对照口径 [S9]。未设环境变量且设备未报告有效 UB 容量时，`triton_utils.py` 采用 `192 KiB` 兜底值 [C10]。
- **推导与假设边界**：DDR4/DDR5 单通道、HBM3 单栈、PCIe 4.0/5.0×16 理论有效载荷及 `16 GB ÷ 1600 GB/s = 10 ms/token` 为按标称位宽与取整权重推导的理想下界 [D][A]。
