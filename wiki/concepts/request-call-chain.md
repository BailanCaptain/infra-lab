---
id: request-call-chain
title: 一条请求的代码路径：七站各在哪个进程、经过哪些函数
type: concept
legacyAnchors:
  同一条请求第-1-步和第-2-步走的分支不同: 同一请求在预填充和解码中怎样分流
  同一请求在预填充和投机验证中怎样分流: 同一请求在预填充和解码中怎样分流
  怎么开: 离线接口与三层超时配置
  会报什么错: 异常签名与命令行定站
  常见误解: 超时参数崩溃冒泡与线上排障边界
  生产边界与防坑速查表: 超时参数崩溃冒泡与线上排障边界
summary: >-
  把单条生成请求的七站落回代码：前端注册输出队列与反分词器后经 ZMQ 提交给 EngineCore，EngineCore 排步并驱动 Worker 准备输入、跑前向并按同步/异步双 RPC 路径触发采样回传 token；结合日志前缀、traceback 与三层超时定位故障站点。
aliases:
  - 调用链
  - call chain
  - 请求路径
  - 请求调用链
  - 一次请求的调用链
  - 请求调用链：从调度计划到模型输出
  - execute_model 链路
  - 代码路径
  - 按 traceback 认站
  - 请求停在哪一站
  - VLLM_EXECUTE_MODEL_TIMEOUT_SECONDS
  - VLLM_RPC_TIMEOUT
  - HCCL_CONNECT_TIMEOUT
  - HCCL_EXEC_TIMEOUT
  - LLM.enqueue
  - LLM.enqueue_chat
  - wait_for_completion
  - LLM.collective_rpc
  - LLM.apply_model
  - ZMQ 通道
  - RPC
  - 远程过程调用
  - Remote Procedure Call
  - RPC 超时
chapters:
  - '03'
order: 10
sources:
  - 'vllm@ced6857a:vllm/entrypoints/openai/chat_completion/serving.py#L242-L340'
  - 'vllm@ced6857a:vllm/v1/engine/async_llm.py#L361-L450'
  - 'vllm@ced6857a:vllm/v1/engine/core_client.py#L545-L600'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L589-L730'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L1400-L1500'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L1996-L2220'
  - 'vllm@ced6857a:vllm/config/vllm.py#L588-L610'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L560-L1050'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1600-L1950'
  - 'vllm@ced6857a:vllm/v1/core/sched/async_scheduler.py#L12-L70'
  - 'vllm@ced6857a:vllm/v1/executor/multiproc_executor.py#L345-L448'
  - 'vllm@ced6857a:vllm/v1/executor/multiproc_executor.py#L1025-L1090'
  - 'vllm@62d4bc3c:vllm/v1/executor/uniproc_executor.py#L50-L117'
  - 'vllm@ced6857a:vllm/v1/engine/output_processor.py#L629-L735'
  - 'vllm@ced6857a:vllm/entrypoints/llm.py#L483-L610'
  - 'vllm@ced6857a:vllm/entrypoints/llm.py#L706-L781'
  - 'vllm@62d4bc3c:vllm/envs.py#L1527-L1529'
  - 'vllm@62d4bc3c:vllm/envs.py#L1972-L1974'
  - 'vllm@62d4bc3c:vllm/logging_utils/dump_input.py#L56-L81'
  - 'vllm-ascend@c09d3e20:vllm_ascend/__init__.py#L72-L110'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1259-L1267'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L498-L521'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L762-L860'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L2227-L2315'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L2763-L2910'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_use_v2_model_runner.py#L18-L63'
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/910/commlib/hcclug/docs/en/user_guide/hccl_env/HCCL_CONNECT_TIMEOUT.md'
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/910/commlib/hcclug/docs/en/user_guide/hccl_env/HCCL_EXEC_TIMEOUT.md'
  - 'vllm@ced6857a:docs/serving/offline_inference.md#L1-L77'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L870-L933'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: request-overview
    kind: builds-on
    note: 先建立单条请求从入口到输出的全景框架，再沿本页把七站落到具体进程、通道与函数
  - to: vllm-v1-shape
    kind: builds-on
    note: 先理解前端、EngineCore、Worker 三类角色的两道边界，再展开每道边界的具体 RPC 与函数调用链
  - to: engine-processes
    kind: builds-on
    note: 进程是怎样被拉起来的、每种进程里还有哪些对象，在那一页展开；本页只用到「谁在哪个进程里」
  - to: npu-worker-lifecycle
    kind: builds-on
    note: 第 3 到第 5 站跑在每张卡的 NPUWorker 内，先看清 Worker 启动如何备好权重、通信域与 KV 池
  - to: async-scheduling
    kind: builds-on
    note: 开启异步调度后，EngineCore 走带批次队列的重叠循环；占位 token 的进度记录规则在那一页
contradicts: []
updated: '2026-12-06'
origin: direct
---

[调用链](#七站分在三种进程里)是一串函数的接力路径：A 调 B，B 再调 C。一条普通生成请求跑出一个切词单元（token）共经七站：前端 `API server` 进程先在本地输出处理器（`OutputProcessor`）登记输出队列与反分词器（把整数 token 编号还原成文字的组件），再通过跨进程消息把请求交给引擎核心（`EngineCore`）；`EngineCore` 每步排出调度计划，驱动每张昇腾芯片（NPU）上的设备执行器（`Worker`）准备输入、跑完逐层前向并经 `sample_tokens` 完成采样，最后把新 token 送回前端。

先对齐上游边界：**Nginx / Envoy / 业务 API 网关**挡在 `vllm serve` 外面，不进入本页函数链路；服务级五站时序与 `TTFB/TTFT/TTFC/TTFA` 指标口径见 [敲下回车之后](request-journey.md)，进程拉起与对象归属见 [进程与执行器](engine-processes.md)，Worker 启动建组与权重加载见 [NPUWorker 生命周期](npu-worker-lifecycle.md)。**本页专讲 `v0.30.0` 主基线上七站的进程归属、四条跨进程通道、关键函数入口，以及报错或卡住时怎样凭日志前缀、traceback（Python 函数调用栈回溯）与三层超时定位故障站点。** traceback 只呈现出错进程那一刻的栈帧，跨进程交接必须把多份日志拼起来看，才能分清“前端已接单登记”与“`EngineCore` / `Worker` 真正接手执行”。

## 七站分在三种进程里

**进程**是操作系统里一份独立运行的程序，拥有各自隔离的内存空间。两个进程不能直接读写对方的变量，交换数据必须经过网络或共享内存通道。因此“一站交给下一站”分两种情形：同进程内是普通函数调用，跨进程则要经历编码、传输与解码。

**先把「三个核心角色」和「实际起了几个进程」分开看。** vLLM V1 始终由三类角色分工——前端 **API server**（接收网络 HTTP 请求并流式回传，管第 1、7 站）、**`EngineCore`**（内置调度器 `Scheduler`，管第 2 站排步与第 6 站结果更新）以及 **`Worker`**（把调度清单落成 NPU 张量计算，管第 3–5 站）。实际进程数随并行配置展开：

- **单卡默认（如单卡 `Qwen3-8B`）**：走单进程执行器 `UniProcExecutor`，`Worker` 就建在 `EngineCore` 进程内直接调用，整机只有 **`API server + EngineCore` 共 2 个进程**。
- **单机多卡或跨机并行（如 `Qwen3-30B-A3B` 开启张量并行 TP、数据并行 DP 与专家并行 EP）**：每组 DP 各自运行一个 `EngineCore` 进程，并通过多进程执行器 `MultiprocExecutor` 为本组每张卡拉起 1 个独立 `Worker` 子进程；若跨多个 DP 组，前端侧另配 1 个 DP 协调器汇总各组负载条数（前端选组规则见 [DP 请求路由](dp-request-routing.md)）。

| 站 | 负责角色 | 入口函数（`v0.30.0` 默认 MRV1，即第一代单卡模型运行器 Model Runner V1） | 进程归属（单卡 `uni` vs 多卡 `mp`） | 代码仓库 |
| --- | --- | --- | --- | --- |
| 1 入口 | API server | `OpenAIServingChat.create_chat_completion` | API server 进程 | `vllm` |
| 2 调度 | `EngineCore` | `Scheduler.schedule` | `EngineCore` 进程 | `vllm`（部分函数可被 `vllm-ascend` 补丁替换） |
| 3 准备输入 | `Worker` | `NPUWorker.execute_model` | 单卡在 `EngineCore` 内直调；多卡在各 `Worker` 进程 | `vllm-ascend` |
| 4 逐层前向 | `Worker` | `NPUModelRunner._model_forward` | 同第 3 站 | `vllm-ascend` |
| 5 采样与可选草拟 | `Worker` | `NPUModelRunner.sample_tokens`（同步下前向返回 `None` 时调用；默认异步普通步直接提交） | 同第 3 站 | `vllm-ascend` |
| 6 结果更新 | `EngineCore` | `Scheduler.update_from_output` | `EngineCore` 进程 | `vllm` |
| 7 返回与收尾 | API server | `OutputProcessor.process_outputs` | API server 进程 | `vllm` |

```wiki-diagram
file: request-call-chain
```

在多 DP 组叠加混合专家（MoE，每层由路由器挑少数专家子网络计算）专家并行（EP，把所有专家分散到跨组多张卡）的部署里，哪怕某条请求只分给了 `DP0`、此时 `DP1` 队列全空，`DP1` 的 `EngineCore` 和各张 `Worker` 卡每一步也要跟着跑一次空批次陪跑——否则 `DP0` 走到 MoE 跨卡派发 token 时，会因为 `DP1` 缺席而死等。双机 16 卡异构部署的 19 个补丁装载主进程（另含 1 个 DP 协调器共 20 进程）明细见 [GLM-5.3-Flash 分册六](glm-5-3-flash-ascend-runtime.md#冷启动插件接线关键-patch-与三项显存扣减)。

## 进程之间的四条通道

图上的连线分两类：前两条按先后顺序把请求与结果送往下一站；后两条是多个进程同时参与的集合通信，按固定节奏发生。

- **ZMQ（API server ↔ 每个 `EngineCore`）**：ZMQ（ZeroMQ，轻量级进程间消息库）支持同机 **IPC**（本地进程间通信）和跨机 **TCP** 网络传输，消息采用 **msgpack**（紧凑二进制序列化格式）打包。API server 开一发（`ROUTER`）一收（`PULL`）两个口子，`EngineCore` 用两个后台线程专管收发，主线程只跑不停转圈的忙循环——取请求、排一步、交回结果。
- **共享内存队列（`EngineCore` ↔ 本机多个 `Worker`）**：共享内存让同机进程直接读写同一片主机内存，不经过网络（容器 `/dev/shm` 与大页底座见[宿主机内存底座与静态大页](host-memory-and-hugepages.md#容器---shm-sizedevshmmemlock-与宿主机内核稳态四件套)）。`MultiprocExecutor` 把「要调的方法名与参数」写进广播队列一次，本组所有 `Worker` 同时读到同一份调度清单；回程时每个 `Worker` 各有一条响应队列，常规生成调用指定单一 `output_rank`（单段流水线即组内 0 号 `Worker`）回传，执行器只读那一路（公开 Python RPC 则默认收齐各 Worker 结果）。
- **HCCL（`Worker` ↔ `Worker`，搬运张量）**：HCCL（昇腾集合通信库）负责芯片之间的高速张量交换——机内 TP 卡间在每层合并隐藏向量，开启 EP 时全部参与卡在 MoE 层互相派发与收回 token。
- **gloo（进程间对齐控制小数字）**：gloo 是 PyTorch 自带的 CPU 集合通信后端，适合传输极小的控制信息。多 DP 组场景里它用在两处：各 `EngineCore` 每 32 步交换一次“本组是否还有未完成请求”，全空才一起停步；在需要跨组同步的 MoE 部署中，`Worker` 在每步开算前经 `_sync_metadata_across_dp` 通过 DP 组的 CPU 通信域（`gloo`）对齐“本步算多宽、走不走静态图”。稠密模型和部分分离部署的解码端可[跳过这次对齐](data-parallel.md#2-条件补齐与跳过门控)，单独开启 `--enforce-eager` 不会取消它。

一条请求的跨进程往返因此一目了然：入站提交（`ADD`）仅在请求到达前端时经 `ZMQ` 发送一次；进入 `EngineCore` 后，生成几十上百个词会循环几十上百步，每步同时服务同批排进来的全部在途请求——下行由 `共享内存广播` 下发增量调度计划，计算阶段按需穿插 `gloo` 步宽对齐与 `HCCL` 张量通信，回程由 `output_rank` 经 `共享内存响应队列 → ZMQ` 把本步新 token 推回 API server。

## 一步之内：EngineCore 给 worker 发两次调用

让另一个进程执行某个函数并取回返回值，叫 **RPC**（Remote Procedure Call，远程过程调用）。在多进程执行器（`mp`）的常规文本生成步里，`EngineCore` 一圈会发出前向与采样两次调用——同步 `step()` 下先等待 `execute_model` 返回 `None` 再发 `sample_tokens`；默认异步 `step_with_batch_queue()` 下普通生成步不等 `execute_model` 返回 `None` 就直接异步提交 `sample_tokens`（仅当存在结构化输出跨步依赖时才延迟到前批更新后再发采样，详见 [EngineCore](vllm-engine-core.md)）：

1. **`execute_model`**：把调度清单 `SchedulerOutput`（本步算哪些请求、各算几个 token、新借了哪些 KV 块）广播给本组 `Worker`，完成第 3 站拼输入与第 4 站逐层前向。待预测末行的词表分数（**logits**，词表每个候选词的未归一化得分）暂存在 `ExecuteModelState`（跨两次调用传递前向状态的单槽容器）里，本次调用返回 `None`。
2. **`sample_tokens`**：`Worker` 取出并清空 `ExecuteModelState`，拿 logits 完成第 5 站采样；开启投机解码（先用轻量草稿模型猜出后续几个候选词再批量核验）时顺带草拟下一轮候选，最后交回装有新 token 编号的 `ModelRunnerOutput`。

拆成两次调用的核心收益是把主机与芯片并行起来：`EngineCore` 可趁 NPU 跑第 4 站前向的同时，在 CPU 上编译语法掩码表（把输出限定在合法 JSON 等格式内），随第二次调用一并下发（详见[结构化输出](structured-output.md)）。

**并非每一步都是跨进程双 RPC，常见三类边界：**
- **单进程直调（`uni`）**：单卡默认 `UniProcExecutor` 在 `EngineCore` 进程内直接顺序调用 `execute_model` 与 `sample_tokens`，不走共享内存广播队列。
- **池化模型直接返回**：句向量、重排等池化任务（pooling，只把文本编码成向量而不逐词生成）在 `execute_model` 内直接返回池化向量，不写 `ExecuteModelState`，也不触发第二次调用。
- **零 token 空步分流**：整批无调度 token 时在准备输入前直接提前返回空结果，或转入跨实例键值传输器（KV connector）协作路径；外置启动器配 DP 时还会先跑一次空跑对齐（`_dummy_run`）。本请求未排上 token 不等于设备空闲。

```wiki-diagram
file: request-call-chain-step
```

**异步调度让两步重叠推进。** 开启[异步调度](async-scheduling.md)后，单段流水线下的 `max_concurrent_batches` 变为 `2`，`EngineCore` 忙循环切到带批次队列的 `step_with_batch_queue`：上一批采样结果还在 NPU 上未拷回 CPU，引擎就先把下一批排好发出去。图里的 **future** 是「结果稍后才会到达」的占位对象——队列未满且仍有可调度的工作时沿左环抢先排下一圈，队列已满或无可调度请求时才向下等待最老一批并完成第 6 站更新（结构化输出若依赖前批 token，则把第二次 RPC 延后到前批更新之后）。

重叠执行意味着 `EngineCore` 最多领先 `Worker` 一步，读 traceback 时必须按批次或步号把第 6 站更新与对应旧清单配对，不能按日志上下行直接硬拼。同时异步调度会把调度器换成子类 `AsyncScheduler`：排步主干继续复用父类 `Scheduler`，只重写 `_update_after_schedule`（填占位符）与 `_update_request_with_output`（扣占位符与更新前缀块缓存）。

## vllm-ascend 从六个口子接进 vLLM

vLLM 是主框架，`vllm-ascend` 是装在它上面的硬件插件，不单独起进程。它的代码之所以贯穿请求调用链，是因为 vLLM 留了六个扩展或拦截口子：

1. **平台插件声明硬件能力**：包入口 `vllm_ascend:register` 返回 `NPUPlatform`，此后由它回答设备能力、默认配置改写与超时保护（见[平台注册](platform-plugin-registration.md)）。
2. **Worker 类接管单卡执行**：平台将 `worker_cls` 设为 `NPUWorker`；在 `v0.30.0` 下默认创建继承上游 `GPUModelRunner` 的 `NPUModelRunner`（MRV1，设环境变量可切新一代运行器 Model Runner V2，简称 **MRV2**；`v0.32.0rc` 切为默认 MRV2，`v0.34.0+` 彻底移除 V1），接管第 3–5 站。
3. **注意力后端按层选算子**：通用路径由 `NPUPlatform.get_attn_backend_cls` 选定密集、压缩或稀疏后端；线性注意力层则直接由层内上报对应后端（见[注意力后端家族](attention-backend-family.md)）。
4. **CustomOp 替换整层算子**：标为自定义算子（`CustomOp`）的模块在 Worker 初始化时替换为昇腾实现（如融合 MoE、归一化与线性注意力算子）。
5. **运行时 Patch 替换上游入口**：前端、`EngineCore` 与 `Worker` 启动时均加载平台级补丁（`patch/platform/`），因此第 2 站调度与缓存协调同样可能跑着昇腾补丁（见[Patch 机制](ascend-patch-system.md)）。
6. **模型注册接管特定架构**：将权重配置里的模型架构名映射到昇腾优化类（例如多模态或异构混合模型）。

因此不能凭站号猜测代码属于哪个仓库：第 2 站主体在上游 `vllm`，却可能进入 `vllm-ascend` 的补丁函数；第 3–5 站在 `vllm-ascend` 的 runner 里，未重写的方法又会跳回上游父类。定位永远以最内层报错帧的文件路径为准。

## 七站逐站：从哪个函数进，往下调谁

下图左栏给出七站入口、日志前缀与认站速查梯，右栏沿四条进程生命线展开跨进程双 RPC 调用、卡间集合通信与流式推字时序（实线为跨进程下发，虚线为结果回传或卡间同步）：

```wiki-diagram
file: request-call-chain-functions
```

- **① 入口为⑦留下接收点**：`OpenAIServingChat.create_chat_completion` 完成参数校验、聊天模板渲染与分词后，调用 `AsyncLLM.add_request` 构造 `EngineCoreRequest`，在本地 `OutputProcessor` 登记反分词器与输出队列，再经 ZMQ 发给选定的 `EngineCore`（前置校验细节见[API server 入口](api-server-entry.md)）。
- **② 调度把队列变成步计划**：[EngineCore](vllm-engine-core.md) 收件预处理后交给 `Scheduler` 排入 `waiting`；下一圈 `Scheduler.schedule` 按 token 预算与并发上限决定本步算谁、各算几个，并调用 `KVCacheManager.allocate_slots` 向空闲块池借块（规则见[调度器](vllm-scheduler.md)与[KV 块分配](vllm-kv-block-allocation.md)）。
- **③ 清单翻译成张量的边界**：广播清单到达每张卡的 `NPUWorker.execute_model`，记完剖析步数并做流水线边界检查后，立刻转交持有的 [NPUModelRunner](npu-model-runner.md)（真正拼输入、跑前向与采样都在 Runner 内完成）。Runner 先同步**持久批次**（`input_batch`，跨步保存请求、块号与进度的表），本步有 token 再调用 `_prepare_inputs` 展平输入张量与换算写入槽位；随后经过批次执行模式与补齐宽度判定（`_determine_batch_execution_and_padding`），再按各注意力组构建注意力元数据（逐行算法见[准备输入](prepare-inputs-flow.md)）。
- **④ 前向把 logits 暂存在 Worker**：`set_ascend_forward_context` 写好本步宽度与执行上下文后进入 `_model_forward`，经静态图包装或逐算子路径走完主干各层（如 `Qwen3-8B` 36 层 GQA 或 `Qwen3-30B-A3B` 48 层 MoE），只把选中末行送入词表输出头算出 logits，存入 `ExecuteModelState` 并返回 `None`。
- **⑤ 采样交回新 token**：`sample_tokens` 取出并清空执行状态，按需叠加语法掩码后运行采样器（或投机拒绝采样器），按请求拆回新 token 并按需草拟下一轮候选。在多进程 `mp` 模式下，异步调度产生的待拷贝句柄会由 `output_rank` Worker 在放入响应队列前主动调用 `get_output()` 同步取回具体 `ModelRunnerOutput`，因此 `EngineCore` 从响应队列收到的是已取出的结果对象（单进程 `uni` 才由 `EngineCore` 在消费批次队列 future 时直接调 `get_output()`）。
- **⑥ 更新进度与归还块号**：`Scheduler.update_from_output`（异步下含 `AsyncScheduler._update_request_with_output`）按实际接受数修正进度、追加新 token 并判定停止条件。结束请求立刻调 `_free_request` 还块，并把 `finished_req_ids` 放进下一步清单通知 Worker 清理；每步增量输出同步经 ZMQ 回传前端。
- **⑦ 沿请求 ID 找到输出队列**：前端后台任务执行 `OutputProcessor.process_outputs` 做增量反分词与停止词检查，HTTP 生成器从收集器取文本，以 **SSE**（Server-Sent Events，HTTP 单向流式事件帧）实时推给客户端（详见[流式输出](streaming-output.md)）。

## 同一请求在预填充和解码中怎样分流

上面是每一步共用的调用骨架。同一条请求在第 1 步（Prefill，一次算完提示词）和第 2 步（Decode，逐词生成；若开启投机解码则连带验证 $k$ 个候选词）走过同一串入口函数，却在三个岔口拐向不同分支：

```wiki-diagram
file: request-call-chain-branches
```

沿左右两列看，三个判断各管一件事：队列来源（`waiting` vs `running`）决定首次分块还是续算续块；是否含提示词计算与批次宽度是否命中档位，决定主模型走逐算子执行（eager / 分段图）还是回放静态整图（[ACL Graph](acl-graph.md)）；本步是否携带候选 token，决定调用普通采样器 `AscendSampler` 还是拒绝采样器 `AscendRejectionSampler`。开启投机解码且开异步调度时，草稿 token 留在 Worker 侧显存供下一步直接取用，不经 `EngineCore` 转手。

**空闲 DP 组每一步在做什么？** 在多 DP 组配合 MoE 专家并行（EP）的部署里，当某组 `DPEngineCoreProc.run_busy_loop` 发现本组无请求、但对侧组仍在忙时，就会走空批次陪跑链：`execute_dummy_batch` → `MultiprocExecutor.execute_dummy_batch` → `NPUWorker.execute_dummy_batch` → `NPUModelRunner._dummy_run`。在需要对齐的路径上，空批次先经 `_sync_metadata_across_dp` 与忙碌组对齐批次宽度和图模式，再跑完主干各层凑齐跨组通信成员。在空闲组 Worker 日志里看到 `_dummy_run` 属于正常陪跑，不代表它错收了真实请求。

## 离线脚本能先提交几组请求，再一起取结果吗？

**可以。离线队列接口把“提交输入”和“等生成结束”拆成两次调用。** 离线脚本直接调用 Python `LLM` 对象，省去 HTTP `API server` 入口，但模板、分词、调度、前向与采样流程完全不变。

默认多进程模式下，`EngineCore` 运行在独立后台进程里：**第一组请求提交后即可立即开始计算，不必等脚本调用等待方法**；若切回进程内模式，才由脚本在等待循环中逐步驱动引擎（模式切换见[进程与执行器](engine-processes.md#executor-决定-worker-是不是独立进程)）：

```wiki-diagram
file: request-offline-queue
```

用一个普通生成示意：已有空闲引擎尚未提交任务，每条输入只要 1 份回答。先调 `enqueue` 提交 A、B、C（获得编号 `0, 1, 2`），再提交 D、E（获得编号 `3, 4`），最后一次 `wait_for_completion` 收齐全部 5 份完整结果：

$$\text{提交请求总数} = 3 + 2 = 5\text{ 条}, \qquad \text{完整返回结果} = 5 \times 1 = 5\text{ 份}$$

| 阶段（分两次提交，最后一起收齐·示意） | 对应题目与请求编号 | 计数 |
| --- | --- | --- |
| 第一次 `enqueue` | A、B、C（编号 `0, 1, 2`） | 3 条请求 |
| 第二次 `enqueue` | D、E（编号 `3, 4`） | 2 条请求 |
| 一次 `wait_for_completion` 统一收齐 | 无论实际完成顺序如何，按 `0, 1, 2, 3, 4` 排序返回 | **5 份完整结果** |

有两条硬边界容易踩坑：一是 **`wait_for_completion` 等待的是当前引擎里全部未完成请求**，不支持只传第一组编号单独等待子集；二是“提交一组”在内部仍是逐条准备并入队，若后一条入队失败，实现会取消本次调用已加入的请求再抛异常，但后台引擎对前几条已启动的计算无法倒流。若确实要“全收齐再开算”，需在尚无存量任务的清醒引擎上先调 `llm.sleep(level=0)` 仅暂停调度，两组交完后再 `llm.wake_up(tags=["scheduling"])`。

### 脚本能直接检查各个 Worker 吗？

**公开控制面 RPC（`collective_rpc` / `apply_model`）允许脚本把一个小回调交给当前执行器管理的各个 Worker，并收回每卡的返回值列表。** 它不创建生成请求，也不经过分词与采样，适合读类名、状态标志等轻量控制信息；切忌用它回传整份权重或大张量。

两者的区别在于回调收到谁：`collective_rpc` 把 Worker 方法名或以 Worker 侧对象为首参的函数派给各 Worker（可能收到属性转发包装对象，不能直接当成模型）；`apply_model` 直接把各卡已加载的局部模型对象交给函数（在 TP 与流水线并行 **PP** 下仍是本卡分片，不会自动拼回完整模型）。另外，“各 Worker”仅覆盖当前执行器管理的本组卡，不会自动跨越所有 DP 组，且默认收集组内全部 Worker 返回值（不同于生成路径只读 `output_rank`）。多进程下指定 `timeout` 仅控制等待截止时间，超时抛错不会撤销远端已执行动作；单进程同步分支不按 `timeout` 中断。

### 离线接口与三层超时配置

在线服务默认沿七站与双 RPC 链路运行，无需额外开关；异步调度在支持条件下自动启用（日志打印 `Asynchronous scheduling is enabled.`）。离线批量提交与公开 Worker 检查沿用已创建的 `LLM` 实例：

```python
# 1. 离线队列：分批提交，统一按提交编号 0..4 收齐结果
first_ids = llm.enqueue(["题目 A", "题目 B", "题目 C"], use_tqdm=False)
second_ids = llm.enqueue(["题目 D", "题目 E"], use_tqdm=False)
outputs = llm.wait_for_completion(use_tqdm=False)

# 2. 公开控制面 RPC：检查本执行器管理的各 Worker 与局部模型类名
worker_types = llm.collective_rpc(lambda worker: type(worker).__name__)
model_types = llm.apply_model(lambda model: type(model).__name__)
```

排查卡死与超时前，先把三层独立超时各自管哪一段对齐清楚（互不等价、起算时点不同）：

- **`VLLM_EXECUTE_MODEL_TIMEOUT_SECONDS`**：约束单次 Worker RPC 等待预算（上游默认 `300 s`，昇腾平台在 `platform.py` 中会将 `< 1836` 的值自动抬至 `3000 s`），且 `execute_model` 与 `sample_tokens` 每次调用各自按单调时钟算截止时间（`non_block` future 沿用发起时刻的剩余预算）。
- **`HCCL_CONNECT_TIMEOUT`**：仅约束启动期建链握手（CANN 9.1.X 合法范围 `120–7200 s`，默认 `120 s`，通知失败另加 `20 s`），不是运行期每步解码预算。
- **`HCCL_EXEC_TIMEOUT`**：约束已建链成员在集合通信处等齐（Atlas 800 A2 的 HOST 模式默认 `1836 s`、`0` 不设限；AIV 直驱模式上限固定 `1091 s`，填 `0` 或超限均按 `1091 s` 量化）。

## 出问题时，判断它停在哪一站

线上报错或卡住时，按三步缩小范围：**先凭日志前缀认进程**，**再凭最内层 traceback 栈帧认站点**，**最后沿异常反向冒泡路径找回最早出错或未到齐的那张卡**（不要停在前端转报的 `EngineDeadError`）：

```wiki-diagram
file: request-call-chain-fig-log-landmarks
```

日志前缀格式为 `(名字 pid=进程号)`：前端固定为 `(APIServer pid=...)`；单 DP 组下 `EngineCore` 与 Worker 在真机日志中打印为 `(EngineCore pid=...)` 与 `(Worker_TP{rank} pid=...)`，开启多 DP / EP 后按实际并行维度展开为 `(EngineCore_DP{rank} pid=...)` 与 `(Worker_DP{}_TP{}_EP{} pid=...)`。确定进程后，看最内层栈帧所在文件与方法名（注意 `patch/platform/` 目录里既有第 2 站调度/缓存补丁，也有 `patch_use_v2_model_runner.py` 这类启动期校验，不能仅凭目录名一刀切归入第 2 站）：

| 最内层栈帧位置 | 对应站点 | 优先核查什么 |
| --- | --- | --- |
| `vllm/entrypoints/` | 1 或 7 | 请求参数、聊天模板、分词与停止词 |
| `scheduler.py`（`schedule`）、`kv_cache_manager.py`、`block_pool.py`、`async_scheduler.py`（`_update_after_schedule`）或平台调度/缓存补丁方法 | 2 | token 预算、KV 空闲块是否充足、具体卡在排步还是分配 |
| `scheduler.py`（`update_from_output`）或 `async_scheduler.py`（`_update_request_with_output`） | 6 | 占位回退、追加 token 与停止条件 |
| `worker/worker.py` 转交，及 MRV1 `worker/model_runner_v1.py`（`_prepare_inputs`）或 MRV2 `worker/v2/model_runner.py`（`prepare_inputs` / `_prepare_inputs_impl`） | 3 | 持久批次行号对应、块表与位置越界 |
| `worker/model_runner_v1.py`（`_model_forward`）或 MRV2 `worker/v2/model_runner.py`（`execute_model`）、`vllm_ascend/attention/`、`vllm_ascend/ops/`、`torch_npu` 或 **CANN** 单算子库（`aclnn`） | 4 | 张量形状、数据类型（dtype）与算子支持范围 |
| MRV1 `vllm_ascend/sample/`、`spec_decode/`，或 MRV2 `worker/v2/sample/`、`worker/v2/spec_decode/` | 5 | 采样参数、投机候选接受与回退 |
| `vllm/v1/engine/output_processor.py`、`detokenizer.py` | 7 | 增量反分词、停止字符串与特殊 token |

### 异常签名与命令行定站

- **跨进程崩溃冒泡链**：最先在故障卡出现 `WorkerProc hit an exception.` 或 `Worker proc ... died unexpectedly`；`EngineCore` 随后先经 `dump_engine_exception` 打印 `Dumping input data for V1 LLM engine` 并抛 `EngineCore encountered a fatal error.`；前端最后转报 `EngineDeadError`。
- **单次 RPC 超时**：日志报 `RPC call to {method} timed out.`，代表单次 `execute_model` 或 `sample_tokens` 超出 `VLLM_EXECUTE_MODEL_TIMEOUT_SECONDS` 预算。先对齐同一步所有卡最后完成的动作——往往是一张卡异常或掉速，拖着同组其余卡在 HCCL 集合通信处等超时（详细调优见[昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md#hccl-关键运行期调优aiv-直驱-roce链路-qos-与双超时机制)）。
- **离线接口类型护栏**：对非生成模型调用 `enqueue` / `enqueue_chat` 会抛只支持生成模型的 `ValueError`；`wait_for_completion` 传入不匹配的 `output_type` 会触发类型断言。

线上定位故障站点时，先按异常冒泡链反查日志，再在复现环境切回 eager + 同步下发定位具体算子（以下命令可直接复制运行）：

```bash
# 1. 在合并服务日志中逆序定位最早出错的 Worker 与 EngineCore 输入转储
grep -nE "WorkerProc hit an exception|died unexpectedly|Dumping input data for V1 LLM engine|RPC call to .* timed out|EngineDeadError" vllm_serve.log | head -n 40

# 2. 需算子级同步定位时，在复现环境关静态图并开启同步阻塞下发（切勿长期留在线上）
ASCEND_LAUNCH_BLOCKING=1 \
VLLM_LOGGING_LEVEL=DEBUG \
vllm serve /path/to/model \
  --enforce-eager \
  --tensor-parallel-size 4

# 3. 检索 CANN 调试日志（plog）中的首次 ERROR 行
grep -rn "ERROR" "$HOME/ascend/log/debug/plog" | head -n 30
```

> **真机排障警示（切勿把 `VLLM_LOGGING_LEVEL=DEBUG` 留在线上）**：在 `v0.30.0` 下，`NPUWorker` 在 `execute_model` 每步开头都会调用 `log_memory_stats()`，一旦开启 `DEBUG` 就会在每步读取 `torch.npu.memory_reserved()` / `memory_allocated()`，同时 `acl_graph.py` 遍历校验输入 `data_ptr()`。在 `Ascend 910B3`（`Qwen3-8B` `TP=8`、`c=1`）真机对照中，开启 `DEBUG` 使 `TTFT` 从 **`139.07 ms` 升至 `193.98 ms`（`+39.48%`）**（详见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)）。定位完堆栈后务必切回 `INFO`。

## 超时参数、崩溃冒泡与线上排障边界

| 边界项 / 高频踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 排查顺序与工程处置 |
| --- | --- | --- |
| **误用废弃环境变量 `VLLM_RPC_TIMEOUT`** | V1 引擎无此变量定义；启用严格环境校验时会直接拒启，常规模式只打 `Unknown vLLM environment variable` 告警 | 改用 `VLLM_EXECUTE_MODEL_TIMEOUT_SECONDS` 控制单次 Worker RPC 等待预算 |
| **把 `VLLM_EXECUTE_MODEL_TIMEOUT_SECONDS` 设成 `0` 想取消超时** | 上游仅做 `int` 转换且无“无限”语义；Ascend 平台还会把 `< 1836` 的值自动抬成 `3000` 秒 | 按单步最大合法耗时设合理正整数（`>= 1836` 才保留原值），严禁靠填 `0` 关闭 |
| **在 AIV（AI Vector 核直驱通信）模式下把 `HCCL_EXEC_TIMEOUT` 设成 `3600` 秒** | Atlas 800 **A2** 的 HOST 模式默认 `1836 s`（`0` 不设限），但 AIV 模式上限固定 `1091 s`（填 `0` 或超限均按 `1091 s` 量化） | 核对实际展开模式；调大超时只推迟发现停滞，先对齐全组各卡同一步最后动作找缺席卡 |
| **前端看到 `EngineDeadError` 却只查 API 日志** | Worker 原始异常先冒泡给 `EngineCore`（先 dump 本步清单再报 fatal），最后才在前端抛出 `EngineDeadError` | 按时间逆序直奔最早报 `WorkerProc hit an exception.` 的 Worker 日志与 `EngineCore` dump |
| **直接把 `ASCEND_LAUNCH_BLOCKING=1` 叠在 ACL Graph 上排障** | 同步阻塞下发会打断图回放流水，无法反映真实图性能，且易引入无关同步干扰 | 先加 `--enforce-eager` 关闭图捕获，再配合 `ASCEND_LAUNCH_BLOCKING=1` 与 plog 定位报错算子 |
| **把 `VLLM_LOGGING_LEVEL=DEBUG` 长期留在生产服务里看调用链** | `NPUWorker` 在 `execute_model` 每步开头调用 `log_memory_stats()` 查显存并叠加 `acl_graph` 指针检查，`910B3` `TP=8 c=1` 实测 `TTFT` 从 `139.07 ms` 抬到 `193.98 ms`（`+39.48%`） | 仅在独立复现窗口临时开 `DEBUG` 核对调用链，生产流量一律保持 `INFO` |
| **在已有在途请求时调 `llm.sleep(level=0)` 攒离线批** | 默认 `mode="abort"` 会中止存量请求；且 `wait_for_completion` 只能等全部未完成请求，无法按 ID 列表等子集 | 仅在无在途任务的清醒引擎上 `sleep(level=0)` 攒批，随后 `wake_up(tags=["scheduling"])` |

## 对照源码

### 源码位置

本节汇总 `v0.30.0` 主基线（`vllm@ced6857a` + `vllm-ascend@c09d3e20`）中对应七站调用链、三层超时保护与真机排障开销的源码与实测入口（`v0.30.0` 到 `main` 的 MRV1→MRV2 与行号演进见上方版本切片）：

- **入口、引擎循环与异步调度**：聊天入口与 `AsyncLLM` 登记见 `serving.py` 与 `async_llm.py` [C1]；`EngineCore` 的 `step` / `step_with_batch_queue`、`run_busy_loop` 与 `DPEngineCoreProc` 空批次陪跑见 `core.py` [C4][C6]；`max_concurrent_batches` 与 `AsyncScheduler` 见 `vllm.py` 与 `async_scheduler.py` [C7]。
- **执行器、异常转储、离线队列与三层超时**：`MultiprocExecutor.collective_rpc`（含 `output_rank` 与 `RPC call to {method} timed out.`）与 `worker_busy_loop`（`WorkerProc hit an exception.`）见 `multiproc_executor.py` [C11][C12]，单卡直调见 `uniproc_executor.py` [C13]；`EngineCore` 异常转储见 `dump_input.py` [C19]；离线 `enqueue` / `wait_for_completion` / 公开 RPC 见 `llm.py` 与官方文档 [C15][S29]；上游 `VLLM_EXECUTE_MODEL_TIMEOUT_SECONDS` 定义见 `envs.py` [C18]，昇腾 `< 1836 → 3000 s` 保护见 `platform.py` [C21]，CANN `HCCL_CONNECT_TIMEOUT` / `HCCL_EXEC_TIMEOUT` 规格见官方文档 [S27][S28]。
- **昇腾插件接入、Worker 热路径与真机观测**：六大接入点与插件入口见 `vllm_ascend/__init__.py` [C20]；`NPUWorker.log_memory_stats` 与 `execute_model` 见 `worker.py` [C23]；MRV1 输入准备与前向见 `model_runner_v1.py` [C24]；`Ascend 910B3` 真机日志前缀（`APIServer`/`EngineCore`/`Worker_TP*`）与 `VLLM_LOGGING_LEVEL=DEBUG` 导致 `TP=8 c=1` `TTFT` 从 `139.07 ms` 升至 `193.98 ms`（`+39.48%`）见实测基线快照 [M30]。
- **口径与待核项**：七站编号与 5 题离线队列为教学设定 [A]；异步批次队列上限 `2` 决定引擎最多领先 Worker 一步由源码逻辑推出 [D]；非 `0` 号 Worker 在仅读 `output_rank` 路径下抛错时 `EngineCore` 先收超时还是先收转达异常，尚缺实机实证 [I]。
