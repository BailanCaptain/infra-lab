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
  ascend-910b3-真机实测捕获期-oom-与-dense--moe-扩并行图显存逆向增长: ascend-910b3-真机实测图池显存收敛录图后越界与多卡-non_torch-跳变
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
  - 'vllm@62d4bc3c:vllm/config/compilation.py#L609-L665'
  - 'vllm@62d4bc3c:vllm/config/compilation.py#L1203-L1238'
  - 'vllm@62d4bc3c:vllm/config/vllm.py#L2397-L2505'
  - 'vllm@62d4bc3c:vllm/v1/attention/backend.py#L546-L585'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1141-L1189'
  - 'vllm@62d4bc3c:vllm/v1/worker/encoder_cudagraph.py#L591-L655'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L1409-L1416'
  - 'vllm@62d4bc3c:docs/design/cuda_graphs_multimodal.md#L1-L291'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/acl_graph.py#L67-L325'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/aclgraph_utils.py#L84-L204'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/updatable_graph.py#L101-L137'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L711-L776'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/device_op.py#L354-L366'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L2299-L2345'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L609-L623'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L1097-L1149'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1665-L1695'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/encoder_acl_graph.py#L315-L435'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/xlite/xlite_worker.py#L25-L39'
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L439-L1610
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L1795-L2156
  - >-
    raw:sha256-d338b1d1b52f842832501f0d81aa4cf44e91850e104d95c6cea753a6ad052335.md#L1-L807
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/fa3_v1.py#L56-L66'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1664-L1753'
  - 'vllm-ascend@4fdaeb39:docs/source/getting_started/quick_start/online/qwen3-0.6b-310p.inc.md#L2-L19'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/breakable_aclgraph.py#L38-L93'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1073-L1076'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/static_kernel.py#L20-L98'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L682-L697'
  - 'vllm@62d4bc3c:vllm/compilation/breakable_cudagraph.py#L53-L126'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L105-L149'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/block_table.py#L186-L304'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: graph-mode-layer
    kind: variant-of
    note: ACL Graph 是通用图模式（graph mode）在昇腾 NPU 上的捕获与回放实现，对照分派规则先看该页
  - to: kv-cache-memory-profiling
    kind: builds-on
    note: capture_model 录图显存由 1−u 预算外余量支付，910B3 图池显存与 --kv-cache-memory 对账见该页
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
updated: "2026-12-28"
origin: gap
rawSources:
  - >-
    raw/sha256-56cb0ca4a4c911b962f03499423230ad3fa94bad9672e8915edc8bf0fed3f3a7.md
  - >-
    raw/sha256-d338b1d1b52f842832501f0d81aa4cf44e91850e104d95c6cea753a6ad052335.md
  - >-
    raw/sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md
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

1. **准备当前数据**：模型运行器把本轮有效的 token 编号、位置、已算长度和 [block table](block-table.md)（记录 KV 存放在哪些物理块的表）写入捕获期锁定的固定缓冲。MRV2 通过 `BlockTables.gather_block_tables` 收集共享块表缓冲，并用 `_num_dirty_rows` 追踪上轮写脏的行数：当批次缩容时，内核不仅覆写当前活跃 `num_reqs` 行，还会把上次写脏但本轮已退出的非活跃行清零为 `0`，防止注意力或 Mamba 算子顺着已释放的旧块号误写——如图中共享的 `4×3` 块表缓冲（基址 `0x1000_8000`）与输出缓冲（基址 `0x2000_0000`），第 $k$ 轮活跃 2 条请求写入前 2 行（`R0: [7, 3, 9]`、`R1: [2, 5, 8]`，`_num_dirty_rows = 2`），第 $k+1$ 轮降至 1 条请求时，内核覆写第 0 行（`R0: [4, 6, 1]`）并将退出的第 1 行清零为 `[0, 0, 0]`（`_num_dirty_rows = 1`），而行 2–3、活跃行未用尾列及固定输出缓冲尾部未覆写区域则保持原位复用。准备和写入输入归外部运行器负责，不归图包装器管。
2. **提交一次**：包装器按本轮**批次描述符**（宽度、是否整齐 decode、是否带低秩适配器 LoRA 等）查缓存条目——命中就整串回放，未命中仅在启动捕获窗口内现录一张。
3. **取有效结果**：回放结束后结果落在固定输出缓冲中，运行器只切片取走本轮有效行。

三个工程细节值得牢记：第一，**一个描述符对应一张图**，图按批次描述符组织而非按单条请求组织；第二，**模式对不上就原样透传**，`ACLGraphWrapper` 不决定本轮该不该用图（流程见 [图模式包装器内部](graph-mode-layer.md#包装器内部透传回放还是现录)）；第三，**地址是契约不是提示**，若某块缓冲未更新却被图内算子读到，就会静默读到旧值。开启 `VLLM_LOGGING_LEVEL=DEBUG` 时，`ACLGraphWrapper` 每步回放前都会遍历位置参数中的 `Tensor` 核对 `data_ptr()` 地址是否与捕获时一致——该检查不比对内容、不覆盖全部关键字参数，还会增加每步 Host 热路径开销。

## 什么能进图，什么不能

所有限制都由“录的是固定次序与固定地址”衍生而来：

- **宽度与地址必须固定**：真实批次须向上补齐到已录档位（跨数据并行 DP 组对齐规则见 [并发请求](concurrent-requests.md#进入第-4-站之前宽度先按自己补再按对面补)）；输入、输出与工作区都绑在捕获时的内存地址上。
- **Host 条件判断不会随图重跑**：Python 侧判断用哪张图、补到多宽必须在提交前完成（这不妨碍设备 kernel 内部自带分支）。
- **每轮变化的注意力参数要另行更新**：查询长度、已算长度与块表每步都在变，两条补法各管一类后端——一是写入固定地址持久缓冲，二是靠侧流事件在回放期原地改写已录任务入参（见下文事件时序图）。
- **受限于注意力后端最低支持等级与模式互斥**：每个注意力后端声明自己的图支持等级（支持混合批 / 仅支持等宽批 / 仅支持单位置 / 完全不支持），模型取全部后端的最低等级定界，超界则自动降级告警，只有“完全不支持”在要求混合批整图时会直接启动报错。另需检查以下组合：
  - **普通分段保留编译配置**。`PIECEWISE` 和 `FULL_AND_PIECEWISE` 保留用户的 `ascend_compilation_config`，外部后端开启时用 `force_eager` 逐段编译。超核要求静态核，静态核可以在关闭 `enable_npugraph_ex` 时独立预热。
  - **`FA3` 与 `FULL_DECODE_ONLY` 互斥**：未开 `--enforce-eager` 时，使用 **FA3**（FlashAttention-3 注意力算子）配 `FULL_DECODE_ONLY` 会在启动期直接抛 `ValueError`，须改用默认 FIA、换 `PIECEWISE` 或加 `--enforce-eager`。
  - **`TASK_QUEUE_ENABLE=2`、`PCP` 与 `310P` 边界**：昇腾 `torch_npu` 在 NPU 录图期间不支持二级异步队列 `TASK_QUEUE_ENABLE=2`（会抛 `RuntimeError`，录图须用 `1` 或 `0`）；开启上下文并行（`PCP > 1`）时不支持 `FULL` 全路径录图；编码器-解码器模型不保留 `FULL_AND_PIECEWISE`；`Atlas 300I DUO`（`310P`）须用 `FULL_DECODE_ONLY`、限制 `cudagraph_capture_sizes`，并推荐显式设 `enable_npugraph_ex: false` 以消除硬件能力检查告警（平台校验会自动将其刷回 `false`，详见[编译图融合](npugraph-ex.md)）。
- **只在启动窗口内录制，显存吃 $F - u \times T$ 预算外余量**：服务期遇未录形状不会补录（见 [启动时录、运行时放](graph-mode-layer.md#启动时录运行时放)）。记 `--gpu-memory-utilization` 为 $u$（`v0.34.0` 上游默认 `0.92`，生产常手传 `0.85 ~ 0.90`），设备总显存为 $T$、初始空闲显存为 $F$：启动预检 $F \ge u \times T$ 后，探测阶段按 $u \times T$ 扣除权重与激活峰值把余款全部分给 KV cache，因此 `capture_model()` 的录图显存（`npugraph_memory_bytes`）实际来自预算外剩余空闲 $F - u \times T$（空卡时近似 $(1 - u) T$）。档位过多或 $u$ 设得太满会直接触发录图期显存溢出（OOM）。完整显存探测取得激活峰值、未传 `--kv-cache-memory-bytes` 且录图未抛异常退出（含 `--enforce-eager` 图显存为 `0`），`worker.py` 通过 `_get_gpu_memory_utilization()` 记录水位，汇总 `non_kv_memory` 扣 `150 MiB` 冗余打印建议值（日志文本误印为 `--kv-cache-memory=`，正式 CLI 参数是 `--kv-cache-memory-bytes`）。

普通生成由 `worker/v2/aclgraph_utils.py` 的 `ModelAclGraphManager` 管理捕获。常规 ACLGraph 复用固定地址，可更新图允许刷新任务参数。另有可断图和面向低时延的 Xlite 路径。

**Breakable ACLGraph 解决的是动态切分。** 遇到需要即时执行的操作时，运行时把它夹在两段已录任务之间。平台跳过 FX 切点配置，初始化时自动关闭 `enable_npugraph_ex`，保留静态核与超核的预热机会。整图捕获期间，`BreakableACLGraphWrapper` 设置捕获标志，登记注意力参数，结束后弱引用工作区。整图回放前通常同步当前流，启用 eNPU 或处于 EAGLE 草稿分支时跳过这次同步。

下图中的模式决定捕获范围。核对编译优化是否生效时，还要看上述切分路径和硬件能力。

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

V2 主模型走 `ModelAclGraphManager.run_fullgraph` 时，更新流先等待当前计算流已经提交的工作。可更新图先解析本轮的任务参数，再提交整图回放，随后调用 `graph.update`。另一条路径在提交回放后调用 `update_full_graph_params`。对图中带等待事件的任务，主机已经提交回放，并不表示设备已经读走长度和块表。

图中的 ENPU 对照专指 `ACLGraphWrapper`。这个包装器在 `enable_enpu` 开启时先更新再回放，关闭时顺序相反。非 ENPU 的 `FULL` 回放前会同步当前流，EAGLE 草稿模型例外。

视觉子批复用固定输出地址。先把有效特征**复制出共用缓冲**，下一子批才能安全覆写。模型还须提供预算、固定输入、准备与输出拆分接口。310P 使用另一套视觉注意力实现。

## 标准主干走读：Qwen3-8B 的默认图捕获预算与回放

在 `v0.34.0` 主基线下，**`Qwen3-8B`**（36 层同构分组查询注意力 GQA，默认无投机）无需手写档位即可运行 ACL Graph：

- **先分清档位单位**。`prefill_cudagraph_capture_token_sizes` 按 token，`decode_cudagraph_capture_request_sizes` 按请求。只有两张分项表、各分项上限和统一表及上限都没指定时，平台才注入 `min(max_num_seqs × (1 + 草稿数), 512)`。调整后重新计算尺寸，并受 `max_num_batched_tokens` 限制。
- **单后端模式与视觉图默认项**：全 36 层共用 `AscendAttentionBackend`，默认落到 `FULL_AND_PIECEWISE`（纯 decode 整图、混合批分段图），分段同样可用 `npugraph_ex` 图融合。每步历史长度增长靠上图侧流事件同步原地刷新已录任务参数，无需重录图。开启视觉图需在 `compilation_config` 配置 `cudagraph_mm_encoder: true`（默认 `false`），配套 `encoder_cudagraph_token_budgets`（默认空列表，自动倍增并补最大预算）、`encoder_cudagraph_max_vision_items_per_batch`（默认 `0` 自动推断）与 `encoder_cudagraph_max_frames_per_batch`（默认 `None`，显式 `0` 不代表禁视频）；Ascend 平台会自动重置上游 `mm_encoder_attn_backend`，切勿照搬 CUDA 示例的 `FLASH_ATTN` / `FLASHINFER`。
- **异构混合模型边界**：当模型混合多路残差、线性注意力与稀疏 MLA（如双机 16 卡 `GLM-5.3-Flash`）时，后端仅支持等宽批次且不走通用侧流刷新入口，完整 7 档 `FULL_DECODE_ONLY` 捕获、历史回放前同步与未实现视觉图协议边界见 [GLM 昇腾运行时分册](glm-5-3-flash-ascend-runtime.md#持久缓冲刷新aclgraph-分档捕获与-npugraph_ex-图融合)。

### Ascend 910B3 真机实测：图池显存收敛、录图后越界与多卡 `non_torch` 跳变

在同机单卡与八卡 `Ascend 910B3`（`releases/v0.34.0`、`CANN 9.3.0`，完整记录见 [Ascend 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)）真机实测中，五档图模式的吞吐梯度、`capture_model()` 的预算越界对账、多卡 `non_torch` 跳变以及 `DEBUG` 热路径税都有精确量化记录：

```wiki-diagram
file: acl-graph-fig-910b3-u090-oom-and-tp-growth
```

1. **`CANN 9.3.0` + MRV2 共享图池使图显存大幅收敛至 `0.36–0.60 GiB`/卡，而“先划 KV、后录图”的分配顺序不变**：`Ascend 910B3` 物理标称 `64.00 GiB`，但 `acl.rt.get_mem_info` 可见总容量为 **`60.96 GiB`**（`3.04 GiB` 驱动预留，预算 `total × u` 以 `60.96 GiB` 为基数）。相比早期 `CANN 9.1.0` 历史快照（`Qwen3-0.6B` 在 `u = 0.82` 多档图占 `3.90 GiB`、在 `u = 0.90` 时因余量不足触发 FIA 录图 OOM），升级至 `CANN 9.3.0` 与 `ModelAclGraphManager` 后，`Qwen3-0.6B`（`max_model_len = 32768`）捕获 `FULL_AND_PIECEWISE` 恒占 **`0.45 GiB`**（`21–23 s`，`FULL_DECODE_ONLY` 为 **`0.36 GiB`**），在 `u = 0.82 / 0.85 / 0.90 / 0.92` 全档零 OOM 通过。同时 `worker.py:1099-1144` 启动对账证实：因 `determine_available_memory()` 先把非图预算划给 KV 池（如 `u = 0.92` 请求 `56.08 GiB` 时已划 `53.67 GiB` KV、`502,400 tokens`，热身后 `reserved 55.31 GiB`），`capture_model()` 在其后执行，日志在计算贴合请求预算的建议值时额外扣除了 `0.45 GiB` 图显存与 `150 MiB` 安全缓冲（字面打印 `--kv-cache-memory=56984454758` 即 `53.07 GiB`，正式 CLI 开关为 `--kv-cache-memory-bytes 56984454758`）。
2. **Dense 扩 TP、MoE 扩 EP：图显存保持收敛，跨卡 HCCL 使 `non_torch` 跳增**：在同一台 910B3 主机上固定 `u` 扩大并行度时（`Qwen3-8B` 设 `u = 0.85`、`max_model_len = 32768`，`Qwen3-30B-A3B` 设 `u = 0.88`，均采自 `INFO` 干净态启动对账），实测明细如下：

| 模型与并行拓扑（910B3 `v0.34.0` 实测） | 单卡权重 | `non_torch` / 卡 | 每卡可用 KV（总词位） | NPU 图显存（录图耗时） |
| --- | ---: | ---: | ---: | ---: |
| `Qwen3-8B` · `TP = 1`（`u = 0.85`） | `15.29 GiB` | `0.04 GiB` | `35.24 GiB`（`256,512`） | **`0.60 GiB`**（`25 s`） |
| `Qwen3-8B` · `TP = 2`（`u = 0.85`） | `7.66 GiB` | **`0.44 GiB`** | `42.47 GiB`（`618,368`） | **`0.58 GiB`**（`41 s`） |
| `Qwen3-8B` · `TP = 4`（`u = 0.85`） | `3.84 GiB` | **`0.44 GiB`** | `46.28 GiB`（`1,347,968`） | **`0.53 GiB`**（`43 s`） |
| `Qwen3-8B` · `TP = 8`（`u = 0.85`） | `1.94 GiB` | **`0.44 GiB`** | `48.19 GiB`（`2,806,912`） | **`0.52 GiB`**（`46 s`） |
| `Qwen3-30B-A3B` · `TP4+EP4`（`u = 0.88`） | `14.27 GiB` | **`0.46 GiB`** | `37.68 GiB`（`1,646,208`） | **`0.48 GiB`**（`28 s`） |
| `Qwen3-30B-A3B` · `DP2+TP4+EP8`（`u = 0.88`） | `7.52 GiB` | **`0.56 GiB`** | `44.32–44.33 GiB`（`3,873,024`） | **`0.54 GiB`**（`35 s`） |

在 `CANN 9.3.0` 共享图池下，尽管 `Qwen3-8B` 单卡可用 KV 池从 `35.24 GiB` 扩至 `48.19 GiB`，图显存不再随 KV 视图膨胀，反而随单卡分片变薄从 **`0.60 GiB` 微降至 `0.52 GiB`**；真正吃掉额外预算的是跨卡集合通信组初始化——HCCL 通信缓冲使 `non_torch` 从单卡 `0.04 GiB` 跳增至 **`0.44–0.56 GiB`/卡**。

3. **五档图模式加速梯度与误留 `DEBUG` 的线上代价**：在 `2.4 GHz` 禁睿频 **ARM** Host 上，单卡 `Qwen3-8B`（`408 → 128` tok，`c = 16`）从 `--enforce-eager`（`118.49 tok/s` / `132.46 ms` TPOT）切到 `PIECEWISE` 升至 `313.10 tok/s`（`2.64×`），切到 `FULL` 跃升至 **`570.32 tok/s`**（`26.36 ms` TPOT，**`4.81×`**；`FULL_AND_PIECEWISE + npugraph_ex` 为 `565.07 tok/s`，`breakable_aclgraph` 为 `564.70 tok/s`）。在 48 层 MoE `Qwen3-30B-A3B` 五臂受控实验中，仅关闭静态图（Arm A → Arm B）就使四卡混部 `c=16` 吞吐从 **`359.82` 暴跌至 `48.59 tok/s`**（`4P4D` Graph `330.34` → Eager `33.68 tok/s`，快 **`9.81×`**）。即便开着图模式，误留 `VLLM_LOGGING_LEVEL=DEBUG` 也会因每步 `data_ptr()` 遍历与分配器查询使 `Qwen3-8B TP = 8` 的 `c = 1` `TTFT` 由 `113.31 ms` 升至 **`131.70 ms`（`+16.2%`）**、`c = 16` 吞吐由 `474.28` 降至 **`425.46 tok/s`（`-10.3%`）**。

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

- **配置依据**。录图用 `TASK_QUEUE_ENABLE=1` 或 `0`。空卡可见 60.96 GiB、水位 0.85 时，预算外约有 9.14 GiB，能否容纳全部图还要看实际捕获峰值。选择 `FULL_DECODE_ONLY` 是为了限制捕获范围，普通分段也能使用外部编译。

## 常见失效、录图 OOM 与启动报错排查

按线上排查难度从高到低（**静默失效 → 录图期与热路径炸雷 → 启动期硬拦截**）收束高频边界：

| 症状与失效阶段 | 真实根因与边界条件（`v0.34.0` 主基线） | 排查顺序与处置方式 |
| --- | --- | --- |
| **分段编译未见融合** | 普通分段保留配置，可断图关闭外部 FX 后端 | 先核对实际图模式和可断图标志，再看各段是否匹配融合规则 |
| **静默失效 · 开启 `cudagraph_mm_encoder: true` 后视觉未进图** | 视觉编码器有独立捕获入口。模型缺视觉图协议或 `Qwen3-VL` 开启多模态裁剪也会退出；NPU 不支持非空 `capture axes` | 先核编码器捕获开关，再查视觉图管理器初始化日志（`budgets`、`max_batch_size`、`max_frames_per_batch`） |
| **运行期/热路径 · 误留 `VLLM_LOGGING_LEVEL=DEBUG` 导致时延暴涨或断言失败** | `ACLGraphWrapper` 每步回放前遍历位置参数 `Tensor` 校验 `data_ptr()` 且 `worker.py` 查询显存统计，910B3 `TP=8` 实测 `c=1` TTFT 抬升 `+16.2%`、`c=16` 吞吐降 `-10.3%`；地址变动直接触发断言 | 生产与压测切回 `INFO`；若触发地址断言，检查外部是否更换了固定输入缓冲 |
| **录图期炸雷 · 试跑与分段图全过，`FULL` 首档 FIA 报 `NPU out of memory`** | 录图显存吃 $F - u \times T$ 余量（910B3 可见 `60.96 GiB` 而非 `64 GiB`），`u` 过高致余量不足 FIA 工作区申请，且中途抛异常不会打印建议字节数 | 下调 `u`（如 `0.90 → 0.82`）或缩减捕获档位；录图通过后按正式 CLI 参数 `--kv-cache-memory-bytes` 固化（日志误印 `--kv-cache-memory=`） |
| **录图期炸雷 · `TASK_QUEUE_ENABLE=2` 或 `207008` / `Alloc sq cq fail`** | `torch_npu` 不支持 `TASK_QUEUE_ENABLE=2` 下 NPU 录图（抛 `RuntimeError`）；设备流资源耗尽或旧 HDK 触发 `207008` / `Alloc sq cq fail` | 切回 `TASK_QUEUE_ENABLE=1`（或 `0`）；减少 `cudagraph_capture_sizes`、切 `FULL_DECODE_ONLY` 并升级 HDK `25.5.1+` |
| **启动期硬拦截 · `FA3` 配 `FULL_DECODE_ONLY` 或 `PCP` 配 `FULL`** | 非 eager 下 `FA3` 与 `FULL_DECODE_ONLY` 互斥抛 `ValueError`；`PCP > 1` 暂不支持 `FULL`；非正视觉预算或项数大于最小预算抛配置异常 | 用 `FA3` 改默认 FIA、`PIECEWISE` 或 `--enforce-eager`；开 `PCP` 避开 `FULL` |
| **启动期硬拦截 · 混合状态块不足或投机+SP 对齐 `ValueError`** | 混合状态模型并发上限超状态缓存块数报错；投机解码叠加 `sequence_parallel` 且 `TP > 1` 时 `max(q, TP)` 须同时被 `q` 与 `TP` 整除 | 调小 `--max-num-seqs`；调整草稿数使 `1 + k` 与 `TP` 整除兼容，或关 `sequence_parallel` |

若启动期遭遇 ACL Graph 录图期 OOM 或参数互斥拦截，可先用 [推理工作台](#/tools) 核对启动参数，并对照 [推理排障总纲](inference-troubleshooting.md) 与 [KV 显存预算](kv-cache-memory-profiling.md) 按四阶段显存里程碑逐步排查。

## 对照源码

### 源码位置

图管理器、预算与真机记录分开核对。

- **上游视觉图、宽度派生、后端定界与显存计量（`vllm@62d4bc3c`）**：视觉图四项字段与非正预算/负项数校验见 `compilation.py` [C1][C2]，装箱实现与设计母文见 `encoder_cudagraph.py` 与 `cuda_graphs_multimodal.md` [S8]；投机解码 `1 + k` 与 `sequence_parallel` 对齐见 `vllm.py` [C3]，全后端最低 `AttentionCGSupport` 定界见 `backend.py` [C4]；捕获前后空闲显存差计算见 `worker/gpu/model_runner.py` [C5]，MRV2 块表收集与 `_num_dirty_rows` 清零退出脏行见 `worker/gpu/block_table.py` [C32]，正式参数名 `--kv-cache-memory-bytes` 见 `arg_utils.py`。
- 常规与可更新图见 [C9][C11]。主模型图管理器与可断图包装见 [C10][C26]，可断图开关与 FX 分段见 [C27][C24]。默认上限和录图后预算建议见 [C14][C16]。310P 启动示例见 [S25]。
- **实测与推导边界**：`Ascend 910B3`（`releases/v0.34.0`、`CANN 9.3.0`）真机 `Qwen3-0.6B` `u = 0.82..0.92` 图池收敛（`0.36–0.45 GiB`）与录图后越界对账、五档图模式加速矩阵（`FULL` `570.32` vs `Eager` `118.49 tok/s`）、`Qwen3-8B` `TP = 1..8` 与 `Qwen3-30B-A3B` 图显存 / `non_torch` 对账、五臂 `4P4D` Eager 惩罚及 `DEBUG` 热路径税见实测基线 [M20][M21]；6 任务格数账与视觉 `A/B/C` 装箱数为教学示意设定 [A] 与推算 [D]。
