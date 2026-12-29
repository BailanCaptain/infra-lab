---
id: prefix-caching
title: Prefix caching：相同的开头只算一次，靠什么认
type: feature
legacyAnchors:
  glm-双机上它开着吗: 混合注意力模型的多缓存组边界
  异构混合模型边界kda-与稀疏-mla-多组对齐glm-双机对照: 混合注意力模型的多缓存组边界
  五组混合缓存怎样找到共同恢复边界: 混合注意力模型的多缓存组边界
  常见误解: 块长覆写命中稀释与启动冲突核对
  生产边界与防坑速查表: 块长覆写命中稀释与启动冲突核对
  昇腾-block_size--128-与-gpu-默认-16-的对齐落差: 昇腾-block_size--128-与上游默认-64-的对齐落差
summary: >-
  通过链式块指纹在单实例本地 HBM 复用相同开头已算好的 KV 块以省去重复 Prefill：讲清昇腾 128 块长对齐与静默重置、末词重算上限、引用计数与空闲队列 LRU 淘汰、与分块预填充及外部缓存池协同，以及混合注意力多组对齐边界。
aliases:
  - Prefix Caching
  - 前缀缓存
  - 自动前缀缓存
  - Automatic Prefix Caching
  - APC
  - block hash
  - 块指纹
  - RadixAttention
  - Radix Tree
  - cache_salt
chapters:
  - '11'
sources:
  - 'https://arxiv.org/abs/2312.07104'
  - 'vllm@62d4bc3c:docs/design/prefix_caching.md#L1-L236'
  - 'vllm@62d4bc3c:docs/features/automatic_prefix_caching.md#L1-L25'
  - 'vllm@62d4bc3c:vllm/config/cache.py#L181-L291'
  - 'vllm@62d4bc3c:vllm/config/model.py#L2283-L2335'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L3078-L3129'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_manager.py#L288-L350'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_manager.py#L401-L464'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_utils.py#L633-L734'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_utils.py#L812-L914'
  - 'vllm@62d4bc3c:vllm/v1/core/block_pool.py#L681-L840'
  - 'vllm@62d4bc3c:vllm/v1/core/single_type_kv_cache_manager.py#L596-L604'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_coordinator.py#L617-L689'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_coordinator.py#L806-L859'
  - 'vllm@62d4bc3c:vllm/sampling_params.py#L629-L637'
  - 'vllm@62d4bc3c:vllm/v1/metrics/loggers.py#L661-L707'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1557-L1629'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L660-L706'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_kv_cache_coordinator.py#L269-L317'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_mamba_config.py#L42-L176'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/layer/attention/layer.py#L152-L158'
  - 'vllm@62d4bc3c:vllm/model_executor/models/config.py#L1088-L1116'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L972-L1047'
  - 'vllm@62d4bc3c:vllm/v1/request.py#L352-L374'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_kv_cache_coordinator.py#L119-L163'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_kv_cache_coordinator.py#L212-L228'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: kv-cache
    kind: builds-on
    note: 被复用的就是已算好的 KV 历史状态
  - to: paged-attention
    kind: builds-on
    note: 固定大小物理块分页管理是 vLLM 按块哈希与引用计数共享的基础
  - to: block-table
    kind: builds-on
    note: 命中共享块时只改写请求逻辑块到物理块号的映射表，不复制显存字节
  - to: kv-cache-spec
    kind: builds-on
    note: 多缓存组如何编排与块长对齐边界见缓存规格页
  - to: chunked-prefill
    kind: builds-on
    note: APC 跳过已命中前缀后由分块预填充切分剩余未命中后缀；混合模型 align 模式要求开启分块预填充
  - to: linear-attention
    kind: builds-on
    note: 线性注意力递推状态没有逐 token 的 K/V，只能按边界状态档恢复
contradicts: []
updated: "2026-12-28"
origin: gap
rawSources:
  - raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

线上 Agent 工具定义、长系统提示词、RAG 参考文档和多轮对话有一个共同特点：每一轮发进来的前几千个 token 几乎一字不差，变化的只是最后一句新提问。**Prefix caching（前缀缓存，自动复用称 Automatic Prefix Caching，简称 APC）**专门省去这部分重复开销：它在单实例本地高带宽显存（**HBM**）的 [KV cache](kv-cache.md) 块池里，为写满的历史前缀块登记链式输入指纹；后来请求一旦对上指纹，直接零拷贝共享这些物理块，跳过已命中前缀的 [Prefill](prefill.md) 计算，只算末尾的新内容。在 vLLM V1（含 `vLLM Ascend v0.34.0` 主基线）中，生成式单组模型与混合注意力模型**默认全部开启**这一特性。

先划清它的管辖边界：本页讨论的是**单个引擎实例内部 HBM 块池**里的前缀复用。当冷前缀大到单卡 HBM 装不下、或者多副本 / 多 DP 之间要跨实例共享前缀时，需要叠加主机内存卸载（[KV cache CPU offload](kv-cache-cpu-offload.md)）或外部共享存储层（[KV Pool](kv-pool.md)、[LMCache](lmcache.md)、[UCM](ucm.md)）——而本地 Prefix Caching 始终是这些外延方案的第一级查表入口。

## 两条请求开头相同，开头要算两遍吗？

假设线上同时进来两条客服请求：**请求 A** 是「`[2,000 字产品手册 + 退换货规则]` + `帮我查订单 1024`」，**请求 B** 是「`[完全相同的 2,000 字产品手册 + 退换货规则]` + `帮我开发票`」。如果系统不记账，请求 B 进门时还得把那 2,000 字从头再算一遍 Prefill。

把它想成一间文书房：**每人各自重抄三卷相同红皮开场白，还是共享中央火漆封印卷宗柜、只在薄本上续写差异结尾**：

```wiki-diagram
file: prefix-caching-plate-wax-ledger
```

在 [PagedAttention](paged-attention.md) 把显存切成等长物理块之后，[KV cache](kv-cache.md)（键值缓存，保存各层已算出的历史 Key/Value 状态）天然按块存放。请求 A 算完共同开头后，写满的块就会打上链式指纹登记在池子里；请求 B 进场通过输入身份检查后，调度器只需把 B 的[块表](block-table.md)指向同一批物理块，各自不同的尾巴再写自己的新块：

```wiki-diagram
file: prefix-caching
```

为了看清省掉多少计算，先拿图里的 4 格示意块做一笔心算：假设每块装 $4$ 个位置，请求 B 输入 $10$ 个位置，前 $2$ 块（$8$ 个位置）命中：

| 两块共享前缀核算项（示意：每块 $4$ 位置，共 $10$ 位置） | 算式 | 结果 |
| --- | --- | --- |
| 命中的前缀位置数 | $2 \times 4$ | **$8$ 个**（跳过 Prefill 重算） |
| 本次仍须计算的位置数 | $10 - 8$ | **$2$ 个** |

缓存里只保存各层的 K、V，不存末层隐藏向量与词表分数。要选出回答的第一个词，仍需让提示词末位跑过最后一层，再由输出头算出未归一化词表分数（`logits`）供采样使用；本例这 `2` 个未命中位置正好完成这一步。如果整段提示词 100% 都在缓存里，引擎也绝不会把计算量降到 `0`，而是硬性留出至少最后 `1` 个位置重算（详见下文末词重算边界）。

落到 `v0.34.0` 主基线的标准单组模型 **`Qwen3-8B`**（BF16 权重，每 token 全层 KV 占 `144 KiB`，昇腾默认物理块长 `block_size = 128`，单块恰好 `18 MiB`）上：两条请求共享一段 `256` token 系统提示词时，请求 A 算完前 `2` 块（`Block 1, 2`）并登记链式哈希；请求 B 进场命中这两块后，调度器调用 `touch` 把引用计数从 `1` 增至 `2`，零拷贝共享 **`36 MiB`** HBM，直接跳过前 `256` token 的 Prefill，只算各自后面的独有问题。

## 为什么值得做，昇腾 128 块长与末词重算怎样影响命中率

**Prefix caching 直接省的是 Prefill 计算，从而压低首字时延 TTFT。** 命中的前缀位置不必重跑词嵌入（[Embedding](embedding.md)）、各层矩阵乘与注意力计算，长文档问答、多轮对话和固定工具列表的 Agent 场景收益最明显。

但要分清**省不掉的两件事**：第一，新后缀位置过注意力层时，依然必须从 HBM 读取全部可见历史（包括刚才命中的前缀块；稀疏注意力还须由索引器扫描对应历史，见[注意力的代价](attention-cost.md)）。第二，它不会跳过后续的 Decode（逐词生成）以及[投机解码](speculative-decoding.md)的草稿验证。共享物理块虽能间接省出显存容纳更高并发、提升整机吞吐，却不能把 Prefill 命中率直接等同于 Decode 每步加速比。

开启它的代价也很实在，共有三条：

- **Host CPU 哈希与查表开销**：调度器须按哈希粒度为写满的块计算指纹并查表，长输入、加密级哈希算法与高并发登记量都会增加主机侧 CPU 负载。
- **空闲块保留登记与淘汰维护**：引用归零的缓存块仍留在空闲队列里做 LRU（最近最少使用）淘汰管理，命中时需要从队列摘出并重新计数。
- **混合模型递推状态留档成本**：含[线性注意力](linear-attention.md)（如 **Mamba** 或 **KDA**）的混合模型没有逐 token 的 K/V，想从中间续算必须按块边界留出额外递推状态档。

如果业务里每条请求开头都不相同，或者共享开头短于一个可恢复块长，命中率恒为 `0%`，却白白承担 Host CPU 哈希开销——这时应当显式关闭它。而在昇腾上评估命中率，有两条和 GPU 直觉截然不同的硬边界必须先算清。

### 昇腾 `block_size = 128` 与上游默认 `64` 的对齐落差

上游 vLLM 的 `CacheConfig.DEFAULT_BLOCK_SIZE` 为 **`64`**，但昇腾 NPU 的向量化融合注意力算子按 `128` 块长做访存与对齐优化。启动时，昇腾平台在 `NPUPlatform.check_and_update_config` 里调用 `refresh_block_size`：只要未指定块长就设为 **`128`**；更关键的是，**对于普通非混合模型（除 `C8_MXFP` 要求 `512` 倍数与 `deepseek_v4` 允许 `32/64/128` 外），只要开启了前缀缓存或分块预填充（二者默认均为开启），哪怕你在命令行手传 `--block-size 16` 或 `--block-size 32`，昇腾也会打印 `Block size is set to 128 if prefix cache or chunked prefill is enabled.` 并把块长静默重置回 `128`。**

由于标准整块路径只复用**写满的完整物理块**，块长从 `64` 放大到 `128`，直接改变了短系统提示词的命中门槛：

| 共享系统提示词长度（单组标准模型） | 上游初值 `block_size = 64` 命中 | 昇腾默认 `block_size = 128` 命中 | 工程含义 |
| --- | --- | --- | --- |
| **`100` token**（简短角色设定） | `1` 块 = **`64` token**（`64%`） | **`0` 块 = `0` token**（`0%`） | 不足一整块，昇腾上完全不命中 |
| **`200` token**（常规提示词） | `3` 块 = **`192` token**（`96%`） | `1` 块 = **`128` token**（`64%`） | 末尾 `72` token 落入未满块，每次重算 |
| **`2,048` token**（长工具定义 / 文档） | `32` 块 = **`2,048` token**（受末词约束） | `16` 块 = **`2,048` token**（受末词约束） | 长前缀下整块对齐损耗迅速摊薄，接近 `100%` |

因此，在昇腾上设计 Prompt 模板时有两条朴素原则：第一，把静态不变的系统指令、工具清单和示例放在最前面，把时间戳、用户 ID、随机 `request_id` 等动态字段一律挪到末尾；第二，如果共用开头本身只有几十个 token，别指望传 `--block-size 16` 生效，它会被静默改回 `128`。

### 末词重算铁律：为什么 `256` 词全重复反而比 `257` 词多算 `127` 词

很多压测工程师遇到过一个反直觉现象：两条请求发送**一字不差**的提示词，为什么 TTFT 不为零，甚至长度为 `256` token 时重算量还比 `257` token 大？ 对普通生成，`get_max_cache_hit_length` 在总长减一、请求的读取限制和调用方上限中取最小值。

根因在于两道叠加规则：
1. **末词必须留出算 `logits`**：KV cache 只存历史 `K/V`、不存末层隐藏向量与未归一化词表分数（`logits`），引擎必须至少让最后一个 token 跑一遍前向，产出 `logits` 后再经 Softmax/采样或贪心直接取最大分选出第 1 个输出词。因此 `KVCacheManager.get_computed_blocks` 把单条请求的最大命中上限硬性封顶在：

   $$\text{max\_cache\_hit\_length} = \text{num\_tokens} - 1$$

2. **命中长度必须向下对齐到物理块边界**：`allocate_slots` 要求已算前缀进度 `num_computed_tokens` 对齐块长（昇腾单组默认 `128`）。把这两条规则代进两条仅差 1 个 token 的完全重复提示词，差异立刻浮出水面：

| 完全重复提示词总长（昇腾 `block_size = 128`） | 上限 `num_tokens - 1` | 向下对齐块边界后的实际命中 | 本次必须重算的 Prefill token 数 |
| --- | --- | --- | --- |
| **`256` token**（恰好 `2` 整块） | `255` | `1` 块 = **`128` token** | **`128` token**（整块退回重算） |
| **`257` token**（`2` 整块 + `1` 词） | `256` | `2` 块 = **`256` token** | **`1` token**（仅重算末词） |

所以千万不要看到 `256` token 重复请求只报 `50%` 命中率就怀疑缓存坏了——这正是 `num_tokens - 1` 遇上 `128` 块边界对齐的正常结果。

## 哪些块能被共享

一句话：**写满、指纹相同、登记还在、且每个缓存组都能从该位置续算——四个条件同时满足，才能共享。** 查表前还有一道请求级门槛：要求输出提示词逐词对数概率（`prompt_logprobs`）的请求，因为 KV cache 不保存词表分布，引擎默认将 `skip_reading_prefix_cache` 置为 `True`，直接跳过读取前缀缓存（仍正常写入缓存，不等于全局关闭）。

```wiki-diagram
file: prefix-caching-fig-hash-hybrid
```

上图把决定命中的两条主线画在一起：上半区展示链式块指纹如何把「前块哈希 + 本块 token + 额外身份键」串成链，交给共享池做引用计数（`touch`）与倒序淘汰；下半区以一条 `2,000` token 输入走过可缓存组为例，演示混合模型如何在「各可缓存组只能缩短候选命中长度」的规则下从 `2,000 → 1,920 → 1,280` 收敛到共同恢复边界（不可缓存的私有尾状态组已被过滤，不参与协商投票；详解见[混合注意力模型的多缓存组边界](#混合注意力模型的多缓存组边界)）。

- **链式块指纹（`block hash`）识别的是累计前缀。** 每一块的指纹都把「前一块指纹、当前块 token 序列、额外输入身份键」一起哈希（首块前驱为固定空哈希 `NONE_HASH`）。前文哪怕改了一个词，后续所有块的指纹都会连带断裂（哈希存在理论碰撞可能，并非数学恒等证明）。标准整块路径只登记写满的物理块，不足一整块的尾部默认不参与复用；部分尾块登记的跨版本条件见[缓存块分配](vllm-kv-block-allocation.md#版本差异)。
- **指纹认的是完整输入身份，不只是纯文本。** 在同一模型实例内，额外身份键按域注入：请求级隔离盐值 `cache_salt` 只注入首块 `B0`（随后沿链传递到整条前缀），[LoRA](lora.md)（低秩微调适配器）标识每一块均注入，多模态媒体指纹与直接输入的词嵌入（`prompt_embeds`）按与当前块重叠的 token 跨度注入。相同文字配不同图片、不同 LoRA 或不同 `cache_salt` 不会串用状态；反之，当文本前缀改动导致语言层 APC 失配时，单张媒体自身的视觉特征仍由视觉编码缓存 [`EncoderCacheManager`](multimodal-encoder-cache.md#encodercachemanager-如何独立于文本-prefix-caching-复用特征) 按独立媒体指纹复用，不必重跑视觉编码器（**ViT**，Vision Transformer）。跨实例共享还须满足 [KV Pool](kv-pool.md) 等外部缓存层的兼容条件。
- **登记仍在池中且须通过容量与依赖检查。** 命中查的是 Host CPU 内存里的「指纹 → 物理块」登记表；块一旦被驱逐覆写，登记即被抹除。此外，调度器在 `allocate_slots` 分配阶段会按本步已确定的非投机位置预先登记块号，随后 Worker 才在 NPU 上执行前向写入字节，因此“已登记”不等于显存字节已经落盘，递推状态层还须通过本步状态依赖检查。

## 池子的预算怎么分，满了怎么办

**没有单独的前缀缓存预算，也不要把“请求结束显存没降”误判成显存泄漏。** Prefix caching 不额外划拨专属显存，直接共用引擎启动时一次性切出的物理 KV 块池（详见 [KV cache 显存预算](kv-cache-memory-profiling.md)）。理解池子状态流转只需盯住 HBM 物理块的三种状态——这与[请求旅程](request-journey.md)及[请求收尾](request-teardown.md)里的还块链路完全咬合：

| 物理块在 `BlockPool` 中的状态 | `ref_cnt` 与队列位置 | 能否被新请求借走覆写 | 现象与工程含义 |
| --- | --- | --- | --- |
| **在途活跃块** | `ref_cnt > 0`，不在空闲队列 | **不能**（正在被至少 1 条在跑请求读写） | 真正锁定并发容量的块；命中此类块时 `touch` 只把 `ref_cnt + 1`，空闲块数不变 |
| **可驱逐缓存块（LRU）** | `ref_cnt == 0` 且带哈希，位于空闲队列尾部 | **随时可以**（按队头到队尾 LRU 淘汰） | 请求结束后还回池子的满块；**HBM 原地不清零也不归还 PyTorch/CANN**，所以 `npu-smi` 显存不变完全正常 |
| **无哈希空闲块** | `ref_cnt == 0` 且无哈希，插在空闲队列头部 | **优先借走**（LIFO 复用，不存可复用前缀） | 未写满的尾块、关闭 APC 时的块或不可缓存滑窗块；优先挪给新请求，保护队尾前缀 |

整套借还与淘汰围绕三条规则运转（底层数据结构见[缓存块分配](vllm-kv-block-allocation.md#引用计数什么时候大于-1共享登记与驱逐)）：

- **共享零拷贝（并发同起点除外）**：命中仍被在跑请求持有的块时，只给 `ref_cnt` 加 `1`；命中空闲队列里的可驱逐缓存块时，`BlockPool.touch` 把它摘出空闲队列、扣减空闲块数并将 `ref_cnt` 从 `0` 置为 `1`。两种情形都只改块表指针，不复制 HBM 字节；但若两条相同开头的请求在同一时刻并发起算、各自尚未完成块登记，池子仍可能暂时分配出两份相同内容的物理块（登记表允许同一指纹映射到多个物理块，不会事后合并）。
- **倒序归还与懒驱逐**：请求在 `SingleTypeKVCacheManager.free` 结束还块时，按逻辑块**倒序**送入 `free_blocks`——带哈希的满块从尾巴到开头依次追加到空闲队列尾端，因此序列最开头的共享前缀块排在最末尾、最晚被淘汰；而无哈希块直接插到队头优先挪用。所有旧指纹在归还时都不会立刻抹除，直到新请求调用 `get_new_blocks` 从队头弹走该块准备覆写时，才顺手调用 `_maybe_evict_cached_block` 抹去旧哈希。
- **池满按整条请求抢占**：命中空闲块同样要计入本步空闲块核验；一旦在途块挤满整个物理块池、连空闲队列都凑不齐新槽位，调度器宁可抢占整条低优先级请求退回等待队列，也不会借半截块（详见[池子不够时](vllm-kv-block-allocation.md#池子不够时宁可抢占也不借一半)）。

共享引用与倒序归还的动态过程，可在交互 3D 场景[块表中的缓存生命周期](block-table.md#scene-inference-mechanism-1)的“共享前缀”阶段直观观察。如果遇到“前缀命中率很高，但续算仍需额外回放准备”，需核对命中是否覆盖了滑窗缺失历史，详见 [SWA 有界回放](swa-bounded-replay.md#encoder-与-decoder-回放解决的是两件事)。

### 固定分块链式哈希 APC vs RadixAttention，以及与分块预填充和外部缓存的协同

业界本地前缀缓存主要有两条实现路线：**vLLM 的固定分块链式哈希 APC**，以及以 SGLang 为代表的 **RadixAttention（基数树，Radix Tree）**，两者在匹配粒度与索引开销上各有取舍：

| 对比维度 | vLLM 固定分块链式哈希 APC | SGLang RadixAttention（基数树） |
| --- | --- | --- |
| **索引结构** | 固定块长 `block_size` 的链式哈希表 `hash(前块哈希, 本块 token, 额外键)` | 压缩前缀树（Radix Tree），每条边存放可变长 token 序列 |
| **命中粒度** | 整块对齐（上游初值 `64`，昇腾默认 `128` token；不足一整块的尾部默认不命中） | 树边可在任意分叉点劈开；`page_size=1` 时达**逐 token 粒度**，分页部署（`page_size > 1`）仍向下对齐到页边界 |
| **查表与维护开销** | 逐块 $O(1)$ 哈希查找，无树节点分裂、合并与指针维护，与 [PagedAttention](paged-attention.md) 物理页天然对齐 | 命中与淘汰需维护树边劈分、节点引用和叶节点 LRU 驱逐队列，树管理略重 |
| **典型适用面** | 固定块分页执行器（含昇腾 `block_size=128` 向量化访存）、多组混合缓存按块对齐 | 多轮树状分支搜索、短分叉频繁、配合细粒度页减少尾部重算的场景 |

下面的交互沙盘把上述两条最容易产生直觉偏差的物理边界合在一张工作台上亲手推演：切到 **① `256 → 257` 块边界悬崖**，一键对比昇腾 `block_size = 128` 遇上 `num_tokens - 1` 上限时重算量为何从 `128` 骤降为 `1`（并可切换 `16 / 64 / 128` 对照块长影响）；切到 **② Agent 多轮前缀树**，在同一套 `200` 词共享 `Sys+Tools` 前缀、三支路工具调用分叉的 `5` 轮教学示意流量下调节 KV 池容量（`6～12` 块），同屏观察 vLLM 固定分块倒序 LRU 与 SGLang 变长基数树叶优先淘汰的命中率与驱逐落差：

```wiki-diagram
file: prefix-caching-fig-agent-tree
```

**与 [Chunked Prefill（分块预填充）](chunked-prefill.md) 的协同分工非常清晰：先由 APC 跳过已命中前缀，再由分块预填充切分剩余未命中后缀。** 请求进入调度时，`get_computed_blocks` 先查出连续命中的完整前缀块并直接推进已算进度 `num_computed_tokens`；随后分块预填充只对剩余未命中后缀按本步可用批预算切块计算。例如在空载示意下，一条 `10,000` token 输入若命中前 `4,096` token、单步预算 `2,048` token，引擎直接跳过前 `4,096` token，仅对后 `5,904` token 分 `3` 步完成 Prefill（$2048 + 2048 + 1808$）。带线性注意力的混合模型在 `align` 模式下，只要单步预算能跨过可留档块边界，调度器会把本步切分终点向下对齐到块边界以便状态落档；块长大于单步余量时，也允许先推进不落档的子块步，待跨过整块边界再落档。

**本地 HBM 装不下或多 DP / 多实例之间命中率被稀释怎么办？** 在 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md) 中，`Qwen3-30B-A3B` 并发 `c=16` 时，单引擎 `TP=4+EP=4` 测得前缀命中率为 **`25.5%`**；当横向扩为双 DP 引擎（`DP=2+TP=4+EP=8`）且轮询分发请求后，由于两个引擎各自维护独立的 `BlockPool`，单引擎实测命中率稀释到了 **`16.3% / 17.8%`**。一旦出现容量淘汰或跨实例稀释，就需要按需把本地 Prefix Caching 延伸到外层组件：

| 瓶颈场景 | 对应扩展层 | 与本地 Prefix Caching 的分工关系 |
| --- | --- | --- |
| 多副本 / 多 DP 之间随机派发，相同前缀被拆散 | [DP 请求路由](dp-request-routing.md) | 尽量把同前缀流量路由到同一引擎实例，先吃满本地 HBM 命中 |
| 单机冷前缀超过 HBM 块池容量、频繁被淘汰重算 | [KV cache CPU offload](kv-cache-cpu-offload.md) | 在宿主机内存建第二层冷前缀备份，本地未命中时异步 DMA 搬回 |
| 昇腾内置跨实例 / 跨节点共享前缀缓存 | [KV Pool](kv-pool.md) | 本地 `get_computed_blocks` 命中数是外部池查询起点，`AscendStore` 只补多出的整段 |
| 需挂载多级外部磁盘 / 共享文件存储或集中式 PD | [LMCache](lmcache.md) / [UCM](ucm.md) | 经 `KV connector` 接入的外部多级缓存框架，本地 HBM 仍先查表、未命中再由外层补齐 |

## 混合注意力模型的多缓存组边界

**在单组标准注意力模型（如 `Qwen3-8B`、`Qwen3-30B-A3B`）中，所有层共用同一套 `block_size = 128` 的物理块，只要前缀写满整块就能复用；但在同时包含全注意力与线性注意力的混合模型里，前缀复用必须跨所有缓存组求交集。**

调度器通过 `HybridKVCacheCoordinator` 在多组之间循环协商公共命中长度，核心规则只有一条：**各组只能缩短候选命中长度。** 从最长候选位置出发，逐组检查当前位置能否续算；只要有一组接不上，就把候选长度退回到该组能接上的最近边界，再让其余所有组重新核验，直到全部组停在同一恢复点：

- **全注意力 / 压缩注意力组（Full / MLA，多头潜在注意力）**：按物理块整块保存逐位置历史（稀疏变体还附带 `indexer` 稀疏索引器压缩键），要求整块写满、输入指纹匹配且登记仍在池中。
- **线性注意力 / 状态空间组（Mamba / KDA，门控核增量线性注意力）**：不存逐位置 K/V，只在块边界留下递推状态档。默认 `mamba_cache_mode="align"` 仅在调度步终点恰好落在块边界时留档（且强依赖开启分块预填充），旧状态档归还池子留作可淘汰缓存；恢复时只要目标位置恰好有档即可，前面跳过的位置用占位块（`null_block`）填充。
- **昇腾平台混合校验与不可缓存组过滤**：启动期，昇腾 `platform.py` 的 `update_block_size_for_backend` 在混合模型开启 KV 传输且走 `align` 模式时，即便手动关闭了本地前缀缓存，也会强制校验 `mamba_block_size` 为 `block_size` 整数倍；`patch_mamba_config.py` 对接 `AscendStoreConnector` 外部池时自动把 `mamba_cache_mode` 切到 `align`（纯 PD 分离不强切），并令 `mamba_block_size` 对齐 `block_size`。部分混合模型还含私有临时尾状态组（如 `indexer` 滑窗尾状态，不满足 `is_prefix_cacheable`），上游在解析多组哈希粒度前先过滤不可缓存组，再对剩余可缓存组求最大公约数，避免私有小块把哈希粒度拉碎。昇腾协调器读取前缀留存间隔 `prefix_cache_retention_interval`，并向各组传入哈希前瞻长度 `num_hash_lookahead_tokens`。在 DCP 下，即使 `align` 状态块和哈希块一样长，也可能启用部分哈希命中。前提是允许部分命中，而且每个可缓存组要么块长与哈希粒度相等，要么支持更细的查找。此外，昇腾 DSA 稀疏注意力层在底层回退到 `TRITON_MLA` 或 `FLASHINFER` 后端时会主动关闭前缀缓存。

对照前图下半区的多组对齐尺（示意：Full 组与 KDA 组逻辑块长为 `640` token，输入长 `2,000` token）：先由 Full 组按 `640` 整块向下砍到 `1,920`（$3 \times 640$）；接着 KDA 组检查发现此前只在 `1,280`（$2 \times 640$）留下 `align` 状态档、`1,920` 无档，于是把候选再砍回 `1,280` 并触发可缓存组重核；至于不满足 `is_prefix_cacheable` 的私有 KPool 尾状态组，调度器在 `find_longest_cache_hit` 协商中会直接跳过它（不投第三票），仅由 Full 组与 KDA 组共同收敛于 **`1,280`**——这就是「各可缓存组求交集、公共恢复边界受最严苛可缓存组卡死」的直观写照。如需核对异构 5 缓存组（`12` 层稀疏 MLA + `34` 层 KDA + 尾状态、`align` 模式下 `640` token 公共恢复边界）的历史双机完整推演明细，请直接阅读独立案例分册：[GLM-5.3-Flash 五组规格与前缀复用边界](glm-5-3-flash-kv-and-mtp.md#5-缓存组规格协商块表写入与前缀复用边界)。

## 昇腾上线配置、关闭与命中率观测

生成式单组与混合模型在 `v0.34.0` 下默认已开启前缀缓存；非生成式模型中，双向注意力 Embedding、采用 `MEAN`/`CLS`/`STEP` 池化的解码器模型以及 `attention_free`/`encoder_decoder` 模型默认关闭（采用因果注意力配 `LAST` 池化的模型仍支持 APC）。下面给出三段可直接复制运行的昇腾配置与观测命令（无行尾干扰注释）：

**配方 A：标准长前缀 / 多轮对话上线（显式开启 APC，可选更快的 `xxhash` 降低 Host CPU 哈希开销）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-8B \
    --served-model-name qwen3-8b \
    --tensor-parallel-size 1 \
    --gpu-memory-utilization 0.85 \
    --max-model-len 16384 \
    --enable-prefix-caching \
    --prefix-caching-hash-algo sha256 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'
```

- **为什么这样配**：默认 `sha256` 最稳妥且无额外依赖，适合多租户隔离场景（配合请求级 `cache_salt`）；若单机完全单租户且长上下文高并发下 Host CPU 成为瓶颈，可在安装 `xxhash` 包后改为 `--prefix-caching-hash-algo xxhash`。标准非混合模型无需再传 `--block-size 16`，昇腾默认就是 `128`。

**配方 B：短提示词（共用前缀不足 `128` token）或全唯一流量显式关闭 APC**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-8B \
    --served-model-name qwen3-8b \
    --tensor-parallel-size 1 \
    --gpu-memory-utilization 0.85 \
    --max-model-len 8192 \
    --no-enable-prefix-caching \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'
```

- **为什么这样配**：共用开头不足一个 `128`-token 物理块或每条请求前缀完全不同时，命中率恒为 `0%`，显式关闭可省去全部块哈希计算与哈希表维护成本。

**配方 C：上线核验块长改写与 Prometheus 真实命中率**

```bash
grep -E "Block size is set to 128|prefix caching" serve.log
curl -s http://127.0.0.1:8000/metrics | grep -E "vllm:(external_)?prefix_cache_(hits|queries)"
```

- **怎么看结果**：用 `vllm:prefix_cache_hits / vllm:prefix_cache_queries` 计算本地 HBM 真实 token 命中率；若挂载了 [KV Pool](kv-pool.md) / [LMCache](lmcache.md) / [UCM](ucm.md)，再对照 `vllm:external_prefix_cache_hits / vllm:external_prefix_cache_queries` 判断外部缓存收益。

## 块长覆写、命中稀释与启动冲突核对

按静默改写、运行期命中稀释与启动期校验三类场景汇总核对项：

| 场景与现象 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **静默改写：手传 `--block-size 16` 想抓短前缀却无效** | 非混合标准模型（非 `C8_MXFP` / `deepseek_v4`）在开启 APC 或分块预填充时，`refresh_block_size` 强制将非 `128` 块长重置为 `128` | 不报错，但日志打印 `Block size is set to 128...`，短于 `128` token 的前缀命中率归零；改由 Prompt 模板把静态前缀前置凑足整块 |
| **静默零命中：请求携带 `prompt_logprobs`** | 只要请求启用提示词对数概率，`SamplingParams` 默认置 `skip_reading_prefix_cache = True` 跳过查表 | 该请求 TTFT 不降但仍正常写缓存；仅在确需评估提示词概率时开启 |
| **静默安全风险：多租户共用空盐值** | 共享同一服务实例的不同租户未区分请求级 `cache_salt` | 共享相同前缀会命中同一缓存块并可能暴露计时侧信道差异；按租户注入不可预测的 `cache_salt`（注意它不是鉴权也不是显存配额） |
| **运行期稀释：扩多 DP / 多副本后命中率明显下滑** | 各 DP 引擎维护独立 `BlockPool`，随机或轮询路由会把同前缀流量打散（`910B3` `30B-A3B` 实测单引擎 `25.5%` → 双 DP `16.3%/17.8%`） | 接入前缀感知路由（[DP 请求路由](dp-request-routing.md)）或外挂 [KV Pool](kv-pool.md) / [LMCache](lmcache.md) / [UCM](ucm.md) |
| **运行期纯亏：短前缀或全唯一流量硬开 APC** | 业务共享开头普遍不足 `128` token 或每条开头均不相同 | 命中率为 `0%` 却持续付出 Host CPU 哈希与查表开销；显式传 `--no-enable-prefix-caching` 关闭 |
| **启动硬拦截：混合模型开 APC 却关分块预填充** | 含线性注意力层的混合模型走 `mamba_cache_mode="align"` 时，强依赖分块预填充做步终点对齐 | 启动直接触发断言 `Chunked prefill is required for mamba cache mode 'align'.`；保持默认开启分块预填充 |
| **显式 `--prefix-match-unit` 被拒绝** | 启用块哈希时，单组只能用本组有效块长。多组的匹配粒度须整除各可缓存组的有效块长，命中边界也要满足状态压缩对齐 | 不满足约束时抛 `ValueError`。先留空，再按实际缓存组与 DCP 分片核算 |
| **启动硬拦截：切换 `xxhash` 缺依赖或误判 CBOR 互通** | `--prefix-caching-hash-algo` 默认 `sha256`；选 `xxhash` / `xxhash_cbor` 需安装 `xxhash` 包 | 缺包启动报错；`cbor`（CBOR，简明二进制对象序列化格式）仅提供跨语言规范序列化，不能让不同模型或不同量化配置的缓存块互通 |

## 对照源码

### 源码位置

`v0.34.0` 的查表链路可沿请求给出的读取上限、哈希粒度和块池引用计数依次核对。

- **默认开关、哈希算法与指标定义**：`CacheConfig` 定义上游初值 `DEFAULT_BLOCK_SIZE = 64`、`prefix_match_unit`、`enable_prefix_caching = True`、`prefix_caching_hash_algo`（默认 `sha256`，可选 `sha256_cbor`、`xxhash`、`xxhash_cbor`）与 `prefix_cache_retention_interval`[C4]；`ModelConfig.is_prefix_caching_supported` 决定各模型类型默认开关（生成式单组、混合模型及因果注意力配 `LAST` 池化模型支持开启，双向/`MEAN`/`CLS`/`STEP` 池化及 `attention_free`/`encoder_decoder` 默认关闭），经 `EngineArgs._set_default_chunked_prefill_and_prefix_caching_args` 落地[C5]；`prompt_logprobs` 自动置位 `skip_reading_prefix_cache` 见 `sampling_params.py`，Prometheus 指标 `vllm:prefix_cache_hits/queries` 与 `vllm:external_prefix_cache_*` 见 `loggers.py`[C16]；官方设计与使用说明见上游文档[S2][S3]。
- **昇腾 `128` 块长重置与平台兼容校验**：`NPUPlatform.check_and_update_config` 调用 `refresh_block_size` 将默认块长设为 `128`，并在标准非混合模型开启 APC 或分块预填充时把非 `128` 块长静默重置为 `128`[C17]；`NPUPlatform.update_block_size_for_backend` 校验混合模型在 KV 传输 + `align` 下的 `mamba_block_size % block_size == 0`[C18]；昇腾 DSA 稀疏层对 `TRITON_MLA`/`FLASHINFER` 后端关闭 APC 见 `models/layer/attention/layer.py`。
- **命中查表、末词上限、引用计数与倒序淘汰**：`KVCacheManager.get_computed_blocks` 执行查表并调用 `get_max_cache_hit_length` 限制命中长度[C7][C24]，`allocate_slots` 按已确定非投机位置预先登记块号；`BlockPool` 的 `touch`、`free_blocks`（带哈希满块尾插 FIFO 做 LRU，无哈希块头插 LIFO 优先复用）与 `get_new_blocks` 懒驱逐 `_maybe_evict_cached_block` 见 `block_pool.py`[C11]，逻辑块倒序归还调用见 `single_type_kv_cache_manager.py`。
- **链式块指纹、多缓存组协商与昇腾补丁**：`generate_block_hash_extra_keys` 按域注入 LoRA、多模态、`cache_salt`（仅 `start_token_idx == 0`）与 `prompt_embeds`，`hash_block_tokens` 串联前块哈希生成链式指纹[C9]；`resolve_kv_cache_block_sizes` 解析调度与哈希粒度并校验 `--prefix-match-unit` 整除[C10]；`HybridKVCacheCoordinator.find_longest_cache_hit` 执行「各组只砍不涨」不动点协商[C14]；昇腾 `patch_kv_cache_coordinator.py` 读取留存间隔并校验部分命中条件[C25][C26]，按 `is_prefix_cacheable` 过滤不可缓存组[C19]，`patch_mamba_config.py` 对齐 `align` 块长并区分纯 PD 与 `AscendStoreConnector`[C20]。
- **架构对照、数值口径与待核边界**：SGLang RadixAttention 压缩前缀树与叶节点 LRU 驱逐见原论文[S1]；`Qwen3-8B` 单块 `18 MiB`、共享 `2` 块零拷贝 `36 MiB` 及 `100 / 200 / 256 / 257` token 对齐算例由 `144 KiB/tok` 与块长规则严格推出[D]；`4` 位置/块、`10,000` token 分块与 `2,000` token 混合对齐尺为教学示意设定[A]；并发同前缀未登记前可能暂时分配多份物理块、以及 `allocate_slots` 预登记早于 Worker 写盘与理论哈希碰撞属实现边界[!]；`910B3` 双 DP 命中率从 `25.5%` 降至 `16.3% / 17.8%` 实测见[Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)[M23]，混合模型 `align` 留档实际 TTFT 收益与高并发 Host CPU 哈希占比随负载与淘汰率波动，须在目标昇腾环境按同负载开关对照实测[I]。
