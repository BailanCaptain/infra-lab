---
id: kv-cache-memory-profiling
title: KV cache 显存预算：启动时怎样一项项扣出来
type: concept
legacyAnchors:
  放到-glm-双机一张卡的预算怎样扣: 混合注意力和两种-moe-路径怎样影响显存试跑
  试跑两次先按-128-个-token再按-8192-个: 混合注意力和两种-moe-路径怎样影响显存试跑
  会报什么错: 从启动失败的位置找原因
  生产边界与防坑速查表: 从启动失败的位置找原因
  常见误解: 试跑结束后还有哪些显存开销
  怎么开自动比例显式字节与日志对账命令: 如何选择自动比例与固定字节数
  放到-v0300-标准部署qwen3-8b-单卡与-qwen3-30b-a3b-四卡怎么算: 放到-v0340-标准部署qwen3-8b-单卡与-qwen3-30b-a3b-四卡怎么算
  ascend-910b3-真机启动对账6096-gib-实测基数图显存逆向增长与-u090-捕获期-oom: ascend-910b3-真机启动对账6096-gib-实测基数cann-930-图池收敛与录图后越界
summary: >-
  NPUWorker 先按单卡水位估算预算，再用试跑扣除权重、激活和运行时开销。即使指定 KV 字节数，也要检查缓存布局和录图余量。
aliases:
  - KV Cache Memory Profiling
  - memory profiling
  - 显存探测
  - 显存量测
  - 显存预算
  - 显存容量
  - 缓存预算
  - gpu_memory_utilization
  - gpu-memory-utilization
  - '--gpu-memory-utilization'
  - kv_cache_memory_bytes
  - '--kv-cache-memory'
  - kv-cache-memory-bytes
  - '--kv-cache-memory-bytes'
  - num_gpu_blocks_override
  - num-gpu-blocks-override
  - KV 显式字节预算
  - KV 块数覆盖
  - profile_run
  - profile run
  - determine_available_memory
  - non_torch_increase
  - non_torch
  - 非 torch 增量
  - CacheConfig
  - total_npu_memory
  - 60.96 GiB
chapters:
  - '07'
sources:
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L533-L1149'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L901-L935'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/worker/patch_distributed.py#L40-L191'
  - 'vllm@62d4bc3c:vllm/utils/mem_utils.py#L83-L336'
  - 'vllm@62d4bc3c:vllm/config/cache.py#L185-L505'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_planning.py#L1565-L1701'
  - 'vllm@62d4bc3c:docs/configuration/conserving_memory.md#L87-L194'
  - 'https://github.com/vllm-project/vllm/issues/56830'
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L1-L370
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L439-L981
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L1164-L2019
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1070-L1120'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L399-L446'
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: kv-cache
    kind: builds-on
    note: 先理解每层为什么要跨步保留历史 K、V，才能看清为什么要把剩余显存全部拨给缓存池
  - to: paged-attention
    kind: builds-on
    note: 扣完非 KV 开销后的可用字节预算，最终要按固定块长切成物理分页块供请求借还
  - to: device-memory
    kind: builds-on
    note: 显存量测的七级账本对应设备 HBM 里权重、激活、非 Torch 与 KV 池四类物理占用
  - to: hccl-buffer
    kind: builds-on
    note: 建组前快照使已具象化 HCCL 缓冲已包含在 non_torch_increase 内，去重规则见该页
  - to: npu-worker-lifecycle
    kind: builds-on
    note: 显存快照、通信建组、装权重、量预算、建池与录图的严格先后顺序由 Worker 启动链固定
contradicts: []
updated: '2026-12-30'
origin: gap
rawSources:
  - >-
    raw/sha256-33dba601f999712c1a51ec9bd5b263c1cb45ff47b831f0e31ecff03e8120e6e3.md
  - >-
    raw/sha256-56af680207818f343bdc2d4b2dd36d4c1663bd196134b8a93711cb7d6ec2217f.md
  - >-
    raw/sha256-a1026f7df3575e077953d95909c1d1d1639fcad49299256f5fcb3069614b9e26.md
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
  - >-
    raw/sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md
---

模型权重已经加载，卡上还空着几十 GiB。现在就把空闲显存全部切成 [KV cache](kv-cache.md) 块，第一批请求进来时，逐层计算产生的临时张量往哪里放？

除了这些激活张量和算子工作区，还有一部分开销绕过了 PyTorch 分配器，例如 HCCL 通信缓冲和 CANN 运行时占用。要知道能切出多少 [PagedAttention](paged-attention.md) 块，需要在这张卡上实际跑一次前向计算。

## 启动时怎样知道还能给 KV cache 多少显存？

[NPUWorker 启动](npu-worker-lifecycle.md)的第 4 步就是显存量测（memory profiling）。执行 `NPUWorker.determine_available_memory` 时，权重已装好，KV 物理块池尚未分配，[ACL Graph](acl-graph.md) 也尚未录制。

程序先按「整卡总显存 × 显存比例 $u$」圈出本实例的自动预算上限，再构造一份贴着单步最大批量（`max_num_batched_tokens`）的假输入，真枪实弹跑一遍最坏情况的前向计算（`profile_run`）。这一跑把最高峰时工作台要占多大、底层通信和驱动额外吃掉了多少全部量得清清楚楚，扣完三笔刚性开销后，才把稳妥剩下的尾款一次性切成固定 KV 块。在 `vllm-ascend` `v0.34.0` 下，整张 NPU 的高带宽显存（HBM，设备内存结构见[设备内存](device-memory.md)）严格按**七级顺序**切分落位：

```wiki-diagram
file: mem-prof-plate-cutaway
```

顺着上面剖面图的六根引线，再看下方这幅逐级扣减的瀑布条，每一级都在上一级基础上收紧边界：

```wiki-diagram
file: kv-cache-memory-profiling
```

1. **第 1–2 级 · 建组前拍快照，圈定预算线与预算外 `1 − u` 余量。** `NPUWorker._init_device` 故意在**建立分布式通信组之前**拍下启动快照 `init_snapshot`（记录这一刻整卡总显存 `total_memory` 与空闲显存 `free_memory`），再按 `requested_memory = total_memory × u` 定下实例预算（字段 `gpu_memory_utilization` 默认 `None`，`_get_gpu_memory_utilization` 读取 `resolved_gpu_memory_utilization`，可扩展 KV 模式取 `1.0`，常规模式取 $u = 0.92$，生产部署按录图吃紧程度常收紧到 `0.85`～`0.90`）。如果这一刻卡上空闲显存已经小于 `requested_memory`，说明同卡杂进程吃掉了超过 $1 - u$ 的空间，程序直接抛 `ValueError` 退场。
2. **第 3 级 · 扣常驻模型权重（`weights_memory`）。** 建好通信组后，`load_model()` 在计量器内加载本卡权重分片，并按规则完成昇腾矩阵核偏好的分形排布（`FRACTAL_NZ`）与量化缩放系数构造。上游加载上下文记录的实际增量记为 `model_memory_usage`，服务期间常驻不释放。
3. **第 4 级 · 扣试跑激活峰值（`torch_peak_increase`）。** 进入 `memory_profiling` 区间后，`profile_run()` 按单步最大批预算造假输入跑前向（混合专家模型 **MoE** 若命中昇腾计算通信融合算子 **MC2** 门槛，还会先加跑一小档）。程序刻意在**录图之前**读取 PyTorch 分配器峰值增量 `profile_torch_peak - before_profile.torch_peak`，防止把后面录图池的显存重复算进激活峰值。 启用 HiSparse 时，Worker 保留量测上下文给出的非 KV 总额 `_hisparse_profiled_non_kv_memory`，避免漏掉此前保留的工作区。
4. **第 5 级 · 扣非 Torch 净增量（`non_torch_increase`，已含 HCCL 缓冲——严禁二次重扣！）。** HCCL 通信域缓冲和 CANN 流上下文绕过了 PyTorch 分配器，只能用前后两张快照的非 Torch 占用净差衡量（单次读数为 `(total - free) - memory_reserved`）。因为启动快照拍在建通信组**之前**，建组与试跑期间已落地且采样时刻仍在场的通信和驱动占用**已经包含在 `non_torch_increase` 里**。只有启动前纯纸面估算才要单算 [HCCL buffer](hccl-buffer.md)；根据启动日志计算时**绝不能再手工减一遍 HCCL**。
5. **第 6 级 · 尾款一次性切成物理 KV 块池（`available_kv_cache_memory_bytes → min_num_blocks`）。** 自动预算扣完这三项，按需经过多缓存组布局、层复用、稀疏卸载或跨流水线共享（`KVPP`）修正后上报 `EngineCore`。上游 `kv_cache_planning.py` 根据每卡预算和每块字节数（昇腾标准注意力默认 `block_size = 128` token）先算每卡块数，再取**最小值 `min_num_blocks`** 同步收口，各卡一次分配物理池。
6. **第 7 级 · 切完 KV 才录制的 `ACL Graph` 与 `150 MiB` 裕度建议值。** 物理 KV 池建完以后，`compile_or_warm_up_model()` 才开始预热并调 `capture_model()` 录图。在默认自动比例路径下，图显存（`npugraph_memory_bytes`）、快照前已占显存以及运行期延迟创建的缓冲，全部由最右侧的**预算外 $1 - u$ 余量**买单。录完图后 Worker 会打印一条 `Actual usage` 总结日志，分别按 `requested_memory` 与启动 `free_memory` 扣掉权重、激活、非 Torch、图显存再加 **`150 MiB`**（`redundancy_buffer`）安全垫，给出两份可供下次锁定的字节建议值。

## 为什么要先试跑？代价落在哪里？

既然权重、激活与 KV cache 在卡上的生命周期完全不同——权重永久常驻、激活随单步批大小脉冲式起伏（算完即复用）、KV cache 跨几十上百轮对话持久保留——就必须靠试跑把那根脉冲尖峰先压实量清。但这套机制也有三笔绕不开的工程代价：

- **启动时间变长，且手传字节也省不掉。** `profile_run()` 要按单步最大批量真跑前向，同时承担模型与算子的首次编译。哪怕你手工传了 `--kv-cache-memory-bytes` 跳过自动比例扣减，试跑依然照常执行，省不下首次编译耗时。
- **量测结果与当前参数强绑定。** 量出来的是当前 `--max-num-batched-tokens`、量化精度、并行切分与执行模式下的峰值（参数联动与默认批预算推导见[核心 CLI 调参](core-cli-params.md)）。只要改了其中任意一项，旧的字节建议值就会失效。
- **录图和首条请求还可能分配显存。** MRV2 的主试跑在录图之前执行，`skip_attn=True`，无法覆盖真实请求的全部注意力工作区。自动路径要给图池和延迟分配的缓冲预留空间。

看日志和算容量前，先把这三个名字相近的口径分清：

| 显存口径 | 算式关系 | 里面实际装了谁 |
|---|---|---|
| **实例总预算（`requested_memory`）** | $\text{总显存} \times \text{gpu\_memory\_utilization}$ | 自动路径下由权重、试跑激活峰值、非 Torch 净增量与可用 KV 池共同瓜分 |
| **可用 KV 显存（`available_kv_cache_memory_bytes`）** | $\text{实例总预算} - (\text{权重} + \text{激活峰值} + \text{非 Torch 净增量})$（含布局修正） | 全部用来按每块字节数一次性切成物理 KV 块 |
| **预算外余量（Unbudgeted Headroom）** | $\text{总显存} \times (1 - \text{gpu\_memory\_utilization})$ | 自动路径下负责兜底快照前占用、切完 KV 后录制的 `ACL Graph` 与运行期延迟缓冲 |

## 放到 v0.34.0 标准部署：Qwen3-8B 单卡与 Qwen3-30B-A3B 四卡怎么算？

把上面的七级流程写成标准单卡算式：设单卡总显存为 $M_{\text{total}}$、预算比例为 $u$、常驻权重为 $M_{\text{weights}}$、试跑激活增量为 $\Delta M_{\text{torch\_peak}}$、非 Torch 净增量为 $\Delta M_{\text{non\_torch}}$、每块字节数为 $B_{\text{block}}$。不触发特殊缩放时，单卡可用 KV 字节与全组对齐块数满足：

$$M_{\text{KV}} = M_{\text{total}} \times u - \bigl(M_{\text{weights}} + \Delta M_{\text{torch\_peak}} + \Delta M_{\text{non\_torch}}\bigr), \qquad N_{\text{blocks}} = \min_{r} \left\lfloor \frac{M_{\text{KV}}^{(r)}}{B_{\text{block}}} \right\rfloor$$

落到 `64 GiB` Atlas 800 A2 上，我们用两把最常用的标准标尺现场算一遍：

- **显存水位**：按 `v0.34.0` 默认 $u = 0.92$，单卡实例预算为 $58.88\text{ GiB}$、预算外余量 $5.12\text{ GiB}$（若生产手传 `0.90`，预算收至 $57.60\text{ GiB}$、预算外余量扩至 $6.40\text{ GiB}$）。
- **单卡 `Qwen3-8B`（16 位脑浮点 `BF16` 稠密分组查询注意力 `GQA`）**：36 层、8 个 KV 头、`head_dim = 128`（参数推导见[读懂 HF 模型目录](hf-model-anatomy.md#逐个读懂-configjson用-qwen3-8b-与-qwen3-30b-a3b-算清架构与显存)）。
- **四卡 `Qwen3-30B-A3B`（8 位权重量化加逐词元动态 8 位激活量化 `W8A8_DYNAMIC` 混合专家）**：张量并行 `TP=4`、专家并行 `EP=4`、数据并行 `DP=1`，48 层、每层 128 个路由专家（每卡分 32 个）、4 个 KV 头按 TP4 切到每卡 1 个 KV 头（量化布局见[量化](quantization.md)）。

```wiki-diagram
file: mem-prof-fig-qwen3-waterfall
```

对照上下两条瀑布，逐项看一张 64 GiB 卡的显存如何分配（权重与单块 KV 字节由模型结构与量化规则静态算出；试跑激活、非 Torch 增量与图显存随 CANN 版本和批大小浮动，下表取示意值 `peak_act = 2.30 GiB + non_torch = 0.90 GiB` 演示扣减闭环，而下方 3D 装机示例按工作台运行时模型估出更低的联合运行时开销，因此对应的单卡 KV 预算为 `49.113 GiB`；真机实录请看下一节 `Actual usage`）：

| 显存分配步骤（单张 `64 GiB` A2 视角） | `Qwen3-8B`（`BF16`，`TP=1` 单卡） | `Qwen3-30B-A3B`（`W8A8_DYNAMIC`，`TP=4 + EP=4, DP=1`） |
|---|---|---|
| **1–2. 总显存与实例预算（默认 $u=0.92$）** | 总计 `64.00 GiB`；预算 `58.88 GiB`，预算外留 `5.12 GiB` | 总计 `64.00 GiB`；每卡预算 `58.88 GiB`，预算外留 `5.12 GiB` |
| **3. 常驻权重 `weights_memory`** | `8.19B × 2 B ≈ 15.26 GiB`（默认 `weight_nz_mode=1` 保持 `ND`；设 `2` 才转 `FRACTAL_NZ`） | 本卡 32 专家与切分投影 INT8（转 `NZ`）+ 词表/门控 BF16 + 缩放系数 `≈ 7.40 GiB` |
| **4. 试跑激活峰值 `torch_peak_increase`** | 按单步批上限跑 1 次前向（示意 `2.14 GiB`） | A2 上 `EP=4`（每卡 32 专家）不满足 MC2 门槛（需 `EP≥16` 且每卡 `≤24` 专家），走全收集（AllGather）通信跑 1 次主试跑（示意 `2.30 GiB`） |
| **5. 非 Torch 净增量 `non_torch_increase`（含 HCCL）** | 单卡配置字段 `world(200M) + dp(50M)`；含 CANN 流实占示意 `0.60 GiB` | 逻辑 7 组配置字段和 `1,250 MiB`（去 `group_name` 差异的理论复用下界为 `450 MiB`）；实占示意 `0.90 GiB`，**已含在试跑差值内** |
| **6. 可用 KV 池与 `128 token` 切块** | 剩余 `40.88 GiB`；每 token `144 KiB`，每块 **`18.000 MiB`** $\to$ **`2,325` 块**（扣 1 空块剩 `2,324` 块） | 单卡剩余 `48.28 GiB`；每卡 1 个 KV 头对应 `24 KiB/tok`，每块 **`3.000 MiB`** $\to$ **`16,479` 块**（扣 1 空块剩 `16,478` 块） |
| **7. `ACL Graph` 与 `150 MiB` 裕度** | 自动路径下图显存从 `5.12 GiB` 预算外支付；建议值另扣 `150 MiB` | 自动路径下四卡录图从各自 `5.12 GiB` 预算外支付；建议值另扣 `150 MiB` |

第 5 级里的 **HCCL 通信域去重口径**值得单独看一眼（详见 [HCCL buffer](hccl-buffer.md)）：`v0.34.0` 普通通信组默认配 `200 MiB`，DP 组按 $\max(\lceil(\text{dp\_size}+1)\times 4 / 1\text{ MiB}\rceil, 50)$ 取保底 `50 MiB`。虽然 `_HCCL_PG_REGISTRY` 尝试按进程集合复用句柄，但 `create_hccl_pg_options` 会往嵌套字典 `Options.hccl_config` 写入各自的 `"group_name"`，导致 `TP=4, EP=4, DP=1` 下 `rank 0` 的 7 个逻辑组配置字段总和为 `1,250 MiB`（另有 `mc2` 组传 `pg_options=None` 由 `HCCL_BUFFSIZE` 控制）；只有去掉嵌套 `group_name` 差异时理论复用下界才降到 `450 MiB`。好在无论底层 CANN 实际落地多少兆字节，建组与试跑期仍在场的占用都已经包进 `non_torch_increase`，读启动日志绝不能重复再扣。

想换自己的模型、卡型、并行度或显存水位亲自试算一遍？可以直接拖动下方随文算尺，也可以跳到完整版 [推理工作台](#/tools) 配出完整启动命令，并一键送入 [3D 装机显存水位分解（Qwen3-30B-A3B · Atlas 800T A2 四卡部署示例）](#/hardware?vendor=ascend&model=atlas-800t-a2&level=2&deploy=eyJ2IjoxLCJtIjoicXdlbjMtMzBiLWEzYiIsImMiOiJhMi02NGciLCJ0cCI6NCwicHAiOjEsImRwIjoxLCJlcCI6MSwiciI6NCwiY2ciOjY0LCJ1IjowLjkyLCJ3Ijo3LjQwMywia3YiOjQ5LjExMywicnQiOjQuNDY2LCJvb20iOiJmaXRzIiwibW4iOiJRd2VuL1F3ZW4zLTMwQi1BM0ItVzhBOCIsInByIjoidzhhOF9keW5hbWljIiwibWwiOjQwOTYwfQ) 在 8 卡三维主板上直观查看每张卡的权重、KV 池与 $1 - u$ 余量水位：

```wiki-tool
tool: formula-ruler
mode: cold-start-budget
model: qwen3-8b
title: 随文活体算例标尺 · 7 级冷启动显存扣减与 1−u 余量
summary: 切换目标卡型、显存比例 u、模型与 TP 并行度，一行核对预算内权重/激活扣减后的剩余 KV 池与预算外 ACLGraph 录图安全余量。
```

### 切成块：各卡取最小，块数不等于并发数

`EngineCore` 收齐组内各卡上报的可用 KV 字节后，先按每块字节数各自整除，再**按最紧木桶取全组最小块数 `min_num_blocks`** 统一分配，并把富余卡多算出的空间按比例缩回——这样才能保证组内每张卡都装得下同一张块表。多 DP 部署下，每个 `EngineCore` 只在自己管辖的卡组内取最小，API 前端日志打印的则是各 DP 引擎块数相加的总和。

正式切块前还要顺序过三道门槛：① 若传了 `--num-gpu-blocks-override`，先按覆盖块数重写容量，并预扣 `BlockPool` 永久保留的 **1 个空块（null block）** 得到有效校验预算；② 有效预算 $\le 0$ 直接报 `No available memory`；③ 剩余空间连 1 条 `max_model_len` 满长请求都装不下，当场报错退出（多组规格见 [KV cache 规格](kv-cache-spec.md)）。

**切出来的物理块数绝不等于最大并发请求数（`max_num_seqs`）。** 物理块池装的是 token 槽位——例如 `Qwen3-8B` 单卡 `2,324` 块对应 `297,472` 个 token 槽位。如果线上全是 `512` token 短对话，先撞上天花板的是调度并发上限 `--max-num-seqs`（默认 `256`）；如果是 `32,768` token 长文档（每条占 `256` 块），9 条请求就会占去 `9 × 256 = 2,304` 块（仅余 `20` 块），第 10 条新请求进场放不下会先留在 `WAITING` 准入队列排队等待，而当已放行的 `RUNNING` 请求继续生成新词却申请不到增长块时，才会触发抢占重算（准入与抢占分界见[调度器](vllm-scheduler.md#边界与例外)）。

### Ascend 910B3 真机启动对账：60.96 GiB 实测基数、CANN 9.3.0 图池收敛与录图后越界

下面用 [Ascend 910B3 实测基线](../sources/ascend-910b3-measured-baseline.md)（`releases/v0.34.0`、`CANN 9.3.0`、同机 `INFO` 干净态）核对纸面估算：

1. **公式真实基数是 OS 可见的 `60.96 GiB`，不是标称 `64.00 GiB`。** `npu-smi` 虽标称 `65,536 MB`，但底层系统预留后 `acl.rt.get_mem_info` 暴露给 PyTorch 的整卡总显存只有 **`60.96 GiB`**（启动空闲 `60.54 ~ 60.56 GiB`）。`requested_memory = total_memory × u` 直接乘的是 **`60.96 GiB`**（默认 `u=0.92` 得 `56.08 GiB` 预算，预算外仅剩 **`4.88 GiB`**；调低到 `u=0.85` 得 `51.81 GiB` 预算 / `9.15 GiB` 预算外，`u=0.88` 得 `53.64 GiB`），标称与可见之间差出的 `3.04 GiB` 绝不可再手工二次扣除。

下表汇总 910B3 `v0.34.0` 真机启动的 6 组 `Actual usage` 对账（`rank 0` 实录，`BF16`、`max_model_len=32768`）：

| 910B3 真机配置（`v0.34.0` / `CANN 9.3.0`） | 权重 / 卡 | `peak_act` | `non_torch` | 可用 KV / 卡（总容量） | `ACLGraph` 图显存（录图耗时） |
|---|---:|---:|---:|---|---:|
| `Qwen3-8B` · `TP=1` (`u=0.85`, `FULL_AND_PIECEWISE`) | `15.29 GiB` | `1.25 GiB` | `0.04 GiB` | `35.24 GiB`（`256,512 tokens`） | **`0.60 GiB`** (`25–26s`) |
| `Qwen3-8B` · `TP=2` (`u=0.85`, `FULL_AND_PIECEWISE`) | `7.66 GiB` | `1.25 GiB` | `0.44 GiB` | `42.47 GiB`（`618,368 tokens`） | **`0.58 GiB`** (`41s`) |
| `Qwen3-8B` · `TP=4` (`u=0.85`, `FULL_AND_PIECEWISE`) | `3.84 GiB` | `1.25 GiB` | `0.44 GiB` | `46.28 GiB`（`1,347,968 tokens`） | **`0.53 GiB`** (`43–44s`) |
| `Qwen3-8B` · `TP=8` (`u=0.85`, `FULL_AND_PIECEWISE`) | `1.94 GiB` | `1.25 GiB` | `0.44 GiB` | `48.19 GiB`（`2,806,912 tokens`） | **`0.52 GiB`** (`46s`) |
| `Qwen3-30B-A3B` · `TP=4+EP=4` (`u=0.88`, `FULL_DECODE_ONLY`) | `14.27 GiB` | `1.24 GiB` | `0.46 GiB` | `37.68 GiB`（`1,646,208 tokens`） | **`0.48 GiB`** (`28s`) |
| `Qwen3-30B-A3B` · `DP=2+TP=4+EP=8` (`u=0.88`, `FULL_DECODE_ONLY`) | `7.52 GiB` | `1.24 GiB` | `0.56 GiB` | `44.32–44.33 GiB`（`1,936,512`/DP，双 DP `3,873,024`） | **`0.54 GiB`** (`35s`) |

2. **`CANN 9.3.0` + MRV2 图私有池大幅收敛，且扩 TP 触发 `non_torch` 跳变。** 从早期 `CANN 9.1.0` 历史快照（已归档工况占 `2.30 ~ 3.90 GiB`、`Qwen3-0.6B` 在 `u=0.90` 录图 OOM）升级至 `CANN 9.3.0` 与 `ModelAclGraphManager` 共享图池后，NPU 图显存大幅收敛至 **`0.36 ~ 0.60 GiB/卡`**——`Qwen3-8B` 随 `TP=1 → 8` 本地 KV 池由 `35.24` 扩至 `48.19 GiB`，图显存稳定收敛在 `0.60 → 0.52 GiB`，多卡 HCCL 通信域缓冲则使 `non_torch` 由单卡 `0.04 GiB` 跳增至 `0.44 ~ 0.56 GiB`；同时整图回放下的整池 KV `Slice` 已清零（`0.0%`），详见 [FlashAttention 页](ascend-flash-attention.md#真机剖析页交错-kv-视图与-cann-930-图模式零连续化闭环)与 [Tensor Parallel 页](tensor-parallel.md#ascend-910b3-实测qwen3-8b-从-tp1-扩到-tp8-为何出现负扩展)。
3. **先切 KV 池后录图的分配顺序不变（建议值额外扣除图显存 + `150 MiB` 安全余量）。** `Qwen3-0.6B` 在 `CANN 9.3.0` 上捕获 `FULL_AND_PIECEWISE` 图仅占 **`0.45 GiB`**（`FULL_DECODE_ONLY` `0.36 GiB`），故 `u = 0.82 / 0.85 / 0.90 / 0.92` 四档均零 OOM 通过；因 `capture_model()` 在划定 KV 池之后执行，`worker.py:1099-1144` 按“扣除图显存 + `150 MiB` 安全余量”给出比初始 KV 池低 `0.50 ~ 0.75 GiB` 的预算贴合值（例如 `0.6B u=0.92` 已划 `53.67 GiB` KV、热身后 `reserved 55.31 GiB`，日志字面提示 `--kv-cache-memory=56984454758` 即 `53.07 GiB`，正式 CLI 开关为 `--kv-cache-memory-bytes 56984454758`）。当同卡混部或超大档位图吃紧 `1 − u` 余量时，仍需下调 `u` 或锁定 `--kv-cache-memory-bytes`。
4. **排障后立刻关掉 `VLLM_LOGGING_LEVEL=DEBUG`。** `DEBUG` 级别会让每步 `execute_model()` 读取分配器计数并格式化日志，叠加 `ACL Graph` 输入指针遍历校验，910B3 `TP=8` 同机受控对照下 `c=1` 首字延迟（`TTFT`）从 `113.31 ms` 升至 `131.70 ms`（`+16.2%`），`c=16` 总吞吐从 `474.28` 跌至 `425.46 tok/s`（`-10.3%`）。

## 空闲显存变多，为什么量测反而失败

**整卡空闲显存的变化也受其他进程影响。** `NPUWorker` 在试跑末尾设了一条严格断言：`assert self.init_snapshot.free_memory > free_gpu_memory`，要求试跑结束时的整卡空闲显存必须严格小于启动快照时的值。因为容器只隔离进程视图，不隔离同一张物理 NPU 的 HBM——只要同卡另一个容器正好在 `init_snapshot` 和 `after_profile` 之间退出释放了一大块显存，整卡差分读数就会变成负数，导致量测失真：

```wiki-diagram
file: mem-prof-fig-external-interference
```

按图上方示意算一遍就秒懂：设拍启动快照时整卡空闲 `80 GiB`，本实例加载和试跑真实新增占用了 `+2 GiB`，但同卡另一个容器刚好退场释放了 `-10 GiB`：

$$M_{\text{free,after}} = 80 - 2 + 10 = 88\text{ GiB}, \qquad \Delta M_{\text{consumed}} = 80 - 88 = -8\text{ GiB}$$

整卡空闲显存反涨了 `8 GiB`，程序立刻判定量测基准已被外部污染，抛出 `Error in memory profiling` 断言错误中止启动——它和显存耗尽的 **OOM** 完全不是一回事。排查时先按[启动排障](inference-troubleshooting.md#启动依赖与加载还没到接请求这一步)确认报错停在量测断言而非加载/录图（注意 PyTorch `memory_reserved` 包含缓存池待复用块，不能只看 `memory_allocated`，分配器复用机制见[昇腾运行时调优](ascend-runtime-and-tuning.md#pytorch_npu_alloc_conf跨流显存提前复用-vs-禁切大块)），再用对照实验核实旁路进程是否启停；正确修法是隔离设备或错峰拉起，绝不能注释断言。

## 多模态输入的量测尺寸，等于运行时限制吗？

**传给试跑的多模态尺寸提示（profiling size hints），只决定启动时造多大的假图片/假视频去摸显存峰值，绝不会在运行期自动缩小用户发来的真实大图，也不会封顶视觉特征缓存。** 对照上图下半部分，参数 `--limit-mm-per-prompt` 里其实混着两类作用域完全不同的字段：

- **`count` 是运行期准入硬闸门**：例如单请求最多 `5` 张图或 `1` 段视频，超限请求会被直接拒收；
- **`width` / `height` / `num_frames` 只是 `profile_run()` 的假输入提示**：用来估算视觉或音频编码器的峰值激活（超模型上限时钳回有效最大值），**不会把线上真实高清图缩成 `512×512`**，也不决定运行期视觉编码器特征缓存管理器（`EncoderCacheManager`）的容量（机制见[多模态视觉编码与特征缓存](multimodal-encoder-cache.md)）。

因此，如果线上要接更高清的图片或更长的视频，必须在目标尺寸下实测峰值；想真正压低线上视觉开销，要改模型预处理器的像素上限，而不是把试跑尺寸填小。设备 HBM 和主机内存也应分开看。多模态预处理缓存放在宿主机动态随机存取内存（DRAM，由 `--mm-processor-cache-gb` 控制），调小 NPU 侧 KV 预算不会缩小主机侧缓存。

## 混合注意力和两种 MoE 路径怎样影响显存试跑

碰到两类特殊架构时，单次最大批试跑会露出盲区，昇腾为此做了专门处理：

- **先让小批通信路径分配缓冲。** MRV2 根据 PCP 配置算出试跑 token 数。如果它大于 `mc2_tokens_capacity`，且在门槛处会选 MC2 或 FUSED_MC2，运行器先关闭本次编译、按门槛跑一小批，再调用上游主试跑。这样能计入只在小批出现的通信缓冲。`VLLM_RANDOMIZE_DP_DUMMY_INPUTS` 开启且 DP 大于 1 时，两次都传入 `randomize_inputs=True`。
- **分清跳过的计算与常驻状态。** 主试跑跳过注意力计算，[稀疏注意力](sparse-attention.md)与[线性注意力](linear-attention.md)的实际工作区仍要压测。常驻状态按缓存规格参与规划，不能从试跑耗时反推占用。

历史双机 16 卡混合异构模型（128 + 8,192 双试跑、稀疏 MLA / KDA 早退、`64 GiB × 0.85` 扣出 `30.00 GiB / 3,855` 块及 `15%` 预算外余量）的完整计算过程已独立归档于 [GLM-5.3-Flash 分册六：显存双试跑与三项扣减](glm-5-3-flash-ascend-runtime.md#冷启动插件接线关键-patch-与三项显存扣减)，块数字节唯一出处见 [GLM 双机剩下的显存变成多少 KV cache](glm-5-3-flash-two-node.md#剩下的显存变成多少-kv-cache)。

## 试跑结束后还有哪些显存开销

沿图中的时间线看两个时刻。启动快照早于建组，量测时仍驻留的 HCCL 缓冲已计入非 Torch 增量。录图却晚于切池，要从自动预算以外的空间分配。

```wiki-diagram
file: mem-prof-fig-myths
```

例如 `u=0.92` 给整个实例划出 92% 的显存，剩余 8%（`910B3` 上约 `4.88 GiB`）还要容纳录图开销与快照前占用。虽然 `releases/v0.34.0`（`CANN 9.3.0`）已将常规静态图池收敛至 `0.36 ~ 0.60 GiB/卡`（使 `Qwen3-0.6B` 在 `u=0.82..0.92` 下全部顺利通过，不再重现早期 `CANN 9.1.0` 下 `3.90 GiB` 图占用导致的 `u=0.90` OOM），但切完 KV 池才录图的先后顺序并未改变（`worker.py:1144` 按扣除图显存加 `150 MiB` 安全余量给出低 `0.50 ~ 0.75 GiB` 的 `--kv-cache-memory-bytes` 预算贴合值），且从 `TP=1` 扩至 `TP≥2` 时 HCCL 通信缓冲还会使 `non_torch` 从 `0.04 GiB` 跳增至 `0.44 ~ 0.56 GiB`。若同卡有旁路进程争抢 `1 − u` 余量，录图阶段仍会首当其冲报错。

上游 `GPUWorker` 在 CUDA/ROCm 下可用 `VLLM_MEMORY_PROFILER_ESTIMATE_CUDAGRAPHS` 控制是否预扣图显存估值。昇腾 `NPUWorker` 的自动路径没有这项预扣。

## 如何选择自动比例与固定字节数

显存自动量测默认开启，三个核心调参入口按**从低到高**的优先级覆盖：

1. **自动比例路径（默认）**：不传 `--kv-cache-memory-bytes` 时，按 `--gpu-memory-utilization`（`v0.34.0` 默认 `0.92`，昇腾 `910B3` 建议按录图余量下调至 `0.85`～`0.88`）执行完整七级扣减，并在录图后输出 `Actual usage` 明细。
2. **显式单卡字节路径（`--kv-cache-memory-bytes`）**：传入每卡正整数（非 TP 合计）时，跳过按 $u$ 自动扣减并打印 `skipping memory profiling`，但 **`profile_run()` 仍会照常执行以完成编译**，且启动快照空闲 $\ge M_{\text{total}} \times u$ 校验依然生效。 两条路径都会先调用 `_scale_kv_cache_memory_for_multi_group`，然后再应用卸载和 KVPP 约束。日志里的手填字节数可能大于最终上报值。
3. **块数强制覆盖路径（`--num-gpu-blocks-override`）**：进入 `EngineCore` 规划阶段时，只要该值非 `None`（传 `0` 同样会被视作生效并因非正容量报错），就直接按覆盖块数重写校验容量（不等页大小混合模型禁用）。

**为什么手填 30 GiB 也可能上报更少？** 假设两组每块各需 2 MiB 和 1 MiB。上游按较大的 2 MiB 换算块数，若运行器给每层独立分配，实际每块要 3 MiB。Worker 因而按最大组与各组总量之比上报 `30 × 2 / 3 = 20 GiB`，让算出的块数能装进原来的 30 GiB。

已经共享物理存储的 DeepSeek V4/V4.1、GLM5 Next（`glm5_next`）以及满足共享条件的紧凑布局不重复缩放。配置了 `hisparse_config` 时，HiSparse 走独立的共享内存分配路径，使用 `AscendStoreConnector` 时还要扣除设备缓冲对齐余量。

下面是一组可直接落地的 `Ascend 910B3` 启动与日志核对命令（昇腾在线服务 `--max-num-batched-tokens` 默认 `2048`，多模态试跑尺寸通过 `--limit-mm-per-prompt` 传入，主机预处理缓存用 `--mm-processor-cache-gb`）：

```bash
# 1) 首轮自动量测启动：910B3 留出 15% 预算外余量（约 9.15 GiB）承接纯解码录图
vllm serve /models/Qwen3-8B \
  --gpu-memory-utilization 0.85 \
  --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
  --max-num-batched-tokens 4096 2>&1 | tee serve.log
```

```bash
# 2) 首轮启动完成后，一行提取 7 级实测明细与两档建议字节数
grep -E "Free memory on device|Actual usage:|Available KV cache memory|kv-cache-memory" serve.log
```

拿上节 910B3 `Qwen3-8B TP=1`（`u=0.85`、`FULL_AND_PIECEWISE`）的真实输出对照，就能看清两档建议值为什么一大一小：总可见显存 `60.96 GiB`、启动空闲 `60.54 GiB`、预算 `51.81 GiB`；实测权重 `15.29` + 激活 `1.25` + 非 Torch `0.04` + 图显存 `0.60` = `17.18 GiB`，再扣 `150 MiB` 安全垫后，日志给出 **`34.49 GiB`**（严守 `51.81 GiB` 预算线，因扣进了 `0.60 GiB` 图显存与安全垫所以小于首轮的 `35.24 GiB`）与 **`43.22 GiB`**（吃满 `60.54 GiB` 初始空闲显存）两档建议。确认同配置重启锁定时，再取保守值固化（注意日志文案字面印成 `--kv-cache-memory=...`，CLI 参数名应写 `--kv-cache-memory-bytes`）：

```bash
# 3) 同配置重启固化单卡 KV 池（须用整数二进制单位如 34G 或精确字节数，禁止 34.5G 或 0）
vllm serve /models/Qwen3-8B \
  --gpu-memory-utilization 0.85 \
  --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
  --max-num-batched-tokens 4096 \
  --kv-cache-memory-bytes 34G
```

## 从启动失败的位置找原因

| 症状 / 高频踩坑 | 真实根因与边界条件（`v0.34.0` 主基线） | 排查顺序与处置方式 |
|---|---|---|
| **切完 KV 后在 `capture_model()` 录图阶段报 OOM** | 预算外 $1 - u$ 余量不够承接 `npugraph_memory_bytes`（小模型或大 TP 下本地 KV 池膨胀反而推高 FIA 捕获工作区）；注意 `Actual usage` 日志仅在 `capture_model()` 成功返回后才会打印，OOM 时尚未输出 | 先对照录图前已打印的 `Available KV cache memory`，调低 `--gpu-memory-utilization`（如 `0.85` / `0.82`）或临时加 `--enforce-eager` 让服务先顺利启服，再读成功启动后的 `Actual usage` 明细决定是否收敛捕获档位 |
| **报错 `Error in memory profiling. Initial free memory ...`** | 同卡其他容器/进程在试跑窗口内释放显存，违背 `init_snapshot.free_memory > free_gpu_memory` 严格递减断言（基准污染，非 OOM） | 核查同卡并发任务，独占卡或错峰拉起，绝不注释断言 |
| **报错 `Free memory on device ... less than desired`** | 拍 `init_snapshot` 时同卡已有残留进程占走超过 $1 - u$ 显存（即便传了 `--kv-cache-memory-bytes`，此项仍按 $u$ 校验） | `npu-smi info` 清理残留进程，或按可用空闲调低 $u$ |
| **传了 `--kv-cache-memory-bytes 0` 或小数二进制单位 `30.5G`** | `NPUWorker` 用真值判断，传 `0` 会回落自动量测但静默吞掉 `Actual usage` 建议日志；解析器拒绝带小数的二进制单位（`30.5G` 报错、`30G` 或 `32.7g` 合法） | 整数 GiB 写 `33G`（或 Python 传 `33 * 1024**3`），取消固化直接删掉该参数而非传 `0`；日志字面打印 `--kv-cache-memory` 时 CLI 仍应写 `--kv-cache-memory-bytes` |
| **报 `No available memory` 或装不下 1 条 `max_model_len`** | 扣完三项与 1 个永久 `null block` 后余量 $\le 0$ 或不足单条满长序列；或 `--num-gpu-blocks-override 0` 触发非正容量 | 调小 `--max-model-len` / `--max-num-batched-tokens`、增加并行卡数或移除测试用 `num-gpu-blocks-override` |
| **线上开启 `VLLM_LOGGING_LEVEL=DEBUG` 导致延迟与吞吐劣化** | 每步 `execute_model()` 额外读取分配器统计并叠加 `ACL Graph` 输入指针校验（910B3 `TP=8` 实测 `c=1` TTFT `+16.2%`、`c=16` 吞吐 `-10.3%`） | 生产环境切回 `INFO`，排障完毕立即撤销 `DEBUG` |

## 对照源码

### 源码位置

正文以 `vllm-ascend@4fdaeb39` 与 `vllm@62d4bc3c` 为准，和 `main` 的差异见版本切片。

- `NPUWorker` 的启动快照、显式与自动预算、多组修正、录图后 `150 MiB` 建议余量见[C1]。MRV2 的 MC2 小档试跑见[C2]，上游主试跑见[C12]，加载计量见[C13]。HCCL 复用键见[C3]。
- `MemorySnapshot` 与 `memory_profiling` 见[C4]。`CacheConfig.resolved_gpu_memory_utilization` 见[C5]。`kv_cache_planning.py` 处理块数覆盖、预留空块和 `min_num_blocks` 对齐[C6]。
- **官方文档、社区复现与 910B3 真机证据**：多模态试跑尺寸与运行期边界见 `docs/configuration/conserving_memory.md` [S7]；同卡容器释放显存触发断言复现见 [issue #56830](https://github.com/vllm-project/vllm/issues/56830) [S8]；910B3（`v0.34.0` / `CANN 9.3.0`）真机 `60.96 GiB` OS 可见容量、`Actual usage` 六组对账（含 `Qwen3-8B TP=1` `34.49 / 43.22 GiB` 建议值）、`Qwen3-0.6B` `u=0.82..0.92` 图池收敛与录图后越界对账及 `TP=8` `DEBUG` 受控对照见三段真机快照 [M9][M10][M11]。
- **口径与待核边界**：`Qwen3-8B`（`15.26 GiB`、`18.000 MiB/块`）与 `Qwen3-30B-A3B`（`3.000 MiB/块`、`1,250` vs `450 MiB` 字段和）由模型配置与通信域规则静态推出 [D]；标尺表激活/非 Torch 示意值与 `80 / 2 / 10 / 88 GiB` 为教学示意设定 [A]；`CANN 9.3.0` 共享图池内逐算子工作区复用份额及 `DEBUG` 下日志计数与指针校验各自的子项占比仍属待核项 [I]。
