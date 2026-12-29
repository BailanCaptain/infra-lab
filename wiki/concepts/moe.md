---
id: moe
title: MoE：一层里放很多专家，每个 token 只用几个
type: concept
legacyAnchors:
  落到-glm-双机45-层里-42-层是-moe: 偏置路由分组选择与共享专家变体
  复杂异构实战对照: 偏置路由分组选择与共享专家变体
  复杂异构实战对照同样选-8-个专家谁决定最后的权重: 偏置路由分组选择与共享专家变体
  偏置路由与双支-moe同样选-8-个专家谁决定最后的权重: 偏置路由分组选择与共享专家变体
  共享专家按-tp8-切走融合算子: 偏置路由分组选择与共享专家变体
  常见误解: 路由器校验与模块化交接边界核对
  生产边界与防坑速查表: 路由器校验与模块化交接边界核对
summary: >-
  混合专家模型（MoE）把一层里的前馈计算分给多个专家。以 Qwen3-30B-A3B 为例，路由器为每个词元给 128 个候选专家打分，只运行选中的 8 个，再按权重合并结果。增加候选数会增加参数和打分开销。
aliases:
  - MoE
  - 混合专家
  - Mixture of Experts
  - 专家
  - expert
  - 路由器
  - router
  - 门控
  - gate
  - 路由结果
  - routed expert
  - 共享专家
  - shared expert
  - top-k
  - top-8
  - 稀疏激活
  - 组合权重
  - 负载不均
  - aux loss
  - 辅助损失
  - e_score_correction_bias
  - noaux_tc
  - routed_scaling_factor
chapters:
  - '06'
order: 80
sources:
  - 'https://arxiv.org/html/1701.06538v1'
  - 'https://arxiv.org/html/2412.19437v2'
  - 'https://huggingface.co/Qwen/Qwen3-30B-A3B/raw/main/config.json'
  - 'vllm@62d4bc3c:docs/design/fused_moe_modular_kernel.md#L1-L245'
  - 'vllm@62d4bc3c:docs/design/moe_kernel_features.md#L1-L114'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen3_moe.py#L133-L242'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/modular_kernel.py#L90-L140'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/modular_kernel.py#L240-L395'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/modular_kernel.py#L1180-L1381'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/modular_kernel.py#L1483-L1550'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/modular_kernel.py#L1759-L1791'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/prepare_finalize/deepep_ht.py#L103-L104'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/prepare_finalize/deepep_ht.py#L216-L344'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/prepare_finalize/deepep_ll.py#L143-L144'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/prepare_finalize/deepep_ll.py#L238-L335'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/experts/fused_batched_moe.py#L1019-L1039'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/unquantized_fused_moe_method.py#L159-L211'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/oracle/unquantized.py#L49-L164'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/oracle/unquantized.py#L203-L321'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/fused_moe/topk_weight_and_reduce.py#L10-L76'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/router/fused_topk_router.py#L86-L335'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/router/grouped_topk_router.py#L79-L126'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/router/router_factory.py#L9-L113'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/shared_experts.py#L80-L161'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L414-L467'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/shared_experts.py#L1318-L1347'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: mlp-residual-norm
    kind: builds-on
    note: 专家内部就是一个门控前馈网络；MoE 在它之外加了选择和加权合并
contradicts: []
updated: "2026-12-28"
origin: gap
---

## MoE 是什么？

先看它换掉的是什么（可在[模型探索 3D 第 12 步：Qwen3-30B-A3B 128 选 8 MoE](#/model?variant=30b-a3b&view=play&step=12)里与标准稠密层结构同屏对照）。模型由几十层堆成，每个 [token](token.md)（文本切出的小片段）在每层都维护一条**隐藏向量**，记着该位置截至当前的上下文信息（见[层与隐藏表示](layers-and-hidden.md)）。一层内对它做两件事：先用 [Attention](attention-qkv.md)（注意力）让各位置互相读信息，再过**前馈网络**（**FFN / MLP**，Feed-Forward Network / 多层感知机），用几次[矩阵乘](matmul-and-weights.md)把这排数先拓宽再缩回原宽（见[前馈网络](mlp-residual-norm.md#前馈网络怎样变换一个位置的特征)）。普通稠密模型每层只有一个前馈网络，每个 token 都要把它完整算一遍；而 **MoE（Mixture of Experts，混合专家）**把这单个前馈网络换成一池各自独立的前馈网络（称为 **expert，专家**），再配一个路由器（**router**）为每个 token 只挑选其中 `k` 个路由专家计算，最后把选中专家的输出按组合权重合起来。

每个专家本身也是一个门控前馈网络；细粒度 MoE（如 `Qwen3-30B-A3B`）常把单个专家做得比稠密前馈网络窄、数量更多，但专家较小并不是 MoE 的定义。每层配套的 **router（路由器）**是一个轻量线性打分网络，给当前 token 对每个专家打一个分，再按模型的选择规则交给其中几个。本文的 top-k 路由每次选固定的 `k` 个；最标准的路径是全池 Softmax 后直接取前 `k` 个并重归一化，部分异构变体还会额外加入校正偏置、分组选择与共享专家（后文专门对照）。这有点像医院分诊：每个病人只挂最对口的一两个科室，不必把全院医生都看一遍；不同的是，专家各管什么不是人预先划分的，而是在训练中自己分化出来的。

举一个示意例子：一层有 `6` 个专家、`k = 2`。「我吃了苹果」切成「我」「吃」「了」「苹果」4 个 token（为便于阅读，一词算一个），每个 token 在这一层各选各的：「苹果」交给专家 2 和 4，「吃」交给专家 2 和 5。下图跟着「苹果」走一遍：

```wiki-diagram
file: moe-intuition
```

图里有三件事值得记住。第一，本页采用权重常驻部署：发给专家的是这个 token 的隐藏向量，专家权重留在所在设备上。第二，没被这个 token 选中的专家不为它计算，但仍可能服务同批的其他 token，参数也仍占着显存。第三，出口把几个专家的输出**按权重相加**，这一层保持相同的隐藏宽度，后续层无需因专家数改变输入形状。同一个 token 进入下一层 MoE 时，那一层有自己的 router 和自己的一池专家，要重新打分选人。

这一池要经过 router 打分、才有机会被选中的专家叫**路由专家**（routed expert），图里就是全部 `6` 个候选（在 `Qwen3-30B-A3B` 中则是每层全部 `128` 个候选）：**它指整个可供挑选的集合，不是某个 token 这一次选中的那 2 个或 8 个子集**。像 `Qwen3-30B-A3B` 这样的纯路由稀疏 MoE 只设路由专家（配置中未设共享专家，即无 `shared_expert_intermediate_size`）；另一些模型（如 DeepSeek-V3 与 GLM-5.3-Flash）还会额外配**共享专家**（shared expert，不经 router 竞争、所有 token 都要经过的固定前馈分支），在后文[偏置路由、分组选择与共享专家变体](#偏置路由分组选择与共享专家变体)展开。

## 为什么需要 MoE，代价在哪？

**MoE 用条件计算扩大参数容量：单个专家结构不变时，增加专家数会拉大总参数，而每个 token 的专家矩阵乘仍只涉及选中的 `k` 个。** 一层里放得下很多专家参数，而一个 token 只计算其中一部分专家，这叫**稀疏激活**（注意这不表示知识量由参数数目单独决定，也不表示 router 打分与跨卡通信没有成本）。

用示意数算一下。设每个专家是一个「`4 → 8 → 4`」的小门控前馈网络（**SwiGLU**，见[前馈网络](mlp-residual-norm.md#门控-mlpswiglu)），由三片各 `32` 个数的权重矩阵组成：两片 `4 × 8`（`gate` 和 `up`）把 `4` 个数扩到 `8` 个，一片 `8 × 4`（`down`）再缩回 `4` 个，单专家共 `3 × 4 × 8 = 96` 个参数；每个 token 选 `2` 个专家。仅比较专家矩阵乘（每用到一个权重元素约对应一次乘加，按乘和加各计 1 次 **FLOP** 浮点运算则约 `2×` 元素数，未计激活与 router 开销）：

| 这一层的做法 | 这一层的参数 | 一个 token 乘到的参数 | 占比 |
| --- | --- | --- | --- |
| `6` 个专家，每个 token 选 `2` 个 | `6 × 96 = 576` | `2 × 96 = 192` | `1/3` |
| `60` 个专家，每个 token 选 `2` 个 | `60 × 96 = 5,760` | `2 × 96 = 192` | `1/30 ≈ 3.3%` |
| 参数一样多的稠密前馈网络 | `5,760` | `5,760` | 全部 |

专家从 `6` 个加到 `60` 个，这一层的参数涨了 `10` 倍，一个 token 的矩阵乘法量却没变，仍是 `2` 个专家那么多；参数一样多的稠密网络，每个 token 要多乘 `30` 倍。`Qwen3-30B-A3B` 一层的真实核算见[下文标准模型核算](#放到标准模型qwen3-30b-a3b-的-128-选-8-与全层纯稀疏-moe)。

省下计算不等于免费，代价有三样：

1. **总权重容量没有随激活比例缩小。** 没被选中省掉的只是本次矩阵乘，常驻部署仍会把所有专家权重放进加速卡高带宽显存（HBM）；擅自删减冷门专家或修改推理期 `k` 值都会改变模型数学输出，不再是同一个模型。一张卡装不下时，就把专家整份分到多张卡上，token 选中的专家在哪张卡就把它发去哪张卡算，这叫**专家并行**（**EP**，Expert Parallel，详见[专家并行](expert-parallel.md)）。
2. **多了一步 router，还多了跨卡派发与回收通信。** 打分本身很小，但选中专家落在远端卡时，必须把隐藏向量发过去算完再收回来，每层额外引入派发（dispatch）与回收（combine）通信开销。
3. **负载不均。** 选谁由输入内容动态决定，热门专家会聚满 token；当各卡在回收同步点互相等待时，最慢的那张卡会拖长整层关键路径（机制见[下文批内负载分析](#一批-token-怎样落到专家上负载为什么会不均)）。

路由器为输入选择专家，专家并行则安排专家驻留的设备和收发搬运。因此，专家数量在各卡均分并不代表各卡实算任务一样多；上表的专家矩阵乘比例也不能直接当作端到端加速比。

## MoE 怎么算？跟着一个 token 走一遍

**标准 Softmax Top-k 重归一路由（`Qwen3-30B-A3B` 采用）按下图分五步完成：router 先给全池专家打分并转为概率，挑出前 `k` 个后将入选概率重归一化，最后把选中专家的输出按权重相加。** 重归一化（`norm_topk_prob = true`）使入选专家的组合权重在数学上和为 `1`；router 分数既**决定选谁**，也决定**按什么组合权重合并**。

下面取选出专家 2、3 的单个 token（即后文批示例里的「了」，隐藏向量缩成 `4` 维，数均为教学演示所编，算法与 `Qwen3-30B-A3B` 的 `128` 选 `8` 完全一致）走一遍 `6` 选 `2` 标准路径：

```wiki-diagram
file: moe-router-calc-qwen3
```

**① router 打分。** router 是一个「隐藏宽度 → 专家个数」的线性层（本例为 `4 × 6` 权重矩阵，每一列对应一个专家），在 FP32（32 位单精度浮点）下用隐藏向量与每列做点积，算出 `6` 个原始分数 $z = [0,\; 2,\; 1,\; 0,\; -1,\; 0]$。

**② 全池 Softmax 转概率。** 对这 `6` 个数一起做 Softmax（$p_j = e^{z_j} / \sum_m e^{z_m}$），未经舍入的全池概率之和为 `1`，保留两位小数后记作 $p \approx [0.07,\; 0.55,\; 0.20,\; 0.07,\; 0.03,\; 0.07]$（逐项舍入显示和为 `0.99`）。标准路径不加路由校正偏置 $b$，直接用 $p$ 排序。

**③ 挑出 Top-k。** $k = 2$ 时直接选出概率最大的**专家 2**（`0.55`）与**专家 3**（`0.20`），其余 `4` 个专家本轮不参与计算。

**④ Top-k 重归一化（`norm_topk_prob = true`）。** 入选的 `2` 个概率之和为 $0.55 + 0.20 = 0.75$（小于 `1`，因为丢掉了其余 `4` 个专家占去的 `0.25`）。为了保持本层输出尺度稳定，把这两项各自除以 `0.75`，得到组合权重 $[0.73,\; 0.27]$，两项在数学上和为 **`1`**（两位小数下 `0.73 + 0.27 = 1.00`），且不乘额外缩放系数。

**⑤ 加权相加输出（零共享专家）。** 设专家 2 输出 $E_2(x) = [2,\; 0,\; 1,\; -1]$、专家 3 输出 $E_3(x) = [0,\; 1,\; 2,\; 1]$。逐位加权相加（例如第 3 维 $0.73 \times 1 + 0.27 \times 2 = 1.27$），得到最终输出 $[1.46,\; 0.27,\; 1.27,\; -0.46]$，宽度仍为 `4`。因无共享专家，它就是本层 MoE 的全部输出。

| 步骤（标准 Softmax Top-k 路由手算，`6` 选 `2` 示意） | 计算过程 | 结果 |
| --- | --- | --- |
| ① router 打分 $z$ | 隐藏向量与 `6` 列门控权重做点积 | $[0,\; 2,\; 1,\; 0,\; -1,\; 0]$ |
| ② 全池 Softmax 概率 $p$ | $e^{z_j} / \sum_m e^{z_m}$（精确和 $= 1$，两位小数显示和 `0.99`） | $[0.07,\; 0.55,\; 0.20,\; 0.07,\; 0.03,\; 0.07]$ |
| ③ 直接选 Top-2（无偏置 $b$） | 按 $p$ 降序取前 `2` 名 | **专家 2（`0.55`）、专家 3（`0.20`）** |
| ④ Top-2 重归一化（`norm_topk_prob = true`） | $[0.55,\; 0.20] \div 0.75$（无额外缩放） | 组合权重 **$[0.73,\; 0.27]$**（数学上和 $= 1$） |
| ⑤ 加权求和输出（`0` 共享专家） | $0.73 \times E_2(x) + 0.27 \times E_3(x)$ | **$[1.46,\; 0.27,\; 1.27,\; -0.46]$** |

写成通式（$z_j$ 为专家 $j$ 的门控分数，$S$ 为选中的 $k$ 个专家集合）：

$$p_j = \frac{e^{z_j}}{\sum_{m=1}^{N} e^{z_m}}, \qquad S = \text{TopK}_k(p_j), \qquad \alpha_j = \frac{p_j}{\sum_{i \in S} p_i} \quad (j \in S), \qquad y_{\text{MoE}} = \sum_{j \in S} \alpha_j E_j(x)$$

## 放到标准模型：Qwen3-30B-A3B 的 128 选 8 与全层纯稀疏 MoE

六个专家足够算清一次路由选择，却看不出稀疏模型为什么能存下数百亿参数。下面换到 `v0.34.0` 主基线的标准 MoE 标尺 **`Qwen3-30B-A3B`**，沿用上式路由规则放大到真实规模。

**在 `Qwen3-30B-A3B` 上，全部 `48` 层均为纯稀疏 MoE（无前几层稠密 FFN、无共享专家，配置中不含 `shared_expert_intermediate_size`）：隐藏宽度 `H = 2048`，每层设 `128` 个路由专家、单专家中间维 `I_moe = 768`，每个 token 经全量 FP32 Softmax 选出 `top_k = 8` 个并重归一（`norm_topk_prob = true`，8 项权重在数学上和为 `1`）。全模型总参数约 `30.5B`，单 token 激活参数约 `3.3B`。**

先用上节同一口径算清 `Qwen3-30B-A3B` 单层与全模型的静态参数规模（仅计路由专家 `gate` / `up` / `down` 三片无偏置矩阵；完整模型分项核算见 [HF 模型目录解剖](hf-model-anatomy.md#完整算账对照qwen3-8b-vs-qwen3-30b-a3b)）：

$$P_{\text{expert}} = 3 \times H \times I_{\text{moe}} = 3 \times 2{,}048 \times 768 = 4{,}718{,}592 \approx 4.72\text{ M}$$

| `Qwen3-30B-A3B` 稀疏 MoE 核算项（`H = 2048`，`I_moe = 768`，48 层纯 MoE） | 算式 | 参数量 / BF16 规模 |
| --- | --- | --- |
| 单个路由专家（`gate` / `up` / `down`） | $3 \times 2{,}048 \times 768$ | **`4,718,592`**（BF16 恰为 **`9.0 MiB`**） |
| 单层 `128` 个路由专家合计 | $128 \times 4{,}718{,}592$ | **`603,979,776`**（约 `604.0 M`，BF16 **`1.125 GiB`**） |
| 单 token 本层激活专家（`top_k = 8`） | $8 \times 4{,}718{,}592$ | **`37,748,736`**（约 `37.75 M`，单层激活占比 **`6.25%` = 1/16**） |
| `48` 层路由专家总计 | $48 \times 603{,}979{,}776$ | 约 **`28.99 B`**（占总参数 `30.5 B` 约 **`95%`**） |
| 全模型总参数 vs 单 token 激活参数 | 官方模型卡口径（含 Attention / 词表 / Router） | 总参约 **`30.5 B`** / 单 token 激活约 **`3.3 B`**（约 **`10.8%`**） |

注意上表里 `8 / 128 = 6.25%` 只描述路由专家矩阵的激活占比，不能拿整模总参数直接乘 `8 / 128` 当成单 token 计算量：注意力、router 与共享专家（若有）都由每个 token 全量参与，而入口词表 Embedding 则是按 token 编号查行，不应把整张词表当成每 token 矩阵乘。三个关键工程特征让 `Qwen3-30B-A3B` 成为理解稀疏 MoE 的最干净标尺：

1. **零共享专家，无双支合并开销**：未配置 `shared_expert_intermediate_size`（0 共享专家），没有独立的共享分支投影与多流重叠路径，路由分支加权求和就是整层前馈输出。
2. **全量 FP32 Softmax + Top-8 重归一**：每层 router 仅 `[2048, 128]`（`262,144` 个参数），全池做 FP32 Softmax 后直接取 Top-8 并除以这 `8` 项之和，使组合权重在数学上和为 `1`（浮点计算受舍入影响）；没有分组选择（`n_group`）也没有额外缩放因子。
3. **小专家、高稀疏度**：单个专家仅 `9.0 MiB`（BF16），单层放 `128` 个却只激活 `8` 个（`1/16`），训练期依靠极小辅助损失系数（`router_aux_loss_coef = 0.001`）约束均衡；推理期跨卡走专家并行（EP）时，仍需配合通信调度与负载均衡机制。

## 一批 token 怎样落到专家上，负载为什么会不均

一个 token 的 top-k 只约束它自己。把一批 token 放在一起看，用到的专家个数通常远多于 `k`。回到刚才 `6` 选 `2` 的手算例，「我吃了苹果」4 个 token 在这一层各选 `2` 个（示意）：

| token | 选中的专家 |
| --- | --- |
| 我 | `1`、`2` |
| 吃 | `2`、`5` |
| 了 | `2`、`3` |
| 苹果 | `2`、`4` |

这 `4` 个 token 产生 `4 × 2 = 8` 个 token–专家配对，涉及 `5` 个不同的专家：专家 2 收到 `4` 个 token，专家 1、3、4、5 各收到 `1` 个，专家 6 一个也没收到。执行时按专家把输入行归拢在一起：专家 2 把 `4` 个 token 的隐藏向量叠成一个 `4` 行的矩阵，批量执行专家内的 `gate`、`up`、`down` 投影和激活，算完再把各行按原 token 的组合权重合并。**所以「每个 token 选 `k` 个」绝不等于「一批只用 `k` 个专家」**；批次增大可覆盖更多专家，但若路由一直集中，也不保证用遍全部专家。

```wiki-diagram
file: moe-batch-load
```

**负载不均就是这么来的：** 逐 token 路由不保证每个专家收到同样多的行。设专家 1–3 放在卡 A、专家 4–6 放在卡 B，这一批里卡 A 要算 `1 + 4 + 1 = 6` 行，卡 B 只算 `1 + 1 + 0 = 2` 行。MoE 层有回收和归约这样的同步点，关键路径上的慢卡会让其他卡干等。若假设每行成本相同且线性、忽略通信和固定开销，卡 B 早算完就得等卡 A；实际矩阵利用率、通信与重叠会改变耗时，不能由行数翻倍直接推出整层时间翻倍。

训练侧有两类办法把负载压平：

- **辅助损失（aux loss）**：在训练目标里额外加一项，惩罚“专家被选到的次数分布太不均”，让模型自己学着摊平。代价是这一项和语言建模目标在拔河，压得太狠会掉效果。
- **校正偏置（correction bias）**：训练时监测负载，过载专家的偏置调低、欠载的调高，不靠它自身增加损失项（DeepSeek-V3 等论文中仍保留很小的序列级辅助损失，因此“用偏置均衡”不等于整个训练完全没有辅助损失）。

要注意的是：**推理时这个偏置是固定不变的权重，只能提供统计上的大致均衡**，不会根据当前批次实时调整。真实线上批次照样会倾斜；在推理期按实测负载动态搬动或复制热点专家的做法叫 **[EPLB](eplb.md)**（Expert Parallelism Load Balancer，专家并行负载均衡）。

## 通信和专家计算之间，交接的行怎样排列？

**同一组“token 找专家”的任务可用不同张量排布交接，通信端与计算端必须遵守同一份数据契约。** 上游模块化 MoE 把流程拆为成对的 `prepare`（准备并派发）→ `experts`（矩阵乘与激活）→ `finalize`（收回并合并）：准备与收尾共享映射句柄，单换专家算子核仍须满足两端约定。

```wiki-diagram
file: moe-fig-router-shared-flow-qwen3
```

对照上图下半区的真实 `24` 格排布（设 $K$ 为隐藏宽、$E$ 为本卡专家数、$M$ 为提交行数、$T$ 为单专家预留上限），两种上游布局的区别与三项资源口径一目了然：

| 交接布局 | 张量形状 | 配套元数据与典型路径 |
|---|---|---|
| `Standard`（紧凑二维行） | `[M, K]` | 附 `topk_ids`、组合权重与全局→本地映射（DeepEP——DeepSeek 开源的 GPU 专家并行通信库的高吞吐路径使用，支持延后输入量化） |
| `BatchedExperts`（按专家预留） | `[E, T, K]` | 另列每专家实际有效行数；$T$ 是预留容量而非负载（DeepEP 低时延路径使用，拒绝延后量化） |

`PaddedStandard` 允许计算端接收 `Standard` 输入。输出缓冲可由 `allocate_fused_expert_output` 提供；要把两批计算交叠起来，还得核对通信端的 `supports_dbo()`。这些能力影响缓冲与时序，不会改变路由选中的专家数。

沿用上节卡 A（持有专家 1–3，隐藏宽缩为 `4`）：在 `Standard` 紧凑布局下，卡 A 收到的是 **`4` 条互异的原始 token 隐藏行**（`[4, 4]`）；进入本卡专家计算展开后，按 `topk_ids` 映射为 **`6` 个本地 `(token, expert)` 配对任务**（专家 1–3 有效负载分别为 `[1, 4, 1]`）。而在 `BatchedExperts` 布局下，若有 `2` 个派发端、每端最多 `4` 行，则每专家预留 $T = 8$ 行，输入容量为 `[3, 8, 4]`（共 `24` 槽：上图 `6` 个实色有效配对格 + `18` 个虚框空槽，BF16 输入区占 $3 \times 8 \times 4 \times 2\text{ B} = \mathbf{192\text{ B}}$，不含权重、缩放、输出与临时工作区）。空槽不代表新增请求也不必为零，而部分生命周期不重叠的临时工作区可复用存储——因此**原始去重 token 行数、展开后的有效 `(token, expert)` 配对负载、预留槽容量与同时存活缓冲是四项独立口径**，绝不能混算。

除了排布与设备/量化/激活/路由全套能力匹配（仅同标 FP8 不足以保证兼容），交接还须锁死三条接口契约：

- **量化时点由两端共同支持**：输入可在派发前、接收后或专家内延后量化；DeepEP 高吞吐支持延后量化，低时延明确拒绝。
- **组合权重只乘一次**：若专家实现已做加权归约，收尾直接跳过；若委托给 `combine`，则仅由回收算子乘一次。且因专家内含非线性，输出加权不能任意改成先缩放输入。
- **异步通信必须显式等待回调**：异步 `prepare` / `finalize` 返回的完成回调必须按契约调用后结果才可读；是否能与共享专家或另一微批重叠取决于后端与调度，不能消除通信载荷。

昇腾用 `select_moe_comm_method` 根据设备和负载选择 `AllGather`、`MC2`、`Fused MC2` 或 `AllToAll`。共享专家与路由专家的量化方式可以不同，核对算子时要分别看两组权重（见 [MoE 通信调度状态机与运行期权重重切分](moe-comm-dispatch.md)）。

## 偏置路由、分组选择与共享专家变体

并非所有 MoE 都采用 `Qwen3-30B-A3B` 的「Softmax + 重归一 + 无偏置 + 零共享专家」单支架构。以 **DeepSeek-V3** 与 **GLM-5.3-Flash** 为代表的双支异构变体，会在同一套“选专家 → 加权合并”框架上叠加三处扩展：

1. **Sigmoid 偏置选人与整体缩放**：改用 `sigmoid` 独立打分（各专家分数之和不再等于 `1`），在选人时加校正偏置 `e_score_correction_bias` 排序，再回到**未加偏置的原始分数**做归一化并乘整体缩放系数 `routed_scaling_factor`（如 `2.5`），因此最终组合权重之和等于缩放系数而非 `1`（注意在昇腾 `AscendGroupedTopKRouter` 中，“偏置只选人、原分数算权重”成立的前提是带偏置的分组路由分支；无分组分支会直接修改 `topk_weights`）。
2. **分组选择（`n_group` / `topk_group`）**：先按专家编号切成若干组，按每组代表分（原生实现取组内最高分，融合算子按 `group_select_mode=1` 取组内前 2 名之和）挑出几组，再只在这几组里选专家，用于将跨机通信限制在少数节点内；当组数与选组数都为 `1` 时退化为全局选 `k` 个。
3. **常驻共享专家（`shared_experts`）**：不参与 router 的 top-k 竞争，每个 token 都要经过它，其输出在层出口与路由分支直接相加，专门承载所有 token 共享的通用特征。昇腾 `AscendSharedExperts` 在共享权重满足 `W8A8/W4A8` 融合条件且未挂 **LoRA**（Low-Rank Adaptation，低秩微调适配器）时走整数融合算子（`A8_INT_FUSED`）、输入提前准备与 Gate-Up 事件重叠，权重复制仅由 `enable_shared_expert_dp` 决定。

四个容易混的名字对照如下：

| 名字 | 要不要经过 router | 哪些 token 用到它 |
| --- | --- | --- |
| **路由专家**（routed expert） | 要打分，选中才算 | 每个 token 从全池里选 `k` 个 |
| **共享专家**（shared expert） | 不打分，直接算 | 所有 token 都过（如 `Qwen3-30B-A3B` 设为 `0` 个） |
| **router**（路由器） | 它本身就是打分的那个线性网络 | 所有 token 都过 |
| **专家内部的 `gate` 分支** | 与选专家无关，是一个专家内部逐通道的强弱开关 | 所有走进这个专家的 token（见[门控 MLP](mlp-residual-norm.md#门控-mlpswiglu)） |

完整的双支异构实战核算——包括 **GLM-5.3-Flash 42 层 MoE、288 选 8、Sigmoid 偏置缩放 `2.5`、双机 EP16 / TP8 共享专家 W8A8 融合算子与旧镜像回退边界**——已独立收拢至全案分册：[GLM-5.3-Flash 42 层 MoE 与共享专家全案](glm-5-3-flash-mhc-and-moe.md#42-层-moe-稀疏专家288-选-8-sigmoid-偏置路由与共享专家)。

## 路由器校验与模块化交接边界核对

上线稀疏 MoE 模型与跨卡专家并行时，最容易在路由器打分校验、模块化排布配对、共享专家多流条件与显存容量误判这五处踩坑：

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
|---|---|---|
| **不支持的路由器打分函数** | `scoring_func` 不在 `softmax`、`sigmoid`、`sqrtsoftplus` 三者之内 | 经 `router_factory.py` 回落后在 `grouped_topk_router.py` 抛 `ValueError` 拦截；须与模型 `config.json` 声明一致 |
| **模块化 MoE 两端排布或能力失配** | 通信端 `prepare` 与计算端 `experts` 的 `activation_format` 不兼容、`BatchedExperts` 缺容量参数，或向 DeepEP 低时延传 `defer_input_quant=True` | 触发配对检查抛 `ValueError` 或 `NotImplementedError`；勿用有效行数冒充容量或重复乘权重 |
| **共享专家多流重叠与权重复制误判** | 认为开启序列并行（SP）会自动复制共享专家权重，或认为有重叠入口就一定命中 | 权重复制仅由 `enable_shared_expert_dp` 控制；多流重叠受多流配置、LoRA 与量化能力共同约束，需看实际 profiling |
| **单卡装不下总专家权重 / 跨卡热点拖尾** | 把 MoE 当成按激活参数 `3.3B` 算显存，或跨卡 EP 后未关注热点专家倾斜 | 权重仍按总参数 `30.5B` 常驻 HBM 导致显存溢出（OOM，Out of Memory）；多卡热点不均需配合 [EP](expert-parallel.md) 与 [EPLB](eplb.md) |
| **把上游 GPU 类名套进昇腾命令** | 把 DeepEP 等 GPU 模块化后端直接配置在昇腾 NPU 上 | 昇腾四族硬件由 `select_moe_comm_method` 统一在 `AllGather / MC2 / MegaMoe / AllToAll` 间选路（见[MoE 通信调度状态机](moe-comm-dispatch.md)） |

## 对照源码

### 怎么开

MoE 结构（层数、专家数、`top_k`、有无共享专家、打分与归一化规则）全部由模型 `config.json` 决定，推理侧不能更改[S3]。部署侧可配置而不改数学结果的开关包括：专家分卡（`--enable-expert-parallel`，见[专家并行](expert-parallel.md#怎么开)）、动态负载均衡（`--enable-eplb`，见 [EPLB](eplb.md)）与共享专家重叠/复制（`enable_shared_expert_dp`、`multistream_overlap_shared_expert`）[C24]。模块化 MoE 由量化方法与未量化选择器自动组装通信与专家核[C18]。

### 源码位置

- **论文、模型配置与设计文档**：稀疏 MoE 论文与 DeepSeek-V3 偏置均衡见来源 1–2 [S1][S2]；`Qwen3-30B-A3B` 配置见来源 3；上游模块化 MoE 设计与能力表见 `docs/design/fused_moe_modular_kernel.md` 与 `moe_kernel_features.md`（来源 4–5）[S4]。文中 `Qwen3-30B-A3B` 参数账与 `24` 槽 `192 B` 排布均按配置与公式静态推导[D]，`6` 选 `2` 与「我吃了苹果」为教学示意数[A]。
- **上游 `Qwen3` MoE 与模块化交接（`vllm@62d4bc3c`）**：`Qwen3MoeSparseMoeBlock`（`renormalize`）见来源 6 [C6]；`Standard`/`BatchedExperts` 布局、配对检查、工作区复用、延后量化、回调与加权跳过见 `modular_kernel.py`（来源 7–11）与 `topk_weight_and_reduce.py`（来源 20）[C7]；DeepEP 高吞吐/低时延、`fused_batched_moe` 及未量化选择器见来源 12–19 [C12]。
- **昇腾路由、共享专家与四路状态机（`vllm-ascend@4fdaeb39`）**：`AscendFusedTopKRouter`、`AscendGroupedTopKRouter` 与 `create_ascend_fused_moe_router` 见 [C21][C22][C23]；`AscendSharedExperts`（`A8_INT_FUSED` 与重叠路径）与 `select_moe_comm_method` 见来源 24–26 [C25][C26]。
