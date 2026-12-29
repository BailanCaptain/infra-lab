---
id: inference-troubleshooting
title: 推理排障入口：先找到问题发生在哪一步
type: concept
origin: direct
legacyAnchors:
  现场实操双模交互式排障工作台: 多卡报错时，怎样区分首错与次生超时
  现场实操交互式排障工作台: 多卡报错时，怎样区分首错与次生超时
  现场首取信号先剥离次生超时再锁定首错-rank: 多卡报错时，怎样区分首错与次生超时
  放到-glm-双机哪些前提先不要改: 多机与缩卡复现：哪些前提先不要改
  生产边界与防坑速查表: 首错反查与高频误判核对
summary: >-
  面向昇腾推理服务的启动失败、崩溃强杀、显存溢出、多卡通信超时、输出异常与配置不生效等故障，先定界「最后正常点」并按分诊路径与最小取证命令止损（仅出现性能下降时，转到性能排障专页）。
aliases:
  - 推理故障排查
  - 推理排障
  - 推理问题
  - 启动失败
  - 模型加载失败
  - OOM
  - 显存持续增长
  - 通信超时
  - 推理卡死
  - 推理回归
  - 配置不生效
  - 缓存命中不生效
  - 乱码排查
  - 首错 Rank
  - EI0006
  - EI0002
  - SIGKILL
  - exitcode -9
  - '137'
  - HCCL_E_WAIT_TIMEOUT
  - plog
  - '507015'
  - '507034'
  - '507035'
  - '161002'
  - EZ1001
  - CheckSmmuFault
  - retCode=0x26
  - SMMU故障
  - libopapi.so
  - ZMQError
chapters:
  - '08'
order: 4
sources:
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L610-L622'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L744-L832'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L1098-L1146'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L419-L464'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L950-L966'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1259-L1268'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L647-L667'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L2111-L2133'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L586-L603'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/fa3_v1.py#L56-L66'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L477-L500'
  - 'vllm@62d4bc3c:vllm/v1/engine/utils.py#L361-L384'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L929-L996'
  - 'vllm@62d4bc3c:vllm/v1/engine/async_llm.py#L962-L973'
  - 'vllm@62d4bc3c:vllm/v1/metrics/loggers.py#L528-L744'
  - 'https://docs.vllm.ai/projects/ascend/en/latest/developer_guide/performance_and_debug/service_profiling_guide.html'
  - 'https://docs.vllm.ai/projects/ascend/en/latest/faqs.html'
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/910/API/runtimeapi/aclcppdevg_03_1345.html'
  - 'https://www.hiascend.com/document/detail/en/CANNCommunityEdition/910/API/aolapi/context/ops-nn/aclnn_return_code_nn.md'
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/900/API/hcclug/hcclug_000025.html'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L950'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1464-L2441'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L533-L538'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/fp8_config.py#L24-L79'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L676-L695'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L220-L234'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1706-L1752'
relations:
  - to: request-call-chain
    kind: builds-on
    note: 按最后成功站点找到进程、函数和跨进程交接
  - to: npu-worker-lifecycle
    kind: builds-on
    note: 启动失败沿设备初始化、权重、预算与预热逐段定位
  - to: ascend-config-system
    kind: builds-on
    note: 核对实际生效值，判断升级或配置是否改变路径
  - to: platform-plugin-registration
    kind: builds-on
    note: 版本号相同但安装文件与启动环境不同，先核对实际加载的插件和实现
  - to: kv-cache-memory-profiling
    kind: builds-on
    note: 区分启动预检、冷启动加载与 KV 后图捕获三类显存不足
  - to: cann-hccl
    kind: builds-on
    note: 区分首错卡引发的 EI0002 / EI0006 次生超时假象与真实设备网络/链路故障
verified:
  - releases/v0.34.0
evidence: C
contradicts: []
updated: '2026-12-29'
---

线上推理出了故障，最容易把现场搞乱的做法就是一上来盲改参数；真正省时间的第一步只有一件事——先钉死“最后哪一步还正常”。只要把最后正常点卡在某一段交接里，下一份该抓什么证据、哪些模块根本不用碰，立刻就清楚了。

排障前先把职责切开：**本页专打功能性、可用性与正确性故障**——服务起不来、进程被强杀、显存溢出（OOM）、多卡通信超时卡死、输出乱码以及配置静默不生效；如果服务能稳定吐出正确结果、只是首字或吞吐达不到目标，本页只负责用 `/metrics` 做第一刀切分，深度六路优化与对照实验交给 [性能排障](inference-performance-troubleshooting.md)、[停顿贯穿样例](inference-performance-walkthrough.md)、[推理测量](inference-benchmarking.md) 与 [性能分析](inference-performance-analysis.md)。

## 同样是“没有回答”，为什么要走不同的路

聊天页面一直转圈，业务方报上来的现象都叫“模型卡住了”。可机房里的真相往往截然不同：服务压根没完成启动；请求进门后堵在调度队列里没上车；或者 NPU 早就把结果算好了，只是文字积压在代理缓冲或回传路上。拿同一套调参动作往上套，不仅修不好，还会把原始现场冲掉。

把整条服务链路（对应[请求全景七站](request-overview.md)）收成四道交接界：先把机器、插件和权重准备好（启动阶段），接着 `API Server` 收下请求、套模板分词并交给**调度器**（决定每步让哪些请求上车的控制面）排班，然后昇腾 NPU 计算卡执行模型、产出以整数编号表示的 **token（词元）**，最后前端增量反分词并流式送回屏幕。排障的核心，就是沿这四道交接界找“上一步已确认成功、下一步断掉”的那条线：

```wiki-diagram
file: inference-troubleshooting-boundary
```

有个高频误判必须提前防住：你在入口日志里看到了请求，在设备日志里却查不到任何记录。千万别立刻断定“计算卡没执行”——这有两种完全不同的可能，要么请求一直留在 `waiting` 队列里没获调度，要么调度器发车后在进程通信途中丢了。更根本的是，**日志没查到只能证明当前采集缺证据，绝不能直接当成“没执行”**；先确认日志级别和采集点确实覆盖了该路径，再用缺失事件缩小范围。

## 把“没反应”变成能继续查的一条记录

拿一个**教学示意**走一遍“证据推着判断拐弯”的破案过程。假设入口在 `10:00:00` 收到请求 R，客户端等到 `10:00:30` 超时。单凭这两个时间点，根本不能说“模型算了 30 秒”。

如果客户端和服务之间隔了一层**代理**（例如 Nginx 或业务网关，一旦开了响应缓冲就会攒满一块数据再发），我们围绕同一条请求 R 按阶段补齐三份记录（时刻与步号均为教学示意）：

| 从哪里补记录 | 同一条 R 的示意记录 | 判断怎么立刻拐弯 |
| --- | --- | --- |
| 调度记录与各卡完成记录 | R 被分到第 42 步，该步全部参与计算卡均已算完 | 排除“一直没排上队”和“卡死在某张卡上” |
| 引擎输出与服务发送记录 | 前端在 `10:00:01` 就发出了首个内容片段 | 模型第 1 秒就算完了，30 秒等待不在推理计算里 |
| 代理接收与客户端接收记录 | 代理在 `10:00:01.1` 收到同一片段，客户端到超时仍未收到 | 锁定范围在代理转发缓冲、长连接或客户端读取链路 |

怎么坐实猜想？在隔离环境把录下的同一段响应流按原时序重放一遍：直连服务时客户端能逐段收到；经过原配置代理时片段停在代理里；只关掉代理缓冲后，经代理也能逐段收到；把旧配置改回去，卡顿再次复现。一来一回闭环后，再到真实服务复测首字、完整回答、断连中止与异常报错，才算结案。

**反过来，只要其中一份证据变了，排查方向就立刻掉头。** 如果 R 一直停在等待队列里，去查队列积压、并发上限和 KV 池容量；如果第 42 步只有一部分卡算完、另一张卡没动静，立刻去翻那张沉默卡的最早报错。核对代理日志时还要对上同一条请求的片段编号——光看到“代理收过数据”，那可能只是 HTTP 响应头、SSE 保活心跳或别的请求。

```wiki-diagram
file: inference-troubleshooting-experiment
```

真实机房里，通常靠三个主键把分散在不同进程里的记录串成一条线：用 **request ID（请求编号）** 认出同一条请求，用 **step ID（执行步号）** 认出同车计算的那一批，用 **rank（分布式卡号/进程编号）** 分清哪张计算卡在干活。默认日志未必三者齐全，缺哪项就在复现环境补哪项；进程与函数对应关系见 [请求调用链](request-call-chain.md)，现场采集动作表见 [性能贯穿样例](inference-performance-walkthrough.md#现场怎样拿到这些记录)。

## 多卡报错时，怎样区分首错与次生超时

手里拿到第一份现场文本后，切忌把不同性质的报警硬套进同一条“找首错 Rank”路径，先按信号类型拆成三条独立分诊线：

- **多卡集合通信超时（`EI0002` / `EI0006`）**：**`EI0002`**（昇腾多卡通信 HCCL 在算子执行期等对端通知超时）和 **`EI0006`**（HCCL 建链阶段 Socket 超时，对端提前崩溃退出也会连带触发）极易是同组其他卡早退引发的次生超时假象。先确认各节点时钟同步（或核清节点间时钟偏移），再合并同期全组日志与底层 `plog`，定位最早异常的**首错 Rank**并核对它的原始报错行；**只有在实例归属与设备映射能够确认时，才能把该 Rank 落到当前部署的物理卡位**，避免误将其他实例的 Rank 对应到本机物理卡。
- **进程突然退出（退出码 `137` / `SIGKILL`）**：退出码 `137`（常见 shell 按 `128 + 9` 折算的 `SIGKILL` 强杀信号）往往没有多卡首错 Rank，先核查宿主机 `dmesg`、容器 `cgroup` 内存限额（`OOMKilled` / `memory.events`）以及编排层健康检查与驱逐记录，排除主机和编排侧强杀后再查卡显存。
- **仅有性能下降或抢占（无报错退出）**：服务仍在正常吐字、没有异常退出时通常不存在“首错 Rank”，先抓取 `curl /metrics` 快照，区分队列积压（`vllm:num_requests_waiting`）、KV 缓存压力与抢占（`vllm:kv_cache_usage_perc` / `vllm:num_preemptions`）及执行耗时（`TTFT` / `ITL`），随后转入[性能排障专页](inference-performance-troubleshooting.md)做单变量对照。

## 按已经确认的阶段继续查

顺着下面十条分诊路线往下查前，先给自己留好“案发现场快照”：模型与分词器标识、实际安装版本和包文件路径、完整启动命令、每进程最终生效配置、原始输入以及第一处异常上下文。多卡部署务必收齐同期所有卡的日志，版本升级保留前后对照；之后每次验证**只主动改一个条件**，并留意它连带改变了哪些路径。

| 现象归类 | 先拿哪一份最小首取证据 | 优先分流去向 |
| --- | --- | --- |
| 启动/加载失败 | Worker 最后一条成功里程碑、首处报错栈、退出码与安装包路径 | [NPUWorker 启动](npu-worker-lifecycle.md)、[插件注册](platform-plugin-registration.md) |
| 延迟/吞吐/长尾 | `/metrics` 中的 KV 缓存占比、等待队列数、引擎 `TTFT`（首词时延）与 `ITL`（词间间隔） | [性能排障](inference-performance-troubleshooting.md)、[Roofline 与指标](roofline-and-metrics.md) |
| 内存与容量 | `dmesg`/`OOMKilled`（主机或容器内存溢出强杀标志）+ 启动各阶段显存 + 运行期抢占次数 | [显存探测](kv-cache-memory-profiling.md)、[设备内存](device-memory.md) |
| 输出与数值异常 | 模板展开后的输入 token 编号、生效采样参数、输出编号与结束原因 | [输出正确性排障](inference-correctness-troubleshooting.md) |
| 图捕获与算子失败 | 失败前输入形状/精度、生效图模式与关闭图模式的逐算子对照 | [ACL Graph](acl-graph.md)、[NPUGraph-ex](npugraph-ex.md) |
| 分布式通信超时 | 全组各卡按时间戳合并的前序日志与昇腾底层日志 `plog` + 链路预检 | [HCCL 通信](cann-hccl.md)、[集合通信](collective-communication.md) |
| 缓存与 P/D 分离 | 前缀复用命中记录、发送端/接收端请求映射与传输连接器状态 | [Prefix Caching](prefix-caching.md)、[PD 分离](pd-disaggregation.md)、[Mooncake](mooncake-connector.md) |
| 接口/流式/解析 | 直连服务的原始流式片段 vs 代理与客户端收到的内容 | [API 入口](api-server-entry.md)、[流式输出](streaming-output.md)、[结构化输出](structured-output.md) |
| 长运行卡死/取消 | 连续活动请求数、完成计数、进程存活状态与取消后的块释放记录 | [请求收尾](request-teardown.md)、[容量与恢复案例](inference-capacity-and-reliability.md) |
| 版本与配置回归 | 升级前后 commit、安装路径与每进程最终生效的 `AscendConfig` | [配置系统](ascend-config-system.md)、[补丁系统](ascend-patch-system.md) |

### 启动、依赖与加载：还没到接请求这一步

服务还没亮起监听端口就退出时，先补齐三件事：顺着 [NPUWorker 启动顺序](npu-worker-lifecycle.md) 找到最后一条成功里程碑；留住第一处报错栈和出错卡号（多卡同步收齐其他卡日志）；核对实际导入的安装包路径与驱动版本（版本号相同但环境里装了两份包、导错路径在现场屡见不鲜）。

很多“一启动就崩”其实是硬门禁主动拦截的结果。在 `v0.34.0` 下重点核对四类常见拦截：

- **卡型与安装包不匹配**：标准 `pip` wheel 编译期锁死 `Atlas A2`，装到 `A3`、`310P` 或 `950DT` 上会在 Worker 启动期立即抛 `RuntimeError`（五维配套核对见 [新模型上线](ascend-model-onboarding.md)）。
- **硬件档位与精度门禁**：Atlas 300I DUO（`310P`）属于兼容性硬件档位，不支持 `bfloat16`（16 位脑浮点）、原生 `FP8`、Triton 与 `npugraph_ex`，必须显式传入 `--dtype float16`（或 **ModelSlim** 导出的 `W8A8-310P`）并关闭 `enable_npugraph_ex`；普通 **GQA**（分组查询注意力）模型开 `--kv-cache-dtype int8` 时，缺少离线静态校准的 **C8 scale**（INT8 KV 缩放因子）会在注意力层抛 `ValueError`；`Atlas A2/A3` 加载原生分块 `FP8` 会在启动时抛 `NotImplementedError`，应先更换权重。
- **同卡并发进程污染量测基准**：若启动 `profile_run()` 期间同卡旁路进程刚好释放了显存，导致结束后空闲显存反而大于初始快照，程序会直接抛出 `Error in memory profiling` 断言中止——这不是 OOM，而是外部进程污染了显存统计基准，隔离设备或错峰拉起即可。
- **退出码 `137`（子进程 `exitcode: -9`）**：日志戛然而止且没有 Python 显存异常时，**`137` 是操作系统发出的 `SIGKILL` 强杀信号，绝不能直接证明 NPU 显存不够**。绝大多数情况是宿主机内存或容器内存限额被打爆，或被编排健康探针杀掉；务必先走 [进程退出的三步检查](device-memory.md#进程突然退出先查哪三件事) 查 `dmesg`、**`cgroup`**（Linux 容器资源控制组）下的 `memory.events` 与 `OOMKilled`，排除主机侧限制后再看卡显存。

定位到具体阶段后，在隔离环境用最小配置复现，跑通后再逐项加回，把真正触发故障的开关揪出来。

### 延迟、吞吐与长尾：请求能完成，但等得不合适

服务能稳定产出正常文本、没有崩溃也没有报错，却感觉首字慢或吞吐低，先别急着瞎调参。第一步对齐口径（见 [敲下回车之后](request-journey.md#第一程敲下回车到首字上屏ttfb--ttft--ttfc--ttfa-各量哪一段) 与 [推理测量](inference-benchmarking.md)）：引擎内部 `TTFT` 只量进门到产出第 1 个输出 token，不含公网往返和客户端拼字上屏的 `TTFC / TTFVT`，也不等同于网关刚回 HTTP 头的 `TTFB` 或思考模型跳出 `<think>` 后的 `TTFA`。

MRV2 环境下先用 `/metrics` 做第一刀切分（单次 `curl /metrics` 可直接核对瞬时水位 Gauge 如 `num_requests_waiting`/`kv_cache_usage_perc` 及非零抢占计数；若要判断吞吐趋势或时延直方图分布，则须做两次对齐差分或用 PromQL `rate(...)` 窗口计算），随后把深度调优交给 [性能排障](inference-performance-troubleshooting.md)：

- **显存缓存枯竭型（调度抢占风暴）**：`vllm:kv_cache_usage_perc` 长期顶在 `0.95` 以上，同时 `vllm:num_preemptions`（抢占计数）一路攀升、`vllm:num_requests_waiting > 0`。触发抢占并非写死 `0.95` 阈值，而是调度器给在跑请求借 KV 块时拿不到空槽，且当前没有挂起待释放的传输块、队尾又存在可立刻回收块的请求，只能暂停队尾请求腾出块，等有空位再退回重算。
- **缓存很空却依然很慢（先排除两类常见误配）**：若 KV 占比很低且等待队列为 `0`，先查两颗最常见“自伤雷”——① 首字 `TTFT` 偏高时，除核对 [Chunked Prefill](chunked-prefill.md) 单步预算外，立刻查是否误留 `VLLM_LOGGING_LEVEL=DEBUG`（热路径每步读分配器并校验图指针，在 `Ascend 910B3` `Qwen3-8B` 八卡单并发下把 `TTFT` 从 `139.07 ms` 拖到 `193.98 ms`，恶化 `+39.48%`）；② 吐字间隔 `ITL` / 平均单词耗时 `TPOT` 偏高时，检查是否误加 `--enforce-eager` 关闭静态图（`Qwen3-30B-A3B` 实测对照中，误走逐算子叠加拆池配置使单并发 `TPOT` 从 `77.90 ms` 放大到 `307.83 ms`），以及是否盲目扩 **TP** 导致通信与整池复制反噬（完整实测见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)）。

### 内存与容量：先分清在哪个时点装不下

看到“内存不足”，先划清第一道楚河汉界：**是宿主机/容器内存（DRAM）爆了，还是昇腾卡显存（HBM）爆了？** 进程以退出码 `137` 消失的，先顺着 [主机与容器内存判别](device-memory.md#主机还有空闲为什么容器里的进程先被终止) 与 [主机内存与大页](host-memory-and-hugepages.md) 把主机层排除干净。

确认落在昇腾卡显存（HBM）一侧后，沿着从冷启动到稳态服务的四个连续时点逐个核对——这四个出口对应四项完全不同的显存预算，修法绝不能混用：

```wiki-diagram
file: troubleshooting-fig-memory-triage
```

1. **出口 ① 启动前显存摸底就被拒（`init_snapshot`）**：还没加载权重，进程就发现当前卡上空闲显存小于 $u \times T$（`gpu_memory_utilization × 总显存`），直接抛 `ValueError` 退出。八成是卡上残留僵尸进程或其他混布任务，先敲 `npu-smi info` 查占卡进程。
2. **出口 ② 加载权重或试跑摸峰期爆显存（`profile_run`）**：先看报错栈停在加载权重还是试跑前向。权重还没装完就爆，说明单卡本来装不下（扩 TP/EP 或换量化。A2/A3 上遇到分块 FP8 拒载则先查硬件支持）；若死在初始化持久输入缓冲、LoRA 索引表或 `profile_run` 假前向峰值，**先收紧 `max_num_batched_tokens` 与 `max_num_seqs`** 往往立竿见影；若抛的是 `Error in memory profiling` 断言，则属同卡外部进程释放显存污染基准，不是真 OOM。
3. **出口 ③ KV 缓存池划完之后的录图期爆显存（`capture_model`）**：最迷惑人的坑就在这里——权重与 KV 池都已顺利划完，最后录 **ACLGraph** 却崩了。因为录图吃的是预算外余量 $F - u \times T$（空卡时即 $(1 - u) \times T$）。拿真实 **`Ascend 910B3`** 做一次零跳步核算：板卡标称 `64 GiB`，但进程可见总显存 $T = 60.96\text{ GiB}$、启动空闲 $F \approx 60.57\text{ GiB}$；设 `u = 0.90` 时目标预算 $60.96 \times 0.90 = 54.86\text{ GiB}$，预算外只剩约 `5.71 GiB`。实机测得连 `Qwen3-0.6B` 在 `u = 0.90`（划出 `53.47 GiB` KV 与 35 档 `PIECEWISE`）后，也在 `FULL` 第 `1/35` 档融合注意力算子里因申请 `1.98 GiB` > 仅剩 `1.71 GiB` 抛出 `NPU out of memory`；降到 `u = 0.82` 后稳稳通过（录图实占 `3.90 GiB`）。注意录图途中崩掉**不会**打印建议字节日志；成功录图（或跳过录图）且未手传字节上限时才会印出建议值（日志文字误印成 `--kv-cache-memory=`，正式参数名为 `--kv-cache-memory-bytes`）。
4. **出口 ④ 运行期 KV 池顶满抢占 vs 池复用与真泄漏**：请求结束后 `npu-smi` 已用显存不下降属于正常**显存池复用**（PyTorch 缓存分配器与分页 KV 池留着空块供复用，不退还操作系统）。判断是否真泄漏，必须同并发同稳态同时观察活跃请求数与空闲 KV 块数：只有已结束请求的块长期不归还、空闲块单调下跌，才按 [请求收尾](request-teardown.md) 追未释放引用。

换了量化方案、模型长度或缓存格式后，单块字节数和非缓存开销都会改变，不能直接沿用旧部署的块数；`v0.34.0` 标准主基线按 `Qwen3-8B` / `Qwen3-30B-A3B` 口径在 [显存探测](kv-cache-memory-profiling.md) 核算，历史双机 GLM 预算见 [GLM 双机显存预算](glm-5-3-flash-two-node.md#剩下的显存变成多少-kv-cache)。

### 输出与数值：先找第一处不同

遇到乱码、复读机、空输出、同问不同答或 `NaN`（无效数值），切忌一眼看到乱码就拍板“量化坏了”。文本、token 编号与模型打分是三层不同的数据——**屏幕上看着一样的提示词，套完聊天模板后送进模型的 token 编号未必一致**。先核对展开后的输入 token 编号，再固定采样参数（如 `temperature=0` 做贪心解码）排除随机性，随后在同一段前缀下找出输出编号首次分叉的位置：编号一致但文字乱码，追反分词和流式切包；编号本身分叉，对照 [输出正确性排障](inference-correctness-troubleshooting.md) 二分排查缓存、图模式与量化。

### 编译、图与算子：配置启用后，实际走了什么

昇腾推理默认用 **graph mode（图模式）** 把固定形状的计算预先录下来反复回放，省去 CPU 逐个下发算子的开销；**eager（逐算子模式）** 则每步现算现发（下发队列与运行时边界见 [昇腾运行时与调优](ascend-runtime-and-tuning.md)）。遇到图捕获失败、频繁重编译或算子报形状/精度不支持，先留住报错前输入形状、数据类型与实际生效图模式，顺着 [图模式分层](graph-mode-layer.md) 定界。

在 `v0.34.0` 下，FA3（第三代融合注意力算子）与 `FULL_DECODE_ONLY` 叠加会抛 `ValueError`。另一个常见问题是融合开关没有生效。硬件缺少 `NPUGRAPH_EX` 能力时先查设备限制。图模式设为 `NONE` 或回退到 `NONE` 时，平台会关闭 `enable_npugraph_ex`、`enable_static_kernel` 和 `enable_super_kernel`。默认 `FULL_AND_PIECEWISE` 的常规分段编译路径保留这些开关。定位时固定输入拿图模式与 `--enforce-eager` 二分对照：仅图模式崩就把范围锁在录图/回放路径（分查 [ACLGraph](acl-graph.md) 与 [NPUGraph-ex](npugraph-ex.md)），但关图跑通只是隔离手段，绝不能拿关图结果当生产结论。

### 分布式通信：区分交换慢和有人没到

多机部署首次起服或改完网络配置，先按 [HCCL 设备网络预检](cann-hccl.md#启动多机前先检查哪一层网络) 把主机 IP、API 端口与 NPU 业务网卡连通性逐项测通，再进推理排障。

线上遇到多卡通信超时或卡顿，先记住一个基本事实：**集合通信就像大家约好在门口集合再出发——日志里喊“等超时了”的卡，往往是准时到场却被放鸽子的受害者。** 多卡通信慢或超时对应三条完全不同的时间线：

```wiki-diagram
file: troubleshooting-fig-first-fault
```

现场务必严格按 **A → B → C** 顺序收敛，绝不能一见超时就先找网管换光模块：

1. **先排分支 A（揪出最早崩溃的“首错卡”）**：某张卡在前序算子或录图期就崩溃退出了，压根没走到集合屏障，其余正常卡苦等到超时后满屏刷出次生 **`EI0002`**（执行期等对端通知超时 / `HCCL_E_WAIT_TIMEOUT`）或 **`EI0006`**（建链阶段等对端 Socket 超时）。把全组节点日志与 CANN 底层 `plog` 按时间戳合并排序，往前翻出时间最早的主错——别默认盯着 Rank 0 看。另注意 `v0.34.0` 下当 `VLLM_EXECUTE_MODEL_TIMEOUT_SECONDS < 1836` 时平台会自动抬升至 `3000s` 以覆盖 HCCL 1836 秒默认超时，启动日志里打印这句提示属于正常保护而非报错（`main` 开启 `--enable-fault-tolerance` 时会强制 `TASK_QUEUE_ENABLE=0` 并用 [`npu_op_timeout_seconds`](../params/npu-op-timeout-seconds-b0b26172f243.md) 覆盖 HCCL 超时变量，详见文末版本切片）。
2. **再区分分支 B 与 C（有人迟到 vs 网络真慢）**：如果全组零报错只是通信耗时很长，去比各张卡在设备侧抵达屏障的时刻。某张卡因 DP 分流偏斜、MoE 专家热点或 Python 垃圾回收迟到时，早到卡干等的时间都会算进通信耗时；只有确认全员几乎同时到齐而交换本身仍慢，才落到分支 C，用匹配拓扑与消息规模的 `hccn_tool` / `hccl_test` 查链路，并核对真实并发负载下的带宽竞争（见 [集合通信](collective-communication.md) 与 [性能分析](inference-performance-analysis.md)）。

### 缓存和分离部署：命中、可用、传到，是三件事

遇到前缀缓存命中率异常、输出串状态或 PD 分离卡在传输，把三件事拆开查：**缓存键有没有命中、命中的数据此刻可不可用、跨机传输有没有送达确认**。例如在 `v0.34.0` 下，GQA 模型配 `MooncakeConnector` 时不支持同时开 C8 KV 量化，启动校验会直接拦下。

定位时固定输入跑冷、热两遍，确认不仅有“命中日志”，而且实际重算 token 数确实下降；分离部署核对发送端与接收端的请求映射和完成信号，锁定本地复用还是外部连接器交接，再分别进入 [Prefix Caching](prefix-caching.md)、[PD 分离](pd-disaggregation.md)、[Mooncake](mooncake-connector.md) 或 [分层卸载](kv-cache-layerwise-offload.md)。“命中数一样多、第二次首字却更慢”的拆解见 [DeepSeek 生产案例](deepseek-serving-case.md#命中一样多为什么第二次首字更慢)。

### 接口与服务能力：结果在哪一层变得不可用

流式半路断开、输出 JSON 缺括号、工具调用未解析或多模态图片被拒时，先留齐 HTTP 状态码、原始请求体、直连服务抓到的原始流式片段、结束原因和最终客户端内容。区分两道不同工序：**结构化输出**在生成阶段卡死词表约束可选 token，而**工具解析器**在生成之后把文本切成结构化字段；多模态视觉编码慢或反复重算另转 [多模态特征缓存](multimodal-encoder-cache.md)。固定同一输入直连服务对比代理与客户端：原始流完整而前端缺失就追传输与解析，入口被拒查 [API 入口](api-server-entry.md)，约束失效查 [结构化输出](structured-output.md)，增量切包查 [流式输出](streaming-output.md)。

### 长运行与恢复：停止前后，谁还持有这条请求

服务跑着跑着卡死、点停止生成后卡上仍在空算，或缩容排空下不去时，先分清：**还有活在推进只是极慢，还是所有相关进度彻底停摆？** 连续记录活跃请求数、完成计数、设备进度、各进程存活状态和首个停住时刻。测试取消时，在隔离环境对单条可追踪请求发起断连，按 [请求收尾](request-teardown.md) 逐段核对前端取消通知、引擎中止与 KV 块归还。重启后暂时好了只说明状态被清空，不算找到根因；缩扩容与实例下线转 [容量与恢复案例](inference-capacity-and-reliability.md)，RFork 零拷贝快载排障转 [RFork 排障专页](rfork-troubleshooting.md)。

### 版本与配置回归：同一命令不等于同一路径

升级后变慢、输出漂移或参数像没生效，先留好升级前后精确版本、安装包路径、镜像、启动日志与每进程最终生效配置。在 `v0.34.0` 下，`AscendConfig` 对 `--additional-config` 采用 `extra="forbid"` 严格校验，正常环境下拼错键名会直接拒跑；但**如果当前 Python 环境装有 `vllm_omni` 包**，初始化会在校验前打一条警告并剥离未知顶层键，服务继续启动。叠加硬件档位静默降级，“命令没报错”绝不等于特性生效；先对照 [配置系统](ascend-config-system.md) 查实际生效值，再查 [补丁系统](ascend-patch-system.md) 是否替换了实现，切忌把新版参数硬抄回旧版环境。

### Ascend 910B3 真机高频报错与 DEBUG 延迟陷阱速查

把 `Ascend 910B3` 历史镜像下单卡与八卡实机复现的六类高频故障标本汇成速查表（完整实机记录见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)）：

| 实机故障标本 / 现象 | 首错栈位置与关键特征 | 易混淆陷阱与一步处置动作 |
| --- | --- | --- |
| **1. `u=0.90` 录图期 FIA 显存溢出** | 通过试跑（`Qwen3-0.6B` 划出 `53.47 GiB` KV）和 35 档分段图后，在 `FULL` 第 `1/35` 档融合注意力申请 `1.98 GiB` > 剩余 `1.71 GiB` 抛 `NPU out of memory` | 并非试跑失败；录图崩掉不会输出建议字节日志，直接下调 `--gpu-memory-utilization`（如 `0.82`），录图通过后再按 `--kv-cache-memory-bytes` 固化（见 [ACL Graph](acl-graph.md)） |
| **2. Sleep 唤醒 `FRACTAL_NZ` 拦截** | `wake_up()` 抛 `ValueError: FRACTAL_NZ mode is enabled...` | 普通 BF16 权重在默认 `weight_nz_mode=1` 下并未转分形排布，但恢复权重时配置非零就会被拒，单独唤醒 `kv_cache` 不触发此检查；显式传 `'{"weight_nz_mode":0}'`（见 [Sleep Mode](sleep-mode.md)） |
| **3. PD 分离 `TP_P % TP_D != 0`** | 如 Prefill 2 卡、Decode 4 卡触发 `ValidationError`（`Prefill TP size must be divisible by Decode TP size.`） | 对齐两端张量并行度，使 Prefill TP 为 Decode TP 整数倍（见 [PD 分离](pd-disaggregation.md)） |
| **4. `MooncakeConnectorV2` 配 `kv_both`** | 解析为拉取连接器后在 worker 抛 `ValueError: Mooncake worker requires exactly one KV transfer role, got 'kv_both'` | 拆成独立 `kv_producer` 与 `kv_consumer`；正常日志打印配置名或 `HCCL operator is 1836s` 并非报错（见 [Mooncake](mooncake-connector.md)） |
| **5. 未量化 GQA 传 `--kv-cache-dtype int8`** | 注意力层抛 `ValueError: The current GQA‑related models adopt static quantization...`（含不换行连字符） | 缺离线 C8 静态校准权重，区别于带 C8 权重配普通 Mooncake 的传输拦截（见 [KV cache 量化](kv-cache-quantization.md)） |
| **6. 误留 `VLLM_LOGGING_LEVEL=DEBUG`** | 不报错不退出，但每步读分配器并在图回放时逐张量校验地址指针，`TP=8 c=1` 单样本 `TTFT` `+39.48%` | 压测与生产立刻切回 `VLLM_LOGGING_LEVEL=INFO`；不要误以为是每步调用设备同步接口（见 [设备内存](device-memory.md)） |

### CANN 与 AscendCL 高频数字错误码速查

外层 Python 报错常只停在笼统的 `synchronize stream failed` 或 `AclrtSynchronizeStreamWithTimeout`，真正区分芯片计算异常、算子入参越界和图捕获限制的密码在底层数字错误码和 `plog` 日志里：

| 数字错误码与常见外层报错 | 官方定义 | 现场常见诱因（待日志核实） | 首取证据与下一步去向 |
| --- | --- | --- | --- |
| **`507015`**（`aicore exception` / `CheckSmmuFault` `retCode=0x26`） | **AI Core 执行异常**（区别于算术溢出码 `207003`） | 核函数访存未对齐、片上/全局显存越界或指令约束违例 | 进同 PID 的 `plog` 搜 `CheckSmmuFault`、`retCode=0x26` 和首处 `fault kernel_name`，转 [AI Core](ai-core.md) 或 [ACL Graph](acl-graph.md) |
| **`507034`**（`vector core timeout`） | **Vector Core 向量核执行超时** | 超长序列单步计算超阈值，或核内同步未释放 | 核对超长序列与单步批预算，多卡时同步按时间戳排 [HCCL 通信](cann-hccl.md) 慢卡拖尾 |
| **`507035`**（`vector core exception`） | **Vector Core 向量核执行异常** | 向量指令遇到特殊数值、分块偏移或片上缓冲越界 | 抓 `plog` 里的 `vec error info` 与输入形状分布，转 [AI Core](ai-core.md) 与 [算子与 kernel](ops-and-kernels.md) |
| **`161002`**（`ACLNN_ERR_PARAM_INVALID`） | **`aclnn` 算子入参无效** | 输入输出精度、维度、步长或量化缩放因子不满足算子约束 | 查紧邻报错的 `aclGetRecentErrMsg` 明细，转 [算子与 kernel](ops-and-kernels.md) |
| **`107030`**（`CAPTURE_MODE_NOT_SUPPORT`） | **当前图捕获模式不支持该操作** | 录图流内混入受限同步或内存拷贝（部分算子仅打日志不中断推理） | 先核实服务是否真中断；若录图失败用 `--enforce-eager` 对照并转 [ACL Graph](acl-graph.md) |

## 多机与缩卡复现：哪些前提先不要改

排查跨卡或跨机等待时，先按实际生效的通信域（`TP`、`DP`、`EP`、`PP`）锁定等待方与最早异常卡；开启跨组专家并行（EP）时，即便某个数据并行组此刻没有用户请求，也必须执行陪跑（dummy）步参与全局通信，千万别把这类等待误判成前端堵塞。

在测试环境缩卡复现线上故障时要牢记：**减卡、换小模型或改量化精度，都会连带改变权重切分方式、静态图档位和算子路径。** 务必先在原配置下把“最后正常在哪一步”的边界证据拿到手，再决定怎么精简复现；如果最小复现和线上条件有差异，必须把差异明明白白写进结论。双机 16 卡（`TP8/DP2/EP16`）历史算例的排障后果归档于 [GLM-5.3-Flash 双机部署](glm-5-3-flash-two-node.md#这套部署给后面各章留下的后果)。

## 四条现场最小取证命令（复制即查）

排障没有“一开全亮”的万能开关——一次把所有调试开关全打开，反而会改变时序与显存水位把原问题藏起来。按已确认阶段直接复制下面四条最小取证命令（第 1 条核启动显存四阶段，第 2 条用于多卡报错按时间戳溯源，第 3 条先查退出码 `137` 主机/容器强杀，第 4 条用于无报错性能下降或抢占分流）：

```bash
# 1. 启动与显存四阶段里程碑速查（区分摸底预检 / 加载权重 / KV 池 / 录图）
grep -nE "Free memory on device|Loading model weights took|Model loading took|Available KV cache memory|capture_model|NPU out of memory|Error in memory profiling" serve.log

# 2. 多机汇总日志按统一时间戳字段排序（前提：各节点时钟已同步且日志含统一时间格式；
#    不可对 grep -rn 结果直接 sort，否则会按文件名而非时间排序；保留“文件:行号:原文（含 Rank）”，
#    过滤后的第一行仅作最早候选，切勿机械等同为主错，仍须回看原文件上下文并核对实例与设备映射）
grep -rnE "ERROR|CRITICAL|FATAL|OutOfMemoryError|NPU out of memory|507015|507034|507035|161002|EI0006" ./all_node_logs/ \
  | grep -vE "EI0002|Notify.*timeout" \
  | awk '{ ts = "9999-99-99 99:99:99"; if (match($0, /[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?/)) ts = substr($0, RSTART, RLENGTH); else if (match($0, /[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?/)) ts = substr($0, RSTART, RLENGTH); print ts "\t" $0 }' \
  | LC_ALL=C sort -t "$(printf '\t')" -k1,1 \
  | head -n 40

# 3. 退出码 137 先查宿主机/容器内存 OOM，切勿直接砍 NPU KV
dmesg -T | grep -iE "killed process|oom-killer" | tail -n 20

# 4. 运行期采集 Prometheus /metrics（单次快照核对瞬时 Gauge 与非零抢占；时延直方图与增速趋势须做两点差分或 PromQL rate()）
curl -s http://127.0.0.1:8000/metrics | grep -E "vllm:(kv_cache_usage_perc|num_requests_running|num_requests_waiting|num_preemptions|time_to_first_token_seconds|inter_token_latency_seconds)"
```

如果服务能完整跑通、四条命令均无报错，但依然不清楚时间卡在哪一段，继续按 [贯穿样例的最小取证步骤](inference-performance-walkthrough.md#怎么开) 与 [性能排障](inference-performance-troubleshooting.md) 深入采集。

## 首错反查与高频误判核对

下面这张四卡时间轴一眼讲透“为什么绝不能盯着末尾刷屏的通信超时乱查，而必须按时间戳反查 12 ms 首发故障的卡 3”，随后按线上误判代价收束六条最高频排障陷阱：

```wiki-diagram
file: troubleshooting-fig-myths
```

| 常见误判 / 线上陷阱 | 真实根因与边界条件 | 正确处置与下一步入口 |
| --- | --- | --- |
| **启动命令写了优化参数且没报错，以为功能肯定在跑** | `310P` 缺少融合图能力，图模式 `NONE` 会清空三个融合开关；环境装有 `vllm_omni` 时未知顶层配置键会被警告剥离而非拒跑 | 核对启动日志里每进程最终生效的 `AscendConfig` 与安装包实际路径 |
| **多卡刷屏 `EI0002` 或 `EI0006`，就默认怪 Rank 0 或先换交换机** | `EI0002`（执行期等待超时）和 `EI0006`（建链期超时）都极易被单张早退崩溃卡连带触发，刷屏的往往是无辜受害卡 | 合并全组日志与 `plog` 按时间戳反查最早主错，先锁定首错 Rank 与原始报错日志行，再对照 [HCCL 通信](cann-hccl.md) 排查链路 |
| **看到 `exitcode = -9` 或退出码 `137`，直接大砍 NPU KV 显存** | `137` 是操作系统 `SIGKILL` 强杀信号，常见诱因是宿主机/容器内存（DRAM）OOM 或探针驱逐；真正的昇腾显存不足会抛明确 Python 异常或启动预检拦截 | 先查 `dmesg`、cgroup `memory.events` 与 `OOMKilled`，确认非主机限制再查卡显存 |
| **加上 `--enforce-eager` 跑通了，就宣布故障已经修好** | 关图跑通只是完成二分隔离，证明问题落在录图/回放路径差异，绝非生产结案（关图会导致严重吐字退化） | 逐项加回对照修复根因，并回到原生产配置复测延迟与正确性 |
| **输出乱码直接甩锅量化，或日志里没看到就断定没执行** | 模板展开差异、反分词切包、采样参数都能引发乱码；日志缺失更可能只是日志级别或采集点未覆盖 | 先比对输入/输出 token 编号与采集覆盖面，再转 [输出正确性排障](inference-correctness-troubleshooting.md) |
| **把教学示意图里的毫秒数或压测工具报错直接当硬件实测** | 文中的教学示意图仅用来建立阶段定位直觉，不含具体机型实测耗时 | 现场定量验收必须回到实机日志、`/metrics` 与短窗口 profiling |

如果启动失败且命令中带 `--enable-fault-tolerance`，先核对版本。基线 NPUWorker 明确拒绝 GPU sentinel，`main` 才有 NPU 容错超时联动。

## 对照源码

### 源码位置

两版昇腾都由 MRV2 执行模型。定位首错时，先分清平台校验、Worker 初始化和模型前向。

- **启动显存四阶段、Sleep 守卫与 DEBUG 日志开销**：`NPUWorker` 的 `_get_gpu_memory_utilization()` 求值 [C23] 与 `init_snapshot` 初始空闲显存预检 [C1]、`determine_available_memory` 中的 `profile_run` 峰值试跑与 `Error in memory profiling` 断言 [C2]、`compile_or_warm_up_model` 录图捕获与推荐 KV 字节日志（日志误印 `--kv-cache-memory=`，正式参数为 `--kv-cache-memory-bytes`）[C3]、`wake_up()` 恢复权重时对非零 `weight_nz_mode` 的 `FRACTAL_NZ` 拦截 [C4]，以及 `execute_model` 在 `DEBUG` 级别下的每步分配器日志 [C5]。
- **配置校验、硬件档位与兼容拦截**：`AscendConfig` 采用 Pydantic `extra="forbid"` 严拒未知键及 PD/Mooncake 校验 [C7]，`init_ascend_config` 在发现 `vllm_omni` 时警告剥离未知顶层键 [C8]；`attention_v1.py` 拦截无静态 C8 校准权重的 GQA `int8` 配置 [C9]，`fa3_v1.py` 拦截 FA3 叠加 `FULL_DECODE_ONLY` [C10]，`hardware_profile.py` 定义 `310P` 兼容档位。`platform.py` 对分段编译与 `NONE` 分别处理 [C27]。
- **多卡超时、进程强退、调度抢占与收尾监控**：`platform.py` 在 `VLLM_EXECUTE_MODEL_TIMEOUT_SECONDS < 1836` 时自动抬升至 `3000s` 覆盖算子超时 [C6]；上游 `utils.py` 汇总子进程退出码（`exitcode = -9`）[C12]，`scheduler.py` 判定 `allocate_slots` 返回 `None` 且无挂起 connector 释块时才触发抢占 [C13]，`async_llm.py` 负责取消中止释放，`loggers.py` 注册 `vllm:num_requests_running` / `vllm:num_requests_waiting` / `vllm:kv_cache_usage_perc` / `vllm:num_preemptions` 等 Prometheus 指标。
- **官方文档与 `Ascend 910B3` 真机标本**：官方 Profiling 指南 [S16] 与 FAQ [S17] 提供采集与排障索引；AscendCL Runtime 返回码 [S18]、`aclnn` 返回码 [S19] 与 CANN 9.0 HCCL 错误码参考 [S20] 定义 `507015`/`507034`/`507035`/`161002`/`107030` 与 `EI0002`/`EI0006` 边界；`Ascend 910B3` 八卡扩展、`DEBUG` `+39.48%` 延迟对照与五份真实故障栈标本归档于真机实测基线 [M21][M22]。
- **方法论与示意边界**：十类分诊与判别实验是基于上述机制组织的诊断方法 [I]；抢占与表外余量 $F - u \times T$ 关系由源码与显存公式推出 [D]；请求 R 的 30 秒超时与四卡 12 ms / 40 ms 时间轴为教学示意 [A]，不代表目标硬件实测耗时。
