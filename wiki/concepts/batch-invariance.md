---
id: batch-invariance
title: 批不变性：相同输入为何会随同批请求改变结果
type: feature
legacyAnchors:
  放到-glm-双机这套部署没有开它: 混批形状改变时，哪些层仍可能产生分歧
  复杂异构实战对照glm-双机混批跨度与三处算子覆盖边界: 混批形状改变时，哪些层仍可能产生分歧
  生产边界与防坑速查表: 生效条件与复现排障核对
summary: >-
  温度设为 0、输入完全一样，把线上请求单独拿出来重跑却在中途分叉——因为换了同批伙伴后，矩阵乘底层改变了浮点加法的分组次序，末位舍入误差翻转了相近候选词的排序。本页讲清浮点非结合律怎样触发分叉、VLLM_BATCH_INVARIANT=1 怎样以吞吐换取固定归约顺序，以及标准模型与异构模型的验证和覆盖边界。
aliases:
  - Batch Invariance
  - 批不变
  - 批不变性
  - 批次不变性
  - VLLM_BATCH_INVARIANT
  - split-K
  - batch_invariant_ops
  - init_batch_invariance
  - enable_batch_invariant_mode
  - npu_mm_batch_invariant
  - npu_fused_infer_attention_score_batch_invariant
  - matmul_persistent
  - 逐位可复现
  - HCCL_DETERMINISTIC
  - LCCL_DETERMINISTIC
chapters:
  - '08'
order: 60
sources:
  - 'vllm-ascend@c09d3e20:vllm_ascend/batch_invariant.py#L50-L189'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L544-L590'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/triton/batch_invariant/matmul.py#L25-L177'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/triton/batch_invariant/matmul.py#L179-L441'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/triton/batch_invariant/softmax.py#L22-L38'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L974-L1020'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L1280-L1290'
  - 'vllm-ascend@c09d3e20:vllm_ascend/sample/sampler.py#L87-L103'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L370-L396'
  - 'vllm@ced6857a:vllm/envs.py#L615-L622'
  - 'vllm@ced6857a:vllm/model_executor/determinism/batch_invariant.py#L1055-L1170'
  - 'vllm-ascend@c09d3e20:csrc/build_batch_invariant_ops.sh#L1-L55'
  - 'vllm-ascend@c09d3e20:tests/e2e/pull_request/four_card/rlhf/consistency/test_batch_invariant_tp4.py#L28-L230'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/batch_invariance.md#L1-L143'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/batch_invariance.md#L144-L233'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: matmul-and-weights
    kind: builds-on
    note: 矩阵乘的每个输出数都是一长串乘积相加，加法分组决定浮点舍入结果。
  - to: continuous-batching
    kind: builds-on
    note: 同一条请求每一步都可能和不同数量的邻居拼成动态批次，触发不同算子策略。
  - to: ops-and-kernels
    kind: builds-on
    note: 同一个算子可以有多种核函数实现，批不变通过固定确定性核替换默认动态选核。
  - to: collective-communication
    kind: builds-on
    note: 多卡并行下跨卡求和顺序同样需要通过 HCCL/LCCL 确定性选项锁死。
  - to: acl-graph
    kind: conflicts-with
    note: 批不变模式需谨慎配合图捕获（默认指南演示分段捕获并需留意全图 FIA 工作区查询与多模态录图边界）。
  - to: op-to-ai-core
    kind: builds-on
    note: 批不变矩阵乘通过固定分块与 K 方向累加顺序消除批形状干扰，算子分块规划是理解其吞吐代价的基础。
contradicts: []
updated: '2026-12-12'
origin: direct
---

## 单独重跑同一个问题，回答却分叉了

排查线上回复异常时，几乎每个工程师都遇过让人摸不着头脑的一幕：你把线上答偏的那条提示词原封不动复制出来，权重没换、模板没改，连采样温度都锁成 `temperature = 0`（贪心采样，每步只挑分数最高的词），单独重跑一遍想复现故障——结果跑到一半，回答竟然和线上那条分叉了，后面整段越走越远。既然没有任何随机采样，分歧究竟从哪冒出来的？

答案往往藏在**同批邻居**里。在线推理为了吃满芯片算力，引擎每一步都会把你的请求和同时在跑的几十条陌生请求拼成一张大矩阵一起算（见[并发请求](concurrent-requests.md)）；而你单独复现时，这批里只有它自己。对普通加速算子库来说，「算 1 行」和「算 300 行」是两套完全不同的活法——为了不让计算核心闲着，底层核函数会根据批大小动态切换**加法怎么分组**。只要分组一变，浮点舍入就会让词表打分（logits）的末位轻轻晃一下；一旦排第 1 和第 2 的两个候选词原本咬得很紧，这一下晃动就足以让它们互换名次，自回归生成从这一步起彻底分道扬镳。

**批不变性（Batch Invariance）**解决的正是这件事：在输入、权重与采样条件不变的前提下，让同一条请求不论独自运行还是跟谁凑批，算出的数值和结果都不随批大小或批内顺序漂移。在 vLLM 与 `vllm-ascend`（`v0.30.0` 基线）中，通过设置环境变量 `VLLM_BATCH_INVARIANT=1`（或在强化学习配置里同时打开 `rl_config.enabled` 与 `rl_config.enable_batch_invariant`）开启。动手前先分清它适合做什么、不适合做什么：

- **什么时候该开**：定位线上首次数值分歧（确认问题到底来自并发合批还是模型算错）、强化学习（RL）采样轨迹要求固定对数概率（logprob）对齐训练端，或做严格的同输入 A/B 精度回归。
- **什么时候别常开**：追求极致吞吐的常规在线服务不要默认常开。为了把每一条加法链钉死，引擎会关闭一系列按批形状动态调优的融合加速核，还会要求手动关闭分块预填充与前缀缓存，吞吐和延迟都会付出实打实的代价；而且打开开关也不代表所有异构自定义模型都自动获得逐位一致保证。

```wiki-diagram
file: batch-invariance
```

## 为什么末位会跟着批变：同一个和，分几份来加

在大模型前向计算里，矩阵乘的每一个输出数，本质上都是一长串乘积累加出来的总和（见[矩阵乘与权重](matmul-and-weights.md)）。纸面数学告诉我们加法满足结合律：$(a + b) + c$ 一定等于 $a + (b + c)$。可计算机里的**浮点数**是一把刻度粗细不均的尺子——数越大，相邻两个能表示的刻度隔得越宽；每做完一次加法，中间结果都要立刻四舍五入（IEEE 754 默认采用「就近舍入，恰好居中时取偶数」）塞回有限的尾数位里。**只要你改变谁先和谁加，中途被磨掉的零头就会不一样。**

拿最常见的单精度浮点（`float32`）举一个手算就能看穿的例子。在 $[2^{24}, 2^{25})$ 这段区间里，相邻两个可表示的数隔着整整 `2`，也就是说 $16{,}777{,}216$ 下一个能存下来的数是 $16{,}777{,}218$，中间的 $16{,}777{,}217$ 根本没有刻度。现在取完全相同的三个数 $a = 16{,}777{,}216,\; b = 1,\; c = -16{,}777{,}216$，仅仅换一下加括号的顺序，结果就会差出整整 `1`：

$$(a + b) + c = \text{fl}(16{,}777{,}216 + 1) - 16{,}777{,}216 = 0 \;\neq\; a + (b + c) = 16{,}777{,}216 + (-16{,}777{,}215) = 1$$

| 加法分组方式（`float32`，三个数完全相同） | 第一步（含舍入） | 第二步 | 最终结果 |
| --- | --- | --- | --- |
| 先加 $a$ 与 $b$，再加 $c$ | $16{,}777{,}216 + 1 = 16{,}777{,}217 \to \text{舍回 } 16{,}777{,}216$ | $16{,}777{,}216 - 16{,}777{,}216$ | **0** |
| 先加 $b$ 与 $c$，再加 $a$ | $1 - 16{,}777{,}216 = -16{,}777{,}215$（可精确表示） | $-16{,}777{,}215 + 16{,}777{,}216$ | **1** |

把这个现象放回芯片上的矩阵乘，谜底就彻底揭开了。假设算出一个输出元素需要把 512 个乘积累加起来（归约维 $K = 512$）：
- **当你单独重跑（批行数 $M = 1$）时**：整个输出矩阵只有寥寥几行，芯片上几十个计算核根本分不够活。为了不让算力白白空转，默认算子库往往启用 **`split-K`（沿归约维拆分并行）**——把 512 项切成几段分给多个核心各自算小计，最后再把几份小计合并相加。
- **当你混在线上大批量（比如 $M = 300$）里时**：输出块本身就够铺满全部计算核了，没必要再去拆 $K$ 维。算子库于是切回**单核沿 $K$ 方向按顺序一口气累加**，省掉最后合并小计的同步开销。

同样的 512 个乘积，小批走「树形分段合并」，大批走「从头串行累加」，加法括号一换，浮点舍入就走出两条路（下图用小批与大批示意这组切换；实际硬件在不同形状下选用哪条策略以对应算子库实测为准）。

```wiki-diagram
file: batch-invariance-fig-fp-splitk
```

不要误以为这种差异永远只停在小数点后最后一位：遇到正负大数相抵消、或者经过几十层非线性放大后，误差可能滚雪球般变大。即便全程用 `temperature = 0` 做贪心取词，只要最终词表打分（logits）里排第 1 和第 2 的词原本分差极小，末位轻微漂移就会让它们交换名次，从此选出完全不同的 token。还要记住一条常被踩的坑：**固定随机种子（`seed`）只能锁住采样阶段的随机数起点，根本管不住前向算出来的分数表本身在变**；哪怕分数表相同，随机采样还要同时保证随机数流、采样实现和请求消费顺序完全一致才能复现（详见[采样与解码](sampling.md)）。

## 怎么做：把每条加法链钉死

既然分叉的病根是「批大小变了，底层就跟着换加法分组」，治本的思路反而非常朴素：**别让批行数 $M$ 插手归约维 $K$ 怎么加，把每一条累加链的切段长度与顺序彻底写死。**

拿源码完全透明的**开源算子编译器 Triton 确定性回退矩阵乘**作例子，最容易看清底层怎样锁死顺序（注意不要把 Triton 回退核的固定分块数字直接套用到闭源编译的 AscendC 批不变算子库上）。对于形状为 $[M, K] \times [K, N]$ 的矩阵乘，它为每个输出块分配一个 `float32` 累加器并关闭 19 位张量浮点（TF32）低精度加速（`allow_tf32 = False`），沿着 $K$ 方向按固定步长从头加到尾，绝不把同一个输出块的 $K$ 段劈给多个并行程序再合并（彻底杜绝 `split-K` 引起的分组漂移）。其中通用矩阵乘（`mm`、`matmul`、`bmm`、`addmm`）复用的核把分块锁死在 `128 × 128 × 64`；单独的 `linear` 回退核把非空输入时的 $K$ 块固定在 `256`（`float32` 输入为 `128`），只在 $M$、$N$ 方向按形状与核数铺开任务。

以 $K = 512$、固定 $K$ 块 $64$、$M$ 方向块高 $128$（看单个 $N$ 输出块）做设计示意：当批行数 $M$ 从 `1` 涨到 `300`，变动的只是在 $M$ 方向铺开的输出块个数，每个输出元素沿 $K$ 方向的 8 步累加链纹丝不动：

$$N_K = \frac{512}{64} = 8\text{ 段}, \qquad B_{M=1} = \lceil 1 / 128 \rceil = 1\text{ 块}, \qquad B_{M=300} = \lceil 300 / 128 \rceil = 3\text{ 块}$$

| 批次行数 $M$（固定 $K = 512$、$K$ 块 $64$ · 示意） | $M$ 方向铺开的输出块数 | 每个输出元素的 $K$ 方向加法链 |
| --- | --- | --- |
| $M = 1$ 行（单独重跑） | $\lceil 1 / 128 \rceil = 1$ 块 | 段 1 $\to$ 段 2 $\to \dots \to$ 段 8（**固定 8 步**） |
| $M = 300$ 行（线上混批） | $\lceil 300 / 128 \rceil = 3$ 块 | 段 1 $\to$ 段 2 $\to \dots \to$ 段 8（**固定 8 步**） |

在 `v0.30.0` 基线的 `vllm-ascend` 中，并不是只换掉一个矩阵乘核就大功告成，而是靠**「昇腾原生 AscendC 批不变库优先 + Triton 确定性核补位」双供应链**，把前向与通信链路里会随批形状飘移的归约入口一起锁住：

| 环境里装了哪套库 | 实际接管哪些算子 |
| --- | --- |
| AscendC 批不变库（`batch_invariant_ops`）可用 | 优先接管矩阵乘（`mm` / `matmul`）、最后一维浮点求和（`torch.sum` / `torch.Tensor.sum`，仅 `float16/float32/bfloat16` 末维走批不变核，其余维自动回退原生求和以防底层单算子参数异常 `AclNN_Parameter_Error`），并直接替换融合推理注意力（**FIA**，`npu_fused_infer_attention_score`）与带残差归一化 |
| 未装 AscendC 库，但 Triton 可用 | 用 Triton 确定性回退核接管 `mm` / `matmul` / `linear` |
| 只要 Triton 可用（与上两行叠加） | 无论 AscendC 在不在场，都会补位接管 `addmm` / `bmm` / `softmax`（按求最大、减、指数、求和、除五步表达） |
| 两套库都不可用 | 启动时仅打一条告警并跳过整个批不变初始化——连通信确定性环境覆写也不会执行，不能误以为设了环境变量就自动生效 |

这里有两处容易忽略的细节：第一，AscendC 在场时刻意**不**单独注册 `linear`，让线性层内部自然落到 AscendC 接管的 `matmul` 上；第二，当同一个批次里同时混进了新请求的预填充（prefill）和老请求的逐词解码（decode）时，标准注意力模块（`attention_v1`）会在无注意力汇聚槽（sink）、因果且非滑窗条件下，主动把这一批拆成「纯 prefill」和「纯 decode」两次独立的 FIA 调用，避免两类阶段混算改变注意力归约路径。多卡并行时（见[张量并行](tensor-parallel.md)），跨卡集合通信的累加顺序同样要锁死：进入初始化覆盖分支后，引擎会自动写入 `HCCL_DETERMINISTIC=strict`（昇腾跨卡集合通信严格确定性）与 `LCCL_DETERMINISTIC=1`（核内高速通信确定性），并在 `v0.30.0` 开启 `torch.use_deterministic_algorithms(True, warn_only=True)`（`v0.34.0` 起切至 `torch_npu.npu.set_deterministic_level(3)`，详见文末四版本切片）。对照上游 GPU 侧实现，Hopper / Blackwell 架构虽然通过 `cuBLAS` 工作区配置抑制 `split-K`，Ampere 架构仍需挂 Triton 矩阵乘，且同样要叠加替换 `softmax`、`mean`、`bmm` 并锁定英伟达集合通信库（NCCL）的树形归约算法——可见批不变从来不是改一个 `split-K` 开关就能搞定的单点配置。

## 代价与调度前提：确定性是用什么换来的

把所有动态选核都锁成一条固定路径，吞吐和时延必然为此买单。在源码里，打开 `VLLM_BATCH_INVARIANT=1` 会带来五处清晰的性能让渡（官方指南定性提示性能开销，实际降幅因模型、批大小和硬件而异，需在目标负载上实测）：

1. **总门禁关掉自定义融合算子库**：进程内首次调用 `enable_custom_op()` 检查到 `VLLM_BATCH_INVARIANT=1`（或芯片不支持 `RUNTIME_CUSTOM_OPS`）时，会把布尔结果永久缓存为 `False`，跳过 `vllm_ascend_C` 扩展库加载，凡受该门禁控制的自定义融合核全部回退到通用实现（见[算子与核函数](ops-and-kernels.md)与[昇腾运行时与调优](ascend-runtime-and-tuning.md)）。因此**环境变量必须在进程启动前就设好**，若进程提前触发过一次求值，中途修改变量也不会翻转缓存。
2. **矩阵乘放弃按批形状动态调优**：固定 $K$ 方向分块顺序，小批无法拆 `split-K` 吃满空闲核，通用回退路径甚至连 $M$、$N$ 方向也不再按形状择优。
3. **残差加与归一化被迫拆成两步**：融合算子 `npu_add_rms_norm` 无法保证批不变，会被拆成先做一次显式加法 `x + residual`、再调一次 `npu_rms_norm`，多出一轮中间张量读写（`v0.30.0` 在 AscendC 分支内替换，`v0.34.0` 起提到入口顶部无条件拆分）。
4. **关闭权重分形加速排布与昇腾专用采样**：初始化分支强制将 `weight_nz_mode` 设为 `0`（关闭昇腾专属的 **Fractal_NZ** 分形块权重排布）；Top-k / Top-p 采样（`AscendTopKTopPSampler`）退回上游 PyTorch 通用路径以消除排序截断差异。
5. **三项高吞吐调度特性必须退出**：**分块预填充（chunked prefill）**、**自动前缀缓存（prefix caching）**与**显存不足引发的请求抢占（preemption）**都会破坏批不变性——尤其抢占最容易被忽视：一旦键值缓存（KV）显存打满，被驱逐的请求重新排回来时，会把之前已经逐词生成出来的 token 一并塞进 **prefill（P）** 路径重算，而 P 路径与原来 **decode（D）** 路径的注意力归约无法对齐，结果立刻分叉。

最关键的是：**引擎不会自动帮你关掉分块预填充和前缀缓存**，也不会因为你没关就报错拦住你。必须手工加上 `--no-enable-chunked-prefill`、`--no-enable-prefix-caching` 并配套显式指定 `--block-size 128`，再通过收紧 `--max-num-seqs`、合理设置 `--max-model-len` / `max_tokens` 与调高 `--gpu-memory-utilization` 留足 KV 缓存余量，盯紧运行日志里的 KV 缓存使用率防止逼近 `100%` 触发抢占。修改启动参数前，建议把完整命令丢进 [配置体检器](#/tools?tab=doctor) 先做一次冲突与版本门槛体检。

```wiki-diagram
file: batch-invariance-fig-dispatch-gaps
```

## 混批形状改变时，哪些层仍可能产生分歧

在验收「批不变到底成不成立」之前，先对齐三层不能互相替代的比对标准——很多排障僵局正是因为把粗比对当成了逐位一致：

1. **只比生成文本（最粗）**：不同 token ID 序列经分词器解码后可能拼出相同字符串，文本一致不能反推内部数值逐位一致。
2. **比 token ID 与每步返回的对数概率（logprob）**：例如仓内 4 卡张量并行（TP4）回归测试会把多条提示词分别按 `BS = 1` 单独跑和按 `BS = N` 混批跑，逐词核对 token ID 与已选词的对数概率；这比文本精细得多，但仍未核对完整词表打分或中间层张量。
3. **比完整词表打分（logits）或指定中间张量**：只有在相同权重、输入、采样与软件版本下固定其余变量、只换同批伙伴并比对完整 logits 或中间张量，才能确认是否真正达到逐位一致（排查首次分歧的方法见[推理正确性排障](inference-correctness-troubleshooting.md#为什么只找第一次分歧)，也可以直接打开 [报错与排障工作台](#/tools?tab=troubleshoot) 按报错特征定位根因）。

即使开关已经生效，也要把**官方验证范围**和**自定义异构模型边界**分清楚：在 `v0.30.0` 指南（整体标注为 beta）中，已完成验证的模型涵盖 `Qwen/Qwen3-1.7B`、`Qwen/Qwen3-8B`、`Qwen/Qwen3-30B-A3B`、`Qwen/Qwen3-235B-A22B`（Atlas A2 / A3 / 950PR & 950DT 均验证通过）以及混合注意力模型 `Qwen/Qwen3.5-35B-A3B`（A2 / A3 通过，950 暂不支持）。一旦换到搭载专有线性注意力核、独立稀疏后端，或模型代码绕过 `enable_custom_op()` 直接调用自编译扩展的异构模型，只开 `VLLM_BATCH_INVARIANT=1` 仍会留下未覆盖层（例如双机 `GLM-5.3-Flash` 的 `34` 层 KDA 线性注意力、`11` 层稀疏 MLA 与 `mHC` 绕过门禁的完整边界分析已独立归档至 [GLM-5.3-Flash 分册六：双机批不变性边界](glm-5-3-flash-ascend-runtime.md#双机批不变性边界与-34-层-kda--mhc-覆盖缺口)）。

## 生效条件与复现排障核对

| 现场症状与排查项 | 真实根因与代码边界 | 正确处理动作 |
| --- | --- | --- |
| 设了 `temperature = 0` 与固定 `seed`，以为必然 100% 复现 | `seed` 只固定采样随机数起点，管不住前向矩阵乘因批大小切换改变浮点加法顺序导致的 logits 漂移 | 做确定性回归或排障时开启 `VLLM_BATCH_INVARIANT=1` 并配套调度限制；非贪心采样还须固定每条请求独立种子与消费顺序 |
| 设了 `VLLM_BATCH_INVARIANT=1` 但批不变没生效 | 预编译 wheel 未必自带 AscendC 批不变算子包；若 AscendC 与 Triton 两套库都缺失，`init_batch_invariance()` 只打告警就跳过，连通信确定性环境覆写也不执行 | 启动日志确认实际加载了 `batch_invariant_ops` 或 Triton 回退；按需用匹配版本源码执行 `csrc/build_batch_invariant_ops.sh`（传 `ascend910b` / `ascend910_93` / `ascend950`）补装 |
| 开批不变后仍随并发度偶发分叉 | 分块预填充与前缀缓存不会自动关闭；或 KV 显存打满触发抢占，旧词回流到 prefill 路径重算打破 P/D 对齐 | 显式加 `--no-enable-chunked-prefill --no-enable-prefix-caching --block-size 128`，调低 `--max-num-seqs` 避免 KV 使用率触及 `100%` |
| 开了批不变还想顺带开整图捕获或多模态录图 | 指南默认演示分段捕获；全图捕获 FIA 需要匹配批不变工作区查询入口，`v0.34.0+` 若检测到旧扩展包缺该入口会主动抛 `RuntimeError` 防底层工作区异常（`EZ1010`） | 优先使用分段捕获或升级匹配版本 `batch_invariant_ops`；多模态模型必要时额外关闭 `cudagraph_mm_encoder`，并用 [配置体检器](#/tools?tab=doctor) 核对 |
| 误以为批不变是 Flash Attention 3（FA3）的子功能 | 关系刚好相反：批不变不依赖 FA3，它是直接替换融合注意力入口；反而是 FA3 / FlashAttn 选路器会读取 `use_batch_invariant` 并主动避让 | 不要指望开关 FA3 来代替批不变；需按 [强化学习适配](vllm-ascend-for-rl.md) 或本页独立配置 |
| 输出分叉直接归咎于「批形状浮点误差」 | 浮点分组变化确实能造成分叉，但输入模板漂移、权重错位或算子 Bug 同样会造成分叉 | 先用 [报错与排障工作台](#/tools?tab=troubleshoot) 与单条/混批对比定位首次分歧，确认输入与模板一致后再判断是否源自批形状 |

## 对照源码

### 怎么开与构建补装

以 `v0.30.0` 官方已验证列表中的 `Qwen/Qwen3-8B` 为标准在线启动形式（须按硬件安装匹配的批不变算子包；命令行用于演示参数组合，非本机实测输出）[S14][S15]：

```bash
VLLM_BATCH_INVARIANT=1 vllm serve Qwen/Qwen3-8B \
  --no-enable-chunked-prefill \
  --no-enable-prefix-caching \
  --block-size 128
```

- **环境变量与配置联动**：`VLLM_BATCH_INVARIANT` 默认值为 `0`，由上游 `vllm/envs.py` 解析 [C10]；也可在 `rl_config.enabled` 与 `rl_config.enable_batch_invariant` 同时为真时由 `RlConfig.apply()` 写入同一环境变量 [C9]。上游环境注释中的 CUDA `compute capability >= 9.0` 仅面向 GPU，昇腾支持 Atlas A2 / A3 / 950PR & 950DT [C10][S15]。
- **算子包构建与离线安装**：源码编译可在构建 `vllm-ascend` 前设置 `VLLM_BATCH_INVARIANT=1` 一并安装批不变算子库，或在已有环境中取匹配版本源码运行 `csrc/build_batch_invariant_ops.sh`（按芯片传入 `ascend910b`、`ascend910_93` 或 `ascend950`）[C12][S14]。

### 版本差异

完整四版本（`releases/v0.30.0 | releases/v0.32.0rc | releases/v0.34.0 | main`）演进矩阵与升级关注点见下方由 `wiki/slices/batch-invariance.yaml` 自动合成的对照表（涵盖 `v0.32.0rc` 平台后端选择器避让，以及 `v0.34.0+` 切换 `set_deterministic_level(3)`、无条件前置拆分 `npu_add_rms_norm` 与批不变 FIA 图捕获工作区查询防 `EZ1010`）。

### 源码位置与核验说明

- **初始化与双供应链注册**：Worker 在 `_init_worker_distributed_environment()` 建立通信域前调用 `init_batch_invariance()` [C7]；入口校验 AscendC `batch_invariant_ops` 或 Triton 至少一套可用后，依次执行 `override_envs_for_invariance()`（置 `weight_nz_mode = 0`、`HCCL_DETERMINISTIC=strict`、`LCCL_DETERMINISTIC=1` 与 `torch.use_deterministic_algorithms(True, warn_only=True)`）与 `enable_batch_invariant_mode()`（通过 `torch.library.Library("aten", "IMPL")` 挂接 NPU 派发核，并直接覆写 `torch_npu.npu_fused_infer_attention_score`、`torch_npu.npu_add_rms_norm`、`torch.sum` 与 `torch.Tensor.sum`，其中 `reduce_sum` 限制仅最后一维 `float16/float32/bfloat16` 走批不变核）[C1]。
- **自定义核总门禁与采样回退**：`utils.py` 中的 `enable_custom_op()` 在进程首次求值时检查 `envs.VLLM_BATCH_INVARIANT` 或芯片缺少 `RUNTIME_CUSTOM_OPS` 并缓存 `False`，跳过 `vllm_ascend_C` 扩展导入 [C2]；`AscendTopKTopPSampler.forward_native()` 在开启批不变时直接退回上游 `super().forward_native(...)` [C8]。
- **Triton 确定性回退核与 FIA 混批拆分**：`matmul_persistent` 固定 `BLOCK_M = 128, BLOCK_N = 128, BLOCK_K = 64` 并设 `allow_tf32 = False` 供 `mm / bmm / addmm / matmul` 复用 [C3]；`linear_persistent` 固定 `BLOCK_K = 256`（`float32` 为 `128`）并按核数划分 `M / N` [C4]；`softmax_batch_invariant` 拆分为 `amax`、减、指数、求和与除五步 [C5]；`attention_v1.py` 在 `VLLM_BATCH_INVARIANT` 开启且同时含 prefill 与 decode 时调用 `_forward_fia_chunked_prefill_split` 拆开计算 [C6]。
- **上游 GPU 对照与 CI 测试口径**：上游 `vllm` 的 `determinism/batch_invariant.py` 对 Hopper/Blackwell 设 cuBLAS 工作区配置、对 Ampere/XPU 挂 Triton 核，并叠加注册 `softmax / mean / bmm` 与 NCCL `allreduce:tree` 等确定性环境项 [C11]；昇腾 CI 端到端测试 `test_batch_invariant_tp4.py` 使用 2 层随机权重 `Qwen3-30B-A3B` 对比 `BS = 1` 与 `BS = N` 的每步 token ID 与已选词 logprob [C13]。
- **推导、示意与待核边界**：`float32` 三数舍入算例与 $K = 512$ 固定 8 段分块算例为原理示意与静态推导 [A][D]；官方指南仅定性提示批不变模式会带来性能代价，尚缺 `Qwen3-8B / Qwen3-30B-A3B` 在不同并发档位下开关前后的吞吐与尾延迟实测对比数据 [I]。
