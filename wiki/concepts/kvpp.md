---
id: kvpp
title: KVPP：KV cache 按层分给各卡常驻，算到时整层广播
type: feature
legacyAnchors:
  放到-glm-双机这套部署能开-kvpp-吗: 如何检查广播组与缓存布局
  混合注意力边界kda-与稀疏-mla-共池为何无法套用-kvpp整层广播有多大: 如何检查广播组与缓存布局
  常见误解: 分摊历史后每卡实际省了多少
  生产边界与防坑速查表: 如何检查广播组与缓存布局
summary: >-
  TP 组里 MLA 的 KV cache 每张卡各存一份一样的；KVPP 把各层分给不同的卡长期保存，每卡另留 2
  个暂存区，算到某层时由常驻卡提前一层整层广播。对照 GQA（如 Qwen3-8B）为何无需 KVPP，讲清分法、容量账、广播与等待，以及
  v0.30.0 非混合 MLA 支持边界。
aliases:
  - KVPP
  - KV Pipeline Parallelism
  - KV 流水并行
  - KV 层并行
  - KV 按层并行
  - KV cache 按层切分
  - KV layer parallelism
  - KV 广播
  - MLA KV 去重
  - enable_kvpp
  - KVPPConfig
  - KVPPScheduler
  - KVPPRuntime
  - KVPPPhysicalCachePlan
  - KVPP_SCRATCH_BUFFER_COUNT
  - BroadcastKVPPTransport
  - LayerSplit
  - 常驻卡
  - 暂存区
chapters:
  - '13'
order: 60
sources:
  - 'https://z.ai/blog/scaling-pain'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/kvpp.md#L1-L234'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/kvpp.md#L1-L64'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L38-L110'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/parallel_state.py#L108-L125'
  - 'vllm-ascend@c09d3e20:vllm_ascend/core/kv_cache_placement.py#L21-L211'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L558-L1162'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/kvpp_cache.py#L13-L57'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kvpp.py#L9-L36'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/kvpp.py#L16-L114'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/model_states/default.py#L211-L228'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/mla_v1.py#L2517-L2522'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/sfa_v1.py#L2010-L2017'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_utils.py#L2758-L2766'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_pool/ascend_store/pool_worker.py#L880-L902'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/base_worker.py#L266-L304'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: kv-cache
    kind: builds-on
    note: 先知道 KV cache 存什么、为什么按块存
  - to: tensor-parallel
    kind: builds-on
    note: 理解 TP 切头之后 MLA 的历史为什么逐卡复制
  - to: mla
    kind: builds-on
    note: 理解各头共用的潜向量为什么切不开
  - to: collective-communication
    kind: builds-on
    note: 理解 Broadcast 由谁发、谁收
  - to: kv-cache-spec
    kind: builds-on
    note: 理解调度器眼里的块规格为什么不变
  - to: pipeline-parallel
    kind: alternative-to
    note: 同叫「流水」，PP 分的是层的权重和计算，KVPP 只分历史放在哪
  - to: context-parallel
    kind: alternative-to
    note: DCP 按序列位置跨卡分存历史，KVPP 按层号整层常驻并提前广播，两者互斥
  - to: context-parallel
    kind: conflicts-with
    note: 仅针对 CP 中的 DCP：DCP 将同层历史按位置分存，KVPP 按层常驻并广播；当前实现明确禁止两者同开。此限制不适用于满足条件的 PCP。
contradicts: []
updated: '2026-12-02'
origin: gap
---

## KVPP 是什么？

在多卡 [张量并行（TP）](tensor-parallel.md) 下，标准分组查询注意力 **[GQA](gqa.md)**（如 8 个 KV 头的 `Qwen3-8B`）可以把不同 KV 头均分给不同卡，每张卡存的内容互不重复；但 **[MLA（多头潜在注意力）](mla.md)** 把所有注意力头的键值历史压成了**唯一一条共用的低秩潜向量**，没法再按头切分，结果 `TP=8` 时组内 8 张卡被迫把一模一样的 [KV cache（键值缓存）](kv-cache.md#kv-cache-是什么) 各自完整存了一遍。

**KVPP（KV Pipeline Parallelism，KV 按层流水常驻）是 `vllm-ascend`（自 `v0.30.0` 起合入正式主基线）专门用来消除 MLA 组内 KV 重复副本的特性：模型的计算分工保持原样不动，但每一层的 KV cache 只交给组内某一张“常驻卡”长期保存，其余卡仅预留 2 个临时暂存区；前向算到某一层前，由该层常驻卡提前一层把整层历史广播（[Broadcast](collective-communication.md#broadcast)）给同组其他卡，算完立即把暂存区腾给后续层复用。**

用一个 8 层 MLA 模型跑在 `TP=4` 四张卡上的小算例就能一眼看懂：不开 KVPP 时，4 张卡各存满 8 层相同历史（共存 4 遍）；开启 KVPP 后，卡 0 只常驻第 0、1 层，卡 1 常驻第 2、3 层，卡 2 常驻第 4、5 层，卡 3 常驻第 6、7 层，每张卡外加 2 个轮流接数据的暂存区：

```wiki-diagram
file: kvpp
```

新 token 依然从第 0 层顺序算到第 7 层，4 张卡照旧各算自己负责的注意力头。唯一变化的是“本层历史从哪来”：算第 0、1 层前由卡 0 广播，算第 2、3 层前换卡 1 广播，接力棒顺着层号一路往下传。名字里的「流水（Pipeline）」指的就是**各层 KV 历史顺着层序从不同常驻卡流水般广播到位**——不要和把模型层权重切到不同卡接力计算的 [PP（流水线并行）](pipeline-parallel.md#pp-是什么)混为一谈（源码把负责长期保存某层历史的卡称为 `owner`，下文统一叫「常驻卡」）。

## 为什么需要 KVPP？

**不开时，TP 组里多出来的那几份 KV cache 全是复制品，而 KV cache 的容量直接决定一次能接多少请求、能留多长的历史。**

接着上面的例子算一下（示意数）：每张卡给 KV cache 留 `48 MiB`。KV cache 按块存放，一块装固定个数的位置（见 [KV cache 按块存放](kv-cache.md#缓存按块存放一个位置的-kv-写进哪一格)）；一个块号要在 8 层上各占一格，假设每层每块 `1 MiB`，一个块号就是 `8 MiB`，每张卡只能分出 `48 ÷ 8 = 6` 块。4 张卡一共拿出了 `192 MiB`，装的却只是同样的 `6` 块历史。块用完以后，调度器只能少接请求，或者把正在跑的请求挤出去、以后再重算。

不是所有 attention 都会这样复制。标准 GQA 有多个 KV 头，只要满足整除约束（`TP <= n_kv` 时 `n_kv % TP == 0`），TP 就把不同 KV 头分给不同卡、零重复：例如稠密模型 `Qwen3-8B` 有 8 个 KV 头，`TP ≤ 8`（且整除 8）时零重复；混合专家（MoE）模型 `Qwen3-30B-A3B` 有 4 个 KV 头，`TP=4` 时同样零重复，只有 `TP > n_kv` 且 `TP % n_kv == 0`（如 `TP=8`）时才按 `TP // n_kv` 复制（见 [GQA 页](gqa.md#张量并行时kv-头不够分就要复制)），都不属于 KVPP 的目标对象。而 MLA 只有 1 条共用的潜向量，TP 开到几就复制几份，因此 `v0.30.0` 将 KVPP 的适用模型限定为非混合 MLA 与稀疏快速注意力（**SFA**，通过索引器只读最相关的 `top-k` 历史块）模型。不过 MLA 也不是非走 KVPP 不可：下表里的解码上下文并行（**DCP**）是把同一层 MLA 历史按序列位置分存到各卡的另一条路，所以 KVPP 和 DCP 不能同开。

**代价是通信，而且是整层的通信。** 常驻卡每次发的是这一层已经分配出去的全部块，不管这一步真正在跑的请求用了其中几块。能装的块多了几倍，每层要搬的字节就跟着多几倍，这是同一件事的两面，具体数在「历史怎样到位」一节演算。

还要考虑暂存、等待与执行模式：每张卡要多留 2 个暂存区的显存；每层计算前可能要等广播到位；在 `v0.30.0` 主基线上，执行模式只接受 `eager`（算子逐个下发）或 `PIECEWISE` 分段图模式，不支持 `FULL` 全图回放（见 [ACL Graph](acl-graph.md)）。所以它换来的是容量，不是速度：官方在非混合 SFA 模型上测到能装的 token 多了五六倍，同时长输入的首 token 时间（TTFT）变长、prefill 吞吐下降，数字和测试条件见文末「对照源码」。

KVPP 和几种名字相近的做法，改的东西不同：

| 做法 | 改的是什么 | 要用到时怎么办 |
|---|---|---|
| [PP（流水线并行）](pipeline-parallel.md) | 层的权重和计算分到不同的卡 | 段间交接下一段所需的中间状态，各层历史留在负责该层的阶段 |
| [DCP（解码上下文并行）](context-parallel.md) | 同一层的历史按位置分到不同的卡 | 各卡用本地那段算出局部结果与归一化统计，再跨卡合并 |
| KVPP | 每层历史只由一张卡常驻，计算不动 | 算到这一层前，常驻卡整层广播 |
| KV cache 卸载（[CPU offload](kv-cache-cpu-offload.md)、[外部 KV 池](kv-pool.md)） | 历史搬到主机内存或外部存储 | 用到时搬回显存 |

一句话分辨：PP 换的是每张卡算哪几层，DCP 换的是每张卡存哪些位置，KVPP 两样都不换，只换「每层的历史长期放在哪张卡上」。

## 层怎么分，每张卡要留多少显存？

**层按顺序连续均分，除不尽的余数给排在前面的卡；每张卡要留的是「自己常驻的层 + 2 个暂存区」，再加上不参与划分的投机解码草稿层。**

分法在启动时一次定死，规则有三条：

1. **按层号排好，连续地分。** 8 层分给 4 张卡，每张 2 层：卡 0 拿第 0、1 层，卡 1 拿第 2、3 层，依此类推。除不尽时，余数由排在前面的卡各多拿一层：10 层分给 4 张卡是 `10 ÷ 4 = 2` 余 `2`，卡 0、1 各拿 3 层，卡 2、3 各拿 2 层。开了 PP 时，每一段只分自己那段里的层。
2. **一层要一起存的几份缓存捆在一起，归同一张卡。** 除了主 KV cache，有的模型每层还有索引器缓存、量化用的缩放系数，它们跟着这一层走，在显存里连着放，代码里叫这一层的缓存包（`bundle`）。广播也是整个缓存包一起发。
3. **投机解码草稿层（如多词预测 MTP、DSpark、轻量草稿头投机解码 EAGLE3）不参与划分。** 草稿层先猜后面几个 token，再交给主模型验证（见 [投机解码](speculative-decoding.md)）；`v0.30.0` 通过加载器显式登记草稿层归属，要求草稿层不能与主模型共享 KV cache，并在需要它的 PP 段上每卡完整留一份。

暂存区固定是 `2` 个，和组里有几张卡无关：一个装正在算的这一层，一个接提前发来的下一层，按层的顺序轮流用。每个暂存区按参与划分的层里最大的那一层缓存包开，草稿层不计入。

启动时每张卡按这几项重新算自己能分多少块，引擎取所有卡里最小的块数。**每层大小和各卡预算相同时，拿层最多的那张卡决定整组容量。** 接着上一节的示意数（8 层分 4 张卡，每层每块 `1 MiB`，每卡有效缓存预算 `48 MiB`，暂不计分配对齐余量；4 张卡分摊省下的不是 4 倍，因为 2 个暂存区占掉了一半）：

$$\text{BytesPerBlock}_{\max} = \left(\left\lceil \frac{L}{N} \right\rceil + 2\right) \times B = (2 + 2) \times 1\text{ MiB} = 4\text{ MiB}$$

| 配置（8 层、4 卡、预算 48 MiB/卡，示意） | 单个块号每卡占用 | 每卡可分块数 | 容量变化 |
| --- | --- | --- | --- |
| 不开 KVPP | $8\text{ 层} \times 1\text{ MiB} = 8\text{ MiB}$ | $48 \div 8 =$ **6 块** | $1\times$（基准） |
| 开启 KVPP（2 层常驻 + 2 个暂存区） | $(2 + 2) \times 1\text{ MiB} = 4\text{ MiB}$ | $48 \div 4 =$ **12 块** | $12 \div 6 =$ **2 倍** |

**层越多，这 2 个暂存区在单卡总份数中的占比 $2 / (\lceil L/N \rceil + 2)$ 越低；但固定层数增加卡数 $N$ 时，每卡常驻层 $\lceil L/N \rceil$ 变少，暂存区占比反而上升（因此容量增幅低于理想倍数 $N$）。** 通用式为：共 $L$ 层、组内 $N$ 张卡、每层每块 $B$ 字节时，拿层最多的卡一个块号占 $(\lceil L/N \rceil + 2) \times B$（按每层等大算；层大小不一时按各层实际字节加总，暂存区按最大层开，草稿层另算；仅计 KV cache，不代表整卡显存降幅）：

- **8 层不同卡数对比**：`2` 卡每卡常驻 4 层（暂存占比 `2/6 = 33%`），容量约 $8 \div (4 + 2) \approx 1.3$ 倍；`4` 卡常驻 2 层（暂存占比升至 `2/4 = 50%`），容量 `2.0` 倍；`8` 卡每卡常驻 1 层（暂存占比高达 `2/3 = 67%`），容量约 $8 \div (1 + 2) \approx 2.7$ 倍（而非 8 倍）；组里只有 `1` 张卡时没有复制品，一字节也省不下。
- **层大小或预算不等时**：分配按层数均分，不按字节再平衡。若各卡可用预算相同，单块实际字节最大的卡决定最少块数（未必是层数最多的卡）；若各卡预算也不同，各卡分别算块数再取最小值。

层太少时，2 个暂存区甚至会让容量反降。例如短 PP 段只有 `2` 个同大小目标层、组内 `4` 卡、无草稿层，满卡要留 `1 层常驻 + 2 暂存区 = 3 份`，反而多于不开时的 `2` 份（`48 MiB` 预算下由 `24` 块降至 `16` 块，对齐余量另计）。长模型切成较短 PP 段后须逐段重算，不能把增容视为必然。

**调度器那一侧的逻辑规格不变。** 每张卡算出块数后，把它乘回「不开 KVPP 时一个块号要占的字节」报给引擎。所以引擎和调度器看到的仍是原来那套块规格、块号和块表（见 [KV cache 规格](kv-cache-spec.md)），只是块数从 `6` 变成了 `12`；[前缀缓存](prefix-caching.md)和[块分配](vllm-kv-block-allocation.md)沿用这些逻辑块。调度器眼里每张卡放着 `12 × 8 MiB = 96 MiB` 的历史，本例每卡有效缓存张量合计 `48 MiB`，差的那部分靠广播从别的卡借。DCP 则不同，它真的把同一层的历史按位置分开存，每张卡上只有一部分位置。

有效张量之外还有分配开销：`v0.30.0` 为每段缓冲额外申请 `2 MiB` 对齐余量，再从中截出按 `2 MiB` 对齐的视图；上例每卡两个常驻层、两个暂存区共四次申请，额外预留 `8 MiB`。完整高带宽显存（HBM）占用仍需结合底层分配器管理成本按实际分配记录核算。

## 算到某一层时，历史怎样到位？

**每层在第一次读写缓存之前，等这一层的广播到位；一等到，就立刻发下一层的广播。广播走单独的一条传输流，提前一层。** 下面按 MLA 或 SFA 非融合路径说明投影与等待；SFA 融合预处理里包含缓存写入，因此要在融合操作之前等，不能假定每个后端都有同样的投影重叠窗口。

一步前向里，每张卡按这个顺序走：

1. **开头先看这一批有没有历史。** 只要这批里有一条请求已经算过 token（decode、分块 prefill 的后续块、命中前缀缓存都算），就在前向一开始发第 0 层的广播。整批都是全新的 prefill 时，这一步没有历史可读，整步不广播；启动时的试跑和测显存那几步也不广播。
2. **每层先算投影。** 投影是把这一层的输入乘上权重，得到新 token 的 Q（压缩后的中间表示）和要写进缓存的新潜向量。这段计算不碰缓存，可以和广播同时进行。
3. **第一次读写缓存之前，等这一层到位。** 所有卡都要等本层广播任务完成：常驻卡确认广播已读完源数据后使用自己那份，别的卡使用收到的暂存区。
4. **一等到，就发下一层的广播**，然后算这一层的 attention 和后面的计算。下一层的广播就和这些计算同时在跑。

结合下方流水图中的独立广播流节拍看时间线（示意）：第 0 层没有上一层的计算可供重叠，但前向开头已发起广播，首次访问缓存之前的计算仍可能遮住一部分；从第 1 层起，还可利用上一层等待点之后的计算。到本层等待点时广播尚未完成，才暴露剩余等待；广播开始前还要确认缓存数据就绪、等待返回前要确认设备传输完成，实际遮挡比例取决于整层字节数与硬件带宽。

**新 token 的历史怎么进常驻那份？** 这一层的新潜向量每张卡都算出了同一份（MLA 的压缩投影在 TP 组里不切），也都写进自己手上这一层的缓存。常驻卡写进的是常驻那份，会一直保留；别的卡写进的是暂存区，隔一层再用这个暂存区时就被覆盖。下一步再算这一层时，常驻卡会把包含新位置的整层重新发出来，所以别的卡丢掉暂存区也不会丢历史。

**整层发，不按请求挑。** 接着上一节的例子：开 KVPP 后每张卡有 `12` 块。假设这一步只有一条短请求在跑，只用到其中 `3` 块（块数从 `6` 翻到 `12`，一层的缓存包也从 `6 MiB` 变成 `12 MiB`，每层要发的字节跟着翻倍；示意）：

| 通信核算项（接上节 8 层、4 卡、12 块示意） | 算式 | 字节数 |
| --- | --- | --- |
| 单层完整缓存包（每次广播发出） | $12\text{ 块} \times 1\text{ MiB}$ | **12 MiB** |
| 本步短请求真正用到的部分 | $3\text{ 块} \times 1\text{ MiB}$ | **3 MiB** |
| 每张卡每步需要接收的总量 | $(8\text{ 层} - 2\text{ 常驻层}) \times 12\text{ MiB}$ | **72 MiB** |

```wiki-diagram
file: kvpp-fig-layer-residency
```

## 能和 PP、PCP、PD 分离、KV 卸载一起开吗？

**通信组只在一个数据并行（DP）请求执行组、一个 PP 段之内（组大小为 `TP × PCP`），不跨 DP 或 PP；与 DCP 严格互斥，且限定非混合 MLA/SFA 模型。** 组内广播依托机内高速互联（8 卡服务器与卡间互联拓扑可结合[硬件 3D 主机视图](#/hardware?level=2)对照）。

先认清几个相关词：**PCP**（预填充上下文并行）把一条长 prompt 的位置分给几组卡一起算 prefill，**DCP**（解码上下文并行）把 decode 历史按位置分到多张卡，两者见 [上下文并行](context-parallel.md)；**Model Runner V2**（第二代执行器 MRV2）是新版前向执行器，见 [NPU model runner](npu-model-runner.md)；**PD 分离**把预填充和解码拆到两套实例并用连接器交接历史。`v0.30.0` 主基线的组合边界如下（后续版本新增的 `MooncakePushConnector` 与 Mooncake 逐层池化协同见文末[版本差异](#版本差异)）：

| 一起开的是 | 能不能 | `v0.30.0` 主基线条件 |
|---|---|---|
| [PP（流水线并行）](pipeline-parallel.md) | 能 | 每一段只把本段层分给段内卡，各段各建一组、各自广播，组不跨段（PP 端到端输出一致性留意见 [PP 页](pipeline-parallel.md)） |
| [DP（数据并行）](data-parallel.md) | 能 | 每个 DP 请求执行组分别建组，不跨 DP |
| PCP（预填充上下文并行） | 能 | 组大小为 `size = TP × PCP`（单开 `PCP > 1` 而 `DCP = 1` 时 MLA 仍在 `TP × PCP` 域内逐卡复制常驻 KV，KVPP 正好跨该复制域去重）；`PCP > 1` 须配第二代执行器 MRV2 |
| DCP（解码上下文并行） | 不能 | 启动直接报错（`KVPP and DCP cannot be enabled at the same time.`） |
| 图模式 | 仅 `eager` 或 `PIECEWISE` | 不支持 `FULL` 全图模式（含 `FULL_DECODE_ONLY`） |
| 投机解码（MTP / DSpark / EAGLE3） | 仅固定步数 `K` | 草稿层不参与划分、每卡整份留存，且不可与主模型共享 KV cache；不支持动态 `K` |
| [PD 分离](pd-disaggregation.md) | 能（支持 `MultiConnector`） | `v0.30.0` 使用 `MooncakeConnectorV2`；只在预填充实例（`kv_producer`）开，解码实例（`kv_consumer`）必须关 |
| [外部 KV 池](kv-pool.md) | 能（支持 `MultiConnector`） | 使用 `AscendStoreConnector`（Memcache 后端配 `kv_producer` 或 `kv_both`，整块加载 `load_async=true`）；每卡只存常驻层与本卡草稿缓存 |
| [CPU offload](kv-cache-cpu-offload.md) 等其他连接器 | 启动检查拒绝 | 不在 `_KVPP_SUPPORTED_CONNECTORS` 白名单内，启动直接抛 `ValueError` |

接外部 KV 池与 PD 分离时还有两条关键机制：

- **外部 KV 池**：每张卡按块只存自己常驻层与本卡草稿缓存，暂存区不存；读回时放回常驻份，其余卡照旧靠广播取。查池时须跨所有 PP 段的所有常驻卡分片都在，前缀才算命中；`kv_producer` 在 Memcache 池化中也会加载前缀，且需配合整块尾部丢弃策略（`discard_partial_chunks: true`）。
- **PD 分离**：预填充实例各卡只向 Mooncake 登记自己常驻的层与草稿层，解码实例不开 KVPP，直接从各层常驻卡分别拉取，避免把暂存区别名暴露给远端。

## 在 vllm-ascend 里怎么走一遍？

**启动时一次定好分工和容量，每步前向逐层等、逐层提前发。** 它发生在请求主线的[模型执行](npu-model-runner.md)站：调度器给出本步批次与块表，执行器在每层第一次访问缓存前安排广播等待，再继续本层前向。

```wiki-diagram
file: kvpp-flow
```

上两排在启动时走一次：先读 `enable_kvpp`、算组大小 `TP × PCP`（为 `1` 则直接跳过不做任何校验）；大于 `1` 才跑 `KVPPConfig.validate` 启动检查。接着每个 DP 组、每个 PP 段各建 `kvpp` 通信组，显式登记草稿层并把目标层连续均分给常驻卡，按「常驻层 + 草稿层 + 2 个最大层」算出物理块数，再乘回逻辑每块字节报给引擎取全组最小值。引擎定下块数后，各卡为常驻层与暂存区分配按 `2 MiB` 对齐的连续显存，并给每个注意力层挂上等待钩子。

下排是每步前向：本批没有任何带历史的请求（或试跑/摸底）就整步零广播；否则一开头发第 0 层，之后每层在首次访问缓存前等本层到位、随即发下一层，再算注意力和其余层。对于混入线性注意力 [KDA](linear-attention.md) 与稀疏 MLA 的异构混合模型（如双机 GLM-5.3-Flash），启动校验会直接拒绝——想看混合模型为何无法套用 KVPP 以及 11+1 层 MLA 单层 `2.50 GiB` 广播体量的静态推演，请直接查阅 [GLM-5.3-Flash 分册四](glm-5-3-flash-parallel-comm.md#高阶并行耦合边界sp细粒度-tppp-段间交接与-dcp-与-kvpp)。

## 分摊历史后每卡实际省了多少

KVPP 只改变各层历史的常驻位置，不增加卡数，也不改变 TP、EP、PP 的计算分工。每张卡仍算自己的注意力头。若 `TP=1` 且 `PCP=1`，没有重复副本可省；即便有四张卡，每卡也要留两个暂存区和全部草稿层。一个 PP 段若只有两层，容量甚至可能下降。

整批都从空历史开始时无需广播。只要混入解码或前缀命中请求，每层就要广播该层**所有已分配块**。扩大池容量也会增加传输量，测并发容量时应同时看长输入的首字时延。

## 如何检查广播组与缓存布局

先确认 `DCP` 没有超过 `1`，否则启动校验会拒绝这组配置。

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **混合注意力模型或非 MLA 模型误开** | 仅支持非混合 MLA / SFA 且全模型单一 `FullAttentionSpec` + 统一 `block_size` | 启动直接抛 `ValueError: KVPP currently supports only non-hybrid MLA models.`；GQA（如 `Qwen3-8B`）与混合架构（如 GLM 稀疏 MLA + KDA）不可开启 |
| **图模式误配 `FULL` 或 `FULL_DECODE_ONLY`** | 仅放行 `--enforce-eager` 或 `cudagraph_mode = PIECEWISE` | 开全图模式启动抛 `ValueError: KVPP supports eager execution or PIECEWISE only.`；上线须显式配 `PIECEWISE` 或 `--enforce-eager` |
| **PD 分离解码端误开或连接器越界** | 白名单仅 `MooncakeConnectorV2`、`AscendStoreConnector`（`v0.34.0+` 增 `MooncakePushConnector`），均支持 `MultiConnector`；其中 `MooncakeConnectorV2`（及 `v0.34.0+` `MooncakePushConnector`）在解码端（`kv_consumer`）必须关闭 | 越界连接器或在 Mooncake 解码端开 KVPP 直接抛 `ValueError`；`CPU offload` 等其他连接器不可混开 |
| **与 DCP 同开或草稿层共享主模型 KV** | `decode_context_parallel_size != 1` 严格互斥；投机解码仅限固定 `K` 且草稿层不可共享目标层 KV | 启动分别抛 `KVPP and DCP cannot be enabled at the same time.` 或 `KVPP does not support draft layers sharing target KV caches.` |
| **短 PP 段容量反降与空载大广播** | 每卡单块占 `⌈L/N⌉ + 2` 份（如 `2` 层 `4` 卡占 `3` 份反超不开的 `2` 份）；有历史时整层全发已分配块 | 拆较短 PP 段须逐段重算块数；低并发长池化时需评估整层广播对 TTFT 的影响 |
| **外部 Memcache 池化漏配异步加载** | `AscendStoreConnector` 的 `load_async` 默认 `false`，配合 Memcache + KVPP 须显式设 `load_async: true` 与 `discard_partial_chunks: true` | 漏配会导致同步阻塞或尾部块不对齐；与 PD 同机部署时须为不同服务预留不重叠握手端口 |

## 对照源码

### 怎么开与会报什么错

在 `--additional-config` 中加入 `{"enable_kvpp": true}`（默认 `false`，组大小 `size = TP × PCP` 自动推导，参数详情见 [kvpp_config](../params/kvpp-config-0445bd352140.md)），并配 `--enforce-eager` 或分段图 `PIECEWISE` [C4]：

```bash
vllm serve <非混合 MLA/SFA 模型路径> \
    --tensor-parallel-size 8 \
    --compilation-config '{"cudagraph_mode":"PIECEWISE"}' \
    --additional-config '{"enable_kvpp": true}'
```

- **启用细节与外部池配置**：`size == 1` 时跳过启动检查；接 Memcache 外部 KV 池时需在 `AscendStoreConnector` 中显式配 `load_async: true` 与 `discard_partial_chunks: true` [S2]。
- **核心启动拦截（`ValueError`）**：`KVPPConfig.validate` 按顺序检查 `DCP != 1`、`MultiConnector` 非空与连接器白名单、`MooncakeConnectorV2` 禁用于 `kv_consumer`、执行模式仅 `eager / PIECEWISE`、以及非混合 MLA 模型；`register_kvpp_draft_layers` 拦截共享主模型 KV 的草稿层，`create_kvpp_cache_allocation_plan` 拦截非单一 `FullAttentionSpec` 或多块长配置 [C6]。

### 开销与官方实测参考

- **官方 950DT 实测（非混合 SFA 模型 GLM-5.2，32K 调度预算、eager、未开 MTP）**：单机 `TP8 + EP` 缓存容量从 `235,008 → 1,467,904` token（`6.25×`），双机 `TP8 + PP2 + EP`（`38/40` 层）从 `555,392 → 2,972,416` token（`5.35×`）；无前缀命中单并发 TTFT 在 `32K / 64K / 128K` 下单机变化 `-0.33% / +1.52% / +3.36%`、双机 `+0.19% / +8.53% / +11.01%`；`128K` 并发 12 非池化 prefill 吞吐单机 `-2.30%`（0% 命中）/ `-5.40%`（90% 命中）、双机 `-12.40% / -12.77%`。
- **与 LayerSplit 的区别**：Z.ai 的 LayerSplit 文章在 SGLang（另一开源推理框架）上用索引器计算遮挡主 KV 广播 [S1]；`vllm-ascend` 路径按完整缓存包整层广播、在首次访问缓存前等待 [S3]，两者数据布局与重叠窗口不同，吞吐收益不可直接套用。

### 源码位置

以下编号与页首 `v0.30.0` 基线 `sources` 一一对应（跨版本演进索引见上方版本差异切片）：

- **配置校验与建组**：`KVPPConfig`、白名单 `_KVPP_SUPPORTED_CONNECTORS` 与 `validate` 见 `ascend_config.py:38-110`；按 DP 执行组与 PP 段建 `kvpp` 通信组见 `parallel_state.py:108-125` [C5]。
- **层划分、预算与显存对齐分配**：`KVPP_SCRATCH_BUFFER_COUNT = 2`、`register_kvpp_draft_layers`、`map_kvpp_layers_to_owners` 与 `create_kvpp_cache_allocation_plan` 见 `core/kv_cache_placement.py:21-211`；物理块数乘回逻辑字节与全局取最小块数见 `worker.py:558-1162` [C7] 与上游 `kv_cache_utils.py:2758-2766` [C14]；`2 MiB` 对齐连续分配与双暂存区按 `% 2` 轮换见 `worker/kvpp_cache.py:13-57` [C8]。
- **独立流广播、提前一层调度与连接器过滤**：`BroadcastKVPPTransport.prefetch` 见 `distributed/kvpp.py:9-36` [C9]；单线程预取执行器 `KVPPScheduler`、有历史判定与 `mla_v1 / sfa_v1` 等待点见 `worker/v2/kvpp.py:16-114` [C10]、`v2/model_states/default.py:211-228` [C11] 与 `attention/{mla_v1,sfa_v1}.py` [C12][C13]；外部 KV 池与 Mooncake 仅登记常驻层见 `pool_worker.py:880-902` [C15] 与 `base_worker.py:266-304` [C16]。
- **教学设定、推导与待核项**：8 层 4 卡 `48 MiB` 预算与短 PP `2` 层 `4` 卡反例属教学设定 [A]；`6 → 12` 块（`2×`）、`2.7× / 1.3×`、`24 → 16` 块、单层 `12 MiB` 与每步接收 `72 MiB` 由源码预算与广播规则直接推出 [D]；`Qwen3-8B / 30B-A3B` GQA 无需 KVPP 由其 KV 头数与 `TP` 切分规则推出 [D]。待核：不同硬件卡间互联带宽下整层广播的实际遮挡比例与暴露等待时长需现场 profiling trace 实测 [I]。
