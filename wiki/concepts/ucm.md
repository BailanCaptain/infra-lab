---
id: ucm
title: UCM：前缀缓存怎样从显存搬到本机内存和共享存储
type: feature
legacyAnchors:
  常见误解: 两台机器能否读到同一份缓存
  生产边界与防坑速查表: 更换权重和扩容前先检查什么
  放到-glm-双机这套部署没有开-ucm: 混合模型接入边界与验证入口
  复杂异构实战对照glm-双机为何未启用与接入边界: 混合模型接入边界与验证入口
  混合模型接入边界五组状态kda-按块留档与新-hla-路径: 混合模型接入边界与验证入口
summary: >-
  统一缓存管理器（UCM）让处理过的提示词前缀有机会跨实例、跨重启复用。缓存放得越远，能容纳的历史通常越多，取回它也需要时间。
aliases:
  - UCM
  - Unified Cache Manager
  - 统一缓存管理
  - UCM 缓存
  - UCM 三层缓存
  - UCMConnector
  - UCMConnectorV1
  - UCM_CONFIG_FILE
  - UcmPipelineStore
  - PipelineStore
  - Cache|Posix
  - DramPool
  - 集中式 KV 存储
  - 集中式 PD
  - 存算分离
  - UCMECConnector
chapters:
  - '11'
sources:
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/ucm_deployment.md#L66-L170'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/ucm_deployment.md#L202-L416'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/ucm_deployment.md#L755-L885'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/__init__.py#L21-L142'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ucm_connector/connector.py#L6-L297'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_mamba_config.py#L40-L174'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/base.py#L523-L600'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1168-L1201'
  - 'vllm@62d4bc3c:vllm/distributed/ec_transfer/ec_connector/cpu/common.py#L79-L93'
  - 'https://github.com/ModelEngine-Group/unified-cache-management/blob/4b9acbc8dede919ae17b14c3a23903e89623d5e8/docs/docs-site/docs/en/developer-guide/request-lifecycle.md'
  - 'https://github.com/ModelEngine-Group/unified-cache-management/blob/4b9acbc8dede919ae17b14c3a23903e89623d5e8/ucm/integration/vllm/ucm_connector.py#L1642-L1832'
  - 'https://github.com/ModelEngine-Group/unified-cache-management/blob/4b9acbc8dede919ae17b14c3a23903e89623d5e8/ucm/integration/vllm/request_hasher.py#L1-L167'
  - 'https://github.com/ModelEngine-Group/unified-cache-management/blob/4b9acbc8dede919ae17b14c3a23903e89623d5e8/docs/docs-site/docs/en/developer-guide/cache-configuration/pipeline.md'
  - 'https://github.com/ModelEngine-Group/unified-cache-management/blob/4b9acbc8dede919ae17b14c3a23903e89623d5e8/docs/docs-site/docs/en/developer-guide/features/ec-connector.md'
  - 'https://github.com/ModelEngine-Group/unified-cache-management/blob/4b9acbc8dede919ae17b14c3a23903e89623d5e8/charts/unified-cache-chart/models/ascend/values-qwen3-0p6b-2p2-2d2.yaml'
  - 'https://github.com/ModelEngine-Group/unified-cache-management/blob/4b9acbc8dede919ae17b14c3a23903e89623d5e8/docs/docs-site/docs/en/toolkit/index.md'
  - 'vllm@62d4bc3c:vllm/distributed/ec_transfer/ec_connector/encoder_output_width.py#L59-L102'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/ucm_deployment.md#L459-L471'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/ucm_deployment.md#L553-L566'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: kv-pool
    kind: builds-on
    note: 同样经连接器查询和搬运，具体加载、保存与回收时序由各自实现决定
  - to: prefix-caching
    kind: builds-on
    note: 本地命中数是问 UCM 的起点；混合模型上还决定线性状态能否按块留档
  - to: pd-disaggregation
    kind: builds-on
    note: 集中式 PD 把共享存储当成 P 到 D 的交接点
  - to: mooncake-connector
    kind: builds-on
    note: P2P 模式由 Mooncake 承担 P 到 D 的传输
  - to: cluster-infrastructure-and-storage
    kind: builds-on
    note: UCM 第三层持久化依赖共享文件或并行文件系统（NFS / 3FS）与集群存储网络，存储选型边界见该页
  - to: kv-pool
    kind: alternative-to
    note: 同经 KV connector 复用外部前缀：AscendStore KV Pool 在 vllm-ascend 仓内直接管理显存区间与键名；UCM 通过薄转发外壳对接独立三层持久存储与多后端，并支持集中式 PD 交接
  - to: lmcache
    kind: alternative-to
    note: 另一套经 KV connector 接入的外部前缀缓存，Ascend 侧由外部插件自注册
  - to: kv-cache-cpu-offload
    kind: alternative-to
    note: 只存到本机主机内存、只给本实例用，没有共享存储这一层
contradicts: []
updated: '2026-12-30'
origin: direct
---

## UCM 是什么？

单靠计算卡显存里的内置[前缀缓存（prefix caching）](prefix-caching.md)，算好的长提示词既跨不出单个实例，引擎一重启也会清零；纯内存池虽然能跨实例共享，容量仍受集群 **DRAM**（宿主机动态随机存取内存）上限约束。**UCM（Unified Cache Manager，统一缓存管理器）是通过 vLLM `KV connector`（键值缓存连接器插口）接入的三级缓存系统，显存本身就是第一级。** 它把算好的前缀 [KV cache](kv-cache.md) 从显存延伸到本机内存快取，再异步落入共享文件或分布式存储（如 **NFS** 网络文件系统、**3FS** 高性能并行文件系统，底层选型见[大规模推理集群基础设施](cluster-infrastructure-and-storage.md)），让挂载同一后端的兼容实例与重启后的新进程都能取回历史前缀、跳过重复 Prefill（预填充）。

它与 [AscendStore KV Pool](kv-pool.md#kv-pool-是什么)、[LMCache](lmcache.md) 插在同一个 vLLM `KV connector` 插口上：模型前向与显存块分配依然完全归 vLLM 掌管，UCM 专注显存之外的多级缓存编排、持久化与淘汰。跨介质读取耗时、主机内存与存储写带宽都会影响收益，只有「取回时间 < 重算时间」的长前缀场景才真正划算。

```wiki-diagram
file: ucm-intuition
```

图里请求 A 在实例 1 算完开头三段，经 `UCMConnector` 先存本机内存（第 2 层），再落入共享存储（第 3 层）；请求 B 落在实例 2 时显存零命中，经 UCM 从共享存储经本机内存搬回实例 2 显存，B 只算自己不同的尾巴。搬回的数据照样占实例 2 显存块、由 [block table](block-table.md)（逻辑块到物理块的地址表）指过去。

## 为什么需要：显存里的前缀留不久，也不跨实例

**本地显存前缀缓存会在三种场景落空：并发升高被挤掉、请求路由到别的实例或 [DP](data-parallel.md)（数据并行）组、以及引擎重启清空显存。** UCM 用按存储介质扩容、跨节点共享且支持持久化的后端兜住这三类未命中。省下的依然是 **Prefill 计算**，Decode（解码）每步照样要算。

官方部署文档给过一组 8 机 PD 分离参考对比（模型为 **W4A8**［4 位权重、8 位激活量化］`GLM-5.1`，P 侧 `4` 台 **Atlas 800T A2（910B3）**共 `4 DP × TP8`，D 侧 `4` 台 Atlas A2 共 `8 DP × TP4`；先预填 `128` 条请求前 `80%` 输入，再并发测 `128` 条完整输入并各生成 `1,000` token，对比服务端首 token 时延 **TTFT** 与平均每输出 token 时延 **TPOT**）：

| 输入长度 | 全部重算 TTFT | 只开显存 prefix caching TTFT | 开 UCM TTFT | TPOT（三档接近） |
| --- | --- | --- | --- | --- |
| `32K` | `140,730 ms` | `108,879 ms` | **`51,861 ms`** | `64–66 ms` |
| `64K` | `181,864 ms` | `144,444 ms` | **`69,718 ms`** | `64–66 ms` |
| `128K` | `268,016 ms` | `267,680 ms` | **`105,083 ms`** | `65–66 ms` |

数据直观印证两点：第一，收益几乎全部落在 **TTFT** 上，三档 **TPOT** 基本持平；第二，多 DP 组下只开显存 prefix caching 在 `128K` 时几乎无改善（请求未必落回原 DP 组），而 UCM 放进共享存储让所有兼容组都能命中（注：该组数据出自上游官方 8 机报告，该例 `max-model-len=202,752`；本站的[昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)聚焦 `v0.34.0` 单机八卡套件，未重跑该 8 机长上下文集群用例）。

## 一条请求怎样经过 UCM：先问后搬，边算边存

**UCM 在[调度](vllm-scheduler.md)与[模型执行](npu-model-runner.md)两站配合：先问外部能在本地命中之后多补几个位置，再把数据搬入刚借到的设备块，最后异步提交保存并在结束/抢占处保护源块。**

```wiki-diagram
file: ucm-flow
```

以一条 `1,000` 位置的提示词、每段 `32` 位置（教学示意）为例：本地显存已命中前 `256` 位，UCM 连续存着前 `800` 位，则 UCM 在本地之后再补供 `544` 位，本步引擎只需自算末尾 `200` 位：

$$T_{\text{compute}} = 1{,}000 - \bigl(256 + (800 - 256)\bigr) = 200\text{ 个位置}$$

| 阶段（示意：提示词 `1,000` 位，每段 `32` 位） | 算式 | 位置数 | 位置区间 |
| --- | --- | --- | --- |
| UCM 在本地之后补供 | $800 - 256$ | **`544` 位** | 第 `256–799` 位 |
| 合并视作已算进度 | $256 + 544$ | **`800` 位** | 第 `0–799` 位 |
| 引擎仍须本地自算 | $1{,}000 - 800$ | **`200` 位** | 第 `800–999` 位 |

在 v0.34.0 中，`--kv-transfer-config` 的 `kv_connector` 填 `UCMConnector`。昇腾还注册实现类名 `UCMConnectorV1`，供多连接器重建统计。仓内的 `ucm_connector/connector.py` 创建外部 `ucm` 包的连接器，调度端把命中查询和分块结果交给它，MRV2 工作端再按层加载与保存。只填名字还不够，运行环境必须能导入外部包并读到 `UCM_CONFIG_FILE`。

执行链路有四条关键边界：

1. **全中仍留重算尾部**：普通整块至少留 `1` 位、普通逐层无投机至少留 `2` 位、有投机留 `草稿数 + 2` 位，保留采样输出与逐层调用点。
2. **默认同步调度与请求级异步**：普通路径默认同步调度（底层 I/O 可异步提交）；只有普通整块路径支持显式开启 `use_request_async_load: true` 进入 `WAITING_FOR_REMOTE_KVS` 请求级异步等待，逐层与混合子类不支持。
3. **`wait_for_save` 返回不等于全部落盘**：普通路径下该方法只负责提交或轮询任务，允许保存任务继续在途；真正保护源块不覆写发生在请求结束（暂缓还块）与抢占前（先等在途保存完成）。
4. **「计划搬」「真的到」「成功持久保存」是三个不同时刻**：调度命中只是计划，硬件或文件层失败须分别核对加载错误与持久化状态。

## 三层怎样放：显存、本机内存、共享存储

**官方推荐管线 `UcmPipelineStore`（配置写成 `Cache|Posix`）把三层串成两段搬运：`Cache` 管显存与本机内存快取，`Posix`（标准文件系统接口）管本机内存与共享文件存储。** 务必认清：**两台机器配了同名本地目录不等于共享存储**，必须共同挂载同一份网络文件系统（NFS）或并行文件系统（3FS）才能跨机可见。

### 主机预算拆分陷阱与四大存储后端

配置主机快取预算 `cache_buffer_capacity_gb`（参数以 `GB` 命名，外部新核心按 $2^{30}$ 字节即 `GiB` 换算）时，最容易踩**同机多实例超配陷阱**：单服务拉起 `2` 个本地 DP 时，新核心会把 `64 GiB` 自动平分成每个 Store `32 GiB`；但若由外部负载均衡起 `2` 个互不知情的独立单 DP 服务却各填 `64`，整机就会规划出 **`128 GiB`** 导致内存超配！

下图把 `64 GiB` 预算拆分陷阱，与 UCM 四大主流存储后端（`Cache|Posix`、`Cache|Ds3fs`、`Mooncake` / `DramPool`、`Cache|Compress|Posix`）的介质栈和硬前置条件一次对照清楚：

```wiki-diagram
file: ucm-fig-budget-and-backends
```

| 后端 | 存储介质与服务 | 必须先确认的前置条件 |
| --- | --- | --- |
| **`Cache\|Posix`** | 本机内存快取 + 共享文件（NFS / 本地 SSD） | 跨机共享必须挂同一份真实共享存储；多实例共用目录须协调清理归属 |
| **`Cache\|Ds3fs`** | 本机内存快取 + 3FS 原生客户端 I/O | 已有可读写的 3FS 服务与编译好的 `libds3fsstore.so`；普通本地目录不可替代 |
| **`Mooncake` / `DramPool`** | 跨机内存池（Mooncake 可再挂文件持久层） | Mooncake 须可达 master；`DramPool` 当前指南要求 Atlas A3+、**CANN**（昇腾异构计算架构）`9.1.0+`、**HIXL**（昇腾高速互联传输库）与 RDMA（远程直接内存访问） |
| **`Cache\|Compress\|Posix`** | 主机 KV 有损编码后再写文件 | 当前仅支持实际 **BF16**（16 位脑浮点）数据且不缩小显存占用；必须实测解码回放精度与 CPU 开销 |

## 和 KV Pool、LMCache 有什么不同

**三者对 vLLM 来说共用同一个 `KV connector` 接口，核心区别在「仓内厚度」、存储持久层与 PD 分离站位：**

| 维度 | [KV Pool（AscendStore）](kv-pool.md) | [LMCache](lmcache.md) | UCM（本页） |
| --- | --- | --- | --- |
| **实现归属** | 完全内置于 `vllm-ascend` 仓内，查询与起名全透明 | 外部包；由插件自注册 | 外部包；`vllm-ascend` 仓内保留 `UCMConnectorV1` 薄转发外壳并声明 `SupportsHMA` |
| **数据与持久化** | 侧重多节点内存池（可选 SSD 扩展） | 主机内存、磁盘、远端存储独立配置 | `Cache\|Posix` 经本机快取落入共享文件持久层（另支持 3FS / Mooncake / DramPool） |
| **PD 分离角色** | 默认只服务 P 侧前缀复用（D 须显式开） | 按连接器配置接入 | 支持**集中式**（充当 P→D 交接点）与 **P2P**（点对点直传，仅 P 侧管前缀）两种模式 |

与本机[KV cache CPU offload](kv-cache-cpu-offload.md)的区别同样明确：CPU 备份只留在单机主机内存服务本实例，没有跨机共享文件持久层。

## PD 分离时，UCM 站在哪

**在 [PD 分离](pd-disaggregation.md)里，必须分清「谁负责把本次请求的状态从 P 交给 D」和「谁负责保存跨请求可复用的前缀」。** UCM 提供两种部署站位：

```wiki-diagram
file: ucm
```

| 部署模式 | 本次 P→D 状态交接路径 | UCM 挂载位置 | 示意 `64 MiB` 状态总搬运量 |
| --- | --- | --- | --- |
| **集中式 PD** | P 写入共享存储，D 从共享存储读出（2 趟） | P、D 两端共用同一份 `UCM_CONFIG_FILE` | **`128 MiB`**（写 `64` + 读 `64`） |
| **P2P PD** | [Mooncake](mooncake-connector.md) 点对点从 P 直传 D（1 趟） | 仅挂在 P 侧（与 Mooncake 用 `MultiConnector` 组合）；D 只挂 Mooncake | **`64 MiB`**（直传 `64`） |

**集中式 PD 关键边界**：官方示例代理只保证先发 P、收到 HTTP 返回后再发 D，并不校验存储持久化回执——P 返回时写盘可能仍在途，D 查不到的块或尾部不足整块仍需自算。集中式架构胜在 P、D 完全解耦无状态；P2P 胜在同构节点交接时延更低。注意不同官方示例的 `use_layerwise` 开关取值不同（集中式设为 `false`，P2P 的 P 侧与混部示例设为 `true`），且该 YAML 键与 AscendStore 的同名键互不互通。

**放进 Kubernetes（容器编排平台）如何数 Pod**：官方 **Helm Chart**（Kubernetes 应用部署模板包）里 `Qwen3-0.6B` 多节点 `2P2D` 模板为单个服务组配置 `2` 个 P 逻辑实例与 `2` 个 D 逻辑实例，但**每个逻辑实例由 `1` 个入口 Pod 加 `1` 个 worker Pod 组成**，共 **`8` 个引擎 Pod**（$2 \times 2 + 2 \times 2 = 8$，申请 `8` 卡 NPU；路由器与 Mooncake master 等控制组件另计），不能把 `2P2D` 误算成 `4` 个 Pod。

## 多模态还有一份编码结果可以复用

图像、视频进入语言模型前先经视觉编码器（encoder）转成特征矩阵。除了 vLLM 进程内的[本地多模态编码器缓存](multimodal-encoder-cache.md#encodercachemanager-如何独立于文本-prefix-caching-复用特征)，外部 UCM 还提供独立入口 **`UCMECConnector`**（经 `--ec-transfer-config` 挂载，**EC** 即编码器缓存 Encoder Cache），把编码输出矩阵外置到共享存储。

**一项媒体必须整份命中、缺一块即整项重编。** 设一张图编码成 `5` 行 × `2` 列（BF16 每数 `2 B`）、每块存 `2` 行（教学示意）：前两块各装 `2` 行，第 `3` 块装最后 `1` 行并补 `1` 行零。读取端先分配完整 `3` 块（`24 B`），加载完后把前 `5` 行视图（`20 B` 有效数据，末块补零开销 `4 B`）交给模型：

$$B_{\text{pad}} = (3 \times 2 - 5) \times 2 \times 2\text{ B} = 24\text{ B} - 20\text{ B} = 4\text{ B}$$

```wiki-diagram
file: ucm-encoder-chunks
```

对接多模态插件时要核对编码宽度。上游 CPU 连接器用 `get_inputs_embeds_size()` 估算每块字节数，按模态传输时还可读取生产端启动时测得的输出宽度。依赖旧私有函数 `_get_encoder_cache_hidden_dim` 的外部包需要更新。

EC 加载失败直接向引擎抛错（不自动退回重编）；保存由每个 DP 组入口流水线阶段的 `TP=0`、**PCP**（预填充上下文并行）`=0` 负责异步提交并在步末等待收尾。注意 EC 的 `store_unique_id` 默认每次启动随机生成且按 DP 隔离，重启或跨 DP 共享必须显式配置同一存储域；且开启测试验证时须依次调用 `/reset_prefix_cache`（返回 JSON `{"success": ...}`）、`/reset_mm_cache` 与 `/reset_encoder_cache`（后两个接口成功时返回 HTTP `200` 空响应体，并非 JSON 布尔值）以排除本机缓存干扰。

## 混合模型接入边界与验证入口

**仓内 `UCMConnectorV1` 薄外壳实现了 `SupportsHMA`（混合缓存管理器支持），因此接入多缓存组异构模型不会触发 vLLM 自动关闭 HMA；但昇腾仓内 `patch_mamba_config` 只识别 `AscendStoreConnector`，接入 UCM 不会自动把线性注意力状态切为按块留档（`align`）。**

- **混合模型必开前缀缓存**：用 UCM 跑含线性递推状态的模型时，必须显式传 `--enable-prefix-caching`，否则线性状态不在块边界留档，中间位置无法续接。
- **严谨验证外部命中**：不要只看命中计数或第二次变快——固定权重、块长与并行拓扑后，先第一轮确认写入落盘，重启引擎排除原进程显存命中（测文件层还须核查文件读 I/O 与指标 `ucm:ucm_hit_tokens_total`），再联合核对加载无报错与输出正确性。可用 `use_lite: true`（Trace 模式）估算潜在命中率，并用独立工具包 `ucm-toolkit`（`precheck` / `posix-aio` / `dev-sandbox` / `metrics-view` / `nic-monitor`）定位瓶颈环节。

关于双机 16 卡异构混合模型 `GLM-5.3-Flash`（手动开前缀缓存把 **KDA**［核增量线性注意力］对齐到 `640` 块长、UCM 新 **HLA**［混合线性注意力缓存路径］补丁及 `8` 机外部长上下文压测边界）的完整对照，请直接查阅[GLM-5.3-Flash 分册五：跨实例共享缓存池](glm-5-3-flash-pd-and-offload.md#跨实例共享缓存池kv-pool-分卡存档与-ucm-混合状态演进)。

恢复混合状态时，还要问清哪些组已经写入。`get_loaded_kv_cache_group_ids` 优先询问外部分发器，若它没有实现该钩子就查内部连接器。两者都没有给出结果时，才沿用 vLLM 基类的可缓存组范围。

## 两台机器能否读到同一份缓存

先确认两端的 `/mnt/cache` 指向同一份 NFS 或 3FS 挂载。路径相同的两块本地盘无法共享内容。再看交接方式。集中式 PD 用存储传递状态，P2P PD 仍由 Mooncake 直传当次状态，UCM 在 P 侧复用前缀。

衡量收益时优先看首 token 等待时间（TTFT）。省掉的是预填计算，官方对比中三种方案的逐 token 解码时间（TPOT）很接近。

## 更换权重和扩容前先检查什么

`RequestHasher` 使用模型末级目录名、TP、数据类型与布局摘要，不校验权重和分词器的内容。更换任一项时，都应切换缓存命名空间或清空旧缓存。两个独立服务若各自配置 `cache_buffer_capacity_gb: 64`，整机就要为它们合计预留 128 GiB。

| 症状 / 高频踩坑 | 真实根因与边界条件（`v0.34.0` 主基线） | 排查顺序与工程处置 |
| --- | --- | --- |
| **启动报 `ModuleNotFoundError: No module named 'ucm'`** | `vllm-ascend` 仓内仅放转发外壳，真正引擎在独立安装的外部 `ucm` 包中（须匹配 CANN、A2/A3 与引擎版本） | 按官方 Quickstart 安装匹配镜像或带后端 extra 的 Wheel，勿仅装纯 Python 壳 |
| **同机起多个独立单 DP 服务导致主机内存爆掉** | 外部负载均衡拉起的独立服务彼此不可见，各自按 `cache_buffer_capacity_gb` 独立申请 `GiB` 缓冲 | 按「整机预留 ÷ 同机独立服务数」手工折半填预算，并核对日志里的 `每 Store 预算` |
| **混合模型接 UCM 后前缀完全接不上** | `patch_mamba_config` 只对 `AscendStoreConnector` 自动设 `align`，接 UCM 默认不留中间状态档 | 显式加 `--enable-prefix-caching`，并确认所装外部 UCM 版本包含对应 HLA 混合补丁 |
| **流水线并行（PP）配普通整块模式，或混合组配 `recompute` 策略报错** | 外部分发器显式拒绝 PP 配普通整块模式，以及混合多组选择 `kv_load_failure_policy='recompute'` | 按版本支持矩阵改用逐层模式或 `fail` 失败策略 |
| **Helm 2P2D 模板部署后发现占了 8 张 NPU 而非 4 张** | 每个逻辑实例含 `1` 个入口 Pod + `1` 个 worker Pod，2P2D 共 `8` 个引擎 Pod | 部署前先跑 `helm template` 核对引擎 Pod 数、反亲和与端口冲突；客户端应连 `kthena-router` 网关 |
| **多模态 EC 测试第二轮命中却没走到文件层** | 只调 `/reset_mm_cache` 不会清本地 encoder 输出，且默认 `store_unique_id` 重启后变新值 | 测试期设 `VLLM_SERVER_DEV_MODE=1`，依次调用三项 reset 接口（核对 `/reset_prefix_cache` 的 JSON `success` 与后两者 HTTP `200` 状态码） |

## 对照源码

### 怎么开

第一步编写 `UCM_CONFIG_FILE`（所有读取进程/容器必须可见；集中式 PD 设 `use_layerwise: false`，P2P 的 P 侧与混部示例设 `true`）[S1]：

```yaml
ucm_connectors:
  - ucm_connector_name: "UcmPipelineStore"
    ucm_connector_config:
      store_pipeline: "Cache|Posix"
      storage_backends: "/mnt/shared_ucm"
      cache_buffer_capacity_gb: 64
enable_event_sync: true
use_layerwise: false
```

第二步在 `vllm serve` 挂载 `--kv-transfer-config`（集中式 P/D 同配；P2P 则 P 侧用 `MultiConnector` 组合 `MooncakeConnectorV1` 与 `UCMConnector`，D 侧只挂 `MooncakeConnectorV1`）[S2]：

```bash
--kv-transfer-config '{
  "kv_connector": "UCMConnector",
  "kv_role": "kv_both",
  "kv_connector_extra_config": {"UCM_CONFIG_FILE": "/path/to/ucm_config.yaml"}
}'
```

多模态编码器缓存通过独立参数 `--ec-transfer-config` 指定 `UCMECConnector`（模块 `ucm.integration.vllm.ucm_ec_connector`，角色 `ec_both`）[S14]。

### 源码位置与口径边界

- **昇腾仓内注册与薄转发外壳（`v0.34.0`）**：`UCMConnector` 注册、继承 `SupportsHMA` 与调度和执行方法转发见 `kv_transfer/__init__.py`[C4] 与 `ucm_connector/connector.py`[C5]；`patch_mamba_config` 仅识别 `AscendStoreConnector` 见[C6]；8 机 TTFT/TPOT 对比见 `ucm_deployment.md`[S3]，拓扑与输入上限见[S18][S19]。
- **上游接口与 EC 编码宽度**：`KVConnectorBase_V1` 契约、调度查询与 CPU 缓存宽度 见 `base.py`[C7]、`scheduler.py`[C8] 与 `ec_connector/cpu/common.py`[C9]。按模态测量见[C17]。
- **固定外部 UCM 实现（`4b9acbc8`）**：请求生命周期、预算拆分、`RequestHasher` 键身份与四大后端见[S10][S11][S12][S13]；Helm `2P2D` 八 Pod 模板与 `ucm-toolkit` 见[S15][S16]。
- **口径与待核项**：`1,000 / 256 / 800` 查询算例、`64 MiB` PD 搬运与 `5 × 2` EC 分块为教学设定[A]；`544` 补供、`128 vs 64 MiB`、`8` 引擎 Pod 与 `4 B` 补零开销由公式和模板静态推出[D]；同名目录未共享、独立服务 `128 GiB` 超配与 EC 必须三次重置由源码与配置机制归纳[I]。待核：目标集群下 3FS / DramPool / 压缩存储的实际读写带宽与端到端精度收益须按固定外部 UCM 版本实机验收。
