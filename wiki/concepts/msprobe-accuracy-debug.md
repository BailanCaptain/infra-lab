---
id: msprobe-accuracy-debug
title: msprobe 逐层精度对齐与输出异常定位：从张量转储到算子分歧隔离
type: concept
origin: direct
legacyAnchors:
  msprobe-与-runtime-guardbatch_invariant-怎么分工: 动手采集前先分层runtime-guard批不变模式与-msprobe-怎么配合
  eager-与图模式acl-graph的接入边界以及由粗到细四步法: 逐算子模式与图模式如何接入以及由粗到细四步定位法
  四类高频首分歧算子的排查指纹: 抓到首分歧算子后四类高频底层指纹
  常见误解: 图转储扩展过滤配置与批不变对照边界
  生产边界与防坑速查表: 图转储扩展过滤配置与批不变对照边界
  怎么开与标准采集命令: 开箱采集与可视化比对配方
  会报什么错: 典型报错速查
summary: >-
  用白话讲清如何借助昇腾 MindStudio msprobe 在 CPU/GPU 标杆与 NPU 推理之间做逐层张量比对：先靠轻量统计摘要锁定第一处数值断崖层，再只针对单层单步落盘原始张量，结合余弦相似度、最大绝对误差与 NaN/Inf 精准定位首个出错算子，避免动辄数百 GB 的全量转储拖垮磁盘。
aliases:
  - msprobe
  - MindStudio msprobe
  - mindstudio-probe
  - PrecisionDebugger
  - AclGraphDumper
  - aclgraph_dump
  - dump_config
  - dump_config_path
  - 逐层精度对齐
  - 张量转储
  - 精度比对排障
  - 余弦相似度
  - scope
chapters:
  - '08'
order: 7
sources:
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/performance_and_debug/msprobe_guide.md#L1-L170'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/performance_and_debug/msprobe_guide.md#L240-L310'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/batch_invariance.md#L1-L45'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1313-L1340'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L350-L375'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L430-L450'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/model_runner.py#L279-L312'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/v2/model_runner.py#L379-L393'
  - 'vllm-ascend@c09d3e20:vllm_ascend/batch_invariant.py#L102-L189'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L556-L565'
  - 'https://gitcode.com/Ascend/msprobe'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: inference-correctness-troubleshooting
    kind: builds-on
    note: 先按该页排除聊天模板、分词与采样差异并锁定同输入首分歧，再进本页做逐层张量核对
  - to: batch-invariance
    kind: builds-on
    note: 理解批大小变动引起的浮点归约漂移与确定性核替换，再决定是否先用批不变模式做对照
  - to: aisbench-and-evalscope
    kind: builds-on
    note: 通常先由 AISBench 或 EvalScope 发现评测集掉点，再挑出单条典型错题送入本页排查
  - to: acl-graph
    kind: builds-on
    note: 若逐算子模式正常、开启 ACL Graph 后异常，需按本页切换到 AclGraphDumper 捕获图侧张量
  - to: model-runner-v2
    kind: builds-on
    note: 一代与二代执行器在模型加载与采样出口均内建了等价的 msprobe 启停钩子
contradicts: []
updated: '2026-12-07'
---

假设你已经顺着 [输出异常排查](inference-correctness-troubleshooting.md) 排除了聊天模板、分词器和随机采样的干扰——喂给 CPU/GPU 标杆与昇腾 NPU 的 **token ID（词元编号）** 一模一样，采样也锁死为贪心解码（`temperature=0`），但 NPU 依然吐出乱码、出现 `NaN/Inf`（无效数值或无穷大），或者在 [AISBench / EvalScope](aisbench-and-evalscope.md) 评测集上相比标杆大幅掉点。

这时候可以把大模型的几十层前向计算想象成一条 36 道工序的流水线（以 `Qwen3-8B` 的 36 层 Transformer 为例）：**只要第 12 道工序把零件拧歪了一点，后面的第 13 到第 36 道工序全都会跟着产出次品。** 只盯着最后一道工序的词表打分（`logits`），根本看不出究竟是哪一层先坏的；反过来，如果图省事直接把整条流水线每一层、每一个算子的完整中间张量都原样存盘（`task: "tensor"`），几十层大模型跑上几步就能产生极高的磁盘转储开销，推理也会明显变慢（具体体积与减速倍数随模型层数、隐藏维、采集步数与存储带宽变化；目前 `msprobe` 采集耗时、磁盘体积与余弦相似度比对暂无本站 `Ascend 910B3` 真机实测）。

昇腾 **MindStudio `msprobe`**（逐层精度比对与张量转储工具）采用的正是「**先看全层体检摘要，再只切一片高清切片**」的两轮策略：

1. **第一轮只存轻摘要（`statistics`）**：在每一层或算子出口只记四个数字——最大值（`Max`）、最小值（`Min`）、均值（`Mean`）和 L2 模长（`Norm`，开启 `summary_mode="md5"` 时另附 CRC-32）。磁盘占用微乎其微，却足够沿前向顺序画出一张逐层对照曲线，快速筛出**候选首分歧层 `Layer k`**（即首个出现 `NaN/Inf` 或统计摘要断崖跳变的层）。需要留意：单纯四项标量摘要对元素排列置换不敏感（例如 `[1, 2]` 与 `[2, 1]` 的 `Max / Min / Mean / Norm` 完全相同），因此若首层摘要全等但最终结果已分歧，应开启 `summary_mode="md5"` 校验和或直接切入第二轮单层 `tensor` 确认。既然第 `k+1` 层之后只是被上游带偏的受害者，就完全不需要全量保存它们。
2. **第二轮只存单层真实张量（`tensor`）**：把范围缩死到第 `k` 层与出错的那一步 `step t`，仅把这一小段内的算子输入/输出存成 `.pt` 原始张量，与标杆逐算子核对。谁的**输入还几乎完全一致、输出却突然发散**，谁就是这起精度事故的真正源头。

判断两个张量「到底算不算对齐」，实战中不能只盯单一指标，而是把三把尺子合在一起看（下述向量数值均为教学示意）：

- **余弦相似度（Cosine Similarity）看方向**：取值越接近 `1.0`，说明两个向量指向越一致。但它有一个极易踩空的盲区——**对正数整体倍乘完全不敏感**。打个比方（教学示意），标杆输出 `[1.0, 2.0, 3.0]`，NPU 因为量化缩放因子算错输出了 `[2.0, 4.0, 6.0]`，两者方向完全重合，余弦相似度照样是完美的 `1.0`；此外遇到全零向量时余弦相似度没有数学定义。
- **最大绝对误差（Max Abs Error）与相对误差看幅值**：专门补上余弦相似度的盲区。回到上面 `[1.0, 2.0, 3.0]` 对 `[2.0, 4.0, 6.0]` 的教学示意，最大绝对误差立刻跳到 `3.0`、相对误差高达 `100%`，整体缩放漂移无处遁形。
- **`NaN / Inf` 首次现身点看溢出源头**：一旦某个算子因为除零或指数溢出造出一个 `NaN` 或 `Inf`，随后的矩阵乘和归一化会像滴入墨水一样迅速把整行都染成 `NaN`。顺着执行序找到**输入全是有限数、输出首次冒出 `NaN/Inf`** 的那一站，往往直接就能定位缺陷。

下图从上到下串起 `msprobe` 在 `vllm-ascend` 中的配置落盘与双后端接线，以及两轮由粗到细的断崖隔离与双侧可视化比对：

```wiki-diagram
file: msprobe-fig-layer-isolation
```

## 动手采集前先分层：Runtime Guard、批不变模式与 msprobe 怎么配合？

真实排障里最常见的弯路，是一看到回答不对就直接在线上服务打开全量张量转储，结果把磁盘写满、请求超时，还没捞到那条偶发出错的样本。工程上应该像医院分诊一样，先用低成本手段把问题圈小，确认能稳定复现后再动用 `msprobe` 做逐层「显微切片」：

- 若异常同时伴随多卡报错、设备异常日志或版本参数冲突，可以先对照[推理排障总纲](inference-troubleshooting.md)按时间线反查首错卡，并用[推理工作台](#/tools)排除环境与参数误配。
- 若服务没有报错、只是输出内容偶发乱码或掉点，再按下面三层工具逐级收窄（跨版本演进详见文末「对照源码 · [版本差异](#版本差异)」）：

| 工具 | 适用场景与阶段 | 它帮你回答什么问题 | 运行开销与使用副作用 |
|---|---|---|---|
| **Runtime Guard（在线异常守卫）** | 生产环境实时监控（`v0.32.0rc+` 起合入二代执行器 MRV2，默认关闭，支持 `runtime_config.json` 热更新） | 在线捕获**偶发性**重复生成（`token_repeat`）、非有限 `logits`（`logits_finite`）与投机接受率异常（`spec_acceptance`）；默认仅落盘结构化报告（`save_sensitive_info=false` 不保存原始提示词/词元，`dump.auto_max_times=0` 不自动转储 KV），显式开启配额后才可转储最后 PP 阶段的 KV 切片（`dump_kv`） | 检测关闭时开销近乎为零；不改动模型执行路径，但仅覆盖最后 PP 阶段且止于请求/KV 级，不拆解单层内部算子 |
| **`batch_invariant`（批不变确定性模式）** | 离线对照实验（`v0.30.0` 起支持 `VLLM_BATCH_INVARIANT=1` 及 `rl_config.enable_batch_invariant` 联动，需已安装开源算子编译器 Triton 或昇腾原生 AscendC 批不变算子库） | 判断异常是否源于**并发批大小或请求排布变化引发的浮点累加顺序漂移**（原理见[批不变性](batch-invariance.md)） | 会强制关闭权重分形排布（`weight_nz_mode=0`）并让 `enable_custom_op()` 返回 `False`（同步关掉受该门禁控制的 `vllm_ascend_C` 自定义核），吞吐会下降；打开后若恢复正常，须继续拆分究竟是批漂移还是自定义核缺陷 |
| **`msprobe` 逐层精度比对** | 离线隔离环境精确定位（`v0.30.0` 在初代 MRV1 与二代 MRV2 均内建钩子，`v0.32.0rc` 默认切 MRV2 且 V1 迁至 `worker/v1/` 兜底，`v0.34.0+` 物理移除 V1 由 MRV2 唯一承接） | 针对**单条能稳定复现的错题**，逐模块（`L0`）或逐算子（`L1`/`mix`）抓统计摘要与原始张量，与标杆逐站比对锁定**第一处分歧算子** | 磁盘与推理耗时开销大，严禁直接开在生产高并发节点；须用单条固定请求、关闭干扰特性后在隔离环境运行 |

顺着这套分层分工，现场排障只要走三步：第一，在 `v0.32.0rc+` 线上集群先开 **Runtime Guard** 抓出偶发异常的请求报告定位触发条件（如需保留原始输入词元或转储最后 PP 阶段 KV，须按需显式打开 `save_sensitive_info` 与 `dump_kv` 限额；`v0.30.0` 基线则直接从离线受控复现起步）；第二，在隔离测试机分别跑 `--enforce-eager`（关图模式）和 `VLLM_BATCH_INVARIANT=1` 做对照，几分钟就能切分出问题是否与整图捕获、自定义核或批形状有关；第三，一旦拿到**单条请求稳定必现**的最小样本，就祭出 **`msprobe`** 逐层定位首个分歧算子。

## 逐算子模式与图模式如何接入，以及由粗到细四步定位法

在 `vLLM Ascend` 中启用 `msprobe` 非常直接：通过 `--additional-config` 传入内联 JSON 字典 `dump_config`（引擎启动时会自动将它落盘为 `.vllm_ascend/msprobe/msprobe_dump_config.json`），或者传入旧版文件路径 `dump_config_path`（两者互斥，不能同时填写）。

不过动手前必须先分清**逐算子模式（Eager）**与**图模式（[ACL Graph](acl-graph.md)）**在底层是如何工作的——这直接决定了你要装哪个安装包、哪些过滤字段会生效（底层流下发与捕图机制详见[昇腾运行时与调优](ascend-runtime-and-tuning.md)）：

- **逐算子模式（`--enforce-eager`）像人工逐行单步执行**：Python 每跑一步调度迭代，都会把算子逐个下发到 NPU，因此 `PrecisionDebugger` 可以从容地在每一步真实推理前启动、推理后收尾，完整支持按迭代步 `step`、起止范围 `scope`、算子清单 `list`、异步落盘 `async_dump` 和动态开关 `dump_enable` 做精细过滤。
- **图模式（ACL Graph）像把整段算子录制成一份固定录像带反复回放**：引擎在加载完权重（`load_model()`）后就会提前把计算图录下来，运行时 NPU 直接按图回放，不再每步回到 Python 逐个调算子。因此图模式必须换用 `AclGraphDumper`，而且要在**图捕获开始前**提前启动插桩；相应地，回放期无法按 `step`、`scope`、`async_dump` 或 `dump_enable` 动态启停，只能靠 `list` 收窄需要抓取的算子名。

在 `v0.30.0` 基线下，初代执行器（MRV1）与二代执行器（[Model Runner V2](model-runner-v2.md)，跨版本代际演进见文末「对照源码 · [版本差异](#版本差异)」）均已对等接入这两套后端：

| 执行器与模式组合 | 所需安装包 | 实例化的调试器 | 启停时机与过滤边界 |
|---|---|---|---|
| **MRV1 / MRV2 + 逐算子模式**（`--enforce-eager`） | 标准 `pip install mindstudio-probe`（须 `>= v26.2.0`） | `PrecisionDebugger` | 每个真实调度步执行一轮 `start → forward → stop → step`，在 `sample_tokens()` / `pool()` 等出口收尾；完整支持 `step`、`async_dump`、`scope`、`list`、`dump_enable` |
| **MRV1 / MRV2 + 图模式**（`FULL` / `FULL_DECODE_ONLY` / `PIECEWISE`） | 须从 `msprobe` 源码执行 `python3 build.py -e include-mod=aclgraph_dump -e no-check=true` 编译并安装 `.whl` | `AclGraphDumper` | 在 `load_model()` 末尾、**图捕获开始前**提前启动插桩；**不支持** `step`、`async_dump`、`scope`、`dump_enable` 四项，仅靠 `list` 收窄算子 |

选定后端后，千万不要一上来就对整张模型开 `task: "tensor"`，走完下面由粗到细的四步法即可把几十层模型收敛到单个算子：

1. **锁死单条错题与对比标尺**：只准备 1 条稳定必现错误的提示词（prompt），锁定 `temperature=0`，并把最大生成长度（`/v1/completions` 用 `max_tokens`，`/v1/chat/completions` 用 `max_completion_tokens`）截在首次出错步之后几步，避免多余步数刷屏。**单卡调试时，`dump_config` 里的 `rank` 必须填 `[]`（空列表）**，不要填 `[0]`。
2. **第一轮 `statistics` 摘要粗筛找首错层**：`msprobe` 用 `level` 决定采集粒度——`L0` 盯住每个 PyTorch 模块（`nn.Module`）并生成网络拓扑 `construct.json`，`L1` 盯住更细的算子接口（`torch.api`，此时 `construct.json` 为空），`mix` 同时保留两者；用 `task` 决定存什么内容——`statistics` 只存轻量摘要，`tensor` 才存原始数值。第一轮设 `"task": "statistics"`（搭配 `L0`、`L1` 或 `mix`），把 `step{t}/rank{id}/dump.json` 里每一步的 `Max / Min / Mean / Norm` 与 CPU/GPU/Eager 标杆按执行序对齐，即可筛出**候选首个出现 `NaN/Inf` 或统计量断崖跳变的层号 `layers.k` 与调度步 `step t`**（若怀疑元素重排导致四项标量相同，可改用 `"summary_mode": "md5"` 核对校验和）。
3. **第二轮把范围缩死到单层单步并切换 `tensor`**：拿到第 `k` 层第 `t` 步后，在逐算子模式下把 `"step"` 缩成 `[t]`，再用成对起止算子/模块名 `"scope": [start_name, end_name]`（注意必须是首尾成对的两个名字，不能只传单个元素）或 `"level": "mix"` 搭配 `"list"` 圈住这一层。随后把顶层 `"task"` 改为 `"tensor"`，**并同步把子配置字典的键名从 `"statistics": {...}` 改成 `"tensor": {"scope": [...], "list": [...], "data_mode": ["all"]}`**，只把这一层的 `.pt` 原始张量落盘到 `dump_tensor_data/`。
4. **双侧可视化比对与三尺联合收敛**：若采集级别为 `L0` 或 `mix`（具备非空 `construct.json`），可直接运行 `msprobe graph_visualize -tp <待测目录> -gp <标杆目录> -o <输出目录> -oc` 生成 `compare_{timestamp}.vis.db`，并在 TensorBoard（`tb_graph_ascend` 插件）里沿高亮高差节点逐层展开；核对 `.pt` 张量时，先核对两者的 `shape` 与 `dtype` 一致，再同时计算**最大绝对误差（及相对误差）**、**余弦相似度**并检查 **`NaN/Inf`**。凡是**输入高度对齐、输出突然发散**的算子，就是最高优先级的排查起点；同时结合原始数值区分「算子或缩放系数本身算错」与「前两名候选打分本就几乎并列、微小浮点差异导致 `top-k` 翻盘」。

## 抓到首分歧算子后：四类高频底层指纹

如果你的模型带图像或视频输入（多模态模型），在追查语言主干第 `0` 层之前，先确认视觉编码塔输出的特征张量是否已经和标杆对齐，以及是否受到[多模态特征缓存](multimodal-encoder-cache.md)冷热命中的影响。一旦确认首次分歧发生在语言主干内部，昇腾推理排障实战里绝大多数问题都会落进下面四类高频模块。先对照指纹图认清症状形态，再按排查表逐项核实：

```wiki-diagram
file: msprobe-fig-four-fingerprints
```

| 首分歧落点 | 一眼能认出的统计与张量指纹 | 优先核查清单 |
|---|---|---|
| **旋转位置编码（RoPE）** | 第 `0` 层注意力前的 `Q` / `K` 投影还严丝合缝，一经过旋转位置编码立刻出现大误差（往往在第 `0` 步预填充阶段就暴露） | 查位置编号 `positions`、余弦/正弦预计算缓存（如 MRV2 多头潜在注意力 MLA 的 `update_cos_sin`），并核对 [RoPE](rope.md) 的交错旋转（interleave）与分段旋转排布是否和权重约定一致 |
| **量化矩阵乘（QuantMatmul）** | 进 8 位整数量化（`W8A8`）/ 8 位浮点量化（`FP8` / 微缩放 `MXFP8`）线性层之前输入完全对齐，一出来整组数值就整体缩放偏倍或出现局部截断 | 查权重缩放因子 `scale` 与零点偏移 `offset`、是否开启了昇腾权重分形（NZ）排布 `weight_nz_mode`（分形排布与特定量化或强化学习路径存在约束），以及 `quant_description` 中 `norm.bias` 或量化类型（静态 `W8A8` vs 动态 `W8A8_DYNAMIC`）是否配错（参见[量化原理](quantization.md)） |
| **混合专家（MoE）路由与分发** | 路由器（Gate）打出的分数（`logits`）完全一致，但挑出的前 `k` 个专家编号分叉，或经专家并行（EP）分发汇总后某几行变成全零、幅值减半 | 查门控精度与 `top-k` 并列打平规则、动态专家负载均衡 **EPLB** 的逻辑-物理专家映射表（`AscendEplbState`），以及融合计算通信算子 **MC2** 或 `vllm_ascend_C` 自定义核；可先用 `VLLM_BATCH_INVARIANT=1` 关自定义核做对照快筛（参见 [MoE](moe.md)） |
| **融合注意力与分页缓存（FlashAttention / PagedAttention）** | 第 `0` 步预填充（Prefill）所有层全都对齐，偏偏从第 `1` 步逐词生成（Decode）读回历史缓存时开始越走越偏 | 查写入和读出 KV cache 的槽位映射表 `slot_mapping`、物理块表偏移、非连续或 **C8**（`INT8` 8 位量化 KV 缓存）的缩放因子还原（如分组查询注意力 GQA / MLA 的 C8 scale），并对照 [Ascend FlashAttention](ascend-flash-attention.md) 在逐算子模式与 `FULL_DECODE_ONLY` 图模式下融合注意力算子 **FIA**（FusedInferAttentionScore）的填充边界 |

## 开箱采集与可视化比对配方

以下三条命令覆盖逐算子模式（`--enforce-eager`）第一轮摘要粗筛、单条确定性请求触发，以及双侧结构与差值可视化比对（第二轮改采原始张量时，把 `"task"` 改为 `"tensor"` 并将子配置键 `"statistics"` 同步替换为 `"tensor"`；若要跑 `msprobe graph_visualize`，请将 `"level"` 设为 `"L0"` 或 `"mix"` 以生成非空 `construct.json`）：

```bash
vllm serve /path/to/Qwen3-8B \
  --dtype bfloat16 \
  --enforce-eager \
  --gpu-memory-utilization 0.85 \
  --additional-config '{"dump_config":{"task":"statistics","level":"mix","dump_path":"/data/msprobe_dump/problem","rank":[],"step":[0,1],"async_dump":false,"statistics":{"scope":[],"list":[],"data_mode":["all"],"summary_mode":"statistics"}}}'
```

起服就绪后，向服务发送 1 条锁死温度与生成步数的请求（每个真实调度步完整走完一轮 `start → forward → stop → step`）：

```bash
curl http://localhost:8000/v1/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"/path/to/Qwen3-8B","prompt":"Explain gravity in one sentence.","max_tokens":8,"temperature":0}'
```

对同一条输入在标杆侧（CPU/GPU 或正常分支）同样落盘到 `/data/msprobe_dump/bench` 后，用 `msprobe graph_visualize` 生成双侧对比数据库并在 TensorBoard（需安装 `tb_graph_ascend` 插件）查看高亮高差节点（`-tp` 与 `-gp` 指向包含 `construct.json` 与 `dump.json` 的对应 `step{t}` 目录；多卡分布落盘时指向具体 `step{t}/rank{id}` 子目录）：

```bash
msprobe graph_visualize \
  -tp /data/msprobe_dump/problem/step0 \
  -gp /data/msprobe_dump/bench/step0 \
  -o /data/msprobe_dump/vis_out \
  -oc
tensorboard --logdir /data/msprobe_dump/vis_out --bind_all --port 6006
```

### 典型报错速查

| 触发场景 | 报错现象 | 根因与修法 |
|---|---|---|
| `--additional-config` 同时传入 `dump_config` 与 `dump_config_path` | `ValueError: Only one of additional_config.dump_config_path or additional_config.dump_config can be set.` | 仅保留其中一项，推荐直接传内联 `dump_config` |
| 开启图模式但仅用 `pip install mindstudio-probe` 安装标准包 | `RuntimeError: Failed to import AclGraphDumper from msprobe.` | 加 `--enforce-eager` 退回 `PrecisionDebugger`，或执行 `python3 build.py -e include-mod=aclgraph_dump -e no-check=true` 源码编译安装 |
| `v0.30.0+` 下安装的 `mindstudio-probe` 版本低于 `v26.2.0` | `TypeError: PrecisionDebugger.start() got an unexpected keyword argument 'scheduled_tokens'` | 升级 `mindstudio-probe >= v26.2.0` 以匹配新版每步 `scheduled_tokens` 传参 |
| 需退回逐算子模式却误留图捕获模式 | `RuntimeError: Please enforce eager mode` | 重启 `vllm serve` 并显式追加 `--enforce-eager` |

## 图转储扩展、过滤配置与批不变对照边界

| 常见踩坑或误判 | 真实边界与底层原因 | 正确做法 |
|---|---|---|
| **“用 `pip install mindstudio-probe` 装完，就能直接开着 `FULL_DECODE_ONLY` 图模式抓数据”** | 图模式实例化的是 `AclGraphDumper`，标准 pip 包不含图转储扩展，启动直接报 `Failed to import AclGraphDumper from msprobe` | 要么加 `--enforce-eager` 退回 `PrecisionDebugger`，要么从源码执行 `python3 build.py -e include-mod=aclgraph_dump -e no-check=true` 编译并安装 `.whl` |
| **“单卡调试时，`dump_config` 里把 `rank` 写成 `[0]` 更保险”** | 官方指南明确要求单卡非分布式任务必须把 `"rank"` 设为 `[]`（空列表）；误填 `[0]` 会导致数据被全部过滤、目录为空 | 单卡一律填 `"rank": []`；多卡分布式需要所有卡落盘时再按卡号配置并确认各节点目录可写 |
| **“打开 `VLLM_BATCH_INVARIANT=1` 后回答恢复正常，说明只是浮点随机漂移，不是算子 bug”** | 该开关除了启用确定性规约核并强制 `weight_nz_mode=0`，还会让 `enable_custom_op()` 返回 `False`，同步禁掉 `vllm_ascend_C` 自定义核 | 务必再做「单独关闭自定义核」与「仅改批大小」的拆开对照，避免把自定义核缺陷误判为浮点抖动 |
| **“切第二轮抓真实张量时，只把顶层 `task` 改成 `tensor` 就行”** | `msprobe` 按顶层 `task` 名读取同名子配置块；若下方键名仍保留 `"statistics"`，圈定单层的 `scope` / `list` 过滤会失效或触发全量落盘 | 改 `"task": "tensor"` 时同步把子字典键名替换为 `"tensor": {"scope": [...], "list": [...], "data_mode": ["all"]}` |
| **“在线上高并发生产节点直接挂 `msprobe` 等复现”** | 逐层转储会大幅拖慢推理并迅速写爆磁盘，且多请求混批会让张量步序交错难以对齐 | `v0.32.0rc+` 线上偶发异常先用 **Runtime Guard** 拦样本和 KV 现场，或先按[推理排障总纲](inference-troubleshooting.md)锁定首错卡，拿到单条稳定复现样本后再在隔离环境开 `msprobe` |
| **“`scope` 只填一个算子名，或者旧版 `mindstudio-probe` 报错”** | `scope` 必须传入首尾成对的两个名称（不能只填单元素）；`v0.30.0+` 每步向 `PrecisionDebugger.start()` 传入 `scheduled_tokens`，低于 `v26.2.0` 会直接报 `TypeError` | 单算子精确过滤改用 `"list"`（或 `"level": "mix"` + `"list"`），并将 `mindstudio-probe` 升级到 `>= v26.2.0` |

## 对照源码

### 源码位置

四版本（`v0.30.0` → `v0.32.0rc` → `v0.34.0` → `main`）MRV1 → MRV2 钩子收敛、Runtime Guard 在线异常守卫与 `batch_invariant` 切至 `set_deterministic_level(3)` 演进见上方版本切片；下述基线源码与文档均核验自 `v0.30.0`：

- **配置落盘与双后端启停（`v0.30.0`）**：`AscendConfig._resolve_dump_config_path` 强制校验 `dump_config` 与 `dump_config_path` 互斥，并将内联字典写入 `.vllm_ascend/msprobe/msprobe_dump_config.json`[C4]。在 `v0.30.0` 基线的 MRV1（`model_runner_v1.py`）[C6] 与 MRV2（`worker/v2/model_runner.py`）[C7][C8] 中，当 `cudagraph_mode == CUDAGraphMode.NONE` 时实例化 `PrecisionDebugger`，每真实调度步传入 `scheduled_tokens` 启动并在 `sample_tokens()` / `pool()` 等出口调 `_finalize_dump_data()` 收尾；开启图模式则导入 `AclGraphDumper` 并在 `load_model()` 末尾、图捕获前提前启动。
- **采集级别、可视化比对与批不变联动（`v0.30.0`）**：官方 `msprobe_guide.md` 与上游仓库定义了 `L0`/`L1`/`mix` 三级粒度、图模式源码构建命令、Eager 与图模式字段支持表、单卡 `rank: []`、`mindstudio-probe >= v26.2.0` 要求，以及 `msprobe graph_visualize` 与 TensorBoard（`tb_graph_ascend`）双侧可视化比对命令[S1][S2][S11]。`RLConfig.apply()` 在 `rl_config.enabled` 与 `enable_batch_invariant` 同时开启时设置 `VLLM_BATCH_INVARIANT=1` 并强制 `weight_nz_mode=0`[C5]；`init_batch_invariance()` 在 Triton 或 AscendC 批不变核就绪时覆写确定性环境并注册批不变算子[S3][C9]，同时 `enable_custom_op()` 返回 `False` 禁用 `vllm_ascend_C` 自定义核[C10]。
- **示意与实机核验边界**：`[1.0, 2.0, 3.0]` 对 `[2.0, 4.0, 6.0]` 倍乘误差示例与逐层余弦断崖曲线均为教学示意[A]；余弦相似度与绝对误差的业务验收阈值需结合量化位宽（BF16 / W8A8 / FP8）及评测基线实测确定[I]，且 `msprobe` 采集耗时、磁盘体积与余弦比对目前暂无本站 `Ascend 910B3` 真机实测记录。
