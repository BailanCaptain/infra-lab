---
id: kv-cache-cpu-offload
title: KV cache CPU offload：缓存在主机内存多存一份，用到时搬回显存
type: feature
legacyAnchors:
  放到-glm-双机主线没开它开了要搬多少: 配置约束与排错核对
  异构混合模型边界多缓存组抢占容量与旧版接口门槛glm-双机对照: 配置约束与排错核对
  异构五组缓存的主机卸载块数与多组限制: 配置约束与排错核对
  怎么开与核验要点: 开箱启动配方与核验要点
  常见误解: 配置约束与排错核对
  生产边界与防坑速查表: 配置约束与排错核对
summary: >-
  显存里的前缀被淘汰后，可以从主机内存搬回副本，省去重复计算。比较搬回与重算的时间，就能估出值得卸载的带宽门槛。
aliases:
  - KV Cache CPU Offload
  - CPU Offloading
  - KV cache CPU 卸载
  - OffloadingConnector
  - NPUOffloadingSpec
  - CPUOffloadingSpec
  - NPUTieringOffloadingSpec
  - num_cpu_blocks
  - blocks_per_chunk
  - cpu_bytes_to_use
  - offload_prompt_only
chapters:
  - '11'
sources:
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/kv_cache_cpu_offload.md#L1-L153'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/__init__.py#L61-L162'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/kv_offload/native/npu.py#L43-L164'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/kv_offload/native/cpu_npu.py#L117-L282'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/kv_offload/native/offloading_connector.py#L157-L356'
  - 'vllm@62d4bc3c:vllm/v1/kv_offload/cpu/spec.py#L99-L138'
  - 'vllm@62d4bc3c:vllm/v1/kv_offload/base.py#L779-L799'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/offloading/config.py#L104-L168'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/offloading/scheduler.py#L1359-L1423'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/offloading/scheduler.py#L1779-L2170'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/offloading/scheduler.py#L2531-L2570'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1574-L1593'
  - 'https://github.com/vllm-project/vllm-ascend/pull/13389'
  - 'vllm@62d4bc3c:docs/features/kv_offloading_usage.md#L54-L118'
  - 'vllm@62d4bc3c:vllm/config/vllm.py#L1078-L1106'
  - 'vllm@62d4bc3c:docs/features/kv_offloading_usage.md#L281-L322'
  - 'vllm@65ada0c4:vllm/distributed/kv_transfer/kv_connector/v1/offloading/scheduler.py#L336-L346'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: prefix-caching
    kind: builds-on
    note: 扩展可复用前缀的存储位置
  - to: prefix-caching
    kind: variant-of
    note: 在纯显存前缀缓存之上增设主机 DRAM 冷前缀备份层，构成显存+主机两级复用变体
  - to: paged-attention
    kind: builds-on
    note: 设备侧分页块按多页拼成主机段（chunk）做异步 DMA 双向搬运
  - to: kv-cache-spec
    kind: builds-on
    note: 根据实际页规格计算外存段容量
  - to: kv-cache
    kind: builds-on
    note: 备份和搬回的对象
  - to: memory-hierarchy-and-data-movement
    kind: builds-on
    note: 理解主机 DDR DRAM、锁页内存（Pinned Memory）与 PCIe DMA 搬运带宽上限，才能判断从主机搬回 KV 是否比重算更快
  - to: device-memory
    kind: builds-on
    note: 主机内存与设备显存分属两套独立容量预算，本页的主机卸载以该页划清的主机/设备内存边界为前提
  - to: recompute-cpu-offload
    kind: alternative-to
    note: 同样把 KV 存到主机，但在抢占那一刻只存被抢占的那条请求
contradicts: []
updated: '2026-12-28'
origin: gap
rawSources:
  - >-
    raw/sha256-23cdfe3485b3222b99f83e701316efbad544025e95db1e688ba0a608fadbc520.md
  - >-
    raw/sha256-4e31c5bc68937e83233626f9aa12b0e71bdba9c997807603260a065d74d00fe9.md
  - >-
    raw/sha256-780ecc1534f5818e25ca01abca8c7e7f85f4f5fa94425e785e489d71606c65f8.md
---

## 显存放不下的 KV cache，能先存到 CPU 内存吗？

并发请求增多或长上下文累积时，设备显存（NPU 自身的 HBM，高带宽内存）很快装不下所有历史 [KV cache](kv-cache.md)（键值缓存）。KV cache CPU offload（KV cache CPU 卸载）在宿主机内存（CPU 一侧的 DRAM，动态随机存取内存）里给算好的缓存多存一份冷备份：一旦显存里的那份被淘汰覆写，只要主机副本还在，下次遇到同一段开头时就把它搬回显存，省掉从头重算。标准注意力按位置保存每层的 K、V 张量，混合模型还可能包含线性注意力的递推状态与索引缓存。先看标准注意力整段存取的直观过程：

1. 请求 A 算完了一段提示词前缀，在显存里占了两页。开启 CPU offload 后，引擎顺手把这两页经 PCIe（主机与设备间的高速串行总线）复制一份到主机内存。
2. 显存吃紧，A 的这两页被收回并分配给新请求 C 覆写。显存里的旧内容没了，但主机里的那份还在。
3. 请求 B 带着相同的前缀身份入场（或者 A 自己被抢占后重新排队），只要主机副本仍有效，引擎就在显存分出新空页、异步搬回这段状态后继续算。前缀身份须同时匹配 token 编号、LoRA（低秩微调适配器）与多模态内容等，详见[前缀缓存](prefix-caching.md#哪些块能被共享)。

```wiki-diagram
file: kv-cache-cpu-offload
```

说「卸载到 CPU」，实际做的是**多存一份副本**：显存里的块照常读写、照常按显存缓存池的规则淘汰，主机里的块按主机预算另行管理。因此它**不会让显存池变大**，省下的是前缀被挤掉或请求被抢占后的重算。

## 为什么需要它：显存不够时，本来只能重算

**没有外部副本时，本地缓存一旦被覆写，后续再用只能重算。** 常见触发场景有两条：

- **公共前缀被挤掉。** [Prefix caching](prefix-caching.md)（前缀缓存）让开头相同的请求共用已有 KV 块，但池满时暂时空闲的旧块会被新请求拿走覆写，下一条同开头请求只好重算。
- **长请求被抢占。** 显存不足时，调度器收回运行队尾请求的 KV 块、清零已算进度；等它重新排队时，若本地与主机均无可用副本，只能重算全部历史。

主机 DRAM 与设备 HBM 是两套独立核算的内存预算（边界见[设备内存](device-memory.md)，DDR 经锁页内存与 **DMA**［直接内存访问，无需 CPU 逐字节搬运］跨越 PCIe 写入 HBM 的带宽落差见[存储层级与数据搬运](memory-hierarchy-and-data-movement.md)；也可以直接切到 [Atlas 800T A2 3D 整机主板拆解视角](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2) 对照后置双路 CPU + 32 槽 DDR 内存与下方 8 颗 NPU 模组 HBM 的物理跨度）。给 KV cache 加一层主机备份是否有价值，取决于一个核心不等式：**从主机搬回来必须比重算快**，同时要承担四项代价：

- **提前保存有拷贝开销。** 常规路径在凑满可保存段时即安排 D2H（设备到主机）复制，不等显存满；若某段存完后从未被复用，这趟传输就是净开销。
- **主机内存须预先划定。** 启动时按配置预算在主机划出固定缓冲；能锁页时使用**锁页内存（pinned memory）**（不会被操作系统换出到磁盘、设备 DMA 可直接访问）。预算设得过大会把宿主机挤到内存溢出（OOM）。
- **搬回至少多等一步。** H2D（主机到设备）搬回在后台流进行，请求先挂起等待，搬完回报后才能在下个调度步恢复计算，且拷贝会与在线计算争用内存与总线带宽。
- **显存池容量不变。** 在线可同时承载的活跃块数仍由设备显存决定，想压低单 token 显存占位应看 [KV cache 量化](kv-cache-quantization.md)。

## 搬回和重算，各花多少？

**搬回耗时 = 搬运字节数 ÷ 主机到设备有效带宽；重算耗时 = 恢复位置数 ÷ 每秒预填充（Prefill）速率。** 两者换算到同一时间尺度，就能求出盈亏平衡带宽：**每个位置的缓存字节 × 每秒能算的位置数**。

先用 [KV cache](kv-cache.md#存一份要多少从一个位置一层往上乘) 里的经典心算标尺（32 层、8 KV 头、128 维 BF16，每位置 `128 KiB`，`4,096` token 前缀共 `512 MiB`）代入示意参数：主机到设备有效带宽 `16 GiB/s`，单卡预填充速率 `16,384` token/s：

$$B_{\text{盈亏平衡}} = \text{每位置字节} \times \text{prefill 速率} = 128\text{ KiB} \times 16{,}384\text{ 位置/s} = 2\text{ GiB/s}$$

| 同一段 `4,096` 位置前缀（示意数） | 算式 | 结果 |
| --- | --- | --- |
| 搬运字节数（32 层参照标尺） | $4{,}096 \times 128\text{ KiB}$ | **512 MiB**（`Qwen3-8B` 36 层单卡为 **576 MiB**） |
| 主机搬回耗时（有效带宽 `16 GiB/s`） | $512\text{ MiB} \div 16\text{ GiB/s}$ | $0.03125\text{ s} =$ **31.25 ms** |
| 设备重算耗时（`16,384` 位置/s） | $4{,}096 \div 16{,}384$ | $0.25\text{ s} =$ **250 ms** |
| 搬回与重算持平所需带宽 | $128\text{ KiB} \times 16{,}384\text{ 位置/s}$ | **2 GiB/s**（`Qwen3-8B` 同速率下为 **2.25 GiB/s**） |

在这组示意数下，有效带宽只要高于 `2 GiB/s` 搬回就更省时；`16 GiB/s` 时搬回比重算快 `8` 倍。实际落到 `v0.34.0` 主基线模型 **`Qwen3-8B`**（36 层、8 KV 头、每位置 `144 KiB`，单卡）或 **`Qwen3-30B-A3B`**（48 层、4 KV 头、`TP=4`［张量并行，4 卡切分］每卡 `24 KiB/tok`），可直接套同一条公式核算。

```wiki-diagram
file: kv-cache-cpu-offload-cost
```

把上述盈亏推导落到生产决策时，还要补上三条修正：

- **长前缀更利于搬回。** 全注意力的历史打分开销随长度增长，长序列下实际预填充速率会下降，持平带宽随之降低；稀疏或线性注意力则须按目标长度的实测速率核算。
- **短前缀更偏向重算。** 搬回会让请求挂起至少一个调度步；几十个 token 的短开头顺手塞进本步重算往往比挂起等待更快。
- **有效带宽必须实测。** 传输流要和计算流、其他请求的 D2H 保存共抢总线与显存带宽，不能直接拿 PCIe 理论峰值代入；实现本身不做盈亏判定，只要主机有匹配段就发起搬回。

> **实测口径边界**：上表 `16 GiB/s` 有效带宽、`16,384` 位置/s 重算速率、`31.25 ms` vs `250 ms` 与 `2 GiB/s`（`Qwen3-8B` `2.25 GiB/s`）持平线均为**公式静态推导与教学示意**。**本机 KV CPU Offload（含锁页张量与共享 `mmap` 路径）的 PCIe 有效拷贝吞吐、DRAM 命中率与端到端 TTFT 收益暂无本站 `Ascend 910B3` 真机实测记录**，上线前须按目标机型与实际并发实测核定。

## 什么时候存，什么时候搬回？

**常规保存按「凑满可保存边界 + 策略放行」触发，与显存是否已满无关；请求入场时先查本地前缀池，再向主机查询可续接长度。**

这套机制在 vLLM 中由 `OffloadingConnector`（KV 连接器之一，负责在调度器与执行器之间协调跨层缓存搬运）驱动。**调度侧**复用上游 vLLM 逻辑，管哈希索引、淘汰策略与收发计划；**worker 侧**由 `vllm-ascend` 替换为 NPU 原生实现（`NPUOffloadingSpec` / `NPUTieringOffloadingSpec` + 昇腾流式拷贝 handler）。以请求 A 存、请求 B 取为例，一段缓存完整走过五步（第 1、3、4 步在调度侧，第 2、5 步在 worker 侧，分别对应[请求七站](request-journey.md)的第 2 站调度与第 4 站模型前向）：

1. **排入保存计划。** 每步调度结束后，调度侧根据请求 A 的「已算位置 + 本步计划计算位置」截断到允许范围（受 `req.num_tokens`、可选 `max_offload_tokens` 及默认 `offload_prompt_only = true` 限制，因此默认只存提示词、不存 decode 生成词；须显式设为 `false` 才会保存生成阶段凑满的段），筛去滑窗与无效占位块，再经主机管理器跳过已存在或未达阈值的段后，列出本步要存的完整段。
2. **等算完再拷。** worker 在专门的 D2H 传输流（**stream**，设备上按序执行的任务队列，与计算流并行）上先等待本步计算流写完事件，再把字节拷进主机内存。
3. **完成通知后登记可用。** 参与传输的 worker 汇总确认拷贝完毕，主机管理器才按「从开头到本段末尾的块哈希」把该段登记为可用；显存原页照旧归显存块池管理。
4. **进场时两级查找。** 请求 B 入场（已算位置为 `0`，新请求与被抢占重排请求均走此路）时，调度器先看显存前缀缓存命中多少，再问连接器主机里还能往后接上多少。
5. **分空页、挂起、搬回、恢复。** 若主机可续接，调度器在显存给 B 分好新空页，把 B 置为 `WAITING_FOR_REMOTE_KVS`（等待远端 KV 状态）挂起、本步排 `0` token；worker 在 H2D 流上把主机段拷进新页，全组回报完成后 B 回到就绪队列，从接上的位置继续算。

```wiki-diagram
file: kv-cache-cpu-offload-flow
```

**三个时刻不可混淆**：调度侧写进保存计划不代表算完；计算流写完源页才可读；参与传输的 worker 全部回报完成，主机副本才算真正可用（单张卡先拷完不代表整个并行执行组就绪）。

下面用算完的页与段直觉直接对照动态物理落位：缩小成一个 `2` 页 × 每页 `2` 位置、K/V 各 `2` 通道的完整段（位置 `p` 四个示意数 `[p, p+1, p+2, p+3]`）。请求 A 先在 NPU 显存页 `2, 7` 写好位置 `0–3` 并依次复制到主机槽 `0, 1`（收到整段保存完成通知才登记可用）；A 归还页 `2, 7` 后被新请求 C 迅速覆写；请求 B 带着相同前缀入场，命中主机槽 `0, 1` 后在显存另分空页 `9, 10` 挂起搬回，等加载完成通知到达后才从位置 `4` 恢复计算（此时主机槽原段仍保留）：

```wiki-scene
inference-mechanism:6
```

## 按多大的单位存：页和段

**常规路径下，设备显存按页（即 KV 块，见[KV 缓存规格](kv-cache-spec.md)）分配，主机内存按段（chunk）管理：一段覆盖序列上相邻的若干逻辑页，物理块号不必连续。** 沿用上面的 32 层示意模型，设一页 `16` 位置、每 `4` 页拼成一段（忽略对齐与元数据开销）：

| 主机缓冲与段容量核算（单 worker 示意） | 算式 | 结果 |
| --- | --- | --- |
| 一页大小 | $16 \times 128\text{ KiB}$ | **2 MiB** |
| 一段大小（`blocks_per_chunk = 4`） | $4 \times 2\text{ MiB}$ | **8 MiB**（`64` 位置） |
| `1 GiB` 主机缓冲可存段数 | $1{,}024\text{ MiB} \div 8\text{ MiB}$ | **128 段**（`8,192` 位置） |
| 算完 `70` 个位置的切分结果 | $64 + 6$ | **1 段**（`64` 位置）+ 剩 `6` 位置 |

在 `v0.34.0` 中，段大小默认 `blocks_per_chunk = 1`（即 `1` 块为 `1` 段），也可显式传入正整数 `blocks_per_chunk` 或按 token 数传 `block_size`（两者互斥；传 `block_size` 时须满足各缓存组设备块长一致且能被设备块长整除）。段大小是一组典型权衡：

- **段越大，管理项越少、单次 DMA 吞吐越高**，固定发起开销摊得更薄。
- **段越大，前缀命中越粗。** 若两条请求前 `100` 位置相同、每段 `64` 位置，只有第 1 段命中，后 `36` 位置仍须重算；而且必须从第 1 段起连续匹配。
- **按整段保存时，调度器不存不足一段的尾巴。** 默认 `offload_prompt_only = true` 时，`70` 位置 prompt 末尾的 `6` 位置不会靠后续 decode 凑成第 2 段；仅在满足「每段 `1` 块、各组块长一致、含 `align` 模式递推组且无 EAGLE（特征外推草稿树投机）/ DCP（解码上下文并行）」等特定边界时，才会启用新版部分尾状态存取路径。

主机缓冲填满后，默认按 **LRU（Least Recently Used，最近最少使用淘汰策略）** 腾空，也支持切换为 **ARC（Adaptive Replacement Cache，自适应兼顾新近度与访问频次的淘汰策略）**。

## 搬运在后台进行，计算什么时候要等？

**存（D2H）和取（H2D）分属不同传输队列，可与设备计算流并行重叠；但在写入、读取与复用源页三个关键点上必须严格同步。**

- **存（D2H）等计算写完。** 备份流必须等待计算流记录的写完事件后才能读源页，防止拷走未写完的半成品。
- **取（H2D）不堵计算流，但挂起本请求。** 正在搬回的请求留在 `WAITING_FOR_REMOTE_KVS`，不影响同批其他请求推进；必须等到参与拷贝的全部 worker 回报完成，才在下步恢复。
- **同方向串行排队，源页覆写前必等存完。** 同一方向的拷贝按事件依序提交；即使请求 A 已经结束并归还块号，只要 D2H 拷贝仍在途，任何新请求复用这批源页前都必须等待保存完成，避免新数据覆写未拷走的旧历史。

## 主机副本放在哪里，谁共享？

`v0.34.0` 提供两种由昇腾接管 worker 数据面的官方主机布局，下图把前面的三流异步时序与两种布局并在同一视图里对照：

```wiki-diagram
file: kv-cache-cpu-offload-fig-host-swap
```

| 路径与 Spec | 主机内存布局 | 容量预算与工程代价 |
| --- | --- | --- |
| **纯 CPU 层（`CPUOffloadingSpec` → `NPUOffloadingSpec`）** | 各 worker 私有主机张量缓冲，平台支持时申请锁页内存 | `cpu_bytes_to_use` 是**整个并行执行组（`PP`［流水线并行］`× TP × PCP`［预填充上下文并行］）的合计预算**，同机多 DP（数据并行）实例须各自相加，切勿按单卡重复放大 |
| **多层卸载（`TieringOffloadingSpec` → `NPUTieringOffloadingSpec`）** | worker、调度侧与次级存储（如文件系统）共同挂载 `SharedOffloadRegion`（多进程共享 `mmap` 内存映射区） | 除主机预算外还消耗磁盘空间与 I/O 带宽；共享 `mmap` 不等同于锁页张量带宽，须独立实测（`v0.34.0` 该路径显式拒绝 `store_threshold >= 2`） |
| **纯 MLA 单份主机去重特例** | 同节点纯 `TP > 1`（`PP = PCP = DCP = 1`）且单组精确 [MLA](mla.md)（多头潜在注意力）规格满足页字节校验时，多 rank 共用 `SharedOffloadRegion` 中单份潜向量 | 仅在通过全部布局校验时生效；异构多组混合模型不满足该去重条件 |

共享映射默认 `pin_shared_mmap=false`。运行时支持注册时，可显式设为 `true`，让 NPU 直接对锁页映射做批量传输。上游还提供对象存储和 P2P 次级层，部署前要单独核对后端依赖。

排查主机分配与带宽时，把三层概念拆开：**框架逻辑层的 KV 页与主机段**、**进程虚拟地址区（私有锁页张量或共享 `mmap`）**，以及 **Linux 内核物理页与锁页配额**（`4 KiB` 普通页、`HugeTLB` 静态大页、容器 `/dev/shm` 与 `memlock` 限制，详见[宿主机静态大页与锁页注册三要素](host-memory-and-hugepages.md#静态大页hugetlb怎样工作2-mib1-gib-与观测口径)）。同时，`OffloadingConnector` 与 [Engram 主机共享](deepseek-v4-1-flash.md#engram-为什么把另一笔内存账放到主机上)或外部 [KV Pool](kv-pool.md) 分属不同对象，容量须独立核算。

> **异构多组模型专项对照**：双机 `GLM-5.3-Flash`（5 个异构缓存组、12 层稀疏 MLA + 34 层 KDA）在历史绑定快照上的被抢占释放口径（`7.47–7.53 GiB` 池容量 ≠ 实际有效传输字节）与三道代码阻断点，已独立归档至 [GLM-5.3-Flash 分册五：本机分级卸载](glm-5-3-flash-pd-and-offload.md#本机分级卸载cpu-同步栅栏逐层节奏与稀疏卸载门槛)。

### 与同族卸载及外部 KV 缓存的分工边界

| 机制 / 方案 | 存储作用域与触发时机 | 与本页 `OffloadingConnector` 的核心区别 |
| --- | --- | --- |
| **本页（KV cache CPU offload）** | 本机 CPU DRAM（及可选本地次级存储）；算满前缀段即异步备份 | 整段挂起搬回、服务本实例内任意同前缀请求；不跨节点共享 |
| **[逐层搬入卸载](kv-cache-layerwise-offload.md)** | 逐层异步拉取命中 KV，用第 $L$ 层前向掩盖第 $L+1$ 层搬入 | 解决整趟搬回挂起等待过长的问题，以逐层流水替代整段等待 |
| **[稀疏 KV 卸载](kv-cache-sparse-offload.md)** | 长上下文 Decode 期按索引每步按需拉回热槽缺失的 `top-k` 行 | 服务超长单请求解码而非公共前缀复用，关注按行选槽补搬 |
| **[抢占 CPU 卸载](recompute-cpu-offload.md)（`PreemptOffloadConnector`）** | 本机 CPU DRAM；仅在请求被显存挤出抢占的瞬间暂存该条请求 | 专供单请求抢占恢复，不按内容哈希向其他同前缀请求共享 |
| **[LMCache](lmcache.md) / [UCM](ucm.md)** | 外部二级缓存（支持单机本地 DRAM/NVMe 分级，也可扩展为跨实例/跨节点共享池，`--kv-offloading-backend lmcache` 或独立连接器） | 单机可作为多级卸载替代，跨机可突破多副本孤岛；代价是引入外部组件部署与跨节点网络/运维开销 |

## 开箱启动配方与核验要点

在 `v0.34.0` 主基线上，开启本机 CPU 卸载有两条等价入口（底层均由 `vllm_ascend` 将上游 `CPUOffloadingSpec` / `TieringOffloadingSpec` 覆盖为昇腾原生 DMA 实现）：

1. **快捷参数入口（推荐起步）**：直接指定 `--kv-offloading-size`（单位 GiB，表示当前并行执行组的合计主机预算）与默认 `--kv-offloading-backend native`，引擎会自动展开为 `OffloadingConnector`、`kv_role: kv_both` 与对应的 `cpu_bytes_to_use`（若改为 `--kv-offloading-backend lmcache` 则切至外部 `LMCacheMPConnector`）：

```bash
export VLLM_USE_MODELSCOPE=True
vllm serve Qwen/Qwen3-8B \
  --gpu-memory-utilization 0.85 \
  --kv-offloading-size 8 \
  --kv-offloading-backend native
```

2. **细粒度 JSON 入口（定制段大小、淘汰策略或多层共享 `mmap`）**：需要调节 `blocks_per_chunk`、`eviction_policy`（`lru` / `arc`）、`offload_prompt_only` 或切换 `TieringOffloadingSpec` 时，显式传入 `--kv-transfer-config`：

```bash
export VLLM_USE_MODELSCOPE=True
vllm serve Qwen/Qwen3-8B \
  --gpu-memory-utilization 0.85 \
  --kv-transfer-config '{"kv_connector":"OffloadingConnector","kv_role":"kv_both","kv_connector_extra_config":{"spec_name":"CPUOffloadingSpec","cpu_bytes_to_use":8589934592,"blocks_per_chunk":1}}'
```

上线核验要点：
- **启动预算与锁页余量**：先核对宿主机 `free -h` 可用内存与容器 `ulimit -l` 锁页配额，确保同机所有 DP 实例的 `cpu_bytes_to_use` 之和留足系统余量；确认启动日志无 `cpu_bytes_to_use` 缺失或 `blocks_per_chunk`/`block_size` 冲突报错。
- **有效带宽与命中复核**：用带长公共系统提示词的并发压测，先刷满并驱逐显存前缀池，再重发同前缀请求，确认触发异步搬回而非全量重算，并按实测搬回耗时核算是否跨过盈亏平衡带宽。

## 配置约束与排错核对

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **`cpu_bytes_to_use` / `--kv-offloading-size` 预算误算** | 二者均表示当前并行执行组（`PP × TP × PCP`）**合计**主机预算；同机多 DP 实例各自独立消耗 | 按单卡乘以卡数叠加超限会触发宿主机 OOM；部署前按同机总 DP 实例数封顶 |
| **`blocks_per_chunk` 与 `block_size` 同传** | `kv_connector_extra_config` 中只能二选一（默认 `blocks_per_chunk = 1`），且传 `block_size` 须为设备块长整数倍且各组块长一致 | 同时传入或非整除在启动期直接抛 `ValueError` / 断言失败 |
| **旧版 `num_cpu_blocks` 写法照抄** | `v0.34.0` 原生 `OffloadingConnector` 使用字节预算 `cpu_bytes_to_use`，不再以 `num_cpu_blocks` 计段数 | 缺少 `cpu_bytes_to_use` 启动直接抛异常；切勿混抄旧指南字段 |
| **`TieringOffloadingSpec` 配 `store_threshold >= 2`** | 多层卸载共享 `mmap` 路径在 `v0.34.0` 显式禁止频率过滤阈值 `>= 2` | 启动抛 `ValueError`；需过滤低频前缀请用纯 CPU 路径或保持默认 |
| **有效带宽低于持平门槛或前缀零复用** | 无公共前缀的纯随机短输入，或 H2D 实测带宽低于「每位置字节 × Prefill 速率」 | 白付 D2H 拷贝与总线争用开销、端到端变慢；先实测有效拷贝带宽与前缀命中率再开 |
| **误开 `VLLM_USE_SIMPLE_KV_OFFLOAD` 或混用三类连接器** | 昇腾侧在 `v0.34.0` 已移除 `SimpleCPUOffloadConnector`（即使上游环境变量判断仍在）；`PreemptOffloadConnector` 专供抢占恢复 | 昇腾部署切勿开启 `VLLM_USE_SIMPLE_KV_OFFLOAD`，统一选 `OffloadingConnector`，并核对实际展开的连接器名 |

## 对照源码

### 源码位置

- **保存时机**。基线由 `_build_store_jobs` 组织常规写入，部分尾状态另走 `_build_partial_tail_store_jobs`[C10]。上游 `main` 才分出计算与交接两种触发器，只有 `supports_handoff` 为真才装入交接处理器[C17]。对象存储与 P2P 次级层在基线的上游指南中已有说明[S16]。
- **官方指南与昇腾原生实现（`v0.34.0`）**：昇腾 CPU-only 与多层共享 `mmap` 路径见昇腾指南[S1]，上游单层/多层配置参考见 `kv_offloading_usage.md`[S14]，原生重构背景见 PR #13389[S13]；昇腾注册表覆盖 `OffloadingConnector`、`CPUOffloadingSpec` 与 `TieringOffloadingSpec` 见 `kv_transfer/__init__.py`[C2]，Spec 定义与按页字节视图双流拷贝（`SingleDirectionNPUOffloadingHandler`）见 `native/npu.py`、`native/cpu_npu.py` 与 `native/offloading_connector.py`[C3][C4][C5]。
- **上游快捷参数、调度计划与挂起状态**：`--kv-offloading-size` 与 `--kv-offloading-backend` 自动展开为 `OffloadingConnector` 或 `LMCacheMPConnector` 见 `vllm/config/vllm.py`[C15]；执行组字节预算换算见 `vllm/v1/kv_offload/cpu/spec.py`[C6]；`offload_prompt_only` 默认 `True` 见 `base.py`[C7]；`blocks_per_chunk` 与 `block_size` 互斥校验见 `offloading/config.py`[C8]；入场外部查找与请求结束时未完源页保护见 `offloading/scheduler.py`[C9][C11]；请求挂起 `WAITING_FOR_REMOTE_KVS` 见 `scheduler.py`[C12]。
- **推导与实测边界**：`4,096` 位置前缀 `512 MiB / 16 GiB/s = 31.25 ms`、重算 `250 ms`、持平 `2 GiB/s`（`Qwen3-8B` 为 `576 MiB` / `2.25 GiB/s`）及 `1 GiB` 存 `128` 段均为公式静态推导[D]，`16 GiB/s` 与 `16,384` 位置/s 及交互场景 `2` 页示例为教学设定[A]。实测边界：本机 KV CPU Offload（含 `NPUOffloadingSpec` 锁页张量与 `NPUTieringOffloadingSpec` 共享 `mmap` 次级层）的实测 PCIe H2D/D2H 有效带宽、DRAM 命中率与端到端 TTFT 收益暂无本站 `Ascend 910B3` 真机实测记录，须按目标机型实测核定[I]。
