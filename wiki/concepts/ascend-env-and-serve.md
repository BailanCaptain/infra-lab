---
id: ascend-env-and-serve
title: 容器镜像、核心环境变量与 vllm serve 最小起服务清单
type: concept
origin: direct
legacyAnchors:
  1-底层-cann-与-atb-环境脚本裸机必跑官方镜像已内置: 1-底层-cann-与加速库-atb-脚本裸机必跑官方镜像已内置
  2-框架入口与显存分配器实读变量vllmenvspy--platformpy: 2-框架入口与显存分配器实读变量
  3-插件与通信仓内实读变量及-v0300-旧变量下线大坑: 3-插件与通信仓内实读变量及旧变量下线大坑
  4-无仓内读取点的底层变量与祖传脚本甄别诚实标-unknown: 4-无仓内读取点的底层变量与祖传脚本甄别
  3-从单机扩到双机主从节点最小增补参数v0300: 3-从单机扩到双机主从节点最小增补参数
  第一步容器怎么挂设备驱动与缓存: 第一道关容器怎么挂设备驱动与缓存
  第二步环境变量四层体系谁真的在代码里被读取: 第二道关环境变量四层甄别谁在代码里真被读取
  第三步单机-vllm-serve-最小起服务清单与三步冒烟测试: 第三道关单机-vllm-serve-最小起服务与三步冒烟闭环
  1-三套单机最小启动模板: 1-三套最小单机启动清单a2a3-单卡四卡-moe-与-310p
  2-三步递进冒烟探针与优雅停服: 2-第四道关三步递进冒烟探针与优雅停服
  常见误解: 容器挂载与起服常见报错核对
  生产边界与防坑速查表: 容器挂载与起服常见报错核对
summary: >-
  按宿主机设备直通、环境变量四层甄别、最小起服务命令与三步冒烟的真实上线顺序，打通昇腾 A2/A3/310P/950DT 容器挂载、6 项退役旧开关排雷、910B3 显存余量与双机最小增补。
aliases:
  - vllm serve
  - 容器镜像
  - 环境变量
  - docker run
  - 最小起服务
  - 冒烟测试
  - VLLM_USE_MODELSCOPE
  - vllm_ascend/envs.py
  - set_env.sh
  - 容器挂卡与设备枚举
  - 设备枚举失败
chapters:
  - '07'
order: 20
sources:
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/installation/prebuilt_image.inc.md#L12-L26'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/quick_start/ascend_image/atlas-a2.inc.md#L25-L52'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/quick_start/ascend_image/atlas-a3.inc.md#L26-L55'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/quick_start/ascend_image/atlas-200i-pro.inc.md#L27-L62'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/quick_start/ascend_image/atlas-950dt.inc.md#L25-L49'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/installation/existing_cann_environment.inc.md#L35-L49'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/quick_start/online/qwen3-0.6b-310p.inc.md#L1-L65'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/configuration/additional_config.md#L57-L150'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/pipeline_parallel.md#L420-L424'
  - 'vllm-ascend@c09d3e20:mkdocs.yml#L171-L181'
  - 'vllm-ascend@c09d3e20:Dockerfile#L17-L68'
  - 'vllm-ascend@c09d3e20:vllm_ascend/envs.py#L31-L93'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L30-L98'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L478-L1481'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L120-L756'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L803-L823'
  - 'vllm-ascend@4fdaeb39:csrc/mc2/dispatch_ffn_combine/op_host/dispatch_ffn_combine_tiling.cpp#L28-L82'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/device_op.py#L1315-L1320'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/utils/utils.py#L109-L116'
  - 'vllm@ced6857a:vllm/envs.py#L705-L932'
  - 'vllm@62d4bc3c:vllm/entrypoints/serve/instrumentator/health.py#L20-L33'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L705-L1510'
  - 'vllm@ced6857a:vllm/config/model.py#L2176-L2188'
  - 'vllm@62d4bc3c:vllm/entrypoints/launchers/api_server/app_state.py#L49-L61'
  - 'vllm@62d4bc3c:vllm/entrypoints/openai/models/serving.py#L47-L77'
  - 'vllm@ced6857a:vllm/config/cache.py#L102-L106'
  - 'vllm@ced6857a:vllm/config/model.py#L214-L303'
  - 'vllm@ced6857a:vllm/entrypoints/openai/chat_completion/api_router.py#L40-L60'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: ascend-model-onboarding
    kind: builds-on
    note: 承接五维兼容版本、仍维护部署指南核验与权重格式选型结论，把选定的镜像与权重真正拉起成在线服务
  - to: hf-model-anatomy
    kind: builds-on
    note: 将从 config.json 与分词模板读出的架构、上下文上限与精度字段转化为 vllm serve 启动参数
  - to: hardware-devices
    kind: builds-on
    note: 对照四族昇腾硬件与 A3 双裸片物理拓扑，理解 /dev/davinci* 设备节点挂载与逻辑卡重映射
  - to: npu-worker-lifecycle
    kind: builds-on
    note: 理解敲下 vllm serve 后权重加载、显存摸底与 ACL Graph 录图的冷启动阶段耗时
contradicts: []
updated: '2026-12-12'
---

镜像核对完了，权重目录也算清了（[新模型上线标准流程](ascend-model-onboarding.md)与[读懂 HF 模型目录](hf-model-anatomy.md)），可在昇腾服务器上真正敲下 `docker run` 和 `vllm serve` 时，最容易栽在临门一脚：进了容器却摸不到 NPU、多卡刚拉起就抛 `Bus error`、从老脚本抄来二十行 `export` 却有六项早已静默作废，或者切完 KV cache 后在录图阶段直接爆了显存。

把一台装好驱动的昇腾主机拉成稳定对外响应的在线服务，按系统层次从底向上要依次打通**容器硬件直通、环境变量四层甄别、最小启动命令与真机余量、就绪冒烟与优雅停服**四道关。本页在全站默认 `v0.30.0` 基线下帮你把最小服务干净拉起并验通；跑通之后的完整并发调参、批预算 6 分支求值与 P/D 双实例联检，交由[昇腾 vllm serve 调参全景指南](core-cli-params.md)接力。

## 上线四道关全景：从裸机板卡到对外响应谁管哪一环

动手前先把整条启动链摆平，看清每一关管的是哪一层系统边界、过关的硬标准是什么。后面遇到报错，直接按关口对号入座就能缩窄排查面：

| 上线关口 | 负责哪一层系统边界 | 这一关必须定准的核心项 | 过关硬标准 / 深度专页 |
| --- | --- | --- | --- |
| **第一道关 · 容器直通** | 宿主机内核驱动 ↔ Docker 容器 | 四族镜像标签、`--device` 节点（A3 成对、200I Pro 附加节点）、驱动 `-v` 挂载、`--shm-size` 与权重缓存 | `npu-smi info` 正常且 `torch.npu.is_available()` 为 `True`；宿主机内存稳态见[宿主机内存与大页](host-memory-and-hugepages.md) |
| **第二道关 · 环境变量** | Shell → CANN/ATB → `vllm` / `vllm-ascend` → HCCL | 裸机两份 `set_env.sh`、仓内实读变量、`6` 项已退役旧开关、底层 `unknown` 甄别与日志级别 | 清掉退役旧开关，关掉 `DEBUG` 热路径开销；深层下发与分配器调优见[运行时与下发调优](ascend-runtime-and-tuning.md) |
| **第三道关 · 最小起服** | `vllm serve` CLI → `EngineCore` / `NPUWorker` | 模型路径与短名、并行卡数、`--max-model-len`、显存水位 `u`、精度/量化、`FULL_DECODE_ONLY` 与 `310P` 约束 | 避开录图期 OOM 与 `FULL_AND_PIECEWISE` 静默关融合；完整调参见[调参全景指南](core-cli-params.md) |
| **第四道关 · 冒烟停服** | `API Server` HTTP 端口与信号回收 | 等完冷启动录图 → `/health` → `/v1/models` → `/v1/chat/completions` → `SIGINT` 优雅停服 | 首单吐出非空文本，停服后 `npu-smi` 显存归零；冷启动阶段耗时见[NPUWorker 启动](npu-worker-lifecycle.md) |

## 第一道关：容器怎么挂设备、驱动与缓存？

先立住最核心的物理边界：**容器里装的只是用户态软件栈，真正驱动芯片的内核驱动留在宿主机上。**

官方预构建镜像 `quay.io/ascend/vllm-ascend` 按硬件族提供四个标签：`v0.30.0` 对应 Atlas A2，`-a3` 对应 Atlas A3，`-310p` 对应 Atlas 300I DUO / Atlas 200I Pro，`-a5` 对应 Atlas 950DT，每类标签均提供对应的 `-openeuler` 变体，默认工作目录为 `/workspace`。这些预构建镜像统一基于 `cann:9.2.1` 底座，已内置用户态工具包 CANN、对应硬件算子包、神经网络加速库 **NNAL**（内含大模型算子库 **ATB**）、`torch_npu`、`vllm` 与 `modelscope<1.38`（若在宿主机裸机自装，`v0.30.0` 版本策略页与 `Dockerfile` 锁定的主基线同样为 **CANN `9.2.1`**，配套 NNAL `9.2.0`、`torch 2.10.0`、`torch-npu 2.10.0.post7` 与 `triton-ascend 3.6.0.post2`；注意上游 `mkdocs.yml` 站点文档宏 `release_cann_version` 在 `c09d3e20` 滞留 `"9.2.0"`，以 `versioning_policy.md` 与 `Dockerfile` 的 `9.2.1` 为准）。

但如果启动容器时不把宿主机的 NPU 设备节点和内核驱动动态库递进容器，容器里的框架就像握着方向盘却没接上底盘，连芯片都摸不到：

```wiki-diagram
file: env-serve-container-mounts
```

对着上图看，`docker run` 的四组参数对应打通硬件与存储的四个接口，漏掉任意一组都会触发固定症状：

| 参数组 | 必传挂载项与推荐值 | 物理作用与漏掉的后果 |
| --- | --- | --- |
| **1. 计算与管理设备（`--device`）** | `/dev/davinci0..N`、`/dev/davinci_manager`、`/dev/devmm_svm`、`/dev/hisi_hdc` | 把计算芯片、设备管理通道、共享虚拟内存与主机设备通信通道暴露进容器。漏挂任意通道，容器内无法打开 NPU 设备 |
| **2. 宿主机驱动直通（`-v`）** | `/usr/local/Ascend/driver/lib64/`、`driver/version.info`、`/etc/ascend_install.info`、`/usr/local/dcmi`、`/usr/local/bin/npu-smi` | 让容器内 CANN 加载与宿主机内核完全同版本的 `libascend_hal.so` 并做版本校验。漏挂会导致 `torch.npu.is_available()` 返回 `False`，或找不到 `npu-smi` |
| **3. 共享内存与端口（`--shm-size` / `-p`）** | 单卡至少 `--shm-size=1g`，多卡并行推荐 `--shm-size=16g`；单机用 `-p 8000:8000` 或 `--net=host` | Docker 默认只给 `/dev/shm` 分 `64 MiB`。多卡推理时，每张卡的 **Worker**（加载权重并执行计算的进程）要经共享内存交换队列与张量，空间耗尽会直接抛 `Bus error`（`/dev/shm`、`memlock` 锁页配额与宿主机静态大页的分工见[宿主机内存底座与静态大页](host-memory-and-hugepages.md#容器---shm-sizedevshmmemlock-与宿主机内核稳态四件套)） |
| **4. 权重缓存与空闲卡隔离** | `-v "$MODEL_CACHE:/root/.cache"`（或挂载本地权重盘）；容器内设 `ASCEND_RT_VISIBLE_DEVICES` | 避免带 `--rm` 退出容器后重新下载几十 GiB 权重。多人共用八卡主机时，容器可挂入整机设备，进容器后再用 `ASCEND_RT_VISIBLE_DEVICES=2,3` 切出空闲卡，进程内自动重编号为逻辑卡 `0, 1` |

五类常见硬件形态在设备节点、权限和网络参数上有硬差异，开容器前先按卡型对号入座：

| 硬件型号 | 官方镜像标签（Ubuntu / openEuler） | 设备挂载与网络差异要点 |
| --- | --- | --- |
| **Atlas A2** | `v0.30.0` / `v0.30.0-openeuler` | 单物理卡对应 1 个 `/dev/davinciN`；配齐 `davinci_manager`、`devmm_svm`、`hisi_hdc` 与 `-p 8000:8000` |
| **Atlas A3** | `v0.30.0-a3` / `v0.30.0-a3-openeuler` | **单张物理板卡封装两颗裸片**，对应一对设备节点（如 `davinci0` + `davinci1`，整机 8 卡共 `0..15`，详见[硬件设备](hardware-devices.md)），必须成对挂载 |
| **Atlas 300I DUO** | `v0.30.0-310p` / `v0.30.0-310p-openeuler` | 容器设备与驱动挂载同 Atlas A2；起服阶段须改 `--dtype float16` 并关闭 `enable_npugraph_ex` |
| **Atlas 200I Pro** | `v0.30.0-310p` / `v0.30.0-310p-openeuler` | 官方模板需加 `--privileged` 与 `--shm-size=10g`，除 `davinci0` / `davinci_manager` 外还需挂 `/dev/ascend_manager`、`/dev/user_config` 及宿主机 `/var/dmp_daemon`、`/var/slogd`、`/usr/local/sbin/npu-smi` 等库与配置；起服要求同 `310P` |
| **Atlas 950DT** | `v0.30.0-a5` / `v0.30.0-a5-openeuler` | 官方模板省去 `/dev/devmm_svm`，额外挂载 `/usr/local/Ascend/driver/tools/hccn_tool`，并使用 `--net=host` |

以 **Atlas A3** 挂载两张物理卡（成对挂入 `davinci0..3`，覆盖后文单卡清单 A 与四逻辑卡清单 B `TP=4`）并挂载本地缓存目录为例，标准启动容器与两步入站验活命令如下（仅跑单卡清单 A 时保留 `davinci0` + `davinci1` 即可）：

```bash
export IMAGE=quay.io/ascend/vllm-ascend:v0.30.0-a3
export MODEL_CACHE="${HOME}/.cache"
mkdir -p "$MODEL_CACHE"

docker run --rm -it \
    --name vllm-ascend-dev \
    --shm-size=16g \
    --device /dev/davinci0 \
    --device /dev/davinci1 \
    --device /dev/davinci2 \
    --device /dev/davinci3 \
    --device /dev/davinci_manager \
    --device /dev/devmm_svm \
    --device /dev/hisi_hdc \
    -v /usr/local/dcmi:/usr/local/dcmi \
    -v /usr/local/bin/npu-smi:/usr/local/bin/npu-smi \
    -v /usr/local/Ascend/driver/lib64/:/usr/local/Ascend/driver/lib64/ \
    -v /usr/local/Ascend/driver/version.info:/usr/local/Ascend/driver/version.info \
    -v /etc/ascend_install.info:/etc/ascend_install.info \
    -v "$MODEL_CACHE:/root/.cache" \
    -p 8000:8000 \
    "$IMAGE" bash
```

进容器后立刻执行两步验活，看到芯片型号、空闲显存以及 `vLLM Ascend environment: OK`，才算真正打通第一道关：

```bash
npu-smi info
python3 -c 'import torch, vllm, vllm_ascend; assert torch.npu.is_available(); print("vLLM Ascend environment: OK")'
```

## 第二道关：环境变量四层甄别——谁在代码里真被读取？

接手旧项目或参考网文时，常会看到 `vllm serve` 前面贴了二十多行 `export`。盲目照抄极易埋雷：有的镜像早已默认写好，有的在 `v0.30.0` 里已经被彻底移除、写了既不报错也不生效，还有的属于闭源通信库才可能读取的开关。

摆脱“玄学抄脚本”最稳妥的办法，是按**两仓代码里到底有没有真实读取点**，把所有变量切进四层来看：

| 分层 | 代表变量 / 入口 | 真实消费方与线上红线 |
| --- | --- | --- |
| **1. 底层 CANN / ATB 脚本** | `ascend-toolkit/set_env.sh`、`nnal/atb/set_env.sh`；默认 `TASK_QUEUE_ENABLE=1`、`OMP_NUM_THREADS=1` | 官方镜像已固化；裸机或自建镜像漏 `source` 第二句即报缺 `libatb.so` |
| **2. 框架入口与显存分配器** | `ASCEND_RT_VISIBLE_DEVICES`、`PYTORCH_NPU_ALLOC_CONF`、`VLLM_USE_MODELSCOPE`、`VLLM_WORKER_MULTIPROC_METHOD=spawn`、`VLLM_HOST_IP` / `VLLM_PORT` | `vllm/envs.py` 与 `platform.py` 实读；非睡眠模式自动追加 `expandable_segments:True`，`VLLM_PORT` 须纯整数 |
| **3. 插件与通信仓内实读** | `vllm_ascend/envs.py` 14 项（`VLLM_VERSION` / `ASCEND_HOME_PATH` / `HCCL_SO_PATH` 等）、`HCCL_BUFFSIZE`、`HCCL_OP_EXPANSION_MODE` | 开源两仓 C++/Python 明确读点；注意 `6` 项已退役旧开关（`ENABLE_NZ` 等）在 `v0.30.0` 零读取，须改传 `--additional-config` |
| **4. 两仓零读取底层变量** | `HCCL_BUFFSIZE_EP`、`HCCL_SOCKET_IFNAME` 等 `45+` 项 | 开源两仓无读点，闭源 `libhccl.so` 可能底层消费；诚实标 `unknown`，单机最小起服不盲抄 |

### 1. 底层 CANN 与加速库 ATB 脚本（裸机必跑，官方镜像已内置）

使用官方预构建镜像时，构建阶段已经把底层工具链路径固化进去了，进容器不需要手敲 `source`。但只要切到宿主机裸机或自建基础镜像，拉起服务前**必须按顺序执行两份初始化脚本**：

```bash
source /usr/local/Ascend/ascend-toolkit/set_env.sh
source /usr/local/Ascend/nnal/atb/set_env.sh
```

第一句把 `ASCEND_HOME_PATH`、`ASCEND_OPP_PATH` 和工具包动态库路径写进环境；第二句把加速库 ATB 注册进动态库搜索路径。哪怕只漏掉第二句，运行时就会直接报 `libatb.so: cannot open shared object file`。

此外，官方四个硬件族的 `Dockerfile` 都默认写入了两个保护性变量：

- **`TASK_QUEUE_ENABLE=1`**：开启 `torch_npu` 一级异步算子下发队列，减少 Host CPU 喂活停顿（`0/1/2` 三档机制以及设为 `2` 时的显存峰值、图捕获限制见[昇腾算子下发流水与运行时调优](ascend-runtime-and-tuning.md#task_queue_enable0--1--2-二级异步下发流水线与两大边界)）。
- **`OMP_NUM_THREADS=1`**：限制每个进程内的 OpenMP 线程数，防止多卡 Worker 同时拉起时互抢 CPU 核拖慢调度。

### 2. 框架入口与显存分配器实读变量

这一层由 `vllm` 与 `vllm-ascend` 的 Python 代码直接读取，管的是可见卡切分、显存分配策略、权重拉取、子进程派生和网络地址五件基本事：

- **`ASCEND_RT_VISIBLE_DEVICES`**：昇腾平台上唯一被 `NPUPlatform` 和 CPU 绑核逻辑认可的可见卡变量。设置 `export ASCEND_RT_VISIBLE_DEVICES=2,3` 后，进程内的逻辑 `NPU 0, 1` 就对应宿主机设备 `2, 3`。千万别顺手写成 `CUDA_VISIBLE_DEVICES`，也别漏掉中间的 `RT_` 写成 `ASCEND_VISIBLE_DEVICES`——这两者框架都不会认。
- **`PYTORCH_NPU_ALLOC_CONF`**：控制 `torch_npu` 如何切分与复用片上高带宽显存（**HBM**）。平台初始化顺序有两步联动：第 5 步 `rl_config.apply()` 在开启强化学习模式（`rl_config.enabled=true`）时会先剥离所有的 `expandable_segments:*`（连同用户手写的 `expandable_segments:False` 也会一并删去）；到了第 10 步 `_set_pytorch_npu_alloc_env()`，只要未开睡眠模式（`--enable-sleep-mode`）、此时串中不存在 `expandable_segments:False`，且未配置互斥项 `max_split_size_mb` 或 `garbage_collection_threshold`，代码就会自动注入或回填 `expandable_segments:True` 以减少显存碎片。因此 RL 场景下不能靠手写 `expandable_segments:False` 保持剥离（会被第 5 步剥除后在第 10 步重新回填为 `True`），须配合 `--enable-sleep-mode` 或配置互斥项（如 `max_split_size_mb`）保持剥离生效（跨流提前复用与禁切大块细则见[PYTORCH_NPU_ALLOC_CONF 调优](ascend-runtime-and-tuning.md#pytorch_npu_alloc_conf跨流显存提前复用-vs-禁切大块)）。
- **`VLLM_USE_MODELSCOPE=True`**：机器无法直连 HuggingFace 时，设为 `True` 即可改从魔搭社区（ModelScope）拉取权重，官方镜像已预装 `modelscope<1.38`。直接加载本地磁盘权重目录时不需要设置这一项。
- **`VLLM_WORKER_MULTIPROC_METHOD=spawn`**：决定多进程执行器（`--distributed-executor-backend mp`）用“全新拉起（`spawn`）”还是“原地分叉（`fork`）”派生子进程。在线运行 `vllm serve` 且未手设该变量时，服务入口会自动注入 `"spawn"`；但在自写 Python 离线脚本里调用 `LLM(...)` 时默认仍为 `"fork"`，一旦父进程提前碰过 NPU 上下文再 `fork`，子进程极易死锁卡死，此时必须显式设为 `spawn`。
- **`VLLM_HOST_IP` 与 `VLLM_PORT`**：多网卡环境下固定本机通信 IP 与内部起始端口。特别注意 `VLLM_PORT` 必须是纯整数：如果在 Kubernetes 里刚好建了同名 Service，集群会自动往容器注入形如 `tcp://10.x.x.x:8000` 的环境变量，导致启动时解析端口直接抛 `ValueError`。

还有两条容易忽略的运行时细节：其一，`vllm-ascend` 平台模块在导入期会自动写入 `VLLM_DISABLE_SHARED_EXPERTS_STREAM=1`，并默认把 `VLLM_USE_BREAKABLE_CUDAGRAPH` 设为 `"0"`，防止上游对部分架构自动切入可打断图；其二，**生产与压测环境严禁留着 `VLLM_LOGGING_LEVEL=DEBUG`**。在 `Ascend 910B3` 八卡真机实测（`TP=8`、`c=1` 单样本）中，`DEBUG` 分支每步都会触发高频显存查询与图输入指针校验，直接把单请求首字时延 TTFT 从 `139.07 ms` 拖慢到 `193.98 ms`（劣化 **`+39.48%`**，见[Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)）。

### 3. 插件与通信仓内实读变量（及旧变量下线大坑）

很多人以为昇腾插件里藏着几十个环境变量，其实 `v0.30.0` 的 `vllm_ascend/envs.py` 一共只保留了 **`14` 项**变量（**`8` 项编译期** + **`6` 项运行期**；后续演进见页末四版本对照）。编译期 `8` 项只在源码编译算子时用到，包括 `MAX_JOBS`、`SOC_VERSION`、`COMPILE_CUSTOM_KERNELS` 以及控制 CMake 批量拷贝路径的 `VLLM_ASCEND_ENABLE_BATCH_MEMCPY` 等；日常起服真正会碰到的运行期项主要是 `VLLM_VERSION`、`ASCEND_HOME_PATH` 与 `HCCL_SO_PATH`。其中 `VLLM_VERSION` 只有在你源码安装了非标准开发版 `vllm`、启动触发 `InvalidVersion` 时才需要手设 `0.30.0` 覆盖，官方带 `+empty` 后缀的版本号代码会自动剥离。

多卡集合通信库 **HCCL**（详见[CANN 与 HCCL](cann-hccl.md)）在开源两仓代码里有明确读取点的运行期变量主要有三组：

- **`HCCL_BUFFSIZE`**：通算融合算子 **MC2**（把矩阵计算与跨卡通信重叠执行的算子，见[MC2 还是 AllGather](expert-parallel.md#mc2-还是-allgather)）在 C++ tiling 中直接读取该变量，单位为 MB，未设置时默认 **`200` MB**。单机四卡 Atlas A2（`ep_world_size = 4 < 16`）走的是 `ALLGATHER` 而非 MC2，不必盲目调大白吃每卡非 PyTorch 显存；启用 MC2 或大规模多机 EP 时，再按模型指南调至 `256` 或 `1024`。
- **`HCCL_OP_EXPANSION_MODE`**：控制 HCCL 集合通信算子的芯片展开方式。不设置时默认走 AI CPU；在 Atlas A2/A3 上设为 `"AIV"` 时由底层 HCCL 展开到向量核以配合静态图捕获（`vllm-ascend` 也会为 `MiniMax-M2` 录图自动注入 `"AIV"`）；在 Atlas 950DT 上设为 `"CCU_SCHED"` 时，`device_op.py` 会显式读取该值并把通信模式切为 `"ccu"`。
- **`HCCL_RDMA_TIMEOUT` 与 `HCCL_RDMA_RETRY_CNT`**：跨节点 KV 传输层在 Python 中直接读取这两项（默认 `20` 与 `7`）来换算传输超时上限，也可由 `ASCEND_TRANSFER_TIMEOUT` 直接覆写。

> **升级 `v0.30.0` 最危险的静默暗坑：`6` 项旧环境变量已彻底退役。** 下表左列这六项在开源两仓里运行期读取次数全部为 **`0`**——继续在脚本里 `export` **既不报错也不生效**，所有对应开关都已收口到 `--additional-config`（完整机制见[Ascend 配置体系](ascend-config-system.md)）：

| 已退役旧环境变量（`0` 处运行期读取） | `v0.30.0` 唯一生效入口（`--additional-config`） | 默认值与行为要点 |
| --- | --- | --- |
| `VLLM_ASCEND_ENABLE_NZ` | `weight_nz_mode` | 默认 `1`（仅量化权重转昇腾分块排布 **NZ**，见[张量存储布局](tensor-layout.md)）；`0` 关闭，`2` 浮点权重也尽量转 NZ |
| `VLLM_ASCEND_ENABLE_MLAPO` | `enable_mlapo` | 默认 `True`（层间自适应并行优化） |
| `VLLM_ASCEND_ENABLE_FUSED_MC2` | `enable_fused_mc2` | 默认 `0`（`1` 选 `dispatch_ffn_combine`，`2` 选 CANN MegaMoe） |
| `MSMONITOR_USE_DAEMON` | `msmonitor_use_daemon` | 默认 `False`（msmonitor 守护模式） |
| `VLLM_ASCEND_FUSION_OP_TRANSPOSE_KV_CACHE_BY_BLOCK` | `enable_transpose_kv_cache_by_block` | 默认 `True`（按块转置 KV cache 融合算子） |
| `VLLM_ASCEND_BALANCE_SCHEDULING` | `scheduler_config.enable_balance_scheduling` | 默认 `False`（均衡调度扩展） |

举个线上最常踩空的例子：想关闭权重转 NZ 时，继续写 `export VLLM_ASCEND_ENABLE_NZ=0` 毫无作用，量化权重仍会按默认 `weight_nz_mode=1` 转换，必须改传 `--additional-config '{"weight_nz_mode": 0}'`。目前只有 **`VLLM_ASCEND_ENABLE_FLASHCOMM1`** 仍保留了 `os.getenv` 兼容回退，但新部署也建议统一迁入 `additional_config.enable_flashcomm1`。

### 4. 无仓内读取点的底层变量与祖传脚本甄别

接手别人的多机脚本时，还会常见一长串 `HCCL_*`、`ASCEND_*` 或 `PT_HCCL_*` 变量，例如 `HCCL_BUFFSIZE_EP`、`HCCL_SOCKET_IFNAME`、`HCCL_INTRA_ROCE_ENABLE` 等 `45+` 项。在 `vllm` 与 `vllm-ascend` 两仓的 Python 和 C++ 源码里检索它们，读取次数全都是 **`0`**。面对这类变量，守住两条务实纪律：

1. **别武断判成拼写错误，诚实标为底层待核（`unknown`）**：开源框架代码没读，不代表闭源 `libhccl.so` 或 CANN 运行时在 C 层不会直接 `getenv` 消费它们。在查到目标版本 CANN 官方手册佐证之前，标成 `unknown` 提示核对，而不是随手删掉。
2. **单机首次拉起服务，绝不盲抄跨机全家桶**：单机多卡走机内高速互联，用不到跨机网卡选路或超大规模通信参数。先拿一份干净的最小基线跑通，只有目标模型的官方部署指南明确点名某项变量时，再逐项补上。

拿不准手里脚本里的 `HCCL_*`、`VLLM_ASCEND_*` 或 `--additional-config` 在新版本里是否还生效时，可以对照[昇腾附加配置体系](ascend-config-system.md)按目标反查，或把完整启动命令贴进[推理工作台](#/tools)一次扫清退役变量与参数冲突。

## 第三道关：单机 `vllm serve` 最小起服务与三步冒烟闭环

容器验活过了、环境变量也清干净了，单机拉起在线服务只需盯牢六个基础命令行参数（就绪后依次过 `GET /health → GET /v1/models → POST /v1/chat/completions` 三步递进冒烟，详见下方模板与探针）。跨机分离部署和高阶算子融合都留到跑通后再加，首轮验证越干净越容易定位问题：

| 核心参数 | 首轮验证推荐写法 | 为什么必须配准（漏配会怎样） |
| --- | --- | --- |
| `<model>` 与 `--served-model-name` | `/root/.cache/Qwen3-8B --served-model-name qwen3-8b` | 指定本地权重路径并给接口起短名；省略 `--served-model-name` 时服务端会把整串绝对路径当模型 ID，客户端发短名请求会直接收到 `404`（见[请求入口](api-server-entry.md)） |
| `--tensor-parallel-size`（`-tp`） | 单卡 `1`；四卡 `4`（MoE 叠开 `--enable-expert-parallel`） | 指定 **TP**（张量并行）卡数；本地并行所需总卡数（`TP × PP × PCP`）须与 `ASCEND_RT_VISIBLE_DEVICES` 放出的逻辑卡数匹配；MoE 模型开启 **EP**（专家并行）时补 `--enable-expert-parallel` |
| `--max-model-len` | 首轮传 `8192` 或 `16384` | 给单条请求的“输入 + 输出总 token”封顶；不传时默认取 `config.json` 原生上限（常见 `32768` 或 `40960`），显存较小卡容易在启动预检报错 |
| `--gpu-memory-utilization` | 稠密显式传 `0.85`、MoE 传 `0.88`（`v0.30.0` 默认 `0.92`） | `Ascend 910B3` 进程可见显存基数为 `60.96 GiB`，默认 `0.92` 只留 `4.88 GiB` 预算外空间，极易在录图期 OOM（实测 `Qwen3-0.6B` 在 `u=0.90` 捕获失败、降至 `0.82` 成功）；显式降到 `0.85 / 0.88` 给图池和集合通信留足余量（见[KV 显存探测](kv-cache-memory-profiling.md)） |
| `--dtype` 与 `--quantization` | A2 / A3 / 950DT 浮点免传（默认 `auto`，对 Qwen3 自动解析为 `BF16`），ModelSlim 量化传 `--quantization ascend`；**`310P` 必传 `--dtype float16`** | `310P` 硬件不支持 `BF16`，跑浮点模型漏传 `--dtype float16` 会当场失败 |
| `--compilation-config` 与 `--additional-config` | A2 / A3 显式传 `'{"cudagraph_mode":"FULL_DECODE_ONLY"}'`；**`310P` 必关 `enable_npugraph_ex`** | `v0.30.0` 默认 `FULL_AND_PIECEWISE` 会静默关闭 `npugraph_ex` 融合编译；显式传 `FULL_DECODE_ONLY` 兼顾整图回放与融合加速（见[ACL Graph](acl-graph.md)）；`310P` 不支持 `npugraph_ex`，还须收窄捕获尺寸或切 `PIECEWISE` |

### 1. 三套最小单机启动清单（A2/A3 单卡、四卡 MoE 与 310P）

按硬件形态与标尺模型直接选用对应清单（`Qwen3` 为内置架构，无需 `--trust-remote-code`）：

```bash
# 清单 A：Atlas A2 / A3 单卡启动 Qwen3-8B（BF16 标准基线）
export ASCEND_RT_VISIBLE_DEVICES=0
vllm serve /root/.cache/Qwen3-8B \
    --served-model-name qwen3-8b \
    --max-model-len 8192 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
    --port 8000
```

```bash
# 清单 B：Atlas A2 / A3 单机四卡启动 Qwen3-30B-A3B（ModelSlim W8A8 + TP4 + EP；A3 双裸片下占 2 张物理卡）
export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3
export HCCL_OP_EXPANSION_MODE="AIV"
vllm serve /root/.cache/Qwen3-30B-A3B-W8A8 \
    --served-model-name qwen3-30b-a3b \
    --tensor-parallel-size 4 \
    --enable-expert-parallel \
    --quantization ascend \
    --max-model-len 16384 \
    --gpu-memory-utilization 0.88 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
    --port 8000
```

```bash
# 清单 C：Atlas 300I DUO / 200I Pro (310P) 单机最小适配（必改 float16 + 限捕获尺寸 + 关 npugraph_ex）
export ASCEND_RT_VISIBLE_DEVICES=0
vllm serve /root/.cache/Qwen3-0.6B \
    --served-model-name qwen3-310p \
    --dtype float16 \
    --max-num-seqs 8 \
    --max-model-len 8192 \
    --gpu-memory-utilization 0.85 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY","cudagraph_capture_sizes":[1,2,4,8]}' \
    --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":false}}' \
    --port 8000
```

敲回车前，可把单机或 P/D 启动命令带入[推理工作台](#/tools?preset=qwen3-8b)核查卡型精度、卡数与环境变量冲突，或对照[昇腾附加配置体系](ascend-config-system.md)逐项确认开关生效边界。

### 2. 第四道关：三步递进冒烟探针与优雅停服

敲下 `vllm serve` 后，后台 Worker 还要走完设备自检、权重加载、显存摸底与整图捕获四步（见[NPUWorker 启动](npu-worker-lifecycle.md)）。**必须等到终端刷出 `INFO: Application startup complete.` 并通过 `/health` 确认返回 `200`**（注：Uvicorn `0.35` 在预绑定 socket 模式下不会再打印 `Uvicorn running on http://...` 日志行），再新开终端依次跑通三条 `curl` 探针（注意 `/health` 返回 `200` 只代表引擎进程存活，必须补跑 `/v1/models` 核对注册短名与 `/v1/chat/completions` 确认非空吐字才算真正打通；下方探针 3 以清单 A 的 `qwen3-8b` 为例，若用清单 B / C 启动，请将 `"model"` 替换为探针 2 返回的 `qwen3-30b-a3b` / `qwen3-310p` 以免 `404`）：

```bash
# 探针 1：健康检查 —— 返回 HTTP/1.1 200 OK（空响应体）代表引擎存活；崩溃返回 503
curl -i --fail http://localhost:8000/health

# 探针 2：核对模型注册表 —— 确认返回的 id（清单 A 为 "qwen3-8b"，清单 B/C 对应 "qwen3-30b-a3b" / "qwen3-310p"）与 max_model_len 生效
curl --fail http://localhost:8000/v1/models

# 探针 3：端到端对话吐字验证 —— model 须与探针 2 返回的 id 一致，确认 choices[0].message.content 返回非空正常文本
curl --fail http://localhost:8000/v1/chat/completions \
    -H "Content-Type: application/json" \
    -d '{
        "model": "qwen3-8b",
        "messages": [{"role": "user", "content": "用一句话解释什么是 KV cache。"}],
        "max_tokens": 32,
        "temperature": 0
    }'
```

测完停服时，前台按 `Ctrl+C`、后台先确认 PID 再发 `kill -2 <PID>` 触发 `SIGINT` 优雅退出，让框架拆通信组并释放 `/dev/davinci*`；切忌直接 `kill -9` 留下僵尸子进程占住 NPU 显存。

### 3. 从单机扩到双机：主从节点最小增补参数

当超大 MoE 模型单机 8 卡装不下全部专家时，常把两台 8 卡机拼成 `DP=2 × TP=8 = 16 卡（EP16）`，每台运行 1 个 8 卡本地执行组。两台机器先配齐相同的 `export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3,4,5,6,7` 与 `--tensor-parallel-size 8 --enable-expert-parallel`，再按主节点（对外接 HTTP）和无头副节点（`--headless`）补齐三组跨机协调参数（详见[Data Parallel](data-parallel.md)与[进程分工](engine-processes.md)）：

| 跨机增补项 | 主节点（`node0`，对外接 HTTP） | 副节点（`node1`，仅跑后台引擎） | 作用与踩坑红线 |
| --- | --- | --- | --- |
| 宿主机通信网口变量 | `export HCCL_IF_IP=<node0_IP>` + `export GLOO_SOCKET_IFNAME=<网卡名>` | `export HCCL_IF_IP=<node1_IP>` + `export GLOO_SOCKET_IFNAME=<网卡名>` | 锁定跨机控制面握手 IP 与 Gloo 后端真实网卡，防止容器误绑 Docker 虚拟网桥导致握手卡死 |
| 全局、本机与起始 DP 组号 | `--data-parallel-size 2 --data-parallel-size-local 1`（默认从 `0` 起） | `-dp 2 -dpl 1 --data-parallel-start-rank 1` | 声明全局 2 组、每台 1 组且副节点从 `DP1` 起步；漏 `-dpl 1` 会在单机硬起两组，漏 `--data-parallel-start-rank 1` 会争抢 `DP0` |
| 主节点协调地址与角色 | `--data-parallel-address <node0_IP> --data-parallel-rpc-port 13389` | 同左，并追加 **`--headless`** | 副节点不监听前端 HTTP，统一由 `node0:8000` 接单分发；**跨机 RoCE 跑 MoE 严禁同时开启 `PP > 1` 与 `DP > 1`** |

## 容器挂载与起服常见报错核对

| 现场报错或踩坑现象 | 真实根因与机制边界 | 正确处置动作 |
| --- | --- | --- |
| **容器启动卡没挂进来、设备枚举失败或 `torch.npu.is_available()` 为 `False`** | 漏挂宿主机驱动库（`driver/lib64`、`version.info`、`ascend_install.info`、`dcmi`），或 Atlas A3 只挂了单个 `/dev/davinci0` 漏配对裸片 | 对照硬件族补齐 `--device`（A3 成对、200I Pro 加特权与附加节点）与驱动 `-v` 挂载，切卡统一用 `ASCEND_RT_VISIBLE_DEVICES`，先过 `npu-smi info` |
| **能看见设备，但进程没选中预期的卡** | 将进程选卡变量误写成 `CUDA_VISIBLE_DEVICES` 或容器可见性变量 `ASCEND_VISIBLE_DEVICES` | 用 `ASCEND_RT_VISIBLE_DEVICES` 指定进程可见设备，核对进程内重新编号后的设备顺序 |
| **多卡启动中途抛 `Bus error` 或共享内存耗尽** | Docker 默认 `/dev/shm` 仅 `64 MiB`，无法承载多进程 Worker 队列与共享张量 | 重建容器显式传 `--shm-size=16g`（单卡最低 `1g`） |
| **裸机或自定义镜像报 `libatb.so: cannot open shared object file`** | 只跑了 `ascend-toolkit/set_env.sh`，漏跑 `nnal/atb/set_env.sh` | 按顺序 `source` 两份脚本，或直接换用官方预构建镜像 |
| **K8s 启动抛 `ValueError: VLLM_PORT ... appears to be a URI`** | 集群同名 Service 自动向容器注入 `VLLM_PORT=tcp://...`，而上游只接受纯整数端口 | 改名 Service、关闭自动服务链接注入，或显式覆写整数 `VLLM_PORT` |
| **导出 `VLLM_ASCEND_ENABLE_NZ=0` 等 `6` 项旧变量无报错但零效果** | 六项旧开关在开源两仓运行期读取均为 `0`，已收口至 `--additional-config` | 改传 `--additional-config '{"weight_nz_mode": 0}'` 等对应键，并用[推理工作台](#/tools)扫清旧脚本 |
| **`v0.30.0` 默认起服捕获期 OOM 或 `npugraph_ex` 静默失效** | 默认 `u=0.92` 留给录图余量仅 `4.88 GiB`；默认 `FULL_AND_PIECEWISE` 静默关闭 `npugraph_ex` | 显式传 `--gpu-memory-utilization 0.85`（MoE `0.88`）与 `--compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'` |
| **`310P` 起服报错或录图失败** | `310P` 不支持 `BF16` 也不支持 `npugraph_ex` | 显式传 `--dtype float16`、收窄 `cudagraph_capture_sizes`（或切 `PIECEWISE`）并设 `enable_npugraph_ex: false` |
| **`curl /v1/chat/completions` 返回 `404` 或 `503`** | 省略 `--served-model-name` 致注册名为完整路径（`404`），或引擎未就绪/崩溃（`503`） | 显式传 `--served-model-name`，依次用 `/health` 与 `/v1/models` 核对状态与模型 ID |
| **直接 `kill -9` 杀服务后显存仍被占满** | 强杀跳过 `SIGINT` 优雅退出，残留僵尸子进程未释放 `/dev/davinci*` | 用 `npu-smi info` 查残留 PID 清理；日常停服始终用 `Ctrl+C` 或 `kill -2 <PID>` |

上线前可用 [推理工作台](#/tools) 扫清 `v0.30.0` 已退役环境变量与卡型冲突；若遇到容器切卡失效或 `exit 137` 强杀，可继续对照 [推理排障总纲](inference-troubleshooting.md) 与 [设备内存](device-memory.md#进程突然退出先查哪三件事) 排查。

## 对照源码

### 源码位置

省略 `--served-model-name` 时，`get_served_model_name` 回退到启动时传入的模型名或路径。传入多个别名时，第一项是主名[C23]。API 服务会注册列表中的每个名字。排查基础模型的 `404` 时，先把请求里的 `model` 与 `/v1/models` 列出的 ID 逐字比对。注册和校验分别见来源 24 的 `base_model_paths` 和来源 25 的 `check_model`。

本页正文以 `v0.30.0`（`vllm-ascend@c09d3e20` + `vllm@ced6857a`）为默认主基线，`v0.30.0 / v0.32.0rc / v0.34.0 / main` 四版本演进差异见上方版本切片：

- **官方镜像、五类卡型挂载、裸机脚本、发布基线与 `310P`/跨机约束**：四大硬件族镜像标签与 Ubuntu/openEuler 变体见 `prebuilt_image.inc.md`[S1]；Atlas A2、Atlas A3 双裸片成对挂载、Atlas 200I Pro 特权与附加节点及 Atlas 950DT `--net=host` + `hccn_tool` 模板见各自 quick-start 文档[S2][S3][S4][S5]；裸机依次执行 `ascend-toolkit/set_env.sh` 与 `nnal/atb/set_env.sh` 见 `existing_cann_environment.inc.md`[S6]；`310P` 必选 `--dtype float16`、限制捕获尺寸、关 `enable_npugraph_ex` 与 `kill -2` 优雅停服见 `qwen3-0.6b-310p.inc.md`[S7]；`6` 项已退役环境变量收口至 `--additional-config` 见 `additional_config.md`[S8]；跨机 RoCE MoE 禁止 `PP > 1` 与 `DP > 1` 同开见 `pipeline_parallel.md`[S9]；`v0.30.0` 配套 `Dockerfile` 锁定 CANN `9.2.1`，`mkdocs.yml` 锁定 NNAL `9.2.0`、`torch 2.10.0`、`torch-npu 2.10.0.post7`、`triton-ascend 3.6.0.post2`（其宏 `release_cann_version` 滞留 `"9.2.0"`，以 `versioning_policy.md` 与 `Dockerfile` `9.2.1` 为准）见 `mkdocs.yml`[S10]。
- **容器默认变量、插件 14 项表、分配器注入与 HCCL 读取点（`vllm-ascend@c09d3e20`）**：`Dockerfile` 固化 `cann:9.2.1`、`modelscope<1.38`、`TASK_QUEUE_ENABLE=1` 与 `OMP_NUM_THREADS=1`[C11]；`vllm_ascend/envs.py` 定义 `v0.30.0` 全部 `14` 项变量（`8` 编译期 + `6` 运行期）[C12]；`platform.py` 模块导入期设 `VLLM_DISABLE_SHARED_EXPERTS_STREAM=1`、`VLLM_USE_BREAKABLE_CUDAGRAPH=0` 与 `device_control_env_var = "ASCEND_RT_VISIBLE_DEVICES"`[C13]，`check_and_update_config()` 第 5 步初始化配置、第 10 步调用 `_set_pytorch_npu_alloc_env()` 在非睡眠模式注入 `expandable_segments:True`，并对 `FULL_AND_PIECEWISE` 关闭 `npugraph_ex`[C14]；`ascend_config.py` 包含 `AscendCompilationConfig`、第 5 步 `rl_config.apply()` 剥离逻辑、`weight_nz_mode`（默认 `1`）及 `VLLM_ASCEND_ENABLE_FLASHCOMM1` 的 `os.getenv` 回退[C15]；`utils.py` 中 `vllm_version_is()` 读取 `VLLM_VERSION` 并剥离 `+empty`[C16]；MC2 C++ tiling 读取 `HCCL_BUFFSIZE`（默认 `200` MB）[C17]，`device_op.py` 读取 `HCCL_OP_EXPANSION_MODE` 切 `"ccu"`[C18]，`kv_transfer/utils/utils.py` 读取 `HCCL_RDMA_TIMEOUT`、`HCCL_RDMA_RETRY_CNT` 与 `ASCEND_TRANSFER_TIMEOUT`[C19]。
- **上游框架变量、启动参数、健康探针与 910B3 真机证据（`vllm@ced6857a` + 实测快照）**：`vllm/envs.py` 定义 `VLLM_HOST_IP`、`VLLM_PORT`（防 K8s URI `ValueError`）、`VLLM_USE_MODELSCOPE` 与 `VLLM_WORKER_MULTIPROC_METHOD`[C20]；`config/cache.py` 与 `config/model.py` 定义 `gpu_memory_utilization`、`max_model_len` 与 `served_model_name`[C26][C27]；`health.py` 实现 `/health` 存活返回 `200`、`EngineDeadError` 返回 `503`[C21]，`chat_completion/api_router.py` 提供 `create_chat_completion` 端到端对话探针入口[C28]；`Ascend 910B3` `60.96 GiB` 显存基数、`u=0.85/0.88` 安全余量（`Qwen3-0.6B` `u=0.90` 捕获 OOM → `0.82` 成功）及 `VLLM_LOGGING_LEVEL=DEBUG` 单样本 `TTFT` `+39.48%`（`139.07 → 193.98 ms`）来自绑定实测快照[M22]。两仓零读取的 `45+` 项 `HCCL_*`/`ASCEND_*` 变量在无对应版本 CANN 官方手册佐证前保持 `unknown` 待核[I]。
