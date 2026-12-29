# Ascend 910B3 `v0.34.0` GitCode CANNLab Re-Benchmarking Operator Runbook

本手册面向 **Stage 4 真机复测执行人员**，用于在 GitCode CANNLab（`https://gitcode.com/org/cann/cannlab/environment`）上以**完全可复现、带 SHA-256 证据链**的方式完成 `Ascend 910B3`（单卡 + 八卡 A2）在 `releases/v0.34.0` 正式版上的全量复测，关闭 `v0.30.0` 历史基线中遗留的两项 `[I]` 混杂项，并最终退役 `wiki/versions.json` 中的 **显式例外 C（`ascend-910b3-measured`）**。

> **Stage 4 执行完成归档（2026-12-30）**：本手册所定义的 1-Card + 8-Card 复测套件已在 CANNLab 八卡 `Ascend 910B3` 实例 `A2_edtdo`（`CANN 9.3.0 V100R001C13B116`、`HDK 25.5.0`、`torch_npu 2.13.0.post1`、`vllm@62d4bc3c`、`vllm-ascend@4fdaeb39`）上全量跑通并通过 SHA-256 完整性校核（`1card` `58d29834...`、`8card` `c91a2fff...`、`combined` `ce1b087b...`，合计 `1,053` 个文件），两项历史 `[I]` 混杂项全部升级为 `[M]`，**显式例外 C（`ascend-910b3-measured`）已正式退役**。完整实测账本见 [docs/benchmarks/2026-12-30-ascend-910b3-v034-measured-evidence.md](2026-12-30-ascend-910b3-v034-measured-evidence.md)，不可变原始摘录见 [wiki/raw/sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md](../../wiki/raw/sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md)，知识库基线页见 [wiki/sources/ascend-910b3-measured-baseline.md](../../wiki/sources/ascend-910b3-measured-baseline.md)。

> **重要提醒**：本工具包位于 [scripts/benchmarks/v034-910b3/](../../scripts/benchmarks/v034-910b3/)，所有脚本均支持 `--dry-run` 预演模式（`run_8card_suite.sh` 还支持 `PD_4P4D_ARMS=arm_e_4p4d_graph_layerwise bash run_8card_suite.sh --cases 04_pd_4p4d_controlled_ab ...` 按需单臂重跑，并对未知臂名做非零退出校验）。上云开卡前可先在本地跑单测，上卡后先跑 `--dry-run` 确认权重路径与端口无冲突再启动正式压测。

---

## 1. 目标版本钉点与复测核心任务

### 1.1 目标版本钉点（源自 [wiki/versions.json](../../wiki/versions.json)）

| 基线目标 | `vllm-ascend` Git SHA | `vllm` Git SHA | 用途 |
|---|---|---|---|
| **`releases/v0.34.0`（主目标）** | `4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6` | `62d4bc3c7e33b1b6c906e233e6af2d3506c482ca` | 替换历史 `v0.30.0`（`c09d3e20` / `ced6857a`）现役硬件实测基线 |
| `main`（可选加测） | `d99459164dddfb6115d7ec6b07fe476a77706a92` | `65ada0c40e18d1100deee9c3deb351326a309e82` | 验证 `main` 分支后续演进 |

### 1.2 必须攻克的两项 `v0.30.0` `[I]` 混杂项

1. **混杂项 #1（1-Card `04_full_graph_kv_slice`）**：`v0.30.0` 仅采集了 `EAGER` 下的 `aclnnContiguous_SliceAiCore_Slice` 整池 KV 复制耗时（占设备算子时间 `62.220%`），线上 `FULL` 图下是否仍触发整池复制属于条件外推 `[I]`。`run_1card_suite.sh` 通过 `--profiler-config '{"profiler":"torch","torch_profiler_dir":"...","torch_profiler_with_stack":false}'`（替代 `v0.34.0` 已移除的 `VLLM_TORCH_PROFILER_DIR`）+ `/start_profile` → Decode → `/stop_profile` 在同 `u=0.75` 下直接采集 `EAGER` vs `FULL` 对照（并附加采集线上 `u=0.85` `FULL_AND_PIECEWISE` 设备时间线），自动输出 `kv_slice_summary.json` 并校验 `op_statistic.csv` / `kernel_details.csv` 非空数据行与 `fia_op_count > 0`。
2. **混杂项 #2（8-Card `04_pd_4p4d_controlled_ab`）**：`v0.30.0` 的 `4P4D` 同时改变了 PD 拆池、`--enforce-eager`、`max_model_len=16384`、`--no-enable-prefix-caching` 与 `u=0.88→0.85`，导致无法拆分纯 Eager 与纯 PD 各自份额 `[I]`。`run_8card_suite.sh` 固定全部控制变量（`u=0.85`、`max_model_len=16384`、`--no-enable-prefix-caching`、脚本提示词目标参数 `262`——经 `Qwen3` 分词后普通工况实测 `408` 输入词、五臂带 `--unique-prefix` 实测 `414–415.4` 输入词 → `128` 输出词），串联 5 组严格单变量对照：
   - **Arm A**：4 卡混部 `TP4+EP4` + `FULL_DECODE_ONLY`（Graph 基线）
   - **Arm B**：4 卡混部 `TP4+EP4` + `--enforce-eager`（隔离**纯 Eager 惩罚**）
   - **Arm C**：8 卡 `4P4D` + `FULL_DECODE_ONLY` + `MooncakeConnectorV1` + P-first 代理（隔离**纯 Graph 态 PD 惩罚**）
   - **Arm D**：8 卡 `4P4D` + `--enforce-eager` + `MooncakeConnectorV1`（复现 `v0.30.0` 组合态）
   - **Arm E**：8 卡 `4P4D` + `FULL_DECODE_ONLY` + `MooncakeLayerwiseConnector` + **D-first 逐层代理**（量化逐层推 vs 整批拉传输耗时与 TTFT 收益）

---

## 2. CANNLab 实例准备（JupyterLab Web Terminal & SSH 工作流）

### 2.1 实例规格与预估资源开销

| 套件 | 推荐 CANNLab 实例规格 | 预期主机指纹 | 预估运行耗时 | 磁盘占用（原始日志 + Trace） |
|---|---|---|---|---|
| **1-Card Suite** | `1 × Ascend 910B3`（64 GB HBM / `60.96 GiB` OS 可见） | `16 vCPUs` (`2 Sockets / 2 NUMA`)，`~122 GiB` RAM | **35 ~ 50 分钟** | **4 ~ 8 GB**（含 `torch_npu.profiler` Trace） |
| **8-Card Suite** | `8 × Ascend 910B3`（单机八卡 A2） | `192 vCPUs` `TaishanV110` `aarch64` (`8 Sockets / 8 NUMA`, `2400 MHz` 禁睿频)，`1.4 TiB` RAM | **65 ~ 95 分钟** | **12 ~ 20 GB**（含 `TP4` HCCL + 5 组 `4P4D` 日志） |

> 确保 `/mnt/workspace` 剩余可用空间 **≥ 30 GB**（不含模型权重本身）。注意：部分 CANNLab 容器默认将 `/dev/shm` 限制为 **`64M`（`65536 KiB`）** 并注入乱序的宿主设备变量 `ASCEND_VISIBLE_DEVICES=2,3,4,5,6,7,0,1`——`common.sh` 已内置自适应防护（检测到 `/dev/shm < 1 GiB` 时自动将 `TMPDIR` 重定向至 `/mnt/workspace/.tmp` 或可写的 `/etc/devenv` 大容量 tmpfs，在 `env_fingerprint.json` 中记录 `host.dev_shm_kib`，并清空继承的 `ASCEND_VISIBLE_DEVICES` 统一改用确定性 `ASCEND_RT_VISIBLE_DEVICES`）；若自建 Docker 容器，仍建议显式加 `--shm-size=64g`。

### 2.1.1 `releases/v0.34.0` 容器软件栈要求（对齐上游 `vllm-ascend@4fdaeb39`）

| 组件 | `v0.34.0` 推荐/官方目标版本 | 脚本自动探测与挂载行为 |
|---|---|---|
| **CANN + ATB (`nnal`)** | **`CANN 9.3.0`**（兼容探测 `9.1.x+`） | 按 `$ASCEND_TOOLKIT_HOME` → `/usr/local/Ascend/cann` → `/usr/local/Ascend/ascend-toolkit/latest` → `/home/developer/Ascend/cann-*` / `/mnt/workspace/cann*`（按版本号倒序优先新版）自动 `source set_env.sh` 及 `nnal/atb/set_env.sh` |
| **Python / `torch_npu`** | **Python `3.12`**（兼容 `3.10+`），`torch_npu==2.13.0.post1` | 自动激活 `VENV_DIR`（默认 `/mnt/workspace/venv`）并在 `env_fingerprint.json` 校验版本与 40 位精确 Git SHA |
| **Mooncake 传输引擎** | `mooncake-transfer-engine-npu===0.3.14.post1` | `common.sh` 自动将 `site-packages/mooncake*` 动态库目录追加至 `LD_LIBRARY_PATH`；Arm E 通过 `VLLM_LOGGING_CONFIG_PATH` + `sitecustomize.py`（拦截 `VllmWorker` 初始化期的 `vllm_ascend.logger.apply_ascend_log_level()` 重置）仅将 `vllm_ascend.distributed.kv_transfer` 保持为 `DEBUG`（根 `vllm` 仍为 `INFO` 零全局性能污染），稳定采集 `Layer* KV cache transfer task ... took * ms` |
| **回环代理绕过与进程组回收** | `NO_PROXY=127.0.0.1,localhost,::1,${HOST_IP}` + `setsid` | `curl --noproxy '*' --max-time 3`、`bench_client.py` `ProxyHandler({})` 直连本机；所有 `vllm serve` 与 PD 代理（轮询 `/healthcheck`）均以独立进程组启动，退出/OOM 后按 `-PGID` 整组回收并轮询 `npu-smi` HBM 释放 |

### 2.2 上传脚本套件到 CANNLab

**方式 A — SSH / `scp`（推荐，稳定且支持大归档下载）**：

```bash
# 在本地仓库根目录执行（替换为 CANNLab 分配的 SSH 主机与端口）
scp -P <CANNLAB_SSH_PORT> -r scripts/benchmarks/v034-910b3 \
  developer@<CANNLAB_HOST>:/mnt/workspace/v034-910b3-kit
ssh -p <CANNLAB_SSH_PORT> developer@<CANNLAB_HOST> \
  "chmod +x /mnt/workspace/v034-910b3-kit/*.sh /mnt/workspace/v034-910b3-kit/*.py"
```

**方式 B — JupyterLab Web Terminal**：
1. 在 `https://gitcode.com/org/cann/cannlab/environment` 启动目标实例后打开 **JupyterLab** → 左侧文件浏览器进入 `/mnt/workspace`。
2. 打包上传本地 `scripts/benchmarks/v034-910b3`（或在 JupyterLab Terminal 中拉取 `infra-lab` 仓的 `stage4/bench-kit` 分支后复制到 `/mnt/workspace/v034-910b3-kit`）。
3. **务必在 `tmux` 或 `nohup` 内执行长跑脚本**，避免浏览器标签页休眠断开 WebSocket 导致任务中止：

```bash
tmux new -s v034_bench
cd /mnt/workspace/v034-910b3-kit
chmod +x *.sh *.py
```

---

## 3. 模型权重挂载路径与环境核验

### 3.1 权重目录约定（自动探测顺序）

脚本默认在 `MODELS_ROOT=/mnt/workspace/models/models` 下按以下顺序自动查找 `Qwen3-0.6B`、`Qwen3-8B`、`Qwen3-30B-A3B`：

1. `${MODELS_ROOT}/Qwen--<ModelName>/snapshots/master`（与 `v0.30.0` CANNLab 实测完全一致）
2. `${MODELS_ROOT}/Qwen--<ModelName>`
3. `${MODELS_ROOT}/Qwen/<ModelName>`
4. `${MODELS_ROOT}/<ModelName>`

若权重挂在自定义目录，可通过 `--models-root /your/path` 或单独 `--model-06b` / `--model-8b` / `--model-30b` 显式覆盖。若 CANNLab 镜像尚未预置权重，可用 ModelScope 拉取到 `/mnt/workspace/models/models`：

```bash
# 仅在对应目录缺失时执行（约需 1.2 GB / 16 GB / 61 GB 磁盘空间）
modelscope download --model Qwen/Qwen3-0.6B --local_dir /mnt/workspace/models/models/Qwen--Qwen3-0.6B/snapshots/master
modelscope download --model Qwen/Qwen3-8B --local_dir /mnt/workspace/models/models/Qwen--Qwen3-8B/snapshots/master
modelscope download --model Qwen/Qwen3-30B-A3B --local_dir /mnt/workspace/models/models/Qwen--Qwen3-30B-A3B/snapshots/master
```

### 3.2 `v0.34.0` 上卡前置核验（严防旧环境变量暗雷）

执行任何压测前，先核对环境并确认 **SHA 严格匹配 `releases/v0.34.0`**：

```bash
cd /mnt/workspace/v034-910b3-kit

# 先确认容器内无遗留 v0.30.0 危险环境变量（脚本也会自动清理，但建议人工复核）
env | grep -E 'VLLM_USE_V2_MODEL_RUNNER|VLLM_ASCEND_ENABLE_FLASHCOMM1|TASK_QUEUE_ENABLE|VLLM_LOGGING_LEVEL' || true

# 执行环境指纹采集与 v0.34.0 SHA 校验（若使用源码目录安装，补上 --vllm-repo / --vllm-ascend-repo）
./env_probe.sh \
  --output-dir /mnt/workspace/v034_run/probe_check \
  --expected-ref releases/v0.34.0 \
  --vllm-repo /mnt/workspace/vllm \
  --vllm-ascend-repo /mnt/workspace/vllm-ascend \
  --strict-sha
```

核查输出满足以下 4 项方可开跑：
- `CANN` 与 `HDK / npu-smi` 版本非空且 `npu-smi` 无残留占用进程；
- `HBM Visible` 为 `60.96 GiB`（板级标称 `65536 MB`）；
- `vllm` 显示 `62d4bc3c [match]`、`vllm-ascend` 显示 `4fdaeb39 [match]`；
- `Env traps` 无 `error` 级告警（尤其不能存在 `VLLM_USE_V2_MODEL_RUNNER=0`、`TASK_QUEUE_ENABLE=2`、`VLLM_ASCEND_ENABLE_FLASHCOMM1=1`）。

---

## 4. 执行 1-Card 与 8-Card 复测套件

建议将单卡与八卡产出归拢到同一个逻辑运行根目录下：`/mnt/workspace/v034_bundle/1card` 与 `/mnt/workspace/v034_bundle/8card`，方便最后一次性打包与联合校验。

### 4.1 单卡套件（在 1-Card 910B3 实例执行）

```bash
cd /mnt/workspace/v034-910b3-kit

# 1) 干跑预览全部命令与权重路径（不占卡）
./run_1card_suite.sh \
  --output-dir /mnt/workspace/v034_bundle/1card \
  --models-root /mnt/workspace/models/models \
  --expected-ref releases/v0.34.0 \
  --dry-run

# 2) 正式执行全量 1-Card 矩阵（建议在 tmux 内运行）
./run_1card_suite.sh \
  --output-dir /mnt/workspace/v034_bundle/1card \
  --models-root /mnt/workspace/models/models \
  --expected-ref releases/v0.34.0 \
  --vllm-repo /mnt/workspace/vllm \
  --vllm-ascend-repo /mnt/workspace/vllm-ascend \
  2>&1 | tee /mnt/workspace/v034_bundle/1card_console.log
```

如需单独补跑某一项（例如只重跑混杂项 #1 的 `FULL` 图 KV Slice 采集）：

```bash
./run_1card_suite.sh \
  --output-dir /mnt/workspace/v034_bundle/1card \
  --cases 04_full_graph_kv_slice
```

### 4.2 八卡套件（在 8-Card 910B3 实例执行）

```bash
cd /mnt/workspace/v034-910b3-kit

# 1) 干跑预览（确认 --vllm-ascend-repo 指向包含 load_balance_proxy*_server_example.py 的目录）
./run_8card_suite.sh \
  --output-dir /mnt/workspace/v034_bundle/8card \
  --models-root /mnt/workspace/models/models \
  --expected-ref releases/v0.34.0 \
  --vllm-ascend-repo /mnt/workspace/vllm-ascend \
  --dry-run

# 2) 正式执行全量 8-Card 矩阵（含 TP4 HCCL、8B TP1..8、30B 混部与 5 组受控 4P4D A/B）
./run_8card_suite.sh \
  --output-dir /mnt/workspace/v034_bundle/8card \
  --models-root /mnt/workspace/models/models \
  --expected-ref releases/v0.34.0 \
  --vllm-repo /mnt/workspace/vllm \
  --vllm-ascend-repo /mnt/workspace/vllm-ascend \
  2>&1 | tee /mnt/workspace/v034_bundle/8card_console.log
```

> **提示**：若 1-Card 与 8-Card 在两台独立 CANNLab 实例上运行，请将 1-Card 打包后的 `1card/` 目录复制到同一处（或下载到本地合并到同一 `v034_bundle/` 目录）再执行联合归档校验；也可分别传 `--suite 1card` 和 `--suite 8card` 分步校验。

---

## 5. 生成 SHA-256 清单、下载与本地完整性校核

### 5.1 在 CANNLab 上生成清单与确定性 `.tar.gz` 归档

```bash
cd /mnt/workspace/v034-910b3-kit

# 单实例校验（示例：仅 1card 或仅 8card）
python3 archive_evidence.py /mnt/workspace/v034_bundle/1card \
  --suite 1card \
  --expected-ref releases/v0.34.0 \
  --tarball /mnt/workspace/v034_910b3_1card_bundle.tar.gz

python3 archive_evidence.py /mnt/workspace/v034_bundle/8card \
  --suite 8card \
  --expected-ref releases/v0.34.0 \
  --tarball /mnt/workspace/v034_910b3_8card_bundle.tar.gz

# 同实例合并校验与整包归档（1card/ + 8card/ 同位于 /mnt/workspace/v034_bundle 下）
python3 archive_evidence.py /mnt/workspace/v034_bundle \
  --suite both \
  --expected-ref releases/v0.34.0 \
  --tarball /mnt/workspace/v034_910b3_combined_bundle.tar.gz
```

产出文件说明：
- `manifest.sha256.json`：所有原始产物按 POSIX 相对路径排序的逐文件 SHA-256、字节数与根摘要 `bundle_root_sha256`。
- `validation_report.json`：按 [ascend-910b3-measured-baseline.md](../../wiki/sources/ascend-910b3-measured-baseline.md) Schema 校核的字段完整性报告及两项混杂项解决状态。
- `evidence_summary.md`：可直接用于文档入库的实测汇总表（含环境指纹、ACLGraph 矩阵、`FULL` KV Slice 对账、5 组 `4P4D` A/B 对照）。

### 5.2 下载到本地并复验 SHA-256

**SSH 下载**：

```bash
mkdir -p ./stage4_downloads
scp -P <CANNLAB_SSH_PORT> \
  developer@<CANNLAB_HOST>:/mnt/workspace/v034_910b3_*_bundle.tar.gz \
  ./stage4_downloads/
```

**JupyterLab 下载**：在左侧文件树右键点击 `/mnt/workspace/v034_910b3_1card_bundle.tar.gz` 与 `8card_bundle.tar.gz` → **Download**。

**本地解压与联合复验**：

```bash
mkdir -p ./stage4_verified/1card ./stage4_verified/8card
tar -xzf ./stage4_downloads/v034_910b3_1card_bundle.tar.gz -C ./stage4_verified/1card
tar -xzf ./stage4_downloads/v034_910b3_8card_bundle.tar.gz -C ./stage4_verified/8card

# 1) 逐文件复验下载包未被截断或篡改
python scripts/benchmarks/v034-910b3/archive_evidence.py ./stage4_verified/1card --verify
python scripts/benchmarks/v034-910b3/archive_evidence.py ./stage4_verified/8card --verify

# 2) 生成合并后的全量 1card + 8card 清单、联合校核报告与入库摘要
python scripts/benchmarks/v034-910b3/archive_evidence.py ./stage4_verified \
  --suite both \
  --expected-ref releases/v0.34.0
```

确认输出满足：
- `"validation_passed": true`
- `"full_graph_kv_slice_resolved": true`
- `"pd_4p4d_graph_vs_eager_resolved": true`

---

## 6. 证据入库与退役 `wiki/versions.json` 显式例外 C

完成上述联合复验后，按以下顺序将真机实测入库并正式关闭 **显式例外 C（`ascend-910b3-measured`）**：

1. **落盘不可变原始摘录（`wiki/raw/sha256-*.md`）**
   - 将关键原文摘录（硬件指纹、AI Core / HCCL Profiler CSV、启动显存对账、`FULL` KV Slice 轨迹、`4P4D` 五组 A/B 指标与 `manifest.sha256.json` 根摘要）整理为只读摘录文件，通过 `pnpm wiki:drop` 或直接计算文件 SHA-256 命名为 `wiki/raw/sha256-<64位摘要>.md`。
   - 同步归档完整账本至 `docs/benchmarks/<YYYY-MM-DD>-ascend-910b3-v034-measured-evidence.md`。
2. **更新知识库基准源页与 6 张受保护图表**
   - 更新 [wiki/sources/ascend-910b3-measured-baseline.md](../../wiki/sources/ascend-910b3-measured-baseline.md)：
     - 移除页首“显式例外 C（历史硬件实测归档）”提示框；
     - 将 `sources` 中的 `vllm-ascend@c09d3e20` / `vllm@ced6857a` 全部升级为 `vllm-ascend@4fdaeb39` / `vllm@62d4bc3c` 并绑定新的 `raw/sha256-*.md` 行段；
     - 将 `verified` 设为 `[releases/v0.34.0]`（若同步测了 `main` 则 `[releases/v0.34.0, main]`）；
     - 将两项已实测解决的 `[I]` 混杂项结论升级为 `[M]`。
   - 按新实测数据逐一刷新历史曾受例外 C 保护（现已随例外 C 一并退役）的 6 张 YAML 图表：
     - `wiki/diagrams/acl-graph-fig-910b3-u090-oom-and-tp-growth.yaml`
     - `wiki/diagrams/afa-fig-kv-interleaved-contiguous-tax.yaml`
     - `wiki/diagrams/ep-fig-910b3-moe-vs-dense-and-ep8.yaml`
     - `wiki/diagrams/pd-fig-910b3-short-prompt-and-eager-trap.yaml`
     - `wiki/diagrams/tp-fig-910b3-negative-scaling.yaml`
     - `wiki/diagrams/roofline-ceiling-and-shift.yaml`
3. **移除 `wiki/versions.json` 中的例外 C 登记**
   - 编辑 [wiki/versions.json](../../wiki/versions.json)，删除 `exceptions.ascend-910b3-measured` 整个对象（保留其他未退役例外如 `rfork`、`glm-5-3-flash`）。
4. **全量门禁验收**
   - 运行以下只读与构建门禁，确保零报错、零历史 SHA 漂移：
     ```bash
     pnpm wiki:build
     pnpm wiki:lint
     pnpm wiki:audit
     pnpm wiki:versions
     pnpm lab verify
     pnpm test:integration
     pnpm build
     ```
   - 所有门禁全绿后，即可宣布 Stage 4 闭环、显式例外 C 正式退役。
