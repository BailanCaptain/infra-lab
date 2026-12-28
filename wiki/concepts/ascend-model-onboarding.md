---
id: ascend-model-onboarding
title: 新模型上线标准流程：核对兼容版本、识别仍维护的部署指南与权重选型
type: concept
origin: direct
legacyAnchors:
  第一关为什么必须锁死五维配套: 第一关：为什么必须核对五维兼容版本？
  第二关怎样查模型支持状态并避开-27-篇停服桩: 第二关：怎样查模型支持状态，并避开 27 篇停止维护公告？
  先看支持矩阵图例再识破52-篇食谱陷阱: 先看支持矩阵图例，再分清 52 篇部署指南的维护状态
  v0300-全部-25-篇活跃模型食谱分类清单: v0.30.0 全部 25 篇仍维护的部署指南清单
  常见误解: 准入边界与常见上线报错核对
  生产边界与防坑速查表: 准入边界与常见上线报错核对
summary: >-
  在昇腾上把新模型跑通须依次过四道准入关：按硬件族对齐 vllm、vllm-ascend、CANN 与 torch_npu 五维配套，从 52 篇指南中筛出 25 篇仍维护指南并避开停护与分叉坑，理清三路模型注册解析，再按卡型选对权重格式、避开 A2/A3 原生分块 FP8 显存翻倍与 910B3 录图 OOM 陷阱。
aliases:
  - 新模型上线
  - 模型上线
  - 新模型适配
  - 五维版本锁死
  - 版本配套
  - 模型食谱
  - Model Tutorials
  - Supported Models
  - Model Onboarding
  - 模型支持矩阵
  - 停服模型
  - Discontinued Models
  - 权重选型
  - ModelRegistry
  - 昇腾支持哪些模型
  - 新模型怎么上线
chapters:
  - '07'
order: 3
sources:
  - 'vllm-ascend@c09d3e20:docs/source/community/versioning_policy.md#L20-L32'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/installation/supported_hardware.inc.md#L1-L6'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/installation/install_vllm_ascend.inc.md#L24-L47'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/installation/install_vllm_ascend.inc.md#L135-L166'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/support_matrix/supported_models.md#L11-L69'
  - 'vllm-ascend@c09d3e20:docs/source/tutorials/models/GLM5.md#L1-L15'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/quantization.md#L105-L126'
  - 'vllm-ascend@c09d3e20:docs/source/getting_started/quick_start/online/qwen3-0.6b-310p.inc.md#L1-L16'
  - 'vllm-ascend@c09d3e20:Dockerfile#L17-L66'
  - 'vllm-ascend@c09d3e20:requirements.txt#L16-L40'
  - 'vllm-ascend@4fdaeb39:setup.py#L141-L165'
  - 'vllm-ascend@c09d3e20:setup.py#L506-L517'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/device_config.py#L65-L77'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L283-L387'
  - 'vllm-ascend@c09d3e20:vllm_ascend/models/__init__.py#L4-L102'
  - 'vllm@ced6857a:vllm/model_executor/models/registry.py#L1217-L1526'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/utils.py#L140-L265'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/methods/w8a8/fp8_block.py#L130-L240'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L568-L577'
  - 'vllm@62d4bc3c:vllm/envs.py#L778-L781'
  - 'vllm-ascend@c09d3e20:mkdocs.yml#L176-L180'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/fp8_config.py#L101-L116'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware.py#L16-L76'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: hf-model-anatomy
    kind: builds-on
    note: 先读懂模型目录的 config.json、架构名与量化文件特征，再按四道关完成昇腾版本核对与权重选型
  - to: hardware-devices
    kind: builds-on
    note: 分清 Atlas A2/A3、310P 与 950DT 系列及软件可见设备映射，才能正确锁死第五维卡型
contradicts: []
updated: '2026-12-12'
---

在昇腾（Ascend）服务器上拉起一个新模型，最常见的返工起点是：直接装最新版本的包、下完权重就敲 `vllm serve`——结果刚启动就导入缺符号、卡型不认，或者明明下了低比特权重，加载完却悄悄吃掉翻倍显存。

把一个新模型真正稳定推上生产，实际横跨五段接力：先验模型目录与静态显存开销（见 [读懂 HuggingFace 模型目录](hf-model-anatomy.md)），再过**本页的四道准入关**（版本卡型对齐、指南筛选、模型注册解析、权重代际选型与最小冒烟），随后完成容器设备挂载与环境变量落地（见 [环境准备与服务启动](ascend-env-and-serve.md)），最后按业务并发调优并行与显存参数（见 [昇腾核心参数调优](core-cli-params.md)）并做压测与跨版本核验（见 [v0.30.0 升级与避坑清单](v030-release-baseline.md)）。

下文以 `vLLM Ascend v0.30.0` 配对上游 `vLLM v0.30.0` 为默认主基线，结合两把标准标尺——稠密模型 `Qwen3-8B`（GQA，多个查询头共享一组键值头）与混合专家模型 `Qwen3-30B-A3B`（MoE，每个输入 token 只激活全部专家中的一小部分）——把准入阶段最容易撞墙的四道关一次讲透。

## 上线一个新模型之前，先走通哪四道关？

前面哪一道关漏查，后面就会在导入、Worker 初始化或加载权重时当场拦停。先把四道准入门禁摆成一张全景路线图：

```wiki-diagram
file: onboarding-four-gates
```

对照上图，动手敲安装和启动命令前先把这四个问题逐项勾完：

| 关卡 | 要回答的核心问题 | 没对齐的典型后果 |
|---|---|---|
| **第一关：五维兼容版本** | `vllm`、`vllm-ascend`、`CANN`、`torch_npu` 和手里的硬件族是不是同一套配套？ | 导入阶段缺符号、`pip` 误装成 A2 专用包，或 Worker 启动还没读权重就直接抛 `RuntimeError` |
| **第二关：支持矩阵与指南** | 目标模型是有仍在维护的部署指南，还是已贴 3 行停止维护公告？能不能直接用 `v0.30.0` 标准镜像？ | 照着已停护的老命令瞎调参，或者拿标准镜像硬跑需要专属预览镜像的模型 |
| **第三关：模型实现来源** | 敲下 `vllm serve` 后，引擎走昇腾注册覆写类、上游内置类，还是回退 `transformers`？ | 直接报架构不支持（`ValueError`），或漏加 `--trust-remote-code` 与 `--hf-overrides` |
| **第四关：权重格式与代际** | 该挑浮点、ModelSlim（昇腾量化工具）、LLM-Compressor（社区量化工具）还是原生分块 `FP8`？ | `310P` 遇 `BF16` 或原生 `FP8` 直接拒跑；原生分块 `FP8` 在 A2/A3 上悄悄反量化回 `BF16` 撑爆显存 |

## 第一关：为什么必须核对五维兼容版本？

先把一个高频误解拧过来：`vllm-ascend` 不是独立推理引擎，而是以外部硬件插件的身份挂在 `vllm` 之上（整体架构见 [vLLM-Ascend 概览](vllm-ascend-overview.md)）。它向上严丝合缝地对接 `vllm` 的调度器与执行接口，向下靠编译好的 C++/AscendC 算子和 `torch_npu`（PyTorch 昇腾设备扩展），去驱动底层 **CANN**（昇腾基础软件栈，统管设备运行时、算子库、图编译和跨卡通信）和具体 **NPU**（昇腾 AI 计算芯片）。

这五条线必须像齿轮一样咬死在同一发布基线上，错开一格就会撞上两道硬墙：

- **上层接口与底层二进制强咬合**：跨版本的 Python 接口签名与底层算子二进制接口（ABI）经常变动，混装往往在 `import` 阶段就报找不到符号。
- **启动前先核验“芯片身份证”**：编译打包 `vllm-ascend` 时，构建脚本会读取 `SOC_VERSION` 并把目标硬件族写死在内置文件 `_build_info.py` 的 `__device_type__` 里。等到每张 NPU 卡上的计算进程 `NPUWorker` 一启动，还没碰权重文件就会调用 `check_ascend_device_type()`，读取芯片真实 **SoC**（片上系统型号）并与安装包写死的卡型比对；只要对不上号，立刻抛出 `RuntimeError` 停机（完整六步启动流见 [NPUWorker 启动](npu-worker-lifecycle.md)）。

下面这张立体剖面把左侧四层软件栈、中间的启动卡型门禁以及右侧四大昇腾硬件族扣在了一起：

```wiki-diagram
file: onboarding-plate-five-dims
```

### `v0.30.0` 五维软件配套基线

顺着剖面图左侧自上而下核对，`v0.30.0` 主基线上每个软件层与关键辅助包锁定的版本如下：

| 配套维度 | `v0.30.0` 标准基线要求 | 为什么必须对齐 |
|---|---|---|
| `vllm-ascend` | `v0.30.0` | 插件本体，内置昇腾模型注册、自定义算子与硬件能力档案 |
| `vllm` | `v0.30.0`（安装时传 `VLLM_TARGET_DEVICE="empty"`） | 上游推理框架、V1 调度器、模型注册表与统一服务入口 |
| `CANN` | `9.2.1`（配套算子库 `NNAL 9.2.0`、驱动固件 `HDK 26.1.1`） | 官方容器与版本策略均钉在 `9.2.1`，决定底层算子与 HCCL 通信能力；同基线辅助件为 `Mooncake v0.3.14-rc1`、`memfabric/memcache-hybrid 1.3.0`、`flash-linear-attention-npu v26.9.1-release` |
| `PyTorch` / `torch_npu` | `torch==2.10.0` + `torch-npu==2.10.0.post7` | 设备张量运行时、算子分发与显存管理桥梁 |
| `triton-ascend` 与 `transformers` | `triton-ascend==3.6.0.post2`（**`310P` 严禁安装**）、`transformers==5.14.1`、`Python >= 3.10, < 3.13` | `3.2.1+` 安装 `triton-ascend` 会先装社区 `triton` 再覆盖共享文件，若事后重装 `triton` 会把它冲掉，安全做法是先同时卸载 `triton` 与 `triton-ascend` 再装对应版本；`310P` 则两项都必须卸载且不重装 |

### 第五维：四族硬件卡型与安装/运行分流

软件版本对齐还不够——不同代际昇腾芯片在算子能力、精度支持和设备拓扑上差异极大（物理板卡与机柜拓扑详见 [NPU、板卡、服务器与机柜](hardware-devices.md)）。`vllm-ascend` 在编译与运行时将芯片划分为四大硬件族（先跑 `npu-smi info` 认准卡型），镜像后缀、安装通道和启动开关绝对不能混用：

| 硬件族 | 典型产品与 `SOC_VERSION` | 官方镜像与安装通道 | 核心硬件限制与必改开关 |
|---|---|---|---|
| **Atlas A2** | `Atlas 800T/I A2`、`900 A2 PoD`、`200T A2 Box16`、`300T A2`（`ascend910b*`） | `vllm-ascend:v0.30.0`；标准 `pip install vllm-ascend` 预编译 wheel **仅面向 A2**（`__device_type__=='A2'`） | 需配 `triton-ascend`；支持 `BF16`、`W8A8`、`W4A8` 与 **ACL Graph** / `npugraph_ex`；**原生分块 FP8 在 `v0.30.0` 静默反量化回 BF16（显存 2×）** |
| **Atlas A3** | `Atlas 800T/I A3`、`900/9000 A3 SuperPoD`（`ascend910_93*`） | `vllm-ascend:v0.30.0-a3`；**禁装默认 A2 wheel**，须拉 `-a3` 镜像、走 `uv` WheelNext 或带 `SOC_VERSION` 源码编译 | 双裸片（dual-Die）设计使每张物理卡露出两个可见设备（`/dev/davinci[0-15]`）；需配 `triton-ascend`；原生分块 FP8 同为 `v0.30.0` 静默反量化回 BF16 |
| **Atlas 300I DUO / 200I Pro（`310P`）** | `Atlas 300I DUO`、`Atlas 200I Pro`（`ascend310p*`） | `vllm-ascend:v0.30.0-310p`；必须用定向镜像或定向编译，运行时切到专用执行器 `NPUWorker310` | **严禁装 `triton`/`triton-ascend`**、**不支持 `BF16` / 原生分块 `FP8`**、**不支持 `npugraph_ex`**；启动必传 `--dtype float16`（或 `W8A8-310P`）、限定 `FULL_DECODE_ONLY` + `cudagraph_capture_sizes:[1,2,4,8]`，并显式设 `enable_npugraph_ex: false` |
| **950DT（`A5`）** | `950DT` 系列（`ascend950*`） | `vllm-ascend:v0.30.0-a5`；**禁装默认 A2 wheel**，须用 `-a5` 镜像、`uv` WheelNext 或源码编译 | 硬件原生支持低比特浮点，档案开启 `FP8_OPTIMIZED` 与 `CANN_MEGAMOE_MXFP`，支持 `MXFP8` / `MXFP4`（分块 FP8 在线重排 MXFP8，保持约 1 字节/参数）；需配 `triton-ascend` |

动手安装前，先在宿主机跑一句 `npu-smi info` 认准卡型、空闲卡号与驱动固件版本。不想在跨卡型源码编译上耗时间，最稳妥的办法就是直接拉取带对应硬件后缀的 `v0.30.0` 官方预构建容器镜像。

## 第二关：怎样查模型支持状态，并避开 27 篇停止维护公告？

环境配齐后，切忌看见仓库目录里有个同名 `.md` 文件就直接照抄命令。正确顺序是先查官方支持矩阵（`supported_models.md`），再核对 `docs/source/tutorials/models/` 里的指南维护状态与镜像标签。下面这张漏斗图一次摊开 `v0.30.0` 里 52 篇模型文档的真实构成、`20 + 5` 镜像分档以及最容易看走眼的 `GLM5.md` 同文件分叉：

```wiki-diagram
file: onboarding-fig-recipes-funnel
```

### 先看支持矩阵图例，再分清 52 篇部署指南的维护状态

支持矩阵用五档状态标签标明成熟度：`Supported`（正式在护）、`Experimental`（实验支持，部分特性或卡型受限）、`Unverified`（尚未完整验证）、`Unmaintained`（停止维护）和 `Unsupported`（明确禁跑，如 `Atlas 300I DUO` 的 `BF16` 列）。

最容易踩空的坑就在指南目录：`v0.30.0` 的 `docs/source/tutorials/models/` 一共放着 `52` 篇模型文档（不含 `index.md`），真正仍在维护的部署指南**只有 `25` 篇**。其余 **`27` 篇都是只有 3 行的停止维护公告（Discontinued stub）**——点进去只有标题、空行和一句固定告示：

> `This model has been discontinued since vLLM Ascend v0.30.0 and will no longer receive support or fixes in subsequent versions.`

公告末尾只保留一个指向旧版归档文档的链接。只要矩阵标为 `Unmaintained`（停止维护），或点开文档只有这三行字，就说明该模型已退出 `v0.30.0` 维护，不要把旧命令硬套进当前版本。

### 特别提醒：`GLM5.md` 的「同文件分叉」陷阱

目录里有一颗极隐蔽的地雷叫 `GLM5.md`（标题 `# GLM-5 & GLM-5.1`）：它排在 25 篇仍在维护的指南里，但正文第 11 行写明 **`GLM-5` 自 `vLLM Ascend v0.30.0` 起已停止维护**（支持矩阵标为 `Unmaintained`）；从第 13 行起介绍的 **`GLM-5.1`** 才是当前基线正式在护版本（标为 `Supported`，且要求 `transformers >= 5.2.0`）。文件还在不等于初代 `GLM-5` 还在维护；至于同样在护的 `GLM5.3-Flash.md`，本站另有一套双机 16 卡历史算例拆解在 [GLM-5.3-Flash 模型结构](glm-5-3-flash.md)，阅读时注意区分版本基线。

### `v0.30.0` 全部 25 篇仍维护的部署指南清单

下面把 `v0.30.0` 全部 **25 篇仍在维护的部署指南**分为文本主干和多模态/语音/嵌入两张速查表。其中 **20 篇**直接用 `v0.30.0` 正式标准镜像；另有 **5 篇**在指南安装节写明了专属预览镜像、代码尚未合入（`not yet been merged`）或依赖 `nightly-main`。拉镜像前务必先核对最后一列：

#### 1. 文本密集（Dense）与混合专家（MoE）主干模型（16 篇）

| 指南文件 | 覆盖模型与定位 | 核心硬件、Runner 与权重提示 | 镜像与合入状态 |
|---|---|---|---|
| `Qwen3-Dense.md` | `Qwen3-0.6B/1.7B/4B/8B/14B/32B`（**标准教学标尺 `Qwen3-8B`**） | A2/A3（`BF16`、`W8A8`、`W4A4`），300I DUO（`W8A8SC-310`） | `v0.30.0` 正式标准镜像 |
| `Qwen3-30B-A3B.md` | `Qwen3-30B-A3B`（30.5B/3.3B MoE，**标准教学标尺**） | A2/A3（`BF16`、`W8A8`，常配 EP 与 [EAGLE3](speculative-decoding.md) 投机解码），300I DUO（`w8a8-QuaRot-310`） | `v0.30.0` 正式标准镜像 |
| `Qwen3.5-Dense.md` | `Qwen3.5-2B/4B/9B`（[GDN 门控线性注意力](linear-attention.md) + 全注意力） | Atlas 300I DUO 与 Atlas 200I Pro（`FP16`、`W8A8-310P`） | `v0.30.0` 正式标准镜像 |
| `Qwen3.5-27B-Qwen3.6-27B.md` | `Qwen3.5-27B` & `Qwen3.6-27B`（GDN + 全注意力） | A2/A3（`BF16`/`W8A8`），300I DUO（浮点配 `--dtype float16` / `W8A8-310P`），950DT（`BF16`/`w8a8-mxfp8`/`w8a8c8-mxfp8`） | `v0.30.0` 正式标准镜像 |
| `Qwen3.6-35B-A3B.md` | `Qwen3.6-35B-A3B`（GDN + 全注意力 MoE） | A2/A3（`BF16`/`W8A8`）、300I DUO（浮点配 `--dtype float16` / `W8A8`），950DT（`BF16`/`w8a8-mxfp8`/`w8a8c8-mxfp8`/`w4a8-mxfp`） | `v0.30.0` 正式标准镜像 |
| `Qwen3.8-27B.md` | `Qwen3.8-27B`（GDN + 全注意力 + [MTP 多 token 预测](speculative-decoding.md)） | 950PR/950DT（`BF16`/`mxfp8`/`w8a8c8-mxfp8`），A2/A3（`BF16`/`W8A8`），300I DUO（`W8A8-310P`） | `v0.30.0` 正式标准镜像 |
| `Qwen3.8-2.4T-A95B.md` | `Qwen3.8-2.4T-A95B`（2.4T 总参 / 95B 激活 MoE） | 多机 A3（`W8A8`，4×A3）或 A2（`W4A8`，8×A2） | **需专属镜像 / 代码未进 `v0.30.0` 正式包**（指南指定 `vllm-ascend:qwen3.8-a3` / `qwen3.8-a2`） |
| `Qwen3.8-Flash-Next.md` | `Qwen3.8-Flash-Next`（实验支持 `Experimental`，GDN + QSA MoE） | **仅 Atlas A3**（`W8A8`）；A2 与 950 暂不支持 | **需专属镜像 / 代码未进 `v0.30.0` 正式包**（指南指定 `vllm-ascend:qwen3.8-next-a3` / `-openeuler`） |
| `DeepSeek-V4-Flash.md` | `DeepSeek-V4-Flash`（[mHC 多路残差](layers-and-hidden.md) + [稀疏](sparse-attention.md)/[MLA](mla.md) MoE） | A2/A3（`W8A8`），950DT（`MXFP`、`W4A4C8`） | **需专属镜像 / 代码未进 `v0.30.0` 正式包**（MTP 走 `v0.30.0` 标准镜像；[DSpark](dspark.md) 与超长序列 PD 须改用 `vllm-ascend:nightly-main`） |
| `DeepSeek-V4-Pro.md` | `DeepSeek-V4-Pro` | A2/A3（`W4A8`），950DT（`MXFP`、`W4A4C8`） | `v0.30.0` 正式标准镜像 |
| `DeepSeek-V4.1-Flash.md` | `DeepSeek-V4.1-Flash`（552B/8B CED + CSA2 + Engram） | 950DT（`MXFP` + `VLLM_USE_V2_MODEL_RUNNER=1` + `--quantization deepseek_v4_fp8`），A2/A3（`W8A8` + `VLLM_USE_V2_MODEL_RUNNER=0`） | `v0.30.0` 正式标准镜像 |
| `GLM5.md` | `# GLM-5 & GLM-5.1`（**仅 `GLM-5.1` 在护，`GLM-5` 已停护**） | `GLM-5.1` 支持 A2/A3（`W4A8`/`W8A8`/`W8A8C8-MTP`）与 950DT（`W4A4C8-mxfp4`），要求 `transformers >= 5.2.0` | `v0.30.0` 正式标准镜像 |
| `GLM5.2.md` | `GLM-5.2` & `GLM-5.3` | A2/A3（`W8A8C8`），950DT（`W8A8C8-mxfp8`/`W4A4C8-mxfp4`） | `v0.30.0` 正式标准镜像 |
| `GLM5.3-Flash.md` | `GLM-5.3-Flash`（320B/18B KDA + 稀疏 MLA + mHC） | A2/A3（`W8A8`，`VLLM_USE_V2_MODEL_RUNNER=0`），950DT（`W8A8-mxfp8`） | `v0.30.0` 正式标准镜像 |
| `Hy4-preview.md` | `Hy4-preview`（实验支持 `Experimental`，770B/49B MoE） | **仅 Atlas A3**（`W8A8` + `--quantization ascend`）；A2 不支持 | **需专属镜像 / 代码未进 `v0.30.0` 正式包**（原文写 `supporting code has not yet been merged`，仅支持 `vllm-ascend:hy4-a3`，暂不支持源码安装） |
| `Kimi-K3.md` | `Kimi-K3`（KDA + MLA + LatentMoE + MoonViT） | `v0.30.0` 验证支持 950DT、A3、A2（`W4A8`，支持 DSpark） | `v0.30.0` 正式标准镜像 |

> **表内架构与量化代号速查**：`W8A8SC-310` 是面向 `310P` 的权重稀疏压缩量化包；`KDA` 是每步只维护定长状态的门控线性注意力；`QSA` 与 `CSA2` 均为只挑选高相关历史位置的稀疏注意力变体；`CED` 为前半层生成全局共享 KV、后半层直接复用的跨层编解码结构；`LatentMoE` 指先压进低维潜空间再送入路由专家的混合专家层。

#### 2. 多模态视觉（VLM）、语音（ASR）与嵌入（Embedding）模型（9 篇）

> 多模态视觉语言模型（VLM）的图像/视频预处理与跨模态合并详见 [多模态推理](multimodal-inference.md)，分塔精度对齐与视觉特征缓存取证见 [多模态编码缓存与分塔取证](multimodal-encoder-cache.md#新多模态模型量化精度对齐与服务级性能取证)；语音转写（ASR）与非自回归嵌入（Embedding）池化路径见 [Pooling 与非自回归推理](pooling-and-non-ar.md)。

| 指南文件 | 覆盖模型与定位 | 核心硬件与使用限制 | 镜像与合入状态 |
|---|---|---|---|
| `Qwen-VL-Dense.md` | `Qwen3-VL-8B/32B`（视觉语言密集模型） | A2/A3（`BF16`）、300I DUO（`FP16`），950DT（`W8A8`） | `v0.30.0` 正式标准镜像 |
| `Qwen3-VL-30B-A3B-Instruct.md` | `Qwen3-VL-30B-A3B-Instruct`（视觉语言 MoE） | A2/A3（`BF16`），950DT（`w8a8-mxfp8`） | `v0.30.0` 正式标准镜像 |
| `Qwen3.5-397B-A17B.md` | `Qwen3.5-397B-A17B`（多模态 MoE） | A2/A3（`BF16`/`W8A8`/`W4A8`），950DT（`BF16`/`mxfp8`/`mxfp4`） | `v0.30.0` 正式标准镜像 |
| `Gemma4.md` | `Gemma4`（实验支持 `Experimental`，Dense 31B & MoE 26B-A4B 多模态） | A2/A3/950PR&950DT（`BF16`），950DT（`MXFP4` + `--quantization ascend`） | `v0.30.0` 正式标准镜像 |
| `Kimi-K2.6.md` | `Kimi-K2.6`（多模态智能体 MoE） | A2/A3（`W4A8`，支持 EAGLE3 / DFlash） | `v0.30.0` 正式标准镜像 |
| `MiniMax-M3.md` | `MiniMax-M3`（文本/图像/视频多模态） | A2/A3（`BF16`/`W8A8`），950DT（`MXFP8`） | `v0.30.0` 正式标准镜像 |
| `Dots3-Note.md` | `Dots3 Note`（MoE + MLA + 视觉/音频） | A2/A3；文本、图像与音频模式按进程启动参数互斥绑定 | **需专属镜像 / 代码未进 `v0.30.0` 正式包**（指南指定 `vllm-ascend:dots3-note-prev*` 一体化预览镜像） |
| `Cohere-Transcribe.md` | `Cohere Transcribe`（2B Conformer 语音识别） | Atlas A2 单卡（`BF16`） | `v0.30.0` 正式标准镜像 |
| `SigLIP2.md` | `SigLIP2`（对比池化图像/文本嵌入模型） | **仅 Atlas 300I DUO**（`FP16`，通过 `llm.embed()` / `/v1/embeddings` 调用） | `v0.30.0` 正式标准镜像 |

## 第三关：`vllm serve` 怎么找到模型实现？三条支持路径分清楚

很多初学者纳闷：为什么有的新模型开源当天就能直接敲 `vllm serve` 跑通，有的却非得等 `vllm-ascend` 发新版本？秘密藏在启动时寻找“模型代码”的三条路里。

把模型目录交给 `vllm serve` 后，引擎不会凭文件夹名字猜结构，而是先打开 `config.json` 读出 `architectures` 列表。如果命令行传了 `--hf-overrides`，会先在内存里临时改写对应字段（不碰磁盘文件），再把架构名交给模型注册表 `ModelRegistry`，按下面三条路解析出真正的建模类：

```wiki-diagram
file: onboarding-model-registry-routing
```

分清这三条路径，遇到架构报错就能立刻定位修法：

- **路径 B（`vllm-ascend` 主动覆写与专有注册，优先级最高）**：安装 `vllm-ascend` 后，插件会在启动期向注册表写入 `29` 个架构名。其中 **`25` 项是对上游同名架构的昇腾定制覆写**——例如 `DeepseekV4*`、`DeepseekV41*`、`Glm5Next*`、`KimiLinearForCausalLM`、`KimiK3ForConditionalGeneration`、`MiniMaxM3Sparse*`、`Gemma4ForConditionalGeneration`、投机草稿模型，以及把图像缩放、切块与归一化搬到 NPU 的 `Qwen3_5ForConditionalGeneration` / `Qwen3_5MoeForConditionalGeneration`；其余 **`4` 项为昇腾独有架构名**，分别是兼容旧权重的 `KimiK3ForCausalLM` 和三类昇腾投机草稿模型（`DeepseekV41DSparkModel`、`Glm5DSparkForCausalLM`、`LlamaForCausalLMVwnEagle3`）。
- **路径 A（上游 `vllm` 原生内置，昇腾接管底层算子）**：像 `Qwen3-8B`（`Qwen3ForCausalLM`）与 `Qwen3-30B-A3B`（`Qwen3MoeForCausalLM`）这类模型结构已内置在上游 `vllm`，昇腾插件不必重写模型类。它们能直接跑在 NPU 上，全靠 `NPUPlatform` 在插件加载期把注意力后端、算子和显存接口无缝替换为昇腾实现（插件挂载机制见 [插件发现与模型注册](platform-plugin-registration.md)、[NPUPlatform](npu-platform.md) 与 [vLLM 平台接口](vllm-platform-interface.md)）。
- **路径 C（回退 HuggingFace `transformers` 与临时改名）**：如果架构名两张表都没命中，默认的 `--model-impl auto` 会尝试回退到 HuggingFace `transformers` 后端兜底（也可用 `--model-impl transformers` 强制指定）。目录自带 `auto_map` 自定义代码时，必须显式加上 `--trust-remote-code` 放行；如果只是某个兼容衍生模型换了架构名，直接传 `--hf-overrides '{"architectures":["..."]}'` 在内存里改名即可验证；若三路皆不通，则由 `_raise_for_unsupported` 抛出 `ValueError`。

## 第四关：权重格式怎么选？不同卡型在加载期会做什么转换

模型代码找到了，最后一道关是选一份和手里芯片脾气相投的权重。在 `vllm-ascend v0.30.0` 里，只要命令行没手传 `--quantization`，插件在真正读入权重文件前就会扫描模型目录里的 JSON 描述，按四级固定优先级决定走哪条 [量化](quantization.md)（把权重或激活压到低比特以省显存、提带宽利用率）路径还是按浮点加载。先看立体剖面，把左侧四级自动探测与右侧三代芯片的加载后果一一对应起来：

```wiki-diagram
file: onboarding-plate-weight-fork
```

### 四类权重路径与加载期探测优先级

自动探测严格按从上到下的顺序排座次，四类权重对硬件的要求截然不同（各数值格式细节见 [低精度格式](low-precision-formats.md)）：

| 优先级 | 目录特征与生成工具 | 自动切入的 `--quantization` | 硬件适用性与必须留意的细节 |
|---|---|---|---|
| **1** | 存在 `quant_model_description.json`（昇腾 **ModelSlim** 导出，含 `W8A8`、`W4A8`、`W8A8C8`、`MXFP4` 等） | `"ascend"` | 昇腾最稳妥的量化通道；虽然能自动命中，生产仍建议显式传 `--quantization ascend` 防止目录混杂歧义；加载后部分权重自动转为 **NZ**（`FRACTAL_NZ` 分形块排布，比通用 **ND** 格式更贴合昇腾矩阵核访存，见 [张量存储布局](tensor-layout.md)） |
| **2** | `config.json` 中 `quantization_config.quant_method == "compressed-tensors"`（**LLM-Compressor** 导出） | `"compressed-tensors"` | 上游生态标准压缩格式，**切勿**画蛇添足额外传 `--quantization ascend` |
| **3** | `config.json` 中 `quantization_config.quant_method == "fp8"`（**原生分块 `FP8`**） | `"fp8"` | 仅支持带 `weight_block_size` 且 `activation_scheme == "dynamic"` 的分块动态 FP8，逐张量/逐通道或静态激活 FP8 会直接抛 `NotImplementedError`；`ignored_layers` / `modules_to_not_convert`（如多模态 `visual.merger.*`）保持未量化；`310P` 不支持；**`950DT` 与 `A2/A3` 行为截然不同** |
| **4** | 以上全无（未量化浮点权重） | `None`（按浮点加载） | A2 / A3 / 950DT 默认可用 `BF16`（16 位脑浮点）作精度基线；**`310P` 不支持 `BF16`**，必须显式传 `--dtype float16` 或换用 `W8A8-310P` |

### 重点避坑：原生分块 `FP8` 在 `A2/A3`、`950DT` 与 `310P` 的三路分叉与显存推演

越来越多开源大模型直接发布原生分块 `FP8` 权重（每块参数用 1 字节 `float8_e4m3fn` 外加一个 `float32` 块缩放系数）。不少人看见磁盘占用只有 `BF16` 的一半，就默认放到 **Atlas A2 / A3** 上也能省一半显存（HBM）——在 `v0.30.0` 下这是最隐蔽的显存暗坑，因为加载后处理按芯片代际分成了三条路：

- **在 `Ascend 950（950DT）` 上**：加载后先解出分块权重，再在线重组为 **MXFP8**（每参数仍约 `1` 字节，配微缩放系数走原生 `FP8` 矩阵乘）。仅两类特例局部退回 `BF16`：被注意力后端吸收的 MLA `kv_b_proj` 层，以及输入归约维不能被 `32` 整除的线性层。
- **在 `Atlas A2 / A3` 上**：芯片没有原生 FP8 矩阵乘指令。`v0.30.0` 在加载后通过 `resolve_block_scales()` 将分块 `FP8` 权重**悄悄反量化回 `BF16`** 再做 `BF16` 矩阵乘——数值虽等价，但常驻权重瞬间膨胀到约 **`2` 字节/参数**（注：从 `v0.34.0` 起已改为在启动期直接抛出 `NotImplementedError` 明确拒载，不再静默翻倍吃显存，详见文末版本切片）。
- **在 `Atlas 300I DUO（310P）` 上**：兼容量化后端只注册了 `AscendModelSlimConfig310`，不注册原生 `FP8` 配置，直接不支持。在 `310P` 上请选用浮点权重配 `--dtype float16`，或专用 `W8A8-310P` 量化包。

把这组反差放进 **Ascend 910B3 真机显存标尺**算一遍，因果立刻透明。根据 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)，板卡标称 `64 GiB`，但进程实际可见容量 `acl.rt.get_mem_info` 是 **`60.96 GiB`**；在 `v0.30.0` 默认水位 `--gpu-memory-utilization 0.92` 下，单卡可用预算线只有 $60.96 \times 0.92 \approx 56.08\text{ GiB}$，预算外留给录图的余量仅 `4.88 GiB`。

现在拿一份示意 **30B 参数量**的原生分块 `FP8` 检查点来核算纯权重静态开销（不含 KV cache、激活峰值与碎片预留）：

$$M_{\text{disk / 950DT}} \approx 30 \times 10^9 \times 1\text{ B} = 30\text{ GB} \approx 27.94\text{ GiB} \quad\xrightarrow{\text{A2/A3 静默反量化回 BF16}}\quad M_{\text{A2/A3}} \approx 60\text{ GB} \approx 55.88\text{ GiB}$$

结果一目了然：在 `950DT` 上重组为 `MXFP8` 后单卡仍约 `28 GiB`（`30 GB`），余量充沛；可一旦放到单卡 `910B3`（`v0.30.0`）上，仅纯权重 `55.88 GiB` 就吃掉了 `56.08 GiB` 预算线的 `99.6%`（仅余 `0.20 GiB`，连试跑激活、非 Torch 底噪与单条 KV 都装不下，必然触发 OOM；实际如 `Qwen3-30B-A3B` `30.53B` 权重反量化后更达 `56.87 GiB > 56.08 GiB`）。对照 `910B3` 真机实测显存明细更能看出差距：单卡 `Qwen3-8B`（BF16，`u=0.85`）权重实占 `15.29 GiB`、切出 `36.29 GiB` KV 池、录图占 `2.59 GiB`；四卡 `Qwen3-30B-A3B`（BF16 `TP4+EP4`，`u=0.88`）单卡权重实占 `14.27 GiB`、切出 `38.73 GiB` KV 池、录图占 `2.30 GiB`。

下载权重与拉起服务前，先用 [推理工作台](#/tools) 把目标模型、量化与卡型算一遍每卡水位，再送入 3D 硬件装机视图（`#/hardware?deploy=...`）确认无红线再开机；命令写好后也可以直接粘进工作台预先排查参数冲突。

## 拿 `Qwen3-8B` / `Qwen3-30B-A3B` 走一遍最小上线检查单

四道关全部核对无误后，用下面三步最小闭环验证“装得对、找得到模型、服务能真实吐字”。如果机器连不上 HuggingFace，启动前导出 `export VLLM_USE_MODELSCOPE=True` 即可改走 ModelScope；需要微调昇腾扩展参数时，用 `--additional-config` 传入 JSON（三路配置优先级见 [Ascend 配置体系](ascend-config-system.md)）：

| 阶段 | 核验动作与关键开关 | 放行判据 |
| --- | --- | --- |
| **步骤 1 · 宿主机与目录自检** | `npu-smi info` 认卡型并绑定 `ASCEND_RT_VISIBLE_DEVICES`；读 `config.json` 与 `quant_model_description.json` 决定是否加 `--quantization ascend` 或 `310P` 必传 `--dtype float16` | 卡型、空闲卡号与权重格式全部对齐 |
| **步骤 2 · 选套最小启动模板** | A2/A3 单卡 8B（`u=0.85` + `FULL_DECODE_ONLY`）、四卡 30B-A3B（`TP4+EP` + `u=0.88` + `ascend`）、310P（`float16` + `capture_sizes:[1,2,4,8]` + `enable_npugraph_ex:false`）；内置 Qwen3 免 `--trust-remote-code` | 日志打印 `Application startup complete.` |
| **步骤 3 · 三接口冒烟闭环** | 依次调 `GET /health`、`GET /v1/models`、`POST /v1/completions`（`max_tokens: 5, temperature: 0`） | `/health` 200 OK、模型名匹配且返回非空 `choices[0].text` |

### 1. 启动前两步自检

1. 在宿主机敲 `npu-smi info`，认准芯片代际（`A2` / `A3` / `310P` / `950DT`）与空闲卡号，并按需导出 `export ASCEND_RT_VISIBLE_DEVICES=0`（单卡）或 `0,1,2,3`（四卡）。
2. 检查模型目录里的 `config.json` 以及是否存在 `quant_model_description.json`：
   - 跑未量化浮点权重：`A2/A3/950DT` 直接走默认 `BF16`；`310P` 必须显式加 `--dtype float16`。
   - 跑 ModelSlim 量化权重：确认存在 `quant_model_description.json`，命令行显式补上 `--quantization ascend`。

### 2. 最小化 `vllm serve` 启动示例

下面三套模板均无行尾注释、复制即可运行。内置 `Qwen3` 架构走路径 A，无需 `--trust-remote-code`（仅当模型目录含 `auto_map` 自定义代码时才加）：

**模板 A：Atlas A2/A3 单卡 `Qwen3-8B`（BF16 基线）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-8B \
    --served-model-name qwen3-8b \
    --gpu-memory-utilization 0.85 \
    --max-model-len 8192 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
    --port 8000
```

**模板 B：Atlas A2/A3 四卡 `Qwen3-30B-A3B`（`TP=4 + EP` + ModelSlim W8A8）**

```bash
export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3
export PYTORCH_NPU_ALLOC_CONF=expandable_segments:True
export VLLM_LOGGING_LEVEL=INFO
vllm serve /path/to/Qwen3-30B-A3B-W8A8 \
    --served-model-name qwen3-30b-a3b \
    --tensor-parallel-size 4 \
    --enable-expert-parallel \
    --quantization ascend \
    --gpu-memory-utilization 0.88 \
    --max-model-len 8192 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
    --port 8000
```

**模板 C：Atlas 300I DUO (`310P`) 必改项**

```bash
vllm serve /path/to/Qwen3-Dense-or-0.6B \
    --served-model-name qwen3-310p \
    --dtype float16 \
    --max-model-len 8192 \
    --gpu-memory-utilization 0.85 \
    --max-num-seqs 8 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY","cudagraph_capture_sizes":[1,2,4,8]}' \
    --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":false}}' \
    --port 8000
```

- **为什么这样配**：
  - `--gpu-memory-utilization 0.85 / 0.88`：在 `910B3` 可见 `60.96 GiB` 下，默认 `0.92` 只给预算外录图留 `4.88 GiB`，切完 KV 后极易在录图期 OOM；显式压到 `0.85 ~ 0.88` 可留出 `7.3 ~ 9.1 GiB` 安全余量。
  - `--compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'`：不传该项时上游默认走 `FULL_AND_PIECEWISE`，昇腾平台会静默关闭 `npugraph_ex` 图融合；显式设 `FULL_DECODE_ONLY` 可确保图捕获与融合真正生效（`310P` 还需限制 `cudagraph_capture_sizes` 并显式关掉 `enable_npugraph_ex`）。
  - `export VLLM_LOGGING_LEVEL=INFO`：避免压测或上线时误开 `DEBUG` 在热路径高频查显存与校验指针，在 `910B3` TP8 上曾导致 TTFT 恶化 `+39.48%`。

### 3. 三接口冒烟闭环

等日志打印 `Application startup complete.` 后，依次跑完三条命令，以「探活 + 注册名 + 非空吐字」双证据收口（下面以模板 A 的 `qwen3-8b` 为例；若使用模板 B 或模板 C 启动，请将 `MODEL_ID` 同步改为 `qwen3-30b-a3b` 或 `qwen3-310p` 以免请求报 `404`）：

```bash
MODEL_ID="qwen3-8b"  # 模板 B 改为 qwen3-30b-a3b；模板 C 改为 qwen3-310p
curl --fail http://localhost:8000/health
curl --fail http://localhost:8000/v1/models
curl --fail http://localhost:8000/v1/completions \
    -H "Content-Type: application/json" \
    -d "{\"model\":\"${MODEL_ID}\",\"prompt\":\"Beijing is a\",\"max_tokens\":5,\"temperature\":0}"
```

`/health` 返回 `200` 且 `/v1/models` 列出目标服务名只证明服务进程存活；必须确认 `/v1/completions` 返回非空 `choices[0].text`，才说明前向算子、KV 写入与解码采样全链真正打通。单机冒烟通过后，容器挂载与环境变量优先级见 [环境准备与服务启动](ascend-env-and-serve.md)，并发与显存深调见 [昇腾核心参数调优](core-cli-params.md)。

## 准入边界与常见上线报错核对

按线上排查成本从高到低（**静默显存/性能暗坑 → 指南与依赖运行期翻车 → 启动期硬拦截**）归档高频上线边界：

| 风险层级与环节 | 典型踩坑表现 | 根因与硬件/版本边界 | 首选处置方式 |
|---|---|---|---|
| **静默暗坑 · 原生分块 `FP8` 选型** | A2/A3 加载 `30 GB` 分块 `FP8` 权重却吃掉约 `60 GB`（`55.88 GiB`，在 `910B3` `56.08 GiB` 预算线下仅余 `0.20 GiB`，装不下试跑激活、底噪与单条 KV 即 OOM；`Qwen3-30B-A3B` 更达 `56.87 GiB`；`v0.34.0+` 改为启动报 `NotImplementedError`） | A2/A3 无原生 FP8 矩阵乘，`v0.30.0` 静默反量化回 `BF16`，`v0.34.0+` 硬拒载；仅 `950DT` 支持在线转 `MXFP8` | A2/A3 改选 `BF16` 或 ModelSlim `W8A8`/`W4A8`（`--quantization ascend`），开机前先用 [推理工作台](#/tools) 复核水位 |
| **静默暗坑 · 录图余量与图模式** | 默认水位启动在切完 KV 后的录图期 OOM，或 `npugraph_ex` 毫无加速 | `v0.30.0` 默认 `u=0.92` 在 `910B3`（可见 `60.96 GiB`）仅留 `4.88 GiB` 预算外空间；未传 `--compilation-config` 默认走 `FULL_AND_PIECEWISE` 会静默关闭图融合 | 显式压低 `u` 至 `0.85~0.88`、指定 `FULL_DECODE_ONLY`，并保持 `VLLM_LOGGING_LEVEL=INFO` |
| **运行期翻车 · 模型指南与镜像筛选** | 照着仓库指南敲命令报错或拉不到指定镜像 | `52` 篇文档含 `27` 篇停护公告、`GLM5.md` 仅 `GLM-5.1` 在护，另有 `5` 篇在护指南依赖专属预览镜像或 `nightly-main` | 先查 `supported_models.md` 五态标签，再核对指南安装节的镜像标签与合入状态 |
| **运行期翻车 · `triton-ascend` 冲突与 `310P` 依赖** | 事后升级包后 Triton 算子异常，或在 `310P` 上装了 `triton-ascend` 报错 | `3.2.1+` 后重装社区 `triton` 会覆盖 `triton-ascend` 共享文件；`310P` 完全不支持 `triton` | A2/A3/950DT 先同时卸载 `triton` 与 `triton-ascend` 再装对应版本；`310P` 彻底卸载且不安装 |
| **启动期硬拦截 · 卡型锁死失配** | 在 A3 / 310P / 950DT 上启动报 `RuntimeError: Current device type ... does not match` | 默认 `pip` wheel 编译期写死 `__device_type__ == "A2"`，`NPUWorker` 启动期强比对运行时 SoC | 拉取对应硬件后缀镜像（`-a3` / `-310p` / `-a5`），或用 `uv` WheelNext / 指定 `SOC_VERSION` 源码编译 |
| **启动期硬拦截 · `310P` 精度与非分块 FP8** | `310P` 默认 `BF16` / `npugraph_ex` 启动失败，或逐张量/静态激活 `FP8` 报 `NotImplementedError` | `310P` 走 `NPUWorker310` 与兼容量化后端，不支持 `BF16` / 原生 `FP8` / `npugraph_ex`；`AscendFp8Config` 仅认分块且动态激活 FP8 | `310P` 必传 `--dtype float16`、限定 `cudagraph_capture_sizes` 并设 `enable_npugraph_ex: false`；非分块 FP8 改用 ModelSlim 或 LLM-Compressor 重定量 |
| **启动期硬拦截 · 架构解析与内网拉取** | 报 `ValueError` 不支持架构、拒绝加载 `auto_map`，或无法直连 HuggingFace | 模型未命中昇腾/上游注册表且需 `transformers` 回退，或缺少远程代码信任与镜像源变量 | 按需补齐 `--model-impl transformers`、`--trust-remote-code`、`--hf-overrides` 与 `VLLM_USE_MODELSCOPE=True` |

## 对照源码

### 源码位置

本节锚定 `v0.30.0` 默认主基线（`vllm-ascend@c09d3e20` + `vllm@ced6857a`），四版本演进对比见上方版本切片：

- **五维版本与镜像基线**：版本策略文件与 `Dockerfile` 锁定 `vllm-ascend v0.30.0` 配套 `vllm v0.30.0` 与 `CANN 9.2.1` 基础镜像，并以 `SOC_VERSION` 区分 A2/A3/310P/A5 [S1][C9]；`requirements.txt` 固定 `torch==2.10.0`、`torch-npu==2.10.0.post7`、`triton-ascend==3.6.0.post2` 与 `transformers==5.14.1` [C10]；`mkdocs.yml` 锁定 `release_hdk_version: "26.1.1"` 与 `release_nnal_version: "9.2.0"`（其文档宏 `release_cann_version` 在 `c09d3e20` 滞留 `"9.2.0"`，以 `Dockerfile` 与版本策略页 `9.2.1` 为准）。
- **硬件卡型锁死与能力档案**：支持硬件清单定义四大系列 [S2]；安装指南说明标准 `pip` wheel 仅面向 A2、升级社区 `triton` 会覆盖 `triton-ascend`，且 `310P` 严禁安装 `triton` [S3][S4]；`setup.py` 在构建期生成 `_build_info.py` 写入 `__device_type__`，运行期在 `NPUWorker.__init__()` 中由 `device_config.py` 的 `check_ascend_device_type()` 校验与实际 SoC 是否一致（`hardware.py` 定义 `AscendDeviceType` 四家族枚举 `A2/A3/_310P/A5`，`is_950()` 区分 A5）[C13][C23]；`hardware_profile.py` 的不可变 `HardwareProfile` 分发 `NPUWorker310`、`FP8_OPTIMIZED`、`CANN_MEGAMOE_MXFP` 与 `COMPATIBILITY` 能力位 [C14]；`310P` 快速入门明确必传 `--dtype float16`、限定 `cudagraph_capture_sizes` 与 `enable_npugraph_ex: false` [S8]。
- **支持矩阵与部署指南盘点**：`supported_models.md` 定义五类成熟度图标及 300I DUO 不支持 `BF16` [S5]；`GLM5.md` 第 11 行宣告 `GLM-5` 停护、第 13 行起介绍 `GLM-5.1` [S6]；逐文件核对 `docs/source/tutorials/models/` 得 `v0.30.0` 共 52 篇模型文档（25 篇仍维护指南 = 20 标准镜像 + 5 专属镜像/预览，外加 27 篇 3 行停止维护公告）[D]。
- **三路模型注册与内网拉取**：`setup.py` 通过 `vllm.general_plugins` 注册 `ascend_model = vllm_ascend:register_model`，在 `vllm_ascend/models/__init__.py` 完成 `29` 次 `ModelRegistry.register_model(...)`（其中 `25` 项覆写上游同名键、`4` 项为昇腾独有架构名）[C15]；上游 `ModelRegistry.resolve_model_cls` / `inspect_model_cls` 按 `model_impl`、合并注册表、`convert_type == "none"` 与 `_try_resolve_transformers` 回退顺序解析，失败时调 `_raise_for_unsupported` 抛 `ValueError` [C16]；`vllm/envs.py` 解析 `VLLM_USE_MODELSCOPE` 控制 ModelScope 拉取。
- **四级量化探测、分块 `FP8` 与算例口径**：`quantization/utils.py` 的 `maybe_auto_detect_quantization()` 按 `ascend` → `compressed-tensors` → `fp8` → 浮点四级探测；`platform.py` 在 `STANDARD` 后端注册 `AscendFp8Config`，而 `310P`（`COMPATIBILITY`）仅注册 `AscendModelSlimConfig310`；`fp8_config.py` 的 `_verify_block_quantization()` 对非分块或非动态激活 `FP8` 抛 `NotImplementedError` [C22]；`fp8_block.py` 在 `process_weights_after_loading()` 中于 `950DT` 重排为 `MXFP8`（跳过吸收层 `kv_b_proj` 与归约维非 32 倍数层），在 `A2/A3` 经 `resolve_block_scales()` 静默反量化回 `BF16` [S7][C18]；文中 30B 参数原生分块 `FP8` 的 `30 GB → 60 GB`（`27.94 GiB → 55.88 GiB`）纯权重静态账为教学示意参数量设定 [A]，对比所用的 `Ascend 910B3` 可见 `60.96 GiB`、`Qwen3-8B` / `Qwen3-30B-A3B` 权重/KV/录图账本及 `DEBUG` `+39.48%` TTFT 实测均来自 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)。
