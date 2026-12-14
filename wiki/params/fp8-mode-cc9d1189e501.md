---
id: fp8-mode-cc9d1189e501
title: fp8_mode
type: param
origin: seed
evidence: C
summary: >-
  v0.34.0 起新增的原生分块 FP8 检查点执行模式开关（Literal["mxfp8", "native"]，默认 "mxfp8"）；仅在 Ascend 950 上对 quant_method="fp8" 生效，决定加载时重排为 MXFP8 还是保留原始 128×128 分块 FP8 缩放直接做矩阵乘。
aliases:
  - additional_config.fp8_mode
  - AscendConfig.fp8_mode
  - 原生 FP8 执行模式
  - 分块 FP8 模式
relations:
  - to: quantization
    kind: builds-on
    note: 量化原理、激活与权重缩放口径在那一页讲，本页聚焦原生分块 FP8 检查点的两种昇腾执行路径切换
  - to: quantization-methods
    kind: builds-on
    note: ModelSlim、compressed-tensors 与原生 FP8 的格式分流和检测规则在那一页讲
  - to: low-precision-formats
    kind: builds-on
    note: FP8 与 MXFP8（E8M0 微缩放格式）的位宽与动态范围差异在那一页讲
  - to: ascend-950-architecture
    kind: builds-on
    note: 原生分块 FP8 仅在支持 WeightFormat.FP8 矩阵乘的 Ascend 950 硬件上运行，A2 与 A3 启动期直接拒载
  - to: ascend-config-system
    kind: builds-on
    note: 属于 AscendConfig 顶层字面量字段，由 AscendFp8Config.get_quant_method 读入并做硬错误校验
verified:
  - releases/v0.30.0
updated: '2026-12-06'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 两种模式的执行路径差异
  开了的代价: 生产边界与防坑速查表
sources:
  - >-
    vllm-ascend@d99459164dddfb6115d7ec6b07fe476a77706a92:vllm_ascend/ascend_config.py#L744
  - 'vllm-ascend@d9945916:vllm_ascend/quantization/configs/fp8_config.py#L24-L80'
  - 'vllm-ascend@d9945916:vllm_ascend/quantization/configs/fp8_config.py#L101-L194'
  - 'vllm-ascend@d9945916:vllm_ascend/quantization/methods/w8a8/fp8_block.py#L65-L78'
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/configuration/additional_config.md#L68
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/feature_guide/quantization.md#L105-L135
rawSources:
  - >-
    raw/sha256-27988ca52516dabf271f55525313e11df905a8c42523db21dc3d7e8476f6f8e9.md
---
## 用途与配置入口

`fp8_mode` 控制**上游原生分块 FP8 检查点（`config.json` 中 `quant_method: "fp8"` 且携带 `weight_block_size` 与动态激活）在 Ascend 950（A5）上的权重排布与矩阵乘算子路径**。

在 `v0.30.0` 和 `v0.32.0rc` 中，昇腾对原生分块 FP8 只有单一转换路径（在 950 上转成 MXFP8，在 A2/A3 上甚至会静默反量化回 BF16）。自 `v0.34.0` 起，插件一方面在 Atlas A2/A3 上改为启动期直接抛 `NotImplementedError` 拒载，另一方面在 Ascend 950 上新增 `fp8_mode` 顶层字段（默认 `"mxfp8"`），允许用户显式切换到保留原始 128×128 分块缩放的 `"native"` 路径：

```bash
# Ascend 950 默认路径（不传或显式指定 mxfp8：加载时重排为 MXFP8，当前速度更快）
vllm serve /models/DeepSeek-R1-FP8 \
  --tensor-parallel-size 8

# Ascend 950 显式启用原生 128x128 分块 FP8 路径（保留原权重与缩放因子，禁动态 EPLB 与 Fused MC2）
vllm serve /models/DeepSeek-R1-FP8 \
  --tensor-parallel-size 8 \
  --additional-config '{"fp8_mode": "native"}'
```

注意 `fp8_mode` 只作用于 `AscendFp8Config`（`quant_method: "fp8"`），不会影响 ModelSlim（`--quantization ascend`）、`compressed-tensors` 或 `deepseek_v4_fp8` 检查点。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口 | `--additional-config '{"fp8_mode": "mxfp8" \| "native"}'` | 类型为 `Literal["mxfp8", "native"]`，默认 `"mxfp8"` |
| 适用检查点 | 原生分块 FP8（`quant_method: "fp8"`、`weight_block_size` 非空、`activation_scheme == "dynamic"`） | 逐张量/逐通道 FP8 或静态激活 FP8 均会被 `_verify_block_quantization` 直接拦截 |
| 适用硬件 | 仅 Ascend 950（支持 `WeightFormat.FP8` 硬件矩阵乘） | Atlas A2 / A3 / 310P 不论 `fp8_mode` 设为何值，均由 `_require_fp8_weight_matmul` 抛 `NotImplementedError` |
| `"mxfp8"`（默认） | 加载时反量化再重排为 MXFP8（每 32 个元素共享 1 个 `E8M0` 缩放因子），走 MXFP8 矩阵乘 | 当前性能更快，兼容非 128×128 分块、`--enable-eplb` 与 `enable_fused_mc2` |
| `"native"`（显式可选） | 保留检查点原始 float8 权重与 `[128, 128]` 块缩放，直接走分块 FP8 矩阵乘（`NATIVE_FP8_METHOD`） | 显式选择，不满足约束时直接抛 `ValueError`，绝不静默降级回 `"mxfp8"` |
| 演进预期 | 官方文档明确标注 `"native"` 优化追平后将成为唯一路径 | 届时 `fp8_mode` 与 MXFP8 重排路径计划废弃并移除 |
| 版本可用性 | `v0.34.0` 起引入（`main` 延续） | `v0.30.0` 与 `v0.32.0rc` 传此键会触发 `extra="forbid"` 启动报错 |

## 两种模式的执行路径差异

当 `AscendFp8Config.get_quant_method` 为线性层或 MoE 层分派量化方案时，会依次通过三道检查：

1. **检查点格式校验（`_verify_block_quantization`）**：要求 `weight_block_size` 非空且 `activation_scheme == "dynamic"`，否则直接报 `NotImplementedError`。
2. **硬件矩阵乘校验（`_require_fp8_weight_matmul`）**：检查当前硬件画像是否支持 `WeightFormat.FP8`。Atlas A2/A3 不支持原生 FP8 矩阵乘，直接拒绝加载，避免把 FP8 静默展开成双倍显存的 BF16。
3. **路径分流（`_use_native_fp8`）**：
   - 保持默认 `"mxfp8"` 时，分派至 `FP8_METHOD` 方案，在权重加载阶段把分块 FP8 转为每 32 元素一组共享 `E8M0` 指数缩放的 [MXFP8](../concepts/low-precision-formats.md) 格式，调用 Ascend 950 的 MXFP8 矩阵乘与分组矩阵乘算子。
   - 显式设为 `"native"` 时，分派至 `NATIVE_FP8_METHOD` 方案，直接保留检查点里的 float8 权重与 128×128 块缩放，免去加载期重排为 MXFP8 的步骤，但受限于当前原生分块算子接口，额外开启三项硬约束校验。

## 生产边界与防坑速查表

| 危害等级 | 触发条件 | 实际后果 | 应对方式 |
| --- | --- | --- | --- |
| 启动期硬拦截 | 在 Atlas A2 或 A3 上加载原生分块 FP8 检查点（无论 `fp8_mode` 取何值） | `_require_fp8_weight_matmul` 抛 `NotImplementedError` 拒载 | 在 A2/A3 上改用该模型的 BF16 权重，或用 ModelSlim / `llm-compressor` 重新量化后的检查点 |
| 启动期硬拦截 | `fp8_mode="native"` 且检查点 `weight_block_size != [128, 128]` | `_use_native_fp8` 直接抛 `ValueError`，拒绝静默降级 | 保持默认 `fp8_mode="mxfp8"` 以通过反量化重排路径运行该检查点 |
| 启动期硬拦截 | `fp8_mode="native"` 且开启 `--enable-eplb` | 动态 EPLB 维护逐专家权重列表，原生分块 FP8 分组矩阵乘暂不支持，直接抛 `ValueError` | 关闭 `--enable-eplb`，或改回默认 `fp8_mode="mxfp8"` |
| 启动期硬拦截 | `fp8_mode="native"` 且 MoE 层同时开启 `enable_fused_mc2`（非 `0`） | 融合 MC2 / MegaMoE 尚无分块 FP8 量化模式，直接抛 `ValueError` | 显式设置 `enable_fused_mc2: 0`，或改回默认 `fp8_mode="mxfp8"` |
| 性能与版本演进提醒 | 在 Ascend 950 上盲目把线上默认切到 `"native"` | 官方文档标注 `"mxfp8"` 当前吞吐更快，`"native"` 仍在性能优化阶段 | 生产部署先用默认 `"mxfp8"`，对精度敏感或需对齐原生分块布局时再实测评估 `"native"` |

## 对照源码

- **字段定义与文档**：`AscendConfig.fp8_mode: Literal["mxfp8", "native"] = "mxfp8"` 见 `ascend_config.py#L744` [C1]；官方说明与后续废弃计划见 `additional_config.md#L68` [S5] 与 `quantization.md#L105-L135` [S6]。
- **硬件拦截与三项原生硬校验**：`_require_fp8_weight_matmul` 与 `_use_native_fp8`（校验 `[128, 128]`、`enable_eplb` 与 `is_moe and enable_fused_mc2`）见 `fp8_config.py#L24-L80` [C2]；`AscendFp8Config.get_quant_method` 与 `AscendDeepseekV4FP8Config` 分流见 `fp8_config.py#L101-L194` [C3]；常量 `NATIVE_FP8_BLOCK_SIZE = 128` 见 `fp8_block.py#L65-L78` [C4]。
- **待核**：尚缺本工作区 Ascend 950 实机上 `"mxfp8"` 与 `"native"` 的吞吐与评测精度实测对比 [D][!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["fp8_mode"]` |
| 所属类 | `AscendConfig` |
| 类型 | `Literal['mxfp8', 'native']` |
| 默认表达式 | `'mxfp8'` |
| 定义 | `vllm_ascend/ascend_config.py:744` [C1] |
| 版本 | main · d99459164dddfb6115d7ec6b07fe476a77706a92 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.fp8_mode` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| main | 有 | `d9945916` |
| releases/v0.30.0 | 无 | `c09d3e20` |
| releases/v0.32.0rc | 无 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
