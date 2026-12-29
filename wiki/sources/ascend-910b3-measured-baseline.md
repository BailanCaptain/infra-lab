---
id: ascend-910b3-measured-baseline
title: Ascend 910B3 真机实测与六大劣化来源基线（v0.30.0）
type: source
origin: drop
summary: >-
  归档单卡与八卡 Ascend 910B3（昇腾软件栈 CANN 9.1.0、vllm-ascend 0.30.0 正式版 c09d3e20）实测快照、算子与通信剖析、显存对账及六类劣化证据；历史 main 快照（8d6180e2）仅作局部源码对照。
aliases:
  - Ascend 910B3 实测基线
  - 910B3 真机实测
  - 910B3 性能劣化根因
  - KV 整池连续化实测
  - Ascend 910B3
  - 910B3 实测
  - 910B3 基准
  - CANNLab 910B3
  - MatMulV3
  - QuantBatchMatmulV3
chapters:
  - '10'
  - '15'
order: 5
sources:
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L3-L258
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L260-L292
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L294-L703
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L950
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L952-L1077
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1079-L1390
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1392-L1462
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1464-L2441
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L109-L118'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L571-L586'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L660-L715'
  - 'vllm-ascend@c09d3e20:vllm_ascend/attention/attention_v1.py#L823-L873'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L5054-L5076'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/model_runner_v1.py#L5884-L5931'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L279-L286'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L599-L635'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L762-L778'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L905-L928'
  - 'vllm-ascend@c09d3e20:vllm_ascend/utils.py#L373-L386'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L879-L884'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/device_op.py#L212-L224'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L282-L291'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_forward_context.py#L297-L315'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/fused_moe/moe_comm_method.py#L156-L184'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/fused_moe/prepare_finalize.py#L453-L465'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ops/fused_moe/prepare_finalize.py#L552-L569'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/acl_graph.py#L275-L319'
  - 'vllm-ascend@c09d3e20:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/base_worker.py#L110-L120'
  - 'vllm-ascend@c09d3e20:vllm_ascend/model_executor/warmup/nz_warmup.py#L30-L81'
  - 'vllm-ascend@c09d3e20:vllm_ascend/model_loader/rfork/safety.py#L9-L18'
  - 'vllm-ascend@8d6180e2:vllm_ascend/worker/v2/model_runner.py#L322-L353'
  - 'vllm-ascend@8d6180e2:vllm_ascend/worker/v2/attn_utils.py#L856-L888'
  - 'vllm@ced6857a:vllm/v1/worker/gpu_model_runner.py#L6888-L6932'
  - 'vllm@ced6857a:vllm/v1/engine/core.py#L2210-L2225'
  - 'vllm-ascend@8d6180e2:vllm_ascend/worker/v2/attn_utils.py#L2214-L2234'
  - 'vllm-ascend@c09d3e20:examples/disaggregated_prefill_v1/load_balance_proxy_server_example.py#L819-L836'
verified: []
evidence: M
rawSources:
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
relations:
  - to: tensor-parallel
    kind: builds-on
    note: 提供 Qwen3-8B 单卡至八卡 TP 扩展与 HCCS AllReduce 微基准实测数据
  - to: acl-graph
    kind: builds-on
    note: 提供 FULL_AND_PIECEWISE 录图显存随 TP 增长、u=0.90 捕获期 OOM 与 Eager 劣化实测
  - to: expert-parallel
    kind: builds-on
    note: 提供 Qwen3-30B-A3B 四卡 TP4+EP4 与八卡 DP2+TP4+EP8 的真权重分片和吞吐对照
  - to: pd-disaggregation
    kind: builds-on
    note: 提供 MooncakeConnectorV1 ADXL 同机 1P1D/2P2D/4P4D 闭环与短输入劣化实测
  - to: sleep-mode
    kind: builds-on
    note: 提供 level 1/2 休眠唤醒耗时、显存净残留与 weight_nz_mode 唤醒守卫报错标本
  - to: v034-release-baseline
    kind: builds-on
    note: 保留 Ascend 910B3 在历史 v0.30.0 上的显存基数、配置守卫报错标本与运行期劣化实证，供升级至 v0.34.0 时对照
  - to: inference-benchmarking
    kind: builds-on
    note: 提供单卡 /v1/chat/completions 与八卡 /v1/completions 的 TTFT、TPOT、吞吐实测数据与对比口径边界
  - to: inference-performance-analysis
    kind: builds-on
    note: 提供 AI Core / Vector Core 算子微观 Profiler 占比、整池 KV Slice 热点剖析与 DEBUG 热路径开销实测
  - to: cpu-binding
    kind: builds-on
    note: 提供 192 vCPUs 八 NUMA 宿主机指纹，以及 DP=2+TP=4+EP=8 下绑核回退 global-slice 的实机观测
  - to: kv-cache-memory-profiling
    kind: builds-on
    note: 提供 npu-smi 65,536 MB 与 acl.rt.get_mem_info 60.96 GiB 显存基数差额，以及多拓扑可用 KV 容量与录图期 OOM 实测
contradicts: []
updated: '2026-11-23'
---

> **显式例外 C（历史硬件实测归档）**
> 本页记录 `Ascend 910B3` 在 `v0.30.0`（`vllm-ascend@c09d3e20` + `vllm@ced6857a`）上的实测结果。Stage 4 完成 `v0.34.0` 与 `main` 的真机复测前，原始数据和来源按采集时的版本原样保留，供追溯硬件与软件环境。请勿将这些数值直接用于 `v0.34.0` 的现役基线结论。

## 硬件与软件基线指纹

本档案汇总单卡与八卡昇腾 NPU `Ascend 910B3`（A2 代际，配套软件栈 CANN 9.1.0、集合通信库 HCCL）在 `vLLM 0.30.0`（`ced6857a`）+ `vllm-ascend 0.30.0`（`c09d3e20`）下的真机采集记录。现行版本的升级注意事项见 [`v0.34.0` 正式版升级与避坑清单](../concepts/v034-release-baseline.md)。文中历史 `main@8d6180e2` 快照仅作 V2 源码路径对照，未做同机重测。性能剖析器（Profiler）CSV、压测 JSON、启动显存日志与故障栈均摘录固化在本页绑定的只读 `raw` 快照文件内，该绑定快照本身已通过 SHA-256 校验（未另附各原始采集文件的独立哈希清单）。

| 维度 | 实测指纹 | 阅读各页时的计量边界 |
|---|---|---|
| NPU 与可见显存 | `8 × Ascend 910B3`；`npu-smi 25.5.0` 板级标称 `65,536 MB`/卡（空载占 `3,426~3,453 MB`）；进程可见总容量 `acl.rt.get_mem_info` 为 **`60.96 GiB`**（启动空闲 `60.57~60.59 GiB`） | [KV cache 显存预算](../concepts/kv-cache-memory-profiling.md)按显存预算比例 `u` 计算 `total × u` 时，基数是 **`60.96 GiB`** 而非 `64.00 GiB`；差额 `3.04 GiB` 为底层预留（主机分账见[主机内存、大页与 IPC 稳态](../concepts/host-memory-and-hugepages.md)） |
| 宿主机拓扑 | 八卡为 `192 vCPUs` `TaishanV110` `aarch64`（`8 Sockets / 8 NUMA`，即 8 个非一致内存访问域、每路 24 核，`2,400 MHz` 禁睿频，`1.4 TiB` RAM）；单卡暴露 `16 vCPUs`（`2 Sockets / 2 NUMA`） | 禁睿频 `2.4 GHz` ARM 核对逐算子即时下发（Eager，不录图）敏感，绑核见 [CPU 绑核](../concepts/cpu-binding.md)；单卡与八卡对比还须区分输入长度差异 |
| 软件与通信栈 | 固件驱动 `HDK 25.5.0` · `CANN 9.1.0` · `Python 3.11.4` · `torch 2.10.0` · `torch_npu 2.10.0.post7` · `vllm/vllm_ascend 0.30.0` · `Mooncake` 昇腾直连传输层 ADXL | 四卡 `TP=4` 微基准走机内高速互联 `HCCS`（单次 `16 MiB` 输出张量，环网传输量 transit `25.17 MB` @ `17.63~17.93 GB/s`），未走跨机以太网 RDMA（`RoCE`） |
| 基准口径差异 | 单卡张量并行 `TP=1` 调 `/v1/chat/completions`（`24~40` 输入 token，取中位数）；八卡调 `/v1/completions`（均值 `262` 输入 token、取均值，产 `128/512/2,048` 输出 token） | 指标见[推理测量](../concepts/inference-benchmarking.md)：本表 `TTFT` 为客户端压测口径的首 token 时延，`TPOT` 为每输出 token 平均间隔，吞吐列为输出吞吐（output tok/s）；八卡 `TP=2→4→8` 同脚本同输入，跨单卡与八卡可对照稳态 128 步 `TPOT`，`TTFT` 受输入长度影响不可混作单变量 A/B |

## 算子微观剖析与全拓扑端到端账本

在矩阵行数 `M=2048`、乘加内维 `K=4096`、输出列数 `N=4096` 的 3 次活跃采样微基准中（芯片内含向量核 `AIV` 与矩阵核 `AIC`，`mte2/mte3` 分别为搬入/搬出占比，分析方法见[性能分析](../concepts/inference-performance-analysis.md)）：

- **BF16 `AddRmsNorm`**（`AI_VECTOR_CORE / 40`）：均值 **`63.58 µs`**（`63.04 ~ 64.00 µs`），向量计算占比 `aiv_vec_ratio` **`74.4% ~ 75.2%`**，搬入 `aiv_mte2_ratio` `18.0% ~ 18.9%`、搬出 `aiv_mte3_ratio` `26.8% ~ 27.0%`。大批量融合残差归一化下，FP32 均值与倒数平方根向量算术占 AIV 主导。
- **BF16 `MatMulV3`**（`AI_CORE / 20`）：均值 **`256.61 µs`**（`256.12 ~ 257.10 µs`），矩阵单元利用率 `cube_utilization` **`96.82% ~ 97.01%`**。乘加占比 `aic_mac_ratio` **`95.4%`** 与搬入占比 `aic_mte2_ratio` **`82.4%`** 流水重叠，二者非互斥墙钟占比。
- **8 位整数量化（W8A8）动态量化链**：`DynamicQuant`（`AIV / 40`，**`31.79 µs`**）接 `QuantBatchMatmulV3`（混合核模式 `MIX_AIC / 20+20`，**`195.61 µs`**，`cube_utilization` `91.17% ~ 92.85%`）。纯矩阵乘较 BF16 快 **`1.312×`**；未与前序归一化融合时，独立 `DynamicQuant` 的二次读写将两算子合计提速压至 **`1.128×`**（连同该组 `AddRmsNorm = 65.04 µs` 整段合计 `292.45 µs`，相对 BF16 整段 `320.19 µs` 为 `1.095×`）。
- **四卡 `TP=4` 归约微基准**：[张量并行（TP）](../concepts/tensor-parallel.md)下 `MatMulV3`（`[2048, 1024] × [4096, 1024]ᵀ`）降至 **`70.57 µs`**（省约 `186 µs`），紧随的 `hcom_allReduce_` 耗时 **`522.66 ~ 525.10 µs`**，算通重叠为 **`0.0 µs`**。

下表汇总 8 组服务态实测（`Qwen3-8B` 设 `u=0.85`、`max_model_len=32768`；混部 `Qwen3-30B-A3B` 设 `u=0.88`；`non_torch` 为非 PyTorch 运行时占用，`c` 为并发请求数；压测延迟与吞吐均采自 `INFO` 干净态，前四行启动对账与录图耗时采自绑定快照中开启 `DEBUG` 的启动日志）：

| 模型与并行拓扑 | 权重/卡 | `non_torch` | 可用 KV/卡 | KV 总容量 (`tokens`) | 图显存 (快照录图耗时) | `c=1` TTFT / TPOT (`ms`) | `c=16` TTFT / TPOT (`ms`) | `c=16` 输出吞吐 (`tok/s`) |
|---|---|---|---|---|---|---:|---:|---:|
| `Qwen3-8B` · `TP=1` | `15.29 GiB` | `0.03 GiB` | `36.29 GiB` | `264,192` | `2.59 GiB` (`28s`) | `73.24` / **`78.54`** | `222.17` / `80.77` | **`195.28`** |
| `Qwen3-8B` · `TP=2` | `7.66 GiB` | `0.43 GiB` | `43.52 GiB` | `633,728` | `2.93 GiB` (`40s`) | `125.84` / **`87.12`** | `467.10` / `89.94` | `171.13` |
| `Qwen3-8B` · `TP=4` | `3.84 GiB` | `0.43~0.44 GiB` | `47.35 GiB` | `1,379,200` | `3.10 GiB` (`40s`) | `124.14` / **`90.57`** | `430.48` / `92.34` | `167.30` |
| `Qwen3-8B` · `TP=8` | `1.94 GiB` | `0.44 GiB` | `49.27 GiB` | `2,869,888` | `3.21 GiB` (`43s`) | `139.07` / **`94.42`** | `515.60` / `95.73` | `160.38` |
| `Qwen3-30B-A3B` · `TP=4+EP=4` | `14.27 GiB` | `0.45 GiB` | `38.73 GiB` | `1,692,032` | `2.30 GiB` (`67s`) | `331.10` / **`77.90`** | `591.19` / `84.40` | **`179.70`** |
| `Qwen3-30B-A3B` · `DP=2+TP=4+EP=8` | `7.52 GiB` | `0.55 GiB` | `45.21 GiB` | `3,950,336` (`双 DP`) | `2.64 GiB` (`83s`) | `445.66` / **`96.36`** | `981.17` / `99.78` | `149.45` |
| `Qwen3-8B` · `2P+2D` (`Eager`) | `7.66 GiB` | — | — | — | 未录图 | `763.42` / **`150.59`** | `2,343.86` / `160.15` | `88.53` |
| `Qwen3-30B-A3B` · `4P+4D` (`Eager`) | `14.27 GiB` | — | — | — | 未录图 | `728.07` / **`307.83`** | `3,064.87` / `325.09` | `45.59` |

## 六类实测劣化的物理与源码根因

### 1. 整池 KV 非连续物化与稠密 TP=1→8 单调负扩展

在 `vllm-ascend@c09d3e20` 中，未开解码上下文并行（`use_dcp`）、稀疏/压缩缓存、稀疏 KV 卸载与 `xlite_graph_config`，且不强制连续分页布局的标准全注意力层，会分配单块共享显存 `[2, num_blocks, block_size, kv_heads, head_dim]`，并用步长视图函数 `torch.as_strided` 将前两维步长设为 `(H, 2H)`（`main` V2 按物理页字节步长派生第二维步长，可含对齐填充）。单独取出 `kv_cache[0]` 与 `kv_cache[1]` 后跨页不连续，线上日志记录 `shape=(2,2064,128,8,128)`、`stride=(131072,262144,1024,128,1)`、`k_contiguous=False v_contiguous=False`。

在两份 Eager 剖析轨迹中，Decode 阶段的融合推理注意力算子 `aclnnFusedInferAttentionScoreV3`（简称 `FIA`）在内部调 `aclnnContiguous`（设备切片复制核 `aclnnContiguous_SliceAiCore_Slice`，简称 `Slice`）。它无视 `block_table` 实际命中的少量历史块，**每层每步把整个已分配物理 KV 池完整复制一遍**：

- **`Qwen3-8B`（36 层，`u=0.75`，`1,678` 块）**：两个 Decode 步共触发 **`144/144` 次**整池大 `Slice`（每步 `36 × 2 = 72` 次，单次 `593.60~691.48 µs`，共 `92.3106 ms`，占设备算子总时间 **`62.220%`**；全部 290 次 `Slice` 占 `62.463%`）。两步各耗 **`46.1552 ms` 与 `46.1554 ms`**，每步最低读写达 **`58.992 GiB`**（折合 `1.372 TB/s`）；108 次真正的 `FIA` 核合计仅 **`2.356 ms`**，首步 Prefill 未触发整池 `Slice`。
- **2 层裁剪 MoE（`u=0.60`，`66,139` 块）**：空闲显存集中分给 2 层后，单层 K 或 V 视图达 `8.074 GiB`；采样窗口内 8 次整池 `Slice` 单次耗时 **`13.45~13.67 ms`**（合计 `108.50288 ms`），占设备算子总时间的 **`95.990%`**（全部 18 次 `Slice` 占 `96.012%`）。注意两组轨迹同时改变了模型、层数、KV 头布局与 `u`，原始记录直接证明两条 Eager 轨迹均发生整池复制及其各自耗时占比；在固定精度、页形状与 KV 头宽的静态条件下，整池复制的**字节数**随已分配物理块数线性增长。
- **线上完整图（`FULL`）平台期与负 TP 扩展的条件外推边界**：线上日志确认单请求 Decode 运行 `FULL` 图（`npu_fused_infer_attention_score.out`，见 [ACL Graph](../concepts/acl-graph.md)）。**若**图内重放同等整池连续化且维持 Eager 有效带宽（条件外推，尚无线上 `FULL` 设备时间线实测），固定 `u=0.85` 将 `TP` 从 `1` 扩到 `2/4/8` 时，每卡本地 K+V 容量反从 `36.28 GiB` 增至 `43.52 / 47.35 / 49.27 GiB`（条件外推复制耗时 `56.77 → 68.09 → 74.09 → 77.09 ms`）。再叠加多卡 TP 下源码存在的 **72 个行并行 `AllReduce` 位置**（`0.0 µs` 重叠仅在独立 `16 MiB` 微基准中测得，线上重叠待测），这组候选解释与两项实测现象一致：`TP=1→8` 下 `TPOT`（`78.54 → 94.42 ms`）与 `c=16` 吞吐（`195.28 → 160.38 tok/s`）单调劣化；`TP=1` 从 `c=1→16` 时 `TPOT` 仅增 `+2.23 ms (+2.84%)`，吞吐跃升 `15.3×`。

### 2. 4P4D / 2P2D 叠加 Eager 等配置下 MoE Decode 持续步延迟劣化 3.952×

`Qwen3-30B-A3B` 从四卡混部 [ACL Graph](../concepts/acl-graph.md) 切至八卡 4 预填充配 4 解码（`4P4D`）[PD 分离](../concepts/pd-disaggregation.md)（同时改变拆池拓扑、双端 `--enforce-eager`、`prefix_caching=False`、`max_model_len=16384` 与 `u=0.88→0.85`）后，`c=1` `TPOT` 从 **`77.90 ms` 升至 `307.83 ms`（`3.952×`，净增 `+229.93 ms`）**，`c=16` 吞吐从 `179.70` 跌至 `45.59 tok/s`；稠密 `Qwen3-8B`（`TP=2` 混部 Graph 对 `2P2D` Eager）的 `c=1` `TPOT` 从 `87.12 ms` 增至 `150.59 ms`（`1.729×`）。跨实例 KV 移交每请求只发生一次（`30B c=1` 最慢 rank 传输段仅 `16.64 ms`），其余 127 个生成步按 `127 × (307.83 − 77.90) ms` 推算的累计输出间隔差额达 **`29.20 s`**；纯 Eager 与纯 PD 各自的设备分项份额仍待同拓扑控制变量实验拆分。

### 3. 均匀 262-token 负载下 2P2D（8B）与 4P4D（30B）首 token 放大 6.07× / 2.20×

`0.6B` `1P1D` 仅作 `18+40` token 功能闭环，无性能对照。四卡 `2P2D`（8B）与八卡 `4P4D`（30B）在无长短混杂的 `262-token` 均匀输入 + `128-token` 输出下，各次离散运行采样时刻观测到 P 池均处于 `Running: 0`（8B `8/8` 次采样、30B `7/7` 次采样），显示该均匀短输入负载下 P 池在 Decode 阶段高度空闲（属于离散采样窗口的瞬时观测，不代表全周期持续零利用）。同时，示例代理串行发 P 端 `do_remote_decode=True, max_tokens=1` 再起 D 端二次建流：`8B` D 端每请求拼装 `216` 段离散块地址（`27 MiB/rank`，`c=1` 传输段 `207.49 / 346.74 ms`），且原始日志计得大量 `Dest buffer device_id >= endpoint count ... falling back` 回退告警（8B `4,991` 行、30B `19,941` 行，快照保留代表性摘录）。在上述组合条件下观测到 `c=1` `TTFT` 为 `763.42 ms`（8B，`6.07×`）与 `728.07 ms`（30B，`2.20×`），各项独立份额待单变量拆分。

### 4. Qwen3-30B-A3B 扩至 DP=2+TP=4+EP=8 在 c≤16 出现负扩展

运行指标证实请求已均分至双 DP（`c=1` 为 `1/0`，`c=4` 为 `2/2`，`c=16` 为 `8/8`）。[专家并行（EP）](../concepts/expert-parallel.md)下路由专家权重精确减半（`54.000 GiB ÷ 8 = 6.750 GiB`），叠加非专家 `0.7652 GiB` 后单卡总权重由 `14.2652` 降至 **`7.5152 GiB`**（下降 `47.32%`），双引擎合计解锁 `3,950,336 tokens` KV 容量。在 A2 无 LoRA 下，`ep_world_size = 4` 与 `8`（均 `< 16`）都选 **`ALLGATHER`**，其中 `dp_size > 1` 的八卡组还须执行跨 DP gather 与 reduce-scatter，空闲 DP 在 `c=1` 时运行 dummy batch 同步推进。`c=16` 时每 DP 分得 8 个并发请求，日志记录前缀命中率由单引擎 `25.5%` 变为双引擎 `16.3%` / `17.8%`，且 [CPU 绑核](../concepts/cpu-binding.md)缺少设备亲和拓扑时回退全局切片 `global-slice`；组合条件下总吞吐从 `179.70` 降至 `149.45 tok/s`（单卡 `44.93 → 18.68 tok/s`，池隔离与通信各自贡献未单独隔离）。

### 5. DEBUG 日志热路径开销与三类启动配置陷阱

- **日志 `VLLM_LOGGING_LEVEL=DEBUG` 采样开销**：源码确认 `worker.py` 在 DEBUG 分支每步读取 `torch.npu.memory_reserved()` / `memory_allocated()` 并打印（`TP=8` 达 `3,312` 行，下发边界见 [CANN Runtime 与任务下发调优](../concepts/ascend-runtime-and-tuning.md)），同时 `acl_graph.py` 执行输入 `data_ptr()` 遍历校验。单样本对照中，`TP=8 c=1` 的 `TTFT` 从 `139.07 ms` 升至 `193.98 ms (+39.48%)`，单样本差额未继续拆分到上述两处分支。
- **图显存随 TP 逆向增长与 `u=0.90` 捕获期显存耗尽（OOM）**：`Qwen3-0.6B` 在 `u=0.90` 下跑完 `profile_run()`（分配 `53.47 GiB` KV、`500,480 tokens`）及 35 档 `PIECEWISE` 后，在 `FULL` Decode `1/35` 的 `FIA` 内因申请 `1.98 GiB`（仅剩 `1.71 GiB`）触发 OOM（`u=0.82` 成功录图占 `3.90 GiB`）。`Qwen3-8B` 随 `TP=1→8` 每层本地 KV 视图从 `1.008 GiB` 扩至 `1.368 GiB`，捕获前后设备空闲显存差值反从 **`2.59 GiB` 升至 `3.21 GiB`**。
- **Sleep Mode 守卫、冷启动微基准与静态量化校验**：默认 `weight_nz_mode=1` 下 BF16 普通权重本不转昇腾分形格式 `FRACTAL_NZ`，但 `worker.py:279-286` 在 [Sleep Mode](../concepts/sleep-mode.md) 的 `wake_up()` 中只要该值非零即抛 `ValueError: FRACTAL_NZ mode is enabled`。显式设 `weight_nz_mode=0` 后 `2.482s` 唤醒成功（较 `95.83s` 冷初始化快 `38.61×`，板级占用从 `55,740 MB` 降至 `6,211 MB`，较空载 `3,453 MB` 净留 `2.693 GiB`），且开启 Sleep 会使 [RFork](../concepts/rfork.md) 安全检查回退默认加载。八进程并发导入预编译字节码 `.pyc` 耗时从 `24.311s` 降至 `12.598s`（省 `11.713s`）；首次 `npu_format_cast(NZ)` 懒加载耗时 `7.1618s`（二次 `0.0007s`）。未量化分组查询注意力（GQA）模型传 `--kv-cache-dtype int8`（8 位整数 KV 缓存量化，简称 C8，见 [KV cache 量化](../concepts/kv-cache-quantization.md)）在 `attention_v1.py:583` 抛静态量化权重缺失异常，`MooncakeConnectorV2` 在 `base_worker.py:116` 拒绝 `kv_both` 双角色。

## 对照源码

- 不可变真机摘录分节：来源 1–2 为硬件指纹与 AI Core 微基准 CSV；来源 3–4 为整池 KV `Slice` 日志与 `Qwen3-8B` `TP=1..8` 对账及 HCCS 矩阵；来源 5–6 为 `30B-A3B` 并行对照与 `1P1D/2P2D/4P4D` 分离服务；来源 7–8 为 Sleep / 冷启动微基准与五份真实报错栈标本。
- GQA 共享单块非连续 KV 分配守卫与 `FIA` 视图：来源 9、11、12、13、14、21，以及 `main` V2 页步长视图与调用点来源 32、35。
- 显存对账、DEBUG 分配器计数、录图耗时/显存统计与 Sleep `weight_nz_mode` 守卫：来源 15、16、17、18、19、27、30、33。
- A2 MoE `ep_world_size < 16` 选择 `ALLGATHER`、跨 DP gather/reduce-scatter 与空闲 DP dummy batch：来源 22、23、24、25、26、34。
- 示例代理串行 `do_remote_decode` 请求拼装、PD 整除断言、`MooncakePullConnector` 单角色校验、GQA 静态 C8 校验与 NZ 预热演进：来源 10、20、28、29、31、36。
