---
id: layer-execution-and-kv-ownership
title: 物理权重层数 ≠ 前向执行层数 ≠ 独立 KV 存储层数
type: concept
origin: direct
summary: >-
  标准 Transformer 默认「一份权重、走一遍前向、占一份 KV」三数合一，但 2026 Q4 四类国产旗舰架构已经将这三个维度彻底解耦。本页以
  GLM-5.4、DeepSeek-V4.1-Flash-1214、HY4 / Hy4-flash 与 Qwen4-35B-A3B 的真实配置为准，建立统一的三轴六问核算账本。
aliases:
  - 物理层与执行层
  - 独立 KV 所有权
  - 循环层架构
  - 跨层 KV 共享总论
  - GLM-5.4 循环层
  - glm_loop
  - loop_layers
  - loop_cycles
  - DFLY
  - IHC
  - QSA
  - PLE
  - 三轴解耦
  - 异构主干总论
chapters:
  - '09'
order: 1
sources:
  - 'https://huggingface.co/Qwen/Qwen3-8B/blob/b968826d9c46dd6066d109eabc6255188de91218/config.json'
  - 'https://huggingface.co/zai-org/GLM-5.4/blob/e123c583d8cea643b7fec941d9b4b925a4ca4c2b/config.json'
  - 'https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214/blob/1589ebaad349c28fa53ee02584ff0b48c1728522/config.json'
  - 'https://huggingface.co/tencent/HY4/blob/d5189e504c89ca3bcf58a2d1b58e5a9f2ecdbe3d/config.json'
  - 'https://huggingface.co/tencent/Hy4-flash/blob/2c4299ecfbd53930f020d0ce4068d6682bf6e41d/config.json'
  - 'https://huggingface.co/Qwen/Qwen4-35B-A3B/blob/c93e56b88723044caa5fb44d752795e41f7a0cc8/config.json'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/model.py#L500-L660'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/cache_config.py#L148-L240'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/qwen4_exp/cache_config.py#L47-L319'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/qwen4_exp/model.py#L202-L234'
  - 'vllm@62d4bc3c:vllm/models/hy_v4/nvidia/model.py#L88-L275'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_planning.py#L233-L295'
verified:
  - releases/v0.34.0
  - main
evidence: C
relations:
  - to: layers-and-hidden
    kind: builds-on
    note: 先理解单层 Transformer 如何依次推进隐藏状态，再看三轴拆解如何打破「一层对一步对一份 KV」的旧假设
  - to: kv-cache-spec
    kind: builds-on
    note: 独立 KV 所有权与定长递推态最终通过 KVCacheSpec 换算成物理页与调度缓存组
  - to: deepseek-v4-1-flash
    kind: builds-on
    note: 展开 DeepSeek-V4.1-Flash 四源 CED 跨层共享、边界裁断与三类内存账的完整推演
  - to: linear-attention
    kind: builds-on
    note: 展开线性注意力（GDN / KDA）如何把按长度增长的 KV 换成每序列定长递推矩阵
  - to: engram-conditional-memory
    kind: builds-on
    note: 展开 Engram / PLE 巨型只读查表层为何剥离主干权重并卸载到宿主机内存
  - to: speculative-decoding
    kind: builds-on
    note: 对照 MTP、DSpark 与 DFLY 草稿层借读目标主干 KV 时的额外执行步与显存账
contradicts: []
updated: '2026-12-29'
---

翻开任何一款早期标准 Transformer 的 `config.json`——比如本站 `v0.34.0` 主基线标尺 `Qwen3-8B`——看到 `num_hidden_layers: 36` 时，读者几乎可以闭眼写下三条等式：磁盘上存着 `36` 层物理权重、每生成一个词元（token）按顺序走 `36` 个前向计算步、高带宽显存（HBM）里为每个位置开出 `36` 份独立键值缓存（[KV cache](kv-cache.md)）。这三条等式构成了一个流传多年的直觉假设：**物理权重层数 $=$ 前向执行层数 $=$ 独立 KV 存储层数**。

但在 2026 Q4 的新一代旗舰模型里，这个等号已经被系统性地拆成三条完全独立的工程账本。拿 `num_hidden_layers` 直接去乘算力、去乘时延、或者去乘 KV 显存，动辄错出一倍到十倍以上。看清这三条轴各自归谁管，是读懂现代异构推理系统的第一道门槛。

## 一张剖面看透三条解耦的轴

把现代大模型的单次前向拆开，会发现磁盘权重、计算脚步与缓存所有权不再绑死在同一个整数 $L$ 上：

```wiki-diagram
file: layer-exec-plate-three-axes-cutaway
```

- **轴一 · 物理权重层数（$L_{\text{phys}}$）**：磁盘检查点里实际保存了多少套独立的层参数。它决定模型加载进 HBM（或部分卸载至主机内存）时的**静态权重容量**，却不再直接等于一次推理要算多少层——如果中间若干层被设计成循环复用，同一套物理权重会被连续走过两轮甚至多轮。
- **轴二 · 前向执行层数（$L_{\text{exec}}$）**：一个 token 从输入嵌入到输出词表打分（logits），实际串联走过多少次「注意力 + 前馈网络」计算块。它直接决定**计算量（FLOPs）、通信同步次数（如张量并行 TP 的 All-Reduce）与串行解码时延**。它既可以**大于** $L_{\text{phys}}$（循环层反复执行），也可以在 Prefill 阶段**小于** $L_{\text{phys}}$（跨层共享模型截断后半层前排位置），还可能叠加打包投机草稿层（MTP / DSpark / DFLY）。
- **轴三 · 独立 KV 存储层数（$L_{\text{kv}}$）**：显存分页池里到底有几层真正按上下文长度 $S$ 线性增长并独占长历史主 KV。现代架构把原先逐层复制的 KV 拆成了四类独立角色：**长历史主 KV 源层**、**只读借阅消费层**、**有界局部滑窗层（SWA）**，以及与序列长度无关的**定长递推状态层（GDN / KDA）**。

此外还有两类容易被算进错账的「旁路成员」：一类是 **多流残差总线（IHC / mHC / Hyper-Connection）**，把原先单路隐藏向量扩展成 `4` 路并行流以拓宽信息带宽，但不增加物理权重层数；另一类是 **巨型只读条件查表层（Engram / PLE）**，动辄挂载 `20B ~ 197B` 静态嵌入参数，却按词元哈希稀疏查表并整块卸载至宿主机 DRAM，绝不能和主干激活计算混为一谈。

## 四大 Q4 旗舰的三轴总账：一图对照六款真实配置

下面这张总账全部基于仓内 `src/sim/modelspec/` 校验过的真实公开 `config.json` 静态推导（按 `BF16`、`TP=1`、无投机前瞻口径统一对比；具体硬件实测时延须以目标卡型为准），把标准标尺 `Qwen3-8B` 与四类代表性异构模型并排摆开：

```wiki-diagram
file: layer-exec-fig-three-axes
```

| 模型（固定配置口径） | 物理层 $L_{\text{phys}}$ | 前向执行步 $L_{\text{exec}}$ | 独立长历史 KV 层 $L_{\text{kv}}$ | 主干 / 查表 / 激活参数 | BF16 长历史 KV（每 token） | 额外定长状态（每序列，TP=1） | 旁路残差与打包草稿 |
| --- | ---: | ---: | ---: | --- | ---: | ---: | --- |
| **`Qwen3-8B`**（标准标尺） | `36` | `36` | **`36`**（全 GQA） | `8.19B / 0 / 8.19B` | **`144.00 KiB`** | `0` | 单流残差；无草稿 |
| **`GLM-5.4`**（循环层） | `78` | **`106`**（`26+28×2+24`） | `78` 物理 MLA（`21` 完整索引 + `57` 共享索引） | `743.38B / 0 / 41.25B` | **`93.00 KiB`**（按物理层） | `0`（含 `128` 循环滑窗） | `loop_region_gate`；1 层 MTP |
| **`DeepSeek-V4.1-Flash-1214`** | `40` | `40`（Decode）；Prefill 后半截断 | **`4`** 源层（`L2, 8, 14, 20`）+ `36` 非源层（全 `40` 层均维护 `128` 槽局部滑窗 = `5.00 MiB`） | `551.88B / 196.61B / 16.79B` | **`2.82 KiB`**（`2,885 B`） | SWA `128` 环 + 压缩环 | `4` 流 mHC；`2` 层 Engram；`3` 层 DSpark |
| **`HY4`**（共享索引 + DFLY） | `78` | `78` 主干（开投机另加 `5` DFLY） | `78` 门控 MLA（仅 **`21`** 独立索引 + `57` 共享） | `769.91B / 0 / 49.06B` | **`93.00 KiB`**（无投机） | `0` | `4` 流 IHC；`5` 层 DFLY 锚定 `5` 全局目标层 |
| **`Hy4-flash`**（30 滑窗 + 12 稀疏） | `42` | `42` 主干（开投机另加 `5` DFLY） | **`12`** 稀疏全局 DSA + `30` 滑窗 MLA（`512`） | `155.58B / 63.36B / 11.64B` | **`48.00 KiB`**（含滑窗位宽） | 滑窗封顶 `512` 槽 | `4` 流 IHC；`4` 层 Engram；`5` 层 DFLY |
| **`Qwen4-35B-A3B`**（3:1 GDN + QSA） | `40` | `40` 主干（开投机另加 `1` MTP） | **`10`** QSA 全注意 + `30` 线性 GDN | `35.04B / 20.48B / 3.83B` | **`20.63 KiB`**（`21,120 B`） | **`61.56 MiB`**（30 GDN + PLE + QSA 环） | `4` 流 HC；`1` 层 PLE；`1` 层全注意 MTP |

> **口径提示**：上表里 `Hy4-flash` 的 `48.00 KiB/tok` 是单步静态累加口径（`12 × 1,216 B + 30 × 1,152 B = 49,152 B`）；当上下文超过滑窗上限 `512` token 时，那 `30` 层滑窗 MLA 的占用被严格封顶在 $30 \times 512 \times 1{,}152\text{ B} \approx \mathbf{16.88\text{ MiB/序列}}$，只有 `12` 层全局 DSA（$12 \times 1{,}216 = \mathbf{14.25\text{ KiB/tok}}$）继续随百万上下文线性增长！下面逐一拆开四类机制的算账细则。

## 机制一 · 物理权重小于执行步：GLM-5.4 的循环层调度

常规模型每一层物理权重只用一次，想把推理深度从 `78` 层拉到 `106` 层，就得额外多塞 `28` 层 MoE 权重进显存——对一个 `743B` 级别的巨型模型来说，这会平白增加约 `267B` 参数占位。`GLM-5.4`（`model_type: glm_loop_text`）选择了另一种解法：**把 78 层物理权重切成三段——前奏段 `26` 层、循环段 `28` 层、尾声段 `24` 层——前向推进时让中间 28 层连续循环执行 `loop_cycles = 2` 轮**：

$$L_{\text{phys}} = 26 + 28 + 24 = \mathbf{78}, \qquad L_{\text{exec}} = 26 + 28 \times 2 + 24 = \mathbf{106}$$

为了区分第一轮与第二轮穿过同一组权重时的语义角色，检查点里在循环交界处挂载了轻量的 `loop_region_gate` 门控参数（仅 `2 × (2 − 1) × (6144 + 1) = 12,290` 个参数，几乎零显存开销），并配置了 `loop_swa_window = 128` 约束循环局部窗口。同时，稀疏索引器（DSA Indexer）也并非逐层独立计算：全网 `78` 个物理层中只有 `21` 层标记为 `indexer_types: "full"`（`L0, L1, L2` 及后续每 `4` 层一个：`L6, L10, …, L74`），其余 `57` 层标记为 `"shared"` 直接复用最近完整索引层筛出的候选位置，从而把单层每 token 存储从 `1,408 B` 压回 `1,152 B`（合计 $78 \times 1{,}152 + 21 \times 256 = \mathbf{95{,}232\text{ B/tok}} = \mathbf{93.00\text{ KiB/tok}}$）。

**工程核算红线**：评估 `GLM-5.4` 时必须把两笔账分开算——**装卡显存按 `78` 个物理权重层算，Decode 访存读取字节、FLOPs 与层间 TP All-Reduce 次数必须按 `106` 个前向执行步算**（同一份中间 28 层权重每生成 1 个 token 要从 HBM 读两遍！）。需要诚实注明一条版本边界：截至 `v0.34.0` 与 `main`，上游 vLLM 与 vLLM-Ascend 均尚未合入 `glm_loop_text` 运行器，因此循环第二轮是复用首轮物理 KV 槽还是按循环轮次分槽、以及 `loop_swa_window = 128` 的运行期分页细节，仍须以上游正式实装为准。

## 机制二 · 极少源层供全网借读：DeepSeek-V4.1-Flash 的 CED 与 Engram

与 `GLM-5.4` 相反，`DeepSeek-V4.1-Flash-1214`（`40` 个物理层、主干 `551.88B`、总参数 `748.49B`）把刀口精准落在了**独立 KV 存储层数**上：

- **40 层里只有 `4` 层拥有长历史主 KV**：配置文件 `kv_source_layer_ids: [2, 8, 14, 20]` 只指定了 4 个长历史写入源。其中 `L2、L8、L14` 按 `2:1` 位置压缩写入（每位置 $(512 \times 2\text{ B} + 130\text{ B}) \div 2 = \mathbf{577\text{ B}}$），`L20` 按 `1:1` 写入（$512 \times 2\text{ B} + 130\text{ B} = \mathbf{1{,}154\text{ B}}$），四层合计仅 **`2,885 B/tok`（`2.82 KiB/tok`）**。
- **其余 36 个非源层拆成两类（且全 40 层均维护 `128` 槽局部滑窗 = `5.00 MiB`）**：前排 `L0、L1` 是纯局部滑窗层（`sliding_window = 128`），不产生长历史；其余 `34` 层（`L3..7、L9..13、L15..19、L21..39`）是只读借阅消费层，远文直接借读对应源层的共享主 KV（长历史递增字节为 `0 B/tok`），连同 `4` 个长历史源层本身，全部 `40` 层各自维护一个 `128` 槽近邻滑窗（合计 $40 \times 128 \times 1{,}024\text{ B} = \mathbf{5.00\text{ MiB/序列}}$）。开启 `--swa-bounded-replay` 时，Prefill 阶段穿过末源层 `L20`（在 `PCP=4` 下为 `L21`）后还会把前排位置裁掉，使后半层实际参与 Prefill 的 token 行数远小于完整提示词（详见 [DeepSeek-V4.1-Flash 专页](deepseek-v4-1-flash.md)）。
- **物理槽位转置与两类旁路账**：在昇腾 `vllm-ascend` 源码里，`get_layer_tuples` 会把全部 `40` 个 SWA 层与 `3` 个 `DSpark` 草稿层的滑窗别名折叠进 `4` 个主源层对应的物理槽位元组中，再由 `group_cache_specs`（`main` 分支演进为 `group_layer_configs`）转置成互不冲突的调度缓存组。与此同时，挂在 `L1` 与 `L14` 上的 `2` 层 **Engram 条件记忆表**占了整整 `196.61B` 参数（`384,006,168 + 384,016,682` 行 × `256` 维），默认整表卸载到宿主机 DRAM 按 N-gram 稀疏读取（详见 [Engram 条件记忆](engram-conditional-memory.md)），切不可计入 NPU HBM 主干权重。

## 机制三 · 多流残差、共享索引与锚定全局层的打包草稿：HY4 与 Hy4-flash

腾讯混元 `HY4`（`78` 层、`769.91B` 总参数 / `49.06B` 激活）与轻量高速版 `Hy4-flash`（`42` 层、`155.58B` 主干 + `63.36B` 四层 Engram / `11.64B` 激活）把「残差宽度、索引所有权、滑窗封顶与投机草稿」四件事一并解耦：

1. **4 流残差公路（IHC，`enable_ihc: true, hc_mult: 4`）与门控 MLA（`gated_mla: true`）**：层间传递的不再是单条 $[T, H]$ 隐藏向量，而是 `4` 条并行残差流，在进入注意力和 MoE 前后由轻量混合矩阵汇聚与回写，搭配 `learnable_sink` 注意力汇点稳定长文分布。它拉宽了层间激活缓冲与残差通信口径，但不增加物理权重层数。
2. **主 KV 所有权与稀疏索引所有权分离**：`HY4` 的 `78` 层都持有独立 MLA 潜向量（每层 `1,152 B/tok`），但 `indexer_types` 仅让 `21` 层运行 `"full"` 索引器（每层加 `256 B/tok`），其余 `57` 层标记为 `"shared"` 复用上游稀疏选块位置；`Hy4-flash` 则更进一步，通过 `swa_pattern` 把 `42` 层拆成 **`12` 层全局稀疏 DSA**（配 `4:1` 压缩索引器，单层 `1,216 B/tok`）与 **`30` 层 `512` 窗口滑窗 MLA**（单层封顶 `512 × 1,152 B = 576 KiB/序列`），还在 1 起始层号 `[2, 12, 22, 32]`（0 起始 `L1, L11, L21, L31`）挂载了 `4` 层卸载到主机内存的 Engram 表。
3. **DFLY 打包草稿层：配置锚定目标全局层 vs 开启投机时的保守显存账**：两款模型都在主干之外捆绑了 `dfly_num_hidden_layers: 5` 个稠密门控 MLA 草稿层（`HY4` 块长 `dfly_block_size = 7`，`Hy4-flash` 为 `6`，均开启隐状态修正 `dfly_enable_hidden_correction: true`）。配置字段 `dfly_target_kv_layers` 与 `dfly_target_index_layer` 将这 5 层草稿分别锚定到目标主干 `[61, 65, 69, 73, 77]`（`HY4`）与 `[25, 29, 33, 37, 41]`（`Hy4-flash`），且上游 `main` 的 `HYV4FlashDFlySpeculatorConfig` 会在启动期强制校验这 5 个目标层必须全是全局稀疏层、不能指向 SWA 滑窗层。核算显存时必须区分两种口径：上表采用**关闭投机前瞻的主干基准口径**（`HY4` `95,232 B/tok`、`Hy4-flash` `49,152 B/tok`）；而当**开启 DFLY 投机**时，截至 `v0.34.0` / `main` 尚无昇腾原生共享草稿 KV 运行器，本仓显存核算器会保守为 5 层 DFLY 草稿在末 PP 阶段额外计入 `5 × 1,152 = 5,760 B/tok` 草稿 KV 页（`HY4` 升至 `100,992 B/tok`，`Hy4-flash` 升至 `54,912 B/tok`），直至上游实装共享槽位后再对齐。

## 机制四 · 线性递推态、压缩索引与私有短卷积：Qwen4-35B-A3B 的四类缓存所有权

`Qwen4-35B-A3B`（`40` 物理层、主干 `35.04B` + `1` 层 PLE 查表 `20.48B` / 激活 `3.83B`）是混合状态缓存的教科书标本。它以 `3:1` 交替排布 **`30` 层 GDN 线性注意力**与 **`10` 层 QSA 稀疏全注意力**（`full_attention_interval = 4`，落在 `L3, L7, …, L39`），辅以 `4` 流低秩超连接（`hc_count = 4, hc_lowrank = 256`）与 `L1` 处的 `1` 层 **PLE（Per-Layer Embedding）**，把缓存池拆成了四类完全不同的所有权：

- **`10` 层 QSA 主 KV + 压缩索引（随长度 $S$ 线性增长）**：每层仅 `2` 个 KV 头、头维 `256`（`2 × 2 × 256 × 2 B = 2,048 B/tok`），叠加 `4:1` 压缩的 `128` 维 BF16 稀疏索引（`128 × 2 ÷ 4 = 64 B/tok`），单层 `2,112 B/tok`，全网 10 层合计 **`21,120 B/tok`（`20.63 KiB/tok`）**；另外每层带一个极小的未压缩原始键环形缓冲（`1,120 B/序列`）。
- **`30` 层 GDN 线性注意力（`0 B/tok`，改占每序列定长递推态）**：在 `TP=1`、无投机前瞻下，每层 GDN 持有 `32 × 128 × 128 × 4 B = 2,097,152 B`（`2.00 MiB`）的 FP32 状态矩阵与 `49,152 B`（`48 KiB`）短卷积窗口，单层 **`2,146,304 B`（`2.05 MiB/序列`）**，`30` 层合计 **`61.41 MiB/序列`**——无论上下文是 `512` 还是 `1,048,576` token，这部分显存一字节不涨。
- **`1` 层 PLE 主机大表 + 私有短卷积态**：`L1` 挂接 `160,003,584 × 128` 维（`20.48B` 参数）N-gram 查表卸载至主机 DRAM；其伴生短卷积状态（`147,456 B = 144 KiB/序列`）在昇腾 `Qwen4KVCacheLayout` 里被单独划入**无填充私有 bank**，刻意不参与主 KV 页对齐，避免拖大整池块长。
- **物理槽位别名打包与管理器块长提升（`128 → 1,152`）**：在 `vllm_ascend/models/qwen4_exp/cache_config.py` 中，`build_qwen4_kv_cache_layout` 把 QSA 主层编成物理槽位（`r0` 放主 KV，`r4/r5` 放原始环与压缩索引），而 `30` 个 GDN 层被分进 `3` 个独立调度组，用**互不相交的块号**把同一块 `r0` 底层内存重解释为 `r1`（短卷积）+ `r2`（SSM 矩阵）。在 `TP=1` 下，为了用同一份 `r0` 底层页装下 `conv + SSM`（`2,146,304 B`）并满足昇腾 QSA 内核的 `128`-token 子页对齐（`minimum_block_size = 1,024`，直接传未提升的 `128` 会抛 `ValueError`），上游混合规划器会把管理器块长从 `--block-size 128` 自动提升至 **`effectiveBlockSize = 1,152` token**（对应 `r0` `state_stride = 2,359,296 B/槽`，内核仍按 `128`-token 子页执行）；同时因 `QSA_MAIN`（`r0`）与 `QSA_COMPRESSED`（`r5`）共用同一张复合块表，源码强制要求 `compressed_spec.block_size == main_spec.block_size = 1,152`，使单槽压缩索引页成为 `(1,152 / 4) × 128 × 2 = 73,728 B`（而非按 `128` 误算的 `8,192 B`）。由此在 `TP=1`、管理器块长提升至 `1,152` 下，**关闭投机前瞻（`num_spec_tokens = 0`）**时排布 `10` 个 QSA 槽位，单个全局块号对应 **`bytesPerBlock = 24,488,896 B`（约 `23.35 MiB`）**；若**启用 1 层全注意 MTP 投机（`num_spec_tokens = 1`）**，则叠加 `1` 个草稿槽位升至 `11` 槽，同时草稿前瞻使块内状态槽扩张至 **`bytesPerBlock = 26,951,744 B`（约 `25.70 MiB`）**，彻底告别「每层一口独立块池」的朴素模型。

## 一笔实战账：把六款模型放进 `512` 与 `128K` 两个上下文标尺

用两把截然不同的长度标尺（单并发序列、`BF16`、`TP=1`、静态未填充理论下界），立刻就能看出三轴解耦带来的反直觉翻转：

$$M_{\text{cache}}(S) = S \cdot B_{\text{grow}} + M_{\text{fixed}} + \sum_{l \in \text{SWA}} \min(S, W_l) \cdot B_l$$

| 模型（`TP=1`、`BF16`、单序列静态理论下界） | 短上下文 `S = 512` token 总缓存 | 长上下文 `S = 131,072`（128K）总缓存 | 128K 相对 `Qwen3-8B` 压缩比 | 真正的容量支配项 |
| --- | ---: | ---: | ---: | --- |
| **`Qwen3-8B`**（36 全 GQA） | **`72.00 MiB`** | **`18.00 GiB`** | `1.0×`（基准） | 全 36 层线性 KV |
| **`GLM-5.4` / `HY4`**（78 物理 MLA + 21 索引） | **`46.50 MiB`** | **`11.63 GiB`** | `1.55×` | 78 层 MLA 潜向量（无投机基准；`HY4` 开启 DFLY 投机保守另计 `5,760 B/tok`；`GLM-5.4` 循环二轮分槽边界待核） |
| **`Qwen4-35B-A3B`**（10 QSA + 30 GDN + 1 PLE） | **`71.87 MiB`**（定长态占 **`85.7%`**！） | **`2.64 GiB`**（定长态仅占 **`2.3%`**） | `6.82×` | **短文看并发 × `61.56 MiB` 递推态，长文看 10 层 QSA 主 KV** |
| **`Hy4-flash`**（12 全局 DSA + 30 滑窗 `512`） | **`24.00 MiB`** | **`1.80 GiB`**（滑窗封顶 `16.88 MiB`） | `10.0×` | 超过 `512` 后仅 12 层全局 DSA 增长 |
| **`DeepSeek-V4.1-Flash-1214`**（4 CED 源 + 40 SWA `128`） | **`6.41 MiB`**（含 `5.00 MiB` SWA） | **`365.63 MiB`**（约 `0.36 GiB`） | **`50.4×`** | 仅 4 个 CED 源层线性增长（物理分配须叠加槽位页对齐） |

看懂 `Qwen4-35B-A3B` 这一行，就避开了混合架构最经典的一个踩坑：**在 `S = 512` 短对话高并发场景下，它的单序列缓存（`71.87 MiB`）几乎和 `Qwen3-8B`（`72.00 MiB`）一样大**，因为 `30` 层 GDN（`61.41 MiB`）及伴生 PLE/QSA 定长态共 `61.56 MiB` 是「按并发条数收的入场费」；只有把上下文拉长到几万乃至百万 token，3:1 线性混合架构的巨额显存优势才会完全释放。

## 接手任何一款新模型时的「三轴六问」核对清单

以后拿到任何一份新发布的 `config.json`（无论准备在[推理工作台](#/tools)试算显存，还是排查线上 OOM / 尾延迟），不要再只扫一眼 `num_hidden_layers`，直接按顺序填完这六个问题：

| 核对问题 | 读哪些配置字段 | 算错会导致什么后果 |
| --- | --- | --- |
| **1. 物理权重层有几层？哪些在主机？** | `num_hidden_layers`、`engram_layer_ids`、`ple_layer_ids`、`num_nextn_predict_layers`、`dfly_num_hidden_layers` | 把 `20B ~ 197B` 的 Engram / PLE 主机查表算进 NPU 显存导致误判装不下，或漏算打包草稿权重导致 OOM |
| **2. 单步前向实际走几层？Prefill 和 Decode 一样吗？** | `loop_prelude_layers / loop_layers / loop_cycles / loop_coda_layers`、`kv_source_layer_ids`、`--swa-bounded-replay` | 用 `78` 层去算 `GLM-5.4` 的 `106` 步时延与 TP All-Reduce 次数，低估 `26.4%`（实际执行步数高出 `35.9%`） |
| **3. 真正随长度 $S$ 增长的独立 KV 有几层？** | `kv_source_layer_ids`、`kv_source_layers`、`layer_types`、`swa_pattern`、`full_attention_interval` | 按全物理层乘上下文长度，把 `DeepSeek-V4.1` 或 `Hy4-flash` 的长文容量低估 `5× ~ 50×` |
| **4. 哪些层占的是「按并发计费」的定长或封顶态？** | `linear_attention`（GDN / KDA）、`sliding_window`、`ple_conv_kernel_size`、投机数 `num_spec_tokens` | 短输入高并发场景只看 `B/tok` 漏掉每序列几十 MiB 递推态，或开启投机后忽略 `(1 + k)` 倍状态块膨胀 |
| **5. 稀疏索引器与草稿层是独占还是借读？** | `indexer_types`、`compressed_indexer_compress_ratio`、`dfly_target_kv_layers` | 重复计入共享索引器或 DFLY 借读 KV，或在 `Hy4-flash` 上把草稿目标错指到 SWA 滑窗层触发拒启 |
| **6. 物理页对齐与槽位别名如何放大真实单块字节？** | `KVCacheSpec`、`Qwen4KVCacheLayout`、`get_layer_tuples`、`block_size` | 拿理论 `B/tok` 直接除以 HBM 剩余空间，忽略混合页补齐、子页对齐与 `null_block` 扣减 |

## 对照源码

### 配置真相源与静态推导边界

本页全部结构参数、主干/查表/激活参数量与 `BF16` 静态理论下界，均直接核验自 6 份固定 commit 公开 `config.json`（`Qwen3-8B` [S1]、`GLM-5.4` [S2]、`DeepSeek-V4.1-Flash-1214` [S3]、`HY4` [S4]、`Hy4-flash` [S5]、`Qwen4-35B-A3B` [S6]），与仓内 `src/sim/modelspec/` 解析核算口径一致 [D]。其中 `512` 与 `131,072`（128K）为统一对比标尺 [A]；真实设备可切块数须在目标卡型上经启动期 `profile_run` 扣除图捕获与页对齐补齐后确认 [I]。

### 源码位置与框架覆盖矩阵

- **DeepSeek-V4.1 四源 CED 与物理槽位转置（`v0.34.0` + `main` 昇腾已实现）**：`DeepseekV41LayerRole`、`DeepseekV41Topology`、`DeepseekV41SharedAttentionState` 对 `kv_source_layer_ids` 的读写角色划分见 `vllm_ascend/models/deepseek_v41/model.py` [C7]；`get_layer_tuples` 与 `group_cache_specs` 将 4 个 `long_kv_cache` 源层、索引器与全部 SWA / 草稿别名折叠转置见 `vllm_ascend/models/deepseek_v41/cache_config.py` [C8]。
- **Qwen4-Exp（GDN + QSA + PLE）混合别名内存池（`v0.34.0` + `main` 昇腾已实现）**：`CacheOwner`、`Qwen4KVCacheLayout`、`minimum_block_size` 与复合块表对齐校验、`state_stride` / `SlabRegion("r0".."r5")` 及 `build_qwen4_kv_cache_layout`（含独立无填充 PLE bank）见 `vllm_ascend/models/qwen4_exp/cache_config.py` [C9]；GDN Mamba 状态规格上报见 `vllm_ascend/models/qwen4_exp/model.py` [C10]。
- **HY4 / Hy4-flash 与通用混合规划器（上游 `vLLM` 实现边界）**：`HYV4DecoderLayer` 与 `HYV4Model` 的 `enable_ihc` 4 流残差实现见 `vllm@62d4bc3c:vllm/models/hy_v4/nvidia/model.py` [C11]；上游通用缓存组规划入口 `create_kv_cache_group_specs` 见 `vllm@62d4bc3c:vllm/v1/core/kv_cache_planning.py` [C12]；`Hy4-flash` 及其 `HYV4FlashDFlySpeculatorConfig` 目标稀疏层校验合入于 `vllm` `main`（详见下方双版本演进矩阵）。
- **未实装与待核边界**：`HY4` 与 `Hy4-flash` 截至 `v0.34.0` / `main` 尚无 `vllm-ascend` 原生模型目录；`GLM-5.4`（`glm_loop_text`）的 `78 → 106` 循环调度来自公开 `config.json` 与仓内单真源解析器，上游 `vLLM` 与 `vLLM-Ascend` 均尚未合入 `glm_loop` 运行器，其循环轮次间 KV 分槽与昇腾实机吞吐待上游落地后补核 [I]。
