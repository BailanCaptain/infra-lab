---
id: chunked-prefill
title: Chunked prefill：长提示词分几步算完，正在生成的请求不被卡住
type: feature
origin: gap
summary: >-
  Chunked prefill 让调度器在长提示词装不下本步剩余预算时按预算分段计算、跨段延续 KV 历史或递推状态，仅最后一段产出首个输出 token；它在不拆实例的前提下压低同批 decode 停顿，代价是长请求首字更晚、前缀历史跨段重读与试跑激活峰值耦合。
aliases:
  - Chunked Prefill
  - 分块预填充
  - 分块 Prefill
chapters:
  - '02'
sources:
  - 'https://arxiv.org/abs/2308.16369'
  - 'vllm@62d4bc3c:docs/configuration/optimization.md#L87-L110'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L561-L685'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1034-L1095'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1520-L1550'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L340-L527'
  - 'vllm@ced6857a:vllm/config/scheduler.py#L70-L95'
  - 'vllm@ced6857a:vllm/config/scheduler.py#L185-L194'
  - 'vllm@62d4bc3c:vllm/config/scheduler.py#L353-L381'
  - 'vllm@ced6857a:vllm/engine/arg_utils.py#L2705-L2816'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L3188-L3278'
  - 'vllm@ced6857a:vllm/distributed/utils.py#L127-L160'
  - 'vllm@ced6857a:vllm/model_executor/models/config.py#L635-L650'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L397-L411'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1075-L1115'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L712-L736'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L888-L900'
  - 'vllm-ascend@c09d3e20:vllm_ascend/core/scheduler_profiling_chunk.py#L107-L115'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1479-L1488'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1706-L1734'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L3038-L3043'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L567-L637'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L1482-L1553'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/batch_invariance.md#L84-L195'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/dynamic_chunk_pipeline_parallel.md#L196-L208'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/pipeline_parallel.md#L170-L247'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1750-L1795'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L712-L717'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: prefill
    kind: variant-of
    note: 同一条请求的 prefill 分到几步做，只有最后一段产出首个 token
  - to: continuous-batching
    kind: builds-on
    note: 复用 waiting 与 running 两队列及单步进度差公式，把长提示词余量拼进同轮迭代混跑
  - to: paged-attention
    kind: builds-on
    note: 前序段落算出的 KV 按分页块留在显存，后续分块直接跨段读取而无需事后拼接结果
  - to: block-table
    kind: builds-on
    note: 分块切点不必对齐物理块边界，执行侧按步前已算进度编位置号并查块表定位写入槽位
contradicts: []
updated: '2026-12-12'
legacyAnchors:
  怎么开: 昇腾启动配置与报错边界核对
  两组可直接照抄的昇腾配置配方: 昇腾启动配置与报错边界核对
  生产边界与防坑速查表: 昇腾启动配置与报错边界核对
  常见误解: 历史状态必须跨段延续
  怎么切: 怎么切每一步都是同一道减法
  核心权衡: 代价在哪首个-token-更晚旧历史要再读几遍
  异构旗舰对照glm-双机与投机步下的分块账: 落到标准部署qwen3-8b-在-2048-预算下怎样切开-6000-词
  混合模型与投机步下的分块账尾状态尖峰从哪来: 落到标准部署qwen3-8b-在-2048-预算下怎样切开-6000-词
  放到-glm-双机20000-个-token-的提示词分三步: 落到标准部署qwen3-8b-在-2048-预算下怎样切开-6000-词
  20000-个-token-的提示词怎样按-814481443712-切三步: 落到标准部署qwen3-8b-在-2048-预算下怎样切开-6000-词
rawSources:
  - raw/sha256-a784826e7872c29e9344402dd0c34d9437753b13b503dd7eb663ea72c2414099.md
  - raw/sha256-ab8d477aec6bfdfa592d8282eafcfa581f0abbd5f9a7f08e30f386f9a7864ecd.md
  - raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

## 一条很长的提示词，能不能分几步算完？

线上推理服务最典型的突发卡顿，往往来自一条几万词的长提示词：它刚挤进前向计算，同批里正在流式吐字的其他请求就会瞬间卡住一两秒。在单实例混部架构里（与跳过重复开头的 [Prefix Caching](prefix-caching.md) 互补，也与物理拆池的 [PD 分离](pd-disaggregation.md) 互为路线选择），**Chunked Prefill（分块预填充，对标准解码器模型默认开启）** 正是给单步总位置数封顶的排班机制——先在同一条单卡执行轨道上对比未分块膨胀长步与按预算切块混编的时间轴差异：

```wiki-diagram
file: chunked-prefill-specimen-tollbooth
```

上图用两条在途解码配一条 `12` 词长提示（`6 + 6` 恰好切两整段）建立时间轴直觉。下面为了同时看清**余数尾段**的收尾规则，把新请求 `C` 的待算提示词增加 `2` 个位置变成 **`14` 词**（`0–13`），预算仍封顶 `8` 格，并发名额放宽到至少 `3` 个（`max_num_seqs >= 3`）并假设缓存块充足，`A`、`B` 两条请求已在 Decode 阶段每步各占 `1` 格：

```wiki-diagram
file: chunked-prefill
```

- **先保在跑的 `A`、`B`**：它们各拿 `1` 格，`8` 格预算还剩 `6` 格，全部分给 `C`。
- **`C` 的 `14` 个位置拆三步（`6 + 6 + 2`）算完**：第 1 步算 `0–5`，第 2 步算 `6–11`，第 3 步算 `12–13`。第 2 段从位置 `6` 接着编号，直接读取第 1 段留在缓存里的历史。
- **只有最后一段产出首词 `y₀`**：前两步末尾在 `C` 段尾位置选出的临时 token 直接丢弃；第 3 步算完位置 `13` 选出的 `y₀` 才是 `C` 的第 1 个输出词。
- **第 4 步起 `C` 转入 Decode**：送进 `y₀`，与 `A`、`B` 一样每步占 `1` 格；全程 `4` 步里 `A`、`B` 一步也没停。

## 为什么要切：不切的话，一步会被一条长提示词撑大

如果手动关闭分块（且单条上限保持默认 `0`），提示词就必须一步算完——不仅要求单步预算不得小于 `max_model_len`（否则启动直接抛 `ValueError`），`C` 进场那一步也会陡然膨胀（甚至因 `waiting` 队首装不下本步余量而触发队首阻塞，挡住后面排队的短请求）：

$$N_{\text{不切}} = 1 + 1 + 14 = 16\text{ 个位置}, \qquad N_{\text{切开}} = 1 + 1 + 6 = 8\text{ 个位置}$$

| 调度方式（示意：`A、B` 各占 `1` 格，`C` 提示词 `14` 格） | `C` 进场当步总位置数 | 对同批 `A、B` 词间间隔（ITL）的影响 |
| --- | --- | --- |
| **不切（`C` 一步算完）** | `1 + 1 + 14 = 16` 格 | `A、B` 虽只算 `1` 格，也得陪等整步 `16` 格算完才拿到下一词 |
| **切开（每步封顶 `8` 格）** | `1 + 1 + 6 = 8` 格 | 长提示词摊进 `3` 步，每步最多 `8` 格，`A、B` 照常流式推进 |

分块同时让偏带宽受限的 Decode 步拼入一段提示词，提高权重矩阵复用率（见 [Prefill 与 Decode](prefill.md#为什么把已知的位置合成一步代价在哪)）。但要注意两面边界：① 在昇腾 `FULL_DECODE_ONLY` [ACLGraph](acl-graph.md) 模式下，新到零历史提示词或宽度不整齐的混合批会贴 `ChunkedPrefill` 标签退回 Eager 执行（常规非混合模型关闭 DCP 时，已有历史且每条恰好等宽等于 `uniform_decode_query_len` 的续算批仍可能满足 `uniform_decode`；非 MTP 投机验证时 `self.attn_state` 可为 `ChunkedPrefill`，但 `_build_attn_state` 局部状态仍为 `SpecDecoding` 且 `with_prefill=False`）；② **预算封住的是一步算多少个位置，不是一步花多少毫秒**（真实毫秒耗时仍随模型结构、历史长度与通信变化）。

## 代价在哪：首个 token 更晚，旧历史要再读几遍

切开长提示词既不会减少因果注意力总计算量，也**绝非切得越碎越好**，代价集中在三处：

1. **长请求自己的首字更晚（拉长 TTFT）**：`C` 从第 1 步拿首词推迟到第 3 步才拿 `y₀`（仅当剩余预算而非 `--long-prefill-token-threshold` 或空闲 KV 块成为截断瓶颈时，调大批预算才会直接缩短步数）。
2. **后续分段需重复读取前序历史**：在普通因果注意力下，`14` 个位置的因果打分总对数无论切不切恒为 $\sum_{i=1}^{14} i = 105$ 对；但按 `6、6、2` 切三步后，各步需覆盖的可见历史范围从一次 `14` 涨到 $6 + 12 + 14 = 32$，切得越碎，跨步重复读取历史 [KV cache](kv-cache.md) 的带宽开销越大。这里的 `32` 是三步可见范围的长度之和，不能当成 HBM 的实测读次数。
3. **步间调度与段末白采样杂活**：步数增多使每步调度、输入准备多跑几轮，且未完结分段末尾对最后 `1` 个位置多做一次词表投影和采样（仅白做这 `1` 个位置，非整段重跑）。

## 怎么切：每一步都是同一道减法

调度器内部没有单独的“切块开关”：每步先续 `running` 列表，再用剩余预算接纳 `waiting` 队列，对每条请求套用同一条差额公式（见[调度器](vllm-scheduler.md#调度器怎样排一步还差几个--截断--借块--记账)）：

$$\Delta n = \min(\text{应算总位置数} - \text{已算位置数},\ \text{剩余预算})$$

对照总预算 `8`（`A、B` 先扣 `2` 剩 `6`），`C` 的 `14` 个位置按 `6、6、2` 三步推进：

| 步序 | 步前已算与待补差额 | 本步分配算式 | 排批后调度计数与预算余量 |
| --- | --- | --- | --- |
| **第 1 步**（从 `waiting` 接纳） | 已算 `0`，差 `14` | $\min(14,\ 8 - 2) = 6$（位置 `0–5`） | 调度计数更至 `6`；整步用满 `8` |
| **第 2 步**（在 `running` 续跑） | 已算 `6`，差 `8` | $\min(8,\ 8 - 2) = 6$（位置 `6–11`） | 调度计数更至 `12`；整步用满 `8` |
| **第 3 步**（在 `running` 收尾） | 已算 `12`，差 `2` | $\min(2,\ 8 - 2) = 2$（位置 `12–13`） | 调度计数更至 `14`，产出 `y₀`；另有并发名额时余 `4` 可接新单 |

下面的精简伪代码展示了 `running` 先续、`waiting` 后接的截断顺序，以及排批完成即在 `_update_after_schedule` 推进调度计数的时机：

```python
scheduled = []  # (req, 步前已算位置, 本步排入位置数)
for req in running:  # 1. 先续已在 running 里的请求（含未算完的提示词续段）
    if token_budget <= 0:
        break
    need = req.num_tokens_with_spec - req.num_computed_tokens
    if 0 < long_prefill_token_threshold < need:
        need = long_prefill_token_threshold
    n = min(need, token_budget)
    token_budget -= n
    scheduled.append((req, req.num_computed_tokens, n))

for req in waiting:  # 2. 再用剩余 token_budget 接纳 waiting 新请求
    if token_budget <= 0:
        break
    need = req.num_tokens - req.num_computed_tokens
    if 0 < long_prefill_token_threshold < need:
        need = long_prefill_token_threshold
    if not enable_chunked_prefill and need > token_budget:
        break  # 关闭分块且截后仍超余量时，直接停止本步 waiting 接纳
    n = min(need, token_budget)
    token_budget -= n
    scheduled.append((req, req.num_computed_tokens, n))

for req, _, n in scheduled:  # 3. 排批完成后（_update_after_schedule）先更新调度计数
    req.num_computed_tokens += n
    req.is_prefill_chunk = req.num_computed_tokens < req.num_tokens
```

交付执行侧后，单步依次走过四道工序：

```wiki-diagram
file: chunked-prefill-flow
```

1. **调度**：定下本段位置数，预先更新 `num_computed_tokens` 并标记 `is_prefill_chunk`。
2. **准备输入**：执行侧按**步前已算位置**编排 `positions`（第 2 段编 `6..11` 而非从 `0` 重来）并查 [Block Table](block-table.md) 算写入槽位，本例有多位置分段，走 `ChunkedPrefill`。若全批每条只算一个位置，也可能被归为 `DecodeOnly`（见[输入准备](prepare-inputs-flow.md)）。
3. **前向**：普通注意力读取前序段落已落槽的 KV 与本段新 KV；[线性注意力](linear-attention.md)（如 KDA）则从上一段末状态原地续推。
4. **采样与丢弃**：由 `discard_requests_mask` 丢弃 `is_prefill_chunk` 未完结请求的临时采样词（若带随机种子则将 RNG 偏移回拨 `4`），直至末段正式交出 `y₀`。

## 历史状态必须跨段延续

分块预填充**没有任何“事后拼接几段结果”的步骤**——后一段直接建立在前序段落留下的状态之上：① **位置号与因果掩码连续**（位置 `6` 照常看 `0–6`，数学结果与一步算完一致）；② **状态按层类型延续**（标准注意力留逐位置 K/V，线性注意力留定长递推状态）；③ **同批多请求靠各自 `positions` 与块表严格隔离**。

### 细节：切点、单条上限和关掉分块

- **普通文本分段可以停在块内**：单步预算不要求对齐 `block_size`（一段可停在物理块中间，下一段接着写剩余空槽；开启分块时 `2048` 默认预算也照常跨多步跑完几万词 `max_model_len` 长文），开启 [Prefix Caching](prefix-caching.md) 时还会先跳过已命中满块，只对未命中后缀切块。混合模型用 `align` 时，非末段通常要把结束位置对齐到块边界。末段可以较短，若块长超过整步预算也允许先走不足一块的距离[^mm-align]。
- **单条请求单步配额 `--long-prefill-token-threshold`**：默认 `0`（不限，先入 `running` 的长请求会吃满余量；多条长单并不会自动均分预算）。设为正整数（如首节设 `4`，`C` 改按 `4, 4, 4, 2` 切四步）可在 `running` 与 `waiting` 两端先行截断单条配额，给后续请求留出空位（`v0.32.0rc+` 新增独跑免截断与自适应开关 `long_prefill_token_threshold_adaptive` 仅在正阈值下按 `max(阈值, input_budget // 请求数)` 兜底；`v0.34.0+` 补齐关分块时忽略该阈值的守卫）。
- **关闭分块与动态干扰项**：未传参时除生成式编码器-解码器外默认开启（对支持分块的模型手传关闭会打印崩溃/错数风险警告）；实际每步切块宽度还会随在跑数、空闲块余量、[投机解码](speculative-decoding.md)草稿预留槽、抢占及多 DP `prefill_schedule_interval` 节拍动态波动。

[^mm-align]: **混合模型 `align` 模式与多模态整张媒体边界**：① 若含线性注意力层的混合模型在开启 Prefix Caching 时回退 `mamba_cache_mode == "align"`，调度器通过 `_mamba_block_aligned_split` 处理非末段的结束边界，此时强关分块会在启动期触发断言 `Chunked prefill is required for mamba cache mode 'align'.`；② 多模态 ViT 编码器需整张媒体一次编码，默认跨步切分时由 [`EncoderCacheManager`](multimodal-encoder-cache.md#encodercachemanager-如何独立于文本-prefix-caching-复用特征) 引用计数保留特征，若开 `disable_chunked_mm_input` 或当步编码预算装不下整张媒体，切点自动回退至该媒体起点之前。

## 落到标准部署：Qwen3-8B 在 2048 预算下怎样切开 6,000 词？

把上面的 `min(差额, 余量)` 规则放到单卡 **`Qwen3-8B`**（BF16、单组 GQA、`block_size = 128`、在线默认 `max_num_batched_tokens = 2048`）上看真实切分：设 `running` 中已有 `2` 条普通 Decode 请求（占 `2` 格），新入一条 `6,000` token 长提示词（每步余量 `2,046` 格）：

| 步序（`Qwen3-8B`，总预算 `2048`） | `2` 条 Decode 占用 | 新提示词本步排入 | 步末累计已算与物理块（`128` 词/块） | 本步末状态与产出 |
| --- | --- | --- | --- | --- |
| **第 1 步** | `2` | `2,046`（位置 `0–2045`） | `2,046 / 6,000`；累计借 `16` 块 | Prefill 未完，段末采样丢弃 |
| **第 2 步** | `2` | `2,046`（位置 `2046–4091`） | `4,092 / 6,000`；累计借 `32` 块 | Prefill 未完，段末采样丢弃 |
| **第 3 步** | `2` | `1,908`（位置 `4092–5999`） | `6,000 / 6,000`；累计借 `47` 块 | Prefill 完结，产出首词 `y₀`；余 `138` 预算 |
| **第 4 步** | `2` | `1`（送入 `y₀`） | `6,001`；仍占 `47` 块 | 转入 Decode，与前 `2` 条同批推进 |

第 1 段 `2,046 = 15 × 128 + 126` 表示从零数的第 `15` 块已写偏移 `0..125`，下一格才是 `126`，第 2 段接着写完余下 `2` 格再借新块；`Qwen3-8B` 每块 `18 MiB`，三步平滑借至 `47` 块（`846 MiB`），约占单卡 `Ascend 910B3`（可见 `60.96 GiB`、`u=0.85`、权重 `15.29 GiB`、预算外录图 `2.59 GiB`，见[真机实测基线](../sources/ascend-910b3-measured-baseline.md)）`36.29 GiB` 可用 KV 池（`264,192 tokens`）的 `2.3%`（多缓存组异构混合模型的尾状态块尖峰另见 [GLM 双池状态分册](glm-5-3-flash-kv-and-mtp.md#混合模型批调度偏差与-kv-量化重定块推演)）。

### v0.30.0 通用预算博弈：2048 默认值、激活峰值与并行耦合

`max_num_batched_tokens` 从 CLI 解析到单步扣减受六条耦合规则支配（完整 6 分支求值树见[核心 CLI 参数](core-cli-params.md)）：

这里先让普通逐词请求各占一个位置。单条阈值只有在大于零时才参与取最小值，默认 `0` 表示不限。

```wiki-diagram
file: chunked-prefill-fig-budget-game
```

1. **昇腾 `vllm serve` 默认 `2048`**：CLI 解析时 `NPUPlatform.get_device_total_memory()` 抛 `NotImplementedError` 守卫回落 `device_memory = 0` 分支，在线默认 `2048 / 256`（离线 `LLM` 为 `8192 / 256`；吞吐模式仅翻倍未显式指定的默认值）。若通用逻辑能拿到实际容量，在线预算在至少 `160 GiB` 时为 `16384`，在 `70` 至不足 `160 GiB` 且非 A100 时为 `8192`。
2. **两类自动抬下限**：未手传批预算时，`--no-enable-chunked-prefill` 自动抬至 `>= max_model_len`（手传且更小直接抛 `ValueError: max_num_batched_tokens (...) is smaller than max_model_len (...)`）；不可切块多模态前缀模型（如 Gemma 4 `is_mm_prefix_lm`）经 `_get_min_mm_batched_tokens` 抬至单项媒体最低下限。
3. **先按队列处理运行中请求**。其中也有未算完的长提示。普通逐词请求通常占一个位置，若另有 `K` 枚实际草稿且剩余预算足够，才按 `1 + K` 个位置算。 [批作业感知调度器](batch-job-aware-scheduler.md)的块预留逻辑需要另行启用，默认不会接管这段调度。
4. **`profile_run()` 激活峰值反向挤压 KV 池**：启动期按满宽 `max_num_tokens` 跑摸底前向，盲目把批预算拉到 `16384 / 32768` 会抬高激活峰值、等量挤占固定 $M_{\text{total}} \times u$ 内的可用 KV 块池（见 [KV cache 显存预算](kv-cache-memory-profiling.md)）。
5. **`SP + PCP > 1` 告警后向上取整**：开启[预填充上下文并行（PCP）](context-parallel.md)与[序列并行（SP）](sequence-parallel.md)时，`AscendConfig` 打印 `warning_once` 并向上取整为 $B'_{\text{tokens}} = \lceil B_{\text{tokens}} / (\text{TP} \times \text{PCP}) \rceil \times (\text{TP} \times \text{PCP})$。
6. **`PP > 1` 与动态分块流水线（CPP）**：[流水线并行](pipeline-parallel.md)非末级省去全词表 `logits` 峰值；`v0.30.0` 下叠加 [CPP](dynamic-chunked-pp.md)（[`profiling_chunk_config`](../params/profiling-chunk-config.md)，建议预算放宽 `2~4×`，初始预算小于 `min_chunk` 时先告警并降低 `min_chunk`，再处理 SP 与 PCP 的预算取整）严禁 `pp <= 1`、严禁与 [`enable_balance_scheduling`](balance-scheduling.md) / [`dyntra_lb_config`](dyntra-lb.md) 同开，且在 MRV1 下与 `async_scheduling` 互斥（配异步须切 `VLLM_USE_V2_MODEL_RUNNER=1`；`v0.34.0+` 已移除 CPP）。

## 昇腾启动配置与报错边界核对

1. **单卡 `Qwen3-8B` 长文与在线对话混部（放宽预算至 `8192` + 单条阈值 `4096` 防单请求霸占余量）**：

```bash
export ASCEND_RT_VISIBLE_DEVICES=0
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-8B \
    --served-model-name qwen3-8b \
    --tensor-parallel-size 1 \
    --gpu-memory-utilization 0.85 \
    --max-model-len 16384 \
    --max-num-seqs 128 \
    --max-num-batched-tokens 8192 \
    --long-prefill-token-threshold 4096 \
    --enable-prefix-caching \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'
```

2. **逐位确定性（`batch_invariance`）场景显式关闭分块**（自建环境须先安装匹配的 `batch_invariant_ops`。官方确定性镜像预装 `batch_invariant_ops` 但编译期环境变量不留存至运行期，必须显式 `export VLLM_BATCH_INVARIANT=1`，同时关闭分块预填充与前缀缓存、锁定 `--block-size 128`、令批预算 `>= max_model_len` 并收紧 `--max-num-seqs` 避免满池抢占破坏确定性）：

```bash
export ASCEND_RT_VISIBLE_DEVICES=0
export VLLM_BATCH_INVARIANT=1
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-8B \
    --served-model-name qwen3-8b-det \
    --tensor-parallel-size 1 \
    --gpu-memory-utilization 0.85 \
    --no-enable-chunked-prefill \
    --no-enable-prefix-caching \
    --block-size 128 \
    --max-model-len 8192 \
    --max-num-batched-tokens 8192 \
    --max-num-seqs 64
```

放宽 `--max-num-batched-tokens` 后务必在启动日志核对 `Actual usage` 与 `Available KV cache memory`。若预算和显存余量无法同时满足，可按业务允许的最长输入输出总长度降低 `--max-model-len`（若需进一步按短请求排优可评估[短请求优先](short-request-first.md)）。

## 对照源码

### 源码位置

以下列出 `v0.30.0` 主基线（`vllm@ced6857a` + `vllm-ascend@c09d3e20`）的核心源码与文档落点；`v0.30.0 / v0.32.0rc / v0.34.0 / main` 四版本演进矩阵与升级关注点见上方版本切片（完整调度器参数入口另见 [Scheduler 参数参考](vllm-scheduler.md#怎么开)与[核心 CLI 参数](core-cli-params.md)）：

- **原理、优化文档与调度切分**：SARATHI 论文提出长 Prefill 切块与 Decode 混批[S1]；上游优化文档总结批预算对 TTFT 与 ITL 的双向权衡[S2]；`Scheduler.schedule` 的 `running` 扣额与预算截断位于 `scheduler.py`[C3]（`waiting` 接纳与关分块 `break` 见来源 4，`_mamba_block_aligned_split` 见来源 6，多模态 `disable_chunked_mm_input` 与编码器预算回退见来源 27），`_update_after_schedule` 步前推进 `num_computed_tokens` 与 `is_prefill_chunk` 见同文件后段[C5]。
- **默认启用、6 分支求值与并行取整**：`SchedulerConfig` 打印 `Chunked prefill is enabled with max_num_batched_tokens=%d.` 并在 `verify_max_model_len` 拦截关分块且预算小于 `max_model_len` 的配置[C9]（按模型能力自动启用与手动关分块告警见来源 10）；`_set_default_max_num_seqs_and_batched_tokens_args` 覆盖关分块抬下限与多模态整图保底（如 Gemma 4）等 6 分支[C11]（`SchedulerConfig` 阈值与 `prefill_schedule_interval` 见来源 7–8，`get_pp_indices` 见来源 12，`refresh_block_size` 见来源 23）；`NPUPlatform.get_device_total_memory` 初始化前抛 `NotImplementedError` 使 `vllm serve` 回落 `2048` / `256`[C14]；`SP + PCP > 1` 打印 `warning_once` 后向上取整至 `tp × pcp`[C17]。
- **显存耦合、执行标签与硬性拦截**：`NPUWorker.determine_available_memory` 经 `profile_run()` 扣除满宽批预算激活峰值[C22]；`model_runner_v1.py` 计算 `discard_requests_mask` 丢弃未完段采样[C19]（`AscendAttentionState` 构建与带种子 RNG 偏移回拨 `4` 见来源 20–21）；混合模型 `mamba_cache_mode == "align"` 强关分块触发断言[C13]；`v0.30.0` `profiling_chunk_config` 与异步 MRV1/`dyntra_lb` 校验位于 `platform.py`[C15]（`pp <= 1`、均衡调度互斥与 `min_chunk` 截断见来源 16，`ProfilingChunkScheduler` 入口见来源 18），`batch_invariance` 的 `VLLM_BATCH_INVARIANT=1` / 关分块要求、CPP 预算放大建议与 `PP > 1` 划层分别见昇腾文档[S24][S25][S26]。
- **算例口径、实测基线与待核项**：每步预算 `8`（`A/B` 各 `1`、`C` `14 → 6, 6, 2`）为教学设定[A]；`Qwen3-8B` 在 `2,048` 预算下切分 `6,000` 词为 `2,046 / 2,046 / 1,908` 及 `16 → 32 → 47` 块（`846 MiB`）由分页公式严格推出[D]；单卡 `Ascend 910B3` 可见显存 `60.96 GiB`、`Qwen3-8B` 权重 `15.29 GiB`、可用 KV 池 `36.29 GiB`（`264,192 tokens`）与预算外录图 `2.59 GiB` 采自真机实测快照[M28]。待核：昇腾不同机型上连续扫描 `--max-num-batched-tokens` 对 TTFT 与 ITL 分位分布的实测曲线[I]。
