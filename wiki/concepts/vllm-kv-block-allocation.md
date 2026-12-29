---
id: vllm-kv-block-allocation
title: KV 块分配：块从池里借出、共享、归还
type: concept
summary: >-
  启动时切好的 KV 块由 BlockPool 管理：请求需要新空间时从空闲队头借块（ref_cnt 0 → 1），前缀命中的满块通过 touch
  加计数共享；归还时带哈希的缓存块排回队尾保护前缀，无哈希或未开缓存的块插回队头优先重用。先以 Qwen3-8B（TP1、BF16，128 tok/块、18
  MiB/块）走通单组流程，再拆解多缓存组共用同池的滑窗回收与抢占边界。
legacyAnchors:
  放到-glm-双机r1-从借块到还块: 多缓存组共用同池滑窗线性状态与跨组协同
  kda-组和尾状态组借法和普通注意力不同: 多缓存组共用同池滑窗线性状态与跨组协同
  decode-每一步full-组和-kda-组多数步不借尾状态组边借边还: 多缓存组共用同池滑窗线性状态与跨组协同
  结束1617-块一次还清: 标准主干走读qwen3-8b-单池单组的借块共享与归还
  常见误解: 池子不够时宁可抢占也不借一半
  生产边界与防坑速查表: 块池容量与抢占排查边界核对
aliases:
  - BlockPool
  - KVCacheManager
  - allocate_slots
  - get_new_blocks
  - free_blocks
  - touch
  - null_block
  - null block
  - free block queue
  - 块池
  - 块分配
  - 缓存块分配
  - 空闲块队列
  - 引用计数
  - ref_cnt
  - 块归还
  - 块驱逐
  - 抢占回收
  - FreeKVCacheBlockQueue
  - Hybrid KV Cache Groups
  - LRU 驱逐
chapters:
  - '11'
order: 10
sources:
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'vllm@62d4bc3c:docs/design/hybrid_kv_cache_manager.md#L1-L250'
  - 'vllm@62d4bc3c:docs/design/prefix_caching.md#L1-L236'
  - 'raw:sha256-5880dc1d5cd47e1b03bbc8cfcc475c3f7a3a19d00400145d91c88cf91632eba6.md#L1-L1185'
  - 'vllm@62d4bc3c:vllm/v1/core/block_pool.py#L107-L169'
  - 'vllm@62d4bc3c:vllm/v1/core/block_pool.py#L681-L725'
  - 'vllm@62d4bc3c:vllm/v1/core/block_pool.py#L774-L844'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_coordinator.py#L89-L208'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_coordinator.py#L387-L412'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_manager.py#L291-L349'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_manager.py#L401-L479'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_manager.py#L539-L673'
  - 'vllm@62d4bc3c:vllm/v1/core/single_type_kv_cache_manager.py#L593-L607'
  - 'vllm@62d4bc3c:vllm/v1/core/single_type_kv_cache_manager.py#L847-L932'
  - 'vllm@62d4bc3c:vllm/v1/core/single_type_kv_cache_manager.py#L951-L1027'
  - 'vllm@62d4bc3c:vllm/v1/core/single_type_kv_cache_manager.py#L1433-L1508'
  - 'vllm@62d4bc3c:vllm/v1/core/single_type_kv_cache_manager.py#L1983-L2140'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_utils.py#L254-L461'
  - 'vllm@62d4bc3c:vllm/v1/kv_cache_interface.py#L630-L650'
  - 'vllm@62d4bc3c:vllm/v1/kv_cache_interface.py#L1693-L1695'
  - 'vllm@62d4bc3c:vllm/config/model.py#L2316-L2335'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L890-L1010'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1853-L1894'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1555-L1595'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_mamba_manager.py#L48-L94'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L1318-L1335'
  - 'vllm@62d4bc3c:vllm/v1/core/block_pool.py#L798-L839'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: kv-cache-memory-profiling
    kind: builds-on
    note: 池子里一共有多少块，是启动时量显存切出来的；本页从「块已经切好」开始讲
  - to: kv-cache-spec
    kind: builds-on
    note: 不同层怎样按规格分组、物理页怎样对齐；本页按组借块，不讲组怎么编
  - to: block-table
    kind: builds-on
    note: 借到的块号写进块表，worker 按表把位置换算成槽位
  - to: paged-attention
    kind: builds-on
    note: 分页注意力把连续历史切成固定大小的显存块，是块池按整数块号借还的前提
  - to: prefix-caching
    kind: builds-on
    note: 前缀缓存通过内容哈希查表与 touch 加引用计数，让多条请求零拷贝共用满块
  - to: vllm-scheduler
    kind: builds-on
    note: 调度器怎样决定每步算多少 token；本页只讲它向池子要块这一步
contradicts: []
updated: "2026-12-28"
origin: gap
rawSources:
  - >-
    raw/sha256-5880dc1d5cd47e1b03bbc8cfcc475c3f7a3a19d00400145d91c88cf91632eba6.md
  - >-
    raw/sha256-b04517d824fad69abd6e4965f36d2e0b1aab52770fbc3c7fc17dda58cb3466c3.md
---

## 请求要存 KV 时，块从哪里来、用完去哪里？

KV 块（KV block）是启动时从加速卡显存里切好的固定存储单元，每块带一个整数块号。每个 DP 组的 `EngineCore` 维护自己独立的 **BlockPool**（组内所有请求与各缓存组共用同一块池，多 DP 组之间块池彼此独立），在每轮调度的借块环节（见 [Scheduler 四关](vllm-scheduler.md#调度器怎样排一步还差几个--截断--借块--记账)）靠两项核心数据结构完成借还：

- **空闲块队列**（`FreeKVCacheBlockQueue`）：当前没有在跑请求持有的块排成双向链表，新借块总是从队头取。
- **引用计数**（`ref_cnt`）：记录当前有几条请求正在持有该块。借出时从 `0` 变 `1`；多条请求共享同一前缀满块时大于 `1`；单条请求释放减 `1`，减到 `0` 的普通块才重回空闲队列。

唯一的特殊块是 **`0` 号块**：建池时即被 `popleft` 摘出充当空占位符 `null_block`，**永不进入空闲队列、不借给普通请求**，归还时也会自动跳过。

```wiki-diagram
file: block-allocation
```

1. **借，只改队列和计数（并非每生成一个 token 都借一次）**：全注意力按 `block_size`（昇腾默认 `128`）整块借出，只有序列推进跨过块边界时才从队头补借 `1` 块（`ref_cnt: 0 → 1`）；分配器在 CPU 上只操作整数块号，不碰设备显存。
2. **共享，只加计数**：请求 B 开头与 A 相同，直接通过 `touch` 指向 A 已写满并登记过哈希的块 `1`（`ref_cnt` 加到 `2`，数据零拷贝），后半段不同仍自借块 `3`。
3. **还，按是否带哈希分头回队且不清零显存**：`ref_cnt` 减到 `0` 时，**已登记内容哈希的缓存块排回队尾**（延后驱逐以保护前缀命中），**无哈希或关闭前缀缓存的块插回队头**（优先重用）；显式传入 `evict_first=True` 时，即使带哈希也前插，例如另一层已经保有副本。显存里的旧数值原样保留不擦除（仅当模型含 Mamba 组使 `needs_kv_cache_zeroing` 为真且满足执行侧清零器条件时，才在新借出时清零）。

跨池归还时，块用原池创建的弱引用 `self._weak_self` 标明归属，避免池与块互相持有。当前池先按原池分组，把仍有归属的块连同驱逐优先级一起转交。引用计数由原池递减，不能在两边各减一次。

块号怎样由 Worker 按 [block table](block-table.md) 换算成槽位、总块数怎样由 [启动显存探测](kv-cache-memory-profiling.md) 切出、多缓存组怎样按 [KV cache 规格](kv-cache-spec.md) 对齐，分别见各自专页。

## 为什么按块借、还要记引用计数？代价在哪？

以首图第 2 步为例：池子共有 `7` 块可借，A 与 B 各持 `2` 块、共用块 `1`，引用次数与实际占住的物理块数并不相等：

$$N_{\text{ref}} = 2 + 2 = 4, \qquad N_{\text{used}} = 2 + 2 - 1 = 3\text{ 块}, \qquad N_{\text{free}} = 7 - 3 = 4\text{ 块}$$

| 两条请求共用 1 块（示意：总池 7 块可借） | 算式 | 结果 |
| --- | --- | --- |
| 两条请求持有的引用总次数 | $2 + 2$ | **`4` 次** |
| 实际占住的不同物理块数 | $2 + 2 - 1$ | **`3` 块**（块 1 共享只占 1 份物理空间） |
| 池中还可借出的空闲块数 | $7 - 3$ | **`4` 块** |

按需分块与引用计数的工程代价有三项：① **尾块未写满的空槽在归还前不能借给其他请求**（块越大借块次数越少，但超短请求末块空余占比越高）；② **多条长请求同时增长可能中途耗尽块池触发等待或抢占**；③ **每步调度都需在 CPU 上为活跃请求核对块缺口**。

## 引用计数什么时候大于 1：共享、登记与驱逐

把多轮 Agent 对话的分叉前缀树、引用计数指针与 HBM 物理抽屉池放到同一张立体剖面上，就能一眼看清共享满块为何只加 `ref_cnt` 不拷显存，以及释放后的块如何按是否带哈希分头进入空闲 LRU 队列：

```wiki-diagram
file: block-alloc-plate-radix-hbm-cutaway
```

开启自动前缀缓存（[Prefix Caching](prefix-caching.md)，`v0.34.0` 下生成式混合模型亦默认支持）后，`FreeKVCacheBlockQueue` 双向链表按四条规则完成共享与 LRU 驱逐：

```wiki-diagram
file: vllm-kv-block-allocation-fig-lru-queue
```

- **整块登记与部分尾块边界**。前缀哈希串起上一块的哈希、本块的 token 和额外区分键。通常缓存块长等于哈希块长，只登记写满的块。缓存块更大时，`_cache_partial_tail_block` 只检查提示词最后一个完整哈希边界。若还没算到该处、找不到对应块，或该处恰好是物理块末尾，就跳过部分尾块登记，不向前另找一个边界。Mamba 的 `align` 模式另有状态检查点。
- **先核对容量再 `touch`，命中空闲队列中的 `ref_cnt == 0` 缓存块计入本次容量**：`ref_cnt` 归 `0` 但尚未滑到队头被新请求覆写驱逐的带哈希块，新请求仍可在 `get_computed_blocks` 中查到作为候选；随后 `allocate_slots` 会把「待新借块数 + 需要从空闲队列摘出的 `ref_cnt == 0` 命中块数」合并与空闲池容量原子比较——**仅当总量足够时**才对命中块调 `touch`（从空闲队列 `remove` 摘出并 `ref_cnt + 1`）并调 `get_new_blocks` 借新块，容量不足则直接返回 `None`、不修改任何块的 `ref_cnt`。
- **全命中仍须重算末词**：`get_computed_blocks` 将命中上限压至 `num_tokens - 1` 以便产出首个新词的 `logits`；当提示词恰好填满整数块时，最后一整块都须重算。
- **倒序扫描、分头回队**：释放单条请求时按块表倒序（从末尾块到首块）送入 `free_blocks`——带哈希满块 `append_n` 追加到队尾（越靠前的公共前缀越晚入队尾、留存越久），无哈希尾块或关缓存时的全部块 `prepend_n` 前插到队头优先复用。

## 标准主干走读：Qwen3-8B 单池单组的借块、共享与归还

在单卡 **`TP=1`、`BF16`、无外部 KV connector** 的 **Qwen3-8B** 上，全 `36` 层同属单一 `FullAttentionSpec`（`8` KV 头、头维 `128`、`block_size = 128`），单块容量为 $128 \times 2 \times 8 \times 128 \times 2 \times 36\text{ B} = \mathbf{18\text{ MiB}}$，若做张量并行，TP 不超过 8 且整除 8 时每卡持有 `8 / TP` 个 KV 头，TP 大于 8 的合法配置会跨卡复制 KV 头，单卡占用不能再按比例缩小。这里仍按单卡算，全实例只维护 `1` 个 `BlockPool`（下图对应[七站调用链](request-call-chain.md#七站逐站从哪个函数进往下调谁)的第 2 站调度借块/抢占与第 6 站正常收尾退块）：

```wiki-diagram
file: block-allocation-flow-qwen3
```

| 阶段动作（`Qwen3-8B`，`TP=1`、BF16、无 connector） | 核心函数 | 池与计数变化 |
| --- | --- | --- |
| **1. 查前缀候选并原子判定容量**（如 `300` tok 需 `3` 块，查得 `2` 个候选满块，还剩 `300 − 2 × 128 = 44` 个位置需 `1` 新块） | `get_computed_blocks` → `allocate_slots` | 先合并核算「待新借块 + 候选中的 `ref_cnt == 0` 块」是否不超空闲池；不够则不改任何 `ref_cnt`、一块不借并返回 `None` |
| **2. 容量足够才 `touch` 共享并借新块** | `touch` → `get_new_blocks` | 先 `touch` 命中块（`ref_cnt + 1`，原为 `0` 则移出空闲队列），再从队头弹出新块（`ref_cnt: 0 → 1`） |
| **3. 第 6 站正常收尾（或第 2 站抢占）还块** | `free` → `free_blocks` | 倒序 `ref_cnt - 1`（跳过 `null_block`）；归 `0` 时带哈希块回队尾、无哈希尾块插队头 |

## 多缓存组共用同池：滑窗、线性状态与跨组协同

混装不同注意力形态时，`KVCacheCoordinator` 在同一 `EngineCore` 内建共用 `BlockPool`（HiSparse 主机卸载源管理器另绑独立主机池；多模态视觉特征由独立 [`EncoderCacheManager`](multimodal-encoder-cache.md) 管理，不从 `BlockPool` 借块），所有缓存组共用同一条空闲队列：

- **全注意力组（`FullAttentionManager`）**：按「已算 + 本步新算 + `lookahead` 投机草稿数」覆盖位置，跨块边界才补借（TP 组内总块数取各卡最小值）。
- **滑窗注意力组（`SlidingWindowManager`）**：通过 `full_sequence_must_fit` 预检后，`remove_skipped_blocks` 将整块滑出安全窗口（扣除在途 `num_in_flight_tokens`）的旧块提前归还并填 `null_block`（`0`），运行期边借边还，但长提示词单步 prefill 仍会产生瞬时借块峰值。
- **线性递推状态组（`MambaManager / AscendMambaManager`）**。关闭前缀缓存、使用固定状态时，首步按请求借齐状态和投机所需的块，后续解码不会随序列长度增长而增块。开启前缀缓存后，`align` 的检查点随对齐边界移动，部分命中与新检查点都可能需要再借块。同一步刚生成的状态不能立刻复用，管理器返回 `num_gpu_blocks + 1` 让请求延后。判断是否需要额外接收块时，优先用 `num_local_computed_tokens` 计算本地进度，缺失才用新命中块数乘块长。这样不会漏掉在跑请求已经算过的部分。
- **跨组原子判定**：`allocate_slots` 先汇总全部缓存组缺口（加上外部 KV 异步传输实际启用时要求的额外预留块），够则全借，不够则一块不借；被拒投机候选多借的块不立刻退回，留给下一步续写（历史双机 `GLM-5.3-Flash` 的 24 片双档物理页组成 5 个缓存组，共享 3,855 块。R1 首步借 15 块，6,000 token 的预填充中尾状态组瞬时需要 1,501 块，67K 抢占重入预检需要 2,167 块，推导见[GLM 双池状态与 MTP 分册](glm-5-3-flash-kv-and-mtp.md#5-缓存组规格协商块表写入与前缀复用边界)）。

## 池子不够时：宁可抢占，也不借一半

正常路径下借不到块**不会抛异常报错**——`allocate_slots` 返回 `None`，由调度器按请求所在队列分流处理：

- **`running` 在跑请求缺块**：在无外部 connector 延迟释放阻塞时，默认 `fcfs` 从 `running` 队尾弹出最晚进场的请求抢占（`priority` 挑优先级最低、到达最晚者），将其所有组的块归还池子、已算进度清零、候选清空、`num_preemptions` 加 `1` 并调用 `waiting.prepend_request()` 放回 `waiting` 再试（`fcfs` 插回队首，`priority` 按 `(priority, arrival_time)` 重入堆；若被抢占的正是当前条，`running` 扫描随即结束；全程不打 Error 日志）。开启前缀缓存时，被抢占请求归还的已登记满块留在空闲队尾，重进时若尚未被驱逐即可直接命中免重算；若关闭前缀缓存或包含不可部分复用的线性递推状态，才须从头重算。
- **`waiting` 新请求缺块（或本步已发生过抢占）**：不抢占任何在跑请求，本步立即停止接纳新请求，留待下一步重试。

## 块池容量与抢占排查边界核对

| 边界项 | 触发条件与精确约束（`v0.34.0` 主基线） | 表现与工程处置 |
| --- | --- | --- |
| **把池总块数直接当可借容量** | 启动即摘出 `0` 号 `null_block` 永不外借（新增主机池亦有独立保留块）；命中空闲队列 `ref_cnt==0` 块同样占本次可借容量 | 核算上限须先扣 `1` 个 `null_block` |
| **常规模型手动乱改 `--block-size`** | 昇腾 `refresh_block_size` 在开启前缀缓存或分块预填充时自动把通用注意力非 `128` 块长钳回 `128` 并仅打 info 日志 | 除 `C8_MXFP`（`512`）或混合模型对齐需求外，保持默认 `128` |
| **频繁抢占但日志无 Error** | `_preempt_request` 仅置 `PREEMPTED` 并递增 `num_preemptions`，不抛异常 | 监控 `num_preemptions` 与 KV 利用率，合理下调 `max_num_seqs` 或上调显存比例 |
| **滑窗/混合模型长 prefill 瞬时块荒** | 滑窗组长提示词单步 prefill 需一次借足「窗口 + 本步分块」 | 控制 `max_num_batched_tokens` 防单条长输入瞬间抽空块池 |
| **把外部接收块算到所有在跑请求上** | 仅当总已算量大于本地进度且主模型计划还要算新位置，才为同步加载额外预留一块 | 同时核对本地、总已算和计划终点 |

## 对照源码

### 怎么开

块分配没有总开关，每步必跑；外部可调项均在上游配置或平台阶段定型：

- **前缀缓存**：`v0.34.0` 对生成式混合模型未显式指定时默认支持；关闭时 `get_computed_blocks` 直接返回空、`allocate_slots` 跳过 `cache_blocks`。
- **块长**：昇腾 `refresh_block_size` 未设时默认 `128`，通用注意力开前缀缓存或分块预填充时强制归 `128` 并打 info 日志（混合模型交由专用对齐逻辑）。
- **前瞻预留（`lookahead`）**：等于投机草稿数，`allocate_slots` 按「已算 + 本步新算 + `lookahead`」封顶 `max_model_len` 核算。
- **抢占策略**：默认 `fcfs` 弹出 `running` 队尾；`priority` 按优先级最低且到达最晚挑选。

### 会报什么错

- `ValueError("Cannot get {num_blocks} free blocks from the pool")`：仅在绕过前置总数比较强调 `get_new_blocks` 时抛出，正常 `allocate_slots` 路径会先返回 `None`。
- 块长自动改写仅打 info 日志 `Block size is set to 128 if prefix cache or chunked prefill is enabled.`；抢占不报错，只累加 `num_preemptions` 计数。

### 开销和什么时候别开

- **尾块空置**：单块越大，借还次数越少，但超短请求的末块未用槽位占比越高 [D]。
- **整块重算边界**：`get_computed_blocks` 将命中上限压至 `num_tokens - 1` 以便对末词采样 logits，命中恰好对齐整块边界时需重算最后一整块 [D]。
- **清零器**。Worker 直接读取 `kv_cache_config.needs_kv_cache_zeroing` 决定初始化。归还只改所有权和队列，在需要清零的路径上，新借块使用前才清理。

### 源码位置

- **模型配置、上游设计与底稿**：`Qwen3-8B` 单块 `18 MiB` 结构参数取自官方 `config.json` [S1]；混合缓存管理与前缀缓存设计见上游文档 [S2][S3]；块分配离线整理底稿见快照 [S4]。
- **块池、双向链表、协调器与借还主链（`v0.34.0`）**：`BlockPool` 摘出 `null_block`、`get_new_blocks` 队头取块与驱逐、`touch` 命中摘链与 `free_blocks` 分头回队及跨池转交见 `block_pool.py` [C5][C6][C7]；`KVCacheCoordinator` 建池与跨组调度、`KVCacheManager.get_computed_blocks` / `allocate_slots` / `free`、`SlidingWindowManager` 与 `MambaManager` 见对应模块 [C8][C10][C15]。
- **抢占循环与昇腾适配**：`Scheduler` 抢占循环与 `_preempt_request` 见 `scheduler.py` [C22]；昇腾 `refresh_block_size`、`AscendMambaManager` 与 `NPUWorker` 清零器条件见 `vllm-ascend@4fdaeb39` [C25]。
- **推导口径与待核项**：7 块示意池引用计数关系（`4` 次引用、`3` 块实占、`4` 块空闲）与 `Qwen3-8B`（`TP=1, BF16, block_size=128`）每块 `18 MiB` 及 `300` token 需 `3` 块由源码公式严格推出 [D]；频繁抢占或滑窗预填充峰值下的端到端吞吐降幅需按实际请求长度分布真机实测确认 [I]。待核：不同块长与高并发前缀命中率下 `BlockPool` CPU 管理耗时在单步调度中的占比实测。
