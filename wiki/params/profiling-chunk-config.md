---
id: profiling-chunk-config
title: 动态切块配置（profiling_chunk_config）[v0.34+ 已移除]
type: param
summary: >-
  [v0.34+ 已移除] 动态切块配置（CPP）：启动期实测 prefill 延迟曲线，运行时按前缀长度反解每步 token 切块大小以缓解 PP 流水等待。v0.30.0 / v0.32.0rc 默认关闭、要求 PP>1 且互斥均衡调度，v0.34.0 与 main 已随 PR #21310 整体移除。
aliases:
  - 动态切块配置（profiling_chunk_config）
  - profiling chunk
  - 动态 chunk 大小
  - ProfilingChunkConfig
  - smooth_factor
  - CPP
  - Dynamic Chunked Pipeline Parallel
  - scheduler_config.profiling_chunk_config
  - additional_config.profiling_chunk_config
  - min_chunk
  - max_fit_chunk
legacyAnchors:
  一句话: 它解决什么问题，适用范围与版本状态是什么？
  为什么存在: 先量再算：启动拟合、公式平滑与在线校准
  在线校准默认随功能打开满足条件后自动停止: 在线校准怎么启动、切换与停止？
  收益有多少: 官方基准数字、代价与排障边界
  开了的代价: 官方基准数字、代价与排障边界
chapters:
  - '12'
  - '13'
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L1632'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L711-L737'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1478-L1514'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L1629-L1680'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1075-L1115'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1386-L1397'
  - 'vllm-ascend@c09d3e20:vllm_ascend/core/profiling_chunk_predictor.py#L166-L466'
  - 'vllm-ascend@c09d3e20:vllm_ascend/core/scheduler_profiling_chunk.py#L104-L470'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/dynamic_chunk_pipeline_parallel.md#L7-L297'
  - 'vllm-ascend@c09d3e20:docs/source/developer_guide/Design_Documents/dynamic_chunked_pipeline_parallel.md#L7-L153'
  - 'vllm@ced6857a:vllm/config/vllm.py#L1438-L1487'
verified:
  - releases/v0.30.0
evidence: S
relations:
  - to: ascend-config-system
    kind: builds-on
    note: v0.30.0 与 v0.32.0rc 推荐放在 scheduler_config 下（顶层打弃用告警）；v0.34.0 与 main 已整体移除，传键直接触发未知键报错
  - to: vllm-scheduler
    kind: builds-on
    note: 开启后会在上游算出的单步 token 预算之上再按预测值截短一次，替换的是调度器这一层
  - to: async-scheduling
    kind: conflicts-with
    note: v0.30.0 异步动态切块硬性要求 Model Runner V2（VLLM_USE_V2_MODEL_RUNNER=1），MRV1 下须关异步调度；v0.34.0+ 已整体移除
contradicts: []
updated: '2026-12-27'
origin: seed
rawSources:
  - raw/sha256-2a352fc9453bfcd0bd297b7e521f82bf11365fda371d6e0ed69185712bcf375f.md
  - raw/sha256-97036a751a53ec73b150cfe2e084f68fbedd2c16d3093768a93d1f28c1f7bf3a.md
  - raw/sha256-9e727546228dccd4202221fadbabf5e7327a90a2133453ec62eaae1cc2bb2e88.md
  - raw/sha256-cc187fba1f4d4c4aea94da34eef1879956528a2f84844f0ed4d0f78a3b6c0735.md
---
## 它解决什么问题，适用范围与版本状态是什么？

> **版本状态：`[v0.34+ 已移除]`**。`profiling_chunk_config` 在 `v0.30.0`（主基线）与 `v0.32.0rc` 中可用，但整套动态切块功能与配置已于 PR [#21310](https://github.com/vllm-project/vllm-ascend/pull/21310) 在 **`v0.34.0` 与 `main` 中彻底删除**。升级至 `v0.34.0+` 前必须从 `--additional-config` 中移除该键，否则普通服务启动会被严格校验直接拒收。

长序列做分块预填充（Chunked Prefill，把一段很长的提示词拆成多步逐步算完）时，**越往后的分块需要回看的历史上下文越长，注意力计算就越慢——`profiling_chunk_config` 的思路是给后面的分块少切一点 token，让每一块耗时尽量齐平。** 上游称它为 **CPP（Dynamic Chunked Pipeline Parallel，动态切块流水线并行）**：服务启动时先实测几十次真实前向，拟合出预填充耗时随长度增长的曲线；运行期再按每条请求已算过的前缀长度反解本步应切多少 token，压低 [PP（流水线并行）](../concepts/pipeline-parallel.md)里各块快慢不均造成的阶段空等气泡（原理见[动态切块](../concepts/dynamic-chunked-pp.md)）。

在 `v0.30.0` 主基线下，该参数默认关闭（`enabled: false`），官方定位为 [PD 分离](../concepts/pd-disaggregation.md)架构中 **P（Prefiller，预填充）节点**的长序列优化。启动前需满足三项硬前提：

- **必须 `pipeline_parallel_size > 1` 且开启分块预填充**；不能与均衡调度（`enable_balance_scheduling`）或动态负载均衡（`dyntra_lb_config`）同时开启。
- **推荐写法**：放在 `additional_config.scheduler_config.profiling_chunk_config`（旧顶层 `additional_config.profiling_chunk_config` 仍兼容但会打印弃用告警，两处同时写时嵌套优先）。
- **异步调度与执行器配套**：`v0.30.0` 配套 vLLM 默认会自动启用异步调度（`async_scheduling=True`），而 `v0.30.0` 的异步动态切块硬性要求 **Model Runner V2（简称 MRV2，新一代执行器）**。因此在旧执行器（MRV1）下必须显式加 `--no-async-scheduling` 走同步调度，或显式开启并验证 `VLLM_USE_V2_MODEL_RUNNER=1`（下方展示配置形式，本工作区无实机执行验证）：

```bash
vllm serve Qwen/Qwen3-30B-A3B \
  --tensor-parallel-size 4 \
  --pipeline-parallel-size 2 \
  --no-async-scheduling \
  --max-num-batched-tokens 16384 \
  --additional-config '{"scheduler_config": {"profiling_chunk_config": {"enabled": true}}}'
```

## 事实表

在 `v0.30.0` 启用动态切块，或面向 `v0.34.0+` 升级清理配置前，逐项核对下表：

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 生命周期状态 | **`[v0.34+ 已移除]`**（`v0.30.0` / `v0.32.0rc` 可用） | 升级 `v0.34.0` 或 `main` 时必须删键，否则 `extra="forbid"` 启动即报错 |
| 推荐入口与 `enabled` | `additional_config["scheduler_config"]["profiling_chunk_config"]`（默认 `enabled: False`） | 顶层旧路径仅 `v0.30.0` / `v0.32.0rc` 兼容并打弃用告警，嵌套写法优先 |
| `need_timing` 联动 | 省略时跟随 `enabled`；`enabled=False` 却设 `True` 时告警并强制改回 `False` | 防止关闭功能时白白保留设备同步计时开销 |
| `smooth_factor` | `(0, 1]`，默认 `1.0` | 源码校验拒绝 `0`；开在线校准时保持 `1.0`，关校准后再按需调 `0.5–0.8` |
| `min_chunk` | `> 0`，默认 `4096` | 若大于 `max_num_batched_tokens`，仅打印告警并静默压低到后者 |
| `max_fit_chunk` | 硬阈值 `> 5`（`<= 5` 报错），默认 `30` | 报错提示建议至少 `30` 个点，但填 `6–29` 也能通过校验，样本过少会让拟合曲线偏斜 |
| 互斥与异步调度 | `pp <= 1`、`enable_balance_scheduling`、`dyntra_lb_config.enabled` 均抛 `ValueError` | 允许同开 `ShortRequestFirst`；配异步调度时 `v0.30.0` 硬性要求 MRV2 |

```wiki-diagram
file: profiling-chunk-config
```

## 先量再算：启动拟合、公式平滑与在线校准

一条长请求独占固定 token 预算时，普通分块预填充会切出等长块。对稠密因果注意力而言，理想计算量随已累计历史长度增长，越靠后的等长块耗时越长，造成流水线后段反复等待形成气泡。真实耗时还会受算子、通信与调度影响，线性注意力（如 KDA）或稀疏注意力不能直接套用这一二次增长假设。CPP 能缓解块间耗时不均，但流水线启动填充、结束排空及阶段间静态不均仍会存在。

工作流程分**启动测量**与**运行求根**两步：

- **启动期**：先做 1 次不入拟合的预热，再从 `base_chunk_size` 逐步递减采样最多 64 组长度，每组复用 `dummy_run` 跑真实前向测延迟并跳过失败点。收集至少 8 个有效点后，用最小二乘拟合启动曲线 $f(l) = a \cdot l^2 + b \cdot l + c$。PP 模式下各 Worker 都会测本地耗时，调度侧按执行器是否支持 `unique_reply_rank` 决定取末级代表卡（`world_size - TP × PCP`）还是取列表首项。
- **运行期**：初始目标耗时取 `f(base_chunk_size) - f(0)`，其中 `base_chunk_size` 取自 `--max-num-batched-tokens`，`page_size` 取自 KV Cache 物理页块大小（`block_size`）。上游经验是先用固定块调出最优 `--max-num-batched-tokens`，再放大 2–4 倍开启本功能。对单条请求，记本步剩余时间预算为 $T$、已算前缀长度为 $L$，启动模型求解 $a \cdot x^2 + (2aL + b) \cdot x - T = 0$ 的正根 $x$。

算出正根 $x$ 后，依次经过**线性平滑、保底下限、向上对齐**三步（平滑是在基准块与本次预测之间插值，而非拿上一轮块长做平滑）：

```text
smoothed   = base_chunk_size + smooth_factor * (x - base_chunk_size)
chunk_size = max(int(smoothed), min_chunk)
align      = max(page_size, 64)
chunk_size = ceil(chunk_size / align) * align
```

公式复核示例（**示意**）：取 `base_chunk_size = 8192`、原始预测 $x = 3000$、`smooth_factor = 0.5`、`min_chunk = 4096`、`page_size = 128`。平滑得 $8192 + 0.5 \times (3000 - 8192) = 5596$，高于下限 `4096`，再向上对齐到 `128` 的倍数得 **5632**。注意一处文档与源码差异：设计文档写了向下取整，源码实际是向上取整，应以源码为准。调度器拿到有效预测后执行 `num_new_tokens = min(predicted_chunk, num_new_tokens)`，只截短不放大；若求根无解（无有效正根）：当 `need_timing=True` 时，记录日志并跳过截短、沿用剩余预算继续调度以收集在线校准样本；仅在 `need_timing=False` 且预算已被前序请求消耗时，才跳出本轮循环、停止装入后续请求。

### 在线校准怎么启动、切换与停止？

启动期只能测到单步预算内的长度，超长上下文外推会失真，因此省略 `need_timing` 时默认随 `enabled` 开启在线校准。Worker 把真实执行耗时回传预测器后，`v0.30.0` 用非负最小二乘拟合带历史长度的模型 $f(C, H) = a \cdot C(C+H) + b \cdot C + c$（$C$ 为本块 token 数，$H$ 为已有前缀长度），首次拟合成功后（最早第 5 个样本）切换到历史模型；MRV2 已完整接入执行计时。

在线计时必须在**两项条件同时满足**后才会自动停止：

1. 已记录 **3 次**总历史长度为 0 的有效批次（用于刷新基准目标耗时）；
2. 历史拟合样本数**严格超过** `max_fit_chunk`（默认 `30` 时需到第 `31` 个样本才置完成标记，随后通知 Worker 停表）。

显式设 `need_timing: false` 只关闭在线校准，不会跳过启动测量。官方指南提醒，未完成在线校准就接入线上流量，或直接关闭在线校准，都可能导致长序列切块落入次优外推；上线前建议用 `ais_bench` 构造覆盖目标 `max-model-len` 且不命中前缀缓存的定长数据集（`batch_size=1`）先跑完校准。

## 官方基准数字、代价与排障边界

官方指南给出了 PD 分离 P 节点（Atlas A3 64 GB、定长请求、并发 1）的对照数据（针对 `PP > 1` 场景，具体集群需以实测为准）：

| 模型 | 输入长度 | CPP 动态块 | PP 固定块 |
| --- | --- | --- | --- |
| DeepSeek-V3.1-W8A8 | 128k | TTFT 22.5s | TTFT 27.0s |
| Qwen3-235B | 256k | TTFT 53.5s | TTFT 61.4s |

在变长请求（4k–64k、均值与标准差均为 32k）、并发 4、前缀命中率 99% 的测试中，官方报告 CPP2TP8 输入吞吐为 `22,424 tps/卡`，同组 DP2TP8 为 `16,150 tps/卡`，TP16 为 `18,875 tps/卡`。

- **启动延迟测量开销（区别于显存 profile run）**：启动阶段额外执行 1 次预热加最多 64 次真实前向，耗时约几十秒；它测的是计算耗时曲线，不是估算 KV Cache 显存预算的显存摸底。改变每步分块长度不改权重和采样参数，但批次形状变化后不保证浮点输出逐位一致。
- **校准期设备同步代价**：在线计时开启期间，完整前向在起止两端各做一次 NPU 设备同步；未完成校准就投产会持续背负同步与外推偏差代价。
- **常见配置与升级避坑**：① `min_chunk > max_num_batched_tokens` 只打告警并静默钳小；② `max_fit_chunk` 填 `6–29` 虽不报错但样本偏少易失真；③ 调参顺序应先定 `--max-num-batched-tokens`、再调 `smooth_factor`，开在线校准时不要改 `smooth_factor`；④ 升级 `v0.34.0` / `main` 时务必删除 `profiling_chunk_config` 整段配置。

## 对照源码

- **配置定义、顶层兼容与互斥校验**：`v0.30.0` 字段与 `need_timing`/`min_chunk`/`max_fit_chunk`/`smooth_factor` 校验见 `c09d3e20:ascend_config.py#L711-L737, #L1478-L1514, #L1629-L1680` [C1][C2][C3][C4]；平台层 `PP > 1`、负载均衡互斥及 MRV2 异步调度要求见 `platform.py#L1075-L1115, #L1386-L1397` [C5][C6]；上游默认异步调度选择见 `vllm@ced6857a:vllm/config/vllm.py#L1438-L1487` [C11]。
- **预测公式、向上对齐与在线停表**：启动采样拟合、二次方程求根、向上对齐（与设计文档向下取整存在分歧 [!]）及非负最小二乘历史模型见 `c09d3e20:profiling_chunk_predictor.py#L166-L466` [C7][D]；调度器截断预算、求根无解的 `need_timing` 分支回退与停表通知见 `scheduler_profiling_chunk.py#L104-L470` [C8]。
- **官方指南与设计文档**：P 节点定位、校准建议与基准数见 `dynamic_chunk_pipeline_parallel.md` [S9] 及 `dynamic_chunked_pipeline_parallel.md` [S10]。
- **待核**：本工作区无 NPU 实机，尚无不同 `smooth_factor`、启动测量显存峰值或短序列负载下的实机对照数据。

## 版本谱系

> 范围限定为 `vllm_ascend/ascend_config.py` 中的 `SchedulerConfig.profiling_chunk_config` 字段与 CPP 调度器实现。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 有 | `c09d3e20` |
| releases/v0.32.0rc | 有 | `8b228fa5` |
| releases/v0.34.0 | 无（PR #21310 移除） | `4fdaeb39` |
| main | 无（PR #21310 移除） | `d9945916` |
