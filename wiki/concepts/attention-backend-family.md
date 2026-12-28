---
id: attention-backend-family
title: 注意力后端：模型机制、状态布局与设备实现的连接
type: concept
legacyAnchors:
  放到-glm-双机一个-token-走过-45-层要问-45-次: 混合模型的多后端与缓存分组扩展
  线性状态与稀疏历史怎样共用一个-runner: 混合模型的多后端与缓存分组扩展
  一个稀疏-mla-层其实注册了三个条目: 混合模型的多后端与缓存分组扩展
  kda-的昇腾实现是按上游版本注册的: 混合模型的多后端与缓存分组扩展
  算子注册表中的上游版本门控: 混合模型的多后端与缓存分组扩展
  pcp-大于-1-会被当场拒绝: 混合模型的多后端与缓存分组扩展
  上下文并行-pcp-与-dcp-的分层限制: 混合模型的多后端与缓存分组扩展
  常见误解: 后端选路约束与报错核对
  生产边界与防坑速查表: 后端选路约束与报错核对
summary: >-
  注意力后端连接模型层与设备算子：每层声明自己的注意力机制，平台选择树决定状态布局、元数据格式与底层算子选路。标准 Qwen3-8B 全 36 层分组查询注意力统一绑定 AscendAttentionBackend 并共用一份元数据；混合架构则按「后端类名 + 缓存规格」归组并行协同。
aliases:
  - attention backend
  - 注意力后端
  - AttentionBackend
  - metadata builder
  - IndexerKPoolMLA
  - Kimi KDA
  - AscendGDNAttentionBackend
  - AscendIndexerKPoolMLABackend
  - attention group
  - 注意力组
  - AscendFAImpl
  - flash_attn_npu_v3
  - flash_attn_npu
  - flash_attn_with_kvcache
  - _validate_fa3_backend
  - 训推一致
  - 训练推理一致
  - enable_training_consistency
  - pa_shape_list
chapters:
  - '03'
order: 50
sources:
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L247-L290'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L2271-L2302'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L920-L1115'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L1248-L1268'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/utils.py#L355-L381'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/fa3_v1.py#L11-L140'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L6186-L6240'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/indexer_kpool.py#L484-L515'
  - 'vllm@ced6857a:vllm/v1/attention/selector.py#L54-L120'
  - 'vllm@ced6857a:vllm/config/attention.py#L35-L70'
  - 'vllm@ced6857a:vllm/model_executor/layers/attention/mla_attention.py#L488-L505'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/flash_attention.md#L1-L156'
  - 'https://arxiv.org/abs/2205.14135'
  - 'https://arxiv.org/abs/2407.08608'
  - 'raw:sha256-09edf6e76e4698e7dc9a9f1c5517fe527f3e05c8ca2e288d8ca828bd8072249d.md#L1-L152'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: npu-platform
    kind: builds-on
    note: 通用注意力后端经 NPUPlatform.get_attn_backend_cls 三级门控与三元组键（4 项映射表）查表选出
  - to: prepare-inputs-flow
    kind: builds-on
    note: Runner 准备输入的末尾按后端与缓存规格分组构造元数据，供本页各后端消费
  - to: attention-qkv
    kind: builds-on
    note: 后端要忠实实现已定义的注意力打分、缩放与因果掩码约束
  - to: ascend-flash-attention
    kind: builds-on
    note: 密集 MHA/GQA 下 FA、FIA、PA 与 FA3 算子族的片上 Tiling 与执行选路在那页展开
  - to: mla
    kind: builds-on
    note: 理解潜向量压缩与矩阵吸收，才能区分 MLA、SFA 与 DSA 后端的缓存布局
  - to: linear-attention
    kind: builds-on
    note: 线性注意力的递推与短卷积状态走独立直报后端，不按位置页存 K/V
  - to: sparse-attention
    kind: builds-on
    note: 稀疏选块索引与位置清单的算子约定在那一页展开
  - to: kv-cache-spec
    kind: builds-on
    note: Runner 归拢注意力组所用的分组键正来自该页讲的缓存规格（spec）
contradicts: []
updated: '2026-12-03'
origin: gap
rawSources:
  - >-
    raw/sha256-09edf6e76e4698e7dc9a9f1c5517fe527f3e05c8ca2e288d8ca828bd8072249d.md
  - >-
    raw/sha256-850b6caa1d5a8526fd441a2cebd55b2c9e0ad849fb3c3b07fde7b0cc941b8361.md
---

## 这一层的注意力，最后是谁在算？

模型层在代码中只声明自己采用哪种注意力机制；至于用哪份状态布局、按什么格式组织这批切词单元（token）的寻址元数据、最终调用哪颗芯片算子，全部由**注意力后端（attention backend）**接管。先看最常见的标准同构模型：`v0.30.0` 主基线下的 **`Qwen3-8B`** 全 36 层均采用分组查询注意力（**GQA**，`32Q:8KV` 表示每 4 个查询头共享 1 组键值头，单头维度 `128`）：

```wiki-diagram
file: attention-backend-choice-qwen3
```

在这条同规格路径里，36 层的注意力机制与缓存规格完全一致，平台入口 `NPUPlatform.get_attn_backend_cls` 将它们统一绑定到默认密集注意力后端 **`AscendAttentionBackend`**。每步前向时，单卡模型运行器（Runner）只需构建 **1 份昇腾注意力元数据 `AscendMetadata`** 和 1 套写入槽位表（`slot_mapping`）/ 块表供 36 层共用（若模型混有滑动窗口注意力 **SWA** 等不同缓存规格，则会拆成多份元数据；多模态视觉编码器 **ViT** 则走不进语言缓存池的独立注意力路径，见[多模态视觉编码与特征缓存](multimodal-encoder-cache.md)）。

再往底层算子走，一个高频误区是以为“进入逐词生成（Decode）就会自动切到分页注意力算子 **PA**（`PagedAttention`）”。实际上 **`AscendAttentionBackend` 默认把预填充（Prefill）、混合批乃至常规 Decode 全部交给融合推理注意力算子 FIA（`FusedInferAttentionScore`）执行**；只有同时满足纯 Decode 形态（`DecodeOnly`）、无滑动窗口、未开启投机解码、硬件支持 PA，且命中整图解码模式 `FULL_DECODE_ONLY` 与显式配置的 `pa_shape_list` 档位（或触发超宽头维回退）时，才会切到 **PA**。

在架构设计上，后端始终是**按层**挂载的：每一层独立声明自己的后端类。同构模型 36 层报出同一个名字，因此归并成 1 个注意力组；一旦换到混合架构（例如同时含线性注意力与稀疏多头潜在注意力），不同层就会在同一次前向里走上各自独立的后端与元数据分支。

## 为什么要专门分出这一层，代价是什么

分出注意力后端这一层，是为了同时吸收两类差异：

- **硬件算子差异**：同一个数学公式在不同代昇腾芯片（如 Atlas A2/A3、Ascend 950/A5、310P）上对应不同内核、内存排布与掩码参数。设备实现必须原样保持因果约束与请求隔离，只换执行路径——因此**后端决定结果对不对，绝不只是快不快**。
- **层间机制差异**：[密集注意力](attention-qkv.md)按位置读写键值向量（K/V），[压缩 MLA](mla.md) 存低秩潜向量，[稀疏注意力](sparse-attention.md)在此之上只读索引挑中的关键位置，[线性注意力](linear-attention.md)（如 **KDA**、**GDN**）则改用固定形状的二维递推状态与短卷积状态。它们保存与读取历史的方式完全不同。

对应的工程代价也有两条：一是**后端不能当速度插件随便换**，候选后端必须同时对齐「机制语义、状态布局、数值精度（dtype）、注意力头形状、并行与图模式」五项约束；二是**每多一种后端或缓存规格，调度与 Runner 侧就要多维护一套元数据构建器**。

## 昇腾平台怎样为每一层挑选后端？

把 `v0.30.0` 及后续版本里的昇腾后端选择逻辑摊开，共有**「模型层直报旁路」**与**「平台 `get_attn_backend_cls` 三级门控 + 三元组 4 项查表」**两条主线：

```wiki-diagram
file: attention-backend-family-fig-selector-tree
```

顺着决策树逐关核对：

1. **旁路：线性注意力层直报**：KDA / GDN（带遗忘门的线性注意力）等固定状态层不经过平台通用后端表，而是由模型层直接声明 `AscendGDNAttentionBackend` 等线性后端；它虽不按位置存 K/V，但固定形状的递推矩阵与短卷积状态（含为投机回退预留的多份副本）仍由 Runner 按独立缓存规格纳入统一缓存池分配管理。
2. **关口 1 · 前置特判（FA3 与后续新增快速分支）**：在 `v0.30.0` 中，未开启预填充上下文并行（PCP）且强化学习配置 `rl_config.enabled` 与 `rl_config.enable_training_consistency` 同为真时，命中训推一致专用后端 **`AscendFABackend`**（`fa3_v1`）。从 `v0.32.0rc` 起，该关口后继续依次尝试面向 A5 局部草稿的 CANN **FA**（`fa_v1`）与面向兼容模型的 **`flash_attention_v3`**，并对声明了 `supported_kv_cache_dtypes` 的后端校验缓存精度。
3. **关口 2 · 硬件兼容族（310P）**：若当前硬件画像属于 `COMPATIBILITY` 兼容族（如 Atlas 300I Duo / 310P），落入专用后端 `AscendAttentionBackend310`。
4. **关口 3 · 预填充上下文并行（`use_pcp`）**：开启 PCP 时改查独立的 MRV2 PCP 映射表，表内缺项直接抛 `NotImplementedError`。
5. **默认主干 · 三元组 `(use_mla, use_sparse, use_compress)` 四项映射表**：
   - `(False, False, False)` → **`AscendAttentionBackend`**（标准多头注意力 **MHA** / 分组查询 **GQA** / 多查询 **MQA**，如 `Qwen3-8B` / `Qwen3-30B-A3B`，默认走 FIA、按门控切 PA）；
   - `(True, False, False)` → **`AscendMLABackend`**（标准多头潜在注意力 MLA）；
   - `(True, True, False)` → **`AscendSFABackend`**（稀疏融合注意力 SFA）；
   - `(True, False, True)` → **`AscendDSABackend`**（动态稀疏注意力 **DSA**）。

### Runner 怎样把层归拢成组

后端不是每来一个 token 就逐层临时查表。Runner 在启动初始化时遍历每个缓存组内的层，查询各层报出的后端类，再用**「后端完整类名 + 缓存规格（[KV cache spec](kv-cache-spec.md)）」**作分组键将层归拢成若干注意力组，每组只建 1 个元数据构建器（metadata builder）。键相同的层共享同一次元数据构建，机制或规格不同的层自动落进不同组：

| Runner 提供的公共输入 | 后端元数据构建器据此确定什么 |
| --- | --- |
| 查询边界（`query_start_loc`）与有效 token 数 | 哪些行属于同一条请求、哪些是图补齐假行 |
| 已算长度（`seq_lens`）与当前位置 | 可见的因果历史长度及本步写入位置 |
| 块表（`block_table`）或状态页索引 | 从哪读取历史、向哪写入新状态 |
| 层结构与缓存规格 | 元数据字段布局、张量形状与算子选择 |
| 并行配置与图模式 | 局部切分方式、跨卡通信与兼容门控 |

## 如果模型是密集注意力：FA3 训推一致分支

**FlashAttention** 把 Q、K、V 分块装入贴近计算单元的片上缓存，逐块扫描历史 K/V 时在线维护每行的归一化统计量与输出累加值，避免把巨大的注意力打分矩阵写回高带宽显存（HBM）。它被称为“精确注意力”是指不做稀疏或低秩近似（有限浮点精度下仍存在舍入差异）。注意 FlashAttention-3 原论文讨论的是 NVIDIA Hopper GPU 的异步流水与低精度组织，不能直接照搬成昇腾芯片硬件机制（昇腾密集注意力算子族的片上切分详见[FlashAttention 与昇腾注意力算子族](ascend-flash-attention.md)）。

昇腾侧的 **FA3 适配层**（`fa3_v1.py`，即 `AscendFABackend` / `AscendFAImpl`）调用外部扩展包 `flash_attn_npu_v3` 中的 `flash_attn_with_kvcache` 算子，官方定位专用于强化学习（RL）场景下的**训练与推理数值对齐**而非通用线上加速（官方指南明示开启后可能带来性能下降；详见[训推联动](vllm-ascend-for-rl.md#为什么训推一致和批不变要分开选择)）：

- **缓存布局与块长**：`AscendFABackend` 声明缓存张量形状为 `[2, num_blocks, block_size, num_kv_heads, head_size]`（第 0 维区分 K 与 V），内核支持块长 `128`。
- **混合批拆分执行**：当同一批里混有 Decode 与 Prefill 请求时，`AscendFAImpl` 按元数据切分两段分别调用内核再按原序拼接——Decode 分支传 `causal=False`（每请求仅 1 个查询词，靠有效历史长度界定范围），Prefill 分支传 `causal=True`（注意多查询词的投机 Decode 仍需要逐查询因果约束，不能套用固定 `False`）。
- **图模式与特性限制**：`flash_attn_with_kvcache` 的分块（tiling）在主机侧计算，不能捕获进整图，因此 `AscendFAImpl` 构造期明确拒绝滑动窗口（`sliding_window`）以及非 eager 下的 `FULL_DECODE_ONLY`（官方指南推荐搭配分段图 `PIECEWISE`），同时不支持线性距离位置偏置（**ALiBi**）、注意力分数软截断（logit softcapping）与 8 位浮点（**FP8**）量化注意力。

## 混合模型的多后端与缓存分组扩展

同构模型全层共用 1 个后端，而异构混合模型（如同时包含线性注意力与稀疏多头潜在注意力的架构）则会打破“一模型一后端”和“一层一后端”两个直觉：

- **一层可注册多个缓存条目**：例如稀疏 MLA 层除了主注意力模块外，还可以挂载专管压缩索引池（indexer K pool）与尾状态的纯缓存模块——这些模块前向为空，却各自向 Runner 上报专用缓存后端，以便 Runner 按独立规格分配物理页（如同一层拆成三个分组键）。
- **版本门控与分层并行限制**：模型层经自定义算子表（`CustomOp`）替换成昇腾实现时，须核对目标版本是否带注册门控；开启上下文并行（PCP / DCP）前更必须逐类层核对——框架存在通用 PCP 管理器不等于混合模型的所有层都已放开，整座模型的并行上限受限于**最保守的那一类层**，只要同模型里任一线性层或索引器层尚未支持，整模启动或预填充即会被拒（例如 `v0.30.0` 下 KDA 与稀疏索引器均拒绝 PCP/DCP，自 `v0.32.0rc+` 起逐步放开 PCP 而仍拒绝 DCP）。

双机 16 卡异构模型（34 层 KDA + 11+1 层稀疏 MLA）的三条目缓存注册、2051 位置上界与 `33.6 / 370 MFLOP` 访存开销已完整归档至[GLM-5.3-Flash 分册一：133K 满长访存开销与注意力后端三条目注册](glm-5-3-flash-attention-and-dsa.md#133k-满长访存账与注意力后端三条目注册)。

## 后端选路约束与报错核对

| 边界项 / 高频踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **开 `rl_config` 训推一致 FA3 却配了 `FULL_DECODE_ONLY` 或滑窗** | `AscendFAImpl` 拒绝滑动窗口与非 eager 的 `FULL_DECODE_ONLY`，也拒绝 MLA / SFA | 改为 `PIECEWISE` 图模式或 eager；确认模型为密集 MHA/GQA 且已安装带 `flash_attn_with_kvcache` 的 `flash_attn_npu_v3` |
| **MLA / SFA 模型强开 FA3 训推一致** | `_validate_fa3_backend` 直接抛出 `ValueError: FA3 backend does not support MLA and SFA.` | 仅在密集 MHA/GQA 模型启用 `fa3_v1` |
| **期望 Decode 走 PA 算子却一直留在 FIA** | 须同时满足 `DecodeOnly`、无滑窗、无投机、`FULL_DECODE_ONLY` 且 `num_tokens` 命中显式配置的 `pa_shape_list` | 在 `--additional-config` 配置 `pa_shape_list` 并核对图模式与模型特性 |
| **稀疏索引器或线性层下盲目开启 PCP / DCP** | `v0.30.0` 下 KDA 预填充与 `Glm5NextKPoolIndexerBackend` 均拒绝 `PCP > 1` / `DCP > 1`（`v0.34.0+` 仍拒 DCP） | 先逐类层核对版本支持矩阵，不可仅凭平台支持通用 PCP 推断整模可用 |
| **自定义层或缓存模块重名注册** | 前向上下文对所有注意力层与纯缓存层做唯一名校验，重名抛 `ValueError: Duplicate layer name` | 为同一层下挂的辅助缓存模块分配全局唯一 `prefix` / 名称 |
| **向不支持的后端传 `--kv-cache-dtype`（`v0.32.0rc+`）** | `v0.32.0rc+` 的 `get_attn_backend_cls` 对声明了 `supported_kv_cache_dtypes` 的后端自动校验缓存精度 | 按报错提示里的可用精度列表调整 `--kv-cache-dtype` |

## 对照源码

### 怎么开与报错核对

通用注意力后端通过上游 `AttentionConfig.backend`（默认 `"auto"` 或 `None` 自动选择）进入平台 `NPUPlatform.get_attn_backend_cls`[C9]；`v0.30.0` 下开启 `fa3_v1` 须关闭 PCP 并同时置 `rl_config.enabled = True` 与 `rl_config.enable_training_consistency = True`[C1]。典型报错包括：MLA/SFA 请求 FA3 报 `FA3 backend does not support MLA and SFA.`，缺包或缺少 `flash_attn_with_kvcache` 抛 `ValueError`，滑窗或非 eager `FULL_DECODE_ONLY` 在 `AscendFAImpl.__init__` 被拒[C2]；稀疏索引器在 `v0.30.0` 构造期拒绝 PCP/DCP[C8]。

### 源码位置

- **平台选择树与 FA3 校验（`v0.30.0`）**：`NPUPlatform.get_attn_backend_cls`（FA3、310P 兼容族、MRV2 PCP 与三元组 4 项表）及 `_validate_fa3_backend` 见 `platform.py`[C1]；上游选择入口与配置见 `selector.py`、`attention.py` 与 `mla_attention.py`[C10]。
- **密集 FIA / PA 门控、FA3 适配与 Runner 分组**：`AscendAttentionBackend` 执行路径与 PA 门控见 `attention_v1.py` 与 `attention/utils.py`[C4][C5]；`AscendFABackend` / `AscendFAImpl` 见 `fa3_v1.py`[C6]；Runner 按「类名 + 缓存规格」归拢注意力组见 `model_runner_v1.py`[C7]；稀疏索引器 PCP/DCP 校验见 `indexer_kpool.py`。
- **文档、论文与口径说明**：昇腾 FA3 使用限制与 `PIECEWISE` 建议见官方功能指南[S12]，FlashAttention 与 FlashAttention-3 原论文见[S13][S14]，离线核验底稿见快照[S15]。`Qwen3-8B` 36 层同构归入单组及 FIA/PA 门控逻辑由源码推出[D]；实际安装环境中 `flash_attn_npu_v3` 扩展包可用性与性能开销变化须在目标机器实测确认[I]。
