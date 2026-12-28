---
id: v030-release-baseline
title: v0.30.0 生产基线与四版本升级冲击波：从 v0.30.0 到 v0.32.0rc / v0.34.0 / main 避坑指南
type: concept
origin: direct
legacyAnchors:
  常见误解: 升级后怎样确认配置真正生效
  生产边界与防坑速查表: 版本切换时的启动与回退条件
  清单-1退役环境变量与-additional_config-替代对照: v0.30.0 生产主基线：把旧脚本搬上来先避开哪四颗暗雷？
  清单-2量化方案命名与原生-fp8_block-跨卡行为差异: 底层三项硬变化：原生 FP8 跨卡命运、显存水位 0.92 与四家族硬件档案
  清单-3cacheconfig-显存水位-092hardwareprofile-重构与-mrv2-切换: 升级冲击波指南：从 v0.30.0 走到 v0.32.0rc → v0.34.0 → main，什么会直接炸？
summary: >-
  将 v0.30.0 立稳为全站唯一生产主基线：拆解旧脚本迁入时的配置收口、A2/A3 原生 FP8 静默反量化与 910B3 水位 0.92 录图余量，并按版本阶梯梳理升往 v0.32.0rc、v0.34.0 与 main 的五大冲击波。
aliases:
  - v0.30.0
  - v0.30.0 升级清单
  - v0.30.0 迁移指南
  - v0.30.0 避坑清单
  - 升级冲击波
  - VLLM_ASCEND_ENABLE_MLAPO
  - VLLM_ASCEND_ENABLE_FUSED_MC2
  - MSMONITOR_USE_DAEMON
  - VLLM_ASCEND_ENABLE_FLASHCOMM1
  - HardwareProfile 四家族重构
chapters:
  - '08'
order: 2
sources:
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/release_notes.md#L1-L25'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/configuration/additional_config.md#L1-L50'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/quantization.md#L1-L25'
  - 'vllm-ascend@4fdaeb39:docs/source/faqs.md#L167-L171'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L604-L672'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L745-L756'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L840-L872'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_pdmix.py#L35-L50'
  - 'vllm-ascend@c09d3e20:vllm_ascend/quantization/methods/w8a8/fp8_block.py#L17-L34'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L310-L382'
  - 'vllm-ascend@c09d3e20:vllm_ascend/patch/platform/patch_use_v2_model_runner.py#L18-L32'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L952-L1016'
  - 'vllm@ced6857a:vllm/config/cache.py#L103-L115'
verified:
  - releases/v0.30.0
evidence: C
relations:
  - to: core-cli-params
    kind: builds-on
    note: 升级后同时核对完整五步调参顺序、批预算 6 分支与跨子系统静默改写规则
  - to: model-runner-v2
    kind: builds-on
    note: 深入查看 v0.30.0 默认 MRV1、v0.32.0rc 默认翻转 MRV2 与 v0.34.0 删除 MRV1 的内部机制
  - to: ascend-config-system
    kind: builds-on
    note: 理解退役环境变量迁移进 additional_config 后的 Pydantic 校验链与优先级
  - to: quantization-methods
    kind: builds-on
    note: 查阅 W8A8_MIX、W8A8_DYNAMIC、MXFP8 与原生分块 FP8 的量化权重格式差异
  - to: dev-new-model-and-custom-op
    kind: builds-on
    note: 若维护自研模型或算子，需按本页 HardwareProfile 四家族能力档案迁移芯片分支判断
  - to: vllm-ascend-for-rl
    kind: builds-on
    note: 强化学习权重回写需保持 weight_nz_mode=0，详细配置见该页
contradicts: []
updated: '2026-12-06'
---

升级后，服务能正常回答第一条请求，显存占用却变了。复用旧启动脚本时，哪些设置仍会被读取，哪些已经换了入口？

全站以 **`vLLM Ascend v0.30.0` 正式版（配上游 `vLLM v0.30.0`）** 作为当前唯一的**生产主基线**。它把旧版零散的环境变量收口进了强类型 JSON 配置，确立了四家族硬件能力档案，同时仍保留一代模型执行器（**MRV1**）作为默认路径以维持线上稳定。而在它之后的三个活跃演进节点——**`v0.32.0rc` → `v0.34.0` → `main`**——社区连续拆掉了旧兼容包袱：默认翻转并最终删除 MRV1、把 A2/A3 原生 FP8 从静默降级改成启动硬报错、把专家负载均衡外置收口到上游，并清退了一批旧配置旋钮。

评估一次昇腾跨版本升级，需要同时核对**五个层面**，而不是只改几个命令行开关：底层的驱动/CANN/PyTorch/TorchNPU 五维镜像对齐（详见 [昇腾新模型上线](ascend-model-onboarding.md)）、配置与环境变量收口、模型执行器代际（MRV1 → MRV2）、量化格式与硬件能力门禁，以及显存水位与退市/新增旋钮。先把从 `v0.30.0` 经 `v0.32.0rc` 到 `v0.34.0 / main` 的六大升级冲击波按维度排齐（旧脚本清退清单与逐项拆解紧接下文）：

| 冲击维度 | `v0.30.0` 生产主基线 | `v0.32.0rc` 过渡版 | `v0.34.0` / `main` 硬切版 |
| --- | --- | --- | --- |
| **① 执行器（MRV1 → MRV2）** | 默认 MRV1；预填充上下文并行（PCP）等 5 类特性要求显式设 `VLLM_USE_V2_MODEL_RUNNER=1` | **默认翻转为 MRV2**；7 项黑名单或设 `=0` 回退 V1 | **彻底删除 MRV1**；残留 `VLLM_USE_V2_MODEL_RUNNER=0` 抛 `ValueError` |
| **② 原生分块 FP8** | A2/A3 静默反量化回 BF16（显存 2×）；950 转 MXFP8 | 延续 A2/A3 静默反量化回 BF16 | **A2/A3 硬抛 `NotImplementedError`**；950 新增 `fp8_mode` 原生/微缩放切换 |
| **③ 专家负载均衡（EPLB）** | 仓内旧 `eplb/`（V1）与上游 `--enable-eplb` 并存 | 延续双轨，保留旧目录供 V1 回退 | **删除旧内置 `eplb/` 目录**，统一外置上游 `--enable-eplb`（旧 V1 字段告警剔除） |
| **④ 配置与旋钮收口** | 4 个旧环境变量退役迁入 JSON（`envs.py` 14 条） | `envs.py` 缩至 12 条，仍留动态分块流水 CPP（`profiling_chunk_config`），暂增 `b1_paged_verify` | **移除 `profiling_chunk_config` / `dynamic_spec_config`**（传旧键触发 `extra="forbid"`） |
| **⑤ 水位与 950 自研库** | `gpu_memory_utilization` 默认 `0.92`（910B3 名义余 `4.88 GiB`）；A5（昇腾 950）关自研算子库 | 延续 `0.92` 与四家族 `HardwareProfile` | 水位按模式解析（昇腾仍 `0.92`，可扩展池 `1.0`）；**A5（昇腾 950）恢复 `RUNTIME_CUSTOM_OPS`** |
| **⑥ 量化与序列并行** | `W8A8_MIX` 移除 MoE 仅留 `linear`；`FLASHCOMM1` 留环境兜底 | 延续线性层注册与 `FLASHCOMM1=1` 逻辑或兜底 | 上游移除 `PassConfig.enable_sp`；SP 与 `quantized_all_reduce_config` 互斥自动关闭 |

想把现网的 `vllm serve` 启动命令直接做一次跨版本体检，提前看清升到 `v0.32.0rc`、`v0.34.0` 或 `main` 时哪些参数会静默失效或当场拒载，直接打开 [推理工作台](#/tools)。

## v0.30.0 生产主基线：把旧脚本搬上来先避开哪四颗暗雷？

把早期线上脚本迁到 `v0.30.0` 正式版时，大部分命令都能直接拉起，但有四处配置收口最容易在“不报错”的情况下把行为改偏：

1. **四个旧环境变量已从 `envs.py` 退役，继续导出只会静默失效**：早期用环境变量控制权重分形排布（`FRACTAL_NZ`）、多头潜在注意力融合（MLA）、矩阵乘与集合通信融合（MC2）以及守护监控。到了 `v0.30.0`，它们统统迁进了 `--additional-config` 的 `AscendConfig` 强类型字段，由 **Pydantic**（Python 配置结构校验库）负责校验（解析链见 [Ascend 配置体系](ascend-config-system.md)）。继续 `export` 旧变量不会报错，但实际跑的却是 JSON 默认值。底层 CANN、HCCL 与内存分配器直接读取的系统环境变量不受此影响（见 [昇腾运行时与调优](ascend-runtime-and-tuning.md)）。
2. **`VLLM_ASCEND_ENABLE_FLASHCOMM1` 仍保留着 `os.getenv` 逻辑或兜底**：它虽然也从 `envs.py` 移除了，但 `ascend_config.py` 在整个四版本窗口内都保留着 `os.getenv` 逻辑或（`or`）兜底。只要镜像、Helm 或终端里残留着 `VLLM_ASCEND_ENABLE_FLASHCOMM1=1`，哪怕你在 JSON 里明确写 `"enable_flashcomm1": false`，依然会被残留环境变量盖成开启。
3. **`W8A8_MIX` 退出了 MoE 专家路径**：社区习惯把“预填充动态激活、解码静态激活”的混合量化叫 `W8A8_PDMIX`，源码文件虽仍叫 `w8a8_pdmix.py`，但实际注册名是 **`W8A8_MIX`**。`v0.30.0` 移除了它的 MoE 专家层注册，仅保留普通线性层（`linear`）；旧量化描述文件里把 MoE 专家标成 `W8A8_MIX` 的，必须改用 `W8A8_DYNAMIC`（详见 [量化方法与布局](quantization-methods.md)）。
4. **早期历史 JSON 键直接触发启动拒收（含 `vllm_omni` 剥离例外），且 `weight_nz_mode` 守卫咬住 Sleep Mode**：`enable_async_exponential`、`weight_prefetch_config`、`multistream_overlap_gate` 等已移除键留在 `--additional-config` 里时，常规环境下会被 Pydantic `extra="forbid"` 当场拦停（**例外**：若当前 Python 环境安装了 `vllm_omni` 包，初始化会在校验前打告警并自动剥离未知顶层键而不阻断启动，见[推理排障总纲](inference-troubleshooting.md)）。另外，`v0.30.0` 默认 `weight_nz_mode = 1` 本身并不会把普通 BF16 权重转成 `FRACTAL_NZ`，但开启 [Sleep Mode](sleep-mode.md) 在 `wake_up()` 唤醒时只要检测到 `weight_nz_mode != 0` 就会直接抛 `ValueError`，必须显式设为 `0`。

下表把 `v0.30.0` 主基线的旧入口与正式替代写法一次列齐，迁移前照表全局检索清理即可：

| 旧入口（环境变量或历史 JSON 键） | `v0.30.0` 真实状态 | 正式替代字段或处理动作 | 默认值与迁移注意点 |
|---|---|---|---|
| `VLLM_ASCEND_ENABLE_NZ` | 从 `envs.py` 移除（静默失效） | `weight_nz_mode`（`0` / `1` / `2`，控制权重分形排布） | 默认 **`1`**；开启强化学习 `rl_config.enabled: true` 自动刷回 `0`（见 [RL 权重更新](vllm-ascend-for-rl.md)）；开启 Sleep Mode 唤醒也必须显式设为 `0` |
| `VLLM_ASCEND_ENABLE_MLAPO` | 从 `envs.py` 移除（静默失效） | `enable_mlapo`（布尔，MLA 融合前向优化） | 默认 **`true`**；若再开 `mlapo_keep_prefill_weights: true`，必须同时开启 `enable_mlapo` 且模型为 MLA，否则抛 `ValueError` |
| `VLLM_ASCEND_ENABLE_FUSED_MC2` | 从 `envs.py` 移除（静默失效） | `enable_fused_mc2`（`0` / `1` / `2`，通算融合算子） | 默认 **`0`**；`1` 走常规融合，`2` 尝试 MegaMoe（不支持则告警回 `0`）；与 `multistream_overlap_shared_expert` 同开时告警并将后者静默置 `False` |
| `MSMONITOR_USE_DAEMON` | 从 `envs.py` 移除（静默失效） | `msmonitor_use_daemon`（布尔，监控守护进程） | 默认 **`false`**；迁入 JSON 后与服务侧性能采样配置统一校验 |
| `VLLM_ASCEND_ENABLE_FLASHCOMM1` | 从 `envs.py` 移除，但保留 `os.getenv` 逻辑或兜底 | `enable_flashcomm1`（布尔，序列并行通信优化） | **残留 `=1` / `true` 会盖掉 JSON 里的 `false`**，升级务必从镜像、Helm 与脚本中彻底清除 |
| `enable_async_exponential` / `weight_prefetch_config` / `multistream_overlap_gate` | 已移除（常规环境传入触发未知键报错；装有 `vllm_omni` 时告警剥离） | 直接从 `--additional-config` 删除 | 避免触发 Pydantic `extra="forbid"` 启动失败或被 `vllm_omni` 静默剥离掩盖误配 |

## 底层三项硬变化：原生 FP8 跨卡命运、显存水位 0.92 与四家族硬件档案

除了开关搬家，`v0.30.0` 在量化加载、显存水位基准与芯片抽象上也有三项底层变化，直接决定服务稳不稳、自研算子能不能跑：

```wiki-diagram
file: v030-mig-fig-fp8-memory-hardware
```

- **原生分块 FP8（`quant_method: "fp8"`）在 A2/A3 与 950 上的冰火两重天**：像 `Qwen3.8-27B-FP8` 这类原生分块权重，**每个权重元素占 1 字节 `float8_e4m3fn`**，外加按分块共享的缩放因子。`v0.30.0` 尚无直接消费该排布的矩阵乘算子，加载完成后会按芯片硬件分流：
  - 在 **昇腾 950（A5）** 上，合格的线性层与 MoE 专家层会被原地重定量成硬件原生 **MXFP8**（每 32 个元素共享 1 个 E8M0 指数缩放），保持约 1 字节/参数并走原生量化矩阵乘；被注意力后端吸收的层（如 `kv_b_proj`）和归约维不整除 32 的层保留浮点。
  - 在 **Atlas A2 / A3（910B / 910C）** 上，硬件没有 FP8 矩阵乘单元，`v0.30.0` 会在加载后处理中把被转换的分块 FP8 权重**静默反量化回 `model_dtype`（常见 `BF16` 下从 1 字节/元素涨到 2 字节/元素）**再走普通矩阵乘。这样不仅没有 FP8 算力收益，还让权重显存直接翻倍，极易把原本按 FP8 算好的 KV cache 空间一口吃光。
- **源码默认水位 `0.92` 在 `910B3` 实机上只给录图留了不到 `4.5 GiB` 真实空闲余量**：上游 `CacheConfig` 的源码默认值是 **`0.92`**（部分旧版 FAQ 仍滞留 `0.9` 文案，生产脚本常手传 `0.90`）。按板卡标称 `64 GiB` 算，`0.92` 较 `0.90` 少留 `1.28 GiB`；但对照 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)，底层预留后进程通过 `acl.rt.get_mem_info` 可见的 HBM 总量只有 **`60.96 GiB`**（且启动初始空闲 $F \approx 60.57\text{–}60.59\text{ GiB}$）。在这个真实基数下，默认 `0.92` 把名义预算外空间 $(1-u)\times T$ 从 `6.10 GiB`（`u = 0.90`）压窄 `1.22 GiB` 至 **`4.88 GiB`**，扣除启动前约 `0.38 GiB` 初始上下文占用后，真实初始空闲余量 $F - u\times T$ 更从 `5.71 GiB` 收紧到仅剩 **`4.49 GiB`**。真机实测中，连 `Qwen3-0.6B` 在 `u = 0.90` 录 `FULL` 图都触发了 OOM，下调到 `0.82`（录图实占 `3.90 GiB`）才稳定通过。另须注意宿主机内存与 NPU 显存单独计算（见 [主机内存与大页](host-memory-and-hugepages.md)）；叠开整图录图或较大 HCCL 缓冲时，建议把水位显式压在 `0.85 ~ 0.90`（完整显存分配过程见 [核心参数调优](core-cli-params.md) 与 [KV cache 显存预算](kv-cache-memory-profiling.md)）。
- **`HardwareProfile` 四家族能力档案重构**：`v0.30.0` 新增 `hardware_profile.py`，把过去散落各处的芯片型号判断统一收拢为不可变的四家族档案——**`A2`、`A3`、`_310P` 与 `A5`（昇腾 950）**，业务层改查布尔能力位（`HardwareCapability`）与策略族。需要留意的是，`v0.30.0` 的 `A5` 档案暂未列入 `RUNTIME_CUSTOM_OPS`，因此 950 在该版本下会自动停用 `vllm_ascend_C` 自定义算子库并回退标准算子（自研模型与算子迁移见 [新模型适配与自定义算子开发](dev-new-model-and-custom-op.md)）。

## 升级冲击波指南：从 v0.30.0 走到 v0.32.0rc → v0.34.0 → main，什么会直接炸？

把现网先站稳在 `v0.30.0` 后，规划跨版本升级可以把 `v0.32.0rc` 看成**“带安全网的过渡站”**，而把 `v0.34.0` 与 `main` 看成**“拆掉安全网的硬切站”**。真正会让线上脚本崩溃或改写性能画像的，是下面五波冲击：

1. **冲击波一：执行器换血——`v0.32.0rc` 默认翻转 MRV2，`v0.34.0` 彻底删除 MRV1**
   - **`v0.30.0`**：默认仍是第一代执行器 **MRV1**；仅在开启预填充上下文并行（PCP）、DeepSeek V4.1（A5）、`--enable-return-routed-experts`、动态分块流水叠加异步调度或 V2 EPLB 时，要求手动导出 `VLLM_USE_V2_MODEL_RUNNER=1`（见 [Model Runner V2](model-runner-v2.md)）。
   - **`v0.32.0rc`（默认翻转 + 7 项回退安全网）**：未设环境变量时默认切往 **MRV2**，但仍保留 `worker/v1` 回退路径。当配置命中 7 项黑名单特性（多模态编码器图捕获、`draft_window_size`、`suffix`/`ngram`/`draft_model` 投机解码、DFlash2 图模式、并行草稿 `p-eagle`）或显式设 `VLLM_USE_V2_MODEL_RUNNER=0` 时，自动回退 V1。
   - **`v0.34.0` 与 `main`（MRV1 彻底删除）**：`worker/v1`、选择补丁与回退黑名单全部移除。此时如果启动脚本残留 `VLLM_USE_V2_MODEL_RUNNER=0`（或任意非 `1` 值），上游平台校验会**直接抛 `ValueError` 拒绝启动**；保留 `=1` 则会打印冗余提示告警。建议在 `v0.30.0` 或 `v0.32.0rc` 阶段就先切 MRV2 跑完精度与压测回归。

2. **冲击波二：`v0.34.0` 起对 A2/A3 原生分块 FP8 亮红灯直接报错**
   - 在 `v0.30.0` 与 `v0.32.0rc` 里，在 A2/A3 上加载原生分块 FP8 只是静默反量化回 BF16，容易让人误以为“能跑通就是原生支持”。
   - 到了 **`v0.34.0` 与 `main`**，量化入口新增硬件能力硬门控：只要硬件档案不支持原生 FP8 权重格式（即 A2 / A3 / 310P），加载即刻**抛 `NotImplementedError`**。同时在 **A5（950）** 上新增 [`fp8_mode`](../params/fp8-mode-cc9d1189e501.md) 选项，可在默认 `"mxfp8"`（重定量微缩放）与 `"native"`（128×128 原生分块矩阵乘）之间切换。

3. **冲击波三：`v0.34.0` 起 EPLB 专家负载均衡外置收口，旧内置目录删除**
   - 在 `v0.30.0` 与 `v0.32.0rc` 中，仓内同时维护着旧版 V1 内置专家负载均衡（`eplb_worker.py`、`eplb_updator.py`）和对接上游的 V2 路径。
   - 到了 **`v0.34.0` 与 `main`**，旧内置 `vllm_ascend/eplb/` 目录被整体移除，统一外置收口到上游 `--enable-eplb`（配 `distributed/eplb/` 与 `worker/v2/eplb.py`）。平台校验会主动告警并剔除 `additional_config.eplb_config` 中不属于 V2 白名单（`load_collection_phase`、`mode`、`expert_placement_path`、`stair_config`）的旧 V1 字段，其中 [`mode`](../params/mode-11ac6282423a.md) 与 [`expert_placement_path`](../params/expert-placement-path-0a04e2307bf9.md) 为 `v0.34.0` 新增的静态/动态放置能力。

4. **冲击波四：`v0.34.0` / `main` 清退旧旋钮、变更水位解析并新增一批配置项**
   - 动态分块流水并行 `profiling_chunk_config`（CPP）与 `dynamic_spec_config`（以及仅在 `v0.32.0rc` 短暂存在过的 `b1_paged_verify_config`）在 **`v0.34.0` 与 `main`** 中被彻底移除；旧脚本继续传这些键，启动当场被 Pydantic `extra="forbid"` 拒收。
   - 上游同期移除了 `PassConfig.enable_sp`；在 `v0.34.0` / `main` 中若同时开启序列并行与新增的 `quantized_all_reduce_config`，框架会打告警并自动关闭量化 All-Reduce。
   - 显存水位字段 `gpu_memory_utilization` 从字面默认 `0.92` 改为 `None` 按模式动态解析——可扩展 KV 池模式（CUDA/ROCm 默认）解析为 `1.0`，而**常规路径与昇腾上依然解析为 `0.92`**，不会在昇腾上突然拉满 `1.0`。
   - 同期新增能力主要面向新硬件与高可用：`v0.34.0` 新增 `fp8_mode`、Ascend 950 单卡专家卸载 [`expert_offload_config`](../params/expert-offload-config-5bf72137ecdd.md) 以及 [`finegrained_tp_config`](../params/finegrained-tp-config-05b83fcdcf7d.md) 扩展子键；`main` 回退移除了 `v0.34.0` 短暂存在的 `kv_trace`，新增故障容错超时 [`npu_op_timeout_seconds`](../params/npu-op-timeout-seconds-b0b26172f243.md) 与 `shared_engram.endpoints`。

5. **冲击波五：`v0.34.0` 起 Ascend 950（A5）正式恢复自研算子库**
   - `A5` 档案在 `v0.30.0` 与 `v0.32.0rc` 中暂缺 `RUNTIME_CUSTOM_OPS`；自 **`v0.34.0`** 起该能力位正式补回，950 默认启用 `vllm_ascend_C` 自定义算子库。升级前后若做性能或精度基线对比，需要把自研算子库启用带来的算子路径变化计入变量。

### 升级前自检命令与 `v0.30.0` 规范启动模板

动手改配置前，先用下面两条命令扫一遍仓库里的旧部署脚本，再对照规范模板核对你的 `v0.30.0` 启动写法（命令均不含行尾干扰注释，复制即跑）：

```bash
grep -rnE "VLLM_ASCEND_ENABLE_(NZ|MLAPO|FUSED_MC2|FLASHCOMM1)|MSMONITOR_USE_DAEMON|VLLM_USE_V2_MODEL_RUNNER=0|W8A8_PDMIX|profiling_chunk_config|dynamic_spec_config" deploy/
```

```bash
vllm serve /path/to/Qwen3-30B-A3B-W8A8 \
    --tensor-parallel-size 4 \
    --enable-expert-parallel \
    --quantization ascend \
    --gpu-memory-utilization 0.88 \
    --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
    --additional-config '{"weight_nz_mode":1,"enable_fused_mc2":0,"msmonitor_use_daemon":false,"enable_flashcomm1":false}'
```

- **为什么这样配**：把已退役的环境变量收口进 `--additional-config`（同时确保宿主机与容器环境里已删净 `VLLM_ASCEND_ENABLE_FLASHCOMM1`；`Qwen3-30B-A3B` 为 GQA 架构，因此不传仅面向 MLA 模型的 `enable_mlapo`）；显式传入 `--compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}'` 避免省略时落回默认 `FULL_AND_PIECEWISE` 而静默关闭三级整图融合（详参[核心参数调优](core-cli-params.md)）；四卡 `Qwen3-30B-A3B` 显式传 `--gpu-memory-utilization 0.88` 为切完 KV 后的录图留出约 `7.32 GiB` 名义预算外空间（实际初始空闲余量约 `6.9 GiB`）；若开启 Sleep Mode 或 RL 权重回写，务必把 `weight_nz_mode` 改为 `0`。发版前也可直接把完整命令粘进 [推理工作台](#/tools) 做跨版本自动扫描。

## 升级后怎样确认配置真正生效

升级拉起服务后，不要只看端口是否响应，直接用两条命令核对**残留环境变量**与**启动日志里真正生效的运行器、图模式及配置对象**：

```bash
# 1. 在服务容器内确认无历史兜底变量残留（尤其 VLLM_ASCEND_ENABLE_FLASHCOMM1）
env | grep -E "VLLM_ASCEND_ENABLE_|MSMONITOR_USE_DAEMON|VLLM_USE_V2_MODEL_RUNNER"

# 2. 检索启动日志中最终解析的 AscendConfig、执行器类型、图模式与显存对账
grep -nE "AscendConfig|weight_nz_mode|enable_flashcomm1|ModelRunner|cudagraph_mode|Available KV cache memory|NPU out of memory" serve.log | head -n 40
```

核验重点有三条：确认 `weight_nz_mode` 与 `enable_flashcomm1` 与 JSON 一致而非被旧变量覆写；在 A2/A3 上若误载原生分块 FP8，比对日志中 `Loading model weights took` 后的单卡权重字节是否较预期翻倍（`v0.34.0+` 将直接硬报错）；确认 `ModelRunner` 路径与预期版本一致（`v0.30.0` 默认 V1、`v0.32.0rc` 默认切 V2）。

## 版本切换时的启动与回退条件

| 升级跨度 / 现场症状 | 真实根因与版本边界 | 立即执行的排查与修法 |
|---|---|---|
| **旧脚本迁 `v0.30.0` 后写了 `enable_flashcomm1: false` 却仍开启** | 容器或终端遗留 `VLLM_ASCEND_ENABLE_FLASHCOMM1=1`，`ascend_config.py` 对两路做逻辑或兜底（四版本均保留） | 全局清理镜像、Helm 与脚本中的 `VLLM_ASCEND_ENABLE_*` 变量后重启 |
| **迁 `v0.30.0` 后 MoE 量化模型加载失败（`W8A8_MIX`）** | `v0.30.0` 移除了 `W8A8_MIX` 的 MoE 注册，仅保留 `linear` 线性层 | 将量化描述文件中 MoE 专家层的方案改用 `W8A8_DYNAMIC`（ModelSlim 重导出） |
| **迁 `v0.30.0` 后开启 Sleep Mode 唤醒抛 `FRACTAL_NZ mode is enabled`** | 默认 `weight_nz_mode=1` 虽不转 BF16 权重，但 `worker.py` 唤醒守卫强制要求 `weight_nz_mode == 0` | 在 `--additional-config` 中显式设置 `"weight_nz_mode": 0` |
| **升 `v0.32.0rc` 后相同命令性能/显存曲线突然变化** | 未设环境变量时默认已从 MRV1 翻转为 MRV2（仅 7 项黑名单特性自动回退 V1） | 核对启动日志中的 runner 类型；排查期可短时设 `VLLM_USE_V2_MODEL_RUNNER=0` 对比，并尽早完成 MRV2 适配 |
| **升 `v0.34.0` / `main` 启动立刻报 `VLLM_USE_V2_MODEL_RUNNER=0 is no longer supported`** | MRV1 已彻底删除，上游禁止非 `"1"` 值 | 删除 `VLLM_USE_V2_MODEL_RUNNER=0`（保留 `=1` 亦冗余，可一并清理） |
| **升 `v0.34.0` / `main` 在 A2/A3 加载 FP8 报 `NotImplementedError`** | `_require_fp8_weight_matmul()` 硬拦截缺 FP8 矩阵乘的芯片，不再静默反量化 | 改用 `BF16` 原版权重或 ModelSlim / LLM-Compressor 重定量权重（`--quantization ascend`） |
| **升 `v0.34.0` / `main` 启动报 `Extra inputs are not permitted` 或 EPLB 字段被忽略** | `profiling_chunk_config`、`dynamic_spec_config` 已移除；EPLB 统一收口至上游 `--enable-eplb` 与 V2 白名单 | 移除已退市 JSON 键；EPLB 改用 `--enable-eplb` 并清理 V1 私有字段，上线前先过 [推理工作台](#/tools) |

## 对照源码

### 源码位置

本页生产主基线钉定 **`v0.30.0`（`vllm-ascend@c09d3e20` + `vllm@ced6857a`）**，现役四版本演进窗口覆盖 `v0.32.0rc`（`vllm-ascend@8b228fa5` + `vllm@5df63a72`）、`v0.34.0`（`vllm-ascend@4fdaeb39` + `vllm@62d4bc3c`）与 `main`（`vllm-ascend@d9945916` + `vllm@65ada0c4`），跨版本演进矩阵与源码锚点由上方版本切片自动合并呈现：

- **发布说明与官方文档基线（`v0.30.0`）**：`release_notes.md` 明确 `v0.30.0` 默认仍以 MRV1 为执行器并列出旗舰支持范围 [S1]；`additional_config.md` 给出 JSON 扩展配置入口 [S2]；`quantization.md` 推荐在昇腾上通过 ModelSlim / LLM-Compressor 生成量化权重 [S3]；`faqs.md` 仍残留 `0.9` 显存比例旧文案 [S4]。
- **环境变量收口与 `FLASHCOMM1` 兜底**：`ascend_config.py` 定义 `enable_fused_mc2`、`enable_mlapo`、`msmonitor_use_daemon`、`weight_nz_mode` 默认值与合法值/映射校验 [C5]，检查 `enable_fused_mc2` 互斥与 `mlapo_keep_prefill_weights` 前置依赖 [C7]，并对 `enable_flashcomm1` 保留 `os.getenv("VLLM_ASCEND_ENABLE_FLASHCOMM1", "0")` 逻辑或兜底 [C6]。
- **量化命名、原生 FP8、显存水位与硬件档案**：`w8a8_pdmix.py` 在 `v0.30.0` 仅保留 `@register_scheme("W8A8_MIX", "linear")` [C8]；`fp8_block.py` 在 A5 上重定量为 MXFP8、在 A2/A3 上将转换权重反量化回 `model_dtype`（`BF16` 下该部分权重字节翻倍 [D]） [C9]；上游 `CacheConfig.gpu_memory_utilization` 源码默认 `0.92`（在 `910B3` 可见 `60.96 GiB` 下较 `0.90` 缩窄 `1.22 GiB`，标称 `64 GiB` 下为 `1.28 GiB` [D]） [C13]；`hardware_profile.py` 确立 `A2` / `A3` / `_310P` / `A5` 四家族能力契约且 `v0.30.0` 下 `A5` 暂不含 `RUNTIME_CUSTOM_OPS` [C10]。
- **执行器、EPLB 与真机实测边界**：`patch_use_v2_model_runner.py` 保持未设变量时默认返回 `False`（MRV1） [C11]；`platform.py` 实现 DeepSeek V4.1 A5 与 V1/V2 EPLB 字段校验红线 [C12]；`910B3` 可见 `60.96 GiB`、`Qwen3-0.6B` `u=0.90` 录图 OOM 及 Sleep Mode `weight_nz_mode=0` 守卫标本均采自 [Ascend 910B3 真机实测基线](../sources/ascend-910b3-measured-baseline.md)，跨版本升级后的具体算子耗时与吞吐收益须以目标集群实测为准 [I]。
