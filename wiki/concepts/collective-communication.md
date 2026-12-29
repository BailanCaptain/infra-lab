---
id: collective-communication
title: 通信基础：rank 之间怎样交换和归约张量
type: concept
origin: gap
legacyAnchors:
  放到-glm-双机一个-token-会在哪里通信: mc2
  双机-16-卡混合部署一个-token-在主干-218-个边界怎样通信: mc2
  从嵌入到逐层投影: 通信量里的-n-和-m-到底数什么
  大批输入为什么改用-reduce-scatter: mc2
  怎么开与入口对照: 通信入口映射与分布式排查边界
  通信入口映射与-hccl--缓冲专页分工: 通信入口映射与分布式排查边界
  生产边界与防坑速查表: 通信入口映射与分布式排查边界
  常见误解: 八种操作各让每张卡得到什么
  源码位置与待核边界: 源码位置
summary: >-
  集合通信规定一组参与者怎样交换数据以及结束后每张卡持有什么：用 2 卡与 4 卡分格图及二维交互机制图演示八种原语与 ring All-Reduce，区分逻辑载荷与链路传输量、机内 HCCS/UB 与跨机 RoCE 带宽悬崖，并结合 Ascend 910B3 真机微基准拆解 MC2 与 AllGather 通信路径。
aliases:
  - 集合通信
  - Collective Communication
  - AG
  - All-Gather
  - All-Reduce
  - Reduce-Scatter
  - All-to-All
  - Broadcast
  - 全归约
  - 全收集
  - 归约分散
  - 全互换
  - 广播
  - Send
  - Recv
  - rank
  - 通信组
  - Scatter
  - Gather
  - Reduce
  - ring All-Reduce
  - All-to-AllV
  - AllToAllV
  - process group
  - 点对点通信
  - 部分和
chapters:
  - '05'
sources:
  - 'https://www.hiascend.com/doc_center/source/en/CANNCommunityEdition/850/commlib/hcclug/hcclug_000009.html'
  - 'https://docs.pytorch.org/docs/2.14/distributed.html'
  - 'https://www.hiascend.com/doc_center/source/zh/CANNCommunityEdition/82RC1alpha001/opdevg/ascendcbestP/CANN%E7%A4%BE%E5%8C%BA%E7%89%88%208.2.RC1.alpha001%20Ascend%20C%E6%9C%80%E4%BD%B3%E5%AE%9E%E8%B7%B5%2001.pdf'
  - 'https://e.huawei.com/cn/documents/products/computing/b0b253c4d5da4e05ba80a39e3dc65fd2'
  - 'vllm@62d4bc3c:vllm/distributed/parallel_state.py#L730-L826'
  - 'vllm@62d4bc3c:vllm/distributed/device_communicators/base_device_communicator.py#L196-L405'
  - 'vllm@62d4bc3c:vllm/distributed/parallel_state.py#L1087-L1366'
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L940-L1009'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/device_communicators/npu_communicator.py#L30-L69'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/device_communicators/pyhccl.py#L105-L185'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/moe_utils.py#L63-L100'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/worker/patch_distributed.py#L40-L179'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1316-L1363'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L285-L521'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L326-L454'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L678-L800'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/prepare_finalize.py#L512-L648'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L260-L292'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L950'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L220-L236'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1114-L1145'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: matmul-and-weights
    kind: builds-on
    note: 分清矩阵按列切产生的独立分片与按行切产生的部分和，是选择拼接还是归约的前提
  - to: hardware-devices
    kind: builds-on
    note: 承接逻辑 Device 与机内 HCCS/UB、跨机 RoCE 带宽边界，解释高频同步为何锁在机内通信域
contradicts: []
updated: '2026-12-28'
rawSources:
  - 'raw/sha256-0cf9c30845c054dfd27aba2a44b05dac82bc0225367eb1ff61d8f59c959eec1e.md'
  - 'raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md'
---

## 两张卡交换以后，各自手里多了什么？

单张卡的显存和算力都有上限。模型装不下或算得太慢时，就要把工作拆给多张卡协同完成：[TP](tensor-parallel.md)（张量并行）切开同一层的权重矩阵，[EP](expert-parallel.md)（专家并行）把 **MoE**（混合专家）里的多个专家分散到不同卡上，[DP](data-parallel.md)（数据并行）让几组卡各自接不同请求。一旦拆开计算，每张卡算完手里往往只有结果的一部分——要么缺了别的卡负责的那几列，要么每个位置只加进了自己那一份。进入下一步计算前，必须先按约定把它们拼齐或加齐。

在分布式代码里，`rank` 是参与者的整数编号（通常对应绑定了 `1` 个逻辑 `Device` 的工作进程，见[昇腾四族硬件体系](hardware-devices.md)），**通信组（process group）**规定哪些 `rank` 一起参与某次交换——同一个进程可以同时属于 TP、DP、EP 等多个通信组，组内 `rank` 与全局 `rank` 必须分开核对（与全组共同参与的集合通信相对，**点对点通信** `Send/Recv` 只涉及指定的 `1` 个发送方和 `1` 个接收方）。

先看最小的双卡示意算例：设输入 `x = [1, 2]`，权重 `W` 第 1 行为 `[1, 2]`、第 2 行为 `[5, 10]`，完整[矩阵乘](matmul-and-weights.md)为 $x \cdot W = 1 \times [1, 2] + 2 \times [5, 10] = [11, 22]$。若把 `W` **按行**切给两张卡：

- 卡 `0` 拿第 1 行，算出 $1 \times [1, 2] = [1, 2]$；
- 卡 `1` 拿第 2 行，算出 $2 \times [5, 10] = [10, 20]$。

每张卡都有两个数，但每个数都只算了矩阵乘法中的一项，叫作**部分和**。要得到第一个输出，两张卡得把 `1` 和 `10` 加起来。图中紫色箭头表示跨卡发送，灰色虚线表示本卡保留的数据。看最后一行，同样的输入，换一种通信操作会得到什么？

```wiki-diagram
file: collective-communication
```

**All-Reduce** 选用求和时，两张卡都得到 `[11, 22]`。如果误用 **All-Gather**，每张卡会按卡号拼出 `[1, 2, 10, 20]`。四个数都到齐了，两个输出却一个也没算出来。

什么时候该拼接？把同一个 `W` 改成**按列切**。卡 `0` 拿第 1 列 `[1, 5]` 算出 `11`，卡 `1` 拿第 2 列 `[2, 10]` 算出 `22`。两张卡各自算完了一个输出，这时用 All-Gather 恰好拼回 `[11, 22]`。

## 为什么算完还要等其他卡？

只要下一步计算依赖的数据还在别的卡上，当前卡就必须停下来等待通信完成。一次真实前向遍布交接点：稠密层在注意力输出投影与 MLP 降维投影后各同步一次；MoE 层还要为专家派发与收回安排交换（推理 DP 虽无训练时的梯度同步，但在跨组共享专家或协同推进时仍需跨组交换专家输入与运行状态）。正因为同步如此密集，高频逐层阻塞同步（如 TP / SP）原则上应锁在机内 **HCCS** 或 **Unified Bus** 高速域内；跨机 **RoCE** 主要承载低频段间交接（PP）、请求级隔离（DP），以及单机放不下专家时的跨机 **EP**（例如 Atlas 800T A2 单机仅 8 卡，触发 `MC2` 所需的 `EP ≥ 16` 必然同时横跨机内 HCCS 与跨机 RoCE，见[硬件带宽对照](hardware-devices.md#官方带宽规格能说明什么)）。

## 八种操作各让每张卡得到什么？

任何一种集合通信操作，都可以用三个正交问题定死语义：**① 谁拿出数据（单张根卡还是全员）？② 到了对方手里是原样放下（收集）还是按位置相加（归约，本页统一用 `SUM` 示意）？③ 结果只给根卡、每张卡同拿一整份，还是每张卡各拿属于自己的一片？**

下面换用 **4 张卡（卡 `0..3`）**、每卡数据切 `4` 块，把八种原语和多步环形传递一次看清。在需要跨卡求和的操作里，让卡 $k$ 的 `4` 块取 `[1, 2, 3, 4] × 10^k`（卡 `0` 为 `[1, 2, 3, 4]`，卡 `1` 为 `[10, 20, 30, 40]`，卡 `2` 为 `[100, 200, 300, 400]`，卡 `3` 为 `[1000, 2000, 3000, 4000]`）——每张卡落在不同数位上，看到 `1111` 一眼便知四张卡的贡献都已加齐。讨论通信量时固定 **$N$ 张卡、每卡输入张量为 $M$ 字节**（Broadcast 的 $M$ 指根卡输入大小）：

| 操作 | 谁拿出数据 | 到了对方手里 | 结果给谁 |
| --- | --- | --- | --- |
| **Broadcast** | 一张根卡 | 原样放下 | 每张卡同样一整份 |
| **Scatter** | 一张根卡 | 原样放下 | 每张卡各不相同的一份 |
| **Gather** | 每张卡 | 原样放下 | 只给根卡 |
| **All-Gather** | 每张卡 | 原样放下 | 每张卡同样一整份（$M \to NM$） |
| **Reduce** | 每张卡 | 按位置相加 | 只给根卡 |
| **Reduce-Scatter** | 每张卡 | 按位置相加 | 每张卡各不相同的一份（$M \to M/N$） |
| **All-Reduce** | 每张卡 | 按位置相加 | 每张卡同样一整份（$M \to M$） |
| **All-to-All** | 每张卡 | 原样放下 | 每张卡各不相同的一份 |

最易混淆的三对只差一格：`Broadcast` vs `Scatter`（整份 vs 各一片）；`All-Gather` vs `All-to-All`（均不求和，每卡拿到相同全集 vs 各拿别人专发给自己的块）；`Reduce-Scatter` vs `All-Reduce`（均跨卡求和，每卡只留一片 vs 每卡拿齐整份；切勿把 `Reduce-Scatter` 误当成不融合远端部分和的本地切片）。

下面的**二维交互机制图**里可以切换这八种操作（各原语按真实定义给出不同初始输入：Broadcast/Scatter 仅根卡持完整输入，Gather/All-Gather 每卡各供一片，归约与 All-to-All 用四卡不同数位），点亮同一块号即可观察它在交换前后落到哪些卡上；切到 All-to-All 后点选任意输入格，可以直接追踪它的源卡、源槽与目标卡、目标槽；最后切到 Ring All-Reduce，逐轮核对前 `3` 轮怎样加齐、后 `3` 轮怎样传齐：

```wiki-scene
collective-communication
```

### Broadcast

把指定根 `rank`（不必是全局 `rank 0`）的一份数据 $M$ 复制给组内所有成员（全组有效传输约 $(N-1)M$）：

```wiki-diagram
file: collective-communication-broadcast
```

通信后四张卡均持有 `[1, 2, 3, 4]`。推理中需区分宿主机 CPU 下发执行计划的控制消息广播与设备侧 **HCCL** 张量 Broadcast（如流水线或 [KVPP](kvpp.md) 跨段广播）。

### Scatter

把根卡的数据 $M$ 切成 $N$ 块，第 $k$ 块发给卡 $k$（根卡自己只留第 `0` 块 `1`，发出 $N-1$ 块各 $M/N$）：

```wiki-diagram
file: collective-communication-scatter
```

大模型推理较少单独调 `Scatter`，更多使用带跨卡求和语义的 `Reduce-Scatter`。

### Gather

与 `Scatter` 相反：每张卡各拿出一块送到根卡按组内 `rank` 顺序拼齐，仅根卡拿到 `[1, 2, 3, 4]`：

```wiki-diagram
file: collective-communication-gather
```

### All-Gather

把每张卡提供的分片 $M$ 按组内 `rank` 顺序在所有卡上收齐（逻辑结果等价于先 `Gather` 再 `Broadcast`，只拼接扩容 $M \to NM$，绝不改变元素数值；ring 实现下 $N-1$ 轮每卡收发各 $(N-1)M$）：

```wiki-diagram
file: collective-communication-all-gather
```

推理中词表头 `lm_head` 用 `All-Gather` 拼回各卡词表分数，MoE 路径用它收集各卡或跨 DP 组的 token 行。

### Reduce

把所有卡的同位置元素按指定运算（`SUM / MAX / MIN` 等）归约到根卡，仅根卡拿到 `[1111, 2222, 3333, 4444]`：

```wiki-diagram
file: collective-communication-reduce
```

推理主干下一步通常需要所有卡接着算，因此最常出现的是无需集中到单张根卡的后四种全员操作（`All-Gather`、`Reduce-Scatter`、`All-Reduce`、`All-to-All`）。

### Reduce-Scatter

对所有卡的同位置元素求和归约，并按分片规则让卡 $k$ 只保留归约后的第 $k$ 片（卡 `0..3` 分别得到 `1111`、`2222`、`3333`、`4444`；每卡输入完整张量 $M$、输出 $M/N$，ring 下发 $\frac{N-1}{N}M$）：

```wiki-diagram
file: collective-communication-reduce-scatter
```

它专为“先合齐部分和、下一步仍按片独立计算”设计：如[序列并行（SP）](sequence-parallel.md)在行切线性层后直接 `Reduce-Scatter` 让各卡只对所属 token 行做 RMSNorm，或跨 DP 组的 MoE `ALLGATHER` 路线把专家部分和归约切回各 DP 组。

### All-Reduce

把所有卡的同位置部分和归约，并让每张卡都拿到完整结果 `[1111, 2222, 3333, 4444]`（每卡输入与输出同为 $M$ 字节，逻辑上等价于 `Reduce-Scatter` 后接同分片规则的 `All-Gather`，浮点加法结合顺序差异不保证逐比特全同）：

```wiki-diagram
file: collective-communication-all-reduce
```

`Qwen3-8B`（`36` 层稠密模型）跑多卡 TP 时，每层的 `o_proj` 与 `down_proj` 各触发一次行切归约，整步共 `72` 次 `All-Reduce`；DP 控制面若只对未完成状态做一次 CPU MAX 归约，一个 `int32` 为 `4 B`。同时协调任务与暂停状态时两个 `int32` 才是 `8 B`。

### All-to-All

卡 $i$ 把自己的第 $j$ 块发给卡 $j$ 的第 $i$ 格（犹如 $4 \times 4$ 矩阵跨卡转置：通信后卡 `0` 拿 `[1, 10, 100, 1000]`，不做求和；等分时 `1` 块留本地、发出 $\frac{N-1}{N}M$）：

```wiki-diagram
file: collective-communication-all-to-all
```

[专家并行（EP）](expert-parallel.md)把 token 派发到持有目标专家的卡、算完再送回源卡正是这种定向交换。因各专家命中的 token 数不等，实际常调不等长 **`All-to-AllV`**（逐对核对收发长度，不可套等分公式；`1` 个 token 选多个专家的复制发生在路由层而非 `All-to-All` 内部）。至于连接[流水线并行（PP）](pipeline-parallel.md)相邻层段的 **`Send/Recv`** 则属点对点通信，非组内成员无需参与。

## ring All-Reduce 每一步在传什么？

如果让每张卡同时向其余所有卡直发，端口会瞬间拥塞。**ring（环）**把 $N$ 张卡首尾连成单向环，每步每张卡只向下一张卡发 `1` 块、同时从上一张卡收 `1` 块，分两段各走 $N-1$ 步：

1. **前 $N-1$ 步做 `Reduce-Scatter`**：收到块后加进本地同位置块，下一步把加过的块继续往下传；`3` 步后每张卡恰好握有 `1` 块加齐四卡贡献的结果（卡 `0..3` 分别握有 `2222, 3333, 4444, 1111`）。
2. **后 $N-1$ 步做 `All-Gather`**：把各自握有的那块成品沿环再传一圈直接覆盖，`6` 步结束四卡全部凑齐 `[1111, 2222, 3333, 4444]`：

```wiki-diagram
file: collective-communication-ring
```

把每卡输入 $M$ 切成 $N$ 块，两阶段各发 $N-1$ 轮、每轮发 $M/N$，单卡总发送量为：

$$V_{\text{ring, send}} = 2 \times \frac{N - 1}{N} M \xrightarrow{N = 4} 2 \times \frac{4 - 1}{4} M = 1.5 M$$

系数 $2$ 来自前后两段（非收发重复计），卡数 $N$ 增大时单卡发送量渐近于 $2M$ 而几乎不随卡数膨胀。若紧接的归一化或逐项计算只需本卡那 `1/N` 分片，便可把后半段 `All-Gather` 推迟到归一化之后——这正是[序列并行（SP）](sequence-parallel.md)省下中间完整激活显存的原理（[上下文并行 CP](context-parallel.md) 则切分历史位置）。注意 ring 只是通信库常用的基准算法模型，底层 HCCL 会按消息大小和物理拓扑自动切换树形或直连算法。

## 通信量里的 N 和 M 到底数什么？

核对通信开销时必须分清三个口径：**逻辑载荷**（传入原语的张量大小）、**每卡发送量**（单卡实际送出的字节数）与**全组传输量**（全组各卡发送量之和，不重复计接收）。**下表前四列的 $M$ 按“每卡输入”计，最后一列统一换算为“完整张量 $S$”口径**：

| 操作 | 每卡输入 → 输出 | 每卡发送量 | 全组传输量 | 按完整张量 $S$ 统一换算 |
| --- | --- | --- | --- | --- |
| **All-Reduce** | $M \to M$ | $2(N-1)M/N$（ring） | $2(N-1)M$ | $S = M$，每卡发 **$2\frac{N-1}{N}S$** |
| **All-Gather** | $M \to NM$ | $(N-1)M$（ring） | $N(N-1)M$ | $S = NM$，每卡发 **$\frac{N-1}{N}S$** |
| **Reduce-Scatter** | $M \to M/N$ | $(N-1)M/N$（ring） | $(N-1)M$ | $S = M$，每卡发 **$\frac{N-1}{N}S$** |
| **All-to-All** | $M \to M$（等分） | $(N-1)M/N$（直换） | $(N-1)M$ | $S = M$，每卡发 **$\frac{N-1}{N}S$** |
| **Broadcast** | 根 $M \to$ 每卡 $M$ | 树形全组均值 $(N-1)M/N$ | $(N-1)M$ | $S = M$（根直发时根发 $(N-1)S$） |

务必留意口径陷阱：若直接按“每卡输入 $M$”横比第 2、3 行，会误以为 `All-Gather` 比 `Reduce-Scatter` 贵 $N$ 倍；一旦统一到完整张量 $S$（`4` 块），两者每卡均发 `3` 块（$\frac{N-1}{N}S$），而 `All-Reduce` 恰好是两者之和 `6` 块（$2\frac{N-1}{N}S$）。

再对照物理链路的带宽悬崖（详见[昇腾四族硬件体系](hardware-devices.md#官方带宽规格能说明什么)及 [3D 芯片互联视图](#/hardware?level=4&flow=interconnect)）：Atlas 800T A2 机内 7 链聚合 **HCCS** 标称 `392 GB/s`，而跨机单口 `200GE` **RoCE** 线速仅折 `25 GB/s`，相差 **10 倍以上**——因此高频逐层同步的 **TP / SP** 应锁在机内 `HCCS / Unified Bus` 域，跨机 `RoCE` 用于承载层段边界异步交接的 **PP**、请求级独立的 **DP** 或单机放不下专家时的跨机 **EP**。注意把**物理互联域**与 **MoE 通信路由方法**分开核对：在单机仅 8 卡的 Atlas 800T A2 上，`EP ≥ 16` 的 `MC2` 实际横跨机内 HCCS 与跨机 RoCE；只有在单机 16 裸片或超节点 UB 域的 Atlas A3 / 950DT 上，`EP ≥ 16` 才整体留在 Scale-up 高速域内：

```wiki-diagram
file: coll-comm-fig-hccs-vs-roce
```

### Ascend 910B3 真机标尺：TP=4 HCCS All-Reduce 微基准与理论峰值落差

在单机 `Ascend 910B3`（`CANN 9.1.0`，历史测量，详见 [昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）的 `TP=4` HCCL 微基准中，构造行并行矩阵乘 `[2048, 1024] × [4096, 1024]ᵀ`（`BF16` 输出 `[2048, 4096]`，单次逻辑载荷 $M = 16\text{ MiB}$）紧接 `hcom_allReduce_`：

| 910B3 `TP=4` 微基准观测项（`M=2048, N=4096`, `BF16`） | 实测读数 | 对应口径与物理含义 |
| --- | --- | --- |
| 单卡对照 `MatMulV3`（`[2048, 4096] × [4096, 4096]ᵀ`） | 均值 **`256.61 µs`**（`256.12～257.10 µs`） | `AI_CORE / 20`，`cube_utilization 96.82% ~ 97.01%` |
| `TP=4` 分片 `MatMulV3`（`[2048, 1024] × [4096, 1024]ᵀ`） | 均值 **`70.57 µs`**（两步 `70.66 / 70.48 µs`） | 相对单卡仅省下约 **`186 µs`** 计算耗时 |
| 紧随其后的 `hcom_allReduce_` | **`525.10 / 522.66 µs`** | 两步通信合计 `1,047.76 µs`，重叠 **`0.0 µs`** |
| 链路类型、环网 transit 与有效带宽 | 机内 **`HCCS`**，transit **`25.165824 MB`**，单链均速 **`17.71 ~ 17.74 GB/s`**（墙钟折算 **`~47.93 GB/s`**） | `0→1/2/3` 边样本 `17.63 ~ 17.93 GB/s`；`25.165824 MB` 恰等于十进制计的 $1.5 \times 16\text{ MiB} = 24\text{ MiB}$ |

以第一步为例，CANN 工具按累计链路传输时长（`1.4208 ms`，即 3 条并行链路的 transit 时长累加，因而大于单次算子墙钟 `525.10 µs`）折算速率：`25.165824 MB ÷ 1.4208 ms ≈ 17.71 GB/s`，它代表**单链平均速率**而非多链并行聚合带宽（按单次算子墙钟 `525.10 µs` 折算的逻辑流转吞吐约为 `47.93 GB/s`）。同份采集窗口还记录了两步合计未重叠归约 **`1,047.76 µs`**（`525.10 + 522.66 µs`）、窗口内 4 次 `MatMulV3` 累计计算 **`283.18 µs`** 与整段 Stage 窗口 **`2,716.50 µs`**。环形归约中可用首块 `1 → 11 → 111 → 1111` 跟踪四份贡献累加。上面的流量模型忽略协议头、对齐、重传和实际跳数。

这组真机数据直接划出三条工程边界：

1. **不可拿 `392 GB/s` 标称峰值直接除载荷估时延**：单次 `16 MiB` 四卡 `All-Reduce` 受实际参与链路数、归约与启动开销制约，按累计链路时长折算的单链均速仅 `17.71 ~ 17.74 GB/s`、按算子墙钟折算的逻辑流转吞吐也仅约 `47.93 GB/s`（均远低于 7 链聚合理论峰值 `392 GB/s`，且单凭通信矩阵速率不能唯一反推 HCCL 内部选用的算法）。
2. **微基准未重叠归约（`~524 µs`）已超过分片计算节省（`~186 µs`）**：在 `Qwen3-8B` 服务态（每步 `72` 处归约，`TP=1→8` 在 `c ≤ 16` 实测负扩展，`c=16` 吞吐从 `195.28` 降至 `160.38 tok/s`，见 [TP 负扩展剖析](tensor-parallel.md#ascend-910b3-实测qwen3-8b-从-tp1-扩到-tp8-为何出现负扩展)）中，线上重叠度与 KV 池尺寸份额待线上时间线进一步拆分；同时严守载荷口径——单 token Decode（`c=1`）每次归约仅 `[1, 4096] × 2 B = 8 KiB`（`c=16` 为 `128 KiB`），绝不可套乘 `16 MiB` 微基准的 `525.1 µs`（注：其余原语单算子带宽与跨机 RoCE trace 暂无本站 `910B3` 实测）。
3. **A2 上 `EP=4/8` 走 `ALLGATHER` 路线，且跨 DP 通信受 `dp_size > 1` 门控**：实测所用 A2 常规路径（无 LoRA、未启用融合）需 `ep_world_size >= 16` 才进 `MC2`，故 `910B3` 上 `Qwen3-30B-A3B` 的 4 卡 `TP4+EP4`（`DP=1`）与 8 卡 `DP2+TP4+EP8`（`DP=2`）均选 **`ALLGATHER` 路线**；但 `prepare_finalize.py` 的跨 DP `all_gather` 与 `reduce_scatter` 受 `if dp_size > 1:` 保护——**4 卡 `DP=1` 不执行跨 DP 通信也无空闲 DP 陪跑，仅 8 卡 `DP=2` 才触发**。

## MoE 通信路线：MC2 与 AllGather

### MC2

**MC2（通算协同）不是第九种集合通信原语，也不是“仅限机内链路”的物理域**，而是把 MoE 的 **dispatch**（按选中专家派发加量化重排）、本地分组矩阵乘与 **combine**（收回加路由加权）组织成通算协同路径的昇腾实现（其前后仍可伴随 TP `All-Gather / All-Reduce`，不可简单等同于等长 `HcclAlltoAll`）。在 `v0.34.0` 下，`select_moe_comm_method` 按硬件画像在 **MC2**、**ALLGATHER**、**ALLTOALL** 与 **FUSED_MC2** 间自动选路，同时要分清常规 **MC2** 与单算子融合 **FUSED_MC2**：

- **常规 `MC2`（分段协同）路线**：满足专家密度、EP 规模与当前批宽门槛（如 A2 无 LoRA、每卡专家 $\le 24$、$\text{EP} \ge 16$ 且批宽 $\le$ 容量上限）时，依次由 `npu_moe_distribute_dispatch_v2` → 本地分组矩阵乘 → `npu_moe_distribute_combine_v2` 分段协同执行。在物理链路上，单机仅 8 卡的 Atlas 800T A2 满足 `EP ≥ 16` 时必然横跨机内 HCCS 与跨机 RoCE；而在 Atlas A3（单机 16 裸片 / 超节点 UB）或 950DT 上，同规模 `EP` 可完整留在高速 Scale-up 域内。
- **`FUSED_MC2`（单算子融合）路线**：A2 和 A3 先检查 MegaMoE 或融合档 `1` 且 `EP ≤ 32`，命中就优先选融合路径。`enable_fused_mc2` 的 `2` 档单独算共享专家，`3` 档在 A3 INT8 或 A5 MXFP 上可把共享专家也并入 MegaMoE。融合路径将派发、门控前馈矩阵乘与收回进一步揉进单一融合算子（`DispatchFFNCombine` 或 `CANN MegaMoe`）内做微块流水重叠。
- **ALLGATHER 路线**：以 A2 无 LoRA 的常见回退为例。A2 带 LoRA 且启用多卡 EP 时可走 `ALLTOALL`，A3 和 A5 也有各自的选择逻辑。注意 **`MoECommType.ALLGATHER` 是整条路线名而非只调一次 `All-Gather`**——在非 EP 序列并行且 `dp_size > 1` 的这条准备与收尾路径中，它依次执行两次跨 DP `All-Gather`（收隐藏向量与路由分数）、一次跨 DP `Reduce-Scatter`，流量随各 DP 组对齐后的批宽而非热点路由偏斜变化。该路径本身不执行 TP `All-Reduce`，后续归约要另查（历史双机 `2×Atlas 800 A2` `218` 处通信边界归档于 [GLM-5.3-Flash 双机并行与通信分册](glm-5-3-flash-parallel-comm.md#双机-16-卡通信域218-个同步边界与-hccl-缓冲账)）。

## 通信入口映射与分布式排查边界

集合操作随模型并行切分自动调用、无独立总开关。`v0.34.0` 源码入口与 HCCL C API 映射如下[^async-inplace]：

[^async-inplace]: **异步句柄与原位缓冲**。异步提交后，主机 CPU 可以继续派发任务。使用输出前，仍须等待 `handle` 完成并满足设备流依赖。`DeviceCommunicatorBase` 的 `all_reduce` 默认把结果写回输入张量。`PyHcclCommunicator` 支持另配输出缓冲，要求张量已在当前绑定设备上。

| 本页原语 | HCCL 操作 / C API | `v0.34.0` 主基线源码入口 |
| --- | --- | --- |
| **All-Reduce** | `AllReduce / HcclAllReduce` | `GroupCoordinator.all_reduce` → `DeviceCommunicatorBase.all_reduce` → 原位 `dist.all_reduce` |
| **All-Gather** | `AllGather / HcclAllGather` | `GroupCoordinator.all_gather` → `dist.all_gather_into_tensor`（MC2 finalize 用 `dist.all_gather`） |
| **Reduce-Scatter** | `ReduceScatter / HcclReduceScatter` | `GroupCoordinator.reduce_scatter` → `dist.reduce_scatter_tensor`（切分维须整除 `world_size`） |
| **All-to-All** | `AlltoAll / HcclAlltoAllV` | MoE 变长交换由 `moe_utils.async_all_to_all` 调 `dist.all_to_all_single` |
| **Broadcast** | `Broadcast / HcclBroadcast` | 张量 `dist.broadcast`（`PyHcclCommunicator.broadcast` 亦提供独立包装） |

建组期 HCCL 通信域会预留设备中转缓冲（占用 `non_torch` 显存挤压 KV 池），`GroupCoordinatorPatch` 经 `create_hccl_pg_options` 按组名设 `hccl_buffer_size`（`mc2` 组返回 `None` 改走 `HCCL_BUFFSIZE`），并由 `HcclPgRegistry` 在同一复用域内合并同成员同选项的底层通信组。MRV2 的段间广播组 `pp_broadcast` 也经同一入口申请缓冲。跨机部署与排障时额外守住两条硬约束：

- **跨机 RoCE 下使用 `MoeDistributeDispatch` 时**，该算子不支持跨节点同时配置 `PP > 1` 和 `DP > 1`。启动时未必提前报错，运行中有通信挂起风险，需保持其中一项为 `1`。
- **通信死等优先合看全组首错日志**：同组成员调用顺序不一致、张量长度失配或变长 `All-to-AllV` 的 `input / output_split_sizes` 逐对不吻合均会导致组内死等，排查时切勿只盯最后超时退出的单张卡。

| 后续通信专页 | 解决的核心问题 |
| --- | --- |
| [CANN 与 HCCL](cann-hccl.md) | Worker 多通信域初始化、`HCCL_OP_EXPANSION_MODE`、四步网络预检、AI QoS 与三层超时排障 |
| [HCCL 缓冲](hccl-buffer.md) | `HCCL_BUFFSIZE` 四分支分配、`HcclPgRegistry` 去重与 MC2 通信窗口显存扣减 |

## 对照源码

### 源码位置

- **语义、文档与硬件峰值依据**：昇腾 HCCL 操作定义与 C API 见华为官方文档[S1]，PyTorch 分布式原语契约见官方文档[S2]；MC2 分块流水重叠与小块效率边界见 CANN 8.2《Ascend C 最佳实践》[S3]；A2 7 链聚合 `392 GB/s` HCCS 与 `200GE` RoCE 规格见华为技术白皮书[S4]。
- **上游 vLLM 通信器、点对点与 DP 控制面（`v0.34.0`）**：`GroupCoordinator` 与 `DeviceCommunicatorBase` 的 `all_reduce / all_gather / reduce_scatter` 入口见 `parallel_state.py` 与 `base_device_communicator.py`[C5][C6]；PP 点对点字典收发（`isend_tensor_dict / irecv_tensor_dict`）与 DP CPU 控制面归约（`has_unfinished_dp` 用 `MAX`、`sync_dp_state` 用 `SUM`、`sync_kv_cache_memory_size` 用 `MIN`）见 `parallel_state.py` 与 `config/parallel.py`[C7][C8]。
- **昇腾 `v0.34.0` 通信封装、组去重与 MoE 选路**：`NPUCommunicator`、`PyHcclCommunicator` 与 MoE 变长 `moe_utils.async_all_to_all` 见[C9][C10][C11]；`GroupCoordinatorPatch`、`create_hccl_pg_options` 与 `HcclPgRegistry` 去重逻辑见 `patch_distributed.py` 与 `utils.py`[C12][C13]；四族 `HardwareProfile`、`select_moe_comm_method`、`enable_prefill_mc2 / enable_fused_mc2` 及 `prepare_finalize.py` 中受 `dp_size > 1` 保护的跨 DP `all_gather / reduce_scatter` 见[C14][C15][C16][C17]。
- `sync_dp_state` 把 CPU 归约超时交给 `cpu_distributed_timeout` [C8]。段间广播建组见 `worker/v2/model_runner.py` [C20]，融合硬件与潜维模型限制见 `ascend_config.py` [C21]。
- **真机实测与推导口径**：`Ascend 910B3` `TP=4` HCCS `16 MiB` 微基准（`525.10 / 522.66 µs`、`0.0 µs` 重叠、单次 transit `25.17 MB`、累计 transit 折算单链均速 `17.71 ~ 17.74 GB/s`［按算子墙钟 `525.10 µs` 折算逻辑流转约 `47.93 GB/s`］、矩阵边样本 `17.63 ~ 17.93 GB/s`、单卡 `MatMulV3` `256.61 µs`、窗口内 2 次归约合计 `1,047.76 µs` 与 4 次 `MatMulV3` 累计 `283.18 µs`）与 `Qwen3-8B` `TP=1→8` 负扩展原始记录见 `rawSources`[M18][M19]；均衡 ring 公式与单口 `25 GB/s` 换算为静态推导[D]，分格图与二维交互机制图数值为教学示意[A]。待核：其余原语（`All-Gather` / `Reduce-Scatter` / `All-to-All` / `Broadcast` / `MC2`）的单算子实测带宽、线上服务态重叠度及跨机 RoCE 真实通信 trace 目前均暂无本站 `Ascend 910B3` 真机实测[I]。
