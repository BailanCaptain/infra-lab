---
id: kv-cache-spec
title: KV cache 规格：每层的状态怎样换算成页、编进缓存组
type: concept
summary: >-
  KV cache 规格（KVCacheSpec）是每个要存状态的层在启动时交给缓存管理器的说明：一块覆盖多少个位置、每个位置或每份状态占多少字节。管理器据此算出一页多大，再把管理方式兼容的层编成缓存组；标准 Qwen3-8B 全 36 层归为单一缓存组并 1:1 映射，异构混合模型则需跨档页对齐与多组拆分。
aliases:
  - KV Cache Spec
  - KVCacheSpec
  - KV 缓存规格
  - KV Cache 规格
  - KV Cache 声明
  - 按层 KV 规格声明
  - AttentionSpec
  - FullAttentionSpec
  - MLAAttentionSpec
  - MambaSpec
  - 缓存组
  - cache group
  - KV cache group
  - page size
  - 页大小
  - 两档页
  - block_size 五义
  - block_size 的五种含义
  - 逻辑块
  - kernel 块
  - 调度块
  - block_size
  - block-size
  - kv_cache_dtype
  - kv-cache-dtype
  - mamba_block_size
  - mamba-block-size
  - mamba_cache_mode
  - mamba-cache-mode
  - disable_hybrid_kv_cache_manager
  - disable-hybrid-kv-cache-manager
  - no-disable-hybrid-kv-cache-manager
chapters:
  - '02'
sources:
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'vllm@ced6857a:vllm/v1/kv_cache_interface.py#L137-L215'
  - 'vllm@ced6857a:vllm/v1/kv_cache_interface.py#L479-L560'
  - 'vllm@ced6857a:vllm/v1/kv_cache_interface.py#L646-L700'
  - 'vllm@ced6857a:vllm/v1/kv_cache_interface.py#L993-L1063'
  - 'vllm@ced6857a:vllm/v1/kv_cache_interface.py#L1392-L1445'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_utils.py#L717-L775'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_utils.py#L1365-L1495'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_utils.py#L2252-L2310'
  - 'vllm@ced6857a:vllm/config/cache.py#L60-L195'
  - 'vllm@62d4bc3c:vllm/config/scheduler.py#L194-L205'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L254-L350'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L405-L435'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L6314-L6406'
  - 'vllm-ascend@c09d3e20:vllm_ascend/core/kv_cache_interface.py#L122-L175'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_kv_cache_utils.py#L84-L140'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_mamba_config.py#L42-L175'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/non_contiguous_kv_cache.md#L1-L100'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: kv-cache
    kind: builds-on
    note: 先弄清要保存哪几类状态、为什么保存，再看它们怎样被写成规格、换算成页
  - to: paged-attention
    kind: builds-on
    note: 规格算出的页字节数与块长直接决定分页缓存池能切出多少物理块
  - to: mla
    kind: builds-on
    note: MLA 以单份压缩潜向量替代独立 K/V，并可带压缩比形成 MLAAttentionSpec
  - to: linear-attention
    kind: builds-on
    note: 线性注意力把历史压进定长递推矩阵与短卷积缓存，以 MambaSpec 接入统一块池
contradicts: []
updated: '2026-12-03'
origin: gap
legacyAnchors:
  放到-glm-双机四类状态怎样变成两档页五个组: 异构混合模型的多组对齐与-glm-案例入口
  四类异构状态怎样变成两档页五个缓存组: 异构混合模型的多组对齐与-glm-案例入口
  配置阶段逻辑块先定成-640: 异构混合模型的多组对齐与-glm-案例入口
  每张卡报四份规格: 异构混合模型的多组对齐与-glm-案例入口
  对齐成两档页编成五个组: 异构混合模型的多组对齐与-glm-案例入口
  一个块号在两档页里各占一格: 异构混合模型的多组对齐与-glm-案例入口
  会报什么错: 规格对齐与参数配置核对
  开销和什么时候别开: 规格对齐与参数配置核对
  常见误解: 规格对齐与参数配置核对
  生产边界与防坑速查表: 规格对齐与参数配置核对
---

## 一层要存的状态，怎样变成缓存池里的一页？

引擎启动时，每个需要保存历史状态的模型层都会向缓存管理器提交一份 **KV cache 规格（`KVCacheSpec`）**，声明自己一块覆盖多少个位置、每个位置（或每份状态）占多少字节以及使用什么数值精度。缓存管理器负责在调度侧给请求发块号并登记谁占着哪块：它按规格算出这一层每块占多少字节（即「一页」），再把管理方式兼容、能共用块号清单的层编成一个缓存组（`KVCacheGroupSpec`）；同组共享的是块号清单，各层各自持有自己的物理页数据。

先认清四个基础名词：**块（block）** 是分配单位，对按位置增长的状态而言，一块覆盖连续若干个 token 位置；**块号** 是缓存池里一段空间的整数编号；**页（page）** 是一个块号落到某一层上的那段显存；**缓存组** 则是共用一张 [block table](block-table.md)（把请求内逻辑位置翻译成物理块号的地址映射表）的一批层。

规格对象是一份规划说明，不是已经分配好的显存张量。它在引擎启动时定下空间怎么切，运行期调度器才能按同一套口径给请求发块号。需要分开看三个量：一块覆盖多少 token（`block_size`）、底层存储块实际存多少条（`storage_block_size`），以及一页占多少字节（`page_size_bytes`）。基础规格默认前两者相等，页字节数交给具体子类计算；带位置压缩比的子类则可以另定存储块长。

```wiki-diagram
file: kv-cache-spec-intuition
```

图从上往下读三步：第一步，每层按自己保存的状态形态上报对应规格类；第二步换算单页字节——按位置增长的历史按「块长 × 每位置字节」算，按请求定长的递推状态则一页装下整份状态；第三步，若多类层共用同一批物理槽位，较小状态通过 `page_size_padded`（补齐后页大小）向较大基准页对齐，最后把管理方式兼容的层编进缓存组。

## 为什么要先报规格再分配？代价在哪？

**分配显存池之前必须先知道单价。** 引擎启动时先让每张卡的每一层上报规格，再测量装完模型权重、跑完一次假数据峰值试跑后还剩多少 HBM（高带宽显存，见 [KV cache 显存预算](kv-cache-memory-profiling.md)）。接着，引擎用「一个块号在所有层上合计占多少字节」去除可用显存，算出总共能切多少块，再把块数下发给各卡真正申请显存池。报价与分配是两趟，中间隔着一次显存测量，顺序不能颠倒。

当引擎并行管理多张卡（如张量并行 TP，把单层权重与注意力头切分到多卡）时，各卡分别按自己的可用显存和规格算出可切块数，引擎取所有卡的最小值统一回发；各卡建池后还会用实际申请的字节数反推块数，核对不少于这个全局最小值。

**为什么要按层报，不按整个模型报？** 现代大模型常常在同一主干里混装不同层：有的按位置累积 `K`/`V` 历史，有的只留固定大小的递推矩阵状态，还有跨层共享 `KV` 的消费层直接借用前层缓存（不报规格也不另占块），以及草稿模型只存隐藏向量的派生层。按层申报规格才能精确核算空间。

统一分页管理带来三笔固有代价：

- **页内补齐空白**：异构混合模型让不同规格的层共用物理槽位时，小状态要向大页对齐，页尾留下不存有效数据的填充空白。
- **短请求末块空余**：物理块按整块借出，块长越大，短请求最后一块没写满的槽位占比越高，但计费仍按整页算。
- **混合状态联动放大**：部分混合布局用定长状态大小倒推注意力逻辑块长；一旦开启[投机解码](speculative-decoding.md)多留候选状态或调大卷积核长，跨过单页上限就会触发逻辑块按对齐步长成倍抬升。

相邻的四个概念各管一件事：

| 概念 | 回答的问题 | 什么时候确定 |
| --- | --- | --- |
| 规格（`KVCacheSpec`） | 这一层一页多大、一块覆盖几个位置 | 启动时每层报一次 |
| 缓存组（`KVCacheGroupSpec`） | 哪些层共用一张块号清单 | 启动时由引擎分组 |
| 块表（`block table`） | 某条请求在某组里借用了哪些物理块号 | 运行期每步调度更新 |
| 显存预算 | 剩余 HBM 总共能切出多少个块号 | 启动峰值试跑后量一次 |

## 规格有哪几类，各自怎样算一页？

**所有规格子类都围绕同一组契约实现：一块覆盖几个位置（`block_size`）、一页占多少字节（`page_size_bytes`），以及最长单请求至少需要多少显存（启动期防溢出预检）。** 主流四类规格的页字节口径如下：

| 规格类 | 缓存里实际存什么 | 单层单页字节算法（未计额外量化缩放开销） |
| --- | --- | --- |
| 普通注意力（`AttentionSpec` 含 `FullAttentionSpec` / 滑窗 `SlidingWindowSpec`） | 每个位置的 `K` 和 `V` | $2 \times \text{block\_size} \times n_{\text{kv}} \times d_h \times b_{\text{dtype}}$（系数 `2` 对应 `K`、`V` 两份） |
| 压缩潜注意力（`MLAAttentionSpec`） | 每个位置 1 条共享潜向量（含可选位置编码段） | $(\text{block\_size} \div r) \times 1 \times (d_c + d_h^R) \times b_{\text{dtype}}$（无系数 `2`，$r$ 为位置压缩比） |
| 线性递推状态（`MambaSpec`） | 短卷积历史与状态空间（SSM）递推矩阵等定长状态 | 各状态张量「各维相乘 × 对应精度字节」再相加，与块长无关 |
| 隐藏向量缓存（`HiddenStateCacheSpec`） | 草稿模型需回看的隐藏向量 | 从对应注意力规格派生，单独成组，按需补齐到对齐页大小 |

看懂这张表只需抓三条关键规则：

1. **MLA 没有系数 `2` 且全头共享潜向量**：[MLA](mla.md) 把所有头的 `K`、`V` 压成一条共享潜向量，同块长同精度下与普通 GQA 的页大小之比为 $B_{\text{MLA}}/B_{\text{GQA}} = (d_c+d_h^R)/(2 r n_{\text{kv}} d_h)$（当 $d_c+d_h^R = r n_{\text{kv}} d_h$（例如 $r=1,\, n_{\text{kv}}=1,\, d_c+d_h^R=d_h$）时才恰好减半）；对照多头 GQA 例如下节 `Qwen3-8B`（`512 KiB`），块长 `128`、DeepSeek MLA `576` 维 `BF16` 单层单页为 $128 \times 576 \times 2\text{ B} = 144\text{ KiB}$，仅占前者的 **`28.125%`**。若模型带位置压缩比（如每 `4` 个位置压成 `1` 条索引条目），一页只存 `block_size ÷ r` 条。
2. **`MambaSpec` 的块长不决定页大小**：[线性注意力](linear-attention.md)一页就是一整份请求状态，`block_size` 只表达「这一页替多少个位置负责」。关闭[前缀缓存](prefix-caching.md)时，引擎把它设为最大模型长度（一条请求始终一页）；开启投机解码时，再为每个草稿步额外预留状态页。
3. **量化额外字段与 `page_size_padded` 补齐**：每一类规格都支持设置 `page_size_padded`（补齐后页字节，启动期断言不得小于真实页大小）。开启逐 token 逐头量化或昇腾 **MXFP8（微缩放 8 位块浮点）**（每 `32` 个数配 `1 B` **E8M0（纯 8 位指数缩放）** 缩放因子）时，缩放因子同样从原始 KV 池划出，且部分模型的辅助缓存（如 `FP32` 尾状态或特定专用层）不随全局 `--kv-cache-dtype` 量化，容量核算必须直接以规格最终返回的 `page_size_bytes` 为准，而不能只把主公式里的单元素字节减半（详见 [KV cache 量化](kv-cache-quantization.md)）。

昇腾侧还针对硬件布局扩展了专用子类：例如 `AscendMLAAttentionSpec` 把潜向量与位置编码段分开管理，`AscendSFAIndexerCacheSpec` 单独管理稀疏注意力的索引缓存，并支持 `store_on_host` 标记将特定缓存放在主机内存（见 [稀疏 KV 卸载](kv-cache-sparse-offload.md)）。

## 标准主干走读：Qwen3-8B 的单一缓存组与 1:1 块映射

先用 `v0.30.0` 标准主基线下的 **Qwen3-8B**（`36` 层标准 [GQA](gqa.md)，每层 `8` 个 KV 头，每头维度 `128`，`BF16` 16 位脑浮点每数 `2 B`，单卡 `TP=1`）走通一遍，看同构模型的单组路径有多干净：

```wiki-diagram
file: kv-cache-spec-flow-qwen3
```

整条链路从启动到运行期只用一套规格、一个缓存组：

1. **平台设定默认块长**：昇腾平台 `NPUPlatform` 在未显式传入 `--block-size` 时，将默认块长定为 `block_size = 128`（契合昇腾 NPU 突发 **DMA（直接内存访问）** 搬运粒度，覆盖上游 `CacheConfig` 初始默认 `16`；若遇到混合模型则会跳过通用的 `128` 覆盖，交由混合对齐补丁按 `128` 整数倍自动推导）。
2. **全 36 层上报同一规格**：每一层都向 `NPUModelRunner.get_kv_cache_spec()` 交出完全相同的 `FullAttentionSpec`（`8` 个 KV 头、头维 `128`、`BF16`）。单层每块页大小为：

$$P_{\text{layer}} = 2 \times 128 \times 8 \times 128 \times 2\text{ B} = 524{,}288\text{ B} = 512\text{ KiB}$$

3. **归并为单一缓存组**：全 `36` 层规格完全一致，引擎直接归为 **`1` 个同构缓存组**，零跨档补齐、零页内空白。一个块号横跨 `36` 层的总显存单价为：

$$P_{\text{block}} = 36 \times 512\text{ KiB} = 18{,}432\text{ KiB} = 18\text{ MiB}$$

4. **逻辑块与物理块 1:1 直映**：在 `Qwen3-8B` 上，**分配单位（逻辑块）、物理页覆盖位置、算子（kernel）读取单位与前缀缓存哈希粒度全部等于 `128`**。运行期调度器只向同一个块池借块，输入准备按 `slot = block_id * 128 + offset` 算出槽位，全部 `36` 层共用同一份块表与注意力元数据。

| 标准同构口径（`Qwen3-8B`，`TP=1`，`BF16`） | 数值 | 说明 |
| --- | --- | --- |
| 块长 `block_size` | `128` token | 逻辑块、kernel 块与前缀哈希块 1:1 重合 |
| 单层单块页大小 | `512 KiB` | $2 \times 128 \times 8 \times 128 \times 2\text{ B}$ |
| 整模型单块号单价（`36` 层） | `18 MiB` | $36 \times 512\text{ KiB}$，零页内填充空白 |
| 缓存组数量 | `1` 组 | 全 `36` 层共用同一张块表 |

只有当模型同时混装注意力层与线性递推层、或混装不同滑窗与压缩规格时，才会跳出单组 1:1 路径，进入下面的跨组统一与页补齐流程。

## 页大小不同的层，怎样放进同一个池？

**上游处理多种不兼容规格的通用路径，是先把所有层统一到同一页大小，再按规格切成等大的缓存组共用物理显存片。** 具体分四步：

1. **统一页大小**：找出全模型单页字节数最大的层，把其余较小层的 `block_size` 按整数倍放大，使所有层单页字节严格相等；若最大页不能被某层原始页整除，启动期直接报错退出。
2. **按规格分类并切成等大组**：规格完全相同的层归一类；再按目标组大小交错切组，不足整组的槽位留空（例如 `10` 层全注意力加 `20` 层滑窗注意力切成 `3` 组、每组 `10` 层；当最大类不足最小类的 `1.5` 倍时改取最大类层数以减少空位）。
3. **多组共用同一批物理显存片**：每组包含几层，就申请几片显存；每片由各组各出一层轮流共用。因为同一时刻一个块号只借给单一缓存组，一片显存里的第 $b$ 页绝不会同时被两层覆写。
4. **反推总块数**：总块数 = 可用显存 ÷（统一单页字节 × 显存片数），每片显存大小等于「单页字节 × 总块数」。

当模型把注意力层与线性递推状态层混排时，页对齐在更早的配置校验阶段就已启动：常规 `Qwen3-Next`（**GDN，门控增量线性注意力**）混合架构走上游 Mamba 块长对齐路径，而带 KPool 稀疏索引的异构混合架构还会经昇腾 `patch_mamba_config.py` 把注意力块长调整为 `128` 的整数倍以匹配线性状态单页大小；收集规格后再用 `page_size_padded` 把较小一侧补齐到两者相等（补成同尺寸仅用于共享底层物理槽位，两类状态的寻址、步长与恢复条件截然不同，同一时刻一个块号仍由单一缓存组独占，绝不会混读）。

## 页有空白时，下一块地址怎么找？

**物理页跨度与有效数据长度是两个不同的量。** 页内带补齐空白后，下一块仍从下一个物理页起点开始；若算子误按有效数据长度前进，就会落进前一页的空白填充区。张量视图用 **`stride`（步长）** 记录沿块维前进一步须跳过多少个元素，用 **`storage offset`（存储偏移）** 记录视图在底层显存缓冲里的起始位置。

用一份 `FP16`（半精度浮点，每数 `2 B`）状态作教学示意：每块含 `20` 个有效数（`40 B`），底层物理页按 `64 B` 分配，页尾留 `24 B` 空白填充：

```wiki-diagram
file: kv-cache-spec-stride
```

读取块号 `1` 时，必须跳到第 `64 B` 处找这 `20` 个有效数；换算给 `FP16` 张量视图的块步长是 `32` 个元素而非 `20` 个：

| 寻址量（`FP16` 示意，物理页 `64 B`） | 算式 | 结果 |
| --- | --- | --- |
| 有效数据长度 | $20 \times 2\text{ B}$ | `40 B` |
| 页内空白填充 | $64\text{ B} - 40\text{ B}$ | `24 B` |
| 块维度步长（`stride`，元素数） | $64\text{ B} \div 2\text{ B}$ | `32` 个元素 |
| 块号 `1` 的字节起点 | $0\text{ B} + 1 \times 64\text{ B}$ | `64 B` |

昇腾非连续 KV 缓存（Non-Contiguous KV Cache）方案正是在现有物理分配上建立带 `stride` 的视图，保持块号与底层池不变、仅逻辑跳过页内空白，从而省去整池搬运复制；对要求连续状态行的算子，只在运行期按请求索引收集所需行、算完再写回原页。

## 异构混合模型的多组对齐与 GLM 案例入口

上游通用路径假设全模型所有缓存组都能统一成唯一页大小；但对同时混装 **稀疏 MLA 潜向量 + 压缩索引 K + 滑窗尾状态 + KDA（核增量线性注意力）线性状态** 的深度异构模型，若硬把小页拉齐到大页会放大十几倍。

这类异构模型在昇腾侧走模型专属的缓存规划模块：例如 `DeepSeek-V4.1-Flash` 按共享来源层单列全局分页历史与环形滑窗（详见 [DeepSeek-V4.1-Flash 全案](deepseek-v4-1-flash.md#一块历史到底存多少而不是40-层乘一遍)）；而双机 `GLM-5.3-Flash` 则在启动期从 KDA 单层状态倒推出 `640` 逻辑块，把四类状态对齐成大页（`655,360 B`）与小页（`40,960 B`）两档共 `24` 片显存、`5` 个缓存组——完整推演、四类规格表、24 片显存共享图及块号计价全部归档于独立案例分册：[GLM-5.3-Flash 分册三：5 缓存组规格协商、块表写入与前缀复用边界](glm-5-3-flash-kv-and-mtp.md#5-缓存组规格协商块表写入与前缀复用边界)。

## block_size 到底指哪一个？五种含义

**同一个词在代码和日志的不同层次指向五种不同粒度。** 在同构模型（如 `Qwen3-8B`）上它们全部重合为 `128`；进入异构混合或压缩索引模型后，五种口径彻底分化，读配置或排查块数时必须分清所处环节：

| 口径名称 | 谁在使用 | 典型取值（同构 `Qwen3-8B` vs 异构混合模型） | 工程含义 |
| --- | --- | --- | --- |
| **逻辑块（分配块）** | 缓存池、主注意力组与容量算式 | 同构 `128`；异构混合可扩为 `128` 的倍数（如 GLM 为 `640`） | 每次向块池借还 1 个块号覆盖的 token 数 |
| **kernel 块（算子块）** | 昇腾注意力融合算子与块表展开 | 常规固定 `128`（昇腾 NPU 标准突发粒度）；A5 `C8_MXFP` 量化核 QFA 为 `512` | 底层算子一次读取的物理页长度，逻辑块须为其整数倍 |
| **压缩/尾状态组块长** | 压缩索引或滑窗尾状态缓存组 | 同构无此组；异构中等于压缩比或滑窗步长（如 `4`） | 仅服务于对应私有/辅助组的分块推进 |
| **线性状态组块长（`mamba_block_size`）** | 线性注意力（`MambaSpec`）缓存组 | 关前缀缓存时等于 `max_model_len`；开对齐前缀缓存时取逻辑块长 | 表示「一页状态替多长序列负责」，不决定页字节数 |
| **调度器对齐块与哈希粒度** | 调度器、缓存协调器与前缀缓存 | 同构 `128`；混合模型调度对齐取可缓存组块长的最小公倍数（开解码上下文并行 DCP 时乘以 DCP）；前缀哈希在 `DCP=1` 上游路径默认取最大公约数且允许显式 `prefix_match_unit` 覆盖，在昇腾多组 `DCP > 1` 路径直接取最大公约数（不乘 DCP） | 决定前缀缓存识别粒度与多组状态共同的调度恢复边界 |

注意区分 `mamba_cache_mode` 三种状态留存策略：**`none`** 不为跨请求复用留沿途检查点（只保留当前请求续算所需状态）；**`all`** 在每个块边界留状态；**`align`** 仅在调度步结束且恰好落在块边界时留状态（`v0.30.0` 开启前缀缓存且传入 `none` 时默认选 `align`，且要求开启分块预填充 [chunked prefill](chunked-prefill.md)）。开启前缀缓存或外部存储连接器（如 `AscendStoreConnector`）时，哈希粒度管按多细识别相同前缀，调度粒度管多组状态共同的恢复边界，而单步跑多少 token 仍由调度预算决定。

## 规格对齐与参数配置核对

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **页大小无法整除导致统一失败** | 上游通用多组路径要求全模型最大单页字节能被各较小层原始页整除 | 启动抛 `ValueError`（`Cannot unify by adjusting block_size`）；检查模型是否需要专属混合缓存配置或调整对齐块长 |
| **`page_size_padded` 下限断言失败** | 显式或补丁设置的补齐页大小小于该层真实 `real_page_size_bytes`（含缩放因子） | 启动触发 `assert self.page_size_padded >= ...`；调大逻辑块或检查量化额外字节 |
| **混合模型强制关闭混合管理器** | 对含多种不兼容规格的混合模型显式传入 `--disable-hybrid-kv-cache-manager` | 启动校验直接拒绝（专用混合模型依赖多组布局）；保留默认 `None` 自动决策或传 `--no-disable-hybrid-kv-cache-manager` |
| **`mamba_cache_mode="align"` 依赖约束** | 开启前缀缓存落入 `align` 模式时，启动期仅强制要求开启 `chunked_prefill`；若 `max_num_batched_tokens` 或非零 `long_prefill_token_threshold` 小于 `block_size`，启动**不会**报错中止，调度器允许按不足整块步进（该步不落检查点缓存，见 [Chunked Prefill](chunked-prefill.md#细节切点单条上限和关掉分块)） | 强关 `chunked_prefill` 时启动直接触发断言；为避免频繁跳过检查点，调度预算与非零单条阈值仍建议设为 `>= block_size` |
| **关闭前缀缓存却显式传 `--mamba-block-size`** | 显式传入的 `mamba_block_size` 不等于 `max_model_len` 且未开 `--enable-prefix-caching` | 上游报 `--mamba-block-size can only be set with --enable-prefix-caching`（部分混合补丁会先覆写该值，须以最终日志为准） |
| **盲目调大 `--block-size` 浪费显存** | 同构模型大于 `128` 会放大短请求末块空余；混合模型放大逻辑块还会连带放大 `page_size_padded` 补齐空白 | 除 `MXFP8`（`512` 整数倍）或混合对齐硬约束外，建议保持昇腾默认 `128` |

## 对照源码

### 怎么开

`KVCacheSpec` 在引擎加载模型后自动逐层收集，无需手动开启；影响规格与分组的核心启动参数位于 `CacheConfig` 与 `SchedulerConfig`：`--block-size`（输入默认 `None`，上游构造补 `16`，昇腾平台默认刷新为 `128`）、`--kv-cache-dtype`（默认 `auto`）、`--mamba-block-size`（默认 `None`，须为 `8` 的倍数以匹配短卷积内核）、`--mamba-cache-mode`（默认 `none`，枚举 `none`/`all`/`align`）与 `--disable-hybrid-kv-cache-manager`（默认 `None` 自动决策）[C10]。

### 源码位置

- **规格类家族与分组结构（`vllm@ced6857a`）**：`KVCacheSpec`、`AttentionSpec` / `FullAttentionSpec`、`MLAAttentionSpec`、`MambaSpec` 与 `KVCacheGroupSpec` 均定义于 `vllm/v1/kv_cache_interface.py`[C2]；通用页统一 `unify_kv_cache_spec_page_size`、等大分组 `get_kv_cache_groups` 与调度粒度 `resolve_kv_cache_block_sizes` 位于 `vllm/v1/core/kv_cache_utils.py`[C8]；引擎启动「先收规格 → 峰值试跑 → 算块分配」调用链位于 `vllm/v1/engine/core.py`[C12]。
- **昇腾平台默认、规格收集与混合补丁（`vllm-ascend@c09d3e20`）**：平台默认块长刷新见 `vllm_ascend/platform.py`[C13]；逐层收集规格与共享层跳过见 `worker/model_runner_v1.py`[C14]；昇腾专属 MLA 规格扩展与混合块长对齐见 `core/kv_cache_interface.py`、`patch_kv_cache_utils.py` 与 `patch_mamba_config.py`[C16][C17]；非连续步长视图设计依据官方设计文档[S18]，`Qwen3-8B` 维度依据官方配置[S1]。
- **推导、示意与待核边界**：`Qwen3-8B` 单层 `512 KiB` 与整模 `18 MiB/块` 严格由官方配置与 `FullAttentionSpec` 公式推出[D]；`FP16` `20` 有效数 / `64 B` 物理页与 `10+20` 分组为教学示意设定[A]；非连续视图仅省去整池搬运复制，具体算子按行 gather/scatter 耗时与不同块长下线上吞吐差异需结合目标硬件与负载实测验证[I]。
