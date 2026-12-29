---
id: ascend-compilation-config-96a1ca690f23
title: ascend_compilation_config
type: param
origin: direct
evidence: C
summary: >-
  ascend_compilation_config 管理图编译、静态核和三类局部融合，最终启用哪些优化还取决于图模式和硬件能力。
aliases:
  - AscendCompilationConfig
  - 图编译配置容器
  - 昇腾图编译配置
relations:
  - to: npugraph-ex
    kind: builds-on
    note: 图优化后端与静态核的分工
  - to: acl-graph
    kind: builds-on
    note: 图捕获模式决定编译入口
  - to: enable-super-kernel-ce990e186bfa
    kind: builds-on
    note: 超级核依赖静态核，省略时随它变化
  - to: fuse-norm-quant-65db0ee6a4f3
    kind: builds-on
    note: 归一化与量化的模式匹配条件
verified: [releases/v0.34.0]
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L733'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L120-L170'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1073-L1077'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1706-L1752'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/graph_fusion_pass_manager.py#L40-L79'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L123-L149'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/compiler_interface.py#L251-L262'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/config_utils.py#L32-L50'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/compilation/passes/qknorm_rope_fusion_pass.py#L298-L369'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L222-L224'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/graph_mode.md#L304-L312'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/additional_config.md#L170-L179'
---
## 只想测静态核，为什么还打开了超级核？

给同一批解码请求做对照时，如果只把 `enable_static_kernel` 改成 `true`，编译器还会尝试合并相邻的核。要把按形状编译的收益单独量出来，先固定[图捕获模式](../concepts/acl-graph.md)，再把超级核显式关掉。

以下是配置格式示例，未在 NPU 上运行。

```bash
vllm serve Qwen/Qwen3-8B \
  --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY"}' \
  --additional-config '{"ascend_compilation_config":{"enable_static_kernel":true,"enable_super_kernel":false}}'
```

## 事实表

| 项 | 取值与边界 |
| --- | --- |
| 入口 | `--additional-config` 下的 `ascend_compilation_config` 对象，省略时构造 `AscendCompilationConfig()` |
| 可写范围 | 六个布尔子键，未知键会触发校验错误，包括 `fuse_allreduce_rms` |
| 两层配置 | `--compilation-config` 选捕获方式，昇腾子配置控制后端、设备核和图改写 |

## 六个开关各管哪一步？

| 子键 | 声明默认值 | 生效位置 |
| --- | --- | --- |
| [enable_npugraph_ex](enable-npugraph-ex-ffc890dd7afe.md) | `true` | 将模型计算图交给 [NPUGraphEx](../concepts/npugraph-ex.md) 优化 |
| [enable_static_kernel](enable-static-kernel-0a7b93dc8b97.md) | `false` | 为捕获形状预编译设备核，分段图按捕获尺寸选范围 |
| [enable_super_kernel](enable-super-kernel-ce990e186bfa.md) | `false` | 尝试合并相邻静态核，减少下发次数 |
| [fuse_norm_quant](fuse-norm-quant-65db0ee6a4f3.md) | `true` | 硬件支持时注册残差加法、RMS 归一化和量化的融合规则 |
| `fuse_qknorm_rope` | `true` | 注册查询、键的归一化与旋转位置编码融合规则 |
| `fuse_muls_add` | `true` | 硬件支持时注册标量乘与加法融合规则 |

后三项决定图优化器尝试哪些改写。以查询和键的融合为例，模型须用 BF16、有注意力层且旋转维度大于 0。仅融合查询和键的规则要求头维度为 128。若还要融合值向量归一化，则另查 Triton、硬件支持和片上缓冲容量。

## 从输入值查到最终开关

1. 解析字典或构造参数时，只有传了静态核、漏写超级核，才把前者复制给后者。传 `null` 无法表达省略。
2. 硬件缺少 `NPUGRAPH_EX` 能力时，对已开的编译选项告警并关闭前三项。随后检查依赖，若超级核仍开着而静态核已关，断言失败。
3. Breakable ACLGraph 在运行时切段，跳过模型编译并自动关闭 `enable_npugraph_ex`，仍可在预热时编译静态核。这条预热路径要求 CANN 9.1 或更新版本，以及支持隔离安装静态核的 `torch_npu`。常规分段图保留用户开关。图模式为 `NONE` 或退回 `NONE` 时，平台将前三项都写成 `false`。

比较耗时时先记录 `AscendCompiler hash factors`。前三项和 `torch_npu` 版本都参与编译缓存判定，切换开关后第一次启动可能需要重新编译。分别比较启动耗时与同一形状反复回放的耗时，才能判断服务能否摊平预编译成本。

## 对照源码

- 六个子键、输入补值、硬件降级和依赖断言见 [C2]，未知键规则见 [C8]。
- Breakable 的派生值见 [C3]，平台对图模式的改写见 [C4]。融合规则的注册与执行见 [C5]。
- 编译形状和超级核选项见 [C6]，缓存因子见 [C7]。
- 官方指南给出静态核的环境要求 [S10] 和单独关闭超级核的示例 [S11]。配置表建议无 Triton 时关闭 `fuse_qknorm_rope` [S12]，源码区分只融合查询和键与额外融合值向量的条件 [C9]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["ascend_compilation_config"]` |
| 所属类 | `AscendConfig` |
| 类型 | `AscendCompilationConfig` |
| 默认表达式 | `dataclasses.field(default_factory=AscendCompilationConfig)` |
| 定义 | `vllm_ascend/ascend_config.py:733` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if is_breakable_cudagraph_enabled(vc.compilation_config):
    self.ascend_compilation_config.enable_npugraph_ex = False
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.ascend_compilation_config` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
