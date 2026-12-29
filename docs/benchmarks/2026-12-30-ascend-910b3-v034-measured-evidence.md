# Ascend 910B3 `releases/v0.34.0` (`CANN 9.3.0`) Measured Evidence Ledger (2026-12-30)

- **采集时间**：2026-12-29 ~ 2026-12-30（GitCode CANNLab 八卡 `Ascend 910B3` 实例 `A2_edtdo`；单卡套件以 `ASCEND_RT_VISIBLE_DEVICES=0` 同机执行，八卡套件以 `ASCEND_RT_VISIBLE_DEVICES=0..7` 同机执行，统一接口与输入口径）
- **软件栈与源码锚点**：
  - `CANN 9.3.0`（`Ascend-cann-toolkit V100R001C13B116`），`HDK / npu-smi 25.5.0`
  - `Python 3.12.8`，`torch 2.13.0+cpu`，`torch_npu 2.13.0.post1`，`triton-ascend 3.6.0.post4`，`mooncake-transfer-engine-npu 0.3.14.post1`
  - `vllm`：`releases/v0.34.0` @ `62d4bc3c7e33b1b6c906e233e6af2d3506c482ca`（`62d4bc3c`）
  - `vllm-ascend`：`releases/v0.34.0` @ `4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6`（`4fdaeb39`）
- **不可变 SHA-256 证据链**：
  - `1card` bundle root：`58d29834e308958f51e751a8c7a66f861e12ccf2ac32ea64e9865ff5f1beed87`（`579` 个文件，未压缩 `57,727,442 B`；`v034_910b3_1card_bundle.tar.gz` `7,077,255 B` / `91f098190429a92fc97808f850de9500625d16ac548f08d81975e4c634bfbbc4`）
  - `8card` bundle root：`c91a2fff66cf48e24172b5778f44621c33d949426b2294e889ac88feddc3bf05`（`465` 个文件，未压缩 `56,098,652 B`；`v034_910b3_8card_bundle.tar.gz` `1,169,444 B` / `aea7831dace96e988aa30f0758fabe4bbf87e59751eaecb6bd9e2e8df30cda24`）
  - `combined` bundle root：`ce1b087b731d3fce032c203028aa02c014deae80e419ba261bcc0d421fa91f47`（`1,053` 个文件，未压缩 `114,223,713 B`；`v034_910b3_combined_bundle.tar.gz` `8,304,782 B` / `c0dc52cd9bd3ebb8b26f3154aed3f36688deeb71d252f053668c1a516fa82353`）
  - 仓内不可变原始摘录：`wiki/raw/sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md`（历史 `v0.30.0` / `CANN 9.1.0` 对照档案保留于 `docs/benchmarks/2026-11-23-ascend-910b3-measured-evidence.md` 与 `wiki/raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md`）
- **核心结论总览**：
  1. **混杂项 #1（`FULL` 图下的整池 KV `Slice` 设备时间线）已闭环 `[M]`**：在 `releases/v0.34.0` + `CANN 9.3.0` 组合栈下，三档设备时间线均未检出早期 `CANN 9.1.0` 历史快照 Eager 模式 `46.16 ms/步` 的整池 KV `aclnnContiguous_SliceAiCore_Slice` 复制（`whole_pool_kv_slice_detected = false`）；单卡 `Qwen3-8B` 上，`eager_u075` 仅余 `72` 次小张量 `aclnnContiguous_Slice`（`24×48×128` QKV 视图，累计 `190.68 µs` / `0.304%`），而 `full_u075`（`FULL`）与 `full_and_piecewise_u085` 下 **`aclnnContiguous_Slice = 0`（`0.0%`）**。`c=16` 吞吐从 Eager `118.49 tok/s` 跃升至 `PIECEWISE` `313.10 tok/s`、`FULL` **`570.32 tok/s`**（**`4.81×`**）。
  2. **混杂项 #2（`4P4D` 受控单变量 Graph vs Eager 对照）已闭环 `[M]`**：`Qwen3-30B-A3B` 五臂受控实验（`u=0.85`、`max_model_len=16384`、`--no-enable-prefix-caching`、`414–415.4 → 128` tok）实测表明：同拓扑八卡 `4P4D` 开启 `FULL_DECODE_ONLY`（Arm C **`330.34 tok/s` / `36.77 ms` TPOT**）较关闭静态图的 `4P4D` Eager（Arm D `33.68 tok/s` / `446.52 ms` TPOT）快 **`9.81×`**（关闭图模式导致同拓扑 **`89.8%`** 吞吐损失；四卡混部 Graph `359.82 tok/s` → 混部 Eager `48.59 tok/s` 亦损失 `-86.5%`）。在 Graph 态下，`MooncakeConnectorV1` `100` 条逐 rank ADXL 传输记录（`25` 请求含预热 × `TP4`）中位数为 **`11.44 ms`**，`MooncakeLayerwiseConnector`（D-first）`2,496` 条逐层推送任务记录中位数为 **`0.412 ms`**（`306.24 tok/s` / `34.59 ms` TPOT，`0` 行端点回退告警）；`~414` tok 短输入下 P 池离散采样 `2/3` 次出现 `Running: 0`。
  3. **同机稠密 `TP=1..8` 单调负扩展实测闭环 `[M]`**：在图内 `aclnnContiguous_Slice` 已实测为 `0` 且单卡/多卡统一同机 `/v1/completions`（`408 → 128` tok、`INFO` 日志）的前提下，`Qwen3-8B` 从 `TP=1 → 2 → 4 → 8` 的 `c=16` 吞吐单调下降 **`550.37 → 514.62 → 508.22 → 474.28 tok/s`**（`-13.8%`），`c=1` `TPOT` 单调上升 **`25.12 → 26.96 → 28.00 → 32.74 ms`**（`+30.3%`；`c=1` `TTFT` 为 `103.55 → 90.47 → 97.39 → 113.31 ms`），结合源码每步 `36 × 2 = 72` 处 `RowParallelLinear` `AllReduce` 同步点 `[D]` 与 `TP=4` HCCL 微基准零重叠观测 `[M]`，支持小并发下单卡已能装下时跨卡同步开销大于分片计算节省 `[I]`。
  4. **`CANN 9.3.0` + `v0.34.0` 图私有池显存大幅收敛，先划 KV 池后录图顺序与多卡 `non_torch` 跳变仍在 `[M]`**：`Qwen3-0.6B` 捕获 `FULL_AND_PIECEWISE` 图仅占 **`0.45 GiB`**（`FULL_DECODE_ONLY` `0.36 GiB`），`Qwen3-8B` `TP=1..8` 占 **`0.60 → 0.52 GiB`**，`Qwen3-30B-A3B` 占 **`0.48–0.54 GiB`**（对比 `CANN 9.1.0` 历史快照的 `2.30–3.90 GiB`），`u=0.82..0.92` 全部零 OOM 通过；`capture_model()` 仍在划定 KV 池之后执行，`worker.py:1144` 按“扣除图显存 + `150 MiB` 安全余量”给出比初始 KV 池低 `0.50–0.75 GiB` 的预算贴合值（日志字面印 `--kv-cache-memory=<bytes>`，正式 CLI 参数为 `--kv-cache-memory-bytes <bytes>`），且多卡 `non_torch`（HCCL 缓冲）从单卡 `0.04 GiB` 跳增至 **`0.44–0.56 GiB`/卡**。

---

## 1. 硬件与软件基线指纹（`A2_edtdo`）

| 维度 | 实测指纹（`00_env/env_fingerprint.json`） |
|---|---|
| NPU 板卡与显存两级口径 | `8 × Ascend 910B3`；`npu-smi 25.5.0` 标称 `65,536 MB`/卡（空闲基线 `3,468–3,481 MB`）；`acl.rt.get_mem_info` 进程可见总量 **`60.96 GiB`**（`65,452,113,920 B`，驱动与固件预留差额 `3.04 GiB`），启动前空闲 `60.54–60.56 GiB`（`rank 0` 均为 `60.54 GiB`） |
| 宿主机 CPU / NUMA / `/dev/shm` | `aarch64` `HiSilicon TaishanV110`（`Vendor ID 0x48`），`192 vCPUs`（`8 Sockets × 24 Cores`，`8 NUMA nodes` `0-23 .. 168-191`），锁频 `2,400.0 MHz`（`Frequency boost: disabled`），系统内存 `1,476.78 GiB`；容器默认 `/dev/shm` `65,536 KiB`（多卡压测通过 `libshm_redirect.so` 透明重定向至 `/mnt/workspace/.dev_shm`）；容器内 `npu-smi topo` 亲和查询回退至 `global-slice` CPU 绑核 |
| 机内互联与传输栈 | 八卡单机 HCCS 全互联；跨实例 KV 传输采用 `mooncake-transfer-engine-npu 0.3.14.post1`（`AscendDirectTransport` ADXL / `P2PHANDSHAKE`） |
| 压测负载统一口径 | 全部服务端吞吐实验统一走 `/v1/completions`（`stream=true`、`ignore_eos=true`、`temperature=0`、`max_tokens=128`）；脚本提示词生成目标词数为 `262`（注：原始包内 `evidence_summary.md` 标题沿用了脚本目标参数 `262 -> 128`），经 `Qwen3` 分词器编码后普通混部工况实测 `mean_prompt_tokens = 408` → `128` 输出词，五臂 `4P4D` 因启用 `--unique-prefix` 实测 `mean_prompt_tokens = 414–415.4` → `128` 输出词 |

---

## 2. 算子级与 `TP=4` 集合通信微基准（MindStudio PyTorch Profiler）

### 2.1 单卡 AI Core：`BF16` vs `INT8 W8A8 Dynamic`（`M=2048, K=4096, N=4096`，Stream 47 Steps 2–4）

| 路径 | 算子名称 | 核心类型 / Block 数 | 调用次数 | 平均耗时 (`µs`) | 最小–最大 (`µs`) | 硬件利用率指标 |
|---|---|---|---:|---:|---:|---|
| **BF16 基线** | `aclnnAddRmsNorm` | `AI_VECTOR_CORE` (`40`) | `3` | **`65.853`** | `65.120–66.640` | `aiv_vec_ratio = 74.9%–76.4%` |
| **BF16 基线** | `aclnnMatmul_..._MatMulV3` | `AI_CORE` (`20`) | `3` | **`256.433`** | `255.540–257.680` | `cube_utilization = 96.93%–97.33%`（均值 `97.16%`），`aic_mac_ratio = 95.1%–95.7%`，`aic_mte2_ratio = 80.0%–80.3%` |
| **W8A8 动态量化** | `aclnnAddRmsNorm` | `AI_VECTOR_CORE` (`40`) | `3` | **`68.200`** | `67.460–69.020` | `aiv_vec_ratio = 73.7%–75.3%` |
| **W8A8 动态量化** | `aclnnDynamicQuantV2` | `AI_VECTOR_CORE` (`40`) | `3` | **`31.233`** | `30.880–31.420` | `aiv_vec_ratio = 79.4%–80.2%` |
| **W8A8 动态量化** | `aclnnQuantMatmulV5_..._QuantBatchMatmulV3` | `MIX_AIC` (`20+20`) | `3` | **`193.953`** | `193.720–194.120` | `cube_utilization = 92.06%–92.34%`（均值 `92.15%`），`aic_mte2_ratio = 91.6%` |

- **三层拆解对比**：① 纯矩阵乘核 `256.433 / 193.953` = **`1.322×`**；② 计入独立动态量化核（`31.233 + 193.953 = 225.187 µs`）降为 **`1.139×`**；③ 三算子设备纯执行时长之和（`322.287 µs` vs `293.387 µs`）为 **`1.099×`**；④ 但在 Eager 模式下，`QuantBatchMatmulV3` 之前存在 `131.33–190.62 µs` 的 `Wait Time`，使 Stream-47 单步端到端跨度（`t_end - t_start`）从 BF16 均值 **`386.73 µs`** 反升至 **`491.92 µs`**（**`0.786×`**），显示小算子链需配合图模式（`ACLGraph` / `npugraph_ex`）或算子融合（`fuse_norm_quant`）压减核间空隙。

### 2.2 四卡 `TP=4` HCCL AllReduce 微基准（`[2048, 1024] × [4096, 1024]ᵀ` → `16 MiB` BF16 AllReduce，`wait=1, warmup=1, active=2`）

| 算子 / 通信核 | 核心 / Stream ID | Active Step 2 (`µs`) | Active Step 3 (`µs`) | 观测均值 / 时间轴特征 |
|---|---|---:|---:|---|
| `MatMulV3` | `AI_CORE` (`20`), Stream `47` | `70.440` | `70.560` | **`70.50 µs`**（`cube_utilization = 95.57%–95.81%`） |
| `hcom_allReduce_` | `COMMUNICATION`, Stream `N/A` | `2,674.260` | **`864.880`** | 与前后 Stream `47` 计算核起止时间戳 **`0.0 µs` 重叠**；Step 3 耗时为分片 GEMM 的 **`12.27×`** |
| `AddRmsNorm` | `AI_VECTOR_CORE` (`40`), Stream `47` | `73.740` | `73.620` | **`73.68 µs`**（`aiv_vec_ratio = 67.8%–67.9%`） |

---

## 3. 启动显存七级对账与 `CANN 9.3.0` 图私有池收敛（`02_mem_oom_cliff` + 全拓扑 `rank 0` 启动日志）

| 模型与并行拓扑（`rank 0` 实录） | `u`（预算 `GiB`） | 权重 (`GiB`) | 激活峰值 (`GiB`) | `non_torch` (`GiB`) | NPU 图显存 / 耗时 | 可用 KV 池 (`GiB` / 总词位) | 热身后 `reserved / allocated` (`GiB`) | `worker.py:1144` 预算贴合值（含 `150 MiB` 安全余量） |
|---|---:|---:|---:|---:|---|---|---:|---|
| `Qwen3-0.6B` `TP=1`（`FULL_AND_PIECEWISE`） | `0.82` (`49.98`) | `1.14` | `1.24` | `0.04` | **`0.45 GiB`** / `23 s` | `47.57 GiB` / `445,312` | `49.22 / 48.90` | `46.98 GiB` (`-0.59 GiB`) |
| `Qwen3-0.6B` `TP=1`（`FULL_AND_PIECEWISE`） | `0.85` (`51.81`) | `1.14` | `1.24` | `0.04` | **`0.45 GiB`** / `21 s` | `49.40 GiB` / `462,464` | `51.05 / 50.73` | `48.81 GiB` (`-0.59 GiB`) |
| `Qwen3-0.6B` `TP=1`（`FULL_AND_PIECEWISE`） | `0.90` (`54.86`) | `1.14` | `1.24` | `0.04` | **`0.45 GiB`** / `21 s` | `52.45 GiB` / `491,008` | `54.10 / 53.78` | `51.85 GiB` (`-0.60 GiB`) |
| `Qwen3-0.6B` `TP=1`（`FULL_AND_PIECEWISE`） | `0.92` (`56.08`) | `1.14` | `1.24` | `0.04` | **`0.45 GiB`** / `21 s` | `53.67 GiB` / `502,400` | `55.31 / 55.00` | `53.07 GiB` (`-0.60 GiB`) |
| `Qwen3-0.6B` `TP=1`（`FULL_DECODE_ONLY`） | `0.82..0.92` | `1.14` | `1.24` | `0.04` | **`0.36 GiB`** / `15–17 s` | `47.57..53.67 GiB` | `49.19..55.29 / 48.90..55.00` | 各档低 `0.50–0.51 GiB` |
| `Qwen3-8B` `TP=1`（`FULL_AND_PIECEWISE`） | `0.85` (`51.81`) | `15.29` | `1.25` | `0.04` | **`0.60 GiB`** / `25–26 s` | `35.24 GiB` / `256,512` | `51.15 / 50.71` | `34.49 GiB` (`-0.75 GiB`) |
| `Qwen3-8B` `TP=1`（`FULL_AND_PIECEWISE`） | `0.90` (`54.86`) | `15.29` | `1.25` | `0.04` | **`0.60 GiB`** / `24 s` | `38.29 GiB` / `278,784` | `54.20 / 53.77` | `37.54 GiB` (`-0.75 GiB`) |
| `Qwen3-8B` `TP=2`（`FULL_AND_PIECEWISE`） | `0.85` (`51.81`) | `7.66` | `1.25` | **`0.44`** | **`0.58 GiB`** / `41–42 s` | `42.47 GiB`/卡 / `618,368` | `50.66 / 50.31` | `41.75 GiB` (`-0.72 GiB`) |
| `Qwen3-8B` `TP=4`（`FULL_AND_PIECEWISE`） | `0.85` (`51.81`) | `3.84` | `1.25` | **`0.44`** | **`0.53 GiB`** / `43–44 s` | `46.28 GiB`/卡 / `1,347,968` | `50.62 / 50.32` | `45.61 GiB` (`-0.67 GiB`) |
| `Qwen3-8B` `TP=8`（`FULL_AND_PIECEWISE`, `INFO`） | `0.85` (`51.81`) | `1.94` | `1.25` | **`0.44`** | **`0.52 GiB`** / `46 s` | `48.19 GiB`/卡 / **`2,806,912`** | `50.59 / 50.32` | `47.52 GiB` (`-0.67 GiB`) |
| `Qwen3-8B` `TP=8`（`FULL_AND_PIECEWISE`, `DEBUG`） | `0.85` (`51.81`) | `1.94` | `1.25` | **`0.44`** | **`0.52 GiB`** / `43 s` | `48.18–48.19 GiB`/卡 / `2,806,912` | `50.59 / 50.32` | `47.51–47.52 GiB` |
| `Qwen3-30B-A3B` `TP4+EP4`（`FULL_DECODE_ONLY`） | `0.88` (`53.64`) | `14.27` | `1.24` | **`0.46`** | **`0.48 GiB`** / `28 s` | `37.68 GiB`/卡 / `1,646,208` | `52.42 / 52.14` | `37.06 GiB` (`-0.62 GiB`) |
| `Qwen3-30B-A3B` `DP2+TP4+EP8`（`FULL_DECODE_ONLY`） | `0.88` (`53.64`) | `7.52` | `1.24` | **`0.56`** | **`0.54 GiB`** / `35 s` | `44.32–44.33 GiB`/卡 / **`3,873,024`**（双 DP） | `52.34 / 52.03` | `43.63–43.64 GiB` (`-0.69 GiB`) |

---

## 4. 单卡 ACLGraph 五档矩阵与混杂项 #1（`FULL` 图 KV `Slice`）闭环

### 4.1 单卡 `Qwen3-8B` ACLGraph 矩阵（`u=0.85`，`max_model_len=32768`，`408 → 128` tok，`failed=0`）

| 模式（`03_aclgraph_matrix`） | `c=1` TTFT / TPOT (`ms`) | `c=1` 吞吐 (`tok/s`) | `c=4` TTFT / TPOT (`ms`) | `c=4` 吞吐 (`tok/s`) | `c=16` TTFT / TPOT (`ms`) | `c=16` 吞吐 (`tok/s`) | `c=16` 相对 Eager 倍率 |
|---|---|---|---|---|---|---|---|
| `eager`（`--enforce-eager`） | `271.99 / 120.96` | `8.19` | `376.61 / 128.55` | `19.64` | `449.97 / 132.46` | **`118.49`** | `1.00×` |
| `piecewise`（`PIECEWISE`） | `123.74 / 47.59` | `20.75` | `221.50 / 47.28` | `51.89` | `318.44 / 48.91` | **`313.10`** | `2.64×` |
| `full`（`FULL`） | `68.62 / 24.35` | `40.49` | `108.37 / 24.76` | `99.50` | `230.49 / 26.36` | **`570.32`** | **`4.81×`** |
| `full_and_piecewise_npugraph_ex_on` | `101.68 / 24.92` | `39.17` | `176.66 / 25.29` | `95.03` | `288.31 / 26.18` | **`565.07`** | `4.77×` |
| `breakable_aclgraph` | `88.29 / 24.13` | `40.59` | `167.30 / 24.95` | `97.64` | `278.11 / 26.27` | **`564.70`** | `4.77×` |

### 4.2 混杂项 #1 闭环：`04_full_graph_kv_slice` 设备侧算子时间线（`Qwen3-8B`，`FIA` = `FusedInferAttentionScore`）

| 采集工况 | 设备总算子时间 (`µs`) | `aclnnContiguous_SliceAiCore_Slice` 次数 / 耗时 / 占比 | 全部 `Slice` 次数 / 耗时 / 占比 | `FusedInferAttentionScore`（`FIA`）次数 / 耗时 / 占比 | 整池 KV `Slice` 检出 | 探针请求 TTFT / TPOT (`ms`) |
|---|---:|---|---|---|---:|---|
| `eager_u075`（`--enforce-eager`） | `62,635.44` | **`72` 次 / `190.68 µs` / `0.304%`**（仅 `24×48×128` QKV 视图） | `110` 次 / `272.08 µs` / `0.434%` | `144` 次 / `4,355.72 µs` / `6.954%` | **`false`** | `320.580 / 94.331` |
| `full_u075`（`FULL`） | `44,979.72` | **`0` 次 / `0.0 µs` / `0.0%`** | `2` 次 / `5.22 µs` / `0.012%` | `108` 次 / `2,444.90 µs` / `5.436%` | **`false`** | `108.373 / 25.035` |
| `full_and_piecewise_u085`（`FULL_AND_PIECEWISE`） | `46,613.02` | **`0` 次 / `0.0 µs` / `0.0%`** | `2` 次 / `5.36 µs` / `0.011%` | `144` 次 / `3,703.38 µs` / `7.945%` | **`false`** | `153.579 / 24.037` |

---

## 5. 八卡全拓扑端到端账本与混杂项 #2（`4P4D` 五臂受控实验）闭环

### 5.1 同机 `Qwen3-8B` `TP=1 → 2 → 4 → 8` 扩展与 `DEBUG` 热路径税（`u=0.85`，`FULL_AND_PIECEWISE`，`408 → 128` tok）

| 并行配置（`02_qwen3_8b_tp_scaling`） | KV 容量（词位 / 倍率） | `c=1` TTFT / TPOT (`ms`) | `c=1` 吞吐 (`tok/s`) | `c=4` TTFT / TPOT (`ms`) | `c=4` 吞吐 (`tok/s`) | `c=16` TTFT / TPOT (`ms`) | `c=16` 吞吐 (`tok/s`) |
|---|---|---|---|---|---|---|---|
| `TP=1`（`INFO`） | `256,512` (`1.00×`) | `103.55 / 25.12` | `38.85` | `207.60 / 25.32` | `149.42` | `278.67 / 27.02` | **`550.37`** |
| `TP=2`（`INFO`） | `618,368` (`2.41×`) | `90.47 / 26.96` | `36.41` | `162.46 / 27.69` | `139.07` | `272.93 / 29.06` | **`514.62`** |
| `TP=4`（`INFO`） | `1,347,968` (`5.25×`) | `97.39 / 28.00` | `35.03` | `188.87 / 28.26` | `134.85` | `298.67 / 29.26` | **`508.22`** |
| `TP=8`（`INFO`） | `2,806,912` (**`10.94×`**) | `113.31 / 32.74` | `29.96` | `219.21 / 36.57` | `104.84` | `411.56 / 30.64` | **`474.28`** |
| `TP=8`（`DEBUG`） | `2,806,912` (`10.94×`) | **`131.70 / 33.14`** (`TTFT +16.2%`) | `29.48` | `254.66 / 35.64` | `106.02` | `419.85 / 34.47` (`TPOT +12.5%`) | **`425.46`** (`-10.3%`) |

### 5.2 `Qwen3-30B-A3B` 四卡 `TP4+EP4` vs 八卡 `DP2+TP4+EP8` 混部（`u=0.88`，`FULL_DECODE_ONLY`，`408 → 128` tok）

| 拓扑（`03_qwen3_30b_colocated`） | 单卡权重 / 总 KV 词位 | `c=1` TTFT / TPOT (`ms`) | `c=1` 吞吐 (`tok/s`) | `c=4` TTFT / TPOT (`ms`) | `c=4` 吞吐 (`tok/s`) | `c=16` TTFT / TPOT (`ms`) | `c=16` 吞吐 (`tok/s`) | `c=32` TTFT / TPOT (`ms`) | `c=32` 吞吐 (`tok/s`) |
|---|---|---|---|---|---|---|---|---|---|
| 四卡 `TP4+EP4` | `14.27 GiB` / `1,646,208` | `334.56 / 35.06` | `26.73` | `689.73 / 39.59` | `89.21` | `781.60 / 34.10` | **`399.39`** (`99.85`/卡) | 未采集 | 未采集 |
| 八卡 `DP2+TP4+EP8` | `7.52 GiB` / **`3,873,024`** | `540.28 / 41.70` | `21.93` | `952.75 / 47.94` | `72.28` | `569.42 / 39.79` | **`358.08`** (`-10.3%`) | `1,424.42 / 49.40` | **`528.81`**（较四卡 `c=16` `+32.4%`，`66.10`/卡） |

### 5.3 混杂项 #2 闭环：`Qwen3-30B-A3B` 五臂 `4P4D` 受控 A/B（`u=0.85`，`max_model_len=16384`，`--no-enable-prefix-caching`，`414–415.4 → 128` tok）

| 实验臂（`04_pd_4p4d_controlled_ab`） | 卡数与图模式 | 连接器与代理方向 | `c=1` TTFT / TPOT (`ms`) | `c=1` 吞吐 (`tok/s`) | `c=4` TTFT / TPOT (`ms`) | `c=4` 吞吐 (`tok/s`) | `c=16` TTFT / TPOT (`ms`) | `c=16` 吞吐 (`tok/s`) | KV 跨池传输日志统计（`0` 回退告警） |
|---|---|---|---|---|---|---|---|---|---|
| **Arm A**：混部 Graph | `4` 卡 `FULL_DECODE_ONLY` | 单实例混部（无跨池） | `358.62 / 36.13` | `25.87` | `515.26 / 33.11` | `108.00` | `880.07 / 37.23` | **`359.82`** | — |
| **Arm B**：混部 Eager | `4` 卡 `--enforce-eager` | 单实例混部（无跨池） | `328.98 / 295.48` | `3.38` | `820.41 / 313.45` | `12.55` | `1,266.55 / 317.07` | **`48.59`** (`-86.5%`) | — |
| **Arm C**：`4P4D` Graph V1 | `8` 卡 (`4P+4D`) `FULL_DECODE_ONLY` | `MooncakeConnectorV1`（P-first） | `431.27 / 35.96` | `25.60` | `821.31 / 37.19` | `90.50` | `1,166.54 / 36.77` | **`330.34`** | `100` 条逐 rank 记录（`25` 请求 × `TP4`），中位数 **`11.44 ms`**（均值 `18.718 ms`），P 池离散采样 `2/3` 次 `Running: 0` |
| **Arm D**：`4P4D` Eager V1 | `8` 卡 (`4P+4D`) `--enforce-eager` | `MooncakeConnectorV1`（P-first） | `756.85 / 313.51` | `3.15` | `2,017.16 / 334.87` | `11.35` | `3,216.81 / 446.52` | **`33.68`** (`9.81×` 慢) | `100` 条逐 rank 记录（`25` 请求 × `TP4`），中位数 `11.49 ms`（均值 `18.945 ms`），P 池离散采样 `12/12` 次 `Running: 0` |
| **Arm E**：`4P4D` Graph Layerwise | `8` 卡 (`4P+4D`) `FULL_DECODE_ONLY` | `MooncakeLayerwiseConnector`（D-first） | `500.00 / 36.83` | `24.71` | `959.28 / 34.01` | `91.40` | `1,550.50 / 34.59` | **`306.24`** | `2,496` 条逐层推送任务（`Layer0..Layer47`），中位数 **`0.412 ms`**（均值 `0.753 ms`），P 池离散采样 `2/3` 次 `Running: 0` |
