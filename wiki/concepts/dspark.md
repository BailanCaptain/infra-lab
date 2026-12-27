---
id: dspark
title: "DFlash 到 DSpark：从块扩散并行起草到马尔可夫修正与动态验证预算"
type: feature
origin: direct
legacyAnchors:
  猜得更多为什么不一定都值得验证: 主模型批改机制与保底修正词：为什么不是猜得越多越值得验
  草稿为什么既能并行又要做一点串行修正: 从 DFlash 到 DSpark：块扩散并行起草怎样补上局部连贯性
  两条请求怎样分三个验证名额: 置信度累乘与动态验证预算：怎样把名额留给高存活前缀
  选得更多为什么实际吞吐可能更低: 整轮耗时与产出盈亏核算：为什么全验反而拉低每秒有效产出
  算清整轮耗时盈亏账为什么全验反而拉低每秒有效产出: 整轮耗时与产出盈亏核算为什么全验反而拉低每秒有效产出
  放回-glm-双机能借用什么: 常规自回归-mtp-能直接借用哪部分思路
  放回固定-glm-双机与常规-mtp-能直接借用什么: 常规自回归-mtp-能直接借用哪部分思路
  常见误解: 动态验证预算配置与互斥边界核对
  生产边界与防坑速查表: 动态验证预算配置与互斥边界核对
summary: >-
  DFlash 靠块扩散一次前向并行吐出整块 K 个候选词，但词间缺乏自回归依赖导致尾部接受率陡降；DSpark
  在块并行主干上叠轻量马尔可夫头恢复局部连贯性，并用置信头驱动动态验证预算砍掉低收益尾部批改。
aliases:
  - DSpark
  - DFlash
  - 块扩散草稿
  - DFlash2
  - Confidence Scheduled Verification
  - 置信度调度
  - 变长验证
  - 可变验证长度
  - MTP varlen
  - confidence head
chapters:
  - '19'
order: 3
sources:
  - 'https://arxiv.org/html/2607.05147v1'
  - 'https://arxiv.org/html/2609.19969v1'
  - 'https://github.com/deepseek-ai/DeepInfer/blob/774ce244b87cc0eb8d4b94ab9f5de2ab22049f01/deepinfer/model_executor/models/mtp/dflash.py'
  - 'https://github.com/deepseek-ai/DeepInfer/blob/774ce244b87cc0eb8d4b94ab9f5de2ab22049f01/csrc/engine/mtp_varlen.hpp'
  - 'https://github.com/deepseek-ai/DeepInfer/blob/774ce244b87cc0eb8d4b94ab9f5de2ab22049f01/deepinfer/model_executor/layers/tilelang_ops/cuda/schedule_mtp_varlen.py'
  - 'vllm@ced6857a:vllm/model_executor/models/qwen3_dflash.py#L582-L653'
  - 'vllm@ced6857a:vllm/model_executor/models/qwen3_dspark.py#L164-L230'
  - 'vllm@ced6857a:vllm/v1/worker/gpu/spec_decode/adaptive_verification.py#L252-L348'
  - 'vllm@ced6857a:vllm/config/speculative.py#L1447-L1525'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1294-L1318'
  - 'vllm-ascend@c09d3e20:vllm_ascend/spec_decode/__init__.py#L50-L70'
  - 'vllm-ascend@c09d3e20:vllm_ascend/spec_decode/utils.py#L255-L340'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/spec_decode/__init__.py#L46-L63'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/spec_decode/dspark/speculator.py#L58-L95'
  - 'vllm-ascend@c09d3e20:vllm_ascend/models/qwen3_dflash2.py#L156-L221'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/speculative_decoding.md#L710-L767'
relations:
  - to: speculative-decoding
    kind: builds-on
    note: 接受、拒绝和补出下一个 token 的基本规则由投机解码原页维护
  - to: speculative-decoding
    kind: variant-of
    note: 把固定长度 K 的投机验证扩展为块扩散并行起草与按置信度动态分配逐请求验证长度
  - to: async-scheduling
    kind: builds-on
    note: 调度与设备执行重叠会改变置信信息在 CPU 与设备端何时可用
  - to: glm-5-3-flash-kv-and-mtp
    kind: alternative-to
    note: 常规自回归固定 3 步 MTP（GLM 分册三）不含块扩散马尔可夫头与置信度动态预算，两者不可混套配置
verified:
  - releases/v0.30.0
evidence: C
contradicts: []
updated: '2026-12-03'
---

## 从 DFlash 到 DSpark：块扩散并行起草怎样补上局部连贯性

在常规自回归[投机解码](speculative-decoding.md)（如 **EAGLE** 特征级预测头、**MTP** 多词预测头）中，草稿模型想向前猜 $K$ 个词，自己也得一步接一步跑 $K$ 次串行前向；$K$ 设大后，草稿本身的串行延迟就会吃掉收益。

**第一阶段：`DFlash`（块扩散草稿 `DFlashDraftModel` / `AscendDflashProposer`）一步并行吐出整块候选。** `DFlash` 先把目标主模型多层辅助隐藏状态融合并投影成草稿各层的上下文 K/V，再拼出长度为 $1 + K$ 的查询块——第 0 格放已确定的锚点词 $x_0$，后 $K$ 格放掩码占位词（mask token）；典型层打开块内双向非因果注意力（若权重混排滑窗注意力 **SWA** 则按逐层 `is_causal` 配置执行），**只跑一次草稿前向**就同时算出全部 $K$ 个位置的隐藏状态 $h_1 \dots h_K$ 与基础词表分数（`logits`）$z_1 \dots z_K$。草稿速度极快，但软肋同样明显：第 $i$ 格采样时看不到第 $i-1$ 格刚采出了什么词，缺乏相邻词约束，越往后条件接受率陡降，却照样把整块 $K$ 个词塞进昂贵的主模型白耗算力（同族 `DFlash2` 改用 `CandidateSelector` 低秩边分数逐步条件选点，更新演进中的 **`LiLiCorr`**（轻量线性相关格点重评分草稿）则对展平的 `[位置, 候选]` 格做注意力重评分）。

**第二阶段：`DSpark`（`AscendDSparkProposer` / `AscendDSparkSpeculator`）用极轻量串行头修补连贯性并输出置信度。** `DSpark` 让沉重的块草稿主干依然只跑一次并行前向产出 $h_i$ 与基础分数 $z_i$，把串行依赖严格收束到顶端的低秩马尔可夫头 `DSparkMarkovHead`：

$$e_i = E[x_{i-1}], \qquad \ell_i = z_i + W e_i, \qquad x_i = \operatorname{sample}(\ell_i)$$

其中 $x_0$ 为锚点词，$E, W$ 为两组低秩马尔可夫权重，采出的 $x_i$ 映射回目标词表后再喂给下一格 $i+1$（开启 `dspark_draft_topk` 时先对 $z_i$ 筛出前 $k$ 个入围词，只给入围词加偏置）。用一组教学示意数看清局部修正的作用——设上一格采出「猫」，当前格基础分里「跑」略高于「坐」，叠上前驱偏置后名次翻转：

| 候选词（教学示意） | 块并行主干基础分 $z_i$ | 马尔可夫偏置 $W e_i$ | 修正后总分 $\ell_i$ |
| --- | --- | --- | --- |
| 「坐」 | $3.0$ | $+0.4$ | $3.0 + 0.4 = \mathbf{3.4}$（胜出） |
| 「跑」 | $3.2$ | $+0.1$ | $3.2 + 0.1 = \mathbf{3.3}$ |

与此同时，`DSpark` 挂接轻量置信头 `ConfidenceHead` 输出每一格被主模型接受的预测概率 $p_i = \sigma(C(h_i, e_i))$（部分权重仅输入 $h_i$）。三者分工明确：**马尔可夫头负责把草稿猜准，置信头只管预估每一格值不值得分配验证名额，主模型验证才拥有最终采信权（绝不凭高置信度跳过主模型直接输出）**：

```wiki-diagram
file: dspark-intuition
```

## 主模型批改机制与保底修正词：为什么不是猜得越多越值得验

拿到草稿后，主模型把「本轮已确定但尚未送入主模型的末尾锚点词（基础位置）」连同本轮挑出的 $m$ 个候选词拼成一段，一次前向并行批改。主模型每格预测的是**紧挨它的下一格**，因此必须从左到右逐格连续比对（贪心与拒绝采样保分布规则见[投机解码](speculative-decoding.md)）。

假设请求 A、B 各猜了 3 个候选，但预算控制器决定本轮只验 A 的前 2 个、B 的第 1 个（连同各自基础位置共 `3 + 2 = 5` 行，编号为教学示意）：

- **遇到分歧就地止损，产出保底修正词**：A 的第 1 候选 `23` 通过、第 2 候选 `7` 被拒——后续草稿全部作废，主模型直接用第 2 格已算出的目标分布产出保底修正词 `9`（贪心取最高分；随机采样从归一化残差分布补抽，严格保持无偏目标分布）；B 的第 1 候选 `8` 被拒后产出保底修正词 `40`。本轮 A 新交付 `(23, 9)`、B 新交付 `(40)`，合计 3 个有效 token。
- **全部通过则顺带收获 bonus token（奖励词）**：若送审的 $m$ 个候选全部通过，主模型从末行分布多采出 1 个额外词。因此未遇停止条件时，一轮批改稳定交付「连续接受草稿数 $+ 1$」个有效词。

## 置信度累乘与动态验证预算：怎样把名额留给高存活前缀

沿用每条请求起草 3 个候选的例子，设置信头给出请求 A 的逐位条件接受概率为 $(0.9,\; 0.8,\; 0.5)$，请求 B 为 $(0.6,\; 0.4,\; 0.2)$。因为前一个候选被拒后整串尾巴作废，第 $k$ 个候选真正存活下来的概率等于前 $k$ 项连乘：

$$P_{\text{survive}}(k) = \prod_{j=1}^{k} p_j$$

| 请求（教学示意，3 个候选） | 逐位条件接受概率 $(p_1, p_2, p_3)$ | 连续前缀存活概率算式 | 存活概率 $s_{b,i}$ |
| --- | --- | --- | --- |
| 请求 A | $(0.9,\; 0.8,\; 0.5)$ | $(0.9,\; 0.9 \times 0.8,\; 0.9 \times 0.8 \times 0.5)$ | **$(0.9,\; 0.72,\; 0.36)$** |
| 请求 B | $(0.6,\; 0.4,\; 0.2)$ | $(0.6,\; 0.6 \times 0.4,\; 0.6 \times 0.4 \times 0.2)$ | **$(0.6,\; 0.24,\; 0.048)$** |

若本轮全批次只给 3 个草稿验证名额（说明一般全局总预算择优，对应后文 MRV2 自由总预算 $m = 3$；注意下文 `v0.30.0` MRV1 `DynamicSpecScheduler` 按每请求整数预算 $\text{per\_req} \times B$ 分配，在 $B = 2$ 时总名额恒为偶数），按 $s_{b,i}$ 从高到低取前三名就是 A1（$0.9$）、A2（$0.72$）、B1（$0.6$）——由于累乘概率单调不增，全局择优后按每条请求获选的名额数保留连续前缀，即可连同 2 个基础位置共送入 5 行。

在 `v0.30.0` 昇腾 **MRV1**（Model Runner V1 第一代运行器）的周期预算控制器 `DynamicSpecScheduler` 中，这一机制落为两步闭环：

- **初始请求预算与周期升降**：每条请求起步按 `initial_verify_budget_per_req`（源码默认 `5`）分配；每跑满 `budget_update_interval`（默认 `16` 步），统计全批 $s_{b,i} \ge \tau$（`budget_threshold` 默认 `0.3`）的候选个数，除以批大小 $B$ 向上取整（若为偶数且小于 $K$ 则加 1，再钳制到 `[min_verify_tokens, K]`，默认保底 `1`），自适应调整每请求平均预算。
- **保底加全局择优截断**：每步先给各请求留足 `min_verify_tokens` 保底格，剩余名额在全批候选的 $s_{b,i}$ 上做 `torch.topk`，最后截掉低置信度草稿尾部（`DSpark` 读置信头概率；无置信头的 `DFlash` 用最大词概率代理）。

## 整轮耗时与产出盈亏核算：为什么全验反而拉低每秒有效产出

光看概率还不够，验证变长会把主模型推入更慢的计算图档位。沿用上面的例子：无提前停止时，两条请求每轮各有 1 个保底修正词或 bonus token（共 2 个确定产出），叠加上各候选存活概率就是单轮期望产出。设**教学耗时假设**为少验（5 行）整轮 `10 ms`、全验（8 行）整轮 `20 ms`（含草稿、主模型、采样与同步开销）：

| 预算方案 | 主模型输入行数 | 单轮期望有效产出 | 整轮耗时 | 每秒期望产出率 |
| --- | --- | --- | --- | --- |
| 少验（A 验 2、B 验 1） | 2 基础 + 3 候选 = 5 | $2 + 0.9 + 0.72 + 0.6 = 4.22$ | $10\text{ ms}$ | $4.22 \div 0.010 = \mathbf{422\text{ token/s}}$ |
| 全验（A 验 3、B 验 3） | 2 基础 + 6 候选 = 8 | $2 + 0.9 + 0.72 + 0.36 + 0.6 + 0.24 + 0.048 = 4.868$ | $20\text{ ms}$ | $4.868 \div 0.020 = \mathbf{243.4\text{ token/s}}$ |

$$\text{Rate} = \frac{E[\text{tokens}]}{t_{\text{step}}}, \qquad t_{\text{break-even}} = \frac{4.868}{422}\times 1000\text{ ms} \approx \mathbf{11.54\text{ ms}}$$

```wiki-diagram
file: dspark-fig-confidence-gating
```

全验虽每轮多攒出 `0.648` 个期望词，只要整轮耗时跨过盈亏平衡线 `11.54 ms`，每秒有效吞吐就反过来倒退。这正是 **MRV2**（Model Runner V2 新一代运行器）自适应验证管理器 `AdaptiveVerificationManager` 取代固定阈值的原因：设本轮可采样请求数为 $R$、全部调度请求数为 $B$（纯 Decode 时 $B = R$；混入未完结 Prefill 分块时 $B \ge R$，草稿耗时表按 $B$ 索引）、非草稿基础位置总数为 $N$、全批候选存活概率降序排为 $u_{(i)}$，CPU 结合草稿耗时 $T_{\text{draft}}(B)$ 与主模型耗时曲线 $T_{\text{verify}}(N + m)$ 直接搜索吞吐率最高的全批预算 $m^*$（含 $m = 0$，即全批草稿不值得验时直接退回纯单步解码）：

$$m^* = \arg\max_{m} \frac{R + \sum_{i=1}^{m} u_{(i)}}{T_{\text{draft}}(B) + T_{\text{verify}}(N + m)}$$

单轮实际产出是整数，工程验收必须累积多轮核对预测与实收校准度：置信头持续虚高会多验废稿，耗时曲线低估当前负载则会错估代价；高并发下应以相同到达负载下的每秒实际完成输出词数、短请求尾延迟与[达标吞吐](inference-benchmarking.md)为准。

## CPU 已经排下一步，新的置信度还没回来怎么办

[异步调度](async-scheduling.md)让 CPU 提前编排下一轮输入时，NPU/GPU 还在跑上一轮前向，最新置信度尚未写回设备显存：

```wiki-diagram
file: dspark-flow
```

引擎采用**双缓冲跨轮解耦「定总预算」与「分逐请求长度」**：在昇腾 MRV2 `AdaptiveVerificationManager` 中，CPU 先读双缓冲里上一轮较旧的置信度算出全批总预算 $m^*$，设备端拿到最新一轮置信度后再用编译后的累乘（`cumprod`）与择优（`topk` / 二分阈值）实时切分各请求验证长度。DeepInfer CUDA 参考实现同样由 CPU 用 $N-2$ 轮历史定总预算、设备核用最新置信度排序修正并按重排表对齐行号。该时序严禁拿靠后候选结果倒推篡改前序候选是否送验，否则会破坏拒绝采样的无偏性。此外，即使固定随机种子，批次动态拼装、跨轮置信度时序与浮点归约路径同样会影响截断边界与末位舍入，变长投机不保证跨运行逐 token 严格复现。

## 接受率高却没有更快，现场先查什么

先区分三个数：**提出多少**、**实际验证多少**、**最终接受多少**。砍掉低概率尾部会缩小接受率分母，不能把“不验难猜位置”误当成草稿变准。现场排障可将同一请求 ID 与步号的**调度记录**（提出数、分配长度）、**设备记录**（实际执行尺寸、图尺寸、草稿与验证耗时）和**采样记录**（接受前缀、保底修正词、停止原因）三表对齐：

| 看到的现象 | 应补的记录 | 可以区分的原因 |
| --- | --- | --- |
| 接受率上升但每轮变慢 | 草稿、主模型、采样、整理与同步的分段耗时 | 多出的有效词是否抵得过马尔可夫/置信头与同步新增耗时 |
| 验证数下降，设备时间不变 | 实际执行尺寸、计算图档位与有效位置数 | 逻辑缩减后是否仍被批次补齐到同一图档位，或瓶颈在通信/主机 |
| 某次重排后长度异常 | 请求 ID、行映射、总预算与置信轮次 | 双缓冲旧轮次滞后、行重排错位或正常负载波动 |
| 离线基准很快，线上产出低 | 实际接受分布、结束/拒绝记录与输入长度分布 | 离线脚本是否误用“全部候选接受”的理想吞吐口径 |

## Ascend 的变长验证，要先分清依据和执行器

工程上常把四种机制统称为“动态投机长度”，调参前必须按决策依据与执行器分清：

| 路径 | 决策依据 | 同批内各请求长度 | 适用执行器与关键前提 |
| --- | --- | --- | --- |
| **Ascend MRV1 `DynamicSpecScheduler`** | 周期统计 $s_{b,i} \ge \tau$ 更新预算 + 批内 `topk` | 可逐请求不同 | `v0.30.0` MRV1；`DSpark` 读置信头（限 Qwen 系置信头草稿），`DFlash` 用最大概率代理 |
| **Ascend MRV2 `AdaptiveVerificationManager`** | 双缓冲置信度 + 耗时曲线最大化期望产出率 | 可逐请求不同（含 0） | MRV2 `enable_adaptive_verification=true`（如 Atlas A5 上运行 `DeepSeek V4.1 DSpark` 即 `DeepseekV41DSparkModel` 时强制走 MRV2）；需带置信头的 `DSpark` 与全图解码，与流水线并行（[PP](pipeline-parallel.md)）、上下文并行（[PCP/DCP](context-parallel.md)）、LM-head TP、[LoRA](lora.md) 互斥 |
| **DeepInfer `MTPVarlen` 对照** | $N-2$ 轮总预算 + 设备端最新置信度重排 | 可逐请求不同 | DeepInfer CUDA **TileLang**（面向 GPU/NPU 分块核函数的领域特定语言）参考实现（仅作架构对照） |
| **按批大小分段选 $K$** | 当前并发请求数落在哪一配置区间（如 `1–64` 验 3、`65–128` 验 1） | **整批共用同一个 $K$** | `num_speculative_tokens_per_batch_size`；官方指南排除 `DSpark` 与 `MTP + DCP + DSD`（Dynamic Speculative Decoding，动态投机解码） |

## 对话变长后，还可以只限制草稿读的历史

动态验证预算决定“向前验几个”，**草稿 KV 滑动窗口（`draft_window_size`）**决定“起草时往回看多远”，二者正交。例如上下文已达 `10,000` token、本轮仍起草 `5` 个候选，将草稿窗口设为 `2,048` 后，草稿层只回看最近一段历史（起点向下对齐块边界），主模型批改仍读完整 `10,000` 个位置，而写入槽位仍按完整序列对齐避免后续错位（`v0.30.0` 仅限 MRV1 的 `eagle3 / dflash / dspark`，MTP 因复用主干层强制忽略）。

## 常规自回归 MTP 能直接借用哪部分思路？

前文的「期望有效产出 ÷ 整轮耗时」盈亏平衡算式同样适用于常规自回归 MTP（例如 [GLM-5.3-Flash 分册三：MTP 自回归草拟](glm-5-3-flash-kv-and-mtp.md#mtp-自回归草拟异步占位销账与多词流式收尾)中的固定 3 步 MTP）：当并发上升把主模型推入更宽的图档位或通信瓶颈时，可用三表分段耗时核对多验候选是否划算。但切勿把 `DSpark` 专属的马尔可夫头、`ConfidenceHead`、`dynamic_spec_config` 或 `enable_adaptive_verification` 套用到无置信头的常规自回归 MTP 上。

## 动态验证预算配置与互斥边界核对

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **混淆指南示例值与源码默认值** | MRV1 `dynamic_spec_config` 采用 `{"method": ..., "method_params": {...}}` 结构，`method_params` 源码默认为 `initial_verify_budget_per_req=5`、`budget_update_interval=16`、`budget_threshold=0.3`、`min_verify_tokens=1`（文档中的 `50` / `0.7` 仅为示例） | 未显式传参时按源码默认运行；上线按业务接受率与并发实测调参 |
| **MRV2 自适应验证触发并行/LoRA 互斥** | `speculative_config.enable_adaptive_verification=true` 要求带置信头 `DSpark` + 全图解码，且互斥 PP、PCP/DCP、LM-head TP、LoRA | 启动直接报错（如 `Adaptive verification is not currently compatible with ...` 或 `lmhead TP does not support ...`）；确认关闭冲突项后再开 |
| **`v0.30.0` MRV2 下 `DFlash2` 开图模式** | `v0.30.0` MRV2 尚不支持 `DFlash2` 图捕获 | 报错 `dflash2 does not currently support graph mode; please enable enforce_eager.`；为草稿加 `"enforce_eager": true` 或升级至 `v0.34.0+` |
| **在 `MTP` 上配置 `draft_window_size`** | `v0.30.0` MRV1 仅对 `eagle3 / dflash / dspark` 生效，MTP 复用主干层强制忽略 | 启动打印警告并忽略配置；不要依赖该参数压缩 MTP 访存 |
| **把 `DFlash` 与 `num_speculative_tokens_per_batch_size` 混同为逐请求变长** | 按批大小选 $K$ 对整批共用统一 $K$，且官方指南排除 `DSpark` | 无法按单请求置信度差异化裁剪；需逐请求变长请使用置信度预算路径 |

## 对照源码

### 怎么开与关键入口

草稿方法通过 `speculative_config.method="dflash"`（自动按权重识别 `DFlash` / `DFlash2`）或 `"dspark"` 指定，解析时自动置 `parallel_drafting=True`，另提供 `dspark_draft_topk` 与 `enable_confidence_head`[C9]；`v0.30.0` MRV1 周期预算配置位于 `additional_config.dynamic_spec_config`（由 `method` 与 `method_params` 两级键构成）[C10]，MRV2 自适应验证入口为 `speculative_config.enable_adaptive_verification=true`，按批大小分段选 $K$ 与草稿滑窗示例见昇腾官方文档[S16]。

### 源码位置

- **论文与 DeepInfer 参考对照**：块扩散草稿、马尔可夫修正与置信调度原理见原论文[S1][S2]；DeepInfer 参考实现中的 `DFlash` 草稿、`MTPVarlen::schedule` 与 TileLang 累乘排序核见参考源码[S3][S4]。
- **上游 `DFlash` / `DSpark` 与自适应验证**：上游 `qwen3_dflash.py` 与 `qwen3_dspark.py` 实现块非因果草稿、`DSparkMarkovHead` 与 `ConfidenceHead`[C6][C7]；MRV2 `AdaptiveVerificationManager` 吞吐目标最大化位于 `adaptive_verification.py`[C8]。
- **昇腾 `v0.30.0` 双轨实现**：MRV1 草稿分派与 `DynamicSpecScheduler` 周期预算截断见 `spec_decode/__init__.py` 与 `spec_decode/utils.py`[C11][C12]；`DFlash2` 选点与 MRV2 `AscendDSparkSpeculator` 分别见 `qwen3_dflash2.py` 与 `worker/v2/spec_decode/dspark/speculator.py`[C15][C14]。
- **数值推导与待核边界**：本页词分、条件接受概率与 `10 ms / 20 ms` 耗时属教学假设[A]；`422 / 243.4 token/s` 与 `11.54 ms` 盈亏平衡线由目标公式严格推出[D]；不同模型与昇腾卡型下的置信头校准度及实际线上吞吐提升仍须真机同负载实测[I]。
