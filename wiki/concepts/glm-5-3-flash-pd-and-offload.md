---
id: glm-5-3-flash-pd-and-offload
title: GLM-5.3-Flash 分册五：非对称 PD 分离、分级卸载与跨实例缓存算例
type: concept
origin: direct
summary: >-
  解剖双机 16 卡 GLM-5.3-Flash 面对 PD 分离、本机三级卸载与跨实例缓存池的五组状态账本，涵盖硬拆 1P1D 退回 EP8、旧版 V1 full 组误乘、CPU/Layerwise/Sparse 门禁及 KV Pool/UCM 对齐。
aliases:
  - GLM PD 分离与卸载
  - GLM Mooncake 五组交接
  - GLM 1P1D 退化
  - GLM 分级卸载与外部缓存
chapters:
  - '09'
order: 150
sources:
  - 'https://github.com/vllm-project/vllm-ascend/blob/0576b6471c7a35707920a665352391d33c77451c/docs/source/tutorials/models/GLM5.3-Flash.md'
  - 'vllm-ascend@db701c1f:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L1-L160'
  - 'vllm-ascend@db701c1f:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_layerwise_connector.py#L1-L160'
  - 'vllm-ascend@db701c1f:vllm_ascend/patch/platform/patch_kv_cache_utils.py#L517-L698'
  - 'vllm-ascend@db701c1f:vllm_ascend/patch/platform/patch_mamba_config.py#L59-L226'
  - 'vllm-ascend@db701c1f:vllm_ascend/core/recompute_scheduler.py#L1-L160'
  - 'vllm-ascend@db701c1f:vllm_ascend/ascend_config.py#L78-L256'
  - 'vllm-ascend@db701c1f:vllm_ascend/platform.py#L805-L920'
  - 'vllm@0fc695fc:vllm/v1/core/kv_cache_manager.py#L198-L269'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L1627-L1704'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_layerwise_connector.py#L746-L818'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1426-L1484'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1795-L1842'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1865-L1950'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/backend/mooncake_layerwise.py#L100-L145'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/layerwise/cache_planner.py#L302-L327'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/cache_reuse.py#L17-L24'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L616-L624'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/sparse_kv_offload/sparse_kv_offload_manager.py#L1567-L1579'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/offloading/worker.py#L167-L220'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: pd-disaggregation
    kind: variant-of
    note: 本分册承接 GLM 五组混合状态交接、旧版 V1 full 组误乘压缩比 4 及双机硬拆 1P1D 退回 EP8 推演
  - to: mooncake-connector
    kind: variant-of
    note: 本分册承接 1P1D 下 R1 full 组 63.75 MiB、KDA 18.2 MiB/卡、24 显存段注册与旧 Layerwise 同层三名阻断
  - to: kv-cache-cpu-offload
    kind: variant-of
    note: 本分册承接被抢占请求 7.47–7.53 GiB 释放口径与旧镜像 CPU 卸载三道阻断点
  - to: kv-cache-layerwise-offload
    kind: variant-of
    note: 本分册承接 12 层稀疏 MLA 69.7 MiB/层节拍（105 块合计 836.7 MiB）与 KDA 缺逐层入口边界
  - to: kv-cache-sparse-offload
    kind: variant-of
    note: 本分册承接 Atlas A3 / D 端 / 单缓存组四项代码门禁与假设热缓冲 3.75 GiB 推演
  - to: kv-pool
    kind: variant-of
    note: 本分册承接只开 KV Pool 段长落到 133,120 失效、同开前缀缓存落到 640 及 8 卡潜向量单份存档规则
  - to: ucm
    kind: variant-of
    note: 本分册承接 UCM 未改写 KDA align 模式及新 HLA 混合路径补丁边界
  - to: lmcache
    kind: variant-of
    note: 本分册承接 LMCache 未声明 SupportsHMA 阻断 GLM 五组混合状态与单 chunk 3.19 MiB/卡估算
  - to: recompute-scheduler
    kind: variant-of
    note: 本分册承接混部禁开与 1P1D 拆池后 EP8 无法跳过跨 DP 对齐的重算分流推演
  - to: recompute-cpu-offload
    kind: variant-of
    note: 本分册承接 D 端默认 8 GiB 主机预算折合每卡 127 块（仅存 1 条 67K 请求）推演
  - to: dyntra-lb
    kind: variant-of
    note: 本分册承接 640 逻辑块下满长 208 块达不到 700 块动态唤醒门槛的结构推演
  - to: glm-5-3-flash-two-node
    kind: builds-on
    note: 沿用双机 16 卡混部与单机 8 卡 EP8 对比账，展开全部跨实例交接与分级卸载推演
  - to: concurrent-requests
    kind: builds-on
    note: 承接多请求场景下为避免 6,000 token 长提示词拖慢 decode 组而拆分 PD 分离的异构五组账本
contradicts: []
updated: '2026-12-29'
---

标准全注意力模型只有单一缓存组，而 `GLM-5.3-Flash` 把 `12` 层稀疏 MLA、索引器尾状态与 `34` 层 KDA 递推状态装进了 `5` 个异构缓存组。官方历史双机配方（`vllm@0fc695fc` + `vllm-ascend@db701c1f`，两台 Atlas 800 A2、`TP8 / DP2 / EP16`、`W8A8`，见[我们的部署](glm-5-3-flash-two-node.md#部署前提)）采用共置混部、未配置任何 KV 传输；本分册基于源码推演 PD 拆分、三级卸载、外部缓存池与重算/水位调度边界。

## 双机硬拆 1P1D 与 Mooncake 五组状态交接账

**混部痛点与硬拆 1P1D 的代价。** 在默认混部下，长提示词插进 decode 批会迫使整步放弃 `FULL_DECODE_ONLY` 图回放退回 eager，并越过 `128` 门槛将两台机器的 MoE 同步拖出 MC2 改走 AllGather。然而，若把仅有的两台 8 卡 A2 直接硬拆成 **1 台 P + 1 台 D（1P1D）**，每侧实例只剩 `8` 张卡且必须各自装下完整模型，**EP16 退回 EP8**（每卡从 `18` 个路由专家暴涨至 `36` 个）：按语言权重子账，每卡权重由 `20.58 GiB` 升至 **`38.72 GiB`**，KV 块数从 `3,908` 块腰斩至 **`1,577` 块**（不含视觉塔等表外项），且同时违背 A2 启用 MC2 的 `EP >= 16` 与 `每卡专家 <= 24` 两条门禁，使 D 端即便全是纯 decode 也**彻底失去 MC2 快路径**。要维持 MC2，P/D 两侧各须配置至少两台机器（每侧保持 `EP16`）。

**五组混合状态交接与旧版 Mooncake V1 压缩比偏差。** 交接一条 GLM 请求不能只传 MLA 潜向量，必须把 `5` 个缓存组（`1` full 组 + `1` 尾状态组 + `3` KDA 组）停在同一位置边界一起交给 D（含 KDA 递推状态组时走截断路径：P 少算最后 `1` 个位置，且要求 P 的 TP 不小于 D 且能整除）。在历史快照 `db701c1f` 的 `MooncakeConnectorV1`（基于 Mooncake RDMA 的点对点 KV 传输连接器旧版）静态读码中，存在一处严重的混合 full 组块数折算偏差：full 组里 MLA 主缓存（压缩比 `1`）与索引器 K（压缩比 `4`）共用 `640` 块号，但 V1 连接器顺次覆盖读取压缩比后留下 `4`，把每块误算成 $640 \times 4 = 2{,}560$ 个位置：

$$N_{\text{P}} = 2{,}000 - 1 = 1{,}999 \;\Longrightarrow\; \text{应传 } \lceil 1{,}999 \div 640 \rceil = \mathbf{4\text{ 块}}, \quad \text{V1 误算 } \lceil 1{,}999 \div 2{,}560 \rceil = \mathbf{1\text{ 块}}$$

因此提示词只要超过 `641` 个 token，V1 就会把本该传输的 $\lceil (P - 1) / 640 \rceil$ 块误算成 $\lceil (P - 1) / 2{,}560 \rceil$ 块；以上述 `2,000` token 算例为例，若 D 端整除检查未先拦下，就会把双方块表静默截齐为 `1` 块，令后 `3` 块历史处于未写入的错误状态：

```wiki-diagram
file: pd-fig-glm-fullgroup-mismatch
```

**1P1D 下 R1 的搬运账、24 段注册与旧 Layerwise 阻断。** 假设双端均为 `TP8`（8 对卡并行直读），R1（`4` token，P 交出 `3` 位置）在 full 组仍按整块 `640` 搬运，每张 D 卡读 `8,355,840 B ≈ 7.97 MiB`，因潜向量在 TP8 间逐卡复制，8 张 D 卡共搬 **`63.75 MiB`** 相同数据；而 `34` 层 KDA 按头切分零重复，且连接器只挑 P 端当前有效块（跳过 `3` 个 MTP 候选槽和页补齐空白），仅搬卷积 `36,864 B` + 递推 `524,288 B` = `561,152 B/层`，每张 D 卡 `34` 层合计 **`18.20 MiB`**（8 张 D 卡合计 `145.56 MiB`，反超 full 组的一倍多）。将两项按统一口径相加：单张 D 卡共搬 **`7.97 + 18.20 = 26.16 MiB/卡`**，8 张 D 卡总计 **`63.75 + 145.56 = 209.31 MiB`**（均不含尾状态组）。显存注册方面，专用布局共 `12` 大槽 + `12` 小槽 = **`24` 段**（低于 `256` 段上限）；P 端源块一直押到 D 读完才放（按 `120–121` 块对照单机 `1,577` 块约占 `1/13`，超时 `480 s` 兜底回收）。此外，旧版 `MooncakeLayerwiseConnector` 断言每个物理层号只对应单一缓存名，与 GLM 稀疏 MLA 单层挂三名直接冲突，且旧 KDA 实现缺少逐层等待/保存钩子，无法直接启用。

## 本机分级卸载：CPU 同步栅栏、逐层节奏与稀疏卸载门槛

三条本机向宿主机 **DRAM**（动态随机存取内存，即主机内存）借容量/带宽的路径，在双机 `GLM-5.3-Flash` 上各自呈现清晰的结构门槛：

1. **CPU Offload（本机冷前缀备份）**：混部下 `32` 条请求跑到约 `67,000` 位置触发抢占时，被逐请求每卡归还 `120–121` 块（`956–964 MiB`，单机 8 卡池容量合计 **`7.47–7.53 GiB`**，重算需约 `9` 步；注意释放池容量不等于实际传输有效字节，且默认只存 prompt 不存 decode）。在历史镜像 `db701c1f` 上强开 CPU Offload 会连续撞上三道墙：① `NPUOffloadingSpec` 引用的旧上游模块在 `0fc695fc` 已删导致导入失败；② 仅接受单一缓存组，拦截 GLM 的 `5` 个组；③ 按“每层一对 K/V 张量”分配主机缓冲，与 GLM `24` 片共享显存及 KDA 块边界状态对齐不兼容（`v0.34.0` 已改按缓存组页字节视图搬运，但 GLM 仍需独立验收）：

```wiki-diagram
file: kv-cache-cpu-offload-fig-glm-barriers
```

2. **Layerwise 分层卸载（边算边搬）**：GLM 的 `12` 层稀疏 MLA（第 `3, 7, ..., 43` 层 + 第 `45` 层 MTP）每层每块 `640 × 1,088 B = 680 KiB`。以 `67,000` 位置占 `105` 块推算，全量取回单层 MLA 约 **`69.7 MiB`**、`12` 层合计 **`836.7 MiB/卡`**（两层 MLA 之间夹着 `3` 层 KDA 计算窗口可提供掩盖机会；单层 KDA 基线预留页为 `4 × 640 KiB = 2.5 MiB`）。但在 `db701c1f` 中，34 层 KDA 未调用逐层等待/存出入口导致层号计数错位。`v0.34.0` 的 `glm5_next_text` 共享缓冲规划允许 Memcache 或 Mooncake。若复用的是递推状态，必须使用 `align` 模式且预填充检查点块数为零。`cache_reuse.py` 还把索引器尾环排除在复用范围之外。配置通过后仍要验证实际传输。

```wiki-diagram
file: kv-cache-layerwise-offload-fig-glm-cadence
```

3. **Sparse 稀疏卸载（全历史留主机、按需搬热行）**：历史镜像 `db701c1f` 无此功能；即便升至 `v0.34.0 / main`，在双机 A2 上也会被**四项代码报错检查与一项验证范围**拦下——① 硬件仅放行 **Atlas A3**（非 A3 抛 `RuntimeError`）；② 真正释放设备缓存须在 PD 分离的 **D 端**（`kv_consumer`），`keep_device_kv_cache` 只供调试；③ 目标和草稿各组须同块长，且恰好一组驻主机；历史五组的块长不同；④ 常规路径热缓冲须整除逻辑块 `640`（最小合法值 `2,560`，3 个草稿令自动值为 `8,192`，无法整除）；此外官方验证清单只列 GLM-5.1/5.2 与 DeepSeek-V3.2。若假设放开限制按 `2,560` 槽、满载 `128` 查询行估算，`12` 层固定热缓冲需 **`3.75 GiB/卡`**（把 `32` 条满长主 KV 约 `48.8 GiB` 卸至默认 `110 GiB` 主机池，设备仅留索引器与尾状态），全不命中单步最多从主机搬 `3 GiB` 主体 + `4.5 MiB` 尾部：

```wiki-diagram
file: kv-cache-sparse-offload-fig-glm-gates
```


## 跨实例共享缓存池：KV Pool 分卡存档与 UCM 混合状态演进

跨实例共享缓存池把算过的历史前缀存进独立缓存集群，让多台推理机免重算直读；在 `GLM-5.3-Flash` 的 `640` 逻辑块与 `34` 层 KDA 递推状态下，两条主线（KV Pool 与 UCM）呈现出关键的对齐与演进规律：

1. **KV Pool（跨实例块级共享池）**：缓存池的最小读写段长由 `lcm(块长, 对齐粒度, KDA 状态保存边界)` 决定。在历史双机配置下，若**只开 KV Pool 而未开前缀缓存**，KDA 采取 `none` 模式（只保留最近 `1` 份状态，把保存边界撑到满长 `133,120`），最小公倍数 $\operatorname{lcm}(640, 4, 133{,}120) = \mathbf{133{,}120}$——常规请求根本够不到一条可查询段；**同时打开前缀缓存**后，KDA 切为 `align` 模式在每个块边界固定保存递推状态，段长收敛回 **`640` token**（如 `4` token 短提示词 R1 不足 `640`，不会发起任何查询或上传）。在分卡存档上，一台 `TP8` 机器按以下规则避免冗余：
   - **稀疏 MLA 与压缩索引器**：`8` 张卡存完全相同的潜向量，KV Pool 只由 **rank 0 写一份、8 卡并发读同一份**（按 `640` token 整块计 `8,355,840 B`）；
   - **34 层 KDA 状态**：每张卡各自负责 `1/8` 的线性注意力头，**8 张卡各自按 rank 号独立读写自己的 KDA 切片**，零冗余且不互相覆盖：

```wiki-diagram
file: kv-pool-glm-cards
```

2. **UCM（Unified Cache Manager，统一缓存管理器）**：在历史双机基线中，`vllm-ascend` 的补丁只对 `AscendStore` 名称自动改写 KDA 的 `align` 保存模式，未识别 UCM 连接器名；因此用 UCM 跑 GLM 也必须**显式开启前缀缓存**，才能让块边界与 KDA 状态落齐在 `640` token 上。此外，UCM 在社区版本中持续引入面向异构混合架构的新路径（涵盖 **HLA**，即异构线性与稀疏混合注意力长上下文缓存接入、KDA/索引器状态保存钩子以及图编译与 `FULL` 模式降级兜底；另见外部 8 节点 200 请求长上下文压测中 **TTFT**，即首 token 延迟，从 `219.7 s` 降至 `125.6 s` 的异构组合数据，该数据与本仓库历史双机配方分属不同拓扑与软件版本，不可直接混用）：

```wiki-diagram
file: ucm-fig-k8s-and-glm-hla
```

3. **LMCache（外部块级多级缓存）**：上游 `LMCacheConnectorV1` 未继承 `SupportsHMA`（混合缓存管理器支持接口），因此在 GLM 五组混合模型上无论关还是显式开混合缓存管理都会在启动期抛 `ValueError`；即使改通互斥，其自带适配器也装不下 `34` 层不按位置存储的 KDA 状态与稀疏 MLA 索引器缓存，且逐层 MLA 直接报错。按 GLM 每卡每位置 `13,056 B`（`12` 层稀疏 MLA 加索引器压缩缓存）静态换算，若假定补回 `1` 个 `chunk = 256` 位置，每卡待写入约 **`3.19 MiB`**、单 DP 组 `8` 张卡合计约 **`25.5 MiB`**（不含 KDA 固定递推状态）。

## 重算抢占与水位路由在双机混合模型下的约束

当单实例 KV 池被长上下文打满、需要把溢出或被抢占的请求送去重算、卸载或跨 DP 组动态分流时，双机 `GLM-5.3-Flash` 面临三项硬约束：

1. **RecomputeScheduler（重算调度器）**：首先，它**禁止在共置混部节点开启**（检测到非分离角色会直接抛 `ValueError`），因此官方默认双机混部无法启用。其次，即便将两台 A2 硬拆为 `1P1D` 并在 D 端开启，如第一节所算每侧仅剩 `EP8`，不仅彻底失去 MC2，也同时失去依附于 MC2 的跨 DP 同步优化机会；若同时使用细粒度张量并行（`fine-grained TP > 1`），还需区分重算帧回流与 `FINISHED_ABORTED` 异常终止语义，避免误把重算回迁当作客户端断开。
2. **Recompute CPU Offload（被抢占请求的宿主机备份）**：在 D 端尝试启用 `PreemptOffloadConnector` 把被抢占请求的 KV 暂存到宿主机内存时，默认宿主机预算为 **`8 GiB`**，均分到本机 `8` 张卡后每卡仅 **`1 GiB`**（`1,024 MiB`）。按 GLM 单卡每 `640` 逻辑块约占 `7.969 MiB` 换算，扣除保留槽后每卡仅得：

$$N_{\text{cpu\_blk}} = \left\lfloor \frac{1{,}024}{7.969} \right\rfloor - 1 = \mathbf{127\text{ 块}}$$

对照混部场景下一条跑到 `67,000` 位置的请求就占用 `120–121` 块，这 `127` 块**只够兜住 1 条被抢占的长请求**，第二条就会直接穿透回退重算——要发挥作用必须按并发规模显著上调主机内存预算。
3. **DyntraLB（基于 KV 水位的动态负载均衡）**：DyntraLB 在源码中要求 **D 端角色 + 单机多 DP + MoE 架构**，而官方双机混部每台机器只挂 `1` 个 DP 组（跨两台机共 `DP2`），天然不满足单机多 DP 前提。更深层的是块长结构约束：DyntraLB 的 `dynamic` 动态唤醒门槛按逻辑块数判定（默认 **`700` 块**），而 GLM 的单块容量是普通模型的 `5` 倍（`640` vs `128`），一条跑满 `133,120` 上限的请求也仅占 $133{,}120 \div 640 = \mathbf{208\text{ 块}} < 700$，因此即便在多 DP 节点强行配置默认门槛，`dynamic` 模式也永远不会被单条长请求自动唤醒。核对当前水位时，要按主缓存组计数，避免将私有尾状态重复计入。

在 `v0.34.0` 的 MRV2 部署中，先核对 Mooncake 注册的传输组，再看每组是否完成，不能仅凭一组命中就放行解码。逐层池的 PP 分段须覆盖每个缓存组，DCP 会拒绝 `align` 递推状态。Sparse Offload 的 `store_port_base` 默认 `8500`，同一网络命名空间的独立服务要错开端口范围。

调度器还会改变回放行为。`DyntraLB` 与均衡调度互斥；重算调度、动态水位路由或均衡调度生效时，平台会关闭 SWA 有界回放。诊断重算量时应检查最终配置。

## 生产边界与防坑速查表

在双机混合架构上规划 PD 拆池、本机三级卸载、外部缓存池或重算水位调度时，须先越过下表六道代码与容量门槛（昇腾平台接线与图捕获实录见[分册六](glm-5-3-flash-ascend-runtime.md)）：

| 场景与动作 | GLM-5.3-Flash 实际表现与代码门禁 | 推荐处理策略 |
| --- | --- | --- |
| 仅用两台 8 卡 A2 硬拆 `1P1D` | 每侧 `EP16` 退回 `EP8`，每卡权重由 `20.58 GiB` 涨至 `38.72 GiB`，KV 块减半至 `1,577` 块，并彻底失去 MC2 快路径 | 两台 A2 保持混部；要做 PD 分离至少准备 `4` 台机器（每侧保 `EP16`） |
| 历史镜像 `db701c1f` 开 `MooncakeConnectorV1` | full 组压缩比被索引器 `4` 覆盖，提示词超过 `641` token 少算块数（如 `2,000` token 误算 `1` 块而非 `4` 块） | 按 `v0.34.0` 教程核对两端并行度及各组传输计划 |
| 历史镜像开启本机 CPU Offload / Layerwise | CPU Offload 撞旧模块导入、单组限制与 24 片共享显存三道墙；Layerwise 撞单层三名断言与 KDA 缺逐层钩子 | 勿在历史绑定镜像硬开本机卸载；升级 `v0.34.0` 后逐组检查复用条件与后端 |
| 双机 Atlas 800 A2 开启 Sparse Offload | 设备、解码端角色、主机组数与块长、热槽对齐均需核对 | A2 不适用。A3 还要保证各组同块长、只有一个主机组，热槽数是块长的整数倍 |
| 只开 KV Pool 或 UCM 不开前缀缓存 | KDA 停在 `none` 模式令对齐段长落到 `133,120`，所有常规请求均无法读写外部缓存池 | 必须同时开启前缀缓存，将 KDA 切至 `align` 模式把段长收敛到 `640` |
| D 端按默认 `8 GiB` 开重算 CPU 卸载或 `700` 块开 DyntraLB | `1 GiB/卡` 仅得 `127` 块（勉强存 `1` 条 `67K` 请求）；`640` 块下满长 `208 < 700` 永远不唤醒动态水位 | 按每条长请求 `1 GiB/卡` 放大主机预算；启用 DyntraLB 时须按 `640` 块长等比下调块数门槛 |

## 对照源码

- 官方历史双机 GLM-5.3-Flash 启动教程明确采用共置混部，未启用 KV 传输、CPU 卸载或外部缓存池 [S1]。
- 历史镜像 `db701c1f` 的 `MooncakeConnector` 与 `MooncakeLayerwiseConnector` 分别保留了 full 组压缩比顺次读取、KDA 有效块挑拣及单层单缓存名断言逻辑 [C2][C3]。`v0.34.0` 的混合缓存注册与完成通知见 [C10][C11]，调度互斥、回放降级和稀疏卸载条件见来源 12–14。逐层复用、主机组检查和按页搬运见来源 15–20。
- 混合模型五组布局、24 片共享显存切分与 KDA `none/align` 状态边界由平台补丁 `patch_kv_cache_utils.py` 与 `patch_mamba_config.py` 协同定义 [C4][C5]，并与上游 `KVCacheManager` 块对齐接口联动 [C9]。
- `RecomputeScheduler` 角色校验、重算配置项与平台连接器/硬件能力门禁分布于 `recompute_scheduler.py`、`ascend_config.py` 与 `platform.py` [C6][C12]。
- **推导与待核边界**：硬拆 `1P1D` 退回 `EP8`（`38.72 GiB` / `1,577` 块）、V1 `2,000` token 误算 `4 → 1` 块、R1 搬运（每卡 `7.97 + 18.20 = 26.16 MiB/卡`，8 卡总计 `63.75 + 145.56 = 209.31 MiB`，不含尾状态）、CPU 卸载释放 `7.47–7.53 GiB`、Layerwise `69.7 MiB/层`、Sparse 假设热缓冲 `3.75 GiB`、重算 CPU 卸载 `127` 块与 DyntraLB `208 < 700` 均由源码与显存账静态推出 [D]；`R1` 及 `67,000` 位置抢占点为教学设定 [A]。待核：升级 `v0.34.0` 后 GLM-5.3-Flash 端到端跨机 PD 传输吞吐、UCM HLA 实测延迟与各级卸载带宽收益尚缺双机 A2 真机压测 [I]。
