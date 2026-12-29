---
id: v034-release-baseline
legacyIds: ["v030-release-baseline"]
title: v0.34.0 生产基线与升级清单
type: concept
origin: direct
legacyAnchors:
  常见误解: 升级后怎样确认配置真正生效
  生产边界与防坑速查表: 版本切换时的启动与回退条件
  清单-1退役环境变量与-additional_config-替代对照: 从旧版升级迁移清单（已退市版本对照）
  清单-2量化方案命名与原生-fp8_block-跨卡行为差异: 同一份权重为什么换卡就加载失败
  清单-3cacheconfig-显存水位-092hardwareprofile-重构与-mrv2-切换: 版本切换时的启动与回退条件
  v0300-生产主基线把旧脚本搬上来先避开哪四颗暗雷: 从旧版升级迁移清单（已退市版本对照）
  底层三项硬变化原生-fp8-跨卡命运显存水位-092-与四家族硬件档案: 同一份权重为什么换卡就加载失败
  升级冲击波指南从-v0300-走到-v0320rc--v0340--main什么会直接炸: 从旧版升级迁移清单（已退市版本对照）
  升级前自检命令与-v0300-规范启动模板: 升级后怎样确认配置真正生效
  收益有多少: 升级后怎样确认配置真正生效
summary: 用 v0.34.0 的运行器、硬件能力和显存预算检查启动脚本，再判断切到 main 时哪些设置需要复测。
aliases:
  - v0.34.0
  - v0.34.0 升级清单
  - v0.34.0 迁移指南
  - v0.34.0 避坑清单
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
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L676-L695'
  - 'vllm@62d4bc3c:vllm/platforms/interface.py#L1475-L1491'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L647-L750'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L847-L946'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1269-L1348'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/configs/fp8_config.py#L24-L79'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/fp8_block.py#L17-L37'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device/hardware_profile.py#L421-L572'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w8a8/w8a8_pdmix.py#L35-L50'
  - 'vllm@62d4bc3c:vllm/config/cache.py#L186-L227'
  - 'vllm@62d4bc3c:vllm/config/cache.py#L495-L501'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L533-L538'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/kv_cache/hif8_c8.py#L12-L26'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1543-L1554'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1146-L1151'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L87-L96'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1073-L1077'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/hisparse.md#L3-L44'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/ucm_deployment.md#L3-L22'
  - 'vllm@62d4bc3c:vllm/engine/arg_utils.py#L1387-L1393'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L220-L234'
  - 'vllm-ascend@d9945916:vllm_ascend/platform.py#L629-L660'
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L1096-L1103'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L419-L472'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L496-L507'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1455-L1467'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/eplb.py#L53-L63'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/envs.py#L51-L93'
  - 'raw:sha256-f9dd0cd3c05d7586a93c583fda6be0f61af4b44a93d76ba84dbeb47c5c6fa3ce.md#L439-L493'
verified: [releases/v0.34.0, main]
evidence: C
relations:
  - to: core-cli-params
    kind: builds-on
    note: 按上线顺序核对批预算、图模式和跨实例并行度
  - to: model-runner-v2
    kind: builds-on
    note: 追踪 MRV2 从调度输出准备输入并选择图的过程
  - to: ascend-config-system
    kind: builds-on
    note: 追踪 additional_config 的解析、字段校验与覆盖顺序
  - to: quantization-methods
    kind: builds-on
    note: 对照线性层、专家层的量化格式与硬件条件
  - to: dev-new-model-and-custom-op
    kind: builds-on
    note: 自定义算子按 HardwareProfile 核对设备支持
  - to: vllm-ascend-for-rl
    kind: builds-on
    note: 检查权重回写前的暂停与分形排布约束
contradicts: []
updated: '2026-12-30'
---

换了镜像，服务在加载权重前退出，先看第一条异常。参数校验失败就查脚本，报不支持的权重格式就查芯片，录图才耗尽显存就查剩余空间。把这三种情况分开，能省掉很多无效的降并发试验。

## 同一份权重为什么换卡就加载失败

假设下载了一份原生分块 FP8 权重。文件中每个权重元素占 1 字节，另带分块缩放系数。加载器先问设备能否做这种矩阵乘。`HardwareProfile` 分别登记 A2、A3、310P 和 A5 的能力，算子可用性与权重格式要分开看。

```wiki-diagram
file: v034-mig-fig-fp8-memory-hardware
```

- **A2、A3 和 310P** 缺少所需的 FP8 矩阵乘能力，原生分块 FP8 加载会抛 `NotImplementedError`。A2/A3 可另取 BF16 原版权重，或用 ModelSlim 重新导出支持的量化格式。前者每个权重元素要 2 字节，须重新核算容量。310P 另查 FP16 支持范围。
- **昇腾 950（A5）** 的 [`fp8_mode`](../params/fp8-mode-cc9d1189e501.md) 默认 `mxfp8`，合格矩阵沿归约维每 32 个元素共享一个指数。`native` 保留 128×128 分块及缩放，不能叠加动态 EPLB 或融合 MC2 专家路径。注意力吸收的 `kv_b_proj` 保留模型精度。A5 具备 `RUNTIME_CUSTOM_OPS` 能力，比较性能时还要确认 `vllm_ascend_C` 实际加载情况。
- **专家层** 需单独核对[量化方案](quantization-methods.md)。`w8a8_pdmix.py` 中的注册名为 `W8A8_MIX`，只注册普通线性层。导出 MoE 权重时应检查专家层自己的方案，如 `W8A8_DYNAMIC`。

图中 910B3 的可见总量为 60.96 GiB。未指定水位时，`gpu_memory_utilization` 字段为 `None`，由 `resolved_gpu_memory_utilization` 求值。常规昇腾路径取 0.92，可扩展 KV 池才取 1.0。把水位从 0.90 提到 0.92，名义预算外空间从 6.10 降到 4.88 GiB。再扣掉初始占用，两档约剩 5.71 和 4.49 GiB。

[910B3 `v0.34.0` 真机实测](../sources/ascend-910b3-measured-baseline.md)中，`CANN 9.3.0` 与 MRV2 共享图池已将 `Qwen3-0.6B` 的 `FULL_AND_PIECEWISE` 图显存从早期 `CANN 9.1.0` 的 `3.90 GiB`（曾在 `0.90` 录图 OOM、`0.82` 通过）收敛至 `0.45 GiB`（`FULL_DECODE_ONLY` `0.36 GiB`），使 `0.82..0.92` 四档全部零 OOM 通过；因录图仍晚于切分 KV 池，启动日志按扣除图显存加 `150 MiB` 安全余量给出低 `0.59–0.60 GiB` 的建议值，混部或超大档位图部署仍需核对 `1 - u` 余量或通过正式 CLI 参数 `--kv-cache-memory-bytes` 固化。

## 版本切换时的启动与回退条件

生产基线采用 **vLLM-Ascend 与 vLLM 配套的 v0.34.0**。两个版本都由 [Model Runner V2](model-runner-v2.md)（MRV2）执行模型。它接收调度器选出的请求，准备每步输入并执行前向。要回退部署，保留已验收的镜像、权重和启动参数整套组合。

| 要解决的问题 | v0.34.0 的选择与代价 |
| --- | --- |
| 专家负载不均 | EPLB V2 用上游 `--enable-eplb` 开启，由 `worker/v2/eplb.py` 中的昇腾控制器应用放置策略。`eplb_config` 保留 `load_collection_phase`、`mode`、`expert_placement_path`、`stair_config`。动态模式会迁移专家，静态模式必须提供放置文件。 |
| 专家权重占用过高 | 启用 [`expert_offload_config`](../params/expert-offload-config-5bf72137ecdd.md) 时必须指定驻留设备的专家数 `num_device_experts`。若瓶颈在输出投影，可用 [`finegrained_tp_config`](../params/finegrained-tp-config-05b83fcdcf7d.md) 分别设置注意力输出和词表投影的张量并行度。 |
| 要压缩稀疏 MLA 的 KV | `--kv-cache-dtype hif8` 要求 950PR/950DT 和 ModelSlim 的 `QK_HIF8_PER_TENSOR` 配方。PCP、DCP 都须为 1，不能同时启用稀疏 KV 卸载。该选项只涉及缓存路径，不会放宽权重门槛。 |
| 分段捕获需要运行时断图 | Breakable ACLGraph 需显式设 `VLLM_USE_BREAKABLE_CUDAGRAPH=1`。它跳过模型编译并关闭 `enable_npugraph_ex`，重新测预热和稳态延迟。 |
| 长上下文占满设备缓存 | 实验性 HiSparse 把稀疏 MLA 的 KV 行镜像放在主机，按注意力选中的缺失行回填。UCM 用本地 DRAM 与共享存储复用前缀。前者看回填耗时，后者看命中率和存储延迟。 |
| 希望故障后继续服务 | 上游能解析 `--enable-fault-tolerance`，但昇腾 Worker 会拒绝 GPU sentinel 并抛 `NotImplementedError`。按[完整通信域准备热备](inference-capacity-and-reliability.md)。 |

**切到 `main` 前**，移除基线的 `kv_trace` 配置，共享 Engram 可沿用单个 `endpoint`，或改用无重复项的 `endpoints` 列表，两者不能同传。试验 NPU 容错时，`npu_op_timeout_seconds` 默认 60 秒，最小 1 秒。平台关闭异步任务队列并重设 HCCL 超时，950 仍不支持容错缩容。用真实故障演练验证恢复边界。

## 从旧版升级迁移清单（已退市版本对照）

`v0.30.0` 和 `v0.32.0rc` 已退市。先检查部署脚本、镜像和 Helm 模板，再在容器里核对最终环境。

1. 删除 `VLLM_USE_V2_MODEL_RUNNER`。MRV1 已移除，`VLLM_USE_V2_MODEL_RUNNER=0` 或其他非 `1` 值会抛 `ValueError`，保留 `1` 也会收到冗余告警。
2. 清掉 `profiling_chunk_config`、`dynamic_spec_config` 和 `b1_paged_verify_config`。未知键会被 `extra="forbid"` 拒收。[动态分块流水迁移说明](dynamic-chunked-pp.md)给出替代思路。
3. A2/A3 旧脚本曾能通过反量化载入原生 FP8，现会报 `NotImplementedError`。先替换权重，再做精度回归。
4. EPLB V1 私有字段会被告警并忽略。改走上游开关，检查启动日志中的模式和实际专家放置。
5. 昇腾 `envs.py` 的注册表只列了 11 个变量，另有直接读环境的兼容入口。逐项核对下表。清除镜像中残留的 `VLLM_ASCEND_ENABLE_FLASHCOMM1=1` 或 `true`，它与 JSON 值按逻辑或合并，显式写 `false` 也关不掉。序列并行实际生效时，框架会告警并关闭量化 All-Reduce。

| 旧环境变量 | `--additional-config` 字段 | 默认值与检查点 |
| --- | --- | --- |
| `VLLM_ASCEND_ENABLE_NZ` | `weight_nz_mode` | 默认 1，唤醒权重或 RL 回写需 0，单独唤醒 KV 可放行 |
| `VLLM_ASCEND_ENABLE_MLAPO` | `enable_mlapo` | 默认开启，保留预填充权重还要求 MLA 模型 |
| `VLLM_ASCEND_ENABLE_FUSED_MC2` | `enable_fused_mc2` | 默认 0，开启时核对共享专家多流限制 |
| `MSMONITOR_USE_DAEMON` | `msmonitor_use_daemon` | 默认关闭，核对性能采集方式 |
| `VLLM_ASCEND_ENABLE_FLASHCOMM1` | `enable_flashcomm1` | 默认关闭，保留环境变量兜底 |

## 升级后怎样确认配置真正生效

以四卡 Qwen3-30B-A3B 的 ModelSlim W8A8 权重为例。先按[新模型上线](ascend-model-onboarding.md)核对驱动、CANN、PyTorch 和 torch-npu 的组合，再用同一组提示词做回归。下面的 0.88 是试跑值，按 60.96 GiB 计算，名义预算外约留 7.32 GiB。

```bash
vllm serve /path/to/Qwen3-30B-A3B-W8A8 \
  --tensor-parallel-size 4 --enable-expert-parallel \
  --quantization ascend --gpu-memory-utilization 0.88 \
  --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
  --additional-config '{"weight_nz_mode":1,"enable_fused_mc2":0,"msmonitor_use_daemon":false,"enable_flashcomm1":false}'
```

```bash
env | grep -E 'VLLM_ASCEND_ENABLE_|MSMONITOR_USE_DAEMON'
grep -nE 'AscendConfig|weight_nz_mode|enable_flashcomm1|ModelRunner|cudagraph_mode|Available KV cache memory|NPU out of memory' serve.log | head -n 40
```

先核对最终配置和单卡权重占用，再看可用 KV 和图捕获峰值。固定请求分布与并发，对比首词延迟、逐词延迟和成功率。如果还要启用[强化学习权重回写](vllm-ascend-for-rl.md)，先将 `weight_nz_mode` 置 0。只有同条件复测才能回答升级带来多少收益。

## 对照源码

生产基线为 `vllm-ascend@4fdaeb39` 与 `vllm@62d4bc3c`，`main` 对照为 `vllm-ascend@d9945916` 与 `vllm@65ada0c4`。

### 源码位置

- Worker 构造 MRV2 与平台环境校验 [C1][C2]。扩展配置的未知键、默认值、通信互斥与 EPLB 过滤见 [C3][C4][C5]。
- FP8 准入、分块布局和线性层注册见 [C6][C7][C9]。水位解析见 [C11]。910B3 两档录图结果见实测日志 [M29]，预算外余量按可见总量和水位推算 [D]。
- HIF8 前置条件和卸载互斥见 [C13][C15]。Breakable 默认值与编译分支见 [C16][C17]。HiSparse 与 UCM 见官方指南 [S18][S19]。
- 容错的 CLI 入口、基线拒绝分支和开发分支的超时联动分别见 [C20][C21][C22][C23]。睡眠与权重更新守卫见 [C24]。专家驻留和细粒度并行见 [C25][C26]。EPLB 控制器和环境变量表见 [C27][C28]。四卡启动命令为配置示意 [A]，目标集群的性能变化需实测 [I]。
