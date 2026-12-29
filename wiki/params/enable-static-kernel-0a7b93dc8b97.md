---
id: enable-static-kernel-0a7b93dc8b97
title: enable_static_kernel
type: param
summary: >-
  enable_static_kernel 默认关闭。开启后为选定形状预编译算子二进制。既可以随模型编译，也可以在关闭 NPUGraphEx 后利用图预热编译。
aliases:
  - 静态核编译
  - AscendCompilationConfig.enable_static_kernel
relations:
  - to: enable-npugraph-ex-ffc890dd7afe
    kind: builds-on
    note: 关闭 enable_npugraph_ex 后可在图预热期独立编译静态核
  - to: acl-graph
    kind: builds-on
    note: 整图和普通分段图均保留静态核设置，纯 eager 执行没有图捕获预热
  - to: graph-mode-layer
    kind: builds-on
    note: 静态算子二进制预编译与模型运行图模式层级协同生效
verified: [releases/v0.34.0]
origin: seed
evidence: C
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L131'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L130-L170'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1706-L1752'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1073-L1077'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L86-L149'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L251-L270'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L692-L697'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/worker/patch_v2_static_kernel.py#L25-L60'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/static_kernel.py#L20-L98'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L180-L186'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L222-L230'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L247-L253'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它控制什么，和超核优化如何联动？

反复处理同一批量的解码请求时，算子的输入形状往往相同。提前为这些形状确定计算分块并编译专用核，能减少运行时准备工作，代价是服务启动时要多等一轮编译。

## 事实表

| 配置项 | 判据 | 部署影响 |
| --- | --- | --- |
| `additional_config.ascend_compilation_config.enable_static_kernel` | `bool`，默认 `False` | 设为 `true` 时，省略的 [enable_super_kernel](enable-super-kernel-ce990e186bfa.md) 也会开启 |
| `enable_npugraph_ex` | 没有 `static <= npugraph_ex` 配置断言 | 允许 `static=True, ex=False`。仍须满足 `super <= static` |
| `PIECEWISE` / `FULL_AND_PIECEWISE` | 普通分段图保留开关 | 模型编译路径按捕获尺寸逐段编译 |
| `FULL` / `FULL_DECODE_ONLY` | 保留开关 | 模型编译路径使用解码批量 |
| `cudagraph_mode=NONE` 或硬件不支持 `NPUGRAPH_EX` | 三个开关全关 | 纯 eager 执行没有独立的图预热步骤 |

## 为什么存在

**随模型编译。** [NPUGraphEx](enable-npugraph-ex-ffc890dd7afe.md) 开启时，普通分段图合并预填充词元档位与解码请求档位，去掉重复值。若两套档位都未提供，则使用统一的 `cudagraph_capture_sizes`。

整图路径只取解码所需的尺寸。设每次统一解码长度为 `q = 1 + num_speculative_tokens`，筛选区间为 `[q, max_num_seqs × q]`。分离捕获流程还保留不超过上限的向上取整档位。例如投机长度为 5 时，56 个词元向上对齐到 60，原始 56 也可保留。

**随图预热编译。** 关闭图编译后端或启用 Breakable ACLGraph 时，若静态核开关仍为真，Worker 初始化静态核运行环境。图管理器在每个捕获档位的预热前向中收集算子、编译或复用缓存，再开始捕获。此时仍需要 `npugraph_ex` 包提供的静态核接口。

## 开了的代价与常见坑

| 检查项 | 判断与处理 |
| --- | --- |
| 预热环境 | 需要 CANN 9.1 及以上、支持隔离安装的运行环境和 `PP=1`。草稿模型也用图时，目标和草稿的 TP 大小须相同。关闭图内存分析，避免临时图也触发安装 |
| `LOCAL_WORLD_SIZE` 未设置 | 默认按 `local_world_size × data_parallel_size_local` 推导。外部 DP 均衡要求进程组覆盖完整 DP，且各节点进程数相等 |
| 部分算子仍用动态核 | 跳过 `TopKV2`、`GenericBlockSparseAttention`、`QuantBatchMatmulV3`、`TransposeQuantBatchMatMul`、`QuantLightningIndexer`、`PoolKeyIndexer` |
| 冷启动慢 | 官方指南估计编译可能增加数分钟至数十分钟。用 `op_statistic.csv` 的 `op_type` 或 `name` 查找 `static_kernel`，确认实际命中 |
| 重启与退出 | 模型缓存因子含三个开关。静态核构建缓存默认在 `./static_kernel_compile_outputs/`。退出时先释放图再卸载实例包，无法确认释放时会保留安装目录 |

## 何时改用其他组合

频繁重启时先保留默认值。常驻服务可固定捕获尺寸，显式关闭超级核，单独比较静态核的冷启动成本和稳态解码延迟。更换 `torch_npu` 或自定义算子实现后，可用 `VLLM_DISABLE_COMPILE_CACHE=1` 重建缓存。

想确认打开 `enable_static_kernel` 后 `enable_super_kernel` 是否随之开启、与图模式和 `enable_npugraph_ex` 是否冲突，可以[在推理工作台中试配与校验本参数 →](#/tools?fromPage=enable-static-kernel-0a7b93dc8b97&knob=cfg_enable_static_kernel)，并对照[昇腾附加配置体系](../concepts/ascend-config-system.md)核对三级融合依赖。

## 对照源码

- 默认值 [C1]、省略跟随与断言 [C2]。平台保留普通分段图设置 [C3]，Breakable 单独关闭图编译后端 [C4]。
- 捕获尺寸筛选与编译选项见 [C5]，`compile_factors` 和编译期初始化见 [C6]。Worker 的 `capture=True` 分支 [C7] 与图管理器预热 [C8] 共用静态核模块 [C9]。
- 官方指南给出启动成本估计 [S10]、预热条件与缓存生命周期 [S11]、实际命中核验方法 [S12]。未进行 NPU 计时。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["ascend_compilation_config"]["enable_static_kernel"]` |
| 所属类 | `AscendCompilationConfig` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/ascend_config.py:131` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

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
        logger.warning('Disabling npugraph_ex for the current hardware profile.')
    if self.enable_static_kernel:
        logger.warning('Disabling static kernel compilation for the current hardware profile.')
    if self.enable_super_kernel:
        logger.warning('Disabling SuperKernel for the current hardware profile.')
    self.enable_npugraph_ex = False
    self.enable_static_kernel = False
    self.enable_super_kernel = False
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendCompilationConfig.enable_static_kernel` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
