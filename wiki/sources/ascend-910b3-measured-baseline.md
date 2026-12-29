---
id: ascend-910b3-measured-baseline
title: Ascend 910B3 真机实测与性能归因基线（v0.34.0）
type: source
origin: drop
summary: >-
  归档单卡与八卡 Ascend 910B3（昇腾软件栈 CANN 9.3.0、vllm-ascend 0.34.0 正式版 4fdaeb39、vllm 62d4bc3c）同机真机实测快照、算子与集合通信剖析、启动显存七级对账及两项历史混杂项闭环证据。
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
legacyAnchors:
  六类实测劣化的物理与源码根因: 五类实测现象的物理与源码根因
  2-4p4d--2p2d-叠加-eager-等配置下-moe-decode-持续步延迟劣化-3952: 2-五臂-4p4d-受控实验剥离-eager-主机派发开销与纯-pd-跨池边界
  3-均匀-262-token-负载下-2p2d8b与-4p4d30b首-token-放大-607--220: 3-均匀短提示词下-4p4d-预填充池空转与-v1--layerwise-跨池传输对比
  4-qwen3-30b-a3b-扩至-dp2tp4ep8-在-c16-出现负扩展: 4-qwen3-30b-a3b-扩至-dp2tp4ep8-在-c16-负扩展与-c32-反超
  5-debug-日志热路径开销与三类启动配置陷阱: 5-debug-日志热路径开销cann-930-图池显存收敛与启动配置守卫
chapters:
  - '10'
  - '15'
order: 5
sources:
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L1-L370
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L372-L437
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L439-L1162
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L1164-L2019
  - >-
    raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L2021-L2156
  - >-
    raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L1392-L1786
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L103-L115'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L596-L605'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L667-L735'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L884-L905'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/utils.py#L376-L395'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/attn_utils.py#L738-L770'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/attn_utils.py#L2075-L2096'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/model_runner.py#L764-L782'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/aclgraph_utils.py#L93-L115'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L457-L465'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L744-L840'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L950-L968'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L1097-L1148'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/acl_graph.py#L281-L309'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/device_op.py#L316-L335'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L426-L439'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_forward_context.py#L326-L360'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/moe_comm_method.py#L150-L176'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/prepare_finalize.py#L496-L525'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/prepare_finalize.py#L631-L648'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_dynamic.py#L98-L133'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L1060-L1083'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_layerwise_connector.py#L565-L576'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake/base_worker.py#L336-L345'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L954-L974'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_executor/warmup/nz_warmup.py#L31-L55'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/model_loader/rfork/safety.py#L9-L21'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/logger.py#L101-L154'
  - 'vllm-ascend@4fdaeb39:examples/disaggregated_prefill_v1/load_balance_proxy_server_example.py#L954-L970'
  - 'vllm-ascend@4fdaeb39:examples/disaggregated_prefill_v1/load_balance_proxy_layerwise_server_example.py#L595-L615'
  - 'vllm@62d4bc3c:vllm/v1/worker/gpu/model_runner.py#L1140-L1221'
  - 'vllm@62d4bc3c:vllm/v1/core/kv_cache_utils.py#L1166-L1176'
  - 'vllm@62d4bc3c:vllm/v1/engine/core.py#L2780-L2792'
  - 'vllm@62d4bc3c:vllm/model_executor/layers/linear.py#L1840-L1860'
verified:
  - releases/v0.34.0
evidence: M
rawSources:
  - >-
    raw/sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md
  - >-
    raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md
relations:
  - to: tensor-parallel
    kind: builds-on
    note: 提供同机 Qwen3-8B 单卡至八卡 TP=1..8 负扩展与 TP=4 HCCL AllReduce 微基准实测数据
  - to: acl-graph
    kind: builds-on
    note: 提供 CANN 9.3.0 五档 ACLGraph 性能矩阵、图池显存收敛（0.36~0.60 GiB）与录图后预算越界对账
  - to: expert-parallel
    kind: builds-on
    note: 提供 Qwen3-30B-A3B 四卡 TP4+EP4 与八卡 DP2+TP4+EP8 的真权重分片和 c=16/c=32 吞吐拐点实测
  - to: pd-disaggregation
    kind: builds-on
    note: 提供五臂受控 4P4D 实验，定量剥离 Eager 主机派发税与 Mooncake V1/Layerwise 跨池传输开销
  - to: sleep-mode
    kind: builds-on
    note: 提供 level 1/2 休眠唤醒耗时、显存净残留与 weight_nz_mode 唤醒守卫报错标本
  - to: v034-release-baseline
    kind: builds-on
    note: 提供 releases/v0.34.0（CANN 9.3.0）在 Ascend 910B3 上的真机显存基数、图池改善与两项历史混杂项闭环实证
  - to: inference-benchmarking
    kind: builds-on
    note: 提供同机统一 /v1/completions 口径下 TTFT、TPOT、吞吐实测数据与五臂单变量对照范式
  - to: inference-performance-analysis
    kind: builds-on
    note: 提供 AI Core / Vector Core 算子微观 Profiler 占比、Eager vs FULL 图 KV Slice 对账与 DEBUG 热路径税实测
  - to: cpu-binding
    kind: builds-on
    note: 提供 192 vCPUs 八 NUMA 宿主机指纹，以及容器内绑核回退 global-slice 的实机观测
  - to: kv-cache-memory-profiling
    kind: builds-on
    note: 提供 npu-smi 65,536 MB 与 acl.rt.get_mem_info 60.96 GiB 显存基数差额，以及多拓扑可用 KV 容量与 --kv-cache-memory-bytes 对账
contradicts: []
updated: '2026-12-30'
---

## 硬件与软件基线指纹

本档案汇总同一台八卡昇腾 NPU `Ascend 910B3` 实例 `A2_edtdo`（A2 代际，配套软件栈 **`CANN 9.3.0`** `V100R001C13B116`、集合通信库 HCCL）在 **`releases/v0.34.0`** 正式基线（`vllm@62d4bc3c` + `vllm-ascend@4fdaeb39`，默认启用 Model Runner V2）下的单卡与八卡真机实测记录。版本升级背景见 [`v0.34.0` 正式版升级与避坑清单](../concepts/v034-release-baseline.md)。全部 `1,053` 个原始采集产物均具备完整 SHA-256 证据链（`1card` 根摘要 `58d29834...` 共 `579` 个文件、`8card` 根摘要 `c91a2fff...` 共 `465` 个文件、`combined` 根摘要 `ce1b087b...` 共 `1,053` 个文件）；性能剖析器（Profiler）CSV、压测 JSON、启动显存对账日志与逐层 KV 传输采样均原样固化在本页绑定的只读 `raw` 快照文件内。

| 维度 | 实测指纹（`A2_edtdo`） | 阅读各页时的计量边界 |
|---|---|---|
| NPU 与可见显存 | `8 × Ascend 910B3`；`npu-smi 25.5.0` 板级标称 `65,536 MB`/卡（空载占 `3,468~3,481 MB`）；进程可见总容量 `acl.rt.get_mem_info` 为 **`60.96 GiB`**（启动空闲 `60.54~60.56 GiB`） | [KV cache 显存预算](../concepts/kv-cache-memory-profiling.md)按显存预算比例 `u` 计算 `total × u` 时，基数是 **`60.96 GiB`** 而非 `64.00 GiB`；差额 `3.04 GiB` 为驱动与固件预留（主机分账见[主机内存、大页与 IPC 稳态](../concepts/host-memory-and-hugepages.md)） |
| 宿主机拓扑 | 单卡（`ASCEND_RT_VISIBLE_DEVICES=0`）与八卡（`0..7`）同机运行于 `192 vCPUs` `HiSilicon TaishanV110` `aarch64`（`8 Sockets / 8 NUMA`，每路 24 核，锁频 `2,400.0 MHz` 禁睿频，`1,476.78 GiB` RAM） | 禁睿频 `2.4 GHz` ARM 核对逐算子即时下发（Eager）极其敏感；容器内 `npu-smi topo` 亲和查询回退至 `global-slice` 绑核（见 [CPU 绑核](../concepts/cpu-binding.md)），默认 `64 MiB` `/dev/shm` 在多卡压测中经 `libshm_redirect.so` 透明重定向至大容量盘 |
| 软件与通信栈 | `HDK 25.5.0` · `CANN 9.3.0`（`V100R001C13B116`）· `Python 3.12.8` · `torch 2.13.0+cpu` · `torch_npu 2.13.0.post1` · `triton-ascend 3.6.0.post4` · `mooncake-transfer-engine-npu 0.3.14.post1` | 八卡单机为 `HCCS` 全互联；跨池 KV 传输走 Mooncake 昇腾直连传输层 `AscendDirectTransport`（ADXL / `P2PHANDSHAKE`），支持整批拉取（`MooncakeConnectorV1`）与逐层推送（`MooncakeLayerwiseConnector`） |
| 统一压测口径 | 单卡与八卡全部走同机 `/v1/completions`（`stream=true`、`ignore_eos=true`、`temperature=0`、固定生成 `128` 输出 token）：混部实验均值 `408` 输入 token，五臂 `4P4D` 开启 `--unique-prefix` 与 `--no-enable-prefix-caching`（均值 `414~415.4` 输入 token） | 指标见[推理测量](../concepts/inference-benchmarking.md)：同机同接口同分布彻底消除了早期 `CANN 9.1.0` 历史快照中跨实例 `/v1/chat/completions` 与 `/v1/completions` 的输入长度混杂，单卡 `TP=1` 至八卡 `TP=8` 的 `TTFT`、`TPOT` 与输出吞吐均可直接作单变量对比 |

## 算子微观剖析与全拓扑端到端账本

在矩阵行数 `M=2048`、乘加内维 `K=4096`、输出列数 `N=4096` 的 Stream-47 Steps 2–4 微基准中（芯片内含向量核 `AIV` 与矩阵核 `AIC`，`mte2/mte3` 分别为搬入/搬出占比，分析方法见[性能分析](../concepts/inference-performance-analysis.md)）：

- **BF16 `AddRmsNorm`**（`AI_VECTOR_CORE / 40`）：均值 **`65.85 µs`**（`65.12 ~ 66.64 µs`），向量计算占比 `aiv_vec_ratio` **`74.9% ~ 76.4%`**，搬入 `aiv_mte2_ratio` `16.9% ~ 18.0%`、搬出 `aiv_mte3_ratio` `25.6% ~ 26.0%`。大批量融合残差归一化下，FP32 均值与倒数平方根向量算术占 AIV 主导。
- **BF16 `MatMulV3`**（`AI_CORE / 20`）：均值 **`256.43 µs`**（`255.54 ~ 257.68 µs`），矩阵单元利用率 `cube_utilization` **`96.93% ~ 97.33%`**（均值 **`97.16%`**）。乘加占比 `aic_mac_ratio` **`95.1% ~ 95.7%`** 与搬入占比 `aic_mte2_ratio` **`80.0% ~ 80.3%`** 双缓冲流水重叠，二者非互斥墙钟占比。
- **8 位整数量化（W8A8）动态量化链**：`DynamicQuant`（`AIV / 40`，**`31.23 µs`**）接 `QuantBatchMatmulV3`（混合核模式 `MIX_AIC / 20+20`，**`193.95 µs`**，`cube_utilization` **`92.06% ~ 92.34%`**）。纯矩阵乘较 BF16 快 **`1.322×`**；计入独立 `DynamicQuant` 的二次读写后两算子合计（`225.19 µs`）提速压至 **`1.139×`**，连同该组 `AddRmsNorm = 68.20 µs` 的三算子纯设备耗时之和（`293.39 µs` 对 BF16 `322.29 µs`）为 **`1.099×`**；而在 Eager 下 `QuantBatchMatmulV3` 前出现 `131.33 ~ 190.62 µs` 的主机派发等待，使 Stream-47 单步端到端跨度从 BF16 均值 **`386.73 µs`** 反升至 **`491.92 µs`**（**`0.786×`**），证明量化小算子链必须配合图模式重放或算子融合。
- **四卡 `TP=4` 归约微基准**：[张量并行（TP）](../concepts/tensor-parallel.md)下分片 `MatMulV3`（`[2048, 1024] × [4096, 1024]ᵀ`）降至 **`70.50 µs`**（`70.44 ~ 70.56 µs`，省约 `186 µs`），紧随的 `16 MiB` BF16 `hcom_allReduce_`（`wait=1, warmup=1` 后的两个采样步）在 Active Step 2 与 Step 3 分别耗时 **`2,674.26 µs`** 与 **`864.88 µs`**，与前后计算核起止时间戳重叠为 **`0.0 µs`**。

下表汇总 13 组核心服务态实测（单卡与多卡 `Qwen3-8B` 设 `u=0.85`、`max_model_len=32768`；混部 `Qwen3-30B-A3B` 设 `u=0.88`、`max_model_len=32768`；五臂 `4P4D` 统一设 `u=0.85`、`max_model_len=16384`、`--no-enable-prefix-caching`；除专门标注 `DEBUG` 的对照行外均在 `INFO` 干净态采集）：

| 模型与并行拓扑 | 权重/卡 | `non_torch` | 可用 KV/卡 | KV 总容量 (`tokens`) | 图显存 (录图耗时) | `c=1` TTFT / TPOT (`ms`) | `c=16` TTFT / TPOT (`ms`) | `c=16` 输出吞吐 (`tok/s`) |
|---|---|---|---|---|---|---:|---:|---:|
| `Qwen3-8B` · `TP=1`（`Eager`） | `15.29 GiB` | `0.04 GiB` | `35.24 GiB` | `256,512` | 未录图 | `271.99` / **`120.96`** | `449.97` / `132.46` | **`118.49`** |
| `Qwen3-8B` · `TP=1`（`PIECEWISE`） | `15.29 GiB` | `0.04 GiB` | `35.24 GiB` | `256,512` | 未单列摘录 | `123.74` / **`47.59`** | `318.44` / `48.91` | **`313.10`** |
| `Qwen3-8B` · `TP=1`（`FULL`） | `15.29 GiB` | `0.04 GiB` | `35.24 GiB` | `256,512` | 未单列摘录 | `68.62` / **`24.35`** | `230.49` / `26.36` | **`570.32`** |
| `Qwen3-8B` · `TP=1`（`FULL_AND_PIECEWISE`） | `15.29 GiB` | `0.04 GiB` | `35.24 GiB` | `256,512` | `0.60 GiB` (`25s`) | `103.55` / **`25.12`** | `278.67` / `27.02` | **`550.37`** |
| `Qwen3-8B` · `TP=2`（`FULL_AND_PIECEWISE`） | `7.66 GiB` | `0.44 GiB` | `42.47 GiB` | `618,368` | `0.58 GiB` (`41~42s`) | `90.47` / **`26.96`** | `272.93` / `29.06` | `514.62` |
| `Qwen3-8B` · `TP=4`（`FULL_AND_PIECEWISE`） | `3.84 GiB` | `0.44 GiB` | `46.28 GiB` | `1,347,968` | `0.53 GiB` (`43~44s`) | `97.39` / **`28.00`** | `298.67` / `29.26` | `508.22` |
| `Qwen3-8B` · `TP=8`（`FULL_AND_PIECEWISE`） | `1.94 GiB` | `0.44 GiB` | `48.19 GiB` | `2,806,912` | `0.52 GiB` (`46s`) | `113.31` / **`32.74`** | `411.56` / `30.64` | `474.28` |
| `Qwen3-8B` · `TP=8`（`DEBUG` 日志对照） | `1.94 GiB` | `0.44 GiB` | `48.18~48.19 GiB` | `2,806,912` | `0.52 GiB` (`43s`) | `131.70` / **`33.14`** | `419.85` / `34.47` | `425.46` |
| `Qwen3-30B-A3B` · `TP=4+EP=4`（`u=0.88`） | `14.27 GiB` | `0.46 GiB` | `37.68 GiB` | `1,646,208` | `0.48 GiB` (`28s`) | `334.56` / **`35.06`** | `781.60` / `34.10` | **`399.39`** |
| `Qwen3-30B-A3B` · `DP=2+TP=4+EP=8`（`u=0.88`） | `7.52 GiB` | `0.56 GiB` | `44.32~44.33 GiB` | `3,873,024` (`双 DP`) | `0.54 GiB` (`35s`) | `540.28` / **`41.70`** | `569.42` / `39.79` | `358.08`（**`c=32`：`528.81`**） |
| `Qwen3-30B-A3B` · `4P+4D`（`Graph + Mooncake V1`） | `14.27 GiB` | `0.45~0.46 GiB` | `35.85 GiB` | `1,566,336`/池 | `0.48~0.49 GiB` (`27~29s`) | `431.27` / **`35.96`** | `1,166.54` / `36.77` | **`330.34`** |
| `Qwen3-30B-A3B` · `4P+4D`（`Eager + Mooncake V1`） | `14.27 GiB` | `0.45 GiB` | `35.85 GiB` | `1,566,464`/池 | 未录图 | `756.85` / **`313.51`** | `3,216.81` / `446.52` | `33.68` |
| `Qwen3-30B-A3B` · `4P+4D`（`Graph + Layerwise`） | `14.27 GiB` | `0.46 GiB` | `35.85 GiB` | `1,566,336`/池 | `0.48~0.49 GiB` (`27~28s`) | `500.00` / **`36.83`** | `1,550.50` / `34.59` | **`306.24`** |

（此外，单卡 `Qwen3-8B` 开启 `npugraph_ex` 的 `FULL_AND_PIECEWISE` 达 `565.07 tok/s`，`breakable_aclgraph` 达 `564.70 tok/s`；五臂 `4P4D` 同口径四卡混部控制臂在 `u=0.85`、`no-prefix-cache` 下 Graph 为 **`359.82 tok/s`**、Eager 为 **`48.59 tok/s`**。）

## 五类实测现象的物理与源码根因

### 1. 整池 KV 非连续物化与稠密 TP=1→8 单调负扩展

在 `vllm-ascend@4fdaeb39`（Model Runner V2）中，标准全注意力层仍在单个共享物理块缓存上通过 `_reshape_combined_attention_kv_cache`（`torch.as_strided`）按页字节步长切出 K 与 V 视图，跨页本身并非连续内存（`k_contiguous=False`）。早期 `CANN 9.1.0` 历史快照的 Eager 轨迹曾观测到融合推理注意力算子 `FIA` 在内部触发每步 `72` 次整池 KV `aclnnContiguous_SliceAiCore_Slice`（两步耗时 `92.31 ms`、占设备总时间 `62.22%`），当时尚缺 `FULL` 图设备侧时间线，因而未能把整池复制与多卡通信拆开。

本次在 `CANN 9.3.0` + `releases/v0.34.0` 组合栈上对 `Qwen3-8B` 直接采集三档设备侧 Profiler 时间线（`04_full_graph_kv_slice`），**以真机实测闭环了第一项历史混杂项**：

- **`v0.34.0` + `CANN 9.3.0` 三档均未检出整池 KV `Slice`，且 `FULL` / `FULL_AND_PIECEWISE` 图下 `aclnnContiguous_Slice = 0`（`0.0%`）**：三档工况的 `whole_pool_kv_slice_detected` 均为 **`false`**。`eager_u075` 仅剩 `72` 次针对小激活视图（`24×48×128` QKV 切分，单次 `2.08~2.96 µs`）的 `aclnnContiguous_Slice`，累计 **`190.68 µs`**（占设备时间 `62,635.44 µs` 的 **`0.304%`**；全部 `110` 次 `Slice` 仅 `272.08 µs` / `0.434%`，`144` 次 `FIA` 占 `4,355.72 µs` / `6.954%`）；切入 `full_u075`（`FULL`，设备总时 `44,979.72 µs`）与 `full_and_piecewise_u085`（`46,613.02 µs`）后，**`aclnnContiguous_Slice` 精确归零（`0` 次 / `0.0%`）**，仅余 `2` 次微秒级元数据 `Slice`（`5.22` / `5.36 µs`）。单卡 `c=16` 吞吐随之从 Eager 的 **`118.49 tok/s`** 升至 `PIECEWISE` **`313.10 tok/s`**（`2.64×`）与 `FULL` **`570.32 tok/s`**（**`4.81×`**），主要指向整图重放消除了主机侧逐算子下发空隙。
- **图内 `Slice` 归零后，同机 `TP=1→2→4→8` 依然单调负扩展**：在同一宿主机、同一 `/v1/completions`（`408 → 128` tok）与 `FULL_AND_PIECEWISE`（`INFO`）下，随 `TP=1 → 2 → 4 → 8`，虽然总 KV 容量从 `256,512` 扩至 `2,806,912 tokens`（**`10.94×`**），但 `c=1` `TPOT` 单调上升 **`25.12 → 26.96 → 28.00 → 32.74 ms`**（`+30.3%`；`c=1` `TTFT` 在 `TP=2` 短暂降至 `90.47 ms` 后于 `TP=4/8` 升至 `97.39 / 113.31 ms`），`c=16` 吞吐单调下降 **`550.37 → 514.62 → 508.22 → 474.28 tok/s`**（`-13.8%`）。结合源码每步 `36` 层共 `72` 处 `RowParallelLinear`（`o_proj` + `down_proj`）的 HCCL `AllReduce` 同步点与 `TP=4` 微基准零重叠观测，表明在 `Qwen3-8B` 单卡已可装下且 `c ≤ 16` 未触及 KV 容量瓶颈时，跨卡同步开销超过分片缩减的计算耗时（多卡在线 Decode 逐步归约精确占比仍待多卡服务态轨迹细拆）。

### 2. 五臂 4P4D 受控实验：剥离 Eager 主机派发开销与纯 PD 跨池边界

早期历史快照把四卡混部 [ACL Graph](../concepts/acl-graph.md)（`179.70 tok/s`、`TPOT 77.90 ms`）直接与八卡 `4P4D + --enforce-eager`（`45.59 tok/s`、`TPOT 307.83 ms`，差 `3.94×`）对比，因同时改动了拆池拓扑、图模式、`prefix_caching`、`max_model_len` 与 `u`，无法拆分纯 Eager 与纯 [PD 分离](../concepts/pd-disaggregation.md)各自的耗时份额。本次在 `Qwen3-30B-A3B` 上锁死全部控制变量（`u=0.85`、`max_model_len=16384`、`--no-enable-prefix-caching`、`--unique-prefix` `414~415.4 → 128` tok），通过五臂受控实验**闭环了第二项历史混杂项**：

- **同拓扑关闭图模式造成 `89.8%` 吞吐损失（`9.81×` 倍差）**：在四卡混部内部仅把 `FULL_DECODE_ONLY`（Arm A）改为 `--enforce-eager`（Arm B），`c=1` `TPOT` 就从 **`36.13 ms` 暴涨至 `295.48 ms`（`8.18×`）**，`c=16` 吞吐从 **`359.82 tok/s` 跌至 `48.59 tok/s`（`-86.5%`）**；在八卡 `4P4D` 同拓扑下，关闭静态图（Arm C `330.34 tok/s` → Arm D `33.68 tok/s`）损失 **`89.8%`** 吞吐（沿 `Arm A → Arm D` 总跨度 `-326.14 tok/s` 衡量，纯图模式开关贡献 `91.0%~95.4%`）。该劣化机制与 48 层 MoE 在禁睿频 `2.4 GHz` ARM 核上逐算子派发相吻合（尚缺独立主机 Python 下发轨迹拆分 CPU 份额）。
- **开启 ACLGraph 后，`4P4D` Decode 步延迟与混部基本持平**：八卡 `4P4D` Graph + `MooncakeConnectorV1`（Arm C）的 `c=1` / `c=16` `TPOT` 为 **`35.96` / `36.77 ms`**（与四卡混部 Graph 的 `36.13` / `37.23 ms` 持平，`c=16` 吞吐仅因拆池轻负载与跨池交接由 `359.82` 微降至 **`330.34 tok/s`**，`-8.2%`），较同拓扑 Eager Arm D（`33.68 tok/s` / `446.52 ms` TPOT）快 **`9.81×`**。因此部署 `4P4D` 时，**D 池（及高并发 P 池）切忌误留 `--enforce-eager`**。

### 3. 均匀短提示词下 4P4D 预填充池空转与 V1 / Layerwise 跨池传输对比

在 `CANN 9.3.0` + `mooncake-transfer-engine-npu 0.3.14.post1` 下，早期历史快照中数千行的 `Dest buffer device_id >= endpoint count ... falling back` 端点回退告警在 Arm C / D / E 三组 `4P4D` 实测中均已**清零（`dest_buffer_fallback_warnings = 0`）**：

- **`MooncakeConnectorV1`（P-first 整批拉取，Arm C）vs `MooncakeLayerwiseConnector`（D-first 逐层推送，Arm E）**：Arm C 共提取 `100` 条逐 rank ADXL `batch_transfer_sync_read` 传输耗时日志（对应 `24` 条正式压测请求 + `1` 条预热 × `TP=4` 四张卡），单条 rank 传输记录中位数为 **`11.44 ms`**（均值 `18.72 ms`），`c=16` 吞吐 **`330.34 tok/s`**（`TPOT = 36.77 ms`）；Arm E 通过定向日志钩子在不污染全局 `INFO` 热路径的前提下采集 `2,496` 条逐层推送任务日志（`Layer0..Layer47`），单条层任务传输中位数仅 **`0.412 ms`**（均值 `0.753 ms`），`c=16` `TPOT` 压低至 **`34.59 ms`**（吞吐 **`306.24 tok/s`**，D-first 代理协调使 `TTFT` 为 `1,550.50 ms`；注意两类连接器日志统计粒度分别为单 rank 整请求与单 rank 单层任务）。
- **短输入均匀负载下的 4P 池低占空比线索**：当负载为均匀 `~414` 输入 token 配 `128` 输出 token 时，Prefill 计算量远轻于 128 步 Decode，各并发档间的 3 次 `/metrics` 离散快照中有 **`2/3`** 次观测到 Graph 态 `4P4D` 的 P 池 `Running: 0`（Eager 态 `12` 次采样为 `12/12`）。另作整机产能参考：同机 8 卡 `DP2+TP4+EP8` 混部在 `u=0.88`、开前缀缓存、`c=32`（`408 → 128` tok）下总吞吐达 **`528.81 tok/s`**（`c=16` 为 `358.08 tok/s`；因并发、水位与前缀缓存开关不同，不作同条件单变量相减），提示 PD 拆池的正向吞吐收益须建立在长提示词重 Prefill 或非对称 P:D 配比（如 `1P1D`/`2P6D`）之上。

### 4. Qwen3-30B-A3B 扩至 DP=2+TP=4+EP=8 在 c≤16 负扩展与 c=32 反超

从四卡 `TP4+EP4` 扩至八卡 `DP2+TP4+EP8`（`u=0.88`，`FULL_DECODE_ONLY`）时，[专家并行（EP）](../concepts/expert-parallel.md)使每卡路由专家权重精确减半，单卡总权重从 `14.27 GiB` 降至 **`7.52 GiB`**（`-47.3%`），双 DP 合计解锁 **`3,873,024 tokens`** KV 容量（`2.35×`）。由于 A2 在无 LoRA 且 `ep_world_size = 4` 或 `8`（`< 16`）时统一走 **`ALLGATHER`** 策略，八卡 `dp_size = 2` 每层比四卡多出跨 DP 的 `all_gather` 与 `reduce_scatter`（`c=1` 空闲 DP 副本还需跑 `execute_dummy_batch()` 同步集合通信），叠加 `c=16` 被双 DP 稀释为每组仅 `8` 并发及容器内 `global-slice` 绑核回退，`c=16` 总吞吐从四卡 **`399.39 tok/s`** 略降至 **`358.08 tok/s`**（`-10.3%`，`c=1` `TPOT` `35.06 → 41.70 ms`）。当总并发推升至 **`c=32`**（令每个 DP 副本恢复与四卡 `c=16` 相同的单组 `16` 并发）时，八卡总吞吐升至 **`528.81 tok/s`**（较四卡 `c=16` 高 **`+32.4%`**，单卡效率 `66.10` 对 `99.85 tok/s/卡`；四卡同 `c=32` 档位本次未单列采集，不可将该比值简化为同并发翻卡倍数）。

### 5. DEBUG 日志热路径开销、CANN 9.3.0 图池显存收敛与启动配置守卫

- **`VLLM_LOGGING_LEVEL=DEBUG` 热路径税**：`worker.py` 在 `DEBUG` 下每步调用 `log_memory_stats()` 查询 `torch.npu.memory_reserved()` / `memory_allocated()`，`acl_graph.py` 同步遍历张量 `data_ptr()` 校验图输入地址；此外 `vllm_ascend.logger.apply_ascend_log_level()` 会在 Worker 初始化期将子模块日志级别重置回默认级别后再应用白名单覆盖。同机 `Qwen3-8B TP=8` 对照实测显示，开启全局 `DEBUG` 使 `c=1` `TTFT` 从 `113.31 ms` 升至 **`131.70 ms`（`+16.2%`）**，`c=16` `TPOT` 从 `30.64 ms` 升至 **`34.47 ms`（`+12.5%`）**，`c=16` 吞吐从 `474.28` 跌至 **`425.46 tok/s`（`-10.3%`）**。
- **`CANN 9.3.0` + `v0.34.0` 图私有池显存大幅收敛，先划 KV 池后录图顺序与多卡 `non_torch` 跳变不变**：从早期 `CANN 9.1.0` 历史快照（已归档工况占 `2.30~3.90 GiB`/卡，`Qwen3-0.6B` 在 `u=0.90` 录图 OOM、`u=0.82` 占 `3.90 GiB`）升级至 `CANN 9.3.0` 与 MRV2 `ModelAclGraphManager` 后，NPU 图显存大幅收敛至 **`0.36~0.60 GiB`/卡**——`Qwen3-0.6B` 捕获 `FULL_AND_PIECEWISE` 恒占 **`0.45 GiB`**（`FULL_DECODE_ONLY` `0.36 GiB`），在 `u = 0.82 / 0.85 / 0.90 / 0.92` 四档下全部零 OOM 启动通过；`Qwen3-8B` 随 `TP=1→2→4→8` 图显存从 **`0.60 GiB` 微降至 `0.58 → 0.53 → 0.52 GiB`**；`Qwen3-30B-A3B` 占 **`0.48~0.54 GiB`**。`worker.py:1099-1144` 启动对账同时记录两条边界：① `determine_available_memory()` 先将 `u × 60.96 GiB` 扣除非图项后划给 KV 池，`capture_model()` 随后再分配图显存，`worker.py` 在计算贴合请求预算的建议值时额外扣除图显存与 **`150 MiB` 安全余量**（因此比初始 KV 池低 `0.50~0.75 GiB`；例如 `0.6B u=0.92` 请求 `56.08 GiB`、初始 KV `53.67 GiB`、热身后 `reserved 55.31 GiB`，日志字面提示 `--kv-cache-memory=56984454758` 即 `53.07 GiB`，正式 CLI 传参须写 `--kv-cache-memory-bytes 56984454758`）；② 从单卡切至多卡并行后，HCCL 通信缓冲使 `non_torch` 从 **`0.04 GiB`** 跳增至 **`0.44~0.56 GiB`/卡**。
- **Sleep Mode 守卫、冷启动微基准与静态量化校验**：`worker.py:457-464` 的 `_check_nz_disabled()` 在 `weight_nz_mode` 非零时拦截权重热更新/唤醒并抛 `ValueError: FRACTAL_NZ mode is enabled`；显式设 `weight_nz_mode=0` 后 [Sleep Mode](../concepts/sleep-mode.md) 一级唤醒耗时 `2.482s`（对比 `95.83s` 冷初始化快 `38.61×`，板级显存 `55,740 → 6,211 MB`，净留 `2.693 GiB`），且开启 Sleep 会触发 `rfork/safety.py` 的 `mutable_weights_bypass_reason` 回退默认加载。八进程并发导入预编译 `.pyc` 耗时从 `24.311s` 降至 `12.598s`；首次 `npu_format_cast(NZ)` 懒加载耗时 `7.1618s`（`nz_warmup.py` 支持与权重 I/O 异步重叠）。未量化 GQA 模型传 `--kv-cache-dtype int8` 在 `attention_v1.py:598-603` 抛静态量化权重缺失异常，Mooncake 连接器在 `mooncake/base_worker.py:337-340` 拒绝非单一 KV 角色（如 `kv_both`）。

## 对照源码

- 不可变真机摘录分节：来源 1 为 `1,053` 文件 SHA-256 证据链根摘要、汇总账本与 `A2_edtdo` `00_env` 指纹；来源 2 为单卡 `BF16` / `W8A8` AI Core 与四卡 `TP=4` HCCL `hcom_allReduce_` Profiler CSV；来源 3 为单卡 `u=0.82..0.92` 显存对账、五档 ACLGraph 矩阵与 `04_full_graph_kv_slice` 三档时间线；来源 4 为同机 `Qwen3-8B` `TP=1..8`（含 `DEBUG` 对照）、`Qwen3-30B-A3B` 混部与压测校核 JSON；来源 5 为五臂受控 `4P4D` 启动对账、`pd_transfer_stats.json` 与 `Layer0..Layer47` 逐层推送日志；来源 6 为 Sleep Mode 与冷启动辅助微基准历史摘录。
- MRV2 共享物理块页步长 KV 视图、`FIA` 图工作区复用与量化微基准算子链：来源 7、9、10、11、12、13、21、27、40。
- 启动显存七级扣减、录图后 `--kv-cache-memory` 预算建议、`DEBUG` 热路径采样、定向日志级别重置与 Sleep / RFork / NZ 守卫：来源 14、15、16、17、18、19、20、32、33、34、37、38。
- A2 MoE `ep_world_size < 16` 选择 `ALLGATHER`、跨 DP gather/reduce-scatter 与空闲 DP dummy batch：来源 22、23、24、25、26、39。
- `MooncakeConnectorV1` 整批拉取与 P-first 代理、`MooncakeLayerwiseConnector` 逐层推送与 D-first 代理、PD 整除推导、单角色校验及 GQA 静态 C8 守卫：来源 8、28、29、30、31、35、36。
