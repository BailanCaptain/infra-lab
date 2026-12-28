---
id: short-request-first
title: 短请求优先：等待顺序与长请求公平性
type: feature
legacyAnchors:
  放到-glm-双机钉住的代码里没有它: 落到-qwen3-与多步混部短请求怎样抢先两步出首字
  复杂异构实战对照glm-双机场景推演与版本边界: 落到-qwen3-与多步混部短请求怎样抢先两步出首字
  长短提示词同到时的三步排队推演glm-双机对照: 落到-qwen3-与多步混部短请求怎样抢先两步出首字
  常见误解: 启动互斥与退化告警核对
  生产边界与防坑速查表: 启动互斥与退化告警核对
summary: >-
  vllm-ascend 面向在线服务的等待队列策略：未开算的新请求按提示词长度分进短、长两道，每步用剩余预算优先接纳短请求，被抢占或已算过一部分的请求走最高优先级恢复车道，并支持用
  long_max_wait_ms 提升等待达标的长请求队头优先级；只替换 waiting 队列，不改调度预算与分块规则。
aliases:
  - ShortRequestFirst
  - SRF
  - 短请求优先
  - short_request_first_config
  - long_max_wait_ms
  - ShortRequestFirstAsyncScheduler
chapters:
  - '12'
order: 30
sources:
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/short_request_first.md#L1-L107'
  - 'raw:sha256-cd6d5be072a4baf52bfbdc4376dee148bcc45394d401fb1a45e4e6823f58196f.md#L1-L653'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/short_request_first_scheduler.py#L37-L115'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/short_request_first_scheduler.py#L148-L255'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/short_request_first_scheduler.py#L329-L384'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1726-L1744'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1049-L1085'
  - 'vllm-ascend@c09d3e20:vllm_ascend/core/scheduler_profiling_chunk.py#L94-L106'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L200-L215'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1477-L1498'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L2310-L2330'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_balance_schedule.py#L91-L176'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: continuous-batching
    kind: builds-on
    note: 连续批处理每步先续 running、余量再接 waiting；短请求优先替换 waiting 队列，把默认 FCFS 改为三车道取队
  - to: chunked-prefill
    kind: builds-on
    note: 选中之后这一步给它算多少由分块预填充决定；短请求优先只管挑选顺序
  - to: async-scheduling
    kind: builds-on
    note: 开启异步调度时平台自动切换为 ShortRequestFirstAsyncScheduler 保持输出占位协议
  - to: batch-job-aware-scheduler
    kind: alternative-to
    note: 另一种改等待队列接纳顺序的策略（短请求优先保在线短请求 TTFT，批作业感知调度保离线吞吐与降抢占）
  - to: batch-job-aware-scheduler
    kind: conflicts-with
    note: 两者在平台初始化校验中显式互斥，同开会直接抛出 ValueError 拒绝启动
contradicts: []
updated: '2026-12-12'
origin: gap
rawSources:
  - >-
    raw/sha256-cd6d5be072a4baf52bfbdc4376dee148bcc45394d401fb1a45e4e6823f58196f.md
  - >-
    raw/sha256-f65363a7b05ee61f3c551df2849c212485f2ca4291fc72275ba38a4c7ffbbe23.md
---

## 短请求排在长请求后面，只能干等吗？

先认识两个核心角色。**[调度器（Scheduler）](vllm-scheduler.md)**在每一步开头手里握着一份 **token 预算**（这一步全批最多算多少个位置）：它先给已经在跑的请求（`running`）续上进度，剩下的预算再分给已经到达、还没开算的等待请求（`waiting`）。新请求第一次上车要做 **Prefill**（预填充，把整段提示词算一遍），提示词越长，吃掉的预算越多。

**ShortRequestFirst（短请求优先，简称 SRF）是 `vllm-ascend` 提供的一种三车道等待队列。** 未开算的新请求按提示词 token 数分进「短」「长」两条车道，调度器用剩余预算接纳新请求时优先取短车道，短车道空了才轮到长车道；而被抢占过（显存块不够时从 `running` 踢回等待队列）或已算过一部分的请求另走「恢复车道」，永远最先被接纳。它只替换 `scheduler.waiting` 等待队列、**只改下一个接纳谁**，每步总预算、分块切法与 [KV cache](kv-cache.md)（键值缓存）物理块分配规则一行不动。

用一组教学示意数感受差异：设每步预算 `16` 个位置，当前没有在跑请求；等待队列按到达先后排着 A、B（各 `8` token 长提示词）与 C、D（各 `2` token 短提示词），短请求门槛设为 `2`：

```wiki-diagram
file: short-request-first
```

- **默认先到先服务（FCFS，First-Come, First-Served，[连续批处理](continuous-batching.md)默认策略）**：第 1 步先取 A、B 正好占满 `16` 格；C、D 共只需 `4` 格，却只能干等到第 2 步。
- **短请求优先（SRF）**：C、D 分进短车道，A、B 分进长车道。第 1 步先取 C、D 用掉 `4` 格，再取 A 用掉 `8` 格，余下 `4` 格借助 [Chunked Prefill（分块预填充）](chunked-prefill.md)先算 B 的前半段。
- **结果对比**：C、D 的首个输出词从第 2 步提前到第 1 步，A 不受影响，B 仅晚 1 步在第 2 步算完剩余 `4` 格。短请求优先负责决定先选谁，分块预填充负责把装不下的长提示词切段，两者分工清晰。

## 为什么需要它：长提示词挡在前面，短请求白等

单出口的 FCFS 队列极易出现**队头阻塞（head-of-line blocking）**：一条长提示词堵在队头，会把一整步甚至连续几步的预算全部吃光，排在后面的大批短请求哪怕只要几个位置也得陪着干等。在线对话场景里短请求往往占多数，用户体感最敏感的就是 **TTFT**（Time to First Token，首字时延）。

把上面 4 条请求拿到首个输出词的步数合计对照（示意）：

$$\bar{S}_{\text{FCFS}} = \frac{1 + 1 + 2 + 2}{4} = 1.5\text{ 步}, \qquad \bar{S}_{\text{SRF}} = \frac{1 + 2 + 1 + 1}{4} = 1.25\text{ 步}$$

| 调度策略（A、B 各 `8` 词；C、D 各 `2` 词示意） | 各条首字步数（A, B, C, D） | 合计步数 | 平均步数 | 变化说明 |
| --- | --- | --- | --- | --- |
| **先到先服务（FCFS）** | `1, 1, 2, 2` | **6 步** | **1.50 步** | C、D 被长请求挡到第 2 步 |
| **短请求优先（SRF）** | `1, 2, 1, 1` | **5 步** | **1.25 步** | C、D 各早 1 步，B 晚 1 步 |

代价也清清楚楚：**它不凭空多造预算，只是把排队等待从短请求挪给长请求。** 由此带来四条必知边界：

- **不开等待提升时，持续涌入的短请求可能让长请求长期排队。** 只有配置正的 `long_max_wait_ms` 才能把等够的长队头提权到短车道之前，但提权只改候选次序，不保证端到端延迟上限。
- **提示词短不等于整条请求活少。** 到达时看不到未来会生成多长回答，短问题照样可能吐出长文，因此它改善的是 Prefill 排队，不等同于预知总作业长度的“最短作业优先”。
- **余量充足时它什么也不改。** 如果一步能把全部等待请求装完，分不分级结果完全一致；只有预算、并发上限或空闲 KV 块紧张时它才起作用。
- **评估必须分桶看长、短尾延迟。** 只盯全局平均 TTFT，会掩盖长请求的尾部排队恶化。

## 怎么排：三条车道，按固定次序取

**入队时先判是否属于恢复类，不属于恢复类才按提示词长度分短、长车道。** 只要提示词长度不超过 `threshold`（默认 `256` token）就进短车道，超过则进长车道；每条车道内部维持先到先服务。先从总览图看清「解开队头阻塞」「四级挑队次序」与「三条工程护栏」：

```wiki-diagram
file: short-request-first-fig-hol-unblock
```

1. **恢复车道永远最先取。** 满足「被抢占过（`PREEMPTED`）」「已算过一部分（`num_computed_tokens > 0`）」「已输出过 token（`num_output_tokens > 0`）」任一条件的请求无条件进恢复车道，哪怕提示词很长也不回长车道。这避免一条被抢占的长请求每次重排都被新来的短请求压下去、陷入反复抢占死循环。
2. **长车道队头等待提权（`long_max_wait_ms`）。** 默认值 `0` 表示严格短优先（`恢复 → 短 → 长`）。设为正毫秒数后，若长车道队头从入队起等待时长 $t_{\text{wait}} \ge \text{long\_max\_wait\_ms}$ 且短车道非空，该队头提权插到短车道之前（次序变为 `恢复 → 等够的长队头 → 短 → 长`）：

$$t_{\text{wait}} = t_{\text{sched}} - t_{\text{enqueue}}, \qquad \text{提权} \iff t_{\text{wait}} \ge \text{long\_max\_wait\_ms}$$

| 调度检查时刻（示意：`long_max_wait_ms = 2,000 ms`，A 于 `1,000 ms` 入队） | 已等待时长 | 判定结果 |
| --- | --- | --- |
| 第 1 次检查（`2,400 ms`） | $2{,}400 - 1{,}000 = \mathbf{1{,}400\text{ ms}}$ | $< 2{,}000\text{ ms}$，照常先取短车道 |
| 第 2 次检查（`3,100 ms`） | $3{,}100 - 1{,}000 = \mathbf{2{,}100\text{ ms}}$ | $\ge 2{,}000\text{ ms}$，提权先取 A |

3. **退化警告与“看取一致”护栏。** 如果连续 `3` 次出现长请求提权插到等待短请求前面，引擎打印一次警告（仅提醒不自动改参），提示特性正退化为“长请求优先”；有进出时每 `5` 秒最多打印一行三车道统计日志。此外，调度器“先看队头（`peek`）→ 再取走（`pop`）”两步之间等待时长可能刚好跨过门槛，因此队列在 `peek` 时钉住选中的车道，`pop` 沿用同一车道防止看取错位：

```wiki-diagram
file: short-request-first-flow
```

## 细节：它管不到什么，以及两个门槛怎么定

- **只管 `waiting`，管不到 `running`。** 调度器每步先续 `running` 再扫等待队列；长提示词一旦进入 `running`（哪怕刚算完第一段），后续每步都先于所有等待请求拿预算。若要限制单条长请求一步最多拿走多少位置，需靠分块预填充的单条上限（见[切点与单条上限](chunked-prefill.md#细节切点单条上限和关掉分块)）。
- **关掉分块预填充时，装不下的长请求会直接截停本步接纳。** 余量不足以装下整条长提示词时，调度器直接结束本步接纳，等待下一步。
- **挂起队列与 `running` 条数上限排在三条车道之前。** 在 `v0.30.0` 中，等待[结构化输出](structured-output.md)语法编译、等待跨机 KV 传输等被挂起的请求留在上游 `skipped_waiting` 队列里，优先级高于三条车道；自 `v0.32.0rc+` 起上游改为 `kv_holding_waiting`，仅已持有 KV 块（`_holds_kv_blocks()`）或正在异步加载 KV 的请求绕过 `waiting` 优先调度，尚未计算任何 token（`num_computed_tokens == 0`）的新结构化输出请求仍留在 `waiting` 三车道内。`running` 条数已满时，连恢复车道也进不去。
- **混合模型按块对齐切分时，长请求更易因取整得 0 暂缓。** 带线性注意力的混合模型在 `align` 模式下会把切分终点向下对齐到块边界；短请求先占走一部分余量后，剩余预算若不足一整块，长请求本步取整得 0 就会令等待循环提前结束。
- **如何定 `threshold` 与 `long_max_wait_ms`**：官方建议把 `threshold` 放在「短请求主簇」与「长请求长尾」之间的空档（切忌盲取中位数或贴近最大值；无流量分布模型时可先取 **P70–P85**（70%–85% 分位数）起步，再照真实直方图微调）；`long_max_wait_ms` 定位为公平性闸门，先设 `0` 测出长请求正常排队 P90/P95，再在正常尾部与业务最大容忍等待之间取值——若反复触发提权退化警告，应先调大 `threshold`。

## 落到 Qwen3 与多步混部：短请求怎样抢先两步出首字

落到 `v0.30.0` 主基线的标准 `Qwen3-8B` 在线服务场景（每步预算 `8,192` token，默认开启分块预填充与异步调度，未开投机解码）：假设当前已有 `12` 条请求在 Decode（每步各占 `1` 格，合计 `12` 格），此时一条 `20,000` token 的长文档请求与一条 `32` token 的短问答请求同时到达等待队列（默认门槛 `threshold = 256`）：

$$T_{\text{SRF},1} = 12 + 32 + \min(20{,}000,\; 8{,}192 - 44) = 8{,}192, \qquad T_{\text{SRF},3} = 13 + 3{,}673 = 3{,}686$$

| 步数 | 默认先到先服务（FCFS）占位组成 | 短请求优先（SRF，`threshold = 256`）占位组成 |
| --- | --- | --- |
| **第 1 步** | `12 + 8,180 = 8,192`（长文占满全部余量） | `12 + 32 + 8,148 = 8,192`（**短请求本步末即出首字**） |
| **第 2 步** | `12 + 8,180 = 8,192`（长文已在 `running` 先拿预算） | `13 + 8,179 = 8,192`（13 条 Decode 占 13，长文续算 `8,179`，累计 `16,327`） |
| **第 3 步** | `12 + 3,640 + 32 = 3,684`（**短请求第 3 步末才出首字**） | `13 + 3,673 = 3,686`（长文照样第 3 步算完，一步未晚） |

短请求足足提前两步拿到首字，而长文仍在第 3 步结束、一步未晚——这两步全是在第 1 步赢来的，因为 FCFS 下一旦长文进了 `running`，第 2 步就会先于等待队列拿走预算。

但必须提醒：**步数提前不等于毫秒级单算短请求。** SRF 下短请求的第 1 步仍和长文的前 `8,148` 词拼在同一个 `8,192` 词的大混合步里一起算，它的真实 TTFT 是这一整步的耗时，而不是单独算 `32` 个词的耗时。在双机多卡异构混合模型（如 GLM-5.3-Flash 叠加 **MTP**（多词预测）`1+3` 投机解码）下，每条 Decode 占 `4` 格、抢占重算代价更高，完整三步推演明细已归档至 [GLM-5.3-Flash 分册三：短请求优先三步排队对照](glm-5-3-flash-kv-and-mtp.md#混合模型批调度偏差与-kv-量化重定块推演)。

## 启动互斥与退化告警核对

| 边界项 / 常见配置项 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **与批作业感知调度器同开** | 同时启用 `short_request_first_config` 与 `batch_job_sched_config` | 平台校验直接抛 `ValueError` 拒绝启动；在线低 TTFT 选 SRF，离线批吞吐选 Batch-Job-Aware，二选一 |
| **用在非 FCFS 策略或 PD 分离（预填充与解码分离）Decode 节点** | `scheduler_config.policy != "fcfs"` 或 `kv_role == "kv_consumer"`（PD 分离的解码节点） | 启动直接抛 `ValueError`；SRF 仅面向 FCFS 与承担 Prefill 的节点 |
| **配置子键拼错或传入负数** | `v0.30.0` 采用 **Pydantic**（Python 配置校验库）`extra="forbid"`，且校验 `threshold >= 0`、`long_max_wait_ms >= 0` | 多写键或负值直接报校验错，不再静默走默认；核对 `enabled / threshold / long_max_wait_ms` 三键拼写 |
| **叠加动态分块流水线（CPP）+ 异步** | `v0.30.0` 下 SRF 与 `profiling_chunk_config` 异步同开要求 MRV2 | MRV1 下直接抛 `ValueError`；切至 MRV2 或关闭其一 |
| **反复出现退化警告却未调参** | 连续 `3` 次长队头提权插在等待短请求前，触发 `AGED_LONG_WARNING_STREAK = 3` 告警 | 日志提醒已退化为“长请求优先”但不会自动改参；应按真实提示词直方图调大 `threshold` 或调宽 `long_max_wait_ms` |

## 对照源码

### 怎么开与开销边界

通过 `--additional-config '{"scheduler_config": {"short_request_first_config": {"enabled": true, "threshold": 256, "long_max_wait_ms": 2000}}}'` 启用（写在 `additional_config` 顶层仍兼容但会打印弃用警告）[S1][C6]。同步路径由 `patch_balance_schedule.py` 内的 `BalanceScheduler.__init__` 安装三车道队列[C12]，异步路径由平台将 `scheduler_cls` 切到 `ShortRequestFirstAsyncScheduler` 在构造末尾替换 `self.waiting`[C5][C7]。官方指南明确建议：若流量提示词长度大体均匀，或业务要求严格先来后到公平性，不应开启该特性[S1]。

### 源码位置

- **三车道队列、提权与护栏**：`ShortRequestFirstRequestQueue`、`is_recovery_request`、`install_short_request_first_waiting_queue`、`AGED_LONG_WARNING_STREAK = 3` 告警与 `ShortRequestFirstAsyncScheduler` 全部位于 `short_request_first_scheduler.py`[C3][C4][C5]；同步路径在 `BalanceScheduler.__init__` 安装三车道队列见 `patch_balance_schedule.py`[C12]。
- **配置校验与平台互斥**：Pydantic `ShortRequestFirstConfig` 定义于 `ascend_config.py`[C6]；平台对 FCFS、`batch_job_sched_config`、`kv_consumer` 及 `profiling_chunk_config` 的互斥校验见 `platform.py`[C7]，同步 CPP 安装点见 `scheduler_profiling_chunk.py`[C8]。
- **上游队列契约与抢占退回**：上游 `Scheduler` 初始化 `waiting` / `skipped_waiting`、抢占插回队头 `_preempt_request` 及挂起队列优先选择 `_select_waiting_queue_for_scheduling` 见 `scheduler.py`[C9][C10]；离线核验底稿见快照[S2]。
- **数值推导与待核边界**：`16` 格示例、`2,000 ms` 提权时刻与 `Qwen3-8B` `20,000 + 32` 词三步对照均为教学设定与规则严格推导[A][D]；不同提示词分布下开启 SRF 前后长、短请求各自的 P95/P99 TTFT 实测表现仍须真机压测确认[I][!]。
