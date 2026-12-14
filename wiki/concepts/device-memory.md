---
id: device-memory
title: 主机内存与显存：数据现在放在哪
type: concept
legacyAnchors:
  启动时主机读文件每卡留下自己的权重: 落到标准部署单张-64-gib-npu-跑-qwen3-8b-怎样划分双侧空间
  请求到来权重复用激活和历史各有去处: 落到标准部署单张-64-gib-npu-跑-qwen3-8b-怎样划分双侧空间
  启动预算显存里还要容纳权重之外的东西: 落到标准部署单张-64-gib-npu-跑-qwen3-8b-怎样划分双侧空间
  放到-glm-双机先装权重再接住一个-token: 落到标准部署单张-64-gib-npu-跑-qwen3-8b-怎样划分双侧空间
  分片加载混合状态分流与两笔预算账: 落到标准部署单张-64-gib-npu-跑-qwen3-8b-怎样划分双侧空间
  异构旗舰对照glm-双机语言权重子账与预算余量: 落到标准部署单张-64-gib-npu-跑-qwen3-8b-怎样划分双侧空间
  落到标准部署单张-64-gib-npu-跑-qwen3-8b-怎样记双账: 落到标准部署单张-64-gib-npu-跑-qwen3-8b-怎样划分双侧空间
  为什么要分开记账搬运的代价在哪里: 为什么要分开管理搬运的代价在哪里
  ascend-910b3-真机显存对账6096-gib-可见基数non_torch-跳变与-debug-热路径税: ascend-910b3-真机显存核对6096-gib-可见基数non_torch-跳变与-debug-日志开销
  ascend-910b3-真机显存对账6096-gib-可见基数non_torch-跳变与-debug-日志开销: ascend-910b3-真机显存核对6096-gib-可见基数non_torch-跳变与-debug-日志开销
  常见误解能访问就等于已经在本卡了吗: 远端可访问不等于已驻留本卡-hbm
  常见误解: 远端可访问不等于已驻留本卡-hbm
  怎么开: 冷启动预算与分配器配置配方复制即跑
  会报什么错: 分配器报错与-cgroup-v2-现场排查
  开销和什么时候别开: 双侧容量与分配器排障核对
  生产边界与防坑速查表: 双侧容量与分配器排障核对
summary: >-
  CPU 主机内存与昇腾 NPU HBM 显存各自独立管理，本页讲清权重一次 H2D 常驻、NPUCachingAllocator 分层管理、910B3 真机 60.96 GiB 可见基数与 non_torch 跳变，以及容器 cgroup v2 与设备 OOM 双侧分诊。
aliases:
  - 显存
  - 设备内存
  - HBM
  - 主机内存
  - host memory
  - CPU 内存
  - Host
  - 容器内存限制
  - cgroup v2
  - memory.high
  - memory.max
  - OOMKilled
  - 退出码 137
  - PYTORCH_NPU_ALLOC_CONF
  - expandable_segments
  - NPU 内存分配器
  - GM
  - Global Memory
  - H2D
  - UVA
  - Unified Virtual Addressing
  - 为什么显存会满
  - 显存为什么不够
  - EL0004
chapters:
  - '04'
order: 110
sources:
  - >-
    https://www.hiascend.com/doc_center/source/zh/CANNCommunityEdition/900beta1/API/appdevgapi/aclcppdevg_03_0107.html
  - >-
    https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/910/API/runtimeapi/aclcppdevg_03_1804.html
  - 'https://www.hiascend.com/developer/techArticles/20251203-5'
  - 'https://www.kernel.org/doc/html/v6.12/admin-guide/cgroup-v2.html'
  - >-
    https://docs.docker.com/reference/cli/docker/container/ls/#filter-by-exit-signal
  - >-
    https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/
  - >-
    https://github.com/Ascend/pytorch/blob/8751b36d5d6959e499e6bf6530c1928060ced030/torch_npu/csrc/core/npu/NPUCachingAllocator.cpp
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/920/maintenref/troubleshooting/docs/en/troubleshooting/error-codes/Driver-Errors/EL0004-Memory_Allocation_Failure.md'
  - 'vllm@ced6857a:vllm/config/cache.py#L103-L105'
  - 'vllm@ced6857a:vllm/utils/mem_utils.py#L288-L307'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1445-L1464'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L558-L635'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L762-L778'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L4476-L4476'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/worker/patch_v2/patch_uva.py#L29-L55'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L375-L388'
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L3-L258
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L1077
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: hardware-devices
    kind: builds-on
    note: 先明确设备边界，才能回答某段内存归哪个设备使用
  - to: memory-hierarchy-and-data-movement
    kind: builds-on
    note: 先理解主机 DDR DRAM、PCIe DMA 锁页搬运与 3D 堆叠 HBM 的物理介质与带宽差距，再核对主机与设备两侧内存空间
  - to: matmul-and-weights
    kind: builds-on
    note: 权重矩阵作为推理期最大静态常驻项，决定了单卡显存预算的起点
  - to: kv-cache
    kind: builds-on
    note: 物理 KV 缓存池占满权重与激活峰值之外的剩余显存预算
contradicts: []
updated: '2026-12-12'
origin: direct
---

## 权重在主机里，为什么还要搬进显存？

主机内存（Host DRAM）供 CPU 使用；显存（昇腾硬件文档中也称 GM，即 Global Memory 全局内存）是 NPU 计算设备本地的物理内存。默认本地计算路径要求 NPU 从本卡设备内存读取输入与权重[矩阵](matmul-and-weights.md)，不能把普通 CPU 张量的主机地址直接喂给算子：

```wiki-diagram
file: device-memory-plate-cutaway
```

设备上的 HBM（高带宽内存）读取带宽远高于主机到设备链路；由于推理每步都要反复读取权重，默认部署只在启动加载时把权重搬入设备常驻（DDR、PCIe DMA 锁页搬运、3D TSV HBM、共享 L2 与核内 SRAM 的物理机制详见 [存储层级与数据搬运](memory-hierarchy-and-data-movement.md)，也可在 [3D 整机主板爆炸图](#/hardware?level=2) 中对照主机 DDR 与 8 颗 NPU HBM 的物理边界）。

对应 [NPUWorker 启动生命周期](npu-worker-lifecycle.md)的加载与显存探测环节，默认路径先把权重文件读入主机内存，再把本卡负责的分片复制进设备显存：

```wiki-diagram
file: device-memory
```

图中两侧 `5×3` 网格都表示已选出的本卡权重分片 `W`（左边是主机源数据，右边是加载期经一次 H2D 复制后的设备常驻副本；复制不会自动释放主机源数据，两边同时保留时各自占用一侧空间）。同时右侧本卡 HBM 还必须独立装下试跑激活峰值、`non_torch` 缓冲、物理 KV 块池与录图余量；左侧可选的主机锁页 UVA 区虽能经总线远端访问，物理上仍占主机内存、不计入右侧 HBM 容量。

## 为什么要分开管理，搬运的代价在哪里？

假设一张卡有 `64 GiB` 可见显存。单卡加载 `Qwen3-8B`，每个 BF16 参数占 2 字节，`8,190,735,360 × 2 B` 约合 **`15.26 GiB`**。权重装下之后，还要留出前向计算的临时空间、HCCL（昇腾集合通信库）的通信缓冲、KV 缓存池和图捕获空间。哪一项超出本卡余量，哪一步就可能分配失败。其他卡和主机上的空闲内存不会自动补上这个缺口。

主机到设备的复制叫 **H2D**。常驻权重在启动阶段按张量分批搬入；进入稳态推理后，每层处理 token 时常驻权重的 H2D 次数为 **`0`**，全部直接读取本地 HBM。若另行启用卸载把暂时不用的数据留在主机，用到时就要付出恢复传输或远端读取代价（触发条件见 [KV cache CPU 卸载](kv-cache-cpu-offload.md)）。

| 要区分的量 | 回答什么问题 |
| --- | --- |
| 主机内存／本卡显存 | 字节实际存在哪一侧，向谁申请空间？ |
| 容量／带宽 | 能放多少字节／每秒能搬多少字节？ |
| 权重／激活 | 训练后保留的参数／本次计算产生的中间结果？ |
| HBM／显存 | 内存介质技术名称／设备本地内存的用途统称（部分昇腾设备使用 DDR，查询接口会按硬件转查 DDR）？ |

下面的全景架构蓝图把双侧空间与七层切分合在一幅图里：**顶层**对比 Host DRAM 与 NPU HBM 及 `NPUCachingAllocator`（`reserved` 与 `allocated` 分层、默认注入 `expandable_segments:True`）；**中区**按同比例（`1 GiB = 17 px`）上下对照「标称 `64 GiB` 单卡 `Qwen3-8B` 教学示意」与「`Ascend 910B3` 真机 `TP=4` 可见 `60.96 GiB` 实测切分」；**底部**汇总跨卡 `non_torch` 跳变、`VLLM_LOGGING_LEVEL=DEBUG` 热路径开销、分配器与 UVA 门禁以及四版本演进：

```wiki-diagram
file: device-memory-specimen-host-vs-hbm
```

## 落到标准部署：单张 64 GiB NPU 跑 Qwen3-8B 怎样划分双侧空间？

沿一条标准启动与推理链路，主机内存与本卡显存各自承担独立职责：

| 主机侧：每台服务器（Host DRAM） | 设备侧：逐张 NPU 独立核算（NPU HBM） |
| --- | --- |
| 磁盘 `.safetensors` 文件页缓存、加载中的 CPU 张量 | 本卡权重分片（如 `Qwen3-8B` BF16 约 `15.26 GiB`）与布局重排 |
| token 编号、请求队列、调度状态及块号表 | 执行用输入、激活峰值、算子临时工作区 |
| 启用卸载或 UVA（统一虚拟编址）时锁页留在主机的数据 | 已分配的物理 KV 缓存池、HCCL 缓冲与 `ACLGraph` 录图资源 |

在 `v0.30.0` 主基线上，单张 `64 GiB` NPU 运行 **`Qwen3-8B`** 按四步落位（教学示意，默认 `--gpu-memory-utilization 0.92` 对应实例预算 `58.88 GiB`，预算外 `1 − u` 余量 `5.12 GiB`）：

1. **主机读盘 → 一次 H2D 常驻权重**：加载器先将磁盘 `.safetensors` 读入主机页缓存与临时 CPU 张量，再逐张量 H2D 搬入 NPU HBM，落定 **`~15.26 GiB`** 常驻权重（推理期权重 H2D 为 `0`）。
2. **启动试跑（`profile_run`）扣峰值激活与非 Torch 增量**：用最大单步批量跑一次假输入，按 `after_profile - before_create` 量出非 Torch 增量 `non_torch_increase`；同时 `worker.py` 在 `memory_profiling` 内、图捕获前读取 `allocated_bytes.all.peak` 减去 `before_profile.torch_peak` 覆写 `torch_peak_increase`，避免把图捕获池误计为激活峰值（两项在本示意中共 **`~2.74 GiB`**）。
3. **剩余预算切成物理 KV 缓存池**：按 92% 预算，余下约 **`64 × 0.92 − 15.26 − 2.74 = 40.88 GiB`** 全拨给 KV 池。`Qwen3-8B` 默认 `block_size = 128` 下每块占 **`18 MiB`**，共切出 `2,325` 块，扣除 `1` 个预留空哨兵块 `null_block` 后剩 **`2,324` 个可用块**。
4. **切完 KV 才录 `ACLGraph`**：图捕获显存与运行期缓冲由预算外 `5.12 GiB` 余量支付；请求结束归还块只回收到池内复用，设备已保留显存不会立即下降。

完整的七级冷启动显存台阶与通信域去重见 [KV cache 显存预算](kv-cache-memory-profiling.md)、[HCCL 通信缓存](hccl-buffer.md)与 [NPU Worker 生命周期](npu-worker-lifecycle.md)（历史双机 16 卡异构 MoE 的语言权重子账为 `20.58 / 20.81 GiB`，两份块预算为 `3,855 / 3,908`，还会延迟创建 `54 MiB/卡` 的索引器副本。这组数不能套用到上面的稠密模型，细节见 [GLM-5.3-Flash 昇腾运行器与显存三扣减](glm-5-3-flash-ascend-runtime.md#冷启动插件接线关键-patch-与三项显存扣减)）。

### Ascend 910B3 真机显存核对：60.96 GiB 可见基数、`non_torch` 跳变与 DEBUG 日志开销

落到 `Ascend 910B3` 真机（`v0.30.0`，详见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)）时，有三项实测事实直接决定容量核算与线上延迟测量是否准确（下表 `rank 0` 启动记录中，前四行 `Qwen3-8B` 采自 `DEBUG` 启动日志，后两行 `Qwen3-30B-A3B` 采自 `INFO` 启动日志）：

| 模型与并行拓扑 | OS 可见总显存 / 启动空闲 | `u`（请求预算） | 权重 / 卡 | 激活峰值 | `non_torch` | 可用 KV / 卡 | 图显存 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `Qwen3-8B` · `TP=1` | `60.96` / `60.57 GiB` | `0.85`（`51.81 GiB`） | `15.29 GiB` | `0.20 GiB` | **`0.03 GiB`** | `36.29 GiB` | `2.59 GiB` |
| `Qwen3-8B` · `TP=2` | `60.96` / `60.58 GiB` | `0.85`（`51.81 GiB`） | `7.66 GiB` | `0.20 GiB` | **`0.43 GiB`** | `43.52 GiB` | `2.93 GiB` |
| `Qwen3-8B` · `TP=4` | `60.96` / `60.58 GiB` | `0.85`（`51.81 GiB`） | `3.84 GiB` | `0.18 GiB` | **`0.44 GiB`** | `47.35 GiB` | `3.10 GiB` |
| `Qwen3-8B` · `TP=8` | `60.96` / `60.58 GiB` | `0.85`（`51.81 GiB`） | `1.94 GiB` | `0.17 GiB` | **`0.44 GiB`** | `49.27 GiB` | `3.21 GiB` |
| `Qwen3-30B-A3B` · `TP=4+EP=4` | `60.96` / `60.58 GiB` | `0.88`（`53.64 GiB`） | `14.27 GiB` | `0.20 GiB` | **`0.45 GiB`** | `38.73 GiB` | `2.30 GiB` |
| `Qwen3-30B-A3B` · `DP=2+TP=4+EP=8` | `60.96` / `60.58 GiB` | `0.88`（`53.64 GiB`） | `7.52 GiB` | `0.37 GiB` | **`0.55 GiB`** | `45.21 GiB` | `2.64 GiB` |

1. **`60.96 GiB` OS 可见基数 vs 标称 `64.00 GiB`**：`npu-smi` 标称单卡 `65,536 MB`（`64.00 GiB`）、空载板级占用 `3,426 ~ 3,453 MB`；而 `acl.rt.get_mem_info` 暴露给操作系统的总显存固定为 **`60.96 GiB`**。自动预算 `requested_memory = total_memory × u` 乘的是 **`60.96 GiB`**（`u = 0.85` 即 `51.81 GiB`），相差的 **`3.04 GiB`** 已在底层预留中扣在 `total_memory` 之外，手工核算切勿二次扣减。
2. **`non_torch` 从 `TP=1` 的 `0.03 GiB` 跳变到 `TP≥2` 的 `0.43 ~ 0.55 GiB`，且不可二次扣减**：启动快照 `init_snapshot`（`before_create`）拍在分布式建组与加载之前，扩至 `TP≥2` 或叠加 `EP/DP` 后，建组到 `profile_run()` 结束间的通信域资源与运行时缓冲均落入 `non_torch_increase`（已由自动 KV 预算扣过，容量规划不可重复扣减）。
3. **`VLLM_LOGGING_LEVEL=DEBUG` 每步读取分配器计数并打印日志**：`NPUWorker.execute_model()` 每步调用 `log_memory_stats()`，默认 `INFO` 级别直接返回；开启 `DEBUG` 后每步读 `torch.npu.memory_reserved()` 与 `torch.npu.memory_allocated()`。这两个分配器计数与通过 `mem_get_info` 查询设备余量不同。打印日志（压测中 `Qwen3-8B` `TP=8` 打印 `3,312` 行），与 `ACLGraph` 地址检查同时开启的一次样本中， `TP=8` `c=1` 的 `TTFT` 从 `139.07 ms` 升至 **`193.98 ms`（`+54.91 ms` / `+39.48%`）**。这个样本没有分别测出两项操作各占多少。

### 远端可访问不等于已驻留本卡 HBM

可访问地址、框架逻辑页与底层物理存放位置是三件不同的事：在硬件和运行时支持时，主机上的锁页张量或共享 `mmap` 区可注册映射为设备可访问虚拟地址，但设备沿该地址读取的仍是主机 DRAM 数据（同时框架侧的 KV 逻辑页粒度也独立于 Linux 内核的 `4 KiB` 普通页或 `2 MiB / 1 GiB` 大页，详见[宿主机内存底座与静态大页](host-memory-and-hugepages.md)）。例如 `v0.30.0` 二代运行器（`Model Runner V2`）启用 **UVA（统一虚拟编址）** 须同时满足 `PYTORCH_NPU_ALLOC_CONF` 含 `pinned_mem_register:True` 且 `triton-ascend` 不在受缺陷影响的 `3.2.1 / 3.2.2` 列表中；超节点 **MemFabric** 跨机统一内存编址同样只改变寻址方式而不消除跨链路传输开销，物理驻留仍不计入本卡 HBM 容量。

## 主机还有空闲，为什么容器里的进程先被终止？

Linux 用 **cgroup（控制组）** 限制一组容器进程获准使用的主机内存（它不会替 NPU 增加显存）。排查容器主机侧变慢或退出时，必须区分三层边界：

- **嵌套预算，不只看本容器**：控制组支持嵌套，多个容器可共享上层总预算；即使本容器未触顶，上层预算或整机内存耗尽同样会波及组内进程，须同时核查**本容器、上层控制组与整机**。
- **`memory.high`（回收节流变慢）≠ `memory.max`（硬上限 OOM）**：Linux cgroup v2 的 `memory.high` 触发内核加强回收并节流推进（解释了“服务没死却突然变慢”），本身不触发 OOM killer；`memory.max` 才是无法回收时的硬上限。
- **Kubernetes `request` 与 `limit`**：`request` 供调度器选节点，`limit` 约束运行上限，现场仍须以宿主机实际生效的 cgroup v2 文件为准。

## 进程突然退出，先查哪三件事？

遇到进程突然退出或分配失败，务必先保存故障现场记录再重启复测：

```wiki-diagram
file: device-memory-fig-oom-triage
```

1. **认准同一次运行**：保留容器 ID、PID、退出时刻与最后一条成功日志。
2. **查清终止来源**。运行中先保存 PID、`/proc/<PID>/cgroup` 路径和事件基线。进程退出后原目录可能消失，PID 也可能复用。退出码 137 常见于 `SIGKILL`，单凭它无法归因。按容器 ID、PID 和时刻交叉检查 Docker 的 `OOMKilled`、内核 OOM 日志和操作审计，排除 `docker kill --signal=KILL` 等外部终止。
3. **定位哪一层耗尽**：按事先保存的路径，从本组逐层向上比较事件计数增量，区分本容器超限、上层 cgroup 超限、整机耗尽与设备 HBM 分配报错（注意 `memory.events.local` 的 `oom_kill` 增加仅代表被杀进程归属本组，不代表起因一定在本组限额；恢复验收须按[容量与恢复案例](inference-capacity-and-reliability.md)与[推理测量](inference-benchmarking.md)恢复原负载验证延迟与余量）。

例如主机仍有空闲，但容器只获准使用 `20 GiB` 主机内存。加载权重时若回收无法腾出空间，容器仍可能发生 OOM。缺少同一时段的事件记录时，保留“原因未定”。若只有 `high` 事件和回收等待增加，设备执行时间稳定，可先确认上层有余量，在隔离环境保持负载不变，只调整这一层边界做对照。

恢复时把同机共享预算的任务也放回原负载，一起检查成功率、答案质量、用户可见延迟和各层余量。

## 冷启动预算与分配器配置配方（复制即跑）

线上可控的两处核心入口是**预算比例 / 显式字节**与 **`PYTORCH_NPU_ALLOC_CONF` 设备分配器配置**：

- **`PYTORCH_NPU_ALLOC_CONF` 三层默认规则**：在进程启动前由 `torch_npu` 缓存分配器读取（修改已启动服务的外部 shell 环境不会重配内存池；详见[昇腾运行时调优](ascend-runtime-and-tuning.md#pytorch_npu_alloc_conf跨流显存提前复用-vs-禁切大块)）。配套 `torch_npu` 构造默认关闭 `expandable_segments`；昇腾平台在有 `model_config` 且未启用 `sleep mode` 时，变量未设置即自动注入 `expandable_segments:True`（用户显式设 `False` 则保留；已有其他项且不含 `max_split_size_mb`、`garbage_collection_threshold` 时追加，含冲突键则不追加）。启用 `rl_config.enabled` 时，前面的 `_disable_expandable_segments()` 会先移除该项。若随后未开启睡眠模式且无冲突键，平台仍可能重新注入，需核对最终环境。
- **自动预算 vs 显式字节**：`--gpu-memory-utilization`（`v0.30.0` 默认 `0.92`，`v0.32.0rc+` 新增别名 `device_memory_utilization`）按 `acl.rt.get_mem_info` 返回的 OS 可见总显存乘比例；显式传 `--kv-cache-memory-bytes` 时仍须跑完 `profile_run()` 准备模型，再跳过自动公式，依次经 `_apply_kv_offload_decode_memory_constraints` 和 `_apply_kvpp_memory_budget` 应用解码卸载与 KVPP 约束：

```wiki-diagram
file: device-memory-startup
```

1. **标准稳态启动（`u = 0.85` 留足录图余量 + 保持默认 `INFO` 避开 `DEBUG` 热路径开销）**：

```bash
PYTORCH_NPU_ALLOC_CONF=expandable_segments:True vllm serve /models/Qwen3-8B \
  --tensor-parallel-size 4 \
  --gpu-memory-utilization 0.85
```

2. **多卡共享环境固定物理 KV 池字节数（跳过自动公式，仍跑试跑准备）**：

```bash
PYTORCH_NPU_ALLOC_CONF=expandable_segments:True vllm serve /models/Qwen3-8B \
  --tensor-parallel-size 4 \
  --kv-cache-memory-bytes 34359738368
```

若启用睡眠模式，须按 [sleep mode 分配器约束](sleep-mode.md#怎么开)配置，不可沿用 `expandable_segments:True`（上线前可用 [配置体检器](#/tools?tab=doctor) 预检，或按[内存与容量排障](inference-troubleshooting.md#内存与容量先分清在哪个时点装不下)分五个时点核查）。

## 分配器报错与 cgroup v2 现场排查

- **分配器语法与冲突报错**：配置值严格区分大小写（须写 `True / False`，写 `true` 会被拒收）；未知键报 `Unrecognized CachingAllocator option`；显式同传 `expandable_segments:True` 与非默认 `max_split_size_mb` 或 `garbage_collection_threshold` 会被底层分配器直接拒绝；虚拟地址预留能力检查失败报运行时错或回退告警时，先核对匹配的 `torch_npu`、CANN 与驱动版本，切勿误归因为 KV 块不够。
- **三类设备显存报错与日志单位陷阱**：`Free memory on device ... is less than desired GPU memory utilization` 表示启动快照空闲低于请求份额；`Error in memory profiling` 表示试跑前后空闲量异常（常因同卡其他进程突然释放显存扰乱测量）；CANN `EL0004: Failed to allocate memory.` 需联查 `dmesg`、cgroup 与设备 HBM 日志分流主/设备侧。另注意日志 `Loading model weights took ... GB` 在源码中除以 $2^{30}$，实际单位是 **GiB**，不可与十进制标称 `64 GB` 直接相减。
- **容器主机 cgroup v2 核查表**：

| cgroup v2 记录 | 用来回答什么 | 不能单独证明什么 |
| --- | --- | --- |
| `memory.current`、`memory.peak` | 本组及后代当前占用与记录期峰值 | 重启后的小值不能还原退出前峰值 |
| `memory.high`、`memory.max` | 回收节流边界与硬上限（同时读上层配置） | 本组未设上限不代表上层与整机无限 |
| `memory.events` / `memory.events.local` 的 `high / max / oom / oom_kill` 增量 | 分别指示回收节流、触及硬边界、接近分配失败与进程被 OOM 终止 | `high` 增加不等于 OOM；`memory.events` 默认含后代，`memory.events.local` 只计本组，计数归属，不代表起因一定在本组（挂载 `memory_localevents` 会改变 `memory.events` 范围） |
| `memory.stat` | 区分匿名内存、文件页缓存与内核占用 | 不可把模型文件大小简单相加当作完整占用 |

## 双侧容量与分配器排障核对

| 边界项 | 触发条件与精确约束（`v0.30.0` 主基线） | 表现与工程处置 |
| --- | --- | --- |
| **标称 `64.00 GiB` vs OS 可见 `60.96 GiB`** | `acl.rt.get_mem_info` 已扣除 `3.04 GiB` 底层系统预留，`total × u` 乘的是 `60.96 GiB` | 手工核算切勿从 `60.96 GiB` 二次扣预留，勿拿十进制 `64 GB` 减日志 `GiB` 权重 |
| **`non_torch` 跨卡跳变** | `TP=1` 约 `0.03 GiB`，扩至 `TP≥2 / EP / DP` 升至 `0.43 ~ 0.55 GiB` | 已由 `determine_available_memory` 自动扣除，规划时勿重复扣减 |
| **`VLLM_LOGGING_LEVEL=DEBUG` 热路径损耗** | `execute_model()` 每步读分配器计数并打日志，叠加图地址检查（`910B3` `TP=8` `TTFT +39.48%`） | 生产与压测保持 `INFO` 级别 |
| **`PYTORCH_NPU_ALLOC_CONF` 的最终值与预期不符** | 核对 `True / False` 大小写、冲突键和睡眠模式。RL 初始化移除设置后，平台仍可能重新注入 | 按启动顺序检查最终进程环境，再确认分配器实际采用的设置 |
| **UVA 双门禁与远端池归属** | 需 `pinned_mem_register:True` 且避开 `triton-ascend 3.2.1 / 3.2.2`；锁页区与 MemFabric 物理不在本卡 HBM | 不计入本卡 HBM 容量，跨总线访问按 PCIe / 互联带宽评估 |

## 对照源码

### 源码位置

- **四版本演进对照**：`v0.30.0` → `v0.32.0rc`（新增 `device_memory_utilization` 设备中性别名、`patch_uva.py` 上移至 `patch/worker/`）→ `v0.34.0`（`gpu_memory_utilization` 改为 `float | None`、显式 `kv_cache_memory_bytes` 分支叠加 `_scale_kv_cache_memory_for_multi_group` 多组缩放）→ `main` 的逐项变化见**上方版本切片**。
- **CANN 运行时与容器主机内存文档**：`aclrtGetMemInfo` 返回设备空闲与总字节（不支持 HBM 时转查 DDR）[S1]；`aclrtHostRegister` 映射主机地址给设备访问 [S2]；`MemFabric` 跨机内存映射实践 [S3]；CANN 9.2.0 驱动错误码 `EL0004`（`Memory_Allocation_Failure`）[S8]；Linux cgroup v2、Docker 退出码 137 / `docker kill` 与 Kubernetes 内存约束见 [S4][S5][S6]。
- **`torch_npu` 缓存分配器配置**：`PYTORCH_NPU_ALLOC_CONF` 键解析、大小写敏感及 `expandable_segments` 与 `max_split_size_mb` / `garbage_collection_threshold` 冲突拒启固定在 `torch_npu 8751b36d` [C7]。
- **`v0.30.0` 基线显存预算、试跑与平台注入**：`CacheConfig.gpu_memory_utilization`（默认 `0.92`）[C9]；上游 `mem_utils.py` 按 `after_profile - before_create` 计算 `non_torch_increase` [C10]；`NPUPlatform._set_pytorch_npu_alloc_env` 注入逻辑 [C11] 与强化学习模式主动清理 `_disable_expandable_segments` [C16]；`NPUWorker.determine_available_memory`（含 `torch_peak_increase` 图捕获前覆写与显式预算分支）、`DEBUG` 每步 `log_memory_stats` 及权重按 $2^{30}$ 报 GiB 见 [C12][C13][C14]；V2 路径 `is_uva_available()` 校验 `pinned_mem_register:True` 与 `triton-ascend` 版本见 [C15]。
- **真机实测、推导与待核边界**：`Ascend 910B3` 真机 `60.96 GiB` OS 可见基数（与标称 `64.00 GiB` 差 `3.04 GiB`）、`TP=1..8` / MoE `non_torch` 跳变（`0.03 → 0.43 ~ 0.55 GiB`）与 `DEBUG` 热路径 `TTFT` 对照见 [M17][M18]；单卡 `64 GiB` `Qwen3-8B`（`15.26 GiB` 权重、`2.74 GiB` 试跑、`40.88 GiB / 2,324` 可用块）为标准教学示意与公式推导算例 [D][A]。**待核边界**：`3.04 GiB` 底层预留在驱动、固件与页表间的子项占比无独立运行时计数器；两份 CANN 官方接口文档分别适用 `9.0.0-beta.1` 和 `9.1.0`，不构成已验证组合，`MemFabric` 现行支持仍须按部署版本核对 [I]。
