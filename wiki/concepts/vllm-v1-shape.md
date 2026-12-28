---
id: vllm-v1-shape
title: vLLM V1 的形状：请求、调度计划和执行结果怎样在组件之间循环
type: concept
legacyAnchors:
  常见误解: 一次调度要把多少数据送到卡上
  生产边界与防坑速查表: 哪些启动设置会改变执行方式
  放到-glm-双机r1-的一个-token-绕一圈: 跨节点专家并行时请求怎样绕完一步
summary: >-
  vLLM V1 把在线推理服务拆成前端、EngineCore、Worker 三类角色：前端管文本与分词，EngineCore 每步排定调度计划并更新进度，Executor
  驱动各卡 Worker 执行前向与采样。本页以 v0.30.0 下的 Qwen3-8B 单组循环与 Qwen3-30B-A3B 多组 MoE 陪跑为主线，厘清两道跨进程边界与生产防坑要点。
aliases:
  - vLLM 的形状
  - vLLM V1 架构
  - vLLM 进程结构
  - AsyncLLM
  - Executor
  - 执行器
  - SchedulerOutput
  - 架构总览
  - ModelRunnerOutput
  - EngineCoreRequest
  - EngineCoreOutputs
  - 三角色循环
  - V1 引擎循环
  - UniprocExecutor
  - MultiprocExecutor
  - EngineCoreClient
chapters:
  - '10'
order: 10
sources:
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'https://huggingface.co/Qwen/Qwen3-30B-A3B/raw/main/config.json'
  - 'vllm@ced6857a:vllm/v1/engine/async_llm.py#L361-L435'
  - 'vllm@ced6857a:vllm/v1/engine/async_llm.py#L785-L840'
  - 'vllm@ced6857a:vllm/v1/engine/__init__.py#L107-L280'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L108-L240'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L589-L744'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L1403-L1477'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L2181-L2226'
  - 'vllm@ced6857a:vllm/config/vllm.py#L589-L610'
  - 'vllm@ced6857a:vllm/v1/executor/abstract.py#L38-L130'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L1143-L1192'
  - 'vllm@ced6857a:vllm/v1/executor/multiproc_executor.py#L340-L424'
  - 'vllm@62d4bc3c:vllm/v1/executor/multiproc_executor.py#L683-L702'
  - 'vllm@62d4bc3c:vllm/v1/executor/uniproc_executor.py#L51-L96'
  - 'vllm@ced6857a:vllm/v1/worker/worker_base.py#L166-L265'
  - 'vllm@ced6857a:vllm/v1/core/sched/output.py#L37-L260'
  - 'vllm@ced6857a:vllm/v1/outputs.py#L324-L360'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1627-L1669'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_utils.py#L2744-L2773'
  - 'vllm@ced6857a:vllm/v1/worker/gpu_model_runner.py#L2088-L2112'
  - 'vllm@ced6857a:vllm/v1/structured_output/__init__.py#L39-L80'
  - 'vllm@ced6857a:vllm/v1/engine/exceptions.py#L12-L20'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1763-L1773'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_use_v2_model_runner.py#L18-L48'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L498-L525'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L774-L852'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1450-L1488'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L3797-L3818'
  - 'raw:sha256-ab2bbd77ec992e0d762bbf590be554959f66a50bb412382e5dc353b4c83f4ab2.md#L1-L2283'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1320-L1355'
relations:
  - to: request-overview
    kind: builds-on
    note: 先看单条请求从文字到生成词的端到端全景，再拆解背后的三角色组件循环
  - to: kv-cache
    kind: builds-on
    note: KV cache 留在卡上按块复用，决定了 EngineCore 只传轻账本、Worker 就地算张量的分工
  - to: continuous-batching
    kind: builds-on
    note: 每一圈调度循环把多条请求动态拼成同一批次，先了解连续批处理再看 EngineCore 循环
  - to: paged-attention
    kind: builds-on
    note: 分页块管理让调度器手里只记块号、Worker 用块表寻址，构成两道边界的职责分界
  - to: async-scheduling
    kind: builds-on
    note: 异步调度把相邻两步的排程与前向叠在一起，解释批次队列与占位 token 记账
verified:
  - releases/v0.30.0
evidence: C
contradicts: []
updated: '2026-12-02'
origin: gap
rawSources:
  - >-
    raw/sha256-65fbc007fb1114267e26e4c02bbadeb4e41c414f8ae919ab8f18a6ca052b4e13.md
  - >-
    raw/sha256-ab2bbd77ec992e0d762bbf590be554959f66a50bb412382e5dc353b4c83f4ab2.md
---

## vLLM 怎样把一条请求变成一步一步的计算？

从发出问题到读到第一个字，请求会经过三个角色。 **前端**（API Server，对外提供网络接口的服务入口）把用户文字切成词元编号（[token](token.md)），再把模型吐出的编号拼回文字；**EngineCore**（引擎核心）记着每条请求算到了哪里，每一步排出一份**调度计划**；**Worker**（每张加速卡对应的执行单元）按计划在卡上跑神经网络计算（**前向**）并选出下一个词元（**采样**），再把**执行结果**交回 EngineCore 更新进度。

这个循环每转一圈叫**一步**（step）：先排一次计划，再跑完计划里的卡上计算。已完成提示词处理的生成请求，在本步被排上且完成采样时会产出新 token；仍在排队、被抢占，或长提示词本步还没算完的请求，这一圈不会向前端吐出新词。

把三类角色拆开后，前端收发网络请求、EngineCore 排下一步计划与卡上算子执行可以同时推进。代价是分到不同进程后，交接内容都要打包成消息走队列传递，并在两边各自维护请求进度。哪些角色会独立成进程，见[引擎进程](engine-processes.md)。

下面这张立体拆解图画的是典型的多进程（`mp`）部署分工：左侧 API Server 管文本与分词，中央 EngineCore 维护请求进度和块号，右侧 NPU（昇腾神经网络处理器）Worker 就地读写常驻 HBM（卡上高带宽显存）的权重与 [KV cache](kv-cache.md)（历史键值缓存）。单卡默认拓扑（`uni`）则会把 Worker 直接放进 EngineCore 同一进程内：

```wiki-diagram
file: vllm-v1-plate-cutaway
```

图中各部件的职责很清楚：

- **前端**：接收客户端发来的 HTTP（超文本传输协议）请求，套入对话格式（聊天模板），用分词器把文字切成 token 编号，打包交给 EngineCore；收到结果后再反分词，一段段流式推回客户端。前端里统筹收发的对象叫 `AsyncLLM`（异步引擎接口）。进门校验与限流细节见[API server 入口](api-server-entry.md)。
- **Scheduler**（调度器）：住在 EngineCore 里，每步拍板「本步算哪些请求、每条算几个 token、新借哪些 KV cache 块」。KV cache 保存着前面位置算出的历史键值，供后续注意力层读取；真实张量按固定大小的块留在卡上，Scheduler 手里只记整数块号。
- **Executor**（执行器）：也住在 EngineCore 里，只负责传话——把同一份调度计划发给它管理的每个 Worker，再把执行结果收回来，本身不参与排程。
- **Worker**：每张卡对应一个。它内部的 Model Runner（模型运行器，`v0.30.0` 昇腾主基线默认实现为 `NPUModelRunner`）负责把轻量的调度计划翻译成卡上输入张量，驱动模型前向并采样出新 token。权重和 KV cache 张量都留在卡上，只有 Worker 直接触碰。
- **按结果更新进度**：仍由 Scheduler 完成，把新采出的 token 追加到对应请求的序列末尾，判断哪些请求到达停止条件，随后开启下一步排程。

图里右侧只画出了一张卡上的 Worker 剖面；多卡并行时，同一执行组内的所有 Worker 都会收到同一份调度计划。

由此可见，同一条请求在三处呈现不同形态：**前端管文本与流式收发，EngineCore 管请求进度和块分配，Worker 管卡上张量计算。** 在本页的纯文本主干例子里，EngineCore 只记 token 编号、已算位置数与块号，由 Worker 展开成输入张量。遇到多模态或向量任务时，跨进程消息也会按需携带张量：下行请求可附带预计算嵌入或多模态媒体特征（按哈希复用编码结果的机制见[多模态视觉编码与特征缓存](multimodal-encoder-cache.md)），上行结果也可返回池化（pooling，把整段序列压成单个表示向量）张量。读源码时，分辨模块归属最稳的办法就是看它在「排请求进度」还是在「跑卡上计算」。

## 为什么拆成三种角色？代价在哪？

三件事的瓶颈完全不同，塞进同一个循环会互相拖慢：

- **前端**同时挂着大量客户端连接，时间主要花在等待网络收发与主机 CPU 字符串处理；
- **EngineCore** 要在极短时间内排出下一步计划，最怕被重活卡住主线程；
- **Worker** 绝大部分时间都在驱动并等待加速卡完成矩阵运算。

拆开之后，三者流水线交叠，更重要的是**权重和缓存留在卡上，进程间传递调度计划和结果**。以 `v0.30.0` 主基线下的 **Qwen3-8B** 为例：按模型结构复算，BF16（16 位脑浮点）权重理论体积约 `15.3 GiB`（`15.256 GiB`），Atlas 800T A2（910B3）单卡实测权重占用为 `15.29 GiB`（见[910B3 实测](../sources/ascend-910b3-measured-baseline.md#算子微观剖析与全拓扑端到端账本)）。单卡 `TP=1`（张量并行度为 1，即不切分单层权重）启动后，权重与 KV 池常驻 NPU HBM；每步跨边界下发的调度计划只有请求 ID、token 编号、采样参数、本步 token 计数与新借块号，体积只有几百字节到几千字节。

拆分的代价集中在三处：

1. **跨进程消息需要序列化打包。** 前端与 EngineCore 之间通过本机 IPC（进程间通信套接字）或跨机 TCP（传输控制协议）网络连接收发 ZMQ（ZeroMQ 轻量级消息队列）消息；多卡部署下 EngineCore 与本地 Worker 之间走共享内存广播队列（细节见[进程之间的四条通道](request-call-chain.md#进程之间的四条通道)）。各进程不直接共享 Python 请求对象。
2. **请求资料在两边各存一份，续步只发差量。** 请求首次被排上时，计划携带完整资料（提示词 token 编号、采样参数、初始块号），Worker 把它缓存在本地持久批次里；后续每步只发变化量，包括新借块号、已算进度、从抢占恢复的请求集合（`resumed_req_ids`）与输出计数（`num_output_tokens`，默认第一代模型运行器下对上一步未调度的请求还会补传 `all_token_ids` 供连接器同步）。请求结束时，EngineCore 把编号放进下一份计划的 `finished_req_ids`，通知 Worker 清理本地缓存。
   - **边界与例外**：续步消息里的 `CachedRequestData.new_token_ids` 在 `v0.30.0` 中仅当开启流水线并行（PP，把模型不同层切到不同卡接力计算）**且关闭异步调度**时才填充新增 token 编号；PP 叠加异步调度改走设备端广播，非 PP 场景下该字段恒为空列表。因此核验当步真实输入时，必须把差量计划与 Worker 本地缓存合起来看。
3. **每跑一步都要跨两次边界。** 调度计划往下发一次，采样结果往上收一次。开启异步调度后，EngineCore 可以在卡上算当前步的同时提前排下一步，把跨边界通信藏进前向耗时里（见[异步调度](async-scheduling.md)）。

本页只讲组件分工和这个循环。相邻的几个问题各有专页：

| 想弄清的问题 | 去哪一页 |
| --- | --- |
| 这些角色各在哪个进程、多卡/跨机一共有几个进程 | [引擎进程](engine-processes.md) |
| 每一站从哪个函数进、走哪条通道、报错时停在哪 | [请求调用链](request-call-chain.md) |
| 哪些部件换成了昇腾的实现、从哪几处接进来 | [vllm-ascend 如何接入 vLLM](vllm-ascend-overview.md) |
| 循环开始前，Worker 怎样起设备、装权重、建缓存池 | [NPUWorker 启动](npu-worker-lifecycle.md) |

计划里的块号从哪个池子借、什么时候还，见 [KV 块分配](vllm-kv-block-allocation.md)。

## EngineCore 的循环每转一圈做什么？

直觉图里那条「下一步」的虚线，在源码里是 EngineCore 进程主线程上一个不停转的循环（**忙循环**，busy loop）：没有请求要算时阻塞在输入队列上等待；有请求就跑一步。端到端标准主干见[请求总览](request-overview.md)，圈里的数字标出从进门到吐字的七个关键站：

```wiki-diagram
file: vllm-v1-shape-loop
```

①⑦ 在前端进程，②⑥ 在 EngineCore 进程，③④⑤ 在每个 Worker 进程。

1. **② 排计划。** Scheduler 排出这一步的调度计划，排程规则见 [Scheduler](vllm-scheduler.md)。
2. **两次调用。** Executor 先让每个 Worker 做 ③ 准备输入和 ④ 逐层前向，再调 ⑤ 采样（池化或空步等直接返回分支除外）：同步 `step()` 下先等待 `execute_model` 返回 `None` 再发 `sample_tokens`；默认异步 `step_with_batch_queue()` 下普通步直接异步提交 `sample_tokens`，仅当存在结构化输出跨步依赖时才把采样延后到前批更新之后。未挂接 KV 或编码器连接器汇总器（`kv_output_aggregator` / `ec_output_aggregator`）时，常规单组只收 `output_rank`（如 0 号张量并行卡 `TP0`）的一份回传；PP 与 KV connector（跨实例键值传输连接器）规则见[引擎进程](engine-processes.md)。
3. **⑥ 按结果更新。** Scheduler 把新 token 追加到各请求上并检查停止条件；结束的请求把块号还回池子，编号记进结束名单。
4. **⑦ 送回前端。** 新 token 编号经 EngineCore 的后台线程发回前端。

为什么拆成两次调用、两次之间 EngineCore 顺手做什么，见[一步之内：EngineCore 给 worker 发两次调用](request-call-chain.md#一步之内enginecore-给-worker-发两次调用)。开启异步调度时，EngineCore 不等本步结果就先排下一步，把相邻两圈叠在一起；循环分支与占位记录分别见[异步调度](async-scheduling.md)与 [EngineCore](vllm-engine-core.md)。

## 两道边界上，每一圈交接什么？

把三类角色的跨线载荷与三种执行拓扑放在一起看，整个 V1 架构就是「重权重与 KV 张量留卡不动，进程间传递调度计划与增量编号」：

```wiki-diagram
file: vllm-v1-shape-fig-separation
```

| 边界与方向 | 消息类型 | 携带载荷（纯文本主干） | 关键边界规则 |
| --- | --- | --- | --- |
| **边界 1 下行**（前端 → EngineCore） | `EngineCoreRequest` | 请求 ID、提示词 token 编号、采样参数、可选指定 DP（数据并行，多组引擎各自接客）组 | 多数不指定 DP 组，由前端按负载打分选组（见 [Data parallel](data-parallel.md)）；**两边都不传文字** |
| **边界 1 上行**（EngineCore → 前端） | `EngineCoreOutputs` | 每条请求本步的新 token 编号，结束时附结束原因 | 分词、增量反分词与跨 token 停止串匹配只在前端做；EngineCore 另载分词器仅用于编译结构化输出（按语法约束采样）的语法掩码表 |
| **边界 2 下行**（EngineCore → Worker） | `SchedulerOutput` | 首步 `scheduled_new_reqs` 带提示词、采样参数与初始块号；连续运行时 `scheduled_cached_reqs` 传新增块号、已算进度与 `num_output_tokens`，恢复请求另按模型运行器代际处理；另附 `finished_req_ids`、本步 token 计数与投机草稿 `scheduled_spec_decode_tokens` | 此线同时是**责任边界**：过线时只定「算哪些 token、写哪些块」，卡上排布与通信归 Worker（`vllm-ascend` 主要接在线下，见[五个扩展点](vllm-ascend-overview.md#两边各管什么五个扩展点)） |
| **边界 2 上行**（Worker → EngineCore） | `ModelRunnerOutput` | 本步请求列表、批次行映射、每条请求新采样出的 token 编号 | 投机解码下每条请求单步可交回多个 token；未启用 KV / EC 汇总器时，常规单组仅由 `output_rank`（`TP0`）交回 |

**夹在中间的 Executor 只传话，不排调度。** 它按方法名驱动 Worker 完成起设备、加载模型、报规格、查显存、建缓存、预热、前向、采样与取回草稿 token 等调用。正常生成一步主要发前向与采样两次调用（同步投机另增取回草稿，空步与池化走各自返回分支）。普通 Ascend 配置下默认三选一（完整规则见[executor 决定 Worker 是不是独立进程](engine-processes.md#executor-决定-worker-是不是独立进程)）：

- **单卡 `TP=1`**：默认单进程 `UniProcExecutor`（别名 `UniprocExecutor`），Worker 直接住在执行器所在的 EngineCore 进程内，边界变为进程内调用；
- **多卡**：默认多进程 `MultiprocExecutor`，每卡起一个 Worker 子进程，计划写进共享内存广播队列 1 次供全体同读；
- **Ray 集群**：也可交由 Ray（分布式编排框架）托管 Worker。

启用 DP 叠加 MoE（混合专家模型，每层只激活少数专家子网）时，EngineCore 的 DP 步循环（`DPEngineCoreProc`）在每步结束后会检查同步：若本组本步未执行请求、集群仍有未完工作且执行器未休眠（`not model_executor.is_sleeping`），就调 `execute_dummy_batch` 让本组跑一次空批次陪其他组进出专家通信（见 [Data parallel](data-parallel.md)）。

## 哪些东西启动时建好，哪些每一圈都在变？

纯文本每步之所以只需传递增量信息，是因为重资源在接请求前已全部就位。启动分四步收敛：先建 Executor 拉起 Worker 装本卡权重 → 收集每层缓存规格与试跑后剩余显存 → 在当前 EngineCore 收齐各 Worker 配置后取全局最小块数 `min(num_blocks)`，一次切出 KV 张量池并预热录图 → 最后才建 Scheduler 接管块号池。逐站细节见 [NPUWorker 启动](npu-worker-lifecycle.md)。

缓存规格由模型各注意力层自己上报。在标准 **Qwen3-8B** 中，36 层同属 GQA（分组查询注意力，多个查询头共享一组键值头），报出统一块长与键值宽度，每层各自持有本层 KV 张量；遇到含滑窗注意力或线性递推状态的混合模型时，不同层族也可上报多套规格。服务就绪后，每圈只改请求进度、批次输入与历史状态；请求结束只归还块号，权重常驻复用。因此 KV cache 天然横跨两边——EngineCore 管整数块号，Worker 靠 [block table](block-table.md)（块表）把位置换算为卡上槽位。

## vllm-ascend 接在这个形状的哪几处？

`vllm-ascend` 沿用上游循环，主要替换 Worker 一侧实现并局部改写引擎侧函数：平台对象按硬件画像将 Worker 定为 `NPUWorker`；`NPUWorker` 创建继承自上游的昇腾版 Model Runner；模型层与注意力/MoE 融合层落在昇腾包内。**进程边界不等于两仓分界**：EngineCore 里也跑着昇腾全局补丁改过的配置与块分组函数，Worker 里也大量复用上游逻辑（见 [vllm-ascend 如何接入 vLLM](vllm-ascend-overview.md) 与[逐进程打补丁](engine-processes.md#补丁和配置为什么要每个进程各做一遍)）。

阅读源码时还要区分「V1 引擎」与「Model Runner 代际」：V1 引擎规定三角色循环；Model Runner 则是 Worker 内部组织张量与前向的实现。在 `v0.30.0` 主基线下默认走第一代 `NPUModelRunner`（简称 MRV1），显式设置环境变量 `VLLM_USE_V2_MODEL_RUNNER=1` 才切第二代（简称 MRV2，详见 [Model Runner V2](model-runner-v2.md) 与文末版本差异）；外层 V1 循环始终不变。

## 标准主干走读：Qwen3-8B 的三角色极简主循环

在 `v0.30.0` 主基线下，单卡（`TP=1`）或单机多卡（`TP=2/4`）部署 **Qwen3-8B** 时，V1 循环最干净：

- **角色与进程形态**：单卡 `TP=1` 默认用 `UniProcExecutor`（1 个 API Server + 1 个内置 Worker 的 EngineCore，共 2 进程）；多卡 `TP=N` 切 `MultiprocExecutor`（1 前端 + 1 EngineCore + $N$ 独立 Worker），**无 DP 协调器，也无跨 DP 空批次陪跑**。
- **一步闭环（普通生成步）**：API Server 分词入队后，Scheduler 从 `BlockPool`（整数块号池，昇腾默认每个普通逻辑块容纳 `128` 个 token）借出块号排步。Executor 依次下发 `execute_model`（单一注意力组且无微批拆分时，全 36 层 GQA 共用 1 份注意力元数据 `AscendMetadata`）与 `sample_tokens`（未开投机草稿时每条请求采样 1 个 `next_token_id`），无连接器汇总器时仅 `output_rank` 回传结果。已完成提示词处理的普通生成步给每条请求产出 1 个新 token 并流式推回客户端；若长提示词启用分块预填充且本步只算完其中一段（`optimistic_seq_lens < num_tokens`），Runner 会按 `discard_request_mask` 丢弃采样结果，前端本步不会收到新 token。空闲时 EngineCore 直接阻塞等新消息。

## 跨节点专家并行时，请求怎样绕完一步

当模型扩大为跨组 DP + EP（专家并行，把 MoE 路由专家分散到全部加速卡）部署时，三角色循环之上会叠加多组 EngineCore、DP 协调器与空闲组陪跑机制。以 `v0.30.0` 主基线上的 **Qwen3-30B-A3B**（48 层 MoE、每层 128 个路由专家每次选 8 个，部署为 `DP=2 × TP=4 / EP=8`，共 8 张卡）为例：全集群共 **12 个角色进程**——1 个 API Server、1 个 DP 协调器、2 个 EngineCore（`DP0`、`DP1` 各管 4 卡）与 8 个 Worker（每卡分担 `128 ÷ 8 = 16` 个路由专家，完整进程公式见[跨节点专家并行需要多少进程](engine-processes.md#跨节点专家并行需要多少进程)）。

当集群空闲、仅有一条短请求进入 `DP0` 时，它在七步里的流转与单组部署只有两处增量差异：

| 步序与角色 | 在 DP2 × TP4 / EP8 下的流转动作 | 延伸出处 |
| --- | --- | --- |
| **1. 前端**（API server） | 分词打包采样参数；`DP0` 与 `DP1` 皆空、打分均为 0，请求落入 `DP0` | [DP 请求路由](dp-request-routing.md) |
| **2. 排计划**（`DP0` Scheduler） | 首次调度带完整资料与初始块号（`block_size = 128`），从 `DP0` 块池借块 | [KV 块分配](vllm-kv-block-allocation.md) |
| **3. 广播 4 卡**（`DP0` Executor） | 计划写共享内存 1 次，`DP0` 内 4 个 Worker 同读并拼出相同输入，各卡只差权重分片 | [请求调用链](request-call-chain.md) |
| **4. `DP1` 陪跑**（`DP1` 4 卡） | `DP1` 零请求，但 128 个专家分散在全部 8 卡上，`DP1` 每步调 `execute_dummy_batch` 一起进出 EP 通信 | [Data parallel](data-parallel.md) |
| **5. 前向与采样**（Worker） | 第 1 次调 `execute_model` 前向，第 2 次调 `sample_tokens` 采样；仅 `DP0` 的 `TP0` 回传结果 | [NPUModelRunner](npu-model-runner.md) |
| **6. 更新进度**（`DP0` Scheduler） | 追加新 token；结束时归还块号并写入下步 `finished_req_ids`，通知本组 4 卡清缓存 | [请求收尾](request-teardown.md) |
| **7. 回到前端**（API server） | 增量反分词并流式推送 SSE（服务端事件流）；`DP0` 运行数减 1 并更新后续路由打分 | [流式输出](streaming-output.md) |

如果需要对照历史双机 16 卡异构混合模型 **GLM-5.3-Flash**（`TP8 / DP2 / EP16`、20 个角色进程、5 缓存组与 3 步 MTP 多词预测验证）的完整逐站数字，请直接阅读独立案例分册：[GLM-5.3-Flash 昇腾运行器与两步步进实录](glm-5-3-flash-ascend-runtime.md#输入打包npumodelrunner-两步步进与逐层算子映射)与[双机部署前提](glm-5-3-flash-two-node.md#部署前提)。

## 一次调度要把多少数据送到卡上

普通文本请求首次调度时会发送完整资料，连续调度时只需发送增量。抢占后恢复是例外。第一代模型运行器（MRV1）通过 `scheduled_cached_reqs` 的 `resumed_req_ids` 标记恢复，上一步未调度时还补发完整 token ID。第二代模型运行器（MRV2）把恢复请求并入 `scheduled_new_reqs`。Scheduler 在 Executor 被调用之前就已排好计划，后者负责广播和收回结果。同一执行组的 Worker 按同一份计划准备输入，再在层内分工。模型权重和历史 KV 一直由 Worker 管理，单进程执行器下也遵循这一分工。

前端用 `asyncio` 事件循环处理连接，EngineCore 在主循环外还有后台收发线程。异步调度描述的是相邻步之间的重叠，不能据此推断所有进程都采用相同的并发方式。跨机 EP 下，单台机器还可能只持有部分路由专家。

## 哪些启动设置会改变执行方式

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **误把 `CachedRequestData.new_token_ids` 当成全部输入** | `v0.30.0` 中该字段仅在「开启 PP 且关闭异步调度」时填充；非 PP 或 PP+异步均为空列表 | 抓包或排障核验当步输入时，必须结合 Worker 本地持久批次缓存与差量计划联合排查 |
| **混淆 V1 引擎与 Model Runner 代际** | V1 引擎循环固定不变；`v0.30.0` 默认 MRV1，设 `VLLM_USE_V2_MODEL_RUNNER=1` 才切 MRV2 | 排查 Runner 问题须先确认实际 Runner 代际（见下方版本差异与 [Model Runner V2](model-runner-v2.md)） |
| **单卡 `TP=1` 仍按多进程排查 Worker 日志** | 全服务卡数 `world_size_across_dp == 1` 且未显式指定后端时，默认走 `UniProcExecutor` | Worker 就在 EngineCore 进程内，进程列表看不到独立 `VllmWorker` 并非启动异常 |
| **跨 DP+EP 空闲组通信挂死或超时** | MoE 开 DP+EP 时空闲组须跑 `execute_dummy_batch`；单次 `execute_model` / `sample_tokens` 各自独立计 RPC（远程过程调用）超时 | 出现 `RPC call to execute_model timed out` 时，优先核对两台机器步调同步、网卡配置与超长 prefill 耗时 |
| **前端报 `EngineDeadError` 只盯前端日志** | EngineCore 崩溃退出时，前端仅抛出 `EngineCore encountered an issue` 包装异常 | 根因一定在上方 EngineCore 或对应 Worker 的堆栈里，先按[请求调用链](request-call-chain.md#出问题时判断它停在哪一站)定位进程 |

## 对照源码

### 怎么开

V1 循环本身不是开关，可调的是部署拓扑与执行器：

- **Executor 选型**：`--distributed-executor-backend` 未指定时按全服务卡数、Ray 环境与平台条件自动选 `uni`、`mp` 或 `ray`（详见[引擎进程](engine-processes.md#怎么开)）。
- **多 EngineCore 与无前端节点**：由 DP 参数与 `--headless` 控制（见[引擎进程](engine-processes.md#怎么开)）。
- **批次队列长度**：`max_concurrent_batches` 由 PP 大小、异步调度与 Runner 代际共同决定（大于 1 走 `step_with_batch_queue`，否则走 `step`，见 [EngineCore](vllm-engine-core.md#怎么开)）。
- **Worker 与 Runner**：`worker_cls` 为 `auto` 时由 `NPUPlatform` 按 `HardwareProfile` 选定 `NPUWorker`；启动日志会打印 `Initializing a V1 LLM engine (v…) with config: …` 供核对配置。

### 会报什么错

| 报错 | 在哪一侧 | 说明什么 |
| --- | --- | --- |
| `EngineCore encountered an issue. See stack trace (above) for the root cause.` | 前端（`EngineDeadError`） | EngineCore 已退出，前端无法恢复；根因见上方 EngineCore 或 Worker 堆栈 |
| `RPC call to execute_model timed out.` | EngineCore 的 Executor | Worker 在等待预算内未回话；`execute_model` 与 `sample_tokens` 每次调用独立计时 |
| `Worker failed with error '…', please check the stack trace above for the root cause` | EngineCore 的 Executor | 回话 Worker 执行抛异常，引号内为具体错误信息 |
| `Worker proc … died unexpectedly, shutting down executor.`，随后 `Executor failed.` | EngineCore 的 Executor | Worker 子进程意外退出，Executor 标记失败并拒绝后续调用 |

### 开销和什么时候别开

- **跨边界开销**：正常生成一步广播前向与采样两次调用，指定 Worker 分别响应；前端与 EngineCore 用 `msgpack`（轻量二进制序列化格式）编码，Worker 缓存请求资料、计划只发差量正是为了压小这笔开销。
- **单卡 `uni` vs 多卡 `mp` / `ray`**：单卡默认 `uni` 省去独立子进程与共享内存队列；多机编排已用 Ray 时可选 `ray`，常规多机 DP 也可各节点直起本地 `mp`。
- **异步调度**：把跨进程等待隐藏到前向背后，代价是调度先记占位；排障需同步回执时可临时 `--no-async-scheduling`（见[异步调度](async-scheduling.md)）。

### 源码位置

- **模型维度与设计底稿**：`Qwen3-8B`（36 层 GQA、BF16 理论权重 `15.256 GiB`）与 `Qwen3-30B-A3B`（48 层、128 专家）结构维度取自官方 `config.json` [S1][S2]；离线整理底稿见快照 [S30]。
- **前端与边界 1（`v0.30.0`）**：`AsyncLLM.add_request` 登记输出队列并下发，`output_handler` 后台收结果 [C3]；`EngineCoreRequest` / `EngineCoreOutputs` 消息结构见 `v1/engine/__init__.py` [C5]；前端失效异常 `EngineDeadError` 见 `exceptions.py`，EngineCore 为结构化输出加载分词器见 `structured_output/__init__.py`。
- **EngineCore 循环、Executor 与边界 2**：先建 Executor、收敛全局最小块数 `min(num_blocks)`、最后建 Scheduler 见 `core.py` 与 `kv_cache_utils.py` [C6]；`step` / `step_with_batch_queue`、忙循环与 DP 空批次 `execute_dummy_batch` 见 `core.py` [C7][C9]；`MultiprocExecutor` 广播、仅 `output_rank` 回传及超时封装、`UniProcExecutor` 与 `SchedulerOutput` / `ModelRunnerOutput` 字段见对应模块 [C13][C17]。
- **昇腾 Worker 选型与 Runner 路径**：`NPUPlatform` 按 `HardwareProfile` 指定 `NPUWorker`、`patch_use_v2_model_runner.py` 决定 MRV1/MRV2、`NPUWorker.init_device` / `execute_model` / `sample_tokens` 与 `NPUModelRunner` 部分 prefill 丢弃采样和单注意力组元数据见 `vllm-ascend@c09d3e20` [C24][C27]。
- **推导口径与待核项**：`Qwen3-30B-A3B` 在 `DP2 × TP4 / EP8` 下的 12 个角色进程与每卡 16 专家由并行维度与 `config.json` 推出 [D]；「三类角色瓶颈不同」为架构拆分动机归纳 [A]；跨边界序列化与两次 RPC 广播耗时占比随负载与卡数变化，需现场实测 [I]。待核：不同并行拓扑下 `msgpack` 编码与共享内存广播在单步总耗时中的精确占比。
