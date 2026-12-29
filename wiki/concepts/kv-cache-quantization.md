---
id: kv-cache-quantization
title: KV cache 量化：以 INT8 C8 为例，历史怎样存窄再读回
type: feature
legacyAnchors:
  放到-glm-双机这套部署没有开-kv-cache-量化: 页和整卡为什么不一定跟着减半
  复杂异构实战对照glm-双机为何未启用与定块边界: 页和整卡为什么不一定跟着减半
  异构混合模型对照稀疏-mla-缓存精度边界与重定块推演: 页和整卡为什么不一定跟着减半
  异构混合缓存定块边界为什么潜向量压窄后块数不直接翻倍: 页和整卡为什么不一定跟着减半
  假如只把潜向量压成-1-字节块数会翻倍吗: 页和整卡为什么不一定跟着减半
  怎么开与报错速查: 启动配方与排障速查
  开销和什么时候别开: 什么时候该开什么时候别开
  常见误解: 各量化路径约束核对
  生产边界与防坑速查表: 各量化路径约束核对
  昇腾-v0300-上的四条-kv-cache-量化路与-pd-分离边界: 昇腾的五条-kv-cache-量化路径与-pd-分离边界
summary: >-
  KV cache 量化把每层历史 k、v（或潜向量）压缩成更窄的数值格式，以省下缓存显存与解码读取带宽。本页基于 v0.34.0 以 INT8 C8 为例演练写入量化与读取缩放，区分元素载荷、按页分配与整卡容量，并系统对照昇腾五条缓存量化路径、PD 分离传输守卫与可复用启动配方。
aliases:
  - KV Cache Quantization
  - C8
  - KV Cache 量化
  - KV 缓存量化
  - 缓存量化
  - INT8 KV cache
  - FP8 KV cache
  - KIVI
  - KV cache 低比特量化
  - kv_cache_type
  - enable_c8_quant
  - fa_quant_type
  - enable_sparse_sfa_c8
  - enable_sparse_li_c8
  - KV 量化
  - W8A8C8
  - C8-MXFP
  - MXFP8 KV
  - TurboQuant
  - turboquant_4bit_nc
  - FA 量化
  - '--kv-cache-dtype'
chapters:
  - '04'
sources:
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/modelslim_config.py#L1247-L1287'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/modelslim_config.py#L605-L644'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/kv_cache/kv_c8.py#L108-L140'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L587-L603'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L1466-L1533'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L1609-L1860'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L999-L1014'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1154-L1177'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/kv_cache/mxfp_c8.py#L51-L103'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_c8_mxfp.py#L384-L496'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_c8_mxfp.py#L861-L889'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/kv_cache/turboquant/config.py#L15-L108'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/utils.py#L263-L315'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L978-L1020'
  - 'vllm@62d4bc3c:vllm/config/cache.py#L114-L294'
  - 'https://arxiv.org/abs/2402.02750v2'
  - 'https://docs.vllm.ai/en/v0.25.0/features/quantization/quantized_kvcache/'
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L2132-L2441
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/kv_cache/hif8_c8.py#L17-L90'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1544-L1559'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/kv_cache_dtype_handlers.py#L21-L87'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/fp8_config.py#L24-L80'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/fp8_block.py#L17-L36'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: quantization
    kind: builds-on
    note: 一个数怎样压成 8 位、偏移（零点）是什么在量化页，本页讲这些数放进缓存以后怎样写、怎样读
  - to: kv-cache
    kind: builds-on
    note: KV cache 为什么要存、存多少、每步怎样读在那一页，本页讲把它存窄以后省下什么、付出什么
  - to: mla
    kind: builds-on
    note: MLA 缓存的是潜向量，MLA 模型上被压的就是这条潜向量
  - to: kv-cache-spec
    kind: builds-on
    note: 改精度改的是缓存规格里的字段，实际每页几个位置、怎样对齐看规格页
  - to: low-precision-formats
    kind: builds-on
    note: INT8 C8、FP8、MXFP8 与 4-bit TurboQuant 的元素位域与块缩放规则由低精度格式页定义
  - to: ascend-flash-attention
    kind: builds-on
    note: C8 与 MXFP8 分页缓存读取直接受昇腾融合注意力与量化注意力算子的分块及页大小约束
contradicts: []
updated: '2026-12-28'
origin: direct
---

## KV cache 量化是什么？

[KV cache](kv-cache.md)（键值缓存）保存已处理位置的上下文历史，模型在解码（Decode，逐词生成）阶段每走一步都要回头通读它。**KV cache 量化（KV cache quantization）**把每层保存在设备显存里的历史键值（或潜向量）压缩成位数更窄的数值格式，同时省下缓存显存与解码阶段的显存读取带宽。以昇腾上最常用的 **`INT8 C8`**（Cache 8-bit，8 位整型缓存）为例：新位置写入缓存时，先通过[量化](quantization.md)把 16 位脑浮点 **`BF16`**（2 字节/数）压成 8 位整数 **`INT8`**（1 字节/数），读取时再乘回缩放系数（`scale`）参与注意力（Attention）计算；此外，按硬件代际与模型注意力结构不同，昇腾还提供微缩浮点 **`MXFP8`**（每 32 个 8 位浮点元素共用 1 字节指数尺度）、面向融合注意力的 **FA 量化**与 4 位压缩 **`TurboQuant`** 等独立分支（下文逐块算例以 `BF16 → INT8` 为准，其余分支在后文并排对照）。

压缩对象取决于模型所用的注意力结构。普通注意力（含分组查询注意力 **GQA**，即多个查询头共读同一组键值头）的 `INT8 C8` 路径会同时压缩 `k`、`v` 两张缓存；多头潜在注意力 **[MLA](mla.md)** 缓存的是各头共用的低维潜向量外加旋转位置编码（**RoPE**）片段——后文的 FA 量化只压潜向量、保留 RoPE 原精度，而稀疏注意力缓存量化则另有块内打包规则，不能把所有模型的缓存简单当成同一张被压窄的张量。

```wiki-diagram
file: kv-cache-quantization-intuition
```

上排按 `BF16` 存：留给缓存的这段显存装得下 4 块。下排是同样大小的显存改按 `INT8` 存：每块装的位置数不变，每个数只占一半宽度，于是装得下 8 块，理想历史容量翻倍。代价是写入时多一步「压成 8 位」，读取时多一步「乘回系数」。本页主讲的静态 `INT8 C8` 实现为每层 `k`、`v` 各配一套缩放系数与偏移（零点），随模型权重常驻显存，图中的缓存池只计算块内元素载荷，不含这套静态参数。

## 为什么需要：缓存会占满显存，decode 每步都要读它

**先看标准全注意力、各层各自保存历史的场景：缓存载荷随历史长度和并发请求数线性增长，解码每步都要读遍可见历史。保持元素数量、分页大小与访问方式不变，把 `BF16` 改成 `INT8` 后，历史元素的逻辑字节数减半。** 滑动窗口、稀疏选块、跨层共享和线性注意力会改变保留或读取的状态范围，不能直接套用这一简单减半模型。

先看容量开销。沿用 KV cache 页的教学示意模型（每层 8 个 KV 头、每头 128 维，共 32 层），`BF16` 下一条 4,096 词（token）的请求占 512 MiB，16 条并发就是 8 GiB（推导见[存一份要多少](kv-cache.md#存一份要多少从一个位置一层往上乘)）。留给缓存池的高带宽显存（**HBM**）在启动时一次切定，装满后新请求只能排队，甚至抢占已在运行的请求（见[省了重算，要付什么代价](kv-cache.md#省了重算要付什么代价)）。同样 8 GiB 改按 `INT8` 存，理想条件下可容纳 32 条同长请求，或让 16 条请求的上下文长度翻倍。

落到全站 `v0.34.0` 主基线的两款标准标尺模型（以下为静态字节公式推导，单卡未切分口径，随权重常驻的静态缩放系数另计）：

| 标准标尺模型（`v0.34.0` 静态公式推导） | 层数与每层 KV 形状 | `BF16` 每词缓存载荷 | `INT8 C8` 每词元素载荷 | `4,096` 词单请求元素载荷对比 |
| --- | --- | --- | --- | --- |
| **`Qwen3-8B`**（稠密 GQA） | `36` 层，`8` 头 × `128` 维 | `144 KiB`（`147,456 B`） | **`72 KiB`**（`73,728 B`） | `576 MiB` → **`288 MiB`** |
| **`Qwen3-30B-A3B`**（稀疏混合专家 MoE GQA） | `48` 层，`4` 头 × `128` 维 | `96 KiB`（`98,304 B`） | **`48 KiB`**（`49,152 B`） | `384 MiB` → **`192 MiB`** |

如果改开动态块缩放的微缩浮点 `MXFP8` 缓存（`--kv-cache-dtype mxfp8`），每 `32` 个 `1 B` 元素还要额外存 `1 B` 共享指数尺度（即每数约 `1.03125 B`）：按静态公式推算，`Qwen3-8B` 每词载荷约为 `74.25 KiB`，`Qwen3-30B-A3B` 约为 `49.5 KiB`，且内核块固定 `512`、调度块须为 `512` 的整数倍。

再看带宽开销。标准全注意力在解码阶段通常只给 1 个新位置算 `q`、`k`、`v`，再与全部可见历史打分、加权求和。把历史压成 8 位后，同一组元素的理论读取字节减半；只要这段显存读取是吞吐瓶颈，就有机会降低等待时间。但真实 HBM 流量与耗时还受分组查询头复用、算子分块、片上缓存命中、缩放系数读取与格式转换影响；**目前 `C8` 端到端吞吐、TPOT 与精度对比暂无本站 `Ascend 910B3` 真机实测**（本站 910B3 实测档案仅归档了未校准 GQA 直传 `int8` 的启动报错标本，见后文排障章节），上线收益须在目标机与目标权重包上以真机压测与时间线确认。

**缓存量化的三处固有代价：**

- **误差永久留在历史里。** 一个位置的 `k`、`v` 只在写入时压缩一次，后续每一步解码读到的都是这份近似值，不会重算纠偏：`k` 的误差偏置注意力打分，`v` 的误差直接进入加权输出。
- **读出侧必须认得缩放系数。** 注意力算子要么边读 8 位边乘回系数，要么先把历史展开回一份临时 `BF16`；后一种做法会多占临时显存并增加一次格式转换，下文展开。
- **静态方案的系数须离线校准。** `INT8 C8` 采用静态缩放系数，由量化工具离线算好写入权重包、推理期不再动态调整；若真实激活值超出预设范围，就只能硬截断。

它和[权重量化（W8A8）](quantization.md)同属「降位宽 + 乘系数」，但对象与时机完全不同（开启 `W8A8` 只管权重和激活，缓存精度由权重包 `kv_cache_type` 或 `--kv-cache-dtype` 单独控制）：

| 对比项 | 权重量化（`W8A8`） | KV cache 量化（如 `INT8 C8`） |
| --- | --- | --- |
| 压缩对象 | 模型参数矩阵，加载后不变 | 推理期生成、随请求增长的历史 `k`、`v` 或潜向量 |
| 压缩时机 | 权重离线压一次；激活每次前向现压 | 每个新位置写进缓存时压一次 |
| 节省目标 | 权重显存，以及每步读权重的字节 | 缓存池显存，以及解码步读历史的字节 |

## 一个缓存块怎样压下去、读回来差多少

**写入时每个数乘上缩放系数的倒数、加上偏移（零点），四舍五入成整数，再截断到 `−128…127`；读回时乘回缩放系数。在静态 `INT8 C8` 实现里，系数最细可以精确到每一维各配一个。** 单个数的缩放与零点原理见[量化页](quantization.md#一个数怎样压下去再还原回来)；下面直接看放进缓存块后，数值误差和页字节各如何变化。

### 写进缓存：误差从哪来

取一个缓存块里 $k$ 的某一维，三个位置上的原始值是 $1.0, 1.006, 1.7$；设这一维的缩放系数 $s = 0.0125$、偏移取 $0$（教学示意数）：

$$q = \text{clamp}\!\left(\text{round}\!\left(\frac{x}{s}\right),\, -128,\, 127\right), \qquad \hat{x} = s \cdot q$$

| 位置（教学示意：$s = 0.0125$，偏移 $0$） | 原值 $x$ | 写入整数 $q$ | 读回值 $\hat{x} = s \cdot q$ | 误差与类型 |
| --- | --- | --- | --- | --- |
| 位置 0 | $1.0$ | $\text{round}(1.0 \div 0.0125) = \mathbf{80}$ | $0.0125 \times 80 = \mathbf{1.0}$ | $0$（原样还原） |
| 位置 1 | $1.006$ | $\text{round}(80.48) = \mathbf{80}$ | $0.0125 \times 80 = \mathbf{1.0}$ | 差 **0.006**（舍入误差） |
| 位置 2 | $1.7$ | $\text{clamp}(136, -128, 127) = \mathbf{127}$ | $0.0125 \times 127 = \mathbf{1.5875}$ | 差 **0.1125**（截断误差） |

这一例里舍入误差最多半格（`0.00625`）；而 `1.7` 超出了 `127 × 0.0125 = 1.5875` 上限，被硬截断在 `127`。若把 $s$ 调大到 `1.7 ÷ 127 ≈ 0.0134`，截断消失，但最大舍入误差会升至约 `0.0067`；格子精细度与量程宽度的取舍见[量化页](quantization.md#一个数怎样压下去再还原回来)。实际权重包里的系数和偏移由离线校准配方决定。

**为什么按维分别配系数？** 同一个注意力头里不同维度的数值范围可能相差数倍。如果整层共用一把尺子，就必须迁就数值最大的那一维，范围较小的维度只能挤在极粗的格子里；按「KV 头 × 头内维度」逐格配系数与偏移（`k`、`v` 各一套），各维就能各自取最合适的量程。采用[张量并行（TP）](tensor-parallel.md)把 KV 头分到多张卡时，每张卡只加载分给自己那几个头的系数。

### 一块省多少：有效数据减半，按页分配也减半

设本卡单层有 2 个 KV 头、每头 64 维，一条请求的历史有 100 个位置，每页装 32 个位置（教学示意数）。所需页数为 $\lceil 100 \div 32 \rceil = 4$ 页（共 $4 \times 32 = 128$ 个槽位），下式前导系数 `2` 代表 `k`、`v` 两张缓存：

$$B_{\text{valid}}(\text{dtype}) = 2 \times 100 \times 2 \times 64 \times b, \qquad B_{\text{alloc}}(\text{dtype}) = 2 \times 128 \times 2 \times 64 \times b$$

| 存储格式（2 个 KV 头 × 64 维，100 位置，32 位置/页示意） | 有效数据（100 位置） | 按页实际分配（4 页 = 128 位置） |
| --- | --- | --- |
| **`BF16`**（$b = 2\text{ B}$） | $2 \times 100 \times 2 \times 64 \times 2\text{ B} = 51{,}200\text{ B} =$ **50 KiB** | $2 \times 128 \times 2 \times 64 \times 2\text{ B} = 65{,}536\text{ B} =$ **64 KiB** |
| **`INT8`**（$b = 1\text{ B}$） | $2 \times 100 \times 2 \times 64 \times 1\text{ B} = 25{,}600\text{ B} =$ **25 KiB** | $2 \times 128 \times 2 \times 64 \times 1\text{ B} = 32{,}768\text{ B} =$ **32 KiB** |

```wiki-diagram
file: kv-cache-quant-fig-clip-and-pages
```

最后一页只填了 4 个位置（`100 − 96`），余下 28 个空槽，两种格式空出的槽数完全相同。静态参数另计：`k`、`v` 各一套系数与偏移，每套 `2 × 64 = 128` 个数，这一层固定共 `512` 个数，不随序列变长而增长。这里有效数据与按页分配都精准减半，前提是每页保持 32 槽且无额外对齐变动；[后面一节](#页和整卡为什么不一定跟着减半)会说明这个前提何时失效。

## 读回来：decode 直接读 8 位，prefill 接历史时先展开

**沿单实例（不做预填充/解码分离）、输入为 `BF16` 的普通 `INT8 C8` 路径走一遍：新 `k`、`v` 压缩后写入 5D 分形（NZ）分页池，读取则按执行阶段分三条路。** 解码（Decode）由融合推理注意力算子直接读分页 `INT8`；预填充（Prefill）若全是新词且浮点 `k`、`v` 仍在手里，直接复用这份浮点值；预填充一旦要接续历史，则先按块表收拢（gather）并反量化成临时连续张量再算注意力（图中读回 `BF16` 是因输入为 `BF16`，源码实际转成与查询张量 `query` 相同的精度）。预填充/解码分离的生成方、图捕获与 `MXFP8` 另有入口。

```wiki-diagram
file: kv-cache-quantization
```

在普通注意力模型开启 `INT8 C8` 时，写入所需的块表（block table）与槽位映射来自引擎的输入准备步骤（见[位置怎样找到缓存写入处](prepare-inputs-flow.md#位置怎样找到缓存写入处)）。按图中的编号顺序走一遍：

1. 本层为当前新位置算出 `k`、`v`，此时仍是 `BF16`；非纯解码步先保留这份浮点引用，供第 4 步直接复用。
2. 逐通道乘缩放系数的倒数、加偏移、四舍五入并截断至 `[-128, 127]`，得到 `INT8`。
3. 经 5D 分形视图按槽位把 `INT8` 写入分页缓存池；仅触碰本步新词对应的槽位，不改写已有历史块。
4. **预填充无历史**（整段提示词全由本步新算）：直接用第 1 步手中的浮点 `k`、`v` 走 `TND`（`[Total_tokens, Num_heads, Head_dim]` 紧致变长拼接）布局算注意力，不回读分页缓存池，零反量化开销。
5. **预填充接历史**（命中[前缀缓存（Prefix Caching）](prefix-caching.md)旧块，或[分块预填充（Chunked Prefill）](chunked-prefill.md#历史状态必须跨段延续)的后续分块）：先按块表把用到的 5D 分形块收拢并转成连续普通排布（ND），用有效位掩码去掉块尾空槽，再乘回缩放系数展开回浮点 `k`、`v` 才算注意力。这张临时张量会额外占用显存并引入格式转换开销。
6. **解码（Decode）**：昇腾融合注意力算子拿到块表和 `k`、`v` 静态系数，断言页长为 32 的倍数后，直接按 `BNSD`（`[Batch, Num_heads, Seq_len, Head_dim]`）布局边读分页 `INT8` 边乘回系数，无需展开整段历史副本，显存读取量真正落在 8 位字节上。

因此，反量化开销不只发生在命中前缀缓存时：分块预填充的后续分块天然要接续前面留下的历史，也会走第 5 步展开。当解码与预填充混在同一批执行时，解码子批仍走第 6 步直读 8 位；而预填充子批按整批分路——只要这批里有一条预填充要接历史或浮点 `k`、`v` 不可用，整批预填充都会走第 5 步展开，连同本步刚写入的新位置也会以 8 位近似值读回。

**关键实现细节：分页读回只乘缩放系数，不减偏移。** 写入时源码加了偏移（`offset`），但解码融合算子接口未传入偏移，预填充接历史展开也只乘缩放系数（源码按对称量化处理）；只有不分页的旁路才先减偏移再乘系数。要让读写数学口径一致，静态 `C8` 权重包必须采用**零偏移（对称量化）配方**；源码不会在加载期主动拒绝非零偏移，上线前务必核对权重包元数据。

## 页和整卡为什么不一定跟着减半

**元素位宽减半，只保证有效数据字节减半。每页槽数约束、混合状态页对齐、非 KV 类状态以及临时展开工作区，都会让按页分配和整卡显存偏离「恰好减半」。**

- **每页槽数有硬约束。** `INT8 C8` 的解码（含混合批里的解码部分）读分页缓存时，要求每页位置数（`block_size`）必须是 **32 的倍数**；而微缩浮点 `MXFP8` 更要求内核块固定 **512**、调度块为 **512 的整数倍**，大页会放大短请求末页的空槽比例。
- **混合架构要按最重状态对齐页大小。** 同一个缓存池同时存放多类状态时，vLLM 会把不同层的物理页对齐到统一尺寸（见[页大小不同的层怎样放进同一个池](kv-cache-spec.md#页大小不同的层怎样放进同一个池)）。某一类缓存压窄后，逻辑块长与每页空余都会随之重算；异构混合模型（如稀疏 MLA 与线性注意力状态混池）把潜向量压成 1 字节后逻辑块长被迫拉大、总块数反而不会翻倍的完整算例，归档在[GLM 双池状态与 MTP 分册](glm-5-3-flash-kv-and-mtp.md#混合模型批调度偏差与-kv-量化重定块推演)。
- **并非所有缓存都是逐位置增长的 `k`、`v`。** [线性注意力（Linear Attention）](linear-attention.md)保存的是每请求定长递推状态，[稀疏注意力（Sparse Attention）](sparse-attention.md)还带有索引器（Indexer）自己的缓存；只压主缓存，推不出全部状态或整卡显存都减半。
- **临时工作区在缓存池之外。** 预填充接历史展开（`_dequant_paged_kv_to_dense`）按 `B` 条预填充请求 × 每条最长块表宽 `W` 块 × 每页槽数 `S` 收拢整块 `k` 与 `v`：仅收拢后的 `INT8` 暂存张量即占 $2 \cdot B \cdot W \cdot S \cdot H \cdot D$ 字节（例如 `Qwen3-8B` `H=8, D=128, S=128` 下，`B=8` 条请求各含 `W=32` 块［`4,096` 词］仅收拢阶段即需 $2 \times 8 \times 32 \times 128 \times 8 \times 128 = \mathbf{64\text{ MiB}}$，随后 `.contiguous()` 重排与乘回 `BF16` 输出还将产生额外临时副本）。

评估真实容量收益时，必须读取冷启动后的最终[缓存规格](kv-cache-spec.md)，把有效载荷、按页分配与临时工作区分开核算。

## 昇腾的五条 KV cache 量化路径与 PD 分离边界

先按注意力结构选缓存格式，再查硬件和权重包。昇腾通过 `@register_kv_cache_dtype` 注册各格式的存储类型。`--kv-cache-dtype` 选择缓存，`fp8_mode` 决定分块 FP8 权重怎样计算，两者独立。

例如，昇腾 950 用 `fp8_mode="mxfp8"` 把分块权重重定量为 MXFP8，缓存仍可按模型配方单独选择。切到 `"native"` 会保留权重原有的 `128×128` 分块和尺度，须关闭动态 EPLB，MoE 还要求 `enable_fused_mc2=0`。A2/A3 加载分块 FP8 权重时会抛出 `NotImplementedError`，改缓存类型也无法绕过这项检查。

| 路径 | 适用注意力与硬件 | 压缩对象与目标格式 | 启用入口与缩放系数来源 | 页大小与主要限制 |
| --- | --- | --- | --- | --- |
| **`INT8 C8`** | 普通注意力 / GQA（昇腾 Atlas A2/A3［910B/910C］与昇腾 950［A5］） | `k`、`v` 双缓存压成 `INT8` | ModelSlim 权重包 `quant_model_description.json` 写 `kv_cache_type: C8` 及每层 `k_proj.kv_cache_scale`，启动配 `--quantization ascend` 与 `--kv-cache-dtype int8` | `block_size % 32 == 0`；分页读回须零偏移；PD 分离禁普通 `MooncakeConnector` |
| **`MXFP8 C8`** | 标准全注意力（主要面向支持原生 FP8 的硬件，如昇腾 950［A5］） | `k`、`v` 载荷均存 `FP8 E4M3`（`float8_e4m3fn`）并配 `E8M0` 指数尺度：`k` 沿头维动态分组量化，`v` 沿块内序列轴按通道静态 `E8M0` 缩放 | 经 `--quantization ascend` 激活 ModelSlim 分派并显式传 `--kv-cache-dtype mxfp8`（兼容逐层 `fa_v.scale`，缺配方时 V 尺度回退中性 `127`；若同时声明 `fa_quant_type` 则自动让位给 `MXFP8`） | 内核块固定 **512**、调度块为 **512 的整数倍**（未显式传 `--block-size` 时自动改写为 512），且要求 **`head_dim % 64 == 0`**（成对打包 32 元素尺度）；统一走量化融合注意力算子（QFA）；拒绝 PCP/DCP、非因果掩码与滑动窗口 |
| **FA 量化** | 多头潜在注意力（MLA） | 仅压 `K` 侧潜向量，保留 `V` 侧位置编码（RoPE）原精度；支持 FP8 注意力的硬件（A5）压 `FP8`，A2/A3 压 `INT8` | 权重包 `fa_quant_type` 非空且带 `fa_k.scale`，并须在启动时传 `--kv-cache-dtype fp8` 或 `int8` | A5 上全实例生效；A2/A3 上仅在 PD 分离的解码消费端（KV consumer 且非 producer）逐层生效 |
| **HiF8 C8** | 昇腾 950PR/950DT，稀疏 MLA | 每词元 `kv_lora_rank` 字节的潜在 KV，按 `uint8` 存放 | `--kv-cache-dtype hif8` 与 ModelSlim `QK_HIF8_PER_TENSOR` | PCP、DCP 均为 1，Q 与潜在 KV 各用一个尺度 |
| **`TurboQuant` 4 位** | 稀疏注意力（SFA）打包主缓存，或 DeepSeek V4 压缩缓存（仅 A2/A3，须 BF16 模型） | 4 位非均匀压缩打包（`turboquant_4bit_nc`），块内自带缩放参数 | `--kv-cache-dtype turboquant_4bit_nc` | SFA 路要求 `kv_lora_rank=512, qk_rope_head_dim=64`，与稀疏 `C8` 及轻量融合图模式（xLite）互斥；DeepSeek V4 路要求 `indexer_kv_dtype='int8'`，且不支持上下文并行与 KV 传输 |

HiF8 的 `fa_q.scale` 和 `fa_k.scale` 若以多行导出，同一张量内各值必须相等。FA 量化检查 DSpark 草稿层时可传入独立的 `draft_quant_config`。

带索引器的稀疏注意力在 `v0.34.0` 中由标准数据类型参数自动派生内部稀疏打包开关：`--kv-cache-dtype fp8` 或 `int8` 在稀疏 SFA 模型上自动置位主缓存 8 位打包（`enable_sparse_sfa_c8`），`--attention-config.indexer_kv_dtype fp8` 或 `int8`（以及 `mxfp4`）自动置位索引器缓存量化（`enable_sparse_li_c8` / `enable_sparse_li_c4`，二者互斥；缩放系数随数据打包进缓存块内，随块一起增长，与 `INT8 C8` / FA 量化随权重常驻不同）。同时，上游提供 **`--kv-cache-dtype-skip-layers`** 支持按层号跳过缓存量化以保护敏感层——例如在昇腾 A5 上选 `fp8` 或 `fp8_e4m3` 缓存时，平台会自动将 MiniMax-M3 的 GQA 层加入跳过列表以保持 `BF16`。

```wiki-diagram
file: kv-cache-quantization-fig-c8-mxfp8-turboquant
```

### PD 分离时，两端的缓存格式不一样

`MXFP8 C8` 的两端都要拿到 K、V、K 尺度和 V 尺度。可选 `MooncakeConnectorV1` 或使用 Memcache 后端的 `AscendStoreConnector`。只传 K/V 会丢失还原数值的依据。

在[预填充/解码分离（PD 分离）](pd-disaggregation.md)部署下，`INT8 C8` 只让「不是缓存生成方（KV producer）」的实例把缓存类型改写成 `INT8`。预填充端（P 端，即 producer）虽然同样换上 `C8` 后端实现，但不会做这次类型覆盖，而是直接把原始 `BF16` 写进本地缓存；解码端（D 端，即 consumer）则分配 `INT8` 缓存池并直读乘系数。两端字节格式不同，绝不能原样整块直搬（同时兼任 producer 与 consumer 的混合角色同样按 producer 标志判定）。

在 `Ascend 910B3` 真机排障（见[昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）中，必须严格区分两道互不替代的 GQA 报错守卫，避免把权重缺失误诊为连接器不兼容：

- **守卫一（未校准的 `BF16` GQA 模型直传 `--kv-cache-dtype int8` → 注意力初始化拦截）**：对未经离线 `C8` 校准的原始 `BF16` 模型（如原版 `Qwen3-0.6B` / `Qwen3-8B`）直接传 `--kv-cache-dtype int8` 时，权重描述里没有 `C8` 标记且不走 `mxfp8` 动态路径，注意力层构建期会直接抛出 `ValueError: The current GQA‑related models adopt static quantization...`（原文连字符为不换行连字符 `U+2011` `‑`）。即便命令行同时配置了 PD 分离，首错命中的仍是这道静态权重检查。
- **守卫二（已带 `C8` 静态权重的 GQA 模型配普通 `MooncakeConnector` → 启动传输保护拦截）**：只有权重包真正开启了 `enable_c8_quant = True`、走 GQA 后端，又选用了整块直搬的普通 [MooncakeConnector](mooncake-connector.md) 时，才会触发启动期传输校验报错，提示关闭 `C8` 或改用发送前先逐层量化为 8 位的 `MooncakeLayerwiseConnector`，从而拦住「P 端 `BF16` 字节被 D 端误当 `INT8` 读取」的静默错位。

至于其他模型里不同缓存采用不同精度的设计（例如 DeepSeek 的主 KV、索引 K 与窗口缓存各自选型），统一见[低精度格式页](low-precision-formats.md#deepseek-为什么几种缓存不用同一种-fp4)。

## C8、FP8 与更低位缓存，区别不只是位数

| 路线 | 核心差异 | 使用边界 |
| --- | --- | --- |
| **昇腾 `INT8 C8`** | 8 位整数载荷，静态加载逐维 K/V 系数与偏移 | 前文写入、解码直读与 `block_size % 32 == 0` 断言仅对应此实现 |
| **上游 vLLM `FP8` KV** | 8 位浮点元素，区分逐张量与逐头缩放 | 缺失缩放系数而用默认值会影响精度；所引上游文档中的运行时估计仅在预热时用随机 token 估算一次并固定，不同于代表性数据离线校准 |
| **KIVI 2 位研究方案** | 2 位极限压缩；针对离群值方向差异，K 按通道、V 按 token 分组量化 | 属学术算法参考，不代表 `vllm-ascend` 已原生实现该方案 |

「逐通道」与「逐 token」描述的是缩放系数共享的方向：沿历史位置看同一通道，与沿单个 token 看全部通道，异常值的分布特征不同，因此 K 和 V 不必采用同一种分组方向。更低位宽还要扣除块内缩放参数、未满分组尾部和高精度保留状态，不能把 2 位方案的整卡容量简单乘以 8。

另外，将缓存转为[昇腾分形排布（NZ 布局）](tensor-layout.md)只是改变内存排布与对齐方式，本身并未把 `BF16` 压成 8 位。权重量化 `W8A8`、缓存量化 `C8`、缓存 `ND/NZ` 布局是三件独立选择、分别验收的事项；完整精度与长上下文验收方法见[量化验收](quantization-evaluation.md)。

## 启动配方与排障速查

`kv_cache_dtype` 的完整上游枚举见[KV 规格页](kv-cache-spec.md#怎么开)；以下三条均为 `v0.34.0` 单命令可直接复用的参考模板（请将模型路径替换为已完成对应离线校准或符合架构门槛的本地目录）：

**配方一：ModelSlim 静态 `INT8 C8`（单实例 GQA，Atlas A2/A3 或 A5）**——要求权重包内 `quant_model_description.json` 已包含 `kv_cache_type: C8` 及零偏移对称 `k_proj/v_proj.kv_cache_scale`，页长保持 32 的倍数（默认 `128` 满足）：

```bash
vllm serve /path/to/Qwen3-8B-ModelSlim-C8 \
  --quantization ascend \
  --kv-cache-dtype int8 \
  --block-size 128 \
  --max-model-len 32768 \
  --gpu-memory-utilization 0.85
```

**配方二：`MXFP8 C8` 微缩浮点缓存（昇腾 950 / A5，标准全注意力）**——在 `v0.34.0` 中由 `AscendModelSlimConfig` 分派 `AscendC8MXFPKVCacheAttentionMethod`，需配 `--quantization ascend` 与显式 `--kv-cache-dtype mxfp8`（权重包若不含 `fa_v.scale` 则告警并回退中性 `E8M0` 尺度 `127`）；内核块固定 `512`、调度块须为 `512` 的整数倍（不传时会自动改写为 `512`），不可与 PCP/DCP 同开：

```bash
vllm serve /path/to/Dense-Model-ModelSlim-MXFP8 \
  --quantization ascend \
  --kv-cache-dtype mxfp8 \
  --block-size 512 \
  --max-model-len 32768 \
  --gpu-memory-utilization 0.85
```

**配方三 · TurboQuant 4 位压缩缓存**。Atlas A2/A3 上的 BF16 DeepSeek V4 直接使用 MRV2。索引器须为 INT8，`head_dim=512`、`qk_rope_head_dim=64`、`index_topk` 取 512 或 1024，每个 rank 的查询头数须为 4 的倍数。关闭上下文并行、KVPP 和 KV 传输，并检查算子库导出 `NnopbaseSupportTensorV2`。

```bash

vllm serve /path/to/DeepSeek-V4-BF16 \
  --dtype bfloat16 \
  --kv-cache-dtype turboquant_4bit_nc \
  --attention-config.indexer_kv_dtype int8 \
  --tensor-parallel-size 8
```

### 典型报错速查

| 典型报错信息 | 触发条件 | 首要排查方向 |
| --- | --- | --- |
| `C8 INT8 KV cache requires block_size to be a multiple of 32, got …` | `INT8 C8` 解码或混合批读分页缓存时 `block_size` 非 32 的倍数 | 调整 `--block-size` 为 32 的倍数（默认 `128` 满足） |
| `The current GQA‑related models adopt static quantization. …` | 未带 `C8` 静态校准的普通 GQA 模型直传 `--kv-cache-dtype int8` | 换用 ModelSlim `C8` 权重包，或移除该参数 |
| `MooncakeConnector does not support C8 KV cache quantization on GQA models. …` | 已启用 `enable_c8_quant` 的 GQA 模型配普通 `MooncakeConnector` | 换用 `MooncakeLayerwiseConnector` 或关闭 `C8` |
| `fused output quantization is not yet supported for AscendC8AttentionBackendImpl` | `C8` 注意力层被要求直接融合量化输出 | 关闭注意力输出融合量化 |
| `The current MLA‑related models adopt static quantization. …` | MLA 模型传 `--kv-cache-dtype fp8/int8` 且满足硬件/角色条件，但权重包缺 `fa_quant_type` | 检查权重包是否带 FA 量化条目与每层 `fa_k.scale` |
| `C8_MXFP attention does not support PCP/DCP yet.` | `MXFP8` 缓存与上下文并行（PCP/DCP）同时开启 | 关闭 PCP/DCP 或切换其他缓存精度 |

### 什么时候该开什么时候别开

- **写入与读取开销权衡**：写入时每层每步只对新位置做一次量化，预填充期浮点 `k`、`v` 多保留一份给本步使用；解码直读 8 位无展开副本，但预填充接历史时按「批内最长块表 × 页大小」分配临时张量，峰值随批内最长历史增长。
- **优先考虑开启的场景**：长上下文 + 高并发下 KV cache 显存池已成瓶颈，或解码阶段受历史 KV 读取带宽限制，且已备齐对称零偏移的离线校准权重包（HiF8 同样要求配套逐张量尺度）。
- **暂缓开启的场景**：缺少离线校准系数（静态 `C8` / FA 量化）；对长上下文精度高度敏感且未完成独立任务验收；GQA PD 分离受限于只能使用整块搬运连接器；或异构混合模型的主缓存受后端锁定（如历史 GLM-5.3-Flash 镜像）。

## 各量化路径约束核对

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **未校准 BF16 GQA 直传 `--kv-cache-dtype int8`** | 权重包缺少 ModelSlim `kv_cache_type: C8` 及静态 scale，却强传 `--kv-cache-dtype int8` | `attention_v1.py` 启动直接抛 `ValueError`；换用带离线校准的 `C8` 权重包或移除该参数 |
| **`INT8 C8` 页长与零偏移约束** | 解码读分页缓存要求 `block_size % 32 == 0`；分页读回只乘系数不减偏移 | 非 32 倍数直接触发断言失败；非零偏移不会自动报错但读回失真，须上线前核对权重包采用对称零偏移配方 |
| **GQA `INT8 C8` + PD 分离连接器** | 已开启 `enable_c8_quant` 且使用普通整块搬运 `MooncakeConnector` | `ascend_config.py` 启动直接拦截报错；改用发送前逐层量化的 `MooncakeLayerwiseConnector` 或关闭 `C8` |
| **`MXFP8` 强页长、头维与特性互斥** | `--kv-cache-dtype mxfp8` 强制 `block_size` 为 `512` 的倍数且 `head_dim % 64 == 0`，仅限标准全注意力，不支持 PCP/DCP、非因果与滑窗 | 传非 512 倍数块长、头维不整除 64 或叠加 PCP/DCP 时报错；容量预算按约 `1.03125 B/数` 核算（如 `Qwen3-8B` 约 `74.25 KiB/词`） |
| **MLA FA 量化硬件与角色门控** | 权重包带 `fa_quant_type` 且须同时配 `--kv-cache-dtype fp8/int8`；非 FP8 注意力硬件（A2/A3）仅 PD 解码消费端生效 | 单实例在 A2/A3 上静默不启用；若配了 dtype 但缺权重包 FA 条目则直接抛 `ValueError` |
| **TurboQuant 4 位** | A2/A3、BF16。DeepSeek V4 的索引器须为 INT8 | SFA 不能叠加稀疏 C8 或 xLite，但可用上下文并行。DeepSeek V4 禁用上下文并行、KVPP 和 KV 传输 |
| **混合模型（稀疏 MLA + KDA）重定块** | 压窄潜向量不会缩小定长线性状态，且会迫使共享物理页的逻辑块长重算拉大 | 切勿把潜向量字节减半直接外推成并发翻倍；GLM-5.3-Flash 完整 1,152-token 重定块推演见[GLM 分册三](glm-5-3-flash-kv-and-mtp.md#混合模型批调度偏差与-kv-量化重定块推演) |

## 对照源码

### 源码位置

- **HiF8 和权重格式**。稀疏 MLA 配方、尺度检查与 dtype 入口见 [C19][C20][C21]。分块 FP8 权重的硬件检查与计算模式见 [C22][C23]。

- **静态 `INT8 C8` 与 GQA/PD 守卫（`v0.34.0`）**：`AscendModelSlimConfig` 解析 `kv_cache_type`、`fa_quant_type` 与 `C8-MXFP` 优先级[C1][C2]；`AscendC8KVCacheAttentionMethod` 仅对非 producer 改设 `torch.int8` 并注册静态 K/V 系数与偏移[C3]；`attention_v1.py` 实现未校准 GQA 静态量化报错校验[C4]，以及 `AscendC8AttentionBackendImpl` 融合输出拦截[C5]、5D NZ 写入量化、解码 `block_size % 32 == 0` 断言与预填充接历史展开[C6]；`ascend_config.py` 从 `cache_dtype`/`indexer_kv_dtype` 自动派生稀疏 8 位开关并实现 GQA + `MooncakeConnector` 独立拦截[C7][C8]。「分页读回须零偏移」由两条读路均未传减偏移推出[I]；未校准 GQA 直传 `int8` 的启动首错标本由 `Ascend 910B3` 真机复现[M18]。
- **`MXFP8`、FA 量化、`TurboQuant` 与按层跳过（`v0.34.0`）**：`mxfp_c8.py` 与 `attention_c8_mxfp.py` 实现 `MXFP8` `E4M3` 载荷 + `E8M0` 尺度、`head_dim % 64 == 0` 校验、512 词核块页、PCP/DCP 拒绝与四张量 PD 传输检查[C9][C10][C11]；`turboquant/config.py` 校验 A2/A3、SFA 与 DeepSeek V4 双路门槛[C12]；`quantization/utils.py` 实现 `enable_fa_quant` 的 `draft_quant_config`、dtype 与 `FP8_ATTENTION` 能力门控[C13]；上游 `cache.py` 定义 `--kv-cache-dtype-skip-layers` [C15]，`platform.py` 在 A5 上为 MiniMax-M3 的 FP8 缓存跳过 GQA 层 [C14]。
- **通用参考、推导与待核**：KIVI 二位 K/V 分向策略与上游 FP8 运行时预热估算分别见论文与上游文档[S16][S17]；32 层示意模型、$s = 0.0125$ 及 100 位置四页算例为教学设定[A]；`Qwen3-8B`（`144 → 72 KiB/词`，`MXFP8` 约 `74.25 KiB/词`）与 `Qwen3-30B-A3B`（`96 → 48 KiB/词`，`MXFP8` 约 `49.5 KiB/词`）单位置与 4,096 词字节账均为静态公式推导[D]。待核：带离线校准静态 `C8` 权重在昇腾 910B3（A2）及 A5 上的端到端吞吐、TPOT 与长上下文精度实测目前暂无本站真机记录，上线前仍须按现场配置独立验证。
