---
id: glm-5-3-flash-attention-and-dsa
title: GLM-5.3-Flash 分册一：稀疏 MLA、KDA 线性状态与 Lightning Indexer 选块
type: concept
origin: direct
summary: >-
  集中解剖双机 16 卡 GLM-5.3-Flash 的异构混合注意力架构：34 层 KDA 门控增量线性注意力、11+1 层零维 NoPE 稀疏 MLA 潜向量吸收、Lightning Indexer 与 kpool 四合一压池选块、133K 满长访存账本及后端三条目分组注册。
aliases:
  - GLM 混合注意力
  - GLM 稀疏 MLA 与 KDA
  - GLM Lightning Indexer
  - GLM kpool 选块
  - Glm5NextMLAAttention
  - Glm5NextLinearAttention
chapters:
  - '09'
order: 110
sources:
  - 'https://huggingface.co/zai-org/GLM-5.3-Flash/blob/690b705278a3a58e538fcb37c2ca8b5f9511213c/config.json'
  - 'https://github.com/vllm-project/vllm-ascend/blob/0576b6471c7a35707920a665352391d33c77451c/docs/source/tutorials/models/GLM5.3-Flash.md'
  - 'vllm-ascend@db701c1f:vllm_ascend/models/glm5_next.py#L181-L368'
  - 'vllm-ascend@db701c1f:vllm_ascend/models/glm5_next.py#L1140-L1232'
  - 'vllm-ascend@db701c1f:vllm_ascend/models/glm5_next.py#L1881-L2105'
  - 'vllm-ascend@db701c1f:vllm_ascend/models/glm5_next_mtp.py#L64-L77'
  - 'vllm-ascend@db701c1f:vllm_ascend/ops/indexer_kpool_mla.py#L39-L182'
  - 'vllm-ascend@db701c1f:vllm_ascend/attention/indexer_kpool_mla_v1.py#L1065-L1134'
  - 'vllm-ascend@db701c1f:vllm_ascend/ops/glm5_next_lightning_indexer.py#L419-L504'
  - 'vllm-ascend@db701c1f:vllm_ascend/ops/triton/glm5_next_lightning_indexer.py#L23-L237'
  - 'vllm-ascend@db701c1f:vllm_ascend/ops/kimi_kda_state.py#L9-L32'
  - 'vllm-ascend@db701c1f:vllm_ascend/ops/kimi_kda.py#L232-L475'
  - 'vllm-ascend@db701c1f:vllm_ascend/device/device_op.py#L719-L793'
  - 'vllm-ascend@db701c1f:vllm_ascend/worker/model_runner_v1.py#L5039-L5083'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/attention.py#L170-L244'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/kda.py#L429-L461'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/indexer_kpool.py#L803-L824'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/model.py#L613-L628'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/mtp.py#L166-L183'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/attention.py#L51-L115'
  - 'vllm-ascend@4fdaeb39:docs/source/tutorials/models/GLM5.3-Flash.md#L350-L358'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/kv_cache.py#L132-L171'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/indexer_kpool.py#L913-L932'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/kda.py#L825-L848'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/models/glm5next/recoverssm_config.py#L13-L36'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: attention-qkv
    kind: variant-of
    note: 标准模型用全历史因果注意力；本分册展开 GLM-5.3-Flash 34 层 KDA 与 11 层稀疏 MLA 的异构改法
  - to: rope
    kind: variant-of
    note: 常规模型对 Q/K 做旋转位置编码；本分册展开 GLM 零维 NoPE、kpool 池内偏置与 KDA 顺序来源
  - to: gqa
    kind: variant-of
    note: 本分册解释为何 GLM 配置写 64 个 KV 头却不是 MHA 也不是 GQA，以及 MLA 单头记账与 MQA 的区别
  - to: mla
    kind: variant-of
    note: 本分册承接 MLA 潜向量压缩与矩阵吸收在 GLM 无 RoPE 稀疏变体上的逐卡形状与六步执行链
  - to: sparse-attention
    kind: variant-of
    note: 本分册承接 Lightning Indexer 四合一压池、2051 名额清单与 133K 满长读取上界推演
  - to: linear-attention
    kind: variant-of
    note: 本分册承接 34 层 KDA 双状态容量、补齐页与 12 块号记账及空闲组陪跑早退细节
  - to: attention-cost
    kind: variant-of
    note: 本分册承接 GLM 在 133,120 满长下的稀疏主读 22.0 MiB 与 Indexer 扫描 89.4 MiB 对照账
  - to: attention-backend-family
    kind: variant-of
    note: 本分册承接单层稀疏 MLA 注册三条缓存/后端记录及 Runner 分组构建元数据的特例
  - to: glm-5-3-flash
    kind: builds-on
    note: 沿用 45 层主干交替排布与全模型维度总表，深入两类注意力的逐卡张量与访存核算
  - to: glm-5-3-flash-two-node
    kind: builds-on
    note: 沿用双机 16 卡（TP8/DP2/EP16）与 3,855/3,908 块池前提展开逐层注意力账本
  - to: one-request
    kind: builds-on
    note: 承接单请求主线第 4 站，展开 34 层 KDA 与 11 层稀疏 MLA 的逐头状态与 Lightning Indexer 选块细节
contradicts: []
updated: '2026-12-29'
---

标准稠密或分组查询（GQA）模型每一层都按位置保存并通读全部历史 `K`、`V`；`GLM-5.3-Flash` 则把 `45` 层主干拆成 `34` 层线性递推注意力（KDA）与 `11` 层零维位置编码的稀疏潜注意力（稀疏 MLA），外加第 `45` 层同样走稀疏 MLA 的多词草稿层（MTP）。本分册沿用例外 B 历史绑定案例（两台 8 卡 Atlas 800 A2、`TP8 / DP2 / EP16`，控制流 `vllm@0fc695fc` + 执行侧 `vllm-ascend@db701c1f`，部署前提见[我们的部署](glm-5-3-flash-two-node.md#部署前提)），集中核算公式、访存上界、零维 NoPE 与后端三条目注册。

## 异构混合注意力全景：34 层 KDA 与 11 层稀疏 MLA 如何分工

`GLM-5.3-Flash` 的 `45` 层文本主干按「`3` 层 KDA 接 `1` 层稀疏 MLA」重复 `11` 轮，末尾第 `44` 层补 `1` 层 KDA，因此稀疏 MLA 落在第 `3、7、11、……、43` 层（共 `11` 层），KDA 占其余 `34` 层；附带用于投机解码草拟的第 `45` 号 MTP（Multi-Token Prediction，多词预测）层也走稀疏 MLA，使按位置增长的稀疏层合计为 `12` 层。两类层逻辑上均为 `64` 个注意力头，在机内 `TP8`（把单个大矩阵按头或通道切给同一台机器的 `8` 张卡并行计算）下每卡负责 `8` 个头。

为什么不全部用标准全注意力？这套双机部署允许的最大上下文长度是 `133,120` 个 token。若走标准全注意力，最后一个查询位置在每一层每个头都要给 `133,120` 个历史键打分并汇合全部值；改用混合架构后，稀疏 MLA 每个查询最多只读挑中的 **`2,051` 个位置**，而 KDA 只读写一块固定大小的状态矩阵，把随长度线性膨胀的访存压到只剩约四分之一的层。

```wiki-diagram
file: attention-glm-paths
```

落到贯穿全案的示例请求 `R1`（教学设定提示词为 `4` 个 token，开启 MTP 每轮草拟 `3` 个候选，详见[一条请求](one-request.md#示例请求-r1-与官方双机部署)）：首轮预填充（prefill）一次处理 `4` 个提示词位置（查询数 $T=4$、可见历史 $S=4$）；后续解码（decode）步一次验证「`1` 个确定词 + `3` 个草稿」（$T=4$、$S=8$），前 `4` 个位置从缓存读，本轮 `4` 行之间仍严格受因果掩码（只能看当前及更早位置）约束。将标准因果注意力与 GLM 两类异构层并排对照：

| 对比维度 | 标准因果注意力（如 Qwen3 GQA） | GLM 稀疏 MLA（主干 11 层 + MTP 第 45 层） | GLM KDA（主干 34 层线性注意力） |
| --- | --- | --- | --- |
| **历史存成什么** | 每位置、每个 KV 头的完整 `K` 和 `V` | 每位置 1 条 `512` 维潜向量，加索引器压缩池与尾状态 | 每头 1 个 $128 \times 128$ 递推矩阵，加短卷积最近 `6` 格 |
| **每个查询读多少** | 全部可见历史位置 | 索引器挑中的位置，至多 `2,051` 个 | 固定大小的双状态，与序列长度无关 |
| **是否有逐位置 Softmax** | 有，覆盖全部可见历史 | 有，仅在挑中的位置上重新归一化 | 没有，用门控增量规则更新并读出矩阵状态 |
| **打分/读出缩放系数** | $1 / \sqrt{d_k}$ | $1 / \sqrt{256} = 0.0625$（按逻辑头宽 `256` 算） | $1 / \sqrt{128} \approx 0.0884$（按每头 `128` 维算） |

两条路径最终都在输出投影出口收敛为同一张 `[T, 4096]` 隐藏向量：每张卡算出自己 `8` 个头对应的 `[T, 4096]` 部分和，经一次机内 `TP8` **All-Reduce**（组内 8 张卡按位置相加并各持完整结果，R1 单次逻辑载荷 `32,768 B`）合齐后交回四流残差（详见[一条请求通信账](one-request.md#一次前向的通信账)）。

## 稀疏 MLA 与零维 NoPE：潜向量压缩、矩阵吸收与非 GQA 路线

**稀疏 MLA（Multi-head Latent Attention，多头潜注意力）保留了打分、缩放、Softmax 与加权汇合四步，但彻底改写了「历史怎么存」与「位置怎么编」。**

先澄清一个极易踩错的配置陷阱：`GLM-5.3-Flash` 的 `config.json` 写着 `num_attention_heads = 64`、`num_key_value_heads = 64`，但**整座模型没有一层是标准多头注意力（MHA），也没有一层是分组查询注意力（GQA）**。若直接拿 `64` 个 `256` 维逻辑头去套普通 KV 公式，每层每位置要存 `32,768` 个数；实际稀疏 MLA 每位置只存 1 条 `512` 维 `BF16`（16 位脑浮点，每数 `2 B`）共享潜向量，在 vLLM 缓存规格里记作 `num_kv_heads = 1`——这只是物理槽位记账（恰如 `KV=1 < TP=8` 令每张卡各存完整一份），用时每个头仍通过各自专属的上投影矩阵还原出**各不相同**的 `K` 和 `V`，因此它不是多查询注意力（MQA），也绝不能套用 GQA 公式估块数：

```wiki-diagram
file: gqa-flow
```

**矩阵吸收与缩放口径。** 因为配置中设置了 `q_lora_rank = 1536` 与 `kv_lora_rank = 512`，每层稀疏 MLA 只建四个投影：`fused_qkv_a_proj`（合并压缩投影 `4096 → 1536 + 512`，TP8 不切、每卡各算一遍）、`q_b_proj`（Q 展开 `1536 → 64 × 256`，按头切）、`kv_b_proj`（加载后立即拆为 K/V 上投影块并释放原权重，保持浮点不量化）与 `o_proj`（输出投影 `64 × 256 → 4096`，按行切）。推理时，**矩阵吸收**把解压 `K` 的上投影矩阵提前乘进查询 `q`，使每头 `256` 维 `q` 变为 `512` 维，直接与缓存里的 `512` 维潜向量做内积；解压 `V` 的矩阵则推迟到汇合之后。吸收只用结合律改变乘法顺序、不改变点积数值，因此 Softmax 缩放必须按每头逻辑点积宽度 $d_{\text{qk}} = 256$ 计算，绝不能按缓存宽度 `512` 算：

$$d_{\text{qk}} = d_{\text{nope}} + d_{\text{rope}} = 256 + 0 = 256, \qquad \text{scale} = \frac{1}{\sqrt{256}} = 0.0625$$

| 配置字段 | GLM-5.3-Flash 取值 | 在稀疏 MLA 中的物理作用 |
| --- | --- | --- |
| `hidden_size` / `num_attention_heads` | `4096` / `64` | 层进出口向量宽 `4096`；TP8 下每卡负责 `8` 个头 |
| `q_lora_rank` / `kv_lora_rank` | `1536` / `512` | `1536` 维 Q 中间表示仅当前步用完即丢（供 Q 展开与索引器共用）；`512` 维潜向量写入主缓存 |
| `qk_nope_head_dim` / `qk_rope_head_dim` | `256` / `0` | 每头内容段 `256` 维，旋转位置段 `0` 维（零维 NoPE） |
| `v_head_dim` | `256` | 每头输出值经 V 上投影还原为 `256` 维，本卡 `8` 头拼成 `2048` 维送 `o_proj` |

**彻底的零维 NoPE（No Position Embedding，无位置旋转编码）。** 常规 DeepSeek 式 MLA 会在 `512` 维潜向量旁另存一段 `64` 维已旋转共享键（合计 `576` 维）；而 `GLM-5.3-Flash` 把 `qk_rope_head_dim` 设为 `0`、`mla_use_nope` 设为 `true`，且不提供任何 `rope_theta` 或 **YaRN**（分频段插值扩长旋转编码）缩放字段（即便配置最大位置写着 `1,048,576`、服务限长 `133,120`，两者也不驱动任何旋转表）。主注意力构造时必须同时满足「RoPE 维数 `> 0`、非 NoPE、含 RoPE 参数」才建旋转模块，索引器也只在 RoPE 维数 `> 0` 时建旋转模块，因此主干 `45` 层没有任何一处执行 RoPE；配置中的 `indexer_rope_interleave: true` 在维数为 `0` 时亦不起作用，权重加载的 NoPE 补零分支也不触发。

```wiki-diagram
file: rope-glm
```

没有 RoPE 并不等于模型丢失词序：位置编号 `0, 1, 2, 3, ...` 仍照常传入每层，词序感由三处机制共同提供——① `34` 层 KDA 的核宽 `4` 因果短卷积与逐位置递推；② 索引器每 `4` 个位置压成 1 池时叠加的**池内槽位偏置**（`0..3` 号槽位各学一组加法偏置再做 Softmax 加权，仅区分池内先后而非旋转）；③ 主注意力与索引器的因果可见范围。单个 token 走过一层稀疏 MLA 的每卡六步（压缩 → 写 `512` 维纯潜向量 → 索引器选位置 → 准备并吸收查询 → 稀疏内核按清单读潜向量同时作 K/V → V 解压与输出投影 All-Reduce）见下图：

```wiki-diagram
file: mla
```

在历史绑定镜像 `db701c1f` 中，GLM 专用缓存层把主 MLA 缓存 dtype 写死为 `bfloat16`（启动参数 `--kv-cache-dtype` 无法改写），且子类初始化强制关闭 `enable_sfa_prolog_v3` 与 `enable_mlapo` 两条融合捷径，固定沿上图原生分步路径执行。

## Lightning Indexer 与 kpool 压池：如何从 133K 历史挑出 2051 个位置

**稀疏选择是叠在 MLA 压缩之上的第二层机制：MLA 决定每个位置存成什么形状，Lightning Indexer（轻量索引器）决定当前查询只读哪些历史位置。** GLM-5.3-Flash 的索引器配有 `32` 个查询头、每头 `128` 维，查询从主 MLA 的 `1536` 维 Q 中间表示展开，键则从隐藏向量算出；在 TP8 下，索引器不切分，每张卡各存完整权重、各算一遍以省去跨卡通信。

位于位置 $p$ 的查询穿过一层稀疏 MLA 时，按四步筛选历史：

1. **按 4 合 1 压池并只给完整池打分**：索引器通过 **kpool**（键值池化压缩）将每 `4` 个相邻历史位置（`index_kpool = 4`）按门控分数加池内槽位偏置做 Softmax 加权，合成 `1` 条 `128` 维 `BF16` 池 K（`256 B / 池`，折合 `64 B / token`）。因果范围 $0 \dots p$ 中共有 $\lfloor (p+1)/4 \rfloor$ 个完整池参与打分；尚未凑满 `4` 个位置的残尾和未来池统一记为 $-\infty$，绝不被选中。
2. **至多挑 512 个池**：位置预算 `index_topk = 2048` 除以每池 `4` 格得到最多选 `512` 个池；若完整池不足 `512` 个则全选，空余名额填 `-1`。
3. **展开池并补齐尾部**：选中的池还原为至多 `2,048` 个位置编号，再无条件把当前未凑满一池的 `0–3` 个最新位置直接补进清单（固定路径始终追加尾部），因此位置清单每行容量固定为 **`2048 + 3 = 2051` 个名额**（`2051` 是清单槽宽，不是实际有效读取数，也不是头数）。
4. **SFA 内核按清单读取潜向量**：清单送入昇腾稀疏融合注意力内核 **SFA**（Sparse FlashAttention，`npu_sparse_flash_attention`，掩码模式固定 `sparse_mode = 3` 即右下对齐因果掩码，选择粒度 `1`），通过页表逐位置读取 `512` 维潜向量并同时当作 `K` 和 `V` 完成本卡 `8` 个头的重归一化 Softmax 与汇合，随后做 V 解压与输出投影。

```wiki-diagram
file: sparse-attention-path
```

在 `db701c1f` 推理路径中，索引器满足 NPU、非空、头维 `128` 与预算条件时调用 **Triton**（Python 分块核函数语言与编译器）内核计算池分（选池、展开与补尾在同一包装函数内完成），其余情况回退到数学等价的 PyTorch 实现；同文件中每 `16` 个查询分块的 `_sparse_attention_pytorch` 仅服务单元测试，绝不在生产推理路径上运行。

**何时真正发生稀疏裁剪？** 当历史不超过 `2,051` 个位置时（如示例请求 R1 仅 `4` 个提示词 token，清单形状 `[4, 2051]`），所有因果历史全部入选，结果与密集因果注意力完全一致。当序列推到满长 `133,120` token 时，最后一个位置面前有 $133{,}120 \div 4 = 33{,}280$ 个完整池，仅挑出 `512` 个（约 `1.5%`）、读取 `2,048` 个位置（全历史的 `1/65`）。按单查询 `2,051` 名额上界与每卡 `8` 头估算核心打分/汇合算术量与逻辑读取量（不含投影、Softmax、内核分块重复加载，未实测）：

| 单卡稀疏 MLA 核心上界项（`8` 头、`512` 维潜向量、`2051` 清单宽） | 算式 | 上界结果 |
| --- | --- | --- |
| 单层 $QK$ 打分与 $PV$ 汇合总浮点运算 | $2 \times (8 \times 2051 \times 512) \times 2\text{ FLOP}$ | 约 **`33.6 MFLOP`**（主干 `11` 层约 **`370 MFLOP`**） |
| 单层潜向量逻辑读取量（`BF16`） | $2051 \times 512 \times 2\text{ B}$ | 约 **`2.00 MiB`**（`11` 层 **`22.0 MiB`**，含 MTP `12` 层 **`24.0 MiB`**） |
| 位置清单常驻工作区（主干 + MTP，`int32`、`8192` 行） | $8192 \times 2051 \times 4\text{ B} + 8192 \times 2176 \times 4\text{ B}$ | **`64.09 MiB + 68.0 MiB ≈ 132.1 MiB / 卡`** |

注意上表最后一行：主干 `11` 层共用 `64.09 MiB` 位置清单工作区；第 `45` 号 MTP 层因将清单宽度 `2051` 向上对齐至 `128` 的整数倍 `2176`，另占 `68.0 MiB`，两项合计 `132.1 MiB` 计入常驻显存。此外，索引器打分临时 `FP32` 分数矩阵若不分块将占 `num_tokens × max_pool_seq_len × 4 B`，实现按查询行分块分配以压低瞬时峰值。固定镜像未接入 DeepSeek 式跨层复用（`IndexCache` 的 F/S 层模式）与 MTP 步间复用，主干 `11` 层每层均独立重跑索引器。

## 34 层 KDA 线性注意力：门控增量更新、短卷积与定长状态账

**34 层 KDA（Kimi Delta Attention，按通道门控的增量规则线性注意力）同样从 `4096` 维隐藏向量投影出 `q`、`k`、`v`（`64` 头 × `128` 维 = `8192` 维，TP8 后每卡 `8` 头、`1024` 维），但不做逐位置 Softmax，而是把历史压缩进每头一个固定大小的 $128 \times 128$ 递推矩阵。** 投影后的 `q`、`k`、`v` 先过核宽为 `4` 的因果短卷积（混合当前与前 `3` 个位置），对 `q`、`k` 做 L2 归一化后，按对角衰减门 $D = \operatorname{diag}(\alpha)$ 与写入强度 $\beta$ 原地更新状态并乘 $1/\sqrt{128} \approx 0.0884$ 读出。Prefill 按段长 `64` 走分块并行（`kda_gate_cumsum` + `chunk_kda_fwd`）吃满算力，Decode 走逐词递推（`recurrent_kda`）压低带宽，两者数学等价。

KDA 状态跟着头走，在 TP8 下每卡只维护本地 `8` 个头、不跨卡交换，全层仅在输出投影后做一次 All-Reduce。一条请求在每层每卡跨步保留两份状态，经「物理大页补齐 + MTP 4 份状态页 + 整块号独占」三步放大后形成三笔不同口径的显存账：

- **净状态载荷（`18.2 MiB`）**：每层每卡含 `8` 个 $128 \times 128$ `FP32` 递推矩阵（`512 KiB`，整层 `64` 头 `4 MiB`）和核长 `4 - 1 + 3` 个 MTP 槽共 `6` 格的 `BF16` 短卷积状态（`36 KiB`，整层 `288 KiB`），合计 **`561,152 B / 层`**，`34` 层约 **`18.2 MiB / 请求 / 卡`**。
- **补齐页容量（`85.0 MiB`）**：为与稀疏 MLA 共用物理页，单页按较大值补齐至 **`655,360 B`**（约 `14.4%` 为填充），并为 MTP 的 `1` 个当前位加 `3` 个候选各留 `1` 页（共 `4` 页），得 $34 \times 4 \times 655{,}360\text{ B} = 89{,}128{,}960\text{ B} = \mathbf{85.0\text{ MiB / 请求 / 卡}}$（并发上限 `32` 条约 `2.66 GiB / 卡`）。
- **块号记账容量（`95.6 MiB`）**：`34` 层按步长 `3` 拆进 `3` 个缓存组（`12 / 11 / 11` 层），每组占 `4` 块共 **`12` 个块号**；因每块号含 `12` 个主槽与 `12` 个索引小槽（共 `7.969 MiB`）且单组独占，`11` 层两组空出 `5.0 MiB` 主槽外加 KDA 用不上的 `5.6 MiB` 索引小槽，合计多出 `10.6 MiB`，实占约 **`95.6 MiB / 请求 / 卡`**。

```wiki-diagram
file: linear-attention-fig-kda-delta-budget
```

两笔关键运行边界需要牢记：① **短长请求显存交点**：KDA 状态与请求长度无关，MLA 侧按位置线性增长——若按补齐页子账（`85.0 MiB`）除以 MLA 每位置均值（`13,056 B / token / 卡`）估算，两者约在 $89{,}128{,}960 \div 13{,}056 \approx \mathbf{6{,}827}$ **token** 处打平；若改按物理块池真实耗用的块号同口径比较（KDA 固定占 `12` 个块号 = `95.625 MiB`，MLA full 组每 `640` token 递增 `1` 块），两者在完整 `12` 块对应的离散区间 **$S \in [7{,}041,\; 7{,}680]$ token**（第 `12` 块满额即 `7,680` token）打平，无论哪种口径都是短请求由 KDA 占大头、长请求由 MLA 占大头；② **空闲组陪跑早退与抢占重算**：双机 DP2 同步前向时，无真实请求的空闲组陪跑仍会执行 KDA 外层输入/输出投影，但在 eager 陪跑或试跑未建注意力元数据时会在短卷积前直接早退；一旦请求被抢占收回 `12` 个块号，被覆盖的 KDA 状态无处恢复，只能整段提示词重算。另注意历史镜像缓存按 `[头, d_v, d_k]` 存放而分段算子按 `[头, d_k, d_v]` 接收，因两者均为 `128`，排查轴序 bug 时不能只看数字形状。

## 133K 满长访存账与注意力后端三条目注册

在部署上限 `max_model_len = 133,120` 下（$N_{\text{pool}} = 33{,}280$ 个完整池），把单卡 `11` 层稀疏 MLA **单个查询位置**的逻辑读取量与同长度密集读取并排对账（仅计缓存逻辑字节，不含权重、算子重复加载与片上复用，非实测流量；开启 `3` 步 MTP 后每条 decode 步包含 `4` 个查询位置，读取上界按各查询位置分别计算）：

| 单卡 `11` 层稀疏 MLA 满长（`133,120` token）单查询逻辑读取分项 | 算式 | 结果（二进制单位） |
| --- | --- | --- |
| 稀疏 MLA 主注意力读取（至多 `2,048` 展开位置） | $11 \times 2048 \times 1024\text{ B}$ | 约 **`22.0 MiB`**（封顶） |
| `Lightning Indexer` 全池扫描（扫全部 `33,280` 池，每池 `256 B`） | $11 \times 33{,}280 \times 256\text{ B}$ | 约 **`89.4 MiB`**（随长度线性增长） |
| 同长度密集潜向量读取对照（假设全读 `1 KiB / 位置`） | $11 \times 133{,}120 \times 1024\text{ B}$ | 约 **`1.40 GiB`** |

```wiki-diagram
file: attention-cost-fig-glm-133k-budget
```

这一对比揭开了一个常见盲区：**稀疏 MLA 只把主注意力的读取量封死在 `22.0 MiB`，但索引器仍须扫遍全部 `33,280` 个压缩池，逻辑扫描量达 `89.4 MiB`（约为主读取的 `4` 倍）且随长度线性增长**。同时，稀疏 MLA 必须完整保留全部历史（`12` 层潜向量 + 池 K 在满长下占约 `1.619 GiB / 卡`，另加 `12` 层 `FP32` 尾状态合计 `48 KiB / 请求 / 卡`），因为后续查询仍可能挑回此前落选的旧位置。

在引擎执行侧，Runner 并非每步临时查表判断 `45` 层走什么后端，而是在启动时逐层登记后端，再按「**后端完整类名 + 缓存规格**」分组，每组共用一个元数据构建器。`GLM-5.3-Flash` 的 `34` 层 KDA 报出 `AscendGDNAttentionBackend`（复用 Gated DeltaNet 线性后端接口名），而每层稀疏 MLA（含第 `45` 层 MTP）实际上向 Runner 注册了**三个独立条目**——主注意力缓存层报 `AscendIndexerKPoolMLABackend`，另外两个前向为空的纯缓存模块分别管索引器 K 池与尾状态，各自报出专用缓存后端以便 Runner 按独立规格建池分配：

```wiki-diagram
file: attention-backend-choice
```

上面先看单层怎样声明自己的注意力后端；在模型启动建池时，Runner 再把全模型所有层按「后端类名 + 缓存规格」归拢成共享元数据构建器的层组，具体归组结果见下图：

```wiki-diagram
file: attention-backend-family-fig-layer-grouping
```

**换到 `v0.34.0` 怎么读这张账？** KDA 把六路输入合成一次投影，启用预填充上下文并行（PCP）时按 `TP × PCP` 分头。稀疏索引器也会按行分摊工作，仍要求 NoPE，并拒绝解码上下文并行（DCP）。主缓存与压缩索引分开选精度。A3 可选 INT8 索引器，950DT 示例选 FP8，尾状态用每条请求私有的 FP32 环形缓冲。

开启 ReplaySSM 时，KDA 验稿只记录紧凑更新，二代模型运行器（MRV2）等拒绝采样确定接受长度后再提交状态。这样被拒绝的草稿不会推进下一轮的递推起点。该路径要求启用投机、关闭随机舍入且 `PP = DCP = 1`；`PCP > 1` 时还要求本端为 KV 生产者。

主干清单还会把 `2,051` 个逻辑名额补到 `2,176` 列。填充列不参与打分。核算工作区时要看实际分配宽度，启用草稿步间复用只能省掉重复选取，不能删掉历史 KV。

## 生产边界与防坑速查表

在双机上落地 `GLM-5.3-Flash` 稀疏 MLA 与 KDA 混合注意力时，以下五类边界最容易踩坑（骨干 mHC/MoE 与 W8A8 量化边界见[分册二](glm-5-3-flash-mhc-and-moe.md)）：

| 场景 / 常见坑点 | 历史绑定基线（`db701c1f`） | `v0.34.0` 社区演进（`glm5next`） | 工程处置要点 |
| --- | --- | --- | --- |
| **误把 `num_key_value_heads=64` 当 MHA/GQA 或把 `1` 当 MQA** | 稀疏 MLA 按 `1` 个 `512` 维潜向量槽记账并在 TP8 间整份复制；KDA 按头等分 `64` 头定长状态 | 同机制；迁入 `models/glm5next/attention.py` 与 `kda.py` | 估算单卡显存时，MLA 不可除以 `8`，KDA 不可按序列长度线性乘 |
| **强行开启 RoPE 或设置非零 `qk_rope_head_dim`** | 主注意力与索引器缺参数直接报错；检查点无 RoPE 权重 | `Glm5NextKPoolIndexerBackend` 明确校验 `qk_rope_head_dim == 0` 否则拒启 | 严禁在 `--hf-overrides` 中为 GLM-5.3-Flash 强加 RoPE 维度或 YaRN 缩放 |
| **整模型开启上下文并行（PCP / DCP）** | KDA prefill 遇 CP `> 1` 抛 `NotImplementedError`；稀疏 MLA 拒返回 **LSE**（Softmax 分母对数和，跨卡分段合并用） | `v0.34.0 / main` 索引器与 KDA 放开 PCP，但 **KPool 仍拒绝 DCP** | 开启 PCP 须核对目标版本是否同时放开 KDA 与索引器，DCP 暂不可直接套用 |
| **主缓存精度与 `sparse_mode` 校验报错** | 主 MLA 写死 `BF16`（忽略 `--kv-cache-dtype`）；仅认 `sparse_mode=3`，角色须匹配三元组顺序 | `v0.34.0` 主 MLA 支持 **SFA C8**；索引器可独立选择 BF16、INT8 或 FP8，须匹配硬件 | 升级后开启 C8 须重新核算页字节与块长，不可沿用旧 `BF16` 预算 |
| **误把 `index_topk=2048` 当缓存裁剪上限或忽略 MTP 清单工作区** | 必须保留全部 `133K` 历史；主干+MTP 位置清单另占 `132.1 MiB/卡` | 延续全历史保留；`v0.34.0` 支持通过 `index_share_for_mtp_iteration` 开启 MTP 步间复用 | 历史预算须单独留出清单与 KDA 的 `12` 块；现役版本按实际组数重算 |

## 对照源码

本分册正文数值与执行链严格钉住例外 B 历史双机案例（`vllm@0fc695fc` + `vllm-ascend@db701c1f` + 模型配置 `690b7052` + 官方双机教程 `0576b647`）[S1][S2]：

- **层分流、稀疏 MLA 与三条目注册**：按层号区分 KDA 与稀疏 MLA、稀疏 MLA 构造（缩放 `qk_head_dim ** -0.5`、零维 NoPE 跳过旋转、`q_lora_rank=1536` 合并压缩）及主干位置清单缓冲见 `glm5_next.py`[C3]；MTP 第 `45` 层清单向上对齐至 `2176` 见 `glm5_next_mtp.py`[C6]；主缓存 `BF16` 写死与三份缓存角色顺序校验见 `indexer_kpool_mla.py`[C7]；Runner 按「后端类名 + 缓存规格」分组见历史运行器[C14]。
- **Lightning Indexer 与 SFA 内核**：kpool 压池与选位入口见 `glm5_next.py`、`glm5_next_lightning_indexer.py`（Triton vs PyTorch 分派）与 Triton 实现（仅完整池打分、展开并补尾、宽 `2051`、临时 `FP32` 分数行分块）[C9][C10]；推理稀疏重写（区别于单测 `_sparse_attention_pytorch`）与设备算子（`sparse_mode=3`、不返回 LSE）见 `indexer_kpool_mla_v1.py` 与 `device_op.py`[C8][C13]。
- **34 层 KDA 状态与执行**：KDA 状态形状、核长与投机格数校验见 `kimi_kda_state.py`[C11]；GDN 后端上报、Prefill 分段 `chunk_kda_fwd` / 拒 PCP 与 Decode `recurrent_kda` 见 `kimi_kda.py`[C12]。
- **`v0.34.0`** 的融合投影见 `glm5next/attention.py` 与 `kda.py` [C15][C16]，NoPE 和 DCP 校验见 `indexer_kpool.py` [C17]。清单补齐、步间复用和索引精度依次见来源 18–21。环形状态、PCP 输入恢复与验稿提交条件见来源 22–25。
- **推导与待核边界**：`33.6 / 370 MFLOP`、单查询 `22.0 / 89.4 MiB / 1.40 GiB`、`132.1 MiB` 清单工作区、`18.2 / 85.0 / 95.6 MiB` KDA 三口径与 `6,827` token（补齐页口径）/ `[7,041, 7,680]` token（`12` 块号离散口径）交点均由模型配置与源码公式静态推出[D]；`R1` 的 `4` token 提示词为教学设定[A]。待核：A2 实机上 SFA 与索引器的真实 HBM 流量、tiling 复用率、长上下文索引器耗时占比以及 AscendC 内部短卷积按 `num_accepted_tokens` 回退实现尚缺设备 trace 实测[I]。
