---
id: recompute-scheduler
title: RecomputeScheduler：解码端显存不足时，请求会怎样继续
type: feature
legacyAnchors:
  常见误解: 是续块失败还是传输失败
  生产边界与防坑速查表: 哪个节点会启用重算调度器
  放到-glm-双机主线不启用它: 混合模型与-1p1d-部署边界
  复杂异构实战对照glm-双机与-1p1d-改造分析: 混合模型与-1p1d-部署边界
  混部与-1p1d-边界多状态组释放与-d-端重算分流: 混合模型与-1p1d-部署边界
  混部与-1p1d-对照多状态组释放ep8-约束与重算分流: 混合模型与-1p1d-部署边界
summary: >-
  正在续写的请求有时必须让出显存。能暂存历史，就可以稍后接着算。存不下来时，能否退回预填充端重算还取决于并行配置。
aliases:
  - RecomputeScheduler
  - AsyncRecomputeScheduler
  - 重计算调度
  - D 端重算回退
  - D 节点退回 P
  - recompute_scheduler_enable
  - recomputed
  - stop_reason recomputed
  - 退回 P 重算
  - D 节点抢占
  - update_state_before_preempt
  - PreemptedRequestData
  - FINISHED_ABORTED
  - RecomputeReqInfo
chapters:
  - '12'
order: 50
sources:
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/recompute_scheduler.py#L89-L208'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/recompute_scheduler.py#L1065-L1111'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1454-L1497'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L2377-L2395'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L902-L907'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1796-L1846'
  - 'vllm-ascend@4fdaeb39:examples/disaggregated_prefill_v1/load_balance_proxy_server_example.py#L1144-L1359'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L1853-L1891'
  - 'https://github.com/vllm-project/vllm-ascend/pull/10742'
  - 'raw:sha256-57612b2ec822e3076037e0ac4337f65f295e6e8d1c99f1dc325c6add4171929b.md#L1-L1184'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1475-L1486'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1778-L1845'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/recompute_scheduler.py#L874-L919'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/recompute_scheduler.py#L389-L519'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: kv-cache
    kind: builds-on
    note: 续块失败时须回收整条请求全部 KV 块，理解块池容量上限与抢占代价
  - to: block-table
    kind: builds-on
    note: 退回前要通过块表归还或交给连接器保存该请求的全部物理块号
  - to: pd-disaggregation
    kind: builds-on
    note: P、D、代理和状态交接在那一页；本页聚焦 D 节点块不够时被让出请求的去向
  - to: mooncake-connector
    kind: builds-on
    note: 退回 P 重做 prefill 后须经连接器重新完成 P→D 状态交接
  - to: recompute-cpu-offload
    kind: alternative-to
    note: D 节点块池耗尽时的两条互补去路：Recompute CPU Offload 将被抢占请求 KV 同步暂存主机稍后无重算恢复；无法保存时本调度器发 recomputed 帧交代理退回 P 重算（图模式专用细粒度 TP 下直接中止）
  - to: dyntra-lb
    kind: alternative-to
    note: DyntraLB 暂停请求但保留全部 KV 块以平衡组间注意力负载，不腾显存；本调度器在显存真不够续块时收回全部 KV 块，二者可组合成专用调度器类
  - to: dynamic-chunked-pp
    kind: alternative-to
    note: 对照 P 端按耗时切分预填充与 D 端因块不足退回重算，区分两类调度决策
contradicts: []
updated: '2026-12-28'
origin: gap
rawSources:
  - >-
    raw/sha256-57612b2ec822e3076037e0ac4337f65f295e6e8d1c99f1dc325c6add4171929b.md
  - >-
    raw/sha256-8e4168544d26b0389243021ed8d239f503362b21667c412fd23f032438111bbf.md
---

## D 节点的块不够了，被让出的那条请求去哪？

一条请求带来 4 个输入词元，已经答了 2 个。此时解码端需要给其他请求腾出显存，选中这条请求，让它交出保存历史的全部块。这叫抢占。

`RecomputeScheduler` 会先尝试把历史暂存到主机内存。存得下，稍后取回继续生成。存不下，通常把请求送回预填充端重算。还有一种情况会直接中止，下面看三条路径各自需要什么条件。

先把四个前置概念对上：

- **[PD 分离](pd-disaggregation.md)**：把推理拆给两组实例，**P 节点**专做 Prefill（处理输入提示词并建立缓存），**D 节点**接过历史状态继续 Decode（逐词生成输出，开投机解码时还会同步验证草稿词）。
- **KV 块**：显存池里按固定长度切分的分页存储单元（见[KV 块分配](vllm-kv-block-allocation.md)）。
- **连接器（KV connector）与代理（Proxy）**：连接器是 vLLM 负责把 KV 搬进搬出的插件；代理是挡在 P/D 集群最前面的 HTTP 请求转发网关。
- **抢占（Preemption）**：D 上并发跑着多条生成任务，某条请求续借新块时池子空了，调度器只好从 `running` 队列挑出一条请求让出其全部 KV 块。

若无法暂存，默认路径发出带 `recomputed` 标记的空结束帧，由代理重投 P。若细粒度张量并行依赖图执行，保存失败则直接中止。连接器接受保存请求时，字节可能还没搬完。客户端收到结束帧，也不能据此认定已经无损续接。下图汇总 `RecomputeScheduler` 的三路抢占分流（上栏），并在下栏用后文「D 节点单步 `64 = 60 + 4` 预算紧缩（`6,400 ÷ 4 = 1,600` 步）」算例直观对比「在 D 本机慢重算」与「退回 P 节点整段重算」的吞吐差异（`4` 输入 + `2` 输出词元的代理拼接重投时序见后文代理重试图）：

```wiki-diagram
file: recompute-scheduler-fig-d-exhaustion
```

顺着图中的三路分流与底部对照，被让出的请求共有四类去向：

- **路线 A · 主机卸载，稍后免重算恢复**：调度器调用 `update_state_before_preempt()` 询问连接器（异常会被捕获并按失败处理）。主机内存池空闲块足够时，连接器登记把该请求的 KV 同步拷往主机 **DRAM**（宿主机动态随机存取内存），释放显存块并把请求排回等待队首，稍后搬回即可免重算续写（需要另配 `PreemptOffloadConnector`，见 [Recompute CPU Offload](recompute-cpu-offload.md)）。
- **路线 B · 退回 P 节点重做 Prefill**：连接器拒绝保存或未配置卸载器时，D 节点正式结束该引擎请求、归还全部块，并向外部发出一帧 `STOP` 且 `stop_reason="recomputed"` 的空结束回复。代理认出该标记后，把「原问题 + 已生成文字」重新投给 P 做 Prefill，再交接给新 D 继续。
- **路线 C · 保存失败直接中止**。某些[细粒度 TP](fine-grained-tp.md) 需要固定的图执行形状，不能把请求送回 P 重算。`requires_graph` 检查输出投影、MLP、共享专家或 `gproj` 分片是否大于 1。`qkv_iproj` 分片大于 1 时还要看模型是否使用 Kimi KDA。命中这些条件必须启用重算调度并配置 `PreemptOffloadConnector`，保存失败就置为 `FINISHED_ABORTED`。
- **对照 · 在 D 本机重算**（未开启本调度器）：通用[调度器](vllm-scheduler.md)收回块、清零已算进度并排回等待队首；若无本地或外部缓存可复用，请求只能在 D 节点紧缩的 Decode 预算里缓慢重算「原问题 + 已生成回答」。

## 为什么 D 节点不自己重算，退回 P 又要付什么？

**D 节点通常按 Decode 负载配置极小的每步 token 预算（`max_num_batched_tokens`），在本地重做几千 token 的长 Prefill 会切碎成上千步、拖垮同批在线请求的尾延迟，甚至触及显存峰值引发 OOM（显存溢出）。**

按设计 PR 的说明，D 节点的每步 token 上限常设为 `最大并发条数 × (1 + 投机草稿数)`，恰好够所有在线 Decode 请求各推进一步。用一组示意数直观衡量预算挤压程度：设并发 `16` 条、每条带 `3` 个草稿（总预算 `64`），其余 `15` 条在线 Decode 持续占满 `60` 个位置且无前缀缓存命中，只留 `4` 个位置余量：

$$N_{\text{steps}} = \frac{6{,}400}{64 - 60} = 1{,}600\text{ 步}$$

| D 上本机重做 Prefill 余量核算（示意：`16` 条并发、`3` 个草稿） | 算式 | 结果 |
| --- | --- | --- |
| D 的每步 token 上限 | $16 \times (1 + 3)$ | **`64`** |
| 其余 `15` 条在线 Decode 占用 | $15 \times (1 + 3)$ | **`60`** |
| 每步剩余可用额度 | $64 - 60$ | **`4` 个位置/步** |
| 重做 `6,400` 个位置所需步数 | $6{,}400 \div 4$ | **`1,600` 步** |

不开投机解码的标准模型（如 `Qwen3-8B` 或 `Qwen3-30B-A3B` 的 D 节点，单请求每步占 `1` 个位置）比例完全相同：设 `max_num_seqs = max_num_batched_tokens = 64`、已有 `60` 条在跑，余量同样只剩 `4` 位，重算 `6,400` 位照样要拖满 `1,600` 步（若关闭分块预填充，甚至连本步接纳都过不去）。区别在于 `Qwen3` 属于单一 GQA（分组查询注意力）缓存组，配 `PreemptOffloadConnector` 可直接整块换出恢复，不会撞上多组混合模型的状态边界。

请求退回 P 后，下面四项都会影响恢复时间。

- **P 端输入变长**：原本只需算问题，退回后要算「原问题 + 已生成内容」（有前缀缓存命中时可扣除命中段）。
- **再次跨机交接**：P 算完后须再走一趟 P → D 状态传输（机制见[PD 分离抢占处理](pd-disaggregation.md#抢占失败和超时怎么处理)）。
- **输出明显停顿**：请求要重新在 P 与 D 各排一次队，客户端看到流式输出短暂卡住后再续吐。
- **示例代理不限重试次数**：默认外层 `while retry` 没有次数封顶，极端高压下同一条请求可能被反复退回，拉高尾部延迟并消耗集群有效吞吐。

若长上下文占比高且宿主机内存充裕，可进一步评估主机暂存路线（搬运与重算耗时平衡点见[Recompute CPU Offload 的成本](recompute-cpu-offload.md#搬运与重算之间的成本)）。

## 一次「退回 P」怎样走完？

**D 节点本身只做两件事：归还全部 KV 块，并向外部吐出一帧带 `stop_reason="recomputed"` 的空结束回复。** 其余工作全部由推理引擎外侧的前置代理完成：把已收到的生成文本拼接回原问题后面、扣减剩余生成上限，再重新分配一对 P/D 实例投递。

沿用前面的示意请求：原问题 `4` 个 token（$p_0, p_1, p_2, p_3$），已流式输出 `2` 个 token（$y_0, y_1$），用户要求最多生成 `10` 个 token（走 **SSE** 服务端推送事件流，假设正常生成每帧携带 `1` 个 token）：

1. **D 端还块并下发空结束帧**：调度器确认连接器拒存后，正式结束该引擎请求、释放全部显存块并写入退回名单；本步收尾时发出 `FinishReason.STOP`、无新 token、`stop_reason="recomputed"` 的结束帧。
2. **代理吞下空帧并重拼上下文**：示例代理持续缓存每条请求已下发的文本。识别到 `recomputed` 后，它不会向客户端关闭连接，而是用「最初的原问题 + 累计已收到的文本」构造新请求（每次都从原问题拼起，避免重复叠加），并重算剩余 `max_tokens`。
3. **重选 P/D 重新投递**：代理调用 `reassign_instances` 选出新 P2 与新 D2，像新请求一样跑完 P2 Prefill → KV 交接 → D2 续写 $y_2, y_3, \dots$。
4. **客户端沿同一条流续收**：重投成功时外部流短暂停顿后继续吐字，但重新分词与采样随机性意味着续写轨迹不保证与零中断逐 token 一致。

重算剩余生成上限时，代码里带了一个 `+ retry_count` 修正项：因为示例代理每收到一帧就把 `completion_tokens` 加 `1`，那帧空的 `recomputed` 结束帧也被计进去了，所以必须加回退回次数予以抵消：

$$\text{max\_tokens}' = \text{max\_tokens}_0 - N_{\text{chunks}} + N_{\text{retry}} = 10 - 3 + 1 = 8$$

| 退回一次后的新生成上限核算（原上限 `10`，已出 `2` token） | 算式 | 结果 |
| --- | --- | --- |
| 流式输出时代理累计记下的帧数 | `2` 帧回答 + `1` 帧空结束帧 | **`3` 帧** |
| 修正后的剩余生成上限 | $10 - 3 + 1$ | **`8`**（恰好等于 $10 - 2$） |

```wiki-diagram
file: recompute-scheduler-fig-proxy-retry
```

**代理续接的四条重要边界：**

- **帧数与 token 数不相等时的计数偏差**：聊天流式输出的首帧若只带 `role` 不带 token，代理会多扣 `1` 个额度；D 端开启投机解码一帧带出多个 token 时又会少扣额度。
- **按文本重拼而非 token 编号**：`v0.34.0` 示例代理按字符串拼接，重投后须重新分词，可能影响拼接边界切分、结构化输出或工具调用（tool calling / function call）语义。
- **聊天请求默认拼在首条消息后**：示例代理直接往 `messages[0]["content"]` 追加文本；带 `system` 提示或多轮对话时，首条消息并非当前轮用户输入，生产网关必须按业务消息结构定制续接。
- **直连 D 节点会被误判为正常结束**：若客户端绕过代理直连 D，输出会中途截断而 `finish_reason` 却是 `stop`，唯一线索只有 `stop_reason="recomputed"`。

## 本调度器在上游之上改了哪几处？

**`RecomputeScheduler` 整段复制并扩展了上游 `schedule()`，核心改动落在三处：续块失败的三路分流、退回后本步禁收新请求，以及 D 节点投机解码首步形状补齐。**

在[一次请求的引擎调用链](request-call-chain.md)里，抢占分流发生在调度阶段（`schedule`），而 `recomputed` 结束帧要到输出更新阶段（`update_from_output`）才生成并吐给外部代理；被退回的请求不会再参与本轮前向：

```wiki-diagram
file: recompute-scheduler-flow
```

1. **前置守门与三路分流**：`allocate_slots` 返回 `None` 时，若本节点配置了 KV 传输且不是 P 节点，调度器先检查连接器的 `pending frees` 与候选请求是否真能即时腾出块（腾不出则直接停止本轮抢占，避免白忙）；随后按上游调度策略（支持 `PRIORITY` 优先级，默认取队尾）选出让出请求，并询问 `update_state_before_preempt()`：
   - **返回 `True`**：走上游抢占流程还块、清零进度、排回等待队首，由连接器接管换出与后续搬回。
   - **返回 `False`、无此接口或钩子抛异常**：若 `requires_graph` 成立，直接调用 `finish_requests(..., FINISHED_ABORTED)` 中止；否则正式结束引擎请求、释放块并记入 `_recomputed_reqs`，待输出更新阶段发帧交代理退回 P。
2. **本步禁止接纳新请求**：上游规定本步发生过抢占就不再从 `waiting` 放行新请求；本调度器把「发生过退回（`_recomputed_reqs` 非空）」同样纳入禁新条件，保证刚腾出的块优先保住在线 `running` 请求。
3. **投机解码首步形状补齐**：开启[投机解码](speculative-decoding.md)且 D 端用整图（full graph）跑统一宽度的 Decode 时，刚从 P 交接过来、尚未生成草稿的新请求若仅排 `1` 个位置会破坏 `1 + 草稿数` 的图形状。调度器对满足条件（带静态草稿、需采样、仅差 `1` 位且本步未排 Prefill）的请求自动补齐为 `1 + 草稿数` 并预留采样空间（若补齐后超请求预算才暂缓本步接纳）。

## 混合模型与 1P1D 部署边界

**在 PD 混部（非分离）拓扑上强开 `RecomputeScheduler` 会直接启动报错；而在将有限机器拆成 PD 分离时，还须同步评估每侧卡数减半后的显存池容量与跨机并行门槛。**

- **混部与 P 节点规则**：无 `--kv-transfer-config` 或混部角色（非 `kv_producer` / `kv_consumer`）直接抛 `ValueError`；在 P 节点（`kv_producer`）误开不会报错，平台只打告警并把嵌套字典里的开关强制写回 `False`。
- **多缓存组与细粒度 TP 联动**：多状态组异构模型在 D 端抢占时须一次性释放全部缓存组（含线性注意力递推状态块）；若细粒度 TP 依赖图执行，启动校验会强制要求配齐 `PreemptOffloadConnector` 且卸载失败直接中止。

关于双机 16 卡 `GLM-5.3-Flash`（默认混部禁开、硬拆 `1P1D` 退回 `EP8` 失去 **MC2**［昇腾通算融合专家算子］与跨 DP 同步跳过机会、以及 `67K` 长度抢占释放 `120–121` 块对照）的完整核算，请直接查阅[GLM-5.3-Flash 分册五：重算抢占与水位路由约束](glm-5-3-flash-pd-and-offload.md#重算抢占与水位路由在双机混合模型下的约束)。

## 是续块失败还是传输失败

D 在续写时耗尽空闲块，才会进入这里的抢占流程。只配置调度器而没有 `PreemptOffloadConnector` 时，普通路径会释放被抢占请求的 KV 并退回 P。若故障发生在从 P 拉取 KV 的阶段，`kv_load_failure_policy='recompute'` 控制的是 D 本地补算缺失块，见[传输失败处理](pd-disaggregation.md#抢占失败和超时怎么处理)。

看日志时，`[PD-RECOMPUTE]` 标识尝试抢占或退回 P。若先看到 `[D_NO_KV_TRANSFER_PARAMS]`，先核查代理是否把 KV 传输参数交给 D。缺少参数可能让 D 本地跑预填充，跳过跨 DP 同步时可能卡在 MoE 通信。多模态请求还要核对编码输入分配和重复输入记录。

## 哪个节点会启用重算调度器

在 P 端误开只会收到警告，代码随后关闭该选项。混部或没有配置 KV 传输时会抛出 `ValueError`。

| 症状 / 高频踩坑 | 真实根因与边界条件（`v0.34.0` 主基线） | 排查顺序与工程处置 |
| --- | --- | --- |
| **客户端回答中途截断但 `finish_reason="stop"`** | 客户端直连 D 节点，或前置网关未识别 `stop_reason="recomputed"`，把退回信号当成正常完结 | 确认请求经过支持 `recomputed` 重投的代理；检查响应帧中的 `stop_reason` |
| **多轮聊天或带 `system` 提示退回后回答串味/乱序** | 官方示例代理将已生成文本直接拼到 `messages[0]["content"]`，且按字符串重拼重新分词 | 生产环境改写代理续接逻辑：拼到当前轮末尾或改用 token 级续接，并评估工具调用兼容性 |
| **开了重算调度却没生效** | `batch_job_sched_config` 仍会在后面覆盖 `scheduler_cls`。启用重算调度时平台还会关闭滑窗有界回放 | 核对最终调度器类。v0.34.0 已移除 `profiling_chunk_config`，预填充切块另见[动态分块流水线](dynamic-chunked-pp.md) |
| **细粒度 TP 下显存一满请求直接 `FINISHED_ABORTED`** | `requires_graph` 成立时，保存失败不再退回 P 而是直接中止 | 为 D 端 `PreemptOffloadConnector` 预留足够主机内存预算，避免触及保存失败分支 |
| **在非 PD 混部节点启动抛 `ValueError`** | `recompute_scheduler_enable` 严格限定 PD 分离 D 节点（`kv_role="kv_consumer"`） | 混部节点保持关闭；P 节点亦不要配置（虽仅告警关闭，但应保持脚本干净） |
| **高压下同一请求被反复退回 P、尾延迟雪崩** | 示例代理 `while retry` 无重试次数上限 | 在生产代理增加最大退回次数保护，并配合主机卸载或扩充 D 节点 KV 预算 |

## 对照源码

### 怎么开与启动检查

仅在 D 节点配置。示例假设两端均为 TP1、DP1，请按实际拓扑填写。推荐写入嵌套 `scheduler_config`（顶层同名键仍兼容但已标弃用）[C6]。

```bash
--kv-transfer-config '{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_consumer","kv_connector_extra_config":{"prefill":{"tp_size":1,"dp_size":1},"decode":{"tp_size":1,"dp_size":1}}}' \
--additional-config '{"scheduler_config":{"recompute_scheduler_enable":true}}'
```

- **角色与依赖校验**：仅 `kv_role == "kv_consumer"` 替换为 `RecomputeScheduler` / `AsyncRecomputeScheduler`（与 DyntraLB 同开时组合成 4 类专用调度器），P 节点告警关闭并写回字典，混部抛 `ValueError`[C3][C4]；图模式依赖与对应校验见[C5][C11]，调度器覆写和滑窗降级见[C12]，传输参数告警与编码输入见[C13]。

### 源码位置与口径边界

- **三路分流、禁新与退回帧（`v0.34.0`）**：`RecomputeReqInfo`、`pending frees` 检查、`update_state_before_preempt` 异常捕获、细粒度 TP 中止分支、本步禁新条件与 `update_from_output` 发送 `stop_reason="recomputed"` 空结束帧见 `recompute_scheduler.py`[C1][C2][C14]，扩展自上游 `_preempt_request`[C8]。
- **示例代理重拼与设计动机**：`reassign_instances` 与 `stop_reason == "recomputed"` 无上限重试、文本拼接及 `max_tokens - chunks + retry_count` 见 `load_balance_proxy_server_example.py`[C7]。非流式按 `usage.completion_tokens` 累加；D 端窄预算与保存路径设计背景见 PR `#10742`[S9]；离线快照见[S10]。
- **口径与待核项**：`16` 条并发 / `3` 草稿 / `6,400` 位置与 `max_tokens=10` 帧数算例为教学设定[A]；`1,600` 步放大倍数与 `10 - 3 + 1 = 8` 由源码公式静态推出[D]；直连 D 截断误判与排后调度器静默覆写由代码控制流归纳[I]。待核：不同多轮聊天模板与工具调用场景下定制代理的精度一致性，须按目标业务与代理实现端到端实测。
