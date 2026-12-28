---
id: data-parallel
title: Data parallel：请求怎样分进两组，空闲的组为什么陪跑
type: feature
legacyAnchors:
  为什么非跑不可: 空闲的组由谁叫起来陪跑，陪跑时算什么？
  谁来决定跑: 1. 谁来决定跑，怎样构造假输入
  陪跑时算什么: 1. 谁来决定跑，怎样构造假输入
  异构旗舰与三维算例对照glm-双机-dp2-对齐与陪跑: 双机 16 卡 DP2×TP8 三维走读：请求的整条派组与组内执行
  放到-glm-双机每台机器一个-dp-组: 双机 16 卡 DP2×TP8 三维走读：请求的整条派组与组内执行
  双机-16-卡混合部署dp2-宽度对齐与空闲陪跑: 双机 16 卡 DP2×TP8 三维走读：请求的整条派组与组内执行
  每台机器一个-dp-组与一步五站推进: 双机 16 卡 DP2×TP8 三维走读：请求的整条派组与组内执行
  常见误解: 多组-dp-部署边界与常见排障核对
  生产边界与防坑速查表: 多组-dp-部署边界与常见排障核对
summary: >-
  拆解 vLLM 昇腾数据并行（DP）中独立多副本、稠密内置 DP 与 MoE 跨组 EP（含空闲组陪跑与步宽对齐）的本质区别，并对照 910B3 真机实测、排队阀门与跨机 RoCE 禁配边界。
aliases:
  - Data Parallel
  - 数据并行
  - DP
  - DP rank
  - data_parallel_size
  - dp_size
  - DPEngineCoreProc
  - DPCoordinator
  - DP coordinator
  - data-parallel-size
  - data_parallel_size_local
  - data-parallel-size-local
  - 前端负载均衡
  - dummy run
  - dummy batch
  - execute_dummy_batch
  - 陪跑
  - DP 执行组
  - DP 通信组
  - request wave
  - START_DP_WAVE
  - use_batched_dp_moe
  - reconfigure_for_independent_dp_rank
  - dp_sync_interval
  - ignore_start_dp_wave
  - 波次同步
chapters:
  - '04'
order: 30
sources:
  - 'vllm@ced6857a:vllm/config/parallel.py#L128-L1113'
  - 'vllm@62d4bc3c:vllm/config/scheduler.py#L104-L144'
  - 'vllm@ced6857a:vllm/engine/arg_utils.py#L2160-L2315'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L935-L2285'
  - 'vllm@ced6857a:vllm/v1/engine/coordinator.py#L23-L265'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1086-L1115'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L1266-L1435'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L823-L884'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/pipeline_parallel.md#L417-L424'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L952-L1077'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L1278-L1282'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L3909-L3985'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: continuous-batching
    kind: builds-on
    note: 每个 DP 执行组内部独立运行连续批处理调度器与各自的等待、运行队列
  - to: collective-communication
    kind: builds-on
    note: 每步对齐宽度、周期停机检查与跨组专家通信都建立在 All-Reduce 等集合通信原语之上
  - to: tensor-parallel
    kind: builds-on
    note: 单个 DP 执行组内部的多张卡用 TP 切分线性层矩阵合作算同一批请求
  - to: pipeline-parallel
    kind: builds-on
    note: 层间分段与请求分组可正交对比，但跨机 RoCE 下 MoE 模型严禁同时启用 PP>1 与 DP>1
  - to: moe
    kind: builds-on
    note: 路由专家跨全部 DP 组只放一份，正是 MoE 让各组无法独立运行并触发空闲陪跑的根源
contradicts: []
updated: '2026-12-12'
origin: gap
rawSources:
  - >-
    raw/sha256-6301828dd37d1286329eea1c26e42e604f1d126e743d346e00820b0fdb7dc175.md
  - >-
    raw/sha256-9766ffa0dff16ec93855d88a4128e0016c8db8916074129633b4953322437448.md
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

Data parallel（DP，数据并行）把整条请求分给不同的执行组，每组各自排队、各自按[连续批处理](continuous-batching.md)调度并维护独立的缓存池；请求一旦派定就全程留在同一组内，组内多卡仍可叠加张量并行（TP）合作计算。标准稠密模型的各组互不通信；而在混合专家（MoE）模型里，路由专家跨全部组只放一份，暂时没有请求的组也必须**陪跑**——即**空闲 DP 组提交占位输入，以便共同完成专家层的跨卡集合通信**。

## DP 是什么？

先看最简单的情形（示意）：一个普通**稠密模型**（前馈层没有按词元挑选专家的路由分支）本来放在一组卡上，现在原样复制一份放到另一组卡上，得到组 0 和组 1。来了 4 条请求 A、B、C、D，前端把 A、C 派给组 0，B、D 派给组 1。之后组 0 每一步只算 A、C，组 1 只算 B、D：两组手里的权重一模一样，前向各算各的请求，无需跨 DP 组通信。到了混合专家（[MoE](moe.md)）模型，vLLM 把路由专家跨所有组分放，两组不能再各跑各的，下一节单独展开。

这里的**执行组**是一组计算卡加上管这组卡的引擎进程 `EngineCore`，进程里的 **scheduler（调度器）**决定每一步算哪些请求。请求先到**前端**（vLLM 接收 HTTP 请求、做分词的 API Server 进程；它不跑模型计算，只负责挑一组并把请求送进那组的 `EngineCore`）。每组有独立的等待队列、运行批次、请求状态和 [KV cache](kv-cache.md)（键值缓存，保存历史注意力键与值向量的显存池）；请求派到哪一组，就占用哪一组的显存池。

和 [tensor parallel（TP，张量并行）](tensor-parallel.md)对照：TP 把**同一个请求**的一次矩阵乘切给几张卡合算，为的是装得下、算得快；DP 不切单条请求，而是把**不同的请求**分给不同的组，每组内部仍可用 TP 把矩阵分给多卡合作。

在真实 8 卡机器上做架构选型前，先分清三种常被混为一谈的“多组跑法”：

| 部署形态 | 典型拓扑示例（8 卡 `910B3`） | 权重归属与故障域 | 跨组通信与空闲陪跑 | 适用场景 |
|---|---|---|---|---|
| **独立多副本** | 2 个独立 `vllm serve`（各 4 卡 `TP4+EP4`），外置网关分流 | 每副本各自持有完整模型与全部 `128` 专家；**2 个独立故障域**，单副本重启不影响另一副本 | **零跨副本通信，零陪跑** | 4 卡已装得下且 KV 够用，追求最低单请求延迟与故障隔离 |
| **稠密模型内置 DP** | 单个 `vllm serve` 跑 `Qwen3-8B`（`DP=2, TP=1`） | 启动期调用 `reconfigure_for_independent_dp_rank()` 隔离为 2 个完整副本，共享同一个 `API Server` 入口与排队阀门 | **零跨 DP 通信，零陪跑** | 稠密模型想用一个服务端点管理多副本，由 vLLM 内置做负载打分 |
| **MoE 内置 `DP + EP`** | 单个 `vllm serve` 跑 `Qwen3-30B-A3B`（`DP=2+TP=4+EP=8`） | **不是两份完整副本**：每组仅持有 `64/128` 个路由专家（单卡 `16` 个），**全部 8 卡合为 1 个 EP8 故障域** | 每步 `gloo` 对齐宽度/图模式 + 跨组 MoE 通信 + 空闲组 `execute_dummy_batch` 陪跑 | 单组显存装不下或急需摊薄单卡专家权重（`14.27 → 7.52 GiB`）以换取超大 KV 容量（`3.95M tokens`） |

## 落到标准部署：Qwen3-8B 稠密 DP=2（零同步、零陪跑）

先看 `v0.30.0` 下最干净的生产标准路径：两张卡运行 **`Qwen3-8B`**（稠密分组查询注意力 GQA 模型，`36` 层，`BF16` 16 位脑浮点静态权重约 `15.26 GiB`）并设置 **`DP=2`（`TP=1`）**。因为稠密模型没有跨组共享的路由专家，vLLM 在启动期会通过 `reconfigure_for_independent_dp_rank()` 将两个执行组内部都配置成互不依赖的独立副本（可在 [Atlas 800T A2 3D 主板与显存驻留视图（Qwen3-8B DP=2）](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2&deploy=eyJ2IjoxLCJtIjoicXdlbjMtOGIiLCJjIjoiYTItNjRnIiwidHAiOjEsInBwIjoxLCJkcCI6MiwiZXAiOjAsInIiOjIsImNnIjo2NCwidSI6MC45MiwidyI6MTUuMjU2LCJrdiI6NDAuODg2LCJydCI6NC4xNjMsIm9vbSI6ImZpdHMiLCJtbiI6IlF3ZW4vUXdlbjMtOEIiLCJwciI6ImJmMTYiLCJtbCI6NDA5NjB9) 直观对照两张卡各自的权重与独立 KV 池布局）：

```wiki-diagram
file: data-parallel-loop-qwen3
```

- **双副本完全隔离**：副本 0 与副本 1 各自常驻一整份 `Qwen3-8B` 权重，各自拥有独立的 `EngineCoreProc` 引擎进程、输入队列、调度器和 `18 MiB/块` 物理 KV 缓存池，互不共享块表与显存。
- **零跨 DP 通信，零占位批陪跑**：当副本 0 正在跑请求而副本 1 队列为空时，副本 1 直接阻塞在输入队列上休眠等待新请求——**`0` 次跨 DP 全归约（All-Reduce）、`0` 次波次同步、`0` 次 `execute_dummy_batch` 陪跑**。
- **前端只管分流**：API Server 按负载把新请求塞进较闲的副本队列，新词元（token，文本切出的基本片段）算完直接回传前端；请求一旦派定，全程留在原副本内完成，不再跨副本迁移。

## 为什么需要 DP，代价在哪？

**一组卡同时能服务的请求有上限。多复制一组，就多一条互不干扰的调度线、多一个 KV cache 池，同时在算的请求数大约跟着组数涨；单条请求并不会因此变快。**

上限来自两处：调度器每一步排进批次的请求条数和 token 总数都有上限；KV cache 池的空间也有限，池子满了新请求只能排队等。分成两组以后，两个调度器各排各的，每一步各有一份这样的上限；请求到了哪一组，就在哪一组排队、占哪一组的 KV cache。

用示意数算一遍。设一组每一步最多排 `4` 条请求；有 `8` 条请求 A–H 都已处理完提示词，正处在每步生成 `1` 个 token 的解码（decode）阶段（示意，先不管处理提示词那一步）：

- **不开 DP。** 本步算 A–D 这 `4` 条，E–H 这 `4` 条排队；这一步一共产出 `4` 个 token。
- **DP2。** 两组各排 `4` 条：组 0 算 A、C、E、G，组 1 算 B、D、F、H，没有请求排队；两组同时各走一步，一共产出 $4 + 4 = 8$ 个 token。
- **单条请求。** 每条仍是每步 `1` 个 token，单次前向一步并没有变快；变的是同时在算的条数，以及新请求要排多久的队。

```wiki-diagram
file: data-parallel-basics
```

**代价首先是卡和显存。** 在稠密模型里，每组都要放一整份权重：示意一份权重 `10 GB`，DP2 就要两组卡、共 $2 \times 10 = 20\text{ GB}$ 放权重，换来同时服务的请求数翻一倍左右。

**其次，加一组也不保证吞吐（单位时间一共产出多少 token）按组数翻倍。** 选组改变的是请求在哪里排队，不会让单次前向变快；吞吐还受输入输出长度、并发数、批次满载率和两组共用的通信影响。请求少到一组就排得下时，第二组没活可干；两组之间的同步（下一节的混合专家模型才需要）也可能拉长某一步。此外，请求派进某一组以后不再迁移，两组的负载可以长期不均。

## MoE 模型里，两组为什么不能各跑各的？

**一旦换成混合专家（MoE）模型（如 `Qwen3-30B-A3B` 按 `DP × TP` 扩展并开启专家并行 EP），注意力层和门控打分仍是每组一份、各算各的请求；路由专家却只放一份，摊在所有组的卡上。** 因此任何一组算到 MoE 层，都离不开其余组同时到场参加跨组集合通信。昇腾后端会按卡型策略、是否挂载低秩微调 LoRA 以及 EP 规模，在全收集 `ALLGATHER` + 归约分散 `Reduce-Scatter`、通算融合算子 **MC2**（将派发、专家计算与收回流水重叠）或点对点全交换 `All-to-All` 之间选路——例如 Atlas A2 无 LoRA 且 `EP < 16` 时固定走 `ALLGATHER`，一旦 `dp_size > 1` 就会触发跨 DP 收集与归约；此时哪怕某组暂时没有请求，也必须用占位假输入陪另一组走完这一步。

先补两个前置概念。[MoE](moe.md)（Mixture of Experts，混合专家）把一层里的前馈网络换成许多个并排的小前馈网络，每个叫一个 **expert（专家）**；**router（路由器，打分网络）**给每个 token 在各个专家上打分，每个 token 只交给分数最高的几个专家去算，再把结果按权重加起来。可供 router 挑选的这一整套专家集合叫**路由专家**（routed experts，不是某个 token 本次选中的子集）。[expert parallel（EP，专家并行）](expert-parallel.md)把路由专家以整个专家为单位分到不同的卡上：token 选中哪个专家，就把它的隐藏向量发到持有那个专家的卡上去算，算完再送回来。

**为什么专家不跟着每组复制一份。** 路由专家数量多，占了 MoE 模型参数的大头。示意：一个 MoE 模型权重 `100 GB`，其中路由专家 `90 GB`，注意力、稠密层等其余部分 `10 GB`（和上一节那个稠密模型一样大）。两组各放一整份要 $2 \times 100 = 200\text{ GB}$；其余部分每组一份、路由专家全部卡合起来只放一份，只要 $2 \times 10 + 90 = 110\text{ GB}$。开了 EP 时，路由专家以整个专家为单位分放在各组的卡上；不开 EP 时，每个专家被切成片摊到全部卡上（见下节[只设 DP、不开 EP 时](#在-vllm-里一个-dp-组由什么组成)）。两种分法都只有一份专家，各 DP 组因此并不各自完整：MoE 层横跨所有组的卡。

**跟着一个 token 走一遍（示意）。** 设一层有 `8` 个路由专家 `e0–e7`，组 0 的卡持有 `e0–e3`，组 1 的卡持有 `e4–e7`，每个 token 选 `2` 个专家。组 0 的一个 token 被 router 选中 `e1` 和 `e6`：`e1` 在本组卡上本地算；`e6` 在组 1 的卡上，这个 token 的向量要发过去，组 1 算完再送回组 0 与 `e1` 的结果按权重相加。去和回各是一次[集合通信](collective-communication.md)（一组卡协同交换或求和数据的操作）：去的一次叫 **dispatch（派发）**，回的一次叫 **combine（收回并组合）**。每一次两组的卡都要按兼容的次序参加；用到通信结果的计算须等相关结果就绪，不要求所有卡在同一物理时刻进入或返回。

无论哪种专家切法，任何一组算 MoE 层都要别的组参加同一轮通信。所以 MoE 模型在 `DP > 1` 时，空闲组必须陪跑：某一组暂时没有请求，也得用一份占位假输入陪另一组走完同一步前向，这叫 **dummy run**（源码方法名 `execute_dummy_batch`）。触发陪跑的是 MoE，不是 EP。

在引擎进程初始化时，vLLM 明确把这两类模型分开：开启 DP 的 MoE 模型创建带跨组协调职责的 `DPEngineCoreProc`；非 MoE 模型则调用 `reconfigure_for_independent_dp_rank()`，把每个执行组内部的 `dp_size` 和 `dp_size_local` 都重设为 `1`（仅用 `data_parallel_index` 保留组号），使用普通 `EngineCoreProc` 独立运行。因此，前端把请求分给多个组，与执行侧是否走 MoE 陪跑协调路径，是两件独立的事。

```wiki-diagram
file: data-parallel
```

上图按开了 EP 的情形示意：新请求只派进组 0；组 1 的等待队列和运行队列都空着，但组 0 的 token 在 MoE 层会选中组 1 卡上的专家，组 1 于是跑一步只为陪跑的前向——假输入自己的输出直接丢掉，替组 0 算的专家结果照常送回组 0（组内 TP 未在图中展开）。

在 MoE 模型上，DP 的同步代价集中在「各组必须同波进退」上：

1. **前向之前对齐一次。** 同一 DP 通信组的卡先做一次 [All-Reduce](collective-communication.md#all-reduce)（全归约，各卡按位相加并各自拿到总和），交换本组这一步有多少 token、能不能回放预先录好的计算图（**graph mode**，把一串算子提前录成静态图以降低下发开销）。满足补齐条件时各组统一补到最大 token 数；图模式则取各组里最保守的值——只要任一组退回逐算子下发的即时执行模式（**eager mode**），全组这一步都不回放图。
2. **每个 MoE 层的专家通信。** 各组的卡一起派发、一起收回；任何一张卡慢了，依赖它的其他组也要等。
3. **周期性查一次全局停机状态。** 各组交换「还有没有未完成请求」与「是否达成运维暂停共识」。在 `v0.30.0` 中，`dp_sync_interval` 默认是 `16`（且第 `1` 步也会检查，空闲唤醒后只需 `1` 次占位批即可停回，尾段最多空跑 `15` 步）。

请求派定后不迁移，负载长期不均时，空闲组的开销不看它自己有多少活，而看忙的那组拉到多宽。把四维基础并行放在一起对照，并特别注意跨节点以太网远程直接内存访问（**RoCE**）下的拓扑禁配边界：

| 并行方式 | 首先切分的对象 | 主要运行代价与 `v0.30.0` 跨机耦合边界 |
|---|---|---|
| TP（张量并行） | 层内的线性层矩阵 | 每层合并部分结果的机内高频集合通信 |
| [PP（流水线并行）](pipeline-parallel.md) | 模型的层顺序段 | 阶段点对点交接与流水线气泡；**跨节点 RoCE 部署 MoE 时严禁同时开启 `PP > 1` 与 `DP > 1`** |
| DP（数据并行） | 请求归属与调度队列 | 组间负载不均；MoE 下每步对齐宽度、空闲组陪跑 |
| EP（专家并行） | MoE 路由专家集合 | 跨卡派发/收回通信与各专家负载不均 |

在官方流水线并行指南中明确规定：**跨节点 RoCE 部署 MoE 模型时，不能同时开启 `PP > 1` 与 `DP > 1`**，因为底层 MoeDistributeDispatch 通信路径不支持该组合拓扑。更需警惕的是，`platform.py` 与 `ascend_config.py` **没有任何 Python 启动期前置断言拦截这一组合**；误配后进程能走过初始化，却会在运行期通信处静默挂死或报错。跨机 RoCE 部署 MoE 时，必须在 `PP = 1` 与 `DP = 1` 之间二选一。下图把稠密独立副本、MoE 波次陪跑与跨机 RoCE `PP×DP` 禁配放在同一画布对照：

```wiki-diagram
file: dp-fig-dummy-and-exclusion
```

## 在 vLLM 里，一个 DP 组由什么组成？

**每个 DP 组有自己的 `EngineCore` 进程，里面有独立的调度器和 KV cache 池；组外还有前端和一个 `DPCoordinator` 进程：前端给请求选组，`DPCoordinator` 汇总各组负载并协调各组同波开工、同波停下。**

- **`EngineCore`（每组一个）。** 每一步调度一次，再驱动本组每张卡上的 worker（每卡一个执行模型的进程）跑前向。MoE 模型在 `DP > 1` 时采用子类 `DPEngineCoreProc`，多出上文的陪跑与波次逻辑；非 MoE 模型的各组互不依赖，内部按 `DP = 1` 运行，既不每步对齐，也不陪跑。
- **前端（API Server 进程）。** 接收 HTTP 请求、分词，按下一节规则给请求选组后直接送进目标 `EngineCore`；每条请求派到哪一组也记在前端本地，中途取消按这份记录定位。
- **`DPCoordinator`（整个部署一个，仅 MoE 开启波次协调）。** 做两件事：一是收集每组等待队列、运行队列及 KV 使用率推给前端供选组，最小统计更新间隔默认是 `100 ms`，实际推送还受统计是否变化与轮询返回影响，并非固定每 `100 ms` 一次；二是跟踪各组当前处于「一起运行」还是「一起暂停」，某组收到新请求时向全组广播 `START_DP_WAVE` 唤醒消息。它不转发请求数据，也不参加每步对齐。
- **request wave（请求波次）。** 各组在「一起运行」和「一起暂停」之间切换；每从运行切回暂停一次，波次编号加 `1`，调试日志里的 `wave` 就是它。

多机服务里一共有哪些进程、`DPCoordinator` 按什么口径计入进程清单，见[多机引擎进程架构](engine-processes.md#双机部署里一共有哪些进程)。

读源码和日志时，要把两层「DP 组」严格分开：

- **DP 执行组**：上面的调度单位，全局设几个 DP 就有几组。
- **DP 通信组**（`_DP`）：各执行组里 TP 位置相同的卡配成一组，每步前向前的宽度对齐就在这种组里完成。每个执行组有几张卡，就有几个 DP 通信组；每个通信组的成员数等于 `dp_size`。

开了 EP 的 MoE 模型，EP 组（`_EP`）把所有执行组的全部卡都包进来：不开上下文并行（把一条长请求的不同位置分给多张卡算）时，$\text{EP 卡数} = \text{DP 数} \times \text{每组 TP 卡数}$。因此 EP 和 DP 不是二选一：注意力和稠密层按 DP 执行组各算各的请求，路由专家按 EP 组摊在全部卡上。

```wiki-diagram
file: dp-ep-groups
```

上图把两种形态上下对照。上方是标准稠密 DP（如 `Qwen3-8B DP=2`），两个完整副本互不等待。下方用 4 卡示意 MoE `DP=2 × TP=2 + EP=4`（如 `Qwen3-30B-A3B` 多组扩展）：横着的每个框既是一个 DP 执行组也是 TP 组，`rank 0` 与 `rank 2` 配成 DP 通信组 `{0, 2}`，`rank 1` 与 `rank 3` 配成 `{1, 3}`。全部四张卡合成一个 EP 组各持 `1/4` 路由专家（例如 `Qwen3-30B-A3B` 的 `128` 个专家均分为每卡 `32` 个；专家切分见 [EP 页](expert-parallel.md)）。

只设 DP、不开 `--enable-expert-parallel` 时，专家不会整份分卡：上游 `FusedMoE` 通过 `flatten_tp_across_dp_and_pcp` 把 MoE 层按 TP 方式展平切到全部 $\text{DP} \times \text{TP}$ 张卡上，每个专家矩阵都被切成这么多片。MoE 层照样横跨各组，各组照样要一起走；反过来，只看到 `DP > 1` 推不出专家已按 EP 整份分卡。

工程配置时还要留意四项与 DP 绑定的底层预算、排队阀门与调度约束：

1. **DP 通信组的 HCCL（华为集合通信库）缓冲下限（`50 MiB`）。** 在 `vllm-ascend` 中，名为 `"dp"` 的逻辑通信组不沿用普通通信组默认的 `200 MiB`，而按 `dp_size + 1` 个 32 位整数（`int32`，占 `4 B`）向上取整并与下限取最大：

   $$\text{hccl\_buffer\_size}_{\text{dp}} = \max\!\left(\left\lceil \frac{(\text{dp\_size} + 1) \times 4\text{ B}}{1\text{ MiB}} \right\rceil,\; 50\text{ MiB}\right)$$

   常规规模下该值恒为 `50 MiB`；底层同成员兼容通信域的复用与 `mc2` 组缓冲详见 [HCCL buffer](hccl-buffer.md)。
2. **`max_num_seqs` 按单 DP 组生效，而 `max_num_queued_reqs` / `max_num_queued_tokens` 在 `API Server` 全局合计。** 这是多 DP 上线最容易配反的口径：`--max-num-seqs` 限制的是**单个 DP rank** 每步最多同时在跑的请求数，`DP=2` 时整套引擎合计可同时在跑 `2 × max_num_seqs` 条；相反，`--max-num-queued-reqs`（在途排队+运行请求总数上限）与 `--max-num-queued-tokens`（预填充积压提示词 token 总数上限，超限均返回 HTTP `503` 触发上游重试）都在前端 `API Server` 进程**跨全部 DP rank 合并计数**。如果把 `--max-num-queued-reqs` 错按单组容量填得比 `data_parallel_size × max_num_seqs` 还小，流量会被前端提前打回，后面的 DP 组永远喂不满；同时 `--max-num-queued-tokens` 在分块预填充期间按整条 prompt_len 保守计数，直到请求产出首词离开预填充阶段才扣除。
3. **`use_batched_dp_moe` 的 `256` 词批上限分支。** 上游 `ParallelConfig.use_batched_dp_moe` 仅在 `all2all_backend` 选自 `"deepep_low_latency"` 或 `"nixl_ep"` 且同时满足 `enable_expert_parallel` 与 `DP > 1` 时为真；命中且未显式传 `--max-num-batched-tokens` 时，默认每步批上限会收紧到 `256`（吞吐模式下翻倍为 `512`）。注意求值先后顺序：上游 `engine/arg_utils.py` 会在 `AscendConfig` 将 `all2all_backend` 改写为 `"flashinfer_all2allv"`（未开 FlashComm 时用于关闭序列并行）之前先算默认批上限。因此采用默认 `--all2all-backend` 时 `use_batched_dp_moe` 保持 `False`、不触发 `256` 上限；但若在 `DP > 1` + EP 且未手传 `--max-num-batched-tokens` 时显式传入 `--all2all-backend deepep_low_latency` 或 `nixl_ep`，上游会在后端被昇腾改写前提前把默认批上限锁死在 `256`（吞吐模式 `512`）。昇腾实际硬件 MoE 通信路径仍由 `select_moe_comm_method` 决定（`MC2` / `ALLGATHER` / `ALLTOALL` 等）。
4. **`dyntra_lb_config`（DyntraLB 动态负载均衡）仅限单机 PD 解码端 `DP > 1`。** 昇腾侧动态注意力负载均衡要求同时满足四条硬门禁：`kv_role == "kv_consumer"`（仅 PD 分离解码端，不支持预填充端或混部）、`data_parallel_size > 1`、单机部署（`nnodes_within_dp == 1`），且禁止与 `enable_balance_scheduling` 或 `profiling_chunk_config` 同开；违反任一条都在启动校验阶段直接抛 `ValueError`（机制见 [DyntraLB](dyntra-lb.md)）。

## 请求怎样派进某一组？

**前端先看请求是否显式指定了组号，再看是否命中专用查询复用分支；普通请求则按各组负载打分挑最小的一组，并在本地立即预记等待计数。请求一旦派定，全程留在原组不再迁移。**

选组先后顺序固定为三步：请求头（如 `X-data-parallel-rank`）已指定 `data_parallel_rank` 时直接去该组；未指定时尝试 **late-interaction**（迟交互池化检索/重排模型，先将查询编码为向量缓存在进程内存中，再与候选文档逐一打分）专用选择，让同一查询标识落到同一引擎以复用进程内保存的查询向量。只有前两个分支都未给出结果时，才进入普通负载评分。

在 **`v0.30.0`** 中，普通负载打分采用「在途下界 + KV 缓存压力惩罚」，并每次轮转扫描起点 `eng_start_index` 消除平分偏置：
$$\text{score} = \max(\text{client\_count} \times \text{inflight},\; \text{waiting} + \text{running}) + \mathbb{I}(\text{waiting} > 0) \cdot 6.0 \cdot \text{waiting} \cdot \max(0,\; \text{kv\_cache\_usage} - 0.5)$$
当某组 KV 占用不超过 `50%` 时不额外重罚瞬时等待队列，突发流量保持轮询打散；当 KV 占用达到 `100%` 时，额外罚分为 `3W`——若基础项此时由 `W + R` 决定（即 $N_{\text{api}} I_g \le W_g + R_g$），总分恰好折合为 `4W + R`，把新请求推离受困于显存的引擎。

如果按历史版本的单前端简化负载口径 **`等待队列条数 × 4 + 运行队列条数`**（即 $4W_g + R_g$，也是下方冻结场景所用的记分规则；对比上文 `v0.30.0` 完整公式，即使 KV 占用达到 `100%`，也还须同时满足在途项不超过队列合计 $N_{\text{api}} \cdot I_g \le W_g + R_g$ 才会化简为此式）来手算本地预计数的效果（数字为示意）：某一刻 `DP0` 有 `1` 条在等、`24` 条在跑，`DP1` 有 `4` 条在等、`14` 条在跑。`DP0` 得 $1 \times 4 + 24 = 28$ 分，`DP1` 得 $4 \times 4 + 14 = 30$ 分，新请求先派给分数更低的 `DP0`。由于 `DPCoordinator` 统计推送有间隔，前端每派出一条请求就立刻在本地给目标组等待计数加上前端实例数（单 API Server 即加 `1`）：派出后 `DP0` 本地变为 `2` 条在等，分数涨到 $2 \times 4 + 24 = 32$，下次推送前再来一条就会因 $32 > 30$ 改派 `DP1`。外部负载均衡或请求头直指组号均跳过前端打分；完整路由细节与跨版演进见 [DP 请求路由](dp-request-routing.md)。

### 双机 16 卡 DP2×TP8 三维走读：请求的整条派组与组内执行

把上面的选组计分落到双机 16 卡（`2×8` Atlas A2、`DP2 × TP8`）三维走读中（**历史双机算例·单前端 · 例外 B 绑定标尺提醒**：下方冻结三维场景固定采用历史 `GLM-5.3-Flash` 双机算例——单前端历史 `等待 × 4 + 运行` 记分、每卡 `727.5 MiB` 逐卡复制项、`288` 位路由专家［每机 `144` / 每卡 `18`］、多流超连接 `mHC`、线性注意力 `KDA` 与 `MC2 ≤ 128` 门槛——与上文 `v0.30.0` `Qwen3` 主干及含 KV 压力项的完整路由公式分开阅读）。两位用户甲、乙先后发来两条各含 `4` 个 token 的请求 `A` 和 `B`：

- **初始双空同分选 `DP0`**：请求 `A` 到达前端时，两组均为空闲（`0 × 4 + 0 = 0` 分），按本例扫描顺序先选中 `DP0` 并整条送入 `DP0` 等待队列；前端立即本地预记 `DP0` 等待数 `+1`，分数跳变为 `1 × 4 + 0 = 4`。
- **紧接着的请求 `B` 落入 `DP1`**：下一次统计推送到达前，请求 `B` 抵达前端，此时 `DP0` 记为 `4` 分、`DP1` 仍为 `0` 分，于是 `B` 整条送入 `DP1`。
- **组内独立查表与 `TP8` 前向**：两组各自把收到的 `4` 个 token 查表展开成 `4` 行隐藏向量，图中每行缩为 `8` 个通道。每组内部的 `8` 张卡按 `TP8` 合作完成计算，最后，请求 `A` 的示意回复「好的」回到甲，请求 `B` 的示意回复「缓存」回到乙（若改变场景中的初始队列参数，动态读数会同步改写；也可同步打开 [Atlas 800T A2 8 卡服务器主板 3D 视角](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2) 观察机内 8 颗 NPU 与后端互联接口的实体落位）。

```wiki-scene
parallel-mechanism:6
```

> 若要对照历史双机 `GLM-5.3-Flash` 绑定案例中固定 `32` 步停机检查、单请求 `R1` 与长短混排场景 `M`（`6,048` 行对齐与变体 `M′` 空闲陪跑）的完整逐层明细，请参阅 [GLM 双机并行与通信分册](glm-5-3-flash-parallel-comm.md#机内-tp8-与-dp2-协同kda-与稀疏-mla-切分差异场景-m-与空闲陪跑)。

## 两组每一步怎样对齐宽度？

**在 MoE 的 `DP > 1` 路径里，「同步」实际包含四件不同颗粒度的事：前向前宽度与图模式对齐、MoE 层跨卡专家通信、周期性停机共识，以及停波唤醒与运维暂停。** 先用一张双轨时序与数据流图把前三种同步和空闲组陪跑的因果串起来：

```wiki-diagram
file: dp-fig-width-and-escort
```

| 同步环节 | 通信通道与时机 | 交换内容与结果 | 稠密 DP=2 是否发生 |
|---|---|---|---|
| **① 前向前宽度与图模式对齐** | DP 通信组主机 CPU `gloo` 全归约，每步前向前 | `2 × dp_size` 整数表 → 宽度取 `max`，图模式取 `min`（最保守） | **否**（直接跳过） |
| **② MoE 专家派发与收回** | 全组 `EP`（或 `DP×TP`），每个 MoE 层 | `dispatch` 发 token 向量、`combine` 收专家结果；空闲组必须到场 | **否**（无跨组专家） |
| **③ 周期停机共识** | `sync_dp_state` 两元素求和，按步距触发 | 各组「是否有未完成请求」的 `0/1` 标志求和（`>0` 即有活） + 暂停计数；第 `1` 步及每 `16` 步 | **否**（无波次循环） |
| **④ 停波唤醒 / 运维暂停** | `DPCoordinator` 广播 `START_DP_WAVE` / 显式恢复 | 自然空闲停波由新请求唤醒；运维暂停置 `ignore_start_dp_wave=True`，须显式 `resume_scheduler` | **否**（阻塞输入队列） |

### 1. 两行整数表怎样定宽度和图模式

参加同一次集合通信的卡必须按兼容次序和形状进入。各组调度器独立排批，本地 token 数通常不等，因此前向前先对一张 `2 × dp_size` 的 `int32` 表经主机 CPU 通信通道 **gloo**（PyTorch CPU 集合通信后端）做 `All-Reduce(SUM)`（每组只在自己那一列填本地值，其余列填 `0`）：

- **第一行（token 数）取最大值。** 如上图所示，两组填 `[3, 0]` 与 `[0, 1]`，相加得 `[3, 1]`，两边各自得出最大宽度 `3`。专家通信选路也看这一最大值，确保所有 DP 组在当前步走进同一条 MoE 通信分支（动态容量门槛见 [EP 四族选路](expert-parallel.md#mc2-还是-allgather)）。
- **第二行（图模式）取最小值。** 计算图模式整段回放预先录好的算子序列，即时模式（eager）逐算子下发。相加后本地取最小值：只要任一组本步退回即时模式（如混入长提示词预填充 prefill），全组这一步都不回放图。

### 2. 条件补齐与跳过门控

拿到最大宽度后，在 `v0.30.0` 一代模型运行器（`model_runner_v1.py`）中，只要命中以下任一条件，各组便统一补齐到最大宽度：同步后仍回放计算图、处于投机草拟模型（如多词预测 **MTP**）、MoE 通信经 `select_moe_comm_method` 命中 `ALLGATHER` / `MC2`、昇腾融合超级专家算子 MegaMoE 命中 `FUSED_MC2`，或任一跨 DP 细粒度 TP 大于 `1`（`oproj` / `lmhead` / `embedding` / `mlp`）。未命中时保留各自真实宽度向量。注意退回即时模式不等于一定不补齐，草拟模型保留最大宽度也不推出它永不进图。

何时能省掉这次每步全归约？`should_skip_allreduce_across_dp_group` 按固定顺序把关：

- **一律不跳过**：开启分层通信（`mc2_comm_alg == "hierarchy"`），或配置/运行模式启用 MegaMoE（`is_mega_moe_supported()` / `use_cann_megamoe`）。
- **直接跳过**：非 MoE 稠密模型（每组独立副本，零跨组同步）。
- **条件跳过（仅 PD 分离解码端）**：MoE 模型仅在预填充与解码分离架构（**PD 分离**）中充当 KV 接收解码端（`is_kv_consumer`）、未命中 `use_cann_megamoe`，且满足 `decode_can_skip and (chunked_prefill_can_skip or recompute_scheduler_enable)` 时允许跳过。其中 `decode_can_skip` 要求解码潜在最大宽度走 `MC2`/`FUSED_MC2`；`chunked_prefill_can_skip` 要求 `max_num_batched_tokens` 走 `MC2`/`FUSED_MC2` 且前向图模式不拆独立例程（`uniform_cudagraph_mode`）；`recompute_scheduler_enable` 仅替代预填充侧检查，不能豁免 `decode_can_skip`。常规一体式 MoE 部署每步必同步。

## 空闲的组由谁叫起来陪跑，陪跑时算什么？

**空闲组由自身的 `DPEngineCoreProc` 主循环驱动陪跑：只要全局运行标志 `engines_running` 仍亮着，本步无真实请求就用一条整齐解码大小的占位假输入执行 `execute_dummy_batch()`，假输入自身输出丢弃，替忙组算出的真实专家贡献照常送回。**

### 1. 谁来决定跑，怎样构造假输入

决定权不在忙组，也不在 `DPCoordinator` 每步下令，而在空闲组自己的 `DPEngineCoreProc` 主循环。每轮先处理输入队列再尝试调度：若本步未排入真实请求，且「本地仍有未完成请求」或「全局运行标志 `engines_running` 为真」（且未处于休眠态），就调用 `execute_dummy_batch()`；两者皆否才空转不进前向。

Worker 执行 `execute_dummy_batch()` 时按以下口径准备输入（对应上图第二轨）：

- **本地起点与状态保护**：worker 先记录一次显存统计，再按 `uniform_decode_query_len = 1 + 草拟词数` 构造最小整齐解码形状，并传 `skip_gdn_state_update=True` 防止占位假输入污染门控线性注意力的递推状态。
- **对齐拉宽与简化执行**：假输入进入 `_dummy_run` 后照样参与宽度对齐（对侧纯解码时补齐回放图，混入长预填充时补齐并退回即时模式；强制即时模式且未命中补齐条件时保留本地宽度）。逐层必走 TP 与专家通信，但**开销不等同于同宽真实请求**：占位路径默认不构建完整注意力元数据（仅命中全图捕获等条件时构建），部分线性注意力层在无元数据路径下做完输入投影即提前返回，跳过状态递推。

### 什么时候停，怎样再叫醒

`engines_running` 在收到新请求或 `START_DP_WAVE` 广播时亮起，在周期性 `sync_dp_state` 两元素求和确认「全组无未完成请求」且「无待达成运维暂停共识」时熄灭——此时 `current_wave` 加 `1`，由 `DP0` 向 `DPCoordinator` 报告 `wave_complete`：

- **检查节拍**：在 **`step_counter == 1` 以及每隔 `dp_sync_interval`（默认 `16`）步** 检查（刚唤醒无活只需 `1` 步即可停回，尾段最多空跑 `15` 步）。
- **唤醒与运维暂停边界**：自然空闲停波后，新请求到达前端会触发 `DPCoordinator` 广播 `START_DP_WAVE` 唤醒其余组（收到旧波次请求且未暂停的引擎也会主动通知开新波）。一旦达成**运维主动暂停**共识，引擎置位 `ignore_start_dp_wave = True` 丢弃普通唤醒消息，必须显式调用 `resume_scheduler` 清除暂停态并完成全组协调，不能仅靠新请求唤醒。

```wiki-diagram
file: dp-fig-myths
```

## 真机实测：Ascend 910B3 上 MoE 扩至 DP=2 的陪跑与双池代价

在单机八卡 `Ascend 910B3`（`CANN 9.1.0` 昇腾异构计算架构、`vllm-ascend 0.30.0`、`u=0.88` 显存利用率上限、`INFO` 干净态）上，使用统一脚本（平均 `262` 提示词 token、`128` 输出 token）对比了 `Qwen3-30B-A3B` 的四卡单组 `DP=1 (TP=4+EP=4)` 与八卡双组 `DP=2 (DP=2+TP=4+EP=8)`（完整核对日志、指标摘录与计量口径见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)，也可打开 [Atlas 800T A2 3D 显存驻留视图（Qwen3-30B-A3B DP=2+TP=4+EP=8）](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2&deploy=eyJ2IjoxLCJtIjoicXdlbjMtMzBiLWEzYiIsImMiOiJhMi02NGciLCJ0cCI6NCwicHAiOjEsImRwIjoyLCJlcCI6MSwiciI6OCwiY2ciOjY0LCJ1IjowLjg4LCJ3Ijo3LjUyLCJrdiI6NDUuMjEsInJ0Ijo0LjQ0Niwib29tIjoiZml0cyIsIm1uIjoiUXdlbi9Rd2VuMy0zMEItQTNCIiwicHIiOiJiZjE2IiwibWwiOjQwOTYwfQ) 对照八卡权重摊薄与双池布局）。这组实测直接把「双池隔离」「空闲组陪跑」与「跨 DP 专家同步」变成了可量化的数字（其中 **TTFT** 为客户端实测请求发出至收到首词耗时，**TPOT** 为生成阶段平均单输出词耗时）：

```wiki-diagram
file: ep-fig-910b3-moe-vs-dense-and-ep8
```

| 实测项（`Qwen3-30B-A3B` BF16，统一 `262`-tok 输入 / `128`-tok 输出） | `DP=1`（`TP4+EP4`，4 卡） | `DP=2`（`DP2+TP4+EP8`，8 卡） | 变化与归因 |
| --- | ---: | ---: | --- |
| 运行请求分发（`c=1 / c=4 / c=16`） | 全部在单组 | `1/0` · `2/2` · `8/8`（零抢占） | 证实前端路由已均分至双 DP，非单组打满 |
| 可用 KV 容量（单 DP / 总容量） | `1,692,032` tokens | `1,975,168 / DP`（双 DP 合计 **`3,950,336`**） | 路由专家权重精确减半（`13.500→6.750 GiB`），单卡总重 `14.2652→7.5152 GiB`（实降 `47.32%`，推导明细见[EP 页](expert-parallel.md#落到标准部署qwen3-30b-a3b-的-ep4-专家分工)） |
| `c=1` TTFT / TPOT（`ms`） | `331.10` / **`77.90`** | `445.66` / `96.36` | TTFT `+34.60%`、TPOT `+18.46 ms (+23.70%)` |
| `c=16` 总吞吐 / 单卡效率（`tok/s`） | **`179.70`** / **`44.93`** | `149.45` / `18.68` | 总吞吐 `-16.83%`，单卡效率 `-58.4%` |
| 前缀缓存命中率（`c=16` 日志采样） | **`25.5%`** | `16.3%` / `17.8%`（双引擎） | 双 DP 各自维护独立 KV 池，前缀复用被分池稀释 |

把四项 DP 运行代价对号入座：

1. **单请求下 `DP1` 空闲陪跑。** `c=1` 运行快照记录 `DP0=1、DP1=0`；虽然 `DP1` 没有用户请求，但因 `Qwen3-30B-A3B` 的路由专家跨 8 卡仅放一份，`DP1` 仍须走 `execute_dummy_batch()` 同步进入每层跨组通信。本组对比观测到 `c=1` `TPOT` 净增 `+18.46 ms`（`TTFT` 增 `+114.56 ms`）；跨 DP 集合通信、空闲陪跑、机内高速互联（**HCCS**）与主机非统一内存访问（**NUMA**）绑核回退均可列为候选因素，现有采集缺少逐步通信与 NUMA 轨迹，尚不能确认各项是否存在净贡献或拆分各自份额。
2. **A2 无 LoRA 下 `ep_world_size = 8 < 16` 走 `ALLGATHER`，`dp_size > 1` 触发跨 DP 收集归约。** 源码在 A2 硬件画像下需要 `ep_world_size >= 16` 才切入 `MC2`；四卡 `DP=1, EP=4` 与八卡 `DP=2, EP=8` 均选中 `ALLGATHER`，且 `dp_size > 1` 仅在八卡双 DP 组触发每层沿 DP 通信组的 `all_gather`（收集两份激活与 router 分数）和收尾 `reduce_scatter`（而非 `AllToAll`），把两组的步频和通信绑定在一起。
3. **低中并发下的批度稀释与双池隔离。** `c=16` 均分给双 DP 后每组仅 `8` 个并发请求，单组矩阵计算批度减半，同时原本在单池里能复用的共享前缀被拆散到两个互不共享的 KV 池中（`c=16` 日志记录前缀命中率由单引擎 `25.5%` 变为双引擎 `16.3%` / `17.8%`），且宿主机 CPU 绑核因缺少拓扑亲和映射回退到全局分片模式（`global-slice`）；上述多项变化同时出现时，观测到 8 卡 `c=16` 总吞吐低于 4 卡（`149.45` vs `179.70 tok/s`）。
4. **实测边界。** 双 DP 解锁的 `3,950,336 tokens` 是显存容量上限而非吞吐拐点；`c=32` 仅是均分下让每 DP 回到 `16` 个请求的第一个对照点。因本次最高测到 `c=16` 且未采集 `EP=8` 逐步通信或 NUMA 流量轨迹，暂不能把 `+18.46 ms` 精确拆给陪跑、HCCS 或 NUMA，也不能未经实测宣称 `c=32` 必然反超。

## 常见场景的 DP 部署配方（复制即跑）

拿到一台 8 卡 `Ascend 910B3` 或双机集群，先按「稠密 vs MoE」「单组显存够不够」选型，再直接照抄对应配方启动：

**配方 A：单机双卡稠密模型内置 `DP=2, TP=1`（零跨组通信、零陪跑）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1
vllm serve Qwen/Qwen3-8B \
  --tensor-parallel-size 1 \
  --data-parallel-size 2 \
  --gpu-memory-utilization 0.88 \
  --port 8000
```

稠密模型启动期会自动调用 `reconfigure_for_independent_dp_rank()`，两组内部按 `DP = 1` 完全独立运行，单入口自动分流且零陪跑开销。

**配方 B-1：单机 8 卡 MoE 独立双副本（每副本 `TP=4 + EP=4`，零陪跑、双故障域）**

4 卡已能装下模型且 KV 容量足够时，按单套 `TP=4+EP=4` 实测吞吐与故障隔离架构外推（非双实例同机并发压测），优先拆成两个互不耦合的 `vllm serve` 进程（前置 Nginx / Envoy 分流），单请求延迟最低、互不拖累：

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3
vllm serve Qwen/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --gpu-memory-utilization 0.88 \
  --port 8000
```

在另一终端拉起第二副本占用后 4 张卡：

```bash
export ASCEND_RT_VISIBLE_DEVICES=4,5,6,7
vllm serve Qwen/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --gpu-memory-utilization 0.88 \
  --port 8001
```

**配方 B-2：单机 8 卡 MoE 单实例 `DP=2 + TP=4 + EP=8`（摊薄专家权重换 `3.95M` 大 KV 池）**

当长上下文并发顶满单副本 KV 池、急需把单卡路由专家权重再砍半（`14.27 → 7.52 GiB`）时再启用内置 `DP + EP`，并记得把全局排队阀门 `--max-num-queued-reqs` 设得不低于 `DP × max_num_seqs`：

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3,4,5,6,7
vllm serve Qwen/Qwen3-30B-A3B \
  --data-parallel-size 2 \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --gpu-memory-utilization 0.88 \
  --max-num-seqs 64 \
  --max-num-queued-reqs 256 \
  --dp-sync-interval 16 \
  --port 8000
```

**配方 C-1 / C-2：双机跨节点 `DP=2, dpl=1`（主节点提供 API，副节点 `--headless`）**

跨双机每台跑 1 组时，必须显式传 `--data-parallel-size-local 1`（`-dpl 1`），并把 `<HEAD_IP>` 替换为主节点互联 IP；若跑 MoE 跨机 RoCE，严禁同时开启 `--pipeline-parallel-size > 1`：

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3,4,5,6,7
vllm serve Qwen/Qwen3-30B-A3B \
  --data-parallel-size 2 \
  --data-parallel-size-local 1 \
  --data-parallel-address <HEAD_IP> \
  --data-parallel-rpc-port 13345 \
  --tensor-parallel-size 8 \
  --enable-expert-parallel \
  --port 8000
```

副节点加 `--headless` 且指定起始组号 `--data-parallel-start-rank 1`：

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3,4,5,6,7
vllm serve Qwen/Qwen3-30B-A3B \
  --headless \
  --data-parallel-size 2 \
  --data-parallel-size-local 1 \
  --data-parallel-start-rank 1 \
  --data-parallel-address <HEAD_IP> \
  --data-parallel-rpc-port 13345 \
  --tensor-parallel-size 8 \
  --enable-expert-parallel
```

补充参数口径：每个本地组连续占一个全局 DP 编号，本地 worker 总数为 $\text{local} \times \text{TP} \times \text{PP} \times \text{PCP}$（`PCP` 为预填充上下文并行）；`local = 0` 是低层“本进程无本地引擎”哨兵值而非关闭 DP。显式传 `--data-parallel-external-lb` 或 `--data-parallel-rank` 均会切入外部负载均衡（要求 `local` 为 `1` 或省略，仅用于 MoE 在线多实例）；非 `--headless` 节点在**同时确定 `data_parallel_size_local`** 的前提下显式传 `--data-parallel-start-rank`（`start_rank is not None`，含 `0`）才会推断混合负载均衡 `hybrid_lb`（其中 `local == 1` 自动切回 `external_lb`，`local == data_parallel_size` 则关闭 `hybrid_lb` 保持内置路由）。请求头传 `X-data-parallel-rank: 0` 可在内置 LB 下直指目标组；当 `DP = 1` 且 `local != 0` 时，`ParallelConfig` 会回退读取 `VLLM_DP_*` 环境变量（缺省 `VLLM_DP_SIZE = 1`）。

**配方 D：上线后两分钟日志核验**

开启 `VLLM_LOGGING_LEVEL=DEBUG` 或检查主服务日志，快速确认各 DP 组是否按预期分流、停波与唤醒：

```bash
grep -E "Engine 00[0-9]|Wave [0-9]+ finished|starting idle loop for wave|DP pause consensus reached" vllm.log | tail -n 30
```

## 多组 DP 部署边界与常见排障核对

按「运行期无前置断言拦截 → 静默稀释与口径错配 → 启动期硬拦截」三类整理多组 DP 上线前需核对的边界：

| 级别与场景 | 真实机制与触发边界 | 工程排查与处置 |
|---|---|---|
| **运行期无拦截：跨节点 RoCE 部署 MoE 同开 `PP > 1` 与 `DP > 1`** | 底层 MoeDistributeDispatch 不支持跨机 RoCE 下的 `PP + DP` 组合，且 `platform.py` / `ascend_config.py` **无任何 Python 启动期断言拦截**，进程过初始化后会在通信阶段挂死或报错 | 跨机 RoCE 部署 MoE 必须在 `PP = 1` 与 `DP = 1` 之间二选一；切勿把跨机 MoE 单台机器当成完整独立实例直接摘流 |
| **静默失衡：以为 MoE 每组独立或不开 EP 就不陪跑** | MoE 路由专家跨全部组只放一份（不开 EP 时按 $\text{DP}\times\text{TP}$ 切片仍横跨全组）；陪跑由 MoE + `DP > 1` 自动切入 `DPEngineCoreProc` 触发，无独立开关 | 只要是 MoE + `DP > 1`，就须按同波锁步规划延迟；4 卡已装得下且 KV 够用时，优先用配方 B-1 拆独立双副本 |
| **静默限流：`--max-num-queued-reqs` 按单组容量填小** | `--max-num-seqs` 按**单个 DP rank** 生效，而 `--max-num-queued-reqs` / `--max-num-queued-tokens` 在 `API Server` **跨全组全局合计**（超限返 HTTP `503`），且预填充未完成前按整条 prompt_len 保守计数 | 设 `--max-num-queued-reqs >= DP × max_num_seqs`（建议预留 1.5–2× 排队裕量），避免前端提前打回流量把后端 DP 组饿空 |
| **静默负扩展：低中并发盲目扩 DP 稀释批度与前缀池** | 假输入起点为 `1 + 草拟词数` 且可被对侧预填充补齐拉宽；停机检查默认每 `16` 步（含第 `1` 步），尾段最多空跑 `15` 步；低并发分池还会切薄批度、稀释前缀缓存命中（910B3 `c=16` 总吞吐 `179.70 → 149.45 tok/s`） | 仅在单组 KV 容量成硬瓶颈或稳态并发远超单组饱和点时再扩 MoE DP；另注意 `use_batched_dp_moe` 在上游 `deepep_low_latency`/`nixl_ep` + EP + `DP > 1` 会把缺省批上限压到 `256`，昇腾原生后端不受此分支影响 |
| **静默滞后：以为在途请求会跨组迁移，或新请求能唤醒运维暂停** | 请求派定后 KV 终生留在原组池（统计推送最小间隔 `100 ms`，单纯 KV 占用率变化而不伴随队列条数变化时不会立即主动推送）；自然停波由 `DPCoordinator` 广播 `START_DP_WAVE` 唤醒，但运维主动暂停共识会置位 `ignore_start_dp_wave=True` 丢弃普通唤醒 | 认站调试日志：`Wave %d finished, pausing engine loop.`、`EngineCore starting idle loop for wave %d.`、`DP pause consensus reached, ignoring START_DP_WAVE.`；运维暂停后须显式调 `resume_scheduler`（暂停共识未完成前调用抛 `RuntimeError: resume_scheduler called while pause is still in flight.`） |
| **启动期硬拦截：多机漏传 `-dpl` / `--headless` 或组合参数冲突** | 普通 `mp` 缺省取 `local = dp` 会在单机起多组导致卡数超配；`local > dp` 报 `must be <= data_parallel_size`；`--headless` 配 `local = 0` 报 `data_parallel_size_local must be > 0 in headless mode`；`data_parallel_hybrid_lb` 与 `--headless` / `external_lb` / 缺 `-dpl` 冲突；`X-data-parallel-rank` 越界抛 `ValueError: data_parallel_rank ... is out of range` | 双机务必显式配 `-dpl 1` 与副节点 `--headless` + `--data-parallel-start-rank`；外部路由核对请求头范围为 `[0, dp_size)` |
| **启动期硬拦截：`dyntra_lb_config` 越界开启** | 昇腾 DyntraLB 要求同时满足 `kv_role == "kv_consumer"`、`DP > 1`、`nnodes_within_dp == 1`，且互斥于 `enable_balance_scheduling` 与 `profiling_chunk_config`，违任一条在平台校验抛 `ValueError` | 仅在单机 PD 分离解码端且关闭均衡调度与分析分块时开启 DyntraLB |

## 对照源码

### 源码位置

- **上游 `vllm` 配置、排队阀门与拓扑校验**：`data_parallel_size`、`data_parallel_size_local`、`dp_sync_interval`（默认 `16`）、`use_batched_dp_moe`、`sync_dp_state`、`VLLM_DP_*` 环境变量回退与 `reconfigure_for_independent_dp_rank()` 见 `ced6857a` `vllm/config/parallel.py#L128-L1113` [C1]；前端全局排队阀门 `max_num_queued_reqs` / `max_num_queued_tokens` 见 `vllm/config/scheduler.py#L74-L114` [C2]；`EngineArgs` 多组/`hybrid_lb`/`external_lb`/`data_parallel_rank` 组合校验与派生见 `vllm/engine/arg_utils.py#L2160-L2315` [C3]。
- **上游 `vllm` 引擎波次与协调器**：MoE `DPEngineCoreProc` 与稠密分流、波次循环、`execute_dummy_batch()`、`START_DP_WAVE`、停波与 `ignore_start_dp_wave` 暂停恢复守卫见 `ced6857a` `vllm/v1/engine/core.py#L935-L2285` [C4]；`DPCoordinator` 负载收集（`min_stats_update_interval_ms = 100`）与波次广播见 `vllm/v1/engine/coordinator.py#L23-L265` [C5]。
- **昇腾 `vllm-ascend` 执行侧、缓冲与跨机禁配**：`dyntra_lb_config` 四条启动校验见 `c09d3e20` `vllm_ascend/platform.py#L1086-L1115` [C6]；`"dp"` 通信组 `50 MiB` HCCL 缓冲下限 `calculate_dp_buffer_size()` 与跳过全归约门控 `should_skip_allreduce_across_dp_group()` 见 `vllm_ascend/utils.py#L1266-L1435` [C7]；前向两行整数表 `_sync_metadata_across_dp` 与补齐判定见 `vllm_ascend/worker/model_runner_v1.py#L823-L884` [C8]，空闲陪跑入口 `NPUWorker.execute_dummy_batch()`（`log_memory_stats()`、`uniform_decode_query_len`、`skip_gdn_state_update=True`）与 `_should_build_dummy_attn_metadata` / `_dummy_run` 见 `vllm_ascend/worker/worker.py#L1278-L1282` 与 `vllm_ascend/worker/model_runner_v1.py#L3909-L3985`（来源 11–12）。
- **官方边界文档与 910B3 真机基线**：跨节点 RoCE 下 MoE 严禁同开 `PP > 1 × DP > 1` 见 `c09d3e20` `docs/source/user_guide/feature_guide/pipeline_parallel.md#L434-L441` [S9]；单机八卡 `Ascend 910B3` 上 `Qwen3-30B-A3B` 四卡 `TP4+EP4` 与八卡 `DP2+TP4+EP8` 的权重摊薄、双池 KV、延迟与前缀缓存实测日志见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md) [M10]。
- **推导与示意口径**：DP 通信组个数与成员数、常规一体式 MoE 部署每步必对齐、默认 `dp_sync_interval = 16` 下的尾段最多 `15` 步空跑，以及 `v0.30.0` 完整负载式（见上方版本切片 `core_client.py:1571`）在 KV 满载且满足 $N_{\text{api}} I_g \le W_g + R_g$ 条件下可化简为历史单前端 `4W + R`（历史例外 B `vllm@0fc695fc:vllm/v1/engine/core_client.py:1415`，另见 [DP 请求路由](dp-request-routing.md)）均由公式与步距取模严格推出 [D]；`8` 条请求、`10 GB / 100 GB` 权重、`8` 专家、打分条数与双机 3D `A/B` 演示（每请求 `4` token、缩为 `8` 通道、示意回复「好的」/「缓存」，对应本地场景源 `src/app/wiki/scene-parallel-strategy.ts` 与历史单前端 `4W + R` 规则）为教学示意设定 [A]；经典公式等待数乘 `4` 对应预填充预算开销属辅助理解解释 [I]。`v0.30.0` → `v0.32.0rc` → `v0.34.0` → `main` 四版本演进矩阵详见上方版本切片。

**待核：**

- `dummy batch` 在不同注意力后端与各计算图模式下的完整算子级耗时占比。
- 单组未进入对齐 `All-Reduce` 或跨机 RoCE 误开 `PP > 1 × DP > 1` 时，HCCL / MoeDistributeDispatch 实际打印的底层超时与错误码文本（缺实机故障日志）。
- 仅依赖 `VLLM_DP_*` 环境变量回退而不传显式 CLI 参数启动在线多组服务的端到端设备验收。
