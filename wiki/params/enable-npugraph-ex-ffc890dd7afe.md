---
id: enable-npugraph-ex-ffc890dd7afe
title: enable_npugraph_ex
type: param
summary: >-
  enable_npugraph_ex 默认开启，让昇腾编译器在 ACLGraph 捕获前优化模型。普通分段图逐段优化，可断图则在运行时分段，自动关闭这个后端。
aliases:
  - AscendCompilationConfig.enable_npugraph_ex
relations:
  - to: npugraph-ex
    kind: builds-on
    note: 开关昇腾 FX 图优化后端 npugraph_ex 的主配置项
  - to: acl-graph
    kind: builds-on
    note: ACLGraph 捕获前可逐段优化 FX 图，可断图则跳过模型编译
verified: [releases/v0.34.0]
origin: seed
evidence: C
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L130'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L130-L170'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1706-L1752'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1073-L1077'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/breakable_aclgraph.py#L38-L93'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L300-L318'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L62-L83'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L112-L161'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L175-L235'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L251-L262'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/patch/worker/patch_v2_static_kernel.py#L25-L60'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L128-L132'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L222-L226'
  - 'vllm@62d4bc3c:vllm/config/compilation.py#L136-L154'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它控制什么，和 ACLGraph 是什么关系？

PyTorch 用 FX 图记录模型前向中算子之间的依赖。[NPUGraphEx](../concepts/npugraph-ex.md) 在编译时改写这张图，[ACLGraph](../concepts/acl-graph.md) 则记录设备任务，供后续请求回放。判断优化是否生效，先看分段发生在编译期还是运行期。

## 事实表

布尔开关位于 `additional_config["ascend_compilation_config"]["enable_npugraph_ex"]`，默认 `True`。下表假定硬件支持 `NPUGRAPH_EX`。缺少这项能力时（如 310P），校验器会告警并关闭图编译、静态核和超级核三个开关。

| 图模式 | 开关结果 | 实际执行 |
| --- | --- | --- |
| `FULL` / `FULL_DECODE_ONLY` | 保留用户设置 | 清空切分算子列表，开启时优化完整 FX 图 |
| 普通 `PIECEWISE` / `FULL_AND_PIECEWISE` | 保留用户设置 | 需要 `VLLM_COMPILE`，按切分点逐段编译 |
| Breakable ACLGraph（可断图） | 自动置为 `False` | 跳过模型编译，运行时捕获可回放的片段 |
| `cudagraph_mode=NONE` 或回落到该模式 | 三个开关全关 | 没有图捕获预热可用 |

## 为什么存在

若在常规编译路径关闭这个后端，`AscendCompiler.compile` 仍调用 `fusion_pass_compile`，由本地融合管理器替换匹配的 FX 子图。开启时，`npugraph_ex_compile` 设置 `force_eager=True` 和 `inplace_pass=False`。前者让优化后的算子交给下游捕获，与启动参数 `--enforce-eager` 的效果不同。导入失败时可回退到 TorchAir 的 `reduce-overhead` 后端。

可断图会跳过上述两条模型编译路径。此时 `CompilationMode.NONE` 表示跳过模型编译，**仍可捕获 ACLGraph**。若单独开启[静态核](enable-static-kernel-0a7b93dc8b97.md)，Worker 可在图预热时收集算子并编译。

## 开了的代价与常见坑

首次编译需要时间。`compile_factors` 包含 `torch_npu` 版本和三个编译开关，切换配置后，若新键没有对应的编译产物，就需要重新编译。生成代码含 `triton_kernel_wrapper` 时会跳过该图的落盘缓存，因为内核索引只在当前进程有效。

## 何时改用其他组合

排查后端编译错误时，固定图模式和捕获尺寸，先确认没有启用 Breakable，再把 `enable_npugraph_ex` 改成 `false`。为隔离静态核预热的影响，两次实验都关闭静态核和超级核。

想看 `enable_npugraph_ex` 在不同图模式与设备下何时被静默置为 `false`，以及与 `enable_static_kernel` 的联动，可以[在推理工作台中试配与校验本参数 →](#/tools?fromPage=enable-npugraph-ex-ffc890dd7afe&knob=cfg_enable_npugraph_ex)，并对照[昇腾附加配置体系](../concepts/ascend-config-system.md)核对图模式依赖。

## 对照源码

- 字段 [C1]、硬件降级与依赖检查 [C2]。配套 vLLM 的分段判据覆盖两种分段模式 [C14]。`_setup_compile_backend` 按图模式分流 [C3]，可断图在 `ascend_config.py` 第 1073–1076 行关闭后端 [C4]。捕获和回放见 `BreakableACLGraphWrapper` [C5]。
- 编译入口 [C6] 分流到本地融合 [C7] 或后端配置 [C8]。Triton 缓存例外与 TorchAir 回退见 [C9]，编译因子见 [C10]。
- 静态核预热入口 [C11]。官方指南区分普通分段与运行时分段 [S12]，并列出预热前提 [S13]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["ascend_compilation_config"]["enable_npugraph_ex"]` |
| 所属类 | `AscendCompilationConfig` |
| 类型 | `bool` |
| 默认表达式 | `True` |
| 定义 | `vllm_ascend/ascend_config.py:130` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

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

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendCompilationConfig.enable_npugraph_ex` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
