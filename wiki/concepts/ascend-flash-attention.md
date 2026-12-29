---
id: ascend-flash-attention
title: FlashAttention 与昇腾注意力算子族：片上 Tiling、Online Softmax 与 FA / FIA / PA / FA3 选路
type: concept
origin: direct
legacyAnchors:
  怎么开: 算子路由配置与启动报错核对
  会报什么错: 算子路由配置与启动报错核对
  开箱启动配方与报错速查: 算子路由配置与启动报错核对
  常用单命令启动配方复制即跑: 算子路由配置与启动报错核对
  常见报错与拦截速查: 算子路由配置与启动报错核对
  生产边界与防坑速查表: 算子路由配置与启动报错核对
  常见误解: 昇腾注意力算子族与-v0340-选路fia--pa--早期拆算子与-fa3-各管哪一段
  昇腾注意力算子族与-v0300-选路fia--pa--早期拆算子与-fa3-各管哪一段: 昇腾注意力算子族与-v0340-选路fia--pa--早期拆算子与-fa3-各管哪一段
  关键耦合红线为什么开启-fa3-必须配-piecewise-图模式: 关键耦合边界为什么开启-fa3-必须配-piecewise-图模式
  四数两分块手算对账1-2--4-1-怎样在半途修正标尺: 四数两分块手算1-2--4-1-怎样在半途修正标尺
  实测劣化剖析页交错-kv-布局为何在-fia-内部触发整池连续化: 真机剖析页交错-kv-视图与-cann-930-图模式零连续化闭环
summary: >-
  从 Qwen3-8B 32K 注意力中间矩阵开销出发，拆解片上分块（Tiling）与在线 Softmax 动态重标定怎样做到零近似且免把 N×N 分数表写回设备显存，再厘清 v0.34.0 昇腾算子族（FIA、PA、早期 PFA/IFA 与训推一致 FA3）的选路条件、PIECEWISE 图模式边界与页交错 KV 拷贝开销。
aliases:
  - FlashAttention
  - Flash Attention
  - Flash Attention 3
  - FA
  - FA3
  - Online Softmax
  - 在线 Softmax
  - FIA
  - npu_fused_infer_attention_score
  - FusedInferAttentionScore
  - PromptFlashAttention
  - IncreFlashAttention
  - _npu_paged_attention
  - npu_prompt_flash_attention
  - npu_incre_flash_attention
  - AscendFABackend
  - AscendAttentionBackend
  - 片上 Tiling
  - 注意力算子族
  - LSE
  - logsumexp
  - PA
  - PFA
  - IFA
  - npu_attention_update
  - ScatterPaKvCache
  - Slice
  - aclnnContiguous_SliceAiCore_Slice
chapters:
  - '04'
order: 65
sources:
  - 'https://arxiv.org/abs/2205.14135'
  - 'https://arxiv.org/abs/2407.08608'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/flash_attention.md#L1-L160'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L32-L45'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L413-L2296'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L103-L1916'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/utils.py#L355-L868'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/fa3_v1.py#L11-L153'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/_310p/attention/attention_v1.py#L119-L323'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/utils.py#L23-L76'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/rel_pos_attention.py#L27-L45'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/attn_utils.py#L738-L770'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/device_op.py#L354-L366'
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L983-L1162
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L495-L981
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: attention-qkv
    kind: builds-on
    note: 先明确 Q/K/V 打分、缩放与 Softmax 加权汇合的数学定义，再看怎样不改结果地重排片上执行顺序
  - to: paged-attention
    kind: builds-on
    note: 理解分页 KV 缓存与块表寻址后，才能看清 FIA、PA 与 FA3 怎样直接消费非连续物理页
  - to: ai-core
    kind: builds-on
    note: 分清设备侧 HBM（GM）与片上高速缓冲（L1/L0 与 UB）及 Cube/Vector 分工，才能理解片上分块为何省带宽
  - to: memory-hierarchy-and-data-movement
    kind: builds-on
    note: 理解 HBM 与核内片上 SRAM 之间数量级的带宽与延迟落差，才能看清不落盘写回中间分数矩阵的物理动因
contradicts: []
updated: '2026-12-28'
---

沿[请求全景](request-overview.md)进入逐层前向时，每一层算完 $Q, K, V$ 投影与 **RoPE** 旋转，紧接着就要计算[注意力](attention-qkv.md) $\text{Softmax}(QK^\top / \sqrt{d})\,V$。公式只有短短一行，可如果照着字面顺序拆成三个独立算子、逐步把中间矩阵写回设备显存，一条 `32K` 长上下文请求连第 `1` 层都过不去。

## 朴素注意力为什么会把显存与 HBM 带宽同时撑爆？

按朴素三步写法：第 1 步算出整张打分表 $S = QK^\top / \sqrt{d}$ 写回设备内存 **HBM**（全局内存 GM，与片上 SRAM 的带宽差距见 [存储层级与数据搬运](memory-hierarchy-and-data-movement.md) 与 [AI Core](ai-core.md)）；第 2 步把 $S$ 读回来按行做 Softmax 得权重表 $P$ 再写回 HBM；第 3 步把 $P$ 读回来乘 $V$ 写出输出 $O$。

用 **`Qwen3-8B`**（每层 `32` 个查询头、`8` 个键值头、头宽 $d = 128$、`BF16` 每数 `2 B`）代入单条 $N = 32768$（`32K`）序列：输入 $Q$ 本身仅占 $32768 \times 32 \times 128 \times 2\text{ B} = 256\text{ MiB}$，本层 $K$ 或 $V$ 仅占 `64 MiB`；可一旦把 `[32, 32768, 32768]` 的打分矩阵 $S$ 实体化写进 HBM，**仅单层一张 `BF16` 分数表**就高达：

$$32 \times 32768 \times 32768 \times 2\text{ B} = 32 \times 1024\text{ Mi} \times 2\text{ B} = 64\text{ GiB}$$

稳定计算 Softmax 时，先减去行最大值再取指数。若中间分数存成 **`FP32`**（`4 B`），单层直接翻倍至 **`128 GiB`**！下图在同一组 `Qwen3-8B` 数字下对比朴素三步实现与 **FlashAttention** 片上分块流式归约：

```wiki-diagram
file: ascend-fa-hbm-vs-tiling
```

| 对比维度（`Qwen3-8B` 单层，$N=32768$，`BF16`） | 朴素三步实现（将 $S, P$ 写回设备显存） | FlashAttention 片上分块实现 |
| --- | --- | --- |
| 输入 / 输出本体（$Q, O$ 各 `256 MiB`；$K, V$ 各 `64 MiB`） | 合计约 `640 MiB`（$O(N)$） | 合计约 `640 MiB`（$O(N)$） |
| 单层 HBM 中间矩阵峰值（`[32, 32768, 32768]`） | 单张 $S$ 占 **`64 GiB`**（`BF16`，为查询张量的 `256` 倍；若 $S$ 与 $P$ 同时驻留则达 **`128 GiB`**；若单张 $S$ 存 `FP32` 亦达 `128 GiB`） | **`0 B` 写回 HBM**（仅片上缓冲暂存 KB～MB 级小分块） |
| 单层中间表 HBM 往返流量（写 $S$ + 读 $S$ + 写 $P$ + 读 $P$） | 额外吞吐约 **`256 GiB`** | **`0 B`**（$S_{ij}, P_{ij}$ 全程生灭于片上缓冲） |
| 瓶颈性质 | 单张 `64 GiB` 卡首层即爆显存，算力空等 HBM 往返 | 省掉完整分数矩阵的存储与往返，完整注意力的计算量仍为 $O(N^2d)$，其中 $d$ 是头维 |

## 片上分块（Tiling）与 Online Softmax：不看全行怎样精确算对归一化？

想在片上把“打分 → Softmax → 乘 $V$”一气呵成，立刻会撞上一道矛盾：[AI Core](ai-core.md) 的片上缓冲（`L1 / L0` 与向量侧 **UB**）只有百 KB 级，装不下 `32,768` 个完整的键向量，仅一个头的 `128` 维 BF16 键就需 `8 MiB`（`32,768 × 128 × 2 B`；可打开 [昇腾芯片晶粒 3D 视角（片上 L2 / UB 分块驻留流）](#/hardware?level=4&flow=l2) 观察分块喂数路径）；而数值稳定 Softmax 偏偏要求先找齐整行最大值 $m = \max_j s_j$ 与整行指数总和 $\sum_j e^{s_j - m}$。

FlashAttention 的核心，是把**空间分块（Tiling）**与**代数在线重标定（Online Softmax）**咬合在一起——全程**零稀疏裁剪、零低秩近似**，在实数代数上与全行标准 Softmax 严格相等（实际内核在有限精度下可能因运算顺序与中间精度产生极微小舍入差异）：

```wiki-diagram
file: ascend-fa-plate-cutaway
```

### Online Softmax 的三变量重标定公式

利用指数恒等式 $e^{s - m_{\text{old}}} \cdot e^{m_{\text{old}} - m_{\text{new}}} = e^{s - m_{\text{new}}}$，片上缓冲只需为每个查询位置维护三个局部统计量——当前最大分数 $m$、以 $m$ 为标尺的未归一化分母和 $l$，以及未归一化输出分子向量 $\tilde{O}$。每流过一块新 $K/V$（局部最大 $m_{\text{tile}}$），就用新标尺 $m_{\text{new}}$ 把旧累加值同步乘上重标定因子 $e^{m_{\text{old}} - m_{\text{new}}}$：

$$m_{\text{new}} = \max(m_{\text{old}}, m_{\text{tile}}), \qquad l_{\text{new}} = l_{\text{old}} e^{m_{\text{old}} - m_{\text{new}}} + \sum_j e^{s_j - m_{\text{new}}}, \qquad \tilde{O}_{\text{new}} = \tilde{O}_{\text{old}} e^{m_{\text{old}} - m_{\text{new}}} + \sum_j e^{s_j - m_{\text{new}}} V_j$$

待最后一块 $K/V$ 流过缓冲区后，在写回 HBM 前做**唯一一次除法** $O = \tilde{O} / l$ 即得精确输出。

### 四数两分块手算：`[1, 2] + [4, 1]` 怎样在半途修正标尺？

`32K` 序列说明了完整分数表为什么放不下；下面只留一个查询、把序列缩成 `4` 个键、每次只读 `2` 个，沿用上面的三变量重标定公式亲手算一遍：设分数 `s = [1, 2, 4, 1]`、对应的一维值 `V = [10, 20, 30, 40]`，当第 2 块出现更大的分数 `4` 时，第 1 块已经算出的结果怎么调整？

```wiki-diagram
file: ascend-fa-online-softmax-flow
```

| 演进步骤（示意算例） | 当前标尺 $m$ | 重标定因子 $e^{m_{\text{old}} - m_{\text{new}}}$ | 分母累加和 $l$ | 未归一化分子 $\tilde{O}$ | 折算输出与物理含义 |
| --- | --- | --- | --- | --- | --- |
| **第 1 块到达**：`s=[1, 2]`，`V=[10, 20]` | $m_1 = 2$ | 首块初始化 | $e^{-1} + 1 \approx 1.3679$ | $10 e^{-1} + 20 \approx 23.6788$ | 暂以 $m_1=2$ 标定（若到此结束输出 `17.3106`） |
| **第 2 块到达**：`s=[4, 1]`，`V=[30, 40]` | $m_2 = 4$ | $e^{2 - 4} = e^{-2} \approx 0.1353$ | $l_1 e^{-2} + (1 + e^{-3}) \approx 1.2349$ | $\tilde{O}_1 e^{-2} + (30 + 40 e^{-3}) \approx 35.1961$ | 旧累加值乘 $e^{-2}$ 缩回新标尺 $m_2=4$，无需重读第 1 块 |
| **流式收尾归一**：单次除 $l_2$ | $m_2 = 4$ | — | $l_2 \approx 1.2349$ | $\tilde{O}_2 \approx 35.1961$ | $O = \tilde{O}_2 / l_2 \approx \mathbf{28.5009}$ |
| **全量 Softmax 对照**：读齐 `[1, 2, 4, 1]` | $m = 4$ | 全行减 $4$ 得 `[-3, -2, 0, -3]` | $2e^{-3} + e^{-2} + 1 \approx 1.2349$ | $10e^{-3} + 20e^{-2} + 30 + 40e^{-3} \approx 35.1961$ | 权重 `[0.0403, 0.1096, 0.8098, 0.0403]`，加权和 $\mathbf{28.5009}$ |

同一条代数恒等式同样支撑着分布式长序列并行：单卡让 $K/V$ 分块沿**时间**流过片上缓冲是 FlashAttention；把超长序列的 $K/V$ 分块拆到**多张 NPU 卡**各算局部输出与对数指数和（$\text{LSE} = m + \ln l$），经跨卡集合通信汇聚各卡分块结果后，再调 `torch_npu.npu_attention_update`（`merge_prefill_chunks`）完成重标定合并，就是[上下文并行（PCP / DCP）](context-parallel.md)。

## 昇腾注意力算子族与 v0.34.0 选路：FIA / PA / 早期拆算子与 FA3 各管哪一段？

不要把昇腾推理记成早年的“Prefill 调 `PromptFlashAttention`、Decode 调 `IncreFlashAttention` 或一律调 `_npu_paged_attention`”。下图铺开了 `v0.34.0` `NPUPlatform` 的真实选路树（后端类分层另见[注意力后端](attention-backend-family.md)）：

```wiki-diagram
file: ascend-fa-operator-routing
```

| 算子族成员与 `torch_npu` 入口 | 在 `v0.34.0` 中的真实角色 | KV 读取形态与支持阶段 | 命中条件与硬件范围 |
| --- | --- | --- | --- |
| **统一推理主力 `FIA`**（`npu_fused_infer_attention_score` / `_v2`） | `A2 / A3 / 950DT` 默认后端 `AscendAttentionBackend` 的**全阶段默认主力** | `input_layout="TND"`（`[Total_tokens, Num_heads, Head_dim]` 紧致变长拼接）；无缓存直读稠密 `K/V`，其余凭 `block_table` 直读分页 [KV cache](kv-cache.md)[^c8-fia] | 统包 `PrefillNoCache / PrefillCacheHit / ChunkedPrefill / SpecDecoding` 与常规 `DecodeOnly`；带 `sinks` 切 `_v2`；支持 `full_graph_fia` 整图捕获（混合批开 `VLLM_BATCH_INVARIANT` 或 `950DT` 时拆两次 `FIA`） |
| **分页解码算子 `PA`**（`torch_npu._npu_paged_attention`） | 特定纯解码档位或大头模型的条件分流 | 按 `block_table` 与 `context_lens` 读连续分页 `key/value_cache` | 须同时满足 `DecodeOnly`、无滑窗、无投机、`A2/A3`（**`950DT` 关闭 `PAGED_ATTENTION`**），且 `head_size == 512`（如 `Gemma4`）或 `FULL_DECODE_ONLY` 下批宽命中 `pa_shape_list`（默认 `[]`） |
| **训推一致后端 `FA3`**（`flash_attn_npu_v3.flash_attn_with_kvcache`） | 面向强化学习（**RL**，如 `veRL`）对齐训练侧归约顺序的 `AscendFABackend`（`beta`） | 固定块长 `128` 与 `page_table`；混合批拆解码与预填充两段调用 | 仅 **Atlas A2 / A3** 密集 MHA/GQA（`FP16/BF16`），未开 `PCP`、已装 `flash_attn_npu_v3` 且显式开 `rl_config` 双开关；**仅支持 `PIECEWISE` 分段图或 Eager** |
| **`310P` 兼容算子组** | `Atlas 300I DUO (310P)` 专用 `AscendAttentionBackend310` | Prefill 走 `_npu_flash_attention(_v3)`，Decode 走 `_npu_paged_attention`，混合批走 `_splitfuse(_v2)` | `COMPATIBILITY` 族（`310P`，仅 `FP16 / W8A8-310P`）自动接管 |
| **早期拆算子 `PFA / IFA`** | 早年未统一分页前的旧接口 | 在 `vllm-ascend` 旧版路径中多以定长连续张量（如 `BNSD = [Batch, Num_heads, Seq_len, Head_dim]`）接入（注：CANN 底层 `IncreFlashAttentionV3/V4` 虽已扩展 `block_table` 入参，但 `v0.34.0` 框架已统一收口到 `FIA`） | `npu_incre_flash_attention` 在 `v0.34.0` 已**零生产调用**；`npu_prompt_flash_attention` 仅残留于多模态视觉 `rel_pos_attention.py`；`head_size == 512` Prefill 回退 `npu_fusion_attention` |

[^c8-fia]: **ModelSlim 静态 `C8` 下的 `FIA` 排布**：开启静态 `INT8` KV 量化时，`AscendC8AttentionBackendImpl` 走 `_forward_c8_decode / _forward_c8_chunked_prefill / _forward_c8_fused_infer_attention`，将量化 KV 按 5D `FRACTAL_NZ` 写入分页池，纯解码步按 `BNSD` 直读给 `FIA`（详见 [KV cache 量化](kv-cache-quantization.md)）。多头潜注意力 MLA 与稀疏 SFA 走独立后端（见 [GLM-5.3-Flash 注意力分册](glm-5-3-flash-attention-and-dsa.md)）。

草稿层还可能经 `_validate_flash_attn_backend` 进入 CANN 的 `fa_v1`。另一路 `_validate_flash_attn_npu_3` 按硬件、模型和依赖选择 `flash_attention_v3`，例如 A5 上符合条件的 Step5。两条路径和下面的训推一致后端分别判断。

### 关键耦合边界：为什么开启 FA3 必须配 PIECEWISE 图模式？

注意区分同名术语：开源论文 FlashAttention-3 主打 Hopper GPU 异步流水与 `FP8`；昇腾 `vllm-ascend v0.34.0` 中的训推一致后端 **`FA3`（`beta`）不支持 `FP8` 注意力**，专用于 [RL 训推一致](vllm-ascend-for-rl.md)对齐浮点累加顺序（相比默认 `FIA` 可能出现性能回落），日常纯推理服务保持默认 `FIA` 即可：

```wiki-diagram
file: ascend-fa-fig-piecewise-vs-fullgraph
```

启用训推一致 `FA3` 必须同时满足三条刚性条件：① **看 `rl_config` 而非 `--attention-backend`**（`NPUPlatform` 会把手工传入的 `attention_config.backend` 重置为 `None`，必须设 `rl_config.enabled: true` + `enable_training_consistency: true` 且未开 `PCP`）；② **仅限 `A2/A3` 密集 MHA/GQA**（`FP16/BF16`、块长 `128`，指南已验证 `Qwen3-8B` 和 `Qwen3-30B-A3B`。MLA/SFA、滑窗 `sliding_window`、ALiBi、Softcapping、`FP8` 均不支持，核内不支持 RoPE 时自动退回核外 PyTorch RoPE）；③ **必配 `PIECEWISE` 分段图（或 `enforce_eager`）**——因 `flash_attn_with_kvcache` 在 **Host CPU** 计算分块并对序列长度做 `.npu()` 搬运求最大值，未注册 [ACLGraph](acl-graph.md) 整图任务，且 `AscendFABackend` 复用了 `AttentionCGSupport.ALWAYS` 元数据构建器不会自动降级图模式：配 `FULL_DECODE_ONLY` 会在初始化当场抛 `ValueError`，而保留默认 `FULL_AND_PIECEWISE` 等含全图路径的模式则会在运行期录图阶段捕获失败。

`AscendFABackend` 声明支持批不变性。混合批拆开执行时，预填充始终用因果掩码。解码段只在 `num_decode_tokens > num_decodes` 时启用掩码，避免同一请求的前一个词看到后面的候选词。

## 真机剖析：页交错 KV 视图与 CANN 9.3.0 图模式零连续化闭环

普通 GQA 层的 K 与 V 在物理显存里按页交错排布，跨页并不连续——那 `FIA` 会不会为了拼出连续内存而把整张 KV 池复制一遍？早期 `CANN 9.1.0` 历史快照在 Eager Decode 下确实观测到过每步 `46.16 ms`（占设备算子时间 `62.22%`）的整池 `aclnnContiguous_SliceAiCore_Slice` 复制；而在现役 **`releases/v0.34.0`（`CANN 9.3.0`）** 的 `Ascend 910B3` 真机三档设备时间线实测（详见 [昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）中，这一历史混杂项已获彻底闭环：

```wiki-diagram
file: afa-fig-kv-interleaved-contiguous-tax
```

1. **分配端页交错步长 `(H, 2H)` 令 `K / V` 视图跨页非连续**：在 Model Runner V2 中，未强制独立分页连续布局的普通 GQA 层仍分配单块共享物理缓存，经 `_reshape_combined_attention_kv_cache` 用 `torch.as_strided` 将 `[2, num_blocks, block_size, kv_heads, head_dim]` 前两维步长设为 `(H, kernel_stride)`（紧密排列时即 `(H, 2H)`，$H = \text{block\_size} \times \text{kv\_heads} \times \text{head\_dim}$），物理上每页 $K$ 紧挨同页 $V$，单独取出 `k_cache` 或 `v_cache` 时跨页非连续（`k_contiguous=False`）。
2. **`CANN 9.3.0` 已消除整池 KV `Slice`，且 `FULL` / `FULL_AND_PIECEWISE` 图下 `aclnnContiguous_Slice = 0`（`0.0%`）**：对单卡 `Qwen3-8B` 直接采集 `eager_u075`、`full_u075` 与 `full_and_piecewise_u085` 三档 MindStudio PyTorch Profiler 时间线（`04_full_graph_kv_slice`），实测对账如下：

| 910B3 `CANN 9.3.0` 三档设备剖析（`Qwen3-8B`） | `eager_u075`（`--enforce-eager`） | `full_u075`（`FULL`） | `full_and_piecewise_u085` |
| --- | --- | --- | --- |
| 整池 KV `Slice` 检出（`whole_pool_kv_slice_detected`） | **`false`（`0` 次）** | **`false`（`0` 次）** | **`false`（`0` 次）** |
| `aclnnContiguous_SliceAiCore_Slice` 次数 / 耗时 / 占比 | **`72` 次 / `190.68 µs` / `0.304%`**（仅 `24×48×128` QKV 小切分） | **`0` 次 / `0.0 µs` / `0.0%`** | **`0` 次 / `0.0 µs` / `0.0%`** |
| 全部 `Slice` 算子次数 / 耗时 / 占比 | `110` 次 / `272.08 µs` / `0.434%` | `2` 次 / `5.22 µs` / `0.012%` | `2` 次 / `5.36 µs` / `0.011%` |
| `FIA` 真实计算核次数 / 耗时 / 占比 | `144` 次 / `4,355.72 µs` / `6.954%`（总设备时 `62.64 ms`） | `108` 次 / `2,444.90 µs` / `5.436%`（总设备时 `44.98 ms`） | `144` 次 / `3,703.38 µs` / `7.945%`（总设备时 `46.61 ms`） |
| 探针请求 TTFT / TPOT（`ms`） | `320.58 / 94.33` | **`108.37 / 25.04`** | **`153.58 / 24.04`** |

同机五档服务态压测（`Qwen3-8B`、`u=0.85`、`408 → 128` tok、`c=16`）进一步印证：三档时间线均未再检出整池 KV 复制后，输出吞吐从 `Eager` 的 **`118.49 tok/s`**（`TPOT = 132.46 ms`）经分段图 `PIECEWISE` **`313.10 tok/s`**（`2.64×`）跃升至整图 `FULL` **`570.32 tok/s`**（`TPOT = 26.36 ms`，**`4.81×`**；`FULL_AND_PIECEWISE + npugraph_ex` 为 `565.07 tok/s`）。这 `4.81×` 提速主要指向 `ACLGraph` 整图重放压减了 `2.4 GHz` 禁睿频 ARM 主机的逐算子下发空隙，同时也排除了 [TP=1→8 负扩展](tensor-parallel.md#ascend-910b3-实测qwen3-8b-从-tp1-扩到-tp8-为何出现负扩展)中的整池 `Slice` 混杂候选。

## 算子路由配置与启动报错核对

1. **标准推理默认用 `FIA`**。为独立 `PA` 分配连续缓存时，先看是否为受支持的普通注意力实现，排除滑窗、池化和有页填充的情形。还要关闭投机并确认硬件支持。`512` 维特殊回退先于图模式判定。其余常规头维在 `A2/A3` 上须设 `FULL_DECODE_ONLY`，分配时 `runtime_shape=None` 只检查 `pa_shape_list` 非空，执行时再匹配实际批宽。

```bash
vllm serve Qwen/Qwen3-8B \
  --gpu-memory-utilization 0.85 \
  --compilation-config '{"cudagraph_mode": "FULL_DECODE_ONLY"}' \
  --additional-config '{"pa_shape_list": [1, 2, 4, 8]}'
```

2. **RL 训推一致（`A2/A3` 装好 `flash_attn_npu` 后开启 `rl_config` 双开关 + 必配 `PIECEWISE` 分段图；需批不变时在同一 `rl_config` 追加 `"enable_batch_invariant": true`，无需另设 `VLLM_BATCH_INVARIANT`）**：

```bash
vllm serve Qwen/Qwen3-8B \
  --gpu-memory-utilization 0.85 \
  --additional-config '{"rl_config": {"enabled": true, "enable_training_consistency": true}}' \
  --compilation-config '{"cudagraph_mode": "PIECEWISE"}'
```

注意力后端初始化与校验期的七类真实拦截行为汇总如下：

| 校验位置 | 触发条件 | 抛出的异常或日志行为 |
| --- | --- | --- |
| `NPUPlatform` 配置检查 | 手工传入 `--attention-backend`（如 `FLASH_ATTN`） | 打印接管日志并将 `att_config.backend` 重置为 `None`（切 `FA3` 必须走 `rl_config`） |
| `_validate_fa3_backend` | 未同时开启 `rl_config.enabled` 与 `enable_training_consistency`。开启 `PCP` 时另走后端表，绕过此项校验 | 打印日志不启用 `FA3`，继续检查其他后端 |
| `_validate_fa3_backend` | 开启训推一致但模型属于 MLA 或稀疏注意力 | `ValueError: FA3 backend does not support MLA and SFA.` |
| `_validate_fa3_backend` | 未安装 `flash_attn_npu_v3` 或缺少 `flash_attn_with_kvcache` | 抛出 `ValueError` 提示安装或核对 `flash_attn_npu_v3` 版本 |
| `AscendFAImpl.__init__` | 模型含滑动窗口（`sliding_window is not None`） | `ValueError: AscendFAImpl does not support sliding window attention...` |
| `AscendFAImpl.__init__` | 未开 `enforce_eager` 且 `cudagraph_mode == FULL_DECODE_ONLY` | `ValueError: AscendFAImpl does not support ACL graph capture with FULL_DECODE_ONLY mode...` |
| `AscendAttentionBackendImpl.__init__` | 既无 ModelSlim `C8` 校准也未走 MXFP 量化的 GQA 模型强传 `--kv-cache-dtype int8` | `ValueError: The current GQA-related models adopt static quantization...` |

## 对照源码

### 源码位置

- **算法原论文与官方特性指南**：FlashAttention 片上分块与 Online Softmax 复杂度推导见 Dao 等原论文[S1]；Hopper GPU 上的 FlashAttention-3 设计对照见 Shah 等论文[S2]；昇腾 `FA3` 训推一致定位、`PIECEWISE` 启动示例、不支持滑窗 / ALiBi / Softcapping / `FP8` 与 Host 侧 tiling 限制见 `flash_attention.md`[S3]；`ACLGraph`、`FULL_DECODE_ONLY` 与 `PIECEWISE` 编译运行差异见 `graph_mode.md`[S4]。单层 `Qwen3-8B` 在 $N=32768$ 下 `64 GiB` 分数表与四数两分块重标定数值由张量形状及 Softmax 定义直接算出[D]。
- **平台后端选择与 `FA3` 校验门禁（`v0.34.0`）**：`NPUPlatform.get_attn_backend_cls` 对 `FA3`、标准后端、`310P` 与 `PCP` 表的路由、重置手工 `att_config.backend = None`、`PIECEWISE` `splitting_ops` 及 `_validate_fa3_backend` 双开关校验均位于 `platform.py`[C5]。
- **`FIA`、`PA`、`FA3` 与兼容硬件实现（`v0.34.0`）**：`full_graph_fia` / `_v2` / `full_graph_pa` 全图捕获、`_get_fia_params`、`forward_paged_attention`、`forward_impl` 分流、C8 静态量化与 `get_kv_cache_shape` 位于 `attention_v1.py`[C6]；`using_paged_attention`、`requires_contiguous_pa_kv_cache` 与 `merge_prefill_chunks` 调用 `npu_attention_update` 见 `attention/utils.py`[C7]；`AscendFABackend` 与 `AscendFAImpl`（块长 `128`、拒滑窗与 `FULL_DECODE_ONLY`、混合批拆两段）见 `fa3_v1.py`[C8]；`310P` 兼容栈见 `_310p/attention/attention_v1.py`[C9]，`head_size == 512` 回退 `npu_fusion_attention` 见 `device/utils.py`[C10]，多模态视觉残留 `npu_prompt_flash_attention` 见 `rel_pos_attention.py`[C11]。
- **910B3 页交错 KV 视图与 `CANN 9.3.0` 图模式零连续化实测**：`04_full_graph_kv_slice` 三档设备时间线（`eager_u075` 仅 `72` 次小激活 `aclnnContiguous_Slice` `190.68 µs` / `0.304%`，`full_u075` 与 `full_and_piecewise_u085` 均精确 `0` 次 / `0.0%`，三档 `whole_pool_kv_slice_detected = false`）见 `sources` 第 14 项[M14]；单卡 `Qwen3-8B` 五档 ACLGraph 吞吐矩阵（`Eager` `118.49` → `PIECEWISE` `313.10` → `FULL` `570.32 tok/s`）见第 15 项[M15]；MRV2 的 `_reshape_combined_attention_kv_cache` 和 `torch.as_strided` 见 `worker/v2/attn_utils.py`[C12]，仅 `block_table is None` 显式 `.contiguous()` 位于 `device_op.py`[C13]。`FA3` 与独立 `PA` 相对 `FIA` 的端到端性能落差目前暂无本站 `Ascend 910B3` 真机实测，属待核边界[I]。
