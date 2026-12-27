---
id: enable-static-kernel-0a7b93dc8b97
title: enable_static_kernel
type: param
summary: >-
  在 ACLGraph 编译期为固定解码批大小预编译 Static Kernel 静态算子（默认 False）；v0.30/32rc 强依赖 npugraph_ex 且分段图静默清零，v0.34/main 移除该断言并在普通分段图保留。
aliases:
  - 静态核编译
  - AscendCompilationConfig.enable_static_kernel
relations:
  - to: enable-npugraph-ex-ffc890dd7afe
    kind: builds-on
    note: v0.30.0 / v0.32.0rc 强依赖 enable_npugraph_ex=True；v0.34.0 / main 移除配置期断言并支持热身期独立编核
  - to: acl-graph
    kind: builds-on
    note: v0.30.0 / v0.32.0rc 仅在 FULL / FULL_DECODE_ONLY 生效、分段模式静默关闭；v0.34.0 / main 普通分段图也保留
  - to: graph-mode-layer
    kind: builds-on
    note: 静态算子二进制预编译与模型运行图模式层级协同生效
verified:
  - releases/v0.30.0
origin: seed
evidence: C
updated: '2026-12-02'
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L123'
  - 'vllm-ascend@c09d3e20:vllm_ascend/ascend_config.py#L133-L169'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/compiler_interface.py#L72-L176'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/compiler_interface.py#L266-L289'
  - 'vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1306-L1352'
  - 'vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L197-L236'
  - 'vllm-ascend@c09d3e20:docs/source/user_guide/feature_guide/graph_mode.md#L180-L243'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它控制什么，和超核优化如何联动？

`enable_static_kernel` 控制是否在 **ACLGraph（昇腾静态计算图录播）** 捕获编译期，针对固定解码批大小预编译专用 **Static Kernel（静态算子二进制）**；它默认 `False`，在 `v0.30.0` 开启后若未显式覆写，会自动联动打开 [enable_super_kernel](enable-super-kernel-ce990e186bfa.md)。

## 为什么存在

通用 `aclnn`（昇腾神经网络算子库）动态形状算子为了兼容任意输入尺寸，核内与主机侧都要做 **Tiling（按芯片片上缓存大小动态切分计算块）** 与条件分支判断，单步执行开销偏高。而在逐词生成（Decode）阶段，ACLGraph 已经把请求批量固定在少数几个离散捕获档位（`cudagraph_capture_sizes`）上。

开启 `enable_static_kernel=True` 后，框架会针对解码捕获档位提前把固定形状的 Tiling 与指令编译成专用二进制，省去每次推理的动态算子准备耗时：在 `v0.30.0` / `v0.32.0rc` 中，静态核固定经由 `npugraph_ex`（昇腾增强图编译后端）在编译期注入 `static_kernel_compile=True` 完成；自 `v0.34.0` 起，开启 `enable_npugraph_ex=True` 时仍走编译期路径，而关闭 `enable_npugraph_ex`（包括跳过模型编译的可断图模式）时，则由 Worker 在图捕获预热阶段调用独立模块 `static_kernel.py` 编译静态核：

- **只覆盖 Decode 捕获档位**：框架提取 `[uniform_decode_query_len, max_num_seqs * uniform_decode_query_len]` 范围内的捕获批大小传入编译范围（`_vllm_aclnn_static_kernel_sym_range`，其中 `uniform_decode_query_len` 为单个解码请求每步的查询 token 数，常规解码为 `1`，开启投机解码时为 `1 + num_speculative_tokens`）。
- **与超核默认连携**：只要显式开启 `enable_static_kernel=True` 且省略 `enable_super_kernel`，校验器会自动把 `enable_super_kernel` 同步置为 `True`。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["ascend_compilation_config"]["enable_static_kernel"]`，默认 `False` | 须显式传入 `true`，避免日常启动平白等待分钟级编核 |
| 硬前置条件 | `v0.30.0` / `v0.32.0rc` 要求 `enable_npugraph_ex == True`；`v0.34.0` / `main` 已移除该配置期断言 | 前两版 `enable_npugraph_ex=False` 直接触发 `AssertionError`；`v0.34.0+` 配合 `static_kernel.py` 允许热身期独立编静态核 |
| 默认继承行为 | 自动带动 `enable_super_kernel=True` | 只想开静态核、关闭超核，须显式传 `"enable_super_kernel": false` |
| 分段模式行为差异 | `v0.30.0` / `v0.32.0rc` 在 `PIECEWISE` / `FULL_AND_PIECEWISE` / `NONE` 清零；`v0.34.0` / `main` 普通分段图保留，仅 `NONE` 清零 | 升级至 `v0.34.0+` 后默认 `FULL_AND_PIECEWISE` 也会保留静态核编核，不再静默归零 |
| 硬件能力门槛 | `HardwareCapability.NPUGRAPH_EX` | Atlas 300I DUO（310P）等不支持硬件打印告警并自动关闭 |
| 拓扑环境变量 | 自动推导 `LOCAL_WORLD_SIZE` | 未手动设时取 `local_world_size * data_parallel_size_local`（外部 DP 按 `world / nodes` 算） |
| 外部 DP 约束 | 全局 DP 进程数须完整且可被节点数整除 | `data_parallel_external_lb` 不满足时在静态核运行时初始化直接抛 `RuntimeError` |
| 不兼容算子黑名单 | 自动跳过静态编译 | `v0.30.0` 跳过 `TopKV2`、`QuantBatchMatmulV3` 等 5 个算子；`v0.32.0rc+` 增至含 `PoolKeyIndexer` 的 6 个 |
| 退出清理钩子 | `$ASCEND_HOME_PATH/opp/static_kernel/ai_core/uninstall.sh` | Worker 收到 `SIGTERM` / `SIGINT` 时带文件锁自动执行卸载清理 |

## 开了的代价与常见坑

1. **`v0.30.0` / `v0.32.0rc` 在分段图模式下被静默置零（`v0.34.0+` 已改为保留）**：在 `v0.30.0` / `v0.32.0rc` 下，只要当前图模式不是全图（`FULL` 或 `FULL_DECODE_ONLY`），`platform.py` 就会在准备编译后端时把三级图编译开关全置 `False`；升级到 `v0.34.0` / `main` 后，普通 `PIECEWISE` 与 `FULL_AND_PIECEWISE` 改为保留 `enable_static_kernel`（仅 `NONE` 或不支持 `NPUGRAPH_EX` 的硬件会关闭）。确认是否真正编译了静态核，应检查启动日志是否出现 `Starting static kernel compilation`，或采集 PyTorch Profiler 在 `op_statistic.csv` 中检索 `static_kernel`。
2. **首次冷启动耗时分钟级到数十分钟**：图捕获阶段会触发大量底层算子编译，层数和算子种类越多越慢；且三级开关都进入编译器缓存哈希，切换 `enable_super_kernel` 会导致整个静态核缓存重建。
3. **拓扑与退出信号前提**：在 Atlas A3 双 Die 或外部 DP 均衡（`data_parallel_external_lb`）下，必须保证实际进程数与全局 DP 世界大小一致且能被节点数整除（或手动正确设置 `LOCAL_WORLD_SIZE`）。停服时不要直接 `kill -9`（`SIGKILL`），否则会跳过 `uninstall_static_kernel` 钩子残留旧算子包。

## 何时改用其他组合

- **追求极低 Decode 尾延迟的长期常驻生产实例**：配置 `cudagraph_mode: "FULL_DECODE_ONLY"` + `enable_npugraph_ex: true` + `enable_static_kernel: true`；追求稳健时可显式加 `"enable_super_kernel": false`。
- **快速开发迭代、频繁调参、短时测试，或使用 `v0.30.0` / `v0.32.0rc` 分段模式 / 310P**：保持默认 `enable_static_kernel: false`。

想确认打开 `enable_static_kernel` 后 `enable_super_kernel` 是否随之开启、与图模式和 `enable_npugraph_ex` 是否冲突，可以[在推理工作台中试配与校验本参数 →](#/tools?fromPage=enable-static-kernel-0a7b93dc8b97&knob=cfg_enable_static_kernel)，并对照[昇腾附加配置体系](../concepts/ascend-config-system.md)核对三级融合依赖。

## 对照源码

- **字段、省略跟随与硬件/依赖校验**：`c09d3e20:ascend_config.py#L123, #L133-L169` [C1][C2]。
- **解码批大小推导、黑名单与缓存哈希**：`c09d3e20:compiler_interface.py#L72-L176, #L266-L289` [C3][C4]。
- **非全图模式清零与退出卸载钩子**：`c09d3e20:platform.py#L1306-L1352` [C5] 与 `worker/worker.py#L197-L236` [C6]；官方文档示例与 Profiler 核验见 `graph_mode.md#L180-L243` [S7]。
- **待核**：本工作区无 NPU 实机，尚无开启前后端到端编译耗时与 TPOT 实测对照 [D][!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["ascend_compilation_config"]["enable_static_kernel"]` |
| 所属类 | `AscendCompilationConfig` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/ascend_config.py:123` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if isinstance(data, ArgsKwargs):
    if data.kwargs is None:
        return data
    kw = dict(data.kwargs)
    if 'enable_super_kernel' not in kw and 'enable_static_kernel' in kw:
        kw['enable_super_kernel'] = kw['enable_static_kernel']
    return ArgsKwargs(data.args, kw)
````

````python
if isinstance(data, dict):
    if 'enable_super_kernel' not in data and 'enable_static_kernel' in data:
        data = dict(data)
        data['enable_super_kernel'] = data['enable_static_kernel']
````

````python
if not get_current_hardware_profile().supports(HardwareCapability.NPUGRAPH_EX):
    if self.enable_npugraph_ex:
        logger.warning('npugraph_ex is not supported by the current hardware profile. Disabling it.')
    if self.enable_static_kernel:
        logger.warning('static kernel requires npugraph_ex, which is not supported by the current hardware profile. Disabling it.')
    if self.enable_super_kernel:
        logger.warning('super kernel requires static kernel, which is not supported by the current hardware profile. Disabling it.')
    self.enable_npugraph_ex = False
    self.enable_static_kernel = False
    self.enable_super_kernel = False
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendCompilationConfig.enable_static_kernel` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 有 | `c09d3e20` |
| releases/v0.32.0rc | 有 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
