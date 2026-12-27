---
id: host-memory-and-hugepages
title: 主机内存与大页：为什么同样的缓存会有不同的访问开销
type: concept
origin: direct
summary: >-
  主机替推理卡保存大量历史数据时，查找内存地址也会消耗时间。大页能减少地址映射的数量，代价是更难分配和灵活回收。
legacyAnchors:
  常见误解: 主机侧内存与锁页排障核对
  生产边界与防坑速查表: 主机侧内存与锁页排障核对
aliases:
  - 静态大页
  - 大页内存
  - 透明大页
  - HugePages
  - HugePage
  - HugeTLB
  - Static HugePages
  - THP
  - MADV_HUGEPAGE
  - vm.nr_hugepages
  - nr_hugepages
  - Hugepages-Usage
  - HugePages_Total
  - Hugepagesize
  - jemalloc
  - TCMalloc
  - ptmalloc
  - libjemalloc
  - libtcmalloc
  - LD_PRELOAD
  - 主机内存分配器
  - 内存分配器
  - shm-size
  - '--shm-size'
  - /dev/shm
  - memlock
  - ulimit memlock
  - vm.swappiness
  - swappiness
  - scaling_governor
  - kernel.numa_balancing
  - numa_balancing
  - sched_migration_cost_ns
chapters:
  - '07'
  - '11'
order: 115
sources:
  - 'vllm-ascend@c09d3e20:docs/source/tutorials/models/GLM5.2.md#L3487-L3503'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/kv_cache_pool_ascend_store.md#L540-L572'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/kv_cache_pool_ascend_store.md#L1439-L1496'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/installation.md#L49-L71'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/performance_and_debug/optimization_and_tuning.md#L10-L27'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/performance_and_debug/optimization_and_tuning.md#L68-L88'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/performance_and_debug/optimization_and_tuning.md#L145-L224'
  - 'vllm-ascend@c09d3e20:docs/source/tutorials/models/DeepSeek-V4.1-Flash.md#L1344-L1353'
  - 'vllm-ascend@c09d3e20:docs/source/tutorials/models/Kimi-K3.md#L800-L822'
  - 'vllm-ascend@c09d3e20:docs/source/tutorials/models/GLM5.2.md#L149-L173'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/mooncake_backend.py#L314-L330'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/mooncake_backend.py#L541-L572'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/utils/mooncake_transfer_engine.py#L16-L41'
  - 'vllm-ascend@c09d3e20:vllm_ascend/models/deepseek_v41/engram/npu.py#L32-L38'
  - 'vllm-ascend@c09d3e20:vllm_ascend/models/deepseek_v41/engram/npu.py#L284-L335'
  - 'https://docs.docker.com/engine/containers/resource_constraints/'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/pool_worker.py#L1154-L1173'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L2583-L2603'
verified:
  - releases/v0.30.0
evidence: S
relations:
  - to: memory-hierarchy-and-data-movement
    kind: builds-on
    note: 承接主机 DDR DRAM、Page Cache、Pinned Memory 与 PCIe DMA 搬运原理，进一步深入宿主机大页页表与锁页注册调优
  - to: device-memory
    kind: builds-on
    note: 先分清主机 DRAM 与设备 HBM 两套独立物理空间，再深入主机侧的页表粒度、锁页注册与分配器
  - to: cpu-binding
    kind: builds-on
    note: 理解 NUMA 节点局部性与线程绑核后，才能配置按 NUMA 节点预留大页与关闭自动 NUMA 均衡
  - to: ascend-env-and-serve
    kind: builds-on
    note: 承接单机容器 --shm-size 基础挂载，进一步区分 /dev/shm、memlock 与宿主机 vm.nr_hugepages 三道阈值
  - to: engine-processes
    kind: builds-on
    note: 多进程 Worker 的共享内存广播队列依赖 /dev/shm，并与 fork 写时复制共享匿名页分属不同机制
contradicts: []
updated: '2026-12-27'
---

操作系统按固定大小的单元管理内存，每个单元叫一**页**。同样一段 `1 GiB` 的缓存，按 `4 KiB` 分要管 262,144 页，按 `2 MiB` 分只要管 512 页。数据量没变，处理器要记住的地址映射却少了许多。

在[外置 KV 缓存池](kv-pool.md)、[跨机传输](mooncake-connector.md)、[本机卸载](kv-cache-cpu-offload.md)和 [Engram 共享表](engram-conditional-memory.md)中，网卡或推理卡还会直接访问主机内存。除了页大小，还要考虑哪些页需要锁住，以及由谁分配。主机内存与设备显存的区别见[存储层级](memory-hierarchy-and-data-movement.md)，多路 CPU、内存条（DIMM）与 8 张加速卡之间的连接结构见[服务器主板 3D 视图](#/hardware?level=2)（默认 Atlas 800T A2 视图为 4 颗鲲鹏 CPU 与 32 槽内存条，切换 NVIDIA 机箱可对照双路 CPU 拓扑）。

```wiki-diagram
file: host-hugepages-vs-thp
```

## 为什么 `4 KiB` 标准页在大内存池与 RDMA 传输下会拖垮性能？

以采用 4 KiB 基础页的 Linux 主机为例，系统以 **`4 KiB`（`4,096 B`）** 为最小管理页。CPU 内部有一块极快但容量很小的地址翻译缓存，叫做 **TLB（Translation Lookaside Buffer，快表）**；支持 **RDMA / RoCE**（见 [CANN 与 HCCL](cann-hccl.md)）的智能网卡与 NPU 的 **SMMU / IOMMU**（设备侧地址转换单元）内部，同样维护着容量有限的页地址映射缓存（如网卡 **MTT**，Memory Translation Table）。

拿一段对齐的 **`1 GiB`（$1,073,741,824\text{ B}$）** 主机 KV 缓冲段核算页表项规模：

$$N_{4\text{KiB}} = \frac{1\text{ GiB}}{4\text{ KiB}} = 262,144\text{ 页}, \qquad N_{2\text{MiB}} = \frac{1\text{ GiB}}{2\text{ MiB}} = 512\text{ 页}, \qquad N_{1\text{GiB}} = \frac{1\text{ GiB}}{1\text{ GiB}} = 1\text{ 页}$$

当外置缓存池放大到生产常见的 **`390 GiB`** 时，继续使用 `4 KiB` 标准页会同时撞上三道墙：

1. **CPU TLB 与网卡地址缓存双重击穿**：`390 GiB` 需要超过 **`1 亿`个页表项（PTE）**。多线程随机检索不同请求的 KV 块时，TLB 频繁未命中（TLB Miss），CPU 被迫反复遍历四级内存页表（Page Walk）；同时 RDMA 网卡与 NPU **DMA** 引擎跨页搬运零散物理页时，硬件 MTT 缓存也会频繁换入换出，直接拉低有效带宽。
2. **首次触页缺页风暴与锁页耗时**：普通按需分配匿名映射逐页首次写入 `1 GiB` 缓冲最多触发 `262,144` 次内核缺页中断（Page Fault）；后续向驱动或 RDMA 网卡做**锁页注册（Pin / Register Memory）**时，内核须逐页锁定并建散列表，初始化耗时成数量级膨胀。
3. **后台回收与磁盘交换（Swap）抖动**：普通匿名页受内核 `kswapd` 扫描，一旦被换出到磁盘，下一次推理命中便会引发毫秒至秒级的磁盘 I/O 卡顿。

## 静态大页（HugeTLB）怎样工作？`2 MiB`、`1 GiB` 与观测口径

静态大页通过 Linux 内核专属的 **HugeTLB** 子系统绕开上述三道墙：**启动前提前预留连续物理页、页表项锐减 `512` 至 `262,144` 倍、且天生物理锁定永不进入 Swap**（注意 `vm.nr_hugepages` 预留的是内核专用 HugeTLB 池，只有显式启用 HugeTLB 的组件才会从中取页，普通 `vllm serve` 的 Python 权重加载和 `/dev/shm` 不会自动用上它）。在昇腾推理生产食谱中，静态大页存在三种典型配法：

| 生产场景与组件 | 宿主机配置动作（需宿主机 `root` 权限） | 页粒度与容量算例 | 适用前提与故障征兆 |
| --- | --- | --- | --- |
| **超大外置 MemCache 池（如 GLM5.2 食谱）** | 预填充/解码每台宿主机启动 MemCache 前执行 `sysctl -w vm.nr_hugepages=200000` 并读回核验 | 默认 `Hugepagesize = 2048 kB`（`2 MiB`）时，$200,000 \times 2\text{ MiB} = 390.625\text{ GiB}$ | `vm.nr_hugepages` 操作内核默认大页尺寸；若物理内存已被碎片占满，实分页数会小于目标值，须读回确认等于 `200000` |
| **Yuanrong（远戎）Remote H2D** | `dscli` 开启 `--enable_huge_tlb true`，检查各 **NUMA**（见 [CPU 绑核](cpu-binding.md)）节点的 `2 MiB` 空闲大页 | 按 `/sys/devices/system/node/node*/hugepages/hugepages-2048kB/` 逐节点核对 `nr_hugepages` 与 `free_hugepages` | 走 RoCE 直传需网络链路可达；走片间高速互联 **HCCS** 时客户端须显式设 `DS_RH2D_LINK_TYPE=HCCS` |
| **950PR / 950DT 池化清理 vs `1 GiB` 预留** | 常规 Ascend Store 配方先将 NUMA `node0..3` 的 `1048576kB` 与 `2048kB` `nr_hugepages` 清零；仅当 MemCache DRAM 初始化卡住且内核报 `alloc_contig_range ... PFNs busy` 时改测预留 `1 GiB` 页（`Qwen3.8-Flash-Next` 排障指南于 `v0.32.0rc+` 新增） | 例如 `node0..7` 每节点预留 `32` 个 `1 GiB` 页：$8 \times 32 \times 1\text{ GiB} = 256\text{ GiB}$ | 未启用 HugeTLB 的引擎若被残留静态大页占走数百 GiB，反而会让普通进程因可用 RAM 枯竭触发 `OOMKilled`；而需要连续大块却报 `PFNs busy` 时，启动早期按 NUMA 预留 `1 GiB` 页才能根治 |

### Mooncake / Ascend Store 的锁页内存注册三要素

在 [Mooncake 连接器](mooncake-connector.md) 与 [Ascend Store 缓存池](kv-pool.md) 的 `v0.30.0` 主基线中，`MooncakeBackend.register_buffer()` 按传输引擎配置走三条分支（注意区分 [Engram 主机卸载注册](engram-conditional-memory.md#host-dram-卸载机内共享与-npu-并行组etp--edp)：Engram 同机共享表 `SharedUvaBuffer` 调用 **CANN** `aclrtHostRegisterV2` 锁定 **POSIX** 共享内存并映射 **UVA**，私有表 `HostUvaBuffer` 调用 `aclrtMallocHost`，跨机共享结合 **HIXL** 走已注册锁页暂存缓冲，不经 Mooncake `TransferEngine`）：

- **全局传输引擎（默认 `global_te.register_buffer()`）**：底层调用 `TransferEngine.register_memory(ptr, size)` 完成锁页注册，返回非零直接抛出 `RuntimeError: Mooncake memory registration failed.`。
- **独立存储引擎（`store.register_buffer()`）**：返回非零仅打印错误日志而不抛异常。
- **Atlas A3 统一内存直传（开启 `ASCEND_ENABLE_USE_FABRIC_MEM` 且未开独立引擎）**：仅限 Atlas 800I/T A3 统一内存寻址直传，跳过此处显式注册。

代码默认 `protocol="ascend"`、`global_segment_size = 1 GiB`、`local_buffer_size = 1 GiB`（环境变量 `MOONCAKE_GLOBAL_SEGMENT_SIZE` 优先，部署要求显式按 **`1 GiB` 对齐**）。同时区分两条 Worker 侧缓存注册路径对 **`2 MiB` 地址边界**的处理差异：

- **Ascend Store 缓存池（`pool_worker.py`）**：先合并共用底层 storage 的区间；混合缓存下经 `_align_kv_ptrs` 将区间起点向下按 `2 MiB` 对齐并重算覆盖长度。
- **普通 Mooncake P/D 连接器（`mooncake_connector.py`）**：在 `use_hybrid` 且无线性 Mamba 分组时，通过 `_get_registered_kv_tensor_buffers_hybrid` 严格校验张量起点，未按 `2 MiB` 对齐直接抛 `RuntimeError("Tensor start addr ... is not aligned to 2 MiB.")`。

### 为什么不能只看 `npu-smi info` 的 `Hugepages-Usage`？

`npu-smi info` 展示的 `Hugepages-Usage(page)` 是设备与驱动视角的大页占用读数（看到 `0` 不代表宿主机 `vm.nr_hugepages` 没配成）；核验宿主机 Linux 静态大页池总量、空闲页数、已预约页数（`HugePages_Rsvd`，防止尚未实际触页但已被预约的页被误判为可用余量）与默认页大小，必须以宿主机的 `/proc/meminfo`（`HugePages_Total / HugePages_Free / HugePages_Rsvd / Hugepagesize`）和 NUMA `sysfs` 为准：

```bash
grep -i huge /proc/meminfo
cat /sys/devices/system/node/node*/hugepages/hugepages-2048kB/free_hugepages
cat /sys/devices/system/node/node*/hugepages/hugepages-1048576kB/free_hugepages
```

## 静态大页（HugeTLB）vs 透明大页（THP）：本质取舍在哪？

HugeTLB 是“硬预留专用池”——未用部分普通进程不可借用，且应用须经 `mmap(MAP_HUGETLB)` 或 `hugetlbfs` 显式申请。**透明大页（THP）**则由内核后台自动把普通虚拟内存区间合并为大页（在 `4 KiB` 基础页内核上典型为 `2 MiB`，`aarch64` 若采用 `64 KiB` 基础页则对应 `512 MiB`）、空间不足时回退基础小页；但全局开启 `THP=always` 在内存碎片化后易因同步拼页（Direct Compaction）或 `khugepaged` 扫描卡住业务线程，制造 **TTFT** 与 **TPOT** 的 P99 尖刺。

`vllm-ascend` 在 [Engram 主机共享表](engram-conditional-memory.md) 中采用了按段精准提示：建立 `SharedUvaBuffer` 后调 `_madvise_hugepage()` 执行 **`madvise(MADV_HUGEPAGE)`** 提示内核优先为该段使用透明大页（THP）。能否实际获得 `2 MiB` 大页还取决于内核策略与内存状态，不支持时仅记录警告，再调 `aclrtHostRegisterV2` 锁页并通过 `aclrtHostGetDevicePointer` 映射进 UVA。

| 对比维度 | 静态大页（Static HugePages / HugeTLB） | 透明大页（THP / `MADV_HUGEPAGE`） |
| --- | --- | --- |
| **物理内存分配时机** | 启动前由宿主机显式预留，物理连续，未用部分普通进程不可借用 | 运行期按需分配或后台合并，碎片严重时回退 `4 KiB` 页 |
| **Swap 与碎片整理抖动** | **永不进入 Swap，无后台拼页扫描**，时延确定性最高 | 可能被拆分换出；同步拼页与后台合并可能引入毫秒级毛刺 |
| **接入方式与昇腾典型场景** | 需组件显式支持（如 MemCache、`dscli --enable_huge_tlb true`） | 无需改分配器，按需对热点大表调 `madvise(MADV_HUGEPAGE)` + `aclrtHostRegisterV2`（如 Engram） |

## 多线程主机内存分配器：`ptmalloc` 锁争用 vs `TCMalloc` / `jemalloc` 与禁配红线

GNU C 库默认自带的 **`ptmalloc`** 在多线程高频申请与释放张量元数据时易在 Arena 互斥锁上争用，且小对象阻碍堆顶收缩导致主机 **RSS** 随压测时长持续膨胀。昇腾调优体系通过 **`LD_PRELOAD`** 将用户态分配器替换为带**线程本地缓存**的高并发分配器：

1. **`TCMalloc`（通用调优指南主推）**：小对象优先从线程本地空闲链表取，缺货时再从中央空闲链表批量补充，底层按连续页段（span）管理。安装 `libgoogle-perftools4` 后用 `dpkg -L libgoogle-perftools4` 核对 SONAME 路径（Debian/Ubuntu `aarch64` 通常为 `libtcmalloc.so.4`，无后缀 `.so` 符号链接仅在安装 `-dev` 包后存在；路径写空会被动态加载器静默忽略），通过 `export LD_PRELOAD="${LD_PRELOAD:+$LD_PRELOAD:}/usr/lib/aarch64-linux-gnu/libtcmalloc.so.4"` 注入，并用 `ldd "$(which python)"` 确认挂载生效。
2. **`jemalloc`** 按大小分级管理对象，用线程缓存减少频繁分配的开销。是否预加载取决于模型和硬件。在 `v0.30.0` 的 `DeepSeek-V4.1-Flash` 中当存在 `/usr/lib/aarch64-linux-gnu/libjemalloc.so.2` 时被条件注入；**但 `Kimi-K3` 部署指南在 `v0.30.0` 即明确禁止在 Atlas 800I A3 上预加载 `jemalloc` 并要求 `unset LD_PRELOAD`，后续版本进一步明确 Atlas 800I A3 与 950DT 均不支持在该场景预加载 `jemalloc`**（在 `aarch64` `64 KiB` 页内核或特定 CANN 驱动内存钩子组合下易触发异常或退化），跨卡型迁移脚本务必逐项核对。

## 容器 `--shm-size`（`/dev/shm`）、`memlock` 与宿主机内核稳态四件套

在 vLLM 多进程架构中（见[拆成几个进程的代价](engine-processes.md#拆成几个进程换来什么付出什么)与 [`fork` 写时复制 vs `spawn` 隔离](engine-processes.md#补丁和配置为什么要每个进程各做一遍)），`fork` 子进程起初靠**写时复制（COW，Copy-On-Write）**共享父进程匿名页，而多卡 `mp` 执行器的跨进程广播队列、共享预处理缓存与挂载 Engram POSIX 共享表则显式落入 `/dev/shm`；它与进程锁页额度 `RLIMIT_MEMLOCK` 是**完全独立的两项内核限额**（加大 `--shm-size` 绝不会放开 `aclrtMallocHost*` 锁页配额）：

| 容器参数 | 控制哪块资源 | 设小了会出什么现象 | 典型生产推荐值 |
| --- | --- | --- | --- |
| **`--shm-size`** | 容器内 `/dev/shm`（`tmpfs` POSIX 共享内存）容量上限 | Docker 默认仅 **`64 MiB`**，写满直接触发 `Bus error`（`SIGBUS`）或 `No space left on device` | 单卡最小 `1g`；常规多卡 TP/EP 设 `16g`；大池配方按需设 `64g–500g` |
| **`--ulimit memlock=-1:-1`** | 进程允许锁定在物理内存中的字节上限（`RLIMIT_MEMLOCK`） | 锁页分配或 RDMA 注册额度耗尽，报 **`aclrtMallocHostWithCfg error 207001`**（`Qwen3.5-397B` 教程于 `v0.32.0rc+` 新增该错误提示）或 `Mooncake memory registration failed.` | 大规模 KV 卸载、跨机 RDMA 或长上下文部署放开为 `-1:-1` |
| **宿主机交换区策略（`vm.swappiness=0`）** | 控制内核把匿名页换出到 Swap 的倾向（默认常为 `60`） | 需注意现代 Linux 内核中 `vm.swappiness=0` 只是将匿名页换出压到最低、紧急内存耗尽时仍可能触发换出，并非彻底禁用 Swap | 若需彻底零 Swap 抖动，须同时确认宿主机已 `swapoff -a`（`free -h` 中 `Swap: 0B`） |

在宿主机操作系统层（须以宿主机 `root` 执行），消除 CPU 降频唤醒与跨节点访存毛刺的**内核稳态四件套**如下：

```bash
echo performance | tee /sys/devices/system/cpu/cpu*/cpufreq/scaling_governor
# 将交换倾向压至最低（0 或 1），防常驻内存页换入磁盘
sysctl -w vm.swappiness=0
# 已启用显式 CPU 绑核与 NUMA 亲和时关闭内核自动 NUMA 扫描，防后台页迁移打断算子下发
sysctl -w kernel.numa_balancing=0
# 先读当前迁移阈值再按内核版本调整（Linux 5.10 示例为 50000；Linux 6.6+ 默认已为 500000 ns，勿盲目改小！）
sysctl kernel.sched_migration_cost_ns 2>/dev/null || cat /sys/kernel/debug/sched/migration_cost_ns
```

## 主机侧内存与锁页排障核对

| 故障现象 | 真实根因与边界条件（`v0.30.0` 主基线） | 首取证据与处置动作 |
| --- | --- | --- |
| **容器报 `Bus error` 或 `No space left on device`** | Docker 默认 `--shm-size` 仅 `64 MiB`，被多进程广播队列或共享缓冲写满 | 查 `df -h /dev/shm`，单卡至少 `1g`、多卡常规 `16g`、大池按配方上调至 `64g–500g` |
| **报 `aclrtMallocHostWithCfg error 207001`** | 容器 `RLIMIT_MEMLOCK` 配额不足或物理可用内存耗尽，与 `--shm-size` 无关（`v0.32.0rc+` `Qwen3.5-397B` 指南明确列示） | 查容器内 `ulimit -l`，启动容器加 `--ulimit memlock=-1:-1` 并留足宿主机非大页 RAM |
| **报 `Tensor start addr ... is not aligned to 2 MiB.` 或 `Mooncake memory registration failed.`** | 普通 Mooncake P/D 混合无 Mamba 路径严格校验 `2 MiB` 起点；`global_te` 锁页失败直接抛错，独立 `store` 仅记 error 日志 | 同时检查异常栈与错误日志；核实 `global_segment_size` 按 `1 GiB` 对齐、`memlock` 放开与 `2 MiB` 边界 |
| **普通服务莫名 `OOMKilled` 但 `free` 显示已用极高** | 宿主机残留数百 GiB `vm.nr_hugepages` 静态大页，普通进程无法借用 | 查 `grep -i huge /proc/meminfo`（含 `HugePages_Rsvd`）；未用 HugeTLB 池化组件时将各 NUMA 节点 `nr_hugepages` 清零 |
| **MemCache 初始化卡死且 `dmesg` 刷 `PFNs busy`** | 宿主机内存碎片化，无法拼出连续物理大块（`v0.32.0rc+` `Qwen3.8-Flash-Next` 排障指南新增） | 启动早期按 NUMA 节点预留 `1 GiB` 静态大页（`1048576kB/nr_hugepages`）并核对 `free_hugepages` |
| **在 Atlas A3 / 950DT 迁移脚本后启动异常或退化** | 在禁配机型上 `LD_PRELOAD` 注入 `libjemalloc.so.2`（`Kimi-K3` `v0.30.0` 禁 A3，`v0.32.0rc+` 明确扩展至 A3 + `950DT`） | 检查 `env` 与 `ldd "$(which python)"`，执行 `unset LD_PRELOAD` 或改用 `TCMalloc` |

## 对照源码

### 怎么开

- **宿主机 HugeTLB 静态大页**：`GLM5.2` MemCache 食谱在 P/D 宿主机执行 `sysctl -w vm.nr_hugepages=200000` 并读回校验[S1]；远戎（Yuanrong）Remote H2D 通过 `dscli ... --enable_huge_tlb true` 启用并核对 `/proc/meminfo` 与各 NUMA 节点 `2048kB` 余量[S3]；`950PR/950DT` 标准 Ascend Store 默认先清空 `node0..3` 残留的 `1048576kB` 与 `2048kB` 大页[S2]。设备侧视图见 `npu-smi info` 的 `Hugepages-Usage(page)` 说明[S4]。
- **容器 `/dev/shm`、锁页额度与用户态分配器**：基础调优容器示例传 `--shm-size=1g`，`GLM5.2` 大池容器传 `500g`（Docker 资源约束语义见官方文档[S16]）。通用调优文档主推安装 `libgoogle-perftools4` 配置 `TCMalloc` 并用 `ldd "$(which python)"` 校验[S6]；`DeepSeek-V4.1-Flash` 在 `v0.30.0` 条件注入 `libjemalloc.so.2`，而 `Kimi-K3` 明确禁止 `Atlas 800I A3` 预加载 `jemalloc` 并要求 `unset LD_PRELOAD`[S9]。
- **宿主机内核稳态四件套与锁页注册入口**：宿主机 `root` 执行 `scaling_governor=performance`、`vm.swappiness=0`、`kernel.numa_balancing=0`，并按内核版本核查 `sched_migration_cost_ns`[S7]。代码侧由 `MooncakeBackend.register_buffer()` 与 `MooncakeStoreConfig`（默认 `1 GiB` 段大小）调用 `TransferEngine.register_memory()`[C11][C13]；混合缓存 `2 MiB` 边界在 Ascend Store 由 `pool_worker._align_kv_ptrs` 向下取整[C17]，在普通 Mooncake P/D 由 `_get_registered_kv_tensor_buffers_hybrid` 严格校验并抛错[C18]；Engram 共享表 `SharedUvaBuffer` 依次调用 `_madvise_hugepage(MADV_HUGEPAGE)`、`aclrtHostRegisterV2` 与 `aclrtHostGetDevicePointer`[C15]。

### 源码位置

- **池化大页、容器配额与内核调优文档（来源 1–10、16）**：`GLM5.2` 的 `vm.nr_hugepages=200000` 与 `--shm-size=500g` 见来源 1、10；`Ascend Store` 大页清零与远戎 `--enable_huge_tlb` 见来源 2、3；`npu-smi` 表列见来源 4；容器挂载、`TCMalloc` 与内核四件套见来源 5–7；`DeepSeek-V4.1-Flash` 与 `Kimi-K3` 的 `jemalloc` 启用/禁配边界见来源 8、9；Docker 容器内存与 `/dev/shm` 约束见来源 16。
- **锁页注册、2 MiB 对齐与 THP 提示代码锚点（来源 11–15、17–18）**：`MooncakeBackend.register_buffer`、`MooncakeStoreConfig` 与 `GlobalTE -> TransferEngine.register_memory` 见来源 11–13；`pool_worker._align_kv_ptrs` 与 `mooncake_connector._get_registered_kv_tensor_buffers_hybrid` 见来源 17–18；Engram `_madvise_hugepage` 与 `SharedUvaBuffer` 见来源 14–15。文中 `1 GiB` 页表项倍数与 `390.625 GiB / 256 GiB` 容量由页大小直接推算[D]；Mooncake 二进制内部选页细节不在本仓源码树内，须结合现场 `/proc/<pid>/smaps` 核验[I]。
