---
id: acl-graph
title: ACL Graph：捕获、批形状与重复执行
type: feature
summary: >-
  ACL Graph 把一串设备任务录下来，以后遇到匹配的批次就能一次提交、整串回放，减少设备等主机发指令的时间。录下来的图也会占用显存。
legacyAnchors:
  放到-glm-双机只给整齐的-decode-步录-7-张图: 标准主干走读：Qwen3-8B 的默认图捕获预算与回放
  等宽验证怎样命中整图并刷新固定缓冲: 标准主干走读：Qwen3-8B 的默认图捕获预算与回放
  常见误解: 常见失效录图-oom-与启动报错排查
  生产边界与防坑速查表: 常见失效录图-oom-与启动报错排查
aliases:
  - ACLGraph
  - ACL 图
  - FULL_DECODE_ONLY
  - FULL_AND_PIECEWISE
  - 图捕获与回放
  - ViT 图
  - cudagraph_mm_encoder
  - encoder_cudagraph_token_budgets
  - splitting_ops
chapters:
  - '16'
order: 40
sources:
  - 'vllm@ced6857a:vllm/config/compilation.py#L550-L580'
  - 'vllm@ced6857a:vllm/config/compilation.py#L1046-L1072'
  - 'vllm@ced6857a:vllm/config/vllm.py#L2213-L2367'
  - 'vllm@ced6857a:vllm/v1/attention/backend.py#L555-L575'
  - 'vllm@ced6857a:vllm/v1/worker/gpu_model_runner.py#L6888-L6932'
  - 'vllm@ced6857a:vllm/v1/worker/encoder_cudagraph.py#L454-L547'
  - 'vllm@ced6857a:vllm/engine/arg_utils.py#L1272-L1275'
  - 'vllm@ced6857a:docs/design/cuda_graphs_multimodal.md#L1-L315'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/acl_graph.py#L66-L319'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/breakable_aclgraph.py#L38-L90'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/updatable_graph.py#L101-L137'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L664-L715'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/device_op.py#L212-L224'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1512-L1547'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L460-L474'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L905-L955'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/block_table.py#L295-L315'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/encoder_acl_graph.py#L255-L360'
  - 'vllm-ascend@c09d3e20:vllm_ascend/xlite/xlite_worker.py#L22-L36'
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L950
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1466-L1505
  - >-
    raw:sha256-d338b1d1b52f842832501f0d81aa4cf44e91850e104d95c6cea753a6ad052335.md#L1-L807
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/fa3_v1.py#L50-L60'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1313-L1354'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/quick_start/online/qwen3-0.6b-310p.inc.md#L1-L20'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: graph-mode-layer
    kind: variant-of
    note: ACL Graph 是通用图模式（graph mode）在昇腾 NPU 上的捕获与回放实现，对照分派规则先看该页
  - to: kv-cache-memory-profiling
    kind: builds-on
    note: capture_model 录图显存由 1−u 预算外余量支付，910B3 u=0.90 捕获期 OOM 明细见该页
  - to: npu-model-runner
    kind: builds-on
    note: 决定本轮用不用图、把数据写进固定缓冲的是它
  - to: attention-backend-family
    kind: builds-on
    note: 整图捕获能力受各注意力后端的支持等级约束，模型按全部后端的最低等级定界
  - to: device-memory
    kind: builds-on
    note: 捕获与回放依赖设备内存中的固定缓冲和地址；理解主机与设备的存储边界，是理解回放输入约定及图资源占用的基础
  - to: ops-and-kernels
    kind: builds-on
    note: 理解 ACL Graph 捕获和回放的设备任务，需要先区分模型运算、算子接口与实际执行的 kernel
contradicts: []
updated: '2026-12-06'
origin: gap
rawSources:
  - >-
    raw/sha256-56cb0ca4a4c911b962f03499423230ad3fa94bad9672e8915edc8bf0fed3f3a7.md
  - >-
    raw/sha256-d338b1d1b52f842832501f0d81aa4cf44e91850e104d95c6cea753a6ad052335.md
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
---

小批量逐词生成时，一步计算可能很快，下一条指令却还没到。假设一次前向有几百个算子，主机 CPU 每次只提交一个，设备在相邻算子之间就可能反复等待。

把这串任务录下来以后，每步的词和请求都在变，旧图怎么用来算新数据？先看哪些地址保持不变，哪些内容要在回放前刷新。

批次宽度如何补齐见[图模式分层](graph-mode-layer.md)，编译时怎样合并算子见[编译图融合](npugraph-ex.md)，整卡预算见[核心参数调优](core-cli-params.md)。

## 一步里的几百个任务，能不能一次交给设备

图模式的档位枚举、宽度分派与补齐表都在上游 vLLM，**ACL Graph** 则是昇腾基于 ACL（Ascend Computing Language，昇腾计算语言运行时接口）提供的平台接入与捕获回放代码层：启动时按若干固定宽度把一步前向的设备任务连同读写地址录成一张图；运行期当宽度、运行模式与批次描述符同时匹配已录条目时，Host 只提交一次，设备就照录好的次序整串跑完。

先理清三个词。**设备任务**是一次矩阵乘、归一化或注意力计算这样交给 NPU 执行的工作，一步前向由几百个任务组成；**Host** 是运行模型的 CPU 进程，负责下发“算什么、数据在哪”；**graph mode** 是“录下任务次序、之后整串重放”的通名。

可以把逐算子下发（eager）和整串回放（ACL Graph）想成锅炉房派工——传令员过长桥逐张送纸条导致熔炉断续空烧，对比打孔母带机直连炉门整串连发回放：

```wiki-diagram
file: acl-graph-plate-tape-replay
```

## 为什么小批 decode 可能等在 Host 下发

Host 交任务和设备算任务是两条并行推进的流水：Host 交出去一个就接着准备下一个，设备按收到的次序逐个执行，一步总耗时由两条流水从首项提交到末项算完的跨度决定。

小批 **decode（逐词生成阶段）** 更容易遇到 Host 下发跟不上的情况：每步只处理少量新位置，单算子计算量大幅缩水，但层数与算子个数没有同比减少。设备很快算完前一个任务，却要停下来等 Host 交下一个任务，两条流水之间就会拉出**提交空泡**（Host 异步下发队列与空泡成因见 [昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md#为什么推理时延常卡在-host-cpu-下发空泡而非-ai-core-计算)）。当然，长上下文 KV 读取、权重搬运或跨卡通信也可能占主要耗时，真实瓶颈须以设备时间轨迹为准。

图回放的代价是启动期逐档空跑捕获、运行期常驻图与固定缓冲，且真实批次向上补齐到图宽度会多算一部分空位；档位越多，补齐越细，但启动耗时与图显存占用也随之上升。

```wiki-diagram
file: acl-graph
```

按上图示意的 6 个设备任务拆解首尾跨度（设每个任务 Host 下发占 `2` 格、设备计算占 `1.5` 格，纯教学格数而非实测）：逐个下发（eager）时 Host 连续占满 `6 × 2 = 12` 格，加末一个任务在设备上算完的尾部 `1.5` 格，共 **`13.5` 格**；整串回放把头部提交压成 `1` 格，随后 6 个任务在设备上紧挨连算 **`9` 格**，总跨度降为 **`10` 格**：

$$T_{\text{eager}} = 6 \times 2 + 1.5 = 13.5\text{ 格}, \qquad T_{\text{replay}} = 1 + 6 \times 1.5 = 10\text{ 格}, \qquad T_{\text{device}} = 6 \times 1.5 = 9\text{ 格}$$

| 执行方式（示意 6 个设备任务） | Host 下发 + 设备计算拆解 | 总耗时（示意格数） |
| --- | --- | --- |
| 逐个下发（eager） | 6 个任务 × 每个交 2 格 + 末任务尾部 1.5 格 | **13.5 格** |
| 整串回放（ACL Graph） | 整串提交 1 格 + 6 个任务 × 每个算 1.5 格 | **10 格** |
| 设备真实计算量 | $6 \times 1.5$ 格 | **9 格** |

两点要牢记：第一，**图回放没有减少设备计算量**，省的是 Host 交任务的次数；大 **prefill（预填充提示词）** 批次计算量大，设备计算已盖住下发耗时时，减少下发难以缩短等待。第二，6 任务格数是教学示意，不能用来折算线上加速比；`Ascend 910B3` 上的真实录图显存与时延数据见后文真机实测小节。

## 一张图里录下来的是什么

图里录下来的不是计算结果，而是两样东西：**一串设备任务的执行次序**，以及**每个任务读写的固定设备地址**：

```wiki-diagram
file: acl-graph-buffers
```

于是每轮回放固定成三步：

1. **准备当前数据**：模型运行器把本轮有效的 token 编号、位置、已算长度和 [block table](block-table.md)（记录 KV 存放在哪些物理块的表）写入捕获期锁定的固定缓冲。提交块表时只覆写当前活跃 `num_reqs` 行，非活跃行保留旧值、不在复制范围内——如图中共享的 `4×3` 块表缓冲（基址 `0x1000_8000`）与输出缓冲（基址 `0x2000_0000`），第 $k$ 轮活跃 2 条请求时仅覆写前 2 行共 6 格（`R0: [7, 3, 9]`、`R1: [2, 5, 8]`），第 $k+1$ 轮降至 1 条请求时只覆写第 0 行 3 格（`R0: [4, 6, 1]`），第 1 行保留上轮旧值。准备和写入输入归外部运行器负责，不归图包装器管。
2. **提交一次**：包装器按本轮**批次描述符**（宽度、是否整齐 decode、是否带低秩适配器 LoRA 等）查缓存条目——命中就整串回放，未命中仅在启动捕获窗口内现录一张。
3. **取有效结果**：回放结束后结果落在固定输出缓冲中，运行器只切片取走本轮有效行。

三个工程细节值得牢记：第一，**一个描述符对应一张图**，图按批次描述符组织而非按单条请求组织；第二，**模式对不上就原样透传**，`ACLGraphWrapper` 不决定本轮该不该用图（流程见 [图模式包装器内部](graph-mode-layer.md#包装器内部透传回放还是现录)）；第三，**地址是契约不是提示**，若某块缓冲未更新却被图内算子读到，就会静默读到旧值。开启 `VLLM_LOGGING_LEVEL=DEBUG` 时，`ACLGraphWrapper` 每步回放前都会遍历位置参数中的 `Tensor` 核对 `data_ptr()` 地址是否与捕获时一致——该检查不比对内容、不覆盖全部关键字参数，还会增加每步 Host 热路径开销。

## 什么能进图，什么不能

所有限制都由“录的是固定次序与固定地址”衍生而来：

- **宽度与地址必须固定**：真实批次须向上补齐到已录档位（跨数据并行 DP 组对齐规则见 [并发请求](concurrent-requests.md#进入第-4-站之前宽度先按自己补再按对面补)）；输入、输出与工作区都绑在捕获时的内存地址上。
- **Host 条件判断不会随图重跑**：Python 侧判断用哪张图、补到多宽必须在提交前完成（这不妨碍设备 kernel 内部自带分支）。
- **每轮变化的注意力参数要另行更新**：查询长度、已算长度与块表每步都在变，两条补法各管一类后端——一是写入固定地址持久缓冲，二是靠侧流事件在回放期原地改写已录任务入参（见下文事件时序图）。
- **受限于注意力后端最低支持等级与模式互斥**：每个注意力后端声明自己的图支持等级（支持混合批 / 仅支持等宽批 / 仅支持单位置 / 完全不支持），模型取全部后端的最低等级定界，超界则自动降级告警，只有“完全不支持”在要求混合批整图时会直接启动报错。此外在 `v0.30.0` 下还有四条高频硬边界：
  - **默认 `FULL_AND_PIECEWISE` 会静默关闭 `npugraph_ex`**：`v0.30.0`（及 `v0.32.0rc`）中只有 `FULL` 和 `FULL_DECODE_ONLY` 保留 `enable_npugraph_ex`、`enable_static_kernel` 与 `enable_super_kernel`；`PIECEWISE` 和不传参数时的默认 `FULL_AND_PIECEWISE` 会静默把三项刷回 `False`（从 `v0.34.0` 起已改为分段图同样保留每段 `npugraph_ex` 优化，详见文末版本切片）。
  - **`FA3` 与 `FULL_DECODE_ONLY` 互斥**：未开 `--enforce-eager` 时，使用 **FA3**（FlashAttention-3 注意力算子）配 `FULL_DECODE_ONLY` 会在启动期直接抛 `ValueError`，须改用默认 FIA、换 `PIECEWISE` 或加 `--enforce-eager`。
  - **`TASK_QUEUE_ENABLE=2`、`PCP` 与 `310P` 边界**：昇腾 `torch_npu` 在 NPU 录图期间不支持二级异步队列 `TASK_QUEUE_ENABLE=2`（会抛 `RuntimeError`，录图须用 `1` 或 `0`）；开启上下文并行（`PCP > 1`）时不支持 `FULL` 全路径录图；编码器-解码器模型不保留 `FULL_AND_PIECEWISE`；`Atlas 300I DUO`（`310P`）须用 `FULL_DECODE_ONLY`、限制 `cudagraph_capture_sizes`，并推荐显式设 `enable_npugraph_ex: false` 以消除硬件能力检查告警（平台校验会自动将其刷回 `false`，详见[编译图融合](npugraph-ex.md)）。
- **只在启动窗口内录制，显存吃 $F - u \times T$ 预算外余量**：服务期遇未录形状不会补录（见 [启动时录、运行时放](graph-mode-layer.md#启动时录运行时放)）。记 `--gpu-memory-utilization` 为 $u$（`v0.30.0` 上游默认 `0.92`，生产常手传 `0.85 ~ 0.90`），设备总显存为 $T$、初始空闲显存为 $F$：启动预检 $F \ge u \times T$ 后，探测阶段按 $u \times T$ 扣除权重与激活峰值把余款全部分给 KV cache，因此 `capture_model()` 的录图显存（`npugraph_memory_bytes`）实际来自预算外剩余空闲 $F - u \times T$（空卡时近似 $(1 - u) T$）。档位过多或 $u$ 设得太满会直接触发录图期显存溢出（OOM）。只要未传 `--kv-cache-memory-bytes` 且录图未抛异常退出（含 `--enforce-eager` 图显存为 `0`），`worker.py` 会汇总 `non_kv_memory` 扣 `150 MiB` 冗余打印建议值（日志文本误印为 `--kv-cache-memory=`，正式 CLI 参数是 `--kv-cache-memory-bytes`）。

在 `v0.30.0` 主基线下，昇腾图捕获分化为三条互补路径：**`ACLGraph`**（默认 `ACLGraphWrapper` 与可更新图 `updatable_graph`）、**`BreakableACLGraph`**（允许分段捕获在动态切分点打断的 `BreakableACLGraphWrapper`）与 **`XliteGraph`**（开启 `xlite_graph_config` 时在非 310P 下选中的 `XliteWorker`）。下面这张图把四档模式矩阵、三大图路径与设备 **HBM**（高带宽显存）上 `u / (1 - u)` 录图显存预算放在同一视图：

```wiki-diagram
file: acl-graph-fig-mode-budget
```

## 图片先过视觉编码器，这一步也能录成图吗？

**视觉编码器（ViT）先把图片或视频编码成一串视觉特征向量，语言模型随后再消费这些向量。** 前后两段可以各自捕获自己的图：视觉图减少编码器的 Host 下发开销，但每次回放依然重新算一遍当前媒体特征——只有 [多模态视觉编码与特征缓存](multimodal-encoder-cache.md#vit-预算打包与昇腾-encoderaclgraphmanager-图捕获回放) 命中时，才会跳过编码计算直接复用旧结果（多模态入口路径对照见 [API server 入口](api-server-entry.md#多模态输入pooling-与语音入口延伸导览)）。

### 图片张数相同，为什么会选不同的图？

视觉图按**编码器输出的视觉 token 数**设置容量档位：每张图产出的特征位置数由分辨率与切片布局决定，视频还须累加各帧。因此图片张数、像素数、视觉输出 token 数与语言解码位置数是四种不同的量。

以单路径编码器为例（教学示意）：已录档位为 `128, 256, 512`，每次最多装两项；输入按 A、B、C 排列，分别产出 `192, 96, 160` 个特征位置。执行端先按大小升序排成 B、C、A，再按最大容量与项数上限装箱，最后为每箱挑最小能装下的档位：

```wiki-diagram
file: vit-graph-packing
```

回放结束后拆出有效结果并复制出复用输出缓冲，再恢复 A、B、C 原顺序，确保图文位置对应不变：

$$\text{覆盖容量} = 256 + 256 = 512, \qquad \text{有效位置} = 192 + 96 + 160 = 448, \qquad \text{容量余量} = 512 - 448 = 64$$

| 视觉输入分批（三项视觉输入使用图容量·示意） | 组成与计算式 | 位置数 |
| --- | --- | --- |
| 第一子批 `B + C`（选 256 档） | $96 + 160$ | **256**（满档） |
| 第二子批 `A`（选 256 档） | $192$ | **192**（占 256 档） |
| 两次共覆盖容量 / 实际有效位置 | $256 + 256$ vs $192 + 96 + 160$ | **512 / 448** |
| 容量余量（补齐空位） | $512 - 448$ | **64** |

余量是容量统计，不等同于耗时损失百分比。若单项视觉输出超过最大 512 档，该项退回 eager 逐算子执行（不能把这条超档分支推广为任意缓冲不足都会自动回退）。

### 视频帧容量和跨卡分工要另算

以 `Qwen3-VL` 为例，一段视频的多帧各有注意力序列终点，捕获期必须为帧长度元数据预留固定缓冲。帧容量控制缓冲上限，不是视频裁剪开关——装箱按 token 容量和媒体项数分批，不会因帧容量偏小而自动减帧或退回 eager（禁止视频输入需在多模态输入限制中配 `video = 0`）。当开启 `mm_encoder_tp_mode = data` 且 `TP > 1` 时，视觉编码会把不同媒体项分给同一张量并行（TP）组内的不同 rank 各自编码再收集恢复顺序，不额外创建服务数据并行（DP）实例。

### 在 Ascend 上怎样保持本轮数据正确？

昇腾将视觉图管理器替换为专用的 `EncoderAclGraphManager`：先将本轮像素与元数据写入固定缓冲再提交回放。标准视觉注意力与语言可更新图都依赖 **FIA**（融合推理注意力算子）的**侧流 Event（事件）同步**——捕获时在注意力算子之前插入 `Wait Event`，更新流把本轮 `seq_lens` 与块表改写进已录任务入参后再 `Record Event` 放行计算流：

```wiki-diagram
file: acl-graph-fig-event-timeline
```

因此默认非 **ENPU**（昇腾增强型图回放模式）路径中，Host Python 先调 `replay` 再调 `update_graph_params` 并不会用旧长度跑注意力，先后由图内事件锁死；且非 `enable_enpu`、非合并 **EAGLE**（特征层轻量草稿头投机解码）的 `FULL` 路径会在进入 `_updatable_graph_replay` 或普通 `replay` 之前先执行 `torch.npu.current_stream().synchronize()`，防止异步调度下 Host 覆写上一步尚未读完的固定缓冲（仅 `enable_enpu` 时跳过改由 Runner 自行编排）。每次视觉子批回放后，必须把有效特征**复制出共用缓冲**，防止下一子批原地覆盖（`310P` 使用另一套视觉注意力实现，不套用本段 FIA 路径）。模型也必须实现视觉图协议（提供预算、固定输入、准备与输出拆分）才能启用视觉图。

## 标准主干走读：Qwen3-8B 的默认图捕获预算与回放

在 `v0.30.0` 主基线下，**`Qwen3-8B`**（36 层同构分组查询注意力 GQA，默认无投机）无需手写档位即可运行 ACL Graph：

- **默认捕获上限（封顶 512）与投机对齐**：未显式传 `max_cudagraph_capture_size` 与 `cudagraph_capture_sizes` 时，Ascend 注入精简默认上限 $\min(\text{max\_num\_seqs} \times \text{decode\_query\_len},\; 512)$（去掉上游 `×2` 放大）并自动生成 `1, 2, 4, 8, ...` 档位表；显式指定任意一项可绕过 `512` 默认上限，再由上游按 `max_num_batched_tokens` 截断。叠加投机解码时，整图 decode 档位按 `1 + 草稿数` 向上对齐；若同时开 `sequence_parallel` 且 `TP > 1`，对齐粒度取 `max(q, TP)` 且要求同时被查询长度 `q` 与 `TP` 整除（不会自动求最小公倍数）。
- **单后端模式与视觉图默认项**：全 36 层共用 `AscendAttentionBackend`，默认落到 `FULL_AND_PIECEWISE`（纯 decode 整图、混合批分段图），也可显式选 `FULL_DECODE_ONLY` 叠加 `npugraph_ex` 图融合。每步历史长度增长靠上图侧流事件同步原地刷新已录任务参数，无需重录图。开启视觉图需在 `compilation_config` 配置 `cudagraph_mm_encoder: true`（默认 `false`），配套 `encoder_cudagraph_token_budgets`（默认空列表，自动倍增并补最大预算）、`encoder_cudagraph_max_vision_items_per_batch`（默认 `0` 自动推断）与 `encoder_cudagraph_max_frames_per_batch`（默认 `None`，显式 `0` 不代表禁视频）；Ascend 平台会自动重置上游 `mm_encoder_attn_backend`，切勿照搬 CUDA 示例的 `FLASH_ATTN` / `FLASHINFER`。
- **异构混合模型边界**：当模型混合多路残差、线性注意力与稀疏 MLA（如双机 16 卡 `GLM-5.3-Flash`）时，后端仅支持等宽批次且不走通用侧流刷新入口，完整 7 档 `FULL_DECODE_ONLY` 捕获、历史回放前同步与未实现视觉图协议边界见 [GLM 昇腾运行时分册](glm-5-3-flash-ascend-runtime.md#持久缓冲刷新aclgraph-分档捕获与-npugraph_ex-图融合)。

### Ascend 910B3 真机实测：捕获期 OOM 与 Dense / MoE 扩并行图显存逆向增长

在单卡与八卡 `Ascend 910B3` 的 `v0.30.0` 真机实测（完整记录见 [Ascend 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）中，`capture_model()` 的 $(1 - u)$ 余量边界、扩 TP/EP 后的图显存变化以及 `DEBUG` 热路径税都有清晰量化标本：

```wiki-diagram
file: acl-graph-fig-910b3-u090-oom-and-tp-growth
```

1. **`u = 0.90` 通过试跑与分段图，却在 `FULL` 第 `1/35` 档触发 FIA 捕获期 OOM**：`Ascend 910B3` 物理标称 `64.00 GiB`，但 `acl.rt.get_mem_info` 可见总容量为 **`60.96 GiB`**（`3.04 GiB` 底层预留，预算 `total × u` 以 `60.96 GiB` 为基数）。在 `Qwen3-0.6B`（`max_model_len = 4096`，`FULL_AND_PIECEWISE` 35 档）下，设 `u = 0.90` 时 `profile_run()` 划出 **`53.47 GiB`** KV cache（`500,480 tokens`、`122.19×` 并发）并顺利录完 35 档 `PIECEWISE` 分段图；进入 `FULL` 第 `1/35` 档时，FIA 在 `device_op.py` 申请 **`1.98 GiB`** 临时工作区，而设备仅剩 **`1.71 GiB`** 空闲显存（`allocated = 54.62 GiB`、`reserved = 58.75 GiB`），当场 OOM。将 $u$ 调至 **`0.82`**（KV `48.59 GiB`、`454,912 tokens`、`111.06×`）留足余量后，全档捕获在 **`21 s`** 内以 **`3.90 GiB`** 图显存通过。
2. **Dense 扩 TP、MoE 扩 EP：单卡权重变薄，图显存差值反而双向递增**：固定 $u$ 扩大并行度时（`Qwen3-8B` 设 `u = 0.85`、`max_model_len = 32768`，`Qwen3-30B-A3B` 设 `u = 0.88`，以下启动显存核对与录图耗时均采自绑定快照 `DEBUG` 启动日志 `rank 0`），真机实测明细呈现出同一规律：

| 模型与并行拓扑（910B3 真机） | 单卡权重 | 每卡可用 KV | 每层本地 K+V 视图 | 捕获前后空闲差值（快照录图耗时） |
| --- | ---: | ---: | ---: | ---: |
| `Qwen3-8B` · `TP = 1`（`u = 0.85`） | `15.29 GiB` | `36.29 GiB` | `1.008 GiB` | **`2.59 GiB`**（`28 s`） |
| `Qwen3-8B` · `TP = 2`（`u = 0.85`） | `7.66 GiB` | `43.52 GiB` | `1.209 GiB` | **`2.93 GiB`**（`40 s`） |
| `Qwen3-8B` · `TP = 4`（`u = 0.85`） | `3.84 GiB` | `47.35 GiB` | `1.315 GiB` | **`3.10 GiB`**（`40 s`） |
| `Qwen3-8B` · `TP = 8`（`u = 0.85`） | `1.94 GiB` | `49.27 GiB` | `1.368 GiB` | **`3.21 GiB`**（`43 s`） |
| `Qwen3-30B-A3B` · `TP4+EP4`（`u = 0.88`） | `14.27 GiB` | `38.73 GiB` | — | **`2.30 GiB`**（`67 s`） |
| `Qwen3-30B-A3B` · `DP2+TP4+EP8`（`u = 0.88`） | `7.52 GiB` | `45.21 GiB` | — | **`2.64 GiB`**（`83 s`） |

日志里的「NPU graph memory」按捕获前后设备空闲显存差算出。固定 $u$ 扩并行时，权重变薄省出的空间主要划回本地 KV 池（同时 `non_torch` 占用也由 `TP=1` 的 `0.03 GiB` 升至 `TP=2/4/8` 的 `0.43–0.44 GiB`，权重节省并非 100% 转为 KV），使 `Qwen3-8B` 每层本地 K+V 视图由 `1.008 GiB` 扩至 `1.368 GiB`，`Qwen3-30B-A3B` 单卡 KV 池由 `38.73 GiB` 扩至 `45.21 GiB`；更大 KV 视图对应的多档图资源、多 rank 集合通信图对象与缓存分配器保留量叠加，使 `Qwen3-8B` 图差值上升 **`+0.62 GiB`**（`2.59 → 3.21 GiB`），`Qwen3-30B-A3B` 上升 **`+0.34 GiB`**（`2.30 → 2.64 GiB`；因缺逐算子分配快照，暂不归因于 FIA 工作区或单一算子）。

3. **关图与误留 `DEBUG` 的线上代价**：在 `2.4 GHz` 禁睿频 **ARM** Host 上，`Qwen3-30B-A3B` 从四卡混部 `ACLGraph` 切至双端 `--enforce-eager` 的八卡 **4P4D**（同时改变拆池拓扑、图模式与预算，纯 eager 份额待单变量拆解），`c = 1` 词间时延（TPOT）由 `77.90 ms` 升至 `307.83 ms`（`3.952×`）；`Qwen3-8B`（`TP=2` Graph 对 `2P2D` Eager）由 `87.12 ms` 升至 `150.59 ms`（`1.729×`）。即便开着图模式，误留 `VLLM_LOGGING_LEVEL=DEBUG` 也会因每步 `data_ptr()` 遍历与分配器日志抬高 Host 时延（`Qwen3-8B` `TP = 8` `c = 1` 单样本下 `TTFT` 由 `139.07 ms` 升至 `193.98 ms`，`+39.48%`）。

## 常见场景的 ACL Graph 配置配方（复制即跑）

下面三段命令均无行尾注释、复制即可运行；当批宽长期极度离散导致补齐空跑盖过下发收益，或需要做精度/卡死隔离排查时，才临时加 `--enforce-eager`（注意它会连同编译一起关闭，见 [图模式](graph-mode-layer.md#对照源码)）：

**配方 A：Atlas A2/A3 生产主力（`FULL_DECODE_ONLY` + `npugraph_ex` + 安全录图余量）**

```bash
export TASK_QUEUE_ENABLE=1
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-8B \
    --gpu-memory-utilization 0.85 \
    --max-model-len 16384 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
    --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":true,"enable_static_kernel":true}}'
```

**配方 B：Atlas 300I DUO (`310P`) 限档捕获**

```bash
vllm serve /path/to/Qwen3-0.6B \
    --dtype float16 \
    --max-num-seqs 8 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY","cudagraph_capture_sizes":[1,2,4,8]}' \
    --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":false}}'
```

**配方 C：上线后一行核验真实录图显存与推荐 KV 字节数**

```bash
grep -E "Actual usage:|Available KV cache memory|kv-cache-memory|cudagraph" serve.log
```

- **为什么这样配**：① 保持 `TASK_QUEUE_ENABLE=1`（严禁设 `2`，否则录图期直接抛 `RuntimeError`）；② `u = 0.85` 在 `910B3` 可见 `60.96 GiB` 下留足 `9.14 GiB` 预算外空间，避免 `FULL` 档 FIA 捕获期 OOM；③ 在 `v0.30.0` 下显式传 `FULL_DECODE_ONLY`，避开默认 `FULL_AND_PIECEWISE` 静默关掉 `npugraph_ex`（若模型改用 `FA3` 注意力，则换回 `PIECEWISE` 或默认 FIA）。

## 常见失效、录图 OOM 与启动报错排查

按线上排查难度从高到低（**静默失效 → 录图期与热路径炸雷 → 启动期硬拦截**）收束高频边界：

| 症状与失效阶段 | 真实根因与边界条件（`v0.30.0` 主基线） | 排查顺序与处置方式 |
| --- | --- | --- |
| **静默失效 · 未传 `--compilation-config` 时 `npugraph_ex` 未生效** | `v0.30.0` 默认 `FULL_AND_PIECEWISE` 与 `PIECEWISE` 会在启动期静默把 `enable_npugraph_ex` / `static_kernel` / `super_kernel` 刷回 `False`（`v0.34.0+` 已改为分段保留） | 显式传 `FULL_DECODE_ONLY`（配 FIA），或升级 `v0.34.0+`；核对启动生效日志 |
| **静默失效 · 开启 `cudagraph_mm_encoder: true` 后视觉未进图** | 总图模式为 `NONE` 时 V1 直接返回不建视觉图管理器；模型缺视觉图协议或 `Qwen3-VL` 开启多模态裁剪也会退出；NPU 不支持非空 `capture axes` | 先核总图模式非 `NONE`，再查视觉图管理器初始化日志（`budgets`、`max_batch_size`、`max_frames_per_batch`） |
| **运行期/热路径 · 误留 `VLLM_LOGGING_LEVEL=DEBUG` 导致时延暴涨或断言失败** | `ACLGraphWrapper` 每步回放前遍历位置参数 `Tensor` 校验 `data_ptr()`，910B3 实测单样本 TTFT 抬升 `+39.48%`；地址变动直接触发断言 | 生产与压测切回 `INFO`；若触发地址断言，检查外部是否更换了固定输入缓冲 |
| **录图期炸雷 · 试跑与分段图全过，`FULL` 首档 FIA 报 `NPU out of memory`** | 录图显存吃 $F - u \times T$ 余量（910B3 可见 `60.96 GiB` 而非 `64 GiB`），`u` 过高致余量不足 FIA 工作区申请，且中途抛异常不会打印建议字节数 | 下调 `u`（如 `0.90 → 0.82`）或缩减捕获档位；录图通过后按正式 CLI 参数 `--kv-cache-memory-bytes` 固化（日志误印 `--kv-cache-memory=`） |
| **录图期炸雷 · `TASK_QUEUE_ENABLE=2` 或 `207008` / `Alloc sq cq fail`** | `torch_npu` 不支持 `TASK_QUEUE_ENABLE=2` 下 NPU 录图（抛 `RuntimeError`）；设备流资源耗尽或旧 HDK 触发 `207008` / `Alloc sq cq fail` | 切回 `TASK_QUEUE_ENABLE=1`（或 `0`）；减少 `cudagraph_capture_sizes`、切 `FULL_DECODE_ONLY` 并升级 HDK `25.5.1+` |
| **启动期硬拦截 · `FA3` 配 `FULL_DECODE_ONLY` 或 `PCP` 配 `FULL`** | 非 eager 下 `FA3` 与 `FULL_DECODE_ONLY` 互斥抛 `ValueError`；`PCP > 1` 暂不支持 `FULL`；非正视觉预算或项数大于最小预算抛配置异常 | 用 `FA3` 改默认 FIA、`PIECEWISE` 或 `--enforce-eager`；开 `PCP` 避开 `FULL` |
| **启动期硬拦截 · 混合状态块不足或投机+SP 对齐 `ValueError`** | 混合状态模型并发上限超状态缓存块数报错；投机解码叠加 `sequence_parallel` 且 `TP > 1` 时 `max(q, TP)` 须同时被 `q` 与 `TP` 整除 | 调小 `--max-num-seqs`；调整草稿数使 `1 + k` 与 `TP` 整除兼容，或关 `sequence_parallel` |

若启动期遭遇 ACL Graph 录图期 OOM 或参数互斥拦截，可先用 [推理工作台](#/tools) 核对启动参数，并对照 [推理排障总纲](inference-troubleshooting.md) 与 [KV 显存预算](kv-cache-memory-profiling.md) 按四阶段显存里程碑逐步排查。

## 对照源码

### 源码位置

本节锚定 `v0.30.0` 默认主基线（`vllm@ced6857a` + `vllm-ascend@c09d3e20`），四版本演进对比见上方版本切片：

- **上游视觉图、宽度派生、后端定界与显存计量（`vllm@ced6857a`）**：视觉图四项字段与非正预算/负项数校验见 `compilation.py` [C1][C2]，装箱实现与设计母文见 `encoder_cudagraph.py` 与 `cuda_graphs_multimodal.md` [S8]；投机解码 `1 + k` 与 `sequence_parallel` 对齐见 `vllm.py` [C3]，全后端最低 `AttentionCGSupport` 定界见 `backend.py` [C4]；捕获前后空闲显存差计算见 `gpu_model_runner.py` [C5]，正式参数名 `--kv-cache-memory-bytes` 见 `arg_utils.py`。
- **昇腾包装器、模式重置、侧流事件与预算建议（`vllm-ascend@c09d3e20`）**：`ACLGraphWrapper`（流资源 `207008` / `Alloc sq cq fail` 重包装、`DEBUG` 下 `data_ptr()` 核对、非 `enable_enpu` 回放前 `current_stream().synchronize()` 与 `_updatable_graph_replay`）见 `acl_graph.py` [C9]，互补路径见 `breakable_aclgraph.py`、`updatable_graph.py` 与 `xlite_worker.py`；FIA 侧流 `update_graph_params` 与工作区申请见 `attention_v1.py` [C12] 与 `device_op.py` [C13]；`FA3` 拒绝 `FULL_DECODE_ONLY` 见 `fa3_v1.py` [C23]；`PIECEWISE` / `FULL_AND_PIECEWISE` 静默置 `False` 见 `platform.py#L1313-L1354` [C24]，`min(N × q, 512)` 捕获上限见 `platform.py#L1512-L1547` [C14]；`init_snapshot` 与录图后扣 `150 MiB` 推荐预算日志见 `worker.py` [C16]；块表活跃行提交与视觉图管理器见 `block_table.py` 与 `encoder_acl_graph.py`；`310P` 必配 `float16`、`FULL_DECODE_ONLY` 限档并推荐显式关闭 `enable_npugraph_ex` 以消告警见官方快速入门 [S25]；离线核验底稿见快照 [S22]。
- **实测与推导边界**：`Ascend 910B3` 真机 `Qwen3-0.6B` `u = 0.90` OOM、`Qwen3-8B` `TP = 1..8` 与 `Qwen3-30B-A3B` `TP4+EP4 / DP2+TP4+EP8` 图显存逆向增长、关图与 `DEBUG` 热路径税见实测基线 [M20][M21]（扩 TP/EP 图显存增量尚缺逐算子分配快照闭合分摊 [I]）；6 任务格数账与视觉 `A/B/C` 装箱数为教学示意设定 [A] 与推算 [D]。
