---
id: batch-job-aware-scheduler
title: Batch-Job-Aware Scheduler：先给正在生成的请求留块，再按作业接新请求
type: feature
legacyAnchors:
  放到-glm-双机本部署没有它场景-m-里它会多问什么: 落到单组-qwen3-与多缓存组混合模型的估算边界
  复杂异构实战对照glm-双机场景-m-准入与多缓存组偏差: 落到单组-qwen3-与多缓存组混合模型的估算边界
  多缓存组混合模型下的准入估算偏差场景-m-对照: 落到单组-qwen3-与多缓存组混合模型的估算边界
  常见误解: 作业上限与调度器共存核对
  生产边界与防坑速查表: 作业上限与调度器共存核对
summary: >-
  vllm-ascend 面向离线批处理的调度器：接新请求前先估算 running 下一步的新增 KV 块需求并从空闲块扣留，用余额指导选单；waiting
  按请求 ID 中的作业标签分桶，用已自然结束请求的 EWMA 输出长度估计动态切换长/短作业优先（LPT / 短优先），桶内按 Best-Fit 选请求。
aliases:
  - Batch-Job-Aware Scheduler
  - 批作业感知调度器
  - 批作业感知调度
  - BatchJobAwareScheduler
  - BatchJobAwareRequestQueue
  - RunningBlockReserver
  - JobDecodeEstimator
  - batch_job_sched_config
  - job_name
  - EWMA
  - LPT 调度
  - Longest Processing Time first
  - 最长任务优先
chapters:
  - '12'
order: 40
sources:
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/batch_job_aware_scheduler.md#L1-L89'
  - 'raw:sha256-bb72568af59f87eff3e608fc6086a5eab677a5aaf04811b539162a69ca5b6049.md#L1-L1024'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/batch_job_aware_scheduler.py#L57-L173'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/batch_job_aware_scheduler.py#L191-L287'
  - 'vllm-ascend@c09d3e20:vllm_ascend/core/batch_job_aware_scheduler.py#L372-L541'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/core/batch_job_aware_scheduler.py#L556-L684'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1686-L1724'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1409-L1417'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1380-L1408'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L200-L215'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L2310-L2330'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: continuous-batching
    kind: builds-on
    note: 只替换连续批处理循环里的 waiting 队列，running 推进、token 预算与请求上限保持不变
  - to: paged-attention
    kind: builds-on
    note: 块预留器按物理 KV 块大小估算 running 下一步的新增跨块需求，避免空闲块被新请求耗尽引发抢占
  - to: chunked-prefill
    kind: builds-on
    note: 理解当前轮和下一轮的输入预算与切分估计
  - to: async-scheduling
    kind: builds-on
    note: 开启异步调度时切换为多继承的 BatchJobAwareAsyncScheduler，保持输出占位协议
  - to: short-request-first
    kind: alternative-to
    note: 另一种改 waiting 接纳顺序的调度器（批作业感知面向离线批处理吞吐，短请求优先面向在线低 TTFT）
  - to: short-request-first
    kind: conflicts-with
    note: 与 short_request_first_config 在平台初始化校验中显式互斥，同开启动即抛 ValueError
contradicts: []
updated: '2026-12-12'
origin: gap
rawSources:
  - >-
    raw/sha256-12b04055f0789082f8ee94e05542b97c0e2891c1a33877063f1757252ab660ed.md
  - >-
    raw/sha256-bb72568af59f87eff3e608fc6086a5eab677a5aaf04811b539162a69ca5b6049.md
---

## 一大批请求排着队，这一步该放几条新请求进来？

离线批处理往往一次性把成百上千条请求塞进等待队列，如果这一步把空闲显存块全分给新请求，下一步若有请求需要跨块而没有空闲块可借，就可能触发抢占重算。Batch-Job-Aware Scheduler（批作业感知调度器）是 `vllm-ascend` 专为此类离线批处理设计的等待队列调度器：在接纳新请求前，它先估算正在生成的请求（`running`）下一步还要借多少块 [KV cache](kv-cache.md)（键值缓存）物理块，把这部分从空闲块中扣留下来算出**软性选单预算**来指导接纳；至于先接哪条，则看请求属于哪个**作业（job）**（一次提交的一批同类任务，例如“给一万篇文章写摘要”，通过在请求 ID 里写作业标签标识）以及该作业以往输出有多长。

用一组教学示意数看清它与默认调度器的差别：设每块装 `4` 个位置，池子空闲 `6` 块。`running` 里的 A 本步正好把手里的块写满、下一步要借 `1` 块新块；B 手里还空 `1` 格、下一步不用借。批作业感知调度器先替它们留出这 `1` 块，加 `2` 块安全余量共扣下 `3` 块；剩余 `3` 块折合 `12` 个位置预算，只先放进 `10` 个位置的 X、让 `8` 个位置的 Y 暂留队等待空出足够块再接（注意 X 借走 `3` 块、下步 A 再借 `1` 块后仅剩 `2` 块不大于余量 `2`，Y 需待后续有请求释放块后才接）——对比下方不预留时把 X 和 Y 一并放进导致下一步借不到块、触发 **preemption（抢占，被迫把已算请求踢回等待队列并白白重算）**：

```wiki-diagram
file: batch-job-aware-scheduler
```

它与上游默认[调度器](vllm-scheduler.md)的差别只落在 `waiting` 接纳阶段：`running` 如何推进、每步 token 预算与并发条数上限全部沿用原逻辑（不过改变接纳次序会重组每步混批伙伴与浮点累加分组，高并发长生成下末位舍入仍可能与默认调度器分叉，需严格逐位复现时见[批不变性](batch-invariance.md)）。

## 为什么要先留块、再按作业分组？

离线批处理常一次性提交成百上千条请求，`waiting` 始终排满。默认先到先服务（FCFS）接新请求时只看当下池子够不够，不预留 `running` 下一步的跨块增长，极易一步把空闲块分光，紧接着下一步就触发抢占、白费整段 Prefill（预填充）算力。

预留宁可本步少放几条，也换取下一步少抢占；代价有三处：**接纳变保守**（池里会留出少量缓冲块）、**只向前看一步**（更远增长或超过预留上限时仍可能抢占）、以及**不防饿死**（官方文档明确只推荐用于离线批处理或不在乎单条排队的场景；在线低 TTFT 场景请改用[短请求优先](short-request-first.md)）。

按作业分组的原因同样直观：同一作业内各请求的输出长度高度相似（摘要作业常输出数百词，分类作业只吐一两个标签）。用该作业已结束请求的输出长度作线索：

- **显存宽裕时优先接输出长的作业（LPT，Longest Processing Time first，最长任务优先）**：让长任务尽早开工、短任务后续填空档，避免批处理末尾只剩寥寥几条长任务拖尾拉低吞吐；
- **显存紧张时反过来优先接输出短的作业**：短输出请求几步就跑完并迅速归还物理块，缓解池子压力。

## 预留怎么算：先把这一步走完，再看下一步要不要新块

留多少由块预留器 `RunningBlockReserver` 计算。它对每条 `running` 请求模拟两步：① 推算本步结束停在哪个位置（未算完提示词的取“剩余提示词”与“每步 token 上限”较小值；Decode 取 `1 + lookahead`，其中 `lookahead` 为[投机解码](speculative-decoding.md)每步预留候选数）；② 按同一规则推算下一步走几个位置；③ 看本步末最后一块还剩几格，超出空格的部分按块长 $B$ 向上取整即得下一步新块需求。

将所有 `running` 请求的新块需求汇总为 $R$，加上安全余量 $m$（默认 `2` 块）并受限于上限 $M$（默认 `8` 块）得到预留块数 $P$；空闲块 $F$ 减去 $P$ 再乘块长 $B$ 即本步**准入预算**：

$$P = \min(R + m,\; M), \qquad \text{Budget} = \max(0,\; (F - P) \times B)$$

| 预留与余额核算（示意：$B = 4,\; F = 6,\; m = 2,\; M = 8$） | 算式 | 结果 |
| --- | --- | --- |
| A 本步走完与下一步新块（块满、余 0 格） | $3 + 1 = 4$；$\lceil (1 - 0) \div 4 \rceil$ | **1 块** |
| B 本步走完与下一步新块（块内余 1 格） | $2 + 1 = 3$；下一步 1 位置装得进 | **0 块** |
| 需求 $R$ 与预留块数 $P$ | $R = 1 + 0 = 1$；$P = \min(1 + 2,\; 8)$ | **3 块** |
| 本步准入预算 | $(6 - 3) \times 4$ | **12 个位置**（不预留为 24） |

注意预留**不是把块提前借给 `running`**，那 3 块仍留在公共池里，也不构成单条请求提示词长度的硬截断上限——预算归零时停接新单，预算 `> 0` 时作为选单引导标尺（具体超预算放行规则见下文四步选单）；真正借块仍由 KV 缓存管理器按需完成；同一步里每新接一条请求，预留器把该请求的新增需求增量计入 $R$ 并扣减 $F$，直至预算归零即停止本步接纳。

## 先接谁：作业标签、EWMA 输出估计与三步准入

调度器用正则 `#job_name\[([^\[\]]+)\]#` 从请求 ID 中提取非空作业名（位置不限，不进入模型输入；未带标签统一归入默认作业 `__default__`），每个作业建独立桶按提示词长度分格，被抢占退回的请求也放回所属作业桶。

每个作业由 `JobDecodeEstimator` 维护输出长度估计：尚无样本时冷启动初值为 **`128`** token；每当有请求在引擎内因正常结束符或停止 token（`FINISHED_STOPPED`）自然完成时，第 1 个样本直接赋值，后续按**指数移动平均（EWMA，Exponentially Weighted Moving Average）**更新（$\alpha = 0.1$），记满 `10` 个样本后固定不再更新；触达长度上限截断或客户端主动取消的请求不记入样本：

$$\hat{L}_k = 0.1 \times L_k + 0.9 \times \hat{L}_{k-1}$$

| 作业输出长度估计更新（示意） | 算式 | 更新后估计值 |
| --- | --- | --- |
| 尚无自然结束样本 | 冷启动初值 | **128 token** |
| 第 1 条自然结束（输出 20 token） | 首样本直接赋值 | **20 token** |
| 第 2 条自然结束（输出 40 token） | $0.1 \times 40 + 0.9 \times 20$ | **22 token** |

分类排序时先对估计值取整（`int(ewma)` 向下取整），**严格大于 `32`**（默认 `short_decode_token_threshold`）算长作业，否则算短作业（故内部均值 `32.9` 取整为 `32` 仍算短作业，无样本的新作业初值 `128` 默认算长作业）。每步 `waiting` 接纳按四步流水线执行：

```wiki-diagram
file: batch-job-aware-scheduler-flow
```

1. **算准入预算（软性选单引导）**：预算为 `0` 直接返回空，结束本步接纳；预算 `> 0` 时进入下方选单。
2. **冷启动入队优先（独立于 EWMA 完成样本计数）**：作业桶由空转非空后**入队**的头 `3` 条请求标记为冷启动请求，只要预算 `> 0` 立刻优先接纳（不管提示词是否超过预算），加速产出自然结束样本；桶被取空后该入队计数清零（与 `JobDecodeEstimator` 统计的 `FINISHED_STOPPED` 历史完成样本数是两套独立计数）。
3. **按预算门槛排作业先后**：预算 **大于 `4,096` 位置**（默认 `low_available_tokens_threshold`）时长作业在前，否则短作业在前；长短两类共存时，各自类内均按估计值降序；仅剩一类时预算宽则降序、预算紧则升序。
4. **桶内 Best-Fit（最佳适配）选请求**：在排第一的作业桶里，挑提示词长度不超过预算的最长一条尽量用满额度；若全都超预算，则挑最短的一条（即使超过预算也照常放行）交给上游走常规截断与借块。

沿用首图的块预算，换一批待接请求（前提：摘要与分类两类作业桶均已度过各自头 `3` 条冷启动入队窗口，且各自已有自然结束样本更新出 EWMA 估计值，因此本轮跳过第 2 步冷启动直入常规作业排序；摘要作业估 `200` 为长作业、桶有 `9/15` 词；分类作业估 `8` 为短作业、桶有 `3/5` 词；`F = 6, R = 1, P = 3`），下图把前面的 EWMA 估计轨迹、`4,096` 阈值翻转与三轮 Best-Fit 挑请求合在同一视图里对照：

```wiki-diagram
file: batch-job-aware-fig-ewma-and-buckets
```

| 第几次问 | 空闲块 $F$ | 预留 $P$ | 准入预算 | 作业排序 | 挑中请求 |
| --- | --- | --- | --- | --- | --- |
| 1 | `6` | `3` | `12` | `12 <= 4096`，短作业在前 | 分类作业中 `<= 12` 最长条：`5` 词 |
| 2 | `4`（借 2 块） | `3`（新请求下一步不跨块） | `4` | 同上 | 分类作业中 `<= 4` 最长条：`3` 词 |
| 3 | `3`（借 1 块） | `3` | `0` | — | 返回无请求，停止接纳 |

可见只要排第一的作业桶非空，总能选出一条，后面的作业本轮不会被看到——这正是它“不防饿死”的直观体现。

## 四条易踩空的执行边界与多调度器覆盖链

把两级准入闸门、多调度器静默覆盖顺序和两类易踩空的边界合在同一张图里看清：

```wiki-diagram
file: batch-job-aware-scheduler-fig-override-priority
```

- **带[结构化输出](structured-output.md)的请求在 `v0.30.0` 会直接绕过本调度器（`v0.32.0rc+` 行为已收紧）。** 批作业感知调度器只替换 `self.waiting`；在 `v0.30.0` 下携带 JSON schema 等语法约束的请求一到达就进上游挂起队列 `skipped_waiting`，语法编译完成后直接从挂起队列排入 `running`，整条绕开预留、冷启动、作业排序与 Best-Fit（只有后来被抢占才会退回作业桶）。自 `v0.32.0rc+` 起上游改用 `kv_holding_waiting`，仅已持有 KV 块或正在异步加载 KV 的请求绕过 `waiting`，尚未计算任何 token（`num_computed_tokens == 0`）的新结构化输出请求会留在 `waiting` 作业桶中（详见文末版本切片）。
- **被抢占请求的 Best-Fit 仍按提示词长度比。** 被抢占退回作业桶的请求重新排入时，实际重算量包括提示词加已生成部分，比桶内索引的提示词长度更长。
- **多扩展调度器同开存在静默覆盖。** 除与[短请求优先](short-request-first.md)显式互斥抛 `ValueError` 外，与其他扩展调度器（[重算调度](recompute-scheduler.md)、[DyntraLB](dyntra-lb.md)（动态流量负载均衡调度）、[动态分块流水线](dynamic-chunked-pp.md)）同开时，平台按固定顺序依次写入 `scheduler_cls`——`batch_job_sched_config` 排在最末位，会静默覆盖前面已选好的调度器类。

## 落到单组 Qwen3 与多缓存组混合模型的估算边界

在 `v0.30.0` 主基线的标准单组模型 **`Qwen3-8B`**（全层统一物理块长 $B = 128$、每块 `18 MiB`）上，准入公式 $\text{Budget} = (F - P) \times 128$ 口径完全对齐物理池：

- 默认长/短作业翻转门槛 `low_available_tokens_threshold = 4,096` 恰好对应 $4{,}096 \div 128 = \mathbf{32\text{ 块}}$（即扣除预留块 $P$ 后，池中可用余量大于 `32` 块 / `576 MiB` 时走 LPT 长作业优先，不足或等于 `32` 块时自动翻转为短作业优先释放显存）。
- 同理，单条 `running` Decode 请求只要每步前进 `1` 格，每 `128` 步跨一次块，预留器可以精确预判下一轮有几条请求即将跨块。

但一旦换到**多缓存组异构混合模型**（例如同时含全注意力 / 稀疏 **MLA**（多头潜在注意力）、线性注意力 **KDA**（门控核增量线性注意力）与小块尾状态组的模型），不同缓存组每块装的 token 数差异巨大，而 `RunningBlockReserver` 只认调度器单一的 `block_size` $B$：把所有组的块需求压成一个 $B$ 去算 $(F - P) \times B$，既可能把大公倍块长下的预留退化成常量余量、导致永远长作业优先，又会把新请求真实的跨组物理块需求低估一两个数量级（仅影响第二阶段准入排序与 Best-Fit，交回上游真实借块时仍按各组真实需求逐组检查）。关于 `GLM-5.3-Flash` 五组缓存（`133,120` / `640` vs 实需 `1,523` 块）的完整失准推演，请直接看 [GLM-5.3-Flash 分册三：批作业感知调度器的多组失准](glm-5-3-flash-kv-and-mtp.md#混合模型批调度偏差与-kv-量化重定块推演)。

## 作业上限与调度器共存核对

| 边界项 / 常见配置项 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **把 `max_jobs` 设为 `0` 想取消上限** | 源码注释虽写 `0` 不限制且建桶处跳过 `0`，但 `JobDecodeEstimator` 统计上限检查 `len >= 0` 恒真 | 第 1 条请求自然结束即抛 `RuntimeError: Maximum number of jobs (0) exceeded`；设为足够大的正整数覆盖全生命周期作业种类数 |
| **长运行服务不断创建新 `job_name`** | `max_jobs`（默认 `20`）并非并发请求数上限，而是同时限制排队作业桶数与全生命周期累计统计过的作业数（统计表永不清理历史键） | 第 `max_jobs + 1` 个作业首次出现自然结束请求时不会排队而是直接抛 `RuntimeError`；按业务类目复用稳定作业名，不要把随机 UUID 塞进 `#job_name[...]#` |
| **在线服务开启导致长尾饥饿** | 排第一的作业桶非空时总能产出请求，后排作业可能长期得不到接纳 | 无防饿死机制；在线服务请改用[短请求优先](short-request-first.md) |
| **与 `short_request_first_config` 或其他调度器同开** | 与 SRF 同开显式互斥；与 `recompute` / `dyntra_lb` / `profiling_chunk` 同开静默覆盖 | 同开 SRF 启动抛 `ValueError`；与其他调度器同开会静默覆盖前者，检查启动日志确认实际生效调度器类 |
| **离线任务大量使用 JSON 结构化输出** | `v0.30.0` 下结构化输出请求直进上游 `skipped_waiting` 绕过作业桶；`v0.32.0rc+` 改为 `kv_holding_waiting` 后未开算新请求留在 `waiting` | `v0.30.0` 下基本无收益，升级 `v0.32.0rc+` 可纳入作业桶调度或按业务实测评估 |
| **子配置键拼错或传入非法范围** | `v0.30.0` 采用 **Pydantic**（Python 配置校验库）`extra="forbid"`；`max_jobs` / `reserve_margin_blocks` 须 `>= 0`，其余三项须 `> 0` | 拼错键或越界直接启动报错；核对 6 项字段名与取值范围 |

## 对照源码

### 怎么开与参数表

通过 `--additional-config '{"scheduler_config": {"batch_job_sched_config": {"enabled": true}}}'` 启用（写在 `additional_config` 顶层兼容但打弃用警告，两处同写以 `scheduler_config` 下为准）[S1][C7]；官方文档面向离线批处理（如 `run_batch` 在请求 ID 嵌入 `#job_name[...]#`）[S1]。六项默认参数为：`enabled=false`、`max_jobs=20`、`reserve_margin_blocks=2`、`reserve_max_blocks=8`、`low_available_tokens_threshold=4096`、`short_decode_token_threshold=32`[C7]。

### 源码位置

- **作业解析、EWMA 估计与块预留**：`JobNameParser`（正则 `#job_name\[([^\[\]]+)\]#` 与 `__default__` 回退）与 `JobDecodeEstimator`（初值 `128`、$\alpha = 0.1$、最多 `10` 样本、仅 `FINISHED_STOPPED` 计入、`int(ewma)` 截断分类）位于 `batch_job_aware_scheduler.py`[C3]；`RunningBlockReserver` 逐条模拟两步跨块需求与增量缓存见同文件[C4]。
- **作业桶准入、冷启动与异步多继承**：`BatchJobAwareRequestQueue`（头 `3` 条冷启动、预算翻转、桶内 Best-Fit）与 `BatchJobAwareScheduler` / `BatchJobAwareAsyncScheduler` 位于 `batch_job_aware_scheduler.py`[C5][C6]。
- **配置校验、平台覆盖顺序与上游挂起队列**：Pydantic `BatchJobSchedConfig` 见 `ascend_config.py`[C7]；平台互斥与最末静默覆盖顺序见 `platform.py`[C9]；上游 `skipped_waiting` 挂起优先选择见 `scheduler.py`[C11]；离线核验底稿见快照[S2]。
- **数值推导与待核边界**：`B = 4, F = 6` 示例、摘要/分类三轮挑选表与 `Qwen3-8B` `4,096 ÷ 128 = 32` 块翻转线均为教学设定与源码公式严格推导[A][D]；`m / M` 与阈值调优带来的实际抢占减少量与批处理总吞吐收益须在真实离线负载上压测确认[I][!]。
