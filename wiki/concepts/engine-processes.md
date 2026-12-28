---
id: engine-processes
title: 引擎有哪几个进程：API server、EngineCore 与 Worker
type: concept
legacyAnchors:
  双机部署里一共有哪些进程: 跨节点专家并行需要多少进程
  复杂异构实战对照glm-双机-20-个进程账: 跨节点专家并行需要多少进程
  常见误解: 跨机网络端口与环境变量边界核对
  生产边界与防坑速查表: 跨机网络端口与环境变量边界核对
summary: >-
  vLLM 把推理服务分成 API server、EngineCore 与 Worker 三类角色：客户端模式决定前端与引擎是否分进程，executor
  决定 Worker 是否独立成进程。进程内存彼此隔离，请求状态、补丁与 Ascend 配置缓存均按进程独立维护。
aliases:
  - EngineCore
  - Main 进程
  - Worker 进程
  - 进程边界
  - V1 引擎进程
  - 引擎的三类角色
  - patch 注入点
  - uni
  - uni 执行器
  - 多进程执行器
  - API server 进程
  - 前端进程
  - 进程账
  - 20 个进程
  - DP 协调器
  - headless
  - 进程与执行器
  - 进程与执行器：前端、EngineCore 和 Worker 如何协作
  - 引擎有哪几个进程
  - distributed_executor_backend
  - distributed-executor-backend
  - api_server_count
  - api-server-count
  - data_parallel_address
  - data-parallel-address
  - data_parallel_rank
  - data-parallel-rank
  - data_parallel_rpc_port
  - data-parallel-rpc-port
  - data_parallel_start_rank
  - data-parallel-start-rank
  - ASCEND_RT_VISIBLE_DEVICES
  - VLLM_HOST_IP
  - VLLM_PORT
  - VLLM_ENABLE_V1_MULTIPROCESSING
  - VLLM_WORKER_MULTIPROC_METHOD
  - GLOO_SOCKET_IFNAME
  - HCCL_SOCKET_IFNAME
  - HCCL_IF_IP
  - HCCL_OP_EXPANSION_MODE
  - TP_SOCKET_IFNAME
  - SharedAdmissionStats
  - fork vs spawn
  - fork
  - spawn
  - ZMQ
  - ZeroMQ
  - 进程间消息队列
  - ZMQ IPC
  - SHM
  - 进程间通信
  - 共享内存
  - POSIX 共享内存
chapters:
  - '10'
order: 80
sources:
  - 'https://docs.pytorch.org/docs/2.10/distributed.html#choosing-the-network-interface-to-use'
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/910/commlib/hcclug/docs/en/user_guide/hccl_env/HCCL_SOCKET_IFNAME.md'
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/910/commlib/hcclug/docs/en/user_guide/hccl_env/HCCL_IF_IP.md'
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/910/commlib/hcclug/docs/en/user_guide/hccl_env/HCCL_OP_EXPANSION_MODE.md'
  - 'vllm@ced6857a:vllm/entrypoints/cli/serve.py#L63-L263'
  - 'vllm@ced6857a:vllm/entrypoints/launchers/cli_args.py#L403-L417'
  - 'vllm@ced6857a:vllm/v1/engine/utils.py#L144-L195'
  - 'vllm@ced6857a:vllm/v1/engine/utils.py#L1125-L1150'
  - 'vllm@62d4bc3c:vllm/v1/engine/core_client.py#L111-L155'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L138-L165'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L600-L616'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L1860-L1866'
  - 'vllm@ced6857a:vllm/v1/engine/coordinator.py#L155-L195'
  - 'vllm@62d4bc3c:vllm/v1/engine/admission_control.py#L13-L52'
  - 'vllm@ced6857a:vllm/v1/engine/async_llm.py#L361-L420'
  - 'vllm@ced6857a:vllm/v1/engine/llm_engine.py#L170-L195'
  - 'vllm@ced6857a:vllm/v1/executor/multiproc_executor.py#L140-L205'
  - 'vllm@62d4bc3c:vllm/v1/executor/multiproc_executor.py#L682-L702'
  - 'vllm@62d4bc3c:vllm/v1/executor/uniproc_executor.py#L50-L70'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L162-L176'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L1143-L1192'
  - 'vllm@ced6857a:vllm/config/vllm.py#L775-L795'
  - 'vllm@ced6857a:vllm/config/scheduler.py#L210-L235'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L2107-L2156'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L2260-L2291'
  - 'vllm@ced6857a:vllm/utils/system_utils.py#L125-L198'
  - 'vllm@62d4bc3c:vllm/utils/network_utils.py#L52-L91'
  - 'vllm@ced6857a:vllm/utils/network_utils.py#L166-L211'
  - 'vllm@ced6857a:vllm/envs.py#L507-L533'
  - 'vllm@62d4bc3c:vllm/envs.py#L989-L991'
  - 'vllm@62d4bc3c:vllm/envs.py#L1527-L1529'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L2519-L2551'
  - 'vllm@ced6857a:vllm/entrypoints/serve/utils/api_utils.py#L149-L166'
  - 'vllm@62d4bc3c:vllm/plugins/__init__.py#L75-L95'
  - 'vllm-ascend@c09d3e20:vllm_ascend/__init__.py#L55-L103'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L307-L315'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L515-L525'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L984-L991'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L124-L160'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1774-L1815'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/__init__.py#L41-L46'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_multiproc_executor.py#L164-L205'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/platform/patch_balance_schedule.py#L964-L971'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_engine_core.py#L31-L74'
  - 'raw:sha256-0b04f1f659a97723f3e5a81f307519311a661816e67b32672229cb8d523f468b.md#L1-L1810'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: vllm-v1-shape
    kind: builds-on
    note: 组件分工与进程布局是两个视角：那一页按组件讲，本页按进程讲
  - to: kv-cache
    kind: builds-on
    note: EngineCore 只管 KV cache 块号记录、真正键值张量驻留在各 Worker 显存，缓存机理在那一页
  - to: collective-communication
    kind: builds-on
    note: 各 Worker 进程各自绑定一张卡并直接经集合通信交换张量，不经过 EngineCore
  - to: tensor-parallel
    kind: builds-on
    note: 常规单组多卡（如 TP4/TP8）由多进程执行器每卡起一个 Worker，默认仅由 TP0 回传结果
  - to: data-parallel
    kind: builds-on
    note: 开启 DP 时在线服务会新增 DP coordinator 进程并协调多组 EngineCore 忙闲与步调
  - to: eplb
    kind: builds-on
    note: 动态 EPLB 会让每个 Worker 再带两个子进程，这正是 MRV1 需要改 Worker 启动方式的原因
contradicts: []
updated: '2026-12-02'
origin: gap
rawSources:
  - >-
    raw/sha256-0b04f1f659a97723f3e5a81f307519311a661816e67b32672229cb8d523f468b.md
  - >-
    raw/sha256-3071e0e23a87ae7750dd02a7250c396941869f41b29049f513d3ffda38aa97cb.md
---

## 一个推理服务为什么是好几个进程

跑起一个 vLLM 服务时，API server 负责接住用户请求、分词与流式吐字，EngineCore 每一步排出调度计划并维护块分配记录，Worker 驻守加速卡执行模型前向与采样。这三类职责最终落到几个操作系统进程里，由两个开关分别控制：

- **客户端模式**决定 API server 前端是否与 EngineCore 分成独立进程。
- **executor（执行器）**决定 Worker 是否独立成进程。

因此不能把「三类角色」直接等同于「三类独立进程」。例如单进程执行器会让 Worker 住在 EngineCore 进程内，但单凭这一点也推不出 API server 与 EngineCore 在同一个进程里。以 `v0.30.0` 下常见的单机 **Qwen3-8B** 部署为例：单卡 `vllm serve` 是 **2 个进程**（1 个 API server + 1 个内置 Worker 的 EngineCore）；单机 `TP=4`（张量并行度为 4，把单层权重切到 4 张卡）则是 **6 个进程**（1 个 API server + 1 个 EngineCore + 4 个独立 Worker）。

**进程**是操作系统里一份独立运行的程序，拥有彼此隔离的内存空间。一个进程里的变量、对象和被替换过的函数绑定，另一个进程都看不到。跨进程交换数据必须走显式通道，例如 **ZMQ**（ZeroMQ，轻量跨进程消息库）的 **IPC**（Inter-Process Communication，本机进程间通信）或 TCP（传输控制协议）套接字，或者一块多进程共同读写的 **SHM**（Shared Memory，共享内存；容器 `/dev/shm` 容量与大页机制见[宿主机内存底座与静态大页](host-memory-and-hugepages.md#容器---shm-sizedevshmmemlock-与宿主机内核稳态四件套)）队列。

```wiki-diagram
file: engine-processes
```

用户的 HTTP（超文本传输协议）请求从 API server 进来，结果也从它回去。图里的箭头是一组卡每一步都在走的几路消息：

- **请求消息，每条请求发一次。** API server 把文字切成 token 编号，连同采样参数打包，发给 EngineCore。这条请求之后每一步怎么算，都不再由 API server 决定。
- **清单，每一步发一次。** EngineCore 里的 scheduler（调度器）定下这一步算哪些请求、各算几个 token、新产生的 K/V 写进 [KV cache](kv-cache.md)（历史键值缓存）的哪些块号。executor 把这份清单（`SchedulerOutput`）交给所有 Worker，再收回结果，详见[后文](#executor-决定-worker-是不是独立进程)。每个 Worker 收到同一份清单，各算自己那张卡上的一份。常规生成步下，Worker 内的模型运行器（`NPUModelRunner`）在 `execute_model` 中算完待预测末行 `logits`，与 `hidden_states`、调度计划等 12 项一起暂存进本地 `ExecuteModelState` 后返回 `None`；同步 `step()` 检查返回为 `None` 后紧接着调用 `sample_tokens`，默认异步 `step_with_batch_queue()` 的普通步则直接异步提交 `sample_tokens`（仅结构化输出存在跨步依赖时延后采样）；若 `execute_model` 直接返回非空输出（例如池化模型结果或融合采样路径）则跳过第二次调用（细节见[一步之内](request-call-chain.md#一步之内enginecore-给-worker-发两次调用)）。
- **本步结果，默认只由一个 Worker 回传。** 同一组卡最后得到的结果相同。常规单组部署未配 KV connector（跨实例键值传输连接器）且未开流水线并行（PP）与预填充上下文并行（PCP=1）时，executor 只读本组 TP 编号为 0 的那个 Worker 的回信，不重复收多份。回程通道见[进程之间的四条通道](request-call-chain.md#进程之间的四条通道)。
- **本步产出：逐请求按需附带，全空时才建兜底包捎带统计。** EngineCore 更新完状态记录后，对每条请求检查 `should_emit_output`（仅当产生新 token、池化输出非空或已停止时才附带请求输出，分块预填充中间步不包含请求输出）。启用统计且统计结果非空时，调度器优先把 `scheduler_stats` 挂到已有首个客户端包上，仅当整个输出字典为空时才新建 `engine_core_outputs[0]` 投递回前端。
- **卡间通信（虚线）。** Worker 在计算中途互相交换张量（例如把各卡的部分和相加），见[集合通信](collective-communication.md)与 [HCCL（昇腾集合通信库）](cann-hccl.md)。这条路只连着 Worker 绑定的 NPU 卡，不经过 EngineCore。

**边界与例外**：

- **结果回传的两种例外**：配置了 KV connector（如 [PD 分离](pd-disaggregation.md)跨实例搬运 KV cache）时，每个 Worker 都回传并由 executor 汇总；开启 [PP](pipeline-parallel.md)（流水线并行，按层切段接力）时，回传的是最后一段流水线里 TP 与 PCP 编号均为 0 的 Worker。
- **数据并行（DP）与 MoE 的协调消息**：开启 [DP](data-parallel.md)（把卡分成多个各自调度的执行组）时，在线服务通常多出一个 DP coordinator（数据并行协调器）进程，与 API server 和各 EngineCore 互通忙闲计数。模型为 [MoE](moe.md)（混合专家模型）时，各 DP 组还需步调一致：coordinator 通知各组一起开工，EngineCore 间定期核对是否还有活跃请求以决定共同停步，不同 DP 组的 Worker 每步开算前也要对齐宽度。
- **单进程执行器（图左下角）**：使用 `uni` 执行器时，Worker 不另起进程，而是由执行器在 EngineCore 进程内直接创建并调用方法。是否独立成进程由 [executor 的种类](#executor-决定-worker-是不是独立进程)决定，不能只按卡数猜测。

## 拆成几个进程，换来什么、付出什么

拆开进程换来两样收益：

1. **CPU 上的杂活不挡住调度。** 接 HTTP 连接、套聊天模板、分词与反分词都是 CPU 上的 Python 工作，放在 API server 里做，EngineCore 的循环就能专心调度和下发。EngineCore 里还另开两个后台线程专门收发消息，让编解码与模型计算并行，见[四条通道](request-call-chain.md#进程之间的四条通道)。
2. **每张卡一个进程，直接对应通信域成员。** 通信域是一起做集合通信的一组成员（如同一组 TP 的多个 Worker），成员编号叫 rank（通信域排名）。每个 Worker 绑定一张卡，独立持有本卡权重与 KV cache，多卡同时计算并互相交换张量。

代价有三样：

- **交接必须打包成消息，因此清单只发差量。** 跨进程无法直接传递 Python 请求对象引用，必须把交接内容序列化成消息（纯文本路径主要传 token 与块号整数清单，`EngineCoreRequest` 与首步 `NewRequestData` 也可按需携带预计算嵌入与多模态媒体字段）。请求第一次被调度时，整份初始资料和采样参数随清单发给 Worker，由 Worker 缓存在本进程内；之后每一步只发增量——本步算几个 token、新借到哪些块号、以及候选位置（同步时传实际编号，异步时传占位、实际候选留在 Worker）。
- **同一条请求的状态分三处存放。** EngineCore 维护调度与块分配记录，Worker 存资料缓存，API server 存输出队列。请求结束时，EngineCore 必须在下一份清单里带上结束名单，Worker 才会删掉本进程缓存。
- **补丁和配置要逐进程到位。** Ascend 补丁只替换当前进程里的符号指向，配置缓存也是每个进程各存一份，详见[补丁一节](#补丁和配置为什么要每个进程各做一遍)。

读这一页要分清四个词（以单机 `TP=4` 标准部署 `Qwen3-8B` 对照，跨组多 DP 进程统计见后文）：

| 词 | 指什么 | 单机 TP4 标准部署 |
| --- | --- | --- |
| 角色 | 做什么事：收发请求、调度、执行模型 | 3 类 |
| 进程 | 操作系统里一份独立的程序，内存各归各 | 6 个（1 前端 + 1 EngineCore + 4 Worker） |
| rank | 通信域里的成员编号，一个 Worker 一个 | 4 个 |
| 节点 | 一台物理机器 | 1 台 |

## 每个进程里存着什么

**一条请求的状态分存在三类进程里，各存各的一份，每份都跨步留着，直到请求结束。** 一条请求怎样依次穿过这些进程、每一站进哪个函数，见[七站分在三种进程里](request-call-chain.md#七站分在三种进程里)；进程之间的消息各走哪条通道，见[进程之间的四条通道](request-call-chain.md#进程之间的四条通道)。这里只看每个进程里留下了什么：

| 进程 | 跨步一直留着的 | 每步更新的内容或产生的结果 |
| --- | --- | --- |
| API server | 分词器；每条请求的反分词进度和输出队列 | 刚到的请求；这一步要推给用户的那段文字 |
| EngineCore | 等待队列与运行队列；每条请求算到了哪、占了哪些块号 | 这一步的清单；对本步结果的处理 |
| Worker | 本卡的权重分片和 KV cache；请求资料、持久批次及输入缓冲 | 本步填入的输入内容、注意力元数据、中间激活和输出 |

**API server 不是把请求交出去就没事了。** 请求交给 EngineCore 之前，API server 先在自己进程里登记这条请求：给它建一个反分词器和一个输出队列。此后每一步的新 token 都回到这里，反分词成文字再推给用户。请求结束前，这份登记一直在。为什么要先登记再发出，见[API server 入口的第 ⑤ 到 ⑦ 步](api-server-entry.md#怎么做包成引擎请求先登记回程再发出⑤-到-⑦)。

**EngineCore 存的是调度与块号记录，不是张量数据。** scheduler 里的请求记录从进来到结束一直在，调度器按预算决定它本步是否上场；它占了 KV cache 的哪几个块，也记在这里。块里真正的 K、V 数值不在 EngineCore，而在各张卡的显存里，归各个 Worker。

**Worker 也记着每条请求。** 因为清单只发差量，Worker 必须自己记住每条请求的 token、已经算到的位置和块表，下一步才能接着拼出输入。这份资料缓存加上跨步复用的「持久批次」，是 Worker 里除权重和 KV cache 外跨步留存的主要状态。输入缓冲也会跨步复用：每步重新填入本轮内容并产出中间激活与结果，不能把内容更新误解成底层缓冲已销毁。

## executor 决定 Worker 是不是独立进程

**executor（执行器）是 EngineCore 进程里负责「把清单交给 Worker、收回结果」的中间层，它的种类直接决定 Worker 落在哪里。** 下图把跨进程 ZMQ 通道、`mp` 与 `uni` 执行器分流，以及下一节要讲的 `fork` / `spawn` 启动隔离机制收在一张总图里（多 API 前端另通过按 64 字节槽位对齐的共享内存对象 `SharedAdmissionStats` 汇总全局在途请求数，而三类进程的 ZMQ IPC 边界保持不变）：

```wiki-diagram
file: engine-processes-fig-ipc-spawn
```

不手动指定执行器时，普通 Ascend 部署按以下四条规则判断（完整分支见[怎么开](#怎么开)）：

- **整个服务只有 1 张卡：单进程 executor（`uni`）。** Worker 就在 EngineCore 进程里当场创建，由它初始化设备、加载模型。清单用函数调用递过去，不跨进程。
- **多于 1 张卡：多进程 executor（`mp`）。** 按本机的卡数，每张卡起一个 Worker 子进程分别绑定对应设备（昇腾 NPU 设备节点 `/dev/davinci0..k`，即图中的 `davinci 0..k`），再建一条共享内存广播队列：每一步清单写进去一次，各 Worker 各读一次。
- **在 Ray 里运行：Ray executor。** 已安装 Ray（分布式编排框架）并显式提供或处在 Ray 资源组里，或者指定用 Ray 做 DP 后端时，普通 Ascend 路径默认改用 Ray。
- **手动指定了 executor：** 按指定的来，上面几条都不适用。

这里的「整个服务的卡数」要把所有 DP 组算在一起，不是一个 EngineCore 管几张卡。按上述默认选择规则，`DP=2 × TP=1` 这种每组只有一张卡的部署，也还是给每个 EngineCore 起一个 Worker 子进程；只有整个服务就一张卡，才默认用单进程 executor。把常见拓扑代入同一套卡数公式对照（PP 是流水线并行，PCP 是预填充上下文并行，以下均取 `1`）：

$$\text{world\_size} = \text{PP} \times \text{TP} \times \text{PCP}, \qquad \text{world\_size\_across\_dp} = \text{world\_size} \times \text{DP}$$

| 部署拓扑 | 单组卡数（`world_size`） | 全服务卡数（`world_size_across_dp`） | 默认执行器与 Worker 进程数 |
| --- | --- | --- | --- |
| 单机 `Qwen3-8B`（`TP=1, DP=1`） | $1 \times 1 \times 1 = 1$ | $1 \times 1 = 1$ | **`uni`**（Worker 住在 EngineCore 进程内，0 个独立子进程） |
| 单机 `Qwen3-8B`（`TP=4, DP=1`） | $1 \times 4 \times 1 = 4$ | $4 \times 1 = 4$ | **`mp`**（1 个 EngineCore 拉起 4 个 Worker 子进程） |
| 单机 `Qwen3-30B-A3B`（`TP=4, DP=2, EP=8`） | $1 \times 4 \times 1 = 4$ | $4 \times 2 = 8$ | **`mp`**（2 个 EngineCore 各拉起 4 个 Worker，共 8 个子进程） |
| 双机 16 卡 MoE（`TP=8, DP=2, EP=16`） | $1 \times 8 \times 1 = 8$ | $8 \times 2 = 16$ | **`mp`**（两台机器各起 1 个 EngineCore + 8 个 Worker，共 16 个子进程） |

反过来，进程最少的几种情形是：

- **单卡 `vllm serve`：2 个进程。** API server 一个；EngineCore 一个，Worker 住在它里面。
- **离线调用：可以只有 1 个进程。** 用 vLLM 的离线接口在脚本里直接生成时，EngineCore 默认也放在单独进程里；在常规离线调用中，将环境变量 `VLLM_ENABLE_V1_MULTIPROCESSING` 置 `0` 且调用方未强制开启多进程时，EngineCore 直接住在调用者进程内，配合 `uni` 执行器即可缩为 1 个进程。在线 API server 使用的异步引擎 `AsyncLLM` 不支持这种关法，EngineCore 一定是独立进程。

## 补丁和配置为什么要每个进程各做一遍

**Ascend 的补丁，就是在某个 Python 进程里把上游的某个名字改指向昇腾的实现；Ascend 的配置缓存，是某个 Python 进程里的一个模块变量。两样东西都只属于做了这件事的那个进程。**

`vllm-ascend` 不直接修改 vLLM 源码，而是在程序启动后动态把上游某些函数或类替换成昇腾版本，这叫 **patch（运行期补丁）**。「换」改的是当前进程里符号表的指向，其他进程里的同名符号不受影响（机制见 [Patch 系统](ascend-patch-system.md)）。

Ascend 配置缓存也是同理：`vllm-ascend` 把附加配置字典解析成对象后缓存在模块变量 `_ASCEND_CONFIG` 里，API server 在建总配置时建一份，EngineCore 与每个 Worker 各自按传入配置再建一份。某进程没初始化就直接读取会立刻报错。

**子进程出生时带不带父进程的状态，取决于启动方法。** 如果把父进程比作一间已经挂好齿轮补丁与参数表的工坊，`fork` 就像把整间工坊按蓝图原样复印出一份副本，而 `spawn` 则是推开一间空无一物的洁净车间、让新进程在入口逐件开箱装配：

```wiki-diagram
file: engine-processes-plate-fork-spawn-workshop
```

vLLM 拉起 EngineCore 和 Worker 共用环境变量 `VLLM_WORKER_MULTIPROC_METHOD`：底层库读取该变量时默认 `fork`，而 `vllm serve` 命令行入口在环境未预设时会先填入 `spawn`，两层默认不能混为一谈：

- **`fork`**：操作系统为子进程复制页表，子进程起初共享原物理页，写入时才按页复制（**COW**，Copy-on-Write，写时复制；宿主机页表机制见[宿主机内存底座与静态大页](host-memory-and-hugepages.md)）。父进程里已换好的函数绑定和已建好的 `AscendConfig` 会原样带过去，但分叉后父子修改彼此隔离。
- **`spawn`**：子进程启动全新 Python 解释器并从头导入模块，父进程打过的补丁全部归零。遇到当前进程已初始化 `CUDA / XPU`（英特尔加速器）设备运行时、运行在 Ray Actor 里、开启 `--numa-bind`（**NUMA**，Non-Uniform Memory Access，按 CPU 节点就近绑定内存的亲和策略）或处在 `WSL`（Windows 下的 Linux 子系统）环境时，上游检查也会自动覆写为 `spawn`（昇腾 NPU 则主要靠 `vllm serve` 命令行入口默认置 `spawn` 避开设备句柄继承风险）。

**因此 `vllm-ascend` 在每类进程里都留了入口，不管走 `fork` 还是 `spawn`，每个进程最终都能打齐补丁：**

| 进程 | 在哪一刻打 | 打什么 |
| --- | --- | --- |
| API server（或 `--headless` 节点的启动进程） | 解析命令行参数时：先加载通用插件，再调用平台准备钩子 | 全局补丁 |
| EngineCore | 初始化时，vLLM 在该进程里再加载一次通用插件 | 全局补丁，本进程已打过就跳过 |
| Worker | 昇腾 Worker 的构造函数一开始 | Worker 补丁；随后登记昇腾算子、建本进程的 Ascend 配置 |

EngineCore 里最容易被忽略的是：**全局补丁并非空操作**。`v0.30.0` 下，均衡调度补丁把上游 `Scheduler` 类替换成 `BalanceScheduler`（开关关闭时透传回上游），而 `patch_engine_core.py` 无条件包装 `EngineCoreProc.run_engine_core`，进入引擎进程即先调 `init_ascend_config` 建立本进程配置缓存，再按配置决定是否切入 DyntraLB（动态流量负载均衡调度）、均衡调度或动态分块路径（未开则调回原版入口）。Worker 补丁则跟着 Worker 走：用 `uni` 时打在执行器所在进程里，用 `mp` 时每个 Worker 子进程各打一遍。

```wiki-diagram
file: engine-processes-startup
```

图从上往下看，排查原则一目了然：**补丁或配置「没生效」，必须到出问题的那个进程里核对，看 API server 的状态说明不了 Worker。**

## 进程怎么摆，直接决定要打哪些补丁

进程模型不只是背景知识，它直接决定昇腾要把补丁打在哪一层。以动态 [EPLB](eplb.md)（按专家热度在线重排 MoE 专家分布）为例：在 `v0.30.0` 默认的 MRV1（第一代模型运行器）下开启后，每个 Worker 都要再派生两个子进程——一个管共享字典的管理进程，一个计算新分布的进程。

上游创建 Worker 时默认设为 `daemon=True`（父进程退出时自动终止的守护子进程），而 Python 禁止守护进程再派生子进程。因此 `vllm-ascend` 用补丁改写多进程执行器的 Worker 创建逻辑，把 Worker 改为非守护进程（EPLB 自己派生出的子进程仍保留 `daemon=True`）。这条补丁的两项硬约束都由进程模型决定：

| 补丁特征 | 为什么必须这样设计 | 触发条件与误配后果（`v0.30.0` 主基线） |
| --- | --- | --- |
| **放在全局补丁，而非 Worker 补丁** | 创建 Worker 的逻辑跑在 `EngineCore` 进程里、早于任何 Worker 出生；等 Worker 补丁运行时子进程早已按上游方式起好 | 归属 `patch/platform` 目录 |
| **环境变量早于配置对象构造** | 全局补丁在参数解析期导入，早于 `AscendConfig` 构建 | **MRV1** 开动态 EPLB 须设 `DYNAMIC_EPLB`（转小写为 `"true"`/`"1"`）或 `EXPERT_MAP_RECORD`（精确小写 `"true"`），仅写 JSON 会在启动期报错；**MRV2** 见任一环境变量转小写为 `"true"`/`"1"` 即抛 `ValueError` 并要求改用 `--enable-eplb`（后续版本演进见文末版本差异） |

## 跨节点专家并行需要多少进程

当 MoE 模型跨多组数据并行与专家并行部署时，单机或跨机的核心角色进程总数遵循同一条公式（设前端数为 $N_{\text{api}}$，按常规 $\text{PP} = \text{PCP} = 1$、开启内部负载均衡且 `DP > 1` 时另配 1 个协调器；若开启 PP 或 PCP，Worker 项按 $\text{DP} \times \text{PP} \times \text{TP} \times \text{PCP}$ 展开）：

$$N_{\text{role}} = N_{\text{api}} + 1_{\text{coord}} + \text{DP} + (\text{DP} \times \text{TP})$$

以 `v0.30.0` 主基线下的 **Qwen3-30B-A3B** 单机 8 卡 `DP=2 × TP=4 / EP=8`（单前端 `--api-server-count 1`）为例，共 **`1 + 1 + 2 + 8 = 12` 个核心角色进程**；若扩展到双机 16 卡 `DP=2 × TP=8 / EP=16`（主节点 `node0` 带 1 个前端，从节点 `node1` 带 `--headless`），则合计 **`11 + 9 = 20` 个核心角色进程**：

| 角色进程 | 职责 | 进程名（装 `setproctitle` 后） | 单机 DP2×TP4（12 进程） | 双机 DP2×TP8（20 进程） |
| --- | --- | --- | --- | --- |
| API server | 选定硬件平台、拉起协调器与本机引擎；接 HTTP、分词并按忙闲路由 | 保持启动命令原文 | `1` | `1`（在 `node0`） |
| DP coordinator | 汇总各 DP 组忙闲计数；协调 MoE 各组同步开工与停步 | `VLLM::DPCoordinator` | `1` | `1`（在 `node0`） |
| EngineCore | 每组 1 个，独立维护调度队列与本组 KV 块号池 | `VLLM::EngineCore_DP0` 等 | `2` | `2`（每机 1 个） |
| Worker | 每张 NPU 卡 1 个，执行前向、采样与卡间 HCCL 通信 | `VLLM::Worker_DP0_TP0_EP0` 等 | `8`（每组 4 卡） | `16`（每机 8 卡） |

四点统计口径须分清：
- **从节点为何没有前端与协调器**：从节点带 `--headless` 启动，只拉起本机 EngineCore 并向主节点握手报到；全部外部流量经主节点前端按忙闲派发（见 [Data parallel](data-parallel.md)）。
- **DP coordinator 为何独立成进程**：它不碰请求正文，只定时汇总忙闲计数并协调 MoE 各组同起同停。
- **全局 Worker 编号规则**：全局编号按「DP 组号 × 本组卡数 + 本机卡号」派生，不是各节点的 `ASCEND_RT_VISIBLE_DEVICES` 列表本身。
- **辅助进程不计入角色统计**：`--headless` 节点留驻监控引擎存活的 `vllm serve` 守护启动进程（双机下系统进程表共 21 个 vLLM 进程）、Python/编译辅助进程与 EPLB 子进程均不计入核心角色数。双机 16 卡历史 GLM-5.3-Flash 的 20 角色进程与 19 进程补丁装载实录见[双机部署前提](glm-5-3-flash-two-node.md#部署前提)与[GLM 昇腾运行器分册](glm-5-3-flash-ascend-runtime.md#冷启动插件接线关键-patch-与三项显存扣减)。

## 排查时先认是哪个进程

看到报错先认出它落在哪个进程，就能缩掉大半排查面：

| 调用栈特征 | 所在进程 | 代码归属与排查方向 |
| --- | --- | --- |
| 参数校验报错（`NPUPlatform._validate_*`、并行组合不合法） | API server 或 `--headless` 节点的启动进程 | 查 [NPU 平台](npu-platform.md) 前置校验组 |
| `Scheduler`、`BalanceScheduler`、`AsyncScheduler`、`KVCacheManager`、`SchedulerOutput` | EngineCore 进程 | 主体是上游代码，昇腾仅经全局补丁介入 |
| `NPUWorker`、`NPUModelRunner`、注意力后端、`torch_npu` 调用 | Worker（`mp` 独立子进程；`uni` 在执行器同进程） | 大多是 `vllm-ascend` 代码，不可只凭卡数猜进程归属 |

日志前缀与进程名告诉你代码**在哪里跑**，堆栈文件路径告诉你代码**是谁写的**；把 PID（进程编号）、全局 rank、卡号与执行器类型合起来对照，就能串起三类进程日志（详见[出问题时判断它停在哪一站](request-call-chain.md#出问题时判断它停在哪一站)）。

## 跨机网络、端口与环境变量边界核对

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **Kubernetes 服务发现变量撞名 `VLLM_PORT`** | 同命名空间存在名为 `vllm` 的 Service 时，容器会注入 `VLLM_PORT=tcp://...` 形态的 URI（统一资源标识符） | 内部端口解析要求纯十进制整数，启动即报 `appears to be a URI`；修改 Service 名或显式覆盖整数起点，改 `--port` 无效 |
| **混淆单组跨机 `node-rank` 与多组跨机 `data-parallel-start-rank`** | 单 DP 组跨机 PP/TP 用 `--nnodes`/`--node-rank` 汇入同一 EngineCore；多 DP 组跨机用 `--data-parallel-start-rank` + `--headless` 每机起各自 EngineCore | 混用会导致远端节点握手失败或 DP 组号越界；从节点 `ASCEND_RT_VISIBLE_DEVICES` 始终填本机可见卡号（如 `0..7`） |
| **`HCCL_IF_IP`、`HCCL_SOCKET_IFNAME` 与 `GLOO_SOCKET_IFNAME` 漏配、填反或误设 `TP_SOCKET_IFNAME`** | Gloo 管 CPU 集合通信、HCCL 管 NPU 集合通信（`TP_SOCKET_IFNAME` 里的 TP 指 PyTorch 的 TensorPipe RPC 远程过程调用后端而非张量并行，当前 vLLM/Ascend 主路径只认 `GLOO_SOCKET_IFNAME` 与 `HCCL_SOCKET_IFNAME` / `HCCL_IF_IP`）；`HCCL_IF_IP` 优先于 `HCCL_SOCKET_IFNAME` 且仅作用于 Host 侧 root info 建链套接字，两端须填各自本机 IP | 两端误填同一节点 IP 会报 `Cannot assign requested address` / `EADDRNOTAVAIL` 或建链超时；仅设 `TP_SOCKET_IFNAME` 不会生效，需按 Host 建链、Gloo、设备 RoCE（融合以太网 RDMA 网络）三层分查 |
| **`VLLM_ENABLE_V1_MULTIPROCESSING` 写成 `true`/`false`** | 该变量按 `bool(int(...))` 解析，仅认 `"1"` / `"0"` 等整数串，且对在线 `AsyncLLM` 不支持关成进程内模式 | 传 `"true"`/`"false"` 触发整数转换报错；在线服务不可指望设 `"0"` 合并 API server 与 EngineCore |
| **`--headless` 与正 `--api-server-count` 同传或叠加 hybrid** | `--headless` 会将前端数置 `0`，要求本机至少有 1 个本地 DP 组（`local > 0`）且禁用 hybrid 混合负载均衡 | 同传正前端数立刻报 `cannot be used with --headless`；从节点只留 `--headless`，删掉前端计数参数 |
| **MRV1 动态 EPLB 漏设环境变量 / MRV2 遗留旧环境变量** | `v0.30.0` 下 MRV1 开动态 EPLB 须设 `DYNAMIC_EPLB=true`（或 `"1"`）以启用 `daemon=False` 补丁；MRV2 见两项旧环境变量任一为真即直接报错 | MRV1 漏设报必须开启环境变量；切 MRV2 须取消旧环境变量并改用 `--enable-eplb` |

## 对照源码

### 怎么开

**先分清网络配置所属的层**：用户流量进 HTTP `--host`/`--port`；前端经 `--data-parallel-address` / `--data-parallel-rpc-port`（默认 `29550`，范围 `1–65535`）连接远端 EngineCore；Worker 内部动态端口与选网分别由 `VLLM_HOST_IP`、`VLLM_PORT`、`GLOO_SOCKET_IFNAME` 与 HCCL 变量控制。

| 启动参数 / 环境变量 | 缺省与合法形态 | 关键行为与组合边界 |
| --- | --- | --- |
| `--distributed-executor-backend` | 默认 `None`；可选 `mp`、`uni`、`ray`、`external_launcher` 或自定义 `Executor` 子类路径 | 未指定时按全服务卡数 `world_size_across_dp > 1` 优先 `mp`（Ray 环境或 Ray DP 后端选 `ray`），全局单卡选 `uni`；`external_launcher` 会将 V1 多进程环境项置 `0` |
| `--headless` / `--api-server-count`（`-asc`） | `False` / `None`（仅 CLI 入口项） | 普通内部 LB（负载均衡）默认前端数等于全局 DP 数，外部 LB / 多端口 / Rust 前端取 `1`，`--headless` 置 `0` 且禁与正前端数或 hybrid 同开 |
| `--data-parallel-rank` / `--data-parallel-start-rank` | 默认 `None` | 显式 `rank` 走外部 LB（要求 `local` 为 `1` 或 `None`）；`v0.30.0` 中 `start_rank is not None and not headless` 即先推断 hybrid（随后按 `local == 1` 或 `local == dp_size` 收敛） |
| `ASCEND_RT_VISIBLE_DEVICES` | 逗号分隔本机设备列表 | 逻辑 `0` 对应列表首项；未设/空串时映射辅助函数返回原编号，实际设备可见性由 CANN 运行时决定 |
| `VLLM_HOST_IP` / `VLLM_PORT` | 空串探测 IPv4→IPv6 / `None`（十进制整数起点） | `VLLM_PORT` 为多动态端口递增起点并自动跳过 DP 保留区，不替代 HTTP `--port` 或 DP RPC 端口 |
| `VLLM_WORKER_MULTIPROC_METHOD` | 库默认 `fork`；CLI 未预设时填 `spawn` | Ray Actor、NUMA 绑定、已初始化 CUDA/XPU、WSL 等条件仍会强制改写为 `spawn` |
| `GLOO_SOCKET_IFNAME` | 精确网卡名（逗号多接口轮转） | 未设按 hostname 探测，失败回退 loopback；长度 `> 1` 才走显式列表 |
| `HCCL_SOCKET_IFNAME` / `HCCL_IF_IP` | Host 网卡匹配列表 / 单个本机 Host IP | `HCCL_IF_IP` 优先且仅作用于通过 root info 建通信域时的 Host 侧初始化套接字选网；`HCCL_SOCKET_IFNAME` 支持 `=精确名`、`^排除` |
| `HCCL_OP_EXPANSION_MODE` | `HOST`（默认）、`HOST_TS`、`AI_CPU`、`AIV` | `AIV` 在 Vector Core 展开通信算子，受算子/双机图模式及 `HCCL_DETERMINISTIC` 约束（详见[昇腾运行时调优](ascend-runtime-and-tuning.md#hccl-关键运行期调优aiv-直驱-roce链路-qos-与双超时机制)） |

### 会报什么错

- **CLI 与组合校验**：`--headless` 配正前端数报 `cannot be used with --headless`；多 LB 模式共存报 `Cannot use more than one data parallel load balancing mode`；`VLLM_PORT` 非整数或遇服务发现 URI 报 `must be a valid integer` / `appears to be a URI`。
- **配置与 EPLB 进程报错**：未建配置即读报 `Ascend config is not initialized. Please call init_ascend_config first.`；MRV1 漏设环境变量报 `The environment variable DYNAMIC_EPLB or EXPERT_MAP_RECORD of the EPLB must be set to true.`；`v0.30.0` MRV2 设两项旧变量为真则抛 `ValueError: DYNAMIC_EPLB and EXPERT_MAP_RECORD are Model Runner V1 controls. Unset them and use --enable-eplb with Model Runner V2.`。
- **启动方法覆写日志**：``We must use the `spawn` multiprocessing start method. Overriding `VLLM_WORKER_MULTIPROC_METHOD` to 'spawn'.`` 属正常告警，提示子进程须由各自入口补齐补丁。Worker 退出与 RPC 超时原文见[请求调用链](request-call-chain.md#会报什么错)。

### 开销和什么时候别开

- **`spawn` vs `fork`**：`spawn` 子进程须重导 `vllm` / `vllm-ascend` / `torch_npu`，启动慢于 `fork`，但可彻底规避设备句柄继承隐患，不应为求快把 `vllm serve` 的默认 `spawn` 强改回 `fork` [D]。
- **单进程 `uni`**：省去独立 Worker 与共享内存队列，但每执行器只管 1 个 Worker，多卡 TP/EP 不可靠换 `uni` 绕过协作 [D]。
- **HCCL `AIV` 展开模式**：占用 Vector Core 可能与计算争用，且双机图模式受限，切换模式后须在同一负载下实测验证。

### 源码位置

- **官方通信库规范与底稿**：PyTorch 2.10 Gloo 接口选择规则见官方文档 [S1]；CANN 9.1.X `HCCL_SOCKET_IFNAME`、`HCCL_IF_IP` 与 `HCCL_OP_EXPANSION_MODE` 规范见昇腾官方文档 [S2][S3][S4]；进程边界离线整理底稿见快照 [S45]。
- **前端、`headless`、协调器与共享准入（`v0.30.0`）**：`serve.py` 单前端复用主进程与 `headless` 守护、`CoreEngineProcManager` 与 `needs_dp_coordinator`、`DPCoordinatorProc.run_coordinator` 与 `SharedAdmissionStats` 64B 槽位见 `vllm@ced6857a` [C5][C14]；离线 `InprocClient` 与 `AsyncLLM` 强多进程见 `core_client.py`、`async_llm.py` 与 `llm_engine.py` [C9]。
- **Executor 选型、启动方法、端口与统计输出**：`ParallelConfig` 卡数与默认执行器、`MultiprocExecutor` 广播队列 / `output_rank` / `daemon=True`、`UniProcExecutor`、`get_mp_context` / `set_process_title`、`network_utils.py` 端口保留区与 URI 检查，以及 `execute_model is None` 判定和 `should_emit_output` / `make_stats()` 见 `vllm@ced6857a` [C17][C21][C24][C26]。
- **昇腾三进程补丁与配置缓存**：`_ensure_global_patch` 三处通用插件入口、`NPUPlatform.pre_register_and_update` 与 `check_and_update_config`、`NPUWorker.__init__`、`ascend_config.py` 模块缓存、`patch_multiproc_executor.py` 非守护改造、`patch_balance_schedule.py` 与 `patch_engine_core.py` 见 `vllm-ascend@c09d3e20` [C35][C39][C44]。
- **推导口径与待核项**：多卡与跨机角色进程总数公式（单机 DP2×TP4 为 12 个、双机 DP2×TP8 为 20 个）由并行维度与 `CoreEngineProcManager` 启动分支推出 [D]；按调用栈关键词定位进程归属为排查经验归纳 [A]；不同网卡与 `HCCL_OP_EXPANSION_MODE` 下的真实吞吐差异需真机实测确认 [I]。待核：容器内实际辅助进程清单与各部署环境实测建链耗时。
