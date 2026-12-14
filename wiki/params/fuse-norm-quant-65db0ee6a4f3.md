---
id: fuse-norm-quant-65db0ee6a4f3
title: fuse_norm_quant
type: param
summary: >-
  控制 PyTorch FX 图融合 Pass 是否将 AddRMSNorm 与紧随其后的激活量化（动态 INT8 / 静态 INT8 / MXFP）合并为单颗算子（默认 True）；消除独立动态量化的额外向量核启动与全局内存往返，v0.32.0rc+ 进一步锁定 INT8 目标类型并补齐无偏置 RMSNorm 分支。
aliases:
  - AddRMSNormQuantFusionPass
  - AddRmsNorm 与量化融合
relations:
  - to: mlp-residual-norm
    kind: builds-on
    note: 融合残差相加、RMSNorm 与后续激活量化，消除独立 DynamicQuant 开销
  - to: quantization-methods
    kind: builds-on
    note: 覆盖 W8A8 / W4A8 / MXFP8 激活量化融合并主动避开 W4A4
verified:
  - releases/v0.30.0
origin: seed
evidence: C
updated: '2026-12-02'
sources:
  - 'vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L125'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/graph_fusion_pass_manager.py#L51-L64'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/passes/norm_quant_fusion_pass.py#L30-L88'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/passes/norm_quant_fusion_pass.py#L170-L336'
  - 'vllm-ascend@c09d3e20:vllm_ascend/compilation/passes/norm_quant_fusion_pass.py#L339-L405'
  - 'vllm-ascend@c09d3e20:vllm_ascend/device/hardware_profile.py#L256-L331'
  - 'raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L260-L292'
rawSources:
  - raw/sha256-e224a73e7bf7fcecea30207720d1ad2c4b83c8765a0247f4b252b2fa35c9796d.md
---
## 它控制什么，为什么对动态量化很关键？

`fuse_norm_quant` 控制昇腾 PyTorch FX 图融合管理器（`GraphFusionPassManager`，在模型编译期自动匹配并重写计算子图的模块）是否把 **AddRMSNorm（残差相加 + 均方根归一化）** 与紧随其后的**激活量化**合并为单颗融合算子；它默认 `True`，直接决定 W8A8 / W4A8 等动态量化链路能否兑现完整算子加速比。

## 为什么存在

在 W8A8（权重 8 位、激活 8 位）或 W4A8 动态激活量化推理中，每一层做完残差相加与归一化后，都要把 `BF16` / `FP16` 浮点激活实时量化成 `INT8`（或微缩放浮点 `MXFP8`）再送进矩阵乘。如果归一化与量化拆成两颗独立算子执行，NPU 的向量计算单元（**AIV，AI Vector Core**）不仅多一次算子发射延迟，还要先把浮点归一化结果写回高带宽全局显存（**GM，Global Memory**），再整份读回来做极值统计与缩放。

本仓库在 `Ascend 910B3` 上的实测微基准揭示了这笔开销：独立动态激活量化（`npu_dynamic_quant`）单次耗时高达 `31.79 µs`，把原本纯量化矩阵乘相对 BF16 的 `1.312×` 算子加速比直接拖低到 `1.128×`（叠加上游归一化流水进一步跌至 `1.095×`）。开启 `fuse_norm_quant` 后，编译器把两步合并为单颗 `npu_add_rms_norm_dynamic_quant` / `npu_add_rms_norm_quant` / `npu_add_rms_norm_dynamic_mx_quant`（机制见[残差、RMSNorm 与 MLP 融合](../concepts/mlp-residual-norm.md)），让规约与量化在片上缓存（**UB，Unified Buffer**）里一次跑完。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置路径与默认 | `additional_config["ascend_compilation_config"]["fuse_norm_quant"]`，默认 `True` | 开启 FX 图编译（非 Eager / `NONE`）时默认自动挂载 |
| 与 `npugraph_ex` 关系 | 挂载在 `GraphFusionPassManager` | 即使 `enable_npugraph_ex=False`，只要走 `fusion_pass_compile` 仍会执行此融合 |
| 支持的激活类型 | `bfloat16` / `float16` | 非这两种浮点精度时自动跳过模式匹配 |
| 支持的融合家族 | 静态 `W8A8`、动态 `INT8`、动态 `MXFP`（Atlas A5） | 动态 `INT8` 不依赖自定义算子即可匹配；静态量化与带偏置分支需开启 custom op |
| 匹配 `eps` 范围 | `1e-5` 与 `1e-6` | 仅对这两个常见数值稳定常数注册匹配模式，其余 `eps` 不会命中 |
| 自动跳过的方案 | `W4A4_DYNAMIC` / `W4A4_FLATQUANT_DYNAMIC` | `_model_uses_w4a4_quant()` 命中时主动跳过注册，避免误融 |
| 硬件能力门槛 | `HardwareCapability.GRAPH_NORM_QUANT_FUSION` | Atlas 300I DUO（310P）不具备该能力，不会挂载此 Pass |
| `v0.32.0rc+` 增强 | 锁定 `dst_type=torch.int8` + 无偏置分支 | 防止误匹配 `INT4`/`FP8`，并覆盖无偏置 RMSNorm 模型（如 Qwen3-Next 系列） |

## 开了的代价与常见坑

1. **`v0.30.0` 模式未显式锁定 `dst_type`**：在 `v0.30.0` 主基线中，`AddRMSNormDynamicQuantPattern` 主要靠 `_model_uses_w4a4_quant()` 把 `W4A4` 模型拦在注册门外；自 `v0.32.0rc` 起才在模式签名中显式钉死 `dst_type=torch.int8`，避免 Inductor 忽略未声明参数把非 INT8 量化误融。
2. **无偏置 RMSNorm 与特定模型兼容边界**：部分采用无偏置归一化（`beta=None`）的新架构（如 Qwen3-Next / Qwen3.5）在 `v0.30.0` 不会命中融合，直到 `v0.32.0rc` 新增 `AddRMSNormDynamicQuantPatternNoBias` 才吃上融合；若遇到个别新模型（如 `MiniMax-M3` 某些配置）的精度或算子回归，可显式关闭本项排查。
3. **关闭图编译或非标准 `eps` 时静默不触发**：在 `--enforce-eager`（图模式 `NONE`）或模型使用 `1e-5`/`1e-6` 之外的 `eps` 时，会自然退回未融合的两颗算子，不会报错。

## 何时改用其他组合

- **W8A8 / W4A8 / MXFP8 推理（默认推荐）**：保持 `fuse_norm_quant: true`，不要随意关闭，否则独立动态量化开销会明显侵蚀量化收益。
- **排查量化精度偏差、`W4A4` 自定义算子冲突或特定模型已知限制**：设为 `{"ascend_compilation_config": {"fuse_norm_quant": false}}` 做最小对比。

想把 `fuse_norm_quant` 和 `--quantization`、图编译相关开关放在一起检查生效条件，可以[在调优旋钮雷达中试配本参数与互斥组合 →](#/tools?tab=knobs&fromPage=fuse-norm-quant-65db0ee6a4f3&q=ascend_compilation_config.fuse_norm_quant&sel=%7B%22cfg_fuse_norm_quant%22%3Atrue%7D)。链接预装 `fuse_norm_quant: true`。

## 对照源码

- **字段声明、Pass 挂载与硬件能力判断**：`c09d3e20:ascend_config.py#L125` [C1]、`graph_fusion_pass_manager.py#L51-L64` [C2] 与 `hardware_profile.py#L256-L331` [C6]。
- **融合模式与 `W4A4` / `eps` 边界**：`c09d3e20:norm_quant_fusion_pass.py#L30-L88, #L170-L336, #L339-L405` [C3][C4][C5]。
- **910B3 微基准实测**：`raw:sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md`（§01 `01_aicore_ops_bf16_and_w8a8`）[M7] 测得独立 `npu_dynamic_quant` 耗时 `31.79 µs`，将 W8A8 矩阵乘加速比由 `1.312×` 拉低至 `1.128×` / `1.095×`。
- **待核**：本工作区暂未采集开关 `fuse_norm_quant` 对 `Qwen3-8B` / `Qwen3-30B-A3B` W8A8 整网 TPOT 的隔离对比实测 [D][!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["ascend_compilation_config"]["fuse_norm_quant"]` |
| 所属类 | `AscendCompilationConfig` |
| 类型 | `bool` |
| 默认表达式 | `True` |
| 定义 | `vllm_ascend/ascend_config.py:125` [C1] |
| 版本 | releases/v0.30.0 · c09d3e20b9c45c80b34ae3781440d90904a44023 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendCompilationConfig.fuse_norm_quant` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.30.0 | 有 | `c09d3e20` |
| releases/v0.32.0rc | 有 | `8b228fa5` |
| releases/v0.34.0 | 有 | `7f89bbb5` |
| main | 有 | `9228f19e` |
