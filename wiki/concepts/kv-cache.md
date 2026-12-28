---
id: kv-cache
title: KV cache：新 token 留下历史，下一步接着读
type: concept
summary: >-
  每生成一个新 token，都要把前面的位置重新算一遍吗？模型把各层算过的键和值（K、V）保存在显存里，下一步直接读取，只为新位置计算这一份。下面的例子里，需要投影的位置从累计 18 个减到 6 个。
aliases:
  - KV Cache
  - KV 缓存
  - 推理缓存
  - 历史状态
  - 键值缓存
  - KV 显存
legacyAnchors:
  怎么开与开销边界: 启动配置与量化门槛核对
  常用启动配方与显存观测: 启动配置与量化门槛核对
  生产边界与防坑速查表: 启动配置与量化门槛核对
  常见误解: 省了重算要付什么代价
  kv-cache-是什么: 为什么每个已算位置都要在每层留下一行-k-和-v
  缓存按块存放一个位置的-kv-写进哪一格: 物理张量排布与块长利用率边界
chapters:
  - '02'
sources:
  - 'https://arxiv.org/html/2309.06180v1'
  - 'https://arxiv.org/html/2405.04434v5'
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'https://huggingface.co/Qwen/Qwen3-30B-A3B/raw/main/config.json'
  - 'vllm@ced6857a:vllm/v1/kv_cache_interface.py#L478-L555'
  - 'vllm@ced6857a:vllm/model_executor/layers/attention/attention.py#L538-L670'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L108-L590'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L1270-L1304'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/device_op.py#L143-L2040'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L6314-L6406'
  - 'vllm@ced6857a:vllm/v1/core/kv_cache_manager.py#L250-L385'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1613-L1670'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L3078-L3118'
  - 'vllm@ced6857a:vllm/config/cache.py#L39-L132'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L901-L943'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/configs/modelslim_config.py#L725-L1065'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_c8_mxfp.py#L181-L405'
  - 'raw:sha256-db0aa5f4bce49076d38bcfb2b8989e17e966c146a35d96e9f005c6f608e5b0a2.md#L1-L1317'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L1030'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: attention-qkv
    kind: builds-on
    note: 缓存里保存的正是各层算出的 K 和 V；查询打分、加权汇合与因果掩码为什么保证旧 K/V 不变，在此基础上展开
  - to: gqa
    kind: builds-on
    note: 标准注意力每 token 每层的缓存字节数按 KV 头数计，GQA 减少 KV 头省下的正是这份容量与每步读取带宽
  - to: prefill
    kind: builds-on
    note: Prefill 建立提示词历史并产出首个生成词，Decode 每步在已有缓存上只补算新位置
contradicts: []
updated: '2026-12-12'
origin: gap
rawSources:
  - >-
    raw/sha256-2a28422539646c75979505776b955f43b90df34b9bea504dc8c318c36f21b2ed.md
  - >-
    raw/sha256-db0aa5f4bce49076d38bcfb2b8989e17e966c146a35d96e9f005c6f608e5b0a2.md
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

## 为什么每个已算位置都要在每层留下一行 K 和 V？

在[穿过模型全景](request-overview.md)的两轮账本里，「我喜欢 → 猫。」生成了 4 个位置的完整文本，写进缓存的却只有位置 `0、1、2` 共 3 个位置。大模型生成文本是一次一个 [token](token.md) 往后接的：请求先在 [Prefill](prefill.md)（预填充）阶段读完提示词并选出第 1 个输出 token，再转入 Decode（解码）阶段逐词续写（服务侧五站流程与首响指标见[敲下回车之后](request-journey.md)）。

每往下写一个词，最新位置都要在每一层做一次 [Attention](attention-qkv.md)（注意力）：先算出查询 `q`、键 `k` 和值 `v`，再用自己的 `q` 与前面所有位置的 `k` 打分，按权重把各位置的 `v` 汇合起来。这带来一个贯穿整段生成的硬需求：**新位置每一步都要读取前面所有位置的 `k` 和 `v`，而那些旧位置的 `k`、`v` 自从第一次算出来之后就再也不会改变。**

为了看清多步生成中重算次数的膨胀，下面把提示词扩成 `3` 个位置、共生成 `4` 个输出词（每条向量仍取 `4` 个数，属独立教学示意，开篇两轮例子中的 `2` 个提示位置不再沿用）。先走前两步：第 1 步模型把位置 `0, 1, 2` 并排算完，每个位置在本层留下一行 `k`、一行 `v`，并在步末采样出位置 `3` 的新词——**注意此时位置 `3` 虽已生成，却尚未作为输入跑过前向，所以缓存里还没有位置 `3` 的 `k₃、v₃`**；到了第 2 步，模型只把位置 `3` 作为新输入排入计算：

```wiki-diagram
file: kv-cache
```

在第 2 步里，$k_0, k_1, k_2$ 与 $v_0, v_1, v_2$ 和第 1 步完全一致。引擎只需为新位置 `3` 算出 $q_3, k_3, v_3$，把 $k_3, v_3$ 追加到表尾，再用 $q_3$ 对 `4` 行 `K` 打分、汇合 `4` 行 `V`。保存在显存（HBM，高带宽显存）里承接这两张历史表的空间，就是 **KV cache**（注意它缓存的是各层注意力投影后的 `K`、`V` 状态，而不是 token 编号或首层 [Embedding](embedding.md) 词向量）。三条规律决定了它的形态：

1. **为什么旧位置的 $K_{0..t-1}, V_{0..t-1}$ 永远不变？** 生成模型受[因果掩码](attention-qkv.md#因果掩码限定每个位置能访问的历史)约束，任何位置只能看见自己和前面的位置；后面新接上的词对旧位置零反向影响，读缓存与从头重算在数学上严格等价[^fp-order]。
2. **为什么只存 `K`、`V`，不存 `Q`？** 查询只来自本步正在推进的新位置：$q_3$ 在第 2 步打完分即告作废，后续步骤绝不会回头读取旧位置的 `q`。
3. **为什么每一层都必须各自存一份？** 第 2 层的输入依赖第 1 层算完后的[隐藏向量](layers-and-hidden.md)，各层的 `k`、`v` 由本层隐藏向量乘本层投影权重得出，层间数值互不通用。

[^fp-order]: **浮点累加顺序差异**：读缓存与从头重算在数学上完全等价；工程上 Prefill 走分块矩阵算子、Decode 走逐词算子，浮点加法结合顺序不同偶发在采样临界点产生末位差异，固定方法见[批不变性](batch-invariance.md#为什么末位会跟着批变同一个和分几份来加)。

## 为什么需要 KV cache：不存的话要重算多少？

既然第 2 层依赖第 1 层的输出、第 3 层依赖第 2 层的输出，一旦不保留各层的 `k`、`v`，下一步想重新拿到旧位置在每一层的 `k`、`v`，就只能把整段已有文本从第 1 层一路重跑到最后一层。

把刚才 `3` 个提示词位置的例子接着走完，一共生成 `4` 个输出词。下图纵轴列出每一步前向，每行格子数对应本步送入模型跑投影的位置数：

```wiki-diagram
file: kv-cache-recompute
```

设提示词长度为 $P$、共生成 $G$ 个输出 token。由于第 $G$ 个输出词被采样出来后生成立即结束、不再送入下一轮前向，请求实际经历 `1` 步 Prefill 加 $G - 1$ 步 Decode。不存缓存与存缓存经过前向的位置总次数分别为：

$$N_{\text{no-cache}} = \sum_{k=0}^{G-1} (P + k) = G \cdot P + \frac{G(G - 1)}{2}, \qquad N_{\text{cached}} = P + (G - 1)$$

把小算例、短输入长答与常规长对话放在一起对比：

| 序列设定 | 前向总步数（`1` 步 Prefill + `G - 1` 步 Decode） | 不存缓存的位置前向次数 $N_{\text{no-cache}}$ | 存缓存的位置前向次数 $N_{\text{cached}}$ | 位置前向比值 |
| --- | --- | --- | --- | --- |
| 图示小算例（`P = 3, G = 4`，示意） | `1 + 3 = 4` 步 | `3 + 4 + 5 + 6 = 18` 个位置次 | `3 + 1 + 1 + 1 = 6` 个位置次 | **`3×`** |
| 短输入长答（`P = 4, G = 200`） | `1 + 199 = 200` 步 | `200 × 4 + 19,900 = 20,700` 个位置次 | `4 + 199 = 203` 个位置次 | **`≈ 102×`** |
| 常规长回答（`P = 512, G = 2,048`，示意） | `1 + 2,047 = 2,048` 步 | `1,048,576 + 2,096,128 = 3,144,704` 个位置次 | `512 + 2,047 = 2,559` 个位置次 | **`≈ 1,229×`** |

注意表末的 `102×` 或 `1,229×` 是**经过模型前向的位置次数之比**，不等同于端到端耗时加速比：Prefill 并排处理整段位置属于高复用矩阵乘矩阵，而单序列 Decode 每步只算 `1` 个位置却要通读全部历史缓存，两者的算力利用率完全不同。

## 存一份要多少？从一个位置、一层往上乘

标准注意力的 KV cache 容量等于**单位置单层元素数 × 模型层数 × 已缓存位置数 × 单元素字节数**。先延续上面的小算例从最小单元往上乘：

```wiki-diagram
file: kv-cache-size
```

每层 `1` 组 `k`、`v` 各 `4` 个数，共 `3` 层，BF16 每数占 `2 B`：`1` 个位置在 `1` 层存 `4 + 4 = 8` 个数，跨 `3` 层存 `24` 个数；生成 `4` 个输出词后缓存里留着位置 `0..5` 共 `6` 个位置，总计 `24 × 6 = 144` 个数，折合 **`288 B`**。

### 多个 KV 头与 Qwen3 标准模型实算

真实大模型的一层注意力会并排拆成多个头，并普遍采用 [GQA](gqa.md#缓存容量按-kv-头数计算) 让多个查询头共享同一组 KV 头。设模型总层数为 $L$、总 KV 头数为 $n_{\text{kv}}$、张量并行卡数为 $T$、每头维度为 $d_h$、单元素字节数为 $b_{\text{dtype}}$（BF16/FP16 为 `2 B`，INT8/FP8 主体为 `1 B`）。每卡每 token 单层与全模型缓存字节数为：

$$\text{Bytes}_{\text{tok, layer}} = 2 \times \max\!\left(1, \frac{n_{\text{kv}}}{T}\right) \times d_h \times b_{\text{dtype}}, \qquad \text{Bytes}_{\text{tok, model}} = L \times \text{Bytes}_{\text{tok, layer}}$$

最前面的系数 `2` 对应 `K`、`V` 两张表。**务必留意 `TP > n_kv` 时的跨卡复制拐点**：以下假定查询头数能被并行度整除，且 KV 头数和并行度中的大数能被小数整除。当 $T \le n_{\text{kv}}$ 时每卡均分 $n_{\text{kv}} / T$ 个 KV 头；一旦 $T > n_{\text{kv}}$，每卡必须保底复制留存 `1` 个头——例如 $n_{\text{kv}} = 4$ 的 `Qwen3-30B-A3B` 从 `TP = 4` 扩到 `TP = 8` 时，每卡仍驻留 `1` 个头（`24 KiB/tok`），单卡每词缓存不会继续减半到 `12 KiB/tok`。

日常心算可记一个基准：`32` 层、`8` 个 KV 头、`128` 维的 BF16 模型每词占 `128 KiB`，`4K` 序列占 `512 MiB`，`16` 条并发占 `8 GiB`。下面落到 `v0.30.0` 主基线的两款真实模型 [Qwen3-8B 与 Qwen3-30B-A3B](hf-model-anatomy.md)：

```wiki-diagram
file: kv-cache-fig-qwen3-scaling
```

在单卡 `Qwen3-8B` 上，一个词刚进模型时的 BF16 向量占 `4,096 × 2 B = 8 KiB`。这份向量是临时激活，不计入 KV cache。真正留给后续词读取的是每层各 `2 KiB` 的 K 和 V，合计每层 `4 KiB`，跨 36 层才有下表的 `144 KiB`。

下表按二进制单位（`1 KiB = 1,024 B`、`1 MiB = 1,024 KiB`、`1 GiB = 1,024 MiB`）计算两款模型从单 token 到 `B = 32` 并发长上下文批次的显存占用。

| 核算尺度 | `Qwen3-8B`（稠密 GQA，`TP = 1`） | `Qwen3-30B-A3B`（稀疏 MoE，整模口径） | `Qwen3-30B-A3B`（`TP = 4` 每卡口径） |
| --- | --- | --- | --- |
| 结构参数（$L$ / $n_q$ / $n_{\text{kv}}$ / $d_h$） | `36` 层 / `32` Q 头 / `8` KV 头 / `128` | `48` 层 / `32` Q 头 / `4` KV 头 / `128`（`128` 专家） | 每卡分担 `4 ÷ 4 = 1` 个 KV 头 |
| **1 token 单层 / 全模型（BF16 `2 B`）** | `4,096 B`（`4 KiB`）/ **`147,456 B`（`144 KiB`）** | `2,048 B`（`2 KiB`）/ **`98,304 B`（`96 KiB`）** | `512 B` / **`24 KiB / 卡`** |
| 单序列 `4K`（`4,096` tok，BF16） | **`576 MiB`** | **`384 MiB`** | **`96 MiB / 卡`** |
| 单序列 `32K`（`32,768` tok，BF16） | **`4.5 GiB`** | **`3.0 GiB`** | **`0.75 GiB / 卡`** |
| `B = 32` 并发 × `32K`（BF16） | **`144 GiB`**（单卡 `64 GiB` 装不下） | **`96 GiB`** | **`24 GiB / 卡`** |
| `C8`（INT8 8 比特 KV 量化，`1 B` 主体理想值 `0.5×`） | `72 KiB/tok`；`B=32×32K` 理想值 **`72 GiB`** | `48 KiB/tok`；`B=32×32K` 理想值 **`48 GiB`** | `12 KiB/tok`；`B=32×32K` 理想值 **`12 GiB / 卡`** |

对照这三列数据能直接看清三条规律：

- **GQA 省在 KV 头数**：若 `Qwen3-8B` 不做 `4:1` 分组共享而存满 `32` 个 KV 头，单 token 容量会翻 `4` 倍至 `576 KiB`，单条 `32K` 序列就要吃掉 `18 GiB`。
- **KV 容量只看注意力层与 KV 头，不看模型总参数量**：`Qwen3-30B-A3B` 虽有 `30.5B` 总参数与 `48` 层，但 `128` 个路由专家只占静态权重、不产逐词 KV；因其 $n_{\text{kv}} = 4$ 比 `8B` 少一半，整模每 token 反而省三分之一（`96 KiB` vs `144 KiB`）。
- **`C8` 量化压低单元素字节**：长上下文叠高并发突破 BF16 容量上限时，昇腾 `C8` [KV cache 量化](kv-cache-quantization.md)把主 K/V 从 `2 B` 压到 `1 B`（表中 `72 / 48 KiB/tok` 为 `1 B` 主体理想值，启用条件与 `MXFP8` 额外缩放因子见文末配置核对表）。

上表属于公式静态推导；落到 `Ascend 910B3`（`CANN 9.1.0`、`v0.30.0`，进程可见总显存基数 `60.96 GiB`）启动实测中，扣除权重、激活峰值、`non_torch` 后（随后捕获图另占显存）的实际可用 KV 池容量如下（完整七级扣减见 [KV cache 显存预算](kv-cache-memory-profiling.md) 与 [Ascend 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）：

| `Ascend 910B3` 实测拓扑（`v0.30.0`） | 显存比例 `u` | 每卡权重占存 | 每卡可用 KV 池 | 全实例 KV 容量（`tokens`） |
| --- | --- | --- | --- | --- |
| `Qwen3-8B` · `TP = 1` | `0.85` | `15.29 GiB` | **`36.29 GiB`** | **`264,192`**（`32K` 并发上限 `8.06×`） |
| `Qwen3-8B` · `TP = 4` | `0.85` | `3.84 GiB` | **`47.35 GiB`** | **`1,379,200`** |
| `Qwen3-8B` · `TP = 8` | `0.85` | `1.94 GiB` | **`49.27 GiB`** | **`2,869,888`** |
| `Qwen3-30B-A3B` · `TP = 4 + EP = 4` | `0.88` | `14.27 GiB` | **`38.73 GiB`** | **`1,692,032`** |
| `Qwen3-30B-A3B` · `DP = 2 + TP = 4 + EP = 8` | `0.88` | `7.52 GiB` | **`45.21 GiB`** | **`3,950,336`**（双 DP 合计） |

```wiki-tool
tool: formula-ruler
mode: kv-token-bytes
model: qwen3-8b
title: 随文活体算例标尺 · 单词与分块 KV 容量
summary: 切换模型预设、昇腾卡型、TP 并行度或自定义 config.json，实时换算单层/全层每 token 字节数、128-token 物理块大小与可用 KV 池容量。
```

## 省了重算，要付什么代价？

KV cache 本质上是**拿显存空间与访存带宽换计算**——这也是初学者最容易搞反的一点：它不是为了省显存，恰恰相反，它是主动多占 HBM 来省掉旧位置重算；量化与卸载才是在它占住显存之后设法减负。它把逐步生成期间重复算旧位置投影的工作从 $O(t^2)$ 降到 $O(t)$，但标准全注意力整段生成的注意力打分与历史读取累计仍是 $O(t^2)$，并伴随三项持续开销：

1. **历史状态常驻 HBM**：容量随序列长度和并发数线性膨胀。引擎在 Worker 启动期做完峰值探测（见 [NPUWorker 启动时序](npu-worker-lifecycle.md)）后一次性划出固定块池；池满时新请求排队、在跑请求触发抢占。压缩在线显存靠 [KV cache 量化](kv-cache-quantization.md)或外置 [KV Pool](kv-pool.md)；而 [KV cache CPU 卸载](kv-cache-cpu-offload.md)把淘汰块暂存主机内存，省的是再次命中时的重算而非在线池占用。
2. **缓存节省重算，完整注意力仍会访问可见历史**。`Qwen3-8B` 单条 `32K` 序列每步涉及 `4.5 GiB` 的 BF16 历史 KV。这是按元素数推导的逻辑数据量，实际 HBM 流量还受片上复用和重复读取影响。[缓存量化](kv-cache-quantization.md)可减少每个元素的字节数，[稀疏注意力](sparse-attention.md)可减少访问的位置，[线性注意力](linear-attention.md)则改用状态。
3. **物理空间须按定长块管理**：**KV cache** 是各层状态数据本体；**[PagedAttention](paged-attention.md)** 把显存池切成定长物理块按需借还（请求结束只归还块引用、不擦除 HBM 原地旧值）；**[Block Table](block-table.md)** 把请求的逻辑位置翻译成物理槽位；**[Prefix Caching](prefix-caching.md)** 让不同请求共享写满的相同前缀块——即便关闭跨请求 `--enable-prefix-caching`，同一条请求在 Decode 期间依然每步读写自己的 KV cache。

### 物理张量排布与块长利用率边界

为了在不连续的物理块里定位第 `p` 个逻辑位置，引擎为每条请求维护一张记录逻辑块对应物理块号的**块表**，再用“物理块号 × 块长 + 块内偏移”换算成一维物理**槽号**。例如块长为 `4`、块表为 `[7, 2, 9]`，从零数的 `p=6` 在第 `6 // 4 = 1` 列，块内偏移 `6 % 4 = 2`，写入槽号 `2 × 4 + 2 = 10`。池中 `0` 号块保留作占位。

至于物理池为什么要切成定长块，以及逻辑位置 $p$ 如何经整除取余和查表换算成物理槽位 `slot`，将在后续 [PagedAttention](paged-attention.md) 与 [Block Table](block-table.md) 逐格推演（也可直接播放交互场景[块表中的缓存生命周期](block-table.md#scene-inference-mechanism-1)）。回到缓存张量本身，标准注意力每层在启动时一次性建好五维物理块池：默认形状为 `(2, num_blocks, block_size, num_kv_heads, head_size)`[^layout-env]。每步前向算完本层投影后，昇腾后端在 `reshape_and_cache` 内按 `slot_mapping` 调用 `npu_scatter_pa_kv_cache`（310P 路径调 `_npu_reshape_and_cache`）把新 `k`、`v` 散射落槽；随后的注意力读取分两路——有历史缓存的 Decode、前缀命中或分块续算路径把 `block_table` 传给算子原地跨块读取，而无历史的首次 `PrefillNoCache` 直接读取本步连续 `k`、`v`（`block_table=None`，同时仍由 `reshape_and_cache` 写入缓存供后续复用）。

[^layout-env]: **轴序环境变量 `VLLM_KV_CACHE_LAYOUT`**：设为 `LBHNC` 或 `HND` 时，物理缓存张量的头轴与块内位置轴对调为 `(2, num_blocks, num_kv_heads, block_size, head_size)`；总字节数不变，但内存排布与默认互不兼容，切换前须确认目标注意力算子路径支持该轴序。

由于物理块按整块借出，**请求实际占住的槽位数**与**已写入的有效数据量**必须分开统计——末块未写满的空槽在请求结束归还前无法借给别人。仍以首节写入 `6` 个有效位置的例子对照三种块长：

| 块长设定 $B$ | 借用块数 $\lceil 6 / B \rceil$ | 实际占住槽位数 | 已写数据利用率 | 工程取舍 |
| --- | --- | --- | --- | --- |
| `B = 4`（小算例示意） | `2` 块 | `2 × 4 = 8` 格 | `6 ÷ 8 = 75.0%` | 末块仅空 `2` 格，但长序列块表过长 |
| `B = 16`（上游早期默认） | `1` 块 | `1 × 16 = 16` 格 | `6 ÷ 16 = 37.5%` | 末块空 `10` 格 |
| `B = 128`（昇腾 NPU 标准默认） | `1` 块 | `1 × 128 = 128` 格 | `6 ÷ 128 ≈ 4.7%` | 契合 NPU 连续突发 DMA 搬运；盲目调大会放大短请求末块空余与混合模型状态页补齐开销（除 `C8_MXFP` `512` 或特定混合模型对齐需求外保持默认 `128`，见 [KV cache 规格](kv-cache-spec.md)） |

## 已生成的 token，为何还可能没有自己的缓存？

文本里已经有 $N$ 个词，不代表缓存里已经写满了 $N$ 个位置的状态。工程上要分清四个观察口径：请求已经持有哪些 token 编号，可以看 `all_token_ids`（其中包括提示词和已经生成的输出）；调度器已经把计算推进到哪里，可以看 `num_computed_tokens`；相应的 `K`、`V` 是否已经写入设备缓存，还要看实际执行进度；至于用户看见了多少文字，还取决于反分词、停止符处理和流式传输。**一个输出 token 在本步末尾刚被采样出来时，还没有作为输入跑过模型前向，要等下一步进前向才会写下它自己的 `k`、`v`。** 下图以普通同步逐词生成、本步执行完毕后的时刻为例，把首节 `3` 词提示词 + `4` 词输出的 `7` 格 `all_token_ids` 与 `6` 格已写缓存对齐，并并列标出另外三类可能改变进度差的运行情形：

```wiki-diagram
file: kv-cache-specimen-progress
```

同理，`4` 词提示词生成 `200` 个输出词完结时，完整文本共 **`204` 个 token**，而缓存里实际只写了 **`203` 个位置**。四类错位时刻的调度处理如下：

| 典型运行时刻 | 文本或候选进展 | 缓存真实状态 | 调度器进度处理 |
| --- | --- | --- | --- |
| **刚采样出新词 / 末词完结** | 已追加最新输出词 | 该词尚未跑过前向，**无自身 KV 槽位数据** | 下一步作为输入调度时补写；若已命中结束条件则直接释放块 |
| **[分块预填充](chunked-prefill.md)** | 长 prompt 已完整入队 | 仅前几段已算完，后半段尚未进前向 | `num_computed_tokens` 停在已算分块边界，后续轮次接力续算 |
| **[Prefix Caching](prefix-caching.md) 命中** | 前缀与历史满块哈希一致 | 直接挂接旧满块；全命中上限锁在 `num_tokens - 1` | 至少留最后 `1` 个词（按块对齐时可能整块）进前向重算以取 `logits` |
| **[投机解码](speculative-decoding.md)验稿 / 抢占重算** | 草稿一次送验多个候选词 | 被拒候选写过的槽位作废；被抢占请求的块号已收回 | 验稿后回退 `num_computed_tokens` 下步原地覆写；抢占恢复时重借块重算 |

## 不是每种 attention 都存完整的 K、V

前文推演的是标准 GQA：每层、每个 KV 头、每个位置各存一条 `k` 和一条 `v`（带 [RoPE](rope.md#在推理引擎里旋转发生在哪一步) 的模型在落槽前已把旋转位置编码施加在 `k` 上，后续读出即用）。把 Prefill / Decode 数据流、昇腾 5D 物理块池布局与五条正交减压路线合在一张全景图里，能直接看清各项优化分别削减了公式里的哪一项：

```wiki-diagram
file: kv-cache-specimen-layout
```

现代架构为了压低容量或读取带宽演化出多类变体，引擎把这些跨步保留的状态统一纳入同一块池管理（定量对比见[四种注意力的代价](attention-cost.md)与[缓存规格](kv-cache-spec.md)）：

| 机制与对应规格 | 缓存里实际存什么 | 容量随长度 $t$ | 单步读取随长度 $t$ | 核心取舍与边界 |
| --- | --- | --- | --- | --- |
| **标准 [GQA](gqa.md)**（`FullAttentionSpec`） | 每组共享 KV 头的完整 `k`、`v` | $O(t)$ 线性增长 | 通读全部 $t$ 个位置 | 结构通用，长序列受限于容量与读取带宽 |
| **压缩 [MLA](mla.md)**（`MLAAttentionSpec`） | `k`、`v` 联合压缩的短潜向量加可选 RoPE 段 | $O(t)$，单位置显著变窄 | 通读压缩潜向量 | 解压矩阵吸收进查询与输出投影，免展开完整多头 K/V |
| **[稀疏注意力](sparse-attention.md) / SWA** | 稀疏 MLA 存全量潜向量与压缩索引 K；滑窗 SWA 可只留近期窗口 | 稀疏 MLA 为 $O(t)$；纯 SWA 有界 | 仅读 `top-k` 挑中位置或窗口内位置 | 稀疏 MLA 省主注意力读取不省主存，且每步仍须经索引器扫描全量历史索引 K 筛出 `top-k`；滑窗淘汰后走 [SWA 有界回放](swa-bounded-replay.md) |
| **[线性注意力](linear-attention.md)**（KDA / GDN，`MambaSpec`） | 固定形状递推矩阵状态加短卷积状态 | **$O(1)$ 恒定大小** | **$O(1)$ 原地读写** | 长文本与长度无关，但回退与任意切点复用受状态快照限制 |
| **跨层共享**（`kv_sharing_target_layer_name`） | 消费层**不建缓存**，直接共指前序目标层的 `K`、`V` | 共享层增量为 `0` | 读目标层同一份缓存 | 缓存管理器跳过消费层规格，写入入口拦截防误覆写 |

至于同时混有 `34` 层 KDA 线性状态、`12` 层稀疏 MLA 潜向量（`11` 层主干 + `1` 层 MTP）与 MTP 草稿层的异构模型如何分组借块及验稿回退，详见独立全案分册：[GLM-5.3-Flash 双池状态与 MTP 验稿回退](glm-5-3-flash-kv-and-mtp.md)。

## 启动配置与量化门槛核对

同请求跨步 KV cache 常驻生效，无独立开关；线上主要调节跨请求前缀复用（`--enable-prefix-caching`，`v0.30.0` 对生成类模型未显式传参时默认开启）、缓存精度（`--kv-cache-dtype`）与物理块长（`--block-size`，昇腾默认 `128`）。

1. **标准 BF16 在线服务（默认 `block-size = 128` + 跨请求前缀复用）**：

```bash
export VLLM_USE_MODELSCOPE=True
vllm serve Qwen/Qwen3-8B \
  --gpu-memory-utilization 0.85 \
  --block-size 128 \
  --enable-prefix-caching
```

2. **ModelSlim `C8` 量化检查点启用 INT8 KV 缓存**（须加载 `quant_model_description.json` 声明 `"kv_cache_type": "C8"` 的校准检查点，不可对纯 BF16 权重单传 `--kv-cache-dtype int8`）：

```bash
vllm serve /path/to/Qwen3-8B-w8a8-c8 \
  --quantization ascend \
  --kv-cache-dtype int8 \
  --gpu-memory-utilization 0.85
```

启动后可在日志中核对 `Available KV cache memory` 与 `NPU KV cache size: ... tokens` 是否符合预算预期。涉及量化格式、特殊排布或并行扩容时，注意核对以下四项源码硬约束：

| 配置项 / 场景 | 触发条件与约束（`v0.30.0` 主基线） | 报错表现与处置 |
| --- | --- | --- |
| **`--kv-cache-dtype int8`（`C8`）** | GQA 模型须同时传 `--quantization ascend` 且 ModelSlim `quant_model_description.json` 含 `"kv_cache_type": "C8"`（W8A8 权重量化不自动等于 C8 缓存量化） | 对纯 BF16 或未校准 C8 的权重开启时启动期直接抛 `ValueError` |
| **`--kv-cache-dtype mxfp8`（`C8_MXFP`）** | 仅限 Ascend 950（`A5`），`--block-size` 须为 `512` 整数倍，且另占 `+1/32` 字节 `E8M0` 缩放因子（约 `1.03125 B/数`，`Qwen3-8B` / `30B-A3B` 单词实际约 `74.25 / 49.5 KiB`） | 非 `512` 倍数 `--block-size` 启动抛 `ValueError`；容量评估须计入缩放因子 |
| **`enable_kv_nz` 排布加速** | 仅支持非稀疏 MLA 模型且须运行在 PD 分离的解码节点路径 | 非 MLA、含稀疏或非 PD 解码节点开启时抛 `RuntimeError` / `NotImplementedError` |
| **`TP > n_kv` 扩容天花板** | $T > n_{\text{kv}}$ 时跨卡复制 KV 头（如 `Qwen3-30B-A3B` 在 `TP = 8` 每卡保底 `1` 头 `24 KiB/tok`），单卡每词 KV 不再随 TP 减半 | DP 可把不同请求分给多个副本。若要让同一张卡放下更长的单条序列，可评估受支持的 `C8` KV 量化 |

## 对照源码

### 源码位置

要核对每个词写进了哪里，沿 `reshape_and_cache` 的 `slot_mapping` 往下看。同一个槽号分别定位到 `key_cache` 和 `value_cache` 里的 K、V 两行。跨层共享的消费层会提前返回，避免覆盖共享内容。

- **四版本演进对照**：`v0.30.0`、`v0.32.0rc`、`v0.34.0` 与 `main` 四个窗口内的默认轴序与写槽算子、MRV2 接管与物理移除 `worker/v1/`、`request.get_max_cache_hit_length()` 收口及 `glm5next` 独立 `draft_groups` 演进详见**上方版本切片**。
- **原理、模型参数与 `910B3` 真机实测来源**：PagedAttention 论文定义跨步历史复用与按需分页分配[S1]；DeepSeek-V2 论文给出 MLA 潜向量联合压缩[S2]；`Qwen3-8B` 与 `Qwen3-30B-A3B` 结构维度取自官方 `config.json`[S3][S4]，离线核验底稿见快照[S18]；`Ascend 910B3`（`v0.30.0`、`CANN 9.1.0`）`Qwen3-8B`（`TP=1/4/8`）与 `Qwen3-30B-A3B`（`TP4+EP4`、`DP2+TP4+EP8`）启动日志实测可用 KV 容量见真机快照[M19]。
- **标准注意力规格、形状、开关与写入（`v0.30.0`）**：上游 `FullAttentionSpec` 定义页字节数，`Attention` 因昇腾后端声明 `forward_includes_kv_cache_update = True` 跳过外部更新[C5][C6]；跨请求前缀复用默认开关与 `--kv-cache-dtype` 定义见 `arg_utils.py` 与 `cache.py`[C13][C14]；昇腾 `AscendAttentionBackend` 定义默认与 `LBHNC`/`HND` 轴序、`C8`/`C8_MXFP` 量化与 `reshape_and_cache` 跨层共享拦截[C7][C8]，底层由 `DeviceOperator` 分发至 `npu_scatter_pa_kv_cache`（A2/A3/A5）或 `_npu_reshape_and_cache`（310P）[C9]。
- **量化校验、前缀上限与跨层共享**：`enable_kv_nz` 校验位于 `ascend_config.py`[C15]，ModelSlim `"kv_cache_type": "C8"` 解析与未校准 GQA `int8` 拦截位于 `modelslim_config.py` 与 `attention_v1.py`[C16][C7]，`C8_MXFP` 的 `+1/32` `E8M0` 缩放因子与 `512` 块长约束位于 `attention_c8_mxfp.py`[C17]；`KVCacheManager.get_computed_blocks` 将全命中上限锁在 `request.num_tokens - 1`[C11]，`Scheduler` 维护 `num_computed_tokens` 与输出更新进度（对应 `vllm/v1/core/sched/scheduler.py#L1520-L1534,L1613-L1670`；`Request.all_token_ids` 与 `num_tokens` 定义见同提交 `vllm/v1/request.py#L145-L156,L265-L293`）[C12]，`NPUModelRunner` 跳过跨层共享消费层规格[C10]。
- **数值推导与待核项**：3 位置 / 4 维与 `B = 4` 分块及 `B = 32` 并发规模为教学对照设定[A]；位置前向次数比值公式、`Qwen3-8B`（`144 KiB/tok`、`32K` 占 `4.5 GiB`、`B=32` 占 `144 GiB`、`C8` 理想 `72 GiB`、`MXFP8` `74.25 KiB/tok`）与 `Qwen3-30B-A3B`（整模 `96 KiB/tok`、`TP=4/8` 每卡 `24 KiB/tok`、`MXFP8` `49.5 KiB/tok`）均由模型配置与源码公式严格推出[D]；长上下文 Decode 受 HBM 带宽主导由单步通读量与算术强度归纳得出[I]。待核：Prefill 与 Decode 浮点累加顺序差异触发采样分叉的概率暂无本站 `Ascend 910B3` 真机实测对比。
