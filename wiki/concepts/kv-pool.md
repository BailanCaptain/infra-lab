---
id: kv-pool
title: KV Pool：把算过的开头存进外部池，别的实例也能取回
type: feature
legacyAnchors:
  放到-glm-双机这套部署没有开-kv-pool: 混合模型与多缓存组段长边界
  复杂异构实战对照glm-双机为何未启用与段长推演: 混合模型与多缓存组段长边界
  异构多缓存组段长推演与跨卡键命名规则: 混合模型与多缓存组段长边界
  多缓存组段长推演与跨卡键命名规则: 混合模型与多缓存组段长边界
  只加-kv-pool不开-prefix-caching短于最长长度的-prompt-不会查询: 混合模型与多缓存组段长边界
  常见误解: 部署约束与排障核对
  生产边界与防坑速查表: 部署约束与排障核对
summary: >-
  KV Pool（外部 KV 池）经 KV connector 把算完的整段前缀 KV 存入宿主机内存、SSD 或跨节点共享池；请求先查本地 prefix caching 命中，外部池只补本地缺少的部分。讲清昇腾内置 AscendStore 的查询取整、显存登记直传、键名碰撞防坑、上游 MooncakeStoreConnector 资源归属及混合模型段长边界。
aliases:
  - KV Pool
  - KV 池
  - 外部 KV 池
  - 外部 KV 共享池
  - KV Cache Pool
  - AscendStore
  - AscendStoreConnector
  - MooncakeConnectorStoreV1
  - Mooncake Store
  - MemcacheBackend
  - 外部前缀缓存
  - get_num_new_matched_tokens
  - cache_transfer_granularity
  - lookup_rpc_port
  - global_segment_size
  - kv_load_failure_policy
  - MooncakeStoreConnector
  - embedded store
  - standalone-store
  - enable_ssd_offload
  - Mooncake SSD offload
chapters:
  - '11'
sources:
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/kv_cache_pool_ascend_store.md#L1-L160'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/ascend_store_connector.py#L158-L567'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/pool_scheduler.py#L85-L329'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/metadata.py#L126-L578'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/pool_worker.py#L895-L972'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/pool_worker.py#L1566-L1750'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/mooncake_backend.py#L875-L902'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_mamba_config.py#L40-L174'
  - 'vllm@62d4bc3c:vllm/distributed/mooncake_store.py#L44-L94'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/mooncake/store/worker.py#L265-L327'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/mooncake/store/worker.py#L2308-L2323'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_utils.py#L105-L163'
  - 'vllm@62d4bc3c:vllm/config/kv_transfer.py#L110-L121'
  - 'https://github.com/kvcache-ai/Mooncake/blob/4da33e5b44c28aec262dff63458c0bdb1c9bc8b0/docs/source/deployment/ssd/ssd-offload.md#L1-L61'
  - 'raw:sha256-98b1383ba0728e87316d031faa4c821f4a81e9f49389c01c2be4d33419bdfd59.md#L1-L1211'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1500-L1506'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/mooncake/store/scheduler.py#L215-L230'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/mooncake/store/selective_lease.py#L51-L79'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/mooncake/store/layout.py#L110-L154'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/layerwise/cache_planner.py#L27-L327'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/mooncake_backend.py#L205-L379'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/hisparse/pcp.py#L66-L101'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: kv-cache
    kind: builds-on
    note: 理解各层 KV 与混合递推状态的布局，才能算清每段存进外部池的字节与边界
  - to: prefix-caching
    kind: builds-on
    note: 本地 prefix caching 的命中数是池查询的起点，池只补多出来的整段
  - to: block-table
    kind: builds-on
    note: 从池里搬回的段仍要占本地块、由 block table 指向
  - to: pd-disaggregation
    kind: builds-on
    note: PD 分离部署下 KV Pool 默认只服务 P 侧复用前缀，D 侧需显式开启才参与读写
  - to: mooncake-connector
    kind: builds-on
    note: AscendStore 的 Mooncake 后端在 A2 上复用底层 TransferEngine，但改按内容指纹存取而非 P/D 点对点配对
  - to: cluster-infrastructure-and-storage
    kind: builds-on
    note: 跨节点 KV 缓存池依赖无损参数面网络、集群存储分层（NVMe / 并行文件系统）与业务存储面隔离底座
  - to: host-memory-and-hugepages
    kind: builds-on
    note: 外置 KV 缓存池（AscendStore / MemCache / Mooncake）常需宿主机百 GiB 静态大页与锁页内存注册，内核配置与诊断见该页
  - to: recompute-cpu-offload
    kind: alternative-to
    note: 换出保存的是某条被抢占请求的状态，只有它恢复时取回；池按内容指纹存前缀段，谁的开头对上谁能取
  - to: kv-cache-cpu-offload
    kind: alternative-to
    note: 同样把 KV 放到显存之外，存放位置、共享范围和回填时机不同
  - to: lmcache
    kind: alternative-to
    note: 同经 KV connector 接入外部前缀缓存：AscendStore KV Pool 内置于 vllm-ascend、直接登记显存并支持混合模型；LMCache 为独立外部包、按 chunk 分层管理
  - to: ucm
    kind: alternative-to
    note: AscendStore 侧重多节点内存/SSD 拼成共享 KV 池；UCM 经薄转发外壳接入独立三层存储（显存→本机内存→共享文件/3FS/DramPool），支持持久化与集中式 PD 交接
contradicts: []
updated: '2026-12-28'
origin: direct
---

## KV Pool 是什么？

本地[前缀缓存（prefix caching）](prefix-caching.md)只能复用当前实例片上高带宽显存（**HBM**）里还没被挤掉的块；一旦热前缀被高并发冲掉，或者多实例路由把用户的下一轮追问分到了另一台实例，本机显存就帮不上忙了。KV Pool（外部 KV 池）把按前缀复用的范围从计算卡显存外扩到宿主机 **DRAM**（动态随机存取内存）、本地 **SSD**（固态硬盘）乃至多台机器拼成的共享内存池（跨机网络平面与存储底座选型见[大规模推理集群基础设施](cluster-infrastructure-and-storage.md)）：实例把算完的整段 [KV cache](kv-cache.md)（键值缓存）按内容指纹存进池里，之后共享同一开头的请求哪怕落到另一台实例，也能直接把整段搬回本地显存，跳过重复 Prefill（预填充）计算。

实例和池之间通过 vLLM 的 **`KV connector`**（键值缓存连接器插口）衔接：调度阶段它回答「池里还能多提供几个位置」，执行阶段它负责把字节搬进搬出。**昇腾仓内自带的实现叫 `AscendStore`（配置名 `AscendStoreConnector`）**，是本页前半程主线；后文再单独拆解上游 vLLM 同门但配置互不兼容的 `MooncakeStoreConnector`。

```wiki-diagram
file: kv-pool-intuition
```

图里请求 A 在实例 1 算完开头三段，经 connector 按每段内容指纹写进池；请求 B 落在实例 2 时本地显存一段也没有，connector 查池得知前三段都在并搬回实例 2 显存，B 只算自己不同的尾巴。搬回的数据与本地算出的 KV 完全等价，同样占本地显存块、由 [block table](block-table.md)（逻辑块号到物理块号的地址表）指向。

先以完整页传输为例，池按**整段**存取（单缓存组同构模型里一段等于一块；多缓存组模型段长取各组块长最小公倍数），池内记录按各组块号一块一条登记。

## 为什么需要：prefix caching 只认本机显存

**两类场景会让本地 prefix caching 反复落空：并发升高把热前缀从有限 HBM 里挤掉，或者多实例路由把用户的下一轮追问分到了另一台机器。** KV Pool 用更大、跨实例可见的外部存储层兜住这两类未命中。先从物理多级存储的立体剖面看清本地 HBM、宿主机 DRAM 与跨实例共享池（含 SSD 扩展层）如何接力：

```wiki-diagram
file: kv-pool-plate-tiers
```

KV Pool 省下的依然是 **Prefill 计算**（Decode 阶段每步只算新 token，池帮不上），同时带来四项成本：

- **搬运等待**：默认同步路径须等数据搬进显存后本步前向才开工；池越远、搬得越多，等待越长，须拿搬运时间对比重算时间。
- **后台写回与内存贡献**：提示词每写满一段即在后台往池写回（Decode 生成段默认不写），并由各卡按 `global_segment_size` 贡献宿主机锁页内存（大页与 `memlock` 锁页配额见[宿主机内存与大页](host-memory-and-hugepages.md)）。
- **整段路径**：提示词不足一整段时不查也不存。
- **严格依赖键与布局一致**：换权重、改张量并行（TP）切分或跨不兼容版本混读旧池会撞键或数据错位（详见下文起名规则）。

## 一次查询怎样算：池只补本地缺的整段

以下示意按整段查找。**调度器先数本地 prefix caching 命中了几个位置，再问外部池「从头起你能连续提供到第几个位置」，两数相减才是要搬回的量；查询前提示词长度先向下取整到整段。**

设请求 A 的提示词有 `24` 个位置、每段 `4` 个位置（教学示意），本地已命中前 `8` 个，池里连续存着前 `20` 个：

$$L_{\text{query}} = \left\lfloor \frac{24}{4} \right\rfloor \times 4 = 24, \qquad N_{\text{load}} = 20 - 8 = 12, \qquad N_{\text{compute}} = 24 - 20 = 4$$

| 核算项（请求 A 示意，每段 `4` 位置） | 算式 | 位置数 | 位置区间 |
| --- | --- | --- | --- |
| 可查长度（向下取整到整段） | $\lfloor 24 \div 4 \rfloor \times 4$ | **`24` 个** | 第 `0–23` 位 |
| 本地 prefix caching 命中 | 前 `2` 段 | **`8` 个** | 第 `0–7` 位 |
| 外部池连续命中 | 前 `5` 段 | **`20` 个** | 第 `0–19` 位 |
| 需从池搬回 | $20 - 8$ | **`12` 个** | 第 `8–19` 位 |
| 仍须本地前向自算 | $24 - 20$ | **`4` 个** | 第 `20–23` 位 |

```wiki-diagram
file: kv-pool
```

由这三步直接推出五条边界规则：

- **零头被取整挡在外面**：设段长 `16`，长 `10` 的提示词取整得 `0` 直接不查；长 `35` 的只查前 `32` 位，末尾 `3` 位既不查也不存。
- **全中也要留 `1` 个位置**：池命中请求当前全部位置时少报 `1` 位，留末词真算一次以产出采样 `logits`（源码对比的是包含已生成部分的当前总长）。
- **池不比本地多就不搬，本地为 `0` 也照样查**：池命中 $\le$ 本地命中时搬运量为 `0`；本地未命中时直接从 `0` 起补。
- **段长由多缓存组最小公倍数算出**：`cache_transfer_granularity` 取各组块长（计入 **PCP**［预填充上下文并行］与 **DCP**［解码上下文并行］并行因子及压缩比）的最小公倍数，保证每次截断都落在每组的完整块边界上。
- **逻辑位置数换算实际字节（`Qwen3-8B` 实算）**：`v0.34.0` 同构单组模型 **`Qwen3-8B`**（`36` 层 **GQA**［分组查询注意力］、`8` 个 KV 头、头宽 `128`、**BF16**［16 位脑浮点，每数 `2 B`］）段长直接等于块长 `128`，每词 `144 KiB`，整块在 `TP = 1` 下为 **`18 MiB`**，`TP = 4` 每卡 **`4.5 MiB`**；外部池多命中 `4,096` 位（`32` 块）时，`TP = 4` 每张卡搬回 **`144 MiB`**。而线性递推状态按固定状态大小计，不能按位置数线性相乘（见[KV 规格](kv-cache-spec.md)）。

**何时能命中不足一段的前缀？** 非逐层且不用 HiSparse 时，如果允许命中对齐的 token 数小于可缓存组块长的最小公倍数，调度器就允许按更细的哈希边界恢复。逐层与 HiSparse 仍传完整页。使用 EAGLE 且不支持细粒度命中时，若命中伸入最后一个对齐块，还要让出一块供草稿验证重算。

## 查到以后：分配、搬运、使用、写回

**「池里有」只是一张调度计划：本地必须先借到显存块、数据真正搬进显存，前向才能读；算完后新写满的段再交给后台线程写回池。**

下图沿 `v0.34.0` 非逐层同步路径，画出池有额外命中且本地分配成功时的全链路（横跨[调度器](vllm-scheduler.md)与[模型执行](npu-model-runner.md)）：

```wiki-diagram
file: kv-pool-specimen-flow
```

1. **查询（IPC 代查）**：默认非逐层模式下，调度器不直连存储后端，而是由每个 DP（数据并行）组第 `0` 号 worker 起一个后台线程 `LookupKeyServer`，通过本机 **IPC**（进程间通信，路径 `ipc://$VLLM_RPC_BASE_PATH/lookup_rpc_port_<n>_dp_rank<r>`）[^lookup-rpc-port]批量代查并返回一个整数命中数。
2. **本地借块**：调度器把外部命中位置视作已算进度，照常给请求分配本地物理块（见[KV 块分配](vllm-kv-block-allocation.md)）。
3. **显存直传搬运**：启动期每张卡已把自己的 KV 显存区间登记给存储后端，存取时直接按「层起始地址 + 块号 × 每块跨度」传地址和长度，避免经外层软件中转。默认 `load_async = false` 走同步路径，等加载返回后本步前向才继续。
4. **使用与后台写回**。前向照常经 `block table` 读历史、写新槽。`wait_for_save` 记录计算事件并把可保存请求交给发送线程。普通非逐层路径到下一步 `handle_preemptions` 才等上一批完成，防止过早复用槽位。若涉及 HiSparse 主机镜像页，显存块引用保护不了主机页，本步就用 `request_queue.join()` 排空发送队列。

[^lookup-rpc-port]: `lookup_rpc_port` 只是拼进本机 **ZMQ**（ZeroMQ 轻量消息队列）IPC 文件路径的编号，并非网络 TCP 端口；但同机部署多套独立服务时仍须错开该编号，并另行错开 Mooncake 握手/控制 TCP 端口。

**加载失败与逐层模式边界：**

- **加载失败处理**。单组报告无效块号，多组通过 `failed_recving` 报告失败请求。`kv_load_failure_policy` 默认 `fail`，混合模型禁止改成 `recompute`。
- **逐层模式（Layerwise）**：调度器直接用调度侧客户端从第 `0` 块查起，执行时每层前向前等待该层加载、算完一层即提交保存以实现计算与搬运重叠（详见[逐层缓存传输](kv-cache-layerwise-offload.md)）。
- **按角色控制读写**。在 [PD 分离](pd-disaggregation.md) 中，D 端 `kv_consumer` 默认不查池。`enable_lookup` 控制查询，`save_decode_cache` 控制生成阶段写回，两项分别配置。

## 池里一条记录叫什么名字

**外部池的一条记录对应单个缓存组里的一块，键名由「模型末级目录名 + 并行编号 + 缓存组 + 状态种类 + 块内容指纹」拼成。** 理解这套键规则就能避开生产中最隐蔽的“名字撞上、内容错位”事故：

- **指纹种子规则**：上游 `sha256` / `sha256_cbor` 哈希已采用确定性默认种子 `vllm-none-hash`，而 `xxhash` 系列仍默认随机（跨实例共享必须统一设置 `PYTHONHASHSEED`）。
- **只认末级目录名——换权重会静默撞键**：键里的模型名只取 `--model` 路径最后一级目录名，不含权重哈希。同名目录原地换权重，或不同路径末级目录重名，都会静默读回旧权重的 KV！换权重必须清池或切命名空间。
- **TP 只记编号不记总数——改切分会静默撞键**：键里记录「本卡存第几份」而不记「一共切几份」。当 `TP = 8` 改成 `TP = 4` 时，卡 `0–3` 拼出的键名与旧记录完全一样，但每卡头数翻倍、形状不兼容，读取直接错位。
- **单头缓存只存一份、按头切分各存各的**：像 [MLA](mla.md)（多头潜变量注意力）潜向量这样 8 卡内容完全相同的缓存，所有卡编号取 `0` 并在写入时按块轮流分摊，池里只存 `1` 份；而按头切分的 GQA 或线性注意力状态则按各自卡号独立存档。

## 和抢占换出、CPU 备份有什么不同

**三者都把 KV 搬到显存之外，核心区别在于存什么、谁能用与恢复条件：**

| 维度 | KV Pool（本页） | [抢占换出](recompute-cpu-offload.md) | [CPU 前缀备份](kv-cache-cpu-offload.md)（常规整段） |
| --- | --- | --- | --- |
| **存什么** | 写满的前缀段，按内容指纹登记 | 被抢占请求当时的全部块（含已生成段） | 写满的前缀段 |
| **存放与共享** | 跨实例共享池；所有键与布局兼容的实例 | 本机锁页内存；仅服务该被抢占请求 | 本机主机内存；仅本实例 |
| **何时存 / 取** | 提示词写满整段即存；任意请求开头指纹命中即取 | 抢占瞬间存；仅该请求排回时取回 | 算满即存；本实例请求前缀命中即取 |

注意区分抢占恢复：被抢占的请求若只靠 KV Pool，退回重排后最多补回提示词里的整段，Decode 已生成段默认不进池也查不到，仍须重算；抢占换出则连同已生成段与未满尾块一并保住。另外两套插在同接口上的外部前缀缓存见 [LMCache](lmcache.md) 与 [UCM](ucm.md)。

## 上游 MooncakeStore：池跟着推理进程，还是独立持有？

上游 `MooncakeStoreConnector` 可在请求刚到达时异步预查。需要开启查询与异步预查、请求允许外部读取、长度达到对齐要求且已有块哈希。`layout.py` 描述各组的存储布局，`SelectiveLookupLease` 只为命中后确实要读的键申请租约。连接器声明会向 RDMA 引擎注册显存。

下图把上半幅 `AscendStore` 的两类真实撞键反例（同名目录换权重、`TP8 → TP4` 卡号撞键），与下半幅上游 `MooncakeStoreConnector`（`embedded` vs `standalone-store` + Owner SSD `1,280 MiB` 原始暂存预算）的资源归属一次看清：

```wiki-diagram
file: kv-pool-fig-ascendstore-tier
```

上游 vLLM 自带的 **`MooncakeStoreConnector`** 与昇腾内置的 `AscendStoreConnector`（别名 `MooncakeConnectorStoreV1`）**不是同一个连接器**，JSON 配置与默认值均不可混用（例如 `load_async` 在上游强制为 `true`、在昇腾默认为 `false`，SSD 开关参数键也分别为 `enable_offload` 与 `enable_ssd_offload`；名称对照见[Mooncake 连接器](mooncake-connector.md#kv-池里也用-mooncake按名字存取不和某个对端配对)）。

上游 Store 的 `mode` 决定由谁贡献内存池（master 只管元数据协调，不贡献数据池）：

| 上游 Store 模式 | 池内存贡献方 | vLLM `global_segment_size` | vLLM 私有 `local_buffer_size` |
| --- | --- | --- | --- |
| **`embedded`（默认）** | 各 vLLM worker 进程内贡献 | 每 rank 配正容量 | 每 rank 仍须配正容量 |
| **`standalone-store`** | 外部独立 `mooncake_client` 存储进程 | **必须为 `0`** | **仍须保留正容量**，不能随池清零 |

以 `4` 个 rank、每 rank 配 `8 GiB` 池加 `1 GiB` 私有缓冲为例（教学示意）：切到独立池后，vLLM 进程侧主机内存从 `36 GiB` 降为 `4 GiB`（`32 GiB` 池内存移交外部存储进程，重启推理进程不必连带清池，但缓存仍会淘汰，不等于持久化）：

$$M_{\text{embedded}} = 4 \times (8 + 1)\text{ GiB} = 36\text{ GiB}, \qquad M_{\text{standalone,vLLM}} = 4 \times (0 + 1)\text{ GiB} = 4\text{ GiB}$$

### 开了 SSD，为何仍会碰到主机缓冲不够？

挂接 SSD 扩容时，上游独立池路径须三处协同：Mooncake master 开 `--enable_offload=true`、外部 owner 存储进程配置 SSD 目录、vLLM JSON 配 `"enable_offload": true`。vLLM 侧该开关会选定 **`1,280 MiB`** 的默认原始暂存预算。实际分批还要乘可用比例，单键按 4 KiB 向上对齐再加 8 KiB 余量；**若单个 key 的体积就超过完整暂存预算，本轮加载直接拒收并登记失败块**（调大 vLLM 侧私有 `local_buffer_size` 救不了存储端暂存限制）。

而昇腾 `AscendStore` 走独立的 `enable_ssd_offload` 路径：会先检测已装 SDK 签名，再由贡献内存的 worker 按全局 rank 在 `ssd_offload_path` 绝对路径下建子目录（调度器客户端不注册 SSD），要求协议为 `ascend`；同机部署多个独立服务时务必错开 SSD 根目录防止全局 rank 目录冲突。

## 混合模型与多缓存组段长边界

**`AscendStoreConnector` 声明实现了 `SupportsHMA`（混合缓存管理器支持），并在接入带线性注意力的混合模型时自动将 `mamba_cache_mode` 改写为按块对齐（`align`）；但要让段长真正收敛到可用粒度，通常必须同时开启 `--enable-prefix-caching`。**

- **不开前缀缓存的风险**：对含线性递推状态的混合模型，若未同时开启前缀缓存，线性状态组的块长会撑满到 `max_model_len`，经最小公倍数计算后把整条请求的外部查询段长抬升到最大上下文长度，导致所有常规长度提示词取整得 `0`、池形同虚设。
- **跨卡去重与失败策略限制**：单头潜向量组在 TP 各卡共享同一键号轮流写 `1` 份，按头切分的线性状态组按各自卡号独立读写；且平台禁止混合模型启用 `kv_load_failure_policy='recompute'`。

关于双机 16 卡 `GLM-5.3-Flash`（只开 KV Pool 段长落到 `133,120` 失效、同开前缀缓存落到 `640`、以及 8 卡潜向量每块 `8,355,840 B` 单份存档配图）的完整推演，请直接查阅[GLM-5.3-Flash 分册五：跨实例共享缓存池](glm-5-3-flash-pd-and-offload.md#跨实例共享缓存池kv-pool-分卡存档与-ucm-混合状态演进)。

逐层传输由 `layerwise/planes/` 按地址或块键执行，`cache_planner.py` 按模型选择复用规则。GLM-5.3 有 Mooncake 按键卸载分支，DeepSeek-V4 有独立布局规则。常规 Mooncake 逐层路径可单开 PCP 或 DCP，两者互斥。TP 已切分的 Mamba 状态还要区分 PCP 分片。HiSparse 的 PCP 适配器单独管理主机镜像与本地查询状态。

## 部署约束与排障核对

| 症状 / 高频踩坑 | 真实根因与边界条件（`v0.34.0` 主基线） | 排查顺序与工程处置 |
| --- | --- | --- |
| **换权重或改 TP 后输出乱码却零报错** | `AscendStore` 键只取模型末级目录名且不记录 `tp_size`，同名换权重或 `TP8 → TP4` 静默撞键 | 变更模型权重、量化格式或并行切分前，必须清空旧池或切换命名空间 / `cache_salt` |
| **使用 `xxhash` 算法跨实例几乎零命中** | `v0.34.0` 仅 `sha256` 系列固定默认种子 `vllm-none-hash`，`xxhash` 系列未设 `PYTHONHASHSEED` 仍各进程随机 | 跨实例共享池时统一 `export PYTHONHASHSEED=0` 并保持哈希算法一致 |
| **混合模型接入 AscendStore 后始终零查询** | 未同时开启 `--enable-prefix-caching`，线性状态组块长撑到 `max_model_len` 拉爆最小公倍数段长 | 混合模型接入 KV Pool 务必同时传 `--enable-prefix-caching` |
| **D 节点不查池或不写回** | 两项默认关闭。旧键 `consumer_is_to_load` 和 `consumer_is_to_put` 会触发 `ValueError` | 分别改用 `enable_lookup` 和 `save_decode_cache`，逐层路径也要核对角色 |
| **单机多服务开 SSD 互相覆盖文件** | worker 在 `ssd_offload_path` 下按 global rank 建子目录，独立服务的 rank 编号会重叠 | 为每个独立推理服务分配互不重叠的 `ssd_offload_path` 绝对路径与 `lookup_rpc_port` |
| **Mooncake `global_segment_size` 注册失败** | 须按 `1 GiB` 对齐，且受容器 `memlock` 锁页配额与 Linux `HugeTLB` 静态大页池共同约束 | 先核对 `MOONCAKE_GLOBAL_SEGMENT_SIZE` 优先级，再查容器 `ulimit -l` 与大页余量（见[锁页注册三要素](host-memory-and-hugepages.md#mooncake--ascend-store-的锁页内存注册三要素)） |

## 对照源码

### 怎么开

`AscendStoreConnector` 经 `--kv-transfer-config` 开启（支持 `mooncake` 默认、`memcache`、`yuanrong` 三类后端；`qos_priority` 须为 `0–4` 整数）[S1]：

```bash
export PYTHONHASHSEED=0
vllm serve /path/to/model --kv-transfer-config '{
  "kv_connector": "AscendStoreConnector",
  "kv_role": "kv_both",
  "kv_connector_extra_config": {"backend": "mooncake", "lookup_rpc_port": "0"}
}'
```

上游 `MooncakeStoreConnector` 则通过 `MOONCAKE_CONFIG_PATH` 读取独立 JSON（`mode: "standalone-store"` 时置 `global_segment_size: 0` 并保留正的 `local_buffer_size`）[C9]，且运行路径强制 `load_async = true`[C11]。

### 源码位置与口径边界

- **`AscendStoreConnector` 调度、键名与显存登记（`v0.34.0`）**：角色分派、`SupportsHMA`、`handle_preemptions` 与 `LookupKeyServer`、失败上报见 `ascend_store_connector.py`[C2]；查询粒度、取整与全中留一见 `pool_scheduler.py`[C3]；`KeyMetadata` 键格式、按组寻址与 `prepare_value` 跨度见 `metadata.py`[C4]；显存登记、同步加载 `start_load_kv`、`_invalid_block_ids` 与非逐层发送批次见[C5][C6]。混合模型加载失败策略见[C16]。
- **SSD 后端与混合模型自动 `align`**：`enable_ssd_offload` SDK 检查、绝对路径和并行校验见 `mooncake_backend.py`[C7][C21]；`_using_kv_store` 自动将 `mamba_cache_mode` 设为 `align` 见 `patch_mamba_config.py`[C8]。
- **上游 `MooncakeStoreConnector`、种子与失败策略**：worker `1,280 MiB` SSD 分批预算见 `mooncake/store/worker.py`[C10]；`DEFAULT_NONE_HASH_SEED = "vllm-none-hash"` 见 `kv_cache_utils.py`[C12]；`kv_load_failure_policy` 默认 `fail` 见 `kv_transfer.py`[C13]；Mooncake SSD 架构参考见[S14]，离线快照见[S15]。显存注册见版本表，预查、租约和布局见[C17][C18][C19]。
- **逐层与稀疏布局**。模型规则与后端选择见[C20]，HiSparse 的 PCP 适配见[C22]。
- **口径与待核项**：`24 / 8 / 20` 查询算例与 `4 rank × (8 + 1) GiB` 为教学设定[A]；`Qwen3-8B` 单块 `18 MiB`（`TP=4` 每卡 `4.5 MiB`、`4K` 搬 `144 MiB`）与 `36 GiB → 4 GiB` 资源账由公式静态推出[D]；换权重/改 TP 撞键与抢占仅补提示词整段由源码键格式与查询逻辑归纳[I]。待核：不同存储后端（Mooncake / Memcache / Yuanrong）与 SSD 扩展在昇腾 A2/A3 上的端到端命中带宽与重算持平点须按目标集群实测。
