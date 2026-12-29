---
id: enable-super-kernel-ce990e186bfa
legacyAnchors:
  一句话: 它优化什么，和前两级开关是什么关系？
  为什么存在: 在哪两步生效，为什么写了 true 却没开？
  开了的代价: 启动耗时是谁的账，编译缓存与版本迁移怎么查？
  启动耗时是谁的账编译缓存怎么变放到-glm-双机能开吗: 启动耗时是谁的账，编译缓存与版本迁移怎么查？
title: enable_super_kernel
type: param
summary: >-
  enable_super_kernel 让符合条件的相邻静态核合并执行，减少逐个下发的开销。省略此键时跟随 enable_static_kernel，显式设为 false 可单独测试静态核。
aliases:
  - ascend_compilation_config.enable_super_kernel
  - 超级内核开关
  - super_kernel_optimize
  - super_kernel_scope
chapters:
  - '16'
origin: seed
verified: [releases/v0.34.0]
evidence: C
updated: '2026-12-29'
relations:
  - to: npugraph-ex
    kind: builds-on
    note: 它是 npugraph_ex → static kernel 之上的第三级，三级分工与融合边界在那一页
  - to: enable-static-kernel-0a7b93dc8b97
    kind: builds-on
    note: 以 enable_static_kernel=True 为前置条件，且省略超核键时会自动跟随静态核开关同步置真
  - to: acl-graph
    kind: builds-on
    note: 第二个生效点在 ACL Graph 捕获期：将模型执行体框入 scope，录完再提交 super_kernel_optimize
  - to: ascend-config-system
    kind: builds-on
    note: 位于 additional_config.ascend_compilation_config 内，省略跟随与严格未知键校验由 AscendConfig 承载
  - to: ops-and-kernels
    kind: builds-on
    note: 把静态编译出的相邻设备子算子合并并自动插同步，减少逐算子下发开销
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L132'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L130-L170'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1706-L1752'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1073-L1077'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L123-L149'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L251-L262'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/acl_graph.py#L214-L258'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/utils.py#L205-L219'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/static_kernel.py#L70-L88'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/worker/patch_v2_static_kernel.py#L65-L82'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/config_utils.py#L32-L50'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L263-L279'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L315-L323'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L180-L186'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它优化什么，和前两级开关是什么关系？

假设一段计算依次运行四个[设备核](../concepts/ops-and-kernels.md)，其中第三、四个核可以合并。超级核优化会把它们编成一次下发，并按依赖插入同步。遇到不支持的算子，融合范围会被截断。因此开启优化后，还要看实际合并了哪些核。

## 事实表

三个布尔值都写在 `--additional-config` 的 `ascend_compilation_config` 内。

| 配置键 | 省略时 | 约束与作用 |
| --- | --- | --- |
| [enable_npugraph_ex](enable-npugraph-ex-ffc890dd7afe.md) | `true` | 控制 FX 图优化。关闭后，静态核仍可在图预热时编译 |
| [enable_static_kernel](enable-static-kernel-0a7b93dc8b97.md) | `false` | 为指定形状编译算子二进制，是超级核的前提 |
| `enable_super_kernel` | 字段默认 `False`，传了静态核开关时跟随它 | 只保留 `super <= static` 依赖断言。显式 `null` 会被布尔校验拒绝 |

以下示例保留静态核、单独关闭超级核。对照实验中只改最后一个布尔值，保持模型、批量和图模式一致。

```bash
vllm serve Qwen/Qwen3-8B \
  --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
  --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":true, "enable_static_kernel":true, "enable_super_kernel":false}}'
```

## 在哪两步生效，为什么写了 true 却没开？

```wiki-diagram
file: param-enable-super-kernel
```

1. **准备静态核。** 开启 NPUGraphEx 时，编译器在 `static_kernel_compile=True` 下设置 `super_kernel_optimize=True` 和 `dcci_after_kernel_end: [".*"]`。关闭后端时，预热函数仍可把超级核选项交给静态核编译接口。`fuse_norm_quant` 等局部图改写开关独立配置。
2. **捕获并提交优化。** 常规 ACLGraph 用 `super_kernel_scope("full_model")` 包住当前执行体，录制后调用 `super_kernel_optimize`。范围只覆盖这次录制的任务。Breakable ACLGraph 在每段成功结束后分别提交优化。

| 排查顺序 | 观察结果 |
| --- | --- |
| 键名和类型 | 子配置默认拒绝未知键。若要覆盖省略跟随，显式传布尔值 |
| 硬件能力 | 缺少 `HardwareCapability.NPUGRAPH_EX` 时，先对开启的选项告警，再关闭三个开关 |
| 依赖检查 | 降级后若超级核仍为真、静态核为假，触发 `AssertionError` |
| 图模式 | 普通 `PIECEWISE` / `FULL_AND_PIECEWISE` 与整图都保留配置。`cudagraph_mode=NONE` 关闭三项。Breakable 跳过模型编译，仍可预热和分段捕获 |

## 启动耗时是谁的账，编译缓存与版本迁移怎么查？

官方文档给出的静态核预编译耗时估计为数分钟至数十分钟。单独关闭超级核，仍要承担静态核的编译时间。`AscendCompiler.compile_factors` 包含 `torch_npu` 版本和三个开关，切换超级核后，若新配置未命中缓存，就要重新编译。比较延迟时应把冷启动与缓存命中后的结果分开。

从 `releases/v0.34.0` 切换到 `main` 时，两版沿用同一依赖关系。常规捕获日志 `Super kernel optimization is enabled for ACL graph capture.` 只说明调用了优化步骤。用 Ascend Profiling 的 `kernel_details.csv` 对比开关前后的任务数、时延与 `Block Dim`，才能判断融合覆盖和收益。

## 对照源码

- `AscendCompilationConfig.enable_super_kernel` [C1]、省略跟随和硬件检查后的断言 [C2]。平台图模式 [C3] 和 Breakable 后端设置 [C4] 分开处理，未知键规则见 [C11]。
- 模型编译选项 [C5]、编译因子 [C6] 与预热编译选项 [C9]。常规封装器 [C7] 和 MRV2 捕获上下文 [C8] 在录制后提交优化，Breakable 的分段钩子见 [C10]。
- 官方指南说明合并条件 [S12]、日志与性能分析方法 [S13]。启动耗时范围来自静态核章节 [S14]，本页未做 NPU 实测。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["ascend_compilation_config"]["enable_super_kernel"]` |
| 所属类 | `AscendCompilationConfig` |
| 类型 | `bool` |
| 默认表达式 | `False` |
| 定义 | `vllm_ascend/ascend_config.py:132` [C1] |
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

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendCompilationConfig.enable_super_kernel` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
