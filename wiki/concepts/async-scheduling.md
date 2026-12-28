---
id: async-scheduling
title: Async scheduling：趁卡在算，先把下一步排好
type: feature
legacyAnchors:
  复杂异构实战对照glm-双机-r1-占位账与-dbo-边界: 昇腾执行链与多机-ep-的-dbo-边界
  固定-glm-双机能直接照官方-dbo-命令开吗: 昇腾执行链与多机-ep-的-dbo-边界
  落到-glm-双机r1-每一步的占位账: 昇腾执行链与多机-ep-的-dbo-边界
  跨机-ep-的-dbo-边界与-mtp-异步占位账: 昇腾执行链与多机-ep-的-dbo-边界
  昇腾跨机部署能直接照上游-dbo-命令开吗: 昇腾执行链与多机-ep-的-dbo-边界
  带-3-个-mtp-候选时r1-每一步怎样记占位与销账: 昇腾执行链与多机-ep-的-dbo-边界
  怎么开: 常用部署配方复制即跑
  常见误解: 联动覆写与启动冲突核对
  生产边界与防坑速查表: 联动覆写与启动冲突核对
summary: >-
  异步调度让 CPU 在 NPU 算这一步时提前排好下一步：调度器用输出占位记录尚未回传的 token，Worker
  在设备侧原地补齐真值，结果回传后再核销占位。讲清重叠收益、跨进程占位回填协议、投机解码乐观计数、抢占过期输出、自定义调度器异步版要求及 DBO 昇腾边界。
aliases:
  - 异步调度
  - Async Scheduling
  - AsyncScheduler
  - num_output_placeholders
  - async_scheduling
  - async_scheduling_depth
  - 输出占位
  - Dual Batch Overlap
  - DBO
  - 双批次重叠
  - microbatch
chapters:
  - '12'
order: 20
sources:
  - 'vllm@ced6857a:docs/design/dbo.md#L1-L88'
  - 'vllm@ced6857a:vllm/config/scheduler.py#L190-L220'
  - 'vllm@ced6857a:vllm/config/vllm.py#L589-L605'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L630-L710'
  - 'vllm@ced6857a:vllm/v1/core/sched/async_scheduler.py#L12-L68'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1477-L1535'
  - 'vllm@ced6857a:vllm/v1/worker/gpu_model_runner.py#L1550-L1580'
  - 'vllm@ced6857a:vllm/v1/worker/gpu_model_runner.py#L1790-L1850'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L276-L291'
  - 'vllm@62d4bc3c:vllm/v1/worker/dp_utils.py#L79-L96'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1236-L1240'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1075-L1085'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1386-L1407'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1846-L1900'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/acl_graph.py#L291-L308'
  - 'vllm@ced6857a:vllm/config/vllm.py#L1400-L1515'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/dynamic_chunk_pipeline_parallel.md#L1-L40'
  - 'vllm@65ada0c4:vllm/v1/core/sched/scheduler.py#L3087-L3095'
  - 'vllm@65ada0c4:vllm/v1/engine/core.py#L775-L805'
  - 'vllm@65ada0c4:vllm/v1/engine/core.py#L846-L868'
  - 'vllm@65ada0c4:vllm/v1/structured_output/__init__.py#L473-L494'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: continuous-batching
    kind: builds-on
    note: 异步调度是在连续批处理逐迭代排步循环之上叠加的输出占位与在途批次队列机制
  - to: speculative-decoding
    kind: builds-on
    note: 候选被拒后已算进度如何回退；异步下先按全接受排步、结果回来再修正
contradicts: []
updated: '2026-12-12'
origin: direct
---

## 卡在算这一步时，CPU 能不能先把下一步排好？

大模型的回答是一个 token 接一个 token 生成的，引擎每推进一圈叫一**步（step）**。每一步天然分两半：CPU 上的[调度器（Scheduler）](vllm-scheduler.md)先决定本步让哪些请求上、各算几个位置、借哪些 [KV cache](kv-cache.md)（键值缓存）物理块；NPU 再按计划跑前向并采出新 token。前向算完，CPU 还要收结果、判停、排下一步、发给各个 Worker 进程（每卡一个、驱动 NPU 的工作进程）并组装下一批输入表。

同步执行时，这些准备工序串在两步前向之间，NPU 每算完一步就得停下来等 CPU。开启 **Async scheduling（异步调度）** 后，CPU 趁 NPU 正在执行第 $k$ 步前向，不再等待第 $k$ 步的采样结果回传，而是提前把第 $k+1$ 步的调度计划排好并下发到门口，NPU 算完立刻无缝衔接下一步：

```wiki-diagram
file: async-scheduling
```

图里设 CPU 一段杂活占 1 格、NPU 算一步占 3 格（示意），连走 3 步：同步执行步间空等 2 次共耗 13 格；异步执行把 CPU 排步藏进前向耗时里，只耗 11 格。

必须先说清一条底线：**提前的只是计划，不是前向计算。** 第 $k+1$ 步的前向仍要吃第 $k$ 步采出的 token 当输入，因此 NPU 上依然是算完一步再算下一步。CPU 排第 $k+1$ 步时并不知道新 token 具体是哪个词，只知道“会产出 1 个”。如何在不知道具体词编号的前提下把位置数计准、把真值接上，就是本页的核心机制。

## 为什么需要它：Decode 一步很短，CPU 杂活就显眼了

[Prefill](prefill.md)（预填充）阶段一步算几百到数千个位置，前向耗时较长，CPU 排步占比小。到了 Decode（逐词解码）阶段，每条请求每步只算 1 个（或带投机时的几个）位置，设备前向缩到毫秒级；尤其在常见禁睿频 `2.4 GHz` ARM 宿主机上（见[Ascend 910B3 真机基线](../sources/ascend-910b3-measured-baseline.md)），CPU 收结果、判停、排步、跨进程发计划与备输入表的开销极易暴露成步间气泡。按上图示意格数拉长到 200 步：

$$\text{Util}_{\text{sync}}(S) = \frac{3S}{1 + 3S + (S - 1) + 1}, \qquad \text{Util}_{\text{async}}(S) = \frac{3S}{1 + 3S + 1}$$

| 调度方式与步数（示意格数） | 总格数或 NPU 忙碌比例算式 | 结果 |
| --- | --- | --- |
| 同步 3 步（步间各空等 1 格） | $1 + 3 \times 3 + 2 \times 1 + 1$ | **13 格** |
| 异步 3 步 | $1 + 3 \times 3 + 1$ | **11 格** |
| 同步 200 步的 NPU 忙碌比例 | $600 \div (1 + 600 + 199 + 1)$ | **约 74.9%** |
| 异步 200 步的 NPU 忙碌比例 | $600 \div (1 + 600 + 1)$ | **约 99.7%** |

这一收益成立的前提是 CPU 杂活不比 NPU 单步更长；若主机侧反成瓶颈，异步仍能压缩气泡但无法彻底隐藏等待（注：上表基于 `1:3` 示意格数推演，异步调度开关前后的真实端到端加速比暂无本站 `910B3` 真机对照实测）。它的代价来自“结果还在路上就排了下一步”：引擎需在 `batch_queue` 中多压在途批次（`v0.30.0` 下 [流水线并行（PP）](pipeline-parallel.md) `PP = 1` 的 **MRV1** 第一代运行器上限为 `2` 批，**MRV2** 第二代运行器为 `pp_size + 1` 批；上游 `main` 进一步引入 `async_scheduling_depth` 泛化为 `pp_size + async_scheduling_depth - 1`），进度统计须引入输出占位与乐观纠正，且结构化输出、抢占清缓存与整图同步仍存在依赖边界。五个常混淆的重叠概念分工如下：

| 机制名称 | 重叠的对象 |
| --- | --- |
| **Async scheduling（异步调度）** | CPU 排下一步计划，与 NPU 执行当前步前向 |
| **批次队列（`batch_queue`）** | 容纳多批在途工作的队列容器；异步调度与 PP 共同依托它 |
| **结果异步拷贝（D2H 拷贝流）** | 在独立拷贝流上把采样结果从设备拷回主机，与后续计算重叠 |
| **[PP（流水线并行）](pipeline-parallel.md)** | 把模型按层切段放在不同卡上，各段并行处理不同微批 |
| **DBO（双批次重叠，Dual Batch Overlap）** | 把单步批次拆成两半微批，让一份的专家通信与另一份的计算重叠 |

## 结果还没回来，下一步怎么排：先记输出占位

调度器每步给请求排几个位置，用的是同一道减法（见[调度器](vllm-scheduler.md#调度器怎样排一步还差几个--截断--借块--记账)）：应算减已算，且“已算”在排完本步时就立刻往前推。

对普通 Decode 请求（不带投机解码），设请求已知 8 个 token、第 $k$ 步刚排出去还在卡上算。此时已算已推进到 8，但第 $k$ 步产出的第 9 个词尚未回传，已知仍是 8。若直接算 $8 - 8 = 0$，调度器就会误以为这条请求无活可干。上游异步调度器 `AsyncScheduler` 在请求上多记一个整数——**输出占位（`num_output_placeholders`）**：每排完一步会产出 token 的计算，就记上“本步会产出 1 个，只是还没回来”：

$$\Delta_{\text{new}} = N_{\text{known}} + N_{\text{placeholder}} - N_{\text{computed}}$$

| 时刻（示意，无投机解码） | 已知 | 输出占位 | 已算 | 下一步动作 |
| --- | --- | --- | --- | --- |
| 排第 $k+1$ 步前（第 $k$ 步在卡上） | 8 | 1 | 8 | $8 + 1 - 8 = 1$，照常排 1 个位置 |
| 排完第 $k+1$ 步 | 8 | 2 | 9 | 两批在途，批次队列满，等第 $k$ 步结果 |
| 第 $k$ 步采样结果回传 | 9 | 1 | 9 | 已知 +1、占位 −1，接着排第 $k+2$ 步 |

输出占位还顺带守护三条边界：
1. **前缀缓存按两阶段上限只登记已确认满块（排除在途占位）**：开启 [Prefix caching](prefix-caching.md) 时，只有在有效进度凑满整块（默认块长 `128` 词/块）后才会登记进前缀索引，且两个阶段采用不同上限——在 `allocate_slots` 分配期，上限压在 `min(total_computed_tokens + num_new_tokens, request.num_tokens)`（仅限已确定非占位 token）；待异步结果回传更新进度后，登记上限按 `num_computed_tokens - num_output_placeholders` 计算（上表第 3 行为 `9 - 1 = 8`），在途占位位置绝不会提前暴露给其他请求复用。
2. **分段预填充中间块不记占位**：[Chunked Prefill](chunked-prefill.md) 的中间分块不产出新词，只有最后一段才加 1 个占位。
3. **逼近生成上限时不盲目多排**：若在途那一步即使只产出保底 1 词也已触及最大输出长度，调度器直接跳过该请求，避免白算。

下面这张三轨硬件比例甘特图直观对比同步 13 格与异步 11 格，标出主机预排记占位、卡上补真值与 D2H 拷贝流核销占位的精确重叠：

```wiki-diagram
file: async-scheduling-fig-overlap-placeholder
```

## 真 token 怎样到卡上：Worker 在卡上补值

调度计划里只传了“数量占位”，NPU 跑第 $k+1$ 步却必须拿到真实 token 编号。Worker 侧的运行器（如昇腾 [NPUModelRunner](npu-model-runner.md)）让真值全程留在设备显存里接力，不绕道 CPU：

- **主机侧写 `-1` 占位，设备侧原地覆写真值**：主机输入表先把新词槽位填成 `-1`；上一轮采样结果留在设备端缓冲 `prev_sampled_token_ids` 里，准备下一步输入时直接在卡上把真值抄进对应位置（带投机解码时草稿候选同样留在卡上直抄）。
- **独立拷贝流异步回传（D2H，Device-to-Host）**：采样本身仍在主计算流紧接前向执行，只是采样结果另走专用拷贝流 `async_output_copy_stream` 异步拷回主机内存并记录完成事件；[EngineCore](vllm-engine-core.md) 在下一圈 `pop` 最老批次并等待该事件收齐结果、核销占位并推送前端。异步改变的是“何时等待”，并未省掉回传本身。

下面这张双栏协议时序图把[请求调用链](request-call-chain.md#七站分在三种进程里)（引擎内部第 2 站调度至第 7 站回传）拆成左右两栏：右栏沿 `EngineCore`、`Worker 主线程`、`NPU 主计算流` 与 `D2H 异步拷贝流` 四条生命线展开非阻塞提交、卡上补值与占位核销闭环；左栏除汇总上述普通 Decode 占位计数外，还把紧接后两节将逐一拆开的**投机解码乐观两步扣减（`K=2/A=1`）**、**抢占过期输出分流（`num_stale_output_tokens` / `drop_stale_output`）**、**结构化输出推迟采样**与 **`ACLGraph FULL` 当前流同步（`ENPU`/`EAGLE` 豁免）**集中列成速查边界，初读先抓主线、细节随后文对照即可：

```wiki-diagram
file: async-scheduling-flow
```

## 带投机解码时：先按候选全被接受排，回来再改

叠加[投机解码](speculative-decoding.md)（每轮猜 $K$ 个候选）后，排第 $k+1$ 步时第 $k$ 步究竟接受了几个还没回来，调度器与 Worker 统一先按**全部接受**乐观推进（实际产出 `1..K+1` 个有效词），结果回来再修正：

- **调度器侧分两步扣减**：排步时输出占位按**本步实际送验草稿数** $K_{\text{sched}}$ 加上 $1 + K_{\text{sched}}$，而为下一轮草稿填入的 `-1` 占位槽数则取**下一步计划草稿数** $K_{\text{next}}$（固定 $K$ 时 $K_{\text{sched}} = K_{\text{next}} = K$；动态变长投机下两者可不同）。待先前某轮（当初送验 $K_{\text{prev}}$ 个候选）结果回传后，先按被拒候选数 $K_{\text{prev}} - A$ 把“已算进度”和“输出占位”各减一次，再按实际收到的有效词数 $1 + A$ 把输出占位再减一次，两次扣减之和严格等于该回传步当初预增的 $1 + K_{\text{prev}}$，动态变长下仍各自成对销账：

   $$\Delta_{\text{cancel}} = (K_{\text{prev}} - A) + (1 + A) = 1 + K_{\text{prev}} = \Delta_{\text{add}}(\text{step } k)$$

| 统计时刻（示意：$K = 2$，本轮接受 $A = 1$ 个） | 算式 | 变化结果 |
| --- | --- | --- |
| 排步时加输出占位 | $1 + 2$ | **+3 个**（1 确定 + 2 候选） |
| 回传后先减被拒数 | $2 - 1$ | **−1 个**（已算同步退回 1 格） |
| 再减实际收到有效词数 | $1 + 1$ | **−2 个**（1 接受候选 + 1 新词） |
| 合计扣减 | $1 + 2$ | **−3 个**（与预增占位严格平衡） |

- **Worker 侧卡上先改**：第 $k+1$ 步执行前，Worker 直接用留在卡上的上轮真实有效词数纠正设备端已算进度，把位置回退到正确槽位原地覆盖被拒 KV。仅当所用注意力后端需要 CPU 长度（`_needs_seq_lens_cpu_sync`）时，才等待异步拷贝事件调 `_correct_optimistic_seq_lens_cpu` 同步修正主机长度。

## 在途的结果怎样收尾：抢占、结构化输出与图回放

计划已经发出去、结果还在路上，碰上四类运行期边界必须单独兜底：

- **抢占与强制清空前缀缓存的过期输出分流。** 抢占运行中请求时，调度器把在途 token 数转记进 `num_stale_output_tokens` 并把 `num_output_placeholders` 清零。普通抢占（`drop_stale_output=False`）下，旧在途结果回传后仍正常交付前端以避免扰动投机解码接受率，但因标记为过期（`is_stale=True`）绝不改动已重置的占位与已算计数；若是**强制清空前缀缓存（`reset_prefix_cache`）或带未完成 KV 移交的抢占（`drop_stale_output=True`）**，同一步恢复会重算对应位置，引擎直接丢弃这些过期输出，杜绝乱序拼接。普通判停与中止的在途收尾见[请求收尾](request-teardown.md#异步调度下判停的时候下一步已经排好了)。
- **[结构化输出](structured-output.md)推迟采样。** 按 JSON 等语法约束屏蔽非法 token 时，下一步的掩码依赖上一步的真实输出词。异步下引擎照常提前提交前向计算，但发现 `pending_structured_output_tokens=True` 时把采样步骤推迟到上一步结果回传并更新语法状态之后（详见[思考阶段、异步调度与收尾](structured-output.md#思考阶段异步调度与收尾有什么不同)）。
- **[ACLGraph](acl-graph.md) 整图回放当前流同步。** 在 `v0.30.0` MRV1 路径下，非 **EAGLE**（特征层轻量草稿头）草稿且未开启 **ENPU**（昇腾扩展图优化）的 `FULL` 整图回放前，会调用 `torch.npu.current_stream().synchronize()` 等待当前流先前任务完成，防止主机侧原地覆写正在读取的持久输入缓冲。该同步仅作用于当前流，而非整卡全局阻塞。
- **自动联动关闭的两项特性。** 开启异步调度后，若并行配置未显式指定 `disable_nccl_for_dp_synchronization`，上游会自动将其置为 `True`（DP > 1 的 MoE 场景会在启动日志提示）；若同时开启投机解码，还会自动置 `disable_cascade_attn = True` 关闭级联注意力以规避兼容问题。

### 异步调度 × MTP 拒绝 × 文法掩码的暴露等待账

当**异步调度、投机解码（MTP）与结构化输出**三者叠加时，NPU 提前跑完前向后是否会白白空等 CPU 填表，由一条简洁的暴露等待公式决定（若上一步 D2H 回传或文法推进让填表相对本步前向起步延后了 $d$，一并计入起点偏移）：

$$T_{\text{exposed}} = \max(0,\; d + t_{\text{mask}} - t_{\text{fwd}})$$

其中 $t_{\text{fwd}}$ 是当前步 NPU 前向计算耗时，$t_{\text{mask}}$ 是 CPU 为本批受约束请求推进文法并填完 bitmask 的耗时，$d \ge 0$ 是等待上一步结果回传造成的掩码起步延迟（同步就绪时 $d = 0$）。设单步解码前向 $t_{\text{fwd}} = 6.0\text{ ms}$（教学示意），三种工况的差距立见高下：

| 叠加组合（示意：$t_{\text{fwd}} = 6.0\text{ ms}$） | CPU 填表与草稿处置动作 | 耗时设定 | 暴露空等 $T_{\text{exposed}}$ |
| --- | --- | ---: | ---: |
| 异步 + 文法约束（无 MTP，立即起填） | `1` 行 / 请求，单次填表 | $d = 0,\; t_{\text{mask}} = 1.5\text{ ms}$ | **`0.0 ms`**（掩码完全藏进前向窗） |
| 异步 + MTP（$K=3$）+ 文法约束 | $K + 1 = 4$ 行 / 请求（逐草稿临时推进、填表再回滚） | $d = 0,\; t_{\text{mask}} = 9.0\text{ ms}$ | **`3.0 ms`**（NPU 算完后被迫干等整批采样） |
| 上一步回传延迟起步（或含 `-1` 占位草稿） | 填完首个 `-1` 占位行后其余草稿行补全 `1`；`v0.30/v0.32` 由调度侧 `validate_tokens` 截断非法草稿，**`v0.34/main` 改为保留草稿槽位并交由设备端拒绝采样统一处置** | $d = 5.0\text{ ms},\; t_{\text{mask}} = 1.5\text{ ms}$ | **`0.5 ms`**（$\max(0, 5.0 + 1.5 - 6.0)$） |

可见，异步调度并非在结构化输出下“完全失效”，而是把原本串行的主机掩码开销压进 $t_{\text{fwd}}$ 掩体里；一旦起步延迟 $d$ 或 MTP 草稿宽度 $K$ 与高并发把 $d + t_{\text{mask}}$ 推过 $t_{\text{fwd}}$，超出的那段主机延迟就会直接暴露成整批步间气泡（详见[结构化输出与异步调度边界](structured-output.md#异步调度批内有受约束占位时推迟整批采样)）。

## 换了调度器的特性，为什么必须备异步版？

上游只在未自定义 `scheduler_cls` 时才按 `async_scheduling` 自动选用 `AsyncScheduler`。一旦扩展特性指定了继承普通同步 `Scheduler` 的子类、却没实现输出占位协议，连续 Decode 请求就会因为“已知 − 已算 = 0”失去提前排步重叠（启动时日志会打印性能退化警告）。

因此 `vllm-ascend` 的扩展调度器均按同步、异步成对提供，由平台层按 `async_scheduling` 开关自动切换：

- **[Recompute Scheduler](recompute-scheduler.md)**（重算调度）、**[ShortRequestFirst](short-request-first.md)**（短请求优先）、**[BatchJobAwareScheduler](batch-job-aware-scheduler.md)**（批作业感知调度）与 **[DyntraLB](dyntra-lb.md)**（动态流量负载均衡调度）均配套独立异步子类。
- **[动态分块流水线（CPP，`profiling_chunk_config`）](dynamic-chunked-pp.md)** 在 `v0.30.0` 下叠加异步调度时强制要求开启 **MRV2**（`VLLM_USE_V2_MODEL_RUNNER=1`）并分派 `ProfilingChunkAsyncScheduler`（MRV1 下启动直接抛 `ValueError`；`v0.34.0+` 已移除 CPP）。
- 若调度逻辑本身依赖草稿置信度，异步重叠还会改变“本轮用了哪一轮置信度”，[DSpark 双缓冲分工](dspark.md#cpu-已经排下一步新的置信度还没回来怎么办)演示了如何把 CPU 定总预算与设备分请求长度跨轮解耦。

## 把一批拆成两半，能否让通信和计算同时进行：DBO

**Dual Batch Overlap（DBO，双批次重叠）把单步输入拆成两个微批（microbatch），让微批 A 等待[专家并行（EP）](expert-parallel.md)通信时，设备先算微批 B 的注意力或专家矩阵乘。** 它针对的是**同一步内**的计算与通信重叠，和异步调度重叠**跨步**的 CPU/NPU 完全是两根正交轴。

在多数据并行（**DP**）组共同参与跨机 EP 通信时，所有 DP 组必须就“本步拆不拆微批”达成全局一致：各组先检查本地未补齐 token 数是否达到门槛（默认 Decode 门槛 `32`、Prefill 门槛 `512`，按 `>=` 判断，具体走哪条门槛由 `uniform_decode` 判定），再对齐全局最大宽度并从正中切开——**只要任意一组未达门槛，或切开后后半微批不含真实 token，所有 DP 组一起取消本步微批**：

```wiki-diagram
file: async-scheduling-fig-dbo-split
```

| 两组实际 token 数（示意，共同对齐宽 96、中点 48 切分） | 本地均达到 32 门槛？ | 按中点 48 切分后两半真实 token | 这一步是否拆微批 |
| --- | --- | --- | --- |
| `64` 与 `96` | 是 | 组 1：`48 + 16`；组 2：`48 + 48`（不足补齐） | **拆微批**（仍须满足其余后端条件） |
| `32` 与 `96` | 是 | 组 1：`32 + 0`（后半无真实 token） | **全组取消微批** |
| `16` 与 `96` | 组 1 未达标 | 不进入共同拆分 | **全组取消微批** |

## 昇腾执行链与多机 EP 的 DBO 边界

落到 `v0.30.0` 主基线的标准昇腾部署（`Qwen3-8B` 单卡或 `Qwen3-30B-A3B` 多卡 **MoE** 混合专家模型）上，把握两条核心事实：

- **常规推理异步调度默认自动生效。** 对标准生成模型（非 pooling 嵌入模型、投机方法受支持、未禁用草稿批次补齐且多进程执行器支持），不传参数即自动开启异步调度：`Qwen3-8B` 纯 Decode 下单条请求输出占位稳定在 `1` 与 `2` 之间交替，每步由卡上 `prev_sampled_token_ids` 无缝接力真值。
- **上游 DBO 在昇腾平台初始化时会被强制关闭。** 上游 DBO 面向 GPU 的 **DeepEP** 后端；`vllm-ascend` 在平台校验阶段会把 `--enable-dbo` 强行重置为 `False`、`ubatch_size` 重置为 `0` 并打印警告，不能靠传 `--enable-dbo` 在 NPU 上换取通信重叠。昇腾多卡 MoE 的计算通信重叠应走原生 **MC2**（矩阵计算与集合通信融合算子）路径（见[专家并行 MC2 与 AllGather](expert-parallel.md#mc2-还是-allgather)）。
- **异构混合模型（GLM-5.3-Flash 双机 `1+3` MTP）占位核销**：双机 `DP2 / TP8 / EP16` 下两个 `EngineCore` 各转各的 2 批队列、R1 每步占位 `+4` 与被拒 `2` 个候选时的两步扣减图谱（`12 - 2 = 10`、`8 - 2 - 2 = 4`）已完整归档至 [GLM-5.3-Flash 分册三：异步调度占位核销](glm-5-3-flash-kv-and-mtp.md#mtp-自回归草拟异步占位销账与多词流式收尾)。

## 常用部署配方（复制即跑）

异步调度由 `SchedulerConfig.async_scheduling`（默认 `None` 自动判定，命令行对应 `--async-scheduling` / `--no-async-scheduling`）控制：对非 pooling 生成模型，只要投机方法受支持（`Eagle`、`MTP`、`NgramGPU`、`draft_model`、`dspark`）、未禁用草稿批次补齐且执行器支持异步，不传参数就会自动启用；若显式传 `--async-scheduling` 却撞上不兼容选项则会直接启动报错。下面两条独立命令可直接复制运行（实际部署请替换为真实模型路径），上线前可用[推理工作台](#/tools)一键校验跨版本互斥边界，或对照[昇腾附加配置体系](ascend-config-system.md)查阅完整开关约束。

**配方 A：单卡 `Qwen3-8B` 默认自动异步调度（生产推荐基线）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-8B \
    --gpu-memory-utilization 0.85 \
    --max-model-len 32768
```

- **为什么这样配**：不额外传 `--async-scheduling` 即走 `None` 自动判定路径，启动日志出现 `Asynchronous scheduling is enabled.` 即表示生效；同时保持 `VLLM_LOGGING_LEVEL=INFO` 避免 `DEBUG` 热路径拖慢主机调度。若线上怀疑占位或回填异常需要对比排查，可加 `--no-async-scheduling` 做同负载 A/B 对照。

**配方 B：`v0.30.0` 两段流水线叠加 MRV2 异步调度（解锁 `pp_size + 1` 在途队列）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1
export VLLM_USE_V2_MODEL_RUNNER=1
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-8B \
    --pipeline-parallel-size 2 \
    --gpu-memory-utilization 0.85 \
    --max-model-len 32768
```

- **为什么这样配**：在 `v0.30.0` 下，MRV1 对 `PP > 1` 仅保留 `pp_size` 批在途，切至 MRV2 后 `max_concurrent_batches` 扩为 `pp_size + 1`（`3` 批）且同时满足 `v0.30.0` CPP（`profiling_chunk_config`）与异步调度并存的前置要求；`v0.32.0rc+` 已默认启用 MRV2，`v0.34.0+` 已物理移除 MRV1。

## 联动覆写与启动冲突核对

上线前可用[推理工作台](#/tools)核查冲突，并对照下表与[昇腾附加配置体系](ascend-config-system.md)确认隐式覆写与互斥项：

| 场景与现象分类 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **静默退化 · 自定义同步调度器丢失异步重叠** | 显式传入继承普通 `Scheduler` 的自定义类（未实现输出占位） | 启动打印性能降级警告，Decode 步退回等结果才排下一步；确认选用配套 `*AsyncScheduler` |
| **静默覆写 · 在昇腾传入 `--enable-dbo`** | 昇腾平台不支持上游 DeepEP DBO 路径 | 日志打印 `Parameter is currently ignored on Ascend. parameter=enable_dbo, action: resetting to False.`；NPU 请改用原生 MC2 融合算子 |
| **静默联动 · 投机解码或 DP MoE 自动关闭关联开关** | 同开异步 + 投机解码，或同开异步 + DP MoE 且未显式设同步项 | 自动置 `disable_cascade_attn = True` 及 `disable_nccl_for_dp_synchronization = True`；属预期保护而非故障 |
| **静默关闭 · Pooling 嵌入模型不启用异步** | `runner_type="pooling"` 在默认 `None` 自动分支下关闭异步 | 源码注释明确当前异步实现对 pooling 不利，勿强行覆盖 |
| **运行期同步 · FULL 图回放当前流等待与抢占清缓存** | MRV1 非 EAGLE 草稿且未开 ENPU 的 `FULL` 图回放；或 `reset_prefix_cache` 抢占 | 前者每步回放前执行 `current_stream().synchronize()`；后者按 `drop_stale_output=True` 丢弃在途旧词防乱序 |
| **启动期硬拦截 · `profiling_chunk_config`（CPP）叠加异步** | `v0.30.0` 下 CPP + 异步调度要求开启 MRV2（`VLLM_USE_V2_MODEL_RUNNER=1`） | 在 MRV1 下直接抛 `ValueError`；切至 MRV2 或显式传 `--no-async-scheduling`（`v0.34.0+` 已移除 CPP） |
| **启动期硬拦截 · 显式 `--async-scheduling` 撞上不兼容投机或关补齐** | 启用 CPU `ngram` 或 `disable_padded_drafter_batch=True` 时显式强制开异步 | 启动直接抛 `ValueError` 退出（默认 `None` 自动分支则告警后优雅降级为关闭异步） |

## 对照源码

### 源码位置

本页锚定 `v0.30.0` 主基线（`vllm@ced6857a` + `vllm-ascend@c09d3e20`），`v0.32.0rc`、`v0.34.0` 与 `main` 的四版本演进（含 MRV2 切轨、CPP 移除与 `main` 新增 `async_scheduling_depth`）见上方版本切片：

- **自动判定、并发批数与联动关停**：`SchedulerConfig.async_scheduling` 入口见 `scheduler.py`（来源 2），自动判定与显式 `ValueError` 守卫以及联动关闭 `disable_nccl_for_dp_synchronization`、`disable_cascade_attn` 见 `vllm.py`[C16]；并发批数 `VllmConfig.max_concurrent_batches`（MRV1 `PP=1` 为 `2`，MRV2 为 `pp_size + 1`）见 `vllm.py`[C3]，大于 `1` 时由 `EngineCore.step_with_batch_queue`（`core.py`，来源 4）驱动批次队列。
- **输出占位、过期输出与设备补值**：`AsyncScheduler`（`async_scheduler.py`）维护占位加减（含 `assert request.num_output_placeholders >= 0`）与前缀缓存登记上界[C5]；`Scheduler._preempt_request`（`scheduler.py`）维护 `num_stale_output_tokens` 与 `drop_stale_output` 分流[C6]；上游 `_prepare_input_ids` 与 `correct_spec_decode_token_counts`（`gpu_model_runner.py`，来源 7–8）负责设备端补值与乐观长度纠正。
- **昇腾 Worker、整图同步与 DBO/CPP 拦截**：`NPUModelRunner` 的 `prev_sampled_token_ids`、`_correct_optimistic_seq_lens_cpu` 与 `async_output_copy_stream` 位于 `model_runner_v1.py`[C14]；`ACLGraphWrapper` 的 `FULL` 当前流 `synchronize()` 见 `acl_graph.py`（来源 15）；平台层 `enable_dbo=False` 重置、CPP 强检 MRV2 与异步调度器分派见 `platform.py`（来源 11–13），跨 DP 微批切分校验见 `dp_utils.py`（来源 10）；上游 DBO 设计与昇腾 CPP 文档见[S1][S17]。
- **异步 × MTP × 文法掩码路径（`vllm@65ada0c4`）**：`Scheduler` 保留草稿槽位并交由设备端拒绝采样处置非法草稿（替代 `v0.30/v0.32` 调度侧 `validate_tokens` 截断）见 `scheduler.py`[C18]，`EngineCore` 延迟采样与 grammar bitmask 合并下发见 `core.py`[C19][C20]，先填首个 `-1` 占位行再对其余草稿行补全 `1` 见 `structured_output/__init__.py`[C21]。
- **数值推导与待核边界**：`13 / 11` 格、`74.9% / 99.7%` 忙碌比、`K = 2, A = 1` 销账表、$T_{\text{exposed}} = \max(0, d + t_{\text{mask}} - t_{\text{fwd}})$（$t_{\text{fwd}} = 6.0\text{ ms}$ 三档示意，含 $d=5.0, t_{\text{mask}}=1.5 \implies 0.5\text{ ms}$）与 `64/96` DBO 微批切分均为教学假设与规则严格推导[A][D]；开启异步调度前后的真实 TTFT、TPOT 与 `FULL` 图当前流同步耗时暂无本站 `910B3` 真机实测，须在目标昇腾环境按同负载实测对照[I][!]。
