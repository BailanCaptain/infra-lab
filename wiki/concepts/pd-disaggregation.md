---
id: pd-disaggregation
title: PD 分离：prefill 与 decode 分给两组实例时怎样交接历史
type: feature
legacyAnchors:
  放到-glm-双机拆开会怎样: 拓扑配比连接器角色与端口边界核对
  钉住版本里长提示词交接时-full-组会少传块: 拓扑配比连接器角色与端口边界核对
  把这两台机器拆成一-p-一-d: 拓扑配比连接器角色与端口边界核对
  五组混合状态交接与双机-1p1d-拆分推演: 拓扑配比连接器角色与端口边界核对
  旧版-v1-连接器对混合-full-组的块数折算偏差: 拓扑配比连接器角色与端口边界核对
  双机硬拆-1p1dep16-退回-ep8-与失去-mc2: 拓扑配比连接器角色与端口边界核对
  glm-要一起交接哪些状态: 拓扑配比连接器角色与端口边界核对
  常见误解: 拓扑配比连接器角色与端口边界核对
  生产边界与防坑速查表: 拓扑配比连接器角色与端口边界核对
summary: >-
  PD 分离让一组机器处理提示词（Prefill）、另一组机器负责逐词续写（Decode），经连接器跨实例交接历史状态。本页通过二维交互块号映射与昇腾 910B3 真机反例，讲清交接点、租约释放与何时反而得不偿失。
aliases:
  - PD
  - PD 分离
  - PD Disaggregation
  - Prefill/Decode 分离
  - Prefill-decode Disaggregation
  - disaggregated prefill
  - 分离部署
  - PD 混部
  - P 节点
  - D 节点
  - P 实例
  - D 实例
  - kv_role
  - kv_producer
  - kv_consumer
  - kv_both
  - prefill_tp_size
  - decode_tp_size
  - kv_transfer_params
  - MooncakeConnectorV1
  - MultiConnector
  - NixlConnector
  - NIXL
  - ADXL
  - AscendDirectTransport
  - ECCPUConnector
  - KV 租约
  - 双向 KV 传输
  - 预填充与解码分离
  - 两拨卡分离
chapters:
  - '18'
order: 10
sources:
  - 'vllm-ascend@4fdaeb39:docs/source/developer_guide/Design_Documents/disaggregated_prefill.md#L1-L108'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/__init__.py#L81-L136'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L182-L264'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L811-L1082'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L1908-L2291'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/base_scheduler.py#L389-L530'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/pull_scheduler.py#L425-L735'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L951-L1177'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1454-L1536'
  - 'vllm-ascend@4fdaeb39:examples/disaggregated_prefill_v1/load_balance_proxy_server_example.py#L954-L1122'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1574-L1594'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/nixl/base_scheduler.py#L82-L536'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/nixl/pull_scheduler.py#L88-L296'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/nixl/pull_worker.py#L31-L174'
  - 'raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L1610-L2156'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1788-L2130'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/nixl/base_worker.py#L3449-L3471'
  - 'vllm@62d4bc3c:examples/disaggregated/disaggregated_serving/disagg_proxy_multiturn.py#L166-L183'
  - 'vllm-ascend@4fdaeb39:docs/source/tutorials/features/pd_disaggregation_mooncake_single_node.md#L134-L150'
  - 'vllm@65ada0c4:vllm/distributed/kv_transfer/kv_connector/v1/nixl/base_worker.py#L170-L176'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: prefill
    kind: builds-on
    note: P 实例做的就是整段提示词的 prefill；混合步为什么拖慢 decode 也在那页
  - to: kv-cache
    kind: builds-on
    note: 交接的是各层留下的历史状态，标准单组 KV 与混合多组状态各自多大、怎样分组见该页
  - to: block-table
    kind: builds-on
    note: 源块与目的块各属自己的块池，块号怎样对应显存见该页
  - to: cann-hccl
    kind: builds-on
    note: 跨实例 KV 传输依赖设备网络预检、HIXL/RDMA 链路与端口规划
  - to: cluster-infrastructure-and-storage
    kind: builds-on
    note: 跨节点 PD 池的高并发 KV 交接需要独立的无损参数面网络（RoCEv2 + PFC/ECN）与 Rail-Optimized 拓扑支撑
  - to: tensor-parallel
    kind: builds-on
    note: P 与 D 可配置非对称 TP 切分，需理解注意力头分片与重排约束
  - to: data-parallel
    kind: builds-on
    note: P 与 D 各自按需配置独立 DP 实例组，分别优化 TTFT 与 TPOT
  - to: chunked-prefill
    kind: alternative-to
    note: 不拆实例，把长提示词切块混进 decode 步，是限制 prefill 干扰的另一条路
contradicts: []
updated: '2026-12-28'
origin: direct
---

## 一条请求的 prefill 和 decode，为什么要交给两组机器？

**PD 分离（Prefill/Decode Disaggregation）** 用两套独立启动的推理实例分别承担一条请求的前后两段：P 实例（`kv_producer`）负责预填充（Prefill），消化提示词并留下历史状态；D 实例（`kv_consumer`）接过这份状态，负责后续逐词解码（Decode）。两边各有独立的调度器与 [KV cache](kv-cache.md)（键值缓存）显存块池，中间多出一次跨实例的状态交接。

先对齐四个基础名词：

- **Prefill 与 Decode**：[Prefill](prefill.md) 并行算完输入提示词并留下历史状态；Decode 每步为最新生成的 token 算一次前向（开启[投机解码](speculative-decoding.md)时同时验证少量草稿）。
- **历史状态**：即 KV cache。标准模型（如 `Qwen3-8B` 全 36 层 GQA，分组查询注意力）只存单一缓存组的逐位置 K、V；含线性注意力（如 KDA［门控线性衰减注意力］/ Mamba［选择性状态空间模型］）的混合模型还额外包含定长递推状态。
- **块与块池**：缓存按固定长度（昇腾默认 `128` token）切成物理块分配，每个实例独立管理自己的块池与本地块号。
- **调度器与实例**：每个独立启动的 vLLM 服务是一套实例，有自己的入口、调度器和块池；P、D 是逻辑职责名，一个实例可跨多机，一台机器也能拆起多个实例。

先从物理集群视角看清两套实例如何靠 **Mooncake RDMA**（远程直接内存访问，经高速无损网络直接读写对端显存）连接器接力——左侧 P 实例集中算力消化长提示词，经跨实例通道把 KV blocks 搬进右侧 D 实例的本地块池抽屉，D 再专注逐词输出（机房级三平面网络隔离与 RoCEv2 无损交换底座见[大规模推理集群基础设施](cluster-infrastructure-and-storage.md)，也可直接切到 [Atlas 800T A2 3D 整机主板拆解视角](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2) 与 [42U 机柜背面 RoCE 光口 3D 视角](#/hardware?vendor=ascend&model=atlas-800t-a2&level=0&rear=1) 对照单机 8 颗 NPU 的 HBM 驻留与跨机互联端口）：

```wiki-diagram
file: pd-plate-mooncake-cutaway
```

物理拆分换来的是时间线上的批处理隔离。在传统混部模式下，新到的长提示词会插入正在逐词生成的批次，拉长在跑请求出下一个词的等待；拆成 P、D 后，D 端时间线上不再出现外来 Prefill 尖刺，代价是每条请求进入 D 前要多付一次跨实例状态传输等待：

```wiki-diagram
file: pd-disaggregation-intuition
```

## 为什么要拆，拆开要付什么？

**拆的动机有两个：① 让 P 与 D 各自挑选最合适的并行组合与实例配比——P 面向算力受限优化首词延迟 **TTFT**（Time To First Token，请求抵达推理引擎至产出首个生成词的时间），D 面向显存带宽受限优化稳态字间延迟 **TPOT**（Time Per Output Token，解码阶段每输出一个词的平均耗时）；② 让 D 端彻底摆脱长提示词混入造成的 **ITL**（Inter-Token Latency，相邻生成词间隔）尖刺。**

拆开要付的四笔硬成本集中在跨实例交接上：

- **多一次点对点显存搬运**：传输窗口内，同一份历史状态同时在 P、D 两侧占显存。
- **双边暂留块（押块）**：P 端源块必须**延迟归还**直至 D 确认收完（或超时）；D 端在数据到位前也须先借好空目的块。
- **更多拓扑与故障边界**：须满足连接器的非对称 **TP**（张量并行）整除与角色约束，传输失败与超时也需专门处理。
- **多一层前端代理**：前端 proxy 先把请求发给 P 取交接参数，再转给 D 建流吐字。

| 方案 | 解决什么矛盾 | Prefill 与 Decode 是否仍在同一步 |
| --- | --- | --- |
| 混部 + [分块预填充](chunked-prefill.md) | 长提示词切块分步混入，限制单步抖动 | 在，单步混入量受 token 预算封顶 |
| 混部 + 多 [DP 执行组](data-parallel.md) | 多组独立调度分摊请求 | 在，各组内部依然混部 |
| **PD 分离（本页）** | P、D 拆进独立实例，各自配卡与并行 | **不在**，D 实例只跑纯 Decode |
| **[EPD 分离](epd-disaggregation.md)** | 进一步把多模态视觉编码器拆为独立 E 池 | 取决于语言侧采用 `E+PD` 还是 `E+P+D` |

## 状态交接怎样一步步完成？

**以昇腾主力连接器 `MooncakeConnectorV1` 为例，一次完整交接由前端代理串联 P、D，按「P 算完并延迟归还源块 → D 分目的块并批量拉取 → 完成通知释放源块」六步闭环**（连接器内部地址簿与钩子详见 [Mooncake 连接器](mooncake-connector.md)）：

```wiki-diagram
file: pd-disaggregation
```

1. **代理发给 P**：代理把请求复制一份发给 P，标记 `do_remote_decode = True`，并把 `max_tokens` 与 `min_tokens` 都设为 `1`（确保 P 算完提示词、采出 1 个占位词后按长度上限结束，同时采样期自动屏蔽 EOS 等所有停止 token，避免抽到结束符导致交接失效）。
2. **P 算完提示词并押块交棒**：P 按长度上限结束时，连接器挑出提示词占用的源块号，连同握手地址与端口打进 `kv_transfer_params` 交还代理，并通知 P 调度器**延迟归还这些源块**。
3. **代理转给 D，D 借块挂起**：D 调度器看到远端已有历史，立刻从本地块池分配目的块，把请求置为 `WAITING_FOR_REMOTE_KVS`（等待远端 KV 状态）挂起、本步排 `0` token；同一 worker 照常计算其他在线请求。
4. **D 主动拉取，不是 P 推送**：D 的后台接收线程拿着 P 的块号与显存地址簿，经传输引擎一次性批量直读各层显存块；P 的发送线程只答复地址元数据并登记收完通知，不主动推数据（主力 `MooncakeConnectorV1` 与 `V2` 默认拉取路径均为 D 读；逐层推送可选 `MooncakeLayerwiseConnector`、`MooncakePushConnector` 或两端都设 `use_layerwise=true` 的 V2）。
5. **D 回报完成，P 释放源块**：无论读成功还是读失败，D 都向 P 发完成通知免得 P 永久押块；P 集齐对端通知后才把源块还回块池。
6. **D 恢复排队，补算末位并解码**：状态到位后请求回到就绪队列，下步排上后算出首 token 并进入纯 Decode 循环。

用一条 `4` token 提示词（$p_0\text{–}p_3$、示意块长 `2`、标准纯注意力模型）核对两边独立的块号映射：

| 逻辑位置 | P 端源块号 | D 端目的块号 | 第 4 步拉取方向 |
| --- | --- | --- | --- |
| $p_0, p_1$ | P 的第 `7` 块 | D 的第 `3` 块 | `P#7 → D#3` |
| $p_2, p_3$ | P 的第 `12` 块 | D 的第 `5` 块 | `P#12 → D#5` |

**块号只在各自块池内有效**（见[块表](block-table.md)）：P 的 `7` 号块与 D 的 `7` 号块毫不相干。下面把上表的 `P#7 → D#3`、`P#12 → D#5` 放进**二维交互机制图**（每块 2 位置、K/V 各 2 通道，按块依次播放以便追踪映射）：先用默认的**纯注意力**模式跟踪两次块搬运，观察 P 源块何时押住、何时在收到 D 的完成通知后才释放，以及 D 收齐历史后为何还要重算末位 $p_3$；再切到顶部的**混合递推状态**分支，对比 P 只交出处理完 $p_2$ 的状态 $S_3$、D 用 $p_3$ 将其推进到 $S_4$（该位置只算一次，无需重算）的差异：

```wiki-scene
inference-mechanism:2
```

## 交接点停在哪个位置？

**交接点由模型保存的状态类型决定：纯注意力模型（如 `Qwen3-8B`）由 P 算满整段提示词，D 退回 `1` 格重算最后一个位置；带定长递推状态的混合模型（如 KDA / Mamba）在提示词长度 $N > 1$ 时由 P 故意少算最后 `1` 个位置，D 直接从那里续算。两种情形均由 D 产出对外首 token。**

```wiki-diagram
file: pd-state-boundary
```

- **纯注意力模型（P 算满，D 退回 `1` 格）**：每层只存各位置的 K、V，任意位置都能独立读写。P 算满 $p_0\text{–}p_3$ 交出 4 格 K/V；D 收到整段命中后，由于采样首词需要末位输出的 `logits`（词表打分向量，KV 里不含它），调度器将已算进度退回 `1` 格，让 D 重算 $p_3$ 并采样（P 端为按长度上限结束而采出的 1 个占位 token 随交接信息带走但无人读取）。
- **含递推状态的混合模型（$N > 1$ 时 P 少算最后 `1` 格）**：线性注意力层保存的是「消化完前文后的定长递推状态」，无法从 $S_4$ 倒退回 $S_3$。连接器检测到递推状态组且提示词超过 `1` token 时，在 P 端截去末位（只算 $p_0\text{–}p_2$ 交出 $S_3$，且抢占重排不重复截断），D 记远端命中为 `3` 个位置，用 $p_3$ 在 $S_3$ 上算出 $S_4$ 并采样首词，没有位置被重复计算。

V2 Pull 还要逐组决定交多少块。普通注意力按提示词长度和该组逻辑块长裁剪，环形缓存保留唯一状态页，Mamba 去掉投机预留的尾块。纯滑窗组只发布覆盖最大保留窗口的尾段，再多留一个边界块，避免窗口起点落在块内时漏读。

## 抢占、失败和超时怎么处理？

先用下面这张总览图把 P / D 非对称配比约束（含 TP、**PP**［流水线并行］、**PCP**［预填充上下文并行］与 D 端大 DP / **EP**［专家并行］）、小规模集群（8 卡 `Qwen3-30B-A3B` 实测）拆池的 EP 缩水代价，以及 Mooncake V1 固定超时与上游 NIXL 动态心跳租约放在同一视角对照，再逐条核对异常分支：

```wiki-diagram
file: pd-disaggregation-fig-asymmetric-and-lease
```

- **D 端抢占不自动重拉旧 P 块**：`MooncakeConnectorV1` 为请求分好目的块后即关闭远端标记，原交接结束后 P 已释放源块。D 端被抢占恢复时，调度器重新查本地与外部缓存，无可用副本则重算；若需在 D 端抢占时转存主机或退回 P 重投，需另配 [RecomputeScheduler](recompute-scheduler.md) 或 [抢占 CPU 卸载](recompute-cpu-offload.md)。
- **传输失败与 V2 分离上报**：V1 读取失败时将无效目的块标坏并照常通知 P 放块，再按上游 `kv_load_failure_policy`（默认 `"fail"` 报错结束，允许时可改 `"recompute"` 在 D 补算未读段）处置。`MooncakeConnectorV2` 将「允许 P 释放源块的完成通知」与「D 端拉取失败 `failed_recving`」彻底分离上报，详见 [Mooncake V2 完成语义](mooncake-connector.md#v2-的接收完成是否代表读成功)。
- **V1 押块超时与 D2RH 解耦**：D 端失联无回音时，P 端源块一直押到 `VLLM_MOONCAKE_ABORT_REQUEST_TIMEOUT`（默认 `480 s`）强制回收，期间不可被 P 端抢占收回。若改用 `MooncakeD2RHConnectorV1`（先拉到 D 主机 DRAM 再搬入 D 显存），首跳结束即可提前释放 P 源块（见 [Mooncake D2RH 两跳](mooncake-connector.md#先落到-d-的主机内存d2rh-改了哪段等待)）。

V2 默认拉取和显式 `MooncakePullConnector` 都经过 `MooncakeSFACompatibleConnector`。稀疏卸载要求保持拉取模式。普通 V2 Pull 用心跳续租源块，双方的 `kv_lease_duration` 要一致，取至少 6 秒的整数。默认初始租约 120 秒，每 20 秒发送心跳，若原租约尚未过期，就把到期时刻延到原截止时间与当前时间加 80 秒中较晚的一个。

## 带图像的请求：再把编码器分出去（EPD）

**EPD（Encoder–Prefill–Decode）分离把多模态视觉编码器（ViT）再拆成独立 E 池，经 `ECConnector`（编码器缓存连接器）把视觉嵌入（EC，Encoder Cache）交给 P 或 PD 实例**（三池架构、`ECMemcacheConnector` 与 `AscendECMooncakeConnector` 详见专页 [EPD 分离](epd-disaggregation.md)）。理解 EPD 与 PD 的衔接须划清四条边界：

- **两种渐进形态**：**`E+PD`** 只拆视觉编码器、语言侧仍混部（不依赖 P→D KV 传输）；**`E+P+D`** 再拆分 P 与 D 两池。
- **E 节点早退 vs 启动权重加载**：MRV2 在仅编码模式下使用 `MMEncoderModelRunner`，完成编码就返回 EC 结果和空的语言输出、不分配大块 LLM KV cache（可将 `--gpu-memory-utilization` 压至 `0.01`）；但启动期是否跳过加载语言主干权重，取决于是否开启只跑编码器模式与模型组件标记。
- **跨机共享 vs 单机 `ECCPUConnector`**：`ECExampleConnector`（共享目录 `safetensors`）仅用于功能验证；单机多进程共享视觉嵌入可使用基于共享 `mmap` 的 `ECCPUConnector`（仅限单主机，不可当跨机服务用）；跨机可选 `ECMemcacheConnector`，或由昇腾将 `ECMooncakeConnector` 映射至 `AscendECMooncakeConnector`，异步读取共享 Store。
- **三类缓存职责不混用**：进程内 `EncoderCacheManager`（含昇腾 `ScoreEncoderCacheManager`，见[多模态编码器缓存](multimodal-encoder-cache.md#encodercachemanager-如何独立于文本-prefix-caching-复用特征)）管单实例留存淘汰，`ECConnector` 管跨实例/主机编码特征搬运，语言层 `KVConnector` 才管各层注意力与递推历史。

## D 还在排队，P 的块能保留多久：NIXL 租约

与 Mooncake V1 靠 `480 s` 固定超时兜底不同，上游 **CUDA**（NVIDIA GPU 计算架构）/ 通用拉取连接器 **`NixlConnector`**（**NIXL**，NVIDIA 推理高速传输库）采用**动态心跳租约（lease）**来化解「超时太长拖死故障回收、超时太短误杀健康排队请求」的两难。默认初始租约 `kv_lease_duration = 30 s`：D 收到远端定位信息进入等待队列即开始追踪续约，约每 $\lfloor 30 \div 6 \rfloor = \mathbf{5\text{ s}}$ 合并发心跳，P 收到后按如下 `max` 规则（续约窗口 $\lfloor 30 \times 2 \div 3 \rfloor = \mathbf{20\text{ s}}$）顺延到期时刻：

```wiki-diagram
file: pd-fig-nixl-lease-and-reroute
```

$$t_{\text{expire}}' = \max(t_{\text{expire}},\; t_{\text{hb}} + 20)$$

| 租约参数与示意事件（默认初始租约 `30 s`） | 算式 | 结果 |
| --- | --- | --- |
| 心跳间隔 / 续约窗口 | $\lfloor 30 \div 6 \rfloor$ / $\lfloor 30 \times 2 \div 3 \rfloor$ | **5 s** / **20 s** |
| 在 $t = 5\text{ s}$ 收到心跳（旧到期 `30 s`） | $\max(30,\; 5 + 20)$ | **仍为 30 s** |
| 在 $t = 15\text{ s}$ 收到心跳（旧到期 `30 s`） | $\max(30,\; 15 + 20)$ | **延至 35 s** |

D 接收完毕后停止心跳，P 收齐完成通知后释放源块。若 D 失联，P 等租约到期回收。工作进程用 `scheduler_clock` 折算剩余生存时间，避免直接比较两个进程的计时读数。

### 到期拒读（Declined Read）与重启代次诊断

在 v0.34.0 中，P 跨轮读回旧 D 的块之前，先把旧 D 导出的截止时间换算到本地时钟。如果剩余时间不超过 5 秒，就拒绝读取，避免命中已被复用的地址。

还有一种失效和排队时间无关。远端重新注册显存后，随请求传来的登记代次可能变大。工作进程用 `_remote_registration_generations` 比较新旧代次，清理旧连接并在后台重新握手。排查时要把重新握手和租约过期分开看。

### 交接定位信息以后，D 还需要原来的输入吗？

**需要。远端地址和块号只告诉 D 去哪读历史状态，不会替 D 重建输入 token。** 普通拉取路径下，D 按自己收到的提示词长度算命中数，整段命中后留出最后一个位置用 D 自己的输入 token 重算并采样。因此路由代理必须把完整原输入传给 D，绝不能改成占位文本。

在多轮对话中，开启 `bidirectional_kv_xfer = true` 后，NIXL 还支持**双向复用**：首轮结束时旧 D 暂留本轮块（`decoder_kv_blocks_ttl = 480 s` 固定 TTL，**不走 P 的心跳续约**），代理按 `conversation_id` 暂存旧 D 定位（默认 `450 s`，取出即删）；下一轮到达时 P 先从旧 D 读回历史（剩余未缓存复用长度 `< kv_recompute_threshold = 64` 个 token、即 `1..63` token 时直接重算），再算新增输入并交棒新 D。路由层须自行确保下轮前缀与旧 D 一致（例如客户端删掉 `<think>` 推理块会破坏前缀对齐）。上述 NIXL 双向设备复用属于上游 CUDA 路径机制，不直接替代昇腾 Mooncake 协议。

## 真机实测：Ascend 910B3 上短输入 PD 首词放大与 Eager 组合劣化

在单机八卡 `Ascend 910B3`（`releases/v0.34.0`、`CANN 9.3.0`、`mooncake-transfer-engine-npu 0.3.14.post1`，详见[昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）上，我们对 48 层稀疏 MoE `Qwen3-30B-A3B` 锁死全部控制变量（`u=0.85`、`max_model_len=16384`、`--no-enable-prefix-caching`、`--unique-prefix` 均值 `~414` 输入 / `128` 输出 token），跑通五臂单变量受控实验，并与同机八卡 `DP2+TP4+EP8` 混部基线对照：

```wiki-diagram
file: pd-fig-910b3-short-prompt-and-eager-trap
```

| 实验臂（`Ascend 910B3` `v0.34.0`，`Qwen3-30B-A3B`） | 卡数与图模式 | 连接器与代理方向 | `c=1` TTFT / TPOT（`ms`） | `c=16` TTFT / TPOT（`ms`） | `c=16` 总吞吐（`tok/s`） | KV 跨池传输实测（`0` 回退告警） |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **Arm A**：四卡混部 Graph | `4` 卡 `FULL_DECODE_ONLY` | 单实例混部 | `358.62` / `36.13` | `880.07` / `37.23` | **`359.82`** | 无跨池传输 |
| **Arm B**：四卡混部 Eager | `4` 卡 `--enforce-eager` | 单实例混部 | `328.98` / **`295.48`** | `1,266.55` / `317.07` | **`48.59`** | 纯 Eager 使吞吐暴跌 **`-86.5%`** |
| **Arm C**：`4P4D` Graph V1 | `8` 卡 `FULL_DECODE_ONLY` | `MooncakeConnectorV1`（P-first） | `431.27` / **`35.96`** | `1,166.54` / **`36.77`** | **`330.34`** | `100` 条逐 rank 记录中位数 **`11.44 ms`** |
| **Arm D**：`4P4D` Eager V1 | `8` 卡 `--enforce-eager` | `MooncakeConnectorV1`（P-first） | **`756.85`** / **`313.51`** | `3,216.81` / **`446.52`** | `33.68` | `100` 条逐 rank 记录中位数 `11.49 ms` |
| **Arm E**：`4P4D` Layerwise | `8` 卡 `FULL_DECODE_ONLY` | `MooncakeLayerwiseConnector`（D-first） | `500.00` / `36.83` | `1,550.50` / **`34.59`** | **`306.24`** | `2,496` 条逐层任务中位数 **`0.412 ms`** |
| **参考**：八卡 `DP2` 混部（`u=0.88`） | `8` 卡 `FULL_DECODE_ONLY` | `DP2+TP4+EP8`（开前缀缓存，`408` tok） | `540.28` / `41.70` | `569.42` / `39.79` | `358.08`（**`c=32`：`528.81`**） | 整机混部产能参考（非同参数对照） |

这组五臂受控实验闭环了早期多参数混杂问题，给出三条工程判据：

1. **同拓扑关闭图模式造成 `89.8%` 吞吐损失（`9.81×` 倍差）**：仅在四卡混部内关掉静态图（Arm A → Arm B），`c=1` `TPOT` 就从 `36.13 ms` 暴涨至 `295.48 ms`（`8.18×`），`c=16` 吞吐从 `359.82` 跌至 `48.59 tok/s`（`-86.5%`）；一旦在 `4P4D` 双端开启 `FULL_DECODE_ONLY`（Arm D → Arm C），`4P4D` 吞吐立刻从 `33.68` 跃升 **`9.81×`** 至 **`330.34 tok/s`**，D 端 `TPOT`（`36.77 ms`）与四卡混部 Graph（`37.23 ms`）持平（劣化特征与 48 层 MoE 在禁睿频 ARM 核上逐算子派发一致）。
2. **ADXL 整批拉取 vs 逐层推送均达毫秒/亚毫秒级，且历史端点回退告警全清零**：在 `CANN 9.3.0` + `mooncake 0.3.14.post1` 下，三组 `4P4D` 的 `dest_buffer_fallback_warnings` 均为 **`0`**；`MooncakeConnectorV1` 的 `100` 条逐 rank ADXL 拉取记录（`25` 请求含预热 × `TP4`）中位数为 **`11.44 ms`**，而 `MooncakeLayerwiseConnector`（D-first）`2,496` 条逐层异步推送任务中位数仅 **`0.412 ms`**，把 `c=16` `TPOT` 压到五臂最低的 **`34.59 ms`**。
3. **短提示词均匀负载下的 4P 池低占空比线索**：在 `~414` 词短输入配 `128` 词输出下，3 次并发档间 `/metrics` 离散采样中有 `2` 次观测到 4P 池 `Running: 0`（Eager 态 12 次均为 `0`），提示短提示词下 P 池算力占空比偏低（另作整机参考，同机八卡 `DP2+TP4+EP8` 混部在 `u=0.88`、开前缀缓存、`c=32` 下达 `528.81 tok/s`）。拆池正向吞吐收益须建立在长上下文重 Prefill 或非对称 P:D 配比（如 `2P6D`）之上。

> **双机 16 卡异构混合模型专项对照**：双机 Atlas 800 A2 上的 `GLM-5.3-Flash` 五组混合状态交接、旧版 V1 full 组压缩比偏差（`2,000` token `4 → 1` 块），以及两台 A2 硬拆 1P1D 导致 EP16 退回 EP8、KV 块腰斩至 `1,577` 块并失去 MC2 快路径的全套推导，已独立归档至 [GLM-5.3-Flash 分册五：双机硬拆 1P1D 与 Mooncake 五组状态交接明细](glm-5-3-flash-pd-and-offload.md#双机硬拆-1p1d-与-mooncake-五组状态交接账)。想把 PD 交接放回端到端服务链路，可继续阅读 [DeepSeek 生产案例](deepseek-serving-case.md)。

## 怎么开：昇腾 P/D 启动配方与代理联调

在单机多卡或跨机部署 `MooncakeConnectorV1` 时，分别以 `kv_producer`（P）和 `kv_consumer`（D）启动两套独立实例，再用前端代理串联请求（以下为 `Ascend 910B3` 同机 `2P+2D` 示例，避开 `kv_port` 端口冲突并预留录图显存余量）：

```bash
# 1. 启动 P 实例（卡 0,1，端口 8100，kv_port 30000；P 仅跑 max_tokens=1 预填充，用 --enforce-eager 省去无命中的 Decode 录图）
ASCEND_RT_VISIBLE_DEVICES=0,1 vllm serve Qwen/Qwen3-8B \
    --port 8100 \
    --tensor-parallel-size 2 \
    --gpu-memory-utilization 0.85 \
    --enforce-eager \
    --kv-transfer-config '{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_producer","kv_port":30000,"kv_connector_extra_config":{"prefill":{"dp_size":1,"tp_size":2},"decode":{"dp_size":1,"tp_size":2}}}'

# 2. 启动 D 实例（卡 2,3，端口 8200，kv_port 30100；D 必须保留 FULL_DECODE_ONLY 静态图避免持续解码步劣化）
ASCEND_RT_VISIBLE_DEVICES=2,3 vllm serve Qwen/Qwen3-8B \
    --port 8200 \
    --tensor-parallel-size 2 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
    --kv-transfer-config '{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_consumer","kv_port":30100,"kv_connector_extra_config":{"prefill":{"dp_size":1,"tp_size":2},"decode":{"dp_size":1,"tp_size":2}}}'

# 3. 启动前端负载均衡代理（对外暴露 8000 端口）
python3 examples/disaggregated_prefill_v1/load_balance_proxy_server_example.py \
    --host 0.0.0.0 --port 8000 \
    --prefiller-hosts 127.0.0.1 --prefiller-ports 8100 \
    --decoder-hosts 127.0.0.1 --decoder-ports 8200
```

- **为什么这样配**：同机 8 卡下 `kv_port` 设在 `>= 28000` 并错开 P/D 端口，避开传输层 `[20000, 28000)` 随机端口段；P/D 双端采用**非对称图策略**——P 端只跑 `max_tokens=1` 预填充、几乎不命中整齐 Decode 图，配 `--enforce-eager` 可省去约 `40 s` 录图耗时与 `~3 GiB` 图显存；**D 端必须保留 `--gpu-memory-utilization 0.85` 与 `FULL_DECODE_ONLY` 静态图**（切勿像前文负向实测那样在 D 端加 `--enforce-eager` 导致持续解码步大幅劣化）；若 GQA 模型同时启用 C8（`int8`）KV 缓存量化，须将 `kv_connector` 切换为 `MooncakeLayerwiseConnector`。

## 拓扑配比、连接器角色与端口边界核对

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **非 MLA 非对称 TP 与 D 端 `PP`/`PCP` 约束** | 须满足 `prefill_tp_size % decode_tp_size == 0`、D 端 `pp_size == 1` 且 D 端 `prefill_context_parallel_size == 1` | 910B3 实测 `2 % 4 != 0` 抛配置校验报错；D 端 `PP > 1` 触发断言失败，`PCP > 1` 抛 `ValueError`（PCP 仅允许开在 P 端） |
| **GQA + C8（`int8`）KV 量化与 `MooncakeConnector` 冲突** | GQA 模型开启 C8 量化且使用 `MooncakeConnector`（V1/V2/Pull）时，P 端保留 `bf16` 而 D 端分配 `int8` | 启动期 `_check_mooncake_c8_kv_cache_quant` 抛 `ValueError` 拦截字节错解；须关闭 C8 或改用传前量化的 `MooncakeLayerwiseConnector` |
| **`recompute_scheduler_enable` 角色误配** | 仅允许在 PD 分离的 D 节点（`kv_consumer`）启用 | 误配到 P 节点（`kv_producer`）会告警并静默覆写回 `False`；在 PD 混部或其他角色开启则直接抛 `ValueError` |
| **`kv_both` 误配给 Mooncake V1 / V2** | V1 平台校验拒绝双角色，含 `MultiConnector` 子项；V2 在调度与 worker 均强制单一角色 | V2 实机复现 `ValueError: Mooncake worker requires exactly one KV transfer role, got 'kv_both'`；P/D 必须分设 `kv_producer`/`kv_consumer` |
| **握手端口与随机端口段碰撞** | 昇腾传输在 `[20000, 20000 + 每机卡数 × 1000)` 随机占端口，同机双实例 `kv_port` 须错开 | 8 卡机 `kv_port` 建议 `>= 28000`，避免 ZMQ（轻量消息队列）`ZMQError: Address already in use` |
| **短输入小集群硬拆 + 关图模式** | 均匀短提示词下 4P 池采样 `2/3` 空闲；若误加 `--enforce-eager`，48 层 MoE 主机派发开销会主导全局 | 910B3 五臂实测 `4P4D` Graph `330.34` vs Eager `33.68 tok/s`（差 `9.81×`），且短输入下低于 8 卡混部 `528.81 tok/s`；双端必开 ACLGraph，短输入优先混部或缩减 P:D 配比 |
| **D 端抢占与 P 端押块超时** | V1 抢占不自动重拉旧 P 块；D 失联时 P 源块押至 `VLLM_MOONCAKE_ABORT_REQUEST_TIMEOUT`（默认 `480 s`）且不可被 P 抢占 | 长解码高并发需配 [RecomputeScheduler](recompute-scheduler.md) 或评估 D2RH 或 V2 心跳租约 |
| **NIXL 跨轮复用与 Mooncake 混用** | NIXL 动态租约（`30s/5s/20s`）与双向设备复用为上游 CUDA 路径，且路由层须保证下轮前缀一致 | 勿将 NIXL 参数或 480 s D 留块 TTL 直接套用到昇腾 Mooncake V1 |

上线 P/D 分离前，可用 [推理工作台](#/tools?stage=deploy&topology=pd) 试算 Prefill 与 Decode 两端池配比、TP/DP/EP 并行切分与显存预算，并核对启动命令中的角色与 C8 约束；若运行期遭遇传输链路报错或超时，继续对照 [推理排障总纲](inference-troubleshooting.md) 排查。

## 对照源码

### 租约检查在 main 的变化

上游 `main` 也导出 P 的初始截止时刻。已取得截止时间和时钟偏移且确有远端块要读时，工作端在发起前与完成后都检查下式。安全余量的上限见[C20]，导出与检查位置见本节版本表。

$t_{\text{now}} + \min\!\left(5\text{ s},\; \frac{T_{\text{lease}}}{6}\right) \ge \max\!\left(t_{\text{exported}} - \Delta_{\text{clock}},\; t_{\text{renewed}}\right)$

左侧是当前时间加安全余量，右侧取校时后的导出截止与心跳续约截止中较晚的一项。满足不等式时拒读或丢弃结果，记录 `vllm:nixl_num_declined_expired_reads`，再按加载失败策略处理。

### 源码位置

- **官方设计与 910B3 真机实测快照**：PD 分离动机、拉取/逐层推送架构见设计文档[S1]；`Ascend 910B3`（`releases/v0.34.0`、`CANN 9.3.0`）五臂受控 `4P4D` 压测明细（Graph V1 `330.34` / ADXL `11.44 ms` vs Layerwise `306.24` / `0.412 ms/层` vs Eager `33.68 tok/s`）及实机配置校验报错标本 `err1`（`2 % 4 != 0`）与 `err2`（`V2 + kv_both`）见实测快照[M15][M16]。
- **昇腾交接**。注册、V1 超时与读取见[C2][C3][C4]，截断、延迟释放和 D 端 PP 限制见[C5]。V2 角色、传输回报、分组裁剪和心跳租约见[C6][C7]。TP、角色、PCP 与量化校验见[C8][C9]。代理发起和转交见[C10]，V1 超时配置见[S19]。MRV2 的 E 端分流与编码返回见版本表和 [EPD 分离](epd-disaggregation.md#对照源码)。
- **上游调度与 NIXL**。请求挂起见[C11]。租约、跨轮保留、重算阈值、代次与读前检查见[C12][C13][C14]，心跳续约见[C17]。代理查路记录的时限见[C18]。
- **推导与待核边界**：`P#7→D#3`、`P#12→D#5` 块号示例、二维交互机制图与 NIXL `5s / 15s` 续约节点为教学设定与公式推导[A][D]；长上下文（如 `8K–32K` 提示词）及非对称 `2P6D` 配比下的整机吞吐反超拐点待后续扩展实测[I]。
