---
id: roofline-and-metrics
title: Roofline 模型与性能三角：算力墙 vs 带宽墙与算术强度拐点
type: concept
origin: direct
summary: >-
  连接第三章的请求调度与第四章的昇腾硬件：先拆清首字时延 TTFT、流式间隔 ITL、每词均值 TPOT 与系统吞吐组成的性能三角，再用算术强度与 Roofline 折线解释为什么单请求 Decode 卡在 HBM 带宽斜坡、Prefill 撞上 Cube 算力屋顶，以及批处理与 W8A8 量化如何移动工作点。
aliases:
  - Roofline
  - Roofline 模型
  - 计算强度
  - 算术强度
  - arithmetic intensity
  - 算力墙
  - 带宽墙
  - 性能三角
  - 脊点
  - ridge point
  - 算术强度拐点
  - MFU
  - 显存带宽墙
  - 吞吐与时延
legacyAnchors:
  怎么开: 指标采集与压测核验闭环
  指标采集与压测开箱配方: 指标采集与压测核验闭环
  生产边界与防坑速查表: 指标采集与压测核验闭环
  常见误解: 算术强度与-roofline-屋顶一条折线分清带宽墙与算力墙
chapters:
  - '04'
sources:
  - 'https://www2.eecs.berkeley.edu/Pubs/TechRpts/2008/Archive/EECS-2008-134.pdf'
  - >-
    https://public-download.obs.cn-east-2.myhuaweicloud.com/ascend/%E6%98%87%E8%85%BE950%20NPU%E6%9E%B6%E6%9E%84%E7%99%BD%E7%9A%AE%E4%B9%A6.pdf
  - 'vllm@62d4bc3c:docs/benchmarking/cli.md#L173-L261'
  - 'vllm@62d4bc3c:docs/design/metrics.md#L49-L82'
  - 'vllm-ascend@4fdaeb39:docs/source/developer_guide/performance_and_debug/performance_benchmark.md#L108-L203'
  - 'vllm@62d4bc3c:vllm/v1/metrics/stats.py#L474-L643'
  - 'vllm@62d4bc3c:vllm/v1/metrics/loggers.py#L112-L175'
  - 'vllm@62d4bc3c:vllm/v1/metrics/loggers.py#L1168-L1331'
  - 'vllm@62d4bc3c:vllm/v1/metrics/buckets.py#L206-L240'
  - 'vllm@62d4bc3c:vllm/v1/metrics/perf.py#L1710-L1800'
  - 'vllm@62d4bc3c:vllm/config/vllm.py#L2467-L2486'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen3.py#L65-L143'
  - 'vllm@62d4bc3c:vllm/model_executor/models/qwen3_moe.py#L171-L217'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_dynamic.py#L60-L95'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L398-L410'
  - 'raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L372-L415'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L2990-L3245'
  - 'vllm@62d4bc3c:vllm/v1/metrics/loggers.py#L473-L966'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/fp8_config.py#L24-L80'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: request-journey
    kind: builds-on
    note: 对齐请求从 API Server 进门到 SSE 流式回传的服务端 TTFT 与客户端 TTFB / TTFC 观测口径
  - to: prefill
    kind: builds-on
    note: Prefill 一次并行算完提示词、Decode 每步只进一个新词，两阶段行数差异直接决定了它们在 Roofline 上的落点
  - to: kv-cache
    kind: builds-on
    note: KV cache 免去了历史位置重复乘加，但在长上下文 Decode 中也会变成无法跨请求摊薄的显存带宽大户
  - to: matmul-and-weights
    kind: builds-on
    note: 沿线性投影矩阵乘法的行列形状统计乘加次数与读写字节数
  - to: hf-model-anatomy
    kind: builds-on
    note: 复用 Qwen3-8B 与 Qwen3-30B-A3B 的总参数、激活参数与每 token KV 静态规模
contradicts: []
updated: '2026-12-28'
---

拆开昇腾芯片与存储层级之前（若需对照具体模型参数与权重体积账，可随时参阅[模型目录](hf-model-anatomy.md)与[量化](quantization.md)），本页先立住衡量推理快慢的定量尺，回答三个决定调优方向的问题：

- 压测报告里的 `TTFT`、`TPOT`、`ITL` 与 `tokens/s` 各在量哪一段，为什么两套面板经常对不上？
- 为什么单请求 Decode 连芯片 `1%` 的矩阵算力都发挥不出来，而看 `AICore(%)` 忙碌度却可能高达 `90%`？
- 拼批（Batching）和 `W8A8`（权重与激活均量化为 8 位）量化怎样移动工作点，又在什么地方失效？

先从同一条固定带宽的 HBM 显存通道立住核心机制——**合批并不会把显存管道变宽，而是把“整层搬运 1 次权重”的开销分摊给更多行；在权重矩阵足够宽且硬件未受其他瓶颈锁死时，才能把运行点从左坡带宽墙推上右侧算力屋顶**：

```wiki-diagram
file: roofline-plate-millstone-straw-hopper
```

## 推理性能三角：TTFT、TPOT / ITL 与系统吞吐为什么互相拉扯

线上推理服务同时面对两类诉求：屏幕前的用户关心“等多久出第一个字、后面吐字卡不卡”，平台方关心“一张昇腾卡一秒能产出多少词”（以及在满足时延目标前提下的达标吞吐 **Goodput**）。在 `v0.34.0` 主基线中，服务端统计（`vllm/v1/metrics/stats.py`）与压测客户端（`vllm bench serve`）围绕请求生命周期定义了五项核心指标：

```wiki-diagram
file: roofline-triangle-and-timeline
```

首先严守**服务端与客户端首响边界**：服务端 `TTFT`（`vllm:time_to_first_token_seconds`）从请求进入引擎前端（`arrival_time`）算到第 1 个输出词生成完毕，早于反分词、SSE 事件打包与网络回传，**不能与客户端收到 HTTP 响应头的 `TTFB`（首字节时延）或屏幕冒出首个可见字符的 `TTFC / TTFVT` 混为一谈**（完整四把尺子见[敲下回车之后](request-journey.md#第一程敲下回车到首字上屏ttfb--ttft--ttfc--ttfa-各量哪一段)，压测工具差异见[性能测量基准](inference-benchmarking.md)）：

| 指标名称 | 统计起点与终点 | 公式或采样粒度 | 线上体感与统计口径差异 |
| --- | --- | --- | --- |
| **TTFT**（首词时延） | 服务端从前端记录的请求到达时刻算到首个输出 | 首次输出时间减 `arrival_time` | 包含排队、预处理、预填充及沿途开销 |
| **ITL**（输出间隔） | 相邻两次引擎输出 | 两次 `engine_core_timestamp` 之差 | 一次可能返回多个词，客户端另有传输开销 |
| **TPOT**（单输出词均摊耗时） | 服务端从首次到最后一次引擎输出 | `decode_time / (N_out − 1)`，要求至少输出两个词[^single-out-tpot] | 同一计时端点下才可用 `E2E − TTFT` 代替分子 |
| **E2E Latency**（端到端总延迟） | 选定同一观测端，从请求开始到完成 | 结束时间减开始时间 | 客户端和服务端单独记录 |
| **Token Throughput**（系统吞吐，`tokens/s`） | 时间窗 $\Delta t$ 内处理的输入词或生成词总数除以 $\Delta t$ | `prompt tok/s` 与 `output tok/s` | **注意日志与 `/metrics` 差异**：引擎周期日志（`_track_iteration_stats`）仅计本地实算的 `computed` 提示词（扣除前缀命中与外部传入 KV），而 Prometheus 的 `vllm:prompt_tokens` 累加含命中的全量 `total`（如 `1,000` 词命中 `800` 词时日志计 `200`、Prometheus 计 `1,000`） |

[^single-out-tpot]: **单输出词（$N_{\text{out}} \le 1$）的 TPOT 统计差异**：只生成 `1` 个词的请求在服务端直方图 `vllm:request_time_per_output_token_seconds` 中会记录 `0.0`，而客户端 `vllm bench serve` 会将其剔除出 `TPOT` 统计；核对 P50/P99 或设 SLO 告警前须先统一过滤 $N_{\text{out}} \le 1$ 样本。

最易混淆的一对指标是 **`ITL` 与 `TPOT`**：普通自回归解码每步吐 `1` 个词时两者均值几乎重合；一旦开启投机解码（如 **MTP** 单步验证通过多个草稿词），单次流式包会打包返回多个词。套用上游基准文档算例：设 `TTFT = 100 ms`，随后经历两步各 `40 ms`（端到端 `180 ms`），第一步吐 `1` 词、第二步吐 `3` 词，共 $N_{\text{out}} = 5$ 词——**`ITL`** 均值是两次包间隔 **`40 ms`**，而 **`TPOT`** 把 `80 ms` 摊到后续 `4` 个词上，等于 **`(180 - 100) / (5 - 1) = 20 ms/token`**。

串联 **TTFT**、**TPOT / ITL** 与 **Throughput** 三角顶点的核心旋钮是单步并发批大小 $B$（及单步预算 `max-num-batched-tokens`）。在普通自回归每步每请求生成 `1` 词时，生成吞吐近似为：

$$\text{Throughput}_{\text{gen}}(B) \approx \frac{B}{T_{\text{step}}(B)}$$

若开启投机解码（如 MTP 单步每请求平均接受 $\bar{a} > 1$ 词），分子应推广为单步实际接受总词数 $\sum \text{tokens}_{\text{accepted}} / T_{\text{step}}(B)$。

- **小批量区间**：$B$ 从 `1` 升到 `8` 或 `16` 时，同一份权重读入一次同时服务 $B$ 条请求，$T_{\text{step}}(B)$ 仅微增，生成吞吐近线性跃升。
- **跨过硬件拐点继续堆高**：计算单元填满后 $T_{\text{step}}(B)$ 随 $B$ 同步拉长，吞吐触顶拉平，盲目加批只会恶化 `TTFT` 与 `TPOT`（`--performance-mode interactivity` 在 `1..32` 小批加密录图压低延迟，`throughput` 只将未显式设置的 `max_num_batched_tokens` 和 `max_num_seqs` 默认值翻倍喂饱高并发；注意昇腾初始化前受 `get_device_total_memory` 守卫影响，未显式传参时在线 `vllm serve` `balanced` 的初始批预算取 `2048`，还受上下文长度和分块配置约束，高吞吐压测前应显式调大）。

## 算术强度与 Roofline 屋顶：一条折线分清带宽墙与算力墙

昇腾 NPU 的性能上界由两项硬件参数共同决定：[AI Core](ai-core.md) 内的 **Cube** 矩阵核每秒最多执行 $\pi_{\text{peak}}$ 次浮点运算，高带宽显存（**HBM**）每秒最多向片上搬运 $\beta_{\text{HBM}}$ 字节数据。定义**算术强度** $I$ 为浮点运算次数与显存读写字节数之比，**Roofline 模型**给出有效算力上限 $P_{\max}(I)$ 与**脊点（Ridge Point）** $I_{\text{ridge}}$：

$$I = \frac{\text{FLOPs}}{\text{Bytes}}, \qquad P_{\max}(I) = \min\!\bigl(\pi_{\text{peak}},\; I \times \beta_{\text{HBM}}\bigr), \qquad I_{\text{ridge}} = \frac{\pi_{\text{peak}}}{\beta_{\text{HBM}}}$$

- **左侧斜坡（$I < I_{\text{ridge}}$，带宽墙 / Memory-Bound）**：Cube 算完当前数据就停在片上等 HBM 送下一批权重，耗时下界为 $\text{Bytes} / \beta_{\text{HBM}}$。**注意此时监控里的 NPU / `AICore(%)` 忙碌度同样可能高达 `90%`**（算子驻留片上等 HBM 送数一并计入忙碌时长）；反之若 Decode 慢且 `AICore(%)` 长期偏低呈锯齿状，往往算力与带宽都没吃满，应优先排查 **Host CPU 算子下发空泡**（见[算子下发流水与运行时调优](ascend-runtime-and-tuning.md#为什么推理时延常卡在-host-cpu-下发空泡而非-ai-core-计算)）或通信阻塞。
- **右侧平顶（$I > I_{\text{ridge}}$，算力墙 / Compute-Bound）**：每搬 `1 B` 数据能在片上参与大量乘加，搬运被计算掩盖，耗时下界转为 $\text{FLOPs} / \pi_{\text{peak}}$。

拿线性层 $X[M, K] \times W[K, N] \to Y[M, N]$ 推导：按 BF16 每元素 `2` 字节、一次乘加记 `2` FLOPs、理想单次输入/权重读入与输出写回计，$\text{Bytes}_{\text{BF16}} = 2(MK + KN + MN)$，算术强度化简为：

$$I_{\text{BF16}}(M) = \frac{2MNK}{2(MK + KN + MN)} = \frac{1}{\frac{1}{M} + \frac{1}{N} + \frac{1}{K}}$$

取方阵 $K = N = d$，当批量 $M \to \infty$ 时上界只有 $I_{\max} = d/2$。**如果还拿前面 `4` 维玩具模型做实验（$4 \times 4$ 权重），批量再大，算术强度也始终小于 $2\text{ FLOP/B}$，永远跨不过 `200 FLOP/B` 的硬件脊点。**要观察合批把瓶颈从带宽墙推向算力墙，必须换用足够宽的真实投影——下面取 `Qwen3-8B`（[目录拆解](hf-model-anatomy.md)）单层 `q_proj`（$K = N = 4096$，BF16 权重 `32.00 MiB`，上界 `2048 FLOP/B`），在 $M \ll 4096$ 时，**小批量线性层的算术强度近似就等于本步词元行数 $M$**：

```wiki-diagram
file: roofline-matmul-intensity
```

代入 $K = N = 4096$（`W8A8` 动态量化下权重与输入激活各按 `1 B`、输出按 `2 B` BF16 计，忽略千分位缩放系数）：

| 推理工况与精度 | 矩阵乘形状 $[M, K] \times [K, N]$ | 乘加运算量 | 理想 HBM 总流量 | 算术强度 $I$ | 瓶颈归属 |
| --- | --- | --- | --- | --- | --- |
| **单请求 Decode（BF16）** | $[1, 4096] \times [4096, 4096]$ | `33.55 MFLOPs` | `32.02 MiB`（权重占 `99.95%`） | **`1.00 FLOP/B`** | 深陷 **HBM 带宽斜坡** |
| **单请求 Decode（W8A8）** | $[1, 4096] \times [4096, 4096]$ | `33.55 MOPs` | `16.01 MiB`（权重减半至 `16 MiB`） | **`2.00 OP/B`** | 仍处带宽斜坡，强度**右移翻倍** |
| **小批 Decode（BF16，$M=16$）** | $[16, 4096] \times [4096, 4096]$ | `536.87 MFLOPs` | `32.25 MiB`（16 行共享 1 次权重） | **`15.88 FLOP/B`** | 沿斜坡爬升，吞吐随 $M$ 近线性放大 |
| **Prefill / 大批（BF16，$M=512$）** | $[512, 4096] \times [4096, 4096]$ | `17.18 GFLOPs` | `40.00 MiB`（权重 `32M` + 激活 `8M`） | **`409.60 FLOP/B`** | 越过脊点，登上 **Cube 算力平顶** |

把四个工况点画进对数 Roofline 屋顶图（左上折线采用 $\pi_{\text{peak}} = 320\text{ TFLOP/s}$、$\beta_{\text{HBM}} = 1.6\text{ TB/s}$、脊点 $200\text{ FLOP/B}$ 教学示意标尺），并在右栏对照[昇腾 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)中的单卡记录 在 `M = 2048, K = N = 4096` 大批算力墙区间的微基准实测：

```wiki-diagram
file: roofline-ceiling-and-shift
```

1. **单请求 Decode 发挥不出 `0.5%` 峰值，Prefill 直抵屋顶**：$M = 1$（BF16）时 $I \approx 1.00\text{ FLOP/B}$；在 `1.6 TB/s` 示意带宽下最高仅 `1.6 TFLOP/s`（不足 `320 TFLOP/s` 屋顶的 `0.5%`），而 `512` 行 Prefill 达 `409.6 FLOP/B` 直登平顶。
2. **`W8A8` 双重增益、脊点不变假象与卡型前提**：昇腾 ModelSlim `W8A8`（[量化选路](quantization.md)）既把权重压半令工作点右移约 `2×`，又借 INT8/FP8 Cube 指令把算力屋顶抬高约 `2×`（`320 TFLOP/s → 640 TOP/s`）。注意脊点横坐标同步从 `200 FLOP/B` 右移至 `400 OP/B` 并非“更难到算力墙”——因为工作点强度也近似翻倍，真正对应的临界行数 $M_{\text{ridge}}$ 几乎不变（在 `Qwen3-8B` $4096 \times 4096$ 投影上仅因 2 字节 BF16 输出写回从 `M=222` 微移至 `M=235`）。**选卡时先核对权重格式**。昇腾 950 默认把分块 FP8 重定量为 MXFP8，也能按原生分块计算。A2/A3 加载这种检查点会抛出 `NotImplementedError`。这两类卡可改用 ModelSlim `W8A8`（INT8），详见[低精度格式](low-precision-formats.md)。
3. **高带宽硬件左移脊点**：据[昇腾 950 架构白皮书](ascend-950-architecture.md#pr-与-dt-的规格怎样读才不串成一款产品)（高配档仅 Cube BF16 峰值，不可跨档混配），`950PR`（`432 TFLOPS ÷ 1.6 TB/s`）BF16 脊点为 **`270 FLOP/B`**；推理强化型 `950DT`（`486 TFLOPS ÷ 4.0 TB/s`）将 BF16 脊点**左移至 `121.5 FLOP/B`**，Decode 斜坡整体抬高 `2.5` 倍。
4. **真机微基准实证——核内提速与段级端到端耗时必须分账**：单卡 `Ascend 910B3`（`M = 2048, K = N = 4096`，Stream-47 活跃 Steps 2–4 均值；注：本站暂无 `910B3` 端到端整机 MFU/MBU 实测记录）中，`MIX_AIC / 20+20` 表示 CANN 混合调度了 20 个矩阵核心（AIC）与配套向量核心（AIV）协同完成反量化与矩阵乘。实测必须同时核对**算子执行时间总和（Duration 之和）**与**同流端到端跨度（`t_end,last − t_start,first`，含核间 `Wait Time` 调度等待）**：

| 精度路径与算子链路（`910B3` `CANN 9.3.0`，`M=2048, K=N=4096`） | 单算子执行 Duration 均值（Steps 2–4） | 算子 Duration 之和 | 同流端到端跨度（含核间 `Wait Time`） | 硬件核心占用特征 |
| --- | --- | --- | --- | --- |
| **BF16 基准链路**（AddRmsNorm + `MatMulV3`） | `65.85 µs`（`65.12~66.64`）+ `256.43 µs`（`255.54~257.68`） | **`322.29 µs`**（基准 `1.000×`） | **`386.73 µs`**（`320.68~431.24`，核间等待 `0.13~107.11 µs`） | AddRmsNorm：`AI_VECTOR_CORE / 40`（`aiv_vec_ratio 74.9%~76.4%`）；`MatMulV3`：`AI_CORE / 20`（`cube 96.93%~97.33%`） |
| **W8A8 动态链路**（AddRmsNorm + DynamicQuant + `QuantBatchMatmulV3`） | `68.20 µs`（`67.46~69.02`）+ `31.23 µs`（`30.88~31.42`）+ `193.95 µs`（`193.72~194.12`） | **`293.39 µs`**（纯矩阵乘 **`1.322×`** → 含 DynamicQuant **`1.139×`** → 三算子之和 **`1.099×`**） | **`491.92 µs`**（`457.36~537.94`，**`0.786×`**，矩阵乘前等待 `131.33~190.62 µs`） | DynamicQuant：`AI_VECTOR_CORE / 40`（`aiv_vec_ratio 79.4%~80.2%`）；`QuantBatchMatmulV3`：`MIX_AIC / 20+20`（`cube 92.06%~92.34%`） |

这组对照给出两条硬结论：① 即使只看算子纯执行时长（Duration 之和），独立下发的 `DynamicQuant`（`31.23 µs`，包含 AIV 向量量化计算与一次额外 HBM 读写往返）已把纯矩阵乘的 `1.322×` 提速收窄至 `1.139×`，再计入前序 `AddRmsNorm` 仅剩 **`1.099×`**；② 在未用图模式消解算子间调度等待的 Eager 单流回放中，W8A8 链路多出 1 次算子切分，核间 `Wait Time`（仅 `QuantBatchMatmulV3` 启动前即达 `131.33~190.62 µs`）直接把 Stream-47 实际端到端跨度反推到 `491.92 µs`（相对 BF16 `386.73 µs` 仅 **`0.786×`**）——**在算力墙附近抬高屋顶时，必须把前置归一化与动态量化融进同一片上流水，并配合图模式（ACLGraph）收紧核间下发间隙**。

## 从单算子放到整座模型：长上下文 KV Cache、稀疏 MoE 与立项初筛

把单算子结论外推到整座 `Qwen3-8B`（稠密 GQA）与 `Qwen3-30B-A3B`（稀疏 MoE）时，还须看清两处拼批无法自动摊薄的稀释边界（硬件与下发分析见[硬件体系](hardware-devices.md)与[性能分析](inference-performance-analysis.md)）：

```wiki-diagram
file: roofline-specimen-dilution
```

- **拼批摊薄不了非共享长上下文 KV cache**：`Qwen3-8B` BF16 权重 `15.26 GiB`、每词全层 KV `144.0 KiB`。当 $B = 16$ 条请求各带互不重合的 `32,768` 词历史时，单步 Decode 涉及的逻辑 KV 数据量为 $16 \times 32,768 \times 144\text{ KiB} = \mathbf{72.0\text{ GiB}}$（近权重 `5` 倍）；且在 `4:1` GQA 下每读一对 BF16 K/V（`4 B`）仅供 `4` 个查询头分别在 QK 和 AV 中各做一次乘加，合计 `4 × (2 + 2) / 4 = 4 FLOP/B`，注意力算术强度锁在 $I_{\text{attn}} \approx \mathbf{4\text{ FLOP/B}}$ 不随 $B$ 增长，可评估 [KV cache C8 量化](kv-cache-quantization.md)或 [MLA](mla.md)。[前缀缓存复用](prefix-caching.md)可以省去重复预填充，命中前缀本身并不会消除解码时对历史的访问。
- **稀疏 MoE 的单专家有效行数被路由打散**：`Qwen3-30B-A3B` 总参 `30.53B`（BF16 常驻 `56.87 GiB`）、单词 `128` 选 `8`（激活 `3.35B`），绝不能把它当成稠密 `3B` 模型估并发。在路由近似均匀打散的典型解码批下，$B = 32$ 产生 `256` 次指派，独立均匀近似会点亮 $128 \times (1 - (120/128)^{32}) \approx \mathbf{112}$ 个专家（迫使搬运绝大部分 `56.87 GiB` 权重），被激活专家平均仅分到 $256 / 112 \approx \mathbf{2.3}$ 行（全专家均摊 `2` 行，局部强度仅约 **`2 FLOP/B`**）——这正是大 MoE 线上采用 [PD 分离](pd-disaggregation.md)并在 Decode 侧靠大 **DP + EP** 汇聚数百并发推高单专家行数的根本原因。
- **何时证据不足以用 Roofline 归因**：在同一时间窗内，用估算算力（`TFLOP/s`）除以估算读写速率（`GB/s`），再乘 `1000`，得到工作点的横坐标 `FLOP/B`。假如计算量和传输字节数都没变，只因主机下发慢而多等了一段时间，两项速率就会同比下降，算术强度却保持不变。要判断慢在哪里，还得对照设备时间线、算子持续时间和实际 HBM 带宽。

想直接对比不同模型与昇腾卡型在 Prefill / Decode 阶段的 Roofline 落点与显存边界，可打开 [推理工作台](#/tools?preset=qwen3-8b) 切换 `Qwen3-8B` / `Qwen3-30B-A3B` 等预设实时推演。

## 指标采集与压测核验闭环

若业务要求首词在 300 ms 内到达，先检查直方图在 0.3 秒附近的桶边界。`histogram_buckets` 可通过 `overrides` 按指标族替换边界。两轮压测还要对照 `vllm:prompt_tokens_cached_by_source`，分清本地和外部缓存命中。命中率变化也会缩短首词等待。

开启 `--enable-mfu-metrics`（MFU 即 Model FLOPs Utilization），用下面三步对照服务端估算和客户端时延。

1. **启动服务并打开每卡算力/流量统计**：

```bash
export VLLM_USE_MODELSCOPE=True
vllm serve Qwen/Qwen3-8B \
  --gpu-memory-utilization 0.85 \
  --enable-mfu-metrics \
  --performance-mode balanced
```

2. **运行可控输入/输出长度的在线压测**：

```bash
vllm bench serve \
  --backend vllm \
  --model Qwen/Qwen3-8B \
  --endpoint /v1/completions \
  --dataset-name random \
  --input-len 512 \
  --output-len 128 \
  --num-prompts 32
```

3. **抓取 `/metrics` 时延直方图与每卡 FLOPs / 读写字节估算值**：

```bash
curl -s http://127.0.0.1:8000/metrics | grep -E \
  '^vllm:((time_to_first_token_seconds|inter_token_latency_seconds|request_time_per_output_token_seconds|e2e_request_latency_seconds)_(count|sum)|estimated_(flops|read_bytes|write_bytes)_per_gpu_total)'
```

先确认引擎估算的计算量与访问量计数器都在递增；用同一时间窗的 `TF/s/device` 除以 `GB/s/device` 再乘 `1000` 可估算横坐标 `FLOP/B`，但最终瓶颈归因须按上节边界再对照设备时间线上的空闲区间、算子持续时间与实际 HBM 带宽。

## 对照源码

### 源码位置

- **Roofline 模型、硬件规格与 `910B3` 真机微基准**：UC Berkeley Roofline 原始报告定义算术强度与双屋顶上界 [S1]；昇腾 `950PR`（`432 TFLOPS` / `1.6 TB/s`）与 `950DT`（`486 TFLOPS` / `4 TB/s`）仅 Cube BF16 峰值及显存带宽见官方白皮书 [S2]；单卡 `Ascend 910B3` `M=2048, K=N=4096` 的 AddRmsNorm / `MatMulV3` vs DynamicQuant / `QuantBatchMatmulV3` 实测耗时与三层提速衰减见真机 Profiler 快照 [M16]。
- **指标口径与官方压测指南**：`vllm bench serve` 对 `TTFT` / `ITL` / `TPOT` 定义及投机多词打包算例（`40 ms` vs `20 ms/token`）[S3]；单输出词请求记录 `0` 及双端差异说明 [S4]；昇腾 `v0.34.0` `Qwen/Qwen3-8B` 基准测试流程 [S5]。
- **V1 引擎统计、分桶与性能模式（`v0.34.0`）**：`IterationStats` 计算首字时延、流式间隔与扣除首词的 `TPOT` [C6]；`LoggingStatLogger` 仅计本地实算 `computed` [C7]，`PrometheusStatLogger` 累加全量计数器与延迟直方图 [C8][C18]；集中式分桶表 `buckets.py` [C9]、`PerfStats` 估算每卡 FLOPs 与读写字节 [C10]、`--performance-mode` 控制小批录图与吞吐翻倍预算 [C11][C17]，以及昇腾初始化前总显存查询守卫 [C15]。分块 FP8 的硬件检查和模式条件见 [C19]。
- **模型结构参数与推导边界**：`Qwen3-8B` 线性层（`4096 × 4096`）[C12]、`Qwen3-30B-A3B` 稀疏专家块（`128` 选 `8`）[C13] 与昇腾 `W8A8` 动态量化 1 字节权重存储 [C14]；算术强度 $I(M)$、GQA 约 `4 FLOP/B`、`72.0 GiB` 长文 KV 读取与 MoE 每专家约 `2.3` 行均由张量形状严格推导 [D]；理想单次 HBM 读写及 `320 TFLOP/s ÷ 1.6 TB/s = 200 FLOP/B` 主图折线为教学示意标尺 [A]；非共享 KV 无法随并发 $B$ 摊薄、跨档规格不可混配与端到端 910B3 MFU/MBU 暂无真机记录为工程归纳与实测边界 [I]。
