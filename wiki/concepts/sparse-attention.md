---
id: sparse-attention
title: 稀疏注意力：先挑位置，再只读这些位置
type: concept
summary: >-
  稀疏注意力把「找相关历史」与「精算主注意力」拆成两步：每个查询先从因果历史中挑出少量关键位置（如 DeepSeek-V3.2 的 DSA 用轻量 indexer 选 top-k），再只在入围位置上打分、重归一化与汇合，将主注意力开销从 O(L²) 压到 O(Lk)；落选历史仍须留在缓存中备选。
aliases:
  - 稀疏注意力
  - Sparse Attention
  - 密集注意力
  - Dense Attention
  - 滑动窗口注意力
  - sparse mask
  - top-k 注意力
  - 稀疏 MLA 的位置选择
  - IndexCache
  - indexer
  - 索引缓存
  - 跨层位置复用
chapters:
  - '02'
sources:
  - 'https://arxiv.org/abs/1706.03762'
  - 'https://arxiv.org/abs/1904.10509'
  - 'https://arxiv.org/html/2512.02556v1'
  - 'https://arxiv.org/html/2603.12201v1'
  - 'vllm@62d4bc3c:docs/features/index_cache.md#L1-L50'
  - 'vllm@62d4bc3c:vllm/model_executor/models/deepseek_v2.py#L1138-L1238'
  - 'vllm@62d4bc3c:vllm/models/deepseek_v32/__init__.py#L15-L33'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_v1.py#L907-L975'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_v1.py#L2407-L2450'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/indexer.py#L387-L476'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/indexer_kpool.py#L803-L868'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/indexer_kpool.py#L912-L939'
  - 'vllm@62d4bc3c:vllm/config/attention.py#L164-L181'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/hisparse/connector.py#L6-L20'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: attention-qkv
    kind: builds-on
    note: 评分、softmax、V 汇合和因果掩码都在那里讲；本页只改变哪些历史位置参与计算
  - to: mla
    kind: builds-on
    note: 现代内容稀疏注意力常叠在 MLA 潜向量压缩之上，共享一份潜缓存供全部查询头按清单读取
  - to: block-table
    kind: builds-on
    note: 稀疏注意力挑出的历史位置编号经块表换算物理块与槽位后读取
  - to: gqa
    kind: alternative-to
    note: GQA 通过减少 KV 头数降带宽但仍扫全历史；内容稀疏注意力则按查询动态挑出少量关键历史位置
  - to: linear-attention
    kind: alternative-to
    note: 线性注意力用固定大小递推状态取代逐位置扫描；内容稀疏注意力仍保留逐位置历史但只读 top-k 子集
  - to: swa-bounded-replay
    kind: alternative-to
    note: 滑动窗口注意力按固定近期窗口丢弃远端历史；内容稀疏注意力保留全历史并允许跨长距离按内容召回
contradicts: []
updated: "2026-12-28"
origin: gap
legacyAnchors:
  放到-glm-双机一个查询在一层稀疏-mla-里怎样挑怎样读: 按池压缩变体与-glm-稀疏-mla-案例入口
  按池挑选实战一个查询在一层稀疏-mla-里怎样挑怎样读: 按池压缩变体与-glm-稀疏-mla-案例入口
  会报什么错: 索引复用与并行配置边界核对
  开销和什么时候别开: 索引复用与并行配置边界核对
  常见误解: 索引复用与并行配置边界核对
  生产边界与防坑速查表: 索引复用与并行配置边界核对
---

## 每个查询都要把全部历史读一遍吗？

在标准[注意力（Attention）](attention-qkv.md)（如主基线标尺 `Qwen3-8B` / `Qwen3-30B-A3B` 采用的密集因果注意力）中，当前位置的 **query（查询向量）** 要与因果范围内每一个历史位置的 **key（键向量）** 逐一打分，经 **Softmax**（归一化为和为 `1` 的概率权重）后再加权汇合 **value（值向量）**。当上下文拉长到几万甚至十几万 token 时，每生成一个新词都要把整段历史从 HBM（高带宽显存）重读一遍。

**Sparse Attention（稀疏注意力）把「找相关位置」和「精算主注意力」拆成两步：每个查询先从因果历史里挑出一小批候选位置，再只在这些入围位置上打分、做 Softmax 并汇合 `V`；落选位置本步直接跳过主注意力计算。**

主流按内容动态挑选分两种粒度：一种是**逐位置打分**（如 DeepSeek-V3.2 的 **DSA，DeepSeek Sparse Attention** 及下方直觉图），由头少维窄的轻量打分器 **lightning indexer（轻量索引器）** 给每个历史位置粗打分并选出前 $k$ 个（**top-$k$**，典型预算 $k = 2{,}048$），再交给昇腾稀疏融合注意力内核 **SFA（Sparse FlashAttention）** 完成主注意力计算；另一种是**压池后选组**（如 `GLM-5.3-Flash` 的 KPool，先把每 `4` 个相邻位置压成一池再选池展开并补尾）。

```wiki-diagram
file: sparse-attention-intuition
```

上图用 `12` 个历史位置、预算 $k = 4$ 作教学示意：索引器给全部历史粗打分，主注意力只读深色前 `4` 格并只在这 `4` 项之间做 Softmax；虚线落选格仍留在 [KV cache](kv-cache.md)（键值缓存）中，供后续查询重新挑选。把「挑位置」和「算主注意力」拆开后，相邻层甚至还能直接复用同一份位置清单（详见后文 [IndexCache 一节](#相邻层能否沿用同一份位置清单indexcache)）。

## 为什么能省，代价在哪？

先算密集注意力的工作量：无前缀缓存整段预填充 $n$ 个提示词位置时，因果下三角共有 $n(n+1)/2$ 个「查询–键」对；解码（Decode）每步单查询的工作量随可见历史长度 $L$ 线性增长。若每个查询最多只挑 $k$ 个位置（$k \ll L$），$L$ 个查询在主注意力上的核心计算量与主缓存读取量就从 $O(L^2)$ 压到 $O(Lk)$。

按内容动态挑选（以 DSA 为代表）要付出三笔固有代价：

1. **索引器自己仍要扫一遍全部历史**：它要给每个可见历史位置打粗分，工作量仍随 $L$ 增长（整段为 $O(L^2)$），只是索引器头少、维窄且可用低精度计算，因此省下的是沉重的主注意力那一份，而非全部开销。
2. **历史一条也不能删**：本步落选的位置，下一个新词可能重新需要，所以全部历史仍须留在 KV cache 里，索引器还要另存一份自己的压缩键。**读得少，绝不等于存得少。**
3. **输出与密集注意力不同，模型必须为此训练过**：Softmax 只在入围位置之间重新归一化，输出数值会改变。DeepSeek-V3.2 为此采用两段训练——先冻结主干、用 **KL 散度**（衡量两个概率分布差异的距离指标）训练索引器去逼近主注意力分布，再放开 top-$k$ 选位联合微调全模型。因此稀疏注意力是模型架构的一部分，不是能给 `Qwen3` 这类未带索引器权重的普通密集模型在推理期随手打开的部署开关。

「必须保留全部历史」针对后续仍可能召回任意旧位置的按内容稀疏；纯局部滑窗不再访问窗口外位置，满足模型语义时可淘汰旧缓存（见 [SWA 有界回放](swa-bounded-replay.md)）。几种路线的对照如下：

| 机制路线 | 每个查询读哪些位置 | 历史如何存放 |
| --- | --- | --- |
| 密集因果注意力（如 `Qwen3-8B` GQA） | 因果范围内的全部位置 | 每位置、每 KV 头存完整 `K`/`V` |
| 按内容稀疏（DSA / KPool） | 因果范围内动态挑出的 top-$k$ 子集 | 必须保留全部历史，另存索引器键；常叠在 [MLA](mla.md) 上 |
| 纯滑动窗口（SWA） | 最近固定窗口 $W$ 内的位置 | 仅留近期窗口，缺失时须回放恢复 |
| [线性注意力](linear-attention.md)（GDN / KDA） | 不再逐位置扫描 | 整段历史压进定长递推矩阵状态 |

## 在允许的历史里再挑一次：公式与掩码

稀疏注意力给每个查询位置 $t$ 选出因果子集 $J(t)$，只在集合内打分、重归一化并汇合：

$$s_j = \frac{q_t \cdot k_j}{\sqrt{d_k}} \;\;(j \in J(t)), \qquad p_j = \frac{\exp(s_j)}{\sum_{u \in J(t)} \exp(s_u)}, \qquad o_t = \sum_{j \in J(t)} p_j v_j$$

关键区别在于 **Softmax 分母只对选中集合 $J(t)$ 求和**。这和「先算密集注意力、再把落选项删掉」完全不同：直删会让剩余权重之和小于 `1`，而稀疏注意力在选中项间重新归一化、权重之和严守 `1.0`。用 `4` 个位置、原始打分 $[\ln 2,\; 0,\; 0,\; 0]$ 且只留位置 `0` 与 `3` 的教学算例核对一遍：

| 计算路径 | 分母计算 | 位置 `0` 权重 | 位置 `1` / `2` 权重 | 位置 `3` 权重 | 权重之和 |
| --- | --- | --- | --- | --- | --- |
| 密集注意力 | $e^{\ln 2} + 3 e^0 = 5$ | `0.4` | 各 `0.2` | `0.2` | `1.0` |
| 稀疏注意力（只选 `0`、`3`） | $e^{\ln 2} + e^0 = 3$ | `2/3 ≈ 0.667` | 不参与 | `1/3 ≈ 0.333` | **`1.0`** |
| 反例：密集结果直删 `1`、`2` | 沿用原分母 `5` | `0.4` | 删去 | `0.2` | **`0.6`（错误）** |

换个视角看位置连接矩阵（每行是一个查询，每列是一个键，实色格参与计算）：

```wiki-diagram
file: dense-sparse-attention
```

左图是 `6` 个位置的密集因果下三角，共 $6 \times 7 \div 2 = 21$ 个有效对；右图是固定结构教学示例（只看自身、前一位置与位置 `0`，共 `15` 个有效对）。**因果掩码与稀疏选择是两层独立约束**：因果掩码禁止偷看未来（昇腾 SFA 稀疏融合算子使用右下对齐因果掩码 `sparse_mode = 3`），稀疏选择再从合法历史里挑出子集。

## 候选位置从哪里来？

挑候选位置的方法大致分三类：

| 挑选方式 | 选位依据 | 优势与取舍 |
| --- | --- | --- |
| 局部滑动窗口 | 最近 $W$ 个位置 | 访存极其规整，可淘汰旧历史；远距召回依赖跨层或全局层 |
| 固定结构稀疏（如早期 Sparse Transformer） | 预设跨距、分块或固定全局锚点 | 模式规整易写内核，但选位不随输入语义变化 |
| 按内容动态挑选（DSA / KPool） | 轻量索引器实时打分取 top-$k$ | 每个查询按需跨长距大海捞针；代价是多一次索引扫描与索引缓存 |

**DSA 的轻量索引器怎样打分？** 索引器拥有若干窄维度小查询头、一条各头共用的小键，以及每头一个由线性投影 `weights_proj` 产出的有符号标量权重 $w_{t,j}$（可正可负，非负性仅来自逐头内积后的 `ReLU`）。对当前位置 $t$ 与历史位置 $s$：

$$I(t, s) = \sum_{j} w_{t,j}\,\operatorname{ReLU}(q_{t,j} \cdot k_s)$$

其中 **ReLU**（修正线性单元，把负数置零、正数保留）滤去负相关点积，按 $I(t, s)$ 选出前 $k$ 个位置编号（DeepSeek-V3.2 取 $k = 2{,}048$）。注意 $I(t, s)$ **只用来产位置清单，绝不直接充当主注意力分数**；主注意力随后在自身潜向量上重新精算点积与 Softmax。当 DSA 叠在 [MLA](mla.md) 之上时，由于每个位置只存一条共享潜向量，同一份 top-$k$ 位置清单可供全部主查询头共用。

```wiki-diagram
file: sparse-attention-fig-kpool-renorm
```

## 相邻层能否沿用同一份位置清单：IndexCache

**IndexCache（索引缓存）保存索引器挑出的位置编号，让相邻的后续层直接沿用这份清单，省去重复的索引器打分与 top-$k$ 排序。** 它利用的是「相邻层关注的关键历史位置高度重合」这一统计规律：沿用清单的层（`S` 层）依然拿自己的 `Q`、`K`、`V` 执行完整的主注意力与前馈网络，省掉的只是选位这一步。

用一个 `5` 层、每次选 `2` 个位置的教学示例说明（`F` 表示完整选位并写入缓冲，`S` 表示读取最近保存的清单，模式 `F, S, S, F, S`）：

| 层号（从 `0` 数） | 选择方式 | 本层使用的位置清单 | 本层后清单缓冲内容 |
| --- | --- | --- | --- |
| `0` | `F`：索引器打分选出前 `2` 位 | `[1, 4]` | 保存 `[1, 4]` |
| `1`、`2` | `S`：直接复用层 `0` 清单 | 各自均用 `[1, 4]` | 维持 `[1, 4]` |
| `3` | `F`：重新打分挑选 | 假设选出 `[0, 5]` | 改存 `[0, 5]` |
| `4` | `S`：直接复用层 `3` 清单 | `[0, 5]` | 维持 `[0, 5]` |

原来 `5` 层要选 `5` 次，现在只选 `2` 次、复用 `3` 次，但 `5` 层主注意力全部照常执行。代价是 `S` 层放弃了按本层特征独立选位的机会，如果某 `S` 层恰好最需要落选位置就会引入质量折损，因此复用频率须配合业务评测与时延实测确定。

**区别另一条复用轴：MTP 草稿步间复用。** 在[投机解码](speculative-decoding.md)的 **MTP（Multi-Token Prediction，多词预测草稿层）** 连跑多步草稿时，引擎可在第 `0` 步草稿算出清单，后续步通过 `set_skip_topk` 沿用并整理查询行，而不再重跑 top-$k$（仍需同步更新索引器的历史键与尾状态供下轮使用）。前者沿**主干层维度**复用，后者沿**草稿时间步维度**复用，开关与适用模型彼此独立。

## 稀疏什么时候才真的起作用

**只有当可见历史长度 $L$ 明显大于选位预算 $k$ 时，稀疏注意力才真正省下主注意力读取与算力。**

- **短序列（$L \le k$）**：以典型预算 $k = 2{,}048$ 为例，当上下文不超过 `2,048` 个 token 时，全部因果历史都会入围清单（多出的空槽填 `-1` 跳过），主注意力算出的结果与密集因果注意力完全一致——此时索引器扫描反而是额外开销。
- **超长序列（$L \gg k$）**：当上下文拉长到 `128K`（`131,072` 个 token）时，每个查询依然最多只读 `2,048` 个历史位置，主注意力读取量降至全部历史的 **`1 / 64`**，单步主注意力计算与潜向量搬运彻底封顶，不再随长度膨胀。但别忘了索引器本身仍需扫描全部 `128K` 条索引键，加上块表随机读取、清单工作区搬运与非注意力层（MLP/MoE）耗时占比，连接数缩减 `64` 倍绝不等于整模推理快 `64` 倍——真实端到端加速须以实机测量为准，两项访存的对比详见[四种注意力的代价](attention-cost.md)。

## 按池压缩变体与 GLM 稀疏 MLA 案例入口

标准 DSA 逐个位置打分；为了进一步压缩索引器自身的扫描长度，部分混合架构（如 `GLM-5.3-Flash`）改用 **KPool（键值池化压缩）** 变体：先把每 `4` 个相邻历史位置加权合成 `1` 条 `128` 维池键，只给完整池打分挑出最多 `512` 个池展开为 `2,048` 个位置，再把尚未凑满一池的 `0–3` 个最新尾部位置直接补进清单（每行槽宽 `2,051`）。

选完位置，还要决定从哪里读。若长历史挤满显存，可以把主 KV 放在主机，只把本步选中的行取回设备。支持 HiSparse 的部署通过 `--attention-config` 中的 `hisparse_config` 配置这条路径，昇腾 `HiSparseConnector` 负责接入主机池。索引清单能省多少搬运，见[稀疏 KV 卸载](kv-cache-sparse-offload.md)。

双机 `GLM-5.3-Flash`（`11` 主干层 + `1` MTP 层）的 KPool 四步选池流程、Triton 与 PyTorch 回退分派、`133,120` 满长下 `22.0 MiB` 主读取 vs `89.4 MiB` 索引器扫描开销以及 `132.1 MiB` 常驻清单工作区已完整归档至独立分册：[GLM-5.3-Flash 分册一：Lightning Indexer 与 kpool 压池](glm-5-3-flash-attention-and-dsa.md#lightning-indexer-与-kpool-压池如何从-133k-历史挑出-2051-个位置)。

## 索引复用与并行配置边界核对

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.34.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **IndexCache 频率公式误判首层** | DeepSeek 消费者默认 `index_topk_freq=1`、`index_skip_topk_offset=2`、`index_topk_pattern=None`；当设频率 `4` 时按 $\max(l - 1, 0) \bmod 4 == 0$ 判定，前 `10` 层中 `0, 1, 5, 9` 为 `F`、其余 `6` 层为 `S` | 勿把频率 `4` 误当成固定 `F, S, S, S`；显式指定 `index_topk_pattern` 时必须大写 `S` 且首段以 `F` 开头，否则不触发共享或读取未写缓冲 |
| **共享层没有复用清单** | SFA 同时检查 `skip_topk`、`use_index_cache` 和共享索引层配置 | 先核对 F/S 层分布，再看生产层有没有写入共享缓冲 |
| **无索引器却关闭 `skip_topk` 或缺清单缓冲** | SFA 初始化校验要求：未开 `skip_topk` 时必须存在 `indexer`；开了 `skip_topk` 时必须提供 `topk_indices_buffer` | 启动报错 `Indexer is required for DSA unless skip_topk is enabled` 或缺失 `topk_indices_buffer`；检查模型注册与共享层配置 |
| **KPool 能否拆分上下文** | `Glm5NextKPoolIndexerBackend` 要求 `qk_rope_head_dim == 0`。预填充上下文并行（PCP）可按 `pcp_local_token_count` 分片，解码上下文并行（DCP）仍被拒绝 | 前者维度不符抛 `ValueError`，启用 DCP 抛 `NotImplementedError` |
| **SFA 掩码模式与 LSE 返回限制** | 昇腾稀疏融合注意力要求 `sparse_mode = 3`（右下对齐因果掩码），部分按池路径不支持返回 **LSE**（Softmax 对数指数和，跨卡分段合并用） | 传错 `sparse_mode` 抛 `ValueError`，请求 LSE 抛 `NotImplementedError` |

## 对照源码

### 怎么开

稀疏注意力由模型架构与配置字段（如 `index_topk`）自动决定，不提供面向普通密集模型的全局开启开关。对支持跨层位置复用的 DeepSeek-V3.2 DSA 模型，官方入口通过 `--hf-overrides` 启用 IndexCache，例如 `--hf-overrides '{"use_index_cache":true,"index_topk_freq":4}'`（同时支持 `index_skip_topk_offset` 默认 `2` 与优先级更高的显式 `index_topk_pattern`）[S5][C6]；昇腾 NPU 上 DeepSeek-V3.2 路由至 `deepseek_v2` 消费者实现[C7]。

### 源码位置

- **论文与官方文档**：标准因果注意力与结构化稀疏分别见 Transformer 与 Sparse Transformer 论文[S1][S2]；DeepSeek-V3.2 DSA 索引器公式、两段训练与 $O(Lk)$ 主注意力复杂度见论文[S3]；IndexCache 跨层复用研究与上游配置指南见论文及 `docs/features/index_cache.md`[S4][S5]。
- **上游 `vllm` 消费者与平台分派（`vllm@62d4bc3c`）**：F/S 层频率公式、偏移量 `2`、显式 `index_topk_pattern` 优先级与 `S` 层免构造索引器见 `vllm/model_executor/models/deepseek_v2.py`[C6]；非 CUDA 平台（含 Ascend）回落 `deepseek_v2` 实现见 `vllm/models/deepseek_v32/__init__.py`[C7]。
- **昇腾 `vllm-ascend` 后端实现（`vllm-ascend@4fdaeb39`）**：SFA 后端 `use_index_cache`、`skip_topk`、`skip_indexer_pre_process` 守卫与前向清单读写见 `vllm_ascend/attention/sfa_v1.py`[C8][C9]；通用 DSA 索引器封装与 KPool 零维 NoPE/CP 校验见 `vllm_ascend/attention/indexer.py` 与 `indexer_kpool.py`[C10][C11]。PCP 本地行数与 HiSparse 接入分别见索引器分片[C12]、注意力配置与连接器[C13][C14]。
- **推导、示意与待核边界**：`12` 位置 $k=4$、四位置 $[\ln 2, 0, 0, 0]$ 重归一化、`6` 位置 `21` 对 vs `15` 对及 `5` 层 `F/S/S/F/S` 均为教学示意设定[A]；`128K` 仅读 `1/64` 及前 `10` 层 `4 F / 6 S` 为按定义与源码公式的严格推导[D]；不同 `index_topk_freq` 模式下的端到端吞吐与任务精度折损须在目标硬件与评测集上实测确认[I]。
