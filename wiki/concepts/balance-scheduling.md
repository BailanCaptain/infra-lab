---
id: balance-scheduling
title: Balance Scheduling：一组顶满，各组一起停收新请求
type: feature
legacyAnchors:
  放到-glm-双机本部署没开开了会怎样: 什么时候它不起作用单组dense-模型与只数条数
  复杂异构实战对照glm-双机部署下的表现与边界: 什么时候它不起作用单组dense-模型与只数条数
  异构双机-dp2-对照场景-m-闸门判定与宽度对齐边界: 什么时候它不起作用单组dense-模型与只数条数
  双机-dp2-场景推演gloo-互报闸门上限与步宽对齐边界: 什么时候它不起作用单组dense-模型与只数条数
  常见误解: 配置约束与互斥边界核对
  生产边界与防坑速查表: 配置约束与互斥边界核对
summary: >-
  Balance Scheduling 是 vllm-ascend 给多 DP 组 MoE 混部部署加的一道全局准入闸门：每步末尾各组经 CPU Gloo All-Gather 互报在算条数，只要任一组顶到上限，下一步全体暂停接纳排队请求。本文基于 v0.30.0 主基线拆解防滚雪球原理、主循环挂载防死锁原因、只数条数的步宽盲区，以及自 v0.33.0/v0.34.0 起的弃用演进。
aliases:
  - Balance Scheduling
  - 均衡调度
  - DP 均衡调度
  - 共同闸门
  - 统一准入
  - running 条数同步
  - BalanceScheduler
  - enable_balance_scheduling
  - balance_gather
  - BalanceDPEngineCoreProc
  - VLLM_ASCEND_BALANCE_SCHEDULING
chapters:
  - '12'
order: 60
sources:
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_balance_schedule.py#L85-L170'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_balance_schedule.py#L392-L412'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_balance_schedule.py#L840-L895'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_engine_core.py#L20-L46'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1035-L1105'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L730-L740'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1625-L1675'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L120-L130'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L858-L875'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L2005-L2020'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L2180-L2275'
  - 'vllm@ced6857a:vllm/config/parallel.py#L682-L695'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/balance_schedule_refactor.md#L26-L45'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/balance_schedule_refactor.md#L176-L240'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/balance_schedule_refactor.md#L328-L355'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: data-parallel
    kind: builds-on
    note: 理解多 DP 组 MoE 为何每一步必须同步推进，以及空闲组如何陪跑
  - to: collective-communication
    kind: builds-on
    note: 各 DP 组每步末尾通过 CPU Gloo All-Gather 交换在算条数，形成全局一致的准入共识
  - to: dp-request-routing
    kind: builds-on
    note: 前端路由只看估算条数且快照滞后，留下某组率先顶满的缺口，本特性在组内准入侧补上全局闸门
  - to: dyntra-lb
    kind: alternative-to
    note: DyntraLB 改按各组 KV 缓存块数均衡，仅面向 PD 分离的解码节点，与本特性互斥且优先级更高
  - to: recompute-scheduler
    kind: conflicts-with
    note: Balance Scheduling 仅支持 PD 混部，RecomputeScheduler 仅允许在 PD 分离解码节点启用，部署形态互斥
  - to: profiling-chunk-config
    kind: conflicts-with
    note: v0.30.0 主基线下与动态分块流水线（profiling_chunk_config）互斥，同开会在配置校验时抛 ValueError
contradicts: []
updated: '2026-12-12'
origin: gap
---

## Balance Scheduling 是什么？

在多数据并行（DP）组的混合专家（MoE）混部部署中，一旦某组率先塞满请求，其余轻载组继续放新请求进门反而会把整步通信拖得更慢。Balance Scheduling（均衡调度）为此在组内调度入口加了一道全局准入闸门：每一步末尾，所有 DP 组互相汇报自己正在计算的请求条数；只要其中有一组顶到并发请求上限，下一步**所有组**都暂停从排队队列里接纳新请求，只把手里已经在跑的请求继续往前算。它既不跨组搬运请求，也不改变前端把新请求派到哪一组。

先说清几个前置词。[数据并行（DP，Data Parallel）](data-parallel.md)把并发请求分给多组卡并行服务，每组各有一个调度器（`Scheduler`），决定本步算哪些请求。稠密模型（如 `Qwen3-8B`）每组放完整权重，各组可完全独立推进；[混合专家模型（MoE，Mixture of Experts）](moe.md)（如 `Qwen3-30B-A3B`）若开启跨组专家并行（EP），路由专家分散在所有组的卡上，单个 DP 组并不是完整模型副本。每个调度器管两条队列：**running**（已在计算的请求）与 **waiting**（已入组、尚未开算的排队请求）。每组同时在算的请求数有上限（`max_num_seqs`），`running` 满了就不准再接 `waiting`（见[请求数上限](vllm-scheduler.md#为什么按-token-设预算还要另设请求数上限)）。

看一个最小例子（数为示意）：两个 DP 组，每组上限都是 `4` 条。本步结束时，`DP0` 正跑着 `A、B、C、D` 四条已经顶满，`waiting` 里还排着 `E、F`；`DP1` 只跑着 `G、H` 两条，空出两个位置，`waiting` 里排着 `I、J`。

- **不开 Balance Scheduling**：下一步 `DP1` 照常把 `I、J` 放进 `running` 填满空位；`DP0` 已满，`E、F` 继续干等。
- **打开以后**：两组先互报在算条数，各自拿到同一张计数表 `[4, 2]`。表里最大值 `4` 等于上限 `4`，于是下一步**两组一起停收**，`I、J` 也留在原地等待。两组照常继续推进已有的 `A–D` 和 `G、H`；`DP1` 空着的两个名额不会拿来接 `DP0` 那边的 `E、F`。等 `DP0` 算完 `1` 条、最大值降到 `3`，闸门才抬起。

```wiki-diagram
file: balance-scheduling
```

## 为什么需要它：快的组要在通信点上等慢的组

**跨组 MoE 部署中，所有 DP 组每一步都要齐步进出专家通信，谁最慢谁就决定整步耗时；Balance Scheduling 要防的，是负载已经偏斜时轻载组继续放新请求进来，把跨组差距越拉越大。**

当 MoE 模型开启跨组专家并行时，路由专家分散在全部组的 NPU 上，任何一组算到 MoE 层都离不开其余组同时到场；每一步前向开始前，各组还要按最宽那组统一选路（在图模式、`ALLGATHER` 或 `MC2` 等满足补齐条件时各组步宽还会统一拉齐；逐算子 eager `ALLTOALL` 路径下允许各组保留不等步宽，见[MoE 模型里，两组为什么不能各跑各的](data-parallel.md#moe-模型里两组为什么不能各跑各的)）。

另一方面，新请求由前端路由进某一组后终生不迁移，KV cache（键值缓存）也留在该组池中（见[请求怎样派进某一组](data-parallel.md#请求怎样派进某一组)）。一旦某组请求扎堆顶满 `running`，就容易演变成滚雪球失衡：

- 顶满那组同一步混着预填充（prefill）与解码（decode），单步耗时明显变慢；
- 其余组若继续利用空位接纳新请求，新请求进门先做长提示词预填充，经跨组步宽对齐（见[宽度先按自己补，再按对面补](concurrent-requests.md#进入第-4-站之前宽度先按自己补再按对面补)）反过来又把本就顶满的组拖慢，导致顶满组手里的请求迟迟排不空，差距越滚越大。

前端路由明明按负载打分选最空的组，为何还是会出现一组率先顶满？因为前端只看得见请求条数与组级 KV 占比、不知道每条请求要生成多久，且协调器快照存在约 `100 ms` 加单步耗时的滞后（详见 [DP 请求路由](dp-request-routing.md)）：两组原本都是 `4` 条，若 `DP1` 的短请求几步就跑完腾空，而 `DP0` 的长请求一直占着坑，在快照刷新前的窗口里新流量仍可能继续落入 `DP0` 排队。

Balance Scheduling 的对策非常克制：只要有一组顶满，所有组先一起暂停接纳新请求，给顶满组留出排空窗口，不让差距继续放大。正因如此，当总并发远低于「组数 × 每组上限」（上例为 $2 \times 4 = 8$）时闸门几乎不触发；它专门针对高并发接近满载的多 DP 组混部。

代价同样清晰：落闸期间，其余组的空位闲置，排队的请求要多等几步，首字等待时间（TTFT）变长；它也不会主动把各组条数“拉平”。把它与相邻两种负载均衡机制放一起对比：

| 机制 | 作用时机与决策内容 | 决策依据 |
| --- | --- | --- |
| [DP 请求路由](dp-request-routing.md) | 请求进门时决定派往哪一个 DP 组 | 本前端在途数、各组排队/在算条数与组级 KV 占用率 |
| **Balance Scheduling** | 组内调度每步决定是否暂停接纳 `waiting` | 上一步末尾各组 `running` 条数的全局最大值 |
| [DyntraLB](dyntra-lb.md) | PD 分离（预填充与解码拆池独立部署）解码（D）节点动态节流在跑请求 | 各组请求实际占用的 KV cache 块数（而非条数） |

## 怎么做：每步互报条数，最满的一组顶到上限就一起停收

**每一步末尾，所有 DP 组做一次集合通信全收集（All-Gather）交换各自的 `running` 条数，每组拿到完全相同的一张计数表；下一步调度器准备从 `waiting` 放人之前，先检查表里最大值是否等于上限，等于就直接停收。**

[All-Gather（全收集）](collective-communication.md#all-gather)让每个参与者交出一份数据，结束后人人拿到全部成员拼齐的结果。这里每组只交一个整数（本组 `running` 长度），所以各组得到的计数表一字不差，各自执行同一条判断自然得出完全一致的结论——不需要中心节点下发命令，这就叫「统一准入」。

换一个四组示意例子手算一遍（每组上限缩成 `8` 便于心算，线上通常更大）：当前四组 `running` 条数分别为 `[8, 3, 5, 2]`：

| 判定项（4 组、每组上限 8，示意） | 算式 | 结果与闸门动作 |
| --- | --- | --- |
| 本步计数表最大值 | $\max(8,\, 3,\, 5,\, 2) = 8$ | 等于上限 `8` → **四组全部停收 `waiting`** |
| 其余三组被迫空置的名额 | $(8 - 3) + (8 - 5) + (8 - 2)$ | **14 个名额**本步留空 |
| 下一步若 `DP0` 算完 1 条 | $\max(7,\, 3,\, 5,\, 2) = 7 < 8$ | 小于上限 → **闸门抬起，各组恢复本地准入** |

两点细节不可混淆：第一，判据看的是**最大值**而非平均值，只要任一组顶满就全体落闸，哪怕另三组合计还空着 `14` 个名额；第二，只有真顶满才落闸，最大值是 `7`（差 `1` 条）就不会落闸（架构设计文档亦明确否决了“临时把各组上限改为当前最大值来让落后组追平”的方案，只要没顶满上限，各组照常独立准入）。由于每组 `running` 不会超过上限，`== max_num_running_reqs` 与达到上限等价。

闸门抬起后，空位也不会一口气塞满：每组照旧执行原有的本地准入检查——当前步 token 预算是否还有余量、本组 `running` 是否未满、KV cache 块是否够用、调度器是否未暂停且本轮未发生抢占（抢占指因显存不足暂时让在跑请求退回等待队列）。Balance Scheduling 只是在这套本地检查之上多加一道全局闸门，绝不替代它们。

## 闸门插在哪一步，互报为什么不放进调度器

**闸门插在调度器接纳 `waiting` 的循环里，紧跟在「本组 `running` 满没满」那道检查之后；而互报挂在引擎主循环每圈必经的「全局还有没有活」判断之后，确保没有请求、只在陪跑的空闲组也会到场，避免集合通信死锁。**

每个 DP 组有一个引擎核心进程（`EngineCore`），按步循环运转：收取新请求、调度并执行前向、检查全局是否还有未完成请求。调度器在「调度」阶段先为 `running` 里的在跑请求分配本步 token 预算，再用剩余预算从 `waiting` 逐条取新请求。每取一条之前，上游原本就检查「本组 `running` 是否已满」；Balance Scheduling 紧接着多问一句「计数表最大值是否等于上限」，等于就直接跳出接纳循环。因此它只拦截 `waiting`，已在 `running` 中的请求每一步照常计算。

需要注意时序：本步调度所用的计数表，是**上一步末尾**交换来的快照；本步执行期间新抵达的新请求先暂存在引擎输入队列（ZMQ buffer），要到下一圈开头才被收进 `waiting`，各组本步的变化也到本步末尾才再交换一次。

**为什么互报不能写进调度器里？** `All-Gather` 集合通信要求全体 DP 组成员同时到场，少一个就会永久阻塞死锁。但在 MoE 开数据并行时，手上没有任何请求的空闲组**根本不进入调度器**——只要全局还有活，它直接拿占位假批（`dummy batch`）陪跑前向（见[空闲的组由谁叫起来陪跑](data-parallel.md#空闲的组由谁叫起来陪跑陪跑时算什么)）。如果把 `All-Gather` 放进调度器，空闲组跳过调度器后就会让忙组永远卡死。

因此实现把互报挂在引擎主循环的 `_has_global_unfinished_reqs` 之后：无论真算还是陪跑，每个 DP 组每一圈必定走到这里。虽然上游原版的全局完成检查默认每 `16` 步（且第 `1` 步必查，由 `dp_sync_interval` 控制）才真正做一次跨组归约，但 Balance Scheduling 挂在它后面的 CPU **Gloo**（PyTorch 内置的跨进程/跨机 CPU 集合通信后端）`All-Gather` 每一步都会执行一次。

```wiki-diagram
file: balance-scheduling-fig-gate-vs-width
```

## 什么时候它不起作用：单组、dense 模型与只数条数

**只有一个 DP 组时它什么也不做；稠密（dense）模型不会触发跨组引擎进程因此静默不生效；即使生效，它也只数请求条数，看不见每条请求有多长、步宽被拉宽了多少。**

- **只有单个 DP 组（`DP = 1`）。** 没有其他组可互报，交换步骤不执行，计数表始终保持初值 `0`；上限至少为 `1`，`0` 永远触不到上限，开关打开与关闭表现完全一致。
- **稠密模型（dense，无 MoE 专家层）。** 稠密模型的各 DP 组之间无需每步同步专家，上游把每组按独立引擎拉起，不会实例化 `DPEngineCoreProc`。在 `v0.30.0` 主基线中，平台仅在开关开启时条件替换 `DPEngineCoreProc` 为 `BalanceDPEngineCoreProc`，因此稠密模型即使开启也不会启动报错，而是静默不生效。
- **只数条数的步宽盲区。** 两组都只跑几条请求，单步计算量仍可能天差地别：提示词长度、[前缀缓存](prefix-caching.md)命中率、已积累 KV 历史长度、投机草稿接受数与专家路由分布，计数表里全都没有。

用一组通用两 DP 组示意数字看清这个盲区（每组并发上限 `max_num_seqs = 32`）：此刻 `DP0` 有 `4` 条在解码（`4` 个 token）且排队里刚到一条 `4,096` token 的长提示词请求，`DP1` 有 `3` 条在解码（`3` 个 token）。

$$\max(4,\, 3) = 4 < 32 \quad \Longrightarrow \quad \text{闸门不落，DP0 照常接纳长预填充}$$

因为 `4` 离上限 `32` 很远，闸门不会落下；在 Atlas A2 `ALLGATHER` 路线或图模式等触发步宽对齐的条件下，`DP0` 接纳该请求后本步宽度飙升至 $4 + 4{,}096 = 4{,}100$ token，而 `DP1` 只有 `3` 个真实 token，却被迫按跨组对齐规则强行补齐到 `4,100` token，同时双双退出录好的计算图（graph mode）、退回逐算子执行（eager；若在 A3 上未命中补齐条件且走逐算子 eager `ALLTOALL`，两组的步宽仍可保持不等，但快组依旧要在通信屏障等慢组）。这是按 token 宽度产生的对齐与拖尾浪费，只数请求条数的 Balance Scheduling 管不到它。若失衡主要来自长上下文导致的 KV 显存压力，PD 分离解码端可改用按 KV 块数衡量的 [DyntraLB](dyntra-lb.md)（两者互斥）。

> **延伸对照（双机 16 卡历史混合部署）**：固定双机 `2×Atlas 800 A2`（`TP8 / DP2 / EP16`）下 `GLM-5.3-Flash` 配方默认关闭本特性，以及假设开启后在上限 `32`、场景 M（`12` vs `7`）下不落闸与步宽对齐的对照推演，统一归档于 [GLM-5.3-Flash 分册四：双机 TP8/DP2/EP16 组网、通信开销与并行耦合](glm-5-3-flash-parallel-comm.md#机内-tp8-与-dp2-协同kda-与稀疏-mla-切分差异场景-m-与空闲陪跑)。

## 配置约束与互斥边界核对

| 场景 / 常见配置项 | `v0.30.0` 主基线行为与限制 | 工程处置与核验要点 |
| --- | --- | --- |
| **沿用旧环境变量 `VLLM_ASCEND_BALANCE_SCHEDULING=1`** | 该环境变量在 `v0.30.0` 及后续版本已彻底删除，配了服务照常启动但闸门静默不开启 | 统一写入 `--additional-config '{"scheduler_config": {"enable_balance_scheduling": true}}'`（顶层键虽兼容但会打弃用告警） |
| **在 PD 分离的 P 或 D 节点开启** | 启动直接抛 `ValueError: enable_balance_scheduling only supports PD-mixed mode` | 仅限 PD 混部（预填充与解码同实例混跑，即未配 `kv_transfer_config` 或 `kv_role='kv_both'`）；PD 分离 D 节点请改用 [DyntraLB](dyntra-lb.md) |
| **与 `DyntraLB` 或 `profiling_chunk_config` 同开** | 启动配置校验直接抛 `ValueError` 互斥报错；引擎补丁层 `DyntraLB` 优先 | 三者择一启用；升级至 `v0.34.0+` 后 `profiling_chunk_config` 已移除 |
| **显式指定自定义 `scheduler_cls` 或稠密模型开启** | `BalanceDPEngineCoreProc` 步末仍会调用 `scheduler.balance_gather()`：若自定义 `scheduler_cls` 未实现该方法会直接抛 `AttributeError`（不会静默绕过）；稠密模型与 `DP=1` 则静默不生效 | 开启均衡调度时勿同时覆盖不兼容的 `scheduler_cls`；核对启动日志确认生效 |
| **升级至 `v0.34.0` / `main` 的弃用提醒** | 自 `v0.33.0` 起开启会打印 `warning_once` 弃用告警（计划未来移除，当前仍生效） | 评估回归默认调度器或配合外部路由网关 / PD 分离 `DyntraLB` 替代 |

## 对照源码

### 怎么开

- **推荐配置**：在 `--additional-config` 下写 `'{"scheduler_config": {"enable_balance_scheduling": true}}'`（默认 `false`；顶层键仍可解析但打弃用告警，两处同写时以 `scheduler_config` 为准）：

```bash
vllm serve Qwen/Qwen3-30B-A3B --tensor-parallel-size 4 --data-parallel-size 2 --enable-expert-parallel \
  --additional-config '{"scheduler_config":{"enable_balance_scheduling":true}}'
```

- **生效条件与触发阈值**：`--data-parallel-size > 1`、模型为 MoE、PD 混部（无 `kv_transfer_config` 或 `kv_role == "kv_both"`），且未通过 `scheduler_cls` 覆写为缺少 `balance_gather()` 的自定义调度器（否则运行期抛 `AttributeError`）；闸门比较的 `max_num_running_reqs` 即启动参数 `--max-num-seqs`，调整它会同时改变单组最大并发与全局落闸阈值。

### 会报什么错

- PD 分离角色：`ValueError: enable_balance_scheduling only supports PD-mixed mode (kv_role='kv_both' or no kv_transfer_config), and is not supported in PD-disaggregated mode (kv_role='kv_producer'/'kv_consumer').`。
- 与 `DyntraLB` 同开：`ValueError: DyntraLB cannot be used with enable_balance_scheduling.`。
- 与 `profiling_chunk_config` 同开：`ValueError: profiling_chunk_config and balance scheduling (enable_balance_scheduling) cannot be enabled at the same time. Please disable one of them.`。

### 开销和什么时候别开

- **空置名额与首字时延**：落闸期间其余组空位闲置，排队请求 TTFT 变长 [D]；评估收益时需同时对比排队延迟、各组 `running` 曲线与整体吞吐 [D]。
- **每步一次 CPU Gloo All-Gather**：每个 DP 组交出单个 `int32`，走 DP 组 CPU Gloo 通道；即使上游全局完成检查默认每 `16` 步（含第 `1` 步）才归约一次，本互报仍每步执行。
- **补丁抄件维护代价**：`BalanceScheduler.schedule()` 复制了上游约 `520` 行调度主体以插入闸门判断，引擎侧仅保留 `_has_global_unfinished_reqs` 钩子 [S13]。

### 源码位置

| 核对内容 | `v0.30.0` 基线固定源码位置 |
| --- | --- |
| 开关解析、`balance_queue` 初始化、Gloo 互报、准入闸门与主循环钩子 | `vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_balance_schedule.py#L85-L170`、`#L392-L412`、`#L840-L895` [C1][C2][C3] |
| 引擎侧条件替换 `DPEngineCoreProc`（`DyntraLB` 优先） | `vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_engine_core.py#L20-L46` [C4] |
| PD 混部限制、与 `DyntraLB` / `profiling_chunk_config` 互斥及配置解析 | `vllm_ascend/platform.py#L1035-L1105`、`vllm_ascend/ascend_config.py#L730-L740`、`#L1625-L1675` [C5][C6][C7] |
| 上游请求上限、接纳循环、MoE 断言、主循环与 CPU Gloo 后端 | `vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L120-L130`、`#L858-L875`；`core.py#L2005-L2020`、`#L2180-L2275`；`parallel.py#L682-L695` [C8][C9][C10][C11][C12] |
| 设计意图、拒绝「追平」与互报挂在引擎主循环而非调度器的依据 | `vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/balance_schedule_refactor.md#L26-L45`、`#L176-L240`、`#L328-L355` [S14][S15] |

**推导与待核边界。** 单组时永不落闸、四组空置 `14` 名额与两 DP 组 `4 vs 3` 不落闸但步宽补齐至 `4,100` 为基于源码条件的静态推导 [D]；跨机 CPU Gloo 单次 `All-Gather` 实际微秒级开销、高负载下开启闸门对尾时延与吞吐的净收益，以及开启异步调度（async scheduling）时 `AsyncScheduler` 父类方法解析顺序（MRO）尚缺线上真机实测 [I]。
