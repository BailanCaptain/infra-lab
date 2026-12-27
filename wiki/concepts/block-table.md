---
id: block-table
title: Block Table：请求里的第几个位置，落在缓存池的哪一格
type: concept
origin: gap
summary: >-
  块表的每一行都记着一条请求按顺序使用的缓存块号。即使这些块在显存里互不相邻，读旧位置和写新位置时也能查表找到对应的格子。
aliases:
  - Block Table
  - BlockTable
  - MultiGroupBlockTable
  - 块表
  - 块映射表
  - 逻辑块号
  - 物理块号
  - slot mapping
  - 槽位映射
chapters:
  - '02'
sources:
  - 'https://arxiv.org/abs/2309.06180'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/ModelRunner_prepare_inputs.md#L49-L62'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/ModelRunner_prepare_inputs.md#L153-L196'
  - 'vllm@ced6857a:vllm/v1/worker/block_table.py#L57-L260'
  - 'vllm@ced6857a:vllm/v1/worker/block_table.py#L288-L410'
  - 'vllm@ced6857a:vllm/v1/worker/gpu_input_batch.py#L348-L550'
  - 'vllm@ced6857a:vllm/v1/worker/gpu_input_batch.py#L582-L790'
  - 'vllm@ced6857a:vllm/v1/worker/utils.py#L330-L390'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_manager.py#L35-L85'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_coordinator.py#L66-L120'
  - 'vllm@ced6857a:vllm/v1/core/block_pool.py#L143-L203'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/block_table.py#L22-L165'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/block_table.py#L290-L529'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/block_table.py#L29-L114'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1295-L1315'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1615-L1640'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L1482-L1554'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L389-L426'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/utils.py#L284-L318'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L580-L598'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: paged-attention
    kind: builds-on
    note: PagedAttention 将显存池切成定长物理块按需借还，块表负责把逻辑块号翻译成物理块号
  - to: kv-cache
    kind: builds-on
    note: 块表与槽位映射决定新 token 的历史 K、V 实际写入和读取哪一格缓存
  - to: kv-cache-spec
    kind: builds-on
    note: 多缓存组如何编排及 block_size 含义由缓存规格定义，块表按组维护并展开内核块号
contradicts: []
updated: '2026-12-12'
legacyAnchors:
  异构旗舰对照glm-53-flash-的五张块表与块长展开: 多缓存组与两层块长分配块和内核页为什么可能不同
  混合模型的五张块表与两层块长展开: 多缓存组与两层块长分配块和内核页为什么可能不同
  放到-glm-双机r1-的-15-个块号进了哪几张表: 多缓存组与两层块长分配块和内核页为什么可能不同
  r1-的-15-个块号分别写进哪几张表: 多缓存组与两层块长分配块和内核页为什么可能不同
  为什么要一张表代价在哪: 请求里的第-p-个位置kv-该写进缓存池的哪一格
  分页布局和同名算子是两回事: 表怎样随请求变化槽位每步怎样算
  分配块与内核页可能不同: 大分配块到内核块的零搬运展开
  表本身占多少每步花多少: 落到标准模型-qwen3-8b全层单表与-cpu--npu-双端分工
  常见误解: 对照与启动断言边界
  生产边界与防坑速查表: 对照与启动断言边界
rawSources:
  - >-
    raw/sha256-09d9fe34460514f6a6c15a0c2b458d5d0989c7e35abbd7d6f08ae3b7be89359a.md
  - >-
    raw/sha256-60066a112b62266d1a64ee662bb2e7c96078f0778d6fcd89bdc26d5fc7f58546.md
  - >-
    raw/sha256-a9a1d51dedc32b21b632436524adce0ff490e3ad1e64ccc33b64b2b4c98864d8.md
---

## 请求里的第 p 个位置，KV 该写进缓存池的哪一格？

在上一站 [PagedAttention](paged-attention.md) 里，设备显存（HBM，高带宽显存）已经被预先切成了等长的物理块：普通追加按本步需要从空闲池领块，池里哪块空着就拿哪块，块与块在物理上不必挨着（至于分块为何能消除外部碎片并将单组末块未用空位收敛到 `B - 1` 格以内，见 [PagedAttention 末块边界](paged-attention.md#把显存切成等大的块用块表跨块读取)）。

物理块一旦散落在缓存池各处，Worker 每往前推进一个词，就必须回答一个具体的定位问题：**这条请求里的第 $p$ 个位置，它的 [KV cache](kv-cache.md) 究竟该写进整片缓存池的哪一格？**

请求自己从 `0` 往后连续数的块序号叫**逻辑块号**，缓存池里每块固定的编号叫**物理块号**（下文简称块号）。**块表（block table）**就是这两种编号之间唯一的翻译表——有了它，定位第 $p$ 个位置只需三步：

```wiki-diagram
file: block-table
```

上一页的请求 E 用 `[0, 2]` 就能找到两个块。为了再看清跨过两次块边界时怎样寻址，下面换一个更大的缓存池，仍然每块装 `4` 个位置（昇腾默认块长 `128` 的真实模型推演紧接在下节），假设请求 A 已经拿到 `[7, 2, 9]` 三个块，要定位第 `p = 6` 个位置（从 `0` 起算）：

1. **拆位置**：`6 ÷ 4` 商 `1` 余 `2`——它落在这条请求的**逻辑块 `1`** 里，块内偏移为 **`2`**。
2. **查块表**：读该请求对应行的第 `1` 列，拿到物理块号 **`2`**。
3. **算槽位**：缓存池里的所有格子从块 `0` 起拉平连续编号，物理块 $b$ 的第 $j$ 格对应编号 $b \times \text{块长} + j$。代入得 $2 \times 4 + 2 = 10$。这个全池统一的格子序号叫**槽位（slot）**，本步新算出的 K、V 就按它落槽。

这里有两个极易混淆的细节需要先厘清：第一，第 3 步加的是**块内偏移 `2`** 而不是完整位置 `6`（若误算成 `块号 × 块长 + 6`，一跨过首块就会越界写进别人的块里）；第二，**块表里存的只是 `4` 字节的 `int32` 整数块号，槽位也只是“池里第几格”的序号，两者都不是显存字节地址**——一格实际跨多少字节、落在哪一层张量，由具体层的缓存形状（层、KV 头数、头维与精度）决定。

同一条请求的三个物理块 `7、2、9` 中间夹着其他请求在用的块，但注意力算子只需顺着块表列的顺序逐块读取，就能还原出连续历史。只要还在当前已分配的块内往后写，更新的就只是槽位里的 K、V 数值，块表里的 `[7, 2, 9]` 本身一字不动。

下面的交互场景完整演示了这次写入与前缀共享：先看位置 `6` 查表落入**块 `2` 第 3 行（0 起算偏移 `2`）**，蓝色新行写入后块表仍保持 `[7, 2, 9]`（图中 K、V 各取两个示意通道，位置 `p` 的一行记为 `[p, p+1, p+2, p+3]`，块 `9` 已预留待写）；随后新来的**请求 B** 与刚才的**请求 A** 命中同一段已写满的前缀**块 `7`**，两条连线共指块 `7`，而块 `2` 仍由 A 独占；最后 A、B 依次结束，引用归零的块归还空闲池（原地旧数值不擦除，留待下次分配覆写）：

```wiki-scene
inference-mechanism:1
```

把刚才的寻址放大到 `Qwen3-8B` 的 `128` 格块，就能看清块表省下了什么：若按 `40,960` 的上限连续预留，即使只写一个位置也得一次留出 `320` 块；改用块表按需分配只领一块，最多空 `127` 格，继续增长时向块表追加新块号就行，避免连续区间不够时搬走已有数据（这个上界只算单组按需分配的末块，投机预留和混合缓存要另算；前缀命中时多个请求可以指向同一整块，后续追加不能覆盖共享内容）。

把这一站前后的四个相邻概念放在一起对照，各自的职责与更新频率一目了然：

| 概念 | 回答的问题 | 什么时候变化 |
| --- | --- | --- |
| **物理块号** | 缓存池里哪一块归谁借用 | 调度器分块、请求结束还块时（见 [KV 块分配](vllm-kv-block-allocation.md)） |
| **`block_table`（块表）** | 这条请求的第 `i` 个逻辑块对应几号物理块 | 请求借入新块、在批次内换行、或结束退场时 |
| **`slot_mapping`（槽位映射）** | 本步每个新 token 的 K、V 写进池里第几格 | **每一步前向都重新计算** |
| **缓存组（KV Cache Group）** | 哪些模型层共用同一张块表 | 服务启动时按 [KV cache 规格](kv-cache-spec.md) 定死 |

## 表怎样随请求变化，槽位每步怎样算？

**块表的一行对应的是当前批次里的一个“座位号”，而不是某条请求的永久身份。** 每张卡上的 Worker 进程在相邻两步之间维护一份持久批次（`InputBatch`），记录当前有哪些请求在跑、各自坐在第几行、已推进到第几个位置。请求 ID 与行号的映射保存在持久批次里；块表本身只是一片按行号读写的二维 `int32` 数组，每行配一个游标记录已填到第几列。行号一旦和请求错位，读写就会直接串进别人的历史。

因此，一条请求在运行期间**绝不需要每步重建整张块表**。CPU 上的块表只在以下五类低频事件发生时按行局部修改：

- **新请求入座（`add_row`）**：分配一个空行，游标归零，填入调度器首次分来的块号序列。
- **跨块边界追加（`append_row`）**：每当序列推进越过 `block_size` 的整数倍（例如块长 `128` 下跨过位置 `128` 或 `256`），逻辑块号加 `1`，从该行游标处往后追加新块号并前移游标。
- **请求完结退场（`clear_row`）**：将该行用过的列填回 `0`，游标归零。
- **批次压紧与重排（`move_row` / `swap_row`）**：中间某行退场留空时由 `move_row` 复制末尾活跃行的有效前缀，或由 `swap_row` 对调两行位置。
- **抢占后恢复**：当作新入座请求，填入重新分配的一批块号。

注意**块表里的 `0` 与槽位映射里的 `-1` 代表两种完全不同的“空”**：缓存池在启动时就把 `0` 号块永久弹出作为 `null_block` 占位，永不作为普通数据块分给请求，因此清零行时不会与真实数据块撞号。读表要用有效长度，不能假设搬行后的所有尾列都已清零；而槽位映射 `slot_mapping` 则固定用 **`-1`（`PAD_SLOT_ID`）** 表示“该位置跳过、禁止写入缓存”。排查张量日志时切勿把两套填充值混为一谈。

### 落到标准模型 Qwen3-8B：全层单表与 CPU ↔ NPU 双端分工

以 `v0.30.0` 主基线的标准稠密模型 **`Qwen3-8B`** 为例：它的 `36` 层全部是同构的标准 GQA，昇腾默认 `block_size = 128`。因此整座模型只有 **`1` 个缓存组、全层共用 `1` 张块表**，逻辑块与物理块一一对应。一条请求从位置 `0` 写到 `300` 的行内变化如下：

| 推进阶段（`Qwen3-8B`，单组 `block_size = 128`） | 逻辑块号与块内偏移 | 块表该行动作与槽位算式 |
| --- | --- | --- |
| 位置 `0–127` | 逻辑块 `0`，偏移 `0–127` | 入座写入首块 `b₀`；槽位 = `b₀ × 128 + 偏移` |
| 跨过 `pos = 128`（`128 ÷ 128 = 1` 余 `0`） | 逻辑块 `1`，偏移 `0` | 游标前移，向第 `1` 列追加新块号 `b₁` |
| 跨过 `pos = 256`（`256 ÷ 128 = 2` 余 `0`） | 逻辑块 `2`，偏移 `0` | 游标前移，向第 `2` 列追加新块号 `b₂` |
| 写入 **`pos = 300`**（`300 ÷ 128 = 2` 余 `44`） | 逻辑块 `2`，偏移 `44` | 块表不变，查第 `2` 列得 `b₂`，槽位 = **`b₂ × 128 + 44`** |

表本身占多少空间？块表的列宽在启动时按 `max_model_len` 一次性定死，行数按最大并发序列数 `max_num_seqs` 预留。`Qwen3-8B` 默认最大长度 `40,960`、块长 `128`，单行只需 $40960 \div 128 = 320$ 个 `int32`，即 **`1,280 B`（`1.25 KiB`）**；即便按 `max_num_seqs = 256` 留满 `256` 行，整张表也仅占 **`320 KiB`**（CPU 与 NPU 各存一份），相比单块 `18 MiB` 的全层 KV 张量几乎不占显存。

正因为“改表极低频、算槽位每步必做”，Worker 把两件事拆在了 CPU 与 NPU 两端协同完成：

```wiki-diagram
file: block-table-specimen-sync
```

- **步首异步拷表（CPU → NPU）**：每步准备输入之初，先调用 `commit_block_table(num_reqs)` 把前 `num_reqs` 个活跃行异步拷往 NPU，拷贝发出后 CPU 立刻继续准备其余输入元数据，传输与主机准备并行重叠。
- **NPU 并行算槽位（`num_reqs + 1` 路）**：在 NPU 上启动 `compute_slot_mapping` 并行核函数，前 `num_reqs` 路并发为各请求本步 token 算出槽位[^dcp-slot]；多出的 **`+1` 末路**专门把 `[num_tokens .. max_num_tokens)` 的补齐尾槽统一填成 `-1`（`PAD_SLOT_ID`），用来固定 [ACLGraph 图模式](acl-graph.md)录制与重放的输入张量尺寸。
- **读写分流**：NPU 侧的 `block_table[:num_reqs]` 直接传给融合注意力算子 **FIA**（`npu_fused_infer_attention_score`）或稀疏注意力算子 **SFA** 原地跨块**读**历史（为何常规路径走 FIA 而非同名独立算子见 [PagedAttention 读写路径](paged-attention.md#昇腾上为什么默认-128-个词一块何时变成-512)）；算好的 `slot_mapping` 则传给 `reshape_and_cache` 把本步新 K、V 精确散射**写**入目标格。

[^dcp-slot]: **上下文并行（DCP）槽位映射**：开启[上下文并行](context-parallel.md)将单条长序列历史跨多卡切分时，槽位按 `physical_block_size × DCP` 折算虚拟块并映射回本卡物理块，不归属本卡的位置直接填 `-1` 跳过写入。

## 多缓存组与两层块长：分配块和内核页为什么可能不同？

标准同构 GQA 模型（如 `Qwen3-8B`）全层共用一张块表，分配块长与算子读取块长完全一致。一旦换成混有线性注意力层（如 **Mamba**、**KDA**、**GDN**）或滑窗注意力层的异构混合模型，引擎就会按缓存组拆出多张块表（`MultiGroupBlockTable`，在二代运行器 ModelRunner V2 简称 **MRV2** 中为 `AscendBlockTables`）。所有缓存组仍从同一个物理块池借号，但用法各异：标准注意力组按位置换算 `slot_mapping`；线性状态组不算逐词槽位，块号直接作为固定大小递推状态页的编号；环形尾状态组（`is_circular`）每条请求仅占 `1` 格，且不支持跨卡上下文并行（`DCP = 1`）。

### 大分配块到内核块的零搬运展开

混合模型为了把不同类型层的单页显存字节数对齐到同一物理池，往往会把调度器借还的分配块长（源码中称 `physical_block_size`）设得比注意力算子原生支持的内核块长（`kernel_block_size`，部分昇腾源码中亦称 `logical_block_size`[^logical-size-term]）更大。

[^logical-size-term]: **源码 `logical_block_size` 命名辨析**：昇腾 `worker/block_table.py` 中的 `physical_block_size` 与 `logical_block_size` 指的是“调度分配块长”与“算子内核块长”两层尺寸；而本文与论文中的“逻辑块号”指请求从 `0` 起算的块序号，读源码时注意按上下文区分。

遇到两层块长不等时，Worker 会调用 `select_common_block_size` 选出能整除分配块长的公共内核块长，并在该组块表里把每个物理块号 $b$ **纯数学展开**为连续 $k = B_{\text{alloc}} / B_{\text{kernel}}$ 个内核块号 $kb, kb+1, \dots, kb+k-1$。HBM 里的缓存数据纹丝不动，按展开后的小块号算出的槽位与按大分配块直算完全恒等：

$$\text{slot}(p) = \left(kb + \left\lfloor\frac{p \bmod B_{\text{alloc}}}{B_{\text{kernel}}}\right\rfloor\right) \times B_{\text{kernel}} + (p \bmod B_{\text{kernel}}) = B_{\text{alloc}} \cdot b + (p \bmod B_{\text{alloc}})$$

昇腾 `v0.30.0` 启动期由 `refresh_block_size` 按四级优先级对齐块长：先满足 A5 `C8_MXFP` 的 `512` 倍数与 `deepseek_v4` 的 `{32, 64, 128}` 白名单，再走混合架构专属对齐，最后在常规模型开启前缀缓存或分块预填充时对齐到 `128`[^align-modes]。下图把这套对齐漏斗、`640` 分配块展开为 `5 × 128` 内核块（并附带 `GLM-5.3-Flash` 稀疏索引器 `indexer K` 每 `4` 词合并 `1` 池、按 `table[:, ::5] // 5 → b` 折回 `160` 池/块，且未凑满 `4` 词时写槽填 `-1` 跳过写入的特例），以及 `0` 与 `-1` 双套空标记放在同一画面对照：

[^align-modes]: **特定硬件量化与图加速术语**：**A5** 指昇腾 950 架构，其 `C8_MXFP`（微缩放 8 位块浮点 KV 量化）配合 **QFA** 量化融合注意力内核时要求块长为 `512` 的倍数；**`xlite`** 为轻量融合图加速模式，单看该项时只把大于 `128` 的块长降到 `128`。

```wiki-diagram
file: block-table-fig-size-alignment
```

至于异构混合模型 `GLM-5.3-Flash` 如何将 5 个缓存组、`R1` 首步 15 个块号（full `1` + 尾状态 `2` + KDA `12`）、`640 → 5 × 128` 展开及 `4.19 MiB` 五表总容量装进同一缓存池，请直接查阅独立全案分册：[GLM-5.3-Flash 5 缓存组规格协商与块表写入](glm-5-3-flash-kv-and-mtp.md#5-缓存组规格协商块表写入与前缀复用边界)。

### 对照与启动断言边界

在混合模型、上下文并行或跨版本升级排查块表相关异常时，可按以下四条源码约束快速核对：

| 现象 / 报错线索 | 触发条件与源码约束（`v0.30.0` 主基线） | 核对与处理 |
| --- | --- | --- |
| 启动抛 `None of the kernel sizes [...] can divide physical block size ... evenly` 或 `No common block size for ...` | 分配块长无法被内核块长整除（`physical_block_size % kernel_block_size != 0`），或同组注意力后端不存在公共内核块长 | 省略手动 `--block-size`，交由平台与模型对齐逻辑自动协商块长 |
| 启动或运行报 `Circular tail caches do not support context parallelism.` | 含 `is_circular` 环形尾状态缓存组的模型同时开启了上下文并行（`DCP > 1`） | 环形尾状态组每请求仅占 1 格且不支持跨卡切分，需保持 `DCP = 1` |
| 张量转储看到 `block_table` 大片为 `0`、`slot_mapping` 尾部大片为 `-1` | `0` 指向保留占位块 `null_block`，未用列也可能含旧值，应查有效长度；`-1`（`PAD_SLOT_ID`）为图模式尾槽补齐或非本卡位置跳过写入标记 | 属正常双套空值约定，切勿将块表中的 `0` 当作普通已分配数据块或将 `-1` 当作越界错误 |
| 升级 `v0.34.0+` 后找不到 `worker/block_table.py` | `v0.32.0rc` 起默认切至 MRV2，`v0.34.0` 起上游与昇腾均物理删除旧 V1 `worker/block_table.py` | 源码追踪与补丁迁移统一对齐 `vllm_ascend/worker/v2/block_table.py`（`AscendBlockTables`）及 `ops/triton/block_table/compute_slot_mappings.py` |

## 对照源码

### 怎么开与核心机制

块表常驻生效、无独立开关；在 `v0.30.0`（`vllm@ced6857a` + `vllm-ascend@c09d3e20`）主基线下，从调度建表到槽位计算的完整源码锚点如下（四版本路径迁移见上方版本切片）：

- **原理与按组建表**：PagedAttention 论文 §4 定义逻辑/物理块表[S1]，昇腾设计文档给出 `(max_num_reqs, max_model_len / block_size)` 与槽位四步换算[S2][S3]。调度侧 `KVCacheBlocks` 与 `KVCacheCoordinator` 按组分发块号并共享 `BlockPool`（`0` 号块固定弹出作 `null_block`）[C9][C11]。
- **行操作、异步提交与槽位计算**：持久批次 `InputBatch` 在请求增删、交换与压紧时调用 `BlockTable` / `MultiGroupBlockTable` 的 `add_row`、`append_row`、`clear_row`、`swap_row`、`move_row`[C6][C7][C12]；步首在 `model_runner_v1` 提前调用 `commit_block_table` 异步提交，再在 NPU 上调 `compute_slot_mapping`（V2 由 `AscendBlockTables` 接管）[C14][C15][C16]。
- **两层块长、四路对齐与同名算子门控**：`select_common_block_size` 选出同组公共内核块长，上游 `map_to_kernel_blocks` 与昇腾块表完成零搬运展开[C4][C8]；`refresh_block_size` 与 `NPUPlatform` 完成四路 `block_size` 对齐[C17][C18]；`using_paged_attention`（需具备 `PAGED_ATTENTION` 硬件能力、非 A5 且无投机解码）先排除不支持的情况，再为 `512` 维头提供回退。常规头维还要求 `FULL_DECODE_ONLY` 并匹配 `pa_shape_list`，该名单默认空[C19][C20]。
- **算例口径**：块长 `4` 与块表 `[7, 2, 9]` 为便于手算与 3D 联动演示的教学设定[A]；`Qwen3-8B` 单行 `320` 格（`1.25 KiB`）与 `256` 行 `320 KiB` 表容量由 `max_model_len = 40,960` 与 `int32` 精确推出[D]；拷表与 CPU 准备的实际重叠收益需结合真机 profiling 确认[I]。
