---
id: cluster-serving
title: 昇腾多实例集群部署与路由：DP 外部拉起、前缀感知分发与优雅摘流
type: concept
origin: direct
legacyAnchors:
  常见误解: 多实例路由探针与摘流核对清单
  生产边界与防坑速查表: 多实例路由探针与摘流核对清单
summary: >-
  用白话讲清昇腾多实例推理集群为什么不能按无状态微服务直接上 Kubernetes：对比外部 DP 协同与独立多实例代理的故障边界，拆解前缀感知路由、/load 负载探测与 ZMQ KV 事件如何保住缓存命中率，并对齐冷启动录图探针窗口与 --shutdown-timeout 优雅摘流时序。
aliases:
  - 集群部署
  - 多实例路由
  - DP 外部拉起
  - 外部负载均衡
  - 前缀感知路由
  - KVEventsConfig
  - 优雅摘流
  - graceful drain
  - shutdown-timeout
  - startupProbe
  - readinessProbe
  - livenessProbe
  - enable_server_load_tracking
  - dynamic_bucket_load_balancer
chapters:
  - '08'
order: 25
sources:
  - 'vllm-ascend@4fdaeb39:examples/external_online_dp/README.md#L1-L87'
  - 'vllm-ascend@4fdaeb39:examples/external_online_dp/launch_online_dp.py#L1-L98'
  - 'vllm-ascend@4fdaeb39:examples/external_online_dp/run_dp_template.sh#L5-L38'
  - 'vllm-ascend@4fdaeb39:examples/dynamic_bucket_load_balancer/README.md#L1-L45'
  - 'vllm@62d4bc3c:vllm/entrypoints/cli/serve.py#L69-L243'
  - 'vllm@62d4bc3c:vllm/entrypoints/launchers/dp_supervisor.py#L219-L327'
  - 'vllm@62d4bc3c:vllm/entrypoints/launchers/api_server/entry.py#L165-L202'
  - 'vllm@62d4bc3c:vllm/entrypoints/launchers/launcher.py#L251-L339'
  - 'vllm@62d4bc3c:vllm/config/vllm.py#L483-L488'
  - 'vllm@62d4bc3c:vllm/entrypoints/serve/instrumentator/health.py#L22-L33'
  - 'vllm@62d4bc3c:vllm/entrypoints/serve/instrumentator/basic.py#L30-L51'
  - 'vllm@62d4bc3c:vllm/entrypoints/common/cli_args.py#L155-L165'
  - 'vllm@62d4bc3c:vllm/entrypoints/rl/online/api_router.py#L29-L79'
  - 'vllm@62d4bc3c:vllm/config/kv_events.py#L10-L54'
  - 'vllm@62d4bc3c:vllm/distributed/kv_events.py#L353-L514'
  - 'vllm@65ada0c4:vllm/config/kv_events.py#L14-L54'
  - 'vllm@65ada0c4:vllm/distributed/kv_events.py#L355-L363'
  - 'vllm@65ada0c4:vllm/distributed/kv_events.py#L447-L451'
  - 'vllm@65ada0c4:vllm/distributed/kv_events.py#L500-L532'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: cluster-infrastructure-and-storage
    kind: builds-on
    note: 先建立物理机房 42U 机柜功耗、三平面网络隔离与共享存储惊群瓶颈的底层认知，再在本页编排多实例 K8s 代理与冷启动探针
  - to: data-parallel
    kind: builds-on
    note: 先理解 DP 组内通信与 MoE 跨 DP 共享 EP 的基本机制，再在本页决策采用外部 DP 还是独立副本
  - to: dp-request-routing
    kind: builds-on
    note: 单个多 DP 引擎内部的请求分配策略见该页，本页面向跨进程/跨节点集群级代理与健康探测
  - to: prefix-caching
    kind: builds-on
    note: 结合块级自动前缀缓存机制，理解为什么集群路由需要前缀亲和与 KVEventsConfig 事件同步
  - to: npu-worker-lifecycle
    kind: builds-on
    note: 了解昇腾权重转 NZ 与 ACL Graph 录图耗时来源，才能合理设置 K8s startupProbe 宽限窗口
  - to: pd-disaggregation
    kind: alternative-to
    note: 本页采用同质多副本或外部 DP 集群编排；超大规模长上下文场景将 Prefill 与 Decode 拆池部署并经 Mooncake 传输 KV 是另一种集群架构解法
  - to: inference-capacity-and-reliability
    kind: builds-on
    note: 结合该页的 SLA 与监控指标字典，建立集群级扩缩容与告警联动
contradicts: []
updated: '2026-12-29'
---

当单台昇腾服务器的 8 张或 16 张 NPU 已经跑满，或者业务需要多**副本**（各自能独立对外接单的推理服务实例）扛住高并发与不停机滚动发版时，工程重心就从“调好一条 `vllm serve` 命令”跨进了**多实例集群编排**。

很多团队第一次把大模型服务搬上 Kubernetes，会直接套用传统无状态 Web 微服务的模板——挂一个轮询负载均衡、配一条 30 秒探活、发版直接滚动替换——结果上线第一周就连续踩中三类经典事故：

1. **把不该绑在一起的副本绑进同一个通信组**：不论稠密模型还是混合专家模型，统统开成跨进程**数据并行（DP）**大组，丢掉了**独立故障边界**（单个进程异常不波及其他副本的隔离能力），结果一个分片崩溃拖停整片机器；
2. **用轮询把显存里热乎乎的历史缓存全打散**：多轮对话刚在 1 号实例算完上千字历史并缓存好，下一轮却被轮询扔进空白的 2 号实例从头重算，服务端首字时延（`TTFT`，指请求到达推理引擎到吐出第 1 个词元的耗时）瞬间飙升；
3. **启动时被探针反复误杀，发版时把正在吐字的回答拦腰斩断**：NPU 加载权重加录制静态图动辄需要几分钟，传统存活探针等不及就直接杀容器；发版时又忘了配置摘流等待和排空超时，导致线上频繁爆出流式中断与 `HTTP 502`。

动手扩集群前，建议先在[推理工作台](#/tools)把单副本的卡数、权重与 KV 缓存显存水位算稳；想先摸清物理机房 42U 机柜供电、三平面网络与共享存储惊群瓶颈，可读[大规模推理集群基础设施](cluster-infrastructure-and-storage.md)或直接[查看 3D 42U 机柜背面理线与光口汇聚](#/hardware?vendor=ascend&model=atlas-800t-a2&level=0&rear=1)。如果线上已经发生多卡掉线、通信卡死或发版 502/503，可对照[推理排障总纲](inference-troubleshooting.md)按时间线定位首错分片与退出码。

```wiki-diagram
file: cluster-specimen-routing
```

## 模式选型：DP 外部拉起 vs 独立多实例代理

把多张昇腾卡或多台机器编成集群，只有两条主路线。做选型时不需要背几十条规则，只盯住一个根本问题就够了：**你的模型是不是需要把多台机器绑进同一个跨卡专家并行（EP）通信域，才能凑齐全部路由专家？**

用个生活里的比喻最容易分清：
- **模式 B（独立多实例代理）像街上并排开的 8 家独立小餐馆**。每家店里锅碗瓢盆和所有调料都是齐全的——对应**稠密（Dense）模型**（比如单卡就能装下的 `Qwen3-8B`）或者单机内就能装满全部专家的混合专家模型。8 个 `vllm serve` 进程各自管各自，彼此之间**没有任何跨实例的昇腾集合通信库（HCCL）建链**。1 号店停电了，门口的智能派单网关立刻把客人导去另外 7 家，丝毫不影响营业，扩容缩容也可以按单副本精确增减。
- **模式 A（外部 DP 协同）像一条跨两层楼的巨型中央流水线**。面对参数极其庞大的**混合专家（MoE）模型**（如需要多机 `EP16`/`EP32` 才能把几百个专家摊开），每个**数据并行分片（DP rank）**虽然各自接单，但手里只握着整套专家表的一部分；每次前向计算都必须穿过共享的 HCCL 专家通信域，向其他分片借专家算完再汇回。为了协调跨机步调，所有分片须通过主节点地址（`--data-parallel-address`）与协调端口（`--data-parallel-rpc-port`）绑成一组，由外部负载均衡或聚合监管器（`DPSupervisor`）统一分发流量。代价也很直观：流水线上只要有一个工位卡住或崩溃，整条线的同步步调都会受牵连，扩容与故障恢复通常必须按整组粒度一起进行。

| 对比维度 | 模式 A：外部 DP 协同（External DP Launcher / LB） | 模式 B：独立多实例代理（Multi-Instance Proxy） |
|---|---|---|
| 典型适用模型 | **大规模跨机 MoE + EP**（须跨 DP 分片共享专家通信域，详见 [数据并行](data-parallel.md)） | **Dense 模型**（如 `Qwen3-8B`）或单实例即可装满全部专家的独立副本 |
| 进程与通信拓扑 | 通过 `--data-parallel-size`、`--data-parallel-rank`、`--data-parallel-address`、`--data-parallel-rpc-port` 组网；可按逐分片 `--data-parallel-external-lb`、无前端纯算从节点 `--headless`，或单机多端口聚合 `--data-parallel-multi-port-external-lb`（由 `DPSupervisor` 托管）运行 | 每个副本是完全独立的 `vllm serve` 进程，**没有跨实例 HCCL 通信域**；前端挂统一网关（Nginx / Envoy / 推理感知代理） |
| 故障爆炸半径与弹性 | 任一分片异常可能阻断整组同步，通常需按整组重建与扩缩 | **彻底独立故障边界**：单实例故障瞬间从网关摘除，按单副本粒度独立弹性扩缩 |
| 网关调度核心目标 | 尽量把请求均匀摊给每个 DP 分片，减少空分片跟着同步陪跑的算力浪费（详见 [DP 请求路由](dp-request-routing.md)） | 网关可自由叠加**前缀缓存亲和、实时负载感知与长短序列分桶隔离** |

## KV 缓存与前缀感知路由：别让轮询毁掉前缀命中率

为什么传统 Web 服务最好用的“轮询（Round-Robin）”或“随机分发”，放到大模型推理集群上反而会把性能打残？关键差异在于：**大模型副本不是无状态的，每张卡的显存里都存着昂贵的“草稿纸”——[自动前缀缓存（Prefix Caching）](prefix-caching.md)中的历史键值块（KV cache）。**

顺着一个具体多轮对话走一遍，差距一目了然（以下数值为便于直觉理解的教学示意）：假设集群里有 `N = 4` 个独立副本，一位用户发来第 1 轮长文档问答，共 `2,000` 个词元。网关把它派给**副本 1**，副本 1 辛辛苦苦做完预填充（Prefill），顺手把这 `2,000` 个词元的 KV 块写进自己的显存缓存。半分钟后，用户追问了一句 `50` 个词元的第 2 轮问题（携带前 `2,000` 词元历史）：

- **等概率随机分发**：如果只有副本 1 保留了这段历史，第二轮落到其他三台的概率就是 $3/4$。有 $N$ 个候选副本时，这个概率是 $(N-1)/N$。落到冷副本要重新预填前 `2,000` 个词元，首字等待时间随之增加。若采用严格轮询且没有其他请求穿插，下一轮就会到副本 2。
- **如果网关具备前缀感知路由**：网关一看前缀指纹就知道“副本 1 存着这 `2,000` 词元”，果断把第 2 轮送回副本 1。按分页前缀缓存的整块复用规则（以默认 `block_size = 128` 为例，$2{,}000 = 15 \times 128 + 80$），副本 1 直接跳过前 `15` 个满块（`1,920` 个词元），只需对末尾未满块的 `80` 个词元与新增的 `50` 个词元（合计 `130` 个词元；若历史恰好整除块大小如 `2,048` 词元，则仅算新增 `50` 个词元）做一次极短的预填充，首字几乎瞬间蹦出。

这里有两条边界一定要分清，避免把直觉套错场景：
1. **全站共享的全局热系统提示词**：如果所有用户都带同一段固定的系统提示词，而且它早已在全部 `N` 个副本的显存里常驻，那么轮询落到哪一台其实都能命中这段公共开头；只有在冷启动初期各副本还没铺满，才会出现短暂重算。
2. **每会话独立历史与 $1/N$ 放置概率的成立条件**：多模态对话里重复上传图片的[多模态特征缓存](multimodal-encoder-cache.md)和文本 KV 块一样都只留在单副本显存内，且两类命中率要分开监控。严格来说，只有当下一轮请求等概率落入 `N` 个候选副本、且全集群恰好只有 `1` 个热副本还完整留着这份历史块时，单次盲目路由撞回该热副本的**放置概率**才正好是 $1/N$（真实线上的确定性轮询还会受其他用户请求穿插打乱，且块级命中率不等于整段会话的放置概率）。更要留意的是：如果热副本显存吃紧，早就按**最近最少使用（LRU）**策略把旧块踢出去了，或者网关见副本 1 正在忙就按“最少连接数”把请求拐去了空闲的冷副本，那么哪怕固定哈希或轮询也会未能命中。

因此，生产级推理网关不会只靠“把会话 ID 哈希取模”这种死办法，而是联合消费引擎吐出的三种实时信号：

1. **实时负载探测（`GET /load`）**：当热副本同时拥堵，或者面对全新的冷请求、多个副本前缀命中打平时，网关需要知道谁现在手头最轻。vLLM 的接口前端内置了 `/load` 端点，返回 `{"server_load": 数值}`。**但务必注意：配套开关 `--enable-server-load-tracking` 默认是关闭的（`False`）**——不显式打开时，`/load` 永远返回 `0`！开启后，引擎会对 `/v1/chat/completions`、`/v1/completions`、`/v1/responses` 等挂载了负载计数包装器的推理路由实时计数：请求一进来加 1，流式回答要等最后一个字彻底吐完才减 1，网关据此挑 `server_load` 最低的副本接单。
2. **用 `KVEventsConfig` 跟踪块写入和淘汰**：副本可能已经按 LRU 淘汰了块，网关却还把请求发过去。启用 `enable_kv_cache_events=True` 后，引擎默认通过 ZeroMQ（ZMQ）在 `tcp://*:5557` 广播块事件。发布端保留最近 `buffer_steps=10_000` 批事件。默认 `replay_endpoint=None`，网关要在断线后请求重放，须先显式配置重放地址。

   还要区分两处积压。本地队列达到 `max_queue_size=100_000` 时，入队会等待。ZMQ 发布端达到高水位 `hwm=100_000` 时，慢订阅者可能漏收事件。网关应定期校准索引，缺口超出重放范围时重建。单机多副本须为各进程分配独立的发布和重放端口。
3. **长短请求分池隔离（`dynamic_bucket_load_balancer`）**：哪怕前缀路由配好了，只要一个 32K 超长文档 Prefill 冲进正在跑几十条短问答的实例，短请求的词间间隔就会瞬间抖动。`vllm-ascend` 仓库的 `examples/dynamic_bucket_load_balancer/` 给出了一套经典解法：把后端独立实例按顺序拆成**短序列实例组**（配较小的 `max-model-len` 保低时延）和**长序列实例组**（配大容量 KV 显存池专扛长 Prefill）；新请求先按长度归入标准桶，再按相邻桶的负载差与长度亲和因子乘积（超过阈值 `0.12`）动态向更闲的邻居桶借调算力，既防长尾堵死短请求，又不至于让某一组白白空转。

### `KVEventsConfig` 事件流契约：三类事件、单调序号与断线重放边界

自研或接入前缀感知路由器时，不能把 ZMQ 广播当成“发完就忘的通知”，必须按引擎源码定义的三类 `KVEventBatch` 载荷与序号契约管理状态机：

| 事件载荷 | 触发时机 | 网关索引必须执行的动作 |
| --- | --- | --- |
| `BlockStored` | 新前缀块写入完成（携带块哈希、父块哈希、词元范围与介质层级） | 登记该副本持有对应块，作为前缀亲和候选 |
| `BlockRemoved` | 块被 LRU 淘汰或释放 | 立即从该副本索引摘除，避免把请求送进已淘汰的“假热副本” |
| `AllBlocksCleared` | 整池清空（如重置前缀缓存、RL 换权或深睡唤醒） | 一次性清空该副本全量前缀索引 |

每批消息通过独立 ZMQ 帧携带严格单调递增序号 `seq`（位于第 2 帧，在序列化 `KVEventBatch` 载荷之外）。发布端在环形缓冲区中保留最近 `buffer_steps = 10,000` 批事件（**包含当前最新这一批**）；两版均，源码进一步为 `replay_endpoint` 显式设置重放高水位 $\text{HWM}_{\text{replay}} = 2 \times (\text{buffer\_steps} + 1) = \mathbf{20{,}002}$ 条 ZMQ 多帧消息。注意边界差 1 陷阱：设最后确认序号 $s_{\text{last}} = 0$、重连收到 $s_{\text{now}} = 10{,}001$（缺口 $\Delta s = 10{,}000$），此时缓冲里仅存 `2..10,001`，`seq = 1` 已被覆盖丢失！因此网关重连后不可只凭 $\Delta s \le 10{,}000$ 放行，必须按以下判据分流：

- **可增量恢复**：已配 `replay_endpoint`、请求从 $s_{\text{last}} + 1$ 补发，且**校验重放返回的首批序号严格等于 $s_{\text{last}} + 1$**，按序回放即可恢复精确索引；
- **必须全量重置**：重放返回首序号 $> s_{\text{last}} + 1$（已有缺口被环形缓冲覆盖）、副本重启导致 `seq` 归零，或未配置 `replay_endpoint` 时，网关必须丢弃该副本旧索引并回退至实时 `/load` 均衡，随后续 `BlockStored` 事件逐步重建热索引，切忌带着残缺索引继续强亲和路由。

## 长冷启动录图期的 `/health` 探针护栏

如果说轮询会让推理变慢，那照搬传统微服务探针配置则会直接让容器**根本起不来**。

传统后端进程启动通常只要两三秒，但一个昇腾大模型容器从进程拉起到真正能接第一笔请求，必须老老实实走完一整套重型**冷启动**流程：先从磁盘或共享存储把几十 GB 权重读入主机内存再搬进 NPU 显存，按量化与配置需要把部分权重转成昇腾芯片偏好的分形排布（**`FRACTAL_NZ`**），拉起算子库并完成多卡 HCCL 建链（编译缓存与建链超时调优见[昇腾运行时与调优](ascend-runtime-and-tuning.md)），接着跑一次显存摸底试跑（`profile_run()`）算出还剩多少显存可分给 KV 缓存，最后在开启静态图加速时，还要按不同批次档位逐一录制 **ACL Graph** / `npugraph_ex` 静态执行图（完整初始化链条见 [NPUWorker 启动](npu-worker-lifecycle.md)）。

到底要等多久？在[Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)中，单卡 `Qwen3-8B` 一次完整冷启动耗时约 `95.83 s`；而八卡 `Qwen3-30B-A3B`（`DP=2+TP=4+EP=8`）单是 `ACLGraph` 录图这一步就吃掉 `83 s`。放到线上超大模型、共享存储并发抢盘或首次编译缓存场景，整个冷启动拉长到 `2–10` 分钟一点也不稀奇——实测基线必须以目标机器和存储带宽为准。

更关键的是，**在整个冷启动期间，`/health` 端口是不会给你回 `HTTP 200` 的**。在 `v0.34.0` 基线里，服务启动期的端口与探针行为有四条硬边界：

1. **单实例先占端口、暂不应答**：进程一启动就先调用 `setup_server()` 绑定 TCP 套接字，但此时只是把端口号占住，前端 HTTP 服务（Uvicorn）还没有启动。
2. **引擎全准备妥当才开 HTTP**：前端会先阻塞执行完 `build_async_engine_client()`（权重加载、显存摸底、静态图捕获全都在这一步完成），直到全部成功才进入 `build_and_serve()` 开始响应 HTTP 请求。
3. **在线期间 `/health` 直接检验引擎死活**：HTTP 开启后，每次 `GET /health` 都会实时调用 `await client.check_health()`；引擎健康返回 `200`，一旦底层引擎核心崩溃抛出 `EngineDeadError` 立刻返回 `503`（后台看门狗 `watchdog_loop` 每 `5 s` 也会巡检异常并触发停机退出）。
4. **多端口外部 DP 聚合监管器同样延后监听**：在 `--data-parallel-multi-port-external-lb` 模式下，`DPSupervisor` 会先拉起并持续检查本机全部子 DP 服务，**直到所有子服务全部就绪通过后，才调用 `_start_server()` 打开聚合探针端口**；打开监听后，`/health`、`/ready` 与 `/readyz` 按 `is_ready` 返回 `200`，一旦收到退出信号或任意子进程失活立刻切为 `503`。

把上面四条放进 Kubernetes，你就能立刻明白为什么“单配一条 `livenessProbe` 加 60 秒延迟”一定会酿成灾祸：容器正老老实实录着图，第 90 秒端口还没应答，kubelet 连续探活失败直接把它当死进程杀掉重启；新容器拉起来又从头读盘录图，陷入无休止的 `CrashLoopBackOff` 死循环！而且如果全集群几十个 Pod 同时重启抢读共享存储，还会直接引爆存储雪崩。

正确的做法是用 Kubernetes 三层探针各司其职、接力交棒：

- **第一棒：`startupProbe`（启动探针）专扛冷启动可变时长**。把总宽限 `failureThreshold × periodSeconds` 设在实测最慢冷启动加充足安全余量之上（例如示例预算 `60 × 10 s = 600 s`）。只要 `startupProbe` 还没过，Kubernetes 会自动按住 `readinessProbe` 和 `livenessProbe` 不让它们插手，既不误杀正在录图的慢启动，又能在热缓存快速启动时第一时间放行，远比死等固定的 `initialDelaySeconds` 灵活安全。
- **第二棒：`readinessProbe`（就绪探针）指向 `/health` 管导流开关**。HTTP 探针把 `200–399` 视为就绪、把 `503` 或连接拒绝视为不可用；一旦实例异常连续达到失败阈值，Kubernetes 把它从 `EndpointSlice` 摘除，网关就不再往这台机器灌新流量。
- **第三棒：`livenessProbe`（存活探针）留足超时与容错次数**。超长上下文 Prefill 或短时 CPU 抖动偶尔会让事件循环稍微喘口气，给存活探针留合理的 `timeoutSeconds` 与 `failureThreshold`，才能避免“本来只是算得慢，结果被探针一刀砍死、被迫重跑几分钟冷启动”。

## 滚动发布与缩容：别被默认 `--shutdown-timeout 0` 直接掐断请求

服务好不容易稳稳跑起来了，结果一到升级镜像或弹性缩容，客户端监控大盘立刻炸出一片 **`HTTP 502 Bad Gateway`** 或“话说到一半突然断流”？这不是网络闪断，而是大模型发版时最容易忽略的**两场竞态事故**撞在了一起：

- **第一场竞态：流量还没摘干净，容器已经收到了退出信号**。在 Kubernetes 里，删掉一个旧 Pod 时，kubelet 发 `SIGTERM` 关停进程与控制面更新 `EndpointSlice`、刷新网关后端列表是**异步并发**的。如果进程立刻拒接连接或退出，而网关的本地路由表还要过几秒才同步完，这几秒钟里照常派过来的新请求就会一头撞在死端口上，直接返回 `HTTP 502`！
- **第二场竞态（最隐蔽的坑）：vLLM 默认收到 `SIGTERM` 会直接“一刀切”杀掉正在吐字的请求**。很多工程师理所当然地以为发 `SIGTERM` 服务会自动等手头的请求说完再退——**但在 vLLM 源码里，`VllmConfig.shutdown_timeout`（命令行 `--shutdown-timeout`）默认值是 `0`**！`launcher.py` 的退出处理函数 `handle_shutdown()` 一看到 `timeout == 0`，就会直接走进 `mode = "abort"` 分支，瞬间掐断所有正在流式输出的回答；**只有显式传入大于 `0` 的秒数，才会走进 `mode = "drain"` 优雅排空分支**。

下面这张四角色全生命周期时序图，把前半段的冷启动探针护栏与后半段的四步**优雅摘流（Graceful Drain）**完整串成一条线：

```wiki-diagram
file: cluster-fig-probe-and-drain-timeline
```

要彻底消灭滚动发布期间的 `HTTP 502` 与流式截断，按以下四步把编排层与引擎层严格对齐：

1. **显式打开排空窗口（`--shutdown-timeout <T>`）**：启动 `vllm serve` 时务必传入大于 `0` 的超时秒数（如 `120` 秒），让引擎在收到 `SIGTERM` 时进入 `drain` 模式——拒收新推理任务，同时安心等在途流式响应把最后一个词元吐完。注意，把 `<T>` 仅设在 P99 时长之上并不能保证极端超长尾思考请求百分之百吐完，须结合真实业务生成时长分布与客户端重试策略综合定标。
2. **先摘流量、再停进程（`lifecycle.preStop` 传播缓冲窗）**：在 Pod 的 `preStop` 钩子里留出一段传播缓冲等待（可从 `sleep 10`~`15` 秒起步，线上按网关实测的 `EndpointSlice` 摘除传播延迟校准）。这段时间里 Pod 已从服务后端列表摘除、不再接新单，进程仍继续服务已经放进来的请求，大幅收窄“路由表滞后导致的 502 窗口”（极端控制面延迟下仍存在残余竞态风险，需结合网关连接重试与被动摘除兜底）。
3. **守住强杀宽限不等式（`terminationGracePeriodSeconds`）**：Kubernetes 从 Pod 进入 `Terminating` 状态那一刻就开始倒计时——`preStop` 耗时和 `SIGTERM` 后的排空耗时共用这同一把沙漏！务必满足：

$$\text{terminationGracePeriodSeconds} > t_{\text{preStop}} + T_{\text{shutdown\_timeout}} + t_{\text{收尾余量}}$$

   如果宽限期设得比右边小，kubelet 根本不管你有没有排空完，倒计时一到直接发送 `SIGKILL` 强杀进程，前面所有优雅摘流配置瞬间白费。
4. **原地停流维护与换权重（`POST /pause`）**：对于无需销毁容器的原地维护，只要挂载了对应控制面/开发路由，可调用 `POST /pause` 并在完毕后调 `/resume`。须按维护性质严格选模式：涉及强化学习在线换权重（详见[强化学习 RL 权重同步](vllm-ascend-for-rl.md)）时，**必须选 `mode=wait`（停接新单并等在途请求自然吐完）或 `mode=abort`（立刻中止在途请求），并在装完新权重后清空前缀缓存**；**严禁在换权重期间选 `mode=keep`**——`keep` 仅适用于不改权重、不改变 KV 缓存语义的原地冻结暂停，若在冻结在途请求期间替换权重，即便重算缓存也会混合两版采样策略，若保留缓存还会让新权重查询读取旧权重产出的缓存（$Q(W_1)\cdot K(W_0)$），直接引发策略撕裂与 KV 污染。

## 多实例路由、探针与摘流核对清单

| 常见误区 / 生产陷阱 | 真实根因与成立边界 | 首选排查与防御动作 |
|---|---|---|
| **“Dense 模型 8 卡机器开 `--data-parallel-size 8` 比 8 个独立实例更好”** | 不需要跨卡共享 MoE 专家时，把副本绑进同一 DP 通信组只会放大单分片故障的爆炸半径，丧失按单副本独立扩缩的能力 | Dense 模型或单机可装满专家的 MoE 优先走模式 B 独立 `vllm serve` + 智能网关，先用[推理工作台](#/tools)定单副本卡数 |
| **“挂一个轮询或最少连接数负载均衡，多副本性能就能线性翻倍”** | 盲目轮询会把每会话独立多轮历史与多模态特征缓存打散到冷副本（仅全副本常驻公共系统提示词可幸免），引发重复 Prefill 与 `TTFT` 飙升 | 启用前缀感知路由并消费引擎 `/load` 与块事件；对长短混合流量再拆短/长序列实例组隔离阻塞 |
| **“网关读了 `GET /load`，为什么每个实例返回值永远是 `0`？”** | `--enable-server-load-tracking` 默认为 `False`，未显式开启时接口始终返回 `0` | 启动参数显式加上 `--enable-server-load-tracking`，并确认业务流量走挂载了计数包装器的标准推理接口 |
| **网关索引过期或同机端口冲突** | 默认未开放重放。发布端达到高水位后慢订阅者可能漏收，多个实例也可能争用 `tcp://*:5557` | 分配独立端口并配置 `replay_endpoint`。重放窗口默认保留最近 `10,000` 批，超出窗口要重建索引 |
| **“K8s 只配一条 `livenessProbe` 加大 `initialDelaySeconds` 就够了”** | 固定延迟设短了会在长录图或共享存储抢盘时陷入 `CrashLoopBackOff` 雪崩，设长了又拖慢正常启动后的故障发现 | 用 `startupProbe` 承接可变冷启动窗口，通过后再交棒 `readinessProbe` 与留足宽限的 `livenessProbe` |
| **“发版给 `vllm serve` 发 `SIGTERM`，它会自动等请求说完再退”** | `--shutdown-timeout` 默认值为 `0`，收到 `SIGTERM` 直接走 `abort` 立即掐断全部在途流式响应；漏配 `preStop` 还会撞上路由同步滞后爆 `HTTP 502` | 显式设置 `--shutdown-timeout > 0`、`preStop` 静默等待，并严守 `terminationGracePeriodSeconds > preStop + T + 余量`；发版异常可对照[推理排障总纲](inference-troubleshooting.md)追查 |
| **“线上任何实例都能直接调 `POST /pause` 原地停流换权重”** | 须在已挂载开发/控制面路由（如 RLHF 在线权重同步路由）时才可用；`abort`/`wait` 与 `keep` 对在途请求与 KV 缓存的处理截然不同，换权重期间用 `keep` 且保留旧缓存会造成 $Q(W_1)\cdot K(W_0)$ 缓存污染 | 涉及换权重必须选 `mode=wait` 或 `mode=abort` 并清空前缀缓存；`mode=keep` 仅限不改权重且保留缓存的原地冻结维护，部署时检查 `entrypoints/rl/online/api_router.py` 的路由是否挂载 |

外部 DP 脚本可通过 `--template` 指定启动模板。它接收 9 个位置参数，最后两个是 `--pcp-size` 和 `--pp-size`。每个本地 DP 秩占连续的 TP × PCP × PP 张卡。脚本每 0.1 秒检查子进程，某个秩异常退出会触发进程组清理。滚动维护用 `POST /pause` 时，`wait` 和 `abort` 会让新请求收到 HTTP 503，直到 `POST /resume`。

## 对照源码

两版的部署入口相同，建议先核对端口与设备分配，再分别检查网关摘流与引擎退出路径。

```bash
# 1. 模式 A（外部 DP 协同）：在 examples/external_online_dp 目录填写 run_dp_template.sh 模型与网卡后
# 两台 8 卡机器组 DP4 × TP4 = 16 卡（单机 2 × 4 = 8 卡，引擎端口默认从 9000 按本地索引递增）
# 节点 0（拉起 DP rank 0, 1）
python launch_online_dp.py --dp-size 4 --tp-size 4 --dp-size-local 2 --dp-rank-start 0 --dp-address 10.0.0.1 --dp-rpc-port 12342
# 节点 1（拉起 DP rank 2, 3）
python launch_online_dp.py --dp-size 4 --tp-size 4 --dp-size-local 2 --dp-rank-start 2 --dp-address 10.0.0.1 --dp-rpc-port 12342

# 2. 模式 B（独立副本）：开启实时负载追踪 + ZMQ KV 事件广播（同机多副本须换端口）+ 优雅排空
vllm serve /path/to/Qwen3-8B \
    --host 0.0.0.0 --port 8000 \
    --enable-prefix-caching \
    --enable-server-load-tracking \
    --kv-events-config '{"enable_kv_cache_events":true,"publisher":"zmq","endpoint":"tcp://*:5557","replay_endpoint":"tcp://*:5558"}' \
    --shutdown-timeout 120
```

- **外部 DP 拉起与动态分桶代理**：`examples/external_online_dp` 说明单机与双机拉起方式[S1]，`launch_online_dp.py` 按本地 DP 秩切分 `ASCEND_RT_VISIBLE_DEVICES` 与 `9000 + i` 端口[C2]，并发调用 `run_dp_template.sh` 传入 `--data-parallel-size` / `--data-parallel-rank` / `--data-parallel-address` / `--data-parallel-rpc-port`[C3]。上游 `cli/serve.py` 区分 `--headless` 无前端从节点、逐秩 `--data-parallel-external-lb` / `--data-parallel-hybrid-lb` 与单机多端口 `--data-parallel-multi-port-external-lb`（触发 `run_dp_supervisor`）[C5]。独立多副本可参考 `examples/dynamic_bucket_load_balancer` 将后端按顺序拆成短/长序列组并按负载差与长度亲和动态重定向[S4]。
- **路由遥测、启动探针与优雅摘流**：`--enable-server-load-tracking` 默认 `False`[C12]，开启后 `GET /load` 返回挂载包装器的推理路由上未结束的 `server_load` 计数[C11]。`KVEventsConfig` 在 `enable_kv_cache_events=True` 时默认经 ZMQ `tcp://*:5557` 广播 `BlockStored` / `BlockRemoved` / `AllBlocksCleared`；默认 `replay_endpoint=None`，默认缓存近 `buffer_steps=10_000` 批（含当前批），两版均在重放端显式设 `2 * (buffer_steps + 1) = 20,002` 高水位（`vllm@65ada0c4` 配置、第 2 帧 `seq` 协议与重放缓冲边界见来源 16–19）。本地队列满会阻塞入队，ZMQ 发布高水位可能导致慢订阅者漏收[C14][C15]。单实例启动初先由 `setup_server()` 绑定套接字，完成 `build_async_engine_client()` 后再进 `build_and_serve()` 服务 HTTP[C7]；`GET /health` 调用 `client.check_health()` 返 `200` 或在 `EngineDeadError` 时返 `503`[C10]。`DPSupervisor` 等全部子 DP 服务就绪后才调用 `_start_server()` 监听聚合端口，监听后按 `is_ready` 对 `/health`、`/ready`、`/readyz` 返 `200` 或 `503`[C6]。退出时 `VllmConfig.shutdown_timeout` 默认 `0`[C9]，`handle_shutdown()` 按 `timeout == 0` 走 `abort`、否则走 `drain`，且同文件 `watchdog_loop` 每 `5.0 s` 巡检引擎异常[C8]；挂载控制面路由时可调 `POST /pause` 选 `abort`/`wait`/`keep` 三模式[C13]。
- **教学设定、推导与现场实测边界**：文中 `N = 4`、`2,000` 词元历史与 `50` 词元追问、示例探针预算 `60 × 10 s = 600 s` 及 `preStop` 起步等待 `10–15 s` 为教学示例设定[A]；独立会话单热副本的 $1/N$ 放置概率及 `terminationGracePeriodSeconds` 宽限不等式为逻辑推导[D]；Kubernetes 三层探针分工、网关索引重建与排空窗口校准属本站工程建议，须按目标集群存储带宽、录图耗时与业务长尾分布实测定标[I]。
