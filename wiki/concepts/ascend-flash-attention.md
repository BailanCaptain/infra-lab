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
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L294-L703
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L751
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

## 实测劣化剖析：页交错 KV 布局为何在 FIA 内部触发整池连续化？

传入了 `block_table`，`FIA` 就只会搬运当前请求实际命中的那几个物理块吗？在 `Ascend 910B3`（历史环境 `CANN 9.1.0`，详见 [昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）的普通 GQA **Eager Decode** 真机采集里，答案恰恰相反——**页交错非连续 KV 视图与 `FIA` 内部前置连续化相撞，触发了按整卡总块数线性膨胀的整池拷贝开销**：

```wiki-diagram
file: afa-fig-kv-interleaved-contiguous-tax
```

1. **分配端页交错步长 `(H, 2H)` 令 `K / V` 视图跨页非连续**：实测中的普通 GQA 层分配单块共享显存，再用 `torch.as_strided` 将 `[2, num_blocks, block_size, kv_heads, head_dim]` 前两维步长设为 `(H, 2H)`（$H = \text{block\_size} \times \text{kv\_heads} \times \text{head\_dim}$），物理上每页 $K$ 紧挨同页 $V$。单独切出 `kv_cache[0]` 或 `kv_cache[1]` 时跨页不连续（线上 `Qwen3-8B` DEBUG 日志：`shape=(2, 2064, 128, 8, 128)`、`stride=(131072, 262144, 1024, 128, 1)`、`k/v_contiguous=False`）。MRV2 的组合缓存仍可形成这种视图。第二个步长取每个内核块的实际字节跨度除以元素字节数，只有紧密排列时才等于 `2H`。
2. **执行端 `FIA` 内部触发 `2×` 整池大 `Slice`**：虽然 Python 层仅在 `block_table is None` 时显式调 `.contiguous()`，但两份 Eager Profiler 轨迹证实有块表的 Decode 在 `aclnnInnerFusedInferAttentionScore` 内部调用了 `aclnnContiguous_SliceAiCore_Slice`（`ScatterPaKvCache → 大 Slice → 大 Slice → FIA`，`aiv_mte2_ratio 0.985~0.993`、`aiv_vec_ratio = 0`），无视实际命中块数把整池复制一遍（无块表首步 Prefill 未触发）：

| 910B3 Eager 实测对照（1 步 Prefill + 2 步 Decode） | `Qwen3-8B`（36 层，`u=0.75`，`1,678` 块） | 2 层裁剪 MoE（`u=0.60`，dummy 权重，`66,139` 块） |
| --- | --- | --- |
| 整池大 `Slice` 触发次数与单次耗时 | `144 / 144` 次（每 Decode 步 `72` 次），`593.60 ~ 691.48 µs` | `8 / 8` 次（每 Decode 步 `4` 次），**`13.45 ~ 13.67 ms`** |
| 每 Decode 步大 `Slice` 合计耗时与最低读写量 | **`46.16 ms / 步`**，最低读写 **`58.992 GiB`**（`1.372 TB/s`） | **`54.23 / 54.28 ms / 步`**，最低读写 **`64.589 GiB`**（`1.278 TB/s`） |
| `FIA` 真实计算核（3 步合计） vs 大 `Slice` | `108` 次 `FIA` 核仅 **`2.356 ms`**（占父算子 `2.5%`）；大 `Slice` 占 `97.5%` | `6` 次 `FIA` 核仅 **`0.145 ms`**（父算子 `108.648 ms` 中大 `Slice` 占 `108.503 ms`） |
| 整池大 `Slice` 占 `op_statistic` 全部设备算子时间 | **`62.220%`**（全部 `290` 次 `Slice` 占 `62.463%`） | **`95.990%`**（总共 `18` 次 `Slice`，单视图 `8.074 GiB` 为 `8B` 的 `19.71×`，在其余维度不变时，整池视图大小随块数线性增加） |

右列约 `96%` 来自两层裁剪模型和占位权重，不能直接外推到完整 `48` 层模型。线上池名义容量为 `264,192` 格，即使活跃位置很少，若拷贝整池，仍按池大小付费。

严格区分**已实测事实**与**待线上设备时间线验证的条件假设**：线上 `Qwen3-8B` `TP=1`（`u=0.85`、`2,064` 块 `36.28 GiB`）实测运行在 `FULL` 整图下，`c=1 → c=16` 时 `TPOT` 仅从 `78.54` 微增至 `80.77 ms`（增加 `2.23 ms`，即 `+2.84%`）、吞吐升 `15.3×` 至 `195.28 tok/s`。**若** `FULL` 整图重放同等整池连续化（按 `1.372 TB/s` 条件外推 `2,064` 块约 `56.77 ms/步`，相当于 `78.54 ms` 的 `72.3%`，且 `TP=1→8` 权重省出显存回填 KV 池至 `49.27 GiB` 时条件外推升至 `77.09 ms`，与 [TP 负扩展剖析](tensor-parallel.md#ascend-910b3-实测qwen3-8b-从-tp1-扩到-tp8-为何出现负扩展)趋势吻合），因当前缺少同配置 `FULL` 回放的设备 kernel 时间线，线上 `FULL` 图内是否实际重放整池拷贝仍属**待验证条件假设**，不可当作既成定论。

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
- **910B3 非连续页交错 KV 实测与源码锚点**：线上 `shape=(2, 2064, 128, 8, 128)` / `k/v_contiguous=False`、Eager 三步轨迹中 `Qwen3-8B`（`46.16 ms/步`，2 步 `144` 次占 3 步总算子 `62.220%`；3 步 `108` 次 `FIA 2.356 ms`）与 2 层裁剪 MoE（单次 `13.67 ms`，占 `95.990%`）实测归档见 `sources` 第 14 项[M14]；`Qwen3-8B` `TP=1` `c=1→c=16` 线上 `TPOT` 与吞吐实测见第 15 项[M15]；MRV2 的 `_reshape_combined_attention_kv_cache` 和 `torch.as_strided` 见 `worker/v2/attn_utils.py`[C12]，仅 `block_table is None` 显式 `.contiguous()` 位于 `device_op.py`[C13]。线上 `FULL` 图是否重放整池复制、批内整池拷贝摊销、按 Eager 速率外推的 `56.77 ms` 以及 `FA3` 与 `PA` 相对 `FIA` 的端到端性能落差目前均暂无本站 `Ascend 910B3` 真机实测，属待核边界[I]。
