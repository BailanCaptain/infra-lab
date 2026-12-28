---
id: prefill
title: Prefill 与 Decode：提示词怎样处理，回答怎样接着往下写
type: concept
origin: gap
summary: >-
  模型读完提示词时，就能选出回答的第一个词。要选第二个词，才需要把第一个词送回模型。理解这次交接，就能算出生成一段回答需要多少步。
aliases:
  - Prefill
  - Decode
  - 预填充
  - 解码
  - 首 token 阶段
  - prompt 阶段
  - prefill 阶段
  - P 阶段
  - D 阶段
  - 首 token 延迟
  - prompt_logprobs
  - prompt logprobs
  - 提示词概率
  - 提示词对数概率
  - 为什么第一个字慢
  - 首字慢后面快
  - 第一个字慢
  - 首字延迟
chapters:
  - '02'
sources:
  - 'vllm@62d4bc3c:docs/design/metrics.md#L49-L82'
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'https://huggingface.co/Qwen/Qwen3-30B-A3B/raw/main/config.json'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L589-L620'
  - 'vllm@62d4bc3c:vllm/v1/core/sched/scheduler.py#L716-L728'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L656-L706'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1040-L1085'
  - 'vllm@ced6857a:vllm/config/scheduler.py#L70-L122'
  - 'vllm@ced6857a:vllm/config/scheduler.py#L274-L331'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L3078-L3118'
  - 'vllm@62d4bc3c:vllm/v1/engine/input_processor.py#L552-L598'
  - 'vllm@62d4bc3c:vllm/config/compilation.py#L134-L164'
  - 'vllm@ced6857a:vllm/v1/cudagraph_dispatcher.py#L235-L325'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L145-L151'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1320-L1325'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1476-L1489'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1638-L1692'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L1706-L1733'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L2633-L2646'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L3038-L3135'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L3344-L3394'
  - 'vllm@ced6857a:vllm/sampling_params.py#L540-L645'
  - 'vllm@62d4bc3c:vllm/sampling_params.py#L976-L987'
  - 'vllm@ced6857a:vllm/v1/worker/gpu_model_runner.py#L5643-L5750'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_manager.py#L245-L255'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_utils.py#L600-L660'
  - 'vllm@ced6857a:vllm/entrypoints/openai/chat_completion/protocol.py#L710-L852'
  - 'vllm@ced6857a:vllm/entrypoints/openai/completion/protocol.py#L358-L542'
  - 'vllm@ced6857a:vllm/entrypoints/openai/chat_completion/serving.py#L1168-L1292'
  - 'vllm@62d4bc3c:vllm/config/model.py#L2321-L2323'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L1390'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: request-overview
    kind: builds-on
    note: 承接全景鸟瞰里的“两轮四件事”，深入拆开第一轮提示词并行建档与后续逐词续写的代价与执行分路
  - to: token
    kind: builds-on
    note: Prefill 与 Decode 按 token 在序列中所占的位置编号组织输入张量与进度计数
  - to: attention-qkv
    kind: builds-on
    note: 因果掩码规定并排送入的提示词位置各自只能看见自己与前文，也决定了旧位置的 K、V 无需重算
  - to: gqa
    kind: builds-on
    note: Qwen3-8B 等标准模型的分组查询头共享 K、V 头，直接决定两阶段每位置读写缓存的字节数与注意力算术强度
contradicts: []
updated: '2026-12-12'
legacyAnchors:
  异构混合层与双机-mtp-对照kda--稀疏-mla--glm-全案: 同样-4-行输入为什么只取-1-行或取-4-行-logits
  怎么开与请求参数边界: 部署参数与请求边界核对
  常用部署配方与请求参数边界: 部署参数与请求边界核对
  生产边界与防坑速查表: 部署参数与请求边界核对
  配方一单卡低-itl-分块混部压低单条长提示词步宽: 部署参数与请求边界核对
  配方二4-卡-moe-标准混部保持默认分块与前缀缓存: 部署参数与请求边界核对
  常见误解: 一步之内引擎怎样统一调度又分路执行
rawSources:
  - >-
    raw/sha256-08c5c80fd562026f77c85a102ffd4cedae609ed7d2c5faa5498ec73d556ed625.md
  - >-
    raw/sha256-25219c3037f780c50966b146e2d9ae82e574fdca65a6362f6dec23d8d7a1bfea.md
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

## 回答的第一个字出来之前，模型在算什么？

在聊天框敲下回车后，为什么往往要等一小会儿才蹦出第 1 个字，而随后的字却能一串接一串往外冒？要看清这个体感反差，先分清两个基础词：提示词经分词器切分后变成一串离散编号（[token](token.md)），每个 token 占据序列里的一个**位置**；而每个已算位置在模型各层都会留下一对中间状态向量 `K`、`V`（保存在设备高带宽显存 HBM 中，合称 [KV cache](kv-cache.md)；混合线性注意力模型还会多出一类原地更新的定长状态，见[线性注意力](linear-attention.md)）。

前面的提示词「我喜欢」只有 `2` 个位置；为了更清楚地看清第 1 步并排处理多行、第 2 步只送入刚选出那一行的区别，本页把已知提示词换成 **`4` 个位置 `x₀..x₃`**（完整在线五站旅程见[敲下回车之后](request-journey.md)）。假设 `x₀..x₃` 一次就能处理完，不复用已有前缀，也不提前猜词，两步用的是[同一套模型权重](request-overview.md)。

下图先看这 `4` 个已知位置在第 1 步如何并行进门、建档并交出首词 `y₀`，以及第 2 步起为何退回逐词续写并反复通读历史；真实模型的权重字节、算术强度与 `910B3` 实测数字留到下一节再展开。

```wiki-diagram
file: prefill-specimen-steps
```

- **第 1 步（Prefill）：已知位置并排进门，因果掩码守住顺序。** `x₀..x₃` 在请求到达时全部已知，无需拆成 `4` 次串行调用，直接拼成 `4` 行张量一次穿过全部模型层（如 `Qwen3-8B` 的 `36` 层，绝非“不跑主干的轻量预处理”）。并排计算不会偷看后文：注意力层的[因果掩码](attention-qkv.md#因果掩码限定每个位置能访问的历史)（causal mask）会遮住右上角未来位置，位置 `i` 只能读 `0..i`——`x₀` 只看自己，只有末位置 `x₃` 读齐了整句 `x₀..x₃`。
- **仅切最后一行选词，当场产出首词 `y₀`。** 穿过最后一层得到 `4` 行隐藏向量 `h₀..h₃` 后，执行器通过 `logits_indices` **只切出末尾行 `h₃`** 送进输出头 `lm_head`（把隐藏向量映射为词表分数 `logits`）并采样，直接选出第 1 个输出 token `y₀`。位置 `0..2` 的 `K`、`V` 在穿过各层注意力时已写入缓存，末尾不再把 `h₀..h₂` 送进 `lm_head`，省去无谓的选词投影。
- **第 2 步起（Decode）：每轮只进 `1` 个新词，通读前文历史。** 第 2 个输出词必须等 `y₀` 选出来才知道接在谁后面，无法提前并排算；而旧位置 `0..3` 的 `K`、`V` 永远不变。于是第 2 步只送入 `y₀` 这一行，读取 `0..3` 的历史并为自己写下索引 `4`（第 5 格），选出 `y₁`；第 3 步再送入 `y₁` 选出 `y₂`。

由此可以直接导出两条关键计数关系：

- **生成 `200` 个输出词 = `1` 步 Prefill + `199` 步 Decode。** 在不分块、不命中前缀、不猜候选的普通自回归路径下，单条请求共经历 `200` 步前向，而非 `1 + 200` 步（引擎总循环步数另受并发排队影响）。
- **“采样选出一个词”与“把它送进模型”隔着轮次边界。** `y₀` 在第 1 步末尾选出，到第 2 步才进模型写缓存；当最后一个输出词刚被选出就命中结束符 `eos_token_id` 或 `max_tokens` 时，它不再进入下一轮前向，因此不会在 `KV cache` 里留下自己的槽位（详见 [KV cache 末词少一格](kv-cache.md#已生成的-token为何还可能没有自己的缓存)）。

## 为什么把已知的位置合成一步，代价在哪？

一步前向的硬件开销由三部分叠加而成：第一是**逐位置线性层**（`q/k/v/o` 投影与前馈网络 FFN），计算量随本步输入位置数 $T$ 线性增长；第二是**因果自注意力打分与加权**（$QK^\top$ / $AV$），随位置数二次方增长（每头 $T(T+1)/2$ 次打分）；第三则是**每步固定付一次的基础成本**——把整套层权重从 HBM 搬进计算单元、主机 CPU 下发算子链，多卡切分时每层还要发起集合通信。

拿一条提示词 `6,000` 个 token、生成 `200` 个 token 的请求看直觉：若像 Decode 那样逐个位置串行喂进去，单是拿到首词就要跑 `6,000` 步前向，理想模型下需把整套权重反复读取 `6,000` 轮；合成 `1` 步 Prefill 后，每个位置该做的乘加一次不少（`1 步 × 6,000 行`），却能在批内把同一片权重复用 `6,000` 次（真实 HBM 读取次数还取决于片上分块与算子融合）。随后请求再跑 $200 - 1 = 199$ 步单位置 Decode，两阶段单步位置宽度相差 `6,000 : 1`。

落到 `v0.30.0` 主基线的稠密模型 **`Qwen3-8B`**（`36` 层、`hidden_size = 4096`、`32` 个查询头共享 `8` 个 KV 头、`head_dim = 128`、`vocab_size = 151,936`）：BF16 下常驻总权重约 `15.26 GiB`（`8.19B × 2 B ≈ 16.38 GB`；其中输入词表 `embed_tokens` 占 `1.16 GiB`——单 token Decode 查表仅读其中 `8 KiB`，而每步实际通读的 `36` 层投影 `12.94 GiB` + 末层输出头 `lm_head` `1.16 GiB` 合计约 **`14.10 GiB`**），全层每 token `KV cache` 为 `144.0 KiB`（推导见 [HF 模型目录解剖](hf-model-anatomy.md#完整算账对照qwen3-8b-vs-qwen3-30b-a3b)）。下图对比了两阶段的硬件瓶颈与 `logits_indices` 末行切片收益：

```wiki-diagram
file: prefill-fig-compute-vs-bw
```

按[矩阵乘与权重](matmul-and-weights.md#同一片权重为什么能处理多行输入)与 [Roofline 模型与性能三角](roofline-and-metrics.md) 的理想单次读写模型，考察 `Qwen3-8B` 单层 `q_proj`（$[M, 4096] \times [4096, 4096]$，BF16 权重 `32.00 MiB`），算术强度（每搬运 `1 B` 显存数据所配的浮点运算次数）随本步总行数 $M$ 变化为：

$$I_{\text{BF16}}(M) = \frac{2MNK}{2(MK + KN + MN)} = \frac{1}{\frac{1}{M} + \frac{1}{4096} + \frac{1}{4096}}$$

下表把算例切到 `Qwen3-8B` 常见长提示词 `N = 2048`（若代回首节 `4` 词短输入，`q_proj` 仅 `I_BF16(4) ≈ 3.992 FLOP/B`、全层写 KV `576 KiB`），并列对照 `N = 2048` 提示词 Prefill、单条 Decode（`M = 1`）与 `12` 条并发 Decode（`M = 12`）下的静态推导指标（不含算子工作区与跨卡通信）：

| 运行阶段与批宽（`Qwen3-8B` BF16，静态推导） | 每步通读投影 + `lm_head` 权重（常驻 `15.26 GiB`） | `q_proj` 算术强度 $I_{\text{BF16}}$ | 全层 HBM `KV cache` 读写 | `lm_head` 输出分数张量（FP32） | 典型硬件受限倾向 |
| --- | --- | --- | --- | --- | --- |
| **Prefill（`N = 2048` 整段）** | `36` 层投影 `12.94 GiB` 复用 `2048` 行 + `lm_head` `1.16 GiB` 仅算末行（合读 `14.10 GiB`，另查 `embed_tokens` `2048` 行） | **`1024.0 FLOP/B`**（`N=6000` 达 `1526.8`） | 批量写入 `2048 × 144 KiB = 288.0 MiB` | `logits_indices` 切末行：`[1, 151936] ≈ 0.58 MiB`（免算全量 `1.16 GiB`） | 远高于硬件脊点（`~120–270`），偏 **[Cube 矩阵核](ai-core.md)算力受限** |
| **单请求 Decode（`M = 1`）** | 约 `14.10 GiB` 仍须通读 1 遍（`embed_tokens` 仅查 1 行 `8 KiB`） | **`1.00 FLOP/B`** | 读历史 `288.0 MiB` + 写新格 `144.0 KiB` | 单行输出：`[1, 151936] ≈ 0.58 MiB` | 深陷 **HBM 权重 + KV 带宽受限** |
| **拼批 Decode（`M = 12` 条同长历史）** | 约 `14.10 GiB` 由 12 条请求分摊 | **`11.93 FLOP/B`**（单条的约 12 倍） | 读独立历史 `12 × 288 MiB = 3.38 GiB` | 12 行输出：`[12, 151936] ≈ 6.96 MiB` | 权重带宽摊薄，但仍处带宽斜坡且独立 KV 读取增至 `12×` |

注意换到 [MoE](moe.md)（混合专家）模型时，还须考虑**路由稀释**：例如 `Qwen3-30B-A3B` 拥有 `128` 个路由专家、每词选 `8` 个（总权重 `56.87 GiB`、单词激活 `3.35B`），小批 Decode 只读被抽中的专家，高并发下则几乎点亮全部专家；而在 `64` 专家每词挑 `2` 个的示意设定下，`6,000` 行 Prefill 均摊到单专家仅约 $6000 \times 2 \div 64 \approx 188$ 行，虽远少于 `6,000` 行，仍显著宽于单步 Decode。

### Ascend 910B3 真机 TTFT / TPOT 实测标尺

落到 `Ascend 910B3`（`CANN 9.1.0`、`v0.30.0`，环境口径见 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)），代表性混部与 PD 拆池的 TTFT（含模板分词、首次排队、多轮分块调度与前向，不可等同于单次 Prefill 前向耗时；与客户端首字 `TTFC` 的分层见[敲下回车之后](request-journey.md#第一程敲下回车到首字上屏ttfb--ttft--ttfc--ttfa-各量哪一段)）及 TPOT（首词后单输出词均摊耗时）实测如下：

| 模型与实测配置（`Ascend 910B3`） | `c = 1` TTFT / TPOT (`ms`) | `c = 16` TTFT / TPOT (`ms`) | 计量边界说明 |
| --- | ---: | ---: | --- |
| `Qwen3-8B` · `TP=1`（`u=0.85`，Graph） | `73.24` / **`78.54`** | `222.17` / `80.77` | `/v1/chat/completions`（`24~40` 输入词，中位数）；并发扩 `16×` 时 TPOT 仅增 `+2.84%` |
| `Qwen3-8B` · `TP=2` 混部（Graph） vs `2P+2D`（Eager，逐算子立即执行、不走图回放） | `125.84` / `87.12` vs **`763.42` / `150.59`** | `467.10` / `89.94` vs `2,343.86` / `160.15` | `/v1/completions`（均值 `262` 输入词）；PD 侧同时叠加 Eager 与代理二次建流 |
| `Qwen3-30B-A3B` · `TP4+EP4` 混部 vs `4P+4D`（Eager） | `331.10` / **`77.90`** vs **`728.07` / `307.83`** | `591.19` / `84.40` vs `3,064.87` / `325.09` | 同上八卡口径，4P4D 在均匀短输入下未能发挥拆池优势且受 Eager 拖累 |

实测边界说明：上表 `TP=1` 与八卡采用不同接口和输入长度，不可跨行作单变量对比；**不同提示词长度扫参的 TTFT 曲线、不同 `max_num_batched_tokens` 对 Decode ITL 的实测抬升量，以及开启 `prompt_logprobs` 的 TTFT 实测增量，暂无本站 `Ascend 910B3` 实测数据**。

两阶段的硬件反差直接催生了四项配套机制：

- **Prefill 怕“一步太宽”阻塞同批 Decode → 靠 [Chunked Prefill](chunked-prefill.md) 按预算分段**：若已有 `12` 条请求在跑 Decode（每步占 `12` 格），突然塞入 `6,000` token 新提示词而不设上限，单步就从 `12` 格增至 `6,012` 格，下一步开始时若新请求也进入逐词生成，则要算 `13` 格。中间的宽批可能拉长词间间隔（ITL），具体倍数要靠计时。设 `--max-num-batched-tokens 2048` 后，`6,000` 个位置会跨 `3` 步推进，只有末段才产出首词：

| 引擎步序号（教学示意） | 12 条在跑 Decode 先占 | 留给新请求 Prefill 的位置数 | 新请求累计已算进度 | 本步末尾是否产出新请求首词 |
| --- | --- | --- | --- | --- |
| 第 1 步 | `12 × 1 = 12` | $2048 - 12 = \mathbf{2036}$ | `2,036 / 6,000` | 否（中间分块临时采样结果丢弃） |
| 第 2 步 | `12 × 1 = 12` | $2048 - 12 = \mathbf{2036}$ | `4,072 / 6,000` | 否（中间分块临时采样结果丢弃） |
| 第 3 步 | `12 × 1 = 12` | $6000 - 4072 = \mathbf{1928}$（总宽 `1,940 ≤ 2,048`） | `6,000 / 6,000` | **是：末段位置 `5,999` 选出首词 `y₀`** |

- **Decode 怕“一步太窄”闲置算力 → 靠 [Continuous Batching](continuous-batching.md) 拼批分摊权重读取，或靠[投机解码](speculative-decoding.md)每步送验 `1 + 候选数` 个位置**（测量时注意区分相邻两包间隔 `ITL` 与整段均摊耗时 `TPOT`，见[推理测量](inference-benchmarking.md#先把一个请求的几种等待分开)）。
- **重复开头免重算 → 靠 [Prefix Caching](prefix-caching.md)**：仅在**完整块哈希身份兼容**（同时纳入前块指纹、本块 token、[LoRA](lora.md) 适配器、多模态特征、`cache_salt` 与输入嵌入标识）时复用历史满块，未命中后缀仍走 Prefill。
- **彻底物理隔离两阶段 → 靠 [PD 分离](pd-disaggregation.md)**：把 Prefill 与 Decode 拆到两组独立实例，跨网传输 `KV cache`。

## 提示词已经给定，为什么还要算它的概率？

提示词概率（`prompt_logprobs`）是在每个已知提示词位置旁补一份条件对数概率评分：给定前面的上文，模型原本认为这枚已知 token 出现的概率有多高（常用于诊断提示词突兀词位，不会改写提示词，也不等于回答正确率，见[采样页](sampling.md#对数概率怎样读为什么不是置信度百分比)）。

沿用首节 `4` 个已知位置 `x₀..x₃`：因为位置 `i` 的隐藏向量 `hᵢ` 已经读入 `xᵢ`，只能错一位投影去评下一枚 `xᵢ₊₁`：

```wiki-diagram
file: prefill-fig-prompt-logprobs
```

- **首位置 `x₀` 无前序上下文**：普通返回列表首项固定为 `None`，`flat_logprobs=true` 时首位置为空字典 `{}`——表示缺少前序上下文、无可计算条件概率（而非概率为 `0`）。
- **错位取值与候选数**：`h₀..h₂` 经 `lm_head` 投影后按真实下一枚提示词编号取分（如 `6` 词示意中 `x₁` 为「你」，即便「猫」得分更高仍取「你」的 $p \approx 0.233, \ln p \approx -1.457$）。传 `k > 0` 至多附带 `k + 1` 项候选，传 `0` 仅留实际词评分；末行 `h₃` 照常选出 `y₀`。
- **开销落在输出头与前缀跳过**：对 `N = 2048` 提示词开启 `prompt_logprobs`（**哪怕传 `0`**），前 `2047` 行也要经过 `lm_head`。若整段一次计算，`[2047, 151936]` 的 FP32 矩阵约 `1.16 GiB`。分块时逐段计算，`in_progress_prompt_logprobs_cpu` 累积所选的编号、分数和排名，通常每行只保留 `k + 1` 项。默认 logprobs 模式做归一化，`*_logits` 模式保留未归一化分数；同时因既有 `KV cache` 不存词表分布，`SamplingParams` 默认自动置 `skip_reading_prefix_cache = True` 跳过读取前缀缓存（仍允许写入新缓存，见 [Prefix Caching](prefix-caching.md#哪些块能被共享)）。

## 一步之内引擎怎样统一调度又分路执行

很多读者以为调度器内部设了“Prefill 队列”和“Decode 队列”。事实上，**vLLM V1 调度器内部完全不区分两阶段队列**，只按同一条“未算位置进度差”公式分预算；真正的两阶段分路发生在 NPU 执行器侧：

1. **统一调度（无阶段队列）**：同步执行、没有异步占位时，`Scheduler.schedule` 的差额简写为 $\text{num\_new\_tokens} = \text{num\_tokens\_with\_spec} - \text{num\_computed\_tokens}$，有异步占位时还要加 `num_output_placeholders`。再依次按单条长提示词上限 `long_prefill_token_threshold`、整步剩余 `token_budget`（`max_num_batched_tokens`）与 `max_model_len` 截断并申请缓存块（见[调度器](vllm-scheduler.md)）。以 `4` token 提示词为例，同一道减法同时覆盖普通自回归与带 **MTP**（多词元预测，每步草拟 `3` 个候选）的路径：

| 步序 | `Qwen3-8B` 普通自回归 | 开启 MTP（草拟 3 个候选） | 语义归属 |
| --- | --- | --- | --- |
| 第 1 步 | $\text{应算 } 4 - \text{已算 } 0 = \mathbf{4}$ | $\text{应算 } 4 - \text{已算 } 0 = \mathbf{4}$ | 4 个未算提示词并行进门（Prefill） |
| 第 2 步 | $\text{应算 } 5 - \text{已算 } 4 = \mathbf{1}$（仅送 `y₀`） | $\text{应算 } (5 + 3) - \text{已算 } 4 = \mathbf{4}$（`y₀` + 3 候选） | 复用前 4 格历史续写或验稿（Decode） |

2. **执行侧状态标签与 ACLGraph 派发**：`vllm-ascend` 在准备输入时按批内请求进度贴 `AscendAttentionState` 执行标签——从零起算贴 `PrefillNoCache`；全批每请求仅 `1` 个位置贴 `DecodeOnly`[^tail-one]（开启 MTP 贴 `SpecDecoding`）；混合批、分块续算或非 MTP 投机验证在 `self.attn_state` 上可贴 `ChunkedPrefill`（但非 MTP 投机验证的 `_build_attn_state` 返回局部状态仍为 `SpecDecoding`，此时 `with_prefill = False`）；关闭分块时的前缀命中贴 `PrefillCacheHit`（凡非 `DecodeOnly / SpecDecoding` 均标 `with_prefill = True`）。随后 `CUDAGraphDispatcher.dispatch` 决定能否回放预录制 **ACLGraph**（见[图模式](graph-mode-layer.md)）：在 **`FULL_DECODE_ONLY`** 下，只有全部请求已有历史、在解码上下文并行 `DCP` 或混合模型下已算完完整提示词且长度整齐等于 `uniform_decode_query_len`（`uniform_decode == True`）的批次才有机会回放 `FULL` 整图（普通非混合模型关闭 DCP 时，已有历史且每条恰好同宽的续算批也可能满足 `uniform_decode`，并非一律退回 Eager，真正不整齐或零历史的新提示词批次才退回 Eager）；在默认 **`FULL_AND_PIECEWISE`** 下，不超过 `max_cudagraph_capture_size` 的短 Prefill 或混合批可命中绕开注意力的 `PIECEWISE` 分段图，超宽批仍走 Eager。
3. **末行切片与分块中间段丢弃**：普通生成时 `logits_indices = query_start_loc[1:num_reqs+1] - 1` 仅挑每条请求末尾行进 `lm_head`；尚未算完提示词的中间分块由 `discard_requests_mask` 在 `_bookkeeping_sync` 中清空临时采样结果[^rng-rewind]。

[^tail-one]: **末 1 词提示词尾块**：未开 MTP 时，恰剩最后 `1` 个提示词尾块的请求在执行侧也会落入 `DecodeOnly` 单词分支，但请求语义上仍属提示词收尾并产出首词 `y₀`。
[^rng-rewind]: **中间分块随机种子回拨**：中间分块为保持执行流水统一会照常跑一次采样后丢弃；若该请求指定了随机种子，执行器会调用 `gen.set_offset(gen.get_offset() - 4)` 把随机数发生器（RNG）拨回原位，防止空采样改变正式生成的随机序列。

### 同样 4 行输入，为什么只取 1 行或取 4 行 logits？

开启 MTP（草拟 `3` 个候选）后，`4` token 短提示词在第 1 步 Prefill（`p₀..p₃`）与第 2 步 Decode（`y₀` + `d₁..d₃`）送入主干的宽度恰好都是 `4`，说明区分两阶段的从来不是“张量宽窄”，而是**提示词是否算完、读写历史的方式与图派发分支**：

```wiki-diagram
file: prefill-flow
```

- **第 1 步（Prefill）**：贴 `PrefillNoCache`，无初始历史，`FULL_DECODE_ONLY` 下退回 Eager；`logits_indices` 仅切末尾 `1` 行选出 `y₀`，随后草稿模块才猜出 `3` 个候选。
- **第 2 步（Decode + MTP）**：贴 `SpecDecoding` 且 `uniform_decode == True`，直接回放已捕获的 4-token 解码整图；`logits_indices` 切出全部 `4` 行送入验证采样，单步确认 `1..4` 个输出词（若后续还需 `199` 个词，按接受率共经历 `50..199` 步）。异构混合模型（如双机 16 卡 `GLM-5.3-Flash`）在这两步中的算子分路详见[GLM 昇腾运行器分册](glm-5-3-flash-ascend-runtime.md#输入打包npumodelrunner-两步步进与逐层算子映射)与[GLM 双池状态与 MTP 分册](glm-5-3-flash-kv-and-mtp.md#mtp-自回归草拟异步占位销账与多词流式收尾)。

### 长提示词和多条请求：prefill 混进 decode 批以后

长提示词插入运行中的实例时，会与在跑 Decode 拼成混合批（打破 `uniform_decode` 无法回放纯解码整图），并按 `max_num_batched_tokens` 切段推进，后续分段直接续读前段写好的 `KV cache`（见[历史状态跨段延续](chunked-prefill.md#历史状态必须跨段延续)；分块能力仅跨轮切分计算，不会放宽 `max_model_len` 上限）。在历史双机 `GLM-5.3-Flash` 配置下，任一 **DP**（数据并行）组混入宽 Prefill 越过 `128` 门槛还会把对端组一并压回 Eager 并触发通信切路（见[并发页](concurrent-requests.md#第-4-站-moe-通信6048-个-token-把两台机器一起推过-128-的门槛)）。该配置的 `1.24 MiB` 状态交接另见[运行器与算子映射](glm-5-3-flash-ascend-runtime.md#输入打包npumodelrunner-两步步进与逐层算子映射)和[双池与 MTP](glm-5-3-flash-kv-and-mtp.md#mtp-自回归草拟异步占位销账与多词流式收尾)。此外也可按需调节 `--long-prefill-token-threshold` 单独限制单条长提示词每步配额（默认 `0` 不限，`v0.32.0rc+` 自适应选项见文末「对照源码 · [版本差异](#版本差异)」），或启用昇腾[短请求优先](short-request-first.md)扩展调度器。

## 部署参数与请求边界核对

`EngineArgs` 分别依据模型对分块和前缀缓存的支持情况设置 `--enable-chunked-prefill` 与 `--enable-prefix-caching` 的默认值。上线前可将命令带入[推理工作台](#/tools)核对预算与图模式组合，完整参数说明见[核心启动参数](core-cli-params.md)：

1. **单卡低 ITL 混部（限制单条长提示词每步配额）**：

```bash
vllm serve Qwen/Qwen3-8B \
  --max-num-batched-tokens 2048 \
  --long-prefill-token-threshold 1024 \
  --gpu-memory-utilization 0.85 \
  --max-model-len 32768
```

2. **4 卡 MoE 标准混部（默认分块 + 前缀缓存）**：

```bash
vllm serve Qwen/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --enable-expert-parallel \
  --gpu-memory-utilization 0.85 \
  --max-model-len 32768
```

排查线上请求拒收或启动报错时，重点核对以下四条源码校验规则：

| 校验项 / 现象 | 触发条件与约束（`v0.30.0` 主基线） | 报错文案与处置 |
| --- | --- | --- |
| **提示词为空或恰好等于 `max_model_len`** | 生成任务（`runner_type == "generate"`）必须至少留出 `1` 个输出位置，禁止空提示词或 `len(prompt) >= max_model_len` | 输入处理器拦截报 `longer than the maximum model length` 或 `cannot be empty`；调用侧需按聊天模板展开后的真实 token 数留余量 |
| **关闭分块却未调大批预算** | 显式传 `--no-enable-chunked-prefill` 且 `max_num_batched_tokens < max_model_len` | 启动直接抛 `ValueError: max_num_batched_tokens (...) is smaller than max_model_len (...)`；常规服务保持默认开启分块 |
| **流式请求携带 `prompt_logprobs` 或 `echo`** | HTTP 接口拒绝 `stream=true` 配 `prompt_logprobs > 0` 或 `-1`（受 `--max-logprobs` 默认 `20` 约束，请求全词表时可把服务上限设为 `-1` 或至少词表大小）；未显式指定时，`echo=true` 在聊天接口沿用 `top_logprobs`（默认 `0`），在补全接口沿用 `logprobs`（默认 `None`，可保持关闭） | 报错 `` `prompt_logprobs` are not available when `stream=True`. `` 或超限拒绝；需完整提示词评分时改用 `stream=false` |
| **`prompt_logprobs = 0` 隐性开销** | 即使传 `0`，前 `N - 1` 行仍全量过 `lm_head` 且自动设 `skip_reading_prefix_cache = True` | 单段较长时可能出现 GB 级 FP32 `logits` 峰值并失去前缀缓存加速，仅在离线诊断时按请求开启 |

## 对照源码

### 源码位置

- **版本演进汇总**：`v0.30.0` 至 `main` 四版自适应长提示词阈值、MRV1 物理移除与 `PromptLogprobsWorker` 统一路径见上方版本切片。
- **单步循环、预算校验与统一调度（`v0.30.0`）**：`EngineCore.step` 与指标定义[S1][C4]；`Scheduler.schedule` 无阶段进度差公式与长度预算截断[C6]；`EngineArgs` 默认推导、`verify_max_model_len` 校验与 `InputProcessor` 空/超长拦截[C9][C11]；前缀块哈希身份涵盖前块、token、LoRA、多模态与 `cache_salt`[C26]。
- **昇腾状态标签、整图派发、末行切片与提示词概率**：`AscendAttentionState`、`with_prefill` 与 `_build_attn_state`[C15][C18]；`FULL_DECODE_ONLY` / `PIECEWISE` 派发与 `uniform_decode`[C13][C21]；`logits_indices` 末行切片[C17]与分块中间段 `discard_requests_mask` / RNG 偏移回拨 `4`[C16][C20]；`prompt_logprobs` 自动跳过前缀读取、流式拒收与分块聚合[C22][C24][C27]。
- **910B3 真机实测、数值推导与待核项**：`Qwen3-8B` / `Qwen3-30B-A3B` 规格取自官方 `config.json`[S2][S3]；`Ascend 910B3` 单卡与八卡混部 / PD 拆池 TTFT & TPOT 实测采自真机压测归档[M31]；`q_proj` 算术强度（`1024.0` / `1.00` / `11.93 FLOP/B`）、`288 MiB` 缓存、`0.58 MiB` vs `1.16 GiB` 分数张量与 `2036 + 2036 + 1928` 分块切分由张量形状严格推出[D]；6 词示意评分与单次理想读写模型为教学设定[A]，算力/带宽瓶颈倾向由 Roofline 归纳得出，提示词长度扫参 TTFT 曲线与开启 `prompt_logprobs` 实测增量暂无本站 `910B3` 真机实测[I]。
