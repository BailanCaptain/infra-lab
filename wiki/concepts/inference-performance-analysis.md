---
id: inference-performance-analysis
title: 性能分析：设备到底在算，还是在等
type: concept
origin: direct
legacyAnchors:
  放到-glm-双机模型的简化边界在哪里: 哪些因素会改变算术强度估计
  量化专家分布和批次补齐怎样改变算账: 哪些因素会改变算术强度估计
  先估一笔账算得动还是喂不饱: 先估算计算量与搬运量
  生产边界与防坑速查表: 怎样验证瓶颈判断
  怎么开: 采集与监控开箱配方
  源码位置与口径核验: 源码位置
summary: 从关键路径与屋顶线（Roofline）算术强度出发，用 msprof、torch_npu.profiler 与 MindStudio Insight 时间轴解剖主机下发、算力、显存带宽与跨卡通信四类气泡，对齐 TTFT/TTFB/TTFC 边界与 Prometheus/OTLP 监控口径。
aliases:
  - 性能模型
  - 计算瓶颈
  - 访存瓶颈
  - 带宽瓶颈
  - 关键路径
  - 设备空闲
  - 主机空隙
  - 通信重叠
  - 算力利用率低
  - msprof
  - MindStudio Insight
  - torch_npu.profiler
  - VLLM_LOGGING_LEVEL
  - VLLM_CONFIGURE_LOGGING
  - VLLM_LOGGING_CONFIG_PATH
  - disable_log_stats
  - '--disable-log-stats'
  - VLLM_LOG_STATS_INTERVAL
  - aggregate_engine_logging
  - '--aggregate-engine-logging'
  - Prometheus
  - Grafana
  - OTLP
  - OpenTelemetry
  - KV cache residency metrics
  - kv_cache_metrics
  - LLM.get_metrics
  - 离线指标快照
  - msserviceprofiler
  - TorchNPUProfilerWrapper
  - PromQL
  - trace_view.json
  - kernel_details.csv
chapters:
  - '08'
order: 3
sources:
  - 'https://amcr.lbl.gov/departments/computer-science-department/ppan/roofline-performance-model/'
  - 'https://docs.vllm.ai/projects/ascend/en/latest/developer_guide/performance_and_debug/service_profiling_guide.html'
  - 'https://docs.vllm.ai/en/latest/usage/metrics/'
  - 'https://github.com/prometheus/docs/blob/cc0672badce86173b9afaa95a59904576bcd6d6a/docs/practices/histograms.md'
  - 'https://github.com/prometheus/client_python/blob/e2f2bf9dcb49b8e8c0bc7fc089ff550edd9d286d/docs/content/multiprocess/_index.md'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L260-L950'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L758-L842'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L1330-L1369'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/profiler/torch_npu_profiler.py#L29-L74'
  - 'vllm@62d4bc3c:vllm/entrypoints/serve/profile/api_router.py#L19-L68'
  - 'vllm@62d4bc3c:vllm/envs.py#L905-L934'
  - 'vllm@62d4bc3c:vllm/logger.py#L210-L278'
  - 'vllm@62d4bc3c:vllm/v1/metrics/loggers.py#L924-L1024'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_metrics.py#L16-L96'
  - 'vllm@62d4bc3c:vllm/config/observability.py#L22-L86'
  - 'vllm@62d4bc3c:vllm/entrypoints/llm.py#L911-L919'
  - 'raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L372-L1162'
relations:
  - to: roofline-and-metrics
    kind: builds-on
    note: 算力墙、带宽墙、算术强度脊点与性能三角的系统推导见该基础页
  - to: inference-benchmarking
    kind: builds-on
    note: 先保证被比较的延迟、负载和输出口径一致
  - to: attention-cost
    kind: builds-on
    note: 不同 attention 结构读取哪些历史，由原页计算
  - to: device-memory
    kind: builds-on
    note: 分清数据放在哪里、占多少空间和沿什么路径读取
  - to: collective-communication
    kind: builds-on
    note: 核对多卡交换的具体操作和依赖
verified:
  - releases/v0.34.0
evidence: I
contradicts: []
updated: '2026-12-30'
---

流式回答中间停了 `240 ms`。这段时间，计算卡在做矩阵乘、搬运数据，还是等别的卡？如果计算卡早已结束这一轮，下一步就该去查前端和网络。

先对齐客户端和引擎的计时边界。在[停顿贯穿样例](inference-performance-walkthrough.md#同一组请求比较两种设置)里，把长提示词切块把单步设备耗时从 `190 ms` 缩到了 `70 ms`，这缩短了旧请求的词间间隔 `ITL`、却推迟了新请求的首词时延 `TTFT`（`TTFB` / 引擎 `TTFT` / 压测 `TTFT` / `TTFC` / `TTFA` 五层首响严格界定见[敲下回车之后](request-journey.md#第一程敲下回车到首字上屏ttfb--ttft--ttfc--ttfa-各量哪一段)与[推理测量](inference-benchmarking.md#先把一个请求的几种等待分开)）；整组请求的 `TPOT` 与达标吞吐 `Goodput` 是否划算，须同负载压测裁决。

记住一条工程铁律：增加时间与计数埋点虽然能帮我们看清卡在哪，但它自己也会吃 CPU、磁盘与带宽。正确姿势永远是**先看轻量级监控面板缩小范围，再瞄准目标慢请求做短窗口深度剖析**。

## 一段计算快了，为什么回答时间没有变

想象厨房里做一道双拼菜：炒锅师傅 2 分钟就炒好了配菜，可主食米饭还要再焖 6 分钟才能出锅。这时候你把炒锅升级成猛火灶，炒菜缩短到 1 分钟，整盘菜依然要等第 6 分钟才能端上桌。多卡并行推理里每天都在上演一模一样的事情：本卡把自己的矩阵乘算完了，下一步需要和隔壁卡传过来的结果相加，可隔壁卡的数据还在路上，本卡只能原地干等。

看下面这个极简教学示意（数值均为示意）：本卡把输入 `[1, 2]` 乘以权重（训练完成后固定下来、每次请求都会反复读取的那组参数矩阵），得到 `[5, 2]`；另一张卡同时在独立准备 `[3, 1]` 并通过互联传过来。只有两份结果都齐备，下一步才能按位置相加得到 `[8, 3]`：

```wiki-diagram
file: inference-analysis-intuition
```

图里有两条并行的准备路线：一条是本卡读权重做乘法，另一条是隔壁卡准备并传数据。只要两边的输入早已备妥，这两件事就能同时往前推；最后的相加就像一道汇合闸门，必须等最晚到达的那一路就位才能开闸。**从起点顺着依赖走到终点、决定整件事最早何时完成的那条最长路线，就是关键路径（Critical Path）。** 如果你费劲缩短的不是关键路径，单次请求的延迟几乎不会变——虽然它可能腾出一点设备资源给其他请求，但整体吞吐有没有净赚，必须重新跑同负载测量确认。

## 先估算计算量与搬运量

刚才我们提到把 N 的长提示词切小能缩短单步耗时，但为什么不能无限切碎？这要从计算与访存的比例说起。沿用上面那组 2×2 权重：第一列 `[1, 2]`、第二列 `[0, 1]`。输入 `[1, 2]` 乘完它得到 `[5, 2]`。现在如果我们把第二行输入 `[3, 4]` 也拉进同一轮一起乘这四个权重，算出 `[11, 4]`——**乘加运算量翻了一倍，但权重只需要从显存里搬出来一次，两行输入直接共用！** 反过来，如果硬把两行拆成两轮分别算，每轮工作量减半，却可能被迫把同一套权重从片外显存反复搬两遍（具体是否重复搬运还取决于片上缓存命中与算子实现）。

再看真实模型的矩阵尺寸。**token（词元）**是分词后送进模型的整数基本单位。设本轮送进矩阵乘法的输入有 $T$ 行（代表 $T$ 个待算 token 位置），每行有 `4096` 个数，权重矩阵为 `4096 × 4096`，全部采用每个数占 `2` 字节的 **BF16** 浮点格式（矩阵乘细则见[矩阵乘法](matmul-and-weights.md)）。

以下是**简化教学算例**：按一次乘加记 `2` 次浮点运算，总计算量为 $2 \times T \times 4096 \times 4096$；先只计把整份权重从片外高带宽显存（昇腾 NPU 上的 **HBM**）读到计算单元一次的字节数，暂不计输入、输出与缓存复用变化。我们把“每从显存搬运 1 字节，能完成多少次浮点运算”叫做**算术强度（Arithmetic Intensity）**，单位是 `FLOP/B`（注意口径必须锁定在同一存储层——HBM 到计算单元的流量不能和主机 PCIe 或跨卡通信带宽混算）：

$$I_{\text{weight}}(T) = \frac{2 \times T \times 4096 \times 4096}{4096 \times 4096 \times 2\text{ B}} = T\text{ FLOP/B}$$

| 输入规模（BF16，权重 `4096×4096` 教学示意） | 仅权重读取量（HBM 读一次） | 乘加运算量 | 仅权重算术强度 |
| --- | --- | --- | --- |
| $T = 1$ 行（单条逐词解码典型规模） | $4096 \times 4096 \times 2\text{ B} = 33{,}554{,}432\text{ B}$（`32 MiB`） | $33{,}554{,}432\text{ FLOP}$ | **1 FLOP/B** |
| $T = 2048$ 行（长提示词预填充典型规模） | `32 MiB`（同份权重被 2048 行共用） | $68{,}719{,}476{,}736\text{ FLOP}$ | **2048 FLOP/B** |

你会发现算术强度整整差了 **2048 倍**！当然，当输入增至 `2048` 行时，输入与输出张量本身各占 `16 MiB`（`1 MiB` = $2^{20}$ 字节），已经不能忽略；把读输入、写输出都计进来，总流量约 `64 MiB`，真实算术强度落到约 **`1024 FLOP/B`**。比较真实设备算子时，必须用同一存储层的实测字节数或完整流量估算，不能拿简化公式当精确预测。

## Roofline 给的是哪一种上限

算术强度之所以好用，是因为只要把它放进 **Roofline（屋顶线）模型**，就能立刻看出硬件的理论上限卡在“算力屋顶”还是“带宽吸管”（完整数学推导与性能三角见[Roofline 模型与性能三角](roofline-and-metrics.md)）。一台芯片的实测算力上限，不可能高过它的**峰值算力**，也不可能高过**显存带宽 × 算术强度**；换算成耗时，一次执行至少要撑过“纯计算时间”和“纯搬数据时间”里较长的那一道关。

我们给出一组纯教学假设（**并非 Ascend A2 或 950 的真机规格**）：假设一块芯片在该精度下峰值算力为 `100 TFLOP/s`（每秒 $10^{14}$ 次浮点运算，即 $100 \times 10^{12}$ FLOP/s）、HBM 带宽为 `1 TB/s`（每秒 $10^{12}$ 字节）。两者的比值 **`100 FLOP/B`** 就是拐点（脊点）：低于它时搬数据拖后腿，高于它时算力单元吃满。

| 输入规模（延续上表简化模型） | 纯计算所需时间下界 | 仅读一次权重所需时间下界 | 这组假设下更紧的约束 |
| --- | --- | --- | --- |
| $T = 1$ 行 | 约 `0.000336 ms` | 约 `0.0336 ms` | **显存读取带宽**（搬运耗时是计算的 100 倍） |
| $T = 2048$ 行 | 约 `0.687 ms` | 约 `0.0336 ms` | **矩阵计算算力**（计算耗时是搬运的 20 倍） |

你看第一行（$T=1$）：计算单元只花 `0.000336 ms` 就能算完，却要等 `0.0336 ms` 才把权重从 HBM 搬进片上缓存——就算把计算单元再提速十倍，这步几乎一微秒都省不下来！想亲眼看看昇腾芯片内部片外 HBM、二级缓存（L2）、片上统一缓冲区（UB）以及搬运单元（MTE）怎样喂给矩阵计算核（Cube），可以直接打开[A2 封装与 Decode 数据流示意图](#/hardware?level=4&flow=decode)对照观察。不过也要牢记：真实耗时还包含主机调度、算子启动与数据排布转换，“Decode 偏访存、Prefill 偏算力”只是建立假设的起点，历史上下文长度（见[Attention 成本](attention-cost.md)）、批宽、量化精度与 MoE 专家分布都会随时把工作点推过脊点。

## 时间线怎样告诉你，应该先优化哪一段

把单个算子放回真实在线服务，光看算子耗时排行榜会骗人。想要一眼看清“谁在干活、谁在干等”，我们必须把执行过程铺成一张**多轨时间轴（Trace Timeline）**。在昇腾推理栈上，三件剖析工具分工明确，先搞懂各自看哪一层，再去记文末的启动参数：

- **看算子与片上流水线用 `torch_npu.profiler`（Ascend PyTorch 剖析器）**：它把 CPU 下发任务和 NPU 上每个算子的起止时间成对录下来，顺带采集昇腾芯片内部流水线利用率（例如矩阵乘加核的忙碌比例 `aic_mac_ratio`、从 HBM 往片上缓存搬数据的忙碌比例 `aic_mte2_ratio`），导出后可直接看明细 CSV 与时间轴文件。
- **量单算子极限与底层硬件事件用 `msprof`**：这是昇腾 CANN 软件栈自带的底层剖析命令（比如用 `msprof op` 给自定义或单算子体检），绕开 Python 侧墙钟误差，直接给出设备真实微秒耗时。
- **补请求、批次与 KV 缓存对应关系用 `msserviceprofiler`**：设备时间轴里只有一排排算子块，并不会自动写上“这是请求 D 的第 3 步”；`msserviceprofiler` 专门录制推理框架层的函数、请求排队、拼批与缓存事件，把业务请求和芯片时间轴钉到一起。
- **把多轨时间轴可视化打开用 MindStudio Insight**：这是昇腾官方图形化性能分析工具。把 `trace_view.json` 或 `chrome_tracing.json` 拖进去，主机 CPU 轨、NPU 计算流轨、HCCL 集合通信流轨上下对齐铺开，设备上的空白气泡和跨卡等待立刻原形毕露。

看时间轴时，有两个**新手最容易踩的同步错觉**：第一，**主机（运行 Python 调度与输入准备的 CPU）把算子放进任务下发队列并立刻返回，绝不等于计算卡（NPU）已经开始算了**——卡上的执行流前面可能还排着上一批算子，或者正等着跨流事件解锁（队列与流依赖机制见[昇腾运行时与调优](ascend-runtime-and-tuning.md)）。第二，在异步批次队列（`step_with_batch_queue`）路径下，只要队列还没满、没有阻塞等待采样，引擎调用本身就会提前返回去准备下一批——因此测量时必须把**调用返回时刻、批次结果就绪时刻、请求交付完成时刻**分别计时。

下面这张多轨剖析与关键路径蓝图把两件事摆在同一视野里：上半幅按 **MindStudio Insight 五条时间轨**（Host Python → CANN ACL → Task Queue → NPU AI Core → HCCL 通信流）解剖“主机已入队 ≠ 卡上算完”以及主机下发气泡、整池 `Slice` 搬运与串行通信三类典型空泡；下半幅用 `0–8 ms` 同比例时间尺演示关键路径重叠——一次本卡计算从 `0 ms` 跑到 `6 ms`，另一条通信流在 `3–8 ms` 搬运独立备妥的数据，下一段计算必须等两者都结束、最早在 `8 ms` 开工：

```wiki-diagram
file: inference-analysis-critical-path
```

注意这里两个反直觉的教训：第一，**不能把 `6 ms + 5 ms = 11 ms` 简单相加**，因为 `3–6 ms` 它们是在并行重叠干活；第二，如果你辛辛苦苦把矩阵计算从 `6 ms` 压到 `4 ms`，通信依然 `8 ms` 才结束，下一段开工时间纹丝不动。相反，如果通信必须等矩阵算完才能发车，整条路径就会变成串行。

这套“算子流量 + 关键路径重叠”视角，能直接照出真实真机上的隐蔽坑点。对照[Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)的新旧两代 Profiler 快照，可以看到两个极具教学价值的真实标本：

- **切卡反而变慢的通信反噬**：在 `releases/v0.34.0`（`CANN 9.3.0`）实测中，单卡执行 `M=2048, K=4096, N=4096` 的 BF16 `MatMulV3` 耗时 **`256.43 µs`**，片上矩阵利用率 `cube_utilization` 均值达 `97.16%`（`aic_mac_ratio` `95.1%~95.7%`、`aic_mte2_ratio` `80.0%~80.3%` 双缓冲高度重叠）。切到四卡张量并行（`TP=4`）后，单卡矩阵计算确实缩到 **`70.50 µs`**（省了约 `186 µs`），可紧随其后的 `16 MiB` 跨卡归约 `hcom_allReduce_` 在两个采样步分别耗掉 **`2,674.26 µs` 与 `864.88 µs`**（与前后计算核起止时间戳 **`0.0 µs` 重叠**），关键路径反而拉长了数倍。
- **从早期整池拷贝到 `CANN 9.3.0` 图模式归零的对照**：在早期 `CANN 9.1.0` 历史快照的 `Qwen3-8B`（36 层）Eager 3 步采样中，非连续共享 KV 视图曾在每个 Decode 步触发 `72` 次整池切片搬运 `aclnnContiguous_SliceAiCore_Slice`（每步 **`46.16 ms`**，占 3 步设备总时 **`62.220%`**），而 `FusedInferAttentionScore` 3 步合计仅 `2.356 ms`；升级至现役 **`v0.34.0` + `CANN 9.3.0`** 后，单卡三档设备时间线（`04_full_graph_kv_slice`）实测证实整池拷贝已未再出现（`whole_pool_kv_slice_detected = false`）：`Eager` 下仅余 `72` 次小张量 QKV 切分 `aclnnContiguous_Slice`（累计 **`190.68 µs` / `0.304%`**），切入 **`FULL`** 与 **`FULL_AND_PIECEWISE`** 静态图后 **`aclnnContiguous_Slice` 精确归零（`0` 次 / `0.0%`）**，`FIA` 耗时 `2.445 ~ 3.703 ms`，证明翻看设备时间线能一锤定音区分“算子慢”“拷贝慢”与“主机下发空隙”。需要说明的是，`torch_npu.profiler`、`msprof`、`msserviceprofiler` 各自开启时的采集开销占比，目前仍暂无本站独立拆测数据。

多卡排查还有一条铁规矩：**rank** 是分布式进程编号，同一步跨越多个 rank 时，如果某一张卡迟到，其他所有早到的卡在时间线上都会显示出一段很长的“通信耗时”——那其实是在原地干等迟到者！先比对各卡进入通信前的本地负载与就绪时刻；只有确认全员同时到达后交换依然慢，再去查网络拓扑与链路。跨机比对前务必先校时，时钟误差大于待测差异时只比本机时长与因果先后。

## 四类瓶颈气泡解剖：把判断写成可证伪实验

把上面的屋顶线算术强度、MindStudio Insight 多轨时间轴与跨卡依赖合在一起，线上几乎所有“计算卡没跑满”的慢步，都可以按几何特征直接落进四个象限：

1. **主机喂活慢（Host-bound / 下发气泡）**：NPU 时间轴上隔三差五裂开一段段刺眼的空白缝隙，而同一时刻 CPU 轨上正忙着整理张量、做 Python 调度或等锁。就像流水线工人干 2 秒停 5 秒，锅在供料不在干活（需再核对是 CPU 迟交，还是已提交队列但在等卡上前序事件）。
2. **算力撞顶（Compute-bound）**：NPU 算子块首尾紧贴、几乎没有缝隙，矩阵计算流水线利用率接近饱和，该步有效**算术强度（`FLOP/B`）高过屋顶线脊点**。此时要立刻核对其中有多少是真实请求 token、多少是静态图补齐的空行，再决定用预填充切块、低精度量化还是 PD 分离分摊算力。
3. **显存搬运慢（Memory-bound / HBM-bound）**：单步算子看似连着跑，但算力核每算几微秒就要停下来等权重或历史 KV 从片外 HBM 搬进来，算术强度远低于脊点。切记：**显存容量还剩一半，完全不妨碍显存搬运带宽已经堵死**。
4. **跨卡通信与慢卡拖累（Comm / Straggler-bound）**：通信轨拉得很长、把下游计算死死卡住。比如教学示意中 0 号卡 `450 ms` 就完成了本地计算，1 号卡却拖到 `600 ms` 才准备好，双方实际数据交换只花了 `20 ms`（到 `620 ms` 结束）——0 号卡看起来多出来的 `150 ms` “通信耗时”，本质是 1 号卡的负载偏斜或延迟。

```wiki-diagram
file: inference-performance-analysis-fig-four-quadrants
```

回到最初的请求 D 与 N：切块后混合步从 `190 ms` 缩到 `70 ms`，D 的卡顿确实减轻，但绝不能就此断言“算力是唯一瓶颈”，也不能把块无限切小——切太碎会摊薄权重复用、加重 CPU 下发次数，还会把 N 的首字拖得更久。把判断写成**“看到什么证据 → 只改哪一个变量 → 预期哪一段变短 → 不符时转向哪条路”**的可证伪实验：

| 时间线或统计里看到的证据 | 下一次只检验什么 | 怎样解释实验结果 |
| --- | --- | --- |
| NPU 任务块间有明显空白气泡，同时 CPU 仍在准备输入 | 固定设备执行路径，对比输入准备耗时与任务入队时刻 | 气泡随主机准备缩短而收敛，坐实主机喂活不足；若早已提交却仍空等，转向查跨流依赖与同步锁 |
| 小批矩阵算子耗时主要由权重/KV 读取主导，计算占比极低 | 在可接受延迟红线内适度提高并发合批或切换低比特权重 | 单位 token 耗时下降且搬运带宽特征相符，支持带宽瓶颈；同时须评估增加的排队时间与显存压力 |
| 多卡通信区间很长，且有一张卡明显晚于其他卡进入通信 | 保持通信消息规模不变，单变量控制迟到卡的前置负载或专家分布 | 迟到与早到卡的等待同步消失，坐实慢卡拖累而非网络慢；切忌仅凭算子名称里带通信就换网线 |
| 设备步早已结束，但客户端屏幕或压测端依然迟迟未收到字 | 分段比对设备完成时刻、前端收到结果的时刻与客户端首字节/首字时刻 | 大头落在设备之后时，转查反分词、SSE 代理缓冲与网络回传，不必再折腾算子 |

如果现场已经出现了报错日志、某张卡率先挂起或跨卡超时，请先按[推理排障总纲](inference-troubleshooting.md)做首错 Rank 溯源定位；确认无异常后，再结合[贯穿样例的字段关联步骤](inference-performance-walkthrough.md#现场怎样拿到这些记录)补齐 `request / step / rank` 映射，顺着[性能排障](inference-performance-troubleshooting.md)挑选优化杠杆，或延伸阅读[DeepSeek 生产实践](deepseek-serving-case.md)看跨实例 PD 分离如何改写关键路径。

## 先读监控面板，再选择一条慢请求

生产集群同时跑着几十台机器，不可能一开始就全量开着 Profiler 录几百 GB 的轨迹文件。正确顺序是先看轻量级监控面板找出“几点几分开始积压、哪一个执行组最先吃紧”，再锁定那几秒钟和那条慢请求精准下刀。

**Prometheus** 负责定期向服务的 HTTP `/metrics` 接口拉取指标快照并存成时间序列，**Grafana** 把这些序列画成曲线面板。它们的底层数据流从请求主线流出：后端 `EngineCore` 每步把调度事件、缓存统计和输出批时间传给前端；前端处理输出时更新请求统计，再交给统计记录器（StatLogger）刷新计数器和直方图桶；Prometheus 按自己独立的抓取周期来 `/metrics` 取数。因此，**“默认每 10 秒打印一次日志”、“每 5 秒抓一次指标”与“每步输出刷新一次内部统计”是三条互不绑定的节奏**——把 Prometheus 抓取间隔压到 1 秒，并不会让单次模型输出的内部计时精度凭空变高。关于引擎内部 TTFT、排队与生成阶段的确切边界，统一回看[服务内部计时](inference-benchmarking.md#服务里的同名指标和客户端在量同一段吗)。

### 同样是一条曲线，数值的含义不同

看监控曲线前必须先认准三种指标类型，否则极易把总和增速错读成平均耗时：

- **Gauge（瞬时水位）**：记录此刻最新状态，比如当前排队请求数或 KV 缓存占用率，可升可降。
- **Counter（单调累计数）**：只增不减，比如服务启动至今总共生成了多少 token。看到它从 `100` 涨到 `140`，只说明这期间多了 `40` 个，必须除以流逝的秒数才能换算成每秒吞吐；进程一重启，Counter 就会从零重新数起。
- **Histogram（嵌套累积直方图）**：把每次请求的耗时放进不同上界的桶里，同时顺带记录总耗时（`sum`）和总次数（`count`）。**千万不要直接把 `sum` 的增长率当请求平均耗时！** 举例来说：两条请求分别排队 `0.1 秒` 和 `0.3 秒`，总和 `0.4 秒`、次数 `2`，平均每条 `0.2 秒`；如果它们落在一个 `10 秒` 统计窗口里，只看 `sum` 的增长率得到的是每秒 `0.04` 个“请求等待秒”，和真实平均耗时 `0.2 秒` 完全两码事。同样，直方图桶是**嵌套累积**的：`≤ 0.1 秒` 桶里有 `6` 条、`≤ 0.5 秒` 桶里有 `10` 条，后者已经把前 `6` 条包进去了，绝不能相加成 `16` 条。算多实例整体 P95 时，必须先把相同上界边界的桶相加合并，再插值算分位数——直接把两个引擎各自的 P95 加起来除以二在数学上不成立，且桶内插值与拿全部原始样本排序得到的精确分位数也会略有差异。

看面板时务必保留**标签（Label）**——vLLM 基础引擎指标自带 `model_name` 与 `engine`（被管理的 EngineCore 编号）。排查拥塞要先按 `engine` 分开看，再看总量，避免某一组爆满被空闲组平均掩盖；同时注意 `engine` 编号区分的是独立引擎实例，不等于张量并行（TP）或专家并行（EP）里的物理计算卡编号。

### 离线脚本怎样取得同一类统计？

如果不启动在线 HTTP 服务，而是在 Python 脚本里用离线 `LLM` 对象跑批量推理，也能拿到同一套底层指标——调用 `llm.get_metrics()` 会返回当前进程指标登记处里所有带名称与标签的指标对象列表，叫做**离线指标快照**。

有三条边界要记牢：第一，离线 `LLM` 默认把统计开关关掉了，必须在**构造 `LLM(...)` 时显式传入 `disable_log_stats=False`**（调用 `get_metrics()` 本身不会推进生成、等待在途请求结束，也不会清零计数器）。第二，要统计完整一轮，须等 `generate()` 或[离线队列等待调用](request-call-chain.md#离线脚本能先提交几组请求再一起取结果吗)结束后再前后两次取快照做差分并除以耗时（比如 `100 → 140` 净增 `40`，绝不是“这一轮一共生成了 `140` 个”）。第三，快照读的是进程共享登记处，同一进程若有多个模型或引擎标签会一起返回，必须按标签筛选；此外投机解码还会返回按候选位置排列的 `Vector`（读 `values`），Histogram 读 `sum / count / buckets`，不能对所有对象一律盲读 `value`。

### 缓存命中、占用与保留时间分别回答什么

排查 KV 缓存效率时，三组指标各回答一个完全不同的问题，最忌混为一谈：

- **KV 占用比例（`kv_cache_usage_perc`）**：当前“不在空闲队列里”的物理块占可用池总容量（扣除保留占位 null 块）的比例，`1` 表示 `100%`。已经归还引用、但仍留着可复用历史的块呆在空闲队列里，所以这个比例**既不等于物理缓存里存了多少历史，也不等于整张卡的显存使用率**。
- **Prefix Caching（自动前缀缓存）命中率**：回答查询的历史 token 里有多少能直接复用。Prometheus 默认的本地查询与命中计数按 token 累计，被显存抢占后重算的查询单独统计、不混入普通累计；外部 KV 连接器与多模态视觉特征缓存（按媒体条目记账，见[多模态特征缓存](multimodal-encoder-cache.md)）也各有独立指标。另外，引擎周期文字日志里打印的命中率，是按最近一批批请求组成的滚动窗口按查询 token 数加权得出的（超过窗口目标数时丢弃旧批、最新整批保留），与 Prometheus 任选五分钟差分曲线口径不同——两条曲线对不上时，先核对窗口、单位和是否只算本地缓存。
- **块的保留时间（`--kv-cache-metrics`，默认关闭）**：高占用不代表历史块真的被反复命中。打开该开关后，系统默认按 **`1%`** 的比例在分配新块时抽样，记录这个块从出生、每次被命中复用（块池 `touch` 路径，而非每次 Attention 读显存）到最终被淘汰驱逐的完整生命周期。

看一个被抽中的普通 KV 块示例：在 $t_0 = 0\text{ s}$ 分配抽中，分别在 $t_1 = 2\text{ s}$ 与 $t_2 = 5\text{ s}$ 被新请求命中复用，最后在 $t_{\text{evict}} = 9\text{ s}$ 被淘汰出空闲队列并上报这一条事件：

| 被抽中 KV 块的生命周期指标（教学示意） | 算式 | 数值结果 |
| --- | --- | --- |
| 总保留时长（Lifetime） | $t_{\text{evict}} - t_0 = 9 - 0$ | **9 秒** |
| 淘汰前空闲时长（Idle） | $t_{\text{evict}} - t_2 = 9 - 5$ | **4 秒** |
| 两次已记录命中的复用间隔（Interval） | $t_2 - t_1 = 5 - 2$ | **3 秒** |

把三种 Prometheus 指标形态与这条 `0 → 2 → 5 → 9 秒` 的块生命周期合在一张图里，所有读图避坑点一目了然：

```wiki-diagram
file: inference-performance-analysis-fig-metrics-lifecycle
```

注意两条容易误判的边界：第一，**还在缓存里没有被淘汰的块不会上报事件**，所以面板暂时没有新样本绝不代表所有块的保留时间都是 `0`；第二，每个被抽中的块最多只保存最近 `4` 次命中时刻（最多报告 `3` 个复用间隔），且一旦重置前缀缓存，尚未淘汰上报的在途记录会被一并清空（块的释放与复用机制见[块的释放与回收](vllm-kv-block-allocation.md)）。

### 从整体分布追到一条请求

监控曲线只能告诉你“下午三点排队突然飙高”，却说不出是哪条请求惹的祸。**OpenTelemetry（分布式追踪标准）**用带起止时间戳的 **span（单次操作追踪跨度）**记录单条请求的执行旅程，再通过 **OTLP（OpenTelemetry 传输协议）**发给追踪后端。它在请求结束时生成 `llm_request` span，挂上请求编号、输入输出词数和排队/预填充/解码分段时长，帮你从宏观毛刺一键落到具体请求。

但要认清边界：`llm_request` span 记录的是框架层请求统计，**不是逐个 NPU 算子核函数的耗时**——要看芯片里到底在算、在搬还是在等，仍需回到前面的 `torch_npu.profiler` / `msprof` + `request / step / rank` 对齐。另外，只有调用方在 HTTP 请求头里透传 Trace 上下文，才能把客户端、业务网关和 vLLM 引擎的 span 串成一条完整链条；单靠服务端开启上报，不会自动补出网关和客户端的耗时。

## 哪些因素会改变算术强度估计

前面用 BF16 `4096 × 4096` 稠密矩阵乘讲透了算术强度与四象限归因；但在 `v0.34.0` 生产部署（例如 `Qwen3-30B-A3B` W8A8 混合专家模型开启图模式与投机解码）里，估算前还要额外修正三处现实边界：

1. **低比特量化不是简单“字节减半”**：W8A8 把权重和激活压成 8 位整数后，主矩阵从 HBM 搬运的字节数确实减半，但同时会引入缩放因子（scale/offset）读取以及动态量化、反量化算子开销；不同层哪些量化、哪些留浮点必须按[量化总览](quantization.md)逐层核对。
2. **MoE 专家触达行数不等于整批总 token 数**：混合专家模型每个 token 只激活少数几个专家，整批虽然塞进了 `512` 个 token，单个冷门专家实际只分到几个 token（瞬间跌回访存受限），而热门专家所在卡则可能严重超时变成拖慢全组的慢卡。请求分流与专家负载是两层独立问题，分别查[DP 请求路由](dp-request-routing.md)与[专家负载均衡 EPLB](eplb.md)。
3. **静态图补齐与多词投机验证要分开统计**：昇腾图模式（ACLGraph）为了命中预捕获档位会把输入向上补齐空行，多词元预测（MTP）每步会同时送验多个候选 token。分析时必须分开记录**真实有效 token 数、补齐后执行尺寸、本步送验候选数与实际接受数**；此外单步只算 `1` 个位置也未必是 Decode（例如 PD 分离交接时的单 token 提示词块），须结合提示词进度判别阶段。关于跨 DP 组对齐、7 档整图选档与异构双机实录，可回看[多请求协同](concurrent-requests.md)与[GLM 昇腾执行层分册](glm-5-3-flash-ascend-runtime.md)。

## 采集与监控开箱配方

### 1. 设备算子与多轨时间轴采集（`torch_npu.profiler` / `msprof` / `msserviceprofiler`）

先按定位目标选工具：查设备算子、片上流水线占比与 CPU/NPU 气泡用内置 Ascend PyTorch Profiler（`torch_npu.profiler`）；单算子底层微秒体检用 CANN 自带的 `msprof op`；补齐服务框架请求/批次/KV 缓存关联用 `msserviceprofiler`。在 `v0.34.0` 下，直接用下面这条单命令起服（关闭 `torch_profiler_with_stack` 压低采集扰动；旧环境变量 `VLLM_TORCH_PROFILER_DIR` 已移除，须用 `--profiler-config`）：

```bash
vllm serve Qwen/Qwen3-8B \
  --tensor-parallel-size 2 \
  --profiler-config '{"profiler":"torch","torch_profiler_dir":"/data/profile","torch_profiler_with_stack":false}'
```

服务稳定后按短窗口触发启停（地址与端口替换为实际实例；PD 分离须分别请求 P 与 D 各自端口并配置不同目录，停止后核对每个 rank 产物完整；MRV2 的 `NPUWorker.profile` 接收 `profiler_kwargs`，也支持在 `/start_profile` 请求体中传 `delay_iterations` 与 `max_iterations` 精确控步，详见文末「对照源码 · [版本差异](#版本差异)」）：

```bash
curl -X POST http://127.0.0.1:8000/start_profile
curl -X POST http://127.0.0.1:8000/stop_profile
```

随后对生成的 `*ascend_pt` 目录调用 `torch_npu.profiler.profiler.analyse("<dir>")` 解析，在 `ASCEND_PROFILER_OUTPUT/` 下得到 `trace_view.json`（拖入 **MindStudio Insight** 查看五轨时间轴与气泡）、`kernel_details.csv`、`operator_details.csv`、`op_statistic.csv` 与 `step_trace_time.csv`。若需服务框架函数事件，安装配套 `msserviceprofiler` 后设置 `SERVICE_PROF_CONFIG_PATH`（自定义符号用 `PROFILING_SYMBOLS_PATH`，改符号表须重启，运行中改配置 `enable` 为 `1` 即开采），结束后执行 `msserviceprofiler parse --input-path=/path/to/run --output-path=/path/to/output` 查看 `request.csv`、`batch.csv`、`kvcache.csv` 与 `chrome_tracing.json`（缺域或符号不匹配会丢记录，切勿把空白当设备停工）。

### 2. 在线六项日志与统计开关

以下六项均为启动配置而非请求 JSON 字段（请求正文与 Uvicorn 设置另见[API Server 入口](api-server-entry.md#接口协议与前端吞吐核对)）：

| 入口 | 默认值 | 生效范围与关键边界 |
| --- | --- | --- |
| `VLLM_LOGGING_LEVEL`（环境变量） | `INFO`（转大写） | 控制默认 vLLM logger/handler 级别（`DEBUG` / `INFO` / `WARNING` / `ERROR` / `CRITICAL`），不管 CANN/HCCL 日志 |
| `VLLM_CONFIGURE_LOGGING`（环境变量） | `1`（`int` 转 `bool`） | `0` 表示由宿主自行配置日志，不是静音；与 `VLLM_LOGGING_CONFIG_PATH` 同时设会抛 `RuntimeError` |
| `VLLM_LOGGING_CONFIG_PATH`（环境变量） | `None` | Python `logging.dictConfig` JSON 路径，存在时完整替换默认配置，此时 `VLLM_LOGGING_LEVEL` 不再覆盖文件内级别 |
| `--disable-log-stats` / `disable_log_stats` | 在线 `false`；离线 `LLM` 为 `true` | 关闭默认引擎统计路径；无自定义插件时会连带停掉默认 Prometheus 引擎统计管理器 |
| `VLLM_LOG_STATS_INTERVAL`（环境变量） | `10.0` 秒 | 周期打印间隔（`float`，须为有限正数，非正数回退 `10.0` 秒），不控制 Prometheus 抓取周期 |
| `--aggregate-engine-logging` | `false` | `false` 按所管 `EngineCore` 分开打印；`true` 合并显示（请求数相加、KV 占用算术平均），不改变路由与 Prometheus 标签 |

### 3. 离线 `LLM.get_metrics()` 快照

必须在创建离线 `LLM` 时传入 `disable_log_stats=False`，待本轮 `generate()` 返回后从当前进程 Prometheus 注册表取快照并自行计算两次差分与时间窗：

```python
snapshot = llm.get_metrics()
for metric in snapshot:
    print(metric)  # 按类型读取 Gauge/Counter 的 value、Histogram 的 sum/count/buckets 或 Vector 的 values
```

### 4. Prometheus `/metrics` 常用指标与 PromQL 查询

跨实例合并直方图时，先检查各实例的桶上界是否一致。`custom_histogram_buckets` 可按指标族替换默认上界，数值必须为有限、严格递增的正数。每多设一个桶，每组标签就会多一条时间序列。

先用 `curl http://127.0.0.1:8000/metrics` 核对实际 `HELP`、`TYPE` 与标签（默认抓取配置与 Grafana 模板见官方文档；注意示例里 `scrape_interval=5s` 非 vLLM 打印间隔，且官方模板部分面板直接对 `sum` 求 `rate`，不能误读为请求均值）：

| 指标名（省略 `vllm:` 前缀） | 类型与单位 | 读数边界 |
| --- | --- | --- |
| `num_requests_running` / `num_requests_waiting` | Gauge，请求数 | `waiting` 含容量与暂缓等待，按 `engine` 分看 |
| `kv_cache_usage_perc` | Gauge，`0–1` 比例 | 非空闲 KV 块池占比，不是整卡显存使用率 |
| `prompt_tokens_total` / `generation_tokens_total` | Counter，token | `prompt` 含缓存命中部分，分来源另见 `prompt_tokens_by_source_total` |
| `prefix_cache_queries_total` / `prefix_cache_hits_total` | Counter，token | 本地普通查询与命中，先分别求窗口增量再相除 |
| `request_success_total` | Counter，请求数 | 带 `finished_reason`（`stop`/`length`/`abort`/`error`/`repetition`），不可直接求和当业务成功率 |
| `time_to_first_token_seconds` / `inter_token_latency_seconds` | Histogram，秒 | 引擎内部首输出与后续输出间隔（早于反分词与网络回传） |
| `request_queue_time_seconds` / `request_prefill_time_seconds` / `request_decode_time_seconds` | Histogram，秒 | 请求结束时观测，按首次调度与首末输出单调时钟分段 |
| `request_time_per_output_token_seconds` / `iteration_tokens_total` | Histogram，秒 / token | 前者单词输出记 `0`；后者虽含 `total` 仍为单步分布且不含静态图补齐空行 |

```promql
# 按实例与引擎分别计算每秒生成 token 吞吐
sum by (instance, model_name, engine) (rate(vllm:generation_tokens_total{job="vllm"}[5m]))

# 已结束请求的平均首次排队秒数（须用 sum 速率除以 count 速率，无样本时保留 NaN）
sum by (instance, model_name, engine) (rate(vllm:request_queue_time_seconds_sum{job="vllm"}[5m]))
/ sum by (instance, model_name, engine) (rate(vllm:request_queue_time_seconds_count{job="vllm"}[5m]))

# 各引擎内部 TTFT 的 P95（必须保留 le 桶上界标签；跨实例合并须确保桶边界一致）
histogram_quantile(0.95, sum by (instance, model_name, engine, le) (rate(vllm:time_to_first_token_seconds_bucket{job="vllm"}[5m])))
```

多 API Server 启动时通过 `PROMETHEUS_MULTIPROC_DIR` 聚合多前端统计（与 TP/EP 卡数无关）；若自行指定该目录，须在下次启动前清空，并避免多个前端暴露同一聚合目录时重复累加。

### 5. KV 块保留时间抽样与 OpenTelemetry 请求追踪

以下选项均要求保持默认统计开启（不可配 `--disable-log-stats`）；OTLP 默认协议为 `grpc`（`4317`），切 HTTP 须显式设 `http/protobuf`（`4318`），仅设 `--collect-detailed-traces` 而漏配 `--otlp-traces-endpoint` 会触发启动校验报错（基础请求 span 不覆盖 NPU 逐算子耗时）：

```bash
export OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/protobuf
vllm serve Qwen/Qwen3-8B \
  --kv-cache-metrics \
  --kv-cache-metrics-sample 0.01 \
  --otlp-traces-endpoint http://127.0.0.1:4318/v1/traces
```

## 怎样验证瓶颈判断

| 现场常见误解或踩坑现象 | 真实根因与代码边界 | 正确排查与处置动作 |
| --- | --- | --- |
| **“单卡利用率很高，说明已经逼近极限”** | 利用率只反映忙碌表象，可能大量消耗在等数据、静态图补齐空行或整池非连续拷贝上 | 用 `torch_npu.profiler` 对照 `aic_mac_ratio`、`aic_mte2_ratio` 与算子明细，拆分有效算力与无效搬运 |
| **“显存还剩一半，肯定不是内存瓶颈”** | 显存容量回答“放不放得下”，HBM 带宽回答“搬得够不够快”，二者独立 | 小批 Decode 核查算术强度、有效并发宽度、历史 KV 长度与量化位宽 |
| **“通信区间很长，该换更快的网卡”** | 多卡集合通信里包含早到卡干等迟到卡（Straggler）的时间，并非一定是网络慢 | 在 MindStudio Insight 对比全部 rank 进入通信的到达时刻，先排除 DP 偏斜、MoE 热点或 CPU 抖动 |
| **“某个核心算子提速一倍，服务就会快一倍”** | 只有落在关键路径上的阶段才会直接缩短端到端等待，且原瓶颈消除后常出现新瓶颈 | 先在时间轴确认该算子占关键路径的比例，改完后必须关掉采集做同口径压测验收 |
| **调 `/start_profile` 返回 `404 Not Found`** | 启动服务时未配置非空的 `--profiler-config`（旧环境变量 `VLLM_TORCH_PROFILER_DIR` 已移除），路由根本未注册 | 启动命令补齐 `--profiler-config`，确认与 `additional_config.msmonitor_use_daemon` 不同时开启 |
| **开启 `torch_profiler_with_stack=true` 后延迟畸高** | 昇腾 `TorchNPUProfilerWrapper` 将该选项映射为 `with_modules`（显式关闭 `with_stack`），仍会带来明显采集开销 | 日常定位保持 `"torch_profiler_with_stack": false`，且正式基准测试前务必彻底关闭采集 |
| **PD 分离集群只向代理发了一次 `/start_profile`** | 普通 PD 负载均衡代理不会转发剖析端点（仅 EPD layerwise 示例代理支持广播） | 在 Prefill 与 Decode 实例各自配置独立输出目录，分别直连两端的 HTTP 端口启停采集并对齐时钟 |
| **为了清日志噪声加了 `--disable-log-stats`，结果 Prometheus 引擎指标全停更** | 无自定义统计插件时，`disable_log_stats=true` 会跳过构造 `StatLoggerManager`，连带停掉默认 Prometheus 引擎收集器；且开启 OTLP 请求 span 时会在输出统计断言处失败 | 想降日志噪声请调 `VLLM_LOGGING_LEVEL` 或拉长 `VLLM_LOG_STATS_INTERVAL`，不要滥用 `--disable-log-stats` |
| **离线调用 `llm.get_metrics()` 报 `AssertionError: Stat logging disabled`** | 离线 `LLM` 省略参数时默认将 `disable_log_stats` 设为 `true` | 必须在构造 `LLM(..., disable_log_stats=False)` 时显式开启，仅调高日志级别无效 |
| **同时设 `VLLM_CONFIGURE_LOGGING=0` 与 `VLLM_LOGGING_CONFIG_PATH` 启动报错** | 两者语义矛盾，日志初始化直接抛出 `RuntimeError`；环境布尔值须填 `0`/`1`，非正间隔回退 `10s` | 宿主管日志时只设 `VLLM_CONFIGURE_LOGGING=0` 并取消配置文件路径；JSON 自定义时以文件内级别为准 |
| **`--kv-cache-metrics-sample 0` 启动校验失败，或高抽样拖慢服务** | 抽样率硬校验为 `(0, 1]` 区间，停用应关闭整个 `--kv-cache-metrics`；过高抽样与 `DEBUG` 日志会加重主机负担 | 保持默认 `0.01`（1% 分配抽样），切勿为每条请求创建长期 Prometheus 标签（请求 ID 留给 OTLP span） |
| **多 API Server 重启后 `/metrics` 计数混入脏数据，或合并日志掩盖单组拥塞** | 多前端依赖 `PROMETHEUS_MULTIPROC_DIR` 聚合；`--aggregate-engine-logging` 会把多引擎 KV 占用做算术平均（如 `80%` 与 `20%` 均成 `50%`），且多 API Server 会禁用默认周期文字统计 | 自指定多进程目录须在重启前清空，避免重复抓取同一聚合副本；查 DP 倾斜优先看分 `engine` 指标 |

## 对照源码

### 源码位置

MRV2 的设备时间线、服务端指标与历史实测各有自己的时钟。对照前先按请求、步号和 rank 对齐。

- **Roofline 模型、服务剖析文档与 910B3 真机快照**：Roofline 算力/带宽上限模型见 Berkeley Lab 原作者说明[S1]；昇腾服务剖析与 `msserviceprofiler` 流程见官方剖析指南[S2]；Prometheus / OTLP 指标接口与默认抓取模板见官方指标文档[S3]、直方图聚合实践[S4]与多进程目录规范[S5]；`Ascend 910B3` 在 `v0.34.0` + `CANN 9.3.0` 下的单卡 `MatMulV3`（`256.43 µs`，`cube_utilization 97.16%`）、`TP=4` `MatMulV3`（`70.50 µs`）加零重叠 `hcom_allReduce_`（`2,674.26 / 864.88 µs`）以及 `04_full_graph_kv_slice` 三档设备时间线（`Eager` `72` 次小切分 `190.68 µs`，`FULL` 与 `FULL_AND_PIECEWISE` 下 `aclnnContiguous_Slice = 0`）见现役实测快照[M17]，早期 `CANN 9.1.0` Eager 整池拷贝历史教学标本（每步 `46.16 ms` / `62.220%`）见历史归档快照[M6]。
- **批次队列与昇腾剖析器（`v0.34.0`）**：`EngineCore.step_with_batch_queue` 异步批次队列提前返回路径见 `core.py`[C7]；昇腾 `NPUWorker.profile` 惰性初始化与 `TorchNPUProfilerWrapper`（`ProfilerLevel.Level1`、`AiCMetrics.PipeUtilization`，将 `torch_profiler_with_stack` 映射为 `with_modules` 而 `with_stack` 显式置 `False`，并与 `msmonitor_use_daemon` 互斥校验）见 `worker.py`[C8] 与 `torch_npu_profiler.py`[C9]；`/start_profile` / `/stop_profile` 端点条件注册见 `api_router.py`[C10]。
- **日志开关、监控直方图、KV 块生命周期与离线快照**：日志与统计环境变量定义见 `envs.py`[C11] 与 `logger.py`[C12]；Prometheus 指标记录与标签定义见 `loggers.py`[C13]；被抽中 KV 块的 `BlockMetricsState`（`deque(maxlen=4)`、淘汰时发布 `Lifetime / Idle / ReuseGaps`）与 `KVCacheMetricsCollector` 实现见 `kv_cache_metrics.py`[C14]；KV 抽样率 `(0, 1]` 与 OTLP 配置校验见 `observability.py`[C15]；离线 `LLM.get_metrics()` 快照入口见 `llm.py`[C16]。
- **口径与待核边界**：文中 `4096×4096` 矩阵、教学芯片 `100 TFLOP/s` 与 `1 TB/s`、`0–6 ms / 3–8 ms` 重叠、Rank 0/1 `450/600/620 ms`、Counter `100→140` 与 KV 块 `0→2→5→9 s` 为教学假设[A]，对应算术强度、时间下界与生命周期时长为静态推导[D]；四象限归因流程与可证伪实验表为本站教学编排，且 `torch_npu.profiler`/`msprof`/`msserviceprofiler` 自身采集开销占比目前暂无本站 `Ascend 910B3` 独立拆测[I]。
