---
id: expert-parallel
title: Expert parallel：16 张卡怎样分专家、发 token、收结果
type: feature
legacyAnchors:
  异构旗舰与三维算例对照glm-双机-ep16-与共享专家: 16-张卡怎样分专家
  放到-glm-双机一个-token-走过一层-moe: 16-张卡怎样分专家
  放到-glm-双机搬法怎么选两组怎么配合: mc2-还是-allgather
  这套部署有没有开-eplb: 16-张卡怎样分专家
  双机-16-卡混合部署ep16-专家分置与共享专家: 16-张卡怎样分专家
  双机-16-卡通信选路mc2-与-allgather-切换及跨组陪跑: mc2-还是-allgather
  4-combine拼回-token加共享输出: 16-张卡怎样分专家
  两个-dp-组为什么要陪跑: mc2-还是-allgather
  场景-m-的每卡账权重均分工作量看路由: 负载不均最慢的卡决定这一层多久
  怎么开: 启动配方与关联参数
  会报什么错: 常见报错与回退识别
  开销账与什么时候别扩-ep: 运行开销与什么时候别扩-ep
  常见误解: 多卡-ep-边界与常见误区核对
  生产边界与防坑速查表: 多卡-ep-边界与常见误区核对
  真机实测ascend-910b3-上-moe-反超稠密与扩至-ep8-的负扩展: 真机实测ascend-910b3-上-30b-moe-四卡效率与扩至-ep8-的并发拐点
summary: >-
  专家并行把一层的专家分放到多张卡上。每张卡少存了一部分权重，但词元选中的专家可能在别处，需要跨卡传送数据。
aliases:
  - 专家并行
  - Expert Parallel
  - EP
  - enable_expert_parallel
  - enable-expert-parallel
  - no-enable-expert-parallel
  - dispatch
  - combine
  - AllGather 路径
  - ep_world_size
  - ep_rank
  - mix_placement
  - routed experts
chapters:
  - '04'
order: 10
sources:
  - 'vllm@62d4bc3c:vllm/config/parallel.py#L167-L235'
  - 'vllm@62d4bc3c:vllm/config/model.py#L1518-L1587'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/config.py#L1235-L1284'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L2780-L2796'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L428-L519'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L240-L466'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L678-L938'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/token_dispatcher.py#L246-L356'
  - 'vllm@62d4bc3c:docs/serving/expert_parallel_deployment.md#L1-L297'
  - 'raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L1164-L2019'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1114-L1145'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L291-L309'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: moe
    kind: builds-on
    note: MoE 解释 router 选专家与加权输出，本页解释这些专家分布到多卡后的执行
  - to: collective-communication
    kind: builds-on
    note: All-Gather、Reduce-Scatter、All-Reduce 与 All-to-All 是各条 MoE 路径的通信基础
  - to: tensor-parallel
    kind: builds-on
    note: 路由专家按完整专家分给 EP，共享专家的矩阵仍可由机内 TP 合切
  - to: data-parallel
    kind: builds-on
    note: EP 横跨多个 DP 执行组，决定两组对齐宽度与空闲组陪跑约束
contradicts: []
updated: '2026-12-30'
origin: gap
rawSources:
  - >-
    raw/sha256-02a364c2235bec48cffc95e2cb4d78f82da867df5a0a842feb9e3d20b299510d.md
  - >-
    raw/sha256-42d0164832cbf07480425f6a5b9d053931b2662be6108fdf1cc7a0c53767dc63.md
  - >-
    raw/sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md
---

一层有 8 个专家，每张卡只能放 2 个。假如输入在第 0 张卡，选中的两个专家却都在别处，计算要去哪里做，结果又回到哪里？

## EP 是什么？

先用几句话回顾 [MoE](moe.md)。**MoE**（Mixture of Experts，混合专家）把一层里的前馈网络（对每个位置单独做变换的几次矩阵乘）换成一池并排的小前馈网络，每个叫一个 **expert（专家）**。每层还配一个 **router（路由器）**：一个小小的打分网络，给当前 token 对每个专家打一个分，只把它交给分最高的 $k$ 个专家，这叫 **top-k**；这几个专家的输出再按 router 给出的**组合权重**加起来。这一池要经过 router 挑选、才有机会被选中的专家叫**路由专家**（routed experts），指整个可供挑选的集合，不是某个 token 这一次选中的那几个。有的模型每层还有**共享专家**（shared expert），不经过 router，每个 token 都要过它，[后面单独讲](#共享专家放在哪)。

用专家并行（Expert Parallel，EP）把这 8 个专家分到 4 张卡上。将专家编号为 E0–E7，卡 $c$ 放 $\text{E}(2c)$ 和 $\text{E}(2c+1)$，也就是卡 0 放 E0、E1，卡 1 放 E2、E3，依此类推；专家 $e$ 在哪张卡，用 $e \div 2$ 向下取整就能算出来。每个 token 选 $k = 2$ 个专家。卡 0 上有一个 token「我」，router 给它选了 E3 和 E4：

跨卡交换使用的[集合通信](collective-communication.md)、[派发与收回算子](moe-comm-dispatch.md)和[热点专家重排](eplb.md)分别在对应页面展开。

```wiki-diagram
file: expert-parallel-intuition
```

图里亮色是「我」选中的专家，灰色是这次没选中的。「我」的数据被送到卡 1 和卡 2，E3、E4 各算一遍，结果送回卡 0 按组合权重加起来，就是「我」在这一层 MoE 的输出。搬来搬去的是这个 token 当前的 **hidden（隐藏向量）**：模型为这个位置保存的一排数，在层与层之间传递，见[层与隐藏表示](layers-and-hidden.md)。专家的权重是训练好的矩阵，一直留在持有它的卡上不动。

这一去一回有各自的名字，后面会反复用到：把 hidden 发给选中专家所在的卡，叫 **dispatch（派发）**；算完把结果送回 token 原来的卡、按组合权重加起来，叫 **combine（收回并组合）**。选中的专家正好放在本卡时，就在本卡算，不用发。

EP 不另外占卡，它是同一批卡在 MoE 层里换了一种分工：别的层该怎么分还怎么分，比如几张卡用张量并行（TP）合算一个矩阵；到了 MoE 层，路由专家按 EP 的放法各归各卡。在上游 `FusedMoEParallelConfig` 中，启用 EP 的分支会把展平后的并行规模与编号交给 `ep_size`、`ep_rank`，再把该 MoE 配置内部的 `tp_size`、`tp_rank` 设为 `1` 和 `0`——这里的 `tp_size=1` 只针对路由专家矩阵不再切片，不表示模型其他部分关闭了 TP。

## 为什么需要 EP？

**在全部专家权重常驻的部署里，一张卡放不下，就得把专家分给几张卡。EP 的分法是「不切专家，只分专家」。**

为什么这里让全部专家常驻？每个 token 选哪几个专家，是 router 看这个 token 当场打分决定的；把权重留在卡上就能直接使用，省去临时调入的等待。MoE 省下的是单个 token 选中专家的计算（见 [MoE 的示意推导](moe.md#为什么需要-moe代价在哪)）；本页显存预算仍装下全部专家。采用权重卸载的系统还要计算调入、缓存和同步成本，不能沿用这份常驻假设。

用示意数感受一下。沿用 [TP 页](tensor-parallel.md#切开以后要付的代价)那个示意模型：hidden 宽 1024，每个数按 BF16（16 位脑浮点）占 2 B，40 层，这里设每层是 128 个专家的 MoE，一个专家是三块 1024 × 2048 的矩阵。专家权重一共 60 GiB，一张 32 GB 的卡装不下；分给 4 张卡，每张卡每层放 32 个专家，只占 15 GiB，剩下的地方还能放其他权重、计算的中间结果和历史缓存：

| 统计项（示意模型：40 层、每层 128 专家、BF16 `2 B`，数为示意） | 算式 | 容量与结论 |
| --- | --- | --- |
| 一个专家（3 块 `1024 × 2048` 矩阵） | `3 × 1024 × 2048 × 2 B` | `12,582,912 B = 12 MiB` |
| 全模型全部专家权重 | `40 层 × 128 个 × 12 MiB` | `61,440 MiB = 60 GiB`（一张 `32 GB` 的卡放不下） |
| 按 EP 分给 4 张卡 | `60 GiB ÷ 4` | **`15 GiB/卡`**（每卡每层放 `32` 个完整专家） |

$$W_{\text{per\_card}} = \frac{40 \times 128 \times (3 \times 1024 \times 2048 \times 2\text{ B})}{4} = 15\text{ GiB}$$

把专家分给几张卡还有另一种切法：[tensor parallel（TP，张量并行）](tensor-parallel.md)，把**每个专家的矩阵切成几条**，每张卡拿每个专家的一条，几张卡合算同一个专家，最后把各自算出的部分和加起来。这一步相加叫 **All-Reduce（全归约）**：一组卡把各自手里的数逐元素相加，每张卡都拿到总和，见[集合通信](collective-communication.md#all-reduce)。同样是 4 张卡，两种切法每张卡都只存 1/4 的专家权重：

```wiki-diagram
file: expert-parallel-vs-tp
```

差别在一个 token 来了以后谁动手、要搬什么。下表里 $N$ 是参与的卡数：

| | TP：切开每个专家 | EP：分开整份专家 |
| --- | --- | --- |
| 每张卡放什么 | 每个专家的 $1/N$ | $1/N$ 的专家，每个都完整 |
| 选中 E3、E4 的 token 谁来算 | 所有卡都算，各算一条 | 只有放着 E3、E4 的两张卡 |
| 算完要做什么 | 每张卡只有部分和，要 All-Reduce 加起来 | 结果在别的卡上，要送回来 |
| 卡越多 | 每个专家的矩阵越切越窄，同批次归约张量的逻辑形状不变 | 专家保持完整宽度，多出来的是搬运和等待 |

这里的 TP 采用列切分、行切分配对，保持同一批 token，且未沿 token 维切分：最后归约的是这批 token 的完整 hidden 形状，与专家中间维切成几份无关（[TP 页](tensor-parallel.md#切开以后要付的代价)做过这项推导）。卡越多，每卡矩阵片越窄，归约张量却不随之缩小；实际链路字节与耗时还取决于通信算法和参与卡数。EP 让每个专家保持完整宽度，一张卡把命中本卡专家的 token 集中起来算；代价换成了把 token 发过去、把结果收回来，以及各卡工作量不均时的等待。实际部署常把两者搭配：稠密部分用 TP，路由专家用 EP。

## EP 怎么做？4 个 token 走一遍

**每层 MoE 分三步：dispatch 把每个 token 复制到它选中专家所在的卡；各卡用自己的专家算收到的 token；combine 把结果送回 token 原来的卡，按组合权重加起来。**

接着上面的 4 张卡、8 个专家，这次走一整批 token。句子「我吃了苹果」切成「我」「吃」「了」「苹果」4 个 token（为了好读，一个词算一个），每张卡负责其中一个。为了能手算，把 hidden 缩成一个数，把专家 $E_k$ 的计算缩成「乘 $k$」，E3 就是乘 3；这些都是示意，真实的 hidden 有几千个数，一个专家是三块矩阵。router 已经给每个 token 选好 2 个专家和组合权重，怎么选、权重怎么算见 [MoE 的手算](moe.md#moe-怎么算跟着一个-token-走一遍)：

| token | 所在卡 | hidden（示意） | 选中的专家（组合权重） | 专家在哪张卡 |
| --- | --- | --- | --- | --- |
| 我 | 卡 0 | 2 | E3（0.5）、E4（0.5） | 卡 1、卡 2 |
| 吃 | 卡 1 | 5 | E2（0.6）、E1（0.4） | 卡 1（本卡）、卡 0 |
| 了 | 卡 2 | 3 | E3（0.5）、E7（0.5） | 卡 1、卡 3 |
| 苹果 | 卡 3 | 4 | E3（0.75）、E5（0.25） | 卡 1、卡 2 |

最后一列就是专家编号 $\div 2$ 向下取整。每行两个组合权重加起来是 1，这是为了好算取的示意值；实际模型还可能再乘一个缩放系数，和就不是 1 了（见 [MoE 的手算](moe.md#moe-怎么算跟着一个-token-走一遍)第 ⑤ 步）。下图以四张虚线 NPU 卡域自上而下展开一次完整 EP 分发、本地计算与聚合：顶部区分每张卡常驻的路由专家全池（`E0–E7`，其中 `E0/E6` 灰框未选中、`E3` 红框为热点瓶颈）与源 token 选路；紫色总线与灰色虚线分别标出跨卡 `token_dispatch` / `token_combine` 与本卡直达路径；中段给出各卡分组计算与负载计数（`N0–N3`），底行汇总「我」「吃」「了」「苹果」四个 token 的最终路由输出（`7 / 8 / 15 / 14`）：

```wiki-diagram
file: expert-parallel-flow
```

**① dispatch（派发）。** 「我」在卡 0，选中的 E3、E4 在卡 1 和卡 2，于是它的 hidden（2）复制两份，分别发往卡 1 和卡 2；「了」「苹果」也各发两份。「吃」选中的 E2 就在卡 1 本卡，只需把一份发给卡 0 上的 E1。发完以后，每张卡手里是要交给本卡专家的 token：卡 1 收到 3 份，加上本卡的「吃」一共 4 份，卡 0 和卡 3 各只有 1 份。「我」在卡 0 原来那一格空出来了：卡 0 上没有「我」选中的专家，这一格不进本卡专家的计算；「我」的 hidden 本身仍留在卡 0，后面共享专家和残差（把这一层的输入直接加回输出）还要用它。「了」「苹果」在原卡的那一格也一样。

**② 各卡算自己的专家。** 每张卡只用自己放着的专家，算完乘上这个 token 给该专家的组合权重。以卡 1 为例，E3 要处理「我」「了」「苹果」三份，E2 处理「吃」一份：「我」$3 \times 2 = 6$，乘 0.5 得 3；「吃」$2 \times 5 = 10$，乘 0.6 得 6；「了」$3 \times 3 = 9$，乘 0.5 得 4.5；「苹果」$3 \times 4 = 12$，乘 0.75 得 9。同一个专家的几份用的是同一套 E3 权重，卡上会把它们归成一组一起算。空出来的格不算：卡 0 这一步只算「吃」交给 E1 的那一份。

**③ combine（收回并组合）。** 各卡把算好的结果送回 token 所在的卡，加进那一格：空着的格从 0 开始加，「吃」这一格已经有本卡 E2 算出的 6，再加上卡 0 送回的 2。「苹果」的两份结果是卡 1 的 9 和卡 2 的 5，送回卡 3 后 $0 + 9 + 5 = 14$。四个 token 的路由输出依次是 7、8、15、14。下面把卡 3 上「苹果」（`hidden = 4`，选中 E3 和 E5）的分步计算与单卡直算对照列成一表：

| 步骤（跟着「苹果」走一遍，数为示意） | 算式 | 结果 |
| --- | --- | --- |
| 卡 1 的 E3 算它并乘组合权重 `0.75` | `3 × 4 = 12`，`12 × 0.75` | `9` |
| 卡 2 的 E5 算它并乘组合权重 `0.25` | `5 × 4 = 20`，`20 × 0.25` | `5` |
| 送回卡 3 相加（combine） | `0 + 9 + 5` | **`14`** |
| 不分卡直接算（单卡对照） | `0.75 × (3 × 4) + 0.25 × (5 × 4)` | **`14`（两种算法结果相同）** |

$$y_{\text{苹果}} = 0.75 \times (3 \times 4) + 0.25 \times (5 \times 4) = 9 + 5 = 14$$

最后一行说明：**在这个数学示意里，EP 改变计算位置，保留同一个加权求和。** 专家没有被切开，每个专家仍对完整的 hidden 做完整的计算。示意里把乘权重放在专家所在的卡上；有的实现把它放进 combine，收回时一起乘加。两者数学上等价；实际实现的量化、求和顺序与舍入可能带来数值差异，不能由这个算例推出逐位一致。

**一个 token 选了 $k$ 个专家，就变成 $k$ 份工作。** 把「一个 token 交给一个专家」的一份工作叫一个 **token–expert 对**：4 个 token × 2 = 8 对。这 8 对落到哪张卡由 router 的选择决定；把卡 $r$ 收到的对数记作 $N_r$，这里 $N_0 = 1$、$N_1 = 4$、$N_2 = 2$、$N_3 = 1$。卡 1 放着 3 个 token 都选中的 E3，一张卡担了一半的工作，这会在[代价](#负载不均最慢的卡决定这一层多久)里变成等待。如果一个 token 选中的两个专家恰好在同一张卡上，两份工作就都交给这一张卡。

同一张卡在这里有两个角色：卡 1 是「吃」的**源卡**，负责把它发出去、把结果收回来；它又是「我」「了」「苹果」的**目的卡**，负责接收、计算、送回。一张卡作为源卡只管自己那几个 token，作为目的卡却要接下所有命中本卡专家的 token，这两边的量一般不一样。

## 代价：每层两次交换，还要等最慢的卡

### 每层两次按目的地交换

**在按目的地派发的实现（如点对点全交换 All-to-All 或昇腾通算融合算子 MC2）里，dispatch 和 combine 都是「每张卡把不同的数据分别发给不同的卡」；EP 在每个 MoE 层都要这样一去一回交换两次（另一条先全收齐再归约的 `AllGather` 路径见下节对照）。** All-to-All 的机制，也就是每张卡把自己的数据按目的地分块、各块送往对应的卡，在[集合通信](collective-communication.md#all-to-all)里画过。在这类按目的地派发的 EP 实现中：每张卡发给谁、发多少，由 router 这一层的选择当场决定，各对卡之间的长短不一样，有的卡之间这一层根本不用发。

把上面蓝图里每张卡的跨卡派发与收回按份数一数，每一份是一条 hidden：

| 卡 | dispatch 发出 | dispatch 收到 | combine 发出 | combine 收到 |
| --- | --- | --- | --- | --- |
| 卡 0 | 2 份（「我」给卡 1、卡 2） | 1 份（「吃」） | 1 份 | 2 份 |
| 卡 1 | 1 份（「吃」给卡 0） | 3 份（「我」「了」「苹果」） | 3 份 | 1 份 |
| 卡 2 | 2 份（「了」给卡 1、卡 3） | 2 份（「我」「苹果」） | 2 份 | 2 份 |
| 卡 3 | 2 份（「苹果」给卡 1、卡 2） | 1 份（「了」） | 1 份 | 2 份 |

发出的份数看本卡有几个 token、每个选几个专家，减去命中本卡的；收到的份数看有多少 token–expert 对落在本卡的专家上。combine 正好反过来：dispatch 收了多少，就要送回多少。一共 8 对工作，只有「吃」的 E2 在本卡，所以每个方向都有 7 份要跨卡。

每份有多大？一份就是一条完整的 hidden。还用前面那个示意模型（hidden 宽 1024，每个数按 BF16 占 2 B，40 层），设每张卡负责 64 个 token，$k = 2$：

| 统计项（一张卡每层发出、收回多少，数为示意） | 算式 | 逻辑载荷（按全远端上限计） |
| --- | --- | --- |
| 每份（一条 hidden） | `1024 × 2 B` | `2,048 B = 2 KiB` |
| 单层 dispatch 发出 / combine 收回 | `64 个 token × 2 个专家 × 2 KiB` | 各 `256 KiB` |
| 一层一去一回合计 | `256 KiB + 256 KiB` | `512 KiB` |
| 一次前向 40 层累计 | `40 × 512 KiB` | **`20,480 KiB = 20 MiB`**（命中本卡的那几份不用发） |

$$\text{Bytes}_{\text{layer, max}} = 2 \times 64 \times 2 \times (1024 \times 2\text{ B}) = 512\text{ KiB}, \qquad 40 \times 512\text{ KiB} = 20\text{ MiB}$$

这份逻辑载荷预算固定了精度，并按每个远端 token–expert 对各发一条向量计算；在这些条件下，$k$ 翻倍，预算也翻倍。实际传输还受本卡命中、同目的地复用、协议和实现影响。收的一方就不一定平均：热门专家所在的卡可能要收、算、送回更多数据。依赖关系也要满足：专家需要自己的输入，token 需要所选专家的完整贡献才能继续；这不表示全体派发完成前所有专家都不能开算，通信与计算的重叠取决于实现。

### 负载不均：最慢的卡决定这一层多久

**每张卡放的专家一样多，只保证权重均分；每张卡要干多少活，由这一批 token 选了谁决定。** 前面的例子里 3 个 token 都选中了 E3，放着 E3 的卡 1 要算 4 份，其他卡 1 到 2 份。下面把派发、计算、收回画成三个不重叠的阶段，并假设每份计算等时：其他卡算完后，要等卡 1 才能完成这一层。

```wiki-diagram
file: expert-parallel-wait
```

示意里每份工作占一格时间，两次交换各占一格。计算那一段有多长，由份数最多的那张卡决定：

| 负载口径（4 个 token 的负载，数为示意） | 每卡对数与算式 | 整层格数（dispatch `1` + 计算 + combine `1`） |
| --- | --- | --- |
| 总工作量与平均分时 | `4 个 token × 2 = 8 对`，平均每卡 `8 ÷ 4 = 2 对` | `1 + 2 + 1 = 4 格` |
| 实际路由分布（最慢的卡决定） | 实际每卡 `[1, 4, 2, 1]`，最多的是卡 1（`4 对`） | **`1 + 4 + 1 = 6 格`**（dispatch、最慢卡计算、combine） |

$$T_{\text{layer}} = 1 + \max(1, 4, 2, 1) + 1 = 6\text{ 格} \quad (\text{平均分时为 } 1 + 2 + 1 = 4\text{ 格})$$

真实耗时不一定和份数成正比。少行时复用同一权重的机会较少，是否受显存带宽限制，还要结合缓存、算子与通信测量（见[矩阵乘和权重](matmul-and-weights.md#同一片权重为什么能处理多行输入)）。这一层的完成取决于所需计算和通信的关键路径；不能只用最多行的卡推算延迟。热门专家会增加对应的逻辑工作量与缓冲需求，实际分配大小还受预分配和补齐策略影响。

缓解的办法有两层。训练时，router 的**校正偏置**让各专家被选中的次数更均匀（见 [MoE 的负载一节](moe.md#一批-token-怎样落到专家上负载为什么会不均)）；这是模型参数，推理时固定不变。运行时，**EPLB**（Expert Parallel Load Balancing，专家并行负载均衡）按实际热度调整专家放在哪张卡，必要时给热门专家多放几份副本，见 [EPLB](eplb.md)（`v0.34.0+` 另支持在 `eplb_config` 下用 [`mode`](../params/mode-11ac6282423a.md) 与 [`expert_placement_path`](../params/expert-placement-path-0a04e2307bf9.md) 切到离线静态摆放；单卡极省显存部署可另参考 [`expert_offload_config`](../params/expert-offload-config-5bf72137ecdd.md)）。

### 两种搬法：按目的地发，还是先全收齐

**把 token 送到专家那里有两种做法：只发给需要它的卡；或者先让每张卡都拿到全部 token，各自挑出本卡专家要算的。** 前面蓝图画的是第一种。第二种换了顺序，用同一个例子走一遍：

1. 先做一次 **All-Gather（全收集）**（每张卡把自己的一份发给所有卡，各卡都拼出完整的一份，见[集合通信](collective-communication.md#all-gather)），4 张卡都拿到「我」「吃」「了」「苹果」全部 4 个 token。
2. 每张卡在本卡挑出选中自己专家的 token 来算，没选中的记作 0。卡 1 算出「我」3、「吃」6、「了」4.5、「苹果」9；卡 3 只有「了」的 10.5，其余是 0。
3. 最后把 4 张卡的结果逐元素相加，每张卡取回自己 token 的那一格，这一步叫 **Reduce-Scatter（归约分散）**（见[集合通信](collective-communication.md#reduce-scatter)）。「苹果」$= 0 + 9 + 5 + 0 = 14$，和第一种一样。

两种的结果相同，搬的东西不同：第一种按 token–expert 对发，搬多少随 token 数 × $k$ 和路由的目的地变；第二种不管路由，每张卡先收齐整批 token，搬多少随整批 token 数和参与收集的卡数变。例子里，第一种每个方向跨卡 7 份；第二种光收集就是每卡收 3 份、一共 12 份，最后的相加还要再搬一遍结果。哪种更省，要看批次大小、$k$、卡怎样分组和昇腾芯片的硬件选路策略（见后文[MC2 还是 AllGather](#mc2-还是-allgather)）。

## 共享专家放在哪？

**共享专家每个 token 都要过，不用 router 挑。在常规配置下它作为独立的普通前馈网络：每张卡给自己手里的 token 算，可以每卡放一整份，也可以像 TP 那样切开几张卡合算；输出再与路由部分相加。** 共享分支默认不参加路由专家的派发。

为什么不把共享专家只放在卡 0？所有 token 都要用它，单份集中放置会把全部计算与数据都挤到卡 0。复制或机内 TP 切分可以分担这部分工作；同时源码也提供把共享专家纳入派发或按数据并行复制的扩展模式（`SharedExpertParallelMode`）。因此“按 EP 分的只有路由专家”是默认常规放置边界，不是所有实现的硬限制。

接着「苹果」的例子，设共享专家 $S$ 也缩成「乘 1」。这一层 MoE 的输出就是路由部分加共享部分：

| 分支（「苹果」这一层 MoE 的输出，数为示意） | 算式 | 结果 |
| --- | --- | --- |
| 路由部分 | `0.75 × E3(4) + 0.25 × E5(4) = 9 + 5` | `14` |
| 共享部分 | `S(4) = 1 × 4` | `4` |
| 这一层输出 | `路由部分 + 共享部分 = 14 + 4` | **`18`** |

$$y_{\text{MoE}} = \bigl(0.75 \times E_3(4) + 0.25 \times E_5(4)\bigr) + S(4) = 14 + 4 = 18$$

## 双机 16 卡 EP16 三维走读：16 张卡怎样分专家与跨卡派发收回

四张卡的例子已经说明了专家怎样接手一行输入。现在沿用 `dispatch → 本地专家计算 → combine` 流程，把选中的专家分散到两台机器上，看清哪几次传递必须跨机：本节三维算例固定采用**两台 `Atlas A2` 共 16 卡（`2×8`、`EP16`、MC2 通算融合）**——每层有 `288` 个路由专家（`E0–E287`）及 `1` 位由机内 TP8 合切的共享专家；每个 token 选 `top-8`，原始 sigmoid 分数归一化后再乘缩放系数得**组合权重和 `2.5`**（下节另算 `v0.34.0` 单机 4 卡 `Qwen3-30B-A3B` 的 `128` 路由专家、零共享部署）。

### 16 张卡怎样分专家

**rank** 是卡在通信组内的编号。这里 EP rank 与全局 rank 一致：服务器 0 为 `0–7`，服务器 1 为 `8–15`（默认关闭动态负载均衡 EPLB，按连续编号静态放置，`rank r` 持有 `E(18r)…E(18r+17)` 共 **`18` 个完整路由专家**，目的卡号为专家号除以 `18` 向下取整）：

| 服务器 0 的 rank | 常驻路由专家（每卡 18 位） | 服务器 1 的 rank | 常驻路由专家（每卡 18 位） |
| --- | --- | --- | --- |
| 0 | E0–E17 | 8 | E144–E161 |
| 1 | E18–E35 | 9 | E162–E179 |
| 2 | E36–E53 | 10 | E180–E197 |
| 3 | E54–E71 | 11 | E198–E215 |
| 4 | E72–E89 | 12 | E216–E233 |
| 5 | E90–E107 | 13 | E234–E251 |
| 6 | E108–E125 | 14 | E252–E269 |
| 7 | E126–E143 | 15 | E270–E287 |

按下播放即可在三维空间完整跟踪卡 0 上的一行隐藏向量（画面缩为 `4` 通道示意）：先由机内将 `4` 行输入分给各源卡 → router 在卡内选出 `top-8`（权重和 `2.5`）→ 经 `EP16 dispatch` 发往横跨两台机器的持有卡 → 各目的卡用本地 `18` 个专家里的命中项分组计算 → 经 `EP16 combine` 回源卡按权重求和 → 最后经机内 `TP8 All-Gather` 拼回整批并加上机内共享专家输出（也可切到 [Atlas 800T A2 8 卡主板 3D 视角](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2) 观察机内 8 颗 NPU 与后端跨机网口的物理落位）：

```wiki-scene
parallel-mechanism:7
```

## 落到标准部署：Qwen3-30B-A3B 的 EP=4 专家分工

把前面 4 卡 8 专家的示意放大到 `v0.34.0` 标准 MoE 标尺——单机四卡运行的 **`Qwen3-30B-A3B`**（`48` 层全 MoE、`hidden_size = 2048`、`128` 个路由专家、`top-8`、`moe_intermediate_size = 768`、**`0` 个共享专家**，采用 `TP=4 + EP=4, DP=1`；可在 [Atlas 800T A2 3D 主板与显存驻留视图（Qwen3-30B-A3B TP4+EP4）](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2&deploy=eyJ2IjoxLCJtIjoicXdlbjMtMzBiLWEzYiIsImMiOiJhMi02NGciLCJ0cCI6NCwicHAiOjEsImRwIjoxLCJlcCI6MSwiciI6NCwiY2ciOjY0LCJ1IjowLjkyLCJ3IjoxNC4yMzYsImt2Ijo0Mi40OTUsInJ0Ijo0LjI1MSwib29tIjoiZml0cyIsIm1uIjoiUXdlbi9Rd2VuMy0zMEItQTNCIiwicHIiOiJiZjE2IiwibWwiOjQwOTYwfQ) 直观查看四张卡的权重与 KV 缓存布局）。`128` 个路由专家按编号连续均分到 4 张卡：`rank 0` 持 `E0–E31`，`rank 1` 持 `E32–E63`，`rank 2` 持 `E64–E95`，`rank 3` 持 `E96–E127`（专家号 $e \div 32$ 向下取整即持有卡）。

下图以 `rank 0` 上单个 token 的 `top-8` 选中 `rank 0` 本地 `2` 个专家、`rank 1` 与 `rank 3` 各 `3` 个专家为示意——`rank 2` 不持有本次选中的任何目标专家，对该 token 承担 **0 份本地专家计算**。阅读时注意区分逻辑归属与底层通信路线：

- **按目的地派发路径（如满足门槛的通算融合 `MC2` 或点对点 `ALLTOALL`）**：只向持有目标专家的卡发副本，`rank 2` 收到 `0` 份跨卡载荷，算完再送回源卡加权。
- **Atlas A2 默认 `ALLGATHER` 路径（A2 无低秩微调 LoRA 时要求 `EP ≥ 16` 才进 `MC2`，故四卡 `EP=4` 选中名为 `ALLGATHER` 的路径）**：在**关闭 MoE 序列并行**时，`prepare_finalize.py` 中的跨 DP 收集（`all_gather`）与跨 DP 回切（`reduce_scatter`）均以 **`dp_size > 1` 为触发条件**——本例 `DP = 1`，4 张 TP 卡进层前本就持有同一份完整批次输入，**不会执行四卡全收集或跨 DP 回切**，各卡直接在本地筛出命中本卡 `32` 个专家的行计算，末尾经一次机内 `TP=4 All-Reduce` 合并部分和（`rank 2` 本地专家贡献为 `0`，但仍作为组员参加末尾归约）；开启 MoE 序列并行后的接法见[序列并行](sequence-parallel.md#vllm-ascend-里的-sp-是怎样接进去的)。

```wiki-diagram
file: expert-parallel-assign-qwen3
```

| 阶段（`Qwen3-30B-A3B`，`EP=4, DP=1` 每卡视角） | 张量形状与专家归属 | 按目的地派发 vs A2 `DP=1` `ALLGATHER` 动作 |
| --- | --- | --- |
| **1. Router 选专家** | `[T, 2048] → [T, 128]`，Softmax 选 `top-8` 并重归一化（权重和严格为 **`1.0`**） | 卡内完成，无通信 |
| **2. 输入准备 / 派发** | `rank 0..3` 依次持 `E0–E31`、`E32–E63`、`E64–E95`、`E96–E127` | 按目的地派发：跨 `EP=4` 发往持有卡；A2 `DP=1`（关 SP）：复用 TP 同批输入，跳过 `DP > 1` 收集，本地筛本卡专家行 |
| **3. 本地专家计算** | 每卡常驻 **`32` 个完整专家**，执行门控前馈 SwiGLU `2048 → 768 → 2048`（单个专家 `BF16` 占 `9 MiB`，`W8A8` 8 位整数量化占 `4.5 MiB`） | 卡内分组矩阵乘，无共享专家分支 |
| **4. 结果归并 / 收尾** | 按 `top-8` 归一化权重加权求和，恢复本层输出 `[T, 2048]` | 按目的地派发：跨 `EP=4` 送回源卡相加；A2 `DP=1`（关 SP）：跳过 `DP > 1` 回切，经 `TP=4 All-Reduce` 合齐各卡贡献 |

**容量直觉：** `Qwen3-30B-A3B` 全模型 `48` 层 × `128` 专家仅路由专家权重在 `BF16` 下就达 `54.0 GiB`（整模型 `56.87 GiB`），单张 32 GiB 卡装不下。经 `EP=4` 均分后，每卡每层只驻留 `32` 个完整专家：路由专家权重降为 `BF16` `13.5 GiB/卡`，在 `W8A8` 动态量化下仅 `6.75 GiB/卡`（整卡权重约 `7.40 GiB`，单卡明细核对见[显存预算](kv-cache-memory-profiling.md)）。

```wiki-tool
tool: formula-ruler
mode: moe-ep-dispatch
model: qwen3-30b-a3b
title: 随文活体算例标尺 · MoE 专家切分与 Dispatch+Combine 通信
summary: 对照路由专家总数与 top-k 激活率、EP 开启 vs 关闭的单卡专家驻留形态，以及昇腾 MC2/AllGather 选路与派发收回通信量。
```

### 真机实测：Ascend 910B3 上 30B MoE 四卡效率与扩至 EP=8 的并发拐点

在单机八卡 `Ascend 910B3`（`releases/v0.34.0`、`CANN 9.3.0`、`INFO` 干净态）下，以同机统一脚本（`/v1/completions` 平均 `408` 提示词 token、`128` 输出 token）实测 BF16 `Qwen3-30B-A3B` 的四卡 `TP4+EP4`、八卡 `DP2+TP4+EP8`（见 [Atlas 800T A2 3D 八卡驻留视图](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2&deploy=eyJ2IjoxLCJtIjoicXdlbjMtMzBiLWEzYiIsImMiOiJhMi02NGciLCJ0cCI6NCwicHAiOjEsImRwIjoyLCJlcCI6MSwiciI6OCwiY2ciOjY0LCJ1IjowLjg4LCJ3Ijo3LjUyLCJrdiI6NDQuMzMsInJ0Ijo0LjQ0Niwib29tIjoiZml0cyIsIm1uIjoiUXdlbi9Rd2VuMy0zMEItQTNCIiwicHIiOiJiZjE2IiwibWwiOjMyNzY4fQ)）与四卡稠密 `Qwen3-8B TP4`（完整环境指纹与核对摘录见 [昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）。其中 **TTFT** 为客户端实测请求发出至收到首词耗时，**TPOT** 为生成阶段平均单输出词耗时：

```wiki-diagram
file: ep-fig-910b3-moe-vs-dense-and-ep8
```

| 实测拓扑（`Ascend 910B3`，`v0.34.0` / `CANN 9.3.0`，BF16，统一 `408 → 128` tok） | 权重 / 卡 | 可用 KV / 卡（总容量） | 图显存 / 卡 | `c=1` TTFT / TPOT (`ms`) | `c=16` 总吞吐 (`tok/s`) | 单卡效率 (`tok/s/卡`) |
| --- | --- | --- | --- | ---: | ---: | ---: |
| `Qwen3-8B` 稠密 · `TP=4`（`u=0.85`，`FULL_AND_PIECEWISE`） | `3.84 GiB` | `46.28 GiB`（`1,347,968` tokens） | `0.53 GiB` | `97.39` / **`28.00`** | **`508.22`** | **`127.06`** |
| `Qwen3-30B-A3B` · `TP=4+EP=4`（`u=0.88`，`FULL_DECODE_ONLY`） | `14.27 GiB`（`14.2652`） | `37.68 GiB`（`1,646,208` tokens） | `0.48 GiB` | `334.56` / **`35.06`** | **`399.39`** | **`99.85`** |
| `Qwen3-30B-A3B` · `DP=2+TP=4+EP=8`（`u=0.88`，`FULL_DECODE_ONLY`） | **`7.52 GiB`**（`7.5152`） | `44.32–44.33 GiB`（`3,873,024` tokens，双 DP） | `0.54 GiB` | `540.28` / `41.70` | `358.08`（`-10.3%`；**`c=32` 达 `528.81`**） | `44.76`（**`c=32` 达 `66.10`**） |

1. **为什么 `30.5B` 总参的 MoE 在同四卡下能紧咬 `8B` 稠密延迟？** 单卡装不下的 `Qwen3-30B-A3B`（整模 `BF16` `56.87 GiB`）每次前向仅激活 `128` 个路由专家中的 `8` 个（激活参数约 `3.3B`，低于稠密 `8.2B`，但层数从 `36` 层增至 `48` 层且含路由分组开销）。在 `CANN 9.3.0` 消除早期历史快照中的整池 KV `Slice` 混杂项后，四卡 `TP=4+EP=4` 以 **`3.73×` 总参数量**跑出 `c=1 TPOT = 35.06 ms`、`c=16` 总吞吐 **`399.39 tok/s`**（`99.85 tok/s/卡`），达到四卡稠密 `Qwen3-8B TP=4`（`508.22 tok/s` / `28.00 ms`）吞吐的 `78.6%`，并因 GQA KV 头更少（4 头切至每卡 1 头）在每卡 `37.68 GiB` KV 池内反比 `8B`（`46.28 GiB`）多容纳 `+22.1%` 词位（`1,646,208` vs `1,347,968`）。
2. **扩至八卡 `DP=2+TP=4+EP=8` 的显存收益精确兑现，但形成单一 8 卡故障域。** `Qwen3-30B-A3B` 全部 `48` 层 × `128` 个路由专家的 BF16 权重严格等于 `54.000 GiB`；从 `EP=4` 扩到 `EP=8` 后，每卡常驻专家由 `32` 个精确减半至 `16` 个，**路由专家权重**从 `13.500 GiB` 精确减半至 `6.750 GiB`，叠加恒定的非专家权重 `0.7652 GiB/卡` 后单卡总权重由 `14.2652` 降至 `7.5152 GiB`（实降 **`47.32%`**，图显存仅 `0.54 GiB`），双 DP 引擎合计将 KV 容量扩至 **`3,873,024 tokens`**（每 DP `1,936,512 tokens`，较四卡提升 **`2.35×`**）。**注意拓扑边界**：此时每个 DP 组仅持有 `64/128` 个路由专家，**绝不是独立的完整模型副本**——两组经跨组 EP 锁在同一个 **8 卡单故障域**内，任一卡故障都会拖垮全部 8 卡（对比启 2 组独立 `TP4+EP4` 实例可天然故障隔离）：

$$W_{\text{EP8, card}} = \frac{48 \times 128 \times 3 \times 2048 \times 768 \times 2\text{ B}}{8} + 0.7652\text{ GiB} = 6.750\text{ GiB} + 0.7652\text{ GiB} = 7.5152\text{ GiB}$$

3. **为何 `c≤16` 吞吐暂降 `-10.3%`，而推至八卡 `c=32` 达 `528.81 tok/s`？** ① 在 `v0.34.0` Atlas A2 策略 `CAPACITY_AND_EXPERT_DENSITY`（无 LoRA、未启用融合）下，进入 `MC2` 要求 `ep_world_size >= 16`，故 `EP=4` 与 `EP=8` 均选中 `ALLGATHER`，且 `dp_size > 1` 仅在八卡双 DP 组触发每层跨 DP `all_gather + reduce_scatter`；② `c=1` 单请求落在 `DP0` 时，空闲 `DP1` 仍须跑 `execute_dummy_batch` 陪跑（与跨 DP 通信、机内高速互联 HCCS 及容器内 `global-slice` 绑核回退共同构成 `+6.64 ms` `TPOT` 增量）；③ `c=16` 均分双 DP 后每组仅 `8` 个并发，批度减半使总吞吐暂由 `399.39` 降至 `358.08 tok/s`（`-10.3%`）；④ 将八卡总并发推升至 **`c=32`**（恢复每个 DP 组与四卡 `c=16` 相同的 `16` 并发）后，整机吞吐升至 **`528.81 tok/s`**（较四卡 `c=16` 高 **`+32.4%`**，`TPOT = 49.40 ms`，单卡效率 `66.10 tok/s/卡`；四卡同 `c=32` 本次未单列采集）。

## 昇腾 MoE 通信选路：MC2、AllGather 与四族硬件策略

### MC2 还是 AllGather

前面[两种搬法](#两种搬法按目的地发还是先全收齐)在昇腾 `vllm-ascend` 上有明确的路径名：**MC2** 是昇腾把派发、专家计算与收回流水协同的通算融合路径（按目的卡发送）；**AllGather** 是先收集两组完整输入、各卡本地筛出命中自己专家的行计算、再经归约分散切回的路径（注意该路径名不带连字符，而集合通信原语写作 **All-Gather**）。此外还有把派发、分组矩阵乘与收回进一步合一的全融合算子 **FUSED_MC2**（含昇腾超级专家算子 MegaMoE），以及通用点对点全交换 **ALLTOALL**。

在 `v0.34.0` 中，`select_moe_comm_method` 按两步为当前前向自动选路：

1. **两道全局前置门**：未开启 EP 或 `ep_world == 1` 直接返回 `ALLGATHER`；开启低秩微调 `LoRA + EP` 强制走 `ALLTOALL`（融合算子不支持挂载 LoRA 旁路）。
2. **四族硬件策略与动态容量 `mc2_tokens_capacity`**：通过前置门后，按 `HardwareProfile.moe_comm_policy` 分派到四族芯片各自的选路器，并与启动时 `set_mc2_tokens_capacity` 算出的动态门槛比较（门槛由 `enable_prefill_mc2` / MegaMoE、考虑 PCP 的调度宽度、过滤独立草稿图后的目标图档或 `max_num_reqs × uniform_decode_query_len` 按 `TP` 向上取整限幅得出；普通 MC2 每卡上限 `512`，MegaMoE 每卡上限 `16384`）：
   - **Atlas A2（910B）**：先看 `use_cann_megamoe`，或 `enable_fused_mc2=1` 且 `EP ≤ 32`。满足其一就走 `FUSED_MC2`。其余情况再查密度与容量——同时满足**每卡专家数 $\le 24$、EP 规模 $\ge 16$、两组对齐后的最大 token 数 $\le$ 动态容量门槛**才走 `MC2`，任一不满足（如单机 `EP=8` 不满 16 卡，或混入长提示词超门槛）统一回退 `ALLGATHER`。
   - **Atlas A3（双裸片 Die）**：优先 `FUSED_MC2`（MegaMoE 激活，或 `enable_fused_mc2=1` 且 `EP ≤ 32`），其次容内走 `MC2`，超门槛回退 `ALLTOALL`。
   - **300I DUO（310P）**：独立兼容栈，恒走 `ALLGATHER`。
   - **昇腾 950（A5）**：MegaMoE 就绪走 `FUSED_MC2`，容内且多卡走 `MC2`，超门槛按扣除 PP 因子后的 EP 规模是否 $\le \text{top\_k}$ 在 `ALLGATHER` 与 `ALLTOALL` 之间切换。

```wiki-diagram
file: ep-fig-four-hw-dispatch
```

把两条最常见的 A2 跨机路径放在一起对照——在**非序列并行（关 SP）、`PCP = 1`、机内 `TP > 1` 且共享专家按 TP 分片、同时存在跨组 `DP > 1`** 的常规布局下，两条路径每层同样触发 **`4` 次集合通信**（若改开 SP、关闭共享专家或 `DP = 1`，实际次数随分支增减），只是搬运的内容与归约时机截然不同：

| 对比维度 | 按目的卡派发（`MC2` 路径） | 先全收齐再过滤（`AllGather` 路径） |
| --- | --- | --- |
| **输入怎样送到专家** | 先按 TP 切分源行，再按选中专家经 EP `dispatch` 发送（W8A8 动态量化路径传 INT8 向量 + 缩放系数） | 非 SP 下跨机同槽 DP 通信组做两次 `All-Gather`，收集两组完整 BF16 隐藏向量与 FP32 router 分数（开启 SP 且 W8A8 时才按 INT8 + 缩放收集） |
| **结果怎样收齐** | EP `combine` 回源卡加权，机内 TP `All-Gather` 拼回行；共享专家单独一次 TP `All-Reduce` | 卡内本地算完后经 DP `Reduce-Scatter` 切回本组，叠加共享部分和一起做一次 TP `All-Reduce` |
| **每层集合通信次数（含共享专家）** | `4` 次（EP dispatch、EP combine、TP All-Gather、共享 TP All-Reduce） | `4` 次（2 次 DP All-Gather、1 次 DP Reduce-Scatter、1 次合并 TP All-Reduce） |
| **通信量取决于什么** | 有效 token–expert 对数、路由目的地分布与补齐宽度 | 两组对齐补齐后的完整宽度（即使一组空闲陪跑，宽度也被忙组拉齐） |

> 若要对照双机 `GLM-5.3-Flash` 历史绑定案例（历史双机绑定快照）中固定 `128` 门槛推导、单请求 `R1` 三阶段重组（`combine → finalize All-Gather → 共享 All-Reduce`）、单机 `EP8` 失去 `MC2` 资格，以及场景 `M` 混入 `6,000`-token 预填充后载荷从 `<= 55.1 MiB` 跃升至 `6.09 GiB`（`113` 倍）的逐项核对，请参阅 [GLM 双机并行与通信分册](glm-5-3-flash-parallel-comm.md#跨机-ep16-专家分置mc2-与-allgather-选路场景-m-整批账与-eplb)。

## 怎么开、会报什么错与何时别扩 EP

### 启动配方与关联参数

在昇腾单机上启动 `Qwen3-30B-A3B` 专家并行的两套最小配方如下（各自独立，复制即可运行）：

1. **单机四卡（`TP=4, EP=4`）**：推荐起步形态，兼顾单卡效率与独立故障域：

```bash
vllm serve Qwen/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --gpu-memory-utilization 0.88
```

2. **单机八卡（`DP=2, TP=4, EP=8`）**：用于换取 `3.87M` 长上下文 KV 池或 `c≥32` 高并发场景（注意 8 卡同属单一故障域）：

```bash
vllm serve Qwen/Qwen3-30B-A3B \
  --data-parallel-size 2 \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --gpu-memory-utilization 0.88
```

- **入口与派生规则**：`enable_expert_parallel` 是启动级布尔开关，默认 `False`（CLI 用 `--enable-expert-parallel` / `-ep`，关闭用 `--no-enable-expert-parallel`）。EP 规模由 `DP × TP`（开预填充上下文并行时再乘 `PCP`）自动派生，没有单独的 `--ep-size` 参数；启用后路由专家内部 `tp_size` 设为 `1`，机内 TP 通信组仍供注意力与共享专家使用。
- **关联控制参数**：`expert_placement_strategy` 默认 `linear`（连续编号放置）；`enable_prefill_mc2` 默认 `False`；[`enable_fused_mc2`](../params/enable-fused-mc2-782bf6f2bf48.md) 默认 `0`（`v0.34.0` 支持 `0/1/2/3`，其中 `3` 融合共享专家，仅限 A3 INT8 或 A5 MXFP，拒绝潜维 MoE，普通 MC2 由选路器自动命中，不要求置 `1`）；[`multistream_overlap_shared_expert`](../params/multistream-overlap-shared-expert-8d7558953faf.md) 默认 `False`（与 `enable_fused_mc2=1` 同开会告警并自动置回 `False`）；`enable_eplb` 默认关闭、零冗余（可选动态或静态放置，见 [`eplb_config.mode`](../params/mode-11ac6282423a.md)、[`eplb_config.expert_placement_path`](../params/expert-placement-path-0a04e2307bf9.md) 与单卡卸载 [`expert_offload_config`](../params/expert-offload-config-5bf72137ecdd.md)）。
- **参数校验与执行选择分开**：只有一张卡参与 MoE 时 `use_ep=False`；非 MoE 模型开启 EP 在更早的 `ModelConfig` 校验阶段即报错；平台层按 `HardwareProfile.default_worker_cls` 选 worker，MoE 硬件通信由 `select_moe_comm_method` 路由（未启用 FlashComm 时，`ascend_config.py` 仅将上游 `all2all_backend` 设为 `"flashinfer_all2allv"` 以关闭序列并行）。

### 常见报错与回退识别

| 报错或现象 | 触发条件 | 先核对什么 |
| --- | --- | --- |
| `Number of experts in the model must be greater than 0 when expert parallelism is enabled.` | 非 MoE 模型开启 EP | 关闭 `--enable-expert-parallel`；不能指望通信选路器绕过启动检查 |
| `Number of global experts mismatch (excluding redundancy)` | 量化路径看到的 router 列数与模型逻辑专家数不匹配 | 核对模型 `config.json`、router 权重与量化描述文件 |
| `expert_map is required for MC2 token dispatch.` | MC2 派发入口收到的专家映射为空 | 检查 EP 初始化与 prepare 阶段是否正确生成映射表 |
| `PTA and CANN version is too old to support mc2 hierarchy comm...` | 开启分层通信但 `torch_npu` 缺少 `dispatch_v2` 接口 | 核对 `torch_npu` 与 `CANN` 配套版本 |
| `EP=8` 或超门槛未进 `MC2` | A2 规模/密度/容量未满足 `CAPACITY_AND_EXPERT_DENSITY` | 属正常回退 `ALLGATHER`（A3/A5 超容按策略回退 `ALLTOALL`/`ALLGATHER`），非报错 |

### 运行开销与什么时候别扩 EP

EP 用每卡常驻 $1/N$ 完整专家换来更大的单卡 KV 空间与分组矩阵乘效率，代价是每层跨卡派发/收回通信、重排缓冲、热点专家拖慢同步屏障、`DP > 1` 下的空闲组陪跑，以及跨组耦合带来的**更大单故障域**。对于四卡已装下的模型（如 `Qwen3-30B-A3B`），在 910B3 `v0.34.0` 真机实测中扩至八卡 `DP=2+TP=4+EP=8` 把路由专家权重减半并解锁 `3.87M` KV 容量：当并发 `c≤16` 时因未达 A2 `MC2` 门槛触发跨 DP `ALLGATHER + ReduceScatter` 与双 DP 批度稀释，总吞吐暂由 `399.39` 降至 `358.08 tok/s`（`-10.3%`）；推升至 `c=32`（每 DP 满载 16 并发）后总吞吐达 **`528.81 tok/s`**（`+32.4%`，单卡效率 `66.10` 对四卡 `99.85 tok/s/卡`）。若四卡 `1.65M` KV 容量已够用，基于单套 `TP=4+EP=4` 实测吞吐与故障域隔离架构外推（非双实例同机并发实测），优先采用 **2 套独立 `TP=4+EP=4` 副本**配合外层网关负载均衡，比拉成单一 `DP=2+TP=4+EP=8` 故障域更省跨组通信且天然故障隔离。

## 多卡 EP 边界与常见误区核对

上线多卡 MoE 专家并行前，先逐项核对以下最常见的概念误区与工程门禁：

| 常见误区 / 生产风险 | 真实机制与触发边界 | 工程排查与处置 |
|---|---|---|
| **把 `routed experts` 当成当前 token 选中的那几个专家** | 错。`routed experts`（路由专家）指整池可供 router 挑选的候选专家全集（如 `Qwen3-30B-A3B` 的 `128` 个）；单个 token 本次挑出的 `top-k` 只是子集 | 算常驻显存按全池专家数算，算单步计算量才按 `top-k` 激活数算 |
| **把 `DP=2+TP=4+EP=8` 里的单个 DP 组当成完整模型副本** | 错。跨组 EP 下每个 DP 组仅持全模型一半路由专家（`64/128`），两组锁在同一个 **8 卡单故障域**里且空闲组每步须陪跑，不能像独立副本那样单组容灾 | 追求吞吐翻倍与故障隔离且四卡已装下时，优先部署 2 套独立 `TP4+EP4` 实例而非拉成单 `EP8` 域 |
| **以为开 EP 就会自动负载均衡，或以为开 MC2 就是开 EPLB** | EP 只决定专家静态归属，MC2 只决定通信搬运方式，**EPLB**（专家并行负载均衡）才按热度重排或增配副本；默认均关闭 | 查日志 `Dynamic EPLB is ...` 与 `The number of redundant experts is ...` 确认真实状态 |
| **以为 EP 需要额外准备一批卡，或会和 TP 把路由专家越切越碎** | EP 复用同一批卡：开启后 `ep_size` 由 `DP × TP` 拍平得出（无独立 `--ep-size` 参数），路由专家内部 `tp_size = 1` 完整计算，仅共享专家继续走机内 TP | 只在 `--enable-expert-parallel` 关闭时，专家矩阵才会按 `DP × TP` 展平切片 |
| **以为在 Atlas A2 上把四卡扩到八卡 `EP=8` 就能进 `MC2` 或低并发吞吐必涨** | A2 无 LoRA 下进 `MC2` 须 `EP ≥ 16` 且每卡专家 $\le 24$；`EP=8` 仍走 `ALLGATHER` 且 `DP=2` 触发跨 DP 同步与低并发批度稀释（910B3 `c=16` 由 `399.39` 暂降至 `358.08 tok/s`，八卡 `c=32` 恢复每 DP 16 并发后升至 `528.81 tok/s`） | 确认四卡 KV 容量见底或业务并发足以喂饱双 DP 池再扩八卡；单机 `EP=8` 勿按 `MC2` 预期 |
| **以为一有预填充就会退回 `AllGather`，或以为只要开 EP 就必走 `MC2`** | 选路按硬件策略与动态容量 `mc2_tokens_capacity` 判定：短提示词仍在门槛内仍走 `MC2`；310P 恒走 `ALLGATHER`；挂载 `LoRA + EP` 强制走 `ALLTOALL` | 核对芯片族与启动期计算出的 `mc2_tokens_capacity`，不把单机/历史数值当成全站常数 |
| **看到配置里出现 GPU 后端名（DeepEP / FlashInfer）误以为 NPU 在跑 GPU 核** | 上游 `--all2all-backend`（如 `deepep_low_latency` / `flashinfer_nvlink_*`）面向 GPU/NVLink 环境；昇腾 `v0.34.0` 按 `HardwareProfile` 走原生 `MC2 / FUSED_MC2 / ALLGATHER / ALLTOALL` | 勿直接照抄上游 GPU EP 教程的 `--all2all-backend` 参数到昇腾环境 |

## 对照源码

### 源码位置

上游定义并行组与默认后端，昇腾插件按硬件能力选择实际通信路径。

- **上游 `vllm` 开关、校验、并行配置与陪跑**：`enable_expert_parallel` 与 `all2all_backend` 见 `vllm/config/parallel.py` [C1]；非 MoE 校验见 `vllm/config/model.py` [C2]；`FusedMoEParallelConfig` 见 `fused_moe/config.py` [C3]；跨 DP 空闲组 `execute_dummy_batch` 陪跑见 `vllm/v1/engine/core.py` [C4]；上游 EP 部署指南见 `expert_parallel_deployment.md` [S9]。
- **昇腾 `vllm-ascend` 四族选路、配置与派发收回**：`HardwareProfile.moe_comm_policy` 四族策略见 `hardware_profile.py` [C5]；`set_mc2_tokens_capacity` 与 `select_moe_comm_method` 见 `ascend_forward_context.py` [C6]；`enable_fused_mc2` / `multistream_overlap_shared_expert` 配置校验见 `ascend_config.py` [C7]；MC2 派发收回与 `expert_map` 校验见 `token_dispatcher.py` [C8]。 共享专家融合限制见 [C11]，动静态 EPLB 配置见 [C12]。
- **真机实测与推导/示意口径**：`Ascend 910B3`（`v0.34.0` / `CANN 9.3.0`）下 `Qwen3-8B TP=4`（`46.28 GiB` KV、`0.53 GiB` 图显存、`28.00 ms` TPOT、`508.22 tok/s`）与 `Qwen3-30B-A3B` `TP4+EP4`（`14.27 GiB` 权重、`37.68 GiB` KV、`0.48 GiB` 图、`35.06 ms` TPOT、`399.39 tok/s`）对比 `DP2+TP4+EP8`（`7.52 GiB` 权重、`44.33 GiB` KV、`0.54 GiB` 图、`41.70 ms` TPOT、`c=16` `358.08 tok/s` 及 `c=32` `528.81 tok/s`）见实测快照 [M10]；`60 GiB / 15 GiB`、`512 KiB / 20 MiB` 与 `Qwen3-30B-A3B` 权重折算由形状与精度静态推算 [D]；`4` 卡 `8` 专家手算、6 格等待时间轴与双机 16 卡 `EP16` 三维动画（`18` 专家/卡、`top-8`、权重和 `2.5`）为教学示意设定 [A]。
- **待核项**：`Qwen3-30B-A3B` 在 `Ascend 910B3` 上双实例独立 `2 × (TP4+EP4)` 同机并发压测对照、逐卡热点峰均比及跨 DP `ALLGATHER` 逐层 HCCL 实际字节轨迹尚待专项采集补齐 [I]。
