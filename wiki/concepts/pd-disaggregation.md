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
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/disaggregated_prefill.md#L1-L105'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/__init__.py#L21-L135'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L175-L245'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L789-L1060'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L1875-L2250'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/base_scheduler.py#L40-L85'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/base_worker.py#L110-L122'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/pull_scheduler.py#L730-L750'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L879-L1045'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1115-L1142'
  - 'vllm-ascend@c09d3e20:examples/disaggregated_prefill_v1/load_balance_proxy_server_example.py#L815-L840'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1195-L1230'
  - 'vllm@ced6857a:vllm/distributed/kv_transfer/kv_connector/v1/nixl/base_scheduler.py#L470-L506'
  - 'vllm@ced6857a:vllm/distributed/kv_transfer/kv_connector/v1/nixl/pull_scheduler.py#L250-L294'
  - 'vllm@ced6857a:vllm/distributed/kv_transfer/kv_connector/v1/nixl/pull_worker.py#L30-L165'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1079-L1390'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1788-L2130'
  - 'vllm@65ada0c4:vllm/distributed/kv_transfer/kv_connector/v1/nixl/pull_scheduler.py#L256-L298'
  - 'vllm@65ada0c4:vllm/distributed/kv_transfer/kv_connector/v1/nixl/pull_worker.py#L128-L208'
  - 'vllm@65ada0c4:vllm/distributed/kv_transfer/kv_connector/v1/nixl/base_worker.py#L789-L791'
verified:
  - releases/v0.30.0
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
updated: '2026-12-06'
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
4. **D 主动拉取，不是 P 推送**：D 的后台接收线程拿着 P 的块号与显存地址簿，经传输引擎一次性批量直读各层显存块；P 的发送线程只答复地址元数据并登记收完通知，不主动推数据（主力 `MooncakeConnectorV1` 与 `V2` 默认拉取路径均为 D 读；仅切换为 `MooncakeLayerwiseConnector` 或 `v0.34.0+` 的 `MooncakePushConnector` 时才是 P 主动推送）。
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

## 抢占、失败和超时怎么处理？

先用下面这张总览图把 P / D 非对称配比约束（含 TP、**PP**［流水线并行］、**PCP**［预填充上下文并行］与 D 端大 DP / **EP**［专家并行］）、小规模集群（8 卡 `Qwen3-30B-A3B` 实测）拆池的 EP 缩水代价，以及 Mooncake V1 固定超时与上游 NIXL 动态心跳租约放在同一视角对照，再逐条核对异常分支：

```wiki-diagram
file: pd-disaggregation-fig-asymmetric-and-lease
```

- **D 端抢占不自动重拉旧 P 块**：`MooncakeConnectorV1` 为请求分好目的块后即关闭远端标记，原交接结束后 P 已释放源块。D 端被抢占恢复时，调度器重新查本地与外部缓存，无可用副本则重算；若需在 D 端抢占时转存主机或退回 P 重投，需另配 [RecomputeScheduler](recompute-scheduler.md) 或 [抢占 CPU 卸载](recompute-cpu-offload.md)。
- **传输失败与 V2 分离上报**：V1 读取失败时将无效目的块标坏并照常通知 P 放块，再按上游 `kv_load_failure_policy`（默认 `"fail"` 报错结束，允许时可改 `"recompute"` 在 D 补算未读段）处置。`v0.30.0` 的 `MooncakeConnectorV2` 已将「允许 P 释放源块的完成通知」与「D 端拉取失败 `failed_recving`」彻底分离上报，详见 [Mooncake V2 完成语义](mooncake-connector.md#v2-的接收完成是否代表读成功)。
- **P 端押块超时与 D2RH 解耦**：D 端失联无回音时，P 端源块一直押到 `VLLM_MOONCAKE_ABORT_REQUEST_TIMEOUT`（默认 `480 s`）强制回收，期间不可被 P 端抢占收回。若改用 `MooncakeD2RHConnectorV1`（先拉到 D 主机 DRAM 再搬入 D 显存），首跳结束即可提前释放 P 源块（见 [Mooncake D2RH 两跳](mooncake-connector.md#先落到-d-的主机内存d2rh-改了哪段等待)）。

## 带图像的请求：再把编码器分出去（EPD）

**EPD（Encoder–Prefill–Decode）分离把多模态视觉编码器（ViT）再拆成独立 E 池，经 `ECConnector`（编码器缓存连接器）把视觉嵌入（EC，Encoder Cache）交给 P 或 PD 实例**（三池架构、`ECMemcacheConnector` 与 `AscendECMooncakeConnector` 详见专页 [EPD 分离](epd-disaggregation.md)）。理解 EPD 与 PD 的衔接须划清四条边界：

- **两种渐进形态**：**`E+PD`** 只拆视觉编码器、语言侧仍混部（不依赖 P→D KV 传输）；**`E+P+D`** 再拆分 P 与 D 两池。
- **E 节点早退 vs 启动权重加载**：E 节点（`ec_producer`）执行完多模态编码即返回空输出、不分配大块 LLM KV cache（可将 `--gpu-memory-utilization` 压至 `0.01`）；但启动期是否跳过加载语言主干权重，取决于是否开启只跑编码器模式与模型组件标记。
- **跨机共享 vs 单机 `ECCPUConnector`**：`ECExampleConnector`（共享目录 `safetensors`）仅用于功能验证；单机多进程共享视觉嵌入可使用基于共享 `mmap` 的 `ECCPUConnector`（仅限单主机，不可当跨机服务用）；跨机生产复用走 `ECMemcacheConnector` 或 `AscendECMooncakeConnector`。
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

心跳由 D 侧持续发往 P 侧；一旦 D 接收完毕，D 侧停止发送心跳并向 P 汇报读完，P 收到全部消费者读完通知后立即释放源块；D 失联断心跳则由执行循环在短租约到期后回收。跨进程时钟差异在 `v0.30.0` 配套上游中通过 `scheduler_clock` 折算剩余 TTL（生存时间），并在 P 跨轮读回旧 D 前预留 `5.0 s` 安全余量。

### 到期拒读（Declined Read）与重启代次诊断

当 D 端排队过久或心跳延迟时，`v0.30.0`～`v0.34.0` 在多轮反向读回旧 D 时使用固定 `5.0 s` 安全余量；在 `main` 上游（`vllm@65ada0c4`）中，Worker 在真正发起远端读取前进一步按动态安全余量 $\min(5\text{ s},\; T_{\text{lease}} / 6)$ 核对租约是否即将失效：

$$t_{\text{now}} + \min\!\left(5\text{ s},\; \frac{T_{\text{lease}}}{6}\right) \ge \max\!\left(t_{\text{exported}} - \Delta_{\text{clock}},\; t_{\text{renewed}}\right)$$

其中 $t_{\text{now}}$ 为 D 端当前时刻，$t_{\text{exported}}$ 为 P 端导出定位时写明的**初始到期截止时刻**，$\Delta_{\text{clock}}$ 为调度器与 Worker 之间的时钟偏移折算量，$t_{\text{renewed}}$ 为最近一次心跳续约后的**最新到期截止时刻**。只要满足上式，D 端会**主动拒绝发起远端读取（declined expired read）**，而不是冒险去读一块可能已被 P 回收复写的显存块；且即使读请求已发出、但完成落盘时刻发现远端租约可能已过安全窗，同样会判定本次读回作废——两种情形都会累加监控计数 `vllm:nixl_num_declined_expired_reads` 并把该请求交由 `kv_load_failure_policy`（`"fail"` 或 `"recompute"`）处置。从 `v0.34.0` 与 `main` 起，NIXL 进一步追踪对端显存登记代次 `_remote_registration_generations`：一旦检测到同地址 P 节点经历原地重启或休眠唤醒导致代次变化，旧句柄立即作废并触发安全清理与重握手，排障时优先对照 `nixl_num_declined_expired_reads` 与代次重连日志即可一秒区分“排队超租约”与“对端换代失配”。

### 交接定位信息以后，D 还需要原来的输入吗？

**需要。远端地址和块号只告诉 D 去哪读历史状态，不会替 D 重建输入 token。** 普通拉取路径下，D 按自己收到的提示词长度算命中数，整段命中后留出最后一个位置用 D 自己的输入 token 重算并采样。因此路由代理必须把完整原输入传给 D，绝不能改成占位文本。

在多轮对话中，开启 `bidirectional_kv_xfer = true` 后，NIXL 还支持**双向复用**：首轮结束时旧 D 暂留本轮块（`decoder_kv_blocks_ttl = 480 s` 固定 TTL，**不走 P 的心跳续约**），代理按 `conversation_id` 暂存旧 D 定位（默认 `450 s`，取出即删）；下一轮到达时 P 先从旧 D 读回历史（剩余未缓存复用长度 `< kv_recompute_threshold = 64` 个 token、即 `1..63` token 时直接重算），再算新增输入并交棒新 D。路由层须自行确保下轮前缀与旧 D 一致（例如客户端删掉 `<think>` 推理块会破坏前缀对齐）。上述 NIXL 双向设备复用属于上游 CUDA 路径机制，不直接替代昇腾 Mooncake 协议。

## 真机实测：Ascend 910B3 上短输入 PD 首词放大与 Eager 组合劣化

在单机八卡 `Ascend 910B3`（`CANN 9.1.0`、`vllm-ascend 0.30.0`、`MooncakeConnectorV1` + **ADXL**［Ascend Direct Transfer Library 的 `AscendDirectTransport` 直连传输后端］）上，先以 `Qwen3-0.6B` `1P1D` 跑通闭环，再用统一压测脚本（均匀 `262`-token 输入 / `128`-token 输出）实测了稠密 `Qwen3-8B`（`2P+2D`）与稀疏 MoE `Qwen3-30B-A3B`（`4P+4D`），并与同机混部基线对照（完整日志与口径见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)）：

```wiki-diagram
file: pd-fig-910b3-short-prompt-and-eager-trap
```

| 配置（`Ascend 910B3`，均匀 `262`-tok 输入 / `128`-tok 输出） | `c=1` TTFT / TPOT（`ms`） | `c=16` TTFT / TPOT（`ms`） | `c=16` 总吞吐（`tok/s`） | 关键对照变化 |
| --- | ---: | ---: | ---: | --- |
| `Qwen3-8B` · `TP=2` 混部 Graph（`u=0.85`） | `125.84` / `87.12` | `467.10` / `89.94` | `171.13` | 混部基线（4 卡 `TP=4` 为 `167.30 tok/s`） |
| `Qwen3-8B` · `2P+2D`（双端 `--enforce-eager`） | **`763.42`** / **`150.59`** | `2,343.86` / `160.15` | `88.53` | `c=1` 较 `TP=2` TTFT **`6.07×`**、TPOT **`1.729×`**；吞吐较 4 卡 `TP=4` 降 `47.08%`（较 `TP=2` 降 `48.27%`） |
| `Qwen3-30B-A3B` · `TP=4+EP=4` 混部 Graph（`u=0.88`） | `331.10` / `77.90` | `591.19` / `84.40` | `179.70` | 四卡基线（8 卡 `DP2+TP4+EP8` 为 `149.45 tok/s`） |
| `Qwen3-30B-A3B` · `4P+4D`（双端 `--enforce-eager`） | **`728.07`** / **`307.83`** | `3,064.87` / `325.09` | `45.59` | `c=1` 较 `TP4+EP4` TTFT **`2.20×`**、TPOT **`3.952×`**；吞吐较 8 卡 `EP8` 降 `69.50%` |

这组真机对照给出三条工程判据：

1. **短输入无长短混部尖刺时，P 池空转与两跳开销反成瓶颈**：运行期采样中 P 池全部处于 `Running: 0`（8B `8/8`、30B `7/7`），半数 NPU 无法分担漫长解码；`30B c=1` 最慢 rank 传输仅 `16.64 ms`（`8B` 为 `216` 段 / `27 MiB/rank`、`207.49 / 346.74 ms`），却伴随两跳代理与大量 `Dest buffer device_id >= endpoint count ... falling back` 回退日志（8B `4,991` 行、30B `19,941` 行），令 TTFT 净增 `+396.97 ms`。
2. **持续 127 步劣化落在 D 端无图执行链**：`30B c=1` 后 127 步累计多出 **`29.20 s`**（单次 KV 移交无法解释持续 127 步），48 层 MoE 每层细粒度算子链失去 `ACLGraph`（昇腾静态计算图回放）后在 `2.4 GHz` ARM Host 暴露更多发射与同步开销。
3. **诚实归因边界（非单变量 A/B）**：`2P2D` / `4P4D` 同时改变了拆池拓扑、`--enforce-eager`、关闭前缀缓存与 `max_model_len=16,384`（30B `u: 0.88→0.85`），纯 PD 与纯 Eager 各自占比仍待补齐同拓扑单变量实验拆分。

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

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **非 MLA 非对称 TP 与 D 端 `PP`/`PCP` 约束** | 须满足 `prefill_tp_size % decode_tp_size == 0`、D 端 `pp_size == 1` 且 D 端 `prefill_context_parallel_size == 1` | 910B3 实测 `2 % 4 != 0` 抛配置校验报错；D 端 `PP > 1` 触发断言失败，`PCP > 1` 抛 `ValueError`（PCP 仅允许开在 P 端） |
| **GQA + C8（`int8`）KV 量化与 `MooncakeConnector` 冲突** | GQA 模型开启 C8 量化且使用 `MooncakeConnector`（V1/V2/Pull）时，P 端保留 `bf16` 而 D 端分配 `int8` | 启动期 `_check_mooncake_c8_kv_cache_quant` 抛 `ValueError` 拦截字节错解；须关闭 C8 或改用传前量化的 `MooncakeLayerwiseConnector` |
| **`recompute_scheduler_enable` 角色误配** | 仅允许在 PD 分离的 D 节点（`kv_consumer`）启用 | 误配到 P 节点（`kv_producer`）会告警并静默覆写回 `False`；在 PD 混部或其他角色开启则直接抛 `ValueError` |
| **`kv_both` 误配给 Mooncake V1 / V2** | V1 按字符串分流，启动不报错但请求永久挂死；V2 在调度与 worker 均强制单一角色 | V2 实机复现 `ValueError: Mooncake worker requires exactly one KV transfer role, got 'kv_both'`；P/D 必须分设 `kv_producer`/`kv_consumer` |
| **握手端口与随机端口段碰撞** | 昇腾传输在 `[20000, 20000 + 每机卡数 × 1000)` 随机占端口，同机双实例 `kv_port` 须错开 | 8 卡机 `kv_port` 建议 `>= 28000`，避免 ZMQ（轻量消息队列）`ZMQError: Address already in use` |
| **短输入小集群硬拆 + 关图模式** | 无长短混合尖刺且叠加 `--enforce-eager`、关前缀缓存时，半数 NPU 锁定 P 池空转 | 910B3 实测吞吐较同卡数混部基线降 `47.1%–69.5%`、48 层 MoE TPOT 达 `3.952×`；小集群短输入优先混部 + Graph |
| **D 端抢占与 P 端押块超时** | V1 抢占不自动重拉旧 P 块；D 失联时 P 源块押至 `VLLM_MOONCAKE_ABORT_REQUEST_TIMEOUT`（默认 `480 s`）且不可被 P 抢占 | 长解码高并发需配 [RecomputeScheduler](recompute-scheduler.md) 或评估 D2RH / `v0.34.0+` V2 心跳租约 |
| **NIXL 跨轮复用与 Mooncake 混用** | NIXL 动态租约（`30s/5s/20s`）与双向设备复用为上游 CUDA 路径，且路由层须保证下轮前缀一致 | 勿将 NIXL 参数或 480 s D 留块 TTL 直接套用到昇腾 Mooncake V1 |

上线 P/D 分离前，可用 [推理工作台](#/tools?stage=deploy&topology=pd) 试算 Prefill 与 Decode 两端池配比、TP/DP/EP 并行切分与显存预算，并核对启动命令中的角色与 C8 约束；若运行期遭遇传输链路报错或超时，继续对照 [推理排障总纲](inference-troubleshooting.md) 排查。

## 对照源码

### 源码位置

本页正文以 `v0.30.0`（`vllm-ascend@c09d3e20` + `vllm@ced6857a`）为默认主基线，`v0.30.0 / v0.32.0rc / v0.34.0 / main` 四版本演进差异见上方版本切片：

- **官方设计与 910B3 真机实测快照**：PD 分离动机、拉取/逐层推送架构见设计文档[S1]；`Ascend 910B3`（`v0.30.0`）8B `2P2D` / 30B `4P4D` 压测明细及实机报错标本 `err1`（`2 % 4 != 0`）与 `err2`（`V2 + kv_both`）见实测快照[M16][M17]。
- **昇腾 Mooncake V1 / V2 交接、拓扑与角色校验（`vllm-ascend@c09d3e20`）**：连接器注册见 `kv_transfer/__init__.py`[C2]；V1 超时追踪、批量读取、混合截断、延迟释块、`kv_consumer` 的 `PCP == 1` 与 `decode pp == 1` 校验见 `mooncake_connector.py`[C3][C4][C5]；V2 单角色守卫与 `failed_recving` 上报见 `mooncake/{base_scheduler,base_worker,pull_scheduler}.py`[C6][C7][C8]；非 MLA TP 整除与 GQA+C8 `MooncakeConnector` 拦截见 `ascend_config.py`[C9]；`recompute_scheduler_enable` 在 `kv_producer` 静默重置与非 `kv_consumer` 报 `ValueError` 见 `platform.py`[C10]；前端 P→D 代理串联见 `load_balance_proxy_server_example.py`[C11]。
- **上游调度挂起与 NIXL 动态租约（`vllm@ced6857a` / `main@65ada0c4`）**：`WAITING_FOR_REMOTE_KVS` 挂起见 `scheduler.py`[C12]；NIXL 心跳间隔、`scheduler_clock` 校时、`remote_blocks_expiry_time` 与 `5.0 s` 读回安全余量见 `nixl/{base_scheduler,pull_scheduler,pull_worker}.py`[C13][C14][C15]；`main` 分支的安全余量定义、读前/读后双重过期拒读 `vllm:nixl_num_declined_expired_reads` 与 `_remote_registration_generations` 代次校验见 `pull_scheduler.py`、`pull_worker.py` 与 `base_worker.py`[C18][C19][C20]。
- **推导与待核边界**：`P#7→D#3`、`P#12→D#5` 块号示例、二维交互机制图与 NIXL `5s / 15s` 续约节点为教学设定与公式推导[A][D]。待核：同拓扑同缓存条件下的「混部 Eager」与「PD Graph」单变量对照格尚待补测，以精确拆分 `4P4D + Eager` 中纯 PD 与纯 Eager 各自占比[I]。
