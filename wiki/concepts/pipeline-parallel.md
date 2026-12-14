---
id: pipeline-parallel
title: 流水线并行（PP）：层分段、状态交接与气泡
type: feature
legacyAnchors:
  glm-双机为什么没用-pp: 分段前核对卡数和通信限制
  异构混合模型边界glm-双机-pp1-取舍与四路残差段间交接: 分段前核对卡数和通信限制
  变体glm-的-45-层分成-2-段: 分段前核对卡数和通信限制
  主线为什么没开: 分段前核对卡数和通信限制
  glm-的分界上交什么: 分段前核对卡数和通信限制
  45-层异构切分与-mhc-32-kibtoken-段间交接推演: 分段前核对卡数和通信限制
  23-与-22-层异构分段及-16-卡组数折算: 分段前核对卡数和通信限制
  mhc-四路残差在段间分界交什么: 分段前核对卡数和通信限制
  常见误解: 两段流水线如何同时工作
  生产边界与防坑速查表: 分段前核对卡数和通信限制
summary: >-
  拆解昇腾流水线并行（PP）的层分段、余层分配、段间 TP 切片交接与多微批填气泡机制，讲清非末段 PPMissingLayer 削峰放大批预算及 RoCE MoE PP×DP、Mooncake PP_D=1 与 PP+PCP 等边界。
aliases:
  - Pipeline Parallel
  - 流水线并行
  - 管线并行
  - PP
  - PP stage
  - 流水线气泡
  - pipeline_parallel_size
  - '--pipeline-parallel-size'
  - VLLM_PP_LAYER_PARTITION
  - PPMissingLayer
  - IntermediateTensors
  - get_pp_indices
  - make_layers
  - isend
  - irecv
  - AsyncIntermediateTensors
  - SupportsPP
  - max_concurrent_batches
  - '--headless'
  - 微批
chapters:
  - '04'
order: 20
sources:
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/pipeline_parallel.md#L1-L465'
  - 'vllm-ascend@c09d3e20:docs/source/tutorials/features/ray.md#L1-L160'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/dynamic_chunk_pipeline_parallel.md#L194-L215'
  - 'https://huggingface.co/Qwen/Qwen3-8B/raw/main/config.json'
  - 'https://huggingface.co/Qwen/Qwen3-30B-A3B/raw/main/config.json'
  - 'vllm@ced6857a:vllm/config/parallel.py#L120-L132'
  - 'vllm@ced6857a:vllm/config/parallel.py#L888-L895'
  - 'vllm@ced6857a:vllm/config/model.py#L1435-L1444'
  - 'vllm@ced6857a:vllm/distributed/utils.py#L127-L173'
  - 'vllm@ced6857a:vllm/model_executor/models/utils.py#L826-L888'
  - 'vllm@ced6857a:vllm/v1/worker/gpu_model_runner.py#L6524-L6535'
  - 'vllm@ced6857a:vllm/config/vllm.py#L588-L604'
  - 'vllm@ced6857a:vllm/config/vllm.py#L1877-L1899'
  - 'vllm@ced6857a:vllm/distributed/parallel_state.py#L1067-L1205'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L775-L843'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L724-L780'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1466-L1469'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1740-L1744'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L2140-L2243'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: layers-and-hidden
    kind: builds-on
    note: 先理解层间传递的隐藏状态与残差表示，明确段间交接的数据本体
  - to: chunked-prefill
    kind: builds-on
    note: 长提示词切块送入流水线及动态分块 CPP 均以分步预算切块为基础
  - to: collective-communication
    kind: builds-on
    note: 区分段间点对点收发与段内 TP 组的 All-Gather 合并
  - to: tensor-parallel
    kind: builds-on
    note: 对比层内按列/行切分与层间按段切分，以及段内叠加 TP 时的切片交接
contradicts: []
updated: '2026-12-06'
origin: gap
rawSources:
  - >-
    raw/sha256-c503bde9e5acc84299ab340e2282e9a6dfd495d1804cdd4f80a7bdf7ed4947c8.md
  - >-
    raw/sha256-c8b1a2c79b32558573476b248571b6ba66e40038fa939a49b27343a5f5c7cf0c.md
---

一台机器的 8 张卡放不下模型和长上下文所需的 KV 缓存。加一台机器后，能否让两台机器只在少数几个位置交接数据，避免每层的两次 All-Reduce 都经过跨机网络？

## PP 是什么？

流水线并行（Pipeline Parallelism，PP）按顺序把模型切成几段。每段由一张卡或一组卡负责。前一段算完，才把结果交给下一段。

这种切法还可以和[层内切矩阵](tensor-parallel.md)、[分放专家](expert-parallel.md)一起用。分层存放缓存见 [KVPP](kvpp.md)，长提示词怎样切块见[动态分块](dynamic-chunked-pp.md)，整卡预算见[核心参数调优](core-cli-params.md)。

沿着[请求全景](request-overview.md)走到逐层前向时，如果模型太大、单张卡甚至单台机器装不下，先看一个最小例子（示意）：把一个 8 层的模型放到 4 张卡上，PP 按层号从前往后切成 4 段，每段 2 层：

| 段 | 放在 | 负责哪几层 | 这一段另外还放 |
|---|---|---|---|
| 阶段 0 | 卡 0 | 第 0、1 层 | 入口的 `embed_tokens`（词嵌入表：把 token 编号查成一串数） |
| 阶段 1 | 卡 1 | 第 2、3 层 | — |
| 阶段 2 | 卡 2 | 第 4、5 层 | — |
| 阶段 3 | 卡 3 | 第 6、7 层 | 出口：最后的 `norm`（归一化层）、`lm_head` 给词表打分、采样出下一个 token |

一个请求进来时：卡 0 先把 token 查成隐藏向量（hidden state：每个 token 在层与层之间传递的那一串数，详见[层与隐藏表示](layers-and-hidden.md)），算完第 0、1 层，把得到的隐藏向量交给卡 1；卡 1 接着算第 2、3 层，再交给卡 2；卡 3 算完最后两层，打分并采样出下一个 token。

在这个示意里，每张卡只存、只算分给它的那几层，入口与出口阶段还承担表中列出的额外模块。段与段之间交接的是**下一阶段继续计算所需的中间状态**，不是已经生成的文字。上例用单一隐藏向量表示状态；实际模型还要确认是否同时交接残差状态（`residual`，供后续层叠加使用的中间表示），具体张量取决于模型结构。

这里的「段」在代码和文档里叫 `stage`（阶段），本页说「阶段 k」就是负责第 k 段的那组卡。一段不一定只有一张卡：段内还可以叠加 TP 切分每层，具体切片交接见后文「交接在 vLLM 里怎么走？」。

## 为什么需要 PP？

一个模型的权重一张卡放不下时，最基本的两种多卡分法区别在「从哪里下刀」。下面继续用 8 层稠密模型作示意：假设权重矩阵都能均分，每层 attention 与 MLP 先列切、后行切，各在行切后归约一次（实际模型需分别核对分片矩阵与复制矩阵，MoE 路由专家还可按 EP 分布）：

- **Tensor Parallel（TP，张量并行）在每一层内部下刀**：本例所画的权重矩阵切成 4 片，每张卡拿每层这些矩阵的 $1/4$。算每一层时 4 张卡一起算、各算一部分，算完要把各卡的部分结果合起来——本例每层合两次（attention 与 MLP 各一次），切分与归约过程见 [TP 页](tensor-parallel.md)。
- **PP 在层与层之间下刀**：每张卡拿完整的几层。对同一批 token 来说，任一时刻只有一段在算，算完把中间状态交给下一段。

```wiki-diagram
file: pipeline-parallel-split
```

用同一个 8 层模型和 4 张卡比较两种切法（示意）。

| 对比维度 | TP：4 张卡切每一层 | PP：4 段，每段 2 层 |
|---|---|---|
| 每张卡放多少所画层权重 | 每层的 $1/4 \times 8$ 层 $= 2$ 层的量 | 完整的 2 层 |
| 一个 token 跑完一次前向，卡间交接几次 | 本例 $8$ 层 $\times 2$ 次 $= 16$ 次，每次 4 张卡一起归约 | $3$ 次（`0→1`、`1→2`、`2→3` 三个分界），每次点对点一发一收 |
| 同一时刻有几张卡在为这个 token 干活 | 4 张 | 1 张 |

按本例的均分假设，两种切法每张卡放的所画隐藏层权重一样多，都是 $1/4$（入口、出口及复制模块另计）。不只是权重，生成过程中每层要攒下的历史——[KV Cache](kv-cache.md)（前面 token 的 key、value 存下来，后面的 token 反复读取）——也跟着层走：PP 里哪一段负责哪几层，就只存哪几层的历史。所以每段的权重与缓存状态，都由它负责的层区间决定。

真正的取舍在**通信频率与等待气泡**：

- PP 交接次数少，每次只是相邻两段之间的点对点收发（[集合通信](collective-communication.md)对比了点对点收发与多卡集合归约的区别），因此常放在卡间互连较慢的跨机器边界上，让高频的 TP 集合通信留在单机高速互连 **HCCS**（华为昇腾机内卡间高速总线）内部。
- 代价是同一个 token 在任一时刻只有一段在算，其余段在等——也就是下文要展开的「气泡」。TP 没有这种跨段等待，但每层都要同步归约，一旦跨机走慢速以太网远程直接内存访问网络 **RoCE** 就会每层卡顿。

两者并不互斥：常见多机拓扑正是「机内 TP 切层内矩阵 + 跨机 PP 切层间阶段」。哪种组合更划算，必须结合单卡容量、机内/机间带宽、各段负载与线上并发度实测比较。

## 一个请求怎样流过 4 段？

回到 8 层、4 段的例子。把“今天 / 天气 / 很 / 好”示意分成 4 个 token，每个 token 用 8 个隐藏通道表示，合起来就是一张 **4 行 × 8 列的输入矩阵 X**。行名对应 token，列里的数字是通道值，不是 token 编号；下面的静态图和交互 3D 使用完全相同的一组数。

为了只盯住层间交接，每一层暂用「每个通道值加 1」代替真实计算（示意；真实的一层包含 attention 和 MLP，见[层与隐藏表示](layers-and-hidden.md)）。在 vLLM 里，每段只给本段负责的层分配真实权重与 KV cache，非本段层用零显存空壳 `PPMissingLayer` 占位；算完本段后，相邻阶段把下一段所需的中间状态打包成 `IntermediateTensors`，经点对点异步接口 `isend_tensor_dict` / `irecv_tensor_dict` 往下交接；为压低等待空窗，引擎还会把多个互不依赖的请求或预填充切块拆成独立**微批**（micro-batch）错开送入流水线（源码交接细节与自回归跨轮排班见下文各节）。

下面这张跨段移交与气泡时间轴总图把空间分段与有限波首尾气泡放在同一视野对照：上半区展示 4 段各自的层区间、常驻权重与 KV Cache 归属、整张 `4×8` 矩阵（标出“好”行前两通道）的点对点接力以及与段内 TP 的正交关系；下半区用等比例多轨硬件甘特对比单微批无交叠串行（气泡 $75\%$）与 5 个独立微批单波灌入—满载—排空的完整首尾周期（首尾对称各空 $6$ 格，总气泡 $12/32 = 37.5\%$，精确对应公式 $(P-1)/(M+P-1)$）：

```wiki-diagram
file: pipeline-parallel-flow
```

逐步核对时，先盯住“好”这一行的前两个通道 `[1, 0]`（其余行、列也经过同样的示意计算）：

1. **卡 0**：`embed_tokens` 为 4 个 token 查出整张 `4×8` 输入矩阵；其中“好”行的前两格是 `[1, 0]`，过第 0 层得 `[2, 1]`，过第 1 层得 `[3, 2]`。
2. **交接 `0→1`**：卡 0 把更新后的 **整张 `4×8` 隐藏状态矩阵**发给卡 1（不只发那两格）。第 0、1 层的权重和卡 0 攒下的 KV cache 全留在卡 0，不跟着走。
3. **卡 1**：过第 2、3 层，`[3, 2]` → `[4, 3]` → `[5, 4]`，再发给卡 2。
4. **卡 2**：过第 4、5 层得 `[7, 6]`，发给卡 3。
5. **卡 3**：过第 6、7 层得 `[9, 8]`，再经出口的 `norm` 和 `lm_head` 词表打分，采样出下一个 token。

选中的两格从 `[1, 0]` 变成 `[9, 8]`，其余格也各加了 8，对应 8 层——和不切分、在一张卡上连算 8 层的结果完全一致。**PP 不改变算什么，只改变在哪张卡上算。** 同时也能一眼看出代价：卡 1 在收到卡 0 的输出之前只能干等；在这个单批、无交叠的示意里，任一时刻只有一段在计算这批 token。下方 3D 交互场景完整重放这 8 层在 4 张卡上的层权重驻留与隐藏状态接力：

```wiki-scene
parallel-mechanism:0
```

想在真实 8 卡服务器物理拓扑里对照每段层权重与 KV 缓存在各 NPU 模组上的落位，可直接打开 [Atlas 800T A2 8 卡服务器主板 3D 视角](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2)，或对比 [Qwen3-8B 两段 PP=2 3D 显存透视](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2&deploy=eyJ2IjoxLCJtIjoicXdlbjMtOGIiLCJjIjoiYTItNjRnIiwidHAiOjEsInBwIjoyLCJkcCI6MSwiZXAiOjAsInIiOjIsImNnIjo2NCwidSI6MC45MiwidyI6Ny42MjgsImt2Ijo0OC41MTQsInJ0Ijo0LjE2Mywib29tIjoiZml0cyIsIm1uIjoiUXdlbi9Rd2VuMy04QiIsInByIjoiYmYxNiIsIm1sIjo0MDk2MH0) 与 [Qwen3-30B-A3B TP4×PP2 八卡组合 3D 显存透视](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2&deploy=eyJ2IjoxLCJtIjoicXdlbjMtMzBiLWEzYiIsImMiOiJhMi02NGciLCJ0cCI6NCwicHAiOjIsImRwIjoxLCJlcCI6MCwiciI6OCwiY2ciOjY0LCJ1IjowLjkyLCJ3Ijo3LjExOCwia3YiOjQ5LjM0NCwicnQiOjQuNTIsIm9vbSI6ImZpdHMiLCJtbiI6IlF3ZW4vUXdlbjMtMzBCLUEzQiIsInByIjoiYmYxNiIsIm1sIjo0MDk2MH0)。

### 层数除不尽时怎么分？

在 `v0.30.0` 主基线的标准模型上，层数往往能被常见 `PP` 整除：例如 `Qwen3-8B`（`36` 层）切 `PP = 2` 时每段正好 `18` 层（`[0, 18)` 与 `[18, 36)`），`Qwen3-30B-A3B`（`48` 层）切 `PP = 4` 时每段正好 `12` 层。

遇到层数除不尽时，vLLM 的 `get_pp_indices` 先整除均分，再把余层**从倒数第二段起往前每段加 1 层**。最后一段默认不加，用来缓冲出口 `norm`、`lm_head` 与采样的显存开销（当 `PP > 2` 且余数 $\le \text{PP} - 2$ 时，余数全落中间段，首尾两段都能避开）。例如假设一个 `45` 层模型：

- **分 2 段**：`45 ÷ 2 = 22` 余 `1` → 余下的 `1` 层加给倒数第二段（即阶段 0）→ 两段各 `[23, 22]` 层。阶段 0 负责 `[0, 23)`（第 0–22 层），阶段 1 负责 `[23, 45)`（第 23–44 层）。
- **分 4 段**：`45 ÷ 4 = 11` 余 `1` → 余下的 `1` 层加给倒数第二段（即阶段 2）→ 四段为 `[11, 11, 12, 11]`。阶段 2 负责 `[22, 34)`，首段与末段均保持 `11` 层。

想手工指定每段几层，可设置环境变量 `VLLM_PP_LAYER_PARTITION`，写成逗号分隔的整数串（如 `"12,11,11,11"`）。条目数必须等于 `pipeline_parallel_size`，总和必须等于目标隐藏层总数（不含词表、`norm` / `lm_head` 或投机草稿层），否则启动直接抛 `ValueError`。

在代码里，`make_layers` 保留全部层的下标槽位，但非本段层统一放空占位类 `PPMissingLayer`（继承 `torch.nn.Identity`，零参数、零显存），只为本段 `[start_layer, end_layer)` 实例化权重与 KV cache。首段另建 `embed_tokens`，末段另建 `norm` 和 `lm_head`（启用词表权重共享 `tie_word_embeddings` 或特定投机方法时，末段也会按需建 `embed_tokens`）。

注意，**层数分得匀不等于活分得匀**：首段多做词嵌入，末段多做 `norm`、词表打分、采样乃至本地草稿模型；遇到各层注意力或专家类型不均的混合模型，层数相同的两段在耗时与显存上仍可能相差悬殊。

## 多个请求错开进入时，各卡忙闲怎样？

大模型生成是一个 token 接一个 token 往外吐的自回归过程：请求 A 要生成第 2 个 token，输入正是第 1 个 token 的采样结果（暂不考虑一次先猜几个候选 token 的[投机解码](speculative-decoding.md)）。因此 A 的第 2 轮 `A2` 必须等第 1 轮 `A1` 走完卡 3、采样出结果后，才能回到卡 0 开算。

把时间切成等长的格子，假设每段算一轮正好占 1 格（示意：各段等速，忽略交接和采样耗时），对比单请求与多批次错开进入时每张卡的忙闲：

```wiki-diagram
file: pipeline-parallel-bubble
```

- **上半：只有请求 A。** `A1` 依次走过卡 0..3，第 4 格 `A2` 才能回到卡 0。数一下：`8 格 × 4 张卡 = 32` 个「卡·格」，真正在算的只有 `8` 个（`A1`、`A2` 在每段各占 1 格），设备利用率 $8 \div 32 = 25\% = 1 / \text{PP}$。空着的 `24` 个灰格就是流水线的**气泡**（bubble）：卡空在那里等上一段交数，或首段等同一请求上一轮采样结果返回。更一般地，凡是某个阶段因启动灌入、收尾排空、段间耗时不均或前后轮依赖而无就绪工作可算的空闲时段，都构成气泡。
- **下半：4 个互不依赖的批次 A、B、C、D 错开 1 格进入。** 卡 0 算完 `A1` 立刻接 `B1`，同时卡 1 接手 `A1`；到第 3 格，4 张卡全部满载。前 3 格属于「灌满流水线」，卡 1 空 1 格、卡 2 空 2 格、卡 3 空 3 格，共空 $0 + 1 + 2 + 3 = 6$ 格；8 格里忙了 $32 - 6 = 26$ 格，利用率升至 $26 \div 32 \approx 81\%$，第 3 格起达到 `100%`，且 `A1` 刚好在第 4 格前走完卡 3 让 `A2` 无缝接续。

规律很直接：**同时在路上的独立微批数（in-flight batches）至少要等于段数 `PP`，流水线才可能填满。** 2 段时 2 批交错即可，4 段至少要 4 批。vLLM 的 `max_concurrent_batches` 正按这一规则设定：开启 PP 后，引擎批队列默认允许 `pp_size` 个批次同时在途；在 `v0.30.0` 下若同时开启[异步调度](async-scheduling.md)（卡还在执行当前步时，调度器提前排好下一步）且启用二代运行器（`use_v2_model_runner`），队列深度进一步扩为 `pp_size + 1`（引擎如何维护多批入队与出队见[引擎核心](vllm-engine-core.md)）。

上图是各段等时的理想网格。真实服务里各段耗时不一、批次大小浮动且存在同步开销，不能指望固定第几步起永远 `100%` 满载；同时，长提示词还会经 [Chunked Prefill](chunked-prefill.md)（分块预填充）切成多块送入流水线，在 `v0.30.0` 的昇腾部署上还可进一步打开专为 `PP > 1` 设计的[动态分块 CPP](dynamic-chunked-pp.md)（开关见[动态切块配置](../params/profiling-chunk-config.md)），按预计耗时动态伸缩每块长度，因此绝不能说「PP 从不拆分输入」。

## PP 要付什么代价？

PP 换来的是「跨机装得下」和「高并发流水吞吐」，但必须算清四笔代价：

1. **流水线气泡。** 只有单条请求在跑时，等时示意的阶段利用率只有 $1 / \text{PP}$（4 段仅 $25\%$）；即便并发微批充足，启动灌入和收尾排空仍有空窗。请求稀疏时，开了 PP 的卡大部分时间在等。
2. **分段本身不缩短单请求的串行依赖。** 在等时示意里，同一个 token 仍要依次过完 8 层，一层都没少，还多了 3 次段间交接。相对高效的单机内 TP，低并发单请求解码往往更慢；只有当对照基线被迫使用跨机器慢速 TP 时，PP 把每层高频集合通信收敛回机内的局部性收益才可能反超，必须在同负载下实测对比。
3. **段间通信：单次量不大，但每个分界每步都有一次。** 在单隐藏向量示意布局下，每个分界交接本批 token 的隐藏向量字节数为：

   $$\text{Bytes}_{\text{boundary}} = T \times H \times \text{dtype\_bytes}$$

   沿用示意数 $H = 2$、BF16（16 位浮点）每元素 $2\text{ B}$：一批 $T = 3$ 个 token 单次交接 $3 \times 2 \times 2 = 12\text{ B}$，4 段共 3 个分界合计交接 $3 \times 12 = 36\text{ B}$。注意这个量与段内包了几层无关——段里是 2 层还是 20 层，分界出口只交一次当前状态（而前面 8 层 TP 示意每层要归约两次、共 16 次）。真实模型须逐项核对交接字典里所有非空张量的形状与精度（空值 `None` 仅随元数据传递），不能一刀切套用单一隐藏向量或双倍隐藏向量估算。

4. **最慢的一段卡死全线节奏。** 示意：4 段里阶段 2 算一轮要 2 格，其余段只要 1 格；稳态每 2 格才从阶段 2 吐出一批，其余段每 2 格都得陪等 1 格。一个周期（2 格）共 $4 \times 2 = 8$ 个卡·格，实际干活的只有 $1 + 1 + 2 + 1 = 5$ 格，利用率跌至 $5 \div 8 = 62.5\%$。因此分段要按实测耗时与显存调平，不能只拿「总层数 ÷ 段数」估算。

### v0.30.0 显存峰值削减、批预算放大与高阶耦合

把视角切到[显存探测](kv-cache-memory-profiling.md)与每步调度预算：为什么在长上下文或大模型部署里，开启 `PP > 1` 往往能支撑显著更大的 `--max-num-batched-tokens`？核心原因不止「权重和 KV 缓存按段切分」，更在于**非末段彻底砍掉了词表打分与采样的激活尖峰**：

```wiki-diagram
file: pp-fig-memory-and-budget
```

对照上图的三栏结构与四项高阶耦合边界：

- **非末段（`0 .. PP−2`）用 `PPMissingLayer` 消除 `[T_sample, vocab_size]` 尖峰**：当 `PP = 1` 时，同一组卡既要装全量隐藏层权重和 KV cache，还要承担出口 `norm`、并行词表投影 `lm_head`、词表维 All-Gather 与采样器，撑起 `[采样行数, 词表大小]` 峰值。切分 `PP > 1` 后，各段只建本段约 $1/\text{PP}$ 的隐藏层与 KV cache；所有非末段（`not is_last_rank`）直接把 `norm` 与 `lm_head` 换成零开销的 `PPMissingLayer`，开机显存探测 `profile_run` 跳过采样试跑，正常前向也不算 `logits`。末段（`PP−1`）虽保留出口模块，但 `get_pp_indices` 默认不给末段摊余数层来对冲显存。单卡常驻与峰值双降后，可安全拉高 `--max-num-batched-tokens`；在 `v0.30.0` / `v0.32.0rc` 下若叠加[动态分块 CPP](dynamic-chunked-pp.md)（`profiling_chunk_config`），官方指南建议将该值设为固定分块的 **`2~4` 倍**（如 64K 配 `20480`、128K 配 `32768`；注意 `v0.34.0+` 已移除该调度器）。
- **`v0.30.0` 的 `SP + PP > 1` 自动注入 `+rms_norm` 与昇腾 SP 分支差异**：`v0.30.0` 同开上游 `PassConfig.enable_sp` 与 `PP > 1` 时，原生 `rms_norm` 图追踪会因跨段残差形状不匹配报错，因此 `VllmConfig` 会静默向 `custom_ops` 追加 `"+rms_norm"`（显式传 `"-rms_norm"` 则打印可能报错的告警；`v0.32.0rc+` 上游已移除 `PassConfig.enable_sp`）。昇腾侧的 `enable_flashcomm1` 序列并行分两条路：MoE 序列并行（MoE + EP + `TP > 1`）支持 `PP > 1` + SP；稠密序列并行（Qwen3.5 稠密族）则要求 `PP = 1`，在 `PP > 1` 时打印告警并自动关闭。
- **跨机 RoCE MoE 的 `PP > 1` × `DP > 1` 禁区（无启动拦截）**：跨节点 RoCE 跑 MoE 时，昇腾融合派发算子 MoeDistributeDispatch 不支持 **`PP > 1` 与 `DP > 1` 同开**，且 Python 启动期**没有任何断言拦截**，误配会在首请求或运行期直接报错或挂死。跨机 RoCE 部署 MoE 务必固定 `PP = 1` 或 `DP = 1`。
- **P/D 分离 Mooncake 强制 `PP_D == 1` 且单实例禁同开 `PP > 1` 与 `PCP > 1`**：在 [PD 分离](pd-disaggregation.md)采用 `MooncakeConnectorV1`（及 `MooncakeHybridConnector`）时，Prefill（P）侧可开 `PP > 1`，但 **Decode（D）侧强制 `PP_D == 1`**（`decode.pp_size = 1`，违者抛 `AssertionError`）且 `PCP_D == 1`（违者抛 `ValueError`）；同时 **P/D 任意一端都不能同时开启 `PP > 1` 与 `PCP > 1`**（启动期触发 `AssertionError: pp and pcp cannot open in same time`；而单实例混部且启用二代运行器 MRV2 时支持 `PP > 1` + `PCP > 1`）。此外，`v0.34.0+` 新增的图捕获热身期静态核编译路径也要求 `PP = 1`。

## 推理和训练用 PP 有什么不同？

PP 最早普及于大模型分布式训练，阅读外部资料时要注意训练流水线图与推理的三个本质差异：

| 对比项 | 分布式训练 PP | 在线推理 PP（本知识库场景） |
|---|---|---|
| 每批流向 | 先前向（阶段 `0 → 3`），再反向（阶段 `3 → 0`）回传梯度 | **只有前向**，无反向传播 |
| 每段驻留状态 | 前向激活值必须一直攒到对应微批反向算完才能释放 | 无需为反向暂存激活；跨步长期驻留的是本段各层的 KV Cache |
| 气泡成因与排空 | 一个大 batch 拆成多个 micro-batch，每轮权重同步更新前必须排空流水线 | 无权重更新排空；同一请求下一轮受自回归依赖限制，但不同请求互不依赖，只要在途并发微批 $\ge \text{PP}$ 即可持续交错填满 |

## 交接在 vLLM 里怎么走？

把段间那根交接箭头拆开，落到上游 `vllm` 与昇腾 `NPUWorker.execute_model` 里，每一步遵循「等上轮发送 → 每步先同步收元数据再异步收张量切片 → 机内拼回（序列并行关闭时）→ 异步发下一段」的流水顺序：

```wiki-diagram
file: pp-fig-handover-tp-slice
```

- **先等上轮发送，再同步收元数据并异步收发张量。** 每步开头若有上一轮挂起的发送句柄 `_pp_send_work`，先 `wait()` 收尾。除首段外，先调 `irecv_tensor_dict` 接收并封装为 `AsyncIntermediateTensors`；本段算完后，除末段外调 `isend_tensor_dict` 异步发给下一段（二代运行器 V2 随即返回 `None`；`v0.30.0` 一代运行器 V1 若挂有 KV 连接器则继续透传 `kv_connector_output`）。
- **每步发的是「元数据 + 张量字典」。** 标准 `isend_tensor_dict` / `irecv_tensor_dict` 在**每一步**都会先发并经 `recv_object` **同步接收**键名、形状与精度（`dtype`）元数据（`None` 等非张量字段只随元数据走，不发空张量），随后才对真实张量逐个发起点对点异步 `irecv` / `isend`。
- **段内叠加 TP 时的切片优化与 SP 例外。** 同一段内的 TP 卡持有相同完整隐藏状态：只要张量元素总数整除 `tp_size`，各卡只跨段点对点发送属于自己的 `1/TP` 切片，接收段再经机内 `tp_group` All-Gather 拼回（如图中 `[3, 2]` 跨段仅传 `2` 个数而非 `4` 个）。若开启按 token 分片的[序列并行（SP）](sequence-parallel.md)，各卡本就不是完整副本，Worker 会置 `all_gather_group = None` 关掉这步拼接。

## 两台机器怎样加入同一条流水线？

**节点（node）是物理机器，阶段（stage）是模型分段，`rank` 是某个通信组内的成员编号**——三者可以恰好对齐，也可以完全不同。例如两台机器各有 `8` 个可见 NPU，采用 `TP8 / PP2 / DP1 / PCP1`：每个 PP 阶段由 `8` 个 TP worker 合算，两个阶段共占 `16` 个设备，每台机器恰好放一个阶段，合起来服务同一个 DP 执行组。

这里的逻辑设备总数为 **`DP × PP × TP × PCP`**。其中 `PCP`（预填充上下文并行）负责把长提示词切给更多 worker 协同计算；`DCP`（解码上下文并行）与 `EP`（专家并行）都是在这批已有设备上重新划分通信组或专家归属，**不再额外乘一遍设备数**。在部分双芯片封装形态（如 Atlas A3）里，“8 张物理卡”在系统内呈现为 `16` 个逻辑 NPU，数卡时一律以运行时可见设备编号为准，详见[硬件与设备](hardware-devices.md)。

上述两机 `TP8 / PP2` 例子的角色分工如下，注意各行编号分属不同命名空间：

| 层次 | 第 1 台机器 | 第 2 台机器 |
| --- | --- | --- |
| 多进程启动（MP）的节点编号 | `node rank 0` | `node rank 1` |
| 本例放置的 PP 阶段 | `PP rank 0`（前半段） | `PP rank 1`（后半段） |
| 本阶段内 TP worker 编号 | `TP rank 0–7` | `TP rank 0–7` |
| 面向用户的 HTTP 接口 | 启动 API server | `--headless`（仅加入后端执行组） |

用户请求发往第 1 台的 API server，后端把同一微批依次送过两台机器上的两个阶段，最终采样结果经引擎送回 API。**`--headless` 只代表不暴露前端 HTTP 接口，绝不代表不加载权重、不参与计算，也不代表它固定对应 PP 末段。** 反过来，看到“用了 2 台机器”也不能反推出 `PP = 2`——两台机器同样可以跑跨机 TP，或各自跑独立的 DP 组。

多机拉起有 `mp`（`multiprocessing`，Python 多进程分布式后端）与 `ray`（分布式集群调度框架）两条后端路径：`mp` 要求在每台机器分别执行参数严格匹配的命令，靠同一组 `--master-addr` / `--master-port` 会合。`ray` 则先组建集群并确认 NPU 入池，再在 head 节点只提交一次 `vllm serve`（切忌把 `mp` 两份命令原样提交两次给 Ray）。在 [PD 分离](pd-disaggregation.md)场景中，P 实例可由多机 PP 组成，而 `MooncakeConnectorV1` 下的 D 实例必须保持 `PP = 1`（设备数量推导见 [DeepSeek 部署对照](deepseek-v4-1-flash.md#ascend-上的-1p1d-究竟用了多少设备)）。

> **延伸对照（历史双机异构混合模型推演）**：针对历史双机 16 卡 `GLM-5.3-Flash`（默认 `PP = 1`）改切 `PP = 2` 时的 45 层 `[23, 22]` 异构切分、16 卡组数折算（DP 从 `2` 降至 `1`）以及 mHC 四路残差每 token `32 KiB`（R1 `4` 行 `128 KiB`）段间交接推演，已统一归档至 [GLM-5.3-Flash 分册四：双机 TP8/DP2/EP16 组网、通信账与并行耦合](glm-5-3-flash-parallel-comm.md#高阶并行耦合边界sp细粒度-tppp-段间交接与-dcp-与-kvpp)。

## 常见场景的 PP 部署配方（复制即跑）

下面四段命令均为单条独立命令（无续行符行尾注释、复制即可运行），实际部署时将模型路径、网卡名与主节点 IP 替换为环境真实值。

**配方 A：单机两卡 `Qwen3-8B` 两段流水线起步（`PP = 2`）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-8B \
    --pipeline-parallel-size 2 \
    --gpu-memory-utilization 0.85 \
    --max-model-len 32768 \
    --max-num-batched-tokens 8192
```

- **为什么这样配**：`Qwen3-8B` 共 `36` 层，`PP = 2` 默认均分 `[18, 18]`；水位留 `0.85` 防止切完 KV 后录图 OOM，同时利用非末段 `PPMissingLayer` 削峰余量将单步批预算放到 `8192` 减少长提示词分块刀数。

**配方 B-1：双机 16 卡 `TP8 / PP2`（`mp` 后端 · 节点 0：暴露 API 并承担阶段 0）**

```bash
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/model \
    --distributed-executor-backend mp \
    --tensor-parallel-size 8 \
    --pipeline-parallel-size 2 \
    --nnodes 2 \
    --node-rank 0 \
    --master-addr 192.0.2.10 \
    --master-port 29500 \
    --gpu-memory-utilization 0.85
```

**配方 B-2：双机 16 卡 `TP8 / PP2`（`mp` 后端 · 节点 1：`--headless` 加入执行组并承担阶段 1）**

```bash
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/model \
    --distributed-executor-backend mp \
    --tensor-parallel-size 8 \
    --pipeline-parallel-size 2 \
    --nnodes 2 \
    --node-rank 1 \
    --master-addr 192.0.2.10 \
    --master-port 29500 \
    --headless \
    --gpu-memory-utilization 0.85
```

- **为什么这样配**：将高频 `TP = 8` 集合归约留在单机 HCCS 内部，仅把低频点对点阶段交接跨过机间 RoCE；两端必须使用完全一致的模型路径、并行度与主节点地址端口，且节点 1 必须加 `--headless`。若改用 `ray` 后端，务必在各节点启动 Ray **之前**先导出通信与分层环境变量，组网确认 NPU 入池后只在 head 节点提交一次 `vllm serve ... --distributed-executor-backend ray --tensor-parallel-size 8 --pipeline-parallel-size 2`。

**配方 C：`v0.30.0` 自定义分层 + 动态分块 CPP（为末段减负并削减长文气泡）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1
export VLLM_PP_LAYER_PARTITION="19,17"
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-8B \
    --pipeline-parallel-size 2 \
    --gpu-memory-utilization 0.85 \
    --max-model-len 32768 \
    --max-num-batched-tokens 16384 \
    --no-async-scheduling \
    --additional-config '{"scheduler_config":{"profiling_chunk_config":{"enabled":true}}}'
```

- **为什么这样配**：`19 + 17 = 36` 把 1 层从背负 `lm_head` 与采样的末段往前段挪以拉平两段显存；在 `v0.30.0` 默认一代运行器下配 CPP 须关闭异步调度（或显式导出 `VLLM_USE_V2_MODEL_RUNNER=1`）；处理 64K / 128K 超长上下文时可按官方建议将 `--max-num-batched-tokens` 放大到固定分块的 `2~4` 倍（如 `20480` / `32768`）。升级至 `v0.34.0+` 后须移除 `profiling_chunk_config`。

## 两段流水线如何同时工作

沿同一条微批看，后段必须等前段的输出。换成纵向看同一时刻，后段处理第一批时，前段已经可以接第二批。图中的重叠来自不同微批。

```wiki-diagram
file: pp-fig-myths
```

要让各段都有工作，并发微批数至少要达到段数，且各段耗时要接近。首段有嵌入表，末段有归一化、输出头、采样和可能的投机草稿层；异构层和专家负载也会改变耗时。若末段最先耗尽显存，可实测后用 `VLLM_PP_LAYER_PARTITION` 调整各段层数。

图中每根箭头表示一次逻辑交接。权重和 KV 留在各段。发送端异步提交元数据与张量，接收端先同步接收元数据，再异步接收张量。值为 `None` 的键只占元数据。未启用 SP 且张量元素数能被 TP 整除时，可按 `1/TP` 切片发送，再在接收段 All-Gather。长输入还可通过 Chunked Prefill 或动态分块 CPP 交错进入流水线。

## 分段前核对卡数和通信限制

跨节点 RoCE MoE 使用 MoeDistributeDispatch 时，`PP` 和 `DP` 至少一个须为 `1`。Python 启动阶段可能不拦截，错误配置会在运行中失败或挂起。

混部 MRV2 的 `PP + PCP` 支持范围不能直接套到分离部署。使用 `MooncakeConnectorV1` 或相应混合连接器时，任一端都不能同时开 `PP > 1` 和 `PCP > 1`。D 端两项都取 `1`。两端 `kv_connector_extra_config` 的 `prefill.pp_size` 和自定义 `prefill.pp_layer_partition` 要一致，只有实际分段的 P 进程设置 `VLLM_PP_LAYER_PARTITION`。

按线上排查难度从高到低（**运行期无拦截炸雷 → 静默改写与显存失衡 → 启动期硬拦截**）收束高频边界（历史双机 16 卡 `GLM-5.3-Flash` 改切 `PP = 2` 与 mHC 四路残差 `32 KiB/token` 段间交接推演见 [GLM-5.3-Flash 分册四](glm-5-3-flash-parallel-comm.md#高阶并行耦合边界sp细粒度-tppp-段间交接与-dcp-与-kvpp)）：

| 风险层级与症状 | 真实根因与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **运行期炸雷（无启动拦截）· 跨机 RoCE MoE 同开 `PP > 1` 与 `DP > 1`** | 昇腾融合派发算子不支持跨机 RoCE 下 `PP > 1` 与 `DP > 1` 同开，且无 Python 启动期断言 | 首请求或运行期通信失败/挂死；跨机 RoCE 跑 MoE 务必固定 `PP = 1` 或 `DP = 1` |
| **运行期炸雷 · `PP + KVPP` 间歇性输出不一致，或投机草稿方法不匹配** | **KVPP** 与 PP 组合仍有间歇性输出不一致在排查（`v0.34.0+` 文档明示 KVPP 限 eager/`PIECEWISE`）；**MTP** 置末段且不计入隐藏层分层，**EAGLE3** 限 MiniMax-M3 sparse，**DFlash** 暂不支持 | 上线前核对官方 PP 支持矩阵并跑端到端精度一致性验证 |
| **静默改写与失衡 · 末段先 OOM 或低并发单请求变慢** | 末段背负 `norm`、`lm_head`、采样与草稿层；单请求等时利用率仅 $1/\text{PP}$ | 用 `VLLM_PP_LAYER_PARTITION` 把 1–2 层往前挪；单机装得下且低并发优先机内 TP，开 PP 须保证并发微批 $\ge \text{PP}$ |
| **静默改写 · `SP + PP > 1` 注入 `+rms_norm`、稠密 SP 被关或 Ray 漏读环境变量** | `v0.30.0` `PassConfig.enable_sp` + `PP > 1` 静默追加 `+rms_norm`；稠密 SP 限 `PP = 1` 自动告警关闭；已启动 Ray worker 不继承后续导出变量 | `v0.32.0rc+` MoE+EP 改走 `enable_flashcomm1`；Ray 启动前在每节点先导出 `VLLM_PP_LAYER_PARTITION` 与通信变量 |
| **启动期硬拦截 · P/D Mooncake 违背 `PP_D == 1`、同开 `PP > 1` + `PCP > 1` 或漏填双端 `prefill.pp_size`** | `MooncakeConnectorV1` 与混合连接器强断言 `decode.pp_size == 1` 且任意单端禁同开 `PP > 1` 与 `PCP > 1`（`AssertionError`）；D 端 `PCP > 1` 抛 `ValueError`；双端 `kv_connector_extra_config` 须一致填写 `prefill.pp_size`（及可选 `prefill.pp_layer_partition`） | 保持 D 侧 `PP = 1, PCP = 1`、P 侧在 `PP` 与 `PCP` 间二选一；双端配齐 `prefill.pp_size` / `prefill.pp_layer_partition` 防握手超时，但环境变量 `VLLM_PP_LAYER_PARTITION` 仅设在 P 进程 |
| **启动期硬拦截 · 分层变量非法或模型未实现 `SupportsPP`** | `VLLM_PP_LAYER_PARTITION` 条目数须等于 `-pp` 且总和等于隐藏层数（不含词表/出口/草稿层），否则抛 `ValueError`；缺 `SupportsPP` 抛 `NotImplementedError` | 核对模型隐藏层数与官方支持矩阵 |
| **启动期硬拦截 · 不兼容特性组合（Elastic EP / Xlite / 稀疏卸载 / CPP / 热身静态核）** | Elastic EP、`sparse_kv_offload_config`（官方指南仅标明搭配 layerwise connector 时支持）、`--enable-return-routed-experts` 拒 `PP > 1` 抛 `ValueError`；`xlite_graph_config` 拒 `PP > 1` 抛 `RuntimeError`；`profiling_chunk_config` 要求 `PP > 1` 抛 `ValueError`（`v0.34.0+` 已移除）；`v0.34.0+` 捕获热身期静态核要求 `PP = 1` 抛 `RuntimeError` | 按报错类型拆开互斥特性；升级 `v0.34.0+` 前先删除 `profiling_chunk_config` |

## 对照源码

### 源码位置

本节锚定 `v0.30.0` 默认主基线（`vllm@ced6857a` + `vllm-ascend@c09d3e20`），`v0.32.0rc`、`v0.34.0` 与 `main` 的四版本演进对比见上方版本切片：

- **官方指南与标尺模型配置**：双机 `mp` / `ray` 命令、投机解码 / KVPP / 跨机 RoCE MoE 边界与故障排查见昇腾官方 PP 与 Ray 文档 [S1][S2]；动态分块 CPP `2~4` 倍批预算与 64K/128K 推荐值见官方 CPP 指南 [S3]；`Qwen3-8B`（`36` 层）与 `Qwen3-30B-A3B`（`48` 层）层数见官方 `config.json` [S4][S5]。
- **上游 PP 分段、占位与批队列（`vllm@ced6857a`）**：`pipeline_parallel_size`、设备账与 Elastic EP 互斥见 `parallel.py`（来源 6–7），`SupportsPP` 校验见 `model.py`（来源 8）；`get_pp_indices` 余数分配与 `VLLM_PP_LAYER_PARTITION` 校验见 `distributed/utils.py` [C9]；`PPMissingLayer` 与 `make_layers` 见 `models/utils.py` [C10]；非末段跳过 `_dummy_sampler_run` 见 `gpu_model_runner.py` [C11]；`max_concurrent_batches` 与 `PassConfig.enable_sp + PP > 1` 追加 `+rms_norm` 见 `vllm.py` [C12][C13]；张量字典元数据与 TP 切片点对点收发见 `parallel_state.py` [C14]。
- **昇腾 Worker 交接、耦合校验与 Mooncake 护栏（`vllm-ascend@c09d3e20`）**：`NPUWorker.execute_model` 的 `_pp_send_work` 等待、`irecv_tensor_dict` / `isend_tensor_dict` 与 V2/V1 返回路径见 `worker.py` [C15]；CPP `PP > 1` 校验与稠密/MoE SP 分支见 `ascend_config.py` [C16]，Xlite 与 `sparse_kv_offload_config` 拒 `PP > 1` 见来源 17–18；`MooncakeConnectorV1` 单端禁 `PP > 1` + `PCP > 1`、D 侧 `PCP == 1` 与 `decode.pp_size == 1` 断言见 `mooncake_connector.py` [C19]。
- **推导与待核边界**：8 层 4 卡 `[1, 0] → [9, 8]`、等时气泡网格（$25\%$ vs $81\%$）与慢段周期（$62.5\%$）为教学示意设定 [A] 与算术推导 [D]；跨节点 RoCE MoE 误配 `PP > 1 × DP > 1` 缺少 Python 启动断言直接落入运行期故障属源码缺省推断 [I]（待核：`PP + KVPP` 间歇性输出不一致进展及后续版本对跨机 RoCE MoE `PP × DP` 的支持变化）。
