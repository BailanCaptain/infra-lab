---
id: inference-performance-troubleshooting
title: 性能排障：找到等待以后，怎样选优化办法
type: concept
origin: gap
legacyAnchors:
  放到-glm-双机单个参数会牵动哪些路径: 已经安排，但每一步都很长：先看这一批做了什么
  常见误解: 调优对照实验与剖析采集核对
  生产边界与防坑速查表: 调优对照实验与剖析采集核对
summary: 从排队、长执行步、主机空隙、缓存抢占风暴、多卡掉队与返回等待六条证据路径定位推理变慢的真实根因，对齐首响与词间尺子，并给出昇腾现场取证命令与单变量对照优化法。
aliases:
  - 推理性能优化
  - 首字慢
  - 吞吐低
  - 长尾延迟
  - 并发高变慢
  - 主机瓶颈
  - KV 抢占
  - 抢占风暴
  - 通信瓶颈
  - HCCL 慢卡
  - NUMA 绕路
  - 负载偏斜
  - 性能优化排查
  - 推理调优
  - 并行策略选择
  - 图优化
  - 图回退
  - 没有提速
  - 单位卡产出
  - 性能瓶颈排查
  - 延迟优化
  - 吞吐调优
  - VLLM_LOGGING_LEVEL=DEBUG
  - log_memory_stats
chapters:
  - '08'
order: 5
sources:
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L561-L625'
  - 'vllm@ced6857a:vllm/v1/core/sched/scheduler.py#L1477-L1515'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L3328-L3410'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L498-L666'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L762-L782'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L1230-L1255'
  - 'vllm-ascend@c09d3e20:vllm_ascend/cpu_binding.py#L268-L670'
  - 'vllm@ced6857a:docs/configuration/optimization.md#L49-L71'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/performance_and_debug/service_profiling_guide.md#L1-L240'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L260-L292'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L950'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L952-L1462'
relations:
  - to: inference-performance-walkthrough
    kind: builds-on
    note: 先看 D/N 中途停顿的完整取证故事，本页按六条现场证据路径分流选优化实验
  - to: inference-benchmarking
    kind: builds-on
    note: 保持发压方式、指标口径、失败统计与冷暖状态可比较，用达标吞吐 Goodput 验收
  - to: inference-performance-analysis
    kind: builds-on
    note: 用算力访存模型与关键路径判断局部提速能否缩短用户真实等待
  - to: inference-troubleshooting
    kind: builds-on
    note: 同时出现异常退出、显存溢出或输出异常时返回总分诊台先止损
  - to: tensor-parallel
    kind: builds-on
    note: 比较并行方案时核对矩阵切分与新增集合通信，警惕小并发下的负扩展
  - to: data-parallel
    kind: builds-on
    note: 排查多组排队偏斜与单位卡产出时，核对请求分组路由与跨组同步约束
  - to: expert-parallel
    kind: builds-on
    note: 核对 MoE 专家落卡、热点偏斜与跨组陪跑对单步宽度的牵动
verified:
  - releases/v0.30.0
evidence: C
contradicts: []
updated: '2026-12-06'
---

做性能优化，最怕还没看清时间花在哪就顺手改三个参数。真正有效的方法只有两步：先把最长的那段等待钉在时间轴上，再用一次只动一个变量的对照实验把收益与代价一起算清。

开始前先把边界切清：**本页只处理“服务能正常跑通、输出正确，但首字慢、吞吐低或长尾抖动”的性能问题**。若现场伴随启动失败、进程被强杀、显存溢出、通信超时或输出乱码，请先回[推理排障总入口](inference-troubleshooting.md)止损；指标数学定义与压测发压口径见[推理测量](inference-benchmarking.md)。第一次排查建议先读[贯穿样例：为什么回答到一半会停顿](inference-performance-walkthrough.md)；手里已有现场日志可直接粘贴进[报错与排障工作台](#/tools?tab=troubleshoot)，怀疑参数冲突或退市键拖慢服务则先过一遍[配置体检器](#/tools?tab=doctor)。

## 同样是慢，为什么不先找一个参数调大

想象餐厅出菜慢的三种截然不同的原因：第一桌在门口排了半小时队才落座；第二桌一进门就点单，但后厨正在炖一锅大菜耗时二十分钟；第三桌菜早就出锅了，却一直晾在传菜口没人端。推理服务变慢同样如此——请求甲堵在**等调度**队列里，请求乙耗在**芯片执行**上，请求丙算完了却卡在**返回路上**。没分清最长的是哪一段就去改计算参数，就像后厨拼命换猛火灶，却救不了门口排队或传菜口堵车。

先统一四个马上用到的核心词：模型把文本切成 **token（词元）** 来算；一次性读完提示词并吐出第 1 个输出词的阶段叫 **Prefill（预填充）**；随后借助历史缓存每轮再吐一个新词叫 **Decode（逐词解码）**；调度器每挑出一批请求送上计算卡跑完一轮叫“一步”。开启 **Chunked Prefill（分块预填充）** 时，调度器会把长提示词拆成几截分步算，避免一口气霸占芯片把同批正在吐字的请求卡死。

动手查“慢在哪一段”前，先对齐业界不能混用的六把时间尺子（完整时钟边界见[敲下回车之后](request-journey.md#第一程敲下回车到首字上屏ttfb--ttft--ttfc--ttfa-各量哪一段)）：

| 业界指标 | 量的是哪一段（起点 → 终点） | 排障时最容易踩的口径坑 |
| --- | --- | --- |
| **`TTFB`**（首字节时延） | 客户端发出 HTTP 请求 → 收到 HTTP 响应首字节 | 最先到达的通常是响应头，此时预填充可能仍未完成 |
| **推理引擎内部 `TTFT`**（`vllm:time_to_first_token_seconds`） | 请求进入 `API Server` 开始渲染 → 前端收到含首词的结果批次时取时，随后拆批记账 | 覆盖模板分词、首次排队与芯片 Prefill 产出第 1 个输出 token；**早于反分词、流式打包与网络回传**，不含外部网关往返 |
| **压测客户端 `TTFT`**（`vllm bench serve` / `AISBench`） | 压测端发出请求 → 收到首个有效输出流式片段 | 在引擎内部 `TTFT` 之上叠加内网收发与前端流式组装耗时 |
| **`TTFC` / `TTFVT`**（首可见字符时延） | 用户敲回车 → 屏幕真正渲染出第 1 个非空可见字符 | 跳过仅声明 `role` 的空首帧、等齐多字节汉字，并叠加公网网关与前端渲染耗时 |
| **`TTFA`**（首答案时延） | 用户敲回车 → 屏幕出现正式回答第 1 个正文词 | 带 `<think>...</think>` 的思考模型即便 `TTFT` 和 `TTFC` 很快停表，用户看到正文答案仍要等思考结束 |
| **`ITL`**（词间间隔）与 **`TPOT`**（每输出词均耗） | `ITL` 量相邻输出 token 间隔；`TPOT` 将首词后耗时平摊给后续每词 | `ITL` 专抓吐字中途卡顿毛刺；**只看平均 `TPOT` 会把单次几百毫秒长停顿悄悄摊平** |

下面把三种慢请求并排切开——先对齐尺子锁定最长那一段，再决定往哪条分支伸手：

```wiki-diagram
file: inference-performance-choice
```

## 先给这次实验写一个能被推翻的判断

在[贯穿样例](inference-performance-walkthrough.md#怎样验证是长提示词拖慢了回答)中，长输入插队会拉长设备单步耗时。但若一遇到“首字慢”就条件反射缩小单步预算，往往会白忙一场。先看一组最直观的单请求耗时分解：

假设某请求 `0 ms` 进门，在队列里干等了 **`800 ms`** 才排上号，芯片计算只花 **`50 ms`**，结果返回花 **`10 ms`**（同类请求低负载时也只算 `50 ms`）。按排队、计算、返回三段串行无重叠的教学示意，哪怕花大力气把算子速度翻倍、把计算从 `50 ms` 压到 `25 ms`，单请求端到端等待也只省下 `25 ms`：

$$T_{\text{原}} = 800 + 50 + 10 = 860\text{ ms}, \qquad T_{\text{算减半}} = 800 + 25 + 10 = 835\text{ ms}, \qquad \Delta T = 860 - 835 = 25\text{ ms}$$

| 阶段拆分（单请求排队主导 · 教学示意） | 当前基线 | 仅把计算速度翻倍 | 固定其余等待时节省 |
| --- | --- | --- | --- |
| 排队 + 计算 + 返回 | $800 + 50 + 10$ | $800 + 25 + 10$ | — |
| 端到端等待 | **860 ms** | **835 ms** | **25 ms** |

在线上持续涌入流量时，算得更快也会加快清队速度，所以 `25 ms` 不是稳态收益上限；这组推导提醒的是：**只要排队占了九成，光盯着算子就抓不住主矛盾**。

用一次实验即可坐实“排队主导”：保持请求集合与配置不动，只调低发压到达率。如果排队骤降到 `100 ms` 而计算仍是 `50 ms`，就坐实了拥堵在进场前。切记：**降压变快只是定位手段，绝不能冒充“同负载下变快了”**。若总算力有富余、偏偏某一组天天排长队，说明问题不在总卡数不够，而是路由把长提示词偏斜地塞给了同一组。

整套排查沿着请求的六站接力顺次取证，其中 **Scheduler（调度器）** 决定每步算谁，**ModelRunner（模型运行器）** 在主机侧整备输入并下发，**Worker（计算卡守护进程）** 管住每张 NPU 的显存与执行，**抢占（Preemption）** 则是显存块耗尽时暂停在跑请求、回收显存稍后重算的保护机制。下方六阶段锚定图就是现场分诊总地图：

```wiki-diagram
file: inference-performance-troubleshooting-fig-funnel
```

## 请求还没轮到计算：先分到达过多和分配不均

**常见症状**：用户普遍反映首字很慢，服务监控里设备单步耗时并不离谱，刺眼的是 `vllm:request_queue_time_seconds`（首次入队到首次调度的等待时间）占了大头。

**根因分流与区分实验**：队排得长背后有三种不同真相——总请求量持续超过集群上限、短时流量尖峰挤爆队列，或多组部署下的**路由偏斜**。在多实例或 **DP（数据并行）** 架构里，光看“每组请求条数差不多”很容易误判：若 A 组收到的都是万字长文、B 组都是短问，A 组队列会迅速垒高而 B 组很悠闲。留存计划/实际到达率、输入输出长度、活跃并发与逐组队列长度，做一次降到达率对照：
- 降压后全组排队一起消退、首字恢复，说明卡在入口容量压力；
- 降压后或常规负载下，总资源仍有富余却只有某一组长期积压，立刻转向[DP 请求路由](dp-request-routing.md)与[负载调度](balance-scheduling.md)查长短请求分配规则。

**怎么修与必检代价**：按业务红线做入口限流、调优长短路由、按负荷权衡批预算或扩容加卡。守住两条纪律：降压变快只能证明根因，最终必须回原流量下验收；盲目扩卡会改变通信拓扑和权重切分，动手前先回[张量并行](tensor-parallel.md)与[部署容量测算台](#/tools?tab=calculator)核算清楚。

## 已经安排，但每一步都很长：先看这一批做了什么

**常见症状**：请求没在队列里干等，但每一步在 NPU 上跑得格外久，或者正在流畅吐字的旧请求被插进来的长提示词卡住。

**根因与蝴蝶效应**：每轮实际算多久，取决于同批塞进了多少 Prefill/Decode 有效词元、补齐后的批宽度，以及在跑请求已攒了多长历史上下文（注意力层需要把前文键值全读一遍，访存开销见[attention 成本](attention-cost.md)）。更隐蔽的是，**单步预算（`--max-num-batched-tokens`）一旦越过门槛会引发连锁反应**：批宽度拉大不仅增加算量，还可能把命中静态图的步骤推回逐算子执行，甚至改变 MoE 专家通信选路。

**区分实验与调优边界**：固定输入与到达时间表，只调单步预算，确认调度日志里长提示词是否真被切成了更多步、单步耗时是否下降。开启 Chunked Prefill 时，上游优化文档给出的经典取舍是：**预算调小（如 `2048`）减少同轮预填充对解码的干扰，利好 `ITL`；预算调大让单步多算提示词，利好 `TTFT`**。但切忌生搬硬套：上游提到的“追求极高吞吐可试 `> 8192`”面向**大显存 GPU 跑较小模型**，不能直接当成多机昇腾 NPU 的推荐值（流水线并行动态分块另见 `v0.30.0` 的 [`profiling_chunk_config`](../params/profiling-chunk-config.md)，`main` 已移除）。同样，**量化**会改变位宽与算子路径，必须同步验收精度（见[量化总览](quantization.md)）；**投机解码**（如 **MTP 多词元预测**）是否提速取决于猜中率与验证开销，猜得越多不等于吐得越快（见[投机解码](speculative-decoding.md)）。

**真机反直觉负扩展提醒**：没看时间线前别靠“多加卡”赌提速。在 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md) 中，固定 `u = 0.85` 将 `Qwen3-8B` 从单卡（`TP=1`）扩到八卡（`TP=8`），单并发 `c = 1` 的 `TPOT` 反从 **`78.54 ms` 升至 `94.42 ms`**，`c = 16` 并发吞吐从 **`195.28` 降至 `160.38 tok/s`**（单卡本地 KV 容量变大叠加非连续整池切分候选与行并行 `AllReduce` 通信开销）；`Qwen3-30B-A3B` 在 `4P4D` 叠加 `--enforce-eager`、关前缀缓存及不同最大长度/显存比例下，`c = 1` 的 `TPOT` 较四卡混部图模式飙升至 **`3.952×`**（`77.90 → 307.83 ms`，多变量同时变化，不能单独归因于拆池本身）。

## 设备两段工作之间空着：它在等主机还是等依赖

**常见症状**：打开芯片时间线（`trace_view.json`），单个算子本身跑得飞快，可算子之间夹着密密麻麻的空白缝隙（“芯片气泡”），算力利用率拉不上去。

**按顺序排查四个常见真凶**（时间线因果判定见[关键路径分析](inference-performance-analysis.md#时间线怎样告诉你应该先优化哪一段)与[昇腾运行时与调优](ascend-runtime-and-tuning.md)）：

1. **主机喂活跟不上与 `DEBUG` 热路径拖累**：NPU 算完手头任务后，主机 Python 还在拼输入张量、等锁或逐条下发，芯片只能干等。对比主机输入准备（`_prepare_inputs`）完成时刻与设备开跑时刻即可坐实；首选对策是开启[异步调度](async-scheduling.md)并检查邻近进程抢 CPU。同时严查是否忘关 `VLLM_LOGGING_LEVEL=DEBUG`：`NPUWorker.execute_model` 每步都会调用 `log_memory_stats()` 读取设备显存并在 `DEBUG` 级别打印，在 `910B3` `TP=8 c=1` 单样本对照中直接把 `TTFT` 从 `139.07 ms` 拖到 `193.98 ms`（`+39.48%`）。
2. **跨 NUMA 节点绕路**：多路服务器的 CPU 与内存分为多个 **NUMA** 分区，每张 NPU 只就近挂在一路总线上。若 Worker 进程漂移到远端 CPU 或内存落在跨路节点，输入整理和拷贝就会在时间线上拖出锯齿状微停顿。核对[CPU 绑核](cpu-binding.md)是否锁在亲和核并完成 `migratepages` 迁页——注意容器核数不足或缺少亲和拓扑时，绑核会打印警告并回退全局切片（`global-slice`），服务能启动不代表绑核生效。
3. **静态图回退（Graph Fallback）与重编译**：昇腾 **ACLGraph** 把固定尺寸的算子序列提前录成静态图，解码时 CPU 一键回放即可抹平下发气泡（见[图模式分层](graph-mode-layer.md)、[ACLGraph](acl-graph.md) 与 [NPUGraph-ex](npugraph-ex.md)）。一旦批里混入未算完的 Prefill、批宽越过已录档位、多组并行里隔壁 DP 组退回逐算子（`eager`）拖低全员，或动态形状反复触发重编译，气泡立刻卷土重来。特别注意：**不能只数本步 token 数就断定是纯 Decode**——混合架构或上下文并行下，提示词尾块宽度可能恰好与投机解码批相同，因此 `v0.30.0` 判定 `uniform_decode` 时会先核验全部请求的提示词是否已算完，再经图分派与跨 DP 协调拍板。
4. **真正在等设备前序依赖，或把冷启动耗时错当稳态卡顿**：若主机早在芯片空闲前就完成了入队，芯片却未开跑，请翻看时间线的跨流同步与集合通信依赖——此时折腾 CPU 绑核完全不对症。此外别把一次性冷启动抖动混进稳态排查：`910B3` 实测八进程无 `.pyc` 并发导入耗 `24.311s`（预编译后降至 `12.598s`），首次 `npu_format_cast(NZ)` 懒加载耗 `7.1618s`（二次仅 `0.0007s`），均只发生在启动或首步预热期。老脚本残留的 `weight_prefetch_config`、`multistream_overlap_gate`、`enable_async_exponential` 等退市键会在 `v0.30.0+` 触发严格拒收，动手前先过一遍[配置体检器](#/tools?tab=doctor)与[v0.30 升级基线](v030-release-baseline.md)。

## 缓存紧张，暂停和重算越来越多

**常见症状**：并发略涨后空闲显存块见底，`vllm:request_num_preemptions`（抢占次数）持续攀升，吐字中途卡住数秒，总吞吐断崖跌落。

**什么是“抢占风暴（Preemption Storm）”**：每条在跑请求都在共享池里租用 **KV cache** 物理块保存前文。高并发或超长对话耗尽空闲块后，调度器只能踢出后进请求：释放它的 KV 物理块与视觉编码缓存、把已算进度清零（`num_computed_tokens = 0`）并推回等待队列。待别人释放空间后，被踢请求重新上车重算前文；若新请求继续涌入，刚重算一半又被踢出，算力全消耗在反复重算上，形成抢占风暴。

**三处独立缓存别混着查**：① NPU 显存 KV 块池（见[显存探测](kv-cache-memory-profiling.md)）；② 宿主机内存锁页缓冲区（见[主机内存与大页](host-memory-and-hugepages.md)）；③ 多模态视觉特征缓存（见[多模态特征缓存](multimodal-encoder-cache.md)）。

**区分实验与止血办法**：固定模型和精度，先压低并发上限或限制长输入比例；只要抢占次数与重算迅速回落、时延恢复，即坐实缓存容量瓶颈。后续用[部署容量测算台](#/tools?tab=calculator)核算并发上限、最大长度、KV 量化或分级卸载（见[KV 分层卸载](kv-cache-layerwise-offload.md)）。切记：**拉高 `--gpu-memory-utilization` 不是免费午餐**，KV 池多吃一分显存就会挤占录图、通信缓冲和激活空间，拉满反而在冷启动录图期 OOM；若现场空闲块充裕且零抢占，应立刻回到前两节查单步或主机空隙。

## 多卡一起慢：先找最后到达的那张卡

**常见症状**：时间线上 **HCCL**（昇腾集合通信库）通信条异常拉长，或单卡流畅但扩到多卡/多机后总吞吐不升反降。

**HCCL 掉队慢卡（Straggler）的木桶效应**：多卡同步就像一群人约定“到齐再过河”。只要某张 **rank** 晚到 `50 ms`——无论因为宿主机降频、热点专家过载，还是 DP+EP 下隔壁组混进一条长提示词拉宽全员陪跑——早到的卡都只能在通信屏障前干等，画出长长的 HCCL 等待条。表面看像“全网通信慢”，真正拖后腿的常是最后到达的那张掉队卡。

**区分实验与真实通信耗时**：对比同一通信组、同一次同步里每张卡的设备抵达与完成时刻，同时记录各 DP 组有效词数和每个专家收到的 token 数。把最慢那张卡的前序负载压低后，若全员通信等待瞬间消失，就坐实了负载偏斜而非物理链路问题；若全员准时到齐而交换本身仍慢，再固定数据规模查物理互联（见[集合通信](collective-communication.md)与[关键路径](inference-performance-analysis.md)）。若同时伴随跨卡超时报错，直接用[报错与排障工作台](#/tools?tab=troubleshoot)查首错 Rank 3D 拓扑。

评估扩并行时必须核清“算量缩减 vs 通信新增”的真机开销：在 `910B3` 微基准中，四卡 `TP=4` 把单次 `MatMulV3` 从 `256.61 µs` 压到 `70.57 µs`（省约 `186 µs`），紧随其后的 `hcom_allReduce_` 却耗 `522.66 ~ 525.10 µs`（独立微基准下算通重叠 `0.0 µs`，线上重叠待实测）。同样在 `Qwen3-30B-A3B` 并发 `c <= 16` 实测里，从四卡 `TP=4 + EP=4` 扩到八卡 `DP=2 + TP=4 + EP=8`，单卡权重虽降 **`47.32%`**，八卡总吞吐却从 **`179.70` 跌到 `149.45 tok/s`**（跨 DP 同步、低并发分流与前缀命中下降共同叠加）。请求不均查[DP 请求路由](dp-request-routing.md)，热点专家查[EPLB](eplb.md)（移动专家本身有通信与显存代价，短时抖动勿频繁重排）。

## 设备算完了，客户端却还在等

**常见症状**：服务端监控和时间线显示 NPU 早已交出首词甚至全部 token，客户端却迟迟没字，或隔很久才成块蹦出一大段。

**沿返回链路逐站追查**：模型产出 token 编号后，还要经过**前端反分词 → SSE 流式打包 → 反向代理（如 Nginx/业务网关）转发 → 客户端渲染**四道关口。用同一条固定提示词与采样参数，做一次“直连推理端口 vs 过反向代理”对照：
- **直连流畅、过代理才卡顿**：大概率是代理开了响应缓冲或攒包刷盘，立刻检查 `proxy_buffering` 与连接保活；
- **直连也延迟**：查前端进程 CPU 竞争、流式合包策略，以及输出是否被停止词匹配、工具调用解析器或 UTF-8 多字节汉字拼装暂扣（机制见[流式输出](streaming-output.md)）；
- **勿把空首帧或思考段当故障**：仅带 `role` 的空首帧早到不等于首字上屏（核对 `TTFC`），思考模型仍在 `<think>` 段也不等于卡死（核对 `TTFA`）。

若缩小单步预算后芯片每步确实变短、客户端吐字间隔却纹丝不动，立刻停止调计算参数，转查返回链路（原始流复现方法见[推理排障总入口](inference-troubleshooting.md#把没反应变成能继续查的一条记录)）。

## 没有故障，怎样选择下一项优化

服务零报错且无明显卡顿时，同样按这条证据链做主动调优。先用下图记住两条铁律：① 排队占九成时，单提算力对单请求端到端帮助有限；② 单改一个参数常沿“批形状补齐 → 静态图回退 → 专家通信切路”触发连锁涟漪：

```wiki-diagram
file: inference-performance-troubleshooting-fig-tradeoffs
```

针对业务最关心的四类优化目标，每次只动一个旋钮，把右栏代价一起量出来：

| 优化目标 | 先量什么、怎样做对照实验 | 必须一起验收的代价 |
| --- | --- | --- |
| **提高吞吐** | 固定业务输入与发压节奏，逐档测并发上限与单步预算，确认有效输出与达标请求同步增长 | 首词时延 `TTFT`、词间间隔 `ITL`、失败请求数、显存峰值与输出正确性 |
| **压低长尾（P95 / P99）** | 按输入/输出长度分组，揪出最慢 5% 请求耗在哪一站，再隔离长短请求干扰 | 统计全部成功与失败结局，严禁靠超时丢弃慢请求制造虚假好数 |
| **节省显存** | 拆清权重、KV 缓存、静态图缓冲与激活四项开销，再做量化、限长或分层卸载实验 | 精度/任务质量波动、主机与芯片搬运耗时、重算次数与真实显存峰值 |
| **选择并行策略** | 固定模型与精度红线，对比每卡显存余量、单步关键路径、业务并发与单位卡产出 | 新增集合通信耗时、跨组同步拖宽、路由偏斜与单卡故障波及面 |

验收总指标必须盯紧 **Goodput（达标请求吞吐）**——每秒既成功完成又同时满足 `TTFT` 与 `ITL`/`TPOT` 红线的请求数（见[推理测量](inference-benchmarking.md)）。若裸吞吐涨了 20% 却让一半请求超红线、导致 Goodput 下跌，就不算有效优化。

## 昇腾现场取证配方：四条最小定位命令

做性能归因遵循铁律：**先无采集测基线 → 开短窗定位 → 关采集回目标配置复测验收**。需要关联 `request / step / rank` 全链路明细时可配合[贯穿样例的最小取证步骤](inference-performance-walkthrough.md#怎么开)。

### 1. 第一刀切分：拉取 `/metrics` 拆出排队、抢占与时延分布

```bash
curl -s http://127.0.0.1:8000/metrics | grep -E "request_queue_time_seconds|time_to_first_token_seconds|inter_token_latency_seconds|request_num_preemptions|kv_cache_usage_perc|num_requests_waiting"
```

- **为什么这样查**：3 秒即可把问题切进“排队主导 / 抢占风暴 / 单步或返回慢”三个大筐，零侵入且不影响稳态流水线。

### 2. 算子与时间线短窗采集：Ascend PyTorch Profiler

```bash
# 须在启动服务时显式带 --profiler-config（VLLM_TORCH_PROFILER_DIR 已弃用；漏配调用接口会报 404）
vllm serve /path/to/Qwen3-8B \
    --host 0.0.0.0 --port 8000 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
    --profiler-config '{"profiler": "torch", "torch_profiler_dir": "./vllm_profile", "torch_profiler_with_stack": false}'

# 稳态压测中开短窗采集数秒后立即停止（PD 分离下须直连 P 与 D 各自端口分别触发）
curl -X POST http://127.0.0.1:8000/start_profile
sleep 5
curl -X POST http://127.0.0.1:8000/stop_profile

# 离线解析生成的 *_ascend_pt 目录（输出 ASCEND_PROFILER_OUTPUT：trace_view.json、kernel_details.csv、step_trace_time.csv）
python3 -c 'from torch_npu.profiler.profiler import analyse; analyse("./vllm_profile/<实际生成的*_ascend_pt目录>/")'
```

- **为什么这样配**：默认开启 Python 调用栈会大幅膨胀数据与主线程开销，常规排查设 `"torch_profiler_with_stack": false`；PD 分离主代理 `load_balance_proxy_server_example.py` 不转发 `/start_profile` / `/stop_profile`，须直连各 P/D 实例端口并分目录落盘。

### 3. 框架函数级调度采集：MS Service Profiler

```bash
export SERVICE_PROF_CONFIG_PATH=./ms_service_profiler_config.json
sed -i 's/"enable":\s*0/"enable": 1/' ./ms_service_profiler_config.json
msserviceprofiler parse --input-path /root/.ms_server_profiler/<run_dir> --output-path ./ms_prof_out
```

- **为什么这样查**：当需要对齐 `request.csv`、`batch.csv`、`kvcache.csv` 与框架级 `chrome_tracing.json`（确认调度、KV 与下发阶段归因）时，比纯算子级 Trace 更容易把请求编号和批步号串起来。

### 4. 返回链路直连对照（排代理缓冲）

```bash
curl -N -s -w "\nTTFB=%{time_starttransfer}s TOTAL=%{time_total}s\n" \
    http://127.0.0.1:8000/v1/chat/completions \
    -H "Content-Type: application/json" \
    -d '{"model":"qwen3-8b","messages":[{"role":"user","content":"用三句话说明 KV 缓存的作用"}],"max_tokens":64,"temperature":0,"stream":true}'
```

- **为什么这样查**：同一请求分别直连 `127.0.0.1:8000` 与走线上网关，肉眼观察 SSE 帧是否平滑到达并对比 `time_starttransfer` 与 `time_total`，一步切开“模型慢”与“代理攒包”。

## 调优对照实验与剖析采集核对

| 高频误区 / 线上深坑 | 真实机制与边界条件 | 正确处置与工具入口 |
| --- | --- | --- |
| **“我每次只改了一个参数，肯定只有一个机制变了”** | 单步预算或并发越过门槛，会同时改变批次补齐宽度、静态图命中率与 MoE 通信选路 | 每次实验把实际生效配置、运行器版本、图模式与通信路径一并留档 |
| **“把静态图关掉问题消失了，就拿这组数据报优化收益”** | `--enforce-eager` 只是定位实验手段，改变了原本的线上执行路径 | 定位结束后必须回到目标生产配置、关掉调试采集复测最终收益 |
| **“开着 Profiler 或 `VLLM_LOGGING_LEVEL=DEBUG` 测优化前后对比”** | `DEBUG` 每步调 `log_memory_stats()` 查询显存（910B3 `TP=8 c=1` 单样本 `TTFT` `+39.48%`），Profiler 也会扰动流水线 | 基准测速与短窗剖析严格分跑：先无采集测基线 → 开短窗定位 → 关采集复测 |
| **“设了 `VLLM_TORCH_PROFILER_DIR` 或直打 PD 代理 `/start_profile` 却报 404”** | 上游已弃用 `VLLM_TORCH_PROFILER_DIR`，漏配 `--profiler-config` 不注册端点；PD 主代理不转发剖析命令 | 统一用 `--profiler-config` 启动；PD 分离下直连 P 与 D 各自端口并分目录保存 |
| **“只改算子/预算，不管老脚本残留键和跨卡掉队”** | 退市键在 `v0.30.0+` 触发严格拒收；多卡慢常是一张掉队卡拖住全员 HCCL | 升级扫雷走[配置体检器](#/tools?tab=doctor)；多卡报错与慢卡溯源走[报错与排障工作台](#/tools?tab=troubleshoot) |
| **“拿 GPU 文档的 `> 8192` 预算或单卡调优直套多机 NPU”** | 上游 `> 8192` 建议面向大显存 GPU 跑小模型；多卡 NPU 还受跨卡通信、静态图档位与整池显存约束 | 先用[部署容量测算台](#/tools?tab=calculator)摸底显存，再在真实流量下逐档验收 `TTFT`、`ITL` 与 Goodput |
| **“把冷启动耗时慢当成稳态吞吐瓶颈去调并发”** | 8 进程无 `.pyc` 导入（`24.311s`）与首次 `npu_format_cast(NZ)`（`7.1618s`）是一次性初始化开销，不发生在稳态 Decode 步 | 区分冷启动时间与热态稳态指标，压测前务必预热并丢弃首轮样本 |

## 对照源码

### 源码位置

本页正文以 `v0.30.0`（`vllm@ced6857a` + `vllm-ascend@c09d3e20`）为默认主基线，`v0.30.0 / v0.32.0rc / v0.34.0 / main` 四版本演进差异见上方版本切片：

- **调度预算与缓存抢占**：`Scheduler.schedule` 按 `token_budget`（上限 `max_num_scheduled_tokens`）先排在跑解码、再用余量切分待算预填充[C1]；显存块告急时 `_preempt_request` 释放物理块与视觉编码缓存、将 `request.num_computed_tokens` 与 `num_output_placeholders` 清零、记入 `num_stale_output_tokens` 并递增 `request.num_preemptions`[C2]。
- **图模式分派与跨 DP 协调**：昇腾侧 `_determine_batch_execution_and_padding` 在判定 `uniform_decode` 时对混合架构或上下文并行先核验全部提示词是否已算完（`num_computed_tokens >= num_prompt_tokens`，支持 PD 重算特例），再经图分派与 `_sync_metadata_across_dp` 对齐跨组图模式[C3]。
- **Worker 运行器、KV 预算、`DEBUG` 显存日志与剖析入口**：`v0.30.0` 的 `NPUWorker.init_device` 依据 `use_v2_model_runner` 默认走 MRV1、可选切 MRV2；`determine_available_memory` 在显式传入 `kv_cache_memory_bytes` 时仍跑 `profile_run` 并套用卸载与 KVPP 预算（自动路径另叠加 `_scale_kv_cache_memory_for_multi_group`）[C4]；`NPUWorker.execute_model` 每步调用 `log_memory_stats()`，在 `DEBUG` 级别读取 `torch.npu.memory_reserved()` 与 `memory_allocated()`[C5]；`NPUWorker.profile` 首次触发时惰性构造 `TorchNPUProfilerWrapper`[C6]。
- **NUMA 亲和绑核与回退**：`cpu_binding.py` 经 `lscpu -e=CPU,NODE` 解析核与节点映射，通过 `extend_numa` 扩池，缺少亲和拓扑时打印警告回退 `global-slice`，并在可用时执行 `migratepages` 迁页[C7]。
- **官方调优与服务剖析规范**：开启 Chunked Prefill 时缩小 `max_num_batched_tokens`（如 `2048`）利好 `ITL`、放大预算利好 `TTFT`，以及面向大 GPU 较小模型的 `> 8192` 建议见上游优化文档[S8]；`service_profiling_guide.md` 规定 `--profiler-config` 替代已弃用的 `VLLM_TORCH_PROFILER_DIR`、关闭 `torch_profiler_with_stack`、PD 主代理不转发 `/start_profile` 以及 MS Service Profiler 采集解析流程[S9]。
- **910B3 真机实测与教学推导边界**：`MatMulV3`（`256.61 µs`）微基准来自真机剖析摘录[M10]；`Qwen3-8B` `TP=1..8` 负扩展、`DEBUG` `TP=8 c=1` `TTFT` `+39.48%`（`139.07 → 193.98 ms`）及 `TP=4` `MatMulV3`（`70.57 µs`）与 `hcom_allReduce_`（`522.66~525.10 µs`）摘录见真机实测段[M11]；`Qwen3-30B-A3B` `TP4+EP4`（`179.70`）vs `DP2+TP4+EP8`（`149.45`）与 `4P4D`（`307.83 ms`），以及 8 进程 `.pyc` 导入（`24.311s → 12.598s`）与首次 `npu_format_cast(NZ)`（`7.1618s`）来自同份实测快照[M12]。正文排队 `800 + 50 + 10 = 860 ms` 为教学假设[A]，减半对比算式为该设定下的精确推导[D]，六阶段排障路径与四目标优化表为本站归纳的实验框架[I]，真实收益须在目标真机关掉剖析采集后复测确认。
