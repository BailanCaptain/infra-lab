---
id: paged-attention
title: PagedAttention：把 KV 显存切成等长物理块
type: concept
origin: direct
legacyAnchors:
  怎么配与核心报错: 上机部署与排错核对
  为什么连续预留-kv-cache-会提前卡死并发: 显存明明还空着为什么放不下新请求
  定长物理块池怎么运转借块共享与归还: 物理块池怎么借怎么共享怎么归还
  一块到底占多少显存qwen3-8b-与-qwen3-30b-a3b-算账: 一块到底占多大空间qwen3-8b-与-qwen3-30b-a3b-实算
  ascend-910b3-真机切池实测对照: ascend-910b3-真机切池实测
  昇腾-v0300-的块长对齐为什么默认-128何时变成-512: 昇腾上为什么默认-128-个词一块何时变成-512
  常用部署配方复制即跑: 上机部署与排错核对
  常用部署命令复制即跑: 上机部署与排错核对
  配方一单卡标准-bf16-部署省略---block-size平台自动锁-128: 单卡标准-bf16-部署省略---block-size平台自动对齐-128
  配方二4-卡-moe-混部自动对齐-128-块长每卡单块缩至-3-mib: 4-卡-moe-部署自动对齐-128-块长每卡单块缩至-3-mib
  常见误解: 上机部署与排错核对
  生产边界与防坑速查表: 上机部署与排错核对
summary: >-
  vLLM 把 KV 缓存池划成等长的物理块，昇腾默认块长 block_size 为 128 个 token。请求按需借还，注意力算子查块表就能跨块读取。这样能消除块间外部碎片，让相同前缀共享完整块，每条请求只在尾块留下未用空间。
aliases:
  - PagedAttention
  - Paged Attention
  - 分页注意力
  - 分页布局
  - 分页 KV 缓存
  - 分页缓存
  - KV 分页
  - 内存碎片
  - 显存碎片
  - 内部碎片
  - 外部碎片
  - 物理块池
  - KVCacheBlock
  - free_block_queue
  - page_size_bytes
  - KV block size
  - '--block-size'
chapters:
  - '02'
sources:
  - 'https://arxiv.org/abs/2309.06180'
  - 'vllm@ced6857a:docs/design/paged_attention.md#L1-L80'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/ModelRunner_prepare_inputs.md#L45-L65'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/non_contiguous_kv_cache.md#L1-L48'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_utils.py#L175-L225'
  - 'vllm@ced6857a:vllm/v1/core/block_pool.py#L143-L203'
  - 'vllm@ced6857a:vllm/v1/core/block_pool.py#L664-L801'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_manager.py#L265-L465'
  - 'vllm@ced6857a:vllm/v1/kv_cache_interface.py#L478-L530'
  - 'vllm@ced6857a:vllm/config/cache.py#L71-L80'
  - 'vllm@ced6857a:vllm/platforms/interface.py#L609-L646'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L405-L427'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1370-L1375'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L1446-L1554'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L109-L152'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L897-L954'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L1558-L1612'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/utils.py#L284-L318'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L1158-L1200'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L294-L1077'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: kv-cache
    kind: builds-on
    note: 理解每一层为什么要跨步保留历史 K、V，才能看清这些随生成逐词增长的张量为什么会耗尽显存
  - to: continuous-batching
    kind: builds-on
    note: 请求随时进场、长短交错退场的连续批处理调度，正是传统连续预留产生外部碎片与并发瓶颈的直接诱因
contradicts: []
updated: '2026-12-11'
---

## 显存明明还空着，为什么放不下新请求？

在[敲下回车之后](request-journey.md)、[Prefill 与 Decode](prefill.md) 和 [KV cache](kv-cache.md) 里，我们已经看到大模型每往前生成一个新词，都会把这一步算出的历史 K、V 留在设备显存（HBM，高带宽显存）里，供后续步骤继续读取。随着请求并发上来，显存很快就会比算力更早见底。

vLLM 论文测过一组数据：在传统推理框架里，有 60% 到 80% 的 KV 显存都耗在了空置预留与碎片上。原因并不复杂——一条请求刚发进来时，系统并不知道模型最终会写 20 个词就停，还是写满几万个词。如果把显存想成一本空白笔记本，提前给每条不知长短的记录划出 100 行，本子很快就会被大片空行占满。

真实的昇腾卡显存能装下几十万个词。为了看得真切，我们把显存缩小成一条只有 **16 个格子** 的连续空间，每个格子正好存 1 个词的历史。在[连续批处理](continuous-batching.md)里，长短不一的请求随时进入、随时结束，沿着最自然的几种存法试下去，每一条路都会遇到难处：

- **按最大长度提前预留**：每条请求一进来，系统就按最大上下文长度 `max_model_len` 划出一整段连续空间。短回答只写了几十个词，后面几千上万个空位在它结束前却谁也借不走，这叫**内部碎片**。
- **先给一小段，写满再整段搬家**：空间不够时另找一段更大的空地，把旧的历史 K、V 全部复制过去。可逐词生成阶段最吃紧的就是显存带宽，一边吐字一边反复搬运数 GiB 的历史，生成速度会明显拖慢。
- **按需分配、用完立刻归还**：先假设请求 A（3 个词）、B（4 个词）、C（3 个词）和 D（4 个词）依次进入这 16 个格子，末尾还剩 2 格。很快，短请求 A 和 C 先写完退场，B 和 D 仍在运行，16 格显存变成了这样：`[ 空 3 格 ][ B：4 格 ][ 空 3 格 ][ D：4 格 ][ 空 2 格 ]`。此刻总空闲足足有 `3 + 3 + 2 = 8` 格（空了一半）：如果新来的请求 E 只需要 **3 格**，前两段空位任选一段就够了；把需求增至 **5 格**，池里仍有 `8` 格空闲，却因为三处空位被正在运行的 B 和 D 隔开，最大的一段连续空间只有 3 格，没有一段连续空间能放下它，E 只能等在外面——这就是**外部碎片**。
- **相同开头各自重复存一份**：线上服务里几十条请求往往带着同一段系统提示词或公共参考文档。如果每条请求独占一段连续空间，这段相同的前缀就得在显存里反复存上几十份，同时把 Prefill 也重复算几十遍。

把上面四种存法的难处放到同一条 16 格显存带上逐一对比，症结一眼就能看清：

```wiki-diagram
file: paged-attention-specimen-16slots-jam
```

你可能会问：把中间正在运行的请求 B 往前挪 3 格，把两段空位拼成连续的 6 格不就行了吗？做不到。一方面，在线推理每一步都在争分夺秒，来回整段搬移张量太耗带宽；另一方面，算子手里正按原来的显存地址读取 B 的历史，运行中途挪动位置会破坏正在进行的计算。

这些麻烦都指向同一个前提：我们默认了一条请求的 KV cache，必须在显存里首尾相连地紧挨在一起。如果放弃“必须连续”这个要求，局面就会明朗很多。

## 把显存切成等大的块，用块表跨块读取

**PagedAttention** 的做法很朴素：不再按请求去划长短不一的连续区间，而是把“请求自己看到的连续逻辑顺序”和“显存里的真实物理位置”拆开——启动时先把整片 KV 显存平均切成大小一致的**物理块（block）**，再用一张很小的整数对照表**[块表（Block Table）](block-table.md)**记录每个逻辑块落在了几号物理块里[^os-paging]。

[^os-paging]: **操作系统分页与块/页术语**：该思路借自操作系统虚拟内存分页。vLLM 中显存池按个借还的单位叫**块（block）**，**页（page）**专指一个块落在模型某一层上的显存段（见 [Block Table](block-table.md)）。

先看一眼这套机制的寻址全貌：左侧每条请求仍按连续顺序看待自己的逻辑块，中间的块表负责把逻辑编号独立映射到右侧 HBM 等长物理块池里的对应槽位，相同前缀则通过两条请求的块表项各自指向同一个共享物理块：

```wiki-diagram
file: paged-attention-specimen-cutaway
```

现在清空教学用的 **16 格池**，让 A、B、C、D 按刚才相同的顺序重新进场。这一次从第一条请求开始就按整块借用，每块装 **4 个位置**，把 16 格平均切成 **0 号到 3 号** 四个等长物理块[^null-block]（这是同一请求序列在分页分配下的独立重放，并不是把正在运行的 B、D 原地搬移到新位置）。短请求 A 和 C 退场后，1 号块里是运行中的 B，3 号块里是运行中的 D，空闲下来的正好是完整的 **0 号块** 和 **2 号块**。

[^null-block]: **0 号 null_block 启动保留**：此处 16 格教学池编号为 `0～3` 号以便 4 块全部演示；真实 vLLM 启动时 `BlockPool.__init__` 会永久弹出 `block_id = 0` 作 `null_block` 占位，普通请求只借用剩余 `num_gpu_blocks - 1` 个块。

这时，需要 **5 个词** 的**请求 E** 进来了。它不必再找 5 个相连的格子，而是先领走 **0 号物理块** 装满前 4 个词（作为它的**逻辑 0 号块**），写满后再领走 **2 号物理块**，把第 5 个词放进第 1 格（作为它的**逻辑 1 号块**，后 3 格暂时留空）。两块在显存里隔着 1 号块里的请求 B，完全不用挨着。

既然数据拆开放到了两处，算注意力要读**第 5 个词**的历史时，怎么知道去哪找？请求 E 的块表里只存着两个整数 `[0, 2]`：“逻辑 0 号块在 `0 号物理块`，逻辑 1 号块在 `2 号物理块`”。每块装 4 个词，第 5 个词自然落在逻辑 1 号块的第 1 格——查块表拿到 `2 号物理块`，再直接读其中第 1 格即可。算注意力时，**算子会直接接过块表在离散物理块上原地跨块读取，不会先把物理块重新拷贝拼成一段连续张量**，否则每步搬移历史的带宽开销会把分页省下的收益全部抵消。

再看一眼显存空间的变化。由于所有空闲块尺寸一模一样，任何散落的空块都可以随手拼进新请求的块表，**块与块之间的外部碎片彻底消失**。不过，**显存浪费并没有变成零**——每条正在运行的请求，最后一块只要还没写满，就会留出暂未使用的空位。对于长度为 $L_{\text{seq}}$（$L_{\text{seq}} \ge 1$）、块长为 $B$ 的普通注意力序列，它借用的物理块数与末块空余槽位数满足（式中 $\lceil \cdot \rceil$ 表示向上取整，多出 1 个词也要新领一整块）：

$$N_{\text{blocks}}(L_{\text{seq}}) = \left\lceil \frac{L_{\text{seq}}}{B} \right\rceil, \qquad W_{\text{internal}} = N_{\text{blocks}}(L_{\text{seq}}) \cdot B - L_{\text{seq}} \le B - 1$$

也就是说，未写满的空位被收束在每条请求的最后一块里，上限是 $B - 1$ 个词。在块长 $B = 4$ 的 16 格池里，5 个词的请求 E 在 2 号尾块里空出 3 格；换到昇腾默认的 $B = 128$ 时，单条请求末块最多空出 127 格，不再像按最大长度预留那样一空就是几万格。需要注意两类在 $B - 1$ 之外另计预留块的情形：一是含 KDA / Mamba 等线性注意力层的混合模型，其对应缓存组按固定页大小保存递推状态而非逐词增长；二是开启投机解码（`num_lookahead_tokens > 0`）时，调度器会在当前长度之外为草稿验证额外预留槽位（详见 [KV 块分配](vllm-kv-block-allocation.md)）。

分块带来的另一项顺手好处，正好对应上图中双端口共指的 1 号紫色共享物理块——**相同前缀零拷贝共享**。继续沿着 16 格池往下走：假设运行中的 D 结束退场、空出了 **3 号物理块**，紧接着新来的**请求 F** 带着 `6` 个提示词进入，其前 `4` 个词与请求 E 完全一致（满足 $\lfloor (6 - 1) / 4 \rfloor = 1$ 个完整满块命中，至少留 `1` 格重算以产出首词），后 `2` 个词为 F 独有。因为 E 的 **0 号物理块** 已经写满且内容与 F 的开头一致，系统既不用重算这 `4` 个词，也不用复制一份数据，只需在 F 的块表第 0 项同样填上 `0 号物理块`，把 0 号块的引用计数记为 `2`。随后 F 独有的 `2` 个提示词写进刚腾空的 **3 号物理块**（块表记为 `[0, 3]`），和 E 的 2 号尾块各写各的，互不干扰。

你可以在下方交互微缩池里切换三个步骤，并点选请求 E 的第 1 到第 5 个词，亲手核对跨块查表与前缀共享的每一步变化：

```wiki-tool
tool: paged-micro-pool
```

## 物理块池怎么借、怎么共享、怎么归还

要把上面的块表直觉变成每步微秒级的调度动作，vLLM 做了一刀干净的切分：**设备侧 HBM 里的大张量**和**主机侧 CPU 上的块号池**分开管理。NPU Worker 在启动阶段完成 [KV cache 显存预算](kv-cache-memory-profiling.md)探测后，一次性在 HBM 里申请好整片缓存张量，推理全程不再向驱动反复要显存或退显存。下图切到昇腾真实默认块长 `block_size = 128`（`0 号块` 留作 `null_block` 占位，218 词的请求 E 与 198 词的请求 F 共用 `1 号满块`、各自尾块落入 `3 号` 与 `5 号块`），把主机分配到 NPU 读写的六个环节串成一条完整链路：

```wiki-diagram
file: paged-attention-specimen-exec-flow
```

主机侧的 `KVCacheManager` 与 `BlockPool` 只操作轻量级的元数据对象 `KVCacheBlock`，所有可借出的块号都串在一条双向链表 `free_block_queue`（`FreeKVCacheBlockQueue`）里（多缓存组协调与抢占策略见 [KV 块分配](vllm-kv-block-allocation.md)）。一个物理块号在 `BlockPool` 中依次经历五种状态流转：

| 生命周期动作 | 核心入口 | 引用计数 `ref_cnt` | 空闲队列 `free_block_queue` 与 HBM 显存行为 |
| --- | --- | --- | --- |
| **启动预留 0 号块** | `BlockPool.__init__` | 不维护（`is_null = True`） | 从队头永久弹出 `block_id = 0` 作为 `null_block`（供填零占位或滑窗淘汰位置使用），其余 `num_gpu_blocks - 1` 个块留在空闲队列 |
| **按需借出新块** | `allocate_slots` → `get_new_blocks` | `0 → 1` | 请求写满上一块需要新空间时，从队头 `popleft_n` 取出所需块数；若取出的块带着旧前缀哈希，当场注销旧哈希并覆写新 K、V |
| **命中前缀共享** | `get_computed_blocks` + `allocate_slots` → `touch` | `0 → 1` 或 `k → k + 1` | [前缀缓存](prefix-caching.md)（自动前缀缓存，APC）先匹配已写满的哈希块，实际分配时调用 `touch`（若 `ref_cnt == 0` 先从空闲队列摘出，再加引用计数），HBM 零拷贝 |
| **归还未哈希块** | `free` → `free_blocks`（无哈希） | `1 → 0` | 未写满的尾块或关闭前缀缓存时的块归零后，经 `prepend_n` 插回**队头（后进先出 LIFO）**优先复用，HBM 旧数据原地保留不擦除 |
| **归还已哈希满块** | `free` → `free_blocks`（带哈希） | `k → k - 1`（至 `0` 入队） | 仍有其他请求共指（`ref_cnt > 0`）时只减计数；减到 `0` 后经 `append_n` 挂入**队尾（先进先出 FIFO / 最近最少使用 LRU）**保留哈希，等待后续命中或队头耗尽时再淘汰 |

顺着这张状态表，能看清两个核心工程设计：

- **满块才能共享，尾块始终独占**：只有写满 `block_size` 个已确认位置并登记了内容哈希的块，才允许被多条请求共同指向。未写满的尾块满足 `is_block_writable`（`ref_cnt == 1` 且无哈希），两条共用系统提示词的请求在各自续写回答时分别往私有尾块追加，不会互相覆盖；[分块预填充（Chunked Prefill）](chunked-prefill.md)把长提示词拆成多步计算时，也是顺着 `allocate_slots` 在上一轮未满的尾块后继续追加，写满再补借新块。
- **归还只改 CPU 链表，不把 HBM 里的 K、V 清零**：请求结束时，`free_blocks` 仅在主机侧递减 `ref_cnt` 并把空闲块挂回队列——无哈希尾块插回队头优先覆写，带哈希满块挂入队尾保留内容以待后续相同前缀直接复用，HBM 中的旧数值原地留到下次覆写。空闲队列不足时 `allocate_slots` 返回 `None`，交由调度器排队或触发抢占。

## 一块到底占多大空间：Qwen3-8B 与 Qwen3-30B-A3B 实算

看懂了物理块怎么借还，落到真实部署时最直接的问题是：在昇腾默认 `block_size = 128`、16 位浮点 BF16（每个数占 `2 B`）精度下，**1 个物理块到底占多少 MiB？给定一片 KV 显存，又能切出多少个块？**

承接 [HF 模型目录解剖](hf-model-anatomy.md) 与 [GQA](gqa.md) 的单 token 推导，记块长为 $B$、单卡本地 KV 头数为 $n_{\text{kv,local}}$、每头维度为 $d_h$、单元素字节数为 $b_{\text{dtype}}$、模型层数为 $L$。单层一个块的页字节数（源码中对应 `AttentionSpec.page_size_bytes`）与全模型跨 $L$ 层的单块显存占用如下：

$$n_{\text{kv,local}} = \max\!\left(1,\, \frac{n_{\text{kv}}}{T}\right), \qquad \text{Bytes}_{\text{layer-page}} = 2 \times B \times n_{\text{kv,local}} \times d_h \times b_{\text{dtype}}, \qquad \text{Bytes}_{\text{block}} = L \times \text{Bytes}_{\text{layer-page}}$$

注意最前面的 $n_{\text{kv,local}}$：以下要求查询头数能被张量并行度（TP）整除。分配 KV 头时，当卡数 $T \le n_{\text{kv}}$ 且整除时，每卡分得 $n_{\text{kv}} / T$ 个互不重叠的 KV 头，单卡单块显存随卡数等比缩小；若 $T > n_{\text{kv}}$ 且为 KV 头数的整数倍，每卡仍须保底复制 `1` 个完整 KV 头（$n_{\text{kv,local}} = 1$），单卡单块显存不再继续减半——例如总 KV 头只有 `4` 个的 `Qwen3-30B-A3B` 扩到 `TP = 8` 时，每卡单块仍占 **`3 MiB`** 而非 `1.5 MiB`，此时扩容并发容量应改用 DP 或 KV 量化（规则见 [GQA 张量并行](gqa.md#张量并行时kv-头不够分就要复制)）。

把 `v0.30.0` 主基线的两款标准模型——`Qwen3-8B`（36 层、8 个 KV 头）与 `Qwen3-30B-A3B`（48 层、4 个 KV 头）——按 `1:1` 真实面积画在一起，就能直观看出单块体积为什么由“本卡 KV 头数 × 层数”共同决定：

```wiki-diagram
file: paged-attention-specimen-qwen3-blocks
```

假设每张卡扣完权重与运行时开销后，静态划出 `10 GiB`（`10,240 MiB`）专供 KV 缓存（教学静态推导），并扣去固定预留的 `0` 号 `null_block`，三种典型配置下的推演对照如下：

| 静态推演项（BF16，昇腾默认 $B = 128$） | `Qwen3-8B`（单卡 `TP = 1`） | `Qwen3-30B-A3B`（整模 `TP = 1`） | `Qwen3-30B-A3B`（4 卡 `TP = 4` 每卡） |
| --- | --- | --- | --- |
| 层数 $L$ / 总 KV 头 $n_{\text{kv}}$ / 本卡 KV 头 / $d_h$ | `36` / `8` / `8` / `128` | `48` / `4` / `4` / `128` | `48` / `4` / **`1`** / `128` |
| 单层单词 / 全模型单词字节 | `4 KiB` / **`144 KiB`** | `2 KiB` / **`96 KiB`** | `512 B` / **`24 KiB`**（4 卡合计 `96 KiB`） |
| 单层 1 块 `page_size_bytes`（`128` 词） | `512 KiB` | `256 KiB` | `64 KiB` |
| **全模型 1 个物理块 $\text{Bytes}_{\text{block}}$** | **`18 MiB`**（`512 KiB × 36`） | **`12 MiB`**（`256 KiB × 48`） | **`3 MiB / 卡`**（4 卡合计 `12 MiB`） |
| 单请求末块空位上限（`127` 格） | `< 18 MiB`（至多 `17.86 MiB`） | `< 12 MiB`（至多 `11.91 MiB`） | `< 3 MiB / 卡`（至多 `2.98 MiB / 卡`） |
| 每卡 `10 GiB` 可切总块数（扣 `0` 号块后可借） | `568` 块（可借 `567` 块） | `853` 块（可借 `852` 块） | `3,413` 块（可借 `3,412` 块） |
| 可装总 token 位置（每块 `128` 格） | `72,576` tok | `109,056` tok | `436,736` tok（4 卡同步支撑） |

对比这两款模型，有两个看似反直觉却很朴素的事实：
- **参数大四倍，单块 KV 反而更小**：`Qwen3-30B-A3B` 虽然比 `Qwen3-8B` 多了三分之一的层数（`48` 对 `36`），但总 KV 头数减半到了 `4`，因此整模 1 个 128 词的物理块反而从 `18 MiB` 降到 `12 MiB`；切到 `TP = 4` 后每卡只管 `1` 个 KV 头，单卡每块仅占 `3 MiB`。
- **单块小不等于单卡装得下**：`Qwen3-30B-A3B` 的总参数高达 `30.53B`，BF16 纯权重就要占掉 **`56.87 GiB`**。在 `64 GiB` 卡上按 `0.92` 或 `0.90` 的显存占比扣完权重和运行时开销，留给 KV 池的余量已经非常紧张，常规多并发部署需要切到多卡；而在 `128 GiB` 级大显存卡上，单卡就能从容装下权重并留出宽裕的物理块池。

### Ascend 910B3 真机切池实测

这次启动先从进程预算扣掉权重、激活峰值和框架外开销，按日志显示精度约为 `51.81 − 15.29 − 0.20 − 0.03 ≈ 36.29 GiB`。后续捕获图另占约 `2.59 GiB`，要为它留余量，不能在这条日志里再减一次。对照 `Ascend 910B3`（单卡进程可见总显存 `60.96 GiB`、`CANN 9.1.0`、`v0.30.0` 默认 `block_size = 128`）上的真机启动日志，实际切出的块池容量如下（完整实录见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)）：

| 实测模型与拓扑（`Ascend 910B3`，默认 `block_size = 128`） | 每卡可用 KV 池 | 实测物理块池 / 总 token 位置 |
| --- | ---: | --- |
| `Qwen3-8B` · `TP=1`（`u=0.85`） | **`36.29 GiB`** | **`2,064`** 块（`shape=(2, 2064, 128, 8, 128)`，名义槽位数为 **`264,192`** tokens） |
| `Qwen3-8B` · `TP=1`（`u=0.75` Eager 剖析） | — | **`1,678`** 块 |
| `Qwen3-8B` · `TP=4`（`u=0.85`） | **`47.35 GiB`** | 可装 **`1,379,200`** tokens |
| `Qwen3-30B-A3B` · `TP=4 + EP=4`（`u=0.88`） | **`38.73 GiB`** | 可装 **`1,692,032`** tokens |

说明：前文 16 格池与每卡 `10 GiB` 预算均为教学静态推导；以上真机实测均固定在默认 `block_size = 128`，不同块长档位（`16 / 64 / 128 / 512`）的端到端 A/B 吞吐对比及线上实时碎片率统计，目前尚无本站 `Ascend 910B3` 真机实测数据。

## 昇腾上为什么默认 128 个词一块，何时变成 512？

如果读过 GPU 教程，你可能会记得上游 `CacheConfig` 在 `v0.30.0` 把基准默认块长定为 `16`（更高版本的演进见版本切片），但 `vllm-ascend` 始终默认锁定 **`block_size = 128`**。

把块长从 `16` 增至 `128`，同一条长度能被 `128` 整除的序列只需要原来八分之一的块表列数，也满足 `C8 INT8` 路径的 `32` 倍数要求。代价是单条序列最后一块可能多空出一些位置。后端支持的块长要看具体算子，不能从 DMA 搬运或 NZ 排布直接推定。详见[昇腾 FlashAttention（FIA）](ascend-flash-attention.md)。

在 `v0.30.0` 下，最终生效的 `block_size` 由 `NPUPlatform` 的 `refresh_block_size` 与 `update_block_size_for_backend` 两道关口协同拍板。这也是最容易让人困惑的地方——**命令行里手传 `--block-size 16`，在昇腾常规部署里并不会按 16 生效**：

| 启动配置场景 | `v0.30.0` 生效块长 | 触发条件与运行时行为 |
| --- | --- | --- |
| **省略 `--block-size`**（BF16 / FP16 / C8 INT8） | **`128`** | `refresh_block_size` 与 `AscendAttentionBackend` 首选块长一致落定 `128`；开启 `C8 INT8` 时额外校验块长为 `32` 的整数倍 |
| **显式传 `--block-size 16 / 32 / 64`**（常规模型） | **自动重置回 `128`** | 只要 `enable_prefix_caching` 或 `enable_chunked_prefill` 任一开启（V1 默认双开），即打印一条 `info` 提示日志 `Block size is set to 128 if prefix cache or chunked prefill is enabled.` 并改回 `128`；开启轻量融合图加速模式 `xlite` 且传入值大于 `128` 时也会钳回 `128` |
| **开启 `--kv-cache-dtype mxfp8`**（Ascend 950 / `A5` `C8_MXFP`，微缩放 8 位块浮点缓存量化） | **`512`（或其整数倍）** | 量化融合注意力内核 **QFA** 要求整 `512` 词一块（`A5_C8_MXFP_KV_CACHE_BLOCK_SIZE = 512`）：省略 `--block-size` 时自动抬升为 `512`；显式错传 `16` 或 `128` 等非 `512` 倍数会直接抛出 `ValueError: C8_MXFP requires --block-size to be a multiple of 512.` |
| **特殊模型与混合架构**（`deepseek_v4` / Attention+Mamba） | **按模型规则对齐** | `deepseek_v4` 限定 `{32, 64, 128}`（越界打印告警并改回 `32`）；Attention+Mamba 混合模型跳过通用 `128` 覆盖，交由多缓存组对齐逻辑处理 |

块长定下来之后，每层 HBM 里的缓存张量默认按 `(2, num_blocks, block_size, num_kv_heads, head_size)` 排布；若将环境变量 `VLLM_KV_CACHE_LAYOUT` 设为 `LBHNC` 或 `HND`，轴顺序则切换为 `(2, num_blocks, num_kv_heads, block_size, head_size)`。在 `v0.30.0` 的 `Ascend 910B3` 上，默认共享单块布局下通过步长视图拆出的 K / V 张量跨页不连续，Eager 模式剖析已实测触发整池连续化复制热点，细节见 [Ascend 910B3 整池 KV 非连续物化剖析](../sources/ascend-910b3-measured-baseline.md#1-整池-kv-非连续物化与稠密-tp18-单调负扩展)。

真正跑前向计算时，写路径先调 `reshape_and_cache` 按 `slot_mapping` 把本步新算出的 K、V 离散落槽；读路径对 Decode、前缀命中与分块续算等已有历史路径把 `block_table` 和 `block_size` 直接交给融合算子 `FIA`（`npu_fused_infer_attention_score`）或稀疏注意力算子 `SFA` 原地跨块读取（无历史的首次 `PrefillNoCache` 则直接读取本步连续 K、V，`block_table=None`，同时仍由写路径落槽留存）。因此在 Profiling 里只看到 `FIA` 而没有看到同名 `PagedAttention` 算子，并不代表分页没有生效——分页是 KV 缓存的存储与寻址方式，主力算子已经原生接管了跨块读取[^pa-branch]。至于混合模型里“调度分配块长、内核 128 块长、压缩索引与线性状态页”四套尺寸怎么在各缓存组的块表里对齐并换算成 `slot_mapping`，下一站 [Block Table](block-table.md) 会顺着这里继续展开。

[^pa-branch]: `using_paged_attention` 先排除投机解码与缺少 `PAGED_ATTENTION` 能力的硬件。通过后，头维为 `512` 的特殊回退可直接返回真。普通头维才继续要求 `FULL_DECODE_ONLY`，运行时还要命中 `pa_shape_list`。分配时若形状尚未确定，只检查名单非空。

## 上机部署与排错核对

PagedAttention 在 vLLM V1 中常驻开启，不需要额外开关。在昇腾上最稳妥的做法是**不手传 `--block-size`**，让平台按模型和缓存精度自动对齐到 `128`（或在 A5 `mxfp8` 下自动抬升为 `512`）。上线前可先用[推理工作台](#/tools)做冲突预检并核对显存与并行参数，完整开关对照见[核心启动参数](core-cli-params.md)。

### 单卡标准 BF16 部署（省略 `--block-size`，平台自动对齐 `128`）

```bash
vllm serve Qwen/Qwen3-8B \
  --gpu-memory-utilization 0.85 \
  --max-model-len 32768
```

服务启动时留意日志里的 `Available KV cache memory` 与 `NPU KV cache size` 两行——在 `Ascend 910B3` 上，可直接核对前文实测表里的数字：可用显存约 `36.29 GiB`，按每块 `18 MiB` 切出 `2,064` 个物理块，共 `264,192` 个名义位置。池中还要保留一个空块，故单组最多有 `2,063 × 128 = 264,064` 个普通数据槽，实际装下的有效位置还受尾块空余影响。

### 4 卡 MoE 部署（自动对齐 `128` 块长，每卡单块缩至 `3 MiB`）

```bash
vllm serve Qwen/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --gpu-memory-utilization 0.85 \
  --max-model-len 32768
```

### 常见报错与配置边界核对

| 现象 / 报错线索 | 触发条件（`v0.30.0` 主基线） | 核对与处理 |
| --- | --- | --- |
| 启动抛 `ValueError: C8_MXFP requires --block-size to be a multiple of 512.` | 开启 `--kv-cache-dtype mxfp8`（Ascend 950 / `A5` `C8_MXFP`）时同时手传了 `16` 或 `128` 等非 `512` 倍数块长 | 省略 `--block-size` 让平台自动抬升为 `512`，或显式传 `512` 的整数倍 |
| 运行期抛 `ValueError: Cannot get ... free blocks from the pool` | 常规路径块池耗尽时 `allocate_slots` 返回 `None` 交由调度器排队或抢占；绕过余量检查直接向空队列要块会触发此防线 | 线上持续监控 `num_preemptions` 与 KV 显存水位，必要时收紧并发或调大可用块池 |
| 启动或校验抛 `AssertionError: C8 INT8 KV cache requires block_size to be a multiple of 32` | 启用 `C8 INT8` 缓存量化且关闭自动重置后，传入了非 `32` 整数倍的 `--block-size` | 保持默认 `128`（或确认 `block_size % 32 == 0`） |
| 扩容 TP 后每卡可装 token 数没有翻倍 | 当 `TP > n_kv`（如 `Qwen3-30B-A3B` 仅 `4` 个 KV 头扩到 `TP = 8`）时，每卡保底复制 `1` 个 KV 头，单卡单块仍占 `3 MiB` 而非 `1.5 MiB` | 不要按 `n_kv / T` 线性估算；扩大并发容量应改用 DP 或 KV 量化 |
| 命令行传 `--block-size 16/32/64` 后实际仍按 `128` 切块 | 常规非混合模型开启前缀缓存或分块预填充（V1 默认双开）时，`refresh_block_size` 打印 `Block size is set to 128 if prefix cache or chunked prefill is enabled.` 并重置 | 属正常对齐行为，常规部署直接省略 `--block-size` 即可 |

## 对照源码

### 源码位置

- **版本演进汇总**：`v0.30.0` 至 `main` 四版上游 `DEFAULT_BLOCK_SIZE`（`16 → 64`）、昇腾 `refresh_block_size` 收口 `128 / 512` 与内核块长接口演进见上方版本切片。
- **分页原理与官方设计文档**：SOSP'23 原始论文给出虚拟内存分页类比、末块内部碎片上界与前缀共享模型[S1]；上游 `paged_attention.md` 区分 KV 逻辑/物理块与硬件线程块[S2]；昇腾设计文档定义块表逻辑到物理地址翻译、槽位映射与非连续分页视图[S3][S4]。
- **块元数据结构与 `BlockPool` 核心状态结构**：`KVCacheBlock` 定义 `block_id`、`ref_cnt` 与 `is_null`[C5]；`BlockPool.__init__` 永久弹出 0 号 `null_block`，`get_new_blocks`、`touch`、`is_block_writable` 与 `free_blocks` 实现借块、共享及 LIFO/LRU 双端归还[C6][C7]；`KVCacheManager` 驱动每步匹配与分配[C8]。
- **单块字节数、块长对齐与读写算子接入**：`AttentionSpec.page_size_bytes` 定义单层页字节[C9]；`CacheConfig.block_size`、`NPUPlatform` 与 `refresh_block_size` 完成 `128 / 512` 块长校准[C10][C12][C14]；`AscendAttentionBackend` 经 `reshape_and_cache` 按槽写入[C19]、将 `block_table` 直传 FIA 原地跨块读取并做 `C8 INT8` 32 倍数断言[C16][C17]，独立同名算子由 `using_paged_attention` 门控[C18]。
- **真机实测与算例口径**：`Ascend 910B3` 多拓扑可用 KV 块池（`2,064` 块 / `1,678` 块等）与非连续视图观测采自真机启动与剖析快照[M20]；16 格 4 块微缩显存池与每卡 `10 GiB` 静态预算为教学对照设定[A]；`Qwen3-8B`（`18 MiB/块`）与 `Qwen3-30B-A3B`（`12 MiB/块`、`TP=4` 每卡 `3 MiB/块`）及末块空位上界 $\le B - 1$ 均由配置与页公式静态推出[D]；`128` 块长对 DMA 与块表宽度的权衡由硬件规格归纳，不同 `block_size` 档位扫参及在线碎片率暂无本站 `910B3` 真机实测[I]。
