---
id: hccl-buffer
legacyIds:
  - gap-a5164fe10fa9184412f8
title: HCCL buffer：通信缓冲怎样配置与占用显存
type: concept
legacyAnchors:
  常见误解: 如何从通信域估算显存占用
  生产边界与防坑速查表: 建组失败和缓冲不足怎样区分
  放到-glm-双机本部署建了哪些组各留多大: 标准单机对照qwen3-8b-与-qwen3-30b-a3b-建哪些组
  复杂异构实战对照glm-双机建了哪些组如何折算容量: 标准单机对照qwen3-8b-与-qwen3-30b-a3b-建哪些组
  双机-16-卡混合部署建了哪些组如何折算容量: 标准单机对照qwen3-8b-与-qwen3-30b-a3b-建哪些组
  配置值怎样折算成容量参考: 标准单机对照qwen3-8b-与-qwen3-30b-a3b-建哪些组
  怎么开与开销边界: 常用部署配方复制即跑
summary: >-
  HCCL 是昇腾的集合通信库。它为跨卡交换预留显存，这部分空间越大，留给请求历史的空间就越少。
aliases:
  - HCCL buffer
  - HCCL_BUFFSIZE
  - HCCL_BUFFSIZE_EP
  - hccl_buffer_size
  - HCCL 缓冲区
  - HCCL 通信缓冲
  - HCCL 显存占用
  - 通信域复用
  - GroupCoordinatorPatch
  - HCCL buffer：每个通信组各自预留的一块显存
chapters:
  - '13'
order: 40
sources:
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/910/commlib/hcclug/docs/en/user_guide/hccl_env/HCCL_BUFFSIZE.md'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/performance_and_debug/optimization_and_tuning.md#L130-L145'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L73-L77'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L1241-L1289'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/worker/patch_distributed.py#L31-L170'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/worker/_hccl_pg_registry.py#L60-L135'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/parallel_state.py#L87-L115'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L461-L470'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L567-L625'
  - 'vllm@62d4bc3c:vllm/utils/mem_utils.py#L300-L335'
  - 'vllm-ascend@4fdaeb39:csrc/mc2/dispatch_ffn_combine/op_host/dispatch_ffn_combine_tiling.cpp#L63-L85'
  - 'vllm-ascend@4fdaeb39:csrc/mc2/dispatch_ffn_combine/op_host/dispatch_ffn_combine_tiling.cpp#L285-L295'
  - 'raw:sha256-97e6c7fb6e76903d70deec459437f24b4f1a2befdd32030314f387b98bfcba1e.md#L1-L719'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/release_notes.md#L608-L615'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L1077'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: collective-communication
    kind: builds-on
    note: 先看清一次集合通信的输入输出是什么
  - to: cann-hccl
    kind: builds-on
    note: 通信组怎么分、走哪条物理链路在那页
  - to: device-memory
    kind: builds-on
    note: 理解权重以外的设备内存开销
contradicts: []
updated: '2026-12-07'
origin: gap
rawSources:
  - >-
    raw/sha256-905971ffcb5c66867cbc02fe98b1ecaf3394ac7dae5cda4eaa98c5343ee85cb0.md
  - >-
    raw/sha256-97e6c7fb6e76903d70deec459437f24b4f1a2befdd32030314f387b98bfcba1e.md
  - >-
    raw/sha256-c00f9564c28c3b320827d06525af4c3bd334639d8bcda54d5260c760197302d8.md
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

## HCCL buffer 是什么，通信缓冲为什么占显存？

假设 8 张卡一起做一次求和，又分成两组各做一次求和。程序里出现了三个**通信组**，每个组都有自己的成员列表和组内编号。[集合通信](collective-communication.md)在指定组内进行。那要为这三组预留三份同样大的中转缓冲区吗？

估算它的显存成本时，不能拿应用层的逻辑组数直接乘上 `200 M`。真实占用取决于两件事：**每个组拿到什么逐组配置值**，以及**底层通信域有没有被注册表复用**。下面这张全景图按「建组拦截五分支分派 → 四元组注册表去重 → 底层通信域常驻 HBM」串起全链路，并对照它带来的双向显存拉扯。

```wiki-diagram
file: hccl-buffer
```

底层**通信域**才是通信库真正划拨显存资源的实体；应用层建出的多个逻辑组只要成员、后端、配置和复用域完全一致，就能共享同一个底层域，不会重复扣显存。另外，某一步通信输入的业务张量与通信库缓冲区是两回事——张量多大，都不会改变启动时已经定下的缓冲上限。想在真实物理整机上对照 8 张 NPU 卡的 HBM 分布与机内高速互联（HCCS）走线，可直接打开[8 卡服务器主板 3D 拆解视角](#/hardware?level=2)。

通信组如何划分、走机内 HCCS 还是跨机以太网远程直接内存访问（RoCE）见 [CANN 与 HCCL](cann-hccl.md)；各原语的数据流见[集合通信](collective-communication.md)。本页聚焦这块中转区：谁定它的大小、怎样去重复用，以及它如何在上线前拉扯 KV cache 预算与 MC2 窗口。

## 为什么要提前留，代价落在哪里？

多卡交换数据时，通信库提前留好常驻设备中转区，可以避免每步推理都反复向驱动申请显存。但这块中转区归属底层非 PyTorch 显存，整个进程生命周期内常驻 HBM，不会因为此刻没有发包就自动让给 [KV cache](kv-cache.md)（键值缓存，保存历史注意力的显存池）。

**实际新增的通信占用通过“非 torch 增量”扣减 KV 预算。** 昇腾 Worker 在启动期按固定顺序摸底：先在建通信组前拍一次初始显存快照（`before_create`），再依次建通信组、加载权重、跑峰值试算（profiling），最后按公式结算剩余 KV 池：

$$\text{可用 KV 预算} = \text{目标显存额度} - (\text{模型权重} + \text{试算激活峰值} + \text{非 torch 增量})$$

- **非 torch 增量口径**：等于试算结束时的非 torch 显存减去 `before_create` 初始快照，自动涵盖建组后常驻的 HCCL 通信域缓冲等非 PyTorch 设备占用，且**被注册表复用的底层域不会重复计费**。
- **不能拿逻辑组数乘配置值硬算**：通信库何时触发底层分配、收发各占几份（CANN 文档按收发各一份口径计单域预算）、单成员组是否真实分配，都须以实机显存探测日志为准（完整七步显存摸底见[KV cache 显存预算](kv-cache-memory-profiling.md)）。

### Ascend 910B3 真机实测 `non_torch` 跳变观测

在 `Ascend 910B3`（`CANN 9.1.0`、`v0.30.0`、`HCCL_BUFFSIZE` 保持默认未覆盖）真机实测中，从单卡无跨卡通信切到多卡并行后，启动日志里的 `non_torch` 显存出现清晰跳变（完整环境与拓扑说明见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)）：

| 模型与实测并行拓扑 | 启动态 `non_torch` 实测 | 对照含义与计量边界 |
| --- | ---: | --- |
| `Qwen3-8B` · `TP=1`（无跨卡组） | **`0.03 GiB`** | 仅基础运行时开销，未建立多卡跨卡通信域 |
| `Qwen3-8B` · `TP=2 / 4 / 8` | **`0.43 ~ 0.44 GiB`** | 跨卡通信域建立后净增约 **`0.40 ~ 0.41 GiB`**，`TP=2→8` 域数稳定、增量几乎不变 |
| `Qwen3-30B-A3B` · `TP=4 + EP=4` | **`0.45 GiB`** | 引入专家并行后略高于纯稠密 TP |
| `Qwen3-30B-A3B` · `DP=2 + TP=4 + EP=8` | **`0.55 GiB`** | 叠加数据并行与 8 卡专家并行后继续抬升 **`+0.10 GiB`** |

> [!NOTE]
> **实测边界诚实说明**：`non_torch` 同时包含 HCCL 通信域缓冲与 CANN/运行时上下文，不能把它 100% 等同于纯 HCCL 缓冲单项；此外，**不同 `HCCL_BUFFSIZE` 档位（如 `100 / 200 / 512 / 1024 MiB`）的 A/B 扫参对显存与吞吐的实测对比，暂无本站 `Ascend 910B3` 真机实测**，下文多域容量换算均按机制公式推导。

反方向留太小同样会出问题：中转窗口装不下单次搬运数据时，普通集合通信会被迫拆批多轮搬运，拉低吞吐与时延（CANN 指南提示）；而在开启融合 **MC2**（通算协同快路径）的 `DispatchFFNCombine` 算子里，算子在计算 **tiling**（切分与片上搬运方案）时会硬校验窗口，装不下直接失败退出，不会自动拆批。

## 建组时怎么挑值，建完能不能复用？

`vllm-ascend` 通过补丁（`GroupCoordinatorPatch`）整体接管了上游的设备通信组创建入口：每建一个逻辑组，先按组名查出逐组缓冲大小、构造传给底层 HCCL 的 `Options`（通信选项），再过一道进程级复用注册表（`_HCCL_PG_REGISTRY`）。

在 `v0.30.0` 主基线中，分派函数共走五条分支（`1 M = 1024² B`）：

- **组名含 `mc2`**：返回 `None`——仍构造带组名的 `Options`，但刻意**不写逐组 `hccl_buffer_size` 字段**，把控制权让给环境变量 `HCCL_BUFFSIZE`；
- **`sleep_lifecycle_anchor`**（睡眠模式生命周期锚点组）：配 **`1 M`**（仅定义组名对应值，未启用睡眠模式时不会创建）；
- **`dp`**（数据并行元数据组）：按公式 $\max(\lceil (\text{dp\_size} + 1) \times 4 / 1024^2 \rceil,\; 50)$ 取下限 **`50 M`**；
- **`dynamic_eplb`**（动态专家负载均衡组）：配 **`100 M`**（注意 `v0.34.0` 与 `main` 已移除该专用组与常量，分派收口为四分支，详见上方版本切片）；
- **其余所有未特判组**（含 `world`、`tp`、`ep`、`pp / dcp / pcp`［流水线并行、解码/预填充上下文并行］，以及走 `hccl` 后端的 `edp`［Engram `DP × PCP` 扩展组］与 `v0.32.0rc+` 新增的 `etp`［专家张量并行组］）：一律落入默认 **`200 M`**。

建组注册表随后用四元组拼出复用键；键完全相同时只把引用计数加 1，直接返回既有句柄，不新建底层通信域：

- **四元组复用键**：`(有序成员列表, 后端, Options 配置, 复用域)`。成员顺序参与算键——成员相同但顺序不同，仍算不同键。
- **三条隔离复用域**：组名含 `eplb` 独立成域，含 `mc2` 独立成域，其余落入 `shared` 共用域，防止不同用途的通信互相抢占缓冲。
- **回退与现场边界**：若 `Options` 含未知非默认字段或成员不匹配，注册表退回逐个新建；此外顶层 `group_name` 虽未写入键，但构造阶段仍会把组名填进底层 `hccl_config`，跨不同组名在实机上是否真正合为一个底层域仍须以现场日志核实。

```wiki-diagram
file: hccl-buffer-fig-domain-ledger
```

上图展示了 `v0.30.0` / `v0.32.0rc` 五条分派规则的比例对照（含 `dynamic_eplb = 100 M`），以及 `v0.34.0` 与 `main` 移除 `dynamic_eplb` 专用组与常量后回落默认 `200 M`、收口为四分支的演进；最新逐版变化以文末「对照源码 · [版本差异](#版本差异)」为准。

### DP 组为什么只留 50 M？

`dp` 是唯一按并行规模动态计算的组：把 DP 规模加 1 个标记位（每项 4 字节 `int32`）换算成 MiB 向上取整，再与下限常量 `50` 取大：

$$B_{\text{dp}} = \max\!\left(\left\lceil \frac{(\text{dp\_size} + 1) \times 4}{1024^2} \right\rceil,\; 50\right)\text{ MiB}$$

| 核算步骤（`dp_size = 2` 公式推导示意） | 算式 | 结果 |
| --- | --- | --- |
| 按公式换算 | $\lceil (2 + 1) \times 4\text{ B} \div 1{,}048{,}576\text{ B} \rceil$ | **1 M** |
| 与源码下限取大 | $\max(1\text{ M},\; 50\text{ M})$ | **50 M** |

`50 M` 只是公式下限，绝不代表每步真的在传 50 M 元数据。DP 组间常规状态同步只传几个 `int32` 标记，且 dp_allreduce_on_npu 选项在 `v0.30.0` 之前就已移除，常规元数据同步直接走宿主机 CPU 的 **Gloo**（CPU 通信后端）通道；NPU 侧 DP HCCL 组仍按上述公式保底 `50 M`。

### 标准单机对照：`Qwen3-8B` 与 `Qwen3-30B-A3B` 建哪些组

把五条分派规则落到 `v0.30.0` 两款标准模型的常见单机部署上（以下为按源码分派规则推导的机制对照），可以清楚区分哪些组真正跨卡、哪些只是单卡占位：

| 标准单机部署拓扑（按机制推导） | 真正跨卡的逻辑组与配置值 | 单成员组（仅含本卡）与说明 |
| --- | --- | --- |
| **`Qwen3-8B` 单机 4 卡**（`TP=4, DP=1, PP=1`） | `world`（4 卡，`200 M`）、`tp`（4 卡，`200 M`）；两者有序成员均为 `[0,1,2,3]` 且同属 `shared` 域 | `dp`（`50 M`）、`pp / dcp / pcp`（各 `200 M`）均仅含本卡；不建 `ep` 与 `mc2` 组 |
| **`Qwen3-30B-A3B` 单机 8 卡**（`TP=4, DP=2, EP=8`） | `world`（8 卡，`200 M`）、`tp`（4 卡，`200 M`）、`ep`（8 卡，`200 M`）、`mc2`（8 卡，留空听 `HCCL_BUFFSIZE`）、`dp`（2 卡，`50 M`） | `pp / dcp / pcp` 仅含本卡；`mc2` 未设环境变量时默认按 `200 M` 窗口 |

跨机混合模型（双机 16 卡 `TP8/DP2/EP16`）的 650 M 跨卡配置折算（约合 82 个 KV 块直觉参考）与官方教程 `HCCL_BUFFSIZE=1024`（单域双向 `2 GiB` 预算）完整推导留在独立全案分册中，详见[GLM-5.3-Flash 并行与通信分册](glm-5-3-flash-parallel-comm.md#双机-16-卡通信域218-个同步边界与-hccl-缓冲账)。

## MC2 组为什么不按组配？

`mc2` 分支刻意不写逐组 `hccl_buffer_size` 字段，是因为融合 **MC2** 算子在底层直接读取环境变量 `HCCL_BUFFSIZE` 划分片间通信窗口（可切至[片间互联数据流 3D 视角](#/hardware?level=4&flow=interconnect)观察跨卡搬运通路）；如果外层再给该组硬塞不同的逐组值，会导致通信域缓冲与算子内部切窗错位。

以开启 `enable_fused_mc2=1` 时的 `DispatchFFNCombine` 算子为例（该算子接受 `FP16/BF16` 激活输入并搭配 `INT8` 量化权重——在 dispatch 阶段对激活做动态量化——同时要求配套量化 scale/bias；在 `v0.30.0` 主基线上该路由分支适用于 Atlas A3 的 `EP ≤ 32` 场景，Atlas A2 的 `enable_fused_mc2=1` 融合路由自 `v0.34.0+` 起开放）：它在算 tiling 时调用 `GetMaxWindowSize()` 读取 `HCCL_BUFFSIZE`（未设默认 `200 M`），按 token 数 $m$、隐藏维 $k$、每 token 选专家数 `topK` 算出三份 `int8` 数据再加 `10 MiB` 固定余量与窗口比对（注意：报错日志文案写 `+ 3MB`，源码实际按 `+ 10 MiB` 判定）：

$$(m \times k \times \text{topK} \times 1\text{ B}) \times 3 + 10\text{ MiB} \le \text{HCCL\_BUFFSIZE}$$

窗口装不下时 tiling 直接返回失败退出，不会自动拆批回退。按 CANN 文档口径，`HCCL_BUFFSIZE` 合法值为 `>= 1` 的正整数（默认 `200`，单位按 `1024² B`），且单个通信域收发方向各占一份（例如设 `1024` 对应单域双向 `2 GiB` 预算）；该变量必须在建组前导出给所有 Worker，运行期改 shell 变量不会影响已建通信域。关于建链超时与链路服务质量优先级（QoS）调优，另见[运行时与调优](ascend-runtime-and-tuning.md#hccl-关键运行期调优aiv-直驱-roce链路-qos-与双超时机制)。

## 常用部署配方（复制即跑）

常规逐组缓冲常量写死在源码中，无需也不支持通过开关关闭；面向部署人员唯一生效的缓冲大小旋钮是环境变量 `HCCL_BUFFSIZE`。启动前建议把参数带入[推理工作台](#/tools)做冲突预检，并对照[昇腾附加配置体系](ascend-config-system.md)核对各并行开关的适用范围。

### 配方一：标准 4 卡 MoE 混部（保持默认 `200 MiB` 窗口）

未开启 `enable_fused_mc2` 时，保持默认 `HCCL_BUFFSIZE`（`200 MiB`）即可，避免盲目拉大挤占 KV 显存（在 `Ascend 910B3` 上采用 `0.85` 显存利用率留足录图余量）：

```bash
vllm serve Qwen/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --gpu-memory-utilization 0.85 \
  --max-model-len 32768
```

### 配方二：Atlas A3 上 W8A8 动态量化 MoE 开启融合 MC2 并上调 `HCCL_BUFFSIZE`

`DispatchFFNCombine` 融合算子接受 `FP16/BF16` 激活输入并搭配 W8A8 动态量化 `INT8` 权重及配套 scale/bias（纯 BF16 权重不走该路径或触发量化 scale/bias 断言失败）。**硬件与版本边界**：在 `v0.30.0` 主基线上，路由层仅在 **Atlas A3（`EP ≤ 32`）** 上将 `enable_fused_mc2=1` 导流至 `DispatchFFNCombine`（在 `v0.30.0` Atlas A2 上，4 卡 `EP=4 < 16` 会回落 `ALLGATHER`，无法进入 `DispatchFFNCombine`；Atlas A2 的 `enable_fused_mc2=1, EP ≤ 32` 支持自 `v0.34.0+` 起落地）。开启 `enable_fused_mc2=1` 且批量较大触发 `HCCL_BUFFSIZE is too SMALL` 时，按上述窗口公式先算出单域需求，再在启动命令前导出 `HCCL_BUFFSIZE`（下例以 Atlas A3 8 卡 `EP=8 ≤ 32` 设 `512` 为例，对应 MC2 单域双向 `1 GiB` 预算，上线前须实测核对剩余 KV 池）：

```bash
HCCL_BUFFSIZE=512 vllm serve /models/Qwen3-30B-A3B-w8a8 \
  --quantization ascend \
  --tensor-parallel-size 8 \
  --enable-expert-parallel \
  --gpu-memory-utilization 0.85 \
  --max-model-len 32768 \
  --additional-config '{"enable_fused_mc2": 1}'
```

## 如何从通信域估算显存占用

配置 `200 M` 描述中转缓冲容量，单次传输量仍由张量形状决定。满足复用条件的逻辑组可以共享底层通信域，单成员组还要单独看。底层收发缓冲和内部开销以量测到的非 Torch 增量为准。即便暂时没有通信，存活的通信域也不会把这块显存交给 KV 池。

排查配置时先看逐域的 `hccl_buffer_size`，它优先于环境变量。`mc2` 组没有写这个字段，因此使用 `HCCL_BUFFSIZE`。

## 建组失败和缓冲不足怎样区分

| 现象或配置 | 触发条件（`v0.30.0` 主基线） | 处理方式 |
| --- | --- | --- |
| **融合 MC2 报 `HCCL_BUFFSIZE is too SMALL`** | `enable_fused_mc2=1` 下 `DispatchFFNCombine` 满足 $(m \times k \times \text{topK}) \times 3 + 10\text{ MiB} > \text{HCCL\_BUFFSIZE}$ | tiling 直接失败退出（注意日志写 `+ 3MB`、实际按 `+ 10 MiB` 判定）；调大 `HCCL_BUFFSIZE` 并重估剩余 KV |
| **盲目把 `HCCL_BUFFSIZE` 调极大** | CANN 按收发各一份为采用环境值的通信域分配双向预算（如 `1024` 对应单域 `2 GiB` 预算） | 大幅推高 `non_torch` 增量、挤压 KV 池甚至在录图或运行期 OOM；仅按窗口公式需求适度上调 |
| **启动时报空闲显存不足却怪 HCCL 建组** | `Free memory on device ... is less than desired GPU memory utilization` 检查发生在分布式建组**之前** | 说明启动前卡上已有残留进程或系统占用；先清理残留进程，再查 profiling 的 `non_torch` 增量 |
| **误用 `HCCL_BUFFSIZE_EP` 覆盖 EP 缓冲** | 全仓代码不读取 `HCCL_BUFFSIZE_EP`；常规 `ep` 组已被逐组 `Options` 固定 `200 M` | 环境变量静默失效；调整 MC2 窗口统一使用 `HCCL_BUFFSIZE` |
| **`HCCL_BUFFSIZE` 越界或非正整数** | `DispatchFFNCombine` 解析超 `uint16` 时打 warning 回落默认 `200 M`；CANN 要求 `>= 1` 正整数 | 统一导出纯正整数字符串（如 `200` / `512` / `1024`），且在所有 Worker 启动前生效 |
| **误以为还能配 dp_allreduce_on_npu** | 该选项已在 `v0.30.0` 之前移除，DP 常规同步走宿主机 CPU `gloo` | 不要在 `--additional-config` 中保留废弃字段；NPU DP 组仍按公式保底 `50 M` |
| **升级 `v0.34.0` / `main` 后 EPLB 组变化** | `v0.30.0` / `v0.32.0rc` 含 `dynamic_eplb = 100 M`；当前 `v0.34.0` 与 `main` 已移除 `dynamic_eplb` 专用组与常量，收口为四分支 | 监控脚本或非 torch 基线估算升级后须同步刷新口径（见文末「对照源码 · [版本差异](#版本差异)」） |

## 对照源码

### 源码位置

- **版本演进汇总**：`v0.30.0` 至 `main` 四版分派分支、`_ETP` 新增与 `dynamic_eplb` 移除对照见上方版本切片。
- **CANN 规范、官方文档与变更记录**：`HCCL_BUFFSIZE` 合法范围、默认 `200`、收发双份与逐域优先级见 CANN 文档[S1]；`vllm-ascend` 调优说明见[S2]；离线核验底稿见[S13]；dp_allreduce_on_npu 在 `v0.30.0` 前移除记录见发行说明[S14]。
- **逐组常量与五分支分派（`v0.30.0`）**：`_DEFAULT_BUFFER_SIZE = 200`、`_MIN_DP_BUFFER_SIZE = 50`、`SLEEP_LIFECYCLE_ANCHOR_BUFFER_SIZE = 1`、`_DYNAMIC_EPLB_BUFFER_SIZE = 100` 及 `create_hccl_pg_options`、`get_hccl_config_for_pg_options`、`calculate_dp_buffer_size` 在 `utils.py`[C3][C4]。
- **建组补丁、复用注册表与扩展组**：`_HCCL_PG_REGISTRY`、`_resolve_reuse_domain` 与 `GroupCoordinatorPatch._init_device_groups` 在 `patch_distributed.py`[C5]；四元组键 `make_hccl_pg_key` 与 `HcclPgRegistry` 在 `_hccl_pg_registry.py`[C6]；`edp` 与 `kvpp` 扩展组初始化在 `parallel_state.py`[C7]。
- **显存摸底顺序与 MC2 窗口校验**：启动前 `init_snapshot` 空闲检查在 `worker.py`[C8]；`determine_available_memory` 与上游 `memory_profiling`（`non_torch_increase` 自 `before_create` 起算）在 `worker.py` 与 `mem_utils.py`[C9][C10]；`DispatchFFNCombine` 的 `GetMaxWindowSize` 解析与 `+ 10 MiB` tiling 判据（报错文案打印 `+ 3MB`）在 `dispatch_ffn_combine_tiling.cpp`[C11][C12][!]。
- **真机实测与待核边界**：`Ascend 910B3` 多拓扑 `non_torch` 跳变观测采自真机启动日志快照[M15]；`dp_size = 2` 代入公式得 `max(1, 50) = 50 M` 及两款 `Qwen3` 拓扑组列表为按源码规则推出的教学算例[A][D]；不同 `HCCL_BUFFSIZE` 档位（如 `100 / 200 / 512 / 1024 MiB`）扫参对比、单成员组真实设备占用及跨不同 `group_name` 复用的实机底层行为，暂无本站 `Ascend 910B3` 真机日志核实[I]。
