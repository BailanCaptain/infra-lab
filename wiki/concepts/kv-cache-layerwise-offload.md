---
id: kv-cache-layerwise-offload
title: Layerwise KV offload：KV cache 一层一层搬，边算边搬
type: feature
legacyAnchors:
  放到-glm-双机主线没开开了一层要搬多少: 配置约束与排错核对
  复杂异构实战对照glm-双机为何未启用与每层搬运量: 配置约束与排错核对
  异构层逐层载荷核算12-层稀疏-mla-与-34-层-kda-状态口径: 配置约束与排错核对
  异构混合层逐层载荷12-层稀疏-mla-与-34-层-kda-状态口径: 配置约束与排错核对
  常见误解: 配置约束与排错核对
  生产边界与防坑速查表: 配置约束与排错核对
summary: >-
  外部缓存命中了整段提示词，计算卡仍要等数据搬回来。逐层卸载让下一层提前取数据。传输若能赶在本层算完前结束，下一层就可以直接开算。
aliases:
  - Layerwise KV Offload
  - Layerwise KV Pool
  - 逐层 KV 卸载
  - 逐层 KV 池
  - 逐层缓存传输
  - 边算边搬
  - 共享槽
  - use_layerwise
  - layerwise_prefetch_layers
  - layerwise_num_shared_buffers
  - layerwise_independent_layers
  - shared buffer
  - layerwise_cache_layout
  - SfaRemoteD2HConnector
  - RD2H
chapters:
  - '11'
  - '18'
sources:
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/layerwise_and_sparse_kv_cache_offloading.md#L69-L133'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/mooncake_layerwise_adaptation_and_optimization.md#L24-L224'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/ascend_store_connector.py#L409-L537'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/layerwise/layerwise_cache_layout.py#L206-L288'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/layerwise/pool_worker.py#L1778-L1899'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/mooncake_layerwise.py#L100-L154'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/ascend_multi_connector.py#L230-L303'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/sfa_pd_rd2h/worker.py#L275-L316'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/sfa_pd_rd2h/worker.py#L1155-L1212'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/attention/kv_transfer_utils.py#L15-L60'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/mooncake_backend.py#L342-L370'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/layerwise/cache_planner.py#L28-L327'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/layerwise/pool_worker.py#L321-L362'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/layerwise/planes/base.py#L1-L38'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/hisparse/layout.py#L150-L179'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: kv-cache-cpu-offload
    kind: builds-on
    note: 同样把 KV cache 放到显存之外；本页按层拆开搬，并和计算重叠
  - to: kv-cache-spec
    kind: builds-on
    note: 缓存规格决定哪些层可以共享物理缓冲区
  - to: pd-disaggregation
    kind: builds-on
    note: P 和 D 消费历史状态的时间不同，决定共享槽与远端读取的完成屏障
  - to: prefix-caching
    kind: builds-on
    note: 外部缓存池按完整前缀块哈希命中，混合模型还须借前缀缓存对齐递推状态边界
  - to: kv-pool
    kind: variant-of
    note: 把外部 KV 池的整趟前向搬运细化为逐层流水预取与回写，并支持多层轮用共享物理槽以压缩显存占位
  - to: kv-cache-sparse-offload
    kind: alternative-to
    note: 逐层卸载面向 Prefill 阶段按整层与计算流水重叠（并可用共享槽省显存）；稀疏卸载面向 Decode 阶段把主历史常驻主机、每步仅搬热缓冲缺失行，二者常在 P/D 两侧配合部署
contradicts: []
updated: '2026-12-28'
origin: direct
---

## Layerwise KV offload 是什么？

默认从外部共享缓存池（[KV Pool](kv-pool.md)）加载命中前缀时，计算卡必须等全模型几十层的 [KV cache](kv-cache.md)（键值缓存）整趟搬进设备显存后才能开算第 0 层，算完后按整批提交后台写回。Layerwise KV offload（逐层 KV 卸载）把这趟搬运从「整趟前向搬一次」拆成「每层搬一次」：当提前发起下一层加载（预取）且链路带宽足够时，NPU 计算第 $L$ 层的同时就能从外部池搬入第 $L+1$ 层的历史，并把第 $L-1$ 层刚算出的新 KV 存回外部池，让搬运与计算重叠执行。

```wiki-diagram
file: layerwise-plate-double-buffer-cutaway
```

先对齐三个前置概念：

- **每一层都有独立 KV cache**：大模型由几十个[Transformer 层](layers-and-hidden.md#hidden-是什么一层又在做什么)顺序串接，第 $L$ 层的注意力只读写第 $L$ 层自己的历史 K、V。
- **与 [KV cache CPU offload](kv-cache-cpu-offload.md) 的关系**：两者都把 KV 放到显存外复用以省重算，但本页走的是外部共享存储连接器 `AscendStoreConnector`（支持 **Memcache** 高速共享内存后端与 **Mooncake** 分布式缓存后端），并按层拆成流水线与计算重叠。
- **与点对点 `MooncakeLayerwiseConnector` 的区别**：点对点版本用于 [PD 分离](pd-disaggregation.md)里 P 节点每算完一层直接推给 D 节点，不经过外部池；本页讲的是推理实例与外部 KV 池之间的逐层存取。

用一个 4 层模型比较搬运时间。假设请求的开头已在外部池，本步续算新 token。下例把写回也串行等待，便于看清能重叠多少时间。实际 `v0.34.0` 非逐层路径允许后台写回，不能把整段写回时间都算作前向等待。

- **整趟搬**：先把 4 层历史全部搬进显存，才开算第 0 层；4 层都算完，再把 4 层新 KV 一起存出。搬入和存出期间计算核都在干等。
- **逐层搬**：只等第 0 层历史到齐就开算。算第 0 层时，第 1 层历史已在路上；算第 1 层时，第 0 层新缓存同步存出、第 2 层历史同步搬入——只在首尾各暴露一层等待。

```wiki-diagram
file: kv-cache-layerwise-offload-overlap
```

## 为什么能按层拆，又为什么要拆？

**能拆，是因为第 $L$ 层注意力只依赖第 $L$ 层的历史，不需要等后面层的 KV 到齐；要拆，是因为整趟搬在前后两端拉长了计算空等。** 上图理想排法下，整趟搬有 `16 ms` 空等，逐层搬压到了 `4 ms`。

它同时带来五项代价与约束：

- **每层增加一个同步点。** 第 $L$ 层历史未到齐就不能开算第 $L$ 层；一旦单层搬运慢于单层计算，等待就会从头尾蔓延到每一层。
- **传输拆碎后固定开销上升。** 一次大搬运拆成几十次按层搬运，每层都有任务发起与事件同步成本。
- **命中外部池时统一按层重搬。** 开启逐层后，只要外部池命中该前缀，即便本地显存里仍留有部分块，也统一从第 `0` 块起按层重新加载（适配后文的共享槽轮换）。
- **图模式受限。** `AscendStoreConnector` 启用 `use_layerwise` 后，若要回放 [ACL Graph](acl-graph.md)，按指南选择 `PIECEWISE`（分段图），给逐层传输留出执行边界。
- **搬运与计算同抢带宽。** 重叠前提是外部链路与 HBM 带宽尚有余量；在 Atlas A3 集群上还可配合 [AI QoS](ai-qos.md) 对不同流量做优先级隔离。

## 能省多少时间？用示意数算一遍

**理想流水线（每层搬入与存出均不慢于可重叠计算、且双向并行无争用）下，逐层搬耗时 = 首层搬入 + 全部层计算 + 末层存出，中间层的传输全部藏进计算里。** 沿用上图 4 层示意数（单层搬入 `2 ms`、计算 `3 ms`、存出 `2 ms`）：

$$T_{\text{layerwise}} = t_{\text{load},0} + L \cdot t_{\text{comp}} + t_{\text{save},L-1} = 2 + 4 \times 3 + 2 = 16\text{ ms}$$

| 4 层模型单步前向（示意：搬入 `2 ms`、计算 `3 ms`、存出 `2 ms`） | 总耗时算式 | 总耗时 | 计算空等 |
| --- | --- | --- | --- |
| **整趟搬** | $4 \times 2 + 4 \times 3 + 4 \times 2$ | **28 ms** | **16 ms** |
| **逐层搬（理想重叠，`prefetch ≥ 2`）** | $2 + 4 \times 3 + 2$ | **16 ms** | **4 ms** |

层数越多，头尾两层等待占比越小（32 层同参数下整趟 `224 ms` vs 逐层 `100 ms`）。但有两个硬前提必须盯紧：

1. **搬入速度必须跟得上计算。** 若单层搬入拉长到 `4 ms` 而单层计算仍是 `3 ms`，算第 $L$ 层时只能搬完第 $L+1$ 层的 `3/4`，从第 `1` 层起每层都要多等 `1 ms`，4 层总耗时升至 $4 + 4 \times 3 + 3 \times 1 + 2 = \mathbf{21\text{ ms}}$（仍快于整趟 `36 ms`，但等待散到了每一层）。
2. **必须提前发起预取。** 参数 `layerwise_prefetch_layers` 在代码里表示「第 0 层一次发起的层数（含本层）」。设为 `1` 等于走到本层才发起加载，完全无法隐藏搬入（4 层退化为 $4 \times (2 + 3) + 2 = \mathbf{22\text{ ms}}$）；至少设为 **`2`** 才是「算本层、搬下一层」。`v0.34.0` 下 Memcache 路径自动取 $\min(\text{槽数}, 8)$，非全局虚拟地址（GVA）路径默认 `2`。

## 一层要搬多少，有多少时间可以遮？

**单层搬入字节 = 命中前缀位置数 × 单位置单层 KV 字节；能遮挡它的窗口，是本步在前一层上计算新 token 所花的时间。** 沿用 [CPU offload 示意模型](kv-cache-cpu-offload.md#搬回和重算各花多少)（32 层、每位置 `128 KiB` → 单层 `4 KiB`、命中 `4,096` 前缀、有效带宽 `16 GiB/s`、计算速率 `16,384` token/s）：

$$t_{\text{load,layer}} = \frac{4{,}096 \times 4\text{ KiB}}{16\text{ GiB/s}} = \frac{16\text{ MiB}}{16\text{ GiB/s}} \approx \mathbf{0.98\text{ ms}}$$

| 单层搬入与计算窗口对比（示意：`4,096` 命中前缀、`16 GiB/s`） | 算式 | 数值 | 能否遮住 |
| --- | --- | --- | --- |
| 单层要搬入字节 | $4{,}096 \times 4\text{ KiB}$ | **16 MiB** | — |
| 单层搬入耗时 | $16\text{ MiB} \div 16\text{ GiB/s}$ | **约 0.98 ms** | — |
| 本步新算 `512` token 的单层计算时间 | $512 \div 16{,}384 \div 32$ | **约 0.98 ms** | 刚好遮住 |
| 本步新算 `128` token 的单层计算时间 | $128 \div 16{,}384 \div 32$ | **约 0.24 ms** | 每层多等约 `0.73 ms` |

落到 `v0.34.0` 主基线模型 **`Qwen3-8B`**（36 层 GQA［分组查询注意力］，8 KV 头、头宽 128，BF16［16 位脑浮点］）：单卡 `TP=1`（张量并行）时每位置单层正好也是 $2 \times 8 \times 128 \times 2\text{ B} = \mathbf{4\text{ KiB}}$，`4,096` 前缀单层正好搬 **`16 MiB`**（`TP=4` 每卡单层降至 **`4 MiB`**），且 36 层规格完全一致，天然契合下文共享槽轮换。结论很直观：**「长前缀 + 大段新输入」最适合逐层搬；「长前缀 + 极短追问」时单层计算过短，几乎遮不住搬入。**

## 一层的缓存什么时候搬，什么时候能用，什么时候能覆盖？

**搬入以「第 $L$ 层注意力开算前到齐」为界，存出以「后台传输真正完成」为界；把任务塞进后台队列不等于这块显存已能给别人覆写。**

请求进入[模型执行](npu-model-runner.md)后，每层注意力的入口和出口挂接了同步钩子。下图把三流并跑时序（含「搬入 `4 ms >` 计算 `3 ms`」每层露等 `1 ms` 反例与末层无 PUT 任务直接置位边界）和物理槽 `S0`（`L1 → L3` 轮换）的双完成栅栏并排画清：

```wiki-diagram
file: kv-cache-layerwise-offload-fig-pipeline-sync
```

- **搬入方向**：步前调度侧先借好本地块；走到第 `0` 层入口时一次性提交前 `layerwise_prefetch_layers` 层搬入任务，之后每走一层补发一层。提前提交的后续层共用「当前层注意力开算事件」作为预取门，确保搬运跟着 NPU 实际进度走；第 $L$ 层开算前必须等待第 $L$ 层搬入事件完成（按 `10 s` 间隔循环检查并在后台线程出错时抛出异常）。
- **存出方向**：第 $L$ 层写完新 KV 后在计算流记一个 NPU Event，再把存出任务交给后台发送线程；发送线程等该事件完成后再读显存写出。末层退出时先排空后台 PUT 队列再等末层事件；注意末层若本身没有存出任务，该事件会直接置位，不能单凭它推断前序层全部写完。

排查一次搬入时，先看 `ascend_store/layerwise/pool_worker.py` 何时提交，再看 `planes/` 里实际使用的路径。Memcache 通过全局虚拟地址（GVA）定位数据，Mooncake 按块键查找。`block_key_offload` 还处理卸载快照。HiSparse 的传输布局在同级 `ascend_store/hisparse/` 中单独定义。

## 和整趟搬、CPU offload 比：搬什么、按多大搬、什么时候能用

| 对比维度 | 整趟搬（[KV Pool](kv-pool.md) 默认） | 逐层搬（本页） | [CPU offload](kv-cache-cpu-offload.md) |
| --- | --- | --- | --- |
| 搬的对象 | 外部池里按前缀哈希命中的块 | 同一批外部池前缀块 | 本机主机 DRAM 里的前缀段副本 |
| 单次搬运粒度 | 整段 × 全部层一起搬 | 单层 × 这些块，逐层分批 | 按主机段（常规整段或条件尾状态） |
| 历史何时可用 | 本步前向开始前全层搬完 | 第 $L$ 层开算前第 $L$ 层到齐即可 | 后台搬完后的下一个调度步 |
| 本地已有前缀时 | 只搬本地缺失的块 | 外部池命中则从第 `0` 块起按层重搬 | 本地有就不搬 |
| 显存池占用 | 每层各有独占块 | 默认同左；开启共享槽可大幅压低显存 | 显存池大小不变 |

## 更进一步：显存里只留几层的槽

**按层搬运后，单层数据只需在「本层搬入开始 → 本层存出完成」这段短窗口内留在显存；让不同层轮流复用同一组物理槽（shared buffer），就能用时间换显存。**

`Memcache` 路径支持指定独立层（默认仅第 `0` 层独占）加 $N$ 个共享槽（通过 `layerwise_num_shared_buffers` 显式配置；未配该项时槽数仍等于层数、每层独占，单开 `use_layerwise: true` 本身不省显存），其余参与轮换的层按在轮换列表中的 `0` 起始序号 $k$ 固定落到第 $k \bmod N$ 个槽（仅 `L0` 独立、其余 `L1..L7` 轮换时，$k = L - 1$，故 `L1, L3, L5, L7` 落 `S0`，`L2, L4, L6` 落 `S1`）。假设 `8` 个同规格层，每层占 $P$ 字节，配 `2` 个共享槽：

```wiki-diagram
file: kv-cache-layerwise-offload
```

$$\text{显存占比} = \frac{1P + 2P}{8P} = \frac{3}{8} = 37.5\%$$

| `L0` 独占 + `7` 层轮用 `2` 个共享槽（示意数） | 符号算式 | 显存占比 | 代入 $P = 16\text{ MiB}$ |
| --- | --- | --- | --- |
| 各层独占（默认不共享） | $8P$ | `100%` | **128 MiB** |
| `L0` 独占 + `2` 个共享槽 | $1P + 2P = 3P$ | `37.5%` | **48 MiB** |

启动时，引擎按「总层数 ÷ 实际槽数」（上例为 $8 \div 3 \approx 2.67\times$）放大可分配 KV 块预算，从而容纳更长上下文或更高并发；但代价同样硬核：

- **换层覆写前必须等存出完成。** 例如 `L1` 用完 `S0` 后，`L3` 搬入 `S0` 前必须等待 `L1` 存出完成信号。
- **共享槽越少，最大预取深度越窄。** 默认预取深度不超过槽数且封顶 `8`。
- **每步都要重搬、重存。** 槽里内容下一层一来就被覆盖，因此开启共享槽后每步都得从外部池重搬参与轮换各层的全部历史，并把本步新写位置存回外部池（含 Decode 单 token 写入）。
- **按模型规则挑选可复用状态。** 规划器按块跨度分桶。以 Qwen4Exp 为例，主 K/V、压缩索引和符合条件的 GDN 递推状态可以复用，原始索引和草稿缓存仍独占。递推状态要求 `mamba_cache_mode=align` 且预填充检查点块数为零。窗口已丢弃又未保存的历史仍须走 [SWA 有界回放](swa-bounded-replay.md)。

共享槽还要看模型和后端能否配对。`deepseek_v4` 有自己的复用规则，实际复用时走 Memcache。`glm5_next_text` 和 `glm_moe_dsa` 两种布局还允许用 Mooncake 按块键卸载。仅看到模型有复用规则，不能推断所有后端都能共用槽。

## 同一块 P 端缓冲还要给 D 读，什么时候才能换层？

**当逐层池与 PD 分离联合部署（如 P 侧共享槽 + D 侧[稀疏 KV 卸载](kv-cache-sparse-offload.md#怎么开)经 `SfaRemoteD2HConnector` 走 RD2H［远端设备直传对端主机内存］拉取，或与点对点 P2P［点对点直传］`MooncakeLayerwiseConnector` 经 `AscendMultiConnector` 组合）时，共享物理槽 `S0` 必须同时满足两道独立完成栅栏才能交给下一层 `L3` 覆写：**

1. **门 1（外部池存出完成）**：`L1` 在 `S0` 上的新 KV 已完整存入 `AscendStore`（Memcache / Mooncake）。
2. **门 2（远端 D 读取/推送完成）**：远端 D（`SfaRemoteD2HConnector` 拉取主 KV 到主机、拉取索引器到设备并回复本层完成；或点对点推送线程发完本层并释放槽事件）已确认不再读取这块物理地址。

即使 `L1` 已经存进外部池，只要 D 还在读 `S0`，`L3` 就必须等待；哪怕本步没有加载任务而只准备重算 `L3`，入口也同样要等这两道栅栏释放，避免踩踏正在传输的内存。还要注意区分**「单层物理槽可覆写」与「整条请求可在 D 开始解码」**——后者须等映射到该 D rank 的全部 P 贡献者回报末层完成并汇合全 D TP 组终态，单独点对点 Layerwise 的请求级释块语义见 [Mooncake 连接器生命周期](mooncake-connector.md#完成通知块什么时候放请求什么时候算)。

> **异构混合模型专项对照**：双机 `GLM-5.3-Flash`（12 层稀疏 MLA 每层 `69.7 MiB`、合计 `836.7 MiB/卡`，间隔 34 层 KDA 基线页容量 `2.5 MiB/层`）的逐层节拍推演与历史快照 KDA 钩子缺口，已独立归档至 [GLM-5.3-Flash 分册五：本机分级卸载](glm-5-3-flash-pd-and-offload.md#本机分级卸载cpu-同步栅栏逐层节奏与稀疏卸载门槛)。

## 配置约束与排错核对

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **`layerwise_prefetch_layers` 语义差一层** | 代码定义是第 `0` 层一次发起的层数（含本层）；设为 `1` 等于不提前预取 | 设 `1` 失去流水重叠；至少设为 `2`（Memcache 默认 `min(槽数, 8)`，非 GVA 默认 `2`） |
| **共享槽与图模式** | Memcache 共享槽要求顶层角色为 `kv_producer`。启用图执行时选择 `PIECEWISE` | 先检查后端与角色，再按模型规则核对递推状态。复用不合规的 Mamba 状态会抛 `NotImplementedError` |
| **共享槽参数合法性与规格对齐** | `layerwise_num_shared_buffers` / `layerwise_prefetch_layers` 须为正整数（禁传布尔值），同槽各层字节规格须完全一致 | 越界/布尔值抛 `ValueError`/`TypeError`；不同缓存规格按桶分槽，不可混算 |
| **Mooncake 逐层池并行边界** | 读写端须匹配 TP、PP、PCP、DCP 及 PP 切层，每阶段覆盖全部缓存组。预填充上下文并行 PCP 和解码上下文并行 DCP 只能选一个放大 | DCP 禁用 KVPP，要求全部组可分片且 `put_step >= DCP`。`validate_dcp_groups` 拒绝滑窗组与 `align` 模式的 Mamba 组，还会检查可缓存组内块长统一、各组块长为最小值的整数倍 |
| **大页与锁页内存前置配置** | Memcache / MemFabric 逐层池依赖宿主机连续内存、锁页配额与 `HugeTLB` 大页（须按本机 `Hugepagesize` 换算，勿盲抄示例页数） | 内存注册失败或启动报错；详见[宿主机静态大页与锁页注册三要素](host-memory-and-hugepages.md#mooncake--ascend-store-的锁页内存注册三要素) |
| **与稀疏 D 端联合部署约束** | P 侧共享槽 + D 侧稀疏卸载走 `SfaRemoteD2HConnector`，要求 `TP_P >= TP_D` 且能整除 | 不满足 TP 整除或未组合 `AscendMultiConnector` 会破坏双栅栏或启动报错 |

## 对照源码

### 怎么开与核验要点

先部署外部 KV 池后端（配置与网络预检见 [KV Pool](kv-pool.md#怎么开) 与 [CANN 与 HCCL](cann-hccl.md#启动多机前先检查哪一层网络)），再通过 `--kv-transfer-config` 开启逐层与共享槽（若启用图执行则选择 `PIECEWISE`）：

```bash
--kv-transfer-config '{
  "kv_connector": "AscendStoreConnector",
  "kv_role": "kv_producer",
  "kv_connector_extra_config": {
    "backend": "memcache",
    "use_layerwise": true,
    "layerwise_prefetch_layers": 2,
    "layerwise_num_shared_buffers": 2,
    "layerwise_independent_layers": [0]
  }
}'
```

### 源码位置

- **官方指南与调优文档**：Layerwise Prefill + 共享槽与稀疏 Decode 组合指南见 `layerwise_and_sparse_kv_cache_offloading.md`[S1]；Mooncake 逐层池适配与优化见 `mooncake_layerwise_adaptation_and_optimization.md`[S2]。
- **连接器入口、共享槽布局与三流调度（`v0.34.0`）**：`AscendStoreConnector` 的 `wait_for_layer_load` / `save_kv_layer` / `wait_for_save` 入口见 `ascend_store_connector.py`[C3]；预取配置见[C4][C13]，复用规则、后端与状态校验见 `cache_planner.py`[C12]；循环等待、异常抛出与末层 PUT 队列排空见 `pool_worker.py`[C5]；逐层数据面与 HiSparse 布局见[C14][C15]。上游注意力层逐层装饰器钩子见 `kv_transfer_utils.py`[C10]。
- **Mooncake 逐层协议与联合部署双栅栏**：Mooncake block-key 逐层后端的 TP/PP 与运行时约束见 `mooncake_layerwise.py`[C6] 与后端校验[C11]；组合连接器按 RD2H / P2P 保护先于外部池复用的调度顺序见 `ascend_multi_connector.py`[C7]，RD2H 物理槽读写完成等待见 `sfa_pd_rd2h/worker.py`[C8][C9]。
- **推导与待核边界**：4 层流水线 `28 ms → 16 ms`、`4 ms > 3 ms` 得 `21 ms`、`prefetch = 1` 得 `22 ms`、`Qwen3-8B` `4,096` 前缀单层 `16 MiB`（`TP=4` 为 `4 MiB`）与 8 层 2 槽占比 `37.5%` 均为公式严格推导[D]；`2 ms / 3 ms / 16 GiB/s / 16,384 token/s` 为教学设定[A]。待核：外部池到 NPU 的真实有效带宽及不同并发下逐层搬入能否稳定被单层计算遮住，需在目标集群结合日志等待耗时实测[I]。
