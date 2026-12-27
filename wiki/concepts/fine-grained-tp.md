---
id: fine-grained-tp
title: 细粒度 TP：为特定模块选择分片组
type: feature
legacyAnchors:
  常见误解: 如何确认模块真的被切分了
  生产边界与防坑速查表: 模块分组与图捕获限制
  放到-glm-双机这套部署开了细粒度-tp-吗: 省下的和多付的怎样比
  复杂异构实战对照glm-双机为何未启用细粒度-tp: 省下的和多付的怎样比
  大-tp-小-dp-反例在-tp8-与-dp2-双机上改切细粒度-tp-会怎样: 省下的和多付的怎样比
summary: >-
  细粒度 TP 让词表嵌入、lm_head、attention 输出投影与稠密 MLP 沿数据并行（DP）方向把服务不同请求的卡临时编组、合存一份权重，代价是进出该层需收集输入与送回结果；以
  Qwen3-30B-A3B 解码节点与官方实测对照收益与六道前提边界。
aliases:
  - Fine-Grained Tensor Parallelism
  - Fine-grained TP
  - FGTP
  - 细粒度 TP
  - 细粒度张量并行
  - 模块级张量并行
  - FinegrainedTPConfig
  - finegrained_tp_config
  - oproj_tensor_parallel_size
  - lmhead_tensor_parallel_size
  - embedding_tensor_parallel_size
  - mlp_tensor_parallel_size
  - olora_tensor_parallel_size
  - qkv_iproj_tensor_parallel_size
  - shared_expert_tensor_parallel_size
  - gproj_tensor_parallel_size
  - OProjRowParallelOp
  - get_otp_group
  - lmheadtp
  - emtp
  - mlptp
  - otp
chapters:
  - '13'
order: 20
sources:
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/Fine_grained_TP.md#L1-L240'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L830-L840'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1322-L1432'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1148-L1160'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/parallel_state.py#L175-L215'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/vocab_parallel_embedding.py#L306-L425'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/vocab_parallel_embedding.py#L501-L612'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/linear_op.py#L263-L450'
  - 'raw:sha256-51db7d1760c773e59d975a43ab6da61932765363169112c9f38604e667010453.md#L1-L1231'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: tensor-parallel
    kind: builds-on
    note: 理解矩阵分片与输出拼接或求和
  - to: tensor-parallel
    kind: variant-of
    note: 细粒度 TP 是张量并行的模块级变体：不再全模型共用同一 TP 组，而是在 DP 维度为词表嵌入、lm_head、稠密 MLP 与 attention 输出投影分别建立独立分片组
  - to: data-parallel
    kind: builds-on
    note: 区分请求副本与并行通信组
  - to: expert-parallel
    kind: builds-on
    note: 理解 MoE 专家与非专家权重的不同布局
  - to: collective-communication
    kind: builds-on
    note: 理解收集与归约分片的输入输出
  - to: sequence-parallel
    kind: alternative-to
    note: SP 在同一 TP 组内拆开 All-Reduce 以省归一化与残差重复激活；细粒度 TP 则沿 DP 方向跨不同请求借卡合存特定模块权重
contradicts: []
updated: '2026-12-03'
origin: gap
rawSources:
  - >-
    raw/sha256-0ffb3feb6e1a9db47775d4122d25d681a736421321b869980b1aed646005633c.md
  - >-
    raw/sha256-51db7d1760c773e59d975a43ab6da61932765363169112c9f38604e667010453.md
---

## 细粒度 TP 是什么？

在大规模 **MoE**（Mixture of Experts，混合专家，每次仅激活少数专家子网络的稀疏架构）模型的解码（Decode，逐词自回归生成）节点上，为避开每层跨卡 [TP](tensor-parallel.md)（Tensor Parallel，张量并行，多卡合算单层矩阵）的同步等待，工程上常把全局普通 TP 设为 `1`、改开多路 [DP](data-parallel.md)（Data Parallel，数据并行，每卡独立调度一批请求），再配合跨 DP 的 [EP](expert-parallel.md)（Expert Parallel，专家并行）把占大头的路由专家分散到 8 张、16 张甚至 32 张卡上。可这样一来，不属于路由专家的词表嵌入（[embedding](embedding.md)）、输出词表头（[lm_head](lm-head.md)）、注意力输出投影（`o_proj`，把多头注意力结果投影回隐藏维的矩阵）与稠密 **MLP**（多层感知机前馈网络）就不得不在每张 DP 卡上各自存一整份——8 卡存 8 遍，32 卡存 32 遍，挤占了留给 [KV cache](kv-cache.md)（键值缓存，保存历史注意力的显存池）的显存与每步读取权重的带宽。

细粒度 TP（Fine-grained TP）只切分指定模块的权重。它不改动全局 `TP = 1` 的主体布局，而是沿 DP 方向把服务不同请求的几张卡在指定模块上临时编成一组，合存一份该模块的权重、每卡只存其中一片。 `v0.30.0` 主基线支持四个独立模块开关：词表嵌入、`lm_head`、注意力输出投影与稠密 MLP（`v0.34.0+` 进一步扩展至共享专家与线性注意力输入/门控投影，见文末折叠版本矩阵）。

理解它只需抓住和普通 TP 的两个核心反差：

- **普通 TP 是“全模型绑死同一组卡”**：设了 `TP = 4`，词表嵌入、注意力、稠密 MLP 与 `lm_head` 默认共用这 4 张卡合算同一批 token（部分低秩投影或复制分量除外）；
- **细粒度 TP 是“按模块挑人、沿 DP 跨请求组队”**：未选中的模块照旧各卡独立跑自己的请求，只有被选中的模块让 $k$ 张 DP 卡合存一份权重。

看一个 4 卡示意：全局开 `DP = 4`、普通 `TP = 1`，卡 0 到卡 3 分别服务请求 A、B、C、D。开启细粒度 TP 后，可以为不同模块各自指定分片组大小：

```wiki-diagram
file: fine-grained-tp-intuition
```

- **词表嵌入 2 卡一组**：卡 0、1 合存一张词表各存一半，卡 2、3 合存另一张；
- **attention 不分组**：每卡仍留一整份；
- **稠密 MLP 2 卡一组**：两两组队合存；
- **路由专家照常按 EP 分**：每卡常驻一部分完整专家；
- **`lm_head` 4 卡一组**：4 张卡合存一份，每卡只留四分之一。

图右栏标出了必须付出的代价：沿 DP 组队后，组里的卡服务的是**不同请求**，所以进这一层前必须先收集组内输入，算完再把结果送回各自请求所在的卡。

## 为什么需要它：DP 让同一份权重存了好几遍？

DP 每多一个请求执行组，就会多出一份非专家权重。MoE 配上 EP 后，专家已跨 DP 摊薄，唯独非专家部分仍按原 TP 布局逐组复制。在 `TP = 1` 的 $N$ 路 DP 节点上，同一份非专家权重存 $N$ 遍，直接推高两笔成本：

1. **高带宽显存（HBM）容量被重复占用**：同样的词表与投影矩阵存 $N$ 遍，直接挤压本可留给 KV cache 的并发容量。
2. **Decode 阶段权重读取预算放大**：Decode 每步只算少量 token，读取权重常是瓶颈（见 [lm_head「算得少、读得多」](lm-head.md#为什么这一步算得少读得多)）。对选中的 `lm_head`、稠密 MLP 与 `o_proj`，按相同工作量下每片权重理想读取一次估算，$k$ 卡合存可使单卡承担的矩阵读取字节降至 $1/k$（属于理想分摊预算，真实耗时还取决于缓存命中与新增通信）；词表嵌入是按编号查表，分组首要省的是常驻容量而非整矩阵读取带宽。

那为什么不直接调大普通 TP？因为普通 TP 会把全模型所有层一起切开，带来每层跨卡归约等待，还要受注意力头数整除约束（详见 [TP 的代价](tensor-parallel.md#切开以后要付的代价)）。细粒度 TP 只动选中的模块，其余层保持本地无通信。

**新组替换原 TP 组，且必须多付两头通信。** 以关闭序列并行（SP）的稠密 MLP 为例，普通 TP 组各卡输入相同，算完只需一次 [All-Reduce](collective-communication.md#all-reduce)（各卡相加并每卡拿整份）；细粒度 TP 组各卡服务不同请求，必须改成两步：

- 进层前用 [All-Gather](collective-communication.md#all-gather)（各卡交出自己的输入并拼齐整组）或 [All-to-All](collective-communication.md#all-to-all)（按特征段点对点交换）拿到计算所需数据；
- 出层后只把结果送回对应请求所在的卡：各卡算出部分和的用 [Reduce-Scatter](collective-communication.md#reduce-scatter)（边按位置相加边分片送回），各卡直接算出最终分段的用 All-to-All 送回。

| 对比项 | 普通 TP 组（如稠密 MLP） | 细粒度 TP 组（沿 DP 组队） |
| --- | --- | --- |
| 组里各卡手里的输入 | 同一批 token | 各自请求的 token |
| 进这一层前 | 不用交换输入 | 收集全组输入（All-Gather / All-to-All） |
| 算完以后 | All-Reduce，每卡拿整份 | Reduce-Scatter 或 All-to-All，每卡只拿回自己的 |
| 配置作用范围 | 全模型支持普通 TP 的层 | 仅针对选中的模块替换其原有 TP 组 |

除通信外还有三笔隐性代价：**形状必须对齐**（各卡 token 数不同时须先补齐空行，空行照算照传）、**步调绑定**（慢卡拖慢全组，空闲 DP 组也须[陪跑](data-parallel.md#空闲的组由谁叫起来陪跑陪跑时算什么)）以及**只借权重不混请求**（不把多个请求拼成一条序列，也不改 MoE 专家路由规则）。

## 怎么算：两张卡各带一个请求，怎样合用一张词表？

用一个能手算的小例子（数值为教学示意，算式严格成立）：2 张卡编为一组，卡 0 服务请求 A，卡 1 服务请求 B。词表缩为 8 个词、每词 2 维：卡 0 存第 0–3 行（第 1 行是 `[1, 3]`），卡 1 存第 4–7 行（第 6 行是 `[2, 5]`）。这一步 A 查编号 `6`，B 查编号 `1`——两张卡各自都查不到自己要的那一行。

```wiki-diagram
file: fine-grained-tp
```

1. **All-Gather 编号**：两卡互换整数编号，都拿到 `[6, 1]`（第 0 位属卡 0，第 1 位属卡 1）。
2. **本地掩码查表**：每张卡把两个编号都查一遍，只查本卡负责的词段，不在本卡范围的填 `0`。卡 0 得 `[0, 0]` 和 `[1, 3]`；卡 1 得 `[2, 5]` 和 `[0, 0]`。
3. **Reduce-Scatter 送回**：两卡结果按位置相加，第 0 行留卡 0，第 1 行留卡 1（示意）：

| 行号（Reduce-Scatter 按位置相加） | 卡 0 与卡 1 贡献相加 | 归属卡与最终向量 |
| --- | --- | --- |
| 第 0 行（A 的 token，编号 `6`） | $[0,\, 0] + [2,\, 5]$ | **$[2,\, 5]$**，留在卡 0 |
| 第 1 行（B 的 token，编号 `1`） | $[1,\, 3] + [0,\, 0]$ | **$[1,\, 3]$**，留在卡 1 |

每行恰好只有一张卡查出真值、另一张卡填 `0`，相加精确还原目标向量。注意两次通信的载荷完全不对称：入口 All-Gather 只传很轻的整数编号，出口 Reduce-Scatter 传的是完整隐藏向量；若两卡 token 数不等，实际实现会先在静态缓冲区补齐到统一长度再通信、送回后裁掉多余空行。

## 不同模块需要不同通信

同一个套路（收集输入 → 本卡算一片 → 送回结果）用到不同模块上，收发原语不同，完全由两个问题决定：

- **本卡权重需要全组 token 的哪些数？** 要整条向量就做 All-Gather；只需每个 token 的一段特征就做 All-to-All。
- **本卡算出的是部分和还是最终段？** 部分和用 Reduce-Scatter 边相加边送回；已经是最终值、只缺其他词段的用 All-to-All 按请求拼回。

### lm_head：每张卡算出一段最终分数，用 All-to-All 送回

沿用上面的 2 张卡：请求 A、B 走完所有层后各有一条隐藏向量 $h_A$（卡 0）与 $h_B$（卡 1）。`lm_head` 按词编号切开：卡 0 存词 0–3，卡 1 存词 4–7。

1. **All-Gather 隐藏向量**：两卡互换后都拿到 $h_A$ 与 $h_B$。
2. **本卡打分**：卡 0 为 A、B 算出词 0–3 的最终分数，卡 1 算出词 4–7 的最终分数（词的分数只依赖该词权重行，无需跨卡相加，见 [lm_head 切法](lm-head.md#每张卡存-19360-个词算出来的就是最终分数)）。
3. **All-to-All 送回**：经 `all_to_all_single` 把 A 的词 4–7 送回卡 0、B 的词 0–3 送回卡 1，各卡拿齐整行词表分数后独立采样（示意）：

$$\text{score}(A,\, \text{词 } 6) = h_A \cdot w_6 = [1,\, 2] \cdot [1,\, -1] = 1 \times 1 + 2 \times (-1) = -1$$

| 参与卡（`lm_head` 2 卡分组示意） | 本地算出的最终词段 | All-to-All 之后 |
| --- | --- | --- |
| 卡 0（存词 0–3） | A 的词 0–3、B 的词 0–3 | 集齐 A 的全部 8 个词分数 |
| 卡 1（存词 4–7） | A 的词 4–7、B 的词 4–7 | 集齐 B 的全部 8 个词分数 |

### 稠密 MLP：切法和 TP 一样，只是两头换了通信

稠密 MLP 沿用 [TP 的先列切再行切](tensor-parallel.md#为什么总是先列切再行切)：列切升维、本地激活、行切降维得部分和。普通 TP 各卡输入相同，只需出口一次 All-Reduce；细粒度 TP 各卡输入不同，改为入口 All-Gather 全组隐藏向量、出口 Reduce-Scatter 按 token 归约送回。按 ring 模型，$k$ 卡、每卡 $b$ 个 token 时，单轮收集与归约分片（All-Gather + Reduce-Scatter）的每卡收发量与在 $k \times b$ 行上做一次 All-Reduce 相当。注意源码只按层名替换非 MoE 层的稠密 MLP，路由专家与共享专家不受 `mlp_tensor_parallel_size` 影响。

### attention 输出投影：先按特征交换，再按 token 送回

attention 输出投影把多头拼成的 $D$ 维向量乘回隐藏维。细粒度 TP 将该矩阵按输入维切成 $k$ 段，卡 $j$ 只存第 $j$ 段特征对应的行，因此入口不必 All-Gather 整条向量，只需用 **All-to-All** 交换各自负责的那段特征，乘本地权重行得出全组 token 的部分和，出口再经 **Reduce-Scatter** 边加边送回原卡：

```wiki-diagram
file: fine-grained-tp-fig-oproj
```

如上图（2 卡、$D = 4$ 示意），卡 0 仅收 `[a1, a2]` 与 `[b1, b2]`，卡 1 仅收 `[a3, a4]` 与 `[b3, b4]`，入口载荷比 All-Gather 整条向量少一半。

### 四个模块与 `v0.30.0` 生效守卫全景

| 模块 | 入口通信 | 本卡计算 | 出口送回 |
| --- | --- | --- | --- |
| 词表嵌入（`embedding`） | All-Gather 编号 | 本地词段查表（其余填 `0`） | Reduce-Scatter |
| 输出词表头（`lm_head`） | All-Gather 隐藏向量 | 本卡词段最终分数 | `all_to_all_single` |
| 稠密前馈（`dense MLP`） | All-Gather 隐藏向量 | 列切激活 → 行切部分和 | Reduce-Scatter |
| 注意力输出投影（`o_proj`） | All-to-All 交换特征段 | 本段权重行部分和 | Reduce-Scatter |

```wiki-diagram
file: fine-grained-tp-fig-dp-group-guard
```

在 `v0.30.0` 主基线中，配置能写进去不代表模块必然启用，必须跨过三道关口（另注意两项实现细节：`v0.30.0` 未启用模块的字段应保持默认 `0`，显式填 `1` 仍可能触发 `> 0` 互斥或门禁判定；且 `_create_or_get_group` 按组大小复用通信组缓存，因此配置了相同组大小的多个模块会共享同一套 DP 分片通信组，而非重复建域）：

- **`oproj` / `mlp` 六道硬前提**：要求模型为 MoE 且组大小整除 DP 数；全局 `TP == 1` 且预填充上下文并行 `PCP == 1`（底层建组按 `[PP, DP, TP]` 重塑网格，任意 `PP / PCP` 组合不兼容，`v0.34.0+` 进一步显式要求 `PP == 1, DCP == 1`）；开启非 `NONE` 图模式（**graph mode**，把前向算子录成整图回放的执行模式）；运行于 **PD 分离**（预填充 Prefill 与解码 Decode 拆池部署）的 D 节点（`kv_consumer`）；同时开启 [recompute 调度器](recompute-scheduler.md)（`recompute_scheduler_enable=true`）与 `PreemptOffloadConnector`（抢占卸载连接器）。相比早期版本，`embedding` 不再绑定重算调度器。
- **图捕获步宽防死锁守卫**：系统估算单步最大宽度 `max_step = min(max_num_batched_tokens, max_num_seqs × decode_query_len)`。若最大图捕获尺寸（`max_cudagraph_capture_size` 或捕获列表最大值）小于 `max_step`，超宽步退回逐算子 eager 执行会导致跨 DP 集合通信步宽失配挂死；因此启动时会告警并静默关闭 `oproj` / `mlp`（`v0.30.0` 清零为 `0`，`v0.32.0rc+` 重置为 `1`）。

## 省下的和多付的：怎样比？

先用一组示意数建立直觉：某模块整份 `1 GiB`，组大小 $k = 4$，每卡 $b = 8$ 个 token，$H = 4096$，BF16（半精度浮点，每数 `2 B`）。按稠密 MLP 的 ring 走法，每卡入口收到、出口发出各为 $(k - 1) \times b \times H \times 2\text{ B}$：

$$\text{Traffic}_{\text{AG+RS}} = 2 \times (4 - 1) \times 8 \times 4096 \times 2\text{ B} = 393{,}216\text{ B} = 384\text{ KiB}$$

| 核算项（$k = 4,\; b = 8,\; H = 4096$，BF16，示意） | 算式 | 每卡结果 |
| --- | --- | --- |
| 每卡常驻权重 / 节省常驻权重 | $1\text{ GiB} \div 4$ / $1 - 0.25$ | **0.25 GiB** / 省 **0.75 GiB** |
| 每轮入口 All-Gather + 出口 Reduce-Scatter 单向合计 | $192\text{ KiB} + 192\text{ KiB}$ | **384 KiB** |

能否真正提速取决于三件事：**单次前向轮数**（词表与 `lm_head` 全程各 1 轮，`o_proj` 每层 1 轮）、**小批下的集合通信固定启动开销**以及**组内卡是否跨机**（跨机走 RoCE 以太网远程直接内存访问，延迟高于机内 HCCS 高速互联）。

再落到 `v0.30.0` 标准 MoE 模型 **`Qwen3-30B-A3B`**（词表 `151,936`、隐藏维 `2,048`、`tie_word_embeddings = false`，BF16 `2 B`）的单机 8 卡 PD 分离 D 节点（`DP=8, TP=1, EP=8`）计算每卡权重占用：

| 核算项（`Qwen3-30B-A3B` 单机 8 卡 `DP=8, TP=1, EP=8`） | 算式（BF16） | 每卡常驻大小 |
| --- | --- | --- |
| 不开细粒度 TP：单张 `embedding` 或 `lm_head` | $151{,}936 \times 2{,}048 \times 2\text{ B} = 622{,}329{,}856\text{ B}$ | **$\approx 593.5\text{ MiB}$**（两表共 **$\approx 1.16\text{ GiB}$**） |
| 开 `embedding = 8, lmhead = 8` 后单表分片 | $593.5\text{ MiB} \div 8$ | **$\approx 74.2\text{ MiB}$**（两表共 **$\approx 148.4\text{ MiB}$**） |
| 每卡为 KV cache 净腾出的词表常驻空间 | $1{,}187.0 - 148.4\text{ MiB}$ | **$\approx 1.01\text{ GiB}$**（代价仅首尾各 1 轮机内通信） |

`Qwen3-30B-A3B` 全部 48 层均为 MoE 层、无稠密 MLP 层，因此即便填了 `mlp_tensor_parallel_size = 8` 也不会替换任何层。

再看 `vllm-ascend` 官方特性文档在 32 张 Atlas A2（64 GB）、DeepSeek-R1 W8A8（权重与激活均为 8 位整数）、PD 分离 D 节点（`DP=32, EP=32`，四项细粒度组大小均为 `8`，batch = `24`）上的参考实测（**TPOT** 指单输出 token 平均间隔时延）：

| 模块（DeepSeek-R1 W8A8 · 32×A2 D 节点官方实测） | 每卡节省显存 | TPOT 变化 |
| --- | --- | --- |
| attention 输出投影（`o_proj`） | `5.8 GB` | **慢了 `1.5 ms`** |
| `lm_head` | `1.51 GB` | 快了 `1.2 ms` |
| 稠密 MLP（仅前 3 层） | `0.9 GB` | 快了 `1.0 ms` |
| 词表嵌入（`embedding`） | `1.51 GB` | 快了 `1.0 ms` |

四项合计每卡省 `9.72 GB`，但文档未报告四项同时开启的组合总 TPOT（不可把单项时延变化直接相加）；且省显存最多的 `o_proj` 反而变慢，印证了每层多一轮集合通信并非白赚。

**反面选型警示（大 TP 小 DP 不可硬切）：** 细粒度 TP 面向纯 DP（`TP = 1`）的 D 节点去重；如果集群本身已用机内大 TP（例如双机 `TP8 + DP2`）把词表切成了 8 份，再沿 `DP = 2` 建细粒度组反而会**替换掉原 TP8**，让每卡权重膨胀 4 倍、把机内通信拖上跨机链路且导致同机 8 卡重复计算（完整的双机 GLM 反例量化推演见[GLM-5.3-Flash 并行与通信分册](glm-5-3-flash-parallel-comm.md#高阶并行耦合边界sp细粒度-tppp-段间交接与-dcp-与-kvpp)）。

## 如何确认模块真的被切分了

对照启动日志中的分组大小和实际替换的层。沿 DP 方向建立的新组会替换该模块原来的 TP 组。新组若更小，每卡权重反而增多。纯 MoE 模型没有稠密 MLP 可供替换，图捕获尺寸不足也可能关闭 `oproj` 或 `mlp`。

确认生效后，再分别测显存和时延。官方 `batch=24` 的示例中，`o_proj` 省了 `5.8 GB`，平均每个输出 token 的生成时间（TPOT）却增加了 `1.5 ms`。收益取决于批量、通信轮数和带宽。

## 模块分组与图捕获限制

配置校验只放行 MoE 模型。对稠密模型启用会触发 `AssertionError`。

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **非 MoE 模型或组大小不整除 DP** | `not model_config.is_moe` 或组大小不能整除 `data_parallel_size` 或为负数 | 启动抛 `AssertionError` / `ValueError`；仅在多路 DP 的 MoE 模型上启用 |
| **`oproj` / `mlp` 漏配 D 节点前置条件** | 缺少 `TP == 1`、`PCP == 1`、非 `NONE` 图模式、`kv_consumer`、`recompute_scheduler_enable=true` 或 `PreemptOffloadConnector` 任一项 | 配置或平台检查阶段直接抛 `AssertionError`；六项必须同时配齐 |
| **图捕获尺寸过小导致静默关闭** | `max_cudagraph_capture_size < min(max_num_batched_tokens, max_num_seqs × decode_query_len)` | 告警并静默将 `oproj / mlp` 清零（`v0.32.0rc+` 置 `1`）防跨 DP 死锁；调大捕获上限以重新生效 |
| **与 `PCP` 词表分片或 `FlashComm2` 互斥** | `lmhead` / `embedding` 与 `enable_pcp_embedding_lmhead_weight_sharding` 同开，或 `oproj` 与 `FlashComm2`（昇腾注意力输出投影跨卡融合通信方案，`flashcomm2_oproj_tensor_parallel_size`）同开 | 启动抛 `ValueError` / `AssertionError`；按需关闭冲突项 |
| **`lm_head` 打分行数不整除组大小** | `logits.shape[0] % world_size != 0` 进入 `lmhead_all_to_all` | 运行期抛 `ValueError`；确保批对齐与补齐长度满足组大小整除 |
| **跨版本默认值突变（`v0.30.0` → `v0.32.0rc+`）** | `v0.30.0` 默认 `0`（显式填 `1` 仍可能命中部分 `> 0` 检查），`v0.32.0rc+` 默认改为 `1`；`v0.34.0+` 扩至 7 个字段 | `v0.30.0` 未启用字段留空或 `0`；升级脚本判断未开启条件应统一用 `<= 1` 而非 `== 0` |

## 对照源码

### 怎么开与代码走向

通过 `--additional-config '{"finegrained_tp_config": {"lmhead_tensor_parallel_size": 8, "embedding_tensor_parallel_size": 8}}'` 开启，组大小须整除 `data_parallel_size`[C3]。`v0.30.0` 主基线配置与前向完整链路如下：

```wiki-diagram
file: fine-grained-tp-flow
```

### 源码位置

- **官方特性文档与实测基准**：DeepSeek-R1 W8A8 32×A2 实测显存与 TPOT 表见官方 `Fine_grained_TP.md`（总计行仅报告 `9.72 GB` 显存，未报告组合总 TPOT）[S1]；离线核验快照见[S9]。
- **配置、前提校验与步宽守卫（`v0.30.0`）**：`FinegrainedTPConfig` 四字段定义、非负校验、六道前提及图尺寸不足静默清零在 `ascend_config.py`[C3]；`recompute_scheduler_enable` 绑定在 `ascend_config.py`[C2]；`PreemptOffloadConnector` 强校验在 `platform.py`[C4]。
- **沿 DP 建组与算子替换**：`_create_or_get_group` 固定 PP/TP 坐标沿 DP 切分通信组[C5]；`AscendVocabParallelEmbedding._forward_with_token_exchange`（静态缓冲 + `all_gather_into_tensor` + 掩码查表 + `reduce_scatter_tensor`）与 `lmhead_all_to_all`（单次 `all_to_all_single`）在 `vocab_parallel_embedding.py`[C6][C7]；`MLPColumnParallelOp`、`MLPRowParallelOp`、`OProjRowParallelOp` 及按层名分派的 `get_parallel_op` 在 `linear_op.py`[C8]。
- **推演与待核边界**：8 词 2 卡查表/打分、`1 GiB / k=4 / b=8` 的 `384 KiB` ring 字节账与 `Qwen3-30B-A3B` 单机 8 卡 `1.01 GiB` 词表节省均为按公式与模型维度推出的教学算例[A][D]；官方实测表未给出词表嵌入提速 `1.0 ms` 与 `o_proj` 退化 `1.5 ms` 的逐算子 profiling 拆解，且四项同时启用的真实组合 TPOT 仍须在目标负载实测确认[I]。
