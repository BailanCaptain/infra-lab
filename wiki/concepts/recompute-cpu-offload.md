---
id: recompute-cpu-offload
title: Recompute CPU Offload：D 节点被抢占的请求，KV 先存主机、排回来再搬回
type: feature
legacyAnchors:
  常见误解: 抢占时能否保存整条请求
  生产边界与防坑速查表: 怎样核对卸载连接器与主机容量
  放到-glm-双机主线不启用它: 混合状态与多缓存组边界
  复杂异构实战对照glm-双机为何未启用与预算对照: 混合状态与多缓存组边界
  1p1d-改造预算核算每卡-127-个主机块与混合状态边界: 混合状态与多缓存组边界
  1p1d-预算与混合状态推演每卡-127-个可用主机块与尾部槽位: 混合状态与多缓存组边界
summary: >-
  Recompute CPU Offload（v0.30.0 起连接器名为 PreemptOffloadConnector）与 RecomputeScheduler 配合工作在 PD 分离 D 节点：续块失败抢占请求前，把该请求全部 KV 块同步拷往宿主机锁页 DRAM 暂存，排回来时同步搬回显存免重算恢复；主机装不下时按普通路径退回 P 重算（细粒度 TP>1 例外中止）。
aliases:
  - Recompute CPU Offload
  - Preempt Offload
  - RecomputeCPUOffloadConnector
  - PreemptOffloadConnector
  - PreemptOffloadConnectorV1
  - AscendMultiConnector
  - 抢占卸载
  - 抢占换出
  - D2H 抢占卸载
  - 抢占暂存主机
  - 换出换回
  - enable_offload_prefix_caching
  - cpu_bytes_to_use_per_rank
  - offload_host_memory_ratio
chapters:
  - '11'
  - '12'
sources:
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/preempt_offload_connector.md#L1-L269'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/kv_offload/preempt_offload/preempt_offload_connector.py#L41-L115'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/kv_offload/preempt_offload/manager.py#L70-L120'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/kv_offload/preempt_offload/manager.py#L280-L375'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/kv_offload/preempt_offload/manager.py#L440-L545'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/kv_offload/preempt_offload/worker.py#L73-L140'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/kv_offload/preempt_offload/worker.py#L325-L451'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/model_runner.py#L615-L630'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/ascend_multi_connector.py#L21-L65'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/ascend_multi_connector.py#L225-L245'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/__init__.py#L120-L135'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1725-L1740'
  - 'vllm@ced6857a:vllm/v1/core/block_pool.py#L163-L200'
  - 'vllm@ced6857a:vllm/config/parallel.py#L585-L600'
  - 'https://github.com/vllm-project/vllm-ascend/pull/16510'
  - 'https://github.com/vllm-project/vllm-ascend/issues/10820'
  - 'raw:sha256-26389ffc630503f01c6fc277dd6907472e173d67a567586c2d95ac9da48d27d5.md#L1-L1079'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: recompute-scheduler
    kind: builds-on
    note: 调度器选择保存恢复、退回 P 或细粒度 TP 下直接中止
  - to: block-table
    kind: builds-on
    note: 块映射决定需要保存和回填的物理位置
  - to: recompute-scheduler
    kind: alternative-to
    note: 相比直接发 recomputed 帧退回 P 重做整段 prefill，本连接器用本机主机内存与两趟同步拷贝换取免重算恢复
  - to: kv-cache-cpu-offload
    kind: alternative-to
    note: 同样把 KV 放到主机，但那边算满一段就备份、给开头相同的请求用；这边只在抢占那一刻替这一条存
  - to: kv-cache-sparse-offload
    kind: alternative-to
    note: 稀疏卸载把主 attention 完整历史常驻主机以换设备容量；抢占卸载不扩大设备块池，只在抢占瞬间暂存该条全部块以省重算（两者启动互斥）
  - to: kv-pool
    kind: alternative-to
    note: 池按内容指纹存前缀段，谁的开头对上谁能取；换出只存被抢占的这一条，只有它恢复时取回
contradicts: []
updated: '2026-12-03'
origin: gap
rawSources:
  - >-
    raw/sha256-1e794e990136905112a83049f1007774f9cee13b69f4a33fb7f515c0974f52db.md
  - >-
    raw/sha256-26389ffc630503f01c6fc277dd6907472e173d67a567586c2d95ac9da48d27d5.md
  - >-
    raw/sha256-a9b25563333733dc7bd3f6f184c3c76d0afb167dab7d4928730d72748d732a82.md
---

## 被抢占的请求，KV 能不能先存到主机、回来再搬回？

预填和解码分开部署后，解码端（D）可能在生成途中用完显存块。若把让出显存的请求先存到主机内存，等有空位再搬回，就能继续生成，省去整段历史重算。

`PreemptOffloadConnector`（实现类 `PreemptOffloadConnectorV1`）负责这两次同步搬运。若主机放不下，[RecomputeScheduler](recompute-scheduler.md) 在普通路径把请求退回预填端（P）。细粒度 TP 实际分片大于 `1` 时，保存失败会中止该请求。

它本质上是**用宿主机内存与两趟同步拷贝停顿换取免重算**：启动时预先划出锁页内存，换出（**D2H**，设备显存到宿主机内存）和换回（**H2D**，宿主机内存到设备显存）各搬一趟，且两趟都是同步的——搬完之前，该卡这一步里的其他在线请求也得跟着停等。

先把几个相邻概念划清界限：

- **抢占（Preemption）**：显存块不够续借时，调度器收回一条在跑请求的全部块并把它退回等待队列（见[KV 块分配](vllm-kv-block-allocation.md#池子不够时宁可抢占也不借一半)）。
- **[RecomputeScheduler](recompute-scheduler.md)**：D 节点专用调度器；抢占前先问本连接器能不能存，两者必须配对开启。
- **[KV cache CPU offload](kv-cache-cpu-offload.md)**（主机前缀备份）：算满前缀段就后台备份、供开头相同的其他请求复用；而本页**只在抢占那一刻、只替被抢占的这一条请求存全部块**（包括已生成的尾部与未写满末块）。

用一个小算例直观对比「换出换回」与「退回重算」两条恢复路线（教学示意：每块 `4` 个位置，请求 A 已算 `9` 个位置、占 `3` 块，第 `3` 块仅用 `1` 格，且无可复用前缀缓存）：

```wiki-diagram
file: recompute-cpu-offload
```

- **上方（换出换回）**：调度器把 A 的 `3` 个显存块号还回池子并登记换出；池子可以立刻把块号分给新请求 C，但 worker 必须赶在清零或覆写 C 之前先把 A 的旧内容同步拷到主机。之后 A 排回来时，调度器分给它 `3` 个新空块（块号不必与原先相同），本步先同步搬回，下一步 A 从第 `10` 个位置直接续算并释放主机块。
- **下方（退回 P 重算）**：主机存不下整条、未配本连接器或请求尚无已算位置时，D 释放 `3` 块并发出 `recomputed` 标记，由代理退回 P 整段重算再重新交接（细粒度 TP `> 1` 时直接中止）。

## 为什么需要它，又要付什么？

**D 节点的每步位置预算很紧（见[为什么 D 不适合本机重算](recompute-scheduler.md#为什么-d-节点不自己重算退回-p-又要付什么)），被抢占请求的 KV 明明已经算好，只是显存暂时装不下；暂存宿主机 DRAM（动态随机存取内存）可以保住这部分计算成果，但要承担四笔明确代价。**

1. **宿主机锁页内存常驻占用**：启动时按配置一次性分配 `pin_memory=True` 的锁页张量（不会被操作系统换出到磁盘，以提升 **PCIe** 主机与计算卡总线传输效率），无论是否发生抢占都一直占着物理内存（大页与 `memlock` 锁页配额机制见[宿主机内存与大页](host-memory-and-hugepages.md)）。
2. **两趟搬运均同步阻塞整步**：存发生在抢占当步的前向之前，取发生在排回当步的前向之前。每趟都先等卡上已排队计算做完，再逐块逐张量发起拷贝并等齐完成；D 节点同一步的其他在线请求都会跟着停等。
3. **全有或全无**：一条请求要么全部已算块一起存下，要么一块不存；主机剩余空闲块少哪怕 `1` 块，整条拒存走失败分支。
4. **不扩大显存块池**：显存里能同时在跑的块数不变，它省下的是重算，而非在线显存容量。

## 一次换出、换回怎样走完？

**职责一分为二：调度侧（调度器进程）负责分配并记录「显存块 ↔ 主机块」映射，worker 侧（各计算卡进程）负责真正拷字节。** 沿用请求 A（`9` 位置、`3` 块），假设 D 实例采用 `TP = 2`（两张卡各持 A 的 `3` 块、块号相同）：

1. **检查容量并记录块号（调度侧）**：`RecomputeScheduler` 续块失败挑中 A，交出块号和已算位置数 `9`。连接器算出需 `3` 块，若主机空闲块不足打告警返回 `False`；够用则划出 `3` 个主机块，记下映射并把 A 标为「保存中、未就绪」，返回 `True`。调度器随即收回 A 的显存块号、清零进度、排回 `waiting` 队首。
2. **抢先同步 D2H（worker 侧）**：由于调度器在同一步里就可能把刚还回的块号分给请求 C，每张卡的 `ModelRunner` 在 `_update_states()` 清零旧块和前向写入之前，先调用 `handle_preemptions()` 把 A 的 `3` 块同步拷到主机。
3. **跨卡集齐屏障**：每张卡拷完上报完成事件；调度侧凑满实例内所有卡（`world_size = 2`）的报告后，才把 A 从「保存中」翻为「可恢复」。若 A 在集齐前被取消，主机块也要等拷贝报完才回收。
4. **排回查询**：调度器再次轮到 A 时询问连接器能恢复多少位置——尚未集齐时返回 `(None, False)` 让调度器本步跳过（不能返回 `0`，否则 A 会被当成新请求从头重算）；已可恢复时返回 $\min(\text{存下已算数}, \text{当前总长}) - \text{本地已算} = 9$。
5. **借块并同步 H2D**：调度器给 A 分 `3` 个新显存块，将其挂起为 `WAITING_FOR_REMOTE_KVS` 且本步不排计算；前向开始前，各卡同步把 `3` 块从主机拷回显存并在步末上报 `finished_recving`。
6. **下一步续算**：调度器收到完成报告后解除挂起、恢复进度为 `9`，A 从第 `10` 个位置续算并归还主机块（若恢复进度恰好等于总长，按上游规则退回 `1` 位留作末词采样，见[RecomputeScheduler 机制](recompute-scheduler.md#本调度器在上游之上改了哪几处)）。

下图以 `TP = 2` 用四条泳道画清「D2H 先完 C 才覆写、双卡集齐 A 才恢复」的同步屏障，并在下半幅按比例展示扣除 `1` 个占位 `null_block` 后为何装不下第 `2` 条长请求：

```wiki-diagram
file: recompute-specimen-swap
```

读图时务必区分三个不同时刻：**「接受保存」**只是调度侧预留主机块号，字节尚未拷出；**「拷贝完成」**是各卡同步搬完并跨卡集齐报告；**「回到可调度态」**要等 H2D 完成报告在步末送回后、到下一步才解除挂起参与预算竞争。此外，在 `AscendMultiConnector` 同时挂载 PD 传输与本连接器时，已被保存的请求会**无视子连接器声明顺序**优先查本连接器，确保未写满的尾块也能被完整带回。

## 存哪些块，主机要留多少？

**搬运单位就是显存块：一条请求已算位置覆盖到的每一块都整块拷走，最后一块没写满也整块拷，但恢复时仍只把原已算位置当作有效进度。** 以请求 A（`9` 位置、块长 `4`）为例，需存 $\lceil 9 \div 4 \rceil = 3$ 块。

单块字节等于该块号在所有缓存张量里占用的空间之和：

- **通用示意口径**（每位置 `32` 层共 `128 KiB`、块长 `4`）：每块 `512 KiB`，A 的 `3` 块共 `1.5 MiB`（存、取各搬 `1.5 MiB`）。
- **`v0.30.0` 标准模型 `Qwen3-8B`**（`36` 层 GQA、`8` 个 KV 头、头宽 `128`、BF16 每数 `2 B`，默认块长 `128`）：每位置 `144 KiB`，单卡 `TP=1` 一块为 **`18 MiB`**，`TP=4` 每卡一块为 **`4.5 MiB`**。一条生成到 `4,096` 位置（`32` 块）的请求被抢占时，`TP=4` 每卡同步拷出 `144 MiB`，排回来再同步拷回 `144 MiB`。

**`v0.30.0` 宿主机内存预算按三级优先级解析：**

1. **`cpu_bytes_to_use_per_rank`（推荐，最高优先级）**：直接指定每张卡在主机侧预留的字节数。
2. **`cpu_bytes_to_use`（整实例总预算）**：按模型并行实例内卡数 `world_size = TP × PP × PCP`（张量并行 × 流水线并行 × 预填充上下文并行，**不含 DP 数据并行**）平分。
3. **`offload_host_memory_ratio`（默认 `1`，前两项都不写时生效）**：主机块数 = `max(1, int(ratio × 显存块数))`。保持默认 `1` 相当于把整张卡的显存 KV 池在宿主机内存上原样再锁一份。

**核算整机总内存时，必须把每卡预算乘上本机实际运行的工作进程（worker）总数**（本连接器每个 worker 各自建一份独立锁页张量，多个 DP 组之间不共享同一张主机表）。例如同机跑 `2` 个 `DP` 组、每组 `TP=8`（共 `16` 个 worker），若每组 `cpu_bytes_to_use = 16 GiB`，每卡分到 `2 GiB`，整机锁页占用达 **`32 GiB`**（再额外计入权重与运行期内存）。

同时切记扣除 **`1` 个永久占位的 `null_block`**（主机协调器复用上游 `BlockPool`）。以每卡分配 `8 GiB`、每块 `512 KiB`（`4` 位置示意）且无主机前缀共享为例：

$$B_{\text{usable}} = \left\lfloor \frac{8\text{ GiB}}{4 \times 128\text{ KiB}} \right\rfloor - 1 = 16{,}384 - 1 = 16{,}383\text{ 块}$$

| 单卡 `8 GiB` 主机池容量核算（示意，每块 `4` 位置） | 算式 | 结果 |
| --- | --- | --- |
| 主机总块数（每块 `512 KiB`） | $8\text{ GiB} \div 512\text{ KiB}$ | **`16,384` 块** |
| 普通请求可借块数（扣 `1` 个 `null_block`） | $16{,}384 - 1$ | **`16,383` 块**（装 `65,532` 位置） |
| 单条 `32,768` 位置请求所需块数 | $32{,}768 \div 4$ | **`8,192` 块** |
| 同时可暂存完整条数 | $\lfloor 16{,}383 \div 8{,}192 \rfloor$ | **仅 `1` 条**（余 `8,191` 块，第 `2` 条整条拒存） |

## 搬运与重算之间的成本

**换出换回把字节同步搬两趟（D2H + H2D），每趟都停住 D 节点一整步；退回 P 重算不占宿主机内存，但要重跑整段 Prefill 并付代理重投、再次排队与再次交接的成本。**

沿用[CPU 卸载页的示意基准](kv-cache-cpu-offload.md#搬回和重算各花多少)（每位置 `128 KiB`、有效拷贝带宽 `16 GiB/s`、固定 Prefill 速度 `16,384` 位/s，未计排队与跨机交接固定开销）。因为换出与换回按**整块**拷贝（未写满的末块同样按完整块搬运），实际搬运槽位数须向上对齐到块长 $b$ 的整数倍 $\lceil N / b \rceil \cdot b$：

$$t_{\text{swap}} = \frac{2 \times \lceil N / b \rceil \cdot b \times 128\text{ KiB}}{16\text{ GiB/s}}, \qquad t_{\text{recompute}} = \frac{N}{16{,}384\text{ token/s}}$$

| 序列长度 $N$（示意，整块对齐 $b \mid N$） | 换出 + 换回（两趟同步拷贝） | 重算时间（固定速度估算） | D 单次同步停顿 |
| --- | --- | --- | --- |
| **`256` 位置**（`32 MiB`/趟） | **`3.9 ms`** | `15.6 ms` | 约 `2 ms` |
| **`4,096` 位置**（`512 MiB`/趟） | **`62.5 ms`** | `250 ms` | 约 **`31 ms`** |
| **`32,768` 位置**（`4 GiB`/趟） | **`500 ms`** | `2,000 ms` | 约 **`250 ms`** |

```wiki-diagram
file: recompute-cpu-offload-fig-cost-comparison
```

由于存、取要搬两趟，整块对齐时的**两趟持平有效带宽是单趟 CPU 前缀备份的两倍**：$2 \times 128\text{ KiB} \times 16{,}384\text{ 位/s} = \mathbf{4\text{ GiB/s}}$；若请求长度不是块长整数倍，未满末块的整块补齐还会抬高实际搬运量与持平带宽（例如 $N = 9, b = 4$ 时须搬 $\lceil 9/4 \rceil \times 4 = 12$ 个槽位，两趟合计 `3 MiB` 而非 `2.25 MiB`，持平有效带宽升至 $4 \times (12/9) \approx \mathbf{5.33\text{ GiB/s}}$）。当前实现按块、按张量逐个发起 `copy_`，未做昇腾专用批量加速，因此必须用实测有效带宽对照持平点，不能把 PCIe 理论标称带宽直接代入；且实现本身不做时延择优——只要主机块够就存。

## 和 KV cache CPU offload、KV Pool 有什么不同？

**三者都把 KV 放到显存之外，核心区别在存什么、按多大粒度与谁能取回：**

| 维度 | 抢占换出（本页） | [KV cache CPU offload](kv-cache-cpu-offload.md) | [KV Pool](kv-pool.md) |
| --- | --- | --- | --- |
| **存什么** | 被抢占那条请求已算位置覆盖的全部块（含已生成段与未满末块） | 算满的前缀段（默认只存提示词部分） | 写满的前缀段，按内容指纹登记 |
| **粒度与时机** | 按块；抢占那一刻全有或全无 | 按段；算满一段即存 | 按段；每写满一段即存 |
| **存放与共享** | 本机锁页内存；仅服务被抢占请求自身（实验性共用开关默认关） | 本机主机内存；本实例相同前缀复用 | 跨实例共享池；接入同池的兼容实例 |
| **搬运方式** | 存、取两趟均同步阻塞当步前向 | 后台传输流，同步其他请求照常执行 | 见 [KV Pool 搬运链](kv-pool.md#查到以后分配搬运使用写回) |

如果仅靠主机前缀备份或 KV Pool 兜底，被抢占请求退回重排时已算进度清零，最多只补回提示词整段，Decode 已经生成的那段照样重算；抢占换出把整条请求当时的全部状态完整带回，且默认不依赖前缀一致。

若显式开启实验性开关 `enable_offload_prefix_caching=True` 且显存侧同时开启[前缀缓存（prefix caching）](prefix-caching.md)，主机池对**已写满且带内容哈希的普通块**支持跨被抢占请求去重共用（未写满末块、环形缓存与线性递推状态块始终私有）。

## 混合状态与多缓存组边界

**在包含多缓存组的异构混合模型（如 [线性注意力](linear-attention.md) + 滑窗注意力 + 投机解码）上，`PreemptOffloadConnector` 按缓存组分别处理三类特殊状态，而不是一刀切按位置数截取：**

- **滑窗与固定环形缓存**：分页滑窗中窗口外的空块号保留对齐、仅拷有效块；固定大小环形缓存每请求持单个私有块、不参与前缀哈希共享、恢复回第 `0` 格。
- **线性递推与因果卷积状态**：递推状态组只存最后 `1 + 草稿数` 块，恢复时按已接受草稿边界挑选递推状态块，并按源偏移校正因果卷积历史窗口（例如总宽 `5` 行含 `2` 行草稿工作区、取 `3` 行因果历史且源偏移 `1` 时，把主机第 `1–3` 行拷至设备第 `0–2` 行）。
- **与稀疏卸载互斥**：本连接器在启动期明确与 [KV cache 稀疏卸载](kv-cache-sparse-offload.md) 互斥。

关于双机 16 卡 `GLM-5.3-Flash`（历史默认 `8 GiB` 实例预算在 `TP=8` 下每卡 `1 GiB` 仅得 `127` 个可借块，刚好勉强存 `1` 条 `67K` 长请求，第 `2` 条穿透回退 P）的完整算例，请直接查阅[GLM-5.3-Flash 分册五：重算抢占与水位路由约束](glm-5-3-flash-pd-and-offload.md#重算抢占与水位路由在双机混合模型下的约束)。

## 抢占时能否保存整条请求

沿用请求 A 的例子，主机即使只差一块也会拒绝保存。请求还没有算出任何位置时同样不能保存。真正发生换出和换回时，D2H 与 H2D 都是同步拷贝，同一 worker 上的其他请求也要等。持续在后台备份可复用前缀的场景见 [KV cache CPU offload](kv-cache-cpu-offload.md)。

## 怎样核对卸载连接器与主机容量

先确认 `RecomputeScheduler` 会调用 `update_state_before_preempt`，否则即使分配了锁页内存也用不上。`cpu_bytes_to_use` 按 `parallel_config.world_size`（`TP × PP × PCP`）平分，不含 DP。若已算好每卡容量，可直接指定 `cpu_bytes_to_use_per_rank`。

| 症状 / 高频踩坑 | 真实根因与边界条件（`v0.30.0` 主基线） | 排查顺序与工程处置 |
| --- | --- | --- |
| **启动报找不到旧连接器名** | `v0.30.0` 起已更名为 `PreemptOffloadConnector`（实现类 `PreemptOffloadConnectorV1`），旧名 `RecomputeCPUOffloadConnector` 已退役 | 将 `--kv-transfer-config` 中的连接器名改为 `PreemptOffloadConnector` |
| **宿主机内存瞬间翻倍甚至触发系统 OOM Killer** | 两个字节参数都不写时，默认 `offload_host_memory_ratio = 1`，每个 worker 在主机锁出与整张卡显存 KV 池等大的锁页张量（且多 DP 组不共享） | 显式设置 `cpu_bytes_to_use_per_rank` 或调小 `offload_host_memory_ratio`，并按本机 worker 总数核算宿主机物理内存与 `memlock` 限额 |
| **启动断言失败（PCP 或 DCP 大于 1）** | `v0.30.0` 在 `manager.py` 构造期硬断言 `dcp_world_size == 1 and pcp_world_size == 1` | `v0.30.0` 下关闭上下文并行，或升级至 `v0.32.0rc+` 解除该限制 |
| **设了字节预算但把 `offload_host_memory_ratio` 写 0 仍报错** | 校验先检查 `ratio` 必须为正有限数，即使已配置更高优先级的字节参数也不能用 `0` 或负数“关闭比例” | 省略 `offload_host_memory_ratio` 或保持正数，勿填 `0` |
| **启动报与 Sparse KV offload 冲突** | `AscendConfig` 显式禁止 `PreemptOffloadConnector` 与稀疏 KV 卸载同开 | 按场景二选一：要扩大有效池选稀疏卸载，要保抢占免重算选本连接器 |
| **Qwen3.5 开异步调度出现异常** | 官方指南注明 `v0.30.0` 周期下 Qwen3.5 搭配异步调度尚未完全验证支持 | 对受影响模型临时关闭异步调度，并对照同一 request ID 追踪保存与 `finished_recving` 日志 |

## 对照源码

### 怎么开与验证入口

仅在 D 节点配置。下例两端均为 TP1、DP1，请按实际拓扑替换。`MultiConnector`（昇腾注册为 `AscendMultiConnector`）组合 PD 传输和抢占卸载，并启用 `recompute_scheduler_enable`[S1][C10]。

```bash
--additional-config '{"scheduler_config":{"recompute_scheduler_enable":true}}' \
--kv-transfer-config '{
  "kv_connector": "MultiConnector", "kv_role": "kv_consumer",
  "kv_connector_extra_config": {"connectors": [
    {"kv_connector": "MooncakeConnectorV1", "kv_role": "kv_consumer",
     "kv_connector_extra_config": {"prefill":{"tp_size":1,"dp_size":1},"decode":{"tp_size":1,"dp_size":1}}},
    {"kv_connector": "PreemptOffloadConnector", "kv_role": "kv_consumer",
     "kv_connector_extra_config": {"cpu_bytes_to_use_per_rank": 17179869184}}
  ]}}'
```

排查日志时，按同一 `request_id` 串联三步：调度侧记录创建（`Created preempt offload state`）→ 跨卡集齐报告 → 搬回映射与 `finished_recving` 完成信号[S1]。

### 源码位置与口径边界

- **入口、预算优先级与校验（`v0.30.0`）**：`PreemptOffloadConnectorV1`、三级预算解析与 `enable_offload_prefix_caching` 校验见 `preempt_offload_connector.py`[C2]；注册入口与稀疏卸载互斥见 `kv_transfer/__init__.py`[C11] 与 `ascend_config.py`[C12]；更名与设计背景见 PR `#16510` 与 RFC `#10820`[S15][S16]；离线快照见[S17]。
- **调度侧管理、块数与混合状态**：`DCP=1 / PCP=1` 断言、主机块数公式、全有或全无、环形单私有块、Mamba 尾块、跨卡集齐与卷积偏移均位于 `preempt_offload/manager.py`[C3][C4][C5]；上游 `null_block` 与 `world_size` 定义见 `block_pool.py`[C13] 与 `parallel.py`[C14]。
- **worker 侧同步搬运与执行器钩子**：锁页张量分配、`handle_preemptions`、`start_load_kv`、逐块同步 `_submit_transfer` 与卷积校正位于 `preempt_offload/worker.py`[C6][C7]；`ModelRunner` 调用点见 `model_runner_v1.py` 与 `v2/model_runner.py`[C8]；多连接器恢复优先见 `ascend_multi_connector.py`[C9]。
- **口径与待核项**：`4` 位/块、`16 GiB/s` / `16,384` 位/s 及 `5` 行卷积窗口为教学设定[A]；`Qwen3-8B` 单块 `18 MiB`（`TP=4` 每卡 `4.5 MiB`、`4K` 搬 `144 MiB`）、`16,383` 可借块与 `4 GiB/s` 持平带宽由源码和模型公式静态推出[D]；同一步内其他请求同步停等由 `event.synchronize()` 推理得出[I]。待核：逐块同步 `copy_` 在不同 NPU 机型上的实测有效 PCIe 带宽与异构混合模型端到端恢复精度须实机验证。
