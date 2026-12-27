---
id: dynamic-chunked-pp
title: 动态分块流水线：按预计耗时切 prefill 块
type: feature
legacyAnchors:
  单步多请求时间账与预测失败三分支: 一步里两条请求会平分目标时间吗
  常见误解: 怎样判断分块有没有收益
  生产边界与防坑速查表: 启用动态分块前的约束
  放到-glm-双机本部署没开开了会怎样: 细节曲线从哪来一步里几条请求怎样分时间
  复杂异构实战对照glm-双机-pp1-限制与-pp2-推演: 细节曲线从哪来一步里几条请求怎样分时间
  混合注意力与双机推演pp1-限制与-pp2-块长区间: 细节曲线从哪来一步里几条请求怎样分时间
summary: >-
  开启流水线并行（PP）时，动态分块流水线（CPP）按「已算前缀长度与本块预计耗时」动态反推 prefill 分块大小，压平各块耗时差并减少后段空等气泡；以
  Qwen3-8B / Qwen3-30B-A3B 全因果模型讲清二次曲线反解、开机试跑、在线校准及 v0.32.0rc 弃用至 v0.34.0/main 移除边界。
aliases:
  - 动态分块流水线并行
  - Dynamic Chunked PP
  - ProfilingChunkScheduler
  - ProfilingChunkAsyncScheduler
  - ChunkSizePredictor
  - ProfilingChunkManager
  - profile_prefill_latency
  - profiling_chunk_config
  - nnls
  - 动态分块 PP
  - 动态切块
  - 等耗时切块
chapters:
  - '13'
order: 50
sources:
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/dynamic_chunk_pipeline_parallel.md#L1-L302'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L711-L735'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1478-L1515'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1075-L1085'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1386-L1407'
  - 'vllm-ascend@c09d3e20:vllm_ascend/core/profiling_chunk_predictor.py#L39-L205'
  - 'vllm-ascend@c09d3e20:vllm_ascend/core/profiling_chunk_predictor.py#L206-L466'
  - 'vllm-ascend@c09d3e20:vllm_ascend/core/scheduler_profiling_chunk.py#L133-L1038'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_profiling_chunk.py#L53-L210'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L997-L1045'
  - 'raw:sha256-34bb1b96919a8e72d3ee9650e12a85bb9a4d699c303d2dd6c98e2abc5307ded7.md#L1-L1202'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: attention-qkv
    kind: builds-on
    note: 理解因果注意力的历史访问范围
  - to: chunked-prefill
    kind: builds-on
    note: 理解 token 预算与前缀进度
  - to: pipeline-parallel
    kind: builds-on
    note: 理解分段执行和流水线空闲气泡
  - to: pipeline-parallel
    kind: variant-of
    note: 面向多段 PP 的动态等耗时切块变体，利用开机试跑与在线校准二次曲线反推每块长度，消除等长分块引发的流水线后段气泡
  - to: chunked-prefill
    kind: variant-of
    note: 动态分块流水线是用于 PP 部署的 prefill 分块变体，在普通 token 预算约束内，按已算进度和预计耗时进一步缩小块大小
contradicts: []
updated: '2026-12-03'
origin: gap
rawSources:
  - >-
    raw/sha256-1caeb038508c752da55dc4d9dbac02fd9337783598baa477a76feb174db372ee.md
  - >-
    raw/sha256-34bb1b96919a8e72d3ee9650e12a85bb9a4d699c303d2dd6c98e2abc5307ded7.md
---

## 长提示词切块送进流水线，每块该切多大？

将一条长提示词平均切成四块。第一块只需看自己，第四块还要看前三块的历史。即便每块的 token 数相同，后面的块也可能让下一段流水线等得更久。动态分块（Dynamic Chunked Pipeline Parallel，CPP）据此调整每一步的预填长度。

它叠加在两项基础机制之上：[PP（Pipeline Parallel，流水线并行）](pipeline-parallel.md)把模型的层切分成多段放到不同卡上，一批 token 先在第 0 段算完前半层，再把中间隐藏状态交给第 1 段算后半层；[chunked prefill（分块预填充）](chunked-prefill.md)把一条长提示词切成多块分步算完，后一块接着前一块留下的 [KV cache](kv-cache.md)（键值缓存，保存历史注意力的显存池）继续往下算。两者叠加后，第 0 段算第 2 块时，第 1 段可以并行算第 1 块——但能否严丝合缝地接力，完全取决于相邻两块的耗时差。

用一个直观例子感受差距：一条 `400` 位置的提示词走两段流水线，每步预算上限 `100` 个位置：

```wiki-diagram
file: dynamic-chunked-pp
```

- **上半（固定等长切法）**：`4` 块各 `100` 位置，但越往后越慢，在单段上分别耗时 `1、3、5、7` 格。阶段 1 每算完一块，下一块还在阶段 0 里没出来，被迫空等（虚线灰格），总计 `23` 格走完。
- **下半（按预计耗时前厚后薄切）**：第 1 块仍是 `100` 位置，随后逐步切薄为 `41、32、27…13`，共 `16` 块、每块恰好耗 `1` 格。阶段 1 刚算完上一块，下一块准时抵达，仅开头等过 `1` 格，总计 `17` 格走完。
- **计算总量一格没少**：两种切法每段都要算满 `16` 格，省下来的 `6` 格全是阶段 1 原本空等的气泡。

CPP 只改变「这一步给这条提示词分多少个位置」这一个数字，不改模型层划分、段间交接张量或因果依赖；decode（解码，逐词自回归生成）仍按每步 1 个新词照旧执行。

## 为什么需要它：一样多的 token，为什么越往后越慢？

标准因果[注意力](attention-qkv.md)要求每个位置与自己及前面所有位置做相关性打分。第 1 块只需看本块内部，第 4 块除了本块内部，还要回头读前面 3 块的全部历史。块长一样，计算与访存却越来越重。

数一下合法的「查询–键（Q–K）」打分对就一目了然：若已算完 $L$ 个历史位置，本步新算 $x$ 个位置，每个新位置都看全部 $L$ 个旧位置，新位置之间看下三角，总对数为 $xL + \frac{x(x + 1)}{2}$（下表以长 `8` 序列每次算 `2` 位置示意，合计 $36 = 1 + 2 + \cdots + 8$）：

| 分块（长 8 序列每次算 2 位置，示意） | 已有历史 $L$ | 合法 Q–K 组合算式 | 组合数 |
| --- | --- | --- | --- |
| 第 1 块 | $0$ | $2 \times 0 + 2 \times 3 \div 2$ | **3 对** |
| 第 2 块 | $2$ | $2 \times 2 + 3$ | **7 对** |
| 第 3 块 | $4$ | $2 \times 4 + 3$ | **11 对** |
| 第 4 块 | $6$ | $2 \times 6 + 3$ | **15 对** |
| **合计** | — | $3 + 7 + 11 + 15$ | **36 对** |

精确来说，第 $1$ 块与第 $k$ 块（长度 $s$）的组合数之比为 $(s + 1) : ((2k - 1)s + 1)$；当块长 $s$ 较大时，块内三角形修正项占比缩小，第 $k$ 块的组合数近似 $s^2(2k - 1)/2$，随 $k$ 趋近直观的 `1 : 3 : 5 : 7` 阶梯。单卡上这只是“后面几步慢些”，放进两段流水线，阶段 1 每块都要多等相邻两块的耗时差（`3 - 1`、`5 - 3`、`7 - 5`，每次 `2` 格），累计成可观的[流水线气泡](pipeline-parallel.md#多个请求错开进入时各卡忙闲怎样)。

理解这个模型须守住两条前提：

- **Q–K 组合数不等于真实耗时**：投影、前馈网络（MLP）、显存访问与通信会叠加线性项与固定开销，真实设备耗时比通常比 `1 : 3 : 5 : 7` 更平缓，仍须在目标机器实测。
- **架构适用边界**：对 `Qwen3-8B`（36 层全为标准稠密 **GQA**［分组查询注意力］，`PP = 2` 前后各 18 层）与 `Qwen3-30B-A3B`（48 层全标准 GQA）这类全稠密因果模型，每层耗时都随历史 $L$ 增长，正契合二次曲线模型；而[线性注意力](linear-attention.md)（固定状态）或[稀疏注意力](sparse-attention.md)（仅细读 top-k 位置）改变了随历史增长的曲线形态，不能直接套用 `1 : 3 : 5 : 7` 比例（混合模型双机 `PP = 1` 限制与强切 `PP = 2` 块长区间推演见[GLM-5.3-Flash 并行与通信分册](glm-5-3-flash-parallel-comm.md#高阶并行耦合边界sp细粒度-tppp-段间交接与-dcp-与-kvpp)）。

## 按耗时切，流水线能快多少？

回到开头的示意图。设两段等速、忽略段间交接与调度开销，`1` 格 = 第 `1` 块单段耗时。阶段 1 开始算某块的时刻，取「该块离开阶段 0」与「上一块离开阶段 1」两者较晚值：

| 块序号（固定等长切法，单位：格） | 单段耗时 | 阶段 0 完成时刻 | 阶段 1 完成时刻 |
| --- | --- | --- | --- |
| 第 1 块 | `1` 格 | **$1$** | $1 + 1 =$ **$2$** |
| 第 2 块 | `3` 格 | $1 + 3 =$ **$4$** | $\max(4, 2) + 3 =$ **$7$** |
| 第 3 块 | `5` 格 | $4 + 5 =$ **$9$** | $\max(9, 7) + 5 =$ **$14$** |
| 第 4 块 | `7` 格 | $9 + 7 =$ **$16$** | $\max(16, 14) + 7 =$ **$23$** |

固定切法下阶段 1 在 `0–1`、`2–4`、`7–9`、`14–16` 共空等 `7` 格；换成 `16` 块每块 `1` 格后，阶段 1 仅在 `0–1` 空等 `1` 格，第 `17` 格收尾，总时长缩减 `6 / 23 ≈ 26%`。这是理想上界：实际步数从 `4` 涨到 `16`，调度排班、段间交接与算子启动的固定开销也多付 `12` 次，加上块长凑整与段间速度差异，真实收益低于理想值（官方实测数字见[动态切块配置](../params/profiling-chunk-config.md#收益有多少)）。

## 下一块切多大：从已经算了多少反推

调度器先用开机试跑拟合出从零算 $n$ 个位置的耗时二次曲线 $f(n) = a n^2 + b n + c$（$a$ 管注意力平方项，$b$ 管投影与 MLP 线性项，$c$ 管固定开销）。把目标耗时 $\tau$ 定为满预算首块耗时 $\tau = f(\text{base}) - f(0)$，其中 `base` 为每步最大 token 上限（`--max-num-batched-tokens`）。已知已算历史 $L$，解 $f(L + x) - f(L) = \tau$ 即得一元二次方程：

$$a x^2 + (2 a L + b) x = \tau$$

取正根即为理想块长。代入纯平方项示意（$a = 1,\; b = c = 0,\; \text{base} = 100,\; \tau = 10{,}000$），正根化简为 $x = \sqrt{L^2 + 10{,}000} - L$，第 $n$ 块累计完成 $100\sqrt{n}$ 个位置：

| 分块序号（$a = 1,\; \tau = 10{,}000$，示意） | 已有历史 $L$ | 正根算式 | 本块理想大小 $x$ |
| --- | --- | --- | --- |
| 第 1 块 | $0$ | $\sqrt{0 + 10{,}000} - 0$ | **$100$** |
| 第 2 块 | $100$ | $\sqrt{10{,}000 + 10{,}000} - 100$ | **$\approx 41$** |
| 第 3 块 | $141$ | $\sqrt{19{,}881 + 10{,}000} - 141$ | **$\approx 32$** |
| 第 4 块 | $173$ | $\sqrt{29{,}929 + 10{,}000} - 173$ | **$\approx 27$** |

算出正根后，还要连过四道处理才成为最终排程块长：**平滑**（$\text{base} + s \cdot (x - \text{base})$，`smooth_factor` 默认 `1.0`，随后用 `int` 截掉小数部分）、**下限保护**（不小于 `min_chunk`，默认 `4096`，防块太碎拉低算子效率）、**向上凑整**（凑成 `max(block_size, 64)` 整数倍）以及**与剩余 token 预算取小**。例如平滑值 `4096.1` 先取 `4096`，按 `128` 对齐仍为 `4096`（因此 CPP **只会把块截小，不会切大**）。

```wiki-diagram
file: dynamic-chunked-pp-specimen-bubble
```

官方建议随上下文拉长同步放大 `base`（64k 输入推荐 `20480`，128k 输入推荐 `32768`，通常为固定最优块的 2–4 倍），否则后段正根很快跌破 `min_chunk`、被迫重新退回等长切块。

## 细节：曲线从哪来，一步里几条请求怎样分时间

开机试跑和在线校准提供耗时曲线。预测器将同一个目标耗时与各请求不同的历史长度结合，调度器再检查本步还剩多少 token 可以排。

```wiki-diagram
file: dynamic-chunked-pp-specimen-budget
```

### 开机试跑与在线校准

1. **开机冷启动试跑（1 热身 + 64 档块长）**：引擎就绪、接流量之前，调度器从 `base` 往下均匀取 `64` 种块长（外加 1 次热身丢弃），以单条从零开始、逐算子 eager（不走图回放）方式真实跑一遍 prefill 并计时，耗时通常达几十秒（属正常冷启动）。各 PP 段用预分配的空中间张量各自试跑，执行器支持 `unique_reply_rank`（指定回报卡号）时取最后一段首张卡的计时（不是含段间交接的端到端时间）。若有效点少于 `8` 个，只打告警并静默退回普通固定切块。
2. **在线校准**。默认 `need_timing=true`，每步执行前后都要在卡上同步计时。同一批计时数据可以派上两个用场。

   - **确定目标耗时**。如果整批请求都从零开始，就用本批实测耗时更新 $\tau$。收齐三批后，以第三批的耗时为准。
   - **拟合带历史的曲线**。每个有效批次贡献一个样本。从第 5 个样本起，预测器用非负最小二乘法（NNLS）拟合经验模型 $T = a\sum C(C + H) + b\sum C + cN$（$C$ 是本块长度，$H$ 是已有历史，$N$ 是本批请求数；注意线上实现采用独立经验回归特征 `C(C+H)`［系数比 `1:1`］，而非上节离线差分展开的 `C(C+2H)`［`1:2`］，由回归参数 $a$ 在线自适应吸收偏差）。首次拟合成功后，就可以用这条曲线预测块长。

默认 `max_fit_chunk=30`，第 30 个样本仍参与拟合。收到**第 31 个有效样本**时，预测器停止拟合，将 `history_fitted` 置为真。后续回调检查到目标耗时也已确定，才会通过下一次调度通知 Worker 关闭同步计时。如果零历史的批次还没凑够三次，即使已有 31 个样本，计时也会继续。

### 一步里两条请求会平分目标时间吗

`v0.30.0` 的 `schedule()` 在每步开始时取一次目标时间。预测器就绪后，只有满足 `0 < request.num_computed_tokens < request.num_prompt_tokens` 的请求才进入动态截块分支。每排入一条请求，会减少剩余的 **token 数**。传给下一次预测的 `target_time` 仍是原值。

沿用开机二次曲线示意，$a=1$，其余系数为零，$\tau=10{,}000$。暂不考虑最小块长和对齐。请求 A 已有 300 个位置，理想块长约为 16；请求 B 已有 100 个位置，代入相同的目标值，得到 $\sqrt{100^2+10{,}000}-100\approx41.42$。A 的 16 个位置对应增量 $316^2-300^2=9{,}856$，调度器不会把两者之差 144 当作 B 的目标时间。

### 预测不出块长时看哪条日志？

两条曲线都要解一元二次方程。二次项系数为零、判别式小于零，或算出的根不大于零时，预测器都返回 `None`。此时调度器先检查是否还在同步计时。

| 预测失败时的条件 | 日志关键字 | 本次怎样排 |
| --- | --- | --- |
| `need_timing=true` | `Online calibration stage` | 沿用本步原有的 token 上限，继续采集样本 |
| `need_timing=false` 且本步传入的时间等于目标耗时 | `Profiling Failed`（只告警一次） | 退回固定块，仍受剩余 token 数限制 |

关闭计时后，只有传入的时间与目标耗时不同，预测失败才会触发 `break`，停止本轮循环。上面的 A、B 都用同一个已设定的目标耗时，A 的耗时不会让 B 触发这个分支。

### 换掉的是整个调度器与版本生命周期

开启 CPP 后，vLLM 原生[调度器](vllm-scheduler.md)会被整体替换为 `ProfilingChunkScheduler`（或 `v0.30.0` 在 **MRV2**［Model Runner V2，昇腾新一代模型运行器］异步调度下启用的 `ProfilingChunkAsyncScheduler`）。它要求 `PP > 1` 且必须同时开启 chunked prefill，官方定位在 **PD 分离**（预填充与解码拆池）的 P（Prefiller）节点上。

**版本生命周期提醒：** CPP 在 `v0.30.0` 主基线完整可用；在 **`v0.32.0rc` 已进入日落弃用期**（启动打印社区特性变更提案 RFC #21304 弃用告警）；而在 **`v0.34.0` 与 `main` 中已随 PR #21310 整体移除**（完整四版对照见文末折叠核验区）。

## 怎样判断分块有没有收益

在两种切法下用同一条提示词，比较各段等待时间和额外的调度、交接次数。切块没有减少注意力总工作量。示意图的 `1 : 3 : 5 : 7` 只描述稠密因果注意力的理想二次项，混合线性注意力或稀疏注意力时要重新量测。

## 启用动态分块前的约束

`PP > 1` 才能启用。启动会替换调度器，并多做 `1 + 64` 次前向试算，可能增加几十秒开销。最终块长仍受 `--max-num-batched-tokens` 的剩余预算限制。

| 边界项 / 常见踩坑 | 触发条件与精确约束（`v0.30.0` 主基线） | 失败表现与工程处置 |
| --- | --- | --- |
| **`PP == 1` 或未开 chunked prefill** | `pipeline_parallel_size <= 1` 时配置层直接拦截；chunked prefill 为文档硬前提 | `PP == 1` 启动抛 `ValueError`；单段部署无需也不支持 CPP |
| **与其他调度器冲突或静默覆盖** | 与 `enable_balance_scheduling`、`DyntraLB`（动态流量负载均衡调度）互斥；与 `BatchJobAware`（批作业感知调度）或 `SLO_limits_for_dynamic_batch`（按服务等级目标限流）同开存在后写覆盖 | 互斥项抛 `ValueError`；`BatchJobAware` 在后静默覆盖 `scheduler_cls`，勿混开 |
| **第一代运行器 MRV1 开启异步调度失败** | `v0.30.0` 仅支持二代运行器 MRV2 搭配 `ProfilingChunkAsyncScheduler`，拒绝 MRV1 + async | 启动阶段校验报错；需异步调度时切至 MRV2 |
| **在线校准未走完直接压测** | `need_timing` 默认 `true`，关闭前每步做两次设备同步 | 同步会拉低吞吐。先用真实流量完成校准，确认 Worker 已停止计时再压测，或验证后关闭 `need_timing` |
| **`base` 过小退回等长切块** | `--max-num-batched-tokens` 接近 `min_chunk`（默认 `4096`） | 后续分块正根迅速触底被 `min_chunk` 顶住，失去动态拉平效果；长文场景按 2–4 倍固定块调大 `base` |
| **升级至 `v0.32.0rc` / `v0.34.0+` 破坏性变更** | `v0.32.0rc` 触发 RFC #21304 弃用告警；`v0.34.0` 与 `main` 彻底删除 `profiling_chunk_config` | 升级 `v0.34.0+` 前务必从 `additional_config` 删除该键，避免严格配置校验启动失败 |

## 对照源码

### 怎么开与开销边界

在 `v0.30.0` 中通过 `--additional-config '{"scheduler_config": {"profiling_chunk_config": {"enabled": true, "smooth_factor": 1.0, "min_chunk": 4096, "max_fit_chunk": 30}}}'` 开启，并配合 `--pipeline-parallel-size > 1` 与 `--enable-chunked-prefill`[S1][C3]。冷启动额外付出 `1 + 64` 次前向试跑[S1][C8]。在线校准期间每步做两次设备同步，直到 Worker 收到 `disable_profiling_timing` 标记[C6][C9]。

### 源码位置

- **官方指南与参数建议**：`base` 取固定最优块 2–4 倍（64k 配 `20480`、128k 配 `32768`）、约 `64` 次前向启动开销与 P 节点定位见 `dynamic_chunk_pipeline_parallel.md`[S1]；离线核验快照见[S11]。
- **配置与调度器装配（`v0.30.0`）**：`ProfilingChunkConfig` 字段校验（`smooth_factor ∈ (0, 1]`、`min_chunk > 0`、`max_fit_chunk > 5`）、`PP > 1` 与负载均衡互斥及 `min_chunk` 截断在 `ascend_config.py`[C2][C3]；`ProfilingChunkScheduler` / `ProfilingChunkAsyncScheduler` 选类、MRV1+async 拦截与 `BatchJobAware` 后置覆盖在 `platform.py`[C4][C5]。
- **拟合、试跑与时间预算**：`ChunkSizePredictor`（`fit_chunk` 非负最小二乘 `nnls` 与 `predict_chunk_size` 向上取整至 `max(page_size, 64)`——注意设计文档误写为向下取整，以代码为准）在 `profiling_chunk_predictor.py`[C6][C7][!]；`run_profiling_chunk_init`、`_build_rpc_kwargs`（`unique_reply_rank` 取最后一段首卡）与 `schedule()` 中 running 和 waiting 两段使用同一目标时间的逻辑在 `scheduler_profiling_chunk.py`[C8]；`EngineCore` 补丁与 worker 试跑入口在 `patch_profiling_chunk.py` 与 `worker.py`[C9][C10]。
- **推演与待核边界**：`400` 位置两段 `23 → 17` 格、`8` 位置 Q–K 组合与 $\tau = 10{,}000$ 多请求预算分配均为理想教学设定与推演[A][D]；目标硬件上各 PP 段真实速度差异、试跑计时能否代表整条流水线瓶颈及实际端到端加速比仍须真机实测确认[I]。
